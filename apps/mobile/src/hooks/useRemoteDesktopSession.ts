import type {
  MacNodeStatus,
  RemoteDesktopFrame,
  RemoteDesktopInput,
  RemoteDesktopSession,
  RemoteDesktopStatus,
  RemoteDesktopTarget,
  RemoteDesktopVideoPacket,
} from "@sapbot/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, Platform } from "react-native";
import type { SapBotMobileClient } from "../client";
import { triggerHaptic } from "../components/MobileMotion";
import type { RunningMacApp } from "../constants/remoteHotkeys";
import type { MobileTranslator, SapBotMobileStrings } from "../i18n";
import type { PairedHostConfig } from "../pairing";

export function useRemoteDesktopSession({
  client,
  host,
  remoteDesktopAdminPin,
  setRemoteDesktopAdminPin,
  strings,
  t,
}: {
  client: SapBotMobileClient | null;
  host: PairedHostConfig | null;
  remoteDesktopAdminPin: string;
  setRemoteDesktopAdminPin: (pin: string) => void;
  strings: SapBotMobileStrings;
  t: MobileTranslator;
}) {
  const [status, setStatus] = useState<RemoteDesktopStatus | null>(null);
  const [macNodeStatus, setMacNodeStatus] = useState<MacNodeStatus | null>(null);
  const [session, setSession] = useState<RemoteDesktopSession | null>(null);
  const [frame, setFrame] = useState<RemoteDesktopFrame | null>(null);
  const [h264Meta, setH264Meta] = useState<{ width: number; height: number } | null>(null);
  const [activeCodec, setActiveCodec] = useState<"h264" | "jpeg">("h264");
  const [streamStats, setStreamStats] = useState<{ actualFps: number; kbps: number }>({
    actualFps: 0,
    kbps: 0,
  });
  const [selectedDisplayId, setSelectedDisplayId] = useState<string | undefined>(undefined);
  const [selectedTarget, setSelectedTarget] = useState<RemoteDesktopTarget>("auto");
  const [fps, setFps] = useState<number>(15);
  const selectedDisplayIdRef = useRef<string | undefined>(selectedDisplayId);
  const selectedTargetRef = useRef<RemoteDesktopTarget>(selectedTarget);
  const fpsRef = useRef<number>(fps);
  const preferJpegFallbackRef = useRef<boolean>(false);
  const h264ListenersRef = useRef<Set<(packet: RemoteDesktopVideoPacket) => void>>(new Set());
  const h264GopBufferRef = useRef<RemoteDesktopVideoPacket[]>([]);
  const statsWindowRef = useRef<{ frames: number; bytes: number; startedAt: number }>({
    frames: 0,
    bytes: 0,
    startedAt: Date.now(),
  });

  const [streamState, setStreamState] = useState<string>("idle");
  const streamStateRef = useRef(streamState);
  streamStateRef.current = streamState;
  const [errorText, setErrorText] = useState<string | null>(null);
  const [ackNote, setAckNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [runningApps, setRunningApps] = useState<RunningMacApp[]>([]);
  const [activeWindowTitle, setActiveWindowTitle] = useState<string | null>(null);
  const [loadingApps, setLoadingApps] = useState(false);

  const adminPinRef = useRef(remoteDesktopAdminPin);
  adminPinRef.current = remoteDesktopAdminPin;
  const [adminPinPromptOpen, setAdminPinPromptOpen] = useState(false);
  const [adminPinDraft, setAdminPinDraft] = useState("");
  const [adminPinPromptNote, setAdminPinPromptNote] = useState<string | null>(null);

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
    probe: () => void;
    close: () => void;
  } | null>(null);

  const recordStreamStats = useCallback((byteLength: number) => {
    const win = statsWindowRef.current;
    win.frames += 1;
    win.bytes += byteLength;
    const now = Date.now();
    const elapsed = now - win.startedAt;
    if (elapsed >= 1000) {
      if (mountedRef.current) {
        setStreamStats({
          actualFps: Math.round((win.frames * 1000) / elapsed),
          kbps: Math.round((win.bytes * 1000) / elapsed / 1024),
        });
      }
      statsWindowRef.current = { frames: 0, bytes: 0, startedAt: now };
    }
  }, []);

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
      setH264Meta(null);
      setActiveCodec("jpeg");
      setFrame(latest);
      setErrorText(null);
    }
  }, []);

  const scheduleFrameFlush = useCallback(
    (nextFrame: RemoteDesktopFrame) => {
      recordStreamStats(nextFrame.byteLength ?? nextFrame.imageBase64.length);
      pendingFrameRef.current = nextFrame;
      if (frameRafRef.current !== null || frameFallbackTimerRef.current !== null) return;
      frameRafRef.current = requestAnimationFrame(flushPendingFrame);
      frameFallbackTimerRef.current = setTimeout(flushPendingFrame, 64);
    },
    [flushPendingFrame, recordStreamStats],
  );

  const subscribeH264Packets = useCallback((listener: (packet: RemoteDesktopVideoPacket) => void) => {
    h264ListenersRef.current.add(listener);
    return () => {
      h264ListenersRef.current.delete(listener);
    };
  }, []);

  const getBufferedH264Gop = useCallback(() => h264GopBufferRef.current, []);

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
          socketRef.current?.close();
          socketRef.current = null;
          setStreamState("idle");
          const prevSessionId = sessionIdRef.current;
          sessionIdRef.current = null;
          if (prevSessionId) {
            await client.closeRemoteDesktopSession(prevSessionId, activePin).catch(() => {});
          }
          setSession(null);
          setFrame(null);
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

        h264GopBufferRef.current = [];
        setH264Meta(null);
        setActiveCodec(preferJpegFallbackRef.current ? "jpeg" : "h264");

        socketRef.current?.close();
        socketRef.current = client.connectRemoteDesktopStream(
          {
            sessionId: created.id,
            displayId: created.displayId,
            fps: created.fps,
            maxWidth: created.maxWidth,
            encoding: preferJpegFallbackRef.current ? "binary" : "h264",
            target: resolvedTarget,
            adminPin: activePin,
          },
          {
            onFrame: (nextFrame) => {
              if (!mountedRef.current || connectSeqRef.current !== seq) return;
              scheduleFrameFlush(nextFrame);
            },
            onVideoPacket: (packet) => {
              if (!mountedRef.current || connectSeqRef.current !== seq) return;
              recordStreamStats(packet.payload.byteLength);
              if (packet.meta.codec !== "h264") return;
              if (packet.meta.keyframe) {
                h264GopBufferRef.current = [packet];
              } else if (h264GopBufferRef.current.length > 0 && h264GopBufferRef.current.length < 90) {
                h264GopBufferRef.current.push(packet);
              }
              setFrame(null);
              setActiveCodec("h264");
              setErrorText(null);
              setH264Meta((prev) =>
                prev && prev.width === packet.meta.width && prev.height === packet.meta.height
                  ? prev
                  : { width: packet.meta.width, height: packet.meta.height },
              );
              for (const listener of h264ListenersRef.current) {
                listener(packet);
              }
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
      recordStreamStats,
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
      if (streamStateRef.current === "connected" && socketRef.current) {
        socketRef.current.probe();
        return;
      }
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

  const handleSwitchTarget = (nextTarget: "host" | "mac-node", currentActiveTarget: "host" | "mac-node") => {
    if (nextTarget === currentActiveTarget && status?.enabled) return;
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

  const handleOpenApp = async (appName: string, onSuccess?: () => void) => {
    const trimmed = appName.trim();
    if (!client || !trimmed) return;
    try {
      await sendRdInput({
        type: "app",
        sessionId: session?.id,
        action: "open",
        appName: trimmed,
      });
      onSuccess?.();
      setAckNote(t("rdSwitchedToApp", { app: trimmed }));
    } catch {
      // sendRdInput already records errorText and prompts Admin PIN if required
    }
  };

  const handleSubmitAdminPin = () => {
    const trimmed = adminPinDraft.trim();
    if (!trimmed) return;
    adminPinRef.current = trimmed;
    setRemoteDesktopAdminPin(trimmed);
    setAdminPinDraft("");
    setAdminPinPromptOpen(false);
    setAdminPinPromptNote(null);
    void loadAndConnect();
  };

  const handleClearAdminPin = () => {
    adminPinRef.current = "";
    setRemoteDesktopAdminPin("");
    setAdminPinDraft("");
    setAdminPinPromptOpen(false);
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

  const reportH264Unsupported = useCallback(
    (_reason: string) => {
      if (preferJpegFallbackRef.current) return;
      preferJpegFallbackRef.current = true;
      h264GopBufferRef.current = [];
      setH264Meta(null);
      setActiveCodec("jpeg");
      const safeFps = Math.min(8, fpsRef.current);
      if (safeFps !== fpsRef.current) {
        fpsRef.current = safeFps;
        setFps(safeFps);
      }
      setAckNote(strings.rdCodecFallbackNotice);
      void loadAndConnect();
    },
    [loadAndConnect, strings.rdCodecFallbackNotice],
  );

  const surfaceDimensions = useMemo(
    () => (h264Meta ? h264Meta : frame ? { width: frame.width, height: frame.height } : null),
    [h264Meta, frame],
  );

  return {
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
  };
}
