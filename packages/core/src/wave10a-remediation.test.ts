import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { McpOAuthManager } from "./mcp/mcp-oauth.js";
import { classifyAcpPermission, extractAcpToolCallPaths } from "./providers/acp-driver.js";
import { CodexCliDriver } from "./providers/codex-cli-driver.js";
import { buildMcpServerEntries, writePiMcpExtensionFile } from "./providers/mcp-config-helper.js";
import { OpenCodeCliDriver } from "./providers/opencode-cli-driver.js";
import { PiRpcDriver } from "./providers/pi-rpc-driver.js";
import { ProviderRegistry } from "./providers/registry.js";
import {
  buildInstanceBundle,
  exportInstanceZipBuffer,
  extractZipArchive,
} from "./services/instance-transfer.js";
import {
  curateSkillsDirectory,
  readSkillUsageManifest,
  recordSkillUsage,
  restoreArchivedSkill,
  setSkillPinned,
} from "./services/skill-curator.js";
import { runSandboxedCodeExecution } from "./tools/code-execution-sandbox.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createOrchestratorEnv() {
  const dir = makeTempDir("sapbot-wave10a-");
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const registry = new ProviderRegistry();
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: ws,
    registry,
    routinePollMs: 0,
  });
  return { dir, ws, db, orchestrator };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 10A: Core Permissions, Runtime Safety, Automations, Drivers & Security", () => {
  it("A1: preserves Global Turbo promotion inside executeTool and strips OPENAI_API_KEY in Codex disableTools", async () => {
    const { dir, orchestrator, db } = createOrchestratorEnv();
    const externalDir = path.join(dir, "outside-workspace");
    mkdirSync(externalDir, { recursive: true });
    writeFileSync(path.join(externalDir, "secret-note.txt"), "needle_turbo_123", "utf8");

    const agent = orchestrator.createAgent({
      name: "TurboCheck",
      role: "Worker",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    // Enable Global Turbo Mode
    orchestrator.updateServerSettings({
      globalTurboModeEnabled: true,
      globalTurboAcknowledgedAt: new Date().toISOString(),
    });

    const mockServer = http.createServer(async (req, res) => {
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as { messages?: Array<{ role: string }> };
        const hasToolResult = (body.messages ?? []).some((m) => m.role === "tool");
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (!hasToolResult) {
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_1",
                        type: "function",
                        function: {
                          name: "list_files",
                          arguments: JSON.stringify({ path: externalDir }),
                        },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
          );
          res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n');
        } else {
          res.write('data: {"choices":[{"index":0,"delta":{"content":"Listed external ok"}}]}\n\n');
          res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n');
        }
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const port = (mockServer.address() as { port: number }).port;
    orchestrator.saveCredential({
      providerId: "openai",
      apiKey: "sk-test-openai",
      baseUrl: `http://127.0.0.1:${port}/v1`,
      defaultModel: "gpt-4o",
    });

    try {
      const reply = await orchestrator.runQuickPrompt(agent.id, "List outside workspace", [], {
        nonInteractive: false,
        triggerOrigin: "owner",
      });
      assert.match(reply, /Listed external ok/);

      // Codex CLI disableTools must strip host secrets / OPENAI_API_KEY
      const capturePath = path.join(dir, "codex-env.json");
      const mockCodexBin = path.join(dir, "mock-codex.mjs");
      writeFileSync(
        mockCodexBin,
        `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(capturePath)}, JSON.stringify({
  hasOpenAiKey: Boolean(process.env.OPENAI_API_KEY),
  openAiKey: process.env.OPENAI_API_KEY ?? null,
}));
console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "ok" } }));
console.log(JSON.stringify({ type: "turn.completed" }));
`,
        { mode: 0o755 },
      );
      const prevEnvKey = process.env.OPENAI_API_KEY;
      process.env.OPENAI_API_KEY = "sk-host-secret-should-strip";
      try {
        const driver = new CodexCliDriver();
        const descriptor = new ProviderRegistry().getDescriptor("codex");
        assert.ok(descriptor);
        const events: unknown[] = [];
        for await (const ev of driver.runTurn(
          { ...descriptor, cliBinary: mockCodexBin },
          {
            agent: { ...agent, permissionMode: "full-access" },
            threadId: "t-codex",
            prompt: "Summarize",
            attachments: [],
            systemPrompt: "",
            history: [],
            disableTools: true,
            signal: AbortSignal.timeout(5000),
          },
        )) {
          events.push(ev);
        }
        const captured = JSON.parse(readFileSync(capturePath, "utf8")) as { hasOpenAiKey: boolean };
        assert.equal(captured.hasOpenAiKey, false);
        assert.ok(events.length > 0);
      } finally {
        if (prevEnvKey === undefined) delete process.env.OPENAI_API_KEY;
        else process.env.OPENAI_API_KEY = prevEnvKey;
      }
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
      orchestrator.dispose();
      db.close();
    }
  });

  it("A2: guards live steer compatibility and enforces maxTurnsPerHour + 429 side-effect block in runQuickPrompt", async () => {
    const { orchestrator, db } = createOrchestratorEnv();
    let openAiCalls = 0;
    const mockServer = http.createServer(async (req, res) => {
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as { messages?: Array<{ role: string }> };
        openAiCalls += 1;

        if (openAiCalls === 1) {
          // Turn 1: call write_file (non-read side effect!) then hit 429 on second step -> must NOT failover/retry
          const hasToolResult = (body.messages ?? []).some((m) => m.role === "tool");
          if (hasToolResult) {
            res.writeHead(429, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: { message: "rate limit 429 after write" } }));
            return;
          }
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_w",
                        type: "function",
                        function: {
                          name: "write_file",
                          arguments: JSON.stringify({ path: "side.txt", content: "hello" }),
                        },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
          );
          res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n');
          res.end("data: [DONE]\n\n");
          return;
        }
        // Subsequent call during openAiCalls === 2 stays 429 if failover were attempted
        if (openAiCalls === 2) {
          res.writeHead(429, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "rate limit 429 after write" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write('data: {"choices":[{"index":0,"delta":{"content":"Never reached"}}]}\n\n');
        res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n');
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const port = (mockServer.address() as { port: number }).port;
    orchestrator.saveCredential({
      providerId: "openai",
      apiKey: "sk-test-1",
      baseUrl: `http://127.0.0.1:${port}/v1`,
      defaultModel: "gpt-4o",
    });

    try {
      const createdQuickAgent = orchestrator.createAgent({
        name: "QuickGuard",
        role: "Ops",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "full-access",
      });
      const agent = orchestrator.updateAgent({
        id: createdQuickAgent.id,
        maxTurnsPerHour: 1,
        backupModels: [{ providerId: "openai", model: "gpt-4.1-mini" }],
      });

      // Side effect recorded on tool call must block 429 failover to backup model
      await assert.rejects(() => orchestrator.runQuickPrompt(agent.id, "Write and fail"), /429|rate limit/i);
      assert.equal(openAiCalls, 2); // initial tool call + 429 response; NO failover attempt

      // Second quick prompt within the hour is blocked by maxTurnsPerHour: 1
      await assert.rejects(
        () => orchestrator.runQuickPrompt(agent.id, "Second turn"),
        /rate limit reached|turns per hour/i,
      );

      // Minimal disabled-tools summary calls still bypass user turn cap
      openAiCalls = 99;
      const minimalReply = await orchestrator.runQuickPrompt(agent.id, "Summarize", [], {
        minimalContext: true,
        disableTools: true,
      });
      assert.equal(minimalReply, "Never reached");

      // Seed an active interactive owner run and verify a queued non-interactive/mismatched item does NOT live-steer into it
      const runnerAny = (
        orchestrator as unknown as {
          turnRunner: {
            activeSteerableRuns: Map<string, Record<string, unknown>>;
            pendingSteers: Map<string, string[]>;
            nonInteractiveQueueItemIds: Set<string>;
          };
        }
      ).turnRunner;
      assert.ok(agent.activeThreadId);
      const queued = db.enqueueMessage({
        threadId: agent.activeThreadId,
        agentId: agent.id,
        prompt: "Background routine steer",
        attachments: [],
      });
      runnerAny.activeSteerableRuns.set(agent.id, {
        threadId: agent.activeThreadId,
        nonInteractive: false,
        triggerOrigin: "owner",
        providerId: "openai",
        model: "gpt-4o",
      });
      runnerAny.nonInteractiveQueueItemIds.add(queued.id);
      await orchestrator.steerQueueItemNow(queued.id);
      assert.equal(runnerAny.pendingSteers.get(agent.id) ?? undefined, undefined);
      runnerAny.activeSteerableRuns.delete(agent.id);
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
      orchestrator.dispose();
      db.close();
    }
  });

  it("A3: blocks runRoutineNow/resumeWorkflowRun on ESTOP, validates allowAutomation across workflows, and marks multi-agent routines atomically", async () => {
    const { orchestrator, db } = createOrchestratorEnv();
    try {
      const a1 = orchestrator.updateAgent({
        id: orchestrator.createAgent({
          name: "PrimaryAuto",
          role: "Lead",
          accent: "sky",
          providerId: "openai",
          model: "gpt-4o",
          systemPrompt: "",
          permissionMode: "workspace-only",
        }).id,
        allowAutomation: true,
      });
      const a2Denied = orchestrator.updateAgent({
        id: orchestrator.createAgent({
          name: "NoAutoDownstream",
          role: "Guard",
          accent: "amber",
          providerId: "openai",
          model: "gpt-4o",
          systemPrompt: "",
          permissionMode: "workspace-only",
        }).id,
        allowAutomation: false,
      });

      const routine = orchestrator.createRoutine({
        agentId: a1.id,
        name: "Multi-step Check",
        prompt: "Start step",
        intervalMinutes: 60,
        enabled: true,
      });
      orchestrator.createRoutineFlowLink({
        routineId: routine.id,
        fromAgentId: a1.id,
        toAgentId: a2Denied.id,
        instruction: "Process output",
      });

      // Multi-agent routine handoff to disabled downstream agent marks routine "error" (never overwritten/pre-completed)
      const orchWithTurnRunner = orchestrator as unknown as {
        turnRunner: { runQuickPrompt: (...args: unknown[]) => Promise<string> };
      };
      const origQuick = orchWithTurnRunner.turnRunner.runQuickPrompt.bind(orchWithTurnRunner.turnRunner);
      orchWithTurnRunner.turnRunner.runQuickPrompt = async () => "Primary result";
      const updatedRoutine = await orchestrator.runRoutineNow(routine.id);
      orchWithTurnRunner.turnRunner.runQuickPrompt = origQuick;
      assert.equal(updatedRoutine?.lastStatus, "error");
      assert.match(updatedRoutine?.lastOutputPreview ?? "", /Automation disabled/i);

      // Workflows referencing an agent with allowAutomation=false are blocked on run, cron, webhook, and resume
      const blockedWf = orchestrator.createWorkflow({
        name: "Blocked Automation WF",
        description: "",
        nodes: [
          {
            id: "trig",
            kind: "trigger",
            title: "Cron",
            agentId: null,
            providerId: null,
            model: null,
            promptTemplate: "",
            conditionExpr: "",
            outputTargetType: "none",
            outputTargetId: null,
            x: 0,
            y: 0,
            scheduleCron: "* * * * *",
          },
          {
            id: "step1",
            kind: "agent",
            title: "Restricted",
            agentId: a2Denied.id,
            providerId: null,
            model: null,
            promptTemplate: "Hi",
            conditionExpr: "",
            outputTargetType: "none",
            outputTargetId: null,
            x: 120,
            y: 0,
            scheduleCron: null,
          },
        ],
        edges: [{ id: "e1", fromNodeId: "trig", toNodeId: "step1", branch: "always" }],
        steps: [],
      });

      await assert.rejects(() => orchestrator.runWorkflow(blockedWf.id, "go"), /automation disabled/i);

      // Cron tick does not falsely increment triggeredCount when workflow is blocked
      const cronCount = await orchestrator.tickScheduledWorkflows(new Date("2026-12-01T10:00:00Z"));
      assert.equal(cronCount, 0);

      // Webhook targeting blocked/invalid workflow returns ok: false
      const badHook = orchestrator.createWebhook({
        name: "WF Hook",
        slug: "blocked-wf-hook",
        secret: "sec-123",
        targetType: "workflow",
        targetId: blockedWf.id,
        promptTemplate: "{{payload}}",
        enabled: true,
      });
      const hookRes = await orchestrator.triggerWebhookBySlug(badHook.slug, "sec-123", "payload");
      assert.equal(hookRes.ok, false);
      assert.match(hookRes.message, /automation disabled/i);

      // Interrupted workflow run cannot be resumed while ESTOP is active, nor if allowAutomation=false
      const interruptedRun = db.createWorkflowRun(blockedWf.id, "in", [
        {
          stepId: "trig",
          stepName: "Cron",
          agentId: a2Denied.id,
          status: "completed",
          output: "ok",
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          sideEffectStatus: "none",
        },
      ]);
      db.updateWorkflowRun(interruptedRun.id, "interrupted", interruptedRun.stepResults);

      await assert.rejects(
        () => orchestrator.resumeWorkflowRun(interruptedRun.id, { confirmUncertainSideEffects: true }),
        /automation disabled/i,
      );

      // Engage ESTOP -> runRoutineNow and resumeWorkflowRun both throw immediately
      orchestrator.engageEmergencyStop({ by: "Owner", reason: "Test ESTOP" });
      await assert.rejects(() => orchestrator.runRoutineNow(routine.id), /ESTOP/i);
      await assert.rejects(() => orchestrator.resumeWorkflowRun(interruptedRun.id), /ESTOP/i);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("A4: forwards Pi MCP bridge, tightens ACP path extraction, enforces OAuth forceRefresh null, fixes sandbox readFile range, preserves skill stats, and handles Knowledge Sync delete/conflict", async () => {
    const dir = makeTempDir("sapbot-wave10a-a4-");

    // 1. Pi MCP extension forwarding + cleanup
    const entries = buildMcpServerEntries({
      agent: {
        id: "a1",
        name: "PiAgent",
        role: "Dev",
        description: "",
        accent: "sky",
        avatarShape: "bulat",
        providerId: "pi",
        model: "default",
        preferredAccountId: null,
        reasoningEffort: "medium",
        fastMode: false,
        ultrafast: false,
        chatColor: null,
        chatColorLight: null,
        systemPrompt: "",
        mandatePolicy: "",
        systemPromptLocked: false,
        workspacePath: dir,
        permissionMode: "workspace-only",
        executionSandbox: "host",
        computerUse: false,
        allowAutomation: true,
        allowNewChat: true,
        quickAcknowledgement: true,
        busyMessageMode: "default",
        browserProfile: "default",
        notificationLevel: "default",
        backupModels: [],
        backupModelsAutomatic: true,
        allowedFolders: [],
        excludedFolders: [],
        pinned: false,
        hidden: false,
        muted: false,
        maxTurnsPerHour: 0,
        monthlyBudgetUsd: 0,
        budgetWarnPercent: 80,
        budgetHardStopEnabled: false,
        parentAgentId: null,
        goals: [],
        customCommand: null,
        status: "idle",
        activeThreadId: null,
        createdAt: "",
        updatedAt: "",
      },
      threadId: "t",
      prompt: "hi",
      attachments: [],
      systemPrompt: "",
      history: [],
      signal: new AbortController().signal,
      mcpBridge: {
        runId: "r-1",
        url: "http://127.0.0.1:4000/mcp",
        token: "tok",
        stdioCommand: "node",
        stdioArgs: ["bridge.js"],
        stdioEnv: { SAPBOT_BRIDGE_TOKEN: "tok" },
        unregister: () => {},
        subscribeActivity: () => () => {},
      },
    });
    const piFiles = writePiMcpExtensionFile(entries, [
      {
        type: "function",
        function: { name: "read_file", description: "Read", parameters: { type: "object", properties: {} } },
      },
    ]);
    assert.ok(piFiles.extensionPath && existsSync(piFiles.extensionPath));
    assert.ok(piFiles.mcpJsonPath && existsSync(piFiles.mcpJsonPath));
    assert.match(readFileSync(piFiles.extensionPath, "utf8"), /read_file/);
    piFiles.cleanup();
    assert.equal(existsSync(piFiles.extensionPath), false);

    const fakePi = path.join(dir, "mock-pi.mjs");
    const piTrace = path.join(dir, "pi-trace.json");
    writeFileSync(
      fakePi,
      `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(piTrace)}, JSON.stringify({ argv: process.argv.slice(2), mcpCfg: process.env.SAPBOT_PI_MCP_CONFIG ?? null }));
process.stdin.on("data", () => {
  console.log(JSON.stringify({ type: "agent_settled" }));
});
`,
      { mode: 0o755 },
    );
    const piDriver = new PiRpcDriver();
    const piDesc = new ProviderRegistry().getDescriptor("pi");
    assert.ok(piDesc);
    for await (const _ of piDriver.runTurn(
      { ...piDesc, cliBinary: fakePi },
      {
        agent: {
          permissionMode: "workspace-only",
          model: "default",
          workspacePath: dir,
          allowedFolders: [],
          excludedFolders: [],
        } as never,
        threadId: "t-pi",
        prompt: "hi",
        attachments: [],
        systemPrompt: "",
        history: [],
        signal: AbortSignal.timeout(5000),
        mcpBridge: {
          runId: "r-2",
          url: "http://127.0.0.1:4000/mcp",
          token: "tok",
          stdioCommand: "node",
          stdioArgs: ["bridge.js"],
          stdioEnv: { SAPBOT_BRIDGE_TOKEN: "tok" },
          unregister: () => {},
          subscribeActivity: () => () => {},
        },
      },
    )) {
      // drain
    }
    const piSeen = JSON.parse(readFileSync(piTrace, "utf8")) as { argv: string[]; mcpCfg: string | null };
    assert.ok(piSeen.argv.includes("--extension"));
    assert.ok(piSeen.mcpCfg);

    // 2. ACP path extraction ignores regex /foo/g and URL routes /v1/models
    const acpPaths = extractAcpToolCallPaths({
      toolName: "grep",
      rawInput: { pattern: "/foo/g", route: "/v1/models", note: "/tmp/ignored-on-note" },
    });
    assert.deepEqual(acpPaths, []);
    assert.equal(
      classifyAcpPermission(
        { kind: "search", rawInput: { pattern: "/foo/g", route: "/v1/models" } },
        {
          permissionMode: "workspace-only",
          workspacePath: dir,
          allowedFolders: [],
          excludedFolders: [],
        } as never,
        dir,
      ),
      "allow",
    );

    // 3. OpenCode "ask" mode allows read tools & sapbot MCP + passes --variant
    const fakeOc = path.join(dir, "mock-opencode.mjs");
    const ocTrace = path.join(dir, "oc-trace.json");
    writeFileSync(
      fakeOc,
      `#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
const cfg = process.env.OPENCODE_CONFIG ? JSON.parse(readFileSync(process.env.OPENCODE_CONFIG, "utf8")) : null;
writeFileSync(${JSON.stringify(ocTrace)}, JSON.stringify({ argv: process.argv.slice(2), cfg }));
console.log(JSON.stringify({ type: "step_finish", part: { reason: "stop" } }));
`,
      { mode: 0o755 },
    );
    const ocDriver = new OpenCodeCliDriver();
    const ocDesc = new ProviderRegistry().getDescriptor("opencode");
    assert.ok(ocDesc);
    for await (const _ of ocDriver.runTurn(
      { ...ocDesc, cliBinary: fakeOc },
      {
        agent: {
          permissionMode: "ask",
          reasoningEffort: "high",
          model: "opencode/gpt-5",
          workspacePath: dir,
          allowedFolders: [],
          excludedFolders: [],
        } as never,
        threadId: "t",
        prompt: "check",
        attachments: [],
        systemPrompt: "",
        history: [],
        signal: AbortSignal.timeout(5000),
      },
    )) {
      // drain
    }
    const ocSeen = JSON.parse(readFileSync(ocTrace, "utf8")) as {
      argv: string[];
      cfg: { permission: Record<string, string> };
    };
    assert.ok(ocSeen.argv.includes("--variant") && ocSeen.argv.includes("high"));
    assert.equal(ocSeen.cfg.permission.read, "allow");
    assert.equal(ocSeen.cfg.permission.bash, "deny");

    // 4. code-execution-sandbox readFile maps offset/limit to startLine/endLine
    const capturedArgs: Array<Record<string, unknown>> = [];
    await runSandboxedCodeExecution('await readFile("a.txt", 5, 3);', async (_name, args) => {
      capturedArgs.push(args);
      return { content: "ok", isError: false };
    });
    assert.deepEqual(capturedArgs[0], { path: "a.txt", startLine: 5, endLine: 7 });

    // 5. McpOAuthManager forceRefresh returns null when refresh cannot succeed
    const oauthDb = new SapBotDatabase(":memory:");
    oauthDb.saveConnectorConfig("mcp_oauth:srv-1", {
      serverId: "srv-1",
      resourceUrl: "https://mcp.example.com",
      issuer: "https://auth.example.com",
      authorizationEndpoint: "https://auth.example.com/auth",
      tokenEndpoint: "https://auth.example.com/token",
      clientId: "cid",
      redirectUri: "http://127.0.0.1:9999/cb",
      accessToken: "stale-token",
      tokenType: "Bearer",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      accountLabel: null,
      updatedAt: new Date().toISOString(),
    });
    const oauthMgr = new McpOAuthManager(oauthDb);
    assert.equal(await oauthMgr.getAccessToken("srv-1"), "stale-token");
    assert.equal(await oauthMgr.getAccessToken("srv-1", { forceRefresh: true }), null);
    oauthDb.close();

    // 6. skill-curator preserves stats across pin/restore
    const skillsDir = path.join(dir, "skills");
    const mySkillPath = path.join(skillsDir, "deploy-helper", "SKILL.md");
    mkdirSync(path.dirname(mySkillPath), { recursive: true });
    writeFileSync(mySkillPath, "# Deploy Helper\nSteps", "utf8");
    recordSkillUsage(mySkillPath, {
      outcome: "success",
      tokensUsed: 420,
      now: new Date("2026-01-01T00:00:00Z"),
    });
    const pinned = setSkillPinned(skillsDir, "deploy-helper", true, new Date("2026-01-02T00:00:00Z"));
    assert.equal(pinned.successCount, 1);
    assert.equal(pinned.totalTokens, 420);
    assert.equal(pinned.pinned, true);
    setSkillPinned(skillsDir, "deploy-helper", false, new Date("2026-01-02T00:00:00Z"));
    curateSkillsDirectory(skillsDir, { now: new Date("2026-06-01T00:00:00Z") });
    const restored = restoreArchivedSkill(skillsDir, "deploy-helper");
    assert.equal(restored.restored, true);
    const afterManifest = readSkillUsageManifest(skillsDir);
    assert.equal(afterManifest.skills["deploy-helper"]?.successCount, 1);
    assert.equal(afterManifest.skills["deploy-helper"]?.totalTokens, 420);

    // 7. Knowledge sync deletion propagation, keep-primary-flag-secondary resolution, and stable one-way IDs
    const kWs = new WorkspaceManager(path.join(dir, "k-ws"));
    const kDb = new SapBotDatabase(":memory:");
    const kOrch = new SapBotOrchestrator({ db: kDb, workspaceManager: kWs, routinePollMs: 0 });
    const vaultDir = path.join(dir, "kvault");
    const backupDir = path.join(dir, "kbackup");
    mkdirSync(vaultDir, { recursive: true });
    mkdirSync(backupDir, { recursive: true });
    kOrch.updateKnowledgeSyncConfig({
      obsidianVaultPath: vaultDir,
      backupTargetPath: backupDir,
      twoWaySyncEnabled: true,
      conflictPolicy: "keep-primary-flag-secondary",
    });

    // Two-way deletion propagation
    writeFileSync(path.join(vaultDir, "ephemeral.md"), "Temp note", "utf8");
    kOrch.scanAndSyncKnowledgeVault();
    assert.equal(existsSync(path.join(backupDir, "ephemeral.md")), true);
    rmSync(path.join(vaultDir, "ephemeral.md"));
    kOrch.scanAndSyncKnowledgeVault();
    assert.equal(existsSync(path.join(backupDir, "ephemeral.md")), false);

    // keep-primary-flag-secondary resolves without deadlock
    writeFileSync(path.join(vaultDir, "shared.md"), "Primary Edit", "utf8");
    writeFileSync(path.join(backupDir, "shared.md"), "Secondary Edit", "utf8");
    const kpScan = kOrch.scanAndSyncKnowledgeVault();
    assert.equal(kpScan.openConflicts, 0);
    assert.equal(readFileSync(path.join(backupDir, "shared.md"), "utf8"), "Primary Edit");
    assert.equal(kpScan.conflicts[0]?.status, "resolved_keep_primary");

    // One-way conflict keeps stable ID across repeated scans
    kOrch.updateKnowledgeSyncConfig({ twoWaySyncEnabled: false, conflictPolicy: "manual-review" });
    writeFileSync(path.join(vaultDir, "oneway.md"), "Baseline", "utf8");
    kOrch.scanAndSyncKnowledgeVault();
    writeFileSync(path.join(backupDir, "oneway.md"), "Modified Backup", "utf8");
    const ow1 = kOrch.scanAndSyncKnowledgeVault();
    const firstId = ow1.conflicts.find((c) => c.relativePath === "oneway.md")?.id;
    const ow2 = kOrch.scanAndSyncKnowledgeVault();
    const secondId = ow2.conflicts.find((c) => c.relativePath === "oneway.md")?.id;
    assert.ok(firstId);
    assert.equal(secondId, firstId);
    assert.equal(ow2.newConflicts, 0);
    kOrch.dispose();
    kDb.close();
  });

  it("A5: isolates per-IP vs global lockout, clears sitePreview on rotateToken/pause, blocks paused login and ~/.ssh dir browse, enforces Admin PIN + full backup restore, deduplicates ZIP skills, and checks FTS5 backup", async () => {
    const { dir, ws, db, orchestrator } = createOrchestratorEnv();
    const agent = orchestrator.createAgent({
      name: "SecAgent",
      role: "Ops",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const mem = orchestrator.createMemory({
      agentId: agent.id,
      content: "Auth recovery plan",
      tags: ["sec"],
    });
    const bridge = new HostBridgeServer({
      orchestrator,
      host: "127.0.0.1",
      port: 0,
      mode: "vps",
      trustProxy: true,
    });
    await bridge.start();
    const info = await bridge.getInfo();
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      await fetch(`${baseUrl}/api/auth/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${info.token}` },
        body: JSON.stringify({ username: "owner", password: "StrongPassword123!" }),
      });
      orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
      bridge.setAdminPin("2468");

      // Per-IP lockout is NOT reset by a valid login from another IP
      for (let i = 0; i < 5; i += 1) {
        await fetch(`${baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.0.10" },
          body: JSON.stringify({ username: "owner", password: "wrong" }),
        });
      }
      const lockedAttempt1 = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.0.10" },
        body: JSON.stringify({ username: "owner", password: "StrongPassword123!" }),
      });
      assert.equal(lockedAttempt1.status, 429);

      const cleanIpLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.0.20" },
        body: JSON.stringify({ username: "owner", password: "StrongPassword123!" }),
      });
      assert.equal(cleanIpLogin.status, 200);

      // Attacker IP must STILL be 429!
      const lockedAttempt2 = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.0.10" },
        body: JSON.stringify({ username: "owner", password: "StrongPassword123!" }),
      });
      assert.equal(lockedAttempt2.status, 429);

      // Pause blocks new logins with 503 and clears sitePreview tickets
      const sp = (
        bridge as unknown as {
          sitePreview: { tickets: Map<string, unknown>; sessions: Map<string, unknown> };
        }
      ).sitePreview;
      sp.tickets.set("tk1", { siteId: "s1", expiresAt: Date.now() + 60_000 });
      bridge.setPaused(true);
      assert.equal(sp.tickets.size, 0);
      const pausedLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.10.0.30" },
        body: JSON.stringify({ username: "owner", password: "StrongPassword123!" }),
      });
      assert.equal(pausedLogin.status, 503);
      bridge.setPaused(false);

      // rotateToken clears sitePreview sessions
      sp.sessions.set("ss1", { siteId: "s1", expiresAt: Date.now() + 60_000 });
      const newToken = bridge.rotateToken();
      assert.equal(sp.sessions.size, 0);

      // Dot-folder browse (~/.ssh) blocked
      const dotDirRes = await fetch(
        `${baseUrl}/api/fs/dirs?path=${encodeURIComponent(path.join(os.homedir(), ".ssh"))}`,
        {
          headers: { Authorization: `Bearer ${newToken}`, "X-SapBot-Admin-Pin": "2468" },
        },
      );
      assert.equal(dotDirRes.status, 403);

      // Destructive HTTP mutations require Admin PIN + log specific actor (not hardcoded "Mobile")
      const unauthedDelMem = await fetch(`${baseUrl}/api/memories/${encodeURIComponent(mem.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${newToken}` },
      });
      assert.equal(unauthedDelMem.status, 403);

      const authedClearErr = await fetch(
        `${baseUrl}/api/agents/${encodeURIComponent(agent.id)}/clear-error`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${newToken}`, "X-SapBot-Admin-Pin": "2468" },
        },
      );
      assert.equal(authedClearErr.status, 200);
      const audits = db.listAuditLogs({ limit: 20 });
      assert.ok(audits.logs.some((l) => l.action === "Admin PIN Verified" && l.actor !== "Mobile"));

      // Export bundle sanitizes browser proxy credentials & deduplicates ZIP skill slugs
      orchestrator.updateServerSettings({
        browserProfiles: [
          {
            id: "bp1",
            name: "Work",
            proxyUrl: "http://alice:supersecret@proxy.internal:8080",
            userAgent: "",
            createdAt: new Date().toISOString(),
          },
        ],
      });
      mkdirSync(path.join(ws.sharedRoot, "Skills", "dup-skill"), { recursive: true });
      writeFileSync(path.join(ws.sharedRoot, "Skills", "dup-skill", "SKILL.md"), "# Shared", "utf8");
      mkdirSync(path.join(agent.workspacePath, ".sapbot", "skills", "dup-skill"), { recursive: true });
      writeFileSync(
        path.join(agent.workspacePath, ".sapbot", "skills", "dup-skill", "SKILL.md"),
        "# Agent",
        "utf8",
      );

      const bundle = buildInstanceBundle(db, ws, "0.6.2");
      assert.equal(bundle.serverSettings?.browserProfiles?.[0]?.proxyUrl.includes("supersecret"), false);
      const zipEntries = extractZipArchive(exportInstanceZipBuffer(db, ws, "0.6.2"));
      const skillEntries = [...zipEntries.keys()].filter((k) => k.endsWith("/SKILL.md"));
      assert.equal(skillEntries.length, 2);

      // Full portable backup FTS5 rebuild works on exported snapshot
      const exported = db.exportPortableBackup(path.join(dir, "portable.db"));
      const restoredDb = new SapBotDatabase(exported.dbPath);
      const ftsHits = restoredDb.searchMemoriesFts(agent.id, "recovery");
      assert.equal(ftsHits.length, 1);
      restoredDb.close();
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });
});
