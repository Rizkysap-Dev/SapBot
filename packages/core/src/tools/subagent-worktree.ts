import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export interface SubagentWorktreeHandle {
  repoRoot: string;
  worktreePath: string;
  branchName: string;
  baseCommit: string;
}

export interface SubagentWorktreeFinalizeResult {
  worktreePath: string;
  branchName: string;
  kept: boolean;
  hasUncommittedChanges: boolean;
  commitCount: number;
  inspectionFailed?: boolean;
}

function buildNonInteractiveGitEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
    LC_ALL: "C",
  };
}

function runGit(cwd: string, args: string[], timeoutMs = 15_000): string {
  return execFileSync("git", args, {
    cwd,
    env: buildNonInteractiveGitEnv(),
    encoding: "utf8",
    timeout: timeoutMs,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/**
 * Resolves the git top-level repository containing `workspacePath` (returns `null` when not a git repo).
 */
export function resolveGitRepoRoot(workspacePath: string): string | null {
  if (!workspacePath || !existsSync(workspacePath)) return null;
  try {
    const top = runGit(workspacePath, ["rev-parse", "--show-toplevel"]);
    return top || null;
  } catch {
    return null;
  }
}

/**
 * Creates an isolated temporary git worktree + branch for parallel coding subagents so
 * concurrent delegations do not clobber each other's uncommitted changes.
 */
export function prepareSubagentWorktree(
  baseWorkspacePath: string,
  labelSlug = "task",
): SubagentWorktreeHandle | null {
  const repoRoot = resolveGitRepoRoot(baseWorkspacePath);
  if (!repoRoot) return null;

  let baseCommit: string;
  try {
    baseCommit = runGit(repoRoot, ["rev-parse", "HEAD"]);
  } catch {
    return null;
  }

  const safeSlug =
    labelSlug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "task";
  const shortId = randomUUID().slice(0, 8);
  const worktreesBase = path.join(repoRoot, ".sapbot-worktrees");
  mkdirSync(worktreesBase, { recursive: true });

  const worktreePath = path.join(worktreesBase, `${safeSlug}-${shortId}`);
  const branchName = `sapbot/subagent-${safeSlug}-${shortId}`;

  runGit(repoRoot, ["worktree", "add", "-b", branchName, worktreePath, baseCommit], 30_000);
  return {
    repoRoot,
    worktreePath,
    branchName,
    baseCommit,
  };
}

/**
 * Cleans up clean no-op subagent worktrees automatically, while retaining dirty or
 * committed worktrees & branches so edits are never silently discarded.
 */
export function finalizeSubagentWorktree(handle: SubagentWorktreeHandle): SubagentWorktreeFinalizeResult {
  let hasUncommittedChanges = false;
  let commitCount = 0;

  try {
    const statusOut = runGit(handle.worktreePath, ["status", "--porcelain"]);
    hasUncommittedChanges = statusOut.length > 0;
    const revOut = runGit(handle.worktreePath, ["rev-list", "--count", `${handle.baseCommit}..HEAD`]);
    commitCount = Number.parseInt(revOut, 10) || 0;
  } catch {
    // Preserve worktree on inspection error rather than deleting potential edits
    return {
      worktreePath: handle.worktreePath,
      branchName: handle.branchName,
      kept: true,
      hasUncommittedChanges: false,
      commitCount: 0,
      inspectionFailed: true,
    };
  }

  if (!hasUncommittedChanges && commitCount === 0) {
    try {
      runGit(handle.repoRoot, ["worktree", "remove", "--force", handle.worktreePath], 20_000);
    } catch {
      return {
        worktreePath: handle.worktreePath,
        branchName: handle.branchName,
        kept: true,
        hasUncommittedChanges: false,
        commitCount: 0,
      };
    }
    try {
      runGit(handle.repoRoot, ["branch", "-D", handle.branchName]);
    } catch {
      // Ignore branch cleanup failure once worktree is removed
    }
    return {
      worktreePath: handle.worktreePath,
      branchName: handle.branchName,
      kept: false,
      hasUncommittedChanges: false,
      commitCount: 0,
    };
  }

  return {
    worktreePath: handle.worktreePath,
    branchName: handle.branchName,
    kept: true,
    hasUncommittedChanges,
    commitCount,
  };
}
