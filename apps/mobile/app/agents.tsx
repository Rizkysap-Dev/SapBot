import type {
  Agent,
  AttachmentRef,
  AutomationHealthSummary,
  Channel,
  ChannelMessage,
  ProviderAvailability,
  ResolveInteractionInput,
  RoutineFlowLink,
  RoutineItem,
  UsageSummary,
  Workflow,
  WorkflowRun,
} from "@sapbot/contracts";
import { getProviderDescriptor, mergeHistoryPage, readEarlierChannelHistory } from "@sapbot/contracts";
import * as DocumentPicker from "expo-document-picker";
import { File as ExpoFile } from "expo-file-system";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import {
  type ChannelAgentLiveStatus,
  type ChannelStreamingDraft,
  ChannelsTabView,
} from "../src/components/agents/ChannelsTabView";
import { CreateAgentModal } from "../src/components/agents/CreateAgentModal";
import { CreateChannelModal } from "../src/components/agents/CreateChannelModal";
import { RoutineEditorModal } from "../src/components/agents/RoutineEditorModal";
import { RoutinesTabView } from "../src/components/agents/RoutinesTabView";
import {
  confirmDestructiveAction,
  createAgentsSharedStyles,
  isAdminPinRequiredError,
} from "../src/components/agents/shared";
import { WorkflowEditorModal } from "../src/components/agents/WorkflowEditorModal";
import { WorkflowsTabView } from "../src/components/agents/WorkflowsTabView";
import { WorkspaceHubTabView } from "../src/components/agents/WorkspaceHubTabView";
import { BiometricRemotePinButton } from "../src/components/BiometricRemotePinButton";
import { ExpandableTextArea } from "../src/components/ExpandableTextArea";
import { KeyboardSheetModal } from "../src/components/KeyboardSheetModal";
import { MobileBotAvatar, MobileChannelCluster } from "../src/components/MobileBotAvatar";
import { MobileIcon } from "../src/components/MobileIcons";
import { MobileInteractionCard } from "../src/components/MobileInteractionCard";
import { MotionEntrance, MotionPressable } from "../src/components/MobileMotion";
import { HorizonShell, type MobileDockTab } from "../src/components/MobileShell";
import { useHost } from "../src/context/HostContext";
import { useI18n } from "../src/i18n";
import { getPairedHostKey } from "../src/pairing";
import { notificationHostKey } from "../src/push/notificationRouting";
import { type HorizonPalette, MOBILE_ACCENT_HEX, useHorizonPalette } from "../src/theme";
import { bytesToBase64, type WebHostGlobals } from "../src/utils/chatHelpers";

const BLOCKED_CHANNEL_MOBILE_EXTS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".mhtml",
  ".svg",
  ".svgz",
  ".swf",
  ".hta",
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".js",
  ".mjs",
  ".cjs",
  ".vbs",
  ".py",
  ".rb",
  ".pl",
  ".php",
  ".app",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
]);

function hasBlockedChannelMobileExt(fileName: string): boolean {
  const clean = fileName.trim().replace(/[. ]+$/, "");
  const dot = clean.lastIndexOf(".");
  if (dot <= 0) return false;
  return BLOCKED_CHANNEL_MOBILE_EXTS.has(clean.slice(dot).toLowerCase());
}

type MobileTab = "agents" | "channels" | "workspace" | "routines" | "workflows";
const TAB_ORDER: MobileTab[] = ["agents", "channels", "workspace", "routines", "workflows"];

type PendingAutomationAction =
  | { kind: "run-routine"; id: string; label: string }
  | { kind: "toggle-routine"; id: string; enabled: boolean; label: string; impactConfirmed?: boolean }
  | { kind: "delete-routine"; id: string; label: string }
  | { kind: "run-workflow"; id: string; input: string; label: string }
  | { kind: "resume-workflow"; id: string; confirmUncertain: boolean; label: string }
  | { kind: "delete-workflow"; id: string; label: string }
  | {
      kind: "send-channel-post";
      channelId: string;
      content: string;
      attachmentPaths?: string[];
      label: string;
    }
  | { kind: "resolve-interaction"; input: ResolveInteractionInput; label: string }
  | {
      kind: "grant-tool-permission";
      agentId: string;
      toolName: string;
      label: string;
    }
  | {
      kind: "resolve-governance";
      draftId: string;
      decision: "approve" | "reject";
      label: string;
    };

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M tok`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K tok`;
  return `${tokens} tok`;
}

export default function AgentsScreen() {
  const { host } = useHost();
  return <AgentsWorkspace key={JSON.stringify([host ? getPairedHostKey(host) : null])} />;
}
function AgentsWorkspace() {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);
  const params = useLocalSearchParams<{ tab?: string; channelId?: string; notificationHost?: string }>();
  const {
    booting,
    host,
    hostPlatform,
    client,
    wsConnectedEpoch,
    authError,
    agents,
    activeAgentId,
    pendingInteractions,
    blockedPermissionNotices,
    dismissBlockedPermissionNotice,
    governanceDrafts,
    resolveGovernanceDraft,
    sessionAdminPin,
    setSessionAdminPin,
    refreshAgents,
    refreshInteractions,
    resolveInteraction,
    subscribeEvents,
  } = useHost();
  const isVpsHost = host?.mode === "vps" || hostPlatform === "linux";
  const hostShortLabel = isVpsHost ? "VPS" : hostPlatform === "win32" ? "Windows" : "Mac";

  const reducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<MobileTab>("agents");
  const [segBarWidth, setSegBarWidth] = useState(0);
  const segStepWidth =
    segBarWidth > 24 ? (segBarWidth - (8 + (TAB_ORDER.length - 1) * 4 + 2)) / TAB_ORDER.length : 0;
  const tabIndicatorX = useSharedValue(0);

  useEffect(() => {
    if (segStepWidth <= 0) return;
    const idx = Math.max(0, TAB_ORDER.indexOf(activeTab));
    const target = idx * (segStepWidth + 4);
    if (reducedMotion) {
      tabIndicatorX.value = withTiming(target, { duration: 140 });
    } else {
      tabIndicatorX.value = withSpring(target, { damping: 24, stiffness: 320, mass: 0.7 });
    }
  }, [activeTab, reducedMotion, segStepWidth, tabIndicatorX]);

  const tabIndicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tabIndicatorX.value }],
  }));

  const [refreshing, setRefreshing] = useState(false);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [editingAgentItem, setEditingAgentItem] = useState<Agent | null>(null);
  const [editHubAgentName, setEditHubAgentName] = useState("");
  const [editHubAgentRole, setEditHubAgentRole] = useState("");
  const [editHubAgentPrompt, setEditHubAgentPrompt] = useState("");
  const [savingHubAgentEdit, setSavingHubAgentEdit] = useState(false);
  const [editHubAgentError, setEditHubAgentError] = useState<string | null>(null);
  const [channelMessagesById, setChannelMessagesById] = useState<Record<string, ChannelMessage[]>>({});
  const [channelAgentStatusesByChannel, setChannelAgentStatusesByChannel] = useState<
    Record<string, Record<string, ChannelAgentLiveStatus>>
  >({});
  const [channelStreamingDraftsByChannel, setChannelStreamingDraftsByChannel] = useState<
    Record<string, Record<string, ChannelStreamingDraft>>
  >({});
  const [loadingChannelId, setLoadingChannelId] = useState<string | null>(null);
  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const [routineFlowLinks, setRoutineFlowLinks] = useState<RoutineFlowLink[]>([]);
  const [automationHealth, setAutomationHealth] = useState<AutomationHealthSummary | null>(null);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [channelDrafts, setChannelDrafts] = useState<Record<string, string>>({});
  const [channelAttachments, setChannelAttachments] = useState<Record<string, AttachmentRef[]>>({});
  const [stagingChannelId, setStagingChannelId] = useState<string | null>(null);
  const [expandedChannelHistoryIds, setExpandedChannelHistoryIds] = useState<Record<string, boolean>>({});
  const [sendingChannelId, setSendingChannelId] = useState<string | null>(null);

  const [runningRoutineId, setRunningRoutineId] = useState<string | null>(null);
  const [togglingRoutineId, setTogglingRoutineId] = useState<string | null>(null);
  const [deletingRoutineId, setDeletingRoutineId] = useState<string | null>(null);

  const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);
  const [resumingRunId, setResumingRunId] = useState<string | null>(null);
  const [deletingWorkflowId, setDeletingWorkflowId] = useState<string | null>(null);
  const [workflowInputs, setWorkflowInputs] = useState<Record<string, string>>({});

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createChannelModalOpen, setCreateChannelModalOpen] = useState(false);

  const [routineEditorOpen, setRoutineEditorOpen] = useState(false);
  const [editingRoutine, setEditingRoutine] = useState<RoutineItem | null>(null);

  const [workflowEditorOpen, setWorkflowEditorOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState<Workflow | null>(null);

  const [pendingAutomationPinAction, setPendingAutomationPinAction] =
    useState<PendingAutomationAction | null>(null);
  const [automationAdminPin, setAutomationAdminPin] = useState("");
  const [automationPinError, setAutomationPinError] = useState<string | null>(null);
  const [automationPinBusy, setAutomationPinBusy] = useState(false);

  const isIntendedHost =
    !params.notificationHost || (host && notificationHostKey(host) === params.notificationHost);
  useEffect(() => {
    if (!isIntendedHost) return;
    if (
      params.tab === "channels" ||
      params.tab === "workspace" ||
      params.tab === "routines" ||
      params.tab === "workflows" ||
      params.tab === "agents"
    ) {
      setActiveTab(params.tab);
    }
    if (params.channelId) {
      setSelectedChannelId(params.channelId);
      setActiveTab("channels");
    }
  }, [params.tab, params.channelId, isIntendedHost]);

  const expandedChannelId = useMemo(() => {
    if (activeTab !== "channels") return null;
    if (selectedChannelId && channels.some((c) => c.id === selectedChannelId)) {
      return selectedChannelId;
    }
    return null;
  }, [activeTab, channels, selectedChannelId]);

  const handleSelectChannel = useCallback((channelId: string | null) => {
    setSelectedChannelId(channelId);
  }, []);

  const handleMergeChannelMessages = useCallback(
    (channelId: string, incoming: ChannelMessage[], snapshot: ChannelMessage[], hasEarlier?: boolean) => {
      if (hasEarlier !== undefined) setMoreChannels((prev) => ({ ...prev, [channelId]: hasEarlier }));
      setChannelMessagesById((prev) => ({
        ...prev,
        [channelId]: mergeHistoryPage(incoming, prev[channelId] ?? [], snapshot),
      }));
    },
    [],
  );

  const activeClientRef = useRef(client);
  activeClientRef.current = client;
  const labels = useRef({ t, hostShortLabel, strings });
  labels.current = { t, hostShortLabel, strings };
  const extrasRequest = useRef(0);
  const channelRequests = useRef(new Map<string, symbol>());
  const loadedChannels = useRef(new Set<string>());
  const historyRef = useRef(channelMessagesById);
  historyRef.current = channelMessagesById;
  const [moreChannels, setMoreChannels] = useState<Record<string, boolean>>({});
  const fetchChannelMessages = useCallback(
    async (channelId: string, before?: string, reset = false) => {
      if (!client || activeClientRef.current !== client) return;
      const marker = Symbol();
      channelRequests.current.set(channelId, marker);
      const valid = () =>
        activeClientRef.current === client && channelRequests.current.get(channelId) === marker;
      const snapshot = historyRef.current[channelId] ?? [];
      setLoadingChannelId(channelId);
      try {
        const page = before
          ? await readEarlierChannelHistory(before, (anchor, count, after) =>
              client.readChannelMessageWindow(channelId, anchor, count, after),
            )
          : await client.listChannelMessages(channelId);
        if (!valid()) return;
        loadedChannels.current.add(channelId);
        if (!before && expandedChannelIdRef.current === channelId)
          void client.markChannelRead(channelId).catch(() => {});
        if (reset || !snapshot.length || before || page.length < 200 || snapshot.length < 200)
          setMoreChannels((prev) => ({ ...prev, [channelId]: page.length >= (before ? 100 : 200) }));
        setChannelMessagesById((prev) => {
          const current = prev[channelId] ?? [];
          const rows = reset ? current.filter((row) => !snapshot.includes(row)) : current;
          return { ...prev, [channelId]: mergeHistoryPage(page, rows, snapshot) };
        });
        setLoadError(null);
      } catch (err) {
        if (valid())
          setLoadError(err instanceof Error ? err.message : labels.current.strings.hubChannelMsgsLoadFailed);
      } finally {
        if (valid()) {
          channelRequests.current.delete(channelId);
          setLoadingChannelId((curr) => (curr === channelId ? null : curr));
        }
      }
    },
    [client],
  );
  const refreshRoutineFlowLinks = useCallback(async () => {
    if (!client) return;
    const links = await client.listRoutineFlowLinks().catch(() => []);
    setRoutineFlowLinks(links);
  }, [client]);

  const loadExtras = useCallback(async () => {
    if (!client) return;
    const activeClient = client;
    const marker = ++extrasRequest.current;
    try {
      const [ch, rt, rfLinks, wfData, prov, usg, autoHealth] = await Promise.all([
        activeClient.listChannels(),
        activeClient.listRoutines().catch(() => []),
        activeClient.listRoutineFlowLinks().catch(() => []),
        activeClient.listWorkflowsWithRuns(),
        activeClient.listProviders().catch(() => []),
        activeClient.getUsageSummary(30).catch(() => null),
        activeClient.getAutomationHealthSummary().catch(() => null),
      ]);
      if (marker !== extrasRequest.current || activeClient !== activeClientRef.current) return;
      setChannels(ch);
      setRoutines(rt);
      setRoutineFlowLinks(rfLinks);
      setWorkflows(wfData.workflows);
      setWorkflowRuns(wfData.runs);
      setProviders(prov);
      setUsage(usg);
      setAutomationHealth(autoHealth);
      setLoadError(null);
    } catch (err) {
      if (marker !== extrasRequest.current || activeClient !== activeClientRef.current) return;
      setLoadError(
        err instanceof Error
          ? err.message
          : labels.current.t("hubHostDataLoadFailed", { host: labels.current.hostShortLabel }),
      );
    }
  }, [client]);

  useEffect(() => {
    setUsage(null);
    setChannels([]);

    loadedChannels.current.clear();
    channelRequests.current.clear();
    setMoreChannels({});
    setLoadingChannelId(null);
    setChannelAttachments({});
    setStagingChannelId(null);
    setSendingChannelId(null);
    setChannelAgentStatusesByChannel({});
    setChannelStreamingDraftsByChannel({});
    setChannelMessagesById({});
    setRoutines([]);
    setRoutineFlowLinks([]);
    setWorkflows([]);
    setWorkflowRuns([]);
    setProviders([]);
    setChannelDrafts({});
    setExpandedChannelHistoryIds({});
    setPendingAutomationPinAction(null);
    setAutomationAdminPin("");
    setAutomationPinError(null);
    setStatusMessage(null);
    setLoadError(null);
    void loadExtras();
  }, [loadExtras]);

  useEffect(() => {
    if (!expandedChannelId) return;
    if (loadedChannels.current.has(expandedChannelId)) {
      void activeClientRef.current?.markChannelRead(expandedChannelId).catch(() => {});
      return;
    }
    if (channelRequests.current.has(expandedChannelId)) return;
    void fetchChannelMessages(expandedChannelId, undefined, true);
  }, [expandedChannelId, fetchChannelMessages]);

  const expandedChannelIdRef = useRef<string | null>(expandedChannelId);
  expandedChannelIdRef.current = expandedChannelId;

  useEffect(() => {
    if (wsConnectedEpoch > 0) {
      loadedChannels.current.clear();
      channelRequests.current.clear();
      setChannelAgentStatusesByChannel({});
      setChannelStreamingDraftsByChannel({});
      void loadExtras();
      if (expandedChannelIdRef.current) {
        void fetchChannelMessages(expandedChannelIdRef.current, undefined, true);
      }
    }
  }, [wsConnectedEpoch, loadExtras, fetchChannelMessages]);

  useEffect(() => {
    return subscribeEvents((event) => {
      if (event.type === "channel.message") {
        const msg = event.message;
        setChannelMessagesById((prev) => {
          const current = prev[msg.channelId] ?? [];
          if (current.some((item) => item.id === msg.id))
            return { ...prev, [msg.channelId]: current.map((m) => (m.id === msg.id ? msg : m)) };
          if (event.change === "updated") return prev;
          return { ...prev, [msg.channelId]: [...current, msg] };
        });
        if (event.unreadCount !== undefined)
          setChannels((prev) =>
            prev.map((c) => (c.id === msg.channelId ? { ...c, unreadCount: event.unreadCount ?? 0 } : c)),
          );
        if (
          event.change !== "updated" &&
          loadedChannels.current.has(msg.channelId) &&
          expandedChannelIdRef.current === msg.channelId &&
          msg.senderType !== "user"
        ) {
          void activeClientRef.current?.markChannelRead(msg.channelId).catch(() => {});
        }
      } else if (event.type === "channel.message.deleted") {
        if (event.unreadCount !== undefined)
          setChannels((prev) =>
            prev.map((c) => (c.id === event.channelId ? { ...c, unreadCount: event.unreadCount ?? 0 } : c)),
          );
        setChannelMessagesById((prev) => {
          const current = prev[event.channelId];
          if (!current) return prev;
          return { ...prev, [event.channelId]: current.filter((m) => m.id !== event.messageId) };
        });
      } else if (event.type === "channel.agent.delta") {
        setChannelStreamingDraftsByChannel((prev) => {
          const chDrafts = prev[event.channelId] ?? {};
          const existing = chDrafts[event.processId];
          return {
            ...prev,
            [event.channelId]: {
              ...chDrafts,
              [event.processId]: {
                processId: event.processId,
                agentId: event.agentId,
                agentName: event.agentName || existing?.agentName || event.agentId,
                text: `${existing?.text ?? ""}${event.textDelta}`,
              },
            },
          };
        });
      } else if (event.type === "channel.agent.status") {
        setChannelAgentStatusesByChannel((prev) => {
          const chMap = { ...(prev[event.channelId] ?? {}) };
          if (event.stage === "completed" || event.stage === "aborted") {
            delete chMap[event.processId];
          } else {
            chMap[event.processId] = {
              processId: event.processId,
              agentId: event.agentId,
              agentName: event.agentName || event.agentId,
              stage: event.stage,
              toolName: event.toolName,
              error: event.error,
            };
          }
          return { ...prev, [event.channelId]: chMap };
        });
        if (event.stage === "completed" || event.stage === "failed" || event.stage === "aborted") {
          setChannelStreamingDraftsByChannel((prev) => {
            const chDrafts = prev[event.channelId];
            if (!chDrafts || !(event.processId in chDrafts)) return prev;
            const nextCh = { ...chDrafts };
            delete nextCh[event.processId];
            return { ...prev, [event.channelId]: nextCh };
          });
        }
      } else if (event.type === "channel.upserted") {
        const nextChannel = event.channel;
        setChannels((prev) => {
          const exists = prev.some((c) => c.id === nextChannel.id);
          return exists
            ? prev.map((c) => (c.id === nextChannel.id ? nextChannel : c))
            : [...prev, nextChannel];
        });
        if (event.historyChanged) {
          const id = nextChannel.id;
          loadedChannels.current.delete(id);
          channelRequests.current.delete(id);
          setChannelMessagesById((prev) => ({ ...prev, [id]: [] }));
          if (expandedChannelIdRef.current === id) void fetchChannelMessages(id, undefined, true);
        }
      } else if (event.type === "channel.deleted") {
        setChannels((prev) => prev.filter((c) => c.id !== event.channelId));
        setChannelMessagesById((prev) => {
          if (!(event.channelId in prev)) return prev;
          const copy = { ...prev };
          delete copy[event.channelId];
          return copy;
        });
      } else if (event.type === "routine.updated") {
        const nextRoutine = event.routine;
        if (nextRoutine) {
          setRoutines((prev) => {
            const exists = prev.some((r) => r.id === nextRoutine.id);
            return exists
              ? prev.map((r) => (r.id === nextRoutine.id ? nextRoutine : r))
              : [...prev, nextRoutine];
          });
        } else {
          void client
            ?.listRoutines()
            .then((rows) => {
              if (activeClientRef.current === client) setRoutines(rows);
            })
            .catch(() => {});
        }
      } else if (event.type === "workflow.run.updated") {
        setWorkflowRuns((prev) => [event.run, ...prev.filter((r) => r.id !== event.run.id)]);
        void client
          ?.listWorkflowsWithRuns()
          .then((wfData) => {
            if (activeClientRef.current !== client) return;
            setWorkflows(wfData.workflows);
            setWorkflowRuns(wfData.runs);
          })
          .catch(() => {});
      }
    });
  }, [subscribeEvents, client, fetchChannelMessages]);

  if (booting) {
    return (
      <HorizonShell activeDock="hub" hideDock hostPillLabel={strings.loading} hostPillTone="connecting">
        <View style={styles.center}>
          <ActivityIndicator color={palette.accent} size="large" />
        </View>
      </HorizonShell>
    );
  }

  if (!host) {
    return <Redirect href="/" />;
  }

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refreshAgents(),
        refreshInteractions(),
        loadExtras(),
        ...(expandedChannelId ? [fetchChannelMessages(expandedChannelId)] : []),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleAutomationError = (
    err: unknown,
    fallbackMessage: string,
    retryAction: PendingAutomationAction,
    usedPinOverride?: boolean,
  ) => {
    const msg = err instanceof Error ? err.message : fallbackMessage;
    if (isAdminPinRequiredError(err)) {
      if (!usedPinOverride && sessionAdminPin) {
        setSessionAdminPin("");
      }
      setPendingAutomationPinAction(retryAction);
      setAutomationPinError(usedPinOverride ? msg : null);
      if (!usedPinOverride) {
        setAutomationAdminPin("");
      }
      return;
    }
    setStatusMessage(msg);
  };

  const handleRunRoutine = async (routineId: string, pinOverride?: string): Promise<boolean> => {
    if (!client || runningRoutineId) return false;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    const routineName = routines.find((r) => r.id === routineId)?.name ?? routineId;
    setRunningRoutineId(routineId);
    try {
      await client.runRoutineNow(routineId, effectivePin);
      if (pinOverride?.trim()) {
        setSessionAdminPin(pinOverride.trim());
      }
      setStatusMessage(t("hubRoutineStartedNotice", { host: hostShortLabel }));
      await loadExtras();
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        strings.hubRoutineRunFailed,
        { kind: "run-routine", id: routineId, label: routineName },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      setRunningRoutineId((curr) => (curr === routineId ? null : curr));
    }
  };

  const handleToggleRoutine = async (
    routine: RoutineItem,
    enabled: boolean,
    pinOverride?: string,
    impactConfirmed = false,
  ): Promise<boolean> => {
    if (!client || togglingRoutineId) return false;
    if (enabled && !impactConfirmed) {
      const preview = await client.previewRoutineImpact(routine.id).catch(() => null);
      if (preview) {
        const lines = [
          `${preview.agentName} (${preview.agentPermissionMode}) · ${preview.scheduleSummary}`,
          `Impact: ${preview.impactLevel.toUpperCase()} · Host: ${preview.requiredHost}`,
          ...(preview.downstreamHandoffs.length > 0
            ? [`Handoffs: ${preview.downstreamHandoffs.map((h) => h.toAgentName).join(", ")}`]
            : []),
          ...(preview.nonInteractiveWarnings.length > 0
            ? [`Warnings: ${preview.nonInteractiveWarnings.join("; ")}`]
            : []),
        ];
        confirmDestructiveAction({
          title: `Activate "${preview.routineName}"?`,
          message: lines.join("\n"),
          cancelLabel: strings.cancel,
          confirmLabel: strings.hubRoutineEnabledLabel,
          onConfirm: () => void handleToggleRoutine(routine, true, pinOverride, true),
        });
        return false;
      }
    }
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    setTogglingRoutineId(routine.id);
    try {
      const updated = await client.toggleRoutine(routine.id, enabled, effectivePin);
      if (pinOverride?.trim()) {
        setSessionAdminPin(pinOverride.trim());
      }
      if (updated) {
        setRoutines((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      }
      setStatusMessage(
        t("hubRoutineToggledNotice", {
          name: routine.name,
          state: enabled ? strings.hubRoutineEnabledLabel : strings.hubRoutinePausedLabel,
        }),
      );
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        strings.hubRoutineToggleFailed,
        {
          kind: "toggle-routine",
          id: routine.id,
          enabled,
          label: routine.name,
          impactConfirmed,
        },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      setTogglingRoutineId((curr) => (curr === routine.id ? null : curr));
    }
  };

  const handleDeleteRoutine = async (routine: RoutineItem, pinOverride?: string): Promise<boolean> => {
    if (!client || deletingRoutineId) return false;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    setDeletingRoutineId(routine.id);
    try {
      const deleted = await client.deleteRoutine(routine.id, effectivePin);
      if (pinOverride?.trim()) {
        setSessionAdminPin(pinOverride.trim());
      }
      if (deleted) {
        setRoutines((prev) => prev.filter((r) => r.id !== routine.id));
        setRoutineFlowLinks((prev) => prev.filter((l) => l.routineId !== routine.id));
        setStatusMessage(t("hubRoutineDeletedNotice", { name: routine.name }));
      }
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        strings.hubRoutineDeleteFailed,
        { kind: "delete-routine", id: routine.id, label: routine.name },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      setDeletingRoutineId((curr) => (curr === routine.id ? null : curr));
    }
  };

  const handlePickChannelAttachment = async (channelId: string) => {
    if (!client || stagingChannelId) return;
    const existing = channelAttachments[channelId] ?? [];
    if (existing.length >= 10) {
      setStatusMessage(
        language === "id" ? "Maksimal 10 lampiran per pesan." : "Max 10 attachments per message.",
      );
      return;
    }

    const stageBytes = async (fileName: string, buffer: ArrayBuffer) => {
      if (hasBlockedChannelMobileExt(fileName)) {
        setStatusMessage(
          language === "id"
            ? `Berkas "${fileName}" ditolak karena tipe file aktif/skrip diblokir.`
            : `"${fileName}" was rejected: active/script file types are blocked.`,
        );
        return;
      }
      if (buffer.byteLength === 0) {
        setStatusMessage(
          language === "id" ? "Berkas kosong tidak dapat dilampirkan." : "Empty file cannot be attached.",
        );
        return;
      }
      if (buffer.byteLength > 9_000_000) {
        setStatusMessage(strings.chatFileTooLarge);
        return;
      }
      const b64 = bytesToBase64(new Uint8Array(buffer));
      const staged = await client.stageTempAttachment(fileName, b64, false);
      if (client !== activeClientRef.current) return;
      setChannelAttachments((prev) => ({
        ...prev,
        [channelId]: [...(prev[channelId] ?? []), staged],
      }));
    };

    const webGlobals = globalThis as unknown as WebHostGlobals;
    if (Platform.OS === "web" && webGlobals.document) {
      const input = webGlobals.document.createElement("input");
      input.type = "file";
      input.accept = "image/*,text/*,application/pdf,.md,.json,.csv,.txt";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        setStagingChannelId(channelId);
        try {
          await stageBytes(file.name, await file.arrayBuffer());
        } catch (err) {
          setStatusMessage(err instanceof Error ? err.message : strings.chatUploadFileFailed);
        } finally {
          setStagingChannelId((curr) => (curr === channelId ? null : curr));
        }
      };
      input.click();
      return;
    }

    setStagingChannelId(channelId);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const fileName = asset.name || `file-${Date.now()}`;
      if (typeof asset.size === "number" && asset.size > 9_000_000) {
        setStatusMessage(strings.chatFileTooLarge);
        return;
      }
      const buf = await new ExpoFile(asset.uri).arrayBuffer();
      await stageBytes(fileName, buf);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : strings.chatAttachDocFailed);
    } finally {
      setStagingChannelId((curr) => (curr === channelId ? null : curr));
    }
  };

  const handleRemoveChannelAttachment = (channelId: string, attachmentId: string) => {
    setChannelAttachments((prev) => ({
      ...prev,
      [channelId]: (prev[channelId] ?? []).filter((att) => att.id !== attachmentId),
    }));
  };

  const handleSendChannelPost = async (
    channelId: string,
    pinOverride?: string,
    contentOverride?: string,
    attachmentPathsOverride?: string[],
    replyToIdOverride?: string | null,
  ): Promise<boolean> => {
    const text = (contentOverride ?? channelDrafts[channelId] ?? "").trim();
    const pendingAttachments = channelAttachments[channelId] ?? [];
    const attachmentPaths = attachmentPathsOverride ?? pendingAttachments.map((att) => att.path);
    if (!client || (!text && attachmentPaths.length === 0) || sendingChannelId === channelId) return false;
    const channelName = channels.find((c) => c.id === channelId)?.name ?? channelId;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    setSendingChannelId(channelId);
    try {
      const sent = await client.sendChannelMessage(
        channelId,
        text,
        effectivePin,
        attachmentPaths,
        replyToIdOverride ? { replyToId: replyToIdOverride } : undefined,
      );
      if (activeClientRef.current !== client) return false;
      if (pinOverride?.trim()) {
        setSessionAdminPin(pinOverride.trim());
      }
      setChannelDrafts((prev) =>
        (prev[channelId] ?? "").trim() === text ? { ...prev, [channelId]: "" } : prev,
      );
      setChannelAttachments((prev) => ({
        ...prev,
        [channelId]: (prev[channelId] ?? []).filter((att) => !attachmentPaths.includes(att.path)),
      }));
      setChannelMessagesById((prev) => {
        const current = prev[channelId] ?? [];
        if (current.some((item) => item.id === sent.id)) return prev;
        return { ...prev, [channelId]: [...current, sent] };
      });
      setStatusMessage(strings.hubChannelSentNotice);
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        strings.hubChannelSendFailed,
        {
          kind: "send-channel-post",
          channelId,
          content: text,
          attachmentPaths,
          label: channelName,
        },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      if (activeClientRef.current === client)
        setSendingChannelId((curr) => (curr === channelId ? null : curr));
    }
  };

  const handleResolveInteractionWithPin = async (
    input: ResolveInteractionInput,
    pinOverride?: string,
  ): Promise<boolean> => {
    const target = pendingInteractions.find((item) => item.id === input.interactionId);
    const label = target
      ? "actionSummary" in target
        ? target.actionSummary
        : "title" in target
          ? target.title
          : target.keyName
      : input.interactionId;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    try {
      await resolveInteraction(input, effectivePin);
      if (pinOverride?.trim()) {
        setSessionAdminPin(pinOverride.trim());
      }
      return true;
    } catch (err) {
      if (isAdminPinRequiredError(err)) {
        handleAutomationError(
          err,
          strings.chatAdminPinRejected,
          { kind: "resolve-interaction", input, label },
          Boolean(pinOverride?.trim()),
        );
        return false;
      }
      if (pinOverride?.trim()) {
        setAutomationPinError(err instanceof Error ? err.message : strings.chatAdminPinRejected);
        return false;
      }
      throw err;
    }
  };

  const handleGrantBlockedToolPermission = async (
    agentId: string,
    toolName: string,
    pinOverride?: string,
  ): Promise<boolean> => {
    if (!client) return false;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    try {
      await client.grantAgentToolPermission(agentId, toolName, effectivePin);
      if (pinOverride?.trim()) setSessionAdminPin(pinOverride.trim());
      dismissBlockedPermissionNotice(agentId, toolName);
      setStatusMessage(
        language === "id" ? `Izin permanen "${toolName}" diaktifkan.` : `Enabled "${toolName}" permission.`,
      );
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        strings.hubAutomationPinRequired,
        {
          kind: "grant-tool-permission",
          agentId,
          toolName,
          label: `${toolName}`,
        },
        Boolean(pinOverride?.trim()),
      );
      return false;
    }
  };

  const handleResolveGovernanceDraftWithPin = async (
    draftId: string,
    decision: "approve" | "reject",
    pinOverride?: string,
  ): Promise<boolean> => {
    const draft = governanceDrafts.find((d) => d.id === draftId);
    const label = draft ? `Governance: ${draft.proposedByAgentName}` : draftId;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim();
    if (!effectivePin) {
      setPendingAutomationPinAction({ kind: "resolve-governance", draftId, decision, label });
      setAutomationPinError(null);
      setAutomationAdminPin("");
      return false;
    }
    try {
      await resolveGovernanceDraft({ draftId, decision, adminPin: effectivePin });
      if (pinOverride?.trim()) setSessionAdminPin(pinOverride.trim());
      setStatusMessage(
        language === "id"
          ? decision === "approve"
            ? "Usulan tata kelola disetujui."
            : "Usulan tata kelola ditolak."
          : decision === "approve"
            ? "Governance proposal approved."
            : "Governance proposal rejected.",
      );
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        strings.hubAutomationPinRequired,
        { kind: "resolve-governance", draftId, decision, label },
        Boolean(pinOverride?.trim()),
      );
      return false;
    }
  };

  const handleRunWorkflow = async (
    workflowId: string,
    pinOverride?: string,
    inputOverride?: string,
  ): Promise<boolean> => {
    if (!client || runningWorkflowId) return false;
    const input = (inputOverride ?? workflowInputs[workflowId])?.trim() || "Triggered from SapBot Mobile";
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    const workflowName = workflows.find((w) => w.id === workflowId)?.name ?? workflowId;
    setRunningWorkflowId(workflowId);
    try {
      const run = await client.runWorkflow(workflowId, input, effectivePin);
      setWorkflowRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
      if (pinOverride?.trim()) {
        setSessionAdminPin(pinOverride.trim());
      }
      setStatusMessage(t("hubWorkflowStartedNotice", { host: hostShortLabel }));
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        strings.hubWorkflowRunFailed,
        { kind: "run-workflow", id: workflowId, input, label: workflowName },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      setRunningWorkflowId((curr) => (curr === workflowId ? null : curr));
    }
  };

  const handleResumeWorkflowRun = async (
    runId: string,
    confirmUncertain = false,
    pinOverride?: string,
  ): Promise<boolean> => {
    if (!client || resumingRunId) return false;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    const targetRun = workflowRuns.find((r) => r.id === runId);
    const workflowName = workflows.find((w) => w.id === targetRun?.workflowId)?.name ?? runId;
    setResumingRunId(runId);
    try {
      const updatedRun = await client.resumeWorkflowRun(
        runId,
        { confirmUncertainSideEffects: confirmUncertain },
        effectivePin,
      );
      setWorkflowRuns((prev) => [updatedRun, ...prev.filter((r) => r.id !== updatedRun.id)]);
      if (pinOverride?.trim()) {
        setSessionAdminPin(pinOverride.trim());
      }
      setStatusMessage(
        language === "id"
          ? `Workflow "${workflowName}" dilanjutkan dari titik aman.`
          : `Workflow "${workflowName}" resumed from safe point.`,
      );
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        language === "id" ? "Gagal melanjutkan workflow" : "Failed to resume workflow run",
        { kind: "resume-workflow", id: runId, confirmUncertain, label: workflowName },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      setResumingRunId((curr) => (curr === runId ? null : curr));
    }
  };

  const handleDeleteWorkflow = async (workflow: Workflow, pinOverride?: string): Promise<boolean> => {
    if (!client || deletingWorkflowId) return false;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    setDeletingWorkflowId(workflow.id);
    try {
      const deleted = await client.deleteWorkflow(workflow.id, effectivePin);
      if (pinOverride?.trim()) {
        setSessionAdminPin(pinOverride.trim());
      }
      if (deleted) {
        setWorkflows((prev) => prev.filter((w) => w.id !== workflow.id));
        setWorkflowRuns((prev) => prev.filter((r) => r.workflowId !== workflow.id));
        setStatusMessage(t("hubWorkflowDeletedNotice", { name: workflow.name }));
      }
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        strings.hubWorkflowDeleteFailed,
        { kind: "delete-workflow", id: workflow.id, label: workflow.name },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      setDeletingWorkflowId((curr) => (curr === workflow.id ? null : curr));
    }
  };

  const handleSubmitAutomationPin = async (overridePin?: string) => {
    if (!pendingAutomationPinAction || automationPinBusy) return;
    const trimmedPin = (overridePin ?? automationAdminPin).trim();
    if (!trimmedPin) {
      setAutomationPinError(strings.hubAutomationPinRequired);
      return;
    }
    setAutomationPinError(null);
    setAutomationPinBusy(true);
    try {
      const action = pendingAutomationPinAction;
      let ok = false;
      if (action.kind === "run-routine") {
        ok = await handleRunRoutine(action.id, trimmedPin);
      } else if (action.kind === "toggle-routine") {
        const target = routines.find((r) => r.id === action.id);
        if (target) {
          ok = await handleToggleRoutine(target, action.enabled, trimmedPin, Boolean(action.impactConfirmed));
        }
      } else if (action.kind === "delete-routine") {
        const target = routines.find((r) => r.id === action.id);
        if (target) ok = await handleDeleteRoutine(target, trimmedPin);
      } else if (action.kind === "run-workflow") {
        ok = await handleRunWorkflow(action.id, trimmedPin, action.input);
      } else if (action.kind === "resume-workflow") {
        ok = await handleResumeWorkflowRun(action.id, action.confirmUncertain, trimmedPin);
      } else if (action.kind === "delete-workflow") {
        const target = workflows.find((w) => w.id === action.id);
        if (target) ok = await handleDeleteWorkflow(target, trimmedPin);
      } else if (action.kind === "send-channel-post") {
        ok = await handleSendChannelPost(
          action.channelId,
          trimmedPin,
          action.content,
          action.attachmentPaths,
        );
      } else if (action.kind === "resolve-interaction") {
        ok = await handleResolveInteractionWithPin(action.input, trimmedPin);
      } else if (action.kind === "grant-tool-permission") {
        ok = await handleGrantBlockedToolPermission(action.agentId, action.toolName, trimmedPin);
      } else if (action.kind === "resolve-governance") {
        ok = await handleResolveGovernanceDraftWithPin(action.draftId, action.decision, trimmedPin);
      }
      if (ok) {
        setPendingAutomationPinAction(null);
        setAutomationAdminPin("");
        setAutomationPinError(null);
      }
    } finally {
      setAutomationPinBusy(false);
    }
  };

  const handleDockSelect = (tab: MobileDockTab) => {
    if (tab === "hub") {
      setActiveTab("agents");
      setStatusMessage(null);
      return;
    }
    if (tab === "channels") {
      setActiveTab("channels");
      setStatusMessage(null);
      return;
    }
    if (tab === "chat") {
      const targetId =
        (activeAgentId && agents.some((a) => a.id === activeAgentId) ? activeAgentId : null) ?? agents[0]?.id;
      if (targetId) {
        router.replace(`/chat/${encodeURIComponent(targetId)}`);
      } else {
        setStatusMessage(strings.hubNeedBotForChat);
      }
      return;
    }
    if (tab === "desktop") {
      router.replace("/remote-desktop");
      return;
    }
    if (tab === "settings") {
      router.replace("/settings");
    }
  };

  const pinnedList = (
    agents.filter((a) => a.pinned).length > 0 ? agents.filter((a) => a.pinned) : agents
  ).slice(0, 4);
  const quotaAccount = usage?.byAccount?.find(
    (acc) => (acc.usageLimits?.windows?.length ?? 0) > 0 || acc.quotaUsedPercent !== null,
  );
  const topQuotaWindow = quotaAccount?.usageLimits?.windows?.[0] ?? null;
  const quotaUsed = topQuotaWindow?.usedPercent ?? quotaAccount?.quotaUsedPercent ?? null;
  const quotaLeftPercent =
    quotaUsed !== null ? Math.max(0, Math.min(100, Math.round(100 - quotaUsed))) : null;
  const quotaBarPercent = quotaLeftPercent ?? 0;
  const warnBadgeTextColor = palette.mode === "light" ? "#92400E" : "#FBBF24";
  const pendingKindLabel =
    pendingAutomationPinAction?.kind === "run-workflow" ||
    pendingAutomationPinAction?.kind === "resume-workflow" ||
    pendingAutomationPinAction?.kind === "delete-workflow"
      ? strings.hubAutomationKindWorkflow
      : pendingAutomationPinAction?.kind === "send-channel-post"
        ? language === "id"
          ? "kanal grup"
          : "group channel"
        : pendingAutomationPinAction?.kind === "resolve-interaction"
          ? language === "id"
            ? "persetujuan"
            : "approval"
          : strings.hubAutomationKindRoutine;

  return (
    <HorizonShell activeDock={activeTab === "channels" ? "channels" : "hub"} onSelectDock={handleDockSelect}>
      <View
        style={styles.segBar}
        onLayout={(e) => {
          setSegBarWidth(e.nativeEvent.layout.width);
        }}
      >
        {segStepWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.segBtnActive,
              {
                position: "absolute",
                left: 4,
                top: 4,
                bottom: 4,
                width: segStepWidth,
                borderRadius: 8,
              },
              tabIndicatorStyle,
            ]}
          />
        ) : null}
        {(
          [
            { id: "agents", label: strings.hubTabAgents },
            { id: "channels", label: strings.hubTabChannels },
            { id: "workspace", label: language === "id" ? "Hub" : "Hub" },
            { id: "routines", label: strings.hubTabRoutines },
            { id: "workflows", label: strings.hubTabWorkflows },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <MotionPressable
              key={tab.id}
              haptic="selection"
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => {
                setActiveTab(tab.id);
                setStatusMessage(null);
              }}
              style={[styles.segBtn, segStepWidth <= 0 && active && styles.segBtnActive]}
            >
              <Text style={[styles.segText, active && styles.segTextActive]}>{tab.label}</Text>
            </MotionPressable>
          );
        })}
      </View>

      {authError ? (
        <View style={styles.noticeRow}>
          <Text style={shared.errorText}>{authError}</Text>
          <MotionPressable
            haptic="light"
            hitSlop={8}
            onPress={() => router.push("/settings")}
            style={shared.pillLink}
          >
            <Text style={shared.pillLinkText}>{strings.dockSettings}</Text>
          </MotionPressable>
        </View>
      ) : null}

      {loadError ? (
        <View style={styles.noticeRow}>
          <Text style={shared.errorText}>{loadError}</Text>
          <MotionPressable
            haptic="light"
            hitSlop={8}
            onPress={() => void handleRefresh()}
            style={shared.pillLink}
          >
            <Text style={shared.pillLinkText}>{strings.retry}</Text>
          </MotionPressable>
        </View>
      ) : null}

      {statusMessage ? (
        <MotionEntrance offsetY={4}>
          <View style={styles.noticeRow}>
            <Text style={styles.noticeText}>{statusMessage}</Text>
          </View>
        </MotionEntrance>
      ) : null}

      {activeTab === "agents" && (
        <FlatList
          data={agents}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={shared.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={palette.accent}
            />
          }
          ListHeaderComponent={
            <View style={styles.headerSections}>
              <MotionEntrance offsetY={8}>
                <View style={styles.perfCard}>
                  <View style={styles.perfTopRow}>
                    <Text style={styles.perfTitle}>
                      {t("hubUsageQueueTitle", { host: hostShortLabel.toUpperCase() })}
                    </Text>
                    <View
                      style={[
                        styles.queueBadge,
                        pendingInteractions.length > 0 ? styles.queueBadgeWarn : styles.queueBadgeOk,
                      ]}
                    >
                      <Text
                        style={[
                          styles.queueBadgeText,
                          { color: pendingInteractions.length > 0 ? warnBadgeTextColor : palette.emerald },
                        ]}
                      >
                        {pendingInteractions.length > 0
                          ? t("hubPendingApprovals", { count: pendingInteractions.length })
                          : t("hubAgentsReady", { count: agents.length })}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.perfMetricRow}>
                    <Text style={styles.perfTokens} numberOfLines={1}>
                      {formatCompactTokens(usage?.totalTokens ?? 0)}
                    </Text>
                    <Text style={styles.perfCost} numberOfLines={1}>
                      ${(usage?.totalCostUsd ?? 0).toFixed(2)} ·{" "}
                      {quotaAccount?.plan ?? t("hubTurnsFallback", { count: usage?.totalTurns ?? 0 })}
                      {quotaLeftPercent !== null
                        ? ` · ${t("hubRemainingQuota", { pct: quotaLeftPercent })}`
                        : ""}
                    </Text>
                  </View>

                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${quotaBarPercent}%` }]} />
                  </View>
                </View>
              </MotionEntrance>

              {pendingInteractions.length > 0 ? (
                <View style={styles.approvalSection}>
                  {pendingInteractions.map((req) => (
                    <MobileInteractionCard
                      key={req.id}
                      request={req}
                      onResolve={async (input) => {
                        await handleResolveInteractionWithPin(input);
                      }}
                    />
                  ))}
                </View>
              ) : null}

              {blockedPermissionNotices.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={shared.sectionHeader}>
                    {language === "id"
                      ? `Izin Latar Terblokir (${blockedPermissionNotices.length})`
                      : `Blocked Background Permissions (${blockedPermissionNotices.length})`}
                  </Text>
                  {blockedPermissionNotices.map((notice) => (
                    <View
                      key={`${notice.agentId}:${notice.toolName}:${notice.timestamp}`}
                      style={styles.govCard}
                    >
                      <Text style={shared.cardTitle}>
                        {notice.agentName} · {notice.toolName}
                      </Text>
                      <Text style={shared.cardSub}>{notice.summary}</Text>
                      <Text style={styles.govMeta}>{notice.reason}</Text>
                      <View style={styles.govActions}>
                        {notice.allowAlways ? (
                          <MotionPressable
                            haptic="success"
                            onPress={() =>
                              void handleGrantBlockedToolPermission(notice.agentId, notice.toolName)
                            }
                            style={styles.govApproveBtn}
                          >
                            <Text style={styles.govApproveText}>
                              {language === "id" ? "Selalu Izinkan" : "Always Allow"}
                            </Text>
                          </MotionPressable>
                        ) : null}
                        <MotionPressable
                          haptic="light"
                          onPress={() => dismissBlockedPermissionNotice(notice.agentId, notice.toolName)}
                          style={styles.govRejectBtn}
                        >
                          <Text style={styles.govRejectText}>{language === "id" ? "Tutup" : "Dismiss"}</Text>
                        </MotionPressable>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}

              {governanceDrafts.filter((d) => d.status === "pending").length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={shared.sectionHeader}>
                    {language === "id" ? "Usulan Tata Kelola (24 Jam)" : "Governance Proposals (24h)"}
                  </Text>
                  {governanceDrafts
                    .filter((d) => d.status === "pending")
                    .map((draft) => {
                      const targetAgent = agents.find((a) => a.id === draft.agentId);
                      return (
                        <View key={draft.id} style={styles.govCard}>
                          <Text style={shared.cardTitle}>
                            {targetAgent?.name ?? draft.agentId} ·{" "}
                            {language === "id"
                              ? `Oleh ${draft.proposedByAgentName}`
                              : `By ${draft.proposedByAgentName}`}
                          </Text>
                          <Text style={styles.govMeta} numberOfLines={3}>
                            {draft.proposedMandatePolicy.trim() ||
                              (draft.proposedSystemPromptLocked
                                ? language === "id"
                                  ? "Mengunci system prompt agen (butuh persetujuan Owner)"
                                  : "Locks agent system prompt (requires Owner approval)"
                                : language === "id"
                                  ? "Perubahan tata kelola menunggu persetujuan Owner"
                                  : "Governance update awaiting Owner approval")}
                          </Text>
                          <View style={styles.govActions}>
                            <MotionPressable
                              haptic="light"
                              onPress={() => void handleResolveGovernanceDraftWithPin(draft.id, "reject")}
                              style={styles.govRejectBtn}
                            >
                              <Text style={styles.govRejectText}>
                                {language === "id" ? "Tolak" : "Reject"}
                              </Text>
                            </MotionPressable>
                            <MotionPressable
                              haptic="success"
                              onPress={() => void handleResolveGovernanceDraftWithPin(draft.id, "approve")}
                              style={styles.govApproveBtn}
                            >
                              <Text style={styles.govApproveText}>
                                {language === "id" ? "Setujui" : "Approve"}
                              </Text>
                            </MotionPressable>
                          </View>
                        </View>
                      );
                    })}
                </View>
              ) : null}

              {pinnedList.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={shared.sectionHeader}>{strings.hubPinnedSection}</Text>
                  <View style={styles.pinnedRow}>
                    {pinnedList.map((item, idx) => {
                      const swatch = item.chatColor || MOBILE_ACCENT_HEX[item.accent] || "#3B9EFF";
                      return (
                        <MotionPressable
                          key={`pin-${item.id}`}
                          haptic="light"
                          style={[styles.pinnedTile, idx === 0 && styles.pinnedTileActive]}
                          onPress={() => router.push(`/chat/${encodeURIComponent(item.id)}`)}
                        >
                          <View style={styles.pinAvatarWrap}>
                            <MobileBotAvatar
                              shape={item.avatarShape}
                              color={swatch}
                              size={36}
                              running={item.status === "running"}
                            />
                            {item.pinned ? (
                              <View style={styles.pinStarBadge}>
                                <MobileIcon name="star" size={8} color="#FFFFFF" />
                              </View>
                            ) : null}
                          </View>
                          <Text style={styles.pinnedName} numberOfLines={1} ellipsizeMode="tail">
                            {item.name}
                          </Text>
                        </MotionPressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {channels.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={shared.sectionHeader}>{strings.hubGroupChannelsSection}</Text>
                  {channels.slice(0, 2).map((ch) => {
                    const memberAgents = agents.filter((a) => ch.memberAgentIds.includes(a.id));
                    const memberColors = memberAgents.map(
                      (a) => a.chatColor || MOBILE_ACCENT_HEX[a.accent] || "#3B9EFF",
                    );
                    const memberNames = memberAgents
                      .slice(0, 4)
                      .map((a) => a.name.split(" ")[0])
                      .join(", ");
                    return (
                      <MotionPressable
                        key={ch.id}
                        haptic="light"
                        style={styles.channelPreviewCard}
                        onPress={() => {
                          setSelectedChannelId(ch.id);
                          setActiveTab("channels");
                        }}
                      >
                        <MobileChannelCluster colors={memberColors} size={32} />
                        <View style={shared.flexOne}>
                          <Text style={shared.cardTitle} numberOfLines={1}>
                            {ch.name}
                          </Text>
                          <Text style={shared.cardSub} numberOfLines={1}>
                            {t("hubActiveBotsCount", { count: ch.memberAgentIds.length })}
                            {memberNames ? ` · ${memberNames}` : ""}
                          </Text>
                        </View>
                        <MobileIcon name="chevron-right" size={16} color={palette.textMuted} />
                      </MotionPressable>
                    );
                  })}
                </View>
              ) : null}

              <View style={shared.sectionRow}>
                <Text style={shared.sectionHeader}>{t("hubAllAgentsSection", { count: agents.length })}</Text>
                <MotionPressable
                  haptic="light"
                  hitSlop={8}
                  onPress={() => setCreateModalOpen(true)}
                  style={shared.newBotPill}
                >
                  <MobileIcon name="plus" size={12} color={palette.text} />
                  <Text style={shared.newBotPillText}>{strings.hubNewBotBtn}</Text>
                </MotionPressable>
              </View>
            </View>
          }
          ListEmptyComponent={
            <MotionEntrance offsetY={8}>
              <View style={shared.emptyBox}>
                <Text style={shared.emptyTitle}>{strings.hubNoAgentsTitle}</Text>
                <Text style={shared.emptySub}>{strings.hubNoAgentsSub}</Text>
              </View>
            </MotionEntrance>
          }
          renderItem={({ item }) => {
            const providerName = getProviderDescriptor(item.providerId)?.displayName ?? item.providerId;
            const swatch = item.chatColor || MOBILE_ACCENT_HEX[item.accent] || "#3B9EFF";
            return (
              <MotionPressable
                haptic="light"
                style={styles.agentCard}
                onPress={() => router.push(`/chat/${encodeURIComponent(item.id)}`)}
              >
                <MobileBotAvatar
                  shape={item.avatarShape}
                  color={swatch}
                  size={38}
                  running={item.status === "running"}
                />
                <View style={styles.agentBody}>
                  <View style={shared.agentTopRow}>
                    <Text style={shared.cardTitle} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text
                      style={[
                        styles.statusTag,
                        item.status === "running"
                          ? { color: palette.accentSoft }
                          : item.status === "error"
                            ? { color: palette.danger }
                            : { color: palette.emerald },
                      ]}
                    >
                      {item.status === "running"
                        ? strings.hubAgentStatusRunning
                        : item.status === "error"
                          ? strings.hubAgentStatusError
                          : strings.hubAgentStatusIdle}
                    </Text>
                  </View>
                  <Text style={shared.cardSub} numberOfLines={1}>
                    {providerName}
                    {item.model ? ` · ${item.model}` : ""}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MotionPressable
                    haptic="selection"
                    hitSlop={8}
                    accessibilityLabel={language === "id" ? `Edit ${item.name}` : `Edit ${item.name}`}
                    onPress={() => {
                      setEditingAgentItem(item);
                      setEditHubAgentName(item.name);
                      setEditHubAgentRole(item.role ?? "");
                      setEditHubAgentPrompt(item.systemPrompt ?? "");
                      setEditHubAgentError(null);
                    }}
                    style={shared.secondaryPillBtn}
                  >
                    <Text style={shared.secondaryPillText}>{language === "id" ? "Edit" : "Edit"}</Text>
                  </MotionPressable>
                  <MotionPressable
                    haptic="light"
                    hitSlop={8}
                    accessibilityLabel={
                      item.pinned
                        ? language === "id"
                          ? `Lepas sematan ${item.name}`
                          : `Unpin ${item.name}`
                        : language === "id"
                          ? `Sematkan ${item.name}`
                          : `Pin ${item.name}`
                    }
                    onPress={() => {
                      if (!client) return;
                      void client
                        .updateAgent(item.id, { pinned: !item.pinned }, sessionAdminPin || undefined)
                        .then(() => refreshAgents())
                        .catch((err) => {
                          setStatusMessage(err instanceof Error ? err.message : "Failed to update bot.");
                        });
                    }}
                  >
                    <MobileIcon
                      name="star"
                      size={14}
                      color={item.pinned ? palette.amber : palette.textSubtle}
                    />
                  </MotionPressable>
                  <MotionPressable
                    haptic="warning"
                    hitSlop={8}
                    accessibilityLabel={language === "id" ? `Hapus ${item.name}` : `Delete ${item.name}`}
                    onPress={() => {
                      if (!client) return;
                      confirmDestructiveAction({
                        title: language === "id" ? `Hapus ${item.name}?` : `Delete ${item.name}?`,
                        message:
                          language === "id"
                            ? "Agen dan riwayatnya akan dihapus."
                            : "This agent and its history will be removed.",
                        cancelLabel: strings.cancel,
                        confirmLabel: strings.deleteText,
                        onConfirm: () => {
                          void client
                            .deleteAgent(item.id, sessionAdminPin || undefined)
                            .then(() => refreshAgents())
                            .catch((err) => {
                              setStatusMessage(err instanceof Error ? err.message : "Failed to delete bot.");
                            });
                        },
                      });
                    }}
                  >
                    <MobileIcon name="trash" size={14} color={palette.textSubtle} />
                  </MotionPressable>
                  <MobileIcon name="chevron-right" size={15} color={palette.textMuted} />
                </View>
              </MotionPressable>
            );
          }}
        />
      )}

      {activeTab === "channels" && (
        <ChannelsTabView
          channels={channels}
          agents={agents}
          client={client}
          adminPin={sessionAdminPin}
          expandedChannelId={expandedChannelId}
          channelMessagesById={channelMessagesById}
          channelAgentStatusesByChannel={channelAgentStatusesByChannel}
          channelStreamingDraftsByChannel={channelStreamingDraftsByChannel}
          expandedChannelHistoryIds={expandedChannelHistoryIds}
          loadingChannelId={loadingChannelId}
          sendingChannelId={sendingChannelId}
          stagingChannelId={stagingChannelId}
          channelDrafts={channelDrafts}
          channelAttachments={channelAttachments}
          refreshing={refreshing}
          onRefresh={() => void handleRefresh()}
          onSelectChannel={handleSelectChannel}
          onMergeChannelMessages={handleMergeChannelMessages}
          onOpenCreateChannel={() => setCreateChannelModalOpen(true)}
          moreChannels={moreChannels}
          onLoadEarlier={(id) => void fetchChannelMessages(id, channelMessagesById[id]?.[0]?.id)}
          onExpandHistory={(channelId) =>
            setExpandedChannelHistoryIds((prev) => ({ ...prev, [channelId]: true }))
          }
          onChangeDraft={(channelId, text) => setChannelDrafts((prev) => ({ ...prev, [channelId]: text }))}
          onPickAttachment={(channelId) => void handlePickChannelAttachment(channelId)}
          onRemoveAttachment={handleRemoveChannelAttachment}
          onSendPost={(channelId, replyToId) =>
            void handleSendChannelPost(channelId, undefined, undefined, undefined, replyToId)
          }
          pendingInteractions={pendingInteractions}
          onResolveInteraction={async (input) => {
            await handleResolveInteractionWithPin(input);
          }}
        />
      )}

      {activeTab === "routines" && (
        <RoutinesTabView
          routines={routines}
          routineFlowLinks={routineFlowLinks}
          automationHealth={automationHealth}
          agents={agents}
          hostShortLabel={hostShortLabel}
          refreshing={refreshing}
          runningRoutineId={runningRoutineId}
          togglingRoutineId={togglingRoutineId}
          deletingRoutineId={deletingRoutineId}
          onRefresh={() => void handleRefresh()}
          onCreateRoutine={() => {
            setEditingRoutine(null);
            setRoutineEditorOpen(true);
          }}
          onEditRoutine={(routine) => {
            setEditingRoutine(routine);
            setRoutineEditorOpen(true);
          }}
          onToggleRoutine={(routine, enabled) => void handleToggleRoutine(routine, enabled)}
          onRunRoutine={(routineId) => void handleRunRoutine(routineId)}
          onDeleteRoutine={(routine) => void handleDeleteRoutine(routine)}
        />
      )}

      {activeTab === "workspace" && client ? (
        <WorkspaceHubTabView
          client={client}
          agents={agents}
          sessionAdminPin={sessionAdminPin}
          palette={palette}
        />
      ) : null}

      {activeTab === "workflows" && (
        <WorkflowsTabView
          workflows={workflows}
          workflowRuns={workflowRuns}
          workflowInputs={workflowInputs}
          refreshing={refreshing}
          runningWorkflowId={runningWorkflowId}
          resumingRunId={resumingRunId}
          deletingWorkflowId={deletingWorkflowId}
          onRefresh={() => void handleRefresh()}
          onCreateWorkflow={() => {
            setEditingWorkflow(null);
            setWorkflowEditorOpen(true);
          }}
          onEditWorkflow={(workflow) => {
            setEditingWorkflow(workflow);
            setWorkflowEditorOpen(true);
          }}
          onDeleteWorkflow={(workflow) => void handleDeleteWorkflow(workflow)}
          onChangeWorkflowInput={(workflowId, text) =>
            setWorkflowInputs((prev) => ({ ...prev, [workflowId]: text }))
          }
          onRunWorkflow={(workflowId) => void handleRunWorkflow(workflowId)}
          onResumeWorkflowRun={(run, confirmUncertain) =>
            void handleResumeWorkflowRun(run.id, Boolean(confirmUncertain))
          }
        />
      )}

      <CreateAgentModal
        visible={createModalOpen}
        client={client}
        providers={providers}
        isVpsHost={isVpsHost}
        hostShortLabel={hostShortLabel}
        onClose={() => setCreateModalOpen(false)}
        onProvidersUpdated={setProviders}
        onCreated={async (created) => {
          await refreshAgents();
          setStatusMessage(t("hubBotCreatedNotice", { name: created.name }));
        }}
      />

      <CreateChannelModal
        visible={createChannelModalOpen}
        client={client}
        agents={agents}
        onClose={() => setCreateChannelModalOpen(false)}
        onCreated={(created) => {
          setChannels((prev) =>
            prev.some((c) => c.id === created.id)
              ? prev.map((c) => (c.id === created.id ? created : c))
              : [...prev, created],
          );
          setChannelMessagesById((prev) => (prev[created.id] ? prev : { ...prev, [created.id]: [] }));
          setSelectedChannelId(created.id);
          setStatusMessage(t("hubChannelCreatedNotice", { name: created.name }));
        }}
      />

      <RoutineEditorModal
        visible={routineEditorOpen}
        client={client}
        routine={editingRoutine}
        agents={agents}
        existingLinks={routineFlowLinks}
        hostShortLabel={hostShortLabel}
        onClose={() => {
          setRoutineEditorOpen(false);
          setEditingRoutine(null);
        }}
        onLinksChanged={refreshRoutineFlowLinks}
        onSaved={(saved, isEdit) => {
          setRoutines((prev) =>
            prev.some((r) => r.id === saved.id)
              ? prev.map((r) => (r.id === saved.id ? saved : r))
              : [...prev, saved],
          );
          setStatusMessage(
            t(isEdit ? "hubRoutineUpdatedNotice" : "hubRoutineCreatedNotice", { name: saved.name }),
          );
        }}
      />

      <WorkflowEditorModal
        visible={workflowEditorOpen}
        client={client}
        workflow={editingWorkflow}
        agents={agents}
        hostShortLabel={hostShortLabel}
        onClose={() => {
          setWorkflowEditorOpen(false);
          setEditingWorkflow(null);
        }}
        onSaved={(saved, isEdit) => {
          setWorkflows((prev) =>
            prev.some((w) => w.id === saved.id)
              ? prev.map((w) => (w.id === saved.id ? saved : w))
              : [...prev, saved],
          );
          setStatusMessage(
            t(isEdit ? "hubWorkflowUpdatedNotice" : "hubWorkflowCreatedNotice", { name: saved.name }),
          );
        }}
      />

      <KeyboardSheetModal
        visible={Boolean(pendingAutomationPinAction)}
        onClose={() => {
          setPendingAutomationPinAction(null);
          setAutomationAdminPin("");
          setAutomationPinError(null);
        }}
        header={
          <View style={shared.agentTopRow}>
            <Text style={shared.modalTitle}>{strings.hubPinModalTitle}</Text>
            <Pressable
              hitSlop={10}
              accessibilityLabel={strings.hubPinModalCloseA11y}
              onPress={() => {
                setPendingAutomationPinAction(null);
                setAutomationAdminPin("");
                setAutomationPinError(null);
              }}
            >
              <Text style={shared.closeText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        <Text style={shared.cardSub}>
          {t("hubAutomationPinPrompt", {
            host: hostShortLabel,
            kind: pendingKindLabel,
            label: pendingAutomationPinAction?.label ?? "",
          })}
        </Text>
        <BiometricRemotePinButton
          disabled={automationPinBusy}
          onUnlocked={(pin) => {
            setAutomationAdminPin(pin);
            if (automationPinError) setAutomationPinError(null);
            void handleSubmitAutomationPin(pin);
          }}
        />
        <TextInput
          value={automationAdminPin}
          onChangeText={(txt) => {
            setAutomationAdminPin(txt);
            if (automationPinError) setAutomationPinError(null);
          }}
          secureTextEntry
          keyboardType="default"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={32}
          autoFocus
          placeholder={strings.hubPinRangePlaceholder}
          placeholderTextColor={palette.textSubtle}
          onSubmitEditing={() => void handleSubmitAutomationPin()}
          style={shared.modalInput}
        />
        {automationPinError ? <Text style={shared.errorText}>{automationPinError}</Text> : null}
        <Pressable
          disabled={automationPinBusy || !automationAdminPin.trim()}
          onPress={() => void handleSubmitAutomationPin()}
          style={[
            shared.createSubmitBtn,
            (automationPinBusy || !automationAdminPin.trim()) && { opacity: 0.45 },
          ]}
        >
          <Text style={shared.createSubmitText}>
            {automationPinBusy ? strings.hubVerifyingRun : strings.hubVerifyAndRun}
          </Text>
        </Pressable>
      </KeyboardSheetModal>
      <KeyboardSheetModal
        visible={Boolean(editingAgentItem)}
        onClose={() => {
          if (!savingHubAgentEdit) setEditingAgentItem(null);
        }}
        contentContainerStyle={{ gap: 12, paddingBottom: 14 }}
        header={
          <View style={shared.agentTopRow}>
            <Text style={shared.modalTitle} numberOfLines={1}>
              {language === "id" ? "Edit Instruksi Agen" : "Edit Agent Instructions"}
            </Text>
            <Pressable
              hitSlop={10}
              onPress={() => {
                if (!savingHubAgentEdit) setEditingAgentItem(null);
              }}
            >
              <Text style={shared.closeText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        {editHubAgentError ? <Text style={shared.errorText}>{editHubAgentError}</Text> : null}
        <Text style={shared.modalLabel}>{strings.hubBotNameLabel}</Text>
        <TextInput
          value={editHubAgentName}
          onChangeText={setEditHubAgentName}
          placeholder={strings.hubBotNamePlaceholder}
          placeholderTextColor={palette.textSubtle}
          style={shared.modalInput}
        />
        <Text style={shared.modalLabel}>{strings.hubBotRoleLabel}</Text>
        <TextInput
          value={editHubAgentRole}
          onChangeText={setEditHubAgentRole}
          placeholder={strings.hubBotRolePlaceholder}
          placeholderTextColor={palette.textSubtle}
          style={shared.modalInput}
        />
        <ExpandableTextArea
          label={language === "id" ? "Instruksi Agen (System Prompt)" : "Agent System Instructions"}
          modalTitle={editingAgentItem ? `${editingAgentItem.name} · Instructions` : "Agent Instructions"}
          minHeight={110}
          maxLength={16_000}
          value={editHubAgentPrompt}
          onChangeText={setEditHubAgentPrompt}
          placeholder={strings.settingsSystemPromptPlaceholder}
        />
        <Pressable
          disabled={savingHubAgentEdit || !editHubAgentName.trim()}
          onPress={async () => {
            if (!client || !editingAgentItem || savingHubAgentEdit) return;
            const trimmedName = editHubAgentName.trim();
            if (!trimmedName) return;
            setSavingHubAgentEdit(true);
            setEditHubAgentError(null);
            try {
              await client.updateAgent(
                editingAgentItem.id,
                {
                  name: trimmedName,
                  role: editHubAgentRole.trim(),
                  systemPrompt: editHubAgentPrompt,
                },
                sessionAdminPin.trim() || undefined,
              );
              await refreshAgents();
              setEditingAgentItem(null);
              setStatusMessage(
                language === "id" ? "Instruksi agen diperbarui." : "Agent instructions updated.",
              );
            } catch (err) {
              setEditHubAgentError(err instanceof Error ? err.message : "Failed to update agent.");
            } finally {
              setSavingHubAgentEdit(false);
            }
          }}
          style={[
            shared.createSubmitBtn,
            (savingHubAgentEdit || !editHubAgentName.trim()) && { opacity: 0.45 },
          ]}
        >
          <Text style={shared.createSubmitText}>{savingHubAgentEdit ? "..." : strings.save}</Text>
        </Pressable>
      </KeyboardSheetModal>
    </HorizonShell>
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    center: { flex: 1, alignItems: "center", justifyContent: "center" },
    segBar: {
      flexDirection: "row",
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 4,
      gap: 4,
      marginBottom: 10,
    },
    segBtn: {
      flex: 1,
      paddingVertical: 7,
      borderRadius: 8,
      alignItems: "center",
    },
    segBtnActive: {
      backgroundColor: isLight ? "#111216" : "#23242B",
    },
    segText: {
      color: palette.textMuted,
      fontSize: 11.5,
      fontWeight: "600",
    },
    segTextActive: {
      color: "#FFFFFF",
    },
    noticeRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginBottom: 8,
    },
    noticeText: { color: palette.emerald, fontSize: 12, flex: 1 },
    headerSections: { gap: 12, marginBottom: 4 },
    perfCard: {
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 16,
      padding: 11,
      gap: 6,
    },
    perfTopRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    perfTitle: {
      color: palette.textSubtle,
      fontSize: 9.5,
      fontWeight: "600",
      letterSpacing: 0.7,
      flexShrink: 1,
    },
    queueBadge: {
      borderRadius: 99,
      borderWidth: 1,
      paddingHorizontal: 8,
      paddingVertical: 2.5,
      flexShrink: 0,
    },
    queueBadgeWarn: {
      backgroundColor: isLight ? "#FEF3C7" : "#281D11",
      borderColor: isLight ? "#F59E0B" : "rgba(255, 152, 41, 0.55)",
    },
    queueBadgeOk: {
      backgroundColor: isLight ? "#ECFDF5" : "#0D241C",
      borderColor: isLight ? "#10B981" : "rgba(44, 229, 139, 0.45)",
    },
    queueBadgeText: {
      fontSize: 9.5,
      fontWeight: "600",
    },
    perfMetricRow: {
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
      gap: 8,
    },
    perfTokens: {
      color: palette.text,
      fontSize: 22,
      fontWeight: "700",
      flexShrink: 0,
    },
    perfCost: {
      color: palette.emerald,
      fontSize: 10.5,
      fontWeight: "600",
      flexShrink: 1,
      textAlign: "right",
    },
    progressTrack: {
      height: 6,
      backgroundColor: isLight ? "#ECEEF2" : "#141518",
      borderRadius: 99,
      overflow: "hidden",
    },
    progressFill: {
      height: 6,
      backgroundColor: isLight ? "#111216" : "#E4E4E7",
      borderRadius: 99,
    },
    approvalSection: { gap: 8 },
    sectionBlock: { gap: 8 },
    pinnedRow: { flexDirection: "row", gap: 8 },
    pinnedTile: {
      flex: 1,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 4,
      alignItems: "center",
      gap: 6,
      backgroundColor: isLight ? palette.card : "transparent",
      borderWidth: isLight ? 1 : 0,
      borderColor: isLight ? palette.border : "transparent",
    },
    pinnedTileActive: {
      backgroundColor: isLight ? "#FFFFFF" : "#1C1D22",
      borderWidth: isLight ? 1.5 : 0,
      borderColor: isLight ? "#18191D" : "transparent",
    },
    pinAvatarWrap: { position: "relative" },
    pinStarBadge: {
      position: "absolute",
      right: -3,
      bottom: -2,
      width: 15,
      height: 15,
      borderRadius: 99,
      backgroundColor: "#F59E0B",
      borderWidth: 1.5,
      borderColor: palette.card,
      alignItems: "center",
      justifyContent: "center",
    },
    pinnedName: {
      color: palette.text,
      fontSize: 11.5,
      fontWeight: "600",
    },
    channelPreviewCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: isLight ? "#FFFFFF" : "#141518",
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
    },
    agentCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
    },
    agentBody: { flex: 1, minWidth: 0, gap: 2 },
    statusTag: { fontSize: 10.5, fontWeight: "600", flexShrink: 0 },
    govCard: {
      backgroundColor: palette.card,
      borderColor: isLight ? "#F59E0B" : "rgba(245, 158, 11, 0.45)",
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
      gap: 6,
    },
    govMeta: {
      color: palette.textSecondary,
      fontSize: 11.5,
      lineHeight: 16,
    },
    govActions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 8,
      marginTop: 4,
    },
    govApproveBtn: {
      borderRadius: 99,
      backgroundColor: palette.emerald,
      paddingHorizontal: 14,
      paddingVertical: 7,
    },
    govApproveText: { color: "#062116", fontSize: 12, fontWeight: "700" },
    govRejectBtn: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: isLight ? "#F4F5F7" : "#1B1C22",
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    govRejectText: { color: palette.textSecondary, fontSize: 12, fontWeight: "600" },
  });
}
