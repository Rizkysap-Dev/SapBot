import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";

const tempDirs: string[] = [];

function createEnv() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-setup-knowledge-auto-"));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const orchestrator = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });
  return { dir, ws, db, orchestrator };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("SETUP-06 & SETUP-07: Knowledge Layer Separation, Obsidian Conflict Governance & Staged Automation Health", () => {
  it("separates 4 knowledge layers, blocks SapBot internal Data/ vault paths, and never silent-overwrites Markdown conflicts", () => {
    const { dir, ws, db, orchestrator } = createEnv();

    try {
      // Security guardrail: Obsidian vault folder cannot point into SapBot internal Data/ directory
      assert.throws(
        () =>
          orchestrator.updateKnowledgeSyncConfig({
            obsidianVaultPath: path.join(ws.sharedRoot, "Data", "sneaky"),
          }),
        /internal Data\/ or Vault storage/i,
      );

      const vaultDir = path.join(dir, "obsidian-primary");
      const backupDir = path.join(dir, "obsidian-mirror");
      mkdirSync(vaultDir, { recursive: true });
      mkdirSync(backupDir, { recursive: true });

      orchestrator.updateKnowledgeSyncConfig({
        obsidianVaultPath: vaultDir,
        backupTargetPath: backupDir,
        primaryAuthorityHost: "vps",
        sharingPolicy: "channel-isolated",
        twoWaySyncEnabled: true,
        conflictPolicy: "manual-review",
      });

      const summary = orchestrator.getKnowledgeArchitectureSummary();
      assert.deepEqual(
        summary.layers.map((l) => l.layer),
        ["agent_memory", "knowledge_base", "operational_data", "secrets"],
      );
      assert.equal(summary.config.primaryAuthorityHost, "vps");
      assert.equal(summary.config.sharingPolicy, "channel-isolated");

      // Divergent primary vs secondary file without prior baseline -> conflict detected, NO silent overwrite!
      writeFileSync(path.join(vaultDir, "sop.md"), "# Primary VPS Version\nKeep A.", "utf8");
      writeFileSync(path.join(backupDir, "sop.md"), "# Secondary Mac Version\nEdit B.", "utf8");
      writeFileSync(path.join(vaultDir, "clean.md"), "# Clean Note\nSynced cleanly.", "utf8");

      const scan = orchestrator.scanAndSyncKnowledgeVault();
      assert.equal(scan.openConflicts, 1);
      assert.equal(scan.copiedToBackup, 1); // clean.md synced
      // Primary & secondary sop.md both remain intact (no silent overwrite)
      assert.match(readFileSync(path.join(vaultDir, "sop.md"), "utf8"), /Primary VPS Version/);
      assert.match(readFileSync(path.join(backupDir, "sop.md"), "utf8"), /Secondary Mac Version/);
      assert.equal(existsSync(path.join(backupDir, "clean.md")), true);

      // Explicit resolution applies Owner choice and clears open conflict
      const conflictId = scan.conflicts[0]?.id;
      assert.ok(conflictId);
      const resolved = orchestrator.resolveKnowledgeConflict({
        conflictId,
        resolution: "keep_primary",
      });
      assert.equal(resolved?.status, "resolved_keep_primary");
      assert.match(readFileSync(path.join(backupDir, "sop.md"), "utf8"), /Primary VPS Version/);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("halts Obsidian sync cleanly on halt-sync conflict policy and enforces Admin PIN over HTTP", async () => {
    const { dir, db, orchestrator } = createEnv();
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    const adminPin = "332211";
    bridge.setAdminPin(adminPin);
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      const vaultDir = path.join(dir, "vault-halt");
      const backupDir = path.join(dir, "backup-halt");
      mkdirSync(vaultDir, { recursive: true });
      mkdirSync(backupDir, { recursive: true });

      const denied = await fetch(`${baseUrl}/api/knowledge/config`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ obsidianVaultPath: vaultDir, backupTargetPath: backupDir }),
      });
      assert.equal(denied.status, 403);

      const saved = await fetch(`${baseUrl}/api/knowledge/config`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          obsidianVaultPath: vaultDir,
          backupTargetPath: backupDir,
          conflictPolicy: "halt-sync",
          twoWaySyncEnabled: true,
        }),
      });
      assert.equal(saved.status, 200);

      writeFileSync(path.join(vaultDir, "alpha.md"), "v1", "utf8");
      writeFileSync(path.join(backupDir, "alpha.md"), "v2", "utf8");

      const syncRes = await fetch(`${baseUrl}/api/knowledge/sync`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
        },
      });
      assert.equal(syncRes.status, 200);
      const syncJson = (await syncRes.json()) as {
        result: { syncHalted: boolean; openConflicts: number };
      };
      assert.equal(syncJson.result.syncHalted, true);
      assert.equal(syncJson.result.openConflicts, 1);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });

  it("computes staged routine activation impact preview and exposes pending/failing/interrupted automation health", async () => {
    const { db, orchestrator } = createEnv();
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      const lead = orchestrator.createAgent({
        name: "Ops Coordinator",
        role: "Ops",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Coordinate.",
        permissionMode: "ask",
      });
      const worker = orchestrator.createAgent({
        name: "Deploy Worker",
        role: "Runner",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Deploy.",
        permissionMode: "workspace-only",
      });

      const stagedRoutine = db.createRoutine({
        agentId: lead.id,
        name: "Nightly Production Shell Check",
        intervalMinutes: 60,
        cronExpression: "0 2 * * *",
        prompt: "Use run_command to inspect mac_node status and deploy logs",
        enabled: false,
      });
      db.createRoutineFlowLink({
        routineId: stagedRoutine.id,
        fromAgentId: lead.id,
        toAgentId: worker.id,
        instruction: "Summarize audit",
      });

      const failingRoutine = db.createRoutine({
        agentId: worker.id,
        name: "Flaky Monitor",
        intervalMinutes: 30,
        cronExpression: null,
        prompt: "Check health",
        enabled: true,
      });
      db.markRoutineExecuted(failingRoutine.id, 30, "error", "Connection timed out");

      const wf = db.createWorkflow({
        name: "Approval Pipeline",
        description: "Multi-step flow",
        steps: [{ id: "s1", name: "Audit Step", agentId: lead.id, promptTemplate: "Check {{input}}" }],
        nodes: [],
        edges: [],
        webhookSlug: null,
      });
      db.createWorkflowRun(wf.id, "seed", [
        {
          stepId: "s1",
          stepName: "Audit Step",
          agentId: lead.id,
          status: "interrupted",
          output: "Interrupted",
          startedAt: new Date().toISOString(),
          completedAt: null,
        },
      ]);
      const runs = db.listWorkflowRuns(wf.id);
      if (runs[0]) {
        db.updateWorkflowRun(runs[0].id, "interrupted", runs[0].stepResults);
      }

      db.createAgentWait({
        agentId: lead.id,
        requestText: "Waiting on vendor DNS propagation",
        note: "",
      });
      db.enqueueOutboundDelivery({
        targetType: "webhook",
        targetId: "wh-1",
        payload: { event: "ping" },
      });

      const impactRes = await fetch(`${baseUrl}/api/routines/${stagedRoutine.id}/impact`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(impactRes.status, 200);
      const impactJson = (await impactRes.json()) as {
        preview: {
          routineName: string;
          impactLevel: string;
          requiredHost: string;
          downstreamHandoffs: Array<{ toAgentName: string }>;
          nonInteractiveWarnings: string[];
        };
      };
      assert.equal(impactJson.preview.routineName, "Nightly Production Shell Check");
      assert.equal(impactJson.preview.impactLevel, "high");
      assert.equal(impactJson.preview.requiredHost, "mac-node");
      assert.equal(impactJson.preview.downstreamHandoffs[0]?.toAgentName, "Deploy Worker");
      assert.ok(impactJson.preview.nonInteractiveWarnings.some((w) => /ask/i.test(w)));

      const healthRes = await fetch(`${baseUrl}/api/automation/health`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as {
        health: {
          counts: {
            pendingOrStagedRoutines: number;
            failingRoutines: number;
            interruptedOrFailedWorkflowRuns: number;
            openAgentWaits: number;
            pendingOrFailedDeliveries: number;
          };
        };
      };
      assert.equal(healthJson.health.counts.pendingOrStagedRoutines, 1);
      assert.equal(healthJson.health.counts.failingRoutines, 1);
      assert.equal(healthJson.health.counts.interruptedOrFailedWorkflowRuns, 1);
      assert.equal(healthJson.health.counts.openAgentWaits, 1);
      assert.equal(healthJson.health.counts.pendingOrFailedDeliveries, 1);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });
});
