import type { DatabaseSync } from "node:sqlite";
import type { A2ATaskRecord, A2ATaskState } from "../services/a2a-protocol.js";

const VALID_STATES = new Set<A2ATaskState>(["submitted", "working", "completed", "failed", "canceled"]);

interface A2ATaskRow {
  id: string;
  session_id: string | null;
  agent_id: string | null;
  state: string;
  status_message: string | null;
  status_timestamp: string;
  history_json: string;
  artifacts_json: string;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapRow(row: A2ATaskRow): A2ATaskRecord {
  const state: A2ATaskState = VALID_STATES.has(row.state as A2ATaskState)
    ? (row.state as A2ATaskState)
    : "submitted";
  return {
    id: row.id,
    sessionId: row.session_id,
    agentId: row.agent_id,
    status: {
      state,
      ...(row.status_message ? { message: row.status_message } : {}),
      timestamp: row.status_timestamp,
    },
    history: safeJsonParse(row.history_json, []),
    artifacts: safeJsonParse(row.artifacts_json, []),
    metadata: safeJsonParse(row.metadata_json, {}),
  };
}

/**
 * Durable SQLite store for A2A JSON-RPC 2.0 delegated tasks (`a2a_tasks`, schema v41).
 */
export class A2ATaskStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  upsertTask(task: A2ATaskRecord, maxTasks = 200): void {
    const now = task.status.timestamp || new Date().toISOString();
    this.#db
      .prepare(
        `INSERT INTO a2a_tasks (
           id, session_id, agent_id, state, status_message, status_timestamp,
           history_json, artifacts_json, metadata_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           session_id = excluded.session_id,
           agent_id = excluded.agent_id,
           state = excluded.state,
           status_message = excluded.status_message,
           status_timestamp = excluded.status_timestamp,
           history_json = excluded.history_json,
           artifacts_json = excluded.artifacts_json,
           metadata_json = excluded.metadata_json,
           updated_at = excluded.updated_at
         WHERE a2a_tasks.state IN ('submitted','working')`,
      )
      .run(
        task.id,
        task.sessionId,
        task.agentId,
        task.status.state,
        task.status.message ?? null,
        task.status.timestamp,
        JSON.stringify(task.history ?? []),
        JSON.stringify(task.artifacts ?? []),
        JSON.stringify(task.metadata ?? {}),
        now,
        now,
      );

    if (maxTasks > 0) {
      this.#db
        .prepare(
          `DELETE FROM a2a_tasks
           WHERE state IN ('completed','failed','canceled') AND id NOT IN (
             SELECT id FROM a2a_tasks ORDER BY updated_at DESC, rowid DESC LIMIT ?
           )`,
        )
        .run(maxTasks);
    }
  }

  getTask(id: string): A2ATaskRecord | null {
    const row = this.#db.prepare("SELECT * FROM a2a_tasks WHERE id = ?").get(id) as unknown as
      | A2ATaskRow
      | undefined;
    return row ? mapRow(row) : null;
  }

  listTasks(limit = 50): A2ATaskRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = this.#db
      .prepare("SELECT * FROM a2a_tasks ORDER BY updated_at DESC, rowid DESC LIMIT ?")
      .all(safeLimit) as unknown as A2ATaskRow[];
    return rows.map(mapRow);
  }
}
