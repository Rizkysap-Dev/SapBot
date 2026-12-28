import { mock } from "bun:test";
import type {
  Agent,
  Channel,
  CreateMessagingBridgeInput,
  CreateWebhookInput,
  MessagingBridge,
  WebhookRoute,
  Workflow,
  WsServerEvent,
} from "@sapbot/contracts";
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

interface RecordedInput {
  placeholder: string;
  value: string;
  onChangeText?: (value: string) => void;
  onSubmitEditing?: () => void;
}

interface RecordedSwitch {
  value: boolean;
  disabled?: boolean;
  onValueChange?: (next: boolean) => void;
}

const recorded = {
  pressables: [] as RecordedPressable[],
  inputs: [] as RecordedInput[],
  switches: [] as RecordedSwitch[],
  texts: [] as string[],
  images: [] as string[],
  openModals: [] as string[],
};

function resetRecorded() {
  recorded.pressables.length = 0;
  recorded.inputs.length = 0;
  recorded.switches.length = 0;
  recorded.texts.length = 0;
  recorded.images.length = 0;
  recorded.openModals.length = 0;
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

let deferredConfirmCallback: (() => void) | null = null;
const shareCalls: Array<{ message: string; title?: string }> = [];

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: {},
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  ActivityIndicator: () => null,
  Share: {
    share: async (payload: { message: string; title?: string }) => {
      shareCalls.push(payload);
      return { action: "sharedAction" };
    },
  },
  Image: ({ source }: { source?: { uri?: string } }) => {
    if (source?.uri) recorded.images.push(source.uri);
    return null;
  },
  Switch: ({
    value,
    disabled,
    onValueChange,
  }: {
    value: boolean;
    disabled?: boolean;
    onValueChange?: (next: boolean) => void;
  }) => {
    recorded.switches.push({ value, disabled, onValueChange });
    return null;
  },
  ScrollView: ({ children }: { children?: ReactNode }) => children ?? null,
  View: ({ children }: { children?: ReactNode }) => children ?? null,
  Text: ({ children }: { children?: ReactNode }) => {
    const txt = flattenText(children);
    if (txt) recorded.texts.push(txt);
    return null;
  },
  Pressable: ({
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

const fakeI18n = {
  language: "en" as const,
  strings: {},
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
};

mock.module("../src/i18n", () => ({
  useI18n: () => fakeI18n,
}));

mock.module("../src/components/AppPinLockGate", () => ({
  useOptionalAppPinLock: () => null,
}));

mock.module("../src/components/agents/shared", () => ({
  isAdminPinRequiredError: (err: unknown) =>
    /admin pin|403/i.test(err instanceof Error ? err.message : String(err ?? "")),
}));

mock.module("../src/components/BiometricRemotePinButton", () => ({
  BiometricRemotePinButton: () => null,
}));

mock.module("../src/utils/chatHelpers", () => ({
  confirmDestructiveAction: (_title: string, _body: string, _strings: unknown, onConfirm: () => void) => {
    if (scenario === "bridge-delete-stale-confirm") {
      deferredConfirmCallback = onConfirm;
      return;
    }
    onConfirm();
  },
}));

mock.module("../src/components/MobileMotion", () => ({
  MotionEntrance: ({ children }: { children?: ReactNode }) => {
    resetRecorded();
    return children ?? null;
  },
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
    if (visible) {
      recorded.openModals.push(flattenText(header));
      return [header, children];
    }
    return null;
  },
}));

const pendingA = Promise.withResolvers<void>();
const pendingB = Promise.withResolvers<void>();
const pendingRefresh1 = Promise.withResolvers<void>();
const pendingRefresh2 = Promise.withResolvers<void>();

const pinUpdatesByHost: Record<string, string[]> = { A: [], B: [] };
let activeHost = "A";

const counts = {
  createBridgeA: 0,
  createBridgeB: 0,
  deleteBridgeA: 0,
  deleteBridgeB: 0,
  createWebhookA: 0,
  createWebhookB: 0,
  deleteWebhookA: 0,
  deleteWebhookB: 0,
};

function makeBridge(overrides: Partial<MessagingBridge> & { id: string; name: string }): MessagingBridge {
  return {
    platform: "telegram",
    targetType: "agent",
    targetId: "agent-a",
    inboundMode: "polling",
    enabled: true,
    status: "active",
    qrDataUrl: null,
    connectedIdentity: null,
    lastError: null,
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T00:00:00.000Z",
    ...overrides,
  } as MessagingBridge;
}

function makeWebhook(
  overrides: Partial<WebhookRoute> & { id: string; name: string; slug: string },
): WebhookRoute {
  return {
    targetType: "agent",
    targetId: "agent-a",
    promptTemplate: "Webhook payload received:\n{{payload}}",
    enabled: true,
    triggerCount: 0,
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T00:00:00.000Z",
    ...overrides,
  } as WebhookRoute;
}

function makeClient(host: "A" | "B") {
  let loadCount = 0;
  let bridges: MessagingBridge[] =
    scenario === "bridge-delete-stale-confirm"
      ? [
          makeBridge({
            id: "br-shared",
            name: host === "A" ? "Shared Bridge On A" : "Shared Bridge On B",
          }),
        ]
      : scenario === "bridge-ws-and-wa-host-switch"
        ? [
            makeBridge({
              id: "br-shared",
              name: host === "A" ? "WA Bridge A" : "WA Bridge B",
              platform: "whatsapp",
              status: "idle",
            }),
          ]
        : [
            makeBridge({
              id: `br-${host}`,
              name: `Bridge ${host}`,
              platform: host === "A" ? "whatsapp" : "telegram",
              status: "idle",
            }),
          ];

  let webhooks: WebhookRoute[] =
    scenario === "webhook-delete-host-switch"
      ? [
          makeWebhook({
            id: "wh-shared",
            name: host === "A" ? "Shared Hook On A" : "Shared Hook On B",
            slug: host === "A" ? "shared-a" : "shared-b",
          }),
        ]
      : [makeWebhook({ id: `wh-${host}`, name: `Hook ${host}`, slug: `hook-${host.toLowerCase()}` })];

  const channels: Channel[] =
    scenario === "host-switch-reset" && host === "B"
      ? []
      : ([{ id: `ch-${host}`, name: `Channel ${host}` }] as Channel[]);

  const workflows: Workflow[] =
    scenario === "host-switch-reset" && host === "B"
      ? []
      : ([{ id: `wf-${host}`, name: `Workflow ${host}` }] as Workflow[]);

  let pinPromptFailedOnce = false;

  return {
    listMessagingBridges: async () => {
      loadCount += 1;
      const callNum = loadCount;
      if (scenario === "host-switch-reset" && host === "B") await pendingB.promise;
      if (scenario === "stale-load-host-switch" && host === "A") await pendingA.promise;
      if (scenario === "stale-refresh-order" && host === "A") {
        if (callNum === 2) {
          await pendingRefresh1.promise;
          return [makeBridge({ id: "br-stale", name: "Bridge Stale" })];
        }
        if (callNum === 3) {
          await pendingRefresh2.promise;
          return [makeBridge({ id: "br-fresh", name: "Bridge Fresh" })];
        }
      }
      return [...bridges];
    },
    listWebhooks: async () => {
      if (scenario === "host-switch-reset" && host === "B") await pendingB.promise;
      if (scenario === "stale-load-host-switch" && host === "A") await pendingA.promise;
      if (scenario === "stale-refresh-order" && host === "A") {
        if (loadCount === 2) {
          await pendingRefresh1.promise;
          return [makeWebhook({ id: "wh-stale", name: "Hook Stale", slug: "stale" })];
        }
        if (loadCount === 3) {
          await pendingRefresh2.promise;
          return [makeWebhook({ id: "wh-fresh", name: "Hook Fresh", slug: "fresh" })];
        }
      }
      return [...webhooks];
    },
    listChannels: async () => {
      if (scenario === "host-switch-reset" && host === "B") await pendingB.promise;
      if (scenario === "stale-load-host-switch" && host === "A") await pendingA.promise;
      return [...channels];
    },
    listWorkflows: async () => {
      if (scenario === "host-switch-reset" && host === "B") await pendingB.promise;
      if (scenario === "stale-load-host-switch" && host === "A") await pendingA.promise;
      return [...workflows];
    },
    createMessagingBridge: async (input: CreateMessagingBridgeInput, pin?: string) => {
      if (host === "A") counts.createBridgeA += 1;
      else counts.createBridgeB += 1;
      if (scenario === "bridge-create-pin-leak-host-switch" && host === "A") {
        if (!pin && !pinPromptFailedOnce) {
          pinPromptFailedOnce = true;
          throw new Error("403 ADMIN_PIN_REQUIRED");
        }
        await pendingA.promise;
      }
      if (scenario === "bridge-create-double-tap" && host === "A") {
        await pendingA.promise;
      }
      const created = makeBridge({
        id: `br-new-${host}-${counts.createBridgeA + counts.createBridgeB}`,
        name: input.name,
        platform: input.platform,
        targetType: input.targetType,
        targetId: input.targetId,
        status: "idle",
      });
      bridges = [created, ...bridges];
      return created;
    },
    toggleMessagingBridge: async (id: string, enabled: boolean) => {
      bridges = bridges.map((b) => (b.id === id ? { ...b, enabled } : b));
      return bridges.find((b) => b.id === id) ?? null;
    },
    testMessagingBridge: async () => {
      if (scenario === "bridge-403-pin-wipe-host-switch" && host === "A") {
        await pendingA.promise;
        throw new Error("403 ADMIN_PIN_REQUIRED");
      }
      if (scenario === "bridge-pending-pin-host-switch" && host === "A") {
        throw new Error("403 ADMIN_PIN_REQUIRED");
      }
      return { ok: true };
    },
    connectWhatsAppBridge: async (id: string) => {
      if (scenario === "bridge-ws-and-wa-host-switch" && host === "A") {
        await pendingA.promise;
        return { status: "awaiting_qr", qrDataUrl: "data:image/png;base64,HOST_A_QR" };
      }
      return { status: "awaiting_qr", qrDataUrl: `data:image/png;base64,QR_${host}_${id}` };
    },
    disconnectWhatsAppBridge: async () => ({ ok: true }),
    deleteMessagingBridge: async (id: string) => {
      if (host === "A") counts.deleteBridgeA += 1;
      else counts.deleteBridgeB += 1;
      if (scenario === "bridge-delete-double-tap" && host === "A") {
        await pendingA.promise;
      }
      bridges = bridges.filter((b) => b.id !== id);
      return { ok: true };
    },
    createWebhook: async (input: CreateWebhookInput, pin?: string) => {
      if (host === "A") counts.createWebhookA += 1;
      else counts.createWebhookB += 1;
      if (scenario === "webhook-create-pin-leak-host-switch" && host === "A") {
        if (!pin && !pinPromptFailedOnce) {
          pinPromptFailedOnce = true;
          throw new Error("403 ADMIN_PIN_REQUIRED");
        }
        await pendingA.promise;
      }
      if (scenario === "webhook-create-double-tap" && host === "A") {
        await pendingA.promise;
      }
      const created = makeWebhook({
        id: `wh-new-${host}-${counts.createWebhookA + counts.createWebhookB}`,
        name: input.name,
        slug: input.slug,
        targetType: input.targetType,
        targetId: input.targetId,
      });
      webhooks = [created, ...webhooks];
      return created;
    },
    deleteWebhook: async (id: string) => {
      if (host === "A") counts.deleteWebhookA += 1;
      else counts.deleteWebhookB += 1;
      if (scenario === "webhook-delete-host-switch" && host === "A") {
        await pendingA.promise;
      }
      webhooks = webhooks.filter((w) => w.id !== id);
      return { ok: true };
    },
  };
}

const strings = {
  settingsBridgesTitle: "Bridges & Webhooks",
  settingsBridgesDesc: "Connect messaging platforms and webhooks",
  settingsBridgesModalTitle: "Messaging Bridges",
  settingsBridgesNewBtn: "New Bridge",
  settingsBridgesCreateBtn: "Create Bridge",
  settingsBridgesEmpty: "No bridges yet",
  settingsBridgesPlatformLabel: "Platform",
  settingsBridgesNameLabel: "Bridge Name",
  settingsBridgesNamePlaceholder: "Bridge Name Placeholder",
  settingsBridgesTargetTypeLabel: "Target Type",
  settingsBridgesTargetLabel: "Target",
  settingsBridgesTargetTypeAgent: "Agent",
  settingsBridgesTargetTypeChannel: "Channel",
  settingsBridgesTargetTypeWorkflow: "Workflow",
  settingsBridgesBotTokenLabel: "Bot Token",
  settingsBridgesBotTokenPlaceholder: "Bot Token Placeholder",
  settingsBridgesWebhookUrlLabel: "Webhook URL",
  settingsBridgesAllowedSendersLabel: "Allowed Senders",
  settingsBridgesAllowedChatLabel: "Allowed Chat",
  settingsBridgesPinPromptLabel: "Enter Admin PIN for Bridges",
  settingsBridgesTestBtn: "Test Bridge",
  settingsBridgesTestingBtn: "Testing...",
  settingsBridgesTestOk: "Bridge test OK",
  settingsBridgesWaConnectBtn: "Connect WA",
  settingsBridgesWaDisconnectBtn: "Disconnect WA",
  settingsBridgesWaQrHint: "Scan WhatsApp QR",
  settingsBridgesWaInitializing: "Initializing WA",
  settingsBridgesDeleteConfirmTitle: "Delete bridge?",
  settingsWebhooksModalTitle: "Webhooks",
  settingsWebhooksNewBtn: "New Webhook",
  settingsWebhooksCreateBtn: "Create Webhook",
  settingsWebhooksEmpty: "No webhooks yet",
  settingsWebhooksNameLabel: "Webhook Name",
  settingsWebhooksNamePlaceholder: "Webhook Name Placeholder",
  settingsWebhooksSlugLabel: "Slug",
  settingsWebhooksSecretLabel: "Secret",
  settingsWebhooksPromptLabel: "Prompt",
  settingsWebhooksPinPromptLabel: "Enter Admin PIN for Webhooks",
  settingsWebhooksCopyUrlBtn: "Copy URL",
  settingsWebhooksCopiedNotice: "Webhook URL copied",
  settingsWebhooksDeleteConfirmTitle: "Delete webhook?",
  settingsAuditRefreshBtn: "Refresh",
  settingsConfirmAdminPinBtn: "Confirm PIN",
  loading: "Loading...",
  cancel: "Cancel",
  close: "Close",
  deleteText: "Delete",
} as unknown as import("../src/i18n").SapBotMobileStrings;

const palette = {
  emerald: "#10B981",
  amber: "#F59E0B",
  danger: "#EF4444",
  textMuted: "#9CA3AF",
  textSubtle: "#6B7280",
  borderStrong: "#374151",
} as unknown as import("../src/theme").HorizonPalette;

const styles = new Proxy(
  {},
  { get: () => ({}) },
) as unknown as import("../src/styles/settingsStyles").SettingsStyles;

function findButton(fragment: string): RecordedPressable {
  const found = recorded.pressables.find((p) => p.label.includes(fragment));
  if (!found) {
    throw new Error(
      `Button not found: ${fragment}; available=${recorded.pressables.map((p) => p.label).join(" | ")}`,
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

async function flush(turns = 5) {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function main() {
  const { BridgesWebhooksSection } = await import("../src/components/settings/BridgesWebhooksSection");

  const clientA = makeClient("A");
  const clientB = makeClient("B");
  const agentsA: Agent[] = [{ id: "agent-a", name: "Agent A" } as Agent];
  const agentsB: Agent[] =
    scenario === "host-switch-reset" ? [] : ([{ id: "agent-b", name: "Agent B" }] as Agent[]);

  const wsListeners = new Set<(event: WsServerEvent) => void>();
  const subscribeEvents = (listener: (event: WsServerEvent) => void) => {
    wsListeners.add(listener);
    return () => {
      wsListeners.delete(listener);
    };
  };

  const renderWith = (host: "A" | "B", adminPin = "") => {
    activeHost = host;
    const props = {
      client: (host === "A" ? clientA : clientB) as unknown as import("../src/client").SapBotMobileClient,
      hostUrl: host === "A" ? "https://host-a.example" : "https://host-b.example",
      agents: host === "A" ? agentsA : agentsB,
      sessionAdminPin: adminPin,
      palette,
      strings,
      styles,
      onSetSessionAdminPin: (nextPin: string) => {
        pinUpdatesByHost[activeHost]?.push(nextPin);
      },
      subscribeEvents,
    };
    act(() => {
      root.render(<BridgesWebhooksSection {...props} />);
    });
  };

  renderWith("A", scenario === "bridge-403-pin-wipe-host-switch" ? "PIN-A" : "");
  await flush();

  if (scenario === "host-switch-reset") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => findButton("New Bridge").onPress?.());
    act(() => findButton("Telegram").onPress?.());
    act(() => findInput("Bridge Name Placeholder").onChangeText?.("Secret Bot A"));
    act(() => findInput("Bot Token Placeholder").onChangeText?.("tok-secret-A"));

    act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    await flush();
    act(() => findButton("New Webhook").onPress?.());
    act(() => findInput("Webhook Name Placeholder").onChangeText?.("Secret Hook A"));
    act(() => findInput("deploy-hook").onChangeText?.("hook-a-secret"));
    act(() => findInput("whsec_...").onChangeText?.("whsec_secret_A"));

    renderWith("B");
    await flush();
    const bridgesOpenAfterSwitch = recorded.openModals.some((m) => m.includes("Messaging Bridges"));
    const webhooksOpenAfterSwitch = recorded.openModals.some((m) => m.includes("Webhooks"));
    const summaryAfterSwitch = recorded.texts.find((t) => t.startsWith("settingsBridgesSummaryLine")) ?? "";

    // Reopen forms on Host B (with 0 agents/channels/workflows) and inspect drafts & disabled buttons
    if (!bridgesOpenAfterSwitch) act(() => findButton("settingsBridgesManageBtn").onPress?.());
    if (recorded.pressables.some((p) => p.label.includes("New Bridge"))) {
      act(() => findButton("New Bridge").onPress?.());
    }
    act(() => findButton("Telegram").onPress?.());
    const botTokenAfterReopen = findInput("Bot Token Placeholder").value;
    act(() => findInput("Bridge Name Placeholder").onChangeText?.("Host B Bot"));
    const createBridgeDisabledWithZeroTargets = Boolean(findButton("Create Bridge").disabled);

    if (!webhooksOpenAfterSwitch) act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    if (recorded.pressables.some((p) => p.label.includes("New Webhook"))) {
      act(() => findButton("New Webhook").onPress?.());
    }
    const webhookSecretAfterReopen = findInput("whsec_...").value;
    act(() => findInput("Webhook Name Placeholder").onChangeText?.("Host B Hook"));
    act(() => findInput("deploy-hook").onChangeText?.("host-b-hook"));
    const createWebhookDisabledWithZeroTargets = Boolean(findButton("Create Webhook").disabled);

    pendingB.resolve();
    await flush();
    console.log(
      JSON.stringify({
        bridgesOpenAfterSwitch,
        webhooksOpenAfterSwitch,
        summaryAfterSwitch,
        botTokenAfterReopen,
        webhookSecretAfterReopen,
        createBridgeDisabledWithZeroTargets,
        createWebhookDisabledWithZeroTargets,
      }),
    );
    return;
  }

  if (scenario === "stale-load-host-switch") {
    renderWith("B");
    await flush();
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    await flush();
    pendingA.resolve();
    await flush();
    const bridgeTexts = [...recorded.texts];
    const webhookTexts = [...recorded.texts];
    console.log(JSON.stringify({ bridgeTexts, webhookTexts }));
    return;
  }

  if (scenario === "stale-refresh-order") {
    // Open both modals so both bridges and webhooks render simultaneously.
    // Opening Bridges triggers load #2 (stale, blocked on pendingRefresh1);
    // opening Webhooks triggers load #3 (fresh, blocked on pendingRefresh2).
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    pendingRefresh2.resolve();
    await flush();
    pendingRefresh1.resolve();
    await flush();
    const bridgeTexts = [...recorded.texts];
    const webhookTexts = [...recorded.texts];
    console.log(JSON.stringify({ bridgeTexts, webhookTexts }));
    return;
  }

  if (scenario === "bridge-create-pin-leak-host-switch") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => findButton("New Bridge").onPress?.());
    act(() => findInput("Bridge Name Placeholder").onChangeText?.("Bridge Created On A"));
    act(() => findButton("Create Bridge").onPress?.());
    await flush();
    // 403 triggered inline PIN prompt on Host A
    act(() => findInput("PIN").onChangeText?.("PIN-A"));
    act(() => findButton("Confirm PIN").onPress?.());
    // In-flight on Host A; switch to Host B and type a draft on Host B
    renderWith("B");
    await flush();
    if (!recorded.openModals.some((m) => m.includes("Messaging Bridges"))) {
      act(() => findButton("settingsBridgesManageBtn").onPress?.());
      await flush();
    }
    if (recorded.pressables.some((p) => p.label.includes("New Bridge"))) {
      act(() => findButton("New Bridge").onPress?.());
    }
    act(() => findInput("Bridge Name Placeholder").onChangeText?.("Draft For B"));
    // Resolve Host A's createMessagingBridge
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        pinUpdatesOnHostB: pinUpdatesByHost.B,
        hostBBridgeTexts: [...recorded.texts],
        hostBDraftName: findInput("Bridge Name Placeholder").value,
      }),
    );
    return;
  }

  if (scenario === "bridge-403-pin-wipe-host-switch") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => findButton("Test Bridge").onPress?.());
    renderWith("B", "PIN-B");
    await flush();
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        pinUpdatesOnHostB: pinUpdatesByHost.B,
        hasPinPromptOnHostB: recorded.texts.includes("Enter Admin PIN for Bridges"),
        hasErrorBannerOnHostB: recorded.texts.some((t) => t.includes("403 ADMIN_PIN_REQUIRED")),
      }),
    );
    return;
  }

  if (scenario === "bridge-pending-pin-host-switch") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => findButton("Test Bridge").onPress?.());
    await flush();
    act(() => findInput("PIN").onChangeText?.("SECRET-PIN-A"));
    const hasPinPromptOnHostA = recorded.texts.includes("Enter Admin PIN for Bridges");
    renderWith("B");
    await flush();
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    const hasPinPromptOnHostB = recorded.texts.includes("Enter Admin PIN for Bridges");
    const pinInput = recorded.inputs.find((i) => i.placeholder === "PIN");
    console.log(
      JSON.stringify({
        hasPinPromptOnHostA,
        hasPinPromptOnHostB,
        pinDraftAfterSwitch: pinInput?.value ?? "",
      }),
    );
    return;
  }

  if (scenario === "bridge-create-double-tap") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => findButton("New Bridge").onPress?.());
    act(() => findInput("Bridge Name Placeholder").onChangeText?.("Telegram Ops"));
    const btn = findButton("Create Bridge");
    act(() => {
      btn.onPress?.();
      btn.onPress?.();
    });
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        createBridgeCalls: counts.createBridgeA,
        bridgeTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "bridge-delete-double-tap") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    const delBtn = findButton("Delete");
    act(() => {
      delBtn.onPress?.();
      delBtn.onPress?.();
    });
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        deleteBridgeCalls: counts.deleteBridgeA,
        bridgeTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "bridge-delete-stale-confirm") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => findButton("Delete").onPress?.());
    renderWith("B");
    await flush();
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => {
      deferredConfirmCallback?.();
    });
    await flush();
    console.log(
      JSON.stringify({
        deleteBridgeCallsOnA: counts.deleteBridgeA,
        deleteBridgeCallsOnB: counts.deleteBridgeB,
        hostBBridgeTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "bridge-ws-and-wa-host-switch") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => findButton("Connect WA").onPress?.());
    renderWith("B");
    await flush();
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        hostBImageUris: [...recorded.images],
        hostBBridgeTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "webhook-create-pin-leak-host-switch") {
    act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    await flush();
    act(() => findButton("New Webhook").onPress?.());
    act(() => findInput("Webhook Name Placeholder").onChangeText?.("Hook Created On A"));
    act(() => findInput("deploy-hook").onChangeText?.("hook-created-a"));
    act(() => findButton("Create Webhook").onPress?.());
    await flush();
    act(() => findInput("PIN").onChangeText?.("PIN-A"));
    act(() => findButton("Confirm PIN").onPress?.());
    renderWith("B");
    await flush();
    if (!recorded.openModals.some((m) => m.includes("Webhooks"))) {
      act(() => findButton("settingsWebhooksManageBtn").onPress?.());
      await flush();
    }
    if (recorded.pressables.some((p) => p.label.includes("New Webhook"))) {
      act(() => findButton("New Webhook").onPress?.());
    }
    act(() => findInput("Webhook Name Placeholder").onChangeText?.("Webhook Draft B"));
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        pinUpdatesOnHostB: pinUpdatesByHost.B,
        hostBWebhookTexts: [...recorded.texts],
        hostBDraftWebhookName: findInput("Webhook Name Placeholder").value,
      }),
    );
    return;
  }

  if (scenario === "webhook-create-double-tap") {
    act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    await flush();
    act(() => findButton("New Webhook").onPress?.());
    act(() => findInput("Webhook Name Placeholder").onChangeText?.("Deploy Hook"));
    act(() => findInput("deploy-hook").onChangeText?.("deploy-hook"));
    const btn = findButton("Create Webhook");
    act(() => {
      btn.onPress?.();
      btn.onPress?.();
    });
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        createWebhookCalls: counts.createWebhookA,
        webhookTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "webhook-delete-host-switch") {
    act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    await flush();
    act(() => findButton("Delete").onPress?.());
    renderWith("B");
    await flush();
    act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    await flush();
    pendingA.resolve();
    await flush();
    console.log(
      JSON.stringify({
        hostBWebhookTexts: [...recorded.texts],
      }),
    );
    return;
  }

  if (scenario === "active-host-happy-path") {
    act(() => findButton("settingsBridgesManageBtn").onPress?.());
    await flush();
    act(() => findButton("New Bridge").onPress?.());
    act(() => findInput("Bridge Name Placeholder").onChangeText?.("Ops WhatsApp"));
    act(() => findButton("Create Bridge").onPress?.());
    await flush();
    const createdBridgeVisible = recorded.texts.includes("Ops WhatsApp");

    act(() => findButton("Connect WA").onPress?.());
    await flush();
    const waQrVisible = recorded.images.some((u) => u.startsWith("data:image/png;base64,QR_A_"));

    act(() => {
      for (const l of wsListeners) {
        l({
          type: "bridge.upserted",
          bridge: makeBridge({
            id: "br-A",
            name: "Bridge A",
            platform: "whatsapp",
            status: "active",
            connectedIdentity: "+62811111111",
          }),
        } as WsServerEvent);
      }
    });
    await flush();
    const wsUpdatedIdentityVisible = recorded.texts.some((t) => t.includes("+62811111111"));

    act(() => findButton("Delete").onPress?.());
    await flush();
    const deletedBridgeRemoved = !recorded.texts.includes("Ops WhatsApp");

    act(() => findButton("Close").onPress?.());
    act(() => findButton("settingsWebhooksManageBtn").onPress?.());
    await flush();
    act(() => findButton("New Webhook").onPress?.());
    act(() => findInput("Webhook Name Placeholder").onChangeText?.("CI Hook"));
    act(() => findInput("deploy-hook").onChangeText?.("ci-hook"));
    act(() => findButton("Create Webhook").onPress?.());
    await flush();
    const createdWebhookVisible = recorded.texts.includes("CI Hook");

    act(() => findButton("Copy URL").onPress?.());
    await flush();
    const copiedNoticeVisible = recorded.texts.includes("Webhook URL copied");

    act(() => findButton("Delete").onPress?.());
    await flush();
    const deletedWebhookRemoved = !recorded.texts.includes("CI Hook");

    console.log(
      JSON.stringify({
        createdBridgeVisible,
        wsUpdatedIdentityVisible,
        waQrVisible,
        createdWebhookVisible,
        copiedNoticeVisible,
        deletedBridgeRemoved,
        deletedWebhookRemoved,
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
