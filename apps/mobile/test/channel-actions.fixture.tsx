// Mount the channel room with real action handlers and client retries.
import { mock } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
const [kind, mode] = scenario.split("-");
const noop = () => {};
const empty = () => null;
const children = (props: { children: ReactNode }) => props.children;
const ownerDocument = { nodeType: 9, addEventListener: noop };
const confirmations: string[] = [];
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
  confirm: (message: string) => {
    confirmations.push(message);
    return mode === "webYes";
  },
});
if (mode === "webMissing") Reflect.deleteProperty(globalThis, "confirm");
const root = createRoot({
  nodeType: 1,
  tagName: "DIV",
  ownerDocument,
  addEventListener: noop,
} as unknown as Element);
const presses = new Map<string, () => void>();
const notices: string[] = [];
let confirm: (() => void) | undefined;
let cancel: (() => void) | undefined;
let locked = false;
let localSheet = false;
function label(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(label).join("");
  if (typeof node === "string") return node;
  if (node && typeof node === "object" && "props" in node)
    return label((node.props as { children: ReactNode }).children);
  return "";
}
function Button(props: { children: ReactNode; onPress: () => void; accessibilityLabel?: string }) {
  presses.set(props.accessibilityLabel ?? label(props.children), props.onPress);
  return null;
}
mock.module("react-native", () => ({
  View: children,
  KeyboardAvoidingView: children,
  ScrollView: children,
  Pressable: Button,
  Text: ({ children }: { children: ReactNode }) => {
    notices.push(label(children));
    return null;
  },
  FlatList: empty,
  RefreshControl: empty,
  ActivityIndicator: empty,
  Modal: empty,
  Switch: empty,
  TextInput: empty,
  Share: {},
  useWindowDimensions: () => ({ height: 800, width: 420 }),
  Platform: { OS: mode.startsWith("web") ? "web" : "ios" },
  StyleSheet: { create: (styles: object) => styles },
  Alert: {
    alert: (title: string, message: string, buttons: { onPress?: () => void }[]) => {
      confirmations.push(`${title} ${message}`);
      cancel = buttons[0].onPress;
      confirm = buttons[1].onPress;
    },
  },
}));
const local = (path: string, exports: object) =>
  mock.module(`${import.meta.dir}/../src/${path}`, () => exports);
local("theme.ts", { useHorizonPalette: () => ({}), MOBILE_ACCENT_HEX: {} });
local("i18n.ts", { useI18n: () => ({ language: "en", strings: { cancel: "Cancel" }, t: noop }) });
local("pairingDiagnostics.ts", { assertAllowedEndpointTransport: noop });
local("utils/clipboard.ts", { copyToClipboard: noop });
local("hooks/useChatVoice.ts", { useChatVoice: () => ({}) });
local("hooks/useChannelFilePreview.ts", { useChannelFilePreview: () => ({}) });
local("components/AppPinLockGate.tsx", { useOptionalAppPinLock: () => ({ locked }) });
local("components/MobileMotion.tsx", { MotionEntrance: children, MotionPressable: Button });
local("components/MobileBotAvatar.tsx", { MobileChannelCluster: empty });
local("components/MobileIcons.tsx", { MobileIcon: empty });
local("components/KeyboardSheetModal.tsx", {
  KeyboardSheetModal: ({ visible }: { visible: boolean }) => {
    if (visible) localSheet = true;
    return null;
  },
});
for (const name of [
  "BiometricRemotePinButton",
  "MobileMarkdown",
  "MobileInteractionCard",
  "ExpandableTextArea",
  "chat/AuthenticatedImage",
  "chat/MobilePdfAttachmentCard",
  "chat/MobileVideoAttachmentCard",
])
  local(`components/${name}.tsx`, { [name.split("/").at(-1) as string]: empty });
const subscribeEvents = () => noop;
local("context/HostContext.tsx", {
  useHost: () => ({
    subscribeEvents,
    wsConnectedEpoch: 1,
    setSessionAdminPin: noop,
    setChatVoiceActive: noop,
  }),
});
const { SapBotMobileClient } = await import("../src/client");
const { ChannelsTabView } = await import("../src/components/agents/ChannelsTabView");
const labels: string[] = [];
const signalStates: AbortSignal[] = [];
const pin = Promise.withResolvers<{ pin: string } | null>();
const response = Promise.withResolvers<void>();
function makeClient(host: string) {
  const client = new SapBotMobileClient({ url: `https://${host}.invalid`, token: "test" } as never);
  client.listPinnedChannelMessages = async () => [];
  client.setAdminPinChallengeHandler(async ({ prompt }) => {
    labels.push(prompt?.label ?? "unnamed");
    if (prompt) signalStates.push(prompt.signal);
    return pin.promise;
  });
  return client;
}
const first = makeClient("a");
let client = first;
const attempts: string[] = [];
const bodies: unknown[] = [];
let refreshes = 0;
const alpha = { id: "one", name: "Alpha", ownerAgentId: "lead", memberAgentIds: ["lead"], status: "active" };
const beta = { ...alpha, id: "two", name: "Beta" };
let room = alpha;
let guest = true;
let adminPin = mode === "expire" || mode === "flight" || mode === "cached" ? "valid" : "";
let processId = "task-1";
let stage = "thinking";
let guestName = "Writer";
globalThis.fetch = (async (url: string, init: { body?: string; headers: Record<string, string> }) => {
  const path = new URL(url).pathname;
  attempts.push(path);
  bodies.push(JSON.parse(init.body ?? "{}"));
  if (mode === "late" || mode === "flight") await response.promise;
  if (mode === "denied") return Response.json({ error: "Host only" }, { status: 403 });
  if (mode !== "plain" && init.headers["X-SapBot-Admin-Pin"] !== "valid")
    return Response.json({ error: "Admin PIN required" }, { status: 403 });
  const channel =
    mode === "wrongRoom"
      ? beta
      : kind === "invite" && mode !== "unchanged"
        ? { ...alpha, ...JSON.parse(init.body ?? "{}") }
        : alpha;
  return Response.json({ channel, stopped: mode === "zero" ? 0 : 1, cleared: mode !== "false" });
}) as unknown as typeof fetch;
const render = () =>
  act(async () => {
    const props = {
      channels: [room],
      expandedChannelId: room.id,
      client,
      adminPin,
      agents: guest ? [{ id: "guest", name: guestName }] : [],
      channelMessagesById: {
        [room.id]: [
          { id: "m", senderId: "guest", senderType: "agent", senderName: "Writer", content: "Hello" },
        ],
      },
      channelAgentStatusesByChannel: {
        [room.id]: { [processId]: { stage, processId, agentName: "Writer" } },
      },
      replyTargetByChannel: {},
      channelDrafts: {},
      expandedChannelHistoryIds: {},
      moreChannels: {},
      onRefresh: () => {
        refreshes++;
      },
    };
    root.render(<ChannelsTabView {...(props as never)} />);
  });
await render();
const key = { compact: "Compact", clear: "Clear", invite: "+ Add", stop: "Stop" }[kind];
const submit = presses.get(key);
if (!submit) throw new Error(`Missing ${key} in ${[...presses.keys()]}`);
if (mode === "cached") {
  adminPin = "";
  await render();
}
await act(async () => {
  submit();
  if (mode === "double") submit();
});
const switchRoom = async () => {
  room = beta;
  await render();
  room = alpha;
  await render();
};
if (mode === "alertSwitch") await switchRoom();
if (mode === "expire") {
  adminPin = "";
  await render();
}
if (mode === "decline") await act(async () => cancel?.());
await act(async () => {
  confirm?.();
  if (mode === "double") confirm?.();
});
if (["switch", "late", "flight"].includes(mode)) await switchRoom();
if (mode === "stale") {
  await switchRoom();
  await act(async () => submit());
}
if (mode === "host") {
  client = makeClient("b");
  await render();
  client = first;
  await render();
}
if (mode === "lock") {
  locked = true;
  await render();
  locked = false;
  await render();
}
if (mode === "members") {
  room = { ...alpha, memberAgentIds: ["lead", "new"] };
  await render();
}
if (mode === "gone") {
  guest = false;
  await render();
}
if (mode === "replaced") {
  processId = "task-2";
  await render();
}
if (mode === "rename") {
  room = { ...alpha, name: "Renamed" };
  await render();
}
if (mode === "guestRename") {
  guestName = "Editor";
  await render();
}
if (mode === "owner") {
  room = { ...alpha, ownerAgentId: "new" };
  await render();
}
if (mode === "finished" || mode === "progress") {
  stage = mode === "finished" ? "failed" : "tool";
  await render();
}
if (mode === "next") {
  await switchRoom();
  await act(async () => presses.get("Compact")?.());
}
if (mode === "refresh") {
  room = { ...alpha, memberAgentIds: ["lead"] };
  await render();
}
if (mode === "unmount") await act(async () => root.unmount());
await act(async () => response.resolve());
const aborted = signalStates.map((signal) => signal.aborted);
await act(async () => pin.resolve(mode === "cancel" ? null : { pin: "valid" }));
console.log(
  JSON.stringify({
    attempts,
    bodies,
    labels,
    aborted,
    confirmations,
    refreshes,
    localSheet,
    denied: notices.includes("Host only"),
    success: notices.some((n) =>
      [
        "Channel compacted.",
        "Channel history cleared.",
        "Agent added to channel.",
        "Channel dispatch stopped.",
      ].includes(n),
    ),
  }),
);
if (mode !== "unmount") await act(async () => root.unmount());
