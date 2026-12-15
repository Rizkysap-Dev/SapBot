import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const MOBILE_SRC = path.resolve(import.meta.dir, "..");

function readMobile(relPath: string): string {
  return readFileSync(path.join(MOBILE_SRC, relPath), "utf8");
}

describe("UI Audit Phase 1 — Mobile Contrast, Voice HUD & Lock Now", () => {
  it("uses high-contrast dockActiveBg/dockActiveFg instead of accent/#FFFFFF on pill buttons", () => {
    const files = [
      "components/BiometricRemotePinButton.tsx",
      "components/chat/MobileVideoAttachmentCard.tsx",
      "components/chat/NativeInlineVideoPlayer.native.tsx",
      "components/chat/MobilePdfAttachmentCard.tsx",
      "components/chat/MobilePdfAttachmentCard.native.tsx",
      "components/agents/RoutinesTabView.tsx",
    ];
    for (const rel of files) {
      const src = readMobile(rel);
      expect(src).toContain("palette.dockActiveBg");
      expect(src).toContain("palette.dockActiveFg");
    }
  });

  it("replaces hardcoded #2CE58B status text on light-capable surfaces with palette.emerald", () => {
    const emeraldFiles = [
      "components/MobileMarkdown.tsx",
      "components/chat/MermaidBlockView.tsx",
      "styles/settingsStyles.ts",
      "components/settings/McpConnectorsSection.tsx",
      "components/settings/VoiceModelSection.tsx",
    ];
    for (const rel of emeraldFiles) {
      const src = readMobile(rel);
      expect(src).toContain("palette.emerald");
    }
  });

  it("keeps MobileVoiceHudModal answers readable in Light Mode and adapts VoiceStandbyTrigger border", () => {
    const voiceHud = readMobile("components/MobileVoiceHudModal.tsx");
    expect(voiceHud).toContain('tone="onDarkBubble"');
    expect(voiceHud).toContain('isLight ? "#059669" : "#2CE58B"');
  });

  it("prevents manual lockNow from immediately auto-triggering Face ID and gates TextInput autoFocus", () => {
    const lockGate = readMobile("components/AppPinLockGate.tsx");
    expect(lockGate).toContain("manualLockSuppressRef");
    expect(lockGate).toContain("manualLockSuppressRef.current = true;");
    expect(lockGate).toContain("!manualLockSuppressRef.current");
    expect(lockGate).toContain("autoFocus={!biometricReady}");
  });
});
