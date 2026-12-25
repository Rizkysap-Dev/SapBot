import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { Agent, Message } from "@sapbot/contracts";
import {
  buildSpotlightQuickActionPrompt,
  extractMessageDeliverables,
  SPOTLIGHT_QUICK_ACTIONS,
  suggestIssueAutoTriage,
} from "../shared/productivity-helpers.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

function makeStubAgent(partial: Partial<Agent> & { id: string; name: string; role: string }): Agent {
  return {
    description: "",
    accent: "sky",
    avatarShape: "bulat",
    providerId: "openai",
    model: "gpt-4o-mini",
    preferredAccountId: null,
    fallbackChain: [],
    systemPrompt: "",
    systemPromptLocked: false,
    mandateScope: "full",
    permissionMode: "ask",
    reasoningEffort: "medium",
    fastMode: false,
    ultrafast: false,
    quickAcknowledgement: false,
    allowInternet: true,
    allowBrowser: true,
    allowDesktopControl: false,
    allowedFolders: [],
    excludedFolders: [],
    workspacePath: "/tmp/agent",
    workspaceRelPath: null,
    activeThreadId: null,
    status: "idle",
    lastError: null,
    chatColor: null,
    chatColorLight: null,
    avatarIcon: null,
    customAvatarDataUrl: null,
    maxTurns: 20,
    maxToolCallsPerTurn: 20,
    temperature: null,
    budgetLimitUsd: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...partial,
  } as Agent;
}

describe("Wave 25C — 2026 Productivity Upgrades (Spotlight Actions, Kanban Auto-Triage & Deliverables)", () => {
  it("25C-1: builds Quick Spotlight context action prompts and wires chips in SpotlightAndPillViews", () => {
    assert.equal(SPOTLIGHT_QUICK_ACTIONS.length, 5);
    const fixPrompt = buildSpotlightQuickActionPrompt(
      "fix",
      "TypeError: Cannot read properties of undefined",
    );
    assert.match(fixPrompt, /Diagnose the root cause/i);
    assert.match(fixPrompt, /TypeError: Cannot read properties of undefined/);

    const explainId = buildSpotlightQuickActionPrompt("explain", "const x = 1;", true);
    assert.match(explainId, /Jelaskan/);

    const src = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/SpotlightAndPillViews.tsx"),
      "utf8",
    );
    assert.ok(src.includes("SPOTLIGHT_QUICK_ACTIONS"));
    assert.ok(src.includes("handleQuickContextAction"));
  });

  it("25C-2: suggests priority and best-fit specialist agent via suggestIssueAutoTriage and wires Linked Artifacts", () => {
    const agents = [
      makeStubAgent({
        id: "ag-eng",
        name: "Backend Engineer",
        role: "API, SQL & Server Ops",
        description: "Fixes server crashes, Docker, and database bugs",
      }),
      makeStubAgent({
        id: "ag-creative",
        name: "Content Creator",
        role: "Video & Social Media",
        description: "Creates TikTok videos and brand graphics",
      }),
    ];

    const urgentBug = suggestIssueAutoTriage(
      {
        title: "P0 production crash in SQL auth middleware",
        description: "Server throws unhandled error on token refresh",
        acceptanceCriteria: "",
        priority: "medium",
        assigneeAgentId: null,
      },
      agents,
    );
    assert.equal(urgentBug.priority, "urgent");
    assert.equal(urgentBug.assigneeAgentId, "ag-eng");

    const creativeTask = suggestIssueAutoTriage(
      {
        title: "Polish social media video thumbnails",
        description: "Update brand graphics for launch",
        acceptanceCriteria: "",
        priority: "medium",
        assigneeAgentId: null,
      },
      agents,
    );
    assert.equal(creativeTask.priority, "low");
    assert.equal(creativeTask.assigneeAgentId, "ag-creative");

    const boardSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/ProjectKanbanBoard.tsx"),
      "utf8",
    );
    assert.ok(boardSrc.includes("suggestIssueAutoTriage"));
    assert.ok(boardSrc.includes("linkedArtifacts"));
  });

  it("25C-3: extracts Deliverables (files, artifacts, URLs) for multi-step assistant turns and renders in MessageCard", () => {
    const simpleReply: Pick<Message, "role" | "status" | "content" | "toolCalls"> = {
      role: "assistant",
      status: "completed",
      content: "Sure! Visit https://example.com for docs.",
      toolCalls: [],
    };
    assert.equal(extractMessageDeliverables(simpleReply).length, 0);

    const richTurn: Pick<Message, "role" | "status" | "content" | "toolCalls"> = {
      role: "assistant",
      status: "completed",
      content: "Finished report! Preview at https://app.sapdev.dev/report",
      toolCalls: [
        {
          id: "tc-1",
          name: "write_file",
          status: "completed",
          input: JSON.stringify({ path: "reports/q4-summary.md" }),
          output: "ok",
        },
        {
          id: "tc-2",
          name: "canvas_create_artifact",
          status: "completed",
          input: JSON.stringify({ title: "Q4 Architecture Plan" }),
          output: "ok",
        },
      ],
    };
    const deliverables = extractMessageDeliverables(richTurn);
    assert.ok(deliverables.some((d) => d.kind === "file" && d.target === "reports/q4-summary.md"));
    assert.ok(deliverables.some((d) => d.kind === "artifact" && d.label === "Q4 Architecture Plan"));
    assert.ok(deliverables.some((d) => d.kind === "url" && d.target === "https://app.sapdev.dev/report"));

    const msgCardSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/chat/MessageCard.tsx"),
      "utf8",
    );
    assert.ok(msgCardSrc.includes("extractMessageDeliverables"));
  });
});
