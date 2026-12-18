import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import { AgentSchema } from "@sapbot/contracts";
import WebSocket from "ws";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { sliceBoundedUtf16Tail } from "./storage/messaging-store.js";
import { VaultStore } from "./storage/vault-store.js";
import { inspectShellCommand } from "./tools/shell-guardrails.js";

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

describe("Wave 2 Audit Remediation (Core Security & Runtime)", () => {
  it("inspectShellCommand unwraps env/nohup/xargs wrappers, flag paths, and flags unresolved $VAR mutations", () => {
    const wrappedDanger = inspectShellCommand("env FOO=1 rm -rf /");
    assert.equal(wrappedDanger.verdict, "blocked");

    const wrappedPriv = inspectShellCommand("nohup sudo chmod 777 /etc/passwd");
    assert.equal(wrappedPriv.verdict, "dangerous");

    const wrappedDrop = inspectShellCommand("nohup rm -rf /");
    assert.equal(wrappedDrop.verdict, "blocked");

    const wrappedVault = inspectShellCommand("cat --input=/tmp/sapbot/.vault-key");
    assert.equal(wrappedVault.verdict, "blocked");

    const quotedVault = inspectShellCommand(`cat '/tmp/sapbot/".vault-key"'`);
    assert.equal(quotedVault.verdict, "blocked");

    const envMutation = inspectShellCommand("rm -rf $TARGET_DIR/output");
    assert.equal(envMutation.verdict, "dangerous");
  });

  it("VaultStore.decryptSecret enforces hex IV/tag lengths and GCM tag even on empty ciphertext", () => {
    const root = makeTempDir("sapbot-vault-w2-");
    const settings = new Map<string, string>();
    const rawDb = new DatabaseSync(":memory:");
    const vault = new VaultStore(rawDb, {
      dbPath: ":memory:",
      vaultKeyFilePath: path.join(root, ".vault-key"),
      getSetting: (key) => settings.get(key) ?? null,
      setSetting: (key, value) => {
        settings.set(key, value);
      },
      deleteSetting: (key) => {
        settings.delete(key);
      },
    });

    // Bad IV length (not 24 hex chars)
    assert.throws(() => vault.decryptSecret("abcd:00112233445566778899aabbccddeeff:aa"));
    // Bad tag length (not 32 hex chars)
    assert.throws(() => vault.decryptSecret("00112233445566778899aabb:abcd:aa"));
    // Empty ciphertext with forged tag MUST still fail GCM authentication check via decipher.final()
    assert.throws(() => vault.decryptSecret("00112233445566778899aabb:00112233445566778899aabbccddeeff:"));

    // Valid encrypt -> decrypt round-trip (including empty string) still succeeds
    const encEmpty = vault.encryptSecret("");
    assert.equal(vault.decryptSecret(encEmpty), "");

    rawDb.close();
  });

  it("sliceBoundedUtf16Tail avoids splitting surrogate pairs and readMessageWindow slices cleanly", () => {
    const text = "abcdefghij😀";
    // tail(1) lands on low surrogate so skips it -> ""
    assert.equal(sliceBoundedUtf16Tail(text, 1), "");
    // tail(2) includes the full surrogate pair -> "😀"
    assert.equal(sliceBoundedUtf16Tail(text, 2), "😀");

    const mixed = "abc😀def";
    assert.equal(sliceBoundedUtf16Tail(mixed, 4), "def");

    const root = makeTempDir("sapbot-msg-w2-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
      vaultKeyFilePath: path.join(root, ".vault-key"),
    });
    const { agent } = db.createAgent(
      AgentSchema.parse({
        id: "agent-w2-msg",
        name: "Msg Tester",
        role: "Tester",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "ask",
        status: "idle",
        systemPrompt: "",
        workspacePath: root,
        activeThreadId: "thread-init",
        customCommand: "",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    );
    const thread = db.createThread(agent.id, "Window Test");
    const createdIds: string[] = [];
    for (let i = 1; i <= 10; i++) {
      const msg = db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: i % 2 === 1 ? "user" : "assistant",
        status: "completed",
        content: `msg-${i}`,
      });
      createdIds.push(msg.id);
    }

    const latest3 = db.readMessageWindow(thread.id, { limit: 3 });
    assert.deepEqual(
      latest3.map((m) => m.content),
      ["msg-8", "msg-9", "msg-10"],
    );

    const targetMsgId = createdIds[4];
    assert.ok(targetMsgId);
    const aroundMid = db.readMessageWindow(thread.id, {
      aroundMessageId: targetMsgId,
      before: 1,
      after: 1,
    });
    assert.deepEqual(
      aroundMid.map((m) => m.content),
      ["msg-4", "msg-5", "msg-6"],
    );

    db.close();
  });

  it("hasDeliveredOutboundByDeliveryKey matches exact deliveryKey via SQL json_extract", () => {
    const root = makeTempDir("sapbot-outbox-w2-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
      vaultKeyFilePath: path.join(root, ".vault-key"),
    });

    const record = db.enqueueOutboundDelivery({
      targetType: "channel",
      targetId: "telegram:12345",
      payload: { text: "hello", deliveryKey: "key-alpha-1" },
    });
    assert.equal(db.hasDeliveredOutboundByDeliveryKey("key-alpha-1"), false);
    assert.equal(db.findOutboundByKey("key-alpha-1")?.status, "pending");
    assert.equal(db.hasDeliveredOutboundByDeliveryKey("key-alpha"), false);

    db.markOutboundDeliverySucceeded(record.id);
    assert.equal(db.hasDeliveredOutboundByDeliveryKey("key-alpha-1"), true);
    db.close();
  });

  it("HTTP routes enforce whitespace backup passphrase 400, agent Admin PIN escalation guards, and WS /ws/remote-desktop sessionId", async () => {
    const root = makeTempDir("sapbot-http-w2-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
      vaultKeyFilePath: path.join(root, ".vault-key"),
    });
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      routinePollMs: 0,
      mode: "vps",
      version: "0.2.0-w2-test",
    });
    const bridge = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
    });
    const info = await bridge.start();
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      bridge.setAdminPin("1234");
      orchestrator.updateServerSettings({
        remoteDesktopEnabled: true,
        remoteControlRequireApproval: false,
      });
      const agent = orchestrator.createAgent({
        name: "W2 Agent",
        role: "Dev",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "ask",
        systemPrompt: "",
      });
      db.updateAgent({ ...agent, allowAutomation: false });

      // 1. Whitespace-only passphrase header on /api/backup/full must return 400
      const backupRes = await fetch(`${baseUrl}/api/backup/full`, {
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": "1234",
          "X-SapBot-Backup-Passphrase": "        ",
        },
      });
      assert.equal(backupRes.status, 400);

      // 2. PATCH /api/agents/:id toggling browserProfile/allowAutomation/maxTurnsPerHour requires Admin PIN
      const patchNoPin = await fetch(`${baseUrl}/api/agents/${agent.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${info.token}`,
        },
        body: JSON.stringify({ allowAutomation: true }),
      });
      assert.equal(patchNoPin.status, 403);

      const patchBrowserNoPin = await fetch(`${baseUrl}/api/agents/${agent.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${info.token}`,
        },
        body: JSON.stringify({ browserProfile: "work-isolated" }),
      });
      assert.equal(patchBrowserNoPin.status, 403);

      // 3. POST /api/agents/:id/duplicate of an agent with systemPromptLocked/mandatePolicy requires Admin PIN
      db.updateAgent({ ...agent, systemPromptLocked: true });
      const dupNoPin = await fetch(`${baseUrl}/api/agents/${agent.id}/duplicate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${info.token}`,
        },
        body: JSON.stringify({ name: "Clone Esc" }),
      });
      assert.equal(dupNoPin.status, 403);

      // 4. /ws/remote-desktop when remoteControlRequireApproval=true without sessionId closes 4003
      orchestrator.updateServerSettings({
        remoteDesktopEnabled: true,
        remoteControlRequireApproval: true,
      });
      const closeCode = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws/remote-desktop`, {
          headers: { Authorization: `Bearer ${info.token}` },
        });
        ws.on("open", () => {
          ws.send(JSON.stringify({ type: "auth", token: info.token, adminPin: "1234" }));
        });
        ws.once("close", (code) => resolve(code));
        ws.once("error", reject);
      });
      assert.equal(closeCode, 4003);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      orchestrator.dispose();
      db.close();
      db.close();
    }
  });
});
