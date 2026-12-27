import type { RemoteDesktopTargetDescriptor } from "@sapbot/contracts";
import { Redirect, Stack } from "expo-router";
import { type ComponentRef, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { BiometricRemotePinButton } from "../src/components/BiometricRemotePinButton";
import { useMeasuredKeyboardPadding } from "../src/components/KeyboardSheetModal";
import { MobileIcon } from "../src/components/MobileIcons";
import { MotionPressable, triggerHaptic } from "../src/components/MobileMotion";
import { HorizonShell } from "../src/components/MobileShell";
import { AdminPinPromptSheet, DisplayPickerSheet } from "../src/components/remote-desktop/DisplayPickerSheet";
import { FullscreenDesktopModal } from "../src/components/remote-desktop/FullscreenDesktopModal";
import { QuickLaunchSheet } from "../src/components/remote-desktop/QuickLaunchSheet";
import { RemoteDesktopH264Surface } from "../src/components/remote-desktop/RemoteDesktopH264Surface";
import {
  RemoteKeyboardSheet,
  RemoteKeyboardToolbar,
} from "../src/components/remote-desktop/RemoteKeyboardToolbar";
import { TapPulseRing } from "../src/components/remote-desktop/TapPulseRing";
import {
  LINUX_QUICK_LAUNCH_APPS,
  LINUX_SHEET_HOTKEYS,
  LINUX_STRIP_HOTKEYS,
  MAC_SHEET_HOTKEYS,
  MAC_STRIP_HOTKEYS,
  type PointerMode,
  QUICK_LAUNCH_APPS,
} from "../src/constants/remoteHotkeys";
import { useHost } from "../src/context/HostContext";
import { useRemoteDesktopGestures } from "../src/hooks/useRemoteDesktopGestures";
import { useRemoteDesktopSession } from "../src/hooks/useRemoteDesktopSession";
import { useI18n } from "../src/i18n";
import { getPairedHostKey } from "../src/pairing";
import { createRemoteDesktopStyles } from "../src/styles/remoteDesktopStyles";
import { useHorizonPalette } from "../src/theme";

export default function RemoteDesktopScreen() {
  const { host } = useHost();
  return <RemoteDesktopWorkspace key={JSON.stringify([host ? getPairedHostKey(host) : null])} />;
}

function RemoteDesktopWorkspace() {
  const palette = useHorizonPalette();
  const { strings, t } = useI18n();
  const styles = useMemo(() => createRemoteDesktopStyles(palette), [palette]);
  const pointerModes = useMemo<Array<{ id: PointerMode; label: string }>>(
    () => [
      { id: "click", label: strings.rdPointerClick },
      { id: "double_click", label: strings.rdPointerDoubleClick },
      { id: "right_click", label: strings.rdPointerRightClick },
      { id: "move", label: strings.rdPointerMove },
      { id: "scroll_up", label: strings.rdPointerScrollUp },
      { id: "scroll_down", label: strings.rdPointerScrollDown },
    ],
    [
      strings.rdPointerClick,
      strings.rdPointerDoubleClick,
      strings.rdPointerMove,
      strings.rdPointerRightClick,
      strings.rdPointerScrollDown,
      strings.rdPointerScrollUp,
    ],
  );
  const insets = useSafeAreaInsets();
  const { booting, host, client, remoteDesktopAdminPin, setRemoteDesktopAdminPin } = useHost();

  const [pointerMode, setPointerMode] = useState<PointerMode>("click");
  const [dragMode, setDragMode] = useState(false);
  const [keyboardText, setKeyboardText] = useState("");
  const [clipboardText, setClipboardText] = useState("");
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const fsRootRef = useRef<ComponentRef<typeof View> | null>(null);
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const { keyboardVisible, keyboardPadding: fsKeyboardPadding } = useMeasuredKeyboardPadding(
    fsRootRef,
    fullscreenOpen,
  );
  const [fsHudHidden, setFsHudHidden] = useState(false);
  const [fsPanel, setFsPanel] = useState<"none" | "apps" | "keyboard">("none");

  const [keyboardSheetOpen, setKeyboardSheetOpen] = useState(false);
  const [displaySheetOpen, setDisplaySheetOpen] = useState(false);
  const [appsSheetOpen, setAppsSheetOpen] = useState(false);
  const [hotkeyStripOpen, setHotkeyStripOpen] = useState(false);
  const [viewLocked, setViewLocked] = useState(false);
  const [customAppName, setCustomAppName] = useState("");
  const [enableRdPin, setEnableRdPin] = useState("");
  const [enablingRd, setEnablingRd] = useState(false);

  const {
    status,
    macNodeStatus,
    session,
    frame,
    h264Meta,
    surfaceDimensions,
    activeCodec,
    streamStats,
    selectedDisplayId,
    selectedTarget,
    fps,
    streamState,
    errorText,
    setErrorText,
    ackNote,
    setAckNote,
    loading,
    runningApps,
    activeWindowTitle,
    loadingApps,
    adminPinPromptOpen,
    setAdminPinPromptOpen,
    adminPinDraft,
    setAdminPinDraft,
    adminPinPromptNote,
    loadAndConnect,
    subscribeH264Packets,
    getBufferedH264Gop,
    reportH264Unsupported,
    sendRdInput,
    handleSwitchDisplay,
    handleSwitchFps,
    handleSwitchTarget,
    refreshRunningApps,
    handleOpenApp,
    handleSubmitAdminPin,
    handleClearAdminPin,
    handleMacNodeKillSwitch,
  } = useRemoteDesktopSession({
    client,
    host,
    remoteDesktopAdminPin,
    setRemoteDesktopAdminPin,
    strings,
    t,
  });

  const activeDisplay = status?.displays.find((d) => d.id === selectedDisplayId) ?? status?.displays[0];

  const {
    tapRing,
    fsTapRing,
    frameBox,
    fsBaseBox,
    zoomScale,
    fsControlMode,
    setFsControlMode,
    fsRotated,
    setFsRotated,
    fsPanOffset,
    trackpadTouching,
    cursorPos,
    cursorNormRef,
    trackpadSizeRef,
    readingZoomLevel,
    applyFsZoom,
    macNormToCanvasPoint,
    handleLayout,
    handleFsLayout,
    triggerTapRing,
    dispatchPointer,
    trackpadResponder,
    fsCanvasResponder,
  } = useRemoteDesktopGestures({
    client,
    session,
    selectedDisplayId,
    activeDisplay,
    frame: surfaceDimensions,
    pointerMode,
    dragMode,
    viewLocked,
    scrollViewRef,
    sendRdInput,
  });

  const handleSendText = async (mode: "type" | "paste" = "type") => {
    if (!client || !keyboardText.trim()) return;
    await sendRdInput({
      type: "keyboard",
      sessionId: session?.id,
      action: mode,
      text: keyboardText,
    })
      .then(() => {
        setKeyboardText("");
      })
      .catch(() => {});
  };

  const handleSendKeys = async (keys: string[]) => {
    if (!client) return;
    await sendRdInput({
      type: "keyboard",
      sessionId: session?.id,
      action: "press_keys",
      keys,
    }).catch(() => {});
  };

  const handleClipboardGet = async () => {
    if (!client) return;
    const res = (await sendRdInput(
      {
        type: "clipboard",
        sessionId: session?.id,
        action: "get",
      },
      { preferHttp: true },
    ).catch(() => null)) as { data?: string } | null;
    if (res) {
      setClipboardText(res.data ?? "");
      setAckNote(
        activeTarget === "host" && status?.platform === "linux"
          ? strings.rdClipboardVpsLoaded
          : strings.rdClipboardMacLoaded,
      );
    }
  };

  const handleClipboardSet = async () => {
    if (!client) return;
    await sendRdInput({
      type: "clipboard",
      sessionId: session?.id,
      action: "set",
      text: clipboardText,
    }).catch(() => {});
  };

  if (!booting && (!host || !client)) {
    return <Redirect href="/" />;
  }

  if (!client) {
    return (
      <HorizonShell activeDock="desktop">
        <View style={styles.center}>
          <ActivityIndicator color={palette.accent} />
        </View>
      </HorizonShell>
    );
  }

  const availableTargets: RemoteDesktopTargetDescriptor[] = status?.availableTargets ?? [];
  const activeTarget: "host" | "mac-node" =
    status?.activeTarget ??
    (selectedTarget === "host"
      ? "host"
      : macNodeStatus?.connected && macNodeStatus.allowRemoteDesktopRelay
        ? "mac-node"
        : "host");
  const renderedTargets: RemoteDesktopTargetDescriptor[] = (() => {
    const base: RemoteDesktopTargetDescriptor[] =
      availableTargets.length > 0
        ? [...availableTargets]
        : host?.mode === "vps" || macNodeStatus !== null
          ? [
              {
                id: "host",
                label: status?.platform === "linux" ? "Linux VPS" : host?.name || "Host",
                platform: status?.platform ?? (host?.mode === "vps" ? "linux" : "darwin"),
                enabled: status?.enabled ?? false,
                available: status?.enabled ?? false,
              },
            ]
          : [];
    if ((host?.mode === "vps" || macNodeStatus !== null) && !base.some((tItem) => tItem.id === "mac-node")) {
      const macRelayReady = Boolean(macNodeStatus?.connected && macNodeStatus.allowRemoteDesktopRelay);
      base.push({
        id: "mac-node",
        label: macNodeStatus?.hostName || "Mac Node",
        platform: "darwin",
        enabled: macRelayReady,
        available: macRelayReady,
      });
    }
    return base;
  })();
  const hasMultipleTargets = renderedTargets.length > 1 || host?.mode === "vps" || macNodeStatus !== null;
  const hostTargetDesc = renderedTargets.find((tItem) => tItem.id === "host");
  const macTargetDesc = renderedTargets.find((tItem) => tItem.id === "mac-node");
  const isLinuxHostTarget =
    activeTarget === "host" && (status?.platform === "linux" || (host?.mode === "vps" && !status?.platform));
  const quickLaunchApps = isLinuxHostTarget ? LINUX_QUICK_LAUNCH_APPS : QUICK_LAUNCH_APPS;
  const stripHotkeys = isLinuxHostTarget ? LINUX_STRIP_HOTKEYS : MAC_STRIP_HOTKEYS;
  const sheetHotkeys = isLinuxHostTarget ? LINUX_SHEET_HOTKEYS : MAC_SHEET_HOTKEYS;
  const targetShortName = isLinuxHostTarget ? "VPS" : "Mac";
  const streamTitlePrefix =
    activeTarget === "mac-node"
      ? `${macNodeStatus?.hostName || macTargetDesc?.label || "Mac Node"} (Relay VPS)`
      : hostTargetDesc?.label || host?.name || "VPS Desktop";

  const streamLabel =
    streamState === "connected"
      ? strings.rdStreamActive
      : streamState === "connecting"
        ? strings.hostConnecting
        : strings.disconnected;

  const openAppFromSheetOrPanel = (name: string) => {
    void handleOpenApp(name, () => {
      setCustomAppName("");
      setAppsSheetOpen(false);
      setFsPanel("none");
    });
  };

  return (
    <HorizonShell activeDock="desktop">
      <Stack.Screen options={{ headerShown: false, gestureEnabled: !viewLocked }} />
      <ScrollView
        ref={scrollViewRef}
        style={styles.flex}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        scrollEnabled={!viewLocked && !trackpadTouching}
        bounces={!viewLocked}
      >
        {errorText ? (
          <View style={styles.errorBanner}>
            <Text style={[styles.errorText, { flex: 1 }]}>{errorText}</Text>
            {errorText.toLowerCase().includes("admin pin") ? (
              <Pressable onPress={() => setAdminPinPromptOpen(true)} style={styles.miniPill}>
                <Text style={styles.miniPillText}>{strings.rdEnterPin}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {ackNote ? <Text style={styles.ackText}>{ackNote}</Text> : null}

        {loading ? (
          <View style={styles.remViewCard}>
            <View style={styles.center}>
              <ActivityIndicator color={palette.emerald} size="large" />
              <Text style={styles.hintText}>
                {activeTarget === "host" ? strings.rdConnectingHostStream : strings.rdConnectingMacStream}
              </Text>
            </View>
          </View>
        ) : status && !status.enabled ? (
          <View style={styles.disabledCard}>
            <Text style={styles.disabledTitle}>
              {activeTarget === "host" && status.platform === "linux"
                ? strings.rdVpsDisabledTitle
                : strings.rdMacDisabledTitle}
            </Text>
            <Text style={styles.disabledDesc}>
              {activeTarget === "host" && status.platform === "linux"
                ? strings.rdVpsDisabledDesc
                : macNodeStatus && !macNodeStatus.connected
                  ? strings.rdMacNotConnectedDesc
                  : strings.rdMacDisabledDesc}
            </Text>
            {hasMultipleTargets ? (
              <View style={styles.wrapRow}>
                {renderedTargets.map((targetItem) => {
                  const isCurrent = targetItem.id === activeTarget;
                  const shortLabel =
                    targetItem.id === "mac-node"
                      ? `Mac (${targetItem.enabled ? targetItem.label : "Offline"})`
                      : `VPS (${targetItem.label})`;
                  return (
                    <Pressable
                      key={targetItem.id}
                      onPress={() => handleSwitchTarget(targetItem.id, activeTarget)}
                      style={[styles.chip, isCurrent && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, isCurrent && styles.chipTextActive]}>
                        {shortLabel}
                        {!targetItem.enabled ? ` · ${strings.inactive}` : ""}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            {client && !(activeTarget === "mac-node" && macNodeStatus && !macNodeStatus.connected) ? (
              <View style={{ gap: 10, width: "100%" }}>
                <BiometricRemotePinButton
                  disabled={enablingRd}
                  onUnlocked={(unlockedPin) => {
                    setEnableRdPin(unlockedPin);
                    setErrorText(null);
                  }}
                />
                <TextInput
                  style={[styles.input, { flex: 0, width: "100%" }]}
                  placeholder={
                    remoteDesktopAdminPin ? strings.rdPinPlaceholderStored : strings.rdPinPlaceholderRange
                  }
                  placeholderTextColor={palette.textSubtle}
                  value={enableRdPin}
                  onChangeText={setEnableRdPin}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={32}
                />
                <Pressable
                  disabled={enablingRd || (!enableRdPin.trim() && !remoteDesktopAdminPin.trim())}
                  style={[
                    styles.primaryBtn,
                    (enablingRd || (!enableRdPin.trim() && !remoteDesktopAdminPin.trim())) && {
                      opacity: 0.45,
                    },
                  ]}
                  onPress={() => {
                    const effectivePin = (enableRdPin.trim() || remoteDesktopAdminPin).trim();
                    if (!client || !effectivePin) return;
                    setEnablingRd(true);
                    setErrorText(null);
                    void client
                      .updateServerSettings({ remoteDesktopEnabled: true }, effectivePin)
                      .then(() => {
                        setRemoteDesktopAdminPin(effectivePin);
                        setEnableRdPin("");
                        setAckNote(strings.rdEnabledAck);
                        return loadAndConnect();
                      })
                      .catch((err) => {
                        setErrorText(err instanceof Error ? err.message : strings.rdEnableFailed);
                      })
                      .finally(() => setEnablingRd(false));
                  }}
                >
                  <Text style={styles.primaryBtnText}>
                    {enablingRd ? strings.settingsRdEnablingBtn : strings.settingsRdEnableBtn}
                  </Text>
                </Pressable>
              </View>
            ) : null}
            <Pressable style={styles.secondaryBtn} onPress={() => void loadAndConnect()}>
              <Text style={styles.secondaryBtnText}>{strings.rdCheckAgain}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* K2 · 05D RemViewCard */}
            <View style={styles.remViewCard}>
              <View style={styles.remHeader}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.remTitle} numberOfLines={1}>
                    {streamTitlePrefix} · {activeDisplay?.name ?? strings.rdMainDisplayFallback}
                  </Text>
                  <Text style={styles.remTelemetry}>
                    {activeCodec === "h264" ? strings.rdCodecH264Label : strings.rdCodecJpegLabel} ·{" "}
                    {streamStats.actualFps > 0 ? streamStats.actualFps : fps} FPS
                    {streamStats.kbps > 0 ? ` · ${streamStats.kbps} KB/s` : ""} · {streamLabel}
                    {surfaceDimensions ? ` · ${surfaceDimensions.width}×${surfaceDimensions.height}` : ""}
                    {activeTarget === "mac-node" && macNodeStatus?.connected
                      ? ` · Mode ${macNodeStatus.mode.toUpperCase()}`
                      : activeTarget === "host" && status?.platform === "linux"
                        ? ` · ${strings.rdVirtualVpsDisplayTag}`
                        : ""}
                  </Text>
                </View>
                {hasMultipleTargets ? (
                  <View style={styles.targetSwitchRow}>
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
                          onPress={() => handleSwitchTarget(targetItem.id, activeTarget)}
                          style={[styles.targetSwitchPill, isCurrent && styles.targetSwitchPillActive]}
                          accessibilityLabel={shortLabel}
                        >
                          <MobileIcon
                            name="monitor"
                            size={12}
                            color={isCurrent ? palette.emerald : palette.textSecondary}
                          />
                          <Text
                            style={[styles.targetSwitchText, isCurrent && styles.targetSwitchTextActive]}
                            numberOfLines={1}
                          >
                            {shortLabel}
                          </Text>
                        </MotionPressable>
                      );
                    })}
                  </View>
                ) : null}
                <View style={styles.remHeaderActions}>
                  {macNodeStatus?.connected && activeTarget === "mac-node" ? (
                    <MotionPressable
                      haptic="warning"
                      hitSlop={6}
                      onPress={() => handleMacNodeKillSwitch()}
                      style={[
                        styles.miniPill,
                        { borderColor: palette.rose, backgroundColor: "rgba(244,63,94,0.14)" },
                      ]}
                      accessibilityLabel="1-Tap Kill-Switch Mac Node"
                    >
                      <Text style={[styles.miniPillText, { color: palette.rose, fontWeight: "700" }]}>
                        {strings.rdKillNodeBtn}
                      </Text>
                    </MotionPressable>
                  ) : null}
                  <MotionPressable
                    haptic="light"
                    hitSlop={6}
                    onPress={() => {
                      setFullscreenOpen(true);
                      setFsPanel("none");
                      setFsHudHidden(false);
                    }}
                    style={styles.miniPill}
                    accessibilityLabel={strings.rdFullscreenA11y}
                  >
                    <MobileIcon name="monitor" size={12} color={palette.textSecondary} />
                    <Text style={styles.miniPillText}>{strings.rdFullscreenBtn}</Text>
                  </MotionPressable>
                  <MotionPressable
                    haptic="selection"
                    hitSlop={6}
                    onPress={() => setViewLocked((prev) => !prev)}
                    style={[styles.miniPill, viewLocked && styles.miniPillLocked]}
                    accessibilityLabel={viewLocked ? strings.rdUnlockScreenA11y : strings.rdLockScreenA11y}
                  >
                    <MobileIcon
                      name={viewLocked ? "lock" : "unlock"}
                      size={12}
                      color={viewLocked ? palette.emerald : palette.textSecondary}
                    />
                    <Text style={[styles.miniPillText, viewLocked && styles.miniPillTextLocked]}>
                      {viewLocked ? strings.rdLockedBtn : strings.rdLockBtn}
                    </Text>
                  </MotionPressable>
                  <MotionPressable
                    haptic="light"
                    hitSlop={6}
                    onPress={() => setDisplaySheetOpen(true)}
                    style={styles.miniPill}
                  >
                    <Text style={styles.miniPillText}>{strings.rdDisplayAndFpsBtn}</Text>
                  </MotionPressable>
                  <MotionPressable
                    haptic="light"
                    hitSlop={6}
                    onPress={() => setAdminPinPromptOpen(true)}
                    style={[styles.miniPill, remoteDesktopAdminPin ? styles.miniPillLocked : null]}
                    accessibilityLabel={strings.rdAdminPinSheetTitle}
                  >
                    <Text
                      style={[styles.miniPillText, remoteDesktopAdminPin ? styles.miniPillTextLocked : null]}
                    >
                      {remoteDesktopAdminPin ? strings.rdPinConfiguredBtn : strings.rdPinBtn}
                    </Text>
                  </MotionPressable>
                  <MotionPressable
                    haptic="light"
                    hitSlop={8}
                    accessibilityLabel={strings.rdReconnectStreamA11y}
                    onPress={() => void loadAndConnect()}
                    style={styles.miniPill}
                  >
                    <MobileIcon name="rotate-ccw" size={13} color={palette.textSecondary} />
                  </MotionPressable>
                </View>
              </View>

              <Pressable
                onLayout={handleLayout}
                accessibilityRole="button"
                accessibilityLabel={t("rdScreenPreviewA11y", { target: targetShortName })}
                onPress={(e) => {
                  const { locationX, locationY } = e.nativeEvent;
                  triggerHaptic("light");
                  triggerTapRing(locationX, locationY);
                  void dispatchPointer(locationX, locationY);
                }}
                style={styles.miniMac}
              >
                {activeCodec === "h264" && session && !fullscreenOpen ? (
                  <>
                    <View style={styles.screenImage} pointerEvents="none">
                      <RemoteDesktopH264Surface
                        subscribePackets={subscribeH264Packets}
                        getBufferedGop={getBufferedH264Gop}
                        onUnsupported={reportH264Unsupported}
                      />
                    </View>
                    {!h264Meta ? (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.miniMacPlaceholder,
                          { position: "absolute", inset: 0, backgroundColor: "rgba(7,8,11,0.85)" },
                        ]}
                      >
                        <MobileIcon name="monitor" size={26} color="#93959D" />
                        <Text style={styles.screenHintText}>
                          {isLinuxHostTarget ? strings.rdWaitingVpsFrame : strings.rdWaitingMacFrame}
                        </Text>
                      </View>
                    ) : null}
                  </>
                ) : frame ? (
                  <Image
                    source={{ uri: `data:image/jpeg;base64,${frame.imageBase64}` }}
                    style={styles.screenImage}
                    resizeMode="contain"
                  />
                ) : (
                  <View style={styles.miniMacPlaceholder}>
                    <MobileIcon name="monitor" size={26} color="#93959D" />
                    <Text style={styles.screenHintText}>
                      {isLinuxHostTarget ? strings.rdWaitingVpsFrame : strings.rdWaitingMacFrame}
                    </Text>
                    {errorText || streamState !== "connected" ? (
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation?.();
                          void loadAndConnect();
                        }}
                        style={styles.miniPill}
                      >
                        <Text style={styles.miniPillText}>{strings.retry}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                )}
                {(frame || h264Meta) && frameBox.renderW > 0 && frameBox.renderH > 0 ? (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.virtualCursorWrap,
                      {
                        left: frameBox.offsetX + cursorPos.nx * frameBox.renderW - 3,
                        top: frameBox.offsetY + cursorPos.ny * frameBox.renderH - 2,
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
                ) : null}
                {(frame || h264Meta) && tapRing ? (
                  <TapPulseRing x={tapRing.x} y={tapRing.y} seq={tapRing.seq} color={palette.emerald} />
                ) : null}
              </Pressable>
            </View>

            {/* K2 · 05D TrackpadCard */}
            <View style={[styles.trackpadCard, (viewLocked || dragMode) && styles.trackpadCardLocked]}>
              <View style={styles.trackpadTopRow}>
                <MotionPressable
                  haptic="selection"
                  hitSlop={8}
                  accessibilityLabel={dragMode ? strings.rdDragDisableA11y : strings.rdDragEnableA11y}
                  onPress={() => setDragMode((prev) => !prev)}
                  style={[styles.trackpadDragBtn, dragMode && styles.miniPillLocked]}
                >
                  <Text style={[styles.trackpadLockBadgeText, !dragMode && styles.miniPillText]}>
                    {dragMode ? strings.rdDragActiveBtn : strings.rdDragModeBtn}
                  </Text>
                </MotionPressable>
                {viewLocked ? (
                  <View style={styles.trackpadLockBadge}>
                    <MobileIcon name="lock" size={11} color={palette.emerald} />
                    <Text style={styles.trackpadLockBadgeText}>{strings.rdScreenLockedBadge}</Text>
                  </View>
                ) : null}
              </View>
              <View
                onLayout={(e) => {
                  trackpadSizeRef.current = {
                    width: e.nativeEvent.layout.width,
                    height: e.nativeEvent.layout.height,
                  };
                }}
                accessibilityLabel={t("rdTrackpadTitle", { target: targetShortName })}
                style={styles.trackpadPad}
                {...trackpadResponder.panHandlers}
              >
                <MobileIcon
                  name="pointer"
                  size={28}
                  color={viewLocked || dragMode ? palette.emerald : palette.textMuted}
                />
                <Text style={styles.trackpadTitle}>
                  {t("rdTrackpadTitle", {
                    target:
                      activeTarget === "mac-node"
                        ? (macNodeStatus?.hostName ?? "Mac")
                        : (host?.name ?? targetShortName),
                  })}
                </Text>
                <Text style={styles.trackpadSub}>
                  {dragMode
                    ? t("rdTrackpadSubDrag", { target: targetShortName })
                    : viewLocked
                      ? t("rdTrackpadSubLocked", { target: targetShortName })
                      : strings.rdTrackpadSubDefault}
                </Text>
              </View>
            </View>

            <RemoteKeyboardToolbar
              isLinuxHostTarget={isLinuxHostTarget}
              hotkeyStripOpen={hotkeyStripOpen}
              stripHotkeys={stripHotkeys}
              palette={palette}
              strings={strings}
              styles={styles}
              onOpenApps={() => {
                setAppsSheetOpen(true);
                void refreshRunningApps();
              }}
              onOpenKeyboard={() => setKeyboardSheetOpen(true)}
              onToggleHotkeyStrip={() => setHotkeyStripOpen((prev) => !prev)}
              onSendKeys={(keys) => void handleSendKeys(keys)}
            />
          </>
        )}
      </ScrollView>

      <DisplayPickerSheet
        visible={displaySheetOpen}
        hasMultipleTargets={hasMultipleTargets}
        renderedTargets={renderedTargets}
        activeTarget={activeTarget}
        pointerModes={pointerModes}
        pointerMode={pointerMode}
        status={status}
        selectedDisplayId={selectedDisplayId}
        fps={fps}
        strings={strings}
        styles={styles}
        onClose={() => setDisplaySheetOpen(false)}
        onSwitchTarget={(next) => handleSwitchTarget(next, activeTarget)}
        onSelectPointerMode={setPointerMode}
        onSwitchDisplay={(id) => void handleSwitchDisplay(id)}
        onSwitchFps={handleSwitchFps}
      />

      <QuickLaunchSheet
        visible={appsSheetOpen}
        targetShortName={targetShortName}
        isLinuxHostTarget={isLinuxHostTarget}
        activeWindowTitle={activeWindowTitle}
        loadingApps={loadingApps}
        runningApps={runningApps}
        quickLaunchApps={quickLaunchApps}
        customAppName={customAppName}
        keyboardVisible={keyboardVisible}
        palette={palette}
        strings={strings}
        styles={styles}
        t={t}
        onClose={() => setAppsSheetOpen(false)}
        onRefreshApps={() => void refreshRunningApps()}
        onOpenApp={openAppFromSheetOrPanel}
        onChangeCustomAppName={setCustomAppName}
      />

      <RemoteKeyboardSheet
        visible={keyboardSheetOpen}
        targetShortName={targetShortName}
        keyboardText={keyboardText}
        clipboardText={clipboardText}
        sheetHotkeys={sheetHotkeys}
        palette={palette}
        strings={strings}
        styles={styles}
        t={t}
        onClose={() => setKeyboardSheetOpen(false)}
        onChangeKeyboardText={setKeyboardText}
        onChangeClipboardText={setClipboardText}
        onSendText={(mode) => void handleSendText(mode)}
        onSendKeys={(keys) => void handleSendKeys(keys)}
        onClipboardGet={() => void handleClipboardGet()}
        onClipboardSet={() => void handleClipboardSet()}
      />

      <FullscreenDesktopModal
        visible={fullscreenOpen}
        fsRootRef={fsRootRef}
        insets={insets}
        keyboardVisible={keyboardVisible}
        fsKeyboardPadding={fsKeyboardPadding}
        fsHudHidden={fsHudHidden}
        activeTarget={activeTarget}
        activeDisplay={activeDisplay}
        fps={fps}
        zoomScale={zoomScale}
        fsControlMode={fsControlMode}
        fsRotated={fsRotated}
        hasMultipleTargets={hasMultipleTargets}
        readingZoomLevel={readingZoomLevel}
        dragMode={dragMode}
        fsPanel={fsPanel}
        frame={frame}
        h264Meta={h264Meta}
        activeCodec={activeCodec}
        subscribeH264Packets={subscribeH264Packets}
        getBufferedH264Gop={getBufferedH264Gop}
        onH264Unsupported={reportH264Unsupported}
        fsBaseBox={fsBaseBox}
        fsPanOffset={fsPanOffset}
        cursorPos={cursorPos}
        fsTapRing={fsTapRing}
        isLinuxHostTarget={isLinuxHostTarget}
        targetShortName={targetShortName}
        errorText={errorText}
        streamState={streamState}
        runningApps={runningApps}
        quickLaunchApps={quickLaunchApps}
        loadingApps={loadingApps}
        customAppName={customAppName}
        keyboardText={keyboardText}
        stripHotkeys={stripHotkeys}
        pointerModes={pointerModes}
        pointerMode={pointerMode}
        fsCanvasPanHandlers={fsCanvasResponder.panHandlers}
        palette={palette}
        strings={strings}
        styles={styles}
        t={t}
        macNormToCanvasPoint={macNormToCanvasPoint}
        onClose={() => setFullscreenOpen(false)}
        onFsLayout={handleFsLayout}
        onSwitchTarget={(next) => handleSwitchTarget(next, activeTarget)}
        onApplyFsZoom={applyFsZoom}
        onToggleControlMode={() => setFsControlMode((prev) => (prev === "smart" ? "trackpad" : "smart"))}
        onToggleRotated={() => setFsRotated((prev) => !prev)}
        onToggleDragMode={() => setDragMode((prev) => !prev)}
        onChangeFsPanel={setFsPanel}
        onRefreshApps={() => void refreshRunningApps()}
        onChangeFsHudHidden={setFsHudHidden}
        onReconnect={() => void loadAndConnect()}
        onOpenApp={openAppFromSheetOrPanel}
        onChangeCustomAppName={setCustomAppName}
        onChangeKeyboardText={setKeyboardText}
        onSendText={(mode) => void handleSendText(mode)}
        onSendKeys={(keys) => void handleSendKeys(keys)}
        onScrollDelta={(deltaY) =>
          void sendRdInput(
            {
              type: "mouse",
              sessionId: session?.id,
              displayId: selectedDisplayId,
              action: "scroll",
              nx: cursorNormRef.current.nx,
              ny: cursorNormRef.current.ny,
              deltaY,
            },
            { silent: true },
          ).catch(() => {})
        }
        onSelectPointerMode={setPointerMode}
      />

      <AdminPinPromptSheet
        visible={adminPinPromptOpen}
        adminPinPromptNote={adminPinPromptNote}
        adminPinDraft={adminPinDraft}
        hasStoredPin={Boolean(remoteDesktopAdminPin)}
        palette={palette}
        strings={strings}
        styles={styles}
        onClose={() => setAdminPinPromptOpen(false)}
        onChangeDraft={setAdminPinDraft}
        onClearPin={handleClearAdminPin}
        onSubmit={handleSubmitAdminPin}
      />
    </HorizonShell>
  );
}
