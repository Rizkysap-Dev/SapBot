import { createHash, randomUUID } from "node:crypto";
import { readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type Agent,
  type AgentMailItem,
  type AttachmentRef,
  isAutonomousPermissionMode,
  type Message,
  type MessageBlock,
  type ProviderDescriptor,
  type QueueItem,
  resolveEffectiveTurnAgent,
  type SendAgentMailInput,
  type SendMessageInput,
  SendMessageInputSchema,
  type ServerSettings,
  type SkillSummary,
  type Thread,
  type ToolCallRecord,
  type WsServerEvent,
} from "@sapbot/contracts";
import { z } from "zod";
import { clearConfirmedProviderAuth } from "../providers/auth-confirmation-store.js";
import type { ProviderDriver, TurnHistoryEntry } from "../providers/driver.js";

/**
 * Ensures text resumed after a tool-call boundary does not glue directly onto
 * sentence punctuation or words from the pre-tool text block (e.g. `SapBot.Konfirmasi`).
 */
export function resolveTextDeltaAfterToolBoundary(
  existingText: string,
  incomingDelta: string,
  hadToolCallSinceText: boolean,
): string {
  if (
    !hadToolCallSinceText ||
    existingText.length === 0 ||
    incomingDelta.length === 0 ||
    /\s$/.test(existingText) ||
    /^\s/.test(incomingDelta)
  ) {
    return incomingDelta;
  }
  return `\n\n${incomingDelta}`;
}

import { estimateTextTokens } from "../providers/history-window.js";
import { pruneTurnHistoryForContext } from "../providers/loop-guard.js";
import type { ProviderRegistry } from "../providers/registry.js";
import type { MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import type { LifecycleHookRegistry } from "../services/plugin-hooks.js";
import { formatUserErrorWithReference } from "../services/user-errors.js";
import { estimateModelCostUsd } from "../storage/account-pool-store.js";
import type { SapBotDatabase } from "../storage/database.js";
import { resolveAgentByIdOrName } from "../tools/builtin-collab-tools.js";
import type { SapBotToolEngine } from "../tools/builtin-tools.js";
import type { DelegateToAgentInput, DelegateToAgentResult, DelegationTrace } from "../tools/builtin-types.js";
import type { ShadowCheckpointManager } from "../tools/checkpoint-manager.js";
import type { InteractionManager } from "../tools/interaction-manager.js";
import type { McpBridgeServer } from "../tools/mcp-bridge-server.js";
import { extractMcpServerPermissionScope, isReadOnlyMcpToolName } from "../tools/mcp-permission-helpers.js";
import {
  finalizeSubagentWorktree,
  prepareSubagentWorktree,
  type SubagentWorktreeFinalizeResult,
  type SubagentWorktreeHandle,
} from "../tools/subagent-worktree.js";
import {
  assertSafeSystemAttachmentPaths,
  classifyToolActionCategories,
  validateStagedAttachmentInput,
} from "../tools/tool-security.js";
import {
  type PreloadedSkillEntry,
  selectRelevantSkillsAndPreload,
  type WorkspaceManager,
} from "../workspace/workspace-manager.js";
import { evaluateThreeLevelBudgets, type ThreeLevelBudgetAlert } from "./budget-guard.js";

export interface SendMessageResult {
  agent: Agent;
  thread: Thread;
  userMessage: Message;
  queued: boolean;
}

const QueuedContext = SendMessageInputSchema.pick({
  voiceTurn: true,
  overrideProviderId: true,
  overrideModel: true,
  overrideReasoningEffort: true,
}).extend({
  userMessageId: z.string().min(1),
  trace: z.object({ rootId: z.string().min(1), chain: z.array(z.string().min(1)).min(1).max(3) }).optional(),
  nonInteractive: z.boolean().optional(),
  triggerOrigin: z.enum(["owner", "bridge", "webhook", "routine", "workflow", "remote-desktop"]).optional(),
});

interface PendingSteerItem {
  threadId: string;
  rawPrompt: string;
  prompt: string;
  attachments: AttachmentRef[];
  userMessageId?: string;
  voiceTurn?: boolean;
  overrideProviderId?: string | null;
  overrideModel?: string | null;
  overrideReasoningEffort?: Agent["reasoningEffort"] | null;
  nonInteractive?: boolean;
  triggerOrigin?: MacNodeTriggerOrigin;
}

interface FailoverCandidate {
  providerId: string;
  model: string;
  isBackup: boolean;
}

function guessMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".md") return "text/markdown";
  if (ext === ".json") return "application/json";
  return "application/octet-stream";
}

export async function resolveAttachments(attachmentPaths: string[]): Promise<AttachmentRef[]> {
  const refs: AttachmentRef[] = [];
  for (const filePath of attachmentPaths) {
    const info = await stat(filePath).catch(() => null);
    refs.push({
      id: randomUUID(),
      name: path.basename(filePath),
      path: filePath,
      mimeType: guessMimeType(filePath),
      sizeBytes: info ? Number(info.size) : 0,
    });
  }
  return refs;
}

function buildFailoverCandidates(
  primaryProviderId: string,
  primaryModel: string,
  agentBackups: Array<{ providerId: string; model: string }> | undefined | null,
  serverBackups: Array<{ providerId: string; model: string }> | undefined | null,
  includeBackups: boolean,
): FailoverCandidate[] {
  const seen = new Set<string>([`${primaryProviderId}::${primaryModel}`]);
  const candidates: FailoverCandidate[] = [
    { providerId: primaryProviderId, model: primaryModel, isBackup: false },
  ];
  if (includeBackups) {
    for (const b of [...(agentBackups ?? []), ...(serverBackups ?? [])]) {
      const key = `${b.providerId}::${b.model}`;
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push({ providerId: b.providerId, model: b.model, isBackup: true });
      }
    }
  }
  return candidates;
}

export interface TurnRunnerDeps {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  registry: ProviderRegistry;
  interactions: InteractionManager;
  toolEngine: SapBotToolEngine;
  mcpBridge: McpBridgeServer;
  checkpoints?: ShadowCheckpointManager;
  hooks?: LifecycleHookRegistry;
  emit: (event: WsServerEvent) => void;
  isDisposed: () => boolean;
  isEstopEngaged?: () => boolean;
  createThread: (agentId: string, title?: string) => Thread;
  compactThread: (threadId: string, keepRecentCount?: number, preserveCounter?: boolean) => Thread;
  getConsecutiveCompactions: (threadId: string) => number;
  setConsecutiveCompactions: (threadId: string, count: number) => void;
  cancelBackgroundReview?: (agentId: string) => void;
  runPostTurnMemoryAndSkillReview: (params: {
    agent: Agent;
    threadId?: string;
    channelId?: string;
    prompt: string;
    assistantReply: string;
    toolCalls: readonly ToolCallRecord[];
    serverSettings: ServerSettings;
    preloadedSkills?: readonly PreloadedSkillEntry[];
    availableSkills?: readonly SkillSummary[];
    triggerOrigin?: MacNodeTriggerOrigin;
    nonInteractive?: boolean;
    parentSystemPrompt?: string;
    outcome?: "success" | "failure";
    tokensUsed?: number;
  }) => void;
  runQuickPrompt: TurnRunner["runQuickPrompt"];
  sendAgentMail: (
    input: SendAgentMailInput,
    options?: { triggerOrigin?: MacNodeTriggerOrigin; trace?: DelegationTrace },
  ) => Promise<AgentMailItem>;
}

interface ActiveSteerableRunMeta {
  threadId: string;
  nonInteractive: boolean;
  triggerOrigin: MacNodeTriggerOrigin;
  providerId: string;
  model: string;
  reasoningEffort: Agent["reasoningEffort"];
}

function parseToolArgsRecord(rawArgs: unknown): Record<string, unknown> | undefined {
  if (!rawArgs) return undefined;
  if (typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
    return rawArgs as Record<string, unknown>;
  }
  if (typeof rawArgs === "string") {
    const trimmed = rawArgs.trim();
    if (!trimmed.startsWith("{")) return undefined;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function classifyPotentialSideEffect(toolName: string, rawArgs?: unknown): boolean {
  const args = parseToolArgsRecord(rawArgs);
  const lower = toolName.toLowerCase();
  const browserAction = typeof args?.action === "string" ? args.action.toLowerCase() : "";
  const isReadOnlyBrowser =
    (lower === "browser_action" || lower === "mac_node_browser_action") &&
    (browserAction === "snapshot" ||
      browserAction === "extract_text" ||
      browserAction === "screenshot" ||
      browserAction === "wait" ||
      browserAction === "tabs" ||
      browserAction === "list_tabs" ||
      browserAction === "status");
  const isReadOnlyMcp = lower.startsWith("mcp__") && isReadOnlyMcpToolName(toolName);
  const isReadToolName =
    /^(read|list|get|grep|search|find|inspect|view|fetch_status|memory_search)/i.test(toolName) ||
    isReadOnlyBrowser ||
    isReadOnlyMcp;
  const categories = classifyToolActionCategories({
    toolName,
    toolRisk: isReadToolName ? "read" : "write",
    args,
  });
  return categories.some((category) => category !== "read" && category !== "browser");
}

const MIN_QUOTA_COOLDOWN_SECONDS = 30;
const MAX_QUOTA_COOLDOWN_SECONDS = 14 * 86_400;

/**
 * Extracts a realistic cooldown duration (seconds) from provider rate-limit / quota error text,
 * supporting ISO reset timestamps, composite durations (`131h`, `4h 30m`, `131 jam`), and Retry-After hints.
 */
export function parseQuotaResetSeconds(
  errorMessage: string,
  defaultSeconds = 120,
  nowMs = Date.now(),
): number {
  const clampCooldown = (seconds: number): number =>
    Math.max(MIN_QUOTA_COOLDOWN_SECONDS, Math.min(MAX_QUOTA_COOLDOWN_SECONDS, Math.ceil(seconds)));

  const text = errorMessage.trim();
  if (!text) return defaultSeconds;

  const isoMatch =
    /(?:resets?\s*(?:at|on|after)?|until|available\s*(?:at|after)|retry[-_\s]?at)[:\s=]*([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(?:Z|[+-][0-9]{2}:?[0-9]{2})?)/i.exec(
      text,
    );
  if (isoMatch?.[1]) {
    const parsedMs = Date.parse(isoMatch[1]);
    if (Number.isFinite(parsedMs) && parsedMs > nowMs) {
      return clampCooldown((parsedMs - nowMs) / 1000);
    }
  }

  const durationPhraseMatch =
    /(?:resets?\s*(?:in|after)?|try\s*again\s*in|available\s*(?:in|after)|retry[-_\s]?after|cooldown|quota[^\n.]{0,40}reset)[^0-9a-zA-Z]{0,8}((?:\d+(?:\.\d+)?\s*(?:d|days?|hari|h|hrs?|hours?|jam|m|mins?|minutes?|menit|s|secs?|seconds?|detik)\b[\s,]*)+)/i.exec(
      text,
    ) ??
    /\b(\d+(?:\.\d+)?\s*(?:d|days?|hari|h|hrs?|hours?|jam)\b(?:\s*,?\s*\d+(?:\.\d+)?\s*(?:h|hrs?|hours?|jam|m|mins?|minutes?|menit|s|secs?|seconds?|detik)\b)*)/i.exec(
      text,
    );

  if (durationPhraseMatch?.[1]) {
    let totalSeconds = 0;
    const unitRx =
      /(\d+(?:\.\d+)?)\s*(days?|hari|d|hours?|hrs?|jam|h|minutes?|mins?|menit|m|seconds?|secs?|detik|s)\b/gi;
    let part = unitRx.exec(durationPhraseMatch[1]);
    while (part) {
      const value = Number.parseFloat(part[1] ?? "");
      const unit = (part[2] ?? "").toLowerCase();
      if (Number.isFinite(value) && value > 0) {
        if (unit === "d" || unit.startsWith("day") || unit === "hari") {
          totalSeconds += value * 86_400;
        } else if (unit === "h" || unit.startsWith("hr") || unit.startsWith("hour") || unit === "jam") {
          totalSeconds += value * 3600;
        } else if (unit === "m" || unit.startsWith("min") || unit === "menit") {
          totalSeconds += value * 60;
        } else {
          totalSeconds += value;
        }
      }
      part = unitRx.exec(durationPhraseMatch[1]);
    }
    if (totalSeconds > 0) {
      return clampCooldown(totalSeconds);
    }
  }

  const bareRetryAfter = /retry[-_\s]?after[:\s=]+(\d+)(?!\s*[a-zA-Z])/i.exec(text);
  if (bareRetryAfter?.[1]) {
    const secs = Number.parseInt(bareRetryAfter[1], 10);
    if (Number.isFinite(secs) && secs > 0) {
      return clampCooldown(secs);
    }
  }

  return defaultSeconds;
}

interface ToolDurationTracker {
  beginDirect: () => void;
  endDirect: () => void;
  startTool: (toolCallId: string) => void;
  finishTool: (toolCallId: string) => void;
  finalize: (totalDurationMs: number) => { toolMs: number; llmMs: number };
}

function createToolDurationTracker(): ToolDurationTracker {
  let activeCount = 0;
  let spanStartedAt: number | null = null;
  let accumulatedToolMs = 0;
  const openDirectCount = { count: 0 };
  const openToolIds = new Set<string>();

  const enter = () => {
    if (activeCount === 0) {
      spanStartedAt = Date.now();
    }
    activeCount += 1;
  };

  const leave = () => {
    if (activeCount <= 0) return;
    activeCount -= 1;
    if (activeCount === 0 && spanStartedAt !== null) {
      accumulatedToolMs += Math.max(0, Date.now() - spanStartedAt);
      spanStartedAt = null;
    }
  };

  return {
    beginDirect: () => {
      openDirectCount.count += 1;
      enter();
    },
    endDirect: () => {
      if (openDirectCount.count > 0) {
        openDirectCount.count -= 1;
        leave();
      }
    },
    startTool: (toolCallId: string) => {
      if (!toolCallId || openToolIds.has(toolCallId)) return;
      openToolIds.add(toolCallId);
      enter();
    },
    finishTool: (toolCallId: string) => {
      if (!openToolIds.delete(toolCallId)) return;
      leave();
    },
    finalize: (totalDurationMs: number) => {
      if (activeCount > 0 && spanStartedAt !== null) {
        accumulatedToolMs += Math.max(0, Date.now() - spanStartedAt);
        spanStartedAt = null;
        activeCount = 0;
        openDirectCount.count = 0;
        openToolIds.clear();
      }
      const boundedTotal = Math.max(0, Math.round(totalDurationMs));
      const toolMs = Math.min(boundedTotal, Math.max(0, Math.round(accumulatedToolMs)));
      const llmMs = Math.max(0, boundedTotal - toolMs);
      return { toolMs, llmMs };
    },
  };
}

/**
 * Manages the multi-turn execution loop, agent queues, live steering,
 * account failover/cooldown, context-too-long recovery, quick prompts, and delegation.
 */
export class TurnRunner {
  private readonly deps: TurnRunnerDeps;
  private readonly activeRuns = new Map<string, AbortController>();
  private readonly activeTurnActivity = new Map<
    string,
    {
      runId: string;
      agentId: string;
      agentName: string;
      threadId: string;
      startedAtMs: number;
      lastActivityAtMs: number;
    }
  >();
  private readonly ephemeralRuns = new Map<AbortController, string>();
  private readonly drainingAgents = new Set<string>();
  private readonly activeSteerableRuns = new Map<string, ActiveSteerableRunMeta>();
  private readonly pendingSteers = new Map<string, PendingSteerItem[]>();
  private readonly nonInteractiveQueueItemIds = new Set<string>();
  private readonly queueItemOrigins = new Map<string, MacNodeTriggerOrigin>();
  private readonly queueItemOverrides = new Map<
    string,
    {
      userMessageId?: string;
      trace?: DelegationTrace;
      voiceTurn?: boolean;
      overrideProviderId?: string | null;
      overrideModel?: string | null;
      overrideReasoningEffort?: Agent["reasoningEffort"] | null;
    }
  >();
  private readonly agentTurnTimestamps = new Map<string, number[]>();
  private readonly emittedBudgetAlertKeys = new Set<string>();
  private readonly executionWaiters = new Set<() => void>();
  private readonly reservedAgentIds = new Set<string>();

  constructor(deps: TurnRunnerDeps) {
    this.deps = deps;
  }

  dispose(): void {
    for (const [agentId, controller] of this.activeRuns.entries()) {
      controller.abort();
      this.deps.interactions.cancelAllForAgent(agentId);
    }
    this.activeRuns.clear();
    this.activeTurnActivity.clear();
    for (const controller of this.ephemeralRuns.keys()) {
      controller.abort();
    }
    this.ephemeralRuns.clear();
    this.activeSteerableRuns.clear();
    this.pendingSteers.clear();
    this.nonInteractiveQueueItemIds.clear();
    this.queueItemOrigins.clear();
    this.queueItemOverrides.clear();
    this.agentTurnTimestamps.clear();
    this.notifyExecutionWaiters();
  }

  clearAgentState(agentId: string): void {
    this.agentTurnTimestamps.delete(agentId);
    this.pendingSteers.delete(agentId);
    this.activeSteerableRuns.delete(agentId);
  }

  pruneAgentTurnTimestamps(cutoffMs: number): void {
    for (const [agentId, list] of this.agentTurnTimestamps.entries()) {
      const kept = list.filter((ts) => ts >= cutoffMs);
      if (kept.length === 0) {
        this.agentTurnTimestamps.delete(agentId);
      } else if (kept.length !== list.length) {
        this.agentTurnTimestamps.set(agentId, kept);
      }
    }
  }

  get busy() {
    return (
      this.activeRuns.size > 0 ||
      this.ephemeralRuns.size > 0 ||
      this.drainingAgents.size > 0 ||
      this.reservedAgentIds.size > 0
    );
  }
  hasActiveRun(agentId: string): boolean {
    return this.activeRuns.has(agentId);
  }

  getActiveTurnSnapshots(): Array<{
    runId: string;
    agentId: string;
    agentName: string;
    threadId: string;
    startedAtMs: number;
    lastActivityAtMs: number;
  }> {
    return [...this.activeTurnActivity.values()].map((entry) => ({ ...entry }));
  }

  abortAgentRuns(agentId: string): boolean {
    let abortedAny = false;
    const controller = this.activeRuns.get(agentId);
    if (controller) {
      controller.abort();
      abortedAny = true;
    }
    for (const [ephemeralController, targetAgentId] of this.ephemeralRuns.entries()) {
      if (targetAgentId === agentId) {
        ephemeralController.abort();
        abortedAny = true;
      }
    }
    return abortedAny;
  }

  abortAllActiveRuns(): number {
    let count = 0;
    for (const [agentId, controller] of this.activeRuns.entries()) {
      controller.abort();
      this.deps.interactions.cancelAllForAgent(agentId);
      count += 1;
    }
    for (const controller of this.ephemeralRuns.keys()) {
      controller.abort();
      count += 1;
    }
    this.notifyExecutionWaiters();
    return count;
  }

  clearAgentError(agentId: string): Agent | null {
    const existing = this.deps.db.getAgent(agentId);
    if (!existing) return null;
    if (existing.status !== "error") return existing;
    const updated = this.deps.db.setAgentStatus(agentId, "idle");
    if (updated) {
      this.deps.emit({ type: "agent.upserted", agent: updated });
    }
    return updated;
  }

  cancelTurn(agentId: string, messageId: string): boolean {
    for (const item of this.deps.db.listPendingQueue(agentId)) {
      if (item.status === "queued" && this.queueItemOverrides.get(item.id)?.userMessageId === messageId)
        return this.cancelQueueItem(item.id);
    }
    const steers = this.pendingSteers.get(agentId);
    if (steers && steers.length > 0) {
      const idx = steers.findIndex((s) => s.userMessageId === messageId);
      if (idx >= 0) {
        const [removed] = steers.splice(idx, 1);
        if (steers.length === 0) this.pendingSteers.delete(agentId);
        else this.pendingSteers.set(agentId, steers);
        if (removed?.userMessageId) {
          const updated = this.deps.db.updateMessage(removed.userMessageId, { status: "interrupted" });
          if (updated) this.deps.emit({ type: "message.completed", message: updated });
        }
        return true;
      }
    }
    const run = this.activeRuns.get(agentId);
    if (this.currentMessageIds.get(agentId) !== messageId || !run) return false;
    run.abort();
    return true;
  }

  private readonly currentMessageIds = new Map<string, string>();
  resumeQueuedTurns() {
    if (this.deps.isDisposed()) return;
    const agents = new Set<string>();
    for (const row of this.deps.db.queuedContexts()) {
      // Legacy items lack provenance and must not inherit owner privileges on restart.
      if (!row.context) {
        this.deps.db.finishQueueItem(row.id, "failed");
        continue;
      }
      try {
        const context = QueuedContext.parse(JSON.parse(row.context));
        const message = this.deps.db.getMessage(context.userMessageId);
        if (
          (context.trace &&
            (context.trace.chain.at(-1) !== row.agentId ||
              new Set(context.trace.chain).size !== context.trace.chain.length)) ||
          !message ||
          message.threadId !== row.threadId ||
          message.agentId !== row.agentId ||
          message.role !== "user" ||
          message.status !== "completed"
        )
          throw new Error("Missing queued message");
        if (context.nonInteractive) this.nonInteractiveQueueItemIds.add(row.id);
        if (context.triggerOrigin) this.queueItemOrigins.set(row.id, context.triggerOrigin);
        this.queueItemOverrides.set(row.id, context);
        agents.add(row.agentId);
      } catch {
        this.deps.db.finishQueueItem(row.id, "failed");
      }
    }
    if (!this.deps.isEstopEngaged?.()) for (const id of agents) void this.#drainAgentQueue(id);
  }

  reconcileClearedThread(agentId: string) {
    const items = this.deps.db.listPendingQueue(agentId);
    for (const id of this.queueItemOverrides.keys()) {
      const item = this.deps.db.getQueueItem(id);
      if (!item || item.status === "cancelled") {
        this.nonInteractiveQueueItemIds.delete(id);
        this.queueItemOrigins.delete(id);
        this.queueItemOverrides.delete(id);
      }
    }
    this.deps.emit({ type: "queue.updated", agentId, items });
  }

  listQueue(agentId: string): QueueItem[] {
    return this.deps.db.listPendingQueue(agentId);
  }

  cancelQueueItem(itemId: string, steering = false): boolean {
    const item = this.deps.db.getQueueItem(itemId);
    const cancelledUserMessageId = this.queueItemOverrides.get(itemId)?.userMessageId;
    const ok = this.deps.db.cancelQueueItem(itemId, steering);
    if (!ok) return false;
    this.nonInteractiveQueueItemIds.delete(itemId);
    this.queueItemOrigins.delete(itemId);
    this.queueItemOverrides.delete(itemId);
    if (!steering && cancelledUserMessageId) {
      const message = this.deps.db.getMessage(cancelledUserMessageId);
      if (message) this.deps.emit({ type: "message.completed", message });
    }
    if (ok && item) {
      this.deps.emit({
        type: "queue.updated",
        agentId: item.agentId,
        items: this.deps.db.listPendingQueue(item.agentId),
        ...(!steering && cancelledUserMessageId ? { cancelledUserMessageId } : {}),
      });
    }
    return ok;
  }

  updateQueueItem(itemId: string, prompt: string): QueueItem | null {
    const updated = this.deps.db.updateQueueItemPrompt(itemId, prompt);
    const userId = this.queueItemOverrides.get(itemId)?.userMessageId;
    const message = updated && userId ? this.deps.db.getMessage(userId) : null;
    if (message) this.deps.emit({ type: "message.completed", message });
    if (updated) {
      this.deps.emit({
        type: "queue.updated",
        agentId: updated.agentId,
        items: this.deps.db.listPendingQueue(updated.agentId),
      });
    }
    return updated;
  }

  reorderQueueItem(itemId: string, direction: "up" | "down"): boolean {
    const item = this.deps.db.getQueueItem(itemId);
    const ok = this.deps.db.reorderQueueItem(itemId, direction);
    if (ok && item) {
      this.deps.emit({
        type: "queue.updated",
        agentId: item.agentId,
        items: this.deps.db.listPendingQueue(item.agentId),
      });
    }
    return ok;
  }

  #resolveRefreshedTurnAgent(
    fallbackAgent: Agent,
    options?: { disableTools?: boolean; workspacePathOverride?: string },
  ): Agent {
    const latest = this.deps.db.getAgent(fallbackAgent.id);
    if (!latest) return fallbackAgent;
    return resolveEffectiveTurnAgent(
      {
        ...latest,
        providerId: fallbackAgent.providerId,
        model: fallbackAgent.model,
        ...(options?.workspacePathOverride ? { workspacePath: options.workspacePathOverride } : {}),
      },
      this.deps.db.getServerSettings(),
      options?.disableTools ? { disableTools: true } : undefined,
    );
  }

  #checkAndRecordHourlyTurnCap(agent: Agent): string | null {
    if (agent.maxTurnsPerHour <= 0) return null;
    const now = Date.now();
    const oneHourAgo = now - 3_600_000;
    const recent = (this.agentTurnTimestamps.get(agent.id) ?? []).filter((ts) => ts >= oneHourAgo);
    if (recent.length >= agent.maxTurnsPerHour) {
      if (recent.length === 0) {
        this.agentTurnTimestamps.delete(agent.id);
      } else {
        this.agentTurnTimestamps.set(agent.id, recent);
      }
      return `Rate limit reached: maximum ${agent.maxTurnsPerHour} turn(s)/hour for "${agent.name}".`;
    }
    recent.push(now);
    this.agentTurnTimestamps.set(agent.id, recent);
    return null;
  }

  #canLiveSteerWithRun(
    agentId: string,
    threadId: string,
    candidate: {
      nonInteractive?: boolean;
      triggerOrigin?: MacNodeTriggerOrigin;
      overrideProviderId?: string | null;
      overrideModel?: string | null;
      overrideReasoningEffort?: Agent["reasoningEffort"] | null;
    },
  ): boolean {
    const active = this.activeSteerableRuns.get(agentId);
    if (!active || active.threadId !== threadId) return false;
    const candidateNonInteractive = Boolean(candidate.nonInteractive);
    if (candidateNonInteractive !== active.nonInteractive) return false;
    const candidateOrigin: MacNodeTriggerOrigin =
      candidate.triggerOrigin ?? (candidateNonInteractive ? "bridge" : "owner");
    if (candidateOrigin !== active.triggerOrigin) return false;
    const prov = candidate.overrideProviderId?.trim();
    if (prov && prov !== active.providerId) return false;
    const mod = candidate.overrideModel?.trim();
    if (mod && mod !== active.model) return false;
    if (candidate.overrideReasoningEffort && candidate.overrideReasoningEffort !== active.reasoningEffort) {
      return false;
    }
    return true;
  }

  async steerQueueItemNow(itemId: string): Promise<boolean> {
    if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) return false;
    const item = this.deps.db.getQueueItem(itemId);
    if (item?.status !== "queued") return false;
    const existingOverrides = this.queueItemOverrides.get(item.id);
    const existingOrigin = this.queueItemOrigins.get(item.id);
    const wasNonInteractive = this.nonInteractiveQueueItemIds.has(item.id);
    if (
      this.#canLiveSteerWithRun(item.agentId, item.threadId, {
        nonInteractive: wasNonInteractive,
        triggerOrigin: existingOrigin,
        overrideProviderId: existingOverrides?.overrideProviderId,
        overrideModel: existingOverrides?.overrideModel,
        overrideReasoningEffort: existingOverrides?.overrideReasoningEffort,
      })
    ) {
      if (!this.cancelQueueItem(item.id, true)) return false;
      const steers = this.pendingSteers.get(item.agentId) ?? [];
      const attachmentSuffix =
        item.attachments.length > 0 ? `\n[Attached: ${item.attachments.map((a) => a.name).join(", ")}]` : "";
      steers.push({
        threadId: item.threadId,
        rawPrompt: item.prompt,
        prompt: `${item.prompt}${attachmentSuffix}`.trim(),
        attachments: [...item.attachments],
        userMessageId: existingOverrides?.userMessageId,
        voiceTurn: existingOverrides?.voiceTurn,
        overrideProviderId: existingOverrides?.overrideProviderId,
        overrideModel: existingOverrides?.overrideModel,
        overrideReasoningEffort: existingOverrides?.overrideReasoningEffort,
        nonInteractive: wasNonInteractive || undefined,
        triggerOrigin: existingOrigin,
      });
      this.pendingSteers.set(item.agentId, steers);
      return true;
    }
    const promoted = this.deps.db.promoteQueueItemToFront(item.id);
    if (!promoted) return false;
    this.deps.emit({
      type: "queue.updated",
      agentId: item.agentId,
      items: this.deps.db.listPendingQueue(item.agentId),
    });
    if (!this.drainingAgents.has(item.agentId)) {
      void this.#drainAgentQueue(item.agentId);
    }
    return true;
  }

  async pruneTempAttachments(maxAgeMs = 24 * 3_600_000): Promise<void> {
    const tmpRoot = path.join(this.deps.workspaceManager.sharedRoot, ".tmp-attachments");
    const entries = await readdir(tmpRoot, { withFileTypes: true }).catch(() => []);
    if (entries.length === 0) return;
    const cutoff = Date.now() - maxAgeMs;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = path.join(tmpRoot, entry.name);
      const info = await stat(fullPath).catch(() => null);
      if (info && info.mtimeMs < cutoff) {
        await unlink(fullPath).catch(() => {});
      }
    }
  }

  async stageTempAttachment(fileName: string, contentBase64: string, isText = false): Promise<AttachmentRef> {
    const { mkdirSync } = await import("node:fs");
    const { safeFileName, buffer } = validateStagedAttachmentInput(fileName, contentBase64, isText);
    const tmpRoot = path.join(this.deps.workspaceManager.sharedRoot, ".tmp-attachments");
    mkdirSync(tmpRoot, { recursive: true });
    void this.pruneTempAttachments();
    const filePath = path.join(tmpRoot, `${Date.now()}-${safeFileName}`);
    await writeFile(filePath, buffer);
    const refs = await resolveAttachments([filePath]);
    return (
      refs[0] ?? {
        id: randomUUID(),
        name: safeFileName,
        path: filePath,
        mimeType: "application/octet-stream",
        sizeBytes: buffer.byteLength,
      }
    );
  }

  async sendMessage(
    input: SendMessageInput,
    options?: { nonInteractive?: boolean; triggerOrigin?: MacNodeTriggerOrigin; trace?: DelegationTrace },
  ): Promise<SendMessageResult> {
    if (this.deps.isDisposed()) {
      throw new Error("Orchestrator is disposed.");
    }
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before running agent turns.");
    }
    const agent = this.deps.db.getAgent(input.agentId);
    if (!agent) {
      throw new Error(`Agent "${input.agentId}" does not exist`);
    }

    const { operationId } = input;
    const digest = operationId
      ? createHash("sha256")
          .update(
            JSON.stringify([
              input.agentId,
              input.threadId,
              input.prompt,
              input.attachmentPaths ?? [],
              input.overrideProviderId,
              input.overrideModel,
              input.overrideReasoningEffort,
              Boolean(input.voiceTurn),
            ]),
          )
          .digest("hex")
      : "";
    const replay = (userMessage: Message) => {
      const originalThread = this.deps.db.getThread(userMessage.threadId);
      if (!originalThread || originalThread.agentId !== agent.id)
        throw new Error("Original thread unavailable.");
      return { agent, thread: originalThread, userMessage, queued: false };
    };
    if (operationId) {
      const existing = this.deps.db.getAcceptedMessage(operationId, digest);
      if (existing) return replay(existing);
    }
    const requestedThread = input.threadId ? this.deps.db.getThread(input.threadId) : null;
    if (operationId && input.threadId && requestedThread?.agentId !== agent.id)
      throw new Error("Original thread unavailable.");
    let thread =
      (requestedThread && requestedThread.agentId === agent.id ? requestedThread : null) ??
      (agent.activeThreadId ? this.deps.db.getThread(agent.activeThreadId) : null);

    if (!thread) {
      thread = this.deps.createThread(agent.id, "Main Thread");
    } else if (!operationId && agent.activeThreadId !== thread.id) {
      this.deps.db.setActiveThread(agent.id, thread.id);
    }

    const validatedAttachmentPaths =
      input.attachmentPaths && input.attachmentPaths.length > 0
        ? assertSafeSystemAttachmentPaths(input.attachmentPaths, this.deps.workspaceManager.sharedRoot)
        : [];
    const attachments = await resolveAttachments(validatedAttachmentPaths);
    if (this.deps.isDisposed() || this.deps.isEstopEngaged?.())
      throw new Error("Execution stopped before enqueue.");
    const createUserMessage = () =>
      this.deps.db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: "user",
        content: input.prompt,
        attachments,
        status: "completed",
      });
    const enqueue = (userMessage: Message) =>
      this.deps.db.enqueueMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: input.prompt,
        attachments,
        context: {
          trace: options?.trace,
          userMessageId: userMessage.id,
          voiceTurn: input.voiceTurn,
          overrideProviderId: input.overrideProviderId,
          overrideModel: input.overrideModel,
          overrideReasoningEffort: input.overrideReasoningEffort,
          nonInteractive: options?.nonInteractive,
          triggerOrigin: options?.triggerOrigin,
        },
      });
    const accepted = operationId
      ? this.deps.db.acceptClientMessage(operationId, digest, () => {
          const userMessage = createUserMessage();
          return { userMessage, enqueued: enqueue(userMessage) };
        })
      : null;
    if (accepted && !accepted.enqueued) return replay(accepted.userMessage);
    const userMessage = accepted?.userMessage ?? createUserMessage();
    this.deps.emit({ type: "message.created", message: userMessage });

    const canLiveSteer =
      !input.voiceTurn &&
      options?.triggerOrigin !== "routine" &&
      this.#canLiveSteerWithRun(agent.id, thread.id, {
        nonInteractive: options?.nonInteractive,
        triggerOrigin: options?.triggerOrigin,
        overrideProviderId: input.overrideProviderId,
        overrideModel: input.overrideModel,
        overrideReasoningEffort: input.overrideReasoningEffort,
      });
    const alreadyBusy =
      this.activeSteerableRuns.has(agent.id) ||
      this.drainingAgents.has(agent.id) ||
      this.activeRuns.has(agent.id);
    const effectiveBusyMode =
      agent.busyMessageMode !== "default"
        ? agent.busyMessageMode
        : this.deps.db.getPersonalSettings().busyMessageMode;

    if (!accepted && !input.separateTurn && canLiveSteer && effectiveBusyMode === "steer") {
      const steers = this.pendingSteers.get(agent.id) ?? [];
      const attachmentSuffix =
        attachments.length > 0 ? `\n[Attached: ${attachments.map((a) => a.name).join(", ")}]` : "";
      steers.push({
        threadId: thread.id,
        rawPrompt: input.prompt,
        prompt: `${input.prompt}${attachmentSuffix}`.trim(),
        attachments: [...attachments],
        userMessageId: userMessage.id,
        voiceTurn: input.voiceTurn,
        overrideProviderId: input.overrideProviderId,
        overrideModel: input.overrideModel,
        overrideReasoningEffort: input.overrideReasoningEffort,
        nonInteractive: options?.nonInteractive || undefined,
        triggerOrigin: options?.triggerOrigin ?? (options?.nonInteractive ? "bridge" : undefined),
      });
      this.pendingSteers.set(agent.id, steers);
      return {
        agent: this.deps.db.getAgent(agent.id) ?? agent,
        thread: this.deps.db.getThread(thread.id) ?? thread,
        userMessage,
        queued: true,
      };
    }

    const enqueued = accepted?.enqueued ?? enqueue(userMessage);
    if (options?.nonInteractive) {
      this.nonInteractiveQueueItemIds.add(enqueued.id);
    }
    if (options?.triggerOrigin) {
      this.queueItemOrigins.set(enqueued.id, options.triggerOrigin);
    } else if (options?.nonInteractive) {
      this.queueItemOrigins.set(enqueued.id, "bridge");
    }
    this.queueItemOverrides.set(enqueued.id, {
      trace: options?.trace,
      userMessageId: userMessage.id,
      voiceTurn: input.voiceTurn,
      overrideProviderId: input.overrideProviderId,
      overrideModel: input.overrideModel,
      overrideReasoningEffort: input.overrideReasoningEffort,
    });

    this.deps.emit({
      type: "queue.updated",
      agentId: agent.id,
      items: this.deps.db.listPendingQueue(agent.id),
    });

    if (!this.drainingAgents.has(agent.id)) {
      void this.#drainAgentQueue(agent.id);
    }

    return {
      agent: this.deps.db.getAgent(agent.id) ?? agent,
      thread: this.deps.db.getThread(thread.id) ?? thread,
      userMessage,
      queued: alreadyBusy,
    };
  }

  private notifyExecutionWaiters(): void {
    for (const resolve of this.executionWaiters) resolve();
    this.executionWaiters.clear();
  }

  private countInFlightSlots(): number {
    let inUse = this.activeRuns.size;
    for (const id of this.reservedAgentIds) {
      if (!this.activeRuns.has(id)) {
        inUse += 1;
      }
    }
    return inUse;
  }

  private async waitForExecutionSlot(agentId: string, signal?: AbortSignal): Promise<void> {
    while (!this.deps.isDisposed() && !this.deps.isEstopEngaged?.()) {
      signal?.throwIfAborted();
      const maxParallel = Math.max(1, this.deps.db.getServerSettings().maxParallelTasks || 4);
      if (this.reservedAgentIds.has(agentId) || this.countInFlightSlots() < maxParallel) {
        this.reservedAgentIds.add(agentId);
        return;
      }
      await new Promise<void>((resolve) => {
        const wake = () => {
          this.executionWaiters.delete(wake);
          signal?.removeEventListener("abort", wake);
          resolve();
        };
        this.executionWaiters.add(wake);
        signal?.addEventListener("abort", wake, { once: true });
      });
    }
  }

  async #drainAgentQueue(agentId: string): Promise<void> {
    if (this.drainingAgents.has(agentId)) return;
    this.drainingAgents.add(agentId);
    let lastOutcome: "completed" | "error" | "interrupted" = "completed";

    try {
      while (!this.deps.isDisposed() && !this.deps.isEstopEngaged?.()) {
        await this.waitForExecutionSlot(agentId);
        try {
          if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) break;

          const queuedItem = this.deps.db.claimNextQueuedItem(agentId);
          if (!queuedItem) {
            break;
          }

          this.deps.cancelBackgroundReview?.(agentId);

          this.deps.emit({
            type: "queue.updated",
            agentId,
            items: this.deps.db.listPendingQueue(agentId),
          });

          lastOutcome = await this.#executeQueueItem(queuedItem);
        } finally {
          this.reservedAgentIds.delete(agentId);
          this.notifyExecutionWaiters();
        }
      }
    } finally {
      this.reservedAgentIds.delete(agentId);
      this.drainingAgents.delete(agentId);
      if (!this.deps.isDisposed()) {
        const nextStatus = lastOutcome === "error" ? "error" : "idle";
        const updatedAgent = this.deps.db.setAgentStatus(agentId, nextStatus);
        if (updatedAgent) {
          this.deps.emit({ type: "agent.upserted", agent: updatedAgent });
        }
        this.deps.emit({
          type: "queue.updated",
          agentId,
          items: this.deps.db.listPendingQueue(agentId),
        });
      }
    }
  }

  #createPermissionRequester(params: {
    agentId: string;
    threadId: string;
    channelId?: string;
    messageId: string;
    nonInteractive?: boolean;
    disableTools?: boolean;
    signal: AbortSignal;
  }) {
    const { agentId, threadId, channelId, messageId, nonInteractive, disableTools, signal } = params;
    return async ({
      toolName,
      actionSummary,
      details,
    }: {
      toolName: string;
      actionSummary: string;
      details?: string;
    }) => {
      const liveAgent = !disableTools ? this.deps.db.getAgent(agentId) : null;
      const effectiveLiveAgent = liveAgent
        ? resolveEffectiveTurnAgent(liveAgent, this.deps.db.getServerSettings(), { disableTools })
        : null;
      if (isAutonomousPermissionMode(effectiveLiveAgent?.permissionMode)) {
        return { approved: true, alwaysAllow: true };
      }
      const scopeKey = extractMcpServerPermissionScope(toolName);
      if (
        this.deps.db.hasAgentToolPermission(agentId, toolName) ||
        (scopeKey && this.deps.db.hasAgentToolPermission(agentId, scopeKey))
      ) {
        return { approved: true, alwaysAllow: true };
      }
      if (nonInteractive) {
        this.deps.db.appendAuditLog({
          actor: effectiveLiveAgent?.name ?? agentId,
          category: "permission",
          action: "Non-Interactive Permission Blocked",
          detail: `${actionSummary} (Requires interactive Owner approval)`,
        });
        this.deps.emit({
          type: "permission.blocked",
          agentId,
          agentName: effectiveLiveAgent?.name ?? agentId,
          threadId,
          ...(channelId ? { channelId } : {}),
          toolName,
          summary: actionSummary,
          reason: "Requires interactive Owner approval",
          allowAlways: true,
          ...(scopeKey ? { scopeKey } : {}),
          timestamp: new Date().toISOString(),
        });
        return { approved: false, alwaysAllow: false };
      }
      const res = await this.deps.interactions.requestPermission({
        agentId,
        threadId,
        ...(channelId ? { channelId } : {}),
        messageId,
        toolName,
        actionSummary,
        details,
        allowAlways: true,
        signal,
      });
      if (res.approved && res.alwaysAllow) {
        this.deps.db.grantAgentToolPermission(agentId, toolName);
        if (scopeKey) {
          this.deps.db.grantAgentToolPermission(agentId, scopeKey);
        }
      }
      return res;
    };
  }

  #resolveEffectiveAccountAuthType(
    providerId: string,
    accountId: string | null | undefined,
    descriptorAuthType?: string,
  ): "api-key" | "subscription" | "custom-endpoint" | "local" | null {
    if (accountId) {
      const acct = this.deps.db.listProviderAccounts(providerId).find((a) => a.id === accountId);
      if (acct?.authType) return acct.authType;
    }
    if (providerId === "ollama" || providerId === "lmstudio" || descriptorAuthType === "local") {
      return "local";
    }
    if (descriptorAuthType === "subscription") return "subscription";
    return null;
  }

  #estimateSerializedInputTokens(params: {
    systemPrompt: string;
    prompt: string;
    history?: readonly TurnHistoryEntry[];
    toolSpecs?: readonly unknown[];
  }): number {
    let total = estimateTextTokens(params.systemPrompt) + estimateTextTokens(params.prompt);
    if (params.history) {
      for (const entry of params.history) {
        total += estimateTextTokens(entry.content ?? "") + 12;
      }
    }
    if (params.toolSpecs && params.toolSpecs.length > 0) {
      try {
        total += estimateTextTokens(JSON.stringify(params.toolSpecs));
      } catch {
        total += params.toolSpecs.length * 40;
      }
    }
    return Math.max(1, total);
  }

  #recordUsageEvent(params: {
    agentId: string;
    agentName: string;
    threadId: string;
    providerId: string;
    accountId: string | null;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    durationMs: number;
    queueMs?: number;
    llmMs?: number;
    toolMs?: number;
    projectId?: string | null;
    workflowId?: string | null;
  }): void {
    const record = this.deps.db.recordUsageEvent(params);
    this.deps.emit({ type: "usage.recorded", record });
    const agent = this.deps.db.getAgent(params.agentId);
    if (agent) {
      const evalRes = this.#evaluateAgentBudget(agent, {
        projectId: params.projectId,
        workflowId: params.workflowId,
      });
      this.#emitBudgetAlerts(agent, evalRes.alerts);
    }
  }

  #evaluateAgentBudget(
    agent: Agent,
    options?: {
      inFlightTurnCostUsd?: number;
      projectId?: string | null;
      workflowId?: string | null;
    },
  ) {
    const serverSettings = this.deps.db.getServerSettings();
    const monthly = this.deps.db.getMonthlySpendSnapshot();
    const daily = this.deps.db.getDailySpendSnapshot();

    let projectSpec: { id: string; name: string; budgetUsd: number; spentUsd: number } | null = null;
    if (options?.projectId) {
      const proj = this.deps.db.getProject(options.projectId);
      if (proj && proj.budgetUsd > 0) {
        const spendMap = this.deps.db.getProjectSpendMap();
        projectSpec = {
          id: proj.id,
          name: proj.name,
          budgetUsd: proj.budgetUsd,
          spentUsd: spendMap[proj.id] ?? 0,
        };
      }
    }

    let workflowSpec: { id: string; name: string; budgetUsd: number; spentUsd: number } | null = null;
    if (options?.workflowId) {
      const wf = this.deps.db.getWorkflow(options.workflowId);
      const wfBudget = wf?.budgetUsd ?? 0;
      if (wf && wfBudget > 0) {
        const spendMap = this.deps.db.getWorkflowSpendMap();
        workflowSpec = {
          id: wf.id,
          name: wf.name,
          budgetUsd: wfBudget,
          spentUsd: spendMap[wf.id] ?? 0,
        };
      }
    }

    return evaluateThreeLevelBudgets({
      agent,
      serverSettings,
      periodMonth: monthly.periodMonth,
      periodDay: daily.periodDay,
      serverMonthlySpentUsd: monthly.serverSpentUsd,
      serverDailySpentUsd: daily.serverSpentUsd,
      agentMonthlySpentUsd: monthly.byAgentUsd[agent.id] ?? 0,
      agentDailySpentUsd: daily.byAgentUsd[agent.id] ?? 0,
      inFlightTurnCostUsd: options?.inFlightTurnCostUsd ?? 0,
      project: projectSpec,
      workflow: workflowSpec,
    });
  }

  #emitBudgetAlerts(agent: Agent, alerts: ThreeLevelBudgetAlert[]): void {
    for (const alert of alerts) {
      const scopeEntity = alert.entityId ?? (alert.scope.startsWith("agent") ? agent.id : "server");
      const key = `${alert.utilization.periodMonth}:${alert.scope}:${scopeEntity}:${alert.level}`;
      if (alert.scope !== "turn_circuit_breaker" && this.emittedBudgetAlertKeys.has(key)) continue;
      this.emittedBudgetAlertKeys.add(key);
      if (this.emittedBudgetAlertKeys.size > 500) {
        const first = this.emittedBudgetAlertKeys.values().next().value;
        if (first) this.emittedBudgetAlertKeys.delete(first);
      }
      this.deps.db.appendAuditLog({
        actor: agent.name,
        category: "provider",
        action:
          alert.scope === "turn_circuit_breaker"
            ? "Mid-Turn Cost Circuit Breaker Tripped"
            : `Budget ${alert.level === "exceeded" ? "Exceeded" : "Warning"} (${alert.scope})`,
        detail: `${alert.scope} budget reached ${alert.utilization.percentUsed}% ($${alert.utilization.spentUsd.toFixed(4)} / $${alert.utilization.limitUsd.toFixed(2)}) for ${alert.utilization.periodMonth}`,
      });
      const isAgentScope =
        alert.scope === "agent" || alert.scope === "agent_daily" || alert.scope === "turn_circuit_breaker";
      this.deps.emit({
        type: "budget.alert",
        scope: alert.scope,
        agentId: isAgentScope ? agent.id : undefined,
        agentName: isAgentScope ? agent.name : undefined,
        entityId: alert.entityId,
        level: alert.level,
        spentUsd: alert.utilization.spentUsd,
        limitUsd: alert.utilization.limitUsd,
        percentUsed: alert.utilization.percentUsed,
        periodMonth: alert.utilization.periodMonth,
      });
    }
  }

  #failPreTurnAdmission(
    item: QueueItem,
    agent: Agent,
    rawError: string,
    turnOverrides?: { userMessageId?: string; voiceTurn?: boolean },
  ): "error" {
    const formatted = formatUserErrorWithReference(rawError);
    const msg = this.deps.db.createMessage({
      threadId: item.threadId,
      agentId: agent.id,
      role: "assistant",
      replyToMessageId: turnOverrides?.userMessageId,
      content: "",
      status: "error",
      errorMessage: formatted,
    });
    this.deps.emit({
      type: "message.created",
      message: msg,
      voiceTurn: Boolean(turnOverrides?.voiceTurn),
      replyToMessageId: turnOverrides?.userMessageId,
    });
    this.deps.emit({
      type: "message.completed",
      message: msg,
      voiceTurn: Boolean(turnOverrides?.voiceTurn),
      replyToMessageId: turnOverrides?.userMessageId,
    });
    this.deps.db.finishQueueItem(item.id, "failed");
    this.deps.db.setAgentStatus(agent.id, "error");
    this.deps.emit({
      type: "turn.error",
      agentId: agent.id,
      threadId: item.threadId,
      messageId: msg.id,
      error: formatted,
    });
    return "error";
  }

  async #executeQueueItem(item: QueueItem): Promise<"completed" | "error" | "interrupted"> {
    const nonInteractive = this.nonInteractiveQueueItemIds.delete(item.id);
    const triggerOrigin: MacNodeTriggerOrigin =
      this.queueItemOrigins.get(item.id) ?? (nonInteractive ? "bridge" : "owner");
    this.queueItemOrigins.delete(item.id);
    const turnOverrides = this.queueItemOverrides.get(item.id);
    this.queueItemOverrides.delete(item.id);
    const baseAgent = this.deps.db.getAgent(item.agentId);
    if (!baseAgent) {
      this.deps.db.finishQueueItem(item.id, "failed");
      return "error";
    }
    const personal = this.deps.db.getPersonalSettings();
    const effectiveProviderId =
      turnOverrides?.overrideProviderId?.trim() ||
      (turnOverrides?.voiceTurn && personal.voiceOverrideProviderId?.trim()
        ? personal.voiceOverrideProviderId.trim()
        : baseAgent.providerId);
    const effectiveModel =
      turnOverrides?.overrideModel?.trim() ||
      (turnOverrides?.voiceTurn && personal.voiceOverrideModel?.trim()
        ? personal.voiceOverrideModel.trim()
        : baseAgent.model);
    const effectiveReasoningEffort =
      turnOverrides?.overrideReasoningEffort ||
      (turnOverrides?.voiceTurn && personal.voiceOverrideReasoningEffort
        ? personal.voiceOverrideReasoningEffort
        : baseAgent.reasoningEffort);
    const agent: Agent = {
      ...baseAgent,
      providerId: effectiveProviderId,
      model: effectiveModel,
      reasoningEffort: effectiveReasoningEffort,
    };

    const budgetEval = this.#evaluateAgentBudget(agent);
    this.#emitBudgetAlerts(agent, budgetEval.alerts);
    if (budgetEval.blocked && budgetEval.blockReason) {
      return this.#failPreTurnAdmission(item, agent, budgetEval.blockReason, turnOverrides);
    }

    const hourlyCapError = this.#checkAndRecordHourlyTurnCap(agent);
    if (hourlyCapError) {
      return this.#failPreTurnAdmission(item, agent, hourlyCapError, turnOverrides);
    }

    const runningAgent = this.deps.db.setAgentStatus(agent.id, "running");
    if (runningAgent) {
      this.deps.emit({ type: "agent.upserted", agent: runningAgent });
    }
    const turnHookStartMs = Date.now();
    if (this.deps.hooks) {
      const beforeTurnCtx = await this.deps.hooks.runBeforeTurn({
        agentId: agent.id,
        threadId: item.threadId,
        prompt: item.prompt,
      });
      if (beforeTurnCtx.prompt !== item.prompt) {
        item = { ...item, prompt: beforeTurnCtx.prompt };
      }
    }

    // Keep the original messages intact when trimming the active provider context.
    const serverSettings = this.deps.db.getServerSettings();
    const effectiveTurnAgent = resolveEffectiveTurnAgent(agent, serverSettings);
    let thread = this.deps.db.getThread(item.threadId);
    const effectiveContextLimit = thread
      ? Math.min(thread.contextLimit, serverSettings.claudeCompactWindowTokens || thread.contextLimit)
      : serverSettings.claudeCompactWindowTokens || 200_000;
    if (thread && thread.tokenCount > effectiveContextLimit * 0.85) {
      const compactCount = this.deps.getConsecutiveCompactions(thread.id);
      if (compactCount < 2) {
        thread = this.deps.compactThread(thread.id, 6, true);
        this.deps.setConsecutiveCompactions(thread.id, compactCount + 1);
      }
    } else if (thread) {
      this.deps.setConsecutiveCompactions(thread.id, 0);
    }

    // Load prior messages BEFORE creating the streaming assistant placeholder.
    // Filter out only the current prompt and any still-queued/steered future prompts by ID
    // so completed assistant replies for earlier turns remain intact even if this prompt was queued early.
    const priorMessages = this.deps.db.listMessages(item.threadId, 60);
    const history: TurnHistoryEntry[] = [];
    const excludedMessageIds = new Set<string>();
    if (turnOverrides?.userMessageId) {
      excludedMessageIds.add(turnOverrides.userMessageId);
    }
    for (const queuedItem of this.deps.db.listPendingQueue(agent.id)) {
      if (queuedItem.id === item.id || queuedItem.threadId !== item.threadId) continue;
      if (queuedItem.status !== "queued") continue;
      const queuedUserMsgId = this.queueItemOverrides.get(queuedItem.id)?.userMessageId;
      if (queuedUserMsgId) {
        excludedMessageIds.add(queuedUserMsgId);
      }
    }
    for (const steer of this.pendingSteers.get(agent.id) ?? []) {
      if (steer.threadId === item.threadId && steer.userMessageId) {
        excludedMessageIds.add(steer.userMessageId);
      }
    }
    let fallbackExcludeIndex = -1;
    if (!turnOverrides?.userMessageId) {
      for (let i = priorMessages.length - 1; i >= 0; i -= 1) {
        const candidate = priorMessages[i];
        if (candidate?.role === "user" && candidate.content === item.prompt) {
          fallbackExcludeIndex = i;
          break;
        }
      }
    }
    const trimmedHistory = priorMessages.filter(
      (msg, idx) =>
        idx !== fallbackExcludeIndex &&
        !excludedMessageIds.has(msg.id) &&
        !(msg.role === "user" && msg.status === "interrupted") &&
        !(msg.role === "assistant" && msg.status === "streaming"),
    );

    for (const msg of trimmedHistory) {
      if (msg.role === "user" || msg.role === "assistant" || msg.role === "system") {
        if (msg.status === "error") {
          if (msg.role === "assistant" && history.at(-1)?.role === "user") {
            history.pop();
          }
          continue;
        }
        const cleanedContent =
          msg.role === "assistant"
            ? msg.content.replace(/<spoken>[\s\S]*?<\/spoken>/gi, "").trim() || msg.content.trim()
            : msg.content.trim();
        if (msg.role === "assistant" && msg.status === "interrupted" && cleanedContent.length === 0) {
          if (history.at(-1)?.role === "user") {
            history.pop();
          }
          continue;
        }
        if (cleanedContent.length > 0) {
          history.push({ role: msg.role, content: cleanedContent });
        }
      }
    }
    const overContextThreshold = Boolean(thread && thread.tokenCount > effectiveContextLimit * 0.85);
    if (history.length > 6) {
      const pruned = pruneTurnHistoryForContext(history, { keepFullRecentCount: 6 });
      history.splice(0, history.length, ...pruned);
    } else if (overContextThreshold && history.length > 0) {
      // Preserve stored DB messages while trimming bulky payloads in-memory for short over-limit threads.
      const pruned = pruneTurnHistoryForContext(history, {
        keepFullRecentCount: Math.min(2, history.length),
      });
      history.splice(0, history.length, ...pruned);
    }

    const staleStreaming = this.deps.db.finalizeStaleStreamingMessages(item.threadId);
    for (const staleMsg of staleStreaming) {
      this.deps.emit({ type: "message.completed", message: staleMsg });
    }

    const assistantMessage = this.deps.db.createMessage({
      threadId: item.threadId,
      agentId: agent.id,
      role: "assistant",
      replyToMessageId: turnOverrides?.userMessageId,
      content: "",
      status: "streaming",
    });
    this.deps.emit({
      type: "message.created",
      message: assistantMessage,
      voiceTurn: Boolean(turnOverrides?.voiceTurn),
      replyToMessageId: turnOverrides?.userMessageId,
    });

    const memories = this.deps.db.listAccessibleMemories(agent.id);
    const skills = this.deps.workspaceManager.listSkills(agent.workspacePath).filter((skill) => {
      const slug = path.basename(path.dirname(skill.path));
      return this.deps.db.isCapabilityAllowedForAgent("skill", slug, agent.id).allowed;
    });
    const preloadedSkills =
      skills.length > 0 ? selectRelevantSkillsAndPreload(skills, item.prompt).preloadedSkills : [];
    const mcpServers = this.deps.db
      .listMcpServers()
      .filter((srv) => this.deps.db.isCapabilityAllowedForAgent("mcp", srv.id, agent.id).allowed);
    const sharedKv = this.deps.db.listSharedKv();
    const allAgents = this.deps.db.listAgents();
    const connectedConnectors = this.#buildConnectedConnectorSummaries();
    const buildPromptPartsForThread = (compactedSummary: string) => {
      const parts = this.deps.workspaceManager.buildCacheSafePromptParts(
        effectiveTurnAgent,
        memories,
        skills,
        {
          compactedSummary,
          threadId: item.threadId,
          mcpServers,
          connectedConnectors,
          sharedKv,
          serverSettings,
          activePrompt: item.prompt,
          allAgents,
        },
      );
      let turnContext = parts.turnContext;
      if (turnOverrides?.voiceTurn) {
        const otherAgents = allAgents
          .filter((a) => a.id !== agent.id)
          .map((a) => `- ${a.name} (id: ${a.id}, role: ${a.role || "Specialist"})`)
          .join("\n");
        const preferredUiLang = personal.language === "id" ? "Indonesian" : "English";
        const voiceSection = [
          "## Voice Assistant Mode",
          "- This turn was triggered by the user via the SapBot Voice Assistant HUD.",
          `- Language Priority: Always reply in the same language as the user's current spoken message (even if earlier messages in the conversation used a different language). If the spoken language is ambiguous, default to **${preferredUiLang}**.`,
          "- Focus on the Current Message & Answer All Questions: Address ONLY the user's latest prompt directly—NEVER repeat or echo your answers from previous turns. If the user asks multiple questions or points in their message, answer **EVERY SINGLE question/point** completely in order (do not answer only the first question and skip the rest).",
          "- Multi-Agent Coordinator: You can inspect what another agent recently found using `read_agent_recent_activity` (read-only recall) or assign/ask another agent synchronously using `delegate_to_agent` (`waitForCompletion: true` by default) and then combine their findings or send them to MCP tools (e.g., Notion).",
          otherAgents ? `Available specialist teammates:\n${otherAgents}` : "",
          "- Dual Output Format: Provide your complete, helpful Markdown response for visual reading in the HUD, AND include a single `<spoken>...</spoken>` tag at the very end containing a concise, natural 1-3 sentence spoken summary of THIS turn's answer (no Markdown symbols, no URLs, no code blocks) in the same language as your reply.",
        ]
          .filter(Boolean)
          .join("\n");
        turnContext = turnContext
          ? `${turnContext.replace(/\n<\/sapbot_turn_context>$/, "")}\n\n${voiceSection}\n</sapbot_turn_context>`
          : `<sapbot_turn_context>\n${voiceSection}\n</sapbot_turn_context>`;
      }
      return {
        systemPrompt: parts.systemPrompt,
        turnContext,
      };
    };
    let { systemPrompt: effectiveSystemPrompt, turnContext: effectiveTurnContext } =
      buildPromptPartsForThread(thread?.compactedSummary ?? "");

    const hasTurnOverride = Boolean(
      turnOverrides?.overrideProviderId?.trim() ||
        turnOverrides?.overrideModel?.trim() ||
        (turnOverrides?.voiceTurn &&
          (personal.voiceOverrideProviderId?.trim() || personal.voiceOverrideModel?.trim())),
    );
    const candidates = buildFailoverCandidates(
      agent.providerId,
      agent.model,
      agent.backupModels,
      serverSettings.backupModels,
      !hasTurnOverride && agent.backupModelsAutomatic !== false,
    );

    const controller = new AbortController();
    this.activeRuns.set(agent.id, controller);
    if (turnOverrides?.userMessageId) this.currentMessageIds.set(agent.id, turnOverrides.userMessageId);
    if (this.deps.isEstopEngaged?.()) controller.abort();

    const turnStartedAt = Date.now();
    this.activeTurnActivity.set(agent.id, {
      runId: assistantMessage.id,
      agentId: agent.id,
      agentName: agent.name,
      threadId: item.threadId,
      startedAtMs: turnStartedAt,
      lastActivityAtMs: turnStartedAt,
    });
    const touchTurnActivity = () => {
      const snap = this.activeTurnActivity.get(agent.id);
      if (snap) snap.lastActivityAtMs = Date.now();
    };
    const itemQueuedAtMs = Date.parse(item.createdAt);
    const turnQueueMs = Number.isFinite(itemQueuedAtMs) ? Math.max(0, turnStartedAt - itemQueuedAtMs) : 0;
    const turnToolTimer = createToolDurationTracker();
    let textContent = "";
    let reasoningContent = "";
    const toolCalls: ToolCallRecord[] = [];
    const blocks: MessageBlock[] = [];
    const generatedAttachments: AttachmentRef[] = [];
    let turnError: string | null = null;
    let budgetBlockReason: string | null = null;
    let attemptToolCallCount = 0;
    let lastFlushAt = 0;
    let dirtySinceFlush = false;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCacheReadTokens = 0;
    let totalCacheCreationTokens = 0;
    let usedProviderId = agent.providerId;
    let usedAccountId: string | null = null;
    let usedModel = agent.model;

    const toolContext = {
      agent: effectiveTurnAgent,
      threadId: item.threadId,
      messageId: assistantMessage.id,
      runKey: assistantMessage.id,
      signal: controller.signal,
      serverSettings,
      nonInteractive,
      triggerOrigin,
      delegationChain: turnOverrides?.trace?.chain ?? [agent.id],
      delegationRootId: turnOverrides?.trace?.rootId ?? assistantMessage.id,
      emitBlock: (block: MessageBlock) => {
        blocks.push(block);
        if (this.deps.isDisposed() || !this.deps.db.getMessage(assistantMessage.id)) return;
        this.deps.db.updateMessage(assistantMessage.id, { blocks });
        this.deps.emit({
          type: "message.block",
          agentId: agent.id,
          threadId: item.threadId,
          messageId: assistantMessage.id,
          block,
        });
      },
      addAttachment: (att: AttachmentRef) => {
        generatedAttachments.push(att);
      },
    };

    let hasPotentialSideEffects = false;
    const recordPotentialSideEffect = (toolName: string, rawArgs?: unknown) => {
      if (classifyPotentialSideEffect(toolName, rawArgs)) {
        hasPotentialSideEffects = true;
      }
    };
    const upsertToolCall = (nextRecord: ToolCallRecord) => {
      // Include MCP bridge callbacks, even if a driver omits its own tool events.
      // Errors may occur after a partial external effect, so they also block replay.
      attemptToolCallCount += 1;
      recordPotentialSideEffect(nextRecord.name, nextRecord.input);
      if (nextRecord.status === "running") {
        turnToolTimer.startTool(nextRecord.id);
      } else {
        turnToolTimer.finishTool(nextRecord.id);
      }
      const existingIdx = toolCalls.findIndex((t) => t.id === nextRecord.id);
      if (existingIdx >= 0) {
        toolCalls[existingIdx] = nextRecord;
      } else {
        toolCalls.push(nextRecord);
      }
      dirtySinceFlush = true;
      touchTurnActivity();
      this.deps.emit({
        type: "message.delta",
        agentId: agent.id,
        threadId: item.threadId,
        messageId: assistantMessage.id,
        toolCall: nextRecord,
      });
    };

    const mcpBridgeRun = await this.deps.mcpBridge
      .registerRun(toolContext, upsertToolCall, {
        getLiveAgent: () =>
          resolveEffectiveTurnAgent(
            this.deps.db.getAgent(agent.id) ?? agent,
            this.deps.db.getServerSettings(),
          ),
      })
      .catch(() => null);

    let contextRecoveryAttempted = false;

    try {
      for (const candidate of candidates) {
        if (controller.signal.aborted) break;
        let descriptor: ProviderDescriptor;
        let driver: ProviderDriver;
        try {
          descriptor = this.deps.registry.getDescriptor(candidate.providerId, serverSettings);
          driver = this.deps.registry.getDriver(candidate.providerId, serverSettings);
        } catch (err) {
          turnError = err instanceof Error ? err.message : "Unknown AI provider.";
          continue;
        }
        const maxAccountAttempts = Math.max(
          1,
          this.deps.db.listProviderAccounts(candidate.providerId).length,
        );

        for (let acctAttempt = 0; acctAttempt < maxAccountAttempts; acctAttempt += 1) {
          if (controller.signal.aborted) break;
          turnError = null;
          attemptToolCallCount = 0;
          if (textContent || blocks.length || generatedAttachments.length) {
            // The next attempt owns the visible answer. Retain tool history for review.
            textContent = "";
            blocks.length = 0;
            generatedAttachments.length = 0;
            const notice = "\n[Previous attempt failed. Discarded its unfinished reply.]\n";
            reasoningContent += notice;
            this.deps.db.updateMessage(assistantMessage.id, {
              content: "",
              reasoning: reasoningContent,
              blocks,
              attachments: generatedAttachments,
            });
            this.deps.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              resetText: true,
              reasoningDelta: notice,
            });
          }
          if (candidate.isBackup && acctAttempt === 0) {
            const failoverNotice = `\n[Automatic Failover → ${candidate.providerId} / ${candidate.model}]\n`;
            reasoningContent += failoverNotice;
            this.deps.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              reasoningDelta: failoverNotice,
            });
          }

          const candidateAgent: Agent = {
            ...effectiveTurnAgent,
            providerId: candidate.providerId,
            model: candidate.model,
          };
          const poolStrategy = serverSettings.providerPoolStrategies?.[candidate.providerId] ?? "failover";
          const pickedAccount = this.deps.db.pickAvailableAccount(
            candidate.providerId,
            candidate.isBackup ? null : agent.preferredAccountId,
            agent.id,
            poolStrategy,
          );
          usedProviderId = candidate.providerId;
          usedAccountId = pickedAccount.accountId;
          usedModel = candidate.model || pickedAccount.defaultModel || agent.model;
          let attemptInputTokens = 0;
          let attemptOutputTokens = 0;
          let attemptCacheReadTokens = 0;
          let attemptCacheCreationTokens = 0;

          if (pickedAccount.allAccountsLimited) {
            const resetSuffix = pickedAccount.nextResetAt
              ? ` (next reset: ${pickedAccount.nextResetAt})`
              : "";
            const overrideNote = hasTurnOverride
              ? " [model-override-no-fallback: explicit model override disables automatic provider failover]"
              : "";
            turnError = `All accounts for ${candidate.providerId} are currently in cooldown or near quota limit${resetSuffix}.${overrideNote}`;
            const limitedNotice = `\n[Account Pool Limited → ${candidate.providerId} has no healthy accounts right now (${pickedAccount.selectionReason})${resetSuffix}${overrideNote}]\n`;
            reasoningContent += limitedNotice;
            this.deps.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              reasoningDelta: limitedNotice,
            });
            break;
          }
          if (
            acctAttempt === 0 &&
            (pickedAccount.selectionReason === "quota-failover" ||
              pickedAccount.selectionReason === "cooldown-failover")
          ) {
            const resetSuffix = pickedAccount.nextResetAt
              ? ` · next reset: ${pickedAccount.nextResetAt}`
              : "";
            const poolSwitchNotice = `\n[Account Pool → ${candidate.providerId} routed via ${pickedAccount.selectionReason} (${pickedAccount.skippedAccountCount} account(s) skipped${resetSuffix})]\n`;
            reasoningContent += poolSwitchNotice;
            this.deps.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              reasoningDelta: poolSwitchNotice,
            });
          }
          if (pickedAccount.accountId && poolStrategy === "round-robin") {
            this.deps.db.touchProviderAccountLastUsed(pickedAccount.accountId);
          }

          const existingSession = this.deps.db.getProviderSession(
            agent.id,
            item.threadId,
            candidate.providerId,
            pickedAccount.accountId,
          );
          const customProvider =
            serverSettings.customProviders.find((p) => p.id === candidate.providerId) ?? null;
          const customAcp = serverSettings.customAcpAgents.find((a) => a.id === candidate.providerId) ?? null;

          const candContext = { ...toolContext, agent: candidateAgent };
          const supportsOpenAiTools =
            descriptor.transport === "openai-api" || descriptor.transport === "anthropic-api";
          const getOpenAiTools = supportsOpenAiTools
            ? () =>
                this.deps.toolEngine.listOpenAiToolSpecs(candidateAgent, {
                  threadId: item.threadId,
                  deferBuiltins: true,
                  deferMcpThreshold: 8,
                })
            : undefined;
          const openAiTools = getOpenAiTools?.();

          const consumeSteerObjects = (): PendingSteerItem[] => {
            const all = this.pendingSteers.get(agent.id) ?? [];
            if (all.length === 0) return [];
            const matching: PendingSteerItem[] = [];
            const remaining: PendingSteerItem[] = [];
            for (const entry of all) {
              if (entry.threadId === item.threadId) {
                matching.push(entry);
              } else {
                remaining.push(entry);
              }
            }
            if (remaining.length > 0) {
              this.pendingSteers.set(agent.id, remaining);
            } else {
              this.pendingSteers.delete(agent.id);
            }
            return matching;
          };

          const consumeSteerMessages = (): string[] =>
            consumeSteerObjects().map((entry) => {
              if (entry.attachments.length === 0) return entry.prompt;
              const paths = entry.attachments.map((a) => a.path).join(", ");
              return `${entry.prompt}\n[Attachment paths: ${paths}]`;
            });

          let turnPrompt = item.prompt;
          let turnAttachments = item.attachments;
          let activeSessionId = existingSession;
          let includeTurnContext = true;

          try {
            while (!controller.signal.aborted) {
              this.activeSteerableRuns.set(agent.id, {
                threadId: item.threadId,
                nonInteractive,
                triggerOrigin,
                providerId: candidateAgent.providerId,
                model: candidateAgent.model,
                reasoningEffort: candidateAgent.reasoningEffort,
              });
              const useNativeTurnContext =
                descriptor.transport === "anthropic-api" || descriptor.transport === "openai-api";
              if (!supportsOpenAiTools && candidateAgent.permissionMode !== "ask" && this.deps.checkpoints) {
                const snapshotRoot =
                  candidateAgent.workspacePath?.trim() || this.deps.workspaceManager.sharedRoot;
                await this.deps.checkpoints.ensurePreTurnSnapshot(assistantMessage.id, snapshotRoot);
              }
              const turnCtxForAttempt =
                includeTurnContext && effectiveTurnContext ? effectiveTurnContext : "";
              const driverPrompt =
                !useNativeTurnContext && turnCtxForAttempt
                  ? `${turnCtxForAttempt}\n\n${turnPrompt}`
                  : turnPrompt;
              let hadToolCallSinceText = false;
              for await (const event of driver.runTurn(descriptor, {
                agent: candidateAgent,
                getLiveAgent: () => this.#resolveRefreshedTurnAgent(candidateAgent),
                threadId: item.threadId,
                prompt: driverPrompt,
                attachments: turnAttachments,
                systemPrompt: effectiveSystemPrompt,
                turnContext: useNativeTurnContext && turnCtxForAttempt ? turnCtxForAttempt : undefined,
                history,
                sessionId: activeSessionId,
                apiKey: pickedAccount.apiKey ?? null,
                baseUrl: pickedAccount.baseUrl ?? customProvider?.baseUrl ?? null,
                accountProfileDir: pickedAccount.profileDir ?? null,
                sharedRoot: this.deps.workspaceManager.sharedRoot,
                mcpBridge: mcpBridgeRun,
                additionalMcpServers: mcpServers.filter((s) => s.enabled),
                openAiTools,
                getOpenAiTools,
                executeTool: async (name, rawArgs) => {
                  hadToolCallSinceText = true;
                  attemptToolCallCount += 1;
                  recordPotentialSideEffect(name, rawArgs);
                  const liveContext = {
                    ...candContext,
                    agent: this.#resolveRefreshedTurnAgent(candidateAgent),
                  };
                  turnToolTimer.beginDirect();
                  try {
                    return await this.deps.toolEngine.executeTool(name, rawArgs, liveContext);
                  } finally {
                    turnToolTimer.endDirect();
                  }
                },
                requestPermission: this.#createPermissionRequester({
                  agentId: candidateAgent.id,
                  threadId: item.threadId,
                  messageId: assistantMessage.id,
                  nonInteractive,
                  disableTools: false,
                  signal: controller.signal,
                }),
                maxTurnLimit: serverSettings.maxTurnLimit,
                contextWindowTokens: serverSettings.claudeCompactWindowTokens,
                promptCacheTtl: serverSettings.promptCacheTtl,
                customProvider,
                customAcp,
                consumeSteerMessages,
                signal: controller.signal,
              })) {
                if (event.type === "session") {
                  activeSessionId = event.sessionId;
                  this.deps.db.saveProviderSession(
                    agent.id,
                    item.threadId,
                    candidate.providerId,
                    event.sessionId,
                    pickedAccount.accountId,
                  );
                } else if (event.type === "text-delta") {
                  const separatedDelta = resolveTextDeltaAfterToolBoundary(
                    textContent,
                    event.text,
                    hadToolCallSinceText,
                  );
                  hadToolCallSinceText = false;
                  textContent += separatedDelta;
                  dirtySinceFlush = true;
                  touchTurnActivity();
                  this.deps.emit({
                    type: "message.delta",
                    agentId: agent.id,
                    threadId: item.threadId,
                    messageId: assistantMessage.id,
                    textDelta: separatedDelta,
                  });
                } else if (event.type === "reasoning-delta") {
                  reasoningContent += event.text;
                  dirtySinceFlush = true;
                  touchTurnActivity();
                  this.deps.emit({
                    type: "message.delta",
                    agentId: agent.id,
                    threadId: item.threadId,
                    messageId: assistantMessage.id,
                    reasoningDelta: event.text,
                  });
                } else if (event.type === "tool-call") {
                  hadToolCallSinceText = true;
                  upsertToolCall({
                    id: event.id,
                    name: event.name,
                    input: event.input,
                    status: event.status,
                    output: event.output,
                  });
                } else if (event.type === "usage") {
                  if (typeof event.inputTokens === "number") attemptInputTokens += event.inputTokens;
                  if (typeof event.outputTokens === "number") attemptOutputTokens += event.outputTokens;
                  if (typeof event.cacheReadTokens === "number")
                    attemptCacheReadTokens += event.cacheReadTokens;
                  if (typeof event.cacheCreationTokens === "number") {
                    attemptCacheCreationTokens += event.cacheCreationTokens;
                  }
                  if (typeof event.model === "string" && event.model.trim()) usedModel = event.model;
                  const activeAuthType = this.#resolveEffectiveAccountAuthType(
                    usedProviderId,
                    pickedAccount.accountId,
                    descriptor.authType,
                  );
                  const inFlightCostUsd = estimateModelCostUsd(
                    usedProviderId,
                    usedModel,
                    attemptInputTokens,
                    attemptOutputTokens,
                    activeAuthType,
                    attemptCacheReadTokens || attemptCacheCreationTokens
                      ? {
                          cacheReadTokens: attemptCacheReadTokens,
                          cacheCreationTokens: attemptCacheCreationTokens,
                        }
                      : null,
                  );
                  if (inFlightCostUsd > 0) {
                    const liveBudget = this.#evaluateAgentBudget(agent, {
                      inFlightTurnCostUsd: inFlightCostUsd,
                    });
                    this.#emitBudgetAlerts(agent, liveBudget.alerts);
                    if (liveBudget.blocked && liveBudget.blockReason) {
                      budgetBlockReason = liveBudget.blockReason;
                      turnError = liveBudget.blockReason;
                      controller.abort(new Error(liveBudget.blockReason));
                      break;
                    }
                  }
                } else if (event.type === "error") {
                  turnError = event.message;
                }

                const now = Date.now();
                if (
                  dirtySinceFlush &&
                  now - lastFlushAt >= 1000 &&
                  !this.deps.isDisposed() &&
                  this.deps.db.getMessage(assistantMessage.id)
                ) {
                  lastFlushAt = now;
                  dirtySinceFlush = false;
                  this.deps.db.updateMessage(assistantMessage.id, {
                    content: textContent,
                    reasoning: reasoningContent,
                    toolCalls,
                    attachments: generatedAttachments,
                    blocks,
                  });
                }
              }

              if (turnError || controller.signal.aborted) {
                this.activeSteerableRuns.delete(agent.id);
                break;
              }
              const leftoverSteers = consumeSteerObjects();
              if (leftoverSteers.length === 0) {
                this.activeSteerableRuns.delete(agent.id);
                break;
              }
              if (textContent.length > 0 && !textContent.endsWith("\n\n")) {
                const spacer = textContent.endsWith("\n") ? "\n" : "\n\n";
                textContent += spacer;
                this.deps.emit({
                  type: "message.delta",
                  agentId: agent.id,
                  threadId: item.threadId,
                  messageId: assistantMessage.id,
                  textDelta: spacer,
                });
              }
              if (!activeSessionId && textContent.trim().length > 0) {
                history.push({ role: "user", content: turnPrompt });
                history.push({ role: "assistant", content: textContent.slice(-4000) });
              }
              turnPrompt = leftoverSteers.map((s) => s.prompt).join("\n\n");
              turnAttachments = leftoverSteers.flatMap((s) => s.attachments);
              includeTurnContext = false;
            }
          } catch (err) {
            if (!controller.signal.aborted) {
              const caughtMsg = err instanceof Error ? err.message : "Agent execution error";
              if (!turnError) {
                turnError = caughtMsg;
              } else if (caughtMsg && !turnError.includes(caughtMsg)) {
                const summary = caughtMsg.split(/\r?\n/)[0]?.trim();
                if (summary && !turnError.includes(summary)) {
                  turnError = `${turnError} (${summary})`;
                }
              }
            }
          }

          if (budgetBlockReason) {
            totalInputTokens = attemptInputTokens;
            totalOutputTokens = attemptOutputTokens;
            totalCacheReadTokens = attemptCacheReadTokens;
            totalCacheCreationTokens = attemptCacheCreationTokens;
            break;
          }

          if (
            !turnError &&
            !controller.signal.aborted &&
            textContent.trim().length === 0 &&
            attemptToolCallCount === 0 &&
            blocks.length === 0 &&
            generatedAttachments.length === 0
          ) {
            turnError = `Provider "${candidate.providerId}" (${usedModel}) returned an empty response.`;
          }

          if (!turnError) {
            totalInputTokens = attemptInputTokens;
            totalOutputTokens = attemptOutputTokens;
            totalCacheReadTokens = attemptCacheReadTokens;
            totalCacheCreationTokens = attemptCacheCreationTokens;
            if (pickedAccount.accountId) {
              this.deps.db.markProviderAccountUsed(pickedAccount.accountId);
              if (acctAttempt > 0 && poolStrategy !== "round-robin") {
                this.deps.db.activateProviderAccount(pickedAccount.accountId);
              }
            }
            break;
          }

          const recordIntermediateAttemptUsage = () => {
            if (attemptInputTokens > 0 || attemptOutputTokens > 0) {
              const durationMs = Date.now() - turnStartedAt;
              const { toolMs, llmMs } = turnToolTimer.finalize(durationMs);
              this.#recordUsageEvent({
                agentId: agent.id,
                agentName: agent.name,
                threadId: item.threadId,
                providerId: usedProviderId,
                accountId: usedAccountId,
                model: usedModel,
                inputTokens: attemptInputTokens,
                outputTokens: attemptOutputTokens,
                cacheReadTokens: attemptCacheReadTokens,
                cacheCreationTokens: attemptCacheCreationTokens,
                durationMs,
                queueMs: turnQueueMs,
                llmMs,
                toolMs,
              });
            }
          };

          if (hasPotentialSideEffects) {
            // Do not call recordIntermediateAttemptUsage() here because failover stops immediately
            // and the final post-loop usage recorder records this attempt once.
            totalInputTokens = attemptInputTokens;
            totalOutputTokens = attemptOutputTokens;
            totalCacheReadTokens = attemptCacheReadTokens;
            totalCacheCreationTokens = attemptCacheCreationTokens;
            const sideEffectNotice =
              "\n[Automatic failover paused: non-read action(s) already ran during this attempt. Review before retrying to avoid duplicate effects.]\n";
            reasoningContent += sideEffectNotice;
            this.deps.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              reasoningDelta: sideEffectNotice,
            });
            // Stop candidate failover cleanly once external/mutating actions may have occurred
            candidates.length = 0;
            break;
          }

          const isContextTooLong =
            /(prompt is too long|context.{0,20}(length|limit|window)|maximum context|too many tokens|request too large)/i.test(
              turnError,
            );
          if (!contextRecoveryAttempted && isContextTooLong) {
            recordIntermediateAttemptUsage();
            contextRecoveryAttempted = true;
            thread = this.deps.compactThread(item.threadId, 4);
            this.deps.db.clearProviderSession(
              agent.id,
              item.threadId,
              candidate.providerId,
              pickedAccount.accountId,
            );
            const compactedMsgs = this.deps.db
              .listMessages(item.threadId, 10)
              .filter(
                (msg) =>
                  msg.id !== assistantMessage.id &&
                  (msg.role === "user" || msg.role === "assistant" || msg.role === "system") &&
                  msg.content.trim().length > 0,
              );
            const refreshedHistory =
              compactedMsgs.length > 0 &&
              compactedMsgs[compactedMsgs.length - 1]?.role === "user" &&
              compactedMsgs[compactedMsgs.length - 1]?.content === item.prompt
                ? compactedMsgs.slice(0, -1)
                : compactedMsgs;
            history.length = 0;
            for (const msg of refreshedHistory.slice(-4)) {
              history.push({ role: msg.role as "user" | "assistant" | "system", content: msg.content });
            }
            const refreshedPromptParts = buildPromptPartsForThread(thread.compactedSummary ?? "");
            effectiveSystemPrompt = refreshedPromptParts.systemPrompt;
            effectiveTurnContext = refreshedPromptParts.turnContext;
            const compactNotice =
              "\n[Context compacted & provider session refreshed after context-length limit]\n";
            reasoningContent += compactNotice;
            this.deps.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              reasoningDelta: compactNotice,
            });
            acctAttempt -= 1;
            continue;
          }

          const isRateLimit =
            /(rate.?limit|\b429\b|quota|too many requests|overloaded|capacity|resource_exhausted)/i.test(
              turnError,
            );
          const isAuthFailure =
            /(\b401\b|invalid_grant|login required|unauthenticated|unauthorized|sign[\s-]?in required)/i.test(
              turnError,
            );
          if (pickedAccount.accountId && (isRateLimit || isAuthFailure)) {
            recordIntermediateAttemptUsage();
            if (isAuthFailure) {
              this.deps.db.markProviderAccountRateLimited(pickedAccount.accountId, 30, turnError);
              clearConfirmedProviderAuth(candidate.providerId, pickedAccount.profileDir ?? null);
            } else {
              const cooldownSeconds = parseQuotaResetSeconds(turnError, 120);
              this.deps.db.markProviderAccountRateLimited(
                pickedAccount.accountId,
                cooldownSeconds,
                turnError,
              );
            }
            const rotateNotice = `\n[Account Pool Rotation → ${isAuthFailure ? "auth failure" : "rate limit"} on ${pickedAccount.label ?? pickedAccount.accountId}]\n`;
            reasoningContent += rotateNotice;
            this.deps.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              reasoningDelta: rotateNotice,
            });
            continue;
          }
          const hasMoreCandidates = candidate !== candidates[candidates.length - 1];
          if (hasMoreCandidates) {
            recordIntermediateAttemptUsage();
            totalInputTokens = 0;
            totalOutputTokens = 0;
            totalCacheReadTokens = 0;
            totalCacheCreationTokens = 0;
          } else {
            totalInputTokens = attemptInputTokens;
            totalOutputTokens = attemptOutputTokens;
            totalCacheReadTokens = attemptCacheReadTokens;
            totalCacheCreationTokens = attemptCacheCreationTokens;
          }
          break;
        }

        if (!turnError) {
          break;
        }
      }
    } finally {
      this.activeSteerableRuns.delete(agent.id);
      const unconsumedSteers = this.pendingSteers.get(agent.id) ?? [];
      this.pendingSteers.delete(agent.id);
      if (unconsumedSteers.length > 0 && !this.deps.isDisposed()) {
        for (const steer of unconsumedSteers) {
          try {
            const requeued = this.deps.db.enqueueMessage({
              agentId: agent.id,
              threadId: steer.threadId,
              prompt: steer.rawPrompt,
              attachments: steer.attachments,
              context: {
                userMessageId: steer.userMessageId,
                voiceTurn: steer.voiceTurn,
                overrideProviderId: steer.overrideProviderId,
                overrideModel: steer.overrideModel,
                overrideReasoningEffort: steer.overrideReasoningEffort,
                nonInteractive: steer.nonInteractive,
                triggerOrigin: steer.triggerOrigin,
              },
            });
            if (steer.nonInteractive) {
              this.nonInteractiveQueueItemIds.add(requeued.id);
            }
            if (steer.triggerOrigin) {
              this.queueItemOrigins.set(requeued.id, steer.triggerOrigin);
            }
            if (
              steer.userMessageId !== undefined ||
              steer.voiceTurn !== undefined ||
              steer.overrideProviderId !== undefined ||
              steer.overrideModel !== undefined ||
              steer.overrideReasoningEffort !== undefined
            ) {
              this.queueItemOverrides.set(requeued.id, {
                userMessageId: steer.userMessageId,
                voiceTurn: steer.voiceTurn,
                overrideProviderId: steer.overrideProviderId,
                overrideModel: steer.overrideModel,
                overrideReasoningEffort: steer.overrideReasoningEffort,
              });
            }
          } catch {
            // Ignore if agent/thread was removed concurrently
          }
        }
        this.deps.emit({
          type: "queue.updated",
          agentId: agent.id,
          items: this.deps.db.listPendingQueue(agent.id),
        });
      }
      mcpBridgeRun?.unregister();
      this.currentMessageIds.delete(agent.id);
      this.activeRuns.delete(agent.id);
      this.activeTurnActivity.delete(agent.id);
      this.deps.interactions.cancelAllForAgent(agent.id);
      this.notifyExecutionWaiters();
    }

    if (
      this.deps.isDisposed() ||
      !this.deps.db.getAgent(agent.id) ||
      !this.deps.db.getMessage(assistantMessage.id)
    ) {
      this.deps.checkpoints?.discardPendingSnapshot(assistantMessage.id);
      try {
        this.deps.db.finishQueueItem(item.id, "cancelled");
      } catch {
        // Ignore if queue row was cascade-deleted
      }
      return "interrupted";
    }

    const recordedInput =
      totalInputTokens > 0
        ? totalInputTokens
        : Math.ceil((effectiveSystemPrompt.length + item.prompt.length) / 4);
    const recordedOutput =
      totalOutputTokens > 0
        ? totalOutputTokens
        : Math.ceil((textContent.length + reasoningContent.length) / 4);

    const budgetHalted = Boolean(budgetBlockReason);
    const aborted = controller.signal.aborted && !budgetHalted;

    if ((!aborted && textContent.length > 0) || totalInputTokens > 0 || totalOutputTokens > 0) {
      const durationMs = Date.now() - turnStartedAt;
      const { toolMs, llmMs } = turnToolTimer.finalize(durationMs);
      this.#recordUsageEvent({
        agentId: agent.id,
        agentName: agent.name,
        threadId: item.threadId,
        providerId: usedProviderId,
        accountId: usedAccountId,
        model: usedModel,
        inputTokens: aborted ? totalInputTokens : recordedInput,
        outputTokens: aborted ? totalOutputTokens : recordedOutput,
        cacheReadTokens: totalCacheReadTokens,
        cacheCreationTokens: totalCacheCreationTokens,
        durationMs,
        queueMs: turnQueueMs,
        llmMs,
        toolMs,
      });
    }

    // Automatic Memory & Skill Review when enabled in Server Settings (records skill outcomes even on error)
    this.deps.runPostTurnMemoryAndSkillReview({
      agent,
      threadId: item.threadId,
      prompt: item.prompt,
      assistantReply: textContent,
      toolCalls,
      serverSettings,
      preloadedSkills,
      availableSkills: skills,
      triggerOrigin,
      nonInteractive,
      parentSystemPrompt: effectiveSystemPrompt,
      outcome: turnError || controller.signal.aborted ? "failure" : "success",
      tokensUsed: recordedInput + recordedOutput,
    });

    const effectiveTurnError = budgetBlockReason ?? (!aborted ? turnError : null);
    const formattedTurnError = effectiveTurnError ? formatUserErrorWithReference(effectiveTurnError) : null;
    const finalStatus = aborted ? "interrupted" : formattedTurnError ? "error" : "completed";
    const finalized = this.deps.db.updateMessage(assistantMessage.id, {
      content: textContent,
      reasoning: reasoningContent,
      toolCalls,
      attachments: generatedAttachments,
      blocks,
      status: finalStatus,
      errorMessage: formattedTurnError,
    });

    if (this.deps.checkpoints) {
      try {
        const checkpoint = await this.deps.checkpoints.finalizeTurnCheckpoint({
          runKey: assistantMessage.id,
          threadId: item.threadId,
          messageId: finalized.id,
          agentId: agent.id,
        });
        if (checkpoint) {
          this.deps.emit({ type: "checkpoint.updated", checkpoint });
        }
      } catch {
        // Checkpoint failures must never fail or hide a finalized turn response.
      }
    }

    if (this.deps.isDisposed()) {
      return "interrupted";
    }

    this.deps.db.finishQueueItem(
      item.id,
      aborted ? "cancelled" : formattedTurnError ? "failed" : "completed",
    );

    if (formattedTurnError) {
      this.deps.db.setAgentStatus(agent.id, "error");
      this.deps.emit({
        type: "turn.error",
        agentId: agent.id,
        threadId: item.threadId,
        messageId: finalized.id,
        error: formattedTurnError,
      });
    }

    const updatedThread = this.deps.db.getThread(item.threadId);
    if (updatedThread) {
      this.deps.emit({ type: "thread.upserted", thread: updatedThread });
    }

    this.deps.emit({
      type: "message.completed",
      message: finalized,
      voiceTurn: Boolean(turnOverrides?.voiceTurn),
      replyToMessageId: turnOverrides?.userMessageId,
    });

    if (this.deps.hooks) {
      await this.deps.hooks.runAfterTurn({
        agentId: agent.id,
        threadId: item.threadId,
        prompt: item.prompt,
        output: finalized.content,
        durationMs: Math.max(0, Date.now() - turnHookStartMs),
        error: formattedTurnError ?? null,
      });
    }

    return finalStatus;
  }

  /** Runs a one-shot prompt against an agent and returns the assistant text (used by Channels, Workflows, Delegation, and Bridges). */
  async runQuickPrompt(
    agentId: string,
    prompt: string,
    history: TurnHistoryEntry[] = [],
    overrides?: {
      overrideProviderId?: string | null;
      overrideModel?: string | null;
      threadId?: string;
      channelId?: string;
      projectId?: string | null;
      workflowId?: string | null;
      signal?: AbortSignal;
      nonInteractive?: boolean;
      triggerOrigin?: MacNodeTriggerOrigin;
      delegationChain?: readonly string[];
      delegationRootId?: string;
      onAttachment?: (attachment: AttachmentRef) => void;
      attachments?: AttachmentRef[];
      minimalContext?: boolean;
      disableTools?: boolean;
      internalSystemCall?: boolean;
      forkFromSystemPrefix?: string;
      allowedToolNames?: readonly string[];
      historyKeepFullCount?: number;
      workspacePathOverride?: string;
      checkpointRunKey?: string;
      queuedAtMs?: number;
      onActivity?: () => void;
      onTextDelta?: (textDelta: string) => void;
      onStatusChange?: (status: { stage: "thinking" | "tool"; toolName?: string }) => void;
    },
  ): Promise<string> {
    // A synchronous child is awaited by its parent, which already owns a slot.
    const slot = overrides?.delegationChain?.length ? null : `quick:${randomUUID()}`;
    try {
      if (slot) await this.waitForExecutionSlot(slot, overrides?.signal);
      overrides?.signal?.throwIfAborted();
      return await this.#executeQuickPrompt(agentId, prompt, history, overrides);
    } finally {
      if (slot) {
        this.reservedAgentIds.delete(slot);
        this.notifyExecutionWaiters();
      }
    }
  }

  async #executeQuickPrompt(
    agentId: string,
    prompt: string,
    history: TurnHistoryEntry[],
    overrides: Parameters<TurnRunner["runQuickPrompt"]>[3],
  ): Promise<string> {
    if (this.deps.isDisposed()) {
      throw new Error("Orchestrator is disposed.");
    }
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before running agent turns.");
    }
    const rawAgent = this.deps.db.getAgent(agentId);
    if (!rawAgent) throw new Error(`Agent "${agentId}" not found`);
    const baseAgent = overrides?.workspacePathOverride
      ? { ...rawAgent, workspacePath: overrides.workspacePathOverride }
      : rawAgent;
    const quickBudgetEval = this.#evaluateAgentBudget(baseAgent, {
      projectId: overrides?.projectId,
      workflowId: overrides?.workflowId,
    });
    this.#emitBudgetAlerts(baseAgent, quickBudgetEval.alerts);
    if (quickBudgetEval.blocked && quickBudgetEval.blockReason) {
      throw new Error(quickBudgetEval.blockReason);
    }
    const minimalContext = Boolean(overrides?.minimalContext);
    const disableTools = Boolean(overrides?.disableTools);
    if (!(minimalContext && disableTools)) {
      const quickHourlyCapError = this.#checkAndRecordHourlyTurnCap(baseAgent);
      if (quickHourlyCapError) {
        throw new Error(quickHourlyCapError);
      }
    }
    const hasOverride = Boolean(overrides?.overrideProviderId?.trim() || overrides?.overrideModel?.trim());
    const primaryProviderId = overrides?.overrideProviderId?.trim() || baseAgent.providerId;
    const primaryModel = overrides?.overrideModel?.trim() || baseAgent.model;

    const serverSettings = this.deps.db.getServerSettings();
    const quickThreadId = overrides?.threadId?.trim() || `ephemeral-${randomUUID()}`;
    const memories = minimalContext ? [] : this.deps.db.listAccessibleMemories(baseAgent.id);
    const skills = minimalContext
      ? []
      : this.deps.workspaceManager.listSkills(baseAgent.workspacePath).filter((skill) => {
          const slug = path.basename(path.dirname(skill.path));
          return this.deps.db.isCapabilityAllowedForAgent("skill", slug, baseAgent.id).allowed;
        });
    const mcpServers =
      minimalContext || disableTools
        ? []
        : this.deps.db
            .listMcpServers()
            .filter((srv) => this.deps.db.isCapabilityAllowedForAgent("mcp", srv.id, baseAgent.id).allowed);
    const sharedKv = minimalContext || overrides?.forkFromSystemPrefix ? [] : this.deps.db.listSharedKv();
    const allAgents = minimalContext || overrides?.forkFromSystemPrefix ? [] : this.deps.db.listAgents();
    const connectedConnectors =
      minimalContext || overrides?.forkFromSystemPrefix ? [] : this.#buildConnectedConnectorSummaries();
    const { systemPrompt: effectiveSystemPrompt, turnContext: effectiveTurnContext } =
      overrides?.forkFromSystemPrefix?.trim()
        ? {
            systemPrompt: overrides.forkFromSystemPrefix,
            turnContext: "",
          }
        : this.deps.workspaceManager.buildCacheSafePromptParts(
            resolveEffectiveTurnAgent(baseAgent, serverSettings, { disableTools }),
            memories,
            skills,
            {
              channelId: overrides?.channelId,
              threadId: quickThreadId,
              mcpServers,
              connectedConnectors,
              sharedKv,
              serverSettings,
              activePrompt: prompt,
              minimalBackgroundMode: minimalContext,
              allAgents,
            },
          );
    const allowedToolSet = overrides?.allowedToolNames ? new Set(overrides.allowedToolNames) : null;
    const effectiveHistory =
      history.length > (overrides?.historyKeepFullCount ?? 6)
        ? pruneTurnHistoryForContext(history, {
            keepFullRecentCount: overrides?.historyKeepFullCount ?? 6,
          })
        : history;

    const candidates = buildFailoverCandidates(
      primaryProviderId,
      primaryModel,
      baseAgent.backupModels,
      serverSettings.backupModels,
      !hasOverride && baseAgent.backupModelsAutomatic !== false,
    );

    const controller = new AbortController();
    const onParentAbort = () => controller.abort(overrides?.signal?.reason);
    if (overrides?.signal?.aborted) {
      controller.abort(overrides.signal.reason);
    } else if (overrides?.signal) {
      overrides.signal.addEventListener("abort", onParentAbort, { once: true });
    }
    this.ephemeralRuns.set(controller, agentId);
    const startedAt = Date.now();
    const quickQueueMs =
      typeof overrides?.queuedAtMs === "number" && Number.isFinite(overrides.queuedAtMs)
        ? Math.max(0, startedAt - overrides.queuedAtMs)
        : 0;
    const quickToolTimer = createToolDurationTracker();
    let output = "";
    let errText = "";
    let quickBudgetBlockReason: string | null = null;
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheCreationTokens = 0;
    let usedProviderId = primaryProviderId;
    let usedAccountId: string | null = null;
    let usedModel = primaryModel;
    let lastQuickToolSpecs: readonly unknown[] | undefined;

    try {
      outer: for (const candidate of candidates) {
        if (controller.signal.aborted || this.deps.isDisposed()) break;
        let descriptor: ProviderDescriptor;
        let driver: ProviderDriver;
        try {
          descriptor = this.deps.registry.getDescriptor(candidate.providerId, serverSettings);
          driver = this.deps.registry.getDriver(candidate.providerId, serverSettings);
        } catch (err) {
          errText = err instanceof Error ? err.message : "Unknown AI provider.";
          continue;
        }
        const maxAccountAttempts = Math.max(
          1,
          this.deps.db.listProviderAccounts(candidate.providerId).length,
        );
        for (let acctAttempt = 0; acctAttempt < maxAccountAttempts; acctAttempt += 1) {
          if (controller.signal.aborted || this.deps.isDisposed()) break outer;
          const poolStrategy = serverSettings.providerPoolStrategies?.[candidate.providerId] ?? "failover";
          const pickedAccount = this.deps.db.pickAvailableAccount(
            candidate.providerId,
            candidate.isBackup ? null : baseAgent.preferredAccountId,
            baseAgent.id,
            poolStrategy,
          );
          const isInternalUtilityCall = overrides?.internalSystemCall ?? (minimalContext && disableTools);
          if (!isInternalUtilityCall && pickedAccount.allAccountsLimited) {
            const resetSuffix = pickedAccount.nextResetAt
              ? ` (next reset: ${pickedAccount.nextResetAt})`
              : "";
            const hasQuickOverride = Boolean(
              overrides?.overrideProviderId?.trim() || overrides?.overrideModel?.trim(),
            );
            const overrideNote = hasQuickOverride
              ? " [model-override-no-fallback: explicit model override disables automatic provider failover]"
              : "";
            errText = `All accounts for ${candidate.providerId} are currently in cooldown or near quota limit${resetSuffix}.${overrideNote}`;
            break;
          }
          if (pickedAccount.accountId && poolStrategy === "round-robin") {
            this.deps.db.touchProviderAccountLastUsed(pickedAccount.accountId);
          }
          const agent: Agent = resolveEffectiveTurnAgent(
            {
              ...baseAgent,
              providerId: candidate.providerId,
              model: candidate.model,
            },
            serverSettings,
            { disableTools },
          );
          const effectiveQuickSettings = disableTools
            ? { ...serverSettings, globalTurboModeEnabled: false }
            : serverSettings;
          const customProvider =
            serverSettings.customProviders.find((p) => p.id === agent.providerId) ?? null;
          const customAcp = serverSettings.customAcpAgents.find((a) => a.id === agent.providerId) ?? null;

          output = "";
          errText = "";
          inputTokens = 0;
          outputTokens = 0;
          cacheReadTokens = 0;
          cacheCreationTokens = 0;
          usedProviderId = candidate.providerId;
          usedAccountId = pickedAccount.accountId;
          usedModel = candidate.model || pickedAccount.defaultModel || agent.model;

          let quickHasSideEffects = false;
          let quickAttemptToolCalls = 0;
          let quickAttemptAttachments = 0;
          const quickRunKey = overrides?.checkpointRunKey?.trim() || `quick-${randomUUID()}`;
          const quickCtx = {
            agent,
            threadId: quickThreadId,
            channelId: overrides?.channelId,
            messageId: quickRunKey,
            runKey: quickRunKey,
            signal: controller.signal,
            serverSettings: effectiveQuickSettings,
            nonInteractive: overrides?.nonInteractive,
            triggerOrigin: overrides?.triggerOrigin ?? (overrides?.nonInteractive ? "bridge" : "owner"),
            delegationChain: overrides?.delegationChain ?? [agent.id],
            delegationRootId: overrides?.delegationRootId ?? quickRunKey,
            emitBlock: () => {},
            addAttachment: (att: AttachmentRef) => {
              quickAttemptAttachments += 1;
              overrides?.onAttachment?.(att);
            },
          };
          const quickMcp = disableTools
            ? null
            : await this.deps.mcpBridge
                .registerRun(
                  quickCtx,
                  () => {
                    quickAttemptToolCalls += 1;
                    overrides?.onActivity?.();
                  },
                  {
                    getLiveAgent: () =>
                      this.#resolveRefreshedTurnAgent(agent, {
                        disableTools,
                        workspacePathOverride: overrides?.workspacePathOverride,
                      }),
                  },
                )
                .catch(() => null);
          const supportsOpenAiTools =
            !disableTools &&
            (descriptor.transport === "openai-api" || descriptor.transport === "anthropic-api");

          const quickOpenAiTools = supportsOpenAiTools
            ? this.deps.toolEngine
                .listOpenAiToolSpecs(agent, {
                  threadId: quickCtx.threadId,
                  deferBuiltins: true,
                  deferMcpThreshold: 8,
                })
                .filter((spec) => !allowedToolSet || allowedToolSet.has(spec.function.name))
            : undefined;
          lastQuickToolSpecs = quickOpenAiTools;
          const useNativeTurnContext =
            descriptor.transport === "anthropic-api" || descriptor.transport === "openai-api";
          try {
            let quickHadToolCallSinceText = false;
            for await (const event of driver.runTurn(descriptor, {
              agent,
              threadId: quickCtx.threadId,
              prompt:
                !useNativeTurnContext && effectiveTurnContext
                  ? `${effectiveTurnContext}\n\n${prompt}`
                  : prompt,
              attachments: overrides?.attachments ?? [],
              systemPrompt: effectiveSystemPrompt,
              turnContext: useNativeTurnContext && effectiveTurnContext ? effectiveTurnContext : undefined,
              history: effectiveHistory,
              sessionId: null,
              apiKey: pickedAccount.apiKey ?? null,
              baseUrl: pickedAccount.baseUrl ?? customProvider?.baseUrl ?? null,
              accountProfileDir: pickedAccount.profileDir ?? null,
              sharedRoot: this.deps.workspaceManager.sharedRoot,
              mcpBridge: quickMcp,
              additionalMcpServers: disableTools ? [] : mcpServers.filter((s) => s.enabled),
              disableTools,
              openAiTools: quickOpenAiTools,
              getOpenAiTools: supportsOpenAiTools
                ? () =>
                    this.deps.toolEngine
                      .listOpenAiToolSpecs(agent, {
                        threadId: quickCtx.threadId,
                        deferBuiltins: true,
                        deferMcpThreshold: 8,
                      })
                      .filter((spec) => !allowedToolSet || allowedToolSet.has(spec.function.name))
                : undefined,
              executeTool: disableTools
                ? undefined
                : async (name, rawArgs) => {
                    quickHadToolCallSinceText = true;
                    quickAttemptToolCalls += 1;
                    if (allowedToolSet && !allowedToolSet.has(name)) {
                      return {
                        content: JSON.stringify({
                          error: `Tool "${name}" is restricted during forked background review.`,
                        }),
                        isError: true,
                      };
                    }
                    if (classifyPotentialSideEffect(name, rawArgs)) {
                      quickHasSideEffects = true;
                    }
                    const liveCtx = {
                      ...quickCtx,
                      agent: this.#resolveRefreshedTurnAgent(agent, {
                        disableTools,
                        workspacePathOverride: overrides?.workspacePathOverride,
                      }),
                    };
                    overrides?.onActivity?.();
                    overrides?.onStatusChange?.({ stage: "tool", toolName: name });
                    quickToolTimer.beginDirect();
                    try {
                      return await this.deps.toolEngine.executeTool(name, rawArgs, liveCtx);
                    } finally {
                      quickToolTimer.endDirect();
                      if (!controller.signal.aborted && !this.deps.isDisposed()) {
                        overrides?.onStatusChange?.({ stage: "thinking" });
                      }
                    }
                  },
              requestPermission: this.#createPermissionRequester({
                agentId: agent.id,
                threadId: quickCtx.threadId,
                channelId: quickCtx.channelId,
                messageId: quickCtx.messageId,
                nonInteractive: Boolean(overrides?.nonInteractive || disableTools),
                disableTools,
                signal: controller.signal,
              }),
              maxTurnLimit: serverSettings.maxTurnLimit,
              contextWindowTokens: serverSettings.claudeCompactWindowTokens,
              promptCacheTtl: serverSettings.promptCacheTtl,
              customProvider,
              customAcp,
              signal: controller.signal,
            })) {
              overrides?.onActivity?.();
              if (event.type === "text-delta") {
                const separatedDelta = resolveTextDeltaAfterToolBoundary(
                  output,
                  event.text,
                  quickHadToolCallSinceText,
                );
                quickHadToolCallSinceText = false;
                output += separatedDelta;
                overrides?.onTextDelta?.(separatedDelta);
              } else if (event.type === "tool-call") {
                quickHadToolCallSinceText = true;
                quickAttemptToolCalls += 1;
                if (classifyPotentialSideEffect(event.name, event.input)) {
                  quickHasSideEffects = true;
                }
                if (event.status === "running") {
                  quickToolTimer.startTool(event.id);
                  overrides?.onStatusChange?.({ stage: "tool", toolName: event.name });
                } else {
                  quickToolTimer.finishTool(event.id);
                  overrides?.onStatusChange?.({ stage: "thinking" });
                }
              } else if (event.type === "usage") {
                if (typeof event.inputTokens === "number") inputTokens += event.inputTokens;
                if (typeof event.outputTokens === "number") outputTokens += event.outputTokens;
                if (typeof event.cacheReadTokens === "number") cacheReadTokens += event.cacheReadTokens;
                if (typeof event.cacheCreationTokens === "number") {
                  cacheCreationTokens += event.cacheCreationTokens;
                }
                if (typeof event.model === "string" && event.model.trim()) usedModel = event.model;
                const quickAuthType = this.#resolveEffectiveAccountAuthType(
                  usedProviderId,
                  usedAccountId,
                  descriptor.authType,
                );
                const liveQuickCost = estimateModelCostUsd(
                  usedProviderId,
                  usedModel,
                  inputTokens,
                  outputTokens,
                  quickAuthType,
                  cacheReadTokens || cacheCreationTokens ? { cacheReadTokens, cacheCreationTokens } : null,
                );
                if (liveQuickCost > 0) {
                  const liveEval = this.#evaluateAgentBudget(baseAgent, {
                    inFlightTurnCostUsd: liveQuickCost,
                    projectId: overrides?.projectId,
                    workflowId: overrides?.workflowId,
                  });
                  this.#emitBudgetAlerts(baseAgent, liveEval.alerts);
                  if (liveEval.blocked && liveEval.blockReason) {
                    quickBudgetBlockReason = liveEval.blockReason;
                    errText = liveEval.blockReason;
                    controller.abort(new Error(liveEval.blockReason));
                    break;
                  }
                }
              } else if (event.type === "error") {
                errText = event.message;
              }
            }
          } catch (err) {
            const caughtMsg = err instanceof Error ? err.message : "Agent execution error";
            if (!errText) {
              errText = caughtMsg;
            } else if (caughtMsg && !errText.includes(caughtMsg)) {
              const summary = caughtMsg.split(/\r?\n/)[0]?.trim();
              if (summary && !errText.includes(summary)) {
                errText = `${errText} (${summary})`;
              }
            }
          } finally {
            quickMcp?.unregister();
            if (!overrides?.checkpointRunKey) {
              this.deps.checkpoints?.discardPendingSnapshot(quickRunKey);
            }
          }

          const recordQuickPartialUsage = () => {
            if (inputTokens > 0 || outputTokens > 0) {
              const durationMs = Date.now() - startedAt;
              const { toolMs, llmMs } = quickToolTimer.finalize(durationMs);
              this.#recordUsageEvent({
                agentId: baseAgent.id,
                agentName: baseAgent.name,
                threadId: `ephemeral-${startedAt}`,
                providerId: usedProviderId,
                accountId: usedAccountId,
                model: usedModel,
                inputTokens,
                outputTokens,
                cacheReadTokens,
                cacheCreationTokens,
                durationMs,
                queueMs: quickQueueMs,
                llmMs,
                toolMs,
                projectId: overrides?.projectId ?? null,
                workflowId: overrides?.workflowId ?? null,
              });
            }
          };

          if (controller.signal.aborted || this.deps.isDisposed()) {
            if (!this.deps.isDisposed()) recordQuickPartialUsage();
            break outer;
          }

          if (
            !errText &&
            output.trim().length === 0 &&
            quickAttemptToolCalls === 0 &&
            quickAttemptAttachments === 0
          ) {
            errText = `Provider "${candidate.providerId}" (${usedModel}) returned an empty response.`;
          }

          if (!errText) {
            if (pickedAccount.accountId) {
              this.deps.db.markProviderAccountUsed(pickedAccount.accountId);
              if (acctAttempt > 0 && poolStrategy !== "round-robin") {
                this.deps.db.activateProviderAccount(pickedAccount.accountId);
              }
            }
            break outer;
          }

          const isRateLimit =
            /(rate.?limit|\b429\b|quota|too many requests|overloaded|capacity|resource_exhausted)/i.test(
              errText,
            );
          const isAuthFailure =
            /(\b401\b|invalid_grant|login required|unauthenticated|unauthorized|sign[\s-]?in required)/i.test(
              errText,
            );
          if (pickedAccount.accountId && (isRateLimit || isAuthFailure)) {
            recordQuickPartialUsage();
            if (isAuthFailure) {
              this.deps.db.markProviderAccountRateLimited(pickedAccount.accountId, 30, errText);
              clearConfirmedProviderAuth(candidate.providerId, pickedAccount.profileDir ?? null);
            } else {
              const cooldownSeconds = parseQuotaResetSeconds(errText, 120);
              this.deps.db.markProviderAccountRateLimited(pickedAccount.accountId, cooldownSeconds, errText);
            }
            if (quickHasSideEffects) {
              break outer;
            }
            continue;
          }
          if (quickHasSideEffects) {
            recordQuickPartialUsage();
            break outer;
          }
          recordQuickPartialUsage();
          break;
        }
      }
    } finally {
      overrides?.signal?.removeEventListener("abort", onParentAbort);
      this.ephemeralRuns.delete(controller);
    }

    if (quickBudgetBlockReason) {
      throw new Error(quickBudgetBlockReason);
    }

    if (controller.signal.aborted || this.deps.isDisposed()) {
      throw new Error("Orchestrator run aborted.");
    }

    if (errText) {
      throw new Error(errText);
    }

    if (output.trim() || inputTokens > 0 || outputTokens > 0) {
      const durationMs = Date.now() - startedAt;
      const { toolMs, llmMs } = quickToolTimer.finalize(durationMs);
      const fallbackInputTokens = this.#estimateSerializedInputTokens({
        systemPrompt: effectiveSystemPrompt,
        prompt,
        history: effectiveHistory,
        toolSpecs: lastQuickToolSpecs,
      });
      this.#recordUsageEvent({
        agentId: baseAgent.id,
        agentName: baseAgent.name,
        threadId: `ephemeral-${startedAt}`,
        providerId: usedProviderId,
        accountId: usedAccountId,
        model: usedModel,
        inputTokens: inputTokens || fallbackInputTokens,
        outputTokens: outputTokens || Math.max(1, estimateTextTokens(output)),
        cacheReadTokens,
        cacheCreationTokens,
        durationMs,
        queueMs: quickQueueMs,
        llmMs,
        toolMs,
        projectId: overrides?.projectId ?? null,
        workflowId: overrides?.workflowId ?? null,
      });
    }

    return output.trim();
  }

  /**
   * Synchronously or asynchronously delegates a task from one agent to another agent
   * with strict cycle prevention, max depth (<= 2 hops), and deadlock-free execution.
   */
  async delegateToAgent(input: DelegateToAgentInput): Promise<DelegateToAgentResult> {
    if (this.deps.isDisposed()) {
      throw new Error("Orchestrator is disposed.");
    }
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before running agent turns.");
    }
    const target = resolveAgentByIdOrName({ db: this.deps.db }, input.targetAgent);
    if (!target) {
      const available = this.deps.db
        .listAgents()
        .map((a) => `${a.name} (${a.id})`)
        .join(", ");
      throw new Error(
        `Target agent "${input.targetAgent}" not found. Available agents: ${available || "none"}`,
      );
    }
    if (target.id === input.fromAgentId) {
      throw new Error(`Loop guard: agent "${input.fromAgentName}" cannot delegate a task to itself.`);
    }
    const sourceAgent = this.deps.db.getAgent(input.fromAgentId);
    if (
      sourceAgent &&
      !isAutonomousPermissionMode(sourceAgent.permissionMode) &&
      isAutonomousPermissionMode(target.permissionMode)
    ) {
      throw new Error(
        `Security guardrail: "${sourceAgent.name}" (${sourceAgent.permissionMode}) cannot delegate tasks to full-access agent "${target.name}".`,
      );
    }
    const chain = input.delegationChain?.length ? [...input.delegationChain] : [input.fromAgentId];
    if (chain.includes(target.id)) {
      throw new Error(`Loop guard: circular delegation detected (${[...chain, target.id].join(" -> ")}).`);
    }
    if (chain.length >= 3) {
      throw new Error(`Loop guard: maximum delegation depth (2 hops) exceeded (${chain.join(" -> ")}).`);
    }

    const waitForCompletion = input.waitForCompletion !== false;
    if (!waitForCompletion) {
      const mail = await this.deps.sendAgentMail(
        {
          fromAgentId: input.fromAgentId,
          fromName: input.fromAgentName,
          toAgentId: target.id,
          subject: `Delegated task from ${input.fromAgentName}`,
          body: input.taskPrompt,
          attachmentPaths: [],
          autoTriggerTurn: true,
        },
        {
          triggerOrigin: input.triggerOrigin ?? "bridge",
          trace: { chain, rootId: input.delegationRootId ?? randomUUID() },
        },
      );
      return {
        ok: true,
        mode: "async",
        targetAgentId: target.id,
        targetAgentName: target.name,
        targetAgentRole: target.role,
        mailId: mail.id,
        response: `Task queued asynchronously for ${target.name} (mail ${mail.id}).`,
        error: null,
      };
    }

    // Synchronous delegation: persist in target agent's active thread for auditability
    // while running via runQuickPrompt to avoid deadlocking waitForExecutionSlot().
    let targetThread = target.activeThreadId ? this.deps.db.getThread(target.activeThreadId) : null;
    if (!targetThread || targetThread.agentId !== target.id) {
      targetThread =
        this.deps.db.listThreads(target.id)[0] ?? this.deps.createThread(target.id, "Main Thread");
    }

    const priorMsgs = this.deps.db.listMessages(targetThread.id, 12);
    const history: TurnHistoryEntry[] = [];
    for (const msg of priorMsgs) {
      if ((msg.role === "user" || msg.role === "assistant") && msg.content.trim().length > 0) {
        history.push({ role: msg.role, content: msg.content });
      }
    }

    const delegatedPrompt = `[Delegated Request from ${input.fromAgentName}]:\n${input.taskPrompt}`;
    const userMsg = this.deps.db.createMessage({
      threadId: targetThread.id,
      agentId: target.id,
      role: "user",
      content: delegatedPrompt,
      attachments: [],
      status: "completed",
    });
    this.deps.emit({ type: "message.created", message: userMsg });

    const hardCapMs = Math.min(900_000, Math.max(5_000, input.timeoutMs ?? 600_000));
    const idleTimeoutMs = Math.min(180_000, hardCapMs);
    const timeoutController = new AbortController();
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timeoutController.abort(
          new Error(`Delegation to ${target.name} timed out after ${idleTimeoutMs}ms without activity.`),
        );
      }, idleTimeoutMs);
      idleTimer.unref();
    };
    const onCallerAbort = () => timeoutController.abort(input.signal?.reason);
    let attachedAbortListener = false;

    const collectedAttachments: AttachmentRef[] = [];
    let worktreeHandle: SubagentWorktreeHandle | null = null;
    let worktreeOutcome: SubagentWorktreeFinalizeResult | null = null;
    const syncCheckpointRunKey = `delegate-${randomUUID()}`;

    try {
      hardTimer = setTimeout(() => {
        timeoutController.abort(
          new Error(`Delegation to ${target.name} reached maximum duration (${hardCapMs}ms).`),
        );
      }, hardCapMs);
      hardTimer.unref();
      resetIdleTimer();
      if (input.signal?.aborted) {
        timeoutController.abort(input.signal.reason);
      } else if (input.signal) {
        input.signal.addEventListener("abort", onCallerAbort, { once: true });
        attachedAbortListener = true;
      }

      if (input.worktreeIsolation) {
        worktreeHandle = target.workspacePath
          ? await prepareSubagentWorktree(target.workspacePath, target.name)
          : null;
        if (!worktreeHandle) {
          throw new Error(
            `Could not create an isolated Git worktree for delegated task to "${target.name}". Refusing to fall back to the main workspace.`,
          );
        }
      }

      const effectivePrompt = worktreeHandle
        ? `${delegatedPrompt}\n\n[Isolated Git Worktree]: Branch \`${worktreeHandle.branchName}\` at \`${worktreeHandle.worktreePath}\`. Any edits remain isolated until reviewed/merged.`
        : delegatedPrompt;
      const replyText = await this.deps.runQuickPrompt(target.id, effectivePrompt, history, {
        threadId: targetThread.id,
        signal: timeoutController.signal,
        delegationChain: [...chain, target.id],
        delegationRootId: input.delegationRootId,
        nonInteractive: input.nonInteractive,
        triggerOrigin: input.triggerOrigin,
        checkpointRunKey: syncCheckpointRunKey,
        ...(worktreeHandle ? { workspacePathOverride: worktreeHandle.worktreePath } : {}),
        onActivity: resetIdleTimer,
        onAttachment: (att) => {
          resetIdleTimer();
          collectedAttachments.push(att);
        },
      });
      if (worktreeHandle) {
        worktreeOutcome = await finalizeSubagentWorktree(worktreeHandle);
      }
      const assistantMsg = this.deps.db.createMessage({
        threadId: targetThread.id,
        agentId: target.id,
        role: "assistant",
        content: replyText,
        attachments: collectedAttachments,
        status: "completed",
      });
      if (this.deps.checkpoints) {
        try {
          const checkpoint = await this.deps.checkpoints.finalizeTurnCheckpoint({
            runKey: syncCheckpointRunKey,
            threadId: targetThread.id,
            messageId: assistantMsg.id,
            agentId: target.id,
          });
          if (checkpoint) {
            this.deps.emit({ type: "checkpoint.updated", checkpoint });
          }
        } catch {
          this.deps.checkpoints.discardPendingSnapshot(syncCheckpointRunKey);
        }
      }
      this.deps.emit({ type: "message.created", message: assistantMsg });
      this.deps.emit({ type: "message.completed", message: assistantMsg });

      return {
        ok: true,
        mode: "sync",
        targetAgentId: target.id,
        targetAgentName: target.name,
        targetAgentRole: target.role,
        threadId: targetThread.id,
        ...(worktreeOutcome
          ? {
              worktreePath: worktreeOutcome.worktreePath,
              worktreeBranch: worktreeOutcome.branchName,
              worktreeKept: worktreeOutcome.kept,
            }
          : {}),
        response: replyText,
        attachments: collectedAttachments,
        error: null,
      };
    } catch (err) {
      this.deps.checkpoints?.discardPendingSnapshot(syncCheckpointRunKey);
      if (worktreeHandle && !worktreeOutcome) {
        worktreeOutcome = await finalizeSubagentWorktree(worktreeHandle);
      }
      const errorMsg = err instanceof Error ? err.message : String(err);
      const failedMsg = this.deps.db.createMessage({
        threadId: targetThread.id,
        agentId: target.id,
        role: "assistant",
        content: "",
        status: "error",
        errorMessage: errorMsg,
      });
      this.deps.emit({ type: "message.created", message: failedMsg });
      this.deps.emit({ type: "message.completed", message: failedMsg });
      return {
        ok: false,
        mode: "sync",
        targetAgentId: target.id,
        targetAgentName: target.name,
        targetAgentRole: target.role,
        threadId: targetThread.id,
        ...(worktreeOutcome
          ? {
              worktreePath: worktreeOutcome.worktreePath,
              worktreeBranch: worktreeOutcome.branchName,
              worktreeKept: worktreeOutcome.kept,
            }
          : {}),
        response: "",
        attachments: collectedAttachments,
        error: errorMsg,
      };
    } finally {
      if (hardTimer) clearTimeout(hardTimer);
      if (idleTimer) clearTimeout(idleTimer);
      if (attachedAbortListener) {
        input.signal?.removeEventListener("abort", onCallerAbort);
      }
    }
  }

  /** Asks an ephemeral side question using recent thread context without polluting thread history. */
  async askSideQuestion(agentId: string, question: string, threadId?: string): Promise<string> {
    const history: TurnHistoryEntry[] = [];
    if (threadId) {
      const prior = this.deps.db.listMessages(threadId, 16);
      for (const msg of prior) {
        if ((msg.role === "user" || msg.role === "assistant") && msg.content.trim().length > 0) {
          history.push({ role: msg.role, content: msg.content });
        }
      }
    }
    return this.deps.runQuickPrompt(
      agentId,
      `[Side Question — answer concisely without modifying thread state]:\n${question}`,
      history,
    );
  }

  #buildConnectedConnectorSummaries(): Array<{ name: string; tools: string[] }> {
    const out: Array<{ name: string; tools: string[] }> = [];
    try {
      const google = this.deps.db.getConnectorConfig<{ accessToken?: string; refreshToken?: string }>(
        "google_workspace",
      );
      if (google?.accessToken || google?.refreshToken) {
        out.push({
          name: "Google Workspace",
          tools: [
            "gmail_search",
            "gmail_read",
            "gmail_create_draft",
            "gmail_send",
            "gcal_list_events",
            "gcal_create_event",
            "gdrive_search",
            "gdrive_read",
            "gdrive_create_doc",
            "gsheets_append_rows",
          ],
        });
      }
      const github = this.deps.db.getConnectorConfig<{ token?: string }>("github");
      if (github?.token?.trim()) {
        out.push({
          name: "GitHub",
          tools: [
            "github_list_repos",
            "github_list_issues",
            "github_get_issue",
            "github_create_issue",
            "github_list_prs",
            "github_get_pr",
            "github_create_comment",
            "github_search_code",
          ],
        });
      }
      const linkedin = this.deps.db.getConnectorConfig<{ accessToken?: string; refreshToken?: string }>(
        "linkedin",
      );
      if (linkedin?.accessToken || linkedin?.refreshToken) {
        out.push({
          name: "LinkedIn",
          tools: ["linkedin_get_profile", "linkedin_create_post", "linkedin_delete_post"],
        });
      }
      const composio = this.deps.db.getConnectorConfig<{ apiKey?: string }>("composio");
      if (composio?.apiKey?.trim()) {
        out.push({
          name: "Composio",
          tools: ["composio_list_actions", "composio_execute_action"],
        });
      }
      if (process.platform === "darwin") {
        out.push({
          name: "macOS Apple Apps",
          tools: ["apple_app"],
        });
      }
    } catch {
      // Best-effort prompt enrichment
    }
    return out;
  }
}
