import type {
  Agent,
  AttachmentRef,
  Message,
  MessageBlock,
  ProviderAvailability,
  ToolCallRecord,
  TurnCheckpoint,
} from "@sapbot/contracts";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import type { MobileTranslator, SapBotMobileStrings } from "../../i18n";
import type { ChatStyles } from "../../styles/chatStyles";
import type { HorizonPalette } from "../../theme";
import { isVideoAttachment } from "../../utils/chatHelpers";
import { MobileIcon } from "../MobileIcons";
import { MobileMarkdown } from "../MobileMarkdown";
import { MotionPressable, MotionPulseDot } from "../MobileMotion";
import { AuthenticatedImage } from "./AuthenticatedImage";
import { CheckpointDiffCard } from "./ChatModals";
import { MobileVideoAttachmentCard } from "./MobileVideoAttachmentCard";

export interface ChatMessageBubbleProps {
  item: Message;
  agent: Agent | null;
  activeProvider: ProviderAvailability | undefined;
  isHighlighted: boolean;
  isReasoningExpanded: boolean;
  speakingMessageId: string | null;
  client: SapBotMobileClient;
  palette: HorizonPalette;
  styles: ChatStyles;
  strings: SapBotMobileStrings;
  t: MobileTranslator;
  checkpoint?: TurnCheckpoint;
  isRestoringCheckpoint?: boolean;
  onRestoreCheckpoint?: (checkpoint: TurnCheckpoint) => void;
  onQuoteReply?: (msg: Message) => void;
  onLongPress: (msg: Message) => void;
  onToggleReasoning: (messageId: string) => void;
  onInspectTool: (tool: ToolCallRecord) => void;
  onInspectBlock: (block: MessageBlock) => void;
  onOpenFilePreview: (name: string, path: string, fallbackPaths?: string[]) => void;
  onDownloadVideo?: (att: AttachmentRef) => void;
  onCopyCode: (text: string) => void;
  onOpenLightbox: (uri: string) => void;
  onReactMessage: (messageId: string, emoji: string) => void;
  onTogglePinMessage: (messageId: string) => void;
  onSpeakMessage: (messageId: string, content: string) => void;
}

export function ChatMessageBubble({
  item,
  agent,
  activeProvider,
  isHighlighted,
  isReasoningExpanded,
  speakingMessageId,
  client,
  palette,
  styles,
  strings,
  t,
  checkpoint,
  isRestoringCheckpoint = false,
  onRestoreCheckpoint,
  onQuoteReply,
  onLongPress,
  onToggleReasoning,
  onInspectTool,
  onInspectBlock,
  onOpenFilePreview,
  onDownloadVideo,
  onCopyCode,
  onOpenLightbox,
  onReactMessage,
  onTogglePinMessage,
  onSpeakMessage,
}: ChatMessageBubbleProps) {
  const isUser = item.role === "user";
  const [checkpointExpanded, setCheckpointExpanded] = useState(false);

  return (
    <View style={[styles.bubbleRow, isUser ? styles.rowEnd : styles.rowStart]}>
      <View
        style={[
          styles.bubble,
          isUser ? styles.userBubble : styles.assistantBubble,
          item.pinned && styles.pinnedBubble,
          isHighlighted && styles.highlightedBubble,
        ]}
      >
        {!isUser ? (
          <Text style={styles.assistantMeta}>
            {agent?.name ?? "SapBot"} · {activeProvider?.displayName ?? agent?.providerId ?? "AI"}
          </Text>
        ) : null}

        {!isUser && item.reasoning ? (
          <View style={styles.reasoningBox}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isReasoningExpanded ? strings.chatHideReasoning : strings.chatShowReasoning}
              onPress={() => onToggleReasoning(item.id)}
              style={styles.reasoningHeader}
            >
              <Text style={styles.reasoningLabel}>
                {isReasoningExpanded ? strings.chatHideReasoning : strings.chatShowReasoning}
              </Text>
            </Pressable>
            {isReasoningExpanded ? <Text style={styles.reasoningText}>{item.reasoning}</Text> : null}
          </View>
        ) : null}

        {!isUser && item.toolCalls.length > 0 ? (
          <View style={styles.toolCallsWrap}>
            {item.toolCalls.map((tc) => (
              <MotionPressable
                key={tc.id}
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={tc.name}
                onPress={() => onInspectTool(tc)}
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
            resolveMediaUrl={(rel) => client.getMediaUrl(rel)}
            authHeaders={client.getAuthHeaders()}
            onOpenLightbox={onOpenLightbox}
            onOpenWorkspaceFile={(relativePath, label, fallbackPaths) => {
              onOpenFilePreview(label, relativePath, fallbackPaths);
            }}
            onCopyCode={onCopyCode}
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
                accessibilityRole="button"
                accessibilityLabel={blk.title}
                onPress={() => onInspectBlock(blk)}
                style={styles.htmlCard}
              >
                <Text style={styles.htmlCardTitle}>{t("chatBlockTitlePrefix", { title: blk.title })}</Text>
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
              const lowerMime = att.mimeType.toLowerCase();
              const isSvg = lowerMime === "image/svg+xml" || /\.(?:svg|svgz)$/iu.test(att.name);
              const isImg =
                !isSvg &&
                (lowerMime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif)$/iu.test(att.name));
              const isVideo = isVideoAttachment(att.name, att.mimeType);
              const uri = client.getMediaUrl(att.path);
              return isImg ? (
                <Pressable key={att.id} accessibilityLabel={att.name} onPress={() => onOpenLightbox(uri)}>
                  <AuthenticatedImage
                    uri={uri}
                    headers={client.getAuthHeaders()}
                    style={styles.inlineImage}
                  />
                </Pressable>
              ) : isVideo ? (
                <MobileVideoAttachmentCard
                  key={att.id}
                  uri={uri}
                  name={att.name}
                  headers={client.getAuthHeaders()}
                  onOpenVideo={() =>
                    onDownloadVideo ? onDownloadVideo(att) : onOpenFilePreview(att.name, att.path)
                  }
                />
              ) : (
                <Pressable
                  key={att.id}
                  accessibilityLabel={att.name}
                  onPress={() => onOpenFilePreview(att.name, att.path)}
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

        {checkpoint && checkpoint.filesChanged.length > 0 ? (
          <CheckpointDiffCard
            checkpoint={checkpoint}
            expanded={checkpointExpanded}
            restoring={isRestoringCheckpoint}
            palette={palette}
            strings={strings}
            styles={styles}
            t={t}
            onToggleExpand={() => setCheckpointExpanded((prev) => !prev)}
            onRestoreCheckpoint={onRestoreCheckpoint}
          />
        ) : null}

        <View style={styles.msgFooter}>
          {["👍", "🚀"].map((emoji) => (
            <MotionPressable
              key={emoji}
              haptic="selection"
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={emoji}
              style={styles.reactBtn}
              onPress={() => onReactMessage(item.id, emoji)}
            >
              <Text style={styles.reactText}>
                {emoji} {item.reactions?.[emoji]?.length ?? ""}
              </Text>
            </MotionPressable>
          ))}
          {onQuoteReply && item.content ? (
            <MotionPressable
              haptic="selection"
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={strings.chatQuoteBtn}
              style={styles.reactBtn}
              onPress={() => onQuoteReply(item)}
            >
              <Text style={styles.reactText}>{strings.chatQuoteBtn}</Text>
            </MotionPressable>
          ) : null}
          <MotionPressable
            haptic="selection"
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={item.pinned ? strings.chatPinned : strings.chatPin}
            style={styles.reactBtn}
            onPress={() => onTogglePinMessage(item.id)}
          >
            <Text style={styles.reactText}>{item.pinned ? strings.chatPinned : strings.chatPin}</Text>
          </MotionPressable>
          {item.content ? (
            <MotionPressable
              haptic="selection"
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={strings.copyCode}
              style={styles.reactBtn}
              onPress={() => onCopyCode(item.content)}
            >
              <Text style={styles.reactText}>{strings.copyCode}</Text>
            </MotionPressable>
          ) : null}
          {item.content ? (
            <MotionPressable
              haptic="light"
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={speakingMessageId === item.id ? strings.chatStopSpeak : strings.chatSpeak}
              style={styles.reactBtn}
              onPress={() => onSpeakMessage(item.id, item.content)}
            >
              <Text style={styles.reactText}>
                {speakingMessageId === item.id ? strings.chatStopSpeak : strings.chatSpeak}
              </Text>
            </MotionPressable>
          ) : null}
          <MotionPressable
            haptic="light"
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Message actions"
            style={styles.reactBtn}
            onPress={() => onLongPress(item)}
          >
            <Text style={styles.reactText}>⋯</Text>
          </MotionPressable>
        </View>
      </View>
    </View>
  );
}
