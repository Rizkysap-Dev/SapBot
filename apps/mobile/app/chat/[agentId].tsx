import type {
  Agent,
  Message,
  MessageBlock,
  MessageSearchHit,
  PermissionMode,
  PromptTemplate,
  ProviderAccount,
  ProviderAvailability,
  QueueItem,
  ReasoningEffort,
  ResolveInteractionInput,
  Thread,
  ToolCallRecord,
  TurnCheckpoint,
  WorkspaceFileEntry,
} from "@sapbot/contracts";
import {
  formatModelDisplayName,
  isAutonomousPermissionMode,
  selectDisplayCheckpointByMessage,
} from "@sapbot/contracts";
import { randomUUID } from "expo-crypto";
import { Redirect, Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { BridgeHttpError } from "../../src/client";
import { useAppPinLock } from "../../src/components/AppPinLockGate";
import { isAdminPinRequiredError, isAdminPinUnconfiguredError } from "../../src/components/agents/shared";
import { WorkspaceHubTabView } from "../../src/components/agents/WorkspaceHubTabView";
import { BiometricRemotePinButton } from "../../src/components/BiometricRemotePinButton";
import { AgentInspectorModal } from "../../src/components/chat/AgentInspectorModal";
import { ChatComposer } from "../../src/components/chat/ChatComposer";
import { ChatMessageBubble } from "../../src/components/chat/ChatMessageBubble";
import {
  AttachModal,
  BlockInspectorModal,
  CheckpointsModal,
  LightboxModal,
  MessageContextModal,
  ToolInspectorModal,
} from "../../src/components/chat/ChatModals";
import { FilePreviewModal, SearchMessagesModal } from "../../src/components/chat/ChatSearchAndPreviewModals";
import { ModelPickerSheet } from "../../src/components/chat/ModelPickerSheet";
import { ThreadDrawerModal, ThreadStrip } from "../../src/components/chat/ThreadDrawerModal";
import { ExpandableTextArea } from "../../src/components/ExpandableTextArea";
import { KeyboardSheetModal, useKeyboardHeight } from "../../src/components/KeyboardSheetModal";
import { MobileBotAvatar } from "../../src/components/MobileBotAvatar";
import { MobileIcon } from "../../src/components/MobileIcons";
import { MobileInteractionCard } from "../../src/components/MobileInteractionCard";
import { MotionEntrance, MotionPressable } from "../../src/components/MobileMotion";
import { HorizonShell } from "../../src/components/MobileShell";
import { confirmTurboModeEnable } from "../../src/components/turboWarning";
import { useHost } from "../../src/context/HostContext";
import { useChatAttachments } from "../../src/hooks/useChatAttachments";
import { useChatVoice } from "../../src/hooks/useChatVoice";
import { useThreadDraft } from "../../src/hooks/useThreadDraft";
import { useI18n } from "../../src/i18n";
import { isLikelyNetworkOfflineError, OutboxFullError } from "../../src/offline/outbox";
import { getPairedHostKey } from "../../src/pairing";
import { notificationHostKey } from "../../src/push/notificationRouting";
import { createChatStyles } from "../../src/styles/chatStyles";
import { MOBILE_ACCENT_HEX, useHorizonPalette } from "../../src/theme";
import {
  buildQuotedMessagePrompt,
  confirmDestructiveAction,
  EARLIER_MESSAGE_PAGE_SIZE,
  formatReplyQuoteSnippet,
  INITIAL_MESSAGE_WINDOW_LIMIT,
  type ReplyQuoteTarget,
  safeDecodeRouteParam,
} from "../../src/utils/chatHelpers";
import { copyToClipboard } from "../../src/utils/clipboard";

export default function AgentChatScreen() {
  const { host, booting } = useHost();
  const { agentId, threadId, notificationHost } = useLocalSearchParams<{
    agentId: string;
    threadId?: string;
    notificationHost?: string;
  }>();
  if (notificationHost && !booting && (!host || notificationHostKey(host) !== notificationHost)) {
    return <Redirect href="/agents" />;
  }
  const requestedThread = typeof threadId === "string" && notificationHost ? threadId : null;
  return (
    <AgentChatWorkspace
      key={JSON.stringify([host ? getPairedHostKey(host) : null, agentId, requestedThread])}
      requestedThread={requestedThread}
    />
  );
}
function AgentChatWorkspace({ requestedThread }: { requestedThread: string | null }) {
  const router = useRouter();
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const styles = useMemo(() => createChatStyles(palette), [palette]);
  const { agentId: rawAgentId } = useLocalSearchParams<{ agentId: string }>();
  const agentId = safeDecodeRouteParam(rawAgentId);
  const {
    booting,
    host,
    hostPlatform,
    client,
    wsConnectedEpoch,
    agents,
    pendingInteractions,
    sessionAdminPin,
    setSessionAdminPin,
    setActiveAgentId,
    refreshAgents,
    resolveInteraction,
    subscribeEvents,
    setChatVoiceActive,
    enqueueOfflineMessage,
    outboxItems,
  } = useHost();
  const [canvasSheetOpen, setCanvasSheetOpen] = useState(false);
  const [globalTurbo, setGlobalTurbo] = useState(false);
  useEffect(() => {
    if (!client) {
      setGlobalTurbo(false);
      return;
    }
    let live = true;
    void client
      .getServerSettings()
      .then((s) => {
        if (live) setGlobalTurbo(s.globalTurboModeEnabled);
      })
      .catch(() => {});
    const off = subscribeEvents((e) => {
      if (e.type === "settings.changed") {
        live = false;
        setGlobalTurbo(e.globalTurboModeEnabled);
      }
    });
    return () => {
      live = false;
      off();
    };
  }, [client, wsConnectedEpoch, subscribeEvents]);
  const isVpsHost = host?.mode === "vps" || hostPlatform === "linux";
  const hostBadgeName = isVpsHost ? "VPS" : hostPlatform === "win32" ? "Windows" : "Mac";
  const { runWithPickerGuard } = useAppPinLock();

  const agent = useMemo(() => agents.find((a) => a.id === agentId) ?? null, [agents, agentId]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(agent?.activeThreadId ?? null);
  const threadIdRef = useRef<string | null>(threadId);
  threadIdRef.current = threadId;
  const activeThreadFallbackRef = useRef<string | null>(agent?.activeThreadId ?? null);
  activeThreadFallbackRef.current = agent?.activeThreadId ?? null;
  const awaitingFirstThreadAgentRef = useRef<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(true);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileEntry[]>([]);
  const [draft, setDraft] = useThreadDraft(threadId, "");
  const [sending, setSending] = useState(false);
  const sendInFlight = useRef(false);
  const previewingCheckpointRef = useRef(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [agentInspectorOpen, setAgentInspectorOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [customModelDraft, setCustomModelDraft] = useState("");
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [pendingPrivilegedPatch, setPendingPrivilegedPatch] = useState<{
    patch: {
      permissionMode?: PermissionMode;
      computerUse?: boolean;
      providerId?: Agent["providerId"];
      model?: string;
      preferredAccountId?: string | null;
      reasoningEffort?: ReasoningEffort;
    };
    label: string;
  } | null>(null);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);
  const [savingPrivilege, setSavingPrivilege] = useState(false);
  const [pendingAdminPinAction, setPendingAdminPinAction] = useState<
    | {
        kind: "interaction";
        input: ResolveInteractionInput;
        label: string;
        error: string | null;
        busy: boolean;
        configured: boolean | null;
      }
    | {
        kind: "checkpoint";
        checkpoint: TurnCheckpoint;
        tree: string;
        count: number;
        label: string;
        error: string | null;
        busy: boolean;
        configured: boolean | null;
      }
    | null
  >(null);
  const [replyTarget, setReplyTarget] = useThreadDraft<ReplyQuoteTarget | null>(threadId, null);
  const [threadCheckpoints, setThreadCheckpoints] = useState<TurnCheckpoint[]>([]);
  const [checkpointsModalOpen, setCheckpointsModalOpen] = useState(false);
  const [restoringCheckpointId, setRestoringCheckpointId] = useState<string | null>(null);
  const [contextMessage, setContextMessage] = useState<Message | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [expandedReasoningIds, setExpandedReasoningIds] = useState<Record<string, boolean>>({});
  const [inspectedTool, setInspectedTool] = useState<ToolCallRecord | null>(null);
  const [inspectedBlock, setInspectedBlock] = useState<MessageBlock | null>(null);
  const [htmlViewMode, setHtmlViewMode] = useState<"preview" | "source">("preview");
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<MessageSearchHit[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchingMessages, setSearchingMessages] = useState(false);
  const [managedThread, setManagedThread] = useState<Thread | null>(null);
  const [renameThreadDraft, setRenameThreadDraft] = useState("");
  const [managingThreadBusy, setManagingThreadBusy] = useState(false);
  const [threadManageError, setThreadManageError] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [creatingThread, setCreatingThread] = useState(false);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [agentQuickSheetOpen, setAgentQuickSheetOpen] = useState(false);
  const [editAgentSheetOpen, setEditAgentSheetOpen] = useState(false);
  const [editAgentNameDraft, setEditAgentNameDraft] = useState("");
  const [editAgentRoleDraft, setEditAgentRoleDraft] = useState("");
  const [editAgentPromptDraft, setEditAgentPromptDraft] = useState("");
  const [savingAgentEdit, setSavingAgentEdit] = useState(false);
  const [editAgentError, setEditAgentError] = useState<string | null>(null);

  const listRef = useRef<FlatList<Message> | null>(null);
  const isNearBottomRef = useRef(true);
  const detachedWindowRef = useRef(false);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const { keyboardVisible } = useKeyboardHeight();
  const { height: windowHeight } = useWindowDimensions();

  const handleVoiceTranscript = useCallback(
    (transcript: string) => {
      setDraft((prev) => (prev ? `${prev} ${transcript}` : transcript));
    },
    [setDraft],
  );

  const {
    dictating,
    transcribingVoice,
    speakingMessageId,
    handleVoiceDictation,
    handleSpeakMessage,
    cleanupVoiceResources,
  } = useChatVoice({
    client,
    scopeKey: threadId,
    mountedRef,
    strings,
    onTranscript: handleVoiceTranscript,
    onError: setSendError,
    onVoiceActivityChange: setChatVoiceActive,
  });

  const showActionNotice = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    setActionNotice(msg);
    if (actionNoticeTimerRef.current) clearTimeout(actionNoticeTimerRef.current);
    actionNoticeTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setActionNotice(null);
    }, 2600);
  }, []);

  const {
    attachments,
    setAttachments,
    previewFile,
    closeFilePreview,
    attachModalOpen,
    setAttachModalOpen,
    attachFileName,
    setAttachFileName,
    attachTextBody,
    setAttachTextBody,
    attachError,
    setAttachError,
    stagingAttachment,
    handleStageTextAttachment,
    handlePickPhoto,
    handlePickDocument,
    handleOpenFilePreview,
    handleDownloadOrShareFile,
  } = useChatAttachments({
    threadId,
    client,
    agentId,
    mountedRef,
    strings,
    t,
    runWithPickerGuard,
    showActionNotice,
  });

  const invertedMessages = useMemo(() => [...messages].reverse(), [messages]);

  const scrollMessagesToEnd = useCallback((animated: boolean) => {
    if (!mountedRef.current) return;
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    listRef.current?.scrollToOffset({ offset: 0, animated });
  }, []);

  useEffect(() => {
    const events =
      Platform.OS === "ios"
        ? (["keyboardWillShow", "keyboardDidShow"] as const)
        : (["keyboardDidShow"] as const);
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const subs = events.map((eventName) =>
      Keyboard.addListener(eventName, () => {
        if (!isNearBottomRef.current) return;
        requestAnimationFrame(() => scrollMessagesToEnd(eventName === "keyboardWillShow"));
        const timer = setTimeout(() => {
          if (isNearBottomRef.current) {
            scrollMessagesToEnd(true);
          }
        }, 180);
        timers.push(timer);
      }),
    );
    return () => {
      for (const sub of subs) sub.remove();
      for (const timer of timers) clearTimeout(timer);
    };
  }, [scrollMessagesToEnd]);

  const agentInteractions = useMemo(
    () => pendingInteractions.filter((item) => item.agentId === agentId),
    [pendingInteractions, agentId],
  );

  const mergeIncomingMessages = useCallback((prev: Message[], incoming: Message[]): Message[] => {
    if (!incoming.length) return [];
    prev = prev.filter((m) => m.threadId === incoming[0]?.threadId);
    if (!prev.length) return incoming;
    const prevById = new Map(prev.map((m) => [m.id, m]));
    const incomingIds = new Set(incoming.map((m) => m.id));
    const merged = incoming.map((msg) => {
      const existing = prevById.get(msg.id);
      if (!existing) return msg;
      if (
        existing.status !== "streaming" &&
        (msg.status === "streaming" || existing.updatedAt > msg.updatedAt)
      )
        return existing;
      if (msg.status === "streaming" && existing.status === "streaming") {
        return {
          ...msg,
          content: existing.content.length > msg.content.length ? existing.content : msg.content,
          reasoning:
            (existing.reasoning?.length ?? 0) > (msg.reasoning?.length ?? 0)
              ? existing.reasoning
              : msg.reasoning,
        };
      }
      return msg;
    });
    for (const existing of prev) {
      // Preserve in-flight streaming placeholders not yet committed to DB, without resurrecting
      // deleted or compacted historical messages on reconnect.
      if (!incomingIds.has(existing.id) && existing.status === "streaming") {
        merged.push(existing);
      }
    }
    return merged.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, []);

  const initialThread = useRef(requestedThread);
  const [unresolvedThread, setUnresolvedThread] = useState(Boolean(requestedThread));
  const loadErrorLabel = useRef(strings.chatLoadError);
  loadErrorLabel.current = strings.chatLoadError;
  const loadInitial = useCallback(
    async (opts?: { preserveScroll?: boolean }) => {
      if (!client || !agentId) {
        setLoadingMessages(false);
        return;
      }
      const seq = ++loadSeqRef.current;
      setLoadingMessages(true);
      try {
        const [threadList, pending, promptList, providerList, accountList, fileList] = await Promise.all([
          client.listThreads(agentId),
          client.listQueue(agentId),
          client.listPromptTemplates().catch(() => []),
          client.listProviders().catch(() => []),
          client.listProviderAccounts().catch(() => []),
          client.listAgentFiles(agentId).catch(() => []),
        ]);
        if (!mountedRef.current || loadSeqRef.current !== seq) return;
        setThreads(threadList);
        setQueueItems(pending);
        setPrompts(promptList);
        setProviders(providerList);
        setAccounts(accountList);
        setWorkspaceFiles(fileList.filter((f) => !f.isDirectory));
        const currentId = initialThread.current ?? threadIdRef.current;
        if (initialThread.current && !threadList.some((thread) => thread.id === initialThread.current)) {
          return;
        }
        initialThread.current = null;
        setUnresolvedThread(false);
        const active =
          (currentId && threadList.some((t) => t.id === currentId) ? currentId : null) ??
          activeThreadFallbackRef.current ??
          threadList[0]?.id ??
          null;
        threadIdRef.current = active;
        setThreadId(active);
        if (active) {
          const [windowed, checkpoints] = await Promise.all([
            client.readMessageWindow(active, { limit: INITIAL_MESSAGE_WINDOW_LIMIT }),
            client.listThreadCheckpoints(active).catch(() => []),
          ]);
          if (!mountedRef.current || loadSeqRef.current !== seq || threadIdRef.current !== active) return;
          detachedWindowRef.current = false;
          setMessages((prev) => mergeIncomingMessages(prev, windowed));
          setThreadCheckpoints(checkpoints);
          setHasEarlierMessages(windowed.length >= INITIAL_MESSAGE_WINDOW_LIMIT);
          if (!opts?.preserveScroll || isNearBottomRef.current) {
            isNearBottomRef.current = true;
            setShowJumpToBottom(false);
            requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: false }));
          }
        } else {
          detachedWindowRef.current = false;
          setMessages([]);
          setThreadCheckpoints([]);
          setHasEarlierMessages(false);
          isNearBottomRef.current = true;
          setShowJumpToBottom(false);
        }
      } catch (err) {
        if (!mountedRef.current || loadSeqRef.current !== seq) return;
        setSendError(err instanceof Error ? err.message : loadErrorLabel.current);
      } finally {
        if (mountedRef.current && loadSeqRef.current === seq) {
          setLoadingMessages(false);
        }
      }
    },
    [client, agentId, mergeIncomingMessages],
  );

  const handleSelectThread = async (nextThreadId: string) => {
    if (!client) return;
    const seq = ++loadSeqRef.current;
    detachedWindowRef.current = false;
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    threadIdRef.current = nextThreadId;
    setThreadId(nextThreadId);
    setMessages([]);
    setThreadCheckpoints([]);
    awaitingFirstThreadAgentRef.current = null;
    setLoadingMessages(true);
    setHasEarlierMessages(false);
    try {
      const [windowed, checkpoints] = await Promise.all([
        client.readMessageWindow(nextThreadId, { limit: INITIAL_MESSAGE_WINDOW_LIMIT }),
        client.listThreadCheckpoints(nextThreadId).catch(() => []),
      ]);
      if (!mountedRef.current || loadSeqRef.current !== seq || threadIdRef.current !== nextThreadId) return;
      detachedWindowRef.current = false;
      setMessages((prev) => mergeIncomingMessages(prev, windowed));
      setThreadCheckpoints(checkpoints);
      setHasEarlierMessages(windowed.length >= INITIAL_MESSAGE_WINDOW_LIMIT);
      requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: false }));
    } catch (err) {
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      setSendError(err instanceof Error ? err.message : strings.chatLoadThreadError);
    } finally {
      if (mountedRef.current && loadSeqRef.current === seq) {
        setLoadingMessages(false);
      }
    }
  };

  const handleLoadEarlierMessages = async () => {
    if (!client || !threadId || loadingEarlier || messages.length === 0) return;
    const targetThreadId = threadId;
    const firstId = messages[0]?.id;
    if (!firstId) return;
    const seq = loadSeqRef.current;
    setLoadingEarlier(true);
    try {
      const windowMsgs = await client.readMessageWindow(targetThreadId, {
        aroundMessageId: firstId,
        before: EARLIER_MESSAGE_PAGE_SIZE,
        after: 0,
      });
      if (!mountedRef.current || loadSeqRef.current !== seq || threadIdRef.current !== targetThreadId) return;
      const beforeAnchor = windowMsgs.filter((m) => m.id !== firstId);
      setMessages((prev) => {
        const existing = new Set(prev.map((m) => m.id));
        const prepended = beforeAnchor.filter((m) => !existing.has(m.id));
        return prepended.length > 0 ? [...prepended, ...prev] : prev;
      });
      setHasEarlierMessages(beforeAnchor.length >= EARLIER_MESSAGE_PAGE_SIZE);
    } catch (err) {
      if (mountedRef.current) {
        setSendError(err instanceof Error ? err.message : strings.chatLoadEarlierError);
      }
    } finally {
      if (mountedRef.current) {
        setLoadingEarlier(false);
      }
    }
  };

  const handleSearchMessages = async () => {
    if (!client || !agentId) return;
    const q = searchQuery.trim();
    setSearchError(null);
    if (!q) {
      setSearchHits([]);
      return;
    }
    setSearchingMessages(true);
    try {
      const hits = await client.searchMessagesFts(q, { agentId, limit: 25 });
      if (mountedRef.current) {
        setSearchHits(hits);
      }
    } catch (err) {
      if (mountedRef.current) {
        setSearchError(err instanceof Error ? err.message : strings.chatSearchFailed);
      }
    } finally {
      if (mountedRef.current) {
        setSearchingMessages(false);
      }
    }
  };

  const handleJumpToHit = async (hit: MessageSearchHit) => {
    if (!client) return;
    const seq = ++loadSeqRef.current;
    setSearchModalOpen(false);
    setSearchError(null);
    isNearBottomRef.current = false;
    threadIdRef.current = hit.threadId;
    setThreadId(hit.threadId);
    setMessages([]);
    setThreadCheckpoints([]);
    setLoadingMessages(false);
    try {
      const windowMsgs = await client.readMessageWindow(hit.threadId, {
        aroundMessageId: hit.messageId,
        before: 25,
        after: 25,
      });
      if (!mountedRef.current || loadSeqRef.current !== seq || threadIdRef.current !== hit.threadId) return;
      detachedWindowRef.current = true;
      setMessages(windowMsgs);
      setHasEarlierMessages(windowMsgs.length >= 26);
      setHighlightedMessageId(hit.messageId);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setHighlightedMessageId(null);
      }, 2800);
      const rawIdx = windowMsgs.findIndex((m) => m.id === hit.messageId);
      const targetIdx = rawIdx >= 0 ? windowMsgs.length - 1 - rawIdx : -1;
      setShowJumpToBottom(true);
      if (targetIdx >= 0) {
        setTimeout(() => {
          if (!mountedRef.current) return;
          try {
            listRef.current?.scrollToIndex({ index: targetIdx, animated: true, viewPosition: 0.5 });
          } catch {
            // Fallback handled by onScrollToIndexFailed
          }
        }, 120);
      }
    } catch (err) {
      if (mountedRef.current) {
        showActionNotice(err instanceof Error ? err.message : strings.chatOpenMsgFailed);
      }
    }
  };

  const handleRenameThread = async () => {
    if (!client || !managedThread || managingThreadBusy) return;
    const title = renameThreadDraft.trim();
    if (!title) return;
    setThreadManageError(null);
    setManagingThreadBusy(true);
    try {
      const updated = await client.renameThread(managedThread.id, title);
      if (mountedRef.current) {
        setThreads((prev) => prev.map((tItem) => (tItem.id === updated.id ? updated : tItem)));
        setManagedThread(null);
      }
    } catch (err) {
      if (mountedRef.current) {
        setThreadManageError(err instanceof Error ? err.message : strings.chatRenameThreadFailed);
      }
    } finally {
      if (mountedRef.current) {
        setManagingThreadBusy(false);
      }
    }
  };

  const handleDeleteThread = async () => {
    if (!client || !managedThread || managingThreadBusy) return;
    const targetId = managedThread.id;
    setThreadManageError(null);
    setManagingThreadBusy(true);
    try {
      const deleted = await client.deleteThread(targetId);
      if (mountedRef.current && deleted) {
        const remaining = threads.filter((tItem) => tItem.id !== targetId);
        setThreads(remaining);
        setManagedThread(null);
        if (threadIdRef.current === targetId) {
          const fallbackId = remaining[0]?.id ?? null;
          threadIdRef.current = fallbackId;
          setThreadId(fallbackId);
          if (fallbackId) {
            await handleSelectThread(fallbackId);
          } else {
            detachedWindowRef.current = false;
            setMessages([]);
            setHasEarlierMessages(false);
            isNearBottomRef.current = true;
            setShowJumpToBottom(false);
          }
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        setThreadManageError(err instanceof Error ? err.message : strings.chatDeleteThreadFailed);
      }
    } finally {
      if (mountedRef.current) {
        setManagingThreadBusy(false);
      }
    }
  };

  const handleNewThread = async () => {
    if (!client || !agentId || creatingThread) return;
    setCreatingThread(true);
    setSendError(null);
    try {
      const source = threadIdRef.current;
      const created = await client.createThread(agentId);
      if (!mountedRef.current || threadIdRef.current !== source) return;
      loadSeqRef.current++;
      setLoadingMessages(false);
      setThreadCheckpoints([]);
      setThreads((prev) => [created, ...prev]);
      threadIdRef.current = created.id;
      setThreadId(created.id);
      detachedWindowRef.current = false;
      setMessages([]);
      setHasEarlierMessages(false);
      isNearBottomRef.current = true;
      setShowJumpToBottom(false);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : strings.chatCreateThreadFailed);
    } finally {
      if (mountedRef.current) {
        setCreatingThread(false);
      }
    }
  };

  useEffect(() => {
    awaitingFirstThreadAgentRef.current = null;
    threadIdRef.current = null;
    detachedWindowRef.current = false;
    setThreadId(null);
    setThreads([]);
    setMessages([]);
    setHasEarlierMessages(false);
    setQueueItems([]);

    setSendError(null);
    setLoadingMessages(true);
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    if (agentId) {
      setActiveAgentId(agentId);
    }
  }, [agentId, setActiveAgentId]);

  const lastSyncedEpochRef = useRef<number>(wsConnectedEpoch);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (wsConnectedEpoch <= 0 || !client || !agentId) return;
    // Skip duplicate fetch on initial mount (handled by loadInitial); only reconcile on true WS reconnects.
    if (wsConnectedEpoch === lastSyncedEpochRef.current) return;
    lastSyncedEpochRef.current = wsConnectedEpoch;
    // Use the same sequence and finally block as initial load. A reconnect
    // that supersedes initial loading must finish the spinner on errors too.
    if (!detachedWindowRef.current) void loadInitial({ preserveScroll: true });
    else
      void client
        .listQueue(agentId)
        .then((items) => {
          if (mountedRef.current) setQueueItems(items);
        })
        .catch(() => {});
  }, [wsConnectedEpoch, client, agentId, loadInitial]);

  useEffect(() => {
    return subscribeEvents((event) => {
      const currentThreadId = threadIdRef.current;
      if (event.type === "queue.updated" && event.agentId === agentId) {
        setQueueItems(event.items);
        return;
      }
      if (event.type === "turn.error" && event.agentId === agentId) {
        if (!currentThreadId || event.threadId === currentThreadId) {
          setSendError(event.error);
          setSending(false);
          awaitingFirstThreadAgentRef.current = null;
        }
        return;
      }
      if (event.type === "thread.upserted" && event.thread.agentId === agentId) {
        if (event.historyChanged && event.thread.id === threadIdRef.current) {
          detachedWindowRef.current = false;
          setMessages([]);
          setThreadCheckpoints([]);
          setHasEarlierMessages(false);
          void loadInitial();
        }
        setThreads((prev) => {
          const exists = prev.some((tItem) => tItem.id === event.thread.id);
          return exists
            ? prev.map((tItem) => (tItem.id === event.thread.id ? event.thread : tItem))
            : [event.thread, ...prev];
        });
        if (!threadIdRef.current && awaitingFirstThreadAgentRef.current === agentId) {
          threadIdRef.current = event.thread.id;
          setThreadId(event.thread.id);
          awaitingFirstThreadAgentRef.current = null;
        }
        return;
      }
      if (event.type === "message.created" && event.message.threadId === threadIdRef.current) {
        if (detachedWindowRef.current) {
          setShowJumpToBottom(true);
          return;
        }
        setMessages((prev) =>
          prev.some((m) => m.id === event.message.id) ? prev : [...prev, event.message],
        );
        return;
      }
      if (event.type === "message.delta" && event.threadId === threadIdRef.current) {
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== event.messageId) return msg;
            const incomingTool = event.toolCall;
            const nextToolCalls = incomingTool
              ? (() => {
                  const idx = msg.toolCalls.findIndex((tItem) => tItem.id === incomingTool.id);
                  if (idx >= 0) {
                    const copy = [...msg.toolCalls];
                    copy[idx] = incomingTool;
                    return copy;
                  }
                  return [...msg.toolCalls, incomingTool];
                })()
              : msg.toolCalls;
            return {
              ...msg,
              ...(event.resetText ? { blocks: [], attachments: [] } : {}),
              content: event.resetText
                ? (event.textDelta ?? "")
                : event.textDelta
                  ? msg.content + event.textDelta
                  : msg.content,
              reasoning: event.reasoningDelta ? (msg.reasoning ?? "") + event.reasoningDelta : msg.reasoning,
              toolCalls: nextToolCalls,
            };
          }),
        );
        return;
      }
      if (event.type === "message.block" && event.threadId === threadIdRef.current) {
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== event.messageId) return msg;
            const currentBlocks = msg.blocks ?? [];
            const idx = currentBlocks.findIndex((b) => b.id === event.block.id);
            const nextBlocks =
              idx >= 0
                ? currentBlocks.map((b, i) => (i === idx ? event.block : b))
                : [...currentBlocks, event.block];
            return {
              ...msg,
              blocks: nextBlocks,
            };
          }),
        );
        return;
      }
      if (event.type === "message.completed" && event.message.threadId === threadIdRef.current) {
        if (detachedWindowRef.current) {
          setShowJumpToBottom(true);
          return;
        }
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === event.message.id);
          return exists
            ? prev.map((m) => (m.id === event.message.id ? event.message : m))
            : [...prev, event.message];
        });
        return;
      }
      if (event.type === "checkpoint.updated" && event.checkpoint.threadId === threadIdRef.current) {
        setThreadCheckpoints((prev) => {
          const exists = prev.some((cp) => cp.id === event.checkpoint.id);
          return exists
            ? prev.map((cp) => (cp.id === event.checkpoint.id ? event.checkpoint : cp))
            : [...prev, event.checkpoint];
        });
      }
    });
  }, [agentId, subscribeEvents, loadInitial]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupVoiceResources();
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      if (actionNoticeTimerRef.current) {
        clearTimeout(actionNoticeTimerRef.current);
        actionNoticeTimerRef.current = null;
      }
    };
  }, [cleanupVoiceResources]);

  const mentionMatch = useMemo(() => {
    const match = draft.match(/(^|\s)@([^\s]*)$/);
    return match ? { query: (match[2] ?? "").toLowerCase(), rawLength: (match[2]?.length ?? 0) + 1 } : null;
  }, [draft]);

  const mentionCandidates = useMemo(() => {
    if (!mentionMatch) return [];
    const out: Array<{ key: string; label: string; insert: string }> = [];
    for (const a of agents) {
      if (!mentionMatch.query || a.name.toLowerCase().includes(mentionMatch.query)) {
        out.push({ key: `ag-${a.id}`, label: `@${a.name}`, insert: `@${a.name} ` });
      }
    }
    for (const f of workspaceFiles) {
      if (!mentionMatch.query || f.relativePath.toLowerCase().includes(mentionMatch.query)) {
        out.push({
          key: `fl-${f.relativePath}`,
          label: f.relativePath,
          insert: `[${f.name}](workspace:${f.relativePath}) `,
        });
      }
    }
    return out.slice(0, 8);
  }, [mentionMatch, agents, workspaceFiles]);

  const handleRefreshProviders = useCallback(
    async (silent = false) => {
      if (!client || refreshingProviders) return;
      if (!silent) setModelError(null);
      setRefreshingProviders(true);
      try {
        const fresh = await client.listProviders(true);
        if (mountedRef.current && fresh.length > 0) {
          setProviders(fresh);
        }
      } catch (err) {
        if (!silent) {
          setModelError(err instanceof Error ? err.message : strings.chatRefreshModelsFailed);
        }
      } finally {
        if (mountedRef.current) {
          setRefreshingProviders(false);
        }
      }
    },
    [client, refreshingProviders, strings.chatRefreshModelsFailed],
  );

  const activeProvider = providers.find((p) => p.id === agent?.providerId);
  const filteredProviderModels = useMemo(() => {
    const rawModels = activeProvider?.models ?? [];
    const items = rawModels.map((id) => ({
      id,
      label: formatModelDisplayName(
        activeProvider?.id ?? agent?.providerId ?? "",
        id,
        rawModels,
        activeProvider?.modelLabels,
      ),
      isNew: activeProvider?.modelBadges?.[id] === "new",
    }));
    const q = modelQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.id.toLowerCase().includes(q) || item.label.toLowerCase().includes(q));
  }, [activeProvider, agent?.providerId, modelQuery]);

  const handleSelectQuoteReply = useCallback(
    (msg: Message) => {
      const snippet = formatReplyQuoteSnippet(msg.content);
      if (!snippet) return;
      setReplyTarget({
        id: msg.id,
        role: msg.role,
        content: snippet,
      });
    },
    [setReplyTarget],
  );

  const checkpointsByMessageId = useMemo(
    () => selectDisplayCheckpointByMessage(threadCheckpoints),
    [threadCheckpoints],
  );

  const nonEmptyCheckpointsCount = useMemo(
    () => threadCheckpoints.filter((cp) => cp.filesChanged.length > 0).length,
    [threadCheckpoints],
  );

  if (booting) {
    return (
      <HorizonShell activeDock="chat" hideDock>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={palette.accent} size="large" />
        </View>
      </HorizonShell>
    );
  }

  if (!host || !client) {
    return <Redirect href="/" />;
  }

  // Keep the composer hidden until the requested conversation has been verified.
  if (unresolvedThread && loadingMessages) {
    return (
      <HorizonShell activeDock="chat" hideDock>
        <ActivityIndicator color={palette.accent} size="large" />
      </HorizonShell>
    );
  }

  if (unresolvedThread || (agents.length > 0 && !agent)) {
    return (
      <HorizonShell
        activeDock="chat"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/agents"))}
      >
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.emptyChatBox}>
          <Text style={styles.emptyChatTitle}>
            {unresolvedThread
              ? t("Conversation unavailable", "Percakapan tidak tersedia")
              : strings.chatAgentNotFoundTitle}
          </Text>
          <Text style={styles.emptyChatSub}>
            {unresolvedThread
              ? t(
                  "Could not open this conversation. Check your connection or return to the hub.",
                  "Percakapan ini tidak bisa dibuka. Periksa koneksi atau kembali ke beranda.",
                )
              : strings.chatAgentNotFoundSub}
          </Text>
          <MotionPressable
            haptic="light"
            onPress={() => router.replace("/agents")}
            style={[styles.modalPrimaryBtn, { paddingHorizontal: 20 }]}
          >
            <Text style={styles.sendBtnText}>{strings.chatBackToHub}</Text>
          </MotionPressable>
        </View>
      </HorizonShell>
    );
  }

  const handleSend = async (promptOverride?: string) => {
    const isRetryOrResend = typeof promptOverride === "string";
    const sentDraft = isRetryOrResend ? promptOverride : draft;
    const rawPrompt = sentDraft.trim();
    const sentAttachments = isRetryOrResend ? [] : attachments;
    const sentReplyTarget = isRetryOrResend ? null : replyTarget;
    if ((!rawPrompt && sentAttachments.length === 0) || !agentId || sendInFlight.current) return;
    const operationId = randomUUID();
    const hostKey = getPairedHostKey(host);
    const supportsReceipts = client.supportsMessageReceipts;
    const paths = sentAttachments.map((a) => a.path);
    const promptWithFiles = rawPrompt || t("chatAttachedFilesPrompt", { count: sentAttachments.length });
    const effectivePrompt = sentReplyTarget
      ? buildQuotedMessagePrompt(sentReplyTarget, promptWithFiles)
      : promptWithFiles;
    const clearSubmittedDraft = () => {
      if (!isRetryOrResend) {
        setDraft((curr) => (curr === sentDraft ? "" : curr));
        if (sentReplyTarget) {
          setReplyTarget((curr) => (curr?.id === sentReplyTarget.id ? null : curr));
        }
        const sentIds = new Set(sentAttachments.map((a) => a.id));
        setAttachments((curr) => curr.filter((a) => !sentIds.has(a.id)));
      }
    };
    setSendError(null);
    sendInFlight.current = true;
    setSending(true);
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    const sourceThread = threadIdRef.current;
    const wasNewThread = !sourceThread;
    if (wasNewThread) {
      awaitingFirstThreadAgentRef.current = agentId;
    }
    try {
      const res = await client.sendMessage(agentId, effectivePrompt, sourceThread, paths, { operationId });
      if (!mountedRef.current) return;
      if (
        !res.thread?.id ||
        ((supportsReceipts || res.operationId != null) && res.operationId !== operationId)
      ) {
        setSendError(
          language === "id"
            ? "Pengiriman belum pasti. Periksa percakapan sebelum mengirim ulang."
            : "Delivery unconfirmed. Check the conversation before retrying.",
        );
        return;
      }
      clearSubmittedDraft();
      if (threadIdRef.current !== sourceThread && threadIdRef.current !== res.thread.id) return;
      awaitingFirstThreadAgentRef.current = null;
      if (res.thread.id !== threadIdRef.current || wasNewThread) {
        threadIdRef.current = res.thread.id;
        setThreadId(res.thread.id);
        setThreads((prev) =>
          prev.some((tItem) => tItem.id === res.thread.id) ? prev : [res.thread, ...prev],
        );
        detachedWindowRef.current = false;
        const reloaded = await client.listMessages(res.thread.id).catch(() => null);
        if (reloaded && mountedRef.current && threadIdRef.current === res.thread.id) {
          setMessages((prev) => mergeIncomingMessages(prev, reloaded));
        }
      } else if (detachedWindowRef.current) {
        detachedWindowRef.current = false;
        const reloaded = await client.listMessages(res.thread.id).catch(() => null);
        if (reloaded && mountedRef.current && threadIdRef.current === res.thread.id) {
          setMessages((prev) => mergeIncomingMessages(prev, reloaded));
        }
      }
      requestAnimationFrame(() => {
        if (threadIdRef.current === res.thread.id) scrollMessagesToEnd(true);
      });
    } catch (err) {
      if (!(err instanceof BridgeHttpError) && isLikelyNetworkOfflineError(err)) {
        try {
          await enqueueOfflineMessage({
            hostKey,
            operationId,
            requiresReview: !supportsReceipts,
            agentId,
            threadId: sourceThread,
            prompt: effectivePrompt,
            attachmentPaths: paths,
            lastError: err instanceof Error ? err.message : "Offline",
          });
        } catch (queueError) {
          if (!mountedRef.current || threadIdRef.current !== sourceThread) return;
          setSendError(
            queueError instanceof OutboxFullError
              ? language === "id"
                ? "Antrean penuh. Kelola pesan di Inbox lalu coba lagi."
                : "Outbox full. Manage queued messages in Inbox and try again."
              : language === "id"
                ? "Pesan tidak dapat disimpan. Periksa percakapan sebelum mencoba lagi."
                : "Could not queue message. Check the conversation before retrying.",
          );
          return;
        }
        if (!mountedRef.current) return;
        clearSubmittedDraft();
        if (threadIdRef.current !== sourceThread) return;
        setSendError(
          language === "id"
            ? "Pesan masuk antrean. Periksa statusnya di Inbox."
            : "Message queued. Check Inbox for delivery status.",
        );
      } else if (mountedRef.current && threadIdRef.current === sourceThread) {
        setSendError(err instanceof Error ? err.message : strings.chatSendFailed);
      }
    } finally {
      sendInFlight.current = false;
      awaitingFirstThreadAgentRef.current = null;
      if (mountedRef.current) {
        setSending(false);
      }
    }
  };

  const handleCompact = async () => {
    if (!threadId || compacting) return;
    setSendError(null);
    setCompacting(true);
    try {
      const updated = await client.compactThread(threadId);
      if (updated) {
        setThreads((prev) => prev.map((tItem) => (tItem.id === updated.id ? updated : tItem)));
      }
      const refreshed = await client.listMessages(threadId);
      if (mountedRef.current) {
        setMessages(refreshed);
        requestAnimationFrame(() => scrollMessagesToEnd(false));
      }
    } catch (err) {
      setSendError(err instanceof Error ? err.message : strings.chatCompactFailed);
    } finally {
      if (mountedRef.current) {
        setCompacting(false);
      }
    }
  };

  const handleUpdateAgentModel = async (patch: {
    providerId?: Agent["providerId"];
    model?: string;
    preferredAccountId?: string | null;
    reasoningEffort?: ReasoningEffort;
  }) => {
    if (!agentId) return;
    setModelError(null);
    const cachedPin = sessionAdminPin.trim() || undefined;
    try {
      await client.updateAgent(agentId, patch, cachedPin);
      setPendingPrivilegedPatch(null);
      await refreshAgents();
    } catch (err) {
      if (isAdminPinUnconfiguredError(err)) {
        setAdminPinConfigured(false);
        setPendingPrivilegedPatch(null);
        setModelError(err instanceof Error ? err.message : strings.chatUpdateAgentFailed);
        return;
      }
      if (isAdminPinRequiredError(err)) {
        if (cachedPin) {
          setSessionAdminPin("");
        }
        const status = await client.getAdminPinStatus().catch(() => null);
        setAdminPinConfigured(status ? status.configured : null);
        setPendingPrivilegedPatch({
          patch,
          label: strings.chatAdminPinRequiredTitle,
        });
        setModelError(err instanceof Error ? err.message : strings.chatAdminPinRejected);
        return;
      }
      setModelError(err instanceof Error ? err.message : strings.chatUpdateAgentFailed);
    }
  };

  const handleResolveChatInteraction = async (input: ResolveInteractionInput) => {
    try {
      await resolveInteraction(input);
    } catch (err) {
      if (isAdminPinRequiredError(err)) {
        const target = agentInteractions.find((item) => item.id === input.interactionId);
        const label = target
          ? "actionSummary" in target
            ? target.actionSummary
            : "title" in target
              ? target.title
              : target.keyName
          : input.interactionId;
        if (sessionAdminPin.trim()) {
          setSessionAdminPin("");
        }
        const status = await client.getAdminPinStatus().catch(() => null);
        setPendingAdminPinAction({
          kind: "interaction",
          input,
          label,
          error: err instanceof Error ? err.message : strings.chatAdminPinRejected,
          busy: false,
          configured: status ? status.configured : null,
        });
        return;
      }
      throw err;
    }
  };

  const executeRestoreCheckpoint = async (
    checkpoint: TurnCheckpoint,
    tree: string,
    count: number,
    adminPin?: string,
    fromPinModal = false,
  ): Promise<boolean> => {
    setRestoringCheckpointId(checkpoint.id);
    setSendError(null);
    try {
      const result = await client.restoreCheckpoint(
        checkpoint.restoredSafetyCheckpointId ?? checkpoint.id,
        adminPin,
        tree,
      );
      if (!mountedRef.current) return true;
      if (adminPin) {
        setSessionAdminPin(adminPin);
      }
      if (threadIdRef.current === result.checkpoint.threadId)
        setThreadCheckpoints((prev) => [
          { ...result.checkpoint, filesChanged: result.restoredFiles },
          ...prev.filter((cp) => cp.messageId !== result.checkpoint.messageId),
        ]);
      showActionNotice(t("chatCheckpointUndoSuccess", { count: result.restoredFiles.length }));
      return true;
    } catch (err) {
      if (isAdminPinRequiredError(err)) {
        if (!fromPinModal) {
          if (sessionAdminPin.trim()) {
            setSessionAdminPin("");
          }
          const status = await client.getAdminPinStatus().catch(() => null);
          setPendingAdminPinAction({
            kind: "checkpoint",
            checkpoint,
            tree,
            count,
            label: t("chatCheckpointRestorePinLabel", { count }),
            error: err instanceof Error ? err.message : strings.chatAdminPinRejected,
            busy: false,
            configured: status ? status.configured : null,
          });
          return false;
        }
        throw err;
      }
      setSendError(err instanceof Error ? err.message : strings.chatCheckpointUndoFailed);
      return false;
    } finally {
      if (mountedRef.current) {
        setRestoringCheckpointId(null);
      }
    }
  };

  const handleRequestRestoreCheckpoint = async (checkpoint: TurnCheckpoint) => {
    if (previewingCheckpointRef.current || restoringCheckpointId) return;
    previewingCheckpointRef.current = true;
    try {
      const { tree, count } = await client.previewCheckpoint(
        checkpoint.restoredSafetyCheckpointId ?? checkpoint.id,
      );
      if (!mountedRef.current || threadIdRef.current !== checkpoint.threadId) return;
      confirmDestructiveAction(
        strings.chatCheckpointUndoConfirmTitle,
        t("chatCheckpointUndoConfirmBody", { count }),
        strings,
        () => {
          void executeRestoreCheckpoint(checkpoint, tree, count, sessionAdminPin.trim() || undefined);
        },
        checkpoint.restoredSafetyCheckpointId
          ? strings.chatCheckpointUndoRestore
          : strings.chatCheckpointUndoBtn,
      );
    } catch (e) {
      setSendError(e instanceof Error ? e.message : strings.chatCheckpointUndoFailed);
    } finally {
      previewingCheckpointRef.current = false;
    }
  };
  const handleConfirmAdminPinAction = async (overridePin?: string) => {
    if (!pendingAdminPinAction || pendingAdminPinAction.busy) return;
    const pin = (overridePin ?? sessionAdminPin).trim();
    if (!pin) return;
    setPendingAdminPinAction((prev) => (prev ? { ...prev, busy: true, error: null } : null));
    try {
      if (pendingAdminPinAction.kind === "interaction") {
        await resolveInteraction(pendingAdminPinAction.input, pin);
        setSessionAdminPin(pin);
        setPendingAdminPinAction(null);
      } else {
        const ok = await executeRestoreCheckpoint(
          pendingAdminPinAction.checkpoint,
          pendingAdminPinAction.tree,
          pendingAdminPinAction.count,
          pin,
          true,
        );
        if (ok) {
          setPendingAdminPinAction(null);
        } else {
          setPendingAdminPinAction((prev) => (prev ? { ...prev, busy: false } : null));
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : strings.chatAdminPinRejected;
      setPendingAdminPinAction((prev) => (prev ? { ...prev, busy: false, error: msg } : null));
    }
  };

  const handleSelectPermissionMode = async (mode: PermissionMode) => {
    if (!agentId || !agent || agent.permissionMode === mode) return;
    setModelError(null);
    if (mode === "turbo") {
      const ok = await confirmTurboModeEnable({
        language,
        scope: "agent",
        targetName: agent.name,
      });
      if (!ok) return;
    }
    const needsElevationPin =
      mode !== agent.permissionMode &&
      (mode === "turbo" ||
        (isAutonomousPermissionMode(mode) && !isAutonomousPermissionMode(agent.permissionMode)));
    if (needsElevationPin) {
      const cachedPin = sessionAdminPin.trim();
      if (cachedPin) {
        try {
          await client.updateAgent(agentId, { permissionMode: mode }, cachedPin);
          setPendingPrivilegedPatch(null);
          await refreshAgents();
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : strings.chatAdminPinRejected;
          setSessionAdminPin("");
          setModelError(msg);
        }
      }
      const status = await client.getAdminPinStatus().catch(() => null);
      setAdminPinConfigured(status ? status.configured : null);
      setPendingPrivilegedPatch({
        patch: { permissionMode: mode },
        label: mode === "turbo" ? strings.chatPermTurbo : strings.chatElevateFullAccessLabel,
      });
      return;
    }
    try {
      await client.updateAgent(agentId, { permissionMode: mode });
      setPendingPrivilegedPatch(null);
      await refreshAgents();
    } catch (err) {
      setModelError(err instanceof Error ? err.message : strings.chatUpdatePermModeFailed);
    }
  };

  const handleToggleComputerUse = async () => {
    if (!agentId || !agent) return;
    setModelError(null);
    const nextValue = !agent.computerUse;
    if (nextValue) {
      const cachedPin = sessionAdminPin.trim();
      if (cachedPin) {
        try {
          await client.updateAgent(agentId, { computerUse: true }, cachedPin);
          setPendingPrivilegedPatch(null);
          await refreshAgents();
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : strings.chatAdminPinRejected;
          setSessionAdminPin("");
          setModelError(msg);
        }
      }
      const status = await client.getAdminPinStatus().catch(() => null);
      setAdminPinConfigured(status ? status.configured : null);
      setPendingPrivilegedPatch({
        patch: { computerUse: true },
        label: strings.chatEnableComputerUseLabel,
      });
      return;
    }
    try {
      await client.updateAgent(agentId, { computerUse: false });
      setPendingPrivilegedPatch(null);
      await refreshAgents();
    } catch (err) {
      setModelError(err instanceof Error ? err.message : strings.chatDisableComputerUseFailed);
    }
  };

  const handleConfirmPrivilegedPatch = async () => {
    if (!agentId || !pendingPrivilegedPatch) return;
    const pin = sessionAdminPin.trim();
    setSavingPrivilege(true);
    setModelError(null);
    try {
      await client.updateAgent(agentId, pendingPrivilegedPatch.patch, pin);
      setSessionAdminPin(pin);
      setPendingPrivilegedPatch(null);
      await refreshAgents();
    } catch (err) {
      setModelError(err instanceof Error ? err.message : strings.chatAdminPinRejected);
    } finally {
      setSavingPrivilege(false);
    }
  };

  const providerAccounts = accounts.filter((acc) => acc.providerId === agent?.providerId);
  const agentColor = agent?.chatColor || MOBILE_ACCENT_HEX[agent?.accent ?? "sky"] || palette.sky;
  const modelShort = agent?.model
    ? formatModelDisplayName(
        agent.providerId,
        agent.model,
        activeProvider?.models,
        activeProvider?.modelLabels,
      )
    : strings.chatDefaultModel;

  const copyTextOut = async (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const ok = await copyToClipboard(clean);
    if (ok) {
      showActionNotice(strings.chatCopiedNotice);
    }
  };

  const openEditAgentInstructions = () => {
    if (!agent) return;
    setEditAgentNameDraft(agent.name);
    setEditAgentRoleDraft(agent.role ?? "");
    setEditAgentPromptDraft(agent.systemPrompt ?? "");
    setEditAgentError(null);
    setAgentQuickSheetOpen(false);
    setEditAgentSheetOpen(true);
  };

  const handleSaveAgentQuickEdit = async () => {
    if (!client || !agent || savingAgentEdit) return;
    const trimmedName = editAgentNameDraft.trim();
    if (!trimmedName) {
      setEditAgentError(strings.hubBotNameRequired);
      return;
    }
    setSavingAgentEdit(true);
    setEditAgentError(null);
    try {
      await client.updateAgent(
        agent.id,
        {
          name: trimmedName,
          role: editAgentRoleDraft.trim(),
          systemPrompt: editAgentPromptDraft,
        },
        sessionAdminPin.trim() || undefined,
      );
      await refreshAgents();
      setEditAgentSheetOpen(false);
      showActionNotice(language === "id" ? "Instruksi agen diperbarui." : "Agent instructions updated.");
    } catch (err) {
      setEditAgentError(err instanceof Error ? err.message : strings.chatUpdateAgentFailed);
    } finally {
      setSavingAgentEdit(false);
    }
  };

  const handleQuickCopyLatest = () => {
    const latest = [...messages].reverse().find((m) => m.content.trim().length > 0);
    if (!latest) {
      setModelError(strings.chatNoMsgToCopy);
      return;
    }
    setModelPickerOpen(false);
    void copyTextOut(latest.content).catch((err) => {
      setSendError(err instanceof Error ? err.message : strings.chatCopyFailed);
    });
  };

  const handleQuickBranchLatest = () => {
    const latest = messages[messages.length - 1];
    if (!threadId || !latest) {
      setModelError(strings.chatStartBeforeBranch);
      return;
    }
    setModelPickerOpen(false);
    void client
      .branchThread(threadId, latest.id)
      .then((branched) => {
        if (branched) {
          setThreads((prev) => [branched, ...prev]);
          void handleSelectThread(branched.id);
        }
      })
      .catch((err) => {
        showActionNotice(err instanceof Error ? err.message : strings.chatBranchFailed);
      });
  };

  return (
    <HorizonShell
      activeDock="chat"
      onBack={() => (router.canGoBack() ? router.back() : router.replace("/agents"))}
    >
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.flex}>
        <View style={styles.mobChatCard}>
          {/* MCH Header matching K2 · 05C */}
          <View style={styles.mchHeader}>
            <View style={styles.mchLeft}>
              <Pressable
                onPress={() => setAgentQuickSheetOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={
                  language === "id"
                    ? `Ganti atau edit ${agent?.name ?? strings.screenChatTitle}`
                    : `Switch or edit ${agent?.name ?? strings.screenChatTitle}`
                }
                style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}
              >
                <MobileBotAvatar
                  shape={agent?.avatarShape ?? "bulat"}
                  color={agentColor}
                  size={30}
                  running={agent?.status === "running"}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Text style={styles.mchTitle} numberOfLines={1}>
                      {agent?.name ?? strings.screenChatTitle} ▾
                    </Text>
                    {globalTurbo || agent?.permissionMode === "turbo" ? (
                      <View
                        style={{
                          borderRadius: 6,
                          borderWidth: 1,
                          borderColor:
                            palette.mode === "light" ? "rgba(180,83,9,0.45)" : "rgba(245,158,11,0.5)",
                          backgroundColor:
                            palette.mode === "light" ? "rgba(245,158,11,0.14)" : "rgba(245,158,11,0.18)",
                          paddingHorizontal: 5,
                          paddingVertical: 1,
                        }}
                      >
                        <Text
                          style={{
                            color: palette.mode === "light" ? "#92400E" : "#FBBF24",
                            fontSize: 9.5,
                            fontWeight: "800",
                          }}
                        >
                          {globalTurbo ? "TURBO GLOBAL" : "TURBO"}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.mchSub} numberOfLines={1}>
                    {modelShort} · {host.name}
                  </Text>
                </View>
              </Pressable>
            </View>
            <View style={styles.mchActions}>
              <MotionPressable
                haptic="light"
                hitSlop={6}
                onPress={() => setCanvasSheetOpen(true)}
                style={styles.mchPill}
                accessibilityLabel={language === "id" ? "Buka Kanvas Artifak" : "Open Canvas Artifacts"}
              >
                <Text style={styles.mchPillText}>{language === "id" ? "Kanvas" : "Canvas"}</Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                hitSlop={6}
                onPress={() => {
                  setSearchError(null);
                  setSearchModalOpen(true);
                }}
                style={styles.mchPill}
                accessibilityLabel={strings.chatSearchA11y}
              >
                <Text style={styles.mchPillText}>{strings.chatSearchBtn}</Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                hitSlop={6}
                onPress={() => {
                  setModelError(null);
                  setPendingPrivilegedPatch(null);
                  setModelQuery("");
                  setCustomModelDraft(agent?.model ?? "");
                  setModelPickerOpen(true);
                  void handleRefreshProviders(true);
                }}
                style={styles.mchPill}
                accessibilityLabel={strings.chatModelA11y}
              >
                <Text style={styles.mchPillText}>{strings.chatModelBtn}</Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                hitSlop={6}
                onPress={() => setAgentQuickSheetOpen(true)}
                style={styles.mchPill}
                accessibilityLabel={language === "id" ? "Menu obrolan & agen" : "Chat & agent menu"}
              >
                <Text style={styles.mchPillText}>⋯</Text>
              </MotionPressable>
            </View>
          </View>

          <ThreadStrip
            threads={threads}
            activeThreadId={threadId}
            creatingThread={creatingThread}
            strings={strings}
            styles={styles}
            onSelectThread={(id) => void handleSelectThread(id)}
            onLongPressThread={(tItem) => {
              setThreadManageError(null);
              setManagedThread(tItem);
              setRenameThreadDraft(tItem.title || "");
            }}
            onNewThread={() => void handleNewThread()}
          />

          {/* Inline Host Approval Card (K2 · 05C / 05H) */}
          {agentInteractions.length > 0 ? (
            <View style={styles.inlineApprovalWrap}>
              <ScrollView
                style={{
                  maxHeight: agentInteractions.some((r) => r.kind === "connect_service")
                    ? keyboardVisible
                      ? 200
                      : 340
                    : keyboardVisible
                      ? 120
                      : 230,
                }}
                contentContainerStyle={{ gap: 8 }}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
              >
                {agentInteractions.map((req) => (
                  <MobileInteractionCard
                    key={req.id}
                    request={req}
                    onResolve={handleResolveChatInteraction}
                  />
                ))}
              </ScrollView>
            </View>
          ) : null}

          {/* Messages Stream (inverted so latest messages always stay anchored at bottom) */}
          <View style={styles.streamWrap}>
            <FlatList
              ref={listRef}
              inverted={invertedMessages.length > 0}
              data={invertedMessages}
              keyExtractor={(item) => item.id}
              style={styles.flex}
              contentContainerStyle={styles.messagesList}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              scrollEventThrottle={100}
              onScroll={(e) => {
                const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
                const scrollableOverflow = (contentSize?.height ?? 0) > (layoutMeasurement?.height ?? 0) + 80;
                const nearBottom = contentOffset.y < 140;
                isNearBottomRef.current = nearBottom;
                if (nearBottom && detachedWindowRef.current && threadIdRef.current) {
                  detachedWindowRef.current = false;
                  setShowJumpToBottom(false);
                  void handleSelectThread(threadIdRef.current);
                  return;
                }
                setShowJumpToBottom(scrollableOverflow && !nearBottom && invertedMessages.length > 0);
              }}
              onScrollToIndexFailed={(info) => {
                const approxOffset = info.averageItemLength * info.index;
                listRef.current?.scrollToOffset({ offset: approxOffset, animated: true });
              }}
              ListFooterComponent={
                hasEarlierMessages && invertedMessages.length > 0 ? (
                  <MotionPressable
                    disabled={loadingEarlier}
                    haptic="light"
                    onPress={() => void handleLoadEarlierMessages()}
                    style={[styles.loadEarlierBtn, loadingEarlier && styles.disabled]}
                  >
                    <Text style={styles.loadEarlierText}>
                      {loadingEarlier ? strings.chatLoadEarlierLoading : strings.chatLoadEarlierBtn}
                    </Text>
                  </MotionPressable>
                ) : undefined
              }
              ListEmptyComponent={
                loadingMessages ? (
                  <View style={styles.emptyChatBox}>
                    <ActivityIndicator size="small" color={palette.accent} />
                    <Text style={styles.emptyChatSub}>{strings.chatLoadingMessages}</Text>
                  </View>
                ) : (
                  <MotionEntrance offsetY={10}>
                    <View style={styles.emptyChatBox}>
                      <MobileBotAvatar
                        shape={agent?.avatarShape ?? "bulat"}
                        color={agentColor}
                        size={36}
                        running={agent?.status === "running"}
                      />
                      <Text style={styles.emptyChatTitle}>
                        {t("chatEmptyTitle", { name: agent?.name ?? "SapBot" })}
                      </Text>
                      <Text style={styles.emptyChatSub}>{strings.chatEmptySub}</Text>
                    </View>
                  </MotionEntrance>
                )
              }
              renderItem={({ item }) => (
                <ChatMessageBubble
                  item={item}
                  agent={agent}
                  activeProvider={activeProvider}
                  isHighlighted={highlightedMessageId === item.id}
                  isReasoningExpanded={Boolean(expandedReasoningIds[item.id])}
                  speakingMessageId={speakingMessageId}
                  client={client}
                  palette={palette}
                  styles={styles}
                  strings={strings}
                  t={t}
                  checkpoint={checkpointsByMessageId[item.id]}
                  isRestoringCheckpoint={
                    Boolean(checkpointsByMessageId[item.id]) &&
                    restoringCheckpointId === checkpointsByMessageId[item.id]?.id
                  }
                  onRestoreCheckpoint={handleRequestRestoreCheckpoint}
                  onQuoteReply={handleSelectQuoteReply}
                  onLongPress={setContextMessage}
                  onToggleReasoning={(id) =>
                    setExpandedReasoningIds((prev) => ({ ...prev, [id]: !prev[id] }))
                  }
                  onInspectTool={setInspectedTool}
                  onInspectBlock={setInspectedBlock}
                  onOpenFilePreview={(name, path, fallbackPaths) =>
                    void handleOpenFilePreview(name, path, fallbackPaths)
                  }
                  onDownloadVideo={(att) =>
                    void handleDownloadOrShareFile({ name: att.name, path: att.path })
                  }
                  onCopyCode={(text) => {
                    void copyTextOut(text);
                  }}
                  onOpenLightbox={setLightboxUrl}
                  onReactMessage={(msgId, emoji) =>
                    void client
                      .reactMessage(msgId, emoji)
                      .then((updated) => {
                        if (updated) {
                          setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
                        }
                      })
                      .catch((err) => {
                        showActionNotice(err instanceof Error ? err.message : strings.chatSendFailed);
                      })
                  }
                  onTogglePinMessage={(msgId) =>
                    void client
                      .toggleMessagePin(msgId)
                      .then((updated) => {
                        if (updated) {
                          setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
                        }
                      })
                      .catch((err) => {
                        showActionNotice(err instanceof Error ? err.message : strings.chatUpdateAgentFailed);
                      })
                  }
                  onSpeakMessage={(msgId, content) => void handleSpeakMessage(msgId, content)}
                />
              )}
            />
            {showJumpToBottom ? (
              <MotionPressable
                haptic="light"
                accessibilityLabel={strings.chatJumpToBottomA11y}
                onPress={() => {
                  if (detachedWindowRef.current && threadIdRef.current) {
                    void handleSelectThread(threadIdRef.current);
                  } else {
                    scrollMessagesToEnd(true);
                  }
                }}
                style={styles.jumpToBottomBtn}
              >
                <View style={{ transform: [{ rotate: "90deg" }] }}>
                  <MobileIcon name="chevron-right" size={13} color={palette.dockActiveFg} />
                </View>
                <Text style={styles.jumpToBottomText}>{strings.chatJumpToBottom}</Text>
              </MotionPressable>
            ) : null}
          </View>

          <ChatComposer
            agent={agent}
            draft={draft}
            replyTo={replyTarget}
            attachments={attachments}
            queueItems={queueItems}
            prompts={prompts}
            mentionCandidates={mentionCandidates}
            mentionRawLength={mentionMatch?.rawLength ?? 0}
            actionNotice={actionNotice}
            sendError={sendError}
            sending={sending}
            dictating={dictating}
            transcribingVoice={transcribingVoice}
            palette={palette}
            strings={strings}
            styles={styles}
            t={t}
            onChangeDraft={setDraft}
            onClearReplyTo={() => setReplyTarget(null)}
            onFocusComposer={() => {
              if (isNearBottomRef.current) {
                setTimeout(() => scrollMessagesToEnd(true), 120);
              }
            }}
            onClearSendError={() => setSendError(null)}
            onPreviewAttachment={(att) => void handleOpenFilePreview(att.name, att.path)}
            onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((item) => item.id !== id))}
            onOpenAttachModal={() => {
              setAttachError(null);
              setAttachModalOpen(true);
            }}
            onToggleVoiceDictation={() => void handleVoiceDictation()}
            onAbortAgent={() =>
              void client.abortAgent(agentId).catch((err) => {
                setSendError(err instanceof Error ? err.message : strings.chatStopAgentFailed);
              })
            }
            onSend={() => void handleSend()}
            onSteerQueueItem={(id) =>
              void client.steerQueueItemNow(id).catch((err) => {
                setSendError(err instanceof Error ? err.message : strings.chatSteerFailed);
              })
            }
            onCancelQueueItem={(id) =>
              void client.cancelQueueItem(id).catch((err) => {
                setSendError(err instanceof Error ? err.message : strings.chatCancelQueueFailed);
              })
            }
          />
        </View>
      </View>

      <ModelPickerSheet
        globalTurbo={globalTurbo}
        visible={modelPickerOpen}
        agent={agent}
        agentColor={agentColor}
        providers={providers}
        activeProvider={activeProvider}
        filteredProviderModels={filteredProviderModels}
        providerAccounts={providerAccounts}
        modelQuery={modelQuery}
        customModelDraft={customModelDraft}
        refreshingProviders={refreshingProviders}
        modelError={modelError}
        pendingPrivilegedPatch={pendingPrivilegedPatch}
        adminPinConfigured={adminPinConfigured}
        sessionAdminPin={sessionAdminPin}
        savingPrivilege={savingPrivilege}
        isVpsHost={isVpsHost}
        hostBadgeName={hostBadgeName}
        palette={palette}
        strings={strings}
        styles={styles}
        t={t}
        onClose={() => setModelPickerOpen(false)}
        onRefreshProviders={() => void handleRefreshProviders(false)}
        onChangeModelQuery={setModelQuery}
        onChangeCustomModelDraft={setCustomModelDraft}
        onUpdateAgentModel={(patch) => void handleUpdateAgentModel(patch)}
        onSelectPermissionMode={(mode) => void handleSelectPermissionMode(mode)}
        onToggleComputerUse={() => void handleToggleComputerUse()}
        onChangeSessionAdminPin={setSessionAdminPin}
        onCancelPrivilegedPatch={() => {
          setPendingPrivilegedPatch(null);
          setModelError(null);
        }}
        onConfirmPrivilegedPatch={() => void handleConfirmPrivilegedPatch()}
        onQuickAttach={() => {
          setModelPickerOpen(false);
          setAttachModalOpen(true);
        }}
        onQuickCopyLatest={handleQuickCopyLatest}
        onQuickBranchLatest={handleQuickBranchLatest}
      />

      <AttachModal
        visible={attachModalOpen}
        attachFileName={attachFileName}
        attachTextBody={attachTextBody}
        attachError={attachError}
        stagingAttachment={stagingAttachment}
        palette={palette}
        strings={strings}
        styles={styles}
        onClose={() => {
          setAttachError(null);
          setAttachModalOpen(false);
        }}
        onChangeFileName={setAttachFileName}
        onChangeTextBody={(txt) => {
          setAttachTextBody(txt);
          if (attachError) setAttachError(null);
        }}
        onPickPhoto={() => void handlePickPhoto()}
        onPickDocument={() => void handlePickDocument()}
        onStageTextAttachment={() => void handleStageTextAttachment()}
      />

      <MessageContextModal
        contextMessage={contextMessage}
        threadId={threadId}
        speakingMessageId={speakingMessageId}
        hostPlatform={hostPlatform}
        strings={strings}
        styles={styles}
        onClose={() => setContextMessage(null)}
        onTogglePin={(target) => {
          setContextMessage(null);
          void client
            .toggleMessagePin(target.id)
            .then((updated) => {
              if (updated) {
                setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
              }
            })
            .catch((err) => {
              setSendError(err instanceof Error ? err.message : strings.chatUpdateAgentFailed);
            });
        }}
        onQuoteReply={(target) => {
          setContextMessage(null);
          handleSelectQuoteReply(target);
        }}
        onBranchFromHere={(target) => {
          setContextMessage(null);
          if (!threadId) return;
          void client
            .branchThread(threadId, target.id)
            .then((branched) => {
              if (branched) {
                setThreads((prev) => [branched, ...prev]);
                void handleSelectThread(branched.id);
              }
            })
            .catch((err) => {
              setSendError(err instanceof Error ? err.message : strings.chatBranchFailed);
            });
        }}
        onEditMessage={(target) => {
          setContextMessage(null);
          if (target.role === "user" && target.content) {
            setDraft(target.content);
          }
        }}
        onRetryMessage={(target) => {
          setContextMessage(null);
          let promptToSend = "";
          if (target.role === "user") {
            promptToSend = target.content.trim();
          } else {
            const idx = messages.findIndex((item) => item.id === target.id);
            const searchSlice = idx >= 0 ? messages.slice(0, idx) : messages;
            const prevUser = [...searchSlice]
              .reverse()
              .find((item) => item.role === "user" && item.content.trim());
            promptToSend = prevUser?.content.trim() ?? "";
          }
          if (promptToSend) {
            void handleSend(promptToSend);
          }
        }}
        onCopyMessage={(text) => {
          setContextMessage(null);
          void copyTextOut(text).catch((err) => {
            setSendError(err instanceof Error ? err.message : strings.chatCopyFailed);
          });
        }}
        onSpeakMessage={(targetId, text) => {
          setContextMessage(null);
          void handleSpeakMessage(targetId, text);
        }}
        onPlayOnMacSpeaker={(text) => {
          setContextMessage(null);
          void client.speakText(text).catch((err) => {
            setSendError(err instanceof Error ? err.message : strings.chatSpeakFailed);
          });
        }}
        onDeleteMessage={(target) => {
          setContextMessage(null);
          void client
            .deleteMessage(target.id)
            .then((deleted) => {
              if (deleted) {
                setMessages((prev) => prev.filter((m) => m.id !== target.id));
              }
            })
            .catch((err) => {
              setSendError(err instanceof Error ? err.message : strings.chatDeleteThreadFailed);
            });
        }}
      />

      <LightboxModal
        lightboxUrl={lightboxUrl}
        authHeaders={client.getAuthHeaders()}
        strings={strings}
        styles={styles}
        onClose={() => setLightboxUrl(null)}
      />

      <ToolInspectorModal
        inspectedTool={inspectedTool}
        strings={strings}
        styles={styles}
        onClose={() => setInspectedTool(null)}
      />

      <BlockInspectorModal
        inspectedBlock={inspectedBlock}
        htmlViewMode={htmlViewMode}
        strings={strings}
        styles={styles}
        onChangeHtmlViewMode={setHtmlViewMode}
        onClose={() => setInspectedBlock(null)}
      />

      <SearchMessagesModal
        visible={searchModalOpen}
        searchQuery={searchQuery}
        searchHits={searchHits}
        searchError={searchError}
        searchingMessages={searchingMessages}
        agent={agent}
        windowHeight={windowHeight}
        palette={palette}
        strings={strings}
        styles={styles}
        onClose={() => {
          setSearchError(null);
          setSearchModalOpen(false);
        }}
        onChangeQuery={(txt) => {
          setSearchQuery(txt);
          if (searchError) setSearchError(null);
        }}
        onSearch={() => void handleSearchMessages()}
        onJumpToHit={(hit) => void handleJumpToHit(hit)}
      />

      <ThreadDrawerModal
        managedThread={managedThread}
        renameThreadDraft={renameThreadDraft}
        managingThreadBusy={managingThreadBusy}
        threadManageError={threadManageError}
        palette={palette}
        strings={strings}
        styles={styles}
        t={t}
        onClose={() => {
          setThreadManageError(null);
          setManagedThread(null);
        }}
        onChangeDraft={(txt) => {
          setRenameThreadDraft(txt);
          if (threadManageError) setThreadManageError(null);
        }}
        onRenameThread={() => void handleRenameThread()}
        onDeleteThread={() => void handleDeleteThread()}
      />

      <AgentInspectorModal
        visible={agentInspectorOpen}
        agent={agent}
        client={client}
        onClose={() => setAgentInspectorOpen(false)}
      />

      <CheckpointsModal
        visible={checkpointsModalOpen}
        checkpoints={threadCheckpoints}
        restoringId={restoringCheckpointId}
        palette={palette}
        strings={strings}
        styles={styles}
        t={t}
        onRestoreCheckpoint={(cp) => {
          setCheckpointsModalOpen(false);
          handleRequestRestoreCheckpoint(cp);
        }}
        onClose={() => setCheckpointsModalOpen(false)}
      />

      <FilePreviewModal
        previewFile={previewFile}
        windowHeight={windowHeight}
        palette={palette}
        strings={strings}
        styles={styles}
        t={t}
        resolveMediaUrl={(rel) => client.getMediaUrl(rel)}
        authHeaders={client.getAuthHeaders()}
        onOpenLightbox={setLightboxUrl}
        onOpenWorkspaceFile={(relativePath, label, fallbackPaths) =>
          void handleOpenFilePreview(label, relativePath, fallbackPaths)
        }
        onClose={closeFilePreview}
        onDownloadOrShare={(file) => void handleDownloadOrShareFile(file)}
      />

      <KeyboardSheetModal
        visible={pendingAdminPinAction !== null}
        onClose={() => setPendingAdminPinAction(null)}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{strings.chatAdminPinRequiredTitle}</Text>
            <Pressable hitSlop={10} onPress={() => setPendingAdminPinAction(null)} style={styles.mchPill}>
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        <Text style={styles.pinGateSub}>{pendingAdminPinAction?.label ?? ""}</Text>
        {pendingAdminPinAction?.configured === false ? (
          <Text style={styles.pinGateWarn}>
            {isVpsHost ? strings.chatAdminPinUnsetVps : strings.chatAdminPinUnsetMac}
          </Text>
        ) : (
          <View style={{ gap: 8 }}>
            <BiometricRemotePinButton
              disabled={Boolean(pendingAdminPinAction?.busy)}
              onUnlocked={(pin) => {
                setSessionAdminPin(pin);
                setPendingAdminPinAction((prev) => (prev ? { ...prev, error: null } : null));
                void handleConfirmAdminPinAction(pin);
              }}
            />
            <TextInput
              value={sessionAdminPin}
              onChangeText={(txt) => {
                setSessionAdminPin(txt);
                setPendingAdminPinAction((prev) => (prev ? { ...prev, error: null } : null));
              }}
              secureTextEntry
              keyboardType="default"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={32}
              autoFocus
              placeholder={t("chatAdminPinPlaceholder", { host: hostBadgeName })}
              placeholderTextColor={palette.textSubtle}
              onSubmitEditing={() => void handleConfirmAdminPinAction()}
              style={styles.modalInput}
            />
          </View>
        )}
        {pendingAdminPinAction?.error ? (
          <Text style={styles.errorLine}>{pendingAdminPinAction.error}</Text>
        ) : null}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable
            onPress={() => setPendingAdminPinAction(null)}
            style={[styles.inlineDenyBtn, { flex: 1, alignItems: "center", paddingVertical: 10 }]}
          >
            <Text style={styles.inlineDenyText}>{strings.cancel}</Text>
          </Pressable>
          <Pressable
            disabled={
              Boolean(pendingAdminPinAction?.busy) ||
              pendingAdminPinAction?.configured === false ||
              !sessionAdminPin.trim()
            }
            onPress={() => void handleConfirmAdminPinAction()}
            style={[
              styles.modalPrimaryBtn,
              { flex: 1, marginTop: 0 },
              (Boolean(pendingAdminPinAction?.busy) ||
                pendingAdminPinAction?.configured === false ||
                !sessionAdminPin.trim()) &&
                styles.disabled,
            ]}
          >
            <Text style={styles.sendBtnText}>
              {pendingAdminPinAction?.busy ? strings.chatVerifying : strings.chatAuthorize}
            </Text>
          </Pressable>
        </View>
      </KeyboardSheetModal>
      <KeyboardSheetModal
        visible={agentQuickSheetOpen}
        onClose={() => setAgentQuickSheetOpen(false)}
        contentContainerStyle={{ gap: 12, paddingBottom: 14 }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {language === "id" ? "Agen & Aksi Utas" : "Agents & Thread Actions"}
            </Text>
            <Pressable hitSlop={8} onPress={() => setAgentQuickSheetOpen(false)} style={styles.mchPill}>
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <MotionPressable haptic="light" onPress={openEditAgentInstructions} style={styles.mchPill}>
            <Text style={styles.mchPillText}>
              {language === "id" ? "Edit Instruksi Agen" : "Edit Agent Instructions"}
            </Text>
          </MotionPressable>
          {threadId ? (
            <>
              <MotionPressable
                haptic="light"
                onPress={() => {
                  setAgentQuickSheetOpen(false);
                  setAgentInspectorOpen(true);
                }}
                style={styles.mchPill}
              >
                <Text style={styles.mchPillText}>
                  {language === "id" ? "Inspeksi Agen" : "Inspect Agent"}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                onPress={() => {
                  setAgentQuickSheetOpen(false);
                  setCheckpointsModalOpen(true);
                }}
                style={styles.mchPill}
              >
                <Text style={styles.mchPillText}>
                  {nonEmptyCheckpointsCount > 0
                    ? `${strings.chatCheckpointsBtn} (${nonEmptyCheckpointsCount})`
                    : strings.chatCheckpointsBtn}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                disabled={compacting}
                onPress={() => {
                  setAgentQuickSheetOpen(false);
                  void handleCompact();
                }}
                style={[styles.mchPill, compacting && styles.disabled]}
              >
                <Text style={styles.mchPillText}>{compacting ? "..." : strings.chatCompactBtn}</Text>
              </MotionPressable>
            </>
          ) : null}
        </View>

        <Text style={styles.sectionLabel}>
          {language === "id" ? `Ganti Agen (${agents.length})` : `Switch Agent (${agents.length})`}
        </Text>
        <View style={{ gap: 6 }}>
          {agents.map((ag) => {
            const active = ag.id === agentId;
            const swatch = ag.chatColor || MOBILE_ACCENT_HEX[ag.accent] || palette.sky;
            return (
              <Pressable
                key={ag.id}
                onPress={() => {
                  setAgentQuickSheetOpen(false);
                  if (!active) {
                    router.replace(`/chat/${encodeURIComponent(ag.id)}`);
                  }
                }}
                style={[styles.providerRow, active && styles.providerRowSelected]}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
                  <MobileBotAvatar
                    shape={ag.avatarShape}
                    color={swatch}
                    size={26}
                    running={ag.status === "running"}
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.mchTitle} numberOfLines={1}>
                      {ag.name}
                    </Text>
                    <Text style={styles.providerMeta} numberOfLines={1}>
                      {ag.role || ag.providerId}
                    </Text>
                  </View>
                </View>
                {active ? (
                  <Text style={{ color: palette.emerald, fontSize: 11, fontWeight: "700" }}>
                    {language === "id" ? "Aktif" : "Active"}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </KeyboardSheetModal>

      <KeyboardSheetModal
        visible={editAgentSheetOpen}
        onClose={() => {
          if (!savingAgentEdit) setEditAgentSheetOpen(false);
        }}
        contentContainerStyle={{ gap: 12, paddingBottom: 14 }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {language === "id" ? "Edit Agen & Instruksi" : "Edit Agent & Instructions"}
            </Text>
            <Pressable
              hitSlop={8}
              onPress={() => {
                if (!savingAgentEdit) setEditAgentSheetOpen(false);
              }}
              style={styles.mchPill}
            >
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        {editAgentError ? <Text style={styles.errorLine}>{editAgentError}</Text> : null}
        <View style={{ gap: 6 }}>
          <Text style={styles.sectionLabel}>{strings.hubBotNameLabel}</Text>
          <TextInput
            value={editAgentNameDraft}
            onChangeText={setEditAgentNameDraft}
            placeholder={strings.hubBotNamePlaceholder}
            placeholderTextColor={palette.textSubtle}
            style={styles.modalInput}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.sectionLabel}>{strings.hubBotRoleLabel}</Text>
          <TextInput
            value={editAgentRoleDraft}
            onChangeText={setEditAgentRoleDraft}
            placeholder={strings.hubBotRolePlaceholder}
            placeholderTextColor={palette.textSubtle}
            style={styles.modalInput}
          />
        </View>
        <ExpandableTextArea
          label={language === "id" ? "Instruksi Agen (System Prompt)" : "Agent System Instructions"}
          modalTitle={agent ? `${agent.name} · Instructions` : "Agent Instructions"}
          minHeight={110}
          maxLength={16_000}
          value={editAgentPromptDraft}
          onChangeText={setEditAgentPromptDraft}
          placeholder={strings.settingsSystemPromptPlaceholder}
        />
        <Pressable
          disabled={savingAgentEdit || !editAgentNameDraft.trim()}
          onPress={() => void handleSaveAgentQuickEdit()}
          style={[styles.modalPrimaryBtn, (savingAgentEdit || !editAgentNameDraft.trim()) && styles.disabled]}
        >
          <Text style={styles.sendBtnText}>{savingAgentEdit ? "..." : strings.save}</Text>
        </Pressable>
      </KeyboardSheetModal>
      <KeyboardSheetModal
        visible={canvasSheetOpen}
        onClose={() => setCanvasSheetOpen(false)}
        sheetStyle={{ backgroundColor: palette.surface, minHeight: 460 }}
      >
        <View style={{ flex: 1, minHeight: 420 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingBottom: 10,
            }}
          >
            <Text style={{ color: palette.text, fontSize: 15, fontWeight: "700" }}>
              {language === "id" ? "Kanvas & Workspace Hub" : "Canvas & Workspace Hub"}
            </Text>
            <MotionPressable haptic="light" onPress={() => setCanvasSheetOpen(false)} style={{ padding: 6 }}>
              <MobileIcon name="x" size={18} color={palette.textMuted} />
            </MotionPressable>
          </View>
          {outboxItems.some((item) => item.agentId === agentId) ? (
            <View
              style={{
                borderRadius: 10,
                borderWidth: 1,
                borderColor: palette.amber,
                paddingHorizontal: 10,
                paddingVertical: 6,
                marginBottom: 8,
              }}
            >
              <Text style={{ color: palette.amber, fontSize: 12, fontWeight: "600" }}>
                {language === "id"
                  ? `Antrean offline (${outboxItems.filter((i) => i.agentId === agentId).length}) — kelola di Inbox`
                  : `Offline outbox (${outboxItems.filter((i) => i.agentId === agentId).length}) — manage in Inbox`}
              </Text>
            </View>
          ) : null}
          <WorkspaceHubTabView
            client={client}
            agents={agents}
            sessionAdminPin={sessionAdminPin}
            palette={palette}
            initialSubTab="canvas"
            filterAgentId={agentId}
            filterThreadId={threadId}
          />
        </View>
      </KeyboardSheetModal>
    </HorizonShell>
  );
}
