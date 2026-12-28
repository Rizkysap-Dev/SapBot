import type { RemoteDesktopInput } from "@sapbot/contracts";
import * as Clipboard from "expo-clipboard";
import { Redirect, Stack, useRouter } from "expo-router";
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Image,
  Keyboard,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOptionalAppPinLock } from "../src/components/AppPinLockGate";
import { useMeasuredKeyboardPadding } from "../src/components/KeyboardSheetModal";
import { MobileIcon, type MobileIconName } from "../src/components/MobileIcons";
import { QuickLaunchSheet } from "../src/components/remote-desktop/QuickLaunchSheet";
import { RemoteAskBar } from "../src/components/remote-desktop/RemoteAskBar";
import { RemoteDesktopH264Surface } from "../src/components/remote-desktop/RemoteDesktopH264Surface";
import { RemoteKeyboardToolbar } from "../src/components/remote-desktop/RemoteKeyboardToolbar";
import { RemoteOptionsSheet } from "../src/components/remote-desktop/RemoteOptionsSheet";
import { TapPulseRing } from "../src/components/remote-desktop/TapPulseRing";
import { LINUX_QUICK_LAUNCH_APPS, QUICK_LAUNCH_APPS } from "../src/constants/remoteHotkeys";
import { useHost } from "../src/context/HostContext";
import { useRemoteDesktopGestures } from "../src/hooks/useRemoteDesktopGestures";
import { type RemoteSession, useRemoteDesktopSession } from "../src/hooks/useRemoteDesktopSession";
import { useI18n } from "../src/i18n";
import { getPairedHostKey } from "../src/pairing";
import { RemoteInputQueue } from "../src/remote-desktop/inputQueue";
import { readStorageItem, writeStorageItem } from "../src/storage";
import { createRemoteDesktopStyles } from "../src/styles/remoteDesktopStyles";
import { useHorizonPalette } from "../src/theme";

const guideKey = "sapbot.remote.gestures.v1";
type Panel = "keyboard" | "apps" | "ask" | "more" | "guide" | null;

export default function RemoteDesktopScreen() {
  const { host, client, booting } = useHost();
  const lock = useOptionalAppPinLock();
  if (!booting && (!host || !client)) return <Redirect href="/" />;
  if (lock?.locked) return null;
  if (!host || !client) return <ActivityIndicator />;
  return <RemoteDesktopWorkspace key={getPairedHostKey(host)} />;
}

function RemoteDesktopWorkspace() {
  const { client, remoteDesktopAdminPin, requestAdminUnlock } = useHost();
  const { strings, t } = useI18n();
  const remote = useRemoteDesktopSession({ client, remoteDesktopAdminPin, requestAdminUnlock, strings, t });
  return (
    <RemoteCanvas
      key={JSON.stringify([remote.session?.id, remote.selectedDisplayId, remote.selectedTarget])}
      remote={remote}
    />
  );
}

function RemoteCanvas({ remote }: { remote: RemoteSession }) {
  const router = useRouter();
  const { host, pendingAdminPinChallenge } = useHost();
  const { strings, t } = useI18n();
  const palette = useHorizonPalette();
  const styles = useMemo(() => createRemoteDesktopStyles(palette), [palette]);
  const insets = useSafeAreaInsets();
  const root = useRef<ComponentRef<typeof View>>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [hidden, setHidden] = useState(false);
  const [rotated, setRotated] = useState(false);
  const [trackpad, setTrackpad] = useState(false);
  const [customApp, setCustomApp] = useState("");
  const [note, setNote] = useState("");
  const [queue] = useState(() => new RemoteInputQueue());
  const [screenReader, setScreenReader] = useState(false);
  const autoHide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const {
    status,
    session,
    frame,
    streamState,
    loading,
    macNodeStatus,
    selectedDisplayId,
    activeTarget: active,
  } = remote;
  const hostIsVps =
    (status?.availableTargets?.find((item) => item.id === "host")?.platform ??
      (active === "host" ? status?.platform : undefined)) === "linux" || host?.mode === "vps";
  const target = active === "host" && hostIsVps ? "VPS" : "Mac";
  const macConnected = !!(macNodeStatus?.connected && macNodeStatus.allowRemoteDesktopRelay);
  const connected = !!session && streamState === "connected" && !loading && !!status?.enabled;
  const ready =
    connected && !remote.switchingDisplay && !!remote.surfaceDimensions && !pendingAdminPinChallenge;
  const editing = panel === "keyboard" || panel === "ask";
  const { keyboardPadding, keyboardVisible } = useMeasuredKeyboardPadding(root, editing);
  const close = useCallback(() => {
    Keyboard.dismiss();
    setPanel(null);
  }, []);
  useEffect(() => {
    if (!ready) {
      setHidden(false);
      setPanel(null);
    }
    return () => queue.clear();
  }, [ready, queue]);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void readStorageItem(guideKey).then((seen) => {
      if (!cancelled && !seen) setPanel((prev) => prev ?? "guide");
    });
    return () => {
      cancelled = true;
    };
  }, [ready]);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader);
    const sub = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReader);
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (ready && remote.errorText) setNote(remote.errorText);
  }, [ready, remote.errorText]);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(""), 3200);
    return () => clearTimeout(timer);
  }, [note]);
  useEffect(() => {
    if (!ready || panel || screenReader || hidden) return;
    autoHide.current = setTimeout(() => setHidden(true), 7000);
    return () => clearTimeout(autoHide.current);
  }, [panel, ready, hidden, screenReader]);
  const activity = () => {
    clearTimeout(autoHide.current);
    if (!panel && !hidden && !screenReader) autoHide.current = setTimeout(() => setHidden(true), 7000);
  };

  const send = (input: RemoteDesktopInput) => {
    if (!session || !ready) return;
    const payload = {
      ...input,
      sessionId: session.id,
      target: active,
      ...(input.type === "mouse" ? { displayId: selectedDisplayId } : {}),
    };
    void queue.enqueue(
      async () => {
        await remote.sendRdInput(payload);
      },
      () => setNote(strings.rdFailedSendInput),
    );
  };
  const copy = (action: "get" | "set" | "paste") => {
    if (!session || !ready) return;
    if (action !== "paste") close();
    const scope = { sessionId: session.id, target: active };
    void queue.enqueue(
      async (current) => {
        if (action === "get") {
          const result = await remote.sendRdInput(
            { ...scope, type: "clipboard", action },
            { preferHttp: true },
          );
          if (!current()) return;
          if (!result?.ok) return setNote(strings.rdClipboardFailed);
          if (!result.data) return setNote(strings.rdClipboardEmpty);
          if (!(await Clipboard.setStringAsync(result.data))) return setNote(strings.rdClipboardFailed);
        } else {
          const text = await Clipboard.getStringAsync();
          if (!current()) return;
          if (!text) return setNote(strings.rdClipboardEmpty);
          if (text.length > (action === "paste" ? 10_000 : 100_000))
            return setNote(strings.rdClipboardFailed);
          if (action === "paste") {
            await remote.sendRdInput({ ...scope, type: "keyboard", action, text });
            return;
          }
          const result = await remote.sendRdInput(
            { ...scope, type: "clipboard", action, text },
            { preferHttp: true },
          );
          if (!result?.ok) return setNote(strings.rdClipboardFailed);
        }
        if (current()) setNote(strings.rdClipboardDone);
      },
      () => setNote(strings.rdClipboardFailed),
    );
  };
  const gestures = useRemoteDesktopGestures({
    dimensions: remote.surfaceDimensions,
    rotated,
    trackpad,
    enabled: ready,
    send,
    onActivity: activity,
  });
  const { layout, cursor } = gestures;
  const exit = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const icon = (name: MobileIconName, label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} style={styles.icon} onPress={onPress}>
      <MobileIcon name={name} color={palette.text} size={20} />
    </Pressable>
  );
  const segment = (id: "host" | "mac-node", name: string) => {
    const selected = id === active;
    const online = selected
      ? connected
      : (status?.availableTargets?.find((item) => item.id === id)?.available ??
        (id === "mac-node" ? macConnected : !!status));
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected, disabled: loading }}
        accessibilityLabel={`${name}, ${online ? strings.rdOnline : strings.rdOffline}`}
        style={[styles.target, selected && styles.selected]}
        disabled={loading}
        onPress={() => remote.handleSwitchTarget(id, active)}
      >
        <View
          style={[
            styles.dot,
            {
              backgroundColor: online ? palette.emeraldSolid : "transparent",
              borderWidth: online ? 0 : 1,
              borderColor: selected ? palette.onAccent : palette.text,
            },
          ]}
        />
        <Text style={[styles.chipText, selected && styles.selectedText]}>{name}</Text>
      </Pressable>
    );
  };
  const tool = (
    name: MobileIconName | "more",
    label: string,
    onPress: () => void,
    description = label,
    selected = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description}
      accessibilityState={{ selected }}
      style={[styles.tool, selected && { backgroundColor: palette.accentSurface }]}
      onPress={onPress}
    >
      {name === "more" ? (
        <Text style={[styles.chipText, { fontSize: 18, lineHeight: 20 }]}>⋯</Text>
      ) : (
        <MobileIcon name={name} size={20} color={palette.text} />
      )}
      <Text numberOfLines={1} adjustsFontSizeToFit style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
  const hideBars = hidden && ready && !panel;
  const liveLabel = `${strings.rdStreamActive} · ${remote.streamStats.actualFps || remote.fps} FPS`;
  return (
    <View
      ref={root}
      style={[
        styles.screen,
        {
          paddingTop: insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
          paddingBottom: keyboardVisible ? keyboardPadding : insets.bottom,
        },
      ]}
    >
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
      {!hideBars && (
        <View style={styles.bar}>
          {icon("chevron-left", strings.close, exit)}
          <View style={styles.segment}>
            {segment("host", hostIsVps ? "VPS" : "Mac")}
            {hostIsVps && segment("mac-node", "Mac")}
          </View>
          <View style={styles.live}>
            <Text adjustsFontSizeToFit numberOfLines={1} style={styles.liveText}>
              {connected
                ? liveLabel
                : loading || streamState === "connecting"
                  ? strings.loading
                  : strings.rdOffline}
            </Text>
          </View>
          {icon("rotate-ccw", strings.rdFsRotateA11y, () => setRotated((value) => !value))}
          {icon("eye-off", strings.rdFsHideA11y, () => {
            if (ready) {
              close();
              setHidden(true);
            }
          })}
        </View>
      )}
      <View
        style={styles.canvas}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          gestures.setSize({ width, height });
        }}
      >
        {connected && remote.surfaceDimensions ? (
          <>
            <View
              pointerEvents="none"
              style={{
                width: layout.width,
                height: layout.height,
                transform: [
                  { translateX: layout.pan.x },
                  { translateY: layout.pan.y },
                  { rotate: rotated ? "90deg" : "0deg" },
                ],
              }}
            >
              {remote.activeCodec === "h264" ? (
                <RemoteDesktopH264Surface
                  subscribePackets={remote.subscribeH264Packets}
                  getBufferedGop={remote.getBufferedH264Gop}
                  onUnsupported={remote.reportH264Unsupported}
                />
              ) : (
                frame && (
                  <Image
                    source={{ uri: `data:image/jpeg;base64,${frame.imageBase64}` }}
                    style={{ width: "100%", height: "100%" }}
                    resizeMode="contain"
                  />
                )
              )}
            </View>
            <View pointerEvents="none" style={[styles.cursor, { left: cursor.x - 8, top: cursor.y - 8 }]} />
            {gestures.pulse > 0 && (
              <TapPulseRing x={cursor.x} y={cursor.y} seq={gestures.pulse} color={palette.skySolid} />
            )}
            <View
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: 0,
                right: 0,
                ...(Platform.OS === "web" ? { touchAction: "none" } : {}),
              }}
              accessibilityLabel={t("rdScreenPreviewA11y", { target })}
              {...gestures.responder}
            />
          </>
        ) : (
          <View style={styles.center}>
            {loading || streamState === "connecting" || (connected && !remote.errorText) ? (
              <>
                <ActivityIndicator color={palette.accent} />
                <Text style={styles.hintText}>
                  {target === "VPS" ? strings.rdWaitingVpsFrame : strings.rdWaitingMacFrame}
                </Text>
              </>
            ) : (
              <>
                {status && !status.enabled && (
                  <>
                    <Text style={styles.modalTitle}>
                      {target === "VPS" ? strings.rdVpsDisabledTitle : strings.rdMacDisabledTitle}
                    </Text>
                    <Text style={styles.hintText}>
                      {target === "VPS"
                        ? strings.rdVpsDisabledDesc
                        : active === "mac-node"
                          ? macConnected
                            ? strings.rdMacNodeEnable
                            : strings.rdMacNotConnectedDesc
                          : strings.rdMacDisabledDesc}
                    </Text>
                    {active === "host" && (
                      <Pressable
                        accessibilityRole="button"
                        style={styles.primaryBtn}
                        onPress={() => void remote.enableRemoteDesktop()}
                      >
                        <Text style={styles.primaryBtnText}>{strings.settingsRdEnableBtn}</Text>
                      </Pressable>
                    )}
                  </>
                )}
                {!!remote.errorText && (
                  <Text accessibilityRole="alert" style={styles.hintText}>
                    {remote.errorText}
                  </Text>
                )}
                <Pressable
                  accessibilityRole="button"
                  style={styles.chip}
                  onPress={() => void remote.loadAndConnect()}
                >
                  <Text style={styles.chipText}>{strings.rdCheckAgain}</Text>
                </Pressable>
              </>
            )}
          </View>
        )}
        {remote.switchingDisplay && (
          <ActivityIndicator style={{ position: "absolute" }} color={palette.accent} />
        )}
        {hideBars && (
          <View style={styles.restore}>
            {icon("sliders", strings.rdFsShowBarA11y, () => setHidden(false))}
          </View>
        )}
      </View>
      {!!note && (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {note}
        </Text>
      )}
      {ready &&
        !hideBars &&
        (panel === "keyboard" ? (
          <RemoteKeyboardToolbar
            target={target}
            styles={styles}
            send={send}
            paste={() => copy("paste")}
            close={close}
          />
        ) : panel === "ask" ? (
          <RemoteAskBar
            target={target}
            styles={styles}
            close={close}
            onSent={(message) => {
              close();
              setNote(message);
            }}
          />
        ) : (
          <View style={styles.bar}>
            {tool("keyboard", strings.rdKeyboardAction, () => setPanel("keyboard"))}
            {tool(
              "pointer",
              trackpad ? strings.rdFsTrackpadLabel : strings.rdFsTouchLabel,
              () => setTrackpad((value) => !value),
              t("rdPointerToggle", { mode: trackpad ? strings.rdFsTouchLabel : strings.rdFsTrackpadLabel }),
              trackpad,
            )}
            {tool("layers", strings.rdAppsAction, () => {
              setPanel("apps");
              void remote.refreshRunningApps();
            })}
            {tool("message-square", strings.rdAsk, () => setPanel("ask"))}
            {tool("more", strings.rdMore, () => setPanel("more"))}
          </View>
        ))}
      {ready && panel === "apps" && (
        <QuickLaunchSheet
          visible
          targetShortName={target}
          isLinuxHostTarget={target === "VPS"}
          activeWindowTitle={remote.activeWindowTitle}
          loadingApps={remote.loadingApps}
          runningApps={remote.runningApps}
          quickLaunchApps={target === "VPS" ? LINUX_QUICK_LAUNCH_APPS : QUICK_LAUNCH_APPS}
          customAppName={customApp}
          palette={palette}
          strings={strings}
          styles={styles}
          t={t}
          onClose={close}
          onRefreshApps={() => void remote.refreshRunningApps()}
          onOpenApp={(app) => void remote.handleOpenApp(app, close)}
          onChangeCustomAppName={setCustomApp}
        />
      )}
      {ready && (panel === "more" || panel === "guide") && (
        <RemoteOptionsSheet
          remote={remote}
          target={target}
          styles={styles}
          zoom={gestures.zoom}
          setZoom={gestures.setZoom}
          copy={copy}
          shortcut={(keys) => send({ type: "keyboard", action: "press_keys", keys })}
          guide={panel === "guide"}
          showGuide={() => setPanel("guide")}
          close={() => {
            if (panel === "guide") void writeStorageItem(guideKey, "1").catch(() => {});
            close();
          }}
        />
      )}
    </View>
  );
}
