import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import { useHost } from "../context/HostContext";
import { type MobileTranslator, type SapBotMobileStrings, useI18n } from "../i18n";
import {
  authenticateBiometricUnlock,
  disableAppPin,
  getBiometricUnlockAvailability,
  isAppPinEnabled,
  isBiometricUnlockEnabled,
  type PinLockErrorCode,
  verifyAppPin,
} from "../security/pinLock";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { MotionEntrance, MotionPressable, triggerHaptic } from "./MobileMotion";
import { HorizonShell } from "./MobileShell";

interface AppPinLockContextValue {
  pinEnabled: boolean;
  locked: boolean;
  refreshPinStatus: () => Promise<void>;
  lockNow: () => void;
  runWithPickerGuard: <T>(fn: () => Promise<T>) => Promise<T>;
  runWithExternalAuthGuard: <T>(fn: () => Promise<T>, maxDurationMs?: number) => Promise<T>;
}

const AppPinLockContext = createContext<AppPinLockContextValue | null>(null);

export function useOptionalAppPinLock(): AppPinLockContextValue | null {
  return useContext(AppPinLockContext);
}

export function useAppPinLock(): AppPinLockContextValue {
  const ctx = useContext(AppPinLockContext);
  if (!ctx) {
    throw new Error("useAppPinLock must be used inside AppPinLockGate");
  }
  return ctx;
}

function mapPinReadError(err: unknown, strings: SapBotMobileStrings, short = false): string {
  if (err instanceof Error && err.message) {
    if (err.message.includes("rusak")) return strings.pinCorruptError;
    if (err.message.includes("tidak valid")) return strings.pinInvalidFormatError;
    return err.message;
  }
  return short ? strings.pinReadKeychainShortFailed : strings.pinReadKeychainFailed;
}

function mapPinVerifyError(
  result: { error: string; errorCode?: PinLockErrorCode; retryAfterSeconds?: number },
  strings: SapBotMobileStrings,
  t: MobileTranslator,
): string {
  switch (result.errorCode) {
    case "pin_locked":
      return t("pinLockedError", { seconds: result.retryAfterSeconds ?? 5 });
    case "pin_empty":
      return strings.pinEmptyError;
    case "pin_wrong_locked":
      return t("pinWrongLockedError", { seconds: result.retryAfterSeconds ?? 5 });
    case "pin_wrong":
      return strings.pinWrongError;
    default:
      return result.error;
  }
}

export function AppPinLockGate({ children }: PropsWithChildren) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { clearSessionAdminPins, clearAllHosts } = useHost();
  const reducedMotion = useReducedMotion();
  const shakeX = useSharedValue(0);
  const [checking, setChecking] = useState(true);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [locked, setLocked] = useState(false);
  const [storageReadError, setStorageReadError] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [biometricReady, setBiometricReady] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState("Face ID");
  const biometricAutoAttemptedRef = useRef(false);
  const manualLockSuppressRef = useRef(false);
  const verifyingRef = useRef(false);
  const appStateRef = useRef<string | null | undefined>(AppState.currentState);
  const wentBackgroundAtRef = useRef<number | null>(null);
  const inactiveSinceRef = useRef<number | null>(null);
  const pickerActiveCountRef = useRef(0);
  const suppressRelockUntilRef = useRef(0);

  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeX.value }],
  }));

  const refreshPinStatus = useCallback(async () => {
    try {
      const enabled = await isAppPinEnabled();
      setStorageReadError(null);
      setPinEnabled(enabled);
      if (!enabled) {
        setLocked(false);
        setErrorText(null);
        setPinInput("");
      }
    } catch (err) {
      setPinEnabled(true);
      setLocked(true);
      setStorageReadError(mapPinReadError(err, strings));
    }
  }, [strings]);

  const stringsRef = useRef(strings);
  stringsRef.current = strings;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const enabled = await isAppPinEnabled();
        if (!active) return;
        setStorageReadError(null);
        setPinEnabled(enabled);
        setLocked(enabled);
      } catch (err) {
        if (!active) return;
        setPinEnabled(true);
        setLocked(true);
        setStorageReadError(mapPinReadError(err, stringsRef.current));
      } finally {
        if (active) {
          setChecking(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const INACTIVE_RELOCK_MS = 15_000;
    const BACKGROUND_RELOCK_MS = 20_000;
    const sub = AppState.addEventListener("change", (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (pickerActiveCountRef.current > 0 || Date.now() < suppressRelockUntilRef.current) {
        wentBackgroundAtRef.current = null;
        inactiveSinceRef.current = null;
        return;
      }
      if (nextState === "background") {
        if (wentBackgroundAtRef.current === null) {
          wentBackgroundAtRef.current = Date.now();
        }
        inactiveSinceRef.current = null;
      } else if (nextState === "inactive") {
        if (inactiveSinceRef.current === null) {
          inactiveSinceRef.current = Date.now();
        }
      } else if (nextState === "active") {
        const bgElapsed = wentBackgroundAtRef.current !== null ? Date.now() - wentBackgroundAtRef.current : 0;
        const inactiveElapsed = inactiveSinceRef.current !== null ? Date.now() - inactiveSinceRef.current : 0;
        const shouldLock =
          (wentBackgroundAtRef.current !== null && bgElapsed >= BACKGROUND_RELOCK_MS) ||
          inactiveElapsed >= INACTIVE_RELOCK_MS;
        wentBackgroundAtRef.current = null;
        inactiveSinceRef.current = null;
        if (!shouldLock && prevState === "active") return;
        void isAppPinEnabled()
          .then((enabled) => {
            setStorageReadError(null);
            setPinEnabled(enabled);
            if (!enabled) {
              manualLockSuppressRef.current = false;
              setLocked(false);
              setErrorText(null);
              return;
            }
            if (shouldLock && prevState !== "active") {
              manualLockSuppressRef.current = false;
              clearSessionAdminPins();
              setLocked(true);
              setPinInput("");
              setErrorText(null);
            }
          })
          .catch((err) => {
            setPinEnabled(true);
            setLocked(true);
            setStorageReadError(mapPinReadError(err, strings, true));
          });
      }
    });
    return () => sub.remove();
  }, [clearSessionAdminPins, strings]);

  const lockNow = useCallback(() => {
    if (!pinEnabled) return;
    manualLockSuppressRef.current = true;
    clearSessionAdminPins();
    setPinInput("");
    setErrorText(null);
    setLocked(true);
  }, [clearSessionAdminPins, pinEnabled]);

  const runWithPickerGuard = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    pickerActiveCountRef.current += 1;
    wentBackgroundAtRef.current = null;
    inactiveSinceRef.current = null;
    try {
      return await fn();
    } finally {
      pickerActiveCountRef.current = Math.max(0, pickerActiveCountRef.current - 1);
      suppressRelockUntilRef.current = Date.now() + 2_000;
      wentBackgroundAtRef.current = null;
      inactiveSinceRef.current = null;
    }
  }, []);

  const runWithExternalAuthGuard = useCallback(
    async <T,>(fn: () => Promise<T>, maxDurationMs = 180_000): Promise<T> => {
      const safeDuration = Math.max(20_000, Math.min(300_000, maxDurationMs));
      suppressRelockUntilRef.current = Math.max(suppressRelockUntilRef.current, Date.now() + safeDuration);
      wentBackgroundAtRef.current = null;
      inactiveSinceRef.current = null;
      try {
        return await fn();
      } finally {
        suppressRelockUntilRef.current = Date.now() + 2_000;
        wentBackgroundAtRef.current = null;
        inactiveSinceRef.current = null;
      }
    },
    [],
  );

  const performRecoveryReset = useCallback(async () => {
    if (resetting) return;
    setResetting(true);
    try {
      await disableAppPin();
      await clearAllHosts();
      await refreshPinStatus();
      triggerHaptic("warning");
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : strings.resetPinFailed);
    } finally {
      setResetting(false);
    }
  }, [clearAllHosts, refreshPinStatus, resetting, strings.resetPinFailed]);

  const handleRequestResetPairing = useCallback(() => {
    const title = strings.resetPairingAlertTitle;
    const message = strings.resetPairingAlertMessage;
    if (Platform.OS === "web") {
      const g = globalThis as { confirm?: (msg: string) => boolean };
      if (typeof g.confirm === "function") {
        if (g.confirm(`${title}\n\n${message}`)) {
          void performRecoveryReset();
        }
        return;
      }
    }
    Alert.alert(title, message, [
      { text: strings.cancel, style: "cancel" },
      {
        text: strings.resetUnpairConfirm,
        style: "destructive",
        onPress: () => void performRecoveryReset(),
      },
    ]);
  }, [
    performRecoveryReset,
    strings.cancel,
    strings.resetPairingAlertMessage,
    strings.resetPairingAlertTitle,
    strings.resetUnpairConfirm,
  ]);

  const handleBiometricUnlock = useCallback(async () => {
    if (verifyingRef.current || resetting) return;
    verifyingRef.current = true;
    setVerifying(true);
    setErrorText(null);
    try {
      const res = await runWithPickerGuard(() => authenticateBiometricUnlock());
      if (res.ok) {
        manualLockSuppressRef.current = false;
        triggerHaptic("success");
        setLocked(false);
        setPinInput("");
        setErrorText(null);
      } else if (res.error) {
        setErrorText(res.error);
      }
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  }, [resetting, runWithPickerGuard]);

  useEffect(() => {
    if (!locked || storageReadError) {
      biometricAutoAttemptedRef.current = false;
      manualLockSuppressRef.current = false;
      return;
    }
    let active = true;
    void Promise.all([getBiometricUnlockAvailability(), isBiometricUnlockEnabled()]).then(
      ([avail, enabled]) => {
        if (!active) return;
        const ready = Boolean(enabled && avail.supported && avail.enrolled);
        setBiometricReady(ready);
        setBiometricLabel(avail.label);
        if (ready && !biometricAutoAttemptedRef.current && !manualLockSuppressRef.current) {
          biometricAutoAttemptedRef.current = true;
          void handleBiometricUnlock();
        }
      },
    );
    return () => {
      active = false;
    };
  }, [handleBiometricUnlock, locked, storageReadError]);

  const handleUnlock = async () => {
    if (verifying || !pinInput.trim()) return;
    setVerifying(true);
    setErrorText(null);
    try {
      const result = await verifyAppPin(pinInput);
      if (result.ok) {
        manualLockSuppressRef.current = false;
        triggerHaptic("success");
        setLocked(false);
        setPinInput("");
        setErrorText(null);
      } else {
        triggerHaptic("error");
        if (!reducedMotion) {
          shakeX.value = withSequence(
            withTiming(-9, { duration: 45 }),
            withTiming(9, { duration: 55 }),
            withTiming(-6, { duration: 50 }),
            withTiming(6, { duration: 50 }),
            withTiming(0, { duration: 60 }),
          );
        }
        setErrorText(mapPinVerifyError(result, strings, t));
      }
    } finally {
      setVerifying(false);
    }
  };

  const value = useMemo<AppPinLockContextValue>(
    () => ({
      pinEnabled,
      locked,
      refreshPinStatus,
      lockNow,
      runWithPickerGuard,
      runWithExternalAuthGuard,
    }),
    [pinEnabled, locked, refreshPinStatus, lockNow, runWithPickerGuard, runWithExternalAuthGuard],
  );

  if (checking) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator color={palette.accent} size="large" />
      </SafeAreaView>
    );
  }

  return (
    <AppPinLockContext.Provider value={value}>
      <View style={styles.flex}>
        <View
          style={styles.flex}
          accessibilityElementsHidden={locked}
          importantForAccessibility={locked ? "no-hide-descendants" : "auto"}
        >
          {children}
        </View>
        <Modal
          visible={locked}
          animationType="fade"
          presentationStyle="fullScreen"
          transparent={false}
          onRequestClose={() => {}}
        >
          <HorizonShell
            activeDock="hub"
            hideDock
            hostPillLabel={strings.pinLockedPill}
            hostPillTone="warning"
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.lockCenter}
            >
              <MotionEntrance offsetY={14}>
                <Animated.View style={[styles.lockCard, shakeStyle]}>
                  <Text style={styles.lockBadge}>{strings.pinSecurityBadge}</Text>
                  <Text style={styles.lockTitle}>{strings.enterAppPinTitle}</Text>
                  <Text style={styles.lockSubtitle}>{strings.pinGateSubtitle}</Text>

                  {storageReadError || errorText ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{storageReadError ?? errorText}</Text>
                    </View>
                  ) : null}

                  {storageReadError ? (
                    <MotionPressable
                      disabled={resetting}
                      haptic="light"
                      onPress={() => void refreshPinStatus()}
                      style={styles.unlockBtn}
                    >
                      <Text style={styles.unlockBtnText}>{strings.reloadKeychain}</Text>
                    </MotionPressable>
                  ) : (
                    <>
                      <TextInput
                        value={pinInput}
                        onChangeText={(txt) => {
                          setPinInput(txt);
                          if (errorText) setErrorText(null);
                        }}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="default"
                        maxLength={12}
                        autoFocus={!biometricReady}
                        placeholder={strings.pinRangePlaceholder}
                        placeholderTextColor={palette.textSubtle}
                        onSubmitEditing={() => void handleUnlock()}
                        style={styles.pinInput}
                      />

                      <MotionPressable
                        disabled={verifying || resetting || !pinInput.trim()}
                        haptic="light"
                        onPress={() => void handleUnlock()}
                        style={[
                          styles.unlockBtn,
                          (verifying || resetting || !pinInput.trim()) && styles.unlockBtnDisabled,
                        ]}
                      >
                        <Text style={styles.unlockBtnText}>
                          {verifying ? strings.checking : strings.unlock}
                        </Text>
                      </MotionPressable>
                      {biometricReady ? (
                        <MotionPressable
                          disabled={verifying || resetting}
                          haptic="light"
                          onPress={() => void handleBiometricUnlock()}
                          style={[styles.resetBtn, (verifying || resetting) && styles.unlockBtnDisabled]}
                        >
                          <Text style={[styles.resetBtnText, { color: palette.accent }]}>
                            {language === "en"
                              ? `Unlock with ${biometricLabel}`
                              : `Buka dengan ${biometricLabel}`}
                          </Text>
                        </MotionPressable>
                      ) : null}
                    </>
                  )}

                  <MotionPressable
                    disabled={resetting}
                    haptic="warning"
                    onPress={handleRequestResetPairing}
                    style={[styles.resetBtn, resetting && styles.unlockBtnDisabled]}
                  >
                    <Text style={styles.resetBtnText}>
                      {resetting ? strings.resetting : strings.resetUnpairBtn}
                    </Text>
                  </MotionPressable>

                  <Text style={styles.helpText}>{strings.forgotPinHelp}</Text>
                </Animated.View>
              </MotionEntrance>
            </ScrollView>
          </HorizonShell>
        </Modal>
      </View>
    </AppPinLockContext.Provider>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    flex: { flex: 1 },
    center: {
      flex: 1,
      backgroundColor: palette.canvas,
      alignItems: "center",
      justifyContent: "center",
    },
    lockOverlay: {
      flex: 1,
      backgroundColor: palette.canvas,
    },
    lockCenter: {
      flexGrow: 1,
      justifyContent: "center",
      padding: 24,
    },
    lockCard: {
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 22,
      padding: 22,
      gap: 12,
    },
    lockBadge: {
      color: palette.sky,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.4,
    },
    lockTitle: {
      color: palette.text,
      fontSize: 24,
      fontWeight: "700",
    },
    lockSubtitle: {
      color: palette.textMuted,
      fontSize: 13,
      lineHeight: 19,
    },
    errorBox: {
      backgroundColor: palette.mode === "light" ? "#FEF2F2" : "#2C0B12",
      borderColor: palette.danger,
      borderWidth: 1,
      borderRadius: 12,
      padding: 10,
    },
    errorText: {
      color: palette.mode === "light" ? palette.danger : "#FECDD3",
      fontSize: 12.5,
      fontWeight: "600",
    },
    pinInput: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 14,
      color: palette.text,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 18,
      fontWeight: "700",
      letterSpacing: 4,
      textAlign: "center",
    },
    unlockBtn: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 999,
      paddingVertical: 14,
      alignItems: "center",
      marginTop: 4,
    },
    unlockBtnDisabled: {
      opacity: 0.45,
    },
    unlockBtnText: {
      color: palette.dockActiveFg,
      fontSize: 15,
      fontWeight: "700",
    },
    resetBtn: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 999,
      paddingVertical: 11,
      alignItems: "center",
    },
    resetBtnText: {
      color: palette.danger,
      fontSize: 13,
      fontWeight: "600",
    },
    helpText: {
      color: palette.textSubtle,
      fontSize: 11.5,
      lineHeight: 17,
      textAlign: "center",
      marginTop: 4,
    },
  });
}
