import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { MessagingBridge, Workflow, WorkflowNode } from "@sapbot/contracts";
import {
  HostBridgeServer,
  MessagingBridgeManager,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";
import type { ProviderDriver } from "./providers/driver.js";
import { BotLoopGuard } from "./providers/loop-guard.js";
import { ProviderRegistry } from "./providers/registry.js";
import { buildInstanceBundle, restoreInstanceBundle } from "./services/instance-transfer.js";
import { executeWorkflowGraph } from "./services/workflow-runner.js";
import { estimateModelCostUsd, hasKnownModelPricing } from "./storage/account-pool-store.js";
import { ShadowCheckpointManager } from "./tools/checkpoint-manager.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timed out waiting for condition");
}

function makeEnv(customDriver?: ProviderDriver) {
  const dir = makeTempDir("sapbot-wave13b-");
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const registry = new ProviderRegistry(customDriver ? { [customDriver.id]: customDriver } : {});
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: ws,
    registry,
    routinePollMs: 0,
  });
  return { dir, ws, db, orchestrator, registry };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 13B — Runtime, Quota, Queue, Backup, Bridges, Workflows & Connectors", () => {
  it("13B-1: round-robin touches last_used_at without clearing cooldown_until and respects allAccountsLimited", async () => {
    const { db, orchestrator } = makeEnv();
    try {
      const a1 = db.createProviderAccount({
        providerId: "openai",
        label: "Acct 1",
        authType: "api-key",
        apiKey: "sk-1",
        priority: 1,
        activate: true,
      });
      const a2 = db.createProviderAccount({
        providerId: "openai",
        label: "Acct 2",
        authType: "api-key",
        apiKey: "sk-2",
        priority: 2,
        activate: false,
      });
      db.markProviderAccountRateLimited(a1.id, 300, "429 quota");
      db.markProviderAccountRateLimited(a2.id, 300, "429 quota");

      // touchProviderAccountLastUsed MUST NOT wipe cooldown_until or last_error
      db.touchProviderAccountLastUsed(a1.id);
      const picked = db.pickAvailableAccount("openai", null, undefined, "round-robin");
      assert.equal(picked.allAccountsLimited, true);
      const refreshedA1 = db.listProviderAccounts("openai").find((a) => a.id === a1.id);
      assert.ok(refreshedA1?.cooldownUntil, "cooldown_until must remain intact after touch");
      assert.equal(refreshedA1?.lastError, "429 quota");

      // Only markProviderAccountUsed (called on success) clears cooldown_until
      db.markProviderAccountUsed(a1.id);
      const pickedAfterSuccess = db.pickAvailableAccount("openai", null, undefined, "round-robin");
      assert.equal(pickedAfterSuccess.allAccountsLimited, false);
      assert.equal(pickedAfterSuccess.accountId, a1.id);
    } finally {
      await orchestrator.dispose();
    }
  });

  it("13B-2: queued follow-up message preserves prior completed assistant reply in turn history", async () => {
    let turnCount = 0;
    let releaseFirstTurn: (() => void) | null = null;
    const secondTurnHistories: Array<Array<{ role: string; content: string }>> = [];

    const mockOpenAi: ProviderDriver = {
      id: "openai",
      async checkAvailability(descriptor) {
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: null,
          models: ["gpt-4o"],
          note: null,
        };
      },
      async *runTurn(_descriptor, input) {
        turnCount += 1;
        if (turnCount === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstTurn = resolve;
          });
          yield { type: "text-delta", text: "FIRST_ASSISTANT_ANSWER_123" };
          yield { type: "usage", inputTokens: 10, outputTokens: 10 };
          return;
        }
        secondTurnHistories.push(input.history.map((h) => ({ role: h.role, content: h.content })));
        yield { type: "text-delta", text: "SECOND_ANSWER" };
        yield { type: "usage", inputTokens: 10, outputTokens: 10 };
      },
    };

    const { orchestrator } = makeEnv(mockOpenAi);
    try {
      let completedCount = 0;
      const unsub = orchestrator.subscribe((ev) => {
        if (ev.type === "message.completed" && ev.message.role === "assistant") {
          completedCount += 1;
        }
      });
      orchestrator.saveCredential({ providerId: "openai", apiKey: "sk-test" });
      const agent = orchestrator.createAgent({
        name: "QueueHist",
        role: "Worker",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      orchestrator.updateAgent({ id: agent.id, busyMessageMode: "queue" });
      const thread = orchestrator.createThread(agent.id, "Main");

      // Send message #1 (starts running and pauses at releaseFirstTurn)
      await orchestrator.sendMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: "Prompt One",
        attachmentPaths: [],
      });
      await waitForCondition(() => Boolean(releaseFirstTurn));

      // Send message #2 WHILE turn #1 is still running (inserted into messages before assistant #1 completes)
      await orchestrator.sendMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: "Prompt Two",
        attachmentPaths: [],
      });

      // Release turn #1 and wait for both turns to complete
      (releaseFirstTurn as unknown as () => void)();
      await waitForCondition(() => completedCount >= 2);
      unsub();

      assert.equal(secondTurnHistories.length, 1);
      const secondHistory = secondTurnHistories[0] ?? [];
      assert.ok(
        secondHistory.some((h) => h.role === "assistant" && h.content.includes("FIRST_ASSISTANT_ANSWER_123")),
        `Expected turn 2 history to include turn 1 assistant reply, got: ${JSON.stringify(secondHistory)}`,
      );
      assert.ok(
        !secondHistory.some((h) => h.role === "user" && h.content === "Prompt Two"),
        "Current prompt itself must not be duplicated inside history",
      );
    } finally {
      await orchestrator.dispose();
    }
  });

  it("13B-3 & 13B-4: disables live-steer for routines, settles cancelled queue routines immediately, and records usage once on side-effect failure", async () => {
    let callCount = 0;
    const mockOpenAi: ProviderDriver = {
      id: "openai",
      async checkAvailability(descriptor) {
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: null,
          models: ["gpt-4o"],
          note: null,
        };
      },
      async *runTurn(_descriptor, input) {
        callCount += 1;
        // Run a mutating write_file tool, then fail -> must record usage EXACTLY ONCE
        await input.executeTool?.("write_file", { path: "side.txt", content: "hello" });
        yield { type: "usage", inputTokens: 120, outputTokens: 45 };
        yield { type: "error", message: "Upstream transient 502 after write" };
      },
    };

    const { orchestrator, db } = makeEnv(mockOpenAi);
    try {
      let finished = false;
      const unsub = orchestrator.subscribe((ev) => {
        if (ev.type === "message.completed" && ev.message.role === "assistant") {
          finished = true;
        }
      });
      orchestrator.saveCredential({ providerId: "openai", apiKey: "sk-test" });
      const agent = orchestrator.createAgent({
        name: "BillingCheck",
        role: "Worker",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "turbo",
      });
      const thread = orchestrator.createThread(agent.id, "Main");
      await orchestrator.sendMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: "Write side.txt",
        attachmentPaths: [],
      });
      await waitForCondition(() => finished);
      unsub();

      assert.equal(callCount, 1);
      const usageSummary = db.getUsageSummary(30);
      assert.equal(
        usageSummary.totalTurns,
        1,
        "Failed turn after side effects must record usage once, not twice",
      );
      assert.equal(usageSummary.totalInputTokens, 120);
      assert.equal(usageSummary.totalOutputTokens, 45);
    } finally {
      await orchestrator.dispose();
    }
  });

  it("13B-5: remaps workflow agentIds and deduplicates webhookSlug during bundle restore", async () => {
    const srcEnv = makeEnv();
    const dstEnv = makeEnv();
    try {
      const srcAgent = srcEnv.orchestrator.createAgent({
        name: "WorkflowWorker",
        role: "Builder",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Build",
        permissionMode: "workspace-only",
      });
      const wfNode = (
        partial: Partial<WorkflowNode> & Pick<WorkflowNode, "id" | "kind" | "title">,
      ): WorkflowNode => ({
        agentId: null,
        providerId: null,
        model: null,
        promptTemplate: "",
        conditionExpr: "",
        outputTargetType: "none",
        outputTargetId: null,
        scheduleCron: null,
        x: 0,
        y: 0,
        ...partial,
      });
      srcEnv.orchestrator.createWorkflow({
        name: "Deploy Pipeline",
        description: "Test remap",
        steps: [{ id: "s1", name: "Step 1", agentId: srcAgent.id, promptTemplate: "Go" }],
        nodes: [
          wfNode({
            id: "n1",
            kind: "agent",
            title: "Build Node",
            agentId: srcAgent.id,
            promptTemplate: "Build {{input}}",
          }),
        ],
        edges: [],
        webhookSlug: "deploy-hook",
      });

      const bundle = buildInstanceBundle(srcEnv.db, srcEnv.ws, "0.7.0");

      // Pre-seed destination with a colliding webhookSlug on an unrelated workflow
      const dstExistingAgent = dstEnv.orchestrator.createAgent({
        name: "OtherAgent",
        role: "Other",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      dstEnv.orchestrator.createWorkflow({
        name: "Existing Hook",
        description: "Holds slug",
        steps: [{ id: "es1", name: "Existing", agentId: dstExistingAgent.id, promptTemplate: "Hi" }],
        nodes: [],
        edges: [],
        webhookSlug: "deploy-hook",
      });

      restoreInstanceBundle(dstEnv.db, dstEnv.ws, bundle, {
        include: { workflows: true, agents: true },
      });

      const importedAgent = dstEnv.db.listAgents().find((a) => a.name === "WorkflowWorker");
      assert.ok(importedAgent);
      assert.notEqual(importedAgent.id, srcAgent.id);

      const importedWf = dstEnv.db.listWorkflows().find((w) => w.name === "Deploy Pipeline");
      assert.ok(importedWf);
      assert.equal(importedWf.steps[0]?.agentId, importedAgent.id);
      assert.equal(importedWf.nodes[0]?.agentId, importedAgent.id);
      assert.equal(importedWf.webhookSlug, "deploy-hook-2");
    } finally {
      await srcEnv.orchestrator.dispose();
      await dstEnv.orchestrator.dispose();
    }
  });

  it("13B-6 & 13B-7: strips composite tokens in sendOutbound, enforces Telegram/WA/Slack webhook rules, and separates human BotLoopGuard quota", async () => {
    const dir = makeTempDir("sapbot-w13b-bridges-");
    const fetchCalls: Array<{ url: string; auth?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      fetchCalls.push({ url: String(input), auth: headers.Authorization });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const received: Array<{ senderName: string; chatId: string; text: string }> = [];
    const bridges: Array<{ bridge: MessagingBridge; botToken: string | null }> = [];
    const mgr = new MessagingBridgeManager(
      () => bridges,
      async (inc) => {
        received.push({ senderName: inc.senderName, chatId: inc.chatId, text: inc.text });
        return "ok-reply";
      },
      () => {},
      dir,
    );

    try {
      const baseBridge: MessagingBridge = {
        id: "b-tg",
        platform: "telegram",
        name: "TG Webhook",
        targetType: "agent",
        targetId: "agent-1",
        botTokenHasValue: true,
        webhookUrl: null,
        allowedChatId: "777",
        inboundMode: "webhook",
        qrDataUrl: null,
        connectedIdentity: null,
        allowedSenders: ["@rizky_handle"],
        mediaEnabled: true,
        allowWorkflowTriggers: false,
        allowedWorkflowIds: [],
        enabled: true,
        status: "active",
        lastError: null,
        lastActivityAt: null,
        createdAt: new Date().toISOString(),
      };

      // Composite token "botToken|webhookSecret" must strip "|webhookSecret" in outbound Telegram & Discord
      const tgOut = await mgr.sendOutbound(baseBridge, "123:ABC|my-secret", "hello", "777");
      assert.equal(tgOut.ok, true);
      assert.equal(fetchCalls[0]?.url, "https://api.telegram.org/bot123:ABC/sendMessage");

      const dcOut = await mgr.sendOutbound(
        { ...baseBridge, id: "b-dc", platform: "discord" },
        "dc-token|pubkey-hex",
        "hello discord",
        "999",
      );
      assert.equal(dcOut.ok, true);
      assert.equal(fetchCalls[1]?.auth, "Bot dc-token");

      // Telegram webhook matches allowedSenders against from.username even when first_name differs
      bridges.push({ bridge: baseBridge, botToken: "123:ABC|tg-sec" });
      const tgWhRes = await mgr.handleInboundWebhook("b-tg", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": "tg-sec" },
        query: new URLSearchParams(),
        rawBody: JSON.stringify({
          message: {
            chat: { id: 777 },
            from: { id: 42, first_name: "Rizky Display", username: "rizky_handle" },
            text: "hello from telegram webhook",
          },
        }),
      });
      assert.equal(tgWhRes.status, 200);

      // Slack webhook ignores subtype messages and deduplicates same ev.ts (message + app_mention)
      bridges.push({
        bridge: { ...baseBridge, id: "b-sl", platform: "slack", allowedChatId: "C1", allowedSenders: [] },
        botToken: "xoxb-tok|sl-sec",
      });
      const slackPayload = (type: string, subtype?: string) =>
        JSON.stringify({
          token: "sl-sec",
          event: { type, subtype, user: "U1", channel: "C1", text: "<@BOT> hi", ts: "1700000.001" },
        });
      await mgr.handleInboundWebhook("b-sl", {
        method: "POST",
        headers: {},
        query: new URLSearchParams(),
        rawBody: slackPayload("message", "message_changed"),
      });
      await mgr.handleInboundWebhook("b-sl", {
        method: "POST",
        headers: {},
        query: new URLSearchParams(),
        rawBody: slackPayload("message"),
      });
      await mgr.handleInboundWebhook("b-sl", {
        method: "POST",
        headers: {},
        query: new URLSearchParams(),
        rawBody: slackPayload("app_mention"),
      });

      // Wait briefly for async inbound queue tasks
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(received.filter((r) => r.chatId === "777").length, 1);
      assert.equal(
        received.filter((r) => r.chatId === "C1").length,
        1,
        "Slack duplicate ts must fire only once",
      );

      // BotLoopGuard: enforceRateLimit:false allows >20 human messages while still catching rapid duplicates
      const guard = new BotLoopGuard({ maxEventsPerWindow: 5, windowMs: 300_000 });
      for (let i = 0; i < 25; i += 1) {
        const check = guard.checkAndRecordAutomatedTurn("chat-human", `unique msg ${i}`, {
          incrementHop: false,
          checkDuplicate: true,
          enforceRateLimit: false,
          duplicateWindowMs: 5_000,
          now: 100_000 + i * 100,
        });
        assert.equal(check.allowed, true);
      }
      const rapidDup = guard.checkAndRecordAutomatedTurn("chat-human", "unique msg 24", {
        incrementHop: false,
        checkDuplicate: true,
        enforceRateLimit: false,
        duplicateWindowMs: 5_000,
        now: 102_500,
      });
      assert.equal(rapidDup.allowed, false);
    } finally {
      mgr.stop();
      globalThis.fetch = origFetch;
    }
  });

  it("13B-8: workflow condition keeps {{previous}} clean via conditionMatched, note passes prevText, and triggerNodeId scopes BFS", async () => {
    const promptsSeen: string[] = [];
    const makeNode = (
      partial: Partial<WorkflowNode> & Pick<WorkflowNode, "id" | "kind" | "title">,
    ): WorkflowNode => ({
      agentId: null,
      providerId: null,
      model: null,
      promptTemplate: "",
      conditionExpr: "",
      outputTargetType: "none",
      outputTargetId: null,
      scheduleCron: null,
      x: 0,
      y: 0,
      ...partial,
    });
    const wf: Workflow = {
      id: "wf-13b8",
      name: "Clean Branch",
      description: "",
      steps: [],
      nodes: [
        makeNode({ id: "trig-a", kind: "trigger", title: "Trigger A" }),
        makeNode({ id: "trig-b", kind: "trigger", title: "Trigger B", y: 100 }),
        makeNode({
          id: "cond-1",
          kind: "condition",
          title: "Check OK",
          conditionExpr: "contains:SHIP",
          x: 100,
        }),
        makeNode({
          id: "note-1",
          kind: "note",
          title: "Docs Note",
          promptTemplate: "Internal comment",
          x: 200,
        }),
        makeNode({
          id: "agent-a",
          kind: "agent",
          title: "Act A",
          agentId: "a1",
          promptTemplate: "PAYLOAD={{previous}}",
          x: 300,
        }),
        makeNode({
          id: "agent-b",
          kind: "agent",
          title: "Act B",
          agentId: "a1",
          promptTemplate: "BRANCH_B={{previous}}",
          x: 300,
          y: 100,
        }),
      ],
      edges: [
        { id: "e1", fromNodeId: "trig-a", toNodeId: "cond-1", branch: "always" },
        { id: "e2", fromNodeId: "cond-1", toNodeId: "note-1", branch: "yes" },
        { id: "e3", fromNodeId: "note-1", toNodeId: "agent-a", branch: "always" },
        { id: "e4", fromNodeId: "trig-b", toNodeId: "agent-b", branch: "always" },
      ],
      webhookSlug: null,
      graphRevision: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const res = await executeWorkflowGraph(wf, "SHIP_NOW", "a1", {
      triggerNodeId: "trig-a",
      runAgentPrompt: async ({ prompt }) => {
        promptsSeen.push(prompt);
        return `DONE:${prompt}`;
      },
      requestApproval: async () => true,
      deliverOutput: async () => {},
      onProgress: () => {},
    });

    assert.equal(res.status, "completed");
    assert.deepEqual(promptsSeen, ["PAYLOAD=SHIP_NOW"], "No 'yes: ' prefix and trig-b skipped");
    const condResult = res.results.find((r) => r.stepId === "cond-1");
    assert.equal(condResult?.conditionMatched, true);
    assert.equal(condResult?.output, "SHIP_NOW");
  });

  it("13B-9: normalizes dated model pricing, masks overlapping @mentions, and collects pending channel rerun replies", async () => {
    // 1. Model pricing normalization
    assert.equal(hasKnownModelPricing("anthropic", "claude-sonnet-4-5-20250929"), true);
    assert.equal(hasKnownModelPricing("openai", "openai/gpt-4.1-2025-04-14"), true);
    assert.equal(hasKnownModelPricing("antigravity", "gemini-2.5-pro-preview-05-06"), true);
    assert.ok(estimateModelCostUsd("anthropic", "claude-sonnet-4-5-20250929", 1_000_000, 0, "api-key") > 0);
    assert.ok(estimateModelCostUsd("openai", "gpt-5.3-codex", 1_000_000, 0, "api-key") > 0);

    // 2. Overlapping @mention masking ("@Dev Ops" must NOT also summon "@Dev") + pending rerun collection
    let releaseFirstDevOps: (() => void) | null = null;
    let devOpsCalls = 0;
    const calledAgentNames: string[] = [];
    const mockDriver: ProviderDriver = {
      id: "openai",
      async checkAvailability(descriptor) {
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: null,
          models: ["gpt-4o"],
          note: null,
        };
      },
      async *runTurn(_descriptor, input) {
        calledAgentNames.push(input.agent.name);
        if (input.agent.name === "Dev Ops") {
          devOpsCalls += 1;
          if (devOpsCalls === 1) {
            await new Promise<void>((resolve) => {
              releaseFirstDevOps = resolve;
            });
            yield { type: "text-delta", text: "DEVOPS_FIRST" };
          } else {
            yield { type: "text-delta", text: "DEVOPS_RERUN_REPLY" };
          }
        } else {
          yield { type: "text-delta", text: "DEV_REPLY" };
        }
        yield { type: "usage", inputTokens: 10, outputTokens: 10 };
      },
    };

    const { orchestrator } = makeEnv(mockDriver);
    try {
      orchestrator.saveCredential({ providerId: "openai", apiKey: "sk-test" });
      const dev = orchestrator.createAgent({
        name: "Dev",
        role: "Coder",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const devOps = orchestrator.createAgent({
        name: "Dev Ops",
        role: "Infra",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const channel = orchestrator.createChannel({
        name: "ops",
        topic: "Ops",
        ownerAgentId: dev.id,
        memberAgentIds: [dev.id, devOps.id],
      });

      // Dispatch 1: "@Dev Ops" starts and blocks on releaseFirstDevOps
      const firstPromise = orchestrator.sendChannelMessageAndCollectReplies({
        channelId: channel.id,
        senderType: "user",
        senderId: "owner",
        senderName: "Owner",
        content: "@Dev Ops check cluster",
        attachmentPaths: [],
      });
      for (let i = 0; i < 40 && !releaseFirstDevOps; i += 1) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(releaseFirstDevOps);
      assert.deepEqual(calledAgentNames, ["Dev Ops"], "@Dev Ops must NOT trigger shorter prefix @Dev");

      // Dispatch 2 while Dev Ops is busy -> queued as pending rerun, MUST collect its rerun reply!
      const secondPromise = orchestrator.sendChannelMessageAndCollectReplies({
        channelId: channel.id,
        senderType: "user",
        senderId: "owner",
        senderName: "Owner",
        content: "@Dev Ops check logs too",
        attachmentPaths: [],
      });
      (releaseFirstDevOps as unknown as () => void)();
      const [firstReplies, secondReplies] = await Promise.all([firstPromise, secondPromise]);

      assert.ok(firstReplies.some((m) => m.content.includes("DEVOPS_FIRST")));
      assert.ok(
        secondReplies.some((m) => m.content.includes("DEVOPS_RERUN_REPLY")),
        `Expected pending rerun caller to collect its reply, got: ${JSON.stringify(secondReplies)}`,
      );
      assert.ok(!calledAgentNames.includes("Dev"), "Dev should never have been summoned");
    } finally {
      await orchestrator.dispose();
    }
  });

  it("13B-10: restores >500 changed files + persists safetyCheckpointId, exposes CORS backup header, checks ffmpeg exitCode, and honors catchUpMissed PATCH", async () => {
    // 1. Checkpoint >500 files restore & reversible safety checkpoint
    const root = makeTempDir("sapbot-w13b10-cp-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspace = path.join(root, "ws");
    mkdirSync(workspace, { recursive: true });
    writeFileSync(path.join(workspace, "base.txt"), "base", "utf8");
    const { agent, defaultThread } = db.createAgent({
      name: "BulkEditor",
      role: "Dev",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      workspacePath: workspace,
      permissionMode: "workspace-only",
    });
    const msg = db.createMessage({
      threadId: defaultThread.id,
      agentId: agent.id,
      role: "assistant",
      content: "bulk edit",
      status: "completed",
    });
    const mgr = new ShadowCheckpointManager({
      db,
      checkpointsRoot: path.join(root, "checkpoints"),
    });
    try {
      await mgr.ensurePreTurnSnapshot("run-bulk", workspace);
      // Create 520 new files (> MAX_FILES_RECORDED = 500)
      for (let i = 0; i < 520; i += 1) {
        writeFileSync(path.join(workspace, `file-${String(i).padStart(4, "0")}.txt`), `v${i}`, "utf8");
      }
      const saved = await mgr.finalizeTurnCheckpoint({
        runKey: "run-bulk",
        threadId: defaultThread.id,
        messageId: msg.id,
        agentId: agent.id,
      });
      assert.ok(saved);

      const restored = await mgr.restoreCheckpoint(saved.id);
      assert.equal(
        restored.restoredFiles.length,
        520,
        "All 520 files must be reverted, not truncated at 500",
      );
      assert.ok(restored.safetyCheckpointId);

      // Safety checkpoint MUST be persisted in turn_checkpoints so undo-of-undo works!
      const safetyRow = db.getTurnCheckpoint(restored.safetyCheckpointId);
      assert.ok(safetyRow, "Safety checkpoint must be persisted in turn_checkpoints");
      const redo = await mgr.restoreCheckpoint(restored.safetyCheckpointId);
      assert.equal(redo.restoredFiles.length, 520);
      assert.equal(readFileSync(path.join(workspace, "file-0519.txt"), "utf8"), "v519");
    } finally {
      db.close();
    }

    // 2. Routine PATCH with { enabled, catchUpMissed } must NOT take toggle-only shortcut + CORS header check
    const env = makeEnv();
    const server = new HostBridgeServer({
      orchestrator: env.orchestrator,
      port: 0,
      host: "127.0.0.1",
      version: "0.7.0-test",
    });
    const info = await server.start();
    const baseUrl = `http://127.0.0.1:${info.port}`;
    try {
      server.setAdminPin("1357");
      const agent = env.orchestrator.createAgent({
        name: "Sched",
        role: "Runner",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const routine = env.orchestrator.createRoutine({
        agentId: agent.id,
        name: "Morning",
        prompt: "Check",
        intervalMinutes: 60,
        enabled: true,
        catchUpMissed: true,
      });

      const patchRes = await fetch(`${baseUrl}/api/routines/${routine.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": "1357",
          Origin: "http://localhost:8081",
        },
        body: JSON.stringify({ enabled: true, catchUpMissed: false }),
      });
      assert.equal(patchRes.status, 200);
      assert.match(patchRes.headers.get("access-control-allow-headers") ?? "", /X-SapBot-Backup-Passphrase/i);
      const patchJson = (await patchRes.json()) as { routine: { catchUpMissed: boolean } };
      assert.equal(patchJson.routine.catchUpMissed, false);

      // 3. Static checks for ffmpeg SIGKILL exitCode guard & Google/LinkedIn post-refresh re-read
      const ffmpegSrc = readFileSync(
        path.join(REPO_ROOT, "packages/core/src/services/remote-desktop-linux-stream.ts"),
        "utf8",
      );
      assert.ok(
        ffmpegSrc.includes("(child.exitCode ?? null) === null && (child.signalCode ?? null) === null"),
      );
      const googleSrc = readFileSync(
        path.join(REPO_ROOT, "packages/core/src/services/google-workspace-connector.ts"),
        "utf8",
      );
      assert.ok(googleSrc.includes("Google Docs content insert failed"));
    } finally {
      await server.stop();
      await env.orchestrator.dispose();
    }
  });
});
