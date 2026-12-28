// Isolate React Native, Host, and PIN security mocks from the other Mobile tests.
import { mock } from "bun:test";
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
  disabled?: boolean;
  onPress?: () => void;
}

interface RecordedInput {
  placeholder: string;
  value: string;
  editable?: boolean;
  onChangeText?: (v: string) => void;
  onSubmitEditing?: () => void;
}

const recorded = {
  pressables: [] as RecordedPressable[],
  inputs: [] as RecordedInput[],
  texts: [] as string[],
  modalVisible: false,
  modalOnRequestClose: undefined as (() => void) | undefined,
};

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.inputs.length = 0;
  recorded.texts.length = 0;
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

type AppStateListener = (state: string) => void;
const appStateListeners = new Set<AppStateListener>();
const mockAppState = {
  currentState: "active",
  addEventListener: (_type: string, listener: AppStateListener) => {
    appStateListeners.add(listener);
    return {
      remove: () => {
        appStateListeners.delete(listener);
      },
    };
  },
};

function emitAppState(nextState: string) {
  mockAppState.currentState = nextState;
  for (const listener of [...appStateListeners]) {
    listener(nextState);
  }
}

let lastAlertButtons: Array<{ text?: string; onPress?: () => void }> = [];

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {
    alert: (_title: string, _message?: string, buttons?: Array<{ text?: string; onPress?: () => void }>) => {
      lastAlertButtons = buttons ?? [];
    },
  },
  AppState: mockAppState,
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  ActivityIndicator: () => null,
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => children ?? null,
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) => {
    if (
      scenario.startsWith("bio-") &&
      style &&
      typeof style === "object" &&
      "gap" in style &&
      (style as { gap?: number }).gap === 4
    ) {
      resetRecorded();
    }
    return children ?? null;
  },
  Modal: ({
    visible,
    children,
    onRequestClose,
  }: {
    visible?: boolean;
    children?: ReactNode;
    onRequestClose?: () => void;
  }) => {
    if (!visible) {
      return null;
    }
    recorded.modalVisible = true;
    recorded.modalOnRequestClose = onRequestClose;
    resetRecorded();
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
    onSubmitEditing,
  }: {
    placeholder?: string;
    value?: string;
    editable?: boolean;
    onChangeText?: (v: string) => void;
    onSubmitEditing?: () => void;
  }) => {
    recorded.inputs.push({
      placeholder: placeholder ?? "",
      value: value ?? "",
      editable,
      onChangeText,
      onSubmitEditing,
    });
    return null;
  },
}));

mock.module("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { children?: ReactNode }) => children ?? null,
  },
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => true,
  useSharedValue: (v: number) => ({ value: v }),
  withSequence: (...args: unknown[]) => args[args.length - 1] ?? 0,
  withTiming: (v: number) => v,
}));

mock.module("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children ?? null,
}));

mock.module("../src/components/MobileMotion", () => ({
  triggerHaptic: noop,
  MotionEntrance: ({ children }: { children?: ReactNode }) => children ?? null,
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
      disabled,
      onPress,
    });
    return null;
  },
}));

mock.module("../src/components/MobileShell", () => ({
  HorizonShell: ({ children }: { children?: ReactNode }) => children ?? null,
}));

mock.module("../src/components/settings/HorizonSwitch", () => ({
  HorizonSwitch: ({
    value,
    onPress,
    accessibilityLabel,
  }: {
    value: boolean;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => {
    recorded.pressables.push({
      label: accessibilityLabel ?? `switch:${value}`,
      onPress,
    });
    return null;
  },
}));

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
    danger: "#EF4444",
    sky: "#38BDF8",
    dockActiveBg: "#6C8CFF",
    dockActiveFg: "#FFFFFF",
  }),
}));

mock.module("../src/i18n", () => ({
  useI18n: () => ({
    language: "en" as const,
    strings: {
      pinCorruptError: "Corrupt PIN store",
      pinInvalidFormatError: "Invalid PIN format",
      pinReadKeychainShortFailed: "Keychain read failed (short)",
      pinReadKeychainFailed: "Keychain read failed",
      pinEmptyError: "PIN cannot be empty",
      pinWrongError: "Incorrect App PIN",
      resetPinFailed: "Failed to reset PIN",
      resetPairingAlertTitle: "Reset & Unpair",
      resetPairingAlertMessage: "Remove PIN and hosts?",
      cancel: "Cancel",
      resetUnpairConfirm: "Reset & Unpair",
      pinLockedPill: "LOCKED",
      pinSecurityBadge: "SECURITY",
      enterAppPinTitle: "Enter App PIN",
      pinGateSubtitle: "Unlock SapBot",
      reloadKeychain: "Reload Keychain",
      pinRangePlaceholder: "4-12 chars",
      checking: "Checking...",
      unlock: "Unlock",
      resetting: "Resetting...",
      resetUnpairBtn: "Reset & Unpair",
      forgotPinHelp: "Forgot PIN help",
    },
    t: (key: string, params?: Record<string, string | number>) => {
      if (key === "pinLockedError") return `Locked for ${params?.seconds ?? 5}s`;
      if (key === "pinWrongLockedError") return `Wrong PIN, locked for ${params?.seconds ?? 5}s`;
      return key;
    },
  }),
}));

class MockBridgeHttpError extends Error {
  status: number;
  code?: string;
  tier?: "sensitive" | "critical";
  constructor(status: number, message: string, code?: string, tier?: "sensitive" | "critical") {
    super(message);
    this.name = "BridgeHttpError";
    this.status = status;
    this.code = code;
    this.tier = tier;
  }
}

mock.module("../src/client", () => ({
  BridgeHttpError: MockBridgeHttpError,
}));

interface MockHostContextValue {
  host: { id: string; name: string } | null;
  client: Record<string, unknown> | null;
  pendingAdminPinChallenge: {
    id: string;
    path: string;
    method: string;
    error: string;
    tier?: "sensitive" | "critical";
  } | null;
  resolveAdminPinChallenge: (result: { pin: string; sessionUnlocked?: boolean } | null) => void;
  biometricAdminPinAvailable: { supported: boolean; enrolled: boolean; label: string };
  hasStoredBiometricAdminPin: boolean;
  saveBiometricAdminPin: (pin: string) => Promise<void>;
  unlockBiometricAdminPin: (
    promptMessage?: string,
  ) => Promise<{ ok: true; pin: string } | { ok: false; error: string }>;
  unlockAdminSession: (
    pin: string,
    ttlMinutes?: number,
  ) => Promise<{ unlocked: boolean; ttlMinutes: number }>;
  setSessionAdminPin: (pin: string) => void;
  clearSessionAdminPins: () => void;
  clearAllHosts: () => Promise<void>;
  adminUnlockStatus: { ttlMinutes: number } | null;
}

let currentHostCtx: MockHostContextValue = {
  host: { id: "host-a", name: "Host A" },
  client: { id: "client-a" },
  pendingAdminPinChallenge: null,
  resolveAdminPinChallenge: noop,
  biometricAdminPinAvailable: { supported: true, enrolled: true, label: "Face ID" },
  hasStoredBiometricAdminPin: false,
  saveBiometricAdminPin: async () => {},
  unlockBiometricAdminPin: async () => ({ ok: false, error: "Not configured" }),
  unlockAdminSession: async () => ({ unlocked: true, ttlMinutes: 30 }),
  setSessionAdminPin: noop,
  clearSessionAdminPins: noop,
  clearAllHosts: async () => {},
  adminUnlockStatus: { ttlMinutes: 30 },
};

mock.module("../src/context/HostContext", () => ({
  useHost: () => currentHostCtx,
}));

const pinLockMocks = {
  isAppPinEnabled: async (): Promise<boolean> => false,
  isBiometricUnlockEnabled: async (): Promise<boolean> => false,
  getBiometricUnlockAvailability: async (): Promise<{
    supported: boolean;
    enrolled: boolean;
    label: string;
  }> => ({ supported: true, enrolled: true, label: "Face ID" }),
  authenticateBiometricUnlock: async (): Promise<{ ok: boolean; error?: string }> => ({
    ok: false,
    error: "Canceled",
  }),
  verifyAppPin: async (
    _pin: string,
  ): Promise<{ ok: boolean; error?: string; errorCode?: string; retryAfterSeconds?: number }> => ({
    ok: false,
    error: "Wrong PIN",
    errorCode: "pin_wrong",
  }),
  disableAppPin: async (): Promise<void> => {},
};

mock.module("../src/security/pinLock", () => ({
  isAppPinEnabled: () => pinLockMocks.isAppPinEnabled(),
  isBiometricUnlockEnabled: () => pinLockMocks.isBiometricUnlockEnabled(),
  setBiometricUnlockEnabled: async () => {},
  getBiometricUnlockAvailability: () => pinLockMocks.getBiometricUnlockAvailability(),
  authenticateBiometricUnlock: () => pinLockMocks.authenticateBiometricUnlock(),
  verifyAppPin: (pin: string) => pinLockMocks.verifyAppPin(pin),
  disableAppPin: () => pinLockMocks.disableAppPin(),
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

function must<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error(`Missing expected ${label}`);
  return value;
}

async function flush(turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function findButton(labelIncludes: string): RecordedPressable {
  const found = recorded.pressables.find((p) => p.label.includes(labelIncludes));
  if (!found) {
    throw new Error(
      `Button "${labelIncludes}" not found. Available: ${recorded.pressables.map((p) => p.label).join(", ")}`,
    );
  }
  return found;
}

function findInput(placeholderIncludes = ""): RecordedInput {
  const found = placeholderIncludes
    ? recorded.inputs.find((i) => i.placeholder.includes(placeholderIncludes))
    : recorded.inputs[0];
  if (!found) {
    throw new Error(
      `Input "${placeholderIncludes}" not found. Available: ${recorded.inputs.map((i) => i.placeholder).join(", ")}`,
    );
  }
  return found;
}

async function main() {
  const { AppPinLockGate, useAppPinLock } = await import("../src/components/AppPinLockGate");
  const { GlobalAdminUnlockModal } = await import("../src/components/GlobalAdminUnlockModal");
  const { BiometricRemotePinButton } = await import("../src/components/BiometricRemotePinButton");

  // ---------------------------------------------------------------------------
  // GlobalAdminUnlockModal scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "modal-wrong-pin-preserves-error") {
    let resolveCalls = 0;
    let saveBiometricCalls = 0;
    const unlockD = deferred<{ unlocked: boolean; ttlMinutes: number }>();

    currentHostCtx = {
      ...currentHostCtx,
      pendingAdminPinChallenge: {
        id: "adm-1",
        path: "/api/vault",
        method: "GET",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      hasStoredBiometricAdminPin: false,
      unlockAdminSession: () => unlockD.promise,
      saveBiometricAdminPin: async () => {
        saveBiometricCalls += 1;
      },
      resolveAdminPinChallenge: () => {
        resolveCalls += 1;
      },
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      findInput("Enter 6-digit Security PIN").onChangeText?.("0000");
    });
    act(() => {
      findButton("Unlock & Continue").onPress?.();
    });
    await flush();

    await act(async () => {
      unlockD.reject(new MockBridgeHttpError(403, "Invalid Admin PIN."));
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        errorVisible: recorded.texts.some((txt) => txt.includes("Invalid Admin PIN.")),
        resolveCalls,
        saveBiometricCalls,
      }),
    );
    return;
  }

  if (scenario === "modal-biometric-cancel-preserves-error") {
    let resolveCalls = 0;
    const bioD = deferred<{ ok: true; pin: string } | { ok: false; error: string }>();

    currentHostCtx = {
      ...currentHostCtx,
      pendingAdminPinChallenge: {
        id: "adm-bio-1",
        path: "/api/vault",
        method: "GET",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      biometricAdminPinAvailable: { supported: true, enrolled: true, label: "Face ID" },
      hasStoredBiometricAdminPin: true,
      unlockBiometricAdminPin: () => bioD.promise,
      resolveAdminPinChallenge: () => {
        resolveCalls += 1;
      },
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    // Trigger manual Face ID tap directly so we don't rely on 120ms timer flakiness.
    act(() => {
      findButton("Continue with Face ID").onPress?.();
    });
    await flush();

    await act(async () => {
      bioD.resolve({ ok: false, error: "User canceled" });
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        cancelErrorVisible: recorded.texts.some((txt) => txt.includes("Face ID canceled")),
        resolveCalls,
      }),
    );
    return;
  }

  if (scenario === "modal-network-or-500-error-does-not-save-or-resolve") {
    let networkSetSessionCalls = 0;
    let networkSaveBiometricCalls = 0;
    let networkResolveCalls = 0;

    currentHostCtx = {
      ...currentHostCtx,
      pendingAdminPinChallenge: {
        id: "adm-net-1",
        path: "/api/providers",
        method: "POST",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      hasStoredBiometricAdminPin: false,
      unlockAdminSession: async () => {
        throw new Error("Network request failed");
      },
      setSessionAdminPin: () => {
        networkSetSessionCalls += 1;
      },
      saveBiometricAdminPin: async () => {
        networkSaveBiometricCalls += 1;
      },
      resolveAdminPinChallenge: () => {
        networkResolveCalls += 1;
      },
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      findInput("Enter 6-digit Security PIN").onChangeText?.("9999");
    });
    await act(async () => {
      findButton("Unlock & Continue").onPress?.();
    });
    await flush();

    const networkErrorVisible = recorded.texts.some((txt) => txt.includes("Network request failed"));

    // Now test HTTP 500 server error on a new challenge.
    let server500ResolveCalls = 0;
    currentHostCtx = {
      ...currentHostCtx,
      pendingAdminPinChallenge: {
        id: "adm-500-1",
        path: "/api/providers",
        method: "POST",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      unlockAdminSession: async () => {
        throw new MockBridgeHttpError(500, "Internal server error");
      },
      resolveAdminPinChallenge: () => {
        server500ResolveCalls += 1;
      },
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      findInput("Enter 6-digit Security PIN").onChangeText?.("8888");
    });
    await act(async () => {
      findButton("Unlock & Continue").onPress?.();
    });
    await flush();

    const server500ErrorVisible = recorded.texts.some((txt) => txt.includes("Internal server error"));

    console.log(
      JSON.stringify({
        networkSetSessionCalls,
        networkSaveBiometricCalls,
        networkResolveCalls,
        networkErrorVisible,
        server500ResolveCalls,
        server500ErrorVisible,
      }),
    );
    return;
  }

  if (scenario === "modal-double-tap-submit") {
    let unlockCalls = 0;
    let resolveCalls = 0;
    const unlockD = deferred<{ unlocked: boolean; ttlMinutes: number }>();

    currentHostCtx = {
      ...currentHostCtx,
      pendingAdminPinChallenge: {
        id: "adm-dbl-1",
        path: "/api/vault",
        method: "GET",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      hasStoredBiometricAdminPin: false,
      unlockAdminSession: () => {
        unlockCalls += 1;
        return unlockD.promise;
      },
      resolveAdminPinChallenge: () => {
        resolveCalls += 1;
      },
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      findInput("Enter 6-digit Security PIN").onChangeText?.("246810");
    });

    const unlockBtn = findButton("Unlock & Continue");
    // Rapid synchronous double tap before React re-renders disabled=true.
    act(() => {
      unlockBtn.onPress?.();
      unlockBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      unlockD.resolve({ unlocked: true, ttlMinutes: 30 });
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ unlockCalls, resolveCalls }));
    return;
  }

  if (scenario === "modal-stale-challenge-lock-and-host-switch") {
    // Part 1: Challenge switches from adm-1 to adm-2 on the SAME host while unlock is in flight.
    let challengeSwitchResolveCalls = 0;
    let challengeSwitchSaveBiometricCalls = 0;
    const unlock1 = deferred<{ unlocked: boolean; ttlMinutes: number }>();

    const sharedResolve = () => {
      challengeSwitchResolveCalls += 1;
    };
    const sharedSaveBio = async () => {
      challengeSwitchSaveBiometricCalls += 1;
    };

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A" },
      client: { id: "client-a" },
      pendingAdminPinChallenge: {
        id: "adm-1",
        path: "/api/settings",
        method: "PATCH",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      hasStoredBiometricAdminPin: false,
      unlockAdminSession: () => unlock1.promise,
      saveBiometricAdminPin: sharedSaveBio,
      resolveAdminPinChallenge: sharedResolve,
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      findInput("Enter 6-digit Security PIN").onChangeText?.("111111");
    });
    act(() => {
      findButton("Unlock & Continue").onPress?.();
    });
    await flush();

    // Challenge transitions to critical adm-2 before adm-1 resolves.
    currentHostCtx = {
      ...currentHostCtx,
      pendingAdminPinChallenge: {
        id: "adm-2",
        path: "/api/estop",
        method: "DELETE",
        error: "Critical confirmation",
        tier: "critical",
      },
    };
    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      unlock1.resolve({ unlocked: true, ttlMinutes: 30 });
      await Promise.resolve();
    });
    await flush();

    // Part 2: AppPinLockGate locks while biometric unlock is in flight.
    let appLockResolveCalls = 0;
    const bioD = deferred<{ ok: true; pin: string } | { ok: false; error: string }>();
    let gateApi: ReturnType<typeof useAppPinLock> | null = null;
    pinLockMocks.isAppPinEnabled = async () => true;
    pinLockMocks.verifyAppPin = async () => ({ ok: true });

    function GateProbe({ children }: { children?: ReactNode }) {
      gateApi = useAppPinLock();
      return <>{children}</>;
    }

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A" },
      client: { id: "client-a" },
      pendingAdminPinChallenge: {
        id: "adm-lock-1",
        path: "/api/vault",
        method: "GET",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      hasStoredBiometricAdminPin: true,
      unlockBiometricAdminPin: () => bioD.promise,
      unlockAdminSession: async () => ({ unlocked: true, ttlMinutes: 30 }),
      resolveAdminPinChallenge: () => {
        appLockResolveCalls += 1;
      },
    };

    await act(async () => {
      root.render(
        <AppPinLockGate>
          <GateProbe>
            <GlobalAdminUnlockModal />
          </GateProbe>
        </AppPinLockGate>,
      );
    });
    await flush();

    // Unlock AppPinLockGate first so GlobalAdminUnlockModal becomes visible.
    await act(async () => {
      findInput("6-digit PIN").onChangeText?.("1234");
    });
    await act(async () => {
      findButton("Unlock").onPress?.();
    });
    await flush();

    act(() => {
      findButton("Continue with Face ID").onPress?.();
    });
    await flush();

    // App locks while biometric unlock is still pending!
    await act(async () => {
      gateApi?.lockNow();
    });
    await flush();

    await act(async () => {
      bioD.resolve({ ok: true, pin: "246810" });
      await Promise.resolve();
    });
    await flush();

    // Part 3: Host switches from Host A to Host B while Host A's unlockAdminSession fails with 403.
    let hostSwitchResolveCalls = 0;
    const hostAUnlock = deferred<{ unlocked: boolean; ttlMinutes: number }>();

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A" },
      client: { id: "client-a" },
      pendingAdminPinChallenge: {
        id: "adm-host-1",
        path: "/api/vault",
        method: "GET",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      hasStoredBiometricAdminPin: false,
      unlockAdminSession: () => hostAUnlock.promise,
      resolveAdminPinChallenge: () => {
        hostSwitchResolveCalls += 1;
      },
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      findInput("Enter 6-digit Security PIN").onChangeText?.("5555");
    });
    act(() => {
      findButton("Unlock & Continue").onPress?.();
    });
    await flush();

    // Switch to Host B (even with same challenge id "adm-host-1"!).
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B" },
      client: { id: "client-b" },
      pendingAdminPinChallenge: {
        id: "adm-host-1",
        path: "/api/vault",
        method: "GET",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      unlockAdminSession: async () => ({ unlocked: true, ttlMinutes: 30 }),
      resolveAdminPinChallenge: () => {
        hostSwitchResolveCalls += 1;
      },
    };
    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      hostAUnlock.reject(new MockBridgeHttpError(403, "Host A wrong PIN"));
      await Promise.resolve();
    });
    await flush();

    const hostSwitchHasStaleErrorOnB = recorded.texts.some((txt) => txt.includes("Host A wrong PIN"));

    console.log(
      JSON.stringify({
        challengeSwitchResolveCalls,
        challengeSwitchSaveBiometricCalls,
        appLockResolveCalls,
        hostSwitchHasStaleErrorOnB,
        hostSwitchResolveCalls,
      }),
    );
    return;
  }

  if (scenario === "modal-active-happy-path-and-404-fallback") {
    let validResolved: unknown = null;
    let validSavedBiometric: string | null = null;

    currentHostCtx = {
      ...currentHostCtx,
      pendingAdminPinChallenge: {
        id: "adm-ok-1",
        path: "/api/vault",
        method: "GET",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      biometricAdminPinAvailable: { supported: true, enrolled: true, label: "Face ID" },
      hasStoredBiometricAdminPin: false,
      unlockAdminSession: async () => ({ unlocked: true, ttlMinutes: 30 }),
      saveBiometricAdminPin: async (pin: string) => {
        validSavedBiometric = pin;
      },
      resolveAdminPinChallenge: (res) => {
        validResolved = res;
      },
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      findInput("Enter 6-digit Security PIN").onChangeText?.("246810");
    });
    await act(async () => {
      findButton("Unlock & Continue").onPress?.();
    });
    await flush();

    // Legacy 404 host fallback: resolves with sessionUnlocked=false, does NOT save unverified PIN to Keychain.
    let legacy404Resolved: unknown = null;
    let legacy404SavedBiometricCalls = 0;

    currentHostCtx = {
      ...currentHostCtx,
      pendingAdminPinChallenge: {
        id: "adm-404-1",
        path: "/api/vault",
        method: "GET",
        error: "Admin PIN required",
        tier: "sensitive",
      },
      hasStoredBiometricAdminPin: false,
      unlockAdminSession: async () => {
        throw new MockBridgeHttpError(404, "Not Found");
      },
      saveBiometricAdminPin: async () => {
        legacy404SavedBiometricCalls += 1;
      },
      resolveAdminPinChallenge: (res) => {
        legacy404Resolved = res;
      },
    };

    await act(async () => {
      root.render(<GlobalAdminUnlockModal />);
    });
    await flush();

    await act(async () => {
      findInput("Enter 6-digit Security PIN").onChangeText?.("135790");
    });
    await act(async () => {
      findButton("Unlock & Continue").onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        validResolved,
        validSavedBiometric,
        legacy404Resolved,
        legacy404SavedBiometricCalls,
      }),
    );
    return;
  }

  // ---------------------------------------------------------------------------
  // AppPinLockGate scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "gate-picker-guard-preserves-external-auth-guard") {
    let now = 1_000_000;
    Date.now = () => now;
    pinLockMocks.isAppPinEnabled = async () => true;
    pinLockMocks.verifyAppPin = async () => ({ ok: true });

    let gateApi: ReturnType<typeof useAppPinLock> | null = null;
    function GateProbe() {
      gateApi = useAppPinLock();
      return null;
    }

    await act(async () => {
      root.render(
        <AppPinLockGate>
          <GateProbe />
        </AppPinLockGate>,
      );
    });
    await flush();

    // Unlock gate first.
    await act(async () => {
      findInput("6-digit PIN").onChangeText?.("1234");
    });
    await act(async () => {
      findButton("Unlock").onPress?.();
    });
    await flush();

    const oauthD = deferred<void>();
    const oauthPromise = must(gateApi, "gateApi").runWithExternalAuthGuard(() => oauthD.promise, 180_000);

    // Nested Face ID / picker guard runs and completes 1s later.
    await must(gateApi, "gateApi").runWithPickerGuard(async () => {
      now += 1_000;
    });

    // User switches to Safari OAuth for 30s and returns while oauthPromise is still active!
    now += 3_000; // past the 2s picker grace
    await act(async () => {
      emitAppState("background");
    });
    now += 30_000; // > 20s BACKGROUND_RELOCK_MS, well within 180s OAuth guard
    await act(async () => {
      emitAppState("active");
    });
    await flush();

    const lockedAfterReturn = must(gateApi, "gateApi").locked;
    oauthD.resolve();
    await oauthPromise;

    console.log(JSON.stringify({ lockedAfterReturn }));
    return;
  }

  if (scenario === "gate-overlapping-external-auth-guards") {
    let now = 2_000_000;
    Date.now = () => now;
    pinLockMocks.isAppPinEnabled = async () => true;
    pinLockMocks.verifyAppPin = async () => ({ ok: true });

    let gateApi: ReturnType<typeof useAppPinLock> | null = null;
    function GateProbe() {
      gateApi = useAppPinLock();
      return null;
    }

    await act(async () => {
      root.render(
        <AppPinLockGate>
          <GateProbe />
        </AppPinLockGate>,
      );
    });
    await flush();

    await act(async () => {
      findInput("6-digit PIN").onChangeText?.("1234");
    });
    await act(async () => {
      findButton("Unlock").onPress?.();
    });
    await flush();

    const outerD = deferred<void>();
    const innerD = deferred<void>();
    const outerP = must(gateApi, "gateApi").runWithExternalAuthGuard(() => outerD.promise, 180_000);
    const innerP = must(gateApi, "gateApi").runWithExternalAuthGuard(() => innerD.promise, 30_000);

    now += 1_000;
    innerD.resolve();
    await innerP;

    now += 3_000;
    await act(async () => {
      emitAppState("background");
    });
    now += 25_000;
    await act(async () => {
      emitAppState("active");
    });
    await flush();

    const lockedAfterReturn = must(gateApi, "gateApi").locked;
    outerD.resolve();
    await outerP;

    console.log(JSON.stringify({ lockedAfterReturn }));
    return;
  }

  if (scenario === "gate-double-tap-unlock-and-biometric-race") {
    pinLockMocks.isAppPinEnabled = async () => true;
    pinLockMocks.isBiometricUnlockEnabled = async () => true;
    let doubleTapVerifyCalls = 0;
    const verifyD = deferred<{ ok: boolean; error?: string; errorCode?: string }>();
    const bioAutoD = deferred<{ ok: boolean; error?: string }>();

    pinLockMocks.authenticateBiometricUnlock = () => bioAutoD.promise;
    pinLockMocks.verifyAppPin = () => {
      doubleTapVerifyCalls += 1;
      return verifyD.promise;
    };

    await act(async () => {
      root.render(<AppPinLockGate>{null}</AppPinLockGate>);
    });
    await flush();

    // Part A: Biometric auto-prompt is currently active (bioAutoD unresolved).
    // Submitting PIN while biometric unlock is running must be blocked!
    await act(async () => {
      findInput("6-digit PIN").onChangeText?.("1234");
    });
    act(() => {
      findInput("6-digit PIN").onSubmitEditing?.();
    });
    await flush();
    const verifyCallsDuringBiometric = doubleTapVerifyCalls;

    // Resolve biometric cancel so user can type PIN.
    await act(async () => {
      bioAutoD.resolve({ ok: false, error: "Canceled" });
      await Promise.resolve();
    });
    await flush();

    // Part B: Rapid synchronous double tap on Unlock button.
    const unlockBtn = findButton("Unlock");
    act(() => {
      unlockBtn.onPress?.();
      unlockBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      verifyD.resolve({ ok: false, error: "Wrong PIN", errorCode: "pin_wrong" });
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ doubleTapVerifyCalls, verifyCallsDuringBiometric }));
    return;
  }

  if (scenario === "gate-stale-appstate-cannot-unlock-or-relock") {
    let now = 3_000_000;
    Date.now = () => now;
    const appPinQueue: Array<Deferred<boolean>> = [];
    pinLockMocks.isAppPinEnabled = () => {
      const d = deferred<boolean>();
      appPinQueue.push(d);
      return d.promise;
    };
    pinLockMocks.verifyAppPin = async () => ({ ok: true });

    let gateApi: ReturnType<typeof useAppPinLock> | null = null;
    function GateProbe() {
      gateApi = useAppPinLock();
      return null;
    }

    await act(async () => {
      root.render(
        <AppPinLockGate>
          <GateProbe />
        </AppPinLockGate>,
      );
    });
    // Resolve initial boot check (PIN enabled -> locked).
    await act(async () => {
      must(appPinQueue.shift(), "initialCheck").resolve(true);
      await Promise.resolve();
    });
    await flush();

    // Unlock app.
    await act(async () => {
      findInput("6-digit PIN").onChangeText?.("1234");
    });
    await act(async () => {
      findButton("Unlock").onPress?.();
    });
    await flush();

    // Case 1: App backgrounds for 25s and resumes -> starts slow isAppPinEnabled #1 (shouldLock=true).
    await act(async () => {
      emitAppState("background");
    });
    now += 25_000;
    await act(async () => {
      emitAppState("active");
    });
    const staleAppStateRelock = must(appPinQueue.shift(), "staleAppStateRelock");

    // Meanwhile user disables PIN & refreshPinStatus #2 finishes first with enabled=false.
    const refreshP = must(gateApi, "gateApi").refreshPinStatus();
    const newerDisableCheck = must(appPinQueue.shift(), "newerDisableCheck");
    await act(async () => {
      newerDisableCheck.resolve(false);
      await refreshP;
    });
    await flush();

    // Now slow AppState check #1 resolves with stale enabled=true -> must NOT re-lock!
    await act(async () => {
      staleAppStateRelock.resolve(true);
      await Promise.resolve();
    });
    await flush();
    const lockedAfterStaleRelock = must(gateApi, "gateApi").locked;

    // Case 2: Re-enable PIN & trigger AppState check #3 (slow, will resolve false), then lockNow()!
    const enableP = must(gateApi, "gateApi").refreshPinStatus();
    const enableCheck = must(appPinQueue.shift(), "enableCheck");
    await act(async () => {
      enableCheck.resolve(true);
      await enableP;
    });
    await flush();

    // Brief background (1s < 20s) -> resumes -> triggers isAppPinEnabled #3.
    await act(async () => {
      emitAppState("background");
    });
    now += 1_000;
    await act(async () => {
      emitAppState("active");
    });
    const staleAppStateCheck = must(appPinQueue.shift(), "staleAppStateCheck");

    // User manually locks now!
    await act(async () => {
      must(gateApi, "gateApi").lockNow();
    });
    await flush();

    // Stale AppState check resolves with false -> must NOT unlock the manually locked app!
    await act(async () => {
      staleAppStateCheck.resolve(false);
      await Promise.resolve();
    });
    await flush();
    const lockedAfterStaleUnlock = must(gateApi, "gateApi").locked;

    console.log(JSON.stringify({ lockedAfterStaleRelock, lockedAfterStaleUnlock }));
    return;
  }

  if (scenario === "gate-lock-now-aborts-inflight-unlock") {
    pinLockMocks.isAppPinEnabled = async () => true;
    const verifyD = deferred<{ ok: boolean }>();
    const disableD = deferred<void>();
    let disablePinCalls = 0;

    pinLockMocks.verifyAppPin = () => verifyD.promise;
    pinLockMocks.disableAppPin = () => {
      disablePinCalls += 1;
      return disableD.promise;
    };

    let gateApi: ReturnType<typeof useAppPinLock> | null = null;
    function GateProbe() {
      gateApi = useAppPinLock();
      return null;
    }

    await act(async () => {
      root.render(
        <AppPinLockGate>
          <GateProbe />
        </AppPinLockGate>,
      );
    });
    await flush();

    // Start PIN verification.
    await act(async () => {
      findInput("6-digit PIN").onChangeText?.("1234");
    });
    act(() => {
      findButton("Unlock").onPress?.();
    });
    await flush();

    // Manual lockNow fires while verifyAppPin is in flight (new lock epoch).
    await act(async () => {
      must(gateApi, "gateApi").lockNow();
    });
    await flush();

    // Old verifyAppPin resolves ok=true -> must NOT unlock!
    await act(async () => {
      verifyD.resolve({ ok: true });
      await Promise.resolve();
    });
    await flush();
    const lockedAfterStalePinVerify = must(gateApi, "gateApi").locked;

    // Trigger Reset & Unpair alert and rapidly double-tap destructive confirm button.
    act(() => {
      findButton("Reset & Unpair").onPress?.();
    });
    const confirmBtn = lastAlertButtons.find((b) => b.text === "Reset & Unpair");
    act(() => {
      confirmBtn?.onPress?.();
      confirmBtn?.onPress?.();
    });
    await flush();

    await act(async () => {
      disableD.resolve();
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ lockedAfterStalePinVerify, disablePinCalls }));
    return;
  }

  if (scenario === "gate-active-happy-path") {
    pinLockMocks.isAppPinEnabled = async () => true;
    pinLockMocks.isBiometricUnlockEnabled = async () => true;
    let biometricPrompts = 0;
    pinLockMocks.authenticateBiometricUnlock = async () => {
      biometricPrompts += 1;
      return { ok: false, error: "Canceled" };
    };
    pinLockMocks.verifyAppPin = async (pin: string) =>
      pin === "2468" ? { ok: true } : { ok: false, error: "Wrong PIN", errorCode: "pin_wrong" };

    let gateApi: ReturnType<typeof useAppPinLock> | null = null;
    function GateProbe() {
      gateApi = useAppPinLock();
      return null;
    }

    await act(async () => {
      root.render(
        <AppPinLockGate>
          <GateProbe />
        </AppPinLockGate>,
      );
    });
    await flush();

    // Wrong PIN shows localized error.
    await act(async () => {
      findInput("6-digit PIN").onChangeText?.("0000");
    });
    await act(async () => {
      findButton("Unlock").onPress?.();
    });
    await flush();
    const wrongPinErrorVisible = recorded.texts.some((txt) => txt.includes("Incorrect App PIN"));

    // Right PIN unlocks.
    await act(async () => {
      findInput("6-digit PIN").onChangeText?.("2468");
    });
    await act(async () => {
      findButton("Unlock").onPress?.();
    });
    await flush();
    const unlockedAfterRightPin = !must(gateApi, "gateApi").locked;

    // Manual lockNow re-locks without auto-triggering Face ID again.
    const promptsBeforeManualLock = biometricPrompts;
    await act(async () => {
      must(gateApi, "gateApi").lockNow();
    });
    await flush();
    const lockedAfterManualLockNow = must(gateApi, "gateApi").locked;
    const biometricPromptsAfterManualLock = biometricPrompts - promptsBeforeManualLock;

    console.log(
      JSON.stringify({
        wrongPinErrorVisible,
        unlockedAfterRightPin,
        lockedAfterManualLockNow,
        biometricPromptsAfterManualLock,
      }),
    );
    return;
  }

  // ---------------------------------------------------------------------------
  // BiometricRemotePinButton scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "bio-btn-double-tap") {
    let unlockBiometricCalls = 0;
    const onUnlockedCalls: string[] = [];
    const bioD = deferred<{ ok: true; pin: string } | { ok: false; error: string }>();

    currentHostCtx = {
      ...currentHostCtx,
      biometricAdminPinAvailable: { supported: true, enrolled: true, label: "Face ID" },
      hasStoredBiometricAdminPin: true,
      unlockBiometricAdminPin: () => {
        unlockBiometricCalls += 1;
        return bioD.promise;
      },
      unlockAdminSession: async () => ({ unlocked: true, ttlMinutes: 30 }),
    };

    await act(async () => {
      root.render(<BiometricRemotePinButton onUnlocked={(pin) => onUnlockedCalls.push(pin)} />);
    });
    await flush();

    const btn = findButton("Unlock with Face ID");
    act(() => {
      btn.onPress?.();
      btn.onPress?.();
    });
    await flush();

    await act(async () => {
      bioD.resolve({ ok: true, pin: "246810" });
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ unlockBiometricCalls, onUnlockedCalls }));
    return;
  }

  if (scenario === "bio-btn-host-switch-clears-error-and-ignores-stale") {
    const hostBOnUnlockedCalls: string[] = [];
    const hostBUnlockSessionCalls: string[] = [];
    const bioD = deferred<{ ok: true; pin: string } | { ok: false; error: string }>();
    let failFirst = true;

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A" },
      client: { id: "client-a" },
      biometricAdminPinAvailable: { supported: true, enrolled: true, label: "Face ID" },
      hasStoredBiometricAdminPin: true,
      unlockBiometricAdminPin: async () => {
        if (failFirst) {
          failFirst = false;
          return { ok: false, error: "Host A Face ID failed" };
        }
        return bioD.promise;
      },
      unlockAdminSession: async (pin) => {
        hostBUnlockSessionCalls.push(pin);
        return { unlocked: true, ttlMinutes: 30 };
      },
    };

    await act(async () => {
      root.render(<BiometricRemotePinButton onUnlocked={(pin) => hostBOnUnlockedCalls.push(pin)} />);
    });
    await flush();

    // 1. Trigger a failure on Host A so error text is displayed.
    await act(async () => {
      findButton("Unlock with Face ID").onPress?.();
    });
    await flush();
    const errorVisibleOnHostA = recorded.texts.some((txt) => txt.includes("Host A Face ID failed"));

    // 2. Switch directly to Host B -> Host A's error must clear immediately without another tap.
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B" },
      client: { id: "client-b" },
    };
    await act(async () => {
      root.render(<BiometricRemotePinButton onUnlocked={(pin) => hostBOnUnlockedCalls.push(pin)} />);
    });
    await flush();

    const errorVisibleImmediatelyOnHostB = recorded.texts.some((txt) =>
      txt.includes("Host A Face ID failed"),
    );

    // 3. Start biometric unlock on Host B (pending), then switch to Host C before it settles.
    act(() => {
      findButton("Unlock with Face ID").onPress?.();
    });
    await flush();

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-c", name: "Host C" },
      client: { id: "client-c" },
    };
    await act(async () => {
      root.render(<BiometricRemotePinButton onUnlocked={(pin) => hostBOnUnlockedCalls.push(pin)} />);
    });
    await flush();

    // 4. Stale Host B biometric unlock resolves with Host B's PIN -> must NOT invoke Host C callbacks!
    await act(async () => {
      bioD.resolve({ ok: true, pin: "host-b-secret-pin" });
      await Promise.resolve();
    });
    await flush();

    const errorVisibleAfterStaleResultOnHostB = recorded.texts.some((txt) =>
      txt.includes("Host A Face ID failed"),
    );

    console.log(
      JSON.stringify({
        errorVisibleOnHostA,
        errorVisibleImmediatelyOnHostB,
        hostBOnUnlockedCalls,
        hostBUnlockSessionCalls,
        errorVisibleAfterStaleResultOnHostB,
      }),
    );
    return;
  }

  if (scenario === "bio-btn-unmount-ignores-stale-unlock") {
    const onUnlockedCalls: string[] = [];
    const unlockSessionCalls: string[] = [];
    const bioD = deferred<{ ok: true; pin: string } | { ok: false; error: string }>();

    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-a", name: "Host A" },
      client: { id: "client-a" },
      biometricAdminPinAvailable: { supported: true, enrolled: true, label: "Face ID" },
      hasStoredBiometricAdminPin: true,
      unlockBiometricAdminPin: () => bioD.promise,
      unlockAdminSession: async (pin) => {
        unlockSessionCalls.push(pin);
        return { unlocked: true, ttlMinutes: 30 };
      },
    };

    await act(async () => {
      root.render(<BiometricRemotePinButton onUnlocked={(pin) => onUnlockedCalls.push(pin)} />);
    });
    await flush();

    act(() => {
      findButton("Unlock with Face ID").onPress?.();
    });
    await flush();

    // Unmount before biometric unlock settles.
    await act(async () => {
      root.render(null);
    });
    await flush();

    await act(async () => {
      bioD.resolve({ ok: true, pin: "unmounted-secret" });
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ onUnlockedCalls, unlockSessionCalls }));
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
