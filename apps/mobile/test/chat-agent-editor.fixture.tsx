import { mock } from "bun:test";
import type { Agent } from "@sapbot/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  __DEV__: false,
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});

const root = createRoot({
  nodeType: 1,
  tagName: "DIV",
  ownerDocument,
  addEventListener: noop,
} as unknown as Element);

mock.module("react-native", () => ({
  Alert: {},
  Platform: { OS: "ios" },
  AppState: { addEventListener: () => ({ remove: noop }) },
}));
mock.module("expo-linking", () => ({
  getInitialURL: async () => null,
  addEventListener: () => ({ remove: noop }),
}));
mock.module("expo-file-system", () => ({
  File: class {
    async arrayBuffer() {
      return new ArrayBuffer(0);
    }
  },
}));

let turboConfirmResult = true;
let turboPromptCount = 0;

mock.module(`${import.meta.dir}/../src/components/turboWarning.ts`, () => ({
  confirmTurboModeEnable: async () => {
    turboPromptCount += 1;
    return turboConfirmResult;
  },
}));
mock.module(`${import.meta.dir}/../src/i18n.ts`, () => ({
  useI18n: () => ({
    language: "en",
    strings: {
      hubBotNameRequired: "Name is required.",
      chatUpdateAgentFailed: "Failed to update agent.",
      chatUpdatePermModeFailed: "Failed to update permission mode.",
      chatDisableComputerUseFailed: "Failed to disable computer use.",
      chatPermTurbo: "Mode Turbo",
      chatElevateFullAccessLabel: "Elevate full access",
      chatEnableComputerUseLabel: "Enable Computer Use",
    },
    t: noop,
  }),
}));

const defer = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const initialLoad = defer();
const updateGate = defer();
const hosts = [
  { id: "A", name: "Host A", url: "https://host-a.invalid", token: "tok-a", environmentId: "env-a" },
  { id: "B", name: "Host B", url: "https://host-b.invalid", token: "tok-b", environmentId: "env-b" },
];
let activeHostId = "A";
let activeAgentId = "a1";
let locked = false;

const local = (relPath: string, exports: object) =>
  mock.module(`${import.meta.dir}/../src/${relPath}`, () => exports);

local("pairing.ts", {
  getPairedHostKey: (h: { id: string }) => h.id,
  listPairedHosts: async () => ({ hosts, activeHostId }),
  switchActivePairedHost: async (id: string) => {
    activeHostId = id;
    return hosts.find((h) => h.id === id) ?? hosts[0];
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
  getBiometricUnlockAvailability: async () => ({ supported: false, enrolled: false, label: "" }),
  hasBiometricRemoteAdminPin: async () => false,
  saveBiometricRemoteAdminPin: noop,
  clearBiometricRemoteAdminPin: noop,
  unlockBiometricRemoteAdminPin: noop,
});
local("push/notificationRouting.ts", {
  notificationHostKey: () => null,
});
local("push/expoPush.ts", {
  registerMobileExpoPushToken: noop,
  unregisterMobileExpoPushToken: noop,
});
local("routes.ts", {
  selectBestServerRoute: noop,
});
local("theme.ts", {
  setMobileThemePreference: noop,
});
local("offline/outbox.ts", {
  listOfflineOutbox: async () => [],
  enqueueOfflineOutboxItem: noop,
  flushOfflineOutbox: noop,
  removeOfflineOutboxItem: noop,
  OutboxEnvironmentError: Error,
});

const makeAgent = (id: string, name: string, overrides: Partial<Agent> = {}): Agent =>
  ({
    id,
    name,
    role: "Ops",
    accent: "sky",
    providerId: "openai",
    model: "gpt-4.1-mini",
    systemPrompt: "initial prompt",
    permissionMode: "ask",
    computerUse: false,
    status: "idle",
    workspacePath: "/tmp/ws",
    createdAt: `2026-12-28T00:00:00.000Z-${id}`,
    updatedAt: "2026-12-28T00:00:00.000Z",
    ...overrides,
  }) as Agent;

const { BridgeHttpError, SapBotMobileClient } = await import("../src/client.ts");

const patchCalls: Array<{ url: string; body: Record<string, unknown>; pin: string | null }> = [];
const notices: string[] = [];
let wsHandler: (ev: Record<string, unknown>) => void = noop;
let agentReads = 0;

globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const urlStr = String(url);
  const method = (init?.method ?? "GET").toUpperCase();
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const pin = headers["X-SapBot-Admin-Pin"] ?? null;

  if (method === "PATCH" && urlStr.includes("/api/agents/")) {
    patchCalls.push({ url: urlStr, body, pin });
    if (scenario === "model-policy-error") {
      return Response.json(
        { error: "Admin PIN is not configured on host.", code: "ADMIN_PIN_NOT_CONFIGURED" },
        { status: 403 },
      );
    }
    if (
      [
        "edit-pin-cancel",
        "edit-pin-retry",
        "edit-host-switch",
        "edit-agent-switch",
        "model-pin-cancel",
        "permission-turbo-confirm",
        "computer-use-toggle",
      ].includes(scenario) &&
      pin !== "valid-pin"
    ) {
      return Response.json({ error: "Admin PIN required.", code: "ADMIN_PIN_REQUIRED" }, { status: 403 });
    }
    if (
      scenario === "edit-lock-inflight" ||
      scenario === "edit-double-tap" ||
      scenario === "model-double-tap"
    ) {
      await updateGate.promise;
    }
    const id = urlStr.split("/api/agents/")[1] ?? "a1";
    const base = makeAgent(id, id === "a1" ? "Alpha" : "Beta");
    return Response.json({ agent: { ...base, ...body } });
  }
  return Response.json({});
}) as typeof fetch;

class TestClient extends SapBotMobileClient {
  readonly id: string;
  constructor(host: { id: string; url: string; token: string; environmentId?: string }) {
    super(host);
    this.id = host.id;
  }
  override nudgeWebSocket = noop;
  override connectWebSocket = (handler: (ev: never) => void) => {
    wsHandler = handler as unknown as (ev: Record<string, unknown>) => void;
    return noop;
  };
  override getHostInfo = async () => ({
    name: this.id,
    mode: "local" as const,
    platform: "darwin",
    version: "0.12.0",
    environmentId: `env-${this.id.toLowerCase()}`,
    messageOperationReceipts: true,
  });
  override getAdminUnlockStatus = async () => null;
  override getPersonalSettings = async () => ({}) as never;
  override getEstopStatus = async () => null;
  override listInteractions = async () => [];
  override listGovernanceDrafts = async () => [];
  override listAgents = async () => {
    agentReads += 1;
    if (agentReads === 1) await initialLoad.promise;
    if (agentReads > 1 && (scenario === "edit-refresh-fails" || scenario === "computer-use-toggle")) {
      throw new BridgeHttpError(503, "Reload unavailable");
    }
    return this.id === "A" ? [makeAgent("a1", "Alpha"), makeAgent("a2", "Beta")] : [makeAgent("b1", "HostB")];
  };
}

mock.module(`${import.meta.dir}/../src/client.ts`, () => ({
  BridgeHttpError,
  SapBotMobileClient: TestClient,
}));

const { HostProvider, useHost } = await import("../src/context/HostContext.tsx");
const { useChatAgentEditor } = await import("../src/hooks/useChatAgentEditor.ts");

let hostCtx!: ReturnType<typeof useHost>;
let editorCtx!: ReturnType<typeof useChatAgentEditor>;

function Harness() {
  hostCtx = useHost();
  const activeAgent = hostCtx.agents.find((a) => a.id === activeAgentId) ?? null;
  editorCtx = useChatAgentEditor(activeAgent, locked, (msg) => notices.push(msg));
  return null;
}

const redraw = () =>
  act(async () => {
    root.render(
      (
        <HostProvider>
          <Harness />
        </HostProvider>
      ) as ReactNode,
    );
  });

await redraw();
await act(async () => {
  initialLoad.resolve();
});
await redraw();

const pinLabels: Array<string | undefined> = [];
let visibleDuringPin: boolean | null = null;

switch (scenario) {
  case "edit-minimal": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "  Baru  " }));
    await act(async () => {
      await editorCtx.saveEdit();
    });
    break;
  }
  case "edit-host-conflict": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "Baru" }));
    await act(async () => {
      wsHandler({
        type: "agent.upserted",
        agent: makeAgent("a1", "Alpha", { role: "Lead", systemPrompt: "latest from host" }),
      });
    });
    await act(async () => {
      await editorCtx.saveEdit();
    });
    break;
  }
  case "edit-double-tap": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "Baru" }));
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    await act(async () => {
      p1 = editorCtx.saveEdit();
      p2 = editorCtx.saveEdit();
    });
    await act(async () => {
      updateGate.resolve();
      await Promise.all([p1, p2]);
    });
    break;
  }
  case "edit-lock-inflight": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "Baru" }));
    let first!: Promise<void>;
    await act(async () => {
      first = editorCtx.saveEdit();
    });
    locked = true;
    await redraw();
    locked = false;
    await redraw();
    await act(async () => {
      await editorCtx.saveEdit();
    });
    await act(async () => {
      updateGate.resolve();
      await first;
    });
    break;
  }
  case "edit-refresh-fails": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "Baru" }));
    await act(async () => {
      await editorCtx.saveEdit();
    });
    break;
  }
  case "edit-pin-cancel": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "Baru" }));
    let pending!: Promise<void>;
    await act(async () => {
      pending = editorCtx.saveEdit();
    });
    visibleDuringPin = editorCtx.editVisible;
    pinLabels.push(hostCtx.pendingAdminPinChallenge?.prompt?.label);
    await act(async () => {
      hostCtx.resolveAdminPinChallenge(null);
      await pending;
    });
    break;
  }
  case "edit-pin-retry": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "Baru" }));
    let pending!: Promise<void>;
    await act(async () => {
      pending = editorCtx.saveEdit();
    });
    visibleDuringPin = editorCtx.editVisible;
    pinLabels.push(hostCtx.pendingAdminPinChallenge?.prompt?.label);
    await act(async () => {
      hostCtx.resolveAdminPinChallenge({ pin: "valid-pin" });
      await pending;
    });
    break;
  }
  case "edit-host-switch": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "Baru" }));
    let pending!: Promise<void>;
    await act(async () => {
      pending = editorCtx.saveEdit();
    });
    pinLabels.push(hostCtx.pendingAdminPinChallenge?.prompt?.label);
    await act(async () => {
      await hostCtx.switchHost("B");
    });
    await act(async () => {
      await pending;
    });
    break;
  }
  case "edit-agent-switch": {
    await act(async () => editorCtx.openEdit());
    await act(async () => editorCtx.changeDraft({ name: "Baru" }));
    let pending!: Promise<void>;
    await act(async () => {
      pending = editorCtx.saveEdit();
    });
    pinLabels.push(hostCtx.pendingAdminPinChallenge?.prompt?.label);
    activeAgentId = "a2";
    await redraw();
    await act(async () => {
      hostCtx.resolveAdminPinChallenge({ pin: "valid-pin" });
      await pending;
    });
    break;
  }
  case "model-pin-cancel": {
    let pending!: Promise<void> | undefined;
    await act(async () => {
      pending = editorCtx.updateModel({ providerId: "anthropic", model: "claude-sonnet-4" });
    });
    pinLabels.push(hostCtx.pendingAdminPinChallenge?.prompt?.label);
    await act(async () => {
      hostCtx.resolveAdminPinChallenge(null);
      await pending;
    });
    break;
  }
  case "model-double-tap": {
    let p1!: Promise<void> | undefined;
    let p2!: Promise<void> | undefined;
    await act(async () => {
      p1 = editorCtx.updateModel({ model: "gpt-5" });
      p2 = editorCtx.updateModel({ model: "gpt-5" });
    });
    await act(async () => {
      updateGate.resolve();
      await Promise.all([p1, p2]);
    });
    break;
  }
  case "permission-turbo-cancel": {
    turboConfirmResult = false;
    await act(async () => {
      await editorCtx.selectPermissionMode("turbo");
    });
    break;
  }
  case "permission-turbo-confirm": {
    turboConfirmResult = true;
    let pending!: Promise<void> | undefined;
    await act(async () => {
      pending = editorCtx.selectPermissionMode("turbo");
    });
    pinLabels.push(hostCtx.pendingAdminPinChallenge?.prompt?.label);
    await act(async () => {
      hostCtx.resolveAdminPinChallenge({ pin: "valid-pin" });
      await pending;
    });
    break;
  }
  case "computer-use-toggle": {
    let pending!: Promise<void> | undefined;
    await act(async () => {
      pending = editorCtx.toggleComputerUse();
    });
    pinLabels.push(hostCtx.pendingAdminPinChallenge?.prompt?.label);
    await act(async () => {
      hostCtx.resolveAdminPinChallenge({ pin: "valid-pin" });
      await pending;
    });
    break;
  }
  case "model-policy-error": {
    await act(async () => {
      await editorCtx.updateModel({ model: "gpt-5" });
    });
    break;
  }
}

const activeAgent = hostCtx.agents.find((a) => a.id === activeAgentId) ?? null;
console.log(
  JSON.stringify({
    patchCalls,
    notices,
    pinLabels,
    visibleDuringPin,
    pinChallengeActive: Boolean(hostCtx.pendingAdminPinChallenge),
    editVisible: editorCtx.editVisible,
    editor: editorCtx.editor,
    canSaveEdit: editorCtx.canSaveEdit,
    modelError: editorCtx.modelError,
    turboPromptCount,
    activeAgent,
  }),
);
await act(async () => root.unmount());
process.exit(0);
