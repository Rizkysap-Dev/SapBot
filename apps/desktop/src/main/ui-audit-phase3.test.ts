import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { computeDynamicInspectorMaxWidth } from "../shared/inspector-layout.js";

const RENDERER_SRC = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return readFileSync(path.join(RENDERER_SRC, relPath), "utf8");
}

describe("UI Audit Phase 3 — AI Slop Cleanup, Error Recovery & Inspector Ergonomics", () => {
  it("computes zoom-aware dynamic inspector bounds cleanly", () => {
    const zoomedMax = computeDynamicInspectorMaxWidth({
      viewportWidth: 1440,
      minWidth: 280,
      maxWidth: 760,
      reservedHorizontalPx: 626,
      zoomFactor: 1.25,
    });
    assert.equal(zoomedMax, Math.round(1440 / 1.25) - 626);
  });

  it("removes UI emojis from AppearanceTab, VoiceTab, UsageLimitsPanel & ServerSwitcherModal", () => {
    const appearance = readRenderer("components/settings/personal/AppearanceTab.tsx");
    assert.ok(!appearance.includes("🇮🇩") && !appearance.includes("🇺🇸"));

    const voice = readRenderer("components/settings/personal/VoiceTab.tsx");
    assert.ok(
      !voice.includes("🟢") && !voice.includes("🌐") && !voice.includes("🇮🇩") && !voice.includes("🇺🇸"),
    );

    const usageLimits = readRenderer("components/UsageLimitsPanel.tsx");
    assert.ok(!usageLimits.includes("↻ {resetStr}"));

    const switcher = readRenderer("components/ServerSwitcherModal.tsx");
    assert.ok(!switcher.includes("⇄"));
  });

  it("adds loadError retry state + 2-step ESTOP confirm in CommandCenterView and Library/Usage fixes", () => {
    const cmdCenter = readRenderer("components/CommandCenterView.tsx");
    assert.ok(cmdCenter.includes("loadError"));
    assert.ok(cmdCenter.includes("confirmEngageEstop"));
    assert.ok(cmdCenter.includes('t("Retry", "Coba Lagi")'));

    const windowPages = readRenderer("components/WindowPagesView.tsx");
    assert.ok(windowPages.includes("<K3Skeleton"));
    assert.ok(windowPages.includes("setFilePreview(null)"));
    assert.ok(windowPages.includes("<FileText"));
  });

  it("gives Desktop inspectors 320px/280px bounds and removes jumping hidden hover actions", () => {
    const rightInspector = readRenderer("components/RightInspector.tsx");
    assert.ok(rightInspector.includes("defaultWidth={320}"));
    assert.ok(rightInspector.includes("minWidth={280}"));

    const frame = readRenderer("components/ResizableInspectorFrame.tsx");
    assert.ok(!frame.includes("hidden group-hover:inline-flex"));
    assert.ok(frame.includes("zoomFactor"));

    const channelView = readRenderer("components/ChannelWorkspaceView.tsx");
    assert.ok(!channelView.includes("hidden group-hover:flex"));
    assert.ok(!channelView.includes("space-y-10"));
  });
});
