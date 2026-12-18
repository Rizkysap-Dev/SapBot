import type { Agent, AttachmentRef, PromptTemplate, QueueItem } from "@sapbot/contracts";
import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from "react-native";
import type { MobileTranslator, SapBotMobileStrings } from "../../i18n";
import type { ChatStyles } from "../../styles/chatStyles";
import type { HorizonPalette } from "../../theme";
import type { ReplyQuoteTarget } from "../../utils/chatHelpers";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileIcon } from "../MobileIcons";
import { MotionPressable } from "../MobileMotion";
import { VoiceRecorderBar } from "./VoiceRecorderBar";

export interface MentionCandidate {
  key: string;
  label: string;
  insert: string;
}

export function ChatComposer({
  agent,
  draft,
  replyTo,
  attachments,
  queueItems,
  prompts,
  mentionCandidates,
  mentionRawLength,
  actionNotice,
  sendError,
  sending,
  dictating,
  transcribingVoice,
  palette,
  strings,
  styles,
  t,
  onChangeDraft,
  onClearReplyTo,
  onFocusComposer,
  onClearSendError,
  onPreviewAttachment,
  onRemoveAttachment,
  onOpenAttachModal,
  onToggleVoiceDictation,
  onAbortAgent,
  onSend,
  onSteerQueueItem,
  onCancelQueueItem,
}: {
  agent: Agent | null;
  draft: string;
  replyTo?: ReplyQuoteTarget | null;
  attachments: AttachmentRef[];
  queueItems: QueueItem[];
  prompts: PromptTemplate[];
  mentionCandidates: MentionCandidate[];
  mentionRawLength: number;
  actionNotice: string | null;
  sendError: string | null;
  sending: boolean;
  dictating: boolean;
  transcribingVoice: boolean;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  t: MobileTranslator;
  onChangeDraft: (next: string) => void;
  onClearReplyTo?: () => void;
  onFocusComposer: () => void;
  onClearSendError: () => void;
  onPreviewAttachment?: (att: AttachmentRef) => void;
  onRemoveAttachment: (id: string) => void;
  onOpenAttachModal: () => void;
  onToggleVoiceDictation: () => void;
  onAbortAgent: () => void;
  onSend: () => void;
  onSteerQueueItem: (id: string) => void;
  onCancelQueueItem: (id: string) => void;
}) {
  const [composerExpanded, setComposerExpanded] = useState(false);
  const { height: windowHeight } = useWindowDimensions();
  return (
    <>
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
                      onPress={() => onSteerQueueItem(q.id)}
                      style={styles.queueMicroBtn}
                    >
                      <Text style={styles.queueSteerText}>{strings.chatSteerBtn}</Text>
                    </MotionPressable>
                    <MotionPressable
                      haptic="light"
                      hitSlop={8}
                      accessibilityLabel={strings.cancel}
                      onPress={() => onCancelQueueItem(q.id)}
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

      {replyTo ? (
        <View style={styles.quoteReplyBar}>
          <View style={styles.quoteReplyLeft}>
            <Text style={styles.quoteReplyLabel}>
              {t("chatReplyingToLabel", {
                role:
                  replyTo.role === "user" ? strings.chatYouLabel : (agent?.name ?? strings.chatAgentFallback),
              })}
            </Text>
            <Text style={styles.quoteReplyPreview} numberOfLines={1}>
              {replyTo.content}
            </Text>
          </View>
          <Pressable
            hitSlop={8}
            accessibilityLabel={strings.chatClearReplyA11y}
            onPress={() => onClearReplyTo?.()}
          >
            <MobileIcon name="x" size={14} color={palette.textMuted} />
          </Pressable>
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
            <View key={att.id} style={styles.attachChip}>
              <MotionPressable
                haptic="light"
                accessibilityLabel={att.name}
                onPress={() => (onPreviewAttachment ? onPreviewAttachment(att) : onRemoveAttachment(att.id))}
                style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 }}
              >
                <MobileIcon name="paperclip" size={11} color={palette.text} />
                <Text style={styles.attachChipText} numberOfLines={1}>
                  {att.name}
                </Text>
              </MotionPressable>
              <Pressable
                hitSlop={8}
                accessibilityLabel={strings.close}
                onPress={() => onRemoveAttachment(att.id)}
              >
                <MobileIcon name="x" size={11} color={palette.textMuted} />
              </Pressable>
            </View>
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
                const base = draft.slice(0, draft.length - mentionRawLength);
                onChangeDraft(`${base}${cand.insert}`);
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
              onPress={() => onChangeDraft(tpl.content)}
              style={styles.promptChip}
            >
              <Text style={styles.promptChipText}>/{tpl.command}</Text>
            </MotionPressable>
          ))}
        </ScrollView>
      ) : null}

      {dictating || transcribingVoice ? (
        <VoiceRecorderBar
          dictating={dictating}
          strings={strings}
          styles={styles}
          onStopDictation={onToggleVoiceDictation}
        />
      ) : (
        <View style={styles.mcomp}>
          <MotionPressable
            haptic="light"
            hitSlop={8}
            onPress={onOpenAttachModal}
            style={styles.compIconBtn}
            accessibilityLabel={strings.chatAttachA11y}
          >
            <MobileIcon name="plus" size={16} color={palette.textMuted} />
          </MotionPressable>
          <MotionPressable
            disabled={transcribingVoice}
            haptic="light"
            hitSlop={8}
            onPress={onToggleVoiceDictation}
            style={[styles.compIconBtn, transcribingVoice && styles.disabled]}
            accessibilityLabel={strings.chatDictateA11y}
          >
            <MobileIcon name="mic" size={15} color={palette.cyan} />
          </MotionPressable>
          <TextInput
            value={draft}
            onFocus={onFocusComposer}
            onChangeText={(txt) => {
              onChangeDraft(txt);
              if (sendError) onClearSendError();
            }}
            multiline
            placeholder={t("chatComposerPlaceholder", {
              name: agent?.name ?? strings.chatAgentFallback.toLowerCase(),
            })}
            placeholderTextColor={palette.textSubtle}
            style={styles.mcompInput}
          />
          {draft.length > 80 || draft.includes("\n") ? (
            <MotionPressable
              haptic="selection"
              hitSlop={8}
              onPress={() => setComposerExpanded(true)}
              style={styles.compIconBtn}
              accessibilityLabel="Expand message composer"
            >
              <Text style={{ color: palette.sky, fontSize: 13, fontWeight: "700" }}>⤢</Text>
            </MotionPressable>
          ) : null}
          {agent?.status === "running" && (
            <MotionPressable haptic="warning" hitSlop={6} style={styles.stopBtn} onPress={onAbortAgent}>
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
            onPress={onSend}
            accessibilityLabel={strings.chatSendPromptA11y}
          >
            <MobileIcon name="arrow-up" size={15} color={palette.dockActiveFg} strokeWidth={2.2} />
          </MotionPressable>
        </View>
      )}

      <KeyboardSheetModal
        visible={composerExpanded}
        onClose={() => setComposerExpanded(false)}
        scrollable={false}
        sheetStyle={{ height: Math.max(320, Math.round(windowHeight * 0.82)) }}
        contentContainerStyle={{ flex: 1, gap: 10 }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {agent?.name ?? strings.screenChatTitle} · {draft.length.toLocaleString()}
            </Text>
            <Pressable hitSlop={8} onPress={() => setComposerExpanded(false)} style={styles.mchPill}>
              <Text style={styles.mchPillText}>{strings.done}</Text>
            </Pressable>
          </View>
        }
      >
        <TextInput
          multiline
          autoFocus
          textAlignVertical="top"
          value={draft}
          onChangeText={(txt) => {
            onChangeDraft(txt);
            if (sendError) onClearSendError();
          }}
          placeholder={t("chatComposerPlaceholder", {
            name: agent?.name ?? strings.chatAgentFallback.toLowerCase(),
          })}
          placeholderTextColor={palette.textSubtle}
          style={[styles.modalInput, { flex: 1, minHeight: 180, lineHeight: 21 }]}
        />
        <MotionPressable
          disabled={sending || (!draft.trim() && attachments.length === 0)}
          haptic="light"
          onPress={() => {
            setComposerExpanded(false);
            onSend();
          }}
          style={[
            styles.modalPrimaryBtn,
            (sending || (!draft.trim() && attachments.length === 0)) && styles.disabled,
          ]}
        >
          <Text style={styles.sendBtnText}>{strings.send}</Text>
        </MotionPressable>
      </KeyboardSheetModal>
    </>
  );
}
