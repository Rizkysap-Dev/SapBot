import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  CreateAgentInputSchema,
  CreateProjectInputSchema,
  CreateProjectIssueInputSchema,
  CreateRoutineInputSchema,
} from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { resolveLocalDateParts } from "./services/daily-brief-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function createTestEnv() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave23a-"));
  const dbPath = path.join(dir, "sapbot.db");
  const workspaceRoot = path.join(dir, "workspace");
  const db = new SapBotDatabase(dbPath);
  const workspaceManager = new WorkspaceManager(workspaceRoot);
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    routinePollMs: 0,
  });
  return { dir, db, orchestrator };
}

describe("Wave 23A — Proactive Daily Brief / Chief-of-Staff Engine", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("23A-1: resolves local date & minutes across IANA timezones and falls back cleanly on invalid tz", () => {
    const fixed = new Date("2026-12-25T01:30:00.000Z");
    const jkt = resolveLocalDateParts(fixed, "Asia/Jakarta");
    assert.equal(jkt.dateKey, "2026-12-25");
    assert.equal(jkt.hour, 8);
    assert.equal(jkt.minute, 30);
    assert.equal(jkt.minutesOfDay, 8 * 60 + 30);

    const utc = resolveLocalDateParts(fixed, "UTC");
    assert.equal(utc.dateKey, "2026-12-25");
    assert.equal(utc.hour, 1);
    assert.equal(utc.minute, 30);

    const fallback = resolveLocalDateParts(fixed, "Invalid/Zone_Name");
    assert.match(fallback.dateKey, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(fallback.hour >= 0 && fallback.hour <= 23);
  });

  it("23A-2: aggregates real workspace state (issues, routines, meetings, estop) into structured brief & delivers to Inbox + WS", async () => {
    const { dir, db, orchestrator } = createTestEnv();
    cleanups.push(async () => {
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const agent = orchestrator.createAgent(
      CreateAgentInputSchema.parse({
        name: "Ops Lead",
        role: "Operations",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o-mini",
      }),
    );

    const project = orchestrator.createProject(CreateProjectInputSchema.parse({ name: "Q4 Launch" }));
    orchestrator.createIssue(
      CreateProjectIssueInputSchema.parse({
        projectId: project.id,
        title: "Fix webhook retry",
        status: "blocked",
        priority: "urgent",
      }),
    );
    orchestrator.createIssue(
      CreateProjectIssueInputSchema.parse({
        projectId: project.id,
        title: "Ship Wave 23A",
        status: "in_progress",
        priority: "high",
      }),
    );
    orchestrator.createRoutine(
      CreateRoutineInputSchema.parse({
        agentId: agent.id,
        name: "Nightly Health Check",
        prompt: "Check health",
        intervalMinutes: 1440,
        cronExpression: "0 2 * * *",
        enabled: true,
      }),
    );
    db.createMeetingNote({
      agentId: agent.id,
      title: "Architecture Sync",
      durationSeconds: 900,
      transcript: "Reviewed Daily Brief rollout",
      summary: "Approved Wave 23A",
      actionItems: ["Verify timezone scheduler", "Add Command Center tab"],
    });

    const emittedEvents: string[] = [];
    orchestrator.subscribe((ev) => {
      emittedEvents.push(ev.type);
    });

    orchestrator.updateDailyBriefConfig({
      language: "en",
      deliverToInbox: true,
      timezone: "UTC",
    });

    const brief = await orchestrator.generateDailyBrief({
      kind: "manual",
      deliver: true,
      now: new Date("2026-12-25T09:00:00.000Z"),
    });

    assert.equal(brief.kind, "manual");
    assert.equal(brief.dateKey, "2026-12-25");
    assert.equal(brief.stats.openIssues, 2);
    assert.equal(brief.stats.blockedIssues, 1);
    assert.equal(brief.stats.inProgressIssues, 1);
    assert.equal(brief.stats.enabledRoutines, 1);
    assert.equal(brief.stats.recentMeetings, 1);
    assert.equal(brief.deliveredInbox, true);
    assert.match(brief.markdown, /Fix webhook retry/);
    assert.match(brief.markdown, /Architecture Sync/);
    assert.match(brief.markdown, /Nightly Health Check/);
    assert.ok(emittedEvents.includes("brief.created"));
    assert.ok(emittedEvents.includes("notification.created"));

    const inbox = orchestrator.listNotifications({ limit: 10 });
    assert.ok(inbox.items.some((n) => n.title.includes("SapBot Chief-of-Staff Brief")));

    const listed = orchestrator.listDailyBriefs(10);
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.id, brief.id);
  });

  it("23A-3: scheduler fires once per local calendar day for Morning & Evening slots idempotently", async () => {
    const { dir, db, orchestrator } = createTestEnv();
    cleanups.push(async () => {
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    orchestrator.updateDailyBriefConfig({
      enabled: true,
      hour: 8,
      minute: 0,
      eveningEnabled: true,
      eveningHour: 18,
      eveningMinute: 0,
      timezone: "Asia/Jakarta",
      deliverToInbox: true,
    });

    // 07:45 WIB (00:45 UTC) -> before 08:00, should NOT fire
    const tooEarly = await orchestrator.checkScheduledDailyBrief(new Date("2026-12-25T00:45:00.000Z"));
    assert.equal(tooEarly, null);

    // 08:05 WIB (01:05 UTC) -> fires morning brief
    const morning = await orchestrator.checkScheduledDailyBrief(new Date("2026-12-25T01:05:00.000Z"));
    assert.ok(morning);
    assert.equal(morning.kind, "morning");
    assert.equal(morning.dateKey, "2026-12-25");

    // 08:10 WIB -> already delivered for 2026-12-25, must NOT duplicate
    const dupMorning = await orchestrator.checkScheduledDailyBrief(new Date("2026-12-25T01:10:00.000Z"));
    assert.equal(dupMorning, null);

    // 18:05 WIB (11:05 UTC) -> fires evening wrap-up
    const evening = await orchestrator.checkScheduledDailyBrief(new Date("2026-12-25T11:05:00.000Z"));
    assert.ok(evening);
    assert.equal(evening.kind, "evening");
    assert.equal(evening.dateKey, "2026-12-25");

    // 18:15 WIB -> already delivered for evening, must NOT duplicate
    const dupEvening = await orchestrator.checkScheduledDailyBrief(new Date("2026-12-25T11:15:00.000Z"));
    assert.equal(dupEvening, null);

    assert.equal(orchestrator.listDailyBriefs(10).length, 2);
  });

  it("23A-4: exposes authenticated /api/briefs HTTP routes (config, generate, list, get, delete)", async () => {
    const { dir, db, orchestrator } = createTestEnv();
    const server = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
    });
    server.setAdminPin("246810");
    const info = await server.start();
    cleanups.push(async () => {
      await server.stop();
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const headers = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
      "X-SapBot-Admin-Pin": "246810",
    };

    const putRes = await fetch(`${baseUrl}/api/briefs/config`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ enabled: true, hour: 7, minute: 30, timezone: "Asia/Jakarta", language: "id" }),
    });
    assert.equal(putRes.status, 200);
    const putData = (await putRes.json()) as { config: { enabled: boolean; hour: number; minute: number } };
    assert.equal(putData.config.enabled, true);
    assert.equal(putData.config.hour, 7);
    assert.equal(putData.config.minute, 30);

    const genRes = await fetch(`${baseUrl}/api/briefs/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: "manual", deliver: false }),
    });
    assert.equal(genRes.status, 201);
    const genData = (await genRes.json()) as { brief: { id: string; title: string } };
    assert.ok(genData.brief.id);
    assert.match(genData.brief.title, /Ringkasan Chief-of-Staff/);

    const listRes = await fetch(`${baseUrl}/api/briefs?limit=5`, { headers });
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { briefs: Array<{ id: string }> };
    assert.equal(listData.briefs.length, 1);

    const getRes = await fetch(`${baseUrl}/api/briefs/${genData.brief.id}`, { headers });
    assert.equal(getRes.status, 200);

    const delRes = await fetch(`${baseUrl}/api/briefs/${genData.brief.id}`, {
      method: "DELETE",
      headers,
    });
    assert.equal(delRes.status, 200);
    const delData = (await delRes.json()) as { deleted: boolean };
    assert.equal(delData.deleted, true);
  });
});
