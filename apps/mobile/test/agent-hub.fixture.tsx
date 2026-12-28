// Exercise the provider and hub together with controlled network and socket ordering.
import { mock } from "bun:test";
import { act, Fragment } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1);
let sawError = false;
let changeAppState: (state: string) => void;
let changeConnection: (state: string) => void;
let pinVisible = false;
let approveDraft: () => void;
let rejectDraft: () => void;
let resolveCard: (input: { interactionId: string }) => Promise<void>;
const draftScreen = scenario?.startsWith("approval-draft-");
const grant = scenario?.startsWith("grant-");
const post = scenario?.startsWith("post-");
const grants: Array<() => void> = [];
let dismiss: () => void;
let uploads = 0;
const managing = scenario?.startsWith("manage-");
const buttons = new Map<string, () => void>();
let alerts = 0;
let editorVisible = false;
let draftName: string;
let editName: (value: string) => void;
let editRole: (value: string) => void;
let editPrompt: (value: string) => void;
const agentScreen = managing || grant || draftScreen || scenario === "approval-agent";

const automation = scenario?.startsWith("automation-");
let tab = automation ? (scenario.includes("workflow") ? "workflows" : "routines") : undefined;
let locked = false;
let automationView: {
  onRunRoutine: (id: string) => void;
  onToggleRoutine: (row: typeof routine, enabled: boolean) => void;
  onDeleteRoutine: (row: typeof routine) => void;
  onRunWorkflow: (id: string) => void;
  onResumeWorkflowRun: (run: typeof interrupted, confirm: boolean) => void;
  onDeleteWorkflow: (row: typeof workflow) => void;
  onChangeWorkflowInput: (id: string, text: string) => void;
  runningRoutineId: string | null;
  routines: (typeof routine)[];
  workflowRuns: (typeof interrupted)[];
};
let cancelImpact: (() => void) | undefined;
let confirmImpact: (() => void) | undefined;
let previews = 0;
const routine = { id: "job", name: "Cleanup", agentId: "item", enabled: scenario?.endsWith("pause") };
let workflow = { id: "flow", name: "Publish", graphRevision: 1 };
let interrupted = { id: "run", workflowId: workflow.id, status: "interrupted", stepResults: [] };
const bodies: unknown[] = [];
const notices: string[] = [];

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
  Alert: {},
  Text: ({ children }) => {
    if ((managing || automation || post || grant) && typeof children === "string") notices.push(children);
    if (children === "Agent reload failed" || children === "Draft reload failed") sawError = true;
    return null;
  },
  TextInput: ({ placeholder, value, onChangeText }) => {
    if (placeholder === "Name") {
      draftName = value;
      editName = onChangeText;
    }
    if (placeholder === "Role") editRole = onChangeText;
    return null;
  },
  Pressable: ({ children, onPress }) => {
    if (managing) buttons.set(children?.props?.children, onPress);
    return null;
  },
  FlatList: ({ ListHeaderComponent, data, renderItem }) =>
    managing ? (
      <>
        {ListHeaderComponent}
        {data.map((item) => (
          <Fragment key={item.id}>{renderItem({ item })}</Fragment>
        ))}
      </>
    ) : (
      ListHeaderComponent
    ),
  RefreshControl: empty,
  ActivityIndicator: empty,
  Platform: { OS: "ios" },
  StyleSheet: { create: (styles) => styles },
  AppState: {
    addEventListener: (_, listener) => {
      changeAppState = listener;
      return { remove: noop };
    },
  },
}));
mock.module("expo-linking", () => ({
  getInitialURL: async () => null,
  addEventListener: () => ({ remove: noop }),
}));
mock.module("expo-router", () => ({
  router: {},
  Redirect: empty,
  useLocalSearchParams: () => ({ tab: tab ?? (agentScreen ? "agents" : "channels") }),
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
local("i18n.ts", {
  useI18n: () => ({
    language: "en",
    strings: managing
      ? { save: "Save", close: "Close", hubBotNamePlaceholder: "Name", hubBotRolePlaceholder: "Role" }
      : {},
    t: noop,
  }),
});
local("components/AppPinLockGate.tsx", { useOptionalAppPinLock: () => ({ locked }) });
local("components/MobileShell.tsx", { HorizonShell: children });
local("components/MobileMotion.tsx", {
  MotionPressable: ({ children, onPress, accessibilityLabel }) => {
    if (managing) {
      if (accessibilityLabel) buttons.set(accessibilityLabel, onPress);
      return children;
    }
    if (children?.props?.children === "Always Allow") grants.push(onPress);
    if (children?.props?.children === "Dismiss") dismiss = onPress;
    if (children?.props?.children === "Approve") approveDraft = onPress;
    if (children?.props?.children === "Reject") rejectDraft = onPress;
    return null;
  },
  MotionEntrance: managing || automation || post || grant ? children : empty,
});
local("components/MobileBotAvatar.tsx", { MobileBotAvatar: empty, MobileChannelCluster: empty });
local("components/MobileIcons.tsx", { MobileIcon: empty });
local("components/MobileInteractionCard.tsx", {
  MobileInteractionCard: ({ onResolve }) => {
    resolveCard = onResolve;
    return null;
  },
});
local("components/BiometricRemotePinButton.tsx", { BiometricRemotePinButton: empty });
local("components/ExpandableTextArea.tsx", {
  ExpandableTextArea: ({ onChangeText }) => {
    editPrompt = onChangeText;
    return null;
  },
});
for (const name of ["RoutineEditorModal", "WorkflowEditorModal", "WorkspaceHubTabView"]) {
  local(`components/agents/${name}.tsx`, { [name]: empty });
}
for (const name of ["RoutinesTabView", "WorkflowsTabView"]) {
  local(`components/agents/${name}.tsx`, {
    [name]: (props) => {
      automationView = props;
      return null;
    },
  });
}
local("components/KeyboardSheetModal.tsx", {
  KeyboardSheetModal: ({ visible, contentContainerStyle, header, children }) => {
    if (managing && header?.props.children[0]?.props.children === "Edit Agent Instructions") {
      editorVisible = visible;
      return visible ? (
        <>
          {header}
          {children}
        </>
      ) : null;
    }
    if (!contentContainerStyle) pinVisible = visible;
    return null;
  },
});
local("components/agents/shared.ts", {
  createAgentsSharedStyles: () => ({}),
  confirmDestructiveAction: ({ onConfirm, onCancel }) => {
    alerts++;
    cancelImpact = onCancel;
    confirmImpact = onConfirm;
  },
  isAdminPinRequiredError: (error) => error.status === 403,
});
mock.module("expo-document-picker", () => ({
  getDocumentAsync: async () => ({
    canceled: false,
    assets: [{ name: "notes.txt", uri: "file:///notes.txt", size: 3 }],
  }),
}));
mock.module("expo-file-system", () => ({
  File: class {
    async arrayBuffer() {
      return new ArrayBuffer(3);
    }
  },
}));
local("push/notificationRouting.ts", { notificationHostKey: noop });
type Row = { id: string; name: string };
let createAgent: (agent: Row) => Promise<void> | void;
let createChannel: (channel: Row) => void;
let view: {
  onPickAttachment: (id: string) => void;
  onRemoveAttachment: (id: string, attachmentId: string) => void;
  channelAttachments: Record<string, { id: string }[]>;
  onSelectChannel: (id: string) => void;
  onChangeDraft: (id: string, value: string) => void;
  onChangeReplyTarget?: (id: string, target: { id: string; senderName: string; content: string }) => void;
  onSendPost: (id: string, reply?: string) => void;
  channelDrafts: Record<string, string>;
  replyTargetByChannel?: Record<string, { id: string } | null>;
  sendingChannelId: string | null;
  channels: Row[];
  expandedChannelId: string | null;
  channelMessagesById: Record<string, { id: string }[]>;
  onRefresh: () => void;
  onResolveInteraction: (input: { interactionId: string }) => Promise<void>;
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
  { id: "item", name, status: "active", unreadCount: 0, memberAgentIds: [] },
  { id: "other", name: "other", status: "active", memberAgentIds: [] },
];
let event: (value: Record<string, unknown>) => void;
let agentReads = 0;
let channelReads = 0;
const latest = Promise.withResolvers<void>();
const approvals = scenario?.startsWith("approval-");
let interactionReads = 0;
let draftReads = 0;
let submissions = 0;
const request = { id: "item", agentId: "item", title: "Request", status: "pending" };
const draft = {
  id: "item",
  agentId: "item",
  status: "pending",
  proposedMandatePolicy: "Policy",
  proposedByAgentName: "Planner",
};
async function approvalRows(row: typeof request | typeof draft, read: number) {
  if (!approvals) return [];
  if (row === draft && scenario === "approval-legacy") throw new BridgeHttpError(404, "Draft reload failed");
  if (row === draft && scenario === "approval-unavailable" && read > 1)
    throw new BridgeHttpError(503, "Draft reload failed");
  if (read === 1) {
    await pending.promise;
    if (agentScreen) return [row];
    return [row, { ...row, id: "other", title: "Other" }];
  }
  if (read === 2 && scenario === "approval-error") {
    await latest.promise;
    throw new Error("Refresh failed");
  }
  return [{ ...row, id: "latest" }];
}
const { SapBotMobileClient, BridgeHttpError } = await import("../src/client");
const attempts: string[] = [];
const retries: string[] = [];
let pinInBody = false;
globalThis.fetch = async (url, init) => {
  if (managing) {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body ?? "{}");
    attempts.push(`${init.method} ${path}`);
    bodies.push(body);
    if (scenario.endsWith("-late")) await latest.promise;
    if (scenario.endsWith("-denied")) return Response.json({ error: "Host policy denied" }, { status: 403 });
    if (!scenario.endsWith("-plain") && init.headers["X-SapBot-Admin-Pin"] !== "valid")
      return Response.json({ error: "Invalid Admin PIN." }, { status: 403 });
    retries.push(path);
    if (scenario.endsWith("flight") && path.endsWith("/item")) await latest.promise;
    const row = rows("old").find((item) => path.endsWith(`/${item.id}`));
    return Response.json({
      agent: scenario.endsWith("-wrong")
        ? rows("old")[1]
        : { ...row, ...body, ...(scenario.endsWith("-false") ? { pinned: false } : {}) },
      deleted: !scenario.endsWith("-false"),
    });
  }
  if (post || grant) {
    const path = new URL(url).pathname;
    const payload = JSON.parse(init.body);
    const key = grant ? payload.toolName : path;
    attempts.push(key);
    bodies.push(payload);
    if (scenario.endsWith("late")) await latest.promise;
    if (scenario.endsWith("denied")) return Response.json({ error: "Host policy denied" }, { status: 403 });
    if (scenario.endsWith("failure")) return Response.json({ error: "Send failed" }, { status: 500 });
    if (!scenario.endsWith("plain") && init.headers["X-SapBot-Admin-Pin"] !== "valid")
      return Response.json({ error: "Invalid Admin PIN." }, { status: 403 });
    retries.push(key);
    if (scenario.endsWith("flight")) await latest.promise;
    return Response.json({
      granted: !scenario.endsWith("false"),
      message: { id: "sent", channelId: "item", ...payload },
    });
  }
  if (automation) {
    const path = new URL(url).pathname;
    if (path.endsWith("/impact")) {
      previews++;
      if (scenario.endsWith("late-preview")) await latest.promise;
      if (scenario.endsWith("error")) return Response.json({ error: "Preview offline" }, { status: 503 });
      const preview = scenario.endsWith("missing")
        ? null
        : {
            routineId: scenario.endsWith("mismatch") ? "other" : "job",
            routineName: "Cleanup",
            agentId: "item",
            currentlyEnabled: false,
            impactLevel: "high",
            downstreamHandoffs: [],
            nonInteractiveWarnings: [],
          };
      return Response.json({ preview });
    }
    attempts.push(path);
    bodies.push(JSON.parse(init.body ?? "{}"));
    if (scenario.endsWith("late-pin")) await latest.promise;
    if (scenario.endsWith("denied")) return Response.json({ error: "Host only" }, { status: 403 });
    if (init.headers["X-SapBot-Admin-Pin"] !== "valid")
      return Response.json({ error: "Invalid Admin PIN." }, { status: 403 });
    retries.push(path);
    if (scenario.endsWith("inflight")) await latest.promise;
    return Response.json({
      routine: { ...routine, enabled: !scenario.endsWith("pause") },
      run: { ...interrupted, id: "started" },
      deleted: true,
    });
  }
  const body = JSON.parse(init.body);
  const id = body.interactionId ?? body.decision;
  attempts.push(id);
  pinInBody ||= "adminPin" in body;
  if (scenario === "approval-late") await latest.promise;
  if (scenario === "approval-denied") return Response.json({ error: "Host only" }, { status: 403 });
  if (
    body.draftId &&
    (body.uiOrigin !== "owner-ui" || !String(url).endsWith("/api/governance-drafts/resolve"))
  )
    throw new Error("Missing governance origin");
  const pin = body.adminPin || init.headers["X-SapBot-Admin-Pin"];
  if (pin !== "valid") return Response.json({ error: "Invalid Admin PIN." }, { status: 403 });
  retries.push(id);
  return Response.json({
    interaction: {},
    draft: { ...draft, status: id === "reject" ? "rejected" : "approved" },
    agent: rows("approved")[0],
  });
};

class Client extends SapBotMobileClient {
  constructor(host) {
    super(host);
    this.id = host.id;
  }
  stageTempAttachment = async (name: string) => ({
    id: `file-${++uploads}`,
    name,
    path: "/shared/notes.txt",
    mimeType: "text/plain",
    sizeBytes: 3,
  });
  nudgeWebSocket = noop;
  connectWebSocket = (handler, onState) => {
    changeConnection = onState;
    event = handler;
    return noop;
  };
  getAdminUnlockStatus = async () => null;
  listInteractions = () => approvalRows(request, ++interactionReads);
  listGovernanceDrafts = () => approvalRows(draft, ++draftReads);
  async resolveInteraction(...args) {
    submissions++;
    if (scenario !== "approval-local") return super.resolveInteraction(...args);
  }
  async resolveGovernanceDraft(...args) {
    submissions++;
    if (scenario === "approval-inflight") await latest.promise;
    else if (scenario !== "approval-local") return super.resolveGovernanceDraft(...args);
    return { draft: { ...draft, status: "approved" }, agent: rows("approved")[0] };
  }
  getPersonalSettings = async () => ({});
  getEstopStatus = async () => null;
  getDescriptor = async () => ({ version: "1" });
  listAgents = async () => {
    const n = ++agentReads;
    if (scenario === "manage-delete-parentflight" && n > 1)
      return [{ ...rows("old")[1], parentAgentId: null }];
    if (managing && n > 1 && scenario.endsWith("-plain")) throw new Error("Agent reload failed");
    if (scenario === "manual-error" && n > 1) throw new Error("Agent reload failed");
    if (scenario === "created-offline" && n > 1) throw new Error("Offline");
    if (n === 1) {
      await pending.promise;
      if (scenario === "late-auth" || scenario === "current-auth") throw new BridgeHttpError(401, "Revoked");
    }
    if (scenario === "manage-delete-parentflight")
      return [rows("old")[0], { ...rows("old")[1], parentAgentId: "item" }];
    return rows(n === 1 ? "old" : "latest");
  };
  listChannels = async () => {
    const read = ++channelReads;
    if (scenario === "overlap" && read === 3) {
      await latest.promise;
      return rows("latest");
    }
    if (this.id === "A") await pending.promise;
    if (scenario === "agent-deleted-channel-sync") {
      return [
        { ...rows("old")[0], ownerAgentId: "item", memberAgentIds: ["item", "other"], routingMode: "lead" },
        { ...rows("old")[1], ownerAgentId: "item", memberAgentIds: ["item"], routingMode: "lead" },
      ];
    }
    return rows(this.id === "A" ? "old" : "latest");
  };
  listRoutines = async () => (automation ? [routine, { ...routine, id: "other", name: "Archive" }] : []);
  listRoutineFlowLinks = async () => [];
  listWorkflowsWithRuns = async () => {
    if (automation) return { workflows: [workflow], runs: [interrupted] };
    if (scenario === "offline-handshake" && channelReads === 1) throw new Error("Offline");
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
local("client.ts", { SapBotMobileClient: Client, BridgeHttpError });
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
const redraw = () =>
  act(async () =>
    root.render(
      <HostProvider>
        <Capture />
      </HostProvider>,
    ),
  );
if (scenario === "offline-handshake") {
  await act(async () => pending.resolve());
  await act(async () => changeConnection("connected"));
  console.log(JSON.stringify(channelReads));
  process.exit(0);
}
if (scenario === "initial-handshake") {
  const counts = [channelReads];
  await act(async () => changeConnection("connected"));
  counts.push(channelReads);
  await act(async () => pending.resolve());
  await act(async () => changeConnection("disconnected"));
  await act(async () => changeConnection("connected"));
  counts.push(channelReads);
  await act(async () => current.switchHost("B"));
  counts.push(channelReads);
  await act(async () => changeConnection("connected"));
  counts.push(channelReads);
  console.log(JSON.stringify(counts));
  process.exit(0);
}
if (managing) {
  await act(async () => pending.resolve());
  const [, action, mode] = scenario.split("-");
  const press = (key: string) => {
    const button = buttons.get(key);
    if (!button) throw new Error(`Missing button ${key}`);
    button();
  };
  const upsert = (patch: object) =>
    act(async () => event({ type: "agent.upserted", agent: { ...rows("old")[0], ...patch } }));
  if (action === "unpin") await upsert({ pinned: true });
  if (action === "edit") {
    await act(async () => press("Edit old"));
    if (mode !== "noop")
      await act(async () => {
        editName(mode === "empty" ? "   " : "  New  ");
        if (mode === "fields") {
          editRole("  Lead  ");
          editPrompt("  Keep spaces  ");
        }
      });
  }
  if (mode.endsWith("flight") || mode === "clear") await act(async () => current.setSessionAdminPin("valid"));
  const key = { edit: "Save", pin: "Pin old", unpin: "Unpin old", delete: "Delete old" }[action];
  const execute = buttons.get(key);
  if (!execute) throw new Error(`Missing button ${key}`);
  await act(async () => {
    execute();
    if (mode === "double") execute();
    if (mode === "queue") press("Pin other");
    if (mode === "compete") press("Pin old");
  });
  const delayed = mode.startsWith("alert");
  if (mode === "clear") await act(async () => current.setSessionAdminPin(""));
  if (mode === "fresh") await act(async () => current.setSessionAdminPin("valid"));
  if (mode === "alertcancel") await act(async () => cancelImpact?.());
  if (action === "delete" && !delayed)
    await act(async () => {
      confirmImpact?.();
      if (mode === "double") confirmImpact?.();
    });
  const visibleDuring = editorVisible;
  if (mode === "lockflight") {
    locked = true;
    await redraw();
    locked = false;
    await redraw();
    await act(async () => {
      press("Save");
    });
  }
  if (mode === "otherflight") {
    await act(async () => press("Close"));
    await act(async () => press("Edit other"));
    await act(async () => editName("Second"));
    await act(async () => press("Save"));
  }
  if (mode === "echoflight") {
    await upsert({ name: "New" });
    await upsert({ name: "Remote" });
  }
  if (mode === "edited" || mode === "flight" || mode === "draftflight")
    await act(async () => editName("Later"));
  if (mode === "flight")
    await act(async () => {
      buttons.get("Save")?.();
    });
  if (mode === "draftflight") await upsert({ name: "New" });
  if (mode === "close" || mode === "reopen") await act(async () => press("Close"));
  if (mode === "reopen") {
    await act(async () => press("Edit old"));
    await act(async () => {
      execute();
    });
  }
  if (mode.endsWith("removed") || mode === "parentflight")
    await act(async () => event({ type: "agent.deleted", agentId: "item" }));
  if (mode.endsWith("renamed")) await upsert({ name: "Remote" });
  if (mode === "role") await upsert({ role: "Engineer" });
  if (mode === "policy") await upsert({ systemPromptLocked: true });
  if (mode === "echo") await upsert({ name: "New" });
  if (mode === "status") await upsert({ status: "running" });
  if (mode === "pinned") await upsert({ pinned: true });
  if (mode.endsWith("lock") || mode === "late") {
    locked = true;
    await redraw();
    locked = false;
    await redraw();
    if (!delayed && mode !== "late")
      await act(async () => {
        execute();
      });
  }
  if (mode.endsWith("tab")) {
    tab = "channels";
    await redraw();
  }
  if (mode.endsWith("host")) {
    await act(async () => current.switchHost("B"));
    await act(async () => current.switchHost("A"));
  }
  if (delayed) await act(async () => confirmImpact?.());
  await act(async () => latest.resolve());
  const labels = [];
  for (let i = 0; i < 2 && current.pendingAdminPinChallenge; i++) {
    labels.push(current.pendingAdminPinChallenge.prompt?.label);
    await act(async () => current.resolveAdminPinChallenge(mode === "cancel" ? null : { pin: "valid" }));
  }
  console.log(
    JSON.stringify({
      attempts,
      retries,
      bodies,
      alerts,
      labels,
      editorVisible,
      visibleDuring,
      draftName,
      agents: current.agents,
      agentReads,
      notices: [...new Set(notices)],
    }),
  );
  await act(async () => root.unmount());
  process.exit(0);
}
if (grant || post) {
  await act(async () => pending.resolve());
  const blocked = {
    type: "permission.blocked",
    agentId: "item",
    agentName: "Planner",
    threadId: "thread",
    toolName: "write",
    timestamp: "first",
    allowAlways: true,
  };
  if (grant) {
    await act(async () => event(blocked));
    if (scenario.endsWith("queue")) await act(async () => event({ ...blocked, toolName: "read" }));
  } else {
    await act(async () => view.onSelectChannel("item"));
    await act(async () => {
      view.onPickAttachment("item");
      view.onChangeDraft("item", "  Update  ");
      view.onChangeReplyTarget?.("item", { id: "quote", senderName: "Planner", content: "Earlier" });
    });
  }
  const initial = view;
  const button = grants[grants.length - 1];
  const execute = () => (grant ? button() : initial.onSendPost("item", "quote"));
  if (scenario.endsWith("flight") || scenario.endsWith("cached"))
    await act(async () => current.setSessionAdminPin("valid"));
  await act(async () => {
    execute();
    if (scenario.endsWith("double")) execute();
    if (scenario.endsWith("queue")) grants[grants.length - 2]();
  });
  const firstLabel = current.pendingAdminPinChallenge?.prompt?.label;
  if (scenario.endsWith("dismiss")) await act(async () => dismiss());
  if (scenario.endsWith("replace") || scenario.endsWith("grant-flight"))
    await act(async () => event({ ...blocked, timestamp: "second" }));
  if (scenario.endsWith("deleted"))
    await act(async () =>
      event(
        grant ? { type: "agent.deleted", agentId: "item" } : { type: "channel.deleted", channelId: "item" },
      ),
    );
  if (scenario.endsWith("quote"))
    await act(async () => event({ type: "channel.message.deleted", channelId: "item", messageId: "quote" }));
  if (scenario.endsWith("switch") || scenario.endsWith("late"))
    await act(async () => view.onSelectChannel("other"));
  if (scenario.endsWith("edited") || scenario.endsWith("post-flight"))
    await act(async () => view.onChangeDraft("item", "New draft"));
  if (scenario.endsWith("post-flight"))
    await act(async () =>
      view.onChangeReplyTarget?.("item", { id: "new", senderName: "Planner", content: "New" }),
    );
  if (scenario.endsWith("attachment") || scenario.endsWith("refile-flight"))
    await act(async () => view.onRemoveAttachment("item", "file-1"));
  if (scenario.endsWith("refile-flight")) await act(async () => view.onPickAttachment("item"));
  if (scenario.endsWith("route"))
    await act(async () =>
      event({ type: "channel.upserted", channel: { ...initial.channels[0], mirrorToBridge: true } }),
    );
  if (scenario.endsWith("unread"))
    await act(async () =>
      event({ type: "channel.message", message: { id: "other", channelId: "item" }, unreadCount: 2 }),
    );
  if (scenario.endsWith("lock")) {
    locked = true;
    await redraw();
    locked = false;
    await redraw();
    await act(async () => execute());
  }
  if (scenario.endsWith("tab")) {
    tab = grant ? "channels" : "agents";
    await redraw();
  }
  if (scenario.endsWith("host")) {
    await act(async () => current.switchHost("B"));
    await act(async () => current.switchHost("A"));
    await act(async () => execute());
  }
  await act(async () => latest.resolve());
  const counts = [];
  const labels = [];
  for (let i = 0; i < 2; i++) {
    labels.push(current.pendingAdminPinChallenge?.prompt?.label ?? null);
    if (current.pendingAdminPinChallenge)
      await act(async () =>
        current.resolveAdminPinChallenge(scenario.endsWith("cancel") ? null : { pin: "valid" }),
      );
    counts.push(retries.length);
  }
  console.log(
    JSON.stringify({
      attempts,
      retries,
      counts,
      labels,
      firstLabel,
      bodies,
      files: view?.channelAttachments.item?.map((file) => file.id) ?? [],
      pinVisible,
      draft: view?.channelDrafts.item,
      reply: view?.replyTargetByChannel?.item?.id ?? null,
      messages: view?.channelMessagesById.item?.map((m) => m.id) ?? [],
      busy: view?.sendingChannelId,
      remaining: current.blockedPermissionNotices.map((n) => n.timestamp),
      denied: notices.includes("Host policy denied"),
    }),
  );
  await act(async () => root.unmount());
  process.exit(0);
}
if (automation) {
  await act(async () => pending.resolve());
  if (scenario.includes("workflow-run"))
    await act(async () => automationView.onChangeWorkflowInput("flow", "  release  "));
  if (scenario.endsWith("cached") || scenario.endsWith("expire") || scenario.endsWith("inflight"))
    await act(async () => current.setSessionAdminPin("valid"));
  const initial = automationView;
  const execute = () => {
    if (scenario.includes("workflow-run")) initial.onRunWorkflow("flow");
    else if (scenario.includes("workflow-delete")) initial.onDeleteWorkflow(workflow);
    else if (scenario.includes("workflow-resume"))
      initial.onResumeWorkflowRun(interrupted, !scenario.endsWith("safe"));
    else if (scenario.includes("activate")) initial.onToggleRoutine(routine, true);
    else if (scenario.endsWith("pause")) initial.onToggleRoutine(routine, false);
    else initial.onRunRoutine("job");
  };
  await act(async () => {
    execute();
    if (scenario.endsWith("double")) execute();
    if (scenario.endsWith("queue")) initial.onDeleteRoutine(initial.routines[1]);
  });
  if (scenario.endsWith("expire")) await act(async () => current.clearSessionAdminPins());
  if (scenario.endsWith("changed"))
    await act(async () => event({ type: "routine.updated", routine: { ...routine, prompt: "New task" } }));
  if (scenario.endsWith("revised") || scenario.endsWith("refresh"))
    await act(async () => {
      workflow = { ...workflow, graphRevision: scenario.endsWith("revised") ? 2 : 1 };
      event({ type: "workflow.run.updated", run: { ...interrupted } });
    });
  if (scenario.endsWith("completed"))
    await act(async () => {
      interrupted = { ...interrupted, status: "completed" };
      event({ type: "workflow.run.updated", run: interrupted });
    });
  if (scenario.endsWith("lock") || scenario.endsWith("late-pin")) {
    locked = true;
    await redraw();
    locked = false;
    await redraw();
  }
  if (scenario.endsWith("tab")) {
    tab = "channels";
    await redraw();
  }
  if (scenario.endsWith("host") || scenario.endsWith("late-preview") || scenario.endsWith("inflight")) {
    await act(async () => current.switchHost("B"));
    await act(async () => current.switchHost("A"));
    if (scenario.endsWith("host")) await act(async () => execute());
  }
  await act(async () => latest.resolve());
  await act(async () => {
    if (scenario.endsWith("decline")) cancelImpact?.();
    confirmImpact?.();
    if (scenario.endsWith("double")) confirmImpact?.();
  });
  const labels = [];
  const counts = [];
  for (let i = 0; i < 2; i++) {
    labels.push(current.pendingAdminPinChallenge?.prompt?.label ?? null);
    if (current.pendingAdminPinChallenge)
      await act(async () =>
        current.resolveAdminPinChallenge(scenario.endsWith("cancel") ? null : { pin: "valid" }),
      );
    counts.push(retries.length);
  }
  console.log(
    JSON.stringify({
      attempts,
      retries,
      labels,
      counts,
      bodies,
      pinVisible,
      previews,
      confirmation: Boolean(confirmImpact),
      denied: notices.includes("Host only"),
      runs: automationView.workflowRuns?.map((r) => r.id),
      busy: automationView.runningRoutineId,
      routines: automationView.routines?.map((r) => r.id),
    }),
  );
  await act(async () => root.unmount());
  process.exit(0);
}
if (approvals) {
  const input = { interactionId: request.id, approved: true };
  const decision = { draftId: draft.id, decision: "approve" } as const;
  const resolved = () => event({ type: "interaction.resolved", interactionId: request.id });
  const update = (id: string, status: string) =>
    event({ type: "governance.draft.updated", draft: { ...draft, id, status } });
  const labels: Array<string | null> = [];
  const retryCounts: number[] = [];
  const snapshot = () => {
    labels.push(current.pendingAdminPinChallenge?.prompt?.label ?? null);
    retryCounts.push(retries.length);
  };
  const confirm = () =>
    act(async () => {
      if (!current.pendingAdminPinChallenge) return;
      current.setSessionAdminPin("valid");
      current.resolveAdminPinChallenge({ pin: "valid" });
    });
  const errors: string[] = [];
  const submit = (interactionId = "item") => {
    const resolve = agentScreen ? resolveCard : view.onResolveInteraction;
    void resolve({ interactionId, approved: true }).catch((err) => errors.push(err.message));
  };
  let prompted = false;
  let staleResult = false;
  let failures = 0;
  switch (scenario) {
    case "approval-events":
      await act(async () => {
        resolved();
        const added = { type: "interaction.requested", interaction: { ...request, id: "new" } };
        event(added);
        event(added);
        update("item", "expired");
        update("new", "pending");
        update("new", "pending");
      });
      break;
    case "approval-local":
      await act(async () => {
        await current.resolveInteraction(input);
        await current.resolveGovernanceDraft(decision);
      });
      break;
    case "approval-unavailable":
    case "approval-legacy":
      await act(async () => pending.resolve());
      await act(async () => view.onRefresh());
      break;
    case "approval-manual":
      await act(async () => changeConnection("connected"));
      await act(async () => view.onRefresh());
      break;
    case "approval-resume":
      await act(async () => changeConnection("connected"));
      await act(async () => {
        changeAppState("background");
        changeAppState("active");
      });
      break;
    case "approval-error": {
      await act(async () => pending.resolve());
      const stale = Promise.allSettled([current.refreshInteractions(), current.refreshGovernanceDrafts()]);
      await act(async () => {
        await Promise.all([current.refreshInteractions(), current.refreshGovernanceDrafts()]);
        latest.resolve();
        failures = (await stale).filter((r) => r.status === "rejected").length;
      });
      break;
    }
    case "approval-switch": {
      const old = current;
      await act(async () => current.switchHost("B"));
      await act(async () => current.switchHost("A"));
      await act(async () => {
        await old.refreshInteractions();
        await old.refreshGovernanceDrafts();
        await old.resolveInteraction(input);
        await old.resolveGovernanceDraft(decision);
      });
      break;
    }
    case "approval-inflight": {
      const response = current.resolveGovernanceDraft(decision);
      await act(async () => current.switchHost("B"));
      await act(async () => {
        latest.resolve();
        staleResult = Boolean(await response);
      });
      break;
    }
    default: {
      await act(async () => pending.resolve());
      if (scenario === "approval-draft-retry" || scenario === "approval-draft-expire") {
        await act(async () => current.setSessionAdminPin("expired"));
      }
      if (scenario === "approval-draft-lock" || scenario === "approval-draft-cached")
        await act(async () => current.setSessionAdminPin("valid"));
      const approve = approveDraft;
      if (scenario === "approval-draft-lock") await act(async () => current.clearSessionAdminPins());
      await act(async () => {
        if (draftScreen) {
          if (scenario === "approval-draft-reject") rejectDraft();
          else approve();
          if (scenario === "approval-draft-double") rejectDraft();
        } else {
          submit();
          if (scenario === "approval-double") submit();
        }
      });
      prompted = Boolean(current.pendingAdminPinChallenge) || pinVisible;
      snapshot();
      if (scenario === "approval-queue" || scenario === "approval-next")
        await act(async () => submit("other"));
      const previous = current.resolveAdminPinChallenge;
      if (["approval-pin", "approval-late", "approval-next"].includes(scenario))
        await act(async () => resolved());
      if (scenario === "approval-refresh") await act(async () => current.refreshInteractions());
      if (scenario === "approval-next") await act(async () => previous({ pin: "valid" }));
      if (scenario === "approval-draft-pin" || scenario === "approval-draft-expire")
        await act(async () => update("item", "invalidated"));
      if (["approval-cancel", "approval-draft-cancel", "approval-draft-lock"].includes(scenario))
        await act(async () => current.resolveAdminPinChallenge(null));
      if (scenario === "approval-host") {
        await act(async () => current.switchHost("B"));
        await act(async () => current.switchHost("A"));
      }
      await act(async () => latest.resolve());
      snapshot();
      await confirm();
      snapshot();
      await confirm();
    }
  }
  await act(async () => pending.resolve());
  console.log(
    JSON.stringify({
      requests: current.pendingInteractions.map((row) => row.id),
      drafts: current.governanceDrafts.map((row) => [row.id, row.status]),
      agent: current.agents[0]?.name,
      submissions,
      interactionReads,
      draftReads,
      failures,
      prompted,
      sawError,
      pinVisible: pinVisible || Boolean(current.pendingAdminPinChallenge),
      labels,
      attempts,
      retries,
      retryCounts,
      errors,
      pinInBody,
      sessionUpdated: current.sessionAdminPin === "valid",
      staleResult,
    }),
  );
  await act(async () => root.unmount());
  process.exit(0);
}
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
    case "agent-deleted-channel-sync":
      event({ type: "agent.deleted", agentId: item.id });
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
