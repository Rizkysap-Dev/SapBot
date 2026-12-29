import type {
  AgentMailItem,
  ChannelMessage,
  CreateEventTriggerInput,
  EventTrigger,
  HeartbeatEvent,
  HeartbeatEventType,
  SendAgentMailInput,
  SendChannelMessageInput,
  UpdateEventTriggerInput,
  WatchdogAlert,
  WatchdogSweepResult,
  WorkflowRun,
  WsServerEvent,
} from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";

export interface ActiveTurnSnapshot {
  runId: string;
  agentId: string;
  agentName: string;
  threadId: string;
  startedAtMs: number;
  lastActivityAtMs: number;
}

export interface HeartbeatWatchdogDeps {
  db: SapBotDatabase;
  emit: (event: WsServerEvent) => void;
  isDisposed: () => boolean;
  isEstopEngaged?: () => boolean;
  sendAgentMail: (input: SendAgentMailInput) => Promise<AgentMailItem>;
  runWorkflow: (
    workflowId: string,
    initialInput: string,
    triggeredBy?: "manual" | "schedule" | "webhook",
  ) => Promise<WorkflowRun>;
  sendChannelMessage: (
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean },
  ) => Promise<ChannelMessage>;
  getActiveTurnSnapshots?: () => ActiveTurnSnapshot[];
  cancelStalledTurn?: (agentId: string, runId: string) => void;
  markWorkflowRunInterrupted?: (runId: string, reason: string) => void;
}

export const DEFAULT_WORKFLOW_STALL_THRESHOLD_MS = 15 * 60_000;
export const DEFAULT_TURN_STALL_THRESHOLD_MS = 10 * 60_000;

function matchesFilterPattern(
  pattern: string,
  sourceId: string,
  summary: string,
  payloadJson: string,
): boolean {
  const clean = pattern.trim().toLowerCase();
  if (!clean || clean === "*") return true;
  const haystack = `${sourceId}\n${summary}\n${payloadJson}`.toLowerCase();
  return haystack.includes(clean);
}

function renderHeartbeatTemplate(
  template: string,
  eventType: HeartbeatEventType,
  sourceId: string,
  summary: string,
  payload: Record<string, unknown>,
): string {
  const payloadJson = JSON.stringify(payload, null, 2);
  const raw = template.trim()
    ? template
    : `[Heartbeat: {{eventType}}]\nSource: {{sourceId}}\nSummary: {{summary}}\n\nDelta:\n{{payload}}`;
  return raw
    .replace(/\{\{\s*eventType\s*\}\}/gi, () => eventType)
    .replace(/\{\{\s*sourceId\s*\}\}/gi, () => sourceId)
    .replace(/\{\{\s*summary\s*\}\}/gi, () => summary)
    .replace(/\{\{\s*payload\s*\}\}/gi, () => payloadJson);
}

/**
 * Wave 16B: Event-Driven Heartbeats & Anti-Stall Watchdog Service.
 *
 * - Event triggers wake specific agents, run workflows, or post to channels on real state deltas
 *   (`issue.assigned`, `issue.status_changed`, `file.created`, `webhook.received`, `workflow.completed`, `turn.stalled`)
 *   with per-trigger cooldown deduplication instead of burning tokens on empty polling.
 * - Anti-Stall Watchdog sweeps overdue task leases, stalled workflow runs, and stalled active turns,
 *   recording persistent alerts and emitting `watchdog.alert` events so stalls never go silent.
 */
export class HeartbeatWatchdogService {
  readonly #deps: HeartbeatWatchdogDeps;

  constructor(deps: HeartbeatWatchdogDeps) {
    this.#deps = deps;
  }

  // ---- Trigger CRUD ----

  listTriggers(eventType?: HeartbeatEventType): EventTrigger[] {
    return this.#deps.db.listEventTriggers(eventType);
  }

  createTrigger(input: CreateEventTriggerInput): EventTrigger {
    return this.#deps.db.createEventTrigger(input);
  }

  updateTrigger(input: UpdateEventTriggerInput): EventTrigger | null {
    return this.#deps.db.updateEventTrigger(input);
  }

  deleteTrigger(id: string): boolean {
    return this.#deps.db.deleteEventTrigger(id);
  }

  listEvents(limit = 100, eventType?: HeartbeatEventType): HeartbeatEvent[] {
    return this.#deps.db.listHeartbeatEvents(limit, eventType);
  }

  listWatchdogAlerts(options?: { includeResolved?: boolean; limit?: number }): WatchdogAlert[] {
    return this.#deps.db.listWatchdogAlerts(options);
  }

  // ---- Event-Driven Heartbeat Dispatch ----

  async emitEvent(
    eventType: HeartbeatEventType,
    input: {
      sourceId: string;
      summary: string;
      payload?: Record<string, unknown>;
      now?: Date;
    },
  ): Promise<HeartbeatEvent[]> {
    try {
      return await this.#emitEventUnsafe(eventType, input);
    } catch (err) {
      console.error("[SapBot] Heartbeat emitEvent failed:", err);
      return [];
    }
  }

  async #emitEventUnsafe(
    eventType: HeartbeatEventType,
    input: {
      sourceId: string;
      summary: string;
      payload?: Record<string, unknown>;
      now?: Date;
    },
  ): Promise<HeartbeatEvent[]> {
    if (this.#deps.isDisposed() || this.#deps.isEstopEngaged?.()) return [];
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const nowMs = now.getTime();
    const payload = input.payload ?? {};
    const payloadJson = JSON.stringify(payload);

    const triggers = this.#deps.db
      .listEventTriggers(eventType)
      .filter(
        (t) => t.enabled && matchesFilterPattern(t.filterPattern, input.sourceId, input.summary, payloadJson),
      );

    if (triggers.length === 0) return [];

    const emitted: HeartbeatEvent[] = [];

    for (const trigger of triggers) {
      if (trigger.lastTriggeredAt && trigger.cooldownSeconds > 0) {
        const lastMs = Date.parse(trigger.lastTriggeredAt);
        if (Number.isFinite(lastMs) && nowMs - lastMs < trigger.cooldownSeconds * 1000) {
          const skipped = this.#deps.db.recordHeartbeatEvent({
            triggerId: trigger.id,
            eventType,
            sourceId: input.sourceId,
            summary: input.summary,
            payload,
            targetId: trigger.targetId,
            status: "skipped_cooldown",
            createdAt: nowIso,
          });
          emitted.push(skipped);
          continue;
        }
      }

      const rendered = renderHeartbeatTemplate(
        trigger.promptTemplate,
        eventType,
        input.sourceId,
        input.summary,
        payload,
      );

      try {
        if (trigger.actionType === "wake_agent") {
          await this.#deps.sendAgentMail({
            fromAgentId: "system",
            fromName: `Heartbeat (${trigger.name})`,
            toAgentId: trigger.targetId,
            subject: `[Heartbeat: ${eventType}] ${input.summary.slice(0, 120)}`,
            body: rendered,
            autoTriggerTurn: true,
            attachmentPaths: [],
          });
        } else if (trigger.actionType === "run_workflow") {
          await this.#deps.runWorkflow(trigger.targetId, rendered, "webhook");
        } else if (trigger.actionType === "post_channel") {
          await this.#deps.sendChannelMessage(
            {
              channelId: trigger.targetId,
              senderType: "system",
              senderId: `heartbeat:${trigger.id}`,
              senderName: `Heartbeat (${trigger.name})`,
              content: rendered,
              attachmentPaths: [],
            },
            { nonInteractive: true },
          );
        }

        this.#deps.db.markEventTriggerFired(trigger.id, nowIso);
        const dispatched = this.#deps.db.recordHeartbeatEvent({
          triggerId: trigger.id,
          eventType,
          sourceId: input.sourceId,
          summary: input.summary,
          payload,
          targetId: trigger.targetId,
          status: "dispatched",
          createdAt: nowIso,
        });
        this.#deps.emit({ type: "heartbeat.fired", event: dispatched });
        emitted.push(dispatched);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        const failed = this.#deps.db.recordHeartbeatEvent({
          triggerId: trigger.id,
          eventType,
          sourceId: input.sourceId,
          summary: input.summary,
          payload,
          targetId: trigger.targetId,
          status: "failed",
          error: errMsg,
          createdAt: nowIso,
        });
        this.#deps.emit({ type: "heartbeat.fired", event: failed });
        emitted.push(failed);
      }
    }

    return emitted;
  }

  // ---- Anti-Stall Watchdog Sweep ----

  async runWatchdogSweep(
    now: Date = new Date(),
    options?: {
      workflowStallThresholdMs?: number;
      turnStallThresholdMs?: number;
    },
  ): Promise<WatchdogSweepResult> {
    try {
      return await this.#runWatchdogSweepUnsafe(now, options);
    } catch (err) {
      console.error("[SapBot] Watchdog sweep failed:", err);
      return {
        expiredLeases: 0,
        stalledWorkflowRuns: 0,
        stalledTurns: 0,
        alerts: [],
        sweptAt: now.toISOString(),
      };
    }
  }

  async #runWatchdogSweepUnsafe(
    now: Date = new Date(),
    options?: {
      workflowStallThresholdMs?: number;
      turnStallThresholdMs?: number;
    },
  ): Promise<WatchdogSweepResult> {
    const sweptAt = now.toISOString();
    const nowMs = now.getTime();
    const alerts: WatchdogAlert[] = [];

    if (this.#deps.isDisposed()) {
      return { expiredLeases: 0, stalledWorkflowRuns: 0, stalledTurns: 0, alerts, sweptAt };
    }

    // 1. Expire overdue task leases so no work item stays locked forever
    const expiredLeases = this.#deps.db.expireOverdueTaskLeases(sweptAt);
    for (const lease of expiredLeases) {
      const alert = this.#deps.db.recordWatchdogAlert({
        kind: "lease_expired",
        severity: "warning",
        entityId: lease.id,
        agentId: lease.holderAgentId,
        title: `Task lease expired: ${lease.namespace}/${lease.taskKey}`,
        detail: `Lease "${lease.taskKey}" (namespace "${lease.namespace}") exceeded its TTL (${Math.round(lease.ttlMs / 1000)}s) and was automatically released for recovery.`,
        createdAt: sweptAt,
      });
      alerts.push(alert);
      this.#deps.emit({ type: "watchdog.alert", alert });
      this.#deps.emit({ type: "taskLease.updated", lease });
      this.#deps.db.appendAuditLog({
        actor: "watchdog",
        category: "tool",
        action: "Task Lease Expired",
        detail: alert.detail,
      });
    }

    // 2. Detect stalled workflow runs (running with no step transition past threshold)
    const workflowThresholdMs = Math.max(
      1_000,
      options?.workflowStallThresholdMs ?? DEFAULT_WORKFLOW_STALL_THRESHOLD_MS,
    );
    const runs = this.#deps.db.listRunningWorkflowRuns();
    let stalledWorkflowRuns = 0;

    for (const run of runs) {
      if (run.status !== "running") {
        this.#deps.db.resolveWatchdogAlertsForEntity("workflow_stalled", run.id, sweptAt);
        continue;
      }
      let lastActivityMs = Date.parse(run.startedAt);
      for (const step of run.stepResults) {
        const sStart = step.startedAt ? Date.parse(step.startedAt) : NaN;
        const sEnd = step.completedAt ? Date.parse(step.completedAt) : NaN;
        if (Number.isFinite(sStart) && sStart > lastActivityMs) lastActivityMs = sStart;
        if (Number.isFinite(sEnd) && sEnd > lastActivityMs) lastActivityMs = sEnd;
      }
      if (!Number.isFinite(lastActivityMs)) continue;
      const idleMs = nowMs - lastActivityMs;
      if (idleMs >= workflowThresholdMs) {
        stalledWorkflowRuns += 1;
        const runningStep = run.stepResults.find((s) => s.status === "running");
        const idleMinutes = Math.max(1, Math.round(idleMs / 60_000));
        if (!this.#deps.db.hasUnresolvedWatchdogAlert("workflow_stalled", run.id)) {
          const alert = this.#deps.db.recordWatchdogAlert({
            kind: "workflow_stalled",
            severity: "critical",
            entityId: run.id,
            agentId: runningStep?.agentId ?? null,
            title: `Workflow run stalled (${idleMinutes}m without progress)`,
            detail: `Workflow run "${run.id.slice(0, 8)}" has been stuck on step "${runningStep?.stepName ?? "unknown"}" for ${idleMinutes} minute(s).`,
            createdAt: sweptAt,
          });
          alerts.push(alert);
          this.#deps.emit({ type: "watchdog.alert", alert });
          this.#deps.db.appendAuditLog({
            actor: "watchdog",
            category: "tool",
            action: "Workflow Run Stalled",
            detail: alert.detail,
          });
        }
        if (this.#deps.markWorkflowRunInterrupted) {
          try {
            this.#deps.markWorkflowRunInterrupted(
              run.id,
              `Auto-recovered by Watchdog after ${idleMinutes} minute(s) without progress.`,
            );
          } catch {
            // Keep sweep resilient
          }
        }
      }
    }

    // 3. Detect stalled active agent turns & auto-resolve finished turn_stalled alerts
    const turnThresholdMs = Math.max(1_000, options?.turnStallThresholdMs ?? DEFAULT_TURN_STALL_THRESHOLD_MS);
    const activeTurns = this.#deps.getActiveTurnSnapshots?.() ?? [];
    const activeRunIds = new Set(activeTurns.map((s) => s.runId));
    for (const existingAlert of this.#deps.db.listWatchdogAlerts({ limit: 100 })) {
      if (
        existingAlert.kind === "turn_stalled" &&
        !existingAlert.resolvedAt &&
        existingAlert.entityId &&
        !activeRunIds.has(existingAlert.entityId)
      ) {
        this.#deps.db.resolveWatchdogAlertsForEntity("turn_stalled", existingAlert.entityId, sweptAt);
      }
    }
    let stalledTurns = 0;

    for (const snap of activeTurns) {
      const idleMs = nowMs - snap.lastActivityAtMs;
      if (idleMs >= turnThresholdMs) {
        stalledTurns += 1;
        const idleMinutes = Math.max(1, Math.round(idleMs / 60_000));
        if (!this.#deps.db.hasUnresolvedWatchdogAlert("turn_stalled", snap.runId)) {
          const alert = this.#deps.db.recordWatchdogAlert({
            kind: "turn_stalled",
            severity: "warning",
            entityId: snap.runId,
            agentId: snap.agentId,
            title: `Agent "${snap.agentName}" turn stalled (${idleMinutes}m idle)`,
            detail: `Active turn "${snap.runId.slice(0, 8)}" for agent "${snap.agentName}" (thread ${snap.threadId.slice(0, 8)}) has had no progress for ${idleMinutes} minute(s).`,
            createdAt: sweptAt,
          });
          alerts.push(alert);
          this.#deps.emit({ type: "watchdog.alert", alert });
          this.#deps.db.appendAuditLog({
            actor: "watchdog",
            category: "tool",
            action: "Agent Turn Stalled",
            detail: alert.detail,
          });
          void this.emitEvent("turn.stalled", {
            sourceId: snap.runId,
            summary: alert.title,
            payload: {
              runId: snap.runId,
              agentId: snap.agentId,
              agentName: snap.agentName,
              threadId: snap.threadId,
              idleMinutes,
            },
            now,
          });
        }
        if (this.#deps.cancelStalledTurn) {
          try {
            this.#deps.cancelStalledTurn(snap.agentId, snap.runId);
          } catch {
            // Keep sweep resilient
          }
        }
      }
    }

    return {
      expiredLeases: expiredLeases.length,
      stalledWorkflowRuns,
      stalledTurns,
      alerts,
      sweptAt,
    };
  }
}
