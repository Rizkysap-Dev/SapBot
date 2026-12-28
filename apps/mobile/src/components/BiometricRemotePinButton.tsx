import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { useOptionalAppPinLock } from "./AppPinLockGate";
import { MotionPressable, triggerHaptic } from "./MobileMotion";

export interface BiometricRemotePinButtonProps {
  /** Prompt shown by iOS Face ID / Touch ID or Android Biometric sheet. */
  promptMessage?: string;
  /** Disable interactions while a parent request is busy. */
  disabled?: boolean;
  /** Invoked when biometric verification passes and releases the Admin PIN. */
  onUnlocked: (pin: string) => void;
}

/**
 * Compact pill button rendered inside Mobile Remote Admin PIN prompts when the user
 * has opted in to storing an encrypted copy behind Face ID / Touch ID / Fingerprint.
 */
export function BiometricRemotePinButton({
  promptMessage,
  disabled = false,
  onUnlocked,
}: BiometricRemotePinButtonProps) {
  const palette = useHorizonPalette();
  const { language } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const {
    host,
    client,
    biometricAdminPinAvailable,
    hasStoredBiometricAdminPin,
    unlockBiometricAdminPin,
    unlockAdminSession,
  } = useHost();
  const pinLock = useOptionalAppPinLock();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const busySessionRef = useRef<number | null>(null);
  const onUnlockedRef = useRef(onUnlocked);
  onUnlockedRef.current = onUnlocked;
  const languageRef = useRef(language);
  languageRef.current = language;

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
    setBusy(false);
    setError(null);
  }, [client, host?.id]);

  if (
    !biometricAdminPinAvailable.supported ||
    !biometricAdminPinAvailable.enrolled ||
    !hasStoredBiometricAdminPin
  ) {
    return null;
  }

  const label =
    language === "en"
      ? `Unlock with ${biometricAdminPinAvailable.label}`
      : `Buka dengan ${biometricAdminPinAvailable.label}`;

  const handlePress = async () => {
    const session = sessionRef.current;
    if (busy || disabled || busySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeUnlockBiometric = unlockBiometricAdminPin;
    const activeUnlockAdminSession = unlockAdminSession;
    busySessionRef.current = session;
    setBusy(true);
    setError(null);
    try {
      const runUnlock = () => activeUnlockBiometric(promptMessage || label);
      const res = pinLock ? await pinLock.runWithPickerGuard(runUnlock) : await runUnlock();
      if (!isCurrentSession()) return;
      if (res.ok) {
        triggerHaptic("success");
        void activeUnlockAdminSession(res.pin).catch(() => {});
        onUnlockedRef.current(res.pin);
      } else {
        setError(res.error);
        triggerHaptic("warning");
      }
    } catch (err) {
      if (!isCurrentSession()) return;
      setError(
        err instanceof Error && err.message
          ? err.message
          : languageRef.current === "en"
            ? "Biometric verification failed."
            : "Verifikasi biometrik gagal.",
      );
      triggerHaptic("warning");
    } finally {
      if (busySessionRef.current === session) busySessionRef.current = null;
      if (isCurrentSession()) setBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <MotionPressable
        haptic="light"
        disabled={busy || disabled}
        onPress={() => void handlePress()}
        style={[styles.btn, (busy || disabled) && styles.disabled]}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Text style={styles.btnText}>
          {busy ? (language === "en" ? "Verifying..." : "Memverifikasi...") : label}
        </Text>
      </MotionPressable>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    wrap: {
      gap: 4,
    },
    btn: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.dockActiveBg,
      backgroundColor: palette.dockActiveBg,
      paddingHorizontal: 12,
      paddingVertical: 10,
      alignItems: "center",
    },
    btnText: {
      color: palette.dockActiveFg,
      fontSize: 12.5,
      fontWeight: "600",
    },
    errorText: {
      color: palette.danger,
      fontSize: 11.5,
    },
    disabled: {
      opacity: 0.5,
    },
  });
}
