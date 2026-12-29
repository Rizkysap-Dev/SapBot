import type { IssuePriority, IssueStatus } from "@sapbot/contracts";
import type { BuiltinTool, BuiltinToolDeps } from "./builtin-types.js";

const VALID_STATUSES = new Set<IssueStatus>(["backlog", "in_progress", "review", "blocked", "done"]);
const VALID_PRIORITIES = new Set<IssuePriority>(["low", "medium", "high", "urgent"]);

function resolveAgentIdByRef(deps: BuiltinToolDeps, rawRef: unknown, selfAgentId: string): string | null {
  if (typeof rawRef !== "string" || !rawRef.trim()) return null;
  const clean = rawRef.trim();
  if (clean.toLowerCase() === "me" || clean.toLowerCase() === "self") {
    return selfAgentId;
  }
  const byId = deps.db.getAgent(clean);
  if (byId) return byId.id;
  const normalized = clean.replace(/^@+/, "").toLowerCase();
  const byName = deps.db
    .listAgents()
    .find(
      (a) => a.name.toLowerCase() === normalized || a.name.toLowerCase().replace(/\s+/g, "") === normalized,
    );
  return byName?.id ?? null;
}

function resolveProjectId(
  deps: BuiltinToolDeps,
  rawProjectId: unknown,
  rawProjectName: unknown,
): string | null {
  if (typeof rawProjectId === "string" && rawProjectId.trim()) {
    const existing = deps.db.getProject(rawProjectId.trim());
    if (!existing) {
      throw new Error(`Project not found: "${rawProjectId.trim()}"`);
    }
    return existing.id;
  }
  if (typeof rawProjectName === "string" && rawProjectName.trim()) {
    const existing = deps.db.findProjectByName(rawProjectName.trim());
    if (existing) return existing.id;
    const created = deps.db.createProject({
      name: rawProjectName.trim(),
      description: "",
      status: "active",
      budgetUsd: 0,
    });
    deps.emitEvent?.({ type: "project.updated", project: created });
    return created.id;
  }
  return null;
}

export function createProjectIssueTools(deps: BuiltinToolDeps): BuiltinTool[] {
  return [
    {
      name: "create_issue",
      description:
        "Create a tracked work item / ticket on SapBot's Project Kanban Board (with optional project, parentIssueId subtask link, assignee agent, priority, and acceptance criteria).",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short, actionable issue title." },
          description: { type: "string", description: "Detailed requirements, links, or context." },
          projectId: { type: "string", description: "Optional existing project ID." },
          projectName: {
            type: "string",
            description: "Optional project name (resolved or auto-created if not found).",
          },
          parentIssueId: { type: "string", description: "Optional parent issue ID for subtasks." },
          assignee: {
            type: "string",
            description: "Optional assignee agent ID, agent name, or 'me'.",
          },
          status: {
            type: "string",
            enum: ["backlog", "in_progress", "review", "blocked", "done"],
          },
          priority: {
            type: "string",
            enum: ["low", "medium", "high", "urgent"],
          },
          acceptanceCriteria: { type: "string", description: "Definition of done." },
        },
        required: ["title"],
      },
      execute: async (args, ctx) => {
        const title = String(args.title ?? "").trim();
        if (!title) throw new Error("title cannot be empty.");
        const projectId = resolveProjectId(deps, args.projectId, args.projectName);
        const assigneeAgentId = resolveAgentIdByRef(deps, args.assignee, ctx.agent.id);
        const status: IssueStatus =
          typeof args.status === "string" && VALID_STATUSES.has(args.status as IssueStatus)
            ? (args.status as IssueStatus)
            : "backlog";
        const priority: IssuePriority =
          typeof args.priority === "string" && VALID_PRIORITIES.has(args.priority as IssuePriority)
            ? (args.priority as IssuePriority)
            : "medium";
        const issue = deps.db.createIssue({
          projectId,
          parentIssueId:
            typeof args.parentIssueId === "string" && args.parentIssueId.trim()
              ? args.parentIssueId.trim()
              : null,
          title,
          description: typeof args.description === "string" ? args.description : "",
          status,
          priority,
          assigneeAgentId,
          channelId: ctx.channelId ?? null,
          threadId: ctx.threadId ?? null,
          acceptanceCriteria: typeof args.acceptanceCriteria === "string" ? args.acceptanceCriteria : "",
          estimatedCostUsd: 0,
          createdBy: ctx.agent.name,
        });
        deps.emitEvent?.({ type: "issue.updated", issue });
        return JSON.stringify(issue, null, 2);
      },
    },
    {
      name: "update_issue",
      description:
        "Update an issue's status ('backlog', 'in_progress', 'review', 'blocked', 'done'), priority, description, acceptanceCriteria, or add an optional progress comment.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          issueId: { type: "string", description: "Issue ID to update." },
          title: { type: "string" },
          description: { type: "string" },
          status: {
            type: "string",
            enum: ["backlog", "in_progress", "review", "blocked", "done"],
          },
          priority: {
            type: "string",
            enum: ["low", "medium", "high", "urgent"],
          },
          assignee: { type: "string", description: "Optional new assignee agent ID, name, or 'me'." },
          acceptanceCriteria: { type: "string" },
          comment: { type: "string", description: "Optional progress note to append to issue comments." },
        },
        required: ["issueId"],
      },
      execute: async (args, ctx) => {
        const issueId = String(args.issueId ?? "").trim();
        if (!issueId) throw new Error("issueId is required.");
        const assigneeAgentId =
          args.assignee !== undefined ? resolveAgentIdByRef(deps, args.assignee, ctx.agent.id) : undefined;
        const status =
          typeof args.status === "string" && VALID_STATUSES.has(args.status as IssueStatus)
            ? (args.status as IssueStatus)
            : undefined;
        const priority =
          typeof args.priority === "string" && VALID_PRIORITIES.has(args.priority as IssuePriority)
            ? (args.priority as IssuePriority)
            : undefined;

        const updated = deps.db.updateIssue({
          id: issueId,
          ...(typeof args.title === "string" ? { title: args.title } : {}),
          ...(typeof args.description === "string" ? { description: args.description } : {}),
          ...(status ? { status } : {}),
          ...(priority ? { priority } : {}),
          ...(assigneeAgentId !== undefined ? { assigneeAgentId } : {}),
          ...(typeof args.acceptanceCriteria === "string"
            ? { acceptanceCriteria: args.acceptanceCriteria }
            : {}),
        });
        if (!updated) throw new Error(`Issue not found: "${issueId}"`);

        if (typeof args.comment === "string" && args.comment.trim()) {
          deps.db.addIssueComment({
            issueId,
            author: ctx.agent.name,
            authorAgentId: ctx.agent.id,
            body: args.comment.trim(),
          });
        }
        const refreshed = deps.db.getIssue(issueId) ?? updated;
        deps.emitEvent?.({ type: "issue.updated", issue: refreshed });
        return JSON.stringify(refreshed, null, 2);
      },
    },
    {
      name: "list_issues",
      description:
        "List project issues from SapBot's Kanban Board with full dataset summary stats and stable cursor/offset pagination.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          status: {
            type: "string",
            enum: ["backlog", "in_progress", "review", "blocked", "done"],
          },
          priority: {
            type: "string",
            enum: ["low", "medium", "high", "urgent"],
          },
          assignee: { type: "string", description: "Filter by agent ID, name, or 'me'." },
          parentIssueId: { type: "string" },
          channelId: { type: "string" },
          search: { type: "string", description: "Case-insensitive substring filter on title/description." },
          sort: {
            type: "string",
            enum: ["priority_desc", "open_first", "updated_desc", "created_desc"],
          },
          limit: { type: "number" },
          offset: { type: "number" },
          cursor: { type: "string", description: "Opaque pagination cursor returned by a previous call." },
        },
      },
      execute: async (args, ctx) => {
        const assigneeAgentId =
          typeof args.assignee === "string" && args.assignee.trim()
            ? (resolveAgentIdByRef(deps, args.assignee, ctx.agent.id) ?? args.assignee.trim())
            : undefined;
        const status =
          typeof args.status === "string" && VALID_STATUSES.has(args.status as IssueStatus)
            ? (args.status as IssueStatus)
            : undefined;
        const priority =
          typeof args.priority === "string" && VALID_PRIORITIES.has(args.priority as IssuePriority)
            ? (args.priority as IssuePriority)
            : undefined;
        const sort =
          args.sort === "open_first" ||
          args.sort === "updated_desc" ||
          args.sort === "created_desc" ||
          args.sort === "priority_desc"
            ? args.sort
            : undefined;
        const page = deps.db.listIssuesPage({
          projectId:
            typeof args.projectId === "string" && args.projectId.trim() ? args.projectId.trim() : undefined,
          status,
          priority,
          assigneeAgentId,
          parentIssueId:
            typeof args.parentIssueId === "string" && args.parentIssueId.trim()
              ? args.parentIssueId.trim()
              : undefined,
          channelId:
            typeof args.channelId === "string" && args.channelId.trim() ? args.channelId.trim() : undefined,
          search: typeof args.search === "string" && args.search.trim() ? args.search.trim() : undefined,
          sort,
          limit: typeof args.limit === "number" ? args.limit : 100,
          offset: typeof args.offset === "number" ? args.offset : undefined,
          cursor: typeof args.cursor === "string" && args.cursor.trim() ? args.cursor.trim() : undefined,
        });
        return JSON.stringify(
          {
            count: page.issues.length,
            total: page.total,
            hasMore: page.hasMore,
            nextOffset: page.nextOffset,
            nextCursor: page.nextCursor,
            stats: page.stats,
            issues: page.issues,
          },
          null,
          2,
        );
      },
    },
    {
      name: "assign_issue",
      description:
        "Assign an issue to a target agent (by ID or name) and optionally notify/wake them asynchronously via Agent Mailbox.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          issueId: { type: "string", description: "Issue ID to assign." },
          assignee: { type: "string", description: "Target agent ID or agent name." },
          note: { type: "string", description: "Optional handoff note added as an issue comment." },
          notify: {
            type: "boolean",
            description: "Send a notification mail (autoTrigger) to the assigned agent (default true).",
          },
        },
        required: ["issueId", "assignee"],
      },
      execute: async (args, ctx) => {
        const issueId = String(args.issueId ?? "").trim();
        const targetId = resolveAgentIdByRef(deps, args.assignee, ctx.agent.id);
        if (!targetId) {
          throw new Error(`Target assignee agent not found: "${String(args.assignee ?? "")}"`);
        }
        const updated = deps.db.updateIssue({
          id: issueId,
          assigneeAgentId: targetId,
        });
        if (!updated) throw new Error(`Issue not found: "${issueId}"`);
        const note = typeof args.note === "string" ? args.note.trim() : "";
        if (note) {
          deps.db.addIssueComment({
            issueId,
            author: ctx.agent.name,
            authorAgentId: ctx.agent.id,
            body: note,
          });
        }
        const refreshed = deps.db.getIssue(issueId) ?? updated;
        deps.emitEvent?.({ type: "issue.updated", issue: refreshed });

        let mailSent = false;
        if (args.notify !== false && targetId !== ctx.agent.id && deps.sendAgentMail) {
          await deps.sendAgentMail(
            {
              fromAgentId: ctx.agent.id,
              fromName: ctx.agent.name,
              toAgentId: targetId,
              subject: `[Issue Assigned] ${refreshed.title}`,
              body: [
                `Issue ID: ${refreshed.id}`,
                `Priority: ${refreshed.priority} · Status: ${refreshed.status}`,
                refreshed.description ? `\n${refreshed.description}` : "",
                refreshed.acceptanceCriteria ? `\nAcceptance Criteria:\n${refreshed.acceptanceCriteria}` : "",
                note ? `\nHandoff Note from ${ctx.agent.name}:\n${note}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
              attachmentPaths: [],
              autoTriggerTurn: true,
            },
            {
              trace: {
                rootId: ctx.delegationRootId ?? ctx.messageId,
                chain: [...(ctx.delegationChain ?? [ctx.agent.id])],
              },
            },
          );
          mailSent = true;
        }
        return JSON.stringify({ issue: refreshed, assignedToAgentId: targetId, mailSent }, null, 2);
      },
    },
    {
      name: "add_issue_comment",
      description: "Add a progress update, review note, or blocker report to a tracked project issue.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          issueId: { type: "string", description: "Issue ID." },
          body: { type: "string", description: "Comment content." },
        },
        required: ["issueId", "body"],
      },
      execute: async (args, ctx) => {
        const issueId = String(args.issueId ?? "").trim();
        const body = String(args.body ?? "").trim();
        if (!issueId || !body) throw new Error("issueId and body are required.");
        const comment = deps.db.addIssueComment({
          issueId,
          author: ctx.agent.name,
          authorAgentId: ctx.agent.id,
          body,
        });
        const refreshed = deps.db.getIssue(issueId);
        if (refreshed) {
          deps.emitEvent?.({ type: "issue.updated", issue: refreshed });
        }
        return JSON.stringify(comment, null, 2);
      },
    },
  ];
}
