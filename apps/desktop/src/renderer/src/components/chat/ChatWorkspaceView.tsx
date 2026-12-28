import {
  type Agent,
  type AgentGovernanceDraft,
  type AttachmentRef,
  type Channel,
  type InteractionRequest,
  type Message,
  type PersonalSettings,
  type ProviderAccount,
  type ProviderAvailability,
  type QueueItem,
  type ReasoningEffort,
  resolveEffectivePermissionDetails,
  type Thread,
  type TurnCheckpoint,
  type UpdateAgentInput,
} from "@sapbot/contracts";
import {
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  Edit3,
  Eraser,
  EyeOff,
  FileText,
  GitBranch,
  HelpCircle,
  Lock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelRight,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  type Dispatch,
  type DragEvent,
  type MutableRefObject,
  memo,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { providerGuidance } from "../../../../shared/chat-recovery.js";
import {
  createChatAutoScrollState,
  handleScrollUpdate,
  handleUserScrollIntentUp,
  handleUserWheelUp,
  markProgrammaticSnap,
} from "../../../../shared/chat-scroll-state.js";
import { createRafScrollScheduler } from "../../../../shared/composer-perf.js";
import { partitionAgentChatInteractions } from "../../../../shared/interaction-ux.js";
import {
  computeThreadVirtualWindow,
  resolveChatThinkingAndQueueState,
  THREAD_VIRTUALIZATION_THRESHOLD,
} from "../../../../shared/streaming-markdown.js";
import { useI18n } from "../../i18n.js";
import { ACCENT_HEX, BotAvatar } from "../BotAvatar.js";
import { ChatComposer, type ChatComposerHandle, type ReplyQuoteTarget } from "../ChatComposer.js";
import type { GenerativeUiActionHandler } from "../GenerativeUiBlock.js";
import { InteractionCards } from "../InteractionCards.js";
import { MarkdownBody } from "../MarkdownBody.js";
import { MotionDialog, MotionReveal, SAPBOT_FAST_SPRING } from "../MotionPrimitives.js";
import { ProviderModelPicker } from "../ProviderModelPicker.js";
import { SapBotMark } from "../SapBotMark.js";
import { ThreadTabsBar } from "../ThreadTabsBar.js";
import { MemoizedMessageCard, StreamingElapsedBadge } from "./MessageCard.js";

export interface ChatWorkspaceViewProps {
  selectedAgent: Agent | null;
  agents: Agent[];
  channels?: Channel[];
  onSelectChannel?: (channelId: string) => void;
  threads: Thread[];
  focusedMessageId?: string;
  onExitSearch: () => void;
  serverId: string;
  retryNotice: React.ReactNode;
  selectedThreadId: string | null;
  selectedThread: Thread | null;
  visibleMessages: Message[];
  hasEarlierMessages: boolean;
  loadingEarlier: boolean;
  loadingThreadMessages: boolean;
  isSendingMessage?: boolean;
  queueItems: QueueItem[];
  pendingInteractions: InteractionRequest[];
  governanceDrafts?: AgentGovernanceDraft[];
  providers: ProviderAvailability[];
  providerAccounts: ProviderAccount[];
  hiddenModels: string[];
  personalSettings: PersonalSettings;
  isRemote?: boolean;
  globalTurboEnabled?: boolean;
  effectiveChatBubbleColor: string;
  logoAccentHex: string;
  contextPercent: number;

  headerMenuOpen: boolean;
  setHeaderMenuOpen: Dispatch<SetStateAction<boolean>>;
  headerSearchOpen: boolean;
  setHeaderSearchOpen: Dispatch<SetStateAction<boolean>>;
  chatSearchQuery: string;
  setChatSearchQuery: Dispatch<SetStateAction<string>>;
  pinnedOnlyFilter: boolean;
  setPinnedOnlyFilter: Dispatch<SetStateAction<boolean>>;
  modelBarOpen: boolean;
  setModelBarOpen: Dispatch<SetStateAction<boolean>>;
  sideQuestionOpen: boolean;
  setSideQuestionOpen: Dispatch<SetStateAction<boolean>>;
  sideQuestionPrompt: string;
  setSideQuestionPrompt: Dispatch<SetStateAction<string>>;
  sideQuestionAnswer: string | null;
  sideQuestionLoading: boolean;
  inspectorOpen: boolean;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
  canvasOpen?: boolean;
  setCanvasOpen?: Dispatch<SetStateAction<boolean>>;
  artifactsCount?: number;
  confirmClearThread: boolean;
  setConfirmClearThread: Dispatch<SetStateAction<boolean>>;
  showScrollToBottom: boolean;
  setShowScrollToBottom: Dispatch<SetStateAction<boolean>>;
  teachingTaskActive: boolean;

  editingQueueId: string | null;
  setEditingQueueId: Dispatch<SetStateAction<string | null>>;
  editingQueueDraft: string;
  setEditingQueueDraft: Dispatch<SetStateAction<string>>;

  attachments: AttachmentRef[];
  setAttachments: Dispatch<SetStateAction<AttachmentRef[]>>;
  replyTarget: ReplyQuoteTarget | null;
  setReplyTarget: Dispatch<SetStateAction<ReplyQuoteTarget | null>>;
  dictating: boolean;
  transcribing: boolean;
  dictationSeconds: number;

  composerRef: MutableRefObject<ChatComposerHandle | null>;
  chatScrollRef: MutableRefObject<HTMLDivElement | null>;
  scrollInnerRef: MutableRefObject<HTMLDivElement | null>;
  bottomRef: MutableRefObject<HTMLDivElement | null>;
  isNearBottomRef: MutableRefObject<boolean>;
  suppressNextAutoScrollRef?: MutableRefObject<boolean>;

  onSelectThread: (threadId: string) => void;
  onNewThread: () => Promise<void>;
  onRenameThread: (threadId: string, title: string) => Promise<void>;
  onSetThreadHidden: (threadId: string, hidden: boolean) => Promise<void>;
  onSetThreadPinned: (threadId: string, pinned: boolean) => Promise<void>;
  onBranchThread: (fromMessageId?: string, threadId?: string) => Promise<void>;
  onCompactThread: (threadId?: string) => Promise<void>;
  onDeleteThread: (threadId?: string) => Promise<void>;
  onClearThread: () => Promise<void>;
  onOpenAllPins: () => Promise<void>;
  onOpenEditAgentModal: (agent: Agent) => void;
  onOpenNewAgentModal: () => void;
  onOpenBundleImport?: () => void;
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onOpenManageProviders: () => void;
  onRefreshProviders: (forceRefresh?: boolean) => Promise<void>;
  onAskSideQuestion: () => Promise<void>;
  onLoadEarlierMessages: () => Promise<void>;
  onResolveInteraction: (interactionId: string) => void;
  onReviewGovernanceDraft?: (draft: AgentGovernanceDraft) => void;
  onSaveQueueEdit: (itemId: string) => Promise<void>;
  onReorderQueue: (itemId: string, direction: "up" | "down") => Promise<void>;
  onSteerQueueNow: (itemId: string) => Promise<void>;
  onTeachTask: () => Promise<void>;
  onDismissTeachTask: () => Promise<void>;
  onPickFiles: () => Promise<void>;
  onToggleDictation: () => void;
  onSend: (rawDraft: string, options?: { fromLiveVoice?: boolean }) => Promise<boolean>;

  onMessageTogglePin: (messageId: string) => void;
  onMessageReact: (messageId: string, emoji: string) => void;
  onMessageBranch: (messageId: string) => void;
  onMessageSpeak: (text: string) => void;
  onMessageCopy: (text: string) => void;
  onMessageQuoteReply: (target: ReplyQuoteTarget) => void;
  onMessageOpenWorkspaceFile: (relativePath: string, fallbackPaths?: string[]) => void;
  onMessageOpenExternalLink: (url: string) => void;
  onMessageGenerativeUiAction?: GenerativeUiActionHandler;
  onMessageOpenMediaLightbox: (att: AttachmentRef) => void;
  onMessageOpenAttachmentPreview?: (att: AttachmentRef) => void;
  onMessageOpenContextMenu: (message: Message, x: number, y: number) => void;
  onDismissSelectedAgentError: () => void;
  onMessageRetry: (message: Message) => void;
  onMessageEdit: (message: Message) => void;
  onMessageDelete: (messageId: string) => void;
  threadCheckpoints?: Record<string, TurnCheckpoint>;
  restoringCheckpointId?: string | null;
  onRestoreCheckpoint?: (checkpoint: TurnCheckpoint, tree: string) => void | Promise<void>;
}

export const ChatWorkspaceView = memo(function ChatWorkspaceView({
  selectedAgent,
  agents,
  channels = [],
  onSelectChannel,
  threads,
  focusedMessageId,
  onExitSearch,
  serverId,
  retryNotice,
  selectedThreadId,
  selectedThread,
  visibleMessages,
  hasEarlierMessages,
  loadingEarlier,
  loadingThreadMessages,
  isSendingMessage = false,
  queueItems,
  pendingInteractions,
  governanceDrafts = [],
  providers,
  providerAccounts,
  hiddenModels,
  personalSettings,
  isRemote = false,
  globalTurboEnabled = false,
  effectiveChatBubbleColor,
  logoAccentHex,
  contextPercent,
  headerMenuOpen,
  setHeaderMenuOpen,
  headerSearchOpen,
  setHeaderSearchOpen,
  chatSearchQuery,
  setChatSearchQuery,
  pinnedOnlyFilter,
  setPinnedOnlyFilter,
  modelBarOpen,
  setModelBarOpen,
  sideQuestionOpen,
  setSideQuestionOpen,
  sideQuestionPrompt,
  setSideQuestionPrompt,
  sideQuestionAnswer,
  sideQuestionLoading,
  inspectorOpen,
  setInspectorOpen,
  canvasOpen = false,
  setCanvasOpen,
  artifactsCount = 0,
  confirmClearThread,
  setConfirmClearThread,
  showScrollToBottom,
  setShowScrollToBottom,
  teachingTaskActive,
  editingQueueId,
  setEditingQueueId,
  editingQueueDraft,
  setEditingQueueDraft,
  attachments,
  setAttachments,
  replyTarget,
  setReplyTarget,
  dictating,
  transcribing,
  dictationSeconds,
  composerRef,
  chatScrollRef,
  scrollInnerRef,
  bottomRef,
  isNearBottomRef,
  suppressNextAutoScrollRef,
  onSelectThread,
  onNewThread,
  onRenameThread,
  onSetThreadHidden,
  onSetThreadPinned,
  onBranchThread,
  onCompactThread,
  onDeleteThread,
  onClearThread,
  onOpenAllPins,
  onOpenEditAgentModal,
  onOpenNewAgentModal,
  onOpenBundleImport,
  onUpdateAgent,
  onOpenManageProviders,
  onRefreshProviders,
  onAskSideQuestion,
  onLoadEarlierMessages,
  onResolveInteraction,
  onReviewGovernanceDraft,
  onSaveQueueEdit,
  onReorderQueue,
  onSteerQueueNow,
  onTeachTask,
  onDismissTeachTask,
  onPickFiles,
  onToggleDictation,
  onSend,
  onMessageTogglePin,
  onMessageReact,
  onMessageBranch,
  onMessageSpeak,
  onMessageCopy,
  onMessageQuoteReply,
  onMessageOpenWorkspaceFile,
  onMessageOpenExternalLink,
  onMessageGenerativeUiAction,
  onMessageOpenMediaLightbox,
  onMessageOpenAttachmentPreview,
  onMessageOpenContextMenu,
  onDismissSelectedAgentError,
  onMessageRetry,
  onMessageEdit,
  onMessageDelete,
  threadCheckpoints,
  restoringCheckpointId = null,
  onRestoreCheckpoint,
}: ChatWorkspaceViewProps) {
  const { t } = useI18n();
  const scrollStateRef = useRef(createChatAutoScrollState(true));
  const touchStartYRef = useRef<number | null>(null);
  const activeAgentId = selectedAgent?.id ?? null;
  const agentProvider = providers.find((item) => item.id === selectedAgent?.providerId);
  const guidance =
    selectedAgent && providers.length
      ? providerGuidance(agentProvider, selectedAgent.providerId, selectedAgent.model, t)
      : null;
  const isLocalProvider = selectedAgent?.providerId === "ollama" || selectedAgent?.providerId === "lmstudio";
  const hiddenThreads = threads.filter((th) => th.isHidden);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [confirmDeleteThreadInMenu, setConfirmDeleteThreadInMenu] = useState(false);
  const [renameThreadModalOpen, setRenameThreadModalOpen] = useState(false);
  const [renameThreadDraft, setRenameThreadDraft] = useState("");
  const [compactedSummaryModalOpen, setCompactedSummaryModalOpen] = useState(false);
  const [copiedSideAnswer, setCopiedSideAnswer] = useState(false);
  const [copiedCompactedSummary, setCopiedCompactedSummary] = useState(false);
  const rowHeightsRef = useRef<Map<string, number>>(new Map());
  const virtualScrollStateRef = useRef({ scrollTop: 0, viewportHeight: 900 });
  const virtualLastWindowRef = useRef({ startIndex: 0, endIndex: 0 });
  const virtualRafRef = useRef<number | null>(null);
  const [, setVirtualRenderTick] = useState(0);
  const { queuedPrompts, showPreStreamThinking } = resolveChatThinkingAndQueueState({
    queueItems,
    visibleMessages,
    hasSelectedAgent: Boolean(selectedAgent),
    agentStatus: selectedAgent?.status,
    selectedThreadId,
    isSendingMessage,
    isFilteredOrLoading: Boolean(chatSearchQuery || pinnedOnlyFilter || loadingThreadMessages),
  });
  const scrollSchedulerRef = useRef<ReturnType<typeof createRafScrollScheduler> | null>(null);
  if (!scrollSchedulerRef.current) {
    scrollSchedulerRef.current = createRafScrollScheduler();
  }

  useEffect(() => {
    const scheduler = scrollSchedulerRef.current;
    return () => {
      scheduler?.cancel();
      if (virtualRafRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(virtualRafRef.current);
        virtualRafRef.current = null;
      }
    };
  }, []);

  const currentVirtualWindow =
    visibleMessages.length > THREAD_VIRTUALIZATION_THRESHOLD
      ? computeThreadVirtualWindow({
          itemCount: visibleMessages.length,
          heights: visibleMessages.map((msg) => rowHeightsRef.current.get(msg.id) ?? 180),
          scrollTop: virtualScrollStateRef.current.scrollTop,
          viewportHeight: virtualScrollStateRef.current.viewportHeight,
        })
      : {
          virtualized: false,
          startIndex: 0,
          endIndex: visibleMessages.length,
          topSpacerPx: 0,
          bottomSpacerPx: 0,
          totalHeightPx: 0,
        };
  virtualLastWindowRef.current = {
    startIndex: currentVirtualWindow.startIndex,
    endIndex: currentVirtualWindow.endIndex,
  };

  const scheduleVirtualCheck = () => {
    if (visibleMessages.length <= THREAD_VIRTUALIZATION_THRESHOLD) return;
    if (virtualRafRef.current !== null || typeof requestAnimationFrame !== "function") return;
    virtualRafRef.current = requestAnimationFrame(() => {
      virtualRafRef.current = null;
      const next = computeThreadVirtualWindow({
        itemCount: visibleMessages.length,
        heights: visibleMessages.map((msg) => rowHeightsRef.current.get(msg.id) ?? 180),
        scrollTop: virtualScrollStateRef.current.scrollTop,
        viewportHeight: virtualScrollStateRef.current.viewportHeight,
      });
      if (
        next.startIndex !== virtualLastWindowRef.current.startIndex ||
        next.endIndex !== virtualLastWindowRef.current.endIndex
      ) {
        setVirtualRenderTick((t) => (t + 1) % 100000);
      }
    });
  };

  const snapChatToBottom = () => {
    const scroller = chatScrollRef.current;
    if (!scroller) return;
    markProgrammaticSnap(scrollStateRef.current, {
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
    });
    isNearBottomRef.current = true;
    scroller.scrollTop = scroller.scrollHeight;
    scrollStateRef.current.lastScrollTop = scroller.scrollTop;
  };

  const scheduleSnapToBottom = () => {
    const scroller = chatScrollRef.current;
    if (!scroller || !scrollStateRef.current.pinnedToBottom) return;
    scrollSchedulerRef.current?.schedule(scroller, (nextTop) => {
      if (!scrollStateRef.current.pinnedToBottom) return;
      markProgrammaticSnap(scrollStateRef.current, {
        scrollTop: nextTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      });
      scrollStateRef.current.lastScrollTop = nextTop;
      isNearBottomRef.current = true;
    });
  };

  const pinAndSnapToBottom = () => {
    scrollStateRef.current.pinnedToBottom = true;
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    snapChatToBottom();
    scheduleSnapToBottom();
  };

  useLayoutEffect(() => {
    rowHeightsRef.current.clear();
    scrollStateRef.current = createChatAutoScrollState(true);
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    snapChatToBottom();
    scheduleSnapToBottom();
  }, [activeAgentId, selectedThreadId]);

  useLayoutEffect(() => {
    if (!focusedMessageId) return;
    const target = chatScrollRef.current?.querySelector<HTMLElement>(
      '[aria-current="true"][data-message-id]',
    );
    if (!target) return;
    handleUserScrollIntentUp(scrollStateRef.current);
    isNearBottomRef.current = false;
    target.scrollIntoView({ block: "center" });
  }, [focusedMessageId, chatScrollRef, isNearBottomRef]);
  useLayoutEffect(() => {
    if (suppressNextAutoScrollRef?.current) {
      suppressNextAutoScrollRef.current = false;
      const scroller = chatScrollRef.current;
      if (scroller) {
        scrollStateRef.current.lastScrollTop = scroller.scrollTop;
        scrollStateRef.current.lastScrollHeight = scroller.scrollHeight;
      }
      return;
    }
    if (loadingEarlier || !scrollStateRef.current.pinnedToBottom) return;
    scheduleSnapToBottom();
  }, [loadingThreadMessages, visibleMessages.length, loadingEarlier]);

  useEffect(() => {
    const inner = scrollInnerRef.current;
    const scroller = chatScrollRef.current;
    if ((!inner && !scroller) || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (suppressNextAutoScrollRef?.current) {
        suppressNextAutoScrollRef.current = false;
        if (scroller) {
          scrollStateRef.current.lastScrollTop = scroller.scrollTop;
          scrollStateRef.current.lastScrollHeight = scroller.scrollHeight;
        }
        return;
      }
      if (!scrollStateRef.current.pinnedToBottom || loadingEarlier) return;
      scheduleSnapToBottom();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "PageUp" && e.key !== "Home") return;
      const target = e.target as HTMLElement | null;
      if (!target || !chatScrollRef.current?.contains(target)) return;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      handleUserScrollIntentUp(scrollStateRef.current);
      isNearBottomRef.current = false;
      scrollSchedulerRef.current?.cancel();
    };
    window.addEventListener("keydown", onKeyDown);
    if (inner) observer.observe(inner);
    if (scroller) observer.observe(scroller);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      observer.disconnect();
    };
  }, [activeAgentId, selectedThreadId, loadingEarlier]);

  return (
    <main
      onDragEnter={(e: DragEvent<HTMLElement>) => {
        if (!selectedAgent || !Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
        e.preventDefault();
        setIsDraggingFiles(true);
      }}
      onDragOver={(e: DragEvent<HTMLElement>) => {
        if (!selectedAgent || !Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!isDraggingFiles) setIsDraggingFiles(true);
      }}
      onDragLeave={(e: DragEvent<HTMLElement>) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDraggingFiles(false);
      }}
      onDrop={(e: DragEvent<HTMLElement>) => {
        if (!selectedAgent) return;
        const files = Array.from(e.dataTransfer?.files ?? []);
        if (files.length === 0 && !isDraggingFiles) return;
        e.preventDefault();
        setIsDraggingFiles(false);
        if (files.length > 0) {
          void composerRef.current?.dropFiles(files);
        }
      }}
      className="k3-pane relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px]"
    >
      {isDraggingFiles && selectedAgent && (
        <div className="k3-pane pointer-events-none absolute inset-4 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-emerald-500/80 px-6 text-center shadow-2xl">
          <div className="flex flex-col items-center gap-2 text-[color:var(--k3-text-primary)]">
            <Paperclip className="h-6 w-6 text-emerald-500" />
            <span className="text-sm font-semibold">
              {t(
                `Drop files or images to attach for ${selectedAgent.name}`,
                `Lepaskan berkas atau gambar untuk dilampirkan ke ${selectedAgent.name}`,
              )}
            </span>
          </div>
        </div>
      )}
      {selectedAgent ? (
        <>
          <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[color:var(--k3-border-subtle)] px-4">
            <div className="app-no-drag flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              <ThreadTabsBar
                compact
                accentColor={selectedAgent.chatColor || ACCENT_HEX[selectedAgent.accent]}
                threads={threads}
                selectedThreadId={selectedThreadId}
                onSelectThread={onSelectThread}
                onCreateThread={onNewThread}
                onRenameThread={onRenameThread}
                onSetThreadHidden={onSetThreadHidden}
                onSetThreadPinned={onSetThreadPinned}
                onBranchThread={(threadId) => onBranchThread(undefined, threadId)}
                onCompactThread={(threadId) => onCompactThread(threadId)}
                onDeleteThread={(threadId) => onDeleteThread(threadId)}
              />
            </div>

            <button
              type="button"
              onClick={() => setModelBarOpen((v) => !v)}
              aria-expanded={modelBarOpen}
              title={t(
                "Click to toggle quick model & effort controls",
                "Klik untuk membuka pengaturan cepat model & penalaran",
              )}
              className="k3-cta-secondary app-no-drag inline-flex min-w-0 max-w-[300px] shrink items-center gap-2 rounded-full px-3 py-1 transition"
            >
              <BotAvatar
                accent={selectedAgent.accent}
                shape={selectedAgent.avatarShape}
                color={selectedAgent.chatColor}
                size={22}
              />
              <span className="min-w-0 truncate text-[13px] font-semibold text-[color:var(--k3-text-primary)]">
                {selectedAgent.name}
              </span>
              {(() => {
                const perm = resolveEffectivePermissionDetails(selectedAgent, {
                  globalTurboModeEnabled: globalTurboEnabled,
                });
                const modeLabelMap: Record<Agent["permissionMode"], string> = {
                  ask: t("Ask", "Tanya"),
                  "workspace-only": t("Workspace", "Workspace"),
                  "full-access": t("Full", "Penuh"),
                  turbo: "Turbo",
                };
                const effectiveLabel = modeLabelMap[perm.effectiveMode];
                const configuredLabel = modeLabelMap[perm.configuredMode];
                if (perm.source === "global-turbo") {
                  return (
                    <span
                      data-testid="chat-header-permission-badge"
                      data-permission-source={perm.source}
                      title={t(
                        `Effective permission: Turbo (Global Turbo override — agent default: ${configuredLabel})`,
                        `Izin aktif: Turbo (override Mode Turbo Global — bawaan agen: ${configuredLabel})`,
                      )}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--k3-status-warn)]"
                    >
                      <Zap className="h-2.5 w-2.5" />
                      <span>{t("Global", "Global")}</span>
                    </span>
                  );
                }
                if (perm.effectiveMode === "turbo") {
                  return (
                    <span
                      data-testid="chat-header-permission-badge"
                      data-permission-source={perm.source}
                      title={t(
                        "Effective permission: Turbo (Agent setting)",
                        "Izin aktif: Turbo (Setelan agen)",
                      )}
                      className="inline-flex shrink-0 items-center gap-0.5 text-[var(--k3-status-warn)]"
                    >
                      <Zap className="h-3 w-3" />
                    </span>
                  );
                }
                return (
                  <span
                    data-testid="chat-header-permission-badge"
                    data-permission-source={perm.source}
                    title={t(
                      `Effective permission: ${effectiveLabel} (Agent setting)`,
                      `Izin aktif: ${effectiveLabel} (Setelan agen)`,
                    )}
                    className="hidden shrink-0 rounded-full border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[color:var(--k3-text-tertiary)] sm:inline-flex"
                  >
                    {effectiveLabel}
                  </span>
                );
              })()}
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-tertiary)] transition-transform ${
                  modelBarOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            <div className="app-no-drag relative flex shrink-0 items-center justify-end gap-1.5">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setHeaderMenuOpen((v) => !v)}
                  aria-label={t("Thread actions", "Tindakan obrolan")}
                  aria-expanded={headerMenuOpen}
                  title={t("Search, side question & thread tools", "Cari, tanya sampingan & pengaturan")}
                  className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
                    headerMenuOpen ||
                    headerSearchOpen ||
                    chatSearchQuery ||
                    pinnedOnlyFilter ||
                    sideQuestionOpen
                      ? "sapbot-active-chip"
                      : "k3-cta-secondary text-[color:var(--k3-text-secondary)]"
                  }`}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                  {(chatSearchQuery || pinnedOnlyFilter) && (
                    <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--sapbot-accent)]" />
                  )}
                </button>

                {headerMenuOpen && (
                  <>
                    <button
                      type="button"
                      aria-label={t("Close menu", "Tutup menu")}
                      onClick={() => setHeaderMenuOpen(false)}
                      className="fixed inset-0 z-30 cursor-default"
                    />
                    <div className="k3-elevated absolute right-0 top-10 z-40 w-52 rounded-2xl p-1.5 text-xs shadow-2xl">
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          setHeaderSearchOpen((v) => !v);
                        }}
                        className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                      >
                        <Search className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                        <span>{t("Search chat", "Cari obrolan")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          setSideQuestionOpen((v) => !v);
                        }}
                        className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                      >
                        <HelpCircle className="h-3.5 w-3.5 text-[#8F59F9]" />
                        <span>{t("Quick side question", "Tanya sampingan cepat")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          setPinnedOnlyFilter((v) => !v);
                        }}
                        className="k3-row-hover flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                      >
                        <span className="flex items-center gap-2">
                          <Pin className="h-3.5 w-3.5 text-[#F59312]" />
                          <span>{t("Pinned messages only", "Pesan disematkan saja")}</span>
                        </span>
                        {pinnedOnlyFilter && <span className="h-1.5 w-1.5 rounded-full bg-[#F59312]" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          void onOpenAllPins();
                        }}
                        className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                      >
                        <Pin className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                        <span>{t("All pins (across threads)", "Semua sematan (semua utas)")}</span>
                      </button>
                      {selectedThread && (
                        <>
                          <div className="my-1 border-t border-[color:var(--k3-border-subtle)]" />
                          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--k3-text-tertiary)]">
                            {t("Active thread", "Utas aktif")}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              setRenameThreadDraft(selectedThread.title);
                              setRenameThreadModalOpen(true);
                            }}
                            className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                          >
                            <Edit3 className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                            <span>{t("Rename thread", "Ubah nama utas")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              void onSetThreadPinned(selectedThread.id, !selectedThread.isPinned);
                            }}
                            className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                          >
                            <Pin
                              className={`h-3.5 w-3.5 ${selectedThread.isPinned ? "text-amber-400" : "text-[color:var(--k3-text-secondary)]"}`}
                            />
                            <span>
                              {selectedThread.isPinned
                                ? t("Unpin thread", "Lepas sematan utas")
                                : t("Pin thread", "Sematkan utas")}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              void onCompactThread(selectedThread.id);
                            }}
                            className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                          >
                            <Minimize2 className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                            <span>{t("Compact context", "Ringkas konteks")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setHeaderMenuOpen(false);
                              void onBranchThread(undefined, selectedThread.id);
                            }}
                            className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                          >
                            <GitBranch className="h-3.5 w-3.5 text-violet-300" />
                            <span>{t("Branch thread", "Cabangkan utas")}</span>
                          </button>
                          {threads.filter((th) => !th.isHidden).length > 1 && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setHeaderMenuOpen(false);
                                  void onSetThreadHidden(selectedThread.id, true);
                                }}
                                className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                              >
                                <EyeOff className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                                <span>{t("Hide thread", "Sembunyikan utas")}</span>
                              </button>
                              {confirmDeleteThreadInMenu ? (
                                <div className="mx-1 mt-0.5 flex items-center justify-between gap-1 rounded-xl border border-rose-500/40 bg-rose-950/50 px-2.5 py-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmDeleteThreadInMenu(false);
                                      setHeaderMenuOpen(false);
                                      void onDeleteThread(selectedThread.id);
                                    }}
                                    className="font-semibold text-rose-300 hover:text-rose-200"
                                  >
                                    {t("Delete thread?", "Ya, Hapus")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteThreadInMenu(false)}
                                    className="text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                                  >
                                    {t("Cancel", "Batal")}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteThreadInMenu(true)}
                                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-rose-300 hover:bg-rose-500/15"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>{t("Delete thread", "Hapus utas")}</span>
                                </button>
                              )}
                            </>
                          )}
                        </>
                      )}
                      {hiddenThreads.length > 0 && (
                        <>
                          <div className="my-1 border-t border-[color:var(--k3-border-subtle)]" />
                          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--k3-text-tertiary)]">
                            {t("Hidden threads", "Utas tersembunyi")} ({hiddenThreads.length})
                          </div>
                          <div className="max-h-36 space-y-0.5 overflow-y-auto px-1">
                            {hiddenThreads.map((th) => (
                              <button
                                key={th.id}
                                type="button"
                                onClick={() => {
                                  void onSetThreadHidden(th.id, false);
                                  onSelectThread(th.id);
                                  setHeaderMenuOpen(false);
                                }}
                                className="k3-row-hover flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[color:var(--k3-text-primary)]"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <ArchiveRestore className="h-3 w-3 shrink-0 text-[color:var(--k3-text-secondary)]" />
                                  <span className="truncate">{th.title}</span>
                                </span>
                                <span className="shrink-0 text-[10px] font-semibold text-sky-400">
                                  {t("Restore", "Pulihkan")}
                                </span>
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                      <div className="my-1 border-t border-[color:var(--k3-border-subtle)]" />
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          onOpenEditAgentModal(selectedAgent);
                        }}
                        className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                      >
                        <Settings className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                        <span>{t("Configure agent", "Atur agen")}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>

              {setCanvasOpen ? (
                <button
                  type="button"
                  onClick={() => setCanvasOpen((v) => !v)}
                  aria-pressed={canvasOpen}
                  aria-label={t("Toggle artifact canvas panel", "Buka/tutup panel kanvas artifak")}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition ${
                    canvasOpen
                      ? "sapbot-active-chip"
                      : "k3-cta-secondary text-[color:var(--k3-text-secondary)]"
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>{t("Canvas", "Kanvas")}</span>
                  {artifactsCount > 0 ? (
                    <span className="rounded-full bg-[var(--sapbot-accent)]/20 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-[var(--sapbot-accent)]">
                      {artifactsCount}
                    </span>
                  ) : null}
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => setInspectorOpen((v) => !v)}
                aria-pressed={inspectorOpen}
                aria-label={t("Toggle workspace inspector", "Buka/tutup inspektor workspace")}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition ${
                  inspectorOpen
                    ? "sapbot-active-chip"
                    : "k3-cta-secondary text-[color:var(--k3-text-secondary)]"
                }`}
              >
                <PanelRight className="h-3.5 w-3.5" />
                <span>{t("Inspect", "Inspeksi")}</span>
              </button>
            </div>
          </header>

          {modelBarOpen && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] px-4 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <ProviderModelPicker
                  variant="header"
                  providerId={selectedAgent.providerId}
                  model={selectedAgent.model}
                  availability={providers}
                  hiddenModels={hiddenModels}
                  accounts={providerAccounts}
                  selectedAccountId={selectedAgent.preferredAccountId ?? null}
                  onSelect={(nextProv, nextMod) =>
                    void onUpdateAgent({
                      id: selectedAgent.id,
                      providerId: nextProv,
                      model: nextMod,
                      ...(nextProv !== selectedAgent.providerId ? { preferredAccountId: null } : {}),
                    })
                  }
                  onSelectAccount={(nextAccountId) =>
                    void onUpdateAgent({
                      id: selectedAgent.id,
                      preferredAccountId: nextAccountId,
                    })
                  }
                  onOpenManageProviders={onOpenManageProviders}
                  onRefreshProviders={onRefreshProviders}
                />

                <select
                  aria-label={t("Reasoning effort", "Tingkat penalaran")}
                  value={selectedAgent.reasoningEffort}
                  onChange={(e) =>
                    void onUpdateAgent({
                      id: selectedAgent.id,
                      reasoningEffort: e.target.value as ReasoningEffort,
                    })
                  }
                  title={t("Reasoning Effort", "Tingkat Penalaran")}
                  className="k3-input rounded-lg px-2 py-1 text-[11px]"
                >
                  <option value="none">{t("Effort: None", "Penalaran: Mati")}</option>
                  <option value="minimal">{t("Effort: Minimal", "Penalaran: Minimal")}</option>
                  <option value="low">{t("Effort: Low", "Penalaran: Rendah")}</option>
                  <option value="medium">{t("Effort: Medium", "Penalaran: Sedang")}</option>
                  <option value="high">{t("Effort: High", "Penalaran: Tinggi")}</option>
                  <option value="xhigh">{t("Effort: xHigh", "Penalaran: xTinggi")}</option>
                  <option value="max">{t("Effort: Max", "Penalaran: Maks")}</option>
                  <option value="ultra">{t("Effort: Ultra", "Penalaran: Ultra")}</option>
                </select>

                <button
                  type="button"
                  aria-pressed={Boolean(selectedAgent.fastMode)}
                  onClick={() =>
                    void onUpdateAgent({
                      id: selectedAgent.id,
                      fastMode: !selectedAgent.fastMode,
                    })
                  }
                  title={t("Toggle Fast Mode", "Alihkan Mode Cepat")}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                    selectedAgent.fastMode
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                      : "k3-row-hover border-[color:var(--k3-border-subtle)] text-[color:var(--k3-text-secondary)]"
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  {t("Fast", "Cepat")}
                </button>

                <button
                  type="button"
                  aria-pressed={Boolean(selectedAgent.ultrafast)}
                  onClick={() =>
                    void onUpdateAgent({
                      id: selectedAgent.id,
                      ultrafast: !selectedAgent.ultrafast,
                    })
                  }
                  title={t("Toggle Ultrafast Tier", "Alihkan Tier Ultra Cepat")}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                    selectedAgent.ultrafast
                      ? "k3-badge-live"
                      : "k3-row-hover border-[color:var(--k3-border-subtle)] text-[color:var(--k3-text-secondary)]"
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  {t("Ultrafast", "Ultra Cepat")}
                </button>

                {selectedThread && (
                  <div className="k3-surface flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-[color:var(--k3-text-secondary)]">
                    <span>
                      {t("Ctx", "Ktk")}: {Math.round(selectedThread.tokenCount / 1000)}k/
                      {Math.round(selectedThread.contextLimit / 1000)}k ({contextPercent}%)
                    </span>
                    {confirmClearThread ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmClearThread(false);
                            void onClearThread();
                          }}
                          className="inline-flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/30"
                        >
                          {t("Confirm?", "Yakin?")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearThread(false)}
                          className="k3-row-hover rounded px-1 py-0.5 text-[10px] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearThread(true)}
                        title={t("Clear thread messages", "Bersihkan pesan thread")}
                        className="k3-cta-danger inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]"
                      >
                        <Eraser className="h-2.5 w-2.5" />
                        {t("Clear", "Bersihkan")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {headerSearchOpen && (
            <div className="flex items-center gap-2 border-b border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-4 py-2 focus-within:ring-1 focus-within:ring-inset focus-within:ring-[#3b82f6]">
              <Search className="h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-secondary)]" />
              <input
                aria-label={t("Search messages in thread", "Cari pesan di utas ini")}
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
                placeholder={t("Search messages in this thread...", "Cari pesan di utas ini...")}
                className="min-w-0 flex-1 bg-transparent text-xs text-[color:var(--k3-text-primary)] placeholder:text-[color:var(--k3-text-tertiary)] focus:outline-none"
              />
              <button
                type="button"
                aria-label={t("Close thread search", "Tutup pencarian utas")}
                onClick={() => {
                  setChatSearchQuery("");
                  setHeaderSearchOpen(false);
                }}
                className="k3-row-hover shrink-0 rounded p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {sideQuestionOpen && (
            <div className="border-b border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-4 py-2.5">
              <div className="mx-auto w-full max-w-[1040px] space-y-2">
                <div className="flex items-center gap-2">
                  <HelpCircle className="h-4 w-4 shrink-0 text-[var(--k3-status-accent)]" />
                  <span className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                    {t("Ephemeral Side Question", "Pertanyaan Sampingan Cepat")}
                  </span>
                  <span className="hidden sm:inline-flex rounded-full border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-2 py-0.5 text-[10px] text-[color:var(--k3-text-tertiary)]">
                    {t("Not saved to history", "Tidak disimpan ke riwayat")}
                  </span>
                  <button
                    type="button"
                    aria-label={t("Close side question", "Tutup tanya sampingan")}
                    onClick={() => setSideQuestionOpen(false)}
                    className="k3-row-hover ml-auto shrink-0 rounded-lg p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!sideQuestionLoading && sideQuestionPrompt.trim()) {
                      void onAskSideQuestion();
                    }
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    aria-label={t("Side question prompt", "Pertanyaan sampingan")}
                    value={sideQuestionPrompt}
                    onChange={(e) => setSideQuestionPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return;
                    }}
                    placeholder={t("Ask a quick question on the side...", "Tanyakan sesuatu secara cepat...")}
                    className="k3-input min-w-0 flex-1 rounded-xl px-3 py-1.5 text-xs placeholder:text-[color:var(--k3-text-tertiary)]"
                  />
                  <button
                    type="submit"
                    disabled={sideQuestionLoading || !sideQuestionPrompt.trim()}
                    className="sapbot-linear-cta shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                  >
                    {sideQuestionLoading ? t("Asking...", "Bertanya...") : t("Ask", "Tanya")}
                  </button>
                </form>
                {sideQuestionAnswer && (
                  <div className="rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-3 text-xs leading-relaxed text-[color:var(--k3-text-primary)]">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[color:var(--k3-text-tertiary)]">
                        {t("Side answer", "Jawaban cepat")}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(sideQuestionAnswer).then(() => {
                            setCopiedSideAnswer(true);
                            window.setTimeout(() => setCopiedSideAnswer(false), 1600);
                          });
                        }}
                        className="k3-cta-secondary inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px]"
                      >
                        {copiedSideAnswer ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedSideAnswer ? t("Copied", "Tersalin") : t("Copy", "Salin")}</span>
                      </button>
                    </div>
                    <div className="max-h-64 overflow-y-auto pr-1">
                      <MarkdownBody
                        content={sideQuestionAnswer}
                        onOpenWorkspaceFile={onMessageOpenWorkspaceFile}
                        onOpenExternalLink={onMessageOpenExternalLink}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {selectedThread?.compactedSummary && (
            <button
              type="button"
              onClick={() => setCompactedSummaryModalOpen(true)}
              title={t(
                "Click to read full compacted summary",
                "Klik untuk membaca ringkasan padat secara penuh",
              )}
              className="flex w-full items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-4 py-1.5 text-left text-[11px] text-[color:var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)]"
            >
              <span className="min-w-0 flex-1 truncate">
                <strong className="text-[color:var(--k3-text-primary)]">
                  {t("Compacted Summary Active:", "Ringkasan Padat Aktif:")}
                </strong>{" "}
                {selectedThread.compactedSummary}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-sky-400">
                <Maximize2 className="h-3 w-3" />
                <span>{t("Read full", "Baca penuh")}</span>
              </span>
            </button>
          )}

          {focusedMessageId && (
            <div className="flex items-center justify-center border-b border-[color:var(--k3-border-subtle)] bg-sky-500/10 px-4 py-1.5">
              <button
                type="button"
                className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[11px] font-semibold text-sky-300 transition hover:text-sky-200"
                onClick={() => {
                  onExitSearch();
                  pinAndSnapToBottom();
                }}
              >
                <ArrowDown className="h-3 w-3" />
                <span>{t("Search result · Return to latest", "Hasil pencarian · Kembali ke terbaru")}</span>
              </button>
            </div>
          )}
          <section
            ref={chatScrollRef}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need to focus the history to page through it.
            tabIndex={0}
            aria-label={t("Conversation history", "Riwayat percakapan")}
            onWheel={(e) => {
              const el = e.currentTarget;
              const res = handleUserWheelUp(scrollStateRef.current, e.deltaY, {
                scrollTop: el.scrollTop,
                scrollHeight: el.scrollHeight,
                clientHeight: el.clientHeight,
              });
              if (res.unpinned) {
                isNearBottomRef.current = false;
                scrollSchedulerRef.current?.cancel();
              }
            }}
            onTouchStart={(e) => {
              touchStartYRef.current = e.touches[0]?.clientY ?? null;
            }}
            onTouchMove={(e) => {
              const prevY = touchStartYRef.current;
              const nextY = e.touches[0]?.clientY ?? null;
              touchStartYRef.current = nextY;
              if (prevY !== null && nextY !== null && nextY > prevY + 2) {
                handleUserScrollIntentUp(scrollStateRef.current);
                isNearBottomRef.current = false;
                scrollSchedulerRef.current?.cancel();
              }
            }}
            onScroll={(e) => {
              const el = e.currentTarget;
              virtualScrollStateRef.current = {
                scrollTop: el.scrollTop,
                viewportHeight: el.clientHeight || 900,
              };
              scheduleVirtualCheck();
              const update = handleScrollUpdate(
                scrollStateRef.current,
                {
                  scrollTop: el.scrollTop,
                  scrollHeight: el.scrollHeight,
                  clientHeight: el.clientHeight,
                },
                Date.now(),
                { suppressRePin: loadingThreadMessages },
              );
              isNearBottomRef.current = update.pinnedToBottom;
              if (update.shouldCancelScheduled) {
                scrollSchedulerRef.current?.cancel();
              } else if (update.shouldSnapToBottom && !loadingEarlier) {
                scheduleSnapToBottom();
              }
              setShowScrollToBottom(update.showScrollToBottom);
            }}
            style={
              personalSettings.chatBackground === "grid"
                ? {
                    overflowAnchor: "none",
                    backgroundImage: "radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px)",
                    backgroundSize: "20px 20px",
                  }
                : personalSettings.chatBackground === "dots"
                  ? {
                      overflowAnchor: "none",
                      backgroundImage: "radial-gradient(rgba(148, 163, 184, 0.16) 1.5px, transparent 1.5px)",
                      backgroundSize: "16px 16px",
                    }
                  : personalSettings.chatBackground === "aurora"
                    ? {
                        overflowAnchor: "none",
                        backgroundImage:
                          "radial-gradient(circle at 20% 15%, rgba(148, 163, 184, 0.08), transparent 45%), radial-gradient(circle at 80% 80%, rgba(16, 185, 129, 0.08), transparent 45%)",
                      }
                    : { overflowAnchor: "none" }
            }
            className="flex-1 overflow-y-auto px-4 pt-5 pb-14 focus:outline-none sm:px-6"
          >
            <div ref={scrollInnerRef} className="mx-auto w-full max-w-[1040px] space-y-7">
              {loadingThreadMessages && visibleMessages.length === 0 ? (
                <div className="k3-surface flex items-center justify-center gap-2 rounded-2xl p-8 text-xs text-[color:var(--k3-text-secondary)]">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[color:var(--k3-text-tertiary)]" />
                  <span>{t("Loading conversation...", "Memuat percakapan...")}</span>
                </div>
              ) : visibleMessages.length === 0 ? (
                <MotionReveal className="k3-surface rounded-2xl p-8 text-center">
                  <div className="mx-auto mb-3 flex justify-center">
                    <BotAvatar
                      accent={selectedAgent.accent}
                      shape={selectedAgent.avatarShape}
                      color={selectedAgent.chatColor}
                      size={46}
                      running={selectedAgent.status === "running"}
                    />
                  </div>
                  <h2 className="sapbot-display text-sm font-semibold text-[color:var(--k3-text-primary)]">
                    {pinnedOnlyFilter
                      ? t(
                          "No pinned messages in this thread",
                          "Tidak ada pesan yang disematkan di thread ini",
                        )
                      : chatSearchQuery
                        ? t(
                            `No messages matching "${chatSearchQuery}"`,
                            `Tidak ada pesan yang cocok dengan "${chatSearchQuery}"`,
                          )
                        : guidance || !agentProvider
                          ? t(`${selectedAgent.name} created`, `${selectedAgent.name} sudah dibuat`)
                          : t(`Chat with ${selectedAgent.name}`, `Mengobrol dengan ${selectedAgent.name}`)}
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[color:var(--k3-text-secondary)]">
                    {selectedAgent.role || t("Workspace-isolated AI agent.", "Agen AI terisolasi workspace.")}{" "}
                    {t("Messages run inside ", "Pesan berjalan di dalam ")}
                    <code className="text-[color:var(--k3-text-primary)]">{selectedAgent.workspacePath}</code>{" "}
                    {t(
                      "and stay synced live with your paired iPhone.",
                      "dan tetap tersinkronisasi langsung dengan iPhone yang dipasangkan.",
                    )}
                  </p>
                  {!pinnedOnlyFilter && !chatSearchQuery && (
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      {(() => {
                        const roleHay =
                          `${selectedAgent.name} ${selectedAgent.role} ${selectedAgent.systemPrompt}`.toLowerCase();
                        const isCoding =
                          /\b(code|coding|dev|engineer|fullstack|backend|frontend|software|repo|bug|typescript|python)\b/.test(
                            roleHay,
                          );
                        const isResearchContent =
                          /\b(research|riset|content|konten|marketing|social|copy|affiliate|video|writer)\b/.test(
                            roleHay,
                          );
                        if (isCoding) {
                          return [
                            t("Summarize the repository architecture", "Ringkas arsitektur repositori"),
                            t(
                              "Find and fix any TypeScript or lint issues",
                              "Temukan dan perbaiki masalah TypeScript atau lint",
                            ),
                            t(
                              "Run the test suite and report coverage",
                              "Jalankan rangkaian tes dan laporkan cakupannya",
                            ),
                          ];
                        }
                        if (isResearchContent) {
                          return [
                            t(
                              "Research the top 3 trends in our niche today",
                              "Riset 3 tren teratas di bidang kita hari ini",
                            ),
                            t(
                              "Draft a structured content brief and script outline",
                              "Susun brief konten dan kerangka skrip terstruktur",
                            ),
                            t(
                              "Summarize key notes from our Shared workspace",
                              "Ringkas catatan penting dari folder Shared kita",
                            ),
                          ];
                        }
                        return [
                          t(
                            "Help me plan my top 3 priorities for today",
                            "Bantu susun 3 prioritas utama saya hari ini",
                          ),
                          t(
                            "Summarize the files currently in my workspace",
                            "Ringkas berkas yang ada di ruang kerja saya",
                          ),
                          t(
                            "What tools and skills can you use right now?",
                            "Alat dan skill apa saja yang bisa kamu pakai sekarang?",
                          ),
                        ];
                      })().map((starter) => (
                        <button
                          key={starter}
                          type="button"
                          onClick={() => composerRef.current?.setText(starter)}
                          className="k3-cta-secondary sapbot-press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs transition"
                        >
                          <Sparkles className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
                          {starter}
                        </button>
                      ))}
                    </div>
                  )}
                </MotionReveal>
              ) : (
                <>
                  {hasEarlierMessages && !chatSearchQuery && !pinnedOnlyFilter && (
                    <div className="flex justify-center pb-2">
                      <button
                        type="button"
                        disabled={loadingEarlier}
                        onClick={() => void onLoadEarlierMessages()}
                        className="k3-cta-secondary rounded-full px-3.5 py-1 text-[11px] font-medium transition disabled:opacity-50"
                      >
                        {loadingEarlier
                          ? t("Loading earlier messages...", "Memuat pesan sebelumnya...")
                          : t("Load earlier messages", "Muat pesan sebelumnya")}
                      </button>
                    </div>
                  )}
                  {currentVirtualWindow.topSpacerPx > 0 && (
                    <div
                      style={{ height: currentVirtualWindow.topSpacerPx }}
                      aria-hidden="true"
                      data-virtual-spacer="top"
                    />
                  )}
                  <div className="space-y-7">
                    {visibleMessages
                      .slice(currentVirtualWindow.startIndex, currentVirtualWindow.endIndex)
                      .map((msg, localIdx) => {
                        const idx = currentVirtualWindow.startIndex + localIdx;
                        const messageCheckpoint = threadCheckpoints?.[msg.id];
                        const card = (
                          <MemoizedMessageCard
                            key={msg.id}
                            message={msg}
                            isSuperseded={idx < visibleMessages.length - 1}
                            checkpoint={messageCheckpoint}
                            isRestoringCheckpoint={
                              Boolean(messageCheckpoint) && restoringCheckpointId === messageCheckpoint?.id
                            }
                            onRestoreCheckpoint={onRestoreCheckpoint}
                            defaultExpandSteps={personalSettings.showAgentSteps}
                            compactActions={personalSettings.compactMessageActions}
                            bubbleStyle={personalSettings.bubbleStyle}
                            userColor={effectiveChatBubbleColor}
                            onTogglePin={onMessageTogglePin}
                            onReact={onMessageReact}
                            onBranchFromHere={onMessageBranch}
                            onSpeak={onMessageSpeak}
                            onCopy={onMessageCopy}
                            onQuoteReply={onMessageQuoteReply}
                            onOpenWorkspaceFile={onMessageOpenWorkspaceFile}
                            onOpenExternalLink={onMessageOpenExternalLink}
                            onGenerativeUiAction={onMessageGenerativeUiAction}
                            onOpenMediaLightbox={onMessageOpenMediaLightbox}
                            onOpenAttachmentPreview={onMessageOpenAttachmentPreview}
                            onOpenContextMenu={onMessageOpenContextMenu}
                            onClearAgentError={
                              selectedAgent.status === "error" && msg.errorMessage
                                ? onDismissSelectedAgentError
                                : undefined
                            }
                            onRetry={onMessageRetry}
                            onEditMessage={onMessageEdit}
                            onDelete={onMessageDelete}
                          />
                        );
                        const isFocusedSearchMsg = msg.id === focusedMessageId;
                        const itemClass =
                          [
                            idx < visibleMessages.length - 12 ? "sapbot-message-item" : "",
                            isFocusedSearchMsg
                              ? "rounded-2xl ring-1 ring-sky-400/55 ring-offset-2 ring-offset-transparent"
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined;
                        if (currentVirtualWindow.virtualized) {
                          return (
                            <div
                              key={msg.id}
                              data-message-id={msg.id}
                              aria-current={isFocusedSearchMsg ? true : undefined}
                              ref={(el) => {
                                if (!el) return;
                                const h = el.offsetHeight + 28;
                                if (h > 28 && rowHeightsRef.current.get(msg.id) !== h) {
                                  rowHeightsRef.current.set(msg.id, h);
                                }
                              }}
                              className={itemClass}
                            >
                              {card}
                            </div>
                          );
                        }
                        return (
                          <div
                            key={msg.id}
                            data-message-id={msg.id}
                            aria-current={isFocusedSearchMsg ? true : undefined}
                            className={itemClass}
                          >
                            {card}
                          </div>
                        );
                      })}
                  </div>
                  {currentVirtualWindow.bottomSpacerPx > 0 && (
                    <div
                      style={{ height: currentVirtualWindow.bottomSpacerPx }}
                      aria-hidden="true"
                      data-virtual-spacer="bottom"
                    />
                  )}
                  {showPreStreamThinking && (
                    <div
                      role="status"
                      aria-live="polite"
                      data-thinking-fallback="true"
                      className="flex flex-col items-start pb-1"
                    >
                      <div className="w-full max-w-3xl">
                        <div className="k3-surface flex items-center justify-between gap-2 rounded-[18px] rounded-bl-[4px] px-4 py-3 text-xs text-[color:var(--k3-text-secondary)]">
                          <span className="inline-flex items-center gap-2">
                            <span className="inline-flex items-center gap-1" aria-hidden="true">
                              <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            </span>
                            <span className="font-medium text-[color:var(--k3-text-primary)]">
                              {t("Thinking...", "Sedang berpikir...")}
                            </span>
                          </span>
                          <StreamingElapsedBadge />
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
              {(() => {
                const relevantDrafts = governanceDrafts.filter(
                  (draft) =>
                    draft.status === "pending" &&
                    (draft.agentId === selectedAgent.id || draft.proposedByAgentId === selectedAgent.id),
                );
                if (relevantDrafts.length === 0) return null;
                return (
                  <div className="space-y-2">
                    {relevantDrafts.map((draft) => (
                      <div
                        key={draft.id}
                        className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs shadow-sm"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
                              <Lock className="h-3.5 w-3.5" />
                            </span>
                            <div>
                              <div className="font-semibold text-[color:var(--k3-text-primary)]">
                                {t(
                                  "Governance Draft Awaiting Owner Approval",
                                  "Draf Tata Kelola Menunggu Persetujuan Owner",
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-[var(--k3-status-warn)]">
                                {t("Target agent:", "Agen target:")} <strong>{draft.agentName}</strong> ·{" "}
                                {t("Proposed by:", "Diusulkan oleh:")} {draft.proposedByAgentName} (
                                {draft.sourceTool})
                              </div>
                            </div>
                          </div>
                          {onReviewGovernanceDraft ? (
                            <button
                              type="button"
                              onClick={() => onReviewGovernanceDraft(draft)}
                              className="rounded-xl bg-amber-500 px-3 py-1.5 text-[11px] font-semibold text-[#090A0C] transition hover:bg-amber-400"
                            >
                              {t("Review Full Draft & Admin PIN", "Tinjau Draf Penuh & Admin PIN")}
                            </button>
                          ) : null}
                        </div>
                        <div className="mt-2 line-clamp-2 rounded-lg border border-amber-500/25 bg-[var(--k3-bg-sidebar)] px-2.5 py-1.5 font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                          {draft.proposedMandatePolicy.trim() ||
                            (draft.proposedSystemPromptLocked
                              ? t(
                                  "Requests system prompt lock (fail-closed until approved)",
                                  "Meminta penguncian system prompt (fail-closed sampai disetujui)",
                                )
                              : t(
                                  "Governance proposal ready for Owner review",
                                  "Usulan tata kelola siap ditinjau Owner",
                                ))}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
              {(() => {
                const { directInteractions, fallbackAgentInteractions, channelRedirectInteractions } =
                  partitionAgentChatInteractions({
                    interactions: pendingInteractions,
                    agentId: selectedAgent.id,
                    selectedThreadId,
                    threads,
                  });
                return (
                  <div className="space-y-3">
                    <InteractionCards interactions={directInteractions} onResolved={onResolveInteraction} />
                    {fallbackAgentInteractions.map((item) => {
                      const sourceThread = threads.find((th) => !th.isHidden && th.id === item.threadId);
                      return (
                        <div key={item.id} className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10.5px] font-medium text-amber-300">
                            <span>
                              {sourceThread
                                ? t(
                                    `Pending action from thread "${sourceThread.title}"`,
                                    `Permintaan tertunda dari thread "${sourceThread.title}"`,
                                  )
                                : t(
                                    "Pending action from background / delegated session",
                                    "Permintaan tertunda dari sesi latar / delegasi",
                                  )}
                            </span>
                            {sourceThread ? (
                              <button
                                type="button"
                                onClick={() => onSelectThread(sourceThread.id)}
                                className="rounded-full border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200 hover:bg-amber-500/20"
                              >
                                {t("Switch to thread", "Buka thread")}
                              </button>
                            ) : null}
                          </div>
                          <InteractionCards interactions={[item]} onResolved={onResolveInteraction} />
                        </div>
                      );
                    })}
                    {channelRedirectInteractions.map((item) => {
                      const sourceChannel = channels.find((ch) => ch.id === item.channelId);
                      return (
                        <div key={item.id} className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10.5px] font-medium text-sky-400">
                            <span>
                              {sourceChannel
                                ? t(
                                    `Pending action from Team Channel "#${sourceChannel.name}"`,
                                    `Permintaan tertunda dari Kanal Tim "#${sourceChannel.name}"`,
                                  )
                                : t("Pending action from Team Channel", "Permintaan tertunda dari Kanal Tim")}
                            </span>
                            {item.channelId && onSelectChannel ? (
                              <button
                                type="button"
                                onClick={() => onSelectChannel(item.channelId as string)}
                                className="k3-badge-live rounded-full px-2 py-0.5 text-[10px] hover:opacity-90"
                              >
                                {t("Open Channel", "Buka Kanal")}
                              </button>
                            ) : null}
                          </div>
                          <InteractionCards interactions={[item]} onResolved={onResolveInteraction} />
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
              <div ref={bottomRef} className="h-8 shrink-0" />
            </div>
          </section>

          <div className="relative px-4 pt-1.5 pb-3.5">
            <AnimatePresence>
              {visibleMessages.length > 0 && showScrollToBottom && (
                <motion.button
                  type="button"
                  initial={{ opacity: 0, y: 8, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.95 }}
                  transition={SAPBOT_FAST_SPRING}
                  onClick={() => {
                    pinAndSnapToBottom();
                  }}
                  aria-label={t("Jump to latest messages", "Lompat ke pesan terbaru")}
                  className="k3-elevated sapbot-press absolute -top-11 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-medium text-[color:var(--k3-text-primary)] shadow-lg"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  <span>{t("Latest messages", "Pesan terbaru")}</span>
                </motion.button>
              )}
            </AnimatePresence>
            <div className="mx-auto w-full max-w-[1040px] space-y-2">
              {queuedPrompts.length > 0 && (
                <div className="k3-surface overflow-hidden rounded-2xl">
                  <div className="flex items-center justify-between border-b border-[color:var(--k3-border-subtle)] px-3 py-1.5 text-[11px] font-medium text-[color:var(--k3-text-secondary)]">
                    <span>
                      {t("Queued Prompts", "Antrean Prompt")} ({queuedPrompts.length})
                    </span>
                  </div>
                  <div className="divide-y divide-[color:var(--k3-border-subtle)]">
                    {queuedPrompts.map((item, idx) => {
                      const isEditing = editingQueueId === item.id;
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-[11px] text-[color:var(--k3-text-primary)]"
                        >
                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void onSaveQueueEdit(item.id);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-1.5"
                            >
                              <input
                                type="text"
                                aria-label={t("Edit queued prompt", "Edit prompt antrean")}
                                value={editingQueueDraft}
                                onChange={(e) => setEditingQueueDraft(e.target.value)}
                                className="k3-input min-w-0 flex-1 rounded-lg px-2 py-0.5 text-[11px]"
                              />
                              <button
                                type="submit"
                                aria-label={t("Save queued prompt", "Simpan prompt antrean")}
                                className="k3-cta-secondary shrink-0 rounded-lg p-1"
                                title={t("Save", "Simpan")}
                              >
                                <Check className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                aria-label={t("Cancel editing prompt", "Batal edit prompt")}
                                onClick={() => {
                                  setEditingQueueId(null);
                                  setEditingQueueDraft("");
                                }}
                                className="shrink-0 rounded-lg p-1 text-[color:var(--k3-text-tertiary)] hover:text-[color:var(--k3-text-primary)]"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </form>
                          ) : (
                            <>
                              <span className="min-w-0 flex-1 truncate">{item.prompt}</span>
                              {item.status === "queued" && (
                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    aria-label={t("Edit queued prompt", "Edit prompt antrean")}
                                    onClick={() => {
                                      setEditingQueueId(item.id);
                                      setEditingQueueDraft(item.prompt);
                                    }}
                                    title={t("Edit queued prompt", "Edit prompt antrean")}
                                    className="k3-row-hover rounded p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t("Move queued prompt up", "Geser prompt naik")}
                                    disabled={idx === 0}
                                    onClick={() => void onReorderQueue(item.id, "up")}
                                    title={t("Move up", "Geser naik")}
                                    className="k3-row-hover rounded p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)] disabled:opacity-30"
                                  >
                                    <ArrowUp className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t("Move queued prompt down", "Geser prompt turun")}
                                    disabled={idx === queuedPrompts.length - 1}
                                    onClick={() => void onReorderQueue(item.id, "down")}
                                    title={t("Move down", "Geser turun")}
                                    className="k3-row-hover rounded p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)] disabled:opacity-30"
                                  >
                                    <ArrowDown className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t("Steer active run now", "Arahkan sesi aktif sekarang")}
                                    onClick={() => void onSteerQueueNow(item.id)}
                                    title={t("Steer active run now", "Arahkan sesi aktif sekarang")}
                                    className="rounded bg-amber-500/15 p-1 text-amber-300 hover:bg-amber-500/25"
                                  >
                                    <Zap className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t("Cancel queued prompt", "Batalkan prompt antrean")}
                                    onClick={() => void window.sapbot.cancelQueueItem(item.id)}
                                    className="k3-row-hover rounded p-1 text-[color:var(--k3-text-tertiary)] hover:text-rose-400"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {teachingTaskActive && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
                  <span>
                    {t(
                      "Teaching mode active: interact with the browser pane, then click Stop & Save Skill.",
                      "Mode ajari aktif: lakukan langkah di panel peramban, lalu klik Berhenti & Simpan Skill.",
                    )}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void onTeachTask()}
                      className="sapbot-solid-accent rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                    >
                      {t("Stop & Save Skill", "Berhenti & Simpan Skill")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDismissTeachTask()}
                      className="rounded-lg border border-rose-400/30 px-2 py-1 text-[11px] hover:bg-rose-500/20"
                    >
                      {t("Dismiss", "Tutup")}
                    </button>
                  </div>
                </div>
              )}

              {guidance && (
                <div
                  role="status"
                  className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-[color:var(--k3-text-primary)]"
                >
                  <span>{guidance}</span>
                  <button
                    type="button"
                    onClick={
                      isLocalProvider || agentProvider?.configured
                        ? () => void onRefreshProviders(true)
                        : onOpenManageProviders
                    }
                    className="k3-cta-primary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                  >
                    {isLocalProvider || agentProvider?.configured
                      ? t("Check again", "Periksa lagi")
                      : t("Connect provider", "Hubungkan penyedia")}
                  </button>
                </div>
              )}
              {retryNotice}
              <ChatComposer
                key={serverId}
                serverId={serverId}
                ref={composerRef}
                agent={selectedAgent}
                allAgents={agents}
                threads={threads}
                selectedThreadId={selectedThreadId}
                accentColor={effectiveChatBubbleColor}
                contextPercent={contextPercent}
                contextLabel={
                  selectedThread
                    ? `${Math.round(selectedThread.tokenCount / 1000)}k/${Math.round(
                        selectedThread.contextLimit / 1000,
                      )}k`
                    : undefined
                }
                personalSettings={personalSettings}
                isRemote={isRemote}
                attachments={attachments}
                replyTo={replyTarget}
                dictating={dictating}
                transcribing={transcribing}
                dictationSeconds={dictationSeconds}
                onClearReplyTo={() => setReplyTarget(null)}
                onPickAttachments={() => void onPickFiles()}
                onAddAttachments={(refs) => setAttachments((prev) => [...prev, ...refs])}
                onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((item) => item.id !== id))}
                onTeachTask={() => void onTeachTask()}
                onToggleDictation={onToggleDictation}
                onSend={(rawDraft) => {
                  onExitSearch();
                  pinAndSnapToBottom();
                  return onSend(rawDraft);
                }}
                onAbort={() => void window.sapbot.abortAgent(selectedAgent.id).catch(() => {})}
                onRunSlashAction={async (action) => {
                  if (action === "new") await onNewThread();
                  else if (action === "compact") await onCompactThread();
                  else if (action === "fork") await onBranchThread();
                }}
              />
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <SapBotMark
            className="mb-4 h-14 w-14 text-[color:var(--k3-text-primary)]"
            accentColor={logoAccentHex}
          />
          <h1 className="text-lg font-semibold text-[color:var(--k3-text-primary)]">
            {t("Welcome to SapBot", "Selamat Datang di SapBot")}
          </h1>
          <p className="mt-1 max-w-sm text-xs text-[color:var(--k3-text-secondary)]">
            {t(
              "Create your first personal workspace agent or import an existing setup bundle to get started.",
              "Buat agen workspace pribadi pertama Anda atau impor bundel setup untuk memulai.",
            )}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onOpenNewAgentModal}
              className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition"
            >
              <Plus className="h-4 w-4" />
              {t("Create Agent", "Buat Agen")}
            </button>
            {onOpenBundleImport && (
              <button
                type="button"
                onClick={onOpenBundleImport}
                className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition"
              >
                {t("Import Setup Bundle", "Impor Bundel Setup")}
              </button>
            )}
          </div>
        </div>
      )}
      <MotionDialog
        open={renameThreadModalOpen && Boolean(selectedThread)}
        onClose={() => setRenameThreadModalOpen(false)}
        ariaLabel={t("Rename thread", "Ubah nama utas")}
        panelClassName="k3-pane w-full max-w-md rounded-2xl p-5 shadow-2xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const next = renameThreadDraft.trim();
            if (selectedThread && next && next !== selectedThread.title) {
              void onRenameThread(selectedThread.id, next);
            }
            setRenameThreadModalOpen(false);
          }}
          className="space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[color:var(--k3-text-primary)]">
              {t("Rename active thread", "Ubah nama utas aktif")}
            </h3>
            <button
              type="button"
              onClick={() => setRenameThreadModalOpen(false)}
              aria-label={t("Close", "Tutup")}
              className="k3-row-hover rounded-lg p-1 text-[color:var(--k3-text-secondary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <input
            type="text"
            value={renameThreadDraft}
            onChange={(e) => setRenameThreadDraft(e.target.value)}
            placeholder={t("Thread title...", "Judul utas...")}
            className="k3-input w-full rounded-xl px-3 py-2 text-xs text-[color:var(--k3-text-primary)]"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setRenameThreadModalOpen(false)}
              className="k3-cta-secondary rounded-lg px-3 py-1.5 text-xs"
            >
              {t("Cancel", "Batal")}
            </button>
            <button
              type="submit"
              disabled={!renameThreadDraft.trim()}
              className="sapbot-linear-cta rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40"
            >
              {t("Save name", "Simpan nama")}
            </button>
          </div>
        </form>
      </MotionDialog>

      <MotionDialog
        open={compactedSummaryModalOpen && Boolean(selectedThread?.compactedSummary)}
        onClose={() => setCompactedSummaryModalOpen(false)}
        ariaLabel={t("Compacted thread summary", "Ringkasan padat utas")}
        panelClassName="k3-pane flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[color:var(--k3-text-primary)]">
              {t("Compacted Context Summary", "Ringkasan Konteks Padat")}
            </h3>
            <p className="truncate text-[11px] text-[color:var(--k3-text-tertiary)]">
              {selectedThread?.title}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!selectedThread?.compactedSummary) return;
                void navigator.clipboard.writeText(selectedThread.compactedSummary).then(() => {
                  setCopiedCompactedSummary(true);
                  window.setTimeout(() => setCopiedCompactedSummary(false), 1600);
                });
              }}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
            >
              {copiedCompactedSummary ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedCompactedSummary ? t("Copied", "Tersalin") : t("Copy", "Salin")}</span>
            </button>
            <button
              type="button"
              onClick={() => setCompactedSummaryModalOpen(false)}
              aria-label={t("Close", "Tutup")}
              className="k3-row-hover rounded-lg p-1.5 text-[color:var(--k3-text-secondary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5 text-xs leading-relaxed text-[color:var(--k3-text-primary)]">
          <MarkdownBody
            content={selectedThread?.compactedSummary ?? ""}
            onOpenWorkspaceFile={onMessageOpenWorkspaceFile}
            onOpenExternalLink={onMessageOpenExternalLink}
          />
        </div>
      </MotionDialog>
    </main>
  );
});
