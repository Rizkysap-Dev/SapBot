import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
} from "node:fs";
import path from "node:path";
import type {
  KnowledgeArchitectureSummary,
  KnowledgeSyncConfig,
  KnowledgeSyncConflict,
  KnowledgeSyncScanResult,
  ResolveKnowledgeConflictInput,
  UpdateKnowledgeSyncConfigInput,
} from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import type { AgentDataDatabase } from "../tools/agent-data-db.js";
import {
  expandHome,
  isProtectedInternalPath,
  isProtectedSapBotSystemFile,
  isWithinDir,
} from "../tools/tool-security.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";

function validateKnowledgeFolderPath(
  rawPath: string | null | undefined,
  sharedRoot: string,
  label: string,
): string | null {
  if (rawPath === undefined || rawPath === null || !rawPath.trim()) {
    return null;
  }
  const expanded = path.resolve(expandHome(rawPath.trim()));
  if (
    isProtectedSapBotSystemFile(expanded, sharedRoot) ||
    isProtectedInternalPath(expanded, sharedRoot) ||
    isWithinDir(expanded, path.join(sharedRoot, "Data"))
  ) {
    throw new Error(
      `Security guardrail: ${label} cannot point inside SapBot internal Data/ or Vault storage (${expanded}).`,
    );
  }
  return expanded;
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function collectMarkdownRelativeFiles(
  rootDir: string,
): Map<string, { absPath: string; hash: string; mtimeIso: string }> {
  const result = new Map<string, { absPath: string; hash: string; mtimeIso: string }>();
  if (!existsSync(rootDir)) return result;

  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".obsidian") || entry.name === ".git" || entry.name === ".trash") {
        continue;
      }
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        const rel = path.relative(rootDir, fullPath).replaceAll("\\", "/");
        if (rel.includes(".conflict-")) continue;
        const st = statSync(fullPath);
        result.set(rel, {
          absPath: fullPath,
          hash: sha256File(fullPath),
          mtimeIso: st.mtime.toISOString(),
        });
      }
    }
  };
  walk(rootDir);
  return result;
}

function assertDistinctNonNestedSyncPaths(vaultPath: string | null, backupPath: string | null): void {
  if (!vaultPath || !backupPath) return;
  if (isWithinDir(backupPath, vaultPath) || isWithinDir(vaultPath, backupPath)) {
    throw new Error(
      `Invalid sync paths: Obsidian vault (${vaultPath}) and backup folder (${backupPath}) cannot be identical or nested inside one another.`,
    );
  }
}

export function updateKnowledgeSyncGovernanceConfig(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  patch: UpdateKnowledgeSyncConfigInput,
): KnowledgeSyncConfig {
  const prev = db.getKnowledgeSyncConfig();
  const nextVault =
    patch.obsidianVaultPath !== undefined
      ? validateKnowledgeFolderPath(
          patch.obsidianVaultPath,
          workspaceManager.sharedRoot,
          "Obsidian vault path",
        )
      : prev.obsidianVaultPath;
  const nextBackup =
    patch.backupTargetPath !== undefined
      ? validateKnowledgeFolderPath(
          patch.backupTargetPath,
          workspaceManager.sharedRoot,
          "Knowledge backup path",
        )
      : prev.backupTargetPath;
  assertDistinctNonNestedSyncPaths(nextVault, nextBackup);
  const saved = db.saveKnowledgeSyncConfig({
    ...prev,
    ...patch,
    obsidianVaultPath: nextVault,
    backupTargetPath: nextBackup,
    updatedAt: new Date().toISOString(),
  });
  db.appendAuditLog({
    actor: "Owner",
    category: "permission",
    action: "Update Knowledge Sync Governance",
    detail: `authority=${saved.primaryAuthorityHost} policy=${saved.conflictPolicy} sharing=${saved.sharingPolicy} twoWay=${saved.twoWaySyncEnabled}`,
  });
  return saved;
}

export function getKnowledgeArchitectureSummary(params: {
  db: SapBotDatabase;
  agentDataDb: AgentDataDatabase;
  workspaceManager: WorkspaceManager;
}): KnowledgeArchitectureSummary {
  const { db, agentDataDb, workspaceManager } = params;
  const config = db.getKnowledgeSyncConfig();
  const conflicts = db.listKnowledgeSyncConflicts();
  const agents = db.listAgents();
  const totalMemories = agents.reduce((acc, a) => acc + db.listMemories(a.id).length, 0);
  const vaultMdCount = config.obsidianVaultPath
    ? collectMarkdownRelativeFiles(config.obsidianVaultPath).size
    : 0;
  const tableCount = agentDataDb.listTables().length;
  const vaultCount = db.listVaultItems().length;

  return {
    config,
    layers: [
      {
        layer: "agent_memory",
        label: "Agent & Channel Memory",
        storageLocation: `${db.path} (table: memories)`,
        syncMode: "Per-host DB snapshot / isolated by origin scope",
        isolationRule: `Sharing policy: ${config.sharingPolicy}`,
        itemCount: totalMemories,
      },
      {
        layer: "knowledge_base",
        label: "Obsidian / Markdown Knowledge Vault",
        storageLocation:
          config.obsidianVaultPath ?? `${workspaceManager.sharedRoot}/knowledge (unconfigured Obsidian path)`,
        syncMode: config.twoWaySyncEnabled
          ? `Two-way (${config.primaryAuthorityHost} authoritative, ${config.conflictPolicy})`
          : `One-way backup from ${config.primaryAuthorityHost}`,
        isolationRule: "Deterministic SHA-256 conflict detection; never silent overwrite",
        itemCount: vaultMdCount,
      },
      {
        layer: "operational_data",
        label: "Structured Operational Data (SQLite)",
        storageLocation: `${workspaceManager.sharedRoot}/Data/agent-data.db`,
        syncMode: "Authoritative transactional host store (backup pull)",
        isolationRule: "Separated cleanly from prose Markdown notes & Vault secrets",
        itemCount: tableCount,
      },
      {
        layer: "secrets",
        label: "Encrypted Secrets Vault",
        storageLocation: `${db.path} (vault_items + AES-256-GCM .vault-key)`,
        syncMode: "Never synced in plaintext to Obsidian, Markdown, or bundles",
        isolationRule: "Admin PIN + OS keychain / 0o600 keyfile sealed",
        itemCount: vaultCount,
      },
    ],
    conflicts,
    syncHalted: config.conflictPolicy === "halt-sync" && conflicts.some((c) => c.status === "open"),
  };
}

export function scanAndSyncKnowledgeVault(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
): KnowledgeSyncScanResult {
  const config = db.getKnowledgeSyncConfig();
  if (!config.obsidianVaultPath) {
    throw new Error("Configure an Obsidian Knowledge Vault folder before running sync.");
  }
  const primaryRoot = validateKnowledgeFolderPath(
    config.obsidianVaultPath,
    workspaceManager.sharedRoot,
    "Obsidian vault path",
  );
  if (!primaryRoot || !existsSync(primaryRoot)) {
    throw new Error(`Obsidian vault folder does not exist: ${config.obsidianVaultPath}`);
  }
  const backupRoot = config.backupTargetPath
    ? validateKnowledgeFolderPath(
        config.backupTargetPath,
        workspaceManager.sharedRoot,
        "Knowledge backup path",
      )
    : null;
  assertDistinctNonNestedSyncPaths(primaryRoot, backupRoot);

  const existingConflicts = db.listKnowledgeSyncConflicts();
  if (config.conflictPolicy === "halt-sync" && existingConflicts.some((c) => c.status === "open")) {
    return {
      scannedFiles: 0,
      unchanged: 0,
      copiedToBackup: 0,
      copiedFromBackup: 0,
      newConflicts: 0,
      openConflicts: existingConflicts.filter((c) => c.status === "open").length,
      syncHalted: true,
      warnings: ["Sync is halted because open conflict(s) remain unresolved under halt-sync policy."],
      conflicts: existingConflicts,
    };
  }

  const primaryFiles = collectMarkdownRelativeFiles(primaryRoot);
  const backupFiles = backupRoot ? collectMarkdownRelativeFiles(backupRoot) : new Map();
  const manifest = db.getKnowledgeSyncManifest();
  const warnings: string[] = [];

  let unchanged = 0;
  let copiedToBackup = 0;
  let copiedFromBackup = 0;
  let newConflicts = 0;
  const openConflictByPath = new Map<string, KnowledgeSyncConflict>(
    existingConflicts.filter((c) => c.status === "open").map((c) => [c.relativePath, c]),
  );
  const resolvedKeepPrimaryConflicts: KnowledgeSyncConflict[] = [];

  const allPaths = new Set([...primaryFiles.keys(), ...backupFiles.keys()]);

  // Prune stale manifest hashes when neither primary nor secondary retains the file
  for (const manifestPath of Object.keys(manifest)) {
    if (!allPaths.has(manifestPath)) {
      delete manifest[manifestPath];
    }
  }

  for (const relPath of allPaths) {
    const p = primaryFiles.get(relPath);
    const b = backupFiles.get(relPath);
    const baselineHash = manifest[relPath] ?? null;

    if (!backupRoot) {
      if (p) {
        manifest[relPath] = p.hash;
        unchanged += 1;
      }
      continue;
    }

    if (p && !b) {
      if (config.twoWaySyncEnabled && baselineHash !== null && p.hash === baselineHash) {
        unlinkSync(p.absPath);
        delete manifest[relPath];
        warnings.push(`Propagated secondary deletion of "${relPath}" to primary vault.`);
        continue;
      }
      const dest = path.join(backupRoot, relPath);
      mkdirSync(path.dirname(dest), { recursive: true });
      copyFileSync(p.absPath, dest);
      manifest[relPath] = p.hash;
      copiedToBackup += 1;
      continue;
    }

    if (!p && b) {
      if (config.twoWaySyncEnabled) {
        if (baselineHash !== null && b.hash === baselineHash) {
          unlinkSync(b.absPath);
          delete manifest[relPath];
          warnings.push(`Propagated primary deletion of "${relPath}" to secondary folder.`);
        } else if (baselineHash !== null && b.hash !== baselineHash) {
          const existingOpen = openConflictByPath.get(relPath);
          const conflict: KnowledgeSyncConflict = {
            id: existingOpen?.id ?? randomUUID(),
            relativePath: relPath,
            primaryHash: "",
            secondaryHash: b.hash,
            primaryModifiedAt: new Date().toISOString(),
            secondaryModifiedAt: b.mtimeIso,
            status: "open",
            detectedAt: existingOpen?.detectedAt ?? new Date().toISOString(),
            resolvedAt: null,
          };
          openConflictByPath.set(relPath, conflict);
          newConflicts += existingOpen ? 0 : 1;
          warnings.push(
            `Conflict: "${relPath}" was deleted in primary while modified in secondary; preserved secondary copy.`,
          );
        } else {
          const dest = path.join(primaryRoot, relPath);
          mkdirSync(path.dirname(dest), { recursive: true });
          copyFileSync(b.absPath, dest);
          manifest[relPath] = b.hash;
          copiedFromBackup += 1;
        }
      } else {
        warnings.push(`Secondary-only file ignored in one-way mode: ${relPath}`);
      }
      continue;
    }

    if (p && b) {
      if (p.hash === b.hash) {
        manifest[relPath] = p.hash;
        unchanged += 1;
        continue;
      }

      // Deterministic divergence check: never silent-overwrite when neither side cleanly owns baseline!
      const primaryChanged = baselineHash === null || p.hash !== baselineHash;
      const secondaryChanged = baselineHash === null || b.hash !== baselineHash;

      if (primaryChanged && secondaryChanged) {
        const existingOpen = openConflictByPath.get(relPath);
        const conflict: KnowledgeSyncConflict = {
          id: existingOpen?.id ?? randomUUID(),
          relativePath: relPath,
          primaryHash: p.hash,
          secondaryHash: b.hash,
          primaryModifiedAt: p.mtimeIso,
          secondaryModifiedAt: b.mtimeIso,
          status: "open",
          detectedAt: existingOpen?.detectedAt ?? new Date().toISOString(),
          resolvedAt: null,
        };

        if (config.conflictPolicy === "keep-primary-flag-secondary") {
          const conflictCopy = path.join(
            backupRoot,
            `${relPath.replace(/\.md$/i, "")}.conflict-${Date.now()}.md`,
          );
          mkdirSync(path.dirname(conflictCopy), { recursive: true });
          copyFileSync(b.absPath, conflictCopy);
          copyFileSync(p.absPath, b.absPath);
          manifest[relPath] = p.hash;
          openConflictByPath.delete(relPath);
          resolvedKeepPrimaryConflicts.push({
            ...conflict,
            secondaryHash: p.hash,
            status: "resolved_keep_primary",
            resolvedAt: new Date().toISOString(),
          });
          copiedToBackup += 1;
          warnings.push(
            `Conflict on "${relPath}" resolved via keep-primary-flag-secondary (preserved backup at "${path.basename(conflictCopy)}").`,
          );
        } else {
          openConflictByPath.set(relPath, conflict);
          newConflicts += existingOpen ? 0 : 1;
          warnings.push(
            `Conflict detected on "${relPath}" (${config.conflictPolicy}) — no silent overwrite.`,
          );
          if (config.conflictPolicy === "halt-sync") {
            break;
          }
        }
        continue;
      }

      if (primaryChanged && !secondaryChanged) {
        copyFileSync(p.absPath, b.absPath);
        manifest[relPath] = p.hash;
        copiedToBackup += 1;
      } else if (!primaryChanged && secondaryChanged) {
        if (config.twoWaySyncEnabled) {
          copyFileSync(b.absPath, p.absPath);
          manifest[relPath] = b.hash;
          copiedFromBackup += 1;
        } else {
          const existingOpen = openConflictByPath.get(relPath);
          const conflict: KnowledgeSyncConflict = {
            id: existingOpen?.id ?? randomUUID(),
            relativePath: relPath,
            primaryHash: p.hash,
            secondaryHash: b.hash,
            primaryModifiedAt: p.mtimeIso,
            secondaryModifiedAt: b.mtimeIso,
            status: "open",
            detectedAt: existingOpen?.detectedAt ?? new Date().toISOString(),
            resolvedAt: null,
          };
          openConflictByPath.set(relPath, conflict);
          newConflicts += existingOpen ? 0 : 1;
          warnings.push(`Secondary modified "${relPath}" while twoWaySyncEnabled=false; flagged for review.`);
        }
      }
    }
  }

  const nextConflicts = [
    ...existingConflicts.filter((c) => c.status !== "open"),
    ...resolvedKeepPrimaryConflicts,
    ...openConflictByPath.values(),
  ];
  db.saveKnowledgeSyncConflicts(nextConflicts);
  db.saveKnowledgeSyncManifest(manifest);

  const openCount = nextConflicts.filter((c) => c.status === "open").length;
  return {
    scannedFiles: allPaths.size,
    unchanged,
    copiedToBackup,
    copiedFromBackup,
    newConflicts,
    openConflicts: openCount,
    syncHalted: config.conflictPolicy === "halt-sync" && openCount > 0,
    warnings,
    conflicts: nextConflicts,
  };
}

export function resolveKnowledgeConflict(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  input: ResolveKnowledgeConflictInput,
): KnowledgeSyncConflict | null {
  const config = db.getKnowledgeSyncConfig();
  const conflicts = db.listKnowledgeSyncConflicts();
  const target = conflicts.find((c) => c.id === input.conflictId);
  if (!target) return null;

  const primaryRoot = config.obsidianVaultPath
    ? validateKnowledgeFolderPath(
        config.obsidianVaultPath,
        workspaceManager.sharedRoot,
        "Obsidian vault path",
      )
    : null;
  const backupRoot = config.backupTargetPath
    ? validateKnowledgeFolderPath(
        config.backupTargetPath,
        workspaceManager.sharedRoot,
        "Knowledge backup path",
      )
    : null;
  assertDistinctNonNestedSyncPaths(primaryRoot, backupRoot);
  const manifest = db.getKnowledgeSyncManifest();

  if (primaryRoot && backupRoot) {
    const p = path.join(primaryRoot, target.relativePath);
    const b = path.join(backupRoot, target.relativePath);
    if (!isWithinDir(p, primaryRoot) || !isWithinDir(b, backupRoot)) {
      throw new Error(`Invalid conflict file path outside sync roots: ${target.relativePath}`);
    }
    const primaryExists = existsSync(p);
    const backupExists = existsSync(b);
    if (input.resolution !== "dismiss" && (!primaryExists || !backupExists)) {
      throw new Error(
        `Conflict "${target.relativePath}" cannot be resolved because one side is missing on disk. Re-scan before resolving.`,
      );
    }
    const currentPrimaryHash = primaryExists ? sha256File(p) : null;
    const currentSecondaryHash = backupExists ? sha256File(b) : null;
    const primaryChangedSinceConflict =
      currentPrimaryHash !== null && currentPrimaryHash !== target.primaryHash;
    const secondaryChangedSinceConflict =
      currentSecondaryHash !== null && currentSecondaryHash !== target.secondaryHash;

    if (primaryChangedSinceConflict || secondaryChangedSinceConflict) {
      const refreshed: KnowledgeSyncConflict = {
        ...target,
        primaryHash: currentPrimaryHash ?? target.primaryHash,
        secondaryHash: currentSecondaryHash ?? target.secondaryHash,
        primaryModifiedAt: primaryExists ? statSync(p).mtime.toISOString() : target.primaryModifiedAt,
        secondaryModifiedAt: backupExists ? statSync(b).mtime.toISOString() : target.secondaryModifiedAt,
        detectedAt: new Date().toISOString(),
        resolvedAt: null,
      };
      db.saveKnowledgeSyncConflicts(conflicts.map((c) => (c.id === refreshed.id ? refreshed : c)));
      db.appendAuditLog({
        actor: "Owner",
        category: "permission",
        action: "Blocked Stale Knowledge Conflict Resolution",
        detail: `Refused ${input.resolution} on "${target.relativePath}" because file(s) changed on disk after conflict detection.`,
      });
      const changedSides = [
        primaryChangedSinceConflict ? "primary Obsidian vault" : null,
        secondaryChangedSinceConflict ? "backup folder" : null,
      ]
        .filter(Boolean)
        .join(" and ");
      throw new Error(
        `Conflict "${target.relativePath}" is stale: the ${changedSides} file changed after conflict detection. Conflict hashes have been refreshed — inspect again so recent edits are not overwritten.`,
      );
    }

    if (input.resolution === "keep_primary") {
      mkdirSync(path.dirname(b), { recursive: true });
      copyFileSync(p, b);
      manifest[target.relativePath] = currentPrimaryHash ?? sha256File(p);
    } else if (input.resolution === "keep_secondary") {
      mkdirSync(path.dirname(p), { recursive: true });
      copyFileSync(b, p);
      manifest[target.relativePath] = currentSecondaryHash ?? sha256File(b);
    }
  } else if (input.resolution !== "dismiss") {
    throw new Error(
      "Both Obsidian vault path and backup target path must be configured to apply keep_primary or keep_secondary resolution.",
    );
  }

  const nextStatus: KnowledgeSyncConflict["status"] =
    input.resolution === "keep_primary"
      ? "resolved_keep_primary"
      : input.resolution === "keep_secondary"
        ? "resolved_keep_secondary"
        : "dismissed";

  const updated: KnowledgeSyncConflict = {
    ...target,
    status: nextStatus,
    resolvedAt: new Date().toISOString(),
  };
  db.saveKnowledgeSyncConflicts(conflicts.map((c) => (c.id === updated.id ? updated : c)));
  db.saveKnowledgeSyncManifest(manifest);
  db.appendAuditLog({
    actor: "Owner",
    category: "permission",
    action: "Resolve Knowledge Conflict",
    detail: `Resolved conflict on "${target.relativePath}" via ${input.resolution}`,
  });
  return updated;
}
