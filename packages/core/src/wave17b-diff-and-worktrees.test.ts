import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { ShadowCheckpointManager } from "./tools/checkpoint-manager.js";
import {
  discardSubagentWorktree,
  getSubagentWorktreeDiff,
  listSubagentWorktrees,
  mergeSubagentWorktree,
  prepareSubagentWorktree,
} from "./tools/subagent-worktree.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initTempGitRepo(dir: string): void {
  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
      encoding: "utf8",
    });
  git(["init", "-b", "main"]);
  writeFileSync(path.join(dir, "app.ts"), "export const version = 1;\n", "utf8");
  git(["add", "."]);
  git(["commit", "-m", "initial"]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 17B — Visual Diff Viewer APIs (Checkpoints & Subagent Git Worktrees)", () => {
  it("computes real unified diffs from ShadowCheckpointManager without touching workspace files", async () => {
    const dir = makeTempDir("sapbot-wave17b-cp-");
    const workspaceDir = path.join(dir, "workspace");
    const checkpointsRoot = path.join(dir, "checkpoints");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));

    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Coder",
        role: "Engineer",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: workspaceDir,
        permissionMode: "turbo",
      });
      const wm = new WorkspaceManager(path.join(dir, "wm"));
      wm.ensureAgentWorkspace("coder", agent.id);
      const cpDir = path.join(dir, "repo");
      mkdtempSync(path.join(dir, "tmp-"));
      execFileSync("mkdir", ["-p", cpDir]);
      writeFileSync(path.join(cpDir, "notes.txt"), "alpha\nbeta\n", "utf8");

      const msg = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "assistant",
        content: "Edited files",
        status: "completed",
      });

      const manager = new ShadowCheckpointManager({ db, checkpointsRoot });
      await manager.ensurePreTurnSnapshot(msg.id, cpDir);

      writeFileSync(path.join(cpDir, "notes.txt"), "alpha\nbeta-updated\ngamma\n", "utf8");
      writeFileSync(path.join(cpDir, "added.txt"), "hello world\n", "utf8");

      const cp = await manager.finalizeTurnCheckpoint({
        runKey: msg.id,
        messageId: msg.id,
        threadId: defaultThread.id,
        agentId: agent.id,
      });
      assert.ok(cp);
      assert.equal(cp.filesChanged.length, 2);

      const fullDiff = await manager.getCheckpointDiff(cp.id);
      assert.equal(fullDiff.checkpointId, cp.id);
      assert.equal(fullDiff.truncated, false);
      assert.ok(fullDiff.diff.includes("-beta"));
      assert.ok(fullDiff.diff.includes("+beta-updated"));
      assert.ok(fullDiff.diff.includes("+hello world"));

      const singleFileDiff = await manager.getCheckpointDiff(cp.id, "notes.txt");
      assert.ok(singleFileDiff.diff.includes("+beta-updated"));
      assert.ok(!singleFileDiff.diff.includes("hello world"));
    } finally {
      db.close();
    }
  });

  it("lists, diffs, merges, and discards isolated subagent git worktrees while rejecting non-subagent branches", async () => {
    const repoDir = makeTempDir("sapbot-wave17b-wt-");
    initTempGitRepo(repoDir);

    const wtMerge = await prepareSubagentWorktree(repoDir, "feature-a");
    const wtDiscard = await prepareSubagentWorktree(repoDir, "discard-me");
    assert.ok(wtMerge && wtDiscard);

    writeFileSync(path.join(wtMerge.worktreePath, "app.ts"), "export const version = 2;\n", "utf8");
    writeFileSync(path.join(wtMerge.worktreePath, "helper.ts"), "export const ok = true;\n", "utf8");
    writeFileSync(path.join(wtDiscard.worktreePath, "scratch.txt"), "temp\n", "utf8");

    const listed = await listSubagentWorktrees(repoDir);
    assert.equal(listed.length, 2);
    assert.ok(listed.every((w) => w.branchName.startsWith("sapbot/subagent-")));

    const diffRes = await getSubagentWorktreeDiff(repoDir, wtMerge.branchName);
    assert.ok(diffRes.diff.includes("-export const version = 1;"));
    assert.ok(diffRes.diff.includes("+export const version = 2;"));
    assert.ok(diffRes.diff.includes("+export const ok = true;"));

    // Security check: non-subagent branch names must always be rejected
    await assert.rejects(() => getSubagentWorktreeDiff(repoDir, "main"), /Invalid subagent worktree branch/);
    await assert.rejects(() => discardSubagentWorktree(repoDir, "main"), /Invalid subagent worktree branch/);

    // 1-click merge brings changes into main and cleans up worktree
    const merged = await mergeSubagentWorktree(repoDir, wtMerge.branchName);
    assert.equal(merged.merged, true);
    assert.equal(readFileSync(path.join(repoDir, "app.ts"), "utf8"), "export const version = 2;\n");
    assert.equal(readFileSync(path.join(repoDir, "helper.ts"), "utf8"), "export const ok = true;\n");

    // 1-click discard removes remaining worktree
    const discarded = await discardSubagentWorktree(repoDir, wtDiscard.branchName);
    assert.equal(discarded, true);
    assert.equal((await listSubagentWorktrees(repoDir)).length, 0);
  });

  it("serves /api/checkpoints/:id/diff and /api/agents/:id/worktrees* with Admin PIN enforcement on mutations", async () => {
    const dir = makeTempDir("sapbot-wave17b-http-");
    const repoDir = path.join(dir, "repo");
    execFileSync("mkdir", ["-p", repoDir]);
    initTempGitRepo(repoDir);

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: workspaces, routinePollMs: 0 });
    const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });

    try {
      orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
      server.setAdminPin("246810");
      const { agent } = db.createAgent({
        name: "Git Agent",
        role: "Engineer",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: repoDir,
        permissionMode: "turbo",
      });

      const wt = await prepareSubagentWorktree(repoDir, "http-test");
      assert.ok(wt);
      writeFileSync(path.join(wt.worktreePath, "app.ts"), "export const version = 9;\n", "utf8");

      const info = await server.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const authHeaders = {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      };

      const listRes = await fetch(`${baseUrl}/api/agents/${agent.id}/worktrees`, { headers: authHeaders });
      assert.equal(listRes.status, 200);
      const { worktrees } = (await listRes.json()) as { worktrees: Array<{ branchName: string }> };
      assert.equal(worktrees.length, 1);

      const diffRes = await fetch(
        `${baseUrl}/api/agents/${agent.id}/worktrees/diff?branchName=${encodeURIComponent(wt.branchName)}`,
        { headers: authHeaders },
      );
      assert.equal(diffRes.status, 200);
      const { diff } = (await diffRes.json()) as { diff: { diff: string } };
      assert.ok(diff.diff.includes("+export const version = 9;"));

      // Merging without Admin PIN must fail closed (403)
      const blockedMerge = await fetch(`${baseUrl}/api/agents/${agent.id}/worktrees/merge`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ branchName: wt.branchName }),
      });
      assert.equal(blockedMerge.status, 403);

      // Merging with Admin PIN succeeds
      const allowedMerge = await fetch(`${baseUrl}/api/agents/${agent.id}/worktrees/merge`, {
        method: "POST",
        headers: { ...authHeaders, "x-sapbot-admin-pin": "246810" },
        body: JSON.stringify({ branchName: wt.branchName }),
      });
      assert.equal(allowedMerge.status, 200);
      assert.equal(readFileSync(path.join(repoDir, "app.ts"), "utf8"), "export const version = 9;\n");
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
    }
  });
});
