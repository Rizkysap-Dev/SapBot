import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppPinLockGate, useAppPinLock } from "../src/components/AppPinLockGate";
import { MobileVoiceHudProvider } from "../src/components/MobileVoiceHudModal";
import { HostProvider, useHost } from "../src/context/HostContext";
import { type HorizonPalette, loadMobileThemePreference, useHorizonPalette } from "../src/theme";

function GlobalDeepLinkPairModal() {
  const palette = useHorizonPalette();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { pendingDeepLinkPair, dismissDeepLinkPair, pairWithHost } = useHost();
  const { locked: pinLocked } = useAppPinLock();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          <Text style={styles.brandBadge}>TAUTAN PAIRING TERBUKA</Text>
          <Text style={styles.confirmTitle}>Hubungkan ke host ini?</Text>
          <Text style={styles.subtitle}>
            Konfirmasi hanya jika Anda mengenali host ini (host tersimpan sebelumnya tetap disimpan). Jangan
            pernah menautkan URL yang tidak tepercaya.
          </Text>
          <View style={styles.confirmInfoBox}>
            <Text style={styles.label}>NAMA HOST</Text>
            <Text style={styles.confirmValue}>{pendingDeepLinkPair?.name}</Text>
            <Text style={styles.label}>URL ENDPOINT</Text>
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
              <Text style={styles.secondaryButtonText}>Batal</Text>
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
                    setError(err instanceof Error ? err.message : "Tidak dapat menjangkau host SapBot.");
                  })
                  .finally(() => {
                    setConnecting(false);
                  });
              }}
            >
              <Text style={styles.primaryButtonText}>
                {connecting ? "Menghubungkan..." : "Konfirmasi Tautan"}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export default function RootLayout() {
  const palette = useHorizonPalette();
  useEffect(() => {
    void loadMobileThemePreference();
  }, []);
  return (
    <SafeAreaProvider>
      <HostProvider>
        <AppPinLockGate>
          <MobileVoiceHudProvider>
            <StatusBar style={palette.mode === "light" ? "dark" : "light"} />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: palette.canvas },
                animation: "fade",
              }}
            >
              <Stack.Screen name="index" options={{ title: "Tautkan SapBot" }} />
              <Stack.Screen name="agents" options={{ title: "Hub Agen" }} />
              <Stack.Screen name="chat/[agentId]" options={{ title: "Obrolan Agen" }} />
              <Stack.Screen name="remote-desktop" options={{ title: "Remote Desktop" }} />
              <Stack.Screen name="settings" options={{ title: "Pengaturan Mobile" }} />
            </Stack>
            <GlobalDeepLinkPairModal />
          </MobileVoiceHudProvider>
        </AppPinLockGate>
      </HostProvider>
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
