import type { Message, MessageBlock, ToolCallRecord, TurnCheckpoint } from "@sapbot/contracts";
import { useState } from "react";
import { Modal, Platform, Pressable, Text, TextInput, View } from "react-native";
import type { MobileTranslator, SapBotMobileStrings } from "../../i18n";
import type { ChatStyles } from "../../styles/chatStyles";
import type { HorizonPalette } from "../../theme";
import { confirmDestructiveAction, parseHtmlSummary } from "../../utils/chatHelpers";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileIcon } from "../MobileIcons";
import { MotionPressable } from "../MobileMotion";
import { AuthenticatedImage } from "./AuthenticatedImage";

export function AttachModal({
  visible,
  attachFileName,
  attachTextBody,
  attachError,
  stagingAttachment,
  palette,
  strings,
  styles,
  onClose,
  onChangeFileName,
  onChangeTextBody,
  onPickPhoto,
  onPickDocument,
  onStageTextAttachment,
}: {
  visible: boolean;
  attachFileName: string;
  attachTextBody: string;
  attachError: string | null;
  stagingAttachment: boolean;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  onClose: () => void;
  onChangeFileName: (name: string) => void;
  onChangeTextBody: (body: string) => void;
  onPickPhoto: () => void;
  onPickDocument: () => void;
  onStageTextAttachment: () => void;
}) {
  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>{strings.chatAttachModalTitle}</Text>
          <Pressable onPress={onClose} hitSlop={8} accessibilityLabel={strings.close} style={styles.mchPill}>
            <Text style={styles.mchPillText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Pressable
          disabled={stagingAttachment}
          onPress={onPickPhoto}
          style={[styles.modalPrimaryBtn, { flex: 1 }, stagingAttachment && styles.disabled]}
        >
          <Text style={styles.sendBtnText}>{strings.chatPickPhotoBtn}</Text>
        </Pressable>
        <Pressable
          disabled={stagingAttachment}
          onPress={onPickDocument}
          style={[styles.modalPrimaryBtn, { flex: 1 }, stagingAttachment && styles.disabled]}
        >
          <Text style={styles.sendBtnText}>{strings.chatPickFileBtn}</Text>
        </Pressable>
      </View>
      <Text style={styles.sectionLabel}>{strings.chatOrAttachNoteSection}</Text>
      <TextInput
        value={attachFileName}
        onChangeText={onChangeFileName}
        placeholder={strings.chatNoteNamePlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={styles.modalInput}
      />
      <TextInput
        value={attachTextBody}
        onChangeText={onChangeTextBody}
        multiline
        placeholder={strings.chatNoteBodyPlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={[styles.modalInput, { minHeight: 90 }]}
      />
      {attachError ? <Text style={styles.errorLine}>{attachError}</Text> : null}
      <Pressable
        disabled={stagingAttachment || !attachTextBody.trim()}
        onPress={onStageTextAttachment}
        style={[styles.modalPrimaryBtn, (stagingAttachment || !attachTextBody.trim()) && styles.disabled]}
      >
        <Text style={styles.sendBtnText}>
          {stagingAttachment ? strings.chatPreparing : strings.chatStageAttachmentBtn}
        </Text>
      </Pressable>
    </KeyboardSheetModal>
  );
}

export function MessageContextModal({
  contextMessage,
  threadId,
  speakingMessageId,
  hostPlatform,
  strings,
  styles,
  onClose,
  onTogglePin,
  onQuoteReply,
  onBranchFromHere,
  onEditMessage,
  onRetryMessage,
  onCopyMessage,
  onSpeakMessage,
  onPlayOnMacSpeaker,
  onDeleteMessage,
}: {
  contextMessage: Message | null;
  threadId: string | null;
  speakingMessageId: string | null;
  hostPlatform: string | null;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  onClose: () => void;
  onTogglePin: (msg: Message) => void;
  onQuoteReply?: (msg: Message) => void;
  onBranchFromHere: (msg: Message) => void;
  onEditMessage?: (msg: Message) => void;
  onRetryMessage?: (msg: Message) => void;
  onCopyMessage: (text: string) => void;
  onSpeakMessage: (msgId: string, text: string) => void;
  onPlayOnMacSpeaker: (text: string) => void;
  onDeleteMessage: (msg: Message) => void;
}) {
  return (
    <KeyboardSheetModal
      visible={contextMessage !== null}
      animationType="fade"
      onClose={onClose}
      header={
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>{strings.chatContextModalTitle}</Text>
          <Pressable onPress={onClose} hitSlop={8} accessibilityLabel={strings.close} style={styles.mchPill}>
            <Text style={styles.mchPillText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      {contextMessage && (
        <View style={{ gap: 8 }}>
          <Pressable onPress={() => onTogglePin(contextMessage)} style={styles.actionRowBtn}>
            <Text style={styles.actionRowText}>
              {contextMessage.pinned ? strings.chatUnpinMsg : strings.chatPinMsg}
            </Text>
          </Pressable>
          {contextMessage.content && onQuoteReply ? (
            <Pressable onPress={() => onQuoteReply(contextMessage)} style={styles.actionRowBtn}>
              <Text style={styles.actionRowText}>{strings.chatQuoteReplyAction}</Text>
            </Pressable>
          ) : null}
          {contextMessage.role === "user" && contextMessage.content && onEditMessage ? (
            <Pressable onPress={() => onEditMessage(contextMessage)} style={styles.actionRowBtn}>
              <Text style={styles.actionRowText}>{strings.chatEditMsgBtn}</Text>
            </Pressable>
          ) : null}
          {onRetryMessage &&
          ((contextMessage.role === "user" && Boolean(contextMessage.content)) ||
            (contextMessage.role === "assistant" && contextMessage.status !== "streaming")) ? (
            <Pressable onPress={() => onRetryMessage(contextMessage)} style={styles.actionRowBtn}>
              <Text style={styles.actionRowText}>
                {contextMessage.role === "user" ? strings.chatResendMsgBtn : strings.chatRetryMsgBtn}
              </Text>
            </Pressable>
          ) : null}
          {threadId && (
            <Pressable onPress={() => onBranchFromHere(contextMessage)} style={styles.actionRowBtn}>
              <Text style={styles.actionRowText}>{strings.chatBranchFromHere}</Text>
            </Pressable>
          )}
          {contextMessage.content ? (
            <>
              <Pressable onPress={() => onCopyMessage(contextMessage.content)} style={styles.actionRowBtn}>
                <Text style={styles.actionRowText}>
                  {Platform.OS === "web" ? strings.chatCopyMsgText : strings.chatShareCopyMsgText}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => onSpeakMessage(contextMessage.id, contextMessage.content)}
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
                  onPress={() => onPlayOnMacSpeaker(contextMessage.content)}
                  style={styles.actionRowBtn}
                >
                  <Text style={styles.actionRowText}>{strings.chatPlayOnMacSpeaker}</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}
          <Pressable
            onPress={() => {
              confirmDestructiveAction(
                strings.chatDeleteMsgTitle,
                strings.chatDeleteMsgConfirm,
                strings,
                () => onDeleteMessage(contextMessage),
              );
            }}
            style={[styles.actionRowBtn, styles.dangerActionBtn]}
          >
            <Text style={[styles.actionRowText, styles.dangerActionText]}>{strings.chatDeleteMsgBtn}</Text>
          </Pressable>
        </View>
      )}
    </KeyboardSheetModal>
  );
}

export function LightboxModal({
  lightboxUrl,
  authHeaders,
  strings,
  styles,
  onClose,
}: {
  lightboxUrl: string | null;
  authHeaders: Record<string, string>;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  onClose: () => void;
}) {
  return (
    <Modal visible={lightboxUrl !== null} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel={strings.close} style={styles.lightboxBackdrop} onPress={onClose}>
        {lightboxUrl && (
          <AuthenticatedImage uri={lightboxUrl} headers={authHeaders} style={styles.lightboxImage} />
        )}
      </Pressable>
    </Modal>
  );
}

export function ToolInspectorModal({
  inspectedTool,
  strings,
  styles,
  onClose,
}: {
  inspectedTool: ToolCallRecord | null;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  onClose: () => void;
}) {
  return (
    <KeyboardSheetModal
      visible={inspectedTool !== null}
      onClose={onClose}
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
          <Pressable onPress={onClose} hitSlop={8} accessibilityLabel={strings.close} style={styles.mchPill}>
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
  );
}

export function BlockInspectorModal({
  inspectedBlock,
  htmlViewMode,
  strings,
  styles,
  onChangeHtmlViewMode,
  onClose,
}: {
  inspectedBlock: MessageBlock | null;
  htmlViewMode: "preview" | "source";
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  onChangeHtmlViewMode: (mode: "preview" | "source") => void;
  onClose: () => void;
}) {
  return (
    <KeyboardSheetModal
      visible={inspectedBlock !== null}
      onClose={onClose}
      contentContainerStyle={{ gap: 10 }}
      header={
        <>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {inspectedBlock?.title ?? ""}
            </Text>
            <Pressable
              onPress={onClose}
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
                onPress={() => onChangeHtmlViewMode("preview")}
                style={[styles.threadChip, htmlViewMode === "preview" && styles.threadChipActive]}
              >
                <Text
                  style={[styles.threadChipText, htmlViewMode === "preview" && styles.threadChipTextActive]}
                >
                  {strings.chatBlockPreviewTab}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => onChangeHtmlViewMode("source")}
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
  );
}

/**
 * Shared compact card rendering changed files and Undo action for a TurnCheckpoint.
 */
export function CheckpointDiffCard({
  checkpoint,
  expanded,
  restoring = false,
  showTimestamp = false,
  maxFiles = 20,
  palette,
  strings,
  styles,
  t,
  onToggleExpand,
  onRestoreCheckpoint,
}: {
  checkpoint: TurnCheckpoint;
  expanded: boolean;
  restoring?: boolean;
  showTimestamp?: boolean;
  maxFiles?: number;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  t: MobileTranslator;
  onToggleExpand: () => void;
  onRestoreCheckpoint?: (checkpoint: TurnCheckpoint) => void;
}) {
  return (
    <View style={styles.checkpointCard}>
      <View style={styles.checkpointHeaderRow}>
        <Pressable hitSlop={6} onPress={onToggleExpand} style={styles.checkpointHeaderBtn}>
          <MobileIcon
            name="rotate-ccw"
            size={showTimestamp ? 13 : 12}
            color={
              checkpoint.restoredAt
                ? palette.emerald
                : showTimestamp
                  ? palette.accentSoft
                  : palette.textSecondary
            }
          />
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              style={[styles.checkpointHeaderText, checkpoint.restoredAt && styles.checkpointRestoredText]}
              numberOfLines={1}
            >
              {checkpoint.restoredAt
                ? t("chatCheckpointRestoredBadge", { count: checkpoint.filesChanged.length })
                : t("chatCheckpointFilesChanged", { count: checkpoint.filesChanged.length })}
            </Text>
            {showTimestamp ? (
              <Text style={styles.mchSub} numberOfLines={1}>
                {new Date(checkpoint.createdAt).toLocaleString()}
              </Text>
            ) : null}
          </View>
        </Pressable>
        {(!checkpoint.restoredAt || checkpoint.restoredSafetyCheckpointId) && onRestoreCheckpoint ? (
          <MotionPressable
            haptic="warning"
            hitSlop={6}
            disabled={restoring}
            onPress={() =>
              onRestoreCheckpoint(
                checkpoint.restoredSafetyCheckpointId
                  ? { ...checkpoint, id: checkpoint.restoredSafetyCheckpointId }
                  : checkpoint,
              )
            }
            style={[styles.checkpointUndoBtn, restoring && styles.disabled]}
          >
            <MobileIcon name="rotate-ccw" size={11} color={palette.amber} />
            <Text style={styles.checkpointUndoText}>
              {restoring
                ? "..."
                : checkpoint.restoredSafetyCheckpointId
                  ? strings.chatCheckpointUndoRestore
                  : strings.chatCheckpointUndoBtn}
            </Text>
          </MotionPressable>
        ) : null}
      </View>
      {expanded ? (
        <View style={styles.checkpointFilesWrap}>
          {checkpoint.filesChanged.slice(0, maxFiles).map((f) => (
            <View key={`${checkpoint.id}-${f.status}-${f.path}`} style={styles.checkpointFileRow}>
              <Text
                style={[
                  styles.checkpointFileBadge,
                  {
                    color:
                      f.status === "added"
                        ? palette.emerald
                        : f.status === "deleted"
                          ? palette.danger
                          : palette.amber,
                  },
                ]}
              >
                {f.status === "added" ? "+" : f.status === "deleted" ? "-" : "~"}
              </Text>
              <Text style={styles.checkpointFilePath} numberOfLines={1}>
                {f.path}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Sheet modal listing Turn Checkpoints in the active DM thread with inline file diff summary and Undo action.
 */
export function CheckpointsModal({
  visible,
  checkpoints,
  restoringId,
  palette,
  strings,
  styles,
  t,
  onRestoreCheckpoint,
  onClose,
}: {
  visible: boolean;
  checkpoints: TurnCheckpoint[];
  restoringId: string | null;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  t: MobileTranslator;
  onRestoreCheckpoint: (checkpoint: TurnCheckpoint) => void;
  onClose: () => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const itemsWithFiles = checkpoints.filter((cp) => cp.filesChanged.length > 0);
  const ordered = [...itemsWithFiles].reverse();

  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      contentContainerStyle={{ gap: 10 }}
      header={
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>{strings.chatCheckpointsModalTitle}</Text>
          <Pressable onPress={onClose} hitSlop={8} accessibilityLabel={strings.close} style={styles.mchPill}>
            <Text style={styles.mchPillText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      {ordered.length === 0 ? (
        <Text style={styles.emptyChatSub}>{strings.chatCheckpointsEmpty}</Text>
      ) : (
        ordered.map((cp) => (
          <CheckpointDiffCard
            key={cp.id}
            checkpoint={cp}
            expanded={expandedId === cp.id}
            restoring={restoringId === cp.id}
            showTimestamp
            maxFiles={30}
            palette={palette}
            strings={strings}
            styles={styles}
            t={t}
            onToggleExpand={() => setExpandedId(expandedId === cp.id ? null : cp.id)}
            onRestoreCheckpoint={onRestoreCheckpoint}
          />
        ))
      )}
    </KeyboardSheetModal>
  );
}
