import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { computeDynamicInspectorMaxWidth } from "../shared/inspector-layout.js";

const desktopRendererRoot = resolve(import.meta.dirname, "../renderer/src");

function readRendererFile(relPath: string): string {
  return readFileSync(resolve(desktopRendererRoot, relPath), "utf8");
}

describe("Stage 3 UI/UX Audit Fixes (Inspector Bounds, Contrast, Dialogs, Nav & Focus)", () => {
  it("computeDynamicInspectorMaxWidth preserves center workspace width at narrow viewports", () => {
    // At 960px with expanded sidebar (reserved 626px), inspector caps at 334px so chat >= 340px
    assert.equal(
      computeDynamicInspectorMaxWidth({
        viewportWidth: 960,
        minWidth: 262,
        maxWidth: 760,
        reservedHorizontalPx: 626,
      }),
      334,
    );
    // At 960px with collapsed sidebar (reserved 442px), inspector can grow up to 518px
    assert.equal(
      computeDynamicInspectorMaxWidth({
        viewportWidth: 960,
        minWidth: 262,
        maxWidth: 760,
        reservedHorizontalPx: 442,
      }),
      518,
    );
    // Very narrow viewport still respects minimum 262px floor
    assert.equal(
      computeDynamicInspectorMaxWidth({
        viewportWidth: 700,
        minWidth: 262,
        maxWidth: 760,
        reservedHorizontalPx: 626,
      }),
      262,
    );
    // Wide desktop viewport caps at configured maxWidth
    assert.equal(
      computeDynamicInspectorMaxWidth({
        viewportWidth: 1600,
        minWidth: 262,
        maxWidth: 760,
        reservedHorizontalPx: 626,
      }),
      760,
    );
  });

  it("raises dark-mode slate/zinc-500 tokens and scopes light-mode dark waveform text rules", () => {
    const appCss = readRendererFile("styles/app.css");
    assert.ok(appCss.includes("--color-slate-500: #868891;"));
    assert.ok(appCss.includes("--color-zinc-500: #868891;"));
    assert.ok(appCss.includes(".sapbot-always-dark .text-slate-100"));
  });

  it("migrates AddProviderPresetModal and McpConfigModal to MotionDialog without hardcoded dark panels", () => {
    const addProvider = readRendererFile("components/settings/server/AddProviderPresetModal.tsx");
    const mcpConfig = readRendererFile("components/settings/server/McpConfigModal.tsx");
    const bundleWizard = readRendererFile("components/settings/server/BundleImportWizardModal.tsx");

    assert.ok(addProvider.includes("<MotionDialog"));
    assert.ok(addProvider.includes("sapbot-matte-panel"));
    assert.ok(!addProvider.includes("bg-[#0d1016]"));

    assert.ok(mcpConfig.includes("<MotionDialog"));
    assert.ok(mcpConfig.includes("ariaLabel={dialogTitle}"));
    assert.ok(mcpConfig.includes("sapbot-matte-panel"));
    assert.ok(!mcpConfig.includes("bg-[#0F1117]"));

    assert.ok(bundleWizard.includes("sapbot-matte-panel"));
    assert.ok(!bundleWizard.includes("bg-[#0d1016]"));
  });

  it("memoizes MarkdownBody components so lightbox toggles do not remount image triggers", () => {
    const markdownBody = readRendererFile("components/MarkdownBody.tsx");
    assert.ok(markdownBody.includes("useMemo<Components>("));
    assert.ok(markdownBody.includes("[onOpenWorkspaceFile, onOpenExternalLink, onGenerativeUiAction, t]"));
  });
});
