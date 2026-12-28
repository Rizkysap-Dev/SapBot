import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const MOBILE_ROOT = path.resolve(import.meta.dir, "../..");

function readMobileFile(relPath: string): string {
  return readFileSync(path.join(MOBILE_ROOT, relPath), "utf8");
}

describe("UI Audit Phase 3 — Mobile Ergonomics, Icons & Channel Management", () => {
  it("replaces UI emojis in video, pdf, usage, fullscreen & model warning views with vector icons/text", () => {
    for (const rel of [
      "src/components/chat/MobileVideoAttachmentCard.tsx",
      "src/components/chat/NativeInlineVideoPlayer.native.tsx",
      "src/components/chat/MobilePdfAttachmentCard.tsx",
      "src/components/chat/MobilePdfAttachmentCard.native.tsx",
      "src/components/settings/UsageSummarySection.tsx",
      "src/components/chat/ModelPickerSheet.tsx",
      "src/components/agents/CreateAgentModal.tsx",
      "src/components/remote-desktop/FullscreenDesktopModal.tsx",
    ]) {
      const content = readMobileFile(rel);
      expect(content).not.toContain("🎬");
      expect(content).not.toContain("📄");
      expect(content).not.toContain("⚠");
      expect(content).not.toContain("↻");
      expect(content).not.toContain("⇄");
    }
  });

  it("localizes AppPinLockGate biometric unlock label and pauses background wave loop in VoiceModelSection", () => {
    const lockGate = readMobileFile("src/components/AppPinLockGate.tsx");
    expect(lockGate).toContain("Unlock with ");

    const voiceSection = readMobileFile("src/components/settings/VoiceModelSection.tsx");
    expect(voiceSection).toContain("previewWaveActive");
    expect(voiceSection).not.toContain(".catch(() => {})");
  });

  it("removes nested 260px channel scroll trap, adds channel edit/delete parity & responsive header/pinned layout", () => {
    const channelsTab = readMobileFile("src/components/agents/ChannelsTabView.tsx");
    expect(channelsTab).not.toContain("maxHeight: 260");
    expect(channelsTab).toContain("openChannelEditor");
    expect(channelsTab).toContain("useChannelEditor");
    const editor = readMobileFile("src/hooks/useChannelEditor.ts");
    expect(editor).toContain("client.updateChannel");
    expect(editor).toContain("client.deleteChannel");

    const agentsScreen = readMobileFile("app/agents.tsx");
    expect(agentsScreen).not.toContain("slice(0, 8)");

    const indexScreen = readMobileFile("app/index.tsx");
    expect(indexScreen).toContain('flexWrap: "wrap"');

    const chatStyles = readMobileFile("src/styles/chatStyles.ts");
    expect(chatStyles).toContain("minHeight: 34");
  });
});
