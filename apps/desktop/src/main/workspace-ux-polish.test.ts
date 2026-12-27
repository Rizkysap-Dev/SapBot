import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("Stage 3 — Daily Workspace Polish, Lazy Vault, Error Tone & Humanized Copy", () => {
  it("lazy-loads Vault credentials only on Inspector Browser subpage and humanizes AdminPinUnlockModal", () => {
    const inspector = readRepoFile("apps/desktop/src/renderer/src/components/RightInspector.tsx");
    assert.ok(inspector.includes('if (!open || !agentId || page !== "browser") return;'));

    const pinModal = readRepoFile("apps/desktop/src/renderer/src/components/AdminPinUnlockModal.tsx");
    assert.ok(pinModal.includes("function describeProtectedAction"));
    assert.ok(pinModal.includes("Access Encrypted Vault"));
    assert.ok(pinModal.includes("Configure AI Provider"));
  });

  it("requires confirmation only for releasing ESTOP, unifies Host Pill, and wires Set Admin PIN & Manage Providers CTAs", () => {
    const app = readRepoFile("apps/desktop/src/renderer/src/App.tsx");
    assert.ok(app.includes("confirmRelease"));
    assert.ok(app.includes("Confirm release"));
    assert.ok(app.includes("void handleEstop(false)"));
    assert.ok(!app.includes("setTimeout(() => setConfirmRelease"));
    assert.ok(app.includes("Set Admin PIN →"));
    assert.ok(app.includes("onOpenManageProviders={() => setProvidersModalOpen(true)}"));

    const agentModal = readRepoFile("apps/desktop/src/renderer/src/components/AgentModal.tsx");
    assert.ok(agentModal.includes("onOpenManageProviders={onOpenManageProviders}"));
  });

  it("supports rose error tone in WindowPagesView flash, Canvas catch blocks, Inbox retry, and clickable Kanban artifacts", () => {
    const pages = readRepoFile("apps/desktop/src/renderer/src/components/WindowPagesView.tsx");
    assert.ok(pages.includes('tone?: "success" | "error"'));
    assert.ok(pages.includes("border-rose-500/40 bg-rose-500/15 text-rose-200"));
    assert.ok(!pages.includes("non-blocking WAL telemetry"));

    const canvas = readRepoFile("apps/desktop/src/renderer/src/components/ArtifactCanvasPanel.tsx");
    assert.ok(canvas.includes("Failed to save artifact."));
    assert.ok(canvas.includes("Failed to restore version."));
    assert.ok(canvas.includes("Failed to delete artifact."));
    assert.ok(canvas.includes("Failed to add comment."));
    assert.ok(!canvas.includes("call create_artifact"));

    const inbox = readRepoFile("apps/desktop/src/renderer/src/components/NotificationCenterInboxPanel.tsx");
    assert.ok(inbox.includes("loadError"));
    assert.ok(inbox.includes('t("Retry", "Coba Lagi")'));

    const kanban = readRepoFile("apps/desktop/src/renderer/src/components/ProjectKanbanBoard.tsx");
    assert.ok(kanban.includes("Please work on the following Kanban issue"));
    assert.ok(kanban.includes("Open linked artifact in agent workspace"));

    const meetings = readRepoFile("apps/desktop/src/renderer/src/components/MeetingsPageView.tsx");
    assert.ok(meetings.includes("Please follow up on the meeting notes"));
  });

  it("polishes Chat model cue & unconfigured-provider banner, Spotlight 0-agent guard, Sidebar Sort/Section visibility, and localized labels", () => {
    const chat = readRepoFile("apps/desktop/src/renderer/src/components/chat/ChatWorkspaceView.tsx");
    assert.ok(chat.includes("ChevronDown"));
    assert.ok(chat.includes("providerGuidance"));
    assert.ok(chat.includes("Check again"));
    assert.ok(chat.includes("Connect provider"));
    assert.ok(chat.includes("Quick side question"));

    const spotlight = readRepoFile("apps/desktop/src/renderer/src/components/SpotlightAndPillViews.tsx");
    assert.ok(spotlight.includes("disabled={sending || !selectedAgentId"));
    assert.ok(spotlight.includes("No agents in this workspace yet."));
    assert.ok(spotlight.includes("window.sapbot.focusMainWindow(primaryRunning?.id)"));

    const sidebar = readRepoFile("apps/desktop/src/renderer/src/components/WorkspaceSidebar.tsx");
    assert.ok(sidebar.includes("Always-accessible Sort & Section bar"));

    const msgCard = readRepoFile("apps/desktop/src/renderer/src/components/chat/MessageCard.tsx");
    assert.ok(msgCard.includes('t("Undo Turn", "Batalkan Perubahan")'));

    const memGraph = readRepoFile("apps/desktop/src/renderer/src/components/MemoryGraphPanel.tsx");
    assert.ok(memGraph.includes('t("Live Reader", "Pembaca Langsung")'));
  });
});
