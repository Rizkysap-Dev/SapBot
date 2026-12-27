import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { BridgeHttpError } from "../client";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { useOptionalAppPinLock } from "./AppPinLockGate";
import { MotionPressable, triggerHaptic } from "./MobileMotion";
import { HorizonSwitch } from "./settings/HorizonSwitch";

function describeChallengeAction(method: string, path: string, language: "en" | "id"): string {
  const m = method.toUpperCase();
  if (path.startsWith("/api/vault")) {
    return language === "en" ? "Access Encrypted Vault" : "Akses Brankas Terenkripsi";
  }
  if (path.startsWith("/api/providers")) {
    return language === "en" ? "Configure AI Provider" : "Atur Penyedia AI";
  }
  if (path.startsWith("/api/estop")) {
    return m === "DELETE"
      ? language === "en"
        ? "Release Emergency Stop"
        : "Lepas Emergency Stop"
      : language === "en"
        ? "Engage Emergency Stop"
        : "Aktifkan Emergency Stop";
  }
  if (path.startsWith("/api/auth/devices")) {
    return language === "en" ? "Manage Approved Devices" : "Kelola Perangkat Terhubung";
  }
  if (path.startsWith("/api/bridge")) {
    return language === "en" ? "Update Bridge Access" : "Ubah Akses Bridge";
  }
  if (path.startsWith("/api/backup") || path.startsWith("/api/bundle")) {
    return language === "en" ? "Backup & Restore Host" : "Cadangan & Pemulihan Host";
  }
  if (path.startsWith("/api/agents")) {
    return language === "en" ? "Privileged Agent Action" : "Aksi Agen Sensitif";
  }
  if (path.startsWith("/api/settings")) {
    return language === "en" ? "Update Host Security Settings" : "Ubah Pengaturan Keamanan Host";
  }
  if (path.startsWith("/api/mcp") || path.startsWith("/api/connectors")) {
    return language === "en" ? "Manage MCP & Connectors" : "Kelola MCP & Konektor";
  }
  if (path.startsWith("/api/remote-desktop") || path.startsWith("/api/computer-use")) {
    return language === "en" ? "Remote Desktop & Computer Use" : "Remote Desktop & Kontrol Layar";
  }
  if (path.startsWith("/api/plugins")) {
    return language === "en" ? "Reload User Plugins" : "Muat Ulang Plugin";
  }
  return language === "en" ? "Protected Host Action" : "Aksi Host Terlindungi";
}

/**
 * Unified global Admin PIN & Face ID / Touch ID unlock sheet.
 * Automatically prompts biometrics when stored in iOS/Android Keychain,
 * warms the server's timed unlock session, and offers to save valid PINs to
 * Keychain on first entry so subsequent unlocks require only 1 look/touch.
 */
export function GlobalAdminUnlockModal() {
  const palette = useHorizonPalette();
  const { language } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const pinLock = useOptionalAppPinLock();
  const {
    host,
    pendingAdminPinChallenge,
    resolveAdminPinChallenge,
    biometricAdminPinAvailable,
    hasStoredBiometricAdminPin,
    saveBiometricAdminPin,
    unlockBiometricAdminPin,
    unlockAdminSession,
    setSessionAdminPin,
    adminUnlockStatus,
  } = useHost();

  const [pinInput, setPinInput] = useState("");
  const [saveForBiometric, setSaveForBiometric] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const autoPromptedIdRef = useRef<string | null>(null);

  const visible = pendingAdminPinChallenge !== null && !(pinLock?.locked ?? false);
  const canBiometric = biometricAdminPinAvailable.supported && biometricAdminPinAvailable.enrolled;
  const biometricLabel = biometricAdminPinAvailable.label || "Face ID";
  const isCritical = pendingAdminPinChallenge?.tier === "critical";
  const ttlMinutes = adminUnlockStatus?.ttlMinutes ?? 30;

  const completeWithPin = useCallback(
    async (
      rawPin: string,
      options: { fromBiometric: boolean; shouldSaveBiometric: boolean },
    ): Promise<boolean> => {
      const cleanPin = rawPin.trim();
      if (cleanPin.length < 4) {
        setErrorText(
          language === "en" ? "Admin PIN must be at least 4 characters." : "PIN Admin minimal 4 karakter.",
        );
        return false;
      }
      setBusy(true);
      setErrorText(null);
      let sessionUnlocked = false;
      try {
        try {
          const unlocked = await unlockAdminSession(cleanPin);
          sessionUnlocked = unlocked.unlocked;
        } catch (err) {
          // Reject wrong PIN or lockout before saving to Keychain.
          if (err instanceof BridgeHttpError && (err.status === 403 || err.status === 429)) {
            setErrorText(err.message);
            triggerHaptic("error");
            return false;
          }
          // Older hosts without /api/admin/unlock (404) still accept X-SapBot-Admin-Pin directly.
        }
        setSessionAdminPin(cleanPin);
        if (!options.fromBiometric && options.shouldSaveBiometric && canBiometric) {
          await saveBiometricAdminPin(cleanPin).catch(() => {});
        }
        triggerHaptic("success");
        resolveAdminPinChallenge({ pin: cleanPin, sessionUnlocked });
        return true;
      } finally {
        setBusy(false);
      }
    },
    [
      canBiometric,
      language,
      resolveAdminPinChallenge,
      saveBiometricAdminPin,
      setSessionAdminPin,
      unlockAdminSession,
    ],
  );

  const triggerBiometricUnlock = useCallback(async () => {
    if (!canBiometric || !hasStoredBiometricAdminPin || busy) return;
    setBusy(true);
    setErrorText(null);
    try {
      const promptMessage =
        language === "en"
          ? `Unlock SapBot Admin with ${biometricLabel}`
          : `Buka akses Admin SapBot dengan ${biometricLabel}`;
      const runUnlock = () => unlockBiometricAdminPin(promptMessage);
      const res = pinLock ? await pinLock.runWithPickerGuard(runUnlock) : await runUnlock();
      if (res.ok) {
        await completeWithPin(res.pin, { fromBiometric: true, shouldSaveBiometric: false });
      } else {
        setErrorText(
          language === "en"
            ? `${biometricLabel} canceled. Try again or enter Admin PIN below.`
            : `${biometricLabel} dibatalkan. Coba lagi atau ketik PIN Admin di bawah.`,
        );
        triggerHaptic("warning");
      }
    } finally {
      setBusy(false);
    }
  }, [
    biometricLabel,
    busy,
    canBiometric,
    completeWithPin,
    hasStoredBiometricAdminPin,
    language,
    pinLock,
    unlockBiometricAdminPin,
  ]);

  useEffect(() => {
    if (!visible || !pendingAdminPinChallenge) {
      autoPromptedIdRef.current = null;
      return;
    }
    setPinInput("");
    setErrorText(null);
    setSaveForBiometric(canBiometric && !hasStoredBiometricAdminPin);
    const challengeKey = `${pendingAdminPinChallenge.id}:${pendingAdminPinChallenge.path}`;
    if (canBiometric && hasStoredBiometricAdminPin && autoPromptedIdRef.current !== challengeKey) {
      autoPromptedIdRef.current = challengeKey;
      const timer = setTimeout(() => {
        void triggerBiometricUnlock();
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible, pendingAdminPinChallenge, canBiometric, hasStoredBiometricAdminPin, triggerBiometricUnlock]);

  const handleClose = () => {
    if (busy) return;
    setPinInput("");
    setErrorText(null);
    resolveAdminPinChallenge(null);
  };

  if (!pendingAdminPinChallenge) return null;

  const actionTitle = describeChallengeAction(
    pendingAdminPinChallenge.method,
    pendingAdminPinChallenge.path,
    language,
  );

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.card}>
          <View style={styles.badgeRow}>
            <Text style={[styles.badge, isCritical ? styles.badgeCritical : styles.badgeSensitive]}>
              {isCritical
                ? language === "en"
                  ? "CRITICAL CONFIRMATION"
                  : "KONFIRMASI KRITIS"
                : language === "en"
                  ? "ADMIN UNLOCK"
                  : "BUKA SESI ADMIN"}
            </Text>
            {host?.name ? <Text style={styles.hostLabel}>{host.name}</Text> : null}
          </View>

          <Text style={styles.title}>{actionTitle}</Text>
          <Text style={styles.subtitle}>
            {isCritical
              ? language === "en"
                ? `This critical action requires direct confirmation via ${canBiometric ? biometricLabel : "Admin PIN"}.`
                : `Aksi kritis ini selalu memerlukan konfirmasi langsung dengan ${canBiometric ? biometricLabel : "PIN Admin"}.`
              : ttlMinutes > 0
                ? language === "en"
                  ? `Verify once to keep sensitive actions unlocked on this device for ${ttlMinutes} min.`
                  : `Verifikasi sekali saja — aksi sensitif akan langsung lancar di perangkat ini selama ${ttlMinutes} menit.`
                : language === "en"
                  ? "Verify Admin PIN to authorize this sensitive action."
                  : "Verifikasi PIN Admin untuk mengizinkan aksi sensitif ini."}
          </Text>

          {canBiometric && hasStoredBiometricAdminPin ? (
            <MotionPressable
              haptic="light"
              disabled={busy}
              onPress={() => void triggerBiometricUnlock()}
              style={[styles.biometricBtn, busy && styles.disabled]}
              accessibilityRole="button"
              accessibilityLabel={
                language === "en" ? `Unlock with ${biometricLabel}` : `Buka dengan ${biometricLabel}`
              }
            >
              {busy ? (
                <ActivityIndicator size="small" color={palette.dockActiveFg} />
              ) : (
                <Text style={styles.biometricBtnText}>
                  {language === "en" ? `Continue with ${biometricLabel}` : `Lanjut dengan ${biometricLabel}`}
                </Text>
              )}
            </MotionPressable>
          ) : null}

          <TextInput
            value={pinInput}
            onChangeText={(txt) => {
              setPinInput(txt);
              if (errorText) setErrorText(null);
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            autoFocus={!hasStoredBiometricAdminPin}
            maxLength={32}
            returnKeyType="done"
            onSubmitEditing={() => {
              if (!busy && pinInput.trim()) {
                void completeWithPin(pinInput, {
                  fromBiometric: false,
                  shouldSaveBiometric: saveForBiometric,
                });
              }
            }}
            placeholder={
              language === "en"
                ? "Enter Host Admin PIN (4–32 chars)"
                : "Masukkan PIN Admin Host (4–32 karakter)"
            }
            placeholderTextColor={palette.textSubtle}
            style={styles.input}
          />

          {canBiometric && !hasStoredBiometricAdminPin ? (
            <View style={styles.switchRow}>
              <View style={styles.switchMeta}>
                <Text style={styles.switchTitle}>
                  {language === "en"
                    ? `Save in Keychain for ${biometricLabel}`
                    : `Simpan di Keychain untuk ${biometricLabel}`}
                </Text>
                <Text style={styles.switchSub}>
                  {language === "en"
                    ? `Next time you only need ${biometricLabel}, no typing required.`
                    : `Lain kali cukup pakai ${biometricLabel} tanpa mengetik PIN lagi.`}
                </Text>
              </View>
              <HorizonSwitch
                value={saveForBiometric}
                palette={palette}
                accessibilityLabel={
                  language === "en"
                    ? `Save Admin PIN for ${biometricLabel}`
                    : `Simpan PIN Admin untuk ${biometricLabel}`
                }
                onPress={() => setSaveForBiometric((prev) => !prev)}
              />
            </View>
          ) : null}

          {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

          <View style={styles.actions}>
            <MotionPressable
              haptic="selection"
              disabled={busy}
              onPress={handleClose}
              style={[styles.secondaryBtn, busy && styles.disabled]}
            >
              <Text style={styles.secondaryBtnText}>{language === "en" ? "Cancel" : "Batal"}</Text>
            </MotionPressable>
            <MotionPressable
              haptic="light"
              disabled={busy || pinInput.trim().length < 4}
              onPress={() =>
                void completeWithPin(pinInput, {
                  fromBiometric: false,
                  shouldSaveBiometric: saveForBiometric,
                })
              }
              style={[styles.primaryBtn, (busy || pinInput.trim().length < 4) && styles.disabled]}
            >
              <Text style={styles.primaryBtnText}>
                {busy
                  ? language === "en"
                    ? "Verifying..."
                    : "Memverifikasi..."
                  : language === "en"
                    ? "Unlock & Continue"
                    : "Buka & Lanjutkan"}
              </Text>
            </MotionPressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: palette.mode === "light" ? "rgba(15, 23, 42, 0.42)" : "rgba(5, 6, 10, 0.84)",
      justifyContent: "center",
      padding: 20,
    },
    card: {
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 20,
      padding: 18,
      gap: 12,
    },
    badgeRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    badge: {
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.1,
    },
    badgeSensitive: {
      color: palette.accentSoft,
    },
    badgeCritical: {
      color: palette.amber,
    },
    hostLabel: {
      color: palette.textMuted,
      fontSize: 12,
      fontWeight: "500",
    },
    title: {
      color: palette.text,
      fontSize: 19,
      fontWeight: "700",
    },
    subtitle: {
      color: palette.textMuted,
      fontSize: 13.5,
      lineHeight: 19,
    },
    biometricBtn: {
      borderRadius: 12,
      backgroundColor: palette.dockActiveBg,
      paddingVertical: 13,
      paddingHorizontal: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    biometricBtnText: {
      color: palette.dockActiveFg,
      fontSize: 14.5,
      fontWeight: "700",
    },
    input: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      color: palette.text,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 14.5,
    },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      paddingVertical: 2,
    },
    switchMeta: {
      flex: 1,
      gap: 2,
    },
    switchTitle: {
      color: palette.text,
      fontSize: 13,
      fontWeight: "600",
    },
    switchSub: {
      color: palette.textMuted,
      fontSize: 11.5,
      lineHeight: 16,
    },
    errorText: {
      color: palette.danger,
      fontSize: 12.5,
      lineHeight: 17,
    },
    actions: {
      flexDirection: "row",
      gap: 10,
      marginTop: 2,
    },
    secondaryBtn: {
      flex: 1,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingVertical: 12,
      alignItems: "center",
    },
    secondaryBtnText: {
      color: palette.text,
      fontSize: 14,
      fontWeight: "600",
    },
    primaryBtn: {
      flex: 1.4,
      borderRadius: 12,
      backgroundColor: palette.accent,
      paddingVertical: 12,
      alignItems: "center",
    },
    primaryBtnText: {
      color: "#FFFFFF",
      fontSize: 14,
      fontWeight: "700",
    },
    disabled: {
      opacity: 0.5,
    },
  });
}
