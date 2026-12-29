import {
  computeIssueCompletionPercent,
  type IssueListPage,
  type IssueStatusCounts,
  type ProjectIssue,
} from "./models";

export function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function requireJsonArrayField<T = unknown>(payload: unknown, field: string, label = field): T[] {
  if (!isJsonRecord(payload) || !Array.isArray(payload[field])) {
    throw new Error(`Invalid ${label} response.`);
  }
  return payload[field] as T[];
}

export function parseIssueListPage(
  payload: unknown,
  fallback: { limit?: number; offset?: number } = {},
): IssueListPage {
  const issues = requireJsonArrayField<ProjectIssue>(payload, "issues", "issues");
  const record = payload as Record<string, unknown>;
  const fallbackLimit = fallback.limit ?? 100;
  const fallbackOffset = fallback.offset ?? 0;

  if (isJsonRecord(record.stats) && typeof record.total === "number" && Number.isFinite(record.total)) {
    return {
      issues,
      total: record.total,
      loaded: typeof record.loaded === "number" ? record.loaded : issues.length,
      offset: typeof record.offset === "number" ? record.offset : fallbackOffset,
      limit: typeof record.limit === "number" ? record.limit : fallbackLimit,
      hasMore: Boolean(record.hasMore),
      nextOffset: typeof record.nextOffset === "number" ? record.nextOffset : null,
      nextCursor: typeof record.nextCursor === "string" ? record.nextCursor : null,
      stats: record.stats as IssueListPage["stats"],
    };
  }

  const byStatus: IssueStatusCounts = { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 };
  for (const item of issues) {
    if (item.status in byStatus) byStatus[item.status] += 1;
  }
  const total = issues.length;
  const done = byStatus.done;
  return {
    issues,
    total,
    loaded: total,
    offset: fallbackOffset,
    limit: fallbackLimit,
    hasMore: false,
    nextOffset: null,
    nextCursor: null,
    stats: {
      total,
      open: Math.max(0, total - done),
      done,
      completionPercent: computeIssueCompletionPercent(done, total),
      byStatus,
    },
  };
}
