import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const RENDERER_DIR = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return fs.readFileSync(path.join(RENDERER_DIR, relPath), "utf8");
}

describe("Wave 14B — Expandable Prompt Editors, Skill Studio & Memory Ergonomics", () => {
  it("14B-1: provides reusable ExpandablePromptEditor with fullscreen modal, Edit/Split/Preview, variables & explicit Save", () => {
    const src = readRenderer("components/ExpandablePromptEditor.tsx");
    assert.ok(src.includes("export function ExpandablePromptEditor"));
    assert.ok(src.includes("MotionDialog"));
    assert.ok(src.includes("MarkdownBody"));
    assert.ok(src.includes("Maximize2"));
    assert.ok(src.includes('"split"') && src.includes('"preview"'));
    assert.ok(src.includes("insertVariables"));
    assert.ok(src.includes("onSave"));
    assert.ok(src.includes("onRevert"));
  });

  it("14B-2: wires ExpandablePromptEditor across all 9 long-text/instruction editors on Desktop", () => {
    const surfaces = [
      "components/inspector/AgentSettingsTab.tsx",
      "components/AgentModal.tsx",
      "components/FirstRunFlow.tsx",
      "components/ChannelWorkspaceView.tsx",
      "components/settings/server/HostAndAgentDefaultsSection.tsx",
      "components/inspector/RoutinesSubPage.tsx",
      "components/RoutineCalendarBoard.tsx",
      "components/WorkflowGraphCanvas.tsx",
      "components/AutomationHubModal.tsx",
      "components/ChatComposer.tsx",
    ];
    for (const rel of surfaces) {
      const src = readRenderer(rel);
      assert.ok(src.includes("ExpandablePromptEditor"), `${rel} should use ExpandablePromptEditor`);
    }

    // AgentModal exposes description & mandatePolicy fields too
    const agentModal = readRenderer("components/AgentModal.tsx");
    assert.ok(agentModal.includes("mandatePolicy"));
    assert.ok(agentModal.includes("description"));

    // Workflow DAG node editor & Webhook form offer variable chips
    const workflow = readRenderer("components/WorkflowGraphCanvas.tsx");
    assert.ok(workflow.includes("{{input}}") && workflow.includes("{{prev}}"));
    const automationHub = readRenderer("components/AutomationHubModal.tsx");
    assert.ok(automationHub.includes("whPromptTemplate") && automationHub.includes("{{payload}}"));
  });

  it("14B-3: adds expandable full-editor modal to DM & Channel composers and aligns @mention scrollbar gutter", () => {
    const chatComposer = readRenderer("components/ChatComposer.tsx");
    assert.ok(chatComposer.includes("composerModalOpen"));
    assert.ok(chatComposer.includes("Expand message composer"));

    const channelView = readRenderer("components/ChannelWorkspaceView.tsx");
    assert.ok(channelView.includes("composerModalOpen"));
    assert.ok(channelView.includes("Expand channel composer"));
    assert.ok(channelView.includes("[scrollbar-gutter:stable]"));
    assert.ok(channelView.includes("[overflow-wrap:anywhere]"));
  });

  it("14B-4: upgrades SkillStudioModal, clickable Skills cards, Library full reader & in-place Memory editing", () => {
    const skillStudio = readRenderer("components/SkillStudioModal.tsx");
    assert.ok(skillStudio.includes("max-w-6xl"), "SkillStudioModal should support fullscreen width");
    assert.ok(skillStudio.includes("MarkdownBody"), "SkillStudioModal should preview Markdown");
    assert.ok(skillStudio.includes("confirmDiscardOpen"), "SkillStudioModal should guard unsaved edits");
    assert.ok(
      skillStudio.includes("expandedRevisionIds"),
      "SkillStudioModal should allow full revision expansion",
    );

    const windowPages = readRenderer("components/WindowPagesView.tsx");
    assert.ok(
      windowPages.includes("SkillStudioModal"),
      "WindowPagesView should open SkillStudioModal on skill click",
    );
    assert.ok(windowPages.includes("setSkillStudioPath(sk.path)"));
    assert.ok(windowPages.includes("Open in full reader"));

    const memoriesSub = readRenderer("components/inspector/MemoriesSubPage.tsx");
    assert.ok(memoriesSub.includes("saveEditedMemory"));
    assert.ok(memoriesSub.includes("ExpandablePromptEditor"));

    const memoryTab = readRenderer("components/inspector/MemoryTab.tsx");
    assert.ok(memoryTab.includes("saveEditedMemory"));
    assert.ok(memoryTab.includes("ExpandablePromptEditor"));
  });
});
