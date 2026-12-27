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
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { RestoreDrillReport } from "@sapbot/contracts";
import { MIGRATIONS } from "../storage/migrations.js";
import { resolvePortableVaultKeyHex, VaultStore } from "../storage/vault-store.js";
import {
  decryptPortableBackupPayload,
  extractZipArchive,
  isEncryptedPortableBackupEnvelope,
} from "./instance-transfer.js";

export type { RestoreDrillReport };

const DRILL_DIR_PREFIX = "sapbot-restore-drill-";
const MAX_ZIP_DRILL_BYTES = 128 * 1024 * 1024;

export interface RestoreDrillOptions {
  /** Path to a SQLite backup snapshot (`.db`) or portable backup archive (`.zip`). */
  backupDbPath?: string;
  /** Optional explicit path to a portable backup `.zip` archive. */
  backupZipPath?: string;
  /** Optional in-memory portable backup `.zip` (or encrypted envelope) buffer. */
  zipBuffer?: Buffer;
  /** Source kind label for reporting (auto-detected when omitted). */
  sourceKind?: "db" | "zip" | "live";
  /** Optional path to the accompanying `.vault-key` file (defaults to `${backupDbPath}.vault-key`). */
  keyFilePath?: string;
  /** Optional passphrase when the `.vault-key` or portable `.zip` is passphrase-encrypted. */
  passphrase?: string;
  /** Optional workspace base directory to verify referenced agent workspaces exist on host. */
  workspaceRoot?: string;
  /** Optional override for temp parent directory (useful for isolated tests). */
  tempBaseDir?: string;
  /** Optional injectable disk free-space check for deterministic low-disk testing. */
  getAvailableDiskBytes?: (dirPath: string) => number;
}

function defaultAvailableDiskBytes(dirPath: string): number {
  try {
    const stat = statfsSync(dirPath);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

function isPassphraseError(msg: string): boolean {
  return /passphrase|decrypt|auth|unable to authenticate|wrong password|invalid key/i.test(msg);
}

function isZipOrEncryptedBuffer(buf: Buffer): boolean {
  if (isEncryptedPortableBackupEnvelope(buf)) return true;
  return buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
}

function isZipPath(filePath: string): boolean {
  if (filePath.toLowerCase().endsWith(".zip")) return true;
  try {
    const fdBuf = readFileSync(filePath).subarray(0, 16);
    return isZipOrEncryptedBuffer(fdBuf);
  } catch {
    return false;
  }
}

function inspectStagedSqlite(
  drillDbPath: string,
  hostSchemaVersion: number,
  workspaceRoot: string | undefined,
  warnings: string[],
  rollbackLimitations: string[],
  keyHex: string | undefined,
): {
  keyCheck?: RestoreDrillReport["vaultKeyStatus"];
  sqliteIntegrityOk: boolean;
  schemaVersion: number;
  latestRecordTimestamp: string | null;
  agentCount: number;
  matchedWorkspaces: number;
  missingWorkspacePaths: string[];
} {
  let sqliteIntegrityOk = false;
  let schemaVersion = 0;
  let latestRecordTimestamp: string | null = null;
  let agentCount = 0;
  let matchedWorkspaces = 0;
  const missingWorkspacePaths: string[] = [];

  let keyCheck: RestoreDrillReport["vaultKeyStatus"] | undefined;
  const db = new DatabaseSync(drillDbPath);
  try {
    const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined;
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

    if (sqliteIntegrityOk && keyHex) {
      keyCheck = VaultStore.checkBackupKey(db, keyHex);
      if (keyCheck === "mismatch")
        warnings.push("The vault key does not match this snapshot or its encrypted data is damaged.");
      if (keyCheck === "unverified")
        warnings.push(
          "No encrypted vault sample or key check is available in this older snapshot. Key pairing could not be verified.",
        );
    }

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
        workspaceRoot && a.workspace_rel_path && existsSync(path.join(workspaceRoot, a.workspace_rel_path)),
      );
      if (directExists || relExists) {
        matchedWorkspaces += 1;
      } else if (a.workspace_path) {
        missingWorkspacePaths.push(a.workspace_path);
      }
    }
    if (missingWorkspacePaths.length > 0) {
      warnings.push(
        `${missingWorkspacePaths.length} agent workspace path(s) referenced in the backup do not exist on this host (portable restore remaps workspace paths across operating systems).`,
      );
    }
  } finally {
    db.close();
  }

  return {
    keyCheck,
    sqliteIntegrityOk,
    schemaVersion,
    latestRecordTimestamp,
    agentCount,
    matchedWorkspaces,
    missingWorkspacePaths,
  };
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

function runZipRestoreDrill(
  zipBuffer: Buffer,
  options: RestoreDrillOptions,
  checkedAt: string,
  hostSchemaVersion: number,
  tempBaseDir: string,
): RestoreDrillReport {
  const warnings: string[] = [];
  const rollbackLimitations: string[] = [];
  const availableBytes = (options.getAvailableDiskBytes ?? defaultAvailableDiskBytes)(tempBaseDir);

  if (zipBuffer.length > MAX_ZIP_DRILL_BYTES) {
    return {
      ok: false,
      sourceKind: "zip",
      checkedAt,
      diskSpaceOk: true,
      requiredBytes: zipBuffer.length,
      availableBytes,
      sqliteIntegrityOk: false,
      schemaVersion: 0,
      hostSchemaVersion,
      latestRecordTimestamp: null,
      agentCount: 0,
      matchedWorkspaces: 0,
      missingWorkspacePaths: [],
      workspaceFilesCount: 0,
      encrypted: isEncryptedPortableBackupEnvelope(zipBuffer),
      vaultKeyStatus: "missing",
      walRecoveryStatus: "clean",
      rollbackLimitations: ["Portable backup archive exceeds 128 MiB drill limit."],
      warnings: ["Backup archive exceeds the 128 MiB maximum size supported for isolated drill."],
      tempDirCleaned: true,
    };
  }

  const outerEncrypted = isEncryptedPortableBackupEnvelope(zipBuffer);
  let encrypted = outerEncrypted;
  let files: Map<string, Buffer>;
  try {
    const outerBuffer = outerEncrypted
      ? decryptPortableBackupPayload(zipBuffer, options.passphrase)
      : zipBuffer;
    const outerFiles = extractZipArchive(outerBuffer, {
      maxEntries: 10_000,
      maxEntryBytes: 256 * 1024 * 1024,
      maxTotalBytes: 384 * 1024 * 1024,
    });
    const encryptedEntry = outerFiles.get("backup.enc");
    const manifestBuf = outerFiles.get("manifest.json");
    let manifestEncrypted = false;
    if (manifestBuf) {
      try {
        const parsed = JSON.parse(manifestBuf.toString("utf8")) as { encrypted?: boolean };
        manifestEncrypted = Boolean(parsed?.encrypted);
      } catch {
        warnings.push("manifest.json inside portable backup could not be parsed cleanly.");
      }
    } else {
      warnings.push("Portable backup archive is missing manifest.json.");
    }

    if (encryptedEntry || manifestEncrypted) {
      if (!encryptedEntry) {
        return {
          ok: false,
          sourceKind: "zip",
          checkedAt,
          diskSpaceOk: true,
          requiredBytes: zipBuffer.length,
          availableBytes,
          sqliteIntegrityOk: false,
          schemaVersion: 0,
          hostSchemaVersion,
          latestRecordTimestamp: null,
          agentCount: 0,
          matchedWorkspaces: 0,
          missingWorkspacePaths: [],
          workspaceFilesCount: 0,
          encrypted: true,
          vaultKeyStatus: "corrupt",
          walRecoveryStatus: "clean",
          rollbackLimitations: ["Encrypted archive is missing backup.enc payload."],
          warnings: ["Invalid encrypted backup archive: missing backup.enc payload."],
          tempDirCleaned: true,
        };
      }
      encrypted = true;
      const decryptedInner = decryptPortableBackupPayload(encryptedEntry, options.passphrase);
      files = extractZipArchive(decryptedInner, {
        maxEntries: 10_000,
        maxEntryBytes: 256 * 1024 * 1024,
        maxTotalBytes: 384 * 1024 * 1024,
      });
    } else {
      files = outerFiles;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const wrongPass = isPassphraseError(msg);
    return {
      ok: false,
      sourceKind: "zip",
      checkedAt,
      diskSpaceOk: true,
      requiredBytes: zipBuffer.length,
      availableBytes,
      sqliteIntegrityOk: false,
      schemaVersion: 0,
      hostSchemaVersion,
      latestRecordTimestamp: null,
      agentCount: 0,
      matchedWorkspaces: 0,
      missingWorkspacePaths: [],
      workspaceFilesCount: 0,
      encrypted: encrypted || wrongPass,
      vaultKeyStatus: wrongPass ? "wrong-passphrase" : "corrupt",
      walRecoveryStatus: "clean",
      rollbackLimitations: [
        wrongPass
          ? "Cannot verify encrypted portable archive without the correct passphrase."
          : "Portable backup archive is corrupt or unreadable.",
      ],
      warnings: [wrongPass ? "Backup passphrase is incorrect or missing." : msg],
      tempDirCleaned: true,
    };
  }

  const dbBuf = files.get("sapbot.db");
  const walBuf = files.get("sapbot.db-wal");
  const shmBuf = files.get("sapbot.db-shm");
  const vaultKeyBuf = files.get("sapbot.db.vault-key");

  let workspaceFilesCount = 0;
  let unsafeWorkspacePath = false;
  const virtualRoot = path.resolve(tempBaseDir, "virtual-ws-check");
  for (const entryName of files.keys()) {
    if (!entryName.startsWith("workspace/")) continue;
    const rel = entryName.slice("workspace/".length).replace(/^\/+/, "");
    if (!rel) continue;
    const resolved = path.resolve(virtualRoot, rel);
    if (resolved !== virtualRoot && !resolved.startsWith(`${virtualRoot}${path.sep}`)) {
      unsafeWorkspacePath = true;
      warnings.push(`Unsafe workspace path detected in archive: ${entryName}`);
      continue;
    }
    workspaceFilesCount += 1;
  }

  const validSqliteHeader = dbBuf?.subarray(0, 16).toString("utf8") === "SQLite format 3\0";
  if (!dbBuf || !validSqliteHeader) {
    return {
      ok: false,
      sourceKind: "zip",
      checkedAt,
      diskSpaceOk: true,
      requiredBytes: dbBuf?.length ?? zipBuffer.length,
      availableBytes,
      sqliteIntegrityOk: false,
      schemaVersion: 0,
      hostSchemaVersion,
      latestRecordTimestamp: null,
      agentCount: 0,
      matchedWorkspaces: 0,
      missingWorkspacePaths: [],
      workspaceFilesCount,
      encrypted,
      vaultKeyStatus: vaultKeyBuf ? "unverified" : "missing",
      walRecoveryStatus: "clean",
      rollbackLimitations: ["Portable backup archive does not contain a valid sapbot.db SQLite file."],
      warnings: [...warnings, "Missing or invalid sapbot.db inside portable backup archive."],
      tempDirCleaned: true,
    };
  }

  const requiredBytes = Math.ceil((dbBuf.length + (walBuf?.length ?? 0)) * 2.2) + 65_536;
  if (availableBytes < requiredBytes) {
    return {
      ok: false,
      sourceKind: "zip",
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
      workspaceFilesCount,
      encrypted,
      vaultKeyStatus: vaultKeyBuf ? "unverified" : "missing",
      walRecoveryStatus: walBuf ? "wal-orphaned" : "clean",
      rollbackLimitations: ["Insufficient disk space to extract snapshot safely; stopped before staging."],
      warnings: [...warnings, `Need at least ${requiredBytes} bytes free, found ${availableBytes} bytes.`],
      tempDirCleaned: true,
    };
  }

  let keyHex: string | undefined;
  let vaultKeyStatus: RestoreDrillReport["vaultKeyStatus"] = "missing";
  if (!vaultKeyBuf) {
    warnings.push("Archive is missing sapbot.db.vault-key; encrypted credentials cannot be decrypted.");
  } else {
    try {
      const rawKey = vaultKeyBuf.toString("utf8").trim();
      keyHex = resolvePortableVaultKeyHex(rawKey, options.passphrase);
      vaultKeyStatus = "unverified";
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isPassphraseError(msg)) {
        vaultKeyStatus = "wrong-passphrase";
        warnings.push("Vault key passphrase is incorrect or missing.");
      } else {
        vaultKeyStatus = "corrupt";
        warnings.push(`Vault key inside archive is invalid: ${msg}`);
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
  let missingWorkspacePaths: string[] = [];
  let walRecoveryStatus: RestoreDrillReport["walRecoveryStatus"] = "clean";
  let tempDirCleaned = false;

  try {
    writeFileSync(drillDbPath, dbBuf);
    if (walBuf) {
      writeFileSync(`${drillDbPath}-wal`, walBuf);
      if (shmBuf) writeFileSync(`${drillDbPath}-shm`, shmBuf);
      walRecoveryStatus = "wal-replayed";
    }
    const inspected = inspectStagedSqlite(
      drillDbPath,
      hostSchemaVersion,
      options.workspaceRoot,
      warnings,
      rollbackLimitations,
      keyHex,
    );
    vaultKeyStatus = inspected.keyCheck ?? vaultKeyStatus;
    sqliteIntegrityOk = inspected.sqliteIntegrityOk;
    schemaVersion = inspected.schemaVersion;
    latestRecordTimestamp = inspected.latestRecordTimestamp;
    agentCount = inspected.agentCount;
    matchedWorkspaces = inspected.matchedWorkspaces;
    missingWorkspacePaths = inspected.missingWorkspacePaths;
  } catch (err) {
    warnings.push(
      `Restore drill failed to open snapshot: ${err instanceof Error ? err.message : String(err)}`,
    );
    if (walBuf) walRecoveryStatus = "wal-orphaned";
  } finally {
    rmSync(drillDir, { recursive: true, force: true });
    tempDirCleaned = !existsSync(drillDir);
  }

  // Cross-OS missing workspace paths are reported as warnings (not hard failures),
  // because portable restore remaps agent workspaces to the target host OS.
  const ok =
    !unsafeWorkspacePath &&
    sqliteIntegrityOk &&
    vaultKeyStatus === "valid" &&
    schemaVersion <= hostSchemaVersion;

  return {
    ok,
    sourceKind: "zip",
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
    workspaceFilesCount,
    encrypted,
    vaultKeyStatus,
    walRecoveryStatus,
    rollbackLimitations,
    warnings,
    tempDirCleaned,
  };
}

/**
 * Runs an isolated, read-only one-click restore drill inside a temporary directory
 * with zero schedulers, bridges, or network side effects. Supports both CLI `.db` + `.vault-key`
 * snapshots and portable `.zip` archives (plaintext or passphrase-encrypted).
 * Verifies disk headroom before copying, WAL replay, SQLite integrity, latest timestamp,
 * workspace paths (treating cross-OS missing paths as warnings), vault key decryption,
 * and rollback limitations, then deletes the drill copy.
 */
export function runIsolatedRestoreDrill(options: RestoreDrillOptions): RestoreDrillReport {
  const checkedAt = new Date().toISOString();
  const hostSchemaVersion = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);
  const tempBaseDir = options.tempBaseDir ?? os.tmpdir();
  const warnings: string[] = [];
  const rollbackLimitations: string[] = [];

  if (options.zipBuffer) {
    return runZipRestoreDrill(options.zipBuffer, options, checkedAt, hostSchemaVersion, tempBaseDir);
  }

  const candidatePath = options.backupZipPath ?? options.backupDbPath ?? "";
  if (!candidatePath || !existsSync(candidatePath)) {
    return {
      ok: false,
      sourceKind: options.sourceKind ?? (options.backupZipPath ? "zip" : "db"),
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
      workspaceFilesCount: 0,
      encrypted: false,
      vaultKeyStatus: "missing",
      walRecoveryStatus: "clean",
      rollbackLimitations: ["Backup file does not exist."],
      warnings: [`Missing backup file: ${candidatePath || "(empty path)"}`],
      tempDirCleaned: true,
    };
  }

  if (options.backupZipPath || isZipPath(candidatePath)) {
    const fileSize = statSync(candidatePath).size;
    if (fileSize > MAX_ZIP_DRILL_BYTES) {
      return {
        ok: false,
        sourceKind: "zip",
        checkedAt,
        diskSpaceOk: true,
        requiredBytes: fileSize,
        availableBytes: (options.getAvailableDiskBytes ?? defaultAvailableDiskBytes)(tempBaseDir),
        sqliteIntegrityOk: false,
        schemaVersion: 0,
        hostSchemaVersion,
        latestRecordTimestamp: null,
        agentCount: 0,
        matchedWorkspaces: 0,
        missingWorkspacePaths: [],
        workspaceFilesCount: 0,
        encrypted: false,
        vaultKeyStatus: "missing",
        walRecoveryStatus: "clean",
        rollbackLimitations: ["Portable backup archive exceeds 128 MiB drill limit."],
        warnings: ["Backup archive exceeds the 128 MiB maximum size supported for isolated drill."],
        tempDirCleaned: true,
      };
    }
    const zipBuffer = readFileSync(candidatePath);
    return runZipRestoreDrill(zipBuffer, options, checkedAt, hostSchemaVersion, tempBaseDir);
  }

  const sourceKind: RestoreDrillReport["sourceKind"] = options.sourceKind ?? "db";
  const walSource = `${candidatePath}-wal`;
  const shmSource = `${candidatePath}-shm`;
  const hasWal = existsSync(walSource);
  const hasShm = existsSync(shmSource);
  const dbSize = statSync(candidatePath).size;
  const walSize = hasWal ? statSync(walSource).size : 0;
  const requiredBytes = Math.ceil((dbSize + walSize) * 2.2) + 65_536;
  const availableBytes = (options.getAvailableDiskBytes ?? defaultAvailableDiskBytes)(tempBaseDir);

  if (availableBytes < requiredBytes) {
    return {
      ok: false,
      sourceKind,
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
      workspaceFilesCount: 0,
      encrypted: false,
      vaultKeyStatus: "missing",
      walRecoveryStatus: hasWal ? "wal-orphaned" : "clean",
      rollbackLimitations: ["Insufficient disk space to copy snapshot safely; stopped before copying."],
      warnings: [`Need at least ${requiredBytes} bytes free, found ${availableBytes} bytes.`],
      tempDirCleaned: true,
    };
  }

  // Verify vault key file independently before opening DB
  const siblingKeyPath = `${candidatePath}.vault-key`;
  const dotKeyPath = path.join(path.dirname(candidatePath), ".vault-key");
  const keyPath = options.keyFilePath ?? (existsSync(siblingKeyPath) ? siblingKeyPath : dotKeyPath);
  let keyHex: string | undefined;
  let vaultKeyStatus: RestoreDrillReport["vaultKeyStatus"] = "missing";
  let encrypted = false;
  if (!existsSync(keyPath)) {
    vaultKeyStatus = "missing";
    warnings.push("Vault key file is missing; encrypted credentials cannot be decrypted after restore.");
  } else {
    try {
      const rawKey = readFileSync(keyPath, "utf8").trim();
      encrypted = rawKey.startsWith("{") || rawKey.includes("ciphertext") || rawKey.startsWith("enc:");
      keyHex = resolvePortableVaultKeyHex(rawKey, options.passphrase);
      vaultKeyStatus = "unverified";
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isPassphraseError(msg)) {
        vaultKeyStatus = "wrong-passphrase";
        encrypted = true;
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
  let missingWorkspacePaths: string[] = [];
  let walRecoveryStatus: RestoreDrillReport["walRecoveryStatus"] = "clean";
  let tempDirCleaned = false;

  try {
    copyFileSync(candidatePath, drillDbPath);
    if (hasWal) {
      copyFileSync(walSource, `${drillDbPath}-wal`);
      if (hasShm) copyFileSync(shmSource, `${drillDbPath}-shm`);
      walRecoveryStatus = "wal-replayed";
    }
    const inspected = inspectStagedSqlite(
      drillDbPath,
      hostSchemaVersion,
      options.workspaceRoot,
      warnings,
      rollbackLimitations,
      keyHex,
    );
    vaultKeyStatus = inspected.keyCheck ?? vaultKeyStatus;
    sqliteIntegrityOk = inspected.sqliteIntegrityOk;
    schemaVersion = inspected.schemaVersion;
    latestRecordTimestamp = inspected.latestRecordTimestamp;
    agentCount = inspected.agentCount;
    matchedWorkspaces = inspected.matchedWorkspaces;
    missingWorkspacePaths = inspected.missingWorkspacePaths;
  } catch (err) {
    warnings.push(
      `Restore drill failed to open snapshot: ${err instanceof Error ? err.message : String(err)}`,
    );
    if (hasWal) walRecoveryStatus = "wal-orphaned";
  } finally {
    rmSync(drillDir, { recursive: true, force: true });
    tempDirCleaned = !existsSync(drillDir);
  }

  // Cross-OS missing workspace paths remain warnings rather than hard failures.
  const ok = sqliteIntegrityOk && vaultKeyStatus === "valid" && schemaVersion <= hostSchemaVersion;

  return {
    ok,
    sourceKind,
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
    workspaceFilesCount: 0,
    encrypted,
    vaultKeyStatus,
    walRecoveryStatus,
    rollbackLimitations,
    warnings,
    tempDirCleaned,
  };
}
