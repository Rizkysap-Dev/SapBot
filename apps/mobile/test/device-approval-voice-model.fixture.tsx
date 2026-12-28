// Isolate React Native and router mocks from the other Mobile tests.
import { mock } from "bun:test";
import type { Agent, AuthDeviceSession, PersonalSettings, ProviderAvailability } from "@sapbot/contracts";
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
  accessibilityLabel: string;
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
}

const recorded = {
  pressables: [] as RecordedPressable[],
  switches: [] as RecordedSwitch[],
  inputs: [] as RecordedInput[],
  texts: [] as string[],
  spectralRendered: false,
};

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.switches.length = 0;
  recorded.inputs.length = 0;
  recorded.texts.length = 0;
  recorded.spectralRendered = false;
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

const rootMarker = { __secRoot: true };
const cardMarker = { __secCard: true };
const routerCalls: string[] = [];

mock.module("expo-router", () => ({
  router: {
    replace: (route: string) => routerCalls.push(route),
  },
}));

mock.module("../src/theme", () => ({
  MOBILE_ACCENT_HEX: { sky: "#3B9EFF" },
}));

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {},
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  View: ({ style, children }: { style?: unknown; children?: ReactNode }) => {
    if (style === rootMarker || style === cardMarker) resetRecorded();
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
  }: {
    placeholder?: string;
    value?: string;
    onChangeText?: (v: string) => void;
  }) => {
    recorded.inputs.push({ placeholder: placeholder ?? "", value: value ?? "", onChangeText });
    return null;
  },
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
    label,
    value,
    onChangeText,
  }: {
    label?: string;
    value?: string;
    onChangeText?: (v: string) => void;
  }) => {
    recorded.inputs.push({ placeholder: label ?? "SystemPrompt", value: value ?? "", onChangeText });
    return null;
  },
}));

mock.module("../src/components/MobileBotAvatar", () => ({
  MobileBotAvatar: () => null,
}));

mock.module("../src/components/SpectralHorizonMobile", () => ({
  SpectralHorizonMobile: () => {
    recorded.spectralRendered = true;
    return null;
  },
}));

mock.module("../src/components/MobileMotion", () => ({
  triggerHaptic: () => {},
  MotionEntrance: ({ children }: { children?: ReactNode }) => children ?? null,
  MotionPressable: ({
    children,
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    recorded.pressables.push({
      label: flattenText(children),
      accessibilityLabel: accessibilityLabel ?? "",
      disabled,
      onPress,
    });
    return children ?? null;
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
    recorded.switches.push({ accessibilityLabel: accessibilityLabel ?? "", value, onPress });
    return null;
  },
}));

const pendingA = Promise.withResolvers<void>();
const pendingA2 = Promise.withResolvers<void>();
const pendingA3 = Promise.withResolvers<void>();
const pendingRefresh1 = Promise.withResolvers<void>();
const pendingRefresh2 = Promise.withResolvers<void>();
const pendingVoice1 = Promise.withResolvers<PersonalSettings | null>();
const pendingVoice2 = Promise.withResolvers<PersonalSettings | null>();
const pendingPersonalShape = Promise.withResolvers<PersonalSettings | null>();

const counts = {
  policyA: 0,
  approveA: 0,
  revokeA: 0,
  listProvidersA: 0,
  updateAgentA: 0,
};

function makeDevice(
  overrides: Partial<AuthDeviceSession> & { id: string; deviceName: string },
): AuthDeviceSession {
  return {
    platform: "ios",
    status: "pending",
    current: false,
    lastIp: "10.0.0.1",
    createdAt: "2026-12-28T00:00:00.000Z",
    lastSeenAt: "2026-12-28T00:00:00.000Z",
    ...overrides,
  } as AuthDeviceSession;
}

function makeAgent(overrides: Partial<Agent> & { id: string; name: string }): Agent {
  return {
    providerId: "openai",
    model: "gpt-4o",
    systemPrompt: "Prompt",
    permissionMode: "full-access",
    avatarShape: "bulat",
    accent: "sky",
    chatColor: "#3B9EFF",
    ...overrides,
  } as Agent;
}

function makeClient(host: "A" | "B") {
  let listDevicesCalls = 0;
  let policyPinFailedOnce = false;
  return {
    listAuthDevices: async () => {
      listDevicesCalls += 1;
      const callNum = listDevicesCalls;
      if (scenario === "dev-refresh-stale-host-switch" && host === "A") {
        await pendingA.promise;
        return {
          devices: [makeDevice({ id: "dev-a", deviceName: "Device From A", status: "active" })],
          requireApproval: true,
        };
      }
      if (scenario === "dev-refresh-out-of-order" && host === "A") {
        if (callNum === 1) {
          await pendingRefresh1.promise;
          return {
            devices: [makeDevice({ id: "dev-stale", deviceName: "Stale Device", status: "active" })],
            requireApproval: true,
          };
        }
        await pendingRefresh2.promise;
        return {
          devices: [makeDevice({ id: "dev-fresh", deviceName: "Fresh Device", status: "active" })],
          requireApproval: false,
        };
      }
      return {
        devices: [
          makeDevice({ id: `dev-${host}-pending`, deviceName: `Pending ${host}`, status: "pending" }),
          makeDevice({ id: `dev-${host}-active`, deviceName: `Active ${host}`, status: "active" }),
        ],
        requireApproval: false,
      };
    },
    setDeviceApprovalPolicy: async (nextVal: boolean, pin?: string) => {
      if (host === "A") counts.policyA += 1;
      if (scenario === "dev-host-switch-reset" && host === "A") {
        throw new Error("Admin PIN required");
      }
      if (
        (scenario === "dev-policy-pin-leak-host-switch" || scenario === "dev-double-tap-guards") &&
        host === "A"
      ) {
        await pendingA.promise;
      }
      if (scenario === "dev-active-host-happy-path" && host === "A" && !pin && !policyPinFailedOnce) {
        policyPinFailedOnce = true;
        throw new Error("Admin PIN required");
      }
      return { requireApproval: nextVal };
    },
    approveAuthDevice: async (deviceId: string) => {
      if (host === "A") counts.approveA += 1;
      if (scenario === "dev-approve-pin-leak-host-switch" && host === "A") {
        await pendingA.promise;
      }
      if (scenario === "dev-double-tap-guards" && host === "A") {
        await pendingA2.promise;
      }
      return makeDevice({ id: deviceId, deviceName: `Approved ${host}`, status: "active" });
    },
    revokeAuthDevice: async (deviceId: string) => {
      if (host === "A") counts.revokeA += 1;
      if (scenario === "dev-revoke-stale-403-host-switch" && host === "A") {
        await pendingA.promise;
        throw new Error("Admin PIN required");
      }
      if (scenario === "dev-double-tap-guards" && host === "A") {
        await pendingA3.promise;
      }
      return makeDevice({ id: deviceId, deviceName: `Revoked ${host}`, status: "revoked" });
    },
    listProviders: async () => {
      if (host === "A") counts.listProvidersA += 1;
      if (scenario === "bot-refresh-providers-host-switch-and-double-tap" && host === "A") {
        await pendingA.promise;
      }
      return [
        {
          id: "openai",
          displayName: `OpenAI ${host}`,
          models: [`gpt-live-${host}`],
          modelSource: "live",
        } as ProviderAvailability,
      ];
    },
    updateAgent: async () => {
      if (host === "A") counts.updateAgentA += 1;
      if (scenario === "bot-save-config-pin-leak-host-switch" && host === "A") {
        await pendingA.promise;
      }
      if (scenario === "bot-save-config-403-agent-switch-and-double-tap" && host === "A") {
        await pendingA.promise;
        throw new Error("403 ADMIN_PIN_REQUIRED");
      }
      return { ok: true };
    },
  };
}

const strings = {
  settingsDevicesEyebrow: "Authorized Devices",
  settingsRequireNewDeviceApproval: "Require Device Approval",
  settingsRequireNewDeviceSub: "Approve new pairings",
  settingsPolicyAdminPinPlaceholder: "Policy Admin PIN",
  settingsApplyPolicy: "Apply Policy",
  settingsConfirmAdminPinBtn: "Confirm PIN",
  settingsLoadingDevices: "Loading devices...",
  settingsNoDeviceSessions: "No device sessions",
  settingsStatusPending: "Pending",
  settingsStatusRevoked: "Revoked",
  settingsStatusActive: "Active",
  settingsCurrentDeviceSuffix: " (this device)",
  settingsApprove: "Approve",
  settingsRevoke: "Revoke",
  settingsSignOutDevice: "Sign Out",
  settingsPolicyEnabled: "Policy enabled",
  settingsPolicyDisabled: "Policy disabled",
  settingsPolicyFailed: "Policy failed",
  settingsPolicyNeedPin: "Policy needs PIN",
  settingsDeviceLoadFailed: "Device load failed",
  settingsDeviceApproveFailed: "Approve failed",
  settingsDeviceRevokeFailed: "Revoke failed",
  settingsDeviceNeedPin: "Device needs PIN",
  settingsBotStyleEyebrow: "Bot Style",
  settingsNoAgents: "No agents",
  settingsProviderLiveTag: "live",
  settingsProviderCatalogTag: "catalog",
  settingsRefreshModelsFailed: "Refresh models failed",
  settingsRefreshing: "Refreshing...",
  settingsRefreshLive: "Refresh Live",
  settingsCustomModelIdPlaceholder: "Custom model ID",
  settingsSystemPromptPlaceholder: "System prompt...",
  settingsPrivilegedAgentPinPrompt: "Enter PIN for privileged agent",
  settingsFullAccessPromptNeedPin: "Full access prompt needs PIN",
  settingsPrivilegedProviderNeedPin: "Privileged provider needs PIN",
  settingsAgentPinRequired403: "Agent PIN required 403",
  settingsAgentConfigFailed: "Agent config failed",
  settingsShapeUpdateFailed: "Shape update failed",
  settingsColorUpdateFailed: "Color update failed",
  settingsSelectAgentFirstForColor: "Select agent first",
  settingsSaveWithPin: "Save With PIN",
  settingsSaveModelPromptBtn: "Save Model & Prompt",
  settingsVoiceEyebrow: "Voice",
  settingsVoiceAutoSpeakTitle: "Auto Speak",
  settingsVoiceAutoSpeakSub: "Speak replies",
  settingsVoiceWakeTitle: "Wake Word",
  settingsVoiceWakeSub: "Listen for wake word",
  settingsVoiceCoordinatorTitle: "Coordinator",
  settingsVoiceCoordinatorSub: "Voice coordinator",
  settingsVoiceCoordinatorAuto: "Auto",
  settingsTranscriptionEyebrow: "Transcription",
  settingsSpeechEngineTitle: "Speech Engine",
  settingsSpeechEngineSub: "Choose TTS",
  settingsSpeechLocalVpsLabel: "Local VPS",
  settingsSpeechLocalLabel: "Local",
  settingsSpeechCloudLabel: "Cloud",
  settingsSpeechVoiceIdTitle: "Voice ID",
  settingsSpeechVoiceEnTitle: "Voice EN",
  settingsSpeechSpeedTitle: "Speed",
  settingsPrimaryTranscriptionTitle: "Dictation",
  settingsPrimaryTranscriptionSub: "STT engine",
  settingsWaveformTitle: "Waveform",
  settingsWaveformSub: "Visualizer",
  settingsVoicePreviewTitle: "Voice Preview",
  settingsVoicePreviewBadge: "Preview Wave",
  settingsAppPinSaveFailed: "Save failed",
  active: "Active",
  inactive: "Inactive",
  refresh: "Refresh",
  saving: "Saving...",
  cancel: "Cancel",
} as unknown as import("../src/i18n").SapBotMobileStrings;

const palette = {
  emerald: "#10B981",
  amber: "#F59E0B",
  danger: "#EF4444",
  text: "#F9FAFB",
  textSubtle: "#6B7280",
} as unknown as import("../src/theme").HorizonPalette;

const styles = new Proxy(
  { card: cardMarker },
  { get: (target, prop) => (prop === "card" ? target.card : {}) },
) as unknown as import("../src/styles/settingsStyles").SettingsStyles;

const voiceStyles = new Proxy(
  {},
  { get: () => ({}) },
) as unknown as import("../src/styles/settingsStyles").SettingsStyles;

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key;

function findButton(fragment: string, index = 0): RecordedPressable {
  const matches = recorded.pressables.filter(
    (p) => p.label.includes(fragment) || p.accessibilityLabel.includes(fragment),
  );
  const found = matches[index];
  if (!found) {
    throw new Error(
      `Button not found: ${fragment}[${index}]; available=${recorded.pressables.map((p) => `${p.label}[${p.accessibilityLabel}]`).join(" | ")}`,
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

function findInput(placeholderFragment: string): RecordedInput {
  const found = recorded.inputs.find((i) => i.placeholder.includes(placeholderFragment));
  if (!found) {
    throw new Error(
      `Input not found: ${placeholderFragment}; available=${recorded.inputs.map((i) => i.placeholder).join(" | ")}`,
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
  const { View } = await import("react-native");
  const { DeviceApprovalSection } = await import("../src/components/settings/DeviceApprovalSection");
  const { BotStyleConfigSection, VoiceHandsFreeSection } = await import(
    "../src/components/settings/VoiceModelSection"
  );

  const clientA = makeClient("A");
  const clientB = makeClient("B");

  let activeHost: "A" | "B" = "A";
  const pinWritesByHost: Record<string, string[]> = { A: [], B: [] };
  const noticeWritesByHost: Record<string, Array<string | null>> = { A: [], B: [] };
  const deviceWritesByHost: Record<string, AuthDeviceSession[][]> = { A: [], B: [] };
  const policyWritesByHost: Record<string, boolean[]> = { A: [], B: [] };
  const providerWritesByHost: Record<string, ProviderAvailability[][]> = { A: [], B: [] };
  const refreshAgentCallsByHost: Record<string, number> = { A: 0, B: 0 };

  let currentDevices: AuthDeviceSession[] = [];
  let currentRequireApproval: boolean | null = false;
  let currentPin = "";
  let currentNotice: string | null = null;

  const renderDevSec = (
    host: "A" | "B",
    overrides?: {
      devices?: AuthDeviceSession[];
      requireApproval?: boolean;
      pin?: string;
    },
  ) => {
    activeHost = host;
    if (overrides?.devices !== undefined) currentDevices = overrides.devices;
    if (overrides?.requireApproval !== undefined) currentRequireApproval = overrides.requireApproval;
    if (overrides?.pin !== undefined) currentPin = overrides.pin;
    const client = (host === "A"
      ? clientA
      : clientB) as unknown as import("../src/client").SapBotMobileClient;
    act(() => {
      root.render(
        <View style={rootMarker as never}>
          <DeviceApprovalSection
            client={client}
            authDevices={currentDevices}
            requireDeviceApproval={currentRequireApproval}
            devicesLoaded={true}
            devicesNotice={currentNotice}
            sessionAdminPin={currentPin}
            palette={palette}
            strings={strings}
            styles={styles}
            t={t as unknown as import("../src/i18n").MobileTranslator}
            onSetAuthDevices={(updater) => {
              const next = typeof updater === "function" ? updater(currentDevices) : updater;
              currentDevices = next;
              deviceWritesByHost[activeHost]?.push(next);
            }}
            onSetRequireDeviceApproval={(next) => {
              currentRequireApproval = next;
              policyWritesByHost[activeHost]?.push(next);
            }}
            onSetDevicesNotice={(n) => {
              currentNotice = n;
              noticeWritesByHost[activeHost]?.push(n);
            }}
            onSetSessionAdminPin={(p) => {
              currentPin = p;
              pinWritesByHost[activeHost]?.push(p);
            }}
            onUnpair={async () => true}
          />
        </View>,
      );
    });
  };

  let currentAgents: Agent[] = [];
  let currentProviders: ProviderAvailability[] = [
    {
      id: "openai",
      displayName: "OpenAI",
      models: ["gpt-4o"],
      modelSource: "catalog",
    } as ProviderAvailability,
  ];
  let currentPersonal: PersonalSettings = {
    defaultBotShape: "bulat",
    voiceAssistantEnabled: true,
    voiceAutoSpeak: true,
    voiceWakeWordEnabled: false,
    speechModel: "supertonic-local",
    speechVoiceId: "Damayanti",
    speechVoiceEn: "Samantha",
    speechSpeed: 1,
    dictationModel: "whisper-turbo",
  } as PersonalSettings;

  const renderBotSec = (
    host: "A" | "B",
    overrides?: {
      agents?: Agent[];
      providers?: ProviderAvailability[];
      pin?: string;
      adminPinConfigured?: boolean;
      onUpdatePersonal?: (patch: Partial<PersonalSettings>) => Promise<PersonalSettings | null>;
    },
  ) => {
    activeHost = host;
    if (overrides?.agents !== undefined) currentAgents = overrides.agents;
    if (overrides?.providers !== undefined) currentProviders = overrides.providers;
    if (overrides?.pin !== undefined) currentPin = overrides.pin;
    const client = (host === "A"
      ? clientA
      : clientB) as unknown as import("../src/client").SapBotMobileClient;
    act(() => {
      root.render(
        <View style={rootMarker as never}>
          <BotStyleConfigSection
            client={client}
            agents={currentAgents}
            providers={currentProviders}
            personalSettings={currentPersonal}
            adminPinConfigured={overrides?.adminPinConfigured ?? true}
            sessionAdminPin={currentPin}
            botStyleNotice={currentNotice}
            palette={palette}
            strings={strings}
            styles={styles}
            t={t as unknown as import("../src/i18n").MobileTranslator}
            onSetProviders={(p) => {
              currentProviders = p;
              providerWritesByHost[activeHost]?.push(p);
            }}
            onSetBotStyleNotice={(n) => {
              currentNotice = n;
              noticeWritesByHost[activeHost]?.push(n);
            }}
            onSetSessionAdminPin={(p) => {
              currentPin = p;
              pinWritesByHost[activeHost]?.push(p);
            }}
            onUpdatePersonalSettings={
              overrides?.onUpdatePersonal ??
              (async (patch) => {
                currentPersonal = { ...currentPersonal, ...patch };
                return currentPersonal;
              })
            }
            onRefreshAgents={async () => {
              refreshAgentCallsByHost[activeHost] = (refreshAgentCallsByHost[activeHost] ?? 0) + 1;
            }}
          />
        </View>,
      );
    });
  };

  // --- DeviceApprovalSection scenarios ---
  if (scenario === "dev-host-switch-reset") {
    renderDevSec("A", { devices: [], requireApproval: false, pin: "" });
    await flush();
    act(() => findSwitch("Require Device Approval").onPress?.());
    await flush();
    const hasPinPromptOnA = recorded.inputs.some((i) => i.placeholder.includes("Policy Admin PIN"));
    renderDevSec("B", { devices: [], requireApproval: false, pin: "" });
    await flush();
    console.log(
      JSON.stringify({
        hasPinPromptOnA,
        hasPinPromptOnB: recorded.inputs.some((i) => i.placeholder.includes("Policy Admin PIN")),
      }),
    );
    return;
  }

  if (scenario === "dev-refresh-stale-host-switch") {
    renderDevSec("A", { devices: [], requireApproval: false });
    await flush();
    act(() => findButton("Refresh").onPress?.());
    renderDevSec("B", {
      devices: [makeDevice({ id: "dev-b", deviceName: "Device B", status: "active" })],
      requireApproval: false,
    });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        deviceWritesOnB: deviceWritesByHost.B,
        policyWritesOnB: policyWritesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "dev-refresh-out-of-order") {
    renderDevSec("A", { devices: [], requireApproval: true });
    await flush();
    act(() => findButton("Refresh").onPress?.());
    act(() => findButton("Refresh").onPress?.());
    pendingRefresh2.resolve();
    await flush();
    pendingRefresh1.resolve();
    await flush();
    console.log(
      JSON.stringify({
        finalDeviceNames: currentDevices.map((d) => d.deviceName),
        finalRequireApproval: currentRequireApproval,
      }),
    );
    return;
  }

  if (scenario === "dev-policy-pin-leak-host-switch") {
    renderDevSec("A", { devices: [], requireApproval: false, pin: "PIN-A" });
    await flush();
    act(() => findSwitch("Require Device Approval").onPress?.());
    renderDevSec("B", { devices: [], requireApproval: false, pin: "PIN-B" });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        pinWritesOnB: pinWritesByHost.B,
        policyWritesOnB: policyWritesByHost.B,
        noticeWritesOnB: noticeWritesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "dev-approve-pin-leak-host-switch") {
    renderDevSec("A", {
      devices: [makeDevice({ id: "dev-shared", deviceName: "Shared A", status: "pending" })],
      requireApproval: true,
      pin: "PIN-A",
    });
    await flush();
    act(() => findButton("Approve").onPress?.());
    renderDevSec("B", {
      devices: [makeDevice({ id: "dev-shared", deviceName: "Shared B", status: "pending" })],
      requireApproval: true,
      pin: "PIN-B",
    });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        pinWritesOnB: pinWritesByHost.B,
        hostBDeviceStatus: currentDevices[0]?.status ?? null,
        noticeWritesOnB: noticeWritesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "dev-revoke-stale-403-host-switch") {
    renderDevSec("A", {
      devices: [makeDevice({ id: "dev-a", deviceName: "Phone A", status: "active" })],
      requireApproval: true,
      pin: "",
    });
    await flush();
    act(() => findButton("Revoke").onPress?.());
    renderDevSec("B", {
      devices: [makeDevice({ id: "dev-b", deviceName: "Phone B", status: "active" })],
      requireApproval: true,
      pin: "",
    });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        hasPinPromptOnB: recorded.inputs.some((i) => i.placeholder.includes("Policy Admin PIN")),
        noticeWritesOnB: noticeWritesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "dev-double-tap-guards") {
    renderDevSec("A", {
      devices: [
        makeDevice({ id: "dev-1", deviceName: "Pending Phone", status: "pending" }),
        makeDevice({ id: "dev-2", deviceName: "Active Phone", status: "active" }),
      ],
      requireApproval: false,
      pin: "PIN-A",
    });
    await flush();
    const policySw = findSwitch("Require Device Approval");
    act(() => {
      policySw.onPress?.();
      policySw.onPress?.();
    });
    pendingA.resolve();
    await flush();

    const approveBtn = findButton("Approve");
    act(() => {
      approveBtn.onPress?.();
      approveBtn.onPress?.();
    });
    pendingA2.resolve();
    await flush();

    const revokeBtn = findButton("Revoke", 1);
    act(() => {
      revokeBtn.onPress?.();
      revokeBtn.onPress?.();
    });
    pendingA3.resolve();
    await flush();

    console.log(
      JSON.stringify({
        policyCallsOnA: counts.policyA,
        approveCallsOnA: counts.approveA,
        revokeCallsOnA: counts.revokeA,
      }),
    );
    return;
  }

  if (scenario === "dev-active-host-happy-path") {
    renderDevSec("A", { devices: [], requireApproval: false, pin: "" });
    await flush();
    act(() => findButton("Refresh").onPress?.());
    await flush();
    renderDevSec("A");
    await flush();
    const refreshed = currentDevices.length === 2;

    act(() => findSwitch("Require Device Approval").onPress?.());
    await flush();
    renderDevSec("A", { pin: "PIN-A" });
    await flush();
    act(() => findButton("Apply Policy").onPress?.());
    await flush();
    const policyEnabledAfterPin = currentRequireApproval === true;

    renderDevSec("A");
    await flush();
    act(() => findButton("Approve").onPress?.());
    await flush();
    const deviceApproved = currentDevices.some((d) => d.id === "dev-A-pending" && d.status === "active");

    renderDevSec("A");
    await flush();
    act(() => findButton("Revoke", 1).onPress?.());
    await flush();
    const deviceRevoked = currentDevices.some((d) => d.id === "dev-A-active" && d.status === "revoked");

    console.log(
      JSON.stringify({
        refreshed,
        policyEnabledAfterPin,
        deviceApproved,
        deviceRevoked,
      }),
    );
    return;
  }

  // --- BotStyleConfigSection & VoiceHandsFreeSection scenarios ---
  if (scenario === "bot-host-switch-reset") {
    renderBotSec("A", {
      agents: [makeAgent({ id: "ag-1", name: "Agent A", systemPrompt: "Prompt A" })],
      pin: "",
      adminPinConfigured: true,
    });
    await flush();
    act(() => findInput("settingsSearchModelPlaceholder").onChangeText?.("gpt-search-A"));
    act(() => findInput("settingsSystemPromptLabel").onChangeText?.("Edited Prompt A"));
    act(() => findButton("Save Model & Prompt").onPress?.());
    await flush();
    const hasPinPromptOnA = recorded.inputs.some((i) => i.placeholder.includes("Policy Admin PIN"));

    renderBotSec("B", {
      agents: [makeAgent({ id: "ag-b", name: "Agent B", systemPrompt: "Prompt B" })],
      pin: "",
      adminPinConfigured: true,
    });
    await flush();
    console.log(
      JSON.stringify({
        hasPinPromptOnA,
        hasPinPromptOnB: recorded.inputs.some((i) => i.placeholder.includes("Policy Admin PIN")),
        modelQueryOnB: findInput("settingsSearchModelPlaceholder").value,
        promptDraftOnB: findInput("settingsSystemPromptLabel").value,
      }),
    );
    return;
  }

  if (scenario === "bot-refresh-providers-host-switch-and-double-tap") {
    renderBotSec("A", {
      agents: [makeAgent({ id: "ag-a", name: "Agent A" })],
    });
    await flush();
    const refreshBtn = findButton("Refresh Live");
    act(() => {
      refreshBtn.onPress?.();
      refreshBtn.onPress?.();
    });
    renderBotSec("B", {
      agents: [makeAgent({ id: "ag-b", name: "Agent B" })],
    });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        listProvidersCallsOnA: counts.listProvidersA,
        providerWritesOnB: providerWritesByHost.B,
        noticeWritesOnB: noticeWritesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "bot-save-config-pin-leak-host-switch") {
    renderBotSec("A", {
      agents: [makeAgent({ id: "ag-a", name: "Agent A", systemPrompt: "Old A" })],
      pin: "PIN-A",
      adminPinConfigured: true,
    });
    await flush();
    act(() => findInput("settingsSystemPromptLabel").onChangeText?.("Updated A"));
    act(() => findButton("Save Model & Prompt").onPress?.());

    renderBotSec("B", {
      agents: [makeAgent({ id: "ag-b", name: "Agent B", systemPrompt: "Old B" })],
      pin: "PIN-B",
      adminPinConfigured: true,
    });
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        pinWritesOnB: pinWritesByHost.B,
        refreshAgentCallsOnB: refreshAgentCallsByHost.B,
        noticeWritesOnB: noticeWritesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "bot-save-config-403-agent-switch-and-double-tap") {
    renderBotSec("A", {
      agents: [
        makeAgent({ id: "ag-1", name: "Agent One", systemPrompt: "Prompt 1" }),
        makeAgent({ id: "ag-2", name: "Agent Two", systemPrompt: "Prompt 2" }),
      ],
      pin: "PIN-A",
      adminPinConfigured: true,
    });
    await flush();
    act(() => findInput("settingsSystemPromptLabel").onChangeText?.("Edited 1"));
    const saveBtn = findButton("Save Model & Prompt");
    act(() => {
      saveBtn.onPress?.();
      saveBtn.onPress?.();
    });
    // Switch to Agent Two on the same host while Agent One's save is in flight
    act(() => findButton("Agent Two").onPress?.());
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        updateAgentCallsOnA: counts.updateAgentA,
        hasPinPromptOnSecondAgent: recorded.inputs.some((i) => i.placeholder.includes("Policy Admin PIN")),
      }),
    );
    return;
  }

  if (scenario === "bot-shape-color-host-switch") {
    renderBotSec("A", {
      agents: [makeAgent({ id: "ag-a", name: "Agent A" })],
      onUpdatePersonal: () => pendingPersonalShape.promise,
    });
    await flush();
    act(() => findButton("Squircle").onPress?.());
    renderBotSec("B", {
      agents: [makeAgent({ id: "ag-b", name: "Agent B" })],
    });
    await flush();
    pendingPersonalShape.resolve(currentPersonal);
    await flush();
    console.log(
      JSON.stringify({
        updateAgentCallsOnA: counts.updateAgentA,
        refreshAgentCallsOnB: refreshAgentCallsByHost.B,
        noticeWritesOnB: noticeWritesByHost.B,
      }),
    );
    return;
  }

  if (scenario === "voice-out-of-order-error-and-host-switch") {
    let voiceCall = 0;
    const renderVoice = (host: "A" | "B") => {
      const client = (host === "A"
        ? clientA
        : clientB) as unknown as import("../src/client").SapBotMobileClient;
      act(() => {
        root.render(
          <View style={rootMarker as never}>
            <VoiceHandsFreeSection
              client={client}
              personalSettings={currentPersonal}
              agents={[]}
              palette={palette}
              strings={strings}
              styles={voiceStyles}
              onUpdatePersonalSettings={async () => {
                voiceCall += 1;
                if (voiceCall === 1) return await pendingVoice1.promise;
                if (voiceCall === 2) return await pendingVoice2.promise;
                return await pendingA.promise.then(() => {
                  throw new Error("Host A stale voice error");
                });
              }}
            />
          </View>,
        );
      });
    };

    renderVoice("A");
    await flush();
    act(() => findSwitch("Auto Speak").onPress?.());
    act(() => findSwitch("Wake Word").onPress?.());
    // Request #2 succeeds first, then Request #1 fails late
    pendingVoice2.resolve(currentPersonal);
    await flush();
    pendingVoice1.reject(new Error("Stale voice failure #1"));
    await flush();
    const hasErrorAfterOutOfOrderSuccess = recorded.texts.some((txt) =>
      txt.includes("Stale voice failure #1"),
    );

    // Start request #3 on Host A, switch to Host B, then reject #3
    act(() => findSwitch("Auto Speak").onPress?.());
    renderVoice("B");
    await flush();
    pendingA.resolve();
    await flush();
    const hasErrorAfterHostSwitch = recorded.texts.some((txt) => txt.includes("Host A stale voice error"));

    console.log(
      JSON.stringify({
        hasErrorAfterOutOfOrderSuccess,
        hasErrorAfterHostSwitch,
      }),
    );
    return;
  }

  if (scenario === "bot-and-voice-active-host-happy-path") {
    renderBotSec("A", {
      agents: [makeAgent({ id: "ag-a", name: "Agent A", systemPrompt: "Initial" })],
      pin: "PIN-A",
      adminPinConfigured: true,
    });
    await flush();
    act(() => findButton("Refresh Live").onPress?.());
    await flush();
    const providersRefreshed = currentProviders.some((p) => p.modelSource === "live");

    act(() => findButton("Squircle").onPress?.());
    await flush();
    const shapeUpdated = currentPersonal.defaultBotShape === "squircle" && counts.updateAgentA === 1;

    act(() => findButton("settingsBotColorA11y").onPress?.());
    await flush();
    const colorUpdated = counts.updateAgentA === 2;

    act(() => findInput("settingsSystemPromptLabel").onChangeText?.("Updated Prompt"));
    act(() => findButton("Save Model & Prompt").onPress?.());
    await flush();
    const configSaved = counts.updateAgentA === 3;

    let voicePatched = false;
    act(() => {
      root.render(
        <View style={rootMarker as never}>
          <VoiceHandsFreeSection
            client={clientA as unknown as import("../src/client").SapBotMobileClient}
            personalSettings={currentPersonal}
            agents={[]}
            palette={palette}
            strings={strings}
            styles={voiceStyles}
            onUpdatePersonalSettings={async (patch) => {
              voicePatched = patch.voiceWakeWordEnabled === true;
              return { ...currentPersonal, ...patch };
            }}
          />
        </View>,
      );
    });
    await flush();
    act(() => findSwitch("Wake Word").onPress?.());
    await flush();
    act(() => findButton("Preview Wave").onPress?.());
    await flush();

    console.log(
      JSON.stringify({
        providersRefreshed,
        shapeUpdated,
        colorUpdated,
        configSaved,
        voicePatched,
        wavePreviewActivated: recorded.spectralRendered,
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
