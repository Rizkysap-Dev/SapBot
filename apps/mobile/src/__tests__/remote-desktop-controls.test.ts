import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { RemoteDesktopInputSchema } from "@sapbot/contracts";
import { remoteInstruction, remoteRecipient } from "../remote-desktop/ask";
import { type Gesture, RemoteGestureClassifier, viewport } from "../remote-desktop/gestures";
import { RemoteInputQueue } from "../remote-desktop/inputQueue";
import { keyboardDiff, press, sentinel } from "../remote-desktop/keyboard";

describe("Remote live keyboard", () => {
  it("sends letters, spaces, and Unicode immediately without trimming", () => {
    for (const text of ["a", " ", "  hello ", "é", "😊"]) {
      const events = keyboardDiff(sentinel, sentinel + text);
      expect(events).toEqual([{ type: "keyboard", action: "type", text }]);
      expect(RemoteDesktopInputSchema.parse(events[0])).toEqual(events[0]);
    }
    expect(keyboardDiff(sentinel, sentinel)).toEqual([]);
  });

  it("deletes at the sentinel and counts Unicode code points when correcting a suffix", () => {
    expect(keyboardDiff(sentinel, sentinel.slice(1))).toEqual([press("backspace")]);
    expect(keyboardDiff("ab😊", "ac")).toEqual([
      press("backspace"),
      press("backspace"),
      { type: "keyboard", action: "type", text: "c" },
    ]);
  });

  it("translates Enter and pasted line endings into key presses in order", () => {
    expect(keyboardDiff(sentinel, `${sentinel}\n`)).toEqual([press("return")]);
    expect(keyboardDiff("", "a\r\n\tb\r")).toEqual([
      { type: "keyboard", action: "type", text: "a" },
      press("return"),
      press("tab"),
      { type: "keyboard", action: "type", text: "b" },
      press("return"),
    ]);
  });

  it("consumes a sticky command or control modifier exactly once", () => {
    for (const modifier of ["command", "control"] as const) {
      expect(keyboardDiff("", "Ab", modifier)).toEqual([
        { type: "keyboard", action: "press_keys", keys: [modifier, "a"] },
        { type: "keyboard", action: "type", text: "b" },
      ]);
      expect(keyboardDiff("", " ", modifier)).toEqual([press("space", modifier)]);
      expect(keyboardDiff("a", "", modifier)).toEqual([press("backspace", modifier)]);
      expect(press("left", modifier).keys).toEqual([modifier, "left"]);
    }
  });

  it("respects the wire limit without splitting a surrogate pair", () => {
    const text = `${"a".repeat(9999)}😊`;
    const actions = keyboardDiff("", text);
    expect(actions).toHaveLength(2);
    expect(actions[1]?.text).toBe("😊");
    expect(actions.every((action) => RemoteDesktopInputSchema.safeParse(action).success)).toBe(true);
  });

  it("serializes HTTP and paste work, drops stale reads, and lets the new target start immediately", async () => {
    const queue = new RemoteInputQueue();
    const events: string[] = [];
    const wait = Promise.withResolvers<void>();
    const fail = () => events.push("error");
    const first = queue.enqueue(async (current) => {
      events.push("reading");
      await wait.promise;
      if (current()) events.push("pasted");
    }, fail);
    const next = queue.enqueue(async () => {
      events.push("old");
    }, fail);
    await Promise.resolve();
    expect(events).toEqual(["reading"]);
    queue.clear();
    await queue.enqueue(async () => {
      events.push("new");
    }, fail);
    wait.resolve();
    await Promise.all([first, next]);
    expect(events).toEqual(["reading", "new"]);
  });
});

const one = [{ x: 40, y: 60 }];
const two = [
  { x: 20, y: 40 },
  { x: 60, y: 80 },
];
const three = [...two, { x: 40, y: 60 }];
function setup() {
  const events: Gesture[] = [];
  const gesture = new RemoteGestureClassifier((event) => events.push(event));
  const tap = (now: number, fingers = one) => {
    gesture.start(fingers, now);
    gesture.end(now + 40);
  };
  return { gesture, events, tap, kinds: () => events.map((e) => e.kind) };
}

describe("Remote gesture classifier", () => {
  it("delays a single click and does not also click on a double-tap", () => {
    const { gesture, tap, kinds } = setup();
    tap(0);
    expect(kinds()).toEqual([]);
    gesture.advance(301);
    tap(400);
    tap(600);
    gesture.advance(1000);
    expect(kinds()).toEqual(["click", "double_click"]);
  });

  it("does not combine distant taps", () => {
    const { gesture, tap, kinds } = setup();
    tap(0);
    tap(100, [{ x: 100, y: 100 }]);
    gesture.advance(500);
    expect(kinds()).toEqual(["click", "click"]);
  });

  it("right-clicks once after 400 ms or on a two-finger tap", () => {
    const { gesture, kinds } = setup();
    gesture.start(one, 0);
    gesture.advance(399);
    expect(kinds()).toEqual([]);
    gesture.advance(400);
    gesture.end(500);
    gesture.start(one, 600);
    gesture.start(two, 620);
    gesture.move(one, 645);
    gesture.end(680);
    gesture.advance(1200);
    expect(kinds()).toEqual(["right_click", "right_click"]);
  });

  it("latches two-axis scrolling even when the spacing later changes", () => {
    const { gesture, events, kinds } = setup();
    gesture.start(two, 0);
    gesture.move(
      [
        { x: 30, y: 60 },
        { x: 70, y: 100 },
      ],
      20,
    );
    gesture.move(
      [
        { x: 20, y: 60 },
        { x: 120, y: 100 },
      ],
      50,
    );
    gesture.end(70);
    expect(kinds()).toEqual(["scroll", "scroll"]);
    expect(events[0]).toMatchObject({ delta: { x: 10, y: 20 } });
  });

  it("classifies a pinch separately and ignores the trailing finger", () => {
    const { gesture, events, kinds } = setup();
    gesture.start(two, 0);
    gesture.move(
      [
        { x: 0, y: 20 },
        { x: 80, y: 100 },
      ],
      20,
    );
    gesture.move(one, 30);
    gesture.end(60);
    expect(kinds()).toEqual(["pinch"]);
    expect(events[0]).toMatchObject({ scale: 2 });
  });

  it("starts a held double-tap drag and releases once on cancellation", () => {
    const { gesture, tap, kinds } = setup();
    tap(0);
    gesture.start(one, 90);
    gesture.advance(270);
    expect(kinds()).toEqual(["mouse_down"]);
    gesture.move([{ x: 80, y: 100 }], 300);
    gesture.cancel();
    gesture.end(350);
    expect(kinds()).toEqual(["mouse_down", "mouse_drag", "mouse_up"]);
  });

  it("also drags on immediate movement after the second tap, without a later click", () => {
    const { gesture, tap, kinds } = setup();
    tap(0);
    gesture.start(one, 100);
    gesture.move([{ x: 50, y: 80 }], 110);
    gesture.end(200);
    gesture.advance(600);
    expect(kinds()).toEqual(["mouse_down", "mouse_drag", "mouse_up"]);
  });

  it("resets only on a three-finger double-tap and cancels pending taps", () => {
    const { gesture, tap, kinds } = setup();
    tap(0, three);
    expect(kinds()).toEqual([]);
    tap(170, three);
    tap(500);
    gesture.cancel();
    gesture.advance(1000);
    expect(kinds()).toEqual(["reset"]);
  });

  it("maps a panned and rotated surface back to normalized remote coordinates", () => {
    for (const rotated of [true, false]) {
      const view = viewport({ width: 300, height: 580 }, { width: 1920, height: 1080 }, rotated, 3, {
        x: -80,
        y: 90,
      });
      const mapped = view.toRemote(view.toScreen({ x: 0.43, y: 0.72 }));
      expect(mapped.x).toBeCloseTo(0.43);
      expect(mapped.y).toBeCloseTo(0.72);
    }
    const fit = viewport({ width: 300, height: 600 }, { width: 1200, height: 600 }, true, 1, {
      x: 20,
      y: 30,
    });
    expect(fit.toRemote({ x: 300, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(fit.toRemote({ x: 0, y: 600 })).toEqual({ x: 1, y: 1 });
  });
});

describe("Remote workspace", () => {
  it("uses the active agent, then the configured Chief, without implicitly choosing an unrelated agent", () => {
    const agents = ["first", "chief-id", "active"].map((id) => ({ id, hidden: false, name: id }));
    expect(remoteRecipient(agents, "active", "chief-id")?.id).toBe("active");
    expect(remoteRecipient(agents, null, "chief-id")?.id).toBe("chief-id");
    expect(remoteRecipient(agents, null, null)).toBeUndefined();
    expect(remoteInstruction("VPS", "  run tests  ")).toBe("[Remote Target: VPS] run tests");
    expect(remoteInstruction("Mac", "open notes")).toBe("[Remote Target: Mac] open notes");
  });

  it("keeps one direct canvas and a five-action toolbar with no manual PIN or drag mode", () => {
    const source = readFileSync(resolve(import.meta.dir, "../../app/remote-desktop.tsx"), "utf8");
    expect(source.match(/\{tool\(/g)).toHaveLength(5);
    expect(source).not.toMatch(/ScrollView|viewLocked|dragMode|FullscreenDesktopModal|AdminPinPromptSheet/);
    expect(source).toContain("useMeasuredKeyboardPadding");
    expect(source).toContain("RemoteDesktopH264Surface");
    expect(source).toContain("data:image/jpeg;base64,");
    expect(source).toContain("lock?.locked");
  });
});
