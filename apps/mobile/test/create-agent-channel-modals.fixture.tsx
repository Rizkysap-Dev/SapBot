// Isolate React Native, Host, and Turbo confirmation mocks from the other Mobile tests.
import { mock } from "bun:test";
import type { Agent, Channel, ProviderAvailability } from "@sapbot/contracts";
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
  onLongPress?: () => void;
}

interface RecordedInput {
  placeholder: string;
  value: string;
  onChangeText?: (v: string) => void;
  onSubmitEditing?: () => void;
}

interface RecordedSwitch {
  value: boolean;
  onValueChange?: (v: boolean) => void;
}

const recorded = {
  pressables: [] as RecordedPressable[],
  inputs: [] as RecordedInput[],
  switches: [] as RecordedSwitch[],
  texts: [] as string[],
};

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.inputs.length = 0;
  recorded.switches.length = 0;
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

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: { alert: noop },
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  View: ({ children }: { children?: ReactNode }) => children ?? null,
  Switch: ({ value, onValueChange }: { value: boolean; onValueChange?: (v: boolean) => void }) => {
    recorded.switches.push({ value, onValueChange });
    return null;
  },
  Pressable: ({
    children,
    disabled,
    onPress,
    onLongPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
    onLongPress?: () => void;
    accessibilityLabel?: string;
  }) => {
    recorded.pressables.push({
      label: flattenText(children) || accessibilityLabel || "",
      accessibilityLabel: accessibilityLabel ?? "",
      disabled,
      onPress,
      onLongPress,
    });
    return children ?? null;
  },
  Text: ({ children }: { children?: ReactNode }) => {
    const text = flattenText(children);
    if (text) recorded.texts.push(text);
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

mock.module("../src/components/KeyboardSheetModal", () => ({
  KeyboardSheetModal: ({
    visible,
    header,
    children,
  }: {
    visible: boolean;
    header?: ReactNode;
    children?: ReactNode;
  }) => {
    sheetVisible = visible;
    if (!visible) return null;
    resetRecorded();
    return (
      <>
        {header}
        {children}
      </>
    );
  },
}));

mock.module("../src/components/ExpandableTextArea", () => ({
  ExpandableTextArea: ({
    placeholder,
    value,
    onChangeText,
  }: {
    placeholder?: string;
    value: string;
    onChangeText: (v: string) => void;
  }) => {
    recorded.inputs.push({
      placeholder: placeholder ?? "",
      value,
      onChangeText,
    });
    return null;
  },
}));

mock.module("../src/components/BiometricRemotePinButton", () => ({
  BiometricRemotePinButton: ({
    disabled,
    onUnlocked,
  }: {
    disabled?: boolean;
    onUnlocked: (pin: string) => void;
  }) => {
    recorded.pressables.push({
      label: "Biometric Unlock",
      accessibilityLabel: "Biometric Unlock",
      disabled,
      onPress: () => onUnlocked("998877"),
    });
    return null;
  },
}));

mock.module("../src/components/MobileIcons", () => ({
  MobileIcon: ({ name }: { name: string }) => name,
}));

let turboConfirmImpl: () => Promise<boolean> = async () => true;
mock.module("../src/components/turboWarning", () => ({
  confirmTurboModeEnable: () => turboConfirmImpl(),
}));

let locked = false;
let sheetVisible = false;
mock.module("../src/components/AppPinLockGate", () => ({ useOptionalAppPinLock: () => ({ locked }) }));
mock.module("../src/pairingDiagnostics", () => ({ assertAllowedEndpointTransport: noop }));
const { BridgeHttpError, SapBotMobileClient } = await import("../src/client");

mock.module("../src/theme", () => ({
  useHorizonPalette: () => ({
    mode: "dark",
    canvas: "#05060A",
    surface: "#11131B",
    surfaceActive: "#1E2436",
    card: "#161923",
    border: "#25293A",
    borderStrong: "#353B52",
    text: "#FFFFFF",
    textSecondary: "#C5CBE0",
    textMuted: "#9BA3B8",
    textSubtle: "#7A8298",
    accent: "#6C8CFF",
    accentSoft: "#8EA6FF",
    amber: "#F59E0B",
    emerald: "#10B981",
    danger: "#EF4444",
    sky: "#38BDF8",
    dockActiveBg: "#6C8CFF",
    dockActiveFg: "#FFFFFF",
  }),
}));

const mockI18nApi = {
  language: "en" as const,
  strings: {
    close: "Close",
    hubCreateBotTitle: "Create Agent",
    hubCloseCreateBotA11y: "Close Create Agent",
    hubBotNameLabel: "Agent Name",
    hubBotNamePlaceholder: "Enter agent name",
    hubBotRoleLabel: "Role",
    hubBotRolePlaceholder: "Enter role",
    settingsSystemPromptPlaceholder: "Enter system prompt",
    hubBotProviderLabel: "Provider",
    hubBotRefreshLive: "Refresh Live",
    hubBotRefreshing: "Refreshing...",
    hubBotRefreshModelsFailed: "Failed to refresh models",
    hubBotModelLiveTag: " (Live)",
    hubBotModelBadgeNew: " NEW",
    hubBotCustomModelPlaceholder: "Custom model ID",
    hubBotPermModeLabel: "Permission Mode",
    hubBotPermWorkspace: "Workspace Only",
    hubBotPermAsk: "Ask",
    hubBotPermFull: "Full Access",
    hubBotPermTurbo: "Turbo",
    hubBotPinUnsetVps: "Admin PIN unset on VPS",
    hubBotPinUnsetMac: "Admin PIN unset on Mac",
    hubBotPinPlaceholder: "Enter Host Admin PIN",
    hubBotNameRequired: "Agent name is required",
    chatAdminPinRejected: "Admin PIN rejected",
    chatAdminPinRequiredTitle: "Admin PIN Required",
    hubCreateBotFailed: "Failed to create agent",
    hubCreateBotBtn: "Create Bot",
    hubCreatingBtn: "Creating...",
    hubCreateChannelTitle: "Create Channel",
    hubCloseCreateChannelA11y: "Close Create Channel",
    hubChannelNameLabel: "Channel Name",
    hubChannelNamePlaceholder: "Enter channel name",
    hubChannelTopicLabel: "Topic",
    hubChannelTopicPlaceholder: "Enter topic",
    hubChannelNameRequired: "Channel name is required",
    hubCreateChannelFailed: "Failed to create channel",
    hubCreateChannelSubmit: "Create Channel Submit",
  },
  t: (key: string, params?: Record<string, string | number>) => {
    if (key === "hubBotPinNeededError") return `PIN needed for ${params?.host ?? "host"}`;
    if (key === "hubBotPinRequiredTitle") return `Admin PIN for ${params?.host ?? "host"}`;
    if (key === "hubBotModelLabel") return `Models (${params?.shown ?? 0}/${params?.total ?? 0})`;
    if (key === "hubBotSearchModelPlaceholder") return `Search ${params?.provider ?? "provider"} models`;
    if (key === "hubBotNoModelMatch") return `No models matching ${params?.query ?? ""}`;
    if (key === "hubChannelMembersLabel") return `Members (${params?.count ?? 0})`;
    return key;
  },
};

mock.module("../src/i18n", () => ({
  useI18n: () => mockI18nApi,
}));

let currentHostCtx = {
  host: { id: "host-a", name: "Host A", mode: "vps" as const },
  hostPlatform: "linux" as string | null,
  sessionAdminPin: "",
  setSessionAdminPin: noop as (pin: string) => void,
};

mock.module("../src/context/HostContext", () => ({
  useHost: () => currentHostCtx,
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function findButton(labelIncludes: string): RecordedPressable {
  const found = recorded.pressables.find(
    (p) => p.label.includes(labelIncludes) || p.accessibilityLabel.includes(labelIncludes),
  );
  if (!found) {
    throw new Error(
      `Button "${labelIncludes}" not found. Available: ${recorded.pressables
        .map((p) => `${p.label}|${p.accessibilityLabel}`)
        .join(", ")}`,
    );
  }
  return found;
}

function findInput(placeholderIncludes: string): RecordedInput {
  const found = recorded.inputs.find((i) => i.placeholder.includes(placeholderIncludes));
  if (!found) {
    throw new Error(
      `Input "${placeholderIncludes}" not found. Available: ${recorded.inputs.map((i) => i.placeholder).join(", ")}`,
    );
  }
  return found;
}

const PROVIDERS_A: ProviderAvailability[] = [
  {
    id: "openai",
    displayName: "OpenAI",
    available: true,
    models: ["gpt-5.3", "gpt-5.4"],
    modelSource: "live",
  } as ProviderAvailability,
];

const PROVIDERS_B: ProviderAvailability[] = [
  {
    id: "anthropic",
    displayName: "Anthropic",
    available: true,
    models: ["claude-4-sonnet"],
    modelSource: "live",
  } as ProviderAvailability,
];

const AGENTS_A: Agent[] = [
  { id: "agent-a1", name: "Alpha" } as Agent,
  { id: "agent-a2", name: "Beta" } as Agent,
  { id: "agent-a3", name: "Charlie" } as Agent,
];

const AGENTS_B: Agent[] = [
  { id: "agent-b1", name: "Gamma" } as Agent,
  { id: "agent-b2", name: "Delta" } as Agent,
];

function makeAgent(id = "ag-1", name = "Bot"): Agent {
  return { id, name } as Agent;
}

function makeChannel(id = "ch-1", name = "Room"): Channel {
  return { id, name } as Channel;
}

function makePinError(code: "ADMIN_PIN_REQUIRED" | "ADMIN_PIN_NOT_CONFIGURED", msg: string) {
  return new BridgeHttpError(403, msg, { code });
}

function makeMockClient(overrides: Record<string, unknown> = {}) {
  return {
    listProviders: async () => [],
    getAdminPinStatus: async () => ({ configured: true }),
    createAgent: async (input: Record<string, unknown>) =>
      makeAgent("ag-created", String(input.name ?? "Bot")),
    createChannel: async (input: Record<string, unknown>) =>
      makeChannel("ch-created", String(input.name ?? "Room")),
    ...overrides,
  } as unknown as Parameters<
    typeof import("../src/components/agents/CreateAgentModal").CreateAgentModal
  >[0]["client"];
}

async function main() {
  const { CreateAgentModal } = await import("../src/components/agents/CreateAgentModal");
  const { CreateChannelModal } = await import("../src/components/agents/CreateChannelModal");

  if (scenario.startsWith("creation:")) {
    const [, kind, mode] = scenario.split(":");
    const agent = kind === "agent";
    const pin = deferred<{ pin: string } | null>();
    const response = deferred<void>();
    const labels: string[] = [];
    const signals: AbortSignal[] = [];
    const attempts: { name: string; pin: string; permissionMode?: string; memberAgentIds?: string[] }[] = [];
    let created = 0;
    let closed = 0;
    let visible = true;
    let pinWrites = 0;
    let agents = AGENTS_A;
    let providers = mode === "custom" ? [{ ...PROVIDERS_A[0], id: "custom:local" }] : PROVIDERS_A;
    const prompt = async ({ prompt }: { prompt?: { label: string; signal: AbortSignal } }) => {
      labels.push(prompt?.label ?? "unnamed");
      if (prompt) signals.push(prompt.signal);
      return pin.promise;
    };
    currentHostCtx.sessionAdminPin = ["replace", "expire", "cleared", "denied"].includes(mode) ? "old" : "";
    currentHostCtx.setSessionAdminPin = () => {
      pinWrites++;
    };
    currentHostCtx.requestAdminUnlock = prompt;
    function makeClient(host: string) {
      const client = new SapBotMobileClient({ url: `https://${host}.invalid`, token: "test" } as never);
      client.setAdminPinChallengeHandler(prompt);
      client.listProviders = async () => [];
      client.getAdminPinStatus = async () => ({ configured: mode !== "unconfigured" });
      return client;
    }
    const first = makeClient("a");
    let client = first;
    globalThis.fetch = (async (_url: string, init: { body: string; headers: Record<string, string> }) => {
      const body = JSON.parse(init.body);
      const header = init.headers["X-SapBot-Admin-Pin"] ?? "";
      attempts.push({ ...body, pin: header });
      if (["late", "flight", "cleared", "resubmit"].includes(mode)) await response.promise;
      if (mode === "denied") return Response.json({ error: "Host policy denied" }, { status: 403 });
      if (mode === "unset")
        return Response.json(
          { code: "ADMIN_PIN_NOT_CONFIGURED", error: "Admin PIN not configured" },
          { status: 403 },
        );
      if (
        mode === "reject" ||
        (!["plain", "flight", "cleared", "resubmit"].includes(mode) && header !== "valid")
      )
        return Response.json({ code: "ADMIN_PIN_REQUIRED", error: "Admin PIN required" }, { status: 403 });
      if (mode === "invalid") return Response.json({});
      return Response.json({ [kind]: { id: "new", ...body } });
    }) as unknown as typeof fetch;

    const render = () =>
      act(async () => {
        const props = {
          visible,
          client,
          onClose: () => {
            closed++;
          },
          onCreated: () => {
            created++;
          },
        };
        root.render(
          agent ? (
            <CreateAgentModal
              {...props}
              providers={providers}
              isVpsHost
              hostShortLabel="Host"
              onProvidersUpdated={noop}
            />
          ) : (
            <CreateChannelModal {...props} agents={agents} />
          ),
        );
      });
    const nameField = agent ? "Enter agent name" : "Enter channel name";
    const name = agent ? "Builder" : "Release";
    const submitTitle = agent ? "Create Bot" : "Create Channel Submit";
    await render();
    await act(async () => findInput(nameField).onChangeText?.(name));
    if (["turbo", "turboCancel", "unconfigured", "reject", "turboSwitch"].includes(mode))
      await act(async () => findButton("Turbo").onPress?.());
    if (mode === "removedBefore" || mode === "recover") {
      agents = AGENTS_A.slice(1);
      await render();
    }
    if (mode === "recover")
      await act(async () =>
        recorded.pressables.find((p) => p.label.includes("Remove unavailable agent"))?.onPress?.(),
      );
    if (mode === "members") {
      await act(async () => {
        findButton("Alpha").onPress?.();
        findButton("Beta").onPress?.();
      });
    }
    const submit = findButton(submitTitle).onPress;
    if (!submit) throw new Error("Missing creation handler");
    const reopen = async () => {
      visible = false;
      await render();
      visible = true;
      await render();
      await act(async () => findInput(nameField).onChangeText?.("New draft"));
    };
    if (mode === "stale") await reopen();
    if (mode === "expire") {
      currentHostCtx.sessionAdminPin = "";
      await render();
    }
    await act(async () => {
      submit();
      if (mode === "double") submit();
    });
    const before = attempts.length;
    let hidden = false;
    if (mode === "cancel") {
      currentHostCtx.pendingAdminPinChallenge = { id: "test" };
      await render();
      hidden = !sheetVisible;
      currentHostCtx.pendingAdminPinChallenge = null;
      await render();
    }
    if (mode === "host" || mode === "late" || mode === "turboSwitch") {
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
    if (mode === "reopen") await reopen();
    if (mode === "close") await act(async () => findButton("Close Create").onPress?.());
    if (mode === "edit" || mode === "flight" || mode === "resubmit")
      await act(async () => findInput(nameField).onChangeText?.("Revised"));
    if (mode === "resubmit") {
      const button = recorded.pressables.find((p) => p.label === submitTitle || p.label === "Creating...");
      if (!button) throw new Error("Missing submit button");
      await act(async () => button.onPress?.());
    }
    if (mode === "option") await act(async () => findButton(agent ? "Ask" : "Restricted").onPress?.());
    if (mode === "refresh") {
      agents = AGENTS_A.map((a) => ({ ...a }));
      providers = PROVIDERS_A.map((p) => ({ ...p }));
      await render();
    }
    if (mode === "gone") {
      agents = AGENTS_A.slice(1);
      providers = PROVIDERS_B;
      await render();
    }
    if (mode === "cleared") {
      currentHostCtx.sessionAdminPin = "";
      await render();
    }
    if (mode === "unmount") await act(async () => root.unmount());
    await act(async () => response.resolve());
    const aborted = signals.map((signal) => signal.aborted);
    await act(async () => pin.resolve(mode === "cancel" || mode === "turboCancel" ? null : { pin: "valid" }));
    console.log(
      JSON.stringify({
        created,
        closed,
        attempts,
        labels,
        aborted,
        before,
        pinWrites,
        hidden,
        name: recorded.inputs.find((i) => i.placeholder.includes(nameField))?.value,
        inline: recorded.inputs.some((i) => i.placeholder.includes("Host Admin PIN")),
        denied: recorded.texts.includes("Host policy denied"),
        unset: recorded.texts.includes("Admin PIN unset on VPS"),
      }),
    );
    return;
  }

  // ---------------------------------------------------------------------------
  // CreateAgentModal scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "agent-host-switch-resets-drafts-and-stale-probes") {
    const providersA = deferred<ProviderAvailability[]>();
    const pinStatusA = deferred<{ configured: boolean }>();
    let hostBProvidersUpdatedCalls = 0;

    const clientA = makeMockClient({
      listProviders: () => providersA.promise,
      getAdminPinStatus: () => pinStatusA.promise,
      createAgent: async () => {
        throw makePinError("ADMIN_PIN_REQUIRED", "Host A PIN required");
      },
    });
    const clientB = makeMockClient({
      listProviders: async () => [],
      getAdminPinStatus: async () => ({ configured: true }),
    });

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientA}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Host A Bot");
      findInput("Enter system prompt").onChangeText?.("Host A Secret Prompt");
    });
    await act(async () => {
      findButton("Create Bot").onPress?.();
    });
    await flush();

    // Switch to Host B while Host A's listProviders and getAdminPinStatus are still pending.
    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientB}
          providers={PROVIDERS_B}
          isVpsHost
          hostShortLabel="Host B"
          onClose={noop}
          onProvidersUpdated={() => {
            hostBProvidersUpdatedCalls += 1;
          }}
          onCreated={noop}
        />,
      );
    });
    await flush();

    const nameOnHostB = findInput("Enter agent name").value;
    const promptOnHostB = findInput("Enter system prompt").value;
    const errorVisibleOnHostB = recorded.texts.some((txt) => txt.includes("Host A PIN required"));

    // Resolve Host A's slow listProviders & getAdminPinStatus({ configured: false }).
    await act(async () => {
      providersA.resolve(PROVIDERS_A);
      pinStatusA.resolve({ configured: false });
      await Promise.resolve();
    });
    await flush();

    // Select Full Access (requires Admin PIN) + type name on Host B -> Create Bot must NOT be disabled!
    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Host B Bot");
      findButton("Full Access").onPress?.();
    });
    await flush();
    const createDisabledAfterStalePinStatus = Boolean(findButton("Create Bot").disabled);

    console.log(
      JSON.stringify({
        nameOnHostB,
        promptOnHostB,
        errorVisibleOnHostB,
        hostBProvidersUpdatedCalls,
        createDisabledAfterStalePinStatus,
      }),
    );
    return;
  }

  if (scenario === "agent-double-tap-create") {
    let createAgentCalls = 0;
    const createD = deferred<Agent>();
    const clientA = makeMockClient({
      createAgent: () => {
        createAgentCalls += 1;
        return createD.promise;
      },
    });

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientA}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Double Tap Bot");
    });
    const submitBtn = findButton("Create Bot");
    act(() => {
      submitBtn.onPress?.();
      submitBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      createD.resolve(makeAgent());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ createAgentCalls }));
    return;
  }

  if (scenario === "agent-double-tap-refresh-and-stale-refresh") {
    let totalRefreshCalls = 0;
    let hostBProvidersUpdatedFromStale = 0;
    const refresh1 = deferred<ProviderAvailability[]>();
    const refresh2 = deferred<ProviderAvailability[]>();

    const clientA = makeMockClient({
      listProviders: () => {
        totalRefreshCalls += 1;
        if (totalRefreshCalls === 1) return Promise.resolve([]); // mount refresh
        if (totalRefreshCalls === 2) return refresh1.promise;
        return refresh2.promise;
      },
    });
    const clientB = makeMockClient({
      listProviders: async () => [],
    });

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientA}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();

    // Part A: Rapid double tap on Refresh Live -> only 1 manual call!
    const refreshBtn = findButton("Refresh Live");
    act(() => {
      refreshBtn.onPress?.();
      refreshBtn.onPress?.();
    });
    await flush();
    const manualRefreshCalls = totalRefreshCalls - 1;

    // Switch to Host B while refresh1 is pending -> resolve refresh1 -> must NOT call Host B onProvidersUpdated!
    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientB}
          providers={PROVIDERS_B}
          isVpsHost
          hostShortLabel="Host B"
          onClose={noop}
          onProvidersUpdated={() => {
            hostBProvidersUpdatedFromStale += 1;
          }}
          onCreated={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      refresh1.resolve(PROVIDERS_A);
      await Promise.resolve();
    });
    await flush();

    // Part B: Start another manual refresh on Host A, switch to Host B, reject Host A -> must NOT show Host A error on Host B!
    let clientACall = 0;
    const staleFailD = deferred<ProviderAvailability[]>();
    const clientAFail = makeMockClient({
      listProviders: () => {
        clientACall += 1;
        return clientACall === 1 ? Promise.resolve([]) : staleFailD.promise;
      },
    });
    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientAFail}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();
    act(() => {
      findButton("Refresh Live").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientB}
          providers={PROVIDERS_B}
          isVpsHost
          hostShortLabel="Host B"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      staleFailD.reject(new Error("Host A refresh failed"));
      await Promise.resolve();
    });
    await flush();

    const hostBHasErrorFromStaleRefresh = recorded.texts.some((txt) => txt.includes("Host A refresh failed"));

    console.log(
      JSON.stringify({
        manualRefreshCalls,
        hostBProvidersUpdatedFromStale,
        hostBHasErrorFromStaleRefresh,
      }),
    );
    return;
  }

  if (scenario === "agent-stale-create-across-host-switch-and-close") {
    let hostSwitchOnCreatedCalls = 0;
    let hostSwitchOnCloseCalls = 0;
    let hostSwitchSetPinCalls = 0;
    const create1 = deferred<Agent>();

    currentHostCtx = {
      ...currentHostCtx,
      sessionAdminPin: "1234",
      setSessionAdminPin: () => {
        hostSwitchSetPinCalls += 1;
      },
    };

    const clientA = makeMockClient({ createAgent: () => create1.promise });
    const clientB = makeMockClient();

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientA}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={() => {
            hostSwitchOnCloseCalls += 1;
          }}
          onProvidersUpdated={noop}
          onCreated={() => {
            hostSwitchOnCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Host A Bot");
    });
    act(() => {
      findButton("Create Bot").onPress?.();
    });
    await flush();

    // Switch to Host B before createAgent resolves.
    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientB}
          providers={PROVIDERS_B}
          isVpsHost
          hostShortLabel="Host B"
          onClose={() => {
            hostSwitchOnCloseCalls += 1;
          }}
          onProvidersUpdated={noop}
          onCreated={() => {
            hostSwitchOnCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      create1.resolve(makeAgent("ag-a"));
      await Promise.resolve();
    });
    await flush();

    // Part B: Close modal before createAgent resolves.
    let closeOnCreatedCalls = 0;
    let closeOnCloseCalls = 0;
    const create2 = deferred<Agent>();
    const clientC = makeMockClient({ createAgent: () => create2.promise });

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientC}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host C"
          onClose={() => {
            closeOnCloseCalls += 1;
          }}
          onProvidersUpdated={noop}
          onCreated={() => {
            closeOnCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();
    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Closing Bot");
    });
    act(() => {
      findButton("Create Bot").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible={false}
          client={clientC}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host C"
          onClose={() => {
            closeOnCloseCalls += 1;
          }}
          onProvidersUpdated={noop}
          onCreated={() => {
            closeOnCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      create2.resolve(makeAgent("ag-c"));
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        hostSwitchOnCreatedCalls,
        hostSwitchOnCloseCalls,
        hostSwitchSetPinCalls,
        closeOnCreatedCalls,
        closeOnCloseCalls,
      }),
    );
    return;
  }

  if (scenario === "agent-stale-403-does-not-wipe-new-host-pin") {
    const createD = deferred<Agent>();
    let hostBSessionPin = "2222";

    currentHostCtx = {
      ...currentHostCtx,
      sessionAdminPin: "1111",
      setSessionAdminPin: (pin) => {
        hostBSessionPin = pin;
      },
    };

    const clientA = makeMockClient({ createAgent: () => createD.promise });
    const clientB = makeMockClient();

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientA}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Host A Bot");
    });
    act(() => {
      findButton("Create Bot").onPress?.();
    });
    await flush();

    // Switch to Host B with valid session PIN "2222".
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B", mode: "vps" },
      sessionAdminPin: hostBSessionPin,
      setSessionAdminPin: (pin) => {
        hostBSessionPin = pin;
      },
    };
    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientB}
          providers={PROVIDERS_B}
          isVpsHost
          hostShortLabel="Host B"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();

    // Stale Host A 403 arrives -> must NOT wipe Host B's PIN or show PIN prompt!
    await act(async () => {
      createD.reject(makePinError("ADMIN_PIN_REQUIRED", "Host A Admin PIN invalid"));
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        hostBSessionPinAfterStale403: hostBSessionPin,
        hostBHasPinPrompt: recorded.texts.some((txt) => txt.includes("Admin PIN for Host B")),
        hostBHasError: recorded.texts.some((txt) => txt.includes("Host A Admin PIN invalid")),
      }),
    );
    return;
  }

  if (scenario === "agent-stale-turbo-confirm-aborted") {
    let turboConfirmCallsOnDoubleTap = 0;
    const turboD = deferred<boolean>();
    turboConfirmImpl = () => {
      turboConfirmCallsOnDoubleTap += 1;
      return turboD.promise;
    };

    let hostBSubmittedPermissionMode = "";
    const clientA = makeMockClient();
    const clientB = makeMockClient({
      createAgent: async (input: { permissionMode?: string }) => {
        hostBSubmittedPermissionMode = String(input.permissionMode ?? "");
        return makeAgent();
      },
    });

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientA}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();

    // Rapid double tap on Turbo chip -> only 1 confirmation dialog!
    const turboBtn = findButton("Turbo");
    act(() => {
      turboBtn.onPress?.();
      turboBtn.onPress?.();
    });
    await flush();

    // Switch to Host B while Host A's Turbo confirmation dialog is still open.
    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientB}
          providers={PROVIDERS_B}
          isVpsHost
          hostShortLabel="Host B"
          onClose={noop}
          onProvidersUpdated={noop}
          onCreated={noop}
        />,
      );
    });
    await flush();

    // Stale confirmation resolves true -> must NOT enable Turbo on Host B!
    await act(async () => {
      turboD.resolve(true);
      await Promise.resolve();
    });
    await flush();

    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Safe Host B Bot");
    });
    await act(async () => {
      findButton("Create Bot").onPress?.();
    });
    await flush();

    console.log(JSON.stringify({ turboConfirmCallsOnDoubleTap, hostBSubmittedPermissionMode }));
    return;
  }

  if (scenario === "agent-unmount-aborts-inflight-create") {
    let onCreatedCalls = 0;
    let onCloseCalls = 0;
    const createD = deferred<Agent>();
    const clientA = makeMockClient({ createAgent: () => createD.promise });

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientA}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={() => {
            onCloseCalls += 1;
          }}
          onProvidersUpdated={noop}
          onCreated={() => {
            onCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Unmount Bot");
    });
    act(() => {
      findButton("Create Bot").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(null);
    });
    await flush();

    await act(async () => {
      createD.resolve(makeAgent());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ onCreatedCalls, onCloseCalls }));
    return;
  }

  if (scenario === "agent-active-happy-path") {
    let createdPayload: Record<string, unknown> | null = null;
    let onCreatedCalls = 0;
    let onCloseCalls = 0;
    turboConfirmImpl = async () => true;

    currentHostCtx = {
      ...currentHostCtx,
      sessionAdminPin: "246810",
    };

    const clientA = makeMockClient({
      createAgent: async (input: Record<string, unknown>) => {
        createdPayload = input;
        return makeAgent("ag-happy", String(input.name ?? ""));
      },
    });

    await act(async () => {
      root.render(
        <CreateAgentModal
          visible
          client={clientA}
          providers={PROVIDERS_A}
          isVpsHost
          hostShortLabel="Host A"
          onClose={() => {
            onCloseCalls += 1;
          }}
          onProvidersUpdated={noop}
          onCreated={() => {
            onCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter agent name").onChangeText?.("Builder Bot");
      findInput("Enter role").onChangeText?.("Engineer");
      findInput("Search OpenAI models").onChangeText?.("5.4");
    });
    await flush();
    await act(async () => {
      findButton("gpt-5.4").onPress?.();
      findButton("Turbo").onPress?.();
    });
    await flush();
    await act(async () => {
      findButton("Create Bot").onPress?.();
    });
    await flush();

    console.log(JSON.stringify({ createdPayload, onCreatedCalls, onCloseCalls }));
    return;
  }

  // ---------------------------------------------------------------------------
  // CreateChannelModal scenarios
  // ---------------------------------------------------------------------------
  if (scenario === "channel-host-switch-resets-drafts-and-members") {
    let submittedPayloadOnHostB: Record<string, unknown> = {};
    const clientA = makeMockClient({
      createChannel: async () => {
        throw makePinError("ADMIN_PIN_REQUIRED", "Host A channel PIN required");
      },
    });
    const clientB = makeMockClient({
      createChannel: async (input: Record<string, unknown>) => {
        submittedPayloadOnHostB = input;
        return makeChannel("ch-b");
      },
    });

    await act(async () => {
      root.render(
        <CreateChannelModal visible client={clientA} agents={AGENTS_A} onClose={noop} onCreated={noop} />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Host A Room");
      findInput("Enter topic").onChangeText?.("Host A Topic");
      findInput("Shared rules").onChangeText?.("Host A Instructions");
      recorded.switches[1]?.onValueChange?.(true); // mirrorToBridge = true
    });
    await act(async () => {
      findButton("Create Channel Submit").onPress?.();
    });
    await flush();

    // Switch to Host B while modal is still open!
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B", mode: "vps" },
    };
    await act(async () => {
      root.render(
        <CreateChannelModal visible client={clientB} agents={AGENTS_B} onClose={noop} onCreated={noop} />,
      );
    });
    await flush();

    const nameOnHostB = findInput("Enter channel name").value;
    const topicOnHostB = findInput("Enter topic").value;
    const instructionsOnHostB = findInput("Shared rules").value;
    const mirrorSwitchOnHostB = Boolean(recorded.switches[1]?.value);
    const pinPromptVisibleOnHostB = recorded.texts.some((txt) => txt.includes("Admin PIN Required"));

    // Submit a new channel on Host B to verify memberAgentIds & ownerAgentId belong to Host B (not Host A!).
    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Host B Room");
    });
    await act(async () => {
      findButton("Create Channel Submit").onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        nameOnHostB,
        topicOnHostB,
        instructionsOnHostB,
        mirrorSwitchOnHostB,
        pinPromptVisibleOnHostB,
        submittedMemberIdsOnHostB: submittedPayloadOnHostB.memberAgentIds ?? [],
        submittedOwnerIdOnHostB: submittedPayloadOnHostB.ownerAgentId ?? null,
      }),
    );
    return;
  }

  if (scenario === "channel-double-tap-create") {
    let createChannelCalls = 0;
    const createD = deferred<Channel>();
    const clientA = makeMockClient({
      createChannel: () => {
        createChannelCalls += 1;
        return createD.promise;
      },
    });

    await act(async () => {
      root.render(
        <CreateChannelModal visible client={clientA} agents={AGENTS_A} onClose={noop} onCreated={noop} />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Double Tap Room");
    });

    const submitBtn = findButton("Create Channel Submit");
    act(() => {
      submitBtn.onPress?.();
      submitBtn.onPress?.();
    });
    await flush();

    await act(async () => {
      createD.resolve(makeChannel());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ createChannelCalls }));
    return;
  }

  if (scenario === "channel-stale-create-across-host-switch") {
    let onCreatedCalls = 0;
    let onCloseCalls = 0;
    let setPinCalls = 0;
    const createD = deferred<Channel>();

    currentHostCtx = {
      ...currentHostCtx,
      sessionAdminPin: "1234",
      setSessionAdminPin: () => {
        setPinCalls += 1;
      },
    };

    const clientA = makeMockClient({ createChannel: () => createD.promise });
    const clientB = makeMockClient();

    await act(async () => {
      root.render(
        <CreateChannelModal
          visible
          client={clientA}
          agents={AGENTS_A}
          onClose={() => {
            onCloseCalls += 1;
          }}
          onCreated={() => {
            onCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Host A Room");
    });
    act(() => {
      findButton("Create Channel Submit").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(
        <CreateChannelModal
          visible
          client={clientB}
          agents={AGENTS_B}
          onClose={() => {
            onCloseCalls += 1;
          }}
          onCreated={() => {
            onCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      createD.resolve(makeChannel("ch-a"));
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ onCreatedCalls, onCloseCalls, setPinCalls }));
    return;
  }

  if (scenario === "channel-stale-403-does-not-wipe-new-host-pin-or-poison-status") {
    const createD = deferred<Channel>();
    const pinStatusA = deferred<{ configured: boolean }>();
    let hostBSessionPin = "2222";

    currentHostCtx = {
      ...currentHostCtx,
      sessionAdminPin: "1111",
      setSessionAdminPin: (pin) => {
        hostBSessionPin = pin;
      },
    };

    const clientA = makeMockClient({
      createChannel: () => createD.promise,
      getAdminPinStatus: () => pinStatusA.promise,
    });
    const clientB = makeMockClient();

    await act(async () => {
      root.render(
        <CreateChannelModal visible client={clientA} agents={AGENTS_A} onClose={noop} onCreated={noop} />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Host A Room");
    });
    act(() => {
      findButton("Create Channel Submit").onPress?.();
    });
    await flush();

    // Switch to Host B with valid session PIN "2222".
    currentHostCtx = {
      ...currentHostCtx,
      host: { id: "host-b", name: "Host B", mode: "vps" },
      sessionAdminPin: hostBSessionPin,
      setSessionAdminPin: (pin) => {
        hostBSessionPin = pin;
      },
    };
    await act(async () => {
      root.render(
        <CreateChannelModal visible client={clientB} agents={AGENTS_B} onClose={noop} onCreated={noop} />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Host B Room");
    });

    await act(async () => {
      createD.reject(makePinError("ADMIN_PIN_REQUIRED", "Host A channel PIN wrong"));
      pinStatusA.resolve({ configured: false });
      await Promise.resolve();
    });
    await flush();

    console.log(
      JSON.stringify({
        hostBSessionPinAfterStale403: hostBSessionPin,
        hostBHasPinPrompt: recorded.texts.some((txt) => txt.includes("Admin PIN Required")),
        hostBHasError: recorded.texts.some((txt) => txt.includes("Host A channel PIN wrong")),
        hostBSubmitDisabled: Boolean(findButton("Create Channel Submit").disabled),
      }),
    );
    return;
  }

  if (scenario === "channel-close-aborts-inflight-create") {
    let onCreatedCalls = 0;
    let onCloseCalls = 0;
    const createD = deferred<Channel>();
    const clientA = makeMockClient({ createChannel: () => createD.promise });

    await act(async () => {
      root.render(
        <CreateChannelModal
          visible
          client={clientA}
          agents={AGENTS_A}
          onClose={() => {
            onCloseCalls += 1;
          }}
          onCreated={() => {
            onCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Closing Room");
    });
    act(() => {
      findButton("Create Channel Submit").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(
        <CreateChannelModal
          visible={false}
          client={clientA}
          agents={AGENTS_A}
          onClose={() => {
            onCloseCalls += 1;
          }}
          onCreated={() => {
            onCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      createD.resolve(makeChannel());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ onCreatedCalls, onCloseCalls }));
    return;
  }

  if (scenario === "channel-unmount-aborts-inflight-create") {
    let onCreatedCalls = 0;
    let onCloseCalls = 0;
    const createD = deferred<Channel>();
    const clientA = makeMockClient({ createChannel: () => createD.promise });

    await act(async () => {
      root.render(
        <CreateChannelModal
          visible
          client={clientA}
          agents={AGENTS_A}
          onClose={() => {
            onCloseCalls += 1;
          }}
          onCreated={() => {
            onCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Unmount Room");
    });
    act(() => {
      findButton("Create Channel Submit").onPress?.();
    });
    await flush();

    await act(async () => {
      root.render(null);
    });
    await flush();

    await act(async () => {
      createD.resolve(makeChannel());
      await Promise.resolve();
    });
    await flush();

    console.log(JSON.stringify({ onCreatedCalls, onCloseCalls }));
    return;
  }

  if (scenario === "channel-long-press-deduplicates-member-and-sets-lead") {
    let submitted: Record<string, unknown> = {};
    const clientA = makeMockClient({
      createChannel: async (input: Record<string, unknown>) => {
        submitted = input;
        return makeChannel();
      },
    });

    await act(async () => {
      root.render(
        <CreateChannelModal visible client={clientA} agents={AGENTS_A} onClose={noop} onCreated={noop} />,
      );
    });
    await flush();

    // Charlie (agent-a3) is not in initial 2 members. Double long-press synchronously before re-render!
    const charlieBtn = findButton("Charlie");
    await act(async () => {
      charlieBtn.onLongPress?.();
      charlieBtn.onLongPress?.();
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Team Room");
    });
    await act(async () => {
      findButton("Create Channel Submit").onPress?.();
    });
    await flush();

    console.log(
      JSON.stringify({
        memberAgentIds: submitted.memberAgentIds ?? [],
        ownerAgentId: submitted.ownerAgentId ?? null,
      }),
    );
    return;
  }

  if (scenario === "channel-active-happy-path") {
    let createdPayload: Record<string, unknown> | null = null;
    let onCreatedCalls = 0;
    let onCloseCalls = 0;

    const clientA = makeMockClient({
      createChannel: async (input: Record<string, unknown>) => {
        createdPayload = input;
        return makeChannel("ch-happy", String(input.name ?? ""));
      },
    });

    await act(async () => {
      root.render(
        <CreateChannelModal
          visible
          client={clientA}
          agents={AGENTS_A}
          onClose={() => {
            onCloseCalls += 1;
          }}
          onCreated={() => {
            onCreatedCalls += 1;
          }}
        />,
      );
    });
    await flush();

    await act(async () => {
      findInput("Enter channel name").onChangeText?.("Release Room");
      findInput("Enter topic").onChangeText?.("Ship v2");
      findInput("Shared rules").onChangeText?.("Be concise");
      findButton("Round-Table").onPress?.();
      findButton("Restricted").onPress?.();
      recorded.switches[0]?.onValueChange?.(false); // keepMemoriesInChannel = false
      recorded.switches[1]?.onValueChange?.(true); // mirrorToBridge = true
    });
    await flush();
    await act(async () => {
      findButton("Create Channel Submit").onPress?.();
    });
    await flush();

    console.log(JSON.stringify({ createdPayload, onCreatedCalls, onCloseCalls }));
    return;
  }

  throw new Error(`Unknown scenario: ${scenario}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
