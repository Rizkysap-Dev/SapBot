import { Pressable, Text, View } from "react-native";
import { LINUX_SHEET_HOTKEYS, MAC_SHEET_HOTKEYS } from "../../constants/remoteHotkeys";
import type { RemoteSession } from "../../hooks/useRemoteDesktopSession";
import { useI18n } from "../../i18n";
import type { RemoteDesktopStyles } from "../../styles/remoteDesktopStyles";
import { KeyboardSheetModal } from "../KeyboardSheetModal";

export function RemoteOptionsSheet({
  remote,
  styles,
  target,
  guide,
  showGuide,
  close,
  zoom,
  setZoom,
  copy,
  shortcut,
}: {
  remote: RemoteSession;
  styles: RemoteDesktopStyles;
  target: "VPS" | "Mac";
  guide: boolean;
  showGuide: () => void;
  close: () => void;
  zoom: number;
  setZoom: (value: number) => void;
  copy: (direction: "get" | "set") => void;
  shortcut: (keys: string[]) => void;
}) {
  const { strings, t } = useI18n();
  const { fps, handleSwitchFps, status } = remote;
  const button = (
    label: string,
    action: () => void,
    selected = false,
    disabled = false,
    description = label,
    key = label,
  ) => (
    <Pressable
      key={key}
      accessibilityLabel={description}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={action}
      style={[styles.chip, selected && styles.selected, disabled && { opacity: 0.5 }]}
    >
      <Text style={[styles.chipText, selected && styles.selectedText]}>{label}</Text>
    </Pressable>
  );

  return (
    <KeyboardSheetModal
      visible
      onClose={close}
      header={
        <View style={styles.remHeader}>
          <Text style={styles.modalTitle}>
            {guide ? strings.rdGestureGuide : `${target} · ${strings.rdMore}`}
          </Text>
          {button(strings.done, close)}
        </View>
      }
    >
      {guide ? (
        [strings.rdGuideTap, strings.rdGuideRightClick, strings.rdGuideDrag, strings.rdGuideZoom].map(
          (tip, i) => (
            <View key={tip} style={styles.guideRow}>
              <Text style={styles.step}>{i + 1}</Text>
              <Text style={[styles.hintText, { flex: 1 }]}>{tip}</Text>
            </View>
          ),
        )
      ) : (
        <>
          <Text style={styles.sectionLabel}>{strings.rdChooseMonitorLabel}</Text>
          <View style={styles.wrapRow}>
            {status?.displays.map((display) =>
              button(
                display.name || strings.rdMainDisplayFallback,
                () => {
                  close();
                  void remote.handleSwitchDisplay(display.id);
                },
                display.id === remote.selectedDisplayId,
                false,
                display.name || strings.rdMainDisplayFallback,
                display.id,
              ),
            )}
          </View>
          <Text style={styles.sectionLabel}>
            {strings.rdFrameRateLabel} · {fps} FPS
          </Text>
          <View style={styles.wrapRow}>
            {button("−", () => handleSwitchFps(fps - 1), false, fps <= 4, strings.rdLessFps)}
            {[4, 8, 15, 30].map((rate) => button(String(rate), () => handleSwitchFps(rate), fps === rate))}
            {button("+", () => handleSwitchFps(fps + 1), false, fps >= 30, strings.rdMoreFps)}
          </View>
          <Text style={styles.sectionLabel}>
            {strings.rdZoom} · {Number(zoom.toFixed(1))}×
          </Text>
          <View style={styles.wrapRow}>
            {[1, 2, 3].map((scale) =>
              button(
                `${scale}×`,
                () => {
                  setZoom(scale);
                  close();
                },
                zoom === scale,
              ),
            )}
            {button(strings.rdGestureGuide, showGuide)}
          </View>
          <Text style={styles.sectionLabel}>{t("rdClipboardSyncLabel", { target })}</Text>
          <View style={styles.wrapRow}>
            {button(t("rdGetFromTarget", { target }), () => copy("get"))}
            {button(t("rdSendToTarget", { target }), () => copy("set"))}
          </View>
          {remote.activeTarget === "mac-node" && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                close();
                remote.handleMacNodeKillSwitch();
              }}
              style={[styles.chip, styles.danger, { marginTop: 14 }]}
            >
              <Text style={[styles.chipText, styles.dangerText]}>{strings.rdKillNodeBtn}</Text>
            </Pressable>
          )}
          <Text style={styles.sectionLabel}>{t("rdNavShortcutsLabel", { target })}</Text>
          <View style={styles.wrapRow}>
            {(target === "VPS" ? LINUX_SHEET_HOTKEYS : MAC_SHEET_HOTKEYS).map((item) =>
              button(item.label, () => {
                shortcut(item.keys);
                close();
              }),
            )}
          </View>
          <Text style={styles.hintText}>
            {remote.activeCodec === "h264" ? strings.rdCodecH264Label : strings.rdCodecJpegLabel} ·{" "}
            {remote.streamStats.kbps} KB/s
          </Text>
          {button(strings.rdReconnectStreamA11y, () => {
            close();
            void remote.loadAndConnect();
          })}
        </>
      )}
    </KeyboardSheetModal>
  );
}
