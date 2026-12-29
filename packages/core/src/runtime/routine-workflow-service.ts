import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type {
  AgentWait,
  AutomationHealthSummary,
  ChannelMessage,
  CreateAgentWaitInput,
  CreateRoutineFlowLinkInput,
  CreateRoutineInput,
  CreateWebhookInput,
  CreateWorkflowInput,
  HeartbeatEventType,
  Message,
  PreviewRoutineImpactDraftInput,
  ResolveWorkflowApprovalInput,
  ResumeWorkflowRunInput,
  RoutineFlowLink,
  RoutineImpactPreview,
  RoutineItem,
  SendChannelMessageInput,
  SendMessageInput,
  UpdateRoutineInput,
  UpdateWorkflowInput,
  WebhookRoute,
  Workflow,
  WorkflowRun,
  WorkflowStepResult,
  WsServerEvent,
} from "@sapbot/contracts";
import {
  resolveEffectiveTurnAgent,
  shouldRetryFailedWorkflowStep,
  workflowStepHasUncertainSideEffects,
} from "@sapbot/contracts";
import type { TurnHistoryEntry } from "../providers/driver.js";
import type { MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import { executeWorkflowGraph, generateRoutinesIcsCalendar } from "../services/workflow-runner.js";
import type { SapBotDatabase } from "../storage/database.js";
import type { InteractionManager } from "../tools/interaction-manager.js";
import {
  computeNextRunIso,
  countMissedCronOccurrences,
  extractRateLimitHoldSeconds,
  isValidCronExpression,
  matchesCron,
} from "./cron.js";
import type { SendMessageResult } from "./turn-runner.js";

export interface RoutineWorkflowServiceDeps {
  db: SapBotDatabase;
  interactions: InteractionManager;
  emit: (event: WsServerEvent) => void;
  subscribe: (listener: (event: WsServerEvent) => void) => () => void;
  isDisposed: () => boolean;
  isEstopEngaged?: () => boolean;
  staleWaitMaxAgeMs: number;
  pruneTempAttachments: () => Promise<void>;
  drainOutboundDeliveries: (now?: Date) => Promise<number>;
  deliverOrEnqueueOutbound: (input: {
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    signal?: AbortSignal;
  }) => Promise<{ deliveredImmediately: boolean; deliveryId?: string }>;
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history?: TurnHistoryEntry[],
    overrides?: {
      overrideProviderId?: string | null;
      overrideModel?: string | null;
      signal?: AbortSignal;
      nonInteractive?: boolean;
      triggerOrigin?: MacNodeTriggerOrigin;
      workflowId?: string | null;
      projectId?: string | null;
    },
  ) => Promise<string>;
  runWorkflow: (
    workflowId: string,
    initialInput: string,
    triggeredBy?: "manual" | "schedule" | "webhook",
    trigger?: { triggerNodeId: string; scheduleSlot: string },
  ) => Promise<WorkflowRun>;
  cancelQueuedTurn?: (agentId: string, id: string) => void;
  sendMessage: (
    input: SendMessageInput,
    options?: { nonInteractive?: boolean; triggerOrigin?: MacNodeTriggerOrigin },
  ) => Promise<SendMessageResult>;
  sendChannelMessage: (
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean },
  ) => Promise<ChannelMessage>;
  onHeartbeatEvent?: (
    eventType: HeartbeatEventType,
    input: { sourceId: string; summary: string; payload?: Record<string, unknown> },
  ) => void;
}

/**
 * Manages scheduled routines, routine flow handoff links, agent waits recovery/expiry,
 * webhook verification/dispatch, and DAG workflow scheduling & execution.
 */
export class RoutineWorkflowService {
  private readonly deps: RoutineWorkflowServiceDeps;
  private readonly activeWorkflowRuns = new Map<
    string,
    { controller: AbortController; agentIds: Set<string> }
  >();
  private readonly lastWorkflowCronMinuteKey = new Map<string, string>();
  private readonly webhookReplayCache = new Map<string, number>();
  private readonly activeRoutineIds = new Set<string>();
  private tickingRoutines = false;
  private drainingDeliveries = false;

  constructor(deps: RoutineWorkflowServiceDeps) {
    this.deps = deps;
  }

  get busy() {
    return (
      this.activeWorkflowRuns.size > 0 ||
      this.activeRoutineIds.size > 0 ||
      this.drainingDeliveries ||
      this.tickingRoutines
    );
  }
  dispose(): void {
    for (const wfRun of this.activeWorkflowRuns.values()) {
      wfRun.controller.abort();
    }
    this.activeWorkflowRuns.clear();
    this.lastWorkflowCronMinuteKey.clear();
    this.webhookReplayCache.clear();
    this.activeRoutineIds.clear();
  }

  abortWorkflowsForAgent(agentId: string): boolean {
    let abortedAny = false;
    for (const wfRun of this.activeWorkflowRuns.values()) {
      if (wfRun.agentIds.has(agentId)) {
        wfRun.controller.abort();
        abortedAny = true;
      }
    }
    return abortedAny;
  }

  abortAllWorkflowRuns(): number {
    let count = 0;
    for (const wfRun of this.activeWorkflowRuns.values()) {
      wfRun.controller.abort();
      count += 1;
    }
    return count;
  }

  abortWorkflowRun(runId: string): boolean {
    const active = this.activeWorkflowRuns.get(runId);
    if (!active) return false;
    active.controller.abort();
    this.activeWorkflowRuns.delete(runId);
    return true;
  }

  pruneStaleWebhookReplayCache(cutoffMs: number): void {
    for (const [key, ts] of this.webhookReplayCache.entries()) {
      if (ts < cutoffMs) {
        this.webhookReplayCache.delete(key);
      }
    }
  }

  // ---- Routines & Flow Links ----

  listRoutines(agentId: string): RoutineItem[] {
    return this.deps.db.listRoutines(agentId);
  }

  listAllRoutines(): RoutineItem[] {
    return this.deps.db.listAgents().flatMap((agent) => this.deps.db.listRoutines(agent.id));
  }

  createRoutine(input: CreateRoutineInput): RoutineItem {
    const routine = this.deps.db.createRoutine(input);
    this.deps.emit({ type: "routine.updated", agentId: routine.agentId, routine });
    return routine;
  }

  toggleRoutine(routineId: string, enabled: boolean): RoutineItem | null {
    const routine = this.deps.db.toggleRoutine(routineId, enabled);
    if (routine) {
      this.deps.emit({ type: "routine.updated", agentId: routine.agentId, routine });
    }
    return routine;
  }

  previewRoutineImpact(routineId: string, hostMode: "local" | "vps" = "local"): RoutineImpactPreview | null {
    const routine = this.deps.db.getRoutine(routineId);
    if (!routine) return null;
    return this.#buildRoutineImpactPreview(
      {
        routineId: routine.id,
        agentId: routine.agentId,
        name: routine.name,
        prompt: routine.prompt,
        intervalMinutes: routine.intervalMinutes,
        cronExpression: routine.cronExpression,
      },
      {
        hostMode,
        currentlyEnabled: routine.enabled,
        nextRunAt: routine.nextRunAt,
      },
    );
  }

  previewRoutineImpactDraft(
    input: PreviewRoutineImpactDraftInput,
    hostMode: "local" | "vps" = "local",
  ): RoutineImpactPreview {
    const existing = input.routineId ? this.deps.db.getRoutine(input.routineId) : null;
    const timezone = this.deps.db.getServerSettings().timezone;
    const nextRunAt = computeNextRunIso(
      input.cronExpression ?? null,
      input.intervalMinutes,
      new Date(),
      timezone,
    );
    return this.#buildRoutineImpactPreview(input, {
      hostMode,
      currentlyEnabled: existing?.enabled ?? false,
      nextRunAt,
    });
  }

  #buildRoutineImpactPreview(
    spec: PreviewRoutineImpactDraftInput,
    meta: {
      hostMode: "local" | "vps";
      currentlyEnabled: boolean;
      nextRunAt: string | null;
    },
  ): RoutineImpactPreview {
    const agents = this.deps.db.listAgents();
    const agentById = new Map(agents.map((a) => [a.id, a]));
    const rawAgent = agentById.get(spec.agentId);
    const agent = rawAgent
      ? resolveEffectiveTurnAgent(rawAgent, this.deps.db.getServerSettings())
      : undefined;
    const links = spec.routineId ? this.deps.db.listRoutineFlowLinks(spec.routineId) : [];
    const downstreamHandoffs = links.map((link) => ({
      linkId: link.id,
      fromAgentId: link.fromAgentId,
      toAgentId: link.toAgentId,
      toAgentName: agentById.get(link.toAgentId)?.name ?? link.toAgentId,
      instruction: link.instruction,
    }));

    const lowerPrompt = spec.prompt.toLowerCase();
    const inferredTools: string[] = [];
    if (/\b(shell|bash|run_command|script|deploy|git|restart)\b/i.test(lowerPrompt)) {
      inferredTools.push("run_command / shell");
    }
    if (/\b(mac_node|macos|local mac|desktop)\b/i.test(lowerPrompt)) {
      inferredTools.push("mac_node_* relay");
    }
    if (/\b(browse|http|fetch|webhook|slack|telegram|discord|whatsapp|email)\b/i.test(lowerPrompt)) {
      inferredTools.push("external network / bridge messaging");
    }
    if (/\b(write|edit|update|delete|remove|patch)\b/i.test(lowerPrompt)) {
      inferredTools.push("filesystem / config writes");
    }
    if (downstreamHandoffs.length > 0) {
      inferredTools.push("downstream multi-agent handoff");
    }
    if (inferredTools.length === 0) {
      inferredTools.push("agent prompt execution / read tools");
    }

    const warnings: string[] = [];
    if (!agent) {
      warnings.push("Target agent for this routine no longer exists.");
    } else {
      if (!agent.allowAutomation) {
        warnings.push(`Agent "${agent.name}" has allowAutomation=false.`);
      }
      if (agent.permissionMode === "ask") {
        warnings.push(
          `Agent "${agent.name}" uses "ask" mode: any write or shell tool invoked during background routine runs will fail closed without interactive approval.`,
        );
      }
      if (inferredTools.includes("mac_node_* relay")) {
        warnings.push(
          "Routine references Mac Node actions which require Mac Node connection and non-blocked external policy.",
        );
      }
    }
    for (const h of downstreamHandoffs) {
      if (!agentById.has(h.toAgentId)) {
        warnings.push(`Downstream handoff targets missing agent (${h.toAgentId}).`);
      }
    }

    const impactLevel: "low" | "medium" | "high" =
      warnings.length > 0 ||
      inferredTools.includes("run_command / shell") ||
      inferredTools.includes("mac_node_* relay") ||
      downstreamHandoffs.length >= 2
        ? "high"
        : downstreamHandoffs.length > 0 || inferredTools.includes("external network / bridge messaging")
          ? "medium"
          : "low";

    const trimmedCron = spec.cronExpression?.trim() || null;
    return {
      routineId: spec.routineId ?? "draft",
      routineName: spec.name,
      agentId: spec.agentId,
      agentName: agent?.name ?? spec.agentId,
      agentPermissionMode: agent?.permissionMode ?? "workspace-only",
      currentlyEnabled: meta.currentlyEnabled,
      scheduleSummary: trimmedCron ? `Cron: ${trimmedCron}` : `Every ${spec.intervalMinutes} minute(s)`,
      nextRunAt: meta.nextRunAt,
      downstreamHandoffs,
      inferredToolNeeds: inferredTools,
      requiredHost: inferredTools.includes("mac_node_* relay") ? "mac-node" : meta.hostMode,
      impactLevel,
      nonInteractiveWarnings: warnings,
    };
  }

  getAutomationHealthSummary(): AutomationHealthSummary {
    const agents = this.deps.db.listAgents();
    const agentById = new Map(agents.map((a) => [a.id, a]));
    const allRoutines = agents.flatMap((a) => this.deps.db.listRoutines(a.id));
    const workflows = this.deps.db.listWorkflows();
    const wfById = new Map(workflows.map((w) => [w.id, w]));
    const runs = this.deps.db.listWorkflowRuns();
    const waits = agents.flatMap((a) => this.deps.db.listAgentWaits(a.id));
    const openWaits = waits
      .filter((w) => w.status === "open")
      .map((w) => ({
        id: w.id,
        agentId: w.agentId,
        requestText: w.requestText,
        createdAt: w.createdAt,
      }));

    const isFailingStatus = (status: string | null | undefined): boolean => {
      if (!status) return false;
      return /\b(error|failed|fail|skipped|timeout|aborted)\b/i.test(status);
    };

    const pausedOrStagedRoutines = allRoutines
      .filter((r) => !r.enabled)
      .map((r) => ({
        routineId: r.id,
        name: r.name,
        agentId: r.agentId,
        agentName: agentById.get(r.agentId)?.name ?? r.agentId,
        nextRunAt: r.nextRunAt,
      }));

    const failingRoutines = allRoutines
      .filter((r) => isFailingStatus(r.lastStatus))
      .map((r) => ({
        routineId: r.id,
        name: r.name,
        agentId: r.agentId,
        agentName: agentById.get(r.agentId)?.name ?? r.agentId,
        lastStatus: r.lastStatus,
        lastRunAt: r.lastRunAt,
        lastOutputPreview: r.lastOutputPreview,
      }));

    const interruptedOrFailedRuns = runs
      .filter((r) => r.status === "interrupted" || r.status === "failed")
      .map((r) => ({
        runId: r.id,
        workflowId: r.workflowId,
        workflowName: wfById.get(r.workflowId)?.name ?? r.workflowId,
        status: r.status,
        startedAt: r.startedAt,
      }));

    const pendingOrFailedDeliveries = this.deps.db
      .listRecentOutboundDeliveries(50)
      .filter((d) => d.status === "pending" || d.status === "failed" || d.status === "uncertain");

    return {
      generatedAt: new Date().toISOString(),
      counts: {
        pendingOrStagedRoutines: pausedOrStagedRoutines.length,
        activeRoutines: allRoutines.filter((r) => r.enabled).length,
        failingRoutines: failingRoutines.length,
        interruptedOrFailedWorkflowRuns: interruptedOrFailedRuns.length,
        openAgentWaits: openWaits.length,
        pendingOrFailedDeliveries: pendingOrFailedDeliveries.length,
      },
      failingRoutines,
      pausedOrStagedRoutines,
      interruptedOrFailedRuns,
      openWaits,
      pendingOrFailedDeliveries,
    };
  }

  updateRoutine(input: UpdateRoutineInput): RoutineItem {
    const routine = this.deps.db.updateRoutine(input);
    this.deps.emit({ type: "routine.updated", agentId: routine.agentId, routine });
    return routine;
  }

  deleteRoutine(routineId: string): boolean {
    const existing = this.deps.db.getRoutine(routineId);
    const ok = this.deps.db.deleteRoutine(routineId);
    if (ok) {
      this.deps.emit({ type: "routine.updated", agentId: existing?.agentId ?? "*" });
    }
    return ok;
  }

  async runRoutineNow(routineId: string): Promise<RoutineItem | null> {
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before running routines.");
    }
    const routine = this.deps.db.getRoutine(routineId);
    if (!routine) return null;
    if (this.activeRoutineIds.has(routine.id)) {
      throw new Error(`Routine "${routine.name}" is already running.`);
    }
    this.activeRoutineIds.add(routine.id);
    try {
      await this.#executeRoutine(routine, "Manual", { preserveNextRun: true });
      const refreshed = this.deps.db.getRoutine(routine.id);
      if (refreshed) {
        this.deps.emit({ type: "routine.updated", agentId: refreshed.agentId, routine: refreshed });
      }
      return refreshed;
    } finally {
      this.activeRoutineIds.delete(routine.id);
    }
  }

  async tickRoutines(): Promise<void> {
    if (this.deps.isDisposed() || this.tickingRoutines || this.deps.isEstopEngaged?.()) return;
    this.tickingRoutines = true;
    try {
      const now = new Date();
      void this.deps.pruneTempAttachments();
      if (!this.deps.isDisposed()) {
        if (!this.drainingDeliveries) {
          this.drainingDeliveries = true;
          void this.deps
            .drainOutboundDeliveries(now)
            .catch(() => {})
            .finally(() => {
              this.drainingDeliveries = false;
            });
        }
      }
      if (!this.deps.isDisposed()) {
        await this.tickScheduledWorkflows(now).catch(() => {});
      }
      if (!this.deps.isDisposed()) {
        this.expireStaleAgentWaits(now);
      }
      const tz = this.deps.db.getServerSettings().timezone;
      const due = this.deps.db.listDueRoutines(now.toISOString());
      for (const routine of due) {
        if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) break;
        if (this.activeRoutineIds.has(routine.id)) continue;

        let missedSlots = 0;
        try {
          const overdueMs = routine.nextRunAt ? now.getTime() - Date.parse(routine.nextRunAt) : 0;
          missedSlots =
            overdueMs > 120_000
              ? countMissedCronOccurrences(
                  routine.cronExpression,
                  routine.intervalMinutes,
                  routine.nextRunAt,
                  now,
                  tz,
                )
              : 0;
          if (missedSlots > 0 && !routine.catchUpMissed) {
            const updated = this.deps.db.fastForwardMissedRoutine(routine.id, missedSlots, now);
            if (updated) {
              this.deps.emit({ type: "routine.updated", agentId: updated.agentId, routine: updated });
            }
            continue;
          }
        } catch (err) {
          console.warn(
            `[SapBot] Skipping due routine "${routine.id}" with invalid/unreachable schedule:`,
            err instanceof Error ? err.message : String(err),
          );
          continue;
        }

        this.activeRoutineIds.add(routine.id);
        void this.#executeRoutine(routine, "Scheduled", {
          coalescedMissedSlots: missedSlots > 1 ? missedSlots - 1 : 0,
        })
          .catch(() => {})
          .finally(() => {
            this.activeRoutineIds.delete(routine.id);
            if (!this.deps.isDisposed()) {
              const refreshed = this.deps.db.getRoutine(routine.id);
              if (refreshed) {
                this.deps.emit({ type: "routine.updated", agentId: refreshed.agentId, routine: refreshed });
              }
            }
          });
      }
    } catch (err) {
      console.error("[SapBot] Routine tick failed:", err);
    } finally {
      this.tickingRoutines = false;
    }
  }

  async #executeRoutine(
    routine: RoutineItem,
    triggerLabel: string,
    options?: { preserveNextRun?: boolean; coalescedMissedSlots?: number },
  ): Promise<void> {
    const missedCountDelta = Math.max(0, options?.coalescedMissedSlots ?? 0);
    const applyOutcomeStatus = (status: string, preview: string) => {
      if (status !== "completed" && status !== "running") {
        const holdSecs = extractRateLimitHoldSeconds(preview);
        if (holdSecs !== null) {
          const holdUntil = new Date(Date.now() + holdSecs * 1000).toISOString();
          this.deps.db.setRoutineQuotaHold(
            routine.id,
            holdUntil,
            `Quota hold (${holdSecs}s backoff): ${preview}`,
          );
          return;
        }
      }
      this.deps.db.markRoutineExecuted(routine.id, routine.intervalMinutes, status, preview, {
        preserveNextRun: options?.preserveNextRun,
        missedCountDelta: status === "completed" ? missedCountDelta : 0,
      });
    };
    const markStatus = (status: string, preview: string) => applyOutcomeStatus(status, preview);

    const routineAgent = this.deps.db.getAgent(routine.agentId);
    if (!routineAgent?.allowAutomation) {
      markStatus("error", routineAgent ? "Automation disabled on agent" : "Target agent not found");
      return;
    }

    const targetChannel = routine.targetChannelId ? this.deps.db.getChannel(routine.targetChannelId) : null;
    if (routine.targetChannelId && targetChannel?.status !== "active") {
      markStatus(
        targetChannel ? "skipped" : "error",
        targetChannel
          ? "Target channel paused. No message sent."
          : "Target channel missing. Choose a new destination.",
      );
      return;
    }
    const wokenWaits = this.deps.db.wakeMatchingWaits(routine.agentId, routine.id);
    for (const wait of wokenWaits) {
      this.deps.emit({ type: "wait.upserted", wait });
    }
    const waitSection =
      wokenWaits.length > 0
        ? `\n\nOpen waits woken by this run:\n${wokenWaits.map((w) => `- ${w.requestText} (${w.note || "no note"})`).join("\n")}`
        : "";

    const routineNotepadEntries = [
      ...this.deps.db.listSharedKv(`routine:${routine.id}`),
      ...this.deps.db.listSharedKv(`routine_agent:${routine.agentId}`),
    ];
    const notepadSection =
      routineNotepadEntries.length > 0
        ? `\n\nPersistent Routine Notepad State (routineId="${routine.id}"):\n${routineNotepadEntries
            .slice(0, 15)
            .map((e) => `- ${e.key}: ${e.value.slice(0, 300)}`)
            .join("\n")}`
        : "";

    const links = this.deps.db.listRoutineFlowLinks(routine.id);
    markStatus("running", `${triggerLabel} trigger`);

    try {
      const postRoutineOutputToChannel = async (content: string) => {
        if (!content.trim()) throw new Error("Empty routine output. No message sent.");
        if (!targetChannel || this.deps.db.getChannel(targetChannel.id)?.status !== "active")
          throw new Error("Channel unavailable. No message sent.");
        const sent = await this.deps.sendChannelMessage(
          {
            channelId: targetChannel.id,
            senderType: "agent",
            senderId: routineAgent.id,
            senderName: routineAgent.name,
            content: `[${triggerLabel} Routine: ${routine.name}]\n\n${content.trim()}`,
            attachmentPaths: [],
          },
          { nonInteractive: true },
        );
        if (sent?.channelId !== targetChannel.id || !this.deps.db.getChannelMessage(sent.id))
          throw new Error("Channel delivery unconfirmed. Check the channel before retrying.");
      };

      if (links.length > 0) {
        const primaryOutput = await this.deps.runQuickPrompt(
          routine.agentId,
          `[${triggerLabel} Routine: ${routine.name}]\n${routine.prompt}${notepadSection}${waitSection}`,
          [],
          { nonInteractive: true, triggerOrigin: "routine" },
        );
        if (targetChannel) {
          await postRoutineOutputToChannel(primaryOutput);
        }

        const queue = [{ fromAgentId: routine.agentId, payload: primaryOutput }];
        const visited = new Set<string>([routine.agentId]);
        const handoffErrors: string[] = [];
        while (queue.length > 0) {
          const current = queue.shift();
          if (!current) continue;
          const nextLinks = links.filter((l) => l.fromAgentId === current.fromAgentId);
          for (const link of nextLinks) {
            if (visited.has(link.toAgentId)) continue;
            visited.add(link.toAgentId);
            const downstreamAgent = this.deps.db.getAgent(link.toAgentId);
            if (!downstreamAgent?.allowAutomation) {
              handoffErrors.push(
                `${downstreamAgent?.name ?? link.toAgentId}: Automation disabled on downstream agent`,
              );
              continue;
            }
            const downstreamPrompt = [
              `[Routine Handoff from Routine "${routine.name}"]`,
              link.instruction ? `Instruction: ${link.instruction}` : "",
              `Upstream Output:\n${current.payload}`,
            ]
              .filter(Boolean)
              .join("\n\n");
            try {
              const nextOut = await this.deps.runQuickPrompt(link.toAgentId, downstreamPrompt, [], {
                nonInteractive: true,
                triggerOrigin: "routine",
              });
              if (nextOut) {
                queue.push({ fromAgentId: link.toAgentId, payload: nextOut });
              }
            } catch (handoffErr) {
              const msg = handoffErr instanceof Error ? handoffErr.message : "Handoff failed";
              handoffErrors.push(`${link.toAgentId}: ${msg}`);
            }
          }
        }
        if (handoffErrors.length > 0) {
          markStatus("error", `Handoff error: ${handoffErrors.join("; ").slice(0, 160)}`);
        } else {
          markStatus("completed", primaryOutput.slice(0, 180) || "Completed");
        }
      } else if (targetChannel) {
        const prompt = `[${triggerLabel} Routine: ${routine.name}]\n${routine.prompt}${notepadSection}${waitSection}`;
        const output = await this.deps.runQuickPrompt(routine.agentId, prompt, [], {
          nonInteractive: true,
          triggerOrigin: "routine",
        });
        await postRoutineOutputToChannel(output);
        markStatus("completed", output.trim().slice(0, 180) || "Completed");
      } else {
        const prompt = `[${triggerLabel} Routine: ${routine.name}]\n${routine.prompt}${notepadSection}${waitSection}`;
        const outcome = await new Promise<{ ok: boolean; summary: string }>((resolveOutcome) => {
          let settled = false;
          let targetUserMessageId: string | null = null;
          const bufferedCompletions: Array<{
            replyToMessageId?: string;
            status: Message["status"];
            content: string;
            errorMessage: string | null;
          }> = [];
          const bufferedCancelledUserMessageIds = new Set<string>();
          let timer: ReturnType<typeof setTimeout> | null = null;
          let unsubscribe: () => void = () => {};

          const finish = (res: { ok: boolean; summary: string }) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            unsubscribe();
            resolveOutcome(res);
          };

          const evaluateCompletion = (ev: {
            status: Message["status"];
            content: string;
            errorMessage: string | null;
          }) => {
            if (ev.status === "completed") {
              finish({
                ok: true,
                summary: ev.content.trim().slice(0, 180) || "Completed",
              });
            } else {
              finish({
                ok: false,
                summary: ev.errorMessage?.trim().slice(0, 180) || `Routine turn ${ev.status}`,
              });
            }
          };

          unsubscribe = this.deps.subscribe((ev) => {
            if (ev.type === "queue.updated" && ev.cancelledUserMessageId) {
              if (!targetUserMessageId) {
                bufferedCancelledUserMessageIds.add(ev.cancelledUserMessageId);
                return;
              }
              if (ev.cancelledUserMessageId === targetUserMessageId) {
                finish({ ok: false, summary: "Routine queue item cancelled" });
              }
              return;
            }
            if (ev.type === "message.completed" && ev.message.role === "assistant") {
              if (!targetUserMessageId) {
                bufferedCompletions.push({
                  replyToMessageId: ev.replyToMessageId,
                  status: ev.message.status,
                  content: ev.message.content,
                  errorMessage: ev.message.errorMessage,
                });
                return;
              }
              if (ev.replyToMessageId === targetUserMessageId) {
                evaluateCompletion(ev.message);
              }
            }
          });

          timer = setTimeout(
            () => {
              finish({ ok: false, summary: "Routine turn timed out waiting for completion" });
              if (targetUserMessageId) this.deps.cancelQueuedTurn?.(routine.agentId, targetUserMessageId);
            },
            30 * 60 * 1000,
          );
          timer.unref?.();

          void this.deps
            .sendMessage(
              {
                agentId: routine.agentId,
                prompt,
                attachmentPaths: [],
              },
              { nonInteractive: true, triggerOrigin: "routine" },
            )
            .then((sent) => {
              if (!sent.userMessage?.id) {
                finish({ ok: false, summary: "Routine failed to enqueue message" });
                return;
              }
              targetUserMessageId = sent.userMessage.id;
              if (settled) {
                this.deps.cancelQueuedTurn?.(routine.agentId, targetUserMessageId);
                return;
              }
              if (bufferedCancelledUserMessageIds.has(targetUserMessageId)) {
                finish({ ok: false, summary: "Routine queue item cancelled" });
                return;
              }
              const match = bufferedCompletions.find((c) => c.replyToMessageId === targetUserMessageId);
              if (match) {
                evaluateCompletion(match);
              }
            })
            .catch((sendErr) => {
              finish({
                ok: false,
                summary: sendErr instanceof Error ? sendErr.message.slice(0, 180) : "Routine dispatch failed",
              });
            });
        });
        markStatus(outcome.ok ? "completed" : "error", outcome.summary);
      }
    } catch (err) {
      markStatus("error", err instanceof Error ? err.message.slice(0, 180) : "Routine failed");
    }
  }

  exportRoutinesIcsCalendar(agentId?: string): string {
    const agents = this.deps.db.listAgents();
    const routines = agentId
      ? this.deps.db.listRoutines(agentId)
      : agents.flatMap((a) => this.deps.db.listRoutines(a.id));
    return generateRoutinesIcsCalendar(routines, agents, this.deps.db.getServerSettings().timezone);
  }

  listRoutineFlowLinks(routineId?: string): RoutineFlowLink[] {
    return this.deps.db.listRoutineFlowLinks(routineId);
  }

  createRoutineFlowLink(input: CreateRoutineFlowLinkInput): RoutineFlowLink {
    return this.deps.db.createRoutineFlowLink(input);
  }

  deleteRoutineFlowLink(id: string): boolean {
    return this.deps.db.deleteRoutineFlowLink(id);
  }

  // ---- Agent Waits ----

  listAgentWaits(agentId?: string): AgentWait[] {
    return this.deps.db.listAgentWaits(agentId);
  }

  createAgentWait(input: CreateAgentWaitInput): AgentWait {
    const wait = this.deps.db.createAgentWait(input);
    this.deps.emit({ type: "wait.upserted", wait });
    return wait;
  }

  closeAgentWait(id: string, status: "closed" | "cancelled" = "closed"): AgentWait | null {
    const updated = this.deps.db.closeAgentWait(id, status);
    if (updated) {
      this.deps.emit({ type: "wait.upserted", wait: updated });
    }
    return updated;
  }

  recoverOpenAgentWaits(): AgentWait[] {
    const openWaits = this.deps.db.listOpenAgentWaits();
    for (const wait of openWaits) {
      this.deps.emit({ type: "wait.upserted", wait });
    }
    return openWaits;
  }

  expireStaleAgentWaits(now: Date = new Date(), maxAgeMs = this.deps.staleWaitMaxAgeMs): AgentWait[] {
    const expired = this.deps.db.expireStaleOpenWaits(maxAgeMs, now);
    for (const wait of expired) {
      this.deps.emit({ type: "wait.upserted", wait });
    }
    return expired;
  }

  // ---- Webhooks ----

  listWebhooks(): WebhookRoute[] {
    return this.deps.db.listWebhooks();
  }

  createWebhook(input: CreateWebhookInput): WebhookRoute {
    return this.deps.db.createWebhook(input);
  }

  deleteWebhook(id: string): boolean {
    return this.deps.db.deleteWebhook(id);
  }

  #pruneWebhookReplayCache(nowMs: number): void {
    for (const [key, expiresAt] of this.webhookReplayCache.entries()) {
      if (expiresAt <= nowMs) {
        this.webhookReplayCache.delete(key);
      }
    }
    if (this.webhookReplayCache.size > 2_000) {
      const overflow = this.webhookReplayCache.size - 2_000;
      let removed = 0;
      for (const key of this.webhookReplayCache.keys()) {
        this.webhookReplayCache.delete(key);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }

  async triggerWebhookBySlug(
    slug: string,
    providedSecret: string | null,
    payloadText: string,
    verification?: {
      rawBody?: string;
      webhookId?: string | null;
      webhookTimestamp?: string | null;
      webhookSignature?: string | null;
      hmacSignature?: string | null;
    },
  ): Promise<{ ok: boolean; message: string }> {
    const hook = this.deps.db.getWebhookBySlug(slug);
    if (!hook?.enabled) {
      return { ok: false, message: "Webhook not found or disabled" };
    }
    const expectedSecret = hook.secret.trim();
    const candidateSecret = providedSecret?.trim() ?? "";
    const hash = (value: string) => createHash("sha256").update(value, "utf8").digest();

    let authorized = false;
    let standardWebhookId: string | null = null;
    if (
      expectedSecret &&
      verification?.webhookSignature &&
      verification.webhookId &&
      verification.webhookTimestamp
    ) {
      // Standard Webhooks verification: v1,<base64_hmac_sha256> over `${id}.${timestamp}.${rawBody}`
      const tsNum = Number(verification.webhookTimestamp);
      const nowSec = Math.floor(Date.now() / 1000);
      if (Number.isFinite(tsNum) && Math.abs(nowSec - tsNum) <= 300) {
        const keyBytes = expectedSecret.startsWith("whsec_")
          ? Buffer.from(expectedSecret.slice(6), "base64")
          : Buffer.from(expectedSecret, "utf8");
        const signedPayload = `${verification.webhookId}.${verification.webhookTimestamp}.${verification.rawBody ?? payloadText}`;
        const expectedB64 = createHmac("sha256", keyBytes).update(signedPayload, "utf8").digest("base64");
        for (const token of verification.webhookSignature.split(/\s+/)) {
          const [version, sig] = token.split(",");
          if (version === "v1" && sig && timingSafeEqual(hash(expectedB64), hash(sig))) {
            authorized = true;
            standardWebhookId = verification.webhookId.trim();
            break;
          }
        }
      }
    } else if (expectedSecret && verification?.hmacSignature) {
      const providedHex = verification.hmacSignature
        .trim()
        .replace(/^sha256=/i, "")
        .toLowerCase();
      const expectedHex = createHmac("sha256", Buffer.from(expectedSecret, "utf8"))
        .update(verification.rawBody ?? payloadText, "utf8")
        .digest("hex");
      if (providedHex && timingSafeEqual(hash(expectedHex), hash(providedHex))) {
        authorized = true;
      }
    } else if (
      expectedSecret &&
      candidateSecret &&
      timingSafeEqual(hash(expectedSecret), hash(candidateSecret))
    ) {
      authorized = true;
    }

    if (!authorized) {
      return { ok: false, message: "Invalid webhook secret" };
    }

    if (this.deps.isEstopEngaged?.()) {
      this.deps.db.appendAuditLog({
        actor: "webhook",
        category: "security",
        action: "webhook.blocked_estop",
        detail: `Webhook "${hook.name}" (${hook.slug}) blocked by Emergency Stop (ESTOP) without consuming replay ID.`,
      });
      return {
        ok: false,
        message: "Emergency Stop (ESTOP) is active; webhook blocked without consuming replay ID.",
      };
    }

    if (standardWebhookId) {
      const nowMs = Date.now();
      this.#pruneWebhookReplayCache(nowMs);
      const replayKey = `${hook.id}:${standardWebhookId}:${verification?.webhookTimestamp ?? ""}`;
      const existingExpiry = this.webhookReplayCache.get(replayKey);
      if (existingExpiry && existingExpiry > nowMs) {
        return { ok: false, message: "Duplicate webhook delivery rejected (replay detected)" };
      }
      this.webhookReplayCache.set(replayKey, nowMs + 310_000);
    }

    this.deps.db.recordWebhookTrigger(hook.id);
    const rendered = hook.promptTemplate.replaceAll("{{payload}}", payloadText);
    this.deps.onHeartbeatEvent?.("webhook.received", {
      sourceId: hook.slug,
      summary: `Webhook "${hook.name}" received payload`,
      payload: { webhookId: hook.id, slug: hook.slug, targetType: hook.targetType, targetId: hook.targetId },
    });

    if (hook.targetType === "agent") {
      await this.deps.sendMessage(
        {
          agentId: hook.targetId,
          prompt: `[Webhook: ${hook.name}]\n${rendered}`,
          attachmentPaths: [],
        },
        { nonInteractive: true, triggerOrigin: "webhook" },
      );
      return { ok: true, message: "Dispatched to agent queue" };
    }

    if (hook.targetType === "channel") {
      await this.deps.sendChannelMessage(
        {
          channelId: hook.targetId,
          senderType: "system",
          senderId: `webhook:${hook.slug}`,
          senderName: `Webhook (${hook.name})`,
          content: rendered,
          attachmentPaths: [],
        },
        { nonInteractive: true },
      );
      return { ok: true, message: "Posted to shared channel" };
    }

    if (hook.targetType === "workflow") {
      const workflowInput = hook.promptTemplate.trim() ? rendered : payloadText;
      try {
        await this.deps.runWorkflow(hook.targetId, workflowInput, "webhook");
        return { ok: true, message: "Started workflow run" };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to start workflow run";
        this.deps.db.appendAuditLog({
          actor: `webhook:${hook.slug}`,
          category: "tool",
          action: "Webhook Workflow Blocked",
          detail: `Webhook "${hook.name}" failed to start workflow "${hook.targetId}": ${msg}`,
        });
        return { ok: false, message: msg };
      }
    }

    return { ok: false, message: "Unknown webhook target type" };
  }

  // ---- DAG Workflows ----

  listWorkflows(): Workflow[] {
    return this.deps.db.listWorkflows();
  }

  createWorkflow(input: CreateWorkflowInput): Workflow {
    return this.deps.db.createWorkflow(input);
  }

  updateWorkflow(input: UpdateWorkflowInput): Workflow | null {
    return this.deps.db.updateWorkflow(input);
  }

  deleteWorkflow(id: string): boolean {
    const prefix = `${id}:`;
    for (const key of this.lastWorkflowCronMinuteKey.keys()) {
      if (key.startsWith(prefix)) {
        this.lastWorkflowCronMinuteKey.delete(key);
      }
    }
    return this.deps.db.deleteWorkflow(id);
  }

  listWorkflowRuns(workflowId?: string): WorkflowRun[] {
    return this.deps.db.listWorkflowRuns(workflowId);
  }

  async tickScheduledWorkflows(now: Date = new Date()): Promise<number> {
    if (this.deps.isDisposed()) return 0;
    if (this.deps.isEstopEngaged?.()) return 0;
    // Record gaps for operators without replaying missed external side effects,
    // especially after a deliberate emergency stop.
    const cursor = "workflow_last_checked_minute";
    const minute = Math.floor(now.getTime() / 60000);
    const last = Number(this.deps.db.getSetting(cursor));
    if (last > 0 && minute > last + 1) {
      this.deps.db.appendAuditLog({
        actor: "scheduler",
        category: "tool",
        action: "Workflow schedule gap",
        detail: `Missed ${minute - last - 1} minute(s) from ${new Date((last + 1) * 60000).toISOString()} to ${new Date(minute * 60000).toISOString()} (exclusive). No automatic replay.`,
      });
    }
    if (minute !== last) this.deps.db.setSetting(cursor, String(minute));
    const minuteKey = String(Math.floor(now.getTime() / 60_000));
    if (this.lastWorkflowCronMinuteKey.size > 256) {
      for (const [key, storedMinute] of this.lastWorkflowCronMinuteKey.entries()) {
        if (storedMinute !== minuteKey) {
          this.lastWorkflowCronMinuteKey.delete(key);
        }
      }
    }
    const timeZone = this.deps.db.getServerSettings().timezone;
    const workflows = this.deps.db.listWorkflows();
    let triggeredCount = 0;

    for (const wf of workflows) {
      const triggerNodes = wf.nodes.filter(
        (node) => node.kind === "trigger" && Boolean(node.scheduleCron?.trim()),
      );
      if (triggerNodes.length === 0) continue;

      const hasActiveRun = this.deps.db.listWorkflowRuns(wf.id).some((run) => run.status === "running");
      if (hasActiveRun) continue;

      for (const node of triggerNodes) {
        const expr = node.scheduleCron?.trim() ?? "";
        if (!isValidCronExpression(expr) || !matchesCron(expr, now, timeZone)) continue;
        const dedupeKey = `${wf.id}:${node.id}`;
        const scheduleSlot = `${node.id}:${minuteKey}`;
        if (
          this.lastWorkflowCronMinuteKey.get(dedupeKey) === minuteKey ||
          this.deps.db.hasScheduleSlot(wf.id, scheduleSlot)
        )
          continue;
        this.lastWorkflowCronMinuteKey.set(dedupeKey, minuteKey);
        try {
          await this.deps.runWorkflow(
            wf.id,
            node.promptTemplate.trim() || `Scheduled cron run (${expr})`,
            "schedule",
            { triggerNodeId: node.id, scheduleSlot },
          );
          triggeredCount += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Failed to start scheduled workflow";
          this.deps.db.appendAuditLog({
            actor: "scheduler",
            category: "tool",
            action: "Scheduled Workflow Blocked",
            detail: `Cron trigger "${node.title || node.id}" (${expr}) for workflow "${wf.name}" failed: ${msg}`,
          });
        }
      }
    }

    return triggeredCount;
  }

  #resolveAndValidateWorkflowAgents(wf: Workflow): {
    fallbackAgentId: string;
    involvedAgentIds: Set<string>;
  } {
    const fallbackAgentId =
      wf.steps[0]?.agentId ??
      wf.nodes.find((n) => n.agentId)?.agentId ??
      this.deps.db.listAgents()[0]?.id ??
      "default";

    const involvedAgentIds = new Set<string>([fallbackAgentId]);
    const agentsRequiringPermission = new Set<string>();
    for (const n of wf.nodes) {
      if (n.agentId) {
        involvedAgentIds.add(n.agentId);
        agentsRequiringPermission.add(n.agentId);
      } else if (n.kind === "agent" || n.kind === "approval") {
        agentsRequiringPermission.add(fallbackAgentId);
      }
    }
    for (const s of wf.steps) {
      if (s.agentId) {
        involvedAgentIds.add(s.agentId);
        agentsRequiringPermission.add(s.agentId);
      }
    }

    for (const agentId of agentsRequiringPermission) {
      const agent = this.deps.db.getAgent(agentId);
      if (agent && !agent.allowAutomation) {
        throw new Error(
          `Agent "${agent.name}" has automation disabled (allowAutomation=false). Enable "Allow Automation" before running workflow "${wf.name}".`,
        );
      }
    }

    return { fallbackAgentId, involvedAgentIds };
  }

  async runWorkflow(
    workflowId: string,
    initialInput: string,
    triggeredBy: "manual" | "schedule" | "webhook" = "manual",
    trigger?: { triggerNodeId: string; scheduleSlot: string },
  ): Promise<WorkflowRun> {
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before running workflows.");
    }
    const wf = this.deps.db.getWorkflow(workflowId);
    if (!wf) throw new Error(`Workflow "${workflowId}" not found`);

    const wfBudget = wf.budgetUsd ?? 0;
    if (wfBudget > 0 && this.deps.db.getServerSettings().budgetHardStopEnabled) {
      const wfSpend = this.deps.db.getWorkflowSpendMap()[wf.id] ?? 0;
      if (wfSpend >= wfBudget) {
        throw new Error(
          `Workflow "${wf.name}" budget hard-stop reached ($${wfSpend.toFixed(4)} / $${wfBudget.toFixed(2)}).`,
        );
      }
    }

    const { fallbackAgentId, involvedAgentIds } = this.#resolveAndValidateWorkflowAgents(wf);

    const initialStepResults: WorkflowStepResult[] =
      wf.nodes.length > 0
        ? wf.nodes.map((n) => ({
            stepId: n.id,
            stepName: n.title,
            agentId: n.agentId ?? fallbackAgentId,
            status: "pending",
            output: "",
            startedAt: null,
            completedAt: null,
          }))
        : wf.steps.map((s) => ({
            stepId: s.id,
            stepName: s.name,
            agentId: s.agentId,
            status: "pending",
            output: "",
            startedAt: null,
            completedAt: null,
          }));

    const run = this.deps.db.createWorkflowRun(wf.id, initialInput, initialStepResults, triggeredBy, {
      wf,
      ...trigger,
    });
    this.deps.emit({ type: "workflow.run.updated", run });

    this.#launchWorkflowExecution({
      wf,
      run,
      triggerNodeId: trigger?.triggerNodeId,
      initialInput,
      fallbackAgentId,
      involvedAgentIds,
      initialStepResults,
    });

    return run;
  }

  async reconcileDeliveries() {
    if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) return;
    for (const { id } of this.deps.db.pendingWorkflowDeliveries()) {
      if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) break;
      const run = this.deps.db.getWorkflowRun(id);
      const pending = run?.stepResults.find((s) => s.sideEffectStatus === "pending");
      if (!run || !pending?.deliveryKey || this.activeWorkflowRuns.has(id)) continue;
      const delivery = this.deps.db.findOutboundByKey(pending.deliveryKey);
      if (!delivery) {
        // Guard against permanent stall if the outbound delivery record was pruned.
        const stamp = new Date().toISOString();
        pending.sideEffectStatus = "uncertain";
        pending.status = "failed";
        pending.output =
          pending.output ||
          "Outbound delivery record is missing or expired; verify the destination before retrying.";
        pending.completedAt = stamp;
        const updated = this.deps.db.updateWorkflowRun(id, "failed", run.stepResults, stamp);
        if (updated) this.deps.emit({ type: "workflow.run.updated", run: updated });
        continue;
      }
      if (delivery.id !== pending.deliveryId || delivery.status === "pending") continue;
      const failed = delivery.status === "failed" || delivery.status === "uncertain";
      const stamp = new Date().toISOString();
      pending.sideEffectStatus = failed ? "uncertain" : "confirmed";
      pending.status = failed ? "failed" : "completed";
      pending.completedAt = stamp;
      const finished = run.stepResults.every((s) => s.status === "completed");
      const updated = this.deps.db.updateWorkflowRun(
        id,
        failed ? "failed" : finished ? "completed" : "interrupted",
        run.stepResults,
        failed || finished ? stamp : null,
      );
      if (updated) this.deps.emit({ type: "workflow.run.updated", run: updated });
      if (!failed && !finished) {
        try {
          await this.resumeWorkflowRun(id);
        } catch (err) {
          console.warn(
            `[SapBot] Failed to auto-resume workflow run "${id}" after delivery confirmation:`,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }
  }

  async resumeWorkflowRun(runId: string, options?: Partial<ResumeWorkflowRunInput>): Promise<WorkflowRun> {
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before resuming workflows.");
    }
    const existingRun = this.deps.db.getWorkflowRun(runId);
    if (!existingRun) {
      throw new Error(`Workflow run "${runId}" not found`);
    }
    if (existingRun.stepResults.some((step) => step.sideEffectStatus === "pending"))
      throw new Error("Waiting for delivery");
    if (existingRun.status !== "interrupted" && existingRun.status !== "failed") {
      throw new Error(
        `Workflow run "${runId}" cannot be resumed because its status is "${existingRun.status}" (expected "interrupted" or "failed").`,
      );
    }
    if (this.activeWorkflowRuns.has(runId)) {
      throw new Error(`Workflow run "${runId}" is already running.`);
    }

    const snapshot = this.deps.db.getRunSnapshot(runId);
    const wf = snapshot?.wf ?? this.deps.db.getWorkflow(existingRun.workflowId);
    if (!wf) {
      throw new Error(`Workflow "${existingRun.workflowId}" not found`);
    }

    const confirmUncertain = Boolean(options?.confirmUncertainSideEffects);
    const rerunUncertainIds = new Set(options?.rerunUncertainStepIds ?? []);
    const retryFailedStepIds = [...new Set(options?.retryFailedStepIds ?? [])];
    const nodeKindById = new Map(wf.nodes.map((n) => [n.id, n.kind] as const));
    const failedStepIds = new Set(
      existingRun.stepResults.filter((step) => step.status === "failed").map((step) => step.stepId),
    );

    if (retryFailedStepIds.length > 0) {
      if (existingRun.status !== "failed") {
        throw new Error(
          `Workflow run "${runId}" can retry selected failed steps only when its status is "failed".`,
        );
      }
      const unknownRetryIds = retryFailedStepIds.filter((stepId) => !failedStepIds.has(stepId));
      if (unknownRetryIds.length > 0) {
        throw new Error(
          `Cannot retry step(s) that are not failed in this run: ${unknownRetryIds.join(", ")}`,
        );
      }
    }

    const isSafeKind = (stepId: string): boolean => {
      const kind = nodeKindById.get(stepId);
      return (
        kind === "trigger" ||
        kind === "prompt" ||
        kind === "condition" ||
        kind === "note" ||
        kind === "approval"
      );
    };

    const unconfirmedUncertainSteps = existingRun.stepResults.filter((step) => {
      const retryingFailed =
        step.status === "failed" && shouldRetryFailedWorkflowStep(step.stepId, retryFailedStepIds);
      if (step.status !== "interrupted" && !retryingFailed) return false;
      if (isSafeKind(step.stepId)) return false;
      if (step.sideEffectStatus === "none" || step.sideEffectStatus === "confirmed") {
        return false;
      }
      if (step.deliveryKey && this.deps.db.hasDeliveredOutboundByDeliveryKey(step.deliveryKey)) {
        return false;
      }
      if (!workflowStepHasUncertainSideEffects(step) && step.status === "failed") {
        return false;
      }
      return !confirmUncertain && !rerunUncertainIds.has(step.stepId);
    });

    if (unconfirmedUncertainSteps.length > 0) {
      const names = unconfirmedUncertainSteps.map((s) => `${s.stepName} (${s.stepId})`).join(", ");
      const failedRetry = unconfirmedUncertainSteps.some((step) => step.status === "failed");
      throw new Error(
        failedRetry
          ? `Cannot retry workflow run without explicit owner confirmation for failed step(s) with uncertain side effects: ${names}`
          : `Cannot resume workflow run without explicit owner confirmation for interrupted step(s) with uncertain side effects: ${names}`,
      );
    }

    const { fallbackAgentId, involvedAgentIds } = this.#resolveAndValidateWorkflowAgents(wf);

    const resumedRun =
      this.deps.db.updateWorkflowRun(runId, "running", existingRun.stepResults, null) ?? existingRun;
    this.deps.emit({ type: "workflow.run.updated", run: resumedRun });

    this.#launchWorkflowExecution({
      wf,
      run: resumedRun,
      triggerNodeId: snapshot?.triggerNodeId,
      initialInput: existingRun.input,
      fallbackAgentId,
      involvedAgentIds,
      initialStepResults: existingRun.stepResults,
      previousResults: existingRun.stepResults,
      confirmUncertainSideEffects: confirmUncertain,
      rerunUncertainStepIds: [...rerunUncertainIds],
      retryFailedStepIds,
    });

    return resumedRun;
  }

  async resolveWorkflowApproval(runId: string, input: ResolveWorkflowApprovalInput): Promise<WorkflowRun> {
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before resolving workflow approvals.");
    }
    const existingRun = this.deps.db.getWorkflowRun(runId);
    if (!existingRun) {
      throw new Error(`Workflow run "${runId}" not found`);
    }
    if (existingRun.status !== "waiting_approval") {
      throw new Error(
        `Workflow run "${runId}" is not waiting for approval (current status: "${existingRun.status}").`,
      );
    }
    if (this.activeWorkflowRuns.has(runId)) {
      throw new Error(`Workflow run "${runId}" is already running.`);
    }

    const now = new Date().toISOString();
    const note = input.note?.trim() || null;
    const targetStepId =
      existingRun.pendingApprovalNodeId ??
      existingRun.stepResults.find((s) => s.status === "waiting_approval")?.stepId ??
      null;

    const updatedSteps: WorkflowStepResult[] = existingRun.stepResults.map((step) => {
      if (step.status !== "waiting_approval" && step.stepId !== targetStepId) {
        return step;
      }
      if (input.approved) {
        const approvalSummary = note ? `Approved by owner: ${note}` : "Approved by owner.";
        return {
          ...step,
          status: "completed" as const,
          sideEffectStatus: "confirmed" as const,
          forwardedOutput: step.forwardedOutput ?? step.output,
          output: approvalSummary,
          completedAt: now,
        };
      }
      return {
        ...step,
        status: "failed" as const,
        sideEffectStatus: "none" as const,
        output: note ? `Rejected by owner: ${note}` : "Rejected by owner.",
        completedAt: now,
      };
    });

    if (!input.approved) {
      const rejectedRun =
        this.deps.db.updateWorkflowRun(runId, "failed", updatedSteps, now, {
          suspendedAt: null,
          pendingApprovalNodeId: null,
          approvalPrompt: existingRun.approvalPrompt ?? null,
          approvalNote: note,
        }) ?? existingRun;
      this.deps.emit({ type: "workflow.run.updated", run: rejectedRun });
      return rejectedRun;
    }

    const snapshot = this.deps.db.getRunSnapshot(runId);
    const wf = snapshot?.wf ?? this.deps.db.getWorkflow(existingRun.workflowId);
    if (!wf) {
      throw new Error(`Workflow "${existingRun.workflowId}" not found`);
    }
    const { fallbackAgentId, involvedAgentIds } = this.#resolveAndValidateWorkflowAgents(wf);

    const resumedRun =
      this.deps.db.updateWorkflowRun(runId, "running", updatedSteps, null, {
        suspendedAt: null,
        pendingApprovalNodeId: null,
        approvalPrompt: existingRun.approvalPrompt ?? null,
        approvalNote: note,
      }) ?? existingRun;
    this.deps.emit({ type: "workflow.run.updated", run: resumedRun });

    this.#launchWorkflowExecution({
      wf,
      run: resumedRun,
      triggerNodeId: snapshot?.triggerNodeId,
      initialInput: existingRun.input,
      fallbackAgentId,
      involvedAgentIds,
      initialStepResults: updatedSteps,
      previousResults: updatedSteps,
    });

    return resumedRun;
  }

  #launchWorkflowExecution(params: {
    triggerNodeId?: string;
    wf: Workflow;
    run: WorkflowRun;
    initialInput: string;
    fallbackAgentId: string;
    involvedAgentIds: Set<string>;
    initialStepResults: WorkflowStepResult[];
    previousResults?: WorkflowStepResult[];
    confirmUncertainSideEffects?: boolean;
    rerunUncertainStepIds?: readonly string[];
    retryFailedStepIds?: readonly string[];
  }): void {
    const {
      wf,
      run,
      initialInput,
      fallbackAgentId,
      involvedAgentIds,
      initialStepResults,
      previousResults,
      confirmUncertainSideEffects,
      rerunUncertainStepIds,
      retryFailedStepIds,
    } = params;

    const workflowController = new AbortController();
    this.activeWorkflowRuns.set(run.id, { controller: workflowController, agentIds: involvedAgentIds });

    void (async () => {
      let latestStepResults = initialStepResults.map((step) => ({ ...step }));
      const self = this;
      try {
        const outcome = await executeWorkflowGraph(wf, initialInput, fallbackAgentId, {
          signal: workflowController.signal,
          runId: run.id,
          triggerNodeId: params.triggerNodeId,
          previousResults,
          confirmUncertainSideEffects,
          rerunUncertainStepIds,
          retryFailedStepIds,
          hasCompletedDelivery: (deliveryKey) => this.deps.db.hasDeliveredOutboundByDeliveryKey(deliveryKey),
          runAgentPrompt: ({ agentId, prompt, overrideProviderId, overrideModel, signal }) =>
            this.deps.runQuickPrompt(agentId, prompt, [], {
              overrideProviderId,
              overrideModel,
              signal: signal ?? workflowController.signal,
              nonInteractive: true,
              triggerOrigin: "workflow",
              workflowId: wf.id,
            }),
          runSubworkflow: async function runNestedSubworkflow({
            workflowId: subId,
            input: subInput,
            depth,
            ancestorWorkflowIds,
            signal,
          }) {
            const subWf = self.deps.db.getWorkflow(subId);
            if (!subWf) throw new Error(`Subworkflow "${subId}" not found.`);
            const { fallbackAgentId: subFallback } = self.#resolveAndValidateWorkflowAgents(subWf);
            const subOutcome = await executeWorkflowGraph(subWf, subInput, subFallback, {
              signal: signal ?? workflowController.signal,
              subworkflowDepth: depth,
              ancestorWorkflowIds,
              runAgentPrompt: ({ agentId, prompt, overrideProviderId, overrideModel, signal: subSig }) =>
                self.deps.runQuickPrompt(agentId, prompt, [], {
                  overrideProviderId,
                  overrideModel,
                  signal: subSig ?? workflowController.signal,
                  nonInteractive: true,
                  triggerOrigin: "workflow",
                  workflowId: subWf.id,
                }),
              runSubworkflow: runNestedSubworkflow,
              requestApproval: async ({ workflowName, nodeTitle, previewText, agentId, signal: appSig }) => {
                const targetAgent = self.deps.db.getAgent(agentId) ?? self.deps.db.listAgents()[0];
                if (!targetAgent) return false;
                const res = await self.deps.interactions.acknowledgeRequest({
                  agentId: targetAgent.id,
                  threadId: targetAgent.activeThreadId ?? `wf-${run.id}`,
                  messageId: `wf-msg-${randomUUID()}`,
                  title: `Workflow Approval: ${workflowName} (${nodeTitle})`,
                  summary: previewText.slice(0, 1000),
                  confirmLabel: "Approve & Continue",
                  cancelLabel: "Reject Workflow",
                  signal: appSig ?? workflowController.signal,
                });
                return res.confirmed;
              },
              deliverOutput: async ({
                targetType,
                targetId,
                content,
                stepId,
                deliveryKey,
                signal: delSig,
              }) => {
                if (!targetId || targetType === "none") return;
                const key =
                  deliveryKey ||
                  (stepId ? `wf:${run.id}:sub:${subWf.id}:step:${stepId}` : `wf:${run.id}:sub:${subWf.id}`);
                if (self.deps.db.hasDeliveredOutboundByDeliveryKey(key)) {
                  return;
                }
                return self.deps.deliverOrEnqueueOutbound({
                  signal: delSig,
                  targetType,
                  targetId,
                  payload: {
                    workflowId: subWf.id,
                    workflowRunId: run.id,
                    workflowStepId: stepId ?? null,
                    deliveryKey: key,
                    workflowName: subWf.name,
                    senderId: `workflow:${subWf.id}`,
                    senderName: `Workflow (${subWf.name})`,
                    content,
                  },
                });
              },
              onProgress: () => {},
            });
            if (subOutcome.status !== "completed") {
              throw new Error(`Subworkflow "${subWf.name}" ended with status "${subOutcome.status}".`);
            }
            return subOutcome.finalOutput;
          },
          requestApproval: async ({ workflowName, nodeTitle, previewText, agentId, signal }) => {
            const targetAgent = this.deps.db.getAgent(agentId) ?? this.deps.db.listAgents()[0];
            if (!targetAgent) return false;
            const res = await this.deps.interactions.acknowledgeRequest({
              agentId: targetAgent.id,
              threadId: targetAgent.activeThreadId ?? `wf-${run.id}`,
              messageId: `wf-msg-${randomUUID()}`,
              title: `Workflow Approval: ${workflowName} (${nodeTitle})`,
              summary: previewText.slice(0, 1000),
              confirmLabel: "Approve & Continue",
              cancelLabel: "Reject Workflow",
              signal: signal ?? workflowController.signal,
            });
            return res.confirmed;
          },
          deliverOutput: async ({ targetType, targetId, content, stepId, deliveryKey, signal }) => {
            if (!targetId || targetType === "none") return;
            const key = deliveryKey || (stepId ? `wf:${run.id}:step:${stepId}` : `wf:${run.id}`);
            if (this.deps.db.hasDeliveredOutboundByDeliveryKey(key)) {
              return;
            }
            return this.deps.deliverOrEnqueueOutbound({
              signal,
              targetType,
              targetId,
              payload: {
                workflowId: wf.id,
                workflowRunId: run.id,
                workflowStepId: stepId ?? null,
                deliveryKey: key,
                workflowName: wf.name,
                senderId: `workflow:${wf.id}`,
                senderName: `Workflow (${wf.name})`,
                content,
              },
            });
          },
          onProgress: (results) => {
            if (this.deps.isDisposed()) return;
            latestStepResults = results.map((step) => ({ ...step }));
            const mid = this.deps.db.updateWorkflowRun(run.id, "running", latestStepResults);
            if (mid) this.deps.emit({ type: "workflow.run.updated", run: mid });
          },
        });

        if (this.deps.isDisposed()) return;
        const nowIso = new Date().toISOString();
        const finalRun =
          outcome.status === "waiting_approval"
            ? this.deps.db.updateWorkflowRun(run.id, "waiting_approval", outcome.results, null, {
                suspendedAt: nowIso,
                pendingApprovalNodeId: outcome.pendingApprovalNodeId ?? null,
                approvalPrompt: outcome.approvalPrompt ?? null,
                approvalNote: null,
              })
            : this.deps.db.updateWorkflowRun(
                run.id,
                outcome.status,
                outcome.results,
                outcome.status === "interrupted" ? null : nowIso,
              );
        if (finalRun) this.deps.emit({ type: "workflow.run.updated", run: finalRun });
        if (outcome.status === "completed") {
          this.deps.onHeartbeatEvent?.("workflow.completed", {
            sourceId: wf.id,
            summary: `Workflow "${wf.name}" completed (${outcome.results.length} step(s))`,
            payload: {
              workflowId: wf.id,
              workflowName: wf.name,
              runId: run.id,
              finalOutputPreview: outcome.finalOutput.slice(0, 500),
            },
          });
        }
      } catch (err) {
        if (this.deps.isDisposed()) return;
        const errMsg = err instanceof Error ? err.message : "Workflow execution failed unexpectedly";
        const now = new Date().toISOString();
        const recoveredSteps = latestStepResults.map((step) =>
          step.status === "running"
            ? { ...step, status: "failed" as const, output: step.output || errMsg, completedAt: now }
            : step,
        );
        const failedRun = this.deps.db.updateWorkflowRun(run.id, "failed", recoveredSteps, now);
        if (failedRun) this.deps.emit({ type: "workflow.run.updated", run: failedRun });
      } finally {
        this.activeWorkflowRuns.delete(run.id);
      }
    })();
  }
}
