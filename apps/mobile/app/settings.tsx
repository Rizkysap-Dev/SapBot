import type {
  AuthDeviceSession,
  BotShape,
  PersonalSettings,
  ProviderAvailability,
  ServerSettings,
  SystemMetrics,
  UsageSummary,
} from "@sapbot/contracts";
import { formatModelDisplayName } from "@sapbot/contracts";
import { Redirect, router, Stack } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useAppPinLock } from "../src/components/AppPinLockGate";
import { MobileBotAvatar } from "../src/components/MobileBotAvatar";
import { MobileIcon } from "../src/components/MobileIcons";
import { MotionEntrance, MotionPressable, triggerHaptic } from "../src/components/MobileMotion";
import { HorizonShell } from "../src/components/MobileShell";
import { SpectralHorizonMobile } from "../src/components/SpectralHorizonMobile";
import { useHost } from "../src/context/HostContext";
import { type AppLanguage, type SapBotMobileStrings, useI18n } from "../src/i18n";
import { getPairedHostKey, normalizeRouteUrl } from "../src/pairing";
import { probeServerRoute, type RouteProbeResult, selectBestServerRoute } from "../src/routes";
import { disableAppPin, type PinLockErrorCode, setAppPin, verifyAppPin } from "../src/security/pinLock";
import {
  getMobileThemePreference,
  type HorizonPalette,
  MOBILE_ACCENT_HEX,
  type MobileThemePreference,
  setMobileThemePreference,
  useHorizonPalette,
} from "../src/theme";

const SETTINGS_BOT_SHAPES: Array<{ id: BotShape; label: string }> = [
  { id: "bulat", label: "Bulat*" },
  { id: "squircle", label: "Squircle" },
  { id: "heksagon", label: "Heksa" },
  { id: "awan", label: "Awan" },
  { id: "antena", label: "Antena" },
];

const SETTINGS_COLOR_SWATCHES = [
  "#F8FAFC",
  "#33394F",
  "#3B9EFF",
  "#FF4D8D",
  "#2CE58B",
  "#FF9829",
  "#A67BFF",
  "#29E0D4",
  "#FACC15",
  "#FF5468",
];

function HorizonSwitch({
  value,
  onPress,
  palette,
  accessibilityLabel,
}: {
  value: boolean;
  onPress: () => void;
  palette: HorizonPalette;
  accessibilityLabel?: string;
}) {
  const isLight = palette.mode === "light";
  const offTrack = isLight ? "#CBD5E1" : "#25293E";
  const reduced = useReducedMotion();
  const knobX = useSharedValue(value ? 20 : 0);

  useEffect(() => {
    const target = value ? 20 : 0;
    if (reduced) {
      knobX.value = target;
    } else {
      knobX.value = withTiming(target, { duration: 180, easing: Easing.out(Easing.cubic) });
    }
  }, [knobX, reduced, value]);

  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: knobX.value }],
  }));

  return (
    <MotionPressable
      onPress={onPress}
      haptic="selection"
      hitSlop={10}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value }}
      style={{
        width: 42,
        height: 22,
        borderRadius: 99,
        padding: 3,
        justifyContent: "center",
        alignItems: "flex-start",
        backgroundColor: value ? palette.emerald : offTrack,
      }}
    >
      <Animated.View
        style={[
          {
            width: 16,
            height: 16,
            borderRadius: 99,
            backgroundColor: "#FFFFFF",
          },
          knobStyle,
        ]}
      />
    </MotionPressable>
  );
}

function confirmUnpairAction(
  hostName: string,
  strings: SapBotMobileStrings,
  t: (key: "settingsUnpairConfirmMsg", params: { hostName: string }) => string,
  onConfirm: () => void,
): void {
  const title = strings.settingsUnpairConfirmTitle;
  const message = t("settingsUnpairConfirmMsg", { hostName });
  if (Platform.OS === "web") {
    const g = globalThis as { confirm?: (msg: string) => boolean };
    if (typeof g.confirm === "function") {
      if (g.confirm(`${title}\n\n${message}`)) {
        onConfirm();
      }
      return;
    }
  }
  Alert.alert(title, message, [
    { text: strings.cancel, style: "cancel" },
    { text: strings.settingsUnpairConfirmAction, style: "destructive", onPress: onConfirm },
  ]);
}

export default function SettingsScreen() {
  const palette = useHorizonPalette();
  const { language, setLanguage, strings, t } = useI18n();
  const styles = useMemo(() => createSettingsStyles(palette), [palette]);
  const {
    booting,
    host,
    hosts,
    hostPlatform,
    client,
    agents,
    refreshAgents,
    connectionState,
    lastRouteSwitchNote,
    remoteDesktopAdminPin,
    setRemoteDesktopAdminPin,
    switchHost,
    removeHost,
    updateHostRoutes,
    unpair,
  } = useHost();
  const { pinEnabled, refreshPinStatus, lockNow } = useAppPinLock();
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const [serverSettings, setServerSettings] = useState<ServerSettings | null>(null);
  const [personalSettings, setPersonalSettings] = useState<PersonalSettings | null>(null);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [policyNotice, setPolicyNotice] = useState<string | null>(null);
  const [botStyleNotice, setBotStyleNotice] = useState<string | null>(null);

  const [primaryUrlDraft, setPrimaryUrlDraft] = useState(() => host?.url ?? "");
  const [fallbackDraft, setFallbackDraft] = useState(() => (host?.fallbackUrls ?? []).join(", "));
  const [routeProbes, setRouteProbes] = useState<RouteProbeResult[]>([]);
  const [testingRoutes, setTestingRoutes] = useState(false);
  const [routeNotice, setRouteNotice] = useState<string | null>(null);

  const [authDevices, setAuthDevices] = useState<AuthDeviceSession[]>([]);
  const [requireDeviceApproval, setRequireDeviceApproval] = useState(false);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [devicesNotice, setDevicesNotice] = useState<string | null>(null);
  const [deviceActionId, setDeviceActionId] = useState<string | null>(null);
  const [policyAdminPin, setPolicyAdminPin] = useState("");
  const [showPolicyPinPrompt, setShowPolicyPinPrompt] = useState(false);
  const [pendingApprovalPolicyValue, setPendingApprovalPolicyValue] = useState<boolean | null>(null);
  const [showRdEnablePinPrompt, setShowRdEnablePinPrompt] = useState(false);
  const [rdEnablePin, setRdEnablePin] = useState("");
  const [rdEnableBusy, setRdEnableBusy] = useState(false);
  const [showRdApprovalPinPrompt, setShowRdApprovalPinPrompt] = useState(false);
  const [rdApprovalPin, setRdApprovalPin] = useState("");
  const [pendingRdApprovalValue, setPendingRdApprovalValue] = useState<boolean | null>(null);
  const [rdApprovalBusy, setRdApprovalBusy] = useState(false);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [providerDraft, setProviderDraft] = useState("");
  const [modelDraft, setModelDraft] = useState("");
  const [modelQuery, setModelQuery] = useState("");
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [promptDraft, setPromptDraft] = useState("");
  const [savingAgentConfig, setSavingAgentConfig] = useState(false);
  const [showAgentPinPrompt, setShowAgentPinPrompt] = useState(false);
  const [agentAdminPin, setAgentAdminPin] = useState("");

  const [currentAppPin, setCurrentAppPin] = useState("");
  const [newAppPin, setNewAppPin] = useState("");
  const [confirmAppPin, setConfirmAppPin] = useState("");
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinEditorOpen, setPinEditorOpen] = useState(false);
  const [remoteAdminPinOpen, setRemoteAdminPinOpen] = useState(false);
  const [remoteCurrentAdminPin, setRemoteCurrentAdminPin] = useState("");
  const [remoteNewAdminPin, setRemoteNewAdminPin] = useState("");
  const [remoteOwnerPassword, setRemoteOwnerPassword] = useState("");
  const [remoteAdminPinBusy, setRemoteAdminPinBusy] = useState(false);
  const [remoteAdminPinNotice, setRemoteAdminPinNotice] = useState<string | null>(null);
  const [unpairing, setUnpairing] = useState(false);
  const [themePref, setThemePref] = useState<MobileThemePreference>(() => getMobileThemePreference());

  const targetAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? agents[0] ?? null,
    [agents, selectedAgentId],
  );

  useEffect(() => {
    setPrimaryUrlDraft(host?.url ?? "");
  }, [host?.url]);

  useEffect(() => {
    setFallbackDraft((host?.fallbackUrls ?? []).join(", "));
  }, [host?.fallbackUrls]);

  useEffect(() => {
    setProviderDraft(targetAgent?.providerId ?? "");
    setModelDraft(targetAgent?.model ?? "");
    setModelQuery("");
    setPromptDraft(targetAgent?.systemPrompt ?? "");
    setShowAgentPinPrompt(false);
    setAgentAdminPin("");
  }, [targetAgent?.id, targetAgent?.providerId, targetAgent?.model, targetAgent?.systemPrompt]);

  const loadAll = useCallback(async () => {
    if (!client) return;
    const activeClient = client;
    const results = await Promise.allSettled([
      activeClient.getSystemMetrics(),
      activeClient.getUsageSummary(30),
      activeClient.getServerSettings(),
      activeClient.getPersonalSettings(),
      activeClient.getAdminPinStatus(),
      activeClient.listProviders(true),
    ]);
    if (activeClient !== client) return;
    const [mRes, uRes, srvRes, perRes, pinRes, provRes] = results;
    if (mRes.status === "fulfilled") setMetrics(mRes.value);
    if (uRes.status === "fulfilled") setUsage(uRes.value);
    if (srvRes.status === "fulfilled") setServerSettings(srvRes.value);
    if (perRes.status === "fulfilled") setPersonalSettings(perRes.value);
    if (pinRes.status === "fulfilled") setAdminPinConfigured(pinRes.value.configured);
    if (provRes.status === "fulfilled") setProviders(provRes.value);

    const firstRejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (firstRejected) {
      const reason = firstRejected.reason;
      setLoadError(reason instanceof Error ? reason.message : strings.settingsPartialLoadError);
    } else {
      setLoadError(null);
    }

    try {
      const devData = await activeClient.listAuthDevices();
      if (activeClient !== client) return;
      setAuthDevices(devData.devices);
      setRequireDeviceApproval(devData.requireApproval);
      setDevicesLoaded(true);
    } catch {
      if (activeClient !== client) return;
      setDevicesLoaded(true);
    }
  }, [client, strings.settingsPartialLoadError]);

  useEffect(() => {
    setMetrics(null);
    setUsage(null);
    setServerSettings(null);
    setPersonalSettings(null);
    setProviders([]);
    setAdminPinConfigured(null);
    setAuthDevices([]);
    setDevicesLoaded(false);
    setRouteProbes([]);
    setLoadError(null);
    setPolicyNotice(null);
    setBotStyleNotice(null);
    setDevicesNotice(null);
    setRemoteAdminPinNotice(null);
    void loadAll();
  }, [loadAll]);

  if (booting) {
    return (
      <HorizonShell activeDock="settings" hideDock>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={palette.accent} size="large" />
        </View>
      </HorizonShell>
    );
  }

  if (!host) {
    return <Redirect href="/" />;
  }

  const isVpsHost = host.mode === "vps" || hostPlatform === "linux";
  const activeHostKey = getPairedHostKey(host);

  const activeShape: BotShape = targetAgent?.avatarShape ?? personalSettings?.defaultBotShape ?? "bulat";
  const activeBotColor =
    targetAgent?.chatColor || MOBILE_ACCENT_HEX[targetAgent?.accent ?? "sky"] || "#3B9EFF";
  const effectiveProviderId = providerDraft || targetAgent?.providerId || "";
  const targetProvider = targetAgent ? (providers.find((p) => p.id === effectiveProviderId) ?? null) : null;
  const filteredTargetModels = (() => {
    const rawModels = targetProvider?.models ?? [];
    const items = rawModels.map((id) => ({
      id,
      label: formatModelDisplayName(
        targetProvider?.id ?? effectiveProviderId,
        id,
        rawModels,
        targetProvider?.modelLabels,
      ),
    }));
    const q = modelQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.id.toLowerCase().includes(q) || item.label.toLowerCase().includes(q));
  })();

  const handleRefreshProviders = async () => {
    if (!client || refreshingProviders) return;
    setBotStyleNotice(null);
    setRefreshingProviders(true);
    try {
      const fresh = await client.listProviders(true);
      if (fresh.length > 0) {
        setProviders(fresh);
        const match = fresh.find((p) => p.id === effectiveProviderId);
        if (match) {
          setBotStyleNotice(
            `${match.displayName}: ${match.models.length} model (${match.modelSource === "live" ? strings.settingsProviderLiveTag : strings.settingsProviderCatalogTag}).`,
          );
        }
      }
    } catch (err) {
      setBotStyleNotice(err instanceof Error ? err.message : strings.settingsRefreshModelsFailed);
    } finally {
      setRefreshingProviders(false);
    }
  };

  const handleUnpair = async () => {
    if (unpairing) return;
    setUnpairing(true);
    try {
      await unpair();
      router.replace("/");
    } finally {
      setUnpairing(false);
    }
  };

  const formatPinCheckError = (check: {
    error: string;
    errorCode?: PinLockErrorCode;
    retryAfterSeconds?: number;
  }): string => {
    switch (check.errorCode) {
      case "pin_locked":
        return t("pinLockedError", { seconds: check.retryAfterSeconds ?? 5 });
      case "pin_empty":
        return strings.pinEmptyError;
      case "pin_wrong_locked":
        return t("pinWrongLockedError", { seconds: check.retryAfterSeconds ?? 5 });
      case "pin_wrong":
        return strings.pinWrongError;
      default:
        return check.error;
    }
  };

  const handleSaveAppPin = async () => {
    setPinNotice(null);
    const nextPin = newAppPin.trim();
    if (nextPin.length < 4 || nextPin.length > 12) {
      setPinNotice(strings.settingsAppPinLengthError);
      return;
    }
    if (nextPin !== confirmAppPin.trim()) {
      setPinNotice(strings.settingsAppPinMismatchError);
      return;
    }
    setPinBusy(true);
    try {
      if (pinEnabled) {
        const check = await verifyAppPin(currentAppPin);
        if (!check.ok) {
          setPinNotice(formatPinCheckError(check));
          return;
        }
      }
      await setAppPin(nextPin);
      await refreshPinStatus();
      setCurrentAppPin("");
      setNewAppPin("");
      setConfirmAppPin("");
      setPinNotice(pinEnabled ? strings.settingsAppPinUpdated : strings.settingsAppPinEnabled);
      triggerHaptic("success");
    } catch (err) {
      setPinNotice(err instanceof Error ? err.message : strings.settingsAppPinSaveFailed);
      triggerHaptic("error");
    } finally {
      setPinBusy(false);
    }
  };

  const handleDisableAppPin = async () => {
    if (!pinEnabled) return;
    setPinNotice(null);
    setPinBusy(true);
    try {
      const check = await verifyAppPin(currentAppPin);
      if (!check.ok) {
        setPinNotice(formatPinCheckError(check));
        triggerHaptic("error");
        return;
      }
      await disableAppPin();
      await refreshPinStatus();
      setCurrentAppPin("");
      setNewAppPin("");
      setConfirmAppPin("");
      setPinEditorOpen(false);
      setPinNotice(strings.settingsAppPinDisabled);
      triggerHaptic("warning");
    } catch (err) {
      setPinNotice(err instanceof Error ? err.message : strings.settingsAppPinDisableFailed);
    } finally {
      setPinBusy(false);
    }
  };

  const handleSaveRemoteAdminPin = async () => {
    if (!client) return;
    setRemoteAdminPinNotice(null);
    const nextPin = remoteNewAdminPin.trim();
    if (nextPin.length < 4 || nextPin.length > 32) {
      setRemoteAdminPinNotice(strings.settingsRemotePinLengthError);
      return;
    }
    if (adminPinConfigured && !remoteCurrentAdminPin.trim()) {
      setRemoteAdminPinNotice(strings.settingsRemotePinNeedCurrentUpdate);
      return;
    }
    setRemoteAdminPinBusy(true);
    const wasConfigured = Boolean(adminPinConfigured);
    const hostLabel = isVpsHost ? "VPS" : "Mac";
    try {
      const res = await client.setAdminPin({
        pin: nextPin,
        currentPin: adminPinConfigured ? remoteCurrentAdminPin.trim() : undefined,
        ownerPassword: !adminPinConfigured && remoteOwnerPassword ? remoteOwnerPassword : undefined,
      });
      setAdminPinConfigured(res.configured);
      setRemoteDesktopAdminPin(nextPin);
      setRemoteCurrentAdminPin("");
      setRemoteNewAdminPin("");
      setRemoteOwnerPassword("");
      setRemoteAdminPinOpen(false);
      setRemoteAdminPinNotice(
        wasConfigured
          ? t("settingsRemotePinUpdated", { host: hostLabel })
          : t("settingsRemotePinEnabled", { host: hostLabel }),
      );
      triggerHaptic("success");
    } catch (err) {
      setRemoteAdminPinNotice(err instanceof Error ? err.message : strings.settingsRemotePinSaveFailed);
      triggerHaptic("error");
    } finally {
      setRemoteAdminPinBusy(false);
    }
  };

  const handleClearRemoteAdminPin = async () => {
    if (!client || !adminPinConfigured) return;
    setRemoteAdminPinNotice(null);
    if (!remoteCurrentAdminPin.trim()) {
      setRemoteAdminPinNotice(strings.settingsRemotePinNeedCurrentClear);
      return;
    }
    setRemoteAdminPinBusy(true);
    const hostLabel = isVpsHost ? "VPS" : "Mac";
    try {
      const res = await client.clearAdminPin(remoteCurrentAdminPin.trim());
      setAdminPinConfigured(res.configured);
      setRemoteDesktopAdminPin("");
      setRemoteCurrentAdminPin("");
      setRemoteNewAdminPin("");
      setRemoteOwnerPassword("");
      setRemoteAdminPinOpen(false);
      setRemoteAdminPinNotice(t("settingsRemotePinCleared", { host: hostLabel }));
      triggerHaptic("warning");
    } catch (err) {
      setRemoteAdminPinNotice(err instanceof Error ? err.message : strings.settingsRemotePinClearFailed);
      triggerHaptic("error");
    } finally {
      setRemoteAdminPinBusy(false);
    }
  };

  const handleToggleRemoteDesktop = async (nextValue: boolean, suppliedPin?: string) => {
    if (!client || !serverSettings) return;
    setPolicyNotice(null);
    if (!nextValue) {
      const prev = serverSettings;
      setServerSettings({ ...serverSettings, remoteDesktopEnabled: false });
      try {
        const updated = await client.updateServerSettings({ remoteDesktopEnabled: false });
        setServerSettings(updated);
        setShowRdEnablePinPrompt(false);
        setRdEnablePin("");
        setPolicyNotice(strings.settingsRdDisabledNotice);
        triggerHaptic("warning");
      } catch (err) {
        setServerSettings(prev);
        setPolicyNotice(err instanceof Error ? err.message : strings.settingsRdDisableFailed);
        triggerHaptic("error");
      }
      return;
    }

    const effectivePin = (suppliedPin ?? remoteDesktopAdminPin).trim();
    if (!effectivePin) {
      setShowRdEnablePinPrompt(true);
      setPolicyNotice(strings.settingsRdNeedPinNotice);
      return;
    }

    setRdEnableBusy(true);
    try {
      const updated = await client.updateServerSettings({ remoteDesktopEnabled: true }, effectivePin);
      setServerSettings(updated);
      setRemoteDesktopAdminPin(effectivePin);
      setShowRdEnablePinPrompt(false);
      setRdEnablePin("");
      setPolicyNotice(strings.settingsRdEnabledNotice);
      triggerHaptic("success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : strings.settingsRdEnableFailed;
      setShowRdEnablePinPrompt(true);
      setPolicyNotice(msg);
      triggerHaptic("error");
    } finally {
      setRdEnableBusy(false);
    }
  };

  const handleToggleRemoteControlApproval = async (nextValue: boolean, suppliedPin?: string) => {
    if (!client || !serverSettings) return;
    setPolicyNotice(null);
    const effectivePin = (suppliedPin ?? remoteDesktopAdminPin).trim();
    if (!effectivePin) {
      setPendingRdApprovalValue(nextValue);
      setShowRdApprovalPinPrompt(true);
      setPolicyNotice(strings.settingsApprovalNeedPinNotice);
      return;
    }

    setRdApprovalBusy(true);
    try {
      const updated = await client.updateServerSettings(
        { remoteControlRequireApproval: nextValue },
        effectivePin,
      );
      setServerSettings(updated);
      setRemoteDesktopAdminPin(effectivePin);
      setShowRdApprovalPinPrompt(false);
      setRdApprovalPin("");
      setPendingRdApprovalValue(null);
      setPolicyNotice(
        nextValue ? strings.settingsApprovalRequiredNotice : strings.settingsApprovalDirectNotice,
      );
      triggerHaptic("selection");
    } catch (err) {
      const msg = err instanceof Error ? err.message : strings.settingsApprovalFailed;
      setPendingRdApprovalValue(nextValue);
      setShowRdApprovalPinPrompt(true);
      setPolicyNotice(msg);
      triggerHaptic("error");
    } finally {
      setRdApprovalBusy(false);
    }
  };

  const handleSelectBotShape = async (shape: BotShape) => {
    if (!client) return;
    setBotStyleNotice(null);
    try {
      const updated = await client.updatePersonalSettings({ defaultBotShape: shape });
      setPersonalSettings(updated);
      if (targetAgent) {
        await client.updateAgent(targetAgent.id, { avatarShape: shape });
        await refreshAgents();
        setBotStyleNotice(t("settingsShapeUpdatedAgent", { name: targetAgent.name, shape }));
      } else {
        setBotStyleNotice(t("settingsShapeUpdatedDefault", { shape }));
      }
    } catch (err) {
      setBotStyleNotice(err instanceof Error ? err.message : strings.settingsShapeUpdateFailed);
    }
  };

  const handleSelectBotColor = async (hex: string) => {
    if (!client) return;
    setBotStyleNotice(null);
    if (!targetAgent) {
      setBotStyleNotice(strings.settingsSelectAgentFirstForColor);
      return;
    }
    try {
      await client.updateAgent(targetAgent.id, { chatColor: hex });
      await refreshAgents();
      setBotStyleNotice(t("settingsColorUpdated", { name: targetAgent.name }));
    } catch (err) {
      setBotStyleNotice(err instanceof Error ? err.message : strings.settingsColorUpdateFailed);
    }
  };

  const handleSaveAgentConfig = async (pinOverride?: string) => {
    if (!client || !targetAgent) return;
    const isFullAccessPromptEdit =
      targetAgent.permissionMode === "full-access" && promptDraft !== targetAgent.systemPrompt;
    const isPrivilegedProviderSwitch =
      Boolean(providerDraft) &&
      providerDraft !== targetAgent.providerId &&
      (providerDraft === "custom-acp" ||
        providerDraft.startsWith("custom:") ||
        providerDraft.startsWith("acp:"));
    const pinToUse = pinOverride?.trim() || agentAdminPin.trim() || remoteDesktopAdminPin.trim() || undefined;

    if ((isFullAccessPromptEdit || isPrivilegedProviderSwitch) && adminPinConfigured === true && !pinToUse) {
      setShowAgentPinPrompt(true);
      setBotStyleNotice(
        isFullAccessPromptEdit
          ? strings.settingsFullAccessPromptNeedPin
          : strings.settingsPrivilegedProviderNeedPin,
      );
      triggerHaptic("warning");
      return;
    }

    setSavingAgentConfig(true);
    setBotStyleNotice(null);
    try {
      await client.updateAgent(
        targetAgent.id,
        {
          ...(providerDraft ? { providerId: providerDraft } : {}),
          model: modelDraft.trim(),
          systemPrompt: promptDraft,
        },
        pinToUse,
      );
      if (pinToUse) {
        setRemoteDesktopAdminPin(pinToUse);
      }
      setShowAgentPinPrompt(false);
      setAgentAdminPin("");
      await refreshAgents();
      setBotStyleNotice(t("settingsAgentConfigSaved", { name: targetAgent.name }));
      triggerHaptic("success");
    } catch (err) {
      const message = err instanceof Error ? err.message : strings.settingsAgentConfigFailed;
      if (message.toLowerCase().includes("admin pin") || message.includes("HTTP 403")) {
        setShowAgentPinPrompt(true);
        setBotStyleNotice(strings.settingsAgentPinRequired403);
      } else {
        setBotStyleNotice(message);
      }
      triggerHaptic("error");
    } finally {
      setSavingAgentConfig(false);
    }
  };

  const handleSetRouteMode = async (mode: "auto" | "pinned") => {
    setRouteNotice(null);
    await updateHostRoutes({ routeMode: mode });
    setRouteNotice(mode === "auto" ? strings.settingsRouteAutoNotice : strings.settingsRoutePinnedNotice);
    triggerHaptic("selection");
  };

  const normalizeDraftUrl = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//iu.test(trimmed)) return normalizeRouteUrl(trimmed);
    const isLocalLike =
      /^(localhost|127\.0\.0\.1|10\.|192\.168\.|100\.|172\.(1[6-9]|2\d|3[01])\.)/iu.test(trimmed) ||
      /:\d+($|\/)/u.test(trimmed);
    return normalizeRouteUrl(`${isLocalLike ? "http" : "https"}://${trimmed}`);
  };

  const getIosCleartextRouteWarning = (rawUrl: string): string | null => {
    if (Platform.OS !== "ios") return null;
    const normalized = normalizeDraftUrl(rawUrl);
    if (!normalized?.toLowerCase().startsWith("http://")) return null;
    try {
      const parsed = new URL(normalized);
      const hostName = parsed.hostname.toLowerCase();
      const isRfc1918OrLocal =
        hostName === "localhost" ||
        hostName.endsWith(".local") ||
        /^127\./.test(hostName) ||
        /^10\./.test(hostName) ||
        /^192\.168\./.test(hostName) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(hostName);
      if (isRfc1918OrLocal) return null;
      return strings.pairIosAtsWarning;
    } catch {
      return null;
    }
  };

  const routeIosAtsWarning = useMemo(() => {
    const candidates = [primaryUrlDraft, ...fallbackDraft.split(/[\s,\n]+/).filter(Boolean)];
    for (const candidate of candidates) {
      const warn = getIosCleartextRouteWarning(candidate);
      if (warn) return warn;
    }
    return null;
  }, [primaryUrlDraft, fallbackDraft]);

  const handleSaveAndTestRoutes = async () => {
    if (testingRoutes) return;
    const normalizedPrimary = normalizeDraftUrl(primaryUrlDraft);
    if (!normalizedPrimary) {
      setRouteNotice(strings.settingsInvalidPrimaryUrl);
      triggerHaptic("error");
      return;
    }
    setTestingRoutes(true);
    setRouteNotice(null);
    try {
      const parsedFallbacks = fallbackDraft
        .split(/[\s,\n]+/)
        .map((item) => normalizeDraftUrl(item))
        .filter((item): item is string => Boolean(item));

      if (parsedFallbacks.length === 0) {
        const probe = await probeServerRoute(normalizedPrimary, {
          expectedEnvironmentId: host.environmentId,
        });
        setRouteProbes([probe]);
        if (!probe.ok) {
          const atsWarn = getIosCleartextRouteWarning(normalizedPrimary);
          const base = t("settingsRoutePrimaryFailed", { error: probe.error ?? "Offline" });
          setRouteNotice(`${base}${atsWarn ? ` ${atsWarn}` : ""}`);
          triggerHaptic("error");
          return;
        }
        const updated = await updateHostRoutes({ url: normalizedPrimary, fallbackUrls: [] });
        if (updated) setPrimaryUrlDraft(updated.url);
        setRouteNotice(t("settingsRoutePrimaryOk", { latencyMs: probe.latencyMs ?? 0 }));
      } else {
        const res = await selectBestServerRoute({
          currentUrl: normalizedPrimary,
          fallbackUrls: parsedFallbacks,
          expectedEnvironmentId: host.environmentId,
          routeMode: host.routeMode ?? "auto",
        });
        setRouteProbes(res.probes);
        if (!res.selectedUrl) {
          setRouteNotice(strings.settingsAllRoutesFailed);
          triggerHaptic("error");
          return;
        }
        const nextFallbacks =
          res.selectedUrl === normalizedPrimary
            ? parsedFallbacks
            : [normalizedPrimary, ...parsedFallbacks].filter((item) => item !== res.selectedUrl);
        const updated = await updateHostRoutes({ url: res.selectedUrl, fallbackUrls: nextFallbacks });
        if (updated) setPrimaryUrlDraft(updated.url);
        setRouteNotice(
          res.switched
            ? t("settingsRouteSwitched", { url: res.selectedUrl })
            : t("settingsRouteTestedOk", { url: res.selectedUrl }),
        );
      }
      triggerHaptic("success");
    } catch (err) {
      setRouteNotice(err instanceof Error ? err.message : strings.settingsRouteTestError);
      triggerHaptic("error");
    } finally {
      setTestingRoutes(false);
    }
  };

  const refreshDevicesOnly = async () => {
    if (!client) return;
    setDevicesNotice(null);
    try {
      const devData = await client.listAuthDevices();
      setAuthDevices(devData.devices);
      setRequireDeviceApproval(devData.requireApproval);
    } catch (err) {
      setDevicesNotice(err instanceof Error ? err.message : strings.settingsDeviceLoadFailed);
    }
  };

  const handleToggleDeviceApprovalPolicy = async (nextVal: boolean, pinOverride?: string) => {
    if (!client) return;
    setDevicesNotice(null);
    try {
      const res = await client.setDeviceApprovalPolicy(
        nextVal,
        pinOverride ?? (policyAdminPin.trim() || undefined),
      );
      setRequireDeviceApproval(res.requireApproval);
      setShowPolicyPinPrompt(false);
      setPendingApprovalPolicyValue(null);
      setPolicyAdminPin("");
      setDevicesNotice(res.requireApproval ? strings.settingsPolicyEnabled : strings.settingsPolicyDisabled);
      triggerHaptic("selection");
    } catch (err) {
      const message = err instanceof Error ? err.message : strings.settingsPolicyFailed;
      if (message.toLowerCase().includes("admin pin")) {
        setPendingApprovalPolicyValue(nextVal);
        setShowPolicyPinPrompt(true);
        setDevicesNotice(strings.settingsPolicyNeedPin);
      } else {
        setDevicesNotice(message);
      }
      triggerHaptic("error");
    }
  };

  const handleApproveDevice = async (deviceId: string) => {
    if (!client || deviceActionId) return;
    setDeviceActionId(deviceId);
    setDevicesNotice(null);
    try {
      const updated = await client.approveAuthDevice(deviceId);
      setAuthDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setDevicesNotice(t("settingsDeviceApproved", { name: updated.deviceName }));
      triggerHaptic("success");
    } catch (err) {
      setDevicesNotice(err instanceof Error ? err.message : strings.settingsDeviceApproveFailed);
      triggerHaptic("error");
    } finally {
      setDeviceActionId(null);
    }
  };

  const handleRevokeDevice = async (device: AuthDeviceSession) => {
    if (!client || deviceActionId) return;
    setDeviceActionId(device.id);
    setDevicesNotice(null);
    try {
      const updated = await client.revokeAuthDevice(device.id);
      if (device.current) {
        await unpair();
        router.replace("/");
        return;
      }
      setAuthDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setDevicesNotice(t("settingsDeviceRevoked", { name: updated.deviceName }));
      triggerHaptic("warning");
    } catch (err) {
      setDevicesNotice(err instanceof Error ? err.message : strings.settingsDeviceRevokeFailed);
      triggerHaptic("error");
    } finally {
      setDeviceActionId(null);
    }
  };

  const statusText =
    connectionState === "connected"
      ? strings.settingsConnectedEncrypted
      : connectionState === "connecting"
        ? strings.connecting
        : strings.disconnected;

  return (
    <HorizonShell activeDock="settings">
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView
        style={styles.flexOne}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <Text style={styles.pageTitle}>{strings.screenSettingsTitle}</Text>

        {loadError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{loadError}</Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={() => void loadAll()} style={styles.pillBtn}>
              <Text style={styles.pillBtnText}>{strings.retry}</Text>
            </MotionPressable>
          </View>
        ) : null}

        {/* LANGUAGE SELECTOR */}
        <View style={styles.card}>
          <View style={styles.switchMeta}>
            <Text style={styles.cardEyebrow}>{strings.settingsLanguageTitle.toUpperCase()}</Text>
            <Text style={styles.muted}>{strings.settingsLanguageSubtitle}</Text>
          </View>
          <View style={styles.themeModeRow}>
            {(
              [
                { id: "id", label: strings.settingsLanguageId },
                { id: "en", label: strings.settingsLanguageEn },
              ] as const satisfies ReadonlyArray<{ id: AppLanguage; label: string }>
            ).map((opt) => {
              const active = language === opt.id;
              return (
                <MotionPressable
                  key={opt.id}
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => void setLanguage(opt.id)}
                  style={[
                    styles.themeModeChip,
                    active && { backgroundColor: palette.dockActiveBg, borderColor: palette.dockActiveBg },
                  ]}
                >
                  <Text style={[styles.themeModeText, active && { color: palette.dockActiveFg }]}>
                    {opt.label}
                  </Text>
                </MotionPressable>
              );
            })}
          </View>
        </View>

        {/* 0. HOST TERSIMPAN (MAC & VPS) */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>
              {t("settingsSavedHostsEyebrow", { count: hosts.length })}
            </Text>
            <MotionPressable
              haptic="light"
              hitSlop={8}
              onPress={() => router.push("/?add=1")}
              style={styles.pillBtn}
            >
              <Text style={styles.pillBtnText}>{strings.settingsAddHostBtn}</Text>
            </MotionPressable>
          </View>
          <View style={{ gap: 8 }}>
            {hosts.map((item) => {
              const key = getPairedHostKey(item);
              const isActive = key === activeHostKey;
              return (
                <View key={key} style={[styles.accountRow, isActive && { borderColor: palette.emerald }]}>
                  <View style={styles.rowBetween}>
                    <MotionPressable
                      haptic="selection"
                      onPress={() => {
                        if (!isActive) void switchHost(key);
                      }}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={styles.accountEmail} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <View style={styles.policyBadge}>
                          <Text style={styles.policyBadgeText}>
                            {item.mode === "vps" ? strings.pairModeVps : strings.pairModeMac}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.muted} numberOfLines={1}>
                        {item.url}
                      </Text>
                    </MotionPressable>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      {isActive ? (
                        <Text style={[styles.policyBadgeText, { color: palette.emerald }]}>
                          {strings.settingsActiveBadge}
                        </Text>
                      ) : (
                        <MotionPressable
                          haptic="selection"
                          onPress={() => void switchHost(key)}
                          style={styles.pillBtn}
                        >
                          <Text style={styles.pillBtnText}>{strings.useAction}</Text>
                        </MotionPressable>
                      )}
                      {hosts.length > 1 ? (
                        <MotionPressable
                          haptic="warning"
                          hitSlop={6}
                          accessibilityLabel={t("settingsDeleteHostA11y", { name: item.name })}
                          onPress={() =>
                            confirmUnpairAction(item.name, strings, t, () => {
                              void removeHost(key);
                            })
                          }
                          style={styles.pillBtn}
                        >
                          <Text style={[styles.pillBtnText, { color: palette.danger }]}>
                            {strings.deleteText}
                          </Text>
                        </MotionPressable>
                      ) : null}
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        </View>

        {/* 1. SAMBUNGAN SERVER & MULTI-RUTE */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>{strings.settingsConnEyebrow}</Text>
            <View style={styles.policyBadge}>
              <Text style={styles.policyBadgeText}>
                {isVpsHost ? strings.settingsVpsDomainBadge : strings.settingsLocalMacBadge}
              </Text>
            </View>
          </View>
          <View style={styles.kvRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.kvTitle}>
                {host.username ? `@${host.username} · ` : ""}
                {host.name}
              </Text>
              <Text style={styles.kvSub} numberOfLines={1}>
                {host.url}
              </Text>
            </View>
            <MotionPressable
              haptic="light"
              hitSlop={8}
              onPress={() => router.push("/remote-desktop")}
              style={styles.pillBtn}
            >
              <Text style={styles.pillBtnText}>
                {isVpsHost ? strings.dockVpsScreen : strings.dockMacScreen}
              </Text>
            </MotionPressable>
          </View>
          <View style={styles.divider} />
          <View style={styles.kvRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.kvTitle}>{strings.settingsLatencyStatus}</Text>
              <Text style={[styles.kvSub, connectionState === "connected" && { color: palette.emerald }]}>
                {statusText}
              </Text>
              {lastRouteSwitchNote ? <Text style={styles.muted}>{lastRouteSwitchNote}</Text> : null}
            </View>
            <MotionPressable
              haptic="light"
              hitSlop={8}
              accessibilityLabel={strings.settingsReloadHostStatusA11y}
              onPress={() => void loadAll()}
              style={styles.pillBtn}
            >
              <MobileIcon name="rotate-ccw" size={13} color={palette.textSecondary} />
            </MotionPressable>
          </View>

          <View style={styles.divider} />
          <Text style={styles.fieldLabel}>{strings.settingsRouteModeLabel}</Text>
          <View style={styles.themeModeRow}>
            {(
              [
                { id: "auto", label: strings.settingsRouteModeAuto },
                { id: "pinned", label: strings.settingsRouteModePinned },
              ] as const
            ).map((opt) => {
              const active = (host.routeMode ?? "auto") === opt.id;
              return (
                <MotionPressable
                  key={opt.id}
                  haptic="selection"
                  onPress={() => void handleSetRouteMode(opt.id)}
                  style={[
                    styles.themeModeChip,
                    active && { backgroundColor: palette.dockActiveBg, borderColor: palette.dockActiveBg },
                  ]}
                >
                  <Text style={[styles.themeModeText, active && { color: palette.dockActiveFg }]}>
                    {opt.label}
                  </Text>
                </MotionPressable>
              );
            })}
          </View>

          <Text style={styles.fieldLabel}>{strings.settingsPrimaryUrlLabel}</Text>
          <TextInput
            value={primaryUrlDraft}
            onChangeText={setPrimaryUrlDraft}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://sapbot.domainku.com / https://mac.tailnet.ts.net"
            placeholderTextColor={palette.textSubtle}
            style={styles.pinInput}
          />

          <Text style={styles.fieldLabel}>{strings.settingsFallbackUrlLabel}</Text>
          <TextInput
            value={fallbackDraft}
            onChangeText={setFallbackDraft}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://backup.domain.com, http://192.168.1.50:4820"
            placeholderTextColor={palette.textSubtle}
            style={styles.pinInput}
          />
          {routeIosAtsWarning ? (
            <Text style={[styles.muted, { color: palette.amber }]}>{routeIosAtsWarning}</Text>
          ) : null}
          <MotionPressable
            haptic="light"
            disabled={testingRoutes}
            onPress={() => void handleSaveAndTestRoutes()}
            style={[styles.secondaryBtn, testingRoutes && styles.disabled]}
          >
            <Text style={styles.secondaryBtnText}>
              {testingRoutes ? strings.settingsTestingRoutes : strings.settingsSaveTestRoutes}
            </Text>
          </MotionPressable>

          {routeNotice ? <Text style={styles.muted}>{routeNotice}</Text> : null}
          {routeProbes.length > 0 ? (
            <View style={{ gap: 6 }}>
              {routeProbes.map((probe) => (
                <View key={probe.url} style={styles.accountRow}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.kvSub, { flex: 1 }]} numberOfLines={1}>
                      {probe.url}
                    </Text>
                    <Text
                      style={[styles.policyBadgeText, { color: probe.ok ? palette.emerald : palette.danger }]}
                    >
                      {probe.ok ? `OK · ${probe.latencyMs}ms` : probe.error || strings.settingsRouteFailLabel}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {/* 1B. PERANGKAT AKTIF & SESI LOGIN */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>{strings.settingsDevicesEyebrow}</Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={() => void refreshDevicesOnly()}>
              <Text style={styles.linkText}>{strings.refresh}</Text>
            </MotionPressable>
          </View>

          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>{strings.settingsRequireNewDeviceApproval}</Text>
              <Text style={styles.muted}>{strings.settingsRequireNewDeviceSub}</Text>
            </View>
            <HorizonSwitch
              value={requireDeviceApproval}
              palette={palette}
              accessibilityLabel={strings.settingsRequireNewDeviceApproval}
              onPress={() => void handleToggleDeviceApprovalPolicy(!requireDeviceApproval)}
            />
          </View>

          {showPolicyPinPrompt ? (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              <TextInput
                value={policyAdminPin}
                onChangeText={setPolicyAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={strings.settingsPolicyAdminPinPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={!policyAdminPin.trim()}
                  onPress={() =>
                    void handleToggleDeviceApprovalPolicy(
                      pendingApprovalPolicyValue ?? !requireDeviceApproval,
                      policyAdminPin.trim(),
                    )
                  }
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    !policyAdminPin.trim() && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>{strings.settingsApplyPolicy}</Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    setShowPolicyPinPrompt(false);
                    setPolicyAdminPin("");
                    setPendingApprovalPolicyValue(null);
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}

          {!devicesLoaded ? (
            <Text style={styles.muted}>{strings.settingsLoadingDevices}</Text>
          ) : authDevices.length === 0 ? (
            <Text style={styles.muted}>{strings.settingsNoDeviceSessions}</Text>
          ) : (
            <View style={{ gap: 8 }}>
              {authDevices.map((dev) => {
                const isPending = dev.status === "pending";
                const isRevoked = dev.status === "revoked";
                const isBusy = deviceActionId === dev.id;
                const statusColor = isPending ? palette.amber : isRevoked ? palette.danger : palette.emerald;
                const statusLabel = isPending
                  ? strings.settingsStatusPending
                  : isRevoked
                    ? strings.settingsStatusRevoked
                    : strings.settingsStatusActive;
                return (
                  <View key={dev.id} style={styles.accountRow}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.accountEmail} numberOfLines={1}>
                          {dev.deviceName}
                          {dev.current ? strings.settingsCurrentDeviceSuffix : ""}
                        </Text>
                        <Text style={styles.muted} numberOfLines={1}>
                          {dev.platform}
                          {dev.lastIp ? ` · ${dev.lastIp}` : ""}
                        </Text>
                      </View>
                      <Text style={[styles.policyBadgeText, { color: statusColor }]}>{statusLabel}</Text>
                    </View>
                    {!isRevoked ? (
                      <View style={[styles.pinActionRow, { marginTop: 6 }]}>
                        {isPending ? (
                          <MotionPressable
                            haptic="light"
                            disabled={isBusy}
                            onPress={() => void handleApproveDevice(dev.id)}
                            style={[styles.pillBtn, isBusy && styles.disabled]}
                          >
                            <Text style={[styles.pillBtnText, { color: palette.emerald }]}>
                              {isBusy ? "..." : strings.settingsApprove}
                            </Text>
                          </MotionPressable>
                        ) : null}
                        <MotionPressable
                          haptic="warning"
                          disabled={isBusy}
                          onPress={() => void handleRevokeDevice(dev)}
                          style={[styles.pillBtn, isBusy && styles.disabled]}
                        >
                          <Text style={[styles.pillBtnText, { color: palette.danger }]}>
                            {isBusy
                              ? "..."
                              : dev.current
                                ? strings.settingsSignOutDevice
                                : strings.settingsRevoke}
                          </Text>
                        </MotionPressable>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}

          {devicesNotice ? <Text style={styles.policyNotice}>{devicesNotice}</Text> : null}
        </View>

        {/* 2. PREFERENSI & KEAMANAN */}
        <View style={styles.card}>
          <Text style={styles.cardEyebrow}>{strings.settingsPreferencesEyebrow}</Text>

          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>{strings.settingsThemeTitle}</Text>
              <Text style={styles.muted}>{strings.settingsThemeSubtitle}</Text>
            </View>
            <HorizonSwitch
              value={palette.mode === "dark"}
              palette={palette}
              accessibilityLabel={strings.settingsThemeA11y}
              onPress={() => {
                const next: MobileThemePreference = palette.mode === "dark" ? "light" : "dark";
                setThemePref(next);
                void setMobileThemePreference(next);
              }}
            />
          </View>

          <View style={styles.themeModeRow}>
            {(
              [
                { id: "system", label: strings.settingsThemeSystem },
                { id: "dark", label: strings.settingsThemeDark },
                { id: "light", label: strings.settingsThemeLight },
              ] as const
            ).map((opt) => {
              const active = themePref === opt.id;
              return (
                <MotionPressable
                  key={opt.id}
                  haptic="selection"
                  onPress={() => {
                    setThemePref(opt.id);
                    void setMobileThemePreference(opt.id);
                  }}
                  style={[
                    styles.themeModeChip,
                    active && { backgroundColor: palette.dockActiveBg, borderColor: palette.dockActiveBg },
                  ]}
                >
                  <Text style={[styles.themeModeText, active && { color: palette.dockActiveFg }]}>
                    {opt.label}
                  </Text>
                </MotionPressable>
              );
            })}
          </View>

          <View style={styles.divider} />

          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>{strings.settingsAppPinTitle}</Text>
              <Text style={styles.muted}>
                {pinEnabled ? strings.settingsAppPinEnabledSub : strings.settingsAppPinDisabledSub}
              </Text>
            </View>
            <HorizonSwitch
              value={pinEnabled || pinEditorOpen}
              palette={palette}
              accessibilityLabel={strings.settingsAppPinTitle}
              onPress={() => {
                if (pinEnabled) {
                  setPinEditorOpen((prev) => {
                    const next = !prev;
                    if (next && !pinNotice) {
                      setPinNotice(strings.settingsAppPinPromptCurrent);
                    }
                    return next;
                  });
                } else {
                  setPinNotice(null);
                  setPinEditorOpen((prev) => !prev);
                }
              }}
            />
          </View>

          {!pinEditorOpen && pinNotice ? <Text style={styles.policyNotice}>{pinNotice}</Text> : null}

          {pinEditorOpen && (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              {pinEnabled ? (
                <TextInput
                  value={currentAppPin}
                  onChangeText={setCurrentAppPin}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="default"
                  maxLength={12}
                  placeholder={strings.settingsAppPinCurrentPlaceholder}
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              ) : null}
              <TextInput
                value={newAppPin}
                onChangeText={setNewAppPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="default"
                maxLength={12}
                placeholder={
                  pinEnabled ? strings.settingsAppPinNewPlaceholder : strings.settingsAppPinCreatePlaceholder
                }
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <TextInput
                value={confirmAppPin}
                onChangeText={setConfirmAppPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="default"
                maxLength={12}
                placeholder={strings.settingsAppPinConfirmPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={pinBusy || !newAppPin.trim()}
                  onPress={() => void handleSaveAppPin()}
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    (pinBusy || !newAppPin.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {pinEnabled ? strings.settingsAppPinUpdateBtn : strings.settingsAppPinEnableBtn}
                  </Text>
                </MotionPressable>
                {pinEnabled ? (
                  <>
                    <MotionPressable
                      haptic="warning"
                      disabled={pinBusy}
                      onPress={() => void handleDisableAppPin()}
                      style={[styles.secondaryBtn, pinBusy && styles.disabled]}
                    >
                      <Text style={styles.secondaryBtnText}>{strings.settingsAppPinDisableBtn}</Text>
                    </MotionPressable>
                    <MotionPressable haptic="selection" onPress={lockNow} style={styles.secondaryBtn}>
                      <Text style={styles.secondaryBtnText}>{strings.settingsAppPinLockBtn}</Text>
                    </MotionPressable>
                  </>
                ) : null}
              </View>
              {pinNotice ? <Text style={styles.policyNotice}>{pinNotice}</Text> : null}
            </MotionEntrance>
          )}

          <View style={styles.divider} />

          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {isVpsHost ? strings.settingsRdHostTitle : strings.settingsRdMacTitle}
              </Text>
              <Text style={styles.muted}>
                {serverSettings?.remoteDesktopEnabled
                  ? strings.settingsRdEnabledSub
                  : isVpsHost
                    ? strings.settingsRdDisabledVpsSub
                    : strings.settingsRdDisabledMacSub}
              </Text>
            </View>
            <HorizonSwitch
              value={serverSettings?.remoteDesktopEnabled ?? false}
              palette={palette}
              accessibilityLabel={isVpsHost ? strings.settingsRdHostTitle : strings.settingsRdMacTitle}
              onPress={() => void handleToggleRemoteDesktop(!(serverSettings?.remoteDesktopEnabled ?? false))}
            />
          </View>
          {showRdEnablePinPrompt ? (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              <TextInput
                value={rdEnablePin}
                onChangeText={setRdEnablePin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder={strings.rdPinPlaceholderRange}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={rdEnableBusy || !rdEnablePin.trim()}
                  onPress={() => void handleToggleRemoteDesktop(true, rdEnablePin)}
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    (rdEnableBusy || !rdEnablePin.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {rdEnableBusy ? strings.settingsRdEnablingBtn : strings.settingsRdEnableBtn}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    setShowRdEnablePinPrompt(false);
                    setRdEnablePin("");
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}
          {policyNotice ? <Text style={styles.policyNotice}>{policyNotice}</Text> : null}
        </View>

        {/* 3. BENTUK, WARNA & KONFIGURASI BOT (K2 · 05E) */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>{strings.settingsBotStyleEyebrow}</Text>
            <Text style={[styles.muted, styles.rowMetaShrink]} numberOfLines={1}>
              {t("settingsDefaultShapePrefix", { shape: activeShape })}
            </Text>
          </View>

          {agents.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.agentChipsRow}
            >
              {agents.map((ag) => {
                const active = targetAgent?.id === ag.id;
                const swatch = ag.chatColor || MOBILE_ACCENT_HEX[ag.accent] || "#3B9EFF";
                return (
                  <MotionPressable
                    key={ag.id}
                    haptic="selection"
                    onPress={() => {
                      setSelectedAgentId(ag.id);
                      setBotStyleNotice(null);
                    }}
                    style={[styles.agentChip, active && styles.agentChipActive]}
                  >
                    <MobileBotAvatar shape={ag.avatarShape} color={swatch} size={16} />
                    <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                      {ag.name}
                    </Text>
                  </MotionPressable>
                );
              })}
            </ScrollView>
          ) : (
            <Text style={styles.muted}>{strings.settingsNoAgents}</Text>
          )}

          <View style={styles.shapeRow}>
            {SETTINGS_BOT_SHAPES.map((s) => {
              const selected = activeShape === s.id;
              return (
                <MotionPressable
                  key={s.id}
                  haptic="selection"
                  accessibilityLabel={t("settingsBotShapeA11y", { label: s.label })}
                  onPress={() => void handleSelectBotShape(s.id)}
                  style={[styles.shapeTile, selected && styles.shapeTileActive]}
                >
                  <MobileBotAvatar shape={s.id} color={activeBotColor} size={22} />
                  <Text style={[styles.shapeLabel, selected && { color: palette.text }]} numberOfLines={1}>
                    {s.label}
                  </Text>
                </MotionPressable>
              );
            })}
          </View>

          <View style={styles.swatchRow}>
            {SETTINGS_COLOR_SWATCHES.map((hex) => {
              const selected = activeBotColor.toUpperCase() === hex.toUpperCase();
              return (
                <MotionPressable
                  key={hex}
                  haptic="selection"
                  hitSlop={8}
                  accessibilityLabel={t("settingsBotColorA11y", { hex })}
                  accessibilityState={{ selected }}
                  onPress={() => void handleSelectBotColor(hex)}
                  style={[
                    styles.swatchCircle,
                    { backgroundColor: hex },
                    selected && { borderWidth: 2.5, borderColor: palette.text },
                  ]}
                />
              );
            })}
          </View>

          {targetAgent ? (
            <>
              <View style={styles.divider} />
              <View style={styles.rowBetween}>
                <Text style={styles.fieldLabel}>
                  {t("settingsProviderModelLabel", {
                    provider: targetProvider?.displayName ?? effectiveProviderId,
                    shown: filteredTargetModels.length,
                    total: targetProvider?.models.length ?? 0,
                    live:
                      targetProvider?.modelSource === "live" ? ` · ${strings.settingsProviderLiveTag}` : "",
                  })}
                </Text>
                <MotionPressable
                  haptic="light"
                  hitSlop={8}
                  disabled={refreshingProviders}
                  onPress={() => void handleRefreshProviders()}
                >
                  <Text style={styles.linkText}>
                    {refreshingProviders ? strings.settingsRefreshing : strings.settingsRefreshLive}
                  </Text>
                </MotionPressable>
              </View>
              {providers.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.agentChipsRow}
                >
                  {providers.map((p) => {
                    const active = effectiveProviderId === p.id;
                    return (
                      <MotionPressable
                        key={p.id}
                        haptic="selection"
                        onPress={() => {
                          setProviderDraft(p.id);
                          setModelDraft(p.models[0] ?? "");
                          setModelQuery("");
                        }}
                        style={[styles.agentChip, active && styles.agentChipActive]}
                      >
                        <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                          {p.displayName} ({p.models.length})
                        </Text>
                      </MotionPressable>
                    );
                  })}
                </ScrollView>
              ) : null}
              <TextInput
                value={modelQuery}
                onChangeText={setModelQuery}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={t("settingsSearchModelPlaceholder", {
                  provider: targetProvider?.displayName ?? "",
                })}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              {targetProvider?.models && targetProvider.models.length > 0 ? (
                filteredTargetModels.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.agentChipsRow}
                  >
                    {filteredTargetModels.map((item) => {
                      const active = modelDraft.trim() === item.id;
                      return (
                        <MotionPressable
                          key={item.id}
                          haptic="selection"
                          onPress={() => setModelDraft(item.id)}
                          style={[styles.agentChip, active && styles.agentChipActive]}
                        >
                          <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                            {item.label === item.id ? item.id : `${item.label} · ${item.id}`}
                          </Text>
                        </MotionPressable>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <Text style={styles.muted}>{t("settingsNoModelMatch", { query: modelQuery.trim() })}</Text>
                )
              ) : null}
              <TextInput
                value={modelDraft}
                onChangeText={setModelDraft}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={strings.settingsCustomModelIdPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />

              <Text style={styles.fieldLabel}>
                {t("settingsSystemPromptLabel", { name: targetAgent.name })}
              </Text>
              <TextInput
                value={promptDraft}
                onChangeText={setPromptDraft}
                multiline
                textAlignVertical="top"
                placeholder={strings.settingsSystemPromptPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.promptInput}
              />

              {showAgentPinPrompt ? (
                <MotionEntrance offsetY={6} style={styles.pinBox}>
                  <Text style={styles.muted}>{strings.settingsPrivilegedAgentPinPrompt}</Text>
                  <TextInput
                    value={agentAdminPin}
                    onChangeText={setAgentAdminPin}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    maxLength={32}
                    placeholder={strings.settingsPolicyAdminPinPlaceholder}
                    placeholderTextColor={palette.textSubtle}
                    style={styles.pinInput}
                  />
                  <View style={styles.pinActionRow}>
                    <MotionPressable
                      haptic="light"
                      disabled={savingAgentConfig || !agentAdminPin.trim()}
                      onPress={() => void handleSaveAgentConfig(agentAdminPin.trim())}
                      style={[
                        styles.primaryCompactBtn,
                        styles.flexOne,
                        (savingAgentConfig || !agentAdminPin.trim()) && styles.disabled,
                      ]}
                    >
                      <Text style={styles.primaryCompactBtnText}>
                        {savingAgentConfig ? strings.saving : strings.settingsSaveWithPin}
                      </Text>
                    </MotionPressable>
                    <MotionPressable
                      haptic="selection"
                      onPress={() => {
                        setShowAgentPinPrompt(false);
                        setAgentAdminPin("");
                      }}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                    </MotionPressable>
                  </View>
                </MotionEntrance>
              ) : null}

              <MotionPressable
                haptic="light"
                disabled={savingAgentConfig}
                onPress={() => void handleSaveAgentConfig()}
                style={[styles.primaryCompactBtn, savingAgentConfig && styles.disabled]}
              >
                <Text style={styles.primaryCompactBtnText}>
                  {savingAgentConfig ? strings.saving : strings.settingsSaveModelPromptBtn}
                </Text>
              </MotionPressable>
            </>
          ) : null}

          {botStyleNotice ? <Text style={styles.muted}>{botStyleNotice}</Text> : null}
        </View>

        {/* 4. TELEMETRI & KEBIJAKAN HOST */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>
              {isVpsHost ? strings.settingsTelemetryVpsEyebrow : strings.settingsTelemetryMacEyebrow}
            </Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={() => void loadAll()}>
              <Text style={styles.linkText}>{strings.refresh}</Text>
            </MotionPressable>
          </View>
          {metrics ? (
            <View style={styles.metricsGrid}>
              <View style={styles.metricBox}>
                <Text style={styles.metricNum}>{metrics.loadAvg1m.toFixed(2)}</Text>
                <Text style={styles.metricSub}>{t("settingsCpuLoadSub", { cores: metrics.cpuCores })}</Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricNum}>{Math.round(metrics.usedMemoryPercent)}%</Text>
                <Text style={styles.metricSub}>
                  {t("settingsRamSub", {
                    used: (metrics.totalMemoryGb - metrics.freeMemoryGb).toFixed(1),
                    total: metrics.totalMemoryGb.toFixed(0),
                  })}
                </Text>
              </View>
            </View>
          ) : (
            <Text style={styles.muted}>
              {isVpsHost ? strings.settingsLoadingVpsTelemetry : strings.settingsLoadingMacTelemetry}
            </Text>
          )}
          <View style={styles.divider} />
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {isVpsHost ? strings.settingsRemoteAdminPinVps : strings.settingsRemoteAdminPinMac}
              </Text>
              <Text style={styles.muted}>
                {isVpsHost ? strings.settingsRemoteAdminPinVpsSub : strings.settingsRemoteAdminPinMacSub}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={styles.policyBadge}>
                <Text style={styles.policyBadgeText}>
                  {adminPinConfigured === null
                    ? strings.settingsCheckingBadge
                    : adminPinConfigured
                      ? strings.settingsConfiguredBadge
                      : strings.settingsUnsetBadge}
                </Text>
              </View>
              <MotionPressable
                haptic="light"
                onPress={() => {
                  setRemoteAdminPinNotice(null);
                  setRemoteAdminPinOpen((v) => !v);
                }}
                style={styles.pillBtn}
              >
                <Text style={styles.pillBtnText}>
                  {remoteAdminPinOpen ? strings.close : strings.settingsManagePin}
                </Text>
              </MotionPressable>
            </View>
          </View>
          {remoteAdminPinOpen ? (
            <View style={styles.pinBox}>
              {adminPinConfigured ? (
                <TextInput
                  value={remoteCurrentAdminPin}
                  onChangeText={setRemoteCurrentAdminPin}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={32}
                  placeholder={strings.settingsCurrentRemotePinPlaceholder}
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              ) : (
                <TextInput
                  value={remoteOwnerPassword}
                  onChangeText={setRemoteOwnerPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={
                    isVpsHost
                      ? strings.settingsOwnerPasswordVpsPlaceholder
                      : strings.settingsOwnerPasswordMacPlaceholder
                  }
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              )}
              <TextInput
                value={remoteNewAdminPin}
                onChangeText={setRemoteNewAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder={strings.settingsNewRemotePinPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={remoteAdminPinBusy}
                  onPress={() => void handleSaveRemoteAdminPin()}
                  style={[styles.primaryCompactBtn, remoteAdminPinBusy && styles.disabled]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {remoteAdminPinBusy
                      ? strings.saving
                      : adminPinConfigured
                        ? strings.settingsUpdateAdminPinBtn
                        : strings.settingsEnableAdminPinBtn}
                  </Text>
                </MotionPressable>
                {adminPinConfigured ? (
                  <MotionPressable
                    haptic="warning"
                    disabled={remoteAdminPinBusy}
                    onPress={() => void handleClearRemoteAdminPin()}
                    style={[styles.secondaryBtn, remoteAdminPinBusy && styles.disabled]}
                  >
                    <Text style={styles.secondaryBtnText}>{strings.settingsClearAdminPinBtn}</Text>
                  </MotionPressable>
                ) : null}
              </View>
            </View>
          ) : null}
          {remoteAdminPinNotice ? <Text style={styles.muted}>{remoteAdminPinNotice}</Text> : null}
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {isVpsHost ? strings.settingsHostActionApprovalVps : strings.settingsHostActionApprovalMac}
              </Text>
              <Text style={styles.muted}>
                {serverSettings?.remoteControlRequireApproval
                  ? strings.settingsApprovalRequiredSub
                  : strings.settingsApprovalDirectSub}
              </Text>
            </View>
            <HorizonSwitch
              value={serverSettings?.remoteControlRequireApproval ?? true}
              palette={palette}
              accessibilityLabel={
                isVpsHost ? strings.settingsHostActionApprovalVps : strings.settingsHostActionApprovalMac
              }
              onPress={() =>
                void handleToggleRemoteControlApproval(
                  !(serverSettings?.remoteControlRequireApproval ?? true),
                )
              }
            />
          </View>
          {showRdApprovalPinPrompt ? (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              <TextInput
                value={rdApprovalPin}
                onChangeText={setRdApprovalPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder={strings.rdPinPlaceholderRange}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={rdApprovalBusy || !rdApprovalPin.trim()}
                  onPress={() =>
                    void handleToggleRemoteControlApproval(
                      pendingRdApprovalValue ?? !(serverSettings?.remoteControlRequireApproval ?? true),
                      rdApprovalPin,
                    )
                  }
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    (rdApprovalBusy || !rdApprovalPin.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {rdApprovalBusy ? strings.saving : strings.settingsApplyPolicy}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    setShowRdApprovalPinPrompt(false);
                    setRdApprovalPin("");
                    setPendingRdApprovalValue(null);
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}
          {policyNotice ? <Text style={styles.policyNotice}>{policyNotice}</Text> : null}
        </View>

        {/* 4B. PENGATURAN SUARA & HANDS-FREE — 3 Kartu Terpisah (Sesuai K2 · 07C Phone 3) */}
        {personalSettings ? (
          <>
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>{strings.settingsVoiceEyebrow}</Text>
                <Text style={[styles.muted, styles.rowMetaShrink]}>
                  {personalSettings.voiceAssistantEnabled !== false ? strings.active : strings.inactive}
                </Text>
              </View>

              <View style={styles.switchRow}>
                <View style={styles.switchMeta}>
                  <Text style={styles.switchTitle}>{strings.settingsVoiceAutoSpeakTitle}</Text>
                  <Text style={styles.muted}>{strings.settingsVoiceAutoSpeakSub}</Text>
                </View>
                <HorizonSwitch
                  value={personalSettings.voiceAutoSpeak !== false}
                  palette={palette}
                  accessibilityLabel={strings.settingsVoiceAutoSpeakTitle}
                  onPress={() => {
                    const nextVal = personalSettings.voiceAutoSpeak === false;
                    const prev = personalSettings;
                    setPersonalSettings({ ...personalSettings, voiceAutoSpeak: nextVal });
                    void client
                      ?.updatePersonalSettings({ voiceAutoSpeak: nextVal })
                      .then((u) => setPersonalSettings(u))
                      .catch(() => setPersonalSettings(prev));
                  }}
                />
              </View>

              <View style={styles.divider} />

              <View style={styles.switchRow}>
                <View style={styles.switchMeta}>
                  <Text style={styles.switchTitle}>{strings.settingsVoiceWakeTitle}</Text>
                  <Text style={styles.muted}>{strings.settingsVoiceWakeSub}</Text>
                </View>
                <HorizonSwitch
                  value={Boolean(personalSettings.voiceWakeWordEnabled)}
                  palette={palette}
                  accessibilityLabel={strings.settingsVoiceWakeTitle}
                  onPress={() => {
                    const nextVal = !personalSettings.voiceWakeWordEnabled;
                    const prev = personalSettings;
                    setPersonalSettings({ ...personalSettings, voiceWakeWordEnabled: nextVal });
                    void client
                      ?.updatePersonalSettings({ voiceWakeWordEnabled: nextVal })
                      .then((u) => setPersonalSettings(u))
                      .catch(() => setPersonalSettings(prev));
                  }}
                />
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardEyebrow}>{strings.settingsTranscriptionEyebrow}</Text>

              <View style={styles.switchMeta}>
                <Text style={styles.switchTitle}>{strings.settingsPrimaryTranscriptionTitle}</Text>
                <Text style={styles.muted}>{strings.settingsPrimaryTranscriptionSub}</Text>
              </View>
              <View style={styles.pinActionRow}>
                {(
                  [
                    { id: "whisper-turbo", label: "Whisper Turbo" },
                    { id: "whisper-small-local", label: "Whisper Small Lokal" },
                    { id: "openai-whisper", label: "OpenAI Whisper" },
                    { id: "groq-whisper-large-v3-turbo", label: "Groq Whisper v3" },
                    { id: "gemini-audio", label: "Gemini Audio" },
                    { id: "elevenlabs-scribe", label: "ElevenLabs Scribe" },
                  ] as const
                ).map((option) => {
                  const active = (personalSettings.dictationModel ?? "whisper-turbo") === option.id;
                  return (
                    <MotionPressable
                      key={option.id}
                      haptic="selection"
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        if (active) return;
                        const prev = personalSettings;
                        setPersonalSettings({ ...personalSettings, dictationModel: option.id });
                        void client
                          ?.updatePersonalSettings({ dictationModel: option.id })
                          .then((u) => setPersonalSettings(u))
                          .catch(() => setPersonalSettings(prev));
                      }}
                      style={[styles.agentChip, active && styles.agentChipActive]}
                    >
                      <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                        {option.label}
                      </Text>
                    </MotionPressable>
                  );
                })}
              </View>

              <View style={styles.divider} />

              <View style={styles.switchRow}>
                <View style={styles.switchMeta}>
                  <Text style={styles.switchTitle}>{strings.settingsWaveformTitle}</Text>
                  <Text style={styles.muted}>{strings.settingsWaveformSub}</Text>
                </View>
                <Text style={[styles.switchTitle, { color: "#2CE58B", fontSize: 12 }]}>{strings.active}</Text>
              </View>
            </View>

            <View style={styles.voicePreviewBox}>
              <View style={styles.voicePreviewHeader}>
                <Text style={styles.voicePreviewTitle}>{strings.settingsVoicePreviewTitle}</Text>
                <Text style={styles.voicePreviewBadge}>{strings.settingsVoicePreviewBadge}</Text>
              </View>
              <SpectralHorizonMobile state="thinking" level={0.82} height={84} bgColor="#030408" />
            </View>
          </>
        ) : null}

        {/* 5. PEMAKAIAN AI & KUOTA LIVE */}
        {usage ? (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardEyebrow}>{strings.settingsUsageEyebrow}</Text>
              {client ? (
                <MotionPressable
                  haptic="light"
                  disabled={refreshingUsage}
                  onPress={() => {
                    setRefreshingUsage(true);
                    void client
                      .refreshUsageSummary(30)
                      .then((next) => setUsage(next))
                      .catch(() => {})
                      .finally(() => setRefreshingUsage(false));
                  }}
                  style={[styles.policyBadge, refreshingUsage && styles.disabled]}
                >
                  <Text style={styles.policyBadgeText}>
                    {refreshingUsage ? strings.settingsUsageChecking : strings.settingsUsageRefresh}
                  </Text>
                </MotionPressable>
              ) : null}
            </View>
            <Text style={styles.value}>
              {usage.totalTokens.toLocaleString()} token · ${usage.totalCostUsd.toFixed(4)} USD
            </Text>
            <Text style={styles.muted}>{t("settingsUsageTurnsSummary", { turns: usage.totalTurns })}</Text>
            {usage.byAccount && usage.byAccount.length > 0 ? (
              <View style={{ marginTop: 6, gap: 8 }}>
                {usage.byAccount.map((acc) => {
                  const sapbotTok = acc.inputTokens + acc.outputTokens;
                  const cliTok = acc.cliInputTokens + acc.cliOutputTokens;
                  const windows =
                    acc.usageLimits?.windows && acc.usageLimits.windows.length > 0
                      ? acc.usageLimits.windows
                      : acc.quotaUsedPercent !== null
                        ? [
                            {
                              id: "primary",
                              kind: "other" as const,
                              label:
                                acc.quotaWindowMinutes && acc.quotaWindowMinutes <= 360
                                  ? `${Math.max(1, Math.round(acc.quotaWindowMinutes / 60))}-hour`
                                  : strings.settingsUsageQuotaFallback,
                              usedPercent: acc.quotaUsedPercent,
                              resetsAt: acc.quotaResetsAt,
                              windowDurationMins: acc.quotaWindowMinutes,
                            },
                          ]
                        : [];
                  return (
                    <View key={acc.accountId} style={styles.accountRow}>
                      <View style={styles.rowBetween}>
                        <Text style={[styles.accountEmail, { flex: 1 }]} numberOfLines={1}>
                          {acc.email ?? acc.label} ({acc.providerId})
                        </Text>
                        {acc.plan ? <Text style={[styles.muted, { fontSize: 10.5 }]}>{acc.plan}</Text> : null}
                      </View>
                      <Text style={styles.muted}>
                        SapBot: {sapbotTok.toLocaleString()} tok · ${acc.costUsd.toFixed(4)}
                        {cliTok > 0 ? ` · CLI: ${cliTok.toLocaleString()} tok` : ""}
                      </Text>
                      {windows.length > 0 ? (
                        <View style={{ marginTop: 6, gap: 6 }}>
                          {windows.map((w) => {
                            const leftPct = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
                            const resetTime = w.resetsAt
                              ? new Date(w.resetsAt).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })
                              : null;
                            const fillColor =
                              leftPct <= 10
                                ? palette.danger
                                : leftPct <= 30
                                  ? palette.amber
                                  : palette.emerald;
                            return (
                              <View key={w.id} style={{ gap: 3 }}>
                                <View style={styles.rowBetween}>
                                  <Text style={[styles.muted, { flex: 1, fontSize: 11 }]} numberOfLines={1}>
                                    {w.label}
                                  </Text>
                                  <Text style={{ color: fillColor, fontSize: 11, fontWeight: "700" }}>
                                    {t("settingsUsageRemaining", { pct: leftPct })}
                                    {resetTime ? ` · ↻ ${resetTime}` : ""}
                                  </Text>
                                </View>
                                <View style={styles.usageTrack}>
                                  <View
                                    style={[
                                      styles.usageFill,
                                      { width: `${leftPct}%`, backgroundColor: fillColor },
                                    ]}
                                  />
                                </View>
                              </View>
                            );
                          })}
                        </View>
                      ) : acc.usageLimits?.unavailableMessage ? (
                        <Text style={[styles.muted, { fontSize: 10.5, marginTop: 3 }]}>
                          {acc.usageLimits.unavailableMessage}
                        </Text>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}

        <MotionPressable
          haptic="warning"
          disabled={unpairing}
          style={[styles.dangerButton, unpairing && styles.disabled]}
          onPress={() => confirmUnpairAction(host.name, strings, t, () => void handleUnpair())}
        >
          <Text style={styles.dangerText}>
            {unpairing ? strings.settingsUnpairingBtn : strings.settingsUnpairBtn}
          </Text>
        </MotionPressable>
      </ScrollView>
    </HorizonShell>
  );
}

function createSettingsStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    content: { gap: 12, paddingBottom: 24 },
    flexOne: { flex: 1 },
    disabled: { opacity: 0.45 },
    pageTitle: {
      color: palette.text,
      fontSize: 17,
      fontWeight: "700",
      letterSpacing: -0.2,
    },
    voicePreviewBox: {
      marginTop: 4,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.12)",
      backgroundColor: "#030408",
      overflow: "hidden",
    },
    voicePreviewHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 10,
      paddingBottom: 6,
    },
    voicePreviewTitle: {
      color: "#F5F7FA",
      fontSize: 12,
      fontWeight: "600",
    },
    voicePreviewBadge: {
      color: "#2CE58B",
      fontSize: 11,
      fontWeight: "600",
    },
    card: {
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 14,
      gap: 10,
    },
    cardEyebrow: {
      color: palette.textMuted,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.7,
    },
    rowBetween: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
    },
    rowTitleFlex: { flexShrink: 1 },
    rowMetaShrink: { flexShrink: 0 },
    kvRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    kvTitle: { color: palette.text, fontSize: 13.5, fontWeight: "700" },
    kvSub: {
      color: palette.textMuted,
      fontSize: 11.5,
      marginTop: 2,
      fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    },
    divider: { height: 1, backgroundColor: palette.border },
    pillBtn: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    pillBtnText: { color: palette.textSecondary, fontSize: 11, fontWeight: "700" },
    linkText: { color: palette.accentSoft, fontSize: 12, fontWeight: "600" },
    value: { color: palette.text, fontSize: 14, fontWeight: "700" },
    muted: { color: palette.textMuted, fontSize: 11.5 },
    themeModeRow: { flexDirection: "row", gap: 6 },
    themeModeChip: {
      flex: 1,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingVertical: 7,
      alignItems: "center",
    },
    themeModeText: { color: palette.textSecondary, fontSize: 11.5, fontWeight: "700" },
    pinBox: { gap: 8, paddingTop: 2 },
    pinInput: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      color: palette.text,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 13,
    },
    pinActionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    primaryCompactBtn: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 10,
      alignItems: "center",
    },
    primaryCompactBtnText: { color: palette.dockActiveFg, fontSize: 12.5, fontWeight: "700" },
    secondaryBtn: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 10,
      alignItems: "center",
    },
    secondaryBtnText: { color: palette.text, fontSize: 12.5, fontWeight: "600" },
    shapeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    shapeTile: {
      flex: 1,
      minWidth: 54,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 4,
      alignItems: "center",
      gap: 6,
    },
    shapeTileActive: {
      borderColor: palette.text,
      backgroundColor: palette.surfaceActive,
    },
    shapeLabel: { color: palette.textMuted, fontSize: 10, fontWeight: "700" },
    swatchRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      justifyContent: "space-between",
    },
    swatchCircle: {
      width: 24,
      height: 24,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.16)",
    },
    metricsGrid: { flexDirection: "row", gap: 10 },
    metricBox: {
      flex: 1,
      backgroundColor: palette.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      padding: 11,
      gap: 3,
    },
    metricNum: { color: palette.text, fontSize: 14.5, fontWeight: "700" },
    metricSub: { color: palette.textMuted, fontSize: 11 },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    switchMeta: { flex: 1, minWidth: 0, gap: 2 },
    switchTitle: { color: palette.text, fontSize: 13, fontWeight: "600" },
    policyBadge: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    policyBadgeText: { color: palette.textSecondary, fontSize: 11, fontWeight: "600" },
    policyNotice: { color: palette.amber, fontSize: 12 },
    accountRow: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 10,
      padding: 10,
      gap: 2,
    },
    accountEmail: { color: palette.text, fontSize: 12.5, fontWeight: "600" },
    usageTrack: {
      height: 6,
      borderRadius: 999,
      backgroundColor: palette.borderStrong,
      overflow: "hidden",
    },
    usageFill: {
      height: "100%",
      borderRadius: 999,
    },
    errorBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      backgroundColor: isLight ? "#FEF2F2" : "#2C0B12",
      borderColor: palette.danger,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    errorBannerText: { color: isLight ? "#DC2626" : "#FCA5A5", fontSize: 12, flex: 1 },
    agentChipsRow: { flexDirection: "row", gap: 6, paddingVertical: 2 },
    agentChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    agentChipActive: {
      borderColor: palette.text,
      backgroundColor: palette.surfaceActive,
    },
    agentChipText: { color: palette.textSecondary, fontSize: 11.5, fontWeight: "600" },
    agentChipTextActive: { color: palette.text },
    fieldLabel: { color: palette.textSecondary, fontSize: 11.5, fontWeight: "600" },
    promptInput: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      color: palette.text,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 12.5,
      minHeight: 84,
    },
    dangerButton: {
      backgroundColor: isLight ? "#FEF2F2" : "#2C0B12",
      borderColor: palette.danger,
      borderWidth: 1,
      borderRadius: 999,
      paddingVertical: 13,
      alignItems: "center",
      marginTop: 4,
    },
    dangerText: { color: isLight ? "#DC2626" : "#F05252", fontSize: 14, fontWeight: "700" },
  });
}
