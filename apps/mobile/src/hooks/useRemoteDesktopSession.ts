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
import type { AdminPinChallengeHandler, SapBotMobileClient } from "../client";
import { triggerHaptic } from "../components/MobileMotion";
import type { RunningMacApp } from "../constants/remoteHotkeys";
import type { MobileTranslator, SapBotMobileStrings } from "../i18n";

export function useRemoteDesktopSession({
  client,
  remoteDesktopAdminPin,
  requestAdminUnlock,
  strings,
  t,
}: {
  client: SapBotMobileClient | null;
  remoteDesktopAdminPin: string;
  requestAdminUnlock: AdminPinChallengeHandler;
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
  const [switchingDisplay, setSwitchingDisplay] = useState(false);

  const [runningApps, setRunningApps] = useState<RunningMacApp[]>([]);
  const [activeWindowTitle, setActiveWindowTitle] = useState<string | null>(null);
  const [loadingApps, setLoadingApps] = useState(false);

  const clientRef = useRef(client);
  clientRef.current = client;
  const adminPinRef = useRef(remoteDesktopAdminPin);
  adminPinRef.current = remoteDesktopAdminPin;
  const unlockRef = useRef(requestAdminUnlock);
  unlockRef.current = requestAdminUnlock;
  const [initialScope] = useState(() => new AbortController());
  const scopeRef = useRef(initialScope);
  const targetRef = useRef<"host" | "mac-node">("host");
  const busyRef = useRef(false);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const tRef = useRef(t);
  tRef.current = t;

  const prompt = useCallback(
    () => ({
      label: stringsRef.current.rdAuthorize,
      signal: scopeRef.current.signal,
    }),
    [],
  );

  const sessionIdRef = useRef<string | null>(null);
  const sessionPinRef = useRef<string | undefined>(undefined);
  const mountedRef = useRef(true);
  const connectSeqRef = useRef(0);
  const displaySwitchSeqRef = useRef(0);
  const appsRefreshSeqRef = useRef(0);
  const pendingFrameRef = useRef<RemoteDesktopFrame | null>(null);
  const pendingFrameSeqRef = useRef<number>(0);
  const frameRafRef = useRef<number | null>(null);
  const frameFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoReconnectAtRef = useRef(0);
  const socketRef = useRef<{
    updateParams: (params: { displayId?: string; fps?: number; maxWidth?: number }) => void;
    sendInput: (payload: RemoteDesktopInput | Record<string, unknown>) => boolean;
    probe: () => void;
    close: () => void;
  } | null>(null);

  const clearPendingFrame = useCallback(() => {
    if (frameRafRef.current !== null) {
      cancelAnimationFrame(frameRafRef.current);
      frameRafRef.current = null;
    }
    if (frameFallbackTimerRef.current !== null) {
      clearTimeout(frameFallbackTimerRef.current);
      frameFallbackTimerRef.current = null;
    }
    pendingFrameRef.current = null;
  }, []);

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
    const frameSeq = pendingFrameSeqRef.current;
    pendingFrameRef.current = null;
    if (latest && frameSeq === connectSeqRef.current) {
      setH264Meta(null);
      setActiveCodec("jpeg");
      setFrame(latest);
      setErrorText(null);
    }
  }, []);

  const scheduleFrameFlush = useCallback(
    (nextFrame: RemoteDesktopFrame, seq: number) => {
      if (!mountedRef.current || connectSeqRef.current !== seq) return;
      recordStreamStats(nextFrame.byteLength ?? nextFrame.imageBase64.length);
      pendingFrameRef.current = nextFrame;
      pendingFrameSeqRef.current = seq;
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
    async (overrideTarget?: RemoteDesktopTarget, unlockedPin?: string): Promise<boolean> => {
      scopeRef.current.abort();
      scopeRef.current = new AbortController();
      const seq = ++connectSeqRef.current;
      displaySwitchSeqRef.current += 1;
      appsRefreshSeqRef.current += 1;
      clearPendingFrame();
      if (!client) {
        setLoading(false);
        return false;
      }
      const isCurrent = () =>
        mountedRef.current && connectSeqRef.current === seq && clientRef.current === client;
      const targetToUse = typeof overrideTarget === "string" ? overrideTarget : selectedTargetRef.current;
      setLoading(true);
      setSwitchingDisplay(false);
      setStreamState("connecting");
      setErrorText(null);
      busyRef.current = true;
      const activePin = unlockedPin || adminPinRef.current.trim() || undefined;

      try {
        const [nextStatus, nextMacNode] = await Promise.all([
          client.getRemoteDesktopStatus(activePin, targetToUse, prompt()),
          client.getMacNodeStatus().catch(() => null),
        ]);
        if (!isCurrent()) return true;
        const resolvedTarget =
          nextStatus.activeTarget ??
          (targetToUse === "host"
            ? "host"
            : nextMacNode?.connected && nextMacNode.allowRemoteDesktopRelay
              ? "mac-node"
              : "host");
        targetRef.current = resolvedTarget;
        setStatus(nextStatus);
        setMacNodeStatus(nextMacNode);
        if (!nextStatus.enabled) {
          socketRef.current?.close();
          socketRef.current = null;
          h264GopBufferRef.current = [];
          clearPendingFrame();
          setStreamState("idle");
          setH264Meta(null);
          setRunningApps([]);
          setActiveWindowTitle(null);
          const prevSessionId = sessionIdRef.current;
          const prevSessionPin = sessionPinRef.current ?? activePin;
          sessionIdRef.current = null;
          sessionPinRef.current = undefined;
          if (prevSessionId) {
            await client.closeRemoteDesktopSession(prevSessionId, prevSessionPin).catch(() => {});
            if (!isCurrent()) return true;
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
        const prevSessionPin = sessionPinRef.current ?? activePin;
        if (prevSessionId) {
          sessionIdRef.current = null;
          sessionPinRef.current = undefined;
          await client.closeRemoteDesktopSession(prevSessionId, prevSessionPin).catch(() => {});
          if (!isCurrent()) return true;
        }

        const created = await client.createRemoteDesktopSession(
          {
            clientName: "SapBot Mobile",
            displayId: initialDisplayId,
            fps: fpsRef.current,
            maxWidth: 1080,
            target: resolvedTarget,
          },
          unlockedPin || adminPinRef.current.trim() || undefined,
          prompt(),
        );
        if (!isCurrent()) {
          await client.closeRemoteDesktopSession(created.id, activePin).catch(() => {});
          return true;
        }
        const streamPin = unlockedPin || adminPinRef.current.trim() || undefined;
        setFrame(null);
        setSession(created);
        sessionIdRef.current = created.id;
        sessionPinRef.current = streamPin;

        h264GopBufferRef.current = [];
        clearPendingFrame();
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
            adminPin: streamPin,
          },
          {
            onFrame: (nextFrame) => {
              if (!isCurrent()) return;
              scheduleFrameFlush(nextFrame, seq);
            },
            onVideoPacket: (packet) => {
              if (!isCurrent()) return;
              recordStreamStats(packet.payload.byteLength);
              if (packet.meta.codec !== "h264") return;
              clearPendingFrame();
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
            onAck: (ok, summary) => {
              if (!isCurrent()) return;
              if (ok) setAckNote(summary);
              else setErrorText(summary);
            },
            onAdminPinRequired: async (reason) => {
              if (!isCurrent() || busyRef.current) return;
              busyRef.current = true;
              const result = await unlockRef.current({
                path: "/ws/remote-desktop",
                method: "GET",
                error: reason,
                prompt: prompt(),
              });
              if (!isCurrent()) return;
              busyRef.current = false;
              if (result?.pin) void loadAndConnect(targetToUse, result.pin);
            },
            onSessionExpired: () => {
              if (!isCurrent()) return;
              const now = Date.now();
              if (now - lastAutoReconnectAtRef.current < 3_000) return;
              lastAutoReconnectAtRef.current = now;
              setAckNote(stringsRef.current.rdSessionRefreshedAuto);
              void loadAndConnect();
            },
            onError: (message) => {
              if (!isCurrent()) return;
              setErrorText(message);
            },
            onStateChange: (state) => {
              if (!isCurrent()) return;
              setStreamState(state);
            },
          },
        );
        return true;
      } catch (err) {
        if (!isCurrent()) return true;
        const msg = err instanceof Error ? err.message : stringsRef.current.rdFailedStartSession;
        setStreamState("error");
        setErrorText(msg);
        return false;
      } finally {
        if (isCurrent()) {
          busyRef.current = false;
          setLoading(false);
        }
      }
    },
    [clearPendingFrame, client, prompt, recordStreamStats, scheduleFrameFlush],
  );

  useEffect(() => {
    mountedRef.current = true;
    selectedDisplayIdRef.current = undefined;
    selectedTargetRef.current = "auto";
    preferJpegFallbackRef.current = false;
    h264GopBufferRef.current = [];
    statsWindowRef.current = { frames: 0, bytes: 0, startedAt: Date.now() };
    displaySwitchSeqRef.current += 1;
    appsRefreshSeqRef.current += 1;
    clearPendingFrame();
    setSelectedDisplayId(undefined);
    setSelectedTarget("auto");
    setSession(null);
    setFrame(null);
    setH264Meta(null);
    setActiveCodec("h264");
    setStreamState("idle");
    setStreamStats({ actualFps: 0, kbps: 0 });
    setStatus(null);
    setMacNodeStatus(null);
    setRunningApps([]);
    setActiveWindowTitle(null);
    setLoadingApps(false);
    setErrorText(null);
    setAckNote(null);
    void loadAndConnect("auto");
    return () => {
      mountedRef.current = false;
      scopeRef.current.abort();
      connectSeqRef.current += 1;
      displaySwitchSeqRef.current += 1;
      appsRefreshSeqRef.current += 1;
      clearPendingFrame();
      h264GopBufferRef.current = [];
      socketRef.current?.close();
      socketRef.current = null;
      const activeId = sessionIdRef.current;
      const activePin = sessionPinRef.current;
      sessionIdRef.current = null;
      sessionPinRef.current = undefined;
      if (client && activeId) {
        void client.closeRemoteDesktopSession(activeId, activePin).catch(() => {});
      }
    };
  }, [clearPendingFrame, client, loadAndConnect]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" || !mountedRef.current || !client || busyRef.current) return;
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
      if (
        !client ||
        clientRef.current !== client ||
        !mountedRef.current ||
        scopeRef.current.signal.aborted ||
        (input.sessionId && input.sessionId !== sessionIdRef.current) ||
        (input.target && input.target !== targetRef.current) ||
        (input.type === "mouse" && input.displayId && input.displayId !== selectedDisplayIdRef.current)
      )
        return null;
      const connSeq = connectSeqRef.current;
      const isCurrent = () =>
        mountedRef.current && clientRef.current === client && connectSeqRef.current === connSeq;
      const payloadWithTarget = { ...input, target: targetRef.current };
      if (!options?.preferHttp && socketRef.current?.sendInput(payloadWithTarget)) {
        return null;
      }
      try {
        const res = await client.sendRemoteDesktopInput(
          payloadWithTarget,
          adminPinRef.current.trim() || undefined,
          prompt(),
        );
        if (!isCurrent()) return null;
        if (!options?.silent) {
          setAckNote(res.summary);
        }
        return res;
      } catch (err) {
        if (!isCurrent()) return null;
        const msg = err instanceof Error ? err.message : stringsRef.current.rdFailedSendInput;
        if (!options?.silent) {
          setErrorText(msg);
        }
        throw err;
      }
    },
    [client, prompt],
  );

  const handleSwitchDisplay = async (displayId: string) => {
    const activeClient = client;
    const activeSessionId = session?.id;
    if (displayId === selectedDisplayIdRef.current) return;
    const connSeq = connectSeqRef.current;
    const reqSeq = ++displaySwitchSeqRef.current;
    const isCurrent = () =>
      mountedRef.current &&
      clientRef.current === activeClient &&
      connectSeqRef.current === connSeq &&
      displaySwitchSeqRef.current === reqSeq;
    const prevDisplayId = selectedDisplayIdRef.current;
    setSwitchingDisplay(true);
    selectedDisplayIdRef.current = displayId;
    setSelectedDisplayId(displayId);
    if (activeClient && activeSessionId) {
      const targetArg = targetRef.current;
      try {
        await activeClient.selectRemoteDesktopDisplay(
          activeSessionId,
          displayId,
          adminPinRef.current.trim() || undefined,
          targetArg,
          prompt(),
        );
        if (!isCurrent()) return;
      } catch (err) {
        if (!isCurrent()) return;
        selectedDisplayIdRef.current = prevDisplayId;
        setSelectedDisplayId(prevDisplayId);
        setSwitchingDisplay(false);
        const msg = err instanceof Error ? err.message : stringsRef.current.rdFailedSwitchDisplay;
        setErrorText(msg);
        return;
      }
    }
    if (isCurrent()) {
      socketRef.current?.updateParams({ displayId });
      setSwitchingDisplay(false);
    }
  };

  const handleSwitchFps = (nextFps: number) => {
    fpsRef.current = nextFps;
    setFps(nextFps);
    socketRef.current?.updateParams({ fps: nextFps });
  };

  const handleSwitchTarget = (nextTarget: "host" | "mac-node", currentActiveTarget: "host" | "mac-node") => {
    if (nextTarget === currentActiveTarget && status?.enabled) return;
    const activeClient = client;
    const prevTarget = selectedTargetRef.current;
    const prevDisplayId = selectedDisplayIdRef.current;
    triggerHaptic("selection");
    clearPendingFrame();
    h264GopBufferRef.current = [];
    displaySwitchSeqRef.current += 1;
    appsRefreshSeqRef.current += 1;
    selectedTargetRef.current = nextTarget;
    setSelectedTarget(nextTarget);
    selectedDisplayIdRef.current = undefined;
    setSelectedDisplayId(undefined);
    setFrame(null);
    setH264Meta(null);
    setRunningApps([]);
    setActiveWindowTitle(null);
    setAckNote(
      nextTarget === "host" ? stringsRef.current.rdSwitchingToVps : stringsRef.current.rdSwitchingToMac,
    );
    void loadAndConnect(nextTarget).then((ok) => {
      if (
        !ok &&
        mountedRef.current &&
        clientRef.current === activeClient &&
        selectedTargetRef.current === nextTarget
      ) {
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
    const connSeq = connectSeqRef.current;
    const reqSeq = ++appsRefreshSeqRef.current;
    const isCurrent = () =>
      mountedRef.current &&
      clientRef.current === client &&
      connectSeqRef.current === connSeq &&
      appsRefreshSeqRef.current === reqSeq;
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
      if (!isCurrent()) return;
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
      if (isCurrent()) {
        setLoadingApps(false);
      }
    }
  }, [client, sendRdInput, session?.id]);

  const handleOpenApp = async (appName: string, onSuccess?: () => void) => {
    const activeClient = client;
    const connSeq = connectSeqRef.current;
    const trimmed = appName.trim();
    if (!activeClient || !trimmed) return;
    try {
      await sendRdInput({
        type: "app",
        sessionId: session?.id,
        action: "open",
        appName: trimmed,
      });
      if (!mountedRef.current || clientRef.current !== activeClient || connectSeqRef.current !== connSeq) {
        return;
      }
      onSuccess?.();
      setAckNote(tRef.current("rdSwitchedToApp", { app: trimmed }));
    } catch {
      // sendRdInput already records errorText and prompts Admin PIN if required
    }
  };

  const enableRemoteDesktop = async () => {
    if (!client || busyRef.current || targetRef.current !== "host") return;
    const scope = prompt();
    setLoading(true);
    busyRef.current = true;
    try {
      await client.updateServerSettings(
        { remoteDesktopEnabled: true },
        adminPinRef.current || undefined,
        scope,
      );
      if (!scope.signal.aborted) await loadAndConnect();
    } catch (err) {
      if (scope.signal.aborted) return;
      setErrorText(err instanceof Error ? err.message : stringsRef.current.rdEnableFailed);
      busyRef.current = false;
      setLoading(false);
    }
  };

  const executeMacNodeKillSwitch = async () => {
    const activeClient = client;
    const isCurrent = () =>
      mountedRef.current &&
      clientRef.current === activeClient &&
      targetRef.current === "mac-node" &&
      sessionIdRef.current === session?.id;
    if (!activeClient || !isCurrent() || selectedTargetRef.current === "host") return;
    triggerHaptic("warning");
    try {
      const next = await activeClient.triggerMacNodeKillSwitch(
        stringsRef.current.rdKillSwitchReason,
        prompt(),
      );
      if (!isCurrent()) return;
      setMacNodeStatus(next);
      socketRef.current?.close();
      setAckNote(stringsRef.current.rdMacNodeDisconnected);
      void loadAndConnect();
    } catch (err) {
      if (!isCurrent()) return;
      setErrorText(err instanceof Error ? err.message : stringsRef.current.rdMacNodeDisconnectFailed);
    }
  };

  const handleMacNodeKillSwitch = () => {
    const title = stringsRef.current.rdKillSwitchTitle;
    const message = stringsRef.current.rdKillSwitchMessage;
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
      { text: stringsRef.current.cancel, style: "cancel" },
      {
        text: stringsRef.current.rdKillSwitchConfirm,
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
      clearPendingFrame();
      setH264Meta(null);
      setActiveCodec("jpeg");
      const safeFps = Math.min(8, fpsRef.current);
      if (safeFps !== fpsRef.current) {
        fpsRef.current = safeFps;
        setFps(safeFps);
      }
      setAckNote(stringsRef.current.rdCodecFallbackNotice);
      void loadAndConnect();
    },
    [clearPendingFrame, loadAndConnect],
  );

  const surfaceDimensions = useMemo(
    () => (h264Meta ? h264Meta : frame ? { width: frame.width, height: frame.height } : null),
    [h264Meta, frame],
  );

  return {
    status,
    activeTarget: targetRef.current,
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
    switchingDisplay,
    runningApps,
    activeWindowTitle,
    loadingApps,
    enableRemoteDesktop,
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
    handleMacNodeKillSwitch,
  };
}

export type RemoteSession = ReturnType<typeof useRemoteDesktopSession>;
