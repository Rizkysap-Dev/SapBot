// Run in a separate Bun process so native module mocks never affect other tests.
import { mock } from "bun:test";
import { act, type PropsWithChildren } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1);
const noop = () => {};
const passthrough = ({ children }: PropsWithChildren) => children;
const empty = () => null;
const local = (path: string, exports: object) =>
  mock.module(`${import.meta.dir}/../src/${path}`, () => exports);

// React only runs the provider, screen and effects. Every native leaf renders null.
const ownerDocument = { nodeType: 9, addEventListener: noop };
const container = { nodeType: 1, tagName: "DIV", ownerDocument, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});
mock.module("react-native", () => ({
  View: passthrough,
  Text: empty,
  TextInput: empty,
  ScrollView: passthrough,
  ActivityIndicator: empty,
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  BackHandler: { addEventListener: () => ({ remove: noop }) },
  Platform: { OS: "ios" },
  AppState: { addEventListener: () => ({ remove: noop }) },
}));
mock.module("expo-linking", () => ({
  getInitialURL: async () => null,
  addEventListener: () => ({ remove: noop }),
}));
mock.module("expo-router", () => ({ router: {}, Redirect: empty, Stack: { Screen: empty } }));
local("i18n.ts", { useI18n: () => ({ language: "en", strings: {}, t: noop, setLanguage: noop }) });
local("theme.ts", {
  useHorizonPalette: () => ({}),
  useMobileThemePreference: () => "system",
  setMobileThemePreference: noop,
});
local("styles/settingsStyles.ts", { createSettingsStyles: () => ({}) });
local("components/AppPinLockGate.tsx", { useAppPinLock: () => ({}) });
local("components/MobileIcons.tsx", { MobileIcon: empty });
const pressHandlers = new Map<string, () => void>();
local("components/MobileMotion.tsx", {
  MotionEntrance: passthrough,
  MotionPressable: ({
    accessibilityLabel,
    onPress,
    children,
  }: PropsWithChildren<{ accessibilityLabel?: string; onPress?: () => void }>) => {
    if (accessibilityLabel && onPress) {
      pressHandlers.set(accessibilityLabel, onPress);
    }
    return children ?? null;
  },
});
local("components/MobileShell.tsx", { HorizonShell: passthrough });

const seen: Record<string, unknown> = {};
let reload: () => void;
for (const name of [
  "AuditLogSection",
  "BridgesWebhooksSection",
  "EstopAndMeetingsSection",
  "McpConnectorsSection",
  "ProvidersVaultSection",
  "ReadinessDiagnosticsCard",
]) {
  local(`components/settings/${name}.tsx`, { [name]: empty });
}
local("components/settings/VoiceModelSection.tsx", {
  BotStyleConfigSection: empty,
  VoiceHandsFreeSection: empty,
});
local("components/settings/HostConnectionsSection.tsx", {
  confirmUnpairAction: noop,
  HostConnectionsSection: (props) => {
    reload = props.onReloadAll;
    return null;
  },
});
local("components/settings/PinSecuritySection.tsx", {
  AppSecuritySection: empty,
  HostTelemetryPolicySection: ({ metrics }) => {
    seen.metrics = metrics?.id;
    return null;
  },
});
local("components/settings/DeviceApprovalSection.tsx", {
  DeviceApprovalSection: ({ authDevices, requireDeviceApproval }) => {
    seen.devices = authDevices[0]?.id;
    seen.policy = requireDeviceApproval;
    return null;
  },
});
local("components/settings/UsageSummarySection.tsx", {
  UsageSummarySection: ({ usage }) => {
    seen.usage = usage.id;
    return null;
  },
});

const pending = Promise.withResolvers<void>();
const hosts = ["A", "B"].map((id) => ({
  id,
  environmentId: `env-${id}`,
  name: id,
  url: `https://${id}.invalid`,
}));
let active = hosts[0];
const saved: string[] = [];
const removed: string[] = [];
local("pairing.ts", {
  listPairedHosts: async () => ({ hosts, activeHostId: active?.id }),
  getPairedHostKey: (host) => host.id,
  switchActivePairedHost: async (id) => {
    active = hosts.find((host) => host.id === id);
    return { ...active };
  },
  savePairedHost: async (host) => {
    saved.push(host.id);
    return host;
  },
  removePairedHost: async (id) => {
    removed.push(id);
    return { activeHost: null, hosts: [] };
  },
  normalizeRouteUrl: (url) => url,
  dedupeFallbackUrls: () => [],
  sanitizePairedHostConfig: (host) => host,
  clearPairedHost: noop,
});
local("pairingDiagnostics.ts", {
  assessHostCompatibility: () => ({ versionCompatible: true }),
  assertAllowedEndpointTransport: (url) => url,
});
local("security/pinLock.ts", {
  getBiometricUnlockAvailability: async () => ({}),
  hasBiometricRemoteAdminPin: async () => false,
  saveBiometricRemoteAdminPin: noop,
  clearBiometricRemoteAdminPin: async () => {},
  unlockBiometricRemoteAdminPin: noop,
});
const storage = new Map<string, string>();
local("storage.ts", {
  readStorageItemStrict: async (key: string) => storage.get(key) ?? null,
  writeStorageItem: async (key: string, value: string) => storage.set(key, value),
  deleteStorageItem: async (key: string) => storage.delete(key),
});
const checks: string[] = [];
const sends: string[] = [];
const probing = Promise.withResolvers<void>();
local("push/expoPush.ts", {
  subscribePushNotificationTaps: () => noop,
  registerMobileExpoPushToken: async () => ({}),
  unregisterMobileExpoPushToken: () => pending.promise,
});
local("routes.ts", { selectBestServerRoute: noop });

const sockets = new Map();
class Client {
  id: string;
  reads = 0;
  constructor(host: { id: string }) {
    this.id = host.id;
  }
  setAdminPinChallengeHandler = noop;
  getAdminUnlockStatus = async () => null;
  listAgents = async () => [];
  listInteractions = async () => [];
  listGovernanceDrafts = async () => [];
  getPersonalSettings = async () => ({});
  getUsageSummary = async () => ({ id: this.id });
  getServerSettings = async () => ({});
  getAdminPinStatus = async () => ({ configured: true });
  listProviders = async () => [];
  listNotifications = async () => ({ unreadCount: 0 });
  logoutSession = async () => {};
  getDescriptor = async () => ({ version: this.id });
  async getHostInfo() {
    checks.push(this.id);
    if (scenario === "outbox-switch" && this.id === "A") {
      probing.resolve();
      await pending.promise;
    }
    return {
      environmentId: scenario === "outbox-mismatch" ? "env-B" : `env-${this.id}`,
      messageOperationReceipts: true,
    };
  }
  async sendMessage(_agent, prompt, _thread, _paths, options) {
    sends.push(`${this.id}:${prompt}`);
    return { operationId: options.operationId };
  }
  async getEstopStatus() {
    if (this.id === "B") throw new Error("Offline");
    return { engaged: true };
  }
  connectWebSocket(event, state) {
    sockets.set(this.id, { event, state });
    return noop;
  }
  async getSystemMetrics() {
    const read = ++this.reads;
    if (this.id === "A" && read === 1 && (scenario === "metrics" || scenario === "reload"))
      await pending.promise;
    return { id: scenario === "reload" ? String(read) : this.id };
  }
  async listAuthDevices() {
    if (scenario === "devices" && this.id === "A") await pending.promise;
    if (scenario === "offline" && this.id === "B") throw new Error("Offline");
    return { devices: [{ id: this.id }], requireApproval: this.id === "A" };
  }
}
local("client.ts", { SapBotMobileClient: Client, BridgeHttpError: Error });
const { HostProvider, useHost } = await import("../src/context/HostContext");
const { default: Screen } = await import("../app/settings");
let current: ReturnType<typeof useHost>;
function Capture() {
  current = useHost();
  return <Screen />;
}
const root = createRoot(container);
await act(async () =>
  root.render(
    <HostProvider>
      <Capture />
    </HostProvider>,
  ),
);
if (scenario?.startsWith("outbox-")) {
  const { listOfflineOutbox } = await import("../src/offline/outbox");
  if (scenario !== "outbox-empty") {
    await act(async () => {
      for (const hostKey of ["A", "B"]) {
        await current.enqueueOfflineMessage({ hostKey, prompt: `for-${hostKey}`, agentId: "writer" });
      }
    });
  }
  await act(async () => sockets.get("A").state("connected"));
  if (scenario === "outbox-switch") {
    await probing.promise;
    await act(async () => current.switchHost("B"));
    await act(async () => sockets.get("B").state("connected"));
    await act(async () => pending.resolve());
  }
  console.log(
    JSON.stringify({
      checks,
      sends,
      host: current.host?.id,
      error: current.outboxError,
      visible: current.outboxItems.map((item) => item.prompt),
      remainingA: (await listOfflineOutbox("A")).map((item) => item.prompt),
    }),
  );
  await act(async () => root.unmount());
  process.exit(0);
}
const original = current;
const oldSocket = sockets.get("A");
const openCategory = async (label: string) => {
  const press = pressHandlers.get(label);
  if (!press) throw new Error(`Missing category press handler: ${label}`);
  await act(async () => press());
};
const backToSettings = async () => {
  const back = pressHandlers.get("Back to Settings");
  if (back) await act(async () => back());
};
const unpair = scenario === "unpair" || scenario === "confirmed" ? original.unpair() : null;
if (scenario === "reload") {
  await openCategory("Host & Devices");
  await act(async () => reload());
  await backToSettings();
} else if (scenario !== "confirmed") {
  await act(async () => original.switchHost("B"));
}
let didRemove = null;
await act(async () => {
  pending.resolve();
  didRemove = await unpair;
});
if (scenario === "return") {
  await act(async () => current.switchHost("A"));
  await act(async () => {
    await original.updateHostRoutes({ url: "https://a.invalid" });
    original.setSessionAdminPin("synthetic");
  });
}
if (scenario === "route") {
  await act(async () => {
    await original.updateHostRoutes({ url: "https://a.invalid" });
    await current.updateHostRoutes({ url: "https://b.invalid" });
  });
}
if (scenario === "socket") {
  await act(async () => {
    oldSocket.event({ type: "estop.updated", status: { engaged: true } });
    oldSocket.state("connected");
    sockets.get("B").state("connected");
  });
}
if (current.host) {
  await openCategory("Host & Devices");
  await backToSettings();
  await openCategory("AI Providers & Vault");
  await backToSettings();
  await openCategory("Meetings & Audit Log");
  await backToSettings();
}
console.log(
  JSON.stringify({
    ...seen,
    host: current.host?.id,
    estop: current.estopStatus,
    epoch: current.wsConnectedEpoch,
    hasSession: Boolean(current.sessionAdminPin),
    saved,
    removed,
    didRemove,
  }),
);
await act(async () => root.unmount());
