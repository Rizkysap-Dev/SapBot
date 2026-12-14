import type {
  RemoteDesktopFrame,
  RemoteDesktopInput,
  RemoteDesktopSession,
  RemoteDesktopStatus,
} from "@sapbot/contracts";
import {
  type ComponentRef,
  type MutableRefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type LayoutChangeEvent, PanResponder, type ScrollView } from "react-native";
import type { SapBotMobileClient } from "../client";
import { triggerHaptic } from "../components/MobileMotion";
import { MAX_FS_ZOOM, type PointerMode } from "../constants/remoteHotkeys";

export function useRemoteDesktopGestures({
  client,
  session,
  selectedDisplayId,
  activeDisplay,
  frame,
  pointerMode,
  dragMode,
  viewLocked,
  scrollViewRef,
  sendRdInput,
}: {
  client: SapBotMobileClient | null;
  session: RemoteDesktopSession | null;
  selectedDisplayId: string | undefined;
  activeDisplay: RemoteDesktopStatus["displays"][number] | undefined;
  frame: Pick<RemoteDesktopFrame, "width" | "height"> | null;
  pointerMode: PointerMode;
  dragMode: boolean;
  viewLocked: boolean;
  scrollViewRef: MutableRefObject<ComponentRef<typeof ScrollView> | null>;
  sendRdInput: (
    input: RemoteDesktopInput,
    options?: { preferHttp?: boolean; silent?: boolean },
  ) => Promise<unknown>;
}) {
  const [tapRing, setTapRing] = useState<{ x: number; y: number; seq: number } | null>(null);
  const [fsTapRing, setFsTapRing] = useState<{ x: number; y: number; seq: number } | null>(null);
  const tapSeqRef = useRef(0);

  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [fsViewport, setFsViewport] = useState({ width: 0, height: 0 });
  const fsViewportRef = useRef(fsViewport);
  fsViewportRef.current = fsViewport;

  const [zoomScale, setZoomScale] = useState<number>(1);
  const zoomScaleRef = useRef(zoomScale);
  zoomScaleRef.current = zoomScale;

  const [fsControlMode, setFsControlMode] = useState<"smart" | "trackpad">("smart");
  const fsControlModeRef = useRef(fsControlMode);
  fsControlModeRef.current = fsControlMode;

  const [fsRotated, setFsRotated] = useState(false);
  const fsRotatedRef = useRef(fsRotated);
  fsRotatedRef.current = fsRotated;

  const [trackpadTouching, setTrackpadTouching] = useState(false);
  const [cursorPos, setCursorPos] = useState({ nx: 0.5, ny: 0.5 });

  const dragModeRef = useRef(dragMode);
  dragModeRef.current = dragMode;
  const viewLockedRef = useRef(viewLocked);
  viewLockedRef.current = viewLocked;

  const dragButtonDownRef = useRef(false);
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

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setViewport({ width, height });
  };

  const handleFsLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setFsViewport({ width, height });
  };

  const triggerTapRing = useCallback((x: number, y: number) => {
    setTapRing({ x, y, seq: ++tapSeqRef.current });
  }, []);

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
    [client, session?.id, selectedDisplayId, pointerMode, scrollViewRef, sendRdInput],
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
          if (fsControlModeRef.current === "trackpad") {
            fsDragStartNormRef.current = { ...cursorNormRef.current };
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

  return {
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
  };
}
