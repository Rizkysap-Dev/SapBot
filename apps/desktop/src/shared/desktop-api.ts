import type {
  AddArtifactCommentInput,
  AddIssueCommentInput,
  AdminUnlockStatus,
  Agent,
  AgentDataQueryResult,
  AgentDataTableSummary,
  AgentGovernanceDraft,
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
  AuthDeviceSession,
  AutomationHealthSummary,
  BitwardenConnectorStatus,
  BrowserActionInput,
  BrowserFrameResult,
  BrowserProxy,
  BrowserRecordedAction,
  BrowserTabState,
  BrowserViewerInput,
  BundleImportOptions,
  BundleImportPreview,
  BundleImportResult,
  BundleRollbackResult,
  CallMcpToolInput,
  CapabilityCatalogItem,
  CapabilityGovernanceRecord,
  CapabilityKind,
  Channel,
  ChannelMessage,
  CheckpointDiffResult,
  CliImportResult,
  CommandCenterOverview,
  CompleteConnectorOAuthInput,
  CompleteMcpOAuthInput,
  ComposioConnectorStatus,
  ComputerUseActionInput,
  ComputerUseResult,
  ConfigImportBatchSummary,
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
  DesktopServerProfile,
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
  HostBridgeInfo,
  HostedSite,
  InitOwnerAccountInput,
  InstallMarketplaceSkillInput,
  InteractionRequest,
  InvokeExternalAgentResult,
  IssueListPage,
  IssuePriority,
  IssueSortOrder,
  IssueStatus,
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
  MacNodeConfig,
  MacNodeConfigPatch,
  MacNodeStatus,
  McpOAuthFlowState,
  McpPromptDescriptor,
  McpPromptGetResult,
  McpRegistryServerItem,
  McpResourceDescriptor,
  McpResourceReadResult,
  McpServer,
  MeetingNoteRecord,
  MemoryAccessPreview,
  MemoryCorrectionApplyInput,
  MemoryCorrectionApplyResult,
  MemoryCorrectionImpactPreview,
  MemoryCorrectionPreviewInput,
  MemoryGraphQuery,
  MemoryGraphResult,
  MemoryItem,
  MemorySearchHit,
  Message,
  MessageSearchHit,
  MessagingBridge,
  MultiHostOverviewSnapshot,
  NotificationCategory,
  NotificationInboxItem,
  NotificationInboxSummary,
  NotificationPreferences,
  OnePasswordConnectorStatus,
  OutboundDeliverySummary,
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
  RemoteDesktopSession,
  RemoteDesktopStatus,
  RemoteDesktopTarget,
  RemoteDesktopVideoCodec,
  ResolveArtifactCommentInput,
  ResolveGovernanceDraftInput,
  ResolveInteractionInput,
  ResolveKnowledgeConflictInput,
  ResolveWorkflowApprovalInput,
  RestoreArtifactVersionInput,
  RestoreCheckpointResult,
  RestoreDrillReport,
  ResumeWorkflowRunInput,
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
  ScreenContextCaptureResult,
  ScreenWindowInfo,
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
  StartMcpOAuthInput,
  SubagentWorktreeDiffResult,
  SubagentWorktreeMergeResult,
  SubagentWorktreeSummary,
  SummarizeMeetingInput,
  SwarmBoardMessage,
  SwarmSession,
  SwarmSessionDetail,
  SystemMetrics,
  TaskLease,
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
  VaultTotpCode,
  VoiceSpeakResult,
  VoiceStatus,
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

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  workspaceRoot: string;
  dbPath: string;
}

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EmbeddedBrowserState {
  open: boolean;
  url: string;
  title: string;
  loading: boolean;
  activeTabId: string | null;
  pipTabId: string | null;
  tabs: BrowserTabState[];
  engine?: string;
  headless?: boolean;
}

export interface BrowserRecorderResult {
  tabId: string;
  actions: BrowserRecordedAction[];
  playwrightScript: string;
}

export interface FilePreviewResult {
  content: string;
  truncated: boolean;
  resolvedPath?: string;
  mimeType?: string;
  isBinary?: boolean;
  sizeBytes?: number;
}

export interface BiometricAdminPinStatus {
  supported: boolean;
  touchIdAvailable: boolean;
  macPasswordAvailable: boolean;
  safeStorageAvailable: boolean;
  hasStoredPin: boolean;
}

export type BiometricAdminPinUnlockResult =
  | { ok: true; pin: string }
  | {
      ok: false;
      errorCode: string;
      error: string;
      retryAfterSeconds?: number;
    };

export const DESKTOP_AUTH_IPC_CHANNELS = {
  listDevices: "sapbot:desktop:authDevicesList",
  setPolicy: "sapbot:desktop:authDevicesSetPolicy",
  approveDevice: "sapbot:desktop:authDevicesApprove",
  revokeDevice: "sapbot:desktop:authDevicesRevoke",
  initOwnerAccount: "sapbot:desktop:authInitOwnerAccount",
  changeOwnerPassword: "sapbot:desktop:authChangeOwnerPassword",
} as const;

export interface SapBotDesktopApi {
  getAppInfo(): Promise<AppInfo>;
  getBridgeInfo(): Promise<HostBridgeInfo>;
  renderQrDataUrl?(value: string): Promise<string | null>;
  rotateBridgeToken(adminPin?: string): Promise<HostBridgeInfo>;
  setBridgePaused(paused: boolean, adminPin?: string): Promise<HostBridgeInfo>;
  setBridgeAdminPin(pin: string, ownerPassword?: string, currentPin?: string): Promise<HostBridgeInfo>;
  clearBridgeAdminPin(currentPin?: string): Promise<HostBridgeInfo>;
  getAdminPinBiometricStatus?(targetId?: string): Promise<BiometricAdminPinStatus>;
  saveAdminPinBiometric?(pin: string, targetId?: string): Promise<BiometricAdminPinStatus>;
  clearAdminPinBiometric?(targetId?: string): Promise<BiometricAdminPinStatus>;
  unlockAdminPinBiometric?(input?: {
    targetId?: string;
    method?: "touchid" | "mac-password";
    reason?: string;
    macPassword?: string;
  }): Promise<BiometricAdminPinUnlockResult>;
  getEstopStatus(): Promise<EstopStatus>;
  engageEmergencyStop(options?: { reason?: string; abortActiveRuns?: boolean }): Promise<EstopStatus>;
  releaseEmergencyStop(): Promise<EstopStatus>;
  initOwnerAccount?(input: InitOwnerAccountInput, adminPin?: string): Promise<HostBridgeInfo>;
  changeOwnerPassword?(input: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ ok: boolean; username: string }>;
  listAuthDevices(): Promise<{ devices: AuthDeviceSession[]; requireApproval: boolean }>;
  setAuthDeviceApprovalPolicy(
    requireApproval: boolean,
    adminPin?: string,
  ): Promise<{ requireApproval: boolean }>;
  approveAuthDevice(deviceId: string, adminPin?: string): Promise<AuthDeviceSession>;
  revokeAuthDevice(deviceId: string, adminPin?: string): Promise<AuthDeviceSession>;
  openExternalUrl(url: string): Promise<void>;
  revealInFinder(targetPath: string): Promise<void>;
  pickAttachments(): Promise<AttachmentRef[]>;
  pickDirectory(): Promise<string | null>;

  listProviders(options?: { forceRefresh?: boolean }): Promise<ProviderAvailability[]>;
  listCredentials(): Promise<ProviderCredentialSummary[]>;
  saveCredential(input: ProviderCredentialInput): Promise<ProviderCredentialSummary>;
  signInProvider(
    providerId: string,
    modeOrOptions?: "browser" | "terminal" | Partial<SignInProviderOptions>,
  ): Promise<SignInProviderResult>;
  getProviderAuthFlow(providerIdOrFlowId: string): Promise<ProviderAuthFlowState | null>;
  listProviderAuthFlows(): Promise<ProviderAuthFlowState[]>;
  submitProviderAuthCallback(
    providerIdOrFlowId: string,
    callbackUrlOrCode: string,
  ): Promise<SignInProviderResult>;
  cancelProviderAuthFlow(providerIdOrFlowId: string): Promise<ProviderAuthFlowState | null>;
  awaitOAuthLoopbackRelay?(
    port: number,
  ): Promise<{ ok: boolean; callbackUrl?: string | null; reason?: string }>;
  cancelOAuthLoopbackRelay?(port?: number): Promise<void>;
  signOutProvider(providerId: string, accountId?: string): Promise<{ ok: boolean; message: string }>;
  installCli(providerId: string): Promise<{ ok: boolean; output: string }>;
  removeCli(providerId: string): Promise<{ ok: boolean; output: string }>;
  importCliHistory(agentId: string): Promise<CliImportResult>;
  probeLocalServers(): Promise<LocalServerProbeResult[]>;
  testProviderConnection(
    providerId: string,
    options?: { model?: string; liveTurn?: boolean },
  ): Promise<ProviderConnectionTestResult>;

  listProviderAccounts(providerId?: string): Promise<ProviderAccount[]>;
  syncProviderAccounts(): Promise<ProviderAccount[]>;
  getReadinessDiagnostics(options?: { forceRefresh?: boolean }): Promise<ReadinessDiagnosticsSummary>;
  createProviderAccount(input: CreateProviderAccountInput): Promise<ProviderAccount>;
  activateProviderAccount(accountId: string): Promise<ProviderAccount | null>;
  deleteProviderAccount(accountId: string): Promise<boolean>;

  listInteractions(agentId?: string): Promise<InteractionRequest[]>;
  resolveInteraction(input: ResolveInteractionInput): Promise<InteractionRequest | null>;
  listGovernanceDrafts(agentId?: string): Promise<AgentGovernanceDraft[]>;
  resolveGovernanceDraft(
    input: ResolveGovernanceDraftInput,
  ): Promise<{ draft: AgentGovernanceDraft; agent: Agent | null }>;
  getUsageSummary(days?: number): Promise<UsageSummary>;
  refreshUsageSummary(days?: number): Promise<UsageSummary>;
  clearUsageEvents(): Promise<void>;
  exportUsageEvents(days?: number, format?: UsageExportFormat): Promise<UsageExportResult>;
  listAgentDataTables(): Promise<AgentDataTableSummary[]>;
  queryAgentData(sql: string, params?: unknown[]): Promise<AgentDataQueryResult>;
  deleteAgentDataTable(tableName: string): Promise<boolean>;

  getPersonalSettings(): Promise<PersonalSettings>;
  updatePersonalSettings(patch: Partial<PersonalSettings>): Promise<PersonalSettings>;
  getServerSettings(): Promise<ServerSettings>;
  updateServerSettings(patch: Partial<ServerSettings>): Promise<ServerSettings>;
  listAuditLogs(options?: AuditLogListQuery): Promise<AuditLogListResult>;
  clearAuditLogs(adminPin?: string): Promise<{ cleared: number }>;
  getSystemMetrics(): Promise<SystemMetrics>;
  getCommandCenterOverview(): Promise<CommandCenterOverview>;
  getMemoryGraph(query?: MemoryGraphQuery): Promise<MemoryGraphResult>;
  testDesktopNotification(title?: string, body?: string): Promise<{ ok: boolean; error?: string }>;

  listAgents(): Promise<Agent[]>;
  createAgent(input: CreateAgentInput): Promise<Agent>;
  updateAgent(input: UpdateAgentInput): Promise<Agent>;
  deleteAgent(agentId: string): Promise<boolean>;
  duplicateAgent(agentId: string): Promise<Agent>;
  grantAgentToolPermission?(agentId: string, toolName: string): Promise<boolean>;

  listThreads(agentId: string): Promise<Thread[]>;
  createThread(agentId: string, title?: string): Promise<Thread>;
  renameThread(threadId: string, title: string): Promise<Thread>;
  deleteThread(threadId: string): Promise<boolean>;
  setThreadHidden(threadId: string, hidden: boolean): Promise<Thread>;
  setThreadPinned(threadId: string, pinned: boolean): Promise<Thread>;
  branchThread(threadId: string, upToMessageId?: string, title?: string): Promise<Thread>;
  compactThread(threadId: string): Promise<Thread>;
  clearThreadMessages(threadId: string): Promise<Thread>;
  listThreadCheckpoints(threadId: string): Promise<TurnCheckpoint[]>;
  previewCheckpoint(id: string): Promise<{ tree: string; count: number }>;
  getCheckpointDiff(checkpointId: string, filePath?: string): Promise<CheckpointDiffResult>;
  restoreCheckpoint(
    checkpointId: string,
    adminPin?: string,
    expectedTree?: string,
  ): Promise<RestoreCheckpointResult>;
  listAgentWorktrees(agentId: string): Promise<SubagentWorktreeSummary[]>;
  getAgentWorktreeDiff(agentId: string, branchName: string): Promise<SubagentWorktreeDiffResult>;
  mergeAgentWorktree(
    agentId: string,
    branchName: string,
    adminPin?: string,
  ): Promise<SubagentWorktreeMergeResult>;
  discardAgentWorktree(agentId: string, branchName: string, adminPin?: string): Promise<boolean>;
  listPromptTemplates(): Promise<PromptTemplate[]>;
  createPromptTemplate(input: CreatePromptTemplateInput): Promise<PromptTemplate>;
  updatePromptTemplate(input: UpdatePromptTemplateInput): Promise<PromptTemplate | null>;
  deletePromptTemplate(id: string): Promise<boolean>;
  listMessages(threadId: string, limit?: number): Promise<Message[]>;
  searchMessagesFts(
    agentId: string,
    query: string,
    options?: { threadId?: string; limit?: number },
  ): Promise<MessageSearchHit[]>;
  readMessageWindow(
    threadId: string,
    options?: { aroundMessageId?: string; before?: number; after?: number; limit?: number },
  ): Promise<Message[]>;
  deleteMessage(messageId: string): Promise<boolean>;
  removeMessageAttachment(
    messageId: string,
    attachmentId: string,
  ): Promise<{ updated: Message | null; deleted: boolean }>;
  toggleMessagePin(messageId: string): Promise<Message | null>;
  listAllPinsForAgent(agentId: string): Promise<Array<Message & { threadTitle: string }>>;
  reactMessage(messageId: string, emoji: string): Promise<Message | null>;
  listQueue(agentId: string): Promise<QueueItem[]>;
  cancelQueueItem(itemId: string): Promise<boolean>;
  updateQueueItem(itemId: string, prompt: string): Promise<QueueItem | null>;
  reorderQueueItem(itemId: string, direction: "up" | "down"): Promise<boolean>;
  steerQueueItemNow(itemId: string): Promise<boolean>;
  stageTempAttachment(fileName: string, content: string, isText?: boolean): Promise<AttachmentRef>;

  sendMessage(
    input: SendMessageInput,
  ): Promise<{ agent: Agent; thread: Thread; userMessage?: Message; queued: boolean }>;
  abortAgent(agentId: string): Promise<boolean>;
  clearAgentError(agentId: string): Promise<Agent | null>;
  askSideQuestion(agentId: string, question: string, threadId?: string): Promise<string>;

  listFiles(agentId: string, subPath?: string): Promise<WorkspaceFileEntry[]>;
  readFilePreview(agentId: string, relativePath: string): Promise<FilePreviewResult>;
  transferFile(fromAgentId: string, toAgentId: string, relativePath: string): Promise<string>;
  listSkills(agentId: string): Promise<SkillSummary[]>;
  listAllSkills(options?: { includeArchived?: boolean }): Promise<SkillSummary[]>;
  listSkillOverlapPairs(): Promise<SkillOverlapPair[]>;
  previewSkillMerge(leftPath: string, rightPath: string): Promise<SkillMergePreview>;
  confirmSkillMerge(input: ConfirmSkillMergeInput): Promise<SkillMergePreview>;

  listMemories(agentId: string): Promise<MemoryItem[]>;
  searchMemoriesFts(
    agentId: string,
    query: string,
    options?: { limit?: number; channelId?: string },
  ): Promise<MemorySearchHit[]>;
  createMemory(input: CreateMemoryInput): Promise<MemoryItem>;
  deleteMemory(memoryId: string): Promise<boolean>;
  previewMemoryAccess(memoryId: string): Promise<MemoryAccessPreview>;
  shareMemory(input: ShareMemoryInput): Promise<{ memory: MemoryItem; access: MemoryAccessPreview }>;
  revokeMemoryShare(
    input: RevokeMemoryShareInput,
  ): Promise<{ memory: MemoryItem; access: MemoryAccessPreview }>;
  previewMemoryCorrectionImpact(input: MemoryCorrectionPreviewInput): Promise<MemoryCorrectionImpactPreview>;
  applyMemoryCorrectionWithScope(input: MemoryCorrectionApplyInput): Promise<MemoryCorrectionApplyResult>;
  getKnowledgeArchitectureSummary(): Promise<KnowledgeArchitectureSummary>;
  updateKnowledgeSyncConfig(input: UpdateKnowledgeSyncConfigInput): Promise<KnowledgeSyncConfig>;
  scanAndSyncKnowledgeVault(): Promise<KnowledgeSyncScanResult>;
  resolveKnowledgeConflict(input: ResolveKnowledgeConflictInput): Promise<KnowledgeSyncConflict | null>;
  getKnowledgeRagStatus(): Promise<KnowledgeRagStatus>;
  reindexKnowledgeBase(options?: { force?: boolean }): Promise<KnowledgeRagIndexResult>;
  searchKnowledgeBase(
    query: string,
    options?: { limit?: number; sourceKind?: KnowledgeSourceKind; autoIndex?: boolean },
  ): Promise<KnowledgeSearchHit[]>;
  listNotifications(options?: {
    limit?: number;
    unreadOnly?: boolean;
    category?: NotificationCategory;
  }): Promise<NotificationInboxSummary>;
  markNotificationRead(id: string): Promise<NotificationInboxItem | null>;
  markAllNotificationsRead(): Promise<number>;
  updateNotificationPreferences(patch: UpdateNotificationPreferencesInput): Promise<NotificationPreferences>;
  registerPushToken(input: RegisterPushTokenInput): Promise<PushDeviceToken>;
  unregisterPushToken(expoPushToken: string): Promise<boolean>;
  getDailyBriefConfig(): Promise<DailyBriefConfig>;
  updateDailyBriefConfig(patch: UpdateDailyBriefConfigInput): Promise<DailyBriefConfig>;
  listDailyBriefs(limit?: number): Promise<DailyBriefRecord[]>;
  generateDailyBrief(input?: Partial<GenerateDailyBriefInput>): Promise<DailyBriefRecord>;
  deleteDailyBrief(id: string): Promise<boolean>;
  listUserPlugins(): Promise<{
    pluginsDir: string;
    plugins: Array<{
      manifest: {
        id: string;
        name: string;
        version: string;
        description: string;
        enabled: boolean;
      };
      directory: string;
      resolvedSkillPaths: string[];
      loadedAt: string;
    }>;
    errors: Array<{ directory: string; error: string }>;
    scannedAt: string;
  }>;
  reloadUserPlugins(): Promise<{
    pluginsDir: string;
    plugins: Array<{
      manifest: {
        id: string;
        name: string;
        version: string;
        description: string;
        enabled: boolean;
      };
      directory: string;
      resolvedSkillPaths: string[];
      loadedAt: string;
    }>;
    errors: Array<{ directory: string; error: string }>;
    scannedAt: string;
  }>;
  getA2AAgentCard(): Promise<{
    name: string;
    description: string;
    url: string;
    version: string;
    protocolVersion: string;
    skills: Array<{ id: string; name: string; description: string; tags: string[] }>;
  }>;
  listSwarmSessions(limit?: number): Promise<SwarmSession[]>;
  getSwarmDetail(swarmId: string): Promise<SwarmSessionDetail | null>;
  launchSwarm(input: LaunchSwarmInput, awaitCompletion?: boolean): Promise<SwarmSessionDetail>;
  postSwarmBoardMessage(swarmId: string, author: string, content: string): Promise<SwarmBoardMessage>;
  cancelSwarm(swarmId: string): Promise<SwarmSession | null>;
  listMcpResources(serverId: string): Promise<McpResourceDescriptor[]>;
  readMcpResource(serverId: string, uri: string): Promise<McpResourceReadResult[]>;
  listMcpPrompts(serverId: string): Promise<McpPromptDescriptor[]>;
  getMcpPrompt(serverId: string, name: string, args?: Record<string, string>): Promise<McpPromptGetResult>;
  listExternalAgents(): Promise<ExternalAgent[]>;
  createExternalAgent(input: CreateExternalAgentInput): Promise<ExternalAgent>;
  deleteExternalAgent(id: string): Promise<boolean>;
  invokeExternalAgent(id: string, prompt: string): Promise<InvokeExternalAgentResult>;
  runOfflineEvalSuite(): Promise<EvalSuiteReport>;
  runPromptModelComparison(input: PromptModelComparisonInput): Promise<PromptModelComparisonResult>;

  listRoutines(agentId: string): Promise<RoutineItem[]>;
  createRoutine(input: CreateRoutineInput): Promise<RoutineItem>;
  updateRoutine(input: UpdateRoutineInput): Promise<RoutineItem>;
  toggleRoutine(routineId: string, enabled: boolean): Promise<RoutineItem | null>;
  deleteRoutine(routineId: string): Promise<boolean>;
  runRoutineNow(routineId: string): Promise<RoutineItem | null>;
  exportRoutinesIcs(agentId?: string): Promise<string>;
  listRoutineFlowLinks(routineId?: string): Promise<RoutineFlowLink[]>;
  createRoutineFlowLink(input: CreateRoutineFlowLinkInput): Promise<RoutineFlowLink>;
  deleteRoutineFlowLink(id: string): Promise<boolean>;
  listAgentWaits(agentId?: string): Promise<AgentWait[]>;
  createAgentWait(input: CreateAgentWaitInput): Promise<AgentWait>;
  closeAgentWait(id: string, status?: "closed" | "cancelled"): Promise<AgentWait | null>;

  browserOpen(
    url: string,
    bounds?: BrowserBounds,
    opts?: { profileId?: string; tabId?: string; newTab?: boolean },
  ): Promise<EmbeddedBrowserState>;
  browserNavigate(url: string, tabId?: string): Promise<EmbeddedBrowserState>;
  browserGetState(): Promise<EmbeddedBrowserState>;
  browserNewTab(url?: string, profileId?: string, bounds?: BrowserBounds): Promise<EmbeddedBrowserState>;
  browserSelectTab(tabId: string, bounds?: BrowserBounds): Promise<EmbeddedBrowserState>;
  browserCloseTab(tabId: string): Promise<EmbeddedBrowserState>;
  browserGoBack(tabId?: string): Promise<EmbeddedBrowserState>;
  browserGoForward(tabId?: string): Promise<EmbeddedBrowserState>;
  browserReload(tabId?: string): Promise<EmbeddedBrowserState>;
  browserTogglePip(tabId?: string): Promise<EmbeddedBrowserState>;
  browserSetTakeover(enabled: boolean, tabId?: string): Promise<EmbeddedBrowserState>;
  browserRecorderStart(tabId?: string): Promise<EmbeddedBrowserState>;
  browserRecorderStop(tabId?: string): Promise<BrowserRecorderResult>;
  browserGetFrame?(tabId?: string, quality?: number): Promise<BrowserFrameResult>;
  browserSendInput?(
    tabId: string | undefined,
    input: BrowserViewerInput,
  ): Promise<{ ok: boolean; state: EmbeddedBrowserState }>;
  browserSetBounds(bounds: BrowserBounds): Promise<void>;
  browserClose(): Promise<EmbeddedBrowserState>;
  browserAction(input: BrowserActionInput): Promise<Record<string, unknown>>;
  listBrowserProxies(): Promise<BrowserProxy[]>;
  createBrowserProxy(input: CreateBrowserProxyInput): Promise<BrowserProxy>;
  toggleBrowserProxy(id: string, enabled: boolean): Promise<BrowserProxy | null>;
  deleteBrowserProxy(id: string): Promise<boolean>;

  listMcpServers(): Promise<McpServer[]>;
  createMcpServer(input: CreateMcpServerInput): Promise<McpServer>;
  updateMcpServer(input: UpdateMcpServerInput): Promise<McpServer | null>;
  toggleMcpServer(id: string, enabled: boolean): Promise<McpServer | null>;
  toggleMcpServerTool?(id: string, toolName: string, enabled: boolean): Promise<McpServer | null>;
  searchMcpRegistry?(params: {
    query?: string;
    limit?: number;
    cursor?: string;
  }): Promise<{ items: McpRegistryServerItem[]; nextCursor: string | null }>;
  deleteMcpServer(id: string): Promise<boolean>;
  probeMcpServer(id: string): Promise<McpServer | null>;
  callMcpTool(input: CallMcpToolInput): Promise<{ content: string; isError: boolean }>;
  startMcpOAuth(input: StartMcpOAuthInput): Promise<McpOAuthFlowState>;
  getMcpOAuthFlow(flowId: string): Promise<McpOAuthFlowState | null>;
  completeMcpOAuth(
    input: CompleteMcpOAuthInput,
  ): Promise<{ flow: McpOAuthFlowState; server: McpServer | null }>;
  cancelMcpOAuth(flowId: string): Promise<McpOAuthFlowState | null>;
  disconnectMcpOAuth(serverId: string): Promise<McpServer | null>;
  listCapabilityCatalog(): Promise<CapabilityCatalogItem[]>;
  upsertCapabilityGovernance(input: UpsertCapabilityGovernanceInput): Promise<CapabilityGovernanceRecord>;
  deleteCapabilityGovernance(kind: CapabilityKind, key: string): Promise<boolean>;

  listChannels(): Promise<Channel[]>;
  createChannel(input: CreateChannelInput): Promise<Channel>;
  updateChannel(input: UpdateChannelInput): Promise<Channel>;
  deleteChannel(channelId: string): Promise<boolean>;
  listChannelMessages(channelId: string, limit?: number, before?: string): Promise<ChannelMessage[]>;
  sendChannelMessage(input: SendChannelMessageInput): Promise<ChannelMessage>;
  clearChannelHistory(channelId: string): Promise<boolean>;
  compactChannel(channelId: string): Promise<Channel>;
  stopChannelDispatch(channelId: string, processId?: string): Promise<number>;
  reactChannelMessage(messageId: string, emoji: string): Promise<ChannelMessage | null>;
  editChannelMessage(messageId: string, content: string): Promise<ChannelMessage | null>;
  deleteChannelMessage(messageId: string): Promise<boolean>;
  toggleChannelMessagePin(messageId: string): Promise<ChannelMessage | null>;
  listPinnedChannelMessages(channelId: string, limit?: number): Promise<ChannelMessage[]>;
  regenerateChannelMessage(
    messageId: string,
  ): Promise<{ regenerated: boolean; channelId: string; agentId: string } | null>;
  searchChannelMessages(
    channelId: string,
    query: string,
    limit?: number,
  ): Promise<import("@sapbot/contracts").ChannelMessageSearchHit[]>;
  readChannelMessageWindow(
    channelId: string,
    aroundMessageId: string,
    before?: number,
    after?: number,
  ): Promise<ChannelMessage[]>;
  markChannelRead(channelId: string): Promise<Channel | null>;
  exportChannelMarkdown(channelId: string): Promise<{ fileName: string; markdown: string }>;

  listMailbox(agentId?: string): Promise<AgentMailItem[]>;
  sendMailbox(input: SendAgentMailInput): Promise<AgentMailItem>;
  listSharedKv(namespace?: string): Promise<SharedKvItem[]>;
  setSharedKv(input: SetSharedKvInput): Promise<SharedKvItem>;
  deleteSharedKv(namespace: string, key: string): Promise<boolean>;

  listWebhooks(): Promise<WebhookRoute[]>;
  createWebhook(input: CreateWebhookInput): Promise<WebhookRoute>;
  deleteWebhook(id: string): Promise<boolean>;

  listWorkflows(): Promise<Workflow[]>;
  createWorkflow(input: CreateWorkflowInput): Promise<Workflow>;
  updateWorkflow(input: UpdateWorkflowInput): Promise<Workflow | null>;
  deleteWorkflow(id: string): Promise<boolean>;
  runWorkflow(workflowId: string, input: string): Promise<WorkflowRun>;
  resumeWorkflowRun(runId: string, options?: Partial<ResumeWorkflowRunInput>): Promise<WorkflowRun>;
  resolveWorkflowApproval(runId: string, input: ResolveWorkflowApprovalInput): Promise<WorkflowRun>;
  listWorkflowRuns(workflowId?: string): Promise<WorkflowRun[]>;
  listEventTriggers(eventType?: HeartbeatEventType): Promise<EventTrigger[]>;
  createEventTrigger(input: CreateEventTriggerInput): Promise<EventTrigger>;
  updateEventTrigger(input: UpdateEventTriggerInput): Promise<EventTrigger | null>;
  deleteEventTrigger(id: string): Promise<boolean>;
  listHeartbeatEvents(limit?: number, eventType?: HeartbeatEventType): Promise<HeartbeatEvent[]>;
  listWatchdogAlerts(options?: { includeResolved?: boolean; limit?: number }): Promise<WatchdogAlert[]>;
  runWatchdogSweep(): Promise<WatchdogSweepResult>;
  previewRoutineImpact(routineId: string): Promise<RoutineImpactPreview | null>;
  previewRoutineImpactDraft(input: PreviewRoutineImpactDraftInput): Promise<RoutineImpactPreview>;
  getAutomationHealthSummary(): Promise<AutomationHealthSummary>;

  listBridges(): Promise<MessagingBridge[]>;
  createBridge(input: CreateMessagingBridgeInput): Promise<MessagingBridge>;
  toggleBridge(id: string, enabled: boolean): Promise<MessagingBridge | null>;
  deleteBridge(id: string): Promise<boolean>;
  testBridge(id: string, text?: string): Promise<{ ok: boolean; error: string | null }>;
  connectWhatsAppBridge(id: string): Promise<{ qrDataUrl: string | null; status: string }>;
  disconnectWhatsAppBridge(id: string): Promise<void>;
  listRecentOutboundDeliveries(limit?: number): Promise<OutboundDeliverySummary[]>;

  getGitHubConnectorStatus(): Promise<GitHubConnectorStatus>;
  connectGitHubConnector(token: string): Promise<GitHubConnectorStatus>;
  disconnectGitHubConnector(): Promise<GitHubConnectorStatus>;
  startGitHubDeviceFlow(): Promise<GitHubDeviceFlowState>;
  getGitHubDeviceFlow(flowId: string): Promise<GitHubDeviceFlowState | null>;
  cancelGitHubDeviceFlow(flowId: string): Promise<GitHubDeviceFlowState | null>;
  listGitHubRepos(): Promise<GitHubRepoSummary[]>;
  listGitHubIssues(repoFullName: string): Promise<GitHubIssueOrPr[]>;
  getOnePasswordStatus(): Promise<OnePasswordConnectorStatus>;
  connectOnePassword(token: string): Promise<OnePasswordConnectorStatus>;
  disconnectOnePassword(): Promise<OnePasswordConnectorStatus>;
  listOnePasswordLogins(): Promise<ConnectorVaultEntry[]>;
  getBitwardenStatus(): Promise<BitwardenConnectorStatus>;
  connectBitwarden(input: {
    serverUrl?: string;
    email?: string;
    sessionKey: string;
  }): Promise<BitwardenConnectorStatus>;
  unlockBitwarden(input: UnlockBitwardenInput): Promise<BitwardenConnectorStatus>;
  disconnectBitwarden(): Promise<BitwardenConnectorStatus>;
  listBitwardenLogins(): Promise<ConnectorVaultEntry[]>;
  getProtonPassStatus(): Promise<ProtonPassConnectorStatus>;
  listProtonPassLogins(): Promise<ConnectorVaultEntry[]>;
  queryAppleApp(input: {
    app: "Mail" | "Calendar" | "Contacts" | "Reminders" | "Notes" | "Safari";
    action?: "list" | "search" | "summary";
    query?: string;
    limit?: number;
  }): Promise<AppleAppQueryResult>;
  getComposioStatus(): Promise<ComposioConnectorStatus>;
  connectComposio(apiKey: string): Promise<ComposioConnectorStatus>;
  disconnectComposio(): Promise<ComposioConnectorStatus>;
  executeComposioAction(input: {
    actionName: string;
    input: Record<string, unknown>;
  }): Promise<{ ok: boolean; data: unknown; error: string | null }>;
  getGoogleWorkspaceStatus(): Promise<GoogleWorkspaceConnectorStatus>;
  configureGoogleWorkspace(input: GoogleWorkspaceConfigInput): Promise<GoogleWorkspaceConnectorStatus>;
  startGoogleWorkspaceOAuth(input?: {
    redirectUri?: string;
    scopes?: string[];
  }): Promise<ConnectorOAuthFlowStatus>;
  disconnectGoogleWorkspace(clearClientConfig?: boolean): Promise<GoogleWorkspaceConnectorStatus>;
  getLinkedInStatus(): Promise<LinkedInConnectorStatus>;
  configureLinkedIn(input: LinkedInConfigInput): Promise<LinkedInConnectorStatus>;
  startLinkedInOAuth(input?: { redirectUri?: string; scopes?: string[] }): Promise<ConnectorOAuthFlowStatus>;
  disconnectLinkedIn(clearClientConfig?: boolean): Promise<LinkedInConnectorStatus>;
  getConnectorOAuthFlow(flowId: string): Promise<ConnectorOAuthFlowStatus | null>;
  completeConnectorOAuth(input: CompleteConnectorOAuthInput): Promise<ConnectorOAuthFlowStatus>;
  cancelConnectorOAuth(flowId: string): Promise<boolean>;

  listVaultItems(): Promise<VaultItem[]>;
  createVaultItem(input: CreateVaultItemInput): Promise<VaultItem>;
  updateVaultItem(input: UpdateVaultItemInput): Promise<VaultItem | null>;
  deleteVaultItem(id: string): Promise<boolean>;
  generateVaultTotp(id: string): Promise<VaultTotpCode | null>;
  listCombinedVaultLogins(): Promise<ConnectorVaultEntry[]>;

  getComputerUseStatus(): Promise<{ enabled: boolean; platform: string }>;
  setComputerUseEnabled(enabled: boolean): Promise<{ enabled: boolean; platform: string }>;
  runComputerUseAction(input: ComputerUseActionInput): Promise<ComputerUseResult>;
  requestMacAutomation(targets: MacAutomationTarget[]): Promise<MacAutomationResult[]>;

  voiceSpeak(text: string): Promise<VoiceSpeakResult>;
  voiceStopSpeaking(): Promise<{ ok: boolean }>;
  voiceTranscribe(input: VoiceTranscribeInput): Promise<VoiceTranscribeResult>;
  voiceGetStatus(): Promise<VoiceStatus>;
  voiceSetClientSpeaking(speaking: boolean): Promise<{ ok: boolean }>;
  voiceHudToggle(trigger?: "shortcut" | "tray" | "wake-word" | "ui"): Promise<{ open: boolean }>;
  voiceHudShow(trigger?: "shortcut" | "tray" | "wake-word" | "ui"): Promise<{ open: boolean }>;
  voiceHudHide(): Promise<{ open: boolean }>;
  voiceHudSetListening(listening: boolean): Promise<{ ok: boolean }>;
  voiceHudReportStandby(status: { active: boolean; error?: string | null }): Promise<{ ok: boolean }>;
  spotlightToggle(
    trigger?: "shortcut" | "tray" | "pill" | "ui",
    mode?: "chat" | "capture" | "meeting",
  ): Promise<{ open: boolean }>;
  spotlightShow(
    trigger?: "shortcut" | "tray" | "pill" | "ui",
    mode?: "chat" | "capture" | "meeting",
  ): Promise<{ open: boolean }>;
  spotlightHide(): Promise<{ open: boolean }>;
  statusPillToggle(): Promise<{ visible: boolean }>;
  statusPillShow(): Promise<{ visible: boolean }>;
  statusPillHide(): Promise<{ visible: boolean }>;
  statusPillSetMeetingRecording?(active: boolean): Promise<{ active: boolean }>;
  screenContextListWindows(): Promise<ScreenWindowInfo[]>;
  screenContextCaptureWindow(input: {
    windowId?: number;
    sourceId?: string;
    windowTitle?: string;
    appName?: string;
  }): Promise<ScreenContextCaptureResult>;
  screenContextPickArea(): Promise<ScreenContextCaptureResult>;
  screenContextInspectElement(input?: { x?: number; y?: number }): Promise<ScreenContextCaptureResult>;
  listMeetingNotes(agentId?: string, limit?: number): Promise<MeetingNoteRecord[]>;
  summarizeMeetingAudio(input: SummarizeMeetingInput): Promise<MeetingNoteRecord>;
  deleteMeetingNote(id: string): Promise<boolean>;

  listHostedSites(): Promise<HostedSite[]>;
  createHostedSite(input: CreateHostedSiteInput): Promise<HostedSite>;
  startHostedSite(id: string): Promise<HostedSite | null>;
  stopHostedSite(id: string): Promise<HostedSite | null>;
  deleteHostedSite(id: string): Promise<boolean>;

  checkForUpdates(): Promise<UpdateCheckResult>;
  listHostDirectories?(dirPath?: string): Promise<{
    currentPath: string;
    parentPath: string | null;
    workspaceRoot: string;
    directories: Array<{ name: string; path: string }>;
  }>;
  openHostedSite?(siteId: string, localPort: number): Promise<void>;
  exportInstanceBundleFile(): Promise<{ ok: boolean; filePath: string | null }>;
  importInstanceBundleFile(): Promise<BundleImportResult | null>;
  previewInstanceBundle(input: {
    bundle?: unknown;
    zipBase64?: string;
    options?: BundleImportOptions;
  }): Promise<BundleImportPreview>;
  importInstanceBundleWithOptions(input: {
    bundle?: unknown;
    zipBase64?: string;
    options?: BundleImportOptions;
  }): Promise<BundleImportResult>;
  listBundleImportBatches(): Promise<ConfigImportBatchSummary[]>;
  rollbackBundleImportBatch(batchId: string): Promise<BundleRollbackResult>;
  runBackupRestoreDrillFile(options?: {
    passphrase?: string;
  }): Promise<{ canceled: boolean; filePath: string | null; report: RestoreDrillReport | null }>;
  runLiveBackupDrill(): Promise<RestoreDrillReport>;
  installMarketplaceSkill(input: InstallMarketplaceSkillInput): Promise<SkillSummary>;
  installSkillFromUrl(url: string, agentId?: string, selectedSlugs?: string[]): Promise<SkillSummary>;
  inspectSkillSource(source: string): Promise<SkillSourcePreviewItem[]>;
  importSkillZip(input: {
    zipBase64: string;
    agentId?: string;
    sourceLabel?: string;
  }): Promise<SkillSummary & { computedHash: string; fileCount: number }>;
  deleteSkill(skillPath: string): Promise<{ deleted: boolean; slug: string; scope: "shared" | "agent" }>;
  getSkillStudioDetail(skillPath: string): Promise<SkillStudioDetail>;
  saveSkillStudio(input: SaveSkillStudioInput): Promise<SkillStudioDetail>;
  rollbackSkillRevision(input: RollbackSkillRevisionInput): Promise<SkillStudioDetail>;
  setSkillPinned(skillPath: string, pinned: boolean): Promise<SkillStudioDetail>;
  restoreArchivedSkill(skillPath: string): Promise<SkillStudioDetail>;
  testSkillStudio(input: TestSkillStudioInput): Promise<TestSkillStudioResult>;
  saveRecordedBrowserSkill(input: SaveRecordedBrowserSkillInput): Promise<SaveRecordedBrowserSkillResult>;
  runRecordedBrowserSkill(input: RunRecordedBrowserSkillInput): Promise<RunRecordedBrowserSkillResult>;
  applyRecordedSkillRepair(input: ApplyRecordedSkillRepairInput): Promise<SkillStudioDetail>;
  listTaskLeases(options?: { namespace?: string; includeTerminal?: boolean }): Promise<TaskLease[]>;
  releaseTaskLease(leaseId: string): Promise<TaskLease | null>;
  listProjects(status?: ProjectStatus): Promise<Project[]>;
  createProject(input: CreateProjectInput): Promise<Project>;
  updateProject(input: UpdateProjectInput): Promise<Project | null>;
  deleteProject(id: string): Promise<boolean>;
  listIssues(filter?: {
    projectId?: string;
    status?: IssueStatus;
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
  }): Promise<ProjectIssue[]>;
  listIssuesPage(filter?: {
    projectId?: string;
    status?: IssueStatus;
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
  }): Promise<IssueListPage>;
  createIssue(input: CreateProjectIssueInput): Promise<ProjectIssue>;
  updateIssue(input: UpdateProjectIssueInput): Promise<ProjectIssue | null>;
  deleteIssue(id: string): Promise<boolean>;
  listIssueComments(issueId: string): Promise<ProjectIssueComment[]>;
  addIssueComment(input: AddIssueCommentInput): Promise<ProjectIssueComment>;

  // Wave 17A: Persistent Canvas Artifacts, Versioning & Inline Comments
  listArtifacts(filter?: {
    agentId?: string;
    threadId?: string;
    channelId?: string;
    projectId?: string;
    kind?: ArtifactKind;
    limit?: number;
  }): Promise<Artifact[]>;
  getArtifact(id: string): Promise<Artifact | null>;
  createArtifact(input: CreateArtifactInput): Promise<Artifact>;
  updateArtifact(input: UpdateArtifactInput): Promise<Artifact | null>;
  deleteArtifact(id: string): Promise<boolean>;
  listArtifactVersions(artifactId: string): Promise<ArtifactVersion[]>;
  restoreArtifactVersion(input: RestoreArtifactVersionInput): Promise<Artifact | null>;
  listArtifactComments(artifactId: string, status?: ArtifactCommentStatus): Promise<ArtifactComment[]>;
  addArtifactComment(input: AddArtifactCommentInput): Promise<ArtifactComment>;
  resolveArtifactComment(input: ResolveArtifactCommentInput): Promise<ArtifactComment | null>;
  focusMainWindow(agentId?: string): Promise<void>;

  listThemes(): Promise<ThemePalette[]>;
  getActiveThemeId(): Promise<string>;
  setActiveThemeId(themeId: string): Promise<string>;
  exportDiagnostics(): Promise<Record<string, unknown>>;
  getRemoteDesktopStatus(target?: RemoteDesktopTarget, adminPin?: string): Promise<RemoteDesktopStatus>;
  createRemoteDesktopSession(input?: {
    clientName?: string;
    displayId?: string;
    fps?: number;
    maxWidth?: number;
    target?: RemoteDesktopTarget;
    adminPin?: string;
  }): Promise<RemoteDesktopSession>;
  selectRemoteDesktopDisplay(
    sessionId: string,
    displayId: string,
    target?: RemoteDesktopTarget,
    adminPin?: string,
  ): Promise<RemoteDesktopSession | null>;
  testRemoteDesktopFrame(
    displayId?: string,
    target?: RemoteDesktopTarget,
    adminPin?: string,
  ): Promise<RemoteDesktopFrame>;
  closeRemoteDesktopSession(sessionId: string, adminPin?: string): Promise<RemoteDesktopSession | null>;
  sendRemoteDesktopInput(input: RemoteDesktopInput, adminPin?: string): Promise<RemoteDesktopInputResult>;
  startRemoteDesktopStream(params: RemoteDesktopStreamParams): Promise<void>;
  updateRemoteDesktopStream(params: { displayId?: string; fps?: number; maxWidth?: number }): Promise<void>;
  stopRemoteDesktopStream(): Promise<void>;

  onStreamEvent(callback: (event: WsServerEvent) => void): () => void;
  onBrowserState(callback: (state: EmbeddedBrowserState) => void): () => void;
  onHudFocusAgent(callback: (agentId: string) => void): () => void;
  quitAppNow(): Promise<void>;
  onAppQuitWarning(callback: (payload: { expiresInMs: number; busyCount: number }) => void): () => void;
  onVoiceHudTrigger(
    callback: (payload: { open: boolean; trigger: "shortcut" | "tray" | "wake-word" | "ui" }) => void,
  ): () => void;
  onSpotlightTrigger(
    callback: (payload: {
      open: boolean;
      trigger: "shortcut" | "tray" | "pill" | "ui";
      mode?: "chat" | "capture" | "meeting";
    }) => void,
  ): () => void;
  onVoiceHudSettingsSync(
    callback: (payload: { voiceAssistantEnabled: boolean; voiceWakeWordEnabled: boolean }) => void,
  ): () => void;
  onVoiceSpeakingChanged(callback: (payload: { speaking: boolean }) => void): () => void;
  onRemoteDesktopFrame(callback: (frame: RemoteDesktopFrame) => void): () => void;
  onRemoteDesktopVideoPacket?(callback: (packet: RemoteDesktopVideoPacketEvent) => void): () => void;
  onRemoteDesktopState(callback: (event: RemoteDesktopStreamStateEvent) => void): () => void;

  remote?: SapBotRemoteControlApi;
}

export interface RemoteDesktopVideoPacketEvent {
  codec: RemoteDesktopVideoCodec;
  keyframe: boolean;
  seq: number;
  displayId: string;
  width: number;
  height: number;
  timestamp: string;
  payload: Uint8Array;
}

export interface RemoteDesktopStreamParams {
  sessionId?: string;
  displayId?: string;
  fps?: number;
  maxWidth?: number;
  encoding?: "h264" | "binary";
  target?: RemoteDesktopTarget;
  adminPin?: string;
}

export interface RemoteDesktopStreamStateEvent {
  state: "idle" | "connecting" | "connected" | "disconnected" | "error" | "admin-pin-required";
  error?: string | null;
  ackSummary?: string | null;
  ackOk?: boolean;
  rttMs?: number;
}

export interface RemoteConnectionState {
  activeServerId: string;
  activeProfile: DesktopServerProfile | null;
  status: "local" | "connecting" | "connected" | "reconnecting" | "error";
  activeUrl: string | null;
  lastError: string | null;
  descriptor: EnvironmentDescriptor | null;
  versionWarning?: string | null;
}

export interface RemoteProfileProbeResult {
  reachable: boolean;
  resolvedUrl: string | null;
  latencyMs: number | null;
  descriptor: EnvironmentDescriptor | null;
  error: string | null;
  versionWarning?: string | null;
}

export interface SapBotRemoteControlApi {
  listProfiles(): Promise<{ activeServerId: string; profiles: DesktopServerProfile[] }>;
  probeAllHostsOverview(): Promise<MultiHostOverviewSnapshot[]>;
  getConnectionState(): Promise<RemoteConnectionState>;
  connectWithCredentials(input: {
    id?: string;
    name?: string;
    url: string;
    fallbackUrls?: string[];
    username: string;
    password: string;
    pairingToken?: string;
    deviceName?: string;
    routeMode?: "auto" | "pinned";
    adminPin?: string;
    activate?: boolean;
  }): Promise<{ profile: DesktopServerProfile; pendingApproval: boolean }>;
  connectWithToken(input: {
    id?: string;
    name?: string;
    urlOrPairingUrl: string;
    token?: string;
    fallbackUrls?: string[];
    routeMode?: "auto" | "pinned";
    adminPin?: string;
    activate?: boolean;
  }): Promise<{ profile: DesktopServerProfile }>;
  updateProfile(input: {
    id: string;
    name?: string;
    url?: string;
    fallbackUrls?: string[];
    routeMode?: "auto" | "pinned";
    adminPin?: string;
  }): Promise<DesktopServerProfile>;
  removeProfile(profileId: string): Promise<{ removed: boolean; activeServerId: string }>;
  activateServer(serverId: string): Promise<RemoteConnectionState>;
  probeProfile(profileId: string): Promise<RemoteProfileProbeResult>;
  setVpsAdminPin(input: {
    profileId: string;
    pin: string;
    currentPin?: string;
    ownerPassword?: string;
  }): Promise<{ configured: boolean }>;
  clearVpsAdminPin(input: { profileId: string; currentPin?: string }): Promise<{ configured: boolean }>;
  httpRequest(input: {
    method: string;
    path: string;
    body?: unknown;
    adminPin?: string;
    timeoutMs?: number;
  }): Promise<unknown>;
  uploadLocalAttachments(agentId?: string): Promise<AttachmentRef[]>;
  pickLocalDirectory(): Promise<string | null>;
  checkDesktopUpdates(): Promise<UpdateCheckResult>;
  getLocalPersonalSettings(): Promise<PersonalSettings>;
  updateLocalPersonalSettings(patch: Partial<PersonalSettings>): Promise<PersonalSettings>;
  setAdminPinPrompter?(
    handler:
      | ((context: {
          profileId: string;
          profileName: string;
          method: string;
          path: string;
          error: string;
        }) => Promise<{ pin: string; saveToProfile?: boolean } | null>)
      | null,
  ): () => void;
  setSessionAdminPin?(pin: string | null): void;
  getAdminUnlockStatus?(): Promise<AdminUnlockStatus>;
  unlockAdminSession?(pin: string, ttlMinutes?: number): Promise<AdminUnlockStatus>;
  lockAdminSession?(all?: boolean): Promise<AdminUnlockStatus>;
  exportBundleFile(): Promise<{ ok: boolean; filePath: string | null }>;
  importBundleFile(): Promise<BundleImportResult | null>;
  pullFullBackupToLocal(input?: {
    profileId?: string;
    adminPin?: string;
    passphrase?: string;
    switchToLocalAfter?: boolean;
  }): Promise<PullBackupResult>;
  getMacNodeConfig(): Promise<MacNodeConfig>;
  updateMacNodeConfig(patch: MacNodeConfigPatch): Promise<{ config: MacNodeConfig; status: MacNodeStatus }>;
  getMacNodeStatus(): Promise<{ config: MacNodeConfig; status: MacNodeStatus }>;
  triggerMacNodeKillSwitch(reason?: string): Promise<{ config: MacNodeConfig; status: MacNodeStatus }>;
  clearMacNodeAudit(): Promise<{ config: MacNodeConfig; status: MacNodeStatus }>;
  startRemoteDesktopStream(params: RemoteDesktopStreamParams): Promise<void>;
  updateRemoteDesktopStream(params: { displayId?: string; fps?: number; maxWidth?: number }): Promise<void>;
  stopRemoteDesktopStream(): Promise<void>;
  sendRemoteDesktopStreamInput(input: RemoteDesktopInput): Promise<boolean>;
  onRemoteDesktopFrame(callback: (frame: RemoteDesktopFrame) => void): () => void;
  onRemoteDesktopVideoPacket?(callback: (packet: RemoteDesktopVideoPacketEvent) => void): () => void;
  onRemoteDesktopState(callback: (event: RemoteDesktopStreamStateEvent) => void): () => void;
  onStreamEvent(callback: (event: WsServerEvent) => void): () => void;
  onConnectionState(callback: (state: RemoteConnectionState) => void): () => void;
  onMacNodeState(callback: (state: { config: MacNodeConfig; status: MacNodeStatus }) => void): () => void;
}
