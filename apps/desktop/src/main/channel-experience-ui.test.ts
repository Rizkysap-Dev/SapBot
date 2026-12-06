import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  type ChannelLiveActivityEntry,
  filterChannelMentionAgents,
  findAtMentionToken,
  insertAtMentionText,
  reduceChannelActivityMap,
} from "../shared/channel-ux.js";

function makeAgent(partial: { id: string; name: string; role?: string; description?: string }) {
  return {
    id: partial.id,
    name: partial.name,
    role: partial.role ?? "Agent",
    description: partial.description ?? "",
  };
}

describe("Channel UX Helpers & Component Integration", () => {
  it("findAtMentionToken detects active @query at caret and ignores non-mention @ inside tokens", () => {
    assert.deepEqual(findAtMentionToken("@lead", 5), {
      query: "lead",
      tokenStart: 0,
      tokenEnd: 5,
    });
    assert.deepEqual(findAtMentionToken("ask @Sec review this", 8), {
      query: "sec",
      tokenStart: 4,
      tokenEnd: 8,
    });
    assert.equal(findAtMentionToken("email test@example.com", 22), null);
    assert.equal(findAtMentionToken("@lead review", 12), null);
  });

  it("filterChannelMentionAgents orders Channel Lead -> Members -> Guests and searches role/description", () => {
    const guest = makeAgent({
      id: "g1",
      name: "Guest Writer",
      role: "Copywriter",
      description: "Release notes",
    });
    const member = makeAgent({ id: "m1", name: "Sec Bot", role: "Security" });
    const lead = makeAgent({ id: "l1", name: "Lead Dev", role: "Architect" });

    const ranked = filterChannelMentionAgents(
      [guest, member, lead],
      { ownerAgentId: "l1", memberAgentIds: ["m1", "l1"] },
      "",
    );
    assert.deepEqual(
      ranked.map((a) => a.id),
      ["l1", "m1", "g1"],
    );

    const byDesc = filterChannelMentionAgents(
      [guest, member, lead],
      { ownerAgentId: "l1", memberAgentIds: ["m1", "l1"] },
      "release",
    );
    assert.deepEqual(
      byDesc.map((a) => a.id),
      ["g1"],
    );
  });

  it("insertAtMentionText replaces active @token or inserts cleanly at caret", () => {
    const replaced = insertAtMentionText("Hi @lea please check", 7, "Lead Dev", {
      tokenStart: 3,
      tokenEnd: 7,
    });
    assert.equal(replaced.nextText, "Hi @LeadDev please check");
    assert.equal(replaced.nextCursorIndex, 12);

    const insertedMid = insertAtMentionText("Checkthis", 5, "Sec Bot", null);
    assert.equal(insertedMid.nextText, "Check @SecBot this");
    assert.equal(insertedMid.nextCursorIndex, 14);
  });

  it("reduceChannelActivityMap tracks queued/thinking/tool per process and clears on terminal states", () => {
    let state: Record<string, ChannelLiveActivityEntry> = {};
    state = reduceChannelActivityMap(state, "ch-1", {
      channelId: "ch-1",
      agentId: "a1",
      agentName: "Lead",
      processId: "p1",
      stage: "queued",
      updatedAt: "2026-12-06T00:00:00Z",
    });
    state = reduceChannelActivityMap(state, "ch-1", {
      channelId: "ch-1",
      agentId: "a1",
      agentName: "Lead",
      processId: "p1",
      stage: "tool",
      toolName: "read_file",
      updatedAt: "2026-12-06T00:00:01Z",
    });
    assert.equal(Object.keys(state).length, 1);
    assert.equal(state["a1:p1"]?.stage, "tool");
    assert.equal(state["a1:p1"]?.toolName, "read_file");

    // Different channel events do not pollute state
    state = reduceChannelActivityMap(state, "ch-1", {
      channelId: "ch-2",
      agentId: "a2",
      processId: "p2",
      stage: "thinking",
      updatedAt: "2026-12-06T00:00:02Z",
    });
    assert.equal(Object.keys(state).length, 1);

    // Terminal event deletes entry
    state = reduceChannelActivityMap(state, "ch-1", {
      channelId: "ch-1",
      agentId: "a1",
      processId: "p1",
      stage: "completed",
      updatedAt: "2026-12-06T00:00:03Z",
    });
    assert.equal(Object.keys(state).length, 0);
  });

  it("wires header channel switcher, floating outside-card actions, caret mention keyboard handling, and Channel Lead UI", () => {
    const channelView = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/components/ChannelWorkspaceView.tsx"),
      "utf8",
    );
    const appTsx = readFileSync(path.resolve(import.meta.dirname, "../renderer/src/App.tsx"), "utf8");

    assert.ok(appTsx.includes("channels={channels}"));
    assert.ok(appTsx.includes("onSelectChannel={(nextId) =>"));
    assert.ok(channelView.includes('aria-haspopup="listbox"'));
    assert.ok(channelView.includes("channel.agent.status"));
    assert.ok(channelView.includes("buildFloatingActions"));
    assert.ok(channelView.includes("handleQuoteMessage"));
    assert.ok(channelView.includes("handleCopyMessage"));
    assert.ok(
      channelView.includes('event.type === "channel.agent.status"') ||
        channelView.includes("channel.agent.status"),
    );
    assert.ok(channelView.includes("ArrowDown"));
    assert.ok(channelView.includes("insertAtMentionText"));
    assert.ok(channelView.includes("Channel Lead"));
  });
});
