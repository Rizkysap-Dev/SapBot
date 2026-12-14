import type { RemoteDesktopStatus, RemoteDesktopTargetDescriptor } from "@sapbot/contracts";
import { Pressable, Text, TextInput, View } from "react-native";
import type { PointerMode } from "../../constants/remoteHotkeys";
import type { SapBotMobileStrings } from "../../i18n";
import type { RemoteDesktopStyles } from "../../styles/remoteDesktopStyles";
import type { HorizonPalette } from "../../theme";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MotionPressable } from "../MobileMotion";

export function DisplayPickerSheet({
  visible,
  hasMultipleTargets,
  renderedTargets,
  activeTarget,
  pointerModes,
  pointerMode,
  status,
  selectedDisplayId,
  fps,
  strings,
  styles,
  onClose,
  onSwitchTarget,
  onSelectPointerMode,
  onSwitchDisplay,
  onSwitchFps,
}: {
  visible: boolean;
  hasMultipleTargets: boolean;
  renderedTargets: RemoteDesktopTargetDescriptor[];
  activeTarget: "host" | "mac-node";
  pointerModes: Array<{ id: PointerMode; label: string }>;
  pointerMode: PointerMode;
  status: RemoteDesktopStatus | null;
  selectedDisplayId: string | undefined;
  fps: number;
  strings: SapBotMobileStrings;
  styles: RemoteDesktopStyles;
  onClose: () => void;
  onSwitchTarget: (target: "host" | "mac-node") => void;
  onSelectPointerMode: (mode: PointerMode) => void;
  onSwitchDisplay: (displayId: string) => void;
  onSwitchFps: (fps: number) => void;
}) {
  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={styles.remHeader}>
          <Text style={styles.modalTitle}>{strings.rdDisplaySheetTitle}</Text>
          <Pressable hitSlop={8} onPress={onClose} style={styles.miniPill}>
            <Text style={styles.miniPillText}>{strings.done}</Text>
          </Pressable>
        </View>
      }
    >
      {hasMultipleTargets ? (
        <>
          <Text style={styles.sectionLabel}>{strings.rdScreenSourceLabel}</Text>
          <View style={styles.wrapRow}>
            {renderedTargets.map((targetItem) => {
              const isCurrent = targetItem.id === activeTarget;
              const shortLabel =
                targetItem.id === "mac-node"
                  ? `Mac (${targetItem.enabled ? targetItem.label : "Offline"})`
                  : `VPS (${targetItem.label})`;
              return (
                <MotionPressable
                  key={targetItem.id}
                  haptic="selection"
                  onPress={() => onSwitchTarget(targetItem.id)}
                  style={[styles.chip, isCurrent && styles.chipActive]}
                >
                  <Text style={[styles.chipText, isCurrent && styles.chipTextActive]}>
                    {shortLabel}
                    {!targetItem.enabled ? ` · ${strings.inactive}` : ""}
                  </Text>
                </MotionPressable>
              );
            })}
          </View>
        </>
      ) : null}

      <Text style={styles.sectionLabel}>{strings.rdTapModeLabel}</Text>
      <View style={styles.wrapRow}>
        {pointerModes.map((m) => (
          <MotionPressable
            key={m.id}
            haptic="selection"
            onPress={() => onSelectPointerMode(m.id)}
            style={[styles.chip, pointerMode === m.id && styles.chipActive]}
          >
            <Text style={[styles.chipText, pointerMode === m.id && styles.chipTextActive]}>{m.label}</Text>
          </MotionPressable>
        ))}
      </View>

      {status && status.displays.length > 0 ? (
        <>
          <Text style={styles.sectionLabel}>
            {activeTarget === "host" && status.platform === "linux"
              ? strings.rdVpsMonitorLabel
              : strings.rdChooseMonitorLabel}
          </Text>
          <View style={styles.wrapRow}>
            {status.displays.map((d) => (
              <MotionPressable
                key={d.id}
                haptic="selection"
                onPress={() => onSwitchDisplay(d.id)}
                style={[styles.chip, selectedDisplayId === d.id && styles.chipActive]}
              >
                <Text style={[styles.chipText, selectedDisplayId === d.id && styles.chipTextActive]}>
                  {d.name} ({d.width}×{d.height})
                </Text>
              </MotionPressable>
            ))}
          </View>
        </>
      ) : null}

      <Text style={styles.sectionLabel}>{strings.rdFrameRateLabel}</Text>
      <View style={styles.wrapRow}>
        {[4, 8, 15, 24, 30].map((rate) => (
          <MotionPressable
            key={rate}
            haptic="selection"
            onPress={() => onSwitchFps(rate)}
            style={[styles.chip, fps === rate && styles.chipActive]}
          >
            <Text style={[styles.chipText, fps === rate && styles.chipTextActive]}>{rate} FPS</Text>
          </MotionPressable>
        ))}
      </View>
    </KeyboardSheetModal>
  );
}

export function AdminPinPromptSheet({
  visible,
  adminPinPromptNote,
  adminPinDraft,
  hasStoredPin,
  palette,
  strings,
  styles,
  onClose,
  onChangeDraft,
  onClearPin,
  onSubmit,
}: {
  visible: boolean;
  adminPinPromptNote: string | null;
  adminPinDraft: string;
  hasStoredPin: boolean;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: RemoteDesktopStyles;
  onClose: () => void;
  onChangeDraft: (pin: string) => void;
  onClearPin: () => void;
  onSubmit: () => void;
}) {
  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={styles.remHeader}>
          <Text style={styles.modalTitle}>{strings.rdAdminPinSheetTitle}</Text>
          <Pressable hitSlop={8} onPress={onClose} style={styles.miniPill}>
            <Text style={styles.miniPillText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      <Text style={styles.hintText}>{adminPinPromptNote || strings.rdAdminPinDefaultNote}</Text>
      <BiometricRemotePinButton
        onUnlocked={(pin) => {
          onChangeDraft(pin);
        }}
      />
      <TextInput
        style={styles.input}
        placeholder={strings.rdAdminPinInputPlaceholder}
        placeholderTextColor={palette.textSubtle}
        value={adminPinDraft}
        onChangeText={onChangeDraft}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        onSubmitEditing={onSubmit}
      />
      <View style={styles.clipboardActions}>
        {hasStoredPin ? (
          <Pressable style={styles.secondaryBtn} onPress={onClearPin}>
            <Text style={styles.secondaryBtnText}>{strings.rdClearPinBtn}</Text>
          </Pressable>
        ) : null}
        <Pressable
          disabled={!adminPinDraft.trim()}
          style={[styles.primaryBtn, !adminPinDraft.trim() && { opacity: 0.45 }]}
          onPress={onSubmit}
        >
          <Text style={styles.primaryBtnText}>{strings.rdConnectBtn}</Text>
        </Pressable>
      </View>
    </KeyboardSheetModal>
  );
}
