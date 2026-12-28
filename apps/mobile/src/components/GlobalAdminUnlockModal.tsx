import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { setBiometricUnlockEnabled } from "../security/pinLock";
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
    client,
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
  const [legacyKeyboard, setLegacyKeyboard] = useState(false);
  const [saveForBiometric, setSaveForBiometric] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const busySessionRef = useRef<number | null>(null);
  const userTouchedSaveBiometricRef = useRef(false);
  const autoPromptedIdRef = useRef<string | null>(null);

  const visible = pendingAdminPinChallenge !== null && !(pinLock?.locked ?? false);
  const canBiometric = biometricAdminPinAvailable.supported && biometricAdminPinAvailable.enrolled;
  const biometricLabel = biometricAdminPinAvailable.label || "Face ID";
  const isCritical = pendingAdminPinChallenge?.tier === "critical";
  const ttlMinutes = adminUnlockStatus?.ttlMinutes ?? 30;

  const canBiometricRef = useRef(canBiometric);
  canBiometricRef.current = canBiometric;
  const hasStoredBiometricAdminPinRef = useRef(hasStoredBiometricAdminPin);
  hasStoredBiometricAdminPinRef.current = hasStoredBiometricAdminPin;
  const biometricLabelRef = useRef(biometricLabel);
  biometricLabelRef.current = biometricLabel;
  const languageRef = useRef(language);
  languageRef.current = language;
  const pinLockRef = useRef(pinLock);
  pinLockRef.current = pinLock;
  const hostActionsRef = useRef({
    resolveAdminPinChallenge,
    saveBiometricAdminPin,
    unlockBiometricAdminPin,
    unlockAdminSession,
    setSessionAdminPin,
  });
  hostActionsRef.current = {
    resolveAdminPinChallenge,
    saveBiometricAdminPin,
    unlockBiometricAdminPin,
    unlockAdminSession,
    setSessionAdminPin,
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      busySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    sessionRef.current += 1;
    busySessionRef.current = null;
    userTouchedSaveBiometricRef.current = false;
    setBusy(false);
    setPinInput("");
    setLegacyKeyboard(false);
    setErrorText(null);
    setSaveForBiometric(canBiometricRef.current && !hasStoredBiometricAdminPinRef.current);
    if (!visible || !pendingAdminPinChallenge?.id) {
      autoPromptedIdRef.current = null;
    }
  }, [visible, client, host?.id, pendingAdminPinChallenge?.id]);

  useEffect(() => {
    if (!userTouchedSaveBiometricRef.current) {
      setSaveForBiometric(canBiometric && !hasStoredBiometricAdminPin);
    }
  }, [canBiometric, hasStoredBiometricAdminPin]);

  const verifyAndResolvePin = useCallback(
    async (
      session: number,
      rawPin: string,
      options: { fromBiometric: boolean; shouldSaveBiometric: boolean },
    ): Promise<boolean> => {
      const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
      const {
        unlockAdminSession: activeUnlockAdminSession,
        setSessionAdminPin: activeSetSessionAdminPin,
        saveBiometricAdminPin: activeSaveBiometricAdminPin,
        resolveAdminPinChallenge: activeResolveAdminPinChallenge,
      } = hostActionsRef.current;
      const cleanPin = rawPin.trim();
      if (cleanPin.length < 4) {
        if (isCurrentSession()) {
          setErrorText(
            languageRef.current === "en"
              ? "Security PIN must be at least 4 characters."
              : "PIN Keamanan minimal 4 karakter.",
          );
        }
        return false;
      }
      let sessionUnlocked = false;
      let pinVerified = false;
      try {
        const unlocked = await activeUnlockAdminSession(cleanPin);
        sessionUnlocked = unlocked.unlocked;
        pinVerified = true;
      } catch (err) {
        if (!isCurrentSession()) return false;
        const isLegacyMissingEndpoint =
          err instanceof BridgeHttpError && (err.status === 404 || err.status === 405 || err.status === 501);
        if (!isLegacyMissingEndpoint) {
          setErrorText(
            err instanceof Error && err.message
              ? err.message
              : languageRef.current === "en"
                ? "Failed to verify Security PIN."
                : "Gagal memverifikasi PIN Keamanan.",
          );
          triggerHaptic("error");
          return false;
        }
        // Older hosts without /api/admin/unlock (404/405/501) still accept X-SapBot-Admin-Pin directly.
      }
      if (!isCurrentSession()) return false;
      activeSetSessionAdminPin(cleanPin);
      if (pinVerified && !options.fromBiometric && options.shouldSaveBiometric && canBiometricRef.current) {
        await activeSaveBiometricAdminPin(cleanPin).catch(() => {});
        await setBiometricUnlockEnabled(true).catch(() => {});
      }
      if (!isCurrentSession()) return false;
      triggerHaptic("success");
      activeResolveAdminPinChallenge({ pin: cleanPin, sessionUnlocked });
      return true;
    },
    [],
  );

  const completeWithPin = useCallback(
    async (
      rawPin: string,
      options: { fromBiometric: boolean; shouldSaveBiometric: boolean },
    ): Promise<boolean> => {
      const session = sessionRef.current;
      if (busySessionRef.current === session) return false;
      const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
      const cleanPin = rawPin.trim();
      if (cleanPin.length < 4) {
        setErrorText(
          languageRef.current === "en"
            ? "Security PIN must be at least 4 characters."
            : "PIN Keamanan minimal 4 karakter.",
        );
        return false;
      }
      busySessionRef.current = session;
      setBusy(true);
      setErrorText(null);
      try {
        return await verifyAndResolvePin(session, cleanPin, options);
      } finally {
        if (busySessionRef.current === session) busySessionRef.current = null;
        if (isCurrentSession()) setBusy(false);
      }
    },
    [verifyAndResolvePin],
  );

  const triggerBiometricUnlock = useCallback(async () => {
    const session = sessionRef.current;
    if (!canBiometricRef.current || !hasStoredBiometricAdminPinRef.current) return;
    if (busySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeUnlockBiometricAdminPin = hostActionsRef.current.unlockBiometricAdminPin;
    const activePinLock = pinLockRef.current;
    busySessionRef.current = session;
    setBusy(true);
    setErrorText(null);
    try {
      const label = biometricLabelRef.current;
      const promptMessage =
        languageRef.current === "en" ? `Unlock SapBot with ${label}` : `Buka SapBot dengan ${label}`;
      const runUnlock = () => activeUnlockBiometricAdminPin(promptMessage);
      const res = activePinLock ? await activePinLock.runWithPickerGuard(runUnlock) : await runUnlock();
      if (!isCurrentSession()) return;
      if (res.ok) {
        await verifyAndResolvePin(session, res.pin, { fromBiometric: true, shouldSaveBiometric: false });
      } else {
        setErrorText(
          languageRef.current === "en"
            ? `${label} canceled. Try again or enter Security PIN below.`
            : `${label} dibatalkan. Coba lagi atau ketik PIN Keamanan di bawah.`,
        );
        triggerHaptic("warning");
      }
    } catch (err) {
      if (!isCurrentSession()) return;
      setErrorText(
        err instanceof Error && err.message
          ? err.message
          : languageRef.current === "en"
            ? `${biometricLabelRef.current} failed. Enter Security PIN below.`
            : `${biometricLabelRef.current} gagal. Ketik PIN Keamanan di bawah.`,
      );
      triggerHaptic("warning");
    } finally {
      if (busySessionRef.current === session) busySessionRef.current = null;
      if (isCurrentSession()) setBusy(false);
    }
  }, [verifyAndResolvePin]);

  const triggerBiometricUnlockRef = useRef(triggerBiometricUnlock);
  triggerBiometricUnlockRef.current = triggerBiometricUnlock;

  useEffect(() => {
    if (!visible || !pendingAdminPinChallenge) {
      autoPromptedIdRef.current = null;
      return;
    }
    const challengeKey = `${host?.id ?? ""}:${pendingAdminPinChallenge.id}:${pendingAdminPinChallenge.path}`;
    if (canBiometric && hasStoredBiometricAdminPin && autoPromptedIdRef.current !== challengeKey) {
      autoPromptedIdRef.current = challengeKey;
      const session = sessionRef.current;
      const timer = setTimeout(() => {
        if (!mountedRef.current || sessionRef.current !== session) return;
        void triggerBiometricUnlockRef.current();
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [
    visible,
    client,
    host?.id,
    pendingAdminPinChallenge?.id,
    pendingAdminPinChallenge?.path,
    canBiometric,
    hasStoredBiometricAdminPin,
  ]);

  const handleClose = () => {
    if (busy || busySessionRef.current === sessionRef.current) return;
    sessionRef.current += 1;
    busySessionRef.current = null;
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
          {pendingAdminPinChallenge.prompt?.label ? (
            <Text style={styles.subtitle} numberOfLines={3}>
              {pendingAdminPinChallenge.prompt.label}
            </Text>
          ) : null}
          <Text style={styles.subtitle}>
            {isCritical
              ? language === "en"
                ? `This critical action requires direct confirmation via ${canBiometric ? biometricLabel : "Security PIN"}.`
                : `Aksi kritis ini memerlukan konfirmasi langsung dengan ${canBiometric ? biometricLabel : "PIN Keamanan"}.`
              : ttlMinutes > 0
                ? language === "en"
                  ? `Verify once to keep sensitive actions unlocked on this device for ${ttlMinutes} min.`
                  : `Verifikasi sekali — aksi sensitif langsung lancar di perangkat ini selama ${ttlMinutes} menit.`
                : language === "en"
                  ? "Verify Security PIN to authorize this sensitive action."
                  : "Verifikasi PIN Keamanan untuk mengizinkan aksi sensitif ini."}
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
              setPinInput(legacyKeyboard ? txt : txt.replace(/[^0-9]/g, "").slice(0, 6));
              if (errorText) setErrorText(null);
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            keyboardType={legacyKeyboard ? "default" : "number-pad"}
            autoFocus={!hasStoredBiometricAdminPin}
            maxLength={legacyKeyboard ? 32 : 6}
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
              legacyKeyboard
                ? language === "en"
                  ? "Legacy Admin PIN (4–32 chars)"
                  : "PIN Admin lama (4–32 karakter)"
                : language === "en"
                  ? "Enter 6-digit Security PIN"
                  : "Masukkan PIN Keamanan 6 angka"
            }
            placeholderTextColor={palette.textSubtle}
            style={styles.input}
          />
          <MotionPressable
            haptic="selection"
            disabled={busy}
            accessibilityRole="button"
            onPress={() => {
              setLegacyKeyboard((prev) => !prev);
              setPinInput("");
              if (errorText) setErrorText(null);
            }}
            style={{ alignSelf: "flex-end" }}
          >
            <Text style={{ color: palette.textMuted, fontSize: 11.5, fontWeight: "600" }}>
              {legacyKeyboard
                ? language === "en"
                  ? "Use 6-digit keypad (123)"
                  : "Gunakan keypad 6 angka (123)"
                : language === "en"
                  ? "Legacy PIN with letters? (ABC)"
                  : "PIN lama pakai huruf? (ABC)"}
            </Text>
          </MotionPressable>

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
                    ? `Save Security PIN for ${biometricLabel}`
                    : `Simpan PIN Keamanan untuk ${biometricLabel}`
                }
                onPress={() => {
                  userTouchedSaveBiometricRef.current = true;
                  setSaveForBiometric((prev) => !prev);
                }}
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
      color: palette.onAccent,
      fontSize: 14,
      fontWeight: "700",
    },
    disabled: {
      opacity: 0.5,
    },
  });
}
