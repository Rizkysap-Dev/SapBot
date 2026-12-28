// Isolate React Native and security/host mocks from the other Mobile tests.
import { mock } from "bun:test";
import type { ServerSettings, SystemMetrics } from "@sapbot/contracts";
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

interface RecordedSwitch {
  accessibilityLabel: string;
  value: boolean;
  onPress?: () => void;
}

interface RecordedInput {
  placeholder: string;
  value: string;
  onChangeText?: (v: string) => void;
  onSubmitEditing?: () => void;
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

const cardMarker = { __pinSecCard: true };

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {},
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  View: ({ style, children }: { style?: unknown; children?: ReactNode }) => {
    if (style === cardMarker) resetRecorded();
    return children ?? null;
  },
  Text: ({ children }: { children?: ReactNode }) => {
    const txt = flattenText(children);
    if (txt) recorded.texts.push(txt);
    return null;
  },
  TextInput: ({
    placeholder,
    value,
    onChangeText,
    onSubmitEditing,
  }: {
    placeholder?: string;
    value?: string;
    onChangeText?: (v: string) => void;
    onSubmitEditing?: () => void;
  }) => {
    recorded.inputs.push({
      placeholder: placeholder ?? "",
      value: value ?? "",
      onChangeText,
      onSubmitEditing,
    });
    return null;
  },
}));

const pendingA = Promise.withResolvers<void>();
const pendingConfirm = Promise.withResolvers<boolean>();
const pendingSetAppPin = Promise.withResolvers<void>();

let activeHost: "A" | "B" = "A";
const biometricSaveCallsByHost: Record<string, string[]> = { A: [], B: [] };
const biometricClearCallsByHost: Record<string, number> = { A: 0, B: 0 };
const refreshUnlockCallsByHost: Record<string, number> = { A: 0, B: 0 };

mock.module("../src/context/HostContext", () => ({
  useHost: () => ({
    biometricAdminPinAvailable: { supported: true, enrolled: true, label: "Face ID" },
    hasStoredBiometricAdminPin: true,
    saveBiometricAdminPin: async (pin: string) => {
      biometricSaveCallsByHost[activeHost]?.push(pin);
    },
    clearBiometricAdminPin: async () => {
      biometricClearCallsByHost[activeHost] = (biometricClearCallsByHost[activeHost] ?? 0) + 1;
    },
    adminUnlockStatus: { unlocked: false, remainingSeconds: 0, comfortLevel: "comfortable", ttlMinutes: 30 },
    refreshAdminUnlockStatus: async () => {
      refreshUnlockCallsByHost[activeHost] = (refreshUnlockCallsByHost[activeHost] ?? 0) + 1;
    },
    lockAdminSession: async () => {},
    requestAdminUnlock: async () => null,
  }),
}));

const fakeI18n = {
  language: "en" as const,
  strings: {},
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
};

mock.module("../src/i18n", () => ({
  useI18n: () => fakeI18n,
}));

const counts = {
  setAppPin: 0,
  confirmTurbo: 0,
  setAdminPinA: 0,
  updateCallsA: 0,
  updateCallsB: 0,
};

mock.module("../src/security/pinLock", () => ({
  getBiometricUnlockAvailability: async () => ({ supported: false, enrolled: false, label: "Biometrics" }),
  isBiometricUnlockEnabled: async () => false,
  setBiometricUnlockEnabled: async () => {},
  isValidSixDigitPin: (pin: string) => /^\d{6}$/.test(pin.trim()),
  syncAppLockPinIfEnabled: async () => false,
  verifyAppPin: async () => ({ ok: true }),
  setAppPin: async () => {
    counts.setAppPin += 1;
    if (scenario === "app-sec-pin-save-double-tap") {
      await pendingSetAppPin.promise;
    }
  },
  disableAppPin: async () => {},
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

mock.module("../src/components/BiometricRemotePinButton", () => ({
  BiometricRemotePinButton: () => null,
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

mock.module("../src/components/MobileMotion", () => ({
  triggerHaptic: () => {},
  MotionEntrance: ({ children }: { children?: ReactNode }) => children ?? null,
  MotionPressable: ({
    children,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    recorded.pressables.push({ label: flattenText(children), disabled, onPress });
    return children ?? null;
  },
}));

mock.module("../src/components/turboWarning", () => ({
  confirmTurboModeEnable: async () => {
    counts.confirmTurbo += 1;
    if (scenario === "host-sec-turbo-confirm-stale-host-switch" || scenario === "host-sec-turbo-double-tap") {
      return await pendingConfirm.promise;
    }
    return true;
  },
}));

mock.module("../src/components/settings/HorizonSwitch", () => ({
  HorizonSwitch: ({
    value,
    accessibilityLabel,
    onPress,
  }: {
    value: boolean;
    accessibilityLabel?: string;
    onPress?: () => void;
  }) => {
    recorded.switches.push({
      accessibilityLabel: accessibilityLabel ?? "",
      value,
      onPress,
    });
    return null;
  },
}));

const turboPayloadsAfterPin: Array<Partial<ServerSettings>> = [];

function makeSettings(overrides: Partial<ServerSettings> = {}): ServerSettings {
  return {
    remoteDesktopEnabled: false,
    remoteControlRequireApproval: true,
    securityComfortLevel: "comfortable",
    adminUnlockTtlMinutes: 30,
    hostPersonality: "Default personality",
    globalTurboModeEnabled: false,
    ...overrides,
  } as ServerSettings;
}

function makeClient(host: "A" | "B") {
  let turboPinFailedOnce = false;
  return {
    updateServerSettings: async (patch: Partial<ServerSettings>, pin?: string) => {
      if (host === "A") counts.updateCallsA += 1;
      else counts.updateCallsB += 1;

      if (scenario === "app-sec-rd-enable-pin-leak-host-switch" && host === "A") {
        await pendingA.promise;
        return makeSettings({ remoteDesktopEnabled: true, hostPersonality: "FROM_HOST_A" });
      }
      if (scenario === "app-sec-rd-disable-rollback-host-switch" && host === "A") {
        await pendingA.promise;
        throw new Error("Host A network failure");
      }
      if (scenario === "host-sec-turbo-disable-pin-prompt-bug" && host === "A") {
        if (!pin && !turboPinFailedOnce) {
          turboPinFailedOnce = true;
          throw new Error("403 ADMIN_PIN_REQUIRED");
        }
        turboPayloadsAfterPin.push(patch);
        return makeSettings({ globalTurboModeEnabled: Boolean(patch.globalTurboModeEnabled) });
      }
      if (scenario === "host-sec-rd-approval-pin-leak-host-switch" && host === "A") {
        await pendingA.promise;
        return makeSettings({
          remoteControlRequireApproval: Boolean(patch.remoteControlRequireApproval),
          hostPersonality: "FROM_HOST_A",
        });
      }
      if (scenario === "host-sec-personality-pin-leak-host-switch" && host === "A") {
        await pendingA.promise;
        return makeSettings({ hostPersonality: patch.hostPersonality ?? "FROM_HOST_A" });
      }
      if (scenario === "host-sec-comfort-policy-host-switch-and-double-tap" && host === "A") {
        await pendingA.promise;
        return makeSettings({ ...patch, hostPersonality: "FROM_HOST_A" });
      }
      if (
        scenario === "active-host-happy-path" &&
        host === "A" &&
        patch.globalTurboModeEnabled === false &&
        !pin &&
        !turboPinFailedOnce
      ) {
        turboPinFailedOnce = true;
        throw new Error("403 ADMIN_PIN_REQUIRED");
      }
      return makeSettings(patch);
    },
    setAdminPin: async () => {
      if (host === "A") counts.setAdminPinA += 1;
      if (
        (scenario === "host-sec-set-pin-biometric-leak-host-switch" ||
          scenario === "host-sec-set-pin-double-tap") &&
        host === "A"
      ) {
        await pendingA.promise;
      }
      return { configured: true };
    },
    clearAdminPin: async () => {
      if (scenario === "host-sec-clear-pin-biometric-wipe-host-switch" && host === "A") {
        await pendingA.promise;
      }
      return { configured: false };
    },
  };
}

const strings = {
  settingsPreferencesEyebrow: "Preferences",
  settingsThemeTitle: "Theme",
  settingsThemeSubtitle: "Theme Sub",
  settingsThemeA11y: "Theme Switch",
  settingsThemeSystem: "System",
  settingsThemeDark: "Dark",
  settingsThemeLight: "Light",
  settingsThemeSaveFailed: "Theme save failed",
  settingsAppPinTitle: "App PIN",
  settingsAppPinEnabledSub: "Enabled",
  settingsAppPinDisabledSub: "Disabled",
  settingsAppPinPromptCurrent: "Enter current PIN",
  settingsAppPinCurrentPlaceholder: "Current App PIN",
  settingsAppPinNewPlaceholder: "New App PIN",
  settingsAppPinCreatePlaceholder: "Create App PIN",
  settingsAppPinConfirmPlaceholder: "Confirm App PIN",
  settingsAppPinUpdateBtn: "Update App PIN",
  settingsAppPinEnableBtn: "Enable App PIN",
  settingsAppPinDisableBtn: "Disable App PIN",
  settingsAppPinLockBtn: "Lock App",
  settingsAppPinLengthError: "PIN length error",
  settingsAppPinMismatchError: "PIN mismatch",
  settingsAppPinUpdated: "App PIN updated",
  settingsAppPinEnabled: "App PIN enabled",
  settingsAppPinDisabled: "App PIN disabled",
  settingsAppPinSaveFailed: "Save failed",
  settingsAppPinDisableFailed: "Disable failed",
  settingsRdHostTitle: "VPS Remote Desktop",
  settingsRdMacTitle: "Mac Remote Desktop",
  settingsRdEnabledSub: "RD Enabled",
  settingsRdDisabledVpsSub: "RD Disabled VPS",
  settingsRdDisabledMacSub: "RD Disabled Mac",
  settingsRdNeedPinNotice: "RD needs PIN",
  settingsRdEnabledNotice: "RD enabled",
  settingsRdDisabledNotice: "RD disabled",
  settingsRdEnableFailed: "RD enable failed",
  settingsRdDisableFailed: "RD disable failed",
  settingsRdEnableBtn: "Enable RD",
  settingsRdEnablingBtn: "Enabling RD...",
  rdPinPlaceholderRange: "Admin PIN (4-32)",
  settingsTelemetryVpsEyebrow: "VPS Telemetry",
  settingsTelemetryMacEyebrow: "Mac Telemetry",
  settingsLoadingVpsTelemetry: "Loading VPS",
  settingsLoadingMacTelemetry: "Loading Mac",
  settingsRemoteAdminPinVps: "VPS Admin PIN",
  settingsRemoteAdminPinMac: "Mac Admin PIN",
  settingsRemoteAdminPinVpsSub: "VPS PIN Sub",
  settingsRemoteAdminPinMacSub: "Mac PIN Sub",
  settingsCheckingBadge: "Checking",
  settingsConfiguredBadge: "Configured",
  settingsUnsetBadge: "Unset",
  settingsManagePin: "Manage PIN",
  settingsCurrentRemotePinPlaceholder: "Current Remote PIN",
  settingsNewRemotePinPlaceholder: "New Remote PIN",
  settingsUpdateAdminPinBtn: "Update Admin PIN",
  settingsEnableAdminPinBtn: "Enable Admin PIN",
  settingsClearAdminPinBtn: "Clear Admin PIN",
  settingsRemotePinLengthError: "Remote PIN length error",
  settingsRemotePinNeedCurrentUpdate: "Need current PIN to update",
  settingsRemotePinNeedCurrentClear: "Need current PIN to clear",
  settingsRemotePinSaveFailed: "Remote PIN save failed",
  settingsRemotePinClearFailed: "Remote PIN clear failed",
  settingsHostActionApprovalVps: "VPS Action Approval",
  settingsHostActionApprovalMac: "Mac Action Approval",
  settingsApprovalRequiredSub: "Approval required",
  settingsApprovalDirectSub: "Direct control",
  settingsApprovalNeedPinNotice: "Approval needs PIN",
  settingsApprovalRequiredNotice: "Approval required notice",
  settingsApprovalDirectNotice: "Approval direct notice",
  settingsApprovalFailed: "Approval failed",
  settingsApplyPolicy: "Apply Policy",
  settingsHostPersonalityNeedPin: "Personality needs PIN",
  settingsHostPersonalityUpdated: "Personality updated",
  settingsHostPersonalityUpdateFailed: "Personality failed",
  settingsHostPersonalitySaveBtn: "Save Host Personality",
  pinEmptyError: "PIN empty",
  pinWrongError: "PIN wrong",
  refresh: "Refresh",
  saving: "Saving...",
  close: "Close",
  cancel: "Cancel",
} as unknown as import("../src/i18n").SapBotMobileStrings;

const palette = {
  mode: "dark",
  accent: "#3B9EFF",
  text: "#F9FAFB",
  textSubtle: "#6B7280",
  dockActiveBg: "#3B9EFF",
  dockActiveFg: "#FFFFFF",
} as unknown as import("../src/theme").HorizonPalette;

const styles = new Proxy(
  { card: cardMarker },
  { get: (target, prop) => (prop === "card" ? target.card : {}) },
) as unknown as import("../src/styles/settingsStyles").SettingsStyles;

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key;

function findButton(fragment: string, index = 0): RecordedPressable {
  const matches = recorded.pressables.filter((p) => p.label.includes(fragment));
  const found = matches[index];
  if (!found) {
    throw new Error(
      `Button not found: ${fragment}[${index}]; available=${recorded.pressables.map((p) => p.label).join(" | ")}`,
    );
  }
  return found;
}

function findSwitch(labelFragment: string): RecordedSwitch {
  const found = recorded.switches.find((s) => s.accessibilityLabel.includes(labelFragment));
  if (!found) {
    throw new Error(
      `Switch not found: ${labelFragment}; available=${recorded.switches.map((s) => s.accessibilityLabel).join(" | ")}`,
    );
  }
  return found;
}

function findInput(placeholderFragment: string, index = 0): RecordedInput {
  const matches = recorded.inputs.filter((i) => i.placeholder.includes(placeholderFragment));
  const found = matches[index];
  if (!found) {
    throw new Error(
      `Input not found: ${placeholderFragment}[${index}]; available=${recorded.inputs.map((i) => i.placeholder).join(" | ")}`,
    );
  }
  return found;
}

async function flush(turns = 6) {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function main() {
  const { AppSecuritySection, HostTelemetryPolicySection } = await import(
    "../src/components/settings/PinSecuritySection"
  );

  const clientA = makeClient("A");
  const clientB = makeClient("B");

  const serverSettingsWritesByHost: Record<string, ServerSettings[]> = { A: [], B: [] };
  const pinWritesByHost: Record<string, string[]> = { A: [], B: [] };
  const policyNoticesByHost: Record<string, Array<string | null>> = { A: [], B: [] };
  const configuredWritesByHost: Record<string, boolean[]> = { A: [], B: [] };
  const remotePinNoticesByHost: Record<string, Array<string | null>> = { A: [], B: [] };

  let currentSettings: ServerSettings = makeSettings();
  let currentPin = "";
  let currentConfigured = true;
  let currentPolicyNotice: string | null = null;
  let currentRemotePinNotice: string | null = null;
  let currentDeviceSession = false;

  const renderAppSec = (
    host: "A" | "B",
    overrides?: {
      settings?: ServerSettings;
      pin?: string;
      pinEnabled?: boolean;
      themeReject?: boolean;
    },
  ) => {
    activeHost = host;
    if (overrides?.settings) currentSettings = overrides.settings;
    if (overrides?.pin !== undefined) currentPin = overrides.pin;
    const client = (host === "A"
      ? clientA
      : clientB) as unknown as import("../src/client").SapBotMobileClient;
    act(() => {
      root.render(
        <AppSecuritySection
          client={client}
          isVpsHost={false}
          pinEnabled={overrides?.pinEnabled ?? false}
          serverSettings={currentSettings}
          sessionAdminPin={currentPin}
          policyNotice={currentPolicyNotice}
          palette={palette}
          strings={strings}
          styles={styles}
          t={t as unknown as import("../src/i18n").MobileTranslator}
          onUpdatePersonalSettings={async () => {
            if (overrides?.themeReject) throw new Error("Theme save rejected");
            return null;
          }}
          onRefreshPinStatus={async () => {}}
          onLockNow={() => {}}
          onSetServerSettings={(s) => {
            serverSettingsWritesByHost[activeHost]?.push(s);
            currentSettings = s;
          }}
          onSetSessionAdminPin={(p) => {
            pinWritesByHost[activeHost]?.push(p);
            currentPin = p;
          }}
          onSetPolicyNotice={(n) => {
            policyNoticesByHost[activeHost]?.push(n);
            currentPolicyNotice = n;
          }}
        />,
      );
    });
  };

  const renderHostSec = (
    host: "A" | "B",
    overrides?: {
      settings?: ServerSettings;
      pin?: string;
      configured?: boolean;
      isDeviceSession?: boolean;
    },
  ) => {
    activeHost = host;
    if (overrides?.settings) currentSettings = overrides.settings;
    if (overrides?.pin !== undefined) currentPin = overrides.pin;
    if (overrides?.configured !== undefined) currentConfigured = overrides.configured;
    if (overrides?.isDeviceSession !== undefined) currentDeviceSession = overrides.isDeviceSession;
    const client = (host === "A"
      ? clientA
      : clientB) as unknown as import("../src/client").SapBotMobileClient;
    const metrics: SystemMetrics = {
      cpuCores: 8,
      loadAvg1m: 1.25,
      usedMemoryPercent: 40,
      totalMemoryGb: 16,
      freeMemoryGb: 9.6,
    } as SystemMetrics;

    act(() => {
      root.render(
        <HostTelemetryPolicySection
          client={client}
          isVpsHost={false}
          isDeviceSession={currentDeviceSession}
          metrics={metrics}
          adminPinConfigured={currentConfigured}
          serverSettings={currentSettings}
          sessionAdminPin={currentPin}
          policyNotice={currentPolicyNotice}
          remoteAdminPinNotice={currentRemotePinNotice}
          palette={palette}
          strings={strings}
          styles={styles}
          t={t as unknown as import("../src/i18n").MobileTranslator}
          onReloadAll={() => {}}
          onSetAdminPinConfigured={(c) => {
            configuredWritesByHost[activeHost]?.push(c);
            currentConfigured = c;
          }}
          onSetServerSettings={(s) => {
            serverSettingsWritesByHost[activeHost]?.push(s);
            currentSettings = s;
          }}
          onSetSessionAdminPin={(p) => {
            pinWritesByHost[activeHost]?.push(p);
            currentPin = p;
          }}
          onSetPolicyNotice={(n) => {
            policyNoticesByHost[activeHost]?.push(n);
            currentPolicyNotice = n;
          }}
          onSetRemoteAdminPinNotice={(n) => {
            remotePinNoticesByHost[activeHost]?.push(n);
            currentRemotePinNotice = n;
          }}
        />,
      );
    });
  };

  // --- AppSecuritySection scenarios ---
  if (scenario === "app-sec-rd-enable-pin-leak-host-switch") {
    renderAppSec("A", { settings: makeSettings({ remoteDesktopEnabled: false }), pin: "PIN-A" });
    await flush();
    act(() => findSwitch("Mac Remote Desktop").onPress?.());
    renderAppSec("B", {
      settings: makeSettings({ remoteDesktopEnabled: false, hostPersonality: "HOST_B" }),
      pin: "PIN-B",
    });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        serverSettingsWritesOnB: serverSettingsWritesByHost.B,
        pinWritesOnB: pinWritesByHost.B,
        policyNoticesOnB: policyNoticesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "app-sec-rd-disable-rollback-host-switch") {
    renderAppSec("A", { settings: makeSettings({ remoteDesktopEnabled: true, hostPersonality: "HOST_A" }) });
    await flush();
    act(() => findSwitch("Mac Remote Desktop").onPress?.());
    renderAppSec("B", { settings: makeSettings({ remoteDesktopEnabled: true, hostPersonality: "HOST_B" }) });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        serverSettingsWritesOnB: serverSettingsWritesByHost.B,
        policyNoticesOnB: policyNoticesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "app-sec-rd-prompt-reset-host-switch") {
    renderAppSec("A", {
      settings: makeSettings({ remoteDesktopEnabled: false }),
      pin: "",
      themeReject: true,
    });
    await flush();
    act(() => findButton("Light").onPress?.());
    await flush();
    act(() => findSwitch("Mac Remote Desktop").onPress?.());
    await flush();
    const hasRdPromptOnA = recorded.pressables.some((p) => p.label.includes("Enable RD"));
    renderAppSec("B", { settings: makeSettings({ remoteDesktopEnabled: false }), pin: "" });
    await flush();
    console.log(
      JSON.stringify({
        hasRdPromptOnA,
        hasRdPromptOnB: recorded.pressables.some((p) => p.label.includes("Enable RD")),
        hasThemeErrorOnB: recorded.texts.includes("Theme save failed"),
      }),
    );
    return;
  }

  if (scenario === "app-sec-pin-save-double-tap") {
    renderAppSec("A", { pinEnabled: false });
    await flush();
    act(() => findSwitch("App PIN").onPress?.());
    act(() => findInput("Create App PIN").onChangeText?.("1234"));
    act(() => findInput("Confirm App PIN").onChangeText?.("1234"));
    const saveBtn = findButton("Enable App PIN");
    act(() => {
      saveBtn.onPress?.();
      saveBtn.onPress?.();
    });
    pendingSetAppPin.resolve();
    await flush();
    console.log(JSON.stringify({ setAppPinCalls: counts.setAppPin }));
    return;
  }

  // --- HostTelemetryPolicySection scenarios ---
  if (scenario === "host-sec-reset-secrets-on-switch") {
    renderHostSec("A", {
      settings: makeSettings({
        remoteControlRequireApproval: true,
        hostPersonality: "Persona A",
        globalTurboModeEnabled: true,
      }),
      pin: "",
      configured: true,
      isDeviceSession: true,
    });
    await flush();
    act(() => findButton("Manage PIN").onPress?.());
    act(() => findInput("Current Remote PIN").onChangeText?.("OLD-SECRET-A"));
    act(() => findInput("New Remote PIN").onChangeText?.("NEW-SECRET-A"));
    // Trigger RD approval PIN prompt & Host Personality PIN prompt
    act(() => findSwitch("Mac Action Approval").onPress?.());
    act(() => findInput("Host Personality").onChangeText?.("Edited Persona A"));
    act(() => findButton("Save Host Personality").onPress?.());
    // Also toggle configured=false briefly to enter owner password on Host A
    renderHostSec("A", { configured: false, isDeviceSession: true });
    act(() => findInput("Owner Account Password").onChangeText?.("OWNER-PW-A"));

    // Switch to Host B
    renderHostSec("B", {
      settings: makeSettings({
        remoteControlRequireApproval: true,
        hostPersonality: "Persona B",
        globalTurboModeEnabled: false,
      }),
      pin: "",
      configured: true,
      isDeviceSession: true,
    });
    await flush();
    const remotePinOpenOnB = recorded.inputs.some((i) => i.placeholder.includes("New Remote PIN"));
    const rdApprovalPromptOpenOnB = recorded.pressables.some((p) => p.label.includes("Apply Policy"));
    const personalityPromptOpenOnB = recorded.inputs.some((i) => i.placeholder.includes("Admin PIN (4-32)"));
    const turboPromptOpenOnB = false;

    // Reopen Manage PIN on Host B to verify secrets were wiped
    if (!remotePinOpenOnB) act(() => findButton("Manage PIN").onPress?.());
    const currentPinAfterReopen = findInput("Current Remote PIN").value;
    const newPinAfterReopen = findInput("New Remote PIN").value;
    renderHostSec("B", { configured: false, isDeviceSession: true });
    const ownerPasswordAfterReopen = findInput("Owner Account Password").value;

    console.log(
      JSON.stringify({
        remotePinOpenOnB,
        rdApprovalPromptOpenOnB,
        personalityPromptOpenOnB,
        turboPromptOpenOnB,
        currentPinAfterReopen,
        newPinAfterReopen,
        ownerPasswordAfterReopen,
      }),
    );
    return;
  }

  if (scenario === "host-sec-set-pin-biometric-leak-host-switch") {
    renderHostSec("A", { configured: true, pin: "" });
    await flush();
    act(() => findButton("Manage PIN").onPress?.());
    act(() => findButton("Legacy PIN with letters? (ABC)").onPress?.());
    act(() => findInput("Current Remote PIN").onChangeText?.("OLD-A"));
    act(() => findInput("New Remote PIN").onChangeText?.("654321"));
    act(() => findButton("Update Admin PIN").onPress?.());

    renderHostSec("B", { configured: true, pin: "PIN-B" });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        configuredWritesOnB: configuredWritesByHost.B,
        pinWritesOnB: pinWritesByHost.B,
        biometricSaveCallsOnB: biometricSaveCallsByHost.B,
        remotePinNoticesOnB: remotePinNoticesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "host-sec-clear-pin-biometric-wipe-host-switch") {
    renderHostSec("A", { configured: true, pin: "PIN-A" });
    await flush();
    act(() => findButton("Manage PIN").onPress?.());
    act(() => findButton("Legacy PIN with letters? (ABC)").onPress?.());
    act(() => findInput("Current Remote PIN").onChangeText?.("PIN-A"));
    act(() => findButton("Clear Admin PIN").onPress?.());

    renderHostSec("B", { configured: true, pin: "PIN-B" });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        biometricClearCallsOnB: biometricClearCallsByHost.B,
        configuredWritesOnB: configuredWritesByHost.B,
        pinWritesOnB: pinWritesByHost.B,
        remotePinNoticesOnB: remotePinNoticesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "host-sec-set-pin-double-tap") {
    renderHostSec("A", { configured: false, isDeviceSession: false });
    await flush();
    act(() => findButton("Manage PIN").onPress?.());
    act(() => findInput("New Remote PIN").onChangeText?.("567890"));
    const btn = findButton("Enable Admin PIN");
    act(() => {
      btn.onPress?.();
      btn.onPress?.();
    });
    pendingA.resolve();
    await flush();
    console.log(JSON.stringify({ setAdminPinCallsOnA: counts.setAdminPinA }));
    return;
  }

  if (scenario === "host-sec-turbo-disable-pin-prompt-bug") {
    renderHostSec("A", {
      settings: makeSettings({ globalTurboModeEnabled: true }),
      pin: "",
      configured: true,
    });
    await flush();
    // Toggle Global Turbo OFF -> server returns 403 -> opens inline PIN prompt
    act(() => findSwitch("Global Turbo Mode").onPress?.());
    await flush();
    // User types Admin PIN and re-renders controlled sessionAdminPin
    act(() => findInput("Admin PIN (4-32)").onChangeText?.("PIN-A"));
    renderHostSec("A", { pin: "PIN-A" });
    await flush();
    // Tap Apply Policy in the Global Turbo PIN prompt
    act(() => findButton("Apply Policy").onPress?.());
    await flush();
    console.log(
      JSON.stringify({
        turboPayloadsAfterPin,
        finalTurboEnabled: currentSettings.globalTurboModeEnabled,
      }),
    );
    return;
  }

  if (scenario === "host-sec-turbo-confirm-stale-host-switch") {
    renderHostSec("A", { settings: makeSettings({ globalTurboModeEnabled: false }), pin: "PIN-A" });
    await flush();
    act(() => findSwitch("Global Turbo Mode").onPress?.());
    renderHostSec("B", { settings: makeSettings({ globalTurboModeEnabled: false }), pin: "PIN-B" });
    await flush();
    pendingConfirm.resolve(true);
    await flush();
    console.log(
      JSON.stringify({
        updateCallsOnA: counts.updateCallsA,
        updateCallsOnB: counts.updateCallsB,
        serverSettingsWritesOnB: serverSettingsWritesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "host-sec-turbo-double-tap") {
    renderHostSec("A", { settings: makeSettings({ globalTurboModeEnabled: false }), pin: "PIN-A" });
    await flush();
    const sw = findSwitch("Global Turbo Mode");
    act(() => {
      sw.onPress?.();
      sw.onPress?.();
    });
    pendingConfirm.resolve(true);
    await flush();
    console.log(
      JSON.stringify({
        confirmTurboCalls: counts.confirmTurbo,
        updateCallsOnA: counts.updateCallsA,
      }),
    );
    return;
  }

  if (scenario === "host-sec-rd-approval-pin-leak-host-switch") {
    renderHostSec("A", { settings: makeSettings({ remoteControlRequireApproval: true }), pin: "PIN-A" });
    await flush();
    act(() => findSwitch("Mac Action Approval").onPress?.());
    renderHostSec("B", { settings: makeSettings({ remoteControlRequireApproval: true }), pin: "PIN-B" });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        serverSettingsWritesOnB: serverSettingsWritesByHost.B,
        pinWritesOnB: pinWritesByHost.B,
        policyNoticesOnB: policyNoticesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "host-sec-personality-pin-leak-host-switch") {
    renderHostSec("A", {
      settings: makeSettings({ hostPersonality: "Old A" }),
      pin: "PIN-A",
      configured: true,
    });
    await flush();
    act(() => findInput("Host Personality").onChangeText?.("New Persona A"));
    act(() => findButton("Save Host Personality").onPress?.());

    renderHostSec("B", {
      settings: makeSettings({ hostPersonality: "Persona B" }),
      pin: "PIN-B",
      configured: true,
    });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        serverSettingsWritesOnB: serverSettingsWritesByHost.B,
        pinWritesOnB: pinWritesByHost.B,
        hasPersonalityNoticeOnB: recorded.texts.includes("Personality updated"),
      }),
    );
    return;
  }

  if (scenario === "host-sec-comfort-policy-host-switch-and-double-tap") {
    renderHostSec("A", {
      settings: makeSettings({ securityComfortLevel: "comfortable" }),
      pin: "PIN-A",
    });
    await flush();
    const strictBtn = findButton("Strict");
    act(() => {
      strictBtn.onPress?.();
      strictBtn.onPress?.();
    });
    renderHostSec("B", {
      settings: makeSettings({ securityComfortLevel: "comfortable" }),
      pin: "PIN-B",
    });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        comfortCallsOnA: counts.updateCallsA,
        serverSettingsWritesOnB: serverSettingsWritesByHost.B,
        refreshUnlockCallsOnB: refreshUnlockCallsByHost.B,
        hasComfortNoticeOnB: recorded.texts.includes("Security comfort policy updated."),
      }),
    );
    return;
  }

  if (scenario === "active-host-happy-path") {
    // 1. AppSecuritySection: enable Remote Desktop with PIN
    renderAppSec("A", { settings: makeSettings({ remoteDesktopEnabled: false }), pin: "PIN-A" });
    await flush();
    act(() => findSwitch("Mac Remote Desktop").onPress?.());
    await flush();
    const rdEnabled = Boolean(currentSettings.remoteDesktopEnabled);

    // 2. HostTelemetryPolicySection: set & clear PIN, approval, comfort, personality, turbo enable + disable
    renderHostSec("A", {
      settings: makeSettings({
        remoteControlRequireApproval: true,
        securityComfortLevel: "comfortable",
        hostPersonality: "Original",
        globalTurboModeEnabled: false,
      }),
      pin: "PIN-A",
      configured: false,
      isDeviceSession: false,
    });
    await flush();
    act(() => findButton("Manage PIN").onPress?.());
    act(() => findInput("New Remote PIN").onChangeText?.("999988"));
    act(() => findButton("Enable Admin PIN").onPress?.());
    await flush();
    const pinConfiguredAfterSet = currentConfigured;

    renderHostSec("A", { configured: true, pin: "999988" });
    await flush();
    act(() => findButton("Manage PIN").onPress?.());
    act(() => findInput("Current Remote PIN").onChangeText?.("999988"));
    act(() => findButton("Clear Admin PIN").onPress?.());
    await flush();
    const pinConfiguredAfterClear = currentConfigured;

    renderHostSec("A", { configured: true, pin: "PIN-A" });
    await flush();
    act(() => findSwitch("Mac Action Approval").onPress?.());
    await flush();
    const approvalDisabled = currentSettings.remoteControlRequireApproval === false;

    act(() => findButton("Strict").onPress?.());
    await flush();
    const comfortUpdated = currentSettings.securityComfortLevel === "strict";

    act(() => findInput("Host Personality").onChangeText?.("Updated Persona"));
    act(() => findButton("Save Host Personality").onPress?.());
    await flush();
    const personalityUpdated = currentSettings.hostPersonality === "Updated Persona";

    act(() => findSwitch("Global Turbo Mode").onPress?.());
    await flush();
    const turboEnabled = currentSettings.globalTurboModeEnabled === true;

    renderHostSec("A", { settings: currentSettings, pin: "" });
    await flush();
    act(() => findSwitch("Global Turbo Mode").onPress?.());
    await flush();
    renderHostSec("A", { settings: currentSettings, pin: "PIN-A" });
    await flush();
    act(() => findButton("Apply Policy").onPress?.());
    await flush();
    const turboDisabled = currentSettings.globalTurboModeEnabled === false;

    console.log(
      JSON.stringify({
        rdEnabled,
        pinConfiguredAfterSet,
        pinConfiguredAfterClear,
        approvalDisabled,
        comfortUpdated,
        personalityUpdated,
        turboEnabled,
        turboDisabled,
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
