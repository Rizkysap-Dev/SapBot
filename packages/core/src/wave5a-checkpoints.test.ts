import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { WsServerEvent } from "@sapbot/contracts";
import {
  HostBridgeServer,
  type ProviderDriver,
  ProviderRegistry,
  SapBotDatabase,
  SapBotOrchestrator,
  ShadowCheckpointManager,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for condition after ${timeoutMs}ms`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 5A — Auto Shadow Checkpoints & Undo Turn", () => {
  it("snapshots once per turn without touching user .git, tracks added/modified/deleted, and restores safely preserving .env/node_modules", async () => {
    const root = makeTempDir("sapbot-w5a-ckpt-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const checkpointsDir = path.join(root, "checkpoints");
    const workspace = path.join(root, "project");
    mkdirSync(path.join(workspace, "src"), { recursive: true });
    mkdirSync(path.join(workspace, "node_modules", "pkg"), { recursive: true });

    // Initialize a real git repo in user project so we can assert it stays untouched.
    execFileSync("git", ["init"], { cwd: workspace, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: workspace });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: workspace });

    writeFileSync(path.join(workspace, "src", "app.ts"), "export const v = 1;\n", "utf8");
    writeFileSync(path.join(workspace, "src", "old.ts"), "export const old = true;\n", "utf8");
    writeFileSync(path.join(workspace, ".env"), "SECRET_API_KEY=keep_me\n", "utf8");
    writeFileSync(path.join(workspace, "node_modules", "pkg", "index.js"), "module.exports=1;\n", "utf8");
    execFileSync("git", ["add", "src/app.ts", "src/old.ts"], { cwd: workspace });
    execFileSync("git", ["commit", "-m", "init"], { cwd: workspace, stdio: "ignore" });
    const headBefore = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: workspace,
      encoding: "utf8",
    }).trim();

    const { agent } = db.createAgent({
      name: "Coder",
      role: "Software Engineer",
      accent: "sky",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "",
      permissionMode: "workspace-only",
      workspacePath: workspace,
    });
    const thread = db.createThread(agent.id, "Checkpoint Test");
    const msgNoOp = db.createMessage({
      threadId: thread.id,
      agentId: agent.id,
      role: "assistant",
      content: "Read-only response",
      status: "completed",
    });
    const msgEdit = db.createMessage({
      threadId: thread.id,
      agentId: agent.id,
      role: "assistant",
      content: "Updated workspace files",
      status: "completed",
    });

    const mgr = new ShadowCheckpointManager({
      db,
      checkpointsRoot: checkpointsDir,
      maxPerWorkspace: 5,
    });

    // 1. Read-only / no-change turn creates zero DB rows
    assert.equal(await mgr.ensurePreTurnSnapshot("turn-noop", workspace), true);
    assert.equal(
      await mgr.finalizeTurnCheckpoint({
        runKey: "turn-noop",
        threadId: thread.id,
        messageId: msgNoOp.id,
        agentId: agent.id,
      }),
      null,
    );
    assert.equal(db.listThreadCheckpoints(thread.id).length, 0);

    // 2. Mutating turn captures once, detects added/modified/deleted, leaves user git HEAD intact
    assert.equal(await mgr.ensurePreTurnSnapshot("turn-edit", workspace), true);
    writeFileSync(path.join(workspace, "src", "app.ts"), "export const v = 2;\n", "utf8");
    // Second call with same runKey must be a no-op so it keeps pre-turn state (v = 1)
    assert.equal(await mgr.ensurePreTurnSnapshot("turn-edit", workspace), true);
    writeFileSync(path.join(workspace, "src", "new.ts"), "export const created = true;\n", "utf8");
    rmSync(path.join(workspace, "src", "old.ts"));

    const saved = await mgr.finalizeTurnCheckpoint({
      runKey: "turn-edit",
      threadId: thread.id,
      messageId: msgEdit.id,
      agentId: agent.id,
    });
    assert.ok(saved);
    assert.equal(saved.messageId, msgEdit.id);
    assert.equal(saved.filesChanged.length, 3);
    assert.deepEqual(
      saved.filesChanged.slice().sort((a, b) => a.path.localeCompare(b.path)),
      [
        { path: "src/app.ts", status: "modified" },
        { path: "src/new.ts", status: "added" },
        { path: "src/old.ts", status: "deleted" },
      ],
    );
    assert.equal(
      execFileSync("git", ["rev-parse", "HEAD"], { cwd: workspace, encoding: "utf8" }).trim(),
      headBefore,
    );

    // 3. Restore reverts modified/added/deleted files while leaving .env & node_modules untouched
    const firstPlan = await mgr.previewCheckpoint(saved.id);
    assert.equal(firstPlan.count, 3);
    writeFileSync(path.join(workspace, "later.txt"), "new");
    await assert.rejects(mgr.restoreCheckpoint(saved.id, firstPlan.tree), /changed since preview/);
    const current = await mgr.previewCheckpoint(saved.id);
    assert.equal(current.count, 4);
    const restoreRes = await mgr.restoreCheckpoint(saved.id, current.tree);
    assert.equal(restoreRes.restoredFiles.length, 4);
    assert.ok(restoreRes.safetyCheckpointId);
    assert.ok(restoreRes.checkpoint.restoredAt);
    assert.equal(readFileSync(path.join(workspace, "src", "app.ts"), "utf8"), "export const v = 1;\n");
    assert.equal(readFileSync(path.join(workspace, "src", "old.ts"), "utf8"), "export const old = true;\n");
    assert.equal(existsSync(path.join(workspace, "src", "new.ts")), false);
    assert.equal(readFileSync(path.join(workspace, ".env"), "utf8"), "SECRET_API_KEY=keep_me\n");
    assert.equal(
      readFileSync(path.join(workspace, "node_modules", "pkg", "index.js"), "utf8"),
      "module.exports=1;\n",
    );

    await mgr.restoreCheckpoint(restoreRes.safetyCheckpointId);
    assert.equal(readFileSync(path.join(workspace, "later.txt"), "utf8"), "new");
    db.close();
  });

  it("wires pre-turn snapshot through TurnRunner + write_file, emits checkpoint.updated, and protects HTTP restore with Admin PIN", async () => {
    const root = makeTempDir("sapbot-w5a-e2e-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const wm = new WorkspaceManager(path.join(root, "ws"));
    const agentWorkspace = path.join(root, "agent-proj");
    mkdirSync(agentWorkspace, { recursive: true });
    writeFileSync(path.join(agentWorkspace, "notes.txt"), "before\n", "utf8");

    const mockAnthropicDriver: ProviderDriver = {
      id: "anthropic",
      async checkAvailability(descriptor) {
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: null,
          models: ["claude-sonnet-4-6"],
          note: null,
        };
      },
      async *runTurn(_descriptor, input) {
        const res = await input.executeTool?.("write_file", {
          path: "notes.txt",
          content: "after-by-ai\n",
        });
        assert.equal(res?.isError, false);
        yield { type: "text-delta", text: "Updated notes.txt." };
        yield { type: "usage", inputTokens: 120, outputTokens: 25 };
      },
    };
    const mockCliDriver: ProviderDriver = {
      id: "claude",
      async checkAvailability(descriptor) {
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: "/usr/local/bin/claude",
          version: "1.0.0",
          models: ["claude-sonnet-4-6"],
          note: null,
        };
      },
      async *runTurn() {
        writeFileSync(path.join(agentWorkspace, "cli-edit.txt"), "created-by-cli\n", "utf8");
        yield { type: "text-delta", text: "CLI updated cli-edit.txt." };
        yield { type: "usage", inputTokens: 80, outputTokens: 20 };
      },
    };
    const registry = new ProviderRegistry({
      anthropic: mockAnthropicDriver,
      claude: mockCliDriver,
    });

    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: wm,
      registry,
      mode: "vps",
      routinePollMs: 0,
    });
    const events: WsServerEvent[] = [];
    const unsubscribe = orchestrator.subscribe((ev) => events.push(ev));

    const agent = orchestrator.createAgent({
      name: "Writer",
      role: "Author",
      accent: "sky",
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      systemPrompt: "",
      permissionMode: "workspace-only",
      workspacePath: agentWorkspace,
    });

    const cliAgent = orchestrator.createAgent({
      name: "CliCoder",
      role: "Engineer",
      accent: "emerald",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "",
      permissionMode: "workspace-only",
      workspacePath: agentWorkspace,
    });

    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0, mode: "vps" });
    const info = await bridge.start();
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    bridge.setAdminPin("123456");

    try {
      const sent = await orchestrator.sendMessage({
        agentId: agent.id,
        threadId: agent.activeThreadId ?? undefined,
        prompt: "Update notes.txt",
        attachmentPaths: [],
      });
      await waitForCondition(() =>
        events.some((ev) => ev.type === "message.completed" && ev.message.threadId === sent.thread.id),
      );
      await waitForCondition(() =>
        events.some((ev) => ev.type === "checkpoint.updated" && ev.checkpoint.threadId === sent.thread.id),
      );

      assert.equal(readFileSync(path.join(agentWorkspace, "notes.txt"), "utf8"), "after-by-ai\n");
      const checkpoints = orchestrator.listThreadCheckpoints(sent.thread.id);
      assert.equal(checkpoints.length, 1);
      const cp = checkpoints[0];
      assert.ok(cp);
      assert.deepEqual(cp.filesChanged, [{ path: "notes.txt", status: "modified" }]);

      // Also verify CLI driver mutation outside executeTool captures pre-turn checkpoint and restores
      const sentCli = await orchestrator.sendMessage({
        agentId: cliAgent.id,
        threadId: cliAgent.activeThreadId ?? undefined,
        prompt: "Create cli-edit.txt",
        attachmentPaths: [],
      });
      await waitForCondition(() =>
        events.some((ev) => ev.type === "checkpoint.updated" && ev.checkpoint.threadId === sentCli.thread.id),
      );
      assert.equal(readFileSync(path.join(agentWorkspace, "cli-edit.txt"), "utf8"), "created-by-cli\n");
      const cliCheckpoints = orchestrator.listThreadCheckpoints(sentCli.thread.id);
      assert.equal(cliCheckpoints.length, 1);
      assert.deepEqual(cliCheckpoints[0]?.filesChanged, [{ path: "cli-edit.txt", status: "added" }]);
      await orchestrator.restoreCheckpoint(cliCheckpoints[0]?.id ?? "");
      assert.equal(existsSync(path.join(agentWorkspace, "cli-edit.txt")), false);

      const baseUrl = `http://127.0.0.1:${info.port}`;
      const listRes = await fetch(`${baseUrl}/api/threads/${sent.thread.id}/checkpoints`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as { checkpoints: Array<{ id: string }> };
      assert.equal(listJson.checkpoints.length, 1);

      // Missing Admin PIN must be rejected on VPS when PIN is configured
      const blockedRes = await fetch(`${baseUrl}/api/checkpoints/${cp.id}/restore`, {
        method: "POST",
        headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(blockedRes.status, 403);

      const okRes = await fetch(`${baseUrl}/api/checkpoints/${cp.id}/restore`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
          "X-SapBot-Admin-Pin": "123456",
        },
        body: "{}",
      });
      assert.equal(okRes.status, 200);
      assert.equal(readFileSync(path.join(agentWorkspace, "notes.txt"), "utf8"), "before\n");
    } finally {
      unsubscribe();
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });
});
