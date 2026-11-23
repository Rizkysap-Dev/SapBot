import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { HotkeyItem } from "../../constants/remoteHotkeys";
import type { SapBotMobileStrings } from "../../i18n";
import type { RemoteDesktopStyles } from "../../styles/remoteDesktopStyles";
import type { HorizonPalette } from "../../theme";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileIcon } from "../MobileIcons";
import { MotionEntrance, MotionPressable } from "../MobileMotion";

export function RemoteKeyboardToolbar({
  isLinuxHostTarget,
  hotkeyStripOpen,
  stripHotkeys,
  palette,
  strings,
  styles,
  onOpenApps,
  onOpenKeyboard,
  onToggleHotkeyStrip,
  onSendKeys,
}: {
  isLinuxHostTarget: boolean;
  hotkeyStripOpen: boolean;
  stripHotkeys: HotkeyItem[];
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: RemoteDesktopStyles;
  onOpenApps: () => void;
  onOpenKeyboard: () => void;
  onToggleHotkeyStrip: () => void;
  onSendKeys: (keys: string[]) => void;
}) {
  return (
    <>
      <View style={styles.keyActionsRow}>
        <MotionPressable haptic="light" onPress={onOpenApps} style={styles.keyActionBtn}>
          <MobileIcon name="compass" size={18} color={palette.accent} />
          <Text style={styles.keyActionLabel}>{strings.rdAppsAction}</Text>
        </MotionPressable>
        <MotionPressable haptic="light" onPress={onOpenKeyboard} style={styles.keyActionBtn}>
          <MobileIcon name="keyboard" size={18} color={palette.text} />
          <Text style={styles.keyActionLabel}>{strings.rdKeyboardAction}</Text>
        </MotionPressable>
        <MotionPressable
          haptic="light"
          onPress={() => onSendKeys(isLinuxHostTarget ? ["control", "c"] : ["command", "c"])}
          style={styles.keyActionBtn}
        >
          <MobileIcon name="check" size={18} color={palette.emerald} />
          <Text style={styles.keyActionLabel}>{isLinuxHostTarget ? "Ctrl + C" : "Cmd + C"}</Text>
        </MotionPressable>
        <MotionPressable
          haptic="selection"
          onPress={onToggleHotkeyStrip}
          style={[styles.keyActionBtn, hotkeyStripOpen && styles.keyActionBtnActive]}
        >
          <MobileIcon name="terminal" size={18} color={palette.sky} />
          <Text style={styles.keyActionLabel}>{strings.rdShortcutsAction}</Text>
        </MotionPressable>
      </View>

      {hotkeyStripOpen ? (
        <MotionEntrance offsetY={6}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
            {stripHotkeys.map((hk) => (
              <MotionPressable
                key={hk.label}
                haptic="light"
                style={styles.chip}
                onPress={() => onSendKeys(hk.keys)}
              >
                <Text style={styles.chipText}>{hk.label}</Text>
              </MotionPressable>
            ))}
          </ScrollView>
        </MotionEntrance>
      ) : null}
    </>
  );
}

export function RemoteKeyboardSheet({
  visible,
  targetShortName,
  keyboardText,
  clipboardText,
  sheetHotkeys,
  palette,
  strings,
  styles,
  t,
  onClose,
  onChangeKeyboardText,
  onChangeClipboardText,
  onSendText,
  onSendKeys,
  onClipboardGet,
  onClipboardSet,
}: {
  visible: boolean;
  targetShortName: string;
  keyboardText: string;
  clipboardText: string;
  sheetHotkeys: HotkeyItem[];
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: RemoteDesktopStyles;
  t: (
    key:
      | "rdKeyboardSheetTitle"
      | "rdTypeOrPasteLabel"
      | "rdTypeToTargetPlaceholder"
      | "rdNavShortcutsLabel"
      | "rdClipboardSyncLabel"
      | "rdGetFromTarget"
      | "rdSendToTarget",
    params: { target: string },
  ) => string;
  onClose: () => void;
  onChangeKeyboardText: (text: string) => void;
  onChangeClipboardText: (text: string) => void;
  onSendText: (mode: "type" | "paste") => void;
  onSendKeys: (keys: string[]) => void;
  onClipboardGet: () => void;
  onClipboardSet: () => void;
}) {
  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={styles.remHeader}>
          <Text style={styles.modalTitle}>{t("rdKeyboardSheetTitle", { target: targetShortName })}</Text>
          <Pressable hitSlop={8} onPress={onClose} style={styles.miniPill}>
            <Text style={styles.miniPillText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      <Text style={styles.sectionLabel}>{t("rdTypeOrPasteLabel", { target: targetShortName })}</Text>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          placeholder={t("rdTypeToTargetPlaceholder", { target: targetShortName })}
          placeholderTextColor={palette.textSubtle}
          value={keyboardText}
          onChangeText={onChangeKeyboardText}
          onSubmitEditing={() => onSendText("paste")}
        />
        <MotionPressable
          disabled={!keyboardText.trim()}
          haptic="light"
          style={[styles.secondaryBtn, !keyboardText.trim() && { opacity: 0.45 }]}
          onPress={() => onSendText("type")}
        >
          <Text style={styles.secondaryBtnText}>{strings.rdTypeBtn}</Text>
        </MotionPressable>
        <MotionPressable
          disabled={!keyboardText.trim()}
          haptic="light"
          style={[styles.primaryBtn, !keyboardText.trim() && { opacity: 0.45 }]}
          onPress={() => onSendText("paste")}
        >
          <Text style={styles.primaryBtnText}>{strings.rdPasteBtn}</Text>
        </MotionPressable>
      </View>

      <Text style={styles.sectionLabel}>{t("rdNavShortcutsLabel", { target: targetShortName })}</Text>
      <View style={styles.wrapRow}>
        {sheetHotkeys.map((item) => (
          <MotionPressable
            key={item.label}
            haptic="light"
            style={styles.chip}
            onPress={() => onSendKeys(item.keys)}
          >
            <Text style={styles.chipText}>{item.label}</Text>
          </MotionPressable>
        ))}
      </View>

      <Text style={styles.sectionLabel}>{t("rdClipboardSyncLabel", { target: targetShortName })}</Text>
      <TextInput
        style={[styles.input, styles.clipboardInput]}
        placeholder={strings.rdClipboardPlaceholder}
        placeholderTextColor={palette.textSubtle}
        value={clipboardText}
        onChangeText={onChangeClipboardText}
        multiline
      />
      <View style={styles.clipboardActions}>
        <MotionPressable haptic="light" style={styles.secondaryBtn} onPress={onClipboardGet}>
          <Text style={styles.secondaryBtnText}>{t("rdGetFromTarget", { target: targetShortName })}</Text>
        </MotionPressable>
        <MotionPressable haptic="light" style={styles.primaryBtn} onPress={onClipboardSet}>
          <Text style={styles.primaryBtnText}>{t("rdSendToTarget", { target: targetShortName })}</Text>
        </MotionPressable>
      </View>
    </KeyboardSheetModal>
  );
}
