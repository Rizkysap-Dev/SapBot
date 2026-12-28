import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const MOBILE_ROOT = path.resolve(import.meta.dir, "../..");

function readMobileFile(relPath: string): string {
  return readFileSync(path.join(MOBILE_ROOT, relPath), "utf8");
}

describe("UI Audit Phase 4 — Mobile Reduced Motion, Tablet Layout & Accessibility", () => {
  it("respects system Reduced Motion in SpectralHorizonMobile on native and web", () => {
    const src = readMobileFile("src/components/SpectralHorizonMobile.tsx");
    expect(src).toContain("AccessibilityInfo.isReduceMotionEnabled()");
    expect(src).toContain('"reduceMotionChanged"');
    expect(src).toContain('if (Platform.OS === "web" || reduceMotion) return;');
    expect(src).toContain("(prefers-reduced-motion: reduce)");
  });

  it("constrains MobileShell header, banners, body and dock to 880px maxWidth on tablets/web", () => {
    const shell = readMobileFile("src/components/MobileShell.tsx");
    expect(shell).toContain("useWindowDimensions");
    expect(shell).toContain("maxWidth: 880");
    expect(shell).toContain("tabletMaxWidthStyle");
  });

  it("adds accessibilityRole and accessibilityLabel across VoiceRecorderBar, ChatMessageBubble, Remote Desktop & Agents tabs", () => {
    const voiceBar = readMobileFile("src/components/chat/VoiceRecorderBar.tsx");
    expect(voiceBar).toContain('accessibilityRole="button"');
    expect(voiceBar).toContain("accessibilityLabel={strings.chatUseVoiceBtn}");

    const bubble = readMobileFile("src/components/chat/ChatMessageBubble.tsx");
    expect(bubble).toContain(
      "accessibilityLabel={isReasoningExpanded ? strings.chatHideReasoning : strings.chatShowReasoning}",
    );
    expect(bubble).toContain("accessibilityLabel={strings.chatQuoteBtn}");

    const canvas = readMobileFile("app/remote-desktop.tsx");
    expect(canvas).toContain('accessibilityRole="button"');
    expect(canvas).toContain("accessibilityLabel={description}");
    expect(canvas).toContain('t("rdPointerToggle",');
    expect(canvas).toContain('icon("chevron-left", strings.close, exit)');

    const routines = readMobileFile("src/components/agents/RoutinesTabView.tsx");
    expect(routines).toContain('accessibilityRole="tablist"');
    expect(routines).toContain('accessibilityRole="tab"');

    const channels = readMobileFile("src/components/agents/ChannelsTabView.tsx");
    expect(channels).toContain("accessibilityLabel={strings.hubCreateChannelBtn}");
    expect(channels).toContain("accessibilityState={{ expanded }}");
  });
});
