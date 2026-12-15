import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { WorkspaceManager } from "@sapbot/core";
import { findAtMentionToken, tokenizeMentionSegments } from "../shared/channel-ux.js";

describe("Wave 12A — Binary/Media Workspace Preview & @Mention Highlight/Suggest", () => {
  it("returns isBinary + mimeType + resolvedPath for PNG, MP4, PDF, and null-byte binaries instead of UTF-8 garbage", () => {
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave12a-preview-"));
    try {
      const ws = new WorkspaceManager(tmpRoot);
      const agentDir = ws.ensureAgentWorkspace("Research Specialist", "researcher");
      writeFileSync(
        path.join(agentDir, "studio.png"),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
      );
      writeFileSync(
        path.join(agentDir, "clip.mp4"),
        Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]),
      );
      writeFileSync(path.join(agentDir, "blob.dat"), Buffer.from([0x41, 0x42, 0x00, 0x43]));
      writeFileSync(path.join(agentDir, "notes.md"), "# ECOCO Summary\n- Studio image", "utf8");

      const png = ws.readFilePreview(agentDir, "studio.png");
      assert.equal(png.isBinary, true);
      assert.equal(png.mimeType, "image/png");
      assert.equal(png.content, "");
      assert.ok(png.resolvedPath.endsWith("studio.png"));
      assert.equal(png.sizeBytes, 10);

      const mp4 = ws.readFilePreview(agentDir, "clip.mp4");
      assert.equal(mp4.isBinary, true);
      assert.equal(mp4.mimeType, "video/mp4");
      assert.equal(mp4.content, "");

      const dat = ws.readFilePreview(agentDir, "blob.dat");
      assert.equal(dat.isBinary, true);
      assert.equal(dat.mimeType, "application/octet-stream");
      assert.equal(dat.content, "");

      const md = ws.readFilePreview(agentDir, "notes.md");
      assert.equal(md.isBinary, false);
      assert.equal(md.mimeType, "text/markdown; charset=utf-8");
      assert.equal(md.content, "# ECOCO Summary\n- Studio image");
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("triggers @mention autocomplete after spaces, newlines, and delimiters without matching emails", () => {
    assert.deepEqual(findAtMentionToken("@soc", 4), { query: "soc", tokenStart: 0, tokenEnd: 4 });
    assert.deepEqual(findAtMentionToken("Halo\n@", 6), { query: "", tokenStart: 5, tokenEnd: 6 });
    assert.deepEqual(findAtMentionToken("cek (@res", 9), { query: "res", tokenStart: 5, tokenEnd: 9 });
    assert.deepEqual(findAtMentionToken("ok,@cont", 8), { query: "cont", tokenStart: 3, tokenEnd: 8 });
    assert.equal(findAtMentionToken("alice@example", 13), null);
  });

  it("tokenizes @AgentSlug and @Agent Name mentions for colored composer & chat highlights", () => {
    const agents = [
      { id: "a1", name: "Social Media Manager" },
      { id: "a2", name: "Research Specialist" },
    ];
    const segments = tokenizeMentionSegments(
      "Tolong cek @SocialMediaManager dan @Research Specialist lalu kirim ke user@SocialMediaManager.id",
      agents,
    );
    const mentions = segments.filter((s) => s.isMention);
    assert.equal(mentions.length, 2);
    assert.equal(mentions[0]?.text, "@SocialMediaManager");
    assert.equal(mentions[0]?.agentId, "a1");
    assert.equal(mentions[1]?.text, "@Research Specialist");
    assert.equal(mentions[1]?.agentId, "a2");
  });

  it("wires media previews, mention backdrop, and Mobile mention suggest across UI files", () => {
    const channelView = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/components/ChannelWorkspaceView.tsx"),
      "utf8",
    );
    const modalView = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/components/AttachmentPreviewModal.tsx"),
      "utf8",
    );
    const markdownView = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/components/MarkdownBody.tsx"),
      "utf8",
    );
    const mobileChannels = readFileSync(
      path.resolve(import.meta.dirname, "../../../mobile/src/components/agents/ChannelsTabView.tsx"),
      "utf8",
    );

    assert.ok(channelView.includes("buildPreviewAttachmentFromFilePreview"));
    assert.ok(channelView.includes("composerMentionSegments"));
    assert.ok(modalView.includes("isVideoAttachment"));
    assert.ok(markdownView.includes("tokenizeMentionSegments"));
    assert.ok(mobileChannels.includes("mentionSuggestChip"));
    assert.ok(mobileChannels.includes("mentionAgents={agents}"));
  });
});
