import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { getProviderDescriptor, parsePairingUrl, type WsServerEvent } from "@sapbot/contracts";
import { WebSocket } from "ws";
import { classifyAcpPermission, pickPermissionOptionId } from "./providers/acp-driver.js";
import { AnthropicApiDriver } from "./providers/anthropic-driver.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function startMockOpenAiServer(onRequest?: (body: Record<string, unknown>) => void) {
  let activeResponse: http.ServerResponse | null = null;

  const server = http.createServer(async (req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      onRequest?.(parsed);

      const messages = Array.isArray(parsed.messages)
        ? (parsed.messages as Array<{ role?: string; content?: string }>)
        : [];
      const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";

      if (req.headers.authorization === "Bearer sk-ratelimit") {
        res.writeHead(429, { "Content-Type": "text/plain" });
        res.end("429 rate limit exceeded");
        return;
      }

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      activeResponse = res;

      if (lastUser.includes("PARTIAL_STREAM_ERROR") && parsed.model === "gpt-4.1-mini") {
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "PartialChunk" } }],
          })}\n\n`,
        );
        await new Promise((r) => setTimeout(r, 15));
        res.destroy(new Error("mid-stream disconnect"));
        return;
      }

      if (lastUser.includes("SLOW_ABORT")) {
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "Starting..." } }],
          })}\n\n`,
        );
        return;
      }

      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { reasoning_content: "Thinking step" } }],
        })}\n\n`,
      );
      await new Promise((r) => setTimeout(r, 15));
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { content: `Echo: ${lastUser}` } }],
        })}\n\n`,
      );
      res.write(`data: [DONE]\n\n`);
      res.end();
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return {
    async listen(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      return `http://127.0.0.1:${port}/v1`;
    },
    async close(): Promise<void> {
      activeResponse?.end();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("Orchestrator + OpenAI SSE + HostBridgeServer", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function createHarness() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-orch-test-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const mockApi = startMockOpenAiServer();
    const baseUrl = await mockApi.listen();
    cleanups.push(() => mockApi.close());

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      routinePollMs: 0,
    });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    orchestrator.saveCredential({
      providerId: "openai",
      apiKey: "sk-test-123",
      baseUrl,
    });

    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const bridgeInfo = await bridge.start();
    cleanups.push(() => bridge.stop());

    return { orchestrator, bridge, bridgeInfo, baseUrl };
  }

  it("streams OpenAI SSE responses sequentially through the FIFO queue and pushes over WebSocket", async () => {
    const { orchestrator, bridgeInfo } = await createHarness();

    const parsedPair = parsePairingUrl(bridgeInfo.pairingUrl);
    assert.ok(parsedPair);
    assert.equal(parsedPair.token, bridgeInfo.token);
    assert.ok(bridgeInfo.qrDataUrl?.startsWith("data:image/png;base64,"));

    const localHttpUrl = `http://127.0.0.1:${bridgeInfo.port}`;

    const unauth = await fetch(`${localHttpUrl}/api/agents`);
    assert.equal(unauth.status, 401);

    const wsEvents: WsServerEvent[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${bridgeInfo.port}/ws`, {
      headers: { Authorization: `Bearer ${bridgeInfo.token}` },
    });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    cleanups.push(() => {
      ws.close();
    });
    ws.on("message", (raw) => {
      wsEvents.push(JSON.parse(raw.toString("utf8")) as WsServerEvent);
    });

    const agent = orchestrator.createAgent({
      name: "SSE Agent",
      role: "Tester",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      permissionMode: "full-access",
    });

    const completedPromise = new Promise<void>((resolve) => {
      let doneCount = 0;
      const unsub = orchestrator.subscribe((ev) => {
        if (ev.type === "message.completed" && ev.message.role === "assistant") {
          doneCount++;
          if (doneCount === 2) {
            unsub();
            resolve();
          }
        }
      });
    });

    await orchestrator.sendMessage({ agentId: agent.id, prompt: "One", attachmentPaths: [] });
    await orchestrator.sendMessage({ agentId: agent.id, prompt: "Two", attachmentPaths: [] });
    await completedPromise;

    const threadId = agent.activeThreadId;
    assert.ok(threadId);
    const messages = orchestrator.listMessages(threadId);
    const assistantReplies = messages.filter((m) => m.role === "assistant");
    assert.equal(assistantReplies.length, 2);
    assert.equal(assistantReplies[0]?.content, "Echo: One");
    assert.equal(assistantReplies[0]?.reasoning, "Thinking step");
    assert.equal(assistantReplies[1]?.content, "Echo: Two");

    const agentsRes = await fetch(`${localHttpUrl}/api/agents`, {
      headers: { Authorization: `Bearer ${bridgeInfo.token}` },
    });
    assert.equal(agentsRes.status, 200);
    const body = (await agentsRes.json()) as { agents: Array<{ id: string }> };
    assert.equal(body.agents.length, 1);

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(
      wsEvents.some((ev) => ev.type === "message.delta" && ev.textDelta?.includes("Echo: One")),
      true,
    );
  });

  it("aborts a running turn cleanly when requested", async () => {
    const { orchestrator } = await createHarness();
    const agent = orchestrator.createAgent({
      name: "Abort Agent",
      role: "Tester",
      accent: "rose",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      permissionMode: "full-access",
    });

    const abortedPromise = new Promise<void>((resolve) => {
      const unsub = orchestrator.subscribe((ev) => {
        if (ev.type === "message.delta" && ev.textDelta?.includes("Starting")) {
          orchestrator.abortAgent(agent.id);
        }
        if (ev.type === "message.completed" && ev.message.status === "interrupted") {
          unsub();
          resolve();
        }
      });
    });

    await orchestrator.sendMessage({
      agentId: agent.id,
      prompt: "SLOW_ABORT",
      attachmentPaths: [],
    });
    await abortedPromise;

    const msgs = orchestrator.listMessages(agent.activeThreadId ?? "");
    const last = msgs[msgs.length - 1];
    assert.equal(last?.status, "interrupted");
    assert.equal(last?.content, "Starting...");
  });

  it("enforces workspace-only and fail-closed ACP permission rules", async () => {
    const { orchestrator } = await createHarness();
    const agent = orchestrator.createAgent({
      name: "ACP Guard Agent",
      role: "Coder",
      accent: "cyan",
      providerId: "acp",
      model: "default",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const acpOptions = [
      { optionId: "allow-always-1", kind: "allow_always" },
      { optionId: "allow-once-1", kind: "allow_once" },
      { optionId: "reject-once-1", kind: "reject_once" },
    ];

    // Inside workspace edit -> allowed
    const inWorkspacePolicy = classifyAcpPermission(
      {
        kind: "edit",
        rawInput: { path: path.join(agent.workspacePath, "src/index.ts") },
      },
      agent,
    );
    assert.equal(inWorkspacePolicy, "allow");
    assert.equal(pickPermissionOptionId(acpOptions, "workspace-only", "allow"), "allow-once-1");

    // Outside workspace path -> hard reject
    const escapePolicy = classifyAcpPermission(
      {
        kind: "edit",
        locations: [{ path: "/etc/passwd" }],
      },
      agent,
    );
    assert.equal(escapePolicy, "reject");
    assert.equal(pickPermissionOptionId(acpOptions, "workspace-only", "reject"), "reject-once-1");

    // Excluded folder inside workspace -> hard reject
    const restrictedAgent = {
      ...agent,
      excludedFolders: [path.join(agent.workspacePath, ".secrets")],
    };
    assert.equal(
      classifyAcpPermission(
        {
          kind: "read",
          rawInput: { filePath: path.join(agent.workspacePath, ".secrets/key.txt") },
        },
        restrictedAgent,
      ),
      "reject",
    );

    // Shell execute in workspace-only -> asks user (or fails closed to reject when headless)
    assert.equal(
      classifyAcpPermission(
        {
          kind: "execute",
          rawInput: { command: "rm -rf /tmp/something" },
        },
        agent,
      ),
      "ask",
    );
    assert.equal(pickPermissionOptionId(acpOptions, "ask"), "reject-once-1");

    // Without reject options available, fails closed with null (cancelled), never selecting allow_once
    assert.equal(
      pickPermissionOptionId([{ optionId: "allow-once-only", kind: "allow_once" }], "workspace-only"),
      null,
    );

    // Full-access selects allow_always/allow
    const fullAccessAgent = { ...agent, permissionMode: "full-access" as const };
    assert.equal(
      classifyAcpPermission({ kind: "execute", rawInput: { command: "ls" } }, fullAccessAgent),
      "allow",
    );
    assert.equal(pickPermissionOptionId(acpOptions, "full-access"), "allow-always-1");
  });

  it("honors defaultProviderId, fails over on mid-stream errors, rotates 429 accounts in runQuickPrompt, and runs cron workflows", async () => {
    const { orchestrator, baseUrl } = await createHarness();

    orchestrator.updateServerSettings({
      defaultProviderId: "openai",
      defaultModel: "gpt-4o",
      backupModels: [{ providerId: "openai", model: "gpt-4o" }],
    });

    // Omitting providerId inherits defaultProviderId & defaultModel from ServerSettings
    const defaultAgent = orchestrator.createAgent({
      name: "Default Provider Agent",
      role: "Helper",
      accent: "sky",
      model: "",
      systemPrompt: "",
      permissionMode: "full-access",
    });
    assert.equal(defaultAgent.providerId, "openai");
    assert.equal(defaultAgent.model, "gpt-4o");

    // Primary model "gpt-4.1-mini" fails mid-stream AFTER emitting partial text -> must still failover to "gpt-4o"
    const failoverAgent = orchestrator.createAgent({
      name: "Failover Agent",
      role: "Helper",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      permissionMode: "full-access",
    });
    const failoverDone = new Promise<void>((resolve) => {
      const unsub = orchestrator.subscribe((ev) => {
        if (
          ev.type === "message.completed" &&
          ev.message.agentId === failoverAgent.id &&
          ev.message.role === "assistant"
        ) {
          unsub();
          resolve();
        }
      });
    });
    await orchestrator.sendMessage({
      agentId: failoverAgent.id,
      prompt: "PARTIAL_STREAM_ERROR",
      attachmentPaths: [],
    });
    await failoverDone;
    const failoverMsgs = orchestrator.listMessages(failoverAgent.activeThreadId ?? "");
    const lastFailoverReply = failoverMsgs[failoverMsgs.length - 1];
    assert.equal(lastFailoverReply?.status, "completed");
    assert.ok(lastFailoverReply?.content.includes("Echo: PARTIAL_STREAM_ERROR"));
    assert.ok(lastFailoverReply?.reasoning.includes("Automatic Failover → openai / gpt-4o"));

    // Multi-account 429 rotation in runQuickPrompt
    const badAcc = orchestrator.createProviderAccount({
      providerId: "openai",
      label: "RateLimited",
      authType: "api-key",
      apiKey: "sk-ratelimit",
      baseUrl,
      priority: 0,
      activate: false,
    });
    orchestrator.createProviderAccount({
      providerId: "openai",
      label: "Healthy",
      authType: "api-key",
      apiKey: "sk-test-123",
      baseUrl,
      priority: 0,
      activate: false,
    });
    orchestrator.activateProviderAccount(badAcc.id);
    const quickReply = await orchestrator.runQuickPrompt(defaultAgent.id, "QUICK_POOL_OK");
    assert.equal(quickReply, "Echo: QUICK_POOL_OK");
    const accountsAfter = orchestrator.listProviderAccounts("openai");
    const refreshedBad = accountsAfter.find((a) => a.id === badAcc.id);
    const activeAfter = accountsAfter.find((a) => a.isActive);
    assert.ok(refreshedBad?.cooldownUntil);
    assert.ok(activeAfter && activeAfter.id !== badAcc.id);

    // Scheduled workflow cron execution + minute-bucket deduplication
    const wf = orchestrator.createWorkflow({
      name: "Every Minute Cron",
      description: "Test scheduled DAG",
      nodes: [
        {
          id: "trig-1",
          kind: "trigger",
          title: "Cron Trigger",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          x: 40,
          y: 40,
          scheduleCron: "* * * * *",
        },
        {
          id: "prompt-1",
          kind: "prompt",
          title: "Template Output",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "Scheduled ran: {{input}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          x: 260,
          y: 40,
          scheduleCron: null,
        },
      ],
      edges: [{ id: "e1", fromNodeId: "trig-1", toNodeId: "prompt-1", branch: "always" }],
      steps: [],
    });
    const fixedNow = new Date("2026-11-16T08:15:00.000Z");
    assert.equal(await orchestrator.tickScheduledWorkflows(fixedNow), 1);
    assert.equal(await orchestrator.tickScheduledWorkflows(fixedNow), 0); // Same minute should dedupe
    await new Promise((r) => setTimeout(r, 40));
    const runs = orchestrator.listWorkflowRuns(wf.id);
    assert.equal(runs.length, 1);
    assert.equal(runs[0]?.status, "completed");
  });

  it("supports Anthropic API streaming/tools, cooperative steer without abort, quota account failover, and context-too-long recovery", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-faseb-test-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    // 1. Anthropic API Driver test (SSE + thinking + tool calling + steer)
    let anthropicCallCount = 0;
    const seenSteersInAnthropic: string[] = [];
    const anthropicServer = http.createServer(async (req, res) => {
      if (req.url === "/v1/messages" && req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages?: Array<{ role?: string; content?: unknown }>;
        };
        seenSteersInAnthropic.push(JSON.stringify(body.messages ?? []));
        anthropicCallCount += 1;

        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (anthropicCallCount === 1) {
          res.write(
            `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 42 } } })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "thinking" } })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Plan tool" } })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "tu_1", name: "echo_tool" } })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"q":"hi"}' } })}\n\n`,
          );
          res.write(`data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 18 } })}\n\n`);
          res.write(`data: ${JSON.stringify({ type: "message_stop" })}\n\n`);
          res.end();
          return;
        }
        res.write(
          `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 60 } } })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Anthropic Final Reply" } })}\n\n`,
        );
        res.write(`data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 12 } })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: "message_stop" })}\n\n`);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => anthropicServer.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          anthropicServer.closeAllConnections?.();
          anthropicServer.close(() => resolve());
        }),
    );
    const anthropicPort = (anthropicServer.address() as { port: number }).port;
    const anthropicBase = `http://127.0.0.1:${anthropicPort}/v1`;

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    const anthropicDriver = new AnthropicApiDriver();
    const anthropicDesc = getProviderDescriptor("anthropic");
    assert.ok(anthropicDesc);
    const anthropicAgent = orchestrator.createAgent({
      name: "Claude API Tester",
      role: "Assistant",
      accent: "sky",
      systemPrompt: "Test",
      permissionMode: "full-access",
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      reasoningEffort: "high",
    });

    let steerQueue = ["Please mention SapBot at the end"];
    const collectedEvents: string[] = [];
    for await (const ev of anthropicDriver.runTurn(anthropicDesc, {
      agent: anthropicAgent,
      threadId: anthropicAgent.activeThreadId ?? "t1",
      prompt: "Call echo_tool",
      attachments: [],
      systemPrompt: "You are concise.",
      history: [{ role: "assistant", content: "Prior hello" }],
      apiKey: "sk-ant-test",
      baseUrl: anthropicBase,
      openAiTools: [
        {
          type: "function",
          function: {
            name: "echo_tool",
            description: "Echo",
            parameters: { type: "object", properties: { q: { type: "string" } } },
          },
        },
      ],
      executeTool: async (name, args) => ({
        content: `ran:${name}:${typeof args === "string" ? args : JSON.stringify(args)}`,
        isError: false,
      }),
      consumeSteerMessages: () => {
        const out = [...steerQueue];
        steerQueue = [];
        return out;
      },
      signal: new AbortController().signal,
    })) {
      if (ev.type === "text-delta") collectedEvents.push(`text:${ev.text}`);
      if (ev.type === "reasoning-delta") collectedEvents.push(`think:${ev.text}`);
      if (ev.type === "tool-call") collectedEvents.push(`tool:${ev.name}:${ev.status}`);
    }
    assert.ok(collectedEvents.includes("think:Plan tool"));
    assert.ok(collectedEvents.includes("tool:echo_tool:completed"));
    assert.ok(collectedEvents.includes("text:Anthropic Final Reply"));
    assert.ok(seenSteersInAnthropic[1]?.includes("Please mention SapBot at the end"));

    // 2. Cooperative Steer + Prompt-is-too-long recovery via mock OpenAI server
    let tooLongHitCount = 0;
    const openAiSeenPrompts: string[] = [];
    const customOpenAi = http.createServer(async (req, res) => {
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        const msgs = parsed.messages ?? [];
        const allUserText = msgs
          .filter((m) => m.role === "user")
          .map((m) => m.content ?? "")
          .join("\n");
        openAiSeenPrompts.push(allUserText);

        if (allUserText.includes("FORCE_TOO_LONG") && tooLongHitCount === 0) {
          tooLongHitCount += 1;
          res.writeHead(400, { "Content-Type": "text/plain" });
          res.end("Error: Prompt is too long for model context window");
          return;
        }

        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (allUserText.includes("SLOW_STEER") && !allUserText.includes("Live steering update")) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "FirstChunk " } }] })}\n\n`);
          await new Promise((r) => setTimeout(r, 90));
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "FinishedPart1" } }] })}\n\n`);
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "RecoveredOrSteered" } }] })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => customOpenAi.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          customOpenAi.closeAllConnections?.();
          customOpenAi.close(() => resolve());
        }),
    );
    const customOpenAiBase = `http://127.0.0.1:${(customOpenAi.address() as { port: number }).port}/v1`;

    orchestrator.saveCredential({
      providerId: "openai",
      apiKey: "sk-coop-test",
      baseUrl: customOpenAiBase,
    });
    const steerAgent = orchestrator.createAgent({
      name: "Steer Tester",
      role: "Assistant",
      accent: "emerald",
      systemPrompt: "Test",
      permissionMode: "full-access",
      providerId: "openai",
      model: "gpt-5.4",
    });
    orchestrator.updateAgent({ id: steerAgent.id, busyMessageMode: "steer" });

    const steerCompleted = new Promise<void>((resolve) => {
      const unsub = orchestrator.subscribe((ev) => {
        if (
          ev.type === "message.completed" &&
          ev.message.agentId === steerAgent.id &&
          ev.message.role === "assistant"
        ) {
          unsub();
          resolve();
        }
      });
    });
    await orchestrator.sendMessage({
      agentId: steerAgent.id,
      prompt: "SLOW_STEER",
      attachmentPaths: [],
    });
    await new Promise((r) => setTimeout(r, 30));
    const steerRes = await orchestrator.sendMessage({
      agentId: steerAgent.id,
      prompt: "STEER_FOCUS_NOW",
      attachmentPaths: [],
    });
    assert.equal(steerRes.queued, true);
    await steerCompleted;
    const steerThreadMsgs = orchestrator.listMessages(steerAgent.activeThreadId ?? "");
    const finalSteerReply = steerThreadMsgs.filter((m) => m.role === "assistant").pop();
    assert.equal(finalSteerReply?.status, "completed");
    assert.ok(finalSteerReply?.content.includes("FirstChunk "));
    assert.ok(finalSteerReply?.content.includes("RecoveredOrSteered"));
    assert.ok(openAiSeenPrompts.some((p) => p.includes("STEER_FOCUS_NOW")));

    // 3. Context too long recovery clears session and retries after compacting
    const recoverThreadId = steerAgent.activeThreadId ?? "";
    for (let i = 0; i < 8; i += 1) {
      db.createMessage({
        threadId: recoverThreadId,
        agentId: steerAgent.id,
        role: i % 2 === 0 ? "user" : "assistant",
        content: `Filler history entry ${i} referencing /tmp/project-${i}.ts`,
        status: "completed",
      });
    }
    db.saveProviderSession(steerAgent.id, recoverThreadId, "openai", "stale-session-xyz");
    const recoverDone = new Promise<void>((resolve) => {
      const unsub = orchestrator.subscribe((ev) => {
        if (
          ev.type === "message.completed" &&
          ev.message.agentId === steerAgent.id &&
          ev.message.role === "assistant"
        ) {
          unsub();
          resolve();
        }
      });
    });
    await orchestrator.sendMessage({
      agentId: steerAgent.id,
      prompt: "FORCE_TOO_LONG",
      attachmentPaths: [],
    });
    await recoverDone;
    assert.equal(db.getProviderSession(steerAgent.id, recoverThreadId, "openai"), null);
    const recoverReply = orchestrator
      .listMessages(recoverThreadId)
      .filter((m) => m.role === "assistant")
      .pop();
    assert.equal(recoverReply?.status, "completed");
    assert.ok(recoverReply?.content.includes("RecoveredOrSteered"));

    // 4. Proactive >=95% quota account failover in pickAvailableAccount
    const highQuotaDir = path.join(dir, "codex-high-quota");
    const healthyDir = path.join(dir, "codex-healthy");
    await mkdir(path.join(highQuotaDir, "sessions", "2026", "11", "16"), { recursive: true });
    await mkdir(path.join(healthyDir, "sessions", "2026", "11", "16"), { recursive: true });
    for (const profileDir of [highQuotaDir, healthyDir]) {
      await writeFile(
        path.join(profileDir, "auth.json"),
        JSON.stringify({ tokens: { access_token: "test-quota-credential" } }),
      );
    }
    const futureResetEpoch = Math.floor(Date.now() / 1000) + 3600;
    await writeFile(
      path.join(highQuotaDir, "sessions", "2026", "11", "16", "rollout-a.jsonl"),
      JSON.stringify({
        timestamp: new Date().toISOString(),
        payload: {
          type: "token_count",
          info: { total_token_usage: { input_tokens: 100, output_tokens: 50 } },
          rate_limits: { primary: { used_percent: 98, window_minutes: 300, resets_at: futureResetEpoch } },
        },
      }),
      "utf8",
    );
    await writeFile(
      path.join(healthyDir, "sessions", "2026", "11", "16", "rollout-b.jsonl"),
      JSON.stringify({
        timestamp: new Date().toISOString(),
        payload: {
          type: "token_count",
          info: { total_token_usage: { input_tokens: 10, output_tokens: 5 } },
          rate_limits: { primary: { used_percent: 25, window_minutes: 300, resets_at: futureResetEpoch } },
        },
      }),
      "utf8",
    );
    const accHigh = orchestrator.createProviderAccount({
      providerId: "codex",
      label: "Almost Exhausted",
      email: "a@example.com",
      authType: "subscription",
      profileDir: highQuotaDir,
      priority: 0,
      activate: true,
    });
    const accHealthy = orchestrator.createProviderAccount({
      providerId: "codex",
      label: "Fresh Pool",
      email: "b@example.com",
      authType: "subscription",
      profileDir: healthyDir,
      priority: 0,
      activate: false,
    });
    const picked = db.pickAvailableAccount("codex", accHigh.id);
    assert.equal(picked.accountId, accHealthy.id);
  });

  it("tests live provider connections via orchestrator and /api/providers/:id/test while starting with 0 agents", async () => {
    const { orchestrator, bridgeInfo, baseUrl } = await createHarness();
    assert.equal(orchestrator.listAgents().length, 0);

    // 1. Live turn succeeds against configured OpenAI endpoint
    const livePass = await orchestrator.testProviderConnection({
      providerId: "openai",
      model: "gpt-4o-mini",
      liveTurn: true,
    });
    assert.equal(livePass.ok, true);
    assert.equal(livePass.configured, true);
    assert.equal(livePass.available, true);
    assert.equal(livePass.liveChecked, true);
    assert.equal(livePass.model, "gpt-4o-mini");
    assert.ok(typeof livePass.latencyMs === "number" && livePass.latencyMs >= 0);
    assert.match(livePass.detail, /Echo: Reply with OK\./);

    // 2. Unconfigured provider returns clean ok: false without throwing
    const missingCred = await orchestrator.testProviderConnection({
      providerId: "anthropic-api",
      liveTurn: true,
    });
    assert.equal(missingCred.ok, false);
    assert.equal(missingCred.liveChecked, false);

    // 3. HTTP route /api/providers/:id/test returns valid payload for authenticated clients
    const resOk = await fetch(`http://127.0.0.1:${bridgeInfo.port}/api/providers/openai/test`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bridgeInfo.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: "gpt-4o", liveTurn: true }),
    });
    assert.equal(resOk.status, 200);
    const jsonOk = (await resOk.json()) as {
      result: { ok: boolean; liveChecked: boolean; model: string; detail: string };
    };
    assert.equal(jsonOk.result.ok, true);
    assert.equal(jsonOk.result.liveChecked, true);
    assert.equal(jsonOk.result.model, "gpt-4o");

    // 4. Failing live turn (HTTP 429) surfaces error cleanly with liveChecked: true
    orchestrator.saveCredential({
      providerId: "openai",
      apiKey: "sk-ratelimit",
      baseUrl,
    });
    const failedTurn = await orchestrator.testProviderConnection({
      providerId: "openai",
      liveTurn: true,
    });
    assert.equal(failedTurn.ok, false);
    assert.equal(failedTurn.liveChecked, true);
    assert.match(failedTurn.detail, /429/);
  });
});
