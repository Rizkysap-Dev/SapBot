import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_MAC_NODE_CONFIG, type MacNodeConfig } from "@sapbot/contracts";
import WebSocket from "ws";
import {
  HostBridgeServer,
  MacNodeLocalWorker,
  type MacNodeRpcRequest,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";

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

async function createInstance(mode: "local" | "vps") {
  const root = makeTempDir(`sapbot-mac-node-${mode}-`);
  const dbPath = path.join(root, "sapbot.db");
  const vaultKeyPath = `${dbPath}.vault-key`;
  const workspaceRoot = path.join(root, "SapBot");
  const db = new SapBotDatabase(dbPath, {
    vaultKeyFilePath: vaultKeyPath,
  });
  const workspaceManager = new WorkspaceManager(workspaceRoot);
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    routinePollMs: 0,
    mode,
    version: "0.2.0-mac-node-test",
  });
  const bridge = new HostBridgeServer({
    orchestrator,
    host: "127.0.0.1",
    port: 0,
    mode,
    version: "0.2.0-mac-node-test",
    ...(mode === "vps" ? { publicUrl: "https://vps.sapbot.example.com", trustProxy: true } : {}),
  });
  const info = await bridge.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;
  const wsUrl = `ws://127.0.0.1:${info.port}`;
  return {
    root,
    dbPath,
    vaultKeyPath,
    workspaceRoot,
    db,
    workspaceManager,
    orchestrator,
    bridge,
    info,
    baseUrl,
    wsUrl,
    cleanup: async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    },
  };
}

function buildRegistrationPayload(config: MacNodeConfig, hostName = "Demo MacBook Pro") {
  return {
    type: "macNode.register",
    mode: config.enabled ? config.mode : "off",
    hostName,
    platform: process.platform,
    arch: process.arch,
    scopedFolders: config.scopedFolders,
    excludedFolders: config.excludedFolders,
    externalPolicy: config.externalPolicy,
    allowComputerUse: config.allowComputerUse,
    allowAppleAutomation: config.allowAppleAutomation,
    allowRemoteDesktopRelay: config.allowRemoteDesktopRelay,
  };
}

function connectMacNodeWsClient(params: {
  wsBaseUrl: string;
  token: string;
  worker: MacNodeLocalWorker;
  getConfig: () => MacNodeConfig;
  setConfig: (next: MacNodeConfig) => void;
  hostName?: string;
  onKillSwitch?: (reason: string) => void;
}): Promise<{
  ws: WebSocket;
  pushConfig: () => void;
  close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${params.wsBaseUrl}/ws/mac-node`, {
      headers: {
        Authorization: `Bearer ${params.token}`,
      },
    });

    const pushConfig = () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            ...buildRegistrationPayload(params.getConfig(), params.hostName),
            type: "macNode.config.updated",
          }),
        );
      }
    };

    ws.once("open", () => {
      ws.send(JSON.stringify(buildRegistrationPayload(params.getConfig(), params.hostName)));
      resolve({
        ws,
        pushConfig,
        close: () =>
          new Promise<void>((res) => {
            if (ws.readyState === WebSocket.CLOSED) {
              res();
              return;
            }
            ws.once("close", () => res());
            ws.close();
          }),
      });
    });

    ws.once("error", (err) => {
      reject(err);
    });

    ws.on("message", (raw) => {
      void (async () => {
        const text = raw.toString("utf8");
        if (!text || text === "pong") return;
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (parsed.type === "macNode.killSwitch") {
          const reason = typeof parsed.reason === "string" ? parsed.reason : "Kill-switch";
          params.setConfig({
            ...params.getConfig(),
            enabled: false,
            mode: "off",
          });
          params.onKillSwitch?.(reason);
          ws.close();
          return;
        }
        if (parsed.type === "macNode.rpc.request" && typeof parsed.id === "string") {
          const response = await params.worker.handleRpcRequest(parsed as unknown as MacNodeRpcRequest);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(response));
          }
        }
      })();
    });
  });
}

describe("Hybrid Mac Node (Off / Scoped / Full Access) & Monitor Mac via VPS Relay", () => {
  it("enforces Off / Scoped / Full-Access modes, folder boundaries, system file protection, shell guardrails, and external prompt-injection guardrails over /ws/mac-node", async () => {
    const vps = await createInstance("vps");
    const mac = await createInstance("local");

    const allowedFolder = path.join(mac.root, "WorkProject");
    const secretFolder = path.join(mac.root, "PrivateSecrets");
    mkdirSync(allowedFolder, { recursive: true });
    mkdirSync(secretFolder, { recursive: true });
    writeFileSync(path.join(allowedFolder, "readme.txt"), "Hello from Mac WorkProject", "utf8");
    writeFileSync(path.join(secretFolder, "passwords.txt"), "TOP_SECRET_123", "utf8");

    let currentConfig: MacNodeConfig = {
      ...DEFAULT_MAC_NODE_CONFIG,
      enabled: true,
      mode: "scoped",
      scopedFolders: [allowedFolder],
      excludedFolders: [secretFolder],
      externalPolicy: "block",
      allowComputerUse: true,
      allowAppleAutomation: true,
      allowRemoteDesktopRelay: true,
    };

    const worker = new MacNodeLocalWorker({
      getConfig: () => currentConfig,
      sharedRoot: mac.workspaceRoot,
      defaultWorkspaceRoot: mac.workspaceRoot,
      remoteDesktop: mac.orchestrator.remoteDesktop,
    });

    let killSwitchReason: string | null = null;
    const client = await connectMacNodeWsClient({
      wsBaseUrl: vps.wsUrl,
      token: vps.info.token,
      worker,
      getConfig: () => currentConfig,
      setConfig: (next) => {
        currentConfig = next;
      },
      hostName: "Demo MacBook Pro",
      onKillSwitch: (reason) => {
        killSwitchReason = reason;
      },
    });

    try {
      await new Promise((r) => setTimeout(r, 40));

      const statusRes = await fetch(`${vps.baseUrl}/api/mac-node/status`, {
        headers: { Authorization: `Bearer ${vps.info.token}` },
      });
      assert.equal(statusRes.status, 200);
      const { status } = (await statusRes.json()) as {
        status: { connected: boolean; mode: string; hostName: string };
      };
      assert.equal(status.connected, true);
      assert.equal(status.mode, "scoped");
      assert.equal(status.hostName, "Demo MacBook Pro");

      const agent = vps.orchestrator.createAgent({
        name: "Mac Node Test Agent",
        role: "Hybrid Executor",
        accent: "emerald",
        providerId: "claude",
        model: "claude-sonnet-4-6",
        permissionMode: "full-access",
        systemPrompt: "Test hybrid mac node.",
      });
      const thread = vps.orchestrator.createThread(agent.id, "Hybrid Mac Node Test");
      const makeCtx = (triggerOrigin: "owner" | "bridge" = "owner") => ({
        agent: { ...agent, permissionMode: "full-access" as const },
        threadId: thread.id,
        messageId: "msg-mac-node",
        signal: new AbortController().signal,
        serverSettings: vps.orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
        triggerOrigin,
      });

      // 1. Scoped mode allows reading inside allowedFolder without prompt
      const readAllowed = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_fs",
        {
          operation: "read_file",
          path: path.join(allowedFolder, "readme.txt"),
        },
        makeCtx("owner"),
      );
      assert.equal(readAllowed.isError, false);
      assert.ok(readAllowed.content.includes("Hello from Mac WorkProject"));

      // 2. Scoped mode BLOCKS reading outside scopedFolders (e.g. secretFolder)
      const readOutside = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_fs",
        {
          operation: "read_file",
          path: path.join(secretFolder, "passwords.txt"),
        },
        makeCtx("owner"),
      );
      assert.equal(readOutside.isError, true);
      assert.ok(
        readOutside.content.includes("Scoped") ||
          readOutside.content.includes("excluded") ||
          readOutside.content.includes("outside"),
      );

      // 3. External trigger (Telegram/WhatsApp/Discord bridge or webhook) is BLOCKED when externalPolicy = "block"
      const externalBridgeAttempt = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_fs",
        {
          operation: "read_file",
          path: path.join(allowedFolder, "readme.txt"),
        },
        makeCtx("bridge"),
      );
      assert.equal(externalBridgeAttempt.isError, true);
      assert.ok(externalBridgeAttempt.content.includes("Security Guardrail"));

      // 4. Switch worker to Full Access mode
      currentConfig = {
        ...currentConfig,
        mode: "full-access",
        excludedFolders: [secretFolder],
      };
      client.pushConfig();
      await new Promise((r) => setTimeout(r, 40));

      // Full access allows writing inside allowedFolder without prompt
      const writeInFullAccess = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_fs",
        {
          operation: "write_file",
          path: path.join(allowedFolder, "report.md"),
          content: "# Daily Report\nSuccessfully created from VPS!",
        },
        makeCtx("owner"),
      );
      assert.equal(writeInFullAccess.isError, false);
      assert.equal(
        readFileSync(path.join(allowedFolder, "report.md"), "utf8"),
        "# Daily Report\nSuccessfully created from VPS!",
      );

      // Full access allows shell commands in safe directories
      const shellInFullAccess = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_shell",
        {
          command: "echo 'FULL_ACCESS_OK'",
          cwd: allowedFolder,
        },
        makeCtx("owner"),
      );
      assert.equal(shellInFullAccess.isError, false);
      assert.ok(shellInFullAccess.content.includes("FULL_ACCESS_OK"));

      // Full access STILL blocks excludedFolders
      const excludedInFullAccess = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_fs",
        {
          operation: "read_file",
          path: path.join(secretFolder, "passwords.txt"),
        },
        makeCtx("owner"),
      );
      assert.equal(excludedInFullAccess.isError, true);
      assert.ok(excludedInFullAccess.content.toLowerCase().includes("excluded"));

      // Full access STILL blocks protected SapBot system files (.vault-key)
      const vaultKeyAttempt = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_fs",
        {
          operation: "read_file",
          path: mac.vaultKeyPath,
        },
        makeCtx("owner"),
      );
      assert.equal(vaultKeyAttempt.isError, true);
      assert.ok(vaultKeyAttempt.content.toLowerCase().includes("protected"));

      // Full access STILL blocks catastrophic shell commands (e.g. rm -rf /)
      const dangerousShell = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_shell",
        {
          command: "rm -rf /",
          cwd: allowedFolder,
        },
        makeCtx("owner"),
      );
      assert.equal(dangerousShell.isError, true);

      // 5. Verify 1-Tap Kill-Switch from VPS immediately disconnects Mac Node and sets worker to Off
      const killRes = await fetch(`${vps.baseUrl}/api/mac-node/kill-switch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${vps.info.token}`,
        },
        body: JSON.stringify({ reason: "Kill-Switch test from Mobile" }),
      });
      assert.equal(killRes.status, 200);
      const killData = (await killRes.json()) as { status: { connected: boolean; mode: string } };
      assert.equal(killData.status.connected, false);
      assert.equal(killData.status.mode, "off");

      await new Promise((r) => setTimeout(r, 50));
      assert.equal(killSwitchReason, "Kill-Switch test from Mobile");
      assert.equal(currentConfig.enabled, false);
      assert.equal(currentConfig.mode, "off");
    } finally {
      await client.close();
      await mac.cleanup();
      await vps.cleanup();
    }
  });

  it("transparently relays Remote Desktop status and session creation (HP ⇄ VPS ⇄ Mac Node) when Mac Node is connected", async () => {
    const vps = await createInstance("vps");
    const mac = await createInstance("local");

    let currentConfig: MacNodeConfig = {
      ...DEFAULT_MAC_NODE_CONFIG,
      enabled: true,
      mode: "scoped",
      scopedFolders: [mac.workspaceRoot],
      allowRemoteDesktopRelay: true,
    };

    const worker = new MacNodeLocalWorker({
      getConfig: () => currentConfig,
      sharedRoot: mac.workspaceRoot,
      defaultWorkspaceRoot: mac.workspaceRoot,
      remoteDesktop: mac.orchestrator.remoteDesktop,
    });

    const client = await connectMacNodeWsClient({
      wsBaseUrl: vps.wsUrl,
      token: vps.info.token,
      worker,
      getConfig: () => currentConfig,
      setConfig: (next) => {
        currentConfig = next;
      },
      hostName: "Mac Studio Relay",
    });

    try {
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(vps.orchestrator.macNodeHub.canRelayRemoteDesktop(), true);

      // Set Admin PIN on VPS so /api/remote-desktop/* passes auth
      vps.bridge.setAdminPin("1234");

      // 1. GET /api/remote-desktop/status on VPS relays to Mac Node and returns enabled: true
      const rdStatusRes = await fetch(`${vps.baseUrl}/api/remote-desktop/status`, {
        headers: {
          Authorization: `Bearer ${vps.info.token}`,
          "X-SapBot-Admin-Pin": "1234",
        },
      });
      assert.equal(rdStatusRes.status, 200);
      const rdStatus = (await rdStatusRes.json()) as {
        enabled: boolean;
        platformSupported: boolean;
        displays: Array<{ id: string; name: string }>;
      };
      assert.equal(rdStatus.enabled, true);
      assert.ok(rdStatus.displays.length >= 1);

      // 2. POST /api/remote-desktop/sessions on VPS creates a session on Mac Node and mirrors it on VPS
      const createSessionRes = await fetch(`${vps.baseUrl}/api/remote-desktop/sessions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${vps.info.token}`,
          "X-SapBot-Admin-Pin": "1234",
        },
        body: JSON.stringify({
          clientName: "SapBot Mobile via VPS",
          fps: 4,
          maxWidth: 1080,
        }),
      });
      assert.equal(createSessionRes.status, 201);
      const { session } = (await createSessionRes.json()) as {
        session: { id: string; clientName: string; displayId: string };
      };
      assert.ok(session.id);
      assert.equal(session.clientName, "SapBot Mobile via VPS");

      // Verify the session is mirrored in VPS RemoteDesktopService so /ws/remote-desktop upgrade succeeds
      const mirrored = vps.orchestrator.remoteDesktop.requireAuthorizedSession(session.id, false);
      assert.equal(mirrored?.id, session.id);

      // 3. Close the relayed session
      const closeRes = await fetch(
        `${vps.baseUrl}/api/remote-desktop/sessions/${encodeURIComponent(session.id)}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${vps.info.token}`,
            "X-SapBot-Admin-Pin": "1234",
          },
        },
      );
      assert.equal(closeRes.status, 200);

      // 4. Enable VPS host screen and verify switching target to "host" while Mac Node remains connected
      vps.orchestrator.updateServerSettings({
        remoteDesktopEnabled: true,
        remoteControlRequireApproval: false,
      });

      const defaultStatusRes = await fetch(`${vps.baseUrl}/api/remote-desktop/status`, {
        headers: {
          Authorization: `Bearer ${vps.info.token}`,
          "X-SapBot-Admin-Pin": "1234",
        },
      });
      const defaultStatus = (await defaultStatusRes.json()) as {
        activeTarget?: string;
        availableTargets?: Array<{ id: string; enabled: boolean; available: boolean }>;
      };
      assert.equal(defaultStatus.activeTarget, "mac-node");
      assert.ok(defaultStatus.availableTargets?.some((t) => t.id === "host" && t.enabled));
      assert.ok(defaultStatus.availableTargets?.some((t) => t.id === "mac-node" && t.enabled));

      const hostStatusRes = await fetch(`${vps.baseUrl}/api/remote-desktop/status?target=host`, {
        headers: {
          Authorization: `Bearer ${vps.info.token}`,
          "X-SapBot-Admin-Pin": "1234",
        },
      });
      const hostStatus = (await hostStatusRes.json()) as {
        enabled: boolean;
        activeTarget?: string;
      };
      assert.equal(hostStatus.enabled, true);
      assert.equal(hostStatus.activeTarget, "host");

      const hostSessionRes = await fetch(`${vps.baseUrl}/api/remote-desktop/sessions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${vps.info.token}`,
          "X-SapBot-Admin-Pin": "1234",
        },
        body: JSON.stringify({
          clientName: "SapBot Mobile VPS Switch",
          target: "host",
        }),
      });
      assert.equal(hostSessionRes.status, 201);
      const { session: hostSession } = (await hostSessionRes.json()) as {
        session: { id: string; target?: string };
      };
      assert.equal(hostSession.target, "host");
      assert.equal(vps.orchestrator.macNodeHub.canRelayRemoteDesktop(), true);
      assert.ok(existsSync(mac.root));
    } finally {
      await client.close();
      await mac.cleanup();
      await vps.cleanup();
    }
  });

  it("executes mac_node_browser_action over /ws/mac-node with off/scoped/full-access and externalPolicy guardrails", async () => {
    const vps = await createInstance("vps");
    const mac = await createInstance("local");

    let currentConfig: MacNodeConfig = {
      ...DEFAULT_MAC_NODE_CONFIG,
      enabled: true,
      mode: "scoped",
      scopedFolders: [mac.workspaceRoot],
      externalPolicy: "block",
    };

    const recordedBrowserCalls: Array<Record<string, unknown>> = [];
    const worker = new MacNodeLocalWorker({
      getConfig: () => currentConfig,
      sharedRoot: mac.workspaceRoot,
      defaultWorkspaceRoot: mac.workspaceRoot,
      browserAction: async (input) => {
        recordedBrowserCalls.push({ ...input });
        return {
          ok: true,
          action: input.action,
          url: input.url ?? "https://app.example.com/dashboard",
          title: "Mac Embedded Browser Dashboard",
          textExcerpt: "Saldo akun: Rp 12.500.000",
          elements: [
            {
              index: 0,
              tag: "button",
              role: null,
              text: "Export CSV",
              selector: "#export-btn",
              href: null,
              type: null,
              value: null,
            },
          ],
        };
      },
    });

    const client = await connectMacNodeWsClient({
      wsBaseUrl: vps.wsUrl,
      token: vps.info.token,
      worker,
      getConfig: () => currentConfig,
      setConfig: (next) => {
        currentConfig = next;
      },
      hostName: "MacBook Browser Node",
    });

    try {
      await new Promise((r) => setTimeout(r, 40));

      const agent = vps.orchestrator.createAgent({
        name: "Mac Browser Agent",
        role: "Browser Operator",
        accent: "sky",
        providerId: "claude",
        model: "claude-sonnet-4-6",
        permissionMode: "full-access",
        systemPrompt: "Control Mac Embedded Browser.",
      });
      const thread = vps.orchestrator.createThread(agent.id, "Mac Browser Test");
      const makeCtx = (triggerOrigin: "owner" | "bridge" = "owner", nonInteractive = false) => ({
        agent: {
          ...agent,
          permissionMode: "full-access" as const,
          browserProfile: "work-mac-profile",
        },
        threadId: thread.id,
        messageId: "msg-mac-browser",
        signal: new AbortController().signal,
        serverSettings: vps.orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
        triggerOrigin,
        nonInteractive,
      });

      // 1. In "scoped" mode, read-only actions (snapshot / extract_text) succeed without interactive prompt
      const snapRes = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_browser_action",
        {
          action: "snapshot",
        },
        makeCtx("owner", true),
      );
      assert.equal(snapRes.isError, false);
      const snapPayload = JSON.parse(snapRes.content) as {
        ok: boolean;
        action: string;
        title: string;
        textExcerpt: string;
      };
      assert.equal(snapPayload.ok, true);
      assert.equal(snapPayload.action, "snapshot");
      assert.equal(snapPayload.title, "Mac Embedded Browser Dashboard");
      assert.equal(recordedBrowserCalls[0]?.profileId, "work-mac-profile");

      // 2. In "scoped" mode, mutating browser actions (navigate / click / autofill_vault) require interactive approval
      const navScopedBlocked = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_browser_action",
        {
          action: "navigate",
          url: "https://app.example.com/settings",
        },
        makeCtx("owner", true),
      );
      assert.equal(navScopedBlocked.isError, true);
      assert.ok(navScopedBlocked.content.includes("requires interactive approval"));

      // 3. External bridge trigger is blocked when externalPolicy === "block"
      const externalBlocked = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_browser_action",
        {
          action: "snapshot",
        },
        makeCtx("bridge", true),
      );
      assert.equal(externalBlocked.isError, true);
      assert.ok(externalBlocked.content.includes("Security Guardrail"));

      // 4. Switch to "full-access" mode -> navigate & click execute directly on Mac Embedded Browser
      currentConfig = {
        ...currentConfig,
        mode: "full-access",
      };
      client.pushConfig();
      await new Promise((r) => setTimeout(r, 40));

      const navFullRes = await vps.orchestrator.toolEngine.executeTool(
        "mac_node_browser_action",
        {
          action: "navigate",
          url: "https://app.example.com/reports",
        },
        makeCtx("owner", true),
      );
      assert.equal(navFullRes.isError, false);
      const navPayload = JSON.parse(navFullRes.content) as { ok: boolean; url: string };
      assert.equal(navPayload.ok, true);
      assert.equal(navPayload.url, "https://app.example.com/reports");
    } finally {
      await client.close();
      await mac.cleanup();
      await vps.cleanup();
    }
  });
});
