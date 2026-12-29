// Run in a separate Bun process so native module mocks never affect other tests.
import { mock } from "bun:test";
import { act, type PropsWithChildren, type ReactElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
const noop = () => {};
const empty = () => null;
const local = (relPath: string, exports: object) =>
  mock.module(`${import.meta.dir}/../src/${relPath}`, () => exports);

let backListener: (() => boolean) | null = null;
const platformOs: "ios" | "android" = scenario === "android-back" ? "android" : "ios";
let currentLanguage: "en" | "id" = scenario === "id-labels" ? "id" : "en";
let lockedState = false;
const adminPinConfiguredState: boolean = scenario !== "admin-pin-banner";
const estopEngagedState: boolean = scenario === "estop-summary";
let scrollCalls = 0;
let rerenderHarness: (() => void) | null = null;

const renderedSections: Array<{ name: string; sectionMode?: string; openPinEditorSignal?: number }> = [];
const pressableMap = new Map<string, () => void>();
let searchInputOnChange: ((value: string) => void) | null = null;
let searchInputValue = "";
const visibleTexts: string[] = [];

const ownerDocument = { nodeType: 9, addEventListener: noop };
const container = { nodeType: 1, tagName: "DIV", ownerDocument, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});

function collectText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return collectText((node as ReactElement<{ children?: ReactNode }>).props.children);
  }
  return "";
}

mock.module("react-native", () => ({
  View: ({ children }: PropsWithChildren) => children ?? null,
  Text: ({ children }: PropsWithChildren) => {
    const text = collectText(children);
    if (text) visibleTexts.push(text);
    return null;
  },
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
  }: {
    value?: string;
    onChangeText?: (val: string) => void;
    accessibilityLabel?: string;
  }) => {
    if (accessibilityLabel === "Search settings" || accessibilityLabel === "Cari pengaturan") {
      searchInputValue = value ?? "";
      searchInputOnChange = onChangeText ?? null;
    }
    return null;
  },
  ScrollView: ({
    children,
    ref,
  }: PropsWithChildren<{ ref?: { current: { scrollTo: () => void } | null } }>) => {
    if (ref && typeof ref === "object") {
      ref.current = {
        scrollTo: () => {
          scrollCalls += 1;
        },
      };
    }
    return children ?? null;
  },
  ActivityIndicator: empty,
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  BackHandler: {
    addEventListener: (_event: string, fn: () => boolean) => {
      backListener = fn;
      return {
        remove: () => {
          if (backListener === fn) backListener = null;
        },
      };
    },
  },
  Platform: {
    get OS() {
      return platformOs;
    },
  },
  AppState: { addEventListener: () => ({ remove: noop }) },
}));

mock.module("expo-linking", () => ({
  getInitialURL: async () => null,
  addEventListener: () => ({ remove: noop }),
}));
mock.module("expo-router", () => ({
  router: { push: noop, replace: noop },
  Redirect: empty,
  Stack: { Screen: empty },
}));

local("i18n.ts", {
  useI18n: () => ({
    language: currentLanguage,
    setLanguage: async (lang: "en" | "id") => {
      currentLanguage = lang;
    },
    strings: {
      screenSettingsTitle: currentLanguage === "en" ? "Settings" : "Pengaturan",
      settingsConnectedEncrypted: "Connected",
      connecting: "Connecting...",
      disconnected: "Disconnected",
      settingsUnpairBtn: "Unpair Host",
      settingsUnpairingBtn: "Unpairing...",
      retry: "Retry",
      settingsPartialLoadError: "Partial load error",
      settingsDeviceLoadFailed: "Device load failed",
    },
    t: (key: string) => key,
  }),
});

local("theme.ts", {
  useHorizonPalette: () => ({
    mode: "dark",
    text: "#F4F4F5",
    textMuted: "#93959D",
    textSubtle: "#868891",
    accent: "#F4F5F7",
    emerald: "#2CE58B",
    amber: "#FF9829",
    danger: "#FF5468",
  }),
  useMobileThemePreference: () => "dark",
  setMobileThemePreference: noop,
});

local("styles/settingsStyles.ts", { createSettingsStyles: () => ({}) });
local("components/AppPinLockGate.tsx", {
  useAppPinLock: () => ({
    pinEnabled: true,
    locked: lockedState,
    refreshPinStatus: async () => {},
    lockNow: noop,
  }),
});
local("components/MobileIcons.tsx", { MobileIcon: empty });
local("components/MobileMotion.tsx", {
  MotionEntrance: ({ children }: PropsWithChildren) => children ?? null,
  MotionPressable: ({
    accessibilityLabel,
    onPress,
    children,
  }: PropsWithChildren<{ accessibilityLabel?: string; onPress?: () => void }>) => {
    const label = accessibilityLabel || collectText(children);
    if (label && onPress) {
      pressableMap.set(label, onPress);
    }
    return children ?? null;
  },
});
local("components/MobileShell.tsx", {
  HorizonShell: ({ children }: PropsWithChildren) => {
    renderedSections.length = 0;
    pressableMap.clear();
    visibleTexts.length = 0;
    return children ?? null;
  },
});

const sectionStub = (name: string) => (props: { sectionMode?: string; openPinEditorSignal?: number }) => {
  renderedSections.push({
    name,
    sectionMode: props.sectionMode,
    openPinEditorSignal: props.openPinEditorSignal,
  });
  return null;
};

local("components/settings/HostConnectionsSection.tsx", {
  confirmUnpairAction: noop,
  HostConnectionsSection: sectionStub("HostConnectionsSection"),
});
local("components/settings/DeviceApprovalSection.tsx", {
  DeviceApprovalSection: sectionStub("DeviceApprovalSection"),
});
local("components/settings/PinSecuritySection.tsx", {
  AppSecuritySection: sectionStub("AppSecuritySection"),
  HostTelemetryPolicySection: sectionStub("HostTelemetryPolicySection"),
});
local("components/settings/VoiceModelSection.tsx", {
  BotStyleConfigSection: sectionStub("BotStyleConfigSection"),
  VoiceHandsFreeSection: sectionStub("VoiceHandsFreeSection"),
});
local("components/settings/ProvidersVaultSection.tsx", {
  ProvidersVaultSection: sectionStub("ProvidersVaultSection"),
});
local("components/settings/UsageSummarySection.tsx", {
  UsageSummarySection: sectionStub("UsageSummarySection"),
});
local("components/settings/McpConnectorsSection.tsx", {
  McpConnectorsSection: sectionStub("McpConnectorsSection"),
});
local("components/settings/BridgesWebhooksSection.tsx", {
  BridgesWebhooksSection: sectionStub("BridgesWebhooksSection"),
});
local("components/settings/EstopAndMeetingsSection.tsx", {
  EstopAndMeetingsSection: sectionStub("EstopAndMeetingsSection"),
});
local("components/settings/AuditLogSection.tsx", {
  AuditLogSection: sectionStub("AuditLogSection"),
});
local("components/settings/ReadinessDiagnosticsCard.tsx", {
  ReadinessDiagnosticsCard: sectionStub("ReadinessDiagnosticsCard"),
});

const hostA = {
  id: "A",
  environmentId: "env-A",
  name: "Mac Studio",
  url: "https://a.invalid",
  mode: "local" as const,
};
const hostB = {
  id: "B",
  environmentId: "env-B",
  name: "VPS Prod",
  url: "https://b.invalid",
  mode: "vps" as const,
};
const hosts = [hostA, hostB];
let activeHost: typeof hostA | typeof hostB = hostA;

class FakeClient {
  id: string;
  constructor(id: string) {
    this.id = id;
  }
  getSystemMetrics = async () => ({
    cpuCores: 8,
    loadAvg1m: 1.25,
    usedMemoryPercent: 42,
    totalMemoryGb: 16,
    freeMemoryGb: 9.2,
  });
  getUsageSummary = async () => ({
    totalTokens: 12_500,
    totalCostUsd: 0.25,
    totalTurns: 9,
  });
  getServerSettings = async () => ({ securityComfortLevel: "comfortable" });
  getAdminPinStatus = async () => ({ configured: adminPinConfiguredState });
  listProviders = async () => [
    {
      id: "openai",
      displayName: "OpenAI",
      configured: true,
      available: true,
      models: ["gpt-5"],
      transport: "openai-api",
      binaryPath: null,
      version: null,
      note: null,
    },
    {
      id: "anthropic",
      displayName: "Anthropic",
      configured: false,
      available: false,
      models: [],
      transport: "anthropic-api",
      binaryPath: null,
      version: null,
      note: null,
    },
  ];
  listAuthDevices = async () => ({
    devices: [{ id: "dev-1", status: "pending" }],
    requireApproval: true,
  });
}

let activeClient = new FakeClient("A");
const stablePersonalSettings = { voiceWakeWordEnabled: true };
const stableRefreshPersonalSettings = async () => stablePersonalSettings;
const stableUpdatePersonalSettings = async () => null;
const stableEngageEmergencyStop = async () => null;
const stableReleaseEmergencyStop = async () => null;
const stableRefreshAgents = async () => {};
const stableRemoveHost = async () => true;
const stableUpdateHostRoutes = async () => null;
const stableUnpair = async () => true;
const stableSubscribeEvents = () => noop;
const stableSwitchHost = async (id: string) => {
  const next = hosts.find((h) => h.id === id);
  if (!next) return false;
  activeHost = next;
  activeClient = new FakeClient(next.id);
  rerenderHarness?.();
  return true;
};

local("context/HostContext.tsx", {
  useHost: () => ({
    booting: false,
    host: activeHost,
    hosts,
    hostPlatform: activeHost.mode === "vps" ? "linux" : "darwin",
    hostVersion: "0.11.0",
    hostVersionWarning: null,
    client: activeClient,
    agents: [],
    estopStatus: estopEngagedState ? { engaged: true, reason: "Drill" } : { engaged: false },
    engageEmergencyStop: stableEngageEmergencyStop,
    releaseEmergencyStop: stableReleaseEmergencyStop,
    refreshAgents: stableRefreshAgents,
    connectionState: "connected" as const,
    lastRouteSwitchNote: null,
    sessionAdminPin: "",
    setSessionAdminPin: noop,
    personalSettings: stablePersonalSettings,
    refreshPersonalSettings: stableRefreshPersonalSettings,
    updatePersonalSettings: stableUpdatePersonalSettings,
    switchHost: stableSwitchHost,
    removeHost: stableRemoveHost,
    updateHostRoutes: stableUpdateHostRoutes,
    unpair: stableUnpair,
    subscribeEvents: stableSubscribeEvents,
  }),
});

local("pairing.ts", {
  getPairedHostKey: (host: { id: string }) => host.id,
});

const { default: SettingsScreen } = await import("../app/settings");

function Harness() {
  return <SettingsScreen />;
}

const root = createRoot(container);
const renderHarness = async () => {
  await act(async () => {
    root.render(<Harness />);
  });
};
rerenderHarness = () => {
  void renderHarness();
};

const snapshot = () => ({
  sections: [...renderedSections],
  texts: [...visibleTexts],
  searchValue: searchInputValue,
  pressables: [...pressableMap.keys()],
  scrollCalls,
});

await renderHarness();

if (scenario === "category-navigation") {
  const initial = snapshot();
  const categories = [
    "Host & Devices",
    "Security & PIN",
    "Appearance & Voice",
    "AI Providers & Vault",
    "Connectors, MCP & Bridges",
    "Meetings & Audit Log",
  ];
  const visited: Record<string, { sections: typeof renderedSections; hasBack: boolean }> = {};
  for (const label of categories) {
    const press = pressableMap.get(label);
    if (!press) throw new Error(`Missing category button: ${label}`);
    await act(async () => press());
    visited[label] = {
      sections: [...renderedSections],
      hasBack: pressableMap.has("Back to Settings") && visibleTexts.includes("← Settings"),
    };
    const back = pressableMap.get("Back to Settings");
    if (!back) throw new Error(`Missing Back button in ${label}`);
    await act(async () => back());
  }
  const returned = snapshot();
  console.log(JSON.stringify({ initial, visited, returned }));
} else if (scenario === "search-filter") {
  await act(async () => searchInputOnChange?.("whatsapp"));
  const whatsappMatch = snapshot();
  await act(async () => searchInputOnChange?.("xyznonexistent"));
  const emptyMatch = snapshot();
  const clearBtn = pressableMap.get("Clear search");
  if (!clearBtn) throw new Error("Missing Clear search button on empty state");
  await act(async () => clearBtn());
  const cleared = snapshot();
  console.log(JSON.stringify({ whatsappMatch, emptyMatch, cleared }));
} else if (scenario === "admin-pin-banner") {
  const initial = snapshot();
  const cta = pressableMap.get("Set Admin PIN Now →");
  if (!cta) throw new Error("Missing Set Admin PIN Now → button");
  await act(async () => cta());
  const afterTap = snapshot();
  console.log(JSON.stringify({ initial, afterTap }));
} else if (scenario === "host-switch-reset") {
  await act(async () => searchInputOnChange?.("vault"));
  await act(async () => pressableMap.get("AI Providers & Vault")?.());
  const beforeSwitch = snapshot();
  activeHost = hostB;
  activeClient = new FakeClient("B");
  await renderHarness();
  const afterSwitch = snapshot();
  console.log(JSON.stringify({ beforeSwitch, afterSwitch }));
} else if (scenario === "app-lock-reset") {
  await act(async () => searchInputOnChange?.("estop"));
  await act(async () => pressableMap.get("Security & PIN")?.());
  const beforeLock = snapshot();
  lockedState = true;
  await renderHarness();
  const afterLock = snapshot();
  console.log(JSON.stringify({ beforeLock, afterLock }));
} else if (scenario === "android-back") {
  await act(async () => pressableMap.get("Security & PIN")?.());
  const insideCategory = snapshot();
  let consumed = false;
  await act(async () => {
    consumed = backListener?.() ?? false;
  });
  const afterBack = snapshot();
  console.log(JSON.stringify({ insideCategory, consumed, afterBack }));
} else if (scenario === "id-labels") {
  const rootId = snapshot();
  await act(async () => pressableMap.get("Keamanan & PIN")?.());
  const detailId = snapshot();
  console.log(JSON.stringify({ rootId, detailId }));
} else if (scenario === "estop-summary") {
  console.log(JSON.stringify(snapshot()));
}

await act(async () => root.unmount());
process.exit(0);
