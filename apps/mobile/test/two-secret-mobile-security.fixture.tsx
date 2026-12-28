// Isolated React fixture for the unified 2-secret Mobile Security UI & Advanced Security accordion.
import { mock } from "bun:test";
import type { ServerSettings } from "@sapbot/contracts";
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
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
}

interface RecordedSwitch {
  accessibilityLabel: string;
  value: boolean;
  onPress?: () => void;
}

interface RecordedInput {
  placeholder: string;
  value: string;
  keyboardType?: string;
  maxLength?: number;
  onChangeText?: (v: string) => void;
}

const recorded = {
  pressables: [] as RecordedPressable[],
  switches: [] as RecordedSwitch[],
  inputs: [] as RecordedInput[],
  texts: [] as string[],
};

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.switches.length = 0;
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

const eyebrowMarker = { __twoSecretEyebrow: true };

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {},
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  View: ({ children }: { style?: unknown; children?: ReactNode }) => children ?? null,
  Text: ({ style, children }: { style?: unknown; children?: ReactNode }) => {
    if (style === eyebrowMarker) resetRecorded();
    const txt = flattenText(children);
    if (txt) recorded.texts.push(txt);
    return null;
  },
  TextInput: ({
    placeholder,
    value,
    keyboardType,
    maxLength,
    onChangeText,
  }: {
    placeholder?: string;
    value?: string;
    keyboardType?: string;
    maxLength?: number;
    onChangeText?: (v: string) => void;
  }) => {
    recorded.inputs.push({
      placeholder: placeholder ?? "",
      value: value ?? "",
      keyboardType,
      maxLength,
      onChangeText,
    });
    return null;
  },
}));

let hasStoredBiometric = true;
const calls = {
  biometricSavedPins: [] as string[],
  biometricCleared: 0,
  biometricEnabledWrites: [] as boolean[],
  syncedAppLockPins: [] as string[],
  setAppPinCalls: [] as string[],
  disableAppPinCalls: 0,
  setAdminPinPayloads: [] as Array<{ pin: string; currentPin?: string; ownerPassword?: string }>,
  changeOwnerPasswordPayloads: [] as Array<{ currentPassword: string; newPassword: string }>,
};

mock.module("../src/context/HostContext", () => ({
  useHost: () => ({
    biometricAdminPinAvailable: { supported: true, enrolled: true, label: "Face ID" },
    hasStoredBiometricAdminPin: hasStoredBiometric,
    saveBiometricAdminPin: async (pin: string) => {
      calls.biometricSavedPins.push(pin);
      hasStoredBiometric = true;
    },
    clearBiometricAdminPin: async () => {
      calls.biometricCleared += 1;
      hasStoredBiometric = false;
    },
    adminUnlockStatus: {
      unlocked: false,
      remainingSeconds: 0,
      comfortLevel: "comfortable",
      ttlMinutes: 30,
    },
    refreshAdminUnlockStatus: async () => {},
    lockAdminSession: async () => {},
    requestAdminUnlock: async () => ({ pin: "482910", sessionUnlocked: true }),
  }),
}));

mock.module("../src/i18n", () => ({
  useI18n: () => ({
    language: "en" as const,
    setLanguage: async () => {},
    strings: {},
    t: (key: string) => key,
  }),
}));

mock.module("../src/theme", () => ({
  useMobileThemePreference: () => "dark",
}));

mock.module("../src/components/agents/shared", () => ({
  isAdminPinRequiredError: (err: unknown) =>
    /admin pin|403/i.test(err instanceof Error ? err.message : String(err ?? "")),
  isAdminPinUnconfiguredError: (err: unknown) =>
    /not configured/i.test(err instanceof Error ? err.message : String(err ?? "")),
}));

mock.module("../src/components/settings/HorizonSwitch", () => ({
  HorizonSwitch: ({
    accessibilityLabel,
    value,
    onPress,
  }: {
    accessibilityLabel?: string;
    value: boolean;
    onPress?: () => void;
  }) => {
    recorded.switches.push({ accessibilityLabel: accessibilityLabel ?? "", value, onPress });
    return null;
  },
}));

mock.module("../src/components/MobileMotion", () => ({
  triggerHaptic: noop,
  MotionEntrance: ({ children }: { children?: ReactNode }) => children ?? null,
  MotionPressable: ({
    children,
    disabled,
    accessibilityLabel,
    onPress,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    accessibilityLabel?: string;
    onPress?: () => void;
  }) => {
    recorded.pressables.push({
      label: flattenText(children).trim(),
      accessibilityLabel,
      disabled,
      onPress,
    });
    return children ?? null;
  },
}));

mock.module("../src/components/ExpandableTextArea", () => ({
  ExpandableTextArea: ({
    modalTitle,
    value,
    onChangeText,
  }: {
    modalTitle?: string;
    value?: string;
    onChangeText?: (v: string) => void;
  }) => {
    recorded.inputs.push({
      placeholder: modalTitle ?? "ExpandableTextArea",
      value: value ?? "",
      onChangeText,
    });
    return null;
  },
}));

mock.module("../src/components/turboWarning", () => ({
  confirmTurboModeEnable: async () => true,
}));

mock.module("../src/components/BiometricRemotePinButton", () => ({
  BiometricRemotePinButton: () => null,
}));

mock.module("../src/security/pinLock", () => ({
  SIX_DIGIT_PIN_REGEX: /^\d{6}$/,
  isValidSixDigitPin: (pin: string) => /^\d{6}$/.test(pin.trim()),
  setAppPin: async (pin: string) => {
    calls.setAppPinCalls.push(pin);
  },
  syncAppLockPinIfEnabled: async (pin: string) => {
    calls.syncedAppLockPins.push(pin);
    return true;
  },
  disableAppPin: async () => {
    calls.disableAppPinCalls += 1;
  },
  verifyAppPin: async () => ({ ok: true as const }),
  setBiometricUnlockEnabled: async (enabled: boolean) => {
    calls.biometricEnabledWrites.push(enabled);
  },
  getBiometricUnlockAvailability: async () => ({ supported: true, enrolled: true, label: "Face ID" }),
  isBiometricUnlockEnabled: async () => true,
}));

const { HostTelemetryPolicySection } = await import("../src/components/settings/PinSecuritySection");

const fakePalette = {
  accent: "#F4F5F7",
  onAccent: "#090A0C",
  text: "#F7F8F8",
  textMuted: "#9BA1A6",
  textSubtle: "#7A7D82",
  emerald: "#2CE58B",
  amber: "#FF9829",
  danger: "#F05252",
  border: "#222428",
  surface: "#121316",
} as never;

const fakeStyles = new Proxy(
  {},
  {
    get: (_target, prop) => (prop === "cardEyebrow" ? eyebrowMarker : {}),
  },
) as never;

function makeSettings(overrides: Partial<ServerSettings> = {}): ServerSettings {
  return {
    securityComfortLevel: "comfortable",
    adminUnlockTtlMinutes: 30,
    remoteDesktopEnabled: false,
    remoteControlRequireApproval: true,
    hostPersonality: "",
    globalTurboModeEnabled: false,
    ...overrides,
  } as ServerSettings;
}

function makeClient(hostTag: string) {
  return {
    __host: hostTag,
    setAdminPin: async (input: { pin: string; currentPin?: string; ownerPassword?: string }) => {
      calls.setAdminPinPayloads.push(input);
      return { configured: true };
    },
    clearAdminPin: async () => ({ configured: false }),
    changeOwnerPassword: async (currentPassword: string, newPassword: string) => {
      calls.changeOwnerPasswordPayloads.push({ currentPassword, newPassword });
      return { ok: true, username: "owner" };
    },
    updateServerSettings: async (patch: Partial<ServerSettings>) => makeSettings(patch),
  } as never;
}

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const findBtn = (match: string) => {
  const found = recorded.pressables.find(
    (p) => p.label.includes(match) || (p.accessibilityLabel ?? "").includes(match),
  );
  if (!found) {
    throw new Error(
      `Button "${match}" not found. Available: ${recorded.pressables.map((p) => p.label || p.accessibilityLabel).join(" | ")}`,
    );
  }
  return found;
};

const findInput = (placeholder: string) => {
  const found = recorded.inputs.find((i) => i.placeholder.includes(placeholder));
  if (!found) {
    throw new Error(
      `Input "${placeholder}" not found. Available: ${recorded.inputs.map((i) => i.placeholder).join(" | ")}`,
    );
  }
  return found;
};

const { View } = await import("react-native");

function renderCompactSecurity(opts: {
  client: never;
  configured?: boolean;
  isDeviceSession?: boolean;
  pinEnabled?: boolean;
  openPinEditorSignal?: number;
  sessionAdminPin?: string;
  notice?: string | null;
}) {
  let latestNotice = opts.notice ?? null;
  let configured = opts.configured ?? true;
  let sessionPin = opts.sessionAdminPin ?? "";
  let pinEnabled = opts.pinEnabled ?? false;

  const rerender = (overrides: Partial<typeof opts> = {}) => {
    const merged = { ...opts, ...overrides };
    act(() => {
      root.render(
        <View>
          <HostTelemetryPolicySection
            client={merged.client}
            isVpsHost
            isDeviceSession={merged.isDeviceSession ?? true}
            sectionMode="security"
            openPinEditorSignal={merged.openPinEditorSignal ?? 0}
            pinEnabled={overrides.pinEnabled ?? pinEnabled}
            onRefreshPinStatus={async () => {}}
            onLockNow={() => {}}
            metrics={null}
            adminPinConfigured={overrides.configured ?? configured}
            serverSettings={makeSettings()}
            sessionAdminPin={overrides.sessionAdminPin ?? sessionPin}
            policyNotice={null}
            remoteAdminPinNotice={latestNotice}
            palette={fakePalette}
            strings={
              {
                close: "Close",
                cancel: "Cancel",
                saving: "Saving…",
                settingsManagePin: "Manage PIN",
                settingsCurrentRemotePinPlaceholder: "Current PIN",
                settingsNewRemotePinPlaceholder: "New 6-digit PIN",
                settingsUpdateAdminPinBtn: "Update 6-Digit PIN",
                settingsEnableAdminPinBtn: "Set 6-Digit PIN",
                settingsClearAdminPinBtn: "Clear PIN",
                settingsRemotePinLengthError: "PIN must be 6 digits.",
                settingsRemotePinNeedCurrentError: "Current PIN required.",
                settingsRemotePinUpdatedNotice: "PIN updated.",
                settingsRemotePinEnabledNotice: "PIN enabled.",
                settingsRemotePinClearedNotice: "PIN cleared.",
                settingsRemotePinSaveFailed: "Failed to save PIN.",
                settingsRemotePinClearFailed: "Failed to clear PIN.",
                settingsRemotePinClearNeedCurrentError: "Current PIN required to clear.",
                settingsRemotePinBiometricSaveLabel: "Save PIN in Face ID",
                settingsRemotePinBiometricSaveSub: "Use Face ID next time",
                settingsRemotePinBiometricSavedSuffix: " (Face ID saved)",
                settingsRemotePinBiometricClearedSuffix: " (Face ID cleared)",
                settingsRdTitle: "Mac Remote Desktop",
                settingsRdEnabledSub: "Enabled",
                settingsRdDisabledSub: "Disabled",
                settingsRdApprovalTitle: "Mac Action Approval",
                settingsRdApprovalEnabledSub: "Required",
                settingsRdApprovalDisabledSub: "Auto",
                settingsHostPersonalityTitle: "Host Personality",
                settingsHostPersonalitySub: "Personality",
                settingsHostPersonalityPlaceholder: "Host Personality",
                settingsSaveHostPersonalityBtn: "Save Host Personality",
                settingsGlobalTurboTitle: "Global Turbo Mode",
                settingsGlobalTurboEnabledSub: "Turbo enabled",
                settingsGlobalTurboDisabledSub: "Turbo disabled",
                settingsTurboNeedPinNotice: "PIN required for Turbo",
                settingsTurboPinPlaceholder: "6-digit PIN",
                settingsTurboApplyBtn: "Apply Policy",
                settingsHostTelemetryTitle: "Host Telemetry",
                settingsReloadBtn: "Reload",
                settingsHostStatusLabel: "Host Status",
                settingsHostStatusConnected: "Connected",
                settingsHostStatusSyncing: "Syncing",
                settingsHostMetricsPending: "Pending",
                settingsHostCpu: "CPU",
                settingsHostRam: "RAM",
                settingsHostDisk: "Disk",
                settingsHostUptime: "Uptime",
                settingsHostAgents: "Agents",
                settingsHostActiveRuns: "Runs",
                settingsHostRoutines: "Routines",
                settingsHostPlatform: "Platform",
                settingsRdPinPromptTitle: "Enter PIN",
                rdPinPlaceholderRange: "6-digit PIN",
                settingsRdEnablingBtn: "Enabling…",
                settingsRdEnableBtn: "Enable",
                settingsRdApprovalNeedPinNotice: "Need PIN",
                settingsRdApprovalPinPlaceholder: "6-digit PIN",
                settingsRdApprovalApplyBtn: "Apply",
                settingsHostPersonalityNeedPinNotice: "Need PIN",
                settingsHostPersonalityPinPlaceholder: "6-digit PIN",
                settingsHostPersonalityApplyBtn: "Apply",
                settingsRemotePinNeedOwnerPasswordError: "Owner password required.",
                settingsHostPolicyTitle: "Security",
              } as never
            }
            styles={fakeStyles}
            t={(k) => k}
            onReloadAll={() => {}}
            onSetAdminPinConfigured={(v) => {
              configured = v;
            }}
            onSetServerSettings={() => {}}
            onSetSessionAdminPin={(v) => {
              sessionPin = v;
            }}
            onSetPolicyNotice={() => {}}
            onSetRemoteAdminPinNotice={(v) => {
              latestNotice = v;
            }}
          />
        </View>,
      );
    });
  };

  rerender();
  return {
    rerender,
    getNotice: () => latestNotice,
    setPinEnabled: (v: boolean) => {
      pinEnabled = v;
    },
  };
}

async function main() {
  if (scenario === "compact-status-and-single-biometric-switch") {
    const clientA = makeClient("A");
    renderCompactSecurity({ client: clientA, configured: true, isDeviceSession: true });
    await flush();

    const collapsedSwitches = recorded.switches.map((s) => s.accessibilityLabel);
    const collapsedInputs = recorded.inputs.length;
    const hasStatusCard = recorded.texts.some((txt) => txt.toUpperCase().includes("SECURITY STATUS"));
    const hasAdvancedAccordion = recorded.texts.some((txt) => txt.includes("Advanced Security"));
    const hasHiddenOwnerFormWhileCollapsed = recorded.texts.some((txt) =>
      txt.includes("Owner Account Password"),
    );

    // Toggle Advanced Security accordion open
    act(() => findBtn("Advanced Security").onPress?.());
    await flush();
    const expandedHasPinSection = recorded.texts.some((txt) => txt.includes("6-Digit Security PIN"));
    const expandedHasOwnerPwSection = recorded.texts.some((txt) => txt.includes("Owner Account Password"));
    const expandedHasAppLockSection = recorded.texts.some((txt) => txt.includes("Mobile App Screen Lock"));
    const expandedSwitchLabels = recorded.switches.map((s) => s.accessibilityLabel);
    const faceIdSwitchCount = expandedSwitchLabels.filter((lbl) => lbl.includes("Face ID")).length;

    // Switching hosts collapses Advanced Security back down cleanly
    const clientB = makeClient("B");
    renderCompactSecurity({ client: clientB, configured: true, isDeviceSession: true });
    await flush();
    const collapsedAfterHostSwitch = !recorded.texts.some((txt) => txt.includes("Owner Account Password"));

    console.log(
      JSON.stringify({
        collapsedSwitches,
        collapsedInputs,
        hasStatusCard,
        hasAdvancedAccordion,
        hasHiddenOwnerFormWhileCollapsed,
        expandedHasPinSection,
        expandedHasOwnerPwSection,
        expandedHasAppLockSection,
        faceIdSwitchCount,
        collapsedAfterHostSwitch,
      }),
    );
    return;
  }

  if (scenario === "six-digit-pin-reset-and-app-lock-sync") {
    const clientA = makeClient("A");
    const h = renderCompactSecurity({
      client: clientA,
      configured: true,
      isDeviceSession: true,
      pinEnabled: true,
    });
    await flush();

    // Expand Advanced Security and open Manage PIN
    act(() => findBtn("Advanced Security").onPress?.());
    await flush();
    act(() => findBtn("Manage PIN").onPress?.());
    await flush();

    const newPinInput = findInput("New 6-digit PIN");
    const newPinKeyboardType = newPinInput.keyboardType;
    const newPinMaxLength = newPinInput.maxLength;

    // Switch to Forgot PIN? Reset with Owner Password
    act(() => findBtn("Forgot PIN? Reset with Owner Password").onPress?.());
    await flush();

    // Rejects short (4-digit) PIN
    act(() => findInput("Owner Account Password").onChangeText?.("OwnerSecret!2026"));
    act(() => findInput("New 6-digit PIN").onChangeText?.("1234"));
    act(() => findInput("Confirm 6-digit PIN").onChangeText?.("1234"));
    act(() => findBtn("Reset 6-Digit PIN").onPress?.());
    await flush();
    const rejectedShortCount = calls.setAdminPinPayloads.length;
    const shortErrorNotice = h.getNotice();

    // Accepts valid 6-digit numeric PIN via Owner Password & syncs App Screen Lock + Keychain
    act(() => findInput("New 6-digit PIN").onChangeText?.("739201"));
    act(() => findInput("Confirm 6-digit PIN").onChangeText?.("739201"));
    act(() => findBtn("Reset 6-Digit PIN").onPress?.());
    await flush();

    // Open Owner Password change form and submit
    act(() => findBtn("Change").onPress?.());
    await flush();
    act(() => findInput("Current Owner password").onChangeText?.("OwnerSecret!2026"));
    act(() => findInput("New Owner password").onChangeText?.("NewOwnerPass!2026"));
    act(() => findInput("Confirm new Owner password").onChangeText?.("NewOwnerPass!2026"));
    act(() => findBtn("Update Owner Password").onPress?.());
    await flush();

    console.log(
      JSON.stringify({
        newPinKeyboardType,
        newPinMaxLength,
        rejectedShortCount,
        shortErrorNotice,
        setAdminPinPayloads: calls.setAdminPinPayloads,
        syncedAppLockPins: calls.syncedAppLockPins,
        biometricSavedPins: calls.biometricSavedPins,
        changeOwnerPasswordPayloads: calls.changeOwnerPasswordPayloads,
      }),
    );
    return;
  }

  throw new Error(`Unknown scenario: ${scenario}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
