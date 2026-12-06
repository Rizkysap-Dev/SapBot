import type { Agent, AttachmentRef, Channel, ChannelMessage } from "@sapbot/contracts";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useI18n } from "../../i18n";
import { type HorizonPalette, MOBILE_ACCENT_HEX, useHorizonPalette } from "../../theme";
import { AuthenticatedImage } from "../chat/AuthenticatedImage";
import { MobileChannelCluster } from "../MobileBotAvatar";
import { MobileIcon } from "../MobileIcons";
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

interface ChannelsTabViewProps {
  channels: Channel[];
  agents: Agent[];
  client?: SapBotMobileClient | null;
  expandedChannelId: string | null;
  channelMessagesById: Record<string, ChannelMessage[]>;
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
  onExpandHistory: (channelId: string) => void;
  onChangeDraft: (channelId: string, text: string) => void;
  onPickAttachment?: (channelId: string) => void;
  onRemoveAttachment?: (channelId: string, attachmentId: string) => void;
  onSendPost: (channelId: string) => void;
}

export function ChannelsTabView({
  channels,
  agents,
  client,
  expandedChannelId,
  channelMessagesById,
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
  onExpandHistory,
  onChangeDraft,
  onPickAttachment,
  onRemoveAttachment,
  onSendPost,
}: ChannelsTabViewProps) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [lightboxUri, setLightboxUri] = useState<string | null>(null);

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
                style={styles.channelHeaderRow}
                onPress={() => onSelectChannel(expanded && channels.length > 1 ? null : item.id)}
              >
                <MobileChannelCluster colors={memberColors} size={32} />
                <View style={shared.flexOne}>
                  <Text style={shared.cardTitle}>{item.name}</Text>
                  <Text style={shared.cardSub} numberOfLines={1}>
                    {t("hubActiveBotsCount", { count: item.memberAgentIds.length })}
                    {item.topic ? ` · ${item.topic}` : ""}
                  </Text>
                </View>
                <MobileIcon name="chevron-right" size={16} color={palette.textMuted} />
              </MotionPressable>

              {expanded ? (
                <>
                  <ScrollView
                    style={styles.channelFeedScroll}
                    contentContainerStyle={styles.channelFeed}
                    nestedScrollEnabled
                    keyboardShouldPersistTaps="handled"
                  >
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
                    {isLoadingMsgs ? (
                      <ActivityIndicator size="small" color={palette.accent} />
                    ) : visibleMessages.length > 0 ? (
                      visibleMessages.map((msg) => (
                        <View key={msg.id} style={styles.channelMsgRow}>
                          <Text style={styles.channelMsgSender}>{msg.senderName}</Text>
                          {msg.content.trim().length > 0 ? (
                            <MobileMarkdown content={msg.content} tone="default" />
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
                                return (
                                  <View key={att.id} style={styles.channelAttachChip}>
                                    <MobileIcon name="paperclip" size={10} color={palette.textSecondary} />
                                    <Text style={styles.channelAttachText} numberOfLines={1}>
                                      {att.name}
                                    </Text>
                                  </View>
                                );
                              })}
                            </View>
                          ) : null}
                        </View>
                      ))
                    ) : (
                      <Text style={styles.channelEmptyText}>{strings.hubNoChannelMessages}</Text>
                    )}
                  </ScrollView>

                  {pendingAttachments.length > 0 ? (
                    <View style={styles.pendingAttachRow}>
                      {pendingAttachments.map((att) => (
                        <View key={att.id} style={styles.pendingAttachChip}>
                          <MobileIcon name="paperclip" size={11} color={palette.textSecondary} />
                          <Text style={styles.pendingAttachName} numberOfLines={1}>
                            {att.name}
                          </Text>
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
                      value={draftVal}
                      onChangeText={(txt) => onChangeDraft(item.id, txt)}
                      placeholder={strings.hubChannelInputPlaceholder}
                      placeholderTextColor={palette.textSubtle}
                      style={shared.inlineInput}
                    />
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
    </>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    channelHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    channelFeedScroll: {
      maxHeight: 260,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 10,
    },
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
  });
}
