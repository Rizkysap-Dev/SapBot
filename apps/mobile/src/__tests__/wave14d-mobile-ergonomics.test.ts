import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  buildCandidateFilePaths,
  extractMessageFolderContexts,
  isMarkdownFile,
  isPdfAttachment,
  parseInlineTokens,
  resolveInlineFileChipTarget,
} from "../utils/markdownParser";

const MOBILE_ROOT = path.resolve(import.meta.dirname, "../..");

function readMobile(relPath: string): string {
  return fs.readFileSync(path.join(MOBILE_ROOT, relPath), "utf8");
}

describe("Wave 14D — Mobile Ergonomics, Native Clipboard, File Chips & Expandable Editors", () => {
  it("14D-1: resolves inline file chips with folder context, fixes space-containing links & checks both name/path for md/pdf", () => {
    assert.equal(resolveInlineFileChipTarget("README_FACT_SUMMARY.md"), "README_FACT_SUMMARY.md");
    assert.equal(resolveInlineFileChipTarget("scripts/build_video.py"), "scripts/build_video.py");
    assert.equal(
      resolveInlineFileChipTarget("index.ts"),
      null,
      "Bare code filename must not become file chip",
    );

    const folders = extractMessageFolderContexts(
      "Semua bahan ada di /data/sapbot/SapBot/Shared/affiliate-batch1-next/ dan Shared/guides/.",
    );
    assert.ok(folders.includes("/data/sapbot/SapBot/Shared/affiliate-batch1-next"));
    assert.ok(folders.includes("Shared/guides"));

    const candidates = buildCandidateFilePaths("README_FACT_SUMMARY.md", folders);
    assert.equal(candidates[0], "/data/sapbot/SapBot/Shared/affiliate-batch1-next/README_FACT_SUMMARY.md");
    assert.ok(candidates.includes("Shared/README_FACT_SUMMARY.md"));

    // Markdown links with spaces & parentheses
    const tokens = parseInlineTokens("[Brief Final](Shared/My Folder/Brief (v2).md)");
    const linkTok = tokens.find((t) => t.type === "link");
    assert.ok(linkTok && linkTok.type === "link");
    assert.equal(linkTok.workspacePath, "Shared/My Folder/Brief (v2).md");

    // isMarkdownFile & isPdfAttachment check both name and path
    assert.equal(isMarkdownFile("Fact Summary", undefined, "Shared/README_FACT_SUMMARY.md"), true);
    assert.equal(isPdfAttachment("Invoice April", undefined, "Shared/invoice.pdf"), true);

    const channelsTab = readMobile("src/components/agents/ChannelsTabView.tsx");
    const channelsPreview = readMobile("src/hooks/useChannelFilePreview.ts");
    assert.ok(
      channelsPreview.includes(".readFilePreview("),
      "Mobile channels must fallback to readFilePreview",
    );
    assert.ok(
      channelsTab.includes("Math.round(windowHeight * 0.86)"),
      "Channel reader should use 86% height",
    );

    const previewModals = readMobile("src/components/chat/ChatSearchAndPreviewModals.tsx");
    assert.ok(previewModals.includes("Math.round(windowHeight * 0.86)"));
    assert.ok(previewModals.includes("scrollable={false}"));
  });

  it("14D-2: installs expo-clipboard for 1-tap native copy and enables partial text selection with footer Copy/More buttons", () => {
    const pkg = JSON.parse(readMobile("package.json")) as { dependencies?: Record<string, string> };
    assert.ok(pkg.dependencies?.["expo-clipboard"], "expo-clipboard should be installed in apps/mobile");

    const clipboardUtil = readMobile("src/utils/clipboard.ts");
    assert.ok(clipboardUtil.includes('from "expo-clipboard"'));
    assert.ok(clipboardUtil.includes("Clipboard.setStringAsync"));

    const chatScreen = readMobile("app/chat/[agentId].tsx");
    assert.ok(chatScreen.includes("copyToClipboard(clean)"));
    assert.ok(!chatScreen.includes("Share.share({ message: clean })"));

    const bubble = readMobile("src/components/chat/ChatMessageBubble.tsx");
    assert.ok(bubble.includes("onCopyCode(item.content)"));
    assert.ok(bubble.includes('accessibilityLabel="Message actions"'));
    assert.ok(!bubble.includes("onLongPress={() => {\n          triggerHaptic"));
  });

  it("14D-3: provides ExpandableTextArea and wires multiline + expand across Channel, Chat Composer, CreateAgent & 7 prompt editors", () => {
    const eta = readMobile("src/components/ExpandableTextArea.tsx");
    assert.ok(eta.includes("export function ExpandableTextArea"));
    assert.ok(eta.includes("KeyboardSheetModal"));

    const files = [
      "src/components/agents/ChannelsTabView.tsx",
      "src/components/agents/CreateChannelModal.tsx",
      "src/components/agents/CreateAgentModal.tsx",
      "src/components/agents/RoutineEditorModal.tsx",
      "src/components/agents/WorkflowEditorModal.tsx",
      "src/components/settings/PinSecuritySection.tsx",
      "src/components/settings/VoiceModelSection.tsx",
      "src/components/settings/EstopAndMeetingsSection.tsx",
    ];
    for (const rel of files) {
      const src = readMobile(rel);
      assert.ok(src.includes("ExpandableTextArea"), `${rel} should use ExpandableTextArea`);
    }

    const composer = readMobile("src/components/chat/ChatComposer.tsx");
    assert.ok(composer.includes("composerExpanded"));
    assert.ok(composer.includes('accessibilityLabel="Expand message composer"'));
  });

  it("14D-4: moves channel streaming below messages, adds Copy/Quote, 1-tap Switch/Edit Agent, horizontal code scroll & 96% assistant bubble", () => {
    const channelsTab = readMobile("src/components/agents/ChannelsTabView.tsx");
    const msgMapIdx = channelsTab.indexOf("visibleMessages.map((msg)");
    const streamIdx = channelsTab.indexOf(
      "Object.values(channelStreamingDraftsByChannel[item.id] ?? {}).map((dr)",
    );
    assert.ok(msgMapIdx > 0 && streamIdx > msgMapIdx, "Channel live streaming must render below messages");
    assert.ok(channelsTab.includes("copyToClipboard(msg.content)"));
    assert.ok(channelsTab.includes("strings.chatQuoteBtn"));

    const chatScreen = readMobile("app/chat/[agentId].tsx");
    assert.ok(chatScreen.includes("agentQuickSheetOpen"));
    assert.ok(chatScreen.includes("editAgentSheetOpen"));
    assert.ok(chatScreen.includes("scrollableOverflow"));

    const agentsHub = readMobile("app/agents.tsx");
    assert.ok(agentsHub.includes("onPress={() => agentActions.open(item)}"));
    assert.ok(agentsHub.includes("ExpandableTextArea") && agentsHub.includes("editor?.draft.systemPrompt"));

    const md = readMobile("src/components/MobileMarkdown.tsx");
    assert.ok(md.includes("<ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>"));

    const chatStyles = readMobile("src/styles/chatStyles.ts");
    assert.ok(chatStyles.includes('maxWidth: "96%"'));

    const modelSheet = readMobile("src/components/chat/ModelPickerSheet.tsx");
    assert.ok(modelSheet.includes("maxHeight: 220"));
  });
});
