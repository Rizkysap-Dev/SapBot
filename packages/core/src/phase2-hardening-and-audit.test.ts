import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import type { MessagingBridge, WsServerEvent } from "@sapbot/contracts";
import { MessagingBridgeManager, type WhatsAppSessionLike } from "./bridges/messaging-bridge-manager.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { AgentDataDatabase } from "./tools/agent-data-db.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Phase 2A: Core Hardening & Audit Logs", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("migrates legacy server_settings auditLogs in v19, supports pagination/filtering/clear, and prunes >90d and >5000 rows", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-v19-audit-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, "sapbot.db");

    // 1. Seed a DB on v18 and manually revert v19 migration to simulate pre-v19 upgrade state
    const seedDb = new SapBotDatabase(dbPath);
    seedDb.close();

    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec("DROP TABLE IF EXISTS audit_logs;");
    rawDb.exec("DELETE FROM schema_migrations WHERE version >= 19;");
    const legacyLogs = [
      {
        id: "legacy-1",
        timestamp: new Date(Date.now() - 10_000).toISOString(),
        actor: "Owner",
        category: "security",
        action: "Legacy PIN Set",
        detail: "Legacy audit entry 1",
      },
      {
        id: "legacy-2",
        timestamp: new Date(Date.now() - 5_000).toISOString(),
        actor: "Agent-1",
        category: "tool",
        action: "Legacy Tool Run",
        detail: "Legacy audit entry 2",
      },
    ];
    rawDb
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES ('server_settings', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify({ computerName: "Legacy Host", auditLogs: legacyLogs }), new Date().toISOString());
    rawDb.close();

    // 2. Reopen SapBotDatabase -> runs Migration v19 backfill & prunes auditLogs from server_settings JSON
    const db = new SapBotDatabase(dbPath);
    cleanups.push(() => db.close());

    const rawSettingsRow = db.getSetting("server_settings");
    assert.ok(rawSettingsRow);
    const parsedSettingsJson = JSON.parse(rawSettingsRow) as Record<string, unknown>;
    assert.equal("auditLogs" in parsedSettingsJson, false);
    assert.equal(parsedSettingsJson.computerName, "Legacy Host");

    const listedBackfill = db.listAuditLogs();
    assert.equal(listedBackfill.total, 2);
    assert.deepEqual(
      listedBackfill.logs.map((l) => l.id),
      ["legacy-2", "legacy-1"],
    );
    // Safe read-compat shim on getServerSettings().auditLogs
    assert.equal(db.getServerSettings().auditLogs.length, 2);

    // 3. Test appendAuditLog + listAuditLogs pagination & category filter
    db.appendAuditLog({
      actor: "Vault",
      category: "vault",
      action: "Vault Read",
      detail: "Accessed key",
    });
    const securityOnly = db.listAuditLogs({ category: "security" });
    assert.equal(securityOnly.total, 1);
    assert.equal(securityOnly.logs[0]?.id, "legacy-1");

    const page1 = db.listAuditLogs({ limit: 2, offset: 0 });
    const page2 = db.listAuditLogs({ limit: 2, offset: 2 });
    assert.equal(page1.total, 3);
    assert.equal(page1.logs.length, 2);
    assert.equal(page2.logs.length, 1);

    // 4. Test 90-day and 5,000-row pruning inside pruneCompletedTransientRows()
    const direct = new DatabaseSync(dbPath);
    const oldIso = new Date(Date.now() - 95 * 86_400_000).toISOString();
    direct
      .prepare(
        "INSERT INTO audit_logs (id, timestamp, actor, category, action, detail) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run("expired-95d", oldIso, "System", "security", "Expired", "Older than 90d");

    const insertMany = direct.prepare(
      "INSERT INTO audit_logs (id, timestamp, actor, category, action, detail) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const baseMs = Date.now();
    direct.exec("BEGIN IMMEDIATE;");
    for (let i = 0; i < 5_005; i += 1) {
      insertMany.run(
        `bulk-${i}`,
        new Date(baseMs + i).toISOString(),
        "Bulk",
        "tool",
        "Bulk Action",
        `Item ${i}`,
      );
    }
    direct.exec("COMMIT;");
    direct.close();

    const pruned = db.pruneCompletedTransientRows();
    assert.ok(pruned.auditLogsDeleted >= 9);
    const afterPrune = db.listAuditLogs({ limit: 10 });
    assert.equal(afterPrune.total, 5_000);
    // Ensure the 95-day-old row was removed
    assert.equal(
      db.listAuditLogs({ category: "security" }).logs.some((l) => l.id === "expired-95d"),
      false,
    );

    // 5. Test clearAuditLogs
    const clearedCount = db.clearAuditLogs();
    assert.equal(clearedCount, 5_000);
    assert.equal(db.listAuditLogs().total, 0);
  });

  it("serves GET /api/audit-logs and gates DELETE /api/audit-logs behind Admin PIN", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-audit-http-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const adminPin = "778899";
    bridge.setAdminPin(adminPin);
    const baseUrl = `http://127.0.0.1:${info.port}`;

    // Clear the audit log emitted by setAdminPin so baseline count is exact
    db.clearAuditLogs();

    db.appendAuditLog({ actor: "System", category: "security", action: "Boot", detail: "Started" });
    db.appendAuditLog({ actor: "Agent", category: "tool", action: "Exec", detail: "Ran check" });
    db.appendAuditLog({ actor: "Bridge", category: "bridge", action: "Sync", detail: "Synced" });

    const listAllRes = await fetch(`${baseUrl}/api/audit-logs?limit=2&offset=0`, {
      headers: { Authorization: `Bearer ${info.token}` },
    });
    assert.equal(listAllRes.status, 200);
    const listAllJson = (await listAllRes.json()) as { logs: Array<{ category: string }>; total: number };
    assert.equal(listAllJson.total, 3);
    assert.equal(listAllJson.logs.length, 2);

    const listCatRes = await fetch(`${baseUrl}/api/audit-logs?category=bridge`, {
      headers: { Authorization: `Bearer ${info.token}` },
    });
    assert.equal(listCatRes.status, 200);
    const listCatJson = (await listCatRes.json()) as { logs: Array<{ action: string }>; total: number };
    assert.equal(listCatJson.total, 1);
    assert.equal(listCatJson.logs[0]?.action, "Sync");

    // DELETE without Admin PIN -> 403
    const delNoPin = await fetch(`${baseUrl}/api/audit-logs`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${info.token}` },
    });
    assert.equal(delNoPin.status, 403);
    assert.equal(db.listAuditLogs().total, 3);

    // DELETE with Admin PIN -> 200
    const delWithPin = await fetch(`${baseUrl}/api/audit-logs`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${info.token}`,
        "X-SapBot-Admin-Pin": adminPin,
      },
    });
    assert.equal(delWithPin.status, 200);
    const delJson = (await delWithPin.json()) as { cleared: number };
    assert.equal(delJson.cleared >= 3, true);
    assert.equal(db.listAuditLogs().total, 0);
  });

  it("isolates file-backed AgentDataDatabase queries with SIGKILL timeout on runaway CTEs while preserving normal queries", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-agentdb-iso-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const agentDb = new AgentDataDatabase(path.join(dir, "agent-data.db"), {
      queryTimeoutMs: 250,
    });
    cleanups.push(() => agentDb.close());

    agentDb.executeData(
      "agent-1",
      "CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT, qty INTEGER); INSERT INTO items (label, qty) VALUES ('apples', 3), ('oranges', 7);",
    );

    const normal = agentDb.queryData("SELECT label, qty FROM items WHERE qty > ? ORDER BY id ASC", [2]);
    assert.equal(normal.rowCount, 2);
    assert.deepEqual(normal.columns, ["label", "qty"]);
    assert.deepEqual(normal.rows, [
      { label: "apples", qty: 3 },
      { label: "oranges", qty: 7 },
    ]);

    const pragmaInfo = agentDb.queryData('PRAGMA table_info("items")');
    assert.equal(pragmaInfo.rowCount, 3);

    // Runaway recursive CTE must be killed within timeout without freezing the host event loop
    const startedAt = Date.now();
    assert.throws(
      () =>
        agentDb.queryData(
          "WITH RECURSIVE spin(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM spin) SELECT COUNT(*) AS total FROM spin",
        ),
      /timed out/i,
    );
    const elapsedMs = Date.now() - startedAt;
    assert.ok(elapsedMs < 2_500, `Expected runaway query to terminate quickly, took ${elapsedMs}ms`);

    // Normal queries and writes still work after timeout recovery
    const afterTimeout = agentDb.queryData("SELECT label FROM items WHERE label = 'oranges'");
    assert.deepEqual(afterTimeout.rows, [{ label: "oranges" }]);

    // Opportunistic setAuthorizer / validation blocks protected operations on :memory: too
    const memDb = new AgentDataDatabase(":memory:");
    cleanups.push(() => memDb.close());
    memDb.executeData("agent-1", "CREATE TABLE t (x INTEGER); INSERT INTO t (x) VALUES (1);");
    assert.deepEqual(memDb.queryData("SELECT x FROM t").rows, [{ x: 1 }]);
    assert.throws(() => memDb.queryData("PRAGMA writable_schema = ON"), /Disallowed SQLite pragma/i);
    assert.throws(() => memDb.executeData("agent-1", "ATTACH DATABASE ':memory:' AS extra"), /disallowed/i);
  });

  it("recovers open agent_waits on orchestrator startup and closes stale open waits cleanly", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-waits-rec-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const dbPath = path.join(dir, "sapbot.db");
    const db1 = new SapBotDatabase(dbPath);
    const { agent } = db1.createAgent({
      name: "WaitRecoveryAgent",
      role: "Ops",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      workspacePath: path.join(dir, "workspaces", "wait-agent"),
      permissionMode: "workspace-only",
    });
    const freshWait = db1.createAgentWait({
      agentId: agent.id,
      requestText: "Wait for fresh webhook callback",
      note: "fresh",
    });
    const staleWait = db1.createAgentWait({
      agentId: agent.id,
      requestText: "Wait created 10 days ago",
      note: "stale",
    });
    const closedWait = db1.createAgentWait({
      agentId: agent.id,
      requestText: "Already closed wait",
      note: "closed",
    });
    db1.closeAgentWait(closedWait.id, "closed");
    db1.close();

    // Backdate staleWait in SQLite to 10 days ago
    const raw = new DatabaseSync(dbPath);
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString();
    raw.prepare("UPDATE agent_waits SET created_at = ? WHERE id = ?").run(tenDaysAgo, staleWait.id);
    raw.close();

    // Restart SapBotOrchestrator -> emits wait.upserted for open waits
    const db2 = new SapBotDatabase(dbPath);
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db: db2, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db2.close();
    });

    const emitted: WsServerEvent[] = [];
    const unsub = orchestrator.subscribe((ev) => emitted.push(ev));
    cleanups.push(unsub);

    // Flush microtask scheduled in SapBotOrchestrator constructor
    await new Promise((r) => setTimeout(r, 10));

    const startupWaitEvents = emitted.filter(
      (ev): ev is Extract<WsServerEvent, { type: "wait.upserted" }> => ev.type === "wait.upserted",
    );
    const startupIds = new Set(startupWaitEvents.map((e) => e.wait.id));
    assert.equal(startupIds.has(freshWait.id), true);
    assert.equal(startupIds.has(staleWait.id), true);
    assert.equal(startupIds.has(closedWait.id), false);

    // Expire stale waits (>7 days old)
    emitted.length = 0;
    const expired = orchestrator.expireStaleAgentWaits(new Date(), 7 * 86_400_000);
    assert.equal(expired.length, 1);
    assert.equal(expired[0]?.id, staleWait.id);
    assert.equal(expired[0]?.status, "closed");
    assert.equal(
      emitted.some(
        (ev) => ev.type === "wait.upserted" && ev.wait.id === staleWait.id && ev.wait.status === "closed",
      ),
      true,
    );

    const remainingOpen = db2.listOpenAgentWaits();
    assert.deepEqual(
      remainingOpen.map((w) => w.id),
      [freshWait.id],
    );
  });

  it("auto-reconnects WhatsApp bridges with registered auth state on start() and marks interrupted QR as awaiting_qr", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-wa-reconnect-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const authRoot = path.join(dir, "bridges");
    const pairedBridge: MessagingBridge = {
      id: "wa-paired",
      platform: "whatsapp",
      name: "Paired WA",
      targetType: "agent",
      targetId: "agent-1",
      botTokenHasValue: false,
      webhookUrl: null,
      allowedChatId: null,
      inboundMode: "baileys-qr",
      qrDataUrl: null,
      connectedIdentity: null,
      allowedSenders: [],
      mediaEnabled: true,
      enabled: true,
      status: "idle",
      lastError: null,
      lastActivityAt: null,
      createdAt: new Date().toISOString(),
    };
    const interruptedBridge: MessagingBridge = {
      ...pairedBridge,
      id: "wa-interrupted",
      name: "Interrupted WA",
    };

    await mkdir(path.join(authRoot, "whatsapp", pairedBridge.id), { recursive: true });
    await writeFile(
      path.join(authRoot, "whatsapp", pairedBridge.id, "creds.json"),
      JSON.stringify({ registered: true, me: { id: "628111222333@s.whatsapp.net" } }),
      "utf8",
    );

    await mkdir(path.join(authRoot, "whatsapp", interruptedBridge.id), { recursive: true });
    await writeFile(
      path.join(authRoot, "whatsapp", interruptedBridge.id, "creds.json"),
      JSON.stringify({ registered: false }),
      "utf8",
    );

    const statusUpdates: Array<{
      bridgeId: string;
      status: string;
      lastError: string | null;
      connectedIdentity?: string | null;
    }> = [];
    const startedAuthDirs: string[] = [];

    const manager = new MessagingBridgeManager(
      () => [
        { bridge: pairedBridge, botToken: null },
        { bridge: interruptedBridge, botToken: null },
      ],
      async () => null,
      (bridgeId, status, lastError, connectedIdentity) => {
        statusUpdates.push({ bridgeId, status, lastError, connectedIdentity });
      },
      authRoot,
      undefined,
      (authDir, callbacks): WhatsAppSessionLike => {
        startedAuthDirs.push(authDir);
        return {
          start: async () => {
            callbacks.onConnected("628111222333@s.whatsapp.net");
            callbacks.onErrorOrClosed(null, "active");
          },
          stop: async () => {},
          getQrDataUrl: () => null,
          sendTextOrMedia: async () => ({ ok: true, error: null }),
        };
      },
    );
    cleanups.push(() => manager.stop());

    manager.start(60_000);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(startedAuthDirs.length, 1);
    assert.equal(startedAuthDirs[0], path.join(authRoot, "whatsapp", pairedBridge.id));
    assert.equal(
      statusUpdates.some(
        (u) =>
          u.bridgeId === pairedBridge.id &&
          u.status === "active" &&
          u.connectedIdentity === "628111222333@s.whatsapp.net",
      ),
      true,
    );
    assert.equal(
      statusUpdates.some((u) => u.bridgeId === interruptedBridge.id && u.status === "awaiting_qr"),
      true,
    );
  });
});
