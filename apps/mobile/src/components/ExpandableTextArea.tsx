import { useMemo, useState } from "react";
import {
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type TextStyle,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { useI18n } from "../i18n";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { copyToClipboard } from "../utils/clipboard";
import { KeyboardSheetModal } from "./KeyboardSheetModal";

export interface ExpandableTextAreaProps
  extends Omit<TextInputProps, "value" | "onChangeText" | "multiline" | "style"> {
  label?: string;
  modalTitle?: string;
  value: string;
  onChangeText: (next: string) => void;
  minHeight?: number;
  maxLength?: number;
  monospace?: boolean;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  /** Optional primary action inside the expanded modal (e.g. "Send" for chat composer). */
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
  primaryActionDisabled?: boolean;
}

/**
 * Reusable ergonomic multiline editor for Mobile.
 * Renders an inline multiline TextInput with a 1-tap "Expand" ("Perbesar") button
 * that opens a tall, keyboard-safe fullscreen sheet (~84% viewport) with live char/line
 * count, Copy button, and comfortable scrolling.
 */
export function ExpandableTextArea({
  label,
  modalTitle,
  value,
  onChangeText,
  minHeight = 84,
  maxLength,
  monospace = false,
  containerStyle,
  inputStyle,
  placeholder,
  primaryActionLabel,
  onPrimaryAction,
  primaryActionDisabled = false,
  ...rest
}: ExpandableTextAreaProps) {
  const palette = useHorizonPalette();
  const { language, strings } = useI18n();
  const { height: windowHeight } = useWindowDimensions();
  const styles = useMemo(() => createStyles(palette, monospace), [palette, monospace]);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const isId = language === "id";
  const expandLabel = isId ? "Perbesar" : "Expand";
  const lineCount = value ? value.split("\n").length : 0;
  const sheetHeight = Math.max(320, Math.round(windowHeight * 0.84));

  return (
    <View style={[styles.wrap, containerStyle]}>
      <View style={styles.topRow}>
        {label ? (
          <Text style={styles.label} numberOfLines={1}>
            {label}
          </Text>
        ) : (
          <View />
        )}
        <Pressable
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`${expandLabel} ${label ?? ""}`.trim()}
          onPress={() => setExpanded(true)}
          style={styles.expandBtn}
        >
          <Text style={styles.expandBtnText}>⤢ {expandLabel}</Text>
        </Pressable>
      </View>

      <TextInput
        {...rest}
        multiline
        textAlignVertical="top"
        maxLength={maxLength}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.textSubtle}
        style={[styles.inlineInput, { minHeight }, inputStyle]}
      />

      <KeyboardSheetModal
        visible={expanded}
        onClose={() => setExpanded(false)}
        scrollable={false}
        sheetStyle={{ height: sheetHeight }}
        contentContainerStyle={{ flex: 1, gap: 10 }}
        header={
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                {modalTitle || label || (isId ? "Editor Teks Penuh" : "Full Text Editor")}
              </Text>
              <Text style={styles.modalMeta}>
                {value.length.toLocaleString()}
                {maxLength ? ` / ${maxLength.toLocaleString()}` : ""} {isId ? "karakter" : "chars"} ·{" "}
                {lineCount} {isId ? "baris" : "lines"}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {value.length > 0 ? (
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    void copyToClipboard(value).then((ok) => {
                      if (ok) {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }
                    });
                  }}
                  style={styles.pillBtn}
                >
                  <Text style={styles.pillBtnText}>{copied ? strings.copiedCode : strings.copyCode}</Text>
                </Pressable>
              ) : null}
              <Pressable hitSlop={8} onPress={() => setExpanded(false)} style={styles.pillBtn}>
                <Text style={styles.pillBtnText}>{strings.done}</Text>
              </Pressable>
            </View>
          </View>
        }
      >
        <TextInput
          {...rest}
          multiline
          autoFocus
          textAlignVertical="top"
          maxLength={maxLength}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={palette.textSubtle}
          style={styles.fullInput}
        />
        {primaryActionLabel && onPrimaryAction ? (
          <Pressable
            disabled={primaryActionDisabled}
            onPress={() => {
              setExpanded(false);
              onPrimaryAction();
            }}
            style={[styles.primaryBtn, primaryActionDisabled && { opacity: 0.45 }]}
          >
            <Text style={styles.primaryBtnText}>{primaryActionLabel}</Text>
          </Pressable>
        ) : null}
      </KeyboardSheetModal>
    </View>
  );
}

function createStyles(palette: HorizonPalette, monospace: boolean) {
  return StyleSheet.create({
    wrap: { gap: 6 },
    topRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    label: {
      color: palette.textMuted,
      fontSize: 11.5,
      fontWeight: "600",
      flex: 1,
    },
    expandBtn: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 9,
      paddingVertical: 3,
    },
    expandBtnText: {
      color: palette.sky,
      fontSize: 11,
      fontWeight: "600",
    },
    inlineInput: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      color: palette.text,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: monospace ? 12.5 : 13.5,
      lineHeight: 19,
      maxHeight: 160,
    },
    modalHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingBottom: 6,
    },
    modalTitle: {
      color: palette.text,
      fontSize: 15,
      fontWeight: "700",
    },
    modalMeta: {
      color: palette.textMuted,
      fontSize: 11,
      marginTop: 2,
    },
    pillBtn: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    pillBtnText: {
      color: palette.text,
      fontSize: 12,
      fontWeight: "600",
    },
    fullInput: {
      flex: 1,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      color: palette.text,
      paddingHorizontal: 13,
      paddingVertical: 11,
      fontSize: monospace ? 13 : 14.5,
      lineHeight: 21,
    },
    primaryBtn: {
      borderRadius: 12,
      backgroundColor: palette.accent,
      paddingVertical: 11,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryBtnText: {
      color: palette.dockActiveFg,
      fontSize: 13.5,
      fontWeight: "700",
    },
  });
}
