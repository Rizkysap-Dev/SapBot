import type {
  Agent,
  AttachmentRef,
  Channel,
  ChannelMessage,
  ChannelMessageSearchHit,
  ChannelRoutingMode,
  InteractionRequest,
  ResolveInteractionInput,
} from "@sapbot/contracts";
import { connectChannelHistory, reconcileChannelPin } from "@sapbot/contracts";
import * as Sharing from "expo-sharing";
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
import { useChatVoice } from "../../hooks/useChatVoice";
import { useI18n } from "../../i18n";
import { type HorizonPalette, MOBILE_ACCENT_HEX, useHorizonPalette } from "../../theme";
import { isMarkdownFile, isPdfAttachment, isVideoAttachment } from "../../utils/chatHelpers";
import { copyToClipboard } from "../../utils/clipboard";
import {
  filterChannelMentionAgents,
  findAtMentionToken,
  insertAtMentionText,
} from "../../utils/mentionHelpers";
import { useOptionalAppPinLock } from "../AppPinLockGate";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { AuthenticatedImage } from "../chat/AuthenticatedImage";
import { MobilePdfAttachmentCard } from "../chat/MobilePdfAttachmentCard";
import { MobileVideoAttachmentCard } from "../chat/MobileVideoAttachmentCard";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileChannelCluster } from "../MobileBotAvatar";
import { MobileIcon } from "../MobileIcons";
import { MobileInteractionCard } from "../MobileInteractionCard";
import { MobileMarkdown } from "../MobileMarkdown";
import { MotionEntrance, MotionPressable } from "../MobileMotion";
import { createAgentsSharedStyles } from "./shared";

const QUICK_REACTIONS = ["👍", "🚀", "🔥", "✅"];

function isSafeMobileInlineImage(att: AttachmentRef): boolean {
  const mime = att.mimeType.toLowerCase();
  const lower = att.name.toLowerCase();
  if (mime === "image/svg+xml" || /\.svgz?$/iu.test(lower)) {
    return false;
  }
  return mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif)$/iu.test(lower);
}

export interface ChannelAgentLiveStatus {
  processId: string;
  agentId: string;
  agentName: string;
  stage: string;
  toolName?: string;
  error?: string;
}

export interface ChannelStreamingDraft {
  processId: string;
  agentId: string;
  agentName: string;
  text: string;
}

interface ChannelReplyTarget {
  id: string;
  senderName: string;
  content: string;
}

interface ChannelsTabViewProps {
  channels: Channel[];
  agents: Agent[];
  client?: SapBotMobileClient | null;
  adminPin?: string;
  expandedChannelId: string | null;
  channelMessagesById: Record<string, ChannelMessage[]>;
  channelAgentStatusesByChannel?: Record<string, Record<string, ChannelAgentLiveStatus>>;
  channelStreamingDraftsByChannel?: Record<string, Record<string, ChannelStreamingDraft>>;
  expandedChannelHistoryIds: Record<string, boolean>;
  loadingChannelId: string | null;
  sendingChannelId: string | null;
  stagingChannelId?: string | null;
  channelDrafts: Record<string, string>;
  channelAttachments?: Record<string, AttachmentRef[]>;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectChannel: (channelId: string | null) => void;
  onMergeChannelMessages: (
    channelId: string,
    messages: ChannelMessage[],
    snapshot: ChannelMessage[],
    hasEarlier?: boolean,
  ) => void;
  onOpenCreateChannel: () => void;
  moreChannels: Record<string, boolean>;
  onLoadEarlier: (id: string) => void;
  onExpandHistory: (channelId: string) => void;
  onChangeDraft: (channelId: string, text: string) => void;
  onPickAttachment?: (channelId: string) => void;
  onRemoveAttachment?: (channelId: string, attachmentId: string) => void;
  onSendPost: (channelId: string, replyToId?: string | null) => void;
  pendingInteractions?: InteractionRequest[];
  onResolveInteraction?: (input: ResolveInteractionInput) => Promise<void>;
}

export function ChannelsTabView({
  channels,
  agents,
  client,
  adminPin,
  expandedChannelId,
  channelMessagesById,
  channelAgentStatusesByChannel = {},
  channelStreamingDraftsByChannel = {},
  expandedChannelHistoryIds,
  loadingChannelId,
  sendingChannelId,
  stagingChannelId,
  channelDrafts,
  channelAttachments = {},
  refreshing,
  onRefresh,
  onSelectChannel,
  onMergeChannelMessages,
  onOpenCreateChannel,
  moreChannels,
  onLoadEarlier,
  onExpandHistory,
  onChangeDraft,
  onPickAttachment,
  onRemoveAttachment,
  onSendPost,
  pendingInteractions = [],
  onResolveInteraction,
}: ChannelsTabViewProps) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const { setSessionAdminPin, setChatVoiceActive, subscribeEvents, wsConnectedEpoch } = useHost();
  const pinLock = useOptionalAppPinLock();
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [channelAdminPinDraft, setChannelAdminPinDraft] = useState("");
  const [channelNeedsPin, setChannelNeedsPin] = useState(false);
  const [channelActionBusyId, setChannelActionBusyId] = useState<string | null>(null);
  const [channelActionNotice, setChannelActionNotice] = useState<string | null>(null);
  const [pendingPinAction, setPendingPinAction] = useState<
    | { kind: "compact"; channelId: string }
    | { kind: "clear"; channelId: string }
    | { kind: "invite"; channelId: string; agentId: string }
    | null
  >(null);
  const [actionPinInput, setActionPinInput] = useState("");
  const [actionPinError, setActionPinError] = useState<string | null>(null);

  const [lightboxUri, setLightboxUri] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{
    name: string;
    path: string;
    content: string;
    contentType?: string;
    truncated: boolean;
    loading: boolean;
    isBinary?: boolean;
    error: string | null;
  } | null>(null);
  const [channelMdMode, setChannelMdMode] = useState<"preview" | "source">("preview");
  const [cursorByChannelId, setCursorByChannelId] = useState<Record<string, number>>({});
  const [replyTargetByChannel, setReplyTargetByChannel] = useState<Record<string, ChannelReplyTarget | null>>(
    {},
  );

  // Full-screen room drawers & inline message actions
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const feedRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const jumpVersion = useRef(0);
  const searchVersion = useRef(0);
  const [jumpTarget, setJumpTarget] = useState<string | null>(null);
  const [pinnedMsgs, setPinnedMsgs] = useState<ChannelMessage[]>([]);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<ChannelMessageSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgDraft, setEditingMsgDraft] = useState("");
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null);

  // Channel settings modal state
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [editChannelName, setEditChannelName] = useState("");
  const [editChannelTopic, setEditChannelTopic] = useState("");
  const [editMemberIds, setEditMemberIds] = useState<string[]>([]);
  const { height: windowHeight } = useWindowDimensions();
  const [editLeadAgentId, setEditLeadAgentId] = useState<string | null>(null);
  const [editChannelInstructions, setEditChannelInstructions] = useState("");
  const [editRoutingMode, setEditRoutingMode] = useState<ChannelRoutingMode>("lead");
  const [editChannelStatus, setEditChannelStatus] = useState<Channel["status"]>("active");
  const [editBrowserPolicy, setEditBrowserPolicy] = useState<"shared" | "unrestricted" | "restricted">(
    "shared",
  );
  const [editKeepMemories, setEditKeepMemories] = useState(true);
  const [editMirrorToBridge, setEditMirrorToBridge] = useState(false);
  const [savingChannelEdit, setSavingChannelEdit] = useState(false);
  const [confirmDeleteChannel, setConfirmDeleteChannel] = useState(false);
  const [editChannelError, setEditChannelError] = useState<string | null>(null);
  const [expandedComposerChannel, setExpandedComposerChannel] = useState<Channel | null>(null);
  const [copiedPreviewText, setCopiedPreviewText] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const activeChannel = useMemo(
    () => (expandedChannelId ? (channels.find((c) => c.id === expandedChannelId) ?? null) : null),
    [channels, expandedChannelId],
  );
  const activeChannelIdRef = useRef<string | null>(activeChannel?.id ?? null);
  activeChannelIdRef.current = activeChannel?.id ?? null;
  const channelDraftsRef = useRef(channelDrafts);
  channelDraftsRef.current = channelDrafts;

  const { dictating, transcribingVoice, handleVoiceDictation } = useChatVoice({
    client: client ?? null,
    scopeKey: activeChannel?.id ?? null,
    mountedRef,
    strings,
    onTranscript: useCallback(
      (spoken: string) => {
        const chId = activeChannelIdRef.current;
        if (!chId || !spoken.trim()) return;
        const current = channelDraftsRef.current[chId] ?? "";
        const next = current.trim() ? `${current.trimEnd()} ${spoken.trim()}` : spoken.trim();
        onChangeDraft(chId, next);
      },
      [onChangeDraft],
    ),
    onError: useCallback((msg: string | null) => {
      if (msg) setChannelActionNotice(msg);
    }, []),
    onVoiceActivityChange: setChatVoiceActive,
  });

  useEffect(() => {
    setPinnedOpen(false);
    setSummaryExpanded(false);
    setSearchOpen(false);
    setSearchQuery("");
    setSearchHits([]);
    setEditingMsgId(null);
    setConfirmDeleteMsgId(null);
    setChannelActionNotice(null);
    setPinnedMsgs([]);
    setJumpTarget(null);
    setSearching(false);
    return () => {
      jumpVersion.current++;
      searchVersion.current++;
    };
  }, [activeChannel?.id, client]);

  const channelId = activeChannel?.id;
  useEffect(() => {
    if (!channelId || !client) return;
    let cancelled = false;
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      void client
        .listPinnedChannelMessages(channelId)
        .then((list) => {
          if (!cancelled && request === revision) setPinnedMsgs(list);
        })
        .catch(() => {
          if (!cancelled && request === revision)
            setChannelActionNotice(language === "id" ? "Gagal memuat sematan." : "Could not load pins.");
        });
    };
    refresh();
    const unsubscribe = subscribeEvents((event) => {
      if (event.type === "channel.message" && event.message.channelId === channelId) {
        if (event.change === "updated") jumpVersion.current++;
        setPinnedMsgs((prev) => reconcileChannelPin(prev, event.message));
        if (event.change !== "created" || event.message.pinned) refresh();
      } else if (event.type === "channel.message.deleted" && event.channelId === channelId) {
        jumpVersion.current++;
        setPinnedMsgs((prev) => reconcileChannelPin(prev, { id: event.messageId, deleted: true }));
        refresh();
      } else if (
        event.type === "channel.upserted" &&
        event.historyChanged &&
        event.channel.id === channelId
      ) {
        jumpVersion.current++;
        setPinnedMsgs([]);
        refresh();
      }
    });
    return () => {
      cancelled = true;
      jumpVersion.current++;
      unsubscribe();
    };
  }, [client, channelId, subscribeEvents, wsConnectedEpoch, language]);

  const openChannelEditor = (ch: Channel) => {
    setEditingChannel(ch);
    setEditChannelName(ch.name);
    setEditChannelTopic(ch.topic ?? "");
    setEditChannelInstructions(ch.instructions ?? "");
    setEditMemberIds([...ch.memberAgentIds]);
    setEditLeadAgentId(ch.ownerAgentId ?? ch.memberAgentIds[0] ?? null);
    setEditRoutingMode(ch.routingMode ?? "lead");
    setEditChannelStatus(ch.status);
    setEditBrowserPolicy(ch.browserPolicy ?? "shared");
    setEditKeepMemories(ch.keepMemoriesInChannel !== false);
    setEditMirrorToBridge(Boolean(ch.mirrorToBridge));
    setConfirmDeleteChannel(false);
    setEditChannelError(null);
    setChannelNeedsPin(false);
  };

  const resolveChannelPin = (override?: string) =>
    override?.trim() || channelAdminPinDraft.trim() || adminPin?.trim() || undefined;
  const isPinErr = (err: unknown) =>
    /admin pin|403|pin required|wajib pin/i.test(err instanceof Error ? err.message : String(err ?? ""));

  const handleSaveChannelEdit = async () => {
    if (!client || !editingChannel || savingChannelEdit) return;
    const trimmedName = editChannelName.trim();
    if (!trimmedName || editMemberIds.length === 0) {
      setEditChannelError(
        language === "id"
          ? "Nama kanal dan minimal satu anggota wajib dipilih."
          : "Channel name and at least one member are required.",
      );
      return;
    }
    setSavingChannelEdit(true);
    setEditChannelError(null);
    try {
      await client.updateChannel(
        {
          id: editingChannel.id,
          name: trimmedName,
          topic: editChannelTopic.trim(),
          instructions: editChannelInstructions,
          memberAgentIds: editMemberIds,
          ownerAgentId:
            editLeadAgentId && editMemberIds.includes(editLeadAgentId)
              ? editLeadAgentId
              : (editMemberIds[0] ?? null),
          routingMode: editRoutingMode,
          status: editChannelStatus,
          browserPolicy: editBrowserPolicy,
          keepMemoriesInChannel: editKeepMemories,
          mirrorToBridge: editMirrorToBridge,
        },
        resolveChannelPin(),
      );
      setEditingChannel(null);
      setChannelNeedsPin(false);
      onRefresh();
    } catch (err) {
      if (isPinErr(err)) setChannelNeedsPin(true);
      setEditChannelError(
        err instanceof Error
          ? err.message
          : language === "id"
            ? "Gagal memperbarui atau menghapus kanal."
            : "Failed to update or delete channel.",
      );
    } finally {
      setSavingChannelEdit(false);
    }
  };

  const handleDeleteChannel = async () => {
    if (!client || !editingChannel || savingChannelEdit) return;
    setSavingChannelEdit(true);
    setEditChannelError(null);
    try {
      await client.deleteChannel(editingChannel.id, resolveChannelPin());
      if (expandedChannelId === editingChannel.id) {
        onSelectChannel(null);
      }
      setEditingChannel(null);
      setChannelNeedsPin(false);
      onRefresh();
    } catch (err) {
      if (isPinErr(err)) setChannelNeedsPin(true);
      setEditChannelError(
        err instanceof Error
          ? err.message
          : language === "id"
            ? "Gagal memperbarui atau menghapus kanal."
            : "Failed to update or delete channel.",
      );
    } finally {
      setSavingChannelEdit(false);
    }
  };

  const handleStopChannelDispatch = async (channelId: string) => {
    if (!client || channelActionBusyId) return;
    setChannelActionBusyId(`stop:${channelId}`);
    setChannelActionNotice(null);
    try {
      await client.stopChannelDispatch(channelId, undefined, resolveChannelPin());
      setChannelActionNotice(language === "id" ? "Eksekusi kanal dihentikan." : "Channel dispatch stopped.");
    } catch (err) {
      setChannelActionNotice(err instanceof Error ? err.message : "Failed to stop channel.");
    } finally {
      setChannelActionBusyId(null);
    }
  };

  const handleCompactChannel = async (channelId: string, pinOverride?: string) => {
    if (!client || channelActionBusyId) return;
    setChannelActionBusyId(`compact:${channelId}`);
    setChannelActionNotice(null);
    try {
      await client.compactChannel(channelId, resolveChannelPin(pinOverride));
      setPendingPinAction(null);
      setActionPinError(null);
      setChannelActionNotice(language === "id" ? "Riwayat kanal diringkas." : "Channel compacted.");
      onRefresh();
    } catch (err) {
      if (isPinErr(err)) {
        setPendingPinAction({ kind: "compact", channelId });
        setActionPinError(err instanceof Error ? err.message : "Admin PIN required.");
      } else {
        setChannelActionNotice(err instanceof Error ? err.message : "Failed to compact channel.");
      }
    } finally {
      setChannelActionBusyId(null);
    }
  };

  const runClearChannelHistory = async (channelId: string, pinOverride?: string) => {
    if (!client || channelActionBusyId) return;
    setChannelActionBusyId(`clear:${channelId}`);
    setChannelActionNotice(null);
    try {
      await client.clearChannelHistory(channelId, resolveChannelPin(pinOverride));
      setPendingPinAction(null);
      setActionPinError(null);
      setChannelActionNotice(language === "id" ? "Riwayat kanal dibersihkan." : "Channel history cleared.");
      onRefresh();
    } catch (err) {
      if (isPinErr(err)) {
        setPendingPinAction({ kind: "clear", channelId });
        setActionPinError(err instanceof Error ? err.message : "Admin PIN required.");
      } else {
        setChannelActionNotice(err instanceof Error ? err.message : "Failed to clear history.");
      }
    } finally {
      setChannelActionBusyId(null);
    }
  };

  const handleClearChannelHistory = (channelId: string) => {
    if (!client || channelActionBusyId) return;
    if (Platform.OS === "web") {
      void runClearChannelHistory(channelId);
      return;
    }
    Alert.alert(
      language === "id" ? "Bersihkan Riwayat Kanal?" : "Clear Channel History?",
      language === "id"
        ? "Semua pesan di kanal ini akan dihapus permanen."
        : "All messages in this channel will be permanently removed.",
      [
        { text: strings.cancel, style: "cancel" },
        {
          text: language === "id" ? "Bersihkan" : "Clear",
          style: "destructive",
          onPress: () => void runClearChannelHistory(channelId),
        },
      ],
    );
  };

  const handleInviteGuestMember = async (channel: Channel, agentId: string, pinOverride?: string) => {
    if (!client) return;
    if (channel.memberAgentIds.includes(agentId) || channel.ownerAgentId === agentId) return;
    try {
      await client.updateChannel(
        { id: channel.id, memberAgentIds: [...channel.memberAgentIds, agentId] },
        resolveChannelPin(pinOverride),
      );
      setPendingPinAction(null);
      setActionPinError(null);
      setChannelActionNotice(language === "id" ? "Agen ditambahkan ke kanal." : "Agent added to channel.");
      onRefresh();
    } catch (err) {
      if (isPinErr(err)) {
        setPendingPinAction({ kind: "invite", channelId: channel.id, agentId });
        setActionPinError(err instanceof Error ? err.message : "Admin PIN required.");
      } else {
        setChannelActionNotice(err instanceof Error ? err.message : "Failed to add member.");
      }
    }
  };

  const submitPendingPinAction = async (overridePin?: string) => {
    const pin = (overridePin ?? actionPinInput).trim();
    if (!pendingPinAction || !pin) return;
    setSessionAdminPin(pin);
    setChannelAdminPinDraft(pin);
    if (pendingPinAction.kind === "compact") {
      await handleCompactChannel(pendingPinAction.channelId, pin);
    } else if (pendingPinAction.kind === "clear") {
      await runClearChannelHistory(pendingPinAction.channelId, pin);
    } else if (pendingPinAction.kind === "invite") {
      const targetCh = channels.find((c) => c.id === pendingPinAction.channelId);
      if (targetCh) {
        await handleInviteGuestMember(targetCh, pendingPinAction.agentId, pin);
      }
    }
  };

  const handleExportChannelNotes = async (channel: Channel) => {
    if (!client) return;
    try {
      const exported = await client.exportChannelMarkdown(channel.id);
      const runShare = async () => {
        await Share.share({
          title: exported.fileName,
          message: exported.markdown,
        });
      };
      await (pinLock ? pinLock.runWithPickerGuard(runShare) : runShare());
    } catch (err) {
      setChannelActionNotice(err instanceof Error ? err.message : "Export failed.");
    }
  };

  const handleSearchChannel = async (channelId: string, q: string) => {
    const version = ++searchVersion.current;
    jumpVersion.current++;
    setSearchQuery(q);
    setSearchHits([]);
    setSearching(Boolean(client && q.trim()));
    if (!client || !q.trim()) return;
    try {
      const hits = await client.searchChannelMessages(channelId, q.trim(), 30);
      if (searchVersion.current === version) setSearchHits(hits);
    } catch {
      if (searchVersion.current === version) setSearchHits([]);
    } finally {
      if (searchVersion.current === version) setSearching(false);
    }
  };

  const handleJumpToSearchHit = async (channelId: string, hit: ChannelMessageSearchHit) => {
    if (!client) return;
    const jump = ++jumpVersion.current;
    const valid = () => mountedRef.current && jumpVersion.current === jump;
    const snapshot = channelMessagesById[channelId] ?? [];
    try {
      const result = await connectChannelHistory(
        hit.messageId,
        snapshot,
        (anchor, before, after) => client.readChannelMessageWindow(channelId, anchor, before, after),
        valid,
      );
      if (!result || !valid()) return;
      onMergeChannelMessages(channelId, result.rows, snapshot, result.hasEarlier);
      onExpandHistory(channelId);
      setJumpTarget(hit.messageId);
      setSearchOpen(false);
    } catch (err) {
      if (valid())
        setChannelActionNotice(err instanceof Error ? err.message : "Failed to load message context.");
    }
  };

  const downloadOrShareChannelMedia = async (file: { name: string; path: string }) => {
    if (!client) return;
    try {
      const url = client.getMediaUrl(file.path, { download: true });
      const res = await fetch(url, { headers: client.getAuthHeaders() });
      if (!res.ok) return;
      if (Platform.OS === "web") {
        const blob = await res.blob();
        const webG = globalThis as unknown as {
          URL?: {
            createObjectURL?: (b: Blob) => string;
            revokeObjectURL?: (u: string) => void;
          };
          document?: {
            createElement: (tag: string) => {
              href: string;
              download: string;
              click: () => void;
              remove?: () => void;
            };
            body?: { appendChild?: (n: unknown) => void };
          };
        };
        const objUrl = webG.URL?.createObjectURL?.(blob);
        if (!objUrl || !webG.document) return;
        const a = webG.document.createElement("a");
        a.href = objUrl;
        a.download = file.name || "attachment";
        webG.document.body?.appendChild?.(a);
        a.click();
        a.remove?.();
        setTimeout(() => webG.URL?.revokeObjectURL?.(objUrl), 2_000);
        return;
      }
      const { File: ExpoFile, Paths } = await import("expo-file-system");
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || "attachment";
      const cacheFile = new ExpoFile(Paths.cache, `${Date.now()}-${safeName}`);
      cacheFile.write(new Uint8Array(await res.arrayBuffer()));
      const contentType = res.headers.get("content-type")?.split(";")[0]?.trim() || undefined;
      const runShare = async () => {
        const canNativeShare = await Sharing.isAvailableAsync().catch(() => false);
        if (canNativeShare) {
          await Sharing.shareAsync(cacheFile.uri, {
            mimeType: contentType,
            dialogTitle: file.name,
          });
          return;
        }
        await Share.share({ url: cacheFile.uri, title: file.name });
      };
      try {
        await (pinLock ? pinLock.runWithPickerGuard(runShare) : runShare());
      } finally {
        try {
          cacheFile.delete();
        } catch {
          // Ignore temp cache cleanup error
        }
      }
    } catch {
      // Ignore user cancel or transient share failure
    }
  };

  const handleOpenChannelFilePreview = async (
    att: AttachmentRef,
    options?: { fallbackPaths?: string[]; preferredAgentId?: string; channel?: Channel },
  ) => {
    if (!client) return;
    setChannelMdMode("preview");
    setCopiedPreviewText(false);
    setPreviewFile({
      name: att.name,
      path: att.path,
      content: "",
      truncated: false,
      loading: true,
      error: null,
    });
    const candidates = [att.path, ...(options?.fallbackPaths ?? [])].filter(
      (p, idx, arr) => Boolean(p) && arr.indexOf(p) === idx,
    );
    const agentIdsToTry = [
      options?.preferredAgentId,
      options?.channel?.ownerAgentId ?? undefined,
      ...(options?.channel?.memberAgentIds ?? []),
      agents[0]?.id,
    ].filter((id, idx, arr): id is string => Boolean(id) && arr.indexOf(id) === idx);

    try {
      let lastError: unknown = null;
      for (const candidatePath of candidates) {
        try {
          const res = await client.readMediaTextPreview(candidatePath);
          if (res.content || res.contentType.startsWith("text/")) {
            setPreviewFile({
              name: att.name,
              path: candidatePath,
              content: res.content || strings.chatEmptyTextFile,
              contentType: res.contentType,
              truncated: res.truncated,
              loading: false,
              error: null,
            });
            return;
          }
          if (res.contentType) {
            setPreviewFile({
              name: att.name,
              path: candidatePath,
              content: "",
              contentType: res.contentType || att.mimeType,
              truncated: false,
              loading: false,
              isBinary: true,
              error: null,
            });
            return;
          }
        } catch (err) {
          lastError = err;
        }

        for (const targetAgentId of agentIdsToTry) {
          try {
            const preview = await client.readFilePreview(targetAgentId, candidatePath);
            setPreviewFile({
              name: att.name,
              path: candidatePath,
              content: preview.content || strings.chatEmptyTextFile,
              contentType: att.mimeType,
              truncated: preview.truncated,
              loading: false,
              error: null,
            });
            return;
          } catch (previewErr) {
            if (!candidatePath.startsWith("/")) {
              lastError = previewErr;
            }
          }
        }
      }
      throw lastError instanceof Error ? lastError : new Error(strings.chatPreviewLoadFailed);
    } catch (err) {
      setPreviewFile({
        name: att.name,
        path: att.path,
        content: "",
        truncated: false,
        loading: false,
        error: err instanceof Error ? err.message : strings.chatPreviewLoadFailed,
      });
    }
  };

  const handleCopyPreviewText = async () => {
    if (!previewFile?.content) return;
    const ok = await copyToClipboard(previewFile.content);
    if (ok) {
      setCopiedPreviewText(true);
      setTimeout(() => setCopiedPreviewText(false), 1600);
    }
  };

  const renderFullScreenChannelRoom = (item: Channel) => {
    const channelMsgs = channelMessagesById[item.id] ?? [];
    const msgsById = new Map(channelMsgs.map((m) => [m.id, m]));
    const showFullHistory = Boolean(expandedChannelHistoryIds[item.id]);
    const visibleMessages = showFullHistory ? channelMsgs : channelMsgs.slice(-30);
    const hasOlderChannelMsgs = channelMsgs.length > visibleMessages.length;
    const isLoadingMsgs = loadingChannelId === item.id && channelMessagesById[item.id] === undefined;
    const isSendingChannel = sendingChannelId === item.id;
    const isStagingChannel = stagingChannelId === item.id;
    const draftVal = channelDrafts[item.id] ?? "";
    const pendingAttachments = channelAttachments[item.id] ?? [];
    const replyTarget = replyTargetByChannel[item.id] ?? null;
    const canSend = Boolean(draftVal.trim() || pendingAttachments.length > 0) && item.status === "active";
    const memberSet = new Set([...(item.ownerAgentId ? [item.ownerAgentId] : []), ...item.memberAgentIds]);
    const memberAgents = agents.filter((a) => memberSet.has(a.id));
    const memberColors = memberAgents.map((a) => a.chatColor || MOBILE_ACCENT_HEX[a.accent] || "#3B9EFF");
    const liveStatuses = Object.values(channelAgentStatusesByChannel[item.id] ?? {});
    const activeRunning = liveStatuses.filter(
      (st) => st.stage === "queued" || st.stage === "thinking" || st.stage === "tool",
    );
    const failedStatuses = liveStatuses.filter((st) => st.stage === "failed");
    const channelPending = pendingInteractions.filter(
      (req) => req.status === "pending" && req.channelId === item.id,
    );

    const cursor = cursorByChannelId[item.id] ?? draftVal.length;
    const activeMention = findAtMentionToken(draftVal, cursor);
    const mentionCandidates = activeMention
      ? filterChannelMentionAgents(agents, item, activeMention.query)
      : [];
    const showAllChip = Boolean(
      activeMention &&
        (!activeMention.query ||
          "all".includes(activeMention.query) ||
          "everyone".includes(activeMention.query) ||
          "semua".includes(activeMention.query)),
    );

    return (
      <KeyboardAvoidingView
        style={styles.roomContainer}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}
      >
        {/* Full-Screen Room Top Header */}
        <View style={styles.roomHeader}>
          <MotionPressable
            haptic="selection"
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={language === "id" ? "Kembali ke daftar kanal" : "Back to channels"}
            onPress={() => onSelectChannel(null)}
            style={styles.roomIconBtn}
          >
            <MobileIcon name="chevron-left" size={18} color={palette.text} />
          </MotionPressable>
          <MobileChannelCluster colors={memberColors} size={28} />
          <View style={shared.flexOne}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={shared.cardTitle} numberOfLines={1}>
                #{item.name}
              </Text>
              {item.routingMode && item.routingMode !== "lead" ? (
                <View style={styles.roomTagPill}>
                  <Text style={styles.roomTagText}>
                    {item.routingMode === "round-table"
                      ? language === "id"
                        ? "Berantai"
                        : "Round-Table"
                      : language === "id"
                        ? "Siaran"
                        : "Broadcast"}
                  </Text>
                </View>
              ) : null}
              {item.status !== "active" ? (
                <View style={[styles.roomTagPill, { borderColor: palette.amber }]}>
                  <Text style={[styles.roomTagText, { color: palette.amber }]}>{item.status}</Text>
                </View>
              ) : null}
            </View>
            <Text style={shared.cardSub} numberOfLines={1}>
              {t("hubActiveBotsCount", { count: memberAgents.length })}
              {item.topic ? ` · ${item.topic}` : ""}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <MotionPressable
              haptic="light"
              hitSlop={6}
              accessibilityLabel={language === "id" ? "Pesan disematkan" : "Pinned messages"}
              onPress={() => setPinnedOpen((v) => !v)}
              style={[styles.roomIconBtn, pinnedOpen && { borderColor: palette.amber }]}
            >
              <Text
                style={{
                  color: pinnedMsgs.length > 0 ? palette.amber : palette.textSecondary,
                  fontSize: 12,
                  fontWeight: "700",
                }}
              >
                📌{pinnedMsgs.length > 0 ? pinnedMsgs.length : ""}
              </Text>
            </MotionPressable>
            <MotionPressable
              haptic="light"
              hitSlop={6}
              accessibilityLabel={language === "id" ? "Cari pesan" : "Search messages"}
              onPress={() => setSearchOpen((v) => !v)}
              style={[styles.roomIconBtn, searchOpen && { borderColor: palette.accent }]}
            >
              <Text style={{ color: palette.textSecondary, fontSize: 13 }}>⌕</Text>
            </MotionPressable>
            <MotionPressable
              haptic="light"
              hitSlop={6}
              accessibilityLabel={
                language === "id" ? `Kelola kanal ${item.name}` : `Manage channel ${item.name}`
              }
              onPress={() => openChannelEditor(item)}
              style={styles.roomIconBtn}
            >
              <MobileIcon name="settings" size={15} color={palette.textSecondary} />
            </MotionPressable>
          </View>
        </View>

        {/* Quick Actions & Live Status Strip */}
        <View style={styles.roomSubbar}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            {activeRunning.length > 0 ? (
              <MotionPressable
                haptic="warning"
                disabled={channelActionBusyId !== null}
                onPress={() => void handleStopChannelDispatch(item.id)}
                style={[styles.previewBtn, { borderColor: palette.danger }]}
              >
                <Text style={[styles.previewBtnText, { color: palette.danger }]}>
                  {language === "id" ? "Hentikan" : "Stop"}
                </Text>
              </MotionPressable>
            ) : null}
            <MotionPressable
              haptic="light"
              disabled={channelActionBusyId !== null}
              onPress={() => void handleCompactChannel(item.id)}
              style={styles.previewBtn}
            >
              <Text style={styles.previewBtnText}>{language === "id" ? "Ringkas" : "Compact"}</Text>
            </MotionPressable>
            <MotionPressable
              haptic="light"
              disabled={channelActionBusyId !== null}
              onPress={() => handleClearChannelHistory(item.id)}
              style={styles.previewBtn}
            >
              <Text style={styles.previewBtnText}>{language === "id" ? "Bersihkan" : "Clear"}</Text>
            </MotionPressable>
            <MotionPressable
              haptic="light"
              onPress={() => void handleExportChannelNotes(item)}
              style={styles.previewBtn}
            >
              <Text style={styles.previewBtnText}>{language === "id" ? "Ekspor .md" : "Export .md"}</Text>
            </MotionPressable>
          </View>
          {channelActionNotice ? <Text style={styles.previewMeta}>{channelActionNotice}</Text> : null}
          {activeRunning.map((st) => (
            <View key={st.processId} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={styles.previewMeta} numberOfLines={1}>
                {st.agentName} ·{" "}
                {st.stage === "tool" && st.toolName
                  ? st.toolName
                  : language === "id"
                    ? "Sedang berpikir..."
                    : "Thinking..."}
              </Text>
            </View>
          ))}
          {failedStatuses.map((st) => (
            <Text key={st.processId} style={styles.previewError} numberOfLines={2}>
              {st.agentName}: {st.error || (language === "id" ? "Gagal" : "Failed")}
            </Text>
          ))}
        </View>

        {/* Collapsible Pinned Decisions Drawer */}
        {pinnedOpen ? (
          <View style={styles.roomDrawer}>
            <Text style={styles.roomDrawerTitle}>
              {language === "id"
                ? `Keputusan Disematkan (${pinnedMsgs.length})`
                : `Pinned Decisions (${pinnedMsgs.length})`}
            </Text>
            {pinnedMsgs.length === 0 ? (
              <Text style={styles.previewMeta}>
                {language === "id" ? "Belum ada pesan disematkan." : "No pinned messages yet."}
              </Text>
            ) : (
              <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled>
                {pinnedMsgs.map((pm) => (
                  <View key={pm.id} style={styles.pinnedItemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.channelMsgSender} numberOfLines={1}>
                        {pm.senderName}
                      </Text>
                      <Text style={styles.previewMeta} numberOfLines={2}>
                        {pm.content}
                      </Text>
                    </View>
                    <Pressable
                      hitSlop={6}
                      onPress={() => {
                        if (!client) return;
                        void client
                          .toggleChannelMessagePin(pm.id)
                          .then(() => {
                            if (activeChannelIdRef.current !== pm.channelId) return;
                            setPinnedMsgs((prev) => prev.filter((x) => x.id !== pm.id));
                          })
                          .catch(() => {
                            if (activeChannelIdRef.current === pm.channelId)
                              setChannelActionNotice(
                                language === "id" ? "Gagal melepas sematan." : "Could not unpin the message.",
                              );
                          });
                      }}
                      style={styles.previewBtn}
                    >
                      <Text style={styles.previewBtnText}>{language === "id" ? "Lepas" : "Unpin"}</Text>
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        ) : null}

        {/* Collapsible FTS5 Full-History Search Drawer */}
        {searchOpen ? (
          <View style={styles.roomDrawer}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <TextInput
                value={searchQuery}
                onChangeText={(txt) => void handleSearchChannel(item.id, txt)}
                placeholder={
                  language === "id"
                    ? "Cari seluruh riwayat kanal (FTS5)..."
                    : "Search full channel history (FTS5)..."
                }
                placeholderTextColor={palette.textSubtle}
                style={[shared.inlineInput, { flex: 1 }]}
              />
              {searching ? <ActivityIndicator size="small" color={palette.accent} /> : null}
            </View>
            {searchHits.slice(0, 8).map((hit) => (
              <Pressable
                key={hit.messageId}
                onPress={() => void handleJumpToSearchHit(item.id, hit)}
                style={styles.pinnedItemRow}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.channelMsgSender} numberOfLines={1}>
                    {hit.senderName}
                    {hit.pinned ? " 📌" : ""}
                  </Text>
                  <Text style={styles.previewMeta} numberOfLines={2}>
                    {hit.snippet}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}

        {/* Full-Height Scrollable Message Feed */}
        <ScrollView
          ref={feedRef}
          style={{ flex: 1 }}
          contentContainerStyle={styles.roomFeedContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.accent} />
          }
        >
          {item.compactedSummary?.trim() ? (
            <Pressable onPress={() => setSummaryExpanded((v) => !v)} style={styles.compactedCard}>
              <Text style={styles.roomDrawerTitle}>
                {language === "id" ? "Ringkasan Konteks Sebelumnya" : "Compacted Earlier Context"}{" "}
                {summaryExpanded ? "▾" : "▸"}
              </Text>
              {summaryExpanded ? <Text style={styles.previewMeta}>{item.compactedSummary}</Text> : null}
            </Pressable>
          ) : null}

          {!hasOlderChannelMsgs && moreChannels[item.id] ? (
            <MotionPressable
              accessibilityRole="button"
              disabled={isLoadingMsgs}
              onPress={() => onLoadEarlier(item.id)}
              style={[styles.channelLoadMoreBtn, isLoadingMsgs && { opacity: 0.6 }]}
            >
              <Text style={styles.channelLoadMoreText}>
                {isLoadingMsgs
                  ? language === "id"
                    ? "Memuat pesan sebelumnya..."
                    : "Loading earlier messages..."
                  : language === "id"
                    ? "Muat pesan sebelumnya"
                    : "Load earlier messages"}
              </Text>
            </MotionPressable>
          ) : null}

          {hasOlderChannelMsgs ? (
            <MotionPressable
              haptic="light"
              hitSlop={6}
              onPress={() => onExpandHistory(item.id)}
              style={styles.channelLoadMoreBtn}
            >
              <Text style={styles.channelLoadMoreText}>
                {t("hubShowAllMessages", { count: channelMsgs.length })}
              </Text>
            </MotionPressable>
          ) : null}

          {isLoadingMsgs && visibleMessages.length === 0 ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : visibleMessages.length > 0 ? (
            visibleMessages.map((msg) => {
              const isUser = msg.senderType === "user";
              const isAgent = msg.senderType === "agent";
              const isLead = Boolean(isAgent && item.ownerAgentId && msg.senderId === item.ownerAgentId);
              const isGuest = Boolean(isAgent && !memberSet.has(msg.senderId));
              const quotedParent = msg.replyToId ? msgsById.get(msg.replyToId) : undefined;
              const activeReactions = Object.entries(msg.reactions ?? {}).filter(
                ([, users]) => Array.isArray(users) && users.length > 0,
              );
              const isEditingThis = editingMsgId === msg.id;

              return (
                <View
                  key={jumpTarget === msg.id ? `target-${msg.id}` : msg.id}
                  onLayout={
                    jumpTarget === msg.id
                      ? (event) => {
                          feedRef.current?.scrollTo({
                            y: Math.max(0, event.nativeEvent.layout.y - 24),
                            animated: true,
                          });
                          setJumpTarget(null);
                        }
                      : undefined
                  }
                  style={[styles.roomBubble, isUser && styles.roomBubbleUser]}
                >
                  <View style={styles.roomBubbleHead}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 5,
                        flex: 1,
                        flexWrap: "wrap",
                      }}
                    >
                      <Text style={styles.channelMsgSender} numberOfLines={1}>
                        {msg.senderName}
                      </Text>
                      {isLead ? (
                        <Text style={styles.leadBadge}>{language === "id" ? "Ketua" : "Lead"}</Text>
                      ) : null}
                      {isGuest ? (
                        <>
                          <Text style={styles.guestBadge}>{language === "id" ? "Tamu" : "Guest"}</Text>
                          <Pressable
                            hitSlop={6}
                            onPress={() => void handleInviteGuestMember(item, msg.senderId)}
                            style={styles.previewBtn}
                          >
                            <Text style={styles.previewBtnText}>
                              + {language === "id" ? "Tambah" : "Add"}
                            </Text>
                          </Pressable>
                        </>
                      ) : null}
                      {msg.pinned ? <Text style={styles.leadBadge}>📌</Text> : null}
                      {msg.editedAt ? (
                        <Text style={styles.previewMeta}>({language === "id" ? "diedit" : "edited"})</Text>
                      ) : null}
                    </View>
                  </View>

                  {quotedParent ? (
                    <View style={styles.quoteBlock}>
                      <Text style={styles.quoteSender} numberOfLines={1}>
                        {quotedParent.senderName}
                      </Text>
                      <Text style={styles.previewMeta} numberOfLines={2}>
                        {quotedParent.content}
                      </Text>
                    </View>
                  ) : null}

                  {isEditingThis ? (
                    <View style={{ gap: 6 }}>
                      <TextInput
                        multiline
                        value={editingMsgDraft}
                        onChangeText={setEditingMsgDraft}
                        style={[shared.inlineInput, { minHeight: 60 }]}
                      />
                      <View style={{ flexDirection: "row", gap: 6 }}>
                        <Pressable
                          onPress={() => {
                            if (!client) return;
                            void client
                              .editChannelMessage(msg.id, editingMsgDraft)
                              .then(() => {
                                setEditingMsgId(null);
                                setEditingMsgDraft("");
                              })
                              .catch((err) =>
                                setChannelActionNotice(err instanceof Error ? err.message : "Edit failed"),
                              );
                          }}
                          style={styles.previewBtn}
                        >
                          <Text style={styles.previewBtnText}>{strings.save}</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setEditingMsgId(null);
                            setEditingMsgDraft("");
                          }}
                          style={styles.previewBtn}
                        >
                          <Text style={styles.previewBtnText}>{strings.cancel}</Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : msg.content.trim().length > 0 ? (
                    <MobileMarkdown
                      content={msg.content}
                      tone="default"
                      mentionAgents={agents}
                      resolveMediaUrl={client ? (rel) => client.getMediaUrl(rel) : undefined}
                      authHeaders={client?.getAuthHeaders()}
                      onOpenLightbox={(uri) => setLightboxUri(uri)}
                      onOpenWorkspaceFile={(relPath, label, fallbackPaths) =>
                        void handleOpenChannelFilePreview(
                          {
                            id: relPath,
                            name: label || relPath.split("/").pop() || relPath,
                            path: relPath,
                            mimeType: "text/plain",
                            sizeBytes: 0,
                          },
                          {
                            fallbackPaths,
                            preferredAgentId: msg.senderType === "agent" ? msg.senderId : undefined,
                            channel: item,
                          },
                        )
                      }
                    />
                  ) : null}

                  {msg.attachments && msg.attachments.length > 0 ? (
                    <View style={styles.channelAttachWrap}>
                      {msg.attachments.map((att) => {
                        const isImg = Boolean(client) && isSafeMobileInlineImage(att);
                        if (isImg && client) {
                          const uri = client.getMediaUrl(att.path);
                          return (
                            <Pressable
                              key={att.id}
                              accessibilityLabel={att.name}
                              onPress={() => setLightboxUri(uri)}
                            >
                              <AuthenticatedImage
                                uri={uri}
                                headers={client.getAuthHeaders()}
                                style={styles.channelInlineImage}
                              />
                            </Pressable>
                          );
                        }
                        if (client && isVideoAttachment(att.name, att.mimeType)) {
                          return (
                            <MobileVideoAttachmentCard
                              key={att.id}
                              uri={client.getMediaUrl(att.path)}
                              name={att.name}
                              headers={client.getAuthHeaders()}
                              onOpenVideo={() => void handleOpenChannelFilePreview(att, { channel: item })}
                            />
                          );
                        }
                        return (
                          <MotionPressable
                            key={att.id}
                            haptic="light"
                            accessibilityLabel={att.name}
                            onPress={() => void handleOpenChannelFilePreview(att, { channel: item })}
                            style={styles.channelAttachChip}
                          >
                            <MobileIcon name="paperclip" size={10} color={palette.textSecondary} />
                            <Text style={styles.channelAttachText} numberOfLines={1}>
                              {att.name}
                            </Text>
                          </MotionPressable>
                        );
                      })}
                    </View>
                  ) : null}

                  {activeReactions.length > 0 ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 4 }}>
                      {activeReactions.map(([emoji, users]) => (
                        <Pressable
                          key={emoji}
                          onPress={() => {
                            if (!client) return;
                            void client.reactChannelMessage(msg.id, emoji).catch(() => {});
                          }}
                          style={[styles.previewBtn, { borderColor: palette.accent }]}
                        >
                          <Text style={styles.previewBtnText}>
                            {emoji} {users.length}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}

                  <View style={styles.msgActionBar}>
                    {QUICK_REACTIONS.map((emoji) => (
                      <Pressable
                        key={emoji}
                        hitSlop={4}
                        onPress={() => {
                          if (!client) return;
                          void client.reactChannelMessage(msg.id, emoji).catch(() => {});
                        }}
                        style={styles.microBtn}
                      >
                        <Text style={styles.microBtnText}>{emoji}</Text>
                      </Pressable>
                    ))}
                    {msg.content.trim().length > 0 ? (
                      <Pressable
                        hitSlop={6}
                        onPress={() => {
                          void copyToClipboard(msg.content).then((ok) => {
                            if (ok) {
                              setCopiedMsgId(msg.id);
                              setTimeout(
                                () => setCopiedMsgId((prev) => (prev === msg.id ? null : prev)),
                                1500,
                              );
                            }
                          });
                        }}
                        style={styles.microBtn}
                      >
                        <Text style={styles.microBtnText}>
                          {copiedMsgId === msg.id ? strings.copiedCode : strings.copy}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      hitSlop={6}
                      onPress={() => {
                        const snippet = msg.content.replace(/\s+/g, " ").trim().slice(0, 140);
                        setReplyTargetByChannel((prev) => ({
                          ...prev,
                          [item.id]: { id: msg.id, senderName: msg.senderName, content: snippet },
                        }));
                      }}
                      style={styles.microBtn}
                    >
                      <Text style={styles.microBtnText}>{strings.chatQuoteBtn}</Text>
                    </Pressable>
                    <Pressable
                      hitSlop={6}
                      onPress={() => {
                        if (!client) return;
                        void client
                          .toggleChannelMessagePin(msg.id)
                          .then((updated) => {
                            if (!updated || activeChannelIdRef.current !== updated.channelId) return;
                            setPinnedMsgs((prev) => reconcileChannelPin(prev, updated));
                          })
                          .catch(() => {});
                      }}
                      style={styles.microBtn}
                    >
                      <Text style={styles.microBtnText}>
                        {msg.pinned
                          ? language === "id"
                            ? "Lepas"
                            : "Unpin"
                          : language === "id"
                            ? "Pin"
                            : "Pin"}
                      </Text>
                    </Pressable>
                    {isUser ? (
                      <Pressable
                        hitSlop={6}
                        onPress={() => {
                          setEditingMsgId(msg.id);
                          setEditingMsgDraft(msg.content);
                        }}
                        style={styles.microBtn}
                      >
                        <Text style={styles.microBtnText}>Edit</Text>
                      </Pressable>
                    ) : null}
                    {isAgent ? (
                      <Pressable
                        hitSlop={6}
                        onPress={() => {
                          if (!client) return;
                          void client
                            .regenerateChannelMessage(msg.id)
                            .then(() =>
                              setChannelActionNotice(
                                language === "id" ? "Mengulang jawaban..." : "Regenerating reply...",
                              ),
                            )
                            .catch((err) =>
                              setChannelActionNotice(err instanceof Error ? err.message : "Failed"),
                            );
                        }}
                        style={styles.microBtn}
                      >
                        <Text style={styles.microBtnText}>{language === "id" ? "Ulangi" : "Retry"}</Text>
                      </Pressable>
                    ) : null}
                    {confirmDeleteMsgId === msg.id ? (
                      <Pressable
                        hitSlop={6}
                        onPress={() => {
                          if (!client) return;
                          void client
                            .deleteChannelMessage(msg.id)
                            .then(() => {
                              setConfirmDeleteMsgId(null);
                              setPinnedMsgs((prev) => prev.filter((p) => p.id !== msg.id));
                            })
                            .catch(() => {});
                        }}
                        style={[styles.microBtn, { borderColor: palette.danger }]}
                      >
                        <Text style={[styles.microBtnText, { color: palette.danger }]}>
                          {language === "id" ? "Hapus?" : "Delete?"}
                        </Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        hitSlop={6}
                        onPress={() => setConfirmDeleteMsgId(msg.id)}
                        style={styles.microBtn}
                      >
                        <Text style={styles.microBtnText}>×</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })
          ) : (
            <Text style={styles.channelEmptyText}>{strings.hubNoChannelMessages}</Text>
          )}

          {/* Live Streaming Drafts Rendered Directly Below Messages */}
          {Object.values(channelStreamingDraftsByChannel[item.id] ?? {}).map((dr) =>
            dr.text.trim() ? (
              <View key={`live-${dr.processId}`} style={styles.roomBubble}>
                <Text style={styles.channelMsgSender} numberOfLines={1}>
                  {dr.agentName} · {language === "id" ? "mengetik..." : "streaming..."}
                </Text>
                <MobileMarkdown content={dr.text} tone="default" mentionAgents={agents} />
              </View>
            ) : null,
          )}

          {channelPending.length > 0 && onResolveInteraction ? (
            <View style={{ gap: 8, marginTop: 6 }}>
              {channelPending.map((req) => (
                <MobileInteractionCard key={req.id} request={req} onResolve={onResolveInteraction} />
              ))}
            </View>
          ) : null}
        </ScrollView>

        {/* Sticky Bottom Composer */}
        <View style={styles.roomComposerFooter}>
          {replyTarget ? (
            <View style={styles.replyBanner}>
              <View style={{ flex: 1 }}>
                <Text style={styles.quoteSender} numberOfLines={1}>
                  {language === "id"
                    ? `Membalas ${replyTarget.senderName}`
                    : `Replying to ${replyTarget.senderName}`}
                </Text>
                <Text style={styles.previewMeta} numberOfLines={1}>
                  {replyTarget.content}
                </Text>
              </View>
              <Pressable
                hitSlop={8}
                onPress={() => setReplyTargetByChannel((prev) => ({ ...prev, [item.id]: null }))}
              >
                <MobileIcon name="x" size={14} color={palette.textSecondary} />
              </Pressable>
            </View>
          ) : null}

          {pendingAttachments.length > 0 ? (
            <View style={styles.pendingAttachRow}>
              {pendingAttachments.map((att) => (
                <View key={att.id} style={styles.pendingAttachChip}>
                  <Pressable
                    hitSlop={4}
                    accessibilityLabel={att.name}
                    onPress={() => void handleOpenChannelFilePreview(att)}
                    style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 }}
                  >
                    <MobileIcon name="paperclip" size={11} color={palette.textSecondary} />
                    <Text style={styles.pendingAttachName} numberOfLines={1}>
                      {att.name}
                    </Text>
                  </Pressable>
                  {onRemoveAttachment ? (
                    <Pressable
                      hitSlop={6}
                      accessibilityLabel={language === "id" ? `Hapus ${att.name}` : `Remove ${att.name}`}
                      onPress={() => onRemoveAttachment(item.id, att.id)}
                    >
                      <MobileIcon name="x" size={12} color={palette.textSubtle} />
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}

          {activeMention && (showAllChip || mentionCandidates.length > 0) ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.mentionSuggestRow}
            >
              {showAllChip ? (
                <Pressable
                  onPress={() => {
                    const { nextText, nextCursorIndex } = insertAtMentionText(
                      draftVal,
                      cursor,
                      "all",
                      activeMention,
                    );
                    onChangeDraft(item.id, nextText);
                    setCursorByChannelId((prev) => ({ ...prev, [item.id]: nextCursorIndex }));
                  }}
                  style={styles.mentionSuggestChip}
                >
                  <Text style={styles.mentionSuggestHandle}>@all</Text>
                  <Text style={styles.mentionSuggestLead}>{language === "id" ? "Semua" : "Everyone"}</Text>
                </Pressable>
              ) : null}
              {mentionCandidates.map((cand) => {
                const isLead = cand.id === item.ownerAgentId;
                const slug = cand.name.replace(/\s+/g, "");
                return (
                  <Pressable
                    key={cand.id}
                    onPress={() => {
                      const { nextText, nextCursorIndex } = insertAtMentionText(
                        draftVal,
                        cursor,
                        cand.name,
                        activeMention,
                      );
                      onChangeDraft(item.id, nextText);
                      setCursorByChannelId((prev) => ({ ...prev, [item.id]: nextCursorIndex }));
                    }}
                    style={styles.mentionSuggestChip}
                  >
                    <Text style={styles.mentionSuggestHandle}>@{slug}</Text>
                    {isLead ? (
                      <Text style={styles.mentionSuggestLead}>{language === "id" ? "Ketua" : "Lead"}</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          <View style={shared.inlineComposer}>
            {onPickAttachment ? (
              <MotionPressable
                haptic="light"
                disabled={isStagingChannel || isSendingChannel || item.status !== "active"}
                accessibilityLabel={language === "id" ? "Lampirkan berkas" : "Attach file"}
                onPress={() => onPickAttachment(item.id)}
                style={[styles.attachBtn, (isStagingChannel || isSendingChannel) && { opacity: 0.45 }]}
              >
                {isStagingChannel ? (
                  <ActivityIndicator size="small" color={palette.accent} />
                ) : (
                  <MobileIcon name="paperclip" size={15} color={palette.textSecondary} />
                )}
              </MotionPressable>
            ) : null}

            <MotionPressable
              haptic="light"
              disabled={transcribingVoice || item.status !== "active"}
              accessibilityLabel={language === "id" ? "Dikte suara" : "Voice dictation"}
              onPress={() => void handleVoiceDictation()}
              style={[
                styles.attachBtn,
                dictating && { borderColor: palette.danger, backgroundColor: "rgba(239,68,68,0.16)" },
              ]}
            >
              {transcribingVoice ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <MobileIcon name="mic" size={15} color={dictating ? palette.danger : palette.textSecondary} />
              )}
            </MotionPressable>

            <TextInput
              multiline
              editable={item.status === "active"}
              value={draftVal}
              onChangeText={(txt) => {
                onChangeDraft(item.id, txt);
                const prevCursor = cursorByChannelId[item.id] ?? draftVal.length;
                const nextCursor =
                  prevCursor === draftVal.length
                    ? txt.length
                    : Math.max(0, Math.min(txt.length, prevCursor + (txt.length - draftVal.length)));
                setCursorByChannelId((prev) => ({ ...prev, [item.id]: nextCursor }));
              }}
              onSelectionChange={(e) => {
                const end = e.nativeEvent.selection.end;
                setCursorByChannelId((prev) => ({ ...prev, [item.id]: end }));
              }}
              placeholder={
                item.status === "active"
                  ? strings.hubChannelInputPlaceholder
                  : language === "id"
                    ? `Kanal sedang ${item.status}`
                    : `Channel is ${item.status}`
              }
              placeholderTextColor={palette.textSubtle}
              style={[shared.inlineInput, { maxHeight: 110, textAlignVertical: "top" }]}
            />
            {draftVal.length > 60 || draftVal.includes("\n") ? (
              <MotionPressable
                haptic="selection"
                hitSlop={6}
                accessibilityLabel={language === "id" ? "Perbesar kotak pesan" : "Expand composer"}
                onPress={() => setExpandedComposerChannel(item)}
                style={styles.attachBtn}
              >
                <Text style={{ color: palette.sky, fontSize: 13, fontWeight: "700" }}>⤢</Text>
              </MotionPressable>
            ) : null}
            <MotionPressable
              haptic="light"
              disabled={isSendingChannel || isStagingChannel || !canSend}
              onPress={() => {
                const rId = replyTarget?.id ?? null;
                setReplyTargetByChannel((prev) => ({ ...prev, [item.id]: null }));
                onSendPost(item.id, rId);
              }}
              style={[
                shared.inlineSendBtn,
                (isSendingChannel || isStagingChannel || !canSend) && { opacity: 0.45 },
              ]}
            >
              <Text style={shared.inlineSendText}>{isSendingChannel ? "..." : strings.send}</Text>
            </MotionPressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    );
  };

  return (
    <>
      {activeChannel ? (
        renderFullScreenChannelRoom(activeChannel)
      ) : (
        <FlatList
          data={channels}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={shared.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.accent} />
          }
          ListHeaderComponent={
            <View style={shared.sectionRow}>
              <Text style={shared.sectionHeader}>{strings.hubChannelsSection}</Text>
              <MotionPressable
                haptic="light"
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={strings.hubCreateChannelBtn}
                onPress={onOpenCreateChannel}
                style={shared.newBotPill}
              >
                <MobileIcon name="plus" size={12} color={palette.text} />
                <Text style={shared.newBotPillText}>{strings.hubCreateChannelBtn}</Text>
              </MotionPressable>
            </View>
          }
          ListEmptyComponent={
            <MotionEntrance offsetY={8}>
              <View style={shared.emptyBox}>
                <Text style={shared.emptyTitle}>{strings.hubNoChannelsTitle}</Text>
                <Text style={shared.emptySub}>{strings.hubNoChannelsSub}</Text>
              </View>
            </MotionEntrance>
          }
          renderItem={({ item }) => {
            const expanded = expandedChannelId === item.id;
            const memberAgents = agents.filter(
              (a) => a.id === item.ownerAgentId || item.memberAgentIds.includes(a.id),
            );
            const memberColors = memberAgents.map(
              (a) => a.chatColor || MOBILE_ACCENT_HEX[a.accent] || "#3B9EFF",
            );
            const unread = item.unreadCount ?? 0;
            return (
              <View style={shared.cardColumn}>
                <MotionPressable
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityLabel={item.name}
                  accessibilityState={{ expanded }}
                  style={styles.channelHeaderRow}
                  onPress={() => onSelectChannel(item.id)}
                >
                  <MobileChannelCluster colors={memberColors} size={32} />
                  <View style={shared.flexOne}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Text style={shared.cardTitle} numberOfLines={1}>
                        #{item.name}
                      </Text>
                      {unread > 0 ? (
                        <View style={styles.unreadPill}>
                          <Text style={styles.unreadPillText}>{unread}</Text>
                        </View>
                      ) : null}
                      {item.routingMode && item.routingMode !== "lead" ? (
                        <View style={styles.roomTagPill}>
                          <Text style={styles.roomTagText}>
                            {item.routingMode === "round-table"
                              ? language === "id"
                                ? "Berantai"
                                : "Round-Table"
                              : language === "id"
                                ? "Siaran"
                                : "Broadcast"}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={shared.cardSub} numberOfLines={1}>
                      {t("hubActiveBotsCount", { count: memberAgents.length })}
                      {item.status !== "active" ? ` · ${item.status}` : ""}
                      {item.topic ? ` · ${item.topic}` : ""}
                    </Text>
                  </View>
                  <MotionPressable
                    haptic="light"
                    hitSlop={10}
                    accessibilityLabel={
                      language === "id" ? `Kelola kanal ${item.name}` : `Manage channel ${item.name}`
                    }
                    onPress={() => openChannelEditor(item)}
                    style={styles.channelEditBtn}
                  >
                    <MobileIcon name="settings" size={14} color={palette.textSecondary} />
                  </MotionPressable>
                  <MobileIcon name="chevron-right" size={16} color={palette.textMuted} />
                </MotionPressable>
              </View>
            );
          }}
        />
      )}

      {/* Admin PIN / Biometric Modal for Compact, Clear, Invite */}
      <KeyboardSheetModal
        visible={Boolean(pendingPinAction)}
        onClose={() => {
          setPendingPinAction(null);
          setActionPinError(null);
        }}
        contentContainerStyle={{ gap: 10, paddingBottom: 16 }}
        header={
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle}>
              {language === "id" ? "Admin PIN Diperlukan" : "Admin PIN Required"}
            </Text>
            <Pressable
              hitSlop={8}
              onPress={() => {
                setPendingPinAction(null);
                setActionPinError(null);
              }}
              style={styles.previewBtn}
            >
              <Text style={styles.previewBtnText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        {actionPinError ? <Text style={styles.previewError}>{actionPinError}</Text> : null}
        <BiometricRemotePinButton
          disabled={channelActionBusyId !== null}
          onUnlocked={(unlockedPin) => {
            setActionPinInput(unlockedPin);
            void submitPendingPinAction(unlockedPin);
          }}
        />
        <TextInput
          value={actionPinInput}
          onChangeText={setActionPinInput}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Admin PIN"
          placeholderTextColor={palette.textSubtle}
          style={shared.inlineInput}
        />
        <MotionPressable
          haptic="light"
          disabled={!actionPinInput.trim() || channelActionBusyId !== null}
          onPress={() => void submitPendingPinAction()}
          style={[styles.primaryActionBtn, !actionPinInput.trim() && { opacity: 0.45 }]}
        >
          <Text style={styles.primaryActionText}>{language === "id" ? "Lanjutkan" : "Continue"}</Text>
        </MotionPressable>
      </KeyboardSheetModal>

      <Modal
        visible={Boolean(lightboxUri)}
        transparent
        animationType="fade"
        onRequestClose={() => setLightboxUri(null)}
      >
        <View style={styles.lightboxOverlay}>
          <Pressable
            accessibilityLabel={strings.close}
            onPress={() => setLightboxUri(null)}
            style={styles.lightboxCloseBtn}
          >
            <Text style={styles.lightboxCloseText}>{strings.close}</Text>
          </Pressable>
          {lightboxUri && client ? (
            <AuthenticatedImage
              uri={lightboxUri}
              headers={client.getAuthHeaders()}
              style={styles.lightboxImage}
            />
          ) : null}
        </View>
      </Modal>

      <KeyboardSheetModal
        visible={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        scrollable={false}
        sheetStyle={{ height: Math.max(320, Math.round(windowHeight * 0.86)) }}
        contentContainerStyle={{ flex: 1, gap: 10 }}
        header={
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle} numberOfLines={1}>
              {previewFile?.name ?? strings.chatFilePreviewDefaultTitle}
            </Text>
            <View style={styles.previewActions}>
              {previewFile &&
              isMarkdownFile(previewFile.name, previewFile.contentType, previewFile.path) &&
              !previewFile.loading &&
              !previewFile.error &&
              !previewFile.isBinary ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    channelMdMode === "preview"
                      ? strings.chatMarkdownViewRaw
                      : strings.chatMarkdownViewRendered
                  }
                  onPress={() => setChannelMdMode((m) => (m === "preview" ? "source" : "preview"))}
                  style={styles.previewBtn}
                >
                  <Text style={styles.previewBtnText}>
                    {channelMdMode === "preview"
                      ? strings.chatMarkdownViewRaw
                      : strings.chatMarkdownViewRendered}
                  </Text>
                </Pressable>
              ) : null}
              {previewFile && !previewFile.loading && !previewFile.error && !previewFile.isBinary ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={strings.copy}
                  onPress={() => void handleCopyPreviewText()}
                  style={styles.previewBtn}
                >
                  <Text style={styles.previewBtnText}>
                    {copiedPreviewText ? strings.copiedCode : strings.copy}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={strings.close}
                onPress={() => setPreviewFile(null)}
                hitSlop={8}
                style={styles.previewBtn}
              >
                <Text style={styles.previewBtnText}>{strings.close}</Text>
              </Pressable>
            </View>
          </View>
        }
      >
        {previewFile?.loading ? (
          <View style={styles.previewLoadingBox}>
            <ActivityIndicator color={palette.accent} />
            <Text style={styles.previewMeta}>{strings.chatLoadingFileContent}</Text>
          </View>
        ) : previewFile?.error ? (
          <Text style={styles.previewError}>{previewFile.error}</Text>
        ) : previewFile?.isBinary ? (
          client && isVideoAttachment(previewFile.name, previewFile.contentType) ? (
            <MobileVideoAttachmentCard
              uri={client.getMediaUrl(previewFile.path)}
              name={previewFile.name}
              headers={client.getAuthHeaders()}
              onOpenVideo={() => void downloadOrShareChannelMedia(previewFile)}
            />
          ) : client && isPdfAttachment(previewFile.name, previewFile.contentType, previewFile.path) ? (
            <MobilePdfAttachmentCard
              uri={client.getMediaUrl(previewFile.path)}
              name={previewFile.name}
              headers={client.getAuthHeaders()}
              onDownloadOrShare={() => void downloadOrShareChannelMedia(previewFile)}
            />
          ) : (
            <View style={styles.previewBinaryBox}>
              <Text style={styles.previewBinaryTitle}>{strings.chatBinaryFileTitle}</Text>
              <Text style={styles.previewMeta}>
                {t("chatBinaryFileType", { type: previewFile.contentType || "application/octet-stream" })}
              </Text>
              <Text style={styles.previewMeta}>{strings.chatBinaryFileDesc}</Text>
            </View>
          )
        ) : (
          <View style={{ flex: 1, gap: 8 }}>
            {previewFile?.truncated ? (
              <Text style={styles.previewMeta}>{strings.chatTruncatedNotice}</Text>
            ) : null}
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }}>
              {isMarkdownFile(previewFile?.name, previewFile?.contentType, previewFile?.path) &&
              channelMdMode === "preview" ? (
                <MobileMarkdown
                  content={previewFile?.content ?? ""}
                  tone="default"
                  resolveMediaUrl={client ? (rel) => client.getMediaUrl(rel) : undefined}
                  authHeaders={client?.getAuthHeaders()}
                  onOpenLightbox={(uri) => setLightboxUri(uri)}
                  onOpenWorkspaceFile={(relPath, label, fallbackPaths) =>
                    void handleOpenChannelFilePreview(
                      {
                        id: relPath,
                        name: label || relPath.split("/").pop() || relPath,
                        path: relPath,
                        mimeType: "text/plain",
                        sizeBytes: 0,
                      },
                      { fallbackPaths },
                    )
                  }
                />
              ) : (
                <Text style={styles.previewCodeText} selectable>
                  {previewFile?.content ?? ""}
                </Text>
              )}
            </ScrollView>
          </View>
        )}
      </KeyboardSheetModal>

      <KeyboardSheetModal
        visible={Boolean(expandedComposerChannel)}
        onClose={() => setExpandedComposerChannel(null)}
        scrollable={false}
        sheetStyle={{ height: Math.max(320, Math.round(windowHeight * 0.8)) }}
        contentContainerStyle={{ flex: 1, gap: 10 }}
        header={
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle} numberOfLines={1}>
              #{expandedComposerChannel?.name ?? ""}
            </Text>
            <Pressable hitSlop={8} onPress={() => setExpandedComposerChannel(null)} style={styles.previewBtn}>
              <Text style={styles.previewBtnText}>{strings.done}</Text>
            </Pressable>
          </View>
        }
      >
        {expandedComposerChannel ? (
          <>
            <TextInput
              multiline
              autoFocus
              textAlignVertical="top"
              value={channelDrafts[expandedComposerChannel.id] ?? ""}
              onChangeText={(txt) => onChangeDraft(expandedComposerChannel.id, txt)}
              placeholder={strings.hubChannelInputPlaceholder}
              placeholderTextColor={palette.textSubtle}
              style={[shared.inlineInput, { flex: 1, minHeight: 160 }]}
            />
            <MotionPressable
              haptic="light"
              disabled={!(channelDrafts[expandedComposerChannel.id] ?? "").trim()}
              onPress={() => {
                const targetId = expandedComposerChannel.id;
                const rId = replyTargetByChannel[targetId]?.id ?? null;
                setReplyTargetByChannel((prev) => ({ ...prev, [targetId]: null }));
                setExpandedComposerChannel(null);
                onSendPost(targetId, rId);
              }}
              style={[
                styles.primaryActionBtn,
                !(channelDrafts[expandedComposerChannel.id] ?? "").trim() && { opacity: 0.45 },
              ]}
            >
              <Text style={styles.primaryActionText}>{strings.send}</Text>
            </MotionPressable>
          </>
        ) : null}
      </KeyboardSheetModal>

      <KeyboardSheetModal
        visible={Boolean(editingChannel)}
        onClose={() => {
          if (!savingChannelEdit) setEditingChannel(null);
        }}
        contentContainerStyle={{ gap: 12, paddingBottom: 16 }}
        header={
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle} numberOfLines={1}>
              {language === "id" ? "Pengaturan Kanal" : "Channel Settings"}
            </Text>
            <Pressable
              hitSlop={10}
              onPress={() => {
                if (!savingChannelEdit) setEditingChannel(null);
              }}
              style={styles.previewBtn}
            >
              <Text style={styles.previewBtnText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        {editChannelError ? (
          <Text style={{ color: palette.danger, fontSize: 12 }}>{editChannelError}</Text>
        ) : null}
        <View style={{ gap: 6 }}>
          <Text style={shared.sectionHeader}>{strings.hubChannelNameLabel}</Text>
          <TextInput
            value={editChannelName}
            onChangeText={setEditChannelName}
            placeholder={strings.hubChannelNameLabel}
            placeholderTextColor={palette.textSubtle}
            style={shared.inlineInput}
          />
        </View>
        <ExpandableTextArea
          label={strings.hubChannelTopicLabel}
          modalTitle={strings.hubChannelTopicLabel}
          minHeight={68}
          value={editChannelTopic}
          onChangeText={setEditChannelTopic}
          placeholder={strings.hubChannelTopicLabel}
        />
        <ExpandableTextArea
          label={language === "id" ? "Instruksi Kanal" : "Channel Instructions"}
          modalTitle={language === "id" ? "Instruksi Kanal" : "Channel Instructions"}
          minHeight={96}
          value={editChannelInstructions}
          onChangeText={setEditChannelInstructions}
          placeholder={
            language === "id"
              ? "Aturan bersama yang diikuti semua agen di kanal ini..."
              : "Shared rules every agent follows in this channel..."
          }
        />

        <View style={{ gap: 6 }}>
          <Text style={shared.sectionHeader}>
            {language === "id" ? "Mode Routing Kolaborasi" : "Collaboration Routing Mode"}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(
              [
                { id: "lead" as const, label: language === "id" ? "Ketua (Default)" : "Lead-First" },
                { id: "broadcast" as const, label: language === "id" ? "Siaran (@all)" : "Broadcast" },
                { id: "round-table" as const, label: language === "id" ? "Diskusi Berantai" : "Round-Table" },
              ] as const
            ).map((opt) => (
              <MotionPressable
                key={opt.id}
                haptic="selection"
                onPress={() => setEditRoutingMode(opt.id)}
                style={[
                  styles.memberChip,
                  editRoutingMode === opt.id && {
                    borderColor: palette.accent,
                    backgroundColor: palette.surfaceActive,
                  },
                ]}
              >
                <Text
                  style={{
                    color: palette.text,
                    fontSize: 12,
                    fontWeight: editRoutingMode === opt.id ? "700" : "500",
                  }}
                >
                  {opt.label}
                </Text>
              </MotionPressable>
            ))}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={shared.sectionHeader}>{language === "id" ? "Status Kanal" : "Channel Status"}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(["active", "paused", "archived"] as const).map((st) => (
              <MotionPressable
                key={st}
                haptic="selection"
                onPress={() => setEditChannelStatus(st)}
                style={[
                  styles.memberChip,
                  editChannelStatus === st && {
                    borderColor: palette.accent,
                    backgroundColor: palette.surfaceActive,
                  },
                ]}
              >
                <Text
                  style={{
                    color: palette.text,
                    fontSize: 12,
                    fontWeight: editChannelStatus === st ? "700" : "500",
                  }}
                >
                  {st === "active"
                    ? language === "id"
                      ? "Aktif"
                      : "Active"
                    : st === "paused"
                      ? language === "id"
                        ? "Dijeda"
                        : "Paused"
                      : language === "id"
                        ? "Diarsipkan"
                        : "Archived"}
                </Text>
              </MotionPressable>
            ))}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={shared.sectionHeader}>
            {language === "id" ? "Kebijakan Peramban" : "Browser Policy"}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(["shared", "unrestricted", "restricted"] as const).map((pol) => (
              <MotionPressable
                key={pol}
                haptic="selection"
                onPress={() => setEditBrowserPolicy(pol)}
                style={[
                  styles.memberChip,
                  editBrowserPolicy === pol && {
                    borderColor: palette.accent,
                    backgroundColor: palette.surfaceActive,
                  },
                ]}
              >
                <Text
                  style={{
                    color: palette.text,
                    fontSize: 12,
                    fontWeight: editBrowserPolicy === pol ? "700" : "500",
                  }}
                >
                  {pol === "shared"
                    ? language === "id"
                      ? "Bersama"
                      : "Shared"
                    : pol === "unrestricted"
                      ? language === "id"
                        ? "Tanpa batas"
                        : "Unrestricted"
                      : language === "id"
                        ? "Terbatas"
                        : "Restricted"}
                </Text>
              </MotionPressable>
            ))}
          </View>
        </View>

        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}
        >
          <Text style={[shared.cardSub, { flex: 1, color: palette.text }]}>
            {language === "id" ? "Simpan memori khusus di kanal ini" : "Keep memories isolated in channel"}
          </Text>
          <Switch value={editKeepMemories} onValueChange={setEditKeepMemories} />
        </View>

        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}
        >
          <Text style={[shared.cardSub, { flex: 1, color: palette.text }]}>
            {language === "id" ? "Mirror pesan ke Bridge eksternal" : "Mirror messages to external bridges"}
          </Text>
          <Switch value={editMirrorToBridge} onValueChange={setEditMirrorToBridge} />
        </View>

        <View style={{ gap: 6 }}>
          <Text style={shared.sectionHeader}>
            {language === "id"
              ? "Anggota & Ketua (Tekan lama untuk Ketua)"
              : "Members & Lead (Long-press for Lead)"}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {agents.map((ag) => {
              const selected = editMemberIds.includes(ag.id);
              const isLead = editLeadAgentId === ag.id;
              return (
                <MotionPressable
                  key={ag.id}
                  haptic="selection"
                  hitSlop={4}
                  onPress={() => {
                    setEditMemberIds((prev) =>
                      prev.includes(ag.id) ? prev.filter((id) => id !== ag.id) : [...prev, ag.id],
                    );
                  }}
                  onLongPress={() => {
                    if (!editMemberIds.includes(ag.id)) {
                      setEditMemberIds((prev) => [...prev, ag.id]);
                    }
                    setEditLeadAgentId(ag.id);
                  }}
                  style={[
                    styles.memberChip,
                    selected && { borderColor: palette.accent, backgroundColor: palette.surfaceActive },
                  ]}
                >
                  <Text style={{ color: palette.text, fontSize: 12, fontWeight: selected ? "700" : "500" }}>
                    {ag.name}
                    {isLead ? ` · ${language === "id" ? "Ketua" : "Lead"}` : ""}
                  </Text>
                </MotionPressable>
              );
            })}
          </View>
        </View>

        {channelNeedsPin ? (
          <View style={{ gap: 8 }}>
            <Text style={shared.sectionHeader}>
              {language === "id" ? "Admin PIN diperlukan" : "Admin PIN required"}
            </Text>
            <TextInput
              value={channelAdminPinDraft}
              onChangeText={(val) => {
                setChannelAdminPinDraft(val);
                if (val.trim()) setSessionAdminPin(val.trim());
              }}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Admin PIN"
              placeholderTextColor={palette.textSubtle}
              style={shared.inlineInput}
            />
            <BiometricRemotePinButton
              disabled={savingChannelEdit}
              onUnlocked={(unlockedPin) => {
                setSessionAdminPin(unlockedPin);
                setChannelAdminPinDraft(unlockedPin);
                setChannelNeedsPin(false);
                setEditChannelError(null);
              }}
            />
          </View>
        ) : null}

        <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
          <MotionPressable
            disabled={savingChannelEdit}
            haptic="light"
            onPress={() => void handleSaveChannelEdit()}
            style={[styles.primaryActionBtn, savingChannelEdit && { opacity: 0.5 }]}
          >
            <Text style={styles.primaryActionText}>{strings.save}</Text>
          </MotionPressable>
          {confirmDeleteChannel ? (
            <MotionPressable
              disabled={savingChannelEdit}
              haptic="warning"
              onPress={() => void handleDeleteChannel()}
              style={[styles.dangerActionBtn, savingChannelEdit && { opacity: 0.5 }]}
            >
              <Text style={styles.dangerActionText}>
                {language === "id" ? "Konfirmasi Hapus" : "Confirm Delete"}
              </Text>
            </MotionPressable>
          ) : (
            <MotionPressable
              disabled={savingChannelEdit}
              haptic="warning"
              onPress={() => setConfirmDeleteChannel(true)}
              style={styles.secondaryActionBtn}
            >
              <Text style={styles.secondaryActionText}>
                {language === "id" ? "Hapus Kanal" : "Delete Channel"}
              </Text>
            </MotionPressable>
          )}
        </View>
      </KeyboardSheetModal>
    </>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    roomContainer: {
      flex: 1,
      backgroundColor: palette.canvas,
    },
    roomHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: palette.borderStrong,
      backgroundColor: palette.surface,
    },
    roomIconBtn: {
      minWidth: 34,
      minHeight: 34,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 6,
    },
    roomSubbar: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 6,
      borderBottomWidth: 1,
      borderBottomColor: palette.borderStrong,
      backgroundColor: palette.card,
    },
    roomDrawer: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 6,
      borderBottomWidth: 1,
      borderBottomColor: palette.borderStrong,
      backgroundColor: palette.surface,
    },
    roomDrawerTitle: {
      color: palette.text,
      fontSize: 12,
      fontWeight: "700",
    },
    pinnedItemRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
    },
    compactedCard: {
      padding: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      gap: 4,
    },
    roomFeedContent: {
      padding: 12,
      gap: 10,
      paddingBottom: 24,
    },
    roomBubble: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 10,
      gap: 5,
    },
    roomBubbleUser: {
      borderColor: palette.accent,
      backgroundColor: palette.surfaceActive,
    },
    roomBubbleHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 6,
    },
    roomComposerFooter: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 6,
      borderTopWidth: 1,
      borderTopColor: palette.borderStrong,
      backgroundColor: palette.surface,
    },
    replyBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
    },
    quoteBlock: {
      paddingLeft: 8,
      paddingVertical: 4,
      borderLeftWidth: 2,
      borderLeftColor: palette.sky,
      backgroundColor: palette.card,
      borderRadius: 6,
      gap: 2,
    },
    quoteSender: {
      color: palette.sky,
      fontSize: 10.5,
      fontWeight: "700",
    },
    leadBadge: {
      color: palette.amber,
      fontSize: 10,
      fontWeight: "700",
    },
    guestBadge: {
      color: palette.sky,
      fontSize: 10,
      fontWeight: "700",
    },
    roomTagPill: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.sky,
      paddingHorizontal: 6,
      paddingVertical: 1,
    },
    roomTagText: {
      color: palette.sky,
      fontSize: 9.5,
      fontWeight: "700",
    },
    unreadPill: {
      minWidth: 18,
      height: 18,
      borderRadius: 99,
      paddingHorizontal: 5,
      backgroundColor: palette.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    unreadPillText: {
      color: "#FFFFFF",
      fontSize: 10,
      fontWeight: "700",
    },
    msgActionBar: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 5,
      marginTop: 4,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: palette.borderStrong,
    },
    microBtn: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 7,
      paddingVertical: 3,
    },
    microBtnText: {
      color: palette.textSecondary,
      fontSize: 10.5,
      fontWeight: "600",
    },
    channelHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 44,
    },
    channelEditBtn: {
      minWidth: 36,
      minHeight: 36,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    memberChip: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 10,
      paddingVertical: 6,
      minHeight: 34,
      justifyContent: "center",
    },
    primaryActionBtn: {
      flex: 1,
      minHeight: 42,
      borderRadius: 12,
      backgroundColor: palette.dockActiveBg,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryActionText: { color: palette.dockActiveFg, fontSize: 13, fontWeight: "700" },
    secondaryActionBtn: {
      minHeight: 42,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      alignItems: "center",
      justifyContent: "center",
    },
    secondaryActionText: { color: palette.danger, fontSize: 13, fontWeight: "700" },
    dangerActionBtn: {
      minHeight: 42,
      paddingHorizontal: 14,
      borderRadius: 12,
      backgroundColor: palette.danger,
      alignItems: "center",
      justifyContent: "center",
    },
    dangerActionText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
    channelLoadMoreBtn: {
      alignSelf: "center",
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 10,
      paddingVertical: 4,
      marginBottom: 4,
    },
    channelLoadMoreText: { color: palette.accentSoft, fontSize: 11, fontWeight: "600" },
    channelMsgSender: { color: palette.accentSoft, fontSize: 11.5, fontWeight: "700" },
    channelAttachWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
    channelInlineImage: {
      width: 180,
      height: 130,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
    },
    channelAttachChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 7,
      paddingVertical: 3,
      maxWidth: "100%",
    },
    channelAttachText: { color: palette.textSecondary, fontSize: 10.5, flexShrink: 1 },
    channelEmptyText: { color: palette.textSubtle, fontSize: 12, fontStyle: "italic" },
    pendingAttachRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    pendingAttachChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 9,
      paddingVertical: 4,
      maxWidth: "100%",
    },
    pendingAttachName: { color: palette.text, fontSize: 11, maxWidth: 150 },
    attachBtn: {
      width: 34,
      height: 34,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      alignItems: "center",
      justifyContent: "center",
    },
    lightboxOverlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.92)",
      justifyContent: "center",
      alignItems: "center",
      padding: 16,
    },
    lightboxCloseBtn: {
      position: "absolute",
      top: 48,
      right: 20,
      zIndex: 10,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.25)",
      backgroundColor: "rgba(20,22,28,0.85)",
      paddingHorizontal: 14,
      paddingVertical: 7,
    },
    lightboxCloseText: { color: "#FFFFFF", fontSize: 12, fontWeight: "600" },
    lightboxImage: { width: "100%", height: "75%" },
    previewHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    previewTitle: { color: palette.text, fontSize: 13, fontWeight: "700", flex: 1 },
    previewActions: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 },
    previewBtn: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    previewBtnText: { color: palette.text, fontSize: 11, fontWeight: "600" },
    previewLoadingBox: { paddingVertical: 24, alignItems: "center", gap: 8 },
    previewMeta: { color: palette.textMuted, fontSize: 11.5 },
    previewError: { color: palette.danger, fontSize: 12 },
    previewBinaryBox: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      padding: 12,
      gap: 4,
    },
    previewBinaryTitle: { color: palette.text, fontSize: 12.5, fontWeight: "700" },
    previewCodeText: {
      color: palette.text,
      fontSize: 11.5,
      lineHeight: 17,
    },
    mentionSuggestRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 4,
    },
    mentionSuggestChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.sky,
      backgroundColor: "rgba(56, 189, 248, 0.14)",
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    mentionSuggestHandle: {
      color: palette.sky,
      fontSize: 11.5,
      fontWeight: "700",
    },
    mentionSuggestLead: {
      color: palette.amber,
      fontSize: 9.5,
      fontWeight: "700",
    },
  });
}
