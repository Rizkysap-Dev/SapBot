import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AddArtifactCommentInput,
  AddIssueCommentInput,
  Agent,
  AgentDataQueryResult,
  AgentDataTableSummary,
  AgentGovernanceDraft,
  AgentGovernanceDraftSource,
  AgentMailItem,
  AgentWait,
  AppleAppQueryResult,
  ApplyRecordedSkillRepairInput,
  Artifact,
  ArtifactComment,
  ArtifactCommentStatus,
  ArtifactKind,
  ArtifactVersion,
  AttachmentRef,
  AuditLogListQuery,
  AuditLogListResult,
  AutomationHealthSummary,
  BitwardenConnectorStatus,
  BrowserActionInput,
  BrowserControlState,
  BrowserFrameResult,
  BrowserProxy,
  BrowserRecorderStopResult,
  BrowserViewerInput,
  BundleImportOptions,
  BundleImportResult,
  CallMcpToolInput,
  CapabilityCatalogItem,
  CapabilityGovernanceRecord,
  CapabilityKind,
  Channel,
  ChannelMessage,
  CheckpointDiffResult,
  CliImportResult,
  CommandCenterOverview,
  CompleteMcpOAuthInput,
  ComposioConnectorStatus,
  ComputerUseActionInput,
  ComputerUseResult,
  ConfirmSkillMergeInput,
  ConnectorOAuthFlowStatus,
  ConnectorVaultEntry,
  CreateAgentInput,
  CreateAgentWaitInput,
  CreateArtifactInput,
  CreateBrowserProxyInput,
  CreateChannelInput,
  CreateEventTriggerInput,
  CreateExternalAgentInput,
  CreateHostedSiteInput,
  CreateMcpServerInput,
  CreateMemoryInput,
  CreateMessagingBridgeInput,
  CreateProjectInput,
  CreateProjectIssueInput,
  CreatePromptTemplateInput,
  CreateProviderAccountInput,
  CreateRoutineFlowLinkInput,
  CreateRoutineInput,
  CreateVaultItemInput,
  CreateWebhookInput,
  CreateWorkflowInput,
  DailyBriefConfig,
  DailyBriefRecord,
  EnvironmentDescriptor,
  EstopStatus,
  EvalSuiteReport,
  EventTrigger,
  ExternalAgent,
  GenerateDailyBriefInput,
  GitHubConnectorStatus,
  GitHubDeviceFlowState,
  GitHubIssueOrPr,
  GitHubRepoSummary,
  GoogleWorkspaceConfigInput,
  GoogleWorkspaceConnectorStatus,
  HeartbeatEvent,
  HeartbeatEventType,
  HostedSite,
  InstallMarketplaceSkillInput,
  InstanceBundle,
  InteractionRequest,
  InvokeExternalAgentResult,
  IssueListPage,
  IssuePriority,
  IssueSortOrder,
  IssueSummaryStats,
  KnowledgeArchitectureSummary,
  KnowledgeRagIndexResult,
  KnowledgeRagStatus,
  KnowledgeSearchHit,
  KnowledgeSourceKind,
  KnowledgeSyncConfig,
  KnowledgeSyncConflict,
  KnowledgeSyncScanResult,
  LaunchSwarmInput,
  LinkedInConfigInput,
  LinkedInConnectorStatus,
  LocalServerProbeResult,
  MacAutomationResult,
  MacAutomationTarget,
  MacNodeStatus,
  McpOAuthFlowState,
  McpPromptDescriptor,
  McpPromptGetResult,
  McpResourceDescriptor,
  McpResourceReadResult,
  McpServer,
  MemoryAccessPreview,
  MemoryCorrectionApplyInput,
  MemoryCorrectionApplyResult,
  MemoryCorrectionImpactPreview,
  MemoryCorrectionPreviewInput,
  MemoryGraphQuery,
  MemoryGraphResult,
  MemoryItem,
  Message,
  MessagingBridge,
  NotificationCategory,
  NotificationInboxItem,
  NotificationInboxSummary,
  NotificationPreferences,
  OnePasswordConnectorStatus,
  PersonalSettings,
  PreviewRoutineImpactDraftInput,
  Project,
  ProjectIssue,
  ProjectIssueComment,
  ProjectStatus,
  PromptModelComparisonInput,
  PromptModelComparisonResult,
  PromptTemplate,
  ProtonPassConnectorStatus,
  ProviderAccount,
  ProviderAuthFlowState,
  ProviderAvailability,
  ProviderConnectionTestResult,
  ProviderCredentialInput,
  ProviderCredentialSummary,
  PullBackupResult,
  PushDeviceToken,
  QueueItem,
  ReadinessDiagnosticsSummary,
  RegisterPushTokenInput,
  RemoteDesktopFrame,
  RemoteDesktopInput,
  RemoteDesktopInputResult,
  RemoteDesktopResolvedTarget,
  RemoteDesktopSession,
  RemoteDesktopStatus,
  RemoteDesktopTarget,
  RemoteDesktopTargetDescriptor,
  RemoteDesktopVideoCodec,
  ResolveArtifactCommentInput,
  ResolveInteractionInput,
  ResolveKnowledgeConflictInput,
  ResolveWorkflowApprovalInput,
  RestoreArtifactVersionInput,
  RestoreCheckpointResult,
  RestoreDrillReport,
  RevokeMemoryShareInput,
  RollbackSkillRevisionInput,
  RoutineFlowLink,
  RoutineImpactPreview,
  RoutineItem,
  RunRecordedBrowserSkillInput,
  RunRecordedBrowserSkillResult,
  SaveRecordedBrowserSkillInput,
  SaveRecordedBrowserSkillResult,
  SaveSkillStudioInput,
  SendAgentMailInput,
  SendChannelMessageInput,
  SendMessageInput,
  ServerSettings,
  SetSharedKvInput,
  SharedKvItem,
  ShareMemoryInput,
  SignInProviderOptions,
  SignInProviderResult,
  SkillMergePreview,
  SkillOverlapPair,
  SkillSourcePreviewItem,
  SkillStudioDetail,
  SkillSummary,
  StartConnectorOAuthInput,
  StartMcpOAuthInput,
  SubagentWorktreeDiffResult,
  SubagentWorktreeMergeResult,
  SubagentWorktreeSummary,
  SwarmBoardMessage,
  SwarmSession,
  SwarmSessionDetail,
  SystemMetrics,
  TaskLease,
  TaskLeaseStatus,
  TestSkillStudioInput,
  TestSkillStudioResult,
  ThemePalette,
  Thread,
  TurnCheckpoint,
  UnlockBitwardenInput,
  UpdateAgentInput,
  UpdateArtifactInput,
  UpdateChannelInput,
  UpdateCheckResult,
  UpdateDailyBriefConfigInput,
  UpdateEventTriggerInput,
  UpdateKnowledgeSyncConfigInput,
  UpdateMcpServerInput,
  UpdateNotificationPreferencesInput,
  UpdateProjectInput,
  UpdateProjectIssueInput,
  UpdatePromptTemplateInput,
  UpdateRoutineInput,
  UpdateVaultItemInput,
  UpdateWorkflowInput,
  UpsertCapabilityGovernanceInput,
  UsageExportFormat,
  UsageExportResult,
  UsageSummary,
  VaultItem,
  VaultItemType,
  VaultTotpCode,
  VoiceSpeakResult,
  VoiceStatus,
  VoiceSynthesizeResult,
  VoiceTranscribeInput,
  VoiceTranscribeResult,
  WatchdogAlert,
  WatchdogSweepResult,
  WebhookRoute,
  Workflow,
  WorkflowRun,
  WorkspaceFileEntry,
  WsServerEvent,
} from "@sapbot/contracts";
import {
  getProviderCapabilities,
  getProviderDescriptor,
  isAutonomousPermissionMode,
  redactMcpServerSecrets,
} from "@sapbot/contracts";
import {
  type IncomingBridgeAttachment,
  MessagingBridgeManager,
} from "../bridges/messaging-bridge-manager.js";
import { McpManager, searchOfficialMcpRegistry } from "../mcp/mcp-manager.js";
import { McpOAuthManager } from "../mcp/mcp-oauth.js";
import {
  allocateProviderProfileDir,
  defaultCliProfileDir,
  discoverSystemProviderAccounts,
  ensureCodexAuthOverlay,
  getSapBotProviderAccountsRoot,
} from "../providers/account-discovery.js";
import {
  clearConfirmedProviderAuth,
  recordConfirmedProviderAuth,
} from "../providers/auth-confirmation-store.js";
import {
  clearCommandVersionCache,
  probeOllamaEndpoint,
  probeOpenAiModelsEndpoint,
  signOutProviderCli,
} from "../providers/cli-discovery.js";
import type { TurnHistoryEntry } from "../providers/driver.js";
import { clearModelSyncCache, getCachedSyncedDefaultModel } from "../providers/model-sync.js";
import { ProviderAuthFlowManager } from "../providers/provider-auth-flow.js";
import { probeProviderAuthStatus } from "../providers/provider-status-probe.js";
import { ProviderRegistry } from "../providers/registry.js";
import { refreshAccountsUsageLimits } from "../providers/usage-limits.js";
import { A2ATaskManager, buildA2AAgentCard, type JsonRpcResponse } from "../services/a2a-protocol.js";
import { invokeExternalByoaAgent } from "../services/byoa-agui-adapter.js";
import {
  importExternalCliSessions,
  installOrUpdateCliProvider,
  removeCliProvider,
} from "../services/cli-importer.js";
import { ComputerUseController, type ComputerUseStatusData } from "../services/computer-use.js";
import { ConnectorsManager } from "../services/connectors-manager.js";
import { DailyBriefService } from "../services/daily-brief-service.js";
import { runOfflineEvalSuite as executeOfflineEvalSuite } from "../services/eval-suite.js";
import { HeartbeatWatchdogService } from "../services/heartbeat-watchdog-service.js";
import { HostedSitesManager } from "../services/hosted-sites.js";
import { ensureMemoryEmbedding, type HybridMemorySearchOptions } from "../services/hybrid-memory-service.js";
import {
  type ApplyFullBackupParams,
  type ApplyFullBackupResult,
  applyFullPortableBackupZip,
  buildInstanceBundle,
  cleanupStaleSapBotTempDirs,
  commitStagedBackup,
  exportFullPortableBackupZip,
  exportFullPortableBackupZipToFile,
  exportInstanceZipBuffer,
  extractBundlePayloadFromBuffer,
  importInstanceZipBuffer,
  inspectSkillSource,
  installSkillFromUrl,
  installSkillMarkdown,
  installSkillZipPackage,
  listBundleImportBatches,
  previewInstanceBundle,
  restoreInstanceBundle,
  rollbackBundleImportBatch,
} from "../services/instance-transfer.js";
import {
  getKnowledgeRagStatus,
  reindexKnowledgeBase,
  searchKnowledgeBase,
} from "../services/knowledge-rag-service.js";
import {
  getKnowledgeArchitectureSummary,
  resolveKnowledgeConflict,
  scanAndSyncKnowledgeVault,
  updateKnowledgeSyncGovernanceConfig,
} from "../services/knowledge-sync.js";
import { requestMacAutomationAccess } from "../services/mac-automation.js";
import { MacNodeHub, type MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import { MeetingNotesService } from "../services/meeting-notes.js";
import { buildCommandCenterOverview, buildMemoryGraph } from "../services/memory-graph.js";
import {
  previewMemoryCorrectionImpact as runMemoryCorrectionImpactPreview,
  applyMemoryCorrectionWithScope as runMemoryCorrectionWithScope,
} from "../services/memory-impact-service.js";
import { NotificationService } from "../services/notification-service.js";
import { LifecycleHookRegistry } from "../services/plugin-hooks.js";
import { UserPluginLoader, type UserPluginSnapshot } from "../services/plugin-loader.js";
import { buildCapabilityCatalogSummary, buildReadinessDiagnostics } from "../services/readiness-service.js";
import {
  RealtimeVoiceService,
  type RealtimeVoiceSession,
  type StartRealtimeVoiceSessionInput,
} from "../services/realtime-voice-service.js";
import {
  applyRecordedSkillRepairPatch,
  runRecordedBrowserSkill,
  saveRecordedBrowserSkill,
} from "../services/recorded-skill-service.js";
import { RemoteDesktopService } from "../services/remote-desktop.js";
import type { LinuxCapturePacket } from "../services/remote-desktop-linux-stream.js";
import { runIsolatedRestoreDrill } from "../services/restore-drill-service.js";
import { type CurateDirectoryResult, SkillCurator } from "../services/skill-curator.js";
import { confirmSkillMerge, listSkillOverlapPairs, previewSkillMerge } from "../services/skill-review.js";
import {
  deleteSkillStudioFile,
  getSkillStudioDetail,
  restoreArchivedSkillStudio,
  rollbackSkillStudioRevision,
  runSkillStudioSmokeTest,
  saveSkillStudioContent,
  setSkillStudioPinned,
} from "../services/skill-studio.js";
import { SwarmService } from "../services/swarm-service.js";
import { ThemeManager } from "../services/theme-manager.js";
import { runTransfer } from "../services/transfer-client.js";
import { checkGitHubReleasesUpdate } from "../services/updater-service.js";
import { VoiceService } from "../services/voice-service.js";
import type { SapBotDatabase } from "../storage/database.js";
import {
  computeAgentGovernanceProfileFingerprint,
  GOVERNANCE_DRAFT_TTL_MS,
} from "../storage/governance-draft-store.js";
import { AgentDataDatabase } from "../tools/agent-data-db.js";
import { SapBotToolEngine } from "../tools/builtin-tools.js";
import type { DelegateToAgentInput, DelegateToAgentResult, DelegationTrace } from "../tools/builtin-types.js";
import { ShadowCheckpointManager } from "../tools/checkpoint-manager.js";
import { InteractionManager } from "../tools/interaction-manager.js";
import { McpBridgeServer } from "../tools/mcp-bridge-server.js";
import { registerRuntimeSecretValues } from "../tools/secret-redaction.js";
import {
  discardSubagentWorktree,
  getSubagentWorktreeDiff,
  listSubagentWorktrees,
  mergeSubagentWorktree,
} from "../tools/subagent-worktree.js";
import {
  expandHome,
  isProtectedInternalPath,
  isProtectedSapBotSystemFile,
  isWithinDir,
  realOrResolved,
} from "../tools/tool-security.js";
import type { WorkspaceFilePreview, WorkspaceManager } from "../workspace/workspace-manager.js";
import { BridgeIngressService } from "./bridge-ingress-service.js";
import { ChannelDispatchService } from "./channel-dispatch.js";
import {
  CompactionAndReviewService,
  detectUsedSkills,
  extractUserProfileUpdates,
  hasExactScopedDuplicateMemory,
  selectLightweightUtilityModel,
} from "./compaction-and-review.js";
import { EstopManager } from "./estop.js";
import { KeyedQueue, ProbeCache, pruneBoundedMap } from "./resource-guards.js";
import { RoutineWorkflowService } from "./routine-workflow-service.js";
import { ThreadApplicationService } from "./thread-service.js";
import { type SendMessageResult, TurnRunner } from "./turn-runner.js";

export type { SendMessageResult };
export {
  detectUsedSkills,
  extractUserProfileUpdates,
  hasExactScopedDuplicateMemory,
  selectLightweightUtilityModel,
};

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
  readonly mcpManager: McpManager;
  readonly mcpOAuth: McpOAuthManager;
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
  readonly checkpoints: ShadowCheckpointManager;
  readonly toolEngine: SapBotToolEngine;
  readonly mcpBridge: McpBridgeServer;
  readonly providerAuthFlows: ProviderAuthFlowManager;
  readonly estop: EstopManager;
  readonly skillCurator: SkillCurator;
  readonly meetingNotes: MeetingNotesService;
  readonly heartbeats: HeartbeatWatchdogService;
  readonly notificationService: NotificationService;
  readonly dailyBriefService: DailyBriefService;
  readonly realtimeVoice: RealtimeVoiceService;
  readonly a2a: A2ATaskManager;
  readonly userPlugins: UserPluginLoader;
  readonly swarmService: SwarmService;
  readonly hooks: LifecycleHookRegistry;

  private readonly pendingProfileLabels = new Map<string, string>();
  private readonly listeners = new Set<(event: WsServerEvent) => void>();
  private readonly remoteDesktopSessionTargets = new Map<string, RemoteDesktopResolvedTarget>();
  private readonly compactionAndReview: CompactionAndReviewService;
  private readonly turnRunner: TurnRunner;
  private readonly threadService: ThreadApplicationService;
  private readonly channelDispatch: ChannelDispatchService;
  private readonly routineWorkflows: RoutineWorkflowService;
  private readonly bridgeIngress: BridgeIngressService;

  private lastMaintenanceCleanupAt = 0;
  private routineTimer: ReturnType<typeof setInterval> | null = null;
  private browserActionHandler:
    | ((
        input: BrowserActionInput,
        agentId?: string,
        signal?: AbortSignal,
      ) => Promise<Record<string, unknown>>)
    | null = null;
  private browserControlHandlers: BrowserControlHandlers | null = null;
  private disposed = false;

  constructor(options: OrchestratorOptions) {
    this.db = options.db;
    this.workspaceManager = options.workspaceManager;
    this.registry = options.registry ?? new ProviderRegistry();
    this.mode = options.mode ?? "local";
    this.version = options.version ?? "0.12.0";
    const staleWaitMaxAgeMs = Math.max(1_000, options.staleWaitMaxAgeMs ?? 7 * 86_400_000);
    this.mcpManager = new McpManager({ defaultCwd: this.workspaceManager.sharedRoot });
    this.mcpOAuth = new McpOAuthManager(this.db, {
      onTokenChanged: (serverId) => {
        this.mcpManager.evictServer(serverId);
      },
    });
    this.mcpManager.setOAuthTokenResolver(this.mcpOAuth);
    this.hooks = new LifecycleHookRegistry();
    this.mcpManager.setServerRequestHandler(async (_serverId, method, params) => {
      if (method === "sampling/createMessage") {
        const primaryAgent = this.db.listAgents()[0];
        if (!primaryAgent) throw new Error("No agent available to fulfill MCP sampling/createMessage.");
        const messages = Array.isArray(params.messages) ? params.messages : [];
        const promptText = messages
          .map((m) => {
            const item = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
            const c = item.content as Record<string, unknown> | string | undefined;
            const txt =
              typeof c === "string"
                ? c
                : c && typeof c === "object" && typeof c.text === "string"
                  ? c.text
                  : JSON.stringify(c ?? "");
            return `[${String(item.role ?? "user")}]: ${txt}`;
          })
          .join("\n");
        const reply = await this.runQuickPrompt(primaryAgent.id, promptText || "Respond concisely.", [], {
          nonInteractive: true,
          disableTools: true,
          minimalContext: true,
        });
        return {
          role: "assistant",
          model: primaryAgent.model || primaryAgent.providerId,
          content: { type: "text", text: reply },
        };
      }
      if (method === "elicitation/create") {
        const primaryAgent = this.db.listAgents()[0];
        if (!primaryAgent) throw new Error("No agent available to fulfill MCP elicitation/create.");
        const message = typeof params.message === "string" ? params.message : "MCP server requests input";
        const res = await this.interactions.askUser({
          agentId: primaryAgent.id,
          threadId: "mcp-elicitation",
          messageId: `mcp-elicit-${Date.now()}`,
          title: "MCP Elicitation Request",
          questions: [
            { id: "response", question: message, multiSelect: false, allowOther: true, options: [] },
          ],
        });
        return {
          action: res.cancelled ? "decline" : "accept",
          content: res.answers,
        };
      }
      throw new Error(`Unsupported MCP server request method: ${method}`);
    });
    this.providerAuthFlows = new ProviderAuthFlowManager();
    const estopDataDir = this.db.path && this.db.path !== ":memory:" ? path.dirname(this.db.path) : null;
    this.estop = new EstopManager(estopDataDir);
    const checkpointsRoot = estopDataDir
      ? path.join(estopDataDir, "checkpoints")
      : path.join(this.workspaceManager.baseRoot, ".runtime", "checkpoints");
    this.checkpoints = new ShadowCheckpointManager({
      db: this.db,
      checkpointsRoot,
    });
    this.skillCurator = new SkillCurator({ db: this.db, workspaceManager: this.workspaceManager });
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
    this.mcpManager.setConnectorEnvResolver({
      resolveServerAuthOverrides: async (server) => {
        const resolvedEnv: Record<string, string> = {};
        const resolvedHeaders: Record<string, string> = {};
        const resolveVaultRef = (rawVal: string): string | null => {
          const trimmed = rawVal.trim();
          const bearerPrefix = /^Bearer\s+vault:(.+)$/i.exec(trimmed);
          if (bearerPrefix?.[1]) {
            const secret = this.db.getVaultSecret(bearerPrefix[1].trim());
            if (!secret?.secret) {
              throw new Error(
                `Vault secret "${bearerPrefix[1].trim()}" was not found for MCP authentication.`,
              );
            }
            registerRuntimeSecretValues([secret.secret]);
            return `Bearer ${secret.secret}`;
          }
          if (trimmed.toLowerCase().startsWith("vault:")) {
            const vaultId = trimmed.slice("vault:".length).trim();
            const secret = this.db.getVaultSecret(vaultId);
            if (!secret?.secret) {
              throw new Error(`Vault secret "${vaultId}" was not found for MCP authentication.`);
            }
            registerRuntimeSecretValues([secret.secret]);
            return secret.secret;
          }
          return null;
        };

        for (const [k, v] of Object.entries(server.env ?? {})) {
          const resolved = resolveVaultRef(v);
          if (resolved !== null) {
            resolvedEnv[k] = resolved;
          }
        }
        for (const [k, v] of Object.entries(server.headers ?? {})) {
          const resolved = resolveVaultRef(v);
          if (resolved !== null) {
            resolvedHeaders[k] = resolved;
          }
        }

        let githubHost = "";
        try {
          githubHost = server.url ? new URL(server.url).hostname.toLowerCase() : "";
        } catch {
          githubHost = "";
        }
        const isOfficialGitHubMcp =
          githubHost === "api.githubcopilot.com" ||
          server.args.some(
            (arg) => arg.includes("@modelcontextprotocol/server-github") || arg.includes("github-mcp-server"),
          ) ||
          (server.command ?? "").includes("@modelcontextprotocol/server-github") ||
          (server.command ?? "").includes("github-mcp-server");
        if (isOfficialGitHubMcp) {
          const ghToken = await this.connectors.getEffectiveGitHubToken();
          if (ghToken) {
            registerRuntimeSecretValues([ghToken]);
            if (!resolvedHeaders.Authorization) {
              resolvedHeaders.Authorization = `Bearer ${ghToken}`;
            }
            if (!resolvedEnv.GITHUB_PERSONAL_ACCESS_TOKEN) {
              resolvedEnv.GITHUB_PERSONAL_ACCESS_TOKEN = ghToken;
            }
          }
        }

        const hasEnv = Object.keys(resolvedEnv).length > 0;
        const hasHeaders = Object.keys(resolvedHeaders).length > 0;
        if (!hasEnv && !hasHeaders) return null;
        return {
          ...(hasHeaders ? { headers: resolvedHeaders } : {}),
          ...(hasEnv ? { env: resolvedEnv } : {}),
        };
      },
    });
    this.themeManager = new ThemeManager(this.workspaceManager.baseRoot);
    this.voiceService = new VoiceService(this.db, this.workspaceManager.baseRoot);
    this.meetingNotes = new MeetingNotesService({
      db: this.db,
      workspaceManager: this.workspaceManager,
      voiceService: this.voiceService,
      runQuickPrompt: (agentId, prompt, history) => this.runQuickPrompt(agentId, prompt, history),
      emit: (event) => this.emit(event),
    });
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
      hooks: this.hooks,
      computerUse: this.computerUse,
      macNodeHub: this.macNodeHub,
      checkpoints: this.checkpoints,
      connectors: this.connectors,
      googleWorkspace: this.connectors.googleWorkspace,
      linkedIn: this.connectors.linkedIn,
      hostMode: this.mode,
      getBrowserHandler: () => this.browserActionHandler ?? undefined,
      createAgent: (input) => this.createAgent(input),
      updateAgent: (input) => this.updateAgent(input),
      listGovernanceDrafts: (agentId) => this.listGovernanceDrafts(agentId),
      proposeGovernanceDraft: (input) => this.proposeGovernanceDraft(input),
      sendChannelMessage: (input) => this.sendChannelMessage(input),
      sendAgentMail: (input, options) => this.sendAgentMail(input, options),
      delegateToAgent: (input) => this.delegateToAgent(input),
      runWorkflow: (workflowId, input) => this.runWorkflow(workflowId, input),
      runRoutineNow: (routineId) => this.runRoutineNow(routineId),
      updateRoutine: (input) => this.updateRoutine(input),
      toggleRoutine: (id, enabled) => this.toggleRoutine(id, enabled),
      deleteRoutine: (id) => this.deleteRoutine(id),
      createMcpServer: (input) => this.createMcpServer(input),
      updateMcpServer: (input) => this.updateMcpServer(input),
      toggleMcpServer: (id, enabled) => this.toggleMcpServer(id, enabled),
      probeMcpServer: (id) => this.probeMcpServer(id),
      deleteMcpServer: (id) => this.deleteMcpServer(id),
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

    this.compactionAndReview = new CompactionAndReviewService({
      db: this.db,
      workspaceManager: this.workspaceManager,
      emit: (event) => this.emit(event),
      isDisposed: () => this.disposed,
      runQuickPrompt: (agentId, prompt, history, overrides) =>
        this.runQuickPrompt(agentId, prompt, history, overrides),
    });

    this.turnRunner = new TurnRunner({
      db: this.db,
      workspaceManager: this.workspaceManager,
      registry: this.registry,
      interactions: this.interactions,
      toolEngine: this.toolEngine,
      mcpBridge: this.mcpBridge,
      checkpoints: this.checkpoints,
      hooks: this.hooks,
      emit: (event) => this.emit(event),
      isDisposed: () => this.disposed,
      isEstopEngaged: () => this.estop.isEngaged(),
      createThread: (agentId, title) => this.createThread(agentId, title),
      compactThread: (threadId, keepRecentCount, preserveCounter) =>
        this.compactThread(threadId, keepRecentCount, preserveCounter),
      getConsecutiveCompactions: (threadId) => this.compactionAndReview.getConsecutiveCompactions(threadId),
      setConsecutiveCompactions: (threadId, count) =>
        this.compactionAndReview.setConsecutiveCompactions(threadId, count),
      cancelBackgroundReview: (agentId) => this.compactionAndReview.cancelAgentBackgroundReview(agentId),
      runPostTurnMemoryAndSkillReview: (params) =>
        this.compactionAndReview.runPostTurnMemoryAndSkillReview(params),
      runQuickPrompt: (agentId, prompt, history, overrides) =>
        this.runQuickPrompt(agentId, prompt, history, overrides),
      sendAgentMail: (input, mailOptions) => this.sendAgentMail(input, mailOptions),
    });

    this.channelDispatch = new ChannelDispatchService({
      db: this.db,
      sharedRoot: this.workspaceManager.sharedRoot,
      emit: (event) => this.emit(event),
      isDisposed: () => this.disposed,
      isEstopEngaged: () => this.estop.isEngaged(),
      autoCompactChannel: (channelId, keepRecentCount) => {
        this.compactionAndReview.compactChannel(channelId, keepRecentCount);
      },
      mirrorChannelMessageToBridges: (channel, message) => {
        if (!channel.mirrorToBridge || this.disposed || this.estop.isEngaged()) return;
        const bridges = this.db
          .listMessagingBridges()
          .filter((b) => b.enabled && b.targetType === "channel" && b.targetId === channel.id);
        for (const bridge of bridges) {
          if (message.senderId.startsWith(`${bridge.platform}:`)) continue;
          const attachmentPaths = (message.attachments ?? [])
            .map((a) => a.path)
            .filter((p): p is string => typeof p === "string" && p.trim().length > 0);
          const formatted = `[#${channel.name} · ${message.senderName}] ${message.content}`.trim();
          void this.bridgeIngress
            .deliverOrEnqueueOutbound({
              targetType: "bridge",
              targetId: bridge.id,
              payload: {
                content: formatted,
                deliveryKey: `ch-mirror:${bridge.id}:${message.id}`,
                ...(attachmentPaths.length > 0 ? { attachmentPaths } : {}),
              },
            })
            .catch(() => {});
        }
      },
      runQuickPrompt: (agentId, prompt, history, overrides) =>
        this.runQuickPrompt(agentId, prompt, history, overrides),
      sendMessage: (input, sendOptions) => this.sendMessage(input, sendOptions),
    });

    this.routineWorkflows = new RoutineWorkflowService({
      db: this.db,
      interactions: this.interactions,
      emit: (event) => this.emit(event),
      subscribe: (listener) => this.subscribe(listener),
      isDisposed: () => this.disposed,
      isEstopEngaged: () => this.estop.isEngaged(),
      staleWaitMaxAgeMs,
      pruneTempAttachments: () => this.turnRunner.pruneTempAttachments(),
      drainOutboundDeliveries: (now) => this.drainOutboundDeliveries(now),
      deliverOrEnqueueOutbound: (input) => this.deliverOrEnqueueOutbound(input),
      runQuickPrompt: (agentId, prompt, history, overrides) =>
        this.runQuickPrompt(agentId, prompt, history, overrides),
      runWorkflow: (workflowId, initialInput, triggeredBy, trigger) =>
        this.runWorkflow(workflowId, initialInput, triggeredBy, trigger),
      cancelQueuedTurn: (agentId, id) => this.turnRunner.cancelTurn(agentId, id),
      sendMessage: (input, sendOptions) => this.sendMessage(input, sendOptions),
      sendChannelMessage: (input, channelOptions) => this.sendChannelMessage(input, channelOptions),
      onHeartbeatEvent: (eventType, payload) => {
        void this.heartbeats.emitEvent(eventType, payload).catch((err) => {
          console.error("[SapBot] Heartbeat event dispatch failed:", err);
        });
      },
    });

    this.heartbeats = new HeartbeatWatchdogService({
      db: this.db,
      emit: (event) => this.emit(event),
      isDisposed: () => this.disposed,
      isEstopEngaged: () => this.estop.isEngaged(),
      sendAgentMail: (input) => this.sendAgentMail(input),
      runWorkflow: (workflowId, initialInput, triggeredBy) =>
        this.runWorkflow(workflowId, initialInput, triggeredBy),
      sendChannelMessage: (input, channelOptions) => this.sendChannelMessage(input, channelOptions),
      getActiveTurnSnapshots: () => this.turnRunner.getActiveTurnSnapshots(),
      cancelStalledTurn: (agentId) => {
        this.abortAgent(agentId);
      },
      markWorkflowRunInterrupted: (runId, reason) => {
        this.routineWorkflows.abortWorkflowRun(runId);
        const existing = this.db.getWorkflowRun(runId);
        if (existing?.status !== "running") return;
        const patchedSteps = existing.stepResults.map((s) =>
          s.status === "running"
            ? { ...s, status: "interrupted" as const, error: reason, completedAt: new Date().toISOString() }
            : s,
        );
        const updated = this.db.updateWorkflowRun(runId, "interrupted", patchedSteps, null);
        if (updated) this.emit({ type: "workflow.run.updated", run: updated });
      },
    });

    this.threadService = new ThreadApplicationService({
      db: this.db,
      emit: (event) => this.emit(event),
      clearToolThreadScope: (threadId) => this.toolEngine.clearThreadScope(threadId),
      reconcileClearedThread: (agentId) => this.turnRunner.reconcileClearedThread(agentId),
      clearCompactionThreadState: (threadId) => this.compactionAndReview.clearThreadState(threadId),
    });

    this.db.recoverInterruptedState();
    queueMicrotask(() => {
      if (!this.disposed) {
        this.recoverOpenAgentWaits();
        this.turnRunner.resumeQueuedTurns();
      }
    });

    this.bridgeManager = new MessagingBridgeManager(
      () => this.db.listMessagingBridgesWithTokens(),
      (incoming) => this.handleIncomingBridgeMessage(incoming),
      (bridgeId, status, lastError, connectedIdentity) => {
        this.db.updateMessagingBridgeStatus(bridgeId, status, lastError, connectedIdentity);
        const updated = this.bridgeIngress.getHydratedMessagingBridge(bridgeId);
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
      undefined,
      (failedOutbound) => {
        this.bridgeIngress.enqueueFailedBridgeOutbound(failedOutbound);
      },
    );

    this.bridgeIngress = new BridgeIngressService({
      db: this.db,
      bridgeManager: this.bridgeManager,
      sharedRoot: this.workspaceManager.sharedRoot,
      emit: (event) => this.emit(event),
      isDisposed: () => this.disposed,
      isEstopEngaged: () => this.estop.isEngaged(),
      listPendingInteractions: () => this.interactions.listPending(),
      resolveInteraction: (input) => Boolean(this.resolveInteraction(input)),
      cancelAgentRuns: (agentId) => {
        this.abortAgent(agentId);
      },
      stopChannelDispatch: (channelId) => this.stopChannelDispatch(channelId),
      compactChannel: (channelId) => this.compactChannel(channelId),
      transcribeVoiceAudio: async (audioBase64, mimeType) => {
        const res = await this.transcribeAudio({ audioBase64, mimeType, language: "auto" });
        return res.transcript;
      },
      runQuickPrompt: (agentId, prompt, history, overrides) =>
        this.runQuickPrompt(agentId, prompt, history, overrides),
      runWorkflow: (workflowId, initialInput, triggeredBy) =>
        this.runWorkflow(workflowId, initialInput, triggeredBy),
      sendChannelMessage: (input, channelOptions) => this.sendChannelMessage(input, channelOptions),
      sendChannelMessageAndCollectReplies: (input, channelOptions) =>
        this.sendChannelMessageAndCollectReplies(input, channelOptions),
    });

    this.notificationService = new NotificationService({
      db: this.db,
      bridgeManager: this.bridgeManager,
      emit: (event) => this.emit(event),
      listPendingInteractions: () => this.interactions.listPending(),
    });

    this.dailyBriefService = new DailyBriefService({
      db: this.db,
      bridgeManager: this.bridgeManager,
      notificationService: this.notificationService,
      emit: (event) => this.emit(event),
      listPendingInteractions: () => this.interactions.listPending(),
      isEstopEngaged: () => this.estop.isEngaged(),
      runQuickPrompt: (agentId, prompt, options) =>
        this.runQuickPrompt(agentId, prompt, [], {
          disableTools: options?.disableTools ?? true,
          minimalContext: options?.minimalContext ?? true,
          nonInteractive: options?.nonInteractive ?? true,
          internalSystemCall: options?.internalSystemCall ?? true,
        }),
    });

    this.realtimeVoice = new RealtimeVoiceService({
      stopSpeaking: () => {
        this.voiceService.stopSpeaking();
      },
    });

    this.userPlugins = new UserPluginLoader();
    this.userPlugins.reload();
    this.workspaceManager.setPluginSkillPathsProvider(() => this.userPlugins.getEnabledSkillPaths());

    this.a2a = new A2ATaskManager({
      getAgentCard: (cardOpts) =>
        buildA2AAgentCard({
          hostName: this.db.getServerSettings().computerName || "SapBot",
          baseUrl: cardOpts?.baseUrl || process.env.SAPBOT_PUBLIC_URL?.trim() || "http://127.0.0.1:4820",
          version: this.version,
          agents: this.db.listAgents(),
          includeSkills: cardOpts?.includeSkills ?? true,
        }),
      listAgents: () => this.db.listAgents(),
      isEstopEngaged: () => this.estop.isEngaged(),
      executeAgentPrompt: (agentId, prompt, signal) => this.runQuickPrompt(agentId, prompt, [], { signal }),
      store: this.db.a2aTasks,
    });

    this.swarmService = new SwarmService({
      db: this.db,
      isEstopEngaged: () => this.estop.isEngaged(),
      runQuickPrompt: (agentId, prompt, history, overrides) =>
        this.runQuickPrompt(agentId, prompt, history, overrides),
    });

    const pollMs = options.routinePollMs ?? 30_000;
    if (pollMs > 0) {
      void this.turnRunner.pruneTempAttachments();
      this.routineTimer = setInterval(() => {
        void this.routineWorkflows.tickRoutines().catch((err) => {
          console.error("[SapBot] Routine tick failed:", err);
        });
        void this.heartbeats.runWatchdogSweep().catch((err) => {
          console.error("[SapBot] Watchdog sweep failed:", err);
        });
        void this.checkApprovalEscalations().catch(() => {});
        void this.dailyBriefService.checkScheduledBrief().catch(() => {});
        try {
          this.#runPeriodicMaintenance();
        } catch (err) {
          console.error("[SapBot] Periodic maintenance failed:", err);
        }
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
    void this.turnRunner.pruneTempAttachments();
    this.compactionAndReview.pruneRecentSkillRefinements(now - 30 * 60_000);
    const turnCutoff = now - 3_600_000;
    this.turnRunner.pruneAgentTurnTimestamps(turnCutoff);
    this.routineWorkflows.pruneStaleWebhookReplayCache(turnCutoff);
    try {
      this.db.cleanupExpiredAuthDevices();
    } catch {
      // Non-blocking periodic auth device cleanup
    }
    try {
      cleanupStaleSapBotTempDirs();
    } catch {
      // Non-blocking periodic temp dir cleanup
    }
    try {
      this.skillCurator.curateAllWorkspaces({ now: new Date(now) });
    } catch {
      // Non-blocking periodic skill curation
    }
    try {
      this.db.pruneCompletedTransientRows();
    } catch {
      // Non-blocking periodic pruning
    }
    try {
      this.db.checkpointWal();
    } catch {
      // Non-blocking WAL checkpoint
    }
  }

  curateSkills(options?: {
    now?: Date;
    staleAfterDays?: number;
    archiveAfterDays?: number;
  }): CurateDirectoryResult[] {
    return this.skillCurator.curateAllWorkspaces(options);
  }

  private browserStateHandler: (() => Promise<Record<string, unknown>>) | null = null;

  getEstopStatus(): EstopStatus {
    return this.estop.getStatus();
  }

  engageEmergencyStop(options?: { by?: string; reason?: string; abortActiveRuns?: boolean }): EstopStatus {
    const status = this.estop.engage({ by: options?.by, reason: options?.reason });
    if (options?.abortActiveRuns !== false) {
      this.turnRunner.abortAllActiveRuns();
      this.routineWorkflows.abortAllWorkflowRuns();
      this.swarmService.cancelAllActiveSwarms("Swarm halted by Emergency Stop (ESTOP).");
    }
    this.db.appendAuditLog({
      actor: options?.by?.trim() || "Owner",
      category: "security",
      action: "Emergency Stop Engaged",
      detail: status.reason ?? "Global ESTOP sentinel activated.",
    });
    this.emit({ type: "estop.updated", status });
    return status;
  }

  releaseEmergencyStop(options?: { by?: string }): EstopStatus {
    const status = this.estop.release();
    if (!status.engaged) this.turnRunner.resumeQueuedTurns();
    this.db.appendAuditLog({
      actor: options?.by?.trim() || "Owner",
      category: "security",
      action: status.engaged ? "Emergency Stop Release Failed" : "Emergency Stop Released",
      detail: status.engaged
        ? "Still paused. Unable to clear ESTOP."
        : "Global ESTOP sentinel cleared; agent/automation execution resumed.",
    });
    this.emit({ type: "estop.updated", status });
    return status;
  }

  setBrowserActionHandler(
    handler:
      | ((
          input: BrowserActionInput,
          agentId?: string,
          signal?: AbortSignal,
        ) => Promise<Record<string, unknown>>)
      | null,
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
    if (this.disposed) return;
    if (event.type === "interaction.requested") {
      const req = event.interaction;
      void this.bridgeIngress?.forwardInteractionToOriginBridge(req).catch(() => {});
      const notifTitle =
        req.kind === "permission"
          ? `Izin Diperlukan: ${req.toolName}`
          : req.kind === "request_api_key"
            ? `Kunci Diperlukan: ${req.keyName}`
            : req.title || "Konfirmasi Agen Diperlukan";
      const notifBody =
        req.kind === "permission"
          ? req.actionSummary
          : req.kind === "acknowledge_request"
            ? req.summary
            : req.kind === "request_api_key"
              ? req.description
              : "Agen menunggu respons Anda.";
      void this.notificationService
        ?.notify({
          category: "approval",
          severity: "warning",
          title: notifTitle,
          body: notifBody,
          agentId: req.agentId,
          threadId: req.threadId,
          channelId: req.channelId ?? null,
          interactionId: req.id,
        })
        .catch(() => {});
    } else if (event.type === "watchdog.alert") {
      void this.notificationService
        ?.notify({
          category: "watchdog",
          severity: event.alert.severity === "critical" ? "critical" : "warning",
          title: event.alert.title,
          body: event.alert.detail,
          agentId: event.alert.agentId ?? null,
        })
        .catch(() => {});
    }
  }

  #beginDispose(): void {
    this.disposed = true;
    this.voiceService.dispose();
    this.realtimeVoice.closeAllSessions();
    this.remoteDesktop.closeAllSessions();
    this.computerUse.dispose();
    this.bridgeManager.stop();
    if (this.routineTimer) {
      clearInterval(this.routineTimer);
      this.routineTimer = null;
    }
    this.turnRunner.dispose();
    this.routineWorkflows.dispose();
    this.bridgeIngress.dispose();
    this.swarmService.dispose();
    this.compactionAndReview.dispose();
    this.remoteDesktopSessionTargets.clear();
    this.pendingProfileLabels.clear();
    this.providerAuthFlows.dispose();
    this.mcpManager.dispose();
  }

  dispose(): void {
    if (this.disposed) return;
    this.#beginDispose();
    void this.hostedSites.stopAll();
    void this.mcpBridge.close();
    this.agentDataDb.close();
  }

  async disposeAsync(): Promise<void> {
    if (this.disposed) return;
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

  clearAuditLogs(actor = "Owner"): number {
    return this.db.clearAuditLogs(actor);
  }

  updateServerSettings(patch: Partial<ServerSettings>, actor = "Owner"): ServerSettings {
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
    if (prev.globalTurboModeEnabled !== updated.globalTurboModeEnabled) {
      this.db.appendAuditLog({
        actor,
        category: "permission",
        action: updated.globalTurboModeEnabled ? "Global Turbo Mode Enabled" : "Global Turbo Mode Disabled",
        detail: `Global Turbo ${prev.globalTurboModeEnabled} → ${updated.globalTurboModeEnabled}`,
      });
    }
    this.emit({ type: "settings.changed", globalTurboModeEnabled: updated.globalTurboModeEnabled });
    return updated;
  }

  private readonly localProbes = new ProbeCache<LocalServerProbeResult[]>(7500);
  async probeLocalServers(): Promise<LocalServerProbeResult[]> {
    return this.localProbes.get("local", () => this.scanLocalServers());
  }
  private async scanLocalServers(): Promise<LocalServerProbeResult[]> {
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

  private workspaceUsage: { bytes: number; expiresAt: number } | null = null;

  getSystemMetrics(): SystemMetrics {
    const cpus = os.cpus();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    if (!this.workspaceUsage || this.workspaceUsage.expiresAt <= Date.now()) {
      let bytes = 0;
      for (const agent of this.db.listAgents()) {
        for (const entry of this.workspaceManager.listFiles(agent.workspacePath)) {
          bytes += entry.sizeBytes;
        }
      }
      this.workspaceUsage = { bytes, expiresAt: Date.now() + 45_000 };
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
      workspaceDiskBytes: this.workspaceUsage.bytes,
    };
  }

  // ---- Providers & CLI Tools ----

  async listProviders(options?: { forceRefresh?: boolean }): Promise<ProviderAvailability[]> {
    const serverSettings = this.db.getServerSettings();
    const profiles = new Map<string, string | null>();
    return this.registry.listAvailability(
      (providerId) => {
        const picked = this.db.pickAvailableAccount(providerId);
        profiles.set(providerId, picked.profileDir ?? null);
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
        getActiveProfileDir: (providerId) => profiles.get(providerId) ?? null,
        getAccountStats: (providerId) => this.db.getProviderAccountStats(providerId),
      },
    );
  }

  /** Verify real auth/connectivity for a provider with optional 1-turn live probe. */
  private readonly providerTests = new ProbeCache<ProviderConnectionTestResult>(0);
  private readonly providerTestSlots = new KeyedQueue();
  async testProviderConnection(input: {
    providerId: string;
    model?: string;
    liveTurn?: boolean;
  }): Promise<ProviderConnectionTestResult> {
    const key = JSON.stringify([input.providerId, input.model, Boolean(input.liveTurn)]);
    return this.providerTests.get(key, () =>
      this.providerTestSlots.run(input.providerId, () => this.runProviderConnectionTest(input)),
    );
  }

  private async runProviderConnectionTest(input: {
    providerId: string;
    model?: string;
    liveTurn?: boolean;
  }): Promise<ProviderConnectionTestResult> {
    const startedAt = Date.now();
    const serverSettings = this.db.getServerSettings();
    let descriptor: ReturnType<ProviderRegistry["getDescriptor"]>;
    try {
      descriptor = this.registry.getDescriptor(input.providerId, serverSettings);
    } catch (err) {
      return {
        ok: false,
        providerId: input.providerId,
        displayName: input.providerId,
        model: input.model?.trim() || "default",
        configured: false,
        available: false,
        liveChecked: false,
        latencyMs: Date.now() - startedAt,
        detail: err instanceof Error ? err.message : "Unknown AI provider.",
      };
    }
    const driver = this.registry.getDriver(input.providerId, serverSettings);
    const picked = this.db.pickAvailableAccount(input.providerId);
    const storedCred = this.db.getProviderCredential(input.providerId);
    const credential =
      picked.apiKey || picked.baseUrl || picked.defaultModel
        ? {
            providerId: input.providerId,
            apiKey: picked.apiKey ?? storedCred?.apiKey ?? null,
            baseUrl: picked.baseUrl ?? storedCred?.baseUrl ?? null,
            defaultModel: picked.defaultModel ?? storedCred?.defaultModel ?? null,
          }
        : storedCred;

    const avail = await driver.checkAvailability(descriptor, credential, {
      forceRefresh: true,
      accountProfileDir: picked.profileDir ?? null,
    });
    const chosenModel = input.model?.trim() || credential?.defaultModel || descriptor.defaultModel;

    let effectiveAvail = avail;
    if (effectiveAvail.available && !effectiveAvail.configured && effectiveAvail.binaryPath) {
      const liveProbe = await probeProviderAuthStatus(descriptor, effectiveAvail.binaryPath, {
        profileDir: picked.profileDir ?? null,
        timeoutMs: 8000,
      });
      if (liveProbe.signedIn) {
        const resolvedProfile =
          picked.profileDir?.trim() ||
          defaultCliProfileDir(input.providerId) ||
          path.join(os.homedir(), `.${input.providerId}`);
        recordConfirmedProviderAuth({
          providerId: input.providerId,
          profileDir: resolvedProfile,
          email: liveProbe.email,
          plan: liveProbe.plan,
          label: liveProbe.email ?? descriptor.displayName,
        });
        this.syncDiscoveredCliAccounts();
        effectiveAvail = await driver.checkAvailability(descriptor, credential, {
          forceRefresh: true,
          accountProfileDir: picked.profileDir ?? null,
        });
      } else if (liveProbe.authRequired) {
        clearConfirmedProviderAuth(input.providerId, picked.profileDir ?? null);
        return {
          ok: false,
          providerId: input.providerId,
          displayName: effectiveAvail.displayName,
          model: chosenModel,
          configured: false,
          available: effectiveAvail.available,
          liveChecked: true,
          latencyMs: Date.now() - startedAt,
          detail:
            liveProbe.detail || effectiveAvail.note || `${effectiveAvail.displayName} requires sign-in.`,
        };
      }
    }

    if (!effectiveAvail.configured || !effectiveAvail.available) {
      return {
        ok: false,
        providerId: input.providerId,
        displayName: effectiveAvail.displayName,
        model: chosenModel,
        configured: effectiveAvail.configured,
        available: effectiveAvail.available,
        liveChecked: false,
        latencyMs: Date.now() - startedAt,
        detail: effectiveAvail.note || `${effectiveAvail.displayName} is not configured or reachable yet.`,
      };
    }

    if (input.liveTurn === false) {
      return {
        ok: true,
        providerId: input.providerId,
        displayName: effectiveAvail.displayName,
        model: chosenModel,
        configured: effectiveAvail.configured,
        available: effectiveAvail.available,
        liveChecked: false,
        latencyMs: Date.now() - startedAt,
        detail: effectiveAvail.note || `${effectiveAvail.displayName} ready (${chosenModel}).`,
      };
    }

    const customOpenAi = serverSettings.customProviders.find((p) => p.id === input.providerId) ?? null;
    const customAcp = serverSettings.customAcpAgents.find((p) => p.id === input.providerId) ?? null;
    const probeAgent: Agent = {
      id: `probe-${input.providerId}`,
      name: "Connection Probe",
      role: "Probe",
      description: "",
      accent: "sky",
      avatarShape: "bulat",
      providerId: input.providerId,
      model: chosenModel,
      preferredAccountId: null,
      reasoningEffort: "minimal",
      fastMode: true,
      ultrafast: false,
      chatColor: null,
      chatColorLight: null,
      systemPrompt: "Respond briefly.",
      workspacePath: this.workspaceManager.sharedRoot,
      permissionMode: "ask",
      executionSandbox: "host",
      computerUse: false,
      allowAutomation: false,
      allowNewChat: false,
      quickAcknowledgement: false,
      busyMessageMode: "default",
      browserProfile: "shared",
      notificationLevel: "muted",
      backupModels: [],
      backupModelsAutomatic: false,
      allowedFolders: [],
      excludedFolders: [],
      pinned: false,
      hidden: true,
      muted: true,
      maxTurnsPerHour: 0,
      monthlyBudgetUsd: 0,
      budgetWarnPercent: 80,
      budgetHardStopEnabled: false,
      parentAgentId: null,
      goals: [],
      status: "idle",
      activeThreadId: null,
      customCommand: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    let outputText = "";
    let probeError: string | null = null;
    try {
      for await (const ev of driver.runTurn(descriptor, {
        agent: probeAgent,
        threadId: `probe-thread-${input.providerId}`,
        prompt: "Reply with OK.",
        attachments: [],
        systemPrompt: "Reply with OK.",
        history: [],
        sharedRoot: this.workspaceManager.sharedRoot,
        apiKey: credential?.apiKey ?? null,
        baseUrl: credential?.baseUrl ?? null,
        accountProfileDir: picked.profileDir ?? null,
        disableTools: true,
        maxTurnLimit: 1,
        customProvider: customOpenAi,
        customAcp,
        signal: AbortSignal.timeout(20_000),
      })) {
        if (ev.type === "text-delta") {
          outputText += ev.text;
        } else if (ev.type === "error") {
          probeError = ev.message;
        }
      }
    } catch (err) {
      probeError = err instanceof Error ? err.message : String(err);
    }

    if (probeError) {
      return {
        ok: false,
        providerId: input.providerId,
        displayName: effectiveAvail.displayName,
        model: chosenModel,
        configured: effectiveAvail.configured,
        available: effectiveAvail.available,
        liveChecked: true,
        latencyMs: Date.now() - startedAt,
        detail: probeError,
      };
    }

    const preview = outputText.trim().slice(0, 60);
    return {
      ok: true,
      providerId: input.providerId,
      displayName: effectiveAvail.displayName,
      model: chosenModel,
      configured: effectiveAvail.configured,
      available: effectiveAvail.available,
      liveChecked: true,
      latencyMs: Date.now() - startedAt,
      detail: preview
        ? `Connected (${chosenModel}): "${preview}"`
        : `Connected cleanly to ${effectiveAvail.displayName} (${chosenModel}).`,
    };
  }

  syncDiscoveredCliAccounts(): ProviderAccount[] {
    const discovered = discoverSystemProviderAccounts({ includeTelemetry: false });
    const validProfileDirs = new Set(discovered.map((item) => path.resolve(item.profileDir)));
    for (const item of discovered) {
      const pendingLabel = this.pendingProfileLabels.get(path.resolve(item.profileDir));
      this.db.upsertDiscoveredProviderAccount(pendingLabel ? { ...item, label: pendingLabel } : item);
      if (pendingLabel) {
        this.pendingProfileLabels.delete(path.resolve(item.profileDir));
      }
    }
    // Prune stale cli-default accounts whose credentials disappeared on disk so dead accounts are not shown/picked
    for (const existing of this.db.listProviderAccounts()) {
      if (
        existing.source === "cli-default" &&
        existing.authType === "subscription" &&
        !existing.hasApiKey &&
        existing.profileDir &&
        !validProfileDirs.has(path.resolve(existing.profileDir))
      ) {
        this.db.deleteProviderAccount(existing.id);
      }
    }
    clearModelSyncCache();
    const accounts = this.db.listProviderAccounts();
    void refreshAccountsUsageLimits(accounts, { force: false }).catch(() => {});
    return accounts;
  }

  async getReadinessDiagnostics(options?: { forceRefresh?: boolean }): Promise<ReadinessDiagnosticsSummary> {
    const providers = await this.listProviders({ forceRefresh: Boolean(options?.forceRefresh) });
    const macStatus = this.macNodeHub.getStatus();
    let computerUseStatus: ComputerUseStatusData | null = null;
    try {
      const statusRes = await this.computerUse.execute({ action: "status" });
      if (statusRes.data) {
        computerUseStatus = JSON.parse(statusRes.data) as ComputerUseStatusData;
      }
    } catch {
      computerUseStatus = null;
    }
    return buildReadinessDiagnostics({
      db: this.db,
      workspaceManager: this.workspaceManager,
      providers,
      hostMode: this.mode,
      macNodeConnected: macStatus.connected,
      macNodeMode: macStatus.mode,
      computerUseStatus,
    });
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
            preferDeviceCode: modeOrOptions.preferDeviceCode,
          };

    const caps = getProviderCapabilities(providerId);
    if (opts.addNewAccount && !caps.supportsMultiAccountOAuth) {
      const existingOAuth = this.db
        .listProviderAccounts(providerId)
        .filter((acc) => acc.authType === "subscription");
      if (existingOAuth.length > 0) {
        return {
          ok: false,
          message: `${getProviderDescriptor(providerId)?.displayName ?? providerId} only supports one OAuth login session per host. Use an API Key if you want multiple isolated credentials.`,
        };
      }
    }

    let profileDir: string | null = null;
    if (opts.accountId) {
      const existing = this.db.listProviderAccounts(providerId).find((acc) => acc.id === opts.accountId);
      profileDir = existing?.profileDir ?? null;
    } else if (opts.addNewAccount && caps.supportsMultiAccountOAuth) {
      profileDir = allocateProviderProfileDir(providerId, randomUUID());
      if (providerId === "codex") {
        ensureCodexAuthOverlay(profileDir);
      }
      if (opts.label?.trim()) {
        pruneBoundedMap(this.pendingProfileLabels, 128);
        this.pendingProfileLabels.set(path.resolve(profileDir), opts.label.trim());
      }
    }

    const res = await this.providerAuthFlows.startSignInFlow(providerId, opts.mode, {
      profileDir,
      authMethodId: opts.authMethodId,
      preferDeviceCode: opts.preferDeviceCode,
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

    if (accountId && !targetAccount)
      return { ok: false, message: "Provider account was not found. No sign-out was attempted." };
    const auditTarget = targetAccount ? `account=${targetAccount.id}` : "scope=provider";
    const localOnly = targetAccount && targetAccount.authType !== "subscription";
    const profileDirs = Array.from(
      new Set(
        (targetAccount ? [targetAccount] : existingAccounts)
          .filter((acc) => acc.authType === "subscription" && acc.profileDir)
          .map((acc) => acc.profileDir as string),
      ),
    );
    let res: { ok: boolean; message: string };
    if (localOnly) {
      res = {
        ok: true,
        message: "Removed the saved SapBot account. Provider-side credentials were not revoked.",
      };
    } else if (profileDirs.length === 0) {
      res = await signOutProviderCli(providerId);
    } else {
      const results = [];
      for (const profileDir of profileDirs) {
        results.push(await signOutProviderCli(providerId, { profileDir }));
      }
      const failed = results.find((item) => !item.ok);
      if (failed && targetAccount) {
        res = failed;
      } else if (failed) {
        res = {
          ok: true,
          message: `${failed.message} Local SapBot credentials were still cleared.`,
        };
      } else {
        res = results[0] ?? { ok: true, message: `Signed out of ${providerId}.` };
      }
    }
    if (!res.ok) {
      clearModelSyncCache(providerId);
      this.db.appendAuditLog({
        actor: "Owner",
        category: "provider",
        action: "Sign Out Failed",
        detail: `${providerId} ${auditTarget}`,
      });
      return res;
    }

    if (targetAccount) {
      this.db.deleteProviderAccount(targetAccount.id);
      if (targetAccount.profileDir) {
        await this.#cleanupIsolatedProfileDir(targetAccount.profileDir);
      }
    } else {
      this.db.clearProviderApiKey(providerId);
      for (const acc of existingAccounts) {
        this.db.deleteProviderAccount(acc.id);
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
      detail: `${providerId} ${auditTarget}`,
    });
    return res;
  }

  async installCli(providerId: string): Promise<{ ok: boolean; output: string }> {
    const res = await installOrUpdateCliProvider(providerId);
    clearCommandVersionCache();
    clearModelSyncCache(providerId);
    return res;
  }

  async removeCli(providerId: string): Promise<{ ok: boolean; output: string }> {
    const res = await removeCliProvider(providerId);
    clearCommandVersionCache();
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
      reasoningEffort: input.reasoningEffort,
      systemPrompt: input.systemPrompt ?? "",
      mandatePolicy: input.mandatePolicy ?? "",
      systemPromptLocked: Boolean(input.systemPromptLocked),
      workspacePath,
      workspaceRelPath: this.workspaceManager.toPortableRelativePath(workspacePath),
      permissionMode: input.permissionMode,
      crossAgentActivityAccess: input.crossAgentActivityAccess,
      executionSandbox: input.executionSandbox,
      dailyBudgetUsd: input.dailyBudgetUsd,
      monthlyBudgetUsd: input.monthlyBudgetUsd,
      budgetWarnPercent: input.budgetWarnPercent,
      budgetHardStopEnabled: input.budgetHardStopEnabled,
      parentAgentId: input.parentAgentId,
      goals: input.goals,
      customCommand: input.customCommand ?? null,
      preferredAccountId: input.preferredAccountId ?? null,
      runtimePolicy: input.runtimePolicy,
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
    if (input.providerId !== undefined) {
      this.registry.getDescriptor(input.providerId, this.db.getServerSettings());
    }
    const previous = this.db.getAgent(input.id);
    const agent = this.db.updateAgent(input);
    if (previous && previous.permissionMode !== agent.permissionMode)
      this.db.appendAuditLog({
        actor: "Owner",
        category: "permission",
        action: "Agent Permission Mode Changed",
        detail: `${agent.name} (${agent.id}) ${previous.permissionMode} → ${agent.permissionMode}`,
      });
    if (isAutonomousPermissionMode(agent.permissionMode)) {
      this.interactions.resolvePendingPermissionsForAgent(agent.id, {
        approved: true,
        alwaysAllow: true,
      });
    }
    this.#sweepAndAuditGovernanceDrafts();
    this.emit({ type: "agent.upserted", agent });
    return agent;
  }

  deleteAgent(agentId: string): boolean {
    const existing = this.db.getAgent(agentId);
    const affectedChannelIds = existing
      ? this.db
          .listChannels()
          .filter((ch) => ch.ownerAgentId === agentId || ch.memberAgentIds.includes(agentId))
          .map((ch) => ch.id)
      : [];
    const affectedChildIds = existing
      ? this.db
          .listAgents()
          .filter((a) => a.parentAgentId === agentId)
          .map((a) => a.id)
      : [];
    this.abortAgent(agentId);
    this.toolEngine.clearAgentScope(agentId);
    this.turnRunner.clearAgentState(agentId);
    const ok = this.db.deleteAgent(agentId);
    if (ok) {
      this.#sweepAndAuditGovernanceDrafts();
      this.db.appendAuditLog({
        actor: "Owner",
        category: "permission",
        action: "Delete Agent",
        detail: `Deleted agent "${existing?.name ?? agentId}"`,
      });
      this.emit({ type: "agent.deleted", agentId });
      for (const childId of affectedChildIds) {
        const updatedChild = this.db.getAgent(childId);
        if (updatedChild) {
          this.emit({ type: "agent.upserted", agent: updatedChild });
        }
      }
      for (const channelId of affectedChannelIds) {
        const updatedChannel = this.db.getChannel(channelId);
        if (updatedChannel) {
          this.emit({ type: "channel.upserted", channel: updatedChannel });
        }
      }
    }
    return ok;
  }

  grantAgentToolPermission(agentId: string, toolName: string): boolean {
    const agent = this.db.getAgent(agentId);
    const cleaned = toolName.trim();
    if (!agent || !cleaned) return false;
    if (cleaned === "mac_node_shell" || cleaned === "create_agent" || cleaned === "save_api_key") {
      throw new Error(`Tool "${cleaned}" cannot be permanently allowlisted.`);
    }
    this.db.grantAgentToolPermission(agent.id, cleaned);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "permission",
      action: "Grant Always Allow Permission",
      detail: `Granted persistent "${cleaned}" permission to agent "${agent.name}" (${agent.id})`,
    });
    return true;
  }

  // ---- Agent Governance Proposal Drafts (Fail-Closed Workflow) ----

  #sweepAndAuditGovernanceDrafts(nowMs = Date.now()): void {
    const transitions = this.db.sweepPendingGovernanceDrafts(nowMs);
    for (const transition of transitions) {
      this.db.appendAuditLog({
        actor: "System",
        category: "security",
        action: transition.kind === "expired" ? "Governance Draft Expired" : "Governance Draft Invalidated",
        detail: `Draft ${transition.draft.id} for agent "${transition.draft.agentName}" (${transition.draft.agentId}) transitioned to ${transition.kind}: ${transition.draft.statusReason ?? ""}`,
      });
      this.emit({ type: "governance.draft.updated", draft: transition.draft });
    }
  }

  listGovernanceDrafts(agentId?: string, nowMs = Date.now()): AgentGovernanceDraft[] {
    this.#sweepAndAuditGovernanceDrafts(nowMs);
    return this.db.listGovernanceDrafts({ agentId });
  }

  proposeGovernanceDraft(input: {
    agentId: string;
    proposedByAgentId?: string | null;
    proposedByAgentName: string;
    sourceTool: AgentGovernanceDraftSource;
    mandatePolicy: string;
    systemPromptLocked: boolean;
    systemPrompt?: string;
    nonInteractive?: boolean;
    triggerOrigin?: MacNodeTriggerOrigin;
    ttlMs?: number;
  }): AgentGovernanceDraft {
    if (input.nonInteractive || (input.triggerOrigin && input.triggerOrigin !== "owner")) {
      this.db.appendAuditLog({
        actor: input.proposedByAgentName ? `Agent:${input.proposedByAgentName}` : "Agent",
        category: "security",
        action: "Governance Draft Proposal Blocked",
        detail: `Blocked governance draft proposal for agent "${input.agentId}" from non-interactive or non-owner turn (origin=${input.triggerOrigin ?? "unknown"}, nonInteractive=${Boolean(input.nonInteractive)}).`,
      });
      throw new Error(
        "Security guardrail: proposing Owner mandate policy or instruction lock requires an interactive Owner session.",
      );
    }

    const agent = this.db.getAgent(input.agentId);
    if (!agent) {
      throw new Error(`Target agent "${input.agentId}" does not exist.`);
    }

    const clippedMandate = input.mandatePolicy.trim().slice(0, 8_000);
    const lockRequested = Boolean(input.systemPromptLocked);
    if (!clippedMandate && !lockRequested) {
      throw new Error(
        "Governance draft proposal must include either a non-empty mandatePolicy or systemPromptLocked=true.",
      );
    }

    const clippedPrompt =
      input.systemPrompt !== undefined ? input.systemPrompt.slice(0, 16_000) : agent.systemPrompt;
    const createdAtMs = Date.now();
    const ttlMs =
      input.ttlMs !== undefined && Number.isFinite(input.ttlMs) && input.ttlMs > 0
        ? input.ttlMs
        : GOVERNANCE_DRAFT_TTL_MS;
    const draft = this.db.createGovernanceDraft({
      agent,
      proposedByAgentId: input.proposedByAgentId ?? null,
      proposedByAgentName: input.proposedByAgentName || "Agent",
      sourceTool: input.sourceTool,
      proposedMandatePolicy: clippedMandate,
      proposedSystemPromptLocked: lockRequested,
      proposedSystemPrompt: clippedPrompt,
      createdAt: new Date(createdAtMs).toISOString(),
      expiresAt: new Date(createdAtMs + ttlMs).toISOString(),
    });

    this.db.appendAuditLog({
      actor: input.proposedByAgentId ? `Agent:${input.proposedByAgentName}` : input.proposedByAgentName,
      category: "security",
      action: "Governance Draft Proposed",
      detail: `Saved pending draft ${draft.id} for agent "${agent.name}" (${agent.id}) via ${draft.sourceTool} [lock=${lockRequested}, mandateChars=${clippedMandate.length}, activeAgentLocked=${Boolean(agent.systemPromptLocked)}].`,
    });
    this.emit({ type: "governance.draft.updated", draft });
    return draft;
  }

  async resolveGovernanceDraft(input: {
    draftId: string;
    decision: "approve" | "reject";
    adminPin: string;
    reason?: string;
    interactiveUi?: boolean;
    nonInteractive?: boolean;
    triggerOrigin?: MacNodeTriggerOrigin;
    verifyAdminPin: (
      pin: string,
    ) => { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
    resolvedBy?: string;
  }): Promise<{ draft: AgentGovernanceDraft; agent: Agent | null }> {
    if (
      !input.interactiveUi ||
      input.nonInteractive ||
      (input.triggerOrigin && input.triggerOrigin !== "owner")
    ) {
      this.db.appendAuditLog({
        actor: input.resolvedBy ?? "Unknown",
        category: "security",
        action: "Governance Draft Activation Blocked",
        detail: `Blocked ${input.decision} on governance draft "${input.draftId}" because non-interactive/non-owner execution is forbidden (interactiveUi=${Boolean(input.interactiveUi)}, nonInteractive=${Boolean(input.nonInteractive)}, origin=${input.triggerOrigin ?? "unknown"}).`,
      });
      throw new Error(
        "Security guardrail: governance drafts can only be resolved interactively by the Owner in the UI.",
      );
    }

    const pinCheck = await input.verifyAdminPin(input.adminPin);
    if (!pinCheck.ok) {
      throw new Error(pinCheck.error || "Invalid Admin PIN.");
    }

    const nowMs = Date.now();
    this.#sweepAndAuditGovernanceDrafts(nowMs);

    const existing = this.db.getGovernanceDraft(input.draftId);
    if (!existing) {
      throw new Error(`Governance draft "${input.draftId}" does not exist.`);
    }
    if (existing.status !== "pending") {
      throw new Error(
        `Governance draft is no longer pending (current status: ${existing.status}${existing.statusReason ? ` — ${existing.statusReason}` : ""}).`,
      );
    }

    const targetAgent = this.db.getAgent(existing.agentId);
    if (
      !targetAgent ||
      computeAgentGovernanceProfileFingerprint(targetAgent) !== existing.profileFingerprint
    ) {
      this.#sweepAndAuditGovernanceDrafts(nowMs);
      throw new Error(
        "Governance draft was invalidated because the agent profile changed after creation; a new proposal is required.",
      );
    }

    const targetStatus = input.decision === "approve" ? "approved" : "rejected";
    const resolvedBy = input.resolvedBy?.trim() || "Owner";
    const consumed = this.db.consumePendingGovernanceDraft(
      existing.id,
      targetStatus,
      resolvedBy,
      input.reason ?? null,
      nowMs,
    );
    if (!consumed) {
      throw new Error("Governance draft has already been used or is no longer pending.");
    }

    let finalAgent: Agent | null = targetAgent;
    if (input.decision === "approve") {
      finalAgent = this.updateAgent({
        id: targetAgent.id,
        mandatePolicy: consumed.proposedMandatePolicy,
        systemPrompt: consumed.proposedSystemPrompt,
        systemPromptLocked: consumed.proposedSystemPromptLocked,
      });
      this.db.appendAuditLog({
        actor: resolvedBy,
        category: "security",
        action: "Governance Draft Approved & Applied",
        detail: `Approved single-use draft ${consumed.id} for agent "${targetAgent.name}" (${targetAgent.id}) [systemPromptLocked=${consumed.proposedSystemPromptLocked}, mandateChars=${consumed.proposedMandatePolicy.length}].`,
      });
    } else {
      this.db.appendAuditLog({
        actor: resolvedBy,
        category: "security",
        action: "Governance Draft Rejected",
        detail: `Rejected governance draft ${consumed.id} for agent "${targetAgent.name}" (${targetAgent.id})${consumed.statusReason ? `: ${consumed.statusReason}` : "."}`,
      });
    }

    this.emit({ type: "governance.draft.updated", draft: consumed });
    return { draft: consumed, agent: finalAgent };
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
    return this.threadService.listThreads(agentId);
  }

  clearThreadMessages(threadId: string): Thread {
    return this.threadService.clearThreadMessages(threadId);
  }

  createThread(agentId: string, title?: string): Thread {
    return this.threadService.createThread(agentId, title);
  }

  renameThread(threadId: string, title: string): Thread {
    return this.threadService.renameThread(threadId, title);
  }

  setThreadHidden(threadId: string, isHidden: boolean): Thread {
    return this.threadService.setThreadHidden(threadId, isHidden);
  }

  setThreadPinned(threadId: string, isPinned: boolean): Thread {
    return this.threadService.setThreadPinned(threadId, isPinned);
  }

  deleteThread(threadId: string): boolean {
    return this.threadService.deleteThread(threadId);
  }

  branchThread(threadId: string, upToMessageId?: string, title?: string): Thread {
    return this.threadService.branchThread(threadId, upToMessageId, title);
  }

  listThreadCheckpoints(threadId: string, limit = 100): TurnCheckpoint[] {
    return this.db.listThreadCheckpoints(threadId, limit);
  }

  previewCheckpoint(id: string) {
    return this.checkpoints.previewCheckpoint(id);
  }
  getCheckpointDiff(checkpointId: string, filePath?: string): Promise<CheckpointDiffResult> {
    return this.checkpoints.getCheckpointDiff(checkpointId, filePath);
  }
  async restoreCheckpoint(checkpointId: string, expectedTree?: string): Promise<RestoreCheckpointResult> {
    const result = await this.checkpoints.restoreCheckpoint(checkpointId, expectedTree);
    this.emit({ type: "checkpoint.updated", checkpoint: result.checkpoint });
    return result;
  }

  // ---- Subagent Git Worktrees UI & Operations ----

  async listAgentWorktrees(agentId: string): Promise<SubagentWorktreeSummary[]> {
    const agent = this.db.getAgent(agentId);
    if (!agent) return [];
    return await listSubagentWorktrees(agent.workspacePath);
  }

  async getAgentWorktreeDiff(agentId: string, branchName: string): Promise<SubagentWorktreeDiffResult> {
    const agent = this.db.getAgent(agentId);
    if (!agent) throw new Error(`Agent not found: "${agentId}"`);
    return await getSubagentWorktreeDiff(agent.workspacePath, branchName);
  }

  async mergeAgentWorktree(agentId: string, branchName: string): Promise<SubagentWorktreeMergeResult> {
    const agent = this.db.getAgent(agentId);
    if (!agent) throw new Error(`Agent not found: "${agentId}"`);
    const result = await mergeSubagentWorktree(agent.workspacePath, branchName);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "tool",
      action: result.merged ? "Merge Subagent Worktree" : "Subagent Worktree Merge Conflict",
      detail: `${agent.name}: ${result.message}`,
    });
    return result;
  }

  async discardAgentWorktree(agentId: string, branchName: string): Promise<boolean> {
    const agent = this.db.getAgent(agentId);
    if (!agent) return false;
    const ok = await discardSubagentWorktree(agent.workspacePath, branchName);
    if (ok) {
      this.db.appendAuditLog({
        actor: "Owner",
        category: "tool",
        action: "Discard Subagent Worktree",
        detail: `${agent.name}: Discarded worktree branch "${branchName}"`,
      });
    }
    return ok;
  }

  compactThread(threadId: string, keepRecentCount = 6, preserveCounter = false): Thread {
    return this.compactionAndReview.compactThread(threadId, keepRecentCount, preserveCounter);
  }

  listMessages(threadId: string, limit = 200): Message[] {
    const thread = this.db.getThread(threadId);
    if (thread && !this.turnRunner.hasActiveRun(thread.agentId)) {
      this.db.finalizeStaleStreamingMessages(threadId);
    }
    return this.db.listMessages(threadId, limit);
  }

  searchMessagesFts(
    agentId: string,
    query: string,
    options?: Parameters<SapBotDatabase["searchMessagesFts"]>[2],
  ) {
    return this.db.searchMessagesFts(agentId, query, options);
  }

  readMessageWindow(
    threadId: string,
    options?: { aroundMessageId?: string; before?: number; after?: number; limit?: number },
  ): Message[] {
    return this.db.readMessageWindow(threadId, options);
  }

  searchMemoriesFts(
    agentId: string,
    query: string,
    options?: {
      limit?: number;
      channelId?: string;
      threadId?: string;
      memoryType?: MemoryItem["memoryType"];
      includeExpired?: boolean;
      includeSuperseded?: boolean;
    },
  ) {
    return this.db.searchMemoriesFts(agentId, query, options);
  }

  searchMemoriesHybrid(agentId: string, query: string, options?: HybridMemorySearchOptions) {
    return this.db.searchMemoriesHybrid(agentId, query, {
      embeddingConfig: this.db.resolveEmbeddingProviderConfig(),
      ...options,
    });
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

  removeMessageAttachment(
    messageId: string,
    attachmentId: string,
  ): { updated: Message | null; deleted: boolean } {
    const existing = this.db.getMessage(messageId);
    const outcome = this.db.removeMessageAttachment(messageId, attachmentId);
    if (outcome.updated) {
      this.emit({ type: "message.completed", message: outcome.updated });
    } else if (outcome.deleted && existing) {
      const updatedThread = this.db.getThread(existing.threadId);
      if (updatedThread) {
        this.emit({ type: "thread.upserted", thread: updatedThread });
      }
    }
    return outcome;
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
    return this.turnRunner.listQueue(agentId);
  }

  cancelQueueItem(itemId: string): boolean {
    return this.turnRunner.cancelQueueItem(itemId);
  }

  updateQueueItem(itemId: string, prompt: string): QueueItem | null {
    return this.turnRunner.updateQueueItem(itemId, prompt);
  }

  reorderQueueItem(itemId: string, direction: "up" | "down"): boolean {
    return this.turnRunner.reorderQueueItem(itemId, direction);
  }

  steerQueueItemNow(itemId: string): Promise<boolean> {
    return this.turnRunner.steerQueueItemNow(itemId);
  }

  listPinnedMessagesForAgent(agentId: string): Array<Message & { threadTitle: string }> {
    return this.db.listPinnedMessagesForAgent(agentId);
  }

  stageTempAttachment(fileName: string, contentBase64: string, isText = false): Promise<AttachmentRef> {
    return this.turnRunner.stageTempAttachment(fileName, contentBase64, isText);
  }

  sendMessage(
    input: SendMessageInput,
    options?: { nonInteractive?: boolean; triggerOrigin?: MacNodeTriggerOrigin; trace?: DelegationTrace },
  ): Promise<SendMessageResult> {
    return this.turnRunner.sendMessage(input, options);
  }

  abortTurn(agentId: string, userMessageId: string) {
    return this.turnRunner.cancelTurn(agentId, userMessageId);
  }
  abortAgent(agentId: string): boolean {
    this.interactions.cancelAllForAgent(agentId);
    const abortedTurn = this.turnRunner.abortAgentRuns(agentId);
    const abortedWorkflow = this.routineWorkflows.abortWorkflowsForAgent(agentId);
    return abortedTurn || abortedWorkflow;
  }

  clearAgentError(agentId: string): Agent | null {
    return this.turnRunner.clearAgentError(agentId);
  }

  /** Runs a one-shot prompt against an agent and returns the assistant text (used by Channels, Workflows, Delegation, and Bridges). */
  runQuickPrompt(
    agentId: string,
    prompt: string,
    history: TurnHistoryEntry[] = [],
    overrides?: {
      overrideProviderId?: string | null;
      overrideModel?: string | null;
      threadId?: string;
      channelId?: string;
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
      checkpointRunKey?: string;
      historyKeepFullCount?: number;
      workspacePathOverride?: string;
      queuedAtMs?: number;
      onActivity?: () => void;
      onTextDelta?: (textDelta: string) => void;
      onStatusChange?: (status: { stage: "thinking" | "tool"; toolName?: string }) => void;
    },
  ): Promise<string> {
    return this.turnRunner.runQuickPrompt(agentId, prompt, history, overrides);
  }

  /**
   * Synchronously or asynchronously delegates a task from one agent to another agent
   * with strict cycle prevention, max depth (<= 2 hops), and deadlock-free execution.
   */
  delegateToAgent(input: DelegateToAgentInput): Promise<DelegateToAgentResult> {
    return this.turnRunner.delegateToAgent(input);
  }

  /** Asks an ephemeral side question using recent thread context without polluting thread history. */
  askSideQuestion(agentId: string, question: string, threadId?: string): Promise<string> {
    return this.turnRunner.askSideQuestion(agentId, question, threadId);
  }

  // ---- Workspace, Memories, Skills, Routines ----

  listFiles(agentId: string, subPath?: string): WorkspaceFileEntry[] {
    const agent = this.db.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent "${agentId}" not found`);
    }
    const trimmedSub = (subPath ?? "").trim().replace(/^\/+/, "");
    if (trimmedSub === "Shared" || trimmedSub.startsWith("Shared/")) {
      const innerSub = trimmedSub === "Shared" ? "" : trimmedSub.slice("Shared/".length);
      const sharedEntries = this.workspaceManager.listFiles(this.workspaceManager.sharedRoot, innerSub);
      return sharedEntries
        .filter((entry) => {
          const base = entry.name.toLowerCase();
          if (base === ".tmp-attachments" || base === ".env" || base.startsWith(".env.")) return false;
          if (!innerSub && (base === "data" || base === "sapbot.db" || base.endsWith(".vault-key"))) {
            return false;
          }
          return true;
        })
        .map((entry) => ({
          ...entry,
          relativePath: `Shared/${entry.relativePath.replace(/^\/+/, "")}`,
        }));
    }
    return this.workspaceManager.listFiles(agent.workspacePath, subPath);
  }

  private getConfiguredKnowledgeVaultRoot(): string | null {
    const raw = this.db.getKnowledgeSyncConfig().obsidianVaultPath?.trim();
    if (!raw) return null;
    const expanded = path.resolve(expandHome(raw));
    if (!existsSync(expanded)) return null;
    const resolved = realOrResolved(expanded);
    if (
      isProtectedSapBotSystemFile(resolved, this.workspaceManager.sharedRoot) ||
      isProtectedInternalPath(resolved, this.workspaceManager.sharedRoot) ||
      isWithinDir(resolved, path.join(this.workspaceManager.sharedRoot, "Data"))
    ) {
      return null;
    }
    return resolved;
  }

  readFilePreview(agentId: string, relativePath: string): WorkspaceFilePreview {
    const agent = this.db.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent "${agentId}" not found`);
    }
    const knowledgeVaultRoot = this.getConfiguredKnowledgeVaultRoot();
    const candidates = buildPreviewPathCandidates(relativePath);
    for (const candidate of candidates) {
      const normalized = candidate.replace(/^workspace:/i, "").trim();
      if (!normalized || normalized.includes("\0")) continue;
      const localPath = decodeFileUriIfSafe(normalized);
      if (localPath === null) {
        continue;
      }

      if (path.isAbsolute(localPath)) {
        const resolvedAbs = realOrResolved(localPath);
        if (
          isSensitiveEnvBasename(resolvedAbs) ||
          isProtectedSapBotSystemFile(resolvedAbs, this.workspaceManager.sharedRoot)
        ) {
          throw new Error(`Path "${relativePath}" is protected and cannot be previewed.`);
        }
        const rootsToCheck: Array<{
          root: string;
          skipInternalDataCheck?: boolean;
          isVault?: boolean;
        }> = [
          { root: agent.workspacePath },
          { root: this.workspaceManager.sharedRoot, skipInternalDataCheck: true },
          ...agent.allowedFolders.map((folder) => ({ root: folder })),
          ...(knowledgeVaultRoot ? [{ root: knowledgeVaultRoot, isVault: true }] : []),
        ];
        for (const entry of rootsToCheck) {
          if (!entry.root || !existsSync(entry.root)) continue;
          const rootReal = realOrResolved(entry.root);
          if (!isWithinDir(resolvedAbs, rootReal)) continue;
          if (
            entry.skipInternalDataCheck &&
            isProtectedInternalPath(resolvedAbs, this.workspaceManager.sharedRoot)
          ) {
            throw new Error(`Path "${relativePath}" is protected and cannot be previewed.`);
          }
          const rel = path.relative(rootReal, resolvedAbs);
          if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
            if (entry.isVault && isProtectedVaultRelativePath(rel)) {
              throw new Error(`Path "${relativePath}" is protected and cannot be previewed.`);
            }
            try {
              return this.workspaceManager.readFilePreview(rootReal, rel);
            } catch (absErr) {
              if (entry.isVault && isNotFoundFsError(absErr) && !path.extname(rel)) {
                const mdRel = `${rel}.md`;
                const mdAbs = realOrResolved(path.join(rootReal, mdRel));
                if (isWithinDir(mdAbs, rootReal) && existsSync(mdAbs)) {
                  return this.workspaceManager.readFilePreview(rootReal, mdRel);
                }
              }
              throw absErr;
            }
          }
        }
        const agentBase = path.basename(agent.workspacePath);
        const marker = `${path.sep}Agents${path.sep}${agentBase}${path.sep}`;
        const markerIdx = localPath.indexOf(marker);
        if (markerIdx !== -1) {
          const relInAgent = localPath.slice(markerIdx + marker.length);
          if (relInAgent) {
            return this.workspaceManager.readFilePreview(agent.workspacePath, relInAgent);
          }
        }
        const sharedMarker = `${path.sep}Shared${path.sep}`;
        const sharedIdx = localPath.indexOf(sharedMarker);
        if (sharedIdx !== -1 && existsSync(this.workspaceManager.sharedRoot)) {
          const relInShared = localPath.slice(sharedIdx + sharedMarker.length);
          if (relInShared) {
            return readSafeSharedPreview(
              this.workspaceManager,
              this.workspaceManager.sharedRoot,
              relInShared,
              relativePath,
            );
          }
        }
        continue;
      }

      const trimmedRel = localPath.replace(/^\.\//, "");
      if (isSensitiveEnvBasename(trimmedRel)) {
        throw new Error(`Path "${relativePath}" is protected and cannot be previewed.`);
      }
      if (trimmedRel.startsWith("Shared/") || trimmedRel.startsWith("Shared\\")) {
        const relInShared = trimmedRel.slice("Shared/".length);
        if (relInShared) {
          return readSafeSharedPreview(
            this.workspaceManager,
            this.workspaceManager.sharedRoot,
            relInShared,
            relativePath,
          );
        }
      }
      const agentBase = path.basename(agent.workspacePath);
      const agentsPrefix = `Agents/${agentBase}/`;
      if (trimmedRel.startsWith(agentsPrefix)) {
        return this.workspaceManager.readFilePreview(
          agent.workspacePath,
          trimmedRel.slice(agentsPrefix.length),
        );
      }
      try {
        return this.workspaceManager.readFilePreview(agent.workspacePath, trimmedRel);
      } catch (err) {
        if (!isNotFoundFsError(err)) {
          if (candidates.indexOf(candidate) < candidates.length - 1) {
            continue;
          }
          throw err;
        }
        // Smart fallback 1: direct check inside Shared/
        if (existsSync(this.workspaceManager.sharedRoot)) {
          try {
            return readSafeSharedPreview(
              this.workspaceManager,
              this.workspaceManager.sharedRoot,
              trimmedRel,
              relativePath,
            );
          } catch (sharedErr) {
            if (!isNotFoundFsError(sharedErr)) {
              throw sharedErr;
            }
          }
        }
        // Smart fallback 2: direct check inside agent.allowedFolders
        for (const folder of agent.allowedFolders) {
          if (!folder || !existsSync(folder)) continue;
          try {
            return this.workspaceManager.readFilePreview(folder, trimmedRel);
          } catch (folderErr) {
            if (!isNotFoundFsError(folderErr)) {
              throw folderErr;
            }
          }
        }
        // Smart fallback 2b: direct check inside configured Obsidian/SapBrain knowledge vault
        if (knowledgeVaultRoot) {
          for (const vaultRel of buildVaultRelativeCandidates(trimmedRel, knowledgeVaultRoot)) {
            if (isProtectedVaultRelativePath(vaultRel) || isSensitiveEnvBasename(vaultRel)) {
              throw new Error(`Path "${relativePath}" is protected and cannot be previewed.`);
            }
            const candidateAbs = realOrResolved(path.join(knowledgeVaultRoot, vaultRel));
            const canonicalVaultRel = path.relative(knowledgeVaultRoot, candidateAbs);
            if (
              isSensitiveEnvBasename(candidateAbs) ||
              isProtectedSapBotSystemFile(candidateAbs, this.workspaceManager.sharedRoot) ||
              (isWithinDir(candidateAbs, knowledgeVaultRoot) &&
                isProtectedVaultRelativePath(canonicalVaultRel))
            ) {
              throw new Error(`Path "${relativePath}" is protected and cannot be previewed.`);
            }
            try {
              return this.workspaceManager.readFilePreview(knowledgeVaultRoot, vaultRel);
            } catch (vaultErr) {
              if (!isNotFoundFsError(vaultErr)) {
                throw vaultErr;
              }
            }
          }
        }
        // Smart fallback 3: bounded recursive search across agent workspace, Shared/, allowedFolders, and knowledge vault
        const searchedRoots: Array<{ root: string; isShared: boolean; isVault?: boolean }> = [
          { root: agent.workspacePath, isShared: false },
          { root: this.workspaceManager.sharedRoot, isShared: true },
          ...agent.allowedFolders.map((folder) => ({ root: folder, isShared: false })),
          ...(knowledgeVaultRoot ? [{ root: knowledgeVaultRoot, isShared: false, isVault: true }] : []),
        ];
        const bestMatch = findBestWorkspacePreviewMatch(
          searchedRoots,
          trimmedRel,
          this.workspaceManager.sharedRoot,
        );
        if (bestMatch) {
          if (bestMatch.isShared) {
            return readSafeSharedPreview(
              this.workspaceManager,
              bestMatch.root,
              bestMatch.relPath,
              relativePath,
            );
          }
          return this.workspaceManager.readFilePreview(bestMatch.root, bestMatch.relPath);
        }
        if (candidates.indexOf(candidate) < candidates.length - 1) {
          continue;
        }
        throw new Error(`File "${relativePath}" was not found in this workspace or Shared folder.`);
      }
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
    return this.workspaceManager.listSkills(agent.workspacePath).filter((skill) => {
      const slug = skill.slug || path.basename(path.dirname(skill.path));
      return this.db.isCapabilityAllowedForAgent("skill", slug, agentId).allowed;
    });
  }

  listAllSkills(options?: { includeArchived?: boolean }): SkillSummary[] {
    const agentWorkspaces = this.db.listAgents().map((agent) => agent.workspacePath);
    return this.workspaceManager.listAllSkills(agentWorkspaces, options);
  }

  listSkillOverlapPairs(): SkillOverlapPair[] {
    return listSkillOverlapPairs({ db: this.db, workspaceManager: this.workspaceManager });
  }

  previewSkillMerge(leftPath: string, rightPath: string): SkillMergePreview {
    return previewSkillMerge({
      db: this.db,
      workspaceManager: this.workspaceManager,
      leftPath,
      rightPath,
    });
  }

  confirmSkillMerge(input: ConfirmSkillMergeInput): SkillMergePreview {
    const preview = confirmSkillMerge({
      db: this.db,
      workspaceManager: this.workspaceManager,
      input,
    });
    this.syncAllAgentSkillFolders();
    this.db.appendAuditLog({
      actor: "Owner",
      category: "tool",
      action: "Skill Review Archive",
      detail: `Kept ${preview.keepName}; archived ${preview.archiveName}`,
    });
    return preview;
  }

  private syncAllAgentSkillFolders(targetAgentId?: string): void {
    const agents = targetAgentId
      ? [this.db.getAgent(targetAgentId)].filter((a): a is Agent => Boolean(a))
      : this.db.listAgents();
    for (const agent of agents) {
      try {
        this.workspaceManager.syncSkillsToAgentsFolder(agent.workspacePath);
      } catch {
        // Best-effort CLI .agents/skills sync
      }
    }
  }

  listMemories(agentId: string): MemoryItem[] {
    return this.db.listMemories(agentId);
  }

  createMemory(input: CreateMemoryInput): MemoryItem {
    const item = this.db.createMemory(input);
    this.emit({ type: "memory.updated", agentId: item.agentId });
    // Opportunistically upgrade to a remote provider embedding in the background if configured
    const embConfig = this.db.resolveEmbeddingProviderConfig();
    if (embConfig.openaiApiKey || embConfig.geminiApiKey || embConfig.ollamaBaseUrl) {
      void ensureMemoryEmbedding(this.db, item, embConfig).catch(() => {});
    }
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

  shareMemory(input: ShareMemoryInput, actor = "Owner"): MemoryItem {
    const item = this.db.shareMemory(input);
    this.db.appendAuditLog({
      actor,
      category: "permission",
      action: "Share Memory",
      detail: `Shared memory ${item.id} (scope=${item.scope ?? "private"}, channels=${(item.sharedWithChannels ?? []).length}, agents=${(item.sharedWithAgents ?? []).length})`,
    });
    this.emit({ type: "memory.updated", agentId: item.agentId });
    return item;
  }

  revokeMemoryShare(input: RevokeMemoryShareInput, actor = "Owner"): MemoryItem {
    const item = this.db.revokeMemoryShare(input);
    this.db.appendAuditLog({
      actor,
      category: "permission",
      action: "Revoke Memory Share",
      detail: `Revoked share on memory ${item.id} (scope=${item.scope ?? "private"}, channels=${(item.sharedWithChannels ?? []).length}, agents=${(item.sharedWithAgents ?? []).length})`,
    });
    this.emit({ type: "memory.updated", agentId: item.agentId });
    return item;
  }

  previewMemoryAccess(memoryId: string): MemoryAccessPreview | null {
    return this.db.previewMemoryAccess(memoryId);
  }

  previewMemoryCorrectionImpact(input: MemoryCorrectionPreviewInput): MemoryCorrectionImpactPreview {
    return runMemoryCorrectionImpactPreview(this.db, input);
  }

  applyMemoryCorrectionWithScope(
    input: MemoryCorrectionApplyInput,
    actor = "Owner",
  ): MemoryCorrectionApplyResult {
    const result = runMemoryCorrectionWithScope(this.db, input);
    if (result.applied && result.createdMemory) {
      this.db.appendAuditLog({
        actor,
        category: "permission",
        action: "Apply Memory Correction",
        detail: `Applied scoped memory correction (${result.mode}) for agent ${input.agentId}; created=${result.createdMemory.id}, superseded=${result.supersededMemoryIds.length}`,
      });
      this.emit({ type: "memory.updated", agentId: input.agentId });
    }
    return result;
  }

  listRoutines(agentId: string): RoutineItem[] {
    return this.routineWorkflows.listRoutines(agentId);
  }

  createRoutine(input: CreateRoutineInput): RoutineItem {
    return this.routineWorkflows.createRoutine(input);
  }

  toggleRoutine(routineId: string, enabled: boolean): RoutineItem | null {
    return this.routineWorkflows.toggleRoutine(routineId, enabled);
  }

  updateRoutine(input: UpdateRoutineInput): RoutineItem {
    return this.routineWorkflows.updateRoutine(input);
  }

  deleteRoutine(routineId: string): boolean {
    return this.routineWorkflows.deleteRoutine(routineId);
  }

  runRoutineNow(routineId: string): Promise<RoutineItem | null> {
    return this.routineWorkflows.runRoutineNow(routineId);
  }

  previewRoutineImpact(routineId: string): RoutineImpactPreview | null {
    return this.routineWorkflows.previewRoutineImpact(routineId, this.mode);
  }

  previewRoutineImpactDraft(input: PreviewRoutineImpactDraftInput): RoutineImpactPreview {
    return this.routineWorkflows.previewRoutineImpactDraft(input, this.mode);
  }

  getAutomationHealthSummary(): AutomationHealthSummary {
    return this.routineWorkflows.getAutomationHealthSummary();
  }

  getKnowledgeArchitectureSummary(): KnowledgeArchitectureSummary {
    return getKnowledgeArchitectureSummary({
      db: this.db,
      agentDataDb: this.agentDataDb,
      workspaceManager: this.workspaceManager,
    });
  }

  updateKnowledgeSyncConfig(patch: UpdateKnowledgeSyncConfigInput): KnowledgeSyncConfig {
    return updateKnowledgeSyncGovernanceConfig(this.db, this.workspaceManager, patch);
  }

  scanAndSyncKnowledgeVault(): KnowledgeSyncScanResult {
    return scanAndSyncKnowledgeVault(this.db, this.workspaceManager);
  }

  resolveKnowledgeConflict(input: ResolveKnowledgeConflictInput): KnowledgeSyncConflict | null {
    return resolveKnowledgeConflict(this.db, this.workspaceManager, input);
  }

  getKnowledgeRagStatus(): KnowledgeRagStatus {
    return getKnowledgeRagStatus({
      db: this.db,
      workspaceManager: this.workspaceManager,
    });
  }

  reindexKnowledgeBase(options?: { force?: boolean }): Promise<KnowledgeRagIndexResult> {
    return reindexKnowledgeBase({
      db: this.db,
      workspaceManager: this.workspaceManager,
      force: options?.force,
      embeddingConfig: this.db.resolveEmbeddingProviderConfig(),
    });
  }

  searchKnowledgeBase(
    query: string,
    options?: { limit?: number; sourceKind?: KnowledgeSourceKind; autoIndex?: boolean },
  ): Promise<KnowledgeSearchHit[]> {
    return searchKnowledgeBase({
      db: this.db,
      workspaceManager: this.workspaceManager,
      query,
      limit: options?.limit,
      sourceKind: options?.sourceKind,
      autoIndex: options?.autoIndex,
      embeddingConfig: this.db.resolveEmbeddingProviderConfig(),
    });
  }

  async drainOutboundDeliveries(now: Date = new Date()): Promise<number> {
    const count = await this.bridgeIngress.drainOutboundDeliveries(now);
    await this.routineWorkflows.reconcileDeliveries();
    return count;
  }

  deliverOrEnqueueOutbound(input: {
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    signal?: AbortSignal;
  }): Promise<{ deliveredImmediately: boolean; deliveryId?: string }> {
    return this.bridgeIngress.deliverOrEnqueueOutbound(input);
  }

  tickScheduledWorkflows(now: Date = new Date()): Promise<number> {
    return this.routineWorkflows.tickScheduledWorkflows(now);
  }

  exportRoutinesIcsCalendar(agentId?: string): string {
    return this.routineWorkflows.exportRoutinesIcsCalendar(agentId);
  }

  listRoutineFlowLinks(routineId?: string): RoutineFlowLink[] {
    return this.routineWorkflows.listRoutineFlowLinks(routineId);
  }

  createRoutineFlowLink(input: CreateRoutineFlowLinkInput): RoutineFlowLink {
    return this.routineWorkflows.createRoutineFlowLink(input);
  }

  deleteRoutineFlowLink(id: string): boolean {
    return this.routineWorkflows.deleteRoutineFlowLink(id);
  }

  listAgentWaits(agentId?: string): AgentWait[] {
    return this.routineWorkflows.listAgentWaits(agentId);
  }

  createAgentWait(input: CreateAgentWaitInput): AgentWait {
    return this.routineWorkflows.createAgentWait(input);
  }

  closeAgentWait(id: string, status: "closed" | "cancelled" = "closed"): AgentWait | null {
    return this.routineWorkflows.closeAgentWait(id, status);
  }

  recoverOpenAgentWaits(): AgentWait[] {
    return this.routineWorkflows.recoverOpenAgentWaits();
  }

  expireStaleAgentWaits(now?: Date, maxAgeMs?: number): AgentWait[] {
    return this.routineWorkflows.expireStaleAgentWaits(now, maxAgeMs);
  }

  // ---- MCP Servers & Tools ----

  private enrichMcpServer(server: McpServer): McpServer {
    return redactMcpServerSecrets(this.mcpOAuth.annotateServer(server));
  }

  listMcpServers(): McpServer[] {
    return this.db.listMcpServers().map((server) => this.enrichMcpServer(server));
  }

  async createMcpServer(input: CreateMcpServerInput): Promise<McpServer> {
    const created = this.db.createMcpServer(input);
    const safeCreated = this.enrichMcpServer(created);
    this.emit({ type: "mcp.updated", server: safeCreated });
    if (created.enabled) {
      return (await this.probeMcpServer(created.id)) ?? safeCreated;
    }
    return safeCreated;
  }

  async updateMcpServer(input: UpdateMcpServerInput): Promise<McpServer | null> {
    const updated = this.db.updateMcpServer(input);
    if (!updated) return null;
    this.mcpManager.evictServer(updated.id);
    const safeUpdated = this.enrichMcpServer(updated);
    this.emit({ type: "mcp.updated", server: safeUpdated });
    if (updated.enabled) {
      return (await this.probeMcpServer(updated.id)) ?? safeUpdated;
    }
    return safeUpdated;
  }

  async toggleMcpServer(id: string, enabled: boolean): Promise<McpServer | null> {
    const updated = this.db.toggleMcpServer(id, enabled);
    if (!updated) return null;
    if (!enabled) {
      this.mcpManager.evictServer(id);
    }
    const safeUpdated = this.enrichMcpServer(updated);
    this.emit({ type: "mcp.updated", server: safeUpdated });
    if (enabled) {
      return this.probeMcpServer(id);
    }
    return safeUpdated;
  }

  async probeMcpServer(id: string): Promise<McpServer | null> {
    const srv = this.db.getMcpServer(id);
    if (!srv) return null;
    const probe = await this.mcpManager.probeServer(srv);
    if (this.disposed) return null;
    const updated = this.db.updateMcpServerProbe(id, probe.status, probe.tools, probe.error);
    if (updated) {
      const safeUpdated = this.enrichMcpServer(updated);
      this.emit({ type: "mcp.updated", server: safeUpdated });
      return safeUpdated;
    }
    return null;
  }

  deleteMcpServer(id: string): boolean {
    this.mcpManager.evictServer(id);
    this.mcpOAuth.disconnectServer(id);
    return this.db.deleteMcpServer(id);
  }

  async startMcpOAuth(input: StartMcpOAuthInput): Promise<McpOAuthFlowState> {
    const srv = this.db.getMcpServer(input.serverId);
    if (!srv) {
      throw new Error(`MCP server "${input.serverId}" not found`);
    }
    return this.mcpOAuth.startFlow({
      server: srv,
      redirectUri: input.redirectUri,
      clientName: input.clientName,
    });
  }

  getMcpOAuthFlow(flowId: string): McpOAuthFlowState | null {
    return this.mcpOAuth.getFlowState(flowId);
  }

  cancelMcpOAuth(flowId: string): McpOAuthFlowState | null {
    return this.mcpOAuth.cancelFlow(flowId);
  }

  async completeMcpOAuth(
    input: CompleteMcpOAuthInput,
  ): Promise<{ flow: McpOAuthFlowState; server: McpServer | null }> {
    const flow = await this.mcpOAuth.completeFlow(input);
    const existing = this.db.getMcpServer(flow.serverId);
    if (existing && !existing.enabled) {
      this.db.toggleMcpServer(flow.serverId, true);
    }
    const updatedServer = await this.probeMcpServer(flow.serverId);
    return { flow, server: updatedServer };
  }

  toggleMcpServerTool(serverId: string, toolName: string, enabled: boolean): McpServer | null {
    const updated = this.db.toggleMcpServerTool(serverId, toolName, enabled);
    if (!updated) return null;
    const safeUpdated = this.enrichMcpServer(updated);
    this.emit({ type: "mcp.updated", server: safeUpdated });
    return safeUpdated;
  }

  async searchOfficialMcpRegistry(params: { query?: string; limit?: number; cursor?: string }) {
    return searchOfficialMcpRegistry(params);
  }

  async disconnectMcpOAuth(serverId: string): Promise<McpServer | null> {
    this.mcpOAuth.disconnectServer(serverId);
    this.mcpManager.evictServer(serverId);
    const existing = this.db.getMcpServer(serverId);
    if (!existing) return null;
    if (existing.enabled) {
      return this.probeMcpServer(serverId);
    }
    const safe = this.enrichMcpServer(existing);
    this.emit({ type: "mcp.updated", server: safe });
    return safe;
  }

  async callMcpTool(input: CallMcpToolInput): Promise<{ content: string; isError: boolean }> {
    const srv = this.db.getMcpServer(input.serverId);
    if (!srv) throw new Error(`MCP server "${input.serverId}" not found`);
    return this.mcpManager.callTool(srv, input.toolName, input.argumentsJson);
  }

  async listCapabilityCatalog(): Promise<CapabilityCatalogItem[]> {
    const providers = await this.listProviders({ forceRefresh: false }).catch(() => undefined);
    return buildCapabilityCatalogSummary({
      db: this.db,
      workspaceManager: this.workspaceManager,
      providers,
    });
  }

  upsertCapabilityGovernance(input: UpsertCapabilityGovernanceInput): CapabilityGovernanceRecord {
    const saved = this.db.upsertCapabilityGovernance(input);
    this.db.appendAuditLog({
      actor: "Owner",
      category: "permission",
      action: "Update Capability Governance",
      detail: `${saved.kind}:${saved.key} enabled=${saved.enabled} verification=${saved.verificationStatus} allowedAgents=${saved.allowedAgentIds.length || "all"}`,
    });
    return saved;
  }

  deleteCapabilityGovernance(kind: CapabilityKind, key: string): boolean {
    const deleted = this.db.deleteCapabilityGovernance(kind, key);
    if (deleted) {
      this.db.appendAuditLog({
        actor: "Owner",
        category: "permission",
        action: "Delete Capability Governance",
        detail: `${kind}:${key}`,
      });
    }
    return deleted;
  }

  // ---- Multi-Agent Shared Channels, Mailbox & Shared KV ----

  listChannels(): Channel[] {
    return this.channelDispatch.listChannels();
  }

  createChannel(input: CreateChannelInput): Channel {
    return this.channelDispatch.createChannel(input);
  }

  updateChannel(input: UpdateChannelInput): Channel {
    return this.channelDispatch.updateChannel(input);
  }

  deleteChannel(channelId: string): boolean {
    this.channelDispatch.stopChannelDispatch(channelId);
    return this.channelDispatch.deleteChannel(channelId);
  }

  clearChannelMessages(channelId: string): boolean {
    this.channelDispatch.stopChannelDispatch(channelId);
    return this.channelDispatch.clearChannelMessages(channelId);
  }

  compactChannel(channelId: string, keepRecentCount = 8): Channel {
    return this.compactionAndReview.compactChannel(channelId, keepRecentCount);
  }

  stopChannelDispatch(channelId: string, processId?: string): number {
    return this.channelDispatch.stopChannelDispatch(channelId, processId);
  }

  listChannelMessages(channelId: string, limit = 200, before?: string): ChannelMessage[] {
    return this.db.listChannelMessages(channelId, limit, { includeArchive: true, before });
  }

  toggleChannelMessageReaction(messageId: string, emoji: string, actor = "user"): ChannelMessage | null {
    return this.channelDispatch.toggleChannelMessageReaction(messageId, emoji, actor);
  }

  editChannelMessage(messageId: string, content: string): ChannelMessage | null {
    return this.channelDispatch.editChannelMessage(messageId, content);
  }

  deleteChannelMessage(messageId: string): boolean {
    return this.channelDispatch.deleteChannelMessage(messageId);
  }

  toggleChannelMessagePin(messageId: string): ChannelMessage | null {
    return this.channelDispatch.toggleChannelMessagePin(messageId);
  }

  listPinnedChannelMessages(channelId: string, limit = 50): ChannelMessage[] {
    return this.channelDispatch.listPinnedChannelMessages(channelId, limit);
  }

  searchChannelMessages(channelId: string, query: string, limit = 40) {
    return this.channelDispatch.searchChannelMessages(channelId, query, limit);
  }

  readChannelMessageWindow(
    channelId: string,
    aroundMessageId: string,
    before = 15,
    after = 15,
  ): ChannelMessage[] {
    return this.channelDispatch.readChannelMessageWindow(channelId, aroundMessageId, before, after);
  }

  markChannelRead(channelId: string, timestamp?: string, through?: string): Channel | null {
    return this.channelDispatch.markChannelRead(channelId, timestamp, through);
  }

  exportChannelMarkdown(channelId: string): { fileName: string; markdown: string } {
    return this.channelDispatch.exportChannelMarkdown(channelId);
  }

  regenerateChannelMessage(
    messageId: string,
    options?: { nonInteractive?: boolean; ownerAuthenticated?: boolean },
  ): Promise<{ regenerated: boolean; channelId: string; agentId: string } | null> {
    return this.channelDispatch.regenerateChannelMessage(messageId, options);
  }

  sendChannelMessage(
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean; ownerAuthenticated?: boolean },
  ): Promise<ChannelMessage> {
    return this.channelDispatch.sendChannelMessage(input, options);
  }

  listAgentMail(toAgentId?: string): AgentMailItem[] {
    return this.channelDispatch.listAgentMail(toAgentId);
  }

  sendAgentMail(
    input: SendAgentMailInput,
    options?: { triggerOrigin?: MacNodeTriggerOrigin; trace?: DelegationTrace },
  ): Promise<AgentMailItem> {
    return this.channelDispatch.sendAgentMail(input, options);
  }

  listSharedKv(namespace?: string): SharedKvItem[] {
    return this.channelDispatch.listSharedKv(namespace);
  }

  setSharedKv(input: SetSharedKvInput): SharedKvItem {
    return this.channelDispatch.setSharedKv(input);
  }

  deleteSharedKv(namespace: string, key: string): boolean {
    return this.channelDispatch.deleteSharedKv(namespace, key);
  }

  // ---- Webhooks & Multi-Step Workflows ----

  listWebhooks(): WebhookRoute[] {
    return this.routineWorkflows.listWebhooks();
  }

  createWebhook(input: CreateWebhookInput): WebhookRoute {
    return this.routineWorkflows.createWebhook(input);
  }

  deleteWebhook(id: string): boolean {
    return this.routineWorkflows.deleteWebhook(id);
  }

  sendChannelMessageAndCollectReplies(
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean; ownerAuthenticated?: boolean },
  ): Promise<ChannelMessage[]> {
    return this.channelDispatch.sendChannelMessageAndCollectReplies(input, options);
  }

  triggerWebhookBySlug(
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
    return this.routineWorkflows.triggerWebhookBySlug(slug, providedSecret, payloadText, verification);
  }

  handlePublicBridgeWebhook(
    bridgeId: string,
    opts: {
      method: string;
      query: URLSearchParams;
      headers: Record<string, string | string[] | undefined>;
      rawBody: string;
    },
  ): Promise<{ status: number; body: unknown; rawText?: string }> {
    return this.bridgeManager.handleInboundWebhook(bridgeId, opts);
  }

  listWorkflows(): Workflow[] {
    return this.routineWorkflows.listWorkflows();
  }

  createWorkflow(input: CreateWorkflowInput): Workflow {
    return this.routineWorkflows.createWorkflow(input);
  }

  updateWorkflow(input: UpdateWorkflowInput): Workflow | null {
    return this.routineWorkflows.updateWorkflow(input);
  }

  deleteWorkflow(id: string): boolean {
    return this.routineWorkflows.deleteWorkflow(id);
  }

  listWorkflowRuns(workflowId?: string): WorkflowRun[] {
    return this.routineWorkflows.listWorkflowRuns(workflowId);
  }

  runWorkflow(
    workflowId: string,
    initialInput: string,
    triggeredBy: "manual" | "schedule" | "webhook" = "manual",
    trigger?: { triggerNodeId: string; scheduleSlot: string },
  ): Promise<WorkflowRun> {
    return this.routineWorkflows.runWorkflow(workflowId, initialInput, triggeredBy, trigger);
  }

  resumeWorkflowRun(
    runId: string,
    options?: Parameters<RoutineWorkflowService["resumeWorkflowRun"]>[1],
  ): Promise<WorkflowRun> {
    return this.routineWorkflows.resumeWorkflowRun(runId, options);
  }

  resolveWorkflowApproval(runId: string, input: ResolveWorkflowApprovalInput): Promise<WorkflowRun> {
    return this.routineWorkflows.resolveWorkflowApproval(runId, input);
  }

  // ---- Event-Driven Heartbeats & Anti-Stall Watchdog ----

  listEventTriggers(eventType?: HeartbeatEventType): EventTrigger[] {
    return this.heartbeats.listTriggers(eventType);
  }

  createEventTrigger(input: CreateEventTriggerInput): EventTrigger {
    return this.heartbeats.createTrigger(input);
  }

  updateEventTrigger(input: UpdateEventTriggerInput): EventTrigger | null {
    return this.heartbeats.updateTrigger(input);
  }

  deleteEventTrigger(id: string): boolean {
    return this.heartbeats.deleteTrigger(id);
  }

  listHeartbeatEvents(limit = 100, eventType?: HeartbeatEventType): HeartbeatEvent[] {
    return this.heartbeats.listEvents(limit, eventType);
  }

  emitHeartbeatEvent(
    eventType: HeartbeatEventType,
    input: { sourceId: string; summary: string; payload?: Record<string, unknown>; now?: Date },
  ): Promise<HeartbeatEvent[]> {
    return this.heartbeats.emitEvent(eventType, input);
  }

  listWatchdogAlerts(options?: { includeResolved?: boolean; limit?: number }): WatchdogAlert[] {
    return this.heartbeats.listWatchdogAlerts(options);
  }

  runWatchdogSweep(
    now?: Date,
    options?: { workflowStallThresholdMs?: number; turnStallThresholdMs?: number },
  ): Promise<WatchdogSweepResult> {
    return this.heartbeats.runWatchdogSweep(now, options);
  }

  // ---- Messaging Bridges (Telegram / Discord / Slack / WhatsApp) ----

  handleIncomingBridgeMessage(incoming: {
    bridge: MessagingBridge;
    senderName: string;
    chatId: string;
    text: string;
    attachments?: IncomingBridgeAttachment[];
    callbackData?: string;
  }): Promise<string | null> {
    return this.bridgeIngress.handleIncomingBridgeMessage(incoming);
  }

  // ---- Notification Center Inbox, DND, Escalation & Mobile Push ----

  listNotifications(options?: {
    limit?: number;
    unreadOnly?: boolean;
    category?: NotificationCategory;
  }): NotificationInboxSummary {
    return {
      items: this.db.notifications.listNotifications(options),
      unreadCount: this.db.notifications.countUnread(),
      preferences: this.db.notifications.getPreferences(),
      registeredDevices: this.db.notifications.listPushTokens(true).length,
    };
  }

  markNotificationRead(id: string): NotificationInboxItem | null {
    return this.db.notifications.markRead(id);
  }

  markAllNotificationsRead(): number {
    return this.db.notifications.markAllRead();
  }

  getNotificationPreferences(): NotificationPreferences {
    return this.db.notifications.getPreferences();
  }

  updateNotificationPreferences(patch: UpdateNotificationPreferencesInput): NotificationPreferences {
    return this.db.notifications.updatePreferences(patch);
  }

  registerPushToken(input: RegisterPushTokenInput): PushDeviceToken {
    return this.db.notifications.registerPushToken(input);
  }

  unregisterPushToken(expoPushToken: string): boolean {
    return this.db.notifications.unregisterPushToken(expoPushToken);
  }

  private approvalCheckInFlight = false;

  async checkApprovalEscalations(now?: Date): Promise<{ escalatedCount: number }> {
    if (this.approvalCheckInFlight) return { escalatedCount: 0 };
    this.approvalCheckInFlight = true;
    try {
      return await this.notificationService.checkPendingApprovalEscalations(now);
    } finally {
      this.approvalCheckInFlight = false;
    }
  }

  // ---- Proactive Daily Brief / Chief-of-Staff ----

  getDailyBriefConfig(): DailyBriefConfig {
    return this.db.dailyBriefs.getConfig();
  }

  updateDailyBriefConfig(patch: UpdateDailyBriefConfigInput): DailyBriefConfig {
    return this.db.dailyBriefs.updateConfig(patch);
  }

  listDailyBriefs(limit = 20): DailyBriefRecord[] {
    return this.db.dailyBriefs.listBriefs(limit);
  }

  getDailyBrief(id: string): DailyBriefRecord | null {
    return this.db.dailyBriefs.getBrief(id);
  }

  deleteDailyBrief(id: string): boolean {
    return this.db.dailyBriefs.deleteBrief(id);
  }

  generateDailyBrief(input?: Partial<GenerateDailyBriefInput> & { now?: Date }): Promise<DailyBriefRecord> {
    return this.dailyBriefService.generateBrief(input);
  }

  generateDeltaDailyBrief(options?: { now?: Date; requireDailyProof?: boolean; language?: "en" | "id" }) {
    return this.dailyBriefService.generateDeltaBrief(options);
  }

  checkScheduledDailyBrief(now?: Date): Promise<DailyBriefRecord | null> {
    return this.dailyBriefService.checkScheduledBrief(now);
  }

  // ---- Sub-Second Realtime Voice Sessions & Barge-In ----

  startRealtimeVoiceSession(input: StartRealtimeVoiceSessionInput): RealtimeVoiceSession {
    return this.realtimeVoice.startSession(input);
  }

  listRealtimeVoiceSessions(): RealtimeVoiceSession[] {
    return this.realtimeVoice.listSessions();
  }

  getRealtimeVoiceSession(sessionId: string): RealtimeVoiceSession | null {
    return this.realtimeVoice.getSession(sessionId);
  }

  triggerVoiceBargeIn(sessionId: string): RealtimeVoiceSession | null {
    return this.realtimeVoice.triggerBargeIn(sessionId);
  }

  closeRealtimeVoiceSession(sessionId: string): boolean {
    return this.realtimeVoice.closeSession(sessionId);
  }

  // ---- A2A Protocol & ~/.sapbot/plugins User Plugin Loader ----

  handleA2AJsonRpc(raw: unknown, context?: { baseUrl?: string }): Promise<JsonRpcResponse> {
    return this.a2a.handleJsonRpc(raw, context);
  }

  listUserPlugins(): UserPluginSnapshot {
    return this.userPlugins.getSnapshot();
  }

  reloadUserPlugins(): UserPluginSnapshot {
    return this.userPlugins.reload();
  }

  // ---- Swarm Mode (/swarm) ----

  listSwarmSessions(limit = 30): SwarmSession[] {
    return this.db.swarms.listSwarmSessions(limit);
  }

  countSwarmSessions(): number {
    return this.db.swarms.countSwarmSessions();
  }

  getSwarmDetail(swarmId: string): SwarmSessionDetail | null {
    return this.db.swarms.getSwarmDetail(swarmId);
  }

  launchSwarm(input: LaunchSwarmInput, options?: { awaitCompletion?: boolean }): Promise<SwarmSessionDetail> {
    return this.swarmService.launchSwarm(input, options);
  }

  postSwarmBoardMessage(swarmId: string, author: string, content: string): SwarmBoardMessage {
    return this.db.swarms.postBoardMessage(swarmId, author, content);
  }

  cancelSwarm(swarmId: string): SwarmSessionDetail | null {
    return this.swarmService.cancelSwarm(swarmId);
  }

  // ---- Full MCP Protocol (Resources & Prompts) ----

  async listMcpResources(serverId: string): Promise<McpResourceDescriptor[]> {
    const server = this.db.listMcpServers().find((s) => s.id === serverId);
    if (!server) throw new Error(`MCP server "${serverId}" not found.`);
    return this.mcpManager.listResources(server);
  }

  async readMcpResource(serverId: string, uri: string): Promise<McpResourceReadResult[]> {
    const server = this.db.listMcpServers().find((s) => s.id === serverId);
    if (!server) throw new Error(`MCP server "${serverId}" not found.`);
    return this.mcpManager.readResource(server, uri);
  }

  async listMcpPrompts(serverId: string): Promise<McpPromptDescriptor[]> {
    const server = this.db.listMcpServers().find((s) => s.id === serverId);
    if (!server) throw new Error(`MCP server "${serverId}" not found.`);
    return this.mcpManager.listPrompts(server);
  }

  async getMcpPrompt(
    serverId: string,
    name: string,
    args?: Record<string, string>,
  ): Promise<McpPromptGetResult> {
    const server = this.db.listMcpServers().find((s) => s.id === serverId);
    if (!server) throw new Error(`MCP server "${serverId}" not found.`);
    return this.mcpManager.getPrompt(server, name, args);
  }

  // ---- External BYOA / AG-UI Agents ----

  listExternalAgents(): ExternalAgent[] {
    return this.db.swarms.listExternalAgents();
  }

  createExternalAgent(input: CreateExternalAgentInput): ExternalAgent {
    return this.db.swarms.createExternalAgent(input);
  }

  deleteExternalAgent(id: string): boolean {
    return this.db.swarms.deleteExternalAgent(id);
  }

  async invokeExternalAgent(
    id: string,
    prompt: string,
    options?: { threadId?: string; state?: Record<string, unknown>; fetchImpl?: typeof fetch },
  ): Promise<InvokeExternalAgentResult> {
    const found = this.db.swarms.getExternalAgentWithToken(id);
    if (!found) {
      throw new Error(`External agent "${id}" not found.`);
    }
    if (!found.agent.enabled) {
      throw new Error(`External agent "${found.agent.name}" is disabled.`);
    }
    this.db.swarms.updateExternalAgentStatus(id, "running", null);
    const result = await invokeExternalByoaAgent(found.agent, found.authToken, {
      prompt,
      threadId: options?.threadId,
      state: options?.state,
      fetchImpl: options?.fetchImpl,
    });
    this.db.swarms.updateExternalAgentStatus(id, result.ok ? "idle" : "error", result.error);
    return result;
  }

  runOfflineEvalSuite(): EvalSuiteReport {
    return executeOfflineEvalSuite();
  }

  async runPromptModelComparison(input: PromptModelComparisonInput): Promise<PromptModelComparisonResult> {
    const startedAt = Date.now();
    const results = await Promise.all(
      input.candidates.map(async (cand) => {
        const candStart = Date.now();
        const agent = this.db.getAgent(cand.agentId);
        if (!agent) {
          return {
            label: cand.label,
            agentId: cand.agentId,
            agentName: "Unknown",
            providerId: cand.overrideProviderId ?? "",
            model: cand.overrideModel ?? "",
            ok: false,
            output: "",
            error: `Agent "${cand.agentId}" not found.`,
            durationMs: Math.max(0, Date.now() - candStart),
            charCount: 0,
          };
        }
        const providerId = cand.overrideProviderId?.trim() || agent.providerId;
        const model = cand.overrideModel?.trim() || agent.model;
        try {
          const output = await this.runQuickPrompt(agent.id, input.prompt, [], {
            overrideProviderId: cand.overrideProviderId ?? null,
            overrideModel: cand.overrideModel ?? null,
            nonInteractive: true,
            disableTools: true,
            minimalContext: true,
          });
          return {
            label: cand.label,
            agentId: agent.id,
            agentName: agent.name,
            providerId,
            model,
            ok: true,
            output,
            error: null,
            durationMs: Math.max(0, Date.now() - candStart),
            charCount: output.length,
          };
        } catch (err) {
          return {
            label: cand.label,
            agentId: agent.id,
            agentName: agent.name,
            providerId,
            model,
            ok: false,
            output: "",
            error: err instanceof Error ? err.message : String(err),
            durationMs: Math.max(0, Date.now() - candStart),
            charCount: 0,
          };
        }
      }),
    );
    return {
      prompt: input.prompt,
      generatedAt: new Date().toISOString(),
      totalDurationMs: Math.max(0, Date.now() - startedAt),
      results,
    };
  }

  listMessagingBridges(): MessagingBridge[] {
    return this.bridgeIngress.listMessagingBridges();
  }

  createMessagingBridge(input: CreateMessagingBridgeInput): MessagingBridge {
    return this.bridgeIngress.createMessagingBridge(input);
  }

  toggleMessagingBridge(id: string, enabled: boolean): MessagingBridge | null {
    return this.bridgeIngress.toggleMessagingBridge(id, enabled);
  }

  deleteMessagingBridge(id: string): boolean {
    return this.bridgeIngress.deleteMessagingBridge(id);
  }

  connectWhatsAppBridge(id: string): Promise<{ qrDataUrl: string | null; status: string }> {
    return this.bridgeIngress.connectWhatsAppBridge(id);
  }

  disconnectWhatsAppBridge(id: string): Promise<void> {
    return this.bridgeIngress.disconnectWhatsAppBridge(id);
  }

  testMessagingBridge(id: string, text?: string): Promise<{ ok: boolean; error: string | null }> {
    return this.bridgeIngress.testMessagingBridge(id, text);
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

  startGitHubDeviceFlow(): Promise<GitHubDeviceFlowState> {
    return this.connectors.startGitHubDeviceFlow();
  }

  getGitHubDeviceFlow(flowId: string): GitHubDeviceFlowState | null {
    return this.connectors.getGitHubDeviceFlowState(flowId);
  }

  cancelGitHubDeviceFlow(flowId: string): GitHubDeviceFlowState | null {
    return this.connectors.cancelGitHubDeviceFlow(flowId);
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

  unlockBitwarden(input: UnlockBitwardenInput): Promise<BitwardenConnectorStatus> {
    return this.connectors.unlockBitwarden(input);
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
  ): Promise<{
    itemType?: VaultItemType;
    username: string;
    password: string;
    domain?: string;
    notes?: string;
  } | null> {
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

  getGoogleWorkspaceStatus(): Promise<GoogleWorkspaceConnectorStatus> {
    return this.connectors.getGoogleWorkspaceStatus();
  }

  configureGoogleWorkspace(input: GoogleWorkspaceConfigInput): Promise<GoogleWorkspaceConnectorStatus> {
    return this.connectors.configureGoogleWorkspace(input);
  }

  startGoogleWorkspaceOAuth(
    input?: StartConnectorOAuthInput & { fallbackRedirectUri?: string },
  ): Promise<ConnectorOAuthFlowStatus> {
    return this.connectors.startGoogleWorkspaceOAuth(input);
  }

  disconnectGoogleWorkspace(clearClientConfig = false): Promise<GoogleWorkspaceConnectorStatus> {
    return this.connectors.disconnectGoogleWorkspace(clearClientConfig);
  }

  getLinkedInStatus(): Promise<LinkedInConnectorStatus> {
    return this.connectors.getLinkedInStatus();
  }

  configureLinkedIn(input: LinkedInConfigInput): Promise<LinkedInConnectorStatus> {
    return this.connectors.configureLinkedIn(input);
  }

  startLinkedInOAuth(
    input?: StartConnectorOAuthInput & { fallbackRedirectUri?: string },
  ): Promise<ConnectorOAuthFlowStatus> {
    return this.connectors.startLinkedInOAuth(input);
  }

  disconnectLinkedIn(clearClientConfig = false): Promise<LinkedInConnectorStatus> {
    return this.connectors.disconnectLinkedIn(clearClientConfig);
  }

  getConnectorOAuthFlow(flowId: string): ConnectorOAuthFlowStatus | null {
    return this.connectors.getConnectorOAuthFlow(flowId);
  }

  completeConnectorOAuth(flowId: string, callbackUrlOrCode: string): Promise<ConnectorOAuthFlowStatus> {
    return this.connectors.completeConnectorOAuth(flowId, callbackUrlOrCode);
  }

  completeConnectorOAuthByState(callbackUrl: string): Promise<ConnectorOAuthFlowStatus> {
    return this.connectors.completeConnectorOAuthByState(callbackUrl);
  }

  cancelConnectorOAuth(flowId: string): boolean {
    return this.connectors.cancelConnectorOAuth(flowId);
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
    const installed = installSkillMarkdown(this.workspaceManager, agent?.workspacePath ?? null, input);
    this.syncAllAgentSkillFolders(input.agentId ?? undefined);
    return installed;
  }

  inspectSkillSource(source: string): Promise<SkillSourcePreviewItem[]> {
    return inspectSkillSource(source);
  }

  async installSkillFromUrl(url: string, agentId?: string, selectedSlugs?: string[]): Promise<SkillSummary> {
    const agent = agentId ? this.db.getAgent(agentId) : null;
    const installed = await installSkillFromUrl(this.workspaceManager, agent?.workspacePath ?? null, url, {
      selectedSlugs,
    });
    const slug = installed.slug || path.basename(path.dirname(installed.path));
    try {
      const existingGov = this.db.getCapabilityGovernance("skill", slug);
      if (!existingGov) {
        this.db.upsertCapabilityGovernance({
          kind: "skill",
          key: slug,
          name: installed.name,
          scope: installed.scope,
          source: url,
          verificationStatus: "unverified",
          verificationNotes: `Installed from remote source (${url})`,
          allowedAgentIds: agentId ? [agentId] : [],
          enabled: true,
        });
      }
    } catch {
      // Governance audit record is best-effort
    }
    this.syncAllAgentSkillFolders(agentId);
    return installed;
  }

  importSkillZipPackage(input: {
    zipBase64: string;
    agentId?: string;
    sourceLabel?: string;
  }): SkillSummary & { computedHash: string; fileCount: number } {
    const cleaned = input.zipBase64.replace(/^data:[^;]+;base64,/, "").trim();
    if (!cleaned) {
      throw new Error("Empty skill archive payload.");
    }
    const bytes = Buffer.from(cleaned, "base64");
    if (bytes.byteLength === 0 || bytes.byteLength > 25 * 1024 * 1024) {
      throw new Error("Skill archive must be between 1 byte and 25 MB.");
    }
    const agent = input.agentId ? this.db.getAgent(input.agentId) : null;
    const installed = installSkillZipPackage(
      this.workspaceManager,
      agent?.workspacePath ?? null,
      bytes,
      input.sourceLabel?.trim() || "local-zip",
    );
    this.syncAllAgentSkillFolders(input.agentId);
    return installed;
  }

  deleteSkillFile(skillPath: string): { deleted: boolean; slug: string; scope: "shared" | "agent" } {
    const result = deleteSkillStudioFile({
      skillPath,
      workspaceManager: this.workspaceManager,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
    });
    this.syncAllAgentSkillFolders();
    return result;
  }

  getSkillStudioDetail(skillPath: string): SkillStudioDetail {
    return getSkillStudioDetail({
      skillPath,
      workspaceManager: this.workspaceManager,
      agentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
      pluginSkillPaths: this.workspaceManager.getPluginSkillPaths(),
    });
  }

  saveSkillStudioContent(input: SaveSkillStudioInput): SkillStudioDetail {
    const detail = saveSkillStudioContent({
      input,
      workspaceManager: this.workspaceManager,
      agentWorkspaceById: (agentId) => this.db.getAgent(agentId)?.workspacePath ?? null,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
    });
    this.syncAllAgentSkillFolders(input.agentId);
    return detail;
  }

  rollbackSkillRevision(input: RollbackSkillRevisionInput): SkillStudioDetail {
    const detail = rollbackSkillStudioRevision({
      input,
      workspaceManager: this.workspaceManager,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
    });
    this.syncAllAgentSkillFolders();
    return detail;
  }

  setSkillPinnedState(skillPath: string, pinned: boolean): SkillStudioDetail {
    return setSkillStudioPinned({
      skillPath,
      pinned,
      workspaceManager: this.workspaceManager,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
    });
  }

  restoreArchivedSkillState(skillPath: string): SkillStudioDetail {
    const detail = restoreArchivedSkillStudio({
      skillPath,
      workspaceManager: this.workspaceManager,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
    });
    this.syncAllAgentSkillFolders();
    return detail;
  }

  testSkillInStudio(input: TestSkillStudioInput): Promise<TestSkillStudioResult> {
    return runSkillStudioSmokeTest({
      input,
      workspaceManager: this.workspaceManager,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
      runQuickPrompt: (agentId, prompt, history, overrides) =>
        this.turnRunner.runQuickPrompt(agentId, prompt, history, overrides),
    });
  }

  saveRecordedBrowserSkill(input: SaveRecordedBrowserSkillInput): SaveRecordedBrowserSkillResult {
    return saveRecordedBrowserSkill({
      input,
      workspaceManager: this.workspaceManager,
      agentWorkspaceById: (agentId) => this.db.getAgent(agentId)?.workspacePath ?? null,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
    });
  }

  runRecordedBrowserSkill(input: RunRecordedBrowserSkillInput): Promise<RunRecordedBrowserSkillResult> {
    return runRecordedBrowserSkill({
      input,
      workspaceManager: this.workspaceManager,
      agentWorkspaceById: (agentId) => this.db.getAgent(agentId)?.workspacePath ?? null,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
      executeBrowserAction: async (actionInput, agentId) => {
        if (!this.browserActionHandler) {
          return {
            ok: false,
            error: "Embedded browser is not active on this host.",
          };
        }
        return this.browserActionHandler(actionInput, agentId);
      },
      resolveLlmRepair: async ({ agentId, step, elements }) => {
        const prompt = [
          "A recorded browser step failed because its CSS selector drifted.",
          `Step kind: ${step.kind}`,
          `Original selector: ${step.selector ?? "(none)"}`,
          `Original label: ${step.label ?? "(none)"}`,
          "Live interactive DOM elements (JSON):",
          JSON.stringify(elements.slice(0, 35)),
          'Reply ONLY with JSON: {"selector":"<exact selector from the list above>","matchedLabel":"<label>"} or {"selector":""} if none match.',
        ].join("\n");
        try {
          const raw = await this.turnRunner.runQuickPrompt(agentId, prompt, [], {
            minimalContext: true,
            disableTools: true,
          });
          const jsonMatch = raw.match(/\{[\s\S]*\}/);
          if (!jsonMatch) return null;
          const parsed = JSON.parse(jsonMatch[0]) as { selector?: unknown; matchedLabel?: unknown };
          const selector = typeof parsed.selector === "string" ? parsed.selector.trim() : "";
          if (!selector || !elements.some((el) => el.selector === selector)) return null;
          return {
            selector,
            matchedLabel: typeof parsed.matchedLabel === "string" ? parsed.matchedLabel : null,
          };
        } catch {
          return null;
        }
      },
    });
  }

  applyRecordedSkillRepair(input: ApplyRecordedSkillRepairInput): SkillStudioDetail {
    return applyRecordedSkillRepairPatch({
      input,
      workspaceManager: this.workspaceManager,
      agentWorkspaceById: (agentId) => this.db.getAgent(agentId)?.workspacePath ?? null,
      allAgentWorkspaces: this.db.listAgents().map((a) => a.workspacePath),
    });
  }

  listTaskLeases(options?: {
    namespace?: string;
    status?: TaskLeaseStatus;
    includeTerminal?: boolean;
  }): TaskLease[] {
    return this.db.listTaskLeases(options);
  }

  forceReleaseTaskLease(leaseId: string): TaskLease | null {
    const released = this.db.forceReleaseTaskLease(leaseId);
    if (released) {
      this.emit({ type: "taskLease.updated", lease: released });
    }
    return released;
  }

  // ---- Projects & Issue Kanban Board ----

  listProjects(status?: ProjectStatus): Project[] {
    return this.db.listProjects(status);
  }

  createProject(input: CreateProjectInput): Project {
    const project = this.db.createProject(input);
    this.emit({ type: "project.updated", project });
    return project;
  }

  updateProject(input: UpdateProjectInput): Project | null {
    const project = this.db.updateProject(input);
    if (project) {
      this.emit({ type: "project.updated", project });
    }
    return project;
  }

  deleteProject(id: string): boolean {
    return this.db.deleteProject(id);
  }

  listIssues(filter?: {
    projectId?: string;
    status?: ProjectIssue["status"];
    priority?: IssuePriority;
    assigneeAgentId?: string;
    unassigned?: boolean;
    parentIssueId?: string;
    channelId?: string;
    search?: string;
    sort?: IssueSortOrder;
    limit?: number;
    offset?: number;
    cursor?: string;
  }): ProjectIssue[] {
    return this.db.listIssues(filter);
  }

  listIssuesPage(filter?: {
    projectId?: string;
    status?: ProjectIssue["status"];
    priority?: IssuePriority;
    assigneeAgentId?: string;
    unassigned?: boolean;
    parentIssueId?: string;
    channelId?: string;
    search?: string;
    sort?: IssueSortOrder;
    limit?: number;
    offset?: number;
    cursor?: string;
  }): IssueListPage {
    return this.db.listIssuesPage(filter);
  }

  getIssueStats(filter?: {
    projectId?: string;
    status?: ProjectIssue["status"];
    priority?: IssuePriority;
    assigneeAgentId?: string;
    unassigned?: boolean;
    parentIssueId?: string;
    channelId?: string;
    search?: string;
  }): IssueSummaryStats {
    return this.db.getIssueStats(filter);
  }

  createIssue(input: CreateProjectIssueInput): ProjectIssue {
    const issue = this.db.createIssue(input);
    this.emit({ type: "issue.updated", issue });
    if (issue.assigneeAgentId) {
      void this.heartbeats
        .emitEvent("issue.assigned", {
          sourceId: issue.id,
          summary: `Issue "${issue.title}" assigned to agent ${issue.assigneeAgentId}`,
          payload: {
            issueId: issue.id,
            projectId: issue.projectId,
            title: issue.title,
            status: issue.status,
            priority: issue.priority,
            assigneeAgentId: issue.assigneeAgentId,
          },
        })
        .catch((err) => {
          console.error("[SapBot] Heartbeat event dispatch failed:", err);
        });
    }
    return issue;
  }

  updateIssue(input: UpdateProjectIssueInput): ProjectIssue | null {
    const previous = this.db.getIssue(input.id);
    const issue = this.db.updateIssue(input);
    if (issue) {
      this.emit({ type: "issue.updated", issue });
      if (issue.assigneeAgentId && issue.assigneeAgentId !== previous?.assigneeAgentId) {
        void this.heartbeats
          .emitEvent("issue.assigned", {
            sourceId: issue.id,
            summary: `Issue "${issue.title}" assigned to agent ${issue.assigneeAgentId}`,
            payload: {
              issueId: issue.id,
              projectId: issue.projectId,
              title: issue.title,
              status: issue.status,
              priority: issue.priority,
              assigneeAgentId: issue.assigneeAgentId,
            },
          })
          .catch((err) => {
            console.error("[SapBot] Heartbeat event dispatch failed:", err);
          });
      }
      if (previous && issue.status !== previous.status) {
        void this.heartbeats
          .emitEvent("issue.status_changed", {
            sourceId: issue.id,
            summary: `Issue "${issue.title}" moved ${previous.status} → ${issue.status}`,
            payload: {
              issueId: issue.id,
              projectId: issue.projectId,
              title: issue.title,
              previousStatus: previous.status,
              status: issue.status,
              assigneeAgentId: issue.assigneeAgentId,
            },
          })
          .catch((err) => {
            console.error("[SapBot] Heartbeat event dispatch failed:", err);
          });
      }
    }
    return issue;
  }

  deleteIssue(id: string): boolean {
    return this.db.deleteIssue(id);
  }

  listIssueComments(issueId: string): ProjectIssueComment[] {
    return this.db.listIssueComments(issueId);
  }

  addIssueComment(input: AddIssueCommentInput): ProjectIssueComment {
    const comment = this.db.addIssueComment(input);
    const refreshed = this.db.getIssue(input.issueId);
    if (refreshed) {
      this.emit({ type: "issue.updated", issue: refreshed });
    }
    return comment;
  }

  // ---- Persistent Canvas Artifacts, Versioning & Inline Comments ----

  listArtifacts(filter?: {
    agentId?: string;
    threadId?: string;
    channelId?: string;
    projectId?: string;
    kind?: ArtifactKind;
    limit?: number;
  }): Artifact[] {
    return this.db.listArtifacts(filter);
  }

  countArtifacts(filter?: {
    agentId?: string;
    threadId?: string;
    channelId?: string;
    projectId?: string;
    kind?: ArtifactKind;
  }): number {
    return this.db.countArtifacts(filter);
  }

  getArtifact(id: string): Artifact | null {
    return this.db.getArtifact(id);
  }

  createArtifact(input: CreateArtifactInput): Artifact {
    const artifact = this.db.createArtifact(input);
    this.emit({ type: "artifact.updated", artifact });
    return artifact;
  }

  updateArtifact(input: UpdateArtifactInput): Artifact | null {
    const artifact = this.db.updateArtifact(input);
    if (artifact) {
      this.emit({ type: "artifact.updated", artifact });
    }
    return artifact;
  }

  deleteArtifact(id: string): boolean {
    const deleted = this.db.deleteArtifact(id);
    if (deleted) {
      this.emit({ type: "artifact.deleted", artifactId: id });
    }
    return deleted;
  }

  listArtifactVersions(artifactId: string): ArtifactVersion[] {
    return this.db.listArtifactVersions(artifactId);
  }

  restoreArtifactVersion(input: RestoreArtifactVersionInput): Artifact | null {
    const artifact = this.db.restoreArtifactVersion(input);
    if (artifact) {
      this.emit({ type: "artifact.updated", artifact });
    }
    return artifact;
  }

  listArtifactComments(artifactId: string, status?: ArtifactCommentStatus): ArtifactComment[] {
    return this.db.listArtifactComments(artifactId, status);
  }

  addArtifactComment(input: AddArtifactCommentInput): ArtifactComment {
    const comment = this.db.addArtifactComment(input);
    this.emit({ type: "artifact.comment.updated", artifactId: input.artifactId, comment });
    const refreshed = this.db.getArtifact(input.artifactId);
    if (refreshed) {
      this.emit({ type: "artifact.updated", artifact: refreshed });
    }
    return comment;
  }

  resolveArtifactComment(input: ResolveArtifactCommentInput): ArtifactComment | null {
    const comment = this.db.resolveArtifactComment(input);
    if (comment) {
      this.emit({ type: "artifact.comment.updated", artifactId: comment.artifactId, comment });
      const refreshed = this.db.getArtifact(comment.artifactId);
      if (refreshed) {
        this.emit({ type: "artifact.updated", artifact: refreshed });
      }
    }
    return comment;
  }

  getCommandCenterOverview(): CommandCenterOverview {
    return buildCommandCenterOverview({
      db: this.db,
      estop: this.estop.getStatus(),
      systemMetrics: this.getSystemMetrics(),
    });
  }

  getMemoryGraph(query?: MemoryGraphQuery): MemoryGraphResult {
    return buildMemoryGraph({
      db: this.db,
      workspaceManager: this.workspaceManager,
      query,
    });
  }

  exportInstanceBundle(appVersion = "0.12.0"): InstanceBundle {
    return buildInstanceBundle(this.db, this.workspaceManager, appVersion);
  }

  previewInstanceBundle(rawBundle: unknown, options?: BundleImportOptions) {
    return previewInstanceBundle(this.db, this.workspaceManager, rawBundle, options);
  }

  previewInstanceZip(zipBuffer: Buffer, options?: BundleImportOptions) {
    return previewInstanceBundle(
      this.db,
      this.workspaceManager,
      extractBundlePayloadFromBuffer(zipBuffer),
      options,
    );
  }

  importInstanceBundle(rawBundle: unknown, options?: BundleImportOptions): BundleImportResult {
    return restoreInstanceBundle(this.db, this.workspaceManager, rawBundle, options);
  }

  exportInstanceZip(appVersion = "0.12.0"): Buffer {
    return exportInstanceZipBuffer(this.db, this.workspaceManager, appVersion);
  }

  importInstanceZip(zipBuffer: Buffer, options?: BundleImportOptions): BundleImportResult {
    return importInstanceZipBuffer(this.db, this.workspaceManager, zipBuffer, options);
  }

  listBundleImportBatches() {
    return listBundleImportBatches(this.db);
  }

  rollbackBundleImportBatch(batchId: string) {
    return rollbackBundleImportBatch(this.db, this.workspaceManager, batchId);
  }

  #recordFullBackupExportAudit(mode: "local" | "vps", hasPassphrase: boolean) {
    this.db.appendAuditLog({
      actor: "Owner",
      category: "permission",
      action: hasPassphrase
        ? "Export Encrypted Full Portable Backup"
        : "Export Unencrypted Full Portable Backup",
      detail: hasPassphrase
        ? `mode=${mode} encryption=aes-256-gcm`
        : `mode=${mode} warning=unencrypted_plaintext_archive`,
    });
  }

  runPortableBackupZipDrill(zipBuffer: Buffer, options?: { passphrase?: string }): RestoreDrillReport {
    return runIsolatedRestoreDrill({
      zipBuffer,
      sourceKind: "zip",
      passphrase: options?.passphrase,
      workspaceRoot: this.workspaceManager.baseRoot,
    });
  }

  runBackupPathDrill(
    backupPath: string,
    options?: { keyFilePath?: string; passphrase?: string },
  ): RestoreDrillReport {
    return runIsolatedRestoreDrill({
      backupDbPath: backupPath,
      keyFilePath: options?.keyFilePath,
      passphrase: options?.passphrase,
      workspaceRoot: this.workspaceManager.baseRoot,
    });
  }

  runLiveBackupDrill(): RestoreDrillReport {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-live-drill-src-"));
    try {
      const snapshotPath = path.join(tempDir, "live-snapshot.db");
      const exported = this.db.exportPortableBackup(snapshotPath);
      return runIsolatedRestoreDrill({
        backupDbPath: exported.dbPath,
        keyFilePath: exported.keyFilePath,
        sourceKind: "live",
        workspaceRoot: this.workspaceManager.baseRoot,
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }

  exportFullPortableBackupZip(mode: "local" | "vps" = this.mode, options?: { passphrase?: string }): Buffer {
    this.agentDataDb.checkpoint();
    const desc = this.getEnvironmentDescriptor();
    this.#recordFullBackupExportAudit(mode, Boolean(options?.passphrase?.trim()));
    return exportFullPortableBackupZip({
      db: this.db,
      workspaceManager: this.workspaceManager,
      environmentId: desc.environmentId,
      name: desc.name,
      mode,
      version: this.version,
      passphrase: options?.passphrase,
    });
  }

  async exportFullPortableBackupZipFile(
    mode: "local" | "vps" = this.mode,
    options?: { passphrase?: string },
  ) {
    this.agentDataDb.checkpoint();
    const desc = this.getEnvironmentDescriptor();
    this.#recordFullBackupExportAudit(mode, Boolean(options?.passphrase?.trim()));
    return exportFullPortableBackupZipToFile({
      db: this.db,
      workspaceManager: this.workspaceManager,
      environmentId: desc.environmentId,
      name: desc.name,
      mode,
      version: this.version,
      passphrase: options?.passphrase,
    });
  }

  restoreFullPortableBackupZip(
    zipBuffer: Buffer,
    options?: { passphrase?: string; allowLegacyUnencrypted?: boolean },
  ): PullBackupResult {
    return this.applyBackup((callbacks) =>
      applyFullPortableBackupZip({
        zipBuffer,
        targetDbPath: this.db.path,
        targetWorkspaceRoot: this.workspaceManager.baseRoot,
        ...options,
        ...callbacks,
      }),
    );
  }

  async restoreFullPortableBackupZipAsync(
    zipBuffer: Buffer,
    options?: { passphrase?: string; allowLegacyUnencrypted?: boolean },
  ) {
    const staged = await runTransfer({
      type: "stage",
      zipBuffer,
      targetDbPath: this.db.path,
      targetWorkspaceRoot: this.workspaceManager.baseRoot,
      ...options,
    });
    return this.applyBackup((callbacks) => commitStagedBackup(callbacks, staged));
  }

  private applyBackup(
    apply: (callbacks: Pick<ApplyFullBackupParams, "beforeApply" | "verifyApplied">) => ApplyFullBackupResult,
  ): PullBackupResult {
    let applied: ApplyFullBackupResult;
    let stopped = false;
    let reopened = false;
    let stoppingSites: Promise<void> | undefined;
    try {
      applied = apply({
        beforeApply: () => {
          if (this.turnRunner.busy || this.routineWorkflows.busy || this.channelDispatch.busy)
            throw new Error("Wait for running tasks and deliveries to finish before restoring.");
          stopped = true;
          stoppingSites = this.hostedSites.stopAll();
          this.bridgeManager.stop();
          this.db.close();
          this.agentDataDb.close();
        },
        verifyApplied: () => {
          try {
            this.db.reload();
            this.agentDataDb.reload();
            this.db.recoverInterruptedState();
            this.reconcilePortablePaths();
            reopened = true;
          } catch (error) {
            this.db.close();
            this.agentDataDb.close();
            throw error;
          }
        },
      });
    } finally {
      if (stopped) {
        if (!reopened) {
          try {
            this.db.reload();
            this.agentDataDb.reload();
          } catch (reloadErr) {
            // Never mask the original restore/rollback recovery error with a secondary reload failure.
            console.error(
              "[SapBot] Failed to reopen database after failed restore:",
              reloadErr instanceof Error ? reloadErr.message : String(reloadErr),
            );
          }
        }
        if (this.routineTimer !== null) {
          this.bridgeManager.start(6000);
          void stoppingSites
            ?.catch(() => {})
            .then(async () => {
              if (this.disposed) return;
              for (const site of this.db.listHostedSites()) {
                if (site.status === "running")
                  await this.hostedSites.startSite(site).catch(() => {
                    if (!this.disposed) this.db.updateHostedSiteStatus(site.id, "stopped");
                  });
              }
            })
            .catch(() => {});
        }
      }
    }
    this.connectors.invalidateProbes();
    this.recoverOpenAgentWaits();
    this.turnRunner.resumeQueuedTurns();
    const agents = this.listAgents();
    const threadsCount = agents.reduce((acc, a) => acc + this.listThreads(a.id).length, 0);
    const vaultItemsCount = this.listVaultItems().length;
    const skippedCount = applied.manifest.skippedFilesCount ?? 0;
    const warnings =
      skippedCount > 0
        ? [
            `${skippedCount} workspace file(s) were skipped during export (${(
              applied.manifest.skippedFiles ?? []
            )
              .slice(0, 5)
              .map((s) => `${s.path}: ${s.reason}`)
              .join(", ")}${skippedCount > 5 ? ", ..." : ""}).`,
          ]
        : [];
    return {
      ok: true,
      restoredAt: new Date().toISOString(),
      environmentId: applied.manifest.environmentId,
      agentsCount: agents.length,
      threadsCount,
      vaultItemsCount,
      workspaceFilesCount: applied.workspaceFilesCount,
      previousBackupPath: applied.previousBackupPath,
      skippedFilesCount: skippedCount,
      incompleteBackup: Boolean(applied.manifest.incompleteBackup || skippedCount > 0),
      ...(warnings.length > 0 ? { warnings } : {}),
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

  deleteProviderAccount(accountId: string): boolean {
    const account = this.db.listProviderAccounts().find((acc) => acc.id === accountId) ?? null;
    if (account) {
      clearConfirmedProviderAuth(account.providerId, account.profileDir ?? null);
    }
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

  exportUsageEvents(days = 30, format: UsageExportFormat = "csv"): UsageExportResult {
    return this.db.exportUsageEvents(days, format);
  }

  listAgentDataTables(): AgentDataTableSummary[] {
    return this.agentDataDb.listTables();
  }

  queryAgentData(sql: string, params: unknown[] = []): AgentDataQueryResult {
    return this.agentDataDb.queryData(sql, params);
  }

  async queryAgentDataAsync(sql: string, params: unknown[] = []): Promise<AgentDataQueryResult> {
    return this.agentDataDb.queryDataAsync(sql, params);
  }

  deleteAgentDataTable(tableName: string): boolean {
    return this.agentDataDb.deleteTable(tableName, null);
  }

  // ---- Composer Prompt Templates ----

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

  // ---- Remote Desktop, Mac Node Relay & Global Routines ----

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
    return this.routineWorkflows.listAllRoutines();
  }

  resolveRemoteDesktopTarget(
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
    skipApproval?: boolean;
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
        skipApproval: input.skipApproval,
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

    const session = await this.remoteDesktop.createSession(
      {
        clientName: input.clientName,
        displayId: input.displayId,
        fps: input.fps,
        maxWidth: input.maxWidth,
      },
      { skipApproval: input.skipApproval === true },
    );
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

  async updateRemoteDesktopStreamParams(
    sessionId: string,
    patch: { fps?: number; maxWidth?: number; displayId?: string },
    requestedTarget?: RemoteDesktopTarget,
  ): Promise<RemoteDesktopSession | null> {
    const resolvedTarget = this.resolveRemoteDesktopTarget(requestedTarget, sessionId);
    if (resolvedTarget === "mac-node") {
      if (!this.macNodeHub.canRelayRemoteDesktop()) {
        throw new Error("Mac Node remote desktop relay is not connected.");
      }
      const updated = await this.macNodeHub.updateRemoteDesktopStreamParams(sessionId, patch);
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
    return this.remoteDesktop.updateSessionStreamParams(sessionId, patch);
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
      if (options?.requireEnabled !== false) {
        this.remoteDesktop.requireAuthorizedSession(options?.sessionId, true);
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

  canUsePersistentRemoteDesktopStream(target?: RemoteDesktopTarget, sessionId?: string): boolean {
    const resolvedTarget = this.resolveRemoteDesktopTarget(target, sessionId);
    if (resolvedTarget !== "host") return false;
    if (this.captureRemoteDesktopFrame !== SapBotOrchestrator.prototype.captureRemoteDesktopFrame) {
      return false;
    }
    return this.remoteDesktop.canUsePersistentLinuxStream();
  }

  subscribePersistentRemoteDesktopStream(options: {
    displayId?: string;
    fps: number;
    maxWidth: number;
    codec: RemoteDesktopVideoCodec;
    sessionId?: string;
    requireEnabled?: boolean;
    target?: RemoteDesktopTarget;
    onPacket: (packet: LinuxCapturePacket) => void;
    onError?: (err: Error) => void;
  }): Promise<() => void> {
    if (!this.canUsePersistentRemoteDesktopStream(options.target, options.sessionId)) {
      throw new Error("Persistent Linux video capture stream is unavailable for this target.");
    }
    return this.remoteDesktop.subscribeLinuxStream({
      displayId: options.displayId,
      fps: options.fps,
      maxWidth: options.maxWidth,
      codec: options.codec,
      sessionId: options.sessionId,
      requireEnabled: options.requireEnabled,
      onPacket: options.onPacket,
      onError: options.onError,
    });
  }

  notifyRemoteDesktopInputActivity(): void {
    this.remoteDesktop.notifyInputActivity();
  }

  dispatchRemoteDesktopInput(input: RemoteDesktopInput): Promise<RemoteDesktopInputResult> {
    const resolvedTarget = this.resolveRemoteDesktopTarget(input.target, input.sessionId);
    if (resolvedTarget === "mac-node") {
      if (!this.macNodeHub.canRelayRemoteDesktop()) {
        throw new Error("Mac Node remote desktop relay is not connected.");
      }
      this.remoteDesktop.requireAuthorizedSession(input.sessionId, true);
      const { target: _ignored, ...forwardInput } = input;
      return this.macNodeHub.dispatchRemoteDesktopInput(forwardInput as RemoteDesktopInput);
    }
    return this.remoteDesktop.dispatchInput(input);
  }
}

function buildPreviewPathCandidates(rawPath: string): string[] {
  const trimmed = rawPath.trim();
  const stripped = trimmed.split(/[?#]/)[0]?.trim() ?? trimmed;
  return stripped && stripped !== trimmed ? [trimmed, stripped] : [trimmed];
}

function decodeFileUriIfSafe(raw: string): string | null {
  if (!/^file:\/\//i.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "file:") return null;
    if (parsed.hostname && parsed.hostname.toLowerCase() !== "localhost") {
      return null;
    }
    return fileURLToPath(parsed);
  } catch {
    return null;
  }
}

function isSensitiveEnvBasename(filePath: string): boolean {
  const base = path.basename(filePath).toLowerCase();
  return base === ".env" || base.startsWith(".env.");
}

function isNotFoundFsError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === "ENOENT" || code === "ENOTDIR") return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("ENOENT");
}

function isProtectedVaultRelativePath(relPath: string): boolean {
  const segments = relPath.replaceAll("\\", "/").split("/").filter(Boolean);
  return segments.some((segment) => segment === ".git" || segment === ".trash");
}

function buildVaultRelativeCandidates(trimmedRel: string, vaultRoot: string): string[] {
  const normalized = trimmedRel.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!normalized) return [];
  const vaultBase = path.basename(vaultRoot);
  const baseCandidates: string[] = [normalized];
  if (vaultBase && normalized.startsWith(`${vaultBase}/`)) {
    const stripped = normalized.slice(vaultBase.length + 1);
    if (stripped) baseCandidates.push(stripped);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    out.push(value);
  };
  for (const item of baseCandidates) {
    add(item);
    if (!path.extname(item)) {
      add(`${item}.md`);
    }
  }
  return out;
}

const PREVIEW_SEARCH_SKIP_DIRS = new Set([
  ".git",
  ".svn",
  ".obsidian",
  ".trash",
  "node_modules",
  ".next",
  "dist",
  "out",
  "build",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  ".tmp-attachments",
]);

function findBestWorkspacePreviewMatch(
  roots: Array<{ root: string; isShared: boolean; isVault?: boolean }>,
  queryPath: string,
  sharedRoot: string,
): { root: string; relPath: string; isShared: boolean; mtimeMs: number } | null {
  const cleanQuery = queryPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (!cleanQuery || cleanQuery.includes("..")) return null;
  const lowerQuery = cleanQuery.toLowerCase();
  const isBareName = !lowerQuery.includes("/");
  const allowMdExtensionMatch = !path.extname(lowerQuery);
  const lowerMdQuery = allowMdExtensionMatch ? `${lowerQuery}.md` : null;
  const maxDepth = 4;
  const maxVisited = 600;
  let best: {
    root: string;
    relPath: string;
    isShared: boolean;
    mtimeMs: number;
    exact: boolean;
  } | null = null;

  for (const entry of roots) {
    if (!entry.root || !existsSync(entry.root)) continue;
    const rootReal = realOrResolved(entry.root);
    let visited = 0;
    const queue: Array<{ dir: string; relDir: string; depth: number }> = [
      { dir: rootReal, relDir: "", depth: 0 },
    ];

    while (queue.length > 0 && visited < maxVisited) {
      const current = queue.shift();
      if (!current) break;
      let dirEntries: Array<{ name: string; isDirectory(): boolean; isFile(): boolean }>;
      try {
        dirEntries = readdirSync(current.dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const item of dirEntries) {
        if (visited >= maxVisited) break;
        visited += 1;
        const name = String(item.name);
        if (PREVIEW_SEARCH_SKIP_DIRS.has(name)) continue;
        if (entry.isShared && current.depth === 0 && name === "Data") continue;

        const fullPath = path.join(current.dir, name);
        const relPosix = current.relDir ? `${current.relDir}/${name}` : name;

        if (item.isDirectory()) {
          if (current.depth < maxDepth) {
            queue.push({ dir: fullPath, relDir: relPosix, depth: current.depth + 1 });
          }
          continue;
        }
        if (!item.isFile()) continue;

        const lowerRel = relPosix.toLowerCase();
        const lowerName = name.toLowerCase();
        const exactMatch = isBareName
          ? lowerName === lowerQuery
          : lowerRel === lowerQuery || lowerRel.endsWith(`/${lowerQuery}`);
        const mdMatch =
          !exactMatch &&
          Boolean(lowerMdQuery) &&
          (isBareName
            ? lowerName === lowerMdQuery
            : lowerRel === lowerMdQuery || lowerRel.endsWith(`/${lowerMdQuery}`));
        if (!exactMatch && !mdMatch) continue;

        if (
          isSensitiveEnvBasename(fullPath) ||
          isProtectedSapBotSystemFile(fullPath, sharedRoot) ||
          (entry.isShared && isProtectedInternalPath(fullPath, sharedRoot)) ||
          (entry.isVault && isProtectedVaultRelativePath(relPosix))
        ) {
          continue;
        }

        try {
          const stats = statSync(fullPath);
          const isBetter =
            !best ||
            (exactMatch && !best.exact) ||
            (exactMatch === best.exact && stats.mtimeMs > best.mtimeMs);
          if (isBetter) {
            best = {
              root: rootReal,
              relPath: relPosix,
              isShared: entry.isShared,
              mtimeMs: stats.mtimeMs,
              exact: exactMatch,
            };
          }
        } catch {
          // Ignore transient stat failure
        }
      }
    }
  }

  return best
    ? {
        root: best.root,
        relPath: best.relPath,
        isShared: best.isShared,
        mtimeMs: best.mtimeMs,
      }
    : null;
}

function readSafeSharedPreview(
  workspaceManager: WorkspaceManager,
  sharedRoot: string,
  relInShared: string,
  displayPath: string,
): WorkspaceFilePreview {
  const candidateInShared = path.join(sharedRoot, relInShared);
  if (
    isProtectedInternalPath(candidateInShared, sharedRoot) ||
    isProtectedSapBotSystemFile(candidateInShared, sharedRoot) ||
    isSensitiveEnvBasename(candidateInShared)
  ) {
    throw new Error(`Path "${displayPath}" is protected and cannot be previewed.`);
  }
  return workspaceManager.readFilePreview(sharedRoot, relInShared);
}
