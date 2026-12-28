// Isolate React Native mocks from the other Mobile tests.
import { mock } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
const rafQueue: Array<() => void> = [];
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: (cb: () => void) => {
    rafQueue.push(cb);
    return rafQueue.length;
  },
  cancelAnimationFrame: (id: number) => {
    if (id > 0 && id <= rafQueue.length) {
      rafQueue[id - 1] = noop;
    }
  },
});
const root = createRoot({
  nodeType: 1,
  tagName: "DIV",
  ownerDocument,
  addEventListener: noop,
} as unknown as Element);

let confirmHandler: (() => void) | null = null;
mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { addEventListener: () => ({ remove: noop }) },
  Alert: {
    alert: (_title: string, _msg: string, buttons?: Array<{ onPress?: () => void }>) => {
      confirmHandler = buttons?.find((b) => typeof b.onPress === "function")?.onPress ?? null;
    },
  },
}));
mock.module("../src/components/MobileMotion", () => ({
  triggerHaptic: noop,
}));

const pendingA = Promise.withResolvers<void>();
const pendingB = Promise.withResolvers<void>();

const closedSessions: Array<{ host: string; id: string; pin?: string }> = [];
const socketUpdates: Array<{ host: string; params: Record<string, unknown> }> = [];
const socketCloses: string[] = [];
const streamPins: Array<{ host: string; pin?: string }> = [];
const inputs: unknown[] = [];
let challengeSignal: AbortSignal | undefined;
let challenges = 0;
let kills = 0;
const unlock = Promise.withResolvers<{ pin: string } | null>();
const connectCounts: Record<string, number> = { A: 0, B: 0 };

type StreamCallbacks = {
  onFrame: (frame: {
    width: number;
    height: number;
    imageBase64: string;
    byteLength?: number;
    mimeType: string;
    capturedAt: string;
  }) => void;
  onVideoPacket: (packet: {
    meta: { codec: "h264"; width: number; height: number; keyframe: boolean };
    payload: Uint8Array;
  }) => void;
  onAck: (ok: boolean, summary: string) => void;
  onAdminPinRequired: (reason: string) => void;
  onSessionExpired: () => void;
  onError: (msg: string) => void;
  onStateChange: (state: string) => void;
};

const latestCallbacks: Record<string, StreamCallbacks | null> = { A: null, B: null };

function makeClient(host: string) {
  let seq = 0;
  return {
    getRemoteDesktopStatus: async (_pin?: string, target?: string) => {
      connectCounts[host] = (connectCounts[host] ?? 0) + 1;
      if (scenario === "host-switch-state-reset" && host === "B") {
        await pendingB.promise;
      }
      if (scenario === "target-switch-rollback-host-change" && host === "A" && target === "host") {
        await pendingA.promise;
        throw new Error("Host target unavailable on A");
      }
      const enabled = !(
        scenario === "host-switch-disabled-stale-close" &&
        host === "A" &&
        connectCounts[host] > 1
      );
      return {
        enabled,
        platform: "darwin",
        activeTarget: target === "host" ? "host" : "mac-node",
        displays: [
          { id: "disp-1", name: "Main", isPrimary: true, width: 1920, height: 1080 },
          { id: "disp-2", name: "Second", isPrimary: false, width: 1920, height: 1080 },
          { id: "disp-3", name: "Third", isPrimary: false, width: 1920, height: 1080 },
        ],
        availableTargets: [],
      };
    },
    getMacNodeStatus: async () => ({
      connected: true,
      allowRemoteDesktopRelay: true,
      deviceName: `Mac-${host}`,
    }),
    createRemoteDesktopSession: async (opts: { displayId?: string; fps: number; maxWidth: number }) => {
      seq += 1;
      if (scenario === "host-switch-stale-create-pin" && host === "A") {
        await pendingA.promise;
      }
      return {
        id: `sess-${host}-${seq}`,
        displayId: opts.displayId ?? "disp-1",
        fps: opts.fps,
        maxWidth: opts.maxWidth,
      };
    },
    closeRemoteDesktopSession: async (id: string, pin?: string) => {
      closedSessions.push({ host, id, pin });
      if (scenario === "host-switch-disabled-stale-close" && host === "A" && connectCounts[host] > 1) {
        await pendingA.promise;
      }
    },
    connectRemoteDesktopStream: (opts: { adminPin?: string }, callbacks: StreamCallbacks) => {
      streamPins.push({ host, pin: opts.adminPin });
      latestCallbacks[host] = callbacks;
      callbacks.onStateChange("connected");
      return {
        updateParams: (params: Record<string, unknown>) => {
          socketUpdates.push({ host, params });
        },
        sendInput: (input: unknown) => {
          inputs.push(input);
          return false;
        },
        probe: noop,
        close: () => {
          socketCloses.push(host);
        },
      };
    },
    selectRemoteDesktopDisplay: async (_sessionId: string, displayId: string) => {
      if (
        (scenario === "display-switch-out-of-order" ||
          scenario === "display-switch-stale-error" ||
          scenario === "display-switch-host-change") &&
        host === "A" &&
        displayId === "disp-2"
      ) {
        await pendingA.promise;
        if (scenario === "display-switch-stale-error") {
          throw new Error("Admin PIN required for display switch");
        }
      }
    },
    sendRemoteDesktopInput: async (input: { type: string; action?: string }) => {
      if (
        (scenario === "apps-refresh-host-switch" ||
          scenario === "apps-refresh-target-switch" ||
          scenario === "input-stale-host-error") &&
        host === "A"
      ) {
        await pendingA.promise;
        if (scenario === "input-stale-host-error") {
          throw new Error("Admin PIN required");
        }
      }
      if (input.type === "app" && input.action === "list") {
        return { ok: true, summary: "apps", data: JSON.stringify([{ name: `MacApp${host}` }]) };
      }
      if (input.type === "app" && input.action === "active_window") {
        return { ok: true, summary: "win", data: `Window ${host}` };
      }
      return { ok: true, summary: `ack-${host}` };
    },
    triggerMacNodeKillSwitch: async () => {
      kills++;
      if (scenario === "killswitch-host-switch" && host === "A") {
        await pendingA.promise;
      }
      return { connected: false, allowRemoteDesktopRelay: false, deviceName: `Killed-${host}` };
    },
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");
const hostA = { id: "host-A", name: "Host A", url: "https://a.invalid", token: "tok-a" };
const hostB = { id: "host-B", name: "Host B", url: "https://b.invalid", token: "tok-b" };

const makeStrings = (suffix = "") =>
  ({
    rdSessionRefreshedAuto: `Refreshed${suffix}`,
    rdFailedStartSession: `Start failed${suffix}`,
    rdFailedSendInput: `Input failed${suffix}`,
    rdFailedSwitchDisplay: `Display failed${suffix}`,
    rdSwitchingToVps: `To VPS${suffix}`,
    rdSwitchingToMac: `To Mac${suffix}`,
    rdKillSwitchReason: `Kill reason${suffix}`,
    rdMacNodeDisconnected: `Mac disconnected${suffix}`,
    rdMacNodeDisconnectFailed: `Kill failed${suffix}`,
    rdKillSwitchTitle: `Kill title${suffix}`,
    rdKillSwitchMessage: `Kill msg${suffix}`,
    rdKillSwitchConfirm: `Confirm${suffix}`,
    rdCodecFallbackNotice: `Fallback${suffix}`,
    cancel: `Cancel${suffix}`,
  }) as never;

const { useRemoteDesktopSession } = await import("../src/hooks/useRemoteDesktopSession");
let current!: ReturnType<typeof useRemoteDesktopSession>;

const defaultStrings = makeStrings();
const fakeT = ((key: string) => key) as never;

function Capture({
  client,
  pin,
  strings,
}: {
  client: ReturnType<typeof makeClient> | null;
  host: typeof hostA | null;
  pin: string;
  strings: ReturnType<typeof makeStrings>;
}) {
  current = useRemoteDesktopSession({
    client: client as never,
    remoteDesktopAdminPin: pin,
    requestAdminUnlock: async ({ prompt }) => {
      challenges++;
      challengeSignal = prompt?.signal;
      return unlock.promise;
    },
    strings,
    t: fakeT,
  });
  return null;
}

const render = (
  client: ReturnType<typeof makeClient> | null,
  host: typeof hostA | null,
  pin = "",
  strings = defaultStrings,
) =>
  act(async () => {
    root.render(<Capture client={client} host={host} pin={pin} strings={strings} />);
  });

const snapshot = () => ({
  sessionId: current.session?.id ?? null,
  statusEnabled: current.status?.enabled ?? null,
  macDevice: (current.macNodeStatus as { deviceName?: string } | null)?.deviceName ?? null,
  selectedDisplayId: current.selectedDisplayId ?? null,
  selectedTarget: current.selectedTarget,
  activeCodec: current.activeCodec,
  frameData: current.frame?.imageBase64 ?? null,
  h264Meta: current.h264Meta,
  gopLength: current.getBufferedH264Gop().length,
  runningApps: current.runningApps.map((a) => a.name),
  activeWindowTitle: current.activeWindowTitle,
  streamState: current.streamState,
  errorText: current.errorText,
  ackNote: current.ackNote,
  adminPinPromptOpen: !!challengeSignal && !challengeSignal.aborted,
  challengeAborted: challengeSignal?.aborted,
  loading: current.loading,
});

const result: Record<string, unknown> = {};

if (scenario === "gestures-touch" || scenario === "gestures-trackpad") {
  const { useRemoteDesktopGestures } = await import("../src/hooks/useRemoteDesktopGestures");
  let control!: ReturnType<typeof useRemoteDesktopGestures>;
  function Canvas() {
    control = useRemoteDesktopGestures({
      dimensions: { width: 1000, height: 500 },
      rotated: false,
      enabled: true,
      trackpad: scenario === "gestures-trackpad",
      send: (input) => inputs.push(input),
      onActivity: noop,
    });
    return null;
  }
  const touches = (...coords: number[][]) =>
    ({
      nativeEvent: { touches: coords.map(([locationX, locationY]) => ({ locationX, locationY })) },
    }) as never;
  await act(async () => {
    root.render(<Canvas />);
  });
  await act(async () => {
    control.setSize({ width: 400, height: 400 });
  });
  await act(async () => {
    const events = control.responder;
    events.onResponderStart(touches([60, 120], [140, 180]));
    events.onResponderMove(touches([70, 140], [150, 200]));
    events.onResponderRelease();
    events.onResponderStart(touches([100, 160], [120, 160]));
    events.onResponderMove(touches([0, 160], [300, 160]));
    events.onResponderRelease();
  });
  result.zoom = control.zoom;
  await act(async () => {
    control.setZoom(0);
  });
  result.reset = control.zoom;
} else if (scenario === "host-switch-stale-create-pin") {
  await render(clientA, hostA, "pin-A");
  await render(clientB, hostB, "");
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "host-switch-state-reset") {
  await render(clientA, hostA, "pin-A");
  await act(async () => {
    latestCallbacks.A?.onVideoPacket({
      meta: { codec: "h264", width: 1280, height: 720, keyframe: true },
      payload: new Uint8Array([1, 2, 3]),
    });
    latestCallbacks.A?.onAck(true, "ack-from-A");
    latestCallbacks.A?.onAdminPinRequired("PIN on A");
    await current.refreshRunningApps();
  });
  result.onA = snapshot();
  await render(clientB, hostB, "");
  result.onBPending = snapshot();
  pendingB.resolve();
  await act(async () => {
    await Promise.resolve();
  });
} else if (scenario === "host-switch-close-with-origin-pin") {
  await render(clientA, hostA, "pin-A");
  await render(clientB, hostB, "pin-B");
  result.after = snapshot();
} else if (scenario === "host-switch-disabled-stale-close") {
  await render(clientA, hostA, "pin-A");
  let disablePromise!: Promise<boolean>;
  await act(async () => {
    disablePromise = current.loadAndConnect();
  });
  await render(clientB, hostB, "pin-B");
  await act(async () => {
    pendingA.resolve();
    await disablePromise;
  });
  result.after = snapshot();
} else if (scenario === "display-switch-out-of-order" || scenario === "display-switch-stale-error") {
  await render(clientA, hostA, "pin-A");
  let slowSwitch!: Promise<void>;
  await act(async () => {
    slowSwitch = current.handleSwitchDisplay("disp-2");
    await current.handleSwitchDisplay("disp-3");
  });
  await act(async () => {
    pendingA.resolve();
    await slowSwitch;
  });
  result.after = snapshot();
} else if (scenario === "display-switch-host-change") {
  await render(clientA, hostA, "pin-A");
  let slowSwitch!: Promise<void>;
  await act(async () => {
    slowSwitch = current.handleSwitchDisplay("disp-2");
  });
  await render(clientB, hostB, "pin-B");
  await act(async () => {
    pendingA.resolve();
    await slowSwitch;
  });
  result.after = snapshot();
} else if (scenario === "apps-refresh-host-switch") {
  await render(clientA, hostA, "pin-A");
  let refreshPromise!: Promise<void>;
  await act(async () => {
    refreshPromise = current.refreshRunningApps();
  });
  await render(clientB, hostB, "pin-B");
  await act(async () => {
    pendingA.resolve();
    await refreshPromise;
  });
  result.after = snapshot();
} else if (scenario === "apps-refresh-target-switch") {
  await render(clientA, hostA, "pin-A");
  let refreshPromise!: Promise<void>;
  await act(async () => {
    refreshPromise = current.refreshRunningApps();
  });
  await act(async () => {
    current.handleSwitchTarget("host", "mac-node");
  });
  await act(async () => {
    pendingA.resolve();
    await refreshPromise;
  });
  result.after = snapshot();
} else if (scenario === "input-stale-host-error") {
  await render(clientA, hostA, "pin-A");
  let inputPromise!: Promise<unknown>;
  await act(async () => {
    inputPromise = current
      .sendRdInput({ type: "keyboard", action: "type", text: "hi" }, { preferHttp: true })
      .catch(() => null);
  });
  await render(clientB, hostB, "pin-B");
  await act(async () => {
    pendingA.resolve();
    await inputPromise;
  });
  result.after = snapshot();
} else if (scenario === "killswitch-host-switch") {
  await render(clientA, hostA, "pin-A");
  await act(async () => {
    current.handleMacNodeKillSwitch();
    confirmHandler?.();
  });
  await render(clientB, hostB, "pin-B");
  const closesBeforeResolve = socketCloses.filter((h) => h === "B").length;
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.closesBeforeResolve = closesBeforeResolve;
  result.closesAfterResolve = socketCloses.filter((h) => h === "B").length;
  result.after = snapshot();
} else if (scenario === "target-switch-rollback-host-change") {
  await render(clientA, hostA, "pin-A");
  await act(async () => {
    current.handleSwitchTarget("host", "mac-node");
  });
  await render(clientB, hostB, "pin-B");
  await act(async () => {
    current.handleSwitchTarget("host", "mac-node");
  });
  await act(async () => {
    pendingA.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "stale-jpeg-frame-after-target-switch") {
  await render(clientA, hostA, "pin-A");
  await act(async () => {
    latestCallbacks.A?.onFrame({
      width: 640,
      height: 360,
      imageBase64: "STALE_FRAME_MAC",
      mimeType: "image/jpeg",
      capturedAt: "2026-12-28T00:00:00Z",
    });
  });
  await act(async () => {
    current.handleSwitchTarget("host", "mac-node");
  });
  await act(async () => {
    latestCallbacks.A?.onVideoPacket({
      meta: { codec: "h264", width: 1280, height: 720, keyframe: true },
      payload: new Uint8Array([7, 8, 9]),
    });
    for (const cb of rafQueue.splice(0)) cb();
  });
  result.after = snapshot();
} else if (scenario === "language-change-no-reconnect") {
  await render(clientA, hostA, "pin-A", makeStrings("-en"));
  await act(async () => {
    await current.handleSwitchDisplay("disp-2");
  });
  const countBefore = connectCounts.A;
  await render(clientA, hostA, "pin-A", makeStrings("-id"));
  result.countBefore = countBefore;
  result.countAfter = connectCounts.A;
  result.after = snapshot();
} else if (scenario === "unlock" || scenario === "stale-unlock") {
  await render(clientA, hostA);
  await act(async () => {
    latestCallbacks.A?.onAdminPinRequired("Admin PIN required");
    latestCallbacks.A?.onAdminPinRequired("Admin PIN required");
  });
  if (scenario === "stale-unlock") await render(clientB, hostB, "pin-B");
  await act(async () => {
    unlock.resolve({ pin: "123456" });
  });
  result.after = snapshot();
} else if (scenario === "stale-controls") {
  await render(clientA, hostA);
  const old = current.session?.id;
  await act(async () => {
    current.handleMacNodeKillSwitch();
    current.handleSwitchTarget("host", "mac-node");
  });
  await act(async () => {
    confirmHandler?.();
    await current.sendRdInput({ type: "keyboard", action: "type", text: "old", sessionId: old });
    await current.sendRdInput({
      type: "keyboard",
      action: "type",
      text: "new",
      sessionId: current.session?.id,
    });
  });
} else if (scenario === "connect-ok") {
  await render(clientA, hostA, "pin-A");
  await act(async () => {
    latestCallbacks.A?.onFrame({
      width: 800,
      height: 600,
      imageBase64: "FRAME_OK",
      mimeType: "image/jpeg",
      capturedAt: "2026-12-28T00:00:00Z",
    });
    for (const cb of rafQueue.splice(0)) cb();
    await current.handleSwitchDisplay("disp-2");
    await current.refreshRunningApps();
  });
  result.after = snapshot();
} else if (scenario === "unmount-cleanup-ok") {
  await render(clientA, hostA, "pin-A");
  await act(async () => {
    root.unmount();
  });
  result.unmounted = true;
}

if (!result.unmounted) {
  await act(async () => {
    root.unmount();
  });
}

console.log(
  JSON.stringify({
    ...result,
    closedSessions,
    socketUpdates,
    socketCloses,
    streamPins,
    challenges,
    inputs,
    kills,
    connectCounts,
  }),
);
