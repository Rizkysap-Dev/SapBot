export { MessagingBridgeManager } from "./bridges/messaging-bridge-manager.js";
export {
  McpManager,
  type McpServerLifecycleSummary,
  safeHttpMcpRequest,
  searchOfficialMcpRegistry,
  summarizeMcpServerLifecycle,
  validateHttpMcpUrl,
  validateProposedMcpConfig,
  validateProposedMcpNetworkTarget,
} from "./mcp/mcp-manager.js";
export {
  allocateLoopbackPort,
  createPkcePair,
  extractResourceMetadataUrlFromWwwAuth,
  McpOAuthManager,
} from "./mcp/mcp-oauth.js";
export { AcpDriver } from "./providers/acp-driver.js";
export { ClaudeCliDriver } from "./providers/claude-cli-driver.js";
export {
  buildAugmentedEnv,
  clearCommandVersionCache,
  probeOllamaEndpoint,
  probeOpenAiModelsEndpoint,
  readCommandVersion,
  resolveExecutable,
} from "./providers/cli-discovery.js";
export { CodexCliDriver } from "./providers/codex-cli-driver.js";
export type {
  ProviderDriver,
  TurnEvent,
  TurnHistoryEntry,
  TurnInput,
} from "./providers/driver.js";
export {
  estimateHistoryEntryTokens,
  type HistoryWindowOptions,
  selectHistoryMessagesForContext,
} from "./providers/history-window.js";
export {
  type BotLoopCheckResult,
  BotLoopGuard,
  buildCanonicalToolSignature,
  coerceToolArgsToSchema,
  condenseToolResultForLlm,
  parseAndRepairToolArgsJson,
  pruneTurnHistoryForContext,
  StreamingRepetitionGuard,
  ToolCallLoopDetector,
} from "./providers/loop-guard.js";
export { OpenAiCompatibleDriver } from "./providers/openai-compatible-driver.js";
export { OpenCodeCliDriver } from "./providers/opencode-cli-driver.js";
export {
  diagnoseAuthFailure,
  extractAcpElicitationUrl,
  forwardLoopbackOAuthCallback,
  isSafeLoopbackCallbackUrl,
  ProviderAuthFlowManager,
  parseAcpAuthMethods,
  parseAuthOutputSignals,
  stripAnsiControlSequences,
} from "./providers/provider-auth-flow.js";
export { ProviderRegistry } from "./providers/registry.js";
export {
  isParallelSafeToolCall,
  MAX_PARALLEL_TOOL_WAVE,
  PARALLEL_SAFE_READ_ONLY_TOOLS,
  partitionToolCallWaves,
  type ToolCallWave,
} from "./providers/tool-parallelism.js";
export {
  computeBudgetUtilization,
  evaluateMonthlyBudget,
  evaluateThreeLevelBudgets,
  type MonthlyBudgetEvaluation,
  type ThreeLevelBudgetAlert,
  type ThreeLevelBudgetEvaluation,
  type ThreeLevelBudgetScope,
} from "./runtime/budget-guard.js";
export {
  computeNextRunIso,
  countMissedCronOccurrences,
  extractRateLimitHoldSeconds,
  isValidCronExpression,
  matchesCron,
} from "./runtime/cron.js";
export { EstopManager } from "./runtime/estop.js";
export {
  type BrowserControlHandlers,
  detectUsedSkills,
  extractUserProfileUpdates,
  type OrchestratorOptions,
  SapBotOrchestrator,
  type SendMessageResult,
  selectLightweightUtilityModel,
} from "./runtime/orchestrator.js";
export {
  type HostBridgeOptions,
  HostBridgeServer,
  readBridgePairingSnapshot,
  renderQrCodeDataUrl,
} from "./server/host-bridge-server.js";
export {
  guessBridgeMediaMime,
  isAudioOrVideoMediaPath,
  MAX_STANDARD_MEDIA_BYTES,
  MAX_STREAM_MEDIA_BYTES,
  type ParsedHttpByteRange,
  parseHttpByteRange,
} from "./server/http-helpers.js";
export {
  handlePublicWebDashboardRoutes,
  isWebDashboardEnabled,
  WEB_DASHBOARD_CSS,
  WEB_DASHBOARD_HTML,
  WEB_DASHBOARD_JS,
} from "./server/web-dashboard.js";
export {
  type A2AAgentCard,
  type A2AAgentSkill,
  A2ATaskManager,
  type A2ATaskManagerDeps,
  type A2ATaskPersistence,
  type A2ATaskRecord,
  type A2ATaskState,
  buildA2AAgentCard,
  isA2AEnabled,
  isPublicA2ASkillsEnabled,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "./services/a2a-protocol.js";
export {
  type InvokeExternalAgentOptions,
  invokeExternalByoaAgent,
  parseAgUiSseBody,
} from "./services/byoa-agui-adapter.js";
export {
  importExternalCliSessions,
  installOrUpdateCliProvider,
  removeCliProvider,
} from "./services/cli-importer.js";
export {
  ComputerUseController,
  type ComputerUseControllerOptions,
  type ComputerUseStatusData,
  MacOsJxaInputWorker,
  type MacOsJxaPipeFactory,
} from "./services/computer-use.js";
export { ConnectorsManager } from "./services/connectors-manager.js";
export {
  computeNextDailyBriefSchedule,
  DailyBriefService,
  type DailyBriefServiceDeps,
  type LocalDateTimeParts,
  type NextDailyBriefRunPreview,
  resolveLocalDateParts,
  resolveLocalDatePartsDetailed,
  type TimezoneWallClockParts,
} from "./services/daily-brief-service.js";
export {
  computeLocalSemanticVector,
  cosineSimilarity,
  type EmbeddingProviderConfig,
  type EmbeddingVectorResult,
  generateEmbeddingVector,
  LOCAL_EMBEDDING_DIMS,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_PROVIDER,
  reciprocalRankFusion,
  sha256Text,
} from "./services/embedding-service.js";
export {
  type EvalSuiteCaseResult,
  type EvalSuiteReport,
  evalCompactionRetention,
  evalPrefixCacheInvariance,
  evalShellAstGuardPrecision,
  evalSkillTriggerRecall,
  runOfflineEvalSuite,
} from "./services/eval-suite.js";
export {
  type ActiveTurnSnapshot,
  DEFAULT_TURN_STALL_THRESHOLD_MS,
  DEFAULT_WORKFLOW_STALL_THRESHOLD_MS,
  HeartbeatWatchdogService,
} from "./services/heartbeat-watchdog-service.js";
export { HostedSitesManager } from "./services/hosted-sites.js";
export {
  doDeclarativeFactsConflict,
  type ExtractedDeclarativeFact,
  ensureMemoryEmbedding,
  extractDeclarativeFact,
  findSupersededMemoryCandidate,
  type HybridMemorySearchOptions,
  inferMemoryType,
  isMemoryActive,
  isMemoryExpired,
  searchMemoriesHybrid,
} from "./services/hybrid-memory-service.js";
export {
  type ApplyFullBackupParams,
  type ApplyFullBackupResult,
  applyFullPortableBackupZip,
  buildInstanceBundle,
  decryptPortableBackupPayload,
  type EncryptedPortableBackupEnvelope,
  type ExportFullBackupParams,
  encryptPortableBackupPayload,
  encryptPortableBackupPayloadAsync,
  exportFullPortableBackupZip,
  exportFullPortableBackupZipToFile,
  exportInstanceZipBuffer,
  extractBundlePayloadFromBuffer,
  importInstanceZipBuffer,
  inspectSkillSource,
  installSkillFromUrl,
  installSkillMarkdown,
  installSkillZipPackage,
  isEncryptedPortableBackupEnvelope,
  listBundleImportBatches,
  PORTABLE_BACKUP_ENVELOPE_FORMAT,
  PORTABLE_BACKUP_PASS_HEADER,
  previewInstanceBundle,
  restoreInstanceBundle,
  rollbackBundleImportBatch,
  type StreamedPortableBackupFile,
} from "./services/instance-transfer.js";
export {
  chunkDocumentText,
  extractPdfDetailed,
  extractTextFromPdfFile,
  getKnowledgeRagStatus,
  type KnowledgeSearchDiagnostics,
  type KnowledgeSearchWithDiagnosticsResult,
  type PdfExtractionResult,
  reindexKnowledgeBase,
  searchKnowledgeBase,
  searchKnowledgeBaseWithDiagnostics,
} from "./services/knowledge-rag-service.js";
export {
  getKnowledgeArchitectureSummary,
  resolveKnowledgeConflict,
  scanAndSyncKnowledgeVault,
  updateKnowledgeSyncGovernanceConfig,
} from "./services/knowledge-sync.js";
export { requestMacAutomationAccess } from "./services/mac-automation.js";
export {
  MacNodeHub,
  MacNodeLocalWorker,
  type MacNodeLocalWorkerDeps,
  type MacNodeRpcRequest,
  type MacNodeRpcResponse,
  type MacNodeTriggerOrigin,
} from "./services/mac-node-hub.js";
export {
  type ConcreteImageProvider,
  type ConcreteVoiceProvider,
  editImageMedia,
  type GeneratedMediaFile,
  type GenerateImageResult,
  type GenerateVoiceoverResult,
  generateImageMedia,
  generateVoiceoverMedia,
  type MediaAspectRatio,
  type MediaGenerationRuntimeDeps,
  mapAspectRatioToOpenAiSize,
} from "./services/media-generation.js";
export {
  buildDeterministicMeetingSummary,
  formatMeetingNoteMarkdown,
  MeetingNotesService,
  type MeetingNotesServiceDeps,
  parseStructuredMeetingLlmResponse,
} from "./services/meeting-notes.js";
export { buildCommandCenterOverview, buildMemoryGraph } from "./services/memory-graph.js";
export {
  applyMemoryCorrectionWithScope,
  type MemoryCorrectionApplyMode,
  type MemoryCorrectionApplyResult,
  type MemoryCorrectionImpactPreview,
  type MemoryCorrectionRoutineImpact,
  previewMemoryCorrectionImpact,
} from "./services/memory-impact-service.js";
export {
  type ExpoPushPayload,
  isWithinDndWindow,
  NotificationService,
  sendExpoPushNotifications,
} from "./services/notification-service.js";
export { extractTextFromPdfBuffer } from "./services/pdf-text-extractor.js";
export {
  type AfterToolHookContext,
  type AfterToolHookResult,
  type AfterTurnHookContext,
  type BeforeToolHookContext,
  type BeforeToolHookResult,
  type BeforeTurnHookContext,
  type BeforeTurnHookResult,
  LifecycleHookRegistry,
  type SapBotLifecyclePlugin,
} from "./services/plugin-hooks.js";
export {
  type LoadedUserPlugin,
  resolveDefaultPluginsDir,
  type UserPluginLoadError,
  UserPluginLoader,
  type UserPluginManifest,
  UserPluginManifestSchema,
  type UserPluginSnapshot,
} from "./services/plugin-loader.js";
export {
  buildCapabilityCatalogSummary,
  buildReadinessDiagnostics,
  buildToolReadinessItems,
} from "./services/readiness-service.js";
export {
  computePcm16Rms,
  encodePcm16ToWavBase64,
  RealtimeVoiceService,
  type RealtimeVoiceServiceDeps,
  type RealtimeVoiceSession,
  type RealtimeVoiceSessionState,
  type StartRealtimeVoiceSessionInput,
  splitIncrementalSpeechSentences,
} from "./services/realtime-voice-service.js";
export {
  applyPatchesToRecordedSkillMarkdown,
  applyRecordedSkillRepairPatch,
  buildParameterizedPlaywrightScript,
  buildPlaybookFromRecordedActions,
  findBestAutoRepairCandidate,
  parseRecordedBrowserPlaybook,
  renderRecordedBrowserSkillMarkdown,
  runRecordedBrowserSkill,
  saveRecordedBrowserSkill,
} from "./services/recorded-skill-service.js";
export { RemoteDesktopService, readJpegDimensions } from "./services/remote-desktop.js";
export {
  cleanupStaleRestoreDrillDirs,
  type RestoreDrillOptions,
  type RestoreDrillReport,
  runIsolatedRestoreDrill,
} from "./services/restore-drill-service.js";
export {
  captureMacInteractiveAreaToFile,
  captureMacWindowToFile,
  formatScreenContextPromptBlock,
  inspectMacElementUnderCursor,
  listMacWindowsViaCoreGraphics,
  parseAppleVisionOcrJson,
  readImageFileAsDataUrl,
  runAppleVisionOcr,
} from "./services/screen-context.js";
export {
  ARCHIVE_DIRNAME,
  CURATOR_BACKUPS_DIRNAME,
  CURATOR_LEDGER_FILENAME,
  type CurateDirectoryResult,
  type CuratorLedgerAction,
  type CuratorLedgerEntry,
  computeSkillEffectivenessRate,
  curateSkillsDirectory,
  DEFAULT_SKILL_ARCHIVE_AFTER_DAYS,
  DEFAULT_SKILL_STALE_AFTER_DAYS,
  listCuratorLedgerEntries,
  listSkillRevisionHistory,
  readBackupBlob,
  readSkillUsageManifest,
  recordSkillUsage,
  resolveSkillsDirectoryFromSkillFile,
  restoreArchivedSkill,
  rollbackSkillMutation,
  SkillCurator,
  type SkillCuratorDeps,
  type SkillLifecycleStatus,
  type SkillSecurityFinding,
  type SkillSecurityScanResult,
  type SkillSecurityVerdict,
  type SkillUsageManifest,
  type SkillUsageRecord,
  scanSkillSecurityRisks,
  setSkillPinned,
  snapshotSkillMutation,
  USAGE_FILENAME,
  writeSkillUsageManifest,
} from "./services/skill-curator.js";
export {
  computeSkillFilesHash,
  type ExtractedSkillPackageFile,
  type InspectedSkillPackage,
  inspectAndExtractSkillZip,
  readSkillsLockfile,
  type SkillsLockEntry,
  type SkillsLockfile,
  upsertSkillsLockEntry,
  verifySkillsLockEntry,
} from "./services/skill-package-guard.js";
export { confirmSkillMerge, listSkillOverlapPairs, previewSkillMerge } from "./services/skill-review.js";
export {
  deleteSkillStudioFile,
  getSkillStudioDetail,
  restoreArchivedSkillStudio,
  rollbackSkillStudioRevision,
  runSkillStudioSmokeTest,
  saveSkillStudioContent,
  setSkillStudioPinned,
} from "./services/skill-studio.js";
export { SwarmService, type SwarmServiceDeps } from "./services/swarm-service.js";
export { ThemeManager } from "./services/theme-manager.js";
export {
  checkGitHubReleasesUpdate,
  compareSemver,
  parseSemver,
  selectReleaseForTrack,
} from "./services/updater-service.js";
export {
  type ClassifiedUserError,
  classifyUserError,
  formatUserErrorWithReference,
  sanitizeErrorDetail,
  type UserErrorCategory,
} from "./services/user-errors.js";
export {
  detectTextLanguage,
  extractSpokenSummary,
  hasModulatedSpeechEnergy,
  matchWakeWordCommand,
  parsePcm16kMonoWavDataOffset,
  stripMarkdownForSpeech,
  VoiceService,
} from "./services/voice-service.js";
export {
  buildDeepResearchQueries,
  type ConcreteWebSearchProvider,
  type DeepResearchExcerptSource,
  type DeepResearchExtractionStatus,
  type DeepResearchFailedQuery,
  type DeepResearchFetchStatus,
  type DeepResearchQueryAttemptSummary,
  type DeepResearchResponse,
  type DeepResearchSource,
  executeWebSearch,
  MAX_DEEP_RESEARCH_QUERIES,
  normalizeUrlForDedup,
  type PublicFetchFn,
  parseDuckDuckGoHtmlResults,
  readCappedResponseBytes,
  readCappedResponseText,
  resolveEffectiveWebSearchFallbackPolicy,
  runDeepResearch,
  type WebSearchAttemptRecord,
  WebSearchError,
  type WebSearchFailureKind,
  type WebSearchResponse,
  type WebSearchResultItem,
  type WebSearchRuntimeDeps,
} from "./services/web-search-service.js";
export {
  evaluateWorkflowCondition,
  executeWorkflowGraph,
  generateRoutinesIcsCalendar,
  sortWorkflowNodesTopologically,
  validateWorkflowConditionExpression,
  type WorkflowConditionSemantics,
} from "./services/workflow-runner.js";
export { AuditStore, backfillAuditLogsFromServerSettings } from "./storage/audit-store.js";
export {
  computeTotpCode,
  SapBotDatabase,
  type SapBotDatabaseOptions,
  type VaultKeyProtector,
} from "./storage/database.js";
export {
  computeAgentGovernanceProfileFingerprint,
  GOVERNANCE_DRAFT_TTL_MS,
} from "./storage/governance-draft-store.js";
export {
  type EncryptedVaultKeyEnvelope,
  encryptPortableVaultKeyHex,
  resolvePortableVaultKeyHex,
} from "./storage/vault-store.js";
export { AgentDataDatabase, type AgentDataDatabaseOptions } from "./tools/agent-data-db.js";
export {
  buildCardAutofillScript,
  buildLoginAutofillScript,
  type ParsedCardDetails,
  parseVaultCardDetails,
  type ResolvedBrowserVaultEntry,
  SHARED_PUBLIC_SUFFIXES,
  validateVaultAutofillTargetUrl,
} from "./tools/browser-autofill-helper.js";
export {
  buildBrowserRecorderInjectionScript,
  buildPlaywrightScriptFromActions,
  sanitizeBrowserRecordedActions,
} from "./tools/browser-recorder-helper.js";
export {
  type BrowserScriptRunResult,
  type BrowserScriptStepExecutor,
  type BrowserScriptStepRequest,
  runSandboxedBrowserScript,
} from "./tools/browser-script-sandbox.js";
export {
  extractPptxDocument,
  extractTextFromDocxBuffer,
  extractTextFromPptxBuffer,
  extractTextFromXlsxBuffer,
  extractXlsxDocument,
  type PptxExtractionOptions,
  type PptxExtractionResult,
  parseRssOrAtomFeed,
  sliceUtf16Safe,
  type Utf16SafeSliceResult,
  type XlsxExtractionOptions,
  type XlsxExtractionResult,
  type XlsxFormulaInfo,
} from "./tools/builtin-document-git-tools.js";
export { SapBotToolEngine } from "./tools/builtin-tools.js";
export {
  ShadowCheckpointManager,
  type ShadowCheckpointManagerOptions,
} from "./tools/checkpoint-manager.js";
export {
  type CodeExecutionResult,
  type CodeExecutionToolInvoker,
  EXECUTE_CODE_ALLOWED_TOOLS,
  runSandboxedCodeExecution,
} from "./tools/code-execution-sandbox.js";
export { InteractionManager } from "./tools/interaction-manager.js";
export { McpBridgeServer } from "./tools/mcp-bridge-server.js";
export {
  assertSafePublicUrl,
  assertSafePublicUrlSync,
  type ChromiumSandboxResolution,
  clearPublicHostDnsCache,
  isDisallowedIpAddress,
  resolveAndValidatePublicHost,
  resolveChromiumSandboxArgs,
  safePublicFetch,
} from "./tools/network-security.js";
export {
  BrowserSensitiveValueScrubber,
  browserSensitiveValueScrubber,
  clearRuntimeSecretValues,
  listRegisteredSecretCount,
  type RedactTextOptions,
  redactSecretsFromText,
  registerRuntimeSecretValues,
} from "./tools/secret-redaction.js";
export {
  analyzeShellAst,
  buildDockerSandboxInvocation,
  buildMacSeatbeltProfile,
  canUseMacSeatbelt,
  inspectShellCommand,
  isDockerSandboxAvailable,
  isProtectedProjectConfigPath,
  normalizeShellWord,
  resolveDockerBinary,
  ShellSessionManager,
  tokenizeShellCommand,
} from "./tools/shell-guardrails.js";
export {
  finalizeSubagentWorktree,
  prepareSubagentWorktree,
  resolveGitRepoRoot,
  type SubagentWorktreeFinalizeResult,
  type SubagentWorktreeHandle,
} from "./tools/subagent-worktree.js";
export {
  assertAuthorizedChannelAttachmentPaths,
  assertSafeSystemAttachmentPaths,
  BLOCKED_STAGED_ATTACHMENT_EXTENSIONS,
  type CanonicalAttachmentValidationResult,
  classifyToolActionCategories,
  evaluateAgentRuntimePolicy,
  filterAuthorizedAttachmentsForAgent,
  isExcludedPathForAgent,
  isProtectedInternalPath,
  isProtectedSapBotSystemFile,
  MAX_STAGED_ATTACHMENT_BYTES,
  MAX_STAGED_ATTACHMENT_CHARS,
  type RuntimePolicyEvaluation,
  realOrResolved,
  resolveAuthorizedPath,
  validateCanonicalRegularAttachmentFile,
  validateStagedAttachmentInput,
} from "./tools/tool-security.js";
export {
  type PreloadedSkillEntry,
  type RefineSkillMarkdownInput,
  type RefineSkillMarkdownResult,
  refineSkillMarkdownFile,
  type SmartSkillSelectionResult,
  selectRelevantMemoriesWithinBudget,
  selectRelevantSkillsAndPreload,
  WorkspaceManager,
} from "./workspace/workspace-manager.js";
