import type { Agent, Channel, ChannelMessage } from "@sapbot/contracts";
import { useMemo } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useI18n } from "../../i18n";
import { type HorizonPalette, MOBILE_ACCENT_HEX, useHorizonPalette } from "../../theme";
import { MobileChannelCluster } from "../MobileBotAvatar";
import { MobileIcon } from "../MobileIcons";
import { MotionEntrance, MotionPressable } from "../MobileMotion";
import { createAgentsSharedStyles } from "./shared";

interface ChannelsTabViewProps {
  channels: Channel[];
  agents: Agent[];
  expandedChannelId: string | null;
  channelMessagesById: Record<string, ChannelMessage[]>;
  expandedChannelHistoryIds: Record<string, boolean>;
  loadingChannelId: string | null;
  sendingChannelId: string | null;
  channelDrafts: Record<string, string>;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectChannel: (channelId: string | null) => void;
  onOpenCreateChannel: () => void;
  onExpandHistory: (channelId: string) => void;
  onChangeDraft: (channelId: string, text: string) => void;
  onSendPost: (channelId: string) => void;
}

export function ChannelsTabView({
  channels,
  agents,
  expandedChannelId,
  channelMessagesById,
  expandedChannelHistoryIds,
  loadingChannelId,
  sendingChannelId,
  channelDrafts,
  refreshing,
  onRefresh,
  onSelectChannel,
  onOpenCreateChannel,
  onExpandHistory,
  onChangeDraft,
  onSendPost,
}: ChannelsTabViewProps) {
  const palette = useHorizonPalette();
  const { strings, t } = useI18n();
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);

  return (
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
          <MotionPressable haptic="light" hitSlop={8} onPress={onOpenCreateChannel} style={shared.newBotPill}>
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
        const draftVal = channelDrafts[item.id] ?? "";
        const memberAgents = agents.filter((a) => item.memberAgentIds.includes(a.id));
        const memberColors = memberAgents.map((a) => a.chatColor || MOBILE_ACCENT_HEX[a.accent] || "#3B9EFF");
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
                        <Text style={styles.channelMsgText}>{msg.content}</Text>
                        {msg.attachments && msg.attachments.length > 0 ? (
                          <View style={styles.channelAttachWrap}>
                            {msg.attachments.map((att) => (
                              <View key={att.id} style={styles.channelAttachChip}>
                                <MobileIcon name="paperclip" size={10} color={palette.textSecondary} />
                                <Text style={styles.channelAttachText} numberOfLines={1}>
                                  {att.name}
                                </Text>
                              </View>
                            ))}
                          </View>
                        ) : null}
                      </View>
                    ))
                  ) : (
                    <Text style={styles.channelEmptyText}>{strings.hubNoChannelMessages}</Text>
                  )}
                </ScrollView>
                <View style={shared.inlineComposer}>
                  <TextInput
                    value={draftVal}
                    onChangeText={(txt) => onChangeDraft(item.id, txt)}
                    placeholder={strings.hubChannelInputPlaceholder}
                    placeholderTextColor={palette.textSubtle}
                    style={shared.inlineInput}
                  />
                  <MotionPressable
                    haptic="light"
                    disabled={isSendingChannel || !draftVal.trim()}
                    onPress={() => onSendPost(item.id)}
                    style={[
                      shared.inlineSendBtn,
                      (isSendingChannel || !draftVal.trim()) && { opacity: 0.45 },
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
      gap: 6,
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
    channelMsgRow: { gap: 2 },
    channelMsgSender: { color: palette.accentSoft, fontSize: 11, fontWeight: "700" },
    channelMsgText: { color: palette.textSecondary, fontSize: 12.5, lineHeight: 17 },
    channelAttachWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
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
  });
}
