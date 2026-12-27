import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { selectDisplayCheckpointByMessage, WorkflowNodeSchema, WsServerEventSchema } from "@sapbot/contracts";
import { BridgeIngressService } from "./runtime/bridge-ingress-service.js";
import { computeNextRunIso, matchesCron } from "./runtime/cron.js";
import { RoutineWorkflowService } from "./runtime/routine-workflow-service.js";
import { TurnRunner } from "./runtime/turn-runner.js";
import { executeWorkflowGraph, generateRoutinesIcsCalendar } from "./services/workflow-runner.js";
import { SapBotDatabase } from "./storage/database.js";

function fixture(file = ":memory:") {
  const db = new SapBotDatabase(file);
  const { agent, defaultThread } = db.createAgent({
    name: "Test",
    role: "Assistant",
    accent: "sky",
    providerId: "openai",
    model: "gpt-4.1",
    systemPrompt: "",
    workspacePath: "/tmp/synthetic",
    permissionMode: "workspace-only",
  });
  return { db, agentId: agent.id, threadId: defaultThread.id };
}
it("retains searchable original messages outside the compacted AI context", () => {
  const { db, agentId, threadId } = fixture();
  try {
    const original = `early decision ${"x".repeat(4000)}`;
    for (let i = 0; i < 111; i++)
      db.createMessage({
        threadId,
        agentId,
        role: "assistant",
        status: "completed",
        content: i ? String(i) : original,
      });
    const summary = db.compactThread(threadId);
    assert.match(summary.compactedSummary, /early decision/);
    assert.equal(db.listMessages(threadId).length, 6);
    assert.equal(db.readMessageWindow(threadId, { limit: 120 })[0]?.content, original);
  } finally {
    db.close();
  }
});
it("keeps queue edits, cancellations, session reset and history consistent", () => {
  const { db, agentId, threadId } = fixture();
  try {
    const message = db.createMessage({
      threadId,
      agentId,
      role: "user",
      status: "completed",
      content: "first",
    });
    const enq = () =>
      db.enqueueMessage({
        agentId,
        threadId,
        prompt: "first",
        attachments: [],
        context: { userMessageId: message.id, triggerOrigin: "routine", nonInteractive: true },
      });
    const q = enq();
    db.updateQueueItemPrompt(q.id, "updated");
    assert.equal(db.getMessage(message.id)?.content, "updated");
    assert.equal(JSON.parse(db.queuedContexts()[0]?.context ?? "{}").triggerOrigin, "routine");
    db.cancelQueueItem(q.id);
    assert.equal(db.getMessage(message.id)?.status, "interrupted");
    db.saveProviderSession(agentId, threadId, "openai", "s");
    db.saveProviderSession(agentId, threadId, "openai", "s2", "alt");
    const pending = enq();
    const other = db.createThread(agentId, "Other");
    const keep = db.enqueueMessage({ agentId, threadId: other.id, prompt: "keep", attachments: [] });
    db.cancelQueueItem(keep.id);
    db.clearThreadMessages(threadId);
    assert.equal(db.getQueueItem(q.id), null);
    assert.equal(db.getQueueItem(pending.id), null);
    assert.equal(db.getQueueItem(keep.id)?.prompt, "keep");
    assert.equal(db.getProviderSession(agentId, threadId, "openai"), null);
    assert.equal(db.getProviderSession(agentId, threadId, "openai", "alt"), null);
    assert.equal(db.listPendingQueue(agentId).length, 0);
  } finally {
    db.close();
  }
});
it("ESTOP prevents steering, then pauses retries between deliveries without charging attempts", async () => {
  const { db, agentId, threadId } = fixture();
  let stopped = true;
  try {
    const q = db.enqueueMessage({ agentId, threadId, prompt: "test", attachments: [] });
    const deps = { db, isDisposed: () => false, isEstopEngaged: () => stopped };
    const runner = new TurnRunner(deps as ConstructorParameters<typeof TurnRunner>[0]);
    assert.equal(await runner.steerQueueItemNow(q.id), false);
    assert.equal(db.getQueueItem(q.id)?.status, "queued");
    stopped = false;
    const bridge = new BridgeIngressService({
      ...deps,
      sendChannelMessage: async () => {
        stopped = true;
        return {} as never;
      },
    } as unknown as ConstructorParameters<typeof BridgeIngressService>[0]);
    for (let i = 0; i < 3; i++)
      db.enqueueOutboundDelivery({
        targetType: "channel",
        targetId: "fake",
        payload: { content: String(i) },
      });
    assert.equal(await bridge.drainOutboundDeliveries(), 1);
    assert.deepEqual(
      db.listDueOutboundDeliveries().map((r) => r.attempts),
      [0, 0],
    );
  } finally {
    db.close();
  }
});

it("runs only the selected trigger, pins its graph and reconciles pending delivery exactly once", async () => {
  const { db } = fixture();
  try {
    const zone = db.getServerSettings().timezone;
    const now = new Date("2026-12-18T10:00:00Z");
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: zone }).format(now),
    );
    const graph = db.createWorkflow({
      name: "Shifts",
      description: "",
      steps: [],
      nodes: ["am", "pm"].flatMap((id, i) => [
        WorkflowNodeSchema.parse({
          id,
          kind: "trigger",
          title: id,
          x: 0,
          y: i,
          scheduleCron: `0 ${(hour + i) % 24} * * *`,
        }),
        WorkflowNodeSchema.parse({
          id: `${id}out`,
          kind: "output",
          title: id,
          x: 50,
          y: i,
          outputTargetType: "channel",
          outputTargetId: id,
        }),
      ]),
      edges: ["am", "pm"].map((id) => ({
        id,
        fromNodeId: id,
        toNodeId: `${id}out`,
        branch: "always" as const,
      })),
    });
    const targets: string[] = [];
    const service: RoutineWorkflowService = new RoutineWorkflowService({
      db,
      isDisposed: () => false,
      emit: () => {},
      runWorkflow: (...args: Parameters<RoutineWorkflowService["runWorkflow"]>) =>
        service.runWorkflow(...args),
      deliverOrEnqueueOutbound: async (input: Parameters<SapBotDatabase["enqueueOutboundDelivery"]>[0]) => {
        targets.push(input.targetId);
        return { deliveredImmediately: false, deliveryId: db.enqueueOutboundDelivery(input).id };
      },
    } as unknown as ConstructorParameters<typeof RoutineWorkflowService>[0]);
    assert.equal(await service.tickScheduledWorkflows(now), 1);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(targets, ["am"]);
    const run = db.listWorkflowRuns(graph.id)[0];
    assert.ok(run);
    assert.equal(run.status, "interrupted");
    const pending = run.stepResults.find((s) => s.sideEffectStatus === "pending");
    assert.ok(pending?.deliveryId);
    db.updateWorkflow({ id: graph.id, name: "Changed" });
    assert.equal(db.getRunSnapshot(run.id)?.wf.name, "Shifts");
    db.markOutboundDeliverySucceeded(pending.deliveryId);
    await service.reconcileDeliveries();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(db.getWorkflowRun(run.id)?.status, "completed");
    assert.deepEqual(targets, ["am"]);
    assert.equal(await service.tickScheduledWorkflows(now), 0);
  } finally {
    db.close();
  }
});
it("does not substitute interval schedules and exports local clocks without prompt content", () => {
  const { db, agentId } = fixture();
  try {
    const base = { agentId, name: "report", prompt: "do not export", enabled: true, intervalMinutes: 60 };
    assert.throws(() => db.createRoutine({ ...base, cronExpression: "0 25 * * *" }), /cron/i);
    const expression = "0 9 29 2 1";
    const tz = "Asia/Jakarta";
    const next = computeNextRunIso(expression, 60, new Date("2026-12-18T12:00:00Z"), tz);
    assert.ok(matchesCron(expression, new Date(next), tz));
    const routine = db.createRoutine({ ...base, cronExpression: "0 9 1 * *" });
    const ics = generateRoutinesIcsCalendar([{ ...routine, nextRunAt: "2027-01-01T02:00:00Z" }], [], tz);
    assert.ok(ics.includes("DTSTART;TZID=Asia/Jakarta:20270101T090000"));
    assert.ok(ics.includes("RDATE:"));
    assert.doesNotMatch(ics, /HOURLY|do not export/);
  } finally {
    db.close();
  }
});
it("both previous-output aliases and a resumed note preserve workflow data", async () => {
  const { db, agentId } = fixture();
  try {
    const wf = db.createWorkflow({
      name: "notes",
      description: "",
      steps: [],
      nodes: ["prompt", "note", "agent"].map((kind, i) =>
        WorkflowNodeSchema.parse({
          id: String(i),
          title: kind,
          kind,
          agentId,
          x: i,
          y: 0,
          promptTemplate: ["{{input}}", "internal note", "{{prev}} {{previous}}"][i],
        }),
      ),
      edges: [0, 1].map((i) => ({
        id: String(i),
        fromNodeId: String(i),
        toNodeId: String(i + 1),
        branch: "always" as const,
      })),
    });
    const hooks = {
      runAgentPrompt: async ({ prompt }: { prompt: string }) => prompt,
      requestApproval: async () => true,
      deliverOutput: async () => {},
      onProgress: () => {},
    };
    const first = await executeWorkflowGraph(wf, "hello", agentId, hooks);
    assert.equal(first.finalOutput, "hello hello");
    const resumed = await executeWorkflowGraph(wf, "hello", agentId, {
      ...hooks,
      previousResults: first.results.slice(0, 2),
    });
    assert.equal(resumed.finalOutput, first.finalOutput);
  } finally {
    db.close();
  }
});

it("will not replay an acknowledged operation after losing the local receipt", async () => {
  const { db } = fixture();
  try {
    let calls = 0;
    const service = new BridgeIngressService({
      db,
      isDisposed: () => false,
      sendChannelMessage: async () => {
        calls++;
        return {} as never;
      },
    } as unknown as ConstructorParameters<typeof BridgeIngressService>[0]);
    const original = db.markOutboundDeliverySucceeded.bind(db);
    db.markOutboundDeliverySucceeded = () => {
      throw new Error("disk unavailable");
    };
    await assert.rejects(
      service.deliverOrEnqueueOutbound({
        targetType: "channel",
        targetId: "room",
        payload: { content: "once", deliveryKey: "once" },
      }),
      /disk unavailable/,
    );
    db.markOutboundDeliverySucceeded = original;
    await service.drainOutboundDeliveries(new Date(Date.now() + 130000));
    assert.equal(calls, 1);
    assert.equal(db.findOutboundByKey("once")?.status, "uncertain");
  } finally {
    db.close();
  }
});

it("restores only valid queue origins from disk while stopped and keeps pending prompts out of summaries", () => {
  const root = mkdtempSync(path.join(tmpdir(), "sapbot-queue-test-"));
  const file = path.join(root, "test.db");
  const { db, agentId, threadId } = fixture(file);
  try {
    const user = db.createMessage({
      agentId,
      threadId,
      role: "user",
      status: "completed",
      content: "future task",
    });
    const item = { agentId, threadId, prompt: user.content, attachments: [] };
    const queued = db.enqueueMessage({
      ...item,
      context: {
        userMessageId: user.id,
        nonInteractive: true,
        triggerOrigin: "routine",
        overrideModel: "example",
      },
    });
    const invalid = db.enqueueMessage({
      ...item,
      context: { userMessageId: user.id, triggerOrigin: "unknown" },
    });
    const legacy = db.enqueueMessage(item);
    for (let i = 0; i < 8; i++)
      db.createMessage({ agentId, threadId, role: "assistant", status: "completed", content: "prior" });
    db.close();
    const reopened = new SapBotDatabase(file);
    try {
      const runner = new TurnRunner({
        db: reopened,
        isDisposed: () => false,
        isEstopEngaged: () => true,
        emit: () => {},
      } as unknown as ConstructorParameters<typeof TurnRunner>[0]);
      runner.resumeQueuedTurns();
      assert.equal(reopened.getQueueItem(queued.id)?.status, "queued");
      assert.equal(reopened.getQueueItem(invalid.id)?.status, "failed");
      assert.equal(reopened.getQueueItem(legacy.id)?.status, "failed");
      let ids: string[] = [];
      reopened.compactThread(threadId, 2, {
        onArchived: (rows) => {
          ids = rows.map((m) => m.id);
        },
      });
      assert.equal(ids.includes(user.id), false);
      assert.equal(ids.length, 6);
      assert.equal(runner.cancelTurn(agentId, user.id), true);
      assert.equal(reopened.getMessage(user.id)?.status, "interrupted");
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it("rolls back a new routine and earlier links when a later handoff fails", () => {
  const { db, agentId } = fixture();
  try {
    const routine = { agentId, name: "Morning", prompt: "go", enabled: true, intervalMinutes: 60 };
    const { agent: recipient } = db.createAgent({
      name: "Receiver",
      role: "Assistant",
      accent: "sky",
      providerId: "openai",
      model: "test",
      systemPrompt: "",
      workspacePath: "/tmp/synthetic-receiver",
      permissionMode: "workspace-only",
    });
    const first = { toAgentId: recipient.id, instruction: "test" };
    assert.throws(
      () => db.createRoutine({ ...routine, handoffs: [first, { ...first, toAgentId: "missing-agent" }] }),
      /target no longer exists/,
    );
    assert.equal(db.listRoutines(agentId).length, 0);
    assert.equal(db.listRoutineFlowLinks().length, 0);
    const saved = db.createRoutine({ ...routine, handoffs: [first] });
    assert.equal(db.listRoutineFlowLinks(saved.id).length, 1);
  } finally {
    db.close();
  }
});
it("pages backwards through a compacted channel without duplicating the boundary", () => {
  const { db, agentId } = fixture();
  try {
    const channel = db.createChannel({ name: "archive", topic: "sample", memberAgentIds: [agentId] });
    for (let i = 0; i < 210; i++)
      db.createChannelMessage({
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "User",
        content: String(i),
      });
    db.compactChannel(channel.id);
    assert.equal(db.listChannelMessages(channel.id).length, 8);
    const latest = db.listChannelMessages(channel.id, 200, { includeArchive: true });
    const older = db.listChannelMessages(channel.id, 200, { includeArchive: true, before: latest[0]?.id });
    assert.deepEqual(
      [...older, ...latest].map((m) => m.content),
      Array.from({ length: 210 }, (_, i) => String(i)),
    );
  } finally {
    db.close();
  }
});

it("preserves sequence on WsServerEventSchema, uses reconnectable 1013 close on resync, and selects active restored checkpoints across chains", () => {
  const parsed = WsServerEventSchema.parse({
    type: "settings.changed",
    globalTurboModeEnabled: true,
    sequence: 42,
  });
  assert.equal(parsed.sequence, 42);

  // Both Desktop & Mobile MUST use 1013 (not terminal auth 4001) on stream-gap resync
  const repoRoot = path.resolve(import.meta.dirname, "../../..");
  const desktopRemote = readFileSync(path.join(repoRoot, "apps/desktop/src/main/remote-manager.ts"), "utf8");
  const mobileClient = readFileSync(path.join(repoRoot, "apps/mobile/src/client.ts"), "utf8");
  assert.ok(desktopRemote.includes('ws.close(1013, "Resync required")'));
  assert.ok(!desktopRemote.includes('ws.close(4001, "Resync required")'));
  assert.ok(mobileClient.includes('currentSocket.close(1013, "Resync required")'));
  assert.ok(!mobileClient.includes('currentSocket.close(4001, "Resync required")'));

  // Checkpoint selection stays consistent across DESC reload and undo-restore chains
  const c1 = {
    id: "c1",
    messageId: "m1",
    createdAt: "2026-12-19T01:00:00.000Z",
    restoredAt: "2026-12-19T01:05:00.000Z",
    restoredSafetyCheckpointId: "s1",
  };
  const s1 = {
    id: "s1",
    messageId: "m1",
    createdAt: "2026-12-19T01:05:00.000Z",
    restoredAt: null as string | null,
    restoredSafetyCheckpointId: null as string | null,
  };
  assert.equal(selectDisplayCheckpointByMessage([s1, c1]).m1?.id, "c1");

  const s1Undone = {
    ...s1,
    restoredAt: "2026-12-19T01:10:00.000Z",
    restoredSafetyCheckpointId: "s2",
  };
  const s2 = {
    id: "s2",
    messageId: "m1",
    createdAt: "2026-12-19T01:10:00.000Z",
    restoredAt: null,
    restoredSafetyCheckpointId: null,
  };
  assert.equal(selectDisplayCheckpointByMessage([s2, s1Undone, c1]).m1?.id, "s1");
});

it("isolates invalid/unreachable cron routines during ICS export and recovers missing delivery rows in reconcileDeliveries", async () => {
  const { db, agentId } = fixture();
  try {
    const good = db.createRoutine({
      agentId,
      name: "Good Routine",
      prompt: "ok",
      intervalMinutes: 60,
      cronExpression: "0 9 * * *",
      enabled: true,
    });
    const bad = {
      ...good,
      id: "legacy-bad-cron",
      name: "Unreachable Feb 31",
      cronExpression: "0 9 31 2 *",
    };
    const ics = generateRoutinesIcsCalendar([good, bad], db.listAgents(), "Invalid/Timezone");
    assert.ok(ics.includes("Good Routine"));
    assert.ok(ics.includes("END:VCALENDAR"));

    // Pending workflow whose outbound delivery row was pruned must resolve to failed/uncertain instead of stalling
    const wf = db.createWorkflow({
      name: "Stale Delivery",
      description: "",
      steps: [{ id: "s1", name: "Step 1", agentId, promptTemplate: "x" }],
    });
    const run = db.createWorkflowRun(wf.id, "manual", [], undefined, {
      wf,
    });
    db.updateWorkflowRun(
      run.id,
      "interrupted",
      [
        {
          stepId: "s1",
          stepName: "Step 1",
          agentId,
          status: "interrupted",
          output: "",
          sideEffectStatus: "pending",
          deliveryId: "del-pruned",
          deliveryKey: "key-pruned",
          startedAt: new Date().toISOString(),
          completedAt: null,
        },
      ],
      null,
    );
    const svc = new RoutineWorkflowService({
      db,
      emit: () => {},
      isDisposed: () => false,
    } as unknown as ConstructorParameters<typeof RoutineWorkflowService>[0]);
    await svc.reconcileDeliveries();
    const after = db.getWorkflowRun(run.id);
    assert.equal(after?.status, "failed");
    assert.equal(after?.stepResults[0]?.sideEffectStatus, "uncertain");
  } finally {
    db.close();
  }
});
