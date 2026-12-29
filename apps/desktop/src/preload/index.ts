import type { AdminUnlockStatus, RemoteDesktopFrame, WsServerEvent } from "@sapbot/contracts";
import { IPC_CHANNELS } from "@sapbot/contracts/ipc";
import { contextBridge, ipcRenderer } from "electron";
import {
  DESKTOP_AUTH_IPC_CHANNELS,
  type EmbeddedBrowserState,
  type RemoteConnectionState,
  type RemoteDesktopStreamStateEvent,
  type SapBotDesktopApi,
  type SapBotRemoteControlApi,
} from "../shared/desktop-api.js";
import { createRemoteBridgeDesktopApi } from "../shared/remote-bridge-desktop-api.js";

const localApi: SapBotDesktopApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.appGetInfo),
  getBridgeInfo: () => ipcRenderer.invoke(IPC_CHANNELS.bridgeGetInfo),
  renderQrDataUrl: (value) => ipcRenderer.invoke(IPC_CHANNELS.bridgeRenderQrDataUrl, value),
  rotateBridgeToken: () => ipcRenderer.invoke(IPC_CHANNELS.bridgeRotateToken),
  setBridgePaused: (paused) => ipcRenderer.invoke(IPC_CHANNELS.bridgeSetPaused, paused),
  setBridgeAdminPin: (pin) => ipcRenderer.invoke(IPC_CHANNELS.bridgeSetAdminPin, pin),
  clearBridgeAdminPin: () => ipcRenderer.invoke(IPC_CHANNELS.bridgeClearAdminPin),
  getAdminPinBiometricStatus: (targetId) =>
    ipcRenderer.invoke(IPC_CHANNELS.adminPinBiometricStatus, targetId),
  saveAdminPinBiometric: (pin, targetId) =>
    ipcRenderer.invoke(IPC_CHANNELS.adminPinBiometricSave, { pin, targetId }),
  clearAdminPinBiometric: (targetId) => ipcRenderer.invoke(IPC_CHANNELS.adminPinBiometricClear, targetId),
  unlockAdminPinBiometric: (input) => ipcRenderer.invoke(IPC_CHANNELS.adminPinBiometricUnlock, input),
  getEstopStatus: () => ipcRenderer.invoke(IPC_CHANNELS.estopGet),
  engageEmergencyStop: (options) => ipcRenderer.invoke(IPC_CHANNELS.estopEngage, options),
  releaseEmergencyStop: () => ipcRenderer.invoke(IPC_CHANNELS.estopRelease),
  initOwnerAccount: (input) => ipcRenderer.invoke(DESKTOP_AUTH_IPC_CHANNELS.initOwnerAccount, input),
  changeOwnerPassword: (input) => ipcRenderer.invoke(DESKTOP_AUTH_IPC_CHANNELS.changeOwnerPassword, input),
  listAuthDevices: () => ipcRenderer.invoke(DESKTOP_AUTH_IPC_CHANNELS.listDevices),
  setAuthDeviceApprovalPolicy: (requireApproval) =>
    ipcRenderer.invoke(DESKTOP_AUTH_IPC_CHANNELS.setPolicy, requireApproval),
  approveAuthDevice: (deviceId) => ipcRenderer.invoke(DESKTOP_AUTH_IPC_CHANNELS.approveDevice, deviceId),
  revokeAuthDevice: (deviceId) => ipcRenderer.invoke(DESKTOP_AUTH_IPC_CHANNELS.revokeDevice, deviceId),
  openExternalUrl: (url) => ipcRenderer.invoke(IPC_CHANNELS.openExternalUrl, url),
  openHostedSite: (_siteId, localPort) =>
    ipcRenderer.invoke(IPC_CHANNELS.openExternalUrl, `http://127.0.0.1:${localPort}`),
  revealInFinder: (targetPath) => ipcRenderer.invoke(IPC_CHANNELS.revealInFinder, targetPath),
  pickAttachments: () => ipcRenderer.invoke(IPC_CHANNELS.pickAttachments),
  pickDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.pickDirectory),
  quitAppNow: () => ipcRenderer.invoke(IPC_CHANNELS.appQuitNow),

  listProviders: (options) => ipcRenderer.invoke(IPC_CHANNELS.providersList, options),
  listCredentials: () => ipcRenderer.invoke(IPC_CHANNELS.providersListCredentials),
  saveCredential: (input) => ipcRenderer.invoke(IPC_CHANNELS.providersSaveCredential, input),
  signInProvider: (providerId, modeOrOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.providersSignIn, providerId, modeOrOptions),
  getProviderAuthFlow: (providerIdOrFlowId) =>
    ipcRenderer.invoke(IPC_CHANNELS.providersAuthGetState, providerIdOrFlowId),
  listProviderAuthFlows: () => ipcRenderer.invoke(IPC_CHANNELS.providersAuthListFlows),
  submitProviderAuthCallback: (providerIdOrFlowId, callbackUrlOrCode) =>
    ipcRenderer.invoke(IPC_CHANNELS.providersAuthSubmitCallback, providerIdOrFlowId, callbackUrlOrCode),
  cancelProviderAuthFlow: (providerIdOrFlowId) =>
    ipcRenderer.invoke(IPC_CHANNELS.providersAuthCancel, providerIdOrFlowId),
  awaitOAuthLoopbackRelay: (port) => ipcRenderer.invoke(IPC_CHANNELS.providersAuthAwaitLoopbackRelay, port),
  cancelOAuthLoopbackRelay: (port) => ipcRenderer.invoke(IPC_CHANNELS.providersAuthCancelLoopbackRelay, port),
  signOutProvider: (providerId, accountId) =>
    ipcRenderer.invoke(IPC_CHANNELS.providersSignOut, providerId, accountId),
  installCli: (providerId) => ipcRenderer.invoke(IPC_CHANNELS.providersInstallCli, providerId),
  removeCli: (providerId) => ipcRenderer.invoke(IPC_CHANNELS.providersRemoveCli, providerId),
  importCliHistory: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.providersImportHistory, agentId),
  probeLocalServers: () => ipcRenderer.invoke(IPC_CHANNELS.providersProbeLocal),
  testProviderConnection: (providerId, options) =>
    ipcRenderer.invoke(IPC_CHANNELS.providersTestConnection, providerId, options),

  listProviderAccounts: (providerId) => ipcRenderer.invoke(IPC_CHANNELS.accountsList, providerId),
  syncProviderAccounts: () => ipcRenderer.invoke(IPC_CHANNELS.accountsSync),
  getReadinessDiagnostics: (options) => ipcRenderer.invoke(IPC_CHANNELS.readinessDiagnosticsGet, options),
  createProviderAccount: (input) => ipcRenderer.invoke(IPC_CHANNELS.accountsCreate, input),
  activateProviderAccount: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.accountsActivate, accountId),
  deleteProviderAccount: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.accountsDelete, accountId),

  listInteractions: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.interactionsList, agentId),
  resolveInteraction: (input) => ipcRenderer.invoke(IPC_CHANNELS.interactionsResolve, input),
  listGovernanceDrafts: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.governanceDraftsList, agentId),
  resolveGovernanceDraft: (input) => ipcRenderer.invoke(IPC_CHANNELS.governanceDraftResolve, input),
  getUsageSummary: (days) => ipcRenderer.invoke(IPC_CHANNELS.usageGetSummary, days),
  refreshUsageSummary: (days) => ipcRenderer.invoke(IPC_CHANNELS.usageRefresh, days),
  clearUsageEvents: () => ipcRenderer.invoke(IPC_CHANNELS.usageClear),
  exportUsageEvents: (days, format) => ipcRenderer.invoke(IPC_CHANNELS.usageExport, days, format),
  listAgentDataTables: () => ipcRenderer.invoke(IPC_CHANNELS.agentDataListTables),
  queryAgentData: (sql, params) => ipcRenderer.invoke(IPC_CHANNELS.agentDataQuery, sql, params),
  deleteAgentDataTable: (tableName) => ipcRenderer.invoke(IPC_CHANNELS.agentDataDeleteTable, tableName),

  getPersonalSettings: () => ipcRenderer.invoke(IPC_CHANNELS.settingsGetPersonal),
  updatePersonalSettings: (patch) => ipcRenderer.invoke(IPC_CHANNELS.settingsUpdatePersonal, patch),
  getServerSettings: () => ipcRenderer.invoke(IPC_CHANNELS.settingsGetServer),
  updateServerSettings: (patch) => ipcRenderer.invoke(IPC_CHANNELS.settingsUpdateServer, patch),
  listAuditLogs: (options) => ipcRenderer.invoke(IPC_CHANNELS.auditLogsList, options),
  clearAuditLogs: () => ipcRenderer.invoke(IPC_CHANNELS.auditLogsClear),
  getSystemMetrics: () => ipcRenderer.invoke(IPC_CHANNELS.systemGetMetrics),
  getCommandCenterOverview: () => ipcRenderer.invoke(IPC_CHANNELS.commandCenterOverview),
  getMemoryGraph: (query) => ipcRenderer.invoke(IPC_CHANNELS.memoriesGraph, query),

  listAgents: () => ipcRenderer.invoke(IPC_CHANNELS.agentsList),
  createAgent: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentsCreate, input),
  updateAgent: (input) => ipcRenderer.invoke(IPC_CHANNELS.agentsUpdate, input),
  deleteAgent: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.agentsDelete, agentId),
  duplicateAgent: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.agentsDuplicate, agentId),
  grantAgentToolPermission: (agentId, toolName) =>
    ipcRenderer.invoke(IPC_CHANNELS.agentsGrantToolPermission, { agentId, toolName }),

  listThreads: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.threadsList, agentId),
  createThread: (agentId, title) => ipcRenderer.invoke(IPC_CHANNELS.threadsCreate, agentId, title),
  renameThread: (threadId, title) => ipcRenderer.invoke(IPC_CHANNELS.threadsRename, threadId, title),
  deleteThread: (threadId) => ipcRenderer.invoke(IPC_CHANNELS.threadsDelete, threadId),
  setThreadHidden: (threadId, hidden) => ipcRenderer.invoke(IPC_CHANNELS.threadsSetHidden, threadId, hidden),
  setThreadPinned: (threadId, pinned) => ipcRenderer.invoke(IPC_CHANNELS.threadsSetPinned, threadId, pinned),
  branchThread: (threadId, upToMessageId, title) =>
    ipcRenderer.invoke(IPC_CHANNELS.threadsBranch, threadId, upToMessageId, title),
  compactThread: (threadId) => ipcRenderer.invoke(IPC_CHANNELS.threadsCompact, threadId),
  clearThreadMessages: (threadId) => ipcRenderer.invoke(IPC_CHANNELS.threadsClearMessages, threadId),
  listThreadCheckpoints: (threadId) => ipcRenderer.invoke(IPC_CHANNELS.checkpointsListThread, threadId),
  previewCheckpoint: (id) => ipcRenderer.invoke(IPC_CHANNELS.checkpointsPreview, id),
  restoreCheckpoint: (id, _pin, tree) => ipcRenderer.invoke(IPC_CHANNELS.checkpointsRestore, id, tree),
  getCheckpointDiff: (id, filePath) => ipcRenderer.invoke(IPC_CHANNELS.checkpointsDiff, id, filePath),
  listAgentWorktrees: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.worktreesList, agentId),
  getAgentWorktreeDiff: (agentId, branchName) =>
    ipcRenderer.invoke(IPC_CHANNELS.worktreesDiff, agentId, branchName),
  mergeAgentWorktree: (agentId, branchName) =>
    ipcRenderer.invoke(IPC_CHANNELS.worktreesMerge, agentId, branchName),
  discardAgentWorktree: (agentId, branchName) =>
    ipcRenderer.invoke(IPC_CHANNELS.worktreesDiscard, agentId, branchName),
  listPromptTemplates: () => ipcRenderer.invoke(IPC_CHANNELS.promptsList),
  createPromptTemplate: (input) => ipcRenderer.invoke(IPC_CHANNELS.promptsCreate, input),
  updatePromptTemplate: (input) => ipcRenderer.invoke(IPC_CHANNELS.promptsUpdate, input),
  deletePromptTemplate: (id) => ipcRenderer.invoke(IPC_CHANNELS.promptsDelete, id),
  listMessages: (threadId, limit) => ipcRenderer.invoke(IPC_CHANNELS.messagesList, threadId, limit),
  searchMessagesFts: (agentId, query, options) =>
    ipcRenderer.invoke(IPC_CHANNELS.messagesSearchFts, agentId, query, options),
  readMessageWindow: (threadId, options) =>
    ipcRenderer.invoke(IPC_CHANNELS.messagesReadWindow, threadId, options),
  deleteMessage: (messageId) => ipcRenderer.invoke(IPC_CHANNELS.messagesDelete, messageId),
  removeMessageAttachment: (messageId, attachmentId) =>
    ipcRenderer.invoke(IPC_CHANNELS.messagesRemoveAttachment, messageId, attachmentId),
  toggleMessagePin: (messageId) => ipcRenderer.invoke(IPC_CHANNELS.messagesTogglePin, messageId),
  listAllPinsForAgent: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.messagesListAllPins, agentId),
  reactMessage: (messageId, emoji) => ipcRenderer.invoke(IPC_CHANNELS.messagesReact, messageId, emoji),
  listQueue: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.queueList, agentId),
  cancelQueueItem: (itemId) => ipcRenderer.invoke(IPC_CHANNELS.queueCancel, itemId),
  updateQueueItem: (itemId, prompt) => ipcRenderer.invoke(IPC_CHANNELS.queueUpdate, itemId, prompt),
  reorderQueueItem: (itemId, direction) => ipcRenderer.invoke(IPC_CHANNELS.queueReorder, itemId, direction),
  steerQueueItemNow: (itemId) => ipcRenderer.invoke(IPC_CHANNELS.queueSteerNow, itemId),
  stageTempAttachment: (fileName, content, isText) =>
    ipcRenderer.invoke(IPC_CHANNELS.stageTempAttachment, fileName, content, isText),

  sendMessage: (input) => ipcRenderer.invoke(IPC_CHANNELS.turnSend, input),
  abortAgent: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.turnAbort, agentId),
  clearAgentError: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.turnClearError, agentId),
  askSideQuestion: (agentId, question, threadId) =>
    ipcRenderer.invoke(IPC_CHANNELS.turnSideQuestion, agentId, question, threadId),

  listFiles: (agentId, subPath) => ipcRenderer.invoke(IPC_CHANNELS.workspaceListFiles, agentId, subPath),
  readFilePreview: (agentId, relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.workspaceReadFile, agentId, relativePath),
  transferFile: (fromAgentId, toAgentId, relativePath) =>
    ipcRenderer.invoke(IPC_CHANNELS.workspaceTransferFile, fromAgentId, toAgentId, relativePath),
  listSkills: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.skillsList, agentId),
  listAllSkills: (options) => ipcRenderer.invoke(IPC_CHANNELS.skillsListAll, options),
  listSkillOverlapPairs: () => ipcRenderer.invoke(IPC_CHANNELS.skillsReviewList),
  previewSkillMerge: (leftPath, rightPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.skillsReviewPreview, { leftPath, rightPath }),
  confirmSkillMerge: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsReviewMerge, input),

  listMemories: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.memoriesList, agentId),
  searchMemoriesFts: (agentId, query, options) =>
    ipcRenderer.invoke(IPC_CHANNELS.memoriesSearchFts, agentId, query, options),
  createMemory: (input) => ipcRenderer.invoke(IPC_CHANNELS.memoriesCreate, input),
  deleteMemory: (memoryId) => ipcRenderer.invoke(IPC_CHANNELS.memoriesDelete, memoryId),
  previewMemoryAccess: (memoryId) => ipcRenderer.invoke(IPC_CHANNELS.memoriesPreviewAccess, memoryId),
  shareMemory: (input) => ipcRenderer.invoke(IPC_CHANNELS.memoriesShare, input),
  revokeMemoryShare: (input) => ipcRenderer.invoke(IPC_CHANNELS.memoriesRevokeShare, input),
  previewMemoryCorrectionImpact: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.memoriesPreviewCorrectionImpact, input),
  applyMemoryCorrectionWithScope: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.memoriesApplyCorrectionWithScope, input),
  getKnowledgeArchitectureSummary: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeGetSummary),
  updateKnowledgeSyncConfig: (input) => ipcRenderer.invoke(IPC_CHANNELS.knowledgeUpdateConfig, input),
  scanAndSyncKnowledgeVault: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeRunSync),
  resolveKnowledgeConflict: (input) => ipcRenderer.invoke(IPC_CHANNELS.knowledgeResolveConflict, input),
  getKnowledgeRagStatus: () => ipcRenderer.invoke(IPC_CHANNELS.knowledgeRagStatus),
  reindexKnowledgeBase: (options) => ipcRenderer.invoke(IPC_CHANNELS.knowledgeRagReindex, options),
  searchKnowledgeBase: (query, options) =>
    ipcRenderer.invoke(IPC_CHANNELS.knowledgeRagSearch, query, options),
  listNotifications: (options) => ipcRenderer.invoke(IPC_CHANNELS.notificationsList, options),
  markNotificationRead: (id) => ipcRenderer.invoke(IPC_CHANNELS.notificationsMarkRead, id),
  markAllNotificationsRead: () => ipcRenderer.invoke(IPC_CHANNELS.notificationsMarkAllRead),
  updateNotificationPreferences: (patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.notificationsUpdatePreferences, patch),
  registerPushToken: (input) => ipcRenderer.invoke(IPC_CHANNELS.notificationsRegisterPushToken, input),
  unregisterPushToken: (expoPushToken) =>
    ipcRenderer.invoke(IPC_CHANNELS.notificationsUnregisterPushToken, expoPushToken),
  getDailyBriefConfig: () => ipcRenderer.invoke(IPC_CHANNELS.briefsGetConfig),
  updateDailyBriefConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.briefsUpdateConfig, patch),
  listDailyBriefs: (limit) => ipcRenderer.invoke(IPC_CHANNELS.briefsList, limit),
  generateDailyBrief: (input) => ipcRenderer.invoke(IPC_CHANNELS.briefsGenerate, input),
  deleteDailyBrief: (id) => ipcRenderer.invoke(IPC_CHANNELS.briefsDelete, id),
  listUserPlugins: () => ipcRenderer.invoke(IPC_CHANNELS.pluginsList),
  reloadUserPlugins: () => ipcRenderer.invoke(IPC_CHANNELS.pluginsReload),
  getA2AAgentCard: () => ipcRenderer.invoke(IPC_CHANNELS.a2aGetCard),
  listSwarmSessions: (limit) => ipcRenderer.invoke(IPC_CHANNELS.swarmsList, limit),
  getSwarmDetail: (swarmId) => ipcRenderer.invoke(IPC_CHANNELS.swarmsGet, swarmId),
  launchSwarm: (input, awaitCompletion) =>
    ipcRenderer.invoke(IPC_CHANNELS.swarmsLaunch, input, awaitCompletion),
  postSwarmBoardMessage: (swarmId, author, content) =>
    ipcRenderer.invoke(IPC_CHANNELS.swarmsPostBoard, swarmId, author, content),
  cancelSwarm: (swarmId) => ipcRenderer.invoke(IPC_CHANNELS.swarmsCancel, swarmId),
  listMcpResources: (serverId) => ipcRenderer.invoke(IPC_CHANNELS.mcpListResources, serverId),
  readMcpResource: (serverId, uri) => ipcRenderer.invoke(IPC_CHANNELS.mcpReadResource, serverId, uri),
  listMcpPrompts: (serverId) => ipcRenderer.invoke(IPC_CHANNELS.mcpListPrompts, serverId),
  getMcpPrompt: (serverId, name, args) => ipcRenderer.invoke(IPC_CHANNELS.mcpGetPrompt, serverId, name, args),
  listExternalAgents: () => ipcRenderer.invoke(IPC_CHANNELS.externalAgentsList),
  createExternalAgent: (input) => ipcRenderer.invoke(IPC_CHANNELS.externalAgentsCreate, input),
  deleteExternalAgent: (id) => ipcRenderer.invoke(IPC_CHANNELS.externalAgentsDelete, id),
  invokeExternalAgent: (id, prompt) => ipcRenderer.invoke(IPC_CHANNELS.externalAgentsInvoke, id, prompt),
  runOfflineEvalSuite: () => ipcRenderer.invoke(IPC_CHANNELS.evalsRunOffline),
  runPromptModelComparison: (input) => ipcRenderer.invoke(IPC_CHANNELS.evalsComparePrompts, input),

  listRoutines: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.routinesList, agentId),
  createRoutine: (input) => ipcRenderer.invoke(IPC_CHANNELS.routinesCreate, input),
  updateRoutine: (input) => ipcRenderer.invoke(IPC_CHANNELS.routinesUpdate, input),
  toggleRoutine: (routineId, enabled) => ipcRenderer.invoke(IPC_CHANNELS.routinesToggle, routineId, enabled),
  deleteRoutine: (routineId) => ipcRenderer.invoke(IPC_CHANNELS.routinesDelete, routineId),
  runRoutineNow: (routineId) => ipcRenderer.invoke(IPC_CHANNELS.routinesRunNow, routineId),
  exportRoutinesIcs: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.routinesExportIcs, agentId),
  listRoutineFlowLinks: (routineId) => ipcRenderer.invoke(IPC_CHANNELS.routineFlowsList, routineId),
  createRoutineFlowLink: (input) => ipcRenderer.invoke(IPC_CHANNELS.routineFlowsCreate, input),
  deleteRoutineFlowLink: (id) => ipcRenderer.invoke(IPC_CHANNELS.routineFlowsDelete, id),
  listAgentWaits: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.waitsList, agentId),
  createAgentWait: (input) => ipcRenderer.invoke(IPC_CHANNELS.waitsCreate, input),
  closeAgentWait: (id, status) => ipcRenderer.invoke(IPC_CHANNELS.waitsClose, id, status),

  browserOpen: (url, bounds, opts) => ipcRenderer.invoke(IPC_CHANNELS.browserOpen, url, bounds, opts),
  browserNavigate: (url, tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserNavigate, url, tabId),
  browserGetState: () => ipcRenderer.invoke(IPC_CHANNELS.browserGetState),
  browserNewTab: (url, profileId, bounds) =>
    ipcRenderer.invoke(IPC_CHANNELS.browserNewTab, url, profileId, bounds),
  browserSelectTab: (tabId, bounds) => ipcRenderer.invoke(IPC_CHANNELS.browserSelectTab, tabId, bounds),
  browserCloseTab: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserCloseTab, tabId),
  browserGoBack: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserGoBack, tabId),
  browserGoForward: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserGoForward, tabId),
  browserReload: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserReload, tabId),
  browserTogglePip: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserTogglePip, tabId),
  browserSetTakeover: (enabled, tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserSetTakeover, enabled, tabId),
  browserRecorderStart: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserRecorderStart, tabId),
  browserRecorderStop: (tabId) => ipcRenderer.invoke(IPC_CHANNELS.browserRecorderStop, tabId),
  browserGetFrame: async () => {
    const state = await localApi.browserGetState();
    return {
      dataUrl: "",
      width: 0,
      height: 0,
      url: state.url,
      title: state.title,
      state,
    };
  },
  browserSendInput: async () => {
    const state = await localApi.browserGetState();
    return { ok: false, state };
  },
  browserSetBounds: (bounds) => ipcRenderer.invoke(IPC_CHANNELS.browserSetBounds, bounds),
  browserClose: () => ipcRenderer.invoke(IPC_CHANNELS.browserClose),
  browserAction: (input) => ipcRenderer.invoke(IPC_CHANNELS.browserAction, input),
  listBrowserProxies: () => ipcRenderer.invoke(IPC_CHANNELS.browserProxiesList),
  createBrowserProxy: (input) => ipcRenderer.invoke(IPC_CHANNELS.browserProxiesCreate, input),
  toggleBrowserProxy: (id, enabled) => ipcRenderer.invoke(IPC_CHANNELS.browserProxiesToggle, id, enabled),
  deleteBrowserProxy: (id) => ipcRenderer.invoke(IPC_CHANNELS.browserProxiesDelete, id),

  listMcpServers: () => ipcRenderer.invoke(IPC_CHANNELS.mcpListServers),
  createMcpServer: (input) => ipcRenderer.invoke(IPC_CHANNELS.mcpCreateServer, input),
  updateMcpServer: (input) => ipcRenderer.invoke(IPC_CHANNELS.mcpUpdateServer, input),
  toggleMcpServer: (id, enabled) => ipcRenderer.invoke(IPC_CHANNELS.mcpToggleServer, id, enabled),
  toggleMcpServerTool: (id, toolName, enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.mcpToggleServerTool, id, toolName, enabled),
  searchMcpRegistry: (params) => ipcRenderer.invoke(IPC_CHANNELS.mcpSearchRegistry, params),
  deleteMcpServer: (id) => ipcRenderer.invoke(IPC_CHANNELS.mcpDeleteServer, id),
  probeMcpServer: (id) => ipcRenderer.invoke(IPC_CHANNELS.mcpProbeServer, id),
  callMcpTool: (input) => ipcRenderer.invoke(IPC_CHANNELS.mcpCallTool, input),
  startMcpOAuth: (input) => ipcRenderer.invoke(IPC_CHANNELS.mcpOAuthStart, input),
  getMcpOAuthFlow: (flowId) => ipcRenderer.invoke(IPC_CHANNELS.mcpOAuthGetFlow, flowId),
  completeMcpOAuth: (input) => ipcRenderer.invoke(IPC_CHANNELS.mcpOAuthComplete, input),
  cancelMcpOAuth: (flowId) => ipcRenderer.invoke(IPC_CHANNELS.mcpOAuthCancel, flowId),
  disconnectMcpOAuth: (serverId) => ipcRenderer.invoke(IPC_CHANNELS.mcpOAuthDisconnect, serverId),
  listCapabilityCatalog: () => ipcRenderer.invoke(IPC_CHANNELS.capabilityCatalogList),
  upsertCapabilityGovernance: (input) => ipcRenderer.invoke(IPC_CHANNELS.capabilityCatalogUpsert, input),
  deleteCapabilityGovernance: (kind, key) =>
    ipcRenderer.invoke(IPC_CHANNELS.capabilityCatalogDelete, kind, key),

  listChannels: () => ipcRenderer.invoke(IPC_CHANNELS.channelsList),
  createChannel: (input) => ipcRenderer.invoke(IPC_CHANNELS.channelsCreate, input),
  updateChannel: (input) => ipcRenderer.invoke(IPC_CHANNELS.channelsUpdate, input),
  deleteChannel: (channelId) => ipcRenderer.invoke(IPC_CHANNELS.channelsDelete, channelId),
  listChannelMessages: (channelId, limit, before) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsListMessages, channelId, limit, before),
  sendChannelMessage: (input) => ipcRenderer.invoke(IPC_CHANNELS.channelsSendMessage, input),
  clearChannelHistory: (channelId) => ipcRenderer.invoke(IPC_CHANNELS.channelsClearHistory, channelId),
  compactChannel: (channelId) => ipcRenderer.invoke(IPC_CHANNELS.channelsCompact, channelId),
  stopChannelDispatch: (channelId, processId) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsStopDispatch, channelId, processId),
  reactChannelMessage: (messageId, emoji) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsReactMessage, messageId, emoji),
  editChannelMessage: (messageId, content) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsEditMessage, messageId, content),
  deleteChannelMessage: (messageId) => ipcRenderer.invoke(IPC_CHANNELS.channelsDeleteMessage, messageId),
  toggleChannelMessagePin: (messageId) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsTogglePinMessage, messageId),
  listPinnedChannelMessages: (channelId, limit) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsListPinnedMessages, channelId, limit),
  regenerateChannelMessage: (messageId) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsRegenerateMessage, messageId),
  searchChannelMessages: (channelId, query, limit) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsSearchMessages, channelId, query, limit),
  readChannelMessageWindow: (channelId, aroundMessageId, before, after) =>
    ipcRenderer.invoke(IPC_CHANNELS.channelsReadMessageWindow, channelId, aroundMessageId, before, after),
  markChannelRead: (channelId) => ipcRenderer.invoke(IPC_CHANNELS.channelsMarkRead, channelId),
  exportChannelMarkdown: (channelId) => ipcRenderer.invoke(IPC_CHANNELS.channelsExportMarkdown, channelId),

  listMailbox: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.mailboxList, agentId),
  sendMailbox: (input) => ipcRenderer.invoke(IPC_CHANNELS.mailboxSend, input),
  listSharedKv: (namespace) => ipcRenderer.invoke(IPC_CHANNELS.sharedKvList, namespace),
  setSharedKv: (input) => ipcRenderer.invoke(IPC_CHANNELS.sharedKvSet, input),
  deleteSharedKv: (namespace, key) => ipcRenderer.invoke(IPC_CHANNELS.sharedKvDelete, namespace, key),

  listWebhooks: () => ipcRenderer.invoke(IPC_CHANNELS.webhooksList),
  createWebhook: (input) => ipcRenderer.invoke(IPC_CHANNELS.webhooksCreate, input),
  deleteWebhook: (id) => ipcRenderer.invoke(IPC_CHANNELS.webhooksDelete, id),

  listWorkflows: () => ipcRenderer.invoke(IPC_CHANNELS.workflowsList),
  createWorkflow: (input) => ipcRenderer.invoke(IPC_CHANNELS.workflowsCreate, input),
  updateWorkflow: (input) => ipcRenderer.invoke(IPC_CHANNELS.workflowsUpdate, input),
  deleteWorkflow: (id) => ipcRenderer.invoke(IPC_CHANNELS.workflowsDelete, id),
  runWorkflow: (workflowId, input) => ipcRenderer.invoke(IPC_CHANNELS.workflowsRun, workflowId, input),
  resumeWorkflowRun: (runId, options) => ipcRenderer.invoke(IPC_CHANNELS.workflowsResumeRun, runId, options),
  resolveWorkflowApproval: (runId, input) =>
    ipcRenderer.invoke(IPC_CHANNELS.workflowsResolveApproval, runId, input),
  listWorkflowRuns: (workflowId) => ipcRenderer.invoke(IPC_CHANNELS.workflowsListRuns, workflowId),
  listEventTriggers: (eventType) => ipcRenderer.invoke(IPC_CHANNELS.heartbeatsListTriggers, eventType),
  createEventTrigger: (input) => ipcRenderer.invoke(IPC_CHANNELS.heartbeatsCreateTrigger, input),
  updateEventTrigger: (input) => ipcRenderer.invoke(IPC_CHANNELS.heartbeatsUpdateTrigger, input),
  deleteEventTrigger: (id) => ipcRenderer.invoke(IPC_CHANNELS.heartbeatsDeleteTrigger, id),
  listHeartbeatEvents: (limit, eventType) =>
    ipcRenderer.invoke(IPC_CHANNELS.heartbeatsListEvents, limit, eventType),
  listWatchdogAlerts: (options) => ipcRenderer.invoke(IPC_CHANNELS.watchdogListAlerts, options),
  runWatchdogSweep: () => ipcRenderer.invoke(IPC_CHANNELS.watchdogSweep),
  previewRoutineImpact: (routineId) => ipcRenderer.invoke(IPC_CHANNELS.routinesPreviewImpact, routineId),
  previewRoutineImpactDraft: (input) => ipcRenderer.invoke(IPC_CHANNELS.routinesPreviewDraftImpact, input),
  getAutomationHealthSummary: () => ipcRenderer.invoke(IPC_CHANNELS.automationGetHealth),

  listBridges: () => ipcRenderer.invoke(IPC_CHANNELS.bridgesList),
  createBridge: (input) => ipcRenderer.invoke(IPC_CHANNELS.bridgesCreate, input),
  toggleBridge: (id, enabled) => ipcRenderer.invoke(IPC_CHANNELS.bridgesToggle, id, enabled),
  deleteBridge: (id) => ipcRenderer.invoke(IPC_CHANNELS.bridgesDelete, id),
  testBridge: (id, text) => ipcRenderer.invoke(IPC_CHANNELS.bridgesTest, id, text),
  connectWhatsAppBridge: (id) => ipcRenderer.invoke(IPC_CHANNELS.bridgesConnectWhatsapp, id),
  disconnectWhatsAppBridge: (id) => ipcRenderer.invoke(IPC_CHANNELS.bridgesDisconnectWhatsapp, id),
  listRecentOutboundDeliveries: (limit) => ipcRenderer.invoke(IPC_CHANNELS.outboundListRecent, limit),

  getGitHubConnectorStatus: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsGithubStatus),
  connectGitHubConnector: (token) => ipcRenderer.invoke(IPC_CHANNELS.connectorsGithubConnect, token),
  disconnectGitHubConnector: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsGithubDisconnect),
  startGitHubDeviceFlow: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsGithubStartDeviceFlow),
  getGitHubDeviceFlow: (flowId) => ipcRenderer.invoke(IPC_CHANNELS.connectorsGithubGetDeviceFlow, flowId),
  cancelGitHubDeviceFlow: (flowId) =>
    ipcRenderer.invoke(IPC_CHANNELS.connectorsGithubCancelDeviceFlow, flowId),
  listGitHubRepos: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsGithubListRepos),
  listGitHubIssues: (repoFullName) =>
    ipcRenderer.invoke(IPC_CHANNELS.connectorsGithubListIssues, repoFullName),
  getOnePasswordStatus: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsOnePasswordStatus),
  connectOnePassword: (token) => ipcRenderer.invoke(IPC_CHANNELS.connectorsOnePasswordConnect, token),
  disconnectOnePassword: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsOnePasswordDisconnect),
  listOnePasswordLogins: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsOnePasswordListLogins),
  getBitwardenStatus: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsBitwardenStatus),
  connectBitwarden: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsBitwardenConnect, input),
  unlockBitwarden: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsBitwardenUnlock, input),
  disconnectBitwarden: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsBitwardenDisconnect),
  listBitwardenLogins: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsBitwardenListLogins),
  getProtonPassStatus: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsProtonStatus),
  listProtonPassLogins: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsProtonListLogins),
  queryAppleApp: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsAppleQuery, input),
  getComposioStatus: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsComposioStatus),
  connectComposio: (apiKey) => ipcRenderer.invoke(IPC_CHANNELS.connectorsComposioConnect, apiKey),
  disconnectComposio: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsComposioDisconnect),
  executeComposioAction: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsComposioExecute, input),
  getGoogleWorkspaceStatus: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsGoogleStatus),
  configureGoogleWorkspace: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsGoogleConfigure, input),
  startGoogleWorkspaceOAuth: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsGoogleStartOAuth, input),
  disconnectGoogleWorkspace: (clearClientConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.connectorsGoogleDisconnect, clearClientConfig),
  getLinkedInStatus: () => ipcRenderer.invoke(IPC_CHANNELS.connectorsLinkedInStatus),
  configureLinkedIn: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsLinkedInConfigure, input),
  startLinkedInOAuth: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsLinkedInStartOAuth, input),
  disconnectLinkedIn: (clearClientConfig) =>
    ipcRenderer.invoke(IPC_CHANNELS.connectorsLinkedInDisconnect, clearClientConfig),
  getConnectorOAuthFlow: (flowId) => ipcRenderer.invoke(IPC_CHANNELS.connectorsOAuthGetFlow, flowId),
  completeConnectorOAuth: (input) => ipcRenderer.invoke(IPC_CHANNELS.connectorsOAuthCompleteFlow, input),
  cancelConnectorOAuth: (flowId) => ipcRenderer.invoke(IPC_CHANNELS.connectorsOAuthCancelFlow, flowId),

  listVaultItems: () => ipcRenderer.invoke(IPC_CHANNELS.vaultList),
  createVaultItem: (input) => ipcRenderer.invoke(IPC_CHANNELS.vaultCreate, input),
  updateVaultItem: (input) => ipcRenderer.invoke(IPC_CHANNELS.vaultUpdate, input),
  deleteVaultItem: (id) => ipcRenderer.invoke(IPC_CHANNELS.vaultDelete, id),
  generateVaultTotp: (id) => ipcRenderer.invoke(IPC_CHANNELS.vaultGenerateTotp, id),
  listCombinedVaultLogins: () => ipcRenderer.invoke(IPC_CHANNELS.vaultListCombinedLogins),

  getComputerUseStatus: () => ipcRenderer.invoke(IPC_CHANNELS.computerUseStatus),
  setComputerUseEnabled: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.computerUseSetEnabled, enabled),
  runComputerUseAction: (input) => ipcRenderer.invoke(IPC_CHANNELS.computerUseAction, input),
  requestMacAutomation: (targets) => ipcRenderer.invoke(IPC_CHANNELS.macRequestAutomation, targets),

  voiceSpeak: (text) => ipcRenderer.invoke(IPC_CHANNELS.voiceSpeak, text),
  voiceStopSpeaking: () => ipcRenderer.invoke(IPC_CHANNELS.voiceStopSpeaking),
  voiceTranscribe: (input) => ipcRenderer.invoke(IPC_CHANNELS.voiceTranscribe, input),
  voiceGetStatus: () => ipcRenderer.invoke(IPC_CHANNELS.voiceGetStatus),
  voiceSetClientSpeaking: (speaking) => ipcRenderer.invoke(IPC_CHANNELS.voiceSetClientSpeaking, speaking),
  voiceHudToggle: (trigger) => ipcRenderer.invoke(IPC_CHANNELS.voiceHudToggle, trigger),
  voiceHudShow: (trigger) => ipcRenderer.invoke(IPC_CHANNELS.voiceHudShow, trigger),
  voiceHudHide: () => ipcRenderer.invoke(IPC_CHANNELS.voiceHudHide),
  voiceHudSetListening: (listening) => ipcRenderer.invoke(IPC_CHANNELS.voiceHudSetListening, listening),
  voiceHudReportStandby: (status) => ipcRenderer.invoke(IPC_CHANNELS.voiceHudReportStandby, status),
  spotlightToggle: (trigger, mode) => ipcRenderer.invoke(IPC_CHANNELS.spotlightToggle, trigger, mode),
  spotlightShow: (trigger, mode) => ipcRenderer.invoke(IPC_CHANNELS.spotlightShow, trigger, mode),
  spotlightHide: () => ipcRenderer.invoke(IPC_CHANNELS.spotlightHide),
  statusPillToggle: () => ipcRenderer.invoke(IPC_CHANNELS.statusPillToggle),
  statusPillShow: () => ipcRenderer.invoke(IPC_CHANNELS.statusPillShow),
  statusPillHide: () => ipcRenderer.invoke(IPC_CHANNELS.statusPillHide),
  statusPillSetMeetingRecording: (active: boolean) =>
    ipcRenderer.invoke(IPC_CHANNELS.statusPillSetMeetingRecording, active),
  screenContextListWindows: () => ipcRenderer.invoke(IPC_CHANNELS.screenContextListWindows),
  screenContextCaptureWindow: (input) => ipcRenderer.invoke(IPC_CHANNELS.screenContextCaptureWindow, input),
  screenContextPickArea: () => ipcRenderer.invoke(IPC_CHANNELS.screenContextPickArea),
  screenContextInspectElement: (input) => ipcRenderer.invoke(IPC_CHANNELS.screenContextInspectElement, input),
  listMeetingNotes: (agentId, limit) => ipcRenderer.invoke(IPC_CHANNELS.meetingsList, agentId, limit),
  summarizeMeetingAudio: (input) => ipcRenderer.invoke(IPC_CHANNELS.meetingsSummarizeAudio, input),
  deleteMeetingNote: (id) => ipcRenderer.invoke(IPC_CHANNELS.meetingsDelete, id),

  listHostedSites: () => ipcRenderer.invoke(IPC_CHANNELS.hostedSitesList),
  createHostedSite: (input) => ipcRenderer.invoke(IPC_CHANNELS.hostedSitesCreate, input),
  startHostedSite: (id) => ipcRenderer.invoke(IPC_CHANNELS.hostedSitesStart, id),
  stopHostedSite: (id) => ipcRenderer.invoke(IPC_CHANNELS.hostedSitesStop, id),
  deleteHostedSite: (id) => ipcRenderer.invoke(IPC_CHANNELS.hostedSitesDelete, id),

  checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.updatesCheck),
  exportInstanceBundleFile: () => ipcRenderer.invoke(IPC_CHANNELS.bundleExportFile),
  importInstanceBundleFile: () => ipcRenderer.invoke(IPC_CHANNELS.bundleImportFile),
  previewInstanceBundle: (input) => ipcRenderer.invoke(IPC_CHANNELS.bundlePreview, input),
  importInstanceBundleWithOptions: (input) => ipcRenderer.invoke(IPC_CHANNELS.bundleImportWithOptions, input),
  listBundleImportBatches: () => ipcRenderer.invoke(IPC_CHANNELS.bundleListBatches),
  rollbackBundleImportBatch: (batchId) => ipcRenderer.invoke(IPC_CHANNELS.bundleRollback, batchId),
  runBackupRestoreDrillFile: (options) => ipcRenderer.invoke(IPC_CHANNELS.backupDrillFile, options),
  runLiveBackupDrill: () => ipcRenderer.invoke(IPC_CHANNELS.backupDrillLive),
  installMarketplaceSkill: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsInstallMarketplace, input),
  installSkillFromUrl: (url, agentId, selectedSlugs) =>
    ipcRenderer.invoke(IPC_CHANNELS.skillsInstallFromUrl, url, agentId, selectedSlugs),
  inspectSkillSource: (source) => ipcRenderer.invoke(IPC_CHANNELS.skillsInspectSource, source),
  importSkillZip: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsImportZip, input),
  deleteSkill: (skillPath) => ipcRenderer.invoke(IPC_CHANNELS.skillsDelete, skillPath),
  getSkillStudioDetail: (skillPath) => ipcRenderer.invoke(IPC_CHANNELS.skillsGetStudioDetail, skillPath),
  saveSkillStudio: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsSaveStudio, input),
  rollbackSkillRevision: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsRollbackRevision, input),
  setSkillPinned: (skillPath, pinned) => ipcRenderer.invoke(IPC_CHANNELS.skillsSetPinned, skillPath, pinned),
  restoreArchivedSkill: (skillPath) => ipcRenderer.invoke(IPC_CHANNELS.skillsRestoreArchived, skillPath),
  testSkillStudio: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsTestStudio, input),
  saveRecordedBrowserSkill: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsSaveRecordedBrowser, input),
  runRecordedBrowserSkill: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsRunRecordedBrowser, input),
  applyRecordedSkillRepair: (input) => ipcRenderer.invoke(IPC_CHANNELS.skillsApplyRecordedRepair, input),
  listTaskLeases: (options) => ipcRenderer.invoke(IPC_CHANNELS.taskLeasesList, options),
  releaseTaskLease: (leaseId) => ipcRenderer.invoke(IPC_CHANNELS.taskLeasesRelease, leaseId),
  listProjects: (status) => ipcRenderer.invoke(IPC_CHANNELS.projectsList, status),
  createProject: (input) => ipcRenderer.invoke(IPC_CHANNELS.projectsCreate, input),
  updateProject: (input) => ipcRenderer.invoke(IPC_CHANNELS.projectsUpdate, input),
  deleteProject: (id) => ipcRenderer.invoke(IPC_CHANNELS.projectsDelete, id),
  listIssues: (filter) => ipcRenderer.invoke(IPC_CHANNELS.issuesList, filter),
  listIssuesPage: (filter) => ipcRenderer.invoke(IPC_CHANNELS.issuesListPage, filter),
  createIssue: (input) => ipcRenderer.invoke(IPC_CHANNELS.issuesCreate, input),
  updateIssue: (input) => ipcRenderer.invoke(IPC_CHANNELS.issuesUpdate, input),
  deleteIssue: (id) => ipcRenderer.invoke(IPC_CHANNELS.issuesDelete, id),
  listIssueComments: (issueId) => ipcRenderer.invoke(IPC_CHANNELS.issuesListComments, issueId),
  addIssueComment: (input) => ipcRenderer.invoke(IPC_CHANNELS.issuesAddComment, input),

  // Wave 17A: Persistent Canvas Artifacts, Versioning & Inline Comments
  listArtifacts: (filter) => ipcRenderer.invoke(IPC_CHANNELS.artifactsList, filter),
  getArtifact: (id) => ipcRenderer.invoke(IPC_CHANNELS.artifactsGet, id),
  createArtifact: (input) => ipcRenderer.invoke(IPC_CHANNELS.artifactsCreate, input),
  updateArtifact: (input) => ipcRenderer.invoke(IPC_CHANNELS.artifactsUpdate, input),
  deleteArtifact: (id) => ipcRenderer.invoke(IPC_CHANNELS.artifactsDelete, id),
  listArtifactVersions: (artifactId) => ipcRenderer.invoke(IPC_CHANNELS.artifactsListVersions, artifactId),
  restoreArtifactVersion: (input) => ipcRenderer.invoke(IPC_CHANNELS.artifactsRestoreVersion, input),
  listArtifactComments: (artifactId, status) =>
    ipcRenderer.invoke(IPC_CHANNELS.artifactsListComments, artifactId, status),
  addArtifactComment: (input) => ipcRenderer.invoke(IPC_CHANNELS.artifactsAddComment, input),
  resolveArtifactComment: (input) => ipcRenderer.invoke(IPC_CHANNELS.artifactsResolveComment, input),
  focusMainWindow: (agentId) => ipcRenderer.invoke(IPC_CHANNELS.appFocusMain, agentId),

  listThemes: () => ipcRenderer.invoke(IPC_CHANNELS.themesList),
  getActiveThemeId: () => ipcRenderer.invoke(IPC_CHANNELS.themesGetActive),
  setActiveThemeId: (themeId) => ipcRenderer.invoke(IPC_CHANNELS.themesSetActive, themeId),
  exportDiagnostics: () => ipcRenderer.invoke(IPC_CHANNELS.diagnosticsExport),
  getRemoteDesktopStatus: (target, adminPin) =>
    ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopGetStatus, target, adminPin),
  createRemoteDesktopSession: (input) => ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopCreateSession, input),
  selectRemoteDesktopDisplay: (sessionId, displayId, target, adminPin) =>
    ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopSelectDisplay, sessionId, displayId, target, adminPin),
  testRemoteDesktopFrame: (displayId, target, adminPin) =>
    ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopTestFrame, displayId, target, adminPin),
  closeRemoteDesktopSession: (sessionId, adminPin) =>
    ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopCloseSession, sessionId, adminPin),
  sendRemoteDesktopInput: (input, adminPin) =>
    ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopSendInput, input, adminPin),
  startRemoteDesktopStream: () =>
    Promise.reject(new Error("Live Remote Desktop stream requires a Remote VPS connection.")),
  updateRemoteDesktopStream: () => Promise.resolve(),
  stopRemoteDesktopStream: () => Promise.resolve(),
  testDesktopNotification: (title, body) => ipcRenderer.invoke(IPC_CHANNELS.notificationsTest, title, body),

  onStreamEvent: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: WsServerEvent) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.streamEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.streamEvent, handler);
    };
  },
  onBrowserState: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: EmbeddedBrowserState) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.browserStateEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.browserStateEvent, handler);
    };
  },
  onHudFocusAgent: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, agentId: string) => {
      callback(agentId);
    };
    ipcRenderer.on(IPC_CHANNELS.hudFocusAgentEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.hudFocusAgentEvent, handler);
    };
  },
  onAppQuitWarning: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { expiresInMs: number; busyCount: number },
    ) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.appQuitWarningEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.appQuitWarningEvent, handler);
    };
  },
  onVoiceHudTrigger: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { open: boolean; trigger: "shortcut" | "tray" | "wake-word" | "ui" },
    ) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.voiceHudTriggerEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.voiceHudTriggerEvent, handler);
    };
  },
  onSpotlightTrigger: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: {
        open: boolean;
        trigger: "shortcut" | "tray" | "pill" | "ui";
        mode?: "chat" | "capture" | "meeting";
      },
    ) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.spotlightTriggerEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.spotlightTriggerEvent, handler);
    };
  },
  onVoiceHudSettingsSync: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: { voiceAssistantEnabled: boolean; voiceWakeWordEnabled: boolean },
    ) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.voiceHudSettingsSyncEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.voiceHudSettingsSyncEvent, handler);
    };
  },
  onVoiceSpeakingChanged: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: { speaking: boolean }) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.voiceSpeakingChangedEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.voiceSpeakingChangedEvent, handler);
    };
  },
  onRemoteDesktopFrame: () => () => {},
  onRemoteDesktopVideoPacket: () => () => {},
  onRemoteDesktopState: () => () => {},
};

let activeServerId = "local";
let initialized = false;

ipcRenderer.on(
  IPC_CHANNELS.remoteConnectionStateEvent,
  (_event: Electron.IpcRendererEvent, payload: RemoteConnectionState) => {
    if (payload && typeof payload.activeServerId === "string") {
      if (payload.activeServerId !== activeServerId) {
        preloadSessionAdminPin = null;
      }
      activeServerId = payload.activeServerId;
      initialized = true;
    }
  },
);

let adminPinPrompter:
  | ((context: {
      profileId: string;
      profileName: string;
      method: string;
      path: string;
      error: string;
    }) => Promise<{ pin: string; saveToProfile?: boolean } | null>)
  | null = null;
let preloadSessionAdminPin: string | null = null;

function applyActiveServerId(nextServerId: string): void {
  if (initialized && activeServerId !== nextServerId) {
    preloadSessionAdminPin = null;
  }
  activeServerId = nextServerId;
  initialized = true;
}

const remoteControlApi: SapBotRemoteControlApi = {
  listProfiles: () => ipcRenderer.invoke(IPC_CHANNELS.remoteProfilesList),
  probeAllHostsOverview: () => ipcRenderer.invoke(IPC_CHANNELS.remoteProbeAllHosts),
  getConnectionState: async () => {
    const state = (await ipcRenderer.invoke(IPC_CHANNELS.remoteConnectionGetState)) as RemoteConnectionState;
    applyActiveServerId(state.activeServerId);
    return state;
  },
  connectWithCredentials: async (input) => {
    const res = await ipcRenderer.invoke(IPC_CHANNELS.remoteProfileConnectCredentials, input);
    await remoteControlApi.getConnectionState();
    return res;
  },
  connectWithToken: async (input) => {
    const res = await ipcRenderer.invoke(IPC_CHANNELS.remoteProfileConnectToken, input);
    await remoteControlApi.getConnectionState();
    return res;
  },
  updateProfile: (input) => ipcRenderer.invoke(IPC_CHANNELS.remoteProfileUpdate, input),
  removeProfile: async (profileId) => {
    const res = (await ipcRenderer.invoke(IPC_CHANNELS.remoteProfileRemove, profileId)) as {
      removed: boolean;
      activeServerId: string;
    };
    applyActiveServerId(res.activeServerId);
    return res;
  },
  activateServer: async (serverId) => {
    const state = (await ipcRenderer.invoke(
      IPC_CHANNELS.remoteProfileActivate,
      serverId,
    )) as RemoteConnectionState;
    applyActiveServerId(state.activeServerId);
    return state;
  },
  probeProfile: (profileId) => ipcRenderer.invoke(IPC_CHANNELS.remoteProfileProbe, profileId),
  setVpsAdminPin: (input) => ipcRenderer.invoke(IPC_CHANNELS.remoteProfileSetAdminPin, input),
  clearVpsAdminPin: (input) => ipcRenderer.invoke(IPC_CHANNELS.remoteProfileClearAdminPin, input),
  httpRequest: async (input) => {
    try {
      return await ipcRenderer.invoke(IPC_CHANNELS.remoteHttpRequest, input);
    } catch (err) {
      if (err instanceof Error) {
        const cleaned = err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, "");
        throw new Error(cleaned || err.message);
      }
      throw err;
    }
  },
  uploadLocalAttachments: () => ipcRenderer.invoke(IPC_CHANNELS.remoteUploadAttachment),
  pickLocalDirectory: () => localApi.pickDirectory(),
  checkDesktopUpdates: () => localApi.checkForUpdates(),
  getLocalPersonalSettings: () => localApi.getPersonalSettings(),
  updateLocalPersonalSettings: (patch) => localApi.updatePersonalSettings(patch),
  setAdminPinPrompter: (handler) => {
    adminPinPrompter = handler;
    return () => {
      if (adminPinPrompter === handler) {
        adminPinPrompter = null;
      }
    };
  },
  setSessionAdminPin: (pin) => {
    preloadSessionAdminPin = pin?.trim() || null;
  },
  getAdminUnlockStatus: () =>
    remoteControlApi.httpRequest({
      method: "GET",
      path: "/api/admin/unlock-status",
    }) as Promise<AdminUnlockStatus>,
  unlockAdminSession: async (pin, ttlMinutes) => {
    const clean = pin.trim();
    const res = (await remoteControlApi.httpRequest({
      method: "POST",
      path: "/api/admin/unlock",
      body: { pin: clean, ...(ttlMinutes !== undefined ? { ttlMinutes } : {}) },
    })) as AdminUnlockStatus;
    preloadSessionAdminPin = null;
    return res;
  },
  lockAdminSession: async (all = false) => {
    preloadSessionAdminPin = null;
    return (await remoteControlApi.httpRequest({
      method: "POST",
      path: "/api/admin/lock",
      body: all ? { all: true } : {},
    })) as AdminUnlockStatus;
  },
  exportBundleFile: async () => {
    try {
      return await ipcRenderer.invoke(IPC_CHANNELS.remoteExportBundleFile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/admin pin/i.test(msg) || !adminPinPrompter) throw err;
      preloadSessionAdminPin = null;
      const state = await remoteControlApi.getConnectionState().catch(() => null);
      const profileId = state?.activeProfile?.id ?? (activeServerId !== "local" ? activeServerId : "remote");
      const profileName = state?.activeProfile?.name ?? state?.descriptor?.name ?? "Remote VPS";
      const result = await adminPinPrompter({
        profileId,
        profileName,
        method: "GET",
        path: "/api/bundle/export",
        error: msg,
      });
      if (!result?.pin?.trim()) throw err;
      const cleanPin = result.pin.trim();
      if (!remoteControlApi.unlockAdminSession) {
        throw new Error("Admin session unlock is unavailable.");
      }
      const unlockStatus = await remoteControlApi.unlockAdminSession(cleanPin);
      if (!unlockStatus?.unlocked) {
        throw new Error("Failed to unlock admin session with the provided Admin PIN.");
      }
      if (result.saveToProfile && state?.activeProfile?.id) {
        await remoteControlApi
          .updateProfile({ id: state.activeProfile.id, adminPin: cleanPin })
          .catch(() => {});
      }
      return await ipcRenderer.invoke(IPC_CHANNELS.remoteExportBundleFile);
    }
  },
  importBundleFile: async () => {
    try {
      return await ipcRenderer.invoke(IPC_CHANNELS.remoteImportBundleFile);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/admin pin/i.test(msg) || !adminPinPrompter) throw err;
      preloadSessionAdminPin = null;
      const state = await remoteControlApi.getConnectionState().catch(() => null);
      const profileId = state?.activeProfile?.id ?? (activeServerId !== "local" ? activeServerId : "remote");
      const profileName = state?.activeProfile?.name ?? state?.descriptor?.name ?? "Remote VPS";
      const result = await adminPinPrompter({
        profileId,
        profileName,
        method: "POST",
        path: "/api/bundle/import",
        error: msg,
      });
      if (!result?.pin?.trim()) throw err;
      const cleanPin = result.pin.trim();
      if (!remoteControlApi.unlockAdminSession) {
        throw new Error("Admin session unlock is unavailable.");
      }
      const unlockStatus = await remoteControlApi.unlockAdminSession(cleanPin);
      if (!unlockStatus?.unlocked) {
        throw new Error("Failed to unlock admin session with the provided Admin PIN.");
      }
      if (result.saveToProfile && state?.activeProfile?.id) {
        await remoteControlApi
          .updateProfile({ id: state.activeProfile.id, adminPin: cleanPin })
          .catch(() => {});
      }
      return await ipcRenderer.invoke(IPC_CHANNELS.remoteImportBundleFile);
    }
  },
  pullFullBackupToLocal: async (input) => {
    const initialPin = input?.adminPin?.trim() || undefined;
    try {
      const res = await ipcRenderer.invoke(IPC_CHANNELS.remotePullFullBackupToLocal, {
        ...(input ?? {}),
        ...(initialPin ? { adminPin: initialPin } : {}),
      });
      await remoteControlApi.getConnectionState();
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/admin pin/i.test(msg) || !adminPinPrompter || input?.adminPin?.trim()) {
        throw err;
      }
      preloadSessionAdminPin = null;
      const profilesRes = await remoteControlApi.listProfiles().catch(() => null);
      const targetProfile = input?.profileId
        ? profilesRes?.profiles.find((p) => p.id === input.profileId)
        : undefined;
      const result = await adminPinPrompter({
        profileId: targetProfile?.id ?? input?.profileId ?? "remote",
        profileName: targetProfile?.name ?? "Remote VPS",
        method: "GET",
        path: "/api/backup/full",
        error: msg,
      });
      if (!result?.pin?.trim()) {
        throw err;
      }
      const cleanPin = result.pin.trim();
      preloadSessionAdminPin = null;
      if (result.saveToProfile && targetProfile?.id) {
        await remoteControlApi.updateProfile({ id: targetProfile.id, adminPin: cleanPin }).catch(() => {});
      }
      const retried = await ipcRenderer.invoke(IPC_CHANNELS.remotePullFullBackupToLocal, {
        ...(input ?? {}),
        adminPin: cleanPin,
      });
      await remoteControlApi.getConnectionState();
      return retried;
    }
  },
  getMacNodeConfig: () => ipcRenderer.invoke(IPC_CHANNELS.macNodeGetConfig),
  updateMacNodeConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.macNodeUpdateConfig, patch),
  getMacNodeStatus: () => ipcRenderer.invoke(IPC_CHANNELS.macNodeGetStatus),
  triggerMacNodeKillSwitch: (reason) => ipcRenderer.invoke(IPC_CHANNELS.macNodeKillSwitch, reason),
  clearMacNodeAudit: () => ipcRenderer.invoke(IPC_CHANNELS.macNodeClearAudit),
  startRemoteDesktopStream: (params) => ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopStartStream, params),
  updateRemoteDesktopStream: (params) => ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopUpdateStream, params),
  stopRemoteDesktopStream: () => ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopStopStream),
  sendRemoteDesktopStreamInput: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.remoteDesktopSendStreamInput, input),
  onRemoteDesktopFrame: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: RemoteDesktopFrame) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.remoteDesktopFrameEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.remoteDesktopFrameEvent, handler);
    };
  },
  onRemoteDesktopVideoPacket: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: Parameters<NonNullable<SapBotDesktopApi["onRemoteDesktopVideoPacket"]>>[0] extends (
        pkt: infer P,
      ) => void
        ? P
        : never,
    ) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.remoteDesktopVideoPacketEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.remoteDesktopVideoPacketEvent, handler);
    };
  },
  onRemoteDesktopState: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: RemoteDesktopStreamStateEvent) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.remoteDesktopStateEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.remoteDesktopStateEvent, handler);
    };
  },
  onStreamEvent: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: WsServerEvent) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.remoteStreamEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.remoteStreamEvent, handler);
    };
  },
  onConnectionState: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: RemoteConnectionState) => {
      applyActiveServerId(payload.activeServerId);
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.remoteConnectionStateEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.remoteConnectionStateEvent, handler);
    };
  },
  onMacNodeState: (callback) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: Awaited<ReturnType<SapBotRemoteControlApi["getMacNodeStatus"]>>,
    ) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.macNodeStateEvent, handler);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.macNodeStateEvent, handler);
    };
  },
};

let initAttempt: Promise<unknown> | null = remoteControlApi.getConnectionState().catch(() => null);

function ensureInitialized(): Promise<unknown> {
  if (initialized) return Promise.resolve();
  if (!initAttempt) {
    initAttempt = remoteControlApi.getConnectionState().catch(() => null);
  }
  return initAttempt.then(() => {
    if (!initialized) {
      // Transient startup IPC failure — retry once more before falling back to local
      initAttempt = null;
      return remoteControlApi.getConnectionState().catch(() => {
        if (!initialized) {
          activeServerId = "local";
          initialized = true;
        }
        return null;
      });
    }
    return null;
  });
}

const remoteApi: SapBotDesktopApi = createRemoteBridgeDesktopApi({
  getAppInfo: () => localApi.getAppInfo(),
  getConnectionState: () => remoteControlApi.getConnectionState(),
  getSessionAdminPin: () => preloadSessionAdminPin,
  setSessionAdminPin: (pin) => {
    preloadSessionAdminPin = pin?.trim() || null;
  },
  request: <T = unknown>(method: string, path: string, body?: unknown, adminPin?: string) => {
    const effectivePin = adminPin?.trim() || undefined;
    return remoteControlApi.httpRequest({
      method,
      path,
      body,
      ...(effectivePin ? { adminPin: effectivePin } : {}),
    }) as Promise<T>;
  },
  uploadLocalAttachments: () => remoteControlApi.uploadLocalAttachments(),
  exportBundleFile: () => remoteControlApi.exportBundleFile(),
  importBundleFile: () => remoteControlApi.importBundleFile(),
  onStreamEvent: (callback) => remoteControlApi.onStreamEvent(callback),
  onConnectionState: (callback) => remoteControlApi.onConnectionState(callback),
  promptForAdminPin: async ({ method, path, error }) => {
    preloadSessionAdminPin = null;
    if (!adminPinPrompter) return null;
    const state = await remoteControlApi.getConnectionState().catch(() => null);
    const profileId = state?.activeProfile?.id ?? activeServerId;
    const profileName = state?.activeProfile?.name ?? state?.descriptor?.name ?? "Remote VPS";
    const result = await adminPinPrompter({
      profileId,
      profileName,
      method,
      path,
      error,
    });
    if (!result?.pin?.trim()) return null;
    const cleanPin = result.pin.trim();
    preloadSessionAdminPin = null;
    await remoteControlApi.unlockAdminSession?.(cleanPin).catch(() => {});
    if (result.saveToProfile && state?.activeProfile?.id) {
      await remoteControlApi
        .updateProfile({
          id: state.activeProfile.id,
          adminPin: cleanPin,
        })
        .catch(() => {});
    }
    return cleanPin;
  },
  setVpsAdminPin: async (pin, ownerPassword, currentPin) => {
    const state = await remoteControlApi.getConnectionState();
    if (!state.activeProfile) {
      throw new Error("No active remote server selected.");
    }
    await remoteControlApi.setVpsAdminPin({
      profileId: state.activeProfile.id,
      pin,
      ...(currentPin ? { currentPin } : {}),
      ...(ownerPassword ? { ownerPassword } : {}),
    });
  },
  clearVpsAdminPin: async (currentPin) => {
    const state = await remoteControlApi.getConnectionState();
    if (!state.activeProfile) {
      throw new Error("No active remote server selected.");
    }
    await remoteControlApi.clearVpsAdminPin({
      profileId: state.activeProfile.id,
      ...(currentPin ? { currentPin } : {}),
    });
  },
  openExternalUrl: (url) => localApi.openExternalUrl(url),
  renderQrDataUrl: (value) => localApi.renderQrDataUrl?.(value) ?? Promise.resolve(null),
  awaitOAuthLoopbackRelay: (port) =>
    localApi.awaitOAuthLoopbackRelay?.(port) ?? Promise.resolve({ ok: false, reason: "unsupported" }),
  cancelOAuthLoopbackRelay: (port) => localApi.cancelOAuthLoopbackRelay?.(port) ?? Promise.resolve(),
  focusMainWindow: (agentId) => localApi.focusMainWindow(agentId),
  testDesktopNotification: (title, body) =>
    localApi.testDesktopNotification
      ? localApi.testDesktopNotification(title, body)
      : Promise.resolve({ ok: true }),
  syncLocalPersonalSettings: (patch) => localApi.updatePersonalSettings(patch),
  remoteDesktopStream: {
    startRemoteDesktopStream: remoteControlApi.startRemoteDesktopStream,
    updateRemoteDesktopStream: remoteControlApi.updateRemoteDesktopStream,
    stopRemoteDesktopStream: remoteControlApi.stopRemoteDesktopStream,
    sendRemoteDesktopStreamInput: remoteControlApi.sendRemoteDesktopStreamInput,
    onRemoteDesktopFrame: remoteControlApi.onRemoteDesktopFrame,
    onRemoteDesktopVideoPacket: remoteControlApi.onRemoteDesktopVideoPacket,
    onRemoteDesktopState: remoteControlApi.onRemoteDesktopState,
  },
  browserFallback: {
    browserOpen: localApi.browserOpen,
    browserNavigate: localApi.browserNavigate,
    browserGetState: localApi.browserGetState,
    browserNewTab: localApi.browserNewTab,
    browserSelectTab: localApi.browserSelectTab,
    browserCloseTab: localApi.browserCloseTab,
    browserGoBack: localApi.browserGoBack,
    browserGoForward: localApi.browserGoForward,
    browserReload: localApi.browserReload,
    browserTogglePip: localApi.browserTogglePip,
    browserSetTakeover: localApi.browserSetTakeover,
    browserRecorderStart: localApi.browserRecorderStart,
    browserRecorderStop: localApi.browserRecorderStop,
    browserSetBounds: localApi.browserSetBounds,
    browserClose: localApi.browserClose,
    onBrowserState: localApi.onBrowserState,
    onHudFocusAgent: localApi.onHudFocusAgent,
  },
  voiceFallback: {
    voiceSpeak: localApi.voiceSpeak,
    voiceStopSpeaking: localApi.voiceStopSpeaking,
    voiceTranscribe: localApi.voiceTranscribe,
    voiceGetStatus: localApi.voiceGetStatus,
    voiceSetClientSpeaking: localApi.voiceSetClientSpeaking,
    voiceHudToggle: localApi.voiceHudToggle,
    voiceHudShow: localApi.voiceHudShow,
    voiceHudHide: localApi.voiceHudHide,
    voiceHudSetListening: localApi.voiceHudSetListening,
    voiceHudReportStandby: localApi.voiceHudReportStandby,
    onVoiceHudTrigger: localApi.onVoiceHudTrigger,
    onVoiceHudSettingsSync: localApi.onVoiceHudSettingsSync,
    onVoiceSpeakingChanged: localApi.onVoiceSpeakingChanged,
  },
  nativeOverlayFallback: {
    spotlightToggle: localApi.spotlightToggle,
    spotlightShow: localApi.spotlightShow,
    spotlightHide: localApi.spotlightHide,
    statusPillToggle: localApi.statusPillToggle,
    statusPillShow: localApi.statusPillShow,
    statusPillHide: localApi.statusPillHide,
    statusPillSetMeetingRecording: localApi.statusPillSetMeetingRecording,
    screenContextListWindows: localApi.screenContextListWindows,
    screenContextCaptureWindow: localApi.screenContextCaptureWindow,
    screenContextPickArea: localApi.screenContextPickArea,
    screenContextInspectElement: localApi.screenContextInspectElement,
    listMeetingNotes: localApi.listMeetingNotes,
    summarizeMeetingAudio: localApi.summarizeMeetingAudio,
    deleteMeetingNote: localApi.deleteMeetingNote,
    onSpotlightTrigger: localApi.onSpotlightTrigger,
  },
});

const passthroughKeys = new Set<keyof SapBotDesktopApi>([
  "quitAppNow",
  "getAdminPinBiometricStatus",
  "saveAdminPinBiometric",
  "clearAdminPinBiometric",
  "unlockAdminPinBiometric",
  "onStreamEvent",
  "onBrowserState",
  "onHudFocusAgent",
  "onAppQuitWarning",
  "onVoiceHudTrigger",
  "onSpotlightTrigger",
  "onVoiceHudSettingsSync",
  "onVoiceSpeakingChanged",
  "onRemoteDesktopFrame",
  "onRemoteDesktopVideoPacket",
  "onRemoteDesktopState",
  "remote",
]);

const hybridApi = {} as Record<string, unknown>;
for (const key of Object.keys(localApi) as Array<keyof SapBotDesktopApi>) {
  if (passthroughKeys.has(key)) continue;
  hybridApi[key] = (...args: unknown[]) => {
    const invoke = () => {
      const target = activeServerId === "local" ? localApi : remoteApi;
      const fn = target[key] as (...a: unknown[]) => unknown;
      return fn(...args);
    };
    if (!initialized) {
      return ensureInitialized().then(() => invoke());
    }
    return invoke();
  };
}

hybridApi.onStreamEvent = (callback: (event: WsServerEvent) => void) => {
  const offLocal = localApi.onStreamEvent((event) => {
    if (activeServerId === "local") {
      callback(event);
    }
  });
  const offRemote = remoteControlApi.onStreamEvent((event) => {
    if (activeServerId !== "local") {
      callback(event);
    }
  });
  return () => {
    offLocal();
    offRemote();
  };
};
hybridApi.listHostDirectories = async (dirPath?: string) => {
  if (!initialized) {
    await ensureInitialized();
  }
  if (activeServerId === "local" || !remoteApi.listHostDirectories) {
    throw new Error("Remote host directory listing is only available when connected to a remote host.");
  }
  return remoteApi.listHostDirectories(dirPath);
};
hybridApi.onBrowserState = (callback: (state: EmbeddedBrowserState) => void) => {
  const offLocal = localApi.onBrowserState((state) => {
    if (activeServerId === "local") {
      callback(state);
    }
  });
  const offRemote = remoteApi.onBrowserState((state) => {
    if (activeServerId !== "local") {
      callback(state);
    }
  });
  return () => {
    offLocal();
    offRemote();
  };
};
hybridApi.quitAppNow = localApi.quitAppNow;
hybridApi.getAdminPinBiometricStatus = async (targetId?: string) => {
  if (!initialized) await ensureInitialized();
  return localApi.getAdminPinBiometricStatus?.(targetId?.trim() || activeServerId || "local");
};
hybridApi.saveAdminPinBiometric = async (pin: string, targetId?: string) => {
  if (!initialized) await ensureInitialized();
  return localApi.saveAdminPinBiometric?.(pin, targetId?.trim() || activeServerId || "local");
};
hybridApi.clearAdminPinBiometric = async (targetId?: string) => {
  if (!initialized) await ensureInitialized();
  return localApi.clearAdminPinBiometric?.(targetId?.trim() || activeServerId || "local");
};
hybridApi.unlockAdminPinBiometric = async (input?: {
  targetId?: string;
  method?: "touchid" | "mac-password";
  reason?: string;
  macPassword?: string;
}) => {
  if (!initialized) await ensureInitialized();
  return localApi.unlockAdminPinBiometric?.({
    ...(input ?? {}),
    targetId: input?.targetId?.trim() || activeServerId || "local",
  });
};
hybridApi.onHudFocusAgent = localApi.onHudFocusAgent;
hybridApi.onAppQuitWarning = localApi.onAppQuitWarning;
hybridApi.onVoiceHudTrigger = localApi.onVoiceHudTrigger;
hybridApi.onSpotlightTrigger = localApi.onSpotlightTrigger;
hybridApi.onVoiceHudSettingsSync = localApi.onVoiceHudSettingsSync;
hybridApi.onVoiceSpeakingChanged = localApi.onVoiceSpeakingChanged;
hybridApi.onRemoteDesktopFrame = remoteControlApi.onRemoteDesktopFrame;
hybridApi.onRemoteDesktopVideoPacket = remoteControlApi.onRemoteDesktopVideoPacket;
hybridApi.onRemoteDesktopState = remoteControlApi.onRemoteDesktopState;
hybridApi.remote = remoteControlApi;

contextBridge.exposeInMainWorld("sapbot", hybridApi as unknown as SapBotDesktopApi);
