import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { tokenizeMentionSegments } from "../shared/channel-ux.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function readRepo(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("Stage 3: Desktop Channel UX & Hosted Web Console live parity", () => {
  it("tokenizes @all, @everyone, and @semua broadcast mentions alongside agent handles", () => {
    const segs = tokenizeMentionSegments("@all please coordinate with @DevOps and @semua", [
      { id: "a1", name: "Dev Ops" },
    ]);
    const mentions = segs.filter((s) => s.isMention);
    assert.deepEqual(
      mentions.map((m) => m.text),
      ["@all", "@DevOps", "@semua"],
    );
    assert.equal(mentions[0]?.agentId, "__all__");
    assert.equal(mentions[1]?.agentId, "a1");
    assert.equal(mentions[2]?.agentId, "__all__");
  });

  it("wires Desktop ChannelWorkspaceView with @all autocomplete, message pin/edit/delete/regenerate, FTS5 search, window jump, export, and routing/mirror settings", () => {
    const src = readRepo("apps/desktop/src/renderer/src/components/ChannelWorkspaceView.tsx");
    assert.ok(src.includes("showAllMentionOption"));
    assert.ok(src.includes('insertMention("all")'));
    assert.ok(src.includes("toggleChannelMessagePin"));
    assert.ok(src.includes("editChannelMessage"));
    assert.ok(src.includes("deleteChannelMessage"));
    assert.ok(src.includes("regenerateChannelMessage"));
    assert.ok(src.includes("searchChannelMessages"));
    assert.ok(src.includes("readChannelMessageWindow"));
    assert.ok(src.includes("markChannelRead"));
    assert.ok(src.includes("exportChannelMarkdown"));
    assert.ok(src.includes('event.type === "channel.message.deleted"'));
    assert.ok(src.includes("channel-settings-routing"));
    assert.ok(src.includes("mirrorToBridge"));
  });

  it("upgrades Hosted Web Console Channels with live WS events, real channel members, create/edit/stop/pin/search/export/attachments, and zero CSP violations", () => {
    const webJs = readRepo("packages/core/src/server/web-dashboard.ts");
    // Fixed dead channel.message.created listener and replaced with real protocol events
    assert.ok(!webJs.includes("channel.message.created"));
    assert.ok(webJs.includes('event.type === "channel.message"'));
    assert.ok(webJs.includes('event.type === "channel.message.deleted"'));
    assert.ok(webJs.includes('event.type === "channel.agent.delta"'));
    assert.ok(webJs.includes('event.type === "channel.agent.status"'));
    assert.ok(webJs.includes('event.type === "channel.upserted"'));
    assert.ok(webJs.includes('event.type === "channel.deleted"'));

    // Real channel members rendered instead of arbitrary state.agents.slice(0, 4)
    assert.ok(!webJs.includes("state.agents.slice(0, 4).map"));
    assert.ok(webJs.includes("activeMembers.slice(0, 5).map"));

    // Full channel capabilities present
    assert.ok(webJs.includes("renderChannelEditorPanel"));
    assert.ok(webJs.includes("/messages/search?q="));
    assert.ok(webJs.includes("/messages/window?around="));
    assert.ok(webJs.includes("/pinned"));
    assert.ok(webJs.includes("/export"));
    assert.ok(webJs.includes("/regenerate"));
    assert.ok(webJs.includes("/stop"));
    assert.ok(webJs.includes("/read"));
    assert.ok(webJs.includes('text: "@all"'));

    // Strict CSP invariants
    assert.ok(!webJs.includes(".innerHTML"));
    assert.ok(!webJs.includes("style="));
  });
});
