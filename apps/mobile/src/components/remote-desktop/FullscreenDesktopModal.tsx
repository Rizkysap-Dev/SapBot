import type { RemoteDesktopFrame, RemoteDesktopStatus, RemoteDesktopVideoPacket } from "@sapbot/contracts";
import type { ComponentRef, MutableRefObject } from "react";
import {
  type GestureResponderHandlers,
  Image,
  type LayoutChangeEvent,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { EdgeInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import {
  type HotkeyItem,
  type PointerMode,
  type RunningMacApp,
  ZOOM_PRESETS,
} from "../../constants/remoteHotkeys";
import type { SapBotMobileStrings } from "../../i18n";
import type { RemoteDesktopStyles } from "../../styles/remoteDesktopStyles";
import type { HorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import { MotionEntrance, MotionPressable } from "../MobileMotion";
import { RemoteDesktopH264Surface } from "./RemoteDesktopH264Surface";
import { TapPulseRing } from "./TapPulseRing";

export function FullscreenDesktopModal({
  visible,
  fsRootRef,
  insets,
  keyboardVisible,
  fsKeyboardPadding,
  fsHudHidden,
  activeTarget,
  activeDisplay,
  fps,
  zoomScale,
  fsControlMode,
  fsRotated,
  hasMultipleTargets,
  readingZoomLevel,
  dragMode,
  fsPanel,
  frame,
  h264Meta,
  activeCodec,
  subscribeH264Packets,
  getBufferedH264Gop,
  onH264Unsupported,
  fsBaseBox,
  fsPanOffset,
  cursorPos,
  fsTapRing,
  isLinuxHostTarget,
  targetShortName,
  errorText,
  streamState,
  runningApps,
  quickLaunchApps,
  loadingApps,
  customAppName,
  keyboardText,
  stripHotkeys,
  pointerModes,
  pointerMode,
  fsCanvasPanHandlers,
  palette,
  strings,
  styles,
  t,
  macNormToCanvasPoint,
  onClose,
  onFsLayout,
  onSwitchTarget,
  onApplyFsZoom,
  onToggleControlMode,
  onToggleRotated,
  onToggleDragMode,
  onChangeFsPanel,
  onRefreshApps,
  onChangeFsHudHidden,
  onReconnect,
  onOpenApp,
  onChangeCustomAppName,
  onChangeKeyboardText,
  onSendText,
  onSendKeys,
  onScrollDelta,
  onSelectPointerMode,
}: {
  visible: boolean;
  fsRootRef: MutableRefObject<ComponentRef<typeof View> | null>;
  insets: EdgeInsets;
  keyboardVisible: boolean;
  fsKeyboardPadding: number;
  fsHudHidden: boolean;
  activeTarget: "host" | "mac-node";
  activeDisplay: RemoteDesktopStatus["displays"][number] | undefined;
  fps: number;
  zoomScale: number;
  fsControlMode: "smart" | "trackpad";
  fsRotated: boolean;
  hasMultipleTargets: boolean;
  readingZoomLevel: number;
  dragMode: boolean;
  fsPanel: "none" | "apps" | "keyboard";
  frame: RemoteDesktopFrame | null;
  h264Meta: { width: number; height: number } | null;
  activeCodec: "h264" | "jpeg";
  subscribeH264Packets: (listener: (packet: RemoteDesktopVideoPacket) => void) => () => void;
  getBufferedH264Gop: () => RemoteDesktopVideoPacket[];
  onH264Unsupported: (reason: string) => void;
  fsBaseBox: { offsetX: number; offsetY: number; renderW: number; renderH: number };
  fsPanOffset: { x: number; y: number };
  cursorPos: { nx: number; ny: number };
  fsTapRing: { x: number; y: number; seq: number } | null;
  isLinuxHostTarget: boolean;
  targetShortName: string;
  errorText: string | null;
  streamState: string;
  runningApps: RunningMacApp[];
  quickLaunchApps: string[];
  loadingApps: boolean;
  customAppName: string;
  keyboardText: string;
  stripHotkeys: HotkeyItem[];
  pointerModes: Array<{ id: PointerMode; label: string }>;
  pointerMode: PointerMode;
  fsCanvasPanHandlers: GestureResponderHandlers;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: RemoteDesktopStyles;
  t: (
    key: "rdScreenPreviewA11y" | "rdAppsSheetTitle" | "rdFsTypeOrPastePlaceholder",
    params: { target: string },
  ) => string;
  macNormToCanvasPoint: (nx: number, ny: number) => { x: number; y: number };
  onClose: () => void;
  onFsLayout: (event: LayoutChangeEvent) => void;
  onSwitchTarget: (target: "host" | "mac-node") => void;
  onApplyFsZoom: (nextZoom: number, options?: { resetPan?: boolean }) => void;
  onToggleControlMode: () => void;
  onToggleRotated: () => void;
  onToggleDragMode: () => void;
  onChangeFsPanel: (panel: "none" | "apps" | "keyboard") => void;
  onRefreshApps: () => void;
  onChangeFsHudHidden: (hidden: boolean) => void;
  onReconnect: () => void;
  onOpenApp: (appName: string) => void;
  onChangeCustomAppName: (text: string) => void;
  onChangeKeyboardText: (text: string) => void;
  onSendText: (mode: "type" | "paste") => void;
  onSendKeys: (keys: string[]) => void;
  onScrollDelta: (deltaY: number) => void;
  onSelectPointerMode: (mode: PointerMode) => void;
}) {
  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <View
        ref={fsRootRef}
        collapsable={false}
        style={[
          styles.fsRoot,
          {
            paddingTop: fsHudHidden ? Math.max(insets.top, 6) : Math.max(insets.top, 10),
            paddingBottom: keyboardVisible
              ? fsKeyboardPadding + 6
              : fsHudHidden
                ? Math.max(insets.bottom, 6)
                : Math.max(insets.bottom, 10),
          },
        ]}
      >
        {!fsHudHidden ? (
          <View style={styles.fsTopBar}>
            <View style={{ minWidth: 74, maxWidth: 132 }}>
              <Text style={styles.fsTitle} numberOfLines={1}>
                {activeTarget === "mac-node" ? "Mac" : "VPS"} · {activeDisplay?.name ?? strings.dockScreen} ·{" "}
                {fps} FPS
              </Text>
              <Text style={styles.fsSubTitle} numberOfLines={1}>
                {zoomScale % 1 === 0 ? `${zoomScale}x` : `${zoomScale.toFixed(1)}x`} ·{" "}
                {fsControlMode === "smart"
                  ? zoomScale > 1.02
                    ? strings.rdFsSubPan
                    : strings.rdFsSubPinch
                  : strings.rdFsSubTrackpad}
              </Text>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.fsBarPills}
            >
              {hasMultipleTargets ? (
                <MotionPressable
                  haptic="selection"
                  onPress={() => onSwitchTarget(activeTarget === "mac-node" ? "host" : "mac-node")}
                  style={[styles.fsPill, styles.fsPillActive]}
                  accessibilityLabel={strings.rdScreenSourceLabel}
                >
                  <MobileIcon name="monitor" size={12} color="#ECFDF5" />
                  <Text style={[styles.fsPillText, styles.fsPillTextActive]}>
                    {activeTarget === "mac-node" ? "Mac <-> VPS" : "VPS <-> Mac"}
                  </Text>
                </MotionPressable>
              ) : null}
              <MotionPressable
                haptic="selection"
                onPress={() => onApplyFsZoom(readingZoomLevel)}
                style={[
                  styles.fsPill,
                  Math.abs(zoomScale - readingZoomLevel) < 0.12 && zoomScale > 1.05 && styles.fsPillActive,
                ]}
                accessibilityLabel={strings.rdFsReadA11y}
              >
                <Text
                  style={[
                    styles.fsPillText,
                    Math.abs(zoomScale - readingZoomLevel) < 0.12 &&
                      zoomScale > 1.05 &&
                      styles.fsPillTextActive,
                  ]}
                >
                  {strings.rdFsReadBtn}
                </Text>
              </MotionPressable>
              {ZOOM_PRESETS.map((z) => {
                const isActive = Math.abs(zoomScale - z) < 0.15;
                return (
                  <MotionPressable
                    key={z}
                    haptic="selection"
                    accessibilityRole="button"
                    accessibilityLabel={`${z}x zoom`}
                    accessibilityState={{ selected: isActive }}
                    onPress={() => onApplyFsZoom(z, { resetPan: z === 1 })}
                    style={[styles.fsPill, isActive && styles.fsPillActive]}
                  >
                    <Text style={[styles.fsPillText, isActive && styles.fsPillTextActive]}>{z}x</Text>
                  </MotionPressable>
                );
              })}
              <MotionPressable
                haptic="selection"
                onPress={onToggleControlMode}
                style={[styles.fsPill, fsControlMode === "trackpad" && styles.fsPillActive]}
                accessibilityLabel={strings.rdTapModeLabel}
              >
                <MobileIcon
                  name="pointer"
                  size={12}
                  color={fsControlMode === "trackpad" ? "#ECFDF5" : "#D4D4D8"}
                />
                <Text style={[styles.fsPillText, fsControlMode === "trackpad" && styles.fsPillTextActive]}>
                  {fsControlMode === "trackpad" ? strings.rdFsTrackpadLabel : strings.rdFsTouchLabel}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="selection"
                onPress={onToggleRotated}
                style={[styles.fsPill, fsRotated && styles.fsPillActive]}
                accessibilityLabel={strings.rdFsRotateA11y}
              >
                <MobileIcon name="rotate-ccw" size={12} color={fsRotated ? "#ECFDF5" : "#D4D4D8"} />
                <Text style={[styles.fsPillText, fsRotated && styles.fsPillTextActive]}>
                  {strings.rdFsRotateBtn}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={dragMode ? strings.rdFsDragActive : strings.rdFsDrag}
                accessibilityState={{ selected: dragMode }}
                onPress={onToggleDragMode}
                style={[styles.fsPill, dragMode && styles.fsPillActive]}
              >
                <Text style={[styles.fsPillText, dragMode && styles.fsPillTextActive]}>
                  {dragMode ? strings.rdFsDragActive : strings.rdFsDrag}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={strings.rdAppsAction}
                accessibilityState={{ selected: fsPanel === "apps" }}
                onPress={() => {
                  const next = fsPanel === "apps" ? "none" : "apps";
                  onChangeFsPanel(next);
                  if (next === "apps") onRefreshApps();
                }}
                style={[styles.fsPill, fsPanel === "apps" && styles.fsPillActive]}
              >
                <Text style={[styles.fsPillText, fsPanel === "apps" && styles.fsPillTextActive]}>
                  {strings.rdAppsAction}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={strings.rdKeyboardAction}
                accessibilityState={{ selected: fsPanel === "keyboard" }}
                onPress={() => onChangeFsPanel(fsPanel === "keyboard" ? "none" : "keyboard")}
                style={[styles.fsPill, fsPanel === "keyboard" && styles.fsPillActive]}
              >
                <Text style={[styles.fsPillText, fsPanel === "keyboard" && styles.fsPillTextActive]}>
                  {strings.rdKeyboardAction}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                onPress={() => {
                  onChangeFsPanel("none");
                  onChangeFsHudHidden(true);
                }}
                style={styles.fsPill}
                accessibilityRole="button"
                accessibilityLabel={strings.rdFsHideA11y}
              >
                <Text style={styles.fsPillText}>{strings.rdFsHideBtn}</Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                accessibilityRole="button"
                accessibilityLabel={strings.close}
                onPress={onClose}
                style={styles.fsPill}
              >
                <MobileIcon name="x" size={13} color="#F4F4F5" />
                <Text style={styles.fsPillText}>{strings.close}</Text>
              </MotionPressable>
            </ScrollView>
          </View>
        ) : null}

        <View style={[styles.fsCanvas, { overflow: "hidden", position: "relative" }]}>
          <View
            style={[StyleSheet.absoluteFill, { justifyContent: "center", alignItems: "center" }]}
            onLayout={onFsLayout}
            {...fsCanvasPanHandlers}
          >
            {(frame || (activeCodec === "h264" && h264Meta)) &&
            fsBaseBox.renderW > 0 &&
            fsBaseBox.renderH > 0 ? (
              (() => {
                const zoomedW = Math.max(1, fsBaseBox.renderW * zoomScale);
                const zoomedH = Math.max(1, fsBaseBox.renderH * zoomScale);
                const fsCursorPoint = macNormToCanvasPoint(cursorPos.nx, cursorPos.ny);
                return (
                  <>
                    <View
                      pointerEvents="none"
                      accessibilityLabel={t("rdScreenPreviewA11y", { target: targetShortName })}
                      style={{
                        width: zoomedW,
                        height: zoomedH,
                        transform: [
                          { translateX: fsPanOffset.x },
                          { translateY: fsPanOffset.y },
                          ...(fsRotated ? [{ rotate: "90deg" as const }] : []),
                        ],
                      }}
                    >
                      {activeCodec === "h264" && visible ? (
                        <RemoteDesktopH264Surface
                          subscribePackets={subscribeH264Packets}
                          getBufferedGop={getBufferedH264Gop}
                          onUnsupported={onH264Unsupported}
                        />
                      ) : frame ? (
                        <Image
                          source={{ uri: `data:image/jpeg;base64,${frame.imageBase64}` }}
                          style={{ width: zoomedW, height: zoomedH }}
                          resizeMode="contain"
                        />
                      ) : null}
                    </View>
                    <View
                      pointerEvents="none"
                      style={[
                        styles.virtualCursorWrap,
                        {
                          left: fsCursorPoint.x - 3,
                          top: fsCursorPoint.y - 2,
                          transform: fsRotated ? [{ rotate: "90deg" as const }] : undefined,
                        },
                      ]}
                    >
                      <Svg width={20} height={22} viewBox="0 0 24 24" fill="none">
                        <Path
                          d="M4.5 2.5L4.5 19.2L9.2 14.8L13.1 21.4L15.7 20L11.8 13.4L18.2 13.4L4.5 2.5Z"
                          fill="#FFFFFF"
                          stroke="#0B0C10"
                          strokeWidth={1.8}
                          strokeLinejoin="round"
                        />
                      </Svg>
                    </View>
                    {fsTapRing ? (
                      <TapPulseRing
                        x={fsTapRing.x}
                        y={fsTapRing.y}
                        seq={fsTapRing.seq}
                        color={palette.emerald}
                      />
                    ) : null}
                  </>
                );
              })()
            ) : (
              <View pointerEvents="none" style={styles.miniMacPlaceholder}>
                <MobileIcon name="monitor" size={32} color="#93959D" />
                <Text style={styles.screenHintText}>
                  {isLinuxHostTarget ? strings.rdWaitingVpsFrame : strings.rdWaitingMacFrame}
                </Text>
              </View>
            )}
          </View>

          {!frame && !h264Meta && (errorText || streamState !== "connected") ? (
            <View
              pointerEvents="box-none"
              style={[
                StyleSheet.absoluteFill,
                { alignItems: "center", justifyContent: "center", paddingTop: 96 },
              ]}
            >
              <Pressable onPress={onReconnect} style={styles.fsPill}>
                <Text style={styles.fsPillText}>{strings.retry}</Text>
              </Pressable>
            </View>
          ) : null}

          {fsHudHidden ? (
            <Pressable
              hitSlop={10}
              onPress={() => onChangeFsHudHidden(false)}
              style={[styles.fsHudRestoreBtn, { top: 10, right: 12 }]}
              accessibilityLabel={strings.rdFsShowBarA11y}
            >
              <Text style={styles.fsPillText}>Bar · {zoomScale.toFixed(zoomScale % 1 === 0 ? 0 : 1)}x</Text>
            </Pressable>
          ) : null}
        </View>

        {fsPanel !== "none" ? (
          <MotionEntrance offsetY={16}>
            <View style={styles.fsDrawer}>
              {fsPanel === "apps" ? (
                <>
                  <View style={styles.remHeader}>
                    <Text style={styles.fsDrawerTitle}>
                      {t("rdAppsSheetTitle", { target: targetShortName })}
                    </Text>
                    <Pressable onPress={onRefreshApps} style={styles.fsPill}>
                      <Text style={styles.fsPillText}>
                        {loadingApps ? strings.loading : strings.settingsUsageRefresh}
                      </Text>
                    </Pressable>
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    style={styles.chipRow}
                  >
                    {(runningApps.length > 0
                      ? runningApps.map((a) => ({ name: a.name, active: a.active }))
                      : quickLaunchApps.map((name) => ({ name, active: false }))
                    ).map((item) => (
                      <Pressable
                        key={item.name}
                        onPress={() => onOpenApp(item.name)}
                        style={[styles.fsPill, { marginRight: 6 }, item.active && styles.fsPillActive]}
                      >
                        <Text style={[styles.fsPillText, item.active && styles.fsPillTextActive]}>
                          {item.name}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                  <View style={styles.inputRow}>
                    <TextInput
                      style={styles.fsInput}
                      placeholder={strings.rdFsOpenOtherAppPlaceholder}
                      placeholderTextColor="#868891"
                      value={customAppName}
                      onChangeText={onChangeCustomAppName}
                      onSubmitEditing={() => onOpenApp(customAppName)}
                    />
                    <Pressable
                      disabled={!customAppName.trim()}
                      style={[styles.fsPillActive, !customAppName.trim() && { opacity: 0.45 }]}
                      onPress={() => onOpenApp(customAppName)}
                    >
                      <Text style={styles.fsPillTextActive}>{strings.open}</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <View style={styles.inputRow}>
                    <TextInput
                      style={styles.fsInput}
                      placeholder={t("rdFsTypeOrPastePlaceholder", { target: targetShortName })}
                      placeholderTextColor="#868891"
                      value={keyboardText}
                      onChangeText={onChangeKeyboardText}
                      onSubmitEditing={() => onSendText("paste")}
                    />
                    <Pressable
                      disabled={!keyboardText.trim()}
                      style={[styles.fsPill, !keyboardText.trim() && { opacity: 0.45 }]}
                      onPress={() => onSendText("type")}
                    >
                      <Text style={styles.fsPillText}>{strings.rdTypeBtn}</Text>
                    </Pressable>
                    <Pressable
                      disabled={!keyboardText.trim()}
                      style={[styles.fsPillActive, !keyboardText.trim() && { opacity: 0.45 }]}
                      onPress={() => onSendText("paste")}
                    >
                      <Text style={styles.fsPillTextActive}>{strings.rdPasteBtn}</Text>
                    </Pressable>
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    style={styles.chipRow}
                  >
                    {stripHotkeys.map((item) => (
                      <Pressable
                        key={item.label}
                        style={[styles.fsPill, { marginRight: 6 }]}
                        onPress={() => onSendKeys(item.keys)}
                      >
                        <Text style={styles.fsPillText}>{item.label}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </>
              )}
            </View>
          </MotionEntrance>
        ) : null}

        {!keyboardVisible && !fsHudHidden ? (
          <View style={styles.fsBottomBar}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.fsBarPills}
            >
              <Pressable
                onPress={() => onScrollDelta(220)}
                style={styles.fsPill}
                accessibilityLabel={strings.rdPointerScrollUp}
              >
                <Text style={styles.fsPillText}>{strings.rdFsScrollUp}</Text>
              </Pressable>
              <Pressable
                onPress={() => onScrollDelta(-220)}
                style={styles.fsPill}
                accessibilityLabel={strings.rdPointerScrollDown}
              >
                <Text style={styles.fsPillText}>{strings.rdFsScrollDown}</Text>
              </Pressable>
              {zoomScale > 1.02 ? (
                <Pressable
                  onPress={() => onApplyFsZoom(1, { resetPan: true })}
                  style={styles.fsPill}
                  accessibilityLabel={strings.rdFsResetZoom}
                >
                  <Text style={styles.fsPillText}>{strings.rdFsResetZoom}</Text>
                </Pressable>
              ) : null}
              {pointerModes.map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => onSelectPointerMode(m.id)}
                  style={[styles.fsPill, pointerMode === m.id && styles.fsPillActive]}
                >
                  <Text style={[styles.fsPillText, pointerMode === m.id && styles.fsPillTextActive]}>
                    {m.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
