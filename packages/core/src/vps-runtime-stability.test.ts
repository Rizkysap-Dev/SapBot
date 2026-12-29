import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import {
  DailyBriefService,
  type DailyBriefServiceDeps,
  resolveLocalDateParts,
} from "./services/daily-brief-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-vps-runtime-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("VPS persistence, backup safety, and runtime stability", () => {
  it("refuses to overwrite a corrupt or missing vault key when encrypted data already exists", () => {
    const root = makeTempDir();
    const dbPath = path.join(root, "sapbot.db");
    const keyPath = `${dbPath}.vault-key`;
    const db = new SapBotDatabase(dbPath);
    const item = db.createVaultItem({
      label: "ops-token",
      username: "",
      secret: "keep-this-secret",
      domain: "ops",
      notes: "",
    });
    db.close();

    writeFileSync(keyPath, "not-a-valid-vault-key\n", "utf8");
    assert.throws(() => {
      const reopened = new SapBotDatabase(dbPath);
      try {
        reopened.createVaultItem({
          label: "second-token",
          username: "",
          secret: "should-not-write",
          domain: "ops",
          notes: "",
        });
      } finally {
        reopened.close();
      }
    }, /will not generate a replacement key/i);
    assert.equal(readFileSync(keyPath, "utf8").trim(), "not-a-valid-vault-key");

    unlinkSync(keyPath);
    assert.throws(() => {
      const reopened = new SapBotDatabase(dbPath);
      try {
        reopened.createVaultItem({
          label: "second-token",
          username: "",
          secret: "should-not-write",
          domain: "ops",
          notes: "",
        });
      } finally {
        reopened.close();
      }
    }, /already contains encrypted vault data/i);
    assert.equal(item.label, "ops-token");
  });

  it("rejects a database whose schema version is newer than this build", () => {
    const root = makeTempDir();
    const dbPath = path.join(root, "sapbot.db");
    const db = new SapBotDatabase(dbPath);
    db.close();
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
      .run(9999, "future_schema", new Date().toISOString());
    raw.close();
    assert.throws(() => new SapBotDatabase(dbPath), /schema version 9999 is newer/i);
  });

  it("caps WAL growth, checkpoints on maintenance, and prunes aged heartbeat rows", () => {
    const root = makeTempDir();
    const dbPath = path.join(root, "sapbot.db");
    const db = new SapBotDatabase(dbPath);
    try {
      const databaseSource = readFileSync(
        fileURLToPath(new URL("./storage/database.ts", import.meta.url)),
        "utf8",
      );
      assert.ok(databaseSource.includes("PRAGMA journal_size_limit = 67108864;"));

      db.recordHeartbeatEvent({
        eventType: "turn.stalled",
        sourceId: "agent-1",
        summary: "old heartbeat",
        status: "dispatched",
        createdAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
      });
      const pruned = db.pruneCompletedTransientRows(7, 0);
      assert.ok(pruned.heartbeatEventsDeleted >= 1);
      assert.equal(
        db.listHeartbeatEvents(20).some((event) => event.summary === "old heartbeat"),
        false,
      );
      db.checkpointWal();
    } finally {
      db.close();
    }
  });

  it("lists every running workflow for the watchdog and reschedules routines after a timezone change", async () => {
    const root = makeTempDir();
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(root, "workspaces")),
      routinePollMs: 0,
    });
    try {
      const { agent } = db.createAgent({
        name: "Ops",
        role: "Operator",
        accent: "emerald",
        model: "claude-sonnet-4-6",
        systemPrompt: "Operate.",
        workspacePath: path.join(root, "ws"),
        permissionMode: "ask",
      });
      db.updateServerSettings({ timezone: "UTC" });
      const routine = db.createRoutine({
        agentId: agent.id,
        name: "Morning check",
        prompt: "Check status",
        cronExpression: "0 9 * * *",
        intervalMinutes: 60,
        enabled: true,
      });
      const before = routine.nextRunAt;
      db.updateServerSettings({ timezone: "America/New_York" });
      const after = db.getRoutine(routine.id);
      assert.ok(before);
      assert.ok(after?.nextRunAt);
      assert.notEqual(after?.nextRunAt, before);

      const workflow = db.createWorkflow({
        name: "Watchdog coverage",
        description: "",
        steps: [{ id: "s1", name: "Step", agentId: agent.id, promptTemplate: "Run {{input}}" }],
        nodes: [],
        edges: [],
        webhookSlug: null,
      });
      for (let i = 0; i < 51; i += 1) {
        db.createWorkflowRun(workflow.id, `run-${i}`, [
          {
            stepId: "s1",
            stepName: "Step",
            agentId: agent.id,
            status: "running",
            output: "",
            startedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
            completedAt: null,
          },
        ]);
      }
      assert.equal(db.listWorkflowRuns().length, 50);
      assert.equal(db.listRunningWorkflowRuns().length, 51);

      const staleIso = new Date(Date.now() - 20 * 60_000).toISOString();
      const raw = new DatabaseSync(path.join(root, "sapbot.db"));
      raw.prepare("UPDATE workflow_runs SET started_at = ? WHERE workflow_id = ?").run(staleIso, workflow.id);
      raw.close();

      const stalled = db.listRunningWorkflowRuns()[0];
      assert.ok(stalled);
      const sweep = await orchestrator.runWatchdogSweep(new Date(), { workflowStallThresholdMs: 1_000 });
      assert.ok(sweep.stalledWorkflowRuns >= 1);
      assert.equal(db.getWorkflowRun(stalled.id)?.status, "interrupted");
    } finally {
      await orchestrator.disposeAsync();
      db.close();
    }
  });

  it("resolves Daily Brief local timezone from server settings before the container clock", async () => {
    const root = makeTempDir();
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    try {
      db.updateServerSettings({ timezone: "Pacific/Kiritimati" });
      db.dailyBriefs.updateConfig({ timezone: "local" });
      const service = new DailyBriefService({
        db,
        bridgeManager: {
          sendOutbound: async () => ({ ok: true }),
        } as unknown as DailyBriefServiceDeps["bridgeManager"],
        notificationService: {
          notify: async () => {},
        } as unknown as DailyBriefServiceDeps["notificationService"],
        emit: () => {},
        listPendingInteractions: () => [],
        isEstopEngaged: () => false,
      });
      const now = new Date("2026-01-01T12:00:00Z");
      const brief = await service.generateBrief({ now, deliver: false });
      assert.equal(brief.dateKey, resolveLocalDateParts(now, "Pacific/Kiritimati").dateKey);
    } finally {
      db.close();
    }
  });
});
