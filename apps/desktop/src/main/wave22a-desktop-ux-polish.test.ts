import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const RENDERER_DIR = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return fs.readFileSync(path.join(RENDERER_DIR, relPath), "utf8");
}

describe("Wave 22A — Desktop UX Polish, Kanban DnD/Edit, Canvas Resize/Preview, 2-Step Confirms & Parity", () => {
  it("22A-1: supports HTML5 drag-and-drop between columns and inline issue editing in ProjectKanbanBoard", () => {
    const kanban = readRenderer("components/ProjectKanbanBoard.tsx");
    assert.ok(
      kanban.includes("onDragStart=") &&
        kanban.includes("onDragOver=") &&
        kanban.includes("onDrop=") &&
        kanban.includes("draggable"),
      "Kanban cards and columns should support HTML5 drag-and-drop",
    );
    assert.ok(
      kanban.includes("handleStartEditIssue") &&
        kanban.includes("handleSaveIssueEdit") &&
        kanban.includes("editingIssue"),
      "Issue detail modal should support inline title/description/acceptance-criteria editing",
    );
  });

  it("22A-2: supports resizable width, Mermaid diagram preview, color-coded diff preview, and 2-step delete confirm in ArtifactCanvasPanel", () => {
    const canvas = readRenderer("components/ArtifactCanvasPanel.tsx");
    assert.ok(
      canvas.includes("cursor-col-resize") && canvas.includes("sapbot.canvas.width"),
      "ArtifactCanvasPanel should support drag-resizing with persisted width",
    );
    assert.ok(
      canvas.includes('activeArtifact.kind === "mermaid"') && canvas.includes("<MermaidDiagramBlock"),
      "ArtifactCanvasPanel should render Mermaid artifacts visually",
    );
    assert.ok(
      canvas.includes('activeArtifact.kind === "diff"') &&
        canvas.includes("bg-emerald-500/15") &&
        canvas.includes("bg-rose-500/15"),
      "ArtifactCanvasPanel should color-code unified diff artifacts",
    );
    assert.ok(
      canvas.includes("confirmDeleteArtifact") && canvas.includes("Confirm Delete"),
      "ArtifactCanvasPanel should require 2-step inline confirmation before deleting an artifact",
    );
  });

  it("22A-3: enforces 2-step inline confirmations on ESTOP release, Discard Worktree, and Cancel Swarm", () => {
    const cmdCenter = readRenderer("components/CommandCenterView.tsx");
    const filesSubPage = readRenderer("components/inspector/FilesSubPage.tsx");
    const swarm = readRenderer("components/SwarmMissionControlPanel.tsx");

    assert.ok(
      cmdCenter.includes("confirmRelease") && cmdCenter.includes("Confirm release"),
      "CommandCenterView should require 2-step confirmation before releasing ESTOP",
    );
    assert.ok(
      filesSubPage.includes("confirmDiscardBranch") && filesSubPage.includes("Confirm Discard"),
      "FilesSubPage should require 2-step confirmation before discarding a worktree",
    );
    assert.ok(
      swarm.includes("confirmCancelSwarmId") && swarm.includes("Confirm Cancel"),
      "SwarmMissionControlPanel should require 2-step confirmation before cancelling a running swarm",
    );
  });

  it("22A-4: displays numeric Notification Bell unread badge and configurable Quiet Hours & Escalation controls", () => {
    const app = readRenderer("App.tsx");
    const inbox = readRenderer("components/NotificationCenterInboxPanel.tsx");

    assert.ok(
      app.includes("unreadNotificationCount") &&
        app.includes("onUnreadCountChange={setUnreadNotificationCount}"),
      "App.tsx should track unread inbox notifications and display numeric badge on Bell button",
    );
    assert.ok(
      inbox.includes("quietHoursOpen") &&
        inbox.includes("dndStartHour: startHourDraft") &&
        inbox.includes("dndEndHour: endHourDraft") &&
        inbox.includes("escalateApprovalMinutes: escalateMinsDraft"),
      "NotificationCenterInboxPanel should expose Quiet Hours and approval escalation preferences",
    );
  });

  it("22A-5: indexes Kanban, Swarm, RAG, Eval, Multi-Host, and Quiet Hours across Cmd+K and Settings Search", () => {
    const app = readRenderer("App.tsx");
    const settingsNav = readRenderer("components/settings/settings-nav.ts");

    assert.ok(
      app.includes("action-kanban") &&
        app.includes("action-command-center") &&
        app.includes("action-notifications") &&
        app.includes("act.keywords.includes(q)"),
      "Cmd+K Command Palette should include quick actions and keywords for Kanban, Swarm/Eval/Multi-Host, and Notifications",
    );
    assert.ok(
      settingsNav.includes("rag embeddings knowledge base") &&
        settingsNav.includes("dnd quiet hours escalation") &&
        settingsNav.includes("swarm kanban projects issues eval"),
      "Settings SEARCH_INDEX should surface RAG, Quiet Hours, Kanban, Swarm, Eval, and Multi-Host keywords",
    );
  });

  it("22A-6: adds Channel Voice/Canvas/Diff parity and direct Record Meeting button in MeetingsPageView", () => {
    const channel = readRenderer("components/ChannelWorkspaceView.tsx");
    const meetings = readRenderer("components/MeetingsPageView.tsx");

    assert.ok(
      channel.includes("handleToggleChannelVoice") &&
        channel.includes("window.sapbot.voiceTranscribe") &&
        channel.includes("onToggleCanvas") &&
        channel.includes("handleOpenChannelDiff") &&
        channel.includes("<VisualDiffViewerModal"),
      "ChannelWorkspaceView should support voice dictation, Canvas Artifacts toggle, and Visual Diff inspection",
    );
    assert.ok(
      meetings.includes("handleToggleDirectRecording") &&
        meetings.includes("startMeetingAudioRecording") &&
        meetings.includes("Record Meeting"),
      "MeetingsPageView should provide a direct Record Meeting button",
    );
  });
});
