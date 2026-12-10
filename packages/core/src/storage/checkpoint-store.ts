import type { DatabaseSync } from "node:sqlite";
import type { CheckpointChangedFile, TurnCheckpoint } from "@sapbot/contracts";
import { nowIso, parseJsonArray, type WithTransaction } from "./row-mappers.js";

interface TurnCheckpointRow {
  id: string;
  workspace_path: string;
  thread_id: string;
  message_id: string;
  agent_id: string;
  pre_tree_hash: string;
  post_tree_hash: string;
  files_changed_json: string;
  restored_at: string | null;
  restored_safety_checkpoint_id: string | null;
  created_at: string;
}

function mapTurnCheckpointRow(row: TurnCheckpointRow): TurnCheckpoint {
  return {
    id: row.id,
    workspacePath: row.workspace_path,
    threadId: row.thread_id,
    messageId: row.message_id,
    agentId: row.agent_id,
    preTreeHash: row.pre_tree_hash,
    postTreeHash: row.post_tree_hash,
    filesChanged: parseJsonArray<CheckpointChangedFile>(row.files_changed_json, []),
    restoredAt: row.restored_at ?? null,
    restoredSafetyCheckpointId: row.restored_safety_checkpoint_id ?? null,
    createdAt: row.created_at,
  };
}

/**
 * Persists per-turn shadow workspace checkpoints and restore states so users can
 * revert file edits made during any agent turn.
 */
export class CheckpointStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly withTransaction: WithTransaction,
  ) {}

  insertCheckpoint(input: Omit<TurnCheckpoint, "createdAt"> & { createdAt?: string }): TurnCheckpoint {
    const createdAt = input.createdAt ?? nowIso();
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO turn_checkpoints (
            id, workspace_path, thread_id, message_id, agent_id,
            pre_tree_hash, post_tree_hash, files_changed_json,
            restored_at, restored_safety_checkpoint_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.id,
          input.workspacePath,
          input.threadId,
          input.messageId,
          input.agentId,
          input.preTreeHash,
          input.postTreeHash,
          JSON.stringify(input.filesChanged),
          input.restoredAt ?? null,
          input.restoredSafetyCheckpointId ?? null,
          createdAt,
        );
    });
    const saved = this.getCheckpoint(input.id);
    if (!saved) {
      throw new Error(`Failed to persist checkpoint ${input.id}`);
    }
    return saved;
  }

  getCheckpoint(checkpointId: string): TurnCheckpoint | null {
    const row = this.db.prepare("SELECT * FROM turn_checkpoints WHERE id = ?").get(checkpointId) as
      | TurnCheckpointRow
      | undefined;
    return row ? mapTurnCheckpointRow(row) : null;
  }

  listThreadCheckpoints(threadId: string, limit = 100): TurnCheckpoint[] {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM turn_checkpoints
         WHERE thread_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(threadId, safeLimit) as unknown as TurnCheckpointRow[];
    return rows.map(mapTurnCheckpointRow);
  }

  listWorkspaceCheckpoints(workspacePath: string, limit = 200): TurnCheckpoint[] {
    const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM turn_checkpoints
         WHERE workspace_path = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(workspacePath, safeLimit) as unknown as TurnCheckpointRow[];
    return rows.map(mapTurnCheckpointRow);
  }

  markRestored(
    checkpointId: string,
    safetyCheckpointId: string | null,
    restoredAt = nowIso(),
  ): TurnCheckpoint | null {
    this.withTransaction(() => {
      this.db
        .prepare(
          `UPDATE turn_checkpoints
           SET restored_at = ?, restored_safety_checkpoint_id = ?
           WHERE id = ?`,
        )
        .run(restoredAt, safetyCheckpointId, checkpointId);
    });
    return this.getCheckpoint(checkpointId);
  }

  deleteCheckpointsByIds(ids: readonly string[]): number {
    if (ids.length === 0) return 0;
    let deleted = 0;
    this.withTransaction(() => {
      const stmt = this.db.prepare("DELETE FROM turn_checkpoints WHERE id = ?");
      for (const id of ids) {
        const res = stmt.run(id);
        deleted += Number(res.changes ?? 0);
      }
    });
    return deleted;
  }
}
