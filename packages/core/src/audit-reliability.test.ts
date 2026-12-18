import assert from "node:assert/strict";
import { it } from "node:test";
import { BridgeIngressService } from "./runtime/bridge-ingress-service.js";
import { TurnRunner } from "./runtime/turn-runner.js";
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
