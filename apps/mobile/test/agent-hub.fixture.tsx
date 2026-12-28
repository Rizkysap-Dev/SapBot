// Exercise the provider and hub together with controlled network and socket ordering.
import { mock } from "bun:test";
import { act } from "react";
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
const agentScreen = draftScreen || scenario === "approval-agent";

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
    if (automation && typeof children === "string") notices.push(children);
    if (children === "Agent reload failed" || children === "Draft reload failed") sawError = true;
    return null;
  },
  TextInput: empty,
  Pressable: empty,
  FlatList: ({ ListHeaderComponent }) => ListHeaderComponent,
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
local("i18n.ts", { useI18n: () => ({ language: "en", strings: {}, t: noop }) });
local("components/AppPinLockGate.tsx", { useOptionalAppPinLock: () => ({ locked }) });
local("components/MobileShell.tsx", { HorizonShell: children });
local("components/MobileMotion.tsx", {
  MotionPressable: ({ children, onPress }) => {
    if (children?.props?.children === "Approve") approveDraft = onPress;
    if (children?.props?.children === "Reject") rejectDraft = onPress;
    return null;
  },
  MotionEntrance: automation ? children : empty,
});
local("components/MobileBotAvatar.tsx", { MobileBotAvatar: empty, MobileChannelCluster: empty });
local("components/MobileIcons.tsx", { MobileIcon: empty });
local("components/MobileInteractionCard.tsx", {
  MobileInteractionCard: ({ onResolve }) => {
    resolveCard = onResolve;
    return null;
  },
});
for (const name of ["BiometricRemotePinButton", "ExpandableTextArea"]) {
  local(`components/${name}.tsx`, { [name]: empty });
}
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
  KeyboardSheetModal: ({ visible, contentContainerStyle }) => {
    if (!contentContainerStyle) pinVisible = visible;
    return null;
  },
});
local("components/agents/shared.ts", {
  createAgentsSharedStyles: () => ({}),
  confirmDestructiveAction: ({ onConfirm, onCancel }) => {
    cancelImpact = onCancel;
    confirmImpact = onConfirm;
  },
  isAdminPinRequiredError: (error) => error.status === 403,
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
  { id: "item", name, unreadCount: 0, memberAgentIds: [] },
  { id: "other", name: "other", memberAgentIds: [] },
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
    if (scenario === "manual-error" && n > 1) throw new Error("Agent reload failed");
    if (scenario === "created-offline" && n > 1) throw new Error("Offline");
    if (n === 1) {
      await pending.promise;
      if (scenario === "late-auth" || scenario === "current-auth") throw new BridgeHttpError(401, "Revoked");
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
  listRoutines = async () => (automation ? [routine, { ...routine, id: "other", name: "Archive" }] : []);
  listRoutineFlowLinks = async () => [];
  listWorkflowsWithRuns = async () => {
    if (automation) return { workflows: [workflow], runs: [interrupted] };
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
if (automation) {
  await act(async () => pending.resolve());
  const redraw = () =>
    act(async () =>
      root.render(
        <HostProvider>
          <Capture />
        </HostProvider>,
      ),
    );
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
