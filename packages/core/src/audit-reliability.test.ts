import assert from "node:assert/strict";
import { it } from "node:test";
import { WorkflowNodeSchema } from "@sapbot/contracts";
import { BridgeIngressService } from "./runtime/bridge-ingress-service.js";
import { computeNextRunIso, matchesCron } from "./runtime/cron.js";
import { RoutineWorkflowService } from "./runtime/routine-workflow-service.js";
import { TurnRunner } from "./runtime/turn-runner.js";
import { executeWorkflowGraph, generateRoutinesIcsCalendar } from "./services/workflow-runner.js";
import { SapBotDatabase } from "./storage/database.js";

function fixture() {
  const db = new SapBotDatabase(":memory:");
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
    enq();
    db.clearThreadMessages(threadId);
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
    assert.equal(db.findOutboundByKey("once")?.status, "failed");
  } finally {
    db.close();
  }
});
