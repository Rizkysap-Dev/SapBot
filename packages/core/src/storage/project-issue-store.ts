import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  type AddIssueCommentInput,
  type CreateProjectInput,
  type CreateProjectIssueInput,
  computeIssueCompletionPercent,
  type IssueListPage,
  type IssuePriority,
  type IssueSortOrder,
  type IssueStatus,
  type IssueStatusCounts,
  type IssueSummaryStats,
  type Project,
  type ProjectIssue,
  type ProjectIssueComment,
  type ProjectStatus,
  type UpdateProjectInput,
  type UpdateProjectIssueInput,
} from "@sapbot/contracts";

type TransactionRunner = <T>(fn: () => T) => T;

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  status: string;
  owner_agent_id: string | null;
  channel_id: string | null;
  budget_usd: number;
  created_at: string;
  updated_at: string;
}

interface ProjectIssueRow {
  id: string;
  project_id: string | null;
  parent_issue_id: string | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  assignee_agent_id: string | null;
  channel_id: string | null;
  thread_id: string | null;
  acceptance_criteria: string;
  estimated_cost_usd: number;
  comments_count?: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

interface ProjectIssueCommentRow {
  id: string;
  issue_id: string;
  author: string;
  author_agent_id: string | null;
  body: string;
  created_at: string;
}

const VALID_PROJECT_STATUSES = new Set<ProjectStatus>(["active", "paused", "completed", "archived"]);
const VALID_ISSUE_STATUSES = new Set<IssueStatus>(["backlog", "in_progress", "review", "blocked", "done"]);
const VALID_ISSUE_PRIORITIES = new Set<IssuePriority>(["low", "medium", "high", "urgent"]);

function nowIso(): string {
  return new Date().toISOString();
}

function mapProjectRow(row: ProjectRow): Project {
  const status = VALID_PROJECT_STATUSES.has(row.status as ProjectStatus)
    ? (row.status as ProjectStatus)
    : "active";
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    status,
    ownerAgentId: row.owner_agent_id ?? null,
    channelId: row.channel_id ?? null,
    budgetUsd: Number(row.budget_usd ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapIssueRow(row: ProjectIssueRow): ProjectIssue {
  const status = VALID_ISSUE_STATUSES.has(row.status as IssueStatus)
    ? (row.status as IssueStatus)
    : "backlog";
  const priority = VALID_ISSUE_PRIORITIES.has(row.priority as IssuePriority)
    ? (row.priority as IssuePriority)
    : "medium";
  return {
    id: row.id,
    projectId: row.project_id ?? null,
    parentIssueId: row.parent_issue_id ?? null,
    title: row.title,
    description: row.description ?? "",
    status,
    priority,
    assigneeAgentId: row.assignee_agent_id ?? null,
    channelId: row.channel_id ?? null,
    threadId: row.thread_id ?? null,
    acceptanceCriteria: row.acceptance_criteria ?? "",
    estimatedCostUsd: Number(row.estimated_cost_usd ?? 0),
    commentsCount: Number(row.comments_count ?? 0),
    createdBy: row.created_by ?? "Owner",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at ?? null,
  };
}

function mapCommentRow(row: ProjectIssueCommentRow): ProjectIssueComment {
  return {
    id: row.id,
    issueId: row.issue_id,
    author: row.author,
    authorAgentId: row.author_agent_id ?? null,
    body: row.body,
    createdAt: row.created_at,
  };
}

export interface ListIssuesFilter {
  projectId?: string;
  status?: IssueStatus;
  priority?: IssuePriority;
  assigneeAgentId?: string;
  unassigned?: boolean;
  parentIssueId?: string;
  channelId?: string;
  search?: string;
  sort?: IssueSortOrder;
  limit?: number;
  offset?: number;
  cursor?: string;
}

const PRIORITY_RANK_SQL =
  "CASE i.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END";
const DONE_RANK_SQL = "CASE WHEN i.status = 'done' THEN 1 ELSE 0 END";

function priorityRank(priority: IssuePriority): number {
  if (priority === "urgent") return 0;
  if (priority === "high") return 1;
  if (priority === "medium") return 2;
  return 3;
}

interface DecodedIssueCursor {
  s: IssueSortOrder;
  d?: number;
  p?: number;
  u?: string;
  c?: string;
  id: string;
}

function encodeIssueCursor(sort: IssueSortOrder, issue: ProjectIssue): string {
  const payload: DecodedIssueCursor =
    sort === "open_first"
      ? {
          s: sort,
          d: issue.status === "done" ? 1 : 0,
          p: priorityRank(issue.priority),
          u: issue.updatedAt,
          id: issue.id,
        }
      : sort === "updated_desc"
        ? { s: sort, u: issue.updatedAt, id: issue.id }
        : sort === "created_desc"
          ? { s: sort, c: issue.createdAt, id: issue.id }
          : { s: "priority_desc", p: priorityRank(issue.priority), u: issue.updatedAt, id: issue.id };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeIssueCursor(raw: string | undefined, expectedSort: IssueSortOrder): DecodedIssueCursor | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(trimmed, "base64url").toString("utf8"),
    ) as Partial<DecodedIssueCursor>;
    if (!parsed || typeof parsed !== "object" || parsed.s !== expectedSort) return null;
    if (typeof parsed.id !== "string" || parsed.id.length === 0) return null;
    if (expectedSort === "priority_desc") {
      if (typeof parsed.p !== "number" || !Number.isInteger(parsed.p) || typeof parsed.u !== "string") {
        return null;
      }
      return { s: expectedSort, p: parsed.p, u: parsed.u, id: parsed.id };
    }
    if (expectedSort === "open_first") {
      if (
        (parsed.d !== 0 && parsed.d !== 1) ||
        typeof parsed.p !== "number" ||
        !Number.isInteger(parsed.p) ||
        typeof parsed.u !== "string"
      ) {
        return null;
      }
      return { s: expectedSort, d: parsed.d, p: parsed.p, u: parsed.u, id: parsed.id };
    }
    if (expectedSort === "updated_desc") {
      if (typeof parsed.u !== "string") return null;
      return { s: expectedSort, u: parsed.u, id: parsed.id };
    }
    if (typeof parsed.c !== "string") return null;
    return { s: expectedSort, c: parsed.c, id: parsed.id };
  } catch {
    return null;
  }
}

function buildIssueWhere(filter: ListIssuesFilter): { clauses: string[]; params: SQLInputValue[] } {
  const clauses: string[] = [];
  const params: SQLInputValue[] = [];
  if (filter.projectId) {
    clauses.push("i.project_id = ?");
    params.push(filter.projectId);
  }
  if (filter.status) {
    clauses.push("i.status = ?");
    params.push(filter.status);
  }
  if (filter.priority) {
    clauses.push("i.priority = ?");
    params.push(filter.priority);
  }
  if (filter.unassigned) {
    clauses.push("i.assignee_agent_id IS NULL");
  } else if (filter.assigneeAgentId) {
    clauses.push("i.assignee_agent_id = ?");
    params.push(filter.assigneeAgentId);
  }
  if (filter.parentIssueId) {
    clauses.push("i.parent_issue_id = ?");
    params.push(filter.parentIssueId);
  }
  if (filter.channelId) {
    clauses.push("i.channel_id = ?");
    params.push(filter.channelId);
  }
  const search = filter.search?.trim().toLowerCase();
  if (search) {
    const escaped = search.replace(/[\\%_]/g, "\\$&");
    const likePattern = `%${escaped}%`;
    clauses.push("(LOWER(i.title) LIKE ? ESCAPE '\\' OR LOWER(i.description) LIKE ? ESCAPE '\\')");
    params.push(likePattern, likePattern);
  }
  return { clauses, params };
}

function resolveSortOrder(sort: IssueSortOrder | undefined): IssueSortOrder {
  if (sort === "open_first" || sort === "updated_desc" || sort === "created_desc") return sort;
  return "priority_desc";
}

function buildOrderBySql(sort: IssueSortOrder): string {
  if (sort === "open_first") {
    return `${DONE_RANK_SQL} ASC, ${PRIORITY_RANK_SQL} ASC, i.updated_at DESC, i.id ASC`;
  }
  if (sort === "updated_desc") {
    return "i.updated_at DESC, i.id ASC";
  }
  if (sort === "created_desc") {
    return "i.created_at DESC, i.id ASC";
  }
  return `${PRIORITY_RANK_SQL} ASC, i.updated_at DESC, i.id ASC`;
}

function appendCursorPredicate(cursor: DecodedIssueCursor, clauses: string[], params: SQLInputValue[]): void {
  if (cursor.s === "open_first") {
    const d = cursor.d ?? 0;
    const p = cursor.p ?? 0;
    const u = cursor.u ?? "";
    clauses.push(
      `(${DONE_RANK_SQL} > ? OR (${DONE_RANK_SQL} = ? AND ${PRIORITY_RANK_SQL} > ?) OR (${DONE_RANK_SQL} = ? AND ${PRIORITY_RANK_SQL} = ? AND i.updated_at < ?) OR (${DONE_RANK_SQL} = ? AND ${PRIORITY_RANK_SQL} = ? AND i.updated_at = ? AND i.id > ?))`,
    );
    params.push(d, d, p, d, p, u, d, p, u, cursor.id);
    return;
  }
  if (cursor.s === "updated_desc") {
    const u = cursor.u ?? "";
    clauses.push("(i.updated_at < ? OR (i.updated_at = ? AND i.id > ?))");
    params.push(u, u, cursor.id);
    return;
  }
  if (cursor.s === "created_desc") {
    const c = cursor.c ?? "";
    clauses.push("(i.created_at < ? OR (i.created_at = ? AND i.id > ?))");
    params.push(c, c, cursor.id);
    return;
  }
  const p = cursor.p ?? 0;
  const u = cursor.u ?? "";
  clauses.push(
    `(${PRIORITY_RANK_SQL} > ? OR (${PRIORITY_RANK_SQL} = ? AND i.updated_at < ?) OR (${PRIORITY_RANK_SQL} = ? AND i.updated_at = ? AND i.id > ?))`,
  );
  params.push(p, p, u, p, u, cursor.id);
}

export class ProjectIssueStore {
  readonly #db: DatabaseSync;
  readonly #withTransaction: TransactionRunner;

  constructor(db: DatabaseSync, withTransaction: TransactionRunner) {
    this.#db = db;
    this.#withTransaction = withTransaction;
  }

  // ---- Projects ----

  listProjects(status?: ProjectStatus): Project[] {
    const rows = status
      ? (this.#db
          .prepare("SELECT * FROM projects WHERE status = ? ORDER BY updated_at DESC, created_at DESC")
          .all(status) as unknown as ProjectRow[])
      : (this.#db
          .prepare("SELECT * FROM projects ORDER BY updated_at DESC, created_at DESC")
          .all() as unknown as ProjectRow[]);
    return rows.map(mapProjectRow);
  }

  getProject(id: string): Project | null {
    const row = this.#db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  findProjectByName(name: string): Project | null {
    const row = this.#db
      .prepare("SELECT * FROM projects WHERE LOWER(name) = LOWER(?) LIMIT 1")
      .get(name.trim()) as ProjectRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  createProject(input: CreateProjectInput): Project {
    const id = randomUUID();
    const now = nowIso();
    this.#withTransaction(() => {
      this.#db
        .prepare(
          `INSERT INTO projects (id, name, description, status, owner_agent_id, channel_id, budget_usd, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.name.trim(),
          input.description ?? "",
          input.status ?? "active",
          input.ownerAgentId ?? null,
          input.channelId ?? null,
          Number(input.budgetUsd ?? 0),
          now,
          now,
        );
    });
    const created = this.getProject(id);
    if (!created) throw new Error("Failed to create project.");
    return created;
  }

  updateProject(input: UpdateProjectInput): Project | null {
    const existing = this.getProject(input.id);
    if (!existing) return null;
    const sets: string[] = [];
    const values: SQLInputValue[] = [];
    const push = (col: string, val: SQLInputValue) => {
      sets.push(`${col} = ?`);
      values.push(val);
    };
    if (input.name !== undefined) push("name", input.name.trim());
    if (input.description !== undefined) push("description", input.description);
    if (input.status !== undefined) push("status", input.status);
    if (input.ownerAgentId !== undefined) push("owner_agent_id", input.ownerAgentId);
    if (input.channelId !== undefined) push("channel_id", input.channelId);
    if (input.budgetUsd !== undefined) push("budget_usd", Number(input.budgetUsd));
    if (sets.length === 0) return existing;
    push("updated_at", nowIso());
    values.push(input.id);
    this.#withTransaction(() => {
      this.#db.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).run(...values);
    });
    return this.getProject(input.id);
  }

  deleteProject(id: string): boolean {
    const res = this.#db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  // ---- Issues ----

  getIssueStats(
    filter: Omit<ListIssuesFilter, "limit" | "offset" | "cursor" | "sort"> = {},
  ): IssueSummaryStats {
    const { clauses, params } = buildIssueWhere(filter);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.#db
      .prepare(`SELECT i.status, COUNT(*) AS cnt FROM project_issues i ${whereSql} GROUP BY i.status`)
      .all(...params) as Array<{ status: string; cnt: number }>;

    const byStatus: IssueStatusCounts = {
      backlog: 0,
      in_progress: 0,
      review: 0,
      blocked: 0,
      done: 0,
    };
    let total = 0;
    for (const row of rows) {
      const count = Math.max(0, Number(row.cnt ?? 0));
      total += count;
      if (VALID_ISSUE_STATUSES.has(row.status as IssueStatus)) {
        byStatus[row.status as IssueStatus] += count;
      } else {
        byStatus.backlog += count;
      }
    }
    const done = byStatus.done;
    const open = Math.max(0, total - done);
    return {
      total,
      open,
      done,
      completionPercent: computeIssueCompletionPercent(done, total),
      byStatus,
    };
  }

  listIssuesPage(filter: ListIssuesFilter = {}): IssueListPage {
    const sort = resolveSortOrder(filter.sort);
    const limit = Math.min(500, Math.max(1, Math.floor(filter.limit ?? 100)));
    const offset = Math.max(0, Math.floor(filter.offset ?? 0));
    const cursor = decodeIssueCursor(filter.cursor, sort);

    const stats = this.getIssueStats(filter);
    const { clauses, params } = buildIssueWhere(filter);
    if (cursor) {
      appendCursorPredicate(cursor, clauses, params);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const orderBySql = buildOrderBySql(sort);

    let sql = `SELECT i.*,
                      (SELECT COUNT(*) FROM project_issue_comments c WHERE c.issue_id = i.id) AS comments_count
               FROM project_issues i
               ${whereSql}
               ORDER BY ${orderBySql}
               LIMIT ?`;
    params.push(limit + 1);
    if (!cursor && offset > 0) {
      sql += " OFFSET ?";
      params.push(offset);
    }

    const rows = this.#db.prepare(sql).all(...params) as unknown as ProjectIssueRow[];
    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const issues = sliced.map(mapIssueRow);
    const lastIssue = issues.length > 0 ? issues[issues.length - 1] : null;

    return {
      issues,
      total: stats.total,
      loaded: issues.length,
      offset: cursor ? 0 : offset,
      limit,
      hasMore,
      nextOffset: hasMore && !cursor ? offset + issues.length : null,
      nextCursor: hasMore && lastIssue ? encodeIssueCursor(sort, lastIssue) : null,
      stats,
    };
  }

  listIssues(filter: ListIssuesFilter = {}): ProjectIssue[] {
    return this.listIssuesPage({
      ...filter,
      limit: filter.limit ?? 200,
    }).issues;
  }

  getIssue(id: string): ProjectIssue | null {
    const row = this.#db
      .prepare(
        `SELECT i.*,
                (SELECT COUNT(*) FROM project_issue_comments c WHERE c.issue_id = i.id) AS comments_count
         FROM project_issues i
         WHERE i.id = ?`,
      )
      .get(id) as ProjectIssueRow | undefined;
    return row ? mapIssueRow(row) : null;
  }

  createIssue(input: CreateProjectIssueInput): ProjectIssue {
    const id = randomUUID();
    const now = nowIso();
    const status = input.status ?? "backlog";
    const completedAt = status === "done" ? now : null;
    this.#withTransaction(() => {
      this.#db
        .prepare(
          `INSERT INTO project_issues (
             id, project_id, parent_issue_id, title, description, status, priority,
             assignee_agent_id, channel_id, thread_id, acceptance_criteria,
             estimated_cost_usd, created_by, created_at, updated_at, completed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId ?? null,
          input.parentIssueId ?? null,
          input.title.trim(),
          input.description ?? "",
          status,
          input.priority ?? "medium",
          input.assigneeAgentId ?? null,
          input.channelId ?? null,
          input.threadId ?? null,
          input.acceptanceCriteria ?? "",
          Number(input.estimatedCostUsd ?? 0),
          input.createdBy?.trim() || "Owner",
          now,
          now,
          completedAt,
        );
    });
    const created = this.getIssue(id);
    if (!created) throw new Error("Failed to create issue.");
    return created;
  }

  updateIssue(input: UpdateProjectIssueInput): ProjectIssue | null {
    const existing = this.getIssue(input.id);
    if (!existing) return null;

    if (input.parentIssueId && input.parentIssueId === input.id) {
      throw new Error("An issue cannot be its own parent.");
    }

    const sets: string[] = [];
    const values: SQLInputValue[] = [];
    const push = (col: string, val: SQLInputValue) => {
      sets.push(`${col} = ?`);
      values.push(val);
    };
    if (input.projectId !== undefined) push("project_id", input.projectId);
    if (input.parentIssueId !== undefined) push("parent_issue_id", input.parentIssueId);
    if (input.title !== undefined) push("title", input.title.trim());
    if (input.description !== undefined) push("description", input.description);
    if (input.status !== undefined) {
      push("status", input.status);
      if (input.status === "done" && !existing.completedAt) {
        push("completed_at", nowIso());
      } else if (input.status !== "done" && existing.completedAt) {
        push("completed_at", null);
      }
    }
    if (input.priority !== undefined) push("priority", input.priority);
    if (input.assigneeAgentId !== undefined) push("assignee_agent_id", input.assigneeAgentId);
    if (input.channelId !== undefined) push("channel_id", input.channelId);
    if (input.threadId !== undefined) push("thread_id", input.threadId);
    if (input.acceptanceCriteria !== undefined) push("acceptance_criteria", input.acceptanceCriteria);
    if (input.estimatedCostUsd !== undefined) push("estimated_cost_usd", Number(input.estimatedCostUsd));
    if (sets.length === 0) return existing;

    push("updated_at", nowIso());
    values.push(input.id);
    this.#withTransaction(() => {
      this.#db.prepare(`UPDATE project_issues SET ${sets.join(", ")} WHERE id = ?`).run(...values);
    });
    return this.getIssue(input.id);
  }

  deleteIssue(id: string): boolean {
    const res = this.#db.prepare("DELETE FROM project_issues WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  // ---- Comments ----

  listComments(issueId: string): ProjectIssueComment[] {
    const rows = this.#db
      .prepare("SELECT * FROM project_issue_comments WHERE issue_id = ? ORDER BY created_at ASC")
      .all(issueId) as unknown as ProjectIssueCommentRow[];
    return rows.map(mapCommentRow);
  }

  addComment(input: AddIssueCommentInput): ProjectIssueComment {
    const issue = this.getIssue(input.issueId);
    if (!issue) {
      throw new Error(`Issue not found: ${input.issueId}`);
    }
    const id = randomUUID();
    const now = nowIso();
    this.#withTransaction(() => {
      this.#db
        .prepare(
          `INSERT INTO project_issue_comments (id, issue_id, author, author_agent_id, body, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.issueId,
          input.author.trim() || "Owner",
          input.authorAgentId ?? null,
          input.body.trim(),
          now,
        );
      this.#db.prepare("UPDATE project_issues SET updated_at = ? WHERE id = ?").run(now, input.issueId);
    });
    const row = this.#db.prepare("SELECT * FROM project_issue_comments WHERE id = ?").get(id) as
      | ProjectIssueCommentRow
      | undefined;
    if (!row) throw new Error("Failed to add issue comment.");
    return mapCommentRow(row);
  }
}
