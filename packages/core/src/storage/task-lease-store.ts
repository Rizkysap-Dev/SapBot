import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ClaimTaskLeaseResult, TaskLease, TaskLeaseStatus } from "@sapbot/contracts";
import { nowIso, parseJsonObject, type WithTransaction } from "./row-mappers.js";

interface TaskLeaseRow {
  id: string;
  namespace: string;
  task_key: string;
  title: string;
  metadata_json: string;
  holder_agent_id: string | null;
  holder_agent_name: string | null;
  holder_run_id: string | null;
  status: TaskLeaseStatus;
  fencing_token: number;
  ttl_ms: number;
  claimed_at: string | null;
  heartbeat_at: string | null;
  expires_at: string | null;
  result_summary: string | null;
  created_at: string;
  updated_at: string;
}

function mapTaskLeaseRow(row: TaskLeaseRow): TaskLease {
  return {
    id: row.id,
    namespace: row.namespace,
    taskKey: row.task_key,
    title: row.title ?? "",
    metadata: parseJsonObject<Record<string, unknown>>(row.metadata_json, {}),
    holderAgentId: row.holder_agent_id,
    holderAgentName: row.holder_agent_name ?? null,
    holderRunId: row.holder_run_id,
    status: row.status,
    fencingToken: row.fencing_token,
    ttlMs: row.ttl_ms,
    claimedAt: row.claimed_at,
    heartbeatAt: row.heartbeat_at,
    expiresAt: row.expires_at,
    resultSummary: row.result_summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Atomic SQLite task-lease store using fencing tokens and TTL expiration to
 * prevent double-claiming in parallel multi-agent execution.
 */
export class TaskLeaseStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly withTransaction: WithTransaction,
  ) {}

  ensureSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS task_leases (
        id TEXT PRIMARY KEY,
        namespace TEXT NOT NULL,
        task_key TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        holder_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        holder_agent_name TEXT,
        holder_run_id TEXT,
        status TEXT NOT NULL DEFAULT 'released',
        fencing_token INTEGER NOT NULL DEFAULT 1,
        ttl_ms INTEGER NOT NULL DEFAULT 300000,
        claimed_at TEXT,
        heartbeat_at TEXT,
        expires_at TEXT,
        result_summary TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(namespace, task_key)
      );
      CREATE INDEX IF NOT EXISTS idx_task_leases_ns_status ON task_leases(namespace, status, expires_at);
      CREATE INDEX IF NOT EXISTS idx_task_leases_holder ON task_leases(holder_agent_id, status);
    `);
  }

  listLeases(options?: {
    namespace?: string;
    status?: TaskLeaseStatus;
    includeTerminal?: boolean;
  }): TaskLease[] {
    const clauses: string[] = [];
    const args: Array<string> = [];
    if (options?.namespace?.trim()) {
      clauses.push("namespace = ?");
      args.push(options.namespace.trim());
    }
    if (options?.status) {
      clauses.push("status = ?");
      args.push(options.status);
    } else if (options?.includeTerminal === false) {
      clauses.push("status = 'claimed'");
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM task_leases ${where} ORDER BY updated_at DESC LIMIT 200`)
      .all(...args) as unknown as TaskLeaseRow[];
    return rows.map(mapTaskLeaseRow);
  }

  claimLease(input: {
    namespace: string;
    taskKey: string;
    title?: string;
    metadata?: Record<string, unknown>;
    holderAgentId: string;
    holderAgentName: string;
    holderRunId?: string | null;
    ttlMs?: number;
  }): ClaimTaskLeaseResult {
    const namespace = input.namespace.trim();
    const taskKey = input.taskKey.trim();
    const ttlMs = Math.max(5_000, Math.min(86_400_000, Math.round(input.ttlMs ?? 300_000)));
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + ttlMs).toISOString();
    const metadataJson = JSON.stringify(input.metadata ?? {});

    return this.withTransaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM task_leases WHERE namespace = ? AND task_key = ?")
        .get(namespace, taskKey) as TaskLeaseRow | undefined;

      if (!existing) {
        const id = randomUUID();
        this.db
          .prepare(
            `INSERT INTO task_leases (
              id, namespace, task_key, title, metadata_json,
              holder_agent_id, holder_agent_name, holder_run_id,
              status, fencing_token, ttl_ms, claimed_at, heartbeat_at, expires_at,
              result_summary, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'claimed', 1, ?, ?, ?, ?, NULL, ?, ?)`,
          )
          .run(
            id,
            namespace,
            taskKey,
            input.title?.trim() ?? "",
            metadataJson,
            input.holderAgentId,
            input.holderAgentName,
            input.holderRunId ?? null,
            ttlMs,
            now,
            now,
            expiresAt,
            now,
            now,
          );
        const created = this.db
          .prepare("SELECT * FROM task_leases WHERE id = ?")
          .get(id) as unknown as TaskLeaseRow;
        return { acquired: true, lease: mapTaskLeaseRow(created) };
      }

      const activeHolder = existing.status === "claimed" && existing.expires_at && existing.expires_at > now;
      const alreadyCompleted = existing.status === "completed";
      if (activeHolder || alreadyCompleted) {
        return {
          acquired: false,
          lease: mapTaskLeaseRow(existing),
          reason: alreadyCompleted
            ? `Task "${namespace}/${taskKey}" is already completed.`
            : `Task "${namespace}/${taskKey}" is currently claimed by ${existing.holder_agent_name ?? existing.holder_agent_id ?? "another agent"} until ${existing.expires_at}.`,
        };
      }

      const nextToken = (existing.fencing_token || 0) + 1;
      this.db
        .prepare(
          `UPDATE task_leases
           SET title = COALESCE(NULLIF(?, ''), title),
               metadata_json = ?,
               holder_agent_id = ?,
               holder_agent_name = ?,
               holder_run_id = ?,
               status = 'claimed',
               fencing_token = ?,
               ttl_ms = ?,
               claimed_at = ?,
               heartbeat_at = ?,
               expires_at = ?,
               result_summary = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.title?.trim() ?? "",
          metadataJson,
          input.holderAgentId,
          input.holderAgentName,
          input.holderRunId ?? null,
          nextToken,
          ttlMs,
          now,
          now,
          expiresAt,
          now,
          existing.id,
        );
      const updated = this.db
        .prepare("SELECT * FROM task_leases WHERE id = ?")
        .get(existing.id) as unknown as TaskLeaseRow;
      return { acquired: true, lease: mapTaskLeaseRow(updated) };
    });
  }

  renewLease(input: {
    namespace: string;
    taskKey: string;
    holderAgentId: string;
    fencingToken: number;
    ttlMs?: number;
  }): TaskLease {
    const ttlMs = Math.max(5_000, Math.min(86_400_000, Math.round(input.ttlMs ?? 300_000)));
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const nextExpires = new Date(nowMs + ttlMs).toISOString();

    return this.withTransaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM task_leases WHERE namespace = ? AND task_key = ?")
        .get(input.namespace.trim(), input.taskKey.trim()) as TaskLeaseRow | undefined;
      if (!existing) {
        throw new Error(`Task lease not found: ${input.namespace}/${input.taskKey}`);
      }
      if (existing.status !== "claimed") {
        throw new Error(`Cannot renew lease in status "${existing.status}".`);
      }
      if (existing.holder_agent_id !== input.holderAgentId) {
        throw new Error("Lease renewal rejected: held by another agent.");
      }
      if (existing.fencing_token !== input.fencingToken) {
        throw new Error(
          `Lease renewal rejected: stale fencing token ${input.fencingToken} (current ${existing.fencing_token}).`,
        );
      }
      if (existing.expires_at && existing.expires_at <= now) {
        throw new Error("Lease renewal rejected: lease has already expired.");
      }

      this.db
        .prepare(
          "UPDATE task_leases SET heartbeat_at = ?, expires_at = ?, ttl_ms = ?, updated_at = ? WHERE id = ?",
        )
        .run(now, nextExpires, ttlMs, now, existing.id);
      const row = this.db
        .prepare("SELECT * FROM task_leases WHERE id = ?")
        .get(existing.id) as unknown as TaskLeaseRow;
      return mapTaskLeaseRow(row);
    });
  }

  completeOrReleaseLease(input: {
    namespace: string;
    taskKey: string;
    holderAgentId: string;
    fencingToken: number;
    outcome: "completed" | "failed" | "released";
    resultSummary?: string;
  }): TaskLease {
    const now = nowIso();
    return this.withTransaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM task_leases WHERE namespace = ? AND task_key = ?")
        .get(input.namespace.trim(), input.taskKey.trim()) as TaskLeaseRow | undefined;
      if (!existing) {
        throw new Error(`Task lease not found: ${input.namespace}/${input.taskKey}`);
      }
      if (existing.status !== "claimed") {
        throw new Error(`Task lease is already in terminal status "${existing.status}".`);
      }
      if (existing.holder_agent_id !== input.holderAgentId) {
        throw new Error("Lease release rejected: held by another agent.");
      }
      if (existing.fencing_token !== input.fencingToken) {
        throw new Error(
          `Lease release rejected: stale fencing token ${input.fencingToken} (current ${existing.fencing_token}).`,
        );
      }

      this.db
        .prepare(
          `UPDATE task_leases
           SET status = ?,
               result_summary = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(input.outcome, input.resultSummary?.trim() || null, now, existing.id);
      const row = this.db
        .prepare("SELECT * FROM task_leases WHERE id = ?")
        .get(existing.id) as unknown as TaskLeaseRow;
      return mapTaskLeaseRow(row);
    });
  }

  forceReleaseLease(leaseId: string): TaskLease | null {
    const now = nowIso();
    return this.withTransaction(() => {
      const existing = this.db.prepare("SELECT * FROM task_leases WHERE id = ?").get(leaseId) as
        | TaskLeaseRow
        | undefined;
      if (!existing) return null;
      this.db
        .prepare(
          `UPDATE task_leases
           SET status = 'released',
               holder_agent_id = NULL,
               holder_run_id = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(now, leaseId);
      const row = this.db
        .prepare("SELECT * FROM task_leases WHERE id = ?")
        .get(leaseId) as unknown as TaskLeaseRow;
      return mapTaskLeaseRow(row);
    });
  }

  releaseLeasesForAgent(agentId: string): void {
    this.db
      .prepare(
        `UPDATE task_leases
         SET status = 'released', holder_agent_id = NULL, holder_run_id = NULL, updated_at = ?
         WHERE holder_agent_id = ? AND status = 'claimed'`,
      )
      .run(nowIso(), agentId);
  }

  releaseAllClaimedOnBoot(): void {
    this.db
      .prepare(
        `UPDATE task_leases
         SET status = 'released', holder_run_id = NULL, updated_at = ?
         WHERE status = 'claimed'`,
      )
      .run(nowIso());
  }

  expireOverdueLeases(referenceIso = nowIso()): TaskLease[] {
    return this.withTransaction(() => {
      const overdue = this.db
        .prepare(
          `SELECT * FROM task_leases
           WHERE status = 'claimed' AND expires_at IS NOT NULL AND expires_at <= ?`,
        )
        .all(referenceIso) as unknown as TaskLeaseRow[];
      if (overdue.length === 0) return [];
      const stmt = this.db.prepare(
        `UPDATE task_leases
         SET status = 'expired', holder_run_id = NULL, updated_at = ?
         WHERE id = ?`,
      );
      const expired: TaskLease[] = [];
      for (const row of overdue) {
        stmt.run(referenceIso, row.id);
        const updated = this.db.prepare("SELECT * FROM task_leases WHERE id = ?").get(row.id) as
          | TaskLeaseRow
          | undefined;
        if (updated) expired.push(mapTaskLeaseRow(updated));
      }
      return expired;
    });
  }

  pruneOldLeases(cutoffIso: string): number {
    const res = this.db
      .prepare(
        `DELETE FROM task_leases
         WHERE status IN ('completed', 'failed', 'released') AND updated_at < ?`,
      )
      .run(cutoffIso);
    return Number(res.changes ?? 0);
  }
}
