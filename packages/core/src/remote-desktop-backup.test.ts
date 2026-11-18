import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { createRemoteBridgeDesktopApi } from "../../../apps/desktop/src/shared/remote-bridge-desktop-api.js";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";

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
  const root = makeTempDir(`sapbot-rd-backup-${mode}-`);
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
    version: "0.2.0-rd-test",
  });
  const bridge = new HostBridgeServer({
    orchestrator,
    host: "127.0.0.1",
    port: 0,
    mode,
    version: "0.2.0-rd-test",
    ...(mode === "vps" ? { publicUrl: "https://vps.sapbot.example.com", trustProxy: true } : {}),
  });
  const info = await bridge.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;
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
    cleanup: async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    },
  };
}

describe("Remote Desktop Bridge Parity & 1-Click Full Portable Backup Pull (VPS → Mac)", () => {
  it("supports full SapBotDesktopApi parity over createRemoteBridgeDesktopApi with sapbot_dev_* device token", async () => {
    const vps = await createInstance("vps");
    try {
      // 1. Setup owner account on VPS via /api/auth/setup
      const setupRes = await fetch(`${vps.baseUrl}/api/auth/setup`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${vps.info.token}`,
        },
        body: JSON.stringify({
          username: "owner",
          password: "SuperSecretVpsPassword1!",
          deviceName: "Demo MacBook Pro",
          platform: "macos",
        }),
      });
      assert.equal(setupRes.status, 201);
      const setupJson = (await setupRes.json()) as {
        token: string;
        user: { username: string };
        device: { id: string; status: string };
      };
      assert.ok(setupJson.token.startsWith("sapbot_dev_"));
      const deviceToken = setupJson.token;
      let currentAdminPin = "";

      // 2. Create remote desktop API adapter backed by fetch against VPS HostBridgeServer
      const remoteApi = createRemoteBridgeDesktopApi({
        request: async <T>(method: string, routePath: string, body?: unknown): Promise<T> => {
          const headers: Record<string, string> = {
            Authorization: `Bearer ${deviceToken}`,
          };
          if (currentAdminPin) {
            headers["X-SapBot-Admin-Pin"] = currentAdminPin;
          }
          if (body !== undefined) {
            headers["Content-Type"] = "application/json";
          }
          const res = await fetch(`${vps.baseUrl}${routePath}`, {
            method,
            headers,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });
          if (!res.ok) {
            const text = await res.text();
            throw new Error(`HTTP ${res.status}: ${text}`);
          }
          return (await res.json()) as T;
        },
        getAppInfo: async () => ({
          name: "SapBot Local",
          version: "0.2.0",
          platform: "darwin",
          workspaceRoot: "/Users/local/SapBot",
          dbPath: "/Users/local/sapbot.db",
        }),
        getConnectionState: async () => ({
          activeServerId: "vps-1",
          activeProfile: {
            id: "vps-1",
            name: "Hostinger Production VPS",
            url: vps.baseUrl,
            fallbackUrls: [],
            routeMode: "auto",
            hasAdminPin: Boolean(currentAdminPin),
            lastConnectedAt: new Date().toISOString(),
          },
          status: "connected",
          activeUrl: vps.baseUrl,
          lastError: null,
          descriptor: vps.orchestrator.getEnvironmentDescriptor(),
        }),
        uploadLocalAttachments: async () => [],
        exportBundleFile: async () => ({ ok: true, filePath: "/tmp/bundle.json" }),
        importBundleFile: async () => null,
        onStreamEvent: () => () => {},
      });

      // 3. Verify app/bridge info, Admin PIN setup, & agents/threads/messages parity
      const appInfo = await remoteApi.getAppInfo();
      assert.equal(appInfo.name, "Hostinger Production VPS");
      assert.equal(appInfo.platform, process.platform);

      // Initial Admin PIN setup from device token without ownerPassword must be rejected with 403
      await assert.rejects(() => remoteApi.setBridgeAdminPin("4321"), /403/);

      // Configure Remote Admin PIN on VPS via remoteApi with verified owner password
      const bridgeWithPin = await remoteApi.setBridgeAdminPin("4321", "SuperSecretVpsPassword1!");
      assert.equal(bridgeWithPin.adminPinConfigured, true);
      currentAdminPin = "4321";

      const createdAgent = await remoteApi.createAgent({
        name: "VPS Research Bot",
        role: "24/7 Cloud Analyst",
        accent: "emerald",
        providerId: "claude",
        model: "claude-sonnet-4-6",
        permissionMode: "workspace-only",
        systemPrompt: "Analyze cloud metrics.",
      });
      assert.equal(createdAgent.name, "VPS Research Bot");

      const agents = await remoteApi.listAgents();
      assert.ok(agents.some((a) => a.id === createdAgent.id));

      const thread = await remoteApi.createThread(createdAgent.id, "Daily Report Thread");
      assert.equal(thread.title, "Daily Report Thread");

      const renamed = await remoteApi.renameThread(thread.id, "Renamed Cloud Thread");
      assert.equal(renamed.title, "Renamed Cloud Thread");

      const pinnedThread = await remoteApi.setThreadPinned(thread.id, true);
      assert.equal(pinnedThread.isPinned, true);

      // Stage attachment remotely
      const staged = await remoteApi.stageTempAttachment("notes.txt", "Hello from Mac to VPS!", true);
      assert.ok(staged.name.endsWith("notes.txt"));
      assert.ok(staged.sizeBytes > 0);

      // Workspace files & memories
      const files = await remoteApi.listFiles(createdAgent.id);
      assert.ok(Array.isArray(files));

      const mem = await remoteApi.createMemory({
        agentId: createdAgent.id,
        content: "VPS server runs in Singapore region",
        tags: ["infra", "vps"],
      });
      assert.equal(mem.content, "VPS server runs in Singapore region");
      const memHits = await remoteApi.searchMemoriesFts(createdAgent.id, "Singapore");
      assert.ok(memHits.length >= 1);

      // Vault & Shared KV
      const vaultItem = await remoteApi.createVaultItem({
        label: "Production DB Password",
        itemType: "login",
        username: "postgres",
        secret: "pg-super-secret-999",
        domain: "db.internal",
        notes: "Primary cluster",
        allowedAgentIds: [],
      });
      assert.equal(vaultItem.label, "Production DB Password");
      const listedVault = await remoteApi.listVaultItems();
      assert.ok(listedVault.some((v) => v.id === vaultItem.id));

      const kvItem = await remoteApi.setSharedKv({
        namespace: "ops",
        key: "deploy_status",
        value: "green",
      });
      assert.equal(kvItem.value, "green");

      // Channels & Workflows
      const channel = await remoteApi.createChannel({
        name: "vps-alerts",
        topic: "24/7 alerts channel",
        memberAgentIds: [createdAgent.id],
      });
      assert.equal(channel.name, "vps-alerts");

      const wf = await remoteApi.createWorkflow({
        name: "Nightly Audit",
        description: "Audit logs",
        steps: [
          {
            id: "step-1",
            name: "Collect",
            agentId: createdAgent.id,
            promptTemplate: "Summarize {{input}}",
          },
        ],
      });
      assert.equal(wf.name, "Nightly Audit");

      const updatedServerSettings = await remoteApi.updateServerSettings({
        computerName: "SapBot-SG-VPS",
      });
      assert.equal(updatedServerSettings.computerName, "SapBot-SG-VPS");

      const bridgeClearedPin = await remoteApi.clearBridgeAdminPin();
      assert.equal(bridgeClearedPin.adminPinConfigured, false);
    } finally {
      await vps.cleanup();
    }
  });

  it("exports full portable backup zip from VPS (/api/backup/full) and hot-restores into Local Mac orchestrator with vault decryption & workspace reconciliation", async () => {
    const vps = await createInstance("vps");
    const mac = await createInstance("local");
    try {
      // 1. Seed rich data on the VPS instance:
      //    - Custom agent + workspace file
      //    - Thread + message
      //    - Encrypted vault item (encrypted with VPS .vault-key)
      //    - Server settings
      const vpsAgent = await vps.orchestrator.createAgent({
        name: "VPS 24/7 Quant Agent",
        role: "Automated Trading & Research",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "workspace-only",
        systemPrompt: "Monitor markets 24/7 on Linux VPS.",
      });

      // Write a custom artifact inside the VPS agent's workspace
      const reportFilePath = path.join(vpsAgent.workspacePath, "reports", "weekly-alpha.md");
      vps.workspaceManager.ensureAgentWorkspace("VPS 24/7 Quant Agent", vpsAgent.workspacePath);
      const reportsDir = path.dirname(reportFilePath);
      rmSync(reportsDir, { recursive: true, force: true });
      const { mkdirSync } = await import("node:fs");
      mkdirSync(reportsDir, { recursive: true });
      writeFileSync(reportFilePath, "# Weekly Alpha\n\nNet return: +14.2%\n", "utf8");

      const vpsThread = vps.orchestrator.createThread(vpsAgent.id, "Market Log #1");
      vps.db.createMessage({
        threadId: vpsThread.id,
        agentId: vpsAgent.id,
        role: "assistant",
        status: "completed",
        content: "Executed rebalance on VPS at 02:00 UTC.",
      });

      const vpsVault = vps.orchestrator.createVaultItem({
        label: "Binance Futures Key",
        itemType: "api-key",
        username: "quant-bot",
        secret: "bnb_live_secret_key_884422",
        domain: "binance.com",
        notes: "24/7 VPS trading key",
        allowedAgentIds: [],
      });

      vps.orchestrator.updateServerSettings({
        computerName: "Cloud-VPS-Node",
      });

      // 2. Also create a pre-existing agent on Local Mac so we can verify `.pre-pull-*.bak` safety backup
      await mac.orchestrator.createAgent({
        name: "Old Local Mac Agent",
        role: "Local Only",
        accent: "cyan",
        providerId: "claude",
        model: "claude-sonnet-4-6",
        permissionMode: "workspace-only",
        systemPrompt: "Local Mac helper.",
      });

      // 3. /api/backup/full without Admin PIN must return 403, then succeed with X-SapBot-Admin-Pin
      const unauthBackupRes = await fetch(`${vps.baseUrl}/api/backup/full`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${vps.info.token}`,
        },
      });
      assert.equal(unauthBackupRes.status, 403);

      vps.bridge.setAdminPin("9988");
      const backupRes = await fetch(`${vps.baseUrl}/api/backup/full`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${vps.info.token}`,
          "X-SapBot-Admin-Pin": "9988",
        },
      });
      assert.equal(backupRes.status, 200);
      assert.equal(backupRes.headers.get("content-type"), "application/zip");
      const zipArrayBuf = await backupRes.arrayBuffer();
      const zipBuffer = Buffer.from(zipArrayBuf);
      assert.ok(zipBuffer.byteLength > 1024);

      // 4. Hot-restore the VPS backup zip directly into the running Local Mac orchestrator
      const pullResult = mac.orchestrator.restoreFullPortableBackupZip(zipBuffer);
      assert.equal(pullResult.ok, true);
      assert.equal(pullResult.environmentId, vps.info.environmentId);
      assert.equal(pullResult.agentsCount, 1); // VPS 24/7 Quant Agent replaces Old Local Mac Agent
      assert.ok(pullResult.threadsCount >= 1);
      assert.ok(pullResult.vaultItemsCount >= 1);
      assert.ok(pullResult.workspaceFilesCount >= 1);
      assert.ok(pullResult.previousBackupPath);
      assert.ok(existsSync(pullResult.previousBackupPath));

      //Verify .pre-pull-*.bak exists in mac.root
      const rootEntries = readdirSync(mac.root);
      assert.ok(rootEntries.some((name) => name.includes(".pre-pull-") && name.endsWith(".bak")));

      // 5. Verify Local Mac orchestrator now serves the VPS agents, threads, messages, and settings
      const macAgents = mac.orchestrator.listAgents();
      const restoredQuant = macAgents.find((a) => a.name === "VPS 24/7 Quant Agent");
      assert.ok(restoredQuant, "Expected VPS 24/7 Quant Agent to exist on Local Mac after pull");

      // Verify workspace path was reconciled to Local Mac's workspaceRoot!
      const { realpathSync } = await import("node:fs");
      assert.ok(
        realpathSync(restoredQuant.workspacePath).startsWith(realpathSync(mac.workspaceRoot)),
        `Expected workspacePath (${restoredQuant.workspacePath}) to start with Mac workspaceRoot (${mac.workspaceRoot})`,
      );

      // Verify workspace file content was restored on Local Mac disk
      const restoredReportPath = path.join(restoredQuant.workspacePath, "reports", "weekly-alpha.md");
      assert.ok(existsSync(restoredReportPath), "Expected reports/weekly-alpha.md to be restored on Mac");
      assert.equal(readFileSync(restoredReportPath, "utf8"), "# Weekly Alpha\n\nNet return: +14.2%\n");

      // Verify threads & messages
      const macThreads = mac.orchestrator.listThreads(restoredQuant.id);
      const restoredThread = macThreads.find((t) => t.title === "Market Log #1");
      assert.ok(restoredThread);
      const macMessages = mac.orchestrator.listMessages(restoredThread.id);
      assert.ok(macMessages.some((m) => m.content.includes("Executed rebalance on VPS at 02:00 UTC.")));

      // Verify encrypted vault item from VPS decrypts cleanly on Local Mac using the transferred .vault-key!
      const macVaultItems = mac.orchestrator.listVaultItems();
      const restoredVault = macVaultItems.find((v) => v.id === vpsVault.id);
      assert.ok(restoredVault);
      assert.equal(restoredVault.label, "Binance Futures Key");
      const decryptedVault = mac.db.getVaultSecret(vpsVault.id);
      assert.ok(decryptedVault);
      assert.equal(decryptedVault.secret, "bnb_live_secret_key_884422");
    } finally {
      await vps.cleanup();
      await mac.cleanup();
    }
  });
});
