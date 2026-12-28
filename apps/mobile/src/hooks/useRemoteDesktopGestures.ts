import type { RemoteDesktopInput } from "@sapbot/contracts";
import { useEffect, useRef, useState } from "react";
import type { GestureResponderEvent } from "react-native";
import { triggerHaptic } from "../components/MobileMotion";
import {
  clamp,
  type Gesture,
  type Point,
  RemoteGestureClassifier,
  viewport,
} from "../remote-desktop/gestures";

const origin = { x: 0, y: 0 };
const initialCursor = { x: 0.5, y: 0.5 };
const points = (event: GestureResponderEvent) =>
  Array.from(event.nativeEvent.touches, (touch) => ({ x: touch.locationX, y: touch.locationY }));

export function useRemoteDesktopGestures({
  dimensions,
  rotated,
  trackpad,
  enabled,
  send,
  onActivity,
}: {
  dimensions: { width: number; height: number } | null;
  rotated: boolean;
  trackpad: boolean;
  enabled: boolean;
  send: (input: RemoteDesktopInput) => void;
  onActivity: () => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState({ zoom: 1, offset: origin, cursor: initialCursor });
  const current = useRef(view);
  const [pulse, setPulse] = useState(0);
  const video = dimensions ?? { width: 1, height: 1 };
  const layout = viewport(size, video, rotated, view.zoom, view.offset);
  const update = (patch: Partial<typeof view>) => {
    const next = { ...current.current, ...patch };
    next.offset = viewport(size, video, rotated, next.zoom, next.offset).pan;
    current.current = next;
    setView(next);
  };
  const setZoom = (requested: number, focal?: Point) => {
    const { zoom, offset, cursor } = current.current;
    const old = viewport(size, video, rotated, zoom, offset);
    const anchor = focal ?? old.toScreen(cursor);
    const next = clamp(requested, 5, 1);
    const factor = 1 - next / zoom;
    update({
      zoom: next,
      offset: {
        x: old.pan.x + (anchor.x - old.mid.x) * factor,
        y: old.pan.y + (anchor.y - old.mid.y) * factor,
      },
    });
  };

  // Keep the last pointer visible after rotation or native keyboard resize.
  const { width, height } = size;
  const videoWidth = video.width;
  const videoHeight = video.height;
  useEffect(() => {
    if (!width || !height) return;
    const { zoom, cursor } = current.current;
    const next = viewport(
      { width, height },
      { width: videoWidth, height: videoHeight },
      rotated,
      zoom,
      origin,
    );
    const point = next.toScreen(cursor);
    current.current = {
      ...current.current,
      offset: viewport({ width, height }, { width: videoWidth, height: videoHeight }, rotated, zoom, {
        x: width / 2 - point.x,
        y: height / 2 - point.y,
      }).pan,
    };
    setView(current.current);
  }, [width, height, videoWidth, videoHeight, rotated]);

  const dragStart = useRef<Point | null>(null);
  const handle = useRef<(gesture: Gesture) => void>(() => {});
  handle.current = (gesture) => {
    if (gesture.kind === "reset") return setZoom(1);
    const { cursor, zoom, offset } = current.current;
    const frame = viewport(size, video, rotated, zoom, offset);
    if (gesture.kind === "pinch") return setZoom(zoom * gesture.scale, gesture.point);
    if (gesture.kind === "move" && !trackpad && zoom > 1) {
      update({ offset: { x: frame.pan.x + gesture.delta.x, y: frame.pan.y + gesture.delta.y } });
      return;
    }
    const point = frame.toRemote(gesture.point);
    const outside = point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1;
    let next = trackpad || (gesture.kind === "scroll" && outside) ? cursor : point;
    if (gesture.kind === "mouse_down") dragStart.current = gesture.point;
    if (gesture.kind === "mouse_drag" && !dragStart.current) return;
    if (gesture.kind === "mouse_up") {
      if (!dragStart.current) return;
      dragStart.current = null;
      next = cursor;
    }
    if (trackpad && (gesture.kind === "move" || (gesture.kind === "mouse_drag" && dragStart.current))) {
      const delta = frame.vector(
        gesture.kind === "move"
          ? gesture.delta
          : {
              x: gesture.point.x - (dragStart.current?.x ?? 0),
              y: gesture.point.y - (dragStart.current?.y ?? 0),
            },
      );
      if (gesture.kind === "mouse_drag") dragStart.current = gesture.point;
      next = { x: cursor.x + delta.x, y: cursor.y + delta.y };
    } else if (
      !trackpad &&
      gesture.kind !== "mouse_drag" &&
      gesture.kind !== "mouse_up" &&
      (next.x < 0 || next.x > 1 || next.y < 0 || next.y > 1)
    ) {
      dragStart.current = null;
      return;
    }
    const nx = clamp(next.x);
    const ny = clamp(next.y);
    const pos = frame.toScreen({ x: nx, y: ny });
    update({
      cursor: { x: nx, y: ny },
      offset: {
        x: frame.pan.x + clamp(pos.x, width) - pos.x,
        y: frame.pan.y + clamp(pos.y, height) - pos.y,
      },
    });
    if (gesture.kind === "scroll") {
      const { x, y } = gesture.delta;
      const scroll = (v: number) => clamp(Math.round(-v * 3), 2000, -2000);
      send({
        type: "mouse",
        action: "scroll",
        nx,
        ny,
        scrollX: scroll(rotated ? y : x),
        scrollY: scroll(rotated ? -x : y),
      });
    } else {
      if (gesture.kind === "right_click" || gesture.kind === "mouse_down") triggerHaptic("light");
      if (gesture.kind.endsWith("click")) setPulse((seq) => seq + 1);
      send({ type: "mouse", action: gesture.kind, nx, ny });
    }
  };

  const [classifier] = useState(() => new RemoteGestureClassifier((gesture) => handle.current(gesture)));
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const schedule = () => {
    clearTimeout(timer.current);
    const due = classifier.deadline;
    if (due !== undefined)
      timer.current = setTimeout(
        () => {
          classifier.advance(Date.now());
          schedule();
        },
        Math.max(1, due - Date.now()),
      );
  };
  const cancel = () => {
    clearTimeout(timer.current);
    classifier.cancel();
  };
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      classifier.cancel();
    },
    [classifier, enabled, trackpad, rotated],
  );
  const canTouch = enabled && !!dimensions && width > 0 && height > 0;
  return {
    layout,
    setSize,
    setZoom,
    zoom: view.zoom,
    cursor: layout.toScreen(view.cursor),
    pulse,
    responder: {
      onStartShouldSetResponder: () => canTouch,
      onResponderTerminationRequest: () => false,
      onResponderStart: (event: GestureResponderEvent) => {
        if (!canTouch) return;
        onActivity();
        classifier.start(points(event), Date.now());
        schedule();
      },
      onResponderMove: (event: GestureResponderEvent) => {
        if (!canTouch) return;
        classifier.move(points(event), Date.now());
        schedule();
      },
      onResponderRelease: () => {
        classifier.end(Date.now());
        schedule();
      },
      onResponderTerminate: cancel,
    },
  };
}
