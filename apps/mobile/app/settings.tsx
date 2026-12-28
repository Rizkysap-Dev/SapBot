import type {
  AuthDeviceSession,
  ProviderAvailability,
  ServerSettings,
  SystemMetrics,
  UsageSummary,
} from "@sapbot/contracts";
import { Redirect, router, Stack } from "expo-router";
import { type ComponentRef, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { useAppPinLock } from "../src/components/AppPinLockGate";
import { MotionPressable } from "../src/components/MobileMotion";
import { HorizonShell } from "../src/components/MobileShell";
import { AuditLogSection } from "../src/components/settings/AuditLogSection";
import { BridgesWebhooksSection } from "../src/components/settings/BridgesWebhooksSection";
import { DeviceApprovalSection } from "../src/components/settings/DeviceApprovalSection";
import { EstopAndMeetingsSection } from "../src/components/settings/EstopAndMeetingsSection";
import {
  confirmUnpairAction,
  HostConnectionsSection,
} from "../src/components/settings/HostConnectionsSection";
import { McpConnectorsSection } from "../src/components/settings/McpConnectorsSection";
import {
  AppSecuritySection,
  HostTelemetryPolicySection,
} from "../src/components/settings/PinSecuritySection";
import { ProvidersVaultSection } from "../src/components/settings/ProvidersVaultSection";
import { UsageSummarySection } from "../src/components/settings/UsageSummarySection";
import { BotStyleConfigSection, VoiceHandsFreeSection } from "../src/components/settings/VoiceModelSection";
import { useHost } from "../src/context/HostContext";
import { useI18n } from "../src/i18n";
import { getPairedHostKey } from "../src/pairing";
import { createSettingsStyles } from "../src/styles/settingsStyles";
import { useHorizonPalette } from "../src/theme";

export default function SettingsScreen() {
  const { host } = useHost();
  // Remount all host-specific drafts and pending dialogs together when the selection changes.
  return <HostSettings key={host ? getPairedHostKey(host) : ""} />;
}

function HostSettings() {
  const palette = useHorizonPalette();
  const { language, setLanguage, strings, t } = useI18n();
  const styles = useMemo(() => createSettingsStyles(palette), [palette]);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [adminPinSectionY, setAdminPinSectionY] = useState(0);
  const [openPinEditorSignal, setOpenPinEditorSignal] = useState(0);
  const {
    booting,
    host,
    hosts,
    hostPlatform,
    hostVersion,
    hostVersionWarning,
    client,
    agents,
    estopStatus,
    engageEmergencyStop,
    releaseEmergencyStop,
    refreshAgents,
    connectionState,
    lastRouteSwitchNote,
    sessionAdminPin,
    setSessionAdminPin,
    personalSettings,
    refreshPersonalSettings,
    updatePersonalSettings,
    switchHost,
    removeHost,
    updateHostRoutes,
    unpair,
    subscribeEvents,
  } = useHost();
  const { pinEnabled, refreshPinStatus, lockNow } = useAppPinLock();
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const [serverSettings, setServerSettings] = useState<ServerSettings | null>(null);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [policyNotice, setPolicyNotice] = useState<string | null>(null);
  const [botStyleNotice, setBotStyleNotice] = useState<string | null>(null);

  const [authDevices, setAuthDevices] = useState<AuthDeviceSession[]>([]);
  const [requireDeviceApproval, setRequireDeviceApproval] = useState<boolean | null>(null);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [devicesNotice, setDevicesNotice] = useState<string | null>(null);
  const [remoteAdminPinNotice, setRemoteAdminPinNotice] = useState<string | null>(null);
  const [unpairing, setUnpairing] = useState(false);

  const [reload, setReload] = useState(0);
  const loadAll = () => setReload((count) => count + 1);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    const activeClient = client;
    async function load() {
      const results = await Promise.allSettled([
        activeClient.getSystemMetrics(),
        activeClient.getUsageSummary(30),
        activeClient.getServerSettings(),
        refreshPersonalSettings(),
        activeClient.getAdminPinStatus(),
        activeClient.listProviders(true),
      ]);
      if (cancelled) return;
      const [mRes, uRes, srvRes, _perRes, pinRes, provRes] = results;
      if (mRes.status === "fulfilled") setMetrics(mRes.value);
      if (uRes.status === "fulfilled") setUsage(uRes.value);
      if (srvRes.status === "fulfilled") setServerSettings(srvRes.value);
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
        if (cancelled) return;
        setDevicesNotice(null);
        setAuthDevices(devData.devices);
        setRequireDeviceApproval(devData.requireApproval);
        setDevicesLoaded(true);
      } catch {
        if (cancelled) return;
        setDevicesNotice(strings.settingsDeviceLoadFailed);
        setDevicesLoaded(true);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [
    client,
    refreshPersonalSettings,
    reload,
    strings.settingsPartialLoadError,
    strings.settingsDeviceLoadFailed,
  ]);

  useEffect(() => {
    setMetrics(null);
    setUsage(null);
    setServerSettings(null);
    setProviders([]);
    setAdminPinConfigured(null);
    setAuthDevices([]);
    setDevicesLoaded(false);
    setRequireDeviceApproval(null);
    setLoadError(null);
    setPolicyNotice(null);
    setBotStyleNotice(null);
    setDevicesNotice(null);
    setRemoteAdminPinNotice(null);
  }, [client]);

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

  const handleUnpair = async () => {
    if (unpairing) return;
    setUnpairing(true);
    try {
      if (await unpair()) router.replace("/");
    } finally {
      setUnpairing(false);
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
        ref={scrollRef}
        style={styles.flexOne}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        <Text style={styles.pageTitle}>{strings.screenSettingsTitle}</Text>

        {adminPinConfigured === false ? (
          <View
            style={[
              styles.card,
              {
                borderColor: palette.amber,
                gap: 8,
              },
            ]}
          >
            <Text style={{ fontSize: 13.5, fontWeight: "700", color: palette.text }}>
              {language === "en" ? "Remote Admin PIN Not Configured" : "PIN Admin Server Belum Diatur"}
            </Text>
            <Text style={styles.muted}>
              {language === "en"
                ? "Set a Remote Admin PIN first to unlock API keys, Vault secrets, MCP connectors, bridges, and ESTOP controls."
                : "Atur PIN Admin terlebih dahulu untuk membuka Kunci API, Brankas, konektor MCP, bridge, dan kontrol ESTOP."}
            </Text>
            <MotionPressable
              haptic="selection"
              onPress={() => {
                setOpenPinEditorSignal((n) => n + 1);
                scrollRef.current?.scrollTo({ y: Math.max(0, adminPinSectionY - 12), animated: true });
              }}
              style={[styles.primaryCompactBtn, { alignSelf: "flex-start" }]}
            >
              <Text style={styles.primaryCompactBtnText}>
                {language === "en" ? "Set Admin PIN Now →" : "Atur PIN Admin Sekarang →"}
              </Text>
            </MotionPressable>
          </View>
        ) : null}

        {loadError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{loadError}</Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={loadAll} style={styles.pillBtn}>
              <Text style={styles.pillBtnText}>{strings.retry}</Text>
            </MotionPressable>
          </View>
        ) : null}

        <HostConnectionsSection
          host={host}
          hosts={hosts}
          isVpsHost={isVpsHost}
          activeHostKey={activeHostKey}
          statusText={statusText}
          hostVersion={hostVersion}
          hostVersionWarning={hostVersionWarning}
          lastRouteSwitchNote={lastRouteSwitchNote}
          client={client}
          language={language}
          palette={palette}
          strings={strings}
          styles={styles}
          t={t}
          onSetLanguage={setLanguage}
          onUpdatePersonalSettings={updatePersonalSettings}
          onSwitchHost={switchHost}
          onRemoveHost={removeHost}
          onUpdateHostRoutes={updateHostRoutes}
          onReloadAll={loadAll}
        />

        <DeviceApprovalSection
          client={client}
          authDevices={authDevices}
          requireDeviceApproval={requireDeviceApproval}
          devicesLoaded={devicesLoaded}
          devicesNotice={devicesNotice}
          sessionAdminPin={sessionAdminPin}
          palette={palette}
          strings={strings}
          styles={styles}
          t={t}
          onSetAuthDevices={setAuthDevices}
          onSetRequireDeviceApproval={setRequireDeviceApproval}
          onSetDevicesNotice={setDevicesNotice}
          onSetSessionAdminPin={setSessionAdminPin}
          onUnpair={unpair}
        />

        <AppSecuritySection
          client={client}
          isVpsHost={isVpsHost}
          pinEnabled={pinEnabled}
          serverSettings={serverSettings}
          sessionAdminPin={sessionAdminPin}
          policyNotice={policyNotice}
          palette={palette}
          strings={strings}
          styles={styles}
          t={t}
          onUpdatePersonalSettings={updatePersonalSettings}
          onRefreshPinStatus={refreshPinStatus}
          onLockNow={lockNow}
          onSetServerSettings={setServerSettings}
          onSetSessionAdminPin={setSessionAdminPin}
          onSetPolicyNotice={setPolicyNotice}
        />

        <BotStyleConfigSection
          client={client}
          agents={agents}
          providers={providers}
          personalSettings={personalSettings}
          adminPinConfigured={adminPinConfigured}
          sessionAdminPin={sessionAdminPin}
          botStyleNotice={botStyleNotice}
          palette={palette}
          strings={strings}
          styles={styles}
          t={t}
          onSetProviders={setProviders}
          onSetBotStyleNotice={setBotStyleNotice}
          onSetSessionAdminPin={setSessionAdminPin}
          onUpdatePersonalSettings={updatePersonalSettings}
          onRefreshAgents={refreshAgents}
        />

        {client ? (
          <ProvidersVaultSection
            client={client}
            sessionAdminPin={sessionAdminPin}
            onSetSessionAdminPin={setSessionAdminPin}
            palette={palette}
            cardStyle={styles.card}
          />
        ) : null}

        <McpConnectorsSection
          client={client}
          sessionAdminPin={sessionAdminPin}
          palette={palette}
          styles={styles}
        />

        <BridgesWebhooksSection
          client={client}
          hostUrl={host?.url ?? null}
          agents={agents}
          sessionAdminPin={sessionAdminPin}
          palette={palette}
          strings={strings}
          styles={styles}
          onSetSessionAdminPin={setSessionAdminPin}
          subscribeEvents={subscribeEvents}
        />

        <EstopAndMeetingsSection
          client={client}
          agents={agents}
          estopStatus={estopStatus}
          sessionAdminPin={sessionAdminPin}
          palette={palette}
          strings={strings}
          styles={styles}
          onSetSessionAdminPin={setSessionAdminPin}
          onEngageEstop={engageEmergencyStop}
          onReleaseEstop={releaseEmergencyStop}
        />

        <View onLayout={(ev) => setAdminPinSectionY(ev.nativeEvent.layout.y)}>
          <HostTelemetryPolicySection
            client={client}
            isVpsHost={isVpsHost}
            isDeviceSession={Boolean(host?.deviceId || host?.username)}
            openPinEditorSignal={openPinEditorSignal}
            metrics={metrics}
            adminPinConfigured={adminPinConfigured}
            serverSettings={serverSettings}
            sessionAdminPin={sessionAdminPin}
            policyNotice={policyNotice}
            remoteAdminPinNotice={remoteAdminPinNotice}
            palette={palette}
            strings={strings}
            styles={styles}
            t={t}
            onReloadAll={loadAll}
            onSetAdminPinConfigured={setAdminPinConfigured}
            onSetServerSettings={setServerSettings}
            onSetSessionAdminPin={setSessionAdminPin}
            onSetPolicyNotice={setPolicyNotice}
            onSetRemoteAdminPinNotice={setRemoteAdminPinNotice}
          />
        </View>

        <AuditLogSection
          client={client}
          sessionAdminPin={sessionAdminPin}
          palette={palette}
          strings={strings}
          styles={styles}
          onSetSessionAdminPin={setSessionAdminPin}
        />

        {personalSettings ? (
          <VoiceHandsFreeSection
            client={client}
            personalSettings={personalSettings}
            agents={agents}
            isVpsHost={isVpsHost}
            palette={palette}
            strings={strings}
            styles={styles}
            onUpdatePersonalSettings={updatePersonalSettings}
          />
        ) : null}

        {usage ? (
          <UsageSummarySection
            usage={usage}
            client={client}
            refreshingUsage={refreshingUsage}
            palette={palette}
            strings={strings}
            styles={styles}
            t={t}
            onRefreshUsage={() => {
              if (!client) return;
              setRefreshingUsage(true);
              void client
                .refreshUsageSummary(30)
                .then((next) => setUsage(next))
                .catch(() => {})
                .finally(() => setRefreshingUsage(false));
            }}
          />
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
