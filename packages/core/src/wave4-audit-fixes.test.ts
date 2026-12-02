import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_MAC_NODE_CONFIG, MessagingBridgeSchema, type ProviderAvailability } from "@sapbot/contracts";
import { MessagingBridgeManager } from "./bridges/messaging-bridge-manager.js";
import {
  MacNodeLocalWorker,
  type MacNodeRpcRequest,
  type ProviderDriver,
  ProviderRegistry,
  SapBotDatabase,
  SapBotOrchestrator,
  type TurnEvent,
  type TurnInput,
  VoiceService,
  WorkspaceManager,
} from "./index.js";
import { AgentDataDatabase } from "./tools/agent-data-db.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave 4 Audit Fixes (Core)", () => {
  it("MessagingBridgeManager polls Telegram during tickLiveBridges despite outer polling guard", async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      return new Response(JSON.stringify({ ok: true, result: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const bridge = MessagingBridgeSchema.parse({
        id: "tg-1",
        platform: "telegram",
        name: "Telegram Bot",
        targetType: "agent",
        targetId: "agent-1",
        botTokenHasValue: true,
        webhookUrl: null,
        allowedChatId: "12345",
        inboundMode: "polling",
        qrDataUrl: null,
        connectedIdentity: null,
        allowedSenders: [],
        mediaEnabled: true,
        enabled: true,
        status: "idle",
        lastError: null,
        lastActivityAt: null,
        createdAt: new Date().toISOString(),
      });

      const manager = new MessagingBridgeManager(
        () => [{ bridge, botToken: "bot-secret-token" }],
        async () => null,
        () => {},
        makeTempDir("sapbot-bridges-"),
      );

      await (manager as unknown as { tickLiveBridges: () => Promise<void> }).tickLiveBridges();
      assert.equal(
        requestedUrls.some((u) => u.includes("api.telegram.org") && u.includes("getUpdates")),
        true,
        "tickLiveBridges must reach Telegram getUpdates polling instead of colliding on shared this.polling guard",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("MessagingBridgeManager Slack sendOutbound fails explicitly when requested attachment upload fails", async () => {
    const root = makeTempDir("sapbot-slack-");
    const attachmentFile = path.join(root, "report.png");
    writeFileSync(attachmentFile, Buffer.from("fake-png"));

    const bridge = MessagingBridgeSchema.parse({
      id: "slack-1",
      platform: "slack",
      name: "Slack Bot",
      targetType: "agent",
      targetId: "agent-1",
      botTokenHasValue: true,
      webhookUrl: null,
      allowedChatId: "C12345",
      inboundMode: "webhook",
      qrDataUrl: null,
      connectedIdentity: null,
      allowedSenders: [],
      mediaEnabled: true,
      enabled: true,
      status: "active",
      lastError: null,
      lastActivityAt: null,
      createdAt: new Date().toISOString(),
    });

    const originalFetch = globalThis.fetch;
    let chatPostMessageCalled = false;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("files.getUploadURLExternal")) {
        return new Response(JSON.stringify({ ok: false, error: "missing_scope" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("chat.postMessage")) {
        chatPostMessageCalled = true;
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const manager = new MessagingBridgeManager(
        () => [{ bridge, botToken: "xoxb-test-token" }],
        async () => null,
        () => {},
        root,
      );
      const res = await manager.sendOutbound(bridge, "xoxb-test-token", "Here is the report", undefined, [
        attachmentFile,
      ]);
      assert.equal(res.ok, false);
      assert.match(res.error ?? "", /missing_scope|upload/i);
      assert.equal(chatPostMessageCalled, false, "must not silently downgrade media message to text-only");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("AgentDataDatabase.queryDataAsync executes file-backed queries asynchronously without blocking the event loop", async () => {
    const dir = makeTempDir("sapbot-agent-db-");
    const db = new AgentDataDatabase(path.join(dir, "agent-data.db"), { queryTimeoutMs: 2_000 });
    try {
      db.executeData("agent-1", "CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT)");
      db.executeData("agent-1", "INSERT INTO items (val) VALUES ('alpha'), ('beta')");

      let ticks = 0;
      const ticker = setInterval(() => {
        ticks += 1;
      }, 5);
      try {
        const result = await db.queryDataAsync("SELECT val FROM items ORDER BY id ASC");
        assert.deepEqual(result.rows, [{ val: "alpha" }, { val: "beta" }]);
        assert.ok(ticks >= 1, "event loop timer should tick while isolated worker runs");
      } finally {
        clearInterval(ticker);
      }

      await assert.rejects(
        () =>
          db.queryDataAsync(
            "WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM cnt) SELECT COUNT(*) FROM cnt",
            [],
            { timeoutMs: 80 },
          ),
        /timed out/i,
      );
    } finally {
      db.close();
    }
  });

  it("Orchestrator.createRemoteDesktopSession forwards skipApproval for host targets", async () => {
    const root = makeTempDir("sapbot-orch-rd-");
    const dbPath = path.join(root, "sapbot.db");
    const db = new SapBotDatabase(dbPath, { vaultKeyFilePath: `${dbPath}.vault-key` });
    const workspaceManager = new WorkspaceManager(path.join(root, "SapBot"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      mode: "local",
    });

    try {
      db.updateServerSettings({
        remoteDesktopEnabled: true,
        remoteControlRequireApproval: true,
      });

      let observedSkipApproval: boolean | undefined;
      orchestrator.remoteDesktop.createSession = async (input, options) => {
        observedSkipApproval = options?.skipApproval;
        return {
          id: "rd-host-1",
          clientName: input.clientName ?? "Audit",
          displayId: "main",
          fps: 4,
          maxWidth: 1280,
          status: "active",
          createdAt: new Date().toISOString(),
          lastActivityAt: new Date().toISOString(),
        };
      };

      const session = await orchestrator.createRemoteDesktopSession({
        target: "host",
        clientName: "Headless Test",
        skipApproval: true,
      });
      assert.equal(session.target, "host");
      assert.equal(observedSkipApproval, true);
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("TurnRunner preserves steer overrides and raw prompt when unconsumed steers re-enqueue in finally", async () => {
    const root = makeTempDir("sapbot-steer-");
    const dbPath = path.join(root, "sapbot.db");
    const db = new SapBotDatabase(dbPath, { vaultKeyFilePath: `${dbPath}.vault-key` });
    const workspaceManager = new WorkspaceManager(path.join(root, "SapBot"));

    const recordedTurns: TurnInput[] = [];
    let turn1GateResolve: (() => void) | null = null;
    const turn1Started = new Promise<void>((r) => {
      turn1GateResolve = r;
    });
    const turn1Release: { resolve?: () => void } = {};

    const driver: ProviderDriver = {
      id: "openai",
      async checkAvailability(descriptor) {
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: "1.0.0",
          detail: "ok",
        } as unknown as ProviderAvailability;
      },
      async *runTurn(_desc, input: TurnInput): AsyncGenerator<TurnEvent> {
        recordedTurns.push(input);
        if (recordedTurns.length === 1) {
          turn1GateResolve?.();
          await new Promise<void>((r) => {
            turn1Release.resolve = r;
          });
          // Emit a turn error so live-steer cannot merge inline and unconsumed steers re-enqueue in finally.
          yield { type: "error", message: "Turn 1 failed" };
          return;
        }
        yield { type: "text-delta", text: `ok-${recordedTurns.length}` };
      },
    };

    const registry = new ProviderRegistry({ openai: driver });
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry,
      mode: "local",
    });

    try {
      db.updatePersonalSettings({ busyMessageMode: "steer" });
      db.saveProviderCredential({
        providerId: "openai",
        apiKey: "sk-test-1234",
      });

      const { agent, defaultThread: thread } = db.createAgent({
        name: "SteerTester",
        role: "Tester",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "",
        workspacePath: workspaceManager.sharedRoot,
        permissionMode: "workspace-only",
      });

      await orchestrator.sendMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: "First turn",
        attachmentPaths: [],
      });
      await turn1Started;

      const attPath = path.join(root, "spec.txt");
      writeFileSync(attPath, "spec");

      // Send a second message while turn 1 is active (queued into pendingSteers because busyMessageMode = "steer")
      const secondSend = await orchestrator.sendMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: "Follow up task",
        attachmentPaths: [attPath],
        overrideModel: "gpt-4.1",
        overrideReasoningEffort: "high",
      });
      assert.equal(secondSend.queued, true);

      // Finish turn 1 WITHOUT calling consumeSteerMessages -> unconsumed steer re-enqueues in finally
      turn1Release.resolve?.();

      const deadline = Date.now() + 4_000;
      while (recordedTurns.length < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(recordedTurns.length, 2);
      assert.equal(recordedTurns[1]?.prompt, "Follow up task");
      assert.equal(recordedTurns[1]?.agent.model, "gpt-4.1");
      assert.equal(recordedTurns[1]?.agent.reasoningEffort, "high");
      // Because userMessageId was preserved, currentPromptIndex excludes "Follow up task" itself from prior history
      const followUpInHistory = recordedTurns[1]?.history.some(
        (h) => h.role === "user" && h.content === "Follow up task",
      );
      assert.equal(followUpInHistory, false);
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("VoiceService marks instance disposed before server startup can spawn", async () => {
    const root = makeTempDir("sapbot-voice-dispose-");
    const dbPath = path.join(root, "sapbot.db");
    const db = new SapBotDatabase(dbPath, { vaultKeyFilePath: `${dbPath}.vault-key` });
    const voice = new VoiceService(db, root);
    try {
      voice.dispose();
      assert.equal((voice as unknown as { disposed: boolean }).disposed, true);
      const status = await voice.getStatus();
      assert.equal(status.whisperServerReady, false);
    } finally {
      db.close();
    }
  });

  it("MacNodeLocalWorker kills timed-out shell command cleanly", async () => {
    const root = makeTempDir("sapbot-mac-shell-");
    const worker = new MacNodeLocalWorker({
      sharedRoot: root,
      getConfig: () => ({
        ...DEFAULT_MAC_NODE_CONFIG,
        enabled: true,
        mode: "full-access",
        scopedFolders: [root],
      }),
    });

    const req: MacNodeRpcRequest = {
      type: "macNode.rpc.request",
      id: "rpc-timeout-1",
      method: "shell.run",
      params: {
        command: "sleep 10",
        cwd: root,
        timeoutMs: 1_000,
      },
      origin: "owner",
    };

    const startedAt = Date.now();
    const res = await worker.handleRpcRequest(req);
    const elapsed = Date.now() - startedAt;
    assert.equal(res.ok, false);
    assert.match(res.error ?? "", /timed out/i);
    assert.ok(elapsed < 4_000, `Expected timeout around 1s, took ${elapsed}ms`);
  });
});
