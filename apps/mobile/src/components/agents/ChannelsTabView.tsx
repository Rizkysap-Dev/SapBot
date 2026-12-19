import type {
  Agent,
  AttachmentRef,
  Channel,
  ChannelMessage,
  InteractionRequest,
  ResolveInteractionInput,
} from "@sapbot/contracts";
import * as Sharing from "expo-sharing";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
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
  onOpenCreateChannel: () => void;
  moreChannels: Record<string, boolean>;
  onLoadEarlier: (id: string) => void;
  onExpandHistory: (channelId: string) => void;
  onChangeDraft: (channelId: string, text: string) => void;
  onPickAttachment?: (channelId: string) => void;
  onRemoveAttachment?: (channelId: string, attachmentId: string) => void;
  onSendPost: (channelId: string) => void;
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
  const { setSessionAdminPin } = useHost();
  const pinLock = useOptionalAppPinLock();
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [channelAdminPinDraft, setChannelAdminPinDraft] = useState("");
  const [channelNeedsPin, setChannelNeedsPin] = useState(false);
  const [channelActionBusyId, setChannelActionBusyId] = useState<string | null>(null);
  const [channelActionNotice, setChannelActionNotice] = useState<string | null>(null);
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
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [editChannelName, setEditChannelName] = useState("");
  const [editChannelTopic, setEditChannelTopic] = useState("");
  const [editMemberIds, setEditMemberIds] = useState<string[]>([]);
  const { height: windowHeight } = useWindowDimensions();
  const [editLeadAgentId, setEditLeadAgentId] = useState<string | null>(null);
  const [editChannelInstructions, setEditChannelInstructions] = useState("");
  const [savingChannelEdit, setSavingChannelEdit] = useState(false);
  const [confirmDeleteChannel, setConfirmDeleteChannel] = useState(false);
  const [editChannelError, setEditChannelError] = useState<string | null>(null);
  const [expandedComposerChannel, setExpandedComposerChannel] = useState<Channel | null>(null);
  const [copiedPreviewText, setCopiedPreviewText] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const openChannelEditor = (ch: Channel) => {
    setEditingChannel(ch);
    setEditChannelName(ch.name);
    setEditChannelTopic(ch.topic ?? "");
    setEditChannelInstructions(ch.instructions ?? "");
    setEditMemberIds([...ch.memberAgentIds]);
    setEditLeadAgentId(ch.ownerAgentId ?? ch.memberAgentIds[0] ?? null);
    setConfirmDeleteChannel(false);
    setEditChannelError(null);
    setChannelNeedsPin(false);
  };

  const resolveChannelPin = () => channelAdminPinDraft.trim() || adminPin?.trim() || undefined;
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

  const handleCompactChannel = async (channelId: string) => {
    if (!client || channelActionBusyId) return;
    setChannelActionBusyId(`compact:${channelId}`);
    setChannelActionNotice(null);
    try {
      await client.compactChannel(channelId, resolveChannelPin());
      setChannelActionNotice(language === "id" ? "Riwayat kanal diringkas." : "Channel compacted.");
      onRefresh();
    } catch (err) {
      setChannelActionNotice(err instanceof Error ? err.message : "Failed to compact channel.");
    } finally {
      setChannelActionBusyId(null);
    }
  };

  const handleClearChannelHistory = (channelId: string) => {
    if (!client || channelActionBusyId) return;
    const runClear = async () => {
      setChannelActionBusyId(`clear:${channelId}`);
      setChannelActionNotice(null);
      try {
        await client.clearChannelHistory(channelId, resolveChannelPin());
        setChannelActionNotice(language === "id" ? "Riwayat kanal dibersihkan." : "Channel history cleared.");
        onRefresh();
      } catch (err) {
        setChannelActionNotice(err instanceof Error ? err.message : "Failed to clear history.");
      } finally {
        setChannelActionBusyId(null);
      }
    };
    if (Platform.OS === "web") {
      void runClear();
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
          onPress: () => void runClear(),
        },
      ],
    );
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

  return (
    <>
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
          const channelMsgs = channelMessagesById[item.id] ?? [];
          const showFullHistory = Boolean(expandedChannelHistoryIds[item.id]);
          const visibleMessages = showFullHistory ? channelMsgs : channelMsgs.slice(-12);
          const hasOlderChannelMsgs = channelMsgs.length > visibleMessages.length;
          const isLoadingMsgs = loadingChannelId === item.id && channelMessagesById[item.id] === undefined;
          const isSendingChannel = sendingChannelId === item.id;
          const isStagingChannel = stagingChannelId === item.id;
          const draftVal = channelDrafts[item.id] ?? "";
          const pendingAttachments = channelAttachments[item.id] ?? [];
          const canSend = Boolean(draftVal.trim() || pendingAttachments.length > 0);
          const memberAgents = agents.filter((a) => item.memberAgentIds.includes(a.id));
          const memberColors = memberAgents.map(
            (a) => a.chatColor || MOBILE_ACCENT_HEX[a.accent] || "#3B9EFF",
          );
          return (
            <View style={shared.cardColumn}>
              <MotionPressable
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={item.name}
                accessibilityState={{ expanded }}
                style={styles.channelHeaderRow}
                onPress={() => onSelectChannel(expanded && channels.length > 1 ? null : item.id)}
              >
                <MobileChannelCluster colors={memberColors} size={32} />
                <View style={shared.flexOne}>
                  <Text style={shared.cardTitle} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={shared.cardSub} numberOfLines={1}>
                    {t("hubActiveBotsCount", { count: item.memberAgentIds.length })}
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

              {expanded ? (
                <>
                  {(() => {
                    const liveStatuses = Object.values(channelAgentStatusesByChannel[item.id] ?? {});
                    const activeRunning = liveStatuses.filter(
                      (st) => st.stage === "queued" || st.stage === "thinking" || st.stage === "tool",
                    );
                    const failedStatuses = liveStatuses.filter((st) => st.stage === "failed");
                    return (
                      <View style={{ gap: 6, marginBottom: 6 }}>
                        <View
                          style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}
                        >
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
                            <Text style={styles.previewBtnText}>
                              {language === "id" ? "Ringkas" : "Compact"}
                            </Text>
                          </MotionPressable>
                          <MotionPressable
                            haptic="light"
                            disabled={channelActionBusyId !== null}
                            onPress={() => handleClearChannelHistory(item.id)}
                            style={styles.previewBtn}
                          >
                            <Text style={styles.previewBtnText}>
                              {language === "id" ? "Bersihkan" : "Clear"}
                            </Text>
                          </MotionPressable>
                        </View>
                        {channelActionNotice ? (
                          <Text style={styles.previewMeta}>{channelActionNotice}</Text>
                        ) : null}
                        {activeRunning.map((st) => (
                          <View
                            key={st.processId}
                            style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                          >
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
                    );
                  })()}
                  <View style={[styles.channelFeedScroll, styles.channelFeed]}>
                    {!hasOlderChannelMsgs && moreChannels[item.id] && (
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
                    )}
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
                      visibleMessages.map((msg) => (
                        <View key={msg.id} style={styles.channelMsgRow}>
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                            }}
                          >
                            <Text style={[styles.channelMsgSender, { flex: 1 }]} numberOfLines={1}>
                              {msg.senderName}
                            </Text>
                            {msg.content.trim().length > 0 ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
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
                                  style={styles.previewBtn}
                                >
                                  <Text style={styles.previewBtnText}>
                                    {copiedMsgId === msg.id ? strings.copiedCode : strings.copy}
                                  </Text>
                                </Pressable>
                                <Pressable
                                  hitSlop={6}
                                  onPress={() => {
                                    const snippet = msg.content.replace(/\s+/g, " ").slice(0, 140);
                                    const quoted = `> [${msg.senderName}]: ${snippet}\n\n`;
                                    onChangeDraft(item.id, `${quoted}${draftVal}`);
                                  }}
                                  style={styles.previewBtn}
                                >
                                  <Text style={styles.previewBtnText}>{strings.chatQuoteBtn}</Text>
                                </Pressable>
                              </View>
                            ) : null}
                          </View>
                          {msg.content.trim().length > 0 ? (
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
                                      onOpenVideo={() =>
                                        void handleOpenChannelFilePreview(att, { channel: item })
                                      }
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
                        </View>
                      ))
                    ) : (
                      <Text style={styles.channelEmptyText}>{strings.hubNoChannelMessages}</Text>
                    )}
                    {Object.values(channelStreamingDraftsByChannel[item.id] ?? {}).map((dr) =>
                      dr.text.trim() ? (
                        <View key={`live-${dr.processId}`} style={styles.channelMsgRow}>
                          <Text style={styles.channelMsgSender} numberOfLines={1}>
                            {dr.agentName} · {language === "id" ? "mengetik..." : "streaming..."}
                          </Text>
                          <MobileMarkdown content={dr.text} tone="default" mentionAgents={agents} />
                        </View>
                      ) : null,
                    )}
                  </View>

                  {(() => {
                    const channelPending = pendingInteractions.filter(
                      (req) => req.status === "pending" && req.channelId === item.id,
                    );
                    if (channelPending.length === 0 || !onResolveInteraction) return null;
                    return (
                      <View style={{ gap: 8, marginTop: 6, marginBottom: 6 }}>
                        {channelPending.map((req) => (
                          <MobileInteractionCard
                            key={req.id}
                            request={req}
                            onResolve={onResolveInteraction}
                          />
                        ))}
                      </View>
                    );
                  })()}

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
                              accessibilityLabel={
                                language === "id" ? `Hapus ${att.name}` : `Remove ${att.name}`
                              }
                              onPress={() => onRemoveAttachment(item.id, att.id)}
                            >
                              <MobileIcon name="x" size={12} color={palette.textSubtle} />
                            </Pressable>
                          ) : null}
                        </View>
                      ))}
                    </View>
                  ) : null}

                  {(() => {
                    const cursor = cursorByChannelId[item.id] ?? draftVal.length;
                    const activeMention = findAtMentionToken(draftVal, cursor);
                    if (!activeMention) return null;
                    const candidates = filterChannelMentionAgents(agents, item, activeMention.query);
                    if (candidates.length === 0) return null;
                    return (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={styles.mentionSuggestRow}
                      >
                        {candidates.map((cand) => {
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
                                setCursorByChannelId((prev) => ({
                                  ...prev,
                                  [item.id]: nextCursorIndex,
                                }));
                              }}
                              style={styles.mentionSuggestChip}
                            >
                              <Text style={styles.mentionSuggestHandle}>@{slug}</Text>
                              {isLead ? (
                                <Text style={styles.mentionSuggestLead}>
                                  {language === "id" ? "Ketua" : "Lead"}
                                </Text>
                              ) : null}
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    );
                  })()}

                  <View style={shared.inlineComposer}>
                    {onPickAttachment ? (
                      <MotionPressable
                        haptic="light"
                        disabled={isStagingChannel || isSendingChannel}
                        accessibilityLabel={language === "id" ? "Lampirkan berkas" : "Attach file"}
                        onPress={() => onPickAttachment(item.id)}
                        style={[
                          styles.attachBtn,
                          (isStagingChannel || isSendingChannel) && { opacity: 0.45 },
                        ]}
                      >
                        {isStagingChannel ? (
                          <ActivityIndicator size="small" color={palette.accent} />
                        ) : (
                          <MobileIcon name="paperclip" size={15} color={palette.textSecondary} />
                        )}
                      </MotionPressable>
                    ) : null}
                    <TextInput
                      multiline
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
                      placeholder={strings.hubChannelInputPlaceholder}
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
                      onPress={() => onSendPost(item.id)}
                      style={[
                        shared.inlineSendBtn,
                        (isSendingChannel || isStagingChannel || !canSend) && { opacity: 0.45 },
                      ]}
                    >
                      <Text style={shared.inlineSendText}>{isSendingChannel ? "..." : strings.send}</Text>
                    </MotionPressable>
                  </View>
                </>
              ) : null}
            </View>
          );
        }}
      />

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
                setExpandedComposerChannel(null);
                onSendPost(targetId);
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
    channelFeedScroll: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 10,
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
    channelFeed: {
      gap: 8,
      padding: 10,
    },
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
    channelMsgRow: { gap: 3 },
    channelMsgSender: { color: palette.accentSoft, fontSize: 11, fontWeight: "700" },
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
    previewOverlay: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.72)",
      justifyContent: "center",
      padding: 16,
    },
    previewSheet: {
      maxHeight: "80%",
      borderRadius: 16,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 14,
      gap: 10,
    },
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
    previewTextWrap: { gap: 6, flexShrink: 1 },
    previewScroll: {
      maxHeight: 340,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      padding: 10,
    },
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
