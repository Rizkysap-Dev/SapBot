import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { EnvironmentDescriptorSchema } from "@sapbot/contracts";
import {
  ComputerUseController,
  HostBridgeServer,
  SapBotDatabase,
  SapBotOrchestrator,
  type VaultKeyProtector,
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

describe("VPS Portability, Descriptor & Linux Fallbacks", () => {
  it("normalizes and re-homes foreign OS workspace & attachment paths safely", () => {
    const root = makeTempDir("sapbot-ws-portable-");
    const targetWorkspaceBase = path.join(root, "SapBot");
    const wm = new WorkspaceManager(targetWorkspaceBase);

    assert.equal(
      wm.toPortableRelativePath("/Users/demo/SapBot/Agents/writer-1234abcd"),
      "Agents/writer-1234abcd",
    );
    assert.equal(wm.toPortableRelativePath("/data/sapbot/SapBot/Shared/Docs/spec.md"), "Shared/Docs/spec.md");
    assert.equal(wm.toPortableRelativePath("/Users/demo/SapBot/Agents/../../etc/passwd"), null);

    const relocated = wm.resolvePortableWorkspacePath(
      "/Users/demo/SapBot/Agents/writer-1234abcd",
      null,
      true,
    );
    assert.equal(relocated.relocated, true);
    assert.equal(relocated.relPath, "Agents/writer-1234abcd");
    assert.equal(relocated.resolvedPath, wm.resolveSafePath(wm.baseRoot, "Agents/writer-1234abcd"));

    const targetTmpAtt = path.join(wm.sharedRoot, ".tmp-attachments", "shot.png");
    mkdirSync(path.dirname(targetTmpAtt), { recursive: true });
    writeFileSync(targetTmpAtt, "png", "utf8");

    const relocatedAtt = wm.resolvePortableAttachmentPath(
      "/Users/demo/SapBot/Shared/.tmp-attachments/shot.png",
    );
    assert.equal(relocatedAtt, wm.resolveSafePath(wm.baseRoot, "Shared/.tmp-attachments/shot.png"));

    // Non-portable external path is untouched
    assert.equal(wm.resolvePortableAttachmentPath("/etc/hosts"), "/etc/hosts");
  });

  it("persists environmentId, reconciles cross-OS agent/attachment paths, and exports portable backups", () => {
    const macDir = makeTempDir("sapbot-mac-");
    const vpsDir = makeTempDir("sapbot-vps-");

    const mockProtector: VaultKeyProtector = {
      isAvailable: () => true,
      protect: (buf) => `sealed:${buf.toString("hex")}`,
      unprotect: (sealed) => Buffer.from(sealed.replace(/^sealed:/, ""), "hex"),
    };

    const macDbPath = path.join(macDir, "sapbot.db");
    const macDb = new SapBotDatabase(macDbPath, { vaultKeyProtector: mockProtector });

    const envId1 = macDb.getOrCreateEnvironmentId();
    const envId2 = macDb.getOrCreateEnvironmentId();
    assert.equal(envId1, envId2);

    const secretItem = macDb.createVaultItem({
      label: "GitHub Token",
      itemType: "api-key",
      username: "owner",
      domain: "github.com",
      notes: "",
      secret: "ghp_super_secret_token_123",
    });

    const { agent, defaultThread } = macDb.createAgent({
      name: "Researcher",
      role: "Analyst",
      accent: "sky",
      model: "claude-sonnet-4-5",
      systemPrompt: "",
      workspacePath: "/Users/foreign-mac/SapBot/Agents/researcher-11223344",
      workspaceRelPath: "Agents/researcher-11223344",
      permissionMode: "workspace-only",
    });

    macDb.createMessage({
      threadId: defaultThread.id,
      agentId: agent.id,
      role: "user",
      status: "completed",
      content: "Check attached file",
      attachments: [
        {
          id: "att-1",
          name: "notes.txt",
          path: "/Users/foreign-mac/SapBot/Agents/researcher-11223344/notes.txt",
          mimeType: "text/plain",
          sizeBytes: 12,
        },
      ],
    });

    const ch = macDb.createChannel({ name: "ops", topic: "Ops", memberAgentIds: [agent.id] });
    macDb.createChannelMessage({
      channelId: ch.id,
      senderType: "user",
      senderId: "owner",
      senderName: "Owner",
      content: "See file",
      attachments: [
        {
          id: "att-2",
          name: "doc.md",
          path: "/Users/foreign-mac/SapBot/Shared/doc.md",
          mimeType: "text/markdown",
          sizeBytes: 20,
        },
      ],
    });

    const exportedDbPath = path.join(vpsDir, "sapbot.db");
    const exported = macDb.exportPortableBackup(exportedDbPath);
    macDb.close();

    // Create expected target attachment files inside VPS workspace
    const vpsWorkspace = new WorkspaceManager(path.join(vpsDir, "SapBot"));
    const targetNote = path.join(vpsWorkspace.agentsRoot, "researcher-11223344", "notes.txt");
    mkdirSync(path.dirname(targetNote), { recursive: true });
    writeFileSync(targetNote, "hello notes", "utf8");
    const targetSharedDoc = path.join(vpsWorkspace.sharedRoot, "doc.md");
    writeFileSync(targetSharedDoc, "# Doc", "utf8");

    // Open exported DB WITHOUT safeStorage / OS keychain protector (simulating Linux Docker)
    const vpsDb = new SapBotDatabase(exported.dbPath, { vaultKeyFilePath: exported.keyFilePath });
    try {
      assert.equal(vpsDb.getOrCreateEnvironmentId(), envId1);
      assert.equal(vpsDb.getVaultSecret(secretItem.id)?.secret, "ghp_super_secret_token_123");

      const summary = vpsDb.reconcilePortablePaths(vpsWorkspace);
      assert.equal(summary.relocatedAgents, 1);
      assert.equal(summary.relocatedAttachments, 2);

      const relocatedAgent = vpsDb.getAgent(agent.id);
      assert.equal(
        relocatedAgent?.workspacePath,
        vpsWorkspace.resolveSafePath(vpsWorkspace.baseRoot, "Agents/researcher-11223344"),
      );

      const msgs = vpsDb.listMessages(defaultThread.id);
      assert.equal(
        msgs[0]?.attachments[0]?.path,
        vpsWorkspace.resolveSafePath(vpsWorkspace.baseRoot, "Agents/researcher-11223344/notes.txt"),
      );

      const chMsgs = vpsDb.listChannelMessages(ch.id);
      assert.equal(
        chMsgs[0]?.attachments[0]?.path,
        vpsWorkspace.resolveSafePath(vpsWorkspace.baseRoot, "Shared/doc.md"),
      );
    } finally {
      vpsDb.close();
    }
  });

  it("provides graceful non-macOS fallbacks in ComputerUseController", async () => {
    // 1. Unsupported platform (e.g. Windows) returns explicit platform_unsupported readiness without spawning host binaries
    const winCua = new ComputerUseController(true, "win32");
    const winStatus = await winCua.execute({ action: "status" });
    assert.equal(winStatus.ok, true);
    assert.equal(winStatus.reason, "platform_unsupported");
    const winStatusData = JSON.parse(winStatus.data ?? "{}") as {
      enabled: boolean;
      ready: boolean;
      reason: string;
    };
    assert.equal(winStatusData.enabled, true);
    assert.equal(winStatusData.ready, false);
    assert.equal(winStatusData.reason, "platform_unsupported");

    const winApps = await winCua.execute({ action: "list_apps" });
    assert.equal(winApps.ok, true);
    assert.equal(winApps.data, "[]");

    const winClick = await winCua.execute({ action: "click", x: 10, y: 20 });
    assert.equal(winClick.ok, false);
    assert.equal(winClick.reason, "platform_unsupported");

    // 2. Linux with missing driver (mocked ENOENT — never touches live DISPLAY or user desktop)
    const missingDriverRunner = async (file: string) => {
      const err = new Error(`spawn ${file} ENOENT`) as NodeJS.ErrnoException;
      err.code = "ENOENT";
      throw err;
    };
    const missingCua = new ComputerUseController(true, "linux", missingDriverRunner, undefined, undefined, {
      linuxDisplay: ":9928",
    });

    const status = await missingCua.execute({ action: "status" });
    assert.equal(status.ok, true);
    assert.ok(status.summary.includes("linux"));
    assert.equal(status.reason, "driver_missing");
    const statusData = JSON.parse(status.data ?? "{}") as {
      enabled: boolean;
      ready: boolean;
      reason: string;
      driverAvailable: boolean;
    };
    assert.equal(statusData.enabled, true);
    assert.equal(statusData.ready, false);
    assert.equal(statusData.reason, "driver_missing");
    assert.equal(statusData.driverAvailable, false);

    const apps = await missingCua.execute({ action: "list_apps" });
    assert.equal(apps.ok, false);
    assert.equal(apps.reason, "driver_missing");

    const shot = await missingCua.execute({ action: "screenshot" });
    assert.equal(shot.ok, false);
    assert.equal(shot.reason, "driver_missing");

    const click = await missingCua.execute({ action: "click", x: 10, y: 20 });
    assert.equal(click.ok, false);
    assert.equal(click.reason, "driver_missing");

    // 3. Linux with driver installed but DISPLAY unavailable (mocked Can't open display)
    const noDisplayRunner = async (file: string) => {
      const err = new Error(`Command failed: ${file}`) as Error & { stderr?: string };
      err.stderr = "Error: Can't open display: :9928\nFailed creating new xdo instance";
      throw err;
    };
    const noDisplayCua = new ComputerUseController(true, "linux", noDisplayRunner, undefined, undefined, {
      linuxDisplay: ":9928",
    });

    const noDispStatus = await noDisplayCua.execute({ action: "status" });
    assert.equal(noDispStatus.ok, true);
    assert.equal(noDispStatus.reason, "display_unavailable");
    const noDispData = JSON.parse(noDispStatus.data ?? "{}") as {
      enabled: boolean;
      ready: boolean;
      reason: string;
      driverAvailable: boolean;
      displayAvailable: boolean;
    };
    assert.equal(noDispData.enabled, true);
    assert.equal(noDispData.ready, false);
    assert.equal(noDispData.driverAvailable, true);
    assert.equal(noDispData.displayAvailable, false);

    const noDispApps = await noDisplayCua.execute({ action: "list_apps" });
    assert.equal(noDispApps.ok, false);
    assert.equal(noDispApps.reason, "display_unavailable");

    const noDispClick = await noDisplayCua.execute({ action: "click", x: 10, y: 20 });
    assert.equal(noDispClick.ok, false);
    assert.equal(noDispClick.reason, "display_unavailable");
  });

  it("exposes /api/descriptor, publicUrl info, and proxy-safe route checks in HostBridgeServer", async () => {
    const root = makeTempDir("sapbot-bridge-vps-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
      vaultKeyFilePath: path.join(root, ".vault-key"),
    });
    const workspaceManager = new WorkspaceManager(path.join(root, "SapBot"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      routinePollMs: 0,
      mode: "vps",
      version: "0.1.0-test",
    });
    orchestrator.updateServerSettings({ computerName: "Hostinger VPS" });

    const bridge = new HostBridgeServer({
      orchestrator,
      host: "127.0.0.1",
      port: 0,
      publicUrl: "https://bot.example.com/",
      mode: "vps",
      version: "0.1.0-test",
      trustProxy: true,
    });

    try {
      const info = await bridge.start();
      assert.equal(info.publicUrl, "https://bot.example.com");
      assert.equal(info.lanUrls[0], "https://bot.example.com");
      const expectedEnvId = db.getOrCreateEnvironmentId();
      assert.equal(info.environmentId, expectedEnvId);
      assert.ok(info.pairingUrl.includes(encodeURIComponent("https://bot.example.com")));

      const baseUrl = `http://127.0.0.1:${info.port}`;
      const descRes = await fetch(`${baseUrl}/api/descriptor`);
      assert.equal(descRes.status, 200);
      const descriptor = EnvironmentDescriptorSchema.parse(await descRes.json());
      assert.deepEqual(descriptor, {
        environmentId: expectedEnvId,
        name: "Hostinger VPS",
        mode: "vps",
        platform: process.platform,
        version: "0.1.0-test",
        paused: false,
        authConfigured: false,
      });

      // Proxied public IP via X-Forwarded-For should still be allowed when publicUrl is configured
      // and authenticated with Bearer token.
      const agentsRes = await fetch(`${baseUrl}/api/agents`, {
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-Forwarded-For": "203.0.113.42",
        },
      });
      assert.equal(agentsRes.status, 200);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });
});
