import type {
  Channel,
  ChannelMessage,
  PermissionMode,
  ProviderAvailability,
  RoutineItem,
  UsageSummary,
  Workflow,
  WorkflowRun,
} from "@sapbot/contracts";
import { formatModelDisplayName, getProviderDescriptor } from "@sapbot/contracts";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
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
import { KeyboardSheetModal } from "../src/components/KeyboardSheetModal";
import { MobileBotAvatar, MobileChannelCluster } from "../src/components/MobileBotAvatar";
import { MobileIcon } from "../src/components/MobileIcons";
import { MobileInteractionCard } from "../src/components/MobileInteractionCard";
import { MotionEntrance, MotionPressable } from "../src/components/MobileMotion";
import { HorizonShell, type MobileDockTab } from "../src/components/MobileShell";
import { useHost } from "../src/context/HostContext";
import { type HorizonPalette, MOBILE_ACCENT_HEX, useHorizonPalette } from "../src/theme";

type MobileTab = "agents" | "channels" | "routines" | "workflows";
const TAB_ORDER: MobileTab[] = ["agents", "channels", "routines", "workflows"];

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M tok`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K tok`;
  return `${tokens} tok`;
}

export default function AgentsScreen() {
  const palette = useHorizonPalette();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const params = useLocalSearchParams<{ tab?: string }>();
  const {
    booting,
    host,
    hostPlatform,
    client,
    authError,
    agents,
    pendingInteractions,
    remoteDesktopAdminPin,
    setRemoteDesktopAdminPin,
    refreshAgents,
    refreshInteractions,
    resolveInteraction,
    subscribeEvents,
  } = useHost();
  const isVpsHost = host?.mode === "vps" || hostPlatform === "linux";
  const hostShortLabel = isVpsHost ? "VPS" : "Mac";

  const reducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<MobileTab>("agents");
  const [segBarWidth, setSegBarWidth] = useState(0);
  const segStepWidth = segBarWidth > 24 ? (segBarWidth - 22) / 4 : 0;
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
  const [channelMessagesById, setChannelMessagesById] = useState<Record<string, ChannelMessage[]>>({});
  const [loadingChannelId, setLoadingChannelId] = useState<string | null>(null);
  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [channelDrafts, setChannelDrafts] = useState<Record<string, string>>({});
  const [expandedChannelHistoryIds, setExpandedChannelHistoryIds] = useState<Record<string, boolean>>({});
  const [sendingChannelId, setSendingChannelId] = useState<string | null>(null);
  const [runningRoutineId, setRunningRoutineId] = useState<string | null>(null);
  const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);
  const [workflowInputs, setWorkflowInputs] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newPermissionMode, setNewPermissionMode] = useState<PermissionMode>("workspace-only");
  const [newProviderId, setNewProviderId] = useState<string>("");
  const [newModel, setNewModel] = useState<string>("");
  const [modelQuery, setModelQuery] = useState("");
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [newAdminPin, setNewAdminPin] = useState("");
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);
  const [creatingBot, setCreatingBot] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [createChannelModalOpen, setCreateChannelModalOpen] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelTopic, setNewChannelTopic] = useState("");
  const [newChannelMembers, setNewChannelMembers] = useState<string[]>([]);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [createChannelError, setCreateChannelError] = useState<string | null>(null);

  const [pendingAutomationPinAction, setPendingAutomationPinAction] = useState<
    | { kind: "routine"; id: string; label: string }
    | { kind: "workflow"; id: string; input: string; label: string }
    | null
  >(null);
  const [automationAdminPin, setAutomationAdminPin] = useState("");
  const [automationPinError, setAutomationPinError] = useState<string | null>(null);

  useEffect(() => {
    if (
      params.tab === "channels" ||
      params.tab === "routines" ||
      params.tab === "workflows" ||
      params.tab === "agents"
    ) {
      setActiveTab(params.tab);
    }
  }, [params.tab]);

  const expandedChannelId = useMemo(() => {
    if (activeTab !== "channels") return null;
    if (selectedChannelId && channels.some((c) => c.id === selectedChannelId)) {
      return selectedChannelId;
    }
    return channels.length === 1 ? (channels[0]?.id ?? null) : null;
  }, [activeTab, channels, selectedChannelId]);

  const fetchChannelMessages = useCallback(
    async (channelId: string) => {
      if (!client) return;
      setLoadingChannelId(channelId);
      try {
        const msgs = await client.listChannelMessages(channelId);
        setChannelMessagesById((prev) => ({ ...prev, [channelId]: msgs }));
        setLoadError(null);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : "Gagal memuat pesan kanal.");
      } finally {
        setLoadingChannelId((curr) => (curr === channelId ? null : curr));
      }
    },
    [client],
  );

  const loadExtras = useCallback(async () => {
    if (!client) return;
    const activeClient = client;
    try {
      const [ch, rt, wfData, prov, usg] = await Promise.all([
        activeClient.listChannels(),
        activeClient.listRoutines().catch(() => []),
        activeClient.listWorkflowsWithRuns(),
        activeClient.listProviders().catch(() => []),
        activeClient.getUsageSummary(30).catch(() => null),
      ]);
      if (activeClient !== client) return;
      setChannels(ch);
      setRoutines(rt);
      setWorkflows(wfData.workflows);
      setWorkflowRuns(wfData.runs);
      setProviders(prov);
      setUsage(usg);
      setLoadError(null);
    } catch (err) {
      if (activeClient !== client) return;
      setLoadError(err instanceof Error ? err.message : `Gagal memuat data dari host ${hostShortLabel}.`);
    }
  }, [client, hostShortLabel]);

  useEffect(() => {
    setUsage(null);
    setChannels([]);
    setSelectedChannelId(null);
    setChannelMessagesById({});
    setRoutines([]);
    setWorkflows([]);
    setWorkflowRuns([]);
    setProviders([]);
    setChannelDrafts({});
    setExpandedChannelHistoryIds({});
    setAdminPinConfigured(null);
    setPendingAutomationPinAction(null);
    setAutomationAdminPin("");
    setAutomationPinError(null);
    setStatusMessage(null);
    setLoadError(null);
    void loadExtras();
  }, [loadExtras]);

  useEffect(() => {
    if (!expandedChannelId) return;
    if (channelMessagesById[expandedChannelId] !== undefined) return;
    void fetchChannelMessages(expandedChannelId);
  }, [expandedChannelId, channelMessagesById, fetchChannelMessages]);

  useEffect(() => {
    return subscribeEvents((event) => {
      if (event.type === "channel.message") {
        const msg = event.message;
        setChannelMessagesById((prev) => {
          const current = prev[msg.channelId] ?? [];
          if (current.some((item) => item.id === msg.id)) return prev;
          return { ...prev, [msg.channelId]: [...current, msg] };
        });
      } else if (event.type === "channel.upserted") {
        const nextChannel = event.channel;
        setChannels((prev) => {
          const exists = prev.some((c) => c.id === nextChannel.id);
          return exists
            ? prev.map((c) => (c.id === nextChannel.id ? nextChannel : c))
            : [...prev, nextChannel];
        });
        setChannelMessagesById((prev) => (prev[nextChannel.id] ? prev : { ...prev, [nextChannel.id]: [] }));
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
            .then(setRoutines)
            .catch(() => {});
        }
      } else if (event.type === "workflow.run.updated") {
        setWorkflowRuns((prev) => [event.run, ...prev.filter((r) => r.id !== event.run.id)]);
        void client
          ?.listWorkflowsWithRuns()
          .then((wfData) => {
            setWorkflows(wfData.workflows);
            setWorkflowRuns(wfData.runs);
          })
          .catch(() => {});
      }
    });
  }, [subscribeEvents, client]);

  if (booting) {
    return (
      <HorizonShell activeDock="hub" hideDock hostPillLabel="Memuat..." hostPillTone="connecting">
        <View style={styles.center}>
          <ActivityIndicator color={palette.accent} size="large" />
        </View>
      </HorizonShell>
    );
  }

  if (!host) {
    return <Redirect href="/" />;
  }

  const handleRefreshProviders = async (silent = false) => {
    if (!client || refreshingProviders) return;
    if (!silent) setCreateError(null);
    setRefreshingProviders(true);
    try {
      const fresh = await client.listProviders(true);
      if (fresh.length > 0) {
        setProviders(fresh);
      }
    } catch (err) {
      if (!silent) {
        setCreateError(err instanceof Error ? err.message : "Gagal menyegarkan daftar model.");
      }
    } finally {
      setRefreshingProviders(false);
    }
  };

  const openCreateModal = () => {
    setCreateError(null);
    setNewName("");
    setNewRole("");
    setNewPermissionMode("workspace-only");
    setNewAdminPin("");
    setModelQuery("");
    const firstProv = providers[0];
    setNewProviderId(firstProv?.id ?? "");
    setNewModel(firstProv?.models?.[0] ?? "");
    setCreateModalOpen(true);
    void handleRefreshProviders(true);
    if (client) {
      void client
        .getAdminPinStatus()
        .then((res) => setAdminPinConfigured(res.configured))
        .catch(() => setAdminPinConfigured(null));
    }
  };

  const handleCreateBot = async () => {
    if (!client) return;
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setCreateError("Nama bot wajib diisi.");
      return;
    }
    if (newPermissionMode === "full-access" && adminPinConfigured === false) {
      setCreateError(
        isVpsHost
          ? "PIN Admin Remote belum diatur di Host VPS. Atur terlebih dahulu di tab Pengaturan → PIN Admin Remote (VPS)."
          : `PIN Admin Remote belum diatur di Host ${hostShortLabel}. Atur terlebih dahulu di SapBot Desktop → Pengaturan → Tautkan Ponsel.`,
      );
      return;
    }
    if (newPermissionMode === "full-access" && !newAdminPin.trim()) {
      setCreateError(`Masukkan PIN Admin Remote Host ${hostShortLabel} untuk membuat bot Akses Penuh.`);
      return;
    }
    setCreatingBot(true);
    setCreateError(null);
    try {
      const created = await client.createAgent(
        {
          name: trimmedName,
          role: newRole.trim(),
          accent: "emerald",
          systemPrompt: "",
          permissionMode: newPermissionMode,
          ...(newProviderId ? { providerId: newProviderId } : {}),
          ...(newModel ? { model: newModel } : {}),
        },
        newPermissionMode === "full-access" ? newAdminPin : undefined,
      );
      await refreshAgents();
      setCreateModalOpen(false);
      setStatusMessage(`Bot "${created.name}" berhasil dibuat.`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Gagal membuat bot.");
    } finally {
      setCreatingBot(false);
    }
  };

  const openCreateChannelModal = () => {
    setCreateChannelError(null);
    setNewChannelName("");
    setNewChannelTopic("");
    setNewChannelMembers(agents.slice(0, 2).map((a) => a.id));
    setCreateChannelModalOpen(true);
  };

  const toggleChannelMember = (agentId: string) => {
    setNewChannelMembers((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId],
    );
  };

  const handleCreateChannel = async () => {
    if (!client) return;
    const trimmedName = newChannelName.trim();
    if (!trimmedName) {
      setCreateChannelError("Nama kanal wajib diisi.");
      return;
    }
    setCreatingChannel(true);
    setCreateChannelError(null);
    try {
      const created = await client.createChannel({
        name: trimmedName,
        topic: newChannelTopic.trim(),
        memberAgentIds: newChannelMembers,
      });
      setChannels((prev) =>
        prev.some((c) => c.id === created.id)
          ? prev.map((c) => (c.id === created.id ? created : c))
          : [...prev, created],
      );
      setChannelMessagesById((prev) => (prev[created.id] ? prev : { ...prev, [created.id]: [] }));
      setSelectedChannelId(created.id);
      setCreateChannelModalOpen(false);
      setStatusMessage(`Kanal "${created.name}" berhasil dibuat.`);
    } catch (err) {
      setCreateChannelError(err instanceof Error ? err.message : "Gagal membuat kanal.");
    } finally {
      setCreatingChannel(false);
    }
  };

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
    retryAction:
      | { kind: "routine"; id: string; label: string }
      | { kind: "workflow"; id: string; input: string; label: string },
    usedPinOverride?: boolean,
  ) => {
    const msg = err instanceof Error ? err.message : fallbackMessage;
    const lower = msg.toLowerCase();
    const needsAdminPin = lower.includes("admin pin") && !lower.includes("not configured");
    if (needsAdminPin) {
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
    const effectivePin = (pinOverride ?? remoteDesktopAdminPin).trim() || undefined;
    const routineName = routines.find((r) => r.id === routineId)?.name ?? routineId;
    setRunningRoutineId(routineId);
    try {
      await client.runRoutineNow(routineId, effectivePin);
      if (pinOverride?.trim()) {
        setRemoteDesktopAdminPin(pinOverride.trim());
      }
      setStatusMessage(`Rutinitas dijalankan di host ${hostShortLabel}.`);
      await loadExtras();
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        "Gagal menjalankan rutinitas.",
        { kind: "routine", id: routineId, label: routineName },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      setRunningRoutineId((curr) => (curr === routineId ? null : curr));
    }
  };

  const handleSendChannelPost = async (channelId: string) => {
    const text = channelDrafts[channelId]?.trim();
    if (!client || !text || sendingChannelId === channelId) return;
    setSendingChannelId(channelId);
    try {
      const sent = await client.sendChannelMessage(channelId, text);
      setChannelDrafts((prev) => ({ ...prev, [channelId]: "" }));
      setChannelMessagesById((prev) => {
        const current = prev[channelId] ?? [];
        if (current.some((item) => item.id === sent.id)) return prev;
        return { ...prev, [channelId]: [...current, sent] };
      });
      setStatusMessage("Pesan terkirim ke kanal grup.");
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Gagal mengirim ke kanal.");
    } finally {
      setSendingChannelId((curr) => (curr === channelId ? null : curr));
    }
  };

  const handleRunWorkflow = async (
    workflowId: string,
    pinOverride?: string,
    inputOverride?: string,
  ): Promise<boolean> => {
    if (!client || runningWorkflowId) return false;
    const input = (inputOverride ?? workflowInputs[workflowId])?.trim() || "Dipicu dari SapBot Mobile";
    const effectivePin = (pinOverride ?? remoteDesktopAdminPin).trim() || undefined;
    const workflowName = workflows.find((w) => w.id === workflowId)?.name ?? workflowId;
    setRunningWorkflowId(workflowId);
    try {
      const run = await client.runWorkflow(workflowId, input, effectivePin);
      setWorkflowRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
      if (pinOverride?.trim()) {
        setRemoteDesktopAdminPin(pinOverride.trim());
      }
      setStatusMessage(`Alur DAG dijalankan di ${hostShortLabel}.`);
      return true;
    } catch (err) {
      handleAutomationError(
        err,
        "Gagal menjalankan alur.",
        { kind: "workflow", id: workflowId, input, label: workflowName },
        Boolean(pinOverride?.trim()),
      );
      return false;
    } finally {
      setRunningWorkflowId((curr) => (curr === workflowId ? null : curr));
    }
  };

  const handleSubmitAutomationPin = async () => {
    if (!pendingAutomationPinAction) return;
    const trimmedPin = automationAdminPin.trim();
    if (!trimmedPin) {
      setAutomationPinError("Masukkan PIN Admin Remote.");
      return;
    }
    setAutomationPinError(null);
    const action = pendingAutomationPinAction;
    const ok =
      action.kind === "routine"
        ? await handleRunRoutine(action.id, trimmedPin)
        : await handleRunWorkflow(action.id, trimmedPin, action.input);
    if (ok) {
      setPendingAutomationPinAction(null);
      setAutomationAdminPin("");
      setAutomationPinError(null);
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
      const targetId = agents[0]?.id;
      if (targetId) {
        router.replace(`/chat/${encodeURIComponent(targetId)}`);
      } else {
        setStatusMessage("Belum ada agen. Buat bot terlebih dahulu untuk membuka obrolan.");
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

  const selectedProvider = providers.find((p) => p.id === newProviderId);
  const filteredCreateModels = (() => {
    const rawModels = selectedProvider?.models ?? [];
    const items = rawModels.map((id) => ({
      id,
      label: formatModelDisplayName(
        selectedProvider?.id ?? newProviderId,
        id,
        rawModels,
        selectedProvider?.modelLabels,
      ),
      isNew: selectedProvider?.modelBadges?.[id] === "new",
    }));
    const q = modelQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.id.toLowerCase().includes(q) || item.label.toLowerCase().includes(q));
  })();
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
            { id: "agents", label: "Agen" },
            { id: "channels", label: "Kanal" },
            { id: "routines", label: "Rutinitas" },
            { id: "workflows", label: "Alur" },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <MotionPressable
              key={tab.id}
              haptic="selection"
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
          <Text style={styles.errorText}>{authError}</Text>
          <MotionPressable
            haptic="light"
            hitSlop={8}
            onPress={() => router.push("/settings")}
            style={styles.pillLink}
          >
            <Text style={styles.pillLinkText}>Pengaturan</Text>
          </MotionPressable>
        </View>
      ) : null}

      {loadError ? (
        <View style={styles.noticeRow}>
          <Text style={styles.errorText}>{loadError}</Text>
          <MotionPressable
            haptic="light"
            hitSlop={8}
            onPress={() => void handleRefresh()}
            style={styles.pillLink}
          >
            <Text style={styles.pillLinkText}>Coba Lagi</Text>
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
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={palette.accent}
            />
          }
          ListHeaderComponent={
            <View style={styles.headerSections}>
              {/* Kartu Pemakaian & Antrean Mac (05B & 05H) */}
              <MotionEntrance offsetY={8}>
                <View style={styles.perfCard}>
                  <View style={styles.perfTopRow}>
                    <Text style={styles.perfTitle}>PEMAKAIAN & ANTREAN {hostShortLabel.toUpperCase()}</Text>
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
                          ? `${pendingInteractions.length} Izin Menunggu`
                          : `${agents.length} Agen Siap`}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.perfMetricRow}>
                    <Text style={styles.perfTokens} numberOfLines={1}>
                      {formatCompactTokens(usage?.totalTokens ?? 0)}
                    </Text>
                    <Text style={styles.perfCost} numberOfLines={1}>
                      ${(usage?.totalCostUsd ?? 0).toFixed(2)} ·{" "}
                      {quotaAccount?.plan ?? `${usage?.totalTurns ?? 0} giliran`}
                      {quotaLeftPercent !== null ? ` · Sisa ${quotaLeftPercent}%` : ""}
                    </Text>
                  </View>

                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${quotaBarPercent}%` }]} />
                  </View>
                </View>
              </MotionEntrance>

              {pendingInteractions.length > 0 ? (
                <View style={styles.approvalSection}>
                  {pendingInteractions.slice(0, 2).map((req) => (
                    <MobileInteractionCard key={req.id} request={req} onResolve={resolveInteraction} />
                  ))}
                </View>
              ) : null}

              {pinnedList.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionHeader}>DISEMATKAN</Text>
                  <View style={styles.pinnedRow}>
                    {pinnedList.map((item, idx) => {
                      const swatch = item.chatColor || MOBILE_ACCENT_HEX[item.accent] || "#3B9EFF";
                      const shortName = item.name.split(" ")[0]?.slice(0, 8) || item.name;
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
                          <Text style={styles.pinnedName} numberOfLines={1}>
                            {shortName}
                          </Text>
                        </MotionPressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {channels.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionHeader}>KANAL GRUP (TANPA #)</Text>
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
                        <View style={styles.flexOne}>
                          <Text style={styles.cardTitle} numberOfLines={1}>
                            {ch.name}
                          </Text>
                          <Text style={styles.cardSub} numberOfLines={1}>
                            {ch.memberAgentIds.length} bot aktif{memberNames ? ` · ${memberNames}` : ""}
                          </Text>
                        </View>
                        <MobileIcon name="chevron-right" size={16} color="#7C839B" />
                      </MotionPressable>
                    );
                  })}
                </View>
              ) : null}

              <View style={styles.sectionRow}>
                <Text style={styles.sectionHeader}>SEMUA AGEN ({agents.length})</Text>
                <MotionPressable
                  haptic="light"
                  hitSlop={8}
                  onPress={openCreateModal}
                  style={styles.newBotPill}
                >
                  <MobileIcon name="plus" size={12} color={palette.text} />
                  <Text style={styles.newBotPillText}>Bot Baru</Text>
                </MotionPressable>
              </View>
            </View>
          }
          ListEmptyComponent={
            <MotionEntrance offsetY={8}>
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Belum ada agen</Text>
                <Text style={styles.emptySub}>Ketuk + Bot Baru atau buat agen di SapBot Desktop.</Text>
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
                  <View style={styles.agentTopRow}>
                    <Text style={styles.cardTitle} numberOfLines={1}>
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
                      {item.status === "running" ? "Aktif" : item.status === "error" ? "Error" : "Siaga"}
                    </Text>
                  </View>
                  <Text style={styles.cardSub} numberOfLines={1}>
                    {providerName}
                    {item.model ? ` · ${item.model}` : ""}
                  </Text>
                </View>
                <MobileIcon name="chevron-right" size={15} color="#7C839B" />
              </MotionPressable>
            );
          }}
        />
      )}

      {activeTab === "channels" && (
        <FlatList
          data={channels}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={palette.accent}
            />
          }
          ListHeaderComponent={
            <View style={styles.sectionRow}>
              <Text style={styles.sectionHeader}>KANAL GRUP & STATUS ESTAFET</Text>
              <MotionPressable
                haptic="light"
                hitSlop={8}
                onPress={openCreateChannelModal}
                style={styles.newBotPill}
              >
                <MobileIcon name="plus" size={12} color={palette.text} />
                <Text style={styles.newBotPillText}>Buat Kanal</Text>
              </MotionPressable>
            </View>
          }
          ListEmptyComponent={
            <MotionEntrance offsetY={8}>
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Belum ada kanal grup</Text>
                <Text style={styles.emptySub}>Ketuk + Buat Kanal atau buat dari SapBot Desktop.</Text>
              </View>
            </MotionEntrance>
          }
          renderItem={({ item }) => {
            const expanded = expandedChannelId === item.id;
            const channelMsgs = channelMessagesById[item.id] ?? [];
            const showFullHistory = Boolean(expandedChannelHistoryIds[item.id]);
            const visibleMessages = showFullHistory ? channelMsgs : channelMsgs.slice(-12);
            const hasOlderChannelMsgs = channelMsgs.length > visibleMessages.length;
            const isLoadingMsgs = loadingChannelId === item.id && channelMessagesById[item.id] === undefined;
            const isSendingChannel = sendingChannelId === item.id;
            const draftVal = channelDrafts[item.id] ?? "";
            const memberAgents = agents.filter((a) => item.memberAgentIds.includes(a.id));
            const memberColors = memberAgents.map(
              (a) => a.chatColor || MOBILE_ACCENT_HEX[a.accent] || "#3B9EFF",
            );
            return (
              <View style={styles.cardColumn}>
                <MotionPressable
                  haptic="selection"
                  style={styles.channelHeaderRow}
                  onPress={() => setSelectedChannelId(expanded && channels.length > 1 ? null : item.id)}
                >
                  <MobileChannelCluster colors={memberColors} size={32} />
                  <View style={styles.flexOne}>
                    <Text style={styles.cardTitle}>{item.name}</Text>
                    <Text style={styles.cardSub} numberOfLines={1}>
                      {item.memberAgentIds.length} bot aktif{item.topic ? ` · ${item.topic}` : ""}
                    </Text>
                  </View>
                  <MobileIcon name="chevron-right" size={16} color="#7C839B" />
                </MotionPressable>

                {expanded ? (
                  <>
                    <ScrollView
                      style={styles.channelFeedScroll}
                      contentContainerStyle={styles.channelFeed}
                      nestedScrollEnabled
                      keyboardShouldPersistTaps="handled"
                    >
                      {hasOlderChannelMsgs ? (
                        <MotionPressable
                          haptic="light"
                          hitSlop={6}
                          onPress={() =>
                            setExpandedChannelHistoryIds((prev) => ({ ...prev, [item.id]: true }))
                          }
                          style={styles.channelLoadMoreBtn}
                        >
                          <Text style={styles.channelLoadMoreText}>
                            Tampilkan semua {channelMsgs.length} pesan
                          </Text>
                        </MotionPressable>
                      ) : null}
                      {isLoadingMsgs ? (
                        <ActivityIndicator size="small" color={palette.accent} />
                      ) : visibleMessages.length > 0 ? (
                        visibleMessages.map((msg) => (
                          <View key={msg.id} style={styles.channelMsgRow}>
                            <Text style={styles.channelMsgSender}>{msg.senderName}</Text>
                            <Text style={styles.channelMsgText}>{msg.content}</Text>
                            {msg.attachments && msg.attachments.length > 0 ? (
                              <View style={styles.channelAttachWrap}>
                                {msg.attachments.map((att) => (
                                  <View key={att.id} style={styles.channelAttachChip}>
                                    <MobileIcon name="paperclip" size={10} color={palette.textSecondary} />
                                    <Text style={styles.channelAttachText} numberOfLines={1}>
                                      {att.name}
                                    </Text>
                                  </View>
                                ))}
                              </View>
                            ) : null}
                          </View>
                        ))
                      ) : (
                        <Text style={styles.channelEmptyText}>Belum ada pesan di kanal ini.</Text>
                      )}
                    </ScrollView>
                    <View style={styles.inlineComposer}>
                      <TextInput
                        value={draftVal}
                        onChangeText={(txt) => setChannelDrafts((prev) => ({ ...prev, [item.id]: txt }))}
                        placeholder="Kirim pesan atau @Agen..."
                        placeholderTextColor={palette.textSubtle}
                        style={styles.inlineInput}
                      />
                      <MotionPressable
                        haptic="light"
                        disabled={isSendingChannel || !draftVal.trim()}
                        onPress={() => void handleSendChannelPost(item.id)}
                        style={[
                          styles.inlineSendBtn,
                          (isSendingChannel || !draftVal.trim()) && { opacity: 0.45 },
                        ]}
                      >
                        <Text style={styles.inlineSendText}>{isSendingChannel ? "..." : "Kirim"}</Text>
                      </MotionPressable>
                    </View>
                  </>
                ) : null}
              </View>
            );
          }}
        />
      )}

      {activeTab === "routines" && (
        <FlatList
          data={routines}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={palette.accent}
            />
          }
          ListHeaderComponent={
            <Text style={styles.sectionHeader}>RUTINITAS TERJADWAL {hostShortLabel.toUpperCase()}</Text>
          }
          ListEmptyComponent={
            <MotionEntrance offsetY={8}>
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Belum ada rutinitas</Text>
                <Text style={styles.emptySub}>Buat rutinitas cron/interval di SapBot Desktop.</Text>
              </View>
            </MotionEntrance>
          }
          renderItem={({ item }) => {
            const isRunningRoutine = runningRoutineId === item.id;
            return (
              <View style={styles.routineCard}>
                <View style={styles.flexOne}>
                  <Text style={styles.cardTitle}>{item.name}</Text>
                  <Text
                    style={[
                      styles.routineMeta,
                      { color: item.enabled ? palette.emerald : palette.textMuted },
                    ]}
                  >
                    {item.cronExpression || `Setiap ${item.intervalMinutes}m`} ·{" "}
                    {item.lastStatus ?? (item.enabled ? "Aktif" : "Dijeda")}
                  </Text>
                </View>
                <MotionPressable
                  haptic="light"
                  disabled={Boolean(runningRoutineId)}
                  onPress={() => void handleRunRoutine(item.id)}
                  style={[styles.inlineSendBtn, Boolean(runningRoutineId) && { opacity: 0.45 }]}
                >
                  <Text style={styles.inlineSendText}>{isRunningRoutine ? "Berjalan..." : "Jalankan"}</Text>
                </MotionPressable>
              </View>
            );
          }}
        />
      )}

      {activeTab === "workflows" && (
        <FlatList
          data={workflows}
          keyExtractor={(item) => item.id}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={palette.accent}
            />
          }
          ListHeaderComponent={<Text style={styles.sectionHeader}>ALUR KERJA DAG MOBILE</Text>}
          ListEmptyComponent={
            <MotionEntrance offsetY={8}>
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Belum ada alur DAG</Text>
                <Text style={styles.emptySub}>Buat alur multi-agen di SapBot Desktop.</Text>
              </View>
            </MotionEntrance>
          }
          renderItem={({ item }) => {
            const isRunningWorkflow = runningWorkflowId === item.id;
            const latestRun = workflowRuns.find((run) => run.workflowId === item.id);
            const runStatusLabel =
              latestRun?.status === "running"
                ? "Berjalan"
                : latestRun?.status === "completed"
                  ? "Selesai"
                  : latestRun?.status === "failed"
                    ? "Gagal"
                    : null;
            return (
              <View style={styles.cardColumn}>
                <View style={styles.agentTopRow}>
                  <Text style={styles.cardTitle}>{item.name}</Text>
                  <Text
                    style={[
                      styles.routineMeta,
                      {
                        color:
                          latestRun?.status === "failed"
                            ? palette.danger
                            : latestRun?.status === "running"
                              ? palette.amber
                              : palette.emerald,
                      },
                    ]}
                  >
                    {item.steps.length} node{runStatusLabel ? ` · ${runStatusLabel}` : ""}
                  </Text>
                </View>
                {item.description ? <Text style={styles.cardSub}>{item.description}</Text> : null}
                <View style={styles.inlineComposer}>
                  <TextInput
                    value={workflowInputs[item.id] ?? ""}
                    onChangeText={(txt) => setWorkflowInputs((prev) => ({ ...prev, [item.id]: txt }))}
                    placeholder="Input opsional untuk alur..."
                    placeholderTextColor={palette.textSubtle}
                    style={styles.inlineInput}
                  />
                  <MotionPressable
                    haptic="light"
                    disabled={Boolean(runningWorkflowId)}
                    onPress={() => void handleRunWorkflow(item.id)}
                    style={[styles.inlineSendBtn, Boolean(runningWorkflowId) && { opacity: 0.45 }]}
                  >
                    <Text style={styles.inlineSendText}>
                      {isRunningWorkflow ? "Berjalan..." : "Jalankan"}
                    </Text>
                  </MotionPressable>
                </View>
              </View>
            );
          }}
        />
      )}

      <KeyboardSheetModal
        visible={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        header={
          <View style={styles.agentTopRow}>
            <Text style={styles.modalTitle}>Buat Bot Baru</Text>
            <Pressable
              hitSlop={10}
              accessibilityLabel="Tutup buat bot"
              onPress={() => setCreateModalOpen(false)}
            >
              <Text style={styles.closeText}>Tutup</Text>
            </Pressable>
          </View>
        }
      >
        <Text style={styles.modalLabel}>Nama</Text>
        <TextInput
          value={newName}
          onChangeText={setNewName}
          placeholder="mis. Asisten Deploy"
          placeholderTextColor={palette.textSubtle}
          style={styles.modalInput}
        />

        <Text style={styles.modalLabel}>Peran (Opsional)</Text>
        <TextInput
          value={newRole}
          onChangeText={setNewRole}
          placeholder="mis. Peninjau Kode"
          placeholderTextColor={palette.textSubtle}
          style={styles.modalInput}
        />

        {providers.length > 0 ? (
          <>
            <View
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}
            >
              <Text style={styles.modalLabel}>Provider</Text>
              <Pressable
                disabled={refreshingProviders}
                onPress={() => void handleRefreshProviders(false)}
                style={styles.pillLink}
              >
                <Text style={styles.pillLinkText}>
                  {refreshingProviders ? "Menyegarkan..." : "Segarkan Live"}
                </Text>
              </Pressable>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 6 }}
            >
              {providers.map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    setNewProviderId(p.id);
                    setNewModel(p.models[0] ?? "");
                    setModelQuery("");
                  }}
                  style={[styles.modalChip, newProviderId === p.id && styles.modalChipActive]}
                >
                  <Text style={[styles.modalChipText, newProviderId === p.id && styles.modalChipTextActive]}>
                    {p.displayName} ({p.models.length})
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </>
        ) : null}

        {selectedProvider?.models && selectedProvider.models.length > 0 ? (
          <>
            <Text style={styles.modalLabel}>
              Model ({filteredCreateModels.length}/{selectedProvider.models.length}
              {selectedProvider.modelSource === "live" ? " · Live" : ""})
            </Text>
            {selectedProvider.compatibilityNote &&
            (selectedProvider.compatibilityStatus === "broken" ||
              selectedProvider.compatibilityStatus === "unsupported") ? (
              <Text style={[styles.channelEmptyText, { color: "#F59E0B" }]}>
                ⚠ {selectedProvider.compatibilityNote}
              </Text>
            ) : null}
            <TextInput
              value={modelQuery}
              onChangeText={setModelQuery}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={`Cari model ${selectedProvider.displayName} (mis. hydrogen, 5.5, gemini)...`}
              placeholderTextColor={palette.textSubtle}
              style={styles.modalInput}
            />
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 6 }}
            >
              {filteredCreateModels.length > 0 ? (
                filteredCreateModels.map((item) => {
                  const baseText = item.label === item.id ? item.id : `${item.label} · ${item.id}`;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => setNewModel(item.id)}
                      style={[styles.modalChip, newModel === item.id && styles.modalChipActive]}
                    >
                      <Text
                        style={[styles.modalChipText, newModel === item.id && styles.modalChipTextActive]}
                      >
                        {item.isNew ? `${baseText} • Baru` : baseText}
                      </Text>
                    </Pressable>
                  );
                })
              ) : (
                <Text style={styles.channelEmptyText}>
                  Tidak ada model cocok dengan "{modelQuery.trim()}".
                </Text>
              )}
            </ScrollView>
            <TextInput
              value={newModel}
              onChangeText={setNewModel}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Atau ketik ID model khusus..."
              placeholderTextColor={palette.textSubtle}
              style={styles.modalInput}
            />
          </>
        ) : null}

        <Text style={styles.modalLabel}>Mode Izin</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {(
            [
              { id: "workspace-only", label: "Workspace Saja" },
              { id: "ask", label: "Minta Persetujuan" },
              { id: "full-access", label: "Akses Penuh (PIN)" },
            ] as const
          ).map((mode) => (
            <Pressable
              key={mode.id}
              onPress={() => {
                setNewPermissionMode(mode.id);
                setCreateError(null);
              }}
              style={[styles.modalChip, newPermissionMode === mode.id && styles.modalChipActive]}
            >
              <Text
                style={[styles.modalChipText, newPermissionMode === mode.id && styles.modalChipTextActive]}
              >
                {mode.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {newPermissionMode === "full-access" ? (
          <View style={styles.pinGateCard}>
            <Text style={styles.pinGateTitle}>PIN Admin Remote {hostShortLabel} Diperlukan</Text>
            {adminPinConfigured === false ? (
              <Text style={styles.pinGateWarn}>
                {isVpsHost
                  ? "PIN Admin Remote belum diatur di Host VPS. Atur di tab Pengaturan → PIN Admin Remote (VPS)."
                  : "PIN Admin Remote belum diatur di Host Mac. Atur di SapBot Desktop → Pengaturan → Tautkan Ponsel."}
              </Text>
            ) : (
              <TextInput
                value={newAdminPin}
                onChangeText={setNewAdminPin}
                secureTextEntry
                keyboardType="default"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder="Masukkan PIN Admin Remote"
                placeholderTextColor={palette.textSubtle}
                style={styles.modalInput}
              />
            )}
          </View>
        ) : null}

        {createError ? <Text style={styles.errorText}>{createError}</Text> : null}

        <Pressable
          disabled={
            creatingBot ||
            !newName.trim() ||
            (newPermissionMode === "full-access" && adminPinConfigured === false)
          }
          onPress={() => void handleCreateBot()}
          style={[
            styles.createSubmitBtn,
            (creatingBot ||
              !newName.trim() ||
              (newPermissionMode === "full-access" && adminPinConfigured === false)) && { opacity: 0.45 },
          ]}
        >
          <Text style={styles.createSubmitText}>{creatingBot ? "Membuat..." : "Buat Bot"}</Text>
        </Pressable>
      </KeyboardSheetModal>

      <KeyboardSheetModal
        visible={createChannelModalOpen}
        onClose={() => setCreateChannelModalOpen(false)}
        header={
          <View style={styles.agentTopRow}>
            <Text style={styles.modalTitle}>Buat Kanal Grup Baru</Text>
            <Pressable
              hitSlop={10}
              accessibilityLabel="Tutup buat kanal"
              onPress={() => setCreateChannelModalOpen(false)}
            >
              <Text style={styles.closeText}>Tutup</Text>
            </Pressable>
          </View>
        }
      >
        <Text style={styles.modalLabel}>Nama Kanal</Text>
        <TextInput
          value={newChannelName}
          onChangeText={setNewChannelName}
          placeholder="mis. tim-rilis"
          placeholderTextColor={palette.textSubtle}
          style={styles.modalInput}
        />

        <Text style={styles.modalLabel}>Topik (Opsional)</Text>
        <TextInput
          value={newChannelTopic}
          onChangeText={setNewChannelTopic}
          placeholder="mis. Koordinasi deploy dan review"
          placeholderTextColor={palette.textSubtle}
          style={styles.modalInput}
        />

        {agents.length > 0 ? (
          <>
            <Text style={styles.modalLabel}>Anggota Bot ({newChannelMembers.length} dipilih)</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {agents.map((a) => {
                const active = newChannelMembers.includes(a.id);
                return (
                  <Pressable
                    key={a.id}
                    onPress={() => toggleChannelMember(a.id)}
                    style={[styles.modalChip, active && styles.modalChipActive]}
                  >
                    <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>{a.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}

        {createChannelError ? <Text style={styles.errorText}>{createChannelError}</Text> : null}

        <Pressable
          disabled={creatingChannel || !newChannelName.trim()}
          onPress={() => void handleCreateChannel()}
          style={[styles.createSubmitBtn, (creatingChannel || !newChannelName.trim()) && { opacity: 0.45 }]}
        >
          <Text style={styles.createSubmitText}>{creatingChannel ? "Membuat..." : "Buat Kanal"}</Text>
        </Pressable>
      </KeyboardSheetModal>

      <KeyboardSheetModal
        visible={Boolean(pendingAutomationPinAction)}
        onClose={() => {
          setPendingAutomationPinAction(null);
          setAutomationAdminPin("");
          setAutomationPinError(null);
        }}
        header={
          <View style={styles.agentTopRow}>
            <Text style={styles.modalTitle}>PIN Admin Remote Diperlukan</Text>
            <Pressable
              hitSlop={10}
              accessibilityLabel="Tutup prompt PIN"
              onPress={() => {
                setPendingAutomationPinAction(null);
                setAutomationAdminPin("");
                setAutomationPinError(null);
              }}
            >
              <Text style={styles.closeText}>Tutup</Text>
            </Pressable>
          </View>
        }
      >
        <Text style={styles.cardSub}>
          Masukkan PIN Admin Remote {hostShortLabel} untuk menjalankan{" "}
          {pendingAutomationPinAction?.kind === "routine" ? "rutinitas" : "alur DAG"} &quot;
          {pendingAutomationPinAction?.label ?? ""}&quot;.
        </Text>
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
          placeholder="PIN Admin Remote (4–32 karakter)"
          placeholderTextColor={palette.textSubtle}
          onSubmitEditing={() => void handleSubmitAutomationPin()}
          style={styles.modalInput}
        />
        {automationPinError ? <Text style={styles.errorText}>{automationPinError}</Text> : null}
        <Pressable
          disabled={Boolean(runningRoutineId || runningWorkflowId) || !automationAdminPin.trim()}
          onPress={() => void handleSubmitAutomationPin()}
          style={[
            styles.createSubmitBtn,
            (Boolean(runningRoutineId || runningWorkflowId) || !automationAdminPin.trim()) && {
              opacity: 0.45,
            },
          ]}
        >
          <Text style={styles.createSubmitText}>
            {runningRoutineId || runningWorkflowId ? "Menjalankan..." : "Verifikasi & Jalankan"}
          </Text>
        </Pressable>
      </KeyboardSheetModal>
    </HorizonShell>
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    center: { flex: 1, alignItems: "center", justifyContent: "center" },
    flexOne: { flex: 1, minWidth: 0 },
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
    errorText: { color: palette.danger, fontSize: 12, flex: 1 },
    pillLink: {
      backgroundColor: palette.surfaceActive,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    pillLinkText: { color: palette.text, fontSize: 11, fontWeight: "600" },
    listContent: { gap: 10, paddingBottom: 12 },
    headerSections: { gap: 12, marginBottom: 4 },
    perfCard: {
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 16,
      padding: 14,
      gap: 8,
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
    sectionRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      marginTop: 2,
    },
    sectionHeader: {
      color: palette.textSubtle,
      fontSize: 10,
      fontWeight: "600",
      letterSpacing: 0.9,
      flexShrink: 1,
    },
    newBotPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 5,
      flexShrink: 0,
    },
    newBotPillText: {
      color: palette.text,
      fontSize: 11,
      fontWeight: "600",
    },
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
    agentTopRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
    },
    cardTitle: { color: palette.text, fontSize: 13.5, fontWeight: "600", flexShrink: 1 },
    cardSub: { color: palette.textMuted, fontSize: 11.5 },
    statusTag: { fontSize: 10.5, fontWeight: "600", flexShrink: 0 },
    cardColumn: {
      gap: 10,
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
    },
    channelHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    channelFeedScroll: {
      maxHeight: 260,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 10,
    },
    channelFeed: {
      gap: 6,
      padding: 10,
    },
    channelLoadMoreBtn: {
      alignSelf: "center",
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 10,
      paddingVertical: 4,
      marginBottom: 4,
    },
    channelLoadMoreText: { color: palette.accentSoft, fontSize: 11, fontWeight: "600" },
    channelMsgRow: { gap: 2 },
    channelMsgSender: { color: palette.accentSoft, fontSize: 11, fontWeight: "700" },
    channelMsgText: { color: palette.textSecondary, fontSize: 12.5, lineHeight: 17 },
    channelAttachWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
    channelAttachChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 7,
      paddingVertical: 3,
      maxWidth: "100%",
    },
    channelAttachText: { color: palette.textSecondary, fontSize: 10.5, flexShrink: 1 },
    channelEmptyText: { color: palette.textSubtle, fontSize: 12, fontStyle: "italic" },
    inlineComposer: { flexDirection: "row", gap: 8 },
    inlineInput: {
      flex: 1,
      minWidth: 0,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 14,
      paddingVertical: 8,
      color: palette.text,
      fontSize: 12.5,
    },
    inlineSendBtn: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 99,
      paddingHorizontal: 14,
      paddingVertical: 8,
      justifyContent: "center",
    },
    inlineSendText: { color: palette.dockActiveFg, fontWeight: "700", fontSize: 12 },
    routineCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      backgroundColor: isLight ? "#FFFFFF" : "#141518",
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
    },
    routineMeta: { fontSize: 11, marginTop: 2 },
    emptyBox: { padding: 32, alignItems: "center", gap: 6 },
    emptyTitle: { color: palette.text, fontSize: 15, fontWeight: "600" },
    emptySub: { color: palette.textSubtle, fontSize: 12.5, textAlign: "center" },
    modalBackdrop: {
      flex: 1,
      backgroundColor: isLight ? "rgba(15, 16, 19, 0.45)" : "rgba(5, 6, 10, 0.85)",
      justifyContent: "flex-end",
    },
    modalSheet: {
      backgroundColor: palette.card,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderTopWidth: 1,
      borderColor: palette.borderStrong,
      padding: 18,
      gap: 10,
    },
    handleWrap: { alignItems: "center", paddingBottom: 2 },
    handlePill: { width: 38, height: 4, borderRadius: 99, backgroundColor: palette.borderStrong },
    modalTitle: { color: palette.text, fontSize: 15.5, fontWeight: "700" },
    closeText: { color: palette.accentSoft, fontSize: 13, fontWeight: "600" },
    modalLabel: {
      color: palette.textMuted,
      fontSize: 10.5,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    modalInput: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      color: palette.text,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13.5,
    },
    modalChip: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    modalChipActive: { borderColor: palette.sky, backgroundColor: palette.surfaceActive },
    modalChipText: { color: palette.textMuted, fontSize: 12, fontWeight: "600" },
    modalChipTextActive: { color: palette.text },
    pinGateCard: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.amber,
      backgroundColor: palette.surface,
      padding: 12,
      gap: 8,
    },
    pinGateTitle: { color: palette.amber, fontSize: 12.5, fontWeight: "700" },
    pinGateWarn: { color: palette.danger, fontSize: 11.5, lineHeight: 16 },
    createSubmitBtn: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 99,
      paddingVertical: 13,
      alignItems: "center",
      marginTop: 4,
    },
    createSubmitText: { color: palette.dockActiveFg, fontSize: 14, fontWeight: "700" },
  });
}
