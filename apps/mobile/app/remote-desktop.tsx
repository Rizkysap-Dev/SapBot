import type {
  MacNodeStatus,
  RemoteDesktopFrame,
  RemoteDesktopInput,
  RemoteDesktopSession,
  RemoteDesktopStatus,
  RemoteDesktopTarget,
  RemoteDesktopTargetDescriptor,
} from "@sapbot/contracts";
import { Redirect, Stack } from "expo-router";
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  type LayoutChangeEvent,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { KeyboardSheetModal, useMeasuredKeyboardPadding } from "../src/components/KeyboardSheetModal";
import { MobileIcon } from "../src/components/MobileIcons";
import { MotionEntrance, MotionPressable, triggerHaptic } from "../src/components/MobileMotion";
import { HorizonShell } from "../src/components/MobileShell";
import { useHost } from "../src/context/HostContext";
import { useI18n } from "../src/i18n";
import { type HorizonPalette, useHorizonPalette } from "../src/theme";

function TapPulseRing({ x, y, seq, color }: { x: number; y: number; seq: number; color: string }) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(0.45);
  const opacity = useSharedValue(0.95);

  useEffect(() => {
    if (reduced) {
      scale.value = 1;
      opacity.value = 0.85;
      opacity.value = withTiming(0, { duration: 220 });
      return;
    }
    scale.value = 0.45;
    opacity.value = 0.95;
    scale.value = withTiming(1.9, { duration: 300, easing: Easing.out(Easing.cubic) });
    opacity.value = withTiming(0, { duration: 300, easing: Easing.out(Easing.quad) });
  }, [opacity, reduced, scale, seq]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: x - 14,
          top: y - 14,
          width: 28,
          height: 28,
          borderRadius: 99,
          borderWidth: 2,
          borderColor: color,
        },
        animStyle,
      ]}
    />
  );
}

type PointerMode = "click" | "double_click" | "right_click" | "move" | "scroll_up" | "scroll_down";

interface RunningMacApp {
  name: string;
  bundleId: string | null;
  active: boolean;
}

const QUICK_LAUNCH_APPS = ["Finder", "Safari", "Google Chrome", "Terminal", "Visual Studio Code", "Notes"];
const LINUX_QUICK_LAUNCH_APPS = ["Chromium", "Terminal"];

const MAC_STRIP_HOTKEYS = [
  { label: "Cmd+Tab", keys: ["command", "tab"] },
  { label: "Cmd+`", keys: ["command", "grave"] },
  { label: "Mission Ctrl", keys: ["control", "up"] },
  { label: "Cmd+Space", keys: ["command", "space"] },
  { label: "Cmd+W", keys: ["command", "w"] },
  { label: "←", keys: ["left"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "→", keys: ["right"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Return", keys: ["return"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Cmd+V", keys: ["command", "v"] },
];

const LINUX_STRIP_HOTKEYS = [
  { label: "Alt+Tab", keys: ["alt", "tab"] },
  { label: "Ctrl+W", keys: ["control", "w"] },
  { label: "Ctrl+T", keys: ["control", "t"] },
  { label: "Ctrl+L", keys: ["control", "l"] },
  { label: "Ctrl+A", keys: ["control", "a"] },
  { label: "←", keys: ["left"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "→", keys: ["right"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Return", keys: ["return"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Ctrl+V", keys: ["control", "v"] },
];

const MAC_SHEET_HOTKEYS = [
  { label: "←", keys: ["left"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "→", keys: ["right"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Return", keys: ["return"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Cmd+Tab", keys: ["command", "tab"] },
  { label: "Cmd+`", keys: ["command", "grave"] },
  { label: "Ctrl+↑", keys: ["control", "up"] },
  { label: "Cmd+Space", keys: ["command", "space"] },
  { label: "Cmd+A", keys: ["command", "a"] },
  { label: "Cmd+C", keys: ["command", "c"] },
  { label: "Cmd+V", keys: ["command", "v"] },
  { label: "Cmd+Z", keys: ["command", "z"] },
  { label: "Cmd+W", keys: ["command", "w"] },
  { label: "Cmd+Q", keys: ["command", "q"] },
];

const LINUX_SHEET_HOTKEYS = [
  { label: "←", keys: ["left"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "→", keys: ["right"] },
  { label: "Backspace", keys: ["backspace"] },
  { label: "Tab", keys: ["tab"] },
  { label: "Return", keys: ["return"] },
  { label: "Esc", keys: ["escape"] },
  { label: "Alt+Tab", keys: ["alt", "tab"] },
  { label: "Ctrl+L", keys: ["control", "l"] },
  { label: "Ctrl+T", keys: ["control", "t"] },
  { label: "Ctrl+Shift+T", keys: ["control", "shift", "t"] },
  { label: "Ctrl+A", keys: ["control", "a"] },
  { label: "Ctrl+C", keys: ["control", "c"] },
  { label: "Ctrl+V", keys: ["control", "v"] },
  { label: "Ctrl+Z", keys: ["control", "z"] },
  { label: "Ctrl+W", keys: ["control", "w"] },
  { label: "Alt+F4", keys: ["alt", "F4"] },
];

const ZOOM_PRESETS = [1, 2, 3, 4] as const;
const MAX_FS_ZOOM = 5;

export default function RemoteDesktopScreen() {
  const palette = useHorizonPalette();
  const { strings, t } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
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
  const [tapRing, setTapRing] = useState<{ x: number; y: number; seq: number } | null>(null);
  const [fsTapRing, setFsTapRing] = useState<{ x: number; y: number; seq: number } | null>(null);
  const tapSeqRef = useRef(0);
  const [status, setStatus] = useState<RemoteDesktopStatus | null>(null);
  const [macNodeStatus, setMacNodeStatus] = useState<MacNodeStatus | null>(null);
  const [session, setSession] = useState<RemoteDesktopSession | null>(null);
  const [frame, setFrame] = useState<RemoteDesktopFrame | null>(null);
  const [selectedDisplayId, setSelectedDisplayId] = useState<string | undefined>(undefined);
  const [selectedTarget, setSelectedTarget] = useState<RemoteDesktopTarget>("auto");
  const [fps, setFps] = useState<number>(4);
  const selectedDisplayIdRef = useRef<string | undefined>(selectedDisplayId);
  const selectedTargetRef = useRef<RemoteDesktopTarget>(selectedTarget);
  const fpsRef = useRef<number>(fps);
  const [pointerMode, setPointerMode] = useState<PointerMode>("click");
  const [dragMode, setDragMode] = useState(false);
  const dragModeRef = useRef(false);
  dragModeRef.current = dragMode;
  const dragButtonDownRef = useRef(false);

  const [streamState, setStreamState] = useState<string>("idle");
  const streamStateRef = useRef(streamState);
  streamStateRef.current = streamState;
  const [errorText, setErrorText] = useState<string | null>(null);
  const [ackNote, setAckNote] = useState<string | null>(null);
  const [keyboardText, setKeyboardText] = useState("");
  const [clipboardText, setClipboardText] = useState("");
  const [loading, setLoading] = useState(true);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [fsViewport, setFsViewport] = useState({ width: 0, height: 0 });
  const fsViewportRef = useRef(fsViewport);
  fsViewportRef.current = fsViewport;
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const fsRootRef = useRef<ComponentRef<typeof View> | null>(null);
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const { keyboardVisible, keyboardPadding: fsKeyboardPadding } = useMeasuredKeyboardPadding(
    fsRootRef,
    fullscreenOpen,
  );
  const [zoomScale, setZoomScale] = useState<number>(1);
  const zoomScaleRef = useRef(zoomScale);
  zoomScaleRef.current = zoomScale;
  const [fsControlMode, setFsControlMode] = useState<"smart" | "trackpad">("smart");
  const fsControlModeRef = useRef(fsControlMode);
  fsControlModeRef.current = fsControlMode;
  const [fsRotated, setFsRotated] = useState(false);
  const fsRotatedRef = useRef(fsRotated);
  fsRotatedRef.current = fsRotated;
  const [fsHudHidden, setFsHudHidden] = useState(false);
  const [fsPanel, setFsPanel] = useState<"none" | "apps" | "keyboard">("none");

  const [keyboardSheetOpen, setKeyboardSheetOpen] = useState(false);
  const [displaySheetOpen, setDisplaySheetOpen] = useState(false);
  const [appsSheetOpen, setAppsSheetOpen] = useState(false);
  const [hotkeyStripOpen, setHotkeyStripOpen] = useState(false);
  const [viewLocked, setViewLocked] = useState(false);
  const viewLockedRef = useRef(viewLocked);
  viewLockedRef.current = viewLocked;
  const [trackpadTouching, setTrackpadTouching] = useState(false);
  const [cursorPos, setCursorPos] = useState({ nx: 0.5, ny: 0.5 });

  const [runningApps, setRunningApps] = useState<RunningMacApp[]>([]);
  const [activeWindowTitle, setActiveWindowTitle] = useState<string | null>(null);
  const [loadingApps, setLoadingApps] = useState(false);
  const [customAppName, setCustomAppName] = useState("");

  const adminPinRef = useRef(remoteDesktopAdminPin);
  adminPinRef.current = remoteDesktopAdminPin;
  const [adminPinPromptOpen, setAdminPinPromptOpen] = useState(false);
  const [adminPinDraft, setAdminPinDraft] = useState("");
  const [adminPinPromptNote, setAdminPinPromptNote] = useState<string | null>(null);
  const [enableRdPin, setEnableRdPin] = useState("");
  const [enablingRd, setEnablingRd] = useState(false);

  const cursorNormRef = useRef({ nx: 0.5, ny: 0.5 });
  const dragStartCursorRef = useRef({ nx: 0.5, ny: 0.5 });
  const multiTouchRef = useRef(false);
  const lastMoveSentAtRef = useRef(0);
  const lastTapAtRef = useRef(0);
  const trackpadSizeRef = useRef({ width: 320, height: 190 });
  const fsPanOffsetRef = useRef({ x: 0, y: 0 });
  const [fsPanOffset, setFsPanOffset] = useState({ x: 0, y: 0 });
  const fsDragStartOffsetRef = useRef({ x: 0, y: 0 });
  const fsDragStartNormRef = useRef({ nx: 0.5, ny: 0.5 });
  const fsMultiTouchRef = useRef(false);
  const fsPinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
    startMidX: number;
    startMidY: number;
    startPan: { x: number; y: number };
  }>({
    active: false,
    startDist: 1,
    startZoom: 1,
    startMidX: 0,
    startMidY: 0,
    startPan: { x: 0, y: 0 },
  });

  const sessionIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const connectSeqRef = useRef(0);
  const pendingFrameRef = useRef<RemoteDesktopFrame | null>(null);
  const frameRafRef = useRef<number | null>(null);
  const frameFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoReconnectAtRef = useRef(0);
  const socketRef = useRef<{
    updateParams: (params: { displayId?: string; fps?: number; maxWidth?: number }) => void;
    sendInput: (payload: RemoteDesktopInput | Record<string, unknown>) => boolean;
    close: () => void;
  } | null>(null);

  const flushPendingFrame = useCallback(() => {
    if (frameRafRef.current !== null) {
      cancelAnimationFrame(frameRafRef.current);
      frameRafRef.current = null;
    }
    if (frameFallbackTimerRef.current !== null) {
      clearTimeout(frameFallbackTimerRef.current);
      frameFallbackTimerRef.current = null;
    }
    if (!mountedRef.current) return;
    const latest = pendingFrameRef.current;
    pendingFrameRef.current = null;
    if (latest) {
      setFrame(latest);
      setErrorText(null);
    }
  }, []);

  const scheduleFrameFlush = useCallback(
    (nextFrame: RemoteDesktopFrame) => {
      pendingFrameRef.current = nextFrame;
      if (frameRafRef.current !== null || frameFallbackTimerRef.current !== null) return;
      frameRafRef.current = requestAnimationFrame(flushPendingFrame);
      // Fallback for mobile Low Power / Battery Saver modes that throttle requestAnimationFrame
      frameFallbackTimerRef.current = setTimeout(flushPendingFrame, 64);
    },
    [flushPendingFrame],
  );

  const loadAndConnect = useCallback(
    async (overrideTarget?: RemoteDesktopTarget): Promise<boolean> => {
      const seq = ++connectSeqRef.current;
      if (!client) {
        setLoading(false);
        return false;
      }
      const targetToUse = typeof overrideTarget === "string" ? overrideTarget : selectedTargetRef.current;
      setLoading(true);
      setErrorText(null);
      const activePin = adminPinRef.current.trim() || undefined;

      try {
        const [nextStatus, nextMacNode] = await Promise.all([
          client.getRemoteDesktopStatus(activePin, targetToUse),
          client.getMacNodeStatus().catch(() => null),
        ]);
        if (!mountedRef.current || connectSeqRef.current !== seq) return true;
        const resolvedTarget =
          nextStatus.activeTarget ??
          (targetToUse === "host"
            ? "host"
            : nextMacNode?.connected && nextMacNode.allowRemoteDesktopRelay
              ? "mac-node"
              : "host");
        setStatus(nextStatus);
        setMacNodeStatus(nextMacNode);
        if (!nextStatus.enabled) {
          setLoading(false);
          return true;
        }

        const displayStillValid = nextStatus.displays.some((d) => d.id === selectedDisplayIdRef.current);
        const initialDisplayId = displayStillValid
          ? selectedDisplayIdRef.current
          : (nextStatus.displays.find((d) => d.isPrimary)?.id ?? nextStatus.displays[0]?.id);
        selectedDisplayIdRef.current = initialDisplayId;
        setSelectedDisplayId(initialDisplayId);

        const prevSessionId = sessionIdRef.current;
        if (prevSessionId) {
          sessionIdRef.current = null;
          await client.closeRemoteDesktopSession(prevSessionId, activePin).catch(() => {});
          if (!mountedRef.current || connectSeqRef.current !== seq) return true;
        }

        const created = await client.createRemoteDesktopSession(
          {
            clientName: "SapBot Mobile",
            displayId: initialDisplayId,
            fps: fpsRef.current,
            maxWidth: 1080,
            target: resolvedTarget,
          },
          activePin,
        );
        if (activePin) {
          setRemoteDesktopAdminPin(activePin);
        }
        if (!mountedRef.current || connectSeqRef.current !== seq) {
          await client.closeRemoteDesktopSession(created.id, activePin).catch(() => {});
          return true;
        }
        setSession(created);
        sessionIdRef.current = created.id;

        socketRef.current?.close();
        socketRef.current = client.connectRemoteDesktopStream(
          {
            sessionId: created.id,
            displayId: created.displayId,
            fps: created.fps,
            maxWidth: created.maxWidth,
            target: resolvedTarget,
            adminPin: activePin,
          },
          {
            onFrame: (nextFrame) => {
              if (!mountedRef.current || connectSeqRef.current !== seq) return;
              scheduleFrameFlush(nextFrame);
            },
            onAck: (_ok, summary) => {
              if (!mountedRef.current || connectSeqRef.current !== seq) return;
              setAckNote(summary);
            },
            onAdminPinRequired: (reason) => {
              if (!mountedRef.current || connectSeqRef.current !== seq) return;
              adminPinRef.current = "";
              setRemoteDesktopAdminPin("");
              setAdminPinPromptNote(reason);
              setAdminPinPromptOpen(true);
            },
            onSessionExpired: () => {
              if (!mountedRef.current || connectSeqRef.current !== seq) return;
              const now = Date.now();
              if (now - lastAutoReconnectAtRef.current < 3_000) return;
              lastAutoReconnectAtRef.current = now;
              setAckNote(strings.rdSessionRefreshedAuto);
              void loadAndConnect();
            },
            onError: (message) => {
              if (!mountedRef.current || connectSeqRef.current !== seq) return;
              setErrorText(message);
            },
            onStateChange: (state) => {
              if (!mountedRef.current || connectSeqRef.current !== seq) return;
              setStreamState(state);
            },
          },
        );
        return true;
      } catch (err) {
        if (!mountedRef.current || connectSeqRef.current !== seq) return true;
        const msg = err instanceof Error ? err.message : strings.rdFailedStartSession;
        setErrorText(msg);
        if (msg.toLowerCase().includes("admin pin")) {
          adminPinRef.current = "";
          setRemoteDesktopAdminPin("");
          setAdminPinPromptNote(msg);
          setAdminPinPromptOpen(true);
        }
        return false;
      } finally {
        if (mountedRef.current && connectSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [
      client,
      scheduleFrameFlush,
      setRemoteDesktopAdminPin,
      strings.rdFailedStartSession,
      strings.rdSessionRefreshedAuto,
    ],
  );

  const hostRef = useRef(host);
  hostRef.current = host;

  useEffect(() => {
    mountedRef.current = true;
    selectedDisplayIdRef.current = undefined;
    selectedTargetRef.current = "auto";
    setSelectedDisplayId(undefined);
    setSelectedTarget("auto");
    setSession(null);
    setFrame(null);
    setStatus(null);
    void loadAndConnect("auto");
    return () => {
      mountedRef.current = false;
      connectSeqRef.current += 1;
      if (frameRafRef.current !== null) {
        cancelAnimationFrame(frameRafRef.current);
        frameRafRef.current = null;
      }
      if (frameFallbackTimerRef.current !== null) {
        clearTimeout(frameFallbackTimerRef.current);
        frameFallbackTimerRef.current = null;
      }
      pendingFrameRef.current = null;
      socketRef.current?.close();
      socketRef.current = null;
      const activeId = sessionIdRef.current;
      sessionIdRef.current = null;
      if (client && activeId && hostRef.current) {
        void client
          .closeRemoteDesktopSession(activeId, adminPinRef.current.trim() || undefined)
          .catch(() => {});
      }
    };
  }, [client, loadAndConnect]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" || !mountedRef.current || !client) return;
      if (streamStateRef.current === "connected") return;
      const now = Date.now();
      if (now - lastAutoReconnectAtRef.current < 2_500) return;
      lastAutoReconnectAtRef.current = now;
      void loadAndConnect();
    });
    return () => sub.remove();
  }, [client, loadAndConnect]);

  const sendRdInput = useCallback(
    async (input: RemoteDesktopInput, options?: { preferHttp?: boolean; silent?: boolean }) => {
      if (!client) return null;
      const pinnedTarget = selectedTargetRef.current;
      const payloadWithTarget: RemoteDesktopInput =
        pinnedTarget !== "auto" && !input.target ? { ...input, target: pinnedTarget } : input;
      if (!options?.preferHttp && socketRef.current?.sendInput(payloadWithTarget)) {
        return null;
      }
      try {
        const res = await client.sendRemoteDesktopInput(
          payloadWithTarget,
          adminPinRef.current.trim() || undefined,
        );
        if (!options?.silent) {
          setAckNote(res.summary);
        }
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : strings.rdFailedSendInput;
        if (msg.toLowerCase().includes("admin pin")) {
          setAdminPinPromptNote(msg);
          setAdminPinPromptOpen(true);
        }
        if (!options?.silent) {
          setErrorText(msg);
        }
        throw err;
      }
    },
    [client, strings.rdFailedSendInput],
  );

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setViewport({ width, height });
  };

  const handleFsLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setFsViewport({ width, height });
  };

  const activeDisplay = status?.displays.find((d) => d.id === selectedDisplayId) ?? status?.displays[0];

  const computeFrameBox = useCallback(
    (boxW: number, boxH: number) => {
      if (boxW <= 0 || boxH <= 0) {
        return { offsetX: 0, offsetY: 0, renderW: 0, renderH: 0 };
      }
      const frameW = frame?.width || activeDisplay?.width || 1440;
      const frameH = frame?.height || activeDisplay?.height || 900;
      const boxRatio = boxW / boxH;
      const frameRatio = frameW / frameH;
      if (frameRatio > boxRatio) {
        const renderW = boxW;
        const renderH = boxW / frameRatio;
        return { offsetX: 0, offsetY: (boxH - renderH) / 2, renderW, renderH };
      }
      const renderH = boxH;
      const renderW = boxH * frameRatio;
      return { offsetX: (boxW - renderW) / 2, offsetY: 0, renderW, renderH };
    },
    [frame?.width, frame?.height, activeDisplay?.width, activeDisplay?.height],
  );

  const frameBox = useMemo(
    () => computeFrameBox(viewport.width, viewport.height),
    [computeFrameBox, viewport.width, viewport.height],
  );

  const fsStageW = fsRotated ? fsViewport.height : fsViewport.width;
  const fsStageH = fsRotated ? fsViewport.width : fsViewport.height;
  const fsBaseBox = useMemo(() => computeFrameBox(fsStageW, fsStageH), [computeFrameBox, fsStageW, fsStageH]);
  const fsBaseBoxRef = useRef(fsBaseBox);
  fsBaseBoxRef.current = fsBaseBox;

  const clampFsPan = useCallback(
    (panX: number, panY: number, zoom: number, rotated: boolean) => {
      const vw = fsViewportRef.current.width;
      const vh = fsViewportRef.current.height;
      const stageW = rotated ? vh : vw;
      const stageH = rotated ? vw : vh;
      const base = computeFrameBox(stageW, stageH);
      const zoomedW = Math.max(1, base.renderW * zoom);
      const zoomedH = Math.max(1, base.renderH * zoom);
      const visualW = rotated ? zoomedH : zoomedW;
      const visualH = rotated ? zoomedW : zoomedH;
      const minSlack = zoom > 1.03 ? 56 : 0;
      const maxX = Math.max(minSlack, (visualW - vw) / 2 + (zoom > 1.03 ? 16 : 0));
      const maxY = Math.max(minSlack, (visualH - vh) / 2 + (zoom > 1.03 ? 16 : 0));
      return {
        x: Math.min(maxX, Math.max(-maxX, panX)),
        y: Math.min(maxY, Math.max(-maxY, panY)),
      };
    },
    [computeFrameBox],
  );

  const canvasPointToMacNorm = useCallback(
    (locX: number, locY: number) => {
      const vw = fsViewportRef.current.width;
      const vh = fsViewportRef.current.height;
      const rotated = fsRotatedRef.current;
      const zoom = zoomScaleRef.current;
      const pan = fsPanOffsetRef.current;
      const stageW = rotated ? vh : vw;
      const stageH = rotated ? vw : vh;
      const base = computeFrameBox(stageW, stageH);
      const zoomedW = Math.max(1, base.renderW * zoom);
      const zoomedH = Math.max(1, base.renderH * zoom);
      const dx = locX - (vw / 2 + pan.x);
      const dy = locY - (vh / 2 + pan.y);
      const preX = rotated ? dy : dx;
      const preY = rotated ? -dx : dy;
      return {
        nx: Math.min(1, Math.max(0, preX / zoomedW + 0.5)),
        ny: Math.min(1, Math.max(0, preY / zoomedH + 0.5)),
      };
    },
    [computeFrameBox],
  );

  const macNormToCanvasPoint = useCallback(
    (nx: number, ny: number) => {
      const vw = fsViewport.width;
      const vh = fsViewport.height;
      const zoomedW = Math.max(1, fsBaseBox.renderW * zoomScale);
      const zoomedH = Math.max(1, fsBaseBox.renderH * zoomScale);
      const preX = (nx - 0.5) * zoomedW;
      const preY = (ny - 0.5) * zoomedH;
      const dx = fsRotated ? -preY : preX;
      const dy = fsRotated ? preX : preY;
      return {
        x: vw / 2 + fsPanOffset.x + dx,
        y: vh / 2 + fsPanOffset.y + dy,
      };
    },
    [
      fsBaseBox.renderH,
      fsBaseBox.renderW,
      fsPanOffset.x,
      fsPanOffset.y,
      fsRotated,
      fsViewport.height,
      fsViewport.width,
      zoomScale,
    ],
  );

  const applyFsZoom = useCallback(
    (nextZoomRaw: number, options?: { resetPan?: boolean }) => {
      const nextZoom = Math.min(MAX_FS_ZOOM, Math.max(1, Number(nextZoomRaw.toFixed(2))));
      const prevZoom = Math.max(1, zoomScaleRef.current);
      zoomScaleRef.current = nextZoom;
      setZoomScale(nextZoom);
      if (options?.resetPan || nextZoom <= 1.02) {
        const zero = { x: 0, y: 0 };
        fsPanOffsetRef.current = zero;
        setFsPanOffset(zero);
        return;
      }
      const ratio = nextZoom / prevZoom;
      const clamped = clampFsPan(
        fsPanOffsetRef.current.x * ratio,
        fsPanOffsetRef.current.y * ratio,
        nextZoom,
        fsRotatedRef.current,
      );
      fsPanOffsetRef.current = clamped;
      setFsPanOffset(clamped);
    },
    [clampFsPan],
  );

  const readingZoomLevel = useMemo(() => {
    if (fsBaseBox.renderH <= 0 || fsViewport.height <= 0) return 2.8;
    const targetH = fsViewport.height * 0.88;
    const targetW = fsViewport.width * 1.85;
    const byHeight = targetH / Math.max(1, fsBaseBox.renderH);
    const byWidth = targetW / Math.max(1, fsBaseBox.renderW);
    return Math.min(4.2, Math.max(2.2, Number(Math.max(byHeight, byWidth).toFixed(2))));
  }, [fsBaseBox.renderH, fsBaseBox.renderW, fsViewport.height, fsViewport.width]);

  useEffect(() => {
    const clamped = clampFsPan(fsPanOffsetRef.current.x, fsPanOffsetRef.current.y, zoomScale, fsRotated);
    fsPanOffsetRef.current = clamped;
    setFsPanOffset(clamped);
  }, [
    clampFsPan,
    zoomScale,
    fsRotated,
    fsBaseBox.renderW,
    fsBaseBox.renderH,
    fsViewport.width,
    fsViewport.height,
  ]);

  const dispatchPointerNorm = useCallback(
    async (nxRaw: number, nyRaw: number) => {
      if (!client) return;
      const nx = Math.min(1, Math.max(0, nxRaw));
      const ny = Math.min(1, Math.max(0, nyRaw));
      cursorNormRef.current = { nx, ny };
      setCursorPos({ nx, ny });

      const action = pointerMode === "scroll_up" || pointerMode === "scroll_down" ? "scroll" : pointerMode;
      const deltaY = pointerMode === "scroll_up" ? 180 : pointerMode === "scroll_down" ? -180 : undefined;

      await sendRdInput({
        type: "mouse",
        sessionId: session?.id,
        displayId: selectedDisplayId,
        action,
        nx,
        ny,
        deltaY,
      }).catch(() => {});
    },
    [client, pointerMode, selectedDisplayId, sendRdInput, session?.id],
  );

  const dispatchPointer = async (locX: number, locY: number) => {
    if (frameBox.renderW <= 0 || frameBox.renderH <= 0) return;
    const nx = (locX - frameBox.offsetX) / Math.max(1, frameBox.renderW);
    const ny = (locY - frameBox.offsetY) / Math.max(1, frameBox.renderH);
    await dispatchPointerNorm(nx, ny);
  };

  const trackpadResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: (evt) => {
          // Lock parent ScrollView synchronously so Low Power / Battery Saver lag never steals swipes
          scrollViewRef.current?.setNativeProps?.({ scrollEnabled: false });
          setTrackpadTouching(true);
          multiTouchRef.current = evt.nativeEvent.touches.length >= 2;
          dragStartCursorRef.current = { ...cursorNormRef.current };
          if (dragModeRef.current && client) {
            dragButtonDownRef.current = true;
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "mouse_down",
                nx: cursorNormRef.current.nx,
                ny: cursorNormRef.current.ny,
              },
              { silent: true },
            ).catch(() => {});
          }
        },
        onPanResponderMove: (_evt, gesture) => {
          if (!client) return;
          const now = Date.now();
          if (gesture.numberActiveTouches >= 2) {
            multiTouchRef.current = true;
            if (dragButtonDownRef.current) {
              dragButtonDownRef.current = false;
              void sendRdInput(
                {
                  type: "mouse",
                  sessionId: session?.id,
                  displayId: selectedDisplayId,
                  action: "mouse_up",
                  nx: cursorNormRef.current.nx,
                  ny: cursorNormRef.current.ny,
                },
                { silent: true },
              ).catch(() => {});
            }
            if (now - lastMoveSentAtRef.current < 80) return;
            lastMoveSentAtRef.current = now;
            const scrollX = Math.abs(gesture.vx) > 0.14 ? (gesture.vx >= 0 ? -90 : 90) : 0;
            const scrollDelta =
              Math.abs(gesture.vy) > 0.08 || scrollX === 0 ? (gesture.vy >= 0 ? -120 : 120) : 0;
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "scroll",
                nx: cursorNormRef.current.nx,
                ny: cursorNormRef.current.ny,
                deltaY: scrollDelta,
                scrollX,
              },
              { silent: true },
            ).catch(() => {});
            return;
          }
          if (multiTouchRef.current) return;
          const padW = Math.max(120, trackpadSizeRef.current.width);
          const padH = Math.max(100, trackpadSizeRef.current.height);
          const nx = Math.min(1, Math.max(0, dragStartCursorRef.current.nx + (gesture.dx * 1.15) / padW));
          const ny = Math.min(1, Math.max(0, dragStartCursorRef.current.ny + (gesture.dy * 1.15) / padH));
          cursorNormRef.current = { nx, ny };
          setCursorPos({ nx, ny });
          if (now - lastMoveSentAtRef.current < 50) return;
          lastMoveSentAtRef.current = now;
          void sendRdInput(
            {
              type: "mouse",
              sessionId: session?.id,
              displayId: selectedDisplayId,
              action: dragButtonDownRef.current ? "mouse_drag" : "move",
              nx,
              ny,
            },
            { silent: true },
          ).catch(() => {});
        },
        onPanResponderTerminate: () => {
          setTrackpadTouching(false);
          scrollViewRef.current?.setNativeProps?.({ scrollEnabled: !viewLockedRef.current });
          multiTouchRef.current = false;
          if (dragButtonDownRef.current) {
            dragButtonDownRef.current = false;
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "mouse_up",
                nx: cursorNormRef.current.nx,
                ny: cursorNormRef.current.ny,
              },
              { silent: true },
            ).catch(() => {});
          }
        },
        onPanResponderRelease: (_evt, gesture) => {
          setTrackpadTouching(false);
          scrollViewRef.current?.setNativeProps?.({ scrollEnabled: !viewLockedRef.current });
          const wasMultiTouch = multiTouchRef.current;
          multiTouchRef.current = false;
          if (!client) return;
          if (dragButtonDownRef.current) {
            dragButtonDownRef.current = false;
            void sendRdInput({
              type: "mouse",
              sessionId: session?.id,
              displayId: selectedDisplayId,
              action: "mouse_up",
              nx: cursorNormRef.current.nx,
              ny: cursorNormRef.current.ny,
            }).catch(() => {});
            return;
          }
          if (wasMultiTouch) {
            return;
          }
          const moved = Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6;
          if (moved) {
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "move",
                nx: cursorNormRef.current.nx,
                ny: cursorNormRef.current.ny,
              },
              { silent: true },
            ).catch(() => {});
            return;
          }
          const now = Date.now();
          const isDouble = now - lastTapAtRef.current < 280;
          lastTapAtRef.current = isDouble ? 0 : now;
          const action =
            isDouble || pointerMode === "double_click"
              ? "double_click"
              : pointerMode === "right_click"
                ? "right_click"
                : pointerMode === "scroll_up" || pointerMode === "scroll_down"
                  ? "scroll"
                  : pointerMode === "move"
                    ? "move"
                    : "click";
          const deltaY = action === "scroll" ? (pointerMode === "scroll_up" ? 180 : -180) : undefined;
          void sendRdInput({
            type: "mouse",
            sessionId: session?.id,
            displayId: selectedDisplayId,
            action,
            nx: cursorNormRef.current.nx,
            ny: cursorNormRef.current.ny,
            ...(deltaY !== undefined ? { deltaY } : {}),
          }).catch(() => {});
        },
      }),
    [client, session?.id, selectedDisplayId, pointerMode, sendRdInput],
  );

  const fsCanvasResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: (evt) => {
          const touches = evt.nativeEvent.touches;
          fsMultiTouchRef.current = touches.length >= 2;
          if (touches.length >= 2) {
            if (dragButtonDownRef.current) {
              dragButtonDownRef.current = false;
              if (client) {
                void sendRdInput(
                  {
                    type: "mouse",
                    sessionId: session?.id,
                    displayId: selectedDisplayId,
                    action: "mouse_up",
                    nx: cursorNormRef.current.nx,
                    ny: cursorNormRef.current.ny,
                  },
                  { silent: true },
                ).catch(() => {});
              }
            }
            const t0 = touches[0];
            const t1 = touches[1];
            if (t0 && t1) {
              const dist = Math.max(12, Math.hypot(t1.pageX - t0.pageX, t1.pageY - t0.pageY));
              fsPinchRef.current = {
                active: true,
                startDist: dist,
                startZoom: zoomScaleRef.current,
                startMidX: (t0.pageX + t1.pageX) / 2,
                startMidY: (t0.pageY + t1.pageY) / 2,
                startPan: { ...fsPanOffsetRef.current },
              };
            }
            return;
          }
          fsPinchRef.current.active = false;
          const { locationX, locationY } = evt.nativeEvent;
          fsDragStartOffsetRef.current = { ...fsPanOffsetRef.current };
          if (fsControlModeRef.current === "trackpad" && !dragModeRef.current) {
            fsDragStartNormRef.current = { ...cursorNormRef.current };
            return;
          }
          const pt = canvasPointToMacNorm(locationX, locationY);
          fsDragStartNormRef.current = pt;
          if (dragModeRef.current && client) {
            dragButtonDownRef.current = true;
            cursorNormRef.current = pt;
            setCursorPos(pt);
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "mouse_down",
                nx: pt.nx,
                ny: pt.ny,
              },
              { silent: true },
            ).catch(() => {});
          }
        },
        onPanResponderMove: (evt, gesture) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length >= 2) {
            fsMultiTouchRef.current = true;
            if (dragButtonDownRef.current) {
              dragButtonDownRef.current = false;
              if (client) {
                void sendRdInput(
                  {
                    type: "mouse",
                    sessionId: session?.id,
                    displayId: selectedDisplayId,
                    action: "mouse_up",
                    nx: cursorNormRef.current.nx,
                    ny: cursorNormRef.current.ny,
                  },
                  { silent: true },
                ).catch(() => {});
              }
            }
            if (fsControlModeRef.current === "trackpad" && client) {
              const now = Date.now();
              if (now - lastMoveSentAtRef.current < 80) return;
              lastMoveSentAtRef.current = now;
              const rawVx = fsRotatedRef.current ? gesture.vy : gesture.vx;
              const rawVy = fsRotatedRef.current ? -gesture.vx : gesture.vy;
              const scrollX = Math.abs(rawVx) > 0.14 ? (rawVx >= 0 ? -90 : 90) : 0;
              const scrollDelta = Math.abs(rawVy) > 0.08 || scrollX === 0 ? (rawVy >= 0 ? -120 : 120) : 0;
              void sendRdInput(
                {
                  type: "mouse",
                  sessionId: session?.id,
                  displayId: selectedDisplayId,
                  action: "scroll",
                  nx: cursorNormRef.current.nx,
                  ny: cursorNormRef.current.ny,
                  deltaY: scrollDelta,
                  scrollX,
                },
                { silent: true },
              ).catch(() => {});
              return;
            }
            const t0 = touches[0];
            const t1 = touches[1];
            if (!t0 || !t1) return;
            const dist = Math.max(12, Math.hypot(t1.pageX - t0.pageX, t1.pageY - t0.pageY));
            const midX = (t0.pageX + t1.pageX) / 2;
            const midY = (t0.pageY + t1.pageY) / 2;
            if (!fsPinchRef.current.active) {
              fsPinchRef.current = {
                active: true,
                startDist: dist,
                startZoom: zoomScaleRef.current,
                startMidX: midX,
                startMidY: midY,
                startPan: { ...fsPanOffsetRef.current },
              };
              return;
            }
            const ratio = dist / Math.max(12, fsPinchRef.current.startDist);
            const rawZoom = fsPinchRef.current.startZoom * ratio;
            const nextZoom = rawZoom <= 1.03 ? 1 : Math.min(MAX_FS_ZOOM, Number(rawZoom.toFixed(2)));
            zoomScaleRef.current = nextZoom;
            setZoomScale(nextZoom);
            if (nextZoom <= 1.02) {
              const zero = { x: 0, y: 0 };
              fsPanOffsetRef.current = zero;
              setFsPanOffset(zero);
            } else {
              const scaleDelta = nextZoom / Math.max(1, fsPinchRef.current.startZoom);
              const nextPan = clampFsPan(
                fsPinchRef.current.startPan.x * scaleDelta + (midX - fsPinchRef.current.startMidX),
                fsPinchRef.current.startPan.y * scaleDelta + (midY - fsPinchRef.current.startMidY),
                nextZoom,
                fsRotatedRef.current,
              );
              fsPanOffsetRef.current = nextPan;
              setFsPanOffset(nextPan);
            }
            return;
          }

          if (fsMultiTouchRef.current) return;

          if (dragButtonDownRef.current && client) {
            const zoomedW = Math.max(1, fsBaseBoxRef.current.renderW * zoomScaleRef.current);
            const zoomedH = Math.max(1, fsBaseBoxRef.current.renderH * zoomScaleRef.current);
            const deltaMacX = fsRotatedRef.current ? gesture.dy : gesture.dx;
            const deltaMacY = fsRotatedRef.current ? -gesture.dx : gesture.dy;
            const nx = Math.min(1, Math.max(0, fsDragStartNormRef.current.nx + deltaMacX / zoomedW));
            const ny = Math.min(1, Math.max(0, fsDragStartNormRef.current.ny + deltaMacY / zoomedH));
            cursorNormRef.current = { nx, ny };
            setCursorPos({ nx, ny });
            const now = Date.now();
            if (now - lastMoveSentAtRef.current < 50) return;
            lastMoveSentAtRef.current = now;
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "mouse_drag",
                nx,
                ny,
              },
              { silent: true },
            ).catch(() => {});
            return;
          }

          if (fsControlModeRef.current === "trackpad" && client) {
            const stageW = Math.max(180, fsViewportRef.current.width);
            const stageH = Math.max(180, fsViewportRef.current.height);
            const moveW = fsRotatedRef.current ? stageH : stageW;
            const moveH = fsRotatedRef.current ? stageW : stageH;
            const dMacX = fsRotatedRef.current ? gesture.dy : gesture.dx;
            const dMacY = fsRotatedRef.current ? -gesture.dx : gesture.dy;
            const nx = Math.min(1, Math.max(0, fsDragStartNormRef.current.nx + (dMacX * 1.15) / moveW));
            const ny = Math.min(1, Math.max(0, fsDragStartNormRef.current.ny + (dMacY * 1.15) / moveH));
            cursorNormRef.current = { nx, ny };
            setCursorPos({ nx, ny });
            const now = Date.now();
            if (now - lastMoveSentAtRef.current < 50) return;
            lastMoveSentAtRef.current = now;
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "move",
                nx,
                ny,
              },
              { silent: true },
            ).catch(() => {});
            return;
          }

          // Smart mode: when zoomed (> 1x), 1-finger swipe freely pans the screen for comfortable reading!
          if (zoomScaleRef.current > 1.02) {
            const nextOffset = clampFsPan(
              fsDragStartOffsetRef.current.x + gesture.dx,
              fsDragStartOffsetRef.current.y + gesture.dy,
              zoomScaleRef.current,
              fsRotatedRef.current,
            );
            fsPanOffsetRef.current = nextOffset;
            setFsPanOffset(nextOffset);
            return;
          }

          // At 1x in Smart mode: 1-finger swipe moves the Mac cursor cleanly across the display
          if (client && (Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6)) {
            const zoomedW = Math.max(1, fsBaseBoxRef.current.renderW);
            const zoomedH = Math.max(1, fsBaseBoxRef.current.renderH);
            const dMacX = fsRotatedRef.current ? gesture.dy : gesture.dx;
            const dMacY = fsRotatedRef.current ? -gesture.dx : gesture.dy;
            const nx = Math.min(1, Math.max(0, fsDragStartNormRef.current.nx + dMacX / zoomedW));
            const ny = Math.min(1, Math.max(0, fsDragStartNormRef.current.ny + dMacY / zoomedH));
            cursorNormRef.current = { nx, ny };
            setCursorPos({ nx, ny });
            const now = Date.now();
            if (now - lastMoveSentAtRef.current < 50) return;
            lastMoveSentAtRef.current = now;
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "move",
                nx,
                ny,
              },
              { silent: true },
            ).catch(() => {});
          }
        },
        onPanResponderTerminate: () => {
          fsPinchRef.current.active = false;
          fsMultiTouchRef.current = false;
          if (dragButtonDownRef.current) {
            dragButtonDownRef.current = false;
            void sendRdInput(
              {
                type: "mouse",
                sessionId: session?.id,
                displayId: selectedDisplayId,
                action: "mouse_up",
                nx: cursorNormRef.current.nx,
                ny: cursorNormRef.current.ny,
              },
              { silent: true },
            ).catch(() => {});
          }
        },
        onPanResponderRelease: (evt, gesture) => {
          fsPinchRef.current.active = false;
          const wasMultiTouch = fsMultiTouchRef.current;
          fsMultiTouchRef.current = false;
          if (dragButtonDownRef.current) {
            dragButtonDownRef.current = false;
            void sendRdInput({
              type: "mouse",
              sessionId: session?.id,
              displayId: selectedDisplayId,
              action: "mouse_up",
              nx: cursorNormRef.current.nx,
              ny: cursorNormRef.current.ny,
            }).catch(() => {});
            return;
          }
          if (wasMultiTouch) return;
          const moved = Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6;
          if (moved) {
            if (client && (fsControlModeRef.current === "trackpad" || zoomScaleRef.current <= 1.02)) {
              void sendRdInput(
                {
                  type: "mouse",
                  sessionId: session?.id,
                  displayId: selectedDisplayId,
                  action: "move",
                  nx: cursorNormRef.current.nx,
                  ny: cursorNormRef.current.ny,
                },
                { silent: true },
              ).catch(() => {});
            }
            return;
          }
          if (fsControlModeRef.current === "trackpad") {
            triggerHaptic("light");
            void dispatchPointerNorm(cursorNormRef.current.nx, cursorNormRef.current.ny);
            return;
          }
          const { locationX, locationY } = evt.nativeEvent;
          const pt = canvasPointToMacNorm(locationX, locationY);
          triggerHaptic("light");
          setFsTapRing({ x: locationX, y: locationY, seq: ++tapSeqRef.current });
          void dispatchPointerNorm(pt.nx, pt.ny);
        },
      }),
    [
      canvasPointToMacNorm,
      clampFsPan,
      client,
      dispatchPointerNorm,
      selectedDisplayId,
      sendRdInput,
      session?.id,
    ],
  );

  const handleSwitchDisplay = async (displayId: string) => {
    const prevDisplayId = selectedDisplayIdRef.current;
    selectedDisplayIdRef.current = displayId;
    setSelectedDisplayId(displayId);
    if (client && session) {
      const targetArg = selectedTargetRef.current !== "auto" ? selectedTargetRef.current : undefined;
      try {
        await client.selectRemoteDesktopDisplay(
          session.id,
          displayId,
          adminPinRef.current.trim() || undefined,
          targetArg,
        );
      } catch (err) {
        selectedDisplayIdRef.current = prevDisplayId;
        setSelectedDisplayId(prevDisplayId);
        const msg = err instanceof Error ? err.message : strings.rdFailedSwitchDisplay;
        if (msg.toLowerCase().includes("admin pin")) {
          setAdminPinPromptNote(msg);
          setAdminPinPromptOpen(true);
        }
        setErrorText(msg);
        return;
      }
    }
    socketRef.current?.updateParams({ displayId });
  };

  const handleSwitchFps = (nextFps: number) => {
    fpsRef.current = nextFps;
    setFps(nextFps);
    socketRef.current?.updateParams({ fps: nextFps });
  };

  const handleSwitchTarget = (nextTarget: "host" | "mac-node") => {
    if (nextTarget === activeTarget && status?.enabled) return;
    const prevTarget = selectedTargetRef.current;
    const prevDisplayId = selectedDisplayIdRef.current;
    triggerHaptic("selection");
    selectedTargetRef.current = nextTarget;
    setSelectedTarget(nextTarget);
    selectedDisplayIdRef.current = undefined;
    setSelectedDisplayId(undefined);
    setFrame(null);
    setRunningApps([]);
    setActiveWindowTitle(null);
    setAckNote(nextTarget === "host" ? strings.rdSwitchingToVps : strings.rdSwitchingToMac);
    void loadAndConnect(nextTarget).then((ok) => {
      if (!ok && mountedRef.current && selectedTargetRef.current === nextTarget) {
        selectedTargetRef.current = prevTarget;
        setSelectedTarget(prevTarget);
        selectedDisplayIdRef.current = prevDisplayId;
        setSelectedDisplayId(prevDisplayId);
        void loadAndConnect(prevTarget);
      }
    });
  };

  const refreshRunningApps = useCallback(async () => {
    if (!client) return;
    setLoadingApps(true);
    try {
      const [appsRes, winRes] = await Promise.all([
        sendRdInput(
          { type: "app", sessionId: session?.id, action: "list" },
          { preferHttp: true, silent: true },
        ).catch(() => null),
        sendRdInput(
          { type: "app", sessionId: session?.id, action: "active_window" },
          { preferHttp: true, silent: true },
        ).catch(() => null),
      ]);
      if (appsRes?.data) {
        try {
          const parsed = JSON.parse(appsRes.data) as RunningMacApp[];
          if (Array.isArray(parsed)) {
            setRunningApps(parsed);
          }
        } catch {
          // Ignore malformed JSON list
        }
      }
      if (winRes?.data) {
        setActiveWindowTitle(winRes.data);
      }
    } finally {
      setLoadingApps(false);
    }
  }, [client, sendRdInput, session?.id]);

  const handleOpenApp = async (appName: string) => {
    const trimmed = appName.trim();
    if (!client || !trimmed) return;
    try {
      await sendRdInput({
        type: "app",
        sessionId: session?.id,
        action: "open",
        appName: trimmed,
      });
      setCustomAppName("");
      setAppsSheetOpen(false);
      setFsPanel("none");
      setAckNote(t("rdSwitchedToApp", { app: trimmed }));
    } catch {
      // sendRdInput already records errorText and prompts Admin PIN if required
    }
  };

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
    const res = await sendRdInput(
      {
        type: "clipboard",
        sessionId: session?.id,
        action: "get",
      },
      { preferHttp: true },
    ).catch(() => null);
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

  const handleSubmitAdminPin = () => {
    const trimmed = adminPinDraft.trim();
    if (!trimmed) return;
    adminPinRef.current = trimmed;
    setAdminPinDraft("");
    setAdminPinPromptOpen(false);
    setAdminPinPromptNote(null);
    void loadAndConnect();
  };

  const executeMacNodeKillSwitch = async () => {
    if (!client) return;
    triggerHaptic("warning");
    try {
      const next = await client.triggerMacNodeKillSwitch(strings.rdKillSwitchReason);
      setMacNodeStatus(next);
      socketRef.current?.close();
      setAckNote(strings.rdMacNodeDisconnected);
      void loadAndConnect();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : strings.rdMacNodeDisconnectFailed);
    }
  };

  const handleMacNodeKillSwitch = () => {
    const title = strings.rdKillSwitchTitle;
    const message = strings.rdKillSwitchMessage;
    if (Platform.OS === "web") {
      const g = globalThis as { confirm?: (msg: string) => boolean };
      if (typeof g.confirm === "function") {
        if (g.confirm(`${title}\n\n${message}`)) {
          void executeMacNodeKillSwitch();
        }
        return;
      }
    }
    Alert.alert(title, message, [
      { text: strings.cancel, style: "cancel" },
      {
        text: strings.rdKillSwitchConfirm,
        style: "destructive",
        onPress: () => void executeMacNodeKillSwitch(),
      },
    ]);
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
    if ((host?.mode === "vps" || macNodeStatus !== null) && !base.some((t) => t.id === "mac-node")) {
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
  const hostTargetDesc = renderedTargets.find((t) => t.id === "host");
  const macTargetDesc = renderedTargets.find((t) => t.id === "mac-node");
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
                      onPress={() => handleSwitchTarget(targetItem.id)}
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
                    {fps} FPS · {streamLabel}
                    {frame ? ` · ${frame.width}×${frame.height}` : ""}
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
                          onPress={() => handleSwitchTarget(targetItem.id)}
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
                  setTapRing({ x: locationX, y: locationY, seq: ++tapSeqRef.current });
                  void dispatchPointer(locationX, locationY);
                }}
                style={styles.miniMac}
              >
                {frame ? (
                  <>
                    <Image
                      source={{ uri: `data:image/jpeg;base64,${frame.imageBase64}` }}
                      style={styles.screenImage}
                      resizeMode="contain"
                    />
                    {frameBox.renderW > 0 && frameBox.renderH > 0 ? (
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
                    {tapRing ? (
                      <TapPulseRing x={tapRing.x} y={tapRing.y} seq={tapRing.seq} color={palette.emerald} />
                    ) : null}
                  </>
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

            {/* K2 · 05D KeyActionsRow */}
            <View style={styles.keyActionsRow}>
              <MotionPressable
                haptic="light"
                onPress={() => {
                  setAppsSheetOpen(true);
                  void refreshRunningApps();
                }}
                style={styles.keyActionBtn}
              >
                <MobileIcon name="compass" size={18} color={palette.accent} />
                <Text style={styles.keyActionLabel}>{strings.rdAppsAction}</Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                onPress={() => setKeyboardSheetOpen(true)}
                style={styles.keyActionBtn}
              >
                <MobileIcon name="keyboard" size={18} color={palette.text} />
                <Text style={styles.keyActionLabel}>{strings.rdKeyboardAction}</Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                onPress={() => void handleSendKeys(isLinuxHostTarget ? ["control", "c"] : ["command", "c"])}
                style={styles.keyActionBtn}
              >
                <MobileIcon name="check" size={18} color={palette.emerald} />
                <Text style={styles.keyActionLabel}>{isLinuxHostTarget ? "Ctrl + C" : "Cmd + C"}</Text>
              </MotionPressable>
              <MotionPressable
                haptic="selection"
                onPress={() => setHotkeyStripOpen((prev) => !prev)}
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
                      onPress={() => void handleSendKeys(hk.keys)}
                    >
                      <Text style={styles.chipText}>{hk.label}</Text>
                    </MotionPressable>
                  ))}
                </ScrollView>
              </MotionEntrance>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* Display, FPS & Pointer Mode Sheet */}
      <KeyboardSheetModal
        visible={displaySheetOpen}
        onClose={() => setDisplaySheetOpen(false)}
        header={
          <View style={styles.remHeader}>
            <Text style={styles.modalTitle}>{strings.rdDisplaySheetTitle}</Text>
            <Pressable hitSlop={8} onPress={() => setDisplaySheetOpen(false)} style={styles.miniPill}>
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
                    onPress={() => handleSwitchTarget(targetItem.id)}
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
              onPress={() => setPointerMode(m.id)}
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
                  onPress={() => void handleSwitchDisplay(d.id)}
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
          {[2, 4, 8].map((rate) => (
            <MotionPressable
              key={rate}
              haptic="selection"
              onPress={() => handleSwitchFps(rate)}
              style={[styles.chip, fps === rate && styles.chipActive]}
            >
              <Text style={[styles.chipText, fps === rate && styles.chipTextActive]}>{rate} FPS</Text>
            </MotionPressable>
          ))}
        </View>
      </KeyboardSheetModal>

      {/* App Switcher & Launcher Sheet */}
      <KeyboardSheetModal
        visible={appsSheetOpen}
        scrollable={false}
        onClose={() => setAppsSheetOpen(false)}
        header={
          <View style={styles.remHeader}>
            <Text style={styles.modalTitle}>{t("rdAppsSheetTitle", { target: targetShortName })}</Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable hitSlop={6} onPress={() => void refreshRunningApps()} style={styles.miniPill}>
                <Text style={styles.miniPillText}>
                  {loadingApps ? strings.loading : strings.settingsUsageRefresh}
                </Text>
              </Pressable>
              <Pressable hitSlop={6} onPress={() => setAppsSheetOpen(false)} style={styles.miniPill}>
                <Text style={styles.miniPillText}>{strings.close}</Text>
              </Pressable>
            </View>
          </View>
        }
      >
        {activeWindowTitle ? (
          <Text style={styles.activeWindowText} numberOfLines={2}>
            {t("rdActiveWindowPrefix", { title: activeWindowTitle })}
          </Text>
        ) : null}

        <Text style={styles.sectionLabel}>{strings.rdRunningAppsLabel}</Text>
        <ScrollView
          style={[styles.appsScrollList, keyboardVisible && { maxHeight: 110 }]}
          showsVerticalScrollIndicator
          keyboardShouldPersistTaps="handled"
        >
          {runningApps.length > 0 ? (
            runningApps.map((app) => (
              <MotionPressable
                key={`${app.bundleId ?? app.name}`}
                haptic="light"
                onPress={() => void handleOpenApp(app.name)}
                style={[styles.appRow, app.active && styles.appRowActive]}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.appRowName} numberOfLines={1}>
                    {app.name}
                  </Text>
                  {app.bundleId ? (
                    <Text style={styles.appRowSub} numberOfLines={1}>
                      {app.bundleId}
                    </Text>
                  ) : null}
                </View>
                <Text style={[styles.miniPillText, app.active && styles.miniPillTextLocked]}>
                  {app.active ? strings.rdAppStatusActive : strings.rdAppStatusSwitch}
                </Text>
              </MotionPressable>
            ))
          ) : (
            <Text style={styles.hintText}>
              {loadingApps ? t("rdLoadingAppsMsg", { target: targetShortName }) : strings.rdNoAppsLoadedMsg}
            </Text>
          )}
        </ScrollView>

        <Text style={styles.sectionLabel}>{strings.rdQuickLaunchLabel}</Text>
        <View style={styles.wrapRow}>
          {quickLaunchApps.map((appName) => (
            <MotionPressable
              key={appName}
              haptic="light"
              style={styles.chip}
              onPress={() => void handleOpenApp(appName)}
            >
              <Text style={styles.chipText}>{appName}</Text>
            </MotionPressable>
          ))}
        </View>

        <Text style={styles.sectionLabel}>{strings.rdOpenOtherAppLabel}</Text>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder={isLinuxHostTarget ? strings.rdLinuxAppPlaceholder : strings.rdMacAppPlaceholder}
            placeholderTextColor={palette.textSubtle}
            value={customAppName}
            onChangeText={setCustomAppName}
            onSubmitEditing={() => void handleOpenApp(customAppName)}
          />
          <MotionPressable
            disabled={!customAppName.trim()}
            haptic="light"
            style={[styles.primaryBtn, !customAppName.trim() && { opacity: 0.45 }]}
            onPress={() => void handleOpenApp(customAppName)}
          >
            <Text style={styles.primaryBtnText}>{strings.open}</Text>
          </MotionPressable>
        </View>
      </KeyboardSheetModal>

      {/* Keyboard & Clipboard Sheet */}
      <KeyboardSheetModal
        visible={keyboardSheetOpen}
        onClose={() => setKeyboardSheetOpen(false)}
        header={
          <View style={styles.remHeader}>
            <Text style={styles.modalTitle}>{t("rdKeyboardSheetTitle", { target: targetShortName })}</Text>
            <Pressable hitSlop={8} onPress={() => setKeyboardSheetOpen(false)} style={styles.miniPill}>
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
            onChangeText={setKeyboardText}
            onSubmitEditing={() => void handleSendText("paste")}
          />
          <MotionPressable
            disabled={!keyboardText.trim()}
            haptic="light"
            style={[styles.secondaryBtn, !keyboardText.trim() && { opacity: 0.45 }]}
            onPress={() => void handleSendText("type")}
          >
            <Text style={styles.secondaryBtnText}>{strings.rdTypeBtn}</Text>
          </MotionPressable>
          <MotionPressable
            disabled={!keyboardText.trim()}
            haptic="light"
            style={[styles.primaryBtn, !keyboardText.trim() && { opacity: 0.45 }]}
            onPress={() => void handleSendText("paste")}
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
              onPress={() => void handleSendKeys(item.keys)}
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
          onChangeText={setClipboardText}
          multiline
        />
        <View style={styles.clipboardActions}>
          <MotionPressable
            haptic="light"
            style={styles.secondaryBtn}
            onPress={() => void handleClipboardGet()}
          >
            <Text style={styles.secondaryBtnText}>{t("rdGetFromTarget", { target: targetShortName })}</Text>
          </MotionPressable>
          <MotionPressable haptic="light" style={styles.primaryBtn} onPress={() => void handleClipboardSet()}>
            <Text style={styles.primaryBtnText}>{t("rdSendToTarget", { target: targetShortName })}</Text>
          </MotionPressable>
        </View>
      </KeyboardSheetModal>

      {/* Fullscreen & Zoom Modal */}
      <Modal visible={fullscreenOpen} animationType="fade" onRequestClose={() => setFullscreenOpen(false)}>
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
                  {activeTarget === "mac-node" ? "Mac" : "VPS"} · {activeDisplay?.name ?? strings.dockScreen}{" "}
                  · {fps} FPS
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
                    onPress={() => handleSwitchTarget(activeTarget === "mac-node" ? "host" : "mac-node")}
                    style={[styles.fsPill, styles.fsPillActive]}
                    accessibilityLabel={strings.rdScreenSourceLabel}
                  >
                    <MobileIcon name="monitor" size={12} color="#ECFDF5" />
                    <Text style={[styles.fsPillText, styles.fsPillTextActive]}>
                      {activeTarget === "mac-node" ? "Mac ⇄ VPS" : "VPS ⇄ Mac"}
                    </Text>
                  </MotionPressable>
                ) : null}
                <MotionPressable
                  haptic="selection"
                  onPress={() => applyFsZoom(readingZoomLevel)}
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
                      onPress={() => applyFsZoom(z, { resetPan: z === 1 })}
                      style={[styles.fsPill, isActive && styles.fsPillActive]}
                    >
                      <Text style={[styles.fsPillText, isActive && styles.fsPillTextActive]}>{z}x</Text>
                    </MotionPressable>
                  );
                })}
                <MotionPressable
                  haptic="selection"
                  onPress={() => setFsControlMode((prev) => (prev === "smart" ? "trackpad" : "smart"))}
                  style={[styles.fsPill, fsControlMode === "trackpad" && styles.fsPillActive]}
                  accessibilityLabel={strings.rdTapModeLabel}
                >
                  <MobileIcon
                    name="pointer"
                    size={12}
                    color={fsControlMode === "trackpad" ? "#ECFDF5" : "#CBD5E1"}
                  />
                  <Text style={[styles.fsPillText, fsControlMode === "trackpad" && styles.fsPillTextActive]}>
                    {fsControlMode === "trackpad" ? strings.rdFsTrackpadLabel : strings.rdFsTouchLabel}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => setFsRotated((prev) => !prev)}
                  style={[styles.fsPill, fsRotated && styles.fsPillActive]}
                  accessibilityLabel={strings.rdFsRotateA11y}
                >
                  <MobileIcon name="rotate-ccw" size={12} color={fsRotated ? "#ECFDF5" : "#CBD5E1"} />
                  <Text style={[styles.fsPillText, fsRotated && styles.fsPillTextActive]}>
                    {strings.rdFsRotateBtn}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => setDragMode((prev) => !prev)}
                  style={[styles.fsPill, dragMode && styles.fsPillActive]}
                >
                  <Text style={[styles.fsPillText, dragMode && styles.fsPillTextActive]}>
                    {dragMode ? strings.rdFsDragActive : strings.rdFsDrag}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    const next = fsPanel === "apps" ? "none" : "apps";
                    setFsPanel(next);
                    if (next === "apps") void refreshRunningApps();
                  }}
                  style={[styles.fsPill, fsPanel === "apps" && styles.fsPillActive]}
                >
                  <Text style={[styles.fsPillText, fsPanel === "apps" && styles.fsPillTextActive]}>
                    {strings.rdAppsAction}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => setFsPanel((prev) => (prev === "keyboard" ? "none" : "keyboard"))}
                  style={[styles.fsPill, fsPanel === "keyboard" && styles.fsPillActive]}
                >
                  <Text style={[styles.fsPillText, fsPanel === "keyboard" && styles.fsPillTextActive]}>
                    {strings.rdKeyboardAction}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="light"
                  onPress={() => {
                    setFsPanel("none");
                    setFsHudHidden(true);
                  }}
                  style={styles.fsPill}
                  accessibilityLabel={strings.rdFsHideA11y}
                >
                  <Text style={styles.fsPillText}>{strings.rdFsHideBtn}</Text>
                </MotionPressable>
                <MotionPressable
                  haptic="light"
                  onPress={() => setFullscreenOpen(false)}
                  style={styles.fsPill}
                >
                  <MobileIcon name="x" size={13} color="#F8FAFC" />
                  <Text style={styles.fsPillText}>{strings.close}</Text>
                </MotionPressable>
              </ScrollView>
            </View>
          ) : null}

          <View
            style={[styles.fsCanvas, { overflow: "hidden" }]}
            onLayout={handleFsLayout}
            {...fsCanvasResponder.panHandlers}
          >
            {fsHudHidden ? (
              <Pressable
                hitSlop={10}
                onPress={() => setFsHudHidden(false)}
                style={[styles.fsHudRestoreBtn, { top: 10, right: 12 }]}
                accessibilityLabel={strings.rdFsShowBarA11y}
              >
                <Text style={styles.fsPillText}>Bar · {zoomScale.toFixed(zoomScale % 1 === 0 ? 0 : 1)}x</Text>
              </Pressable>
            ) : null}

            {frame && fsBaseBox.renderW > 0 && fsBaseBox.renderH > 0 ? (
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
                      <Image
                        source={{ uri: `data:image/jpeg;base64,${frame.imageBase64}` }}
                        style={{ width: zoomedW, height: zoomedH }}
                        resizeMode="contain"
                      />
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
              <View style={styles.miniMacPlaceholder}>
                <MobileIcon name="monitor" size={32} color="#93959D" />
                <Text style={styles.screenHintText}>
                  {isLinuxHostTarget ? strings.rdWaitingVpsFrame : strings.rdWaitingMacFrame}
                </Text>
                {errorText || streamState !== "connected" ? (
                  <Pressable onPress={() => void loadAndConnect()} style={styles.fsPill}>
                    <Text style={styles.fsPillText}>{strings.retry}</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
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
                      <Pressable onPress={() => void refreshRunningApps()} style={styles.fsPill}>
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
                          onPress={() => void handleOpenApp(item.name)}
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
                        placeholderTextColor="#94A3B8"
                        value={customAppName}
                        onChangeText={setCustomAppName}
                        onSubmitEditing={() => void handleOpenApp(customAppName)}
                      />
                      <Pressable
                        disabled={!customAppName.trim()}
                        style={[styles.fsPillActive, !customAppName.trim() && { opacity: 0.45 }]}
                        onPress={() => void handleOpenApp(customAppName)}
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
                        placeholderTextColor="#94A3B8"
                        value={keyboardText}
                        onChangeText={setKeyboardText}
                        onSubmitEditing={() => void handleSendText("paste")}
                      />
                      <Pressable
                        disabled={!keyboardText.trim()}
                        style={[styles.fsPill, !keyboardText.trim() && { opacity: 0.45 }]}
                        onPress={() => void handleSendText("type")}
                      >
                        <Text style={styles.fsPillText}>{strings.rdTypeBtn}</Text>
                      </Pressable>
                      <Pressable
                        disabled={!keyboardText.trim()}
                        style={[styles.fsPillActive, !keyboardText.trim() && { opacity: 0.45 }]}
                        onPress={() => void handleSendText("paste")}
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
                          onPress={() => void handleSendKeys(item.keys)}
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
                  onPress={() =>
                    void sendRdInput(
                      {
                        type: "mouse",
                        sessionId: session?.id,
                        displayId: selectedDisplayId,
                        action: "scroll",
                        nx: cursorNormRef.current.nx,
                        ny: cursorNormRef.current.ny,
                        deltaY: 220,
                      },
                      { silent: true },
                    ).catch(() => {})
                  }
                  style={styles.fsPill}
                  accessibilityLabel={strings.rdPointerScrollUp}
                >
                  <Text style={styles.fsPillText}>{strings.rdFsScrollUp}</Text>
                </Pressable>
                <Pressable
                  onPress={() =>
                    void sendRdInput(
                      {
                        type: "mouse",
                        sessionId: session?.id,
                        displayId: selectedDisplayId,
                        action: "scroll",
                        nx: cursorNormRef.current.nx,
                        ny: cursorNormRef.current.ny,
                        deltaY: -220,
                      },
                      { silent: true },
                    ).catch(() => {})
                  }
                  style={styles.fsPill}
                  accessibilityLabel={strings.rdPointerScrollDown}
                >
                  <Text style={styles.fsPillText}>{strings.rdFsScrollDown}</Text>
                </Pressable>
                {zoomScale > 1.02 ? (
                  <Pressable
                    onPress={() => applyFsZoom(1, { resetPan: true })}
                    style={styles.fsPill}
                    accessibilityLabel={strings.rdFsResetZoom}
                  >
                    <Text style={styles.fsPillText}>{strings.rdFsResetZoom}</Text>
                  </Pressable>
                ) : null}
                {pointerModes.map((m) => (
                  <Pressable
                    key={m.id}
                    onPress={() => setPointerMode(m.id)}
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

      {/* Admin PIN Prompt Sheet */}
      <KeyboardSheetModal
        visible={adminPinPromptOpen}
        onClose={() => setAdminPinPromptOpen(false)}
        header={
          <View style={styles.remHeader}>
            <Text style={styles.modalTitle}>{strings.rdAdminPinSheetTitle}</Text>
            <Pressable hitSlop={8} onPress={() => setAdminPinPromptOpen(false)} style={styles.miniPill}>
              <Text style={styles.miniPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        <Text style={styles.hintText}>{adminPinPromptNote || strings.rdAdminPinDefaultNote}</Text>
        <TextInput
          style={styles.input}
          placeholder={strings.rdAdminPinInputPlaceholder}
          placeholderTextColor={palette.textSubtle}
          value={adminPinDraft}
          onChangeText={setAdminPinDraft}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={handleSubmitAdminPin}
        />
        <View style={styles.clipboardActions}>
          {remoteDesktopAdminPin ? (
            <Pressable
              style={styles.secondaryBtn}
              onPress={() => {
                adminPinRef.current = "";
                setRemoteDesktopAdminPin("");
                setAdminPinDraft("");
                setAdminPinPromptOpen(false);
              }}
            >
              <Text style={styles.secondaryBtnText}>{strings.rdClearPinBtn}</Text>
            </Pressable>
          ) : null}
          <Pressable
            disabled={!adminPinDraft.trim()}
            style={[styles.primaryBtn, !adminPinDraft.trim() && { opacity: 0.45 }]}
            onPress={handleSubmitAdminPin}
          >
            <Text style={styles.primaryBtnText}>{strings.rdConnectBtn}</Text>
          </Pressable>
        </View>
      </KeyboardSheetModal>
    </HorizonShell>
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  const emeraldTint = isLight ? "#ECFDF5" : "#0D241C";
  const dangerTint = isLight ? "#FEF2F2" : "#2C0B12";
  const dangerFg = isLight ? "#991B1B" : "#FECDD3";

  return StyleSheet.create({
    flex: { flex: 1 },
    content: { gap: 10, paddingBottom: 18 },
    center: {
      flex: 1,
      minHeight: 200,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      padding: 20,
    },
    hintText: { color: palette.textMuted, fontSize: 12 },
    screenHintText: { color: "#93959D", fontSize: 12 },
    errorBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: dangerTint,
      borderColor: palette.danger,
      borderWidth: 1,
      padding: 10,
      borderRadius: 12,
    },
    errorText: {
      color: dangerFg,
      fontSize: 12,
    },
    ackText: {
      color: palette.emerald,
      backgroundColor: emeraldTint,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      fontSize: 11,
      overflow: "hidden",
    },
    disabledCard: {
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
      borderRadius: 16,
      padding: 16,
      gap: 10,
    },
    disabledTitle: { color: palette.text, fontSize: 15, fontWeight: "700" },
    disabledDesc: { color: palette.textMuted, fontSize: 13, lineHeight: 19 },
    remViewCard: {
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 12,
      gap: 10,
    },
    remHeader: {
      flexDirection: "column",
      alignItems: "stretch",
      gap: 8,
    },
    remHeaderActions: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
      alignItems: "center",
      justifyContent: "flex-start",
    },
    targetSwitchRow: {
      flexDirection: "row",
      gap: 6,
      backgroundColor: palette.surface,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 4,
    },
    targetSwitchPill: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: "transparent",
    },
    targetSwitchPillActive: {
      backgroundColor: emeraldTint,
      borderColor: palette.emerald,
    },
    targetSwitchText: {
      color: palette.textSecondary,
      fontSize: 11.5,
      fontWeight: "700",
    },
    targetSwitchTextActive: {
      color: palette.emerald,
    },
    remTitle: { color: palette.text, fontSize: 12.5, fontWeight: "700" },
    remTelemetry: { color: palette.emerald, fontSize: 11, fontWeight: "600", marginTop: 2 },
    miniPill: {
      flexDirection: "row",
      gap: 4,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 6,
      alignItems: "center",
      justifyContent: "center",
    },
    miniPillLocked: {
      backgroundColor: emeraldTint,
      borderColor: palette.emerald,
    },
    miniPillText: { color: palette.textSecondary, fontSize: 11, fontWeight: "700" },
    miniPillTextLocked: { color: palette.emerald },
    miniMac: {
      width: "100%",
      height: 205,
      backgroundColor: "#08090A",
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    miniMacPlaceholder: { alignItems: "center", gap: 8 },
    screenImage: { width: "100%", height: "100%" },
    virtualCursorWrap: {
      position: "absolute",
      zIndex: 10,
      width: 20,
      height: 22,
    },
    trackpadCard: {
      minHeight: 190,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 16,
      padding: 10,
      gap: 6,
    },
    trackpadCardLocked: {
      borderColor: palette.emerald,
    },
    trackpadTopRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    trackpadPad: {
      flex: 1,
      minHeight: 140,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 10,
      paddingBottom: 8,
      gap: 8,
    },
    trackpadDragBtn: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    trackpadLockBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: emeraldTint,
      borderColor: palette.emerald,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    trackpadLockBadgeText: { color: palette.emerald, fontSize: 10, fontWeight: "700" },
    trackpadTitle: { color: palette.text, fontSize: 14, fontWeight: "700" },
    trackpadSub: { color: palette.textMuted, fontSize: 11.5, textAlign: "center" },
    keyActionsRow: { flexDirection: "row", gap: 6 },
    keyActionBtn: {
      flex: 1,
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      paddingVertical: 11,
      paddingHorizontal: 6,
      alignItems: "center",
      gap: 5,
    },
    keyActionBtnActive: {
      borderColor: palette.sky,
      backgroundColor: palette.surfaceActive,
    },
    keyActionLabel: { color: palette.textSecondary, fontSize: 11, fontWeight: "700" },
    sectionLabel: {
      color: palette.textSubtle,
      fontSize: 10.5,
      fontWeight: "700",
      textTransform: "uppercase",
      letterSpacing: 0.7,
    },
    chipRow: { flexDirection: "row", flexGrow: 0 },
    wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    chip: {
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      borderRadius: 999,
      paddingHorizontal: 11,
      paddingVertical: 6,
      marginRight: 6,
    },
    chipActive: { borderColor: palette.accent, backgroundColor: palette.surfaceActive },
    chipText: { color: palette.textSecondary, fontSize: 11.5, fontWeight: "600" },
    chipTextActive: { color: palette.text },
    activeWindowText: {
      color: palette.emerald,
      backgroundColor: emeraldTint,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 6,
      fontSize: 11.5,
      fontWeight: "600",
    },
    appsScrollList: {
      maxHeight: 200,
    },
    appRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.surface,
      marginBottom: 6,
    },
    appRowActive: {
      borderColor: palette.emerald,
      backgroundColor: emeraldTint,
    },
    appRowName: { color: palette.text, fontSize: 13, fontWeight: "600" },
    appRowSub: { color: palette.textMuted, fontSize: 10.5 },
    inputRow: { flexDirection: "row", gap: 8, alignItems: "center" },
    input: {
      flex: 1,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      color: palette.text,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 13,
    },
    clipboardInput: { minHeight: 72, textAlignVertical: "top" },
    clipboardActions: { flexDirection: "row", gap: 10, justifyContent: "flex-end" },
    primaryBtn: {
      backgroundColor: palette.dockActiveBg,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 999,
      alignItems: "center",
    },
    primaryBtnText: { color: palette.dockActiveFg, fontSize: 13, fontWeight: "700" },
    secondaryBtn: {
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 999,
      alignItems: "center",
    },
    secondaryBtnText: { color: palette.text, fontSize: 13, fontWeight: "600" },
    modalBackdrop: {
      flex: 1,
      backgroundColor: isLight ? "rgba(15, 16, 19, 0.45)" : "rgba(5, 6, 10, 0.85)",
      justifyContent: "flex-end",
    },
    modalSheet: {
      backgroundColor: palette.card,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderTopWidth: 1,
      borderColor: palette.borderStrong,
      paddingHorizontal: 18,
      paddingTop: 10,
      paddingBottom: 28,
      gap: 10,
    },
    sheetHandle: {
      width: 38,
      height: 4,
      borderRadius: 99,
      backgroundColor: isLight ? "#CBD5E1" : "#383A42",
      alignSelf: "center",
      marginBottom: 4,
    },
    modalTitle: { color: palette.text, fontSize: 15, fontWeight: "700" },
    fsRoot: {
      flex: 1,
      backgroundColor: "#05060A",
      paddingTop: 48,
      paddingBottom: 18,
    },
    fsTopBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 12,
      paddingBottom: 8,
    },
    fsTitle: { color: "#F8FAFC", fontSize: 12.5, fontWeight: "700" },
    fsSubTitle: { color: "#94A3B8", fontSize: 10, fontWeight: "600", marginTop: 1 },
    fsBarPills: { flexDirection: "row", gap: 6, alignItems: "center" },
    fsPill: {
      flexDirection: "row",
      gap: 4,
      alignItems: "center",
      borderWidth: 1,
      borderColor: "#334155",
      backgroundColor: "#0F172A",
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    fsPillActive: {
      flexDirection: "row",
      gap: 4,
      alignItems: "center",
      borderWidth: 1,
      borderColor: "#10B981",
      backgroundColor: "#064E3B",
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    fsPillText: { color: "#CBD5E1", fontSize: 11, fontWeight: "700" },
    fsPillTextActive: { color: "#ECFDF5", fontSize: 11, fontWeight: "700" },
    fsCanvas: {
      flex: 1,
      backgroundColor: "#000000",
      justifyContent: "center",
      alignItems: "center",
    },
    fsHudRestoreBtn: {
      position: "absolute",
      zIndex: 30,
      borderWidth: 1,
      borderColor: "#334155",
      backgroundColor: "rgba(15, 23, 42, 0.85)",
      borderRadius: 999,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    fsDrawer: {
      backgroundColor: "#0F172A",
      borderTopWidth: 1,
      borderTopColor: "#1E293B",
      padding: 12,
      gap: 8,
    },
    fsDrawerTitle: { color: "#F8FAFC", fontSize: 12.5, fontWeight: "700" },
    fsInput: {
      flex: 1,
      backgroundColor: "#020617",
      borderWidth: 1,
      borderColor: "#334155",
      color: "#F8FAFC",
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 12.5,
    },
    fsBottomBar: {
      paddingHorizontal: 12,
      paddingTop: 8,
    },
  });
}
