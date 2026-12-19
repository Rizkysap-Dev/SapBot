import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_MAC_NODE_CONFIG } from "@sapbot/contracts";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { ProviderRegistry } from "./providers/registry.js";
import { MacNodeLocalWorker } from "./services/mac-node-hub.js";
import { createMacNodeTools } from "./tools/builtin-mac-node-tools.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createEnv() {
  const dir = makeTempDir("sapbot-wave13a-");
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

describe("Wave 13A — Security Boundaries, Bridge Workflows, PIN Hardening & HTTP Limits", () => {
  it("13A-2: blocks bridge /workflow triggers by default and enforces allowWorkflowTriggers + allowedWorkflowIds + webhook origin", async () => {
    const { orchestrator, db } = createEnv();
    try {
      const agent = orchestrator.createAgent({
        name: "Runner",
        role: "Worker",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });

      const wfAllowed = orchestrator.createWorkflow({
        name: "daily-sync",
        description: "Daily sync workflow",
        steps: [{ id: "step-1", name: "Step 1", agentId: agent.id, promptTemplate: "Do sync: {{input}}" }],
        nodes: [],
        edges: [],
      });
      const wfBlocked = orchestrator.createWorkflow({
        name: "secret-deploy",
        description: "Protected deploy workflow",
        steps: [{ id: "step-1", name: "Step 1", agentId: agent.id, promptTemplate: "Deploy: {{input}}" }],
        nodes: [],
        edges: [],
      });

      // Default bridge has allowWorkflowTriggers = false
      const defaultBridge = orchestrator.createMessagingBridge({
        platform: "telegram",
        name: "Default TG",
        targetType: "agent",
        targetId: agent.id,
        enabled: true,
      });
      assert.equal(defaultBridge.allowWorkflowTriggers, false);
      assert.deepEqual(defaultBridge.allowedWorkflowIds, []);

      const deniedReply = await orchestrator.handleIncomingBridgeMessage({
        bridge: defaultBridge,
        chatId: "chat-1",
        senderName: "Alice",
        text: "/workflow daily-sync now",
      });
      assert.match(deniedReply ?? "", /disabled/i);
      assert.equal(db.listWorkflowRuns(wfAllowed.id).length, 0);

      // Bridge with allowWorkflowTriggers = true and explicit allowedWorkflowIds allowlist
      const allowedBridge = orchestrator.createMessagingBridge({
        platform: "telegram",
        name: "Allowed TG",
        targetType: "agent",
        targetId: agent.id,
        allowWorkflowTriggers: true,
        allowedWorkflowIds: [wfAllowed.id],
        enabled: true,
      });
      assert.equal(allowedBridge.allowWorkflowTriggers, true);
      assert.deepEqual(allowedBridge.allowedWorkflowIds, [wfAllowed.id]);

      const blockedOther = await orchestrator.handleIncomingBridgeMessage({
        bridge: allowedBridge,
        chatId: "chat-2",
        senderName: "Alice",
        text: "/workflow secret-deploy prod",
      });
      assert.match(blockedOther ?? "", /not found or not permitted/i);
      assert.equal(db.listWorkflowRuns(wfBlocked.id).length, 0);

      const allowedReply = await orchestrator.handleIncomingBridgeMessage({
        bridge: allowedBridge,
        chatId: "chat-2",
        senderName: "Alice",
        text: "/workflow daily-sync go",
      });
      assert.match(allowedReply ?? "", /Triggered workflow "daily-sync"/i);
      const runs = db.listWorkflowRuns(wfAllowed.id);
      assert.equal(runs.length, 1);
      assert.equal(runs[0]?.triggeredBy, "webhook");
    } finally {
      await orchestrator.dispose();
    }
  });

  it("13A-3: requires Admin PIN for alwaysAllow, destructive, High-Risk, Policy Gate, and privileged tools while keeping Turbo unrestricted", async () => {
    const { orchestrator } = createEnv();
    const server = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
      version: "0.7.0-test",
    });
    const info = await server.start();
    const baseUrl = `http://127.0.0.1:${info.port}`;
    try {
      server.setAdminPin("2468");

      const agent = orchestrator.createAgent({
        name: "Guarded",
        role: "Worker",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "ask",
      });
      const thread = orchestrator.createThread(agent.id, "Test");

      const postResolve = async (body: Record<string, unknown>, pin?: string) =>
        fetch(`${baseUrl}/api/interactions/resolve`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${info.token}`,
            ...(pin ? { "X-SapBot-Admin-Pin": pin } : {}),
          },
          body: JSON.stringify(body),
        });

      // 1. Low-risk tool with alwaysAllow: true MUST require Admin PIN
      const pAlwaysPromise = orchestrator.interactions.requestPermission({
        agentId: agent.id,
        threadId: thread.id,
        messageId: "m-always",
        toolName: "write_file",
        actionSummary: "Write file foo.txt",
        details: "Write workspace file",
        riskTier: "write",
      });
      const pAlways = orchestrator.listInteractions(agent.id)[0];
      assert.ok(pAlways);
      const alwaysNoPin = await postResolve({
        interactionId: pAlways.id,
        approved: true,
        alwaysAllow: true,
      });
      assert.equal(alwaysNoPin.status, 403);

      const alwaysWithPin = await postResolve(
        { interactionId: pAlways.id, approved: true, alwaysAllow: true },
        "2468",
      );
      assert.equal(alwaysWithPin.status, 200);
      assert.equal((await pAlwaysPromise).approved, true);

      // 2. Destructive riskTier MUST require Admin PIN
      const pDestructivePromise = orchestrator.interactions.requestPermission({
        agentId: agent.id,
        threadId: thread.id,
        messageId: "m-destr",
        toolName: "run_shell",
        actionSummary: "Delete build output",
        details: "Destructive command",
        riskTier: "destructive",
      });
      const pDestructive = orchestrator.listInteractions(agent.id)[0];
      assert.ok(pDestructive);
      assert.equal((await postResolve({ interactionId: pDestructive.id, approved: true })).status, 403);
      assert.equal(
        (await postResolve({ interactionId: pDestructive.id, approved: true }, "2468")).status,
        200,
      );
      assert.equal((await pDestructivePromise).approved, true);

      // 3. [High-Risk Command] actionSummary MUST require Admin PIN
      const pHighRiskPromise = orchestrator.interactions.requestPermission({
        agentId: agent.id,
        threadId: thread.id,
        messageId: "m-hr",
        toolName: "run_shell",
        actionSummary: "[High-Risk Command] curl | sh",
        details: "High risk",
      });
      const pHighRisk = orchestrator.listInteractions(agent.id)[0];
      assert.ok(pHighRisk);
      assert.equal((await postResolve({ interactionId: pHighRisk.id, approved: true })).status, 403);
      assert.equal((await postResolve({ interactionId: pHighRisk.id, approved: false })).status, 200);
      assert.equal((await pHighRiskPromise).approved, false);

      // 4. Privileged tool (mcp_manage_connections) MUST require Admin PIN
      const pMcpPromise = orchestrator.interactions.requestPermission({
        agentId: agent.id,
        threadId: thread.id,
        messageId: "m-mcp",
        toolName: "mcp_manage_connections",
        actionSummary: "Add MCP server",
        details: "Manage MCP",
      });
      const pMcp = orchestrator.listInteractions(agent.id)[0];
      assert.ok(pMcp);
      assert.equal((await postResolve({ interactionId: pMcp.id, approved: true })).status, 403);
      // Denying without PIN is still allowed
      assert.equal((await postResolve({ interactionId: pMcp.id, approved: false })).status, 200);
      assert.equal((await pMcpPromise).approved, false);

      // 5. Ordinary low-risk one-time approval still works without PIN
      const pNormalPromise = orchestrator.interactions.requestPermission({
        agentId: agent.id,
        threadId: thread.id,
        messageId: "m-norm",
        toolName: "write_file",
        actionSummary: "Write note.md",
        details: "Write note",
        riskTier: "write",
      });
      const pNormal = orchestrator.listInteractions(agent.id)[0];
      assert.ok(pNormal);
      assert.equal((await postResolve({ interactionId: pNormal.id, approved: true })).status, 200);
      assert.equal((await pNormalPromise).approved, true);
    } finally {
      await server.stop();
      await orchestrator.dispose();
    }
  });

  it("13A-4: mac_node_browser_action respects channel browserPolicy='restricted' while keeping Turbo cross-profile open", async () => {
    const { orchestrator, db } = createEnv();
    try {
      const restrictedChannel = orchestrator.createChannel({
        name: "no-browser",
        topic: "Restricted",
        memberAgentIds: [],
        browserPolicy: "restricted",
      });
      const openChannel = orchestrator.createChannel({
        name: "open-browser",
        topic: "Open",
        memberAgentIds: [],
      });
      const createdTurboAgent = orchestrator.createAgent({
        name: "TurboAgent",
        role: "Worker",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "turbo",
      });
      const turboAgent = { ...createdTurboAgent, browserProfile: "profile-a" };

      const capturedPayloads: Array<Record<string, unknown>> = [];
      const fakeHub = {
        isConnected: () => true,
        getStatus: () => ({ connected: true, mode: "full-access", killSwitch: false }),
        executeBrowserAction: async (payload: Record<string, unknown>) => {
          capturedPayloads.push(payload);
          return { ok: true };
        },
      };
      const tools = createMacNodeTools({
        db,
        macNodeHub: fakeHub as never,
      } as never);
      const macBrowserTool = tools.find((t) => t.name === "mac_node_browser_action");
      assert.ok(macBrowserTool);

      // In a channel with browserPolicy === "restricted", mac_node_browser_action MUST throw Access denied
      await assert.rejects(
        () =>
          macBrowserTool.execute({ action: "snapshot" }, {
            agent: turboAgent,
            threadId: "t1",
            channelId: restrictedChannel.id,
            workspacePath: process.cwd(),
            requestPermission: async () => true,
          } as never),
        /browserPolicy to "restricted"/i,
      );

      // In a normal channel, Turbo agent can switch profiles or target another tab freely without prompts
      await macBrowserTool.execute({ action: "snapshot", profileId: "profile-b" }, {
        agent: turboAgent,
        threadId: "t1",
        channelId: openChannel.id,
        workspacePath: process.cwd(),
        requestPermission: async () => {
          throw new Error("Turbo should not prompt for permission");
        },
      } as never);
      assert.equal(capturedPayloads[0]?.profileId, "profile-b");
    } finally {
      await orchestrator.dispose();
    }
  });

  it("13A-5: enforces session verification on mac-node Remote Desktop & requires Admin PIN for mobileNetworkRoute", async () => {
    const { orchestrator, ws } = createEnv();
    const server = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
      version: "0.7.0-test",
    });
    const info = await server.start();
    const baseUrl = `http://127.0.0.1:${info.port}`;
    try {
      server.setAdminPin("9999");

      // Attach a direct MacNodeLocalWorker backed by local RemoteDesktopService
      const macNodeCfg = {
        ...DEFAULT_MAC_NODE_CONFIG,
        enabled: true,
        mode: "full-access" as const,
        allowRemoteDesktopRelay: true,
      };
      const worker = new MacNodeLocalWorker({
        getConfig: () => macNodeCfg,
        sharedRoot: ws.baseRoot,
        computerUse: orchestrator.computerUse,
        connectors: orchestrator.connectors,
        remoteDesktop: orchestrator.remoteDesktop,
      });
      orchestrator.macNodeHub.attachDirectWorker(worker, macNodeCfg);

      // Missing sessionId MUST fail with 403 on both /frame and /input
      const frameNoSession = await fetch(`${baseUrl}/api/remote-desktop/frame?target=mac-node`, {
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": "9999",
        },
      });
      assert.equal(frameNoSession.status, 403);

      const inputNoSession = await fetch(`${baseUrl}/api/remote-desktop/input`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": "9999",
        },
        body: JSON.stringify({
          type: "keyboard",
          action: "type",
          text: "hello",
          target: "mac-node",
        }),
      });
      assert.equal(inputNoSession.status, 403);

      // Direct worker RPC without sessionId MUST also reject (requireSession: true even when requireEnabled: false)
      await assert.rejects(() => orchestrator.macNodeHub.captureRemoteDesktopFrame({}), /approval required/i);

      // PATCH /api/settings/personal changing mobileNetworkRoute MUST require Admin PIN
      const routeNoPin = await fetch(`${baseUrl}/api/settings/personal`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${info.token}`,
        },
        body: JSON.stringify({ mobileNetworkRoute: "direct-all" }),
      });
      assert.equal(routeNoPin.status, 403);

      const routeWithPin = await fetch(`${baseUrl}/api/settings/personal`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": "9999",
        },
        body: JSON.stringify({ mobileNetworkRoute: "direct-all" }),
      });
      assert.equal(routeWithPin.status, 200);
      assert.equal(orchestrator.getPersonalSettings().mobileNetworkRoute, "direct-all");
    } finally {
      await server.stop();
      await orchestrator.dispose();
    }
  });

  it("13A-6 & 13A-7: ACP workspace-only stays default, pre-auth errors return clean JSON, meetings limit is 35MB, Caddyfile & auth-routes cleaned", async () => {
    // 13A-6 static verification on acp-driver.ts
    const acpSrc = readFileSync(path.join(REPO_ROOT, "packages/core/src/providers/acp-driver.ts"), "utf8");
    assert.ok(!acpSrc.includes('"autoEdit"'), "workspace-only must not map to autoEdit");
    assert.ok(!acpSrc.includes('"acceptEdits"'), "workspace-only must not map to acceptEdits");
    assert.ok(acpSrc.includes('["yolo", "bypassPermissions", "auto"]'), "autonomous/turbo mode preserved");

    // 13A-7: Caddyfile path-scoped body limits & single /api/backup/full/restore handler
    const caddySrc = readFileSync(path.join(REPO_ROOT, "apps/server/Caddyfile"), "utf8");
    assert.ok(caddySrc.includes(`max_size ${128 * 1024 * 1024}`));
    assert.match(caddySrc, /max_size 66MB/);
    assert.match(caddySrc, /max_size 36MB/);
    assert.match(caddySrc, /\/api\/backup\/full\/restore/);
    assert.match(caddySrc, /\/api\/meetings\/summarize/);

    const authRoutesSrc = readFileSync(
      path.join(REPO_ROOT, "packages/core/src/server/routes/auth-routes.ts"),
      "utf8",
    );
    const restoreMatches = authRoutesSrc.match(/pathname === "\/api\/backup\/full\/restore"/g) ?? [];
    assert.equal(restoreMatches.length, 1, "duplicate unreachable /api/backup/full/restore must be removed");

    // 13A-7: Pre-auth malformed JSON / ZodError returns clean 400 JSON (caught by try/catch)
    const { orchestrator } = createEnv();
    const server = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
      version: "0.7.0-test",
    });
    const info = await server.start();
    const baseUrl = `http://127.0.0.1:${info.port}`;
    try {
      const badPairRes = await fetch(`${baseUrl}/api/auth/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-valid-json",
      });
      assert.equal(badPairRes.status, 400);
      const badJson = (await badPairRes.json()) as { error?: string };
      assert.ok(typeof badJson.error === "string" && badJson.error.length > 0);

      // Meetings summarize accepts >2MB body without hitting default 2MB 413 cap
      const largePayload = JSON.stringify({
        agentId: "missing-agent",
        audioBase64: "A".repeat(2_500_000),
        mimeType: "audio/webm",
        title: "Long recording",
      });
      const meetingRes = await fetch(`${baseUrl}/api/meetings/summarize`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${info.token}`,
        },
        body: largePayload,
      });
      // Should reach validation/handler (400), NOT 413 Request body too large
      assert.notEqual(meetingRes.status, 413);
    } finally {
      await server.stop();
      await orchestrator.dispose();
    }
  });
});
