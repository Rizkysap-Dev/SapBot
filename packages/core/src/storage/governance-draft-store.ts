import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type Agent,
  type AgentGovernanceDraft,
  type AgentGovernanceDraftSource,
  AgentGovernanceDraftSourceSchema,
  type AgentGovernanceDraftStatus,
  AgentGovernanceDraftStatusSchema,
} from "@sapbot/contracts";

export const GOVERNANCE_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

interface GovernanceDraftRow {
  id: string;
  agent_id: string;
  agent_name: string;
  proposed_by_agent_id: string | null;
  proposed_by_agent_name: string;
  source_tool: string;
  proposed_mandate_policy: string;
  proposed_system_prompt_locked: number;
  proposed_system_prompt: string;
  profile_fingerprint: string;
  status: string;
  status_reason: string | null;
  created_at: string;
  expires_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

function normalizeDraftStatus(raw: string): AgentGovernanceDraftStatus {
  const parsed = AgentGovernanceDraftStatusSchema.safeParse(raw);
  return parsed.success ? parsed.data : "invalidated";
}

function normalizeDraftSource(raw: string): AgentGovernanceDraftSource {
  const parsed = AgentGovernanceDraftSourceSchema.safeParse(raw);
  return parsed.success ? parsed.data : "create_agent";
}

function mapGovernanceDraftRow(row: GovernanceDraftRow): AgentGovernanceDraft {
  return {
    id: row.id,
    agentId: row.agent_id,
    agentName: row.agent_name,
    proposedByAgentId: row.proposed_by_agent_id,
    proposedByAgentName: row.proposed_by_agent_name,
    sourceTool: normalizeDraftSource(row.source_tool),
    proposedMandatePolicy: row.proposed_mandate_policy,
    proposedSystemPromptLocked: Boolean(row.proposed_system_prompt_locked),
    proposedSystemPrompt: row.proposed_system_prompt,
    profileFingerprint: row.profile_fingerprint,
    status: normalizeDraftStatus(row.status),
    statusReason: row.status_reason,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
  };
}

/**
 * Computes a deterministic SHA-256 fingerprint of the target agent profile & active lock state.
 * Any mutation to identity, provider/model, permissionMode, instructions, or active lock invalidates
 * pending governance drafts so the Owner never approves stale assumptions.
 */
export function computeAgentGovernanceProfileFingerprint(
  agent: Pick<
    Agent,
    | "name"
    | "role"
    | "providerId"
    | "model"
    | "permissionMode"
    | "systemPrompt"
    | "mandatePolicy"
    | "systemPromptLocked"
  >,
): string {
  const canonical = JSON.stringify({
    name: agent.name,
    role: agent.role,
    providerId: agent.providerId,
    model: agent.model,
    permissionMode: agent.permissionMode,
    systemPrompt: agent.systemPrompt,
    mandatePolicy: agent.mandatePolicy ?? "",
    systemPromptLocked: Boolean(agent.systemPromptLocked),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export interface SweepTransition {
  draft: AgentGovernanceDraft;
  kind: "expired" | "invalidated";
}

/**
 * Modular SQLite store for fail-closed agent governance proposal drafts
 * (mandatePolicy & systemPromptLocked) awaiting interactive Owner PIN approval.
 */
export class GovernanceDraftStore {
  readonly #db: DatabaseSync;
  readonly #withTx: <T>(fn: () => T) => T;

  constructor(db: DatabaseSync, withTx: <T>(fn: () => T) => T) {
    this.#db = db;
    this.#withTx = withTx;
  }

  create(input: {
    id?: string;
    agentId: string;
    agentName: string;
    proposedByAgentId?: string | null;
    proposedByAgentName: string;
    sourceTool: AgentGovernanceDraftSource;
    proposedMandatePolicy: string;
    proposedSystemPromptLocked: boolean;
    proposedSystemPrompt: string;
    profileFingerprint: string;
    createdAt?: string;
    expiresAt?: string;
  }): AgentGovernanceDraft {
    const createdMs = input.createdAt ? Date.parse(input.createdAt) : Date.now();
    const validCreatedMs = Number.isFinite(createdMs) ? createdMs : Date.now();
    const createdAt = new Date(validCreatedMs).toISOString();
    const expiresAt =
      input.expiresAt?.trim() || new Date(validCreatedMs + GOVERNANCE_DRAFT_TTL_MS).toISOString();
    const draft: AgentGovernanceDraft = {
      id: input.id?.trim() || randomUUID(),
      agentId: input.agentId,
      agentName: input.agentName,
      proposedByAgentId: input.proposedByAgentId ?? null,
      proposedByAgentName: input.proposedByAgentName,
      sourceTool: input.sourceTool,
      proposedMandatePolicy: input.proposedMandatePolicy,
      proposedSystemPromptLocked: input.proposedSystemPromptLocked,
      proposedSystemPrompt: input.proposedSystemPrompt,
      profileFingerprint: input.profileFingerprint,
      status: "pending",
      statusReason: null,
      createdAt,
      expiresAt,
      resolvedAt: null,
      resolvedBy: null,
    };

    this.#db
      .prepare(
        `INSERT INTO agent_governance_drafts (
          id, agent_id, agent_name, proposed_by_agent_id, proposed_by_agent_name,
          source_tool, proposed_mandate_policy, proposed_system_prompt_locked,
          proposed_system_prompt, profile_fingerprint, status, status_reason,
          created_at, expires_at, resolved_at, resolved_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        draft.id,
        draft.agentId,
        draft.agentName,
        draft.proposedByAgentId,
        draft.proposedByAgentName,
        draft.sourceTool,
        draft.proposedMandatePolicy,
        draft.proposedSystemPromptLocked ? 1 : 0,
        draft.proposedSystemPrompt,
        draft.profileFingerprint,
        draft.status,
        draft.statusReason,
        draft.createdAt,
        draft.expiresAt,
        draft.resolvedAt,
        draft.resolvedBy,
      );

    return draft;
  }

  get(draftId: string): AgentGovernanceDraft | null {
    const row = this.#db.prepare("SELECT * FROM agent_governance_drafts WHERE id = ?").get(draftId) as
      | GovernanceDraftRow
      | undefined;
    return row ? mapGovernanceDraftRow(row) : null;
  }

  /**
   * Transitions any stale pending drafts that have either exceeded the 24-hour TTL
   * or whose target agent profile changed since proposal creation.
   */
  sweepPending(getAgent: (agentId: string) => Agent | null, nowMs = Date.now()): SweepTransition[] {
    const pendingRows = this.#db
      .prepare("SELECT * FROM agent_governance_drafts WHERE status = 'pending' ORDER BY created_at DESC")
      .all() as unknown as GovernanceDraftRow[];
    if (pendingRows.length === 0) return [];

    const nowIso = new Date(nowMs).toISOString();
    const transitions: SweepTransition[] = [];

    this.#withTx(() => {
      const updateStmt = this.#db.prepare(
        `UPDATE agent_governance_drafts
         SET status = ?, status_reason = ?, resolved_at = ?, resolved_by = ?
         WHERE id = ? AND status = 'pending'`,
      );
      for (const row of pendingRows) {
        const draft = mapGovernanceDraftRow(row);
        const expiresMs = Date.parse(draft.expiresAt);
        if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
          const reason = "Draft expired after 24 hours without Owner approval.";
          const res = updateStmt.run("expired", reason, nowIso, "system", draft.id);
          if (Number(res.changes ?? 0) > 0) {
            transitions.push({
              kind: "expired",
              draft: {
                ...draft,
                status: "expired",
                statusReason: reason,
                resolvedAt: nowIso,
                resolvedBy: "system",
              },
            });
          }
          continue;
        }

        const currentAgent = getAgent(draft.agentId);
        const currentFp = currentAgent ? computeAgentGovernanceProfileFingerprint(currentAgent) : null;
        if (!currentAgent || currentFp !== draft.profileFingerprint) {
          const reason = currentAgent
            ? "Agent profile changed after draft proposal; Owner review invalidated (re-propose required)."
            : "Target agent no longer exists.";
          const res = updateStmt.run("invalidated", reason, nowIso, "system", draft.id);
          if (Number(res.changes ?? 0) > 0) {
            transitions.push({
              kind: "invalidated",
              draft: {
                ...draft,
                status: "invalidated",
                statusReason: reason,
                resolvedAt: nowIso,
                resolvedBy: "system",
              },
            });
          }
        }
      }
    });

    return transitions;
  }

  list(options?: { agentId?: string; limit?: number }): AgentGovernanceDraft[] {
    const limit = Math.min(200, Math.max(1, Math.floor(options?.limit ?? 100)));
    const rows = options?.agentId
      ? (this.#db
          .prepare(
            "SELECT * FROM agent_governance_drafts WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?",
          )
          .all(options.agentId, limit) as unknown as GovernanceDraftRow[])
      : (this.#db
          .prepare("SELECT * FROM agent_governance_drafts ORDER BY created_at DESC LIMIT ?")
          .all(limit) as unknown as GovernanceDraftRow[]);
    return rows.map(mapGovernanceDraftRow);
  }

  /** Atomically transitions a single-use `pending` draft to `approved` or `rejected`. */
  consumePending(
    draftId: string,
    decision: "approved" | "rejected",
    resolvedBy: string,
    reason?: string | null,
    nowMs = Date.now(),
  ): AgentGovernanceDraft | null {
    const nowIso = new Date(nowMs).toISOString();
    const resolvedReason = reason?.trim() ? reason.trim() : null;
    return this.#withTx(() => {
      const res = this.#db
        .prepare(
          `UPDATE agent_governance_drafts
           SET status = ?, status_reason = ?, resolved_at = ?, resolved_by = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(decision, resolvedReason, nowIso, resolvedBy, draftId);
      if (Number(res.changes ?? 0) !== 1) {
        return null;
      }
      return this.get(draftId);
    });
  }
}
