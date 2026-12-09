import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type AuditLogCategory,
  AuditLogCategorySchema,
  type AuditLogEntry,
  type AuditLogListQuery,
  type AuditLogListResult,
} from "@sapbot/contracts";

interface AuditLogRow {
  id: string;
  timestamp: string;
  actor: string;
  category: string;
  action: string;
  detail: string;
}

function normalizeAuditCategory(raw: unknown): AuditLogCategory {
  const parsed = AuditLogCategorySchema.safeParse(raw);
  return parsed.success ? parsed.data : "security";
}

function mapAuditLogRow(row: AuditLogRow): AuditLogEntry {
  return {
    id: row.id,
    timestamp: row.timestamp,
    actor: row.actor,
    category: normalizeAuditCategory(row.category),
    action: row.action,
    detail: row.detail,
  };
}

/**
 * Modular SQLite store for security, tool, provider, vault, and bridge audit logs.
 */
export class AuditStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  append(entry: {
    id?: string;
    timestamp?: string;
    actor: string;
    category: AuditLogCategory;
    action: string;
    detail: string;
  }): AuditLogEntry {
    const record: AuditLogEntry = {
      id: entry.id?.trim() || randomUUID(),
      timestamp: entry.timestamp?.trim() || new Date().toISOString(),
      actor: entry.actor,
      category: normalizeAuditCategory(entry.category),
      action: entry.action,
      detail: entry.detail,
    };
    this.#db
      .prepare(
        `INSERT INTO audit_logs (id, timestamp, actor, category, action, detail)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(record.id, record.timestamp, record.actor, record.category, record.action, record.detail);
    return record;
  }

  list(options: AuditLogListQuery = {}): AuditLogListResult {
    const limit = Math.min(500, Math.max(1, Math.floor(options.limit ?? 100)));
    const offset = Math.max(0, Math.floor(options.offset ?? 0));
    const category = options.category ? normalizeAuditCategory(options.category) : undefined;
    const actor = options.actor?.trim();
    const search = options.search?.trim();

    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (category) {
      clauses.push("category = ?");
      params.push(category);
    }
    if (actor) {
      clauses.push("LOWER(actor) = LOWER(?)");
      params.push(actor);
    }
    if (search) {
      clauses.push("(action LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\' OR actor LIKE ? ESCAPE '\\')");
      const escaped = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
      params.push(escaped, escaped, escaped);
    }
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    const countRow = this.#db
      .prepare(`SELECT COUNT(*) AS total FROM audit_logs ${whereClause}`)
      .get(...params) as { total: number } | undefined;
    const rows = this.#db
      .prepare(
        `SELECT id, timestamp, actor, category, action, detail
         FROM audit_logs
         ${whereClause}
         ORDER BY timestamp DESC, rowid DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as AuditLogRow[];
    return {
      logs: rows.map(mapAuditLogRow),
      total: Number(countRow?.total ?? 0),
    };
  }

  /**
   * Clears all existing audit log rows and immediately records a single non-sensitive
   * tombstone entry noting the timestamp, number of rows removed, and actor (SEC-012).
   */
  clear(actor = "Owner"): number {
    const res = this.#db.prepare("DELETE FROM audit_logs").run();
    const removed = Number(res.changes ?? 0);
    const cleanActor = actor.trim() || "Owner";
    this.append({
      actor: cleanActor,
      category: "security",
      action: "Audit Log Cleared",
      detail: `Cleared ${removed} audit log entries.`,
    });
    return removed;
  }

  /**
   * Automatic retention pruning (90 days / 5,000 most recent rows).
   * Intentionally does not insert a tombstone entry so automatic startup/background maintenance
   * stays idempotent, preserves the exact `keepRecent` row cap, and avoids boot log spam.
   */
  prune(maxAgeDays = 90, keepRecent = 5000): number {
    const cutoffIso = new Date(Date.now() - Math.max(1, maxAgeDays) * 86_400_000).toISOString();
    const keep = Math.max(0, Math.floor(keepRecent));
    const res = this.#db
      .prepare(
        `DELETE FROM audit_logs
         WHERE timestamp < ?
            OR id NOT IN (
              SELECT id FROM audit_logs
              ORDER BY timestamp DESC, rowid DESC
              LIMIT ?
            )`,
      )
      .run(cutoffIso, keep);
    return Number(res.changes ?? 0);
  }
}

/**
 * Migration v19 backfill: extracts legacy `auditLogs` stored inside `settings` (`key = 'server_settings'`),
 * inserts them into `audit_logs`, and removes `auditLogs` from the persisted `server_settings` JSON blob.
 */
export function backfillAuditLogsFromServerSettings(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'server_settings'").get() as
    | { value: string }
    | undefined;
  if (!row?.value) {
    return 0;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(row.value);
  } catch {
    return 0;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return 0;
  }

  const record = parsed as Record<string, unknown>;
  if (!("auditLogs" in record)) {
    return 0;
  }

  const rawLogs = Array.isArray(record.auditLogs) ? record.auditLogs : [];
  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO audit_logs (id, timestamp, actor, category, action, detail)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );

  let inserted = 0;
  const fallbackNow = new Date().toISOString();
  for (const item of rawLogs) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : randomUUID();
    const timestamp =
      typeof obj.timestamp === "string" && obj.timestamp.trim() ? obj.timestamp.trim() : fallbackNow;
    const actor = typeof obj.actor === "string" && obj.actor.trim() ? obj.actor : "System";
    const category = normalizeAuditCategory(obj.category);
    const action = typeof obj.action === "string" && obj.action.trim() ? obj.action : "Audit Event";
    const detail = typeof obj.detail === "string" ? obj.detail : "";
    const res = insertStmt.run(id, timestamp, actor, category, action, detail);
    inserted += Number(res.changes ?? 0);
  }

  const { auditLogs: _removed, ...rest } = record;
  db.prepare("UPDATE settings SET value = ?, updated_at = ? WHERE key = 'server_settings'").run(
    JSON.stringify(rest),
    new Date().toISOString(),
  );
  return inserted;
}
