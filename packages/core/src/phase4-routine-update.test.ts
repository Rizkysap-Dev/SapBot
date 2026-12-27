import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { type RoutineItem, UpdateRoutineInputSchema, type WsServerEvent } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Phase 4 Routine Update CRUD & PATCH /api/routines/:id", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupEnv() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-routine-update-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });
    return { db, orchestrator, bridge };
  }

  it("validates UpdateRoutineInputSchema constraints matching CreateRoutineInputSchema", () => {
    const validFull = UpdateRoutineInputSchema.parse({
      id: "rt-1",
      agentId: "agent-2",
      name: "  Morning Summary  ",
      prompt: "  Summarize overnight logs.  ",
      intervalMinutes: 120,
      cronExpression: "  0 9 * * 1-5  ",
      enabled: false,
    });
    assert.deepEqual(validFull, {
      id: "rt-1",
      agentId: "agent-2",
      name: "Morning Summary",
      prompt: "Summarize overnight logs.",
      intervalMinutes: 120,
      cronExpression: "0 9 * * 1-5",
      enabled: false,
    });

    const validPartial = UpdateRoutineInputSchema.parse({
      id: "rt-1",
      cronExpression: null,
    });
    assert.deepEqual(validPartial, { id: "rt-1", cronExpression: null });

    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "" }));
    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "rt-1", agentId: "" }));
    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "rt-1", name: "   " }));
    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "rt-1", name: "x".repeat(121) }));
    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "rt-1", prompt: "   " }));
    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "rt-1", intervalMinutes: 0 }));
    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "rt-1", intervalMinutes: 43_201 }));
    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "rt-1", intervalMinutes: 15.5 }));
    assert.throws(() => UpdateRoutineInputSchema.parse({ id: "rt-1", cronExpression: "x".repeat(121) }));
  });

  it("orchestrator.updateRoutine merges fields, recomputes nextRunAt, preserves metadata, and emits routine.updated", async () => {
    const { db, orchestrator } = await setupEnv();
    const agentA = orchestrator.createAgent({
      name: "Agent A",
      role: "Planner",
      accent: "sky",
      providerId: "openai",
      model: "gpt-5.4",
      systemPrompt: "Plan tasks.",
      permissionMode: "workspace-only",
    });
    const agentB = orchestrator.createAgent({
      name: "Agent B",
      role: "Executor",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-5.4",
      systemPrompt: "Execute tasks.",
      permissionMode: "workspace-only",
    });

    const created = orchestrator.createRoutine({
      agentId: agentA.id,
      name: "Initial Check",
      prompt: "Check queue",
      intervalMinutes: 60,
      enabled: true,
    });
    assert.ok(created.nextRunAt);
    db.markRoutineExecuted(created.id, created.intervalMinutes, "completed", "Queue healthy");
    const afterExec = db.getRoutine(created.id);
    assert.ok(afterExec);
    const prevNextRunAt = afterExec.nextRunAt;
    assert.ok(prevNextRunAt);

    const events: WsServerEvent[] = [];
    const unsubscribe = orchestrator.subscribe((ev) => events.push(ev));

    // 1. Editing non-schedule fields preserves nextRunAt and execution history
    const renamed = orchestrator.updateRoutine({
      id: created.id,
      name: "Renamed Check",
      prompt: "Check updated queue",
      agentId: agentB.id,
    });
    assert.equal(renamed.name, "Renamed Check");
    assert.equal(renamed.prompt, "Check updated queue");
    assert.equal(renamed.agentId, agentB.id);
    assert.equal(renamed.intervalMinutes, 60);
    assert.equal(renamed.enabled, true);
    assert.equal(renamed.nextRunAt, prevNextRunAt);
    assert.equal(renamed.lastStatus, "completed");
    assert.equal(renamed.lastOutputPreview, "Queue healthy");
    const lastEvent = events.at(-1);
    assert.equal(lastEvent?.type, "routine.updated");
    if (lastEvent?.type === "routine.updated") {
      assert.equal(lastEvent.agentId, agentB.id);
      assert.equal(lastEvent.routine?.name, "Renamed Check");
    }

    // 2. Updating intervalMinutes / cronExpression recomputes nextRunAt
    const cronUpdated = orchestrator.updateRoutine({
      id: created.id,
      intervalMinutes: 15,
      cronExpression: "*/15 * * * *",
    });
    assert.equal(cronUpdated.intervalMinutes, 15);
    assert.equal(cronUpdated.cronExpression, "*/15 * * * *");
    assert.ok(cronUpdated.nextRunAt);
    assert.notEqual(cronUpdated.nextRunAt, prevNextRunAt);

    // 3. Disabling clears nextRunAt to null; editing while disabled keeps nextRunAt null
    const disabled = orchestrator.updateRoutine({
      id: created.id,
      enabled: false,
      name: "Paused Check",
    });
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.name, "Paused Check");
    assert.equal(disabled.nextRunAt, null);

    const editedWhileDisabled = orchestrator.updateRoutine({
      id: created.id,
      intervalMinutes: 30,
      cronExpression: null,
    });
    assert.equal(editedWhileDisabled.enabled, false);
    assert.equal(editedWhileDisabled.intervalMinutes, 30);
    assert.equal(editedWhileDisabled.cronExpression, null);
    assert.equal(editedWhileDisabled.nextRunAt, null);

    // 4. Re-enabling recomputes nextRunAt
    const reEnabled = orchestrator.updateRoutine({
      id: created.id,
      enabled: true,
    });
    assert.equal(reEnabled.enabled, true);
    assert.ok(reEnabled.nextRunAt);

    // 5. Missing routine throws a clear error
    assert.throws(
      () => orchestrator.updateRoutine({ id: "missing-routine-id", name: "Nope" }),
      /Routine not found: missing-routine-id/,
    );

    unsubscribe();
  });

  it("PATCH /api/routines/:id supports legacy { enabled }, full updates, Admin PIN gating, and 400/404 responses", async () => {
    const { orchestrator, bridge } = await setupEnv();
    const agentA = orchestrator.createAgent({
      name: "Bridge Routine Agent A",
      role: "Ops",
      accent: "amber",
      providerId: "openai",
      model: "gpt-5.4",
      systemPrompt: "Run ops checks.",
      permissionMode: "workspace-only",
    });
    const agentB = orchestrator.createAgent({
      name: "Bridge Routine Agent B",
      role: "Ops Backup",
      accent: "violet",
      providerId: "openai",
      model: "gpt-5.4",
      systemPrompt: "Backup ops checks.",
      permissionMode: "workspace-only",
    });

    const routine = orchestrator.createRoutine({
      agentId: agentA.id,
      name: "Disk Check",
      prompt: "Check disk usage",
      intervalMinutes: 60,
      enabled: false,
    });

    const info = await bridge.start();
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    bridge.setAdminPin("778899");
    const baseUrl = `http://127.0.0.1:${info.port}`;
    const authHeaders = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };
    const adminHeaders = {
      ...authHeaders,
      "X-SapBot-Admin-Pin": "778899",
    };

    // 1. Admin PIN gating (403 without PIN for both toggle and full edit)
    const toggleNoPin = await fetch(`${baseUrl}/api/routines/${encodeURIComponent(routine.id)}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(toggleNoPin.status, 403);

    const editNoPin = await fetch(`${baseUrl}/api/routines/${encodeURIComponent(routine.id)}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ name: "Updated Disk Check" }),
    });
    assert.equal(editNoPin.status, 403);

    // 2. Backwards-compatible { enabled } toggle
    const toggleRes = await fetch(`${baseUrl}/api/routines/${encodeURIComponent(routine.id)}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(toggleRes.status, 200);
    const toggleJson = (await toggleRes.json()) as { routine: RoutineItem };
    assert.equal(toggleJson.routine.enabled, true);
    assert.ok(toggleJson.routine.nextRunAt);

    // 3. Full field update via PATCH
    const updateRes = await fetch(`${baseUrl}/api/routines/${encodeURIComponent(routine.id)}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        agentId: agentB.id,
        name: "Cluster Disk Check",
        prompt: "Inspect cluster storage",
        intervalMinutes: 20,
        cronExpression: "*/20 * * * *",
        enabled: true,
      }),
    });
    assert.equal(updateRes.status, 200);
    const updateJson = (await updateRes.json()) as { routine: RoutineItem };
    assert.equal(updateJson.routine.agentId, agentB.id);
    assert.equal(updateJson.routine.name, "Cluster Disk Check");
    assert.equal(updateJson.routine.prompt, "Inspect cluster storage");
    assert.equal(updateJson.routine.intervalMinutes, 20);
    assert.equal(updateJson.routine.cronExpression, "*/20 * * * *");
    assert.equal(updateJson.routine.enabled, true);
    assert.ok(updateJson.routine.nextRunAt);

    // 4. Clearing cronExpression via null
    const clearCronRes = await fetch(`${baseUrl}/api/routines/${encodeURIComponent(routine.id)}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ cronExpression: null }),
    });
    assert.equal(clearCronRes.status, 200);
    const clearCronJson = (await clearCronRes.json()) as { routine: RoutineItem };
    assert.equal(clearCronJson.routine.cronExpression, null);
    assert.ok(clearCronJson.routine.nextRunAt);

    // 5. 404 on unknown routine ID (both toggle and full update)
    const missingToggleRes = await fetch(`${baseUrl}/api/routines/does-not-exist`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(missingToggleRes.status, 404);

    const missingEditRes = await fetch(`${baseUrl}/api/routines/does-not-exist`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Should 404" }),
    });
    assert.equal(missingEditRes.status, 404);

    // 6. 400 on invalid inputs
    const emptyBodyRes = await fetch(`${baseUrl}/api/routines/${encodeURIComponent(routine.id)}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(emptyBodyRes.status, 400);

    const invalidMixedRes = await fetch(`${baseUrl}/api/routines/${encodeURIComponent(routine.id)}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ enabled: true, name: "" }),
    });
    assert.equal(invalidMixedRes.status, 400);

    const invalidIntervalRes = await fetch(`${baseUrl}/api/routines/${encodeURIComponent(routine.id)}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ intervalMinutes: 0 }),
    });
    assert.equal(invalidIntervalRes.status, 400);
  });
});
