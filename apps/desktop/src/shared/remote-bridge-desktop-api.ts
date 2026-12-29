import {
  type Agent,
  type AgentDataQueryResult,
  type AgentDataTableSummary,
  type AgentGovernanceDraft,
  type AgentMailItem,
  type AgentWait,
  type AppleAppQueryResult,
  type Artifact,
  type ArtifactComment,
  type ArtifactVersion,
  type AuditLogListResult,
  type AuthDeviceSession,
  type AutomationHealthSummary,
  type BitwardenConnectorStatus,
  type BrowserFrameResult,
  type BrowserProxy,
  type BrowserRecorderStopResult,
  type BrowserTabState,
  type BrowserViewerInput,
  type BundleImportPreview,
  type BundleImportResult,
  type BundleRollbackResult,
  buildBranchThreadRequest,
  type Channel,
  type ChannelMessage,
  type CheckpointDiffResult,
  type CliImportResult,
  type CommandCenterOverview,
  type ComposioConnectorStatus,
  type ComputerUseResult,
  type ConfigImportBatchSummary,
  type ConnectorOAuthFlowStatus,
  type ConnectorVaultEntry,
  computeIssueCompletionPercent,
  type DailyBriefConfig,
  type DailyBriefRecord,
  type DesktopServerProfile,
  type EnvironmentDescriptor,
  type EstopStatus,
  type EvalSuiteReport,
  type EventTrigger,
  type ExternalAgent,
  type GitHubConnectorStatus,
  type GitHubDeviceFlowState,
  type GitHubIssueOrPr,
  type GitHubRepoSummary,
  type GoogleWorkspaceConnectorStatus,
  type HeartbeatEvent,
  type HostBridgeInfo,
  type HostedSite,
  type InitOwnerAccountInput,
  type InteractionRequest,
  type InvokeExternalAgentResult,
  type IssueListPage,
  type IssueStatusCounts,
  type KnowledgeArchitectureSummary,
  type KnowledgeRagIndexResult,
  type KnowledgeRagStatus,
  type KnowledgeSearchHit,
  type KnowledgeSyncConfig,
  type KnowledgeSyncConflict,
  type KnowledgeSyncScanResult,
  type LinkedInConnectorStatus,
  type LocalServerProbeResult,
  type MacAutomationResult,
  type McpOAuthFlowState,
  type McpPromptDescriptor,
  type McpPromptGetResult,
  type McpRegistryServerItem,
  type McpResourceDescriptor,
  type McpResourceReadResult,
  type McpServer,
  type MeetingNoteRecord,
  type MemoryAccessPreview,
  type MemoryCorrectionApplyResult,
  type MemoryCorrectionImpactPreview,
  type MemoryGraphQuery,
  type MemoryGraphResult,
  type MemoryItem,
  type MemorySearchHit,
  type Message,
  type MessageSearchHit,
  type MessagingBridge,
  type NotificationInboxItem,
  type NotificationInboxSummary,
  type NotificationPreferences,
  normalizeVpsConnectUrl,
  type OnePasswordConnectorStatus,
  type OutboundDeliverySummary,
  type PersonalSettings,
  type PreviewRoutineImpactDraftInput,
  type Project,
  type ProjectIssue,
  type ProjectIssueComment,
  type PromptModelComparisonResult,
  type PromptTemplate,
  type ProtonPassConnectorStatus,
  type ProviderAccount,
  type ProviderAuthFlowState,
  type ProviderAvailability,
  type ProviderConnectionTestResult,
  type ProviderCredentialSummary,
  type PushDeviceToken,
  type QueueItem,
  type ReadinessDiagnosticsSummary,
  type RemoteDesktopFrame,
  type RemoteDesktopInput,
  type RemoteDesktopInputResult,
  type RemoteDesktopSession,
  type RemoteDesktopStatus,
  type RemoteDesktopTarget,
  type RestoreCheckpointResult,
  type RestoreDrillReport,
  type RoutineFlowLink,
  type RoutineImpactPreview,
  type RoutineItem,
  type RunRecordedBrowserSkillResult,
  type SaveRecordedBrowserSkillResult,
  type ServerSettings,
  type SharedKvItem,
  type SignInProviderResult,
  type SkillSourcePreviewItem,
  type SkillStudioDetail,
  type SkillSummary,
  type SubagentWorktreeDiffResult,
  type SubagentWorktreeMergeResult,
  type SubagentWorktreeSummary,
  type SwarmBoardMessage,
  type SwarmSession,
  type SwarmSessionDetail,
  type SystemMetrics,
  type TaskLease,
  type TestSkillStudioResult,
  type ThemePalette,
  type Thread,
  type TurnCheckpoint,
  type UpdateCheckResult,
  type UsageExportResult,
  type UsageSummary,
  type VaultItem,
  type VaultTotpCode,
  type VoiceStatus,
  type VoiceSynthesizeResult,
  type VoiceTranscribeResult,
  type WatchdogAlert,
  type WatchdogSweepResult,
  type WebhookRoute,
  type Workflow,
  type WorkflowRun,
  type WorkspaceFileEntry,
  type WsServerEvent,
} from "@sapbot/contracts";
import type {
  AppInfo,
  EmbeddedBrowserState,
  FilePreviewResult,
  RemoteDesktopStreamParams,
  RemoteDesktopStreamStateEvent,
  RemoteDesktopVideoPacketEvent,
  SapBotDesktopApi,
} from "./desktop-api.js";
import { resolveRemoteOAuthRedirectUri } from "./interaction-ux.js";

export interface RemoteBridgeTransport {
  getAppInfo(): Promise<AppInfo>;
  getConnectionState(): Promise<{
    activeProfile: DesktopServerProfile | null;
    activeUrl: string | null;
    descriptor: EnvironmentDescriptor | null;
  }>;
  request<T = unknown>(method: string, path: string, body?: unknown, adminPin?: string): Promise<T>;
  uploadLocalAttachments(): Promise<
    ReturnType<SapBotDesktopApi["pickAttachments"]> extends Promise<infer U> ? U : never
  >;
  exportBundleFile(): ReturnType<SapBotDesktopApi["exportInstanceBundleFile"]>;
  importBundleFile(): ReturnType<SapBotDesktopApi["importInstanceBundleFile"]>;
  onStreamEvent(callback: (event: WsServerEvent) => void): () => void;
  setVpsAdminPin?: (pin: string, ownerPassword?: string, currentPin?: string) => Promise<void>;
  clearVpsAdminPin?: (currentPin?: string) => Promise<void>;
  openExternalUrl?: (url: string) => Promise<void>;
  renderQrDataUrl?: (value: string) => Promise<string | null>;
  awaitOAuthLoopbackRelay?: (
    port: number,
  ) => Promise<{ ok: boolean; callbackUrl?: string | null; reason?: string }>;
  cancelOAuthLoopbackRelay?: (port?: number) => Promise<void>;
  revealInFinder?: (targetPath: string) => Promise<void>;
  pickDirectory?: () => Promise<string | null>;
  focusMainWindow?: (agentId?: string) => Promise<void>;
  testDesktopNotification?: (title?: string, body?: string) => Promise<{ ok: boolean; error?: string }>;
  syncLocalPersonalSettings?: (patch: Partial<PersonalSettings>) => Promise<unknown>;
  promptForAdminPin?: (context: { method: string; path: string; error: string }) => Promise<string | null>;
  getSessionAdminPin?: () => string | null;
  setSessionAdminPin?: (pin: string | null) => void;
  onConnectionState?: (callback: (state: { activeServerId: string }) => void) => () => void;
  remoteDesktopStream?: {
    startRemoteDesktopStream: (params: RemoteDesktopStreamParams) => Promise<void>;
    updateRemoteDesktopStream: (params: {
      displayId?: string;
      fps?: number;
      maxWidth?: number;
    }) => Promise<void>;
    stopRemoteDesktopStream: () => Promise<void>;
    sendRemoteDesktopStreamInput?: (input: RemoteDesktopInput) => Promise<boolean>;
    onRemoteDesktopFrame: (callback: (frame: RemoteDesktopFrame) => void) => () => void;
    onRemoteDesktopVideoPacket?: (callback: (packet: RemoteDesktopVideoPacketEvent) => void) => () => void;
    onRemoteDesktopState: (callback: (event: RemoteDesktopStreamStateEvent) => void) => () => void;
  };
  browserFallback?: Pick<
    SapBotDesktopApi,
    | "browserOpen"
    | "browserNavigate"
    | "browserGetState"
    | "browserNewTab"
    | "browserSelectTab"
    | "browserCloseTab"
    | "browserGoBack"
    | "browserGoForward"
    | "browserReload"
    | "browserTogglePip"
    | "browserSetTakeover"
    | "browserRecorderStart"
    | "browserRecorderStop"
    | "browserSetBounds"
    | "browserClose"
    | "onBrowserState"
    | "onHudFocusAgent"
  >;
  voiceFallback?: Pick<
    SapBotDesktopApi,
    | "voiceSpeak"
    | "voiceStopSpeaking"
    | "voiceTranscribe"
    | "voiceGetStatus"
    | "voiceSetClientSpeaking"
    | "voiceHudToggle"
    | "voiceHudShow"
    | "voiceHudHide"
    | "voiceHudSetListening"
    | "voiceHudReportStandby"
    | "onVoiceHudTrigger"
    | "onVoiceHudSettingsSync"
    | "onVoiceSpeakingChanged"
  >;
  nativeOverlayFallback?: Pick<
    SapBotDesktopApi,
    | "spotlightToggle"
    | "spotlightShow"
    | "spotlightHide"
    | "statusPillToggle"
    | "statusPillShow"
    | "statusPillHide"
    | "statusPillSetMeetingRecording"
    | "screenContextListWindows"
    | "screenContextCaptureWindow"
    | "screenContextPickArea"
    | "screenContextInspectElement"
    | "listMeetingNotes"
    | "summarizeMeetingAudio"
    | "deleteMeetingNote"
    | "onSpotlightTrigger"
  >;
}

const DEFAULT_BROWSER_STATE: EmbeddedBrowserState = {
  open: false,
  url: "",
  title: "",
  loading: false,
  activeTabId: null,
  pipTabId: null,
  tabs: [],
};

function normalizeRemoteBrowserState(raw: unknown): EmbeddedBrowserState {
  if (!raw || typeof raw !== "object") {
    return DEFAULT_BROWSER_STATE;
  }
  const rec = raw as Record<string, unknown>;
  const rawTabs = Array.isArray(rec.tabs) ? rec.tabs : [];
  const tabs: BrowserTabState[] = rawTabs
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((t, index) => ({
      tabId: typeof t.tabId === "string" && t.tabId ? t.tabId : `vps-tab-${index + 1}`,
      title: typeof t.title === "string" ? t.title : "",
      url: typeof t.url === "string" ? t.url : "",
      loading: Boolean(t.loading),
      canGoBack: typeof t.canGoBack === "boolean" ? t.canGoBack : true,
      canGoForward: typeof t.canGoForward === "boolean" ? t.canGoForward : true,
      profileId: typeof t.profileId === "string" && t.profileId ? t.profileId : "default",
      takeoverActive: Boolean(t.takeoverActive),
      pipOpen: Boolean(t.pipOpen),
      recording: Boolean(t.recording),
      recordedActions: Array.isArray(t.recordedActions) ? t.recordedActions : [],
    }));
  const activeTabId =
    typeof rec.activeTabId === "string" && rec.activeTabId ? rec.activeTabId : (tabs[0]?.tabId ?? null);
  const activeTab = tabs.find((t) => t.tabId === activeTabId) ?? tabs[0];
  return {
    open: typeof rec.open === "boolean" ? rec.open : tabs.length > 0,
    url: typeof rec.url === "string" ? rec.url : (activeTab?.url ?? ""),
    title: typeof rec.title === "string" ? rec.title : (activeTab?.title ?? ""),
    loading: Boolean(rec.loading),
    activeTabId,
    pipTabId: typeof rec.pipTabId === "string" ? rec.pipTabId : null,
    tabs,
    ...(typeof rec.engine === "string" ? { engine: rec.engine } : {}),
    ...(typeof rec.headless === "boolean" ? { headless: rec.headless } : {}),
  };
}

export function isAdminPinPromptError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return (
    /remote admin pin required|invalid remote admin pin|admin pin (?:re-entry )?(?:is )?required|invalid admin pin/i.test(
      msg,
    ) && !/not configured|locked for/i.test(msg)
  );
}

const REMOTE_SYNCED_PERSONAL_KEYS: ReadonlyArray<keyof PersonalSettings> = [
  "language",
  "profileHandle",
  "desktopNotifications",
  "notificationPreview",
  "serverMuted",
  "serverNotificationLevel",
  "taskSound",
  "voiceAssistantEnabled",
  "voiceWakeWordEnabled",
  "voiceWakePhrases",
  "voiceShortcut",
  "voiceAutoSpeak",
  "dictationModel",
  "spokenLanguage",
  "readRepliesAloud",
  "speechModel",
  "speechVoice",
  "speechVoiceId",
  "speechVoiceEn",
  "speechSpeed",
  "appearanceMode",
  "transparentWindow",
];

export function extractSyncedRemotePersonalSettings(
  settings: Partial<PersonalSettings>,
): Partial<PersonalSettings> {
  const out: Record<string, unknown> = {};
  for (const key of REMOTE_SYNCED_PERSONAL_KEYS) {
    if (settings[key] !== undefined) {
      out[key] = settings[key];
    }
  }
  return out as Partial<PersonalSettings>;
}

const enc = (value: string): string => encodeURIComponent(value);

export function createRemoteBridgeDesktopApi(transport: RemoteBridgeTransport): SapBotDesktopApi {
  let localSessionAdminPin: string | null = null;
  let pendingAdminPinPrompt: Promise<string | null> | null = null;
  let cachedSpeechModel: PersonalSettings["speechModel"] | null = null;
  let activePlayback: { stop: () => void } | null = null;
  let lastActiveServerId: string | null = null;
  let settingsEpoch = 0;
  let lastSync: { key: string } | null = null;

  const syncLocalSettings = (settings: Partial<PersonalSettings>) => {
    if (!transport.syncLocalPersonalSettings) return;
    const synced = extractSyncedRemotePersonalSettings(settings);
    if (Object.keys(synced).length === 0) return;
    const key = JSON.stringify(synced);
    if (lastSync?.key === key) return;
    // Mark pending writes too. A failed write can be retried by the next read.
    const write = { key };
    lastSync = write;
    void transport.syncLocalPersonalSettings(synced).catch(() => {
      if (lastSync === write) lastSync = null;
    });
  };

  const getSessionPin = (): string | null =>
    transport.getSessionAdminPin ? transport.getSessionAdminPin() : localSessionAdminPin;
  const setSessionPin = (pin: string | null): void => {
    const clean = pin?.trim() || null;
    localSessionAdminPin = clean;
    transport.setSessionAdminPin?.(clean);
  };

  transport.onConnectionState?.((connState) => {
    if (lastActiveServerId !== connState.activeServerId) {
      if (lastActiveServerId !== null) setSessionPin(null);
      settingsEpoch++;
      lastSync = null;
    }
    lastActiveServerId = connState.activeServerId;
  });

  const req = async <T>(method: string, path: string, body?: unknown, adminPin?: string): Promise<T> => {
    const effectivePin = adminPin?.trim() || getSessionPin() || undefined;
    try {
      return await transport.request<T>(method, path, body, effectivePin);
    } catch (err) {
      if (!adminPin && isAdminPinPromptError(err) && transport.promptForAdminPin) {
        setSessionPin(null);
        if (!pendingAdminPinPrompt) {
          pendingAdminPinPrompt = transport
            .promptForAdminPin({
              method,
              path,
              error: err instanceof Error ? err.message : String(err),
            })
            .finally(() => {
              pendingAdminPinPrompt = null;
            });
        }
        const enteredPin = await pendingAdminPinPrompt;
        if (enteredPin?.trim()) {
          const cleanPin = enteredPin.trim();
          setSessionPin(cleanPin);
          return await transport.request<T>(method, path, body, cleanPin);
        }
      }
      throw err;
    }
  };

  let lastRemoteBrowserState: EmbeddedBrowserState = DEFAULT_BROWSER_STATE;
  let remotePipTabId: string | null = null;
  const remoteBrowserListeners = new Set<(state: EmbeddedBrowserState) => void>();
  const applyRemotePipOverlay = (state: EmbeddedBrowserState): EmbeddedBrowserState => {
    if (remotePipTabId && state.tabs.some((t) => t.tabId === remotePipTabId)) {
      return {
        ...state,
        pipTabId: remotePipTabId,
        tabs: state.tabs.map((t) => ({
          ...t,
          pipOpen: t.tabId === remotePipTabId,
        })),
      };
    }
    if (remotePipTabId) {
      remotePipTabId = null;
    }
    if (!state.pipTabId && !state.tabs.some((t) => t.pipOpen)) {
      return state;
    }
    return {
      ...state,
      pipTabId: null,
      tabs: state.tabs.map((t) => (t.pipOpen ? { ...t, pipOpen: false } : t)),
    };
  };
  const emitRemoteBrowserState = (state: EmbeddedBrowserState): EmbeddedBrowserState => {
    const nextState = applyRemotePipOverlay(state);
    lastRemoteBrowserState = nextState;
    for (const listener of remoteBrowserListeners) {
      try {
        listener(nextState);
      } catch {
        // Ignore listener errors
      }
    }
    return nextState;
  };
  transport.onStreamEvent((event) => {
    if (event.type === "browser.state.updated") {
      emitRemoteBrowserState(normalizeRemoteBrowserState(event.state));
    }
  });
  const runRemoteBrowserStateAction = async (
    body: Record<string, unknown>,
  ): Promise<EmbeddedBrowserState> => {
    const res = await req<Record<string, unknown>>("POST", "/api/browser/action", body);
    const state = normalizeRemoteBrowserState(res);
    emitRemoteBrowserState(state);
    if (res && res.ok === false && typeof res.error === "string" && res.error.trim()) {
      throw new Error(res.error);
    }
    return state;
  };

  type RemoteApiInfoResponse = {
    hostName: string;
    port: number;
    lanUrls: string[];
    primaryUrl?: string;
    publicUrl?: string | null;
    mode?: "local" | "vps";
    platform?: string;
    workspaceRoot?: string;
    dbPath?: string;
    paused: boolean;
    adminPinConfigured: boolean;
    authConfigured?: boolean;
    environmentId: string;
    token?: string;
    pairingUrl?: string;
    qrDataUrl?: string;
    connectUrl?: string | null;
    connectQrDataUrl?: string | null;
  };

  const mapBridgeInfo = (
    infoRes: RemoteApiInfoResponse,
    state: Awaited<ReturnType<RemoteBridgeTransport["getConnectionState"]>>,
  ): HostBridgeInfo => {
    const resolvedPublicUrl = state.activeUrl ?? infoRes.publicUrl ?? infoRes.primaryUrl ?? null;
    const resolvedConnectUrl =
      normalizeVpsConnectUrl(resolvedPublicUrl ?? infoRes.connectUrl ?? "") ??
      infoRes.connectUrl ??
      resolvedPublicUrl;
    const serverConnectUrl = infoRes.connectUrl ? normalizeVpsConnectUrl(infoRes.connectUrl) : null;
    const serverConnectQr =
      typeof infoRes.connectQrDataUrl === "string" &&
      serverConnectUrl &&
      resolvedConnectUrl === serverConnectUrl
        ? infoRes.connectQrDataUrl
        : null;

    return {
      port: infoRes.port,
      hostName: infoRes.hostName,
      lanUrls: infoRes.lanUrls,
      token: typeof infoRes.token === "string" ? infoRes.token : "",
      pairingUrl: typeof infoRes.pairingUrl === "string" ? infoRes.pairingUrl : "",
      qrDataUrl: typeof infoRes.qrDataUrl === "string" ? infoRes.qrDataUrl : "",
      connectUrl: resolvedConnectUrl,
      connectQrDataUrl: serverConnectQr,
      paused: infoRes.paused,
      adminPinConfigured: infoRes.adminPinConfigured,
      authConfigured: infoRes.authConfigured,
      environmentId: infoRes.environmentId,
      publicUrl: resolvedPublicUrl,
      mode: infoRes.mode ?? state.descriptor?.mode ?? "vps",
      platform: infoRes.platform ?? state.descriptor?.platform ?? "linux",
      workspaceRoot: infoRes.workspaceRoot,
      dbPath: infoRes.dbPath,
    };
  };

  const getBridgeInfo = async (): Promise<HostBridgeInfo> => {
    const [infoRes, state] = await Promise.all([
      req<RemoteApiInfoResponse>("GET", "/api/info"),
      transport.getConnectionState(),
    ]);
    return mapBridgeInfo(infoRes, state);
  };

  return {
    async getAppInfo() {
      const [localInfo, state, remoteInfo] = await Promise.all([
        transport.getAppInfo(),
        transport.getConnectionState(),
        req<RemoteApiInfoResponse>("GET", "/api/info").catch(() => null),
      ]);
      return {
        name: state.activeProfile?.name ?? state.descriptor?.name ?? remoteInfo?.hostName ?? localInfo.name,
        version: state.descriptor?.version ?? localInfo.version,
        platform: remoteInfo?.platform ?? state.descriptor?.platform ?? "linux",
        workspaceRoot: remoteInfo?.workspaceRoot ?? "/data/sapbot/SapBot",
        dbPath: remoteInfo?.dbPath ?? "/data/sapbot/sapbot.db",
      };
    },
    getBridgeInfo,
    async rotateBridgeToken(adminPin) {
      const [infoRes, state] = await Promise.all([
        req<RemoteApiInfoResponse>("POST", "/api/bridge/rotate-token", undefined, adminPin),
        transport.getConnectionState(),
      ]);
      return mapBridgeInfo(infoRes, state);
    },
    async setBridgePaused(paused, adminPin) {
      const [infoRes, state] = await Promise.all([
        req<RemoteApiInfoResponse>("POST", "/api/bridge/pause", { paused }, adminPin),
        transport.getConnectionState(),
      ]);
      return mapBridgeInfo(infoRes, state);
    },
    async setBridgeAdminPin(pin, ownerPassword, currentPin) {
      if (transport.setVpsAdminPin) {
        await transport.setVpsAdminPin(pin, ownerPassword, currentPin);
      } else {
        await req(
          "POST",
          "/api/admin/pin",
          {
            pin,
            ...(currentPin ? { currentPin } : {}),
            ...(ownerPassword ? { ownerPassword } : {}),
          },
          currentPin,
        );
      }
      setSessionPin(pin.trim() || null);
      return getBridgeInfo();
    },
    async clearBridgeAdminPin(currentPin) {
      if (transport.clearVpsAdminPin) {
        await transport.clearVpsAdminPin(currentPin);
      } else {
        await req("DELETE", "/api/admin/pin", undefined, currentPin);
      }
      setSessionPin(null);
      return getBridgeInfo();
    },
    async getEstopStatus() {
      return req<EstopStatus>("GET", "/api/estop");
    },
    async engageEmergencyStop(options) {
      return req<EstopStatus>("POST", "/api/estop", options ?? {});
    },
    async releaseEmergencyStop() {
      return req<EstopStatus>("DELETE", "/api/estop");
    },
    async initOwnerAccount(input: InitOwnerAccountInput, adminPin?: string) {
      const [infoRes, state] = await Promise.all([
        req<RemoteApiInfoResponse>("POST", "/api/auth/init-owner", input, adminPin),
        transport.getConnectionState(),
      ]);
      return mapBridgeInfo(infoRes, state);
    },
    async changeOwnerPassword(input: { currentPassword: string; newPassword: string }) {
      return req<{ ok: boolean; username: string }>("POST", "/api/auth/change-password", input);
    },
    async openExternalUrl(url) {
      if (transport.openExternalUrl) {
        await transport.openExternalUrl(url);
      }
    },
    async renderQrDataUrl(value) {
      return transport.renderQrDataUrl ? transport.renderQrDataUrl(value) : null;
    },
    async revealInFinder() {
      throw new Error(
        "Remote VPS folders cannot be opened in Mac Finder. Use the Files tab or Remote Desktop.",
      );
    },
    pickAttachments: () => transport.uploadLocalAttachments(),
    async pickDirectory() {
      return null;
    },
    listHostDirectories: (dirPath) =>
      req<{
        currentPath: string;
        parentPath: string | null;
        workspaceRoot: string;
        directories: Array<{ name: string; path: string }>;
      }>("GET", dirPath ? `/api/fs/dirs?path=${enc(dirPath)}` : "/api/fs/dirs"),
    async openHostedSite(siteId, localPort) {
      const state = await transport.getConnectionState();
      const baseUrl = state.activeUrl?.replace(/\/+$/, "");
      if (baseUrl && transport.openExternalUrl) {
        const res = await req<{ previewPath: string }>("POST", `/api/sites/${enc(siteId)}/preview-ticket`);
        await transport.openExternalUrl(`${baseUrl}${res.previewPath}`);
        return;
      }
      if (transport.openExternalUrl) {
        await transport.openExternalUrl(`http://127.0.0.1:${localPort}`);
      }
    },

    listProviders: async (options) =>
      (
        await req<{ providers: ProviderAvailability[] }>(
          "GET",
          options?.forceRefresh ? "/api/providers?refresh=1" : "/api/providers",
        )
      ).providers,
    listCredentials: async () =>
      (await req<{ credentials: ProviderCredentialSummary[] }>("GET", "/api/providers/credentials"))
        .credentials,
    saveCredential: async (input) =>
      (await req<{ credential: ProviderCredentialSummary }>("POST", "/api/providers/credentials", input))
        .credential,
    signInProvider: (providerId, modeOrOptions) => {
      const options =
        typeof modeOrOptions === "string"
          ? { mode: modeOrOptions, addNewAccount: false }
          : (modeOrOptions ?? { mode: "browser", addNewAccount: false });
      return req<SignInProviderResult>("POST", "/api/providers/sign-in", { providerId, options });
    },
    getProviderAuthFlow: async (providerIdOrFlowId) =>
      (
        await req<{ flow: ProviderAuthFlowState | null }>(
          "GET",
          `/api/providers/auth-flows?providerId=${enc(providerIdOrFlowId)}`,
        )
      ).flow,
    listProviderAuthFlows: async () =>
      (await req<{ flows: ProviderAuthFlowState[] }>("GET", "/api/providers/auth-flows")).flows,
    submitProviderAuthCallback: (providerIdOrFlowId, callbackUrlOrCode) =>
      req<SignInProviderResult>("POST", "/api/providers/auth-callback", {
        providerIdOrFlowId,
        callbackUrlOrCode,
      }),
    cancelProviderAuthFlow: async (providerIdOrFlowId) =>
      (
        await req<{ flow: ProviderAuthFlowState | null }>("POST", "/api/providers/auth-cancel", {
          providerIdOrFlowId,
        })
      ).flow,
    awaitOAuthLoopbackRelay: async (port) =>
      transport.awaitOAuthLoopbackRelay
        ? transport.awaitOAuthLoopbackRelay(port)
        : { ok: false, reason: "unsupported" },
    cancelOAuthLoopbackRelay: async (port) => {
      await transport.cancelOAuthLoopbackRelay?.(port);
    },
    signOutProvider: (providerId, accountId) =>
      req<{ ok: boolean; message: string }>("POST", "/api/providers/sign-out", { providerId, accountId }),
    installCli: (providerId) =>
      req<{ ok: boolean; output: string }>("POST", "/api/providers/install-cli", { providerId }),
    removeCli: (providerId) =>
      req<{ ok: boolean; output: string }>("POST", "/api/providers/remove-cli", { providerId }),
    importCliHistory: async (agentId) =>
      (await req<{ result: CliImportResult }>("POST", `/api/agents/${enc(agentId)}/import-cli-history`))
        .result,
    probeLocalServers: async () =>
      (await req<{ servers: LocalServerProbeResult[] }>("GET", "/api/providers/probe-local")).servers,
    testProviderConnection: async (providerId, options) =>
      (
        await req<{ result: ProviderConnectionTestResult }>(
          "POST",
          `/api/providers/${enc(providerId)}/test`,
          options ?? {},
        )
      ).result,

    listProviderAccounts: async (providerId) =>
      (
        await req<{ accounts: ProviderAccount[] }>(
          "GET",
          providerId ? `/api/accounts?providerId=${enc(providerId)}` : "/api/accounts",
        )
      ).accounts,
    syncProviderAccounts: async () =>
      (await req<{ accounts: ProviderAccount[] }>("POST", "/api/accounts/sync")).accounts,
    getReadinessDiagnostics: async (options) =>
      (
        await req<{ summary: ReadinessDiagnosticsSummary }>(
          "GET",
          options?.forceRefresh ? "/api/readiness?refresh=1" : "/api/readiness",
        )
      ).summary,
    createProviderAccount: async (input) =>
      (await req<{ account: ProviderAccount }>("POST", "/api/accounts", input)).account,
    activateProviderAccount: async (accountId) =>
      (await req<{ account: ProviderAccount | null }>("POST", `/api/accounts/${enc(accountId)}/activate`))
        .account,
    deleteProviderAccount: async (accountId) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/accounts/${enc(accountId)}`)).deleted,

    listInteractions: async (agentId) =>
      (
        await req<{ interactions: InteractionRequest[] }>(
          "GET",
          agentId ? `/api/interactions?agentId=${enc(agentId)}` : "/api/interactions",
        )
      ).interactions,
    resolveInteraction: async (input) => {
      const { adminPin, ...body } = input as typeof input & { adminPin?: string };
      return (
        await req<{ interaction: InteractionRequest | null }>(
          "POST",
          "/api/interactions/resolve",
          body,
          adminPin,
        )
      ).interaction;
    },
    listGovernanceDrafts: async (agentId) =>
      (
        await req<{ drafts: AgentGovernanceDraft[] }>(
          "GET",
          agentId ? `/api/governance-drafts?agentId=${enc(agentId)}` : "/api/governance-drafts",
        )
      ).drafts,
    resolveGovernanceDraft: async (input) =>
      await req<{ draft: AgentGovernanceDraft; agent: Agent | null }>(
        "POST",
        "/api/governance-drafts/resolve",
        { ...input, uiOrigin: "owner-ui" },
        input.adminPin,
      ),
    getUsageSummary: async (days = 30) =>
      (await req<{ summary: UsageSummary }>("GET", `/api/usage?days=${encodeURIComponent(String(days))}`))
        .summary,
    refreshUsageSummary: async (days = 30) =>
      (
        await req<{ summary: UsageSummary }>(
          "POST",
          `/api/usage/refresh?days=${encodeURIComponent(String(days))}`,
        )
      ).summary,
    clearUsageEvents: async () => {
      await req("DELETE", "/api/usage");
    },
    exportUsageEvents: async (days = 30, format = "csv") =>
      (
        await req<{ export: UsageExportResult }>(
          "GET",
          `/api/usage/export?days=${enc(String(days))}&format=${enc(format)}`,
        )
      ).export,
    listAgentDataTables: async () =>
      (await req<{ tables: AgentDataTableSummary[] }>("GET", "/api/agent-data/tables")).tables,
    queryAgentData: (sql, params) =>
      req<AgentDataQueryResult>("POST", "/api/agent-data/query", { sql, params }),
    deleteAgentDataTable: async (tableName) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/agent-data/tables/${enc(tableName)}`)).deleted,

    getPersonalSettings: async () => {
      const epoch = settingsEpoch;
      const settings = (await req<{ settings: PersonalSettings }>("GET", "/api/settings/personal")).settings;
      if (epoch === settingsEpoch) {
        if (settings?.speechModel) cachedSpeechModel = settings.speechModel;
        syncLocalSettings(settings);
      }
      return settings;
    },
    updatePersonalSettings: async (patch) => {
      const epoch = settingsEpoch;
      const updated = (await req<{ settings: PersonalSettings }>("PATCH", "/api/settings/personal", patch))
        .settings;
      if (epoch === settingsEpoch) {
        if (updated?.speechModel) cachedSpeechModel = updated.speechModel;
        syncLocalSettings(patch);
      }
      return updated;
    },
    getServerSettings: async () =>
      (await req<{ settings: ServerSettings }>("GET", "/api/settings/server")).settings,
    updateServerSettings: async (patch) =>
      (await req<{ settings: ServerSettings }>("PATCH", "/api/settings/server", patch)).settings,
    listAuditLogs: (options) => {
      const params = new URLSearchParams();
      if (options?.limit !== undefined) params.set("limit", String(options.limit));
      if (options?.offset !== undefined) params.set("offset", String(options.offset));
      if (options?.category) params.set("category", options.category);
      const qs = params.toString();
      return req<AuditLogListResult>("GET", `/api/audit-logs${qs ? `?${qs}` : ""}`);
    },
    clearAuditLogs: (adminPin) => req<{ cleared: number }>("DELETE", "/api/audit-logs", undefined, adminPin),
    getSystemMetrics: async () =>
      (await req<{ metrics: SystemMetrics }>("GET", "/api/system/metrics")).metrics,
    testDesktopNotification: (title, body) =>
      transport.testDesktopNotification
        ? transport.testDesktopNotification(title, body)
        : Promise.resolve({ ok: true }),

    listAgents: async () => (await req<{ agents: Agent[] }>("GET", "/api/agents")).agents,
    createAgent: async (input) => (await req<{ agent: Agent }>("POST", "/api/agents", input)).agent,
    updateAgent: async (input) => {
      const { id, ...rest } = input;
      return (await req<{ agent: Agent }>("PATCH", `/api/agents/${enc(id)}`, rest)).agent;
    },
    deleteAgent: async (agentId) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/agents/${enc(agentId)}`)).deleted,
    duplicateAgent: async (agentId) =>
      (await req<{ agent: Agent }>("POST", `/api/agents/${enc(agentId)}/duplicate`)).agent,
    grantAgentToolPermission: async (agentId, toolName) =>
      (await req<{ granted: boolean }>("POST", `/api/agents/${enc(agentId)}/permissions`, { toolName }))
        .granted,

    listThreads: async (agentId) =>
      (await req<{ threads: Thread[] }>("GET", `/api/agents/${enc(agentId)}/threads`)).threads,
    createThread: async (agentId, title) =>
      (
        await req<{ thread: Thread }>("POST", `/api/agents/${enc(agentId)}/threads`, {
          ...(title ? { title } : {}),
        })
      ).thread,
    renameThread: async (threadId, title) =>
      (await req<{ thread: Thread }>("PATCH", `/api/threads/${enc(threadId)}`, { title })).thread,
    deleteThread: async (threadId) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/threads/${enc(threadId)}`)).deleted,
    setThreadHidden: async (threadId, hidden) =>
      (await req<{ thread: Thread }>("POST", `/api/threads/${enc(threadId)}/hidden`, { hidden })).thread,
    setThreadPinned: async (threadId, pinned) =>
      (await req<{ thread: Thread }>("POST", `/api/threads/${enc(threadId)}/pin`, { pinned })).thread,
    branchThread: async (threadId, upToMessageId, title) => {
      const spec = buildBranchThreadRequest(threadId, upToMessageId, title);
      return (await req<{ thread: Thread }>(spec.method, spec.path, spec.body)).thread;
    },
    compactThread: async (threadId) =>
      (await req<{ thread: Thread }>("POST", `/api/threads/${enc(threadId)}/compact`)).thread,
    clearThreadMessages: async (threadId) =>
      (await req<{ thread: Thread }>("POST", `/api/threads/${enc(threadId)}/clear`)).thread,
    listThreadCheckpoints: async (threadId) =>
      (await req<{ checkpoints: TurnCheckpoint[] }>("GET", `/api/threads/${enc(threadId)}/checkpoints`))
        .checkpoints,
    previewCheckpoint: (id) =>
      req<{ tree: string; count: number }>("GET", `/api/checkpoints/${enc(id)}/preview`),
    getCheckpointDiff: async (checkpointId, filePath) => {
      const qs = filePath ? `?filePath=${enc(filePath)}` : "";
      return (
        await req<{ diff: CheckpointDiffResult }>("GET", `/api/checkpoints/${enc(checkpointId)}/diff${qs}`)
      ).diff;
    },
    restoreCheckpoint: async (checkpointId, adminPin, tree) =>
      (
        await req<{ result: RestoreCheckpointResult }>(
          "POST",
          `/api/checkpoints/${enc(checkpointId)}/restore${tree ? `?expectedTree=${enc(tree)}` : ""}`,
          {},
          adminPin,
        )
      ).result,
    listAgentWorktrees: async (agentId) =>
      (await req<{ worktrees: SubagentWorktreeSummary[] }>("GET", `/api/agents/${enc(agentId)}/worktrees`))
        .worktrees,
    getAgentWorktreeDiff: async (agentId, branchName) =>
      (
        await req<{ diff: SubagentWorktreeDiffResult }>(
          "GET",
          `/api/agents/${enc(agentId)}/worktrees/diff?branchName=${enc(branchName)}`,
        )
      ).diff,
    mergeAgentWorktree: async (agentId, branchName, adminPin) =>
      (
        await req<{ result: SubagentWorktreeMergeResult }>(
          "POST",
          `/api/agents/${enc(agentId)}/worktrees/merge`,
          { branchName },
          adminPin,
        )
      ).result,
    discardAgentWorktree: async (agentId, branchName, adminPin) =>
      (
        await req<{ discarded: boolean }>(
          "POST",
          `/api/agents/${enc(agentId)}/worktrees/discard`,
          { branchName },
          adminPin,
        )
      ).discarded,
    getCommandCenterOverview: async () =>
      (await req<{ overview: CommandCenterOverview }>("GET", "/api/command-center/overview")).overview,
    getMemoryGraph: async (query?: MemoryGraphQuery) => {
      const qs = new URLSearchParams();
      if (query?.agentId) qs.set("agentId", query.agentId);
      if (query?.scope) qs.set("scope", query.scope);
      if (query?.since) qs.set("since", query.since);
      if (query?.until) qs.set("until", query.until);
      if (query?.asOf) qs.set("asOf", query.asOf);
      if (query?.includeSuperseded !== undefined) {
        qs.set("includeSuperseded", String(query.includeSuperseded));
      }
      if (query?.limit !== undefined) qs.set("limit", String(query.limit));
      if (query?.includeTagLinks !== undefined) {
        qs.set("includeTagLinks", String(query.includeTagLinks));
      }
      const suffix = qs.toString();
      return (
        await req<{ graph: MemoryGraphResult }>("GET", `/api/memories/graph${suffix ? `?${suffix}` : ""}`)
      ).graph;
    },

    listPromptTemplates: async () =>
      (await req<{ prompts: PromptTemplate[] }>("GET", "/api/prompts")).prompts,
    createPromptTemplate: async (input) =>
      (await req<{ prompt: PromptTemplate }>("POST", "/api/prompts", input)).prompt,
    updatePromptTemplate: async (input) => {
      const { id, ...rest } = input;
      return (await req<{ prompt: PromptTemplate | null }>("PATCH", `/api/prompts/${enc(id)}`, rest)).prompt;
    },
    deletePromptTemplate: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/prompts/${enc(id)}`)).deleted,

    listMessages: async (threadId, limit) => {
      const qs = typeof limit === "number" && limit > 0 ? `?limit=${encodeURIComponent(String(limit))}` : "";
      const messages = (
        await req<{ messages: Message[] }>("GET", `/api/threads/${enc(threadId)}/messages${qs}`)
      ).messages;
      return typeof limit === "number" && limit > 0 && messages.length > limit
        ? messages.slice(-limit)
        : messages;
    },
    searchMessagesFts: async (agentId, query, options) => {
      const qs = new URLSearchParams({ agentId, q: query });
      if (options?.threadId) qs.set("threadId", options.threadId);
      if (options?.limit) qs.set("limit", String(options.limit));
      return (await req<{ hits: MessageSearchHit[] }>("GET", `/api/messages/search?${qs.toString()}`)).hits;
    },
    readMessageWindow: async (threadId, options) => {
      const qs = new URLSearchParams();
      if (options?.aroundMessageId) qs.set("aroundMessageId", options.aroundMessageId);
      if (options?.before !== undefined) qs.set("before", String(options.before));
      if (options?.after !== undefined) qs.set("after", String(options.after));
      if (options?.limit !== undefined) qs.set("limit", String(options.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return (
        await req<{ messages: Message[] }>("GET", `/api/threads/${enc(threadId)}/messages/window${suffix}`)
      ).messages;
    },
    deleteMessage: async (messageId) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/messages/${enc(messageId)}`)).deleted,
    removeMessageAttachment: async (messageId, attachmentId) =>
      await req<{ updated: Message | null; deleted: boolean }>(
        "DELETE",
        `/api/messages/${enc(messageId)}/attachments/${enc(attachmentId)}`,
      ),
    toggleMessagePin: async (messageId) =>
      (await req<{ message: Message | null }>("POST", `/api/messages/${enc(messageId)}/pin`)).message,
    listAllPinsForAgent: async (agentId) =>
      (
        await req<{ pins: Array<Message & { threadTitle: string }> }>(
          "GET",
          `/api/agents/${enc(agentId)}/pins`,
        )
      ).pins,
    reactMessage: async (messageId, emoji) =>
      (
        await req<{ message: Message | null }>("POST", `/api/messages/${enc(messageId)}/react`, {
          emoji,
          actor: "user",
        })
      ).message,

    listQueue: async (agentId) =>
      (await req<{ items: QueueItem[] }>("GET", `/api/agents/${enc(agentId)}/queue`)).items,
    cancelQueueItem: async (itemId) =>
      (await req<{ cancelled: boolean }>("DELETE", `/api/queue/${enc(itemId)}`)).cancelled,
    updateQueueItem: async (itemId, prompt) =>
      (await req<{ item: QueueItem | null }>("PATCH", `/api/queue/${enc(itemId)}`, { prompt })).item,
    reorderQueueItem: async (itemId, direction) =>
      (await req<{ reordered: boolean }>("POST", `/api/queue/${enc(itemId)}/reorder`, { direction }))
        .reordered,
    steerQueueItemNow: async (itemId) =>
      (await req<{ steered: boolean }>("POST", `/api/queue/${enc(itemId)}/steer`)).steered,
    stageTempAttachment: async (fileName, content, isText = false) =>
      (
        await req<{
          attachment: Awaited<ReturnType<SapBotDesktopApi["stageTempAttachment"]>>;
        }>("POST", "/api/attachments/stage", { fileName, content, isText })
      ).attachment,

    sendMessage: async (input) => {
      const { agentId, ...body } = input;
      return req<{ agent: Agent; thread: Thread; userMessage?: Message; queued: boolean }>(
        "POST",
        `/api/agents/${enc(agentId)}/messages`,
        body,
      );
    },
    abortAgent: async (agentId) =>
      (await req<{ aborted: boolean }>("POST", `/api/agents/${enc(agentId)}/abort`)).aborted,
    clearAgentError: async (agentId) =>
      (await req<{ agent: Agent | null }>("POST", `/api/agents/${enc(agentId)}/clear-error`)).agent,
    askSideQuestion: async (agentId, question, threadId) =>
      (
        await req<{ answer: string }>("POST", `/api/agents/${enc(agentId)}/side-question`, {
          question,
          ...(threadId ? { threadId } : {}),
        })
      ).answer,

    listFiles: async (agentId, subPath) => {
      const qs = subPath ? `?subPath=${enc(subPath)}` : "";
      return (await req<{ files: WorkspaceFileEntry[] }>("GET", `/api/agents/${enc(agentId)}/files${qs}`))
        .files;
    },
    readFilePreview: async (agentId, relativePath) =>
      (
        await req<{ preview: FilePreviewResult }>(
          "GET",
          `/api/agents/${enc(agentId)}/file?path=${enc(relativePath)}`,
        )
      ).preview,
    transferFile: async (fromAgentId, toAgentId, relativePath) =>
      (
        await req<{ path: string }>("POST", "/api/workspace/transfer", {
          fromAgentId,
          toAgentId,
          relativePath,
        })
      ).path,
    listSkills: async (agentId) =>
      (await req<{ skills: SkillSummary[] }>("GET", `/api/agents/${enc(agentId)}/skills`)).skills,
    listAllSkills: async (options) => {
      const qs = options?.includeArchived ? "?includeArchived=true" : "";
      return (await req<{ skills: SkillSummary[] }>("GET", `/api/skills${qs}`)).skills;
    },

    listMemories: async (agentId) =>
      (await req<{ memories: MemoryItem[] }>("GET", `/api/agents/${enc(agentId)}/memories`)).memories,
    searchMemoriesFts: async (agentId, query, options) => {
      const qs = new URLSearchParams({ q: query });
      if (options?.limit) qs.set("limit", String(options.limit));
      if (options?.channelId) qs.set("channelId", options.channelId);
      return (
        await req<{ memories: MemorySearchHit[] }>(
          "GET",
          `/api/agents/${enc(agentId)}/memories/search?${qs.toString()}`,
        )
      ).memories;
    },
    createMemory: async (input) => {
      const { agentId, ...rest } = input;
      return (await req<{ memory: MemoryItem }>("POST", `/api/agents/${enc(agentId)}/memories`, rest)).memory;
    },
    deleteMemory: async (memoryId) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/memories/${enc(memoryId)}`)).deleted,
    previewMemoryAccess: async (memoryId) =>
      (await req<{ access: MemoryAccessPreview }>("GET", `/api/memories/${enc(memoryId)}/access`)).access,
    shareMemory: async (input) => {
      const { memoryId, ...rest } = input;
      return req<{ memory: MemoryItem; access: MemoryAccessPreview }>(
        "POST",
        `/api/memories/${enc(memoryId)}/share`,
        rest,
      );
    },
    revokeMemoryShare: async (input) => {
      const { memoryId, ...rest } = input;
      return req<{ memory: MemoryItem; access: MemoryAccessPreview }>(
        "POST",
        `/api/memories/${enc(memoryId)}/revoke`,
        rest,
      );
    },
    previewMemoryCorrectionImpact: async (input) =>
      (
        await req<{ preview: MemoryCorrectionImpactPreview }>(
          "POST",
          "/api/memories/correction-preview",
          input,
        )
      ).preview,
    applyMemoryCorrectionWithScope: async (input) =>
      (await req<{ result: MemoryCorrectionApplyResult }>("POST", "/api/memories/correction-apply", input))
        .result,
    getKnowledgeArchitectureSummary: async () =>
      (await req<{ summary: KnowledgeArchitectureSummary }>("GET", "/api/knowledge/architecture")).summary,
    updateKnowledgeSyncConfig: async (input) =>
      (await req<{ config: KnowledgeSyncConfig }>("PUT", "/api/knowledge/config", input)).config,
    scanAndSyncKnowledgeVault: async () =>
      (await req<{ result: KnowledgeSyncScanResult }>("POST", "/api/knowledge/sync")).result,
    resolveKnowledgeConflict: async (input) =>
      (
        await req<{ conflict: KnowledgeSyncConflict | null }>(
          "POST",
          "/api/knowledge/conflicts/resolve",
          input,
        )
      ).conflict,
    getKnowledgeRagStatus: async () =>
      (await req<{ status: KnowledgeRagStatus }>("GET", "/api/knowledge/index/status")).status,
    reindexKnowledgeBase: async (options) =>
      (await req<{ result: KnowledgeRagIndexResult }>("POST", "/api/knowledge/index/reindex", options ?? {}))
        .result,
    searchKnowledgeBase: async (query, options) => {
      const qs = new URLSearchParams();
      qs.set("q", query);
      if (options?.limit !== undefined) qs.set("limit", String(options.limit));
      if (options?.sourceKind) qs.set("sourceKind", options.sourceKind);
      if (options?.autoIndex === false) qs.set("autoIndex", "false");
      return (
        await req<{ hits: KnowledgeSearchHit[] }>("GET", `/api/knowledge/index/search?${qs.toString()}`)
      ).hits;
    },
    listNotifications: async (options) => {
      const qs = new URLSearchParams();
      if (options?.limit !== undefined) qs.set("limit", String(options.limit));
      if (options?.unreadOnly) qs.set("unreadOnly", "true");
      if (options?.category) qs.set("category", options.category);
      const query = qs.toString();
      return req<NotificationInboxSummary>("GET", `/api/notifications${query ? `?${query}` : ""}`);
    },
    markNotificationRead: async (id) =>
      (await req<{ item: NotificationInboxItem | null }>("POST", `/api/notifications/${enc(id)}/read`, {}))
        .item,
    markAllNotificationsRead: async () =>
      (await req<{ updated: number }>("POST", "/api/notifications/read-all", {})).updated,
    updateNotificationPreferences: async (patch) =>
      (await req<{ preferences: NotificationPreferences }>("PUT", "/api/notifications/preferences", patch))
        .preferences,
    registerPushToken: async (input) =>
      (await req<{ device: PushDeviceToken }>("POST", "/api/notifications/push-tokens", input)).device,
    unregisterPushToken: async (expoPushToken) =>
      (await req<{ deleted: boolean }>("DELETE", "/api/notifications/push-tokens", { expoPushToken }))
        .deleted,
    getDailyBriefConfig: async () =>
      (await req<{ config: DailyBriefConfig }>("GET", "/api/briefs/config")).config,
    updateDailyBriefConfig: async (patch) =>
      (await req<{ config: DailyBriefConfig }>("PUT", "/api/briefs/config", patch)).config,
    listDailyBriefs: async (limit) => {
      const qs = limit !== undefined ? `?limit=${limit}` : "";
      return (await req<{ briefs: DailyBriefRecord[] }>("GET", `/api/briefs${qs}`)).briefs;
    },
    generateDailyBrief: async (input) =>
      (await req<{ brief: DailyBriefRecord }>("POST", "/api/briefs/generate", input ?? {})).brief,
    deleteDailyBrief: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/briefs/${enc(id)}`)).deleted,
    listUserPlugins: async () =>
      (
        await req<{
          userPlugins: Awaited<ReturnType<SapBotDesktopApi["listUserPlugins"]>>;
        }>("GET", "/api/plugins")
      ).userPlugins,
    reloadUserPlugins: async () =>
      (
        await req<{
          userPlugins: Awaited<ReturnType<SapBotDesktopApi["reloadUserPlugins"]>>;
        }>("POST", "/api/plugins/reload", {})
      ).userPlugins,
    getA2AAgentCard: async () => {
      const rpc = await req<{
        result?: Awaited<ReturnType<SapBotDesktopApi["getA2AAgentCard"]>>;
        error?: { message?: string };
      }>("POST", "/api/a2a", {
        jsonrpc: "2.0",
        id: "desktop-card",
        method: "agent/card",
      });
      if (rpc.error || !rpc.result) {
        throw new Error(rpc.error?.message || "A2A Agent Card unavailable on this host.");
      }
      return rpc.result;
    },
    listSwarmSessions: async (limit) => {
      const qs = limit !== undefined ? `?limit=${limit}` : "";
      return (await req<{ swarms: SwarmSession[] }>("GET", `/api/swarms${qs}`)).swarms;
    },
    getSwarmDetail: async (swarmId) =>
      (await req<{ swarm: SwarmSessionDetail | null }>("GET", `/api/swarms/${enc(swarmId)}`)).swarm,
    launchSwarm: async (input, awaitCompletion) =>
      (
        await req<{ swarm: SwarmSessionDetail }>("POST", "/api/swarms", {
          ...input,
          ...(awaitCompletion ? { awaitCompletion: true } : {}),
        })
      ).swarm,
    postSwarmBoardMessage: async (swarmId, author, content) =>
      (
        await req<{ message: SwarmBoardMessage }>("POST", `/api/swarms/${enc(swarmId)}/board`, {
          author,
          content,
        })
      ).message,
    cancelSwarm: async (swarmId) =>
      (await req<{ swarm: SwarmSession | null }>("POST", `/api/swarms/${enc(swarmId)}/cancel`, {})).swarm,
    listMcpResources: async (serverId) =>
      (
        await req<{ resources: McpResourceDescriptor[] }>(
          "GET",
          `/api/mcp-servers/${enc(serverId)}/resources`,
        )
      ).resources,
    readMcpResource: async (serverId, uri) =>
      (
        await req<{ contents: McpResourceReadResult[] }>(
          "POST",
          `/api/mcp-servers/${enc(serverId)}/resources/read`,
          { uri },
        )
      ).contents,
    listMcpPrompts: async (serverId) =>
      (await req<{ prompts: McpPromptDescriptor[] }>("GET", `/api/mcp-servers/${enc(serverId)}/prompts`))
        .prompts,
    getMcpPrompt: async (serverId, name, args) =>
      (
        await req<{ prompt: McpPromptGetResult }>("POST", `/api/mcp-servers/${enc(serverId)}/prompts/get`, {
          name,
          ...(args ? { arguments: args } : {}),
        })
      ).prompt,
    listExternalAgents: async () =>
      (await req<{ agents: ExternalAgent[] }>("GET", "/api/external-agents")).agents,
    createExternalAgent: async (input) =>
      (await req<{ agent: ExternalAgent }>("POST", "/api/external-agents", input)).agent,
    deleteExternalAgent: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/external-agents/${enc(id)}`)).deleted,
    invokeExternalAgent: async (id, prompt) =>
      (
        await req<{ result: InvokeExternalAgentResult }>("POST", `/api/external-agents/${enc(id)}/invoke`, {
          prompt,
        })
      ).result,
    runOfflineEvalSuite: async () =>
      (await req<{ report: EvalSuiteReport }>("POST", "/api/evals/offline", {})).report,
    runPromptModelComparison: async (input) =>
      (await req<{ comparison: PromptModelComparisonResult }>("POST", "/api/evals/compare", input))
        .comparison,

    listRoutines: async (agentId) =>
      (await req<{ routines: RoutineItem[] }>("GET", `/api/agents/${enc(agentId)}/routines`)).routines,
    createRoutine: async (input) =>
      (await req<{ routine: RoutineItem }>("POST", "/api/routines", input)).routine,
    updateRoutine: async (input) => {
      const { id, ...patch } = input;
      return (await req<{ routine: RoutineItem }>("PATCH", `/api/routines/${enc(id)}`, patch)).routine;
    },
    toggleRoutine: async (routineId, enabled) =>
      (await req<{ routine: RoutineItem | null }>("PATCH", `/api/routines/${enc(routineId)}`, { enabled }))
        .routine,
    deleteRoutine: async (routineId) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/routines/${enc(routineId)}`)).deleted,
    runRoutineNow: async (routineId) =>
      (await req<{ routine: RoutineItem | null }>("POST", `/api/routines/${enc(routineId)}/run`)).routine,
    exportRoutinesIcs: (agentId) =>
      req<string>(
        "GET",
        agentId ? `/api/routines/calendar.ics?agentId=${enc(agentId)}` : "/api/routines/calendar.ics",
      ),
    listRoutineFlowLinks: async (routineId) =>
      (
        await req<{ links: RoutineFlowLink[] }>(
          "GET",
          routineId ? `/api/routine-flows?routineId=${enc(routineId)}` : "/api/routine-flows",
        )
      ).links,
    createRoutineFlowLink: async (input) =>
      (await req<{ link: RoutineFlowLink }>("POST", "/api/routine-flows", input)).link,
    deleteRoutineFlowLink: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/routine-flows/${enc(id)}`)).deleted,
    listAgentWaits: async (agentId) =>
      (
        await req<{ waits: AgentWait[] }>(
          "GET",
          agentId ? `/api/waits?agentId=${enc(agentId)}` : "/api/waits",
        )
      ).waits,
    createAgentWait: async (input) => (await req<{ wait: AgentWait }>("POST", "/api/waits", input)).wait,
    closeAgentWait: async (id, status) =>
      (
        await req<{ wait: AgentWait | null }>(
          "DELETE",
          status ? `/api/waits/${enc(id)}?status=${enc(status)}` : `/api/waits/${enc(id)}`,
        )
      ).wait,

    browserOpen: (url, _bounds, opts) =>
      runRemoteBrowserStateAction({
        action: opts?.newTab ? "new_tab" : "open",
        url,
        ...(opts?.profileId ? { profileId: opts.profileId } : {}),
        ...(opts?.tabId ? { tabId: opts.tabId } : {}),
      }),
    browserNavigate: (url, tabId) =>
      runRemoteBrowserStateAction({
        action: "navigate",
        url,
        ...(tabId ? { tabId } : {}),
      }),
    browserGetState: async () => {
      const res = await req<{ state?: unknown }>("GET", "/api/browser/state");
      const state = normalizeRemoteBrowserState(res?.state ?? res);
      return emitRemoteBrowserState(state);
    },
    browserNewTab: (url, profileId) =>
      runRemoteBrowserStateAction({
        action: "new_tab",
        ...(url ? { url } : {}),
        ...(profileId ? { profileId } : {}),
      }),
    browserSelectTab: (tabId) =>
      runRemoteBrowserStateAction({
        action: "select_tab",
        tabId,
      }),
    browserCloseTab: (tabId) =>
      runRemoteBrowserStateAction({
        action: "close_tab",
        tabId,
      }),
    browserGoBack: (tabId) =>
      runRemoteBrowserStateAction({
        action: "back",
        ...(tabId ? { tabId } : {}),
      }),
    browserGoForward: (tabId) =>
      runRemoteBrowserStateAction({
        action: "forward",
        ...(tabId ? { tabId } : {}),
      }),
    browserReload: (tabId) =>
      runRemoteBrowserStateAction({
        action: "reload",
        ...(tabId ? { tabId } : {}),
      }),
    browserTogglePip: async (tabId) => {
      const baseState =
        lastRemoteBrowserState.tabs.length > 0
          ? lastRemoteBrowserState
          : normalizeRemoteBrowserState(
              (await req<{ state?: unknown }>("GET", "/api/browser/state").catch(() => null))?.state ??
                lastRemoteBrowserState,
            );
      const targetTabId = tabId ?? baseState.activeTabId ?? baseState.tabs[0]?.tabId ?? null;
      if (!targetTabId) {
        remotePipTabId = null;
        return emitRemoteBrowserState(baseState);
      }
      remotePipTabId = remotePipTabId === targetTabId ? null : targetTabId;
      return emitRemoteBrowserState(baseState);
    },
    browserSetTakeover: async (enabled, tabId) => {
      const res = await req<{ state?: unknown }>("POST", "/api/browser/takeover", {
        enabled,
        ...(tabId ? { tabId } : {}),
      });
      return emitRemoteBrowserState(normalizeRemoteBrowserState(res?.state ?? res));
    },
    browserRecorderStart: async (tabId) => {
      const res = await req<{ state?: unknown }>("POST", "/api/browser/recorder/start", {
        ...(tabId ? { tabId } : {}),
      });
      return emitRemoteBrowserState(normalizeRemoteBrowserState(res?.state ?? res));
    },
    browserRecorderStop: async (tabId) => {
      const res = await req<BrowserRecorderStopResult>("POST", "/api/browser/recorder/stop", {
        ...(tabId ? { tabId } : {}),
      });
      const resolvedTabId = res.tabId || tabId || lastRemoteBrowserState.activeTabId;
      if (lastRemoteBrowserState.tabs.length > 0) {
        emitRemoteBrowserState({
          ...lastRemoteBrowserState,
          tabs: lastRemoteBrowserState.tabs.map((tab) =>
            !resolvedTabId || tab.tabId === resolvedTabId
              ? {
                  ...tab,
                  recording: false,
                  recordedActions: Array.isArray(res.actions) ? res.actions : tab.recordedActions,
                }
              : tab,
          ),
        });
      }
      return res;
    },
    browserGetFrame: async (tabId, quality) => {
      const params = new URLSearchParams();
      if (tabId) params.set("tabId", tabId);
      if (quality !== undefined && Number.isFinite(quality)) {
        params.set("quality", String(quality));
      }
      const qs = params.toString();
      const res = await req<BrowserFrameResult>("GET", `/api/browser/frame${qs ? `?${qs}` : ""}`);
      const state = emitRemoteBrowserState(normalizeRemoteBrowserState(res.state));
      return {
        ...res,
        state,
      };
    },
    browserSendInput: async (tabId, input) => {
      const payload: BrowserViewerInput = {
        ...input,
        ...(tabId ? { tabId } : {}),
      };
      const res = await req<{ ok: boolean; state: unknown }>("POST", "/api/browser/input", payload);
      const state = emitRemoteBrowserState(normalizeRemoteBrowserState(res.state));
      return { ok: Boolean(res.ok), state };
    },
    browserSetBounds: () => Promise.resolve(),
    browserClose: () => {
      remotePipTabId = null;
      return runRemoteBrowserStateAction({ action: "close" });
    },
    browserAction: async (input) => {
      const res = await req<Record<string, unknown>>("POST", "/api/browser/action", input);
      if (res && (Array.isArray(res.tabs) || typeof res.open === "boolean")) {
        emitRemoteBrowserState(normalizeRemoteBrowserState(res));
      }
      return res;
    },
    listBrowserProxies: async () =>
      (await req<{ proxies: BrowserProxy[] }>("GET", "/api/browser/proxies")).proxies,
    createBrowserProxy: async (input) =>
      (await req<{ proxy: BrowserProxy }>("POST", "/api/browser/proxies", input)).proxy,
    toggleBrowserProxy: async (id, enabled) =>
      (
        await req<{ proxy: BrowserProxy | null }>("PATCH", `/api/browser/proxies/${enc(id)}/toggle`, {
          enabled,
        })
      ).proxy,
    deleteBrowserProxy: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/browser/proxies/${enc(id)}`)).deleted,

    listMcpServers: async () => (await req<{ servers: McpServer[] }>("GET", "/api/mcp/servers")).servers,
    createMcpServer: async (input) =>
      (await req<{ server: McpServer }>("POST", "/api/mcp/servers", input)).server,
    updateMcpServer: async (input) =>
      (await req<{ server: McpServer | null }>("PATCH", `/api/mcp/servers/${enc(input.id)}`, input)).server,
    toggleMcpServer: async (id, enabled) =>
      (await req<{ server: McpServer | null }>("PATCH", `/api/mcp/servers/${enc(id)}/toggle`, { enabled }))
        .server,
    toggleMcpServerTool: async (id, toolName, enabled) =>
      (
        await req<{ server: McpServer | null }>("PATCH", `/api/mcp/servers/${enc(id)}/tools/toggle`, {
          toolName,
          enabled,
        })
      ).server,
    searchMcpRegistry: async (params) => {
      const qs = new URLSearchParams();
      if (params?.query?.trim()) qs.set("q", params.query.trim());
      if (typeof params?.limit === "number") qs.set("limit", String(params.limit));
      if (params?.cursor?.trim()) qs.set("cursor", params.cursor.trim());
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return req<{ items: McpRegistryServerItem[]; nextCursor: string | null }>(
        "GET",
        `/api/mcp/registry/search${suffix}`,
      );
    },
    deleteMcpServer: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/mcp/servers/${enc(id)}`)).deleted,
    probeMcpServer: async (id) =>
      (await req<{ server: McpServer | null }>("POST", `/api/mcp/servers/${enc(id)}/probe`)).server,
    callMcpTool: (input) => req<{ content: string; isError: boolean }>("POST", "/api/mcp/call", input),
    startMcpOAuth: async (input) => {
      const conn = await transport.getConnectionState().catch(() => null);
      const redirectUri = resolveRemoteOAuthRedirectUri({
        providedRedirectUri: input.redirectUri,
        remoteServerUrl: conn?.activeUrl,
        callbackPath: "/api/mcp/oauth/callback",
      });
      return (
        await req<{ flow: McpOAuthFlowState }>(
          "POST",
          `/api/mcp/servers/${enc(input.serverId)}/oauth/start`,
          { ...input, ...(redirectUri ? { redirectUri } : {}) },
        )
      ).flow;
    },
    getMcpOAuthFlow: async (flowId) =>
      (await req<{ flow: McpOAuthFlowState | null }>("GET", `/api/mcp/oauth/flows/${enc(flowId)}`)).flow,
    completeMcpOAuth: (input) =>
      req<{ flow: McpOAuthFlowState; server: McpServer | null }>("POST", "/api/mcp/oauth/complete", input),
    cancelMcpOAuth: async (flowId) =>
      (await req<{ flow: McpOAuthFlowState | null }>("POST", `/api/mcp/oauth/flows/${enc(flowId)}/cancel`))
        .flow,
    disconnectMcpOAuth: async (serverId) =>
      (await req<{ server: McpServer | null }>("POST", `/api/mcp/servers/${enc(serverId)}/oauth/disconnect`))
        .server,
    listCapabilityCatalog: async () =>
      (
        await req<{ items: Awaited<ReturnType<SapBotDesktopApi["listCapabilityCatalog"]>> }>(
          "GET",
          "/api/capabilities/catalog",
        )
      ).items,
    upsertCapabilityGovernance: async (input) =>
      (
        await req<{ record: Awaited<ReturnType<SapBotDesktopApi["upsertCapabilityGovernance"]>> }>(
          "PUT",
          "/api/capabilities/catalog",
          input,
        )
      ).record,
    deleteCapabilityGovernance: async (kind, key) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/capabilities/catalog/${enc(kind)}/${enc(key)}`))
        .deleted,

    listChannels: async () => (await req<{ channels: Channel[] }>("GET", "/api/channels")).channels,
    createChannel: async (input) => (await req<{ channel: Channel }>("POST", "/api/channels", input)).channel,
    updateChannel: async (input) => {
      const { id, ...rest } = input;
      return (await req<{ channel: Channel }>("PATCH", `/api/channels/${enc(id)}`, rest)).channel;
    },
    deleteChannel: async (channelId) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/channels/${enc(channelId)}`)).deleted,
    listChannelMessages: async (channelId, limit, before) => {
      const messages = (
        await req<{ messages: ChannelMessage[] }>(
          "GET",
          `/api/channels/${enc(channelId)}/messages?limit=${limit ?? 200}${before ? `&before=${enc(before)}` : ""}`,
        )
      ).messages;
      return typeof limit === "number" && limit > 0 && messages.length > limit
        ? messages.slice(-limit)
        : messages;
    },
    sendChannelMessage: async (input) => {
      const { channelId, ...rest } = input;
      return (
        await req<{ message: ChannelMessage }>("POST", `/api/channels/${enc(channelId)}/messages`, rest)
      ).message;
    },
    clearChannelHistory: async (channelId) =>
      (await req<{ cleared: boolean }>("POST", `/api/channels/${enc(channelId)}/clear`)).cleared,
    compactChannel: async (channelId) =>
      (await req<{ channel: Channel }>("POST", `/api/channels/${enc(channelId)}/compact`)).channel,
    stopChannelDispatch: async (channelId, processId) =>
      (
        await req<{ stopped: number }>(
          "POST",
          `/api/channels/${enc(channelId)}/stop`,
          processId ? { processId } : {},
        )
      ).stopped,
    reactChannelMessage: async (messageId, emoji) =>
      (
        await req<{ message: ChannelMessage | null }>(
          "POST",
          `/api/channel-messages/${enc(messageId)}/react`,
          { emoji, actor: "user" },
        )
      ).message,
    editChannelMessage: async (messageId, content) =>
      (
        await req<{ message: ChannelMessage | null }>("PATCH", `/api/channel-messages/${enc(messageId)}`, {
          content,
        })
      ).message,
    deleteChannelMessage: async (messageId) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/channel-messages/${enc(messageId)}`)).deleted,
    toggleChannelMessagePin: async (messageId) =>
      (await req<{ message: ChannelMessage | null }>("POST", `/api/channel-messages/${enc(messageId)}/pin`))
        .message,
    listPinnedChannelMessages: async (channelId, limit = 50) =>
      (
        await req<{ messages: ChannelMessage[] }>(
          "GET",
          `/api/channels/${enc(channelId)}/pinned?limit=${encodeURIComponent(String(limit))}`,
        )
      ).messages,
    regenerateChannelMessage: async (messageId) =>
      await req<{ regenerated: boolean; channelId: string; agentId: string }>(
        "POST",
        `/api/channel-messages/${enc(messageId)}/regenerate`,
      ),
    searchChannelMessages: async (channelId, query, limit = 40) =>
      (
        await req<{ hits: import("@sapbot/contracts").ChannelMessageSearchHit[] }>(
          "GET",
          `/api/channels/${enc(channelId)}/messages/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
        )
      ).hits,
    readChannelMessageWindow: async (channelId, aroundMessageId, before = 15, after = 15) =>
      (
        await req<{ messages: ChannelMessage[] }>(
          "GET",
          `/api/channels/${enc(channelId)}/messages/window?around=${encodeURIComponent(aroundMessageId)}&before=${encodeURIComponent(String(before))}&after=${encodeURIComponent(String(after))}`,
        )
      ).messages,
    markChannelRead: async (channelId) =>
      (await req<{ channel: Channel | null }>("POST", `/api/channels/${enc(channelId)}/read`)).channel,
    exportChannelMarkdown: async (channelId) =>
      await req<{ fileName: string; markdown: string }>("GET", `/api/channels/${enc(channelId)}/export`),

    listMailbox: async (agentId) =>
      (
        await req<{ items: AgentMailItem[] }>(
          "GET",
          agentId ? `/api/mailbox?agentId=${enc(agentId)}` : "/api/mailbox",
        )
      ).items,
    sendMailbox: async (input) => (await req<{ item: AgentMailItem }>("POST", "/api/mailbox", input)).item,
    listSharedKv: async (namespace) =>
      (
        await req<{ items: SharedKvItem[] }>(
          "GET",
          namespace ? `/api/shared-kv?namespace=${enc(namespace)}` : "/api/shared-kv",
        )
      ).items,
    setSharedKv: async (input) => (await req<{ item: SharedKvItem }>("PUT", "/api/shared-kv", input)).item,
    deleteSharedKv: async (namespace, key) =>
      (
        await req<{ deleted: boolean }>(
          "DELETE",
          `/api/shared-kv?namespace=${enc(namespace)}&key=${enc(key)}`,
        )
      ).deleted,

    listWebhooks: async () => (await req<{ webhooks: WebhookRoute[] }>("GET", "/api/webhooks")).webhooks,
    createWebhook: async (input) =>
      (await req<{ webhook: WebhookRoute }>("POST", "/api/webhooks", input)).webhook,
    deleteWebhook: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/webhooks/${enc(id)}`)).deleted,

    listWorkflows: async () => (await req<{ workflows: Workflow[] }>("GET", "/api/workflows")).workflows,
    createWorkflow: async (input) =>
      (await req<{ workflow: Workflow }>("POST", "/api/workflows", input)).workflow,
    updateWorkflow: async (input) => {
      const { id, ...rest } = input;
      return (await req<{ workflow: Workflow | null }>("PATCH", `/api/workflows/${enc(id)}`, rest)).workflow;
    },
    deleteWorkflow: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/workflows/${enc(id)}`)).deleted,
    runWorkflow: async (workflowId, input) =>
      (await req<{ run: WorkflowRun }>("POST", `/api/workflows/${enc(workflowId)}/run`, { input })).run,
    resumeWorkflowRun: async (runId, options) =>
      (await req<{ run: WorkflowRun }>("POST", `/api/workflow-runs/${enc(runId)}/resume`, options ?? {})).run,
    resolveWorkflowApproval: async (runId, input) =>
      (await req<{ run: WorkflowRun }>("POST", `/api/workflow-runs/${enc(runId)}/approve`, input)).run,
    listWorkflowRuns: async (workflowId) => {
      const runs = (await req<{ runs: WorkflowRun[] }>("GET", "/api/workflows")).runs;
      return workflowId ? runs.filter((r) => r.workflowId === workflowId) : runs;
    },
    listEventTriggers: async (eventType) => {
      const qs = eventType ? `?eventType=${enc(eventType)}` : "";
      return (await req<{ triggers: EventTrigger[] }>("GET", `/api/heartbeats/triggers${qs}`)).triggers;
    },
    createEventTrigger: async (input) =>
      (await req<{ trigger: EventTrigger }>("POST", "/api/heartbeats/triggers", input)).trigger,
    updateEventTrigger: async (input) => {
      const { id, ...rest } = input;
      return (
        await req<{ trigger: EventTrigger | null }>("PATCH", `/api/heartbeats/triggers/${enc(id)}`, rest)
      ).trigger;
    },
    deleteEventTrigger: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/heartbeats/triggers/${enc(id)}`)).deleted,
    listHeartbeatEvents: async (limit, eventType) => {
      const params = new URLSearchParams();
      if (limit !== undefined) params.set("limit", String(limit));
      if (eventType) params.set("eventType", eventType);
      const qs = params.toString() ? `?${params.toString()}` : "";
      return (await req<{ events: HeartbeatEvent[] }>("GET", `/api/heartbeats/events${qs}`)).events;
    },
    listWatchdogAlerts: async (options) => {
      const params = new URLSearchParams();
      if (options?.includeResolved) params.set("includeResolved", "true");
      if (options?.limit !== undefined) params.set("limit", String(options.limit));
      const qs = params.toString() ? `?${params.toString()}` : "";
      return (await req<{ alerts: WatchdogAlert[] }>("GET", `/api/watchdog/alerts${qs}`)).alerts;
    },
    runWatchdogSweep: async () =>
      (await req<{ result: WatchdogSweepResult }>("POST", "/api/watchdog/sweep", {})).result,
    previewRoutineImpact: async (routineId) =>
      (await req<{ preview: RoutineImpactPreview | null }>("GET", `/api/routines/${enc(routineId)}/impact`))
        .preview,
    previewRoutineImpactDraft: async (input: PreviewRoutineImpactDraftInput) =>
      (await req<{ preview: RoutineImpactPreview }>("POST", "/api/routines/preview-impact", input)).preview,
    getAutomationHealthSummary: async () =>
      (await req<{ health: AutomationHealthSummary }>("GET", "/api/automation/health")).health,

    listBridges: async () => (await req<{ bridges: MessagingBridge[] }>("GET", "/api/bridges")).bridges,
    createBridge: async (input) =>
      (await req<{ bridge: MessagingBridge }>("POST", "/api/bridges", input)).bridge,
    toggleBridge: async (id, enabled) =>
      (await req<{ bridge: MessagingBridge | null }>("PATCH", `/api/bridges/${enc(id)}/toggle`, { enabled }))
        .bridge,
    deleteBridge: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/bridges/${enc(id)}`)).deleted,
    testBridge: (id, text) =>
      req<{ ok: boolean; error: string | null }>("POST", `/api/bridges/${enc(id)}/test`, { text }),
    connectWhatsAppBridge: (id) =>
      req<{ qrDataUrl: string | null; status: string }>("POST", `/api/bridges/${enc(id)}/whatsapp/connect`),
    disconnectWhatsAppBridge: async (id) => {
      await req("POST", `/api/bridges/${enc(id)}/whatsapp/disconnect`);
    },
    listRecentOutboundDeliveries: async (limit = 30) =>
      (
        await req<{ deliveries: OutboundDeliverySummary[] }>(
          "GET",
          `/api/outbound/recent?limit=${encodeURIComponent(String(limit))}`,
        )
      ).deliveries,

    getGitHubConnectorStatus: async () =>
      (await req<{ github: GitHubConnectorStatus }>("GET", "/api/connectors/status")).github,
    connectGitHubConnector: (token) =>
      req<GitHubConnectorStatus>("POST", "/api/connectors/github/connect", { token }),
    disconnectGitHubConnector: () => req<GitHubConnectorStatus>("POST", "/api/connectors/github/disconnect"),
    startGitHubDeviceFlow: async () =>
      (await req<{ flow: GitHubDeviceFlowState }>("POST", "/api/connectors/github/device-flow/start")).flow,
    getGitHubDeviceFlow: async (flowId) =>
      (
        await req<{ flow: GitHubDeviceFlowState | null }>(
          "GET",
          `/api/connectors/github/device-flow/${enc(flowId)}`,
        )
      ).flow,
    cancelGitHubDeviceFlow: async (flowId) =>
      (
        await req<{ flow: GitHubDeviceFlowState | null }>(
          "POST",
          `/api/connectors/github/device-flow/${enc(flowId)}/cancel`,
        )
      ).flow,
    listGitHubRepos: async () =>
      (await req<{ repos: GitHubRepoSummary[] }>("GET", "/api/connectors/github/repos")).repos,
    listGitHubIssues: async (repoFullName) =>
      (
        await req<{ issues: GitHubIssueOrPr[] }>(
          "GET",
          `/api/connectors/github/issues?repo=${enc(repoFullName)}`,
        )
      ).issues,
    getOnePasswordStatus: async () =>
      (await req<{ onePassword: OnePasswordConnectorStatus }>("GET", "/api/connectors/status")).onePassword,
    connectOnePassword: (token) =>
      req<OnePasswordConnectorStatus>("POST", "/api/connectors/onepassword/connect", { token }),
    disconnectOnePassword: () =>
      req<OnePasswordConnectorStatus>("POST", "/api/connectors/onepassword/disconnect"),
    listOnePasswordLogins: async () =>
      (await req<{ logins: ConnectorVaultEntry[] }>("GET", "/api/connectors/onepassword/logins")).logins,
    getBitwardenStatus: async () =>
      (await req<{ bitwarden: BitwardenConnectorStatus }>("GET", "/api/connectors/status")).bitwarden,
    connectBitwarden: (input) =>
      req<BitwardenConnectorStatus>("POST", "/api/connectors/bitwarden/connect", input),
    unlockBitwarden: (input) =>
      req<BitwardenConnectorStatus>("POST", "/api/connectors/bitwarden/unlock", input),
    disconnectBitwarden: () => req<BitwardenConnectorStatus>("POST", "/api/connectors/bitwarden/disconnect"),
    listBitwardenLogins: async () =>
      (await req<{ logins: ConnectorVaultEntry[] }>("GET", "/api/connectors/bitwarden/logins")).logins,
    getProtonPassStatus: async () =>
      (await req<{ protonPass: ProtonPassConnectorStatus }>("GET", "/api/connectors/status")).protonPass,
    listProtonPassLogins: async () =>
      (await req<{ logins: ConnectorVaultEntry[] }>("GET", "/api/connectors/proton/logins")).logins,
    queryAppleApp: (input) => req<AppleAppQueryResult>("POST", "/api/connectors/apple/query", input),
    getComposioStatus: async () =>
      (await req<{ composio: ComposioConnectorStatus }>("GET", "/api/connectors/status")).composio,
    connectComposio: (apiKey) =>
      req<ComposioConnectorStatus>("POST", "/api/connectors/composio/connect", { apiKey }),
    disconnectComposio: () => req<ComposioConnectorStatus>("POST", "/api/connectors/composio/disconnect"),
    executeComposioAction: (input) =>
      req<{ ok: boolean; data: unknown; error: string | null }>(
        "POST",
        "/api/connectors/composio/execute",
        input,
      ),
    getGoogleWorkspaceStatus: async () =>
      (await req<{ googleWorkspace: GoogleWorkspaceConnectorStatus }>("GET", "/api/connectors/status"))
        .googleWorkspace,
    configureGoogleWorkspace: (input) =>
      req<GoogleWorkspaceConnectorStatus>("POST", "/api/connectors/google/configure", input),
    startGoogleWorkspaceOAuth: async (input) => {
      const conn = await transport.getConnectionState().catch(() => null);
      const redirectUri = resolveRemoteOAuthRedirectUri({
        providedRedirectUri: input?.redirectUri,
        remoteServerUrl: conn?.activeUrl,
        callbackPath: "/api/connectors/oauth/callback",
      });
      return req<ConnectorOAuthFlowStatus>("POST", "/api/connectors/google/oauth/start", {
        ...(input ?? {}),
        ...(redirectUri ? { redirectUri } : {}),
      });
    },
    disconnectGoogleWorkspace: (clearClientConfig) =>
      req<GoogleWorkspaceConnectorStatus>("POST", "/api/connectors/google/disconnect", {
        clearClientConfig: Boolean(clearClientConfig),
      }),
    getLinkedInStatus: async () =>
      (await req<{ linkedIn: LinkedInConnectorStatus }>("GET", "/api/connectors/status")).linkedIn,
    configureLinkedIn: (input) =>
      req<LinkedInConnectorStatus>("POST", "/api/connectors/linkedin/configure", input),
    startLinkedInOAuth: async (input) => {
      const conn = await transport.getConnectionState().catch(() => null);
      const redirectUri = resolveRemoteOAuthRedirectUri({
        providedRedirectUri: input?.redirectUri,
        remoteServerUrl: conn?.activeUrl,
        callbackPath: "/api/connectors/oauth/callback",
      });
      return req<ConnectorOAuthFlowStatus>("POST", "/api/connectors/linkedin/oauth/start", {
        ...(input ?? {}),
        ...(redirectUri ? { redirectUri } : {}),
      });
    },
    disconnectLinkedIn: (clearClientConfig) =>
      req<LinkedInConnectorStatus>("POST", "/api/connectors/linkedin/disconnect", {
        clearClientConfig: Boolean(clearClientConfig),
      }),
    getConnectorOAuthFlow: async (flowId) =>
      (
        await req<{ flow: ConnectorOAuthFlowStatus | null }>(
          "GET",
          `/api/connectors/oauth/flows/${enc(flowId)}`,
        )
      ).flow,
    completeConnectorOAuth: (input) =>
      req<ConnectorOAuthFlowStatus>("POST", "/api/connectors/oauth/complete", input),
    cancelConnectorOAuth: async (flowId) =>
      (await req<{ cancelled: boolean }>("POST", `/api/connectors/oauth/flows/${enc(flowId)}/cancel`))
        .cancelled,

    listVaultItems: async () => (await req<{ items: VaultItem[] }>("GET", "/api/vault")).items,
    createVaultItem: async (input) => (await req<{ item: VaultItem }>("POST", "/api/vault", input)).item,
    updateVaultItem: async (input) => {
      const { id, ...rest } = input;
      return (await req<{ item: VaultItem | null }>("PATCH", `/api/vault/${enc(id)}`, rest)).item;
    },
    deleteVaultItem: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/vault/${enc(id)}`)).deleted,
    generateVaultTotp: (id) => req<VaultTotpCode | null>("GET", `/api/vault/${enc(id)}/totp`),
    listCombinedVaultLogins: async () =>
      (await req<{ logins: ConnectorVaultEntry[] }>("GET", "/api/vault/combined-logins")).logins,

    getComputerUseStatus: () =>
      req<{ enabled: boolean; platform: string }>("GET", "/api/computer-use/status"),
    setComputerUseEnabled: (enabled) =>
      req<{ enabled: boolean; platform: string }>("PATCH", "/api/computer-use/status", { enabled }),
    runComputerUseAction: (input) => req<ComputerUseResult>("POST", "/api/computer-use/action", input),
    requestMacAutomation: async (targets) =>
      (await req<{ results: MacAutomationResult[] }>("POST", "/api/mac/automation", { targets })).results,

    voiceSpeak: async (text) => {
      activePlayback?.stop();
      activePlayback = null;
      const playSynthesizedVpsAudio = async (synth: VoiceSynthesizeResult): Promise<void> => {
        if (!synth.ok || !synth.audioBase64 || typeof Audio === "undefined") return;
        const mime = synth.mimeType || "audio/mpeg";
        const audio = new Audio(`data:${mime};base64,${synth.audioBase64}`);
        await transport.voiceFallback?.voiceSetClientSpeaking(true).catch(() => {});
        try {
          await new Promise<void>((resolve, reject) => {
            let settled = false;
            const cleanupAndFinish = (err?: Error) => {
              if (settled) return;
              settled = true;
              if (activePlayback === handle) {
                activePlayback = null;
              }
              audio.onended = null;
              audio.onerror = null;
              if (err) reject(err);
              else resolve();
            };
            const handle = {
              stop: () => {
                try {
                  audio.pause();
                  audio.currentTime = 0;
                } catch {
                  // Ignore media teardown errors
                }
                cleanupAndFinish();
              },
            };
            activePlayback = handle;
            audio.onended = () => cleanupAndFinish();
            audio.onerror = () => cleanupAndFinish(new Error("Failed to play synthesized VPS audio."));
            void audio
              .play()
              .catch((err) => cleanupAndFinish(err instanceof Error ? err : new Error(String(err))));
          });
        } finally {
          await transport.voiceFallback?.voiceSetClientSpeaking(false).catch(() => {});
        }
      };

      if (transport.voiceFallback) {
        const voiceStatus = await transport.voiceFallback.voiceGetStatus().catch(() => null);
        if (voiceStatus?.speakerMuted) {
          return await transport.voiceFallback.voiceSpeak(text);
        }
      }

      const resolvedSpeechModel =
        cachedSpeechModel ??
        (await req<{ settings?: PersonalSettings }>("GET", "/api/settings/personal").catch(() => null))
          ?.settings?.speechModel ??
        null;
      if (resolvedSpeechModel) {
        cachedSpeechModel = resolvedSpeechModel;
      }
      const preferRemoteHostTts =
        resolvedSpeechModel === "elevenlabs-flash-v2.5" ||
        resolvedSpeechModel === "piper-local" ||
        resolvedSpeechModel === "kokoro-local" ||
        !transport.voiceFallback;

      let remoteFallbackReason: string | null = null;
      if (preferRemoteHostTts) {
        const synth = await req<VoiceSynthesizeResult>("POST", "/api/voice/synthesize", { text }).catch(
          () => null,
        );
        if (synth?.ok && synth.audioBase64) {
          await playSynthesizedVpsAudio(synth);
          return {
            ok: true,
            engine: synth.engine,
            requestedEngine: synth.requestedEngine ?? resolvedSpeechModel ?? undefined,
            detectedLanguage: synth.detectedLanguage,
            voice: synth.voice,
            usedFallback: synth.usedFallback ?? false,
            fallbackReason: synth.fallbackReason ?? null,
            error: null,
          };
        }
        remoteFallbackReason =
          synth?.error ??
          `Remote host ${resolvedSpeechModel ?? "TTS"} unavailable; fell back to local Mac voice.`;
        if (!transport.voiceFallback && synth) {
          return {
            ok: synth.ok,
            engine: synth.engine,
            requestedEngine: synth.requestedEngine ?? resolvedSpeechModel ?? undefined,
            detectedLanguage: synth.detectedLanguage,
            voice: synth.voice,
            usedFallback: synth.usedFallback,
            fallbackReason: synth.fallbackReason ?? null,
            error: synth.error,
          };
        }
      }

      if (transport.voiceFallback) {
        const localRes = await transport.voiceFallback.voiceSpeak(text);
        if (
          localRes.ok ||
          localRes.engine === "macos-say" ||
          localRes.engine === "elevenlabs-flash-v2.5" ||
          /mute|0%|cancelled/i.test(localRes.error ?? "")
        ) {
          if (remoteFallbackReason && localRes.ok) {
            return {
              ...localRes,
              requestedEngine: resolvedSpeechModel ?? localRes.requestedEngine,
              usedFallback: true,
              fallbackReason: remoteFallbackReason,
            };
          }
          return localRes;
        }
      }
      const synth = await req<VoiceSynthesizeResult>("POST", "/api/voice/synthesize", { text });
      await playSynthesizedVpsAudio(synth);
      return {
        ok: synth.ok,
        engine: synth.engine,
        requestedEngine: synth.requestedEngine ?? resolvedSpeechModel ?? undefined,
        detectedLanguage: synth.detectedLanguage,
        voice: synth.voice,
        usedFallback: synth.usedFallback,
        fallbackReason: synth.fallbackReason ?? null,
        error: synth.error,
      };
    },
    voiceStopSpeaking: async () => {
      activePlayback?.stop();
      activePlayback = null;
      if (transport.voiceFallback) {
        await transport.voiceFallback.voiceStopSpeaking().catch(() => {});
      }
      return await req<{ ok: boolean }>("POST", "/api/voice/stop").catch(() => ({ ok: true }));
    },
    voiceTranscribe: async (input) => {
      try {
        const remoteRes = await req<VoiceTranscribeResult>("POST", "/api/voice/transcribe", input);
        if (remoteRes.ok && remoteRes.transcript) {
          return remoteRes;
        }
        if (transport.voiceFallback) {
          const localRes = await transport.voiceFallback.voiceTranscribe(input);
          if (localRes.ok) return localRes;
        }
        return remoteRes;
      } catch (err) {
        if (transport.voiceFallback) {
          return await transport.voiceFallback.voiceTranscribe(input);
        }
        throw err;
      }
    },
    voiceGetStatus: async (): Promise<VoiceStatus> => {
      const [localStatus, remoteStatus] = await Promise.all([
        transport.voiceFallback
          ? transport.voiceFallback.voiceGetStatus().catch(() => null)
          : Promise.resolve(null),
        req<Partial<VoiceStatus>>("GET", "/api/voice/status").catch(() => null),
      ]);
      return {
        speakerMuted: localStatus?.speakerMuted ?? remoteStatus?.speakerMuted ?? false,
        speakerVolume: localStatus?.speakerVolume ?? remoteStatus?.speakerVolume ?? null,
        micPermission: localStatus?.micPermission ?? remoteStatus?.micPermission ?? "unknown",
        whisperServerReady: remoteStatus?.whisperServerReady ?? localStatus?.whisperServerReady ?? false,
        whisperServerModel: remoteStatus?.whisperServerModel ?? localStatus?.whisperServerModel ?? null,
        whisperCliAvailable: remoteStatus?.whisperCliAvailable ?? localStatus?.whisperCliAvailable ?? false,
        standbyActive: localStatus?.standbyActive ?? false,
        standbyError: localStatus?.standbyError ?? null,
        activeSpeech: Boolean(localStatus?.activeSpeech || remoteStatus?.activeSpeech),
      };
    },
    voiceSetClientSpeaking: (speaking) =>
      transport.voiceFallback
        ? transport.voiceFallback.voiceSetClientSpeaking(speaking)
        : Promise.resolve({ ok: true }),
    voiceHudToggle: (trigger) =>
      transport.voiceFallback
        ? transport.voiceFallback.voiceHudToggle(trigger)
        : Promise.resolve({ open: false }),
    voiceHudShow: (trigger) =>
      transport.voiceFallback
        ? transport.voiceFallback.voiceHudShow(trigger)
        : Promise.resolve({ open: false }),
    voiceHudHide: () =>
      transport.voiceFallback ? transport.voiceFallback.voiceHudHide() : Promise.resolve({ open: false }),
    voiceHudSetListening: (listening) =>
      transport.voiceFallback
        ? transport.voiceFallback.voiceHudSetListening(listening)
        : Promise.resolve({ ok: true }),
    voiceHudReportStandby: (status) =>
      transport.voiceFallback
        ? transport.voiceFallback.voiceHudReportStandby(status)
        : Promise.resolve({ ok: true }),
    spotlightToggle: (trigger, mode) =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.spotlightToggle(trigger, mode)
        : Promise.resolve({ open: false }),
    spotlightShow: (trigger, mode) =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.spotlightShow(trigger, mode)
        : Promise.resolve({ open: false }),
    spotlightHide: () =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.spotlightHide()
        : Promise.resolve({ open: false }),
    statusPillToggle: () =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.statusPillToggle()
        : Promise.resolve({ visible: false }),
    statusPillShow: () =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.statusPillShow()
        : Promise.resolve({ visible: false }),
    statusPillHide: () =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.statusPillHide()
        : Promise.resolve({ visible: false }),
    statusPillSetMeetingRecording: (active) =>
      transport.nativeOverlayFallback?.statusPillSetMeetingRecording
        ? transport.nativeOverlayFallback.statusPillSetMeetingRecording(active)
        : Promise.resolve({ active }),
    screenContextListWindows: () =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.screenContextListWindows()
        : Promise.resolve([]),
    screenContextCaptureWindow: (input) =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.screenContextCaptureWindow(input)
        : Promise.resolve({
            ok: false,
            sourceKind: "window",
            ocrText: "",
            ocrBlocks: [],
            engine: "electron-capture",
            error: "Unavailable in remote mode.",
          }),
    screenContextPickArea: () =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.screenContextPickArea()
        : Promise.resolve({
            ok: false,
            sourceKind: "region",
            ocrText: "",
            ocrBlocks: [],
            engine: "electron-capture",
            error: "Unavailable in remote mode.",
          }),
    screenContextInspectElement: (input) =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.screenContextInspectElement(input)
        : Promise.resolve({
            ok: false,
            sourceKind: "element",
            ocrText: "",
            ocrBlocks: [],
            engine: "accessibility-tree",
            error: "Unavailable in remote mode.",
          }),
    listMeetingNotes: async (agentId, limit) => {
      const qs = new URLSearchParams();
      if (agentId) qs.set("agentId", agentId);
      if (limit !== undefined) qs.set("limit", String(limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return (await req<{ notes: MeetingNoteRecord[] }>("GET", `/api/meetings${suffix}`)).notes;
    },
    summarizeMeetingAudio: async (input) =>
      (await req<{ note: MeetingNoteRecord }>("POST", "/api/meetings/summarize", input)).note,
    deleteMeetingNote: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/meetings/${enc(id)}`)).deleted,

    listHostedSites: async () => (await req<{ sites: HostedSite[] }>("GET", "/api/sites")).sites,
    createHostedSite: async (input) => (await req<{ site: HostedSite }>("POST", "/api/sites", input)).site,
    startHostedSite: async (id) =>
      (await req<{ site: HostedSite | null }>("POST", `/api/sites/${enc(id)}/start`)).site,
    stopHostedSite: async (id) =>
      (await req<{ site: HostedSite | null }>("POST", `/api/sites/${enc(id)}/stop`)).site,
    deleteHostedSite: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/sites/${enc(id)}`)).deleted,

    checkForUpdates: async () =>
      (await req<{ update: UpdateCheckResult }>("GET", "/api/updates/check")).update,
    exportInstanceBundleFile: () => transport.exportBundleFile(),
    importInstanceBundleFile: () => transport.importBundleFile(),
    previewInstanceBundle: async (input) =>
      (await req<{ preview: BundleImportPreview }>("POST", "/api/bundle/preview", input)).preview,
    importInstanceBundleWithOptions: async (input) =>
      (await req<{ result: BundleImportResult }>("POST", "/api/bundle/import", input)).result,
    listBundleImportBatches: async () =>
      (await req<{ batches: ConfigImportBatchSummary[] }>("GET", "/api/bundle/batches")).batches,
    rollbackBundleImportBatch: async (batchId) =>
      (await req<{ rollback: BundleRollbackResult }>("POST", "/api/bundle/rollback", { batchId })).rollback,
    runBackupRestoreDrillFile: async () => ({
      canceled: false,
      filePath: null,
      report: (await req<{ report: RestoreDrillReport }>("POST", "/api/backup/drill", { target: "live" }))
        .report,
    }),
    runLiveBackupDrill: async () =>
      (await req<{ report: RestoreDrillReport }>("POST", "/api/backup/drill", { target: "live" })).report,
    installMarketplaceSkill: async (input) =>
      (await req<{ skill: SkillSummary }>("POST", "/api/skills/marketplace", input)).skill,
    installSkillFromUrl: async (url, agentId, selectedSlugs) =>
      (await req<{ skill: SkillSummary }>("POST", "/api/skills/from-url", { url, agentId, selectedSlugs }))
        .skill,
    inspectSkillSource: async (source) =>
      (await req<{ skills: SkillSourcePreviewItem[] }>("POST", "/api/skills/inspect-source", { source }))
        .skills,
    importSkillZip: async (input) =>
      (
        await req<{ skill: SkillSummary & { computedHash: string; fileCount: number } }>(
          "POST",
          "/api/skills/import-zip",
          input,
        )
      ).skill,
    deleteSkill: async (skillPath) =>
      (
        await req<{ result: { deleted: boolean; slug: string; scope: "shared" | "agent" } }>(
          "POST",
          "/api/skills/delete",
          { skillPath },
        )
      ).result,
    getSkillStudioDetail: async (skillPath) =>
      (await req<{ detail: SkillStudioDetail }>("POST", "/api/skills/studio/detail", { skillPath })).detail,
    saveSkillStudio: async (input) =>
      (await req<{ detail: SkillStudioDetail }>("POST", "/api/skills/studio/save", input)).detail,
    rollbackSkillRevision: async (input) =>
      (await req<{ detail: SkillStudioDetail }>("POST", "/api/skills/studio/rollback", input)).detail,
    setSkillPinned: async (skillPath, pinned) =>
      (await req<{ detail: SkillStudioDetail }>("POST", "/api/skills/studio/pin", { skillPath, pinned }))
        .detail,
    restoreArchivedSkill: async (skillPath) =>
      (await req<{ detail: SkillStudioDetail }>("POST", "/api/skills/studio/restore", { skillPath })).detail,
    testSkillStudio: async (input) =>
      (await req<{ result: TestSkillStudioResult }>("POST", "/api/skills/studio/test", input)).result,
    saveRecordedBrowserSkill: async (input) =>
      (
        await req<{ result: SaveRecordedBrowserSkillResult }>(
          "POST",
          "/api/skills/studio/record-to-skill",
          input,
        )
      ).result,
    runRecordedBrowserSkill: async (input) =>
      (await req<{ result: RunRecordedBrowserSkillResult }>("POST", "/api/skills/studio/run-recorded", input))
        .result,
    applyRecordedSkillRepair: async (input) =>
      (await req<{ detail: SkillStudioDetail }>("POST", "/api/skills/studio/apply-repair", input)).detail,
    listTaskLeases: async (options) => {
      const qs = new URLSearchParams();
      if (options?.namespace) qs.set("namespace", options.namespace);
      if (options?.includeTerminal) qs.set("includeTerminal", "true");
      const query = qs.toString();
      return (await req<{ leases: TaskLease[] }>("GET", `/api/task-leases${query ? `?${query}` : ""}`))
        .leases;
    },
    releaseTaskLease: async (leaseId) =>
      (await req<{ lease: TaskLease | null }>("POST", `/api/task-leases/${enc(leaseId)}/release`, {})).lease,
    listProjects: async (status) =>
      (await req<{ projects: Project[] }>("GET", `/api/projects${status ? `?status=${enc(status)}` : ""}`))
        .projects,
    createProject: async (input) => (await req<{ project: Project }>("POST", "/api/projects", input)).project,
    updateProject: async (input) => {
      const { id, ...patch } = input;
      return (await req<{ project: Project | null }>("PATCH", `/api/projects/${enc(id)}`, patch)).project;
    },
    deleteProject: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/projects/${enc(id)}`)).deleted,
    listIssues: async (filter) => {
      const qs = new URLSearchParams();
      if (filter?.projectId) qs.set("projectId", filter.projectId);
      if (filter?.status) qs.set("status", filter.status);
      if (filter?.priority) qs.set("priority", filter.priority);
      if (filter?.assigneeAgentId) qs.set("assigneeAgentId", filter.assigneeAgentId);
      if (filter?.unassigned) qs.set("unassigned", "true");
      if (filter?.parentIssueId) qs.set("parentIssueId", filter.parentIssueId);
      if (filter?.channelId) qs.set("channelId", filter.channelId);
      if (filter?.search) qs.set("search", filter.search);
      if (filter?.sort) qs.set("sort", filter.sort);
      if (filter?.limit) qs.set("limit", String(filter.limit));
      if (filter?.offset) qs.set("offset", String(filter.offset));
      if (filter?.cursor) qs.set("cursor", filter.cursor);
      const query = qs.toString();
      return (await req<{ issues: ProjectIssue[] }>("GET", `/api/issues${query ? `?${query}` : ""}`)).issues;
    },
    listIssuesPage: async (filter) => {
      const qs = new URLSearchParams();
      if (filter?.projectId) qs.set("projectId", filter.projectId);
      if (filter?.status) qs.set("status", filter.status);
      if (filter?.priority) qs.set("priority", filter.priority);
      if (filter?.assigneeAgentId) qs.set("assigneeAgentId", filter.assigneeAgentId);
      if (filter?.unassigned) qs.set("unassigned", "true");
      if (filter?.parentIssueId) qs.set("parentIssueId", filter.parentIssueId);
      if (filter?.channelId) qs.set("channelId", filter.channelId);
      if (filter?.search) qs.set("search", filter.search);
      if (filter?.sort) qs.set("sort", filter.sort);
      if (filter?.limit) qs.set("limit", String(filter.limit));
      if (filter?.offset) qs.set("offset", String(filter.offset));
      if (filter?.cursor) qs.set("cursor", filter.cursor);
      const query = qs.toString();
      const res = await req<Partial<IssueListPage> & { issues: ProjectIssue[] }>(
        "GET",
        `/api/issues${query ? `?${query}` : ""}`,
      );
      const issues = Array.isArray(res.issues) ? res.issues : [];
      if (res.stats && typeof res.total === "number") {
        return {
          issues,
          total: res.total,
          loaded: typeof res.loaded === "number" ? res.loaded : issues.length,
          offset: typeof res.offset === "number" ? res.offset : (filter?.offset ?? 0),
          limit: typeof res.limit === "number" ? res.limit : (filter?.limit ?? 100),
          hasMore: Boolean(res.hasMore),
          nextOffset: typeof res.nextOffset === "number" ? res.nextOffset : null,
          nextCursor: typeof res.nextCursor === "string" ? res.nextCursor : null,
          stats: res.stats,
        };
      }
      const byStatus: IssueStatusCounts = { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 };
      for (const item of issues) {
        if (item.status in byStatus) byStatus[item.status] += 1;
      }
      const done = byStatus.done;
      const total = issues.length;
      return {
        issues,
        total,
        loaded: total,
        offset: filter?.offset ?? 0,
        limit: filter?.limit ?? 100,
        hasMore: false,
        nextOffset: null,
        nextCursor: null,
        stats: {
          total,
          open: Math.max(0, total - done),
          done,
          completionPercent: computeIssueCompletionPercent(done, total),
          byStatus,
        },
      };
    },
    createIssue: async (input) => (await req<{ issue: ProjectIssue }>("POST", "/api/issues", input)).issue,
    updateIssue: async (input) => {
      const { id, ...patch } = input;
      return (await req<{ issue: ProjectIssue | null }>("PATCH", `/api/issues/${enc(id)}`, patch)).issue;
    },
    deleteIssue: async (id) => (await req<{ deleted: boolean }>("DELETE", `/api/issues/${enc(id)}`)).deleted,
    listIssueComments: async (issueId) =>
      (await req<{ comments: ProjectIssueComment[] }>("GET", `/api/issues/${enc(issueId)}/comments`))
        .comments,
    addIssueComment: async (input) => {
      const { issueId, ...body } = input;
      return (
        await req<{ comment: ProjectIssueComment }>("POST", `/api/issues/${enc(issueId)}/comments`, body)
      ).comment;
    },
    listArtifacts: async (filter) => {
      const params = new URLSearchParams();
      if (filter?.agentId) params.set("agentId", filter.agentId);
      if (filter?.threadId) params.set("threadId", filter.threadId);
      if (filter?.channelId) params.set("channelId", filter.channelId);
      if (filter?.projectId) params.set("projectId", filter.projectId);
      if (filter?.kind) params.set("kind", filter.kind);
      if (filter?.limit !== undefined) params.set("limit", String(filter.limit));
      const qs = params.toString() ? `?${params.toString()}` : "";
      return (await req<{ artifacts: Artifact[] }>("GET", `/api/artifacts${qs}`)).artifacts;
    },
    getArtifact: async (id) =>
      (await req<{ artifact: Artifact | null }>("GET", `/api/artifacts/${enc(id)}`)).artifact,
    createArtifact: async (input) =>
      (await req<{ artifact: Artifact }>("POST", "/api/artifacts", input)).artifact,
    updateArtifact: async (input) => {
      const { id, ...patch } = input;
      return (await req<{ artifact: Artifact | null }>("PATCH", `/api/artifacts/${enc(id)}`, patch)).artifact;
    },
    deleteArtifact: async (id) =>
      (await req<{ deleted: boolean }>("DELETE", `/api/artifacts/${enc(id)}`)).deleted,
    listArtifactVersions: async (artifactId) =>
      (await req<{ versions: ArtifactVersion[] }>("GET", `/api/artifacts/${enc(artifactId)}/versions`))
        .versions,
    restoreArtifactVersion: async (input) =>
      (
        await req<{ artifact: Artifact | null }>(
          "POST",
          `/api/artifacts/${enc(input.artifactId)}/versions/${enc(String(input.version))}/restore`,
          { restoredBy: input.restoredBy },
        )
      ).artifact,
    listArtifactComments: async (artifactId, status) => {
      const qs = status ? `?status=${enc(status)}` : "";
      return (
        await req<{ comments: ArtifactComment[] }>("GET", `/api/artifacts/${enc(artifactId)}/comments${qs}`)
      ).comments;
    },
    addArtifactComment: async (input) => {
      const { artifactId, ...body } = input;
      return (
        await req<{ comment: ArtifactComment }>("POST", `/api/artifacts/${enc(artifactId)}/comments`, body)
      ).comment;
    },
    resolveArtifactComment: async (input) =>
      (
        await req<{ comment: ArtifactComment | null }>(
          "PATCH",
          `/api/artifacts/any/comments/${enc(input.commentId)}`,
          { status: input.status, resolvedBy: input.resolvedBy },
        )
      ).comment,
    focusMainWindow: (agentId) =>
      transport.focusMainWindow ? transport.focusMainWindow(agentId) : Promise.resolve(),

    listThemes: async () => (await req<{ themes: ThemePalette[] }>("GET", "/api/themes")).themes,
    getActiveThemeId: async () => (await req<{ activeThemeId: string }>("GET", "/api/themes")).activeThemeId,
    setActiveThemeId: async (themeId) =>
      (await req<{ activeThemeId: string }>("PUT", "/api/themes/active", { themeId })).activeThemeId,
    exportDiagnostics: () => req<Record<string, unknown>>("GET", "/api/diagnostics"),
    getRemoteDesktopStatus: (target?: RemoteDesktopTarget, adminPin?: string) =>
      req<RemoteDesktopStatus>(
        "GET",
        `/api/remote-desktop/status${target && target !== "auto" ? `?target=${enc(target)}` : ""}`,
        undefined,
        adminPin,
      ),
    createRemoteDesktopSession: async (input) =>
      (
        await req<{ session: RemoteDesktopSession }>(
          "POST",
          "/api/remote-desktop/sessions",
          {
            clientName: input?.clientName ?? "SapBot Desktop (Mac)",
            ...(input?.displayId ? { displayId: input.displayId } : {}),
            ...(input?.fps !== undefined ? { fps: input.fps } : {}),
            ...(input?.maxWidth !== undefined ? { maxWidth: input.maxWidth } : {}),
            ...(input?.target && input.target !== "auto" ? { target: input.target } : {}),
          },
          input?.adminPin,
        )
      ).session,
    selectRemoteDesktopDisplay: async (sessionId, displayId, target, adminPin) =>
      (
        await req<{ session: RemoteDesktopSession | null }>(
          "POST",
          `/api/remote-desktop/sessions/${enc(sessionId)}/display`,
          {
            displayId,
            ...(target && target !== "auto" ? { target } : {}),
          },
          adminPin,
        )
      ).session,
    testRemoteDesktopFrame: (displayId, target, adminPin) =>
      req<RemoteDesktopFrame>(
        "GET",
        `/api/remote-desktop/frame?format=json&maxWidth=1280${displayId ? `&displayId=${enc(displayId)}` : ""}${target && target !== "auto" ? `&target=${enc(target)}` : ""}`,
        undefined,
        adminPin,
      ).then((r) => (r as unknown as { frame: RemoteDesktopFrame }).frame ?? r),
    closeRemoteDesktopSession: async (sessionId, adminPin) =>
      (
        await req<{ session: RemoteDesktopSession | null }>(
          "DELETE",
          `/api/remote-desktop/sessions/${enc(sessionId)}`,
          undefined,
          adminPin,
        )
      ).session,
    sendRemoteDesktopInput: async (input, adminPin) =>
      (await req<{ result: RemoteDesktopInputResult }>("POST", "/api/remote-desktop/input", input, adminPin))
        .result,
    startRemoteDesktopStream: (params) =>
      transport.remoteDesktopStream
        ? transport.remoteDesktopStream.startRemoteDesktopStream(params)
        : Promise.reject(new Error("Remote Desktop stream transport is unavailable.")),
    updateRemoteDesktopStream: (params) =>
      transport.remoteDesktopStream
        ? transport.remoteDesktopStream.updateRemoteDesktopStream(params)
        : Promise.resolve(),
    stopRemoteDesktopStream: () =>
      transport.remoteDesktopStream
        ? transport.remoteDesktopStream.stopRemoteDesktopStream()
        : Promise.resolve(),
    listAuthDevices: () =>
      req<{ devices: AuthDeviceSession[]; requireApproval: boolean }>("GET", "/api/auth/devices"),
    setAuthDeviceApprovalPolicy: (requireApproval, adminPin) =>
      req<{ requireApproval: boolean }>("PATCH", "/api/auth/devices/policy", { requireApproval }, adminPin),
    approveAuthDevice: async (deviceId, adminPin) =>
      (
        await req<{ device: AuthDeviceSession }>(
          "POST",
          `/api/auth/devices/${enc(deviceId)}/approve`,
          {},
          adminPin,
        )
      ).device,
    revokeAuthDevice: async (deviceId, adminPin) =>
      (
        await req<{ device: AuthDeviceSession }>(
          "DELETE",
          `/api/auth/devices/${enc(deviceId)}`,
          undefined,
          adminPin,
        )
      ).device,

    onStreamEvent: (callback) => transport.onStreamEvent(callback),
    onBrowserState: (callback) => {
      remoteBrowserListeners.add(callback);
      return () => {
        remoteBrowserListeners.delete(callback);
      };
    },
    onHudFocusAgent: (callback) =>
      transport.browserFallback ? transport.browserFallback.onHudFocusAgent(callback) : () => {},
    quitAppNow: async () => {},
    onAppQuitWarning: () => () => {},
    onVoiceHudTrigger: (callback) =>
      transport.voiceFallback ? transport.voiceFallback.onVoiceHudTrigger(callback) : () => {},
    onSpotlightTrigger: (callback) =>
      transport.nativeOverlayFallback
        ? transport.nativeOverlayFallback.onSpotlightTrigger(callback)
        : () => {},
    onVoiceHudSettingsSync: (callback) =>
      transport.voiceFallback ? transport.voiceFallback.onVoiceHudSettingsSync(callback) : () => {},
    onVoiceSpeakingChanged: (callback) =>
      transport.voiceFallback ? transport.voiceFallback.onVoiceSpeakingChanged(callback) : () => {},
    onRemoteDesktopFrame: (callback) =>
      transport.remoteDesktopStream ? transport.remoteDesktopStream.onRemoteDesktopFrame(callback) : () => {},
    onRemoteDesktopVideoPacket: (callback) =>
      transport.remoteDesktopStream?.onRemoteDesktopVideoPacket
        ? transport.remoteDesktopStream.onRemoteDesktopVideoPacket(callback)
        : () => {},
    onRemoteDesktopState: (callback) =>
      transport.remoteDesktopStream ? transport.remoteDesktopStream.onRemoteDesktopState(callback) : () => {},
  };
}
