// Isolate React Native, Expo, and Host mocks from the other Mobile tests.
import { mock } from "bun:test";
import type { NotificationInboxSummary } from "@sapbot/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = process.argv[2] ?? "";
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  __DEV__: false,
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});

const unhandledRejections: string[] = [];
process.on("unhandledRejection", (reason) => {
  unhandledRejections.push(reason instanceof Error ? reason.message : String(reason));
});

const container = (() => {
  const makeEl = (tagName: string) => {
    const el: Record<string, unknown> = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      ownerDocument,
      style: {},
      children: [] as unknown[],
      childNodes: [] as unknown[],
      attributes: {} as Record<string, string>,
      parentNode: null as unknown,
      addEventListener: noop,
      removeEventListener: noop,
      setAttribute(k: string, v: string) {
        (this.attributes as Record<string, string>)[k] = String(v);
      },
      removeAttribute(k: string) {
        delete (this.attributes as Record<string, string>)[k];
      },
      appendChild(child: Record<string, unknown>) {
        child.parentNode = this;
        (this.childNodes as unknown[]).push(child);
        if (child.nodeType === 1) (this.children as unknown[]).push(child);
        return child;
      },
      removeChild(child: Record<string, unknown>) {
        const idx = (this.childNodes as unknown[]).indexOf(child);
        if (idx >= 0) (this.childNodes as unknown[]).splice(idx, 1);
        const cidx = (this.children as unknown[]).indexOf(child);
        if (cidx >= 0) (this.children as unknown[]).splice(cidx, 1);
        child.parentNode = null;
        return child;
      },
      insertBefore(child: Record<string, unknown>, ref: Record<string, unknown> | null) {
        child.parentNode = this;
        const nodes = this.childNodes as unknown[];
        const idx = ref ? nodes.indexOf(ref) : -1;
        if (idx >= 0) nodes.splice(idx, 0, child);
        else nodes.push(child);
        if (child.nodeType === 1) (this.children as unknown[]).push(child);
        return child;
      },
    };
    return el;
  };
  Object.assign(ownerDocument, {
    createElement: (tag: string) => makeEl(tag),
    createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text, data: text, parentNode: null }),
    createElementNS: (_ns: string, tag: string) => makeEl(tag),
  });
  return makeEl("div");
})();

const root = createRoot(container as unknown as Element);

interface RecordedPressable {
  label: string;
  accessibilityLabel: string;
  disabled?: boolean;
  onPress?: () => void;
}

interface RecordedInput {
  placeholder: string;
  value: string;
  editable?: boolean;
  onChangeText?: (v: string) => void;
}

const recorded = {
  pressables: [] as RecordedPressable[],
  inputs: [] as RecordedInput[],
  texts: [] as string[],
  voiceHudRendered: false,
  inboxModalRendered: false,
  inboxModalVisible: false,
};

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.inputs.length = 0;
  recorded.texts.length = 0;
  recorded.voiceHudRendered = false;
  recorded.inboxModalRendered = false;
  recorded.inboxModalVisible = false;
}

function flattenText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (typeof node === "object" && "props" in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return flattenText(props?.children);
  }
  return "";
}

const routerCalls = {
  replace: [] as unknown[],
  push: [] as unknown[],
};

mock.module("expo-router", () => ({
  router: {
    replace: (target: unknown) => {
      routerCalls.replace.push(target);
    },
    push: (target: unknown) => {
      routerCalls.push.push(target);
    },
  },
  usePathname: () => "/agents",
}));

mock.module("expo-linear-gradient", () => ({
  LinearGradient: ({ children }: { children?: ReactNode }) => children ?? null,
}));

mock.module("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children ?? null,
}));

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  ActivityIndicator: () => null,
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  View: ({ children, collapsable }: { children?: ReactNode; collapsable?: boolean }) => {
    if (scenario.startsWith("shell-") && collapsable === false) {
      resetRecorded();
    }
    return children ?? null;
  },
  Pressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => {
    recorded.pressables.push({
      label: flattenText(children) || accessibilityLabel || "",
      accessibilityLabel: accessibilityLabel ?? "",
      disabled,
      onPress,
    });
    return children ?? null;
  },
  Text: ({ children }: { children?: ReactNode }) => {
    const text = flattenText(children);
    if (text) recorded.texts.push(text);
    return null;
  },
  TextInput: ({
    placeholder,
    value,
    editable,
    onChangeText,
  }: {
    placeholder?: string;
    value?: string;
    editable?: boolean;
    onChangeText?: (v: string) => void;
  }) => {
    recorded.inputs.push({
      placeholder: placeholder ?? "",
      value: value ?? "",
      editable,
      onChangeText,
    });
    return null;
  },
}));

mock.module("../src/components/MobileMotion", () => ({
  MotionPulseDot: () => null,
  MotionPressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => {
    recorded.pressables.push({
      label: flattenText(children) || accessibilityLabel || "",
      accessibilityLabel: accessibilityLabel ?? "",
      disabled,
      onPress,
    });
    return children ?? null;
  },
}));

mock.module("../src/components/MobileIcons", () => ({
  MobileIcon: ({ name }: { name: string }) => name,
}));

mock.module("../src/components/SapBotMark", () => ({
  SapBotMark: () => null,
}));

mock.module("../src/components/MobileVoiceHudModal", () => ({
  MobileVoiceHudTrigger: () => {
    recorded.voiceHudRendered = true;
    return null;
  },
}));

mock.module("../src/components/KeyboardSheetModal", () => ({
  useMeasuredKeyboardPadding: () => ({ keyboardVisible: false, keyboardPadding: 0 }),
  KeyboardSheetModal: ({ visible, children }: { visible: boolean; children?: ReactNode }) => {
    if (scenario.startsWith("inbox-") && visible) {
      resetRecorded();
    }
    if (!visible) return null;
    return children ?? null;
  },
}));

if (scenario.startsWith("shell-")) {
  mock.module("../src/components/MobileInboxModal", () => ({
    MobileInboxModal: ({ visible }: { visible: boolean }) => {
      recorded.inboxModalRendered = true;
      recorded.inboxModalVisible = visible;
      return null;
    },
  }));
}

mock.module("../src/theme", () => ({
  useHorizonPalette: () => ({
    mode: "dark",
    canvas: "#05060A",
    surface: "#11131B",
    card: "#161923",
    border: "#25293A",
    borderStrong: "#353B52",
    text: "#FFFFFF",
    textMuted: "#9BA3B8",
    textSubtle: "#7A8298",
    accent: "#6C8CFF",
    accentSoft: "#8EA6FF",
    amber: "#F59E0B",
    emerald: "#10B981",
    danger: "#EF4444",
    dockActiveBg: "#6C8CFF",
    dockActiveFg: "#FFFFFF",
  }),
}));

const mockI18nApi = {
  language: "en" as const,
  strings: {
    back: "Back",
    hostNotPaired: "Not paired",
    hostVpsOnline: "VPS Online",
    hostMacOnline: "Mac Online",
    hostConnecting: "Connecting",
    hostDisconnected: "Disconnected",
    shellReconnectHostAction: "Reconnect",
    shellSignOutHostAction: "Sign Out",
    estopEngagedBanner: "ESTOP Engaged",
    pendingApprovalA11y: "Pending approval",
    dockHub: "Hub",
    dockChat: "Chat",
    dockChannels: "Channels",
    dockVpsScreen: "VPS Screen",
    dockMacScreen: "Mac Screen",
    dockSettings: "Settings",
  },
  t: (en: string, _idOrParams?: string | Record<string, string | number>) => en,
};

mock.module("../src/i18n", () => ({
  useI18n: () => mockI18nApi,
}));

mock.module("../src/pairingDiagnostics", () => ({
  diagnosePairingFailure: (err: string) => ({
    isPaused: err.toLowerCase().includes("paused"),
    isRevokedOrUnauthorized: err.toLowerCase().includes("revoked") || err.includes("401"),
    message: err,
  }),
}));

mock.module("../src/push/notificationRouting", () => ({
  notificationHostKey: (host: { id: string }) => host.id,
  notificationRoute: (_host: unknown, item: { agentId?: string | null }) =>
    item.agentId ? `/chat/${item.agentId}` : null,
}));

interface MockClient {
  id: string;
  setBridgePaused: (paused: boolean, pin?: string) => Promise<void>;
  listNotifications: (opts?: { limit?: number }) => Promise<NotificationInboxSummary>;
  updateNotificationPreferences: (patch: Record<string, unknown>) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
}

interface MockHostContext {
  host: { id: string; name: string; mode?: "vps" | "mac"; environmentId?: string } | null;
  client: MockClient | null;
  hostPlatform: string | null;
  connectionState: "connected" | "connecting" | "disconnected" | "error";
  authError: string | null;
  agents: Array<{ id: string; name: string }>;
  activeAgentId: string | null;
  estopStatus: { engaged: boolean } | null;
  pendingInteractions: Array<{ id: string; agentId: string; channelId?: string }>;
  unreadNotificationCount: number;
  outboxItems: Array<{
    id: string;
    hostKey: string;
    prompt: string;
    requiresReview?: boolean;
    lastError?: string | null;
  }>;
  outboxError: "environment" | "unavailable" | null;
  sessionAdminPin: string;
  setSessionAdminPin: (pin: string) => void;
  refreshAgents: () => Promise<void>;
  unpair: () => Promise<boolean>;
  pushRegistration: { ok: boolean; reason?: string } | null;
  registerPushNotifications: (req?: boolean) => Promise<{ ok: boolean; reason?: string }>;
  refreshUnreadNotifications: () => Promise<void>;
  flushOutbox: (opts: { confirmedIds?: string[] }) => Promise<{ sentIds: string[]; remaining: unknown[] }>;
  removeOutboxItem: (id: string) => Promise<void>;
}

function makeSummary(overrides: Partial<NotificationInboxSummary> = {}): NotificationInboxSummary {
  return {
    unreadCount: 2,
    items: [
      {
        id: "notif-1",
        title: "Agent finished build",
        body: "All checks passed",
        category: "agent",
        agentId: "agent-1",
        createdAt: "2026-12-28T08:00:00.000Z",
        readAt: null,
      },
    ],
    preferences: {
      dndEnabled: false,
      dndStartHour: 22,
      dndEndHour: 7,
      dndTimezone: "UTC",
      escalateApprovalMinutes: 5,
    },
    ...overrides,
  } as NotificationInboxSummary;
}

function makeClient(id: string, overrides: Partial<MockClient> = {}): MockClient {
  return {
    id,
    setBridgePaused: async () => {},
    listNotifications: async () => makeSummary(),
    updateNotificationPreferences: async () => {},
    markAllNotificationsRead: async () => {},
    markNotificationRead: async () => {},
    ...overrides,
  };
}

let currentHostCtx: MockHostContext = {
  host: { id: "host-a", name: "Host A", mode: "vps", environmentId: "env-a" },
  client: makeClient("client-a"),
  hostPlatform: "linux",
  connectionState: "connected",
  authError: null,
  agents: [{ id: "agent-1", name: "Agent 1" }],
  activeAgentId: "agent-1",
  estopStatus: null,
  pendingInteractions: [],
  unreadNotificationCount: 0,
  outboxItems: [],
  outboxError: null,
  sessionAdminPin: "",
  setSessionAdminPin: noop,
  refreshAgents: async () => {},
  unpair: async () => true,
  pushRegistration: { ok: false },
  registerPushNotifications: async () => ({ ok: true }),
  refreshUnreadNotifications: async () => {},
  flushOutbox: async () => ({ sentIds: [], remaining: [] }),
  removeOutboxItem: async () => {},
};

mock.module("../src/context/HostContext", () => ({
  useHost: () => currentHostCtx,
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function findButton(labelIncludes: string): RecordedPressable {
  const found = recorded.pressables.find(
    (p) => p.label.includes(labelIncludes) || p.accessibilityLabel.includes(labelIncludes),
  );
  if (!found) {
    throw new Error(
      `Button "${labelIncludes}" not found. Available: ${recorded.pressables
        .map((p) => `${p.label}|${p.accessibilityLabel}`)
        .join(", ")}`,
    );
  }
  return found;
}

function findInput(placeholderIncludes: string): RecordedInput {
  const found = recorded.inputs.find((i) => i.placeholder.includes(placeholderIncludes));
  if (!found) {
    throw new Error(
      `Input "${placeholderIncludes}" not found. Available: ${recorded.inputs.map((i) => i.placeholder).join(", ")}`,
    );
  }
  return found;
}

async function main() {
  const { HorizonShell } = await import("../src/components/MobileShell");
  const { MobileInboxModal } = await import("../src/components/MobileInboxModal");

  // ---------------------------------------------------------------------------
  // MobileShell (HorizonShell) scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "shell-hidedock-hides-bell-voice-and-inbox") {
    currentHostCtx = {
      ...currentHostCtx,
      unreadNotificationCount: 5,
      outboxItems: [{ id: "o1", hostKey: "host-a", prompt: "Private message" }],
      connectionState: "connected",
    };

    await act(async () => {
      root.render(
        <HorizonShell activeDock="hub" hideDock hostPillLabel="Locked" hostPillTone="warning">
          {null}
        </HorizonShell>,
      );
    });
    await flush();

    const bellRendered = recorded.pressables.some(
      (p) => p.accessibilityLabel.includes("Notifications") || p.label.includes("bell"),
    );

    console.log(
      JSON.stringify({
        bellRendered,
        voiceHudRendered: recorded.voiceHudRendered,
        inboxModalRendered: recorded.inboxModalRendered,
      }),
    );
    return;
  }

  if (scenario === "shell-host-switch-closes-inbox-and-clears-resume-pin") {
    const clientA = makeClient("client-a", {
      setBridgePaused: async () => {
        throw new Error("Host A wrong PIN");
      },
    });
    const clientB = makeClient("client-b");

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A", mode: "vps" },
      client: clientA,
      authError: "Mobile bridge paused",
    };

    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    // Open inbox modal, type Host A's Admin PIN, trigger a Resume Bridge error.
    await act(async () => {
      findButton("Notifications").onPress?.();
    });
    await act(async () => {
      findInput("Admin PIN").onChangeText?.("host-a-pin");
    });
    await act(async () => {
      findButton("Resume Bridge").onPress?.();
    });
    await flush();

    // Switch to Host B (also paused).
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B", mode: "vps" },
      client: clientB,
      authError: "Mobile bridge paused",
    };
    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    const resumePinOnHostB = findInput("Admin PIN").value;
    const hostAErrorVisibleOnHostB = recorded.texts.some((txt) => txt.includes("Host A wrong PIN"));

    console.log(
      JSON.stringify({
        inboxVisibleOnHostB: recorded.inboxModalVisible,
        resumePinOnHostB,
        hostAErrorVisibleOnHostB,
      }),
    );
    return;
  }

  if (scenario === "shell-resume-bridge-double-tap") {
    let setBridgePausedCalls = 0;
    const resumeD = deferred<void>();
    const clientA = makeClient("client-a", {
      setBridgePaused: () => {
        setBridgePausedCalls += 1;
        return resumeD.promise;
      },
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
      authError: "Mobile bridge paused",
    };

    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    const btn = findButton("Resume Bridge");
    act(() => {
      btn.onPress?.();
      btn.onPress?.();
    });
    await flush();

    await act(async () => {
      resumeD.resolve();
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ setBridgePausedCalls }));
    return;
  }

  if (scenario === "shell-resume-bridge-stale-host-switch") {
    const resumeA1 = deferred<void>();
    const resumeA2 = deferred<void>();
    let hostBSetSessionPinCalls = 0;
    let hostBRefreshAgentsCalls = 0;

    // Part 1: Host A's in-flight Resume Bridge resolves AFTER switching to Host B.
    let callIdx = 0;
    const clientA = makeClient("client-a", {
      setBridgePaused: () => {
        callIdx += 1;
        return callIdx === 1 ? resumeA1.promise : resumeA2.promise;
      },
    });
    const clientB = makeClient("client-b");

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A", mode: "vps" },
      client: clientA,
      authError: "Mobile bridge paused",
      setSessionAdminPin: () => {
        hostBSetSessionPinCalls += 1;
      },
      refreshAgents: async () => {
        hostBRefreshAgentsCalls += 1;
      },
    };

    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    await act(async () => {
      findInput("Admin PIN").onChangeText?.("host-a-pin");
    });
    act(() => {
      findButton("Resume Bridge").onPress?.();
    });
    await flush();

    // Switch to Host B and type Host B's PIN.
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B", mode: "vps" },
      client: clientB,
      authError: "Mobile bridge paused",
      setSessionAdminPin: () => {
        hostBSetSessionPinCalls += 1;
      },
      refreshAgents: async () => {
        hostBRefreshAgentsCalls += 1;
      },
    };
    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    await act(async () => {
      findInput("Admin PIN").onChangeText?.("host-b-pin");
    });

    // Stale Host A resume resolves -> must NOT wipe Host B PIN or call session/refresh!
    await act(async () => {
      resumeA1.resolve();
      await Promise.resolve();
    });
    await flush();
    const hostBPinAfterStaleSuccess = findInput("Admin PIN").value;

    // Part 2: Start another resume on Host A, switch to Host B, then reject Host A -> must NOT show Host A error on Host B.
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A", mode: "vps" },
      client: clientA,
      authError: "Mobile bridge paused",
    };
    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();
    act(() => {
      findButton("Resume Bridge").onPress?.();
    });
    await flush();

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B", mode: "vps" },
      client: clientB,
      authError: "Mobile bridge paused",
    };
    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    await act(async () => {
      resumeA2.reject(new Error("Host A resume failed"));
      await Promise.resolve();
    });
    await flush();

    const hostAErrorOnHostB = recorded.texts.some((txt) => txt.includes("Host A resume failed"));

    console.log(
      JSON.stringify({
        hostBPinAfterStaleSuccess,
        hostBSetSessionPinCalls,
        hostBRefreshAgentsCalls,
        hostAErrorOnHostB,
      }),
    );
    return;
  }

  if (scenario === "shell-sign-out-double-tap-and-stale-nav") {
    let doubleTapUnpairCalls = 0;
    const unpair1 = deferred<boolean>();

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A", mode: "vps" },
      client: makeClient("client-a"),
      authError: "Device revoked (401)",
      unpair: () => {
        doubleTapUnpairCalls += 1;
        return unpair1.promise;
      },
    };

    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    const signOutBtn = findButton("Sign Out");
    act(() => {
      signOutBtn.onPress?.();
      signOutBtn.onPress?.();
    });
    await flush();

    // Switch host before unpair resolves -> stale router.replace("/") must NOT fire!
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B", mode: "vps" },
      client: makeClient("client-b"),
      authError: null,
    };
    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    await act(async () => {
      unpair1.resolve(true);
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        doubleTapUnpairCalls,
        staleRouterReplaceCalls: routerCalls.replace.length,
      }),
    );
    return;
  }

  if (scenario === "shell-active-happy-path") {
    let resumeCompleted = false;
    const clientA = makeClient("client-a", {
      setBridgePaused: async (paused) => {
        if (!paused) resumeCompleted = true;
      },
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
      authError: "Mobile bridge paused",
      unreadNotificationCount: 3,
      connectionState: "connected",
    };

    await act(async () => {
      root.render(<HorizonShell activeDock="hub">{null}</HorizonShell>);
    });
    await flush();

    const bellRendered = recorded.pressables.some((p) => p.accessibilityLabel.includes("Notifications"));
    await act(async () => {
      findButton("Notifications").onPress?.();
    });
    await flush();
    const inboxVisibleAfterBellTap = recorded.inboxModalVisible;

    await act(async () => {
      findButton("Resume Bridge").onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        bellRendered,
        voiceHudRendered: recorded.voiceHudRendered,
        inboxVisibleAfterBellTap,
        resumeCompleted,
      }),
    );
    return;
  }

  // ---------------------------------------------------------------------------
  // MobileInboxModal scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "inbox-out-of-order-load-keeps-newest") {
    const slowOldLoad = deferred<NotificationInboxSummary>();
    const fastNewLoad = deferred<NotificationInboxSummary>();

    const oldClient = makeClient("client-old", {
      listNotifications: () => slowOldLoad.promise,
    });
    const newClient = makeClient("client-new", {
      listNotifications: () => fastNewLoad.promise,
    });

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-same-key", name: "Host Same Key" },
      client: oldClient,
    };
    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    // Route failover / token refresh creates a new client instance on the same host key!
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-same-key", name: "Host Same Key" },
      client: newClient,
    };
    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    // Newer load resolves first!
    await act(async () => {
      fastNewLoad.resolve(
        makeSummary({
          unreadCount: 1,
          items: [
            {
              id: "n-new",
              title: "Fresh notification",
              body: "Newest state",
              category: "agent",
              createdAt: "2026-12-28T08:05:00.000Z",
              readAt: null,
            } as NotificationInboxSummary["items"][number],
          ],
          preferences: {
            dndEnabled: true,
            dndStartHour: 23,
            dndEndHour: 6,
            dndTimezone: "Asia/Jakarta",
            escalateApprovalMinutes: 10,
          },
        }),
      );
      await Promise.resolve();
    });
    await flush();

    // Older load resolves late -> must be ignored!
    await act(async () => {
      slowOldLoad.resolve(
        makeSummary({
          unreadCount: 9,
          items: [
            {
              id: "n-old",
              title: "Stale notification",
              body: "Old state",
              category: "agent",
              createdAt: "2026-12-28T07:00:00.000Z",
              readAt: null,
            } as NotificationInboxSummary["items"][number],
          ],
          preferences: {
            dndEnabled: false,
            dndStartHour: 22,
            dndEndHour: 7,
            dndTimezone: "UTC",
            escalateApprovalMinutes: 5,
          },
        }),
      );
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        dndIsOn: recorded.texts.some((txt) => txt.includes("DND: On")),
        hasNewTitle: recorded.texts.some((txt) => txt.includes("Fresh notification")),
        hasOldTitle: recorded.texts.some((txt) => txt.includes("Stale notification")),
      }),
    );
    return;
  }

  if (scenario === "inbox-load-preserves-quiet-hours-draft") {
    const clientA = makeClient("client-a", {
      listNotifications: async () =>
        makeSummary({
          preferences: {
            dndEnabled: false,
            dndStartHour: 22,
            dndEndHour: 7,
            dndTimezone: "UTC",
            escalateApprovalMinutes: 5,
          },
        }),
      updateNotificationPreferences: async () => {},
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
    };

    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    // Open Quiet Hours and edit startHour and timezone.
    await act(async () => {
      findButton("Quiet Hours").onPress?.();
    });
    await flush();

    await act(async () => {
      recorded.inputs[0]?.onChangeText?.("20");
      findInput("Asia/Jakarta").onChangeText?.("Asia/Jakarta");
    });
    await flush();

    // Toggle DND -> calls load(), which must NOT overwrite the user's in-progress Quiet Hours draft!
    await act(async () => {
      findButton("DND: Off").onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        startHourAfterDndReload: recorded.inputs[0]?.value ?? "",
        timezoneAfterDndReload: findInput("Asia/Jakarta").value,
      }),
    );
    return;
  }

  if (scenario === "inbox-unmount-aborts-load-and-refresh-unread") {
    let refreshUnreadCalls = 0;
    const loadD = deferred<NotificationInboxSummary>();
    const clientA = makeClient("client-a", {
      listNotifications: () => loadD.promise,
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
      refreshUnreadNotifications: async () => {
        refreshUnreadCalls += 1;
      },
    };

    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    // Close modal before load finishes!
    await act(async () => {
      root.render(<MobileInboxModal visible={false} onClose={noop} />);
    });
    await flush();

    await act(async () => {
      loadD.resolve(makeSummary());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ refreshUnreadCalls }));
    return;
  }

  if (scenario === "inbox-dnd-and-quiet-hours-error-handling") {
    const clientA = makeClient("client-a", {
      listNotifications: async () => makeSummary(),
      updateNotificationPreferences: async () => {
        throw new Error("Host preference write failed");
      },
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
    };

    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    // 1. Toggle DND fails -> caught cleanly, shows error.
    await act(async () => {
      findButton("DND: Off").onPress?.();
    });
    await flush();
    const dndErrorVisible = recorded.texts.some((txt) => txt.includes("Host preference write failed"));

    // 2. Open Quiet Hours and tap Save Quiet Hours -> fails -> caught cleanly, keeps box open, shows error.
    await act(async () => {
      findButton("Quiet Hours").onPress?.();
    });
    await flush();
    await act(async () => {
      findButton("Save Quiet Hours").onPress?.();
    });
    await flush();

    const quietHoursErrorVisible = recorded.texts.some((txt) => txt.includes("Host preference write failed"));
    const quietHoursStillOpenAfterError = recorded.pressables.some((p) =>
      p.label.includes("Save Quiet Hours"),
    );

    console.log(
      JSON.stringify({
        unhandledRejections,
        dndErrorVisible,
        quietHoursErrorVisible,
        quietHoursStillOpenAfterError,
      }),
    );
    return;
  }

  if (scenario === "inbox-mark-all-read-and-enable-push-error-handling") {
    const clientA = makeClient("client-a", {
      listNotifications: async () => makeSummary({ unreadCount: 3 }),
      markAllNotificationsRead: async () => {
        throw new Error("Mark all read failed");
      },
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
      registerPushNotifications: async () => {
        throw new Error("Push registration crashed");
      },
    };

    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    await act(async () => {
      findButton("Mark all read").onPress?.();
    });
    await flush();
    const markAllErrorVisible = recorded.texts.some((txt) => txt.includes("Mark all read failed"));

    await act(async () => {
      findButton("Enable Push Alerts").onPress?.();
    });
    await flush();
    const pushErrorVisible = recorded.texts.some((txt) => txt.includes("Push registration crashed"));

    console.log(
      JSON.stringify({
        unhandledRejections,
        markAllErrorVisible,
        pushErrorVisible,
      }),
    );
    return;
  }

  if (scenario === "inbox-double-tap-dnd-and-mark-all-read") {
    let updatePrefsCalls = 0;
    let markAllReadCalls = 0;
    const dndD = deferred<void>();
    const markAllD = deferred<void>();

    const clientA = makeClient("client-a", {
      listNotifications: async () => makeSummary({ unreadCount: 2 }),
      updateNotificationPreferences: () => {
        updatePrefsCalls += 1;
        return dndD.promise;
      },
      markAllNotificationsRead: () => {
        markAllReadCalls += 1;
        return markAllD.promise;
      },
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
    };

    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    const dndBtn = findButton("DND: Off");
    act(() => {
      dndBtn.onPress?.();
      dndBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      dndD.resolve();
      await Promise.resolve();
    });
    await flush();

    const markAllBtn = findButton("Mark all read");
    act(() => {
      markAllBtn.onPress?.();
      markAllBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      markAllD.resolve();
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ updatePrefsCalls, markAllReadCalls }));
    return;
  }

  if (scenario === "inbox-double-tap-retry-outbox-and-enable-push") {
    let flushOutboxCalls = 0;
    let registerPushCalls = 0;
    const flushD = deferred<{ sentIds: string[]; remaining: unknown[] }>();
    const pushD = deferred<{ ok: boolean; reason?: string }>();

    currentHostCtx = {
      ...currentHostCtx,
      client: makeClient("client-a"),
      outboxItems: [{ id: "out-1", hostKey: "host-a", prompt: "Queued msg" }],
      flushOutbox: () => {
        flushOutboxCalls += 1;
        return flushD.promise;
      },
      registerPushNotifications: () => {
        registerPushCalls += 1;
        return pushD.promise;
      },
    };

    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    // First tap switches "Retry All" -> "Confirm".
    await act(async () => {
      findButton("Retry All").onPress?.();
    });
    await flush();

    const confirmBtn = findButton("Confirm");
    act(() => {
      confirmBtn.onPress?.();
      confirmBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      flushD.resolve({ sentIds: ["out-1"], remaining: [] });
      await Promise.resolve();
    });
    await flush();

    const pushBtn = findButton("Enable Push Alerts");
    act(() => {
      pushBtn.onPress?.();
      pushBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      pushD.resolve({ ok: true });
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ flushOutboxCalls, registerPushCalls }));
    return;
  }

  if (scenario === "inbox-double-tap-remove-outbox-and-notification-row") {
    let removeOutboxCalls = 0;
    let markReadCalls = 0;
    let closeCalls = 0;
    const removeD = deferred<void>();

    const clientA = makeClient("client-a", {
      listNotifications: async () => makeSummary(),
      markNotificationRead: async () => {
        markReadCalls += 1;
      },
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
      outboxItems: [{ id: "out-1", hostKey: "host-a", prompt: "Queued msg" }],
      removeOutboxItem: () => {
        removeOutboxCalls += 1;
        return removeD.promise;
      },
    };

    await act(async () => {
      root.render(
        <MobileInboxModal
          visible
          onClose={() => {
            closeCalls += 1;
          }}
        />,
      );
    });
    await flush();

    const trashBtn = findButton("Remove queued message");
    act(() => {
      trashBtn.onPress?.();
      trashBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      removeD.resolve();
      await Promise.resolve();
    });
    await flush();

    const notifCard = findButton("Agent finished build");
    act(() => {
      notifCard.onPress?.();
      notifCard.onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        removeOutboxCalls,
        markReadCalls,
        closeCalls,
        routerReplaceCalls: routerCalls.replace.length,
      }),
    );
    return;
  }

  if (scenario === "inbox-save-quiet-hours-truncates-floats-and-preserves-load-error") {
    let savedPayload: Record<string, unknown> | null = null;
    let loadCount = 0;

    const clientA = makeClient("client-a", {
      listNotifications: async () => {
        loadCount += 1;
        if (loadCount === 1) return makeSummary();
        throw new Error("Post-save reload failed");
      },
      updateNotificationPreferences: async (patch) => {
        savedPayload = patch;
      },
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
    };

    await act(async () => {
      root.render(<MobileInboxModal visible onClose={noop} />);
    });
    await flush();

    await act(async () => {
      findButton("Quiet Hours").onPress?.();
    });
    await flush();

    await act(async () => {
      recorded.inputs[0]?.onChangeText?.("22.9");
      recorded.inputs[1]?.onChangeText?.("6.8");
      recorded.inputs[2]?.onChangeText?.("15.7");
      findInput("Asia/Jakarta").onChangeText?.("  Asia/Jakarta  ");
    });
    await flush();

    await act(async () => {
      findButton("Save Quiet Hours").onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        savedPayload,
        loadErrorPreserved: recorded.texts.some((txt) => txt.includes("Post-save reload failed")),
        savedNoteOverwroteError: recorded.texts.some((txt) => txt.includes("Quiet hours saved.")),
      }),
    );
    return;
  }

  if (scenario === "inbox-active-happy-path") {
    let retriedOutboxIds: string[] = [];
    let closedOnTap = false;

    const clientA = makeClient("client-a", {
      listNotifications: async () => makeSummary(),
      updateNotificationPreferences: async () => {},
      markNotificationRead: async () => {},
    });

    currentHostCtx = {
      ...currentHostCtx,
      client: clientA,
      outboxItems: [{ id: "out-1", hostKey: "host-a", prompt: "Queued prompt" }],
      flushOutbox: async (opts) => {
        retriedOutboxIds = opts.confirmedIds ?? [];
        return { sentIds: retriedOutboxIds, remaining: [] };
      },
    };

    await act(async () => {
      root.render(
        <MobileInboxModal
          visible
          onClose={() => {
            closedOnTap = true;
          }}
        />,
      );
    });
    await flush();

    const loadedNotificationVisible = recorded.texts.some((txt) => txt.includes("Agent finished build"));

    await act(async () => {
      findButton("Quiet Hours").onPress?.();
    });
    await flush();
    await act(async () => {
      findButton("Save Quiet Hours").onPress?.();
    });
    await flush();
    const savedQuietHoursNoteVisible = recorded.texts.some((txt) => txt.includes("Quiet hours saved."));

    await act(async () => {
      findButton("Retry All").onPress?.();
    });
    await flush();
    await act(async () => {
      findButton("Confirm").onPress?.();
    });
    await flush();

    await act(async () => {
      findButton("Agent finished build").onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        loadedNotificationVisible,
        savedQuietHoursNoteVisible,
        retriedOutboxIds,
        navigatedRoute: routerCalls.replace[0] ?? null,
        closedOnTap,
      }),
    );
    return;
  }

  throw new Error(`Unknown scenario: ${scenario}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
