import type {
  Agent,
  AgentGovernanceDraft,
  AttachmentRef,
  InteractionRequest,
  Message,
  PersonalSettings,
  ProviderAccount,
  ProviderAvailability,
  QueueItem,
  ReasoningEffort,
  Thread,
  TurnCheckpoint,
  UpdateAgentInput,
} from "@sapbot/contracts";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Eraser,
  HelpCircle,
  Lock,
  MoreHorizontal,
  PanelRight,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  Sparkles,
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
import { createRafScrollScheduler } from "../../../../shared/composer-perf.js";
import {
  computeThreadVirtualWindow,
  resolveChatThinkingAndQueueState,
  THREAD_VIRTUALIZATION_THRESHOLD,
} from "../../../../shared/streaming-markdown.js";
import { useI18n } from "../../i18n.js";
import { ACCENT_HEX, BotAvatar } from "../BotAvatar.js";
import { ChatComposer, type ChatComposerHandle, type ReplyQuoteTarget } from "../ChatComposer.js";
import { InteractionCards } from "../InteractionCards.js";
import { MotionReveal, SAPBOT_FAST_SPRING } from "../MotionPrimitives.js";
import { ProviderModelPicker } from "../ProviderModelPicker.js";
import { SapBotMark } from "../SapBotMark.js";
import { ThreadTabsBar } from "../ThreadTabsBar.js";
import { MemoizedMessageCard, StreamingElapsedBadge } from "./MessageCard.js";

export interface ChatWorkspaceViewProps {
  selectedAgent: Agent | null;
  agents: Agent[];
  threads: Thread[];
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
  confirmClearThread: boolean;
  setConfirmClearThread: Dispatch<SetStateAction<boolean>>;
  bannerError: string | null;
  setBannerError: Dispatch<SetStateAction<string | null>>;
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
  onMessageOpenWorkspaceFile: (relativePath: string) => void;
  onMessageOpenExternalLink: (url: string) => void;
  onMessageOpenMediaLightbox: (att: AttachmentRef) => void;
  onMessageOpenAttachmentPreview?: (att: AttachmentRef) => void;
  onMessageOpenContextMenu: (message: Message, x: number, y: number) => void;
  onDismissSelectedAgentError: () => void;
  onMessageRetry: (message: Message) => void;
  onMessageEdit: (message: Message) => void;
  onMessageDelete: (messageId: string) => void;
  threadCheckpoints?: Record<string, TurnCheckpoint>;
  restoringCheckpointId?: string | null;
  onRestoreCheckpoint?: (checkpoint: TurnCheckpoint) => void | Promise<void>;
}

export const ChatWorkspaceView = memo(function ChatWorkspaceView({
  selectedAgent,
  agents,
  threads,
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
  confirmClearThread,
  setConfirmClearThread,
  bannerError,
  setBannerError,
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
  const pinToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const activeAgentId = selectedAgent?.id ?? null;
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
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
    scroller.scrollTop = scroller.scrollHeight;
    lastScrollTopRef.current = scroller.scrollTop;
  };

  const scheduleSnapToBottom = () => {
    scrollSchedulerRef.current?.schedule(chatScrollRef.current, (nextTop) => {
      lastScrollTopRef.current = nextTop;
    });
  };

  useLayoutEffect(() => {
    rowHeightsRef.current.clear();
    pinToBottomRef.current = true;
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    snapChatToBottom();
    scheduleSnapToBottom();
  }, [activeAgentId, selectedThreadId]);

  useLayoutEffect(() => {
    if (suppressNextAutoScrollRef?.current) {
      suppressNextAutoScrollRef.current = false;
      return;
    }
    if (loadingEarlier || !pinToBottomRef.current || !isNearBottomRef.current) return;
    scheduleSnapToBottom();
  }, [loadingThreadMessages, visibleMessages.length, loadingEarlier]);

  useEffect(() => {
    const inner = scrollInnerRef.current;
    if (!inner || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (suppressNextAutoScrollRef?.current) {
        suppressNextAutoScrollRef.current = false;
        return;
      }
      if (!pinToBottomRef.current || !isNearBottomRef.current || loadingEarlier) return;
      scheduleSnapToBottom();
    });
    observer.observe(inner);
    return () => observer.disconnect();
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
      className="sapbot-matte-panel relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] border"
    >
      {isDraggingFiles && selectedAgent && (
        <div className="sapbot-matte-panel pointer-events-none absolute inset-4 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-emerald-500/80 px-6 text-center shadow-2xl">
          <div className="flex flex-col items-center gap-2 text-slate-100">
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
          <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-slate-800/70 px-4">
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
              title={t(
                "Click to toggle quick model & effort controls",
                "Klik untuk membuka pengaturan cepat model & penalaran",
              )}
              className="sapbot-matte-pill app-no-drag inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 transition hover:border-zinc-500"
            >
              <BotAvatar
                accent={selectedAgent.accent}
                shape={selectedAgent.avatarShape}
                color={selectedAgent.chatColor}
                size={22}
              />
              <span className="max-w-44 truncate text-[13px] font-semibold text-slate-100">
                {selectedAgent.name}
              </span>
            </button>

            <div className="app-no-drag relative flex flex-1 items-center justify-end gap-1.5">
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
                      : "sapbot-matte-pill text-slate-400 hover:border-zinc-500 hover:text-slate-100"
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
                    <div className="absolute right-0 top-10 z-40 w-52 rounded-2xl border border-slate-700 bg-slate-900 p-1.5 text-xs shadow-2xl">
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          setHeaderSearchOpen((v) => !v);
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                      >
                        <Search className="h-3.5 w-3.5 text-slate-300" />
                        <span>{t("Search chat", "Cari obrolan")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          setSideQuestionOpen((v) => !v);
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                      >
                        <HelpCircle className="h-3.5 w-3.5 text-[#8F59F9]" />
                        <span>{t("Ephemeral side question", "Tanya sampingan cepat")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          setPinnedOnlyFilter((v) => !v);
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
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
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                      >
                        <Pin className="h-3.5 w-3.5 text-slate-300" />
                        <span>{t("All pins (across threads)", "Semua sematan (semua utas)")}</span>
                      </button>
                      <div className="my-1 border-t border-slate-800" />
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderMenuOpen(false);
                          onOpenEditAgentModal(selectedAgent);
                        }}
                        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                      >
                        <Settings className="h-3.5 w-3.5 text-slate-400" />
                        <span>{t("Configure agent", "Atur agen")}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setInspectorOpen((v) => !v)}
                aria-label={t("Toggle workspace inspector", "Buka/tutup inspektor workspace")}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-medium transition ${
                  inspectorOpen
                    ? "sapbot-active-chip"
                    : "sapbot-matte-pill text-slate-300 hover:border-zinc-500"
                }`}
              >
                <PanelRight className="h-3.5 w-3.5" />
                <span>{t("Inspect", "Inspeksi")}</span>
              </button>
            </div>
          </header>

          {modelBarOpen && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 px-4 py-2">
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
                  className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 focus:border-zinc-500 focus:outline-none"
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
                      : "border-slate-800 text-slate-400 hover:bg-slate-800"
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  {t("Fast", "Cepat")}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void onUpdateAgent({
                      id: selectedAgent.id,
                      ultrafast: !selectedAgent.ultrafast,
                    })
                  }
                  title={t("Toggle Ultrafast Tier", "Alihkan Tier Ultra Cepat")}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                    selectedAgent.ultrafast
                      ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
                      : "border-slate-800 text-slate-400 hover:bg-slate-800"
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  {t("Ultrafast", "Ultra Cepat")}
                </button>

                {selectedThread && (
                  <div className="sapbot-matte-card flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] text-slate-400">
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
                          className="rounded px-1 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearThread(true)}
                        title={t("Clear thread messages", "Bersihkan pesan thread")}
                        className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-slate-700"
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
            <div className="flex items-center gap-2 border-b border-slate-800/70 bg-slate-900/40 px-4 py-2">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <input
                aria-label={t("Search messages in thread", "Cari pesan di utas ini")}
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
                placeholder={t("Search messages in this thread...", "Cari pesan di utas ini...")}
                className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="button"
                aria-label={t("Close thread search", "Tutup pencarian utas")}
                onClick={() => {
                  setChatSearchQuery("");
                  setHeaderSearchOpen(false);
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {sideQuestionOpen && (
            <div className="border-b border-violet-500/30 bg-violet-950/20 px-4 py-2.5">
              <div className="mx-auto w-full max-w-[1040px] space-y-2">
                <div className="flex items-center gap-2">
                  <HelpCircle className="h-4 w-4 text-violet-400" />
                  <span className="text-xs font-semibold text-violet-200">
                    {t("Ephemeral Side Question", "Pertanyaan Sampingan Cepat")}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {t(
                      "Answers using current thread context without saving to conversation history.",
                      "Menjawab menggunakan konteks thread saat ini tanpa menyimpan ke riwayat percakapan.",
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={t("Close side question", "Tutup tanya sampingan")}
                    onClick={() => setSideQuestionOpen(false)}
                    className="ml-auto text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    aria-label={t("Side question prompt", "Pertanyaan sampingan")}
                    value={sideQuestionPrompt}
                    onChange={(e) => setSideQuestionPrompt(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void onAskSideQuestion();
                    }}
                    placeholder={t("Ask a quick question on the side...", "Tanyakan sesuatu secara cepat...")}
                    className="flex-1 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={sideQuestionLoading || !sideQuestionPrompt.trim()}
                    onClick={() => void onAskSideQuestion()}
                    className="rounded-xl bg-violet-500 px-3 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-violet-400 disabled:opacity-40"
                  >
                    {sideQuestionLoading ? t("Asking...", "Bertanya...") : t("Ask", "Tanya")}
                  </button>
                </div>
                {sideQuestionAnswer && (
                  <div className="rounded-xl border border-violet-500/30 bg-slate-900/90 p-3 text-xs leading-relaxed text-slate-200">
                    <p className="whitespace-pre-wrap">{sideQuestionAnswer}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {bannerError && (
            <div
              role="alert"
              className="flex items-center justify-between border-b border-rose-500/30 bg-rose-950/60 px-4 py-2 text-xs text-rose-200"
            >
              <span>{bannerError}</span>
              <button
                type="button"
                aria-label={t("Dismiss error", "Tutup galat")}
                onClick={() => setBannerError(null)}
                className="rounded p-0.5 hover:bg-rose-900/50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {selectedThread?.compactedSummary && (
            <div className="border-b border-slate-800/70 bg-slate-900/40 px-4 py-1.5 text-[11px] text-slate-400">
              <strong className="text-slate-200">
                {t("Compacted Summary Active:", "Ringkasan Padat Aktif:")}
              </strong>{" "}
              <span className="line-clamp-1">{selectedThread.compactedSummary}</span>
            </div>
          )}

          <div
            ref={chatScrollRef}
            onWheel={(e) => {
              if (e.deltaY < -4) {
                const el = e.currentTarget;
                const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
                if (!near) {
                  pinToBottomRef.current = false;
                  scrollSchedulerRef.current?.cancel();
                }
              }
            }}
            onScroll={(e) => {
              const el = e.currentTarget;
              virtualScrollStateRef.current = {
                scrollTop: el.scrollTop,
                viewportHeight: el.clientHeight || 900,
              };
              scheduleVirtualCheck();
              const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
              const scrolledUp = el.scrollTop < lastScrollTopRef.current - 4;
              lastScrollTopRef.current = el.scrollTop;
              if (scrolledUp && !near) {
                pinToBottomRef.current = false;
                scrollSchedulerRef.current?.cancel();
              } else if (near && !loadingThreadMessages) {
                pinToBottomRef.current = true;
              }
              const effectiveNear = pinToBottomRef.current || near;
              isNearBottomRef.current = effectiveNear;
              setShowScrollToBottom(!effectiveNear && el.scrollHeight > el.clientHeight + 80);
            }}
            style={
              personalSettings.chatBackground === "grid"
                ? {
                    backgroundImage: "radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px)",
                    backgroundSize: "20px 20px",
                  }
                : personalSettings.chatBackground === "dots"
                  ? {
                      backgroundImage: "radial-gradient(rgba(148, 163, 184, 0.16) 1.5px, transparent 1.5px)",
                      backgroundSize: "16px 16px",
                    }
                  : personalSettings.chatBackground === "aurora"
                    ? {
                        backgroundImage:
                          "radial-gradient(circle at 20% 15%, rgba(148, 163, 184, 0.08), transparent 45%), radial-gradient(circle at 80% 80%, rgba(16, 185, 129, 0.08), transparent 45%)",
                      }
                    : undefined
            }
            className="flex-1 overflow-y-auto px-4 pt-5 pb-14 sm:px-6"
          >
            <div ref={scrollInnerRef} className="mx-auto w-full max-w-[1040px] space-y-7">
              {loadingThreadMessages && visibleMessages.length === 0 ? (
                <div className="sapbot-matte-card flex items-center justify-center gap-2 rounded-2xl border p-8 text-xs text-slate-400">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-slate-400" />
                  <span>{t("Loading conversation...", "Memuat percakapan...")}</span>
                </div>
              ) : visibleMessages.length === 0 ? (
                <MotionReveal className="sapbot-matte-card rounded-2xl border p-8 text-center">
                  <div className="mx-auto mb-3 flex justify-center">
                    <BotAvatar
                      accent={selectedAgent.accent}
                      shape={selectedAgent.avatarShape}
                      color={selectedAgent.chatColor}
                      size={46}
                      running={selectedAgent.status === "running"}
                    />
                  </div>
                  <h2 className="sapbot-display text-sm font-semibold text-slate-100">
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
                        : t(`${selectedAgent.name} is ready`, `${selectedAgent.name} siap`)}
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-400">
                    {selectedAgent.role || t("Workspace-isolated AI agent.", "Agen AI terisolasi workspace.")}{" "}
                    {t("Messages run inside ", "Pesan berjalan di dalam ")}
                    <code className="text-slate-200">{selectedAgent.workspacePath}</code>{" "}
                    {t(
                      "and stay synced live with your paired iPhone.",
                      "dan tetap tersinkronisasi langsung dengan iPhone yang dipasangkan.",
                    )}
                  </p>
                  {!pinnedOnlyFilter && !chatSearchQuery && (
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      {[
                        t("Summarize the repository architecture", "Ringkas arsitektur repositori"),
                        t(
                          "Find and fix any TypeScript or lint issues",
                          "Temukan dan perbaiki masalah TypeScript atau lint",
                        ),
                        t(
                          "Run the test suite and report coverage",
                          "Jalankan rangkaian tes dan laporkan cakupannya",
                        ),
                      ].map((starter) => (
                        <button
                          key={starter}
                          type="button"
                          onClick={() => composerRef.current?.setText(starter)}
                          className="sapbot-matte-inset sapbot-press inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs text-slate-300 transition hover:border-zinc-500 hover:text-slate-100"
                        >
                          <Sparkles className="h-3 w-3 text-slate-400" />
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
                        className="sapbot-matte-pill rounded-full border px-3.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-zinc-500 hover:text-slate-100 disabled:opacity-50"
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
                        if (currentVirtualWindow.virtualized) {
                          return (
                            <div
                              key={msg.id}
                              ref={(el) => {
                                if (!el) return;
                                const h = el.offsetHeight + 28;
                                if (h > 28 && rowHeightsRef.current.get(msg.id) !== h) {
                                  rowHeightsRef.current.set(msg.id, h);
                                }
                              }}
                              className={idx < visibleMessages.length - 6 ? "sapbot-message-item" : undefined}
                            >
                              {card}
                            </div>
                          );
                        }
                        return idx < visibleMessages.length - 6 ? (
                          <div key={msg.id} className="sapbot-message-item">
                            {card}
                          </div>
                        ) : (
                          card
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
                        <div className="sapbot-matte-card flex items-center justify-between gap-2 rounded-[18px] rounded-bl-[4px] border px-4 py-3 text-xs text-slate-400">
                          <span className="inline-flex items-center gap-2">
                            <span className="inline-flex items-center gap-1" aria-hidden="true">
                              <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            </span>
                            <span className="font-medium text-slate-300">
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
                              <div className="font-semibold text-amber-100">
                                {t(
                                  "Governance Draft Awaiting Owner Approval",
                                  "Draf Tata Kelola Menunggu Persetujuan Owner",
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-amber-200/80">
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
                              className="rounded-xl bg-amber-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 transition hover:bg-amber-400"
                            >
                              {t("Review Full Draft & Admin PIN", "Tinjau Draf Penuh & Admin PIN")}
                            </button>
                          ) : null}
                        </div>
                        <div className="mt-2 line-clamp-2 rounded-lg border border-amber-500/25 bg-slate-950/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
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
              <InteractionCards
                interactions={pendingInteractions.filter(
                  (item) =>
                    item.agentId === selectedAgent.id &&
                    (!selectedThreadId || item.threadId === selectedThreadId),
                )}
                onResolved={onResolveInteraction}
              />
              <div ref={bottomRef} className="h-8 shrink-0" />
            </div>
          </div>

          <div className="relative px-4 pt-1.5 pb-3.5">
            <AnimatePresence>
              {showScrollToBottom && (
                <motion.button
                  type="button"
                  initial={{ opacity: 0, y: 8, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.95 }}
                  transition={SAPBOT_FAST_SPRING}
                  onClick={() => {
                    pinToBottomRef.current = true;
                    isNearBottomRef.current = true;
                    const scroller = chatScrollRef.current;
                    if (scroller) {
                      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
                    } else {
                      bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
                    }
                    setShowScrollToBottom(false);
                  }}
                  aria-label={t("Jump to latest messages", "Lompat ke pesan terbaru")}
                  className="sapbot-matte-pill sapbot-press absolute -top-11 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[11px] font-medium text-slate-100 shadow-lg"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  <span>{t("Latest messages", "Pesan terbaru")}</span>
                </motion.button>
              )}
            </AnimatePresence>
            <div className="mx-auto w-full max-w-[1040px] space-y-2">
              {queuedPrompts.length > 0 && (
                <div className="sapbot-matte-card space-y-1.5 rounded-2xl border p-2.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
                    <span>
                      {t("Queued Prompts", "Antrean Prompt")} ({queuedPrompts.length})
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {queuedPrompts.map((item, idx) => {
                      const isEditing = editingQueueId === item.id;
                      return (
                        <div
                          key={item.id}
                          className="sapbot-matte-inset flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] text-slate-200"
                        >
                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void onSaveQueueEdit(item.id);
                              }}
                              className="flex flex-1 items-center gap-1.5"
                            >
                              <input
                                type="text"
                                value={editingQueueDraft}
                                onChange={(e) => setEditingQueueDraft(e.target.value)}
                                className="sapbot-matte-inset flex-1 rounded-lg border px-2 py-0.5 text-[11px] text-slate-100 focus:border-zinc-500 focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="sapbot-matte-pill rounded-lg border p-1 text-slate-200 hover:border-zinc-500"
                                title={t("Save", "Simpan")}
                              >
                                <Check className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingQueueId(null);
                                  setEditingQueueDraft("");
                                }}
                                className="rounded-lg p-1 text-slate-500 hover:text-slate-300"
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
                                    onClick={() => {
                                      setEditingQueueId(item.id);
                                      setEditingQueueDraft(item.prompt);
                                    }}
                                    title={t("Edit queued prompt", "Edit prompt antrean")}
                                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => void onReorderQueue(item.id, "up")}
                                    title={t("Move up", "Geser naik")}
                                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-30"
                                  >
                                    <ArrowUp className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === queuedPrompts.length - 1}
                                    onClick={() => void onReorderQueue(item.id, "down")}
                                    title={t("Move down", "Geser turun")}
                                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-30"
                                  >
                                    <ArrowDown className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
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
                                    className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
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
                      className="sapbot-solid-accent rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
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

              <ChatComposer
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
                onSend={onSend}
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
          <SapBotMark className="mb-4 h-14 w-14 text-slate-100" accentColor={logoAccentHex} />
          <h1 className="text-lg font-semibold text-slate-100">
            {t("Welcome to SapBot", "Selamat Datang di SapBot")}
          </h1>
          <p className="mt-1 max-w-sm text-xs text-slate-400">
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
                className="sapbot-matte-pill inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-medium text-slate-200 transition hover:border-zinc-500"
              >
                {t("Import Setup Bundle", "Impor Bundel Setup")}
              </button>
            )}
          </div>
        </div>
      )}
    </main>
  );
});
