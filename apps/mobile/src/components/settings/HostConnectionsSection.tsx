import type { PersonalSettings } from "@sapbot/contracts";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Alert, Platform, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import type { AppLanguage, MobileTranslator, SapBotMobileStrings } from "../../i18n";
import { getPairedHostKey, type PairedHostConfig } from "../../pairing";
import {
  classifyEndpointTransport,
  diagnosePairingFailure,
  getTransportSecurityNotice,
  MOBILE_CLIENT_VERSION,
  normalizeEndpointDraft,
} from "../../pairingDiagnostics";
import { probeServerRoute, type RouteProbeResult, selectBestServerRoute } from "../../routes";
import type { SettingsStyles } from "../../styles/settingsStyles";
import type { HorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import { MotionPressable, triggerHaptic } from "../MobileMotion";

export function confirmUnpairAction(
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

function normalizeDraftUrl(raw: string): string | null {
  const normalized = normalizeEndpointDraft(raw);
  return normalized || null;
}

export function HostConnectionsSection({
  host,
  hosts,
  isVpsHost,
  activeHostKey,
  statusText,
  hostVersion,
  hostVersionWarning,
  lastRouteSwitchNote,
  client,
  language,
  palette,
  strings,
  styles,
  t,
  onSetLanguage,
  onUpdatePersonalSettings,
  onSwitchHost,
  onRemoveHost,
  onUpdateHostRoutes,
  onReloadAll,
  sectionMode = "all",
}: {
  host: PairedHostConfig;
  hosts: PairedHostConfig[];
  isVpsHost: boolean;
  activeHostKey: string;
  statusText: string;
  hostVersion?: string | null;
  hostVersionWarning?: string | null;
  lastRouteSwitchNote: string | null;
  client: SapBotMobileClient | null;
  language: AppLanguage;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  t: MobileTranslator;
  onSetLanguage: (lang: AppLanguage) => Promise<void>;
  onUpdatePersonalSettings: (patch: Partial<PersonalSettings>) => Promise<PersonalSettings | null>;
  onSwitchHost: (key: string) => Promise<boolean>;
  onRemoveHost: (key: string) => Promise<boolean>;
  onUpdateHostRoutes: (patch: {
    url?: string;
    fallbackUrls?: string[];
    routeMode?: "auto" | "pinned";
  }) => Promise<PairedHostConfig | null>;
  onReloadAll: () => void;
  sectionMode?: "all" | "connections" | "language";
}) {
  const [primaryUrlDraft, setPrimaryUrlDraft] = useState(() => host.url);
  const [fallbackDraft, setFallbackDraft] = useState(() => (host.fallbackUrls ?? []).join(", "));
  const [routeProbes, setRouteProbes] = useState<RouteProbeResult[]>([]);
  const [testingRoutes, setTestingRoutes] = useState(false);
  const [routeNotice, setRouteNotice] = useState<string | null>(null);

  useEffect(() => {
    setPrimaryUrlDraft(host.url);
  }, [host.url]);

  useEffect(() => {
    setFallbackDraft((host.fallbackUrls ?? []).join(", "));
  }, [host.fallbackUrls]);

  useEffect(() => {
    setRouteProbes([]);
    setRouteNotice(null);
  }, [activeHostKey]);

  const routeTransportNotice = useMemo(
    () =>
      getTransportSecurityNotice(
        [primaryUrlDraft, ...fallbackDraft.split(/[\s,\n]+/).filter(Boolean)],
        Platform.OS,
        language,
      ),
    [primaryUrlDraft, fallbackDraft, language],
  );

  const handleSetRouteMode = async (mode: "auto" | "pinned") => {
    setRouteNotice(null);
    if (!(await onUpdateHostRoutes({ routeMode: mode }))) return;
    setRouteNotice(mode === "auto" ? strings.settingsRouteAutoNotice : strings.settingsRoutePinnedNotice);
    triggerHaptic("selection");
  };

  const handleSaveAndTestRoutes = async () => {
    if (testingRoutes) return;
    const normalizedPrimary = normalizeDraftUrl(primaryUrlDraft);
    if (!normalizedPrimary) {
      setRouteNotice(strings.settingsInvalidPrimaryUrl);
      triggerHaptic("error");
      return;
    }
    const primaryTransport = classifyEndpointTransport(normalizedPrimary);
    if (!primaryTransport.allowed) {
      setRouteNotice(diagnosePairingFailure("insecure-public-http", language).message);
      triggerHaptic("error");
      return;
    }
    const parsedFallbacks = fallbackDraft
      .split(/[\s,\n]+/)
      .map((item) => normalizeDraftUrl(item))
      .filter((item): item is string => Boolean(item));
    for (const fb of parsedFallbacks) {
      if (!classifyEndpointTransport(fb).allowed) {
        setRouteNotice(diagnosePairingFailure("insecure-public-http", language).message);
        triggerHaptic("error");
        return;
      }
    }
    setTestingRoutes(true);
    setRouteNotice(null);
    try {
      if (parsedFallbacks.length === 0) {
        const probe = await probeServerRoute(normalizedPrimary, {
          expectedEnvironmentId: host.environmentId,
        });
        setRouteProbes([probe]);
        if (!probe.ok) {
          const base = t("settingsRoutePrimaryFailed", {
            error: diagnosePairingFailure(probe.error ?? "Offline", language).message,
          });
          setRouteNotice(routeTransportNotice ? `${base} ${routeTransportNotice.message}` : base);
          triggerHaptic("error");
          return;
        }
        const updated = await onUpdateHostRoutes({ url: normalizedPrimary, fallbackUrls: [] });
        if (!updated) return;
        setPrimaryUrlDraft(updated.url);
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
        const updated = await onUpdateHostRoutes({ url: res.selectedUrl, fallbackUrls: nextFallbacks });
        if (!updated) return;
        setPrimaryUrlDraft(updated.url);
        setRouteNotice(
          res.switched
            ? t("settingsRouteSwitched", { url: res.selectedUrl })
            : t("settingsRouteTestedOk", { url: res.selectedUrl }),
        );
      }
      triggerHaptic("success");
    } catch (err) {
      setRouteNotice(diagnosePairingFailure(err, language).message);
      triggerHaptic("error");
    } finally {
      setTestingRoutes(false);
    }
  };

  const showLanguage = sectionMode === "all" || sectionMode === "language";
  const showConnections = sectionMode === "all" || sectionMode === "connections";

  return (
    <>
      {showLanguage ? (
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
                  onPress={() => {
                    void onSetLanguage(opt.id);
                    if (client) {
                      void onUpdatePersonalSettings({ language: opt.id }).catch(() => {});
                    }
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
        </View>
      ) : null}

      {showConnections ? (
        <>
          {/* 0. SAVED HOSTS (MAC & VPS) */}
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
                          if (!isActive) void onSwitchHost(key);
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
                            onPress={() => void onSwitchHost(key)}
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
                                void onRemoveHost(key);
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
                <Text style={styles.muted}>
                  {strings.settingsHostVersionLabel}: {hostVersion ? `v${hostVersion}` : "—"} · App v
                  {MOBILE_CLIENT_VERSION}
                </Text>
                {hostVersionWarning ? (
                  <Text style={[styles.muted, { color: palette.amber }]}>{hostVersionWarning}</Text>
                ) : null}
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
                <Text
                  style={[
                    styles.kvSub,
                    statusText === strings.settingsConnectedEncrypted && { color: palette.emerald },
                  ]}
                >
                  {statusText}
                </Text>
                {lastRouteSwitchNote ? <Text style={styles.muted}>{lastRouteSwitchNote}</Text> : null}
              </View>
              <MotionPressable
                haptic="light"
                hitSlop={8}
                accessibilityLabel={strings.settingsReloadHostStatusA11y}
                onPress={onReloadAll}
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
              returnKeyType="done"
              onSubmitEditing={() => {
                if (!testingRoutes) void handleSaveAndTestRoutes();
              }}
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
              returnKeyType="done"
              onSubmitEditing={() => {
                if (!testingRoutes) void handleSaveAndTestRoutes();
              }}
              placeholder="https://backup.domain.com, http://192.168.1.50:4820"
              placeholderTextColor={palette.textSubtle}
              style={styles.pinInput}
            />
            {routeTransportNotice ? (
              <Text
                style={[
                  styles.muted,
                  { color: routeTransportNotice.tone === "error" ? palette.danger : palette.amber },
                ]}
              >
                {routeTransportNotice.message}
              </Text>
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
                        style={[
                          styles.policyBadgeText,
                          { color: probe.ok ? palette.emerald : palette.danger },
                        ]}
                      >
                        {probe.ok
                          ? `OK · ${probe.latencyMs}ms`
                          : probe.error || strings.settingsRouteFailLabel}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </>
      ) : null}
    </>
  );
}
