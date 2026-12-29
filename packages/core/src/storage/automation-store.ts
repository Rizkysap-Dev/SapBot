import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AgentWait,
  CreateAgentWaitInput,
  CreateMessagingBridgeInput,
  CreateRoutineFlowLinkInput,
  CreateRoutineInput,
  CreateWebhookInput,
  CreateWorkflowInput,
  MessagingBridge,
  MessagingInboundMode,
  RoutineFlowLink,
  RoutineItem,
  Thread,
  UpdateRoutineInput,
  UpdateWorkflowInput,
  WebhookRoute,
  Workflow,
  WorkflowRun,
  WorkflowStepResult,
} from "@sapbot/contracts";
import { computeNextRunIso, isValidCronExpression } from "../runtime/cron.js";
import { validateWorkflowDag } from "../services/workflow-runner.js";
import {
  type AgentWaitRow,
  type MessagingBridgeRow,
  mapAgentWaitRow,
  mapMessagingBridgeRow,
  mapRoutineFlowLinkRow,
  mapRoutineRow,
  mapWebhookRow,
  mapWorkflowRow,
  mapWorkflowRunRow,
  nowIso,
  type RoutineFlowLinkRow,
  type RoutineRow,
  type WebhookRow,
  type WithTransaction,
  type WorkflowRow,
  type WorkflowRunRow,
} from "./row-mappers.js";
import type { VaultStore } from "./vault-store.js";

export interface AutomationStoreDeps {
  vault: VaultStore;
  getTimezone: () => string;
  hasAgent: (agentId: string) => boolean;
  getThread: (threadId: string) => Thread | null;
  createThread: (agentId: string, title: string) => Thread;
}

export interface OutboundDeliveryRecord {
  id: string;
  targetType: "channel" | "bridge" | "webhook";
  targetId: string;
  payload: Record<string, unknown>;
  status: "pending" | "delivered" | "failed" | "uncertain";
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextRetryAt: string;
  createdAt: string;
  updatedAt: string;
}

export type OutboundDeliverySummary = Omit<OutboundDeliveryRecord, "payload">;

/**
 * Modular SQLite store for routines, routine flow links, agent waits, webhooks,
 * multi-step workflows/runs, messaging bridges, persistent bridge chat threads,
 * and the crash-resilient outbound delivery queue.
 */
export class AutomationStore {
  readonly #db: DatabaseSync;
  readonly #withTransaction: WithTransaction;
  readonly #deps: AutomationStoreDeps;

  constructor(db: DatabaseSync, withTransaction: WithTransaction, deps: AutomationStoreDeps) {
    this.#db = db;
    this.#withTransaction = withTransaction;
    this.#deps = deps;
  }

  // ---- Routines (with Cron) ----

  listRoutines(agentId: string): RoutineItem[] {
    const rows = this.#db
      .prepare("SELECT * FROM routines WHERE agent_id = ? ORDER BY created_at ASC")
      .all(agentId) as unknown as RoutineRow[];
    return rows.map(mapRoutineRow);
  }

  getRoutine(routineId: string): RoutineItem | null {
    const row = this.#db.prepare("SELECT * FROM routines WHERE id = ?").get(routineId) as
      | RoutineRow
      | undefined;
    return row ? mapRoutineRow(row) : null;
  }

  rescheduleEnabledRoutines(): void {
    const tz = this.#deps.getTimezone();
    const rows = this.#db
      .prepare("SELECT * FROM routines WHERE enabled = 1")
      .all() as unknown as RoutineRow[];
    const update = this.#db.prepare("UPDATE routines SET next_run_at = ? WHERE id = ?");
    for (const row of rows) {
      const nextRun = computeNextRunIso(row.cron_expression ?? null, row.interval_minutes, new Date(), tz);
      update.run(nextRun, row.id);
    }
  }

  listDueRoutines(referenceIso: string): RoutineItem[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM routines
         WHERE enabled = 1
           AND next_run_at IS NOT NULL
           AND next_run_at <= ?
           AND (quota_hold_until IS NULL OR quota_hold_until <= ?)`,
      )
      .all(referenceIso, referenceIso) as unknown as RoutineRow[];
    return rows.map(mapRoutineRow);
  }

  createRoutine(input: CreateRoutineInput): RoutineItem {
    const id = randomUUID();
    const now = new Date();
    const cron = input.cronExpression?.trim() || null;
    if (cron && !isValidCronExpression(cron)) throw new Error("Invalid cron schedule");
    const tz = this.#deps.getTimezone();
    const nextRun = input.enabled ? computeNextRunIso(cron, input.intervalMinutes, now, tz) : null;
    const catchUpMissed = input.catchUpMissed === false ? 0 : 1;
    const targetChannelId = input.targetChannelId?.trim() || null;
    this.#db
      .prepare(
        `INSERT INTO routines (
          id, agent_id, target_channel_id, name, prompt, interval_minutes, cron_expression,
          enabled, catch_up_missed, last_run_at, next_run_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        input.agentId,
        targetChannelId,
        input.name,
        input.prompt,
        input.intervalMinutes,
        cron,
        input.enabled ? 1 : 0,
        catchUpMissed,
        nextRun,
        now.toISOString(),
      );

    const row = this.#db.prepare("SELECT * FROM routines WHERE id = ?").get(id) as RoutineRow | undefined;
    if (!row) throw new Error("Failed to create routine.");
    return mapRoutineRow(row);
  }

  toggleRoutine(routineId: string, enabled: boolean): RoutineItem | null {
    const row = this.#db.prepare("SELECT * FROM routines WHERE id = ?").get(routineId) as
      | RoutineRow
      | undefined;
    if (!row) return null;
    const tz = this.#deps.getTimezone();
    const nextRun = enabled
      ? computeNextRunIso(row.cron_expression ?? null, row.interval_minutes, new Date(), tz)
      : null;
    this.#db
      .prepare("UPDATE routines SET enabled = ?, next_run_at = ? WHERE id = ?")
      .run(enabled ? 1 : 0, nextRun, routineId);
    return this.getRoutine(routineId);
  }

  updateRoutine(input: UpdateRoutineInput): RoutineItem {
    return this.#withTransaction(() => {
      const existing = this.getRoutine(input.id);
      if (!existing) {
        throw new Error(`Routine not found: ${input.id}`);
      }
      const nextAgentId = input.agentId ?? existing.agentId;
      if (nextAgentId !== existing.agentId && !this.#deps.hasAgent(nextAgentId)) {
        throw new Error(`Agent not found: ${nextAgentId}`);
      }
      const nextTargetChannelId =
        input.targetChannelId !== undefined
          ? input.targetChannelId?.trim() || null
          : (existing.targetChannelId ?? null);
      const nextName = input.name ?? existing.name;
      const nextPrompt = input.prompt ?? existing.prompt;
      const nextIntervalMinutes = input.intervalMinutes ?? existing.intervalMinutes;
      const nextCron =
        input.cronExpression !== undefined ? input.cronExpression?.trim() || null : existing.cronExpression;
      if (nextCron && !isValidCronExpression(nextCron)) throw new Error("Invalid cron schedule");
      const nextEnabled = input.enabled ?? existing.enabled;
      const nextCatchUp = input.catchUpMissed ?? existing.catchUpMissed;

      const scheduleChanged =
        nextIntervalMinutes !== existing.intervalMinutes || nextCron !== existing.cronExpression;
      const enabledChanged = nextEnabled !== existing.enabled;

      let nextRunAt = existing.nextRunAt;
      if (!nextEnabled) {
        nextRunAt = null;
      } else if (scheduleChanged || enabledChanged || !nextRunAt) {
        const tz = this.#deps.getTimezone();
        nextRunAt = computeNextRunIso(nextCron, nextIntervalMinutes, new Date(), tz);
      }

      this.#db
        .prepare(
          `UPDATE routines
           SET agent_id = ?, target_channel_id = ?, name = ?, prompt = ?, interval_minutes = ?,
               cron_expression = ?, enabled = ?, catch_up_missed = ?, next_run_at = ?
           WHERE id = ?`,
        )
        .run(
          nextAgentId,
          nextTargetChannelId,
          nextName,
          nextPrompt,
          nextIntervalMinutes,
          nextCron,
          nextEnabled ? 1 : 0,
          nextCatchUp ? 1 : 0,
          nextRunAt,
          input.id,
        );

      const updated = this.getRoutine(input.id);
      if (!updated) {
        throw new Error(`Failed to read updated routine: ${input.id}`);
      }
      return updated;
    });
  }

  markRoutineExecuted(
    routineId: string,
    intervalMinutes: number,
    status = "dispatched",
    preview = "",
    options?: { preserveNextRun?: boolean; missedCountDelta?: number },
  ): void {
    const existing = this.getRoutine(routineId);
    const now = new Date();
    const tz = this.#deps.getTimezone();
    const nextRun =
      options?.preserveNextRun && existing
        ? existing.nextRunAt
        : computeNextRunIso(existing?.cronExpression ?? null, intervalMinutes, now, tz);
    const nextMissedCount = Math.max(0, (existing?.missedRunCount ?? 0) + (options?.missedCountDelta ?? 0));
    const clearQuotaHold = status === "completed" || status === "dispatched" || status === "running";
    this.#db
      .prepare(
        `UPDATE routines
         SET last_run_at = ?,
             next_run_at = ?,
             last_status = ?,
             last_output_preview = ?,
             missed_run_count = ?,
             quota_hold_until = CASE WHEN ? = 1 THEN NULL ELSE quota_hold_until END
         WHERE id = ?`,
      )
      .run(
        now.toISOString(),
        nextRun,
        status,
        preview.slice(0, 300),
        nextMissedCount,
        clearQuotaHold ? 1 : 0,
        routineId,
      );
  }

  setRoutineQuotaHold(routineId: string, holdUntilIso: string, preview: string): RoutineItem | null {
    const existing = this.getRoutine(routineId);
    if (!existing) return null;
    const tz = this.#deps.getTimezone();
    const holdDate = new Date(holdUntilIso);
    const nextLegal = computeNextRunIso(
      existing.cronExpression ?? null,
      existing.intervalMinutes,
      Number.isNaN(holdDate.getTime()) ? new Date(Date.now() + 300_000) : holdDate,
      tz,
    );
    const effectiveNextRun = Date.parse(nextLegal) > Date.parse(holdUntilIso) ? nextLegal : holdUntilIso;
    this.#db
      .prepare(
        "UPDATE routines SET quota_hold_until = ?, next_run_at = ?, last_status = ?, last_output_preview = ? WHERE id = ?",
      )
      .run(holdUntilIso, effectiveNextRun, "quota_hold", preview.slice(0, 300), routineId);
    return this.getRoutine(routineId);
  }

  fastForwardMissedRoutine(
    routineId: string,
    missedSlots: number,
    now: Date = new Date(),
  ): RoutineItem | null {
    const existing = this.getRoutine(routineId);
    if (!existing) return null;
    const tz = this.#deps.getTimezone();
    const nextRun = computeNextRunIso(existing.cronExpression ?? null, existing.intervalMinutes, now, tz);
    const totalMissed = Math.max(0, existing.missedRunCount + Math.max(0, missedSlots));
    this.#db
      .prepare(
        "UPDATE routines SET next_run_at = ?, missed_run_count = ?, last_status = ?, last_output_preview = ? WHERE id = ?",
      )
      .run(
        nextRun,
        totalMissed,
        "skipped",
        `Skipped ${missedSlots} missed slot(s) while offline (catchUpMissed=false).`,
        routineId,
      );
    return this.getRoutine(routineId);
  }

  deleteRoutine(routineId: string): boolean {
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM routine_flow_links WHERE routine_id = ?").run(routineId);
      this.#db.prepare("DELETE FROM agent_waits WHERE routine_id = ?").run(routineId);
      return this.#db.prepare("DELETE FROM routines WHERE id = ?").run(routineId).changes > 0;
    });
  }

  // ---- Webhooks & Multi-Step Workflows ----

  #mapWebhook(row: WebhookRow): WebhookRoute {
    return mapWebhookRow({
      ...row,
      secret: this.#deps.vault.decryptColumnSecret(row.secret) ?? "",
    });
  }

  listWebhooks(): WebhookRoute[] {
    const rows = this.#db
      .prepare("SELECT * FROM webhooks ORDER BY created_at DESC")
      .all() as unknown as WebhookRow[];
    return rows.map((row) => this.#mapWebhook(row));
  }

  getWebhookBySlug(slug: string): WebhookRoute | null {
    const row = this.#db.prepare("SELECT * FROM webhooks WHERE LOWER(slug) = LOWER(?) LIMIT 1").get(slug) as
      | WebhookRow
      | undefined;
    return row ? this.#mapWebhook(row) : null;
  }

  createWebhook(input: CreateWebhookInput): WebhookRoute {
    const duplicate = this.#db
      .prepare("SELECT id FROM webhooks WHERE LOWER(slug) = LOWER(?) LIMIT 1")
      .get(input.slug) as { id: string } | undefined;
    if (duplicate) {
      throw new Error(`Webhook slug "${input.slug}" already exists.`);
    }
    const id = randomUUID();
    const secret = input.secret?.trim() || randomBytes(16).toString("hex");
    const encryptedSecret = this.#deps.vault.encryptColumnSecret(secret) ?? secret;
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO webhooks (
          id, name, slug, secret, target_type, target_id, prompt_template,
          enabled, last_triggered_at, trigger_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`,
      )
      .run(
        id,
        input.name,
        input.slug,
        encryptedSecret,
        input.targetType,
        input.targetId,
        input.promptTemplate,
        input.enabled ? 1 : 0,
        now,
      );
    const row = this.#db.prepare("SELECT * FROM webhooks WHERE id = ?").get(id) as WebhookRow | undefined;
    if (!row) throw new Error("Failed to create webhook");
    return this.#mapWebhook(row);
  }

  recordWebhookTrigger(id: string): void {
    this.#db
      .prepare("UPDATE webhooks SET trigger_count = trigger_count + 1, last_triggered_at = ? WHERE id = ?")
      .run(nowIso(), id);
  }

  deleteWebhook(id: string): boolean {
    return this.#withTransaction(() => {
      this.#db
        .prepare("DELETE FROM outbound_deliveries WHERE target_type = 'webhook' AND target_id = ?")
        .run(id);
      return this.#db.prepare("DELETE FROM webhooks WHERE id = ?").run(id).changes > 0;
    });
  }

  listWorkflows(): Workflow[] {
    const rows = this.#db
      .prepare("SELECT * FROM workflows ORDER BY updated_at DESC")
      .all() as unknown as WorkflowRow[];
    return rows.map(mapWorkflowRow);
  }

  getWorkflow(id: string): Workflow | null {
    const row = this.#db.prepare("SELECT * FROM workflows WHERE id = ?").get(id) as WorkflowRow | undefined;
    return row ? mapWorkflowRow(row) : null;
  }

  createWorkflow(input: CreateWorkflowInput): Workflow {
    const slug = input.webhookSlug ?? null;
    if (slug) {
      const dup = this.#db
        .prepare("SELECT id FROM workflows WHERE LOWER(webhook_slug) = LOWER(?) LIMIT 1")
        .get(slug) as { id: string } | undefined;
      if (dup) {
        throw new Error(`Workflow webhookSlug "${slug}" already exists.`);
      }
    }
    const id = randomUUID();
    const now = nowIso();
    const nodes = input.nodes ?? [];
    const edges = input.edges ?? [];
    if (nodes.length > 0 || edges.length > 0) {
      validateTriggerSchedules(nodes);
      const validation = validateWorkflowDag(nodes, edges);
      if (!validation.valid) {
        throw new Error(validation.error);
      }
    }
    this.#db
      .prepare(
        `INSERT INTO workflows (
          id, name, description, steps_json, nodes_json, edges_json, graph_revision, webhook_slug, budget_usd, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.description,
        JSON.stringify(input.steps ?? []),
        JSON.stringify(nodes),
        JSON.stringify(edges),
        slug,
        Math.max(0, Number(input.budgetUsd ?? 0)),
        now,
        now,
      );
    const wf = this.getWorkflow(id);
    if (!wf) throw new Error("Failed to create workflow");
    return wf;
  }

  updateWorkflow(input: UpdateWorkflowInput): Workflow | null {
    return this.#withTransaction(() => {
      const existing = this.getWorkflow(input.id);
      if (!existing) return null;
      const nextSlug = input.webhookSlug !== undefined ? input.webhookSlug : existing.webhookSlug;
      if (nextSlug) {
        const dup = this.#db
          .prepare("SELECT id FROM workflows WHERE LOWER(webhook_slug) = LOWER(?) AND id != ? LIMIT 1")
          .get(nextSlug, input.id) as { id: string } | undefined;
        if (dup) {
          throw new Error(`Workflow webhookSlug "${nextSlug}" already exists.`);
        }
      }
      const nextNodes = input.nodes ?? existing.nodes;
      const nextEdges = input.edges ?? existing.edges;
      if (nextNodes.length > 0 || nextEdges.length > 0) {
        validateTriggerSchedules(nextNodes);
        const validation = validateWorkflowDag(nextNodes, nextEdges);
        if (!validation.valid) {
          throw new Error(validation.error);
        }
      }
      const now = nowIso();
      this.#db
        .prepare(
          `UPDATE workflows
           SET name = ?, description = ?, steps_json = ?, nodes_json = ?, edges_json = ?,
               graph_revision = graph_revision + 1, webhook_slug = ?, budget_usd = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.name ?? existing.name,
          input.description ?? existing.description,
          JSON.stringify(input.steps ?? existing.steps),
          JSON.stringify(nextNodes),
          JSON.stringify(nextEdges),
          nextSlug,
          input.budgetUsd !== undefined ? Math.max(0, Number(input.budgetUsd)) : (existing.budgetUsd ?? 0),
          now,
          input.id,
        );
      return this.getWorkflow(input.id);
    });
  }

  deleteWorkflow(id: string): boolean {
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM webhooks WHERE target_type = 'workflow' AND target_id = ?").run(id);
      return this.#db.prepare("DELETE FROM workflows WHERE id = ?").run(id).changes > 0;
    });
  }

  listWorkflowRuns(workflowId?: string): WorkflowRun[] {
    const rows = workflowId
      ? (this.#db
          .prepare("SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY started_at DESC LIMIT 50")
          .all(workflowId) as unknown as WorkflowRunRow[])
      : (this.#db
          .prepare("SELECT * FROM workflow_runs ORDER BY started_at DESC LIMIT 50")
          .all() as unknown as WorkflowRunRow[]);
    return rows.map(mapWorkflowRunRow);
  }

  listRunningWorkflowRuns(): WorkflowRun[] {
    const rows = this.#db
      .prepare("SELECT * FROM workflow_runs WHERE status = 'running' ORDER BY started_at ASC")
      .all() as unknown as WorkflowRunRow[];
    return rows.map(mapWorkflowRunRow);
  }

  getWorkflowRun(runId: string): WorkflowRun | null {
    const row = this.#db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(runId) as
      | WorkflowRunRow
      | undefined;
    return row ? mapWorkflowRunRow(row) : null;
  }

  createWorkflowRun(
    workflowId: string,
    input: string,
    stepResults: WorkflowStepResult[],
    triggeredBy: "manual" | "schedule" | "webhook" = "manual",
    snapshot?: { wf: Workflow; triggerNodeId?: string; scheduleSlot?: string },
  ): WorkflowRun {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO workflow_runs (id, workflow_id, status, input, triggered_by, step_results_json, started_at, completed_at,snapshot_json,schedule_slot)
         VALUES (?, ?, 'running', ?, ?, ?, ?, NULL,?,?)`,
      )
      .run(
        id,
        workflowId,
        input,
        triggeredBy,
        JSON.stringify(stepResults),
        now,
        snapshot ? JSON.stringify(snapshot) : null,
        snapshot?.scheduleSlot ?? null,
      );
    const row = this.#db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(id) as
      | WorkflowRunRow
      | undefined;
    if (!row) throw new Error("Failed to create workflow run");
    return mapWorkflowRunRow(row);
  }

  updateWorkflowRun(
    runId: string,
    status: "running" | "waiting_approval" | "completed" | "interrupted" | "failed",
    stepResults: WorkflowStepResult[],
    completedAt: string | null = null,
    approvalMeta?: {
      suspendedAt?: string | null;
      pendingApprovalNodeId?: string | null;
      approvalPrompt?: string | null;
      approvalNote?: string | null;
    },
  ): WorkflowRun | null {
    if (approvalMeta) {
      this.#db
        .prepare(
          `UPDATE workflow_runs
           SET status = ?, step_results_json = ?, completed_at = ?,
               suspended_at = ?, pending_approval_node_id = ?, approval_prompt = ?, approval_note = ?
           WHERE id = ?`,
        )
        .run(
          status,
          JSON.stringify(stepResults),
          completedAt,
          approvalMeta.suspendedAt ?? null,
          approvalMeta.pendingApprovalNodeId ?? null,
          approvalMeta.approvalPrompt ?? null,
          approvalMeta.approvalNote ?? null,
          runId,
        );
    } else {
      this.#db
        .prepare("UPDATE workflow_runs SET status = ?, step_results_json = ?, completed_at = ? WHERE id = ?")
        .run(status, JSON.stringify(stepResults), completedAt, runId);
    }
    const row = this.#db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(runId) as
      | WorkflowRunRow
      | undefined;
    return row ? mapWorkflowRunRow(row) : null;
  }

  hasDeliveredOutboundByDeliveryKey(deliveryKey: string): boolean {
    const clean = deliveryKey.trim();
    if (!clean) return false;
    const row = this.#db
      .prepare(
        `SELECT 1 FROM outbound_deliveries
         WHERE status = 'delivered'
           AND json_extract(payload_json, '$.deliveryKey') = ?
         LIMIT 1`,
      )
      .get(clean);
    return Boolean(row);
  }

  recoverInterruptedAutomations(): {
    interruptedRuns: WorkflowRun[];
    interruptedRoutinesCount: number;
  } {
    return this.#withTransaction(() => {
      const runningRows = this.#db
        .prepare("SELECT * FROM workflow_runs WHERE status = 'running'")
        .all() as unknown as WorkflowRunRow[];

      const interruptedRuns: WorkflowRun[] = [];
      for (const row of runningRows) {
        const mapped = mapWorkflowRunRow(row);
        const recoveredSteps: WorkflowStepResult[] = mapped.stepResults.map((step) => {
          if (step.status !== "running") {
            return step;
          }
          const isApprovalWait = step.sideEffectStatus === "none";
          const alreadyDelivered =
            Boolean(step.deliveryKey) && this.hasDeliveredOutboundByDeliveryKey(step.deliveryKey ?? "");
          const nextSideEffect = alreadyDelivered
            ? ("confirmed" as const)
            : isApprovalWait
              ? ("none" as const)
              : ("uncertain" as const);
          const note = alreadyDelivered
            ? "Interrupted after output delivery was already recorded."
            : isApprovalWait
              ? "Interrupted while waiting for approval; approval must be requested again on resume."
              : "Interrupted while step was running; side effects are uncertain and require owner confirmation before re-running.";
          return {
            ...step,
            status: "interrupted" as const,
            sideEffectStatus: nextSideEffect,
            output: step.output ? `${step.output}\n[${note}]` : note,
            completedAt: null,
          };
        });
        const updated = this.updateWorkflowRun(row.id, "interrupted", recoveredSteps, null);
        if (updated) {
          interruptedRuns.push(updated);
        }
      }

      const routineRes = this.#db
        .prepare(
          `UPDATE routines
           SET last_status = 'interrupted',
               last_output_preview = CASE
                 WHEN last_output_preview IS NULL OR last_output_preview = '' OR last_output_preview LIKE '%trigger'
                 THEN 'Interrupted when host stopped; awaiting next schedule or manual review.'
                 ELSE last_output_preview
               END
           WHERE last_status IN ('running', 'dispatched')`,
        )
        .run();

      return {
        interruptedRuns,
        interruptedRoutinesCount: Number(routineRes.changes ?? 0),
      };
    });
  }

  // ---- Routine Flow Links & Agent Waits ----

  listRoutineFlowLinks(routineId?: string): RoutineFlowLink[] {
    const rows = routineId
      ? (this.#db
          .prepare("SELECT * FROM routine_flow_links WHERE routine_id = ? ORDER BY created_at ASC")
          .all(routineId) as unknown as RoutineFlowLinkRow[])
      : (this.#db
          .prepare("SELECT * FROM routine_flow_links ORDER BY created_at ASC")
          .all() as unknown as RoutineFlowLinkRow[]);
    return rows.map(mapRoutineFlowLinkRow);
  }

  createRoutineFlowLink(input: CreateRoutineFlowLinkInput): RoutineFlowLink {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO routine_flow_links (id, routine_id, from_agent_id, to_agent_id, instruction, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.routineId, input.fromAgentId, input.toAgentId, input.instruction, now);
    const row = this.#db.prepare("SELECT * FROM routine_flow_links WHERE id = ?").get(id) as
      | RoutineFlowLinkRow
      | undefined;
    if (!row) throw new Error("Failed to create routine flow link");
    return mapRoutineFlowLinkRow(row);
  }

  deleteRoutineFlowLink(id: string): boolean {
    return this.#db.prepare("DELETE FROM routine_flow_links WHERE id = ?").run(id).changes > 0;
  }

  listAgentWaits(agentId?: string): AgentWait[] {
    const rows = agentId
      ? (this.#db
          .prepare("SELECT * FROM agent_waits WHERE agent_id = ? ORDER BY created_at DESC")
          .all(agentId) as unknown as AgentWaitRow[])
      : (this.#db
          .prepare("SELECT * FROM agent_waits ORDER BY created_at DESC")
          .all() as unknown as AgentWaitRow[]);
    return rows.map(mapAgentWaitRow);
  }

  createAgentWait(input: CreateAgentWaitInput): AgentWait {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO agent_waits (id, agent_id, thread_id, routine_id, request_text, note, status, woken_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, ?)`,
      )
      .run(
        id,
        input.agentId,
        input.threadId ?? null,
        input.routineId ?? null,
        input.requestText,
        input.note ?? "",
        now,
      );
    const row = this.#db.prepare("SELECT * FROM agent_waits WHERE id = ?").get(id) as
      | AgentWaitRow
      | undefined;
    if (!row) throw new Error("Failed to create agent wait");
    return mapAgentWaitRow(row);
  }

  wakeMatchingWaits(agentId: string, routineId?: string): AgentWait[] {
    const now = nowIso();
    return this.#withTransaction(() => {
      const openRows = (routineId
        ? this.#db
            .prepare(
              "SELECT * FROM agent_waits WHERE status = 'open' AND (routine_id = ? OR (agent_id = ? AND routine_id IS NULL))",
            )
            .all(routineId, agentId)
        : this.#db
            .prepare(
              "SELECT * FROM agent_waits WHERE status = 'open' AND agent_id = ? AND routine_id IS NULL",
            )
            .all(agentId)) as unknown as AgentWaitRow[];
      const woken: AgentWait[] = [];
      for (const row of openRows) {
        this.#db
          .prepare("UPDATE agent_waits SET status = 'woken', woken_at = ? WHERE id = ?")
          .run(now, row.id);
        const updated = this.#db.prepare("SELECT * FROM agent_waits WHERE id = ?").get(row.id) as
          | AgentWaitRow
          | undefined;
        if (updated) woken.push(mapAgentWaitRow(updated));
      }
      return woken;
    });
  }

  closeAgentWait(id: string, status: "closed" | "cancelled" = "closed"): AgentWait | null {
    this.#db.prepare("UPDATE agent_waits SET status = ? WHERE id = ?").run(status, id);
    const row = this.#db.prepare("SELECT * FROM agent_waits WHERE id = ?").get(id) as
      | AgentWaitRow
      | undefined;
    return row ? mapAgentWaitRow(row) : null;
  }

  listOpenAgentWaits(): AgentWait[] {
    const rows = this.#db
      .prepare("SELECT * FROM agent_waits WHERE status = 'open' ORDER BY created_at DESC")
      .all() as unknown as AgentWaitRow[];
    return rows.map(mapAgentWaitRow);
  }

  expireStaleOpenWaits(maxAgeMs = 7 * 86_400_000, now: Date = new Date()): AgentWait[] {
    const cutoffIso = new Date(now.getTime() - Math.max(1_000, maxAgeMs)).toISOString();
    return this.#withTransaction(() => {
      const staleRows = this.#db
        .prepare("SELECT * FROM agent_waits WHERE status = 'open' AND created_at < ?")
        .all(cutoffIso) as unknown as AgentWaitRow[];
      if (staleRows.length === 0) return [];
      const stmt = this.#db.prepare("UPDATE agent_waits SET status = 'closed' WHERE id = ?");
      const updated: AgentWait[] = [];
      for (const row of staleRows) {
        stmt.run(row.id);
        const refreshed = this.#db.prepare("SELECT * FROM agent_waits WHERE id = ?").get(row.id) as
          | AgentWaitRow
          | undefined;
        if (refreshed) updated.push(mapAgentWaitRow(refreshed));
      }
      return updated;
    });
  }

  // ---- Messaging Bridges & Persistent Chat Threads ----

  listMessagingBridges(): MessagingBridge[] {
    const rows = this.#db
      .prepare("SELECT * FROM messaging_bridges ORDER BY created_at DESC")
      .all() as unknown as MessagingBridgeRow[];
    return rows.map(mapMessagingBridgeRow);
  }

  listMessagingBridgesWithTokens(): Array<{ bridge: MessagingBridge; botToken: string | null }> {
    const rows = this.#db
      .prepare("SELECT * FROM messaging_bridges ORDER BY created_at DESC")
      .all() as unknown as MessagingBridgeRow[];
    return rows.map((row) => ({
      bridge: mapMessagingBridgeRow(row),
      botToken: this.#deps.vault.resolveVaultReferenceOrSecret(
        this.#deps.vault.decryptColumnSecret(row.bot_token),
        row.target_type === "agent" ? row.target_id : undefined,
      ),
    }));
  }

  getMessagingBridge(id: string): MessagingBridge | null {
    const row = this.#db.prepare("SELECT * FROM messaging_bridges WHERE id = ?").get(id) as
      | MessagingBridgeRow
      | undefined;
    return row ? mapMessagingBridgeRow(row) : null;
  }

  createMessagingBridge(input: CreateMessagingBridgeInput): MessagingBridge {
    const id = randomUUID();
    const now = nowIso();
    const defaultMode: MessagingInboundMode =
      input.inboundMode ??
      (input.platform === "whatsapp"
        ? "baileys-qr"
        : input.platform === "telegram" && input.botToken
          ? "polling"
          : input.platform === "discord" && input.botToken
            ? "gateway"
            : "webhook");
    this.#db
      .prepare(
        `INSERT INTO messaging_bridges (
          id, platform, name, target_type, target_id, bot_token, webhook_url,
          allowed_chat_id, inbound_mode, connected_identity, allowed_senders_json, media_enabled,
          allow_workflow_triggers, allowed_workflow_ids_json,
          enabled, status, last_error, last_activity_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'idle', NULL, NULL, ?)`,
      )
      .run(
        id,
        input.platform,
        input.name,
        input.targetType,
        input.targetId,
        this.#deps.vault.encryptColumnSecret(input.botToken?.trim() || null),
        input.webhookUrl?.trim() || null,
        input.allowedChatId?.trim() || null,
        defaultMode,
        JSON.stringify(input.allowedSenders ?? []),
        (input.mediaEnabled ?? true) ? 1 : 0,
        input.allowWorkflowTriggers === true ? 1 : 0,
        JSON.stringify(input.allowedWorkflowIds ?? []),
        input.enabled ? 1 : 0,
        now,
      );
    const row = this.#db.prepare("SELECT * FROM messaging_bridges WHERE id = ?").get(id) as
      | MessagingBridgeRow
      | undefined;
    if (!row) throw new Error("Failed to create messaging bridge");
    return mapMessagingBridgeRow(row);
  }

  toggleMessagingBridge(id: string, enabled: boolean): MessagingBridge | null {
    this.#db.prepare("UPDATE messaging_bridges SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
    const row = this.#db.prepare("SELECT * FROM messaging_bridges WHERE id = ?").get(id) as
      | MessagingBridgeRow
      | undefined;
    return row ? mapMessagingBridgeRow(row) : null;
  }

  updateMessagingBridgeStatus(
    id: string,
    status: "active" | "idle" | "error" | "awaiting_qr",
    lastError: string | null,
    connectedIdentity?: string | null,
  ): void {
    if (connectedIdentity !== undefined) {
      this.#db
        .prepare(
          "UPDATE messaging_bridges SET status = ?, last_error = ?, connected_identity = ?, last_activity_at = ? WHERE id = ?",
        )
        .run(status, lastError, connectedIdentity, nowIso(), id);
    } else {
      this.#db
        .prepare("UPDATE messaging_bridges SET status = ?, last_error = ?, last_activity_at = ? WHERE id = ?")
        .run(status, lastError, nowIso(), id);
    }
  }

  deleteMessagingBridge(id: string): boolean {
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM bridge_chat_threads WHERE bridge_id = ?").run(id);
      this.#db
        .prepare("DELETE FROM outbound_deliveries WHERE target_type = 'bridge' AND target_id = ?")
        .run(id);
      return this.#db.prepare("DELETE FROM messaging_bridges WHERE id = ?").run(id).changes > 0;
    });
  }

  getBridgeChatThreadId(bridgeId: string, chatId: string): string | null {
    const row = this.#db
      .prepare("SELECT thread_id FROM bridge_chat_threads WHERE bridge_id = ? AND chat_id = ?")
      .get(bridgeId, chatId) as { thread_id: string } | undefined;
    if (!row) return null;
    const thread = this.#deps.getThread(row.thread_id);
    return thread ? thread.id : null;
  }

  getOrCreateBridgeChatThread(input: {
    bridgeId: string;
    chatId: string;
    agentId: string;
    title: string;
  }): Thread {
    const existingRow = this.#db
      .prepare("SELECT thread_id, agent_id FROM bridge_chat_threads WHERE bridge_id = ? AND chat_id = ?")
      .get(input.bridgeId, input.chatId) as { thread_id: string; agent_id: string } | undefined;

    if (existingRow && existingRow.agent_id === input.agentId) {
      const existingThread = this.#deps.getThread(existingRow.thread_id);
      if (existingThread) {
        this.#db
          .prepare("UPDATE bridge_chat_threads SET updated_at = ? WHERE bridge_id = ? AND chat_id = ?")
          .run(nowIso(), input.bridgeId, input.chatId);
        return existingThread;
      }
    }

    const createdThread = this.#deps.createThread(input.agentId, input.title);
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO bridge_chat_threads (bridge_id, chat_id, agent_id, thread_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bridge_id, chat_id) DO UPDATE SET
           agent_id = excluded.agent_id,
           thread_id = excluded.thread_id,
           updated_at = excluded.updated_at`,
      )
      .run(input.bridgeId, input.chatId, input.agentId, createdThread.id, now);
    return createdThread;
  }

  // ---- Crash-Resilient Outbound Delivery Queue ----

  enqueueOutboundDelivery(input: {
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    initialLease?: boolean;
  }): OutboundDeliveryRecord {
    const id = randomUUID();
    const now = nowIso();
    const maxAttempts = Math.max(1, Math.min(20, input.maxAttempts ?? 5));
    const due = input.initialLease ? new Date(Date.now() + 120000).toISOString() : now;
    this.#db
      .prepare(
        `INSERT INTO outbound_deliveries (
          id, target_type, target_id, payload_json, status, attempts, max_attempts, last_error, next_retry_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', 0, ?, NULL, ?, ?, ?)`,
      )
      .run(id, input.targetType, input.targetId, JSON.stringify(input.payload), maxAttempts, due, now, now);

    return {
      id,
      targetType: input.targetType,
      targetId: input.targetId,
      payload: input.payload,
      status: "pending",
      attempts: 0,
      maxAttempts,
      lastError: null,
      nextRetryAt: due,
      createdAt: now,
      updatedAt: now,
    };
  }

  listDueOutboundDeliveries(nowIsoStr = nowIso(), limit = 25): OutboundDeliveryRecord[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM outbound_deliveries
         WHERE status = 'pending' AND next_retry_at <= ?
         ORDER BY next_retry_at ASC
         LIMIT ?`,
      )
      .all(nowIsoStr, limit) as Array<{
      id: string;
      target_type: "channel" | "bridge" | "webhook";
      target_id: string;
      payload_json: string;
      status: "pending" | "delivered" | "failed" | "uncertain";
      attempts: number;
      max_attempts: number;
      last_error: string | null;
      next_retry_at: string;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      targetType: row.target_type,
      targetId: row.target_id,
      payload: (() => {
        try {
          return JSON.parse(row.payload_json) as Record<string, unknown>;
        } catch {
          return {};
        }
      })(),
      status: row.status,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      lastError: row.last_error,
      nextRetryAt: row.next_retry_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  /** Atomically claims due pending outbound deliveries under a lease to prevent concurrent double-delivery. */
  claimDueOutboundDeliveries(nowIsoStr = nowIso(), limit = 25, leaseMs = 60_000): OutboundDeliveryRecord[] {
    const parsedNow = Date.parse(nowIsoStr);
    const leaseUntil = new Date(
      (Number.isFinite(parsedNow) ? parsedNow : Date.now()) + Math.max(5_000, leaseMs),
    ).toISOString();
    return this.#withTransaction(() => {
      const due = this.listDueOutboundDeliveries(nowIsoStr, limit);
      if (due.length === 0) return [];
      const stmt = this.#db.prepare(
        `UPDATE outbound_deliveries
         SET next_retry_at = ?, updated_at = ?
         WHERE id = ? AND status = 'pending' AND next_retry_at <= ?`,
      );
      const claimed: OutboundDeliveryRecord[] = [];
      for (const item of due) {
        const res = stmt.run(leaseUntil, nowIsoStr, item.id, nowIsoStr);
        if (Number(res.changes ?? 0) > 0) {
          claimed.push({
            ...item,
            nextRetryAt: leaseUntil,
            updatedAt: nowIsoStr,
          });
        }
      }
      return claimed;
    });
  }

  markOutboundDeliverySucceeded(id: string): void {
    const now = nowIso();
    this.#db
      .prepare(
        `UPDATE outbound_deliveries
         SET status = 'delivered', in_flight=0, attempts = attempts + 1, last_error = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, id);
  }

  markOutboundDeliveryFailed(
    id: string,
    errorMessage: string,
    retryDelayMs?: number,
  ): {
    status: "pending" | "failed";
    attempts: number;
    nextRetryAt: string;
  } {
    const row = this.#db
      .prepare("SELECT attempts, max_attempts FROM outbound_deliveries WHERE id = ?")
      .get(id) as { attempts: number; max_attempts: number } | undefined;
    const nextAttempts = (row?.attempts ?? 0) + 1;
    const maxAttempts = row?.max_attempts ?? 5;
    const exhausted = nextAttempts >= maxAttempts;
    const status: "pending" | "failed" = exhausted ? "failed" : "pending";
    const delayMs =
      retryDelayMs !== undefined
        ? retryDelayMs
        : Math.min(300_000, 5_000 * 2 ** Math.min(5, Math.max(0, nextAttempts - 1)));
    const nextRetryAt = new Date(Date.now() + delayMs).toISOString();
    const now = nowIso();
    this.#db
      .prepare(
        `UPDATE outbound_deliveries
         SET status = ?, in_flight=0,attempts = ?, last_error = ?, next_retry_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(status, nextAttempts, errorMessage.slice(0, 500), nextRetryAt, now, id);
    return { status, attempts: nextAttempts, nextRetryAt };
  }

  listRecentOutboundDeliveries(limit = 30): OutboundDeliverySummary[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.#db
      .prepare(
        `SELECT id, target_type, target_id, status, attempts, max_attempts, last_error, next_retry_at, created_at, updated_at
         FROM outbound_deliveries
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(safeLimit) as Array<{
      id: string;
      target_type: "channel" | "bridge" | "webhook";
      target_id: string;
      status: "pending" | "delivered" | "failed" | "uncertain";
      attempts: number;
      max_attempts: number;
      last_error: string | null;
      next_retry_at: string;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      targetType: row.target_type,
      targetId: row.target_id,
      status: row.status,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      lastError: row.last_error,
      nextRetryAt: row.next_retry_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }
}

function validateTriggerSchedules(nodes: Workflow["nodes"]) {
  for (const node of nodes)
    if (node.kind === "trigger" && node.scheduleCron?.trim() && !isValidCronExpression(node.scheduleCron))
      throw new Error(`Invalid cron schedule for ${node.title}`);
}
