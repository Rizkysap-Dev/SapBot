import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { Message } from "@sapbot/contracts";
import {
  type AccumulatedMessageDelta,
  accumulateMessageDelta,
  applyAccumulatedMessageDeltas,
  createDebouncedDraftStorage,
  type DraftStorageBackend,
  type StreamToolCall,
} from "../shared/composer-perf.js";

function makeMessage(id: string, content = ""): Message {
  return {
    id,
    threadId: "thread-1",
    agentId: "agent-1",
    role: "assistant",
    content,
    reasoning: "",
    toolCalls: [],
    blocks: [],
    attachments: [],
    reactions: {},
    pinned: false,
    errorMessage: null,
    status: "streaming",
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
  };
}

describe("Desktop Composer & Stream Performance Helpers", () => {
  it("coalesces rapid draft writes and supports immediate flush before send/switch", async () => {
    const writes: Array<{ op: "set" | "remove"; key: string; value?: string }> = [];
    const store = new Map<string, string>();
    const backend: DraftStorageBackend = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        store.set(key, value);
        writes.push({ op: "set", key, value });
      },
      removeItem: (key) => {
        store.delete(key);
        writes.push({ op: "remove", key });
      },
    };

    const drafts = createDebouncedDraftStorage(40, backend);
    drafts.scheduleWrite("k1", "H");
    drafts.scheduleWrite("k1", "He");
    drafts.scheduleWrite("k1", "Hel");
    drafts.scheduleWrite("k1", "Hello");
    assert.equal(writes.length, 0);
    assert.equal(drafts.pendingCount(), 1);

    await new Promise((resolve) => setTimeout(resolve, 65));
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], { op: "set", key: "k1", value: "Hello" });

    drafts.scheduleWrite("k1", "");
    drafts.flush("k1");
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1], { op: "remove", key: "k1" });
    assert.equal(store.has("k1"), false);
  });

  it("replaces a failed draft even when the next attempt arrives in the same batch", () => {
    const pending = new Map<string, AccumulatedMessageDelta>();
    accumulateMessageDelta(pending, { messageId: "m", textDelta: " failed" });
    accumulateMessageDelta(pending, { messageId: "m", resetText: true });
    accumulateMessageDelta(pending, { messageId: "m", textDelta: "retry" });
    assert.equal(applyAccumulatedMessageDeltas([makeMessage("m", "old")], pending)[0]?.content, "retry");
  });

  it("accumulates and applies message.delta batches while preserving referential identity of unchanged messages", () => {
    const msg1 = makeMessage("m1", "Static previous reply");
    const msg2 = makeMessage("m2", "Hello");
    const prev = [msg1, msg2];

    const pending = new Map<string, AccumulatedMessageDelta>();
    const toolRunning: StreamToolCall = {
      id: "tc-1",
      name: "read_file",
      input: "{}",
      status: "running",
    };
    const toolDone: StreamToolCall = {
      id: "tc-1",
      name: "read_file",
      input: "{}",
      output: "ok",
      status: "completed",
    };

    accumulateMessageDelta(pending, { messageId: "m2", textDelta: " world" });
    accumulateMessageDelta(pending, { messageId: "m2", textDelta: "!", reasoningDelta: "step 1" });
    accumulateMessageDelta(pending, { messageId: "m2", toolCall: toolRunning });
    accumulateMessageDelta(pending, { messageId: "m2", toolCall: toolDone });

    const next = applyAccumulatedMessageDeltas(prev, pending);
    assert.equal(next[0], msg1, "Unchanged messages must retain identical reference for React.memo");
    assert.equal(next[1]?.content, "Hello world!");
    assert.equal(next[1]?.reasoning, "step 1");
    assert.equal(next[1]?.toolCalls.length, 1);
    assert.equal(next[1]?.toolCalls[0]?.status, "completed");
  });

  it("wires memoized Markdown, ChannelMessagesStream, debounced drafts, rAF resize, and stream delta batching", () => {
    const rendererRoot = path.resolve(import.meta.dirname, "../renderer/src");
    const markdownBody = readFileSync(path.join(rendererRoot, "components/MarkdownBody.tsx"), "utf8");
    const markdownCodeBlock = readFileSync(
      path.join(rendererRoot, "components/MarkdownCodeBlock.tsx"),
      "utf8",
    );
    const channelView = readFileSync(path.join(rendererRoot, "components/ChannelWorkspaceView.tsx"), "utf8");
    const chatComposer = readFileSync(path.join(rendererRoot, "components/ChatComposer.tsx"), "utf8");
    const streamHook = readFileSync(path.join(rendererRoot, "hooks/useWorkspaceStream.ts"), "utf8");

    assert.ok(markdownBody.includes("export const MarkdownBody = memo("));
    assert.ok(markdownCodeBlock.includes("export const HighlightedCodeBlock = memo("));
    assert.ok(markdownCodeBlock.includes("export const MermaidDiagramBlock = memo("));
    assert.ok(markdownCodeBlock.includes("export const MarkdownDataTable = memo("));
    assert.ok(channelView.includes("const ChannelMessageRow = memo("));
    assert.ok(channelView.includes("const ChannelMessagesStream = memo("));
    assert.ok(channelView.includes("createDebouncedDraftStorage"));
    assert.ok(channelView.includes("createRafTextareaResizer"));
    assert.ok(chatComposer.includes("createDebouncedDraftStorage"));
    assert.ok(chatComposer.includes("createRafTextareaResizer"));
    assert.ok(streamHook.includes("accumulateMessageDelta"));
    assert.ok(streamHook.includes("applyAccumulatedMessageDeltas"));
  });
});
