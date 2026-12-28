import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  SubagentWorktreeDiffResult,
  SubagentWorktreeMergeResult,
  SubagentWorktreeSummary,
} from "@sapbot/contracts";
import { KeyedQueue } from "../runtime/resource-guards.js";

const SUBAGENT_BRANCH_PREFIX = "sapbot/subagent-";
const MAX_WORKTREE_DIFF_CHARS = 250_000;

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

const worktreeMutations = new KeyedQueue();
const execFileAsync = promisify(execFile);
async function runGit(cwd: string, args: string[], timeoutMs = 15_000): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    env: buildNonInteractiveGitEnv(),
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    killSignal: "SIGKILL",
  });
  return stdout.trim();
}

/**
 * Resolves the git top-level repository containing `workspacePath` (returns `null` when not a git repo).
 */
export async function resolveGitRepoRoot(workspacePath: string): Promise<string | null> {
  if (!workspacePath) return null;
  try {
    const top = await runGit(workspacePath, ["rev-parse", "--show-toplevel"]);
    return top || null;
  } catch {
    return null;
  }
}

/**
 * Creates an isolated temporary git worktree + branch for parallel coding subagents so
 * concurrent delegations do not clobber each other's uncommitted changes.
 */
export async function prepareSubagentWorktree(
  baseWorkspacePath: string,
  labelSlug = "task",
): Promise<SubagentWorktreeHandle | null> {
  const repoRoot = await resolveGitRepoRoot(baseWorkspacePath);
  if (!repoRoot) return null;

  let baseCommit: string;
  try {
    baseCommit = await runGit(repoRoot, ["rev-parse", "HEAD"]);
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
  await mkdir(worktreesBase, { recursive: true });

  const worktreePath = path.join(worktreesBase, `${safeSlug}-${shortId}`);
  const branchName = `sapbot/subagent-${safeSlug}-${shortId}`;

  await runGit(repoRoot, ["worktree", "add", "-b", branchName, worktreePath, baseCommit], 30_000);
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
export async function finalizeSubagentWorktree(
  handle: SubagentWorktreeHandle,
): Promise<SubagentWorktreeFinalizeResult> {
  let hasUncommittedChanges = false;
  let commitCount = 0;

  try {
    const statusOut = await runGit(handle.worktreePath, ["status", "--porcelain"]);
    hasUncommittedChanges = statusOut.length > 0;
    const revOut = await runGit(handle.worktreePath, ["rev-list", "--count", `${handle.baseCommit}..HEAD`]);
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
      await runGit(handle.repoRoot, ["worktree", "remove", "--force", handle.worktreePath], 20_000);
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
      await runGit(handle.repoRoot, ["branch", "-D", handle.branchName]);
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

function assertSubagentBranchName(branchName: string): string {
  const clean = branchName.trim();
  if (!clean.startsWith(SUBAGENT_BRANCH_PREFIX) || !/^[a-z0-9/_-]+$/i.test(clean)) {
    throw new Error(`Invalid subagent worktree branch: "${branchName}"`);
  }
  return clean;
}

/**
 * Lists all retained SapBot subagent git worktrees (`sapbot/subagent-*`) for the git repo
 * containing `workspacePath`.
 */
export async function listSubagentWorktrees(workspacePath: string): Promise<SubagentWorktreeSummary[]> {
  const repoRoot = await resolveGitRepoRoot(workspacePath);
  if (!repoRoot) return [];

  let porcelain = "";
  try {
    porcelain = await runGit(repoRoot, ["worktree", "list", "--porcelain"]);
  } catch {
    return [];
  }

  const entries: Array<{ worktreePath: string; headCommit: string; branchName: string }> = [];
  let curPath = "";
  let curHead = "";
  let curBranch = "";

  const flush = () => {
    if (curPath && curBranch.startsWith(SUBAGENT_BRANCH_PREFIX)) {
      entries.push({ worktreePath: curPath, headCommit: curHead, branchName: curBranch });
    }
    curPath = "";
    curHead = "";
    curBranch = "";
  };

  for (const rawLine of porcelain.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    if (line.startsWith("worktree ")) {
      curPath = line.slice("worktree ".length).trim();
    } else if (line.startsWith("HEAD ")) {
      curHead = line.slice("HEAD ".length).trim();
    } else if (line.startsWith("branch refs/heads/")) {
      curBranch = line.slice("branch refs/heads/".length).trim();
    }
  }
  flush();

  const summaries: SubagentWorktreeSummary[] = [];
  for (const entry of entries) {
    if (
      !(await access(entry.worktreePath).then(
        () => true,
        () => false,
      ))
    )
      continue;
    let hasUncommittedChanges = false;
    let commitCount = 0;
    const changedSet = new Set<string>();

    try {
      const statusOut = await runGit(entry.worktreePath, ["status", "--porcelain"]);
      hasUncommittedChanges = statusOut.length > 0;
      for (const sLine of statusOut.split(/\r?\n/)) {
        const file = sLine.slice(3).trim();
        if (file) changedSet.add(file);
      }
    } catch {
      // ignore status error
    }
    try {
      const revOut = await runGit(repoRoot, ["rev-list", "--count", `HEAD..${entry.branchName}`]);
      commitCount = Number.parseInt(revOut, 10) || 0;
    } catch {
      commitCount = 0;
    }
    try {
      const diffNames = await runGit(repoRoot, ["diff", "--name-only", `HEAD...${entry.branchName}`]);
      for (const f of diffNames.split(/\r?\n/)) {
        if (f.trim()) changedSet.add(f.trim());
      }
    } catch {
      // ignore diff name error
    }

    summaries.push({
      repoRoot,
      worktreePath: entry.worktreePath,
      branchName: entry.branchName,
      headCommit: entry.headCommit,
      commitCount,
      hasUncommittedChanges,
      changedFiles: [...changedSet].slice(0, 200),
    });
  }

  return summaries;
}

/**
 * Returns the full unified diff (committed + uncommitted changes) for a retained subagent worktree.
 */
export async function getSubagentWorktreeDiff(
  workspacePath: string,
  branchName: string,
): Promise<SubagentWorktreeDiffResult> {
  const safeBranch = assertSubagentBranchName(branchName);
  const worktrees = await listSubagentWorktrees(workspacePath);
  const target = worktrees.find((w) => w.branchName === safeBranch);
  if (!target) {
    throw new Error(`Subagent worktree "${safeBranch}" not found.`);
  }

  const sections: string[] = [];
  try {
    const committedDiff = await runGit(target.repoRoot, ["diff", "-U3", `HEAD...${safeBranch}`]);
    if (committedDiff) sections.push(committedDiff);
  } catch {
    // ignore if no committed diff
  }

  if (target.hasUncommittedChanges) {
    try {
      const trackedDirty = await runGit(target.worktreePath, ["diff", "-U3", "HEAD"]);
      if (trackedDirty) sections.push(trackedDirty);
      const untrackedRaw = await runGit(target.worktreePath, ["ls-files", "--others", "--exclude-standard"]);
      for (const rel of untrackedRaw.split(/\r?\n/).filter(Boolean).slice(0, 30)) {
        try {
          await runGit(target.worktreePath, ["diff", "--no-index", "-U3", "/dev/null", rel], 10_000);
        } catch (err: unknown) {
          const out =
            err && typeof err === "object" && "stdout" in err && typeof err.stdout === "string"
              ? err.stdout.trim()
              : "";
          if (out) sections.push(out);
        }
      }
    } catch {
      // ignore uncommitted diff failure
    }
  }

  const combined = sections.join("\n\n");
  const truncated = combined.length > MAX_WORKTREE_DIFF_CHARS;
  return {
    branchName: safeBranch,
    worktreePath: target.worktreePath,
    diff: truncated
      ? `${combined.slice(0, MAX_WORKTREE_DIFF_CHARS)}\n\n... (diff truncated at 250KB)`
      : combined,
    truncated,
    changedFiles: target.changedFiles,
  };
}

/**
 * Merges a retained subagent worktree branch into the current workspace branch, committing
 * any uncommitted worktree edits onto the subagent branch first. Automatically aborts cleanly
 * if merge conflicts occur, and cleans up the worktree & branch after a clean merge.
 */
export async function mergeSubagentWorktree(
  workspacePath: string,
  branchName: string,
): Promise<SubagentWorktreeMergeResult> {
  const root = await resolveGitRepoRoot(workspacePath);
  return worktreeMutations.run(root ?? workspacePath, async () => {
    const safeBranch = assertSubagentBranchName(branchName);
    const worktrees = await listSubagentWorktrees(workspacePath);
    const target = worktrees.find((w) => w.branchName === safeBranch);
    if (!target) {
      throw new Error(`Subagent worktree "${safeBranch}" not found.`);
    }

    if (target.hasUncommittedChanges) {
      await runGit(target.worktreePath, ["add", "-A"]);
      await runGit(target.worktreePath, [
        "-c",
        "user.name=SapBot Subagent",
        "-c",
        "user.email=365882615+sapbot-ai@users.noreply.github.com",
        "commit",
        "-m",
        `chore(subagent): snapshot worktree changes on ${safeBranch}`,
      ]);
    }

    try {
      await runGit(
        target.repoRoot,
        [
          "-c",
          "user.name=SapBot Owner",
          "-c",
          "user.email=365882615+sapbot-ai@users.noreply.github.com",
          "merge",
          "--no-ff",
          "-m",
          `Merge subagent branch ${safeBranch}`,
          safeBranch,
        ],
        30_000,
      );
    } catch (err) {
      let conflictedFiles: string[] = [];
      try {
        const unmerged = await runGit(target.repoRoot, ["diff", "--name-only", "--diff-filter=U"]);
        conflictedFiles = unmerged.split(/\r?\n/).filter(Boolean);
      } catch {
        // ignore
      }
      try {
        await runGit(target.repoRoot, ["merge", "--abort"]);
      } catch {
        // ignore
      }
      return {
        merged: false,
        branchName: safeBranch,
        message:
          conflictedFiles.length > 0
            ? `Merge aborted due to conflicts in: ${conflictedFiles.join(", ")}`
            : err instanceof Error
              ? err.message
              : "Merge failed",
        conflictedFiles,
      };
    }

    try {
      await runGit(target.repoRoot, ["worktree", "remove", "--force", target.worktreePath], 20_000);
    } catch {
      // non-fatal cleanup warning
    }
    try {
      await runGit(target.repoRoot, ["branch", "-D", safeBranch]);
    } catch {
      // non-fatal cleanup warning
    }

    return {
      merged: true,
      branchName: safeBranch,
      message: `Merged "${safeBranch}" into workspace and cleaned up worktree.`,
      conflictedFiles: [],
    };
  });
}

/**
 * Discards a retained subagent worktree and deletes its temporary `sapbot/subagent-*` branch.
 */
export async function discardSubagentWorktree(workspacePath: string, branchName: string): Promise<boolean> {
  const root = await resolveGitRepoRoot(workspacePath);
  return worktreeMutations.run(root ?? workspacePath, async () => {
    const safeBranch = assertSubagentBranchName(branchName);
    const worktrees = await listSubagentWorktrees(workspacePath);
    const target = worktrees.find((w) => w.branchName === safeBranch);
    if (!target) return false;

    await runGit(target.repoRoot, ["worktree", "remove", "--force", target.worktreePath], 20_000);
    try {
      await runGit(target.repoRoot, ["branch", "-D", safeBranch]);
    } catch {
      // ignore if branch already deleted
    }
    return true;
  });
}
