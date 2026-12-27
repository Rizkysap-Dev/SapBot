import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { createZipArchive, exportFullPortableBackupZip } from "./services/instance-transfer.js";
import { cleanupStaleRestoreDrillDirs, runIsolatedRestoreDrill } from "./services/restore-drill-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("One-click Isolated Restore Drill", () => {
  it("checks both portable formats against the staged vault and handles legacy snapshots", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "drill-pairing-"));
    const db = new SapBotDatabase(path.join(dir, "live.db"));
    const other = new SapBotDatabase(path.join(dir, "other.db"));
    try {
      const wrong = other.exportPortableBackup(path.join(dir, "other-copy.db"));
      const backupDbPath = path.join(dir, "test.db");
      const read = (keyFilePath: string) =>
        runIsolatedRestoreDrill({ backupDbPath, keyFilePath, tempBaseDir: dir });
      const removeMarker = () => {
        const copy = new DatabaseSync(backupDbPath);
        try {
          copy.exec("DELETE FROM settings WHERE key = 'backup_vault_check_v1'");
        } finally {
          copy.close();
        }
      };
      const empty = db.exportPortableBackup(backupDbPath);
      assert.equal(read(wrong.keyFilePath).vaultKeyStatus, "mismatch");
      removeMarker();
      assert.equal(read(empty.keyFilePath).vaultKeyStatus, "unverified");
      assert.equal(read(empty.keyFilePath).ok, false);
      db.createVaultItem({
        label: "Example",
        username: "demo",
        secret: "sample-value",
        domain: "example.invalid",
        notes: "",
      });
      const current = db.exportPortableBackup(backupDbPath);
      for (const legacy of [false, true]) {
        if (legacy) removeMarker();
        assert.equal(read(current.keyFilePath).ok, true);
        const zipBuffer = createZipArchive([
          { name: "sapbot.db", data: readFileSync(backupDbPath) },
          { name: "sapbot.db.vault-key", data: readFileSync(wrong.keyFilePath) },
        ]);
        for (const report of [
          read(wrong.keyFilePath),
          runIsolatedRestoreDrill({ zipBuffer, tempBaseDir: dir }),
        ]) {
          assert.equal(report.sqliteIntegrityOk, true);
          assert.equal(report.ok, false);
          assert.equal(report.vaultKeyStatus, "mismatch");
          assert.equal(report.tempDirCleaned, true);
          assert.ok(!JSON.stringify(report).includes("sample-value"));
        }
      }
    } finally {
      db.close();
      other.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports CLI .db + .vault-key and portable .zip backups, treats cross-OS missing workspaces as warnings, replays WAL, and cleans temp dirs", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-drill-test-"));
    const tempBase = path.join(dir, "drill-tmp");
    mkdirSync(tempBase, { recursive: true });
    const dbPath = path.join(dir, "live.db");
    const db = new SapBotDatabase(dbPath);
    const wm = new WorkspaceManager(path.join(dir, "workspaces"));

    try {
      const wsPath = path.join(dir, "workspaces", "agent-a");
      mkdirSync(wsPath, { recursive: true });
      writeFileSync(path.join(wsPath, "README.md"), "# Agent Workspace\n", "utf8");
      const { agent, defaultThread } = db.createAgent({
        name: "DrillAgent",
        role: "Ops",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Ops",
        permissionMode: "ask",
        workspacePath: wsPath,
      });
      const message = db.createMessage({
        agentId: agent.id,
        threadId: defaultThread.id,
        role: "user",
        content: "Latest message before snapshot",
        status: "completed",
      });

      const backupPath = path.join(dir, "backup.db");
      const exported = db.exportPortableBackup(backupPath, { passphrase: "correct-passphrase-123" });

      // 1. Clean CLI .db backup with correct passphrase passes completely
      const cleanReport = runIsolatedRestoreDrill({
        backupDbPath: exported.dbPath,
        keyFilePath: exported.keyFilePath,
        passphrase: "correct-passphrase-123",
        workspaceRoot: wm.baseRoot,
        tempBaseDir: tempBase,
      });
      assert.equal(cleanReport.ok, true);
      assert.equal(cleanReport.sourceKind, "db");
      assert.equal(cleanReport.sqliteIntegrityOk, true);
      assert.equal(cleanReport.vaultKeyStatus, "valid");
      assert.equal(cleanReport.matchedWorkspaces, 1);
      assert.equal(cleanReport.latestRecordTimestamp, message.createdAt);
      assert.equal(cleanReport.tempDirCleaned, true);
      assert.equal(readdirSync(tempBase).length, 0);

      // 2. Portable .zip backup (plaintext & passphrase-encrypted) passes cleanly
      const plainZip = exportFullPortableBackupZip({
        db,
        workspaceManager: wm,
        environmentId: "env-drill",
        name: "DrillHost",
        mode: "local",
        version: "0.9.2",
      });
      const plainZipReport = runIsolatedRestoreDrill({
        zipBuffer: plainZip,
        workspaceRoot: wm.baseRoot,
        tempBaseDir: tempBase,
      });
      assert.equal(plainZipReport.ok, true);
      assert.equal(plainZipReport.sourceKind, "zip");
      assert.equal(plainZipReport.encrypted, false);
      assert.ok(plainZipReport.workspaceFilesCount >= 1);
      assert.equal(plainZipReport.tempDirCleaned, true);

      const encZip = exportFullPortableBackupZip({
        db,
        workspaceManager: wm,
        environmentId: "env-drill",
        name: "DrillHost",
        mode: "local",
        version: "0.9.2",
        passphrase: "zip-secret-passphrase",
      });
      const encZipPath = path.join(dir, "encrypted-portable.zip");
      writeFileSync(encZipPath, encZip);

      const encZipOk = runIsolatedRestoreDrill({
        backupDbPath: encZipPath,
        passphrase: "zip-secret-passphrase",
        workspaceRoot: wm.baseRoot,
        tempBaseDir: tempBase,
      });
      assert.equal(encZipOk.ok, true);
      assert.equal(encZipOk.sourceKind, "zip");
      assert.equal(encZipOk.encrypted, true);
      assert.equal(encZipOk.vaultKeyStatus, "valid");

      const encZipWrongPass = runIsolatedRestoreDrill({
        backupZipPath: encZipPath,
        passphrase: "wrong-zip-passphrase",
        tempBaseDir: tempBase,
      });
      assert.equal(encZipWrongPass.ok, false);
      assert.equal(encZipWrongPass.vaultKeyStatus, "wrong-passphrase");

      // 3. Wrong passphrase on CLI .vault-key is flagged clearly
      const wrongPass = runIsolatedRestoreDrill({
        backupDbPath: exported.dbPath,
        keyFilePath: exported.keyFilePath,
        passphrase: "wrong-passphrase-999",
        tempBaseDir: tempBase,
      });
      assert.equal(wrongPass.ok, false);
      assert.equal(wrongPass.vaultKeyStatus, "wrong-passphrase");
      assert.equal(wrongPass.tempDirCleaned, true);

      // 4. Low disk space aborts BEFORE copying
      const lowDisk = runIsolatedRestoreDrill({
        backupDbPath: exported.dbPath,
        keyFilePath: exported.keyFilePath,
        passphrase: "correct-passphrase-123",
        tempBaseDir: tempBase,
        getAvailableDiskBytes: () => 1024,
      });
      assert.equal(lowDisk.ok, false);
      assert.equal(lowDisk.diskSpaceOk, false);
      assert.equal(readdirSync(tempBase).length, 0);

      // 5. Leftover WAL is replayed cleanly inside the isolated drill copy without touching live DB
      const walCopyDb = path.join(dir, "with-wal.db");
      const walExp = db.exportPortableBackup(walCopyDb);
      // The WAL-only fact must sort after the snapshot message on every test date.
      const walTimestamp = new Date(Date.parse(message.createdAt) + 1_000).toISOString();
      const rawWal = new DatabaseSync(walExp.dbPath);
      try {
        rawWal.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
        rawWal
          .prepare(
            "INSERT INTO memories (id, agent_id, content, tags_json, scope, shared_channels_json, shared_agents_json, needs_review, memory_type, confidence, created_at, updated_at) VALUES (?, ?, ?, '[]', 'private', '[]', '[]', 0, 'semantic', 0.9, ?, ?)",
          )
          .run("wal-mem-1", agent.id, "Uncheckpointed WAL fact", walTimestamp, walTimestamp);
        assert.equal(existsSync(`${walExp.dbPath}-wal`), true);
        const walReport = runIsolatedRestoreDrill({
          backupDbPath: walExp.dbPath,
          keyFilePath: walExp.keyFilePath,
          tempBaseDir: tempBase,
        });
        assert.equal(walReport.sqliteIntegrityOk, true);
        assert.equal(walReport.walRecoveryStatus, "wal-replayed");
        assert.equal(walReport.latestRecordTimestamp, walTimestamp);
      } finally {
        rawWal.close();
      }

      // 6. Cross-OS missing workspace path is a WARNING (ok stays true when DB & vault key are valid)
      rmSync(wsPath, { recursive: true, force: true });
      const crossOsReport = runIsolatedRestoreDrill({
        backupDbPath: walExp.dbPath,
        keyFilePath: walExp.keyFilePath,
        tempBaseDir: tempBase,
      });
      assert.equal(crossOsReport.ok, true);
      assert.equal(crossOsReport.missingWorkspacePaths.length, 1);
      assert.ok(crossOsReport.warnings.some((w) => /remap|workspace path/i.test(w)));

      // Missing vault key still fails ok
      unlinkSync(walExp.keyFilePath);
      const missingKeyReport = runIsolatedRestoreDrill({
        backupDbPath: walExp.dbPath,
        keyFilePath: walExp.keyFilePath,
        tempBaseDir: tempBase,
      });
      assert.equal(missingKeyReport.ok, false);
      assert.equal(missingKeyReport.vaultKeyStatus, "missing");

      // 7. Stale orphaned drill directory cleanup (post-crash recovery)
      const orphanDir = path.join(tempBase, "sapbot-restore-drill-orphaned-crash");
      mkdirSync(orphanDir, { recursive: true });
      writeFileSync(path.join(orphanDir, "leftover.tmp"), "stale");
      const swept = cleanupStaleRestoreDrillDirs(tempBase, 0);
      assert.equal(swept, 1);
      assert.equal(existsSync(orphanDir), false);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exposes authenticated POST /api/backup/drill for live snapshots and portable .zip backups via HostBridgeServer", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-drill-http-"));
    const db = new SapBotDatabase(path.join(dir, "live.db"));
    const wm = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      registry: new ProviderRegistry(),
      workspaceManager: wm,
    });
    const server = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
    });
    server.setAdminPin("246810");
    try {
      const info = await server.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const authHeaders = {
        Authorization: `Bearer ${info.token}`,
        "X-SapBot-Admin-Pin": "246810",
      };

      // 1. Rejects missing Admin PIN
      const denied = await fetch(`${baseUrl}/api/backup/drill`, {
        method: "POST",
        headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ target: "live" }),
      });
      assert.equal(denied.status, 403);

      // 2. Live host snapshot drill succeeds
      const liveRes = await fetch(`${baseUrl}/api/backup/drill`, {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ target: "live" }),
      });
      assert.equal(liveRes.status, 200);
      const livePayload = (await liveRes.json()) as {
        report: { ok: boolean; sourceKind: string; sqliteIntegrityOk: boolean; vaultKeyStatus: string };
      };
      assert.equal(livePayload.report.ok, true);
      assert.equal(livePayload.report.sourceKind, "live");
      assert.equal(livePayload.report.sqliteIntegrityOk, true);
      assert.equal(livePayload.report.vaultKeyStatus, "valid");

      // 3. Binary encrypted portable .zip upload with passphrase header succeeds
      const zipBuf = orchestrator.exportFullPortableBackupZip("local", {
        passphrase: "http-drill-passphrase",
      });
      const zipRes = await fetch(`${baseUrl}/api/backup/drill`, {
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": "application/octet-stream",
          "X-SapBot-Backup-Passphrase": "http-drill-passphrase",
        },
        body: new Uint8Array(zipBuf),
      });
      assert.equal(zipRes.status, 200);
      const zipPayload = (await zipRes.json()) as {
        report: { ok: boolean; sourceKind: string; encrypted: boolean; vaultKeyStatus: string };
      };
      assert.equal(zipPayload.report.ok, true);
      assert.equal(zipPayload.report.sourceKind, "zip");
      assert.equal(zipPayload.report.encrypted, true);
      assert.equal(zipPayload.report.vaultKeyStatus, "valid");
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
