import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { formatCompactToolLabel } from "../shared/channel-ux.js";

const RENDERER_SRC = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return readFileSync(path.join(RENDERER_SRC, relPath), "utf8");
}

describe("UI Audit Phase 1 — Containment, Contrast & Truthful UX", () => {
  it("strips MCP prefixes and clamps multi-line or long tool labels via formatCompactToolLabel", () => {
    assert.equal(formatCompactToolLabel("mcp_sapbot_mcp__send_channel_message"), "send_channel_message");
    assert.equal(formatCompactToolLabel("mcp__filesystem__read_file"), "read_file");
    const longMultiLine = `/data/sapbot/venv/bin/python -c "\nfrom pathlib import Path\nprint('ok')\n"`;
    const compact = formatCompactToolLabel(longMultiLine, 36);
    assert.equal(compact, "Run Python script");

    const longGeneric = `read_long_resource_${"x".repeat(60)}`;
    const clamped = formatCompactToolLabel(longGeneric, 36);
    assert.ok(clamped.length <= 36);
    assert.ok(clamped.endsWith("…"));
  });

  it("contains channel process pills, resets messages on switch, and formats drawer tool labels", () => {
    const channelView = readRenderer("components/ChannelWorkspaceView.tsx");
    assert.ok(channelView.includes("formatCompactToolLabel(proc.toolName, 32)"));
    assert.ok(channelView.includes("max-w-[270px]"));
    assert.ok(channelView.includes("setSending(false);"));
    assert.ok(
      channelView.includes("setMessages(messagesCacheRef.current.get(channel.id) ?? []);") ||
        channelView.includes("setMessages([]);"),
    );

    const msgCard = readRenderer("components/chat/MessageCard.tsx");
    assert.ok(msgCard.includes("formatCompactToolLabel(tool.name, 48)"));
    assert.ok(msgCard.includes("formatCompactToolLabel(activeToolName, 36)"));
  });

  it("protects always-dark surfaces inside app.css light-mode overrides", () => {
    const css = readRenderer("styles/app.css");
    assert.ok(css.includes('.sapbot-root[data-theme="light"] .sapbot-always-dark'));
  });

  it("uses structured error severity and dismiss controls instead of always-green/indigo banners", () => {
    const settingsPage = readRenderer("components/SettingsPage.tsx");
    assert.ok(settingsPage.includes('type: "error" | "success" | "info"'));
    assert.ok(settingsPage.includes('role={statusBanner.type === "error" ? "alert" : "status"}'));
    assert.ok(settingsPage.includes("setStatusBanner(null)"));

    const firstRun = readRenderer("components/FirstRunFlow.tsx");
    assert.ok(firstRun.includes('type: "error" | "success"'));
    assert.ok(firstRun.includes('role={statusMessage.type === "error" ? "alert" : "status"}'));
    assert.ok(firstRun.includes('statusMessage.type === "error" ? "k3-badge-danger" : "k3-badge-safe"'));

    const hub = readRenderer("components/AutomationHubModal.tsx");
    assert.ok(hub.includes('type: "error" | "success" | "info"'));
    assert.ok(hub.includes('role={statusNote.type === "error" ? "alert" : "status"}'));
  });

  it("awaits onUpdateAgent before flashing Saved and surfaces errors on failure", () => {
    const agentSettings = readRenderer("components/inspector/AgentSettingsTab.tsx");
    assert.ok(agentSettings.includes("await onUpdateAgent(patch);"));
    assert.ok(agentSettings.includes("onFlashSave(flashLabel);"));
    assert.ok(!agentSettings.includes("void onUpdateAgent({"));

    const backupSubPage = readRenderer("components/inspector/BackupModelsSubPage.tsx");
    assert.ok(backupSubPage.includes("await onUpdateAgent({"));
    assert.ok(backupSubPage.includes('onSetError(t("Already in list", "Sudah ada di daftar"))'));
  });

  it("exposes hidden threads recovery in ChatWorkspaceView menu and visible error alerts on RemoteDesktopViewer", () => {
    const chatWorkspace = readRenderer("components/chat/ChatWorkspaceView.tsx");
    assert.ok(chatWorkspace.includes("const hiddenThreads = threads.filter((th) => th.isHidden);"));
    assert.ok(chatWorkspace.includes("onSetThreadHidden(th.id, false)"));

    const rdViewer = readRenderer("components/RemoteDesktopViewer.tsx");
    assert.ok(rdViewer.includes("{errorText && !pinRequired && hasMedia && ("));
    assert.ok(rdViewer.includes('role="alert"'));
  });
});
