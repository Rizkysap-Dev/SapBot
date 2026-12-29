import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  CreateExternalAgentInput,
  ExternalAgent,
  ExternalAgentProtocol,
  LaunchSwarmInput,
  SwarmBoardMessage,
  SwarmSession,
  SwarmSessionDetail,
  SwarmStatus,
  SwarmWorkerRecord,
  SwarmWorkerStatus,
} from "@sapbot/contracts";
import { nowIso, parseJsonArray } from "./row-mappers.js";
import type { VaultStore } from "./vault-store.js";

interface SwarmSessionRow {
  id: string;
  title: string;
  goal: string;
  coordinator_agent_id: string;
  status: string;
  summary: string;
  created_at: string;
  completed_at: string | null;
}

interface SwarmWorkerRow {
  id: string;
  swarm_id: string;
  name: string;
  agent_id: string;
  task_brief: string;
  workspace_mode: string;
  worktree_branch: string | null;
  worktree_path: string | null;
  status: string;
  output: string;
  error: string | null;
  started_at: string | null;
  completed_at: string | null;
}

interface SwarmBoardRow {
  seq: number;
  swarm_id: string;
  author: string;
  content: string;
  created_at: string;
}

interface ExternalAgentRow {
  id: string;
  name: string;
  role: string;
  protocol: string;
  endpoint_url: string;
  auth_token_enc: string | null;
  headers_json: string;
  capabilities_json: string;
  enabled: number;
  status: string;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

function mapSwarmSession(row: SwarmSessionRow): SwarmSession {
  const status: SwarmStatus =
    row.status === "completed" || row.status === "cancelled" || row.status === "failed"
      ? row.status
      : "running";
  return {
    id: row.id,
    title: row.title,
    goal: row.goal,
    coordinatorAgentId: row.coordinator_agent_id,
    status,
    summary: row.summary ?? "",
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
  };
}

function mapSwarmWorker(row: SwarmWorkerRow): SwarmWorkerRecord {
  const status: SwarmWorkerStatus =
    row.status === "running" ||
    row.status === "completed" ||
    row.status === "failed" ||
    row.status === "cancelled"
      ? row.status
      : "queued";
  return {
    id: row.id,
    swarmId: row.swarm_id,
    name: row.name,
    agentId: row.agent_id,
    taskBrief: row.task_brief,
    workspaceMode: row.workspace_mode === "worktree" ? "worktree" : "inherit",
    worktreeBranch: row.worktree_branch ?? null,
    worktreePath: row.worktree_path ?? null,
    status,
    output: row.output ?? "",
    error: row.error ?? null,
    startedAt: row.started_at ?? null,
    completedAt: row.completed_at ?? null,
  };
}

function mapSwarmBoardRow(row: SwarmBoardRow): SwarmBoardMessage {
  return {
    seq: Number(row.seq),
    swarmId: row.swarm_id,
    author: row.author,
    content: row.content,
    createdAt: row.created_at,
  };
}

function parseHeaders(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function mapExternalAgent(row: ExternalAgentRow): ExternalAgent {
  const protocol: ExternalAgentProtocol = row.protocol === "http-json" ? "http-json" : "ag-ui";
  const status = row.status === "running" || row.status === "error" ? row.status : "idle";
  return {
    id: row.id,
    name: row.name,
    role: row.role ?? "External Agent",
    protocol,
    endpointUrl: row.endpoint_url,
    hasAuthToken: Boolean(row.auth_token_enc && row.auth_token_enc.trim().length > 0),
    headers: parseHeaders(row.headers_json),
    capabilities: parseJsonArray<string>(row.capabilities_json),
    enabled: row.enabled === 1,
    status,
    lastError: row.last_error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SwarmAndByoaStore {
  readonly #db: DatabaseSync;
  readonly #withTransaction: <T>(fn: () => T) => T;
  readonly #vault: VaultStore;

  constructor(db: DatabaseSync, withTransaction: <T>(fn: () => T) => T, vault: VaultStore) {
    this.#db = db;
    this.#withTransaction = withTransaction;
    this.#vault = vault;
  }

  // ---- Swarm Sessions, Workers & Coordination Board ----

  createSwarmSession(input: LaunchSwarmInput): SwarmSessionDetail {
    const swarmId = randomUUID();
    const now = nowIso();
    this.#withTransaction(() => {
      this.#db
        .prepare(
          `INSERT INTO swarm_sessions (
             id, title, goal, coordinator_agent_id, status, summary, created_at, completed_at
           ) VALUES (?, ?, ?, ?, 'running', '', ?, NULL)`,
        )
        .run(swarmId, input.title, input.goal, input.coordinatorAgentId, now);

      const insertWorker = this.#db.prepare(
        `INSERT INTO swarm_workers (
           id, swarm_id, name, agent_id, task_brief, workspace_mode,
           worktree_branch, worktree_path, status, output, error, started_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 'queued', '', NULL, NULL, NULL)`,
      );
      for (const w of input.workers) {
        insertWorker.run(randomUUID(), swarmId, w.name, w.agentId, w.taskBrief, w.workspaceMode ?? "inherit");
      }

      this.#db
        .prepare(
          `INSERT INTO swarm_board_messages (swarm_id, author, content, created_at)
           VALUES (?, 'coordinator', ?, ?)`,
        )
        .run(swarmId, `Swarm launched: ${input.title}\nGoal: ${input.goal}`, now);
    });

    const detail = this.getSwarmDetail(swarmId);
    if (!detail) throw new Error("Failed to create swarm session.");
    return detail;
  }

  listSwarmSessions(limit = 30): SwarmSession[] {
    const rows = this.#db
      .prepare("SELECT * FROM swarm_sessions ORDER BY created_at DESC LIMIT ?")
      .all(Math.max(1, Math.min(100, limit))) as unknown as SwarmSessionRow[];
    return rows.map(mapSwarmSession);
  }

  countSwarmSessions(): number {
    const row = this.#db.prepare("SELECT COUNT(*) AS cnt FROM swarm_sessions").get() as
      | { cnt?: number }
      | undefined;
    return Math.max(0, Number(row?.cnt ?? 0));
  }

  getSwarmDetail(swarmId: string): SwarmSessionDetail | null {
    const row = this.#db.prepare("SELECT * FROM swarm_sessions WHERE id = ?").get(swarmId) as unknown as
      | SwarmSessionRow
      | undefined;
    if (!row) return null;
    const workerRows = this.#db
      .prepare("SELECT * FROM swarm_workers WHERE swarm_id = ? ORDER BY rowid ASC")
      .all(swarmId) as unknown as SwarmWorkerRow[];
    const boardRows = this.#db
      .prepare("SELECT * FROM swarm_board_messages WHERE swarm_id = ? ORDER BY seq ASC")
      .all(swarmId) as unknown as SwarmBoardRow[];
    return {
      ...mapSwarmSession(row),
      workers: workerRows.map(mapSwarmWorker),
      board: boardRows.map(mapSwarmBoardRow),
    };
  }

  updateSwarmSession(swarmId: string, patch: { status?: SwarmStatus; summary?: string }): void {
    const completedAt =
      patch.status === "completed" || patch.status === "cancelled" || patch.status === "failed"
        ? nowIso()
        : null;
    this.#db
      .prepare(
        `UPDATE swarm_sessions
         SET status = COALESCE(?, status),
             summary = COALESCE(?, summary),
             completed_at = COALESCE(?, completed_at)
         WHERE id = ? AND status = 'running'`,
      )
      .run(patch.status ?? null, patch.summary ?? null, completedAt, swarmId);
  }

  reopenSwarmSessionForRetry(swarmId: string): boolean {
    let reopened = false;
    this.#withTransaction(() => {
      const res = this.#db
        .prepare(
          `UPDATE swarm_sessions
           SET status = 'running',
               completed_at = NULL
           WHERE id = ? AND status IN ('completed', 'failed')`,
        )
        .run(swarmId);
      if (Number(res.changes ?? 0) === 0) return;
      const workerRes = this.#db
        .prepare(
          `UPDATE swarm_workers
           SET status = 'queued',
               output = '',
               error = NULL,
               started_at = NULL,
               completed_at = NULL
           WHERE swarm_id = ? AND status = 'failed'`,
        )
        .run(swarmId);
      reopened = Number(workerRes.changes ?? 0) > 0;
    });
    return reopened;
  }

  updateSwarmWorker(
    workerId: string,
    patch: {
      status?: SwarmWorkerStatus;
      worktreeBranch?: string | null;
      worktreePath?: string | null;
      output?: string;
      error?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
    },
  ): void {
    const hasWorktreeBranch = "worktreeBranch" in patch;
    const hasWorktreePath = "worktreePath" in patch;
    this.#db
      .prepare(
        `UPDATE swarm_workers
         SET status = COALESCE(?, status),
             worktree_branch = CASE WHEN ? = 1 THEN ? ELSE worktree_branch END,
             worktree_path = CASE WHEN ? = 1 THEN ? ELSE worktree_path END,
             output = COALESCE(?, output),
             error = COALESCE(?, error),
             started_at = COALESCE(?, started_at),
             completed_at = COALESCE(?, completed_at)
         WHERE id = ? AND (status IN ('queued', 'running') OR ? IS NULL)`,
      )
      .run(
        patch.status ?? null,
        hasWorktreeBranch ? 1 : 0,
        patch.worktreeBranch ?? null,
        hasWorktreePath ? 1 : 0,
        patch.worktreePath ?? null,
        patch.output ?? null,
        patch.error ?? null,
        patch.startedAt ?? null,
        patch.completedAt ?? null,
        workerId,
        patch.status ?? null,
      );
  }

  postBoardMessage(swarmId: string, author: string, content: string): SwarmBoardMessage {
    const now = nowIso();
    const res = this.#db
      .prepare(
        `INSERT INTO swarm_board_messages (swarm_id, author, content, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(swarmId, author.slice(0, 80), content.slice(0, 8000), now);
    const seq = Number(res.lastInsertRowid);
    const row = this.#db
      .prepare("SELECT * FROM swarm_board_messages WHERE seq = ?")
      .get(seq) as unknown as SwarmBoardRow;
    return mapSwarmBoardRow(row);
  }

  readBoardMessages(swarmId: string, sinceSeq = 0, limit = 50): SwarmBoardMessage[] {
    const rows = this.#db
      .prepare("SELECT * FROM swarm_board_messages WHERE swarm_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?")
      .all(
        swarmId,
        Math.max(0, Math.floor(sinceSeq)),
        Math.max(1, Math.min(200, limit)),
      ) as unknown as SwarmBoardRow[];
    return rows.map(mapSwarmBoardRow);
  }

  // ---- External BYOA / AG-UI Agents ----

  listExternalAgents(): ExternalAgent[] {
    const rows = this.#db
      .prepare("SELECT * FROM external_agents ORDER BY created_at DESC")
      .all() as unknown as ExternalAgentRow[];
    return rows.map(mapExternalAgent);
  }

  getExternalAgentWithToken(id: string): { agent: ExternalAgent; authToken: string | null } | null {
    const row = this.#db.prepare("SELECT * FROM external_agents WHERE id = ?").get(id) as unknown as
      | ExternalAgentRow
      | undefined;
    if (!row) return null;
    return {
      agent: mapExternalAgent(row),
      authToken: this.#vault.decryptColumnSecret(row.auth_token_enc),
    };
  }

  createExternalAgent(input: CreateExternalAgentInput): ExternalAgent {
    const id = randomUUID();
    const now = nowIso();
    const encToken = input.authToken?.trim() ? this.#vault.encryptColumnSecret(input.authToken.trim()) : null;
    this.#db
      .prepare(
        `INSERT INTO external_agents (
           id, name, role, protocol, endpoint_url, auth_token_enc,
           headers_json, capabilities_json, enabled, status, last_error, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', NULL, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.role ?? "External Agent",
        input.protocol ?? "ag-ui",
        input.endpointUrl,
        encToken,
        JSON.stringify(input.headers ?? {}),
        JSON.stringify(input.capabilities ?? []),
        input.enabled !== false ? 1 : 0,
        now,
        now,
      );
    const row = this.#db
      .prepare("SELECT * FROM external_agents WHERE id = ?")
      .get(id) as unknown as ExternalAgentRow;
    return mapExternalAgent(row);
  }

  updateExternalAgentStatus(
    id: string,
    status: "idle" | "running" | "error",
    lastError: string | null,
  ): void {
    this.#db
      .prepare("UPDATE external_agents SET status = ?, last_error = ?, updated_at = ? WHERE id = ?")
      .run(status, lastError, nowIso(), id);
  }

  deleteExternalAgent(id: string): boolean {
    return Number(this.#db.prepare("DELETE FROM external_agents WHERE id = ?").run(id).changes ?? 0) > 0;
  }
}
