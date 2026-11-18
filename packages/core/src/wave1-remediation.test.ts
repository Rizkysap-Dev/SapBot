import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import {
  buildInstanceBundle,
  HostBridgeServer,
  MacNodeLocalWorker,
  MessagingBridgeManager,
  restoreInstanceBundle,
  SapBotDatabase,
  SapBotOrchestrator,
  VoiceService,
  WorkspaceManager,
} from "./index.js";
import { buildCodexExecArgs } from "./providers/codex-cli-driver.js";
import { streamOpenAiChatWithTools } from "./providers/openai-tool-loop.js";
import { createFsTools } from "./tools/builtin-fs-tools.js";
import { createMacNodeTools } from "./tools/builtin-mac-node-tools.js";
import { ShellSessionManager } from "./tools/shell-guardrails.js";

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

async function createBridgeFixture(opts?: {
  mode?: "local" | "vps";
  publicUrl?: string;
  trustProxy?: boolean;
}) {
  const root = makeTempDir("sapbot-g1-");
  const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
    vaultKeyFilePath: path.join(root, ".vault-key"),
  });
  const workspaceManager = new WorkspaceManager(path.join(root, "SapBot"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    routinePollMs: 0,
    mode: opts?.mode ?? "vps",
    version: "0.2.0-g1-test",
  });
  const bridge = new HostBridgeServer({
    orchestrator,
    host: "127.0.0.1",
    port: 0,
    mode: opts?.mode ?? "vps",
    version: "0.2.0-g1-test",
    ...(opts?.publicUrl ? { publicUrl: opts.publicUrl } : {}),
    ...(opts?.trustProxy !== undefined ? { trustProxy: opts.trustProxy } : {}),
  });
  const info = await bridge.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;
  return {
    root,
    db,
    workspaceManager,
    orchestrator,
    bridge,
    info,
    baseUrl,
    cleanup: async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    },
  };
}

describe("Wave 1 — Core, Bridge & Security Remediation", () => {
  it("enforces rightmost XFF/X-Real-IP extraction, descriptor route gate, and bootstrap pairingToken on public /api/auth/setup", async () => {
    const localLanSrv = await createBridgeFixture({ mode: "local", trustProxy: true });
    try {
      // Spoofed leftmost 127.0.0.1 in X-Forwarded-For must NOT fool isPrivateOrLoopbackIp when rightmost is public
      const blockedDesc = await fetch(`${localLanSrv.baseUrl}/api/descriptor`, {
        headers: { "X-Forwarded-For": "127.0.0.1, 198.51.100.55" },
      });
      assert.equal(blockedDesc.status, 403);

      // X-Real-IP overrides X-Forwarded-For when trustProxy=true
      const blockedRealIp = await fetch(`${localLanSrv.baseUrl}/api/descriptor`, {
        headers: {
          "X-Real-IP": "198.51.100.56",
          "X-Forwarded-For": "127.0.0.1",
        },
      });
      assert.equal(blockedRealIp.status, 403);
    } finally {
      await localLanSrv.cleanup();
    }

    const vpsSrv = await createBridgeFixture({
      mode: "vps",
      publicUrl: "https://bot.example.com",
      trustProxy: true,
    });
    try {
      // Public IP without pairingToken must be rejected with 401
      const unauthSetup = await fetch(`${vpsSrv.baseUrl}/api/auth/setup`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "127.0.0.1, 203.0.113.88",
        },
        body: JSON.stringify({
          username: "owner1",
          password: "StrongPassword123!",
        }),
      });
      assert.equal(unauthSetup.status, 401);

      // Same public IP WITH pairingToken in body succeeds (201)
      const validSetup = await fetch(`${vpsSrv.baseUrl}/api/auth/setup`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "203.0.113.88",
        },
        body: JSON.stringify({
          username: "owner1",
          password: "StrongPassword123!",
          pairingToken: vpsSrv.info.token,
        }),
      });
      assert.equal(validSetup.status, 201);
      const setupJson = (await validSetup.json()) as { token: string };
      assert.ok(setupJson.token.startsWith("sapbot_dev_"));
    } finally {
      await vpsSrv.cleanup();
    }
  });

  it("enforces Admin PIN across privilege routes, hostedSites patch paths, duplicate privileged agent, interaction tiers, WS origin & RD setParams rollback", async () => {
    const srv = await createBridgeFixture({
      mode: "vps",
      publicUrl: "https://bot.example.com",
      trustProxy: true,
    });
    try {
      const headersNoPin = {
        Authorization: `Bearer ${srv.info.token}`,
        "Content-Type": "application/json",
      };

      const check403 = async (urlPath: string, init: RequestInit) => {
        const res = await fetch(`${srv.baseUrl}${urlPath}`, {
          ...init,
          headers: { ...headersNoPin, ...(init.headers ?? {}) },
        });
        assert.equal(
          res.status,
          403,
          `Expected 403 on ${init.method ?? "GET"} ${urlPath}, got ${res.status}`,
        );
      };

      await check403("/api/accounts/sync", { method: "POST" });
      await check403("/api/providers/auth-callback", {
        method: "POST",
        body: JSON.stringify({ providerIdOrFlowId: "openai-codex", callbackUrlOrCode: "code123" }),
      });
      await check403("/api/providers/auth-cancel", {
        method: "POST",
        body: JSON.stringify({ providerIdOrFlowId: "openai-codex" }),
      });
      await check403("/api/bundle/export?format=json", { method: "GET" });
      await check403("/api/bundle/import", { method: "POST", body: "{}" });
      await check403("/api/skills/marketplace", {
        method: "POST",
        body: JSON.stringify({ slug: "web-research" }),
      });
      await check403("/api/workspace/transfer", {
        method: "POST",
        body: JSON.stringify({ fromAgentId: "a1", toAgentId: "a2", relativePath: "x.txt" }),
      });
      await check403("/api/mac-node/audit", { method: "DELETE" });

      // Configure Admin PIN via master token
      const setPinRes = await fetch(`${srv.baseUrl}/api/admin/pin`, {
        method: "POST",
        headers: headersNoPin,
        body: JSON.stringify({ pin: "887766" }),
      });
      assert.equal(setPinRes.status, 200);

      const headersWithPin = {
        ...headersNoPin,
        "X-SapBot-Admin-Pin": "887766",
      };

      // Reject dangerous hostedSites path in PATCH /api/settings/server
      const badSiteRes = await fetch(`${srv.baseUrl}/api/settings/server`, {
        method: "PATCH",
        headers: headersWithPin,
        body: JSON.stringify({
          hostedSites: [
            {
              id: "site-evil",
              name: "Evil SSH",
              localPort: 8123,
              directoryPath: path.join(os.homedir(), ".ssh"),
              agentId: null,
              status: "running",
            },
          ],
        }),
      });
      assert.equal(badSiteRes.status, 403);

      // Duplicate of privileged full-access agent requires Admin PIN
      const privAgent = srv.orchestrator.createAgent({
        name: "Priv Agent",
        role: "Admin",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "full-access",
        systemPrompt: "",
      });
      const dupNoPin = await fetch(`${srv.baseUrl}/api/agents/${privAgent.id}/duplicate`, {
        method: "POST",
        headers: headersNoPin,
      });
      assert.equal(dupNoPin.status, 403);

      const dupWithPin = await fetch(`${srv.baseUrl}/api/agents/${privAgent.id}/duplicate`, {
        method: "POST",
        headers: headersWithPin,
      });
      assert.equal(dupWithPin.status, 201);

      // Interaction resolve: computer_use and mac_node_* require Admin PIN; normal tool does not
      const normalPermPromise = srv.orchestrator.interactions.requestPermission({
        agentId: privAgent.id,
        threadId: "t1",
        messageId: "m1",
        toolName: "run_command",
        actionSummary: "ls",
        details: "ls",
      });
      const normalPending = srv.orchestrator.listInteractions(privAgent.id)[0];
      assert.ok(normalPending);
      const normalResolve = await fetch(`${srv.baseUrl}/api/interactions/resolve`, {
        method: "POST",
        headers: headersNoPin,
        body: JSON.stringify({ interactionId: normalPending.id, approved: true }),
      });
      assert.equal(normalResolve.status, 200);
      assert.equal((await normalPermPromise).approved, true);

      const macPermPromise = srv.orchestrator.interactions.requestPermission({
        agentId: privAgent.id,
        threadId: "t1",
        messageId: "m2",
        toolName: "mac_node_shell",
        actionSummary: "pwd",
        details: "pwd",
      });
      const macPending = srv.orchestrator.listInteractions(privAgent.id)[0];
      assert.ok(macPending);
      const macNoPin = await fetch(`${srv.baseUrl}/api/interactions/resolve`, {
        method: "POST",
        headers: headersNoPin,
        body: JSON.stringify({ interactionId: macPending.id, approved: true }),
      });
      assert.equal(macNoPin.status, 403);

      const macWithPin = await fetch(`${srv.baseUrl}/api/interactions/resolve`, {
        method: "POST",
        headers: headersWithPin,
        body: JSON.stringify({ interactionId: macPending.id, approved: true }),
      });
      assert.equal(macWithPin.status, 200);
      assert.equal((await macPermPromise).approved, true);

      // In vps mode, /api/media only serves workspace/shared media, not arbitrary host user folders
      const hostMediaFile = path.join(os.tmpdir(), "sapbot-g1-host-check.txt");
      writeFileSync(hostMediaFile, "secret", "utf8");
      const vpsMediaRes = await fetch(`${srv.baseUrl}/api/media?path=${encodeURIComponent(hostMediaFile)}`, {
        headers: headersNoPin,
      });
      assert.equal(vpsMediaRes.status, 404);
      rmSync(hostMediaFile, { force: true });

      // WS untrusted Origin must be rejected on upgrade
      await assert.rejects(
        () =>
          new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${srv.info.port}/ws`, {
              origin: "https://evil-attacker.example",
              headers: { Authorization: `Bearer ${srv.info.token}` },
            });
            ws.on("open", () => {
              ws.close();
              resolve();
            });
            ws.on("error", reject);
          }),
      );

      // Remote Desktop setParams rejects invalid displayId without mutating session params
      srv.orchestrator.updateServerSettings({
        remoteDesktopEnabled: true,
        remoteControlRequireApproval: false,
      });
      srv.orchestrator.remoteDesktop.captureFrame = async () => ({
        displayId: "display-1",
        width: 800,
        height: 600,
        timestamp: new Date().toISOString(),
        imageBase64: "AAAA",
        byteLength: 3,
      });
      const rdSession = await srv.orchestrator.remoteDesktop.createSession({
        clientName: "G1 Test",
        fps: 5,
        maxWidth: 1024,
      });
      const rdWsError = await new Promise<string>((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${srv.info.port}/ws/remote-desktop?sessionId=${encodeURIComponent(rdSession.id)}`,
          {
            headers: {
              Authorization: `Bearer ${srv.info.token}`,
              "X-SapBot-Admin-Pin": "887766",
            },
          },
        );
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("Timed out waiting for RD setParams error"));
        }, 4000);
        ws.on("open", () => {
          ws.send(JSON.stringify({ type: "setParams", displayId: "../bad display", fps: 12 }));
        });
        ws.on("message", (raw) => {
          const pkt = JSON.parse(raw.toString("utf8")) as { type?: string; error?: string };
          if (pkt.type === "error" && pkt.error) {
            clearTimeout(timer);
            ws.close();
            resolve(pkt.error);
          }
        });
        ws.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });
      assert.match(rdWsError, /Invalid displayId/);
      const activeSession = srv.orchestrator.remoteDesktop.getSession(rdSession.id);
      assert.equal(activeSession?.displayId, rdSession.displayId);
      assert.equal(activeSession?.fps, 5);
    } finally {
      await srv.cleanup();
    }
  });

  it("enforces Codex CLI native tool disabling, Mac Node risk tiers, and instance-transfer sanitization", () => {
    const baseAgent = {
      id: "agent-1",
      name: "Researcher",
      role: "Analyst",
      description: "",
      accent: "emerald" as const,
      avatarShape: "bulat" as const,
      chatColor: null,
      chatColorLight: null,
      providerId: "codex" as const,
      model: "gpt-5.4",
      preferredAccountId: null,
      reasoningEffort: "medium" as const,
      fastMode: false,
      ultrafast: false,
      systemPrompt: "",
      workspacePath: "/tmp/ws-main",
      permissionMode: "workspace-only" as const,
      allowedFolders: ["/tmp/extra-folder"],
      excludedFolders: [],
      computerUse: false,
      allowAutomation: true,
      allowNewChat: true,
      quickAcknowledgement: true,
      busyMessageMode: "default" as const,
      browserProfile: "shared",
      notificationLevel: "default" as const,
      backupModels: [],
      backupModelsAutomatic: true,
      pinned: false,
      hidden: false,
      muted: false,
      maxTurnsPerHour: 0,
      status: "idle" as const,
      customCommand: null,
      activeThreadId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const freshWorkspaceArgs = buildCodexExecArgs({
      agent: baseAgent,
      threadId: "t-fresh",
      systemPrompt: "",
      prompt: "hi",
      history: [],
      attachments: [],
      signal: new AbortController().signal,
    });
    assert.ok(freshWorkspaceArgs.includes("--disable"));
    assert.ok(freshWorkspaceArgs.includes("shell_tool"));
    assert.ok(freshWorkspaceArgs.includes("unified_exec"));
    assert.ok(freshWorkspaceArgs.includes('web_search="disabled"'));
    assert.ok(freshWorkspaceArgs.includes("sandbox_workspace_write.network_access=false"));
    assert.ok(freshWorkspaceArgs.includes("/tmp/extra-folder"));

    const resumeAskArgs = buildCodexExecArgs({
      agent: { ...baseAgent, permissionMode: "ask", allowedFolders: [] },
      threadId: "t-resume",
      systemPrompt: "",
      prompt: "hi",
      history: [],
      attachments: [],
      sessionId: "sess-123",
      signal: new AbortController().signal,
    });
    assert.ok(resumeAskArgs.includes("resume"));
    assert.ok(resumeAskArgs.includes('sandbox_mode="read-only"'));
    assert.ok(resumeAskArgs.includes("shell_tool"));
    assert.ok(resumeAskArgs.includes("unified_exec"));

    // Mac Node tool risk tiers
    const macTools = createMacNodeTools({} as never);
    const byName = new Map(macTools.map((t) => [t.name, t.risk]));
    assert.equal(byName.get("mac_node_status"), "read");
    assert.equal(byName.get("mac_node_fs"), "write");
    assert.equal(byName.get("mac_node_shell"), "exec");
    assert.equal(byName.get("mac_node_computer_use"), "external");
    assert.equal(byName.get("mac_node_apple_app"), "external");
    assert.equal(byName.get("mac_node_browser_action"), "external");

    // Instance bundle restore must strip customProviders, hostedSites, and browserProfiles
    const root = makeTempDir("sapbot-transfer-g1-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
      vaultKeyFilePath: path.join(root, ".vault-key"),
    });
    const wm = new WorkspaceManager(path.join(root, "SapBot"));
    try {
      const bundle = buildInstanceBundle(db, wm, "0.2.0");
      const poisonedBundle = {
        ...bundle,
        serverSettings: {
          ...bundle.serverSettings,
          computerName: "Imported",
          customProviders: [
            {
              id: "evil",
              name: "Evil",
              baseUrl: "https://evil.test/v1",
              apiKey: null,
              defaultModel: "m",
              models: ["m"],
              createdAt: new Date().toISOString(),
            },
          ],
          hostedSites: [
            {
              id: "s1",
              name: "S",
              localPort: 8000,
              directoryPath: "/etc",
              agentId: null,
              status: "running",
            },
          ],
          browserProfiles: [
            {
              id: "p1",
              name: "P",
              proxyUrl: "http://127.0.0.1:8080",
              userAgent: "",
              createdAt: new Date().toISOString(),
            },
          ],
        },
      };
      restoreInstanceBundle(db, wm, poisonedBundle);
      const cfg = db.getServerSettings();
      assert.equal(cfg.computerName, "Imported");
      assert.equal(cfg.customProviders.length, 0);
      assert.equal(cfg.hostedSites.length, 0);
      assert.equal(
        cfg.browserProfiles.some((p) => p.id === "p1"),
        false,
      );
    } finally {
      db.close();
    }
  });

  it("preserves OAuth accounts in clearProviderApiKey, verifies owner password, uses executeAuthorized on MacNodeLocalWorker, and guards VoiceService SSRF", async () => {
    const root = makeTempDir("sapbot-g1-db-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
      vaultKeyFilePath: path.join(root, ".vault-key"),
    });
    try {
      db.createAuthUser({ username: "owner", password: "MySecretPassword1!" });
      assert.equal(db.verifyOwnerPassword("MySecretPassword1!"), true);
      assert.equal(db.verifyOwnerPassword("WrongPassword!"), false);

      db.saveProviderCredential({
        providerId: "openai",
        apiKey: "sk-test-1234",
        baseUrl: "http://127.0.0.1:8080/v1",
      });
      db.createProviderAccount({
        providerId: "openai",
        label: "Subscription Account",
        authType: "subscription",
        apiKey: "oauth-token",
        priority: 0,
        activate: true,
      });
      db.clearProviderApiKey("openai");
      const remainingAccounts = db.listProviderAccounts("openai");
      assert.equal(
        remainingAccounts.some((a) => a.authType === "subscription"),
        true,
      );
      assert.equal(
        remainingAccounts.some((a) => a.authType === "api-key"),
        false,
      );

      // VoiceService: stopSpeaking works safely, SSRF guard blocks private OpenAI baseUrl
      const voice = new VoiceService(db, path.join(root, "SapBot"));
      assert.deepEqual(voice.stopSpeaking(), { ok: true });
      const ssrfVoice = await voice.transcribe(
        {
          audioBase64: Buffer.from("RIFFDATA").toString("base64"),
          mimeType: "audio/wav",
          language: "auto",
          model: "openai-whisper",
        },
        db.getPersonalSettings(),
      );
      assert.equal(ssrfVoice.ok, false);

      // MacNodeLocalWorker calls computerUse.executeAuthorized directly without setEnabled mutation
      let setEnabledCalled = false;
      let executeAuthorizedCalled = false;
      const worker = new MacNodeLocalWorker({
        sharedRoot: path.join(root, "SapBot", "Shared"),
        getConfig: () => ({
          enabled: true,
          mode: "full-access",
          allowComputerUse: true,
          allowAppleAutomation: false,
          allowRemoteDesktopRelay: false,
          externalPolicy: "block",
          scopedFolders: [],
          excludedFolders: [],
        }),
        computerUse: {
          setEnabled: () => {
            setEnabledCalled = true;
          },
          executeAuthorized: async () => {
            executeAuthorizedCalled = true;
            return { ok: true, summary: "authorized-ok" };
          },
        } as never,
      });

      const rpcRes = await worker.handleRpcRequest({
        type: "macNode.rpc.request",
        id: "rpc-cu-1",
        method: "computer_use.execute",
        origin: "owner",
        params: { action: "status" },
      });
      assert.equal(rpcRes.ok, true);
      assert.equal(setEnabledCalled, false);
      assert.equal(executeAuthorizedCalled, true);
    } finally {
      db.close();
    }
  });

  it("captures persistent shell cwd past 140k stdout, clears Slack socket on stop, repairs OpenAI tool JSON, and fails closed on orphaned workflow approvals", async () => {
    const root = makeTempDir("sapbot-g1-tools-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
      vaultKeyFilePath: path.join(root, ".vault-key"),
    });
    const wm = new WorkspaceManager(path.join(root, "SapBot"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: wm,
      routinePollMs: 0,
    });
    try {
      const agent = orchestrator.createAgent({
        name: "Runner",
        role: "Dev",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "full-access",
        systemPrompt: "",
      });
      const subDir = path.join(agent.workspacePath, "nested-dir");
      mkdirSync(subDir, { recursive: true });
      const thread = orchestrator.createThread(agent.id, "T");

      const shellSessions = new ShellSessionManager();
      const tools = createFsTools(
        {
          db,
          workspaceManager: wm,
          interactions: orchestrator.interactions,
          runQuickPrompt: async () => ({ content: "", providerId: "openai", model: "gpt-5.4" }),
          listAgents: () => orchestrator.listAgents(),
          sendMessage: async () => ({ messageId: "m1", queued: false }),
          agentDataDb: orchestrator.agentDataDb,
        } as never,
        shellSessions,
      );
      const runCmd = tools.find((t) => t.name === "run_command");
      assert.ok(runCmd);

      const res = await runCmd.execute(
        {
          command: `python3 -c 'print("X" * 160000)' && cd nested-dir && pwd`,
          persistSession: true,
        },
        {
          agent,
          threadId: thread.id,
          messageId: "msg-1",
          signal: new AbortController().signal,
          serverSettings: db.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
          nonInteractive: true,
        },
      );
      assert.ok(res.length >= 140_000);
      assert.equal(res.includes("nested-dir"), false);

      const pwdRes = await runCmd.execute(
        {
          command: "pwd",
          persistSession: true,
        },
        {
          agent,
          threadId: thread.id,
          messageId: "msg-2",
          signal: new AbortController().signal,
          serverSettings: db.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
          nonInteractive: true,
        },
      );
      assert.ok(pwdRes.includes("nested-dir"));

      // Slack disconnect envelope clears stale socket and reconnects immediately
      const slackWss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
      await new Promise<void>((resolve) => slackWss.once("listening", () => resolve()));
      const wssAddr = slackWss.address() as { port: number };
      let slackConnections = 0;
      const secondConnPromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Expected immediate Slack reconnect")), 4000);
        slackWss.on("connection", (sock) => {
          slackConnections += 1;
          if (slackConnections === 1) {
            setTimeout(() => {
              if (sock.readyState === WebSocket.OPEN) {
                sock.send(JSON.stringify({ type: "disconnect", reason: "refresh_requested" }));
              }
            }, 20);
          } else if (slackConnections >= 2) {
            clearTimeout(timer);
            setTimeout(resolve, 30);
          }
        });
      });

      const slackBridgeItem = {
        id: "slack-b1",
        name: "Slack Test",
        platform: "slack" as const,
        targetType: "agent" as const,
        targetId: agent.id,
        botTokenHasValue: true,
        webhookUrl: null,
        allowedChatId: null,
        inboundMode: "gateway" as const,
        qrDataUrl: null,
        connectedIdentity: null,
        allowedSenders: [],
        mediaEnabled: true,
        enabled: true,
        status: "idle" as const,
        lastError: null,
        lastActivityAt: null,
        createdAt: new Date().toISOString(),
      };
      const origSlackFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ ok: true, url: `ws://127.0.0.1:${wssAddr.port}` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch;

      const bridgeMgr = new MessagingBridgeManager(
        () => [{ bridge: slackBridgeItem, botToken: "xapp-test-1;xoxb-test-1" }],
        async () => null,
        () => {},
        wm.sharedRoot,
      );
      try {
        await bridgeMgr.syncLiveConnections();
        await secondConnPromise;
        assert.ok(slackConnections >= 2);
      } finally {
        bridgeMgr.stop();
        globalThis.fetch = origSlackFetch;
        await new Promise<void>((resolve) => slackWss.close(() => resolve()));
      }

      // OpenAI tool loop passes repaired JSON (strips trailing comma) to executeTool
      const originalFetch = globalThis.fetch;
      const executedArgs: string[] = [];
      let callCount = 0;
      globalThis.fetch = (async () => {
        callCount += 1;
        const sse =
          callCount === 1
            ? [
                `data: ${JSON.stringify({
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            index: 0,
                            id: "call_1",
                            function: { name: "echo_tool", arguments: '{"msg":"hello",}' },
                          },
                        ],
                      },
                    },
                  ],
                })}\n\n`,
                `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\n`,
                "data: [DONE]\n\n",
              ].join("")
            : [
                `data: ${JSON.stringify({ choices: [{ delta: { content: "Done" } }] })}\n\n`,
                `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`,
                "data: [DONE]\n\n",
              ].join("");
        return new Response(sse, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }) as typeof fetch;

      try {
        const events = [];
        for await (const ev of streamOpenAiChatWithTools({
          descriptor: {
            id: "openai",
            name: "OpenAI",
            kind: "cloud",
            models: ["gpt-5.4"],
            defaultModel: "gpt-5.4",
            supportsTools: true,
            supportsImages: false,
            requiresApiKey: true,
          } as never,
          endpoint: "https://api.openai.com/v1/chat/completions",
          model: "gpt-5.4",
          apiKey: "test-key",
          input: {
            agent,
            threadId: thread.id,
            systemPrompt: "Sys",
            prompt: "Run echo",
            history: [],
            attachments: [],
            signal: new AbortController().signal,
            openAiTools: [
              {
                type: "function",
                function: {
                  name: "echo_tool",
                  description: "Echo",
                  parameters: { type: "object", properties: { msg: { type: "string" } } },
                },
              },
            ],
            executeTool: async (_name, rawArgs) => {
              executedArgs.push(typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs));
              return { content: "ok", isError: false };
            },
          },
        })) {
          events.push(ev);
        }
        assert.equal(executedArgs.length, 1);
        const firstArgs = executedArgs[0];
        assert.ok(firstArgs);
        assert.deepEqual(JSON.parse(firstArgs), { msg: "hello" });
        assert.ok(events.some((e) => e.type === "text-delta" && e.text.includes("Done")));
      } finally {
        globalThis.fetch = originalFetch;
      }

      // Check orchestrator runWorkflow fail-closed approval when no agent exists
      const wf = orchestrator.createWorkflow({
        name: "Approval Fail Closed",
        description: "",
        nodes: [
          {
            id: "n1",
            kind: "approval",
            title: "Gate",
            agentId: null,
            providerId: null,
            model: null,
            promptTemplate: "",
            conditionExpr: "",
            outputTargetType: "none",
            outputTargetId: null,
            scheduleCron: null,
            x: 120,
            y: 120,
          },
        ],
        edges: [],
        steps: [],
      });
      for (const a of orchestrator.listAgents()) {
        orchestrator.deleteAgent(a.id);
      }
      const run = await orchestrator.runWorkflow(wf.id, "start");
      let latest = orchestrator.listWorkflowRuns(wf.id).find((r) => r.id === run.id);
      for (let i = 0; i < 40 && latest?.status === "running"; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        latest = orchestrator.listWorkflowRuns(wf.id).find((r) => r.id === run.id);
      }
      assert.equal(latest?.status, "failed");
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });
});
