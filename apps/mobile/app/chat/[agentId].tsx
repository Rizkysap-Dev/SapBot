import type {
  Agent,
  AttachmentRef,
  Message,
  MessageBlock,
  MessageSearchHit,
  PermissionMode,
  PromptTemplate,
  ProviderAccount,
  ProviderAvailability,
  QueueItem,
  ReasoningEffort,
  Thread,
  ToolCallRecord,
  WorkspaceFileEntry,
} from "@sapbot/contracts";
import { extractSpokenForSpeech, formatModelDisplayName } from "@sapbot/contracts";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import * as DocumentPicker from "expo-document-picker";
import { File as ExpoFile, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { Redirect, Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  type ImageStyle,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useAppPinLock } from "../../src/components/AppPinLockGate";
import { KeyboardSheetModal, useKeyboardHeight } from "../../src/components/KeyboardSheetModal";
import { MobileBotAvatar } from "../../src/components/MobileBotAvatar";
import { MobileIcon } from "../../src/components/MobileIcons";
import { MobileInteractionCard } from "../../src/components/MobileInteractionCard";
import { MobileMarkdown } from "../../src/components/MobileMarkdown";
import {
  MotionEntrance,
  MotionPressable,
  MotionPulseDot,
  triggerHaptic,
} from "../../src/components/MobileMotion";
import { HorizonShell } from "../../src/components/MobileShell";
import { SpectralHorizonMobile } from "../../src/components/SpectralHorizonMobile";
import { useHost } from "../../src/context/HostContext";
import { type SapBotMobileStrings, useI18n } from "../../src/i18n";
import { type HorizonPalette, MOBILE_ACCENT_HEX, useHorizonPalette } from "../../src/theme";

const INITIAL_MESSAGE_WINDOW_LIMIT = 60;
const EARLIER_MESSAGE_PAGE_SIZE = 50;

function confirmDestructiveAction(
  title: string,
  message: string,
  strings: SapBotMobileStrings,
  onConfirm: () => void,
): void {
  if (Platform.OS === "web") {
    const win = globalThis as { confirm?: (msg?: string) => boolean };
    if (typeof win.confirm === "function") {
      if (win.confirm(`${title}\n\n${message}`)) {
        onConfirm();
      }
      return;
    }
  }
  Alert.alert(title, message, [
    { text: strings.cancel, style: "cancel" },
    { text: strings.deleteText, style: "destructive", onPress: onConfirm },
  ]);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function parseHtmlSummary(rawHtml: string): {
  title: string | null;
  headings: string[];
  textPreview: string;
} {
  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : null;

  const cleaned = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");

  const headings: string[] = [];
  for (const match of cleaned.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)) {
    const text = decodeHtmlEntities(
      (match[1] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    if (text) headings.push(text);
    if (headings.length >= 6) break;
  }

  const withLineBreaks = cleaned
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|br)\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const lines = decodeHtmlEntities(withLineBreaks)
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);

  return {
    title: title || null,
    headings,
    textPreview: lines.join("\n"),
  };
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const triplet = (b0 << 16) | ((b1 ?? 0) << 8) | (b2 ?? 0);
    out += BASE64_ALPHABET[(triplet >> 18) & 63] ?? "";
    out += BASE64_ALPHABET[(triplet >> 12) & 63] ?? "";
    out += b1 !== undefined ? (BASE64_ALPHABET[(triplet >> 6) & 63] ?? "") : "=";
    out += b2 !== undefined ? (BASE64_ALPHABET[triplet & 63] ?? "") : "=";
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(cleaned[i] ?? "A");
    const c1 = BASE64_ALPHABET.indexOf(cleaned[i + 1] ?? "A");
    const c2Char = cleaned[i + 2] ?? "=";
    const c3Char = cleaned[i + 3] ?? "=";
    const c2 = c2Char === "=" ? 0 : BASE64_ALPHABET.indexOf(c2Char);
    const c3 = c3Char === "=" ? 0 : BASE64_ALPHABET.indexOf(c3Char);
    const triplet = ((c0 & 63) << 18) | ((c1 & 63) << 12) | ((c2 & 63) << 6) | (c3 & 63);
    out.push((triplet >> 16) & 0xff);
    if (c2Char !== "=") out.push((triplet >> 8) & 0xff);
    if (c3Char !== "=") out.push(triplet & 0xff);
  }
  return new Uint8Array(out);
}

interface WebFileHandle {
  name: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

interface WebRecorderLike {
  state: string;
  mimeType?: string;
  ondataavailable: ((ev: { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } }) => void) | null;
  onstop: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface WebAudioStreamLike {
  getTracks: () => Array<{ stop: () => void }>;
}

interface WebHostGlobals {
  document?: {
    createElement: (tag: string) => {
      type: string;
      accept: string;
      href?: string;
      download?: string;
      files?: ArrayLike<WebFileHandle>;
      onchange: (() => void) | null;
      click: () => void;
      remove?: () => void;
    };
    body?: {
      appendChild?: (node: unknown) => void;
    };
  };
  URL?: {
    createObjectURL?: (blob: Blob) => string;
    revokeObjectURL?: (url: string) => void;
  };
  navigator?: {
    mediaDevices?: {
      getUserMedia: (constraints: { audio: boolean }) => Promise<WebAudioStreamLike>;
    };
  };
  MediaRecorder?: {
    new (stream: unknown, options?: { mimeType?: string }): WebRecorderLike;
    isTypeSupported?: (mimeType: string) => boolean;
  };
  Audio?: new (
    src?: string,
  ) => {
    play: () => Promise<void>;
    pause: () => void;
    onended: (() => void) | null;
    onerror: (() => void) | null;
  };
  speechSynthesis?: {
    cancel: () => void;
    speak: (utterance: unknown) => void;
  };
  SpeechSynthesisUtterance?: new (
    text: string,
  ) => {
    lang: string;
    onend: (() => void) | null;
    onerror: (() => void) | null;
  };
}

function AuthenticatedImage({
  uri,
  headers,
  style,
}: {
  uri: string;
  headers: Record<string, string>;
  style: StyleProp<ImageStyle>;
}) {
  const palette = useHorizonPalette();
  const [webBlobUrl, setWebBlobUrl] = useState<string | null>(null);
  const authHeader = headers.Authorization ?? "";

  useEffect(() => {
    if (Platform.OS !== "web") return;
    let active = true;
    let createdUrl: string | null = null;
    const controller = new AbortController();

    void (async () => {
      try {
        const res = await fetch(uri, {
          headers: authHeader ? { Authorization: authHeader } : headers,
          signal: controller.signal,
        });
        if (!res.ok || !active) return;
        const blob = await res.blob();
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setWebBlobUrl(createdUrl);
      } catch {
        // Ignore aborted or unreachable image fetch
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [uri, authHeader]);

  if (Platform.OS === "web") {
    if (!webBlobUrl) {
      return <View style={[style, { backgroundColor: palette.surfaceActive }]} />;
    }
    return <Image source={{ uri: webBlobUrl }} style={style} resizeMode="contain" />;
  }

  return <Image source={{ uri, headers }} style={style} resizeMode="contain" />;
}

function safeDecodeRouteParam(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default function AgentChatScreen() {
  const router = useRouter();
  const palette = useHorizonPalette();
  const { strings, t } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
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
    refreshAgents,
    resolveInteraction,
    subscribeEvents,
  } = useHost();
  const isVpsHost = host?.mode === "vps" || hostPlatform === "linux";
  const hostBadgeName = isVpsHost ? "VPS" : "Mac";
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
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileEntry[]>([]);
  const [attachments, setAttachments] = useState<AttachmentRef[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [dictating, setDictating] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{
    name: string;
    path: string;
    content: string;
    contentType?: string;
    isBinary?: boolean;
    downloading?: boolean;
    truncated: boolean;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState("");
  const [customModelDraft, setCustomModelDraft] = useState("");
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [pendingPrivilegedPatch, setPendingPrivilegedPatch] = useState<{
    patch: { permissionMode?: PermissionMode; computerUse?: boolean };
    label: string;
  } | null>(null);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);
  const [savingPrivilege, setSavingPrivilege] = useState(false);
  const [attachModalOpen, setAttachModalOpen] = useState(false);
  const [attachFileName, setAttachFileName] = useState("note.txt");
  const [attachTextBody, setAttachTextBody] = useState("");
  const [attachError, setAttachError] = useState<string | null>(null);
  const [stagingAttachment, setStagingAttachment] = useState(false);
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
  const listRef = useRef<FlatList<Message> | null>(null);
  const isNearBottomRef = useRef(true);
  const detachedWindowRef = useRef(false);
  const startingDictationRef = useRef(false);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const speechReqSeqRef = useRef(0);
  const lastSpeechFileRef = useRef<ExpoFile | null>(null);
  const webSpeechAudioRef = useRef<{
    pause: () => void;
    onended: (() => void) | null;
    onerror: (() => void) | null;
  } | null>(null);
  const chatAudioPlayer = useAudioPlayer(null);
  const chatAudioStatus = useAudioPlayerStatus(chatAudioPlayer);
  const chatPlayerRef = useRef(chatAudioPlayer);
  chatPlayerRef.current = chatAudioPlayer;
  const dictationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dictationRecorderRef = useRef<WebRecorderLike | null>(null);
  const dictationStreamRef = useRef<WebAudioStreamLike | null>(null);
  const nativeAudioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const nativeRecorderRef = useRef(nativeAudioRecorder);
  nativeRecorderRef.current = nativeAudioRecorder;
  const { keyboardVisible } = useKeyboardHeight();
  const { height: windowHeight } = useWindowDimensions();

  const cleanupSpeechCacheFile = useCallback(() => {
    const prev = lastSpeechFileRef.current;
    lastSpeechFileRef.current = null;
    if (prev) {
      try {
        prev.delete();
      } catch {
        // Ignore cleanup errors
      }
    }
  }, []);

  const stopChatSpeech = useCallback(() => {
    speechReqSeqRef.current += 1;
    if (Platform.OS === "web") {
      const webAudio = webSpeechAudioRef.current;
      if (webAudio) {
        webAudio.onended = null;
        webAudio.onerror = null;
        try {
          webAudio.pause();
        } catch {
          // Ignore pause error
        }
        webSpeechAudioRef.current = null;
      }
      const webGlobals = globalThis as unknown as WebHostGlobals;
      try {
        webGlobals.speechSynthesis?.cancel();
      } catch {
        // Ignore speechSynthesis cancel error
      }
    } else {
      try {
        chatPlayerRef.current.pause();
      } catch {
        // Ignore audio player pause error
      }
      cleanupSpeechCacheFile();
    }
    if (mountedRef.current) {
      setSpeakingMessageId(null);
    }
  }, [cleanupSpeechCacheFile]);

  useEffect(() => {
    if (chatAudioStatus.didJustFinish) {
      cleanupSpeechCacheFile();
      if (mountedRef.current) {
        setSpeakingMessageId(null);
      }
    }
  }, [chatAudioStatus.didJustFinish, cleanupSpeechCacheFile]);

  const showActionNotice = useCallback((msg: string) => {
    if (!mountedRef.current) return;
    setActionNotice(msg);
    if (actionNoticeTimerRef.current) clearTimeout(actionNoticeTimerRef.current);
    actionNoticeTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setActionNotice(null);
    }, 2600);
  }, []);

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

  const loadInitial = useCallback(async () => {
    if (!client || !agentId) return;
    const seq = ++loadSeqRef.current;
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
      const currentId = threadIdRef.current;
      const active =
        (currentId && threadList.some((t) => t.id === currentId) ? currentId : null) ??
        activeThreadFallbackRef.current ??
        threadList[0]?.id ??
        null;
      threadIdRef.current = active;
      setThreadId(active);
      if (active) {
        const windowed = await client.readMessageWindow(active, { limit: INITIAL_MESSAGE_WINDOW_LIMIT });
        if (!mountedRef.current || loadSeqRef.current !== seq || threadIdRef.current !== active) return;
        detachedWindowRef.current = false;
        setMessages(windowed);
        setHasEarlierMessages(windowed.length >= INITIAL_MESSAGE_WINDOW_LIMIT);
        isNearBottomRef.current = true;
        setShowJumpToBottom(false);
        requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: false }));
      } else {
        detachedWindowRef.current = false;
        setMessages([]);
        setHasEarlierMessages(false);
        isNearBottomRef.current = true;
        setShowJumpToBottom(false);
      }
    } catch (err) {
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      setSendError(err instanceof Error ? err.message : strings.chatLoadError);
    }
  }, [client, agentId, strings.chatLoadError]);

  const handleSelectThread = async (nextThreadId: string) => {
    if (!client) return;
    const seq = ++loadSeqRef.current;
    detachedWindowRef.current = false;
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    threadIdRef.current = nextThreadId;
    setThreadId(nextThreadId);
    setHasEarlierMessages(false);
    try {
      const windowed = await client.readMessageWindow(nextThreadId, { limit: INITIAL_MESSAGE_WINDOW_LIMIT });
      if (!mountedRef.current || loadSeqRef.current !== seq || threadIdRef.current !== nextThreadId) return;
      detachedWindowRef.current = false;
      setMessages(windowed);
      setHasEarlierMessages(windowed.length >= INITIAL_MESSAGE_WINDOW_LIMIT);
      requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated: false }));
    } catch (err) {
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      setSendError(err instanceof Error ? err.message : strings.chatLoadThreadError);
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
        setSendError(err instanceof Error ? err.message : strings.chatOpenMsgFailed);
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
        setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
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
        const remaining = threads.filter((t) => t.id !== targetId);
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
      const created = await client.createThread(agentId);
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
    setDraft("");
    setAttachments([]);
    setSendError(null);
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
  }, [agentId]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (wsConnectedEpoch <= 0 || !client || !agentId) return;
    void client
      .listThreads(agentId)
      .then((threadList) => {
        if (!mountedRef.current) return;
        setThreads(threadList);
        if (!threadIdRef.current && threadList.length > 0) {
          const fallbackId =
            threadList.find((t) => t.id === activeThreadFallbackRef.current)?.id ?? threadList[0]?.id;
          if (!fallbackId) return;
          threadIdRef.current = fallbackId;
          setThreadId(fallbackId);
          void client
            .readMessageWindow(fallbackId, { limit: INITIAL_MESSAGE_WINDOW_LIMIT })
            .then((windowed) => {
              if (!mountedRef.current || threadIdRef.current !== fallbackId) return;
              setMessages(windowed);
              setHasEarlierMessages(windowed.length >= INITIAL_MESSAGE_WINDOW_LIMIT);
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
    const active = threadIdRef.current;
    void client
      .listQueue(agentId)
      .then((pending) => {
        if (mountedRef.current) setQueueItems(pending);
      })
      .catch(() => {});
    if (!active) return;
    void client
      .readMessageWindow(active, { limit: INITIAL_MESSAGE_WINDOW_LIMIT })
      .then((windowed) => {
        if (!mountedRef.current || threadIdRef.current !== active) return;
        setMessages(windowed);
        setHasEarlierMessages(windowed.length >= INITIAL_MESSAGE_WINDOW_LIMIT);
      })
      .catch(() => {});
  }, [wsConnectedEpoch, client, agentId]);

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
        setThreads((prev) => {
          const exists = prev.some((t) => t.id === event.thread.id);
          return exists
            ? prev.map((t) => (t.id === event.thread.id ? event.thread : t))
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
                  const idx = msg.toolCalls.findIndex((t) => t.id === incomingTool.id);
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
              content: event.textDelta ? msg.content + event.textDelta : msg.content,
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
      }
    });
  }, [agentId, subscribeEvents]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopChatSpeech();
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      if (actionNoticeTimerRef.current) {
        clearTimeout(actionNoticeTimerRef.current);
        actionNoticeTimerRef.current = null;
      }
      if (dictationTimerRef.current) {
        clearTimeout(dictationTimerRef.current);
        dictationTimerRef.current = null;
      }
      if (dictationRecorderRef.current && dictationRecorderRef.current.state === "recording") {
        dictationRecorderRef.current.onstop = null;
        dictationRecorderRef.current.stop();
      }
      dictationRecorderRef.current = null;
      if (dictationStreamRef.current) {
        for (const tr of dictationStreamRef.current.getTracks()) tr.stop();
        dictationStreamRef.current = null;
      }
      if (Platform.OS !== "web") {
        if (nativeRecorderRef.current.isRecording) {
          void nativeRecorderRef.current.stop().catch(() => {});
        }
        void setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
      }
    };
  }, [stopChatSpeech]);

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

  if (agents.length > 0 && !agent) {
    return (
      <HorizonShell
        activeDock="chat"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/agents"))}
      >
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.emptyChatBox}>
          <Text style={styles.emptyChatTitle}>{strings.chatAgentNotFoundTitle}</Text>
          <Text style={styles.emptyChatSub}>{strings.chatAgentNotFoundSub}</Text>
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

  const handleSend = async () => {
    const sentDraft = draft;
    const prompt = sentDraft.trim();
    const sentAttachments = attachments;
    if ((!prompt && sentAttachments.length === 0) || !agentId || sending) return;
    setSendError(null);
    setSending(true);
    isNearBottomRef.current = true;
    setShowJumpToBottom(false);
    if (!threadIdRef.current) {
      awaitingFirstThreadAgentRef.current = agentId;
    }
    try {
      const effectivePrompt = prompt || t("chatAttachedFilesPrompt", { count: sentAttachments.length });
      const res = await client.sendMessage(
        agentId,
        effectivePrompt,
        threadId,
        sentAttachments.map((a) => a.path),
      );
      setDraft((curr) => (curr === sentDraft ? "" : curr));
      const sentIds = new Set(sentAttachments.map((a) => a.id));
      setAttachments((curr) => curr.filter((a) => !sentIds.has(a.id)));
      awaitingFirstThreadAgentRef.current = null;
      if (res.thread.id !== threadIdRef.current) {
        threadIdRef.current = res.thread.id;
        setThreadId(res.thread.id);
        setThreads((prev) => (prev.some((t) => t.id === res.thread.id) ? prev : [res.thread, ...prev]));
        detachedWindowRef.current = false;
        const reloaded = await client.listMessages(res.thread.id).catch(() => null);
        if (reloaded && mountedRef.current) {
          setMessages(reloaded);
        }
      } else if (detachedWindowRef.current) {
        detachedWindowRef.current = false;
        const reloaded = await client.listMessages(res.thread.id).catch(() => null);
        if (reloaded && mountedRef.current) {
          setMessages(reloaded);
        }
      }
      requestAnimationFrame(() => scrollMessagesToEnd(true));
    } catch (err) {
      awaitingFirstThreadAgentRef.current = null;
      setSendError(err instanceof Error ? err.message : strings.chatSendFailed);
    } finally {
      awaitingFirstThreadAgentRef.current = null;
      if (mountedRef.current) {
        setSending(false);
      }
    }
  };

  const handleStageTextAttachment = async () => {
    const name = attachFileName.trim() || "note.txt";
    const body = attachTextBody.trim();
    if (!body || stagingAttachment) return;
    setAttachError(null);
    setStagingAttachment(true);
    try {
      const staged = await client.stageTempAttachment(name, body, true);
      setAttachments((prev) => [...prev, staged]);
      setAttachTextBody("");
      setAttachModalOpen(false);
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : strings.chatStageAttachFailed);
    } finally {
      if (mountedRef.current) {
        setStagingAttachment(false);
      }
    }
  };

  const handlePickPhoto = async () => {
    if (stagingAttachment) return;
    setAttachError(null);
    setStagingAttachment(true);
    try {
      const result = await runWithPickerGuard(async () => {
        if (Platform.OS !== "web") {
          const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!perm.granted) {
            return { permissionDenied: true as const };
          }
        }
        const picked = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          base64: true,
          quality: 0.85,
        });
        return { permissionDenied: false as const, picked };
      });
      if (result.permissionDenied) {
        setAttachError(strings.chatPhotoPermRequired);
        return;
      }
      if (result.picked.canceled || !result.picked.assets?.[0]) return;
      const asset = result.picked.assets[0];
      const fileName = asset.fileName || `photo-${Date.now()}.jpg`;
      let base64 = asset.base64 ?? "";
      if (!base64 && asset.uri) {
        const buf = await new ExpoFile(asset.uri).arrayBuffer();
        base64 = bytesToBase64(new Uint8Array(buf));
      }
      if (!base64) {
        setAttachError(strings.chatCannotReadImage);
        return;
      }
      if (base64.length > 11_500_000) {
        setAttachError(strings.chatImageTooLarge);
        return;
      }
      const staged = await client.stageTempAttachment(fileName, base64, false);
      setAttachments((prev) => [...prev, staged]);
      setAttachModalOpen(false);
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : strings.chatAttachPhotoFailed);
    } finally {
      if (mountedRef.current) {
        setStagingAttachment(false);
      }
    }
  };

  const handlePickDocument = async () => {
    if (stagingAttachment) return;
    setAttachError(null);
    const webGlobals = globalThis as unknown as WebHostGlobals;
    if (Platform.OS === "web" && webGlobals.document) {
      const input = webGlobals.document.createElement("input");
      input.type = "file";
      input.accept = "image/*,text/*,application/pdf,.md,.json,.ts,.js";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        setStagingAttachment(true);
        try {
          const buffer = await file.arrayBuffer();
          if (buffer.byteLength > 8_500_000) {
            setAttachError(strings.chatFileTooLarge);
            return;
          }
          const b64 = bytesToBase64(new Uint8Array(buffer));
          const staged = await client.stageTempAttachment(file.name, b64, false);
          setAttachments((prev) => [...prev, staged]);
          setAttachModalOpen(false);
        } catch (err) {
          setAttachError(err instanceof Error ? err.message : strings.chatUploadFileFailed);
        } finally {
          if (mountedRef.current) {
            setStagingAttachment(false);
          }
        }
      };
      input.click();
      return;
    }

    setStagingAttachment(true);
    try {
      const result = await runWithPickerGuard(() =>
        DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          multiple: false,
        }),
      );
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (typeof asset.size === "number" && asset.size > 8_500_000) {
        setAttachError(strings.chatFileTooLarge);
        return;
      }
      const buf = await new ExpoFile(asset.uri).arrayBuffer();
      if (buf.byteLength > 8_500_000) {
        setAttachError(strings.chatFileTooLarge);
        return;
      }
      const b64 = bytesToBase64(new Uint8Array(buf));
      const staged = await client.stageTempAttachment(asset.name || `file-${Date.now()}`, b64, false);
      setAttachments((prev) => [...prev, staged]);
      setAttachModalOpen(false);
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : strings.chatAttachDocFailed);
    } finally {
      if (mountedRef.current) {
        setStagingAttachment(false);
      }
    }
  };

  const handleOpenFilePreview = async (name: string, filePath: string) => {
    if (!client) return;
    setPreviewFile({
      name,
      path: filePath,
      content: "",
      truncated: false,
      loading: true,
      error: null,
    });
    try {
      let mediaError: unknown = null;
      try {
        const res = await client.readMediaTextPreview(filePath);
        if (!mountedRef.current) return;
        if (res.content || res.contentType.startsWith("text/")) {
          setPreviewFile({
            name,
            path: filePath,
            content: res.content || strings.chatEmptyTextFile,
            truncated: res.truncated,
            loading: false,
            error: null,
          });
          return;
        }
        if (res.contentType) {
          setPreviewFile({
            name,
            path: filePath,
            content: "",
            contentType: res.contentType,
            isBinary: true,
            downloading: false,
            truncated: false,
            loading: false,
            error: null,
          });
          return;
        }
      } catch (err) {
        mediaError = err;
      }

      if (!filePath.startsWith("/")) {
        const preview = await client.readFilePreview(agentId, filePath);
        if (!mountedRef.current) return;
        setPreviewFile({
          name,
          path: filePath,
          content: preview.content || strings.chatEmptyTextFile,
          truncated: preview.truncated,
          loading: false,
          error: null,
        });
        return;
      }

      throw mediaError instanceof Error ? mediaError : new Error(strings.chatPreviewLoadFailed);
    } catch (err) {
      if (!mountedRef.current) return;
      setPreviewFile({
        name,
        path: filePath,
        content: "",
        truncated: false,
        loading: false,
        error: err instanceof Error ? err.message : strings.chatPreviewLoadFailed,
      });
    }
  };

  const handleDownloadOrShareFile = async (file: { name: string; path: string }) => {
    if (!client) return;
    setPreviewFile((prev) => (prev ? { ...prev, downloading: true, error: null } : prev));
    try {
      const response = await fetch(client.getMediaUrl(file.path), {
        method: "GET",
        headers: client.getAuthHeaders(),
      });
      if (!response.ok) {
        throw new Error(t("chatDownloadHttpError", { status: response.status }));
      }
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || `file-${Date.now()}`;
      if (Platform.OS === "web") {
        const blob = await response.blob();
        const webGlobals = globalThis as unknown as WebHostGlobals;
        const objectUrl = webGlobals.URL?.createObjectURL?.(blob);
        if (!objectUrl || !webGlobals.document) {
          throw new Error(strings.chatBrowserDownloadUnavailable);
        }
        const anchor = webGlobals.document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = safeName;
        webGlobals.document.body?.appendChild?.(anchor);
        anchor.click();
        anchor.remove?.();
        setTimeout(() => {
          webGlobals.URL?.revokeObjectURL?.(objectUrl);
        }, 2_000);
        showActionNotice(t("chatDownloadingFile", { name: file.name }));
        return;
      }

      const buf = await response.arrayBuffer();
      const cacheFile = new ExpoFile(Paths.cache, `${Date.now()}-${safeName}`);
      cacheFile.write(new Uint8Array(buf));
      await runWithPickerGuard(() =>
        Share.share({
          url: cacheFile.uri,
          title: file.name,
        }),
      );
    } catch (err) {
      if (mountedRef.current) {
        setPreviewFile((prev) =>
          prev ? { ...prev, error: err instanceof Error ? err.message : strings.chatDownloadFailed } : prev,
        );
      }
    } finally {
      if (mountedRef.current) {
        setPreviewFile((prev) => (prev ? { ...prev, downloading: false } : prev));
      }
    }
  };

  const stopAndTranscribeNative = async () => {
    const recorder = nativeRecorderRef.current;
    setTranscribingVoice(true);
    try {
      await recorder.stop();
      const recordedUri = recorder.uri;
      if (!recordedUri || !mountedRef.current) return;
      const buf = await new ExpoFile(recordedUri).arrayBuffer();
      if (!mountedRef.current) return;
      if (buf.byteLength === 0) {
        setSendError(strings.chatVoiceEmpty);
        return;
      }
      const lowerUri = recordedUri.toLowerCase();
      const nativeMime = lowerUri.endsWith(".wav")
        ? "audio/wav"
        : lowerUri.endsWith(".caf")
          ? "audio/x-caf"
          : lowerUri.endsWith(".webm")
            ? "audio/webm"
            : lowerUri.endsWith(".3gp")
              ? "audio/3gpp"
              : "audio/mp4";
      const res = await client.transcribeVoice(bytesToBase64(new Uint8Array(buf)), nativeMime);
      if (!mountedRef.current) return;
      if (res.transcript) {
        setDraft((prev) => (prev ? `${prev} ${res.transcript}` : res.transcript));
      } else if (!res.ok && res.error) {
        setSendError(res.error);
      }
    } catch (err) {
      if (mountedRef.current) {
        setSendError(err instanceof Error ? err.message : strings.chatTranscribeFailed);
      }
    } finally {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
      if (mountedRef.current) {
        setDictating(false);
        setTranscribingVoice(false);
      }
    }
  };

  const handleVoiceDictation = async () => {
    if (transcribingVoice || startingDictationRef.current) return;
    if (dictating) {
      if (dictationTimerRef.current) {
        clearTimeout(dictationTimerRef.current);
        dictationTimerRef.current = null;
      }
      if (Platform.OS === "web") {
        if (dictationRecorderRef.current && dictationRecorderRef.current.state === "recording") {
          setTranscribingVoice(true);
          dictationRecorderRef.current.stop();
        }
      } else if (nativeRecorderRef.current.isRecording) {
        await stopAndTranscribeNative();
      } else {
        setDictating(false);
      }
      return;
    }

    if (Platform.OS !== "web") {
      startingDictationRef.current = true;
      try {
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) {
          setSendError(strings.chatMicPermDictation);
          return;
        }
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
        setSendError(null);
        await nativeRecorderRef.current.prepareToRecordAsync();
        nativeRecorderRef.current.record();
        setDictating(true);
        dictationTimerRef.current = setTimeout(() => {
          dictationTimerRef.current = null;
          if (nativeRecorderRef.current.isRecording) {
            void stopAndTranscribeNative();
          }
        }, 60_000);
      } catch (err) {
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
        if (mountedRef.current) {
          setDictating(false);
          setSendError(err instanceof Error ? err.message : strings.chatDictationStartFailed);
        }
      } finally {
        startingDictationRef.current = false;
      }
      return;
    }

    const webGlobals = globalThis as unknown as WebHostGlobals;
    if (!webGlobals.navigator?.mediaDevices?.getUserMedia || !webGlobals.MediaRecorder) {
      setSendError(strings.chatWebRecordUnsupported);
      return;
    }
    let acquiredStream: WebAudioStreamLike | null = null;
    startingDictationRef.current = true;
    try {
      setSendError(null);
      const stream = await webGlobals.navigator.mediaDevices.getUserMedia({ audio: true });
      acquiredStream = stream;
      if (!mountedRef.current) {
        for (const tr of stream.getTracks()) tr.stop();
        return;
      }
      dictationStreamRef.current = stream;
      const isSupported = webGlobals.MediaRecorder.isTypeSupported?.bind(webGlobals.MediaRecorder);
      const chosenMime = isSupported
        ? (["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => isSupported(m)) ?? "")
        : "";
      const recorder = chosenMime
        ? new webGlobals.MediaRecorder(stream, { mimeType: chosenMime })
        : new webGlobals.MediaRecorder(stream);
      dictationRecorderRef.current = recorder;
      setDictating(true);
      const chunkPromises: Array<Promise<Uint8Array>> = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          chunkPromises.push(ev.data.arrayBuffer().then((ab) => new Uint8Array(ab)));
        }
      };
      recorder.onstop = async () => {
        for (const tr of stream.getTracks()) tr.stop();
        dictationStreamRef.current = null;
        dictationRecorderRef.current = null;
        if (!mountedRef.current) return;
        setTranscribingVoice(true);
        try {
          const buffers = await Promise.all(chunkPromises);
          if (!mountedRef.current) return;
          const totalLen = buffers.reduce((sum, item) => sum + item.length, 0);
          if (totalLen === 0) {
            setSendError(strings.chatVoiceEmptyRetry);
            return;
          }
          const merged = new Uint8Array(totalLen);
          let offset = 0;
          for (const chunk of buffers) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          const mimeType = recorder.mimeType || chosenMime || "audio/webm";
          const res = await client.transcribeVoice(bytesToBase64(merged), mimeType);
          if (!mountedRef.current) return;
          if (res.transcript) {
            setDraft((prev) => (prev ? `${prev} ${res.transcript}` : res.transcript));
          } else if (!res.ok && res.error) {
            setSendError(res.error);
          }
        } catch (err) {
          if (mountedRef.current) {
            setSendError(err instanceof Error ? err.message : strings.chatTranscribeFailed);
          }
        } finally {
          if (mountedRef.current) {
            setDictating(false);
            setTranscribingVoice(false);
          }
        }
      };
      recorder.start();
      dictationTimerRef.current = setTimeout(() => {
        dictationTimerRef.current = null;
        if (recorder.state === "recording") {
          setTranscribingVoice(true);
          recorder.stop();
        }
      }, 60_000);
    } catch (err) {
      if (acquiredStream) {
        for (const tr of acquiredStream.getTracks()) tr.stop();
        if (dictationStreamRef.current === acquiredStream) {
          dictationStreamRef.current = null;
        }
      }
      if (mountedRef.current) {
        setDictating(false);
        setTranscribingVoice(false);
        setSendError(err instanceof Error ? err.message : strings.chatMicDenied);
      }
    } finally {
      startingDictationRef.current = false;
    }
  };

  const handleCompact = async () => {
    if (!threadId || compacting) return;
    setSendError(null);
    setCompacting(true);
    try {
      const updated = await client.compactThread(threadId);
      if (updated) {
        setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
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
    try {
      await client.updateAgent(agentId, patch);
      await refreshAgents();
    } catch (err) {
      setModelError(err instanceof Error ? err.message : strings.chatUpdateAgentFailed);
    }
  };

  const handleSelectPermissionMode = async (mode: PermissionMode) => {
    if (!agentId || !agent || agent.permissionMode === mode) return;
    setModelError(null);
    if (mode === "full-access" && agent.permissionMode !== "full-access") {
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
        label: strings.chatElevateFullAccessLabel,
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
    const nav = (
      globalThis as { navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } } }
    ).navigator;
    if (Platform.OS === "web" && nav?.clipboard?.writeText) {
      await nav.clipboard.writeText(clean);
      showActionNotice(strings.chatCopiedNotice);
      return;
    }
    await runWithPickerGuard(() => Share.share({ message: clean }));
  };

  const handleSpeakMessage = async (messageId: string, content: string) => {
    if (!client) return;
    if (speakingMessageId === messageId) {
      stopChatSpeech();
      return;
    }
    stopChatSpeech();
    const seq = ++speechReqSeqRef.current;
    setSendError(null);
    setSpeakingMessageId(messageId);
    try {
      const synth = await client.synthesizeVoice(content);
      if (!mountedRef.current || speechReqSeqRef.current !== seq) return;
      if (synth.ok && synth.audioBase64) {
        const mime = synth.mimeType || "audio/mp4";
        if (Platform.OS === "web") {
          const webGlobals = globalThis as unknown as WebHostGlobals;
          if (webGlobals.Audio) {
            const audio = new webGlobals.Audio(`data:${mime};base64,${synth.audioBase64}`);
            webSpeechAudioRef.current = audio;
            audio.onended = () => {
              if (mountedRef.current && speechReqSeqRef.current === seq) {
                setSpeakingMessageId(null);
              }
            };
            audio.onerror = () => {
              if (mountedRef.current && speechReqSeqRef.current === seq) {
                setSpeakingMessageId(null);
              }
            };
            await audio.play();
            return;
          }
        } else {
          cleanupSpeechCacheFile();
          const ext = mime.includes("mpeg") || mime.includes("mp3") ? "mp3" : "m4a";
          const cacheFile = new ExpoFile(Paths.cache, `sapbot-chat-tts-${Date.now()}.${ext}`);
          cacheFile.write(base64ToBytes(synth.audioBase64));
          lastSpeechFileRef.current = cacheFile;
          await setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          }).catch(() => {});
          if (!mountedRef.current || speechReqSeqRef.current !== seq) {
            cleanupSpeechCacheFile();
            return;
          }
          chatPlayerRef.current.replace(cacheFile.uri);
          chatPlayerRef.current.play();
          return;
        }
      }

      if (Platform.OS === "web") {
        const webGlobals = globalThis as unknown as WebHostGlobals;
        const cleanSpoken = extractSpokenForSpeech(content);
        if (cleanSpoken && webGlobals.speechSynthesis && webGlobals.SpeechSynthesisUtterance) {
          webGlobals.speechSynthesis.cancel();
          const utterance = new webGlobals.SpeechSynthesisUtterance(cleanSpoken);
          utterance.lang = synth.detectedLanguage === "en" ? "en-US" : "id-ID";
          utterance.onend = () => {
            if (mountedRef.current && speechReqSeqRef.current === seq) {
              setSpeakingMessageId(null);
            }
          };
          utterance.onerror = () => {
            if (mountedRef.current && speechReqSeqRef.current === seq) {
              setSpeakingMessageId(null);
            }
          };
          webGlobals.speechSynthesis.speak(utterance);
          return;
        }
      }

      if (hostPlatform !== "linux") {
        await client.speakText(content);
        if (mountedRef.current && speechReqSeqRef.current === seq) {
          setSpeakingMessageId(null);
        }
        return;
      }

      if (mountedRef.current && speechReqSeqRef.current === seq) {
        setSpeakingMessageId(null);
        setSendError(strings.chatTtsUnavailable);
      }
    } catch (err) {
      if (mountedRef.current && speechReqSeqRef.current === seq) {
        setSpeakingMessageId(null);
        setSendError(err instanceof Error ? err.message : strings.chatSpeakFailed);
      }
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
        setSendError(err instanceof Error ? err.message : strings.chatBranchFailed);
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
              <MobileBotAvatar
                shape={agent?.avatarShape ?? "bulat"}
                color={agentColor}
                size={30}
                running={agent?.status === "running"}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.mchTitle} numberOfLines={1}>
                  {agent?.name ?? strings.screenChatTitle}
                </Text>
                <Text style={styles.mchSub} numberOfLines={1}>
                  {modelShort} · {host.name}
                </Text>
              </View>
            </View>
            <View style={styles.mchActions}>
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
              {threadId ? (
                <MotionPressable
                  haptic="light"
                  hitSlop={6}
                  disabled={compacting}
                  onPress={() => void handleCompact()}
                  style={[styles.mchPill, compacting && styles.disabled]}
                  accessibilityLabel={strings.chatCompactA11y}
                >
                  <Text style={styles.mchPillText}>{compacting ? "..." : strings.chatCompactBtn}</Text>
                </MotionPressable>
              ) : null}
            </View>
          </View>

          {/* Compact Thread Strip */}
          <View style={styles.threadBar}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.threadScroll}
            >
              {threads.map((tItem) => (
                <MotionPressable
                  key={tItem.id}
                  haptic="selection"
                  hitSlop={4}
                  onPress={() => void handleSelectThread(tItem.id)}
                  onLongPress={() => {
                    triggerHaptic("light");
                    setThreadManageError(null);
                    setManagedThread(tItem);
                    setRenameThreadDraft(tItem.title || "");
                  }}
                  style={[styles.threadChip, threadId === tItem.id && styles.threadChipActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.threadChipText, threadId === tItem.id && styles.threadChipTextActive]}
                  >
                    {tItem.title || strings.chatMainThreadFallback}
                  </Text>
                </MotionPressable>
              ))}
            </ScrollView>
            <MotionPressable
              haptic="light"
              hitSlop={6}
              disabled={creatingThread}
              onPress={() => void handleNewThread()}
              style={[styles.newThreadBtn, creatingThread && styles.disabled]}
              accessibilityLabel={strings.chatNewThreadA11y}
            >
              <Text style={styles.newThreadText}>{creatingThread ? "..." : strings.chatNewThreadBtn}</Text>
            </MotionPressable>
          </View>

          {/* Inline Host Approval Card (K2 · 05C / 05H) */}
          {agentInteractions.length > 0 ? (
            <View style={styles.inlineApprovalWrap}>
              <ScrollView
                style={{ maxHeight: keyboardVisible ? 120 : 230 }}
                contentContainerStyle={{ gap: 8 }}
                keyboardShouldPersistTaps="handled"
              >
                {agentInteractions.map((req) => (
                  <MobileInteractionCard key={req.id} request={req} onResolve={resolveInteraction} />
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
                const { contentOffset } = e.nativeEvent;
                const nearBottom = contentOffset.y < 140;
                isNearBottomRef.current = nearBottom;
                if (nearBottom && detachedWindowRef.current && threadIdRef.current) {
                  detachedWindowRef.current = false;
                  setShowJumpToBottom(false);
                  void handleSelectThread(threadIdRef.current);
                  return;
                }
                setShowJumpToBottom(!nearBottom && invertedMessages.length > 0);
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
              }
              renderItem={({ item }) => {
                const isUser = item.role === "user";
                const isHighlighted = highlightedMessageId === item.id;
                return (
                  <View style={[styles.bubbleRow, isUser ? styles.rowEnd : styles.rowStart]}>
                    <Pressable
                      onLongPress={() => {
                        triggerHaptic("light");
                        setContextMessage(item);
                      }}
                      style={[
                        styles.bubble,
                        isUser ? styles.userBubble : styles.assistantBubble,
                        item.pinned && styles.pinnedBubble,
                        isHighlighted && styles.highlightedBubble,
                      ]}
                    >
                      {!isUser ? (
                        <Text style={styles.assistantMeta}>
                          {agent?.name ?? "SapBot"} ·{" "}
                          {activeProvider?.displayName ?? agent?.providerId ?? "AI"}
                        </Text>
                      ) : null}

                      {!isUser && item.reasoning ? (
                        <View style={styles.reasoningBox}>
                          <Pressable
                            onPress={() =>
                              setExpandedReasoningIds((prev) => ({
                                ...prev,
                                [item.id]: !prev[item.id],
                              }))
                            }
                            style={styles.reasoningHeader}
                          >
                            <Text style={styles.reasoningLabel}>
                              {expandedReasoningIds[item.id]
                                ? strings.chatHideReasoning
                                : strings.chatShowReasoning}
                            </Text>
                          </Pressable>
                          {expandedReasoningIds[item.id] ? (
                            <Text style={styles.reasoningText}>{item.reasoning}</Text>
                          ) : null}
                        </View>
                      ) : null}

                      {!isUser && item.toolCalls.length > 0 ? (
                        <View style={styles.toolCallsWrap}>
                          {item.toolCalls.map((tc) => (
                            <MotionPressable
                              key={tc.id}
                              haptic="selection"
                              onPress={() => setInspectedTool(tc)}
                              style={[
                                styles.toolCallPill,
                                tc.status === "running"
                                  ? styles.toolCallRunning
                                  : tc.status === "error"
                                    ? styles.toolCallError
                                    : null,
                              ]}
                            >
                              <Text style={styles.toolCallText} numberOfLines={1}>
                                {tc.status === "running"
                                  ? strings.chatToolRunning
                                  : tc.status === "error"
                                    ? strings.chatToolError
                                    : strings.chatToolDone}{" "}
                                · {tc.name}
                              </Text>
                            </MotionPressable>
                          ))}
                        </View>
                      ) : null}

                      {item.content ? (
                        <MobileMarkdown
                          content={item.content}
                          tone={isUser ? "onDarkBubble" : "default"}
                          onOpenWorkspaceFile={(relativePath, label) => {
                            void handleOpenFilePreview(label, relativePath);
                          }}
                          onCopyCode={copyTextOut}
                        />
                      ) : item.status === "streaming" ? (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <MotionPulseDot color={palette.emerald} size={7} />
                          <Text style={[styles.bubbleText, isUser && styles.userBubbleText]}>
                            {strings.chatWritingResponse}
                          </Text>
                        </View>
                      ) : null}

                      {item.blocks && item.blocks.length > 0 ? (
                        <View style={styles.blocksWrap}>
                          {item.blocks.map((blk) => (
                            <MotionPressable
                              key={blk.id}
                              haptic="light"
                              onPress={() => setInspectedBlock(blk)}
                              style={styles.htmlCard}
                            >
                              <Text style={styles.htmlCardTitle}>
                                {t("chatBlockTitlePrefix", { title: blk.title })}
                              </Text>
                              {blk.type === "interaction_summary" && blk.summary ? (
                                <Text style={styles.htmlCardSub} numberOfLines={2}>
                                  {blk.summary}
                                </Text>
                              ) : (
                                <Text style={styles.htmlCardSub}>{strings.chatBlockTapPreview}</Text>
                              )}
                            </MotionPressable>
                          ))}
                        </View>
                      ) : null}

                      {item.attachments.length > 0 ? (
                        <View style={styles.attachmentsWrap}>
                          {item.attachments.map((att) => {
                            const isImg =
                              att.mimeType.startsWith("image/") || /\.(png|jpe?g|gif|webp)$/iu.test(att.name);
                            const uri = client.getMediaUrl(att.path);
                            return isImg ? (
                              <Pressable
                                key={att.id}
                                accessibilityLabel={att.name}
                                onPress={() => setLightboxUrl(uri)}
                              >
                                <AuthenticatedImage
                                  uri={uri}
                                  headers={client.getAuthHeaders()}
                                  style={styles.inlineImage}
                                />
                              </Pressable>
                            ) : (
                              <Pressable
                                key={att.id}
                                accessibilityLabel={att.name}
                                onPress={() => void handleOpenFilePreview(att.name, att.path)}
                                style={styles.fileChip}
                              >
                                <MobileIcon name="paperclip" size={12} color={palette.textSecondary} />
                                <Text style={styles.fileChipText} numberOfLines={1}>
                                  {att.name}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : null}

                      {item.errorMessage ? <Text style={styles.errorLine}>{item.errorMessage}</Text> : null}

                      <View style={styles.msgFooter}>
                        {["👍", "🚀"].map((emoji) => (
                          <MotionPressable
                            key={emoji}
                            haptic="selection"
                            hitSlop={6}
                            style={styles.reactBtn}
                            onPress={() =>
                              void client
                                .reactMessage(item.id, emoji)
                                .then((updated) => {
                                  if (updated) {
                                    setMessages((prev) =>
                                      prev.map((m) => (m.id === updated.id ? updated : m)),
                                    );
                                  }
                                })
                                .catch((err) => {
                                  setSendError(err instanceof Error ? err.message : strings.chatSendFailed);
                                })
                            }
                          >
                            <Text style={styles.reactText}>
                              {emoji} {item.reactions?.[emoji]?.length ?? ""}
                            </Text>
                          </MotionPressable>
                        ))}
                        <MotionPressable
                          haptic="selection"
                          hitSlop={6}
                          style={styles.reactBtn}
                          onPress={() =>
                            void client
                              .toggleMessagePin(item.id)
                              .then((updated) => {
                                if (updated) {
                                  setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
                                }
                              })
                              .catch((err) => {
                                setSendError(
                                  err instanceof Error ? err.message : strings.chatUpdateAgentFailed,
                                );
                              })
                          }
                        >
                          <Text style={styles.reactText}>
                            {item.pinned ? strings.chatPinned : strings.chatPin}
                          </Text>
                        </MotionPressable>
                        {item.content ? (
                          <MotionPressable
                            haptic="light"
                            hitSlop={6}
                            style={styles.reactBtn}
                            onPress={() => void handleSpeakMessage(item.id, item.content)}
                          >
                            <Text style={styles.reactText}>
                              {speakingMessageId === item.id ? strings.chatStopSpeak : strings.chatSpeak}
                            </Text>
                          </MotionPressable>
                        ) : null}
                      </View>
                    </Pressable>
                  </View>
                );
              }}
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

          {/* Queued Messages Bar */}
          {queueItems.length > 0 && (
            <View style={styles.queueBar}>
              <Text style={styles.queueLabel}>{t("chatQueueLabel", { count: queueItems.length })}</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.queueScroll}
              >
                {queueItems.map((q) => (
                  <View key={q.id} style={styles.queueItemChip}>
                    <Text style={styles.queueItemText} numberOfLines={1}>
                      {q.prompt}
                    </Text>
                    {q.status === "queued" && (
                      <>
                        <MotionPressable
                          haptic="light"
                          hitSlop={6}
                          accessibilityLabel={strings.chatSteerBtn}
                          onPress={() =>
                            void client.steerQueueItemNow(q.id).catch((err) => {
                              setSendError(err instanceof Error ? err.message : strings.chatSteerFailed);
                            })
                          }
                          style={styles.queueMicroBtn}
                        >
                          <Text style={styles.queueSteerText}>{strings.chatSteerBtn}</Text>
                        </MotionPressable>
                        <MotionPressable
                          haptic="light"
                          hitSlop={8}
                          accessibilityLabel={strings.cancel}
                          onPress={() =>
                            void client.cancelQueueItem(q.id).catch((err) => {
                              setSendError(
                                err instanceof Error ? err.message : strings.chatCancelQueueFailed,
                              );
                            })
                          }
                          style={styles.queueMicroBtn}
                        >
                          <MobileIcon name="x" size={12} color={palette.danger} />
                        </MotionPressable>
                      </>
                    )}
                  </View>
                ))}
              </ScrollView>
            </View>
          )}

          {actionNotice ? (
            <View style={styles.actionNoticeBar}>
              <Text style={styles.actionNoticeText}>{actionNotice}</Text>
            </View>
          ) : null}

          {sendError ? (
            <View style={styles.sendErrorBar}>
              <Text style={styles.sendErrorText}>{sendError}</Text>
            </View>
          ) : null}

          {attachments.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={styles.promptStrip}
              contentContainerStyle={styles.promptStripContent}
            >
              {attachments.map((att) => (
                <MotionPressable
                  key={att.id}
                  haptic="light"
                  accessibilityLabel={att.name}
                  onPress={() => setAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                  style={styles.attachChip}
                >
                  <MobileIcon name="paperclip" size={11} color={palette.text} />
                  <Text style={styles.attachChipText} numberOfLines={1}>
                    {att.name}
                  </Text>
                  <MobileIcon name="x" size={11} color={palette.textMuted} />
                </MotionPressable>
              ))}
            </ScrollView>
          ) : null}

          {mentionCandidates.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={styles.promptStrip}
              contentContainerStyle={styles.promptStripContent}
            >
              {mentionCandidates.map((cand) => (
                <MotionPressable
                  key={cand.key}
                  haptic="selection"
                  onPress={() => {
                    const base = draft.slice(0, draft.length - (mentionMatch?.rawLength ?? 0));
                    setDraft(`${base}${cand.insert}`);
                  }}
                  style={styles.promptChip}
                >
                  <Text style={styles.promptChipText}>{cand.label}</Text>
                </MotionPressable>
              ))}
            </ScrollView>
          ) : null}

          {prompts.length > 0 && (!draft || draft.startsWith("/")) ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={styles.promptStrip}
              contentContainerStyle={styles.promptStripContent}
            >
              {prompts.map((tpl) => (
                <MotionPressable
                  key={tpl.id}
                  haptic="selection"
                  onPress={() => setDraft(tpl.content)}
                  style={styles.promptChip}
                >
                  <Text style={styles.promptChipText}>/{tpl.command}</Text>
                </MotionPressable>
              ))}
            </ScrollView>
          ) : null}

          {/* K2 · 07C Phone 2: Inline In-Place 3D Spectral Voice Dictation Card (Zero Stacked Bars) */}
          {dictating || transcribingVoice ? (
            <View style={styles.voiceSheetCard}>
              <View style={styles.voiceSheetHeader}>
                <View style={styles.voiceSheetBadgeRow}>
                  <View
                    style={[styles.voiceSheetDot, { backgroundColor: dictating ? "#FF4D1A" : "#F59E0B" }]}
                  />
                  <Text style={styles.voiceSheetTitle}>
                    {dictating ? strings.chatDictatingTitle : strings.chatProcessingVoiceTitle}
                  </Text>
                </View>
                {dictating ? (
                  <Pressable onPress={() => void handleVoiceDictation()} style={styles.voiceSheetDonePill}>
                    <Text style={styles.voiceSheetDoneText}>{strings.chatUseVoiceBtn}</Text>
                  </Pressable>
                ) : (
                  <ActivityIndicator size="small" color="#00E5FF" />
                )}
              </View>
              <SpectralHorizonMobile
                state={dictating ? "listening" : "thinking"}
                level={dictating ? 0.84 : 0.48}
                height={108}
                bgColor="#030408"
              />
            </View>
          ) : (
            /* MComp Pill Composer matching K2 · 05C */
            <View style={styles.mcomp}>
              <MotionPressable
                haptic="light"
                hitSlop={8}
                onPress={() => {
                  setAttachError(null);
                  setAttachModalOpen(true);
                }}
                style={styles.compIconBtn}
                accessibilityLabel={strings.chatAttachA11y}
              >
                <MobileIcon name="plus" size={16} color={palette.textMuted} />
              </MotionPressable>
              <MotionPressable
                disabled={transcribingVoice}
                haptic="light"
                hitSlop={8}
                onPress={() => void handleVoiceDictation()}
                style={[styles.compIconBtn, transcribingVoice && styles.disabled]}
                accessibilityLabel={strings.chatDictateA11y}
              >
                <MobileIcon name="mic" size={15} color="#00E5FF" />
              </MotionPressable>
              <TextInput
                value={draft}
                onFocus={() => {
                  if (isNearBottomRef.current) {
                    setTimeout(() => scrollMessagesToEnd(true), 120);
                  }
                }}
                onChangeText={(txt) => {
                  setDraft(txt);
                  if (sendError) setSendError(null);
                }}
                multiline
                placeholder={t("chatComposerPlaceholder", {
                  name: agent?.name ?? strings.chatAgentFallback.toLowerCase(),
                })}
                placeholderTextColor={palette.textSubtle}
                style={styles.mcompInput}
              />
              {agent?.status === "running" && (
                <MotionPressable
                  haptic="warning"
                  hitSlop={6}
                  style={styles.stopBtn}
                  onPress={() =>
                    void client.abortAgent(agentId).catch((err) => {
                      setSendError(err instanceof Error ? err.message : strings.chatStopAgentFailed);
                    })
                  }
                >
                  <Text style={styles.stopBtnText}>{strings.chatStopAgentBtn}</Text>
                </MotionPressable>
              )}
              <MotionPressable
                disabled={sending || (!draft.trim() && attachments.length === 0)}
                haptic="light"
                hitSlop={8}
                style={[
                  styles.sndBtn,
                  ((!draft.trim() && attachments.length === 0) || sending) && styles.disabled,
                ]}
                onPress={() => void handleSend()}
                accessibilityLabel={strings.chatSendPromptA11y}
              >
                <MobileIcon name="arrow-up" size={15} color={palette.dockActiveFg} strokeWidth={2.2} />
              </MotionPressable>
            </View>
          )}
        </View>
      </View>

      {/* K2 · 05G Provider, Model & Aksi Utas Bottom Sheet */}
      <KeyboardSheetModal
        visible={modelPickerOpen}
        onClose={() => setModelPickerOpen(false)}
        contentContainerStyle={{ gap: 12, paddingBottom: 8 }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{strings.chatModelPickerTitle}</Text>
            <Pressable onPress={() => setModelPickerOpen(false)} style={styles.mchPill}>
              <Text style={styles.mchPillText}>{strings.done}</Text>
            </Pressable>
          </View>
        }
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={styles.sectionLabel}>{strings.chatProviderSection}</Text>
          <Pressable
            disabled={refreshingProviders}
            onPress={() => void handleRefreshProviders(false)}
            style={styles.mchPill}
          >
            <Text style={styles.mchPillText}>
              {refreshingProviders ? strings.settingsRefreshing : strings.settingsRefreshLive}
            </Text>
          </Pressable>
        </View>
        <View style={{ gap: 6 }}>
          {providers.map((p) => {
            const selected = agent?.providerId === p.id;
            const currentModelId = selected ? agent?.model || p.models[0] || "" : p.models[0] || "";
            const currentLabel = currentModelId
              ? formatModelDisplayName(p.id, currentModelId, p.models, p.modelLabels)
              : strings.chatDefaultModelMeta;
            return (
              <Pressable
                key={p.id}
                onPress={() => {
                  const nextModel = p.models[0] ?? agent?.model ?? "";
                  setModelQuery("");
                  setCustomModelDraft(nextModel);
                  void handleUpdateAgentModel({
                    providerId: p.id,
                    model: nextModel,
                    preferredAccountId: null,
                  });
                }}
                style={[styles.providerRow, selected && styles.providerRowSelected]}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
                  <MobileBotAvatar
                    shape={agent?.avatarShape ?? "bulat"}
                    color={selected ? agentColor : palette.textMuted}
                    size={26}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.providerName}>
                      {p.displayName} ({p.models.length}
                      {p.modelSource === "live" ? ` · ${strings.settingsProviderLiveTag}` : ""})
                    </Text>
                    <Text style={styles.providerMeta} numberOfLines={1}>
                      {currentLabel}
                    </Text>
                  </View>
                </View>
                {selected ? (
                  <MobileIcon name="check" size={16} color={palette.emerald} strokeWidth={2.4} />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Text style={styles.sectionLabel}>
            {t("chatActiveModelSection", {
              shown: filteredProviderModels.length,
              total: activeProvider?.models.length ?? 0,
              live: activeProvider?.modelSource === "live" ? ` · ${strings.settingsProviderLiveTag}` : "",
            })}
          </Text>
        </View>
        {activeProvider?.compatibilityNote &&
        (activeProvider.compatibilityStatus === "broken" ||
          activeProvider.compatibilityStatus === "unsupported") ? (
          <Text style={[styles.providerMeta, { color: "#F59E0B" }]}>
            ⚠ {activeProvider.compatibilityNote}
          </Text>
        ) : null}
        <TextInput
          value={modelQuery}
          onChangeText={setModelQuery}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={t("settingsSearchModelPlaceholder", {
            provider: activeProvider?.displayName ?? "",
          })}
          placeholderTextColor={palette.textSubtle}
          style={styles.modalInput}
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {filteredProviderModels.length > 0 ? (
            filteredProviderModels.map((item) => {
              const isSelected = agent?.model === item.id;
              const baseText = item.label === item.id ? item.id : `${item.label} · ${item.id}`;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    setCustomModelDraft(item.id);
                    void handleUpdateAgentModel({ model: item.id });
                  }}
                  style={[styles.threadChip, isSelected && styles.threadChipActive]}
                >
                  <Text style={[styles.threadChipText, isSelected && styles.threadChipTextActive]}>
                    {item.isNew ? `${baseText} • ${strings.chatNewBadge}` : baseText}
                  </Text>
                </Pressable>
              );
            })
          ) : (
            <Text style={styles.providerMeta}>{t("settingsNoModelMatch", { query: modelQuery.trim() })}</Text>
          )}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <TextInput
            value={customModelDraft}
            onChangeText={setCustomModelDraft}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={strings.chatCustomModelPlaceholder}
            placeholderTextColor={palette.textSubtle}
            onSubmitEditing={() => {
              const trimmed = customModelDraft.trim();
              if (trimmed) void handleUpdateAgentModel({ model: trimmed });
            }}
            style={[styles.modalInput, { flex: 1 }]}
          />
          <Pressable
            disabled={!customModelDraft.trim()}
            onPress={() => {
              const trimmed = customModelDraft.trim();
              if (trimmed) void handleUpdateAgentModel({ model: trimmed });
            }}
            style={[styles.mchPill, !customModelDraft.trim() && styles.disabled]}
          >
            <Text style={styles.mchPillText}>{strings.useAction}</Text>
          </Pressable>
        </View>

        {providerAccounts.length > 0 && (
          <>
            <Text style={styles.sectionLabel}>
              {t("chatProviderAccountsSection", { count: providerAccounts.length })}
            </Text>
            <View style={{ gap: 6 }}>
              {providerAccounts.map((acc) => (
                <Pressable
                  key={acc.id}
                  onPress={() => void handleUpdateAgentModel({ preferredAccountId: acc.id })}
                  style={[styles.threadChip, agent?.preferredAccountId === acc.id && styles.threadChipActive]}
                >
                  <Text
                    style={[
                      styles.threadChipText,
                      agent?.preferredAccountId === acc.id && styles.threadChipTextActive,
                    ]}
                  >
                    {acc.email || acc.label} {acc.plan ? `(${acc.plan})` : ""}
                  </Text>
                </Pressable>
              ))}
            </View>
          </>
        )}

        <Text style={styles.sectionLabel}>{strings.chatReasoningEffortSection}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as ReasoningEffort[]).map(
            (effort) => (
              <Pressable
                key={effort}
                onPress={() => void handleUpdateAgentModel({ reasoningEffort: effort })}
                style={[styles.threadChip, agent?.reasoningEffort === effort && styles.threadChipActive]}
              >
                <Text
                  style={[
                    styles.threadChipText,
                    agent?.reasoningEffort === effort && styles.threadChipTextActive,
                  ]}
                >
                  {effort}
                </Text>
              </Pressable>
            ),
          )}
        </View>

        <Text style={styles.sectionLabel}>{strings.chatPermissionModeSection}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {(
            [
              { id: "workspace-only", label: strings.chatPermWorkspaceOnly },
              { id: "ask", label: strings.chatPermAsk },
              { id: "full-access", label: strings.chatPermFullAccess },
            ] as const
          ).map((mode) => (
            <Pressable
              key={mode.id}
              onPress={() => void handleSelectPermissionMode(mode.id)}
              style={[styles.threadChip, agent?.permissionMode === mode.id && styles.threadChipActive]}
            >
              <Text
                style={[
                  styles.threadChipText,
                  agent?.permissionMode === mode.id && styles.threadChipTextActive,
                ]}
              >
                {mode.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.sectionLabel}>{t("chatComputerUseSection", { host: hostBadgeName })}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Pressable
            onPress={() => void handleToggleComputerUse()}
            style={[styles.threadChip, agent?.computerUse && styles.threadChipActive]}
          >
            <Text style={[styles.threadChipText, agent?.computerUse && styles.threadChipTextActive]}>
              {agent?.computerUse ? strings.chatComputerUseActive : strings.chatComputerUseInactive}
            </Text>
          </Pressable>
        </View>

        {pendingPrivilegedPatch ? (
          <View style={styles.pinGateCard}>
            <Text style={styles.pinGateTitle}>{strings.chatAdminPinRequiredTitle}</Text>
            <Text style={styles.pinGateSub}>{pendingPrivilegedPatch.label}</Text>
            {adminPinConfigured === false ? (
              <Text style={styles.pinGateWarn}>
                {isVpsHost ? strings.chatAdminPinUnsetVps : strings.chatAdminPinUnsetMac}
              </Text>
            ) : null}
            {adminPinConfigured !== false ? (
              <TextInput
                value={sessionAdminPin}
                onChangeText={setSessionAdminPin}
                secureTextEntry
                keyboardType="default"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder={t("chatAdminPinPlaceholder", { host: hostBadgeName })}
                placeholderTextColor={palette.textSubtle}
                style={styles.modalInput}
              />
            ) : null}
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable
                onPress={() => {
                  setPendingPrivilegedPatch(null);
                  setModelError(null);
                }}
                style={[styles.inlineDenyBtn, { flex: 1, alignItems: "center", paddingVertical: 10 }]}
              >
                <Text style={styles.inlineDenyText}>{strings.cancel}</Text>
              </Pressable>
              <Pressable
                disabled={savingPrivilege || adminPinConfigured === false || !sessionAdminPin.trim()}
                onPress={() => void handleConfirmPrivilegedPatch()}
                style={[
                  styles.modalPrimaryBtn,
                  { flex: 1, marginTop: 0 },
                  (savingPrivilege || adminPinConfigured === false || !sessionAdminPin.trim()) &&
                    styles.disabled,
                ]}
              >
                <Text style={styles.sendBtnText}>
                  {savingPrivilege ? strings.chatVerifying : strings.chatAuthorize}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* 05G 3-Up Quick Thread Actions */}
        <Text style={styles.sectionLabel}>{strings.chatQuickActionsSection}</Text>
        <View style={styles.quickActionGrid}>
          <Pressable
            onPress={() => {
              setModelPickerOpen(false);
              setAttachModalOpen(true);
            }}
            style={styles.quickActionTile}
          >
            <MobileIcon name="paperclip" size={16} color={palette.text} />
            <Text style={styles.quickActionLabel}>{strings.chatAttachFileTile}</Text>
          </Pressable>
          <Pressable onPress={handleQuickCopyLatest} style={styles.quickActionTile}>
            <MobileIcon name="star" size={16} color={palette.text} />
            <Text style={styles.quickActionLabel}>
              {Platform.OS === "web" ? strings.chatCopyTextTile : strings.chatShareCopyTile}
            </Text>
          </Pressable>
          <Pressable onPress={handleQuickBranchLatest} style={styles.quickActionTile}>
            <MobileIcon name="rotate-ccw" size={16} color={palette.text} />
            <Text style={styles.quickActionLabel}>{strings.chatBranchThreadTile}</Text>
          </Pressable>
        </View>

        {modelError ? <Text style={styles.errorLine}>{modelError}</Text> : null}
      </KeyboardSheetModal>

      {/* Attach Modal */}
      <KeyboardSheetModal
        visible={attachModalOpen}
        onClose={() => {
          setAttachError(null);
          setAttachModalOpen(false);
        }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{strings.chatAttachModalTitle}</Text>
            <Pressable
              onPress={() => {
                setAttachError(null);
                setAttachModalOpen(false);
              }}
              hitSlop={8}
              accessibilityLabel={strings.close}
              style={styles.mchPill}
            >
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable
            disabled={stagingAttachment}
            onPress={() => void handlePickPhoto()}
            style={[styles.modalPrimaryBtn, { flex: 1 }, stagingAttachment && styles.disabled]}
          >
            <Text style={styles.sendBtnText}>{strings.chatPickPhotoBtn}</Text>
          </Pressable>
          <Pressable
            disabled={stagingAttachment}
            onPress={() => void handlePickDocument()}
            style={[styles.modalPrimaryBtn, { flex: 1 }, stagingAttachment && styles.disabled]}
          >
            <Text style={styles.sendBtnText}>{strings.chatPickFileBtn}</Text>
          </Pressable>
        </View>
        <Text style={styles.sectionLabel}>{strings.chatOrAttachNoteSection}</Text>
        <TextInput
          value={attachFileName}
          onChangeText={setAttachFileName}
          placeholder={strings.chatNoteNamePlaceholder}
          placeholderTextColor={palette.textSubtle}
          style={styles.modalInput}
        />
        <TextInput
          value={attachTextBody}
          onChangeText={(txt) => {
            setAttachTextBody(txt);
            if (attachError) setAttachError(null);
          }}
          multiline
          placeholder={strings.chatNoteBodyPlaceholder}
          placeholderTextColor={palette.textSubtle}
          style={[styles.modalInput, { minHeight: 90 }]}
        />
        {attachError ? <Text style={styles.errorLine}>{attachError}</Text> : null}
        <Pressable
          disabled={stagingAttachment || !attachTextBody.trim()}
          onPress={() => void handleStageTextAttachment()}
          style={[styles.modalPrimaryBtn, (stagingAttachment || !attachTextBody.trim()) && styles.disabled]}
        >
          <Text style={styles.sendBtnText}>
            {stagingAttachment ? strings.chatPreparing : strings.chatStageAttachmentBtn}
          </Text>
        </Pressable>
      </KeyboardSheetModal>

      {/* Message Context Modal (05G) */}
      <KeyboardSheetModal
        visible={contextMessage !== null}
        animationType="fade"
        onClose={() => setContextMessage(null)}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{strings.chatContextModalTitle}</Text>
            <Pressable
              onPress={() => setContextMessage(null)}
              hitSlop={8}
              accessibilityLabel={strings.close}
              style={styles.mchPill}
            >
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        {contextMessage && (
          <View style={{ gap: 8 }}>
            <Pressable
              onPress={() => {
                const target = contextMessage;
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
              style={styles.actionRowBtn}
            >
              <Text style={styles.actionRowText}>
                {contextMessage.pinned ? strings.chatUnpinMsg : strings.chatPinMsg}
              </Text>
            </Pressable>
            {threadId && (
              <Pressable
                onPress={() => {
                  const target = contextMessage;
                  setContextMessage(null);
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
                style={styles.actionRowBtn}
              >
                <Text style={styles.actionRowText}>{strings.chatBranchFromHere}</Text>
              </Pressable>
            )}
            {contextMessage.content ? (
              <>
                <Pressable
                  onPress={() => {
                    const text = contextMessage.content;
                    setContextMessage(null);
                    void copyTextOut(text).catch((err) => {
                      setSendError(err instanceof Error ? err.message : strings.chatCopyFailed);
                    });
                  }}
                  style={styles.actionRowBtn}
                >
                  <Text style={styles.actionRowText}>
                    {Platform.OS === "web" ? strings.chatCopyMsgText : strings.chatShareCopyMsgText}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    const targetId = contextMessage.id;
                    const text = contextMessage.content;
                    setContextMessage(null);
                    void handleSpeakMessage(targetId, text);
                  }}
                  style={styles.actionRowBtn}
                >
                  <Text style={styles.actionRowText}>
                    {speakingMessageId === contextMessage.id
                      ? strings.chatStopReading
                      : strings.chatReadOnPhone}
                  </Text>
                </Pressable>
                {hostPlatform === "darwin" ? (
                  <Pressable
                    onPress={() => {
                      const text = contextMessage.content;
                      setContextMessage(null);
                      void client.speakText(text).catch((err) => {
                        setSendError(err instanceof Error ? err.message : strings.chatSpeakFailed);
                      });
                    }}
                    style={styles.actionRowBtn}
                  >
                    <Text style={styles.actionRowText}>{strings.chatPlayOnMacSpeaker}</Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
            <Pressable
              onPress={() => {
                const target = contextMessage;
                confirmDestructiveAction(
                  strings.chatDeleteMsgTitle,
                  strings.chatDeleteMsgConfirm,
                  strings,
                  () => {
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
                  },
                );
              }}
              style={[styles.actionRowBtn, styles.dangerActionBtn]}
            >
              <Text style={[styles.actionRowText, styles.dangerActionText]}>{strings.chatDeleteMsgBtn}</Text>
            </Pressable>
          </View>
        )}
      </KeyboardSheetModal>

      {/* Lightbox Modal */}
      <Modal
        visible={lightboxUrl !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setLightboxUrl(null)}
      >
        <Pressable
          accessibilityLabel={strings.close}
          style={styles.lightboxBackdrop}
          onPress={() => setLightboxUrl(null)}
        >
          {lightboxUrl && (
            <AuthenticatedImage
              uri={lightboxUrl}
              headers={client.getAuthHeaders()}
              style={styles.lightboxImage}
            />
          )}
        </Pressable>
      </Modal>

      {/* Tool Call Inspector Modal */}
      <KeyboardSheetModal
        visible={inspectedTool !== null}
        onClose={() => setInspectedTool(null)}
        contentContainerStyle={{ gap: 10 }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {inspectedTool?.name ?? "Tool"} ·{" "}
              {inspectedTool?.status === "error"
                ? strings.chatToolError
                : inspectedTool?.status === "completed"
                  ? strings.chatToolDone
                  : strings.chatToolRunning}
            </Text>
            <Pressable
              onPress={() => setInspectedTool(null)}
              hitSlop={8}
              accessibilityLabel={strings.close}
              style={styles.mchPill}
            >
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        {inspectedTool?.input !== undefined ? (
          <View style={{ gap: 4 }}>
            <Text style={styles.sectionLabel}>Input</Text>
            <Text style={styles.inspectorCodeBlock} selectable>
              {inspectedTool.input}
            </Text>
          </View>
        ) : null}
        {inspectedTool?.output !== undefined ? (
          <View style={{ gap: 4 }}>
            <Text style={styles.sectionLabel}>Output</Text>
            <Text style={styles.inspectorCodeBlock} selectable>
              {inspectedTool.output}
            </Text>
          </View>
        ) : (
          <Text style={styles.providerMeta}>{strings.chatToolNoOutput}</Text>
        )}
      </KeyboardSheetModal>

      {/* Message Block Detail Modal */}
      <KeyboardSheetModal
        visible={inspectedBlock !== null}
        onClose={() => setInspectedBlock(null)}
        contentContainerStyle={{ gap: 10 }}
        header={
          <>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                {inspectedBlock?.title ?? ""}
              </Text>
              <Pressable
                onPress={() => setInspectedBlock(null)}
                hitSlop={8}
                accessibilityLabel={strings.close}
                style={styles.mchPill}
              >
                <Text style={styles.mchPillText}>{strings.close}</Text>
              </Pressable>
            </View>
            {inspectedBlock?.type === "html" ? (
              <View style={{ flexDirection: "row", gap: 6, marginBottom: 6 }}>
                <Pressable
                  onPress={() => setHtmlViewMode("preview")}
                  style={[styles.threadChip, htmlViewMode === "preview" && styles.threadChipActive]}
                >
                  <Text
                    style={[styles.threadChipText, htmlViewMode === "preview" && styles.threadChipTextActive]}
                  >
                    {strings.chatBlockPreviewTab}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setHtmlViewMode("source")}
                  style={[styles.threadChip, htmlViewMode === "source" && styles.threadChipActive]}
                >
                  <Text
                    style={[styles.threadChipText, htmlViewMode === "source" && styles.threadChipTextActive]}
                  >
                    {strings.chatBlockHtmlSourceTab}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </>
        }
      >
        {inspectedBlock?.type === "html" ? (
          htmlViewMode === "preview" ? (
            (() => {
              const summary = parseHtmlSummary(inspectedBlock.html);
              return (
                <View style={styles.htmlPreviewCard}>
                  {summary.title ? <Text style={styles.htmlPreviewTitle}>{summary.title}</Text> : null}
                  {summary.headings.length > 0 ? (
                    <View style={{ gap: 4 }}>
                      {summary.headings.map((h, idx) => (
                        <Text key={`h-${idx}`} style={styles.htmlPreviewHeading}>
                          • {h}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                  <Text style={styles.bubbleText} selectable>
                    {summary.textPreview || strings.chatHtmlNoText}
                  </Text>
                </View>
              );
            })()
          ) : (
            <View style={{ gap: 4 }}>
              <Text style={styles.sectionLabel}>{strings.chatBlockHtmlSourceTab}</Text>
              <Text style={styles.inspectorCodeBlock} selectable>
                {inspectedBlock.html}
              </Text>
            </View>
          )
        ) : inspectedBlock?.type === "interaction_summary" ? (
          <View style={{ gap: 8 }}>
            <Text style={styles.providerName}>{inspectedBlock.kind}</Text>
            <Text style={styles.bubbleText}>{inspectedBlock.summary}</Text>
            <Text style={styles.inspectorCodeBlock} selectable>
              {JSON.stringify(inspectedBlock.data, null, 2)}
            </Text>
          </View>
        ) : null}
      </KeyboardSheetModal>

      {/* Search Messages Modal */}
      <KeyboardSheetModal
        visible={searchModalOpen}
        onClose={() => {
          setSearchError(null);
          setSearchModalOpen(false);
        }}
        scrollable={false}
        header={
          <>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{strings.chatSearchModalTitle}</Text>
              <Pressable
                onPress={() => {
                  setSearchError(null);
                  setSearchModalOpen(false);
                }}
                hitSlop={8}
                accessibilityLabel={strings.close}
                style={styles.mchPill}
              >
                <Text style={styles.mchPillText}>{strings.close}</Text>
              </Pressable>
            </View>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <TextInput
                value={searchQuery}
                onChangeText={(txt) => {
                  setSearchQuery(txt);
                  if (searchError) setSearchError(null);
                }}
                onSubmitEditing={() => void handleSearchMessages()}
                placeholder={strings.chatSearchPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={[styles.modalInput, { flex: 1 }]}
              />
              <Pressable
                disabled={searchingMessages}
                onPress={() => void handleSearchMessages()}
                style={[styles.mchPill, { paddingVertical: 9 }, searchingMessages && styles.disabled]}
              >
                <Text style={styles.mchPillText}>{searchingMessages ? "..." : strings.chatSearchBtn}</Text>
              </Pressable>
            </View>
          </>
        }
      >
        <ScrollView
          style={{ maxHeight: Math.min(340, Math.round(windowHeight * 0.45)), flexShrink: 1 }}
          contentContainerStyle={{ gap: 8, paddingTop: 6 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          {searchError ? (
            <Text style={styles.errorLine}>{searchError}</Text>
          ) : searchHits.length === 0 ? (
            <Text style={styles.providerMeta}>
              {searchQuery.trim() && !searchingMessages
                ? strings.chatSearchEmptyNoMatch
                : strings.chatSearchEmptyPrompt}
            </Text>
          ) : (
            searchHits.map((hit) => (
              <Pressable
                key={hit.messageId}
                onPress={() => void handleJumpToHit(hit)}
                style={styles.searchHitCard}
              >
                <Text style={styles.searchHitMeta} numberOfLines={1}>
                  {hit.threadTitle} ·{" "}
                  {hit.role === "user" ? strings.chatYouLabel : (agent?.name ?? strings.chatAgentFallback)}
                </Text>
                <Text style={styles.searchHitSnippet} numberOfLines={3}>
                  {hit.snippet.replace(/<\/?mark>/gi, "")}
                </Text>
              </Pressable>
            ))
          )}
        </ScrollView>
      </KeyboardSheetModal>

      {/* Thread Rename / Delete Modal */}
      <KeyboardSheetModal
        visible={managedThread !== null}
        animationType="fade"
        onClose={() => {
          setThreadManageError(null);
          setManagedThread(null);
        }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{strings.chatManageThreadTitle}</Text>
            <Pressable
              onPress={() => {
                setThreadManageError(null);
                setManagedThread(null);
              }}
              hitSlop={8}
              accessibilityLabel={strings.close}
              style={styles.mchPill}
            >
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        <Text style={styles.sectionLabel}>{strings.chatThreadTitleSection}</Text>
        <TextInput
          value={renameThreadDraft}
          onChangeText={(txt) => {
            setRenameThreadDraft(txt);
            if (threadManageError) setThreadManageError(null);
          }}
          placeholder={strings.chatThreadTitlePlaceholder}
          placeholderTextColor={palette.textSubtle}
          style={styles.modalInput}
        />
        {threadManageError ? <Text style={styles.errorLine}>{threadManageError}</Text> : null}
        <Pressable
          disabled={managingThreadBusy || !renameThreadDraft.trim()}
          onPress={() => void handleRenameThread()}
          style={[
            styles.modalPrimaryBtn,
            (managingThreadBusy || !renameThreadDraft.trim()) && styles.disabled,
          ]}
        >
          <Text style={styles.sendBtnText}>
            {managingThreadBusy ? strings.saving : strings.chatSaveThreadTitleBtn}
          </Text>
        </Pressable>
        <Pressable
          disabled={managingThreadBusy}
          onPress={() => {
            confirmDestructiveAction(
              strings.chatDeleteThreadTitle,
              t("chatDeleteThreadConfirm", {
                title: managedThread?.title || strings.chatMainThreadFallback,
              }),
              strings,
              () => void handleDeleteThread(),
            );
          }}
          style={[styles.actionRowBtn, styles.dangerActionBtn, managingThreadBusy && styles.disabled]}
        >
          <Text style={[styles.actionRowText, styles.dangerActionText]}>{strings.chatDeleteThreadBtn}</Text>
        </Pressable>
      </KeyboardSheetModal>

      {/* File Attachment Preview Modal */}
      <KeyboardSheetModal
        visible={previewFile !== null}
        onClose={() => setPreviewFile(null)}
        contentContainerStyle={{ gap: 10 }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {previewFile?.name ?? strings.chatFilePreviewDefaultTitle}
            </Text>
            <Pressable
              onPress={() => setPreviewFile(null)}
              hitSlop={8}
              accessibilityLabel={strings.close}
              style={styles.mchPill}
            >
              <Text style={styles.mchPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        {previewFile?.loading ? (
          <View style={{ paddingVertical: 20, alignItems: "center", gap: 8 }}>
            <ActivityIndicator color={palette.accent} />
            <Text style={styles.providerMeta}>{strings.chatLoadingFileContent}</Text>
          </View>
        ) : previewFile?.isBinary ? (
          <View style={{ gap: 10 }}>
            <View style={styles.htmlPreviewCard}>
              <Text style={styles.htmlPreviewTitle}>{strings.chatBinaryFileTitle}</Text>
              <Text style={styles.providerMeta}>
                {t("chatBinaryFileType", {
                  type: previewFile.contentType || "application/octet-stream",
                })}
              </Text>
              <Text style={styles.providerMeta}>{strings.chatBinaryFileDesc}</Text>
            </View>
            {previewFile.error ? <Text style={styles.errorLine}>{previewFile.error}</Text> : null}
            <Pressable
              disabled={previewFile.downloading}
              onPress={() => void handleDownloadOrShareFile(previewFile)}
              style={[styles.modalPrimaryBtn, previewFile.downloading && styles.disabled]}
            >
              <Text style={styles.sendBtnText}>
                {previewFile.downloading
                  ? strings.chatDownloadingBtn
                  : Platform.OS === "web"
                    ? strings.chatDownloadBtn
                    : strings.chatDownloadShareBtn}
              </Text>
            </Pressable>
          </View>
        ) : previewFile?.error ? (
          <Text style={styles.errorLine}>{previewFile.error}</Text>
        ) : (
          <View style={{ gap: 6 }}>
            {previewFile?.truncated ? (
              <Text style={styles.providerMeta}>{strings.chatTruncatedNotice}</Text>
            ) : null}
            <ScrollView
              style={{ maxHeight: Math.min(380, Math.round(windowHeight * 0.5)) }}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.inspectorCodeBlock} selectable>
                {previewFile?.content ?? ""}
              </Text>
            </ScrollView>
          </View>
        )}
      </KeyboardSheetModal>
    </HorizonShell>
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  const dangerSurface = isLight ? "#FEF2F2" : "#2C0B12";
  const dangerText = isLight ? "#991B1B" : "#FECDD3";

  return StyleSheet.create({
    flex: { flex: 1, minHeight: 0 },
    streamWrap: { flex: 1, minHeight: 0, position: "relative" },
    jumpToBottomBtn: {
      position: "absolute",
      right: 8,
      bottom: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 999,
      backgroundColor: palette.dockActiveBg,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      paddingHorizontal: 12,
      paddingVertical: 7,
      shadowColor: "#000000",
      shadowOpacity: 0.25,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 4,
    },
    jumpToBottomText: { color: palette.dockActiveFg, fontSize: 11.5, fontWeight: "700" },
    mobChatCard: {
      flex: 1,
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 18,
      padding: 10,
      gap: 8,
      overflow: "hidden",
    },
    mchHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 6,
      paddingBottom: 8,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },
    mchLeft: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minWidth: 0,
    },
    mchTitle: { color: palette.text, fontSize: 13.5, fontWeight: "700" },
    mchSub: { color: palette.textMuted, fontSize: 10.5 },
    mchActions: { flexDirection: "row", gap: 5, alignItems: "center", flexShrink: 0 },
    mchPill: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 9,
      paddingVertical: 5,
    },
    mchPillText: { color: palette.textSecondary, fontSize: 11, fontWeight: "700" },
    messagesList: { paddingVertical: 6, paddingHorizontal: 2, gap: 10, flexGrow: 1 },
    emptyChatBox: {
      flex: 1,
      minHeight: 220,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
      gap: 8,
    },
    emptyChatTitle: { color: palette.text, fontSize: 14, fontWeight: "700", textAlign: "center" },
    emptyChatSub: { color: palette.textMuted, fontSize: 12, lineHeight: 17, textAlign: "center" },
    bubbleRow: { flexDirection: "row" },
    rowEnd: { justifyContent: "flex-end" },
    rowStart: { justifyContent: "flex-start" },
    bubble: {
      maxWidth: "86%",
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
    },
    userBubble: {
      backgroundColor: isLight ? "#111216" : "#1E1F25",
      borderColor: isLight ? "#111216" : "#32343E",
      borderBottomRightRadius: 4,
    },
    assistantBubble: {
      backgroundColor: isLight ? "#F5F6F8" : "#141518",
      borderColor: isLight ? "#E2E4E9" : "#24252B",
      borderBottomLeftRadius: 4,
    },
    assistantMeta: {
      color: palette.textMuted,
      fontSize: 10,
      fontWeight: "600",
      marginBottom: 4,
    },
    toolCallsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 6 },
    toolCallPill: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 8,
      paddingVertical: 3,
      maxWidth: "100%",
    },
    toolCallRunning: { borderColor: palette.accent, backgroundColor: palette.surfaceActive },
    toolCallError: { borderColor: palette.danger, backgroundColor: dangerSurface },
    toolCallText: { color: palette.textSecondary, fontSize: 10.5, fontWeight: "600" },
    bubbleText: { color: palette.text, fontSize: 13.5, lineHeight: 20 },
    userBubbleText: { color: "#FFFFFF" },
    errorLine: { color: palette.danger, fontSize: 12, marginTop: 6 },
    msgFooter: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
    reactBtn: {
      borderRadius: 8,
      backgroundColor: isLight ? "#E8EBEF" : "#1D1F25",
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    reactText: { color: palette.textSecondary, fontSize: 10.5, fontWeight: "600" },
    queueBar: {
      backgroundColor: palette.surface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.border,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    queueLabel: { color: palette.amber, fontSize: 11, fontWeight: "700" },
    sendErrorBar: {
      backgroundColor: dangerSurface,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.danger,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    sendErrorText: { color: dangerText, fontSize: 12 },
    mcomp: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 6,
      backgroundColor: isLight ? "#F5F6F8" : "#0A0B0D",
      borderColor: isLight ? "#CBD5E1" : "#282930",
      borderWidth: 1,
      borderRadius: 22,
      paddingVertical: 6,
      paddingLeft: 8,
      paddingRight: 6,
    },
    mcompInput: {
      flex: 1,
      maxHeight: 96,
      minHeight: 30,
      color: palette.text,
      paddingHorizontal: 4,
      paddingVertical: 4,
      fontSize: 13,
    },
    compIconBtn: {
      width: 28,
      height: 28,
      borderRadius: 99,
      backgroundColor: isLight ? "#E2E8F0" : "#141518",
      alignItems: "center",
      justifyContent: "center",
    },
    compIconBtnActive: {
      backgroundColor: dangerSurface,
      borderWidth: 1,
      borderColor: palette.danger,
    },
    stopBtn: {
      borderRadius: 99,
      backgroundColor: dangerSurface,
      borderWidth: 1,
      borderColor: palette.danger,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    stopBtnText: { color: palette.danger, fontWeight: "700", fontSize: 11 },
    sndBtn: {
      width: 30,
      height: 30,
      borderRadius: 99,
      backgroundColor: palette.dockActiveBg,
      alignItems: "center",
      justifyContent: "center",
    },
    sendBtnText: { color: palette.dockActiveFg, fontWeight: "700", fontSize: 13 },
    disabled: { opacity: 0.4 },
    threadBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    threadScroll: { gap: 6, paddingRight: 4 },
    threadChip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 10,
      paddingVertical: 4,
      maxWidth: 180,
    },
    threadChipActive: { borderColor: palette.accent, backgroundColor: palette.surfaceActive },
    threadChipText: { color: palette.textMuted, fontSize: 11, fontWeight: "600", flexShrink: 1 },
    threadChipTextActive: { color: palette.text },
    newThreadBtn: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
      flexShrink: 0,
    },
    newThreadText: { color: palette.text, fontSize: 11, fontWeight: "700" },
    inlineApprovalWrap: { gap: 6 },
    inlineDenyBtn: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: 999,
    },
    inlineDenyText: { color: palette.textSecondary, fontSize: 12, fontWeight: "700" },
    promptStrip: {
      maxHeight: 34,
    },
    promptStripContent: {
      paddingHorizontal: 2,
      gap: 6,
      alignItems: "center",
    },
    promptChip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    promptChipText: { color: palette.textSecondary, fontSize: 11, fontWeight: "600", flexShrink: 1 },
    pinnedBubble: { borderColor: palette.amber },
    highlightedBubble: {
      borderColor: palette.accent,
      borderWidth: 1.5,
      backgroundColor: isLight ? "#EFF6FF" : "#172033",
    },
    blocksWrap: { marginTop: 6, gap: 6 },
    htmlCard: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      padding: 8,
    },
    htmlCardTitle: { color: palette.accentSoft, fontSize: 11.5, fontWeight: "600" },
    htmlCardSub: { color: palette.textMuted, fontSize: 11, marginTop: 2 },
    reasoningBox: {
      marginBottom: 6,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    reasoningHeader: { paddingVertical: 2 },
    reasoningLabel: { color: palette.textMuted, fontSize: 11, fontWeight: "700" },
    reasoningText: {
      marginTop: 4,
      color: palette.textSecondary,
      fontSize: 11.5,
      lineHeight: 16,
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    },
    inspectorCodeBlock: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 10,
      color: palette.textSecondary,
      fontSize: 11.5,
      lineHeight: 17,
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    },
    attachmentsWrap: { marginTop: 8, gap: 6 },
    inlineImage: { width: 220, height: 150, borderRadius: 12, backgroundColor: palette.canvas },
    fileChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 8,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      paddingHorizontal: 8,
      paddingVertical: 4,
      alignSelf: "flex-start",
      maxWidth: "100%",
    },
    fileChipText: { color: palette.textSecondary, fontSize: 11.5, flexShrink: 1 },
    attachChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.accent,
      backgroundColor: palette.surfaceActive,
      paddingHorizontal: 10,
      paddingVertical: 4,
      maxWidth: 220,
    },
    attachChipText: { color: palette.textSecondary, fontSize: 11, fontWeight: "600", flexShrink: 1 },
    queueScroll: { gap: 8, paddingTop: 4 },
    queueItemChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 8,
      paddingVertical: 4,
      maxWidth: 240,
    },
    queueItemText: { color: palette.text, fontSize: 11, flexShrink: 1 },
    queueMicroBtn: { paddingHorizontal: 4, paddingVertical: 2 },
    queueSteerText: { color: palette.amber, fontSize: 11, fontWeight: "700" },
    modalHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 4,
    },
    modalTitle: { color: palette.text, fontSize: 15, fontWeight: "700", flex: 1 },
    sectionLabel: { color: palette.textMuted, fontSize: 10.5, fontWeight: "700", textTransform: "uppercase" },
    providerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    providerRowSelected: {
      backgroundColor: isLight ? "#EEF2F6" : "#22232A",
      borderColor: isLight ? "#111216" : "#52525B",
    },
    providerName: { color: palette.text, fontSize: 13, fontWeight: "700" },
    providerMeta: { color: palette.textMuted, fontSize: 11 },
    quickActionGrid: {
      flexDirection: "row",
      gap: 8,
    },
    quickActionTile: {
      flex: 1,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 8,
      alignItems: "center",
      gap: 5,
    },
    quickActionLabel: { color: palette.textSecondary, fontSize: 11, fontWeight: "600" },
    modalInput: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      color: palette.text,
      paddingHorizontal: 12,
      paddingVertical: 8,
      fontSize: 13,
    },
    modalPrimaryBtn: {
      borderRadius: 999,
      backgroundColor: palette.dockActiveBg,
      paddingVertical: 11,
      alignItems: "center",
      marginTop: 4,
    },
    actionRowBtn: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    actionRowText: { color: palette.text, fontSize: 13.5, fontWeight: "600" },
    dangerActionBtn: {
      borderColor: palette.danger,
      backgroundColor: dangerSurface,
    },
    dangerActionText: { color: isLight ? "#DC2626" : "#F05252" },
    lightboxBackdrop: {
      flex: 1,
      backgroundColor: "rgba(5, 6, 10, 0.94)",
      justifyContent: "center",
      alignItems: "center",
      padding: 16,
    },
    lightboxImage: { width: "100%", height: "85%" },
    pinGateCard: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.amber,
      backgroundColor: palette.surface,
      padding: 12,
      gap: 8,
      marginTop: 4,
    },
    pinGateTitle: { color: palette.amber, fontSize: 12.5, fontWeight: "700" },
    pinGateSub: { color: palette.textSecondary, fontSize: 12 },
    pinGateWarn: { color: dangerText, fontSize: 11.5, lineHeight: 16 },
    loadEarlierBtn: {
      alignSelf: "center",
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 14,
      paddingVertical: 6,
      marginBottom: 8,
    },
    loadEarlierText: {
      color: palette.textSecondary,
      fontSize: 11.5,
      fontWeight: "600",
    },
    htmlPreviewCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 12,
      gap: 8,
    },
    htmlPreviewTitle: {
      color: palette.text,
      fontSize: 14.5,
      fontWeight: "700",
    },
    htmlPreviewHeading: {
      color: palette.accentSoft,
      fontSize: 12.5,
      fontWeight: "600",
    },
    searchHitCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 10,
      gap: 4,
    },
    searchHitMeta: {
      color: palette.accentSoft,
      fontSize: 11,
      fontWeight: "700",
    },
    searchHitSnippet: {
      color: palette.textSecondary,
      fontSize: 12.5,
      lineHeight: 17,
    },
    voiceSheetCard: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: "rgba(0, 229, 255, 0.28)",
      backgroundColor: "#030408",
      overflow: "hidden",
    },
    voiceSheetHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 10,
      gap: 10,
    },
    voiceSheetBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flex: 1,
      minWidth: 0,
    },
    voiceSheetDot: {
      width: 8,
      height: 8,
      borderRadius: 99,
    },
    voiceSheetTitle: {
      color: "#00E5FF",
      fontSize: 12,
      fontWeight: "600",
    },
    voiceSheetDonePill: {
      borderRadius: 99,
      backgroundColor: "#2CE58B",
      paddingHorizontal: 12,
      paddingVertical: 5,
    },
    voiceSheetDoneText: {
      color: "#05060A",
      fontSize: 11.5,
      fontWeight: "700",
    },
    actionNoticeBar: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: "rgba(44, 229, 139, 0.35)",
      backgroundColor: isLight ? "#ECFDF5" : "rgba(6, 78, 59, 0.35)",
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    actionNoticeText: {
      color: isLight ? "#065F46" : "#6EE7B7",
      fontSize: 12,
      fontWeight: "600",
      textAlign: "center",
    },
  });
}
