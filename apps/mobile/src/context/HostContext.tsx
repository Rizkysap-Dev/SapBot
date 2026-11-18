import {
  type Agent,
  type AuthSessionResult,
  type InteractionRequest,
  parsePairingUrl,
  type ResolveInteractionInput,
  type WsServerEvent,
} from "@sapbot/contracts";
import * as Linking from "expo-linking";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, type AppStateStatus, Platform } from "react-native";
import { SapBotMobileClient, type WsConnectionState } from "../client";
import {
  clearPairedHost,
  dedupeFallbackUrls,
  loadPairedHost,
  normalizeRouteUrl,
  type PairedHostConfig,
  sanitizePairedHostConfig,
  savePairedHost,
} from "../pairing";
import { type RouteFailoverResult, selectBestServerRoute } from "../routes";

export interface DeepLinkPairProposal {
  url: string;
  token: string;
  name: string;
  environmentId?: string;
}

export interface CredentialLoginInput {
  url: string;
  username: string;
  password: string;
  deviceName?: string;
  fallbackUrls?: string[];
  mode?: "setup" | "login";
}

interface HostContextValue {
  booting: boolean;
  host: PairedHostConfig | null;
  client: SapBotMobileClient | null;
  connectionState: WsConnectionState;
  wsConnectedEpoch: number;
  authError: string | null;
  lastRouteSwitchNote: string | null;
  agents: Agent[];
  pendingInteractions: InteractionRequest[];
  pendingDeepLinkPair: DeepLinkPairProposal | null;
  dismissDeepLinkPair: () => void;
  refreshAgents: () => Promise<void>;
  refreshInteractions: () => Promise<void>;
  resolveInteraction: (input: ResolveInteractionInput) => Promise<void>;
  pairWithHost: (config: PairedHostConfig) => Promise<void>;
  loginWithCredentials: (input: CredentialLoginInput) => Promise<AuthSessionResult>;
  updateHostRoutes: (patch: {
    url?: string;
    fallbackUrls?: string[];
    routeMode?: "auto" | "pinned";
  }) => Promise<PairedHostConfig | null>;
  runRouteFailover: () => Promise<RouteFailoverResult | null>;
  unpair: () => Promise<void>;
  subscribeEvents: (listener: (event: WsServerEvent) => void) => () => void;
}

const HostContext = createContext<HostContextValue | null>(null);

export function HostProvider({ children }: PropsWithChildren) {
  const [booting, setBooting] = useState(true);
  const [host, setHost] = useState<PairedHostConfig | null>(null);
  const [connectionState, setConnectionState] = useState<WsConnectionState>("disconnected");
  const [wsConnectedEpoch, setWsConnectedEpoch] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [lastRouteSwitchNote, setLastRouteSwitchNote] = useState<string | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [pendingInteractions, setPendingInteractions] = useState<InteractionRequest[]>([]);
  const [pendingDeepLinkPair, setPendingDeepLinkPair] = useState<DeepLinkPairProposal | null>(null);
  const [wsReconnectKey, setWsReconnectKey] = useState(0);
  const listenersRef = useRef(new Set<(event: WsServerEvent) => void>());
  const hostRef = useRef<PairedHostConfig | null>(host);
  hostRef.current = host;
  const connectionStateRef = useRef<WsConnectionState>(connectionState);
  connectionStateRef.current = connectionState;
  const authErrorRef = useRef<string | null>(authError);
  authErrorRef.current = authError;
  const failoverInFlightRef = useRef(false);
  const appStateRef = useRef<AppStateStatus | string | null | undefined>(AppState.currentState);

  const client = useMemo(() => (host ? new SapBotMobileClient(host) : null), [host]);

  useEffect(() => {
    void (async () => {
      try {
        const saved = await loadPairedHost();
        if (saved) {
          setHost(saved);
        }
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  useEffect(() => {
    const handleDeepLink = (rawUrl: string | null) => {
      if (!rawUrl) return;
      const parsed = parsePairingUrl(rawUrl);
      if (parsed) {
        setPendingDeepLinkPair({
          url: parsed.url,
          token: parsed.token,
          name: parsed.name || "SapBot Mac",
          environmentId: parsed.environmentId,
        });
      }
    };

    void Linking.getInitialURL()
      .then(handleDeepLink)
      .catch(() => {});
    const sub = Linking.addEventListener("url", ({ url }) => handleDeepLink(url));
    return () => sub.remove();
  }, []);

  const dismissDeepLinkPair = useCallback(() => {
    setPendingDeepLinkPair(null);
  }, []);

  const refreshAgents = useCallback(async () => {
    if (!client) return;
    const list = await client.listAgents();
    setAgents(list);
  }, [client]);

  const refreshInteractions = useCallback(async () => {
    if (!client) return;
    const list = await client.listInteractions();
    setPendingInteractions(list);
  }, [client]);

  const resolveInteraction = useCallback(
    async (input: ResolveInteractionInput) => {
      if (!client) return;
      await client.resolveInteraction(input);
      setPendingInteractions((prev) => prev.filter((item) => item.id !== input.interactionId));
    },
    [client],
  );

  const runRouteFailover = useCallback(async (): Promise<RouteFailoverResult | null> => {
    const currentHost = hostRef.current;
    if (!currentHost || failoverInFlightRef.current) {
      return null;
    }
    const fallbacks = currentHost.fallbackUrls ?? [];
    if (fallbacks.length === 0) {
      return null;
    }
    failoverInFlightRef.current = true;
    try {
      const result = await selectBestServerRoute({
        currentUrl: currentHost.url,
        fallbackUrls: fallbacks,
        expectedEnvironmentId: currentHost.environmentId,
        routeMode: currentHost.routeMode ?? "auto",
      });
      if (result.selectedUrl && result.selectedUrl !== currentHost.url) {
        const allRoutes = [currentHost.url, ...fallbacks];
        const nextHost = sanitizePairedHostConfig({
          ...currentHost,
          url: result.selectedUrl,
          fallbackUrls: dedupeFallbackUrls(result.selectedUrl, allRoutes),
        });
        await savePairedHost(nextHost);
        hostRef.current = nextHost;
        setHost(nextHost);
        setLastRouteSwitchNote(`Rute otomatis beralih ke ${result.selectedUrl}`);
      }
      return result;
    } finally {
      failoverInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (prevState !== "active" && nextState === "active" && client) {
        void (async () => {
          const cur = hostRef.current;
          if (cur && (cur.fallbackUrls?.length ?? 0) > 0 && cur.routeMode !== "pinned") {
            await runRouteFailover().catch(() => {});
          }
          await refreshAgents().catch(() => {});
          await refreshInteractions().catch(() => {});
          if (
            connectionStateRef.current !== "connected" &&
            !(connectionStateRef.current === "error" && authErrorRef.current)
          ) {
            setWsReconnectKey((k) => k + 1);
          }
        })();
      }
    });
    return () => sub.remove();
  }, [client, refreshAgents, refreshInteractions, runRouteFailover]);

  useEffect(() => {
    if (!client) {
      setAgents([]);
      setPendingInteractions([]);
      setConnectionState("disconnected");
      setAuthError(null);
      return;
    }

    setAuthError(null);
    let hasConnectedOnce = false;
    void refreshAgents().catch(() => {});
    void refreshInteractions().catch(() => {});

    const disconnect = client.connectWebSocket(
      (event) => {
        if (event.type === "agent.upserted") {
          setAgents((prev) => {
            const exists = prev.some((a) => a.id === event.agent.id);
            return exists
              ? prev.map((a) => (a.id === event.agent.id ? event.agent : a))
              : [...prev, event.agent];
          });
        } else if (event.type === "agent.deleted") {
          setAgents((prev) => prev.filter((a) => a.id !== event.agentId));
        } else if (event.type === "interaction.requested") {
          setPendingInteractions((prev) => {
            const exists = prev.some((i) => i.id === event.interaction.id);
            return exists ? prev : [...prev, event.interaction];
          });
        } else if (event.type === "interaction.resolved") {
          setPendingInteractions((prev) => prev.filter((i) => i.id !== event.interactionId));
        }

        for (const listener of listenersRef.current) {
          listener(event);
        }
      },
      (state) => {
        setConnectionState(state);
        if (state === "connected") {
          setAuthError(null);
          if (hasConnectedOnce) {
            void refreshAgents().catch(() => {});
            void refreshInteractions().catch(() => {});
            setWsConnectedEpoch((e) => e + 1);
          }
          hasConnectedOnce = true;
        }
      },
      (reason) => {
        setAuthError(reason);
      },
      () => {
        const cur = hostRef.current;
        if (cur && (cur.fallbackUrls?.length ?? 0) > 0 && cur.routeMode !== "pinned") {
          void runRouteFailover().catch(() => {});
        }
      },
    );

    return disconnect;
  }, [client, refreshAgents, refreshInteractions, runRouteFailover, wsReconnectKey]);

  const pairWithHost = useCallback(async (config: PairedHostConfig) => {
    const prevHost = hostRef.current;
    const cleanPrimary = normalizeRouteUrl(config.url) ?? config.url.trim().replace(/\/+$/, "");
    const tempClient = new SapBotMobileClient({ ...config, url: cleanPrimary });
    const [info, descriptor] = await Promise.all([
      tempClient.getHostInfo(),
      tempClient.getDescriptor().catch(() => null),
    ]);
    const resolved = sanitizePairedHostConfig({
      ...config,
      url: cleanPrimary,
      token: config.token.trim(),
      name: descriptor?.name || info.hostName || config.name || "SapBot Mac",
      environmentId: descriptor?.environmentId ?? info.environmentId ?? config.environmentId,
      deviceId: info.currentDeviceId ?? config.deviceId,
      mode: descriptor?.mode ?? config.mode,
      fallbackUrls: dedupeFallbackUrls(cleanPrimary, config.fallbackUrls),
      routeMode: config.routeMode ?? "auto",
    });
    await savePairedHost(resolved);
    if (prevHost && (prevHost.url !== resolved.url || prevHost.token !== resolved.token)) {
      await new SapBotMobileClient(prevHost).logoutSession().catch(() => {});
    }
    setAuthError(null);
    setLastRouteSwitchNote(null);
    setHost(resolved);
  }, []);

  const loginWithCredentials = useCallback(
    async (input: CredentialLoginInput): Promise<AuthSessionResult> => {
      const prevHost = hostRef.current;
      const cleanPrimary = normalizeRouteUrl(input.url) ?? input.url.trim().replace(/\/+$/, "");
      const descriptor = await SapBotMobileClient.probeDescriptor(cleanPrimary).catch(() => null);
      const useSetup =
        input.mode === "setup" || (input.mode === undefined && descriptor?.authConfigured === false);
      const defaultDeviceName =
        Platform.OS === "ios" ? "iPhone / iPad" : Platform.OS === "android" ? "Android" : "Mobile Web";
      const payload = {
        username: input.username.trim(),
        password: input.password,
        deviceName: input.deviceName?.trim() || defaultDeviceName,
        platform: Platform.OS,
      };

      const result = useSetup
        ? await SapBotMobileClient.authSetup(cleanPrimary, payload)
        : await SapBotMobileClient.authLogin(cleanPrimary, payload);

      if (result.pendingApproval || !result.token) {
        return result;
      }

      const resolvedDescriptor = result.descriptor ?? descriptor;
      const resolved = sanitizePairedHostConfig({
        url: cleanPrimary,
        token: result.token,
        name: resolvedDescriptor?.name || "SapBot Server",
        environmentId: resolvedDescriptor?.environmentId,
        fallbackUrls: dedupeFallbackUrls(cleanPrimary, input.fallbackUrls),
        deviceId: result.device.id,
        username: input.username.trim().toLowerCase(),
        mode: resolvedDescriptor?.mode ?? "vps",
        routeMode: "auto",
      });
      await savePairedHost(resolved);
      if (prevHost && (prevHost.url !== resolved.url || prevHost.token !== resolved.token)) {
        await new SapBotMobileClient(prevHost).logoutSession().catch(() => {});
      }
      setAuthError(null);
      setLastRouteSwitchNote(null);
      setHost(resolved);
      return result;
    },
    [],
  );

  const updateHostRoutes = useCallback(
    async (patch: {
      url?: string;
      fallbackUrls?: string[];
      routeMode?: "auto" | "pinned";
    }): Promise<PairedHostConfig | null> => {
      const current = hostRef.current;
      if (!current) return null;
      const nextPrimary = patch.url ? (normalizeRouteUrl(patch.url) ?? current.url) : current.url;
      const nextFallbacks = dedupeFallbackUrls(nextPrimary, patch.fallbackUrls ?? current.fallbackUrls);
      const updated = sanitizePairedHostConfig({
        ...current,
        url: nextPrimary,
        fallbackUrls: nextFallbacks,
        routeMode: patch.routeMode ?? current.routeMode ?? "auto",
      });
      await savePairedHost(updated);
      hostRef.current = updated;
      setHost(updated);
      return updated;
    },
    [],
  );

  const unpair = useCallback(async () => {
    const currentClient = hostRef.current ? new SapBotMobileClient(hostRef.current) : null;
    if (currentClient) {
      await currentClient.logoutSession().catch(() => {});
    }
    await clearPairedHost();
    setHost(null);
    setAuthError(null);
    setLastRouteSwitchNote(null);
    setAgents([]);
    setPendingInteractions([]);
  }, []);

  const subscribeEvents = useCallback((listener: (event: WsServerEvent) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const value = useMemo<HostContextValue>(
    () => ({
      booting,
      host,
      client,
      connectionState,
      wsConnectedEpoch,
      authError,
      lastRouteSwitchNote,
      agents,
      pendingInteractions,
      pendingDeepLinkPair,
      dismissDeepLinkPair,
      refreshAgents,
      refreshInteractions,
      resolveInteraction,
      pairWithHost,
      loginWithCredentials,
      updateHostRoutes,
      runRouteFailover,
      unpair,
      subscribeEvents,
    }),
    [
      booting,
      host,
      client,
      connectionState,
      wsConnectedEpoch,
      authError,
      lastRouteSwitchNote,
      agents,
      pendingInteractions,
      pendingDeepLinkPair,
      dismissDeepLinkPair,
      refreshAgents,
      refreshInteractions,
      resolveInteraction,
      pairWithHost,
      loginWithCredentials,
      updateHostRoutes,
      runRouteFailover,
      unpair,
      subscribeEvents,
    ],
  );

  return <HostContext.Provider value={value}>{children}</HostContext.Provider>;
}

export function useHost(): HostContextValue {
  const ctx = useContext(HostContext);
  if (!ctx) {
    throw new Error("useHost must be used inside HostProvider");
  }
  return ctx;
}
