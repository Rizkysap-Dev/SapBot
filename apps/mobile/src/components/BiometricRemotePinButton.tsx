import { useMemo, useState } from "react";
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
    biometricAdminPinAvailable,
    hasStoredBiometricAdminPin,
    unlockBiometricAdminPin,
    unlockAdminSession,
  } = useHost();
  const pinLock = useOptionalAppPinLock();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    if (busy || disabled) return;
    setBusy(true);
    setError(null);
    try {
      const runUnlock = () => unlockBiometricAdminPin(promptMessage || label);
      const res = pinLock ? await pinLock.runWithPickerGuard(runUnlock) : await runUnlock();
      if (res.ok) {
        triggerHaptic("success");
        void unlockAdminSession(res.pin).catch(() => {});
        onUnlocked(res.pin);
      } else {
        setError(res.error);
        triggerHaptic("warning");
      }
    } finally {
      setBusy(false);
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
