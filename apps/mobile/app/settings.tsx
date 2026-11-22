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
import { getPairedHostKey, normalizeRouteUrl } from "../src/pairing";
import { probeServerRoute, type RouteProbeResult, selectBestServerRoute } from "../src/routes";
import { disableAppPin, setAppPin, verifyAppPin } from "../src/security/pinLock";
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

function confirmUnpairAction(hostName: string, onConfirm: () => void): void {
  const title = "Putuskan Tautan Perangkat?";
  const message = `Perangkat ini akan diputuskan dari ${hostName}. Anda harus memindai QR atau memasukkan token ulang untuk terhubung kembali.`;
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
    { text: "Batal", style: "cancel" },
    { text: "Putuskan", style: "destructive", onPress: onConfirm },
  ]);
}

export default function SettingsScreen() {
  const palette = useHorizonPalette();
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
      setLoadError(reason instanceof Error ? reason.message : "Sebagian pengaturan host gagal dimuat.");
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
  }, [client]);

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
            `${match.displayName}: ${match.models.length} model (${match.modelSource === "live" ? "Live" : "Katalog"}).`,
          );
        }
      }
    } catch (err) {
      setBotStyleNotice(err instanceof Error ? err.message : "Gagal menyegarkan daftar model.");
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

  const handleSaveAppPin = async () => {
    setPinNotice(null);
    const nextPin = newAppPin.trim();
    if (nextPin.length < 4 || nextPin.length > 12) {
      setPinNotice("PIN harus antara 4 hingga 12 digit atau karakter.");
      return;
    }
    if (nextPin !== confirmAppPin.trim()) {
      setPinNotice("PIN baru dan konfirmasi tidak cocok.");
      return;
    }
    setPinBusy(true);
    try {
      if (pinEnabled) {
        const check = await verifyAppPin(currentAppPin);
        if (!check.ok) {
          setPinNotice(check.error);
          return;
        }
      }
      await setAppPin(nextPin);
      await refreshPinStatus();
      setCurrentAppPin("");
      setNewAppPin("");
      setConfirmAppPin("");
      setPinNotice(pinEnabled ? "PIN aplikasi berhasil diperbarui." : "Kunci PIN aplikasi diaktifkan.");
      triggerHaptic("success");
    } catch (err) {
      setPinNotice(err instanceof Error ? err.message : "Gagal menyimpan PIN aplikasi.");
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
        setPinNotice(check.error);
        triggerHaptic("error");
        return;
      }
      await disableAppPin();
      await refreshPinStatus();
      setCurrentAppPin("");
      setNewAppPin("");
      setConfirmAppPin("");
      setPinEditorOpen(false);
      setPinNotice("Kunci PIN aplikasi dinonaktifkan.");
      triggerHaptic("warning");
    } catch (err) {
      setPinNotice(err instanceof Error ? err.message : "Gagal menonaktifkan PIN.");
    } finally {
      setPinBusy(false);
    }
  };

  const handleSaveRemoteAdminPin = async () => {
    if (!client) return;
    setRemoteAdminPinNotice(null);
    const nextPin = remoteNewAdminPin.trim();
    if (nextPin.length < 4 || nextPin.length > 32) {
      setRemoteAdminPinNotice("PIN Admin Remote harus terdiri dari 4–32 karakter.");
      return;
    }
    if (adminPinConfigured && !remoteCurrentAdminPin.trim()) {
      setRemoteAdminPinNotice("Masukkan PIN Admin Remote saat ini untuk memperbarui.");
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
          ? `PIN Admin Remote ${hostLabel} berhasil diperbarui.`
          : `PIN Admin Remote ${hostLabel} berhasil diaktifkan.`,
      );
      triggerHaptic("success");
    } catch (err) {
      setRemoteAdminPinNotice(err instanceof Error ? err.message : "Gagal menyimpan PIN Admin Remote.");
      triggerHaptic("error");
    } finally {
      setRemoteAdminPinBusy(false);
    }
  };

  const handleClearRemoteAdminPin = async () => {
    if (!client || !adminPinConfigured) return;
    setRemoteAdminPinNotice(null);
    if (!remoteCurrentAdminPin.trim()) {
      setRemoteAdminPinNotice("Masukkan PIN Admin Remote saat ini untuk menghapusnya.");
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
      setRemoteAdminPinNotice(`PIN Admin Remote ${hostLabel} telah dihapus.`);
      triggerHaptic("warning");
    } catch (err) {
      setRemoteAdminPinNotice(err instanceof Error ? err.message : "Gagal menghapus PIN Admin Remote.");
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
        setPolicyNotice("Remote Desktop dinonaktifkan.");
        triggerHaptic("warning");
      } catch (err) {
        setServerSettings(prev);
        setPolicyNotice(err instanceof Error ? err.message : "Gagal menonaktifkan Remote Desktop.");
        triggerHaptic("error");
      }
      return;
    }

    const effectivePin = (suppliedPin ?? remoteDesktopAdminPin).trim();
    if (!effectivePin) {
      setShowRdEnablePinPrompt(true);
      setPolicyNotice("Masukkan PIN Admin Remote untuk mengaktifkan Remote Desktop.");
      return;
    }

    setRdEnableBusy(true);
    try {
      const updated = await client.updateServerSettings({ remoteDesktopEnabled: true }, effectivePin);
      setServerSettings(updated);
      setRemoteDesktopAdminPin(effectivePin);
      setShowRdEnablePinPrompt(false);
      setRdEnablePin("");
      setPolicyNotice("Remote Desktop berhasil diaktifkan.");
      triggerHaptic("success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mengaktifkan Remote Desktop.";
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
      setPolicyNotice("Masukkan PIN Admin Remote untuk mengubah kebijakan persetujuan Remote Control.");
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
        nextValue
          ? "Persetujuan Remote Control diwajibkan."
          : "Persetujuan Remote Control diubah ke mode Langsung (dengan PIN Admin).",
      );
      triggerHaptic("selection");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mengubah kebijakan persetujuan.";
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
        setBotStyleNotice(`Bentuk ${targetAgent.name} & default diubah ke ${shape}.`);
      } else {
        setBotStyleNotice(`Bentuk default bot diubah ke ${shape}.`);
      }
    } catch (err) {
      setBotStyleNotice(err instanceof Error ? err.message : "Gagal memperbarui bentuk bot.");
    }
  };

  const handleSelectBotColor = async (hex: string) => {
    if (!client) return;
    setBotStyleNotice(null);
    if (!targetAgent) {
      setBotStyleNotice("Buat atau pilih agen terlebih dahulu untuk menerapkan warna.");
      return;
    }
    try {
      await client.updateAgent(targetAgent.id, { chatColor: hex });
      await refreshAgents();
      setBotStyleNotice(`Warna ${targetAgent.name} diperbarui.`);
    } catch (err) {
      setBotStyleNotice(err instanceof Error ? err.message : "Gagal memperbarui warna bot.");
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
          ? "Agen ini memakai mode Izin Penuh. Masukkan Remote Admin PIN untuk mengubah instruksi sistem."
          : "Mengganti ke provider kustom/ACP memerlukan Remote Admin PIN.",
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
      setBotStyleNotice(`Model & instruksi ${targetAgent.name} disimpan.`);
      triggerHaptic("success");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Gagal menyimpan konfigurasi agen.";
      if (message.toLowerCase().includes("admin pin") || message.includes("HTTP 403")) {
        setShowAgentPinPrompt(true);
        setBotStyleNotice("Diperlukan Remote Admin PIN untuk menyimpan perubahan istimewa agen ini.");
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
    setRouteNotice(
      mode === "auto"
        ? "Failover otomatis aktif: berpindah ke rute tercepat saat terputus."
        : "Rute dikunci ke URL utama (Pinned).",
    );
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
      return "Catatan iOS: App Transport Security memblokir HTTP tanpa enkripsi ke IP Tailscale (100.x) atau IP publik. Gunakan HTTPS (Tailscale Serve *.ts.net / Caddy) atau IP Wi-Fi LAN lokal.";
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
      setRouteNotice(
        "URL Utama tidak valid. Contoh: https://sapbot.domainku.com, https://mac.tailnet.ts.net, atau http://192.168.1.50:4820",
      );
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
          setRouteNotice(
            `Rute utama baru gagal dijangkau (${probe.error ?? "Offline"}). URL aktif tetap dipertahankan.${atsWarn ? ` ${atsWarn}` : ""}`,
          );
          triggerHaptic("error");
          return;
        }
        const updated = await updateHostRoutes({ url: normalizedPrimary, fallbackUrls: [] });
        if (updated) setPrimaryUrlDraft(updated.url);
        setRouteNotice(`Rute utama terjangkau (${probe.latencyMs} ms) & disimpan.`);
      } else {
        const res = await selectBestServerRoute({
          currentUrl: normalizedPrimary,
          fallbackUrls: parsedFallbacks,
          expectedEnvironmentId: host.environmentId,
          routeMode: host.routeMode ?? "auto",
        });
        setRouteProbes(res.probes);
        if (!res.selectedUrl) {
          setRouteNotice("Semua rute baru gagal dijangkau. URL aktif saat ini tidak diubah.");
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
            ? `Rute utama tidak merespons · Disimpan & beralih ke ${res.selectedUrl}`
            : `Berhasil diuji & disimpan · Menggunakan ${res.selectedUrl}`,
        );
      }
      triggerHaptic("success");
    } catch (err) {
      setRouteNotice(err instanceof Error ? err.message : "Gagal menguji rute koneksi.");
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
      setDevicesNotice(err instanceof Error ? err.message : "Gagal memuat daftar perangkat.");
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
      setDevicesNotice(
        res.requireApproval
          ? "Persetujuan perangkat baru diaktifkan."
          : "Persetujuan perangkat baru dimatikan.",
      );
      triggerHaptic("selection");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Gagal mengubah kebijakan perangkat.";
      if (message.toLowerCase().includes("admin pin")) {
        setPendingApprovalPolicyValue(nextVal);
        setShowPolicyPinPrompt(true);
        setDevicesNotice("Masukkan Remote Admin PIN untuk mengubah kebijakan perangkat baru.");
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
      setDevicesNotice(`Perangkat "${updated.deviceName}" disetujui.`);
      triggerHaptic("success");
    } catch (err) {
      setDevicesNotice(err instanceof Error ? err.message : "Gagal menyetujui perangkat.");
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
      setDevicesNotice(`Akses perangkat "${updated.deviceName}" dicabut.`);
      triggerHaptic("warning");
    } catch (err) {
      setDevicesNotice(err instanceof Error ? err.message : "Gagal mencabut perangkat.");
      triggerHaptic("error");
    } finally {
      setDeviceActionId(null);
    }
  };

  const statusText =
    connectionState === "connected"
      ? "Terhubung · Terenkripsi"
      : connectionState === "connecting"
        ? "Menghubungkan..."
        : "Terputus";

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
        <Text style={styles.pageTitle}>Pengaturan Mobile</Text>

        {loadError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{loadError}</Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={() => void loadAll()} style={styles.pillBtn}>
              <Text style={styles.pillBtnText}>Coba Lagi</Text>
            </MotionPressable>
          </View>
        ) : null}

        {/* 0. HOST TERSIMPAN (MAC & VPS) */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>HOST TERSIMPAN ({hosts.length})</Text>
            <MotionPressable
              haptic="light"
              hitSlop={8}
              onPress={() => router.push("/?add=1")}
              style={styles.pillBtn}
            >
              <Text style={styles.pillBtnText}>+ Tambah Host</Text>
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
                            {item.mode === "vps" ? "VPS 24/7" : "Local Mac"}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.muted} numberOfLines={1}>
                        {item.url}
                      </Text>
                    </MotionPressable>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      {isActive ? (
                        <Text style={[styles.policyBadgeText, { color: palette.emerald }]}>Aktif</Text>
                      ) : (
                        <MotionPressable
                          haptic="selection"
                          onPress={() => void switchHost(key)}
                          style={styles.pillBtn}
                        >
                          <Text style={styles.pillBtnText}>Pakai</Text>
                        </MotionPressable>
                      )}
                      {hosts.length > 1 ? (
                        <MotionPressable
                          haptic="warning"
                          hitSlop={6}
                          accessibilityLabel={`Hapus host ${item.name}`}
                          onPress={() =>
                            confirmUnpairAction(item.name, () => {
                              void removeHost(key);
                            })
                          }
                          style={styles.pillBtn}
                        >
                          <Text style={[styles.pillBtnText, { color: palette.danger }]}>Hapus</Text>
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
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>SAMBUNGAN SERVER & RUTE</Text>
            <View style={styles.policyBadge}>
              <Text style={styles.policyBadgeText}>{isVpsHost ? "VPS / Domain" : "Local Mac"}</Text>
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
              <Text style={styles.pillBtnText}>{isVpsHost ? "Layar VPS" : "Layar Mac"}</Text>
            </MotionPressable>
          </View>
          <View style={styles.divider} />
          <View style={styles.kvRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.kvTitle}>Status Latensi</Text>
              <Text style={[styles.kvSub, connectionState === "connected" && { color: palette.emerald }]}>
                {statusText}
              </Text>
              {lastRouteSwitchNote ? <Text style={styles.muted}>{lastRouteSwitchNote}</Text> : null}
            </View>
            <MotionPressable
              haptic="light"
              hitSlop={8}
              accessibilityLabel="Muat ulang status host"
              onPress={() => void loadAll()}
              style={styles.pillBtn}
            >
              <MobileIcon name="rotate-ccw" size={13} color={palette.textSecondary} />
            </MotionPressable>
          </View>

          <View style={styles.divider} />
          <Text style={styles.fieldLabel}>Mode Failover Rute</Text>
          <View style={styles.themeModeRow}>
            {(
              [
                { id: "auto", label: "Auto Failover" },
                { id: "pinned", label: "Pinned (Kunci)" },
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

          <Text style={styles.fieldLabel}>URL Utama</Text>
          <TextInput
            value={primaryUrlDraft}
            onChangeText={setPrimaryUrlDraft}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://sapbot.domainku.com atau https://mac.tailnet.ts.net"
            placeholderTextColor={palette.textSubtle}
            style={styles.pinInput}
          />

          <Text style={styles.fieldLabel}>URL Cadangan (pisahkan koma)</Text>
          <TextInput
            value={fallbackDraft}
            onChangeText={setFallbackDraft}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://cadangan.domain.com, http://192.168.1.50:4820"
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
              {testingRoutes ? "Menguji Rute..." : "Simpan & Uji Rute"}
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
                      {probe.ok ? `OK · ${probe.latencyMs}ms` : probe.error || "Gagal"}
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
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>PERANGKAT AKTIF & SESI LOGIN</Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={() => void refreshDevicesOnly()}>
              <Text style={styles.linkText}>Muat Ulang</Text>
            </MotionPressable>
          </View>

          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>Wajibkan Persetujuan Perangkat Baru</Text>
              <Text style={styles.muted}>
                Login dari perangkat baru menunggu persetujuan perangkat yang sedang aktif
              </Text>
            </View>
            <HorizonSwitch
              value={requireDeviceApproval}
              palette={palette}
              accessibilityLabel="Wajibkan Persetujuan Perangkat Baru"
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
                placeholder="Remote Admin PIN (dari Mac/VPS)"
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
                  <Text style={styles.primaryCompactBtnText}>Terapkan Kebijakan</Text>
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
                  <Text style={styles.secondaryBtnText}>Batal</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}

          {!devicesLoaded ? (
            <Text style={styles.muted}>Memuat sesi perangkat...</Text>
          ) : authDevices.length === 0 ? (
            <Text style={styles.muted}>Belum ada sesi login perangkat (terhubung via token pairing).</Text>
          ) : (
            <View style={{ gap: 8 }}>
              {authDevices.map((dev) => {
                const isPending = dev.status === "pending";
                const isRevoked = dev.status === "revoked";
                const isBusy = deviceActionId === dev.id;
                const statusColor = isPending ? palette.amber : isRevoked ? palette.danger : palette.emerald;
                const statusLabel = isPending ? "Menunggu" : isRevoked ? "Dicabut" : "Aktif";
                return (
                  <View key={dev.id} style={styles.accountRow}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.accountEmail} numberOfLines={1}>
                          {dev.deviceName}
                          {dev.current ? " (Perangkat Ini)" : ""}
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
                              {isBusy ? "..." : "Setujui"}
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
                            {isBusy ? "..." : dev.current ? "Keluar Perangkat" : "Cabut"}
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
          <Text style={styles.cardEyebrow}>PREFERENSI & KEAMANAN</Text>

          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>Tema Horizon Matte Gelap</Text>
              <Text style={styles.muted}>Ubah tampilan gelap, terang, atau ikuti sistem iPhone</Text>
            </View>
            <HorizonSwitch
              value={palette.mode === "dark"}
              palette={palette}
              accessibilityLabel="Aktifkan tema Horizon gelap"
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
                { id: "system", label: "Sistem" },
                { id: "dark", label: "Gelap" },
                { id: "light", label: "Terang" },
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
              <Text style={styles.switchTitle}>Kunci PIN Aplikasi</Text>
              <Text style={styles.muted}>
                {pinEnabled
                  ? "Aktif · Ketuk tombol switch untuk kelola atau nonaktifkan PIN"
                  : "Nonaktif · Ketuk untuk mengatur PIN"}
              </Text>
            </View>
            <HorizonSwitch
              value={pinEnabled || pinEditorOpen}
              palette={palette}
              accessibilityLabel="Kunci PIN Aplikasi"
              onPress={() => {
                if (pinEnabled) {
                  setPinEditorOpen((prev) => {
                    const next = !prev;
                    if (next && !pinNotice) {
                      setPinNotice("Masukkan PIN saat ini untuk mengubah atau menonaktifkan PIN.");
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
                  placeholder="PIN Aplikasi Saat Ini"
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
                placeholder={pinEnabled ? "PIN Baru (4–12 karakter)" : "Buat PIN Baru (4–12 karakter)"}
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
                placeholder="Konfirmasi PIN Aplikasi"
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
                    {pinEnabled ? "Perbarui PIN" : "Aktifkan PIN"}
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
                      <Text style={styles.secondaryBtnText}>Nonaktifkan</Text>
                    </MotionPressable>
                    <MotionPressable haptic="selection" onPress={lockNow} style={styles.secondaryBtn}>
                      <Text style={styles.secondaryBtnText}>Kunci</Text>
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
                {isVpsHost ? "Remote Desktop Host" : "Remote Desktop Mac"}
              </Text>
              <Text style={styles.muted}>
                {serverSettings?.remoteDesktopEnabled
                  ? "Aktif · Matikan di sini untuk memutus kontrol jarak jauh"
                  : isVpsHost
                    ? "Nonaktif · Aktifkan dengan PIN Admin (atau dari kontainer/host VPS)"
                    : "Nonaktif · Ketuk untuk mengaktifkan dengan PIN Admin Remote"}
              </Text>
            </View>
            <HorizonSwitch
              value={serverSettings?.remoteDesktopEnabled ?? false}
              palette={palette}
              accessibilityLabel={isVpsHost ? "Remote Desktop Host" : "Remote Desktop Mac"}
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
                placeholder="PIN Admin Remote (4–32 karakter)"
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
                    {rdEnableBusy ? "Mengaktifkan..." : "Aktifkan Remote Desktop"}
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
                  <Text style={styles.secondaryBtnText}>Batal</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}
          {policyNotice ? <Text style={styles.policyNotice}>{policyNotice}</Text> : null}
        </View>

        {/* 3. BENTUK, WARNA & KONFIGURASI BOT (K2 · 05E) */}
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>BENTUK, WARNA & KONFIGURASI BOT</Text>
            <Text style={[styles.muted, styles.rowMetaShrink]} numberOfLines={1}>
              Default: {activeShape}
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
            <Text style={styles.muted}>Belum ada agen terhubung di host ini.</Text>
          )}

          <View style={styles.shapeRow}>
            {SETTINGS_BOT_SHAPES.map((s) => {
              const selected = activeShape === s.id;
              return (
                <MotionPressable
                  key={s.id}
                  haptic="selection"
                  accessibilityLabel={`Bentuk bot ${s.label}`}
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
                  accessibilityLabel={`Pilih warna bot ${hex}`}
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
                  Provider & Model AI ({targetProvider?.displayName ?? effectiveProviderId} ·{" "}
                  {filteredTargetModels.length}/{targetProvider?.models.length ?? 0}
                  {targetProvider?.modelSource === "live" ? " · Live" : ""})
                </Text>
                <MotionPressable
                  haptic="light"
                  hitSlop={8}
                  disabled={refreshingProviders}
                  onPress={() => void handleRefreshProviders()}
                >
                  <Text style={styles.linkText}>
                    {refreshingProviders ? "Menyegarkan..." : "Segarkan Live"}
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
                placeholder={`Cari model ${targetProvider?.displayName ?? ""} (mis. hydrogen, 5.5, gemini)...`}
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
                  <Text style={styles.muted}>Tidak ada model yang cocok dengan "{modelQuery.trim()}".</Text>
                )
              ) : null}
              <TextInput
                value={modelDraft}
                onChangeText={setModelDraft}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="ID model (mis. gemini-4-hydrogen-high / gpt-5.4)"
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />

              <Text style={styles.fieldLabel}>Instruksi Sistem ({targetAgent.name})</Text>
              <TextInput
                value={promptDraft}
                onChangeText={setPromptDraft}
                multiline
                textAlignVertical="top"
                placeholder="Tambahkan instruksi khusus untuk agen ini..."
                placeholderTextColor={palette.textSubtle}
                style={styles.promptInput}
              />

              {showAgentPinPrompt ? (
                <MotionEntrance offsetY={6} style={styles.pinBox}>
                  <Text style={styles.muted}>
                    Masukkan Remote Admin PIN untuk mengubah instruksi/provider agen istimewa ini:
                  </Text>
                  <TextInput
                    value={agentAdminPin}
                    onChangeText={setAgentAdminPin}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    maxLength={32}
                    placeholder="Remote Admin PIN (dari Mac/VPS)"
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
                        {savingAgentConfig ? "Menyimpan..." : "Simpan dengan PIN"}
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
                      <Text style={styles.secondaryBtnText}>Batal</Text>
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
                  {savingAgentConfig ? "Menyimpan..." : "Simpan Model & Instruksi"}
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
              {isVpsHost ? "TELEMETRI & KEBIJAKAN VPS" : "TELEMETRI & KEBIJAKAN MAC"}
            </Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={() => void loadAll()}>
              <Text style={styles.linkText}>Muat Ulang</Text>
            </MotionPressable>
          </View>
          {metrics ? (
            <View style={styles.metricsGrid}>
              <View style={styles.metricBox}>
                <Text style={styles.metricNum}>{metrics.loadAvg1m.toFixed(2)}</Text>
                <Text style={styles.metricSub}>Beban CPU ({metrics.cpuCores} core)</Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricNum}>{Math.round(metrics.usedMemoryPercent)}%</Text>
                <Text style={styles.metricSub}>
                  RAM ({(metrics.totalMemoryGb - metrics.freeMemoryGb).toFixed(1)}/
                  {metrics.totalMemoryGb.toFixed(0)} GB)
                </Text>
              </View>
            </View>
          ) : (
            <Text style={styles.muted}>
              {isVpsHost ? "Memuat telemetri VPS..." : "Memuat telemetri host Mac..."}
            </Text>
          )}
          <View style={styles.divider} />
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {isVpsHost ? "PIN Admin Remote (VPS)" : "PIN Admin Remote (Mac)"}
              </Text>
              <Text style={styles.muted}>
                {isVpsHost
                  ? "Untuk membuat/menaikkan izin agen, Remote Desktop, dan kebijakan VPS"
                  : "Untuk membuat/menaikkan izin agen, Remote Desktop, dan kebijakan Mac dari HP"}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={styles.policyBadge}>
                <Text style={styles.policyBadgeText}>
                  {adminPinConfigured === null ? "Cek..." : adminPinConfigured ? "Terpasang" : "Belum Diatur"}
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
                <Text style={styles.pillBtnText}>{remoteAdminPinOpen ? "Tutup" : "Kelola PIN"}</Text>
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
                  placeholder="PIN Admin Remote saat ini"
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
                      ? "Kata sandi pemilik VPS (opsional jika memakai token master)"
                      : "Kata sandi pemilik (opsional jika memakai QR/token master)"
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
                placeholder="PIN Admin Remote baru (4–32 karakter)"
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
                      ? "Menyimpan..."
                      : adminPinConfigured
                        ? "Perbarui PIN Admin"
                        : "Aktifkan PIN Admin"}
                  </Text>
                </MotionPressable>
                {adminPinConfigured ? (
                  <MotionPressable
                    haptic="warning"
                    disabled={remoteAdminPinBusy}
                    onPress={() => void handleClearRemoteAdminPin()}
                    style={[styles.secondaryBtn, remoteAdminPinBusy && styles.disabled]}
                  >
                    <Text style={styles.secondaryBtnText}>Hapus PIN Admin</Text>
                  </MotionPressable>
                ) : null}
              </View>
            </View>
          ) : null}
          {remoteAdminPinNotice ? <Text style={styles.muted}>{remoteAdminPinNotice}</Text> : null}
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {isVpsHost ? "Persetujuan Aksi Host" : "Persetujuan Aksi Mac"}
              </Text>
              <Text style={styles.muted}>
                {serverSettings?.remoteControlRequireApproval
                  ? "Wajib · Ketuk untuk ubah ke Langsung (butuh PIN Admin)"
                  : "Langsung · Ketuk untuk wajibkan persetujuan host (butuh PIN Admin)"}
              </Text>
            </View>
            <HorizonSwitch
              value={serverSettings?.remoteControlRequireApproval ?? true}
              palette={palette}
              accessibilityLabel={isVpsHost ? "Persetujuan Aksi Host" : "Persetujuan Aksi Mac"}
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
                placeholder="PIN Admin Remote (4–32 karakter)"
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
                    {rdApprovalBusy ? "Menyimpan..." : "Terapkan Kebijakan"}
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
                  <Text style={styles.secondaryBtnText}>Batal</Text>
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
                <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>PENGATURAN SUARA & HANDS-FREE</Text>
                <Text style={[styles.muted, styles.rowMetaShrink]}>
                  {personalSettings.voiceAssistantEnabled !== false ? "Aktif" : "Nonaktif"}
                </Text>
              </View>

              <View style={styles.switchRow}>
                <View style={styles.switchMeta}>
                  <Text style={styles.switchTitle}>Auto-Bacakan Jawaban (&lt;spoken&gt;)</Text>
                  <Text style={styles.muted}>Putar ringkasan suara otomatis saat app aktif</Text>
                </View>
                <HorizonSwitch
                  value={personalSettings.voiceAutoSpeak !== false}
                  palette={palette}
                  accessibilityLabel="Auto-Bacakan Jawaban"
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
                  <Text style={styles.switchTitle}>Mode Panggilan Hands-Free (&quot;Hai Sap&quot;)</Text>
                  <Text style={styles.muted}>Standby asisten suara saat memakai headset/AirPods</Text>
                </View>
                <HorizonSwitch
                  value={Boolean(personalSettings.voiceWakeWordEnabled)}
                  palette={palette}
                  accessibilityLabel="Mode Panggilan Hands-Free Hai Sap"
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
              <Text style={styles.cardEyebrow}>TRANSKRIPSI & SUARA</Text>

              <MotionPressable
                haptic="selection"
                style={styles.switchRow}
                onPress={() => {
                  const models = [
                    "whisper-turbo",
                    "whisper-small-local",
                    "openai-whisper",
                    "groq-whisper-large-v3-turbo",
                    "gemini-audio",
                  ] as const;
                  const cur = personalSettings.dictationModel ?? "whisper-turbo";
                  const idx = models.indexOf(cur as (typeof models)[number]);
                  const next = models[(idx + 1) % models.length] ?? models[0];
                  const prev = personalSettings;
                  setPersonalSettings({ ...personalSettings, dictationModel: next });
                  void client
                    ?.updatePersonalSettings({ dictationModel: next })
                    .then((u) => setPersonalSettings(u))
                    .catch(() => setPersonalSettings(prev));
                }}
              >
                <View style={styles.switchMeta}>
                  <Text style={styles.switchTitle}>Transkripsi Utama</Text>
                  <Text style={styles.muted}>Ketuk untuk memilih model Whisper / Cloud</Text>
                </View>
                <Text style={[styles.switchTitle, { color: "#00E5FF", fontSize: 12 }]}>
                  {personalSettings.dictationModel === "whisper-small-local"
                    ? "Whisper Small Lokal"
                    : personalSettings.dictationModel === "openai-whisper"
                      ? "OpenAI Whisper"
                      : personalSettings.dictationModel === "groq-whisper-large-v3-turbo"
                        ? "Groq Whisper v3"
                        : personalSettings.dictationModel === "gemini-audio"
                          ? "Gemini Audio"
                          : personalSettings.dictationModel === "elevenlabs-scribe"
                            ? "ElevenLabs Scribe"
                            : "Whisper Turbo"}
                </Text>
              </MotionPressable>

              <View style={styles.divider} />

              <View style={styles.switchRow}>
                <View style={styles.switchMeta}>
                  <Text style={styles.switchTitle}>Gelombang Suara</Text>
                  <Text style={styles.muted}>Efek visual reaktif saat merekam dan membalas</Text>
                </View>
                <Text style={[styles.switchTitle, { color: "#2CE58B", fontSize: 12 }]}>Aktif</Text>
              </View>
            </View>

            <View style={styles.voicePreviewBox}>
              <View style={styles.voicePreviewHeader}>
                <Text style={styles.voicePreviewTitle}>Pratinjau Gelombang Suara</Text>
                <Text style={styles.voicePreviewBadge}>● Aktif</Text>
              </View>
              <SpectralHorizonMobile state="thinking" level={0.82} height={84} bgColor="#030408" />
            </View>
          </>
        ) : null}

        {/* 5. PEMAKAIAN AI & KUOTA LIVE */}
        {usage ? (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardEyebrow}>PEMAKAIAN AI & KUOTA LIVE</Text>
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
                  <Text style={styles.policyBadgeText}>{refreshingUsage ? "Mengecek..." : "Segarkan"}</Text>
                </MotionPressable>
              ) : null}
            </View>
            <Text style={styles.value}>
              {usage.totalTokens.toLocaleString()} token · ${usage.totalCostUsd.toFixed(4)} USD
            </Text>
            <Text style={styles.muted}>{usage.totalTurns} giliran across semua provider</Text>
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
                                  : "Kuota",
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
                                    {leftPct}% tersisa{resetTime ? ` · ↻ ${resetTime}` : ""}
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
          onPress={() => confirmUnpairAction(host.name, () => void handleUnpair())}
        >
          <Text style={styles.dangerText}>
            {unpairing ? "Mengeluarkan..." : "Keluar & Putuskan Perangkat"}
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
