// Mount the channel room with real action handlers and client retries.
import { mock } from "bun:test";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
const [kind, mode] = scenario.split("-");
const editor = kind === "save" || kind === "delete";
let editorVisible = false;
let editingName = "";
let changeName: (value: string) => void;
let inlinePin = false;
let leftRoom = 0;
let missing = false;
let pinVisible = false;
let confirmVisible = false;
let lead = "";
const methods: string[] = [];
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
  const title = label(props.children);
  if (title === "Confirm Delete") confirmVisible = true;
  if (title.endsWith(" · Lead")) lead = title;
  presses.set(props.accessibilityLabel ?? title, props.onPress);
  return mode === "list" ? props.children : null;
}
const ListRow = children;
mock.module("react-native", () => ({
  View: children,
  KeyboardAvoidingView: children,
  ScrollView: children,
  Pressable: Button,
  Text: ({ children }: { children: ReactNode }) => {
    notices.push(label(children));
    return null;
  },
  FlatList: ({ data, renderItem }) =>
    data.map((item) => <ListRow key={item.id}>{renderItem({ item })}</ListRow>),
  RefreshControl: empty,
  ActivityIndicator: empty,
  Modal: empty,
  Switch: empty,
  TextInput: ({ placeholder, value, onChangeText, secureTextEntry }) => {
    if (placeholder === "Channel name") {
      editingName = value;
      changeName = onChangeText;
    }
    if (secureTextEntry) inlinePin = true;
    return null;
  },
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
local("i18n.ts", {
  useI18n: () => ({
    language: "en",
    strings: { cancel: "Cancel", save: "Save", close: "Close", hubChannelNameLabel: "Channel name" },
    t: noop,
  }),
});
local("pairingDiagnostics.ts", { assertAllowedEndpointTransport: noop });
local("utils/clipboard.ts", { copyToClipboard: noop });
local("hooks/useChatVoice.ts", { useChatVoice: () => ({}) });
local("hooks/useChannelFilePreview.ts", { useChannelFilePreview: () => ({}) });
local("components/AppPinLockGate.tsx", { useOptionalAppPinLock: () => ({ locked }) });
local("components/MobileMotion.tsx", { MotionEntrance: children, MotionPressable: Button });
local("components/MobileBotAvatar.tsx", { MobileChannelCluster: empty });
local("components/MobileIcons.tsx", { MobileIcon: empty });
local("components/KeyboardSheetModal.tsx", {
  KeyboardSheetModal: ({ visible, header, children }) => {
    if (editor && label(header).includes("Channel Settings")) {
      editorVisible = visible;
      confirmVisible = false;
      lead = "";
      return visible ? (
        <>
          {header}
          {children}
        </>
      ) : null;
    }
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
    pendingAdminPinChallenge: pinVisible ? { id: "test" } : null,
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
globalThis.fetch = (async (
  url: string,
  init: { method: string; body?: string; headers: Record<string, string> },
) => {
  const path = new URL(url).pathname;
  methods.push(init.method);
  attempts.push(path);
  bodies.push(JSON.parse(init.body ?? "{}"));
  if (mode === "late" || mode === "flight") await response.promise;
  if (mode === "denied") return Response.json({ error: "Host only" }, { status: 403 });
  if (mode !== "plain" && init.headers["X-SapBot-Admin-Pin"] !== "valid")
    return Response.json({ error: "Admin PIN required" }, { status: 403 });
  const channel =
    mode === "wrongRoom"
      ? beta
      : (kind === "save" || kind === "invite") && mode !== "unchanged"
        ? { ...alpha, ...JSON.parse(init.body ?? "{}") }
        : alpha;
  return Response.json({
    channel,
    deleted: mode !== "false",
    stopped: mode === "zero" ? 0 : 1,
    cleared: mode !== "false",
  });
}) as unknown as typeof fetch;
const render = () =>
  act(async () => {
    const props = {
      channels: missing ? [] : [room],
      expandedChannelId: mode === "list" ? null : room.id,
      onSelectChannel: () => {
        leftRoom++;
      },
      client,
      adminPin,
      agents: [
        ...(editor ? [{ id: "lead", name: "Leader" }] : []),
        ...(guest ? [{ id: "guest", name: guestName }] : []),
      ],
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
async function runEditor() {
  const button = (name: string) => {
    const press = presses.get(name);
    if (!press) throw new Error(`Missing ${name} in ${[...presses.keys()]}`);
    return press;
  };
  const tap = (name: string) => act(async () => button(name)());
  await tap("Manage channel Alpha");
  if (kind === "save") await act(async () => changeName("  Edited  "));
  if (mode === "rapid")
    await act(async () => {
      changeName("First");
      changeName("Second");
      button("Paused")();
    });
  if (mode === "lead" || mode === "gone" || mode === "recover") await tap("Writer");
  if (mode === "lead" || mode === "empty") await tap("Leader · Lead");
  if (mode === "back") await act(async () => changeName("Keep this draft"));
  if (kind === "delete") await tap("Delete Channel");
  const submit = button(kind === "save" ? "Save" : "Confirm Delete");
  const displayedLead = lead;
  if (mode === "oldInput") {
    const oldChange = changeName;
    await tap("Close");
    await tap("Manage channel Alpha");
    await act(async () => oldChange("Old input"));
  }
  if (mode === "prelock") {
    locked = true;
    await render();
    locked = false;
    await render();
  }
  if (mode === "stale") {
    await tap("Close");
    await tap("Manage channel Alpha");
  }
  if (mode === "cached") {
    adminPin = "";
    await render();
  }
  if (mode === "before") {
    room = { ...alpha, name: "Changed elsewhere" };
    await render();
  }
  if (mode === "back") await act(async () => presses.get("Cancel")?.());
  if (mode === "disarm") await act(async () => changeName("Revised"));
  await act(async () => {
    submit();
    if (mode === "double") submit();
    if (mode === "race") button("Save")();
  });
  let hiddenDuringPin = false;
  if (mode === "cancel") {
    pinVisible = true;
    await render();
    hiddenDuringPin = !editorVisible;
    pinVisible = false;
    await render();
  }
  if (mode === "revise") await act(async () => changeName("Revised"));
  if (mode === "close" || mode === "flight") {
    await tap("Close");
    await tap("Manage channel Alpha");
    await act(async () => changeName("Reopened"));
  }
  if (mode === "host" || mode === "late") {
    client = makeClient("b");
    await render();
    client = first;
    await render();
  }
  if (mode === "switch") {
    room = beta;
    await render();
    room = alpha;
    await render();
  }
  if (mode === "lock") {
    locked = true;
    await render();
    locked = false;
    await render();
  }
  if (mode === "policy") room = { ...alpha, browserPolicy: "restricted" };
  if (mode === "members") room = { ...alpha, memberAgentIds: ["lead", "guest"] };
  if (mode === "refresh") room = { ...alpha, memberAgentIds: ["lead"], unreadCount: 6, updatedAt: "later" };
  if (mode === "echo") room = { ...alpha, name: "Edited" };
  if (mode === "removed") missing = true;
  if (mode === "gone" || mode === "recover") guest = false;
  await render();
  if (mode === "recover") {
    await act(async () => presses.get("Remove unavailable agent (guest)")?.());
    await tap("Save");
  }
  if (mode === "unmount") await act(async () => root.unmount());
  await act(async () => response.resolve());
  const aborted = signalStates.map((signal) => signal.aborted);
  await act(async () => pin.resolve(mode === "cancel" ? null : { pin: "valid" }));
  console.log(
    JSON.stringify({
      methods,
      bodies,
      labels,
      aborted,
      refreshes,
      leftRoom,
      editorVisible,
      editingName,
      inlinePin,
      hiddenDuringPin,
      confirmVisible,
      displayedLead,
      denied: notices.includes("Host only"),
      impact: notices.some(
        (text) => text.includes("bridges") && text.includes("webhooks") && text.includes("routines"),
      ),
      named: notices.some((text) => text.includes("Alpha") && text.toLowerCase().includes("delete")),
      conflict: notices.some((text) => text.includes("changed on the host")),
    }),
  );
}
if (editor) {
  await runEditor();
} else {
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
}
if (mode !== "unmount") await act(async () => root.unmount());
