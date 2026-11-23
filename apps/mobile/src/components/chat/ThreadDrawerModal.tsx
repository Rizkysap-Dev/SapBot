import type { Thread } from "@sapbot/contracts";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { SapBotMobileStrings } from "../../i18n";
import type { ChatStyles } from "../../styles/chatStyles";
import type { HorizonPalette } from "../../theme";
import { confirmDestructiveAction } from "../../utils/chatHelpers";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MotionPressable, triggerHaptic } from "../MobileMotion";

export function ThreadStrip({
  threads,
  activeThreadId,
  creatingThread,
  strings,
  styles,
  onSelectThread,
  onLongPressThread,
  onNewThread,
}: {
  threads: Thread[];
  activeThreadId: string | null;
  creatingThread: boolean;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  onSelectThread: (threadId: string) => void;
  onLongPressThread: (thread: Thread) => void;
  onNewThread: () => void;
}) {
  return (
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
            onPress={() => onSelectThread(tItem.id)}
            onLongPress={() => {
              triggerHaptic("light");
              onLongPressThread(tItem);
            }}
            style={[styles.threadChip, activeThreadId === tItem.id && styles.threadChipActive]}
          >
            <Text
              numberOfLines={1}
              style={[styles.threadChipText, activeThreadId === tItem.id && styles.threadChipTextActive]}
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
        onPress={onNewThread}
        style={[styles.newThreadBtn, creatingThread && styles.disabled]}
        accessibilityLabel={strings.chatNewThreadA11y}
      >
        <Text style={styles.newThreadText}>{creatingThread ? "..." : strings.chatNewThreadBtn}</Text>
      </MotionPressable>
    </View>
  );
}

export function ThreadDrawerModal({
  managedThread,
  renameThreadDraft,
  managingThreadBusy,
  threadManageError,
  palette,
  strings,
  styles,
  t,
  onClose,
  onChangeDraft,
  onRenameThread,
  onDeleteThread,
}: {
  managedThread: Thread | null;
  renameThreadDraft: string;
  managingThreadBusy: boolean;
  threadManageError: string | null;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  t: (key: "chatDeleteThreadConfirm", params: { title: string }) => string;
  onClose: () => void;
  onChangeDraft: (text: string) => void;
  onRenameThread: () => void;
  onDeleteThread: () => void;
}) {
  return (
    <KeyboardSheetModal
      visible={managedThread !== null}
      animationType="fade"
      onClose={onClose}
      header={
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>{strings.chatManageThreadTitle}</Text>
          <Pressable onPress={onClose} hitSlop={8} accessibilityLabel={strings.close} style={styles.mchPill}>
            <Text style={styles.mchPillText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      <Text style={styles.sectionLabel}>{strings.chatThreadTitleSection}</Text>
      <TextInput
        value={renameThreadDraft}
        onChangeText={onChangeDraft}
        placeholder={strings.chatThreadTitlePlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={styles.modalInput}
      />
      {threadManageError ? <Text style={styles.errorLine}>{threadManageError}</Text> : null}
      <Pressable
        disabled={managingThreadBusy || !renameThreadDraft.trim()}
        onPress={onRenameThread}
        style={[styles.modalPrimaryBtn, (managingThreadBusy || !renameThreadDraft.trim()) && styles.disabled]}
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
            onDeleteThread,
          );
        }}
        style={[styles.actionRowBtn, styles.dangerActionBtn, managingThreadBusy && styles.disabled]}
      >
        <Text style={[styles.actionRowText, styles.dangerActionText]}>{strings.chatDeleteThreadBtn}</Text>
      </Pressable>
    </KeyboardSheetModal>
  );
}
