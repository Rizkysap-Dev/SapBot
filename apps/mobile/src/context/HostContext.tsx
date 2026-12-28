import {
  type AdminUnlockStatus,
  type Agent,
  type AgentGovernanceDraft,
  type AuthSessionResult,
  type EstopStatus,
  type InteractionRequest,
  type PersonalSettings,
  parsePairingUrl,
  type ResolveGovernanceDraftInput,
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
import {
  type AdminPinChallenge,
  type AdminPinPrompt,
  BridgeHttpError,
  SapBotMobileClient,
  type WsConnectionState,
} from "../client";
import { useLiveList } from "../hooks/useLiveList";
import { useI18n } from "../i18n";
import {
  enqueueOfflineOutboxItem,
  flushOfflineOutbox,
  listOfflineOutbox,
  type OfflineOutboxItem,
  OutboxEnvironmentError,
  type OutboxFlushOptions,
  type OutboxInput,
  removeOfflineOutboxItem,
} from "../offline/outbox";
import {
  clearPairedHost,
  dedupeFallbackUrls,
  getPairedHostKey,
  listPairedHosts,
  normalizeRouteUrl,
  type PairedHostConfig,
  removePairedHost,
  sanitizePairedHostConfig,
  savePairedHost,
  switchActivePairedHost,
} from "../pairing";
import { assertAllowedEndpointTransport, assessHostCompatibility } from "../pairingDiagnostics";
import {
  type PushRegistrationOutcome,
  registerMobileExpoPushToken,
  unregisterMobileExpoPushToken,
} from "../push/expoPush";
import { type RouteFailoverResult, selectBestServerRoute } from "../routes";
import {
  clearBiometricRemoteAdminPin,
  getBiometricUnlockAvailability,
  hasBiometricRemoteAdminPin,
  saveBiometricRemoteAdminPin,
  unlockBiometricRemoteAdminPin,
} from "../security/pinLock";
import { setMobileThemePreference } from "../theme";
import { createPersonalSettingsSync } from "./personalSettingsSync";

export type BlockedPermissionNotice = Extract<WsServerEvent, { type: "permission.blocked" }>;

export interface DeepLinkPairProposal {
  url: string;
  token: string;
  name: string;
  environmentId?: string;
}

export interface ActiveAdminPinChallenge extends AdminPinChallenge {
  id: string;
}

type UnlockResult = { pin: string; sessionUnlocked?: boolean } | null;
interface UnlockRequest {
  challenge: ActiveAdminPinChallenge;
  waiters: Array<(result: UnlockResult) => void>;
  finish: (result: UnlockResult) => void;
}

export interface CredentialLoginInput {
  url: string;
  username: string;
  password: string;
  deviceName?: string;
  pairingToken?: string;
  fallbackUrls?: string[];
  mode?: "setup" | "login";
}

interface HostContextValue {
  booting: boolean;
  host: PairedHostConfig | null;
  hosts: PairedHostConfig[];
  hostPlatform: string | null;
  hostVersion: string | null;
  hostVersionWarning: string | null;
  client: SapBotMobileClient | null;
  connectionState: WsConnectionState;
  wsConnectedEpoch: number;
  authError: string | null;
  lastRouteSwitchNote: string | null;
  agents: Agent[];
  activeAgentId: string | null;
  setActiveAgentId: (agentId: string | null) => void;
  estopStatus: EstopStatus | null;
  pendingInteractions: InteractionRequest[];
  blockedPermissionNotices: BlockedPermissionNotice[];
  dismissBlockedPermissionNotice: (notice: BlockedPermissionNotice) => void;
  clearBlockedPermissionNotices: () => void;
  governanceDrafts: AgentGovernanceDraft[];
  refreshGovernanceDrafts: () => Promise<void>;
  resolveGovernanceDraft: (
    input: ResolveGovernanceDraftInput,
    prompt?: AdminPinPrompt,
  ) => Promise<{ draft: AgentGovernanceDraft; agent: Agent | null } | null>;
  pendingDeepLinkPair: DeepLinkPairProposal | null;
  sessionAdminPin: string;
  setSessionAdminPin: (pin: string) => void;
  remoteDesktopAdminPin: string;
  setRemoteDesktopAdminPin: (pin: string) => void;
  clearSessionAdminPins: () => void;
  adminUnlockStatus: AdminUnlockStatus | null;
  refreshAdminUnlockStatus: () => Promise<AdminUnlockStatus | null>;
  unlockAdminSession: (pin: string, ttlMinutes?: number) => Promise<AdminUnlockStatus>;
  lockAdminSession: (all?: boolean) => Promise<AdminUnlockStatus | null>;
  pendingAdminPinChallenge: ActiveAdminPinChallenge | null;
  requestAdminUnlock: (
    challenge?: Partial<AdminPinChallenge>,
  ) => Promise<{ pin: string; sessionUnlocked?: boolean } | null>;
  resolveAdminPinChallenge: (result: { pin: string; sessionUnlocked?: boolean } | null) => void;
  biometricAdminPinAvailable: { supported: boolean; enrolled: boolean; label: string };
  hasStoredBiometricAdminPin: boolean;
  saveBiometricAdminPin: (pin: string) => Promise<void>;
  clearBiometricAdminPin: () => Promise<void>;
  unlockBiometricAdminPin: (
    promptMessage?: string,
  ) => Promise<{ ok: true; pin: string } | { ok: false; error: string }>;
  personalSettings: PersonalSettings | null;
  refreshPersonalSettings: () => Promise<PersonalSettings | null>;
  updatePersonalSettings: (patch: Partial<PersonalSettings>) => Promise<PersonalSettings | null>;
  isChatVoiceActive: () => boolean;
  setChatVoiceActive: (busy: boolean) => void;
  dismissDeepLinkPair: () => void;
  addCreatedAgent: (agent: Agent) => void;
  applyAgentChange: (id: string, patch: Partial<Agent> | null) => void;
  refreshAgents: () => Promise<void>;
  refreshEstopStatus: () => Promise<void>;
  engageEmergencyStop: (reason?: string, adminPin?: string | null) => Promise<EstopStatus | null>;
  releaseEmergencyStop: (adminPin?: string | null) => Promise<EstopStatus | null>;
  refreshInteractions: () => Promise<void>;
  resolveInteraction: (
    input: ResolveInteractionInput,
    adminPin?: string | null,
    prompt?: AdminPinPrompt,
  ) => Promise<void>;
  pairWithHost: (config: PairedHostConfig) => Promise<void>;
  loginWithCredentials: (input: CredentialLoginInput) => Promise<AuthSessionResult>;
  switchHost: (hostId: string) => Promise<boolean>;
  removeHost: (hostId: string) => Promise<boolean>;
  clearAllHosts: () => Promise<void>;
  updateHostRoutes: (patch: {
    url?: string;
    fallbackUrls?: string[];
    routeMode?: "auto" | "pinned";
  }) => Promise<PairedHostConfig | null>;
  runRouteFailover: () => Promise<RouteFailoverResult | null>;
  unpair: () => Promise<boolean>;
  subscribeEvents: (listener: (event: WsServerEvent) => void) => () => void;
  unreadNotificationCount: number;
  refreshUnreadNotifications: () => Promise<void>;
  pushRegistration: PushRegistrationOutcome | null;
  registerPushNotifications: (requestPermissions?: boolean) => Promise<PushRegistrationOutcome>;
  outboxItems: OfflineOutboxItem[];
  outboxError: "environment" | "unavailable" | null;
  enqueueOfflineMessage: (input: OutboxInput) => Promise<OfflineOutboxItem>;
  flushOutbox: (options: OutboxFlushOptions) => Promise<{
    sentIds: string[];
    remaining: OfflineOutboxItem[];
  }>;
  removeOutboxItem: (id: string) => Promise<void>;
}

const HostContext = createContext<HostContextValue | null>(null);

export function HostProvider({ children }: PropsWithChildren) {
  const { language, setLanguage } = useI18n();
  const [booting, setBooting] = useState(true);
  const [hosts, setHosts] = useState<PairedHostConfig[]>([]);
  const [host, setHost] = useState<PairedHostConfig | null>(null);
  const [hostPlatform, setHostPlatform] = useState<string | null>(null);
  const [hostVersion, setHostVersion] = useState<string | null>(null);
  const [hostVersionWarning, setHostVersionWarning] = useState<string | null>(null);
  const [adminPinsByHostId, setAdminPinsByHostId] = useState<Record<string, string>>({});
  const [adminUnlockStatus, setAdminUnlockStatus] = useState<AdminUnlockStatus | null>(null);
  const [pendingAdminPinChallenge, setPendingAdminPinChallenge] = useState<ActiveAdminPinChallenge | null>(
    null,
  );
  const unlockQueue = useRef<UnlockRequest[]>([]);
  const adminChallengeSeqRef = useRef(0);
  const [biometricAdminPinAvailable, setBiometricAdminPinAvailable] = useState<{
    supported: boolean;
    enrolled: boolean;
    label: string;
  }>({ supported: false, enrolled: false, label: "Biometrics" });
  const [hasStoredBiometricAdminPin, setHasStoredBiometricAdminPin] = useState(false);
  const [personalSettings, setPersonalSettings] = useState<PersonalSettings | null>(null);
  const [connectionState, setConnectionState] = useState<WsConnectionState>("disconnected");
  const [wsConnectedEpoch, setWsConnectedEpoch] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [lastRouteSwitchNote, setLastRouteSwitchNote] = useState<string | null>(null);
  const [agents, agentList] = useLiveList<Agent>();
  const [activeAgentId, setActiveAgentId] = useState<string | null>(null);
  const [estopStatus, setEstopStatus] = useState<EstopStatus | null>(null);
  const [pendingInteractions, interactionList] = useLiveList<InteractionRequest>();
  const [blockedPermissionNotices, setBlockedPermissionNotices] = useState<BlockedPermissionNotice[]>([]);
  const [governanceDrafts, draftList] = useLiveList<AgentGovernanceDraft>();
  const [pendingDeepLinkPair, setPendingDeepLinkPair] = useState<DeepLinkPairProposal | null>(null);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [pushRegistration, setPushRegistration] = useState<PushRegistrationOutcome | null>(null);
  const [outboxError, setOutboxError] = useState<HostContextValue["outboxError"]>(null);
  const [outboxItems, setOutboxItems] = useState<OfflineOutboxItem[]>([]);
  const [wsReconnectKey, setWsReconnectKey] = useState(0);
  const listenersRef = useRef(new Set<(event: WsServerEvent) => void>());
  const hostRef = useRef<PairedHostConfig | null>(host);
  hostRef.current = host;
  const connectionStateRef = useRef<WsConnectionState>(connectionState);
  connectionStateRef.current = connectionState;
  const authErrorRef = useRef<string | null>(authError);
  authErrorRef.current = authError;
  const failoverInFlightRef = useRef(false);
  const lastFailoverRef = useRef<{ epoch: number; at: number } | null>(null);
  const chatVoiceBusyRef = useRef(false);
  const appStateRef = useRef<AppStateStatus | string | null | undefined>(AppState.currentState);

  const isChatVoiceActive = useCallback(() => chatVoiceBusyRef.current, []);
  const setChatVoiceActive = useCallback((busy: boolean) => {
    chatVoiceBusyRef.current = busy;
  }, []);

  useEffect(() => {
    setActiveAgentId(null);
  }, [host?.id]);

  const client = useMemo(() => (host ? new SapBotMobileClient(host) : null), [host]);
  const clientRef = useRef<SapBotMobileClient | null>(client);
  clientRef.current = client;
  const hostsRef = useRef<PairedHostConfig[]>(hosts);
  hostsRef.current = hosts;
  const activeHostKey = host ? getPairedHostKey(host) : "";
  const sessionAdminPin = activeHostKey ? (adminPinsByHostId[activeHostKey] ?? "") : "";

  useEffect(() => {
    let active = true;
    setHasStoredBiometricAdminPin(false);
    void Promise.all([
      getBiometricUnlockAvailability(),
      activeHostKey ? hasBiometricRemoteAdminPin(activeHostKey) : Promise.resolve(false),
    ]).then(([avail, hasStored]) => {
      if (!active) return;
      setBiometricAdminPinAvailable(avail);
      setHasStoredBiometricAdminPin(hasStored);
    });
    return () => {
      active = false;
    };
  }, [activeHostKey]);

  // Keep callbacks bound to the selection that created them, including a switch away and back.
  const isCurrentHost = useCallback(
    () => client !== null && clientRef.current === client && hostRef.current === host,
    [client, host],
  );

  const setSessionAdminPin = useCallback(
    (pin: string) => {
      if (!isCurrentHost()) return;
      const key = activeHostKey;
      setAdminPinsByHostId((prev) => {
        if (!pin) {
          if (!(key in prev)) return prev;
          const copy = { ...prev };
          delete copy[key];
          return copy;
        }
        return { ...prev, [key]: pin };
      });
    },
    [activeHostKey, isCurrentHost],
  );

  const clearSessionAdminPins = useCallback(() => {
    setAdminPinsByHostId({});
  }, []);

  const refreshAdminUnlockStatus = useCallback(async (): Promise<AdminUnlockStatus | null> => {
    if (!client || !isCurrentHost()) return null;
    try {
      const status = await client.getAdminUnlockStatus();
      if (!isCurrentHost()) return null;
      setAdminUnlockStatus(status);
      return status;
    } catch {
      return null;
    }
  }, [client, isCurrentHost]);

  const unlockAdminSession = useCallback(
    async (pin: string, ttlMinutes?: number): Promise<AdminUnlockStatus> => {
      if (!client || !isCurrentHost()) {
        throw new Error("No active host paired.");
      }
      const status = await client.unlockAdminSession(pin, ttlMinutes);
      if (isCurrentHost()) setAdminUnlockStatus(status);
      return status;
    },
    [client, isCurrentHost],
  );

  const lockAdminSession = useCallback(
    async (all = false): Promise<AdminUnlockStatus | null> => {
      if (!client || !isCurrentHost()) return null;
      setAdminPinsByHostId({});
      try {
        const status = await client.lockAdminSession(all);
        if (!isCurrentHost()) return null;
        setAdminUnlockStatus(status);
        return status;
      } catch {
        return null;
      }
    },
    [client, isCurrentHost],
  );

  const challengeId = pendingAdminPinChallenge?.id;
  const resolveAdminPinChallenge = useCallback(
    (result: UnlockResult) => {
      if (!isCurrentHost() || !challengeId || unlockQueue.current[0]?.challenge.id !== challengeId) return;
      unlockQueue.current.shift()?.finish(result);
      setPendingAdminPinChallenge(unlockQueue.current[0]?.challenge ?? null);
    },
    [challengeId, isCurrentHost],
  );

  const requestAdminUnlock = useCallback(
    (challenge?: Partial<AdminPinChallenge>): Promise<UnlockResult> => {
      const signal = challenge?.prompt?.signal;
      if (!isCurrentHost() || signal?.aborted) return Promise.resolve(null);
      return new Promise((resolve) => {
        const queue = unlockQueue.current;
        // Ordinary session unlocks can share a response. Each pending decision
        // needs its own confirmation and must be independently cancellable.
        const shared = !signal && queue.find((entry) => !entry.challenge.prompt);
        if (shared) {
          shared.waiters.push(resolve);
          return;
        }
        const entry: UnlockRequest = {
          challenge: {
            id: `adm-${++adminChallengeSeqRef.current}`,
            path: challenge?.path ?? "/api/admin/unlock",
            method: challenge?.method ?? "POST",
            error: challenge?.error ?? "Admin PIN verification is required.",
            code: challenge?.code,
            tier: challenge?.tier,
            comfortLevel: challenge?.comfortLevel,
            adminPinConfigured: challenge?.adminPinConfigured,
            prompt: challenge?.prompt,
          },
          waiters: [resolve],
          finish(result) {
            signal?.removeEventListener("abort", cancel);
            for (const waiter of this.waiters) waiter(result);
          },
        };
        function cancel() {
          const index = queue.indexOf(entry);
          if (index < 0) return;
          queue.splice(index, 1);
          entry.finish(null);
          if (index === 0) setPendingAdminPinChallenge(queue[0]?.challenge ?? null);
        }
        signal?.addEventListener("abort", cancel);
        queue.push(entry);
        if (queue.length === 1) setPendingAdminPinChallenge(entry.challenge);
      });
    },
    [isCurrentHost],
  );

  useEffect(() => {
    if (!client) {
      setAdminUnlockStatus(null);
      return;
    }
    client.setAdminPinChallengeHandler((challenge) => requestAdminUnlock(challenge));
    void refreshAdminUnlockStatus();
    return () => {
      client.setAdminPinChallengeHandler(null);
      for (const entry of unlockQueue.current.splice(0)) entry.finish(null);
      setPendingAdminPinChallenge(null);
    };
  }, [client, refreshAdminUnlockStatus, requestAdminUnlock]);

  useEffect(() => {
    if (wsConnectedEpoch > 0) {
      void refreshAdminUnlockStatus();
    }
  }, [wsConnectedEpoch, refreshAdminUnlockStatus]);

  const saveBiometricAdminPin = useCallback(
    async (pin: string) => {
      if (!isCurrentHost()) {
        throw new Error("No active host paired.");
      }
      await saveBiometricRemoteAdminPin(activeHostKey, pin);
      if (isCurrentHost()) {
        setHasStoredBiometricAdminPin(true);
      }
    },
    [activeHostKey, isCurrentHost],
  );

  const clearBiometricAdminPin = useCallback(async () => {
    if (!isCurrentHost()) return;
    await clearBiometricRemoteAdminPin(activeHostKey);
    if (isCurrentHost()) {
      setHasStoredBiometricAdminPin(false);
    }
  }, [activeHostKey, isCurrentHost]);

  const unlockBiometricAdminPin = useCallback(
    async (promptMessage?: string): Promise<{ ok: true; pin: string } | { ok: false; error: string }> => {
      if (!isCurrentHost()) {
        return { ok: false, error: "No active host paired." };
      }
      const key = activeHostKey;
      const res = await unlockBiometricRemoteAdminPin(key, promptMessage);
      if (!isCurrentHost()) return { ok: false, error: "The active host changed." };
      if (res.ok) {
        setAdminPinsByHostId((prev) => ({ ...prev, [key]: res.pin }));
      }
      return res;
    },
    [activeHostKey, isCurrentHost],
  );

  const { refreshPersonalSettings, updatePersonalSettings } = useMemo(
    () =>
      createPersonalSettingsSync(
        client,
        () => clientRef.current === client,
        setPersonalSettings,
        setLanguage,
        setMobileThemePreference,
      ),
    [client, setLanguage],
  );

  const syncHostListState = useCallback(async () => {
    const store = await listPairedHosts();
    setHosts(store.hosts);
    const active =
      store.hosts.find((h) => getPairedHostKey(h) === store.activeHostId) ?? store.hosts[0] ?? null;
    setHost(active);
    return store;
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await syncHostListState();
      } finally {
        setBooting(false);
      }
    })();
  }, [syncHostListState]);

  useEffect(() => {
    const handleDeepLink = (rawUrl: string | null) => {
      if (!rawUrl) return;
      const parsed = parsePairingUrl(rawUrl);
      if (parsed) {
        setPendingDeepLinkPair({
          url: parsed.url,
          token: parsed.token,
          name: parsed.name || "SapBot Host",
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

  const addCreatedAgent = useCallback(
    (created: Agent) => {
      if (isCurrentHost()) agentList.insert(created);
    },
    [agentList, isCurrentHost],
  );

  const applyAgentChange = useCallback(
    (id: string, patch: Partial<Agent> | null) => {
      if (!isCurrentHost()) return;
      if (patch) {
        agentList.update(id, patch);
      } else {
        agentList.remove(id);
        setBlockedPermissionNotices((prev) => prev.filter((item) => item.agentId !== id));
      }
    },
    [agentList, isCurrentHost],
  );

  const refreshAgents = useCallback(async () => {
    if (!client || !isCurrentHost()) return;
    try {
      await agentList.refresh(() => client.listAgents(), isCurrentHost);
    } catch (err) {
      if (isCurrentHost() && err instanceof BridgeHttpError) {
        if (err.status === 401 || (err.status === 403 && /revoked|paused/i.test(err.message))) {
          setAuthError(err.message);
          if (err.status === 401 || /revoked/i.test(err.message)) {
            setConnectionState("error");
          }
        }
      }
      throw err;
    }
  }, [agentList, client, isCurrentHost]);

  const refreshInteractions = useCallback(async () => {
    if (!client || !isCurrentHost()) return;
    await interactionList.refresh(() => client.listInteractions(), isCurrentHost);
  }, [client, interactionList, isCurrentHost]);

  const refreshGovernanceDrafts = useCallback(async () => {
    if (!client || !isCurrentHost()) return;
    try {
      await draftList.refresh(() => client.listGovernanceDrafts(), isCurrentHost);
    } catch (err) {
      // Older hosts may not expose the governance endpoint.
      if (err instanceof BridgeHttpError && err.status === 404) return;
      throw err;
    }
  }, [client, draftList, isCurrentHost]);

  const resolveGovernanceDraft = useCallback(
    async (input: ResolveGovernanceDraftInput, prompt?: AdminPinPrompt) => {
      if (!client || !isCurrentHost() || prompt?.signal.aborted) return null;
      const res = await client.resolveGovernanceDraft(input, prompt);
      if (!isCurrentHost()) return null;
      // The global unlock dialog owns the session PIN, including any replacement used on retry.
      draftList.update(res.draft.id, res.draft);
      if (res.agent) agentList.update(res.agent.id, res.agent);
      return res;
    },
    [agentList, client, draftList, isCurrentHost],
  );

  const dismissBlockedPermissionNotice = useCallback((notice: BlockedPermissionNotice) => {
    // An older grant can finish after the same tool has been blocked again.
    setBlockedPermissionNotices((prev) => prev.filter((item) => item !== notice));
  }, []);

  const clearBlockedPermissionNotices = useCallback(() => {
    setBlockedPermissionNotices([]);
  }, []);

  const refreshEstopStatus = useCallback(async () => {
    const activeClient = client;
    if (!activeClient) return;
    try {
      const next = await activeClient.getEstopStatus();
      if (clientRef.current !== activeClient) return;
      setEstopStatus(next);
    } catch {
      // Ignore ESTOP probe failure on legacy hosts
    }
  }, [client]);

  const engageEmergencyStop = useCallback(
    async (reason?: string, adminPin?: string | null) => {
      const activeClient = client;
      if (!activeClient) return null;
      const effectivePin = (adminPin ?? sessionAdminPin).trim() || undefined;
      const next = await activeClient.engageEmergencyStop(reason, effectivePin);
      if (effectivePin) setSessionAdminPin(effectivePin);
      if (clientRef.current === activeClient) setEstopStatus(next);
      return next;
    },
    [client, sessionAdminPin, setSessionAdminPin],
  );

  const releaseEmergencyStop = useCallback(
    async (adminPin?: string | null) => {
      const activeClient = client;
      if (!activeClient) return null;
      const effectivePin = (adminPin ?? sessionAdminPin).trim() || undefined;
      const next = await activeClient.releaseEmergencyStop(effectivePin);
      if (effectivePin) setSessionAdminPin(effectivePin);
      if (clientRef.current === activeClient) setEstopStatus(next);
      return next;
    },
    [client, sessionAdminPin, setSessionAdminPin],
  );

  const resolveInteraction = useCallback(
    async (input: ResolveInteractionInput, adminPin?: string | null, prompt?: AdminPinPrompt) => {
      if (!client || !isCurrentHost()) return;
      const effectivePin = (adminPin ?? sessionAdminPin).trim() || undefined;
      await client.resolveInteraction(input, effectivePin, prompt);
      if (isCurrentHost()) interactionList.remove(input.interactionId);
    },
    [client, interactionList, isCurrentHost, sessionAdminPin],
  );

  const languageRef = useRef(language);
  languageRef.current = language;
  const hostEpoch = useRef(0);
  const manualChange = useRef(false);
  // Serialize secure-store read/modify/write pairs. An explicit selection
  // supersedes route probes immediately, even while a write is still pending.
  const hostWrites = useRef<Promise<void>>(Promise.resolve());
  const writeHost = useCallback(<T,>(fn: () => Promise<T>) => {
    const next = hostWrites.current.then(fn);
    hostWrites.current = next.then(
      () => {},
      () => {},
    );
    return next;
  }, []);
  const selectHost = useCallback(async <T,>(operation: (current: () => boolean) => Promise<T>) => {
    const epoch = ++hostEpoch.current;
    manualChange.current = true;
    try {
      return await operation(() => epoch === hostEpoch.current);
    } finally {
      if (hostEpoch.current === epoch) manualChange.current = false;
    }
  }, []);
  const runRouteFailover = useCallback(async (): Promise<RouteFailoverResult | null> => {
    const currentHost = hostRef.current;
    const epoch = hostEpoch.current;
    const stale = () => hostRef.current !== currentHost || hostEpoch.current !== epoch;
    if (!currentHost || manualChange.current || failoverInFlightRef.current) {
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
      if (stale()) return null;
      if (result.selectedUrl && result.selectedUrl !== currentHost.url) {
        const allRoutes = [currentHost.url, ...fallbacks];
        const nextHost = sanitizePairedHostConfig({
          ...currentHost,
          url: result.selectedUrl,
          fallbackUrls: dedupeFallbackUrls(result.selectedUrl, allRoutes),
        });
        const saved = await writeHost(async () => (stale() ? null : savePairedHost(nextHost)));
        if (!saved || stale()) return null;
        const store = await listPairedHosts();
        if (stale()) return null;
        setHosts(store.hosts);
        hostRef.current = saved;
        setHost(saved);
        setLastRouteSwitchNote(
          languageRef.current === "en"
            ? `Route switched automatically to ${result.selectedUrl}`
            : `Rute otomatis beralih ke ${result.selectedUrl}`,
        );
      }
      return result;
    } finally {
      failoverInFlightRef.current = false;
    }
  }, [writeHost]);

  useEffect(() => {
    const triggerResumeRecovery = () => {
      const activeClient = clientRef.current;
      if (!activeClient) return;
      void (async () => {
        // Probe the current connection first. Repeated failures trigger route discovery.
        if (connectionStateRef.current === "connected") {
          await refreshAgents().catch(() => {});
          if (clientRef.current !== activeClient) return;
          await Promise.allSettled([refreshInteractions(), refreshGovernanceDrafts()]);
          if (clientRef.current !== activeClient) return;
          activeClient.nudgeWebSocket();
        } else if (!(connectionStateRef.current === "error" && authErrorRef.current)) {
          setWsReconnectKey((k) => k + 1);
        }
      })();
    };

    const sub = AppState.addEventListener("change", (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (prevState !== "active" && nextState === "active" && clientRef.current) {
        triggerResumeRecovery();
      }
    });

    const g = globalThis as {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    };
    const onWebOnline = () => {
      if (Platform.OS === "web" && clientRef.current) {
        triggerResumeRecovery();
      }
    };
    if (Platform.OS === "web" && typeof g.addEventListener === "function") {
      g.addEventListener("online", onWebOnline);
    }

    return () => {
      sub.remove();
      if (Platform.OS === "web" && typeof g.removeEventListener === "function") {
        g.removeEventListener("online", onWebOnline);
      }
    };
  }, [client, refreshAgents, refreshGovernanceDrafts, refreshInteractions]);

  useEffect(() => {
    if (!client) {
      agentList.reset();
      setEstopStatus(null);
      interactionList.reset();
      setBlockedPermissionNotices([]);
      draftList.reset();
      setPersonalSettings(null);
      setHostPlatform(null);
      setHostVersion(null);
      setHostVersionWarning(null);
      setConnectionState("disconnected");
      setAuthError(null);
      return;
    }

    let cancelled = false;
    const isStale = () => cancelled || clientRef.current !== client;
    setAuthError(null);
    let hasConnectedOnce = false;
    void Promise.all([
      refreshAgents(),
      refreshInteractions(),
      refreshEstopStatus(),
      refreshGovernanceDrafts().catch(() => {}),
    ]).catch(() => {});
    void refreshPersonalSettings().catch(() => {});
    void client
      .getDescriptor()
      .then((desc) => {
        if (!isStale()) {
          setHostPlatform(desc.platform ?? null);
          setHostVersion(desc.version && desc.version !== "0.0.0" ? desc.version : null);
          const compat = assessHostCompatibility(desc, { lang: languageRef.current });
          setHostVersionWarning(!compat.versionCompatible ? compat.warningMessage : null);
          if (desc.paused) {
            setAuthError("Mobile bridge paused");
          }
        }
      })
      .catch(() => {
        if (!isStale()) {
          setHostPlatform(hostRef.current?.mode === "vps" ? "linux" : null);
          setHostVersion(null);
          setHostVersionWarning(null);
        }
      });

    let disconnect: () => void = () => {};
    try {
      disconnect = client.connectWebSocket(
        (event) => {
          if (isStale()) return;
          if (event.type === "agent.upserted") {
            agentList.upsert(event.agent);
          } else if (event.type === "agent.deleted") {
            applyAgentChange(event.agentId, null);
          } else if (event.type === "interaction.requested") {
            interactionList.insert(event.interaction);
          } else if (event.type === "interaction.resolved") {
            interactionList.remove(event.interactionId);
          } else if (event.type === "permission.blocked") {
            setBlockedPermissionNotices((prev) => [
              event,
              ...prev
                .filter((item) => !(item.agentId === event.agentId && item.toolName === event.toolName))
                .slice(0, 9),
            ]);
          } else if (event.type === "governance.draft.updated") {
            draftList.prepend(event.draft);
          } else if (event.type === "estop.updated") {
            setEstopStatus(event.status);
          } else if (event.type === "notification.created") {
            setUnreadNotificationCount((prev) => prev + 1);
          }

          for (const listener of listenersRef.current) {
            listener(event);
          }
        },
        (state) => {
          if (isStale()) return;
          setConnectionState(state);
          if (state === "connected") {
            setAuthError(null);
            setWsConnectedEpoch((e) => e + 1);
            if (hasConnectedOnce) {
              void refreshAgents().catch(() => {});
              void refreshInteractions().catch(() => {});
              void refreshGovernanceDrafts().catch(() => {});
              void refreshEstopStatus().catch(() => {});
              void refreshPersonalSettings().catch(() => {});
            }
            hasConnectedOnce = true;
          }
        },
        (reason) => {
          if (isStale()) return;
          setAuthError(reason);
        },
        (attempt) => {
          if (isStale() || attempt < 2 || manualChange.current || failoverInFlightRef.current) return;
          const cur = hostRef.current;
          if (!cur?.fallbackUrls?.length || cur.routeMode === "pinned") return;
          const now = Date.now();
          const last = lastFailoverRef.current;
          if (last && last.epoch === hostEpoch.current && now - last.at < 30_000) return;
          lastFailoverRef.current = { epoch: hostEpoch.current, at: now };
          void runRouteFailover().catch(() => {});
        },
      );
    } catch (err) {
      setConnectionState("error");
      setAuthError(err instanceof Error ? err.message : "Invalid host endpoint URL.");
    }

    return () => {
      cancelled = true;
      disconnect();
    };
  }, [
    client,
    agentList,
    applyAgentChange,
    draftList,
    interactionList,
    refreshAgents,
    refreshInteractions,
    refreshGovernanceDrafts,
    refreshPersonalSettings,
    runRouteFailover,
    wsReconnectKey,
  ]);

  const resetHostState = useCallback(() => {
    setAuthError(null);
    setLastRouteSwitchNote(null);
    setHostVersion(null);
    setHostVersionWarning(null);
    setConnectionState("disconnected");
    setWsConnectedEpoch(0);
    setAdminUnlockStatus(null);
    setEstopStatus(null);
    agentList.reset();
    setActiveAgentId(null);
    interactionList.reset();
    setPersonalSettings(null);
    setBlockedPermissionNotices([]);
    draftList.reset();
    setUnreadNotificationCount(0);
    setPushRegistration(null);
  }, [agentList, draftList, interactionList]);

  const pairWithHost = useCallback(
    async (config: PairedHostConfig) => {
      return selectHost(async (currentSelection) => {
        const cleanPrimary = assertAllowedEndpointTransport(
          normalizeRouteUrl(config.url) ?? config.url.trim().replace(/\/+$/, ""),
          language,
        );
        const checkedFallbacks = dedupeFallbackUrls(cleanPrimary, config.fallbackUrls).map((fb) =>
          assertAllowedEndpointTransport(fb, language),
        );
        const tempClient = new SapBotMobileClient({ ...config, url: cleanPrimary });
        const [info, descriptor] = await Promise.all([
          tempClient.getHostInfo(),
          tempClient.getDescriptor().catch(() => null),
        ]);

        const expectedEnv = config.environmentId?.trim();
        const actualEnv = (descriptor?.environmentId ?? info.environmentId)?.trim();
        if (expectedEnv && actualEnv && actualEnv !== expectedEnv) {
          throw new Error(`Environment mismatch (expected ${expectedEnv}, got ${actualEnv})`);
        }
        if (descriptor?.paused || info.paused) {
          throw new Error("Mobile bridge is currently paused on host.");
        }

        const resolved = sanitizePairedHostConfig({
          ...config,
          url: cleanPrimary,
          token: config.token.trim(),
          name: descriptor?.name || info.hostName || config.name || "SapBot Host",
          environmentId: actualEnv || expectedEnv,
          deviceId: info.currentDeviceId ?? config.deviceId,
          mode: descriptor?.mode ?? config.mode,
          fallbackUrls: checkedFallbacks,
          routeMode: config.routeMode ?? "auto",
        });
        if (!currentSelection()) return;
        const saved = await writeHost(() => savePairedHost(resolved));
        const store = await listPairedHosts();
        if (!currentSelection()) return;
        setHosts(store.hosts);
        resetHostState();
        setHostPlatform(descriptor?.platform ?? (saved.mode === "vps" ? "linux" : null));
        setHostVersion(descriptor?.version && descriptor.version !== "0.0.0" ? descriptor.version : null);
        const compat = descriptor ? assessHostCompatibility(descriptor, { lang: language }) : null;
        setHostVersionWarning(compat && !compat.versionCompatible ? compat.warningMessage : null);
        hostRef.current = saved;
        setHost(saved);
      });
    },
    [language, resetHostState, selectHost, writeHost],
  );

  const loginWithCredentials = useCallback(
    async (input: CredentialLoginInput): Promise<AuthSessionResult> => {
      return selectHost(async (currentSelection) => {
        const cleanPrimary = assertAllowedEndpointTransport(
          normalizeRouteUrl(input.url) ?? input.url.trim().replace(/\/+$/, ""),
          language,
        );
        const checkedFallbacks = dedupeFallbackUrls(cleanPrimary, input.fallbackUrls).map((fb) =>
          assertAllowedEndpointTransport(fb, language),
        );
        const descriptor = await SapBotMobileClient.probeDescriptor(cleanPrimary).catch(() => null);
        if (descriptor?.paused) {
          throw new Error("Mobile bridge is currently paused on host.");
        }
        const useSetup =
          input.mode === "setup" || (input.mode === undefined && descriptor?.authConfigured === false);
        const defaultDeviceName =
          Platform.OS === "ios" ? "iPhone / iPad" : Platform.OS === "android" ? "Android" : "Mobile Web";
        const basePayload = {
          username: input.username.trim(),
          password: input.password,
          deviceName: input.deviceName?.trim() || defaultDeviceName,
          platform: Platform.OS,
        };
        const cleanPairingToken = input.pairingToken?.trim();

        const result = useSetup
          ? await SapBotMobileClient.authSetup(cleanPrimary, {
              ...basePayload,
              ...(cleanPairingToken ? { pairingToken: cleanPairingToken } : {}),
            })
          : await SapBotMobileClient.authLogin(cleanPrimary, basePayload);

        if (result.pendingApproval || !result.token) {
          return result;
        }

        const resolvedDescriptor = result.descriptor ?? descriptor;
        const resolved = sanitizePairedHostConfig({
          url: cleanPrimary,
          token: result.token,
          name: resolvedDescriptor?.name || "SapBot Server",
          environmentId: resolvedDescriptor?.environmentId,
          fallbackUrls: checkedFallbacks,
          deviceId: result.device.id,
          username: input.username.trim().toLowerCase(),
          mode: resolvedDescriptor?.mode ?? "vps",
          routeMode: "auto",
        });
        if (!currentSelection()) return result;
        const saved = await writeHost(() => savePairedHost(resolved));
        const store = await listPairedHosts();
        if (!currentSelection()) return result;
        setHosts(store.hosts);
        resetHostState();
        setHostPlatform(resolvedDescriptor?.platform ?? (saved.mode === "vps" ? "linux" : null));
        setHostVersion(
          resolvedDescriptor?.version && resolvedDescriptor.version !== "0.0.0"
            ? resolvedDescriptor.version
            : null,
        );
        const compat = resolvedDescriptor
          ? assessHostCompatibility(resolvedDescriptor, { lang: language })
          : null;
        setHostVersionWarning(compat && !compat.versionCompatible ? compat.warningMessage : null);
        hostRef.current = saved;
        setHost(saved);
        return result;
      });
    },
    [language, resetHostState, selectHost, writeHost],
  );

  const switchHost = useCallback(
    async (hostId: string) => {
      return selectHost(async (currentSelection) => {
        if (!currentSelection()) return false;
        const next = await writeHost(() => switchActivePairedHost(hostId));
        if (!next) return false;
        const store = await listPairedHosts();
        if (!currentSelection()) return false;
        setHosts(store.hosts);
        resetHostState();
        setHostPlatform(next.mode === "vps" ? "linux" : null);
        hostRef.current = next;
        setHost(next);
        return true;
      });
    },
    [resetHostState, selectHost, writeHost],
  );

  const removeHost = useCallback(
    async (hostId: string) => {
      if (!isCurrentHost()) return false;
      return selectHost(async (currentSelection) => {
        const storeBefore = await listPairedHosts();
        const target =
          storeBefore.hosts.find((h) => getPairedHostKey(h) === hostId || h.url === hostId) ?? null;
        if (!currentSelection() || !target) return false;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            new SapBotMobileClient(target).logoutSession().catch(() => {}),
            new Promise<void>((resolve) => {
              timeout = setTimeout(resolve, 1500);
            }),
          ]);
        } finally {
          clearTimeout(timeout);
        }
        if (!currentSelection()) return false;
        const result = await writeHost(async () => (currentSelection() ? removePairedHost(hostId) : null));
        if (!result) return false;
        const { activeHost, hosts: nextHosts } = result;
        const targetKey = getPairedHostKey(target);
        await clearBiometricRemoteAdminPin(targetKey).catch(() => {});
        setAdminPinsByHostId((prev) => {
          if (!(targetKey in prev)) return prev;
          const copy = { ...prev };
          delete copy[targetKey];
          return copy;
        });
        if (!currentSelection()) return false;
        setHosts(nextHosts);
        if (activeHost && getPairedHostKey(activeHost) === activeHostKey) return true;
        resetHostState();
        setHostPlatform(activeHost?.mode === "vps" ? "linux" : null);
        hostRef.current = activeHost;
        setHost(activeHost);
        return true;
      });
    },
    [activeHostKey, isCurrentHost, resetHostState, selectHost, writeHost],
  );

  const clearAllHosts = useCallback(async () => {
    return selectHost(async (currentSelection) => {
      for (const item of hostsRef.current) {
        await clearBiometricRemoteAdminPin(getPairedHostKey(item)).catch(() => {});
      }
      if (!currentSelection()) return;
      await writeHost(() => clearPairedHost());
      setAdminPinsByHostId({});
      setHasStoredBiometricAdminPin(false);
      if (!currentSelection()) return;
      setHosts([]);
      resetHostState();
      setHostPlatform(null);
      hostRef.current = null;
      setHost(null);
    });
  }, [resetHostState, selectHost, writeHost]);

  const updateHostRoutes = useCallback(
    async (patch: {
      url?: string;
      fallbackUrls?: string[];
      routeMode?: "auto" | "pinned";
    }): Promise<PairedHostConfig | null> => {
      if (!host || !isCurrentHost() || manualChange.current) return null;
      return selectHost(async (currentSelection) => {
        const current = host;
        const nextPrimary = patch.url
          ? assertAllowedEndpointTransport(normalizeRouteUrl(patch.url) ?? patch.url, language)
          : current.url;
        const nextFallbacks = dedupeFallbackUrls(nextPrimary, patch.fallbackUrls ?? current.fallbackUrls).map(
          (fb) => assertAllowedEndpointTransport(fb, language),
        );
        const updated = sanitizePairedHostConfig({
          ...current,
          url: nextPrimary,
          fallbackUrls: nextFallbacks,
          routeMode: patch.routeMode ?? current.routeMode ?? "auto",
        });
        if (!currentSelection()) return null;
        const saved = await writeHost(async () => (currentSelection() ? savePairedHost(updated) : null));
        if (!saved || !currentSelection()) return null;
        const store = await listPairedHosts();
        if (!currentSelection()) return null;
        setHosts(store.hosts);
        hostRef.current = saved;
        setHost(saved);
        return saved;
      });
    },
    [host, isCurrentHost, language, selectHost, writeHost],
  );

  const refreshUnreadNotifications = useCallback(async () => {
    const activeClient = clientRef.current;
    if (!activeClient) {
      setUnreadNotificationCount(0);
      return;
    }
    try {
      const summary = await activeClient.listNotifications({ limit: 1 });
      if (clientRef.current === activeClient) {
        setUnreadNotificationCount(summary.unreadCount);
      }
    } catch {
      // Ignore while offline
    }
  }, []);

  const registerPushNotifications = useCallback(
    async (requestPermissions = true): Promise<PushRegistrationOutcome> => {
      const activeClient = clientRef.current;
      if (!activeClient) {
        const res: PushRegistrationOutcome = { ok: false, reason: "No paired host connected." };
        setPushRegistration(res);
        return res;
      }
      const outcome = await registerMobileExpoPushToken(activeClient, { requestPermissions });
      if (clientRef.current === activeClient) setPushRegistration(outcome);
      return outcome;
    },
    [],
  );

  const refreshOutbox = useCallback(async (key: string, failure: HostContextValue["outboxError"] = null) => {
    const isCurrent = () => hostRef.current && getPairedHostKey(hostRef.current) === key;
    try {
      const items = await listOfflineOutbox(key);
      if (isCurrent()) {
        setOutboxItems(items);
        setOutboxError(failure);
      }
    } catch {
      if (isCurrent()) setOutboxError("unavailable");
    }
  }, []);

  const enqueueOfflineMessage = useCallback(
    async (input: OutboxInput) => {
      const item = await enqueueOfflineOutboxItem(input);
      // The write succeeded even if refreshing the visible list fails.
      await refreshOutbox(input.hostKey);
      return item;
    },
    [refreshOutbox],
  );

  const flushOutbox = useCallback(
    async (options: OutboxFlushOptions) => {
      const epoch = hostEpoch.current;
      const isCurrent = () => isCurrentHost() && epoch === hostEpoch.current && !manualChange.current;
      if (!activeHostKey || !client || !isCurrent()) return { sentIds: [], remaining: [] };
      let failure: HostContextValue["outboxError"] = null;
      try {
        return await flushOfflineOutbox(activeHostKey, client, options, {
          environmentId: host?.environmentId,
          isCurrent,
        });
      } catch (error) {
        failure = error instanceof OutboxEnvironmentError ? "environment" : "unavailable";
        throw error;
      } finally {
        if (isCurrent()) await refreshOutbox(activeHostKey, failure);
      }
    },
    [activeHostKey, client, host?.environmentId, isCurrentHost, refreshOutbox],
  );

  const removeOutboxItem = useCallback(
    async (id: string) => {
      if (!activeHostKey || clientRef.current !== client) return;
      await removeOfflineOutboxItem(activeHostKey, id);
      await refreshOutbox(activeHostKey);
    },
    [activeHostKey, client, refreshOutbox],
  );

  useEffect(() => {
    setOutboxItems([]);
    setOutboxError(null);
    if (!activeHostKey) {
      setUnreadNotificationCount(0);
      setPushRegistration(null);
      return;
    }
    void refreshOutbox(activeHostKey);
  }, [activeHostKey, refreshOutbox]);

  useEffect(() => {
    if (connectionState !== "connected" || !client || !activeHostKey) return;
    void refreshUnreadNotifications();
    void registerPushNotifications(false);
    void flushOutbox({ automatic: true }).catch(() => {
      // The inbox displays the failure for the current selection.
    });
  }, [
    connectionState,
    client,
    activeHostKey,
    refreshUnreadNotifications,
    registerPushNotifications,
    flushOutbox,
  ]);

  const unpair = useCallback(async () => {
    if (!client || !isCurrentHost() || manualChange.current) return false;
    const epoch = hostEpoch.current;
    await unregisterMobileExpoPushToken(client).catch(() => {});
    if (!isCurrentHost() || epoch !== hostEpoch.current) return false;
    return removeHost(activeHostKey);
  }, [activeHostKey, client, isCurrentHost, removeHost]);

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
      hosts,
      hostPlatform,
      hostVersion,
      hostVersionWarning,
      client,
      connectionState,
      wsConnectedEpoch,
      authError,
      lastRouteSwitchNote,
      agents,
      activeAgentId,
      setActiveAgentId,
      estopStatus,
      pendingInteractions,
      blockedPermissionNotices,
      governanceDrafts,
      pendingDeepLinkPair,
      sessionAdminPin,
      setSessionAdminPin,
      remoteDesktopAdminPin: sessionAdminPin,
      setRemoteDesktopAdminPin: setSessionAdminPin,
      clearSessionAdminPins,
      adminUnlockStatus,
      refreshAdminUnlockStatus,
      unlockAdminSession,
      lockAdminSession,
      pendingAdminPinChallenge,
      requestAdminUnlock,
      resolveAdminPinChallenge,
      biometricAdminPinAvailable,
      hasStoredBiometricAdminPin,
      saveBiometricAdminPin,
      clearBiometricAdminPin,
      unlockBiometricAdminPin,
      personalSettings,
      refreshPersonalSettings,
      updatePersonalSettings,
      isChatVoiceActive,
      setChatVoiceActive,
      dismissDeepLinkPair,
      addCreatedAgent,
      applyAgentChange,
      refreshAgents,
      refreshEstopStatus,
      engageEmergencyStop,
      releaseEmergencyStop,
      refreshInteractions,
      resolveInteraction,
      dismissBlockedPermissionNotice,
      clearBlockedPermissionNotices,
      refreshGovernanceDrafts,
      resolveGovernanceDraft,
      pairWithHost,
      loginWithCredentials,
      switchHost,
      removeHost,
      clearAllHosts,
      updateHostRoutes,
      runRouteFailover,
      unpair,
      subscribeEvents,
      unreadNotificationCount,
      refreshUnreadNotifications,
      pushRegistration,
      registerPushNotifications,
      outboxError,
      outboxItems: outboxItems.filter((item) => item.hostKey === activeHostKey),
      enqueueOfflineMessage,
      flushOutbox,
      removeOutboxItem,
    }),
    [
      booting,
      host,
      hosts,
      hostPlatform,
      hostVersion,
      hostVersionWarning,
      client,
      connectionState,
      wsConnectedEpoch,
      authError,
      lastRouteSwitchNote,
      agents,
      activeAgentId,
      setActiveAgentId,
      estopStatus,
      pendingInteractions,
      blockedPermissionNotices,
      governanceDrafts,
      pendingDeepLinkPair,
      sessionAdminPin,
      setSessionAdminPin,
      clearSessionAdminPins,
      adminUnlockStatus,
      refreshAdminUnlockStatus,
      unlockAdminSession,
      lockAdminSession,
      pendingAdminPinChallenge,
      requestAdminUnlock,
      resolveAdminPinChallenge,
      biometricAdminPinAvailable,
      hasStoredBiometricAdminPin,
      saveBiometricAdminPin,
      clearBiometricAdminPin,
      unlockBiometricAdminPin,
      personalSettings,
      refreshPersonalSettings,
      updatePersonalSettings,
      isChatVoiceActive,
      setChatVoiceActive,
      dismissDeepLinkPair,
      addCreatedAgent,
      applyAgentChange,
      refreshAgents,
      refreshEstopStatus,
      engageEmergencyStop,
      releaseEmergencyStop,
      refreshInteractions,
      refreshGovernanceDrafts,
      resolveGovernanceDraft,
      resolveInteraction,
      pairWithHost,
      loginWithCredentials,
      switchHost,
      removeHost,
      clearAllHosts,
      updateHostRoutes,
      runRouteFailover,
      unpair,
      subscribeEvents,
      unreadNotificationCount,
      refreshUnreadNotifications,
      pushRegistration,
      registerPushNotifications,
      activeHostKey,
      outboxError,
      outboxItems,
      enqueueOfflineMessage,
      flushOutbox,
      removeOutboxItem,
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
