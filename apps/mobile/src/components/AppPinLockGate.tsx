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
  AppState,
  Modal,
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
import { isAppPinEnabled, verifyAppPin } from "../security/pinLock";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { MotionEntrance, MotionPressable, triggerHaptic } from "./MobileMotion";
import { HorizonShell } from "./MobileShell";

interface AppPinLockContextValue {
  pinEnabled: boolean;
  locked: boolean;
  refreshPinStatus: () => Promise<void>;
  lockNow: () => void;
}

const AppPinLockContext = createContext<AppPinLockContextValue | null>(null);

export function useAppPinLock(): AppPinLockContextValue {
  const ctx = useContext(AppPinLockContext);
  if (!ctx) {
    throw new Error("useAppPinLock must be used inside AppPinLockGate");
  }
  return ctx;
}

export function AppPinLockGate({ children }: PropsWithChildren) {
  const palette = useHorizonPalette();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { clearSessionAdminPins } = useHost();
  const reducedMotion = useReducedMotion();
  const shakeX = useSharedValue(0);
  const [checking, setChecking] = useState(true);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [locked, setLocked] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const appStateRef = useRef<string | null | undefined>(AppState.currentState);
  const wentBackgroundAtRef = useRef<number | null>(null);
  const inactiveSinceRef = useRef<number | null>(null);

  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeX.value }],
  }));

  const refreshPinStatus = useCallback(async () => {
    const enabled = await isAppPinEnabled();
    setPinEnabled(enabled);
    if (!enabled) {
      setLocked(false);
      setErrorText(null);
      setPinInput("");
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const enabled = await isAppPinEnabled().catch(() => false);
      if (!active) return;
      setPinEnabled(enabled);
      setLocked(enabled);
      setChecking(false);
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
        if (!shouldLock) return;
        void isAppPinEnabled().then((enabled) => {
          setPinEnabled(enabled);
          if (enabled && prevState !== "active") {
            clearSessionAdminPins();
            setLocked(true);
            setPinInput("");
            setErrorText(null);
          }
        });
      }
    });
    return () => sub.remove();
  }, [clearSessionAdminPins]);

  const lockNow = useCallback(() => {
    if (!pinEnabled) return;
    clearSessionAdminPins();
    setPinInput("");
    setErrorText(null);
    setLocked(true);
  }, [clearSessionAdminPins, pinEnabled]);

  const handleUnlock = async () => {
    if (verifying || !pinInput.trim()) return;
    setVerifying(true);
    setErrorText(null);
    try {
      const result = await verifyAppPin(pinInput);
      if (result.ok) {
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
        setErrorText(result.error);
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
    }),
    [pinEnabled, locked, refreshPinStatus, lockNow],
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
          <HorizonShell activeDock="hub" hideDock hostPillLabel="Terkunci PIN" hostPillTone="warning">
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.lockCenter}
            >
              <MotionEntrance offsetY={14}>
                <Animated.View style={[styles.lockCard, shakeStyle]}>
                  <Text style={styles.lockBadge}>KUNCI KEAMANAN SAPBOT</Text>
                  <Text style={styles.lockTitle}>Masukkan PIN Aplikasi</Text>
                  <Text style={styles.lockSubtitle}>Sesi companion Anda dilindungi PIN lokal.</Text>

                  {errorText ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{errorText}</Text>
                    </View>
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
                    keyboardType="default"
                    maxLength={12}
                    autoFocus
                    placeholder="PIN 4–12 karakter"
                    placeholderTextColor={palette.textSubtle}
                    onSubmitEditing={() => void handleUnlock()}
                    style={styles.pinInput}
                  />

                  <MotionPressable
                    disabled={verifying || !pinInput.trim()}
                    haptic="light"
                    onPress={() => void handleUnlock()}
                    style={[styles.unlockBtn, (verifying || !pinInput.trim()) && styles.unlockBtnDisabled]}
                  >
                    <Text style={styles.unlockBtnText}>{verifying ? "Memeriksa..." : "Buka Kunci"}</Text>
                  </MotionPressable>

                  <Text style={styles.helpText}>
                    Lupa PIN? Buka SapBot Desktop di Mac atau pengaturan Host untuk menjeda atau memutar ulang
                    token perangkat.
                  </Text>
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
    helpText: {
      color: palette.textSubtle,
      fontSize: 11.5,
      lineHeight: 17,
      textAlign: "center",
      marginTop: 4,
    },
  });
}
