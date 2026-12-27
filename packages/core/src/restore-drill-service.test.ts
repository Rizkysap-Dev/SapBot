import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { cleanupStaleRestoreDrillDirs, runIsolatedRestoreDrill } from "./services/restore-drill-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("One-click Isolated Restore Drill", () => {
  it("flags wrong passphrase, leftover WAL, missing workspaces, low disk space, and cleans temp drill dirs", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-drill-test-"));
    const tempBase = path.join(dir, "drill-tmp");
    mkdirSync(tempBase, { recursive: true });
    const dbPath = path.join(dir, "live.db");
    const db = new SapBotDatabase(dbPath);
    const wm = new WorkspaceManager(path.join(dir, "workspaces"));

    try {
      const wsPath = path.join(dir, "workspaces", "agent-a");
      mkdirSync(wsPath, { recursive: true });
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
      db.createMessage({
        agentId: agent.id,
        threadId: defaultThread.id,
        role: "user",
        content: "Latest message before snapshot",
        status: "completed",
      });

      const backupPath = path.join(dir, "backup.db");
      const exported = db.exportPortableBackup(backupPath, { passphrase: "correct-passphrase-123" });

      // 1. Clean backup with correct passphrase passes completely
      const cleanReport = runIsolatedRestoreDrill({
        backupDbPath: exported.dbPath,
        keyFilePath: exported.keyFilePath,
        passphrase: "correct-passphrase-123",
        workspaceRoot: wm.baseRoot,
        tempBaseDir: tempBase,
      });
      assert.equal(cleanReport.ok, true);
      assert.equal(cleanReport.sqliteIntegrityOk, true);
      assert.equal(cleanReport.vaultKeyStatus, "valid");
      assert.equal(cleanReport.matchedWorkspaces, 1);
      assert.ok(cleanReport.latestRecordTimestamp);
      assert.equal(cleanReport.tempDirCleaned, true);
      assert.equal(readdirSync(tempBase).length, 0);

      // 2. Wrong passphrase is flagged clearly
      const wrongPass = runIsolatedRestoreDrill({
        backupDbPath: exported.dbPath,
        keyFilePath: exported.keyFilePath,
        passphrase: "wrong-passphrase-999",
        tempBaseDir: tempBase,
      });
      assert.equal(wrongPass.ok, false);
      assert.equal(wrongPass.vaultKeyStatus, "wrong-passphrase");
      assert.equal(wrongPass.tempDirCleaned, true);

      // 3. Low disk space aborts BEFORE copying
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

      // 4. Leftover WAL is replayed cleanly inside the isolated drill copy without touching live DB
      const walCopyDb = path.join(dir, "with-wal.db");
      const walExp = db.exportPortableBackup(walCopyDb);
      const rawWal = new DatabaseSync(walExp.dbPath);
      try {
        rawWal.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
        rawWal
          .prepare(
            "INSERT INTO memories (id, agent_id, content, tags_json, scope, shared_channels_json, shared_agents_json, needs_review, memory_type, confidence, created_at, updated_at) VALUES (?, ?, ?, '[]', 'private', '[]', '[]', 0, 'semantic', 0.9, ?, ?)",
          )
          .run(
            "wal-mem-1",
            agent.id,
            "Uncheckpointed WAL fact",
            "2026-12-27T20:59:00.000Z",
            "2026-12-27T20:59:00.000Z",
          );
        assert.equal(existsSync(`${walExp.dbPath}-wal`), true);
        const walReport = runIsolatedRestoreDrill({
          backupDbPath: walExp.dbPath,
          keyFilePath: walExp.keyFilePath,
          tempBaseDir: tempBase,
        });
        assert.equal(walReport.sqliteIntegrityOk, true);
        assert.equal(walReport.walRecoveryStatus, "wal-replayed");
        assert.equal(walReport.latestRecordTimestamp, "2026-12-27T20:59:00.000Z");
      } finally {
        rawWal.close();
      }

      // 5. Missing workspace directory & missing key file are flagged
      rmSync(wsPath, { recursive: true, force: true });
      unlinkSync(walExp.keyFilePath);
      const incomplete = runIsolatedRestoreDrill({
        backupDbPath: walExp.dbPath,
        keyFilePath: walExp.keyFilePath,
        tempBaseDir: tempBase,
      });
      assert.equal(incomplete.ok, false);
      assert.equal(incomplete.vaultKeyStatus, "missing");
      assert.equal(incomplete.missingWorkspacePaths.length, 1);

      // 6. Stale orphaned drill directory cleanup (post-crash recovery)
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
});
