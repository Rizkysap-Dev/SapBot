import type {
  AuthDeviceSession,
  ProviderAvailability,
  ServerSettings,
  SystemMetrics,
  UsageSummary,
} from "@sapbot/contracts";
import { Redirect, router, Stack } from "expo-router";
import { type ComponentRef, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { useAppPinLock } from "../src/components/AppPinLockGate";
import { MobileIcon } from "../src/components/MobileIcons";
import { MotionEntrance, MotionPressable } from "../src/components/MobileMotion";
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
import {
  buildCategoryLiveSummary,
  filterSettingsCategories,
  getSettingsCategoryById,
  type SettingsCategoryId,
  type SettingsSummaryTone,
} from "../src/components/settings/settingsCategories";
import { UsageSummarySection } from "../src/components/settings/UsageSummarySection";
import { BotStyleConfigSection, VoiceHandsFreeSection } from "../src/components/settings/VoiceModelSection";
import { useHost } from "../src/context/HostContext";
import { useI18n } from "../src/i18n";
import { getPairedHostKey } from "../src/pairing";
import { createSettingsStyles } from "../src/styles/settingsStyles";
import { useHorizonPalette, useMobileThemePreference } from "../src/theme";

export default function SettingsScreen() {
  const { host } = useHost();
  // Remount all host-specific drafts, navigation state, and pending dialogs when the host changes.
  return <HostSettings key={host ? getPairedHostKey(host) : ""} />;
}

function HostSettings() {
  const palette = useHorizonPalette();
  const themePref = useMobileThemePreference?.() ?? "system";
  const { language, setLanguage, strings, t } = useI18n();
  const isEn = language === "en";
  const styles = useMemo(() => createSettingsStyles(palette), [palette]);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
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
  const { pinEnabled = false, locked = false, refreshPinStatus, lockNow } = useAppPinLock();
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
    setActiveCategory(null);
    setSearchQuery("");
    setOpenPinEditorSignal(0);
  }, [client]);

  useEffect(() => {
    if (!locked) return;
    setActiveCategory(null);
    setSearchQuery("");
    setOpenPinEditorSignal(0);
  }, [locked]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [activeCategory]);

  useEffect(() => {
    if (Platform.OS !== "android" || !activeCategory) return;
    if (typeof BackHandler?.addEventListener !== "function") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setActiveCategory(null);
      return true;
    });
    return () => sub.remove();
  }, [activeCategory]);

  const filteredCategories = useMemo(() => filterSettingsCategories(searchQuery), [searchQuery]);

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

  const summaryInput = {
    language,
    hostName: host.name,
    hostCount: hosts.length,
    connectionState,
    authDevices,
    pinEnabled,
    adminPinConfigured,
    estopStatus,
    serverSettings,
    themePreference: themePref,
    personalSettings,
    providers,
    usage,
    metrics,
  };

  const getToneDotColor = (tone: SettingsSummaryTone): string | null => {
    if (tone === "ok") return palette.emerald;
    if (tone === "warn") return palette.amber;
    if (tone === "danger") return palette.danger;
    return null;
  };

  const getToneTextStyle = (tone: SettingsSummaryTone) => {
    if (tone === "ok") return styles.menuSummaryOk;
    if (tone === "warn") return styles.menuSummaryWarn;
    if (tone === "danger") return styles.menuSummaryDanger;
    return null;
  };

  const activeCategoryDef = activeCategory ? getSettingsCategoryById(activeCategory) : null;
  const trimmedSearch = searchQuery.trim();

  const renderUnpairButton = () => (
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
  );

  const renderCategoryContent = (categoryId: SettingsCategoryId) => {
    switch (categoryId) {
      case "host_devices":
        return (
          <>
            <HostConnectionsSection
              sectionMode="connections"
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
            {renderUnpairButton()}
          </>
        );

      case "security_pin":
        return (
          <>
            <AppSecuritySection
              sectionMode="security"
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
            <HostTelemetryPolicySection
              sectionMode="security"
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
            <EstopAndMeetingsSection
              sectionMode="estop"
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
          </>
        );

      case "appearance_voice":
        return (
          <>
            <AppSecuritySection
              sectionMode="theme"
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
            <HostConnectionsSection
              sectionMode="language"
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
          </>
        );

      case "providers_vault":
        return (
          <>
            {client ? (
              <ProvidersVaultSection
                client={client}
                sessionAdminPin={sessionAdminPin}
                onSetSessionAdminPin={setSessionAdminPin}
                palette={palette}
                cardStyle={styles.card}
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
          </>
        );

      case "connectors_bridges":
        return (
          <>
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
          </>
        );

      case "meetings_audit":
        return (
          <>
            <EstopAndMeetingsSection
              sectionMode="meetings"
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
            <AuditLogSection
              client={client}
              sessionAdminPin={sessionAdminPin}
              palette={palette}
              strings={strings}
              styles={styles}
              onSetSessionAdminPin={setSessionAdminPin}
            />
            <HostTelemetryPolicySection
              sectionMode="diagnostics"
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
          </>
        );
    }
  };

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
        {activeCategoryDef ? (
          <MotionEntrance key={activeCategoryDef.id} offsetY={6} style={{ gap: 12 }}>
            <View style={styles.detailHeader}>
              <MotionPressable
                haptic="selection"
                accessibilityRole="button"
                accessibilityLabel={isEn ? "Back to Settings" : "Kembali ke Pengaturan"}
                onPress={() => setActiveCategory(null)}
                style={styles.backBtn}
              >
                <Text style={styles.backBtnText}>{isEn ? "← Settings" : "← Pengaturan"}</Text>
              </MotionPressable>
              <Text style={styles.detailTitle}>
                {isEn ? activeCategoryDef.titleEn : activeCategoryDef.titleId}
              </Text>
              <Text style={styles.detailSubtitle}>
                {isEn ? activeCategoryDef.descriptionEn : activeCategoryDef.descriptionId}
              </Text>
            </View>

            {loadError ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{loadError}</Text>
                <MotionPressable haptic="light" hitSlop={8} onPress={loadAll} style={styles.pillBtn}>
                  <Text style={styles.pillBtnText}>{strings.retry}</Text>
                </MotionPressable>
              </View>
            ) : null}

            {renderCategoryContent(activeCategoryDef.id)}
          </MotionEntrance>
        ) : (
          <>
            <Text style={styles.pageTitle}>{strings.screenSettingsTitle}</Text>

            <View style={styles.searchBar}>
              <MobileIcon name="search" size={16} color={palette.textMuted} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={isEn ? "Search settings..." : "Cari pengaturan..."}
                placeholderTextColor={palette.textSubtle}
                accessibilityLabel={isEn ? "Search settings" : "Cari pengaturan"}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                style={styles.searchInput}
              />
              {searchQuery.length > 0 ? (
                <MotionPressable
                  haptic="selection"
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={isEn ? "Clear search" : "Hapus pencarian"}
                  onPress={() => setSearchQuery("")}
                  style={styles.searchClearBtn}
                >
                  <MobileIcon name="x" size={13} color={palette.text} />
                </MotionPressable>
              ) : null}
            </View>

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
                  {isEn ? "Remote Admin PIN Not Configured" : "PIN Admin Server Belum Diatur"}
                </Text>
                <Text style={styles.muted}>
                  {isEn
                    ? "Set a Remote Admin PIN first to unlock API keys, Vault secrets, MCP connectors, bridges, and ESTOP controls."
                    : "Atur PIN Admin terlebih dahulu untuk membuka Kunci API, Brankas, konektor MCP, bridge, dan kontrol ESTOP."}
                </Text>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    setActiveCategory("security_pin");
                    setOpenPinEditorSignal((n) => n + 1);
                  }}
                  style={[styles.primaryCompactBtn, { alignSelf: "flex-start" }]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {isEn ? "Set Admin PIN Now →" : "Atur PIN Admin Sekarang →"}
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

            {filteredCategories.length === 0 ? (
              <View style={styles.emptySearchCard}>
                <Text style={styles.kvTitle}>
                  {isEn
                    ? `No settings match "${trimmedSearch}"`
                    : `Tidak ada pengaturan yang cocok dengan "${trimmedSearch}"`}
                </Text>
                <Text style={styles.muted}>
                  {isEn
                    ? "Try searching for PIN, Face ID, theme, WhatsApp, vault, or diagnostics."
                    : "Coba cari PIN, Face ID, tema, WhatsApp, brankas, atau diagnostik."}
                </Text>
                <MotionPressable haptic="selection" onPress={() => setSearchQuery("")} style={styles.pillBtn}>
                  <Text style={styles.pillBtnText}>{isEn ? "Clear search" : "Hapus pencarian"}</Text>
                </MotionPressable>
              </View>
            ) : (
              <View style={styles.menuGroup}>
                {filteredCategories.map(({ category, matchedItems }, idx) => {
                  const title = isEn ? category.titleEn : category.titleId;
                  const summary = buildCategoryLiveSummary(category.id, summaryInput);
                  const dotColor = getToneDotColor(summary.tone);
                  const toneTextStyle = getToneTextStyle(summary.tone);
                  const matchLabels = matchedItems
                    .slice(0, 3)
                    .map((item) => (isEn ? item.labelEn : item.labelId));

                  return (
                    <View key={category.id}>
                      {idx > 0 ? <View style={styles.menuDivider} /> : null}
                      <MotionPressable
                        haptic="selection"
                        accessibilityRole="button"
                        accessibilityLabel={title}
                        onPress={() => setActiveCategory(category.id)}
                        style={styles.menuRow}
                      >
                        <View style={styles.menuIconTile}>
                          <MobileIcon
                            name={category.icon}
                            size={18}
                            color={summary.tone === "danger" ? palette.danger : palette.text}
                          />
                        </View>
                        <View style={styles.menuBody}>
                          <Text style={styles.menuTitle} numberOfLines={1}>
                            {title}
                          </Text>
                          <View style={styles.menuSummaryRow}>
                            {dotColor ? (
                              <View style={[styles.menuStatusDot, { backgroundColor: dotColor }]} />
                            ) : null}
                            <Text style={[styles.menuSummaryText, toneTextStyle]} numberOfLines={1}>
                              {summary.text}
                            </Text>
                          </View>
                          {trimmedSearch.length > 0 && matchLabels.length > 0 ? (
                            <Text style={styles.menuMatchHint} numberOfLines={1}>
                              {isEn ? "Matches: " : "Cocok: "}
                              {matchLabels.join(" · ")}
                            </Text>
                          ) : null}
                        </View>
                        <MobileIcon name="chevron-right" size={16} color={palette.textMuted} />
                      </MotionPressable>
                    </View>
                  );
                })}
              </View>
            )}

            {trimmedSearch.length === 0 ? renderUnpairButton() : null}
          </>
        )}
      </ScrollView>
    </HorizonShell>
  );
}
