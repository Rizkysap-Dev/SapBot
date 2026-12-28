export type Point = { x: number; y: number };
type Size = { width: number; height: number };
type Action = "click" | "double_click" | "right_click" | "mouse_down" | "mouse_drag" | "mouse_up";
export type Gesture =
  | { kind: Action; point: Point }
  | { kind: "move" | "scroll"; point: Point; delta: Point }
  | { kind: "pinch"; point: Point; scale: number }
  | { kind: "reset" };

const difference = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const length = (p: Point) => Math.hypot(p.x, p.y);
const distance = (a: Point, b: Point) => length(difference(a, b));
const center = (points: Point[]) => ({
  x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
  y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
});
const span = (points: Point[]) => (points[0] && points[1] ? distance(points[0], points[1]) : 0);
const slop = 8;
const doubleTapMs = 260;

type Contact = {
  count: number;
  start: Point;
  last: Point;
  startSpan: number;
  lastSpan: number;
  since: number;
  mode: "pending" | "second" | "drag" | "move" | "scroll" | "pinch" | "consumed";
};

// The responder supplies the clock. Keep a multi-touch gesture latched until
// the last finger lifts, even when the OS reports separate end events.
export class RemoteGestureClassifier {
  private contact?: Contact;
  private pendingTap?: { point: Point; due: number };
  private resetDue = 0;

  constructor(private emit: (gesture: Gesture) => void) {}

  get deadline() {
    const c = this.contact;
    if (c?.count === 1 && c.mode === "pending") return c.since + 400;
    if (c?.mode === "second") return c.since + 180;
    return this.pendingTap?.due;
  }

  advance(now: number) {
    if (this.pendingTap && now >= this.pendingTap.due) this.flushTap();
    const c = this.contact;
    if (!c || now < (this.deadline ?? Infinity)) return;
    if (c.mode === "second") this.startDrag(c);
    else if (c.mode === "pending" && c.count === 1) {
      c.mode = "consumed";
      this.emit({ kind: "right_click", point: c.start });
    }
  }

  private flushTap() {
    if (this.pendingTap) this.emit({ kind: "click", point: this.pendingTap.point });
    this.pendingTap = undefined;
  }

  private startDrag(c: Contact) {
    c.mode = "drag";
    this.emit({ kind: "mouse_down", point: c.start });
  }

  start(points: Point[], now: number) {
    if (!points.length) return;
    this.advance(now);
    const c = this.contact;
    if (c && c.count >= points.length) return;
    if (c?.mode === "drag") this.emit({ kind: "mouse_up", point: c.last });
    const start = center(points);
    const second = points.length === 1 && this.pendingTap && distance(this.pendingTap.point, start) < 32;
    if (second) this.pendingTap = undefined;
    else this.flushTap();
    this.contact = {
      start,
      last: start,
      count: points.length,
      since: now,
      startSpan: span(points),
      lastSpan: span(points),
      mode: points.length > 3 ? "consumed" : second ? "second" : "pending",
    };
  }

  move(points: Point[], now: number) {
    this.advance(now);
    const c = this.contact;
    if (!c || points.length !== c.count || c.mode === "consumed") return;
    const point = center(points);
    const travel = distance(point, c.start);
    const spread = Math.abs(span(points) - c.startSpan);
    if (c.mode === "pending" || c.mode === "second") {
      if (Math.max(travel, spread) < slop) return;
      if (c.count >= 3) c.mode = "consumed";
      else if (c.count === 2) c.mode = spread > travel ? "pinch" : "scroll";
      else if (c.mode === "second") this.startDrag(c);
      else c.mode = "move";
    }
    const delta = difference(point, c.last);
    if (c.mode === "pinch" && c.lastSpan > 0) {
      this.emit({ kind: "pinch", point, scale: span(points) / c.lastSpan });
    } else if (c.mode === "move" || c.mode === "scroll") {
      this.emit({ kind: c.mode, point, delta });
    } else if (c.mode === "drag") {
      this.emit({ kind: "mouse_drag", point });
    }
    c.last = point;
    c.lastSpan = span(points);
  }

  end(now: number) {
    this.advance(now);
    const c = this.contact;
    this.contact = undefined;
    if (!c) return;
    const point = c.last;
    if (c.mode === "drag") this.emit({ kind: "mouse_up", point });
    else if (c.mode === "second") this.emit({ kind: "double_click", point });
    else if (c.mode === "pending") {
      if (c.count === 1) this.pendingTap = { point, due: now + doubleTapMs };
      if (c.count === 2 && now - c.since < 400) this.emit({ kind: "right_click", point });
      if (c.count === 3 && now - c.since < 400) {
        if (now < this.resetDue) {
          this.emit({ kind: "reset" });
          this.resetDue = 0;
        } else this.resetDue = now + doubleTapMs;
      }
    }
  }

  cancel() {
    if (this.contact?.mode === "drag") this.emit({ kind: "mouse_up", point: this.contact.last });
    this.contact = undefined;
    this.pendingTap = undefined;
    this.resetDue = 0;
  }
}

export const clamp = (n: number, max = 1, min = 0) => Math.min(max, Math.max(min, n));

export function viewport(size: Size, video: Size, rotated: boolean, zoom: number, offset: Point) {
  const fit = Math.min(
    size.width / (rotated ? video.height : video.width),
    size.height / (rotated ? video.width : video.height),
  );
  const width = video.width * fit * zoom;
  const height = video.height * fit * zoom;
  const limitX = Math.max(0, ((rotated ? height : width) - size.width) / 2);
  const limitY = Math.max(0, ((rotated ? width : height) - size.height) / 2);
  const pan = { x: clamp(offset.x, limitX, -limitX), y: clamp(offset.y, limitY, -limitY) };
  const mid = { x: size.width / 2 + pan.x, y: size.height / 2 + pan.y };
  const vector = ({ x, y }: Point) =>
    rotated ? { x: y / width, y: -x / height } : { x: x / width, y: y / height };
  return {
    width,
    height,
    pan,
    mid,
    vector,
    toScreen(p: Point) {
      const x = (p.x - 0.5) * width;
      const y = (p.y - 0.5) * height;
      return { x: mid.x + (rotated ? -y : x), y: mid.y + (rotated ? x : y) };
    },
    toRemote(p: Point) {
      const d = vector(difference(p, mid));
      return { x: d.x + 0.5, y: d.y + 0.5 };
    },
  };
}
