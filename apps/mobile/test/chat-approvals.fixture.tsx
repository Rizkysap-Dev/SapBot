// Mount the real host provider, client and chat hook in an isolated process.
import { mock } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1);
const noop = () => {};
const local = (path: string, exports: object) =>
  mock.module(`${import.meta.dir}/../src/${path}`, () => exports);
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});
const root = createRoot({ nodeType: 1, tagName: "DIV", ownerDocument, addEventListener: noop });
const confirmations: Array<() => void> = [];
mock.module("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: noop }) },
  Platform: { OS: "ios" },
  Alert: { alert: (_, __, buttons) => confirmations.push(buttons[1].onPress) },
}));
mock.module("expo-linking", () => ({
  getInitialURL: async () => null,
  addEventListener: () => ({ remove: noop }),
}));
local("i18n.ts", { useI18n: () => ({ language: "en", strings: {}, t: (key) => key, setLanguage: noop }) });
local("theme.ts", { setMobileThemePreference: noop });
const hosts = ["one", "two"].map((id) => ({ id, name: id, url: `https://${id}.invalid` }));
let active = hosts[0];
local("pairing.ts", {
  listPairedHosts: async () => ({ hosts, activeHostId: active.id }),
  getPairedHostKey: (host) => host.id,
  switchActivePairedHost: async (id) => {
    active = hosts.find((host) => host.id === id);
    return active;
  },
  savePairedHost: noop,
  removePairedHost: noop,
  normalizeRouteUrl: noop,
  dedupeFallbackUrls: noop,
  sanitizePairedHostConfig: noop,
  clearPairedHost: noop,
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
const checkpoint = { id: "cp", threadId: "original", messageId: "msg", restoredSafetyCheckpointId: "redo" };
const interactions = ["first", "second"].map((id) => ({
  id,
  title: id,
  agentId: "agent",
  status: "pending",
}));
const attempts: string[] = [];
const retries: string[] = [];
const errors: string[] = [];
const notices: string[] = [];
const labels: Array<string | null> = [];
let previews = 0;
let restored = 0;
let event: (value: Record<string, unknown>) => void;
globalThis.fetch = async (url, init) => {
  const { pathname, search } = new URL(String(url));
  if (pathname.endsWith("/preview")) {
    previews++;
    if (scenario === "preview") await pending.promise;
    return Response.json({ tree: "reviewed", count: 2 });
  }
  if (pathname.endsWith("/restore") || pathname.endsWith("/resolve")) {
    const id = pathname.endsWith("/restore") ? pathname + search : JSON.parse(init.body).interactionId;
    attempts.push(id);
    if (!init.headers["X-SapBot-Admin-Pin"]) {
      if (scenario === "late") await pending.promise;
      if (scenario === "denied") return Response.json({ error: "Host only" }, { status: 403 });
      return Response.json(
        { error: "Admin PIN required", code: "ADMIN_PIN_REQUIRED", tier: "critical" },
        { status: 403 },
      );
    }
    retries.push(id);
    if (scenario === "restore-late") await pending.promise;
    return Response.json({ interaction: {}, result: { checkpoint, restoredFiles: ["file"] } });
  }
  return Response.json({ version: "1", agents: [], interactions, drafts: [], settings: {}, unreadCount: 0 });
};
const { SapBotMobileClient } = await import("../src/client");
SapBotMobileClient.prototype.connectWebSocket = (listener) => {
  event = listener;
  return noop;
};
const { HostProvider, useHost } = await import("../src/context/HostContext");
const { useChatApprovals } = await import("../src/hooks/useChatApprovals");
let host: ReturnType<typeof useHost>;
let chat: ReturnType<typeof useChatApprovals>;
function Capture({ threadId }: { threadId: string }) {
  host = useHost();
  chat = useChatApprovals({
    agentId: "agent",
    threadId,
    setThreadCheckpoints: (apply) => {
      restored = apply([]).length;
    },
    showActionNotice: (notice) => notices.push(notice),
    setSendError: (error) => {
      if (error) errors.push(error);
    },
  });
  return null;
}
const render = (threadId: string) =>
  act(async () =>
    root.render(
      <HostProvider>
        <Capture threadId={threadId} />
      </HostProvider>,
    ),
  );
const submit = (interactionId: string) => {
  void chat
    .handleResolveChatInteraction({ interactionId, approved: true })
    .catch((err) => errors.push(err.message));
};
const snapshot = () => labels.push(host.pendingAdminPinChallenge?.prompt?.label ?? null);
const resolve = (value = { pin: "test" }) => act(async () => host.resolveAdminPinChallenge(value));
const remove = (interactionId: string) =>
  act(async () => event({ type: "interaction.resolved", interactionId }));
const switchThread = async () => {
  await render("different");
  await render("original");
};
let ordinary = 0;
let beforeUnlock = 0;
await render("original");
if (scenario?.startsWith("restore") || scenario === "preview") {
  if (scenario === "restore-lock") await act(async () => host.setSessionAdminPin("test"));
  await act(async () => {
    void chat.handleRequestRestoreCheckpoint(checkpoint);
    void chat.handleRequestRestoreCheckpoint(checkpoint);
  });
  if (scenario === "restore-lock") await act(async () => host.clearSessionAdminPins());
  if (scenario === "preview" || scenario === "restore-stale") await switchThread();
  if (scenario === "preview") await act(async () => pending.resolve());
  await act(async () => {
    confirmations[0]?.();
    confirmations[0]?.();
  });
  snapshot();
  if (scenario === "restore-switch") await switchThread();
  await resolve();
  if (scenario === "restore-late") await switchThread();
} else {
  await act(async () => {
    submit("first");
    submit("first");
  });
  snapshot();
  const old = host.resolveAdminPinChallenge;
  switch (scenario) {
    case "remote":
    case "late":
      await remove("first");
      break;
    case "thread":
      await switchThread();
      break;
    case "host":
      await act(async () => host.switchHost("two"));
      await act(async () => host.switchHost("one"));
      break;
    case "queue":
    case "cancel-next":
    case "stale":
      await act(async () => submit("second"));
      if (scenario === "stale") await remove("first");
      if (scenario === "cancel-next") await remove("second");
      await act(async () => old({ pin: "test" }));
      snapshot();
      break;
    case "ordinary":
      await act(async () => {
        for (let n = 0; n < 2; n++)
          void host.requestAdminUnlock().then((result) => {
            if (result) ordinary++;
          });
      });
      break;
    case "abort-retry":
      await act(async () => {
        const signal = new AbortController();
        host.client.setAdminPinChallengeHandler(async () => {
          signal.abort();
          return { pin: "test" };
        });
        await host.client
          .resolveInteraction({ interactionId: "second" }, undefined, {
            signal: signal.signal,
            label: "second",
          })
          .catch((err) => errors.push(err.message));
      });
      await resolve(null);
      break;
    case "cancel":
      await resolve(null);
      break;
  }
  await act(async () => pending.resolve());
  snapshot();
  await resolve();
  if (scenario === "ordinary") {
    beforeUnlock = ordinary;
    snapshot();
    await resolve();
  }
}
await act(async () => pending.resolve());
snapshot();
console.log(
  JSON.stringify({
    labels,
    attempts,
    retries,
    errors,
    notices,
    previews,
    confirmations: confirmations.length,
    restored,
    ordinary,
    beforeUnlock,
    open: Boolean(host.pendingAdminPinChallenge),
  }),
);
await act(async () => root.unmount());
