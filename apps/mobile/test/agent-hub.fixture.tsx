// Exercise the provider and hub together with controlled network and socket ordering.
import { mock } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1);
let sawError = false;
const noop = () => {};
const empty = () => null;
const children = (props) => props.children;
const local = (path: string, exports: object) =>
  mock.module(`${import.meta.dir}/../src/${path}`, () => exports);
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});
const root = createRoot({ nodeType: 1, tagName: "DIV", ownerDocument, addEventListener: noop });
mock.module("react-native", () => ({
  View: children,
  Text: ({ children }) => {
    if (children === "Agent reload failed") sawError = true;
    return null;
  },
  TextInput: empty,
  Pressable: empty,
  FlatList: empty,
  RefreshControl: empty,
  ActivityIndicator: empty,
  Platform: { OS: "ios" },
  StyleSheet: { create: (styles) => styles },
  AppState: { addEventListener: () => ({ remove: noop }) },
}));
mock.module("expo-linking", () => ({
  getInitialURL: async () => null,
  addEventListener: () => ({ remove: noop }),
}));
mock.module("expo-router", () => ({
  router: {},
  Redirect: empty,
  useLocalSearchParams: () => ({ tab: "channels" }),
}));
mock.module("react-native-reanimated", () => ({
  default: { View: empty },
  useSharedValue: () => ({ value: 0 }),
  useAnimatedStyle: noop,
  useReducedMotion: noop,
  withSpring: noop,
  withTiming: noop,
}));
local("theme.ts", { useHorizonPalette: () => ({}), MOBILE_ACCENT_HEX: {}, setMobileThemePreference: noop });
local("i18n.ts", { useI18n: () => ({ language: "en", strings: {}, t: noop }) });
local("components/AppPinLockGate.tsx", { useOptionalAppPinLock: noop });
local("components/MobileShell.tsx", { HorizonShell: children });
local("components/MobileMotion.tsx", { MotionPressable: empty, MotionEntrance: empty });
local("components/MobileBotAvatar.tsx", { MobileBotAvatar: empty, MobileChannelCluster: empty });
local("components/MobileIcons.tsx", { MobileIcon: empty });
for (const name of [
  "BiometricRemotePinButton",
  "ExpandableTextArea",
  "KeyboardSheetModal",
  "MobileInteractionCard",
]) {
  local(`components/${name}.tsx`, { [name]: empty });
}
for (const name of [
  "RoutineEditorModal",
  "RoutinesTabView",
  "WorkflowEditorModal",
  "WorkflowsTabView",
  "WorkspaceHubTabView",
]) {
  local(`components/agents/${name}.tsx`, { [name]: empty });
}
local("components/agents/shared.ts", {
  createAgentsSharedStyles: () => ({}),
  confirmDestructiveAction: noop,
  isAdminPinRequiredError: noop,
});
local("hooks/useChannelAttachments.ts", { useChannelAttachments: () => ({ resetChannelAttachments: noop }) });
local("push/notificationRouting.ts", { notificationHostKey: noop });
type Row = { id: string; name: string };
let createAgent: (agent: Row) => Promise<void> | void;
let createChannel: (channel: Row) => void;
let view: {
  channels: Row[];
  expandedChannelId: string | null;
  channelMessagesById: Record<string, unknown[]>;
  onRefresh: () => void;
  refreshing: boolean;
};
local("components/agents/CreateAgentModal.tsx", {
  CreateAgentModal: (props) => {
    createAgent = props.onCreated;
    return null;
  },
});
local("components/agents/CreateChannelModal.tsx", {
  CreateChannelModal: (props) => {
    createChannel = props.onCreated;
    return null;
  },
});
local("components/agents/ChannelsTabView.tsx", {
  ChannelsTabView: (props) => {
    view = props;
    return null;
  },
});
const hosts = ["A", "B"].map((id) => ({ id, name: id, url: `https://${id}.invalid` }));
let active = hosts[0];
local("pairing.ts", {
  listPairedHosts: async () => ({ hosts, activeHostId: active.id }),
  getPairedHostKey: (host) => host.id,
  switchActivePairedHost: async (id) => {
    active = hosts.find((h) => h.id === id);
    return active;
  },
  removePairedHost: noop,
  savePairedHost: noop,
  clearPairedHost: noop,
  sanitizePairedHostConfig: noop,
  normalizeRouteUrl: noop,
  dedupeFallbackUrls: noop,
});
local("pairingDiagnostics.ts", {
  assessHostCompatibility: () => ({ versionCompatible: true }),
  assertAllowedEndpointTransport: noop,
});
local("security/pinLock.ts", {
  getBiometricUnlockAvailability: async () => ({}),
  hasBiometricRemoteAdminPin: async () => false,
  saveBiometricRemoteAdminPin: noop,
  clearBiometricRemoteAdminPin: noop,
  unlockBiometricRemoteAdminPin: noop,
});
local("offline/outbox.ts", {
  listOfflineOutbox: async () => [],
  enqueueOfflineOutboxItem: noop,
  flushOfflineOutbox: noop,
  removeOfflineOutboxItem: noop,
  OutboxEnvironmentError: Error,
});
local("push/expoPush.ts", { registerMobileExpoPushToken: noop, unregisterMobileExpoPushToken: noop });
local("routes.ts", { selectBestServerRoute: noop });
const pending = Promise.withResolvers<void>();
const rows = (name: string) => [
  { id: "item", name, unreadCount: 0, memberAgentIds: [] },
  { id: "other", name: "other", memberAgentIds: [] },
];
let event: (value: Record<string, unknown>) => void;
let agentReads = 0;
let channelReads = 0;
const latest = Promise.withResolvers<void>();
class Client {
  constructor(host) {
    this.id = host.id;
  }
  setAdminPinChallengeHandler = noop;
  connectWebSocket = (handler) => {
    event = handler;
    return noop;
  };
  getAdminUnlockStatus = async () => null;
  listInteractions = async () => [];
  listGovernanceDrafts = async () => [];
  getPersonalSettings = async () => ({});
  getEstopStatus = async () => null;
  getDescriptor = async () => ({ version: "1" });
  listAgents = async () => {
    const n = ++agentReads;
    if (scenario === "manual-error" && n > 1) throw new Error("Agent reload failed");
    if (scenario === "created-offline" && n > 1) throw new Error("Offline");
    if (n === 1) {
      await pending.promise;
      if (scenario === "late-auth" || scenario === "current-auth")
        throw Object.assign(new Error("Revoked"), { status: 401 });
    }
    return rows(n === 1 ? "old" : "latest");
  };
  listChannels = async () => {
    const read = ++channelReads;
    if (scenario === "overlap" && read === 3) {
      await latest.promise;
      return rows("latest");
    }
    if (this.id === "A") await pending.promise;
    return rows(this.id === "A" ? "old" : "latest");
  };
  listRoutines = async () => [];
  listRoutineFlowLinks = async () => [];
  listWorkflowsWithRuns = async () => {
    if (scenario === "workflow-error") throw new Error("Workflow service offline");
    return { workflows: [], runs: [] };
  };
  listProviders = async () => [];
  getUsageSummary = async () => null;
  getAutomationHealthSummary = async () => null;
  listChannelMessages = async () => {
    if (scenario !== "delete-history") return [];
    await pending.promise;
    return [{ id: "old-message" }];
  };
  markChannelRead = async () => {};
}
local("client.ts", { SapBotMobileClient: Client, BridgeHttpError: Error });
const { HostProvider, useHost } = await import("../src/context/HostContext");
const { default: AgentsScreen } = await import("../app/agents");
let current: ReturnType<typeof useHost>;
function Capture() {
  current = useHost();
  return <AgentsScreen />;
}
await act(async () =>
  root.render(
    <HostProvider>
      <Capture />
    </HostProvider>,
  ),
);
const item = rows("live")[0];
const created = { ...item, id: "new", name: "created" };
let failed = false;
await act(async () => {
  switch (scenario) {
    case "manual-error":
      view.onRefresh();
      break;
    case "overlap":
      view.onRefresh();
      view.onRefresh();
      break;
    case "created-offline":
      try {
        await createAgent(created);
      } catch {
        failed = true;
      }
      break;
    case "delete-history":
    case "create-channel":
      createChannel(created);
      break;
    case "echo":
      event({ type: "channel.upserted", channel: { ...created, name: "edited", unreadCount: 3 } });
      createChannel(created);
      break;
    case "upsert":
      event({ type: "agent.upserted", agent: item });
      event({ type: "channel.upserted", channel: item });
      break;
    case "delete":
      event({ type: "agent.deleted", agentId: item.id });
      event({ type: "channel.deleted", channelId: item.id });
      break;
    case "unread":
      event({ type: "channel.message", message: { id: "m", channelId: item.id }, unreadCount: 7 });
      break;
    case "read":
      event({ type: "channel.message.deleted", messageId: "m", channelId: item.id, unreadCount: 2 });
      break;
    case "refresh":
    case "late-auth":
      await current.refreshAgents();
      break;
    case "switch":
      await current.switchHost("B");
      break;
  }
});
if (scenario === "delete-history") {
  await act(async () => event({ type: "channel.deleted", channelId: "new" }));
}
const before = view.channels;
await act(async () => pending.resolve());
const stillRefreshing = view.refreshing;
if (scenario === "overlap") await act(async () => latest.resolve());
console.log(
  JSON.stringify({
    agents: current.agents,
    channels: view.channels,
    selected: view.expandedChannelId,
    history: view.channelMessagesById.new,
    before,
    failed,
    auth: current.authError,
    agentReads,
    sawError,
    stillRefreshing,
    refreshing: view.refreshing,
  }),
);
await act(async () => root.unmount());
