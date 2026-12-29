import {
  type Agent,
  type AgentGovernanceDraft,
  type Artifact,
  type AttachmentRef,
  type Channel,
  DEFAULT_PERSONAL_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  type EstopStatus,
  type HostBridgeInfo,
  type InitOwnerAccountInput,
  type InteractionRequest,
  type McpServer,
  type MemorySearchHit,
  type Message,
  type MessageSearchHit,
  type MessagingBridge,
  type PersonalSettings,
  type ProviderAccount,
  type ProviderAvailability,
  type ProviderCredentialSummary,
  type QueueItem,
  type RoutineItem,
  type ServerSettings,
  type SharedKvItem,
  type ThemePalette,
  type Thread,
  type TurnCheckpoint,
  type UpdateAgentInput,
  type UsageSummary,
  type VaultItem,
  type WebhookRoute,
  type Workflow,
  type WorkflowRun,
} from "@sapbot/contracts";
import {
  Bell,
  CalendarClock,
  ChartArea,
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  ExternalLink,
  FileText,
  FolderOpen,
  GitBranch,
  Layers,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Monitor,
  Moon,
  NotebookText,
  Pin,
  QrCode,
  Radar,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Store,
  Sun,
  Trash2,
  Users,
  Volume2,
  Waypoints,
  X,
  Zap,
} from "lucide-react";
import { motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { originalPrompt } from "../../shared/chat-recovery.js";
import type { AppInfo } from "../../shared/desktop-api.js";
import { formatPlatformShortcut } from "../../shared/ui-glossary.js";
import { AdminPinUnlockModal } from "./components/AdminPinUnlockModal.js";
import { AgentModal } from "./components/AgentModal.js";
import { ArtifactCanvasPanel } from "./components/ArtifactCanvasPanel.js";
import { AttachmentPreviewModal } from "./components/AttachmentPreviewModal.js";
import { AutomationHubModal, type HubTab } from "./components/AutomationHubModal.js";
import { ACCENT_HEX, BotAvatar, ChannelLogo } from "./components/BotAvatar.js";
import { ChannelWorkspaceView } from "./components/ChannelWorkspaceView.js";
import type { ChatComposerHandle, ReplyQuoteTarget } from "./components/ChatComposer.js";
import { ChatWorkspaceView } from "./components/chat/ChatWorkspaceView.js";
import { FirstRunFlow } from "./components/FirstRunFlow.js";
import { GovernanceDraftReviewModal } from "./components/GovernanceDraftReviewModal.js";
import { K3Switch, K3Tooltip } from "./components/K3Primitives.js";
import {
  MotionDialog,
  SAPBOT_FAST_SPRING,
  suppressThemeTransitions,
  useOpenDialogCount,
} from "./components/MotionPrimitives.js";
import { NotificationCenterInboxPanel } from "./components/NotificationCenterInboxPanel.js";
import { PairPhoneModal } from "./components/PairPhoneModal.js";
import { ProvidersModal } from "./components/ProvidersModal.js";
import { RightInspector } from "./components/RightInspector.js";
import { SapBotMark } from "./components/SapBotMark.js";
import { ServerSwitcherModal } from "./components/ServerSwitcherModal.js";
import { SettingsPage } from "./components/SettingsPage.js";
import { TurboWarningModal } from "./components/TurboWarningModal.js";
import { WindowPagesView } from "./components/WindowPagesView.js";
import type { RailPageId } from "./components/WorkspacePageRail.js";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.js";
import { useChannelActivities } from "./hooks/useChannelActivities.js";
import { useRemoteHostConnection } from "./hooks/useRemoteHostConnection.js";
import { useScopedState } from "./hooks/useScopedState.js";
import { type BlockedPermissionNotice, useWorkspaceStream } from "./hooks/useWorkspaceStream.js";
import { I18nProvider } from "./i18n.js";
import {
  type BandpassPcmCaptureHandle,
  blobToBase64,
  createBandpassPcmCapture,
  encodeMonoWav16k,
  speakWithSafeFallback,
} from "./lib/voice-audio.js";
import { playUiInteractionSound } from "./sound-fx.js";
import {
  buildPreviewAttachmentFromFilePreview,
  formatWorkspaceFilePreviewError,
} from "./utils/attachmentStaging.js";
import { getDesktopHeaderLeftInsetPx, scaleBoundsForZoom } from "./utils/platform-labels.js";

const LOGO_COLOR_HEX: Record<PersonalSettings["logoColor"], string> = {
  emerald: "#2CE58B",
  violet: "#A67BFF",
  sky: "#3B9EFF",
  amber: "#FF9829",
  rose: "#FF4D8D",
  cyan: "#29E0D4",
};

export function App() {
  const [activePage, setActivePage] = useState<RailPageId>("agents");
  const [settingsInitialServerSection, setSettingsInitialServerSection] = useState<
    "general" | "transfer" | "agents" | "memory" | "security" | "connectors" | "mcp"
  >("general");
  const [settingsInitialPersonalTab, setSettingsInitialPersonalTab] = useState<"general" | "mobile-connect">(
    "general",
  );
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);

  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [pinnedOnlyFilter, setPinnedOnlyFilter] = useState(false);

  const [threads, setThreads] = useState<Thread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [pendingInteractions, setPendingInteractions] = useState<InteractionRequest[]>([]);
  const [blockedPermissionNotices, setBlockedPermissionNotices] = useState<BlockedPermissionNotice[]>([]);
  const [governanceDrafts, setGovernanceDrafts] = useState<AgentGovernanceDraft[]>([]);
  const [reviewingGovernanceDraft, setReviewingGovernanceDraft] = useState<AgentGovernanceDraft | null>(null);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [credentials, setCredentials] = useState<ProviderCredentialSummary[]>([]);
  const [providerAccounts, setProviderAccounts] = useState<ProviderAccount[]>([]);
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [bridgeInfo, setBridgeInfo] = useState<HostBridgeInfo | null>(null);
  const [estopStatus, setEstopStatus] = useState<EstopStatus | null>(null);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [estopBusy, setEstopBusy] = useState(false);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);

  const [themes, setThemes] = useState<ThemePalette[]>([]);
  const [activeThemeId, setActiveThemeId] = useState<string>("horizon-matte-dark");
  const [personalSettings, setPersonalSettings] = useState<PersonalSettings>(DEFAULT_PERSONAL_SETTINGS);
  const [serverSettings, setServerSettings] = useState<ServerSettings>(DEFAULT_SERVER_SETTINGS);

  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRoute[]>([]);
  const [bridges, setBridges] = useState<MessagingBridge[]>([]);
  const [sharedKv, setSharedKv] = useState<SharedKvItem[]>([]);

  const composerRef = useRef<ChatComposerHandle | null>(null);
  const inspectorBrowserSlotRef = useRef<HTMLDivElement | null>(null);
  const [forceBrowserPageNonce, setForceBrowserPageNonce] = useState(0);
  const [forceMemoryPageNonce, setForceMemoryPageNonce] = useState(0);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const suppressNextAutoScrollRef = useRef(false);
  const [dictating, setDictating] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [dictationSeconds, setDictationSeconds] = useState(0);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [threadArtifacts, setThreadArtifacts] = useState<Artifact[]>([]);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [requestNewChannelNonce, setRequestNewChannelNonce] = useState(0);
  const [headerSearchOpen, setHeaderSearchOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [modelBarOpen, setModelBarOpen] = useState(false);
  const [externalFileRequest] = useState<{ path: string; nonce: number } | null>(null);
  const [externalBrowserRequest, setExternalBrowserRequest] = useState<{ url: string; nonce: number } | null>(
    null,
  );
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: light)").matches
      : false,
  );
  const workspaceBootstrappedRef = useRef(false);
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [providersModalOpen, setProvidersModalOpen] = useState(false);
  const [pairModalOpen, setPairModalOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const notificationsPopoverRef = useRef<HTMLDivElement | null>(null);
  const [turboPopoverOpen, setTurboPopoverOpen] = useState(false);
  const [turboWarningModalOpen, setTurboWarningModalOpen] = useState(false);
  const turboPopoverRef = useRef<HTMLDivElement | null>(null);
  const [dockMoreOpen, setDockMoreOpen] = useState(false);
  const dockMoreRef = useRef<HTMLDivElement | null>(null);
  const [serverSwitcherOpen, setServerSwitcherOpen] = useState(false);
  const reloadForServerSwitchRef = useRef<() => Promise<void>>(async () => {});
  const {
    remoteState,
    setRemoteState,
    remoteProfiles,
    setRemoteProfiles,
    prevServerIdRef,
    activeServerId,
    adminPinPromptState,
    setAdminPinPromptState,
  } = useRemoteHostConnection({
    reloadForServerSwitch: () => reloadForServerSwitchRef.current(),
  });
  const chatScope = JSON.stringify([activeServerId, selectedAgentId, selectedThreadId]);
  const currentScope = useRef(chatScope);
  currentScope.current = chatScope;
  const [replyTarget, setReplyTarget] = useScopedState<ReplyQuoteTarget | null>(chatScope, null);
  const [attachments, setAttachments] = useScopedState<AttachmentRef[]>(chatScope, []);
  type FailedSend = { text: string; files: AttachmentRef[]; reply: ReplyQuoteTarget | null };
  const [failedSends, setFailedSends] = useScopedState<FailedSend[]>(chatScope, []);
  const channelScope = JSON.stringify([activeServerId, selectedChannelId]);
  const [channelRetries, setChannelRetries] = useScopedState<
    import("@sapbot/contracts").SendChannelMessageInput[]
  >(channelScope, []);
  const [hubModalOpen, setHubModalOpen] = useState(false);
  const [hubInitialTab, setHubInitialTab] = useState<HubTab>("mcp");
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [quitWarning, setQuitWarning] = useState<{ busyCount: number } | null>(null);

  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [ftsMessages, setFtsMessages] = useState<
    Array<MessageSearchHit & { agentId: string; agentName: string }>
  >([]);
  const [ftsMemories, setFtsMemories] = useState<
    Array<MemorySearchHit & { agentId: string; agentName: string }>
  >([]);
  const [ftsSearching, setFtsSearching] = useState(false);
  const [sideQuestionOpen, setSideQuestionOpen] = useState(false);

  useEffect(() => {
    const q = globalSearchQuery.trim();
    if (!globalSearchOpen || agents.length === 0 || q.length < 2) {
      setFtsMessages([]);
      setFtsMemories([]);
      setFtsSearching(false);
      return;
    }
    let cancelled = false;
    setFtsSearching(true);
    const orderedAgents = [
      ...agents.filter((a) => a.id === selectedAgentId),
      ...agents.filter((a) => a.id !== selectedAgentId),
    ].slice(0, 12);
    const timer = setTimeout(() => {
      void Promise.all(
        orderedAgents.map(async (ag) => {
          const [msgs, mems] = await Promise.all([
            window.sapbot.searchMessagesFts(ag.id, q, { limit: 6 }).catch(() => []),
            window.sapbot.searchMemoriesFts(ag.id, q, { limit: 4 }).catch(() => []),
          ]);
          return {
            msgs: msgs.map((hit) => ({ ...hit, agentId: ag.id, agentName: ag.name })),
            mems: mems.map((mem) => ({ ...mem, agentId: ag.id, agentName: ag.name })),
          };
        }),
      )
        .then((batches) => {
          if (cancelled) return;
          const allMsgs = batches.flatMap((b) => b.msgs).slice(0, 30);
          const allMems = batches.flatMap((b) => b.mems).slice(0, 20);
          setFtsMessages(allMsgs);
          setFtsMemories(allMems);
        })
        .finally(() => {
          if (!cancelled) setFtsSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [globalSearchOpen, globalSearchQuery, selectedAgentId, agents]);
  const [sideQuestionPrompt, setSideQuestionPrompt] = useState("");
  const [sideQuestionAnswer, setSideQuestionAnswer] = useState<string | null>(null);
  const [sideQuestionLoading, setSideQuestionLoading] = useState(false);
  const [unreadAgentIds, setUnreadAgentIds] = useState<Set<string>>(() => new Set());
  const [unreadChannelIds, setUnreadChannelIds] = useState<Set<string>>(() => new Set());
  const [teachingTaskActive, setTeachingTaskActive] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentRef | null>(null);
  const [previewAttachmentMeta, setPreviewAttachmentMeta] = useState<{
    initialText?: string;
    initialTruncated?: boolean;
    displayPath?: string;
  } | null>(null);
  const [contextMenuState, setContextMenuState] = useState<{
    message: Message;
    x: number;
    y: number;
  } | null>(null);
  const [confirmContextDelete, setConfirmContextDelete] = useState(false);
  const [allPinsOpen, setAllPinsOpen] = useState(false);
  const [allPinsList, setAllPinsList] = useState<Array<Message & { threadTitle: string }>>([]);
  const [editingQueueId, setEditingQueueId] = useState<string | null>(null);
  const [editingQueueDraft, setEditingQueueDraft] = useState("");
  const [confirmClearThread, setConfirmClearThread] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [loadingThreadMessages, setLoadingThreadMessages] = useState(false);
  const [threadCheckpoints, setThreadCheckpoints] = useState<Record<string, TurnCheckpoint>>({});
  const [restoringCheckpointId, setRestoringCheckpointId] = useState<string | null>(null);
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const openDialogCount = useOpenDialogCount();

  useEffect(() => {
    void selectedAgentId;
    void selectedThreadId;
    setConfirmClearThread(false);
  }, [selectedAgentId, selectedThreadId]);

  useEffect(() => {
    setConfirmContextDelete(false);
  }, [contextMenuState]);

  useEffect(() => {
    if (!confirmClearThread) return;
    const timer = setTimeout(() => setConfirmClearThread(false), 4500);
    return () => clearTimeout(timer);
  }, [confirmClearThread]);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setGlobalSearchOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettingsInitialPersonalTab("general");
        setSettingsInitialServerSection("general");
        setActivePage((prev) => (prev === "settings" || prev === "server-settings" ? "agents" : "settings"));
      } else if (e.key === "Escape") {
        setGlobalSearchOpen(false);
        setSideQuestionOpen(false);
        setPreviewAttachment(null);
        setContextMenuState(null);
        setConfirmContextDelete(false);
        setAllPinsOpen(false);
        setHeaderMenuOpen(false);
        setNotificationsOpen(false);
        setTurboPopoverOpen(false);
        setDockMoreOpen(false);
        setConfirmClearThread(false);
      }
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      const reason = event.reason;
      const msg = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : null;
      if (msg?.trim()) {
        setBannerError(msg);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("unhandledrejection", onUnhandledRejection);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, []);

  useEffect(() => {
    if (!notificationsOpen && !turboPopoverOpen && !dockMoreOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (notificationsPopoverRef.current && target && !notificationsPopoverRef.current.contains(target)) {
        setNotificationsOpen(false);
      }
      if (turboPopoverRef.current && target && !turboPopoverRef.current.contains(target)) {
        setTurboPopoverOpen(false);
      }
      if (dockMoreRef.current && target && !dockMoreRef.current.contains(target)) {
        setDockMoreOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [notificationsOpen, turboPopoverOpen, dockMoreOpen]);

  useEffect(() => {
    const unsubscribeHud = window.sapbot.onHudFocusAgent((agentId) => {
      setSelectedChannelId(null);
      setSelectedAgentId(agentId);
      setUnreadAgentIds((prev) => {
        if (!prev.has(agentId)) return prev;
        const next = new Set(prev);
        next.delete(agentId);
        return next;
      });
      setActivePage("agents");
    });
    let quitTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribeQuitWarning = window.sapbot.onAppQuitWarning(({ expiresInMs, busyCount }) => {
      setQuitWarning({ busyCount });
      if (quitTimer) clearTimeout(quitTimer);
      quitTimer = setTimeout(() => {
        setQuitWarning(null);
        quitTimer = null;
      }, expiresInMs);
    });
    return () => {
      unsubscribeHud();
      unsubscribeQuitWarning();
      if (quitTimer) clearTimeout(quitTimer);
    };
  }, []);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollInnerRef = useRef<HTMLDivElement | null>(null);
  const pendingPrependScrollRef = useRef<{
    scrollHeight: number;
    scrollTop: number;
    anchor?: HTMLElement;
    top?: number;
  } | null>(null);
  const isNearBottomRef = useRef(true);
  const dictationCaptureRef = useRef<BandpassPcmCaptureHandle | null>(null);
  const stopDictationFnRef = useRef<(() => void) | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechRecognitionRef = useRef<{ stop: () => void } | null>(null);
  const speechRecognitionTextRef = useRef("");
  const dictationTimerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (dictationTimerIntervalRef.current) {
        clearInterval(dictationTimerIntervalRef.current);
        dictationTimerIntervalRef.current = null;
      }
      stopDictationFnRef.current = null;
      if (dictationCaptureRef.current) {
        void dictationCaptureRef.current.stop().catch(() => {});
        dictationCaptureRef.current = null;
      }
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore speech recognition stop errors
        }
        speechRecognitionRef.current = null;
      }
      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) {
          track.stop();
        }
        mediaStreamRef.current = null;
      }
    };
  }, []);
  const t = useCallback(
    (en: string, id: string) => (personalSettings.language === "id" ? id : en),
    [personalSettings.language],
  );
  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );
  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? null,
    [channels, selectedChannelId],
  );
  const selectedThread = useMemo(
    () => threads.find((t) => t.id === selectedThreadId) ?? null,
    [threads, selectedThreadId],
  );
  const activeTheme = useMemo(
    () => themes.find((t) => t.id === activeThemeId) ?? themes[0] ?? null,
    [themes, activeThemeId],
  );
  const effectiveAppearance: "dark" | "light" =
    personalSettings.appearanceMode === "system"
      ? systemPrefersLight
        ? "light"
        : "dark"
      : personalSettings.appearanceMode;
  const effectiveChatBubbleColor = selectedAgent
    ? effectiveAppearance === "light"
      ? (personalSettings.chatColorLight ??
        selectedAgent.chatColorLight ??
        personalSettings.chatColor ??
        selectedAgent.chatColor ??
        ACCENT_HEX[selectedAgent.accent])
      : (personalSettings.chatColor ?? selectedAgent.chatColor ?? ACCENT_HEX[selectedAgent.accent])
    : (personalSettings.chatColor ?? (effectiveAppearance === "light" ? "#111216" : "#1E1F25"));
  const effectiveTheme = useMemo(() => {
    if (activeTheme && activeTheme.appearance === effectiveAppearance) {
      return activeTheme;
    }
    return themes.find((item) => item.appearance === effectiveAppearance) ?? activeTheme;
  }, [activeTheme, themes, effectiveAppearance]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (event: MediaQueryListEvent) => setSystemPrefersLight(event.matches);
    setSystemPrefersLight(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.theme = effectiveAppearance;
    document.documentElement.classList.toggle("dark", effectiveAppearance === "dark");
    document.documentElement.classList.toggle("light", effectiveAppearance === "light");
    document.documentElement.style.colorScheme = effectiveAppearance;
    const canvasBg = personalSettings.transparentWindow
      ? "transparent"
      : (effectiveTheme?.colors.canvas ?? (effectiveAppearance === "light" ? "#ECEEF2" : "#08090A"));
    document.documentElement.style.backgroundColor = canvasBg;
    document.body.style.backgroundColor = canvasBg;
    document.body.style.color =
      effectiveTheme?.colors.text ?? (effectiveAppearance === "light" ? "#0F1013" : "#F4F4F5");
  }, [effectiveAppearance, effectiveTheme, personalSettings.transparentWindow]);

  useEffect(() => {
    try {
      window.localStorage.setItem("sapbot.language", personalSettings.language);
    } catch {
      // Ignore storage failures
    }
  }, [personalSettings.language]);

  const refreshChannels = useCallback(async () => {
    const chList = await window.sapbot.listChannels();
    setChannels(chList);
  }, []);

  const automationRefreshSeqRef = useRef(0);
  const automationRefreshRef = useRef<{
    serverId: string;
    pending?: Promise<void>;
    refreshedAt?: number;
  } | null>(null);
  const loadAutomationData = useCallback(async (seq: number) => {
    const currentAgents = await window.sapbot.listAgents();
    if (seq !== automationRefreshSeqRef.current) return;
    setAgents(currentAgents);
    const routineLists = await Promise.all(currentAgents.map((a) => window.sapbot.listRoutines(a.id)));
    if (seq !== automationRefreshSeqRef.current) return;
    const [
      mcpList,
      vaultList,
      wfList,
      wfRunList,
      whList,
      bridgeList,
      kvList,
      provList,
      credList,
      acctList,
      usage,
      draftList,
      interactionList,
    ] = await Promise.all([
      window.sapbot.listMcpServers(),
      window.sapbot.listVaultItems(),
      window.sapbot.listWorkflows(),
      window.sapbot.listWorkflowRuns(),
      window.sapbot.listWebhooks(),
      window.sapbot.listBridges(),
      window.sapbot.listSharedKv(),
      window.sapbot.listProviders(),
      window.sapbot.listCredentials(),
      window.sapbot.listProviderAccounts(),
      window.sapbot.getUsageSummary(30),
      window.sapbot.listGovernanceDrafts().catch(() => [] as AgentGovernanceDraft[]),
      window.sapbot.listInteractions().catch(() => [] as InteractionRequest[]),
    ]);
    if (seq !== automationRefreshSeqRef.current) return;
    setRoutines(routineLists.flat());
    setMcpServers(mcpList);
    setVaultItems(vaultList);
    setWorkflows(wfList);
    setWorkflowRuns(wfRunList);
    setWebhooks(whList);
    setBridges(bridgeList);
    setSharedKv(kvList);
    setProviders(provList);
    setCredentials(credList);
    setProviderAccounts(acctList);
    setUsageSummary(usage);
    setGovernanceDrafts(draftList);
    setPendingInteractions(interactionList.filter((item) => item.status === "pending"));
  }, []);

  const refreshAutomationData = useCallback(
    (afterMutation = false) => {
      const serverId = prevServerIdRef.current ?? "local";
      const last = automationRefreshRef.current;
      if (!afterMutation && last?.serverId === serverId) {
        if (last.pending) return last.pending;
        if (last.refreshedAt !== undefined && Date.now() - last.refreshedAt < 15_000) {
          return Promise.resolve();
        }
      }
      const seq = ++automationRefreshSeqRef.current;
      const pending = loadAutomationData(seq).then(
        () => {
          if (seq === automationRefreshSeqRef.current) {
            automationRefreshRef.current = { serverId, refreshedAt: Date.now() };
          }
        },
        (error) => {
          if (seq === automationRefreshSeqRef.current) automationRefreshRef.current = null;
          throw error;
        },
      );
      automationRefreshRef.current = { serverId, pending };
      return pending;
    },
    [loadAutomationData, prevServerIdRef],
  );

  const refreshAfterMutation = useCallback(() => refreshAutomationData(true), [refreshAutomationData]);

  const loadMetadata = useCallback(async () => {
    const [info, bridge, chList, themeList, currThemeId, personal, server] = await Promise.all([
      window.sapbot.getAppInfo(),
      window.sapbot.getBridgeInfo(),
      window.sapbot.listChannels(),
      window.sapbot.listThemes(),
      window.sapbot.getActiveThemeId(),
      window.sapbot.getPersonalSettings(),
      window.sapbot.getServerSettings(),
    ]);
    if (window.sapbot.remote) {
      const [connState, profilesRes] = await Promise.all([
        window.sapbot.remote.getConnectionState().catch(() => null),
        window.sapbot.remote.listProfiles().catch(() => ({ activeServerId: "local", profiles: [] })),
      ]);
      if (connState) {
        prevServerIdRef.current = connState.activeServerId;
        setRemoteState(connState);
      }
      setRemoteProfiles(profilesRes.profiles);
    }
    setAppInfo(info);
    setBridgeInfo(bridge);
    const estop = await window.sapbot.getEstopStatus?.().catch(() => null);
    if (estop) setEstopStatus(estop);
    setChannels(chList);
    setThemes(themeList);
    setActiveThemeId(currThemeId);
    setPersonalSettings(personal);
    setServerSettings(server);
    await refreshAutomationData();
    return { channels: chList, personal, themes: themeList, activeThemeId: currThemeId };
  }, [refreshAutomationData]);

  const refreshProviders = useCallback(async (forceRefresh = false) => {
    const [provList, credList, acctList] = await Promise.all([
      window.sapbot.listProviders(forceRefresh ? { forceRefresh: true } : undefined),
      window.sapbot.listCredentials(),
      window.sapbot.listProviderAccounts(),
    ]);
    setProviders(provList);
    setCredentials(credList);
    setProviderAccounts(acctList);
  }, []);

  const switchSeqRef = useRef(0);
  const reloadForServerSwitch = useCallback(async () => {
    const seq = ++switchSeqRef.current;
    setAgents([]);
    setChannels([]);
    setThreads([]);
    setMessages([]);
    setQueueItems([]);
    setPendingInteractions([]);
    setBlockedPermissionNotices([]);
    setGovernanceDrafts([]);
    setReviewingGovernanceDraft(null);
    setSelectedThreadId(null);
    setSelectedAgentId(null);
    setSelectedChannelId(null);
    setBridgeInfo(null);
    try {
      const [nextAgents] = await Promise.all([window.sapbot.listAgents(), loadMetadata()]);
      if (seq !== switchSeqRef.current) return;
      setAgents(nextAgents);
      setSelectedChannelId(null);
      const firstAgent = nextAgents[0] ?? null;
      setSelectedAgentId(firstAgent?.id ?? null);
      setSelectedThreadId(firstAgent?.activeThreadId ?? null);
      setBannerError(null);
    } catch (err) {
      if (seq !== switchSeqRef.current) return;
      setBannerError(err instanceof Error ? err.message : "Failed to reload active server workspace.");
    }
  }, [loadMetadata]);

  reloadForServerSwitchRef.current = reloadForServerSwitch;

  useEffect(() => {
    if (!window.sapbot) {
      setBannerError("SapBot preload bridge failed to initialize.");
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [initialAgents, meta] = await Promise.all([window.sapbot.listAgents(), loadMetadata()]);
        if (cancelled) return;
        setAgents(initialAgents);

        let restored = false;
        if (meta.personal.restoreLastWorkspace) {
          try {
            const activeSrv =
              (await window.sapbot.remote?.getConnectionState().catch(() => null))?.activeServerId ?? "local";
            const raw =
              window.localStorage.getItem(`sapbot.lastWorkspace.${activeSrv}`) ??
              (activeSrv === "local" ? window.localStorage.getItem("sapbot.lastWorkspace") : null);
            if (raw) {
              const saved = JSON.parse(raw) as {
                agentId?: string | null;
                threadId?: string | null;
                channelId?: string | null;
              };
              if (saved.channelId && meta.channels.some((c) => c.id === saved.channelId)) {
                setSelectedChannelId(saved.channelId);
                setSelectedAgentId(null);
                setSelectedThreadId(null);
                restored = true;
              } else if (saved.agentId) {
                const matched = initialAgents.find((a) => a.id === saved.agentId);
                if (matched) {
                  setSelectedChannelId(null);
                  setSelectedAgentId(matched.id);
                  setSelectedThreadId(saved.threadId ?? matched.activeThreadId ?? null);
                  restored = true;
                }
              }
            }
          } catch {
            // Ignore corrupt workspace cache
          }
        }

        if (!restored && initialAgents[0]) {
          setSelectedAgentId(initialAgents[0].id);
          setSelectedThreadId(initialAgents[0].activeThreadId ?? null);
        }
        workspaceBootstrappedRef.current = true;
      } catch (err) {
        if (!cancelled) {
          setBannerError(err instanceof Error ? err.message : "Failed to load SapBot workspace");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadMetadata]);

  useEffect(() => {
    if (!workspaceBootstrappedRef.current) return;
    const storageKey = `sapbot.lastWorkspace.${activeServerId}`;
    try {
      if (personalSettings.restoreLastWorkspace) {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify({
            agentId: selectedAgentId,
            threadId: selectedThreadId,
            channelId: selectedChannelId,
          }),
        );
      } else {
        window.localStorage.removeItem(storageKey);
      }
    } catch {
      // Ignore storage quota issues
    }
  }, [
    activeServerId,
    personalSettings.restoreLastWorkspace,
    selectedAgentId,
    selectedThreadId,
    selectedChannelId,
  ]);

  const selectedAgentIdRef = useRef(selectedAgentId);
  selectedAgentIdRef.current = selectedAgentId;
  const selectedChannelIdRef = useRef(selectedChannelId);
  selectedChannelIdRef.current = selectedChannelId;
  const selectedThreadIdRef = useRef(selectedThreadId);
  selectedThreadIdRef.current = selectedThreadId;
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const personalSettingsRef = useRef(personalSettings);
  personalSettingsRef.current = personalSettings;
  const liveVoiceUserMessageIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return window.sapbot.onStreamEvent((event) => {
      if (event.type === "settings.changed")
        setServerSettings((prev) => ({ ...prev, globalTurboModeEnabled: event.globalTurboModeEnabled }));
      if (event.type === "estop.updated") {
        setEstopStatus(event.status);
      }
    });
  }, []);

  useEffect(() => {
    if (remoteState?.status !== "connected") return;
    let live = true;
    void window.sapbot
      .getServerSettings()
      .then((s) => {
        if (live) setServerSettings(s);
      })
      .catch(() => {});
    void window.sapbot
      .getEstopStatus()
      .then((s) => {
        if (live) setEstopStatus(s);
      })
      .catch(() => {});
    void refreshAutomationData().catch(() => {});
    return () => {
      live = false;
      if (automationRefreshRef.current?.pending) {
        automationRefreshSeqRef.current += 1;
        automationRefreshRef.current = null;
      }
    };
  }, [remoteState?.status, refreshAutomationData, activeServerId]);

  useEffect(() => setConfirmRelease(false), [activeServerId, estopStatus?.engagedAt]);
  const handleEstop = useCallback(
    async (release: boolean) => {
      if (estopBusy || (release && (!confirmRelease || !estopStatus?.engaged))) return;
      setEstopBusy(true);
      setConfirmRelease(false);
      try {
        const next = release
          ? await window.sapbot.releaseEmergencyStop()
          : await window.sapbot.engageEmergencyStop({
              reason: "Emergency Stop triggered from Desktop header.",
              abortActiveRuns: true,
            });
        setEstopStatus(next);
        if (next.engaged === release)
          setBannerError(t("The host did not confirm the change.", "Host belum mengonfirmasi perubahan."));
      } catch (err) {
        setBannerError(
          err instanceof Error
            ? err.message
            : t("Failed to update Emergency Stop state", "Gagal mengubah status Emergency Stop"),
        );
      } finally {
        setEstopBusy(false);
      }
    },
    [estopStatus?.engaged, confirmRelease, estopBusy, t],
  );

  const channelActivities = useChannelActivities(activeServerId);
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;

  useWorkspaceStream({
    activeServerId,
    selectedAgentId,
    selectedThreadId,
    selectedAgentIdRef,
    selectedChannelIdRef,
    selectedThreadIdRef,
    agentsRef,
    messagesRef,
    personalSettingsRef,
    liveVoiceUserMessageIdsRef,
    isNearBottomRef,
    unmountedRef,
    setAgents,
    setSelectedAgentId,
    setChannels,
    setSelectedChannelId,
    setThreads,
    setSelectedThreadId,
    setMessages,
    setThreadCheckpoints,
    setQueueItems,
    setPendingInteractions,
    setBlockedPermissionNotices,
    setGovernanceDrafts,
    setUnreadAgentIds,
    setUnreadChannelIds,
    setBridges,
    setUsageSummary,
    setMcpServers,
    setWorkflowRuns,
    setRoutines,
    setHasEarlierMessages,
    setLoadingEarlier,
    setLoadingThreadMessages,
    setShowScrollToBottom,
    setBannerError,
  });

  useLayoutEffect(() => {
    const pending = pendingPrependScrollRef.current;
    const scroller = chatScrollRef.current;
    if (pending && scroller) {
      pendingPrependScrollRef.current = null;
      if (pending.anchor && pending.top !== undefined && scroller.contains(pending.anchor)) {
        scroller.scrollTop += pending.anchor.getBoundingClientRect().top - pending.top;
      } else scroller.scrollTop = pending.scrollTop + (scroller.scrollHeight - pending.scrollHeight);
    }
  }, [messages]);

  const handleUpdatePersonal = async (patch: Partial<PersonalSettings>) => {
    try {
      const updated = await window.sapbot.updatePersonalSettings(patch);
      if (patch.appearanceMode) {
        const targetAppearance: "dark" | "light" =
          patch.appearanceMode === "system" ? (systemPrefersLight ? "light" : "dark") : patch.appearanceMode;
        const currentTheme = themes.find((item) => item.id === activeThemeId);
        if (currentTheme) {
          try {
            window.localStorage.setItem(`sapbot.lastTheme.${currentTheme.appearance}`, currentTheme.id);
          } catch {
            // ignore storage errors
          }
        }
        let nextThemeId: string | null = null;
        if (!currentTheme || currentTheme.appearance !== targetAppearance) {
          let preferredId: string | null = null;
          try {
            preferredId = window.localStorage.getItem(`sapbot.lastTheme.${targetAppearance}`);
          } catch {
            preferredId = null;
          }
          const fallbackTheme =
            (preferredId
              ? themes.find((item) => item.id === preferredId && item.appearance === targetAppearance)
              : null) ?? themes.find((item) => item.appearance === targetAppearance);
          if (fallbackTheme) {
            nextThemeId = await window.sapbot.setActiveThemeId(fallbackTheme.id);
          }
        }
        suppressThemeTransitions(() => {
          setPersonalSettings(updated);
          if (nextThemeId) setActiveThemeId(nextThemeId);
        });
        return;
      }
      setPersonalSettings(updated);
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to update personal settings", "Gagal memperbarui pengaturan pribadi"),
      );
      throw err;
    }
  };

  const handleInitOwnerAccount = async (input: InitOwnerAccountInput, adminPin?: string) => {
    if (!window.sapbot.initOwnerAccount) {
      throw new Error(
        t(
          "Owner initialization is not supported in this client build.",
          "Pembuatan akun Owner belum didukung pada versi aplikasi ini.",
        ),
      );
    }
    const updated = await window.sapbot.initOwnerAccount(input, adminPin);
    setBridgeInfo(updated);
  };

  const handleSelectTheme = async (themeId: string) => {
    try {
      const id = await window.sapbot.setActiveThemeId(themeId);
      const chosen = themes.find((item) => item.id === id);
      let updatedPersonal: PersonalSettings | null = null;
      if (chosen) {
        try {
          window.localStorage.setItem(`sapbot.lastTheme.${chosen.appearance}`, chosen.id);
        } catch {
          // ignore storage errors
        }
        if (chosen.appearance !== effectiveAppearance) {
          updatedPersonal = await window.sapbot.updatePersonalSettings({
            appearanceMode: chosen.appearance,
          });
        }
      }
      suppressThemeTransitions(() => {
        setActiveThemeId(id);
        if (updatedPersonal) setPersonalSettings(updatedPersonal);
      });
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to apply theme", "Gagal menerapkan tema"),
      );
      throw err;
    }
  };

  const handleUpdateServer = async (patch: Partial<ServerSettings>) => {
    try {
      const updated = await window.sapbot.updateServerSettings(patch);
      setServerSettings(updated);
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to update server settings", "Gagal memperbarui pengaturan server"),
      );
      throw err;
    }
  };

  const handleUpdateAgent = async (input: UpdateAgentInput) => {
    try {
      const updated = await window.sapbot.updateAgent(input);
      setAgents((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to update agent", "Gagal memperbarui agen"),
      );
      throw err;
    }
  };

  const handleDuplicateAgent = async (agentId: string) => {
    try {
      const copy = await window.sapbot.duplicateAgent(agentId);
      setAgents((prev) => [...prev, copy]);
      setSelectedAgentId(copy.id);
      setSelectedThreadId(copy.activeThreadId ?? null);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to duplicate agent", "Gagal menggandakan agen"),
      );
      throw err;
    }
  };

  const handleClearAgentError = useCallback(async (agentId: string) => {
    try {
      const updated = await window.sapbot.clearAgentError(agentId);
      if (updated) {
        setAgents((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      }
    } catch {
      // Ignore transient clear error failures
    }
  }, []);

  const onDismissSelectedAgentError = useCallback(() => {
    const id = selectedAgentIdRef.current;
    if (id) void handleClearAgentError(id);
  }, [handleClearAgentError]);

  const handleDeleteAgent = async (agentId: string) => {
    try {
      await window.sapbot.deleteAgent(agentId);
      try {
        const prefix = `sapbot.draft.${agentId}.`;
        for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
          const key = window.localStorage.key(i);
          if (key?.startsWith(prefix)) {
            window.localStorage.removeItem(key);
          }
        }
      } catch {
        // Ignore storage cleanup errors
      }
      const remaining = agentsRef.current.filter((a) => a.id !== agentId);
      setAgents(remaining);
      if (selectedAgentIdRef.current === agentId) {
        const fallback = remaining[0] ?? null;
        setSelectedAgentId(fallback?.id ?? null);
        setSelectedThreadId(fallback?.activeThreadId ?? null);
        if (!fallback) {
          setThreads([]);
          setMessages([]);
          setQueueItems([]);
        }
      }
      await refreshChannels();
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to delete agent", "Gagal menghapus agen"),
      );
      throw err;
    }
  };

  const handleCreateChannel = async (name: string) => {
    if (!name.trim()) return;
    try {
      const ch = await window.sapbot.createChannel({
        name: name.trim().toLowerCase().replace(/\s+/g, "-"),
        topic: t("Shared multi-agent workspace channel", "Channel workspace multi-agen bersama"),
        ownerAgentId: selectedAgentId ?? agents[0]?.id ?? null,
        memberAgentIds: agents.map((a) => a.id),
      });
      await refreshChannels();
      setSelectedChannelId(ch.id);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to create channel", "Gagal membuat kanal"),
      );
      throw err;
    }
  };

  const handleOpenTeamChannels = useCallback(() => {
    setActivePage("agents");
    if (selectedChannelId && channels.some((c) => c.id === selectedChannelId)) {
      return;
    }
    if (channels[0]?.id) {
      setSelectedChannelId(channels[0].id);
      return;
    }
    setSidebarCollapsed(false);
    setRequestNewChannelNonce((n) => n + 1);
  }, [channels, selectedChannelId]);

  const handleDeleteChannel = async (channelId: string) => {
    try {
      await window.sapbot.deleteChannel(channelId);
      setSelectedChannelId((curr) => (curr === channelId ? null : curr));
      await refreshChannels();
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to delete channel", "Gagal menghapus kanal"),
      );
      throw err;
    }
  };

  const handleSend = useCallback(
    async (rawDraft: string, options?: { fromLiveVoice?: boolean; retry?: FailedSend }): Promise<boolean> => {
      if (!selectedAgent) return false;
      const prompt = rawDraft.trim();
      const retry = options?.retry;
      const currentAttachments = retry?.files ?? attachments;
      if (!prompt && currentAttachments.length === 0) return false;

      const isLiveVoiceSend = Boolean(options?.fromLiveVoice && personalSettingsRef.current.liveVoiceMode);
      const currentReplyTarget = retry ? retry.reply : replyTarget;
      const fullPrompt = currentReplyTarget
        ? `> [${currentReplyTarget.role}]: ${currentReplyTarget.content}\n\n${prompt}`
        : prompt;

      setBannerError(null);
      setIsSendingMessage(true);
      playUiInteractionSound(personalSettings.soundFeedback, personalSettings.soundTheme);
      if (!retry) {
        setReplyTarget(null);
        setAttachments([]);
      }

      try {
        const res = await window.sapbot.sendMessage({
          agentId: selectedAgent.id,
          threadId: selectedThreadId ?? undefined,
          prompt: fullPrompt || t("Inspect attached files.", "Periksa file terlampir."),
          attachmentPaths: currentAttachments.map((att) => att.path),
          voiceTurn: isLiveVoiceSend,
        });
        if (isLiveVoiceSend && res.userMessage?.id) {
          if (liveVoiceUserMessageIdsRef.current.size > 50) {
            liveVoiceUserMessageIdsRef.current.clear();
          }
          liveVoiceUserMessageIdsRef.current.add(res.userMessage.id);
        }
        if (retry) setFailedSends((prev) => prev.filter((item) => item !== retry));
        if (currentScope.current === chatScope && selectedThreadId !== res.thread.id) {
          setSelectedThreadId(res.thread.id);
        }
        return true;
      } catch (err) {
        if (!retry)
          setFailedSends((prev) => [
            ...prev,
            { text: rawDraft, files: currentAttachments, reply: currentReplyTarget },
          ]);
        if (currentScope.current === chatScope)
          setBannerError(
            err instanceof Error ? err.message : t("Failed to dispatch turn", "Gagal mengirim giliran"),
          );
        return false;
      } finally {
        setIsSendingMessage(false);
      }
    },
    [
      selectedAgent,
      attachments,
      chatScope,
      setAttachments,
      setReplyTarget,
      setFailedSends,
      replyTarget,
      personalSettings.soundFeedback,
      personalSettings.soundTheme,
      selectedThreadId,
      t,
    ],
  );

  const handleLoadEarlierMessages = useCallback(async () => {
    const targetThreadId = selectedThreadIdRef.current;
    const oldest = messages[0];
    if (!targetThreadId || !oldest || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const windowMsgs = await window.sapbot.readMessageWindow(targetThreadId, {
        aroundMessageId: oldest.id,
        before: 50,
        after: 0,
      });
      if (
        selectedThreadIdRef.current !== targetThreadId ||
        currentScope.current !== chatScope ||
        !messagesRef.current.some((msg) => msg.id === oldest.id)
      )
        return;
      const oldestIdx = windowMsgs.findIndex((m) => m.id === oldest.id);
      const strictlyEarlier = oldestIdx >= 0 ? windowMsgs.slice(0, oldestIdx) : windowMsgs;
      setHasEarlierMessages(strictlyEarlier.length >= 50);
      if (strictlyEarlier.length > 0) {
        suppressNextAutoScrollRef.current = true;
        const scroller = chatScrollRef.current;
        if (scroller) {
          const viewportTop = scroller.getBoundingClientRect().top;
          const anchor = Array.from(scroller.querySelectorAll<HTMLElement>("[data-message-id]")).find(
            (node) => node.getBoundingClientRect().bottom > viewportTop,
          );
          pendingPrependScrollRef.current = {
            scrollHeight: scroller.scrollHeight,
            scrollTop: scroller.scrollTop,
            anchor,
            top: anchor?.getBoundingClientRect().top,
          };
        }
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const uniqueEarlier = strictlyEarlier.filter((m) => !existingIds.has(m.id));
          return uniqueEarlier.length > 0 ? [...uniqueEarlier, ...prev] : prev;
        });
      }
    } catch (err) {
      pendingPrependScrollRef.current = null;
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to load earlier messages", "Gagal memuat pesan sebelumnya"),
      );
    } finally {
      setLoadingEarlier(false);
    }
  }, [messages, loadingEarlier, t, chatScope]);

  const handlePickFiles = async () => {
    try {
      const picked = await window.sapbot.pickAttachments();
      if (picked.length > 0) {
        setAttachments((prev) => [...prev, ...picked]);
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to pick attachments", "Gagal memilih lampiran"),
      );
    }
  };

  const handleCaptureAreaToComposer = async () => {
    try {
      const res = await window.sapbot.screenContextPickArea();
      if (res.cancelled) return;
      if (!res.ok) {
        setBannerError(res.error || t("Screen OCR capture failed", "Gagal menangkap layar OCR"));
        return;
      }
      if (activePage !== "agents") {
        setActivePage("agents");
      }
      const captureName = `${res.appName || "screen-capture"}.png`;
      if (activeServerId !== "local" && res.imageDataUrl) {
        const base64Body = res.imageDataUrl.replace(/^data:[^;]+;base64,/, "");
        const staged = await window.sapbot.stageTempAttachment(captureName, base64Body, false);
        setAttachments((prev) => [...prev, staged]);
      } else if (res.imagePath) {
        setAttachments((prev) => [
          ...prev,
          {
            id: `screen-${Date.now()}`,
            name: captureName,
            path: res.imagePath as string,
            mimeType: "image/png",
            sizeBytes: 0,
          },
        ]);
      }
      if (res.ocrText.trim()) {
        const ocrChunk = `[Screen OCR]\n${res.ocrText.trim()}`;
        if (composerRef.current) {
          composerRef.current.appendText(ocrChunk);
        } else {
          setTimeout(() => {
            composerRef.current?.appendText(ocrChunk);
          }, 50);
        }
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Screen capture failed", "Gagal menangkap layar"),
      );
    }
  };

  const handleNewThread = async () => {
    if (!selectedAgent) return;
    try {
      const thread = await window.sapbot.createThread(
        selectedAgent.id,
        t(`Session ${threads.length + 1}`, `Sesi ${threads.length + 1}`),
      );
      setSelectedThreadId(thread.id);
      setMessages([]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : t("Failed to create thread", "Gagal membuat utas"));
    }
  };

  const handleCreateNewThreadForAgent = async (agentId: string) => {
    try {
      setSelectedChannelId(null);
      setSelectedAgentId(agentId);
      setUnreadAgentIds((prev) => {
        if (!prev.has(agentId)) return prev;
        const next = new Set(prev);
        next.delete(agentId);
        return next;
      });
      setActivePage("agents");
      const agentThreads = await window.sapbot.listThreads(agentId);
      const created = await window.sapbot.createThread(
        agentId,
        t(`Session ${agentThreads.length + 1}`, `Sesi ${agentThreads.length + 1}`),
      );
      setThreads([created, ...agentThreads]);
      setSelectedThreadId(created.id);
      setMessages([]);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to create new chat", "Gagal membuat obrolan baru"),
      );
    }
  };

  const handleOpenAllPins = async () => {
    if (!selectedAgent) return;
    try {
      const pins = await window.sapbot.listAllPinsForAgent(selectedAgent.id);
      setAllPinsList(pins);
      setAllPinsOpen(true);
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to load pinned messages", "Gagal memuat pesan disematkan"),
      );
    }
  };

  const handleTeachTask = async () => {
    if (!selectedAgent) return;
    try {
      const state = await window.sapbot.browserGetState();
      if (teachingTaskActive) {
        if (!state.activeTabId) {
          setTeachingTaskActive(false);
          return;
        }
        const rec = await window.sapbot.browserRecorderStop(state.activeTabId);
        setTeachingTaskActive(false);
        const now = new Date();
        const slug = `taught-task-${now.getTime().toString(36)}`;
        const startUrl = state.tabs.find((tb) => tb.tabId === state.activeTabId)?.url || undefined;
        const saved = await window.sapbot.saveRecordedBrowserSkill({
          slug,
          name: `Taught Task (${now.toLocaleTimeString()})`,
          description: `Recorded ${rec.actions.length} deterministic browser steps`,
          agentId: selectedAgent.id,
          startUrl,
          actions: rec.actions,
        });
        void refreshAutomationData();
        composerRef.current?.appendText(
          `${t(
            `[Saved deterministic Record-to-Skill "${saved.detail.name}" (${rec.actions.length} steps · 0-token replay ready)]`,
            `[Menyimpan Record-to-Skill deterministik "${saved.detail.name}" (${rec.actions.length} langkah · siap putar ulang 0-token)]`,
          )} `,
          "\n",
        );
        return;
      }

      setInspectorOpen(true);
      setInspectorCollapsed(false);
      setForceBrowserPageNonce((n) => n + 1);
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      });
      if (unmountedRef.current) return;
      const rect = inspectorBrowserSlotRef.current?.getBoundingClientRect();
      const bounds =
        rect && rect.width > 40 && rect.height > 40
          ? scaleBoundsForZoom(rect, personalSettings.interfaceSize)
          : {
              x: Math.max(24, window.innerWidth - 436),
              y: 120,
              width: 400,
              height: Math.max(280, window.innerHeight - 240),
            };
      let activeTabId = state.activeTabId;
      if (!state.open || !activeTabId) {
        const opened = await window.sapbot.browserOpen(
          state.url && state.url !== "about:blank" ? state.url : "https://example.com",
          bounds,
        );
        activeTabId = opened.activeTabId;
      }
      if (activeTabId) {
        await window.sapbot.browserRecorderStart(activeTabId);
        setTeachingTaskActive(true);
      }
    } catch (error) {
      setBannerError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleDismissTeachTask = async () => {
    setTeachingTaskActive(false);
    try {
      const state = await window.sapbot.browserGetState();
      if (state.activeTabId) {
        await window.sapbot.browserRecorderStop(state.activeTabId);
      }
    } catch {
      // Ignore if recorder is already stopped
    }
  };

  const handleSaveQueueEdit = async (itemId: string) => {
    const trimmed = editingQueueDraft.trim();
    if (!trimmed) return;
    try {
      const updated = await window.sapbot.updateQueueItem(itemId, trimmed);
      if (updated) {
        setQueueItems((prev) => prev.map((q) => (q.id === itemId ? updated : q)));
      }
      setEditingQueueId(null);
      setEditingQueueDraft("");
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to update queued item", "Gagal memperbarui item antrean"),
      );
    }
  };

  const handleReorderQueue = async (itemId: string, direction: "up" | "down") => {
    if (!selectedAgent) return;
    try {
      const ok = await window.sapbot.reorderQueueItem(itemId, direction);
      if (ok) {
        setQueueItems(await window.sapbot.listQueue(selectedAgent.id));
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to reorder queue", "Gagal mengurutkan antrean"),
      );
    }
  };

  const handleSteerQueueNow = async (itemId: string) => {
    if (!selectedAgent) return;
    try {
      const ok = await window.sapbot.steerQueueItemNow(itemId);
      if (ok) {
        setQueueItems(await window.sapbot.listQueue(selectedAgent.id));
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to steer queued item", "Gagal mengarahkan antrean"),
      );
    }
  };

  const handleClearThread = async () => {
    if (!selectedThreadId) return;
    try {
      await window.sapbot.clearThreadMessages(selectedThreadId);
      setMessages([]);
      setHasEarlierMessages(false);
      setConfirmClearThread(false);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to clear thread", "Gagal membersihkan utas"),
      );
    }
  };

  const handleCompactThread = async (threadId?: string) => {
    const targetId = threadId ?? selectedThreadId;
    if (!targetId) return;
    try {
      const updated = await window.sapbot.compactThread(targetId);
      if (updated) {
        setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to compact thread", "Gagal memadatkan utas"),
      );
    }
  };

  const handleBranchThread = useCallback(async (fromMessageId?: string, threadId?: string) => {
    const targetId = threadId ?? selectedThreadIdRef.current;
    if (!targetId) return;
    try {
      const branched = await window.sapbot.branchThread(targetId, fromMessageId);
      if (branched) {
        setThreads((prev) => [branched, ...prev]);
        setSelectedThreadId(branched.id);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleTogglePin = useCallback(async (messageId: string) => {
    try {
      const updated = await window.sapbot.toggleMessagePin(messageId);
      if (updated) {
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleReactMessage = useCallback(async (messageId: string, emoji: string) => {
    try {
      const updated = await window.sapbot.reactMessage(messageId, emoji);
      if (updated) {
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleDeleteMessage = useCallback(async (messageId: string) => {
    try {
      const ok = await window.sapbot.deleteMessage(messageId);
      if (ok) {
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleRestoreCheckpoint = useCallback(
    async (checkpoint: TurnCheckpoint, tree: string) => {
      setRestoringCheckpointId(checkpoint.id);
      try {
        const result = await window.sapbot.restoreCheckpoint(
          checkpoint.restoredSafetyCheckpointId ?? checkpoint.id,
          undefined,
          tree,
        );
        if (currentScope.current !== chatScope) return;
        setThreadCheckpoints((prev) => ({
          ...prev,
          [result.checkpoint.messageId]: { ...result.checkpoint, filesChanged: result.restoredFiles },
        }));
      } catch (err) {
        if (currentScope.current !== chatScope) return;
        setBannerError(
          err instanceof Error
            ? err.message
            : t("Failed to restore checkpoint", "Gagal memulihkan checkpoint"),
        );
      } finally {
        setRestoringCheckpointId(null);
      }
    },
    [t, chatScope],
  );

  const onMessageTogglePin = useCallback((id: string) => void handleTogglePin(id), [handleTogglePin]);
  const onMessageReact = useCallback(
    (id: string, emoji: string) => void handleReactMessage(id, emoji),
    [handleReactMessage],
  );
  const onMessageBranch = useCallback((id: string) => void handleBranchThread(id), [handleBranchThread]);
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;

  const refreshThreadArtifacts = useCallback(async () => {
    if (selectedChannelId) {
      const items = await window.sapbot
        .listArtifacts({ channelId: selectedChannelId })
        .catch(() => [] as Artifact[]);
      setThreadArtifacts(items);
      return;
    }
    if (!selectedAgentId) {
      setThreadArtifacts([]);
      return;
    }
    const items = await window.sapbot
      .listArtifacts(selectedThreadId ? { threadId: selectedThreadId } : { agentId: selectedAgentId })
      .catch(() => [] as Artifact[]);
    setThreadArtifacts(items);
  }, [selectedAgentId, selectedThreadId, selectedChannelId]);

  useEffect(() => {
    void refreshThreadArtifacts();
  }, [refreshThreadArtifacts]);

  useEffect(() => {
    let cancelled = false;
    void window.sapbot
      .listNotifications({ limit: 1 })
      .then((res) => {
        if (!cancelled) setUnreadNotificationCount(res.unreadCount);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeServerId]);

  useEffect(() => {
    const unsub = window.sapbot.onStreamEvent((event) => {
      if (event.type === "notification.created") {
        setUnreadNotificationCount((prev) => prev + 1);
      } else if (event.type === "artifact.updated") {
        const matchesActive = selectedChannelId
          ? event.artifact.channelId === selectedChannelId
          : (selectedThreadId && event.artifact.threadId === selectedThreadId) ||
            (!selectedThreadId && selectedAgentId && event.artifact.agentId === selectedAgentId);
        if (!matchesActive) return;
        setThreadArtifacts((prev) => {
          const exists = prev.some((a) => a.id === event.artifact.id);
          return exists
            ? prev.map((a) => (a.id === event.artifact.id ? event.artifact : a))
            : [event.artifact, ...prev];
        });
        setSelectedArtifactId((prev) => prev ?? event.artifact.id);
        if (event.artifact.version === 1 && event.artifact.createdBy !== "Owner") {
          setSelectedArtifactId(event.artifact.id);
          setCanvasOpen(true);
        }
      } else if (event.type === "artifact.deleted") {
        setThreadArtifacts((prev) => prev.filter((a) => a.id !== event.artifactId));
        setSelectedArtifactId((prev) => (prev === event.artifactId ? null : prev));
      }
    });
    return () => unsub();
  }, [selectedAgentId, selectedThreadId, selectedChannelId]);

  const retryInFlight = useRef(new Set<string>());
  const onMessageRetry = useCallback(
    async (msg: Message) => {
      if (msg.threadId !== selectedThreadIdRef.current || msg.agentId !== selectedAgentIdRef.current) return;
      const original = originalPrompt(messagesRef.current, msg);
      if (!original) {
        setBannerError(
          t("Load the original prompt before retrying.", "Muat pesan asli sebelum mencoba lagi."),
        );
        return;
      }
      if (retryInFlight.current.has(original.id)) return;
      retryInFlight.current.add(original.id);
      try {
        await handleSendRef.current(original.content, {
          retry: { text: original.content, files: original.attachments, reply: null },
        });
      } finally {
        // Keep fast acknowledgements from turning a double click into a second submission.
        setTimeout(() => retryInFlight.current.delete(original.id), 700);
      }
    },
    [t],
  );

  const onMessageEdit = useCallback((msg: Message) => {
    if (msg.role !== "user" || !msg.content) return;
    composerRef.current?.setText(msg.content);
  }, []);

  const onMessageSpeak = useCallback((text: string) => {
    void (async () => {
      const currentPersonal = personalSettingsRef.current;
      const lang: "id" | "en" =
        currentPersonal.spokenLanguage === "id" ||
        (currentPersonal.spokenLanguage === "auto" && currentPersonal.language === "id")
          ? "id"
          : "en";
      const res = await speakWithSafeFallback(window.sapbot, text, {
        language: lang,
        speechSpeed: currentPersonal.speechSpeed,
      }).catch((err) => ({
        ok: false,
        engine: "error" as const,
        error: err instanceof Error ? err.message : "TTS failed",
      }));
      if (!res.ok && res.error && res.error !== "Speech cancelled.") {
        setBannerError(res.error);
      }
    })();
  }, []);
  const onMessageCopy = useCallback((text: string) => {
    void navigator.clipboard.writeText(text).catch((err) => {
      setBannerError(err instanceof Error ? err.message : String(err));
    });
  }, []);
  const onMessageQuoteReply = useCallback(
    (target: ReplyQuoteTarget) => setReplyTarget(target),
    [setReplyTarget],
  );
  const onMessageOpenWorkspaceFile = useCallback((relativePath: string, fallbackPaths?: string[]) => {
    const activeAgentId = selectedAgentIdRef.current;
    if (!activeAgentId) return;
    void (async () => {
      const tries = [relativePath, ...(fallbackPaths ?? [])];
      let firstErr: unknown = null;
      let lastErr: unknown = null;
      for (const candidate of tries) {
        try {
          const res = await window.sapbot.readFilePreview(activeAgentId, candidate);
          setBannerError(null);
          setPreviewAttachment(buildPreviewAttachmentFromFilePreview(candidate, res));
          setPreviewAttachmentMeta({
            initialText: res.isBinary ? undefined : res.content,
            initialTruncated: res.truncated,
            displayPath: res.resolvedPath ?? candidate,
          });
          return;
        } catch (err) {
          if (firstErr === null) firstErr = err;
          lastErr = err;
        }
      }
      setBannerError(
        formatWorkspaceFilePreviewError(relativePath, firstErr ?? lastErr, (en, id) =>
          personalSettingsRef.current.language === "id" ? id : en,
        ),
      );
    })();
  }, []);
  const onMessageOpenExternalLink = useCallback((url: string) => {
    if (personalSettingsRef.current.externalLinkTarget === "sapbot-browser") {
      setInspectorOpen(true);
      setInspectorCollapsed(false);
      setExternalBrowserRequest((prev) => ({
        url,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    } else {
      void window.sapbot.openExternalUrl(url).catch((err) => {
        setBannerError(err instanceof Error ? err.message : String(err));
      });
    }
  }, []);
  const onMessageGenerativeUiAction = useCallback((summary: string, payload: Record<string, unknown>) => {
    const targetAgentId = selectedAgentIdRef.current;
    if (!targetAgentId) return;
    const body = `${summary}\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``;
    void window.sapbot
      .sendMessage({
        agentId: targetAgentId,
        threadId: selectedThreadIdRef.current ?? undefined,
        prompt: body,
        attachmentPaths: [],
      })
      .catch((err) => {
        setBannerError(err instanceof Error ? err.message : String(err));
      });
  }, []);
  const onMessageOpenMediaLightbox = useCallback((att: AttachmentRef) => {
    setPreviewAttachmentMeta(null);
    setPreviewAttachment(att);
  }, []);
  const onMessageOpenContextMenu = useCallback(
    (targetMsg: Message, x: number, y: number) => setContextMenuState({ message: targetMsg, x, y }),
    [],
  );
  const onMessageDelete = useCallback((id: string) => void handleDeleteMessage(id), [handleDeleteMessage]);

  const panelHandlersRef = useRef({
    handleCreateNewThreadForAgent: null as unknown as (agentId: string) => Promise<void>,
    handleUpdateAgent: null as unknown as (input: UpdateAgentInput) => Promise<void>,
    handleDuplicateAgent: null as unknown as (agentId: string) => Promise<void>,
    handleDeleteAgent: null as unknown as (agentId: string) => Promise<void>,
    handleCreateChannel: null as unknown as (name: string) => Promise<void>,
    handleDeleteChannel: null as unknown as (channelId: string) => Promise<void>,
    handleUpdatePersonal: null as unknown as (patch: Partial<PersonalSettings>) => Promise<void>,
    handleNewThread: null as unknown as () => Promise<void>,
    handleClearThread: null as unknown as () => Promise<void>,
    refreshProviders: null as unknown as (forceRefresh?: boolean) => Promise<void>,
    liveVoiceMode: false,
  });
  panelHandlersRef.current = {
    handleCreateNewThreadForAgent,
    handleUpdateAgent,
    handleDuplicateAgent,
    handleDeleteAgent,
    handleCreateChannel,
    handleDeleteChannel,
    handleUpdatePersonal,
    handleNewThread,
    handleClearThread,
    refreshProviders,
    liveVoiceMode: Boolean(personalSettings.liveVoiceMode),
  };

  const onSidebarSelectPage = useCallback((page: RailPageId) => setActivePage(page), []);
  const onSidebarToggleCollapse = useCallback(() => setSidebarCollapsed((v) => !v), []);
  const onSidebarSelectAgent = useCallback((agent: Agent) => {
    setSelectedChannelId(null);
    setSelectedAgentId(agent.id);
    setSelectedThreadId(agent.activeThreadId ?? null);
    setUnreadAgentIds((prev) => {
      if (!prev.has(agent.id)) return prev;
      const next = new Set(prev);
      next.delete(agent.id);
      return next;
    });
    setBannerError(null);
    setActivePage("agents");
  }, []);
  const onSidebarCreateNewThread = useCallback(
    (agentId: string) => void panelHandlersRef.current.handleCreateNewThreadForAgent(agentId),
    [],
  );
  const onSidebarSelectChannel = useCallback((channelId: string) => {
    setSelectedChannelId(channelId);
    setUnreadChannelIds((prev) => {
      if (!prev.has(channelId)) return prev;
      const next = new Set(prev);
      next.delete(channelId);
      return next;
    });
    setActivePage("agents");
  }, []);
  const onSidebarOpenNewAgentModal = useCallback(() => {
    setEditingAgent(null);
    setAgentModalOpen(true);
  }, []);
  const onSidebarOpenGlobalSearch = useCallback(() => setGlobalSearchOpen(true), []);
  const onStableUpdateAgent = useCallback(
    (patch: UpdateAgentInput) => panelHandlersRef.current.handleUpdateAgent(patch),
    [],
  );
  const onStableDuplicateAgent = useCallback(
    (agentId: string) => panelHandlersRef.current.handleDuplicateAgent(agentId),
    [],
  );
  const onStableDeleteAgent = useCallback(
    (agentId: string) => panelHandlersRef.current.handleDeleteAgent(agentId),
    [],
  );
  const onStableCreateChannel = useCallback(
    (name: string) => panelHandlersRef.current.handleCreateChannel(name),
    [],
  );
  const onStableDeleteChannel = useCallback(
    (channelId: string) => panelHandlersRef.current.handleDeleteChannel(channelId),
    [],
  );
  const onStableUpdatePersonal = useCallback(
    (patch: Partial<PersonalSettings>) => panelHandlersRef.current.handleUpdatePersonal(patch),
    [],
  );
  const onSidebarOpenHub = useCallback((tab: HubTab) => {
    setHubInitialTab(tab);
    setHubModalOpen(true);
  }, []);
  const onSidebarOpenPairModal = useCallback(() => setPairModalOpen(true), []);
  const onSidebarOpenServerSettings = useCallback(() => {
    setSettingsInitialServerSection("general");
    setActivePage("server-settings");
  }, []);
  const onOpenServerSwitcher = useCallback(() => setServerSwitcherOpen(true), []);
  const onInspectorClose = useCallback(() => setInspectorOpen(false), []);
  const onInspectorToggleCollapse = useCallback(() => setInspectorCollapsed((v) => !v), []);
  const onStableNewThread = useCallback(() => panelHandlersRef.current.handleNewThread(), []);
  const onStableClearThread = useCallback(() => panelHandlersRef.current.handleClearThread(), []);
  const onOpenManageProviders = useCallback(() => setProvidersModalOpen(true), []);
  const onInspectorOpenUsage = useCallback(() => setActivePage("usage"), []);
  const onStableRefreshProviders = useCallback(
    (forceRefresh?: boolean) => panelHandlersRef.current.refreshProviders(forceRefresh),
    [],
  );
  const onStableVoiceDictation = useCallback(() => void handleVoiceDictationRef.current?.(), []);
  const onInspectorToggleLiveVoice = useCallback(
    () =>
      void panelHandlersRef.current.handleUpdatePersonal({
        liveVoiceMode: !panelHandlersRef.current.liveVoiceMode,
      }),
    [],
  );

  const handleRenameThread = async (threadId: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      const updated = await window.sapbot.renameThread(threadId, trimmed);
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to rename thread", "Gagal mengganti nama utas"),
      );
    }
  };

  const handleSetThreadHidden = async (threadId: string, hidden: boolean) => {
    try {
      const updated = await window.sapbot.setThreadHidden(threadId, hidden);
      setThreads((prev) => {
        const next = prev.map((t) => (t.id === updated.id ? updated : t));
        if (hidden && selectedThreadId === threadId) {
          const nextVisible = next.find((t) => !t.isHidden);
          if (nextVisible) setSelectedThreadId(nextVisible.id);
        }
        return next;
      });
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to update thread visibility", "Gagal memperbarui visibilitas utas"),
      );
    }
  };

  const handleSetThreadPinned = async (threadId: string, pinned: boolean) => {
    try {
      const updated = await window.sapbot.setThreadPinned(threadId, pinned);
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to pin thread", "Gagal menyematkan utas"),
      );
    }
  };

  const handleDeleteThread = async (threadId?: string) => {
    const targetId = threadId ?? selectedThreadId;
    if (!targetId || threads.length <= 1) return;
    try {
      const ok = await window.sapbot.deleteThread(targetId);
      if (ok) {
        const remaining = threads.filter((t) => t.id !== targetId);
        setThreads(remaining);
        if (selectedThreadId === targetId) {
          const nextVisible = remaining.find((t) => !t.isHidden) ?? remaining[0];
          setSelectedThreadId(nextVisible?.id ?? null);
        }
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to delete thread", "Gagal menghapus utas"),
      );
    }
  };

  const handleAskSideQuestion = async () => {
    if (!selectedAgent || !sideQuestionPrompt.trim()) return;
    setSideQuestionLoading(true);
    setSideQuestionAnswer(null);
    try {
      const answer = await window.sapbot.askSideQuestion(
        selectedAgent.id,
        sideQuestionPrompt.trim(),
        selectedThreadId ?? undefined,
      );
      setSideQuestionAnswer(answer || t("No response.", "Tidak ada respons."));
    } catch (err) {
      setSideQuestionAnswer(
        err instanceof Error
          ? `${t("Error", "Galat")}: ${err.message}`
          : t("Failed to run side question.", "Gagal menjalankan pertanyaan sampingan."),
      );
    } finally {
      setSideQuestionLoading(false);
    }
  };

  const handleVoiceDictationRef = useRef<(() => Promise<void>) | null>(null);
  const handleVoiceDictation = async () => {
    if (dictating && stopDictationFnRef.current) {
      stopDictationFnRef.current();
      return;
    }
    if (transcribing) return;

    void window.sapbot.voiceStopSpeaking().catch(() => {});
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    if (navigator.mediaDevices?.getUserMedia) {
      let acquiredStream: MediaStream | null = null;
      try {
        setBannerError(null);
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        acquiredStream = stream;
        if (unmountedRef.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        mediaStreamRef.current = stream;
        speechRecognitionTextRef.current = "";

        const recordedChunks: Float32Array[] = [];
        let totalSamples = 0;
        let captureSampleRate = 48_000;
        let hasSpoken = false;
        let maxPeakRms = 0;
        let speechFrames = 0;
        let noiseFloor = 0.003;
        let lastVoiceAt = Date.now();
        const startedAt = Date.now();
        let finalized = false;

        // Start parallel Web Speech API recognition as a zero-config local fallback
        try {
          const winAny = window as unknown as {
            SpeechRecognition?: new () => {
              continuous: boolean;
              interimResults: boolean;
              lang: string;
              onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
              onerror: (() => void) | null;
              start: () => void;
              stop: () => void;
            };
            webkitSpeechRecognition?: new () => {
              continuous: boolean;
              interimResults: boolean;
              lang: string;
              onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
              onerror: (() => void) | null;
              start: () => void;
              stop: () => void;
            };
          };
          const SpeechRecCtor = winAny.SpeechRecognition || winAny.webkitSpeechRecognition;
          if (SpeechRecCtor) {
            const recog = new SpeechRecCtor();
            recog.continuous = true;
            recog.interimResults = true;
            const currentPersonal = personalSettingsRef.current;
            recog.lang =
              currentPersonal.spokenLanguage === "id"
                ? "id-ID"
                : currentPersonal.spokenLanguage === "en"
                  ? "en-US"
                  : currentPersonal.language === "id"
                    ? "id-ID"
                    : "en-US";
            recog.onresult = (ev) => {
              const parts: string[] = [];
              for (let i = 0; i < ev.results.length; i += 1) {
                const seg = ev.results[i]?.[0]?.transcript?.trim();
                if (seg) parts.push(seg);
              }
              if (parts.length > 0) {
                speechRecognitionTextRef.current = parts.join(" ").trim();
              }
            };
            recog.onerror = () => {};
            recog.start();
            speechRecognitionRef.current = recog;
          }
        } catch {
          // Ignore if Web Speech API is unavailable in this runtime
        }

        const finishDictation = async () => {
          if (finalized) return;
          finalized = true;
          stopDictationFnRef.current = null;
          if (dictationTimerIntervalRef.current) {
            clearInterval(dictationTimerIntervalRef.current);
            dictationTimerIntervalRef.current = null;
          }
          const activeCapture = dictationCaptureRef.current;
          dictationCaptureRef.current = null;
          if (activeCapture) {
            await activeCapture.stop().catch(() => {});
          }
          if (speechRecognitionRef.current) {
            try {
              speechRecognitionRef.current.stop();
            } catch {
              // Ignore
            }
            speechRecognitionRef.current = null;
          }
          for (const track of stream.getTracks()) track.stop();
          if (mediaStreamRef.current === stream) {
            mediaStreamRef.current = null;
          }
          if (unmountedRef.current) {
            return;
          }
          setDictating(false);
          setDictationSeconds(0);
          const webSpeechFallback = speechRecognitionTextRef.current.trim();
          speechRecognitionTextRef.current = "";

          if (recordedChunks.length === 0 && !webSpeechFallback) return;
          if (!hasSpoken && maxPeakRms < 0.005 && !webSpeechFallback) {
            return;
          }

          setTranscribing(true);
          try {
            let finalTranscript = "";
            let backendError: string | null = null;

            if (recordedChunks.length > 0) {
              const wavBlob = encodeMonoWav16k(recordedChunks, captureSampleRate);
              const audioBase64 = await blobToBase64(wavBlob);
              const res = await window.sapbot.voiceTranscribe({
                audioBase64,
                mimeType: "audio/wav",
                language: personalSettingsRef.current.spokenLanguage,
                model: personalSettingsRef.current.dictationModel,
                purpose: "command",
              });
              if (res.ok && res.transcript.trim()) {
                finalTranscript = res.transcript.trim();
              } else if (!res.ok && res.error) {
                backendError = res.error;
              }
            }

            if (!finalTranscript && webSpeechFallback) {
              finalTranscript = webSpeechFallback;
            }

            if (unmountedRef.current) return;

            if (finalTranscript) {
              if (personalSettingsRef.current.liveVoiceMode) {
                await handleSendRef.current(finalTranscript, { fromLiveVoice: true });
              } else {
                composerRef.current?.appendText(finalTranscript);
              }
            } else if (backendError) {
              setBannerError(backendError);
            }
          } catch (err) {
            if (!unmountedRef.current) {
              if (webSpeechFallback) {
                if (personalSettingsRef.current.liveVoiceMode) {
                  await handleSendRef.current(webSpeechFallback, { fromLiveVoice: true });
                } else {
                  composerRef.current?.appendText(webSpeechFallback);
                }
              } else {
                setBannerError(
                  err instanceof Error
                    ? err.message
                    : t("Voice transcription failed.", "Transkripsi suara gagal."),
                );
              }
            }
          } finally {
            if (!unmountedRef.current) {
              setTranscribing(false);
            }
          }
        };

        const capture = await createBandpassPcmCapture({
          stream,
          onChunk: (chunk, rms, sampleRate) => {
            if (finalized) return;
            captureSampleRate = sampleRate || 48_000;
            const maxSamples = captureSampleRate * 60;
            if (totalSamples < maxSamples) {
              recordedChunks.push(chunk);
              totalSamples += chunk.length;
            }
            if (rms > maxPeakRms) maxPeakRms = rms;
            const now = Date.now();
            const speechThreshold = Math.max(0.008, noiseFloor * 2.2);
            if (!hasSpoken && rms < speechThreshold * 0.75) {
              noiseFloor = noiseFloor * 0.92 + Math.min(rms, 0.015) * 0.08;
            }
            if (rms > speechThreshold) {
              speechFrames += 1;
              if (speechFrames >= 2) hasSpoken = true;
              lastVoiceAt = now;
            } else if (hasSpoken && rms > Math.max(0.006, noiseFloor * 1.4)) {
              lastVoiceAt = now;
            }
            const silenceThresholdMs = personalSettingsRef.current.liveVoiceMode ? 1400 : 3200;
            if (hasSpoken && now - lastVoiceAt >= silenceThresholdMs && now - startedAt >= 1000) {
              void finishDictation();
            } else if (totalSamples >= maxSamples) {
              void finishDictation();
            }
          },
        });

        dictationCaptureRef.current = capture;
        captureSampleRate = capture.sampleRate || 48_000;
        stopDictationFnRef.current = () => {
          void finishDictation();
        };

        setDictationSeconds(0);
        setDictating(true);
        if (dictationTimerIntervalRef.current) {
          clearInterval(dictationTimerIntervalRef.current);
        }
        dictationTimerIntervalRef.current = setInterval(() => {
          setDictationSeconds((s) => s + 1);
        }, 1000);
        return;
      } catch (err) {
        stopDictationFnRef.current = null;
        if (dictationTimerIntervalRef.current) {
          clearInterval(dictationTimerIntervalRef.current);
          dictationTimerIntervalRef.current = null;
        }
        const activeCapture = dictationCaptureRef.current;
        dictationCaptureRef.current = null;
        if (activeCapture) {
          await activeCapture.stop().catch(() => {});
        }
        if (speechRecognitionRef.current) {
          try {
            speechRecognitionRef.current.stop();
          } catch {
            // Ignore speech recognition stop errors
          }
          speechRecognitionRef.current = null;
        }
        if (acquiredStream) {
          for (const track of acquiredStream.getTracks()) track.stop();
          if (mediaStreamRef.current === acquiredStream) {
            mediaStreamRef.current = null;
          }
        }
        if (!unmountedRef.current) {
          setDictating(false);
          setTranscribing(false);
          setBannerError(
            err instanceof Error
              ? err.message
              : t(
                  "Microphone access denied for voice dictation.",
                  "Akses mikrofon ditolak untuk dikte suara.",
                ),
          );
        }
        return;
      }
    }

    setBannerError(
      t(
        "Microphone recording is unavailable in this environment.",
        "Perekaman mikrofon tidak tersedia di lingkungan ini.",
      ),
    );
  };
  handleVoiceDictationRef.current = handleVoiceDictation;

  useEffect(() => {
    const onRearm = () => {
      if (personalSettings.liveVoiceMode && !dictating && !transcribing) {
        void handleVoiceDictationRef.current?.();
      }
    };
    window.addEventListener("sapbot:live-voice-rearm", onRearm);
    return () => window.removeEventListener("sapbot:live-voice-rearm", onRearm);
  }, [dictating, transcribing, personalSettings.liveVoiceMode]);

  const [searchTarget, setSearchTarget] = useState<{ scope: string; hit: MessageSearchHit } | null>(null);
  const [searchWindow, setSearchWindow] = useState<{ scope: string; id: string; rows: Message[] } | null>(
    null,
  );
  const searchContext = searchWindow?.scope === chatScope ? searchWindow : null;
  useEffect(() => {
    if (!searchTarget || searchTarget.scope !== chatScope) {
      setSearchWindow(null);
      setSearchTarget(null);
      return;
    }
    let live = true;
    const { threadId, messageId } = searchTarget.hit;
    void window.sapbot
      .readMessageWindow(threadId, { aroundMessageId: messageId, before: 15, after: 15 })
      .then((rows) => {
        if (!live) return;
        if (rows.some((m) => m.id === messageId)) setSearchWindow({ scope: chatScope, id: messageId, rows });
        else setBannerError(t("The message no longer exists.", "Pesan ini sudah tidak tersedia."));
      })
      .catch((e) => {
        if (live) setBannerError(String(e));
      });
    const unsubscribe = window.sapbot.onStreamEvent((event) => {
      if (event.type === "thread.upserted" && event.historyChanged && event.thread.id === threadId)
        setSearchTarget(null);
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [chatScope, searchTarget, t]);
  const visibleMessages = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    return messages.filter((msg) => {
      if (msg.threadId !== selectedThreadId || msg.agentId !== selectedAgentId) return false;
      if (pinnedOnlyFilter && !msg.pinned) return false;
      if (q && !msg.content.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [messages, chatSearchQuery, pinnedOnlyFilter, selectedThreadId, selectedAgentId]);

  const activeReviewGovernanceDraft = useMemo(
    () =>
      reviewingGovernanceDraft
        ? (governanceDrafts.find((item) => item.id === reviewingGovernanceDraft.id) ??
          reviewingGovernanceDraft)
        : null,
    [governanceDrafts, reviewingGovernanceDraft],
  );
  const showOnboarding = appInfo !== null && !personalSettings.onboardingCompleted;
  const anyModalOpen =
    openDialogCount > 0 ||
    showOnboarding ||
    agentModalOpen ||
    providersModalOpen ||
    pairModalOpen ||
    notificationsOpen ||
    hubModalOpen ||
    globalSearchOpen ||
    serverSwitcherOpen ||
    Boolean(quitWarning) ||
    Boolean(previewAttachment) ||
    Boolean(contextMenuState) ||
    Boolean(adminPinPromptState) ||
    Boolean(activeReviewGovernanceDraft) ||
    allPinsOpen ||
    headerMenuOpen ||
    sideQuestionOpen ||
    activePage !== "agents";
  const contextPercent = selectedThread
    ? Math.min(100, Math.round((selectedThread.tokenCount / Math.max(1, selectedThread.contextLimit)) * 100))
    : 0;
  const logoAccentHex =
    LOGO_COLOR_HEX[personalSettings.logoColor] ?? (effectiveAppearance === "light" ? "#111216" : "#F4F5F7");
  const macHeaderLeftInsetPx = getDesktopHeaderLeftInsetPx(personalSettings.interfaceSize);

  return (
    <I18nProvider language={personalSettings.language}>
      <div
        data-theme={effectiveAppearance}
        data-transparent={personalSettings.transparentWindow ? "true" : "false"}
        style={
          {
            "--sapbot-canvas":
              effectiveTheme?.colors.canvas ?? (effectiveAppearance === "light" ? "#F5F6F8" : "#08090A"),
            "--sapbot-frame":
              effectiveTheme?.colors.frame ?? (effectiveAppearance === "light" ? "#FFFFFF" : "#0E0F12"),
            "--sapbot-sidebar":
              effectiveTheme?.colors.sidebar ?? (effectiveAppearance === "light" ? "#FFFFFF" : "#0E0F12"),
            "--sapbot-surface":
              effectiveTheme?.colors.surface ?? (effectiveAppearance === "light" ? "#F5F6F8" : "#141518"),
            "--sapbot-text":
              effectiveTheme?.colors.text ?? (effectiveAppearance === "light" ? "#0F1013" : "#F4F4F5"),
            "--sapbot-text-muted":
              effectiveTheme?.colors.textMuted ?? (effectiveAppearance === "light" ? "#6B6D76" : "#93959D"),
            "--sapbot-border":
              effectiveTheme?.colors.border ?? (effectiveAppearance === "light" ? "#E2E4E9" : "#1F2025"),
            "--sapbot-accent":
              effectiveTheme?.colors.accent ?? (effectiveAppearance === "light" ? "#111216" : "#F4F5F7"),
            ...(effectiveTheme && !effectiveTheme.id.startsWith("horizon-matte")
              ? {
                  "--k3-bg-sidebar": effectiveTheme.colors.sidebar,
                  "--k3-bg-pane": effectiveTheme.colors.frame,
                  "--k3-bg-surface": effectiveTheme.colors.surface,
                  "--k3-bg-elevated": effectiveTheme.colors.surface,
                  "--k3-border-subtle": effectiveTheme.colors.border,
                  "--k3-text-primary": effectiveTheme.colors.text,
                  "--k3-text-secondary": effectiveTheme.colors.textMuted,
                }
              : {}),
            "--sapbot-code-font":
              personalSettings.codeFont === "SF Mono"
                ? "'SF Mono', ui-monospace, Menlo, monospace"
                : personalSettings.codeFont === "Fira Code"
                  ? "'Fira Code', ui-monospace, 'SF Mono', Menlo, monospace"
                  : personalSettings.codeFont === "Menlo"
                    ? "Menlo, ui-monospace, 'SF Mono', monospace"
                    : "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
            backgroundColor: personalSettings.transparentWindow
              ? "transparent"
              : effectiveTheme?.id.startsWith("horizon-matte")
                ? effectiveAppearance === "light"
                  ? "#E8EEFA"
                  : "#050508"
                : (effectiveTheme?.colors.canvas ??
                  (effectiveAppearance === "light" ? "#E8EEFA" : "#050508")),
            color: "var(--sapbot-text)",
            zoom: `${personalSettings.interfaceSize}%`,
            fontFamily:
              personalSettings.interfaceFont === "Inter"
                ? "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
                : personalSettings.interfaceFont === "Plus Jakarta Sans"
                  ? "'Plus Jakarta Sans', -apple-system, sans-serif"
                  : personalSettings.interfaceFont === "SF Pro Display"
                    ? "'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif"
                    : "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
          } as React.CSSProperties
        }
        className={`sapbot-root relative flex h-screen w-screen flex-col overflow-hidden text-[color:var(--k3-text-primary)] ${
          personalSettings.transparentWindow ? "bg-transparent" : "bg-[var(--k3-bg-sidebar)]"
        }`}
      >
        {quitWarning && (
          <div
            role="status"
            aria-live="polite"
            className="app-no-drag fixed top-12 left-1/2 z-[120] flex -translate-x-1/2 items-center gap-3 rounded-full border border-amber-400/35 bg-[var(--k3-bg-elevated)] px-4 py-2 text-xs font-medium text-[color:var(--k3-text-primary)] shadow-2xl shadow-black/50 backdrop-blur-md"
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
            <span>
              {quitWarning.busyCount > 0
                ? t(
                    `${quitWarning.busyCount} agent(s) active — press ⌘Q again to quit`,
                    `${quitWarning.busyCount} agen aktif — tekan ⌘Q sekali lagi untuk keluar`,
                  )
                : t(
                    "Press ⌘Q again within 4 seconds to quit SapBot",
                    "Tekan ⌘Q sekali lagi dalam 4 detik untuk keluar dari SapBot",
                  )}
            </span>
            <button
              type="button"
              onClick={() => void window.sapbot.quitAppNow()}
              className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-400/35"
            >
              {t("Quit Now", "Keluar")}
            </button>
            <button
              type="button"
              onClick={() => setQuitWarning(null)}
              aria-label={t("Dismiss quit warning", "Tutup peringatan keluar")}
              className="text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {/* Horizon Matte Canvas Stage with Rounded Bottom Corners */}
        <div
          style={
            effectiveTheme &&
            !effectiveTheme.id.startsWith("horizon-matte") &&
            !personalSettings.transparentWindow
              ? { background: effectiveTheme.colors.canvas }
              : undefined
          }
          className="sapbot-horizon-stage flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-b-[28px] px-3 pt-1.5 pb-3"
        >
          {/* Horizon Unified Top Bar (macOS traffic-light safe padding on left, client-OS & zoom aware) */}
          <header
            style={
              macHeaderLeftInsetPx !== undefined ? { paddingLeft: `${macHeaderLeftInsetPx}px` } : undefined
            }
            className="app-drag-region flex h-10 shrink-0 items-center justify-between gap-3 pr-2 pl-3"
          >
            <div className="app-no-drag flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedChannelId(null);
                  setActivePage("agents");
                }}
                className="flex items-center gap-2 rounded-lg px-1 py-0.5 transition hover:opacity-90"
                title={t("Return to Main Chat", "Kembali ke Obrolan Utama")}
              >
                <SapBotMark className="h-6 w-6 shrink-0" accentColor={logoAccentHex} />
                <span className="sapbot-display text-[15px] font-bold tracking-tight text-[color:var(--k3-text-primary)]">
                  SapBot
                </span>
              </button>
              <span className="text-[color:var(--k3-border-strong)]">/</span>
              <span
                aria-current="page"
                className="k3-surface inline-flex min-w-0 items-center gap-1.5 truncate rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--k3-text-primary)]"
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    activePage === "remote-desktop" && remoteState && remoteState.activeServerId !== "local"
                      ? "bg-[var(--k3-status-safe)]"
                      : "bg-[var(--sapbot-accent)]"
                  }`}
                />
                <span className="truncate">
                  {activePage === "settings" || activePage === "server-settings"
                    ? t("Settings", "Pengaturan")
                    : activePage === "command-center"
                      ? t("Command Center", "Pusat Komando")
                      : activePage === "remote-desktop"
                        ? t("Remote Screen", "Layar VPS")
                        : activePage === "workflows"
                          ? t("Workflows", "Alur Kerja")
                          : activePage === "usage"
                            ? t("Usage & Host", "Penggunaan & Host")
                            : activePage === "tasks"
                              ? t("Tasks & Queue", "Tugas & Antrean")
                              : activePage === "meetings"
                                ? t("Meetings", "Catatan Rapat")
                                : activePage === "library"
                                  ? t("Library", "Pustaka")
                                  : activePage === "routines" || activePage === "schedule"
                                    ? t("Schedule & Routines", "Jadwal & Rutinitas")
                                    : activePage === "marketplace"
                                      ? t("Marketplace", "Pasar & Hub")
                                      : selectedChannel
                                        ? `${t("Channel", "Kanal")} · #${selectedChannel.name}`
                                        : t("Workspace", "Ruang Kerja")}
                </span>
              </span>
            </div>

            <div className="app-no-drag flex shrink-0 items-center gap-2">
              {(() => {
                const perAgentTurboCount = agents.filter((a) => a.permissionMode === "turbo").length;
                const globalTurboOn = Boolean(serverSettings.globalTurboModeEnabled);
                return (
                  <div ref={turboPopoverRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setTurboPopoverOpen((prev) => !prev)}
                      aria-expanded={turboPopoverOpen}
                      aria-haspopup="dialog"
                      title={
                        globalTurboOn
                          ? t(
                              "Global Turbo Mode Active (click to manage)",
                              "Mode Turbo Global Aktif (klik untuk atur)",
                            )
                          : perAgentTurboCount > 0
                            ? t(
                                `Turbo active on ${perAgentTurboCount} agent(s)`,
                                `Turbo aktif di ${perAgentTurboCount} agen`,
                              )
                            : t("Turbo Execution Mode", "Mode Eksekusi Turbo")
                      }
                      className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-semibold transition ${
                        globalTurboOn
                          ? "border-amber-500/45 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                          : perAgentTurboCount > 0
                            ? "border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                            : "k3-cta-secondary text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                      }`}
                    >
                      <Zap
                        className={`h-3 w-3 shrink-0 ${
                          globalTurboOn || perAgentTurboCount > 0
                            ? "text-[var(--k3-status-warn)]"
                            : "text-[color:var(--k3-text-tertiary)]"
                        }`}
                      />
                      <span>
                        {globalTurboOn
                          ? t("Turbo Global", "Turbo Global")
                          : perAgentTurboCount > 0
                            ? `Turbo · ${perAgentTurboCount}`
                            : "Turbo"}
                      </span>
                      <ChevronDown
                        className={`h-3 w-3 opacity-75 transition-transform ${turboPopoverOpen ? "rotate-180" : ""}`}
                      />
                    </button>

                    {turboPopoverOpen && (
                      <div
                        role="dialog"
                        aria-label={t("Turbo Mode Controls", "Kontrol Mode Turbo")}
                        className="k3-elevated absolute right-0 top-10 z-50 w-76 rounded-2xl p-3.5 shadow-2xl"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                            {t("Execution Mode", "Mode Eksekusi")}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              globalTurboOn
                                ? "k3-badge-warn"
                                : perAgentTurboCount > 0
                                  ? "k3-badge-live"
                                  : "bg-[var(--k3-bg-surface)] text-[var(--k3-text-tertiary)]"
                            }`}
                          >
                            {globalTurboOn
                              ? t("Global On", "Global Aktif")
                              : perAgentTurboCount > 0
                                ? t(`${perAgentTurboCount} Per-Agent`, `${perAgentTurboCount} Per-Agen`)
                                : t("Standard", "Standar")}
                          </span>
                        </div>
                        <p className="mb-3 text-[11px] leading-relaxed text-[color:var(--k3-text-secondary)]">
                          {t(
                            "Run shell and external actions without approval popups.",
                            "Jalankan shell dan aksi luar tanpa popup konfirmasi berulang.",
                          )}
                        </p>

                        <div className="k3-surface flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                              {t("Global Turbo Mode", "Mode Turbo Global")}
                            </div>
                            <div className="text-[10.5px] text-[color:var(--k3-text-secondary)]">
                              {t("Applies to all Owner turns", "Berlaku ke seluruh giliran Owner")}
                            </div>
                          </div>
                          <K3Switch
                            checked={globalTurboOn}
                            activeColor="#FF9829"
                            ariaLabel={t("Toggle Global Turbo Mode", "Ubah Mode Turbo Global")}
                            onChange={(checked) => {
                              if (checked) {
                                setTurboPopoverOpen(false);
                                setTurboWarningModalOpen(true);
                              } else {
                                void handleUpdateServer({ globalTurboModeEnabled: false });
                              }
                            }}
                          />
                        </div>

                        {perAgentTurboCount > 0 && (
                          <div className="mt-2 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-3 py-2 text-[10.5px] text-[var(--k3-text-secondary)]">
                            {t(
                              `${perAgentTurboCount} agent(s) have per-agent Turbo enabled (marked with a subtle bolt in the sidebar).`,
                              `${perAgentTurboCount} agen memakai mode Turbo per-agen (ditandai ikon petir halus di sidebar).`,
                            )}
                          </div>
                        )}

                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[10.5px] text-emerald-300">
                          <span className="inline-flex items-center gap-1.5">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              {t("Hard blocks & ESTOP stay locked", "Larangan mutlak & ESTOP terkunci")}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setTurboPopoverOpen(false);
                              setSettingsInitialServerSection("agents");
                              setActivePage("server-settings");
                            }}
                            className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-85"
                          >
                            {t("Defaults", "Atur")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
              {confirmRelease && estopStatus?.engaged ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={estopBusy}
                    onClick={() => void handleEstop(true)}
                    className="k3-cta-danger px-3 py-1.5 text-xs"
                  >
                    {t("Confirm release", "Konfirmasi pelepasan")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRelease(false)}
                    className="k3-cta-secondary flex h-8 items-center rounded-full px-2 text-[11px]"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={estopBusy}
                  aria-busy={estopBusy}
                  onClick={() => (estopStatus?.engaged ? setConfirmRelease(true) : void handleEstop(false))}
                  title={
                    estopStatus?.engaged
                      ? t("Release Emergency Stop (Resume)", "Nonaktifkan Emergency Stop (Lanjutkan)")
                      : t(
                          "Emergency Stop (Pause All Agents & Automations)",
                          "Emergency Stop (Hentikan Semua Agen & Otomasi)",
                        )
                  }
                  aria-label={
                    estopStatus?.engaged
                      ? t("Release Emergency Stop", "Lepas penghentian darurat")
                      : t("Emergency Stop", "Penghentian darurat")
                  }
                  className={`flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold transition ${
                    estopStatus?.engaged
                      ? "border-rose-400/70 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                      : "k3-cta-secondary hover:border-rose-400/50 hover:text-rose-400"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      estopStatus?.engaged ? "animate-pulse bg-rose-400" : "bg-rose-500/70"
                    }`}
                  />
                  <span>
                    {estopBusy
                      ? t("Updating…", "Memproses…")
                      : estopStatus?.engaged
                        ? t("ESTOP ON", "ESTOP AKTIF")
                        : "ESTOP"}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                title={t("Global Search (⌘K)", "Pencarian Global (⌘K)")}
                aria-label={t("Global Search", "Pencarian Global")}
                className="k3-cta-secondary flex h-8 w-8 items-center justify-center rounded-full transition"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
              <div ref={notificationsPopoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  aria-expanded={notificationsOpen}
                  aria-haspopup="dialog"
                  title={t("Notifications & Paired iPhone", "Notifikasi & Tautan iPhone")}
                  aria-label={t("Notifications & Paired iPhone", "Notifikasi & Tautan iPhone")}
                  className="k3-cta-secondary relative flex h-8 w-8 items-center justify-center rounded-full transition"
                >
                  <Bell className="h-3.5 w-3.5" />
                  {pendingInteractions.length + blockedPermissionNotices.length + unreadNotificationCount >
                    0 && (
                    <span
                      title={t(
                        `${pendingInteractions.length + blockedPermissionNotices.length + unreadNotificationCount} unread notifications`,
                        `${pendingInteractions.length + blockedPermissionNotices.length + unreadNotificationCount} notifikasi belum dibaca`,
                      )}
                      className="sapbot-solid-accent absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 font-mono text-[9.5px] font-bold text-white shadow-sm"
                    >
                      {pendingInteractions.length +
                        blockedPermissionNotices.length +
                        unreadNotificationCount >
                      99
                        ? "99+"
                        : pendingInteractions.length +
                          blockedPermissionNotices.length +
                          unreadNotificationCount}
                    </span>
                  )}
                </button>

                {notificationsOpen && (
                  <div
                    role="dialog"
                    aria-label={t("Notifications & Paired iPhone", "Notifikasi & Tautan iPhone")}
                    className="k3-elevated absolute right-0 top-10 z-50 w-80 rounded-2xl p-3 shadow-2xl"
                  >
                    <div className="mb-2 flex items-center justify-between border-b border-[color:var(--k3-border-subtle)] pb-2">
                      <span className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                        {t("Notifications", "Notifikasi")}
                      </span>
                      {pendingInteractions.length + blockedPermissionNotices.length > 0 ? (
                        <span className="rounded-full bg-[#FF4D8D]/20 px-2 py-0.5 text-[10px] font-semibold text-[#FF88B4]">
                          {pendingInteractions.length + blockedPermissionNotices.length}{" "}
                          {t("pending", "tertunda")}
                        </span>
                      ) : null}
                    </div>

                    {pendingInteractions.length === 0 && blockedPermissionNotices.length === 0 ? (
                      <div className="k3-surface rounded-xl px-3 py-3 text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t(
                          "No pending approvals or prompts right now.",
                          "Tidak ada persetujuan atau pertanyaan agen yang tertunda.",
                        )}
                      </div>
                    ) : (
                      <div className="max-h-72 space-y-1.5 overflow-y-auto pr-0.5">
                        {pendingInteractions.map((item) => {
                          const targetAgent = agents.find((a) => a.id === item.agentId);
                          const summary =
                            item.kind === "permission"
                              ? `${item.toolName}: ${item.actionSummary}`
                              : item.kind === "request_api_key"
                                ? `${item.keyName}: ${item.description}`
                                : item.title;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                if (item.channelId) {
                                  setSelectedChannelId(item.channelId);
                                } else {
                                  setSelectedChannelId(null);
                                  setSelectedAgentId(item.agentId);
                                  setSelectedThreadId(item.threadId);
                                }
                                setActivePage("agents");
                                setNotificationsOpen(false);
                              }}
                              className="k3-surface k3-row-hover w-full rounded-xl px-2.5 py-2 text-left transition hover:border-cyan-400/50"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[color:var(--k3-text-primary)]">
                                <span className="truncate">{targetAgent?.name ?? item.agentId}</span>
                                <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-300">
                                  {item.kind === "permission"
                                    ? t("Approval", "Izin")
                                    : item.kind === "request_api_key"
                                      ? t("Secret", "Kunci")
                                      : item.kind === "connect_service"
                                        ? t("Connect", "Hubungkan")
                                        : t("Prompt", "Pertanyaan")}
                                </span>
                              </div>
                              <div className="mt-0.5 line-clamp-2 text-[11px] text-[color:var(--k3-text-secondary)]">
                                {summary}
                              </div>
                            </button>
                          );
                        })}

                        {blockedPermissionNotices.map((notice) => (
                          <div
                            key={`${notice.agentId}:${notice.toolName}:${notice.timestamp}`}
                            className="k3-surface rounded-xl border border-amber-500/35 px-2.5 py-2 text-left"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedChannelId(null);
                                setSelectedAgentId(notice.agentId);
                                setSelectedThreadId(notice.threadId);
                                setActivePage("agents");
                                setNotificationsOpen(false);
                              }}
                              className="w-full text-left"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[color:var(--k3-text-primary)]">
                                <span className="truncate">{notice.agentName}</span>
                                <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-rose-300">
                                  {t("BG Blocked", "Izin Ditolak")}
                                </span>
                              </div>
                              <div className="mt-0.5 line-clamp-2 text-[11px] text-[color:var(--k3-text-secondary)]">
                                {notice.summary}
                              </div>
                            </button>
                            <div className="mt-2 flex items-center justify-end gap-1.5">
                              {notice.allowAlways && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const targetTool = notice.scopeKey ?? notice.toolName;
                                    void window.sapbot
                                      .grantAgentToolPermission?.(notice.agentId, targetTool)
                                      .then((granted) => {
                                        if (granted) {
                                          setBlockedPermissionNotices((prev) =>
                                            prev.filter(
                                              (item) =>
                                                !(
                                                  item.agentId === notice.agentId &&
                                                  item.toolName === notice.toolName
                                                ),
                                            ),
                                          );
                                        }
                                      })
                                      .catch((err) => {
                                        setBannerError(err instanceof Error ? err.message : String(err));
                                      });
                                  }}
                                  className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                                >
                                  {t("Always Allow", "Selalu Izinkan")}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setBlockedPermissionNotices((prev) =>
                                    prev.filter(
                                      (item) =>
                                        !(
                                          item.agentId === notice.agentId && item.toolName === notice.toolName
                                        ),
                                    ),
                                  )
                                }
                                className="rounded-lg px-2 py-0.5 text-[10px] text-[color:var(--k3-text-tertiary)] hover:bg-white/5"
                              >
                                {t("Dismiss", "Tutup")}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <NotificationCenterInboxPanel
                      onUnreadCountChange={setUnreadNotificationCount}
                      onSelectTarget={(target) => {
                        if (target.channelId) {
                          setSelectedChannelId(target.channelId);
                          setActivePage("agents");
                        } else if (target.agentId) {
                          setSelectedChannelId(null);
                          setSelectedAgentId(target.agentId);
                          if (target.threadId) setSelectedThreadId(target.threadId);
                          setActivePage("agents");
                        }
                        setNotificationsOpen(false);
                      }}
                    />

                    <div className="mt-2.5 border-t border-[color:var(--k3-border-subtle)] pt-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setNotificationsOpen(false);
                          setPairModalOpen(true);
                        }}
                        className="k3-cta-secondary flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition hover:border-cyan-400/50"
                      >
                        <span className="inline-flex items-center gap-2">
                          <QrCode className="h-3.5 w-3.5 text-cyan-300" />
                          <span>{t("Paired iPhone & Mobile Connect", "Tautan iPhone & Mobile Connect")}</span>
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          {estopStatus?.engaged && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs text-[var(--k3-text-primary)]"
            >
              <span>
                {t(
                  "Emergency Stop is active. Releasing it allows queued work to start. Cancelled runs stay cancelled.",
                  "Penghentian darurat aktif. Setelah dilepas, antrean dapat berjalan. Pekerjaan yang dibatalkan tetap batal.",
                )}
                {estopStatus.reason ? ` (${estopStatus.reason})` : ""}
              </span>
              <button
                type="button"
                disabled={estopBusy}
                onClick={() => (confirmRelease ? void handleEstop(true) : setConfirmRelease(true))}
                className="shrink-0 rounded-lg border border-rose-400/60 bg-rose-500/25 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-rose-500/40"
              >
                {confirmRelease
                  ? t("Confirm release", "Konfirmasi pelepasan")
                  : t("Release ESTOP", "Lepas ESTOP")}
              </button>
            </div>
          )}

          {bannerError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs text-[var(--k3-text-primary)] shadow-lg"
            >
              <span>{bannerError}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                {/admin pin is not configured/i.test(bannerError) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBannerError(null);
                      setSettingsInitialServerSection("security");
                      setActivePage("server-settings");
                    }}
                    className="rounded-lg border border-rose-300/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-50 transition hover:bg-rose-500/35"
                  >
                    {t("Set Admin PIN →", "Atur PIN Admin →")}
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label={t("Dismiss error", "Tutup galat")}
                  onClick={() => setBannerError(null)}
                  className="shrink-0 rounded-lg p-1 text-rose-200 transition hover:bg-rose-900/60 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Main Workspace Container (3 Floating Matte Cards or Settings View) */}
          <div className="flex min-h-0 flex-1 gap-3">
            {/* Full-Window Settings View (Personal Settings & Server Settings) */}
            {activePage === "settings" || activePage === "server-settings" ? (
              <SettingsPage
                initialMode={activePage === "server-settings" ? "server" : "personal"}
                initialPersonalTab={settingsInitialPersonalTab}
                initialServerSection={settingsInitialServerSection}
                personalSettings={personalSettings}
                onUpdatePersonal={handleUpdatePersonal}
                serverSettings={serverSettings}
                onUpdateServer={handleUpdateServer}
                appInfo={appInfo}
                bridgeInfo={bridgeInfo}
                onRotateBridgeToken={async (adminPin) => {
                  const updated = await window.sapbot.rotateBridgeToken(adminPin);
                  setBridgeInfo(updated);
                }}
                onSetBridgePaused={async (paused, adminPin) => {
                  const updated = await window.sapbot.setBridgePaused(paused, adminPin);
                  setBridgeInfo(updated);
                }}
                onSetBridgeAdminPin={async (pin, ownerPassword, currentPin) => {
                  const updated = await window.sapbot.setBridgeAdminPin(pin, ownerPassword, currentPin);
                  setBridgeInfo(updated);
                }}
                onClearBridgeAdminPin={async (currentPin) => {
                  const updated = await window.sapbot.clearBridgeAdminPin(currentPin);
                  setBridgeInfo(updated);
                }}
                onInitOwnerAccount={handleInitOwnerAccount}
                providers={providers}
                credentials={credentials}
                onSaveCredential={async (input) => {
                  await window.sapbot.saveCredential(input);
                  await refreshProviders(true);
                }}
                onInstallCli={async (providerId) => {
                  const res = await window.sapbot.installCli(providerId);
                  await refreshProviders(true);
                  return res;
                }}
                onRemoveCli={async (providerId) => {
                  const res = await window.sapbot.removeCli(providerId);
                  await refreshProviders(true);
                  return res;
                }}
                onImportCliHistory={async (agentId) => {
                  const res = await window.sapbot.importCliHistory(agentId);
                  return (
                    res.summary ||
                    `Imported ${res.importedThreads} threads (${res.importedMessages} messages)`
                  );
                }}
                agents={agents}
                channels={channels}
                onUpdateAgent={handleUpdateAgent}
                onEditAgent={(agent) => {
                  setEditingAgent(agent);
                  setAgentModalOpen(true);
                }}
                onDeleteAgent={handleDeleteAgent}
                onDuplicateAgent={handleDuplicateAgent}
                themes={themes}
                activeThemeId={effectiveTheme?.id ?? activeThemeId}
                onSelectTheme={handleSelectTheme}
                mcpServers={mcpServers}
                vaultItems={vaultItems}
                routines={routines}
                workflows={workflows}
                webhooks={webhooks}
                bridges={bridges}
                remoteState={remoteState}
                onOpenServerSwitcher={() => setServerSwitcherOpen(true)}
                onOpenRemoteDesktop={() => setActivePage("remote-desktop")}
                onOpenAutomationHub={() => setHubModalOpen(true)}
                onRefreshAutomationData={refreshAfterMutation}
                onRefreshProviders={refreshProviders}
                onBackToWorkspace={() => setActivePage("agents")}
              />
            ) : (
              /* Unified Paper Workspace Shell: Persistent Sidebar + Active Mode (Chat / Channel / Workflows / Library / Pages) */
              <>
                <WorkspaceSidebar
                  agents={agents}
                  channels={channels}
                  providers={providers}
                  pendingInteractions={pendingInteractions}
                  unreadAgentIds={unreadAgentIds}
                  unreadChannelIds={unreadChannelIds}
                  selectedAgentId={selectedAgentId}
                  selectedChannelId={selectedChannelId}
                  serverSettings={serverSettings}
                  personalSettings={personalSettings}
                  bridgeInfo={bridgeInfo}
                  remoteState={remoteState}
                  activePage={activePage}
                  sidebarCollapsed={sidebarCollapsed}
                  requestNewChannelNonce={requestNewChannelNonce}
                  onSelectPage={onSidebarSelectPage}
                  onToggleCollapse={onSidebarToggleCollapse}
                  onSelectAgent={onSidebarSelectAgent}
                  onCreateNewThread={onSidebarCreateNewThread}
                  onSelectChannel={onSidebarSelectChannel}
                  onOpenNewAgentModal={onSidebarOpenNewAgentModal}
                  onOpenGlobalSearch={onSidebarOpenGlobalSearch}
                  onUpdateAgent={onStableUpdateAgent}
                  onDuplicateAgent={onStableDuplicateAgent}
                  onDeleteAgent={onStableDeleteAgent}
                  onClearAgentError={handleClearAgentError}
                  onCreateChannel={onStableCreateChannel}
                  onDeleteChannel={onStableDeleteChannel}
                  onUpdatePersonal={onStableUpdatePersonal}
                  onOpenPairModal={onSidebarOpenPairModal}
                  onOpenServerSettings={onSidebarOpenServerSettings}
                  onOpenServerSwitcher={onOpenServerSwitcher}
                />

                {activePage !== "agents" ? (
                  <div className="k3-pane flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-[18px]">
                    <WindowPagesView
                      page={activePage}
                      agents={agents}
                      providers={providers}
                      defaultProviderId={serverSettings.defaultProviderId}
                      routines={routines}
                      workflows={workflows}
                      workflowRuns={workflowRuns}
                      webhooks={webhooks}
                      bridges={bridges}
                      mcpServers={mcpServers}
                      sharedKv={sharedKv}
                      remoteState={remoteState}
                      onRefreshData={refreshAfterMutation}
                      onCreateAgent={async (input) => {
                        const created = await window.sapbot.createAgent(input);
                        setAgents((prev) => [...prev, created]);
                        setSelectedAgentId(created.id);
                      }}
                      onOpenAgentChat={(agentId) => {
                        setSelectedChannelId(null);
                        setSelectedAgentId(agentId);
                        setUnreadAgentIds((prev) => {
                          if (!prev.has(agentId)) return prev;
                          const next = new Set(prev);
                          next.delete(agentId);
                          return next;
                        });
                        setActivePage("agents");
                      }}
                      onOpenServerSwitcher={() => setServerSwitcherOpen(true)}
                      onOpenConnectorsSettings={() => {
                        setSettingsInitialServerSection("connectors");
                        setActivePage("server-settings");
                      }}
                      onOpenMcpSettings={() => {
                        setSettingsInitialServerSection("mcp");
                        setActivePage("server-settings");
                      }}
                      onBackToAgents={() => setActivePage("agents")}
                    />
                  </div>
                ) : selectedChannel ? (
                  <div className="k3-pane flex min-w-0 flex-1 overflow-hidden rounded-[18px]">
                    <ChannelWorkspaceView
                      key={channelScope}
                      serverId={activeServerId}
                      retries={channelRetries}
                      setRetries={setChannelRetries}
                      channel={selectedChannel}
                      channels={channels}
                      agents={agents}
                      personalSettings={personalSettings}
                      liveActivities={channelActivities}
                      unreadChannelIds={unreadChannelIds}
                      isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
                      overlayBlocked={anyModalOpen}
                      sidebarCollapsed={sidebarCollapsed}
                      interfaceZoomPercent={personalSettings.interfaceSize}
                      onSelectChannel={(nextId) => {
                        setSelectedChannelId(nextId);
                        setUnreadChannelIds((prev) => {
                          if (!prev.has(nextId)) return prev;
                          const next = new Set(prev);
                          next.delete(nextId);
                          return next;
                        });
                      }}
                      onChannelUpdated={refreshChannels}
                      onDeleteChannel={handleDeleteChannel}
                      pendingInteractions={pendingInteractions}
                      onResolveInteraction={(interactionId) =>
                        setPendingInteractions((prev) => prev.filter((item) => item.id !== interactionId))
                      }
                      canvasOpen={canvasOpen}
                      canvasArtifactCount={threadArtifacts.length}
                      onToggleCanvas={() => setCanvasOpen((v) => !v)}
                    />
                  </div>
                ) : (
                  <ChatWorkspaceView
                    serverId={activeServerId}
                    retryNotice={
                      failedSends.length > 0 ? (
                        <div className="space-y-1.5">
                          {failedSends.map((item, index) => (
                            <div
                              key={`${item.text.slice(0, 24)}-${index}`}
                              role="alert"
                              className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-950/25 px-3 py-1.5 text-xs text-rose-200"
                            >
                              <span className="min-w-0 flex-1 truncate">
                                <strong className="font-semibold">
                                  {t("Send failed", "Gagal terkirim")}
                                </strong>{" "}
                                · {item.text || item.files[0]?.name}
                              </span>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isSendingMessage}
                                  onClick={() => {
                                    setSearchTarget(null);
                                    void handleSend(item.text, { retry: item });
                                  }}
                                  className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-rose-100 transition hover:bg-rose-500/35 disabled:opacity-50"
                                >
                                  {t("Retry", "Coba lagi")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setFailedSends((prev) => prev.filter((x) => x !== item))}
                                  className="k3-cta-secondary rounded-lg px-2 py-0.5 text-[11px] transition"
                                >
                                  {t("Dismiss", "Tutup")}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null
                    }
                    selectedAgent={selectedAgent}
                    agents={agents}
                    channels={channels}
                    onSelectChannel={onSidebarSelectChannel}
                    threads={threads}
                    selectedThreadId={selectedThreadId}
                    selectedThread={selectedThread}
                    visibleMessages={searchContext?.rows ?? visibleMessages}
                    focusedMessageId={searchContext?.id}
                    onExitSearch={() => setSearchTarget(null)}
                    hasEarlierMessages={!searchContext && hasEarlierMessages}
                    loadingEarlier={loadingEarlier}
                    loadingThreadMessages={loadingThreadMessages}
                    isSendingMessage={isSendingMessage}
                    queueItems={queueItems}
                    pendingInteractions={pendingInteractions}
                    governanceDrafts={governanceDrafts}
                    onReviewGovernanceDraft={setReviewingGovernanceDraft}
                    providers={providers}
                    providerAccounts={providerAccounts}
                    hiddenModels={serverSettings.hiddenModels}
                    personalSettings={personalSettings}
                    isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
                    globalTurboEnabled={Boolean(serverSettings.globalTurboModeEnabled)}
                    effectiveChatBubbleColor={effectiveChatBubbleColor}
                    logoAccentHex={logoAccentHex}
                    contextPercent={contextPercent}
                    headerMenuOpen={headerMenuOpen}
                    setHeaderMenuOpen={setHeaderMenuOpen}
                    headerSearchOpen={headerSearchOpen}
                    setHeaderSearchOpen={setHeaderSearchOpen}
                    chatSearchQuery={chatSearchQuery}
                    setChatSearchQuery={setChatSearchQuery}
                    pinnedOnlyFilter={pinnedOnlyFilter}
                    setPinnedOnlyFilter={setPinnedOnlyFilter}
                    modelBarOpen={modelBarOpen}
                    setModelBarOpen={setModelBarOpen}
                    sideQuestionOpen={sideQuestionOpen}
                    setSideQuestionOpen={setSideQuestionOpen}
                    sideQuestionPrompt={sideQuestionPrompt}
                    setSideQuestionPrompt={setSideQuestionPrompt}
                    sideQuestionAnswer={sideQuestionAnswer}
                    sideQuestionLoading={sideQuestionLoading}
                    inspectorOpen={inspectorOpen}
                    setInspectorOpen={setInspectorOpen}
                    canvasOpen={canvasOpen}
                    setCanvasOpen={setCanvasOpen}
                    artifactsCount={threadArtifacts.length}
                    confirmClearThread={confirmClearThread}
                    setConfirmClearThread={setConfirmClearThread}
                    showScrollToBottom={showScrollToBottom}
                    setShowScrollToBottom={setShowScrollToBottom}
                    teachingTaskActive={teachingTaskActive}
                    editingQueueId={editingQueueId}
                    setEditingQueueId={setEditingQueueId}
                    editingQueueDraft={editingQueueDraft}
                    setEditingQueueDraft={setEditingQueueDraft}
                    attachments={attachments}
                    setAttachments={setAttachments}
                    replyTarget={replyTarget}
                    setReplyTarget={setReplyTarget}
                    dictating={dictating}
                    transcribing={transcribing}
                    dictationSeconds={dictationSeconds}
                    composerRef={composerRef}
                    chatScrollRef={chatScrollRef}
                    scrollInnerRef={scrollInnerRef}
                    bottomRef={bottomRef}
                    isNearBottomRef={isNearBottomRef}
                    suppressNextAutoScrollRef={suppressNextAutoScrollRef}
                    onSelectThread={(threadId) => setSelectedThreadId(threadId)}
                    onNewThread={handleNewThread}
                    onRenameThread={handleRenameThread}
                    onSetThreadHidden={handleSetThreadHidden}
                    onSetThreadPinned={handleSetThreadPinned}
                    onBranchThread={handleBranchThread}
                    onCompactThread={handleCompactThread}
                    onDeleteThread={handleDeleteThread}
                    onClearThread={handleClearThread}
                    onOpenAllPins={handleOpenAllPins}
                    onOpenEditAgentModal={(agent) => {
                      setEditingAgent(agent);
                      setAgentModalOpen(true);
                    }}
                    onOpenNewAgentModal={() => {
                      setEditingAgent(null);
                      setAgentModalOpen(true);
                    }}
                    onOpenBundleImport={() => {
                      setSettingsInitialServerSection("transfer");
                      setActivePage("server-settings");
                    }}
                    onUpdateAgent={handleUpdateAgent}
                    onOpenManageProviders={() => setProvidersModalOpen(true)}
                    onRefreshProviders={refreshProviders}
                    onAskSideQuestion={handleAskSideQuestion}
                    onLoadEarlierMessages={handleLoadEarlierMessages}
                    onResolveInteraction={(interactionId) =>
                      setPendingInteractions((prev) => prev.filter((item) => item.id !== interactionId))
                    }
                    onSaveQueueEdit={handleSaveQueueEdit}
                    onReorderQueue={handleReorderQueue}
                    onSteerQueueNow={handleSteerQueueNow}
                    onTeachTask={handleTeachTask}
                    onDismissTeachTask={handleDismissTeachTask}
                    onPickFiles={handlePickFiles}
                    onToggleDictation={handleVoiceDictation}
                    onSend={handleSend}
                    onMessageTogglePin={onMessageTogglePin}
                    onMessageReact={onMessageReact}
                    onMessageBranch={onMessageBranch}
                    onMessageSpeak={onMessageSpeak}
                    onMessageCopy={onMessageCopy}
                    onMessageQuoteReply={onMessageQuoteReply}
                    onMessageOpenWorkspaceFile={onMessageOpenWorkspaceFile}
                    onMessageOpenExternalLink={onMessageOpenExternalLink}
                    onMessageGenerativeUiAction={onMessageGenerativeUiAction}
                    onMessageOpenMediaLightbox={onMessageOpenMediaLightbox}
                    onMessageOpenAttachmentPreview={onMessageOpenMediaLightbox}
                    onMessageOpenContextMenu={onMessageOpenContextMenu}
                    onDismissSelectedAgentError={onDismissSelectedAgentError}
                    onMessageRetry={onMessageRetry}
                    onMessageEdit={onMessageEdit}
                    onMessageDelete={onMessageDelete}
                    threadCheckpoints={threadCheckpoints}
                    restoringCheckpointId={restoringCheckpointId}
                    onRestoreCheckpoint={handleRestoreCheckpoint}
                  />
                )}

                <ArtifactCanvasPanel
                  open={
                    activePage === "agents" &&
                    canvasOpen &&
                    (selectedAgent !== null || selectedChannel !== null)
                  }
                  agentId={
                    selectedChannel
                      ? (selectedChannel.ownerAgentId ?? selectedAgent?.id ?? null)
                      : (selectedAgent?.id ?? null)
                  }
                  threadId={selectedChannel ? null : selectedThreadId}
                  channelId={selectedChannel?.id ?? null}
                  artifacts={threadArtifacts}
                  selectedArtifactId={selectedArtifactId}
                  onSelectArtifact={setSelectedArtifactId}
                  onArtifactsChanged={refreshThreadArtifacts}
                  onSendPromptToChat={(prompt) => {
                    if (selectedChannel) {
                      void window.sapbot.sendChannelMessage({
                        channelId: selectedChannel.id,
                        content: prompt,
                        senderType: "user",
                        senderId: "owner",
                        senderName: personalSettings.profileDisplayName?.trim() || "Owner",
                        attachmentPaths: [],
                      });
                    } else {
                      void handleSendRef.current(prompt);
                    }
                  }}
                  onClose={() => setCanvasOpen(false)}
                />

                <RightInspector
                  activeServerId={activeServerId}
                  agent={selectedAgent}
                  allAgents={agents}
                  providers={providers}
                  accounts={providerAccounts}
                  usageSummary={usageSummary}
                  hiddenModels={serverSettings.hiddenModels}
                  browserProfiles={serverSettings.browserProfiles}
                  isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
                  platform={appInfo?.platform}
                  interfaceZoomPercent={personalSettings.interfaceSize}
                  open={
                    activePage === "agents" && !selectedChannel && inspectorOpen && selectedAgent !== null
                  }
                  collapsed={inspectorCollapsed}
                  sidebarCollapsed={sidebarCollapsed}
                  contextPercent={contextPercent}
                  overlayBlocked={anyModalOpen}
                  externalFileRequest={externalFileRequest}
                  externalBrowserRequest={externalBrowserRequest}
                  externalBrowserSlotRef={inspectorBrowserSlotRef}
                  forceBrowserPageNonce={forceBrowserPageNonce}
                  forceMemoryPageNonce={forceMemoryPageNonce}
                  onClose={onInspectorClose}
                  onToggleCollapse={onInspectorToggleCollapse}
                  onUpdateAgent={onStableUpdateAgent}
                  onDeleteAgent={onStableDeleteAgent}
                  onStartNewChat={onStableNewThread}
                  onClearHistory={onStableClearThread}
                  onOpenManageProviders={onOpenManageProviders}
                  onOpenUsage={onInspectorOpenUsage}
                  onRefreshProviders={onStableRefreshProviders}
                  liveVoiceMode={personalSettings.liveVoiceMode}
                  dictating={dictating}
                  onToggleDictation={onStableVoiceDictation}
                  onToggleLiveVoice={onInspectorToggleLiveVoice}
                  governanceDrafts={governanceDrafts}
                  onReviewGovernanceDraft={setReviewingGovernanceDraft}
                />
              </>
            )}
          </div>
        </div>

        {/* Obsidian Bottom Circle Dock Navigation */}
        <nav
          aria-label={t("Primary navigation", "Navigasi utama")}
          className="sapbot-obsidian-dock flex h-[62px] shrink-0 items-center justify-between gap-3 px-6 select-none"
        >
          <div className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight text-[color:var(--k3-text-primary)]">
            {activePage === "settings" || activePage === "server-settings"
              ? t("Settings · Theme & Bots", "Pengaturan · Tampilan & Bot")
              : activePage === "command-center"
                ? t("Command Center · Cockpit & Memory Graph", "Pusat Komando · Kokpit & Peta Memori")
                : activePage === "remote-desktop"
                  ? t("Remote Screen · Peek & Control", "Layar VPS · Intip & Kendali")
                  : activePage === "workflows"
                    ? t("DAG Workflows", "Alur Kerja DAG")
                    : activePage === "usage"
                      ? t("Usage & Costs", "Penggunaan & Biaya")
                      : activePage === "tasks"
                        ? t("Tasks & Queue", "Tugas & Antrean")
                        : activePage === "meetings"
                          ? t("Meetings & Transcripts", "Catatan Rapat & Transkrip")
                          : activePage === "library"
                            ? t("Library & Files", "Pustaka & SQLite")
                            : activePage === "routines" || activePage === "schedule"
                              ? t("Schedule & Routines", "Jadwal & Rutinitas")
                              : activePage === "marketplace"
                                ? t("Marketplace & Hub", "Pasar & Hub")
                                : selectedChannel
                                  ? selectedChannel.name
                                  : t("Main Chat", "Obrolan Utama")}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {(
              [
                {
                  id: "chat",
                  label: t("Chat", "Obrolan Utama"),
                  icon: MessageSquare,
                  active: activePage === "agents" && !selectedChannel,
                  onClick: () => {
                    setSelectedChannelId(null);
                    setActivePage("agents");
                  },
                },
                {
                  id: "channels",
                  label: t("Team Channels", "Kanal Tim"),
                  icon: Users,
                  active: activePage === "agents" && Boolean(selectedChannel),
                  onClick: handleOpenTeamChannels,
                },
                {
                  id: "command-center",
                  label: t("Command Center & Memory Graph", "Pusat Komando & Peta Memori"),
                  icon: Radar,
                  active: activePage === "command-center",
                  onClick: () => setActivePage("command-center"),
                },
                {
                  id: "tasks",
                  label: t("Tasks & Queue", "Tugas & Antrean"),
                  icon: ListChecks,
                  active: activePage === "tasks",
                  onClick: () => setActivePage("tasks"),
                },
                {
                  id: "routines",
                  label: t("Schedule & Routines", "Jadwal & Rutinitas"),
                  icon: CalendarClock,
                  active: activePage === "routines" || activePage === "schedule",
                  onClick: () => setActivePage("routines"),
                },
                {
                  id: "remote-desktop",
                  label: t("Remote Screen", "Layar VPS"),
                  icon: Monitor,
                  active: activePage === "remote-desktop",
                  onClick: () => setActivePage("remote-desktop"),
                },
              ] as const
            ).map((btn) => {
              const Icon = btn.icon;
              return (
                <K3Tooltip key={btn.id} content={btn.label} side="top">
                  <button
                    type="button"
                    onClick={btn.onClick}
                    aria-label={btn.label}
                    aria-current={btn.active ? "page" : undefined}
                    className={`sapbot-press relative flex h-9 w-9 items-center justify-center rounded-full border transition ${
                      btn.active
                        ? effectiveAppearance === "light"
                          ? "sapbot-solid-accent border-transparent text-white"
                          : "border-transparent text-[#090A0C]"
                        : "k3-cta-secondary text-[color:var(--k3-text-secondary)]"
                    }`}
                  >
                    {btn.active ? (
                      <motion.span
                        layoutId="sapbot-obsidian-dock-active"
                        transition={SAPBOT_FAST_SPRING}
                        className={`absolute inset-0 rounded-full border ${
                          effectiveAppearance === "light"
                            ? "border-[#111216] bg-[#111216]"
                            : "border-white bg-[#F4F5F7]"
                        }`}
                      />
                    ) : null}
                    <span className="relative z-10 flex items-center justify-center">
                      <Icon className="h-4 w-4" />
                    </span>
                  </button>
                </K3Tooltip>
              );
            })}

            {/* Streamlined Overflow Menu for Secondary Pages & Quick Tools */}
            <div ref={dockMoreRef} className="relative">
              <K3Tooltip content={t("More Pages & Tools", "Halaman & Alat Lainnya")} side="top">
                <button
                  type="button"
                  onClick={() => setDockMoreOpen((prev) => !prev)}
                  aria-label={t("More Pages & Tools", "Halaman & Alat Lainnya")}
                  aria-expanded={dockMoreOpen}
                  aria-haspopup="menu"
                  className={`sapbot-press relative flex h-9 w-9 items-center justify-center rounded-full border transition ${
                    activePage === "usage" ||
                    activePage === "workflows" ||
                    activePage === "meetings" ||
                    activePage === "library" ||
                    activePage === "marketplace"
                      ? effectiveAppearance === "light"
                        ? "sapbot-solid-accent border-[#111216] bg-[#111216] text-white"
                        : "border-white bg-[#F4F5F7] text-[#090A0C]"
                      : "k3-cta-secondary text-[color:var(--k3-text-secondary)]"
                  }`}
                >
                  <LayoutGrid className="h-4 w-4" />
                </button>
              </K3Tooltip>

              {dockMoreOpen && (
                <div
                  role="menu"
                  aria-label={t("More Pages & Tools", "Halaman & Alat Lainnya")}
                  className="k3-elevated absolute bottom-12 left-1/2 z-50 w-56 -translate-x-1/2 rounded-2xl p-1.5 shadow-2xl"
                >
                  {(
                    [
                      {
                        id: "usage" as const,
                        label: t("Usage & Costs", "Penggunaan & Biaya"),
                        icon: ChartArea,
                      },
                      {
                        id: "workflows" as const,
                        label: t("Visual DAG", "Alur Kerja DAG"),
                        icon: Waypoints,
                      },
                      {
                        id: "meetings" as const,
                        label: t("Meetings & Transcripts", "Catatan Rapat"),
                        icon: NotebookText,
                      },
                      {
                        id: "library" as const,
                        label: t("Library & SQLite", "Pustaka & SQLite"),
                        icon: FolderOpen,
                      },
                      {
                        id: "marketplace" as const,
                        label: t("Marketplace & Hub", "Marketplace & Hub"),
                        icon: Store,
                      },
                    ] as const
                  ).map((item) => {
                    const ItemIcon = item.icon;
                    const active = activePage === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setDockMoreOpen(false);
                          setActivePage(item.id);
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                          active
                            ? "sapbot-active-row font-semibold"
                            : "k3-row-hover text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                        }`}
                      >
                        <ItemIcon className="h-3.5 w-3.5 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      </button>
                    );
                  })}
                  <div className="my-1 border-t border-[var(--k3-border-subtle)]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDockMoreOpen(false);
                      onSidebarOpenHub("mcp");
                    }}
                    className="k3-row-hover flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs text-[color:var(--k3-text-primary)]"
                  >
                    <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--k3-status-safe)]" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("Automation, MCP & Vault", "Otomasi, MCP & Brankas")}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDockMoreOpen(false);
                      void handleCaptureAreaToComposer();
                    }}
                    className="k3-row-hover flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                  >
                    <Crosshair className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("Capture Area (Vision OCR)", "Tangkap Area (Vision OCR)")}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDockMoreOpen(false);
                      void window.sapbot.spotlightShow("ui", "meeting");
                    }}
                    className="k3-row-hover flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("Record Meeting Notes", "Rekam Catatan Rapat")}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <K3Tooltip
              content={t("Quick Spotlight", "Quick Spotlight")}
              shortcut={formatPlatformShortcut("⌘⇧Space")}
              side="top"
            >
              <button
                type="button"
                onClick={() => void window.sapbot.spotlightToggle("ui", "chat")}
                aria-label={t("Quick Spotlight", "Quick Spotlight")}
                className="k3-cta-secondary sapbot-press flex h-8 w-8 items-center justify-center rounded-full text-[color:var(--k3-text-secondary)] transition hover:text-sky-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
              </button>
            </K3Tooltip>
            <K3Tooltip
              content={
                effectiveAppearance === "light"
                  ? t("Switch to Dark Matte", "Ganti ke Mode Gelap Matte")
                  : t("Switch to Light Matte", "Ganti ke Mode Terang Matte")
              }
              side="top"
            >
              <button
                type="button"
                onClick={() =>
                  void handleUpdatePersonal({
                    appearanceMode: effectiveAppearance === "light" ? "dark" : "light",
                  })
                }
                aria-label={t("Toggle Dark or Light Mode", "Ganti Mode Gelap atau Terang")}
                className="k3-cta-secondary sapbot-press flex h-8 w-8 items-center justify-center rounded-full text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
              >
                {effectiveAppearance === "light" ? (
                  <Moon className="h-3.5 w-3.5" />
                ) : (
                  <Sun className="h-3.5 w-3.5" />
                )}
              </button>
            </K3Tooltip>
            <K3Tooltip content={t("Connect Phone", "Hubungkan Ponsel")} side="top">
              <button
                type="button"
                onClick={() => setPairModalOpen(true)}
                aria-label={t("Connect Phone", "Hubungkan Ponsel")}
                className="k3-cta-secondary flex h-8 w-8 items-center justify-center rounded-full text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
              >
                <QrCode className="h-3.5 w-3.5" />
              </button>
            </K3Tooltip>
            <K3Tooltip
              content={t("Settings", "Pengaturan")}
              shortcut={formatPlatformShortcut("⌘,")}
              side="top"
            >
              <button
                type="button"
                onClick={() => {
                  setSettingsInitialPersonalTab("general");
                  setSettingsInitialServerSection("general");
                  setActivePage(activePage === "settings" ? "agents" : "settings");
                }}
                aria-label={t("Settings", "Pengaturan")}
                className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                  activePage === "settings" || activePage === "server-settings"
                    ? effectiveAppearance === "light"
                      ? "sapbot-solid-accent border-[#111216] bg-[#111216] text-white"
                      : "border-white bg-[#F4F5F7] text-[#090A0C]"
                    : "k3-cta-secondary text-[color:var(--k3-text-secondary)]"
                }`}
              >
                <Settings className="h-4 w-4" />
              </button>
            </K3Tooltip>
            <button
              type="button"
              onClick={() => setServerSwitcherOpen(true)}
              title={
                remoteState && remoteState.activeServerId !== "local"
                  ? t("VPS Host & Server Switcher", "Host VPS & Pemilihan Server")
                  : t("Local Host & Server Switcher", "Host Lokal & Pemilihan Server")
              }
              className="k3-cta-secondary inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium transition"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  remoteState && remoteState.activeServerId !== "local"
                    ? remoteState.status === "connected"
                      ? "bg-[#2CE58B]"
                      : remoteState.status === "connecting" || remoteState.status === "reconnecting"
                        ? "bg-amber-400 animate-pulse"
                        : "bg-rose-400"
                    : bridgeInfo?.paused
                      ? "bg-amber-400"
                      : "bg-[#2CE58B]"
                }`}
              />
              <span className="max-w-[140px] truncate">
                {remoteState && remoteState.activeServerId !== "local"
                  ? remoteState.activeProfile?.name || serverSettings.computerName
                  : serverSettings.computerName}
              </span>
            </button>
          </div>
        </nav>

        <TurboWarningModal
          open={turboWarningModalOpen}
          scope="global"
          onCancel={() => setTurboWarningModalOpen(false)}
          onConfirm={() => {
            setTurboWarningModalOpen(false);
            void handleUpdateServer({
              globalTurboModeEnabled: true,
              globalTurboAcknowledgedAt: new Date().toISOString(),
            });
          }}
        />

        <AgentModal
          open={agentModalOpen}
          editingAgent={editingAgent}
          agents={agents}
          availability={providers}
          accounts={providerAccounts}
          isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
          defaultProviderId={serverSettings.defaultProviderId}
          defaultModel={serverSettings.defaultModel}
          defaultBotShape={personalSettings.defaultBotShape}
          defaultChatColor={
            effectiveAppearance === "light"
              ? (personalSettings.chatColorLight ?? personalSettings.chatColor ?? "#111216")
              : (personalSettings.chatColor ?? "#1E1F25")
          }
          onClose={() => setAgentModalOpen(false)}
          onCreated={(agent) => {
            setAgents((prev) => [...prev.filter((a) => a.id !== agent.id), agent]);
            setSelectedAgentId(agent.id);
            setSelectedThreadId(agent.activeThreadId ?? null);
          }}
          onUpdated={(agent) => {
            setAgents((prev) => prev.map((a) => (a.id === agent.id ? agent : a)));
          }}
          onDeleted={(agentId) => {
            const remaining = agentsRef.current.filter((a) => a.id !== agentId);
            setAgents(remaining);
            if (selectedAgentIdRef.current === agentId) {
              const fallback = remaining[0] ?? null;
              setSelectedAgentId(fallback?.id ?? null);
              setSelectedThreadId(fallback?.activeThreadId ?? null);
            }
          }}
          onRefreshProviders={refreshProviders}
          onOpenManageProviders={() => setProvidersModalOpen(true)}
        />

        <ProvidersModal
          open={providersModalOpen}
          availability={providers}
          credentials={credentials}
          accounts={providerAccounts}
          usageSummary={usageSummary}
          isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
          platform={appInfo?.platform}
          onClose={() => setProvidersModalOpen(false)}
          onRefresh={refreshProviders}
        />

        <PairPhoneModal
          open={pairModalOpen}
          bridgeInfo={bridgeInfo}
          onClose={() => setPairModalOpen(false)}
          onRotateToken={async (adminPin) => {
            const updated = await window.sapbot.rotateBridgeToken(adminPin);
            setBridgeInfo(updated);
          }}
          onTogglePaused={async (paused, adminPin) => {
            const updated = await window.sapbot.setBridgePaused(paused, adminPin);
            setBridgeInfo(updated);
          }}
          onInitOwnerAccount={handleInitOwnerAccount}
          onOpenSecuritySettings={() => {
            setSettingsInitialServerSection("security");
            setActivePage("server-settings");
          }}
        />

        <ServerSwitcherModal
          open={serverSwitcherOpen}
          localComputerName={serverSettings.computerName}
          bridgeInfo={bridgeInfo}
          remoteState={remoteState}
          profiles={remoteProfiles}
          onClose={() => setServerSwitcherOpen(false)}
          onServerChanged={reloadForServerSwitch}
          onOpenServerSettings={() => {
            setSettingsInitialServerSection("general");
            setActivePage("server-settings");
          }}
          onOpenRemoteDesktop={() => {
            setServerSwitcherOpen(false);
            setActivePage("remote-desktop");
          }}
        />

        <AutomationHubModal
          open={hubModalOpen}
          initialTab={hubInitialTab}
          agents={agents}
          channels={channels}
          providers={providers}
          activeThemeId={effectiveTheme?.id ?? activeThemeId}
          onThemeChange={(themeId) => {
            void handleSelectTheme(themeId);
          }}
          onRefreshAgents={async () => {
            setAgents(await window.sapbot.listAgents());
          }}
          onRefreshAutomationData={refreshAfterMutation}
          onClose={() => {
            setHubModalOpen(false);
          }}
        />

        <MotionDialog
          open={globalSearchOpen}
          onClose={() => setGlobalSearchOpen(false)}
          panelClassName="w-full max-w-xl"
          ariaLabel={t("Global Search", "Pencarian Global")}
        >
          <div className="k3-elevated w-full overflow-hidden rounded-2xl shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-[color:var(--k3-border-subtle)] px-4 py-3">
              <Search className="h-4 w-4 text-[color:var(--k3-text-secondary)]" />
              <input
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setGlobalSearchOpen(false);
                }}
                placeholder={t(
                  "Command Palette — search all agents, messages, memories, channels, meetings, or actions...",
                  "Palet Perintah — cari seluruh agen, pesan, memori, kanal, rapat, atau aksi cepat...",
                )}
                className="flex-1 bg-transparent text-sm text-[color:var(--k3-text-primary)] placeholder:text-[color:var(--k3-text-tertiary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(false)}
                className="rounded border border-[color:var(--k3-border-strong)] px-1.5 py-0.5 font-mono text-[10px] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
              >
                ESC
              </button>
            </div>

            <div className="max-h-96 space-y-3 overflow-y-auto p-3 text-xs">
              {agents.length > 0 && globalSearchQuery.trim().length >= 2 && (
                <>
                  <div>
                    <div className="flex items-center justify-between px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
                      <span>{t("Messages Across All Agents (FTS5)", "Pesan Lintas Semua Agen (FTS5)")}</span>
                      {ftsSearching && (
                        <span className="font-mono text-[10px] text-[color:var(--k3-text-secondary)]">
                          {t("searching...", "mencari...")}
                        </span>
                      )}
                    </div>
                    {ftsMessages.length > 0 ? (
                      <div className="space-y-1">
                        {ftsMessages.map((hit) => (
                          <button
                            key={`${hit.agentId}:${hit.messageId}`}
                            type="button"
                            onClick={() => {
                              setActivePage("agents");
                              setSelectedChannelId(null);
                              setSelectedAgentId(hit.agentId);
                              setSelectedThreadId(hit.threadId);
                              setSearchTarget({
                                scope: JSON.stringify([activeServerId, hit.agentId, hit.threadId]),
                                hit,
                              });
                              setGlobalSearchOpen(false);
                            }}
                            className="k3-row-hover flex w-full flex-col gap-0.5 rounded-xl px-3 py-2 text-left text-[color:var(--k3-text-primary)]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-[color:var(--k3-text-primary)]">
                                <span className="mr-1.5 rounded bg-[var(--k3-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                                  {hit.agentName}
                                </span>
                                {hit.threadTitle}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-[color:var(--k3-text-tertiary)]">
                                {hit.role}
                              </span>
                            </div>
                            <span className="line-clamp-2 text-[11px] text-[color:var(--k3-text-secondary)]">
                              {hit.snippet}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : !ftsSearching ? (
                      <div className="px-3 py-1 text-[11px] text-[color:var(--k3-text-tertiary)]">
                        {t("No matching messages.", "Tidak ada pesan yang cocok.")}
                      </div>
                    ) : null}
                  </div>

                  {ftsMemories.length > 0 && (
                    <div>
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
                        {t("Memories Across All Agents (FTS5)", "Memori Lintas Semua Agen (FTS5)")}
                      </div>
                      <div className="space-y-1">
                        {ftsMemories.map((mem) => (
                          <button
                            key={`${mem.agentId}:${mem.id}`}
                            type="button"
                            onClick={() => {
                              setActivePage("agents");
                              setSelectedChannelId(null);
                              setSelectedAgentId(mem.agentId);
                              setInspectorOpen(true);
                              setInspectorCollapsed(false);
                              setForceMemoryPageNonce((n) => n + 1);
                              setGlobalSearchOpen(false);
                            }}
                            className="k3-row-hover flex w-full flex-col gap-1 rounded-xl px-3 py-2 text-left text-[color:var(--k3-text-primary)]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="rounded bg-[var(--k3-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                                {mem.agentName}
                              </span>
                            </div>
                            <span className="line-clamp-2 text-[11px] text-[color:var(--k3-text-primary)]">
                              {mem.content}
                            </span>
                            {mem.tags.length > 0 && (
                              <span className="flex flex-wrap gap-1">
                                {mem.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded border border-[color:var(--k3-border-strong)] px-1 py-0.5 font-mono text-[9.5px] text-[color:var(--k3-text-secondary)]"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              <div>
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
                  {t("Quick Actions", "Aksi Cepat")}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {[
                    {
                      id: "action-new-agent",
                      label: t("+ Create New Agent", "+ Buat Agen Baru"),
                      keywords: "agent bot new create agen baru",
                      run: () => {
                        setEditingAgent(null);
                        setAgentModalOpen(true);
                      },
                    },
                    {
                      id: "action-kanban",
                      label: t("Open Projects & Kanban Board", "Buka Papan Proyek & Kanban"),
                      keywords: "kanban projects issues tasks board tiket proyek",
                      run: () => setActivePage("tasks"),
                    },
                    {
                      id: "action-command-center",
                      label: t(
                        "Open Command Center (Swarm · Eval · Multi-Host)",
                        "Buka Pusat Komando (Swarm · Eval · Multi-Host)",
                      ),
                      keywords: "command center swarm eval multi-host cockpit estop memory graph",
                      run: () => setActivePage("command-center"),
                    },
                    {
                      id: "action-meetings",
                      label: t("Open Meeting Notes & Recorder", "Buka Catatan & Perekam Rapat"),
                      keywords: "meetings audio record transcript rapat rekaman",
                      run: () => setActivePage("meetings"),
                    },
                    {
                      id: "action-knowledge-sync",
                      label: t(
                        "Knowledge Base RAG & Obsidian Sync",
                        "Knowledge Base RAG & Sinkronisasi Obsidian",
                      ),
                      keywords: "knowledge rag obsidian embeddings vector index memory memori",
                      run: () => {
                        setSettingsInitialServerSection("memory");
                        setActivePage("server-settings");
                      },
                    },
                    {
                      id: "action-notifications",
                      label: t("Notifications Inbox & Quiet Hours", "Kotak Notifikasi & Jam Tenang"),
                      keywords: "notifications alerts dnd quiet hours bell notifikasi jam tenang",
                      run: () => setNotificationsOpen(true),
                    },
                    {
                      id: "action-server-switcher",
                      label: t("Switch Host (Local Mac / VPS)", "Ganti Host (Mac Lokal / VPS)"),
                      keywords: "host server vps multi-host switcher remote",
                      run: () => setServerSwitcherOpen(true),
                    },
                  ]
                    .filter((act) => {
                      const q = globalSearchQuery.trim().toLowerCase();
                      return !q || act.label.toLowerCase().includes(q) || act.keywords.includes(q);
                    })
                    .map((act) => (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => {
                          act.run();
                          setGlobalSearchOpen(false);
                        }}
                        className="k3-surface k3-row-hover rounded-xl px-3 py-2 text-left font-medium text-emerald-300 hover:text-emerald-200"
                      >
                        {act.label}
                      </button>
                    ))}
                </div>
              </div>

              <div>
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
                  {t("Agents", "Agen")}
                </div>
                <div className="space-y-1">
                  {agents
                    .filter((a) => {
                      const q = globalSearchQuery.trim().toLowerCase();
                      return (
                        !q ||
                        a.name.toLowerCase().includes(q) ||
                        a.role.toLowerCase().includes(q) ||
                        a.model.toLowerCase().includes(q)
                      );
                    })
                    .map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setActivePage("agents");
                          setSelectedChannelId(null);
                          setSelectedAgentId(a.id);
                          setGlobalSearchOpen(false);
                        }}
                        className="k3-row-hover flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[color:var(--k3-text-primary)]"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <BotAvatar accent={a.accent} shape={a.avatarShape} color={a.chatColor} size={20} />
                          <span>{a.name}</span>
                        </span>
                        <span className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                          {a.providerId} • {a.model}
                        </span>
                      </button>
                    ))}
                </div>
              </div>

              {channels.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
                    {t("Shared Channels", "Channel Bersama")}
                  </div>
                  <div className="space-y-1">
                    {channels
                      .filter((c) => {
                        const q = globalSearchQuery.trim().toLowerCase();
                        return !q || c.name.toLowerCase().includes(q);
                      })
                      .map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setActivePage("agents");
                            setSelectedChannelId(c.id);
                            setGlobalSearchOpen(false);
                          }}
                          className="k3-row-hover flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[color:var(--k3-text-primary)]"
                        >
                          <span className="flex items-center gap-2 font-medium">
                            <ChannelLogo
                              channelId={c.id}
                              channelName={c.name}
                              size={18}
                              memberColors={agents
                                .filter((a) => c.memberAgentIds.includes(a.id))
                                .map((a) => a.chatColor || ACCENT_HEX[a.accent] || "#71717A")}
                            />
                            <span>{c.name}</span>
                          </span>
                          <span className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                            {c.memberAgentIds.length} {t("members", "anggota")}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              <div>
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
                  {t("Pages & Settings", "Halaman & Pengaturan")}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      {
                        id: "agents" as RailPageId,
                        label: t("Agents & Chats Workspace", "Ruang Kerja Agen & Obrolan"),
                      },
                      {
                        id: "command-center" as RailPageId,
                        label: t("Command Center & Memory Graph", "Pusat Komando & Peta Memori"),
                      },
                      {
                        id: "routines" as RailPageId,
                        label: t("Routines & Schedules", "Rutinitas & Jadwal"),
                      },
                      {
                        id: "workflows" as RailPageId,
                        label: t("Workflows & Pipelines", "Alur Kerja & Pipeline"),
                      },
                      {
                        id: "tasks" as RailPageId,
                        label: t("Queued & Background Tasks", "Tugas Antrean & Latar Belakang"),
                      },
                      {
                        id: "meetings" as RailPageId,
                        label: t("Meetings & Transcripts", "Catatan Rapat & Transkrip"),
                      },
                      {
                        id: "usage" as RailPageId,
                        label: t("Usage, Tokens & Telemetry", "Penggunaan, Token & Telemetri"),
                      },
                      {
                        id: "library" as RailPageId,
                        label: t("Library & Shared KV", "Pustaka & KV Bersama"),
                      },
                      {
                        id: "remote-desktop" as RailPageId,
                        label: t("Remote Screen (Peek & Control)", "Layar VPS (Intip & Kendali)"),
                      },
                      {
                        id: "marketplace" as RailPageId,
                        label: t("Agents, Apps & Skills Marketplace", "Marketplace Agen, Aplikasi & Skill"),
                      },
                      {
                        id: "settings" as RailPageId,
                        label: t("Personal Settings & Themes", "Pengaturan Pribadi & Tema"),
                      },
                      {
                        id: "server-settings" as RailPageId,
                        label: t("Computer / Server Settings", "Pengaturan Komputer / Server"),
                      },
                    ] as const
                  )
                    .filter((item) => {
                      const q = globalSearchQuery.trim().toLowerCase();
                      return !q || item.label.toLowerCase().includes(q);
                    })
                    .map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActivePage(item.id);
                          setGlobalSearchOpen(false);
                        }}
                        className="k3-surface k3-row-hover rounded-xl px-3 py-2 text-left text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                      >
                        {item.label}
                      </button>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </MotionDialog>

        <AttachmentPreviewModal
          attachment={previewAttachment}
          initialText={previewAttachmentMeta?.initialText}
          initialTruncated={previewAttachmentMeta?.initialTruncated}
          displayPath={previewAttachmentMeta?.displayPath}
          isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
          onOpenWorkspaceFile={onMessageOpenWorkspaceFile}
          onClose={() => {
            setPreviewAttachment(null);
            setPreviewAttachmentMeta(null);
          }}
        />

        <MotionDialog
          open={allPinsOpen}
          onClose={() => setAllPinsOpen(false)}
          panelClassName="w-full max-w-lg"
          ariaLabel={t("All Pinned Messages", "Semua Pesan Disematkan")}
        >
          <div className="k3-elevated w-full rounded-2xl p-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-[color:var(--k3-border-subtle)] pb-2.5">
              <div className="flex items-center gap-2 font-semibold text-[color:var(--k3-text-primary)]">
                <Pin className="h-4 w-4 text-amber-400" />
                <span>{t("All Pinned Messages", "Semua Pesan Disematkan")}</span>
              </div>
              <button
                type="button"
                aria-label={t("Close pinned messages", "Tutup pesan disematkan")}
                onClick={() => setAllPinsOpen(false)}
                className="k3-row-hover sapbot-press rounded-lg p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
              {allPinsList.length === 0 ? (
                <p className="py-8 text-center text-[color:var(--k3-text-tertiary)]">
                  {t(
                    "No pinned messages across threads yet.",
                    "Belum ada pesan disematkan di utas mana pun.",
                  )}
                </p>
              ) : (
                allPinsList.map((pin) => (
                  <button
                    key={pin.id}
                    type="button"
                    onClick={() => {
                      setSelectedThreadId(pin.threadId);
                      setAllPinsOpen(false);
                    }}
                    className="k3-surface k3-row-hover sapbot-press block w-full rounded-xl p-3 text-left transition"
                  >
                    <div className="mb-1 flex items-center justify-between text-[10px] text-amber-300">
                      <span className="font-semibold">{pin.threadTitle}</span>
                      <span className="inline-flex items-center gap-1 text-[color:var(--k3-text-secondary)]">
                        <ExternalLink className="h-3 w-3" />
                        {t("Jump to thread", "Buka utas")}
                      </span>
                    </div>
                    <div className="line-clamp-3 whitespace-pre-wrap text-[color:var(--k3-text-primary)]">
                      {pin.content}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </MotionDialog>

        {contextMenuState &&
          (() => {
            const zoomFactor = Math.max(0.5, (Number(personalSettings.interfaceSize) || 100) / 100);
            const clampedLeft = Math.max(
              8,
              Math.min(contextMenuState.x / zoomFactor, window.innerWidth / zoomFactor - 208),
            );
            const clampedTop = Math.max(
              8,
              Math.min(contextMenuState.y / zoomFactor, window.innerHeight / zoomFactor - 248),
            );
            return (
              <>
                <button
                  type="button"
                  aria-label={t("Close context menu", "Tutup menu konteks")}
                  onClick={() => setContextMenuState(null)}
                  className="fixed inset-0 z-40 cursor-default"
                />
                <div
                  style={{ left: clampedLeft, top: clampedTop }}
                  className="k3-elevated fixed z-50 w-48 rounded-xl p-1.5 text-xs shadow-2xl"
                >
                  {contextMenuState.message.content && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(contextMenuState.message.content)
                          .catch(() => setBannerError(t("Failed to copy message.", "Gagal menyalin pesan.")));
                        setContextMenuState(null);
                      }}
                      className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
                    >
                      <Copy className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                      <span>{t("Copy markdown", "Salin markdown")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void handleTogglePin(contextMenuState.message.id);
                      setContextMenuState(null);
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
                  >
                    <Pin className="h-3.5 w-3.5 text-amber-400" />
                    <span>
                      {contextMenuState.message.pinned
                        ? t("Unpin message", "Lepas sematan")
                        : t("Pin message", "Sematkan pesan")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleBranchThread(contextMenuState.message.id);
                      setContextMenuState(null);
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
                  >
                    <GitBranch className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                    <span>{t("Branch thread here", "Cabangkan utas di sini")}</span>
                  </button>
                  {contextMenuState.message.content && (
                    <button
                      type="button"
                      onClick={() => {
                        void speakWithSafeFallback(window.sapbot, contextMenuState.message.content, {
                          language: personalSettings.language,
                          speechSpeed: personalSettings.speechSpeed,
                        })
                          .then((res) => {
                            if (!res.ok && res.error) {
                              setBannerError(res.error);
                            }
                          })
                          .catch((err) =>
                            setBannerError(
                              err instanceof Error
                                ? err.message
                                : t("Voice playback failed.", "Pemutaran suara gagal."),
                            ),
                          );
                        setContextMenuState(null);
                      }}
                      className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{t("Speak aloud", "Bacakan lantang")}</span>
                    </button>
                  )}
                  <div className="my-1 border-t border-[color:var(--k3-border-subtle)]" />
                  {confirmContextDelete ? (
                    <div className="flex items-center gap-1 px-1 py-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          void handleDeleteMessage(contextMenuState.message.id);
                          setContextMenuState(null);
                        }}
                        className="flex-1 rounded-lg bg-rose-500/20 px-2 py-1 text-left font-semibold text-rose-200 hover:bg-rose-500/30"
                      >
                        {t("Confirm delete", "Yakin hapus")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmContextDelete(false)}
                        className="k3-row-hover rounded-lg px-2 py-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmContextDelete(true)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t("Delete message", "Hapus pesan")}</span>
                    </button>
                  )}
                </div>
              </>
            );
          })()}

        {showOnboarding && appInfo && (
          <FirstRunFlow
            platform={appInfo.platform}
            hasAgents={agents.length > 0}
            bridgeInfo={bridgeInfo}
            personalSettings={personalSettings}
            providers={providers}
            credentials={credentials}
            initialProviderId={selectedAgent?.providerId ?? serverSettings.defaultProviderId ?? "claude"}
            initialModel={selectedAgent?.model ?? serverSettings.defaultModel ?? ""}
            hiddenModels={serverSettings.hiddenModels}
            onRefreshProviders={refreshProviders}
            onSaveCredential={async (input) => {
              await window.sapbot.saveCredential(input);
              await refreshProviders(true);
            }}
            onInstallCli={async (providerId) => {
              const res = await window.sapbot.installCli(providerId);
              await refreshProviders(true);
              return {
                ok: res.ok,
                message: res.output || (res.ok ? "CLI installed." : "Failed to install CLI."),
              };
            }}
            onSignInProvider={(id, mode) => window.sapbot.signInProvider(id, mode)}
            onInitOwnerAccount={handleInitOwnerAccount}
            onSetBridgeAdminPin={async (pin, ownerPassword, currentPin) => {
              const updated = await window.sapbot.setBridgeAdminPin(pin, ownerPassword, currentPin);
              setBridgeInfo(updated);
            }}
            onUpdatePersonal={handleUpdatePersonal}
            onApplyDefaultModel={async (providerId, model) => {
              await handleUpdateServer({
                defaultProviderId: providerId,
                ...(model ? { defaultModel: model } : {}),
              });
              const target = selectedAgent ?? agents[0];
              if (target) await handleUpdateAgent({ id: target.id, providerId, model });
            }}
            onCreateAgent={async (input) => {
              const created = await window.sapbot.createAgent(input);
              setAgents((prev) => [...prev.filter((a) => a.id !== created.id), created]);
              setSelectedAgentId(created.id);
              setSelectedThreadId(created.activeThreadId ?? null);
            }}
            onOpenBundleImport={() => {
              setSettingsInitialServerSection("transfer");
              setActivePage("server-settings");
            }}
            onEnableComputerUse={async (enabled) => {
              await window.sapbot.setComputerUseEnabled(enabled);
            }}
            onServerConnected={reloadForServerSwitch}
          />
        )}

        <GovernanceDraftReviewModal
          draft={activeReviewGovernanceDraft}
          adminPinConfigured={Boolean(bridgeInfo?.adminPinConfigured)}
          targetId={activeServerId}
          onClose={() => setReviewingGovernanceDraft(null)}
          onConfigureAdminPin={() => {
            setReviewingGovernanceDraft(null);
            setSettingsInitialServerSection("security");
            setActivePage("server-settings");
          }}
          onResolved={({ draft, agent }) => {
            setGovernanceDrafts((prev) => [draft, ...prev.filter((item) => item.id !== draft.id)]);
            if (agent) {
              setAgents((prev) => prev.map((item) => (item.id === agent.id ? agent : item)));
            }
            setReviewingGovernanceDraft(null);
          }}
        />

        <AdminPinUnlockModal
          request={adminPinPromptState?.request ?? null}
          onResolve={(result) => {
            const current = adminPinPromptState;
            setAdminPinPromptState(null);
            current?.resolve(result);
          }}
        />
      </div>
    </I18nProvider>
  );
}
