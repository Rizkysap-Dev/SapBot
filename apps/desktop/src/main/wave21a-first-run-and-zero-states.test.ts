import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const RENDERER_DIR = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return fs.readFileSync(path.join(RENDERER_DIR, relPath), "utf8");
}

describe("Wave 21A — First-Run Onboarding, Zero-Agent States, Library Navigation & Teach-a-Task", () => {
  it("21A-1: routes Teach a task through saveRecordedBrowserSkill instead of legacy installMarketplaceSkill", () => {
    const appSource = readRenderer("App.tsx");
    const teachBlockStart = appSource.indexOf("const handleTeachTask =");
    assert.ok(teachBlockStart >= 0, "handleTeachTask should exist in App.tsx");
    const teachBlock = appSource.slice(teachBlockStart, teachBlockStart + 1400);
    assert.ok(
      teachBlock.includes("window.sapbot.saveRecordedBrowserSkill("),
      "handleTeachTask should call saveRecordedBrowserSkill to produce deterministic playbooks",
    );
    assert.ok(
      !teachBlock.includes("installMarketplaceSkill"),
      "handleTeachTask should no longer call legacy installMarketplaceSkill",
    );
    assert.ok(
      teachBlock.includes("refreshAutomationData()"),
      "handleTeachTask should refresh automation data after saving the taught skill",
    );
  });

  it("21A-2: validates local & paid providers early in FirstRunFlow, scrolls to key form, offers 1-click starter presets, and defaults to workspace-only", () => {
    const firstRun = readRenderer("components/FirstRunFlow.tsx");
    assert.ok(
      firstRun.includes('useState<"workspace-only" | "full-access">(\n    "workspace-only"') ||
        firstRun.includes('useState<"workspace-only" | "full-access">("workspace-only"'),
      "First bot permissionMode should default safely to workspace-only",
    );
    assert.ok(
      firstRun.includes("apiKeyFormRef") && firstRun.includes("scrollIntoView"),
      "Clicking Key should auto-scroll the API key form into view",
    );
    assert.ok(
      firstRun.includes("skipProviderWarning"),
      "Paid plan step should allow explicit confirmation before continuing without a ready provider",
    );
    assert.ok(
      firstRun.includes("Quick 1-Click Starter Presets") &&
        firstRun.includes("Personal Assistant") &&
        firstRun.includes("Coding Engineer") &&
        firstRun.includes("Research & Content"),
      "First-bot setup should expose 1-click starter presets",
    );
    assert.ok(
      firstRun.includes("Workspace Only (Recommended)") && firstRun.includes("setFirstBotPermissionMode"),
      "First-bot setup should allow choosing workspace-only vs full-access",
    );
  });

  it("21A-3: allows navigating inside Library folders with breadcrumb & Up button plus clean empty states", () => {
    const pagesView = readRenderer("components/WindowPagesView.tsx");
    assert.ok(
      pagesView.includes("librarySubPath") && pagesView.includes("setLibrarySubPath(file.relativePath)"),
      "Library file browser should navigate into clicked folders via librarySubPath",
    );
    assert.ok(
      pagesView.includes("listFiles(libraryAgentId, librarySubPath || undefined)"),
      "Library should pass the active subfolder path to window.sapbot.listFiles",
    );
    assert.ok(
      pagesView.includes("This folder is currently empty.") && pagesView.includes("↑ Up"),
      "Library should render clean zero-agent, Up navigation, and empty-folder states",
    );
  });

  it("21A-4: renders clean 0-agent and 0-skill empty states across Sidebar, Command Center, Swarm, Eval, and Skills", () => {
    const sidebar = readRenderer("components/WorkspaceSidebar.tsx");
    const commandCenter = readRenderer("components/CommandCenterView.tsx");
    const swarm = readRenderer("components/SwarmMissionControlPanel.tsx");
    const evalPanel = readRenderer("components/EvalSuitePanel.tsx");
    const skills = readRenderer("components/inspector/SkillsSubPage.tsx");

    assert.ok(
      sidebar.includes("agents.length === 0") &&
        sidebar.includes("Create your first assistant") &&
        sidebar.includes("onClick={onOpenNewAgentModal}"),
      "WorkspaceSidebar should render a 0-agent onboarding card with CTA",
    );
    assert.ok(
      commandCenter.includes("overview.agents.length === 0") &&
        commandCenter.includes("No agents deployed on this host yet"),
      "CommandCenterView should render a clean empty state when 0 agents exist",
    );
    assert.ok(
      swarm.includes("agents.length === 0") && swarm.includes("disabled={launching || agents.length === 0}"),
      "SwarmMissionControlPanel should warn and disable launch when 0 agents exist",
    );
    assert.ok(
      evalPanel.includes("agents.length === 0") &&
        evalPanel.includes("disabled={runningCompare || !prompt.trim() || agents.length === 0}"),
      "EvalSuitePanel should show empty-agent guidance and disable submit when 0 agents exist",
    );
    assert.ok(
      skills.includes("skills.length === 0") && skills.includes("Create First Skill"),
      "SkillsSubPage should show a welcoming empty state with Create First Skill CTA",
    );
  });

  it("21A-5: adapts ChatWorkspaceView starter prompts to agent role and focuses ChatComposer on setText", () => {
    const chatView = readRenderer("components/chat/ChatWorkspaceView.tsx");
    const composer = readRenderer("components/ChatComposer.tsx");

    assert.ok(
      chatView.includes("code|coding|dev|engineer") && chatView.includes("research|riset|content|konten"),
      "ChatWorkspaceView should adapt starter prompt chips based on the selected agent's role",
    );
    assert.ok(
      composer.includes("setText: (value: string) => {") && composer.includes("el.focus()"),
      "ChatComposer.setText should focus the textarea so clicked starter chips are ready to send",
    );
  });
});
