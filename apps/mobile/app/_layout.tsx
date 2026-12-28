import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppPinLockGate, useAppPinLock } from "../src/components/AppPinLockGate";
import { GlobalAdminUnlockModal } from "../src/components/GlobalAdminUnlockModal";
import { MobileVoiceHudProvider } from "../src/components/MobileVoiceHudModal";
import { HostProvider, useHost } from "../src/context/HostContext";
import { I18nProvider, useI18n } from "../src/i18n";
import { diagnosePairingFailure } from "../src/pairingDiagnostics";
import { useNotificationTap } from "../src/push/useNotificationTap";
import { type HorizonPalette, loadMobileThemePreference, useHorizonPalette } from "../src/theme";

function GlobalDeepLinkPairModal() {
  const palette = useHorizonPalette();
  const { language, strings } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { pendingDeepLinkPair, dismissDeepLinkPair, pairWithHost } = useHost();
  const { locked: pinLocked } = useAppPinLock();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [pendingDeepLinkPair]);

  return (
    <Modal
      visible={pendingDeepLinkPair !== null && !pinLocked}
      transparent
      animationType="fade"
      onRequestClose={() => {
        setError(null);
        dismissDeepLinkPair();
      }}
    >
      <View style={styles.confirmBackdrop}>
        <View style={styles.confirmCard}>
          <Text style={styles.brandBadge}>{strings.openPairingLinkBadge}</Text>
          <Text style={styles.confirmTitle}>{strings.connectToHostTitle}</Text>
          <Text style={styles.subtitle}>{strings.deepLinkHostWarning}</Text>
          <View style={styles.confirmInfoBox}>
            <Text style={styles.label}>{strings.hostNameLabel}</Text>
            <Text style={styles.confirmValue}>{pendingDeepLinkPair?.name}</Text>
            <Text style={styles.label}>{strings.endpointUrlLabel}</Text>
            <Text style={styles.confirmMono}>{pendingDeepLinkPair?.url}</Text>
          </View>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <View style={styles.confirmActions}>
            <Pressable
              style={styles.secondaryButton}
              onPress={() => {
                setError(null);
                dismissDeepLinkPair();
              }}
            >
              <Text style={styles.secondaryButtonText}>{strings.cancel}</Text>
            </Pressable>
            <Pressable
              disabled={connecting}
              style={[styles.primaryButton, connecting && styles.disabledButton]}
              onPress={() => {
                const target = pendingDeepLinkPair;
                if (!target) return;
                setConnecting(true);
                setError(null);
                void pairWithHost(target)
                  .then(() => {
                    dismissDeepLinkPair();
                    router.replace("/agents");
                  })
                  .catch((err) => {
                    setError(diagnosePairingFailure(err, language).message);
                  })
                  .finally(() => {
                    setConnecting(false);
                  });
              }}
            >
              <Text style={styles.primaryButtonText}>
                {connecting ? strings.connecting : strings.confirmLink}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function NotificationHostPrompt() {
  const prompt = useNotificationTap();
  const { t, strings } = useI18n();
  const palette = useHorizonPalette();
  const styles = useMemo(() => createStyles(palette), [palette]);
  if (!prompt) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={prompt.cancel}>
      <View style={styles.confirmBackdrop}>
        <View style={styles.confirmCard}>
          <Text style={styles.confirmTitle}>{t("Switch hosts?", "Beralih host?")}</Text>
          <Text style={styles.subtitle}>
            {t(
              "This notification belongs to another host. Switching may discard unsaved drafts.",
              "Notifikasi ini berasal dari host lain. Draf yang belum disimpan bisa hilang jika kamu beralih.",
            )}
          </Text>
          <Text style={styles.confirmValue} numberOfLines={2}>
            {prompt.name}
          </Text>
          <View style={styles.confirmActions}>
            <Pressable accessibilityRole="button" style={styles.secondaryButton} onPress={prompt.cancel}>
              <Text style={styles.secondaryButtonText}>{strings.cancel}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={styles.primaryButton} onPress={prompt.confirm}>
              <Text style={styles.primaryButtonText}>{t("Switch host", "Beralih host")}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function RootLayoutContent() {
  const palette = useHorizonPalette();
  const { strings } = useI18n();
  return (
    <HostProvider>
      <AppPinLockGate>
        <MobileVoiceHudProvider adminUnlockModal={<GlobalAdminUnlockModal />}>
          <StatusBar style={palette.mode === "light" ? "dark" : "light"} />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: palette.canvas },
              animation: "fade",
            }}
          >
            <Stack.Screen name="index" options={{ title: strings.screenPairTitle }} />
            <Stack.Screen name="agents" options={{ title: strings.screenHubTitle }} />
            <Stack.Screen name="chat/[agentId]" options={{ title: strings.screenChatTitle }} />
            <Stack.Screen name="remote-desktop" options={{ title: strings.screenRemoteDesktopTitle }} />
            <Stack.Screen name="settings" options={{ title: strings.screenSettingsTitle }} />
          </Stack>
          <NotificationHostPrompt />
          <GlobalDeepLinkPairModal />
        </MobileVoiceHudProvider>
      </AppPinLockGate>
    </HostProvider>
  );
}

export default function RootLayout() {
  useEffect(() => {
    void loadMobileThemePreference();
  }, []);
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <RootLayoutContent />
      </I18nProvider>
    </SafeAreaProvider>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    confirmBackdrop: {
      flex: 1,
      backgroundColor: palette.mode === "light" ? "rgba(15, 23, 42, 0.36)" : "rgba(5, 6, 10, 0.85)",
      justifyContent: "center",
      padding: 20,
    },
    confirmCard: {
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 20,
      padding: 18,
      gap: 10,
    },
    brandBadge: {
      color: palette.accentSoft,
      fontSize: 12,
      fontWeight: "700",
      letterSpacing: 1.5,
    },
    confirmTitle: { color: palette.text, fontSize: 20, fontWeight: "700" },
    subtitle: { color: palette.textMuted, fontSize: 14, lineHeight: 20 },
    confirmInfoBox: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
      gap: 6,
    },
    label: { color: palette.textSecondary, fontSize: 12, fontWeight: "600" },
    confirmValue: { color: palette.text, fontSize: 15, fontWeight: "600" },
    confirmMono: {
      color: palette.sky,
      fontSize: 12.5,
      fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    },
    errorText: { color: palette.danger, fontSize: 13 },
    confirmActions: { flexDirection: "row", gap: 10, marginTop: 6 },
    primaryButton: {
      flex: 1,
      backgroundColor: palette.dockActiveBg,
      borderRadius: 999,
      paddingVertical: 14,
      alignItems: "center",
    },
    primaryButtonText: { color: palette.dockActiveFg, fontSize: 15, fontWeight: "700" },
    secondaryButton: {
      flex: 1,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 999,
      paddingVertical: 13,
      alignItems: "center",
    },
    secondaryButtonText: { color: palette.text, fontSize: 14, fontWeight: "600" },
    disabledButton: { opacity: 0.45 },
  });
}
