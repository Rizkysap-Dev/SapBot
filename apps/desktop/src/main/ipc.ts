import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, realpathSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AddArtifactCommentInputSchema,
  AddIssueCommentInputSchema,
  AnyProviderIdSchema,
  ApplyRecordedSkillRepairInputSchema,
  ArtifactCommentStatusSchema,
  ArtifactKindSchema,
  type AttachmentRef,
  AuditLogListQuerySchema,
  BrowserActionInputSchema,
  BundleImportOptionsSchema,
  CallMcpToolInputSchema,
  CapabilityKindSchema,
  CompleteConnectorOAuthInputSchema,
  CompleteMcpOAuthInputSchema,
  ComputerUseActionInputSchema,
  ConfirmSkillMergeInputSchema,
  CreateAgentInputSchema,
  CreateAgentWaitInputSchema,
  CreateArtifactInputSchema,
  CreateBrowserProxyInputSchema,
  CreateChannelInputSchema,
  CreateEventTriggerInputSchema,
  CreateExternalAgentInputSchema,
  CreateHostedSiteInputSchema,
  CreateMcpServerInputSchema,
  CreateMemoryInputSchema,
  CreateMessagingBridgeInputSchema,
  CreateProjectInputSchema,
  CreateProjectIssueInputSchema,
  CreatePromptTemplateInputSchema,
  CreateProviderAccountInputSchema,
  CreateRoutineFlowLinkInputSchema,
  CreateRoutineInputSchema,
  CreateVaultItemInputSchema,
  CreateWebhookInputSchema,
  CreateWorkflowInputSchema,
  GenerateDailyBriefInputSchema,
  GoogleWorkspaceConfigInputSchema,
  HeartbeatEventTypeSchema,
  InitOwnerAccountInputSchema,
  InstallMarketplaceSkillInputSchema,
  IPC_CHANNELS,
  IssuePrioritySchema,
  IssueSortOrderSchema,
  IssueStatusSchema,
  LaunchSwarmInputSchema,
  LinkedInConfigInputSchema,
  MacAutomationTargetSchema,
  MacNodeConfigPatchSchema,
  MemoryCorrectionApplyInputSchema,
  MemoryCorrectionPreviewInputSchema,
  MemoryGraphQuerySchema,
  NotificationCategorySchema,
  type PersonalSettings,
  PersonalSettingsPatchSchema,
  PreviewRoutineImpactDraftInputSchema,
  ProjectStatusSchema,
  PromptModelComparisonInputSchema,
  ProviderCredentialInputSchema,
  RegisterPushTokenInputSchema,
  RemoteDesktopInputSchema,
  RemoteDesktopTargetSchema,
  ResolveArtifactCommentInputSchema,
  ResolveGovernanceDraftInputSchema,
  ResolveInteractionInputSchema,
  ResolveKnowledgeConflictInputSchema,
  ResolveWorkflowApprovalInputSchema,
  RestoreArtifactVersionInputSchema,
  ResumeWorkflowRunInputSchema,
  RevokeMemoryShareInputSchema,
  RollbackSkillRevisionInputSchema,
  RunRecordedBrowserSkillInputSchema,
  SaveRecordedBrowserSkillInputSchema,
  SaveSkillStudioInputSchema,
  SendAgentMailInputSchema,
  SendChannelMessageInputSchema,
  SendMessageInputSchema,
  ServerSettingsPatchSchema,
  SetSharedKvInputSchema,
  ShareMemoryInputSchema,
  SignInProviderOptionsPatchSchema,
  StartConnectorOAuthInputSchema,
  StartMcpOAuthInputSchema,
  SummarizeMeetingInputSchema,
  TestSkillStudioInputSchema,
  UnlockBitwardenInputSchema,
  UpdateAgentInputSchema,
  UpdateArtifactInputSchema,
  UpdateChannelInputSchema,
  UpdateDailyBriefConfigInputSchema,
  UpdateEventTriggerInputSchema,
  UpdateKnowledgeSyncConfigInputSchema,
  UpdateMcpServerInputSchema,
  UpdateNotificationPreferencesInputSchema,
  UpdateProjectInputSchema,
  UpdateProjectIssueInputSchema,
  UpdatePromptTemplateInputSchema,
  UpdateRoutineInputSchema,
  UpdateVaultItemInputSchema,
  UpdateWorkflowInputSchema,
  UpsertCapabilityGovernanceInputSchema,
  UsageExportFormatSchema,
  VoiceTranscribeInputSchema,
} from "@sapbot/contracts";
import {
  assertAuthorizedChannelAttachmentPaths,
  assertSafeSystemAttachmentPaths,
  BLOCKED_STAGED_ATTACHMENT_EXTENSIONS,
  captureMacInteractiveAreaToFile,
  captureMacWindowToFile,
  type HostBridgeServer,
  inspectMacElementUnderCursor,
  isExcludedPathForAgent,
  listMacWindowsViaCoreGraphics,
  MAX_STAGED_ATTACHMENT_CHARS,
  readImageFileAsDataUrl,
  realOrResolved,
  renderQrCodeDataUrl,
  runAppleVisionOcr,
  type SapBotOrchestrator,
  validateCanonicalRegularAttachmentFile,
  validateStagedAttachmentInput,
} from "@sapbot/core";
import { app, type BrowserWindow, dialog, ipcMain, Notification, shell, systemPreferences } from "electron";
import { z } from "zod";
import { type AppInfo, DESKTOP_AUTH_IPC_CHANNELS } from "../shared/desktop-api.js";
import { BiometricAdminPinStore } from "./biometric-admin-pin.js";
import type { DesktopHudManager } from "./desktop-hud.js";
import type { EmbeddedBrowserManager } from "./embedded-browser.js";
import { awaitLoopbackOAuthCallback, cancelLoopbackOAuthRelay } from "./oauth-loopback-relay.js";
import { isPathWithinRoot, normalizeRemoteApiPath } from "./path-guards.js";
import type { DesktopRemoteManager } from "./remote-manager.js";
import {
  authorizeMediaPaths,
  authorizePickedAttachmentPaths,
  isAuthorizedPickedAttachmentPath,
  MAX_LOCAL_MEDIA_BYTES,
} from "./security-helpers.js";
import { createTrustedIpcRegistrar } from "./trusted-ipc.js";

const BrowserBoundsSchema = z.object({
  x: z.number().finite().min(0),
  y: z.number().finite().min(0),
  width: z.number().finite().min(0),
  height: z.number().finite().min(0),
});

function guessMimeType(filePath: string): string | undefined {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".md") return "text/markdown";
  if (ext === ".json") return "application/json";
  if (ext === ".ts" || ext === ".tsx" || ext === ".js" || ext === ".txt") return "text/plain";
  return undefined;
}

/** Filters channel attachment paths so only canonical regular non-protected managed or user-picked paths get media preview authorization. */
export function filterSafeChannelPreviewPaths(filePaths: readonly string[], sharedRoot: string): string[] {
  const managedRoot = realOrResolved(path.dirname(sharedRoot));
  const safe: string[] = [];
  for (const rawPath of filePaths) {
    const check = validateCanonicalRegularAttachmentFile(rawPath, sharedRoot);
    if (!check.ok) continue;
    if (isPathWithinRoot(check.canonical, managedRoot) || isAuthorizedPickedAttachmentPath(check.canonical)) {
      safe.push(check.canonical);
    }
  }
  return safe;
}

/** Validates and normalizes channel attachments before IPC storage/preview, staging OS-picked external files safely. */
export function resolveChannelAttachmentPathsForIpc(
  orchestrator: SapBotOrchestrator,
  channelId: string,
  targetAgentId: string | null | undefined,
  attachmentPaths: readonly string[],
): string[] {
  if (attachmentPaths.length === 0) return [];
  const sharedRoot = orchestrator.workspaceManager.sharedRoot;
  const channel = orchestrator.listChannels().find((c) => c.id === channelId);
  const allAgents = orchestrator.listAgents();
  const explicitTarget = targetAgentId ? allAgents.find((a) => a.id === targetAgentId) : undefined;
  const memberAgents = channel
    ? allAgents.filter((a) => a.id === channel.ownerAgentId || channel.memberAgentIds.includes(a.id))
    : [];
  const allowedAgents = explicitTarget ? [explicitTarget] : memberAgents;
  const exclusionCheckAgents = explicitTarget ? [explicitTarget] : memberAgents;
  const tmpRoot = path.join(sharedRoot, ".tmp-attachments");

  const resolvedPaths: string[] = [];
  for (const rawAttPath of attachmentPaths) {
    const check = validateCanonicalRegularAttachmentFile(rawAttPath, sharedRoot);
    if (!check.ok) {
      throw new Error(check.reason);
    }
    try {
      const validated = assertAuthorizedChannelAttachmentPaths({
        attachmentPaths: [check.canonical],
        sharedRoot,
        allowedAgents,
        excludedCheckAgents: exclusionCheckAgents,
        requireAllExcludedCheckAgentsPass: Boolean(explicitTarget),
      });
      const firstValidated = validated[0];
      if (firstValidated) resolvedPaths.push(firstValidated);
      continue;
    } catch (authErr) {
      if (!isAuthorizedPickedAttachmentPath(check.canonical)) {
        throw authErr instanceof Error
          ? authErr
          : new Error("Attachment path is outside authorized directories.");
      }
    }

    if (
      exclusionCheckAgents.some((agent) => isExcludedPathForAgent(check.expanded, agent, check.canonical))
    ) {
      throw new Error("Attachment path falls inside an agent excluded folder.");
    }
    const baseName = path.basename(check.canonical) || "attachment.bin";
    const ext = path.extname(baseName.replace(/[. ]+$/, "")).toLowerCase();
    if (ext && BLOCKED_STAGED_ATTACHMENT_EXTENSIONS.has(ext)) {
      throw new Error(`Attachment type "${ext}" is blocked for security reasons.`);
    }
    if (check.sizeBytes > MAX_LOCAL_MEDIA_BYTES) {
      throw new Error(`Attachment exceeds the ${MAX_LOCAL_MEDIA_BYTES.toLocaleString()} byte limit.`);
    }
    const safeName = baseName.replace(/[^a-zA-Z0-9._-]+/g, "-") || "attachment.bin";
    mkdirSync(tmpRoot, { recursive: true });
    const stagedPath = path.join(
      realOrResolved(tmpRoot),
      `${Date.now()}-${randomUUID().slice(0, 8)}-${safeName}`,
    );
    copyFileSync(check.canonical, stagedPath);
    resolvedPaths.push(stagedPath);
  }
  return resolvedPaths;
}

export interface RegisterIpcOptions {
  getMainWindow: () => BrowserWindow | null;
  orchestrator: SapBotOrchestrator;
  bridge: HostBridgeServer;
  remoteManager?: DesktopRemoteManager;
  biometricAdminPinStore?: BiometricAdminPinStore;
  appInfo: AppInfo;
  getHudManager?: () => DesktopHudManager | null;
  onPersonalSettingsUpdated?: (settings: PersonalSettings) => void;
  onFocusMainWindow?: (agentId?: string) => void;
  onQuitAppNow?: () => void;
  rendererIndexPath?: string;
}

export interface RegisteredIpcController {
  attachBrowserManager: (browserManager: EmbeddedBrowserManager | null) => void;
  dispose: () => void;
}

const CLOSED_BROWSER_STATE = {
  open: false,
  url: "",
  title: "",
  loading: false,
  activeTabId: null,
  pipTabId: null,
  tabs: [],
};

export function registerIpcHandlers(options: RegisterIpcOptions): RegisteredIpcController {
  const {
    getMainWindow,
    orchestrator,
    bridge,
    remoteManager,
    biometricAdminPinStore: injectedBiometricStore,
    appInfo,
    getHudManager,
    onPersonalSettingsUpdated,
    onFocusMainWindow,
    onQuitAppNow,
  } = options;
  let cachedBiometricStore = injectedBiometricStore ?? null;
  const getBiometricStore = (): BiometricAdminPinStore => {
    if (!cachedBiometricStore) {
      const dataDir = process.env.SAPBOT_DATA_DIR?.trim() || app?.getPath?.("userData") || os.tmpdir();
      cachedBiometricStore = new BiometricAdminPinStore(dataDir);
    }
    return cachedBiometricStore;
  };

  let activeBrowserManager: EmbeddedBrowserManager | null = null;
  let unsubscribeBrowserState: (() => void) | null = null;
  const rendererIndexPath =
    options.rendererIndexPath ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../renderer/index.html");
  const handleTrusted = createTrustedIpcRegistrar(rendererIndexPath);

  const getActiveMainWindow = (): BrowserWindow | null => {
    const win = getMainWindow();
    return win && !win.isDestroyed() ? win : null;
  };

  const requireBrowserManager = (): EmbeddedBrowserManager => {
    if (!activeBrowserManager) {
      throw new Error("Main window must be open to control the embedded browser.");
    }
    return activeBrowserManager;
  };

  const attachBrowserManager = (nextBrowserManager: EmbeddedBrowserManager | null): void => {
    unsubscribeBrowserState?.();
    unsubscribeBrowserState = null;
    activeBrowserManager = nextBrowserManager;
    if (!nextBrowserManager) {
      orchestrator.setBrowserStateHandler(null);
      return;
    }
    orchestrator.setBrowserStateHandler(async () => ({ ...nextBrowserManager.getState() }));

    nextBrowserManager.setProfileResolver(() => orchestrator.getServerSettings().browserProfiles);
    nextBrowserManager.setProxyResolver(() =>
      orchestrator.listBrowserProxies().map((proxy) => {
        const secret = orchestrator.getBrowserProxySecret(proxy.id);
        return {
          id: proxy.id,
          name: proxy.name,
          scheme: proxy.scheme,
          host: proxy.host,
          port: proxy.port,
          username: proxy.username,
          password: secret?.password ?? null,
          enabled: proxy.enabled,
        };
      }),
    );
    void nextBrowserManager.reapplyProxies();

    unsubscribeBrowserState = nextBrowserManager.onStateChange((state) => {
      const win = getActiveMainWindow();
      if (win) {
        win.webContents.send(IPC_CHANNELS.browserStateEvent, state);
      }
    });
  };

  orchestrator.setBrowserActionHandler((input, agentId, signal) => {
    const bm = requireBrowserManager();
    return bm.executeAction(
      input,
      (vaultId) => orchestrator.resolveAnyVaultCredentialWithMeta(vaultId, agentId),
      signal,
    );
  });

  const unsubscribeStream = orchestrator.subscribe((event) => {
    if (
      (event.type === "channel.message" ||
        event.type === "message.created" ||
        event.type === "message.completed") &&
      event.message.attachments.length > 0
    ) {
      authorizeMediaPaths(
        filterSafeChannelPreviewPaths(
          event.message.attachments.map((a) => a.path),
          orchestrator.workspaceManager.sharedRoot,
        ),
      );
    }
    const win = getActiveMainWindow();
    if (win) {
      win.webContents.send(IPC_CHANNELS.streamEvent, event);
    }
  });
  const unsubscribeVoiceSpeaking = orchestrator.onVoiceSpeakingChange((speaking) => {
    getHudManager?.()?.broadcastVoiceSpeaking(speaking);
  });

  const unsubscribeRemoteStream = remoteManager?.onStreamEvent((event) => {
    const win = getActiveMainWindow();
    if (win) {
      win.webContents.send(IPC_CHANNELS.remoteStreamEvent, event);
    }
    getHudManager?.()?.forwardRemoteStreamEvent(event);
  });

  let previousRemoteServerId = remoteManager?.getConnectionState().activeServerId ?? "local";
  const unsubscribeRemoteState = remoteManager?.onConnectionState((state) => {
    if (previousRemoteServerId === "local" && state.activeServerId !== "local") {
      activeBrowserManager?.close();
    }
    previousRemoteServerId = state.activeServerId;
    const win = getActiveMainWindow();
    if (win) {
      win.webContents.send(IPC_CHANNELS.remoteConnectionStateEvent, state);
    }
    getHudManager?.()?.forwardRemoteConnectionState(state);
  });

  const unsubscribeMacNodeState = remoteManager?.onMacNodeState((state) => {
    const win = getActiveMainWindow();
    if (win) {
      win.webContents.send(IPC_CHANNELS.macNodeStateEvent, state);
    }
  });

  const unsubscribeRemoteDesktopFrame = remoteManager?.onRemoteDesktopFrame?.((frame) => {
    const win = getActiveMainWindow();
    if (win) {
      win.webContents.send(IPC_CHANNELS.remoteDesktopFrameEvent, frame);
    }
  });

  const unsubscribeRemoteDesktopVideoPacket = remoteManager?.onRemoteDesktopVideoPacket?.((packet) => {
    const win = getActiveMainWindow();
    if (win) {
      win.webContents.send(IPC_CHANNELS.remoteDesktopVideoPacketEvent, packet);
    }
  });

  const unsubscribeRemoteDesktopState = remoteManager?.onRemoteDesktopState?.((state) => {
    const win = getActiveMainWindow();
    if (win) {
      win.webContents.send(IPC_CHANNELS.remoteDesktopStateEvent, state);
    }
  });

  const unsubscribeRemotePersonalSettings = remoteManager?.onRemotePersonalSettings?.((remoteSettings) => {
    if (remoteSettings) {
      getHudManager?.()?.syncWithSettings(remoteSettings);
    } else {
      getHudManager?.()?.syncWithSettings(orchestrator.getPersonalSettings());
    }
  });

  handleTrusted(IPC_CHANNELS.appGetInfo, () => appInfo);
  handleTrusted(IPC_CHANNELS.bridgeGetInfo, () => bridge.getInfo());
  handleTrusted(IPC_CHANNELS.bridgeRenderQrDataUrl, async (_ev, rawValue: unknown) => {
    const value = z.string().trim().min(1).max(2_048).parse(rawValue);
    return renderQrCodeDataUrl(value);
  });
  handleTrusted(IPC_CHANNELS.bridgeRotateToken, () => {
    bridge.rotateToken();
    return bridge.getInfo();
  });
  handleTrusted(IPC_CHANNELS.bridgeSetPaused, (_ev, rawPaused: unknown) => {
    const paused = z.boolean().parse(rawPaused);
    bridge.setPaused(paused);
    return bridge.getInfo();
  });
  handleTrusted(IPC_CHANNELS.bridgeSetAdminPin, (_ev, rawPin: unknown) => {
    const pin = z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Security PIN must be exactly 6 numeric digits (0-9).")
      .parse(rawPin);
    bridge.setAdminPin(pin);
    return bridge.getInfo();
  });
  handleTrusted(IPC_CHANNELS.bridgeClearAdminPin, () => {
    bridge.clearAdminPin();
    try {
      getBiometricStore().clearPin("local");
    } catch {
      // Best-effort biometric cleanup
    }
    return bridge.getInfo();
  });
  handleTrusted(IPC_CHANNELS.estopGet, () => orchestrator.getEstopStatus());
  handleTrusted(IPC_CHANNELS.estopEngage, (_ev, rawOptions?: unknown) => {
    const parsed = z
      .object({
        reason: z.string().trim().max(500).optional(),
        abortActiveRuns: z.boolean().optional(),
      })
      .optional()
      .parse(rawOptions);
    const status = orchestrator.engageEmergencyStop({
      by: "Desktop Owner",
      reason: parsed?.reason,
      abortActiveRuns: parsed?.abortActiveRuns,
    });
    getHudManager?.()?.refreshTrayMenu();
    return status;
  });
  handleTrusted(IPC_CHANNELS.estopRelease, () => {
    const status = orchestrator.releaseEmergencyStop({ by: "Desktop Owner" });
    getHudManager?.()?.refreshTrayMenu();
    return status;
  });

  handleTrusted(IPC_CHANNELS.openExternalUrl, async (_ev, rawUrl: unknown) => {
    const url = z.string().url().parse(rawUrl);
    const allowedApplePrivacy =
      process.platform === "darwin" &&
      (url === "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" ||
        url === "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
    const parsed = new URL(url);
    if (!allowedApplePrivacy && parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Only http/https or permitted System Settings URLs may be opened externally.");
    }
    await shell.openExternal(url);
  });

  handleTrusted(IPC_CHANNELS.revealInFinder, async (_ev, rawPath: unknown) => {
    const targetPath = z.string().min(1).parse(rawPath);
    if (targetPath.includes("\0") || !path.isAbsolute(targetPath)) {
      throw new Error("Invalid path for revealInFinder.");
    }
    const resolveRealOrAbs = (candidate: string): string => {
      try {
        return realpathSync(candidate);
      } catch {
        return path.resolve(candidate);
      }
    };
    const normalizedTarget = resolveRealOrAbs(targetPath);
    const allowedRoots = [
      path.dirname(appInfo.dbPath),
      appInfo.workspaceRoot,
      orchestrator.workspaceManager.sharedRoot,
      os.tmpdir(),
      ...orchestrator.listAgents().flatMap((agent) => [agent.workspacePath, ...agent.allowedFolders]),
    ]
      .filter((r): r is string => Boolean(r?.trim()))
      .map((r) => resolveRealOrAbs(r));

    const permitted = allowedRoots.some(
      (root) => normalizedTarget === root || normalizedTarget.startsWith(`${root}${path.sep}`),
    );
    if (!permitted) {
      throw new Error("Refusing to reveal path outside SapBot managed directories.");
    }
    shell.showItemInFolder(normalizedTarget);
  });

  handleTrusted(IPC_CHANNELS.pickAttachments, async (): Promise<AttachmentRef[]> => {
    const win = getActiveMainWindow();
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "Attach files for agent",
      properties: ["openFile", "multiSelections"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (result.canceled || result.filePaths.length === 0) {
      return [];
    }

    const attachments: AttachmentRef[] = [];
    const canonicalPaths: string[] = [];
    const sharedRoot = orchestrator.workspaceManager.sharedRoot;
    for (const filePath of result.filePaths) {
      const check = validateCanonicalRegularAttachmentFile(filePath, sharedRoot);
      if (!check.ok) {
        throw new Error(check.reason);
      }
      canonicalPaths.push(check.canonical);
      attachments.push({
        id: crypto.randomUUID(),
        name: path.basename(check.canonical),
        path: check.canonical,
        mimeType: guessMimeType(check.canonical) ?? "application/octet-stream",
        sizeBytes: check.sizeBytes,
      });
    }
    authorizePickedAttachmentPaths(canonicalPaths);
    authorizeMediaPaths(canonicalPaths);
    return attachments;
  });

  handleTrusted(IPC_CHANNELS.pickDirectory, async (): Promise<string | null> => {
    const win = getActiveMainWindow();
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "Choose agent workspace folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0] ?? null;
  });

  // Providers & CLI Utilities
  handleTrusted(IPC_CHANNELS.providersList, (_ev, rawOptions?: unknown) => {
    const parsed = z.object({ forceRefresh: z.boolean().optional() }).optional().parse(rawOptions);
    return orchestrator.listProviders(parsed);
  });
  handleTrusted(IPC_CHANNELS.providersListCredentials, () => orchestrator.listCredentials());
  handleTrusted(IPC_CHANNELS.providersSaveCredential, (_ev, rawInput: unknown) => {
    const parsed = ProviderCredentialInputSchema.parse(rawInput);
    return orchestrator.saveCredential(parsed);
  });
  handleTrusted(IPC_CHANNELS.providersSignIn, (_ev, rawProviderId: unknown, rawModeOrOptions?: unknown) => {
    const providerId = AnyProviderIdSchema.parse(rawProviderId);
    if (typeof rawModeOrOptions === "string") {
      const mode = rawModeOrOptions === "terminal" ? "terminal" : "browser";
      return orchestrator.signInProvider(providerId, mode);
    }
    if (rawModeOrOptions && typeof rawModeOrOptions === "object") {
      const parsed = SignInProviderOptionsPatchSchema.parse(rawModeOrOptions);
      return orchestrator.signInProvider(providerId, parsed);
    }
    return orchestrator.signInProvider(providerId, "browser");
  });
  handleTrusted(IPC_CHANNELS.providersAuthGetState, (_ev, rawProviderIdOrFlowId: unknown) => {
    const id = z.string().trim().min(1).max(160).parse(rawProviderIdOrFlowId);
    return orchestrator.getProviderAuthFlow(id);
  });
  handleTrusted(IPC_CHANNELS.providersAuthListFlows, () => orchestrator.listProviderAuthFlows());
  handleTrusted(
    IPC_CHANNELS.providersAuthSubmitCallback,
    (_ev, rawProviderIdOrFlowId: unknown, rawCallbackUrlOrCode: unknown) => {
      const id = z.string().trim().min(1).max(160).parse(rawProviderIdOrFlowId);
      const callbackUrlOrCode = z.string().trim().min(1).max(4000).parse(rawCallbackUrlOrCode);
      return orchestrator.submitProviderAuthCallback(id, callbackUrlOrCode);
    },
  );
  handleTrusted(IPC_CHANNELS.providersAuthCancel, (_ev, rawProviderIdOrFlowId: unknown) => {
    const id = z.string().trim().min(1).max(160).parse(rawProviderIdOrFlowId);
    return orchestrator.cancelProviderAuthFlow(id);
  });
  handleTrusted(IPC_CHANNELS.providersAuthAwaitLoopbackRelay, (_ev, rawPort: unknown) => {
    const port = z.number().int().min(1024).max(65535).parse(rawPort);
    return awaitLoopbackOAuthCallback(port);
  });
  handleTrusted(IPC_CHANNELS.providersAuthCancelLoopbackRelay, (_ev, rawPort?: unknown) => {
    const port = rawPort === undefined ? undefined : z.number().int().min(1024).max(65535).parse(rawPort);
    cancelLoopbackOAuthRelay(port);
  });
  handleTrusted(IPC_CHANNELS.providersSignOut, (_ev, rawProviderId: unknown, rawAccountId?: unknown) => {
    const providerId = AnyProviderIdSchema.parse(rawProviderId);
    const accountId = typeof rawAccountId === "string" && rawAccountId.trim() ? rawAccountId : undefined;
    return orchestrator.signOutProvider(providerId, accountId);
  });
  handleTrusted(IPC_CHANNELS.providersInstallCli, (_ev, rawProviderId: unknown) => {
    const providerId = AnyProviderIdSchema.parse(rawProviderId);
    return orchestrator.installCli(providerId);
  });
  handleTrusted(IPC_CHANNELS.providersRemoveCli, (_ev, rawProviderId: unknown) => {
    const providerId = AnyProviderIdSchema.parse(rawProviderId);
    return orchestrator.removeCli(providerId);
  });
  handleTrusted(IPC_CHANNELS.providersImportHistory, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.importCliHistory(agentId);
  });
  handleTrusted(IPC_CHANNELS.providersProbeLocal, () => orchestrator.probeLocalServers());
  handleTrusted(IPC_CHANNELS.providersTestConnection, (_ev, rawProviderId: unknown, rawOptions?: unknown) => {
    const providerId = AnyProviderIdSchema.parse(rawProviderId);
    const parsedOpts = z
      .object({
        model: z.string().trim().max(160).optional(),
        liveTurn: z.boolean().optional(),
      })
      .optional()
      .parse(rawOptions);
    return orchestrator.testProviderConnection({
      providerId,
      model: parsedOpts?.model,
      liveTurn: parsedOpts?.liveTurn,
    });
  });

  // Multi-Account Pool, Interactive Requests, Usage & Agent Tables
  handleTrusted(IPC_CHANNELS.accountsList, (_ev, rawProviderId?: unknown) => {
    const providerId = typeof rawProviderId === "string" ? rawProviderId : undefined;
    return orchestrator.listProviderAccounts(providerId);
  });
  handleTrusted(IPC_CHANNELS.accountsSync, async () => {
    orchestrator.syncDiscoveredCliAccounts();
    return orchestrator.refreshProviderAccountsUsage(true);
  });
  handleTrusted(IPC_CHANNELS.readinessDiagnosticsGet, (_ev, rawOptions?: unknown) => {
    const parsed = z.object({ forceRefresh: z.boolean().optional() }).optional().parse(rawOptions);
    return orchestrator.getReadinessDiagnostics({ forceRefresh: parsed?.forceRefresh });
  });
  handleTrusted(IPC_CHANNELS.accountsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateProviderAccountInputSchema.parse(rawInput);
    return orchestrator.createProviderAccount(parsed);
  });
  handleTrusted(IPC_CHANNELS.accountsActivate, (_ev, rawAccountId: unknown) => {
    const accountId = z.string().min(1).parse(rawAccountId);
    return orchestrator.activateProviderAccount(accountId);
  });
  handleTrusted(IPC_CHANNELS.accountsDelete, (_ev, rawAccountId: unknown) => {
    const accountId = z.string().min(1).parse(rawAccountId);
    return orchestrator.deleteProviderAccount(accountId);
  });

  handleTrusted(IPC_CHANNELS.interactionsList, (_ev, rawAgentId?: unknown) => {
    const agentId = typeof rawAgentId === "string" ? rawAgentId : undefined;
    return orchestrator.listInteractions(agentId);
  });
  handleTrusted(IPC_CHANNELS.interactionsResolve, (_ev, rawInput: unknown) => {
    const parsed = ResolveInteractionInputSchema.parse(rawInput);
    return orchestrator.resolveInteraction(parsed);
  });
  handleTrusted(IPC_CHANNELS.governanceDraftsList, (_ev, rawAgentId?: unknown) => {
    const agentId = typeof rawAgentId === "string" && rawAgentId.trim() ? rawAgentId.trim() : undefined;
    return orchestrator.listGovernanceDrafts(agentId);
  });
  handleTrusted(IPC_CHANNELS.governanceDraftResolve, (_ev, rawInput: unknown) => {
    const parsed = ResolveGovernanceDraftInputSchema.parse(rawInput);
    return orchestrator.resolveGovernanceDraft({
      ...parsed,
      interactiveUi: true,
      nonInteractive: false,
      triggerOrigin: "owner",
      resolvedBy: "Desktop Owner",
      verifyAdminPin: (pin) =>
        bridge.verifyLocalAdminPin(
          pin,
          parsed.decision === "approve"
            ? `approve governance draft ${parsed.draftId}`
            : `reject governance draft ${parsed.draftId}`,
        ),
    });
  });

  handleTrusted(IPC_CHANNELS.usageGetSummary, async (_ev, rawDays?: unknown) => {
    const days =
      typeof rawDays === "number" && Number.isFinite(rawDays)
        ? Math.max(1, Math.min(365, Math.trunc(rawDays)))
        : 30;
    return orchestrator.refreshUsageSummary(days, false);
  });
  handleTrusted(IPC_CHANNELS.usageRefresh, async (_ev, rawDays?: unknown) => {
    const days =
      typeof rawDays === "number" && Number.isFinite(rawDays)
        ? Math.max(1, Math.min(365, Math.trunc(rawDays)))
        : 30;
    return orchestrator.refreshUsageSummary(days, true);
  });
  handleTrusted(IPC_CHANNELS.usageClear, () => orchestrator.clearUsageEvents());
  handleTrusted(IPC_CHANNELS.usageExport, (_ev, rawDays?: unknown, rawFormat?: unknown) => {
    const days = typeof rawDays === "number" && Number.isFinite(rawDays) && rawDays > 0 ? rawDays : 30;
    const format = rawFormat ? UsageExportFormatSchema.parse(rawFormat) : "csv";
    return orchestrator.exportUsageEvents(days, format);
  });

  handleTrusted(IPC_CHANNELS.agentDataListTables, () => orchestrator.listAgentDataTables());
  handleTrusted(IPC_CHANNELS.agentDataQuery, async (_ev, rawSql: unknown, rawParams?: unknown) => {
    const sql = z.string().min(1).parse(rawSql);
    const params = Array.isArray(rawParams) ? rawParams : [];
    return orchestrator.queryAgentDataAsync(sql, params);
  });
  handleTrusted(IPC_CHANNELS.agentDataDeleteTable, (_ev, rawTableName: unknown) => {
    const tableName = z.string().min(1).parse(rawTableName);
    return orchestrator.deleteAgentDataTable(tableName);
  });

  // Personal Settings & Server Settings + System Metrics
  handleTrusted(IPC_CHANNELS.settingsGetPersonal, () => orchestrator.getPersonalSettings());
  handleTrusted(IPC_CHANNELS.settingsUpdatePersonal, (_ev, rawPatch: unknown) => {
    const patch = PersonalSettingsPatchSchema.parse(rawPatch ?? {});
    const updated = orchestrator.updatePersonalSettings(patch);
    onPersonalSettingsUpdated?.(updated);
    return updated;
  });
  handleTrusted(IPC_CHANNELS.settingsGetServer, () => orchestrator.getServerSettings());
  handleTrusted(IPC_CHANNELS.settingsUpdateServer, async (_ev, rawPatch: unknown) => {
    const patch = ServerSettingsPatchSchema.parse(rawPatch ?? {});
    const updated = orchestrator.updateServerSettings(patch);
    if (patch.browserProfiles !== undefined && activeBrowserManager) {
      await activeBrowserManager.reapplyProxies();
    }
    return updated;
  });
  handleTrusted(IPC_CHANNELS.auditLogsList, (_ev, rawOptions?: unknown) => {
    const options = rawOptions ? AuditLogListQuerySchema.parse(rawOptions) : undefined;
    return orchestrator.listAuditLogs(options);
  });
  handleTrusted(IPC_CHANNELS.auditLogsClear, () => ({
    cleared: orchestrator.clearAuditLogs(),
  }));
  handleTrusted(IPC_CHANNELS.systemGetMetrics, () => orchestrator.getSystemMetrics());

  // Agents
  handleTrusted(IPC_CHANNELS.agentsList, () => orchestrator.listAgents());
  handleTrusted(IPC_CHANNELS.agentsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateAgentInputSchema.parse(rawInput);
    return orchestrator.createAgent(parsed);
  });
  handleTrusted(IPC_CHANNELS.agentsUpdate, (_ev, rawInput: unknown) => {
    const parsed = UpdateAgentInputSchema.parse(rawInput);
    return orchestrator.updateAgent(parsed);
  });
  handleTrusted(IPC_CHANNELS.agentsDelete, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.deleteAgent(agentId);
  });
  handleTrusted(IPC_CHANNELS.agentsDuplicate, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.duplicateAgent(agentId);
  });
  handleTrusted(IPC_CHANNELS.agentsGrantToolPermission, (_ev, rawInput: unknown) => {
    const parsed = z.object({ agentId: z.string().min(1), toolName: z.string().min(1) }).parse(rawInput);
    return orchestrator.grantAgentToolPermission(parsed.agentId, parsed.toolName);
  });

  // Threads, Compaction, Branching, Messages, Pins, Reactions & Queue
  handleTrusted(IPC_CHANNELS.threadsList, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.listThreads(agentId);
  });
  handleTrusted(IPC_CHANNELS.threadsCreate, (_ev, rawAgentId: unknown, rawTitle: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    const title = z.string().max(160).optional().parse(rawTitle);
    return orchestrator.createThread(agentId, title);
  });
  handleTrusted(IPC_CHANNELS.threadsRename, (_ev, rawThreadId: unknown, rawTitle: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    const title = z.string().min(1).max(160).parse(rawTitle);
    return orchestrator.renameThread(threadId, title);
  });
  handleTrusted(IPC_CHANNELS.threadsSetHidden, (_ev, rawThreadId: unknown, rawHidden: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    const hidden = z.boolean().parse(rawHidden);
    return orchestrator.setThreadHidden(threadId, hidden);
  });
  handleTrusted(IPC_CHANNELS.threadsSetPinned, (_ev, rawThreadId: unknown, rawPinned: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    const pinned = z.boolean().parse(rawPinned);
    return orchestrator.setThreadPinned(threadId, pinned);
  });
  handleTrusted(IPC_CHANNELS.threadsDelete, (_ev, rawThreadId: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    return orchestrator.deleteThread(threadId);
  });
  handleTrusted(IPC_CHANNELS.promptsList, () => orchestrator.listPromptTemplates());
  handleTrusted(IPC_CHANNELS.promptsCreate, (_ev, rawInput: unknown) => {
    const input = CreatePromptTemplateInputSchema.parse(rawInput);
    return orchestrator.createPromptTemplate(input);
  });
  handleTrusted(IPC_CHANNELS.promptsUpdate, (_ev, rawInput: unknown) => {
    const input = UpdatePromptTemplateInputSchema.parse(rawInput);
    return orchestrator.updatePromptTemplate(input);
  });
  handleTrusted(IPC_CHANNELS.promptsDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deletePromptTemplate(id);
  });
  handleTrusted(
    IPC_CHANNELS.threadsBranch,
    (_ev, rawThreadId: unknown, rawUpToMsgId: unknown, rawTitle: unknown) => {
      const threadId = z.string().min(1).parse(rawThreadId);
      const upTo = z.string().optional().parse(rawUpToMsgId);
      const title = z.string().optional().parse(rawTitle);
      return orchestrator.branchThread(threadId, upTo, title);
    },
  );
  handleTrusted(IPC_CHANNELS.threadsCompact, (_ev, rawThreadId: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    return orchestrator.compactThread(threadId);
  });
  handleTrusted(IPC_CHANNELS.threadsClearMessages, (_ev, rawThreadId: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    return orchestrator.clearThreadMessages(threadId);
  });
  handleTrusted(IPC_CHANNELS.checkpointsListThread, (_ev, rawThreadId: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    return orchestrator.listThreadCheckpoints(threadId);
  });
  handleTrusted(IPC_CHANNELS.checkpointsPreview, (_ev, id: unknown) =>
    orchestrator.previewCheckpoint(z.string().min(1).parse(id)),
  );
  handleTrusted(IPC_CHANNELS.checkpointsDiff, (_ev, rawId: unknown, rawFilePath?: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const filePath = z.string().optional().parse(rawFilePath);
    return orchestrator.getCheckpointDiff(id, filePath);
  });
  handleTrusted(IPC_CHANNELS.checkpointsRestore, (_ev, rawCheckpointId: unknown, tree: unknown) => {
    const checkpointId = z.string().min(1).parse(rawCheckpointId);
    return orchestrator.restoreCheckpoint(checkpointId, z.string().optional().parse(tree));
  });
  handleTrusted(IPC_CHANNELS.worktreesList, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.listAgentWorktrees(agentId);
  });
  handleTrusted(IPC_CHANNELS.worktreesDiff, (_ev, rawAgentId: unknown, rawBranchName: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    const branchName = z.string().min(1).parse(rawBranchName);
    return orchestrator.getAgentWorktreeDiff(agentId, branchName);
  });
  handleTrusted(IPC_CHANNELS.worktreesMerge, (_ev, rawAgentId: unknown, rawBranchName: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    const branchName = z.string().min(1).parse(rawBranchName);
    return orchestrator.mergeAgentWorktree(agentId, branchName);
  });
  handleTrusted(IPC_CHANNELS.worktreesDiscard, (_ev, rawAgentId: unknown, rawBranchName: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    const branchName = z.string().min(1).parse(rawBranchName);
    return orchestrator.discardAgentWorktree(agentId, branchName);
  });
  handleTrusted(IPC_CHANNELS.commandCenterOverview, () => orchestrator.getCommandCenterOverview());
  handleTrusted(IPC_CHANNELS.memoriesGraph, (_ev, rawQuery: unknown) => {
    const query = rawQuery !== undefined ? MemoryGraphQuerySchema.parse(rawQuery) : undefined;
    return orchestrator.getMemoryGraph(query);
  });
  handleTrusted(IPC_CHANNELS.messagesList, (_ev, rawThreadId: unknown, rawLimit: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    const limit = z.number().int().min(1).max(500).optional().parse(rawLimit);
    const messages = orchestrator.listMessages(threadId, limit);
    authorizeMediaPaths(messages.flatMap((m) => m.attachments.map((a) => a.path)));
    return messages;
  });
  handleTrusted(
    IPC_CHANNELS.messagesSearchFts,
    (_ev, rawAgentId: unknown, rawQuery: unknown, rawOptions: unknown) => {
      const agentId = z.string().min(1).parse(rawAgentId);
      const query = z.string().max(400).parse(rawQuery);
      const opts = z
        .object({
          threadId: z.string().min(1).optional(),
          limit: z.number().int().min(1).max(100).optional(),
        })
        .optional()
        .parse(rawOptions);
      return orchestrator.searchMessagesFts(agentId, query, opts);
    },
  );
  handleTrusted(IPC_CHANNELS.messagesReadWindow, (_ev, rawThreadId: unknown, rawOptions: unknown) => {
    const threadId = z.string().min(1).parse(rawThreadId);
    const opts = z
      .object({
        aroundMessageId: z.string().min(1).optional(),
        before: z.number().int().min(0).max(50).optional(),
        after: z.number().int().min(0).max(50).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .optional()
      .parse(rawOptions);
    const win = orchestrator.readMessageWindow(threadId, opts);
    authorizeMediaPaths(win.flatMap((m) => m.attachments.map((a) => a.path)));
    return win;
  });
  handleTrusted(IPC_CHANNELS.messagesDelete, (_ev, rawMsgId: unknown) => {
    const messageId = z.string().min(1).parse(rawMsgId);
    return orchestrator.deleteMessage(messageId);
  });
  handleTrusted(IPC_CHANNELS.messagesRemoveAttachment, (_ev, rawMsgId: unknown, rawAttachmentId: unknown) => {
    const messageId = z.string().min(1).parse(rawMsgId);
    const attachmentId = z.string().min(1).parse(rawAttachmentId);
    return orchestrator.removeMessageAttachment(messageId, attachmentId);
  });
  handleTrusted(IPC_CHANNELS.messagesTogglePin, (_ev, rawMsgId: unknown) => {
    const messageId = z.string().min(1).parse(rawMsgId);
    return orchestrator.toggleMessagePin(messageId);
  });
  handleTrusted(IPC_CHANNELS.messagesListAllPins, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.listPinnedMessagesForAgent(agentId);
  });
  handleTrusted(IPC_CHANNELS.messagesReact, (_ev, rawMsgId: unknown, rawEmoji: unknown) => {
    const messageId = z.string().min(1).parse(rawMsgId);
    const emoji = z.string().min(1).max(16).parse(rawEmoji);
    return orchestrator.toggleMessageReaction(messageId, emoji, "user");
  });

  handleTrusted(IPC_CHANNELS.queueList, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.listQueue(agentId);
  });
  handleTrusted(IPC_CHANNELS.queueCancel, (_ev, rawItemId: unknown) => {
    const itemId = z.string().min(1).parse(rawItemId);
    return orchestrator.cancelQueueItem(itemId);
  });
  handleTrusted(IPC_CHANNELS.queueUpdate, (_ev, rawItemId: unknown, rawPrompt: unknown) => {
    const itemId = z.string().min(1).parse(rawItemId);
    const prompt = z.string().trim().min(1).max(100_000).parse(rawPrompt);
    return orchestrator.updateQueueItem(itemId, prompt);
  });
  handleTrusted(IPC_CHANNELS.queueReorder, (_ev, rawItemId: unknown, rawDir: unknown) => {
    const itemId = z.string().min(1).parse(rawItemId);
    const dir = z.enum(["up", "down"]).parse(rawDir);
    return orchestrator.reorderQueueItem(itemId, dir);
  });
  handleTrusted(IPC_CHANNELS.queueSteerNow, (_ev, rawItemId: unknown) => {
    const itemId = z.string().min(1).parse(rawItemId);
    return orchestrator.steerQueueItemNow(itemId);
  });
  handleTrusted(
    IPC_CHANNELS.stageTempAttachment,
    async (_ev, rawFileName: unknown, rawContent: unknown, rawIsText: unknown) => {
      const fileName = z.string().trim().min(1).max(180).parse(rawFileName);
      const content = z.string().min(1).max(MAX_STAGED_ATTACHMENT_CHARS).parse(rawContent);
      const isText = z.boolean().optional().parse(rawIsText) ?? false;
      validateStagedAttachmentInput(fileName, content, isText);
      const staged = await orchestrator.stageTempAttachment(fileName, content, isText);
      authorizeMediaPaths([staged.path]);
      return staged;
    },
  );

  handleTrusted(IPC_CHANNELS.turnSend, (_ev, rawInput: unknown) => {
    const parsed = SendMessageInputSchema.parse(rawInput);
    return orchestrator.sendMessage(parsed);
  });
  handleTrusted(IPC_CHANNELS.turnAbort, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.abortAgent(agentId);
  });
  handleTrusted(IPC_CHANNELS.turnClearError, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.clearAgentError(agentId);
  });
  handleTrusted(
    IPC_CHANNELS.turnSideQuestion,
    (_ev, rawAgentId: unknown, rawQuestion: unknown, rawThreadId: unknown) => {
      const agentId = z.string().min(1).parse(rawAgentId);
      const question = z.string().min(1).max(20_000).parse(rawQuestion);
      const threadId = z.string().optional().parse(rawThreadId);
      return orchestrator.askSideQuestion(agentId, question, threadId);
    },
  );

  // Workspace, Memories, Skills & Routines
  handleTrusted(IPC_CHANNELS.workspaceListFiles, (_ev, rawAgentId: unknown, rawSubPath: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    const subPath = z.string().optional().parse(rawSubPath);
    return orchestrator.listFiles(agentId, subPath);
  });
  handleTrusted(IPC_CHANNELS.workspaceReadFile, (_ev, rawAgentId: unknown, rawRelPath: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    const relPath = z.string().min(1).parse(rawRelPath);
    return orchestrator.readFilePreview(agentId, relPath);
  });
  handleTrusted(
    IPC_CHANNELS.workspaceTransferFile,
    (_ev, rawFromId: unknown, rawToId: unknown, rawRelPath: unknown) => {
      const fromId = z.string().min(1).parse(rawFromId);
      const toId = z.string().min(1).parse(rawToId);
      const relPath = z.string().min(1).parse(rawRelPath);
      return orchestrator.transferFileBetweenAgents(fromId, toId, relPath);
    },
  );

  handleTrusted(IPC_CHANNELS.skillsList, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.listSkills(agentId);
  });
  handleTrusted(IPC_CHANNELS.skillsListAll, (_ev, rawOptions?: unknown) => {
    const options = z.object({ includeArchived: z.boolean().optional() }).optional().parse(rawOptions);
    return orchestrator.listAllSkills(options);
  });
  handleTrusted(IPC_CHANNELS.skillsReviewList, () => orchestrator.listSkillOverlapPairs());
  handleTrusted(IPC_CHANNELS.skillsReviewPreview, (_ev, rawInput: unknown) => {
    const input = z.object({ leftPath: z.string().min(1), rightPath: z.string().min(1) }).parse(rawInput);
    return orchestrator.previewSkillMerge(input.leftPath, input.rightPath);
  });
  handleTrusted(IPC_CHANNELS.skillsReviewMerge, (_ev, rawInput: unknown) => {
    const input = ConfirmSkillMergeInputSchema.parse(rawInput);
    return orchestrator.confirmSkillMerge(input);
  });

  handleTrusted(IPC_CHANNELS.memoriesList, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.listMemories(agentId);
  });
  handleTrusted(
    IPC_CHANNELS.memoriesSearchFts,
    (_ev, rawAgentId: unknown, rawQuery: unknown, rawOptions: unknown) => {
      const agentId = z.string().min(1).parse(rawAgentId);
      const query = z.string().max(400).parse(rawQuery);
      const opts = z
        .object({
          limit: z.number().int().min(1).max(100).optional(),
          channelId: z.string().min(1).optional(),
        })
        .optional()
        .parse(rawOptions);
      return orchestrator.searchMemoriesHybrid(agentId, query, opts);
    },
  );
  handleTrusted(IPC_CHANNELS.memoriesCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateMemoryInputSchema.parse(rawInput);
    return orchestrator.createMemory(parsed);
  });
  handleTrusted(IPC_CHANNELS.memoriesDelete, (_ev, rawId: unknown) => {
    const memoryId = z.string().min(1).parse(rawId);
    return orchestrator.deleteMemory(memoryId);
  });
  handleTrusted(IPC_CHANNELS.memoriesPreviewAccess, (_ev, rawId: unknown) => {
    const memoryId = z.string().min(1).parse(rawId);
    return orchestrator.previewMemoryAccess(memoryId);
  });
  handleTrusted(IPC_CHANNELS.memoriesShare, (_ev, rawInput: unknown) => {
    const parsed = ShareMemoryInputSchema.parse(rawInput);
    const memory = orchestrator.shareMemory(parsed, "Owner");
    const access = orchestrator.previewMemoryAccess(parsed.memoryId);
    return { memory, access };
  });
  handleTrusted(IPC_CHANNELS.memoriesRevokeShare, (_ev, rawInput: unknown) => {
    const parsed = RevokeMemoryShareInputSchema.parse(rawInput);
    const memory = orchestrator.revokeMemoryShare(parsed, "Owner");
    const access = orchestrator.previewMemoryAccess(parsed.memoryId);
    return { memory, access };
  });
  handleTrusted(IPC_CHANNELS.memoriesPreviewCorrectionImpact, (_ev, rawInput: unknown) => {
    const parsed = MemoryCorrectionPreviewInputSchema.parse(rawInput);
    return orchestrator.previewMemoryCorrectionImpact(parsed);
  });
  handleTrusted(IPC_CHANNELS.memoriesApplyCorrectionWithScope, (_ev, rawInput: unknown) => {
    const parsed = MemoryCorrectionApplyInputSchema.parse(rawInput);
    return orchestrator.applyMemoryCorrectionWithScope(parsed, "Owner");
  });
  handleTrusted(IPC_CHANNELS.knowledgeGetSummary, () => orchestrator.getKnowledgeArchitectureSummary());
  handleTrusted(IPC_CHANNELS.knowledgeUpdateConfig, (_ev, rawInput: unknown) => {
    const parsed = UpdateKnowledgeSyncConfigInputSchema.parse(rawInput);
    return orchestrator.updateKnowledgeSyncConfig(parsed);
  });
  handleTrusted(IPC_CHANNELS.knowledgeRunSync, () => orchestrator.scanAndSyncKnowledgeVault());
  handleTrusted(IPC_CHANNELS.knowledgeResolveConflict, (_ev, rawInput: unknown) => {
    const parsed = ResolveKnowledgeConflictInputSchema.parse(rawInput);
    return orchestrator.resolveKnowledgeConflict(parsed);
  });
  handleTrusted(IPC_CHANNELS.knowledgeRagStatus, () => orchestrator.getKnowledgeRagStatus());
  handleTrusted(IPC_CHANNELS.knowledgeRagReindex, (_ev, rawOptions?: unknown) => {
    const opts = z.object({ force: z.boolean().optional() }).optional().parse(rawOptions);
    return orchestrator.reindexKnowledgeBase(opts);
  });
  handleTrusted(IPC_CHANNELS.knowledgeRagSearch, (_ev, rawQuery: unknown, rawOptions?: unknown) => {
    const query = z.string().parse(rawQuery);
    const opts = z
      .object({
        limit: z.number().int().min(1).max(30).optional(),
        sourceKind: z.enum(["obsidian", "shared", "workspace"]).optional(),
        autoIndex: z.boolean().optional(),
      })
      .optional()
      .parse(rawOptions);
    return orchestrator.searchKnowledgeBase(query, opts);
  });
  handleTrusted(IPC_CHANNELS.notificationsList, (_ev, rawOptions?: unknown) => {
    const opts = z
      .object({
        limit: z.number().int().min(1).max(200).optional(),
        unreadOnly: z.boolean().optional(),
        category: NotificationCategorySchema.optional(),
      })
      .optional()
      .parse(rawOptions);
    return orchestrator.listNotifications(opts);
  });
  handleTrusted(IPC_CHANNELS.notificationsMarkRead, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.markNotificationRead(id);
  });
  handleTrusted(IPC_CHANNELS.notificationsMarkAllRead, () => orchestrator.markAllNotificationsRead());
  handleTrusted(IPC_CHANNELS.notificationsUpdatePreferences, (_ev, rawPatch: unknown) => {
    const patch = UpdateNotificationPreferencesInputSchema.parse(rawPatch);
    return orchestrator.updateNotificationPreferences(patch);
  });
  handleTrusted(IPC_CHANNELS.notificationsRegisterPushToken, (_ev, rawInput: unknown) => {
    const parsed = RegisterPushTokenInputSchema.parse(rawInput);
    return orchestrator.registerPushToken(parsed);
  });
  handleTrusted(IPC_CHANNELS.notificationsUnregisterPushToken, (_ev, rawToken: unknown) => {
    const token = z.string().min(1).parse(rawToken);
    return orchestrator.unregisterPushToken(token);
  });
  handleTrusted(IPC_CHANNELS.briefsGetConfig, () => orchestrator.getDailyBriefConfig());
  handleTrusted(IPC_CHANNELS.briefsUpdateConfig, (_ev, rawPatch: unknown) => {
    const patch = UpdateDailyBriefConfigInputSchema.parse(rawPatch);
    return orchestrator.updateDailyBriefConfig(patch);
  });
  handleTrusted(IPC_CHANNELS.briefsList, (_ev, rawLimit?: unknown) => {
    const limit = z.number().int().min(1).max(120).optional().parse(rawLimit);
    return orchestrator.listDailyBriefs(limit);
  });
  handleTrusted(IPC_CHANNELS.briefsGenerate, (_ev, rawInput?: unknown) => {
    const parsed = GenerateDailyBriefInputSchema.parse(rawInput ?? {});
    return orchestrator.generateDailyBrief(parsed);
  });
  handleTrusted(IPC_CHANNELS.briefsDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteDailyBrief(id);
  });
  handleTrusted(IPC_CHANNELS.pluginsList, () => orchestrator.listUserPlugins());
  handleTrusted(IPC_CHANNELS.pluginsReload, () => orchestrator.reloadUserPlugins());
  handleTrusted(IPC_CHANNELS.a2aGetCard, async () => {
    const res = await orchestrator.handleA2AJsonRpc({
      jsonrpc: "2.0",
      id: "ipc-card",
      method: "agent/card",
    });
    return res.result;
  });
  handleTrusted(IPC_CHANNELS.swarmsList, (_ev, rawLimit?: unknown) => {
    const limit = z.number().int().min(1).max(100).optional().parse(rawLimit);
    return orchestrator.listSwarmSessions(limit);
  });
  handleTrusted(IPC_CHANNELS.swarmsGet, (_ev, rawSwarmId: unknown) => {
    const swarmId = z.string().min(1).parse(rawSwarmId);
    return orchestrator.getSwarmDetail(swarmId);
  });
  handleTrusted(IPC_CHANNELS.swarmsLaunch, (_ev, rawInput: unknown, rawAwait?: unknown) => {
    const parsed = LaunchSwarmInputSchema.parse(rawInput);
    const awaitCompletion = z.boolean().optional().parse(rawAwait) ?? false;
    return orchestrator.launchSwarm(parsed, { awaitCompletion });
  });
  handleTrusted(
    IPC_CHANNELS.swarmsPostBoard,
    (_ev, rawSwarmId: unknown, rawAuthor: unknown, rawContent: unknown) => {
      const swarmId = z.string().min(1).parse(rawSwarmId);
      const author = z.string().trim().min(1).max(80).parse(rawAuthor);
      const content = z.string().trim().min(1).max(8000).parse(rawContent);
      return orchestrator.postSwarmBoardMessage(swarmId, author, content);
    },
  );
  handleTrusted(IPC_CHANNELS.swarmsCancel, (_ev, rawSwarmId: unknown) => {
    const swarmId = z.string().min(1).parse(rawSwarmId);
    return orchestrator.cancelSwarm(swarmId);
  });
  handleTrusted(IPC_CHANNELS.mcpListResources, (_ev, rawServerId: unknown) => {
    const serverId = z.string().min(1).parse(rawServerId);
    return orchestrator.listMcpResources(serverId);
  });
  handleTrusted(IPC_CHANNELS.mcpReadResource, (_ev, rawServerId: unknown, rawUri: unknown) => {
    const serverId = z.string().min(1).parse(rawServerId);
    const uri = z.string().min(1).parse(rawUri);
    return orchestrator.readMcpResource(serverId, uri);
  });
  handleTrusted(IPC_CHANNELS.mcpListPrompts, (_ev, rawServerId: unknown) => {
    const serverId = z.string().min(1).parse(rawServerId);
    return orchestrator.listMcpPrompts(serverId);
  });
  handleTrusted(
    IPC_CHANNELS.mcpGetPrompt,
    (_ev, rawServerId: unknown, rawName: unknown, rawArgs?: unknown) => {
      const serverId = z.string().min(1).parse(rawServerId);
      const name = z.string().min(1).parse(rawName);
      const args = z.record(z.string(), z.string()).optional().parse(rawArgs);
      return orchestrator.getMcpPrompt(serverId, name, args);
    },
  );
  handleTrusted(IPC_CHANNELS.externalAgentsList, () => orchestrator.listExternalAgents());
  handleTrusted(IPC_CHANNELS.externalAgentsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateExternalAgentInputSchema.parse(rawInput);
    return orchestrator.createExternalAgent(parsed);
  });
  handleTrusted(IPC_CHANNELS.externalAgentsDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteExternalAgent(id);
  });
  handleTrusted(IPC_CHANNELS.externalAgentsInvoke, (_ev, rawId: unknown, rawPrompt: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const prompt = z.string().min(1).max(32_000).parse(rawPrompt);
    return orchestrator.invokeExternalAgent(id, prompt);
  });
  handleTrusted(IPC_CHANNELS.evalsRunOffline, () => orchestrator.runOfflineEvalSuite());
  handleTrusted(IPC_CHANNELS.evalsComparePrompts, (_ev, rawInput: unknown) => {
    const parsed = PromptModelComparisonInputSchema.parse(rawInput);
    return orchestrator.runPromptModelComparison(parsed);
  });

  handleTrusted(IPC_CHANNELS.routinesList, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().min(1).parse(rawAgentId);
    return orchestrator.listRoutines(agentId);
  });
  handleTrusted(IPC_CHANNELS.routinesCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateRoutineInputSchema.parse(rawInput);
    return orchestrator.createRoutine(parsed);
  });
  handleTrusted(IPC_CHANNELS.routinesUpdate, (_ev, rawInput: unknown) => {
    const parsed = UpdateRoutineInputSchema.parse(rawInput);
    return orchestrator.updateRoutine(parsed);
  });
  handleTrusted(IPC_CHANNELS.routinesToggle, (_ev, rawId: unknown, rawEnabled: unknown) => {
    const routineId = z.string().min(1).parse(rawId);
    const enabled = z.boolean().parse(rawEnabled);
    return orchestrator.toggleRoutine(routineId, enabled);
  });
  handleTrusted(IPC_CHANNELS.routinesDelete, (_ev, rawId: unknown) => {
    const routineId = z.string().min(1).parse(rawId);
    return orchestrator.deleteRoutine(routineId);
  });
  handleTrusted(IPC_CHANNELS.routinesRunNow, (_ev, rawId: unknown) => {
    const routineId = z.string().min(1).parse(rawId);
    return orchestrator.runRoutineNow(routineId);
  });
  handleTrusted(IPC_CHANNELS.routinesExportIcs, (_ev, rawAgentId?: unknown) => {
    const agentId = z.string().min(1).optional().parse(rawAgentId);
    return orchestrator.exportRoutinesIcsCalendar(agentId);
  });
  handleTrusted(IPC_CHANNELS.routineFlowsList, (_ev, rawRoutineId?: unknown) => {
    const routineId = z.string().min(1).optional().parse(rawRoutineId);
    return orchestrator.listRoutineFlowLinks(routineId);
  });
  handleTrusted(IPC_CHANNELS.routineFlowsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateRoutineFlowLinkInputSchema.parse(rawInput);
    return orchestrator.createRoutineFlowLink(parsed);
  });
  handleTrusted(IPC_CHANNELS.routineFlowsDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteRoutineFlowLink(id);
  });
  handleTrusted(IPC_CHANNELS.waitsList, (_ev, rawAgentId?: unknown) => {
    const agentId = z.string().min(1).optional().parse(rawAgentId);
    return orchestrator.listAgentWaits(agentId);
  });
  handleTrusted(IPC_CHANNELS.waitsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateAgentWaitInputSchema.parse(rawInput);
    return orchestrator.createAgentWait(parsed);
  });
  handleTrusted(IPC_CHANNELS.waitsClose, (_ev, rawId: unknown, rawStatus?: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const status = rawStatus === "cancelled" ? "cancelled" : "closed";
    return orchestrator.closeAgentWait(id, status);
  });

  // Embedded Browser & Automation
  handleTrusted(IPC_CHANNELS.browserOpen, (_ev, rawUrl: unknown, rawBounds?: unknown, rawOpts?: unknown) => {
    const url = z.string().min(1).parse(rawUrl);
    const bounds = rawBounds ? BrowserBoundsSchema.parse(rawBounds) : undefined;
    const opts = z
      .object({
        profileId: z.string().optional(),
        tabId: z.string().optional(),
        newTab: z.boolean().optional(),
      })
      .optional()
      .parse(rawOpts);
    return requireBrowserManager().open(url, bounds, opts);
  });
  handleTrusted(IPC_CHANNELS.browserNavigate, (_ev, rawUrl: unknown, rawTabId?: unknown) => {
    const url = z.string().min(1).parse(rawUrl);
    const tabId = z.string().optional().parse(rawTabId);
    return requireBrowserManager().navigate(url, tabId);
  });
  handleTrusted(IPC_CHANNELS.browserGetState, () => activeBrowserManager?.getState() ?? CLOSED_BROWSER_STATE);
  handleTrusted(
    IPC_CHANNELS.browserNewTab,
    (_ev, rawUrl?: unknown, rawProfileId?: unknown, rawBounds?: unknown) => {
      const url = z.string().optional().parse(rawUrl);
      const profileId = z.string().optional().parse(rawProfileId);
      const bounds = rawBounds ? BrowserBoundsSchema.parse(rawBounds) : undefined;
      return requireBrowserManager().newTab(url, profileId, bounds);
    },
  );
  handleTrusted(IPC_CHANNELS.browserSelectTab, (_ev, rawTabId: unknown, rawBounds?: unknown) => {
    const tabId = z.string().min(1).parse(rawTabId);
    const bounds = rawBounds ? BrowserBoundsSchema.parse(rawBounds) : undefined;
    return requireBrowserManager().selectTab(tabId, bounds);
  });
  handleTrusted(IPC_CHANNELS.browserCloseTab, (_ev, rawTabId: unknown) => {
    const tabId = z.string().min(1).parse(rawTabId);
    return requireBrowserManager().closeTab(tabId);
  });
  handleTrusted(IPC_CHANNELS.browserGoBack, (_ev, rawTabId?: unknown) => {
    const tabId = z.string().optional().parse(rawTabId);
    return requireBrowserManager().goBack(tabId);
  });
  handleTrusted(IPC_CHANNELS.browserGoForward, (_ev, rawTabId?: unknown) => {
    const tabId = z.string().optional().parse(rawTabId);
    return requireBrowserManager().goForward(tabId);
  });
  handleTrusted(IPC_CHANNELS.browserReload, (_ev, rawTabId?: unknown) => {
    const tabId = z.string().optional().parse(rawTabId);
    return requireBrowserManager().reload(tabId);
  });
  handleTrusted(IPC_CHANNELS.browserTogglePip, (_ev, rawTabId?: unknown) => {
    const tabId = z.string().optional().parse(rawTabId);
    return requireBrowserManager().togglePip(tabId);
  });
  handleTrusted(IPC_CHANNELS.browserSetTakeover, (_ev, rawEnabled: unknown, rawTabId?: unknown) => {
    const enabled = z.boolean().parse(rawEnabled);
    const tabId = z.string().optional().parse(rawTabId);
    return requireBrowserManager().setTakeover(enabled, tabId);
  });
  handleTrusted(IPC_CHANNELS.browserRecorderStart, (_ev, rawTabId?: unknown) => {
    const tabId = z.string().optional().parse(rawTabId);
    return requireBrowserManager().startRecorder(tabId);
  });
  handleTrusted(IPC_CHANNELS.browserRecorderStop, (_ev, rawTabId?: unknown) => {
    const tabId = z.string().optional().parse(rawTabId);
    return requireBrowserManager().stopRecorder(tabId);
  });
  handleTrusted(IPC_CHANNELS.browserSetBounds, (_ev, rawBounds: unknown) => {
    const bounds = BrowserBoundsSchema.parse(rawBounds);
    activeBrowserManager?.setBounds(bounds);
  });
  handleTrusted(IPC_CHANNELS.browserClose, () => {
    if (!activeBrowserManager) {
      return CLOSED_BROWSER_STATE;
    }
    activeBrowserManager.close();
    return activeBrowserManager.getState();
  });
  handleTrusted(IPC_CHANNELS.browserAction, (_ev, rawInput: unknown) => {
    const parsed = BrowserActionInputSchema.parse(rawInput);
    return orchestrator.executeBrowserAction(parsed);
  });
  handleTrusted(IPC_CHANNELS.browserProxiesList, () => orchestrator.listBrowserProxies());
  handleTrusted(IPC_CHANNELS.browserProxiesCreate, async (_ev, rawInput: unknown) => {
    const parsed = CreateBrowserProxyInputSchema.parse(rawInput);
    const created = orchestrator.createBrowserProxy(parsed);
    if (activeBrowserManager) {
      await activeBrowserManager.reapplyProxies();
    }
    return created;
  });
  handleTrusted(IPC_CHANNELS.browserProxiesToggle, async (_ev, rawId: unknown, rawEnabled: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const enabled = z.boolean().parse(rawEnabled);
    const updated = orchestrator.toggleBrowserProxy(id, enabled);
    if (activeBrowserManager) {
      await activeBrowserManager.reapplyProxies();
    }
    return updated;
  });
  handleTrusted(IPC_CHANNELS.browserProxiesDelete, async (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const removed = orchestrator.deleteBrowserProxy(id);
    if (activeBrowserManager) {
      await activeBrowserManager.reapplyProxies();
    }
    return removed;
  });

  // MCP Servers & Tools
  handleTrusted(IPC_CHANNELS.mcpListServers, () => orchestrator.listMcpServers());
  handleTrusted(IPC_CHANNELS.mcpCreateServer, (_ev, rawInput: unknown) => {
    const parsed = CreateMcpServerInputSchema.parse(rawInput);
    return orchestrator.createMcpServer(parsed);
  });
  handleTrusted(IPC_CHANNELS.mcpUpdateServer, (_ev, rawInput: unknown) => {
    const parsed = UpdateMcpServerInputSchema.parse(rawInput);
    return orchestrator.updateMcpServer(parsed);
  });
  handleTrusted(IPC_CHANNELS.mcpToggleServer, (_ev, rawId: unknown, rawEnabled: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const enabled = z.boolean().parse(rawEnabled);
    return orchestrator.toggleMcpServer(id, enabled);
  });
  handleTrusted(
    IPC_CHANNELS.mcpToggleServerTool,
    (_ev, rawId: unknown, rawToolName: unknown, rawEnabled: unknown) => {
      const id = z.string().min(1).parse(rawId);
      const toolName = z.string().min(1).parse(rawToolName);
      const enabled = z.boolean().parse(rawEnabled);
      return orchestrator.toggleMcpServerTool(id, toolName, enabled);
    },
  );
  handleTrusted(IPC_CHANNELS.mcpSearchRegistry, (_ev, rawParams: unknown) => {
    const parsed = z
      .object({
        query: z.string().optional(),
        limit: z.number().int().min(1).max(30).optional(),
        cursor: z.string().optional(),
      })
      .optional()
      .parse(rawParams);
    return orchestrator.searchOfficialMcpRegistry(parsed ?? {});
  });
  handleTrusted(IPC_CHANNELS.mcpDeleteServer, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteMcpServer(id);
  });
  handleTrusted(IPC_CHANNELS.mcpProbeServer, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.probeMcpServer(id);
  });
  handleTrusted(IPC_CHANNELS.mcpCallTool, (_ev, rawInput: unknown) => {
    const parsed = CallMcpToolInputSchema.parse(rawInput);
    return orchestrator.callMcpTool(parsed);
  });
  handleTrusted(IPC_CHANNELS.mcpOAuthStart, (_ev, rawInput: unknown) => {
    const parsed = StartMcpOAuthInputSchema.parse(rawInput);
    return orchestrator.startMcpOAuth(parsed);
  });
  handleTrusted(IPC_CHANNELS.mcpOAuthGetFlow, (_ev, rawFlowId: unknown) => {
    const flowId = z.string().min(1).parse(rawFlowId);
    return orchestrator.getMcpOAuthFlow(flowId);
  });
  handleTrusted(IPC_CHANNELS.mcpOAuthComplete, (_ev, rawInput: unknown) => {
    const parsed = CompleteMcpOAuthInputSchema.parse(rawInput);
    return orchestrator.completeMcpOAuth(parsed);
  });
  handleTrusted(IPC_CHANNELS.mcpOAuthCancel, (_ev, rawFlowId: unknown) => {
    const flowId = z.string().min(1).parse(rawFlowId);
    return orchestrator.cancelMcpOAuth(flowId);
  });
  handleTrusted(IPC_CHANNELS.mcpOAuthDisconnect, (_ev, rawServerId: unknown) => {
    const serverId = z.string().min(1).parse(rawServerId);
    return orchestrator.disconnectMcpOAuth(serverId);
  });
  handleTrusted(IPC_CHANNELS.capabilityCatalogList, () => orchestrator.listCapabilityCatalog());
  handleTrusted(IPC_CHANNELS.capabilityCatalogUpsert, (_ev, rawInput: unknown) => {
    const parsed = UpsertCapabilityGovernanceInputSchema.parse(rawInput);
    return orchestrator.upsertCapabilityGovernance(parsed);
  });
  handleTrusted(IPC_CHANNELS.capabilityCatalogDelete, (_ev, rawKind: unknown, rawKey: unknown) => {
    const kind = CapabilityKindSchema.parse(rawKind);
    const key = z.string().trim().min(1).parse(rawKey);
    return orchestrator.deleteCapabilityGovernance(kind, key);
  });

  // Shared Channels, Mailbox & Shared KV
  handleTrusted(IPC_CHANNELS.channelsList, () => orchestrator.listChannels());
  handleTrusted(IPC_CHANNELS.channelsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateChannelInputSchema.parse(rawInput);
    return orchestrator.createChannel(parsed);
  });
  handleTrusted(IPC_CHANNELS.channelsUpdate, (_ev, rawInput: unknown) => {
    const parsed = UpdateChannelInputSchema.parse(rawInput);
    return orchestrator.updateChannel(parsed);
  });
  handleTrusted(IPC_CHANNELS.channelsDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteChannel(id);
  });
  handleTrusted(
    IPC_CHANNELS.channelsListMessages,
    (_ev, rawChannelId: unknown, rawLimit: unknown, rawBefore: unknown) => {
      const channelId = z.string().min(1).parse(rawChannelId);
      const limit = z.number().int().min(1).max(500).optional().parse(rawLimit);
      const messages = orchestrator.listChannelMessages(
        channelId,
        limit,
        z.string().optional().parse(rawBefore),
      );
      authorizeMediaPaths(
        filterSafeChannelPreviewPaths(
          messages.flatMap((m) => m.attachments.map((a) => a.path)),
          orchestrator.workspaceManager.sharedRoot,
        ),
      );
      return messages;
    },
  );
  handleTrusted(IPC_CHANNELS.channelsSendMessage, async (_ev, rawInput: unknown) => {
    const parsed = SendChannelMessageInputSchema.parse(rawInput);
    const validatedPaths = resolveChannelAttachmentPathsForIpc(
      orchestrator,
      parsed.channelId,
      parsed.targetAgentId,
      parsed.attachmentPaths,
    );
    const created = await orchestrator.sendChannelMessage(
      { ...parsed, attachmentPaths: validatedPaths, senderType: "user", senderId: "user", senderName: "You" },
      { ownerAuthenticated: true },
    );
    authorizeMediaPaths(
      filterSafeChannelPreviewPaths(
        created.attachments.map((a) => a.path),
        orchestrator.workspaceManager.sharedRoot,
      ),
    );
    return created;
  });
  handleTrusted(IPC_CHANNELS.channelsClearHistory, (_ev, rawChannelId: unknown) => {
    const channelId = z.string().min(1).parse(rawChannelId);
    return orchestrator.clearChannelMessages(channelId);
  });
  handleTrusted(IPC_CHANNELS.channelsCompact, (_ev, rawChannelId: unknown) => {
    const channelId = z.string().min(1).parse(rawChannelId);
    return orchestrator.compactChannel(channelId);
  });
  handleTrusted(IPC_CHANNELS.channelsStopDispatch, (_ev, rawChannelId: unknown, rawProcessId: unknown) => {
    const channelId = z.string().min(1).parse(rawChannelId);
    const processId = z.string().min(1).optional().parse(rawProcessId);
    return orchestrator.stopChannelDispatch(channelId, processId);
  });
  handleTrusted(IPC_CHANNELS.channelsReactMessage, (_ev, rawMsgId: unknown, rawEmoji: unknown) => {
    const msgId = z.string().min(1).parse(rawMsgId);
    const emoji = z.string().min(1).max(16).parse(rawEmoji);
    return orchestrator.toggleChannelMessageReaction(msgId, emoji, "user");
  });
  handleTrusted(IPC_CHANNELS.channelsEditMessage, (_ev, rawMsgId: unknown, rawContent: unknown) => {
    const msgId = z.string().min(1).parse(rawMsgId);
    const content = z.string().max(50_000).parse(rawContent);
    return orchestrator.editChannelMessage(msgId, content);
  });
  handleTrusted(IPC_CHANNELS.channelsDeleteMessage, (_ev, rawMsgId: unknown) => {
    const msgId = z.string().min(1).parse(rawMsgId);
    return orchestrator.deleteChannelMessage(msgId);
  });
  handleTrusted(IPC_CHANNELS.channelsTogglePinMessage, (_ev, rawMsgId: unknown) => {
    const msgId = z.string().min(1).parse(rawMsgId);
    return orchestrator.toggleChannelMessagePin(msgId);
  });
  handleTrusted(IPC_CHANNELS.channelsListPinnedMessages, (_ev, rawChannelId: unknown, rawLimit?: unknown) => {
    const channelId = z.string().min(1).parse(rawChannelId);
    const limit = z.number().int().min(1).max(200).optional().parse(rawLimit);
    return orchestrator.listPinnedChannelMessages(channelId, limit);
  });
  handleTrusted(IPC_CHANNELS.channelsRegenerateMessage, (_ev, rawMsgId: unknown) => {
    const msgId = z.string().min(1).parse(rawMsgId);
    return orchestrator.regenerateChannelMessage(msgId, { ownerAuthenticated: true });
  });
  handleTrusted(
    IPC_CHANNELS.channelsSearchMessages,
    (_ev, rawChannelId: unknown, rawQuery: unknown, rawLimit?: unknown) => {
      const channelId = z.string().min(1).parse(rawChannelId);
      const query = z.string().max(500).parse(rawQuery);
      const limit = z.number().int().min(1).max(100).optional().parse(rawLimit);
      return orchestrator.searchChannelMessages(channelId, query, limit);
    },
  );
  handleTrusted(
    IPC_CHANNELS.channelsReadMessageWindow,
    (_ev, rawChannelId: unknown, rawAround: unknown, rawBefore?: unknown, rawAfter?: unknown) => {
      const channelId = z.string().min(1).parse(rawChannelId);
      const around = z.string().min(1).parse(rawAround);
      const before = z.number().int().min(0).max(100).optional().parse(rawBefore);
      const after = z.number().int().min(0).max(100).optional().parse(rawAfter);
      return orchestrator.readChannelMessageWindow(channelId, around, before, after);
    },
  );
  handleTrusted(IPC_CHANNELS.channelsMarkRead, (_ev, rawChannelId: unknown) => {
    const channelId = z.string().min(1).parse(rawChannelId);
    return orchestrator.markChannelRead(channelId);
  });
  handleTrusted(IPC_CHANNELS.channelsExportMarkdown, (_ev, rawChannelId: unknown) => {
    const channelId = z.string().min(1).parse(rawChannelId);
    return orchestrator.exportChannelMarkdown(channelId);
  });

  handleTrusted(IPC_CHANNELS.mailboxList, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().optional().parse(rawAgentId);
    return orchestrator.listAgentMail(agentId);
  });
  handleTrusted(IPC_CHANNELS.mailboxSend, (_ev, rawInput: unknown) => {
    const parsed = SendAgentMailInputSchema.parse(rawInput);
    const validatedPaths =
      parsed.attachmentPaths.length > 0
        ? assertSafeSystemAttachmentPaths(parsed.attachmentPaths, orchestrator.workspaceManager.sharedRoot)
        : [];
    return orchestrator.sendAgentMail(
      { ...parsed, attachmentPaths: validatedPaths },
      { triggerOrigin: "owner" },
    );
  });

  handleTrusted(IPC_CHANNELS.sharedKvList, (_ev, rawNamespace: unknown) => {
    const ns = z.string().optional().parse(rawNamespace);
    return orchestrator.listSharedKv(ns);
  });
  handleTrusted(IPC_CHANNELS.sharedKvSet, (_ev, rawInput: unknown) => {
    const parsed = SetSharedKvInputSchema.parse(rawInput);
    return orchestrator.setSharedKv(parsed);
  });
  handleTrusted(IPC_CHANNELS.sharedKvDelete, (_ev, rawNs: unknown, rawKey: unknown) => {
    const ns = z.string().min(1).parse(rawNs);
    const key = z.string().min(1).parse(rawKey);
    return orchestrator.deleteSharedKv(ns, key);
  });

  // Webhooks & Multi-Step Workflows
  handleTrusted(IPC_CHANNELS.webhooksList, () => orchestrator.listWebhooks());
  handleTrusted(IPC_CHANNELS.webhooksCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateWebhookInputSchema.parse(rawInput);
    return orchestrator.createWebhook(parsed);
  });
  handleTrusted(IPC_CHANNELS.webhooksDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteWebhook(id);
  });

  handleTrusted(IPC_CHANNELS.workflowsList, () => orchestrator.listWorkflows());
  handleTrusted(IPC_CHANNELS.workflowsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateWorkflowInputSchema.parse(rawInput);
    return orchestrator.createWorkflow(parsed);
  });
  handleTrusted(IPC_CHANNELS.workflowsUpdate, (_ev, rawInput: unknown) => {
    const parsed = UpdateWorkflowInputSchema.parse(rawInput);
    return orchestrator.updateWorkflow(parsed);
  });
  handleTrusted(IPC_CHANNELS.workflowsDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteWorkflow(id);
  });
  handleTrusted(IPC_CHANNELS.workflowsRun, (_ev, rawId: unknown, rawInput: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const input = z.string().default("").parse(rawInput);
    return orchestrator.runWorkflow(id, input);
  });
  handleTrusted(IPC_CHANNELS.workflowsResumeRun, (_ev, rawRunId: unknown, rawOptions?: unknown) => {
    const runId = z.string().min(1).parse(rawRunId);
    const options = rawOptions ? ResumeWorkflowRunInputSchema.parse(rawOptions) : undefined;
    return orchestrator.resumeWorkflowRun(runId, options);
  });
  handleTrusted(IPC_CHANNELS.workflowsResolveApproval, (_ev, rawRunId: unknown, rawInput: unknown) => {
    const runId = z.string().min(1).parse(rawRunId);
    const parsed = ResolveWorkflowApprovalInputSchema.parse(rawInput);
    return orchestrator.resolveWorkflowApproval(runId, parsed);
  });
  handleTrusted(IPC_CHANNELS.workflowsListRuns, (_ev, rawWfId: unknown) => {
    const wfId = z.string().optional().parse(rawWfId);
    return orchestrator.listWorkflowRuns(wfId);
  });
  handleTrusted(IPC_CHANNELS.heartbeatsListTriggers, (_ev, rawEventType?: unknown) => {
    const eventType = rawEventType ? HeartbeatEventTypeSchema.parse(rawEventType) : undefined;
    return orchestrator.listEventTriggers(eventType);
  });
  handleTrusted(IPC_CHANNELS.heartbeatsCreateTrigger, (_ev, rawInput: unknown) => {
    const parsed = CreateEventTriggerInputSchema.parse(rawInput);
    return orchestrator.createEventTrigger(parsed);
  });
  handleTrusted(IPC_CHANNELS.heartbeatsUpdateTrigger, (_ev, rawInput: unknown) => {
    const parsed = UpdateEventTriggerInputSchema.parse(rawInput);
    return orchestrator.updateEventTrigger(parsed);
  });
  handleTrusted(IPC_CHANNELS.heartbeatsDeleteTrigger, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteEventTrigger(id);
  });
  handleTrusted(IPC_CHANNELS.heartbeatsListEvents, (_ev, rawLimit?: unknown, rawEventType?: unknown) => {
    const limit = typeof rawLimit === "number" ? rawLimit : 100;
    const eventType = rawEventType ? HeartbeatEventTypeSchema.parse(rawEventType) : undefined;
    return orchestrator.listHeartbeatEvents(limit, eventType);
  });
  handleTrusted(IPC_CHANNELS.watchdogListAlerts, (_ev, rawOptions?: unknown) => {
    const options = z
      .object({
        includeResolved: z.boolean().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .optional()
      .parse(rawOptions);
    return orchestrator.listWatchdogAlerts(options);
  });
  handleTrusted(IPC_CHANNELS.watchdogSweep, () => orchestrator.runWatchdogSweep());
  handleTrusted(IPC_CHANNELS.routinesPreviewImpact, (_ev, rawRoutineId: unknown) => {
    const routineId = z.string().min(1).parse(rawRoutineId);
    return orchestrator.previewRoutineImpact(routineId);
  });
  handleTrusted(IPC_CHANNELS.routinesPreviewDraftImpact, (_ev, rawInput: unknown) => {
    const parsed = PreviewRoutineImpactDraftInputSchema.parse(rawInput);
    return orchestrator.previewRoutineImpactDraft(parsed);
  });
  handleTrusted(IPC_CHANNELS.automationGetHealth, () => orchestrator.getAutomationHealthSummary());

  // Messaging Bridges (Telegram / Discord / Slack / WhatsApp Baileys)
  handleTrusted(IPC_CHANNELS.bridgesList, () => orchestrator.listMessagingBridges());
  handleTrusted(IPC_CHANNELS.bridgesCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateMessagingBridgeInputSchema.parse(rawInput);
    return orchestrator.createMessagingBridge(parsed);
  });
  handleTrusted(IPC_CHANNELS.bridgesToggle, (_ev, rawId: unknown, rawEnabled: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const enabled = z.boolean().parse(rawEnabled);
    return orchestrator.toggleMessagingBridge(id, enabled);
  });
  handleTrusted(IPC_CHANNELS.bridgesDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteMessagingBridge(id);
  });
  handleTrusted(IPC_CHANNELS.bridgesTest, (_ev, rawId: unknown, rawText: unknown) => {
    const id = z.string().min(1).parse(rawId);
    const text = z.string().optional().parse(rawText);
    return orchestrator.testMessagingBridge(id, text);
  });
  handleTrusted(IPC_CHANNELS.bridgesConnectWhatsapp, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.connectWhatsAppBridge(id);
  });
  handleTrusted(IPC_CHANNELS.bridgesDisconnectWhatsapp, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.disconnectWhatsAppBridge(id);
  });
  handleTrusted(IPC_CHANNELS.outboundListRecent, (_ev, rawLimit: unknown) => {
    const limit = z.number().int().min(1).max(100).optional().parse(rawLimit);
    return orchestrator.listRecentOutboundDeliveries(limit);
  });

  // Enterprise Connectors (GitHub, 1Password, Bitwarden)
  handleTrusted(IPC_CHANNELS.connectorsGithubStatus, () => orchestrator.getGitHubConnectorStatus());
  handleTrusted(IPC_CHANNELS.connectorsGithubConnect, (_ev, rawToken: unknown) => {
    const token = z.string().min(1).parse(rawToken);
    return orchestrator.connectGitHubConnector(token);
  });
  handleTrusted(IPC_CHANNELS.connectorsGithubDisconnect, () => orchestrator.disconnectGitHubConnector());
  handleTrusted(IPC_CHANNELS.connectorsGithubStartDeviceFlow, () => orchestrator.startGitHubDeviceFlow());
  handleTrusted(IPC_CHANNELS.connectorsGithubGetDeviceFlow, (_ev, rawFlowId: unknown) => {
    const flowId = z.string().min(1).parse(rawFlowId);
    return orchestrator.getGitHubDeviceFlow(flowId);
  });
  handleTrusted(IPC_CHANNELS.connectorsGithubCancelDeviceFlow, (_ev, rawFlowId: unknown) => {
    const flowId = z.string().min(1).parse(rawFlowId);
    return orchestrator.cancelGitHubDeviceFlow(flowId);
  });
  handleTrusted(IPC_CHANNELS.connectorsGithubListRepos, () => orchestrator.listGitHubRepos());
  handleTrusted(IPC_CHANNELS.connectorsGithubListIssues, (_ev, rawRepo: unknown) => {
    const repoFullName = z.string().min(1).parse(rawRepo);
    return orchestrator.listGitHubIssues(repoFullName);
  });
  handleTrusted(IPC_CHANNELS.connectorsOnePasswordStatus, () => orchestrator.getOnePasswordStatus());
  handleTrusted(IPC_CHANNELS.connectorsOnePasswordConnect, (_ev, rawToken: unknown) => {
    const token = z.string().min(1).parse(rawToken);
    return orchestrator.connectOnePassword(token);
  });
  handleTrusted(IPC_CHANNELS.connectorsOnePasswordDisconnect, () => orchestrator.disconnectOnePassword());
  handleTrusted(IPC_CHANNELS.connectorsOnePasswordListLogins, () => orchestrator.listOnePasswordLogins());
  handleTrusted(IPC_CHANNELS.connectorsBitwardenStatus, () => orchestrator.getBitwardenStatus());
  handleTrusted(IPC_CHANNELS.connectorsBitwardenConnect, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        serverUrl: z.string().optional(),
        email: z.string().optional(),
        sessionKey: z.string().min(1),
      })
      .parse(rawInput);
    return orchestrator.connectBitwarden(parsed);
  });
  handleTrusted(IPC_CHANNELS.connectorsBitwardenUnlock, (_ev, rawInput: unknown) => {
    const parsed = UnlockBitwardenInputSchema.parse(rawInput);
    return orchestrator.unlockBitwarden(parsed);
  });
  handleTrusted(IPC_CHANNELS.connectorsBitwardenDisconnect, () => orchestrator.disconnectBitwarden());
  handleTrusted(IPC_CHANNELS.connectorsBitwardenListLogins, () => orchestrator.listBitwardenLogins());
  handleTrusted(IPC_CHANNELS.connectorsProtonStatus, () => orchestrator.getProtonPassStatus());
  handleTrusted(IPC_CHANNELS.connectorsProtonListLogins, () => orchestrator.listProtonPassLogins());
  handleTrusted(IPC_CHANNELS.connectorsAppleQuery, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        app: z.enum(["Mail", "Calendar", "Contacts", "Reminders", "Notes", "Safari"]),
        action: z.enum(["list", "search", "summary"]).optional(),
        query: z.string().optional(),
        limit: z.number().int().min(1).max(25).optional(),
      })
      .parse(rawInput);
    return orchestrator.queryAppleApp(parsed);
  });
  handleTrusted(IPC_CHANNELS.connectorsComposioStatus, () => orchestrator.getComposioStatus());
  handleTrusted(IPC_CHANNELS.connectorsComposioConnect, (_ev, rawKey: unknown) => {
    const key = z.string().min(1).parse(rawKey);
    return orchestrator.connectComposio(key);
  });
  handleTrusted(IPC_CHANNELS.connectorsComposioDisconnect, () => orchestrator.disconnectComposio());
  handleTrusted(IPC_CHANNELS.connectorsComposioExecute, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        actionName: z.string().min(1),
        input: z.record(z.string(), z.unknown()).default({}),
      })
      .parse(rawInput);
    return orchestrator.executeComposioAction(parsed.actionName, parsed.input);
  });
  handleTrusted(IPC_CHANNELS.connectorsGoogleStatus, () => orchestrator.getGoogleWorkspaceStatus());
  handleTrusted(IPC_CHANNELS.connectorsGoogleConfigure, (_ev, rawInput: unknown) => {
    const parsed = GoogleWorkspaceConfigInputSchema.parse(rawInput);
    return orchestrator.configureGoogleWorkspace(parsed);
  });
  handleTrusted(IPC_CHANNELS.connectorsGoogleStartOAuth, (_ev, rawInput: unknown) => {
    const parsed = StartConnectorOAuthInputSchema.parse(rawInput ?? {});
    return orchestrator.startGoogleWorkspaceOAuth(parsed);
  });
  handleTrusted(IPC_CHANNELS.connectorsGoogleDisconnect, (_ev, rawClear?: unknown) =>
    orchestrator.disconnectGoogleWorkspace(Boolean(rawClear)),
  );
  handleTrusted(IPC_CHANNELS.connectorsLinkedInStatus, () => orchestrator.getLinkedInStatus());
  handleTrusted(IPC_CHANNELS.connectorsLinkedInConfigure, (_ev, rawInput: unknown) => {
    const parsed = LinkedInConfigInputSchema.parse(rawInput);
    return orchestrator.configureLinkedIn(parsed);
  });
  handleTrusted(IPC_CHANNELS.connectorsLinkedInStartOAuth, (_ev, rawInput: unknown) => {
    const parsed = StartConnectorOAuthInputSchema.parse(rawInput ?? {});
    return orchestrator.startLinkedInOAuth(parsed);
  });
  handleTrusted(IPC_CHANNELS.connectorsLinkedInDisconnect, (_ev, rawClear?: unknown) =>
    orchestrator.disconnectLinkedIn(Boolean(rawClear)),
  );
  handleTrusted(IPC_CHANNELS.connectorsOAuthGetFlow, (_ev, rawFlowId: unknown) => {
    const flowId = z.string().min(1).parse(rawFlowId);
    return orchestrator.getConnectorOAuthFlow(flowId);
  });
  handleTrusted(IPC_CHANNELS.connectorsOAuthCompleteFlow, (_ev, rawInput: unknown) => {
    const parsed = CompleteConnectorOAuthInputSchema.parse(rawInput);
    return orchestrator.completeConnectorOAuth(parsed.flowId, parsed.callbackUrlOrCode);
  });
  handleTrusted(IPC_CHANNELS.connectorsOAuthCancelFlow, (_ev, rawFlowId: unknown) => {
    const flowId = z.string().min(1).parse(rawFlowId);
    return orchestrator.cancelConnectorOAuth(flowId);
  });

  // Vault, Computer Use, Voice, Themes & Diagnostics
  handleTrusted(IPC_CHANNELS.vaultList, () => orchestrator.listVaultItems());
  handleTrusted(IPC_CHANNELS.vaultCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateVaultItemInputSchema.parse(rawInput);
    return orchestrator.createVaultItem(parsed);
  });
  handleTrusted(IPC_CHANNELS.vaultUpdate, (_ev, rawInput: unknown) => {
    const parsed = UpdateVaultItemInputSchema.parse(rawInput);
    return orchestrator.updateVaultItem(parsed);
  });
  handleTrusted(IPC_CHANNELS.vaultDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteVaultItem(id);
  });
  handleTrusted(IPC_CHANNELS.vaultGenerateTotp, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.generateVaultTotp(id);
  });
  handleTrusted(IPC_CHANNELS.vaultListCombinedLogins, () => orchestrator.listCombinedVaultLogins());

  handleTrusted(IPC_CHANNELS.computerUseStatus, () => orchestrator.getComputerUseStatus());
  handleTrusted(IPC_CHANNELS.computerUseSetEnabled, (_ev, rawEnabled: unknown) => {
    const enabled = z.boolean().parse(rawEnabled);
    return orchestrator.setComputerUseEnabled(enabled);
  });
  handleTrusted(IPC_CHANNELS.computerUseAction, (_ev, rawInput: unknown) => {
    const parsed = ComputerUseActionInputSchema.parse(rawInput);
    return orchestrator.executeComputerUseAction(parsed);
  });
  handleTrusted(IPC_CHANNELS.macRequestAutomation, (_ev, rawTargets: unknown) => {
    const targets = z.array(MacAutomationTargetSchema).parse(rawTargets);
    return orchestrator.requestMacAutomation(targets);
  });

  handleTrusted(IPC_CHANNELS.voiceSpeak, (_ev, rawText: unknown) => {
    const text = z.string().min(1).parse(rawText);
    return orchestrator.speakText(text);
  });
  handleTrusted(IPC_CHANNELS.voiceStopSpeaking, () => orchestrator.stopSpeaking());
  handleTrusted(IPC_CHANNELS.voiceTranscribe, (_ev, rawInput: unknown) => {
    const parsed = VoiceTranscribeInputSchema.parse(rawInput);
    return orchestrator.transcribeAudio(parsed);
  });
  handleTrusted(IPC_CHANNELS.voiceHudToggle, (_ev, rawTrigger?: unknown) => {
    const trigger = z
      .enum(["shortcut", "tray", "wake-word", "ui"])
      .optional()
      .default("ui")
      .parse(rawTrigger);
    return getHudManager?.()?.toggleVoiceHud(trigger) ?? { open: false };
  });
  handleTrusted(IPC_CHANNELS.voiceHudShow, (_ev, rawTrigger?: unknown) => {
    const trigger = z
      .enum(["shortcut", "tray", "wake-word", "ui"])
      .optional()
      .default("ui")
      .parse(rawTrigger);
    return getHudManager?.()?.showVoiceHud(trigger) ?? { open: false };
  });
  handleTrusted(IPC_CHANNELS.voiceHudHide, () => {
    return getHudManager?.()?.hideVoiceHud() ?? { open: false };
  });
  handleTrusted(IPC_CHANNELS.voiceHudSetListening, (_ev, rawListening: unknown) => {
    const listening = z.boolean().parse(rawListening);
    return getHudManager?.()?.setVoiceListeningIndicator(listening) ?? { ok: true };
  });
  handleTrusted(IPC_CHANNELS.voiceGetStatus, async () => {
    const serviceStatus = await orchestrator.getVoiceStatus();
    const standby = getHudManager?.()?.getStandbyStatus() ?? {
      standbyActive: false,
      standbyError: null,
      clientSpeaking: false,
    };
    let micPermission = "unknown";
    try {
      micPermission =
        process.platform === "darwin" ? systemPreferences.getMediaAccessStatus("microphone") : "granted";
    } catch {
      micPermission = "unknown";
    }
    return {
      ...serviceStatus,
      activeSpeech: serviceStatus.activeSpeech || standby.clientSpeaking,
      micPermission,
      standbyActive: standby.standbyActive,
      standbyError: standby.standbyError,
    };
  });
  handleTrusted(IPC_CHANNELS.voiceSetClientSpeaking, (_ev, rawSpeaking: unknown) => {
    const speaking = z.boolean().parse(rawSpeaking);
    return getHudManager?.()?.setClientSpeaking(speaking) ?? { ok: true };
  });
  handleTrusted(IPC_CHANNELS.voiceHudReportStandby, (_ev, rawStatus: unknown) => {
    const parsed = z
      .object({
        active: z.boolean(),
        error: z.string().nullable().optional(),
      })
      .parse(rawStatus);
    return getHudManager?.()?.reportStandbyStatus(parsed) ?? { ok: true };
  });

  handleTrusted(IPC_CHANNELS.hostedSitesList, () => orchestrator.listHostedSites());
  handleTrusted(IPC_CHANNELS.hostedSitesCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateHostedSiteInputSchema.parse(rawInput);
    return orchestrator.createHostedSite(parsed);
  });
  handleTrusted(IPC_CHANNELS.hostedSitesStart, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.startHostedSite(id);
  });
  handleTrusted(IPC_CHANNELS.hostedSitesStop, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.stopHostedSite(id);
  });
  handleTrusted(IPC_CHANNELS.hostedSitesDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteHostedSite(id);
  });

  handleTrusted(IPC_CHANNELS.updatesCheck, () => orchestrator.checkForUpdates(appInfo.version));

  handleTrusted(IPC_CHANNELS.bundleExportFile, async () => {
    const win = getActiveMainWindow();
    const dialogOpts: Electron.SaveDialogOptions = {
      title: "Export SapBot Instance Bundle",
      defaultPath: `sapbot-backup-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [
        { name: "SapBot ZIP Archive", extensions: ["zip"] },
        { name: "SapBot JSON Bundle", extensions: ["json"] },
      ],
    };
    const result = win
      ? await dialog.showSaveDialog(win, dialogOpts)
      : await dialog.showSaveDialog(dialogOpts);
    if (result.canceled || !result.filePath) {
      return { ok: false, filePath: null };
    }
    if (result.filePath.toLowerCase().endsWith(".json")) {
      const bundle = orchestrator.exportInstanceBundle(appInfo.version);
      await writeFile(result.filePath, JSON.stringify(bundle, null, 2), "utf8");
    } else {
      const zipBuf = orchestrator.exportInstanceZip(appInfo.version);
      await writeFile(result.filePath, zipBuf);
    }
    return { ok: true, filePath: result.filePath };
  });

  handleTrusted(IPC_CHANNELS.bundleImportFile, async () => {
    const win = getActiveMainWindow();
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "Import SapBot Instance Bundle",
      properties: ["openFile"],
      filters: [{ name: "SapBot Backup (.zip, .json)", extensions: ["zip", "json"] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    const selected = result.filePaths[0];
    if (result.canceled || !selected) return null;
    const fileInfo = await stat(selected);
    const MAX_BUNDLE_BYTES = 256 * 1024 * 1024;
    if (!fileInfo.isFile() || fileInfo.size > MAX_BUNDLE_BYTES) {
      throw new Error("Bundle file exceeds maximum supported size (256 MB).");
    }
    const rawBuf = await readFile(selected);
    const isZip =
      selected.toLowerCase().endsWith(".zip") ||
      (rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b);
    if (isZip) {
      return orchestrator.importInstanceZip(rawBuf);
    }
    const parsed: unknown = JSON.parse(rawBuf.toString("utf8"));
    return orchestrator.importInstanceBundle(parsed);
  });

  handleTrusted(IPC_CHANNELS.bundlePreview, (_ev, rawInput: unknown) => {
    const input = z
      .object({
        bundle: z.unknown().optional(),
        zipBase64: z.string().optional(),
        options: BundleImportOptionsSchema.optional(),
      })
      .parse(rawInput);
    if (input.zipBase64) {
      return orchestrator.previewInstanceZip(Buffer.from(input.zipBase64, "base64"), input.options);
    }
    return orchestrator.previewInstanceBundle(input.bundle, input.options);
  });

  handleTrusted(IPC_CHANNELS.bundleImportWithOptions, (_ev, rawInput: unknown) => {
    const input = z
      .object({
        bundle: z.unknown().optional(),
        zipBase64: z.string().optional(),
        options: BundleImportOptionsSchema.optional(),
      })
      .parse(rawInput);
    if (input.zipBase64) {
      return orchestrator.importInstanceZip(Buffer.from(input.zipBase64, "base64"), input.options);
    }
    return orchestrator.importInstanceBundle(input.bundle, input.options);
  });

  handleTrusted(IPC_CHANNELS.bundleListBatches, () => orchestrator.listBundleImportBatches());

  handleTrusted(IPC_CHANNELS.backupDrillFile, async (_ev, rawOptions?: unknown) => {
    const parsed = rawOptions ? z.object({ passphrase: z.string().optional() }).parse(rawOptions) : undefined;
    const win = getActiveMainWindow();
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "Select SapBot Backup for Isolated Restore Drill",
      properties: ["openFile"],
      filters: [{ name: "SapBot Backup (.zip, .db)", extensions: ["zip", "db"] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    const selected = result.filePaths[0];
    if (result.canceled || !selected) {
      return { canceled: true, filePath: null, report: null };
    }
    const report = orchestrator.runBackupPathDrill(selected, {
      ...(parsed?.passphrase?.trim() ? { passphrase: parsed.passphrase.trim() } : {}),
    });
    return { canceled: false, filePath: selected, report };
  });

  handleTrusted(IPC_CHANNELS.backupDrillLive, () => orchestrator.runLiveBackupDrill());

  handleTrusted(IPC_CHANNELS.bundleRollback, (_ev, rawBatchId: unknown) => {
    const batchId = z.string().min(1).parse(rawBatchId);
    return orchestrator.rollbackBundleImportBatch(batchId);
  });

  handleTrusted(IPC_CHANNELS.skillsInstallMarketplace, (_ev, rawInput: unknown) => {
    const parsed = InstallMarketplaceSkillInputSchema.parse(rawInput);
    return orchestrator.installMarketplaceSkill(parsed);
  });
  handleTrusted(
    IPC_CHANNELS.skillsInstallFromUrl,
    (_ev, rawUrl: unknown, rawAgentId?: unknown, rawSelectedSlugs?: unknown) => {
      const source = z.string().trim().min(1).max(500).parse(rawUrl);
      const isGithubShorthand = /^[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/.*)?$/i.test(source);
      if (!isGithubShorthand && !source.toLowerCase().startsWith("https://")) {
        throw new Error("Only https:// skill URLs or GitHub owner/repo shorthands are permitted.");
      }
      const agentId = z.string().min(1).optional().parse(rawAgentId);
      const selectedSlugs = z.array(z.string().min(1)).optional().parse(rawSelectedSlugs);
      return orchestrator.installSkillFromUrl(source, agentId, selectedSlugs);
    },
  );
  handleTrusted(IPC_CHANNELS.skillsInspectSource, (_ev, rawSource: unknown) => {
    const source = z.string().trim().min(1).max(500).parse(rawSource);
    const isGithubShorthand = /^[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/.*)?$/i.test(source);
    if (!isGithubShorthand && !source.toLowerCase().startsWith("https://")) {
      throw new Error("Only https:// skill URLs or GitHub owner/repo shorthands are permitted.");
    }
    return orchestrator.inspectSkillSource(source);
  });
  handleTrusted(IPC_CHANNELS.skillsImportZip, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        zipBase64: z.string().min(1),
        agentId: z.string().min(1).optional(),
        sourceLabel: z.string().max(200).optional(),
      })
      .parse(rawInput);
    return orchestrator.importSkillZipPackage(parsed);
  });
  handleTrusted(IPC_CHANNELS.skillsDelete, (_ev, rawSkillPath: unknown) => {
    const skillPath = z.string().min(1).parse(rawSkillPath);
    return orchestrator.deleteSkillFile(skillPath);
  });
  handleTrusted(IPC_CHANNELS.skillsGetStudioDetail, (_ev, rawSkillPath: unknown) => {
    const skillPath = z.string().min(1).parse(rawSkillPath);
    return orchestrator.getSkillStudioDetail(skillPath);
  });
  handleTrusted(IPC_CHANNELS.skillsSaveStudio, (_ev, rawInput: unknown) => {
    const parsed = SaveSkillStudioInputSchema.parse(rawInput);
    return orchestrator.saveSkillStudioContent(parsed);
  });
  handleTrusted(IPC_CHANNELS.skillsRollbackRevision, (_ev, rawInput: unknown) => {
    const parsed = RollbackSkillRevisionInputSchema.parse(rawInput);
    return orchestrator.rollbackSkillRevision(parsed);
  });
  handleTrusted(IPC_CHANNELS.skillsSetPinned, (_ev, rawSkillPath: unknown, rawPinned: unknown) => {
    const skillPath = z.string().min(1).parse(rawSkillPath);
    const pinned = z.boolean().parse(rawPinned);
    return orchestrator.setSkillPinnedState(skillPath, pinned);
  });
  handleTrusted(IPC_CHANNELS.skillsRestoreArchived, (_ev, rawSkillPath: unknown) => {
    const skillPath = z.string().min(1).parse(rawSkillPath);
    return orchestrator.restoreArchivedSkillState(skillPath);
  });
  handleTrusted(IPC_CHANNELS.skillsTestStudio, (_ev, rawInput: unknown) => {
    const parsed = TestSkillStudioInputSchema.parse(rawInput);
    return orchestrator.testSkillInStudio(parsed);
  });
  handleTrusted(IPC_CHANNELS.skillsSaveRecordedBrowser, (_ev, rawInput: unknown) => {
    const parsed = SaveRecordedBrowserSkillInputSchema.parse(rawInput);
    return orchestrator.saveRecordedBrowserSkill(parsed);
  });
  handleTrusted(IPC_CHANNELS.skillsRunRecordedBrowser, (_ev, rawInput: unknown) => {
    const parsed = RunRecordedBrowserSkillInputSchema.parse(rawInput);
    return orchestrator.runRecordedBrowserSkill(parsed);
  });
  handleTrusted(IPC_CHANNELS.skillsApplyRecordedRepair, (_ev, rawInput: unknown) => {
    const parsed = ApplyRecordedSkillRepairInputSchema.parse(rawInput);
    return orchestrator.applyRecordedSkillRepair(parsed);
  });
  handleTrusted(IPC_CHANNELS.taskLeasesList, (_ev, rawOptions?: unknown) => {
    const opts = z
      .object({
        namespace: z.string().min(1).optional(),
        includeTerminal: z.boolean().optional(),
      })
      .optional()
      .parse(rawOptions);
    return orchestrator.listTaskLeases(opts);
  });
  handleTrusted(IPC_CHANNELS.taskLeasesRelease, (_ev, rawLeaseId: unknown) => {
    const leaseId = z.string().min(1).parse(rawLeaseId);
    return orchestrator.forceReleaseTaskLease(leaseId);
  });

  handleTrusted(IPC_CHANNELS.projectsList, (_ev, rawStatus?: unknown) => {
    const status = rawStatus !== undefined ? ProjectStatusSchema.parse(rawStatus) : undefined;
    return orchestrator.listProjects(status);
  });
  handleTrusted(IPC_CHANNELS.projectsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateProjectInputSchema.parse(rawInput);
    return orchestrator.createProject(parsed);
  });
  handleTrusted(IPC_CHANNELS.projectsUpdate, (_ev, rawInput: unknown) => {
    const parsed = UpdateProjectInputSchema.parse(rawInput);
    return orchestrator.updateProject(parsed);
  });
  handleTrusted(IPC_CHANNELS.projectsDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteProject(id);
  });
  const issueListFilterSchema = z
    .object({
      projectId: z.string().min(1).optional(),
      status: IssueStatusSchema.optional(),
      priority: IssuePrioritySchema.optional(),
      assigneeAgentId: z.string().min(1).optional(),
      unassigned: z.boolean().optional(),
      parentIssueId: z.string().min(1).optional(),
      channelId: z.string().min(1).optional(),
      search: z.string().max(200).optional(),
      sort: IssueSortOrderSchema.optional(),
      limit: z.number().int().min(1).max(500).optional(),
      offset: z.number().int().min(0).optional(),
      cursor: z.string().max(512).optional(),
    })
    .optional();
  handleTrusted(IPC_CHANNELS.issuesList, (_ev, rawFilter?: unknown) => {
    const filter = issueListFilterSchema.parse(rawFilter);
    return orchestrator.listIssues(filter);
  });
  handleTrusted(IPC_CHANNELS.issuesListPage, (_ev, rawFilter?: unknown) => {
    const filter = issueListFilterSchema.parse(rawFilter);
    return orchestrator.listIssuesPage(filter);
  });
  handleTrusted(IPC_CHANNELS.issuesCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateProjectIssueInputSchema.parse(rawInput);
    return orchestrator.createIssue(parsed);
  });
  handleTrusted(IPC_CHANNELS.issuesUpdate, (_ev, rawInput: unknown) => {
    const parsed = UpdateProjectIssueInputSchema.parse(rawInput);
    return orchestrator.updateIssue(parsed);
  });
  handleTrusted(IPC_CHANNELS.issuesDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteIssue(id);
  });
  handleTrusted(IPC_CHANNELS.issuesListComments, (_ev, rawIssueId: unknown) => {
    const issueId = z.string().min(1).parse(rawIssueId);
    return orchestrator.listIssueComments(issueId);
  });
  handleTrusted(IPC_CHANNELS.issuesAddComment, (_ev, rawInput: unknown) => {
    const parsed = AddIssueCommentInputSchema.parse(rawInput);
    return orchestrator.addIssueComment(parsed);
  });

  // Persistent Canvas Artifacts, Versioning & Inline Comments
  handleTrusted(IPC_CHANNELS.artifactsList, (_ev, rawFilter?: unknown) => {
    const filter = z
      .object({
        agentId: z.string().optional(),
        threadId: z.string().optional(),
        channelId: z.string().optional(),
        projectId: z.string().optional(),
        kind: ArtifactKindSchema.optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .optional()
      .parse(rawFilter);
    return orchestrator.listArtifacts(filter);
  });
  handleTrusted(IPC_CHANNELS.artifactsGet, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.getArtifact(id);
  });
  handleTrusted(IPC_CHANNELS.artifactsCreate, (_ev, rawInput: unknown) => {
    const parsed = CreateArtifactInputSchema.parse(rawInput);
    return orchestrator.createArtifact(parsed);
  });
  handleTrusted(IPC_CHANNELS.artifactsUpdate, (_ev, rawInput: unknown) => {
    const parsed = UpdateArtifactInputSchema.parse(rawInput);
    return orchestrator.updateArtifact(parsed);
  });
  handleTrusted(IPC_CHANNELS.artifactsDelete, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.deleteArtifact(id);
  });
  handleTrusted(IPC_CHANNELS.artifactsListVersions, (_ev, rawArtifactId: unknown) => {
    const artifactId = z.string().min(1).parse(rawArtifactId);
    return orchestrator.listArtifactVersions(artifactId);
  });
  handleTrusted(IPC_CHANNELS.artifactsRestoreVersion, (_ev, rawInput: unknown) => {
    const parsed = RestoreArtifactVersionInputSchema.parse(rawInput);
    return orchestrator.restoreArtifactVersion(parsed);
  });
  handleTrusted(IPC_CHANNELS.artifactsListComments, (_ev, rawArtifactId: unknown, rawStatus?: unknown) => {
    const artifactId = z.string().min(1).parse(rawArtifactId);
    const status = rawStatus ? ArtifactCommentStatusSchema.parse(rawStatus) : undefined;
    return orchestrator.listArtifactComments(artifactId, status);
  });
  handleTrusted(IPC_CHANNELS.artifactsAddComment, (_ev, rawInput: unknown) => {
    const parsed = AddArtifactCommentInputSchema.parse(rawInput);
    return orchestrator.addArtifactComment(parsed);
  });
  handleTrusted(IPC_CHANNELS.artifactsResolveComment, (_ev, rawInput: unknown) => {
    const parsed = ResolveArtifactCommentInputSchema.parse(rawInput);
    return orchestrator.resolveArtifactComment(parsed);
  });

  handleTrusted(IPC_CHANNELS.appFocusMain, (_ev, rawAgentId: unknown) => {
    const agentId = z.string().optional().parse(rawAgentId);
    onFocusMainWindow?.(agentId);
  });

  handleTrusted(IPC_CHANNELS.appQuitNow, () => {
    onQuitAppNow?.();
  });

  handleTrusted(IPC_CHANNELS.themesList, () => orchestrator.listThemes());
  handleTrusted(IPC_CHANNELS.themesGetActive, () => orchestrator.getActiveThemeId());
  handleTrusted(IPC_CHANNELS.themesSetActive, (_ev, rawId: unknown) => {
    const id = z.string().min(1).parse(rawId);
    return orchestrator.setActiveThemeId(id);
  });

  handleTrusted(IPC_CHANNELS.diagnosticsExport, () => orchestrator.exportDiagnostics());

  handleTrusted(IPC_CHANNELS.remoteDesktopGetStatus, (_e, rawTarget?: unknown, rawAdminPin?: unknown) => {
    const target = rawTarget ? RemoteDesktopTargetSchema.parse(rawTarget) : undefined;
    z.string().optional().parse(rawAdminPin);
    return orchestrator.getRemoteDesktopStatus(target);
  });

  handleTrusted(IPC_CHANNELS.remoteDesktopCreateSession, (_e, rawInput?: unknown) => {
    const parsed = z
      .object({
        clientName: z.string().trim().min(1).max(120).optional(),
        displayId: z.string().trim().min(1).max(64).optional(),
        fps: z.number().int().min(1).max(30).optional(),
        maxWidth: z.number().int().min(320).max(3840).optional(),
        target: RemoteDesktopTargetSchema.optional(),
        adminPin: z.string().optional(),
      })
      .optional()
      .parse(rawInput);
    return orchestrator.createRemoteDesktopSession(parsed ?? {});
  });

  handleTrusted(
    IPC_CHANNELS.remoteDesktopSelectDisplay,
    (_e, rawSessionId: unknown, rawDisplayId: unknown, rawTarget?: unknown, rawAdminPin?: unknown) => {
      const sessionId = z.string().min(1).parse(rawSessionId);
      const displayId = z.string().min(1).parse(rawDisplayId);
      const target = rawTarget ? RemoteDesktopTargetSchema.parse(rawTarget) : undefined;
      z.string().optional().parse(rawAdminPin);
      return orchestrator.selectRemoteDesktopDisplay(sessionId, displayId, target);
    },
  );

  handleTrusted(
    IPC_CHANNELS.remoteDesktopTestFrame,
    (_e, displayId?: unknown, rawTarget?: unknown, rawAdminPin?: unknown) => {
      const target = rawTarget ? RemoteDesktopTargetSchema.parse(rawTarget) : undefined;
      z.string().optional().parse(rawAdminPin);
      return orchestrator.captureRemoteDesktopFrame({
        displayId: typeof displayId === "string" && displayId ? displayId : undefined,
        maxWidth: 1280,
        requireEnabled: false,
        target,
      });
    },
  );

  handleTrusted(IPC_CHANNELS.remoteDesktopCloseSession, (_e, sessionId: unknown, rawAdminPin?: unknown) => {
    const id = z.string().min(1).parse(sessionId);
    z.string().optional().parse(rawAdminPin);
    return orchestrator.closeRemoteDesktopSession(id);
  });

  handleTrusted(IPC_CHANNELS.remoteDesktopSendInput, (_e, rawInput: unknown, rawAdminPin?: unknown) => {
    const parsed = RemoteDesktopInputSchema.parse(rawInput);
    z.string().optional().parse(rawAdminPin);
    return orchestrator.dispatchRemoteDesktopInput(parsed);
  });

  handleTrusted(IPC_CHANNELS.notificationsTest, (_e, rawTitle?: unknown, rawBody?: unknown) => {
    const isRemoteActive = Boolean(
      remoteManager && remoteManager.getConnectionState().activeServerId !== "local",
    );
    const personal =
      (isRemoteActive ? remoteManager?.getRemotePersonalSettings() : null) ??
      orchestrator.getPersonalSettings();
    if (personal.serverMuted) {
      return { ok: false, error: "Computer notifications are currently muted." };
    }
    if (!personal.desktopNotifications) {
      return { ok: false, error: "Desktop notifications are disabled in settings." };
    }
    if (!Notification.isSupported()) {
      return { ok: false, error: "Native desktop notifications are unavailable in this runtime." };
    }
    const title =
      typeof rawTitle === "string" && rawTitle.trim() ? rawTitle.trim() : "SapBot Notification Test";
    const body =
      typeof rawBody === "string" && rawBody.trim()
        ? rawBody.trim()
        : "Agents on This Computer are ready to notify you.";
    const note = new Notification({ title, body, silent: personal.taskSound === "off" });
    note.show();
    return { ok: true };
  });

  // Remote VPS Switcher, Authenticated Proxy & 1-Click Backup Pull
  const requireRemoteManager = (): DesktopRemoteManager => {
    if (!remoteManager) {
      throw new Error("Remote manager is not available.");
    }
    return remoteManager;
  };

  handleTrusted(IPC_CHANNELS.remoteProfilesList, () => {
    if (!remoteManager) {
      return { activeServerId: "local", profiles: [] };
    }
    return remoteManager.listProfiles();
  });

  handleTrusted(IPC_CHANNELS.remoteProbeAllHosts, async () => {
    const localSettings = orchestrator.getServerSettings();
    const localName = localSettings.computerName?.trim() || "This Computer (Local)";
    if (!remoteManager) {
      return [
        {
          id: "local",
          name: localName,
          kind: "local" as const,
          url: "local://ipc",
          isActive: true,
          reachable: true,
          latencyMs: 0,
          error: null,
          overview: orchestrator.getCommandCenterOverview(),
        },
      ];
    }
    return remoteManager.probeAllHostsOverview(() => orchestrator.getCommandCenterOverview(), localName);
  });

  handleTrusted(IPC_CHANNELS.remoteConnectionGetState, () => {
    if (!remoteManager) {
      return {
        activeServerId: "local",
        activeProfile: null,
        status: "local",
        activeUrl: null,
        lastError: null,
        descriptor: null,
      };
    }
    return remoteManager.getConnectionState();
  });

  handleTrusted(IPC_CHANNELS.remoteProfileConnectCredentials, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        id: z.string().optional(),
        name: z.string().optional(),
        url: z.string().min(1),
        fallbackUrls: z.array(z.string()).optional(),
        username: z.string().min(1),
        password: z.string().min(1),
        pairingToken: z.string().optional(),
        deviceName: z.string().optional(),
        routeMode: z.enum(["auto", "pinned"]).optional(),
        adminPin: z.string().optional(),
        activate: z.boolean().optional(),
      })
      .parse(rawInput);
    return requireRemoteManager().connectWithCredentials(parsed);
  });

  handleTrusted(IPC_CHANNELS.remoteProfileConnectToken, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        id: z.string().optional(),
        name: z.string().optional(),
        urlOrPairingUrl: z.string().min(1),
        token: z.string().optional(),
        fallbackUrls: z.array(z.string()).optional(),
        routeMode: z.enum(["auto", "pinned"]).optional(),
        adminPin: z.string().optional(),
        activate: z.boolean().optional(),
      })
      .parse(rawInput);
    return requireRemoteManager().connectWithToken(parsed);
  });

  handleTrusted(IPC_CHANNELS.remoteProfileUpdate, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        id: z.string().min(1),
        name: z.string().optional(),
        url: z.string().optional(),
        fallbackUrls: z.array(z.string()).optional(),
        routeMode: z.enum(["auto", "pinned"]).optional(),
        adminPin: z.string().optional(),
      })
      .parse(rawInput);
    return requireRemoteManager().updateProfile(parsed);
  });

  handleTrusted(IPC_CHANNELS.remoteProfileRemove, async (_ev, rawId: unknown) => {
    const profileId = z.string().min(1).parse(rawId);
    const result = await requireRemoteManager().removeProfile(profileId);
    try {
      getBiometricStore().clearPin(profileId);
    } catch {
      // Best-effort biometric cleanup
    }
    return result;
  });

  handleTrusted(IPC_CHANNELS.remoteProfileActivate, (_ev, rawServerId: unknown) => {
    const serverId = z.string().min(1).parse(rawServerId);
    return requireRemoteManager().activateServer(serverId);
  });

  handleTrusted(IPC_CHANNELS.remoteProfileProbe, (_ev, rawId: unknown) => {
    const profileId = z.string().min(1).parse(rawId);
    return requireRemoteManager().probeProfile(profileId);
  });

  handleTrusted(IPC_CHANNELS.remoteProfileSetAdminPin, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        profileId: z.string().min(1),
        pin: z.string().min(4).max(32),
        currentPin: z.string().optional(),
        ownerPassword: z.string().optional(),
      })
      .parse(rawInput);
    return requireRemoteManager().setVpsAdminPin(parsed);
  });

  handleTrusted(IPC_CHANNELS.remoteProfileClearAdminPin, async (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        profileId: z.string().min(1),
        currentPin: z.string().optional(),
      })
      .parse(rawInput);
    const result = await requireRemoteManager().clearVpsAdminPin(parsed);
    try {
      getBiometricStore().clearPin(parsed.profileId);
    } catch {
      // Best-effort biometric cleanup
    }
    return result;
  });

  handleTrusted(IPC_CHANNELS.remoteHttpRequest, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        method: z
          .string()
          .trim()
          .transform((v) => v.toUpperCase())
          .pipe(z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"])),
        path: z
          .string()
          .min(1)
          .transform((rawPath, ctx) => {
            const normalized = normalizeRemoteApiPath(rawPath);
            if (!normalized) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Remote HTTP path must resolve cleanly under /api/ without path traversal.",
              });
              return z.NEVER;
            }
            return normalized;
          }),
        body: z.unknown().optional(),
        adminPin: z.string().optional(),
        timeoutMs: z.number().int().positive().max(120_000).optional(),
      })
      .parse(rawInput);
    return requireRemoteManager().httpRequest(parsed);
  });

  handleTrusted(IPC_CHANNELS.remoteUploadAttachment, () =>
    requireRemoteManager().uploadLocalAttachments(getActiveMainWindow()),
  );

  handleTrusted(IPC_CHANNELS.remoteExportBundleFile, () =>
    requireRemoteManager().exportBundleFile(getActiveMainWindow()),
  );

  handleTrusted(IPC_CHANNELS.remoteImportBundleFile, () =>
    requireRemoteManager().importBundleFile(getActiveMainWindow()),
  );

  handleTrusted(IPC_CHANNELS.remotePullFullBackupToLocal, async (_ev, rawInput?: unknown) => {
    const parsed = z
      .object({
        profileId: z.string().optional(),
        adminPin: z.string().optional(),
        passphrase: z.string().optional(),
        switchToLocalAfter: z.boolean().optional(),
      })
      .optional()
      .parse(rawInput);
    const mgr = requireRemoteManager();
    const transferPassphrase = parsed?.passphrase?.trim() || randomBytes(24).toString("hex");
    const zipBuffer = await mgr.fetchFullBackupZip({
      ...parsed,
      passphrase: transferPassphrase,
    });
    const result = orchestrator.restoreFullPortableBackupZip(zipBuffer, {
      passphrase: transferPassphrase,
    });
    if (parsed?.switchToLocalAfter !== false) {
      await mgr.activateServer("local");
    }
    return result;
  });

  handleTrusted(IPC_CHANNELS.macNodeGetConfig, () => requireRemoteManager().getMacNodeConfig());

  handleTrusted(IPC_CHANNELS.macNodeUpdateConfig, (_ev, rawPatch: unknown) => {
    const patch = MacNodeConfigPatchSchema.parse(rawPatch);
    return requireRemoteManager().updateMacNodeConfig(patch);
  });

  handleTrusted(IPC_CHANNELS.macNodeGetStatus, () => requireRemoteManager().getMacNodeStatus());

  handleTrusted(IPC_CHANNELS.macNodeKillSwitch, (_ev, rawReason?: unknown) => {
    const reason = z.string().optional().parse(rawReason);
    return requireRemoteManager().triggerMacNodeKillSwitch(reason);
  });

  handleTrusted(IPC_CHANNELS.macNodeClearAudit, () => requireRemoteManager().clearMacNodeAudit());

  handleTrusted(IPC_CHANNELS.remoteDesktopStartStream, (_ev, rawParams: unknown) => {
    const parsed = z
      .object({
        sessionId: z.string().min(1).optional(),
        displayId: z.string().min(1).max(64).optional(),
        fps: z.number().int().min(1).max(30).optional(),
        maxWidth: z.number().int().min(320).max(3840).optional(),
        encoding: z.enum(["h264", "binary"]).optional(),
        target: RemoteDesktopTargetSchema.optional(),
        adminPin: z.string().optional(),
      })
      .parse(rawParams ?? {});
    return requireRemoteManager().startRemoteDesktopStream(parsed);
  });

  handleTrusted(IPC_CHANNELS.remoteDesktopUpdateStream, (_ev, rawParams: unknown) => {
    const parsed = z
      .object({
        displayId: z.string().min(1).max(64).optional(),
        fps: z.number().int().min(1).max(30).optional(),
        maxWidth: z.number().int().min(320).max(3840).optional(),
      })
      .parse(rawParams ?? {});
    return requireRemoteManager().updateRemoteDesktopStream(parsed);
  });

  handleTrusted(IPC_CHANNELS.remoteDesktopStopStream, () =>
    remoteManager ? remoteManager.stopRemoteDesktopStream() : Promise.resolve(),
  );

  handleTrusted(IPC_CHANNELS.remoteDesktopSendStreamInput, (_ev, rawInput: unknown) => {
    const parsed = RemoteDesktopInputSchema.parse(rawInput);
    return remoteManager ? remoteManager.sendRemoteDesktopStreamInput(parsed) : false;
  });

  handleTrusted(DESKTOP_AUTH_IPC_CHANNELS.initOwnerAccount, (_ev, rawInput: unknown) => {
    if (orchestrator.db.hasAuthUsers()) {
      throw new Error("Owner account is already configured.");
    }
    const input = InitOwnerAccountInputSchema.parse(rawInput);
    const user = orchestrator.db.createAuthUser({
      username: input.username,
      password: input.password,
    });
    orchestrator.db.appendAuditLog({
      actor: user.username,
      category: "security",
      action: "Owner Account Initialized",
      detail: `Initialized owner login "${user.username}" from desktop settings.`,
    });
    return bridge.getInfo();
  });

  handleTrusted(DESKTOP_AUTH_IPC_CHANNELS.changeOwnerPassword, async (_ev, rawInput: unknown) => {
    if (!orchestrator.db.hasAuthUsers()) {
      throw new Error("Owner account is not configured on this host.");
    }
    const input = z
      .object({
        currentPassword: z.string().min(1),
        newPassword: z.string().min(8).max(200),
      })
      .parse(rawInput);
    const updated = await orchestrator.db.updateOwnerPasswordAsync(input.currentPassword, input.newPassword);
    if (!updated) {
      throw new Error("Current owner password is incorrect.");
    }
    orchestrator.db.appendAuditLog({
      actor: updated.username,
      category: "security",
      action: "Owner Password Changed",
      detail: `Updated owner account password for "${updated.username}" from desktop settings.`,
    });
    return { ok: true, username: updated.username };
  });

  handleTrusted(DESKTOP_AUTH_IPC_CHANNELS.listDevices, () => {
    const devices = orchestrator.db.listAuthDevices().map((device) => ({
      ...device,
      current: false,
    }));
    const requireApproval = orchestrator.db.getSetting("auth.requireDeviceApproval") === "true";
    return { devices, requireApproval };
  });

  handleTrusted(DESKTOP_AUTH_IPC_CHANNELS.setPolicy, (_ev, rawRequireApproval: unknown) => {
    const requireApproval = z.boolean().parse(rawRequireApproval);
    orchestrator.db.setSetting("auth.requireDeviceApproval", requireApproval ? "true" : "false");
    orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Update Device Approval Policy",
      detail: requireApproval
        ? "Enabled new device approval requirement on host Mac."
        : "Disabled new device approval requirement on host Mac.",
    });
    return { requireApproval };
  });

  handleTrusted(DESKTOP_AUTH_IPC_CHANNELS.approveDevice, (_ev, rawDeviceId: unknown) => {
    const deviceId = z.string().trim().min(1).parse(rawDeviceId);
    const device = orchestrator.db.approveAuthDevice(deviceId);
    if (!device) {
      throw new Error("Device session not found.");
    }
    orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Device Session Approved",
      detail: `Approved device "${device.deviceName}" (${device.id}) from host Mac.`,
    });
    return { ...device, current: false };
  });

  handleTrusted(DESKTOP_AUTH_IPC_CHANNELS.revokeDevice, (_ev, rawDeviceId: unknown) => {
    const deviceId = z.string().trim().min(1).parse(rawDeviceId);
    const device = orchestrator.db.revokeAuthDevice(deviceId);
    if (!device) {
      throw new Error("Device session not found.");
    }
    orchestrator.db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "Device Session Revoked",
      detail: `Revoked device "${device.deviceName}" (${device.id}) from host Mac.`,
    });
    return { ...device, current: false };
  });

  // ---- Quick Spotlight, Non-Focus Status Pill, Screen Context OCR & Meeting Notes ----

  handleTrusted(IPC_CHANNELS.spotlightToggle, (_ev, rawTrigger?: unknown, rawMode?: unknown) => {
    const trigger = z.enum(["shortcut", "tray", "pill", "ui"]).optional().default("ui").parse(rawTrigger);
    const mode = z.enum(["chat", "capture", "meeting"]).optional().default("chat").parse(rawMode);
    return getHudManager?.()?.toggleSpotlight(trigger, mode) ?? { open: false };
  });
  handleTrusted(IPC_CHANNELS.spotlightShow, (_ev, rawTrigger?: unknown, rawMode?: unknown) => {
    const trigger = z.enum(["shortcut", "tray", "pill", "ui"]).optional().default("ui").parse(rawTrigger);
    const mode = z.enum(["chat", "capture", "meeting"]).optional().default("chat").parse(rawMode);
    return getHudManager?.()?.showSpotlight(trigger, mode) ?? { open: false };
  });
  handleTrusted(IPC_CHANNELS.spotlightHide, () => {
    return getHudManager?.()?.hideSpotlight() ?? { open: false };
  });

  handleTrusted(IPC_CHANNELS.statusPillToggle, () => {
    return getHudManager?.()?.toggleStatusPill() ?? { visible: false };
  });
  handleTrusted(IPC_CHANNELS.statusPillShow, () => {
    return getHudManager?.()?.showStatusPill(true) ?? { visible: false };
  });
  handleTrusted(IPC_CHANNELS.statusPillHide, () => {
    return getHudManager?.()?.hideStatusPill(true) ?? { visible: false };
  });
  handleTrusted(IPC_CHANNELS.statusPillSetMeetingRecording, (_ev, rawActive: unknown) => {
    const active = z.boolean().parse(rawActive);
    getHudManager?.()?.setMeetingRecordingActive(active);
    return { active };
  });

  const getCaptureOutputPath = (prefix: string) => {
    const dir = path.join(orchestrator.workspaceManager.sharedRoot, ".tmp-captures");
    mkdirSync(dir, { recursive: true });
    return path.join(dir, `${prefix}-${Date.now()}-${randomUUID().slice(0, 6)}.png`);
  };

  handleTrusted(IPC_CHANNELS.screenContextListWindows, async () => {
    const cacheDir = app.getPath("userData");
    const electronMod = await import("electron");
    const [cgWindows, electronSources] = await Promise.all([
      listMacWindowsViaCoreGraphics({ cacheDir }),
      electronMod.desktopCapturer
        ? electronMod.desktopCapturer
            .getSources({
              types: ["window"],
              thumbnailSize: { width: 320, height: 200 },
              fetchWindowIcons: true,
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const merged = new Map<
      string,
      ReturnType<typeof Array.prototype.push> extends never
        ? never
        : {
            id: string;
            windowId: number;
            name: string;
            ownerName: string;
            thumbnailDataUrl?: string;
            appIconDataUrl?: string;
            bounds?: { x: number; y: number; width: number; height: number };
          }
    >();

    for (const src of electronSources) {
      const idParts = src.id.split(":");
      const numericId = idParts[1] ? Number.parseInt(idParts[1], 10) : 0;
      const cgMatch = cgWindows.find(
        (w) =>
          (numericId > 0 && w.windowId === numericId) ||
          w.name.toLowerCase() === src.name.trim().toLowerCase(),
      );
      const thumb = src.thumbnail && !src.thumbnail.isEmpty() ? src.thumbnail.toDataURL() : undefined;
      const icon = src.appIcon && !src.appIcon.isEmpty() ? src.appIcon.toDataURL() : undefined;
      merged.set(src.id, {
        id: src.id,
        windowId: cgMatch?.windowId || (Number.isFinite(numericId) ? numericId : 0),
        name: src.name || cgMatch?.name || "Window",
        ownerName: cgMatch?.ownerName || "",
        ...(thumb ? { thumbnailDataUrl: thumb } : {}),
        ...(icon ? { appIconDataUrl: icon } : {}),
        ...(cgMatch?.bounds ? { bounds: cgMatch.bounds } : {}),
      });
    }

    for (const cg of cgWindows) {
      const alreadyIncluded = Array.from(merged.values()).some((w) => w.windowId === cg.windowId);
      if (!alreadyIncluded) {
        merged.set(cg.id, {
          id: cg.id,
          windowId: cg.windowId,
          name: cg.name,
          ownerName: cg.ownerName,
          ...(cg.bounds ? { bounds: cg.bounds } : {}),
        });
      }
    }

    return Array.from(merged.values()).slice(0, 32);
  });

  handleTrusted(IPC_CHANNELS.screenContextCaptureWindow, async (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        windowId: z.number().int().nonnegative().optional(),
        sourceId: z.string().optional(),
        windowTitle: z.string().optional(),
        appName: z.string().optional(),
      })
      .parse(rawInput ?? {});
    const cacheDir = app.getPath("userData");
    const outputPath = getCaptureOutputPath("window");
    let captured = false;

    const targetWindowId =
      parsed.windowId && parsed.windowId > 0
        ? parsed.windowId
        : parsed.sourceId?.includes(":")
          ? Number.parseInt(parsed.sourceId.split(":")[1] ?? "0", 10) || 0
          : 0;

    if (process.platform === "darwin" && targetWindowId > 0) {
      captured = await captureMacWindowToFile(targetWindowId, outputPath);
    }

    if (!captured) {
      const electronMod = await import("electron");
      const sources = electronMod.desktopCapturer
        ? await electronMod.desktopCapturer
            .getSources({ types: ["window"], thumbnailSize: { width: 1920, height: 1200 } })
            .catch(() => [])
        : [];
      const match =
        sources.find((s) => s.id === parsed.sourceId) ??
        sources.find(
          (s) => parsed.windowTitle && s.name.toLowerCase().includes(parsed.windowTitle.trim().toLowerCase()),
        );
      if (match && !match.thumbnail.isEmpty()) {
        await writeFile(outputPath, match.thumbnail.toPNG());
        captured = true;
      }
    }

    if (!captured) {
      return {
        ok: false,
        sourceKind: "window" as const,
        ocrText: "",
        ocrBlocks: [],
        engine: "electron-capture" as const,
        error: "Unable to capture selected window (check Screen Recording permission if on macOS).",
      };
    }

    authorizeMediaPaths([outputPath]);
    const ocr = await runAppleVisionOcr(outputPath, { cacheDir });
    const imageDataUrl = readImageFileAsDataUrl(outputPath);
    return {
      ok: true,
      sourceKind: "window" as const,
      windowTitle: parsed.windowTitle,
      appName: parsed.appName,
      imagePath: outputPath,
      imageDataUrl,
      ocrText: ocr.text,
      ocrBlocks: ocr.blocks,
      engine: ocr.engine,
    };
  });

  handleTrusted(IPC_CHANNELS.screenContextPickArea, async () => {
    const cacheDir = app.getPath("userData");
    const outputPath = getCaptureOutputPath("region");
    const restoreOverlays = getHudManager?.()?.temporarilyHideForScreenCapture();
    await new Promise((r) => setTimeout(r, 150));
    try {
      const pick = await captureMacInteractiveAreaToFile(outputPath);
      if (pick.cancelled || !pick.captured) {
        return {
          ok: false,
          cancelled: true,
          sourceKind: "region" as const,
          ocrText: "",
          ocrBlocks: [],
          engine: "electron-capture" as const,
        };
      }
      authorizeMediaPaths([outputPath]);
      const ocr = await runAppleVisionOcr(outputPath, { cacheDir });
      const imageDataUrl = readImageFileAsDataUrl(outputPath);
      return {
        ok: true,
        sourceKind: "region" as const,
        imagePath: outputPath,
        imageDataUrl,
        ocrText: ocr.text,
        ocrBlocks: ocr.blocks,
        engine: ocr.engine,
      };
    } finally {
      restoreOverlays?.();
    }
  });

  handleTrusted(IPC_CHANNELS.screenContextInspectElement, async (_ev, rawInput?: unknown) => {
    const parsed = z
      .object({
        x: z.number().finite().optional(),
        y: z.number().finite().optional(),
      })
      .optional()
      .parse(rawInput);
    const cacheDir = app.getPath("userData");
    const elementInfo = await inspectMacElementUnderCursor({
      x: parsed?.x,
      y: parsed?.y,
      cacheDir,
    });
    if (!elementInfo) {
      return {
        ok: false,
        sourceKind: "element" as const,
        ocrText: "",
        ocrBlocks: [],
        engine: "accessibility-tree" as const,
        error: "No accessible UI element found (grant Accessibility permission if on macOS).",
      };
    }
    return {
      ok: true,
      sourceKind: "element" as const,
      appName: elementInfo.appName,
      windowTitle: elementInfo.title,
      ocrText: [elementInfo.title, elementInfo.label, elementInfo.value, elementInfo.description]
        .filter(Boolean)
        .join("\n"),
      ocrBlocks: [],
      elementInfo,
      engine: "accessibility-tree" as const,
    };
  });

  handleTrusted(IPC_CHANNELS.meetingsList, (_ev, rawAgentId?: unknown, rawLimit?: unknown) => {
    const agentId = z.string().trim().min(1).optional().parse(rawAgentId);
    const limit = z.number().int().min(1).max(200).optional().parse(rawLimit);
    return orchestrator.meetingNotes.listNotes(agentId, limit);
  });

  handleTrusted(IPC_CHANNELS.meetingsSummarizeAudio, async (_ev, rawInput: unknown) => {
    const parsed = SummarizeMeetingInputSchema.parse(rawInput);
    getHudManager?.()?.setMeetingRecordingActive(false);
    return await orchestrator.meetingNotes.summarizeRecording(parsed);
  });

  handleTrusted(IPC_CHANNELS.meetingsDelete, (_ev, rawId: unknown) => {
    const id = z.string().trim().min(1).parse(rawId);
    return orchestrator.meetingNotes.deleteNote(id);
  });

  handleTrusted(IPC_CHANNELS.adminPinBiometricStatus, (_ev, rawTargetId?: unknown) => {
    const targetId = z.string().trim().min(1).max(128).optional().parse(rawTargetId);
    return getBiometricStore().getStatus(targetId);
  });

  handleTrusted(IPC_CHANNELS.adminPinBiometricSave, (_ev, rawInput: unknown) => {
    const parsed = z
      .object({
        targetId: z.string().trim().min(1).max(128).optional(),
        pin: z.string().trim().min(4).max(32),
      })
      .parse(rawInput);
    return getBiometricStore().savePin(parsed.targetId, parsed.pin);
  });

  handleTrusted(IPC_CHANNELS.adminPinBiometricClear, (_ev, rawTargetId?: unknown) => {
    const targetId = z.string().trim().min(1).max(128).optional().parse(rawTargetId);
    return getBiometricStore().clearPin(targetId);
  });

  handleTrusted(IPC_CHANNELS.adminPinBiometricUnlock, async (_ev, rawInput?: unknown) => {
    const parsed = z
      .object({
        targetId: z.string().trim().min(1).max(128).optional(),
        method: z.enum(["touchid", "mac-password"]).optional(),
        reason: z.string().trim().max(160).optional(),
        macPassword: z.string().max(256).optional(),
      })
      .optional()
      .parse(rawInput);
    return await getBiometricStore().unlockPin(parsed ?? {});
  });

  return {
    attachBrowserManager,
    dispose: () => {
      attachBrowserManager(null);
      orchestrator.setBrowserActionHandler(null);
      unsubscribeStream();
      unsubscribeVoiceSpeaking();
      unsubscribeRemoteStream?.();
      unsubscribeRemoteState?.();
      unsubscribeMacNodeState?.();
      unsubscribeRemoteDesktopFrame?.();
      unsubscribeRemoteDesktopVideoPacket?.();
      unsubscribeRemoteDesktopState?.();
      unsubscribeRemotePersonalSettings?.();
      for (const channel of Object.values(IPC_CHANNELS)) {
        ipcMain.removeHandler(channel);
      }
      for (const channel of Object.values(DESKTOP_AUTH_IPC_CHANNELS)) {
        ipcMain.removeHandler(channel);
      }
    },
  };
}
