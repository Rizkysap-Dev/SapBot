import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statfsSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS } from "../storage/migrations.js";
import { resolvePortableVaultKeyHex } from "../storage/vault-store.js";

const DRILL_DIR_PREFIX = "sapbot-restore-drill-";

export interface RestoreDrillOptions {
  /** Path to the SQLite backup snapshot to verify. */
  backupDbPath: string;
  /** Optional path to the accompanying `.vault-key` file (defaults to `${backupDbPath}.vault-key`). */
  keyFilePath?: string;
  /** Optional passphrase when the `.vault-key` file is passphrase-encrypted. */
  passphrase?: string;
  /** Optional workspace base directory to verify referenced agent workspaces exist on host. */
  workspaceRoot?: string;
  /** Optional override for temp parent directory (useful for isolated tests). */
  tempBaseDir?: string;
  /** Optional injectable disk free-space check for deterministic low-disk testing. */
  getAvailableDiskBytes?: (dirPath: string) => number;
}

export interface RestoreDrillReport {
  ok: boolean;
  checkedAt: string;
  diskSpaceOk: boolean;
  requiredBytes: number;
  availableBytes: number;
  sqliteIntegrityOk: boolean;
  schemaVersion: number;
  hostSchemaVersion: number;
  latestRecordTimestamp: string | null;
  agentCount: number;
  matchedWorkspaces: number;
  missingWorkspacePaths: string[];
  vaultKeyStatus: "valid" | "wrong-passphrase" | "missing" | "corrupt";
  walRecoveryStatus: "clean" | "wal-replayed" | "wal-orphaned";
  rollbackLimitations: string[];
  warnings: string[];
  tempDirCleaned: boolean;
}

function defaultAvailableDiskBytes(dirPath: string): number {
  try {
    const stat = statfsSync(dirPath);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/**
 * Removes any stale temporary restore drill directories left behind after an unclean exit.
 */
export function cleanupStaleRestoreDrillDirs(baseDir = os.tmpdir(), olderThanMs = 0): number {
  if (!existsSync(baseDir)) return 0;
  let removed = 0;
  const now = Date.now();
  for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(DRILL_DIR_PREFIX)) continue;
    const fullPath = path.join(baseDir, entry.name);
    try {
      const mtimeMs = statSync(fullPath).mtimeMs;
      if (olderThanMs <= 0 || now - mtimeMs >= olderThanMs) {
        rmSync(fullPath, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // Ignore concurrent cleanup races
    }
  }
  return removed;
}

/**
 * Runs an isolated, read-only one-click restore drill inside a temporary directory
 * with zero schedulers, bridges, or network side effects. Verifies disk headroom
 * before copying, WAL replay, SQLite integrity, latest timestamp, workspace paths,
 * vault key decryption, and rollback limitations, then deletes the drill copy.
 */
export function runIsolatedRestoreDrill(options: RestoreDrillOptions): RestoreDrillReport {
  const checkedAt = new Date().toISOString();
  const hostSchemaVersion = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);
  const tempBaseDir = options.tempBaseDir ?? os.tmpdir();
  const warnings: string[] = [];
  const rollbackLimitations: string[] = [];

  if (!existsSync(options.backupDbPath)) {
    return {
      ok: false,
      checkedAt,
      diskSpaceOk: true,
      requiredBytes: 0,
      availableBytes: (options.getAvailableDiskBytes ?? defaultAvailableDiskBytes)(tempBaseDir),
      sqliteIntegrityOk: false,
      schemaVersion: 0,
      hostSchemaVersion,
      latestRecordTimestamp: null,
      agentCount: 0,
      matchedWorkspaces: 0,
      missingWorkspacePaths: [],
      vaultKeyStatus: "missing",
      walRecoveryStatus: "clean",
      rollbackLimitations: ["Backup database file does not exist."],
      warnings: [`Missing backup file: ${options.backupDbPath}`],
      tempDirCleaned: true,
    };
  }

  const walSource = `${options.backupDbPath}-wal`;
  const shmSource = `${options.backupDbPath}-shm`;
  const hasWal = existsSync(walSource);
  const hasShm = existsSync(shmSource);
  const dbSize = statSync(options.backupDbPath).size;
  const walSize = hasWal ? statSync(walSource).size : 0;
  const requiredBytes = Math.ceil((dbSize + walSize) * 2.2) + 65_536;
  const availableBytes = (options.getAvailableDiskBytes ?? defaultAvailableDiskBytes)(tempBaseDir);

  if (availableBytes < requiredBytes) {
    return {
      ok: false,
      checkedAt,
      diskSpaceOk: false,
      requiredBytes,
      availableBytes,
      sqliteIntegrityOk: false,
      schemaVersion: 0,
      hostSchemaVersion,
      latestRecordTimestamp: null,
      agentCount: 0,
      matchedWorkspaces: 0,
      missingWorkspacePaths: [],
      vaultKeyStatus: "missing",
      walRecoveryStatus: hasWal ? "wal-orphaned" : "clean",
      rollbackLimitations: ["Insufficient disk space to copy snapshot safely; stopped before copying."],
      warnings: [`Need at least ${requiredBytes} bytes free, found ${availableBytes} bytes.`],
      tempDirCleaned: true,
    };
  }

  // Verify vault key file independently before opening DB
  const keyPath = options.keyFilePath ?? `${options.backupDbPath}.vault-key`;
  let vaultKeyStatus: RestoreDrillReport["vaultKeyStatus"] = "missing";
  if (!existsSync(keyPath)) {
    vaultKeyStatus = "missing";
    warnings.push("Vault key file is missing; encrypted credentials cannot be decrypted after restore.");
  } else {
    try {
      const rawKey = readFileSync(keyPath, "utf8").trim();
      resolvePortableVaultKeyHex(rawKey, options.passphrase);
      vaultKeyStatus = "valid";
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/passphrase|decrypt|auth|unable to authenticate/i.test(msg)) {
        vaultKeyStatus = "wrong-passphrase";
        warnings.push("Vault key passphrase is incorrect or missing.");
      } else {
        vaultKeyStatus = "corrupt";
        warnings.push(`Vault key file is invalid: ${msg}`);
      }
    }
  }

  const drillDir = path.join(tempBaseDir, `${DRILL_DIR_PREFIX}${randomUUID()}`);
  mkdirSync(drillDir, { recursive: true });
  const drillDbPath = path.join(drillDir, "drill.db");
  let sqliteIntegrityOk = false;
  let schemaVersion = 0;
  let latestRecordTimestamp: string | null = null;
  let agentCount = 0;
  let matchedWorkspaces = 0;
  const missingWorkspacePaths: string[] = [];
  let walRecoveryStatus: RestoreDrillReport["walRecoveryStatus"] = "clean";
  let tempDirCleaned = false;

  try {
    copyFileSync(options.backupDbPath, drillDbPath);
    if (hasWal) {
      copyFileSync(walSource, `${drillDbPath}-wal`);
      if (hasShm) copyFileSync(shmSource, `${drillDbPath}-shm`);
      walRecoveryStatus = "wal-replayed";
    }

    const db = new DatabaseSync(drillDbPath);
    try {
      const integrity = db.prepare("PRAGMA integrity_check").get() as
        | { integrity_check?: string }
        | undefined;
      sqliteIntegrityOk = integrity?.integrity_check === "ok";
      if (!sqliteIntegrityOk) {
        warnings.push(`SQLite integrity check failed: ${integrity?.integrity_check ?? "unknown"}`);
      }

      const verRow = db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get() as
        | { v?: number | null }
        | undefined;
      schemaVersion = Number(verRow?.v ?? 0);

      if (schemaVersion > hostSchemaVersion) {
        rollbackLimitations.push(
          `Snapshot schema v${schemaVersion} is newer than this host (v${hostSchemaVersion}); downgrade is unsupported.`,
        );
      } else if (schemaVersion < hostSchemaVersion) {
        rollbackLimitations.push(
          `Snapshot schema v${schemaVersion} will migrate forward to v${hostSchemaVersion}; rolling back requires keeping this pre-upgrade copy.`,
        );
      } else {
        rollbackLimitations.push(
          "SQLite migrations are forward-only; keep this backup paired with its matching application version.",
        );
      }

      // Inspect latest timestamp across primary user tables
      const timestampQueries = [
        "SELECT MAX(created_at) AS ts FROM messages",
        "SELECT MAX(updated_at) AS ts FROM memories",
        "SELECT MAX(created_at) AS ts FROM channel_messages",
      ];
      for (const q of timestampQueries) {
        try {
          const r = db.prepare(q).get() as { ts?: string | null } | undefined;
          if (r?.ts && (!latestRecordTimestamp || r.ts > latestRecordTimestamp)) {
            latestRecordTimestamp = r.ts;
          }
        } catch {
          // Table may not exist in legacy snapshots
        }
      }

      const agents = db.prepare("SELECT workspace_path, workspace_rel_path FROM agents").all() as Array<{
        workspace_path: string;
        workspace_rel_path: string | null;
      }>;
      agentCount = agents.length;
      for (const a of agents) {
        const directExists = Boolean(a.workspace_path && existsSync(a.workspace_path));
        const relExists = Boolean(
          options.workspaceRoot &&
            a.workspace_rel_path &&
            existsSync(path.join(options.workspaceRoot, a.workspace_rel_path)),
        );
        if (directExists || relExists) {
          matchedWorkspaces += 1;
        } else if (a.workspace_path) {
          missingWorkspacePaths.push(a.workspace_path);
        }
      }
      if (missingWorkspacePaths.length > 0) {
        warnings.push(
          `${missingWorkspacePaths.length} agent workspace path(s) referenced in the backup do not exist on this host.`,
        );
      }
    } finally {
      db.close();
    }
  } catch (err) {
    warnings.push(
      `Restore drill failed to open snapshot: ${err instanceof Error ? err.message : String(err)}`,
    );
    if (hasWal) walRecoveryStatus = "wal-orphaned";
  } finally {
    rmSync(drillDir, { recursive: true, force: true });
    tempDirCleaned = !existsSync(drillDir);
  }

  const ok =
    sqliteIntegrityOk &&
    vaultKeyStatus === "valid" &&
    schemaVersion <= hostSchemaVersion &&
    missingWorkspacePaths.length === 0;

  return {
    ok,
    checkedAt,
    diskSpaceOk: true,
    requiredBytes,
    availableBytes,
    sqliteIntegrityOk,
    schemaVersion,
    hostSchemaVersion,
    latestRecordTimestamp,
    agentCount,
    matchedWorkspaces,
    missingWorkspacePaths,
    vaultKeyStatus,
    walRecoveryStatus,
    rollbackLimitations,
    warnings,
    tempDirCleaned,
  };
}
