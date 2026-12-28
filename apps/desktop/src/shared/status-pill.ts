import type { Agent, EstopStatus, WsServerEvent } from "@sapbot/contracts";
import type { RemoteConnectionState, SapBotDesktopApi } from "./desktop-api.js";

export interface PillSnapshot {
  agents: Agent[];
  estop: EstopStatus | null;
  pending: Set<string>;
  language: "en" | "id";
}

export function emptyPill(): PillSnapshot {
  return { agents: [], estop: null, pending: new Set(), language: "id" };
}

function applyEvent(state: PillSnapshot, event: WsServerEvent): PillSnapshot {
  switch (event.type) {
    case "agent.upserted": {
      const agents = [...state.agents];
      const index = agents.findIndex((agent) => agent.id === event.agent.id);
      if (index === -1) agents.push(event.agent);
      else agents[index] = event.agent;
      return { ...state, agents };
    }
    case "agent.deleted":
      return { ...state, agents: state.agents.filter((agent) => agent.id !== event.agentId) };
    case "interaction.requested":
      return { ...state, pending: new Set(state.pending).add(event.interaction.id) };
    case "interaction.resolved": {
      const pending = new Set(state.pending);
      pending.delete(event.interactionId);
      return { ...state, pending };
    }
    case "estop.updated":
      return { ...state, estop: event.status };
    default:
      return state;
  }
}

type PillApi = Pick<
  SapBotDesktopApi,
  "listAgents" | "getEstopStatus" | "listInteractions" | "getPersonalSettings" | "onStreamEvent" | "remote"
>;

export function subscribeStatusPill(
  api: PillApi,
  visible: () => boolean,
  render: (state: PillSnapshot) => void,
) {
  let snapshot = emptyPill();
  let disposed = false;
  let lastConnKey = "";
  let serverId: string | null = null;
  let lastSync = -Infinity;
  let inFlight: Map<string, WsServerEvent> | null = null;
  let connectionVersion = 0;
  let deferred: ReturnType<typeof setTimeout> | undefined;
  let needsLanguage = false;

  const sync = async () => {
    if (disposed || !lastConnKey || !visible() || inFlight) return;
    const remaining = 3_000 - (Date.now() - lastSync);
    if (remaining > 0) {
      // A quick reconnect can invalidate a pending snapshot during the cooldown.
      if (!deferred)
        deferred = setTimeout(() => {
          deferred = undefined;
          void sync();
        }, remaining);
      return;
    }
    lastSync = Date.now();
    if (needsLanguage) {
      needsLanguage = false;
      const version = connectionVersion;
      void api
        .getPersonalSettings()
        .then(({ language }) => {
          if (disposed || version !== connectionVersion || (language !== "en" && language !== "id")) return;
          snapshot = { ...snapshot, language };
          render(snapshot);
        })
        .catch(() => {});
    }
    const events = new Map<string, WsServerEvent>();
    inFlight = events;
    try {
      const [agents, estop, interactions] = await Promise.all([
        api.listAgents(),
        api.getEstopStatus(),
        api.listInteractions(),
      ]);
      if (disposed || inFlight !== events) return;
      // Preserve updates delivered after this snapshot request started.
      const pending = new Set(
        interactions.filter((item) => item.status === "pending").map((item) => item.id),
      );
      snapshot = { ...snapshot, agents, estop, pending };
      for (const event of events.values()) snapshot = applyEvent(snapshot, event);
      render(snapshot);
    } catch {
      // Keep the stream state until the next visible refresh.
    } finally {
      if (inFlight === events) inFlight = null;
    }
  };

  const onConnectionState = (state: Pick<RemoteConnectionState, "status" | "activeServerId">) => {
    if (disposed) return;
    if (serverId !== state.activeServerId) {
      serverId = state.activeServerId;
      snapshot = emptyPill();
      render(snapshot);
      lastSync = -Infinity;
      inFlight = null;
    }
    if (state.status !== "connected" && state.status !== "local") {
      connectionVersion++;
      lastConnKey = "";
      inFlight = null;
      return;
    }
    const key = JSON.stringify([state.activeServerId, state.status]);
    if (lastConnKey === key) return;
    connectionVersion++;
    lastConnKey = key;
    needsLanguage = true;
    clearTimeout(deferred);
    deferred = undefined;
    void sync();
  };

  const offStream = api.onStreamEvent((event) => {
    if (disposed || !lastConnKey) return;
    const next = applyEvent(snapshot, event);
    if (next === snapshot) return;
    if (inFlight) {
      // Only the last change per entity needs to survive a slow snapshot.
      if (event.type === "agent.upserted") inFlight.set(`agent:${event.agent.id}`, event);
      if (event.type === "agent.deleted") inFlight.set(`agent:${event.agentId}`, event);
      if (event.type === "interaction.requested") inFlight.set(`request:${event.interaction.id}`, event);
      if (event.type === "interaction.resolved") inFlight.set(`request:${event.interactionId}`, event);
      if (event.type === "estop.updated") inFlight.set("estop", event);
    }
    snapshot = next;
    render(snapshot);
  });
  const offConnection = api.remote?.onConnectionState(onConnectionState);
  const initial = { activeServerId: "local", status: "local" } as const;
  if (api.remote) {
    void api.remote
      .getConnectionState()
      .catch(() => initial)
      .then((state) => {
        if (connectionVersion === 0) onConnectionState(state);
      });
  } else onConnectionState(initial);

  return {
    sync,
    dispose() {
      disposed = true;
      clearTimeout(deferred);
      inFlight = null;
      offStream();
      offConnection?.();
    },
  };
}
