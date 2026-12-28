import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { DailyBriefService, type DailyBriefServiceDeps } from "./services/daily-brief-service.js";
import { SapBotDatabase } from "./storage/database.js";

const now = new Date("2026-12-28T08:01:00Z");
const fixture = (dir: string) => {
  const db = new SapBotDatabase(path.join(dir, "host.db"));
  const { agent } = db.createAgent({
    name: "Brief owner",
    role: "Ops",
    accent: "sky",
    providerId: "openai",
    model: "gpt-4.1-mini",
    systemPrompt: "Summarize.",
    permissionMode: "ask",
    workspacePath: dir,
  });
  const messages: string[] = [];
  const sent: string[] = [];
  const prompts: string[] = [];
  const offline = new Set<string>();
  const bridge = (chat: string) => {
    const item = db.createMessagingBridge({
      name: "Ops",
      platform: "telegram",
      targetType: "agent",
      targetId: agent.id,
      botToken: "synthetic",
      allowedChatId: chat,
      allowedSenders: [],
      enabled: true,
    });
    db.updateMessagingBridgeStatus(item.id, "active", null);
    return item.id;
  };
  const service = new DailyBriefService({
    db,
    bridgeManager: {
      sendOutbound: async (destination: { id: string }, _token: string, body: string) => {
        if (offline.has(destination.id)) return { ok: false, error: "offline" };
        messages.push(body);
        sent.push(destination.id);
        return { ok: true };
      },
    } as unknown as DailyBriefServiceDeps["bridgeManager"],
    notificationService: {
      notify: async (item: { body: string }) => {
        messages.push(item.body);
      },
    } as unknown as DailyBriefServiceDeps["notificationService"],
    emit: () => {},
    listPendingInteractions: () => [],
    isEstopEngaged: () => false,
    runQuickPrompt: async (_id, prompt) => {
      prompts.push(prompt);
      return "Summary";
    },
  });
  const issue = (title: string, blocked = false, projectId?: string) =>
    db.createIssue({
      title,
      description: "",
      acceptanceCriteria: "",
      estimatedCostUsd: 0,
      priority: blocked ? "low" : "high",
      status: blocked ? "blocked" : "backlog",
      projectId,
    });
  return { db, agent, service, messages, sent, prompts, offline, bridge, issue };
};

async function withFixture(run: (env: ReturnType<typeof fixture>) => Promise<void>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "brief-integrity-"));
  const env = fixture(dir);
  try {
    await run(env);
  } finally {
    env.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

it("keeps blocked work beyond the board page and distinguishes deletion from completion", async () => {
  await withFixture(async ({ db, service, issue }) => {
    const blocked = issue("Still blocked", true);
    const removed = issue("Removed");
    const completed = issue("Completed");
    let count = 3;
    for (const total of [199, 200, 201, 500, 501]) {
      while (count < total) issue(`Work ${++count}`);
      const baseline = await service.generateBrief({ deliver: false, mode: "delta" });
      assert.equal(baseline.stats.openIssues, total);
      const delta = await service.generateDeltaBrief();
      assert.deepEqual(delta.changesSinceLastSeen, []);
      assert.deepEqual(
        delta.decisionsRequired.map((item) => item.id),
        [`issue:${blocked.id}`],
      );
    }
    db.deleteIssue(removed.id);
    db.updateIssue({ id: completed.id, status: "done" });
    const delta = await service.generateDeltaBrief();
    assert.deepEqual(
      Object.fromEntries(delta.changesSinceLastSeen.map((item) => [item.key, item.groupedCount])),
      { "issues:closed": 1, "issues:unavailable": 1 },
    );
  });
});

it("excludes hidden board details from both modes, prompts, inbox and outbound messages", async () => {
  await withFixture(async ({ db, service, issue, bridge, agent, messages, prompts, sent }) => {
    const id = bridge("1");
    issue("Hidden title", true);
    await service.generateBrief({ deliver: false });
    db.dailyBriefs.updateConfig({
      includeKanbanSummary: false,
      chiefAgentId: agent.id,
      deliverToBridgeIds: [id],
      requireDailyProof: true,
    });
    for (const mode of ["full", "delta"] as const) {
      const brief = await service.generateBrief({ mode });
      assert.equal(brief.stats.openIssues, 0);
      assert.deepEqual(brief.stats.openIssueFingerprints, []);
      assert.doesNotMatch(JSON.stringify(brief), /Hidden title|issues:closed|issues:unavailable/);
    }
    assert.deepEqual(sent, [id, id]);
    assert.equal(messages.length, 4);
    assert.equal(prompts.length, 1);
    assert.doesNotMatch([...messages, ...prompts].join(" "), /Hidden title/);
  });
});

it("synthesizes once and retries only the unconfirmed bridge with the same display name", async () => {
  await withFixture(async ({ db, agent, service, issue, bridge, offline, sent, prompts }) => {
    const a = bridge("1"),
      b = bridge("2");
    for (let i = 0; i < 4; i++) {
      const project = db.createProject({
        name: `Project ${i}`,
        description: "",
        status: "active",
        budgetUsd: 0,
      });
      issue("Task", false, project.id);
    }
    db.dailyBriefs.updateConfig({
      enabled: true,
      hour: 8,
      minute: 0,
      timezone: "UTC",
      chiefAgentId: agent.id,
      briefMode: "delta",
      deliverToBridgeIds: [a, b],
    });
    offline.add(b);
    const first = await service.checkScheduledBrief(now);
    assert.deepEqual(first?.deliveredBridges, [a]);
    assert.equal(db.dailyBriefs.getConfig().lastScheduledDateKey, null);
    offline.clear();
    const second = await service.checkScheduledBrief(now);
    assert.equal(first?.id, second?.id);
    assert.deepEqual(second?.deliveredBridges, [a, b]);
    assert.deepEqual(sent, [a, b]);
    assert.equal(db.dailyBriefs.getConfig().lastScheduledDateKey, "2026-12-28");
    assert.equal(await service.checkScheduledBrief(now), null);
    assert.equal(await service.checkScheduledBrief(new Date("2026-12-29T08:01:00Z")), null);
    assert.equal(prompts.length, 1);
    assert.equal(db.dailyBriefs.listBriefs().length, 1);
  });
});

it("upgrades a unique legacy receipt without resending it", async () => {
  await withFixture(async ({ db, service, bridge, sent }) => {
    const id = bridge("1");
    db.dailyBriefs.updateConfig({
      enabled: true,
      hour: 8,
      minute: 0,
      timezone: "UTC",
      deliverToBridgeIds: [id],
    });
    const brief = await service.generateBrief({ kind: "morning", now, deliver: false });
    db.dailyBriefs.updateDelivery(brief.id, true, ["telegram:Ops"]);
    assert.deepEqual((await service.checkScheduledBrief(now))?.deliveredBridges, [id]);
    assert.deepEqual(sent, []);
  });
});

it("rebuilds a pending morning retry when Kanban filter is disabled without duplicating inbox or row", async () => {
  for (const switchDestination of [false, true]) {
    await withFixture(async ({ db, service, issue, bridge, offline, messages, sent }) => {
      const a = bridge("1");
      const b = bridge("2");
      issue("TANDA-SINTETIS", true);
      db.dailyBriefs.updateConfig({
        enabled: true,
        hour: 8,
        minute: 0,
        timezone: "UTC",
        deliverToInbox: true,
        deliverToBridgeIds: [a],
        includeKanbanSummary: true,
        briefMode: "delta",
        requireDailyProof: true,
      });
      offline.add(a);
      const first = await service.checkScheduledBrief(new Date("2026-12-28T08:01:00Z"));
      assert.ok(first);
      assert.equal(first.deliveredInbox, true);
      assert.deepEqual(first.deliveredBridges, []);
      assert.equal(messages.length, 1); // inbox received initial brief
      assert.equal(db.dailyBriefs.getConfig().lastScheduledDateKey, null);

      offline.clear();
      db.dailyBriefs.updateConfig({
        includeKanbanSummary: false,
        ...(switchDestination ? { deliverToBridgeIds: [b] } : {}),
      });

      const second = await service.checkScheduledBrief(new Date("2026-12-28T08:02:00Z"));
      assert.ok(second);
      assert.equal(second.id, first.id);
      assert.equal(db.dailyBriefs.listBriefs(8).length, 1);
      assert.equal(db.dailyBriefs.getConfig().lastScheduledDateKey, "2026-12-28");
      assert.deepEqual(sent, [switchDestination ? b : a]);
      assert.equal(messages.length, 2); // 1 inbox + 1 outbound bridge (no duplicate inbox)
      assert.doesNotMatch(messages[1] ?? "", /TANDA-SINTETIS/);
      assert.doesNotMatch(second.markdown, /TANDA-SINTETIS/);
    });
  }
});

it("does not deliver stale Kanban content when disabling Kanban filter turns a delta retry quiet", async () => {
  await withFixture(async ({ db, service, issue, bridge, offline, sent, messages }) => {
    const a = bridge("1");
    issue("TANDA-SINTETIS", true);
    db.dailyBriefs.updateConfig({
      enabled: true,
      hour: 8,
      minute: 0,
      timezone: "UTC",
      deliverToInbox: true,
      deliverToBridgeIds: [a],
      includeKanbanSummary: true,
      briefMode: "delta",
      requireDailyProof: false,
    });
    offline.add(a);
    const first = await service.checkScheduledBrief(new Date("2026-12-28T08:01:00Z"));
    assert.ok(first);
    assert.equal(sent.length, 0);

    offline.clear();
    db.dailyBriefs.updateConfig({ includeKanbanSummary: false });

    await service.checkScheduledBrief(new Date("2026-12-28T08:02:00Z"));
    assert.deepEqual(sent, []);
    assert.equal(messages.length, 1); // only the original inbox notice; nothing sent on retry
    assert.equal(db.dailyBriefs.getConfig().lastScheduledDateKey, "2026-12-28");
  });
});

it("rebuilds a pending full-mode retry when Kanban filter is turned off", async () => {
  await withFixture(async ({ db, service, issue, bridge, offline, messages, sent }) => {
    const a = bridge("1");
    issue("TANDA-SINTETIS", true);
    db.dailyBriefs.updateConfig({
      enabled: true,
      hour: 8,
      minute: 0,
      timezone: "UTC",
      deliverToInbox: true,
      deliverToBridgeIds: [a],
      includeKanbanSummary: true,
      briefMode: "full",
    });
    offline.add(a);
    const first = await service.checkScheduledBrief(new Date("2026-12-28T08:01:00Z"));
    assert.ok(first);
    assert.match(first.markdown, /TANDA-SINTETIS/);

    offline.clear();
    db.dailyBriefs.updateConfig({ includeKanbanSummary: false });

    const second = await service.checkScheduledBrief(new Date("2026-12-28T08:02:00Z"));
    assert.ok(second);
    assert.equal(second.id, first.id);
    assert.deepEqual(sent, [a]);
    assert.doesNotMatch(messages[1] ?? "", /TANDA-SINTETIS/);
    assert.doesNotMatch(second.markdown, /TANDA-SINTETIS/);
  });
});

it("does not re-run LLM synthesis on retry when only destination bridge changes", async () => {
  await withFixture(async ({ db, agent, service, issue, bridge, offline, sent, prompts }) => {
    const a = bridge("1");
    const b = bridge("2");
    issue("TANDA-SINTETIS", true);
    db.dailyBriefs.updateConfig({
      enabled: true,
      hour: 8,
      minute: 0,
      timezone: "UTC",
      deliverToInbox: true,
      deliverToBridgeIds: [a],
      includeKanbanSummary: true,
      briefMode: "full",
      chiefAgentId: agent.id,
    });
    offline.add(a);
    const first = await service.checkScheduledBrief(new Date("2026-12-28T08:01:00Z"));
    assert.ok(first);
    assert.equal(prompts.length, 1);

    db.dailyBriefs.updateConfig({ deliverToBridgeIds: [b] });
    const second = await service.checkScheduledBrief(new Date("2026-12-28T08:02:00Z"));
    assert.ok(second);
    assert.equal(second.id, first.id);
    assert.equal(prompts.length, 1);
    assert.deepEqual(sent, [b]);
    assert.equal(db.dailyBriefs.getConfig().lastScheduledDateKey, "2026-12-28");
  });
});

it("runs the evening brief even when morning brief delivery keeps failing", async () => {
  await withFixture(async ({ db, service, issue, bridge, offline, messages, sent }) => {
    const a = bridge("1");
    issue("TANDA-SINTETIS", true);
    db.dailyBriefs.updateConfig({
      enabled: true,
      hour: 8,
      minute: 0,
      eveningEnabled: true,
      eveningHour: 18,
      eveningMinute: 0,
      timezone: "UTC",
      deliverToInbox: true,
      deliverToBridgeIds: [a],
      includeKanbanSummary: true,
      briefMode: "delta",
      requireDailyProof: true,
    });
    offline.add(a);

    await service.checkScheduledBrief(new Date("2026-12-28T08:01:00Z"));
    assert.deepEqual(
      db.dailyBriefs.listBriefs(8).map((row) => row.kind),
      ["morning"],
    );
    assert.equal(messages.length, 1);

    // At 18:01, bridge A is still offline, but evening brief must still be created and delivered to Inbox.
    await service.checkScheduledBrief(new Date("2026-12-28T18:01:00Z"));
    assert.deepEqual(
      db.dailyBriefs
        .listBriefs(8)
        .map((row) => row.kind)
        .sort(),
      ["evening", "morning"],
    );
    assert.equal(messages.length, 2); // morning inbox + evening inbox
    assert.deepEqual(sent, []);

    // Once bridge A recovers at 18:02, both morning and evening complete delivery cleanly.
    offline.clear();
    await service.checkScheduledBrief(new Date("2026-12-28T18:02:00Z"));
    const cfg = db.dailyBriefs.getConfig();
    assert.equal(cfg.lastScheduledDateKey, "2026-12-28");
    assert.equal(cfg.lastEveningDateKey, "2026-12-28");
    assert.deepEqual(sent, [a, a]);
    assert.equal(messages.length, 4); // 2 inbox + 2 outbound bridges
    assert.equal(await service.checkScheduledBrief(new Date("2026-12-28T18:05:00Z")), null);
  });
});

it("rebuilds a pre-upgrade brief row lacking a stored fingerprint when Kanban filter is disabled", async () => {
  await withFixture(async ({ db, service, issue, bridge, offline, messages, sent }) => {
    const a = bridge("1");
    issue("TANDA-SINTETIS", true);
    db.dailyBriefs.updateConfig({
      enabled: true,
      hour: 8,
      minute: 0,
      timezone: "UTC",
      deliverToInbox: true,
      deliverToBridgeIds: [a],
      includeKanbanSummary: true,
      briefMode: "delta",
      requireDailyProof: true,
    });
    offline.add(a);
    const first = await service.checkScheduledBrief(new Date("2026-12-28T08:01:00Z"));
    assert.ok(first);
    // Simulate a legacy row created before fingerprint tracking existed.
    db.setSetting("daily_brief_content_fingerprints_json", "{}");

    offline.clear();
    db.dailyBriefs.updateConfig({ includeKanbanSummary: false });

    const second = await service.checkScheduledBrief(new Date("2026-12-28T08:02:00Z"));
    assert.ok(second);
    assert.equal(second.id, first.id);
    assert.deepEqual(sent, [a]);
    assert.doesNotMatch(messages[1] ?? "", /TANDA-SINTETIS/);
    assert.doesNotMatch(second.markdown, /TANDA-SINTETIS/);
  });
});
