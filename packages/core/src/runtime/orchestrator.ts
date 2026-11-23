import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { readdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  Agent,
  AgentDataQueryResult,
  AgentDataTableSummary,
  AgentMailItem,
  AgentWait,
  AppleAppQueryResult,
  AttachmentRef,
  AuditLogListQuery,
  AuditLogListResult,
  BitwardenConnectorStatus,
  BrowserActionInput,
  BrowserControlState,
  BrowserFrameResult,
  BrowserProxy,
  BrowserRecorderStopResult,
  BrowserViewerInput,
  BundleImportResult,
  CallMcpToolInput,
  Channel,
  ChannelMessage,
  CliImportResult,
  ComposioConnectorStatus,
  ComputerUseActionInput,
  ComputerUseResult,
  ConnectorVaultEntry,
  CreateAgentInput,
  CreateAgentWaitInput,
  CreateBrowserProxyInput,
  CreateChannelInput,
  CreateHostedSiteInput,
  CreateMcpServerInput,
  CreateMemoryInput,
  CreateMessagingBridgeInput,
  CreatePromptTemplateInput,
  CreateProviderAccountInput,
  CreateRoutineFlowLinkInput,
  CreateRoutineInput,
  CreateVaultItemInput,
  CreateWebhookInput,
  CreateWorkflowInput,
  EnvironmentDescriptor,
  GitHubConnectorStatus,
  GitHubIssueOrPr,
  GitHubRepoSummary,
  HostedSite,
  InstallMarketplaceSkillInput,
  InstanceBundle,
  InteractionRequest,
  LocalServerProbeResult,
  MacAutomationResult,
  MacAutomationTarget,
  MacNodeStatus,
  McpServer,
  MemoryItem,
  Message,
  MessageBlock,
  MessagingBridge,
  OnePasswordConnectorStatus,
  PersonalSettings,
  PromptTemplate,
  ProtonPassConnectorStatus,
  ProviderAccount,
  ProviderAuthFlowState,
  ProviderAvailability,
  ProviderCredentialInput,
  ProviderCredentialSummary,
  PullBackupResult,
  QueueItem,
  RemoteDesktopFrame,
  RemoteDesktopInput,
  RemoteDesktopInputResult,
  RemoteDesktopResolvedTarget,
  RemoteDesktopSession,
  RemoteDesktopStatus,
  RemoteDesktopTarget,
  RemoteDesktopTargetDescriptor,
  ResolveInteractionInput,
  RoutineFlowLink,
  RoutineItem,
  SendAgentMailInput,
  SendChannelMessageInput,
  SendMessageInput,
  ServerSettings,
  SetSharedKvInput,
  SharedKvItem,
  SignInProviderOptions,
  SignInProviderResult,
  SkillSummary,
  SystemMetrics,
  ThemePalette,
  Thread,
  ToolCallRecord,
  UpdateAgentInput,
  UpdateChannelInput,
  UpdateCheckResult,
  UpdatePromptTemplateInput,
  UpdateRoutineInput,
  UpdateVaultItemInput,
  UpdateWorkflowInput,
  UsageSummary,
  VaultItem,
  VaultTotpCode,
  VoiceSpeakResult,
  VoiceStatus,
  VoiceSynthesizeResult,
  VoiceTranscribeInput,
  VoiceTranscribeResult,
  WebhookRoute,
  Workflow,
  WorkflowRun,
  WorkflowStepResult,
  WorkspaceFileEntry,
  WsServerEvent,
} from "@sapbot/contracts";
import { MessagingBridgeManager } from "../bridges/messaging-bridge-manager.js";
import { McpManager } from "../mcp/mcp-manager.js";
import {
  allocateProviderProfileDir,
  discoverSystemProviderAccounts,
  getSapBotProviderAccountsRoot,
} from "../providers/account-discovery.js";
import {
  probeOllamaEndpoint,
  probeOpenAiModelsEndpoint,
  signOutProviderCli,
} from "../providers/cli-discovery.js";
import type { TurnHistoryEntry } from "../providers/driver.js";
import { pruneTurnHistoryForContext } from "../providers/loop-guard.js";
import { clearModelSyncCache, getCachedSyncedDefaultModel } from "../providers/model-sync.js";
import { ProviderAuthFlowManager } from "../providers/provider-auth-flow.js";
import { ProviderRegistry } from "../providers/registry.js";
import { refreshAccountsUsageLimits } from "../providers/usage-limits.js";
import {
  importExternalCliSessions,
  installOrUpdateCliProvider,
  removeCliProvider,
} from "../services/cli-importer.js";
import { ComputerUseController } from "../services/computer-use.js";
import { ConnectorsManager } from "../services/connectors-manager.js";
import { HostedSitesManager } from "../services/hosted-sites.js";
import {
  applyFullPortableBackupZip,
  buildInstanceBundle,
  exportFullPortableBackupZip,
  exportInstanceZipBuffer,
  importInstanceZipBuffer,
  installSkillFromUrl,
  installSkillMarkdown,
  restoreInstanceBundle,
} from "../services/instance-transfer.js";
import { requestMacAutomationAccess } from "../services/mac-automation.js";
import { MacNodeHub, type MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import { RemoteDesktopService } from "../services/remote-desktop.js";
import { ThemeManager } from "../services/theme-manager.js";
import { checkGitHubReleasesUpdate } from "../services/updater-service.js";
import { VoiceService } from "../services/voice-service.js";
import { executeWorkflowGraph, generateRoutinesIcsCalendar } from "../services/workflow-runner.js";
import type { SapBotDatabase } from "../storage/database.js";
import { AgentDataDatabase } from "../tools/agent-data-db.js";
import { resolveAgentByIdOrName } from "../tools/builtin-collab-tools.js";
import { SapBotToolEngine } from "../tools/builtin-tools.js";
import type { DelegateToAgentInput, DelegateToAgentResult } from "../tools/builtin-types.js";
import { InteractionManager } from "../tools/interaction-manager.js";
import { McpBridgeServer } from "../tools/mcp-bridge-server.js";
import { safePublicFetch } from "../tools/network-security.js";
import {
  type PreloadedSkillEntry,
  refineSkillMarkdownFile,
  selectRelevantSkillsAndPreload,
  type WorkspaceManager,
} from "../workspace/workspace-manager.js";
import { isValidCronExpression, matchesCron } from "./cron.js";

/**
 * Selects a verified lightweight utility model for background summarization/compaction tasks.
 * Returns `null` when the current model is already lightweight, when using local/custom endpoints,
 * or when no verified lighter model exists for the provider.
 */
export function selectLightweightUtilityModel(
  providerId: string,
  currentModel?: string | null,
  customProviderBaseUrl?: string | null,
): string | null {
  const customBase = customProviderBaseUrl?.trim();
  if (customBase) {
    const normalizedBase = customBase.toLowerCase();
    const isOfficialEndpoint =
      normalizedBase.startsWith("https://api.openai.com") ||
      normalizedBase.startsWith("https://api.anthropic.com");
    if (!isOfficialEndpoint) {
      return null;
    }
  }

  const normalizedProvider = providerId.trim().toLowerCase();
  const normalizedModel = (currentModel ?? "").trim().toLowerCase();

  switch (normalizedProvider) {
    case "claude":
      return normalizedModel.includes("haiku") ? null : "claude-haiku-5-5";
    case "anthropic":
      return normalizedModel.includes("haiku") ? null : "claude-haiku-4-5-20251001";
    case "codex":
      return normalizedModel.includes("mini") ||
        normalizedModel.includes("nano") ||
        normalizedModel.includes("fast")
        ? null
        : "gpt-5.4-mini";
    case "openai":
      if (normalizedModel.includes("mini") || normalizedModel.includes("nano")) {
        return null;
      }
      return normalizedModel.startsWith("gpt-5") ? "gpt-5.4-mini" : "gpt-4.1-mini";
    case "gemini":
    case "antigravity":
      return normalizedModel.includes("flash") || normalizedModel.includes("lite")
        ? null
        : "gemini-2.5-flash";
    default:
      return null;
  }
}

/**
 * Deterministically extracts durable user profile facts (identity, conventions,
 * language/tooling preferences) from a user prompt and merges them into a bounded
 * single-document profile string. Returns `null` when nothing new was learned.
 */
export function extractUserProfileUpdates(prompt: string, existingProfile = ""): string | null {
  const trimmed = prompt.trim();
  if (!trimmed || trimmed.length > 4000) return null;

  const candidates: string[] = [];

  const identityPatterns = [
    /\b(?:my\s+name\s+is|nama\s+saya(?:\s+adalah)?)\s+([\p{L}\p{N}._-]{2,40}(?:\s+[\p{L}\p{N}._-]{2,40})?)/iu,
    /\b(?:i\s+am\s+a|i'm\s+a|saya\s+(?:seorang|bekerja\s+sebagai))\s+([^.\n,;]{3,80})/iu,
  ];
  for (const rx of identityPatterns) {
    const match = trimmed.match(rx);
    if (match?.[0]) {
      candidates.push(match[0].replace(/\s+/g, " ").trim());
    }
  }

  const preferenceRegex =
    /(?:^|[\s.!?,;])((?:i\s+prefer|always\s+use|never\s+use|always\s+reply\s+in|please\s+always|saya\s+lebih\s+suka|selalu\s+(?:pakai|gunakan|jawab\s+(?:pakai|dengan))|jangan\s+(?:pernah\s+)?(?:pakai|gunakan)|our\s+convention\s+is|konvensi\s+kita(?:\s+adalah)?)\s+[^.\n]{4,180})/giu;
  for (const match of trimmed.matchAll(preferenceRegex)) {
    const captured = match[1]?.replace(/\s+/g, " ").trim();
    if (captured && captured.length >= 10) {
      candidates.push(captured.slice(0, 200));
    }
  }

  if (candidates.length === 0) return null;

  const existingLines = existingProfile
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^User Profile:\s*/i, "")
        .replace(/^\s*[-*]\s+/, "")
        .trim(),
    )
    .filter((line) => line.length >= 6);

  const normalizeKey = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();

  const existingKeys = new Set(existingLines.map(normalizeKey));
  const merged = [...existingLines];
  let added = false;

  for (const candidate of candidates) {
    const key = normalizeKey(candidate);
    if (!key || existingKeys.has(key)) continue;
    existingKeys.add(key);
    merged.push(candidate);
    added = true;
  }

  if (!added) return null;

  const bounded = merged.slice(-12);
  let output = `User Profile:\n${bounded.map((item) => `- ${item}`).join("\n")}`;
  while (output.length > 1100 && bounded.length > 1) {
    bounded.shift();
    output = `User Profile:\n${bounded.map((item) => `- ${item}`).join("\n")}`;
  }
  return output;
}

/**
 * Returns the deduplicated list of skills that were either auto-preloaded
 * for the turn or explicitly opened via `read_local_skill`.
 */
export function detectUsedSkills(
  preloadedSkills: readonly PreloadedSkillEntry[],
  toolCalls: readonly ToolCallRecord[],
  allSkills: readonly SkillSummary[],
): SkillSummary[] {
  const byPath = new Map<string, SkillSummary>();
  for (const entry of preloadedSkills) {
    byPath.set(entry.skill.path, entry.skill);
  }

  for (const tc of toolCalls) {
    if (tc.name !== "read_local_skill") continue;
    const inputText = (tc.input ?? "").toLowerCase();
    for (const skill of allSkills) {
      if (byPath.has(skill.path)) continue;
      const slugDir = path.basename(path.dirname(skill.path)).toLowerCase();
      if (
        inputText.includes(skill.path.toLowerCase()) ||
        (skill.name.length >= 3 && inputText.includes(skill.name.toLowerCase())) ||
        (slugDir.length >= 3 && inputText.includes(slugDir))
      ) {
        byPath.set(skill.path, skill);
      }
    }
  }

  return Array.from(byPath.values());
}

export interface OrchestratorOptions {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  registry?: ProviderRegistry;
  routinePollMs?: number;
  mode?: "local" | "vps";
  version?: string;
  staleWaitMaxAgeMs?: number;
  isScreenLocked?: () => boolean | Promise<boolean>;
  hasScreenCaptureAccess?: () => boolean | Promise<boolean>;
}

export interface SendMessageResult {
  agent: Agent;
  thread: Thread;
  userMessage: Message;
  queued: boolean;
}

interface PendingSteerItem {
  threadId: string;
  prompt: string;
  attachments: AttachmentRef[];
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findMentionedAgentIds(content: string, agents: readonly Agent[], excludeAgentId?: string): string[] {
  if (!content.includes("@")) return [];
  const matched: string[] = [];
  for (const agent of agents) {
    if (excludeAgentId && agent.id === excludeAgentId) continue;
    const cleanName = agent.name.trim();
    if (!cleanName) continue;
    const rx = new RegExp(
      `(?:^|[^\\p{L}\\p{N}_])@${escapeRegexLiteral(cleanName)}(?=$|[^\\p{L}\\p{N}_])`,
      "iu",
    );
    if (rx.test(content)) {
      matched.push(agent.id);
    }
  }
  return matched;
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

async function resolveAttachments(attachmentPaths: string[]): Promise<AttachmentRef[]> {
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

export interface BrowserControlHandlers {
  setTakeover?: (enabled: boolean, tabId?: string) => Promise<BrowserControlState>;
  startRecorder?: (tabId?: string) => Promise<BrowserControlState>;
  stopRecorder?: (tabId?: string) => Promise<BrowserRecorderStopResult>;
  captureFrame?: (tabId?: string, options?: { quality?: number }) => Promise<BrowserFrameResult>;
  dispatchInput?: (
    tabId: string | undefined,
    input: BrowserViewerInput,
  ) => Promise<{ ok: boolean; state: BrowserControlState }>;
}

export class SapBotOrchestrator {
  readonly db: SapBotDatabase;
  readonly workspaceManager: WorkspaceManager;
  readonly registry: ProviderRegistry;
  readonly mode: "local" | "vps";
  readonly version: string;
  private readonly staleWaitMaxAgeMs: number;
  readonly mcpManager: McpManager;
  readonly computerUse: ComputerUseController;
  readonly connectors: ConnectorsManager;
  readonly themeManager: ThemeManager;
  readonly voiceService: VoiceService;
  readonly hostedSites: HostedSitesManager;
  readonly remoteDesktop: RemoteDesktopService;
  readonly macNodeHub: MacNodeHub;
  readonly bridgeManager: MessagingBridgeManager;
  readonly agentDataDb: AgentDataDatabase;
  readonly interactions: InteractionManager;
  readonly toolEngine: SapBotToolEngine;
  readonly mcpBridge: McpBridgeServer;
  readonly providerAuthFlows: ProviderAuthFlowManager;

  private readonly pendingProfileLabels = new Map<string, string>();
  private readonly listeners = new Set<(event: WsServerEvent) => void>();
  private readonly activeRuns = new Map<string, AbortController>();
  private readonly ephemeralRuns = new Map<AbortController, string>();
  private readonly activeWorkflowRuns = new Map<
    string,
    { controller: AbortController; agentIds: Set<string> }
  >();
  private readonly drainingAgents = new Set<string>();
  private readonly activeSteerableRuns = new Map<string, string>();
  private readonly pendingSteers = new Map<string, PendingSteerItem[]>();
  private readonly nonInteractiveQueueItemIds = new Set<string>();
  private readonly queueItemOrigins = new Map<string, MacNodeTriggerOrigin>();
  private readonly remoteDesktopSessionTargets = new Map<string, RemoteDesktopResolvedTarget>();
  private readonly queueItemOverrides = new Map<
    string,
    {
      userMessageId?: string;
      voiceTurn?: boolean;
      overrideProviderId?: string | null;
      overrideModel?: string | null;
      overrideReasoningEffort?: Agent["reasoningEffort"] | null;
    }
  >();
  private readonly consecutiveCompactions = new Map<string, number>();
  private readonly agentTurnTimestamps = new Map<string, number[]>();
  private readonly executionWaiters: Array<() => void> = [];
  private readonly lastWorkflowCronMinuteKey = new Map<string, string>();
  private readonly bridgeChatTurnTimestamps = new Map<string, number[]>();
  private readonly webhookReplayCache = new Map<string, number>();
  private readonly recentSkillRefinements = new Map<string, number>();
  private readonly activeRoutineIds = new Set<string>();
  private lastMaintenanceCleanupAt = 0;
  private routineTimer: ReturnType<typeof setInterval> | null = null;
  private tickingRoutines = false;
  private browserActionHandler:
    | ((input: BrowserActionInput, agentId?: string) => Promise<Record<string, unknown>>)
    | null = null;
  private browserControlHandlers: BrowserControlHandlers | null = null;
  private disposed = false;

  constructor(options: OrchestratorOptions) {
    this.db = options.db;
    this.workspaceManager = options.workspaceManager;
    this.registry = options.registry ?? new ProviderRegistry();
    this.mode = options.mode ?? "local";
    this.version = options.version ?? "0.1.0";
    this.staleWaitMaxAgeMs = Math.max(1_000, options.staleWaitMaxAgeMs ?? 7 * 86_400_000);
    this.mcpManager = new McpManager();
    this.providerAuthFlows = new ProviderAuthFlowManager();
    this.providerAuthFlows.onStateChange((flow) => {
      this.emit({ type: "provider.auth.updated", flow });
    });
    this.computerUse = new ComputerUseController(this.db.getSetting("computer_use_enabled") === "1");
    this.computerUse.setHighlightHandler((payload) => {
      this.emit({
        type: "cua.highlight",
        x: payload.x,
        y: payload.y,
        action: payload.action,
        label: payload.label,
        timestamp: new Date().toISOString(),
      });
    });
    this.connectors = new ConnectorsManager(this.db);
    this.themeManager = new ThemeManager(this.workspaceManager.baseRoot);
    this.voiceService = new VoiceService(this.db, this.workspaceManager.baseRoot);
    this.hostedSites = new HostedSitesManager();
    this.agentDataDb = new AgentDataDatabase(
      path.join(this.workspaceManager.sharedRoot, "Data", "agent-data.db"),
    );
    this.interactions = new InteractionManager((event) => this.emit(event));
    this.macNodeHub = new MacNodeHub({
      onStatusChanged: (status) => {
        this.emit({ type: "macNode.status.updated", status });
      },
    });
    this.toolEngine = new SapBotToolEngine({
      db: this.db,
      agentDataDb: this.agentDataDb,
      workspaceManager: this.workspaceManager,
      mcpManager: this.mcpManager,
      interactions: this.interactions,
      computerUse: this.computerUse,
      macNodeHub: this.macNodeHub,
      getBrowserHandler: () => this.browserActionHandler ?? undefined,
      createAgent: (input) => this.createAgent(input),
      updateAgent: (input) => this.updateAgent(input),
      sendChannelMessage: (input) => this.sendChannelMessage(input),
      sendAgentMail: (input) => this.sendAgentMail(input),
      delegateToAgent: (input) => this.delegateToAgent(input),
      runWorkflow: (workflowId, input) => this.runWorkflow(workflowId, input),
      runRoutineNow: (routineId) => this.runRoutineNow(routineId),
      getServerSettings: () => this.db.getServerSettings(),
      emitEvent: (ev) => this.emit(ev),
      createChannel: (input) => this.createChannel(input),
      updateChannel: (input) => this.updateChannel(input),
      listHostedSites: () => this.listHostedSites(),
      createHostedSite: (input) => this.createHostedSite(input),
      replaceHostedSite: (siteId, directoryPath) => this.replaceHostedSite(siteId, directoryPath),
      deleteHostedSite: (siteId) => this.deleteHostedSite(siteId),
    });
    this.remoteDesktop = new RemoteDesktopService({
      getServerSettings: () => this.db.getServerSettings(),
      computerUse: this.computerUse,
      isScreenLocked: options.isScreenLocked,
      hasScreenCaptureAccess: options.hasScreenCaptureAccess,
      requestApproval: async (title, description) => {
        const primaryAgentId = this.db.listAgents()[0]?.id ?? "remote-desktop";
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 60_000);
        try {
          const res = await this.interactions.requestPermission({
            agentId: primaryAgentId,
            threadId: "remote-desktop",
            messageId: `rd-${Date.now()}`,
            toolName: "remote_desktop",
            actionSummary: title,
            details: description,
            allowAlways: false,
            signal: ac.signal,
          });
          return res.approved;
        } catch {
          return false;
        } finally {
          clearTimeout(timer);
        }
      },
      onSessionUpdated: (session) => {
        this.emit({
          type: "remoteDesktop.session.updated",
          sessionId: session.id,
          status: session.status,
          clientName: session.clientName,
        });
      },
    });
    this.mcpBridge = new McpBridgeServer(
      this.toolEngine,
      path.join(this.workspaceManager.baseRoot, ".runtime"),
    );

    this.db.recoverInterruptedState();
    queueMicrotask(() => {
      if (!this.disposed) {
        this.recoverOpenAgentWaits();
      }
    });

    this.bridgeManager = new MessagingBridgeManager(
      () => this.db.listMessagingBridgesWithTokens(),
      (incoming) => this.handleIncomingBridgeMessage(incoming),
      (bridgeId, status, lastError, connectedIdentity) => {
        this.db.updateMessagingBridgeStatus(bridgeId, status, lastError, connectedIdentity);
        const updated = this.getHydratedMessagingBridge(bridgeId);
        if (updated) {
          this.emit({ type: "bridge.upserted", bridge: updated });
        }
      },
      path.join(this.workspaceManager.baseRoot, ".runtime", "bridges"),
      {
        get: (bridgeId) => {
          const raw = this.db.getSetting(`telegram_offset:${bridgeId}`);
          const parsed = raw ? Number.parseInt(raw, 10) : NaN;
          return Number.isFinite(parsed) ? parsed : undefined;
        },
        set: (bridgeId, offset) => {
          this.db.setSetting(`telegram_offset:${bridgeId}`, String(offset));
        },
      },
    );

    const pollMs = options.routinePollMs ?? 30_000;
    if (pollMs > 0) {
      void this.#pruneTempAttachments();
      this.routineTimer = setInterval(() => {
        void this.tickRoutines();
        this.#runPeriodicMaintenance();
      }, pollMs);
      this.routineTimer.unref();
      this.bridgeManager.start(6_000);
      for (const site of this.db.listHostedSites()) {
        if (site.status === "running") {
          void this.hostedSites.startSite(site).catch(() => {
            this.db.updateHostedSiteStatus(site.id, "stopped");
          });
        }
      }
    }
  }

  #runPeriodicMaintenance(): void {
    const now = Date.now();
    if (now - this.lastMaintenanceCleanupAt < 15 * 60_000) return;
    this.lastMaintenanceCleanupAt = now;
    void this.#pruneTempAttachments();
    const skillCutoff = now - 30 * 60_000;
    for (const [key, ts] of this.recentSkillRefinements.entries()) {
      if (ts < skillCutoff) this.recentSkillRefinements.delete(key);
    }
    const turnCutoff = now - 3_600_000;
    for (const [agentId, list] of this.agentTurnTimestamps.entries()) {
      const kept = list.filter((ts) => ts >= turnCutoff);
      if (kept.length === 0) {
        this.agentTurnTimestamps.delete(agentId);
      } else if (kept.length !== list.length) {
        this.agentTurnTimestamps.set(agentId, kept);
      }
    }
    for (const [key, ts] of this.webhookReplayCache.entries()) {
      if (ts < turnCutoff) this.webhookReplayCache.delete(key);
    }
  }

  private browserStateHandler: (() => Promise<Record<string, unknown>>) | null = null;

  setBrowserActionHandler(
    handler: ((input: BrowserActionInput, agentId?: string) => Promise<Record<string, unknown>>) | null,
  ): void {
    this.browserActionHandler = handler;
  }

  setBrowserStateHandler(handler: (() => Promise<Record<string, unknown>>) | null): void {
    this.browserStateHandler = handler;
  }

  setBrowserControlHandlers(handlers: BrowserControlHandlers | null): void {
    this.browserControlHandlers = handlers;
  }

  notifyBrowserStateUpdated(state: BrowserControlState): void {
    this.emit({ type: "browser.state.updated", state });
  }

  async setBrowserTakeover(enabled: boolean, tabId?: string): Promise<BrowserControlState> {
    if (!this.browserControlHandlers?.setTakeover) {
      throw new Error("Browser takeover control is not available on this host.");
    }
    return this.browserControlHandlers.setTakeover(enabled, tabId);
  }

  async startBrowserRecorder(tabId?: string): Promise<BrowserControlState> {
    if (!this.browserControlHandlers?.startRecorder) {
      throw new Error("Browser recorder is not available on this host.");
    }
    return this.browserControlHandlers.startRecorder(tabId);
  }

  async stopBrowserRecorder(tabId?: string): Promise<BrowserRecorderStopResult> {
    if (!this.browserControlHandlers?.stopRecorder) {
      throw new Error("Browser recorder is not available on this host.");
    }
    return this.browserControlHandlers.stopRecorder(tabId);
  }

  async captureBrowserFrame(tabId?: string, options?: { quality?: number }): Promise<BrowserFrameResult> {
    if (!this.browserControlHandlers?.captureFrame) {
      throw new Error("Browser frame capture is not available on this host.");
    }
    return this.browserControlHandlers.captureFrame(tabId, options);
  }

  async dispatchBrowserInput(
    input: BrowserViewerInput,
  ): Promise<{ ok: boolean; state: BrowserControlState }> {
    if (!this.browserControlHandlers?.dispatchInput) {
      throw new Error("Browser viewer input is not available on this host.");
    }
    return this.browserControlHandlers.dispatchInput(input.tabId, input);
  }

  async getBrowserState(): Promise<Record<string, unknown>> {
    if (this.browserStateHandler) {
      return this.browserStateHandler();
    }
    return {
      open: false,
      url: "",
      title: "",
      loading: false,
      activeTabId: null,
      pipTabId: null,
      tabs: [],
    };
  }

  async executeBrowserAction(input: BrowserActionInput): Promise<Record<string, unknown>> {
    if (!this.browserActionHandler) {
      return {
        ok: false,
        error: "Embedded browser is only available inside the SapBot Desktop window.",
      };
    }
    return this.browserActionHandler(input);
  }

  subscribe(listener: (event: WsServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: WsServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors so one broken socket does not drop other listeners.
      }
    }
  }

  #beginDispose(): void {
    this.disposed = true;
    this.voiceService.dispose();
    this.remoteDesktop.closeAllSessions();
    this.bridgeManager.stop();
    if (this.routineTimer) {
      clearInterval(this.routineTimer);
      this.routineTimer = null;
    }
    for (const [agentId, controller] of this.activeRuns.entries()) {
      controller.abort();
      this.interactions.cancelAllForAgent(agentId);
    }
    this.activeRuns.clear();
    for (const controller of this.ephemeralRuns.keys()) {
      controller.abort();
    }
    this.ephemeralRuns.clear();
    for (const wfRun of this.activeWorkflowRuns.values()) {
      wfRun.controller.abort();
    }
    this.activeWorkflowRuns.clear();
    this.activeSteerableRuns.clear();
    this.pendingSteers.clear();
    this.nonInteractiveQueueItemIds.clear();
    this.queueItemOrigins.clear();
    this.queueItemOverrides.clear();
    this.remoteDesktopSessionTargets.clear();
    this.pendingProfileLabels.clear();
    this.consecutiveCompactions.clear();
    this.agentTurnTimestamps.clear();
    this.lastWorkflowCronMinuteKey.clear();
    this.bridgeChatTurnTimestamps.clear();
    this.webhookReplayCache.clear();
    this.recentSkillRefinements.clear();
    this.activeRoutineIds.clear();
    this.notifyExecutionWaiters();
    this.providerAuthFlows.dispose();
    this.mcpManager.dispose();
  }

  dispose(): void {
    this.#beginDispose();
    void this.hostedSites.stopAll();
    void this.mcpBridge.close();
    this.agentDataDb.close();
  }

  async disposeAsync(): Promise<void> {
    this.#beginDispose();
    await Promise.allSettled([this.hostedSites.stopAll(), this.mcpBridge.close()]);
    this.agentDataDb.close();
  }

  getHostName(): string {
    return os.hostname();
  }

  reconcilePortablePaths(): { relocatedAgents: number; relocatedAttachments: number } {
    return this.db.reconcilePortablePaths(this.workspaceManager);
  }

  getEnvironmentDescriptor(): EnvironmentDescriptor {
    const computerName = this.db.getServerSettings().computerName.trim();
    return {
      environmentId: this.db.getOrCreateEnvironmentId(),
      name: computerName || this.getHostName(),
      mode: this.mode,
      platform: process.platform,
      version: this.version,
      paused: this.db.getSetting("bridge_paused") === "true",
      authConfigured: this.db.hasAuthUsers(),
    };
  }

  // ---- Personal & Server Settings + System Metrics ----

  getPersonalSettings(): PersonalSettings {
    return this.db.getPersonalSettings();
  }

  updatePersonalSettings(patch: Partial<PersonalSettings>): PersonalSettings {
    return this.db.updatePersonalSettings(patch);
  }

  getServerSettings(): ServerSettings {
    return this.db.getServerSettings();
  }

  listAuditLogs(options?: AuditLogListQuery): AuditLogListResult {
    return this.db.listAuditLogs(options);
  }

  clearAuditLogs(): number {
    return this.db.clearAuditLogs();
  }

  updateServerSettings(patch: Partial<ServerSettings>): ServerSettings {
    const prev = this.db.getServerSettings();
    let updated = this.db.updateServerSettings(patch);
    const nextIds = new Set((updated.customProviders ?? []).map((cp) => cp.id));
    const removedIds = (prev.customProviders ?? []).map((cp) => cp.id).filter((id) => !nextIds.has(id));
    if (removedIds.length > 0) {
      const removedSet = new Set(removedIds);
      for (const removedId of removedIds) {
        const orphanedAccounts = this.db.listProviderAccounts(removedId);
        this.db.clearProviderApiKey(removedId);
        for (const acc of orphanedAccounts) {
          void this.#cleanupIsolatedProfileDir(acc.profileDir);
        }
      }
      const fallbackProviderId = removedSet.has(updated.defaultProviderId)
        ? "claude"
        : updated.defaultProviderId;
      const fallbackDescriptor = this.registry.getDescriptor(fallbackProviderId, updated);
      const fallbackModel =
        fallbackProviderId === updated.defaultProviderId && updated.defaultModel?.trim()
          ? updated.defaultModel.trim()
          : fallbackDescriptor.defaultModel;
      for (const agent of this.db.listAgents()) {
        if (removedSet.has(agent.providerId)) {
          const fallbackAgent = this.db.updateAgent({
            id: agent.id,
            providerId: fallbackProviderId,
            model: fallbackModel,
            preferredAccountId: null,
          });
          if (fallbackAgent) {
            this.emit({ type: "agent.upserted", agent: fallbackAgent });
          }
        }
      }
      const filteredBackups = updated.backupModels.filter((b) => !removedSet.has(b.providerId));
      if (
        filteredBackups.length !== updated.backupModels.length ||
        removedSet.has(updated.defaultProviderId)
      ) {
        updated = this.db.updateServerSettings({
          backupModels: filteredBackups,
          ...(removedSet.has(updated.defaultProviderId)
            ? { defaultProviderId: fallbackProviderId, defaultModel: fallbackModel }
            : {}),
        });
      }
    }
    if (
      patch.customProviders !== undefined ||
      patch.customAcpAgents !== undefined ||
      patch.hiddenModels !== undefined
    ) {
      clearModelSyncCache();
    }
    return updated;
  }

  async probeLocalServers(): Promise<LocalServerProbeResult[]> {
    const targets = [
      {
        id: "ollama",
        name: "Ollama Local Server",
        url: "http://127.0.0.1:11434/v1",
        kind: "ollama" as const,
      },
      {
        id: "lmstudio",
        name: "LM Studio Local Server",
        url: "http://127.0.0.1:1234/v1",
        kind: "openai" as const,
      },
      { id: "vllm", name: "vLLM / LocalAI Server", url: "http://127.0.0.1:8000/v1", kind: "openai" as const },
    ];
    return Promise.all(
      targets.map(async (target) => {
        const started = Date.now();
        try {
          if (target.kind === "ollama") {
            const res = await probeOllamaEndpoint(target.url);
            return {
              id: target.id,
              name: target.name,
              url: target.url,
              online: res.reachable,
              models: res.models,
              latencyMs: res.reachable ? Date.now() - started : null,
            };
          }
          const res = await probeOpenAiModelsEndpoint(target.url);
          return {
            id: target.id,
            name: target.name,
            url: target.url,
            online: res.reachable,
            models: res.models,
            latencyMs: res.reachable ? Date.now() - started : null,
          };
        } catch {
          return {
            id: target.id,
            name: target.name,
            url: target.url,
            online: false,
            models: [],
            latencyMs: null,
          };
        }
      }),
    );
  }

  getSystemMetrics(): SystemMetrics {
    const cpus = os.cpus();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    let workspaceBytes = 0;
    for (const agent of this.db.listAgents()) {
      for (const entry of this.workspaceManager.listFiles(agent.workspacePath)) {
        workspaceBytes += entry.sizeBytes;
      }
    }
    return {
      cpuModel: cpus[0]?.model ?? "Apple Silicon",
      cpuCores: cpus.length || 8,
      loadAvg1m: Math.round((os.loadavg()[0] ?? 0) * 100) / 100,
      totalMemoryGb: Math.round((totalMem / 1024 ** 3) * 10) / 10,
      freeMemoryGb: Math.round((freeMem / 1024 ** 3) * 10) / 10,
      usedMemoryPercent: Math.round((usedMem / Math.max(1, totalMem)) * 100),
      uptimeHours: Math.round((os.uptime() / 3600) * 10) / 10,
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      workspaceDiskBytes: workspaceBytes,
    };
  }

  // ---- Providers & CLI Tools ----

  async listProviders(options?: { forceRefresh?: boolean }): Promise<ProviderAvailability[]> {
    const serverSettings = this.db.getServerSettings();
    return this.registry.listAvailability(
      (providerId) => {
        const picked = this.db.pickAvailableAccount(providerId);
        return picked.apiKey || picked.baseUrl || picked.defaultModel
          ? {
              providerId,
              apiKey: picked.apiKey,
              baseUrl: picked.baseUrl,
              defaultModel: picked.defaultModel,
            }
          : this.db.getProviderCredential(providerId);
      },
      {
        serverSettings,
        forceRefresh: options?.forceRefresh,
        getActiveProfileDir: (providerId) => this.db.pickAvailableAccount(providerId).profileDir ?? null,
        getAccountStats: (providerId) => this.db.getProviderAccountStats(providerId),
      },
    );
  }

  syncDiscoveredCliAccounts(): ProviderAccount[] {
    const discovered = discoverSystemProviderAccounts({ includeTelemetry: false });
    for (const item of discovered) {
      const pendingLabel = this.pendingProfileLabels.get(path.resolve(item.profileDir));
      this.db.upsertDiscoveredProviderAccount(pendingLabel ? { ...item, label: pendingLabel } : item);
      if (pendingLabel) {
        this.pendingProfileLabels.delete(path.resolve(item.profileDir));
      }
    }
    clearModelSyncCache();
    const accounts = this.db.listProviderAccounts();
    void refreshAccountsUsageLimits(accounts, { force: false }).catch(() => {});
    return accounts;
  }

  listCredentials(): ProviderCredentialSummary[] {
    return this.db.listProviderCredentialSummaries();
  }

  saveCredential(input: ProviderCredentialInput): ProviderCredentialSummary {
    const saved = this.db.saveProviderCredential(input);
    clearModelSyncCache(input.providerId);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "provider",
      action: "Save Credential",
      detail: `Updated credential for provider ${input.providerId}`,
    });
    return saved;
  }

  async signInProvider(
    providerId: string,
    modeOrOptions: "browser" | "terminal" | Partial<SignInProviderOptions> = "browser",
  ): Promise<SignInProviderResult> {
    const opts: SignInProviderOptions =
      typeof modeOrOptions === "string"
        ? { mode: modeOrOptions, addNewAccount: false }
        : {
            mode: modeOrOptions.mode ?? "browser",
            addNewAccount: Boolean(modeOrOptions.addNewAccount),
            accountId: modeOrOptions.accountId,
            label: modeOrOptions.label,
            authMethodId: modeOrOptions.authMethodId,
          };

    let profileDir: string | null = null;
    if (opts.accountId) {
      const existing = this.db.listProviderAccounts(providerId).find((acc) => acc.id === opts.accountId);
      profileDir = existing?.profileDir ?? null;
    } else if (opts.addNewAccount) {
      profileDir = allocateProviderProfileDir(providerId, randomUUID());
      if (opts.label?.trim()) {
        this.pendingProfileLabels.set(path.resolve(profileDir), opts.label.trim());
      }
    }

    const res = await this.providerAuthFlows.startSignInFlow(providerId, opts.mode, {
      profileDir,
      authMethodId: opts.authMethodId,
      onComplete: () => {
        this.syncDiscoveredCliAccounts();
      },
    });
    this.db.appendAuditLog({
      actor: "Owner",
      category: "provider",
      action: `Sign In (${opts.mode})`,
      detail: `${providerId}${opts.addNewAccount ? " [isolated account]" : ""}: ${res.message}`,
    });
    return res;
  }

  getProviderAuthFlow(providerIdOrFlowId: string): ProviderAuthFlowState | null {
    return this.providerAuthFlows.getFlowState(providerIdOrFlowId);
  }

  listProviderAuthFlows(): ProviderAuthFlowState[] {
    return this.providerAuthFlows.listFlowStates();
  }

  async submitProviderAuthCallback(
    providerIdOrFlowId: string,
    callbackUrlOrCode: string,
  ): Promise<SignInProviderResult> {
    const res = await this.providerAuthFlows.submitCallbackOrCode(providerIdOrFlowId, callbackUrlOrCode);
    if (res.ok) {
      this.syncDiscoveredCliAccounts();
    }
    return res;
  }

  cancelProviderAuthFlow(providerIdOrFlowId: string): ProviderAuthFlowState | null {
    return this.providerAuthFlows.cancelFlow(providerIdOrFlowId);
  }

  async signOutProvider(providerId: string, accountId?: string): Promise<{ ok: boolean; message: string }> {
    const existingAccounts = this.db.listProviderAccounts(providerId);
    const targetAccount = accountId ? (existingAccounts.find((acc) => acc.id === accountId) ?? null) : null;

    const res = await signOutProviderCli(
      providerId,
      targetAccount?.profileDir ? { profileDir: targetAccount.profileDir } : undefined,
    );

    if (targetAccount) {
      this.db.deleteProviderAccount(targetAccount.id);
      if (targetAccount.profileDir) {
        await this.#cleanupIsolatedProfileDir(targetAccount.profileDir);
      }
    } else {
      this.db.clearProviderApiKey(providerId);
      for (const acc of existingAccounts) {
        if (acc.profileDir) {
          await this.#cleanupIsolatedProfileDir(acc.profileDir);
        }
      }
    }

    clearModelSyncCache(providerId);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "provider",
      action: "Sign Out",
      detail: `${providerId}${targetAccount ? ` (${targetAccount.email ?? targetAccount.label})` : ""}: ${res.message}`,
    });
    return res;
  }

  async installCli(providerId: string): Promise<{ ok: boolean; output: string }> {
    const res = await installOrUpdateCliProvider(providerId);
    clearModelSyncCache(providerId);
    return res;
  }

  async removeCli(providerId: string): Promise<{ ok: boolean; output: string }> {
    const res = await removeCliProvider(providerId);
    clearModelSyncCache(providerId);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "provider",
      action: "Remove CLI",
      detail: `${providerId}: ${res.output.slice(0, 120)}`,
    });
    return res;
  }

  async importCliHistory(agentId: string): Promise<CliImportResult> {
    const res = await importExternalCliSessions(this.db, agentId);
    const agent = this.db.getAgent(agentId);
    if (agent) {
      this.emit({ type: "agent.upserted", agent });
    }
    return res;
  }

  // ---- Agents ----

  listAgents(): Agent[] {
    return this.db.listAgents();
  }

  getAgent(agentId: string): Agent | null {
    return this.db.getAgent(agentId);
  }

  createAgent(input: CreateAgentInput): Agent {
    const id = randomUUID();
    const serverSettings = this.db.getServerSettings();
    const providerId = input.providerId?.trim() || serverSettings.defaultProviderId;
    const descriptor = this.registry.getDescriptor(providerId, serverSettings);
    const picked = this.db.pickAvailableAccount(providerId, input.preferredAccountId);
    const settingsDefaultModel =
      providerId === serverSettings.defaultProviderId ? serverSettings.defaultModel?.trim() : "";
    const model =
      input.model?.trim() ||
      picked.defaultModel?.trim() ||
      settingsDefaultModel ||
      getCachedSyncedDefaultModel(providerId) ||
      descriptor.defaultModel;
    const workspacePath = this.workspaceManager.ensureAgentWorkspace(input.name, id, input.workspacePath);

    const personal = this.db.getPersonalSettings();
    const { agent, defaultThread } = this.db.createAgent({
      id,
      name: input.name,
      role: input.role,
      description: input.description,
      accent: input.accent,
      avatarShape: input.avatarShape ?? personal.defaultBotShape ?? "bulat",
      chatColor: input.chatColor,
      chatColorLight: input.chatColorLight,
      providerId,
      model,
      systemPrompt: input.systemPrompt ?? "",
      workspacePath,
      workspaceRelPath: this.workspaceManager.toPortableRelativePath(workspacePath),
      permissionMode: input.permissionMode,
      executionSandbox: input.executionSandbox,
      customCommand: input.customCommand ?? null,
      preferredAccountId: input.preferredAccountId ?? null,
    });

    const configured = this.db.updateAgent({
      id: agent.id,
      allowAutomation: serverSettings.defaultAllowAutomation,
      allowNewChat: serverSettings.defaultAllowNewChat,
      quickAcknowledgement: serverSettings.defaultQuickAcknowledgement,
      busyMessageMode: serverSettings.defaultBusyMessageMode,
    });

    this.db.appendAuditLog({
      actor: "Owner",
      category: "permission",
      action: "Create Agent",
      detail: `Created agent "${configured.name}" (${configured.providerId}/${configured.model}) in ${configured.permissionMode} mode`,
    });
    this.emit({ type: "agent.upserted", agent: configured });
    this.emit({ type: "thread.upserted", thread: defaultThread });
    return configured;
  }

  updateAgent(input: UpdateAgentInput): Agent {
    const agent = this.db.updateAgent(input);
    this.emit({ type: "agent.upserted", agent });
    return agent;
  }

  deleteAgent(agentId: string): boolean {
    const existing = this.db.getAgent(agentId);
    this.abortAgent(agentId);
    this.toolEngine.clearAgentScope(agentId);
    this.agentTurnTimestamps.delete(agentId);
    this.pendingSteers.delete(agentId);
    this.activeSteerableRuns.delete(agentId);
    const ok = this.db.deleteAgent(agentId);
    if (ok) {
      this.db.appendAuditLog({
        actor: "Owner",
        category: "permission",
        action: "Delete Agent",
        detail: `Deleted agent "${existing?.name ?? agentId}"`,
      });
      this.emit({ type: "agent.deleted", agentId });
    }
    return ok;
  }

  duplicateAgent(agentId: string): Agent {
    const source = this.db.getAgent(agentId);
    if (!source) {
      throw new Error(`Agent not found: ${agentId}`);
    }
    const newId = randomUUID();
    const workspacePath = this.workspaceManager.ensureAgentWorkspace(`${source.name} Copy`, newId);
    const workspaceRelPath = this.workspaceManager.toPortableRelativePath(workspacePath);
    const { agent, defaultThread } = this.db.duplicateAgent(agentId, workspacePath, workspaceRelPath);
    this.emit({ type: "agent.upserted", agent });
    this.emit({ type: "thread.upserted", thread: defaultThread });
    return agent;
  }

  // ---- Threads, Branching, Compaction, Messages, Pins, Reactions & Queue ----

  listThreads(agentId: string): Thread[] {
    return this.db.listThreads(agentId);
  }

  clearThreadMessages(threadId: string): Thread {
    this.toolEngine.clearThreadScope(threadId);
    const updated = this.db.clearThreadMessages(threadId);
    this.emit({ type: "thread.upserted", thread: updated });
    return updated;
  }

  createThread(agentId: string, title?: string): Thread {
    const agent = this.db.getAgent(agentId);
    const existing = this.db.listThreads(agentId);
    if (existing.length >= 1 && agent && !agent.allowNewChat) {
      throw new Error(`New chats are disabled for agent "${agent.name}".`);
    }
    const resolvedTitle = title?.trim() || `Thread ${existing.length + 1}`;
    const thread = this.db.createThread(agentId, resolvedTitle);
    const refreshedAgent = this.db.getAgent(agentId);
    if (refreshedAgent) {
      this.emit({ type: "agent.upserted", agent: refreshedAgent });
    }
    this.emit({ type: "thread.upserted", thread });
    return thread;
  }

  renameThread(threadId: string, title: string): Thread {
    const updated = this.db.renameThread(threadId, title);
    this.emit({ type: "thread.upserted", thread: updated });
    return updated;
  }

  setThreadHidden(threadId: string, isHidden: boolean): Thread {
    const updated = this.db.setThreadHidden(threadId, isHidden);
    this.emit({ type: "thread.upserted", thread: updated });
    return updated;
  }

  setThreadPinned(threadId: string, isPinned: boolean): Thread {
    const updated = this.db.setThreadPinned(threadId, isPinned);
    this.emit({ type: "thread.upserted", thread: updated });
    return updated;
  }

  deleteThread(threadId: string): boolean {
    const existing = this.db.getThread(threadId);
    this.toolEngine.clearThreadScope(threadId);
    this.consecutiveCompactions.delete(threadId);
    const ok = this.db.deleteThread(threadId);
    if (ok && existing) {
      const agent = this.db.getAgent(existing.agentId);
      if (agent) {
        this.emit({ type: "agent.upserted", agent });
      }
    }
    return ok;
  }

  branchThread(threadId: string, upToMessageId?: string, title?: string): Thread {
    const branched = this.db.branchThread(threadId, upToMessageId, title);
    const agent = this.db.getAgent(branched.agentId);
    if (agent) {
      this.emit({ type: "agent.upserted", agent });
    }
    this.emit({ type: "thread.upserted", thread: branched });
    return branched;
  }

  compactThread(threadId: string, keepRecentCount = 6, preserveCounter = false): Thread {
    const preThread = this.db.getThread(threadId);
    const priorSummary = preThread?.compactedSummary ?? "";
    const preMessages = this.db.listAllMessages(threadId);
    const toCompact =
      preMessages.length > keepRecentCount
        ? preMessages.slice(0, preMessages.length - keepRecentCount).filter((m) => !m.pinned)
        : [];
    const compacted = this.db.compactThread(threadId, keepRecentCount);
    if (!preserveCounter) {
      this.consecutiveCompactions.set(threadId, 0);
    }
    this.emit({ type: "thread.upserted", thread: compacted });
    if (toCompact.length >= 2) {
      void this.#upgradeThreadCompactionWithLlm(
        compacted.id,
        compacted.agentId,
        toCompact,
        priorSummary,
        compacted.compactedSummary,
      ).catch(() => {});
    }
    return compacted;
  }

  listMessages(threadId: string, limit = 200): Message[] {
    return this.db.listMessages(threadId, limit);
  }

  searchMessagesFts(agentId: string, query: string, options?: { threadId?: string; limit?: number }) {
    return this.db.searchMessagesFts(agentId, query, options);
  }

  readMessageWindow(
    threadId: string,
    options?: { aroundMessageId?: string; before?: number; after?: number; limit?: number },
  ): Message[] {
    return this.db.readMessageWindow(threadId, options);
  }

  searchMemoriesFts(agentId: string, query: string, options?: { limit?: number; channelId?: string }) {
    return this.db.searchMemoriesFts(agentId, query, options);
  }

  listRecentOutboundDeliveries(limit = 30) {
    return this.db.listRecentOutboundDeliveries(limit);
  }

  deleteMessage(messageId: string): boolean {
    const existing = this.db.getMessage(messageId);
    const ok = this.db.deleteMessage(messageId);
    if (ok && existing) {
      const updatedThread = this.db.getThread(existing.threadId);
      if (updatedThread) {
        this.emit({ type: "thread.upserted", thread: updatedThread });
      }
    }
    return ok;
  }

  toggleMessagePin(messageId: string): Message | null {
    const updated = this.db.toggleMessagePin(messageId);
    if (updated) {
      this.emit({ type: "message.completed", message: updated });
    }
    return updated;
  }

  toggleMessageReaction(messageId: string, emoji: string, actor = "user"): Message | null {
    const updated = this.db.toggleMessageReaction(messageId, emoji, actor);
    if (updated) {
      this.emit({ type: "message.completed", message: updated });
    }
    return updated;
  }

  listQueue(agentId: string): QueueItem[] {
    return this.db.listPendingQueue(agentId);
  }

  cancelQueueItem(itemId: string): boolean {
    const item = this.db.getQueueItem(itemId);
    this.nonInteractiveQueueItemIds.delete(itemId);
    const ok = this.db.cancelQueueItem(itemId);
    if (ok && item) {
      this.emit({
        type: "queue.updated",
        agentId: item.agentId,
        items: this.db.listPendingQueue(item.agentId),
      });
    }
    return ok;
  }

  updateQueueItem(itemId: string, prompt: string): QueueItem | null {
    const updated = this.db.updateQueueItemPrompt(itemId, prompt);
    if (updated) {
      this.emit({
        type: "queue.updated",
        agentId: updated.agentId,
        items: this.db.listPendingQueue(updated.agentId),
      });
    }
    return updated;
  }

  reorderQueueItem(itemId: string, direction: "up" | "down"): boolean {
    const item = this.db.getQueueItem(itemId);
    const ok = this.db.reorderQueueItem(itemId, direction);
    if (ok && item) {
      this.emit({
        type: "queue.updated",
        agentId: item.agentId,
        items: this.db.listPendingQueue(item.agentId),
      });
    }
    return ok;
  }

  async steerQueueItemNow(itemId: string): Promise<boolean> {
    const item = this.db.getQueueItem(itemId);
    if (item?.status !== "queued") return false;
    if (this.activeSteerableRuns.get(item.agentId) === item.threadId) {
      this.cancelQueueItem(item.id);
      const steers = this.pendingSteers.get(item.agentId) ?? [];
      const attachmentSuffix =
        item.attachments.length > 0 ? `\n[Attached: ${item.attachments.map((a) => a.name).join(", ")}]` : "";
      steers.push({
        threadId: item.threadId,
        prompt: `${item.prompt}${attachmentSuffix}`.trim(),
        attachments: [...item.attachments],
      });
      this.pendingSteers.set(item.agentId, steers);
      return true;
    }
    const promoted = this.db.promoteQueueItemToFront(item.id);
    if (!promoted) return false;
    this.emit({
      type: "queue.updated",
      agentId: item.agentId,
      items: this.db.listPendingQueue(item.agentId),
    });
    if (!this.drainingAgents.has(item.agentId)) {
      void this.drainAgentQueue(item.agentId);
    }
    return true;
  }

  listPinnedMessagesForAgent(agentId: string): Array<Message & { threadTitle: string }> {
    return this.db.listPinnedMessagesForAgent(agentId);
  }

  async #pruneTempAttachments(maxAgeMs = 24 * 3_600_000): Promise<void> {
    const tmpRoot = path.join(this.workspaceManager.sharedRoot, ".tmp-attachments");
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
    const tmpRoot = path.join(this.workspaceManager.sharedRoot, ".tmp-attachments");
    mkdirSync(tmpRoot, { recursive: true });
    void this.#pruneTempAttachments();
    const safeName = (path.basename(fileName) || "attachment.txt").replace(/[^a-zA-Z0-9._-]+/g, "-");
    const filePath = path.join(tmpRoot, `${Date.now()}-${safeName}`);
    const buf = isText ? Buffer.from(contentBase64, "utf8") : Buffer.from(contentBase64, "base64");
    await writeFile(filePath, buf);
    const refs = await resolveAttachments([filePath]);
    return (
      refs[0] ?? {
        id: randomUUID(),
        name: safeName,
        path: filePath,
        mimeType: "application/octet-stream",
        sizeBytes: buf.byteLength,
      }
    );
  }

  async sendMessage(
    input: SendMessageInput,
    options?: { nonInteractive?: boolean; triggerOrigin?: MacNodeTriggerOrigin },
  ): Promise<SendMessageResult> {
    if (this.disposed) {
      throw new Error("Orchestrator is disposed.");
    }
    const agent = this.db.getAgent(input.agentId);
    if (!agent) {
      throw new Error(`Agent "${input.agentId}" does not exist`);
    }

    const requestedThread = input.threadId ? this.db.getThread(input.threadId) : null;
    let thread =
      (requestedThread && requestedThread.agentId === agent.id ? requestedThread : null) ??
      (agent.activeThreadId ? this.db.getThread(agent.activeThreadId) : null);

    if (!thread) {
      thread = this.createThread(agent.id, "Main Thread");
    } else if (agent.activeThreadId !== thread.id) {
      this.db.setActiveThread(agent.id, thread.id);
    }

    const attachments = await resolveAttachments(input.attachmentPaths);
    const userMessage = this.db.createMessage({
      threadId: thread.id,
      agentId: agent.id,
      role: "user",
      content: input.prompt,
      attachments,
      status: "completed",
    });
    this.emit({ type: "message.created", message: userMessage });

    const canLiveSteer =
      !options?.nonInteractive && !input.voiceTurn && this.activeSteerableRuns.get(agent.id) === thread.id;
    const alreadyBusy =
      this.activeSteerableRuns.has(agent.id) ||
      this.drainingAgents.has(agent.id) ||
      this.activeRuns.has(agent.id);
    const effectiveBusyMode =
      agent.busyMessageMode !== "default"
        ? agent.busyMessageMode
        : this.db.getPersonalSettings().busyMessageMode;

    if (canLiveSteer && effectiveBusyMode === "steer") {
      const steers = this.pendingSteers.get(agent.id) ?? [];
      const attachmentSuffix =
        attachments.length > 0 ? `\n[Attached: ${attachments.map((a) => a.name).join(", ")}]` : "";
      steers.push({
        threadId: thread.id,
        prompt: `${input.prompt}${attachmentSuffix}`.trim(),
        attachments: [...attachments],
      });
      this.pendingSteers.set(agent.id, steers);
      return {
        agent: this.db.getAgent(agent.id) ?? agent,
        thread: this.db.getThread(thread.id) ?? thread,
        userMessage,
        queued: true,
      };
    }

    const enqueued = this.db.enqueueMessage({
      agentId: agent.id,
      threadId: thread.id,
      prompt: input.prompt,
      attachments,
    });
    if (options?.nonInteractive) {
      this.nonInteractiveQueueItemIds.add(enqueued.id);
    }
    if (options?.triggerOrigin) {
      this.queueItemOrigins.set(enqueued.id, options.triggerOrigin);
    } else if (options?.nonInteractive) {
      this.queueItemOrigins.set(enqueued.id, "bridge");
    }
    this.queueItemOverrides.set(enqueued.id, {
      userMessageId: userMessage.id,
      voiceTurn: input.voiceTurn,
      overrideProviderId: input.overrideProviderId,
      overrideModel: input.overrideModel,
      overrideReasoningEffort: input.overrideReasoningEffort,
    });

    this.emit({
      type: "queue.updated",
      agentId: agent.id,
      items: this.db.listPendingQueue(agent.id),
    });

    if (!this.drainingAgents.has(agent.id)) {
      void this.drainAgentQueue(agent.id);
    }

    return {
      agent: this.db.getAgent(agent.id) ?? agent,
      thread: this.db.getThread(thread.id) ?? thread,
      userMessage,
      queued: alreadyBusy,
    };
  }

  private notifyExecutionWaiters(): void {
    while (this.executionWaiters.length > 0) {
      const resolve = this.executionWaiters.shift();
      resolve?.();
    }
  }

  private async waitForExecutionSlot(): Promise<void> {
    while (!this.disposed) {
      const maxParallel = Math.max(1, this.db.getServerSettings().maxParallelTasks || 4);
      if (this.activeRuns.size < maxParallel) {
        return;
      }
      await new Promise<void>((resolve) => {
        this.executionWaiters.push(resolve);
      });
    }
  }

  abortAgent(agentId: string): boolean {
    this.interactions.cancelAllForAgent(agentId);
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
    for (const wfRun of this.activeWorkflowRuns.values()) {
      if (wfRun.agentIds.has(agentId)) {
        wfRun.controller.abort();
        abortedAny = true;
      }
    }
    return abortedAny;
  }

  clearAgentError(agentId: string): Agent | null {
    const existing = this.db.getAgent(agentId);
    if (!existing) return null;
    if (existing.status !== "error") return existing;
    const updated = this.db.setAgentStatus(agentId, "idle");
    if (updated) {
      this.emit({ type: "agent.upserted", agent: updated });
    }
    return updated;
  }

  private async drainAgentQueue(agentId: string): Promise<void> {
    if (this.drainingAgents.has(agentId)) return;
    this.drainingAgents.add(agentId);
    let lastOutcome: "completed" | "error" | "interrupted" = "completed";

    try {
      while (!this.disposed) {
        await this.waitForExecutionSlot();
        if (this.disposed) break;

        const queuedItem = this.db.claimNextQueuedItem(agentId);
        if (!queuedItem) {
          break;
        }

        this.emit({
          type: "queue.updated",
          agentId,
          items: this.db.listPendingQueue(agentId),
        });

        lastOutcome = await this.executeQueueItem(queuedItem);
      }
    } finally {
      this.drainingAgents.delete(agentId);
      if (!this.disposed) {
        const nextStatus = lastOutcome === "error" ? "error" : "idle";
        const updatedAgent = this.db.setAgentStatus(agentId, nextStatus);
        if (updatedAgent) {
          this.emit({ type: "agent.upserted", agent: updatedAgent });
        }
        this.emit({
          type: "queue.updated",
          agentId,
          items: this.db.listPendingQueue(agentId),
        });
      }
    }
  }

  private async executeQueueItem(item: QueueItem): Promise<"completed" | "error" | "interrupted"> {
    const nonInteractive = this.nonInteractiveQueueItemIds.delete(item.id);
    const triggerOrigin: MacNodeTriggerOrigin =
      this.queueItemOrigins.get(item.id) ?? (nonInteractive ? "bridge" : "owner");
    this.queueItemOrigins.delete(item.id);
    const turnOverrides = this.queueItemOverrides.get(item.id);
    this.queueItemOverrides.delete(item.id);
    const baseAgent = this.db.getAgent(item.agentId);
    if (!baseAgent) {
      this.db.finishQueueItem(item.id, "failed");
      return "error";
    }
    const personal = this.db.getPersonalSettings();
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

    if (agent.maxTurnsPerHour > 0) {
      const oneHourAgo = Date.now() - 3_600_000;
      const recent = (this.agentTurnTimestamps.get(agent.id) ?? []).filter((ts) => ts >= oneHourAgo);
      if (recent.length >= agent.maxTurnsPerHour) {
        if (recent.length === 0) {
          this.agentTurnTimestamps.delete(agent.id);
        } else {
          this.agentTurnTimestamps.set(agent.id, recent);
        }
        const rateError = `Rate limit reached: maximum ${agent.maxTurnsPerHour} turn(s)/hour for "${agent.name}".`;
        const msg = this.db.createMessage({
          threadId: item.threadId,
          agentId: agent.id,
          role: "assistant",
          content: "",
          status: "error",
          errorMessage: rateError,
        });
        this.emit({
          type: "message.created",
          message: msg,
          voiceTurn: Boolean(turnOverrides?.voiceTurn),
          replyToMessageId: turnOverrides?.userMessageId,
        });
        this.emit({
          type: "message.completed",
          message: msg,
          voiceTurn: Boolean(turnOverrides?.voiceTurn),
          replyToMessageId: turnOverrides?.userMessageId,
        });
        this.db.finishQueueItem(item.id, "failed");
        this.db.setAgentStatus(agent.id, "error");
        this.emit({
          type: "turn.error",
          agentId: agent.id,
          threadId: item.threadId,
          messageId: msg.id,
          error: rateError,
        });
        return "error";
      }
      recent.push(Date.now());
      this.agentTurnTimestamps.set(agent.id, recent);
    }

    const runningAgent = this.db.setAgentStatus(agent.id, "running");
    if (runningAgent) {
      this.emit({ type: "agent.upserted", agent: runningAgent });
    }

    // Two-stage automatic context window compaction when tokenCount exceeds 85% of effective compact limit:
    // Stage 1 prunes bulky older tool outputs deterministically; Stage 2 compacts middle messages if still above 85%.
    const serverSettings = this.db.getServerSettings();
    let thread = this.db.getThread(item.threadId);
    const effectiveContextLimit = thread
      ? Math.min(thread.contextLimit, serverSettings.claudeCompactWindowTokens || thread.contextLimit)
      : 128_000;
    if (thread && thread.tokenCount > effectiveContextLimit * 0.85) {
      this.db.pruneThreadToolOutputs(thread.id, { keepRecentMessages: 6 });
      thread = this.db.getThread(thread.id) ?? thread;
      if (thread.tokenCount > effectiveContextLimit * 0.85) {
        const compactCount = this.consecutiveCompactions.get(thread.id) ?? 0;
        if (compactCount < 2) {
          thread = this.compactThread(thread.id, 6, true);
          this.consecutiveCompactions.set(thread.id, compactCount + 1);
        }
      }
    } else if (thread) {
      this.consecutiveCompactions.set(thread.id, 0);
    }

    // Load prior messages BEFORE creating the streaming assistant placeholder.
    const priorMessages = this.db.listMessages(item.threadId, 60);
    const history: TurnHistoryEntry[] = [];
    let currentPromptIndex = -1;
    for (let i = priorMessages.length - 1; i >= 0; i -= 1) {
      const candidate = priorMessages[i];
      if (
        candidate?.role === "user" &&
        (turnOverrides?.userMessageId
          ? candidate.id === turnOverrides.userMessageId
          : candidate.content === item.prompt)
      ) {
        currentPromptIndex = i;
        break;
      }
    }
    const trimmedHistory =
      currentPromptIndex >= 0 ? priorMessages.slice(0, currentPromptIndex) : priorMessages;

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
    if (history.length > 6) {
      const pruned = pruneTurnHistoryForContext(history, { keepFullRecentCount: 6 });
      history.splice(0, history.length, ...pruned);
    }

    const assistantMessage = this.db.createMessage({
      threadId: item.threadId,
      agentId: agent.id,
      role: "assistant",
      content: "",
      status: "streaming",
    });
    this.emit({
      type: "message.created",
      message: assistantMessage,
      voiceTurn: Boolean(turnOverrides?.voiceTurn),
      replyToMessageId: turnOverrides?.userMessageId,
    });

    const memories = this.db.listMemories(agent.id);
    const skills = this.workspaceManager.listSkills(agent.workspacePath);
    const preloadedSkills =
      skills.length > 0 ? selectRelevantSkillsAndPreload(skills, item.prompt).preloadedSkills : [];
    const mcpServers = this.db.listMcpServers();
    const sharedKv = this.db.listSharedKv();
    let effectiveSystemPrompt = this.workspaceManager.buildEffectiveSystemPrompt(agent, memories, skills, {
      compactedSummary: thread?.compactedSummary ?? "",
      mcpServers,
      sharedKv,
      serverSettings,
      activePrompt: item.prompt,
    });
    if (turnOverrides?.voiceTurn) {
      const otherAgents = this.db
        .listAgents()
        .filter((a) => a.id !== agent.id)
        .map((a) => `- ${a.name} (id: ${a.id}, role: ${a.role || "Specialist"})`)
        .join("\n");
      const preferredUiLang = personal.language === "en" ? "English" : "Bahasa Indonesia";
      effectiveSystemPrompt += [
        '\n\n## Voice Assistant Mode ("Hai Sap")',
        '- This turn was triggered by the user via the "Hai Sap" Voice Assistant HUD.',
        `- Language Priority: Default to **${preferredUiLang}** (and always reply in Bahasa Indonesia whenever the user speaks Indonesian or mixed Indonesian-English, even if earlier messages in the conversation were in English). Only reply in pure English if the user's current message is clearly a full English sentence.`,
        "- Focus on the Current Message & Answer All Questions: Address ONLY the user's latest prompt directly—NEVER repeat or echo your answers from previous turns. If the user asks multiple questions or points in their message, answer **EVERY SINGLE question/point** completely in order (do not answer only the first question and skip the rest).",
        "- Multi-Agent Coordinator: You can inspect what another agent recently found using `read_agent_recent_activity` (read-only recall) or assign/ask another agent synchronously using `delegate_to_agent` (`waitForCompletion: true` by default) and then combine their findings or send them to MCP tools (e.g., Notion).",
        otherAgents ? `Available specialist teammates:\n${otherAgents}` : "",
        "- Dual Output Format: Provide your complete, helpful Markdown response for visual reading in the HUD, AND include a single `<spoken>...</spoken>` tag at the very end containing a concise, natural 1-3 sentence spoken summary of THIS turn's answer (no Markdown symbols, no URLs, no code blocks) in the same language as your reply.",
      ]
        .filter(Boolean)
        .join("\n");
    }

    const hasTurnOverride = Boolean(
      turnOverrides?.overrideProviderId?.trim() ||
        turnOverrides?.overrideModel?.trim() ||
        (turnOverrides?.voiceTurn &&
          (personal.voiceOverrideProviderId?.trim() || personal.voiceOverrideModel?.trim())),
    );
    const candidates = this.#buildFailoverCandidates(
      agent.providerId,
      agent.model,
      agent.backupModels,
      serverSettings.backupModels,
      !hasTurnOverride && agent.backupModelsAutomatic !== false,
    );

    const controller = new AbortController();
    this.activeRuns.set(agent.id, controller);

    const turnStartedAt = Date.now();
    let textContent = "";
    let reasoningContent = "";
    const toolCalls: ToolCallRecord[] = [];
    const blocks: MessageBlock[] = [];
    const generatedAttachments: AttachmentRef[] = [];
    let turnError: string | null = null;
    let lastFlushAt = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let usedProviderId = agent.providerId;
    let usedAccountId: string | null = null;
    let usedModel = agent.model;

    const toolContext = {
      agent,
      threadId: item.threadId,
      messageId: assistantMessage.id,
      signal: controller.signal,
      serverSettings,
      nonInteractive,
      triggerOrigin,
      delegationChain: [agent.id],
      emitBlock: (block: MessageBlock) => {
        blocks.push(block);
        if (this.disposed || !this.db.getMessage(assistantMessage.id)) return;
        this.db.updateMessage(assistantMessage.id, { blocks });
        this.emit({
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

    const upsertToolCall = (nextRecord: ToolCallRecord) => {
      const existingIdx = toolCalls.findIndex((t) => t.id === nextRecord.id);
      if (existingIdx >= 0) {
        toolCalls[existingIdx] = nextRecord;
      } else {
        toolCalls.push(nextRecord);
      }
      this.emit({
        type: "message.delta",
        agentId: agent.id,
        threadId: item.threadId,
        messageId: assistantMessage.id,
        toolCall: nextRecord,
      });
    };

    const mcpBridgeRun = await this.mcpBridge.registerRun(toolContext, upsertToolCall).catch(() => null);

    let contextRecoveryAttempted = false;

    try {
      for (const candidate of candidates) {
        if (controller.signal.aborted) break;
        const maxAccountAttempts = Math.max(1, this.db.listProviderAccounts(candidate.providerId).length);

        for (let acctAttempt = 0; acctAttempt < maxAccountAttempts; acctAttempt += 1) {
          if (controller.signal.aborted) break;
          turnError = null;
          if (
            (candidate.isBackup || acctAttempt > 0) &&
            textContent.length > 0 &&
            !textContent.endsWith("\n\n")
          ) {
            const divider = textContent.endsWith("\n") ? "\n" : "\n\n";
            textContent += divider;
            this.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              textDelta: divider,
            });
          }
          if (candidate.isBackup && acctAttempt === 0) {
            const failoverNotice = `\n[Automatic Failover → ${candidate.providerId} / ${candidate.model}]\n`;
            reasoningContent += failoverNotice;
            this.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              reasoningDelta: failoverNotice,
            });
          }

          const candidateAgent: Agent = {
            ...agent,
            providerId: candidate.providerId,
            model: candidate.model,
          };
          const pickedAccount = this.db.pickAvailableAccount(
            candidate.providerId,
            candidate.isBackup ? null : agent.preferredAccountId,
            agent.id,
          );
          usedProviderId = candidate.providerId;
          usedAccountId = pickedAccount.accountId;
          usedModel = candidate.model || pickedAccount.defaultModel || agent.model;
          let attemptInputTokens = 0;
          let attemptOutputTokens = 0;

          const existingSession = this.db.getProviderSession(
            agent.id,
            item.threadId,
            candidate.providerId,
            pickedAccount.accountId,
          );
          const customProvider =
            serverSettings.customProviders.find((p) => p.id === candidate.providerId) ?? null;
          const customAcp = serverSettings.customAcpAgents.find((a) => a.id === candidate.providerId) ?? null;
          const descriptor = this.registry.getDescriptor(candidate.providerId, serverSettings);
          const driver = this.registry.getDriver(candidate.providerId, serverSettings);

          const candContext = { ...toolContext, agent: candidateAgent };
          const supportsOpenAiTools =
            descriptor.transport === "openai-api" || descriptor.transport === "anthropic-api";
          const getOpenAiTools = supportsOpenAiTools
            ? () =>
                this.toolEngine.listOpenAiToolSpecs(candidateAgent, {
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

          try {
            while (!controller.signal.aborted) {
              this.activeSteerableRuns.set(agent.id, item.threadId);
              for await (const event of driver.runTurn(descriptor, {
                agent: candidateAgent,
                threadId: item.threadId,
                prompt: turnPrompt,
                attachments: turnAttachments,
                systemPrompt: effectiveSystemPrompt,
                history,
                sessionId: activeSessionId,
                apiKey: pickedAccount.apiKey ?? null,
                baseUrl: pickedAccount.baseUrl ?? customProvider?.baseUrl ?? null,
                accountProfileDir: pickedAccount.profileDir ?? null,
                sharedRoot: this.workspaceManager.sharedRoot,
                mcpBridge: mcpBridgeRun,
                additionalMcpServers: mcpServers.filter((s) => s.enabled),
                openAiTools,
                getOpenAiTools,
                executeTool: (name, rawArgs) => this.toolEngine.executeTool(name, rawArgs, candContext),
                requestPermission: async ({ toolName, actionSummary, details }) => {
                  if (this.db.hasAgentToolPermission(candidateAgent.id, toolName)) {
                    return { approved: true, alwaysAllow: true };
                  }
                  if (nonInteractive) {
                    return { approved: false, alwaysAllow: false };
                  }
                  const res = await this.interactions.requestPermission({
                    agentId: candidateAgent.id,
                    threadId: item.threadId,
                    messageId: assistantMessage.id,
                    toolName,
                    actionSummary,
                    details,
                    allowAlways: true,
                    signal: controller.signal,
                  });
                  if (res.approved && res.alwaysAllow) {
                    this.db.grantAgentToolPermission(candidateAgent.id, toolName);
                  }
                  return res;
                },
                maxTurnLimit: serverSettings.maxTurnLimit,
                promptCacheTtl: serverSettings.promptCacheTtl,
                customProvider,
                customAcp,
                consumeSteerMessages,
                signal: controller.signal,
              })) {
                if (event.type === "session") {
                  activeSessionId = event.sessionId;
                  this.db.saveProviderSession(
                    agent.id,
                    item.threadId,
                    candidate.providerId,
                    event.sessionId,
                    pickedAccount.accountId,
                  );
                } else if (event.type === "text-delta") {
                  textContent += event.text;
                  this.emit({
                    type: "message.delta",
                    agentId: agent.id,
                    threadId: item.threadId,
                    messageId: assistantMessage.id,
                    textDelta: event.text,
                  });
                } else if (event.type === "reasoning-delta") {
                  reasoningContent += event.text;
                  this.emit({
                    type: "message.delta",
                    agentId: agent.id,
                    threadId: item.threadId,
                    messageId: assistantMessage.id,
                    reasoningDelta: event.text,
                  });
                } else if (event.type === "tool-call") {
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
                  if (typeof event.model === "string" && event.model.trim()) usedModel = event.model;
                } else if (event.type === "error") {
                  turnError = event.message;
                }

                const now = Date.now();
                if (now - lastFlushAt > 600 && !this.disposed && this.db.getMessage(assistantMessage.id)) {
                  lastFlushAt = now;
                  this.db.updateMessage(assistantMessage.id, {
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
                this.emit({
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
            }
          } catch (err) {
            if (!controller.signal.aborted) {
              turnError = err instanceof Error ? err.message : "Agent execution error";
            }
          }

          if (!turnError) {
            totalInputTokens = attemptInputTokens;
            totalOutputTokens = attemptOutputTokens;
            if (pickedAccount.accountId) {
              this.db.markProviderAccountUsed(pickedAccount.accountId);
              if (acctAttempt > 0) {
                this.db.activateProviderAccount(pickedAccount.accountId);
              }
            }
            break;
          }

          const recordIntermediateAttemptUsage = () => {
            if (attemptInputTokens > 0 || attemptOutputTokens > 0) {
              const partialUsage = this.db.recordUsageEvent({
                agentId: agent.id,
                agentName: agent.name,
                threadId: item.threadId,
                providerId: usedProviderId,
                accountId: usedAccountId,
                model: usedModel,
                inputTokens: attemptInputTokens,
                outputTokens: attemptOutputTokens,
                durationMs: Date.now() - turnStartedAt,
              });
              this.emit({ type: "usage.recorded", record: partialUsage });
            }
          };

          const isContextTooLong =
            /(prompt is too long|context.{0,20}(length|limit|window)|maximum context|too many tokens|request too large)/i.test(
              turnError,
            );
          if (!contextRecoveryAttempted && isContextTooLong) {
            recordIntermediateAttemptUsage();
            contextRecoveryAttempted = true;
            thread = this.compactThread(item.threadId, 4);
            this.db.clearProviderSession(
              agent.id,
              item.threadId,
              candidate.providerId,
              pickedAccount.accountId,
            );
            const compactedMsgs = this.db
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
            effectiveSystemPrompt = this.workspaceManager.buildEffectiveSystemPrompt(
              agent,
              memories,
              skills,
              {
                compactedSummary: thread.compactedSummary,
                mcpServers,
                sharedKv,
                serverSettings,
                activePrompt: item.prompt,
              },
            );
            const compactNotice =
              "\n[Context compacted & provider session refreshed after context-length limit]\n";
            reasoningContent += compactNotice;
            this.emit({
              type: "message.delta",
              agentId: agent.id,
              threadId: item.threadId,
              messageId: assistantMessage.id,
              reasoningDelta: compactNotice,
            });
            acctAttempt -= 1;
            continue;
          }

          const isRateLimit = /(rate.?limit|\b429\b|quota|too many requests|overloaded|capacity)/i.test(
            turnError,
          );
          if (pickedAccount.accountId && isRateLimit) {
            recordIntermediateAttemptUsage();
            this.db.markProviderAccountRateLimited(pickedAccount.accountId, 120, turnError);
            const rotateNotice = `\n[Account Pool Rotation → rate limit on ${pickedAccount.label ?? pickedAccount.accountId}]\n`;
            reasoningContent += rotateNotice;
            this.emit({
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
          } else {
            totalInputTokens = attemptInputTokens;
            totalOutputTokens = attemptOutputTokens;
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
      if (unconsumedSteers.length > 0 && !this.disposed && !controller.signal.aborted) {
        for (const steer of unconsumedSteers) {
          try {
            this.db.enqueueMessage({
              agentId: agent.id,
              threadId: steer.threadId,
              prompt: steer.prompt,
              attachments: steer.attachments,
            });
          } catch {
            // Ignore if agent/thread was removed concurrently
          }
        }
        this.emit({
          type: "queue.updated",
          agentId: agent.id,
          items: this.db.listPendingQueue(agent.id),
        });
      }
      mcpBridgeRun?.unregister();
      this.activeRuns.delete(agent.id);
      this.interactions.cancelAllForAgent(agent.id);
      this.notifyExecutionWaiters();
    }

    if (this.disposed || !this.db.getAgent(agent.id) || !this.db.getMessage(assistantMessage.id)) {
      try {
        this.db.finishQueueItem(item.id, "cancelled");
      } catch {
        // Ignore if queue row was cascade-deleted
      }
      return "interrupted";
    }

    if (
      !controller.signal.aborted &&
      (textContent.length > 0 || totalInputTokens > 0 || totalOutputTokens > 0)
    ) {
      const recordedInput =
        totalInputTokens > 0
          ? totalInputTokens
          : Math.ceil((effectiveSystemPrompt.length + item.prompt.length) / 4);
      const recordedOutput =
        totalOutputTokens > 0
          ? totalOutputTokens
          : Math.ceil((textContent.length + reasoningContent.length) / 4);
      const usageRecord = this.db.recordUsageEvent({
        agentId: agent.id,
        agentName: agent.name,
        threadId: item.threadId,
        providerId: usedProviderId,
        accountId: usedAccountId,
        model: usedModel,
        inputTokens: recordedInput,
        outputTokens: recordedOutput,
        durationMs: Date.now() - turnStartedAt,
      });
      this.emit({ type: "usage.recorded", record: usageRecord });
    }

    // Automatic Memory & Skill Review when enabled in Server Settings
    if (!turnError && !controller.signal.aborted) {
      this.#runPostTurnMemoryAndSkillReview({
        agent,
        prompt: item.prompt,
        assistantReply: textContent,
        toolCalls,
        serverSettings,
        preloadedSkills,
        availableSkills: skills,
        triggerOrigin,
        nonInteractive,
      });
    }

    const aborted = controller.signal.aborted;
    const finalStatus = aborted ? "interrupted" : turnError ? "error" : "completed";
    const finalized = this.db.updateMessage(assistantMessage.id, {
      content: textContent,
      reasoning: reasoningContent,
      toolCalls,
      attachments: generatedAttachments,
      blocks,
      status: finalStatus,
      errorMessage: aborted ? null : (turnError ?? null),
    });

    this.db.finishQueueItem(item.id, aborted ? "cancelled" : turnError ? "failed" : "completed");

    if (!aborted && turnError) {
      this.db.setAgentStatus(agent.id, "error");
      this.emit({
        type: "turn.error",
        agentId: agent.id,
        threadId: item.threadId,
        messageId: finalized.id,
        error: turnError,
      });
    }

    const updatedThread = this.db.getThread(item.threadId);
    if (updatedThread) {
      this.emit({ type: "thread.upserted", thread: updatedThread });
    }

    this.emit({
      type: "message.completed",
      message: finalized,
      voiceTurn: Boolean(turnOverrides?.voiceTurn),
      replyToMessageId: turnOverrides?.userMessageId,
    });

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
      channelId?: string;
      signal?: AbortSignal;
      nonInteractive?: boolean;
      triggerOrigin?: MacNodeTriggerOrigin;
      delegationChain?: readonly string[];
      onAttachment?: (attachment: AttachmentRef) => void;
      minimalContext?: boolean;
      disableTools?: boolean;
      historyKeepFullCount?: number;
    },
  ): Promise<string> {
    if (this.disposed) {
      throw new Error("Orchestrator is disposed.");
    }
    const baseAgent = this.db.getAgent(agentId);
    if (!baseAgent) throw new Error(`Agent "${agentId}" not found`);
    const hasOverride = Boolean(overrides?.overrideProviderId?.trim() || overrides?.overrideModel?.trim());
    const primaryProviderId = overrides?.overrideProviderId?.trim() || baseAgent.providerId;
    const primaryModel = overrides?.overrideModel?.trim() || baseAgent.model;
    const minimalContext = Boolean(overrides?.minimalContext);
    const disableTools = Boolean(overrides?.disableTools);

    const serverSettings = this.db.getServerSettings();
    const memories = minimalContext ? [] : this.db.listMemories(baseAgent.id);
    const skills = minimalContext ? [] : this.workspaceManager.listSkills(baseAgent.workspacePath);
    const mcpServers = minimalContext || disableTools ? [] : this.db.listMcpServers();
    const sharedKv = minimalContext ? [] : this.db.listSharedKv();
    const effectiveSystemPrompt = this.workspaceManager.buildEffectiveSystemPrompt(
      baseAgent,
      memories,
      skills,
      {
        channelId: overrides?.channelId,
        mcpServers,
        sharedKv,
        serverSettings,
        activePrompt: prompt,
        minimalBackgroundMode: minimalContext,
      },
    );
    const effectiveHistory =
      history.length > (overrides?.historyKeepFullCount ?? 6)
        ? pruneTurnHistoryForContext(history, {
            keepFullRecentCount: overrides?.historyKeepFullCount ?? 6,
          })
        : history;

    const candidates = this.#buildFailoverCandidates(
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
    let output = "";
    let errText = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let usedProviderId = primaryProviderId;
    let usedAccountId: string | null = null;
    let usedModel = primaryModel;

    try {
      outer: for (const candidate of candidates) {
        if (controller.signal.aborted || this.disposed) break;
        const maxAccountAttempts = Math.max(1, this.db.listProviderAccounts(candidate.providerId).length);
        for (let acctAttempt = 0; acctAttempt < maxAccountAttempts; acctAttempt += 1) {
          if (controller.signal.aborted || this.disposed) break outer;
          const pickedAccount = this.db.pickAvailableAccount(
            candidate.providerId,
            candidate.isBackup ? null : baseAgent.preferredAccountId,
            baseAgent.id,
          );
          const agent: Agent = {
            ...baseAgent,
            providerId: candidate.providerId,
            model: candidate.model,
          };
          const customProvider =
            serverSettings.customProviders.find((p) => p.id === agent.providerId) ?? null;
          const customAcp = serverSettings.customAcpAgents.find((a) => a.id === agent.providerId) ?? null;
          const descriptor = this.registry.getDescriptor(agent.providerId, serverSettings);
          const driver = this.registry.getDriver(agent.providerId, serverSettings);

          output = "";
          errText = "";
          inputTokens = 0;
          outputTokens = 0;
          usedProviderId = candidate.providerId;
          usedAccountId = pickedAccount.accountId;
          usedModel = candidate.model || pickedAccount.defaultModel || agent.model;

          const quickCtx = {
            agent,
            threadId: `ephemeral-${randomUUID()}`,
            messageId: `msg-${randomUUID()}`,
            signal: controller.signal,
            serverSettings,
            nonInteractive: overrides?.nonInteractive,
            triggerOrigin: overrides?.triggerOrigin ?? (overrides?.nonInteractive ? "bridge" : "owner"),
            delegationChain: overrides?.delegationChain ?? [agent.id],
            emitBlock: () => {},
            addAttachment: (att: AttachmentRef) => {
              overrides?.onAttachment?.(att);
            },
          };
          const quickMcp = disableTools ? null : await this.mcpBridge.registerRun(quickCtx).catch(() => null);
          const supportsOpenAiTools =
            !disableTools &&
            (descriptor.transport === "openai-api" || descriptor.transport === "anthropic-api");

          try {
            for await (const event of driver.runTurn(descriptor, {
              agent,
              threadId: quickCtx.threadId,
              prompt,
              attachments: [],
              systemPrompt: effectiveSystemPrompt,
              history: effectiveHistory,
              sessionId: null,
              apiKey: pickedAccount.apiKey ?? null,
              baseUrl: pickedAccount.baseUrl ?? customProvider?.baseUrl ?? null,
              accountProfileDir: pickedAccount.profileDir ?? null,
              sharedRoot: this.workspaceManager.sharedRoot,
              mcpBridge: quickMcp,
              additionalMcpServers: disableTools ? [] : mcpServers.filter((s) => s.enabled),
              openAiTools: supportsOpenAiTools
                ? this.toolEngine.listOpenAiToolSpecs(agent, {
                    threadId: quickCtx.threadId,
                    deferBuiltins: true,
                    deferMcpThreshold: 8,
                  })
                : undefined,
              getOpenAiTools: supportsOpenAiTools
                ? () =>
                    this.toolEngine.listOpenAiToolSpecs(agent, {
                      threadId: quickCtx.threadId,
                      deferBuiltins: true,
                      deferMcpThreshold: 8,
                    })
                : undefined,
              executeTool: disableTools
                ? undefined
                : (name, rawArgs) => this.toolEngine.executeTool(name, rawArgs, quickCtx),
              requestPermission: async ({ toolName, actionSummary, details }) => {
                if (this.db.hasAgentToolPermission(agent.id, toolName)) {
                  return { approved: true, alwaysAllow: true };
                }
                if (overrides?.nonInteractive) {
                  return { approved: false, alwaysAllow: false };
                }
                const res = await this.interactions.requestPermission({
                  agentId: agent.id,
                  threadId: quickCtx.threadId,
                  messageId: quickCtx.messageId,
                  toolName,
                  actionSummary,
                  details,
                  allowAlways: true,
                  signal: controller.signal,
                });
                if (res.approved && res.alwaysAllow) {
                  this.db.grantAgentToolPermission(agent.id, toolName);
                }
                return res;
              },
              maxTurnLimit: serverSettings.maxTurnLimit,
              promptCacheTtl: serverSettings.promptCacheTtl,
              customProvider,
              customAcp,
              signal: controller.signal,
            })) {
              if (event.type === "text-delta") {
                output += event.text;
              } else if (event.type === "usage") {
                if (typeof event.inputTokens === "number") inputTokens += event.inputTokens;
                if (typeof event.outputTokens === "number") outputTokens += event.outputTokens;
                if (typeof event.model === "string" && event.model.trim()) usedModel = event.model;
              } else if (event.type === "error") {
                errText = event.message;
              }
            }
          } catch (err) {
            errText = err instanceof Error ? err.message : "Agent execution error";
          } finally {
            quickMcp?.unregister();
          }

          if (controller.signal.aborted || this.disposed) {
            break outer;
          }

          if (!errText) {
            if (pickedAccount.accountId) {
              this.db.markProviderAccountUsed(pickedAccount.accountId);
              if (acctAttempt > 0) {
                this.db.activateProviderAccount(pickedAccount.accountId);
              }
            }
            break outer;
          }

          const isRateLimit = /(rate.?limit|\b429\b|quota|too many requests|overloaded|capacity)/i.test(
            errText,
          );
          const hasMoreCandidates = candidate !== candidates[candidates.length - 1];
          if (pickedAccount.accountId && isRateLimit) {
            if (inputTokens > 0 || outputTokens > 0) {
              const partialRecord = this.db.recordUsageEvent({
                agentId: baseAgent.id,
                agentName: baseAgent.name,
                threadId: `ephemeral-${startedAt}`,
                providerId: usedProviderId,
                accountId: usedAccountId,
                model: usedModel,
                inputTokens,
                outputTokens,
                durationMs: Date.now() - startedAt,
              });
              this.emit({ type: "usage.recorded", record: partialRecord });
            }
            this.db.markProviderAccountRateLimited(pickedAccount.accountId, 120, errText);
            continue;
          }
          if (hasMoreCandidates && (inputTokens > 0 || outputTokens > 0)) {
            const partialRecord = this.db.recordUsageEvent({
              agentId: baseAgent.id,
              agentName: baseAgent.name,
              threadId: `ephemeral-${startedAt}`,
              providerId: usedProviderId,
              accountId: usedAccountId,
              model: usedModel,
              inputTokens,
              outputTokens,
              durationMs: Date.now() - startedAt,
            });
            this.emit({ type: "usage.recorded", record: partialRecord });
          }
          break;
        }
      }
    } finally {
      overrides?.signal?.removeEventListener("abort", onParentAbort);
      this.ephemeralRuns.delete(controller);
    }

    if (controller.signal.aborted || this.disposed) {
      throw new Error("Orchestrator run aborted.");
    }

    if (errText) {
      throw new Error(errText);
    }

    if (output.trim()) {
      const record = this.db.recordUsageEvent({
        agentId: baseAgent.id,
        agentName: baseAgent.name,
        threadId: `ephemeral-${startedAt}`,
        providerId: usedProviderId,
        accountId: usedAccountId,
        model: usedModel,
        inputTokens: inputTokens || Math.ceil((effectiveSystemPrompt.length + prompt.length) / 4),
        outputTokens: outputTokens || Math.ceil(output.length / 4),
        durationMs: Date.now() - startedAt,
      });
      this.emit({ type: "usage.recorded", record });
    }

    return output.trim();
  }

  /**
   * Synchronously or asynchronously delegates a task from one agent to another agent
   * with strict cycle prevention, max depth (<= 2 hops), and deadlock-free execution.
   */
  async delegateToAgent(input: DelegateToAgentInput): Promise<DelegateToAgentResult> {
    if (this.disposed) {
      throw new Error("Orchestrator is disposed.");
    }
    const target = resolveAgentByIdOrName({ db: this.db }, input.targetAgent);
    if (!target) {
      const available = this.db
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
    const sourceAgent = this.db.getAgent(input.fromAgentId);
    if (
      sourceAgent &&
      sourceAgent.permissionMode !== "full-access" &&
      target.permissionMode === "full-access"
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
      const mail = await this.sendAgentMail(
        {
          fromAgentId: input.fromAgentId,
          fromName: input.fromAgentName,
          toAgentId: target.id,
          subject: `Delegated task from ${input.fromAgentName}`,
          body: input.taskPrompt,
          attachmentPaths: [],
          autoTriggerTurn: true,
        },
        { triggerOrigin: input.triggerOrigin ?? "bridge" },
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
    let targetThread = target.activeThreadId ? this.db.getThread(target.activeThreadId) : null;
    if (!targetThread || targetThread.agentId !== target.id) {
      targetThread = this.db.listThreads(target.id)[0] ?? this.createThread(target.id, "Main Thread");
    }

    const priorMsgs = this.db.listMessages(targetThread.id, 12);
    const history: TurnHistoryEntry[] = [];
    for (const msg of priorMsgs) {
      if ((msg.role === "user" || msg.role === "assistant") && msg.content.trim().length > 0) {
        history.push({ role: msg.role, content: msg.content });
      }
    }

    const delegatedPrompt = `[Delegated Request from ${input.fromAgentName}]:\n${input.taskPrompt}`;
    const userMsg = this.db.createMessage({
      threadId: targetThread.id,
      agentId: target.id,
      role: "user",
      content: delegatedPrompt,
      attachments: [],
      status: "completed",
    });
    this.emit({ type: "message.created", message: userMsg });

    const timeoutMs = Math.min(180_000, Math.max(5_000, input.timeoutMs ?? 90_000));
    const timeoutController = new AbortController();
    const timer = setTimeout(() => {
      timeoutController.abort(new Error(`Delegation to ${target.name} timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    const onCallerAbort = () => timeoutController.abort(input.signal?.reason);
    if (input.signal?.aborted) {
      timeoutController.abort(input.signal.reason);
    } else if (input.signal) {
      input.signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    const collectedAttachments: AttachmentRef[] = [];
    try {
      const replyText = await this.runQuickPrompt(target.id, delegatedPrompt, history, {
        signal: timeoutController.signal,
        delegationChain: [...chain, target.id],
        nonInteractive: input.nonInteractive,
        triggerOrigin: input.triggerOrigin,
        onAttachment: (att) => {
          collectedAttachments.push(att);
        },
      });
      const assistantMsg = this.db.createMessage({
        threadId: targetThread.id,
        agentId: target.id,
        role: "assistant",
        content: replyText,
        attachments: collectedAttachments,
        status: "completed",
      });
      this.emit({ type: "message.created", message: assistantMsg });
      this.emit({ type: "message.completed", message: assistantMsg });

      return {
        ok: true,
        mode: "sync",
        targetAgentId: target.id,
        targetAgentName: target.name,
        targetAgentRole: target.role,
        threadId: targetThread.id,
        response: replyText,
        attachments: collectedAttachments,
        error: null,
      };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const failedMsg = this.db.createMessage({
        threadId: targetThread.id,
        agentId: target.id,
        role: "assistant",
        content: "",
        status: "error",
        errorMessage: errorMsg,
      });
      this.emit({ type: "message.created", message: failedMsg });
      this.emit({ type: "message.completed", message: failedMsg });
      return {
        ok: false,
        mode: "sync",
        targetAgentId: target.id,
        targetAgentName: target.name,
        targetAgentRole: target.role,
        threadId: targetThread.id,
        response: "",
        attachments: collectedAttachments,
        error: errorMsg,
      };
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  /** Asks an ephemeral side question using recent thread context without polluting thread history. */
  async askSideQuestion(agentId: string, question: string, threadId?: string): Promise<string> {
    const history: TurnHistoryEntry[] = [];
    if (threadId) {
      const prior = this.db.listMessages(threadId, 16);
      for (const msg of prior) {
        if ((msg.role === "user" || msg.role === "assistant") && msg.content.trim().length > 0) {
          history.push({ role: msg.role, content: msg.content });
        }
      }
    }
    return this.runQuickPrompt(
      agentId,
      `[Side Question — answer concisely without modifying thread state]:\n${question}`,
      history,
    );
  }

  // ---- Workspace, Memories, Skills, Routines ----

  listFiles(agentId: string, subPath?: string): WorkspaceFileEntry[] {
    const agent = this.db.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent "${agentId}" not found`);
    }
    return this.workspaceManager.listFiles(agent.workspacePath, subPath);
  }

  readFilePreview(agentId: string, relativePath: string): { content: string; truncated: boolean } {
    const agent = this.db.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent "${agentId}" not found`);
    }
    return this.workspaceManager.readFilePreview(agent.workspacePath, relativePath);
  }

  transferFileBetweenAgents(fromAgentId: string, toAgentId: string, relativePath: string): string {
    const fromAgent = this.db.getAgent(fromAgentId);
    const toAgent = this.db.getAgent(toAgentId);
    if (!fromAgent || !toAgent) {
      throw new Error("Both source and destination agents must exist");
    }
    return this.workspaceManager.transferFile(fromAgent.workspacePath, toAgent.workspacePath, relativePath);
  }

  listSkills(agentId: string): SkillSummary[] {
    const agent = this.db.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent "${agentId}" not found`);
    }
    return this.workspaceManager.listSkills(agent.workspacePath);
  }

  listMemories(agentId: string): MemoryItem[] {
    return this.db.listMemories(agentId);
  }

  createMemory(input: CreateMemoryInput): MemoryItem {
    const item = this.db.createMemory(input);
    this.emit({ type: "memory.updated", agentId: item.agentId });
    return item;
  }

  deleteMemory(memoryId: string): boolean {
    const existing = this.db.getMemory(memoryId);
    const ok = this.db.deleteMemory(memoryId);
    if (ok) {
      this.emit({ type: "memory.updated", agentId: existing?.agentId ?? "*" });
    }
    return ok;
  }

  listRoutines(agentId: string): RoutineItem[] {
    return this.db.listRoutines(agentId);
  }

  createRoutine(input: CreateRoutineInput): RoutineItem {
    const routine = this.db.createRoutine(input);
    this.emit({ type: "routine.updated", agentId: routine.agentId, routine });
    return routine;
  }

  toggleRoutine(routineId: string, enabled: boolean): RoutineItem | null {
    const routine = this.db.toggleRoutine(routineId, enabled);
    if (routine) {
      this.emit({ type: "routine.updated", agentId: routine.agentId, routine });
    }
    return routine;
  }

  updateRoutine(input: UpdateRoutineInput): RoutineItem {
    const routine = this.db.updateRoutine(input);
    this.emit({ type: "routine.updated", agentId: routine.agentId, routine });
    return routine;
  }

  deleteRoutine(routineId: string): boolean {
    const existing = this.db.getRoutine(routineId);
    const ok = this.db.deleteRoutine(routineId);
    if (ok) {
      this.emit({ type: "routine.updated", agentId: existing?.agentId ?? "*" });
    }
    return ok;
  }

  async runRoutineNow(routineId: string): Promise<RoutineItem | null> {
    const routine = this.db.getRoutine(routineId);
    if (!routine) return null;
    await this.#executeRoutine(routine, "Manual");
    const refreshed = this.db.getRoutine(routine.id);
    if (refreshed) {
      this.emit({ type: "routine.updated", agentId: refreshed.agentId, routine: refreshed });
    }
    return refreshed;
  }

  private async tickRoutines(): Promise<void> {
    if (this.disposed || this.tickingRoutines) return;
    this.tickingRoutines = true;
    try {
      const now = new Date();
      void this.#pruneTempAttachments();
      if (!this.disposed) {
        await this.drainOutboundDeliveries(now).catch(() => {});
      }
      if (!this.disposed) {
        await this.tickScheduledWorkflows(now).catch(() => {});
      }
      if (!this.disposed) {
        this.expireStaleAgentWaits(now);
      }
      const due = this.db.listDueRoutines(now.toISOString());
      for (const routine of due) {
        if (this.disposed) break;
        if (this.activeRoutineIds.has(routine.id)) continue;
        this.activeRoutineIds.add(routine.id);
        void this.#executeRoutine(routine, "Scheduled")
          .catch(() => {})
          .finally(() => {
            this.activeRoutineIds.delete(routine.id);
            if (!this.disposed) {
              const refreshed = this.db.getRoutine(routine.id);
              if (refreshed) {
                this.emit({ type: "routine.updated", agentId: refreshed.agentId, routine: refreshed });
              }
            }
          });
      }
    } finally {
      this.tickingRoutines = false;
    }
  }

  async drainOutboundDeliveries(now: Date = new Date()): Promise<number> {
    if (this.disposed) return 0;
    const due = this.db.listDueOutboundDeliveries(now.toISOString(), 25);
    let deliveredCount = 0;
    for (const item of due) {
      if (this.disposed) break;
      try {
        await this.#executeSingleOutboundDelivery(item.targetType, item.targetId, item.payload);
        this.db.markOutboundDeliverySucceeded(item.id);
        deliveredCount += 1;
      } catch (err) {
        this.db.markOutboundDeliveryFailed(item.id, err instanceof Error ? err.message : String(err));
      }
    }
    return deliveredCount;
  }

  async deliverOrEnqueueOutbound(input: {
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
  }): Promise<{ deliveredImmediately: boolean; deliveryId?: string }> {
    try {
      await this.#executeSingleOutboundDelivery(input.targetType, input.targetId, input.payload);
      return { deliveredImmediately: true };
    } catch (err) {
      const queued = this.db.enqueueOutboundDelivery({
        targetType: input.targetType,
        targetId: input.targetId,
        payload: input.payload,
        maxAttempts: input.maxAttempts,
      });
      this.db.markOutboundDeliveryFailed(queued.id, err instanceof Error ? err.message : String(err));
      return { deliveredImmediately: false, deliveryId: queued.id };
    }
  }

  async #executeSingleOutboundDelivery(
    targetType: "channel" | "bridge" | "webhook",
    targetId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const content = String(payload.content ?? "");
    if (targetType === "channel" && targetId) {
      await this.sendChannelMessage(
        {
          channelId: targetId,
          senderType: "system",
          senderId: String(payload.senderId ?? "system:delivery"),
          senderName: String(payload.senderName ?? "SapBot Delivery"),
          content,
          attachmentPaths: [],
        },
        { nonInteractive: true },
      );
      return;
    }
    if (targetType === "bridge" && targetId) {
      const found = this.db.listMessagingBridgesWithTokens().find((b) => b.bridge.id === targetId);
      if (!found) {
        throw new Error(`Messaging bridge "${targetId}" not found`);
      }
      const overrideChatId =
        typeof payload.overrideChatId === "string" && payload.overrideChatId.trim()
          ? payload.overrideChatId.trim()
          : undefined;
      const attachmentPaths = Array.isArray(payload.attachmentPaths)
        ? payload.attachmentPaths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        : undefined;
      const res = await this.bridgeManager.sendOutbound(
        found.bridge,
        found.botToken,
        content,
        overrideChatId,
        attachmentPaths,
      );
      if (!res.ok) {
        throw new Error(res.error ?? "Bridge outbound delivery failed");
      }
      return;
    }
    if (targetType === "webhook" && targetId) {
      const webhookRes = await safePublicFetch(targetId, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
      await webhookRes.response.body?.cancel().catch(() => {});
      if (!webhookRes.response.ok) {
        throw new Error(`Webhook delivery failed with HTTP ${webhookRes.response.status}`);
      }
    }
  }

  async tickScheduledWorkflows(now: Date = new Date()): Promise<number> {
    if (this.disposed) return 0;
    const minuteKey = String(Math.floor(now.getTime() / 60_000));
    if (this.lastWorkflowCronMinuteKey.size > 256) {
      for (const [key, storedMinute] of this.lastWorkflowCronMinuteKey.entries()) {
        if (storedMinute !== minuteKey) {
          this.lastWorkflowCronMinuteKey.delete(key);
        }
      }
    }
    const timeZone = this.db.getServerSettings().timezone;
    const workflows = this.db.listWorkflows();
    let triggeredCount = 0;

    for (const wf of workflows) {
      const triggerNodes = wf.nodes.filter(
        (node) => node.kind === "trigger" && Boolean(node.scheduleCron?.trim()),
      );
      if (triggerNodes.length === 0) continue;

      const hasActiveRun = this.db.listWorkflowRuns(wf.id).some((run) => run.status === "running");
      if (hasActiveRun) continue;

      for (const node of triggerNodes) {
        const expr = node.scheduleCron?.trim() ?? "";
        if (!isValidCronExpression(expr) || !matchesCron(expr, now, timeZone)) continue;
        const dedupeKey = `${wf.id}:${node.id}`;
        if (this.lastWorkflowCronMinuteKey.get(dedupeKey) === minuteKey) continue;
        this.lastWorkflowCronMinuteKey.set(dedupeKey, minuteKey);
        triggeredCount += 1;
        void this.runWorkflow(
          wf.id,
          node.promptTemplate.trim() || `Scheduled cron run (${expr})`,
          "schedule",
        ).catch(() => {});
        break;
      }
    }

    return triggeredCount;
  }

  async #executeRoutine(routine: RoutineItem, triggerLabel: string): Promise<void> {
    const routineAgent = this.db.getAgent(routine.agentId);
    if (!routineAgent?.allowAutomation) {
      this.db.markRoutineExecuted(
        routine.id,
        routine.intervalMinutes,
        "error",
        routineAgent ? "Automation disabled on agent" : "Target agent not found",
      );
      return;
    }

    const wokenWaits = this.db.wakeMatchingWaits(routine.agentId, routine.id);
    for (const wait of wokenWaits) {
      this.emit({ type: "wait.upserted", wait });
    }
    const waitSection =
      wokenWaits.length > 0
        ? `\n\nOpen waits woken by this run:\n${wokenWaits.map((w) => `- ${w.requestText} (${w.note || "no note"})`).join("\n")}`
        : "";

    const routineNotepadEntries = [
      ...this.db.listSharedKv(`routine:${routine.id}`),
      ...this.db.listSharedKv(`routine_agent:${routine.agentId}`),
    ];
    const notepadSection =
      routineNotepadEntries.length > 0
        ? `\n\nPersistent Routine Notepad State (routineId="${routine.id}"):\n${routineNotepadEntries
            .slice(0, 15)
            .map((e) => `- ${e.key}: ${e.value.slice(0, 300)}`)
            .join("\n")}`
        : "";

    const links = this.db.listRoutineFlowLinks(routine.id);
    this.db.markRoutineExecuted(routine.id, routine.intervalMinutes, "running", `${triggerLabel} trigger`);

    try {
      if (links.length > 0) {
        const primaryOutput = await this.runQuickPrompt(
          routine.agentId,
          `[${triggerLabel} Routine: ${routine.name}]\n${routine.prompt}${notepadSection}${waitSection}`,
          [],
          { nonInteractive: true, triggerOrigin: "routine" },
        );
        this.db.markRoutineExecuted(
          routine.id,
          routine.intervalMinutes,
          "completed",
          primaryOutput.slice(0, 180) || "Completed",
        );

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
            const downstreamAgent = this.db.getAgent(link.toAgentId);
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
              const nextOut = await this.runQuickPrompt(link.toAgentId, downstreamPrompt, [], {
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
          this.db.markRoutineExecuted(
            routine.id,
            routine.intervalMinutes,
            "error",
            `Handoff error: ${handoffErrors.join("; ").slice(0, 160)}`,
          );
        }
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

          unsubscribe = this.subscribe((ev) => {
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
            },
            30 * 60 * 1000,
          );
          timer.unref?.();

          void this.sendMessage(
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
        this.db.markRoutineExecuted(
          routine.id,
          routine.intervalMinutes,
          outcome.ok ? "completed" : "error",
          outcome.summary,
        );
      }
    } catch (err) {
      this.db.markRoutineExecuted(
        routine.id,
        routine.intervalMinutes,
        "error",
        err instanceof Error ? err.message.slice(0, 180) : "Routine failed",
      );
    }
  }

  exportRoutinesIcsCalendar(agentId?: string): string {
    const agents = this.db.listAgents();
    const routines = agentId
      ? this.db.listRoutines(agentId)
      : agents.flatMap((a) => this.db.listRoutines(a.id));
    return generateRoutinesIcsCalendar(routines, agents);
  }

  listRoutineFlowLinks(routineId?: string): RoutineFlowLink[] {
    return this.db.listRoutineFlowLinks(routineId);
  }

  createRoutineFlowLink(input: CreateRoutineFlowLinkInput): RoutineFlowLink {
    return this.db.createRoutineFlowLink(input);
  }

  deleteRoutineFlowLink(id: string): boolean {
    return this.db.deleteRoutineFlowLink(id);
  }

  listAgentWaits(agentId?: string): AgentWait[] {
    return this.db.listAgentWaits(agentId);
  }

  createAgentWait(input: CreateAgentWaitInput): AgentWait {
    const wait = this.db.createAgentWait(input);
    this.emit({ type: "wait.upserted", wait });
    return wait;
  }

  closeAgentWait(id: string, status: "closed" | "cancelled" = "closed"): AgentWait | null {
    const updated = this.db.closeAgentWait(id, status);
    if (updated) {
      this.emit({ type: "wait.upserted", wait: updated });
    }
    return updated;
  }

  recoverOpenAgentWaits(): AgentWait[] {
    const openWaits = this.db.listOpenAgentWaits();
    for (const wait of openWaits) {
      this.emit({ type: "wait.upserted", wait });
    }
    return openWaits;
  }

  expireStaleAgentWaits(now: Date = new Date(), maxAgeMs = this.staleWaitMaxAgeMs): AgentWait[] {
    const expired = this.db.expireStaleOpenWaits(maxAgeMs, now);
    for (const wait of expired) {
      this.emit({ type: "wait.upserted", wait });
    }
    return expired;
  }

  // ---- MCP Servers & Tools ----

  listMcpServers(): McpServer[] {
    return this.db.listMcpServers();
  }

  async createMcpServer(input: CreateMcpServerInput): Promise<McpServer> {
    const created = this.db.createMcpServer(input);
    this.emit({ type: "mcp.updated", server: created });
    if (created.enabled) {
      return (await this.probeMcpServer(created.id)) ?? created;
    }
    return created;
  }

  async toggleMcpServer(id: string, enabled: boolean): Promise<McpServer | null> {
    const updated = this.db.toggleMcpServer(id, enabled);
    if (!updated) return null;
    this.emit({ type: "mcp.updated", server: updated });
    if (enabled) {
      return this.probeMcpServer(id);
    }
    return updated;
  }

  async probeMcpServer(id: string): Promise<McpServer | null> {
    const srv = this.db.getMcpServer(id);
    if (!srv) return null;
    const probe = await this.mcpManager.probeServer(srv);
    if (this.disposed) return null;
    const updated = this.db.updateMcpServerProbe(id, probe.status, probe.tools, probe.error);
    if (updated) {
      this.emit({ type: "mcp.updated", server: updated });
    }
    return updated;
  }

  deleteMcpServer(id: string): boolean {
    return this.db.deleteMcpServer(id);
  }

  async callMcpTool(input: CallMcpToolInput): Promise<{ content: string; isError: boolean }> {
    const srv = this.db.getMcpServer(input.serverId);
    if (!srv) throw new Error(`MCP server "${input.serverId}" not found`);
    return this.mcpManager.callTool(srv, input.toolName, input.argumentsJson);
  }

  // ---- Multi-Agent Shared Channels, Mailbox & Shared KV ----

  listChannels(): Channel[] {
    return this.db.listChannels();
  }

  createChannel(input: CreateChannelInput): Channel {
    const channel = this.db.createChannel(input);
    this.emit({ type: "channel.upserted", channel });
    return channel;
  }

  updateChannel(input: UpdateChannelInput): Channel {
    const channel = this.db.updateChannel(input);
    this.emit({ type: "channel.upserted", channel });
    return channel;
  }

  deleteChannel(channelId: string): boolean {
    const ok = this.db.deleteChannel(channelId);
    if (ok) {
      this.emit({ type: "channel.deleted", channelId });
    }
    return ok;
  }

  clearChannelMessages(channelId: string): boolean {
    const ok = this.db.clearChannelMessages(channelId);
    const ch = this.db.getChannel(channelId);
    if (ch) this.emit({ type: "channel.upserted", channel: ch });
    return ok;
  }

  compactChannel(channelId: string): Channel {
    const channel = this.db.compactChannel(channelId);
    this.emit({ type: "channel.upserted", channel });
    return channel;
  }

  listChannelMessages(channelId: string, limit = 200): ChannelMessage[] {
    return this.db.listChannelMessages(channelId, limit);
  }

  toggleChannelMessageReaction(messageId: string, emoji: string, actor = "user"): ChannelMessage | null {
    const updated = this.db.toggleChannelMessageReaction(messageId, emoji, actor);
    if (updated) {
      this.emit({ type: "channel.message", message: updated });
    }
    return updated;
  }

  async sendChannelMessage(
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean },
  ): Promise<ChannelMessage> {
    const channel = this.db.getChannel(input.channelId);
    if (!channel) throw new Error(`Channel "${input.channelId}" not found`);

    const allAgents = this.db.listAgents();
    const mentions = findMentionedAgentIds(input.content, allAgents);

    const attachments = await resolveAttachments(input.attachmentPaths ?? []);
    const created = this.db.createChannelMessage({
      channelId: channel.id,
      senderType: input.senderType ?? "user",
      senderId: input.senderId ?? "user",
      senderName: input.senderName ?? "You",
      content: input.content,
      replyToId: input.replyToId ?? null,
      mentions,
      attachments,
    });
    this.emit({ type: "channel.message", message: created });

    const senderType = input.senderType ?? "user";
    const isWebhookDispatch = senderType === "system" && Boolean(input.senderId?.startsWith("webhook:"));
    if (channel.status === "active" && (senderType === "user" || isWebhookDispatch)) {
      const targetIds = input.targetAgentId
        ? [input.targetAgentId]
        : mentions.length > 0
          ? mentions
          : channel.ownerAgentId
            ? [channel.ownerAgentId]
            : channel.memberAgentIds.slice(0, 1);

      void this.dispatchChannelAgentResponses(channel, targetIds, created.id, 0, undefined, {
        nonInteractive: options?.nonInteractive || isWebhookDispatch,
      });
    }

    return created;
  }

  private async dispatchChannelAgentResponses(
    channel: Channel,
    agentIds: string[],
    replyToId: string,
    hop: number,
    collected?: ChannelMessage[],
    options?: { nonInteractive?: boolean },
  ): Promise<void> {
    if (hop > 1 || this.disposed) return;
    const recent = this.db.listChannelMessages(channel.id, 30);
    const transcript = recent.map((m) => `[${m.senderName}]: ${m.content}`).join("\n");
    const allAgents = this.db.listAgents();
    const memberNames = allAgents
      .filter((a) => channel.memberAgentIds.includes(a.id))
      .map((a) => `@${a.name}`)
      .join(", ");

    for (const agentId of agentIds) {
      if (this.disposed) return;
      const agent = this.db.getAgent(agentId);
      if (!agent) continue;
      try {
        const prompt = [
          `You are participating in the shared multi-agent channel "#${channel.name}" (${channel.topic || "General collaboration"}).`,
          channel.instructions.trim() ? `Channel Instructions:\n${channel.instructions.trim()}` : "",
          channel.compactedSummary.trim()
            ? `Compacted Earlier Channel Context:\n${channel.compactedSummary.trim()}`
            : "",
          memberNames ? `Teammates in this channel (mention @Name to delegate): ${memberNames}` : "",
          `Recent channel conversation:\n${transcript}`,
          `Respond concisely as ${agent.name}.`,
        ]
          .filter(Boolean)
          .join("\n\n");

        const responseText = await this.runQuickPrompt(agent.id, prompt, [], {
          channelId: channel.id,
          nonInteractive: options?.nonInteractive,
        });
        if (this.disposed || !responseText) continue;

        const nextMentions = findMentionedAgentIds(responseText, allAgents, agent.id);

        const agentMsg = this.db.createChannelMessage({
          channelId: channel.id,
          senderType: "agent",
          senderId: agent.id,
          senderName: agent.name,
          content: responseText,
          replyToId,
          mentions: nextMentions,
        });
        this.emit({ type: "channel.message", message: agentMsg });
        collected?.push(agentMsg);

        if (nextMentions.length > 0 && hop === 0 && !this.disposed) {
          await this.dispatchChannelAgentResponses(
            channel,
            nextMentions,
            agentMsg.id,
            hop + 1,
            collected,
            options,
          );
        }
      } catch (err) {
        if (this.disposed) return;
        const errMsg = this.db.createChannelMessage({
          channelId: channel.id,
          senderType: "system",
          senderId: "system",
          senderName: "System",
          content: `${agent.name} error: ${err instanceof Error ? err.message : "Turn failed"}`,
          replyToId,
        });
        this.emit({ type: "channel.message", message: errMsg });
      }
    }
  }

  listAgentMail(toAgentId?: string): AgentMailItem[] {
    return this.db.listAgentMail(toAgentId);
  }

  async sendAgentMail(
    input: SendAgentMailInput,
    options?: { triggerOrigin?: MacNodeTriggerOrigin },
  ): Promise<AgentMailItem> {
    const mail = this.db.createAgentMail(input);
    this.emit({ type: "mailbox.updated", mail });
    if (input.autoTriggerTurn) {
      await this.sendMessage(
        {
          agentId: input.toAgentId,
          prompt: `[Agent Mail from ${input.fromName} — Subject: ${input.subject}]\n${input.body}`,
          attachmentPaths: input.attachmentPaths ?? [],
        },
        { nonInteractive: true, triggerOrigin: options?.triggerOrigin ?? "bridge" },
      );
    }
    return mail;
  }

  listSharedKv(namespace?: string): SharedKvItem[] {
    return this.db.listSharedKv(namespace);
  }

  setSharedKv(input: SetSharedKvInput): SharedKvItem {
    return this.db.setSharedKv(input);
  }

  deleteSharedKv(namespace: string, key: string): boolean {
    return this.db.deleteSharedKv(namespace, key);
  }

  // ---- Webhooks & Multi-Step Workflows ----

  listWebhooks(): WebhookRoute[] {
    return this.db.listWebhooks();
  }

  createWebhook(input: CreateWebhookInput): WebhookRoute {
    return this.db.createWebhook(input);
  }

  deleteWebhook(id: string): boolean {
    return this.db.deleteWebhook(id);
  }

  async sendChannelMessageAndCollectReplies(
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean },
  ): Promise<ChannelMessage[]> {
    const channel = this.db.getChannel(input.channelId);
    if (!channel) throw new Error(`Channel "${input.channelId}" not found`);

    const allAgents = this.db.listAgents();
    const mentions = findMentionedAgentIds(input.content, allAgents);

    const attachments = await resolveAttachments(input.attachmentPaths ?? []);
    const created = this.db.createChannelMessage({
      channelId: channel.id,
      senderType: input.senderType ?? "user",
      senderId: input.senderId ?? "user",
      senderName: input.senderName ?? "You",
      content: input.content,
      replyToId: input.replyToId ?? null,
      mentions,
      attachments,
    });
    this.emit({ type: "channel.message", message: created });

    if (channel.status !== "active" || (input.senderType ?? "user") !== "user") {
      return [];
    }
    const targetIds = input.targetAgentId
      ? [input.targetAgentId]
      : mentions.length > 0
        ? mentions
        : channel.ownerAgentId
          ? [channel.ownerAgentId]
          : channel.memberAgentIds.slice(0, 1);

    const collectedReplies: ChannelMessage[] = [];
    await this.dispatchChannelAgentResponses(channel, targetIds, created.id, 0, collectedReplies, options);
    return collectedReplies;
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
    const hook = this.db.getWebhookBySlug(slug);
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

    this.db.recordWebhookTrigger(hook.id);
    const rendered = hook.promptTemplate.replaceAll("{{payload}}", payloadText);

    if (hook.targetType === "agent") {
      await this.sendMessage(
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
      await this.sendChannelMessage(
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
      void this.runWorkflow(hook.targetId, workflowInput, "webhook").catch(() => {});
      return { ok: true, message: "Started workflow run" };
    }

    return { ok: false, message: "Unknown webhook target type" };
  }

  listWorkflows(): Workflow[] {
    return this.db.listWorkflows();
  }

  createWorkflow(input: CreateWorkflowInput): Workflow {
    return this.db.createWorkflow(input);
  }

  updateWorkflow(input: UpdateWorkflowInput): Workflow | null {
    return this.db.updateWorkflow(input);
  }

  deleteWorkflow(id: string): boolean {
    const prefix = `${id}:`;
    for (const key of this.lastWorkflowCronMinuteKey.keys()) {
      if (key.startsWith(prefix)) {
        this.lastWorkflowCronMinuteKey.delete(key);
      }
    }
    return this.db.deleteWorkflow(id);
  }

  listWorkflowRuns(workflowId?: string): WorkflowRun[] {
    return this.db.listWorkflowRuns(workflowId);
  }

  async runWorkflow(
    workflowId: string,
    initialInput: string,
    triggeredBy: "manual" | "schedule" | "webhook" = "manual",
  ): Promise<WorkflowRun> {
    const wf = this.db.getWorkflow(workflowId);
    if (!wf) throw new Error(`Workflow "${workflowId}" not found`);

    const fallbackAgentId =
      wf.steps[0]?.agentId ??
      wf.nodes.find((n) => n.agentId)?.agentId ??
      this.db.listAgents()[0]?.id ??
      "default";

    const involvedAgentIds = new Set<string>([fallbackAgentId]);
    for (const n of wf.nodes) {
      if (n.agentId) involvedAgentIds.add(n.agentId);
    }
    for (const s of wf.steps) {
      if (s.agentId) involvedAgentIds.add(s.agentId);
    }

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

    const run = this.db.createWorkflowRun(wf.id, initialInput, initialStepResults, triggeredBy);
    this.emit({ type: "workflow.run.updated", run });

    const workflowController = new AbortController();
    this.activeWorkflowRuns.set(run.id, { controller: workflowController, agentIds: involvedAgentIds });

    void (async () => {
      let latestStepResults = initialStepResults.map((step) => ({ ...step }));
      try {
        const outcome = await executeWorkflowGraph(wf, initialInput, fallbackAgentId, {
          signal: workflowController.signal,
          runAgentPrompt: ({ agentId, prompt, overrideProviderId, overrideModel, signal }) =>
            this.runQuickPrompt(agentId, prompt, [], {
              overrideProviderId,
              overrideModel,
              signal: signal ?? workflowController.signal,
              nonInteractive: true,
              triggerOrigin: "workflow",
            }),
          requestApproval: async ({ workflowName, nodeTitle, previewText, agentId }) => {
            const targetAgent = this.db.getAgent(agentId) ?? this.db.listAgents()[0];
            if (!targetAgent) return false;
            const res = await this.interactions.acknowledgeRequest({
              agentId: targetAgent.id,
              threadId: targetAgent.activeThreadId ?? `wf-${run.id}`,
              messageId: `wf-msg-${randomUUID()}`,
              title: `Workflow Approval: ${workflowName} (${nodeTitle})`,
              summary: previewText.slice(0, 1000),
              confirmLabel: "Approve & Continue",
              cancelLabel: "Reject Workflow",
              signal: workflowController.signal,
            });
            return res.confirmed;
          },
          deliverOutput: async ({ targetType, targetId, content }) => {
            if (!targetId || targetType === "none") return;
            await this.deliverOrEnqueueOutbound({
              targetType,
              targetId,
              payload: {
                workflowId: wf.id,
                workflowName: wf.name,
                senderId: `workflow:${wf.id}`,
                senderName: `Workflow (${wf.name})`,
                content,
              },
            });
          },
          onProgress: (results) => {
            if (this.disposed) return;
            latestStepResults = results.map((step) => ({ ...step }));
            const mid = this.db.updateWorkflowRun(run.id, "running", latestStepResults);
            if (mid) this.emit({ type: "workflow.run.updated", run: mid });
          },
        });

        if (this.disposed) return;
        const finalRun = this.db.updateWorkflowRun(
          run.id,
          outcome.status,
          outcome.results,
          new Date().toISOString(),
        );
        if (finalRun) this.emit({ type: "workflow.run.updated", run: finalRun });
      } catch (err) {
        if (this.disposed) return;
        const errMsg = err instanceof Error ? err.message : "Workflow execution failed unexpectedly";
        const now = new Date().toISOString();
        const recoveredSteps = latestStepResults.map((step) =>
          step.status === "running"
            ? { ...step, status: "failed" as const, output: step.output || errMsg, completedAt: now }
            : step,
        );
        const failedRun = this.db.updateWorkflowRun(run.id, "failed", recoveredSteps, now);
        if (failedRun) this.emit({ type: "workflow.run.updated", run: failedRun });
      } finally {
        this.activeWorkflowRuns.delete(run.id);
      }
    })();

    return run;
  }

  // ---- Messaging Bridges (Telegram / Discord / Slack / WhatsApp) ----

  async handleIncomingBridgeMessage(incoming: {
    bridge: MessagingBridge;
    senderName: string;
    chatId: string;
    text: string;
  }): Promise<string | null> {
    // 1. Bot-to-bot / rapid-flood hop guard: max 12 messages per 60 seconds per (bridgeId, chatId)
    const chatKey = `${incoming.bridge.id}:${incoming.chatId}`;
    const nowMs = Date.now();
    if (this.bridgeChatTurnTimestamps.size > 512) {
      for (const [key, timestamps] of this.bridgeChatTurnTimestamps.entries()) {
        const fresh = timestamps.filter((ts) => nowMs - ts < 60_000);
        if (fresh.length === 0) {
          this.bridgeChatTurnTimestamps.delete(key);
        } else {
          this.bridgeChatTurnTimestamps.set(key, fresh);
        }
      }
    }
    const recentTs = (this.bridgeChatTurnTimestamps.get(chatKey) ?? []).filter((ts) => nowMs - ts < 60_000);
    if (recentTs.length >= 12) {
      return "Rate limit guard triggered: too many rapid messages in this bridge conversation (max 12/minute).";
    }
    recentTs.push(nowMs);
    this.bridgeChatTurnTimestamps.set(chatKey, recentTs);

    // 2. Optional workflow mention/slash trigger from bridge chats: "/workflow <name> ..." or "@workflow <name>"
    const wfTrigger = incoming.text.match(
      /^(?:\/workflow|@workflow)\s+["']?([^\s"']+)["']?(?:\s+([\s\S]*))?$/i,
    );
    if (wfTrigger?.[1]) {
      const targetKey = wfTrigger[1].toLowerCase();
      const matchedWf = this.db
        .listWorkflows()
        .find(
          (wf) =>
            wf.id === wfTrigger[1] ||
            wf.name.toLowerCase() === targetKey ||
            wf.name.toLowerCase().replace(/\s+/g, "-") === targetKey,
        );
      if (matchedWf) {
        const run = await this.runWorkflow(matchedWf.id, wfTrigger[2]?.trim() || incoming.text);
        return `Triggered workflow "${matchedWf.name}" (run ${run.id.slice(0, 8)}).`;
      }
    }

    if (incoming.bridge.targetType === "channel") {
      const replies = await this.sendChannelMessageAndCollectReplies(
        {
          channelId: incoming.bridge.targetId,
          senderType: "user",
          senderId: `${incoming.bridge.platform}:${incoming.chatId}`,
          senderName: `${incoming.senderName} (${incoming.bridge.platform})`,
          content: incoming.text,
          attachmentPaths: [],
        },
        { nonInteractive: true },
      );
      if (replies.length > 0) {
        return replies.map((m) => `[${m.senderName}] ${m.content}`).join("\n\n");
      }
      return null;
    }

    // 3. Persistent per-(bridgeId, chatId) thread mapping for direct Agent targets
    const agent = this.db.getAgent(incoming.bridge.targetId);
    if (!agent) {
      throw new Error(
        `Target agent "${incoming.bridge.targetId}" not found for bridge "${incoming.bridge.name}"`,
      );
    }

    const thread = this.db.getOrCreateBridgeChatThread({
      bridgeId: incoming.bridge.id,
      chatId: incoming.chatId,
      agentId: agent.id,
      title: `${incoming.bridge.platform.toUpperCase()}: ${incoming.senderName} (${incoming.chatId})`,
    });

    const formattedUserPrompt = `[From ${incoming.senderName} via ${incoming.bridge.platform}]: ${incoming.text}`;
    const priorMessages = this.db.listMessages(thread.id);
    const history: TurnHistoryEntry[] = priorMessages
      .filter((m) => (m.role === "user" || m.role === "assistant" || m.role === "system") && m.content.trim())
      .slice(-24)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    const userMsg = this.db.createMessage({
      threadId: thread.id,
      agentId: agent.id,
      role: "user",
      content: formattedUserPrompt,
      status: "completed",
    });
    this.emit({ type: "message.created", message: userMsg });

    const reply = await this.runQuickPrompt(agent.id, formattedUserPrompt, history, {
      nonInteractive: true,
    });

    if (reply.trim()) {
      const assistantMsg = this.db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: "assistant",
        content: reply,
        status: "completed",
      });
      this.emit({ type: "message.created", message: assistantMsg });
      this.emit({ type: "message.completed", message: assistantMsg });
    }

    const updatedThread = this.db.getThread(thread.id);
    if (updatedThread) {
      this.emit({ type: "thread.upserted", thread: updatedThread });
    }

    return reply;
  }

  private getHydratedMessagingBridge(id: string): MessagingBridge | null {
    const bridge = this.db.getMessagingBridge(id);
    if (!bridge) return null;
    return {
      ...bridge,
      qrDataUrl: this.bridgeManager.getQrDataUrl(bridge.id),
    };
  }

  listMessagingBridges(): MessagingBridge[] {
    return this.db.listMessagingBridges().map((b) => ({
      ...b,
      qrDataUrl: this.bridgeManager.getQrDataUrl(b.id),
    }));
  }

  createMessagingBridge(input: CreateMessagingBridgeInput): MessagingBridge {
    const created = this.db.createMessagingBridge(input);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "bridge",
      action: "Create Messaging Bridge",
      detail: `Created ${created.platform} bridge "${created.name}" → ${created.targetType}:${created.targetId}`,
    });
    void this.bridgeManager.syncLiveConnections();
    this.emit({ type: "bridge.upserted", bridge: created });
    return created;
  }

  toggleMessagingBridge(id: string, enabled: boolean): MessagingBridge | null {
    const updated = this.db.toggleMessagingBridge(id, enabled);
    void this.bridgeManager.syncLiveConnections();
    const hydrated = this.getHydratedMessagingBridge(id) ?? updated;
    if (hydrated) this.emit({ type: "bridge.upserted", bridge: hydrated });
    return hydrated;
  }

  deleteMessagingBridge(id: string): boolean {
    const prefix = `${id}:`;
    for (const key of this.bridgeChatTurnTimestamps.keys()) {
      if (key.startsWith(prefix)) {
        this.bridgeChatTurnTimestamps.delete(key);
      }
    }
    void this.bridgeManager.disconnectWhatsAppBridge(id).catch(() => {});
    return this.db.deleteMessagingBridge(id);
  }

  async connectWhatsAppBridge(id: string): Promise<{ qrDataUrl: string | null; status: string }> {
    return this.bridgeManager.connectWhatsAppBridge(id);
  }

  async disconnectWhatsAppBridge(id: string): Promise<void> {
    await this.bridgeManager.disconnectWhatsAppBridge(id);
  }

  async testMessagingBridge(id: string, text?: string): Promise<{ ok: boolean; error: string | null }> {
    const found = this.db.listMessagingBridgesWithTokens().find((b) => b.bridge.id === id);
    if (!found) return { ok: false, error: "Bridge not found" };
    return this.bridgeManager.sendOutbound(
      found.bridge,
      found.botToken,
      text?.trim() || `SapBot message from ${os.hostname()} (${new Date().toLocaleTimeString()})`,
    );
  }

  // ---- Enterprise Connectors (GitHub, 1Password, Bitwarden) ----

  getGitHubConnectorStatus(): Promise<GitHubConnectorStatus> {
    return this.connectors.getGitHubStatus();
  }

  connectGitHubConnector(token: string): Promise<GitHubConnectorStatus> {
    return this.connectors.connectGitHub(token);
  }

  disconnectGitHubConnector(): Promise<GitHubConnectorStatus> {
    return this.connectors.disconnectGitHub();
  }

  listGitHubRepos(): Promise<GitHubRepoSummary[]> {
    return this.connectors.listGitHubRepos();
  }

  listGitHubIssues(repoFullName: string): Promise<GitHubIssueOrPr[]> {
    return this.connectors.listGitHubIssues(repoFullName);
  }

  getOnePasswordStatus(): Promise<OnePasswordConnectorStatus> {
    return this.connectors.getOnePasswordStatus();
  }

  connectOnePassword(token: string): Promise<OnePasswordConnectorStatus> {
    return this.connectors.connectOnePassword(token);
  }

  disconnectOnePassword(): Promise<OnePasswordConnectorStatus> {
    return this.connectors.disconnectOnePassword();
  }

  listOnePasswordLogins(): Promise<ConnectorVaultEntry[]> {
    return this.connectors.listOnePasswordLogins();
  }

  getBitwardenStatus(): Promise<BitwardenConnectorStatus> {
    return this.connectors.getBitwardenStatus();
  }

  connectBitwarden(input: {
    serverUrl?: string;
    email?: string;
    sessionKey: string;
  }): Promise<BitwardenConnectorStatus> {
    return this.connectors.connectBitwarden(input);
  }

  disconnectBitwarden(): Promise<BitwardenConnectorStatus> {
    return this.connectors.disconnectBitwarden();
  }

  listBitwardenLogins(): Promise<ConnectorVaultEntry[]> {
    return this.connectors.listBitwardenLogins();
  }

  listCombinedVaultLogins(): Promise<ConnectorVaultEntry[]> {
    return this.connectors.listCombinedVaultLogins();
  }

  resolveAnyVaultCredential(id: string): Promise<{ username: string; password: string } | null> {
    return this.connectors.resolveAnyVaultCredential(id);
  }

  resolveAnyVaultCredentialWithMeta(
    id: string,
    agentId?: string,
  ): Promise<{ username: string; password: string; domain?: string } | null> {
    return this.connectors.resolveAnyVaultCredentialWithMeta(id, agentId);
  }

  getProtonPassStatus(): Promise<ProtonPassConnectorStatus> {
    return this.connectors.getProtonPassStatus();
  }

  listProtonPassLogins(): Promise<ConnectorVaultEntry[]> {
    return this.connectors.listProtonPassLogins();
  }

  async queryAppleApp(input: {
    app: "Mail" | "Calendar" | "Contacts" | "Reminders" | "Notes" | "Safari";
    action?: "list" | "search" | "summary";
    query?: string;
    limit?: number;
  }): Promise<AppleAppQueryResult> {
    if (this.mode === "vps") {
      if (!this.macNodeHub.isConnected()) {
        return {
          ok: false,
          app: input.app,
          output: "",
          error: "Apple Apps requires Local Mac or a connected Mac Node.",
        };
      }
      try {
        return await this.macNodeHub.queryAppleApp(input, { origin: "owner" });
      } catch (err) {
        return {
          ok: false,
          app: input.app,
          output: "",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
    return this.connectors.queryAppleApp(input);
  }

  getComposioStatus(): ComposioConnectorStatus {
    return this.connectors.getComposioStatus();
  }

  connectComposio(apiKey: string): Promise<ComposioConnectorStatus> {
    return this.connectors.connectComposio(apiKey);
  }

  disconnectComposio(): ComposioConnectorStatus {
    return this.connectors.disconnectComposio();
  }

  executeComposioAction(
    actionName: string,
    input: Record<string, unknown>,
  ): Promise<{ ok: boolean; data: unknown; error: string | null }> {
    return this.connectors.executeComposioAction(actionName, input);
  }

  // ---- Browser Proxies ----

  listBrowserProxies(): BrowserProxy[] {
    return this.db.listBrowserProxies();
  }

  createBrowserProxy(input: CreateBrowserProxyInput): BrowserProxy {
    return this.db.createBrowserProxy(input);
  }

  toggleBrowserProxy(id: string, enabled: boolean): BrowserProxy | null {
    return this.db.toggleBrowserProxy(id, enabled);
  }

  deleteBrowserProxy(id: string): boolean {
    return this.db.deleteBrowserProxy(id);
  }

  getBrowserProxySecret(id: string): (BrowserProxy & { password: string | null }) | null {
    return this.db.getBrowserProxySecret(id);
  }

  listVaultItems(): VaultItem[] {
    return this.db.listVaultItems();
  }

  createVaultItem(input: CreateVaultItemInput): VaultItem {
    const created = this.db.createVaultItem(input);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "vault",
      action: "Store Secret",
      detail: `Saved encrypted vault credential "${created.label}" (${created.domain || "general"})`,
    });
    return created;
  }

  updateVaultItem(input: UpdateVaultItemInput): VaultItem | null {
    const updated = this.db.updateVaultItem(input);
    if (updated) {
      this.db.appendAuditLog({
        actor: "Owner",
        category: "vault",
        action: "Update Secret",
        detail: `Updated encrypted vault credential "${updated.label}" (${updated.domain || "general"})`,
      });
    }
    return updated;
  }

  generateVaultTotp(id: string): VaultTotpCode | null {
    return this.db.generateVaultTotp(id);
  }

  deleteVaultItem(id: string): boolean {
    return this.db.deleteVaultItem(id);
  }

  getVaultSecret(id: string): { item: VaultItem; secret: string } | null {
    return this.db.getVaultSecret(id);
  }

  getComputerUseStatus(): { enabled: boolean; platform: string } {
    return {
      enabled: this.computerUse.isEnabled(),
      platform: process.platform,
    };
  }

  setComputerUseEnabled(enabled: boolean): { enabled: boolean; platform: string } {
    this.computerUse.setEnabled(enabled);
    this.db.setSetting("computer_use_enabled", enabled ? "1" : "0");
    return this.getComputerUseStatus();
  }

  async executeComputerUseAction(input: ComputerUseActionInput): Promise<ComputerUseResult> {
    this.db.appendAuditLog({
      actor: "Desktop / Agent",
      category: "tool",
      action: `Computer Use: ${input.action}`,
      detail: input.appName || input.text || `(${input.x ?? 0}, ${input.y ?? 0})`,
    });
    return this.computerUse.execute(input, this.workspaceManager.sharedRoot);
  }

  speakText(text: string): Promise<VoiceSpeakResult> {
    return this.voiceService.speak(text, this.getPersonalSettings());
  }

  synthesizeSpeechAudio(text: string): Promise<VoiceSynthesizeResult> {
    return this.voiceService.synthesizeAudio(text, this.getPersonalSettings());
  }

  stopSpeaking(): { ok: boolean } {
    return this.voiceService.stopSpeaking();
  }

  transcribeAudio(input: VoiceTranscribeInput): Promise<VoiceTranscribeResult> {
    return this.voiceService.transcribe(input, this.getPersonalSettings());
  }

  getVoiceStatus(): Promise<Omit<VoiceStatus, "micPermission" | "standbyActive" | "standbyError">> {
    return this.voiceService.getStatus();
  }

  onVoiceSpeakingChange(listener: (speaking: boolean) => void): () => void {
    return this.voiceService.onSpeakingChange(listener);
  }

  listHostedSites(): HostedSite[] {
    return this.db.listHostedSites().map((site) => ({
      ...site,
      status: this.hostedSites.isRunning(site.id) ? "running" : "stopped",
    }));
  }

  async createHostedSite(input: CreateHostedSiteInput): Promise<HostedSite> {
    const created = this.db.createHostedSite(input);
    if (input.autoStart !== false) {
      try {
        await this.hostedSites.startSite(created);
        this.db.updateHostedSiteStatus(created.id, "running");
        this.emit({ type: "hostedSite.updated", siteId: created.id, status: "running" });
        return { ...created, status: "running" };
      } catch (err) {
        this.db.updateHostedSiteStatus(created.id, "stopped");
        throw err;
      }
    }
    return { ...created, status: "stopped" };
  }

  async startHostedSite(id: string): Promise<HostedSite | null> {
    const site = this.db.getHostedSite(id);
    if (!site) return null;
    await this.hostedSites.startSite(site);
    const updated = this.db.updateHostedSiteStatus(id, "running") ?? { ...site, status: "running" };
    this.emit({ type: "hostedSite.updated", siteId: id, status: "running" });
    return updated;
  }

  async stopHostedSite(id: string): Promise<HostedSite | null> {
    const site = this.db.getHostedSite(id);
    if (!site) return null;
    await this.hostedSites.stopSite(id);
    const updated = this.db.updateHostedSiteStatus(id, "stopped") ?? { ...site, status: "stopped" };
    this.emit({ type: "hostedSite.updated", siteId: id, status: "stopped" });
    return updated;
  }

  async deleteHostedSite(id: string): Promise<boolean> {
    await this.hostedSites.stopSite(id);
    const deleted = this.db.deleteHostedSite(id);
    if (deleted) {
      this.emit({ type: "hostedSite.updated", siteId: id, status: "stopped" });
    }
    return deleted;
  }

  async replaceHostedSite(id: string, directoryPath: string): Promise<HostedSite | null> {
    const existing = this.db.getHostedSite(id);
    if (!existing) return null;
    const wasRunning = this.hostedSites.isRunning(id) || existing.status === "running";
    await this.hostedSites.stopSite(id);
    const updated = this.db.updateHostedSiteDirectory(id, directoryPath);
    if (!updated) return null;
    if (wasRunning) {
      await this.hostedSites.startSite(updated);
      this.db.updateHostedSiteStatus(id, "running");
      this.emit({ type: "hostedSite.updated", siteId: id, status: "running" });
      return { ...updated, status: "running" };
    }
    this.emit({ type: "hostedSite.updated", siteId: id, status: updated.status });
    return updated;
  }

  checkForUpdates(currentVersion: string): Promise<UpdateCheckResult> {
    const personal = this.getPersonalSettings();
    return checkGitHubReleasesUpdate({
      currentVersion,
      track: personal.updateTrack,
    });
  }

  installMarketplaceSkill(input: InstallMarketplaceSkillInput): SkillSummary {
    const agent = input.agentId ? this.db.getAgent(input.agentId) : null;
    return installSkillMarkdown(this.workspaceManager, agent?.workspacePath ?? null, input);
  }

  installSkillFromUrl(url: string, agentId?: string): Promise<SkillSummary> {
    const agent = agentId ? this.db.getAgent(agentId) : null;
    return installSkillFromUrl(this.workspaceManager, agent?.workspacePath ?? null, url);
  }

  exportInstanceBundle(appVersion = "0.1.0"): InstanceBundle {
    return buildInstanceBundle(this.db, this.workspaceManager, appVersion);
  }

  importInstanceBundle(rawBundle: unknown): BundleImportResult {
    return restoreInstanceBundle(this.db, this.workspaceManager, rawBundle);
  }

  exportInstanceZip(appVersion = "0.1.0"): Buffer {
    return exportInstanceZipBuffer(this.db, this.workspaceManager, appVersion);
  }

  importInstanceZip(zipBuffer: Buffer): BundleImportResult {
    return importInstanceZipBuffer(this.db, this.workspaceManager, zipBuffer);
  }

  exportFullPortableBackupZip(mode: "local" | "vps" = this.mode): Buffer {
    this.agentDataDb.checkpoint();
    const desc = this.getEnvironmentDescriptor();
    return exportFullPortableBackupZip({
      db: this.db,
      workspaceManager: this.workspaceManager,
      environmentId: desc.environmentId,
      name: desc.name,
      mode,
      version: this.version,
    });
  }

  restoreFullPortableBackupZip(zipBuffer: Buffer): PullBackupResult {
    for (const agent of this.listAgents()) {
      this.abortAgent(agent.id);
    }
    let applied: ReturnType<typeof applyFullPortableBackupZip>;
    try {
      this.db.close();
      this.agentDataDb.close();
      applied = applyFullPortableBackupZip({
        zipBuffer,
        targetDbPath: this.db.path,
        targetWorkspaceRoot: this.workspaceManager.baseRoot,
      });
    } finally {
      this.db.reload();
      this.agentDataDb.reload();
    }
    this.reconcilePortablePaths();
    const agents = this.listAgents();
    const threadsCount = agents.reduce((acc, a) => acc + this.listThreads(a.id).length, 0);
    const vaultItemsCount = this.listVaultItems().length;
    return {
      ok: true,
      restoredAt: new Date().toISOString(),
      environmentId: applied.manifest.environmentId,
      agentsCount: agents.length,
      threadsCount,
      vaultItemsCount,
      workspaceFilesCount: applied.workspaceFilesCount,
      previousBackupPath: applied.previousBackupPath,
    };
  }

  requestMacAutomation(targets: MacAutomationTarget[]): Promise<MacAutomationResult[]> {
    return requestMacAutomationAccess(targets);
  }

  listThemes(): ThemePalette[] {
    return this.themeManager.listThemes();
  }

  getActiveThemeId(): string {
    return this.db.getSetting("active_theme_id") ?? "horizon-matte-dark";
  }

  setActiveThemeId(themeId: string): string {
    this.db.setSetting("active_theme_id", themeId);
    return themeId;
  }

  exportDiagnostics(): Record<string, unknown> {
    return {
      exportedAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      workspaceRoot: this.workspaceManager.baseRoot,
      agentsCount: this.db.listAgents().length,
      channelsCount: this.db.listChannels().length,
      mcpServersCount: this.db.listMcpServers().length,
      workflowsCount: this.db.listWorkflows().length,
      webhooksCount: this.db.listWebhooks().length,
      bridgesCount: this.db.listMessagingBridges().length,
      vaultItemsCount: this.db.listVaultItems().length,
      computerUseEnabled: this.computerUse.isEnabled(),
      activeThemeId: this.getActiveThemeId(),
      agents: this.db.listAgents().map((a) => ({
        id: a.id,
        name: a.name,
        providerId: a.providerId,
        model: a.model,
        status: a.status,
      })),
    };
  }

  // ---- Multi-Account Pool, Interactive Prompts, Usage & Shared Agent SQLite Tables ----

  listProviderAccounts(providerId?: string): ProviderAccount[] {
    return this.db.listProviderAccounts(providerId);
  }

  createProviderAccount(input: CreateProviderAccountInput): ProviderAccount {
    const account = this.db.createProviderAccount(input);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "provider",
      action: "Add Account",
      detail: `Added account "${account.label}" for provider ${account.providerId}`,
    });
    return account;
  }

  activateProviderAccount(accountId: string): ProviderAccount | null {
    const activated = this.db.activateProviderAccount(accountId);
    if (activated) {
      clearModelSyncCache(activated.providerId);
    }
    return activated;
  }

  #buildFailoverCandidates(
    primaryProviderId: string,
    primaryModel: string,
    agentBackups: Array<{ providerId: string; model: string }> | undefined | null,
    serverBackups: Array<{ providerId: string; model: string }> | undefined | null,
    includeBackups: boolean,
  ): Array<{ providerId: string; model: string; isBackup: boolean }> {
    const seen = new Set<string>([`${primaryProviderId}::${primaryModel}`]);
    const candidates: Array<{ providerId: string; model: string; isBackup: boolean }> = [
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

  deleteProviderAccount(accountId: string): boolean {
    const account = this.db.listProviderAccounts().find((acc) => acc.id === accountId) ?? null;
    const deleted = this.db.deleteProviderAccount(accountId);
    if (deleted && account?.profileDir) {
      void this.#cleanupIsolatedProfileDir(account.profileDir);
    }
    return deleted;
  }

  async #cleanupIsolatedProfileDir(profileDir: string | null | undefined): Promise<void> {
    if (!profileDir?.trim()) return;
    const root = path.resolve(getSapBotProviderAccountsRoot());
    const target = path.resolve(profileDir);
    if (target === root || !target.startsWith(`${root}${path.sep}`)) {
      return;
    }
    const stillReferenced = this.db
      .listProviderAccounts()
      .some((acc) => acc.profileDir && path.resolve(acc.profileDir) === target);
    if (stillReferenced) return;
    await rm(target, { recursive: true, force: true }).catch(() => {});
  }

  listInteractions(agentId?: string): InteractionRequest[] {
    return this.interactions.listPending(agentId);
  }

  resolveInteraction(input: ResolveInteractionInput): InteractionRequest | null {
    return this.interactions.resolve(input);
  }

  getUsageSummary(days = 30): UsageSummary {
    return this.db.getUsageSummary(days);
  }

  async refreshUsageSummary(days = 30, force = false): Promise<UsageSummary> {
    const accounts = this.db.listProviderAccounts();
    await refreshAccountsUsageLimits(accounts, { force }).catch(() => {});
    return this.db.getUsageSummary(days);
  }

  async refreshProviderAccountsUsage(force = true): Promise<ProviderAccount[]> {
    const accounts = this.db.listProviderAccounts();
    await refreshAccountsUsageLimits(accounts, { force }).catch(() => {});
    return this.db.listProviderAccounts();
  }

  clearUsageEvents(): void {
    this.db.clearUsageEvents();
  }

  listAgentDataTables(): AgentDataTableSummary[] {
    return this.agentDataDb.listTables();
  }

  queryAgentData(sql: string, params: unknown[] = []): AgentDataQueryResult {
    return this.agentDataDb.queryData(sql, params);
  }

  deleteAgentDataTable(tableName: string): boolean {
    return this.agentDataDb.deleteTable(tableName, null);
  }

  // ---- Composer Prompt Templates (Phase 2) ----

  listPromptTemplates(): PromptTemplate[] {
    return this.db.listPromptTemplates();
  }

  createPromptTemplate(input: CreatePromptTemplateInput): PromptTemplate {
    return this.db.createPromptTemplate(input);
  }

  updatePromptTemplate(input: UpdatePromptTemplateInput): PromptTemplate | null {
    return this.db.updatePromptTemplate(input);
  }

  deletePromptTemplate(id: string): boolean {
    return this.db.deletePromptTemplate(id);
  }

  // ---- Phase 5: Remote Desktop, Mac Node Relay & Global Routines ----

  getMacNodeStatus(): MacNodeStatus {
    return this.macNodeHub.getStatus();
  }

  triggerMacNodeKillSwitch(reason = "Kill-switch triggered by owner"): MacNodeStatus {
    this.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Mac Node Kill-Switch",
      detail: reason,
    });
    return this.macNodeHub.triggerKillSwitch(reason);
  }

  listAllRoutines(): RoutineItem[] {
    return this.db.listAgents().flatMap((agent) => this.db.listRoutines(agent.id));
  }

  private resolveRemoteDesktopTarget(
    requested?: RemoteDesktopTarget,
    sessionId?: string,
  ): RemoteDesktopResolvedTarget {
    if (requested === "host") return "host";
    if (requested === "mac-node") return "mac-node";
    if (sessionId) {
      const pinned = this.remoteDesktopSessionTargets.get(sessionId);
      if (pinned) return pinned;
    }
    return this.macNodeHub.canRelayRemoteDesktop() ? "mac-node" : "host";
  }

  private resolveHostDesktopLabel(hostPlatform: string): string {
    const customName = this.db.getServerSettings().computerName?.trim();
    if (this.mode === "vps") {
      return customName ? `${customName}` : "VPS Desktop";
    }
    if (hostPlatform === "darwin") {
      return customName ? `${customName}` : "Mac Lokal";
    }
    return customName || "Host Desktop";
  }

  async getRemoteDesktopStatus(requestedTarget?: RemoteDesktopTarget): Promise<RemoteDesktopStatus> {
    const canRelayMac = this.macNodeHub.canRelayRemoteDesktop();
    const macHubStatus = this.macNodeHub.getStatus();

    const [hostStatus, macRdStatus] = await Promise.all([
      this.remoteDesktop.getStatus(),
      canRelayMac ? this.macNodeHub.getRemoteDesktopStatus().catch(() => null) : Promise.resolve(null),
    ]);

    const hostAvailable =
      hostStatus.enabled &&
      (hostStatus.platform !== "linux"
        ? hostStatus.displays.length > 0
        : Boolean(process.env.DISPLAY?.trim()) && hostStatus.displays.length > 0);

    const availableTargets: RemoteDesktopTargetDescriptor[] = [
      {
        id: "host",
        label: this.resolveHostDesktopLabel(hostStatus.platform),
        platform: hostStatus.platform,
        enabled: hostStatus.enabled,
        available: hostAvailable,
      },
    ];

    if (canRelayMac) {
      availableTargets.push({
        id: "mac-node",
        label: macHubStatus.hostName?.trim() || "Mac Node",
        platform: macHubStatus.platform ?? macRdStatus?.platform ?? "darwin",
        enabled: Boolean(macRdStatus?.enabled),
        available: Boolean(macRdStatus?.enabled),
      });
    }

    const resolvedTarget = this.resolveRemoteDesktopTarget(requestedTarget);
    if (resolvedTarget === "mac-node") {
      if (macRdStatus) {
        return {
          ...macRdStatus,
          activeTarget: "mac-node",
          availableTargets,
        };
      }
      if (requestedTarget === "mac-node") {
        return {
          enabled: false,
          requireApproval: hostStatus.requireApproval,
          platform: macHubStatus.platform ?? "darwin",
          displays: [],
          sessions: [],
          activeTarget: "mac-node",
          availableTargets,
        };
      }
    }

    return {
      ...hostStatus,
      activeTarget: "host",
      availableTargets,
    };
  }

  getRemoteDesktopSessionTarget(sessionId: string): RemoteDesktopTarget | undefined {
    return this.remoteDesktopSessionTargets.get(sessionId);
  }

  async createRemoteDesktopSession(input: {
    clientName?: string;
    displayId?: string;
    fps?: number;
    maxWidth?: number;
    target?: RemoteDesktopTarget;
  }): Promise<RemoteDesktopSession> {
    const resolvedTarget = this.resolveRemoteDesktopTarget(input.target);
    if (resolvedTarget === "mac-node") {
      if (!this.macNodeHub.canRelayRemoteDesktop()) {
        throw new Error("Mac Node remote desktop relay is not connected.");
      }
      const remoteSession = await this.macNodeHub.createRemoteDesktopSession({
        clientName: input.clientName,
        displayId: input.displayId,
        fps: input.fps,
        maxWidth: input.maxWidth,
      });
      const taggedSession: RemoteDesktopSession = {
        ...remoteSession,
        target: "mac-node",
      };
      this.remoteDesktopSessionTargets.set(taggedSession.id, "mac-node");
      // Mirror session locally so HostBridgeServer's /ws/remote-desktop requireAuthorizedSession passes
      this.remoteDesktop.registerMirroredSession(taggedSession);
      return taggedSession;
    }

    const session = await this.remoteDesktop.createSession({
      clientName: input.clientName,
      displayId: input.displayId,
      fps: input.fps,
      maxWidth: input.maxWidth,
    });
    const taggedSession: RemoteDesktopSession = {
      ...session,
      target: "host",
    };
    this.remoteDesktopSessionTargets.set(taggedSession.id, "host");
    this.remoteDesktop.registerMirroredSession(taggedSession);
    return taggedSession;
  }

  async selectRemoteDesktopDisplay(
    sessionId: string,
    displayId: string,
    requestedTarget?: RemoteDesktopTarget,
  ): Promise<RemoteDesktopSession | null> {
    const resolvedTarget = this.resolveRemoteDesktopTarget(requestedTarget, sessionId);
    if (resolvedTarget === "mac-node") {
      if (!this.macNodeHub.canRelayRemoteDesktop()) {
        throw new Error("Mac Node remote desktop relay is not connected.");
      }
      const updated = await this.macNodeHub.selectRemoteDesktopDisplay(sessionId, displayId);
      if (updated) {
        const tagged: RemoteDesktopSession = {
          ...updated,
          target: "mac-node",
        };
        this.remoteDesktopSessionTargets.set(tagged.id, "mac-node");
        this.remoteDesktop.registerMirroredSession(tagged);
        return tagged;
      }
      return updated;
    }
    return this.remoteDesktop.selectSessionDisplay(sessionId, displayId);
  }

  closeRemoteDesktopSession(sessionId: string): RemoteDesktopSession | null {
    const pinnedTarget = this.remoteDesktopSessionTargets.get(sessionId);
    this.remoteDesktopSessionTargets.delete(sessionId);
    if (pinnedTarget === "mac-node" || (!pinnedTarget && this.macNodeHub.canRelayRemoteDesktop())) {
      void this.macNodeHub.closeRemoteDesktopSession(sessionId).catch(() => {});
    }
    return this.remoteDesktop.closeSession(sessionId);
  }

  captureRemoteDesktopFrame(options?: {
    displayId?: string;
    maxWidth?: number;
    requireEnabled?: boolean;
    sessionId?: string;
    target?: RemoteDesktopTarget;
  }): Promise<RemoteDesktopFrame> {
    const resolvedTarget = this.resolveRemoteDesktopTarget(options?.target, options?.sessionId);
    if (resolvedTarget === "mac-node") {
      if (!this.macNodeHub.canRelayRemoteDesktop()) {
        throw new Error("Mac Node remote desktop relay is not connected.");
      }
      return this.macNodeHub.captureRemoteDesktopFrame({
        displayId: options?.displayId,
        maxWidth: options?.maxWidth,
        requireEnabled: options?.requireEnabled,
        sessionId: options?.sessionId,
      });
    }
    return this.remoteDesktop.captureFrame({
      displayId: options?.displayId,
      maxWidth: options?.maxWidth,
      requireEnabled: options?.requireEnabled,
      sessionId: options?.sessionId,
    });
  }

  dispatchRemoteDesktopInput(input: RemoteDesktopInput): Promise<RemoteDesktopInputResult> {
    const resolvedTarget = this.resolveRemoteDesktopTarget(input.target, input.sessionId);
    if (resolvedTarget === "mac-node") {
      if (!this.macNodeHub.canRelayRemoteDesktop()) {
        throw new Error("Mac Node remote desktop relay is not connected.");
      }
      const { target: _ignored, ...forwardInput } = input;
      return this.macNodeHub.dispatchRemoteDesktopInput(forwardInput as RemoteDesktopInput);
    }
    return this.remoteDesktop.dispatchInput(input);
  }

  async #upgradeThreadCompactionWithLlm(
    threadId: string,
    agentId: string,
    compactedMessages: readonly Message[],
    priorSummary = "",
    expectedSnapshotSummary = "",
  ): Promise<void> {
    if (this.disposed || compactedMessages.length === 0) return;
    const thread = this.db.getThread(threadId);
    const agent = this.db.getAgent(agentId);
    if (!thread || !agent) return;

    const serverSettings = this.db.getServerSettings();
    const picked = this.db.pickAvailableAccount(agent.providerId, agent.preferredAccountId);
    const cred = this.db.getProviderCredential(agent.providerId);
    const customProvider = serverSettings.customProviders.find((p) => p.id === agent.providerId);
    const hasConfiguredAuth = Boolean(
      picked.accountId || picked.apiKey || cred?.apiKey || customProvider?.baseUrl,
    );
    if (!hasConfiguredAuth) return;

    const transcriptLines = compactedMessages.slice(-20).map((m) => {
      const toolTag = m.toolCalls.length > 0 ? ` [tools: ${m.toolCalls.map((t) => t.name).join(", ")}]` : "";
      const body = m.content.replace(/\s+/g, " ").trim().slice(0, 360);
      return `[${m.role.toUpperCase()}]${toolTag}: ${body}`;
    });

    const summaryPrompt = [
      "[System Compaction Task — Do not call any tools. Respond only with a concise structured bullet summary.]",
      "Summarize the following earlier conversation turns into 4-8 concise bullet points preserving:",
      "1. Key user goals, constraints, and decisions",
      "2. Modified or referenced file paths and symbols",
      "3. Pending next steps or unresolved issues",
      priorSummary.trim()
        ? `\nPrior compacted history to retain/merge:\n${priorSummary.trim().slice(-2400)}`
        : "",
      "",
      transcriptLines.join("\n"),
    ]
      .filter(Boolean)
      .join("\n");

    const effectiveBaseUrl = picked.baseUrl ?? customProvider?.baseUrl ?? null;
    const lightModel = selectLightweightUtilityModel(
      agent.providerId,
      agent.model,
      customProvider ? effectiveBaseUrl || "custom" : effectiveBaseUrl,
    );

    let llmSummary = await this.runQuickPrompt(agent.id, summaryPrompt, [], {
      nonInteractive: true,
      minimalContext: true,
      disableTools: true,
      ...(lightModel ? { overrideModel: lightModel } : {}),
    }).catch(() => "");
    if ((!llmSummary || llmSummary.trim().length < 24) && lightModel && !this.disposed) {
      llmSummary = await this.runQuickPrompt(agent.id, summaryPrompt, [], {
        nonInteractive: true,
        minimalContext: true,
        disableTools: true,
      }).catch(() => "");
    }
    const cleanSummary = llmSummary.trim();
    if (!cleanSummary || cleanSummary.length < 24 || this.disposed) return;

    const latestThread = this.db.getThread(threadId);
    if (!latestThread) return;
    if (expectedSnapshotSummary && latestThread.compactedSummary !== expectedSnapshotSummary) {
      // Another newer compaction happened while the background LLM summary was running; avoid clobbering it.
      return;
    }

    const header = `Compacted ${compactedMessages.length} earlier messages (${new Date().toISOString().slice(0, 16)}):`;
    const mergedBody = priorSummary.trim()
      ? `${priorSummary.trim().slice(-2400)}\n\n${header}\n${cleanSummary.slice(0, 3000)}`
      : `${header}\n${cleanSummary.slice(0, 3600)}`;

    const updated = this.db.updateThreadCompactedSummary(threadId, mergedBody.slice(0, 6000));
    if (updated) {
      this.emit({ type: "thread.upserted", thread: updated });
    }
  }

  #runPostTurnMemoryAndSkillReview(params: {
    agent: Agent;
    prompt: string;
    assistantReply: string;
    toolCalls: readonly ToolCallRecord[];
    serverSettings: ServerSettings;
    preloadedSkills?: readonly PreloadedSkillEntry[];
    availableSkills?: readonly SkillSummary[];
    triggerOrigin?: MacNodeTriggerOrigin;
    nonInteractive?: boolean;
  }): void {
    const {
      agent,
      prompt,
      assistantReply,
      toolCalls,
      serverSettings,
      preloadedSkills = [],
      availableSkills = [],
      triggerOrigin = "owner",
      nonInteractive = false,
    } = params;
    // Security guardrail: Never let external bridges, webhooks, routines, or inter-agent turns
    // mutate `user-profile`, auto-memories, or `SKILL.md` system prompt instructions.
    if (triggerOrigin !== "owner" || nonInteractive) {
      return;
    }
    const trimmedPrompt = prompt.trim();

    let memoryCreated = false;

    // 1. Explicit "remember / ingat / save to memory / catat" directive
    const explicitMatch = trimmedPrompt.match(
      /^(?:remember|ingat|save to memory|catat|tolong ingat)[:\s]+(.+)/i,
    );
    if (explicitMatch?.[1]?.trim()) {
      this.db.createMemory({
        agentId: agent.id,
        content: explicitMatch[1].trim().slice(0, 1000),
        tags: ["auto-learned", "user-preference"],
      });
      memoryCreated = true;
    }

    // 1b. Structured User Modeling: maintain a single deduplicated `user-profile` memory per agent
    const existingProfile =
      this.db.listMemories(agent.id).find((m) => m.tags.some((t) => t.toLowerCase() === "user-profile"))
        ?.content ?? "";
    const updatedProfile = extractUserProfileUpdates(trimmedPrompt, existingProfile);
    if (updatedProfile) {
      this.db.upsertTaggedSingletonMemory(agent.id, "user-profile", updatedProfile, [
        "user-preference",
        "auto-learned",
      ]);
      memoryCreated = true;
    }

    // 2. Browsing memory capture when browsingMemoryEnabled is active and web/browser tools ran
    if (serverSettings.browsingMemoryEnabled) {
      for (const tc of toolCalls) {
        if (
          tc.status === "completed" &&
          (tc.name === "browser_action" ||
            tc.name === "browser_open" ||
            tc.name === "fetch_url" ||
            tc.name === "web_fetch" ||
            tc.name === "web_search")
        ) {
          const urlMatch = `${tc.input ?? ""} ${tc.output ?? ""}`.match(/https?:\/\/[^\s"'<>]+/i);
          if (urlMatch?.[0]) {
            const firstLine = (tc.output ?? "").replace(/\s+/g, " ").trim().slice(0, 220);
            this.db.createMemory({
              agentId: agent.id,
              content: `Visited ${urlMatch[0]}${firstLine ? ` — ${firstLine}` : ""}`,
              tags: ["browsing", "auto-learned"],
            });
            memoryCreated = true;
            break;
          }
        }
      }
    }

    // 3. Frequency-gated general memory review pass ("every-turn" | "daily" | "weekly" | "manual")
    const freq = serverSettings.memoryReviewFrequency ?? "daily";
    if (freq !== "manual") {
      const lastReviewKey = `memory_review_last_at:${agent.id}`;
      const lastReviewIso = this.db.getSetting(lastReviewKey);
      const lastReviewMs = lastReviewIso ? Date.parse(lastReviewIso) : 0;
      const nowMs = Date.now();
      const minIntervalMs =
        freq === "every-turn" ? 0 : freq === "daily" ? 24 * 3_600_000 : 7 * 24 * 3_600_000;

      if (minIntervalMs === 0 || !Number.isFinite(lastReviewMs) || nowMs - lastReviewMs >= minIntervalMs) {
        this.db.setSetting(lastReviewKey, new Date(nowMs).toISOString());
        if (!updatedProfile) {
          const preferenceRegex =
            /(?:i prefer|always use|never use|saya lebih suka|selalu gunakan|jangan pernah gunakan|konvensi kita|our convention is)\s+([^.\n]{8,220})/i;
          const prefMatch = trimmedPrompt.match(preferenceRegex);
          if (prefMatch?.[0]) {
            this.db.createMemory({
              agentId: agent.id,
              content: prefMatch[0].trim().slice(0, 500),
              tags: ["auto-review", "user-preference"],
            });
            memoryCreated = true;
          }
        }
      }
    }

    if (memoryCreated) {
      this.emit({ type: "memory.updated", agentId: agent.id });
    }

    if (!serverSettings.skillLearningFromMemory) {
      return;
    }

    // 4. Closed-loop skill refinement: if existing skill(s) were used and the turn recovered from a tool error
    //    or completed a multi-step workflow, refine that skill's SKILL.md asynchronously.
    const usedSkills = detectUsedSkills(preloadedSkills, toolCalls, availableSkills);
    const failedTools = toolCalls.filter((tc) => tc.status === "error");
    const completedTools = Array.from(
      new Set(toolCalls.filter((tc) => tc.status === "completed").map((tc) => tc.name)),
    );
    const hasRecoveredError = failedTools.length > 0 && assistantReply.trim().length > 40;
    const hasMultiStepWorkflow = toolCalls.length >= 4 && assistantReply.trim().length > 120;

    if (usedSkills.length > 0 && (hasRecoveredError || hasMultiStepWorkflow)) {
      const targetSkill = usedSkills.find(
        (skill) => skill.scope === "agent" || agent.permissionMode === "full-access",
      );
      if (targetSkill) {
        const nowMs = Date.now();
        const lastRefinedAt = this.recentSkillRefinements.get(targetSkill.path) ?? 0;
        if (nowMs - lastRefinedAt >= 10 * 60_000) {
          this.recentSkillRefinements.set(targetSkill.path, nowMs);
          void this.#refineUsedSkillFromTurn({
            agent,
            skill: targetSkill,
            prompt: trimmedPrompt,
            assistantReply,
            toolCalls,
          }).catch(() => {
            // Non-blocking background refinement; ignore errors
          });
        }
      }
    }

    // 5. Automatic new Skill synthesis when a multi-step tool workflow succeeds without an existing matched skill
    if (
      usedSkills.length === 0 &&
      toolCalls.length >= 4 &&
      assistantReply.trim().length > 120 &&
      completedTools.length >= 2
    ) {
      const titleWords =
        trimmedPrompt
          .toLowerCase()
          .match(/[\p{L}\p{N}]+/gu)
          ?.filter((w) => w.length >= 3)
          .slice(0, 4) ?? [];
      if (titleWords.length >= 2) {
        const slug = `learned-${titleWords.join("-")}`.slice(0, 42);
        const existingSkills = this.workspaceManager.listSkills(agent.workspacePath);
        const alreadyExists = existingSkills.some(
          (s) => s.name.toLowerCase() === slug || s.path.toLowerCase().includes(`/${slug}/`),
        );
        if (!alreadyExists) {
          const safeDescPrompt = trimmedPrompt
            .slice(0, 90)
            .replace(/[`#<>]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          const safeReplySummary = assistantReply
            .replace(/```+/g, "'")
            .replace(/^#+\s*/gm, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 600);
          try {
            installSkillMarkdown(this.workspaceManager, agent.workspacePath, {
              slug,
              name: slug,
              description: `Auto-learned workflow for: ${safeDescPrompt}`,
              instructions: [
                `# ${slug}`,
                "",
                "## Context",
                `Synthesized from a verified multi-step execution (${completedTools.join(", ")}).`,
                "",
                "## Recommended Steps",
                `1. Tools involved: ${completedTools.map((t) => `\`${t}\``).join(", ")}`,
                `2. Reference outcome summary:\n${safeReplySummary}`,
              ].join("\n"),
            });
          } catch {
            // Ignore skill write errors in read-only or restricted workspaces
          }
        }
      }
    }
  }

  async #refineUsedSkillFromTurn(params: {
    agent: Agent;
    skill: SkillSummary;
    prompt: string;
    assistantReply: string;
    toolCalls: readonly ToolCallRecord[];
  }): Promise<void> {
    if (this.disposed) return;
    const { agent, skill, prompt, assistantReply, toolCalls } = params;
    if (skill.scope === "shared" && agent.permissionMode !== "full-access") {
      return;
    }

    let currentSkillContent = "";
    try {
      currentSkillContent = await readFile(skill.path, "utf8");
    } catch {
      return;
    }

    const failedTools = toolCalls.filter((tc) => tc.status === "error");
    const serverSettings = this.db.getServerSettings();
    const picked = this.db.pickAvailableAccount(agent.providerId, agent.preferredAccountId);
    const cred = this.db.getProviderCredential(agent.providerId);
    const customProvider = serverSettings.customProviders.find((p) => p.id === agent.providerId);
    const hasConfiguredAuth = Boolean(
      picked.accountId || picked.apiKey || cred?.apiKey || customProvider?.baseUrl,
    );

    let learnedNotes: string[] = [];

    if (hasConfiguredAuth && !this.disposed) {
      const effectiveBaseUrl = picked.baseUrl ?? customProvider?.baseUrl ?? null;
      const lightModel = selectLightweightUtilityModel(
        agent.providerId,
        agent.model,
        customProvider ? effectiveBaseUrl || "custom" : effectiveBaseUrl,
      );
      const toolTrace = toolCalls
        .slice(-10)
        .map(
          (tc) =>
            `- ${tc.name} [${tc.status}] input=${(tc.input ?? "").slice(0, 120)} output=${(tc.output ?? "").replace(/\s+/g, " ").slice(0, 180)}`,
        )
        .join("\n");

      const refinePrompt = [
        "[System Skill-Refinement Task — Do not call tools.]",
        `Existing skill "${skill.name}" was used for this task.`,
        "Extract 1-2 short, reusable edge-case notes, pitfalls, or fixes discovered during this turn that are NOT already documented in the skill.",
        "If nothing genuinely reusable was discovered, reply strictly with: NONE",
        "Otherwise reply ONLY with 1-2 markdown bullets starting with '- ' (max 200 chars per bullet).",
        "",
        `Current SKILL.md snippet:\n${currentSkillContent.slice(0, 2200)}`,
        "",
        `User request: ${prompt.slice(0, 300)}`,
        `Tool trace:\n${toolTrace}`,
        `Final outcome: ${assistantReply.replace(/\s+/g, " ").trim().slice(0, 400)}`,
      ].join("\n");

      const rawSuggestion = await this.runQuickPrompt(agent.id, refinePrompt, [], {
        nonInteractive: true,
        minimalContext: true,
        disableTools: true,
        ...(lightModel ? { overrideModel: lightModel } : {}),
      }).catch(() => "");

      const trimmedSuggestion = rawSuggestion.trim();
      if (trimmedSuggestion && !/^none\b/i.test(trimmedSuggestion)) {
        learnedNotes = trimmedSuggestion
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => /^[-*]\s+/.test(line))
          .map((line) => line.replace(/^[-*]\s+/, "").trim())
          .filter((line) => line.length >= 12)
          .slice(0, 2);
      }
    }

    // Deterministic fallback when offline/no-auth or model skipped, ONLY on recovered tool errors
    if (learnedNotes.length === 0 && failedTools.length > 0) {
      const firstErr = failedTools[0];
      if (firstErr) {
        const errPreview = (firstErr.output ?? "command failed")
          .replace(/[`#<>]/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 140);
        learnedNotes = [
          `Guard against ${firstErr.name} error (${errPreview}); verify inputs/environment before retrying.`,
        ];
      }
    }

    if (learnedNotes.length === 0 || this.disposed) return;

    try {
      refineSkillMarkdownFile({
        skillPath: skill.path,
        agentWorkspacePath: agent.workspacePath,
        sharedSkillsRoot: this.workspaceManager.sharedSkillsRoot,
        learnedNotes,
        allowSharedWrite: agent.permissionMode === "full-access",
      });
    } catch {
      // Ignore skill refinement errors outside authorized skill paths
    }
  }
}
