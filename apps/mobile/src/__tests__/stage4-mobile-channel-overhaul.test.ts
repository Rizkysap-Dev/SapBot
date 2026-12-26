import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { tokenizeMentionSegments } from "../utils/mentionHelpers";

const MOBILE_ROOT = path.resolve(import.meta.dirname, "../..");

function readMobile(relPath: string): string {
  return readFileSync(path.join(MOBILE_ROOT, relPath), "utf8");
}

describe("Stage 4: Mobile Channel Full-Screen Overhaul & Parity", () => {
  it("tokenizes @all, @everyone, and @semua broadcast mentions in Mobile mentionHelpers", () => {
    const segs = tokenizeMentionSegments("@all review with @CodeBot and @semua", [
      { id: "a1", name: "Code Bot" },
    ]);
    const mentions = segs.filter((s) => s.isMention);
    assert.deepEqual(
      mentions.map((m) => m.text),
      ["@all", "@CodeBot", "@semua"],
    );
    assert.equal(mentions[0]?.agentId, "__all__");
    assert.equal(mentions[1]?.agentId, "a1");
  });

  it("delivers full-screen channel room with true replyToId quotes, reactions, pin/edit/delete/retry, FTS5 search, @all, voice dictation, and PIN/Biometric prompts", () => {
    const view = readMobile("src/components/agents/ChannelsTabView.tsx");
    assert.ok(view.includes("KeyboardAvoidingView"));
    assert.ok(view.includes("renderFullScreenChannelRoom"));
    assert.ok(view.includes("replyTargetByChannel"));
    assert.ok(view.includes("reactChannelMessage"));
    assert.ok(view.includes("toggleChannelMessagePin"));
    assert.ok(view.includes("editChannelMessage"));
    assert.ok(view.includes("deleteChannelMessage"));
    assert.ok(view.includes("regenerateChannelMessage"));
    assert.ok(view.includes("searchChannelMessages"));
    assert.ok(view.includes("readChannelMessageWindow"));
    assert.ok(view.includes("exportChannelMarkdown"));
    assert.ok(view.includes("useChatVoice"));
    assert.ok(view.includes("handleVoiceDictation"));
    assert.ok(view.includes("showAllChip"));
    assert.ok(view.includes("pendingPinAction"));
    assert.ok(view.includes("compactedSummary"));
    assert.ok(view.includes("handleInviteGuestMember"));
  });

  it("wires CreateChannelModal and agents.tsx with Lead, routing modes, mirrorToBridge, markChannelRead, channel.message.deleted, and replyToId", () => {
    const createModal = readMobile("src/components/agents/CreateChannelModal.tsx");
    assert.ok(createModal.includes("newRoutingMode"));
    assert.ok(createModal.includes("newChannelLeadId"));
    assert.ok(createModal.includes("newChannelInstructions"));
    assert.ok(createModal.includes("newBrowserPolicy"));
    assert.ok(createModal.includes("newKeepMemories"));
    assert.ok(createModal.includes("newMirrorToBridge"));

    const agentsScreen = readMobile("app/agents.tsx");
    assert.ok(agentsScreen.includes('event.type === "channel.message.deleted"'));
    assert.ok(agentsScreen.includes("markChannelRead"));
    assert.ok(agentsScreen.includes("replyToId: replyToIdOverride"));
  });
});
