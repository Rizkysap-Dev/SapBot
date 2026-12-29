import type {
  RemoteDesktopFrame,
  RemoteDesktopInput,
  RemoteDesktopSession,
  RemoteDesktopStatus,
  RemoteDesktopTarget,
} from "@sapbot/contracts";
import {
  Check,
  Clipboard,
  ClipboardPaste,
  Copy,
  Eye,
  Keyboard,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  RefreshCw,
  Send,
  Server,
  ShieldAlert,
  Terminal,
  Unlock,
  X,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RemoteConnectionState, RemoteDesktopStreamStateEvent } from "../../../shared/desktop-api.js";
import { RemoteDesktopInputCoalescer } from "../../../shared/remote-desktop-input.js";
import { useI18n } from "../i18n.js";
import { isDarwinPlatform } from "../utils/platform-labels.js";
import { BiometricAdminPinControl } from "./BiometricAdminPinControl.js";
import { K3Checkbox } from "./K3Primitives.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";

export interface RemoteDesktopViewerProps {
  remoteState: RemoteConnectionState | null;
  onOpenServerSwitcher: () => void;
  onBackToAgents: () => void;
}

const FPS_OPTIONS = [4, 8, 12, 15, 24, 30] as const;
const WIDTH_OPTIONS = [960, 1280, 1600] as const;
const SUPPORTS_WEBCODECS_H264 =
  typeof VideoDecoder !== "undefined" && typeof EncodedVideoChunk !== "undefined";

function extractAvcCodecFromAnnexB(bytes: Uint8Array): string | null {
  for (let i = 0; i + 5 < bytes.byteLength; i += 1) {
    if (bytes[i] !== 0 || bytes[i + 1] !== 0) continue;
    let codeLen = 0;
    if (bytes[i + 2] === 1) {
      codeLen = 3;
    } else if (bytes[i + 2] === 0 && bytes[i + 3] === 1) {
      codeLen = 4;
    } else {
      continue;
    }
    const nalPos = i + codeLen;
    if (nalPos + 3 >= bytes.byteLength) break;
    const nalType = (bytes[nalPos] ?? 0) & 0x1f;
    if (nalType === 7) {
      const p = (bytes[nalPos + 1] ?? 0x42).toString(16).padStart(2, "0");
      const c = (bytes[nalPos + 2] ?? 0xc0).toString(16).padStart(2, "0");
      const l = (bytes[nalPos + 3] ?? 0x29).toString(16).padStart(2, "0");
      return `avc1.${p}${c}${l}`.toLowerCase();
    }
    i = nalPos;
  }
  return null;
}

interface StreamFrameMeta {
  codec: "h264" | "jpeg";
  width: number;
  height: number;
  byteLength: number;
}

const SPECIAL_KEY_MAP: Record<string, string> = {
  Enter: "enter",
  Backspace: "backspace",
  Tab: "tab",
  Escape: "escape",
  Delete: "forwarddelete",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
  " ": "space",
  F1: "F1",
  F2: "F2",
  F3: "F3",
  F4: "F4",
  F5: "F5",
  F6: "F6",
  F7: "F7",
  F8: "F8",
  F9: "F9",
  F10: "F10",
  F11: "F11",
  F12: "F12",
};

function clampUnit(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function RemoteDesktopViewer({
  remoteState,
  onOpenServerSwitcher,
  onBackToAgents,
}: RemoteDesktopViewerProps): React.JSX.Element {
  const { t } = useI18n();
  const isRemote = Boolean(remoteState && remoteState.activeServerId !== "local");

  const [target, setTarget] = useState<RemoteDesktopTarget>("host");
  const [status, setStatus] = useState<RemoteDesktopStatus | null>(null);
  const [session, setSession] = useState<RemoteDesktopSession | null>(null);
  const [frame, setFrame] = useState<RemoteDesktopFrame | null>(null);
  const [streamMeta, setStreamMeta] = useState<StreamFrameMeta | null>(null);
  const [jpegBlobUrl, setJpegBlobUrl] = useState<string | null>(null);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [streamStats, setStreamStats] = useState<{ actualFps: number; kbps: number }>({
    actualFps: 0,
    kbps: 0,
  });
  const [selectedDisplayId, setSelectedDisplayId] = useState<string | undefined>(undefined);
  const [fps, setFps] = useState<number>(SUPPORTS_WEBCODECS_H264 ? 15 : 8);
  const [maxWidth, setMaxWidth] = useState<number>(1280);
  const [preferBinaryFallback, setPreferBinaryFallback] = useState(false);
  const [paused, setPaused] = useState(false);

  // "controlEnabled": true = Ambil Kendali (interaktif), false = Mode Intip (view-only)
  const [controlEnabled, setControlEnabled] = useState(true);
  const [canvasFocused, setCanvasFocused] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [showToolsStrip, setShowToolsStrip] = useState(false);

  const [streamState, setStreamState] = useState<RemoteDesktopStreamStateEvent["state"]>("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [ackBanner, setAckBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  // Admin PIN inline prompt
  const [pinRequired, setPinRequired] = useState(false);
  const [pinDraft, setPinDraft] = useState("");
  const [pinSaveToProfile, setPinSaveToProfile] = useState(true);
  const [pinBusy, setPinBusy] = useState(false);
  const [overrideAdminPin, setOverrideAdminPin] = useState<string | undefined>(undefined);

  // Quick tools state
  const [quickText, setQuickText] = useState("");
  const [clipboardPreview, setClipboardPreview] = useState<string | null>(null);
  const [clipboardModalOpen, setClipboardModalOpen] = useState(false);
  const [copiedClipboardModal, setCopiedClipboardModal] = useState(false);
  const [appLaunchName, setAppLaunchName] = useState("chromium");
  const [activeWindowLabel, setActiveWindowLabel] = useState<string | null>(null);
  const [tapRing, setTapRing] = useState<{ x: number; y: number; seq: number; right?: boolean } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const decoderRef = useRef<{
    decoder: VideoDecoder;
    codec: string;
    width: number;
    height: number;
    waitingForKey: boolean;
  } | null>(null);
  const h264ErrorCountRef = useRef(0);
  const jpegBlobUrlRef = useRef<string | null>(null);
  const statsWindowRef = useRef<{ frames: number; bytes: number; startedAt: number }>({
    frames: 0,
    bytes: 0,
    startedAt: Date.now(),
  });
  const sessionIdRef = useRef<string | null>(null);
  const overrideAdminPinRef = useRef<string | undefined>(undefined);
  overrideAdminPinRef.current = overrideAdminPin;
  const seqRef = useRef(0);
  const tapSeqRef = useRef(0);
  const dragRef = useRef<{
    active: boolean;
    dragging: boolean;
    startX: number;
    startY: number;
    startNx: number;
    startNy: number;
    lastDragSentAt: number;
  }>({
    active: false,
    dragging: false,
    startX: 0,
    startY: 0,
    startNx: 0,
    startNy: 0,
    lastDragSentAt: 0,
  });
  const wheelPendingRef = useRef<{ dx: number; dy: number; nx: number; ny: number } | null>(null);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeServerName =
    remoteState?.activeProfile?.name ?? remoteState?.descriptor?.name ?? t("Remote VPS", "VPS Remote");

  const showAck = useCallback((ok: boolean, text: string) => {
    setAckBanner({ ok, text });
  }, []);

  useEffect(() => {
    if (!ackBanner) return;
    const timer = setTimeout(() => setAckBanner(null), 2600);
    return () => clearTimeout(timer);
  }, [ackBanner]);

  const sendInput = useCallback(
    async (payload: RemoteDesktopInput, options?: { expectData?: boolean }): Promise<string | null> => {
      if (!isRemote) return null;
      const withTarget: RemoteDesktopInput = {
        ...payload,
        ...(sessionIdRef.current && !payload.sessionId ? { sessionId: sessionIdRef.current } : {}),
        ...(target !== "auto" && !payload.target ? { target } : {}),
      };
      if (!options?.expectData && window.sapbot.remote?.sendRemoteDesktopStreamInput) {
        const sent = await window.sapbot.remote.sendRemoteDesktopStreamInput(withTarget).catch(() => false);
        if (sent) return null;
      }
      const result = await window.sapbot.sendRemoteDesktopInput(
        withTarget,
        overrideAdminPinRef.current || undefined,
      );
      if (result.summary) {
        showAck(result.ok, result.summary);
      }
      return result.data;
    },
    [isRemote, showAck, target],
  );

  const sendInputRef = useRef(sendInput);
  sendInputRef.current = sendInput;
  const coalescerRef = useRef<RemoteDesktopInputCoalescer | null>(null);
  if (!coalescerRef.current) {
    coalescerRef.current = new RemoteDesktopInputCoalescer({
      typeBatchMs: 16,
      maxTypeBatchChars: 32,
      dragCoalesceMs: 32,
      onDispatch: (payload) => {
        void sendInputRef.current(payload);
      },
    });
  }
  useEffect(() => {
    return () => {
      coalescerRef.current?.dispose();
    };
  }, []);

  const closeH264Decoder = useCallback(() => {
    const active = decoderRef.current;
    decoderRef.current = null;
    if (active) {
      try {
        if (active.decoder.state !== "closed") active.decoder.close();
      } catch {
        // Ignore decoder cleanup errors
      }
    }
  }, []);

  const revokeJpegBlobUrl = useCallback(() => {
    const prev = jpegBlobUrlRef.current;
    jpegBlobUrlRef.current = null;
    if (prev) URL.revokeObjectURL(prev);
    setJpegBlobUrl(null);
  }, []);

  useEffect(() => {
    return () => {
      closeH264Decoder();
      revokeJpegBlobUrl();
    };
  }, [closeH264Decoder, revokeJpegBlobUrl]);

  // Subscribe to zero-base64 binary video packets, legacy frame fallback, and stream state events
  useEffect(() => {
    const recordStats = (byteLength: number) => {
      const win = statsWindowRef.current;
      win.frames += 1;
      win.bytes += byteLength;
      const now = Date.now();
      const elapsed = now - win.startedAt;
      if (elapsed >= 1000) {
        setStreamStats({
          actualFps: Math.round((win.frames * 1000) / elapsed),
          kbps: Math.round((win.bytes * 1000) / elapsed / 1024),
        });
        statsWindowRef.current = { frames: 0, bytes: 0, startedAt: now };
      }
    };

    const offVideo = window.sapbot.onRemoteDesktopVideoPacket?.((packet) => {
      setErrorText(null);
      setPinRequired(false);
      recordStats(packet.payload.byteLength);

      if (packet.codec === "h264" && SUPPORTS_WEBCODECS_H264 && !preferBinaryFallback) {
        if (jpegBlobUrlRef.current) {
          revokeJpegBlobUrl();
        }
        setFrame(null);
        setStreamMeta({
          codec: "h264",
          width: packet.width,
          height: packet.height,
          byteLength: packet.payload.byteLength,
        });

        let entry = decoderRef.current;
        if (!entry && !packet.keyframe) {
          // Wait for an IDR keyframe with SPS/PPS before configuring VideoDecoder.
          return;
        }
        const detectedCodec = packet.keyframe ? extractAvcCodecFromAnnexB(packet.payload) : null;
        const targetCodec = detectedCodec ?? entry?.codec ?? "avc1.42c029";

        if (
          !entry ||
          entry.decoder.state === "closed" ||
          entry.width !== packet.width ||
          entry.height !== packet.height ||
          (detectedCodec !== null && entry.codec !== detectedCodec)
        ) {
          if (!packet.keyframe) {
            closeH264Decoder();
            return;
          }
          closeH264Decoder();
          const decoder = new VideoDecoder({
            output: (videoFrame) => {
              h264ErrorCountRef.current = 0;
              try {
                const canvas = canvasRef.current;
                if (canvas) {
                  if (
                    canvas.width !== videoFrame.displayWidth ||
                    canvas.height !== videoFrame.displayHeight
                  ) {
                    canvas.width = videoFrame.displayWidth;
                    canvas.height = videoFrame.displayHeight;
                  }
                  const ctx = canvas.getContext("2d", { alpha: false });
                  ctx?.drawImage(videoFrame, 0, 0, canvas.width, canvas.height);
                }
              } finally {
                videoFrame.close();
              }
            },
            error: () => {
              closeH264Decoder();
              h264ErrorCountRef.current += 1;
              if (h264ErrorCountRef.current >= 3) {
                setPreferBinaryFallback(true);
              }
            },
          });
          decoder.configure({
            codec: targetCodec,
            codedWidth: packet.width,
            codedHeight: packet.height,
            optimizeForLatency: true,
          });
          entry = {
            decoder,
            codec: targetCodec,
            width: packet.width,
            height: packet.height,
            waitingForKey: true,
          };
          decoderRef.current = entry;
        }

        if (entry.waitingForKey && !packet.keyframe) {
          return;
        }
        entry.waitingForKey = false;
        if (!packet.keyframe && entry.decoder.decodeQueueSize > 3) {
          // Drop backlogged delta frames and wait cleanly for the next IDR keyframe.
          entry.waitingForKey = true;
          return;
        }
        try {
          entry.decoder.decode(
            new EncodedVideoChunk({
              type: packet.keyframe ? "key" : "delta",
              timestamp: packet.seq * 33_333,
              data: packet.payload,
            }),
          );
        } catch {
          closeH264Decoder();
          h264ErrorCountRef.current += 1;
          if (h264ErrorCountRef.current >= 3) {
            setPreferBinaryFallback(true);
          }
        }
        return;
      }

      // Raw binary JPEG packet -> direct Blob URL with zero Base64 allocation
      closeH264Decoder();
      setFrame(null);
      setStreamMeta({
        codec: "jpeg",
        width: packet.width,
        height: packet.height,
        byteLength: packet.payload.byteLength,
      });
      const blobCopy = new Uint8Array(packet.payload.byteLength);
      blobCopy.set(packet.payload);
      const nextUrl = URL.createObjectURL(new Blob([blobCopy], { type: "image/jpeg" }));
      const prevUrl = jpegBlobUrlRef.current;
      jpegBlobUrlRef.current = nextUrl;
      setJpegBlobUrl(nextUrl);
      if (prevUrl) URL.revokeObjectURL(prevUrl);
    });

    const offFrame = window.sapbot.onRemoteDesktopFrame((nextFrame) => {
      closeH264Decoder();
      revokeJpegBlobUrl();
      setStreamMeta({
        codec: "jpeg",
        width: nextFrame.width,
        height: nextFrame.height,
        byteLength: nextFrame.byteLength,
      });
      setFrame(nextFrame);
      setErrorText(null);
      setPinRequired(false);
      recordStats(nextFrame.byteLength);
    });

    const offState = window.sapbot.onRemoteDesktopState((ev) => {
      setStreamState(ev.state);
      if (typeof ev.rttMs === "number") {
        setRttMs(ev.rttMs);
      }
      if (ev.state === "admin-pin-required") {
        setPinRequired(true);
        setErrorText(ev.error ?? t("Remote Admin PIN is required.", "Membutuhkan Remote Admin PIN."));
      } else if (ev.state === "error") {
        setErrorText(ev.error ?? t("Remote Desktop stream failed.", "Stream layar remote terputus."));
      } else if (ev.state === "connected") {
        setPinRequired(false);
        if (ev.error === null) setErrorText(null);
        if (ev.ackSummary) {
          showAck(ev.ackOk ?? true, ev.ackSummary);
        }
      } else if (ev.state === "disconnected") {
        setRttMs(null);
      }
    });

    return () => {
      offVideo?.();
      offFrame();
      offState();
    };
  }, [closeH264Decoder, preferBinaryFallback, revokeJpegBlobUrl, showAck, t]);

  // Connect & stream lifecycle
  const isHostStreamReady = remoteState?.status === "connected" || remoteState?.status === "reconnecting";
  useEffect(() => {
    const seq = ++seqRef.current;

    const cleanupSession = async () => {
      await window.sapbot.stopRemoteDesktopStream().catch(() => {});
      const prevId = sessionIdRef.current;
      sessionIdRef.current = null;
      if (prevId) {
        await window.sapbot
          .closeRemoteDesktopSession(prevId, overrideAdminPinRef.current || undefined)
          .catch(() => {});
      }
    };

    if (!isRemote || paused) {
      setLoading(false);
      closeH264Decoder();
      void cleanupSession();
      if (!isRemote) {
        setFrame(null);
        setStreamMeta(null);
        revokeJpegBlobUrl();
        setStatus(null);
        setSession(null);
        setErrorText(null);
        setPinRequired(false);
      }
      return;
    }

    if (!isHostStreamReady) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorText(null);

    void (async () => {
      try {
        await cleanupSession();
        if (cancelled || seq !== seqRef.current) return;

        const nextStatus = await window.sapbot.getRemoteDesktopStatus(target, overrideAdminPin || undefined);
        if (cancelled || seq !== seqRef.current) return;
        setStatus(nextStatus);
        setPinRequired(false);

        if (!nextStatus.enabled) {
          setErrorText(
            t(
              "Remote Desktop is disabled on this VPS. Ensure the VPS runs in desktop mode (runner-desktop / SAPBOT_DESKTOP_MODE=1).",
              "Remote Desktop belum aktif di VPS ini. Pastikan VPS dijalankan dengan mode desktop (runner-desktop / SAPBOT_DESKTOP_MODE=1).",
            ),
          );
          setLoading(false);
          return;
        }

        const displayToUse =
          selectedDisplayId && nextStatus.displays.some((d) => d.id === selectedDisplayId)
            ? selectedDisplayId
            : (nextStatus.displays.find((d) => d.isPrimary)?.id ?? nextStatus.displays[0]?.id);

        if (!displayToUse) {
          setErrorText(
            t(
              "No virtual or physical displays detected on target host.",
              "Tidak ada layar virtual/fisik yang terdeteksi di target ini.",
            ),
          );
          setLoading(false);
          return;
        }

        if (displayToUse !== selectedDisplayId) {
          setSelectedDisplayId(displayToUse);
        }

        const created = await window.sapbot.createRemoteDesktopSession({
          clientName: "SapBot Desktop (Mac)",
          displayId: displayToUse,
          fps,
          maxWidth,
          target,
          ...(overrideAdminPin ? { adminPin: overrideAdminPin } : {}),
        });
        if (cancelled || seq !== seqRef.current) {
          await window.sapbot
            .closeRemoteDesktopSession(created.id, overrideAdminPinRef.current || undefined)
            .catch(() => {});
          return;
        }
        sessionIdRef.current = created.id;
        setSession(created);

        await window.sapbot.startRemoteDesktopStream({
          sessionId: created.id,
          displayId: created.displayId,
          fps,
          maxWidth,
          encoding: SUPPORTS_WEBCODECS_H264 && !preferBinaryFallback ? "h264" : "binary",
          target,
          ...(overrideAdminPin ? { adminPin: overrideAdminPin } : {}),
        });
      } catch (err) {
        if (cancelled || seq !== seqRef.current) return;
        const msg =
          err instanceof Error ? err.message : t("Failed to connect screen.", "Gagal terhubung ke layar.");
        if (msg.toLowerCase().includes("admin pin")) {
          setPinRequired(true);
        }
        setErrorText(msg);
      } finally {
        if (!cancelled && seq === seqRef.current) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      void cleanupSession();
    };
    // We intentionally omit fps/maxWidth/selectedDisplayId so live param tweaks call updateRemoteDesktopStream without recreating session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isRemote,
    paused,
    remoteState?.activeServerId,
    isHostStreamReady,
    target,
    reconnectNonce,
    overrideAdminPin,
    preferBinaryFallback,
  ]);

  // Live update stream parameters without tearing down the WebSocket
  useEffect(() => {
    if (!isRemote || paused || streamState !== "connected") return;
    void window.sapbot
      .updateRemoteDesktopStream({
        ...(selectedDisplayId ? { displayId: selectedDisplayId } : {}),
        fps,
        maxWidth,
      })
      .catch((err) => {
        showAck(
          false,
          err instanceof Error
            ? err.message
            : t("Failed to update stream settings.", "Gagal mengubah pengaturan stream."),
        );
      });
  }, [fps, isRemote, maxWidth, paused, selectedDisplayId, showAck, streamState, t]);

  const computeImageCoords = useCallback((clientX: number, clientY: number) => {
    const surface = surfaceRef.current;
    if (!surface) return null;
    const rect = surface.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = clampUnit((clientX - rect.left) / rect.width);
    const ny = clampUnit((clientY - rect.top) / rect.height);
    const ringX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const ringY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    return { nx, ny, ringX, ringY };
  }, []);

  const triggerRing = useCallback((x: number, y: number, right = false) => {
    tapSeqRef.current += 1;
    setTapRing({ x, y, seq: tapSeqRef.current, right });
  }, []);

  useEffect(() => {
    if (!tapRing) return;
    const timer = setTimeout(() => setTapRing(null), 320);
    return () => clearTimeout(timer);
  }, [tapRing]);

  const hasMedia = Boolean(streamMeta || frame);

  // Non-passive wheel listener on the surface so trackpad/mouse scroll controls VPS without scrolling outer container
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !hasMedia) return;
    const handleWheel = (e: WheelEvent) => {
      if (!controlEnabled || paused || streamState !== "connected") return;
      const coords = computeImageCoords(e.clientX, e.clientY);
      if (!coords) return;
      e.preventDefault();
      e.stopPropagation();

      const prev = wheelPendingRef.current;
      wheelPendingRef.current = {
        dx: (prev?.dx ?? 0) + Math.round(e.deltaX),
        dy: (prev?.dy ?? 0) + Math.round(e.deltaY),
        nx: coords.nx,
        ny: coords.ny,
      };
      if (wheelTimerRef.current) return;
      wheelTimerRef.current = setTimeout(() => {
        wheelTimerRef.current = null;
        const batch = wheelPendingRef.current;
        wheelPendingRef.current = null;
        if (!batch) return;
        const scrollY = Math.max(-2000, Math.min(2000, -batch.dy));
        const scrollX = Math.max(-2000, Math.min(2000, -batch.dx));
        if (scrollY === 0 && scrollX === 0) return;
        coalescerRef.current?.dispatchImmediate({
          type: "mouse",
          action: "scroll",
          displayId: selectedDisplayId,
          nx: batch.nx,
          ny: batch.ny,
          scrollX,
          scrollY,
          deltaY: scrollY,
        });
      }, 45);
    };
    surface.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      surface.removeEventListener("wheel", handleWheel);
      if (wheelTimerRef.current) {
        clearTimeout(wheelTimerRef.current);
        wheelTimerRef.current = null;
      }
    };
  }, [computeImageCoords, controlEnabled, fullscreen, hasMedia, paused, selectedDisplayId, streamState]);

  // Guarantee mouse_up is dispatched when a drag is released outside the canvas or the window loses focus.
  useEffect(() => {
    const releaseStrandedDrag = (clientX?: number, clientY?: number) => {
      if (!dragRef.current.active) return;
      const wasDragging = dragRef.current.dragging;
      const fallbackNx = dragRef.current.startNx;
      const fallbackNy = dragRef.current.startNy;
      dragRef.current.active = false;
      dragRef.current.dragging = false;
      if (!wasDragging) return;
      const coords =
        typeof clientX === "number" && typeof clientY === "number"
          ? computeImageCoords(clientX, clientY)
          : null;
      coalescerRef.current?.dispatchImmediate({
        type: "mouse",
        action: "mouse_up",
        displayId: selectedDisplayId,
        nx: coords?.nx ?? fallbackNx,
        ny: coords?.ny ?? fallbackNy,
      });
    };
    const onWindowMouseUp = (e: MouseEvent) => {
      if (e.button !== 0 || !dragRef.current.active) return;
      // Only handle releases outside the surface; inside releases are handled by handleMouseUp.
      if (surfaceRef.current && e.target instanceof Node && surfaceRef.current.contains(e.target)) {
        return;
      }
      releaseStrandedDrag(e.clientX, e.clientY);
    };
    const onWindowBlur = () => {
      releaseStrandedDrag();
    };
    window.addEventListener("mouseup", onWindowMouseUp);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("mouseup", onWindowMouseUp);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [computeImageCoords, selectedDisplayId]);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    stageRef.current?.focus();
    if (!controlEnabled || paused || streamState !== "connected") return;
    const coords = computeImageCoords(e.clientX, e.clientY);
    if (!coords) return;

    if (e.button === 2) {
      e.preventDefault();
      triggerRing(coords.ringX, coords.ringY, true);
      coalescerRef.current?.dispatchImmediate({
        type: "mouse",
        action: "right_click",
        displayId: selectedDisplayId,
        nx: coords.nx,
        ny: coords.ny,
      });
      return;
    }

    if (e.button === 0) {
      e.preventDefault();
      dragRef.current = {
        active: true,
        dragging: false,
        startX: e.clientX,
        startY: e.clientY,
        startNx: coords.nx,
        startNy: coords.ny,
        lastDragSentAt: 0,
      };
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!controlEnabled || paused || streamState !== "connected") return;
    if (!dragRef.current.active) return;
    const coords = computeImageCoords(e.clientX, e.clientY);
    if (!coords) return;

    const dist = Math.hypot(e.clientX - dragRef.current.startX, e.clientY - dragRef.current.startY);
    if (!dragRef.current.dragging && dist > 6) {
      dragRef.current.dragging = true;
      coalescerRef.current?.dispatchImmediate({
        type: "mouse",
        action: "mouse_down",
        displayId: selectedDisplayId,
        nx: dragRef.current.startNx,
        ny: dragRef.current.startNy,
      });
    }

    if (dragRef.current.dragging) {
      coalescerRef.current?.enqueueDrag({
        displayId: selectedDisplayId,
        nx: coords.nx,
        ny: coords.ny,
      });
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!controlEnabled || paused || streamState !== "connected") return;
    if (e.button !== 0 || !dragRef.current.active) return;
    const wasDragging = dragRef.current.dragging;
    dragRef.current.active = false;
    dragRef.current.dragging = false;

    const coords = computeImageCoords(e.clientX, e.clientY);
    if (!coords) return;

    if (wasDragging) {
      coalescerRef.current?.dispatchImmediate({
        type: "mouse",
        action: "mouse_up",
        displayId: selectedDisplayId,
        nx: coords.nx,
        ny: coords.ny,
      });
      return;
    }

    triggerRing(coords.ringX, coords.ringY, false);
    const action = e.detail >= 2 ? "double_click" : "click";
    coalescerRef.current?.dispatchImmediate({
      type: "mouse",
      action,
      displayId: selectedDisplayId,
      nx: coords.nx,
      ny: coords.ny,
    });
  };

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!controlEnabled || paused || streamState !== "connected") return;
    if (e.nativeEvent.isComposing) return;
    // Do not hijack events coming from inputs/selects inside the toolbar
    const targetTag = (e.target as HTMLElement | null)?.tagName;
    if (targetTag === "INPUT" || targetTag === "TEXTAREA" || targetTag === "SELECT") return;

    const mods: string[] = [];
    if (e.ctrlKey) mods.push("ctrl");
    if (e.altKey) mods.push("alt");
    if (e.shiftKey) mods.push("shift");
    if (e.metaKey) mods.push("cmd");

    // Mac Cmd+V or Ctrl+V pastes clipboard directly into active target text focus
    const pasteFallbackKeys = isDarwinPlatform(activeTargetPlatform) ? ["cmd", "v"] : ["ctrl", "v"];
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "v") {
      e.preventDefault();
      if (navigator.clipboard?.readText) {
        void navigator.clipboard
          .readText()
          .then((clip) => {
            if (clip) {
              coalescerRef.current?.dispatchImmediate({ type: "keyboard", action: "paste", text: clip });
              return;
            }
            coalescerRef.current?.dispatchImmediate({
              type: "keyboard",
              action: "press_keys",
              keys: pasteFallbackKeys,
            });
          })
          .catch(() => {
            coalescerRef.current?.dispatchImmediate({
              type: "keyboard",
              action: "press_keys",
              keys: pasteFallbackKeys,
            });
          });
      } else {
        coalescerRef.current?.dispatchImmediate({
          type: "keyboard",
          action: "press_keys",
          keys: pasteFallbackKeys,
        });
      }
      return;
    }

    const mappedSpecial = SPECIAL_KEY_MAP[e.key];
    if (mappedSpecial) {
      e.preventDefault();
      if (mappedSpecial === "space" && mods.length === 0) {
        coalescerRef.current?.enqueueType(" ");
        return;
      }
      coalescerRef.current?.dispatchImmediate({
        type: "keyboard",
        action: "press_keys",
        keys: [...mods, mappedSpecial],
      });
      return;
    }

    if (e.ctrlKey || e.altKey || e.metaKey) {
      if (e.key.length === 1) {
        e.preventDefault();
        coalescerRef.current?.dispatchImmediate({
          type: "keyboard",
          action: "press_keys",
          keys: [...mods, e.key.toLowerCase()],
        });
      }
      return;
    }

    if (e.key.length === 1) {
      e.preventDefault();
      coalescerRef.current?.enqueueType(e.key);
    }
  };

  const handleSubmitQuickText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText) return;
    await sendInput({ type: "keyboard", action: "paste", text: quickText });
    setQuickText("");
  };

  const handleGetClipboard = async () => {
    try {
      const data = await sendInput({ type: "clipboard", action: "get" }, { expectData: true });
      const text = data ?? "";
      setClipboardPreview(text || t("(Clipboard is empty)", "(Clipboard kosong)"));
      if (text && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text).catch(() => {});
        showAck(true, t("Copied VPS clipboard to Mac.", "Clipboard VPS disalin ke Mac."));
      }
    } catch (err) {
      showAck(
        false,
        err instanceof Error ? err.message : t("Failed to read clipboard.", "Gagal membaca clipboard."),
      );
    }
  };

  const handlePasteMacClipboard = async () => {
    try {
      const clip = navigator.clipboard?.readText ? await navigator.clipboard.readText() : "";
      if (!clip) {
        showAck(false, t("Mac clipboard is empty.", "Clipboard Mac kosong."));
        return;
      }
      await sendInput({ type: "keyboard", action: "paste", text: clip });
      showAck(true, t("Pasted Mac clipboard to VPS.", "Clipboard Mac ditempel ke VPS."));
    } catch (err) {
      showAck(
        false,
        err instanceof Error ? err.message : t("Failed to read Mac clipboard.", "Gagal baca clipboard Mac."),
      );
    }
  };

  const handleOpenVpsApp = async (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    try {
      await sendInput({ type: "app", action: "open", appName: clean }, { expectData: true });
    } catch (err) {
      showAck(
        false,
        err instanceof Error ? err.message : t("Failed to launch app.", "Gagal membuka aplikasi."),
      );
    }
  };

  const handleCheckActiveWindow = async () => {
    try {
      const data = await sendInput({ type: "app", action: "active_window" }, { expectData: true });
      setActiveWindowLabel(data || t("Unknown window", "Jendela tidak diketahui"));
    } catch (err) {
      showAck(
        false,
        err instanceof Error ? err.message : t("Failed to check active window.", "Gagal cek jendela aktif."),
      );
    }
  };

  const handleSubmitAdminPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = pinDraft.trim();
    if (clean.length < 4) {
      setErrorText(t("Admin PIN must be at least 4 characters.", "Admin PIN minimal 4 karakter."));
      return;
    }
    setPinBusy(true);
    try {
      if (pinSaveToProfile && remoteState?.activeProfile?.id && window.sapbot.remote) {
        await window.sapbot.remote.updateProfile({
          id: remoteState.activeProfile.id,
          adminPin: clean,
        });
      }
      setOverrideAdminPin(clean);
      setPinRequired(false);
      setPinDraft("");
      setReconnectNonce((n) => n + 1);
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : t("Failed to apply Admin PIN.", "Gagal menyimpan Admin PIN."),
      );
    } finally {
      setPinBusy(false);
    }
  };

  const availableTargets = useMemo(() => {
    if (status?.availableTargets && status.availableTargets.length > 0) {
      return status.availableTargets;
    }
    return [
      {
        id: "host" as const,
        label: t("VPS Host Screen", "Layar VPS Host"),
        platform: remoteState?.descriptor?.platform ?? "linux",
        enabled: true,
        available: true,
      },
    ];
  }, [remoteState?.descriptor?.platform, status?.availableTargets, t]);
  const activeTargetPlatform =
    availableTargets.find((item) => item.id === target)?.platform ?? status?.platform ?? "linux";

  if (!isRemote) {
    return (
      <div className="flex h-full w-full flex-1 items-center justify-center p-6">
        <div className="k3-pane max-w-lg space-y-4 rounded-3xl p-7 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400">
            <Monitor className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-[var(--k3-text-primary)]">
              {t("Remote VPS Screen Not Connected", "Layar VPS Remote Belum Terhubung")}
            </h2>
            <p className="text-xs leading-relaxed text-[var(--k3-text-tertiary)]">
              {t(
                "You are currently controlling Local Mac. Switch to your Remote VPS profile to watch the live Linux virtual screen (sapbot-desktop) and take mouse/keyboard control directly from Mac.",
                "Saat ini App Mac sedang aktif pada Mac Lokal. Hubungkan atau pindah ke profil VPS Remote terlebih dahulu untuk mengintip layar virtual Linux (sapbot-desktop) secara live dan mengambil kendali mouse/keyboard langsung dari Mac.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={onOpenServerSwitcher}
              className="sapbot-linear-cta inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold"
            >
              <Server className="h-3.5 w-3.5" />
              <span>{t("Select / Connect VPS", "Pilih / Hubungkan VPS")}</span>
            </button>
            <button
              type="button"
              onClick={onBackToAgents}
              className="k3-cta-secondary rounded-xl px-4 py-2 text-xs font-medium"
            >
              {t("Back to Chat", "Kembali ke Chat")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const rootClassName = fullscreen
    ? "sapbot-always-dark fixed inset-0 z-50 flex flex-col bg-[var(--k3-bg-sidebar)] text-[var(--k3-text-primary)]"
    : "sapbot-always-dark flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden";
  const isClientMac = isDarwinPlatform();

  const viewerContent = (
    <div className={rootClassName}>
      {/* Top Toolbar */}
      <div
        className={`k3-pane flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] py-2.5 pr-4 ${
          fullscreen && isClientMac ? "app-drag-region pl-[88px]" : "pl-4"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
              streamState === "connected"
                ? "bg-emerald-500/15 text-emerald-400"
                : streamState === "connecting"
                  ? "bg-amber-500/15 text-amber-400"
                  : "k3-elevated text-[var(--k3-text-tertiary)]"
            }`}
          >
            <Monitor className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-xs font-bold text-[var(--k3-text-primary)]">
                {activeServerName}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  streamState === "connected"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : streamState === "connecting"
                      ? "bg-amber-500/20 text-amber-300"
                      : paused
                        ? "k3-elevated text-[var(--k3-text-secondary)]"
                        : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {paused
                  ? t("Paused", "Dijeda")
                  : streamState === "connected"
                    ? t("Live", "Live")
                    : streamState === "connecting"
                      ? t("Connecting...", "Menghubungkan...")
                      : streamState === "admin-pin-required"
                        ? t("PIN Required", "Butuh PIN")
                        : t("Offline", "Terputus")}
              </span>
              {(streamMeta || frame) && (
                <span className="font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                  {(streamMeta?.codec ?? "jpeg").toUpperCase()} · {streamMeta?.width ?? frame?.width}×
                  {streamMeta?.height ?? frame?.height}
                  {streamStats.actualFps > 0 ? ` · ${streamStats.actualFps} fps` : ""}
                  {streamStats.kbps > 0 ? ` · ${streamStats.kbps} KB/s` : ""}
                  {rttMs !== null ? ` · ${rttMs}ms RTT` : ""}
                </span>
              )}
              {activeWindowLabel && (
                <span className="k3-elevated hidden max-w-[220px] truncate rounded px-2 py-0.5 text-[10px] text-[var(--k3-text-secondary)] xl:inline">
                  {activeWindowLabel}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Controls Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Watch Only vs Take Control Toggle */}
          <button
            type="button"
            onClick={() => setControlEnabled((v) => !v)}
            title={
              controlEnabled
                ? t("Switch to View-Only (Lock mouse & keyboard)", "Ubah ke Mode Intip Saja (Kunci input)")
                : t("Take Control (Enable mouse & keyboard)", "Ambil Kendali (Aktifkan klik & ketik)")
            }
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              controlEnabled
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                : "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
            }`}
          >
            {controlEnabled ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            <span>
              {controlEnabled
                ? t("Control Active", "Kendali Aktif")
                : t("Peek Only (Locked)", "Mode Intip (Terkunci)")}
            </span>
          </button>

          {/* Target Switcher when multiple targets exist (VPS Host vs Mac Node) */}
          {availableTargets.length > 1 && (
            <select
              value={target}
              onChange={(e) => {
                closeH264Decoder();
                revokeJpegBlobUrl();
                setStreamMeta(null);
                setFrame(null);
                setSelectedDisplayId(undefined);
                setTarget(e.target.value as RemoteDesktopTarget);
              }}
              aria-label={t("Screen target", "Target layar")}
              className="k3-input rounded-xl px-2.5 py-1.5 text-xs"
            >
              {availableTargets.map((item) => (
                <option key={item.id} value={item.id} disabled={!item.available}>
                  {item.label} ({item.platform})
                </option>
              ))}
            </select>
          )}

          {/* Display Selector */}
          {status && status.displays.length > 1 && (
            <select
              value={selectedDisplayId ?? ""}
              onChange={(e) => {
                const nextDisplay = e.target.value;
                setSelectedDisplayId(nextDisplay);
                if (session?.id) {
                  void window.sapbot
                    .selectRemoteDesktopDisplay(
                      session.id,
                      nextDisplay,
                      target,
                      overrideAdminPinRef.current || undefined,
                    )
                    .catch((err) => {
                      const msg =
                        err instanceof Error
                          ? err.message
                          : t("Failed to switch display.", "Gagal mengganti layar.");
                      if (msg.toLowerCase().includes("admin pin")) {
                        setPinRequired(true);
                      }
                      setErrorText(msg);
                      showAck(false, msg);
                    });
                }
              }}
              aria-label={t("Display", "Layar")}
              className="k3-input rounded-xl px-2.5 py-1.5 text-xs"
            >
              {status.displays.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.width}×{d.height})
                </option>
              ))}
            </select>
          )}

          {/* FPS Selector */}
          <select
            value={fps}
            onChange={(e) => setFps(Number(e.target.value))}
            title={t("Stream frame rate", "Kecepatan frame")}
            aria-label={t("Stream FPS", "FPS Stream")}
            className="k3-input rounded-xl px-2 py-1.5 text-xs"
          >
            {FPS_OPTIONS.map((val) => (
              <option key={val} value={val}>
                {val} FPS
              </option>
            ))}
          </select>

          {/* Quality Width Selector */}
          <select
            value={maxWidth}
            onChange={(e) => setMaxWidth(Number(e.target.value))}
            title={t("Max capture resolution width", "Resolusi lebar maksimal")}
            aria-label={t("Resolution", "Resolusi")}
            className="k3-input rounded-xl px-2 py-1.5 text-xs"
          >
            {WIDTH_OPTIONS.map((w) => (
              <option key={w} value={w}>
                {w}px
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? t("Resume stream", "Lanjutkan stream") : t("Pause stream", "Jeda stream")}
            aria-pressed={paused}
            title={paused ? t("Resume stream", "Lanjutkan stream") : t("Pause stream", "Jeda stream")}
            className="k3-cta-secondary rounded-xl px-2.5 py-1.5 text-xs"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setPaused(false);
              setReconnectNonce((n) => n + 1);
            }}
            aria-label={t("Reconnect stream", "Sambungkan ulang")}
            title={t("Reconnect stream", "Sambungkan ulang")}
            className="k3-cta-secondary rounded-xl px-2.5 py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={() => setShowToolsStrip((v) => !v)}
            aria-label={t(
              "Toggle keyboard & clipboard toolbar",
              "Tampilkan/sembunyikan bilah keyboard & clipboard",
            )}
            aria-pressed={showToolsStrip}
            title={t(
              "Toggle keyboard & clipboard toolbar",
              "Tampilkan/sembunyikan bilah keyboard & clipboard",
            )}
            className={`rounded-xl border px-2.5 py-1.5 text-xs transition ${
              showToolsStrip ? "border-sky-500/40 bg-sky-500/15 text-sky-200" : "k3-cta-secondary"
            }`}
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            aria-label={
              fullscreen ? t("Exit fullscreen", "Keluar layar penuh") : t("Fullscreen", "Layar penuh")
            }
            aria-pressed={fullscreen}
            title={fullscreen ? t("Exit fullscreen", "Keluar layar penuh") : t("Fullscreen", "Layar penuh")}
            className="k3-cta-secondary rounded-xl px-2.5 py-1.5 text-xs"
          >
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <span
            className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-medium lg:inline-flex ${
              !controlEnabled
                ? "border-amber-500/40 bg-amber-950/50 text-amber-200"
                : canvasFocused
                  ? "border-emerald-500/40 bg-emerald-950/50 text-emerald-200"
                  : "k3-elevated text-[var(--k3-text-secondary)]"
            }`}
          >
            {!controlEnabled ? (
              <>
                <Eye className="h-3 w-3" />
                <span>{t("Peek Only", "Mode Intip")}</span>
              </>
            ) : canvasFocused ? (
              <>
                <MousePointerClick className="h-3 w-3" />
                <span>{t("Focused · Interactive", "Aktif · Interaktif")}</span>
              </>
            ) : (
              <>
                <MousePointerClick className="h-3 w-3" />
                <span>{t("Click screen to control", "Klik layar untuk kendali")}</span>
              </>
            )}
          </span>
        </div>
      </div>

      {/* Interactive Canvas Stage */}
      <div
        ref={stageRef}
        role="application"
        aria-label={t("Remote Desktop interactive screen", "Layar interaktif Desktop Jarak Jauh")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: interactive remote desktop stage with role="application" captures keyboard input directly
        tabIndex={0}
        onFocus={() => setCanvasFocused(true)}
        onBlur={() => setCanvasFocused(false)}
        onKeyDown={handleStageKeyDown}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#05070b] p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#3b82f6] focus:outline-none"
      >
        {errorText && !pinRequired && hasMedia && (
          <div
            role="alert"
            className="pointer-events-auto absolute top-2.5 left-1/2 z-20 flex max-w-lg -translate-x-1/2 items-center gap-2 rounded-xl border border-rose-500/45 bg-rose-500/20 px-3 py-1.5 text-[11px] text-[var(--k3-text-primary)] shadow-lg backdrop-blur-md"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-rose-300" />
            <span className="min-w-0 flex-1 truncate" title={errorText}>
              {errorText}
            </span>
            <button
              type="button"
              onClick={() => {
                setPaused(false);
                setReconnectNonce((n) => n + 1);
              }}
              className="shrink-0 rounded-md border border-rose-300/40 bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-100 hover:bg-rose-500/30"
            >
              {t("Reconnect", "Hubungkan Ulang")}
            </button>
          </div>
        )}

        {ackBanner && (
          <div className="pointer-events-none absolute top-2.5 right-3 z-20 flex flex-wrap items-center justify-end gap-2">
            <span
              className={`rounded-full border px-2.5 py-1 text-[10.5px] font-medium backdrop-blur-md ${
                ackBanner.ok
                  ? "border-emerald-500/40 bg-emerald-950/80 text-emerald-200"
                  : "border-rose-500/40 bg-rose-950/80 text-rose-200"
              }`}
            >
              {ackBanner.text}
            </span>
          </div>
        )}

        {pinRequired ? (
          <form
            onSubmit={(e) => void handleSubmitAdminPin(e)}
            className="sapbot-matte-card z-20 max-w-md space-y-3 rounded-2xl border p-5"
          >
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-5 w-5 shrink-0 text-amber-400" />
              <div>
                <h3 className="text-xs font-bold text-[var(--k3-text-primary)]">
                  {t("Remote Admin PIN Required", "Remote Admin PIN Diperlukan")}
                </h3>
                <p className="text-[11px] text-[var(--k3-text-tertiary)]">
                  {errorText ||
                    t(
                      "Enter your VPS Remote Admin PIN to view and control the VPS screen.",
                      "Masukkan Remote Admin PIN VPS untuk mengintip & mengendalikan layar VPS.",
                    )}
                </p>
              </div>
            </div>
            <BiometricAdminPinControl
              targetId={remoteState?.activeProfile?.id ?? "local"}
              reason={t("unlock VPS Remote Desktop", "buka Layar VPS")}
              triggerKey={`rd-${reconnectNonce}`}
              disabled={pinBusy}
              onUnlocked={(pin) => {
                setOverrideAdminPin(pin);
                setPinRequired(false);
                setPinDraft("");
                setReconnectNonce((n) => n + 1);
              }}
            />
            <PasswordInput
              value={pinDraft}
              onChange={(e) => setPinDraft(e.target.value)}
              placeholder={t("Enter Admin PIN (min 4 chars)", "Masukkan Admin PIN (min 4 karakter)")}
              className="k3-input w-full rounded-xl px-3 py-2 text-xs"
            />
            <K3Checkbox
              checked={pinSaveToProfile}
              onChange={setPinSaveToProfile}
              label={t("Save PIN securely in this Mac profile", "Simpan PIN di profil Mac ini")}
              className="text-[11px] text-[var(--k3-text-secondary)]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onOpenServerSwitcher}
                className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs"
              >
                {t("Server Settings", "Pengaturan Server")}
              </button>
              <button
                type="submit"
                disabled={pinBusy}
                className="sapbot-linear-cta rounded-xl px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                {pinBusy ? t("Connecting...", "Menghubungkan...") : t("Unlock & Stream", "Buka & Stream")}
              </button>
            </div>
          </form>
        ) : (
          <div className="relative flex h-full min-h-0 w-full min-w-0 items-center justify-center [container-type:size]">
            <div
              ref={surfaceRef}
              role="application"
              aria-label={t("Live VPS remote screen surface", "Area kanvas layar VPS remote")}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onContextMenu={(e) => {
                e.preventDefault();
              }}
              className={hasMedia ? "relative shrink-0" : "hidden"}
              style={(() => {
                const frameW = Math.max(1, streamMeta?.width ?? frame?.width ?? 1280);
                const frameH = Math.max(1, streamMeta?.height ?? frame?.height ?? 800);
                return {
                  aspectRatio: `${frameW} / ${frameH}`,
                  width: `min(100cqw, calc(100cqh * ${frameW} / ${frameH}))`,
                  height: `min(100cqh, calc(100cqw * ${frameH} / ${frameW}))`,
                };
              })()}
            >
              <canvas
                ref={canvasRef}
                className={`block h-full w-full select-none rounded-lg border shadow-2xl ${
                  streamMeta?.codec === "h264" ? "" : "hidden"
                } ${
                  controlEnabled
                    ? canvasFocused
                      ? "cursor-crosshair border-emerald-500/40"
                      : "cursor-pointer border-[var(--k3-border-strong)]"
                    : "cursor-default border-[var(--k3-border-subtle)]"
                }`}
              />
              {streamMeta?.codec !== "h264" && (jpegBlobUrl || frame) && (
                <img
                  src={jpegBlobUrl ?? (frame ? `data:image/jpeg;base64,${frame.imageBase64}` : "")}
                  alt={t("Live VPS Remote Desktop", "Layar VPS Remote Langsung")}
                  draggable={false}
                  className={`block h-full w-full select-none rounded-lg border shadow-2xl ${
                    controlEnabled
                      ? canvasFocused
                        ? "cursor-crosshair border-emerald-500/40"
                        : "cursor-pointer border-[var(--k3-border-strong)]"
                      : "cursor-default border-[var(--k3-border-subtle)]"
                  }`}
                />
              )}
              {tapRing && (
                <span
                  key={tapRing.seq}
                  style={{ left: tapRing.x - 14, top: tapRing.y - 14 }}
                  className={`pointer-events-none absolute h-7 w-7 animate-ping rounded-full border-2 ${
                    tapRing.right ? "border-amber-400" : "border-emerald-400"
                  }`}
                />
              )}
            </div>

            {!hasMedia && (
              <div className="k3-surface max-w-md space-y-3 rounded-2xl p-6 text-center">
                {loading || streamState === "connecting" ? (
                  <>
                    <RefreshCw className="mx-auto h-6 w-6 animate-spin text-sky-400" />
                    <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                      {t("Connecting to VPS display...", "Menghubungkan ke layar VPS...")}
                    </div>
                  </>
                ) : (
                  <>
                    <Monitor className="mx-auto h-6 w-6 text-[var(--k3-text-tertiary)]" />
                    <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                      {paused
                        ? t("Stream Paused", "Stream Dijeda")
                        : t("Waiting for VPS screen frame", "Menunggu gambar layar VPS")}
                    </div>
                    {errorText ? (
                      <p className="text-[11px] leading-relaxed text-rose-300">{errorText}</p>
                    ) : !paused ? (
                      <p className="text-[11px] leading-relaxed text-[var(--k3-text-tertiary)]">
                        {t(
                          "Virtual display starts empty until an app opens. Use Launch App below (e.g. Chromium or Terminal) or ask an agent to open a URL.",
                          "Layar virtual awal memang kosong sampai ada aplikasi yang dibuka. Klik Buka App di bawah (mis. Chromium atau Terminal) atau suruh agen membuka URL.",
                        )}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setPaused(false);
                          setReconnectNonce((n) => n + 1);
                        }}
                        className="sapbot-linear-cta rounded-xl px-3.5 py-1.5 text-xs font-semibold"
                      >
                        {t("Retry Connection", "Coba Hubungkan Lagi")}
                      </button>
                      {(status?.platform === "linux" || !status?.platform || target === "host") && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setAppLaunchName("chromium");
                              void handleOpenVpsApp("chromium");
                            }}
                            className="rounded-xl border border-sky-500/35 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/25"
                          >
                            {t("Launch Chromium", "Buka Chromium")}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAppLaunchName("xterm");
                              void handleOpenVpsApp("xterm");
                            }}
                            className="k3-cta-secondary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
                          >
                            <Terminal className="h-3.5 w-3.5 text-amber-400" />
                            <span>{t("Launch Terminal", "Buka Terminal")}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Quick Control & Clipboard Toolbar */}
      {showToolsStrip && (
        <div className="k3-pane space-y-2 border-t border-[var(--k3-border-subtle)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* Direct Paste / Type Bar (multiline-safe) */}
            <form
              onSubmit={(e) => void handleSubmitQuickText(e)}
              className="flex min-w-[240px] flex-1 items-end gap-1.5"
            >
              <textarea
                rows={1}
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                disabled={!controlEnabled}
                placeholder={t(
                  "Type or paste multiline text / URL / commands to VPS (⌘+Enter to send)...",
                  "Ketik atau tempel teks multi-baris / URL / perintah ke VPS (⌘+Enter kirim)...",
                )}
                className="k3-input max-h-24 min-h-[32px] min-w-0 flex-1 resize-y rounded-xl px-3 py-1.5 text-xs leading-relaxed disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!controlEnabled || !quickText}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-emerald-500 px-3 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-40"
              >
                <Send className="h-3 w-3" />
                <span>{t("Send", "Kirim")}</span>
              </button>
            </form>

            {/* Clipboard Buttons */}
            <button
              type="button"
              disabled={!controlEnabled}
              onClick={() => void handlePasteMacClipboard()}
              title={t("Paste Mac clipboard into VPS", "Tempel clipboard Mac ke VPS")}
              className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-40"
            >
              <ClipboardPaste className="h-3.5 w-3.5 text-sky-400" />
              <span>{t("Paste Mac → VPS", "Tempel Mac → VPS")}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleGetClipboard()}
              title={t("Copy VPS clipboard to Mac", "Salin clipboard VPS ke Mac")}
              className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-medium"
            >
              <Clipboard className="h-3.5 w-3.5 text-emerald-400" />
              <span>{t("Get VPS Clipboard", "Ambil Clipboard VPS")}</span>
            </button>

            {/* Quick App Launcher */}
            <div className="flex flex-wrap items-center gap-1">
              {(status?.platform === "linux" || !status?.platform || target === "host") && (
                <>
                  <button
                    type="button"
                    disabled={!controlEnabled}
                    onClick={() => {
                      setAppLaunchName("chromium");
                      void handleOpenVpsApp("chromium");
                    }}
                    className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-2 py-1.5 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20 disabled:opacity-40"
                  >
                    Chromium
                  </button>
                  <button
                    type="button"
                    disabled={!controlEnabled}
                    onClick={() => {
                      setAppLaunchName("xterm");
                      void handleOpenVpsApp("xterm");
                    }}
                    className="k3-cta-secondary rounded-xl px-2 py-1.5 text-[11px] font-medium disabled:opacity-40"
                  >
                    Terminal
                  </button>
                </>
              )}
              <input
                type="text"
                value={appLaunchName}
                onChange={(e) => setAppLaunchName(e.target.value)}
                disabled={!controlEnabled}
                placeholder="chromium"
                className="k3-input w-28 rounded-xl px-2.5 py-1.5 text-[11px] disabled:opacity-50"
              />
              <button
                type="button"
                disabled={!controlEnabled || !appLaunchName.trim()}
                onClick={() => void handleOpenVpsApp(appLaunchName)}
                className="k3-cta-secondary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-medium disabled:opacity-40"
              >
                <Terminal className="h-3 w-3 text-amber-400" />
                <span>{t("Launch App", "Buka App")}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCheckActiveWindow()}
                className="k3-cta-secondary rounded-xl px-2.5 py-1.5 text-[11px]"
              >
                {t("Active Window", "Jendela Aktif")}
              </button>
            </div>
          </div>

          {/* Hotkeys Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] font-medium text-[var(--k3-text-tertiary)]">
                {t("Hotkeys:", "Tombol Cepat:")}
              </span>
              {(isDarwinPlatform(activeTargetPlatform)
                ? ([
                    { label: "Esc", keys: ["escape"] },
                    { label: "Tab", keys: ["tab"] },
                    { label: "Enter", keys: ["enter"] },
                    { label: "Backspace", keys: ["backspace"] },
                    { label: "Cmd+C", keys: ["cmd", "c"] },
                    { label: "Cmd+V", keys: ["cmd", "v"] },
                    { label: "Cmd+A", keys: ["cmd", "a"] },
                    { label: "Cmd+L", keys: ["cmd", "l"] },
                    { label: "Cmd+W", keys: ["cmd", "w"] },
                    { label: "Cmd+Tab", keys: ["cmd", "tab"] },
                    { label: "Cmd+Q", keys: ["cmd", "q"] },
                  ] as const)
                : ([
                    { label: "Esc", keys: ["escape"] },
                    { label: "Tab", keys: ["tab"] },
                    { label: "Enter", keys: ["enter"] },
                    { label: "Backspace", keys: ["backspace"] },
                    { label: "Ctrl+C", keys: ["ctrl", "c"] },
                    { label: "Ctrl+V", keys: ["ctrl", "v"] },
                    { label: "Ctrl+A", keys: ["ctrl", "a"] },
                    { label: "Ctrl+L", keys: ["ctrl", "l"] },
                    { label: "Ctrl+W", keys: ["ctrl", "w"] },
                    { label: "Alt+Tab", keys: ["alt", "tab"] },
                    { label: "Alt+F4", keys: ["alt", "F4"] },
                  ] as const)
              ).map((hk) => (
                <button
                  key={hk.label}
                  type="button"
                  disabled={!controlEnabled}
                  onClick={() =>
                    void sendInput({ type: "keyboard", action: "press_keys", keys: [...hk.keys] })
                  }
                  className="k3-cta-secondary rounded-lg px-2 py-0.5 font-mono text-[10.5px] disabled:opacity-40"
                >
                  {hk.label}
                </button>
              ))}
            </div>

            {clipboardPreview && (
              <div className="flex max-w-md items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setClipboardModalOpen(true)}
                  title={t("Expand full VPS clipboard preview", "Perbesar pratinjau clipboard VPS penuh")}
                  className="k3-row-hover inline-flex min-w-0 items-center gap-1 rounded-lg px-2 py-0.5 font-mono text-[10.5px] text-emerald-300"
                >
                  <span className="truncate">
                    {t("Clipboard:", "Clipboard:")} {clipboardPreview}
                  </span>
                  <Maximize2 className="h-3 w-3 shrink-0 opacity-80" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <MotionDialog
        open={clipboardModalOpen && Boolean(clipboardPreview)}
        onClose={() => setClipboardModalOpen(false)}
        ariaLabel={t("VPS Clipboard Preview", "Pratinjau Clipboard VPS")}
        panelClassName="k3-pane flex max-h-[80vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-5 py-3">
          <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
            {t("VPS Clipboard Content", "Isi Clipboard VPS")}
          </h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!clipboardPreview) return;
                void navigator.clipboard.writeText(clipboardPreview).then(() => {
                  setCopiedClipboardModal(true);
                  window.setTimeout(() => setCopiedClipboardModal(false), 1500);
                });
              }}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
            >
              {copiedClipboardModal ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copiedClipboardModal ? t("Copied", "Tersalin") : t("Copy", "Salin")}</span>
            </button>
            <button
              type="button"
              onClick={() => setClipboardModalOpen(false)}
              aria-label={t("Close", "Tutup")}
              className="k3-row-hover rounded-lg p-1.5 text-[var(--k3-text-secondary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--k3-text-primary)]">
            {clipboardPreview}
          </pre>
        </div>
      </MotionDialog>
    </div>
  );

  if (fullscreen && typeof document !== "undefined") {
    const portalTarget = document.querySelector(".sapbot-root") ?? document.body;
    return createPortal(viewerContent, portalTarget);
  }
  return viewerContent;
}
