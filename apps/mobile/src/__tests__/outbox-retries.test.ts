import assert from "node:assert/strict";
import { it } from "node:test";
import {
  enqueueOfflineOutboxItemWithStorage as add,
  flushOfflineOutboxWithStorage as flush,
  listOfflineOutboxWithStorage as list,
  type OfflineOutboxStorageAdapter,
  removeOfflineOutboxItemWithStorage as remove,
} from "../offline/outboxCore";

function fixture() {
  const slots = new Map<string, string>();
  const storage: OfflineOutboxStorageAdapter = {
    readItem: async (k) => slots.get(k) ?? null,
    writeItem: async (k, data) => {
      slots.set(k, data);
    },
    deleteItem: async (k) => {
      slots.delete(k);
    },
  };
  const enqueue = (prompt: string, hostKey = "A") => add({ hostKey, prompt, agentId: "writer" }, storage);
  return { storage, slots, enqueue };
}

it("preserves concurrent appends during a single shared flush", async () => {
  const { storage, enqueue } = fixture();
  const [first, second] = await Promise.all([enqueue("one"), enqueue("two")]);
  assert.deepEqual(
    (await list("A", storage)).map((m) => m.id),
    [first.id, second.id],
  );
  let start!: () => void;
  let finish!: () => void;
  const sending = new Promise<void>((resolve) => {
    start = resolve;
  });
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let calls = 0;
  const sender = {
    sendMessage: async () => {
      calls++;
      start();
      await wait;
    },
  };
  const pending = Promise.all([flush("A", sender, storage), flush("A", sender, storage)]);
  await sending;
  const next = await enqueue("three");
  await remove("A", second.id, storage);
  finish();
  await pending;
  assert.equal(calls, 1);
  assert.deepEqual(
    (await list("A", storage)).map((m) => m.id),
    [next.id],
  );
});

it("retains all forty items when the queue is full", async () => {
  const { storage, enqueue } = fixture();
  for (let i = 0; i < 40; i++) await enqueue(String(i));
  await assert.rejects(enqueue("extra"), /full/i);
  assert.equal((await list("A", { ...storage }))[0]?.prompt, "0");
  assert.equal((await list("A", storage)).length, 40);
});

it("never mixes similar host names or silently replays legacy messages", async () => {
  const { storage, slots, enqueue } = fixture();
  const prefix = `url:https://example.invalid/${"long".repeat(16)}`;
  for (const [left, right] of [
    [`${prefix}1`, `${prefix}2`],
    ["foo:bar", "foo/bar"],
  ] as const) {
    await enqueue("private", left);
    assert.deepEqual(await list(right, storage), []);
  }
  const legacyKey = "sapbot.offline_outbox.v1.host_1";
  const item = {
    id: "legacy-one",
    agentId: "a",
    prompt: "verify",
    attachmentPaths: [],
    threadId: null,
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  slots.set(
    legacyKey,
    JSON.stringify([
      { ...item, hostKey: "host/1" },
      { ...item, id: "legacy-two", hostKey: "host:1" },
    ]),
  );
  assert.deepEqual(
    (await list("host/1", storage)).map((m) => m.id),
    ["legacy-one"],
  );
  assert.deepEqual(
    (await list("host:1", storage)).map((m) => m.id),
    ["legacy-two"],
  );
  let calls = 0;
  await flush(
    "host/1",
    {
      getHostInfo: async () => ({ messageOperationReceipts: true }),
      sendMessage: async () => {
        calls++;
      },
    },
    storage,
    { automatic: true },
  );
  assert.equal(calls, 0);
});

it("reuses an operation after a lost response and never retries automatically on legacy hosts", async () => {
  const { storage, enqueue } = fixture();
  const queued = await enqueue("one");
  const attempts: string[] = [];
  const sender = {
    getHostInfo: async () => ({ messageOperationReceipts: true }),
    sendMessage: async (
      _id: string,
      _text: string,
      _thread?: string | null,
      _paths?: string[],
      options?: { operationId?: string },
    ) => {
      const key = options?.operationId ?? "";
      attempts.push(key);
      if (attempts.length === 1) throw new Error("network timeout");
      return { operationId: key };
    },
  };
  await flush("A", sender, storage);
  await flush("A", { ...sender, getHostInfo: async () => ({}) }, { ...storage }, { automatic: true });
  assert.equal(attempts.length, 1);
  await flush("A", sender, { ...storage }, { automatic: true });
  assert.deepEqual(attempts, [queued.id, queued.id]);
  assert.deepEqual(await list("A", storage), []);
});

it("keeps the head and all following messages on a missing or unrelated receipt", async () => {
  const { storage, enqueue } = fixture();
  const first = await add(
    {
      hostKey: "A",
      agentId: "writer",
      prompt: "original",
      threadId: "thread",
      attachmentPaths: ["file"],
      operationId: "original-send",
    },
    storage,
  );
  await enqueue("next");
  for (const response of [{}, { operationId: "other-id" }]) {
    const result = await flush(
      "A",
      {
        getHostInfo: async () => ({ messageOperationReceipts: true }),
        sendMessage: async (agent, text, thread, paths, options) => {
          assert.deepEqual(
            [agent, text, thread, paths, options?.operationId],
            ["writer", "original", "thread", ["file"], first.id],
          );
          return response;
        },
      },
      storage,
      { automatic: true },
    );
    assert.equal(result.sentIds.length, 0);
    assert.deepEqual(
      result.remaining.map((m) => m.prompt),
      ["original", "next"],
    );
    assert.match(result.remaining[0]?.lastError ?? "", /unconfirmed/i);
  }
});

it("requires manual review after an uncertain send to a host that later upgrades", async () => {
  const { storage, enqueue } = fixture();
  const item = await enqueue("review");
  await flush(
    "A",
    {
      getHostInfo: async () => ({}),
      sendMessage: async () => {
        throw new Error("network timeout");
      },
    },
    storage,
  );
  let calls = 0;
  const sender = {
    getHostInfo: async () => ({ messageOperationReceipts: true }),
    sendMessage: async () => {
      calls++;
      return { operationId: item.id };
    },
  };
  await flush("A", sender, { ...storage }, { automatic: true });
  assert.equal(calls, 0);
  assert.deepEqual((await flush("A", sender, storage)).sentIds, [item.id]);
  assert.equal(calls, 1);
});

it("preserves unreadable storage and safely resumes a partially completed migration", async () => {
  const { slots, storage, enqueue } = fixture();
  const legacy = "sapbot.offline_outbox.v1.A";
  slots.set(legacy, "broken");
  await assert.rejects(enqueue("next"));
  assert.equal(slots.get(legacy), "broken");
  const row = await enqueue("old", "B");
  slots.set(legacy, JSON.stringify([{ ...row, hostKey: "A" }]));
  const write = storage.writeItem;
  storage.writeItem = async (key, data) => {
    if (key === legacy) throw new Error("disk full");
    await write(key, data);
  };
  await assert.rejects(list("A", storage), /disk full/);
  storage.writeItem = write;
  assert.deepEqual(
    (await list("A", { ...storage })).map((item) => item.id),
    [row.id],
  );
  assert.deepEqual(
    (await list("B", storage)).map((item) => item.prompt),
    ["old"],
  );
  assert.equal(slots.get(legacy), "[]");
});

it("retries only the messages confirmed in Inbox when storage changes before the next read", async () => {
  const { storage, enqueue } = fixture();
  const confirmed = await enqueue("reviewed");
  await enqueue("new");
  const pending = (await list("A", storage)).slice(1);
  const sent: string[] = [];
  const result = await flush(
    "A",
    {
      sendMessage: async (_agent, prompt) => {
        sent.push(prompt);
      },
    },
    storage,
    { confirmedIds: [confirmed.id] },
  );
  assert.deepEqual(sent, ["reviewed"]);
  assert.deepEqual(result.sentIds, [confirmed.id]);
  assert.deepEqual(result.remaining, pending);
});
