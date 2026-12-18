import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { Message } from "@sapbot/contracts";
import { createStreamCursor, mergeHistoryPage } from "@sapbot/contracts";
import { hasStaleStreamingMessage, mergeLoadedThreadMessages } from "../shared/composer-perf.js";

function makeMsg(overrides: Partial<Message> & Pick<Message, "id">): Message {
  return {
    id: overrides.id,
    threadId: overrides.threadId ?? "thread-1",
    agentId: overrides.agentId ?? "agent-1",
    role: overrides.role ?? "assistant",
    content: overrides.content ?? "",
    reasoning: overrides.reasoning ?? "",
    attachments: overrides.attachments ?? [],
    toolCalls: overrides.toolCalls ?? [],
    blocks: overrides.blocks ?? [],
    pinned: overrides.pinned ?? false,
    reactions: overrides.reactions ?? {},
    status: overrides.status ?? "completed",
    errorMessage: overrides.errorMessage ?? null,
    createdAt: overrides.createdAt ?? "2026-12-15T19:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-15T19:00:00.000Z",
  };
}

describe("Desktop Stream Reconnect & Stale Streaming Reconciliation", () => {
  it("always lets terminal server messages overwrite stale live streaming bubbles", () => {
    const staleLive = makeMsg({
      id: "msg-1",
      status: "streaming",
      content: "Saya akan cek kanal #testing.",
      reasoning: "Extra reasoning buffered locally",
      toolCalls: [{ id: "tc-1", name: "list_channels", status: "running", input: "{}" }],
    });
    const serverCompleted = makeMsg({
      id: "msg-1",
      status: "completed",
      content: "Saya akan cek kanal #testing.\n\nKanal sudah dihapus.",
      reasoning: "",
      toolCalls: [],
      updatedAt: "2026-12-15T19:07:21.000Z",
    });

    const merged = mergeLoadedThreadMessages([serverCompleted], [staleLive], "thread-1");
    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.status, "completed");
    assert.equal(merged[0]?.content, serverCompleted.content);
  });

  it("keeps live streaming deltas only when server snapshot is also still streaming and shorter", () => {
    const serverStreaming = makeMsg({
      id: "msg-live",
      status: "streaming",
      content: "Partial",
    });
    const aheadLive = makeMsg({
      id: "msg-live",
      status: "streaming",
      content: "Partial delta ahead",
    });

    const merged = mergeLoadedThreadMessages([serverStreaming], [aheadLive], "thread-1");
    assert.equal(merged[0]?.status, "streaming");
    assert.equal(merged[0]?.content, "Partial delta ahead");
  });

  it("preserves previously loaded earlier history chronologically ahead of refreshed latest window", () => {
    const olderHistory = makeMsg({
      id: "msg-old",
      createdAt: "2026-12-15T10:00:00.000Z",
      content: "Older history",
    });
    const latestFromServer = makeMsg({
      id: "msg-new",
      createdAt: "2026-12-15T20:00:00.000Z",
      content: "Latest completed",
    });
    const deletedOrphan = makeMsg({
      id: "msg-deleted",
      createdAt: "2026-12-15T20:05:00.000Z",
      status: "completed",
      content: "Should not linger",
    });
    const inFlight = makeMsg({
      id: "msg-inflight",
      createdAt: "2026-12-15T20:10:00.000Z",
      status: "streaming",
      content: "Just started...",
    });

    const merged = mergeLoadedThreadMessages(
      [latestFromServer],
      [olderHistory, deletedOrphan, inFlight],
      "thread-1",
    );
    assert.deepEqual(
      merged.map((m) => m.id),
      ["msg-old", "msg-new", "msg-inflight"],
    );
  });

  it("keeps terminal updates received while an older request was in flight", () => {
    const done = makeMsg({ id: "done", content: "finished" });
    const next = makeMsg({ id: "next", content: "also finished" });
    const stale = makeMsg({ id: "done", status: "streaming" });
    assert.deepEqual(mergeLoadedThreadMessages([stale], [done, next], "thread-1", true), [done, next]);
  });
  it("detects stale streaming messages accurately excluding the newly completed message", () => {
    const msgs = [makeMsg({ id: "m1", status: "streaming" }), makeMsg({ id: "m2", status: "completed" })];
    assert.equal(hasStaleStreamingMessage(msgs, "thread-1", "m2"), true);
    assert.equal(hasStaleStreamingMessage(msgs, "thread-1", "m1"), false);
    assert.equal(hasStaleStreamingMessage(msgs, "other-thread"), false);
  });

  it("wires remote reconnect sync and stale streaming reconciliation in Desktop hooks and Channels", () => {
    const hookSrc = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/hooks/useWorkspaceStream.ts"),
      "utf8",
    );
    assert.ok(hookSrc.includes("onConnectionState"));
    assert.ok(hookSrc.includes("reconcileThreadMessages"));
    assert.ok(hookSrc.includes("hasStaleStreamingMessage"));
    assert.ok(hookSrc.includes("mergeLoadedThreadMessages"));

    const channelSrc = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/components/ChannelWorkspaceView.tsx"),
      "utf8",
    );
    assert.ok(channelSrc.includes("transitionedToConnected"));
  });
});

it("merges channel pages while retaining new posts and reaction changes", () => {
  const before = makeMsg({ id: "before" });
  const live = { ...before, reactions: { ok: ["viewer"] } };
  const newest = makeMsg({ id: "latest" });
  const older = makeMsg({ id: "older" });
  assert.deepEqual(mergeHistoryPage([older, before], [live, newest], [before]), [older, live, newest]);
  assert.deepEqual(mergeHistoryPage([live], [before], [before]), [live]);
});

it("requests a new snapshot after a lost event and starts a new cursor per connection", () => {
  const accepts = createStreamCursor();
  assert.equal(accepts(undefined), true);
  assert.equal(accepts(32), true);
  assert.equal(accepts(33), true);
  assert.equal(accepts(35), false);
  assert.equal(createStreamCursor()(98), true);
});
