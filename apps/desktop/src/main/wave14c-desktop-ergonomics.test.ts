import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { SapBotDatabase } from "@sapbot/core";

const RENDERER_DIR = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return fs.readFileSync(path.join(RENDERER_DIR, relPath), "utf8");
}

describe("Wave 14C — Desktop Ergonomics, Thread Controls, Channel Recovery & Screenshot Bugfixes", () => {
  it("14C-0: finalizes orphaned streaming messages in DB so stale responses never stay stuck streaming forever", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sapbot-wave14c-"));
    const db = new SapBotDatabase(path.join(tmpDir, "sapbot.db"));
    try {
      const { agent, defaultThread: thread } = db.createAgent({
        name: "Agent Manager",
        role: "Coordinator",
        accent: "sky",
        providerId: "claude",
        model: "claude-sonnet-4-6",
        systemPrompt: "Coordinate team.",
        permissionMode: "workspace-only",
        workspacePath: path.join(tmpDir, "agent-manager"),
      });
      const stuckWithText = db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: "assistant",
        status: "streaming",
        content: "Kanal #testing-tiktok-affiliate sudah dihapus.",
      });
      const stuckEmpty = db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: "assistant",
        status: "streaming",
        content: "",
      });

      const finalized = db.finalizeStaleStreamingMessages(thread.id);
      assert.equal(finalized.length, 2);

      const refreshedText = db.getMessage(stuckWithText.id);
      const refreshedEmpty = db.getMessage(stuckEmpty.id);
      assert.equal(refreshedText?.status, "completed");
      assert.equal(refreshedEmpty?.status, "interrupted");
      assert.ok(refreshedEmpty?.errorMessage);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("14C-0 & 14C-1: guards superseded DM streaming cards and exposes full thread controls in DM header & tab context menu", () => {
    const chatView = readRenderer("components/chat/ChatWorkspaceView.tsx");
    assert.ok(chatView.includes("isSuperseded={idx < visibleMessages.length - 1}"));
    assert.ok(chatView.includes("Rename thread") && chatView.includes("Compact context"));
    assert.ok(chatView.includes("Branch thread") && chatView.includes("Delete thread"));
    assert.ok(chatView.includes("compactedSummaryModalOpen"));
    assert.ok(chatView.includes("copiedSideAnswer"));

    const threadTabs = readRenderer("components/ThreadTabsBar.tsx");
    assert.ok(threadTabs.includes("onContextMenu"));
    assert.ok(threadTabs.includes("Close thread context menu"));
  });

  it("14C-2: removes StepsDrawer wheel-trap, adds collapsible tool rows + log modal, code/table expand & sticky thead", () => {
    const messageCard = readRenderer("components/chat/MessageCard.tsx");
    assert.ok(
      !messageCard.includes("event.preventDefault()"),
      "StepsDrawerCard must not trap outer wheel scroll",
    );
    assert.ok(messageCard.includes("fullLogModalOpen"));
    assert.ok(messageCard.includes("collapsedToolIds"));
    assert.ok(messageCard.includes("isSuperseded = false"));
    assert.ok(messageCard.includes('message.status === "interrupted"'));

    const codeBlock = readRenderer("components/MarkdownCodeBlock.tsx");
    assert.ok(codeBlock.includes("Expand code block"));
    assert.ok(codeBlock.includes("Expand table"));

    const css = readRenderer("styles/app.css");
    assert.ok(css.includes(".sapbot-md-table thead th") && css.includes("position: sticky"));
  });

  it("14C-3: groups duplicate channel agent pills, preserves cached messages on fetch error, adds retry/stop/search/target pill & dynamic Shared @file", () => {
    const channelView = readRenderer("components/ChannelWorkspaceView.tsx");
    assert.ok(
      channelView.includes("groupedActiveProcesses"),
      "Channel bottom bar must deduplicate pills per agent",
    );
    assert.ok(
      channelView.includes("messagesCacheRef"),
      "Channel view should preserve cached messages on transient errors",
    );
    assert.ok(channelView.includes("channelSearchOpen") && channelView.includes("channelSearchQuery"));
    assert.ok(channelView.includes("Direct target:"));
    assert.ok(channelView.includes("Stop active channel agents"));
    assert.ok(channelView.includes("Jump to quoted message"));
    assert.ok(channelView.includes("please retry and continue your last interrupted step"));
    assert.ok(
      !channelView.includes('aria-label={t("Mention or summon agent (@)"'),
      "Duplicate + mention button should be removed",
    );

    const activitiesHook = readRenderer("hooks/useChannelActivities.ts");
    assert.ok(activitiesHook.includes("STALE_ACTIVITY_TTL_MS"));

    const composer = readRenderer("components/ChatComposer.tsx");
    assert.ok(composer.includes('listFiles(agent.id, "Shared")'));
    assert.ok(composer.includes("lastAutocompleteRefreshRef"));
  });

  it("14C-4: upgrades Remote Desktop, consistent Biometric PIN, Shared KV list, SQLite/MCP expand, Marketplace Preview, Governance Diff & Settings Edit/Empty Search", () => {
    const remoteDesktop = readRenderer("components/RemoteDesktopViewer.tsx");
    assert.ok(remoteDesktop.includes("BiometricAdminPinControl"));
    assert.ok(remoteDesktop.includes("Launch Chromium") && remoteDesktop.includes("Launch Terminal"));
    assert.ok(remoteDesktop.includes("<textarea"));
    assert.ok(remoteDesktop.includes("clipboardModalOpen"));

    const profileTab = readRenderer("components/settings/personal/ProfileAndMobileTab.tsx");
    assert.ok(profileTab.includes("rotate Mobile Bridge pairing token"));

    const auditSection = readRenderer("components/settings/server/RoutinesAndAuditSection.tsx");
    assert.ok(auditSection.includes("BiometricAdminPinControl"));

    const sharedSub = readRenderer("components/inspector/SharedMailboxKvSubPage.tsx");
    assert.ok(sharedSub.includes("listSharedKv") && sharedSub.includes("deleteSharedKv"));
    assert.ok(!sharedSub.includes("mailboxItems.slice(0, 4)"));

    const sqlSub = readRenderer("components/inspector/AgentDataTablesSubPage.tsx");
    assert.ok(sqlSub.includes("ExpandablePromptEditor") && sqlSub.includes("expandedResultOpen"));

    const automationHub = readRenderer("components/AutomationHubModal.tsx");
    assert.ok(automationHub.includes("MCP Tool Test Arguments (JSON)"));

    const governance = readRenderer("components/GovernanceDraftReviewModal.tsx");
    assert.ok(governance.includes("computeLineDiff") && governance.includes("Showing Diff vs Current"));

    const marketplace = readRenderer("components/MarketplaceCatalogView.tsx");
    assert.ok(
      marketplace.includes("previewItem") && marketplace.includes("Preview SKILL.md before installing"),
    );

    const settingsPage = readRenderer("components/SettingsPage.tsx");
    assert.ok(settingsPage.includes("No matching settings for"));
    assert.ok(settingsPage.includes("onEditAgent={onEditAgent}"));
  });
});
