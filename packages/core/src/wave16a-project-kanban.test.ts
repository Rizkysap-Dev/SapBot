import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_SERVER_SETTINGS, type WsServerEvent } from "@sapbot/contracts";
import { SapBotDatabase } from "./storage/database.js";
import { createProjectIssueTools } from "./tools/builtin-project-tools.js";
import type { BuiltinToolDeps, ToolExecutionContext } from "./tools/builtin-types.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-w16a-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave 16A — Project & Issue Kanban Board (SQLite v32 + Agent Tools)", () => {
  it("supports full Project, Issue, Subtask, and Comment lifecycle in SQLite v32", () => {
    const dir = makeTempDir();
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent: lead } = db.createAgent({
        name: "Social Media Manager",
        role: "Lead",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: dir,
        permissionMode: "turbo",
      });
      const { agent: creator } = db.createAgent({
        name: "Content Creator",
        role: "Creator",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: dir,
        permissionMode: "turbo",
      });

      const project = db.createProject({
        name: "Affiliate Batch #2",
        description: "Produce 5 high-converting 9:16 TikTok affiliate videos",
        status: "active",
        ownerAgentId: lead.id,
        budgetUsd: 25,
      });
      assert.equal(project.name, "Affiliate Batch #2");
      assert.equal(db.listProjects().length, 1);

      const parentIssue = db.createIssue({
        projectId: project.id,
        title: "Product #1: Minimalist Kitchen Organizer",
        description: "End-to-end production",
        status: "backlog",
        priority: "high",
        assigneeAgentId: lead.id,
        acceptanceCriteria: "Clean 9:16 video + verified facts",
        estimatedCostUsd: 0,
      });

      const subIssue = db.createIssue({
        projectId: project.id,
        parentIssueId: parentIssue.id,
        title: "Generate 4 reference keyframes",
        description: "Use generate_image with clean lighting",
        status: "in_progress",
        priority: "urgent",
        assigneeAgentId: creator.id,
        acceptanceCriteria: "4 crisp PNGs in Shared/",
        estimatedCostUsd: 0,
      });

      // Rejects self-parent cycle
      assert.throws(() => {
        db.updateIssue({ id: subIssue.id, parentIssueId: subIssue.id });
      }, /cannot be its own parent/);

      // Priority ordering puts urgent before high
      const listed = db.listIssues({ projectId: project.id });
      assert.equal(listed.length, 2);
      assert.equal(listed[0]?.id, subIssue.id);

      // Comments increment commentsCount
      const c1 = db.addIssueComment({
        issueId: subIssue.id,
        author: "Content Creator",
        authorAgentId: creator.id,
        body: "All 4 keyframes saved to Shared/batch2/",
      });
      assert.equal(c1.issueId, subIssue.id);
      assert.equal(db.listIssueComments(subIssue.id).length, 1);
      assert.equal(db.getIssue(subIssue.id)?.commentsCount, 1);

      // Moving to 'done' sets completedAt; moving back clears it
      const done = db.updateIssue({ id: subIssue.id, status: "done" });
      assert.ok(done?.completedAt);
      const reopened = db.updateIssue({ id: subIssue.id, status: "review" });
      assert.equal(reopened?.completedAt, null);

      assert.equal(db.deleteIssue(subIssue.id), true);
      assert.equal(db.listIssues({ projectId: project.id }).length, 1);
    } finally {
      db.close();
    }
  });

  it("wires create_issue, update_issue, list_issues, assign_issue (with autoTrigger mail), and add_issue_comment", async () => {
    const dir = makeTempDir();
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent: manager, defaultThread } = db.createAgent({
        name: "Social Media Manager",
        role: "Manager",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: dir,
        permissionMode: "turbo",
      });
      const { agent: researcher } = db.createAgent({
        name: "Research Specialist",
        role: "Researcher",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: dir,
        permissionMode: "turbo",
      });

      const emittedEvents: WsServerEvent[] = [];
      const sentMails: Array<{ toAgentId: string; subject: string; autoTriggerTurn?: boolean }> = [];

      const deps = {
        db,
        emitEvent: (ev: WsServerEvent) => emittedEvents.push(ev),
        sendAgentMail: (input: { toAgentId: string; subject: string; autoTriggerTurn?: boolean }) => {
          sentMails.push(input);
          return {
            id: "mail-1",
            fromAgentId: manager.id,
            toAgentId: input.toAgentId,
            subject: input.subject,
            body: "",
            priority: "normal" as const,
            status: "unread" as const,
            createdAt: new Date().toISOString(),
            readAt: null,
          };
        },
      } as unknown as BuiltinToolDeps;

      const tools = createProjectIssueTools(deps);
      const byName = new Map(tools.map((t) => [t.name, t]));

      const ctx: ToolExecutionContext = {
        agent: manager,
        threadId: defaultThread.id,
        messageId: "m1",
        signal: new AbortController().signal,
        serverSettings: DEFAULT_SERVER_SETTINGS,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      const createTool = byName.get("create_issue");
      const listTool = byName.get("list_issues");
      const assignTool = byName.get("assign_issue");
      const updateTool = byName.get("update_issue");
      const commentTool = byName.get("add_issue_comment");
      assert.ok(createTool && listTool && assignTool && updateTool && commentTool);

      // 1. create_issue auto-creates project by projectName & resolves assignee by name
      const created = JSON.parse(
        await createTool.execute(
          {
            title: "Audit top 3 kitchen gadgets",
            projectName: "Q4 Affiliate Sprint",
            assignee: "Research Specialist",
            priority: "high",
            acceptanceCriteria: "Verified prices & clean photos",
          },
          ctx,
        ),
      ) as { id: string; projectId: string; assigneeAgentId: string };

      assert.ok(created.id);
      assert.ok(created.projectId);
      assert.equal(created.assigneeAgentId, researcher.id);
      assert.equal(
        emittedEvents.some((e) => e.type === "project.updated"),
        true,
      );
      assert.equal(
        emittedEvents.some((e) => e.type === "issue.updated"),
        true,
      );

      // 2. list_issues filters by assignee name
      const listed = JSON.parse(await listTool.execute({ assignee: "Research Specialist" }, ctx)) as {
        count: number;
        issues: Array<{ id: string }>;
      };
      assert.equal(listed.count, 1);
      assert.equal(listed.issues[0]?.id, created.id);

      // 3. assign_issue wakes assignee via sendAgentMail(autoTriggerTurn: true)
      const assigned = JSON.parse(
        await assignTool.execute(
          {
            issueId: created.id,
            assignee: "@Research Specialist",
            note: "Prioritize watermark-free studio photos.",
          },
          ctx,
        ),
      ) as { mailSent: boolean; assignedToAgentId: string };
      assert.equal(assigned.mailSent, true);
      assert.equal(assigned.assignedToAgentId, researcher.id);
      assert.equal(sentMails.length, 1);
      assert.equal(sentMails[0]?.autoTriggerTurn, true);

      // 4. update_issue updates status and attaches comment
      const updated = JSON.parse(
        await updateTool.execute(
          {
            issueId: created.id,
            status: "review",
            comment: "Ready for Owner visual review.",
          },
          ctx,
        ),
      ) as { status: string; commentsCount: number };
      assert.equal(updated.status, "review");
      assert.equal(updated.commentsCount, 2);

      // 5. add_issue_comment posts standalone note
      const comment = JSON.parse(
        await commentTool.execute({ issueId: created.id, body: "Approved to move forward." }, ctx),
      ) as { id: string; author: string };
      assert.ok(comment.id);
      assert.equal(comment.author, "Social Media Manager");
    } finally {
      db.close();
    }
  });
});
