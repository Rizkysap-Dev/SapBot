// Run in an isolated process so the Expo listener and native mocks cannot leak into other suites.
import { mock } from "bun:test";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1);
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});
const root = createRoot({ nodeType: 1, tagName: "DIV", ownerDocument, addEventListener: noop });
const routes: unknown[] = [];
const reads: string[] = [];
const switches: string[] = [];
const alerts: string[] = [];
const pending = Promise.withResolvers<void>();
const hosts = ["A", "B"].map((id) => ({
  id,
  name: `Host ${id}`,
  environmentId: scenario === "old-pairing" ? undefined : `env-${id}`,
}));
if (scenario === "ambiguous") hosts.push({ id: "C", name: "Duplicate", environmentId: "env-B" });
let selectHost: (id: string) => void;
let locked = true;
let booting = true;
const clients = new Map(
  hosts.map(({ id }) => [
    id,
    {
      listNotifications: async ({ limit }: { limit: number }) => {
        if (limit !== 200) throw new Error("Unexpected inbox limit");
        return { items: ["legacy", "old-pairing"].includes(scenario) ? [{ id: "n" }] : [] };
      },
      markNotificationRead: async (notificationId: string) => {
        reads.push(id);
        if (scenario === "late") await pending.promise;
        if (scenario === "missing") return null;
        return {
          id: scenario === "mismatch" ? "different" : notificationId,
          agentId: `agent-${id}`,
          threadId: `thread-${id}`,
          channelId: scenario === "channel" ? `channel-${id}` : null,
        };
      },
    },
  ]),
);
const switchHost = async (id: string) => {
  switches.push(id);
  if (scenario === "failed") return false;
  selectHost(id);
  return true;
};
mock.module("../src/context/HostContext.tsx", () => ({
  useHost: () => {
    const [id, setId] = useState("A");
    selectHost = setId;
    const host = hosts.find((item) => item.id === id);
    return {
      booting,
      host,
      hosts,
      client: clients.get(host?.id),
      switchHost,
      refreshUnreadNotifications: noop,
    };
  },
}));
mock.module("../src/components/AppPinLockGate.tsx", () => ({ useAppPinLock: () => ({ locked }) }));
const t = (en: string) => en;
mock.module("../src/i18n.ts", () => ({ useI18n: () => ({ t }) }));
mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: { alert: (title: string) => alerts.push(title) },
}));
mock.module("expo-router", () => ({ router: { replace: (route: unknown) => routes.push(route) } }));
mock.module("expo-constants", () => ({ default: {} }));
mock.module("expo-secure-store", () => ({}));
const environmentId = scenario.startsWith("legacy")
  ? undefined
  : scenario === "unknown"
    ? "unknown"
    : ["switch", "cancel", "failed", "ambiguous"].includes(scenario)
      ? "env-B"
      : "env-A";
const response = {
  notification: {
    request: {
      identifier: "delivery",
      content: {
        data: { notificationId: "n", environmentId, agentId: "ignored", channelId: "ignored" },
      },
    },
  },
};
let listener: (value: typeof response) => void;
let cleared = 0;
mock.module("expo-notifications", () => ({
  addNotificationResponseReceivedListener: (fn: typeof listener) => {
    listener = fn;
    return { remove: noop };
  },
  getLastNotificationResponse: () => (scenario === "channel" ? null : response),
  clearLastNotificationResponse: () => {
    cleared++;
  },
}));
const { useNotificationTap } = await import("../src/push/useNotificationTap");
let prompt: ReturnType<typeof useNotificationTap>;
function Capture() {
  prompt = useNotificationTap();
  return null;
}
const render = () => act(async () => root.render(<Capture />));
await render();
booting = false;
await render();
const whileLocked = { reads: reads.length, routes: routes.length, prompt: Boolean(prompt) };
locked = false;
await render();
await act(async () => listener(response));
const beforeChoice = { reads: reads.length, routes: routes.length, prompt: prompt?.name };
if (prompt) {
  const choice = prompt;
  await act(async () => {
    if (scenario === "cancel") choice.cancel();
    else await choice.confirm();
  });
}
if (scenario === "late") {
  await act(async () => selectHost("B"));
  await act(async () => pending.resolve());
}
console.log(JSON.stringify({ whileLocked, beforeChoice, reads, routes, switches, alerts, cleared }));
await act(async () => root.unmount());
