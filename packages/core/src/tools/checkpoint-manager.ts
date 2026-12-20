import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  CheckpointChangedFile,
  CheckpointDiffResult,
  CheckpointFileStatus,
  RestoreCheckpointResult,
  TurnCheckpoint,
} from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";

const execFileAsync = promisify(execFile);

const MAX_FILES_RECORDED = 500;
const DEFAULT_MAX_PER_WORKSPACE = 50;
const DEFAULT_MAX_AGE_DAYS = 30;
const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;

const SHADOW_EXCLUDE_PATTERNS = [
  "# SapBot shadow checkpoint exclusions (never modifies project .gitignore)",
  ".git/",
  "**/.git/",
  "node_modules/",
  "**/node_modules/",
  "dist/",
  "**/dist/",
  "out/",
  "build/",
  ".next/",
  ".turbo/",
  ".venv/",
  "venv/",
  "__pycache__/",
  ".sapbot/",
  "secrets/",
  ".env",
  ".env.*",
  "!.env.example",
  "*.sqlite",
  "*.sqlite-wal",
  "*.sqlite-shm",
  "*.db",
  "*.vault-key",
  "*.pem",
  "*.key",
  "*.p12",
].join("\n");

interface PendingTurnSnapshot {
  workspacePath: string;
  workspaceHash: string;
  preTreeHash: string;
}

export interface ShadowCheckpointManagerOptions {
  db: SapBotDatabase;
  checkpointsRoot: string;
  maxPerWorkspace?: number;
  maxAgeDays?: number;
}

function hashWorkspacePath(workspacePath: string): string {
  return createHash("sha256").update(workspacePath).digest("hex").slice(0, 16);
}

function resolveRealSafeWorkspace(rawWorkspacePath: string): string | null {
  const trimmed = rawWorkspacePath.trim();
  if (!trimmed || !existsSync(trimmed)) return null;
  let realWorkspace: string;
  try {
    realWorkspace = realpathSync(trimmed);
    if (!statSync(realWorkspace).isDirectory()) return null;
  } catch {
    return null;
  }

  const parsedRoot = path.parse(realWorkspace).root;
  if (realWorkspace === parsedRoot) return null;

  let realHome: string | null = null;
  try {
    realHome = realpathSync(os.homedir());
  } catch {
    realHome = path.resolve(os.homedir());
  }
  if (realWorkspace === realHome) return null;
  if (realWorkspace === "/Users" || realWorkspace === "/home") return null;

  return realWorkspace;
}

function buildGitEnv(indexFile?: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    LC_ALL: "C",
    GIT_AUTHOR_NAME: "SapBot Checkpoint",
    GIT_AUTHOR_EMAIL: "365882615+sapbot-ai@users.noreply.github.com",
    GIT_COMMITTER_NAME: "SapBot Checkpoint",
    GIT_COMMITTER_EMAIL: "365882615+sapbot-ai@users.noreply.github.com",
    ...(indexFile ? { GIT_INDEX_FILE: indexFile } : {}),
  };
}

function parseNullDelimitedDiff(
  rawStdout: string,
  maxFiles: number = MAX_FILES_RECORDED,
): CheckpointChangedFile[] {
  if (!rawStdout) return [];
  const tokens = rawStdout.split("\0");
  const changed: CheckpointChangedFile[] = [];
  let idx = 0;

  while (idx < tokens.length && changed.length < maxFiles) {
    const statusRaw = tokens[idx++] ?? "";
    if (!statusRaw) break;
    const code = statusRaw[0];
    if (code === "R" || code === "C") {
      const oldPath = tokens[idx++] ?? "";
      const newPath = tokens[idx++] ?? "";
      if (code === "R" && oldPath) {
        changed.push({ path: oldPath, status: "deleted" });
      }
      if (newPath && changed.length < maxFiles) {
        changed.push({ path: newPath, status: "added" });
      }
      continue;
    }

    const filePath = tokens[idx++] ?? "";
    if (!filePath) continue;
    let status: CheckpointFileStatus = "modified";
    if (code === "A") status = "added";
    else if (code === "D") status = "deleted";
    changed.push({ path: filePath, status });
  }

  return changed;
}

/**
 * Manages automatic shadow Git workspace snapshots outside project `.git/` repos
 * so users can safely inspect and undo file mutations made by an agent turn.
 */
export class ShadowCheckpointManager {
  readonly #db: SapBotDatabase;
  readonly #checkpointsRoot: string;
  readonly #storeDir: string;
  readonly #indexesDir: string;
  readonly #maxPerWorkspace: number;
  readonly #maxAgeDays: number;
  readonly #pendingTurns = new Map<string, PendingTurnSnapshot>();
  readonly #workspaceLocks = new Map<string, Promise<void>>();
  #storeInitialized = false;

  constructor(options: ShadowCheckpointManagerOptions) {
    this.#db = options.db;
    this.#checkpointsRoot = path.resolve(options.checkpointsRoot);
    this.#storeDir = path.join(this.#checkpointsRoot, "store");
    this.#indexesDir = path.join(this.#checkpointsRoot, "indexes");
    this.#maxPerWorkspace = Math.max(5, options.maxPerWorkspace ?? DEFAULT_MAX_PER_WORKSPACE);
    this.#maxAgeDays = Math.max(1, options.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS);
  }

  get storeDir(): string {
    return this.#storeDir;
  }

  async #withWorkspaceLock<T>(workspaceHash: string, fn: () => Promise<T>): Promise<T> {
    const prior = this.#workspaceLocks.get(workspaceHash) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prior.then(() => next);
    this.#workspaceLocks.set(workspaceHash, tail);
    await prior;
    try {
      return await fn();
    } finally {
      release();
      if (this.#workspaceLocks.get(workspaceHash) === tail) {
        this.#workspaceLocks.delete(workspaceHash);
      }
    }
  }

  async #runGit(
    args: readonly string[],
    options: {
      cwd?: string;
      indexFile?: string;
      input?: string;
      allowNonZero?: boolean;
    } = {},
  ): Promise<string> {
    try {
      if (options.input !== undefined) {
        return await new Promise<string>((resolve, reject) => {
          const child = spawn("git", [...args], {
            cwd: options.cwd ?? this.#storeDir,
            env: buildGitEnv(options.indexFile),
            stdio: ["pipe", "pipe", "pipe"],
          });
          let stdout = "";
          let stderr = "";
          const timer = setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error(`git ${args[0] ?? ""} timed out after ${GIT_TIMEOUT_MS}ms`));
          }, GIT_TIMEOUT_MS);
          child.stdout.on("data", (chunk: Buffer) => {
            stdout += chunk.toString("utf8");
          });
          child.stderr.on("data", (chunk: Buffer) => {
            stderr += chunk.toString("utf8");
          });
          child.on("error", (err) => {
            clearTimeout(timer);
            reject(err);
          });
          child.on("close", (code) => {
            clearTimeout(timer);
            if (code !== 0 && !options.allowNonZero) {
              reject(new Error(stderr.trim() || `git ${args[0] ?? ""} failed (${code})`));
              return;
            }
            resolve(stdout);
          });
          child.stdin.end(options.input);
        });
      }

      const { stdout } = await execFileAsync("git", [...args], {
        cwd: options.cwd ?? this.#storeDir,
        env: buildGitEnv(options.indexFile),
        encoding: "utf8",
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
      });
      return stdout;
    } catch (err) {
      if (options.allowNonZero) {
        return "";
      }
      throw err;
    }
  }

  async #ensureStoreInitialized(): Promise<void> {
    if (this.#storeInitialized && existsSync(path.join(this.#storeDir, "HEAD"))) {
      return;
    }
    mkdirSync(this.#storeDir, { recursive: true });
    mkdirSync(this.#indexesDir, { recursive: true });
    if (!existsSync(path.join(this.#storeDir, "HEAD"))) {
      await this.#runGit(["init", "--bare", this.#storeDir], { cwd: this.#checkpointsRoot });
      await this.#runGit(["--git-dir", this.#storeDir, "config", "gc.auto", "0"]);
      await this.#runGit(["--git-dir", this.#storeDir, "config", "core.autocrlf", "false"]);
      await this.#runGit(["--git-dir", this.#storeDir, "config", "core.quotePath", "false"]);
    }
    const infoDir = path.join(this.#storeDir, "info");
    mkdirSync(infoDir, { recursive: true });
    writeFileSync(path.join(infoDir, "exclude"), `${SHADOW_EXCLUDE_PATTERNS}\n`, "utf8");
    this.#storeInitialized = true;
  }

  async #captureWorkspaceTree(workspacePath: string, workspaceHash: string): Promise<string> {
    await this.#ensureStoreInitialized();
    const indexFile = path.join(this.#indexesDir, workspaceHash);
    const excludeFile = path.join(this.#storeDir, "info", "exclude");
    const commonArgs = [
      "--git-dir",
      this.#storeDir,
      "--work-tree",
      workspacePath,
      "-c",
      `core.excludesFile=${excludeFile}`,
    ];
    await this.#runGit([...commonArgs, "add", "-A", "--", "."], {
      cwd: workspacePath,
      indexFile,
    });
    const treeHash = (
      await this.#runGit([...commonArgs, "write-tree"], {
        cwd: workspacePath,
        indexFile,
      })
    ).trim();
    if (!/^[a-f0-9]{40}$/i.test(treeHash)) {
      throw new Error(`Invalid shadow checkpoint tree hash: ${treeHash}`);
    }
    return treeHash;
  }

  async #anchorCheckpointCommits(
    workspaceHash: string,
    checkpointId: string,
    preTreeHash: string,
    postTreeHash: string,
  ): Promise<void> {
    const preCommit = (
      await this.#runGit([
        "--git-dir",
        this.#storeDir,
        "commit-tree",
        preTreeHash,
        "-m",
        `sapbot-pre ${checkpointId}`,
      ])
    ).trim();
    const postCommit = (
      await this.#runGit([
        "--git-dir",
        this.#storeDir,
        "commit-tree",
        postTreeHash,
        "-p",
        preCommit,
        "-m",
        `sapbot-post ${checkpointId}`,
      ])
    ).trim();
    await this.#runGit([
      "--git-dir",
      this.#storeDir,
      "update-ref",
      `refs/sapbot/${workspaceHash}/${checkpointId}`,
      postCommit,
    ]);
  }

  async #diffTrees(
    fromTree: string,
    toTree: string,
    maxFiles: number = MAX_FILES_RECORDED,
  ): Promise<CheckpointChangedFile[]> {
    const raw = await this.#runGit([
      "--git-dir",
      this.#storeDir,
      "diff-tree",
      "--no-commit-id",
      "-r",
      "-z",
      "--name-status",
      "--no-renames",
      fromTree,
      toTree,
    ]);
    return parseNullDelimitedDiff(raw, maxFiles);
  }

  /**
   * Captures the workspace snapshot once per turn before the first mutating action.
   * Subsequent calls with the same `runKey` in the same turn are no-ops.
   */
  async ensurePreTurnSnapshot(runKey: string, rawWorkspacePath: string): Promise<boolean> {
    if (!runKey || this.#pendingTurns.has(runKey)) {
      return this.#pendingTurns.has(runKey);
    }
    const workspacePath = resolveRealSafeWorkspace(rawWorkspacePath);
    if (!workspacePath) return false;
    const workspaceHash = hashWorkspacePath(workspacePath);
    return await this.#withWorkspaceLock(workspaceHash, async () => {
      if (this.#pendingTurns.has(runKey)) return true;
      try {
        const preTreeHash = await this.#captureWorkspaceTree(workspacePath, workspaceHash);
        this.#pendingTurns.set(runKey, { workspacePath, workspaceHash, preTreeHash });
        return true;
      } catch {
        return false;
      }
    });
  }

  /**
   * Discards an active pre-turn snapshot without persisting anything (e.g. if message row vanished).
   */
  discardPendingSnapshot(runKey: string): void {
    this.#pendingTurns.delete(runKey);
  }

  /**
   * Compares post-turn workspace state to the pre-turn snapshot and persists a
   * `TurnCheckpoint` row only when at least one non-excluded file actually changed.
   */
  async finalizeTurnCheckpoint(params: {
    runKey: string;
    threadId: string;
    messageId: string;
    agentId: string;
  }): Promise<TurnCheckpoint | null> {
    const pending = this.#pendingTurns.get(params.runKey);
    if (!pending) return null;
    this.#pendingTurns.delete(params.runKey);

    if (!existsSync(pending.workspacePath)) return null;

    return await this.#withWorkspaceLock(pending.workspaceHash, async () => {
      const postTreeHash = await this.#captureWorkspaceTree(pending.workspacePath, pending.workspaceHash);
      if (postTreeHash === pending.preTreeHash) {
        return null;
      }

      const filesChanged = await this.#diffTrees(pending.preTreeHash, postTreeHash);
      if (filesChanged.length === 0) {
        return null;
      }

      const checkpointId = randomUUID();
      await this.#anchorCheckpointCommits(
        pending.workspaceHash,
        checkpointId,
        pending.preTreeHash,
        postTreeHash,
      );

      const saved = this.#db.insertTurnCheckpoint({
        id: checkpointId,
        workspacePath: pending.workspacePath,
        threadId: params.threadId,
        messageId: params.messageId,
        agentId: params.agentId,
        preTreeHash: pending.preTreeHash,
        postTreeHash,
        filesChanged,
        restoredAt: null,
        restoredSafetyCheckpointId: null,
      });

      await this.#pruneWorkspaceCheckpointsLocked(pending.workspacePath, pending.workspaceHash);
      return saved;
    });
  }

  async previewCheckpoint(checkpointId: string) {
    const target = this.#db.getTurnCheckpoint(checkpointId);
    if (!target) throw new Error("Checkpoint not found.");
    const path = resolveRealSafeWorkspace(target.workspacePath);
    if (!path) throw new Error("Checkpoint workspace unavailable.");
    const hash = hashWorkspacePath(path);
    return this.#withWorkspaceLock(hash, async () => {
      await this.#ensureStoreInitialized();
      const tree = await this.#captureWorkspaceTree(path, hash);
      const files = await this.#diffTrees(tree, target.preTreeHash, Number.POSITIVE_INFINITY);
      return { tree, count: files.length };
    });
  }
  /**
   * Restores the workspace back to the checkpoint's pre-turn tree while leaving
   * ignored user secrets (`.env`, `.git`, `node_modules`) untouched, recording a
   * safety checkpoint of the pre-restore state first.
   */
  async restoreCheckpoint(checkpointId: string, expectedTree?: string): Promise<RestoreCheckpointResult> {
    const target = this.#db.getTurnCheckpoint(checkpointId);
    if (!target) {
      throw new Error(`Checkpoint not found: ${checkpointId}`);
    }
    const workspacePath = resolveRealSafeWorkspace(target.workspacePath);
    if (!workspacePath) {
      throw new Error(`Checkpoint workspace directory is missing or invalid: ${target.workspacePath}`);
    }
    const workspaceHash = hashWorkspacePath(workspacePath);

    return await this.#withWorkspaceLock(workspaceHash, async () => {
      await this.#ensureStoreInitialized();
      const currentTreeHash = await this.#captureWorkspaceTree(workspacePath, workspaceHash);
      if (expectedTree && expectedTree !== currentTreeHash)
        throw new Error("Workspace changed since preview. Review the restore again.");
      // Never truncate the restore plan at MAX_FILES_RECORDED so undoing >500 changed files is complete.
      const restorePlan = await this.#diffTrees(
        currentTreeHash,
        target.preTreeHash,
        Number.POSITIVE_INFINITY,
      );

      if (restorePlan.length === 0) {
        const updated =
          this.#db.markTurnCheckpointRestored(checkpointId, null) ??
          this.#db.getTurnCheckpoint(checkpointId) ??
          target;
        return {
          checkpoint: updated,
          restoredFiles: [],
          safetyCheckpointId: null,
        };
      }

      // Anchor a pre-restore safety snapshot before touching workspace files AND persist it in turn_checkpoints
      // so the undo operation itself can be restored via restoreCheckpoint(safetyCheckpointId).
      let safetyCheckpointId: string | null = null;
      if (currentTreeHash !== target.preTreeHash) {
        safetyCheckpointId = randomUUID();
        await this.#anchorCheckpointCommits(
          workspaceHash,
          safetyCheckpointId,
          currentTreeHash,
          target.preTreeHash,
        );
        this.#db.insertTurnCheckpoint({
          id: safetyCheckpointId,
          workspacePath,
          threadId: target.threadId,
          messageId: target.messageId,
          agentId: target.agentId,
          preTreeHash: currentTreeHash,
          postTreeHash: target.preTreeHash,
          filesChanged: restorePlan.slice(0, MAX_FILES_RECORDED),
          restoredAt: null,
          restoredSafetyCheckpointId: null,
        });
      }

      const applyTree = async (treeHash: string, restorePlan: CheckpointChangedFile[]) => {
        const filesToDelete: string[] = [];
        const filesToCheckout: string[] = [];
        for (const entry of restorePlan) {
          const resolved = path.resolve(workspacePath, entry.path);
          const rel = path.relative(workspacePath, resolved);
          if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
            continue;
          }
          if (entry.status === "deleted") {
            filesToDelete.push(entry.path);
          } else {
            filesToCheckout.push(entry.path);
          }
        }

        for (const relPath of filesToDelete) {
          const absPath = path.resolve(workspacePath, relPath);
          if (existsSync(absPath)) {
            rmSync(absPath, { force: true });
          }
        }

        if (filesToCheckout.length > 0) {
          const tempIndex = path.join(this.#indexesDir, `${workspaceHash}.restore`);
          try {
            await this.#runGit(["--git-dir", this.#storeDir, "read-tree", treeHash], {
              cwd: workspacePath,
              indexFile: tempIndex,
            });
            await this.#runGit(
              [
                "--git-dir",
                this.#storeDir,
                "--work-tree",
                workspacePath,
                "checkout-index",
                "-f",
                "--stdin",
                "-z",
              ],
              {
                cwd: workspacePath,
                indexFile: tempIndex,
                input: `${filesToCheckout.join("\0")}\0`,
              },
            );
          } finally {
            rmSync(tempIndex, { force: true });
          }
        }
      };
      try {
        await applyTree(target.preTreeHash, restorePlan);
      } catch (error) {
        try {
          const partial = await this.#captureWorkspaceTree(workspacePath, workspaceHash);
          await applyTree(
            currentTreeHash,
            await this.#diffTrees(partial, currentTreeHash, Number.POSITIVE_INFINITY),
          );
        } catch (rollback) {
          throw new AggregateError(
            [error, rollback],
            `Restore and rollback failed. Safety checkpoint: ${safetyCheckpointId}`,
          );
        }
        throw error;
      }
      await this.#captureWorkspaceTree(workspacePath, workspaceHash);
      const updated =
        this.#db.markTurnCheckpointRestored(checkpointId, safetyCheckpointId) ??
        this.#db.getTurnCheckpoint(checkpointId) ??
        target;

      this.#db.appendAuditLog({
        actor: "Owner",
        category: "permission",
        action: "Restore Turn Checkpoint",
        detail: `Restored checkpoint ${checkpointId} (${restorePlan.length} file changes reverted in ${workspacePath})`,
      });

      return {
        checkpoint: updated,
        restoredFiles: restorePlan,
        safetyCheckpointId,
      };
    });
  }

  /**
   * Computes a unified Git diff between a checkpoint's preTreeHash and postTreeHash
   * directly from the shadow Git store without touching the live workspace.
   */
  async getCheckpointDiff(checkpointId: string, filePath?: string): Promise<CheckpointDiffResult> {
    const target = this.#db.getTurnCheckpoint(checkpointId);
    if (!target) {
      throw new Error(`Checkpoint not found: "${checkpointId}"`);
    }
    const MAX_DIFF_CHARS = 250_000;
    await this.#ensureStoreInitialized();
    const args = ["--git-dir", this.#storeDir, "diff", "-U3", target.preTreeHash, target.postTreeHash];
    if (filePath?.trim()) {
      args.push("--", filePath.trim());
    }
    const rawDiff = await this.#runGit(args, { allowNonZero: true });
    const truncated = rawDiff.length > MAX_DIFF_CHARS;
    return {
      checkpointId: target.id,
      workspacePath: target.workspacePath,
      diff: truncated ? `${rawDiff.slice(0, MAX_DIFF_CHARS)}\n\n... (diff truncated at 250KB)` : rawDiff,
      truncated,
      filesChanged: target.filesChanged,
    };
  }

  async #pruneWorkspaceCheckpointsLocked(workspacePath: string, workspaceHash: string): Promise<number> {
    const all = this.#db.listWorkspaceCheckpoints(workspacePath, 500);
    if (all.length === 0) return 0;

    const cutoffMs = Date.now() - this.#maxAgeDays * 86_400_000;
    const toDelete: TurnCheckpoint[] = [];
    for (let i = 0; i < all.length; i += 1) {
      const cp = all[i];
      if (!cp) continue;
      const createdMs = Date.parse(cp.createdAt);
      const overMaxCount = i >= this.#maxPerWorkspace;
      const expired = Number.isFinite(createdMs) && createdMs < cutoffMs;
      if (overMaxCount || expired) {
        toDelete.push(cp);
      }
    }
    if (toDelete.length === 0) return 0;

    for (const cp of toDelete) {
      await this.#runGit(
        ["--git-dir", this.#storeDir, "update-ref", "-d", `refs/sapbot/${workspaceHash}/${cp.id}`],
        { allowNonZero: true },
      );
    }
    return this.#db.deleteTurnCheckpointsByIds(toDelete.map((cp) => cp.id));
  }
}
