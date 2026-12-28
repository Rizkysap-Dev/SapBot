import { LinearGradient } from "expo-linear-gradient";
import { router, usePathname } from "expo-router";
import {
  type ComponentRef,
  type PropsWithChildren,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";
import { diagnosePairingFailure } from "../pairingDiagnostics";
import { useHorizonPalette } from "../theme";
import { useMeasuredKeyboardPadding } from "./KeyboardSheetModal";
import { MobileIcon, type MobileIconName } from "./MobileIcons";
import { MobileInboxModal } from "./MobileInboxModal";
import { MotionPressable, MotionPulseDot } from "./MobileMotion";
import { MobileVoiceHudTrigger } from "./MobileVoiceHudModal";
import { SapBotMark } from "./SapBotMark";

export type MobileDockTab = "hub" | "chat" | "channels" | "desktop" | "settings";

interface HorizonShellProps {
  activeDock: MobileDockTab;
  onSelectDock?: (tab: MobileDockTab) => void;
  hostPillLabel?: string;
  hostPillTone?: "connected" | "connecting" | "warning" | "disconnected";
  onBack?: () => void;
  hideDock?: boolean;
  avoidKeyboard?: boolean;
}

const DOCK_ITEMS: Array<{ id: MobileDockTab; icon: MobileIconName }> = [
  { id: "hub", icon: "compass" },
  { id: "chat", icon: "message-square" },
  { id: "channels", icon: "users" },
  { id: "desktop", icon: "monitor" },
  { id: "settings", icon: "settings" },
];

export function HorizonShell({
  activeDock,
  onSelectDock,
  hostPillLabel,
  hostPillTone,
  onBack,
  hideDock = false,
  avoidKeyboard = true,
  children,
}: PropsWithChildren<HorizonShellProps>) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const pathname = usePathname();
  const {
    host,
    client,
    hostPlatform,
    connectionState,
    authError,
    agents,
    activeAgentId,
    estopStatus,
    pendingInteractions,
    unreadNotificationCount,
    outboxItems,
    sessionAdminPin,
    setSessionAdminPin,
    refreshAgents,
    unpair,
  } = useHost();
  const [inboxOpen, setInboxOpen] = useState(false);
  const [resumePinDraft, setResumePinDraft] = useState("");
  const [resumeBusy, setResumeBusy] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [unpairBusy, setUnpairBusy] = useState(false);
  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const resumeBusySessionRef = useRef<number | null>(null);
  const unpairBusySessionRef = useRef<number | null>(null);
  const languageRef = useRef(language);
  languageRef.current = language;
  const bellBadgeCount = unreadNotificationCount + pendingInteractions.length + outboxItems.length;
  const showHostHeaderActions = Boolean(host && !hideDock);
  const isLight = palette.mode === "light";
  const isVpsHost = host?.mode === "vps" || hostPlatform === "linux";
  const { width: windowWidth } = useWindowDimensions();
  const tabletMaxWidthStyle = windowWidth >= 768 || Platform.OS === "web" ? styles.tabletMaxWidth : undefined;
  const rootRef = useRef<ComponentRef<typeof View> | null>(null);
  const { keyboardVisible, keyboardPadding } = useMeasuredKeyboardPadding(rootRef, avoidKeyboard);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      resumeBusySessionRef.current = null;
      unpairBusySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    sessionRef.current += 1;
    resumeBusySessionRef.current = null;
    unpairBusySessionRef.current = null;
    setInboxOpen(false);
    setResumePinDraft("");
    setResumeBusy(false);
    setResumeError(null);
    setUnpairBusy(false);
  }, [client, host?.id, hideDock]);

  const handleResumeBridge = async () => {
    if (!client) return;
    const session = sessionRef.current;
    if (resumeBusy || resumeBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    const activeSetSessionAdminPin = setSessionAdminPin;
    const activeRefreshAgents = refreshAgents;
    resumeBusySessionRef.current = session;
    setResumeBusy(true);
    setResumeError(null);
    const pin = resumePinDraft.trim() || sessionAdminPin || undefined;
    try {
      await activeClient.setBridgePaused(false, pin);
      if (!isCurrentSession()) return;
      if (pin) activeSetSessionAdminPin(pin);
      setResumePinDraft("");
      await activeRefreshAgents().catch(() => {});
    } catch (err) {
      if (!isCurrentSession()) return;
      setResumeError(
        err instanceof Error
          ? err.message
          : languageRef.current === "en"
            ? "Failed to resume bridge."
            : "Gagal melanjutkan bridge.",
      );
    } finally {
      if (resumeBusySessionRef.current === session) resumeBusySessionRef.current = null;
      if (isCurrentSession()) setResumeBusy(false);
    }
  };

  const handleSignOutHost = async () => {
    const session = sessionRef.current;
    if (unpairBusy || unpairBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeUnpair = unpair;
    unpairBusySessionRef.current = session;
    setUnpairBusy(true);
    try {
      const removed = await activeUnpair();
      if (!isCurrentSession()) return;
      if (removed) router.replace("/");
    } catch {
      // Unpair failure is non-fatal; user can retry or reconnect.
    } finally {
      if (unpairBusySessionRef.current === session) unpairBusySessionRef.current = null;
      if (isCurrentSession()) setUnpairBusy(false);
    }
  };

  const resolvedTone =
    hostPillTone ??
    (!host
      ? "warning"
      : connectionState === "connected"
        ? "connected"
        : connectionState === "connecting"
          ? "connecting"
          : "disconnected");

  const resolvedLabel =
    hostPillLabel ??
    (!host
      ? strings.hostNotPaired
      : connectionState === "connected"
        ? isVpsHost
          ? strings.hostVpsOnline
          : strings.hostMacOnline
        : connectionState === "connecting"
          ? strings.hostConnecting
          : strings.hostDisconnected);

  const dotColor =
    resolvedTone === "connected"
      ? palette.emerald
      : resolvedTone === "connecting" || resolvedTone === "warning"
        ? palette.amber
        : palette.danger;

  const authAlert = host && authError && !hideDock ? diagnosePairingFailure(authError, language) : null;
  const firstPending = pendingInteractions[0] ?? null;
  const onPendingAgentChat =
    firstPending !== null &&
    (pathname === `/chat/${firstPending.agentId}` ||
      pathname === `/chat/${encodeURIComponent(firstPending.agentId)}`);
  const showPendingBanner = Boolean(host && firstPending && !hideDock && !onPendingAgentChat);

  const handleDockPress = (tab: MobileDockTab) => {
    if (onSelectDock) {
      onSelectDock(tab);
      return;
    }
    if (tab === activeDock) {
      return;
    }
    if (!host) {
      if (tab === "hub") {
        router.replace("/");
      }
      return;
    }
    if (tab === "hub") {
      router.replace("/agents");
    } else if (tab === "channels") {
      router.replace({ pathname: "/agents", params: { tab: "channels" } });
    } else if (tab === "chat") {
      const targetId =
        (activeAgentId && agents.some((a) => a.id === activeAgentId) ? activeAgentId : null) ?? agents[0]?.id;
      if (targetId) {
        router.replace(`/chat/${encodeURIComponent(targetId)}`);
      } else {
        router.replace("/agents");
      }
    } else if (tab === "desktop") {
      router.replace("/remote-desktop");
    } else if (tab === "settings") {
      router.replace("/settings");
    }
  };

  const gradientColors = isLight
    ? (["#F6F7FB", "#F1F3FA", "#E0E5FA", "#C4D0FC"] as const)
    : (["#05060A", "#090B1A", "#1F2278", "#4456F5", "#8AA8FF"] as const);
  const gradientLocations = isLight ? ([0, 0.58, 0.85, 1] as const) : ([0, 0.44, 0.72, 0.91, 1] as const);

  return (
    <View
      ref={rootRef}
      collapsable={false}
      style={[
        styles.root,
        {
          backgroundColor: isLight ? "#ECEEF2" : "#08090A",
          paddingBottom: keyboardPadding,
        },
      ]}
    >
      <View style={[styles.stageContainer, (hideDock || keyboardVisible) && styles.stageContainerFlush]}>
        <LinearGradient
          colors={[...gradientColors]}
          locations={[...gradientLocations]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={[styles.stageGradient, keyboardVisible && styles.stageGradientKeyboard]}
        >
          <SafeAreaView
            edges={hideDock && !keyboardVisible ? ["top", "bottom"] : ["top"]}
            style={[styles.safeTop, tabletMaxWidthStyle]}
          >
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                {onBack ? (
                  <MotionPressable
                    accessibilityLabel={strings.back}
                    haptic="light"
                    onPress={onBack}
                    hitSlop={10}
                    style={styles.backBtn}
                  >
                    <MobileIcon name="chevron-left" size={20} color={palette.text} />
                  </MotionPressable>
                ) : null}
                <SapBotMark size={26} pulse={resolvedTone === "connecting"} />
                <Text numberOfLines={1} style={[styles.brandText, { color: palette.text }]}>
                  SapBot Mobile
                </Text>
              </View>

              <View style={styles.headerRight}>
                {showHostHeaderActions ? (
                  <>
                    <MotionPressable
                      haptic="light"
                      accessibilityRole="button"
                      accessibilityLabel={t("Notifications & Push Inbox", "Notifikasi & Push Inbox")}
                      onPress={() => setInboxOpen(true)}
                      style={[
                        styles.backBtn,
                        {
                          backgroundColor: isLight ? "#FFFFFF" : "#141518",
                          borderColor: isLight ? "#E2E4E9" : "#24252B",
                          borderWidth: 1,
                          borderRadius: 999,
                          padding: 6,
                          position: "relative",
                        },
                      ]}
                    >
                      <MobileIcon name="bell" size={15} color={palette.text} />
                      {bellBadgeCount > 0 ? (
                        <View
                          style={{
                            position: "absolute",
                            top: -4,
                            right: -4,
                            minWidth: 16,
                            height: 16,
                            borderRadius: 8,
                            backgroundColor: palette.dangerSolid,
                            alignItems: "center",
                            justifyContent: "center",
                            paddingHorizontal: 3,
                          }}
                        >
                          <Text style={{ color: palette.onDanger, fontSize: 9, fontWeight: "800" }}>
                            {bellBadgeCount > 99 ? "99+" : bellBadgeCount}
                          </Text>
                        </View>
                      ) : null}
                    </MotionPressable>
                    <MobileVoiceHudTrigger disabled={connectionState !== "connected"} />
                  </>
                ) : null}

                <View
                  style={[
                    styles.hostPill,
                    {
                      backgroundColor: isLight ? "#FFFFFF" : "#141518",
                      borderColor: isLight ? "#E2E4E9" : "#24252B",
                    },
                  ]}
                >
                  <MotionPulseDot
                    color={dotColor}
                    size={6.5}
                    active={resolvedTone === "connected" || resolvedTone === "connecting"}
                  />
                  <Text
                    numberOfLines={1}
                    style={[styles.hostPillText, { color: isLight ? "#0F1013" : "#E4E4E7" }]}
                  >
                    {resolvedLabel}
                  </Text>
                </View>
              </View>
            </View>
            {authAlert ? (
              <View
                style={[
                  styles.authAlertBanner,
                  {
                    backgroundColor: authAlert.isPaused
                      ? isLight
                        ? "#FFFBEB"
                        : "#2A1F09"
                      : isLight
                        ? "#FEF2F2"
                        : "#2C0B12",
                    borderColor: authAlert.isPaused ? palette.amber : palette.danger,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.authAlertText,
                    {
                      color: authAlert.isPaused ? palette.text : isLight ? "#991B1B" : "#FECDD3",
                    },
                  ]}
                >
                  {authAlert.message}
                </Text>
                {authAlert.isPaused && client ? (
                  <View style={[styles.authAlertActions, { flexDirection: "column", alignItems: "stretch" }]}>
                    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                      <TextInput
                        value={resumePinDraft}
                        onChangeText={setResumePinDraft}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!resumeBusy}
                        placeholder={
                          language === "en" ? "Admin PIN (if required)" : "PIN Admin (jika diminta)"
                        }
                        placeholderTextColor={palette.textSubtle}
                        style={{
                          flex: 1,
                          borderWidth: 1,
                          borderColor: palette.borderStrong,
                          borderRadius: 8,
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          fontSize: 12,
                          color: palette.text,
                          backgroundColor: palette.surface,
                        }}
                      />
                      <MotionPressable
                        haptic="medium"
                        disabled={resumeBusy}
                        onPress={() => void handleResumeBridge()}
                        style={[
                          styles.authAlertBtn,
                          { backgroundColor: palette.dockActiveBg, borderColor: palette.dockActiveBg },
                        ]}
                      >
                        <Text style={[styles.authAlertBtnText, { color: palette.dockActiveFg }]}>
                          {resumeBusy ? "..." : language === "en" ? "Resume Bridge" : "Lanjutkan Bridge"}
                        </Text>
                      </MotionPressable>
                    </View>
                    {resumeError ? (
                      <Text style={{ fontSize: 11.5, color: palette.danger }}>{resumeError}</Text>
                    ) : null}
                  </View>
                ) : null}
                {authAlert.isRevokedOrUnauthorized ? (
                  <View style={styles.authAlertActions}>
                    <MotionPressable
                      haptic="light"
                      accessibilityRole="button"
                      accessibilityLabel={strings.shellReconnectHostAction}
                      onPress={() => router.push("/?add=1")}
                      style={[
                        styles.authAlertBtn,
                        { backgroundColor: palette.dockActiveBg, borderColor: palette.dockActiveBg },
                      ]}
                    >
                      <Text style={[styles.authAlertBtnText, { color: palette.dockActiveFg }]}>
                        {strings.shellReconnectHostAction}
                      </Text>
                    </MotionPressable>
                    <MotionPressable
                      haptic="warning"
                      disabled={unpairBusy}
                      accessibilityRole="button"
                      accessibilityLabel={strings.shellSignOutHostAction}
                      onPress={() => void handleSignOutHost()}
                      style={[
                        styles.authAlertBtn,
                        { backgroundColor: palette.surface, borderColor: palette.borderStrong },
                      ]}
                    >
                      <Text style={[styles.authAlertBtnText, { color: palette.danger }]}>
                        {strings.shellSignOutHostAction}
                      </Text>
                    </MotionPressable>
                  </View>
                ) : null}
              </View>
            ) : estopStatus?.engaged && !hideDock ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push("/settings")}
                style={[
                  styles.pendingBanner,
                  {
                    backgroundColor: isLight ? "#FEF2F2" : "#2C0B12",
                    borderColor: palette.danger,
                  },
                ]}
              >
                <MotionPulseDot color={palette.danger} size={7} active />
                <Text
                  numberOfLines={1}
                  style={[styles.pendingBannerText, { color: isLight ? "#991B1B" : "#FECDD3" }]}
                >
                  {strings.estopEngagedBanner}
                </Text>
                <MobileIcon name="chevron-right" size={14} color={palette.danger} />
              </Pressable>
            ) : showPendingBanner && firstPending ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={strings.pendingApprovalA11y}
                onPress={() => {
                  if (firstPending.channelId) {
                    router.push(
                      `/agents?tab=channels&channelId=${encodeURIComponent(firstPending.channelId)}`,
                    );
                    return;
                  }
                  router.push(`/chat/${encodeURIComponent(firstPending.agentId)}`);
                }}
                style={[
                  styles.pendingBanner,
                  {
                    backgroundColor: isLight ? "#FFFBEB" : "#2A1F09",
                    borderColor: palette.amber,
                  },
                ]}
              >
                <MotionPulseDot color={palette.amber} size={7} active />
                <Text numberOfLines={1} style={[styles.pendingBannerText, { color: palette.text }]}>
                  {t("pendingApprovalBanner", { count: pendingInteractions.length })}
                </Text>
                <MobileIcon name="chevron-right" size={14} color={palette.amber} />
              </Pressable>
            ) : null}
          </SafeAreaView>

          <View style={[styles.body, tabletMaxWidthStyle]}>{children}</View>
        </LinearGradient>
      </View>

      {!hideDock && !keyboardVisible ? (
        <SafeAreaView
          edges={["bottom"]}
          style={[
            styles.dockBar,
            {
              backgroundColor: isLight ? "#FFFFFF" : "#08090A",
              borderTopColor: isLight ? "#E2E4E9" : "#16171C",
            },
          ]}
        >
          <View style={[styles.dockInner, tabletMaxWidthStyle]}>
            {DOCK_ITEMS.map((item) => {
              const active = activeDock === item.id;
              const disabled = !host && item.id !== "hub";
              const bg = active ? (isLight ? "#0F1013" : "#FFFFFF") : isLight ? "#F1F2F5" : "#141518";
              const border = active ? (isLight ? "#0F1013" : "#FFFFFF") : isLight ? "#E2E4E9" : "#24252B";
              const fg = active ? (isLight ? "#FFFFFF" : "#08090A") : isLight ? "#4E5058" : "#949BB0";
              const itemLabel =
                item.id === "hub"
                  ? strings.dockHub
                  : item.id === "chat"
                    ? strings.dockChat
                    : item.id === "channels"
                      ? strings.dockChannels
                      : item.id === "desktop"
                        ? isVpsHost
                          ? strings.dockVpsScreen
                          : strings.dockMacScreen
                        : strings.dockSettings;

              return (
                <MotionPressable
                  key={item.id}
                  accessibilityLabel={itemLabel}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active, disabled }}
                  hitSlop={6}
                  disabled={disabled}
                  haptic="selection"
                  onPress={() => handleDockPress(item.id)}
                  style={[
                    styles.dockCircle,
                    { backgroundColor: bg, borderColor: border },
                    disabled && styles.dockDisabled,
                  ]}
                >
                  <MobileIcon name={item.icon} size={18} color={fg} />
                </MotionPressable>
              );
            })}
          </View>
        </SafeAreaView>
      ) : null}
      {showHostHeaderActions ? (
        <MobileInboxModal visible={inboxOpen} onClose={() => setInboxOpen(false)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  stageContainer: {
    flex: 1,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    overflow: "hidden",
  },
  stageContainerFlush: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  stageGradient: {
    flex: 1,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  stageGradientKeyboard: {
    paddingBottom: 8,
  },
  safeTop: {},
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingTop: 6,
    paddingBottom: 12,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerRight: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  backBtn: {
    marginRight: 2,
    padding: 2,
  },
  brandText: {
    flexShrink: 1,
    fontSize: 15.5,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  hostPill: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 99,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  hostDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 99,
  },
  hostPillText: {
    fontSize: 11,
    fontWeight: "600",
  },
  pendingBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    marginBottom: 8,
  },
  pendingBannerText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: "600",
  },
  authAlertBanner: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 9,
    marginBottom: 8,
    gap: 8,
  },
  authAlertText: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "600",
  },
  authAlertActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  authAlertBtn: {
    borderRadius: 99,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  authAlertBtnText: {
    fontSize: 11,
    fontWeight: "700",
  },
  body: {
    flex: 1,
  },
  tabletMaxWidth: {
    width: "100%",
    maxWidth: 880,
    alignSelf: "center",
  },
  dockBar: {
    borderTopWidth: 1,
  },
  dockInner: {
    height: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 22,
  },
  dockCircle: {
    width: 42,
    height: 42,
    borderRadius: 99,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  dockDisabled: {
    opacity: 0.45,
  },
});
