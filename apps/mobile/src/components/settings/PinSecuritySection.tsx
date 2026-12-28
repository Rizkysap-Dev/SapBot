import {
  DEFAULT_HOST_PERSONALITY,
  MAX_HOST_PERSONALITY_LENGTH,
  type PersonalSettings,
  type SecurityComfortLevel,
  type ServerSettings,
  type SystemMetrics,
} from "@sapbot/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
import type { MobileTranslator, SapBotMobileStrings } from "../../i18n";
import { useI18n } from "../../i18n";
import {
  type BiometricAvailability,
  disableAppPin,
  getBiometricUnlockAvailability,
  isBiometricUnlockEnabled,
  type PinLockErrorCode,
  setAppPin,
  setBiometricUnlockEnabled,
  verifyAppPin,
} from "../../security/pinLock";
import type { SettingsStyles } from "../../styles/settingsStyles";
import { type HorizonPalette, type MobileThemePreference, useMobileThemePreference } from "../../theme";
import { isAdminPinRequiredError, isAdminPinUnconfiguredError } from "../agents/shared";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { MotionEntrance, MotionPressable, triggerHaptic } from "../MobileMotion";
import { confirmTurboModeEnable } from "../turboWarning";
import { HorizonSwitch } from "./HorizonSwitch";

export function AppSecuritySection({
  client,
  isVpsHost,
  pinEnabled,
  serverSettings,
  sessionAdminPin,
  policyNotice,
  palette,
  strings,
  styles,
  t,
  onUpdatePersonalSettings,
  onRefreshPinStatus,
  onLockNow,
  onSetServerSettings,
  onSetSessionAdminPin,
  onSetPolicyNotice,
  sectionMode = "all",
}: {
  client: SapBotMobileClient | null;
  isVpsHost: boolean;
  pinEnabled: boolean;
  serverSettings: ServerSettings | null;
  sessionAdminPin: string;
  policyNotice: string | null;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  t: MobileTranslator;
  onUpdatePersonalSettings: (patch: Partial<PersonalSettings>) => Promise<PersonalSettings | null>;
  onRefreshPinStatus: () => Promise<void>;
  onLockNow: () => void;
  onSetServerSettings: (settings: ServerSettings) => void;
  onSetSessionAdminPin: (pin: string) => void;
  onSetPolicyNotice: (notice: string | null) => void;
  sectionMode?: "all" | "theme" | "security";
}) {
  const themePref = useMobileThemePreference();
  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const themeRequest = useRef(0);
  const pinBusyRef = useRef(false);
  const rdBusySessionRef = useRef<number | null>(null);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const onSetServerSettingsRef = useRef(onSetServerSettings);
  onSetServerSettingsRef.current = onSetServerSettings;
  const onSetSessionAdminPinRef = useRef(onSetSessionAdminPin);
  onSetSessionAdminPinRef.current = onSetSessionAdminPin;
  const onSetPolicyNoticeRef = useRef(onSetPolicyNotice);
  onSetPolicyNoticeRef.current = onSetPolicyNotice;
  const [themeSaveFailed, setThemeSaveFailed] = useState(false);

  function chooseTheme(next: MobileThemePreference) {
    const session = hostSessionRef.current;
    const request = ++themeRequest.current;
    setThemeSaveFailed(false);
    void onUpdatePersonalSettings({ appearanceMode: next }).catch(() => {
      if (mountedRef.current && hostSessionRef.current === session && themeRequest.current === request) {
        setThemeSaveFailed(true);
      }
    });
  }

  const [currentAppPin, setCurrentAppPin] = useState("");
  const [newAppPin, setNewAppPin] = useState("");
  const [confirmAppPin, setConfirmAppPin] = useState("");
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinEditorOpen, setPinEditorOpen] = useState(false);
  const [biometricAvail, setBiometricAvail] = useState<BiometricAvailability>({
    supported: false,
    enrolled: false,
    label: "Biometrics",
  });
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [showRdEnablePinPrompt, setShowRdEnablePinPrompt] = useState(false);
  const [rdEnableBusy, setRdEnableBusy] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      themeRequest.current += 1;
      rdBusySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    themeRequest.current += 1;
    rdBusySessionRef.current = null;
    setThemeSaveFailed(false);
    setShowRdEnablePinPrompt(false);
    setRdEnableBusy(false);
  }, [client]);

  useEffect(() => {
    let active = true;
    void Promise.all([getBiometricUnlockAvailability(), isBiometricUnlockEnabled()]).then(
      ([avail, enabled]) => {
        if (!active) return;
        setBiometricAvail(avail);
        setBiometricEnabled(Boolean(pinEnabled && enabled && avail.supported && avail.enrolled));
      },
    );
    return () => {
      active = false;
    };
  }, [pinEnabled]);

  const formatPinCheckError = (check: {
    error: string;
    errorCode?: PinLockErrorCode;
    retryAfterSeconds?: number;
  }): string => {
    switch (check.errorCode) {
      case "pin_locked":
        return t("pinLockedError", { seconds: check.retryAfterSeconds ?? 5 });
      case "pin_empty":
        return strings.pinEmptyError;
      case "pin_wrong_locked":
        return t("pinWrongLockedError", { seconds: check.retryAfterSeconds ?? 5 });
      case "pin_wrong":
        return strings.pinWrongError;
      default:
        return check.error;
    }
  };

  const handleSaveAppPin = async () => {
    if (pinBusyRef.current) return;
    setPinNotice(null);
    const nextPin = newAppPin.trim();
    if (nextPin.length < 4 || nextPin.length > 12) {
      setPinNotice(strings.settingsAppPinLengthError);
      return;
    }
    if (nextPin !== confirmAppPin.trim()) {
      setPinNotice(strings.settingsAppPinMismatchError);
      return;
    }
    pinBusyRef.current = true;
    setPinBusy(true);
    try {
      if (pinEnabled) {
        const check = await verifyAppPin(currentAppPin);
        if (!mountedRef.current) return;
        if (!check.ok) {
          setPinNotice(formatPinCheckError(check));
          return;
        }
      }
      await setAppPin(nextPin);
      if (!mountedRef.current) return;
      await onRefreshPinStatus();
      if (!mountedRef.current) return;
      setCurrentAppPin("");
      setNewAppPin("");
      setConfirmAppPin("");
      setPinNotice(
        pinEnabled ? stringsRef.current.settingsAppPinUpdated : stringsRef.current.settingsAppPinEnabled,
      );
      triggerHaptic("success");
    } catch (err) {
      if (!mountedRef.current) return;
      setPinNotice(err instanceof Error ? err.message : stringsRef.current.settingsAppPinSaveFailed);
      triggerHaptic("error");
    } finally {
      pinBusyRef.current = false;
      if (mountedRef.current) setPinBusy(false);
    }
  };

  const handleDisableAppPin = async () => {
    if (!pinEnabled || pinBusyRef.current) return;
    setPinNotice(null);
    pinBusyRef.current = true;
    setPinBusy(true);
    try {
      const check = await verifyAppPin(currentAppPin);
      if (!mountedRef.current) return;
      if (!check.ok) {
        setPinNotice(formatPinCheckError(check));
        triggerHaptic("error");
        return;
      }
      await disableAppPin();
      if (!mountedRef.current) return;
      await onRefreshPinStatus();
      if (!mountedRef.current) return;
      setCurrentAppPin("");
      setNewAppPin("");
      setConfirmAppPin("");
      setPinEditorOpen(false);
      setPinNotice(stringsRef.current.settingsAppPinDisabled);
      triggerHaptic("warning");
    } catch (err) {
      if (!mountedRef.current) return;
      setPinNotice(err instanceof Error ? err.message : stringsRef.current.settingsAppPinDisableFailed);
    } finally {
      pinBusyRef.current = false;
      if (mountedRef.current) setPinBusy(false);
    }
  };

  const handleToggleRemoteDesktop = async (nextValue: boolean, suppliedPin?: string) => {
    const session = hostSessionRef.current;
    if (!client || !serverSettings || rdBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    onSetPolicyNoticeRef.current(null);
    if (!nextValue) {
      rdBusySessionRef.current = session;
      const prev = serverSettings;
      onSetServerSettingsRef.current({ ...serverSettings, remoteDesktopEnabled: false });
      try {
        const updated = await client.updateServerSettings({ remoteDesktopEnabled: false });
        if (!isCurrentSession()) return;
        onSetServerSettingsRef.current(updated);
        setShowRdEnablePinPrompt(false);
        onSetPolicyNoticeRef.current(stringsRef.current.settingsRdDisabledNotice);
        triggerHaptic("warning");
      } catch (err) {
        if (!isCurrentSession()) return;
        onSetServerSettingsRef.current(prev);
        onSetPolicyNoticeRef.current(
          err instanceof Error ? err.message : stringsRef.current.settingsRdDisableFailed,
        );
        triggerHaptic("error");
      } finally {
        if (rdBusySessionRef.current === session) rdBusySessionRef.current = null;
      }
      return;
    }

    const effectivePin = (suppliedPin ?? sessionAdminPin).trim();
    if (!effectivePin) {
      setShowRdEnablePinPrompt(true);
      onSetPolicyNoticeRef.current(stringsRef.current.settingsRdNeedPinNotice);
      return;
    }

    rdBusySessionRef.current = session;
    setRdEnableBusy(true);
    try {
      const updated = await client.updateServerSettings({ remoteDesktopEnabled: true }, effectivePin);
      if (!isCurrentSession()) return;
      onSetServerSettingsRef.current(updated);
      onSetSessionAdminPinRef.current(effectivePin);
      setShowRdEnablePinPrompt(false);
      onSetPolicyNoticeRef.current(stringsRef.current.settingsRdEnabledNotice);
      triggerHaptic("success");
    } catch (err) {
      if (!isCurrentSession()) return;
      const msg = err instanceof Error ? err.message : stringsRef.current.settingsRdEnableFailed;
      setShowRdEnablePinPrompt(!isAdminPinUnconfiguredError(err));
      onSetPolicyNoticeRef.current(msg);
      triggerHaptic("error");
    } finally {
      if (rdBusySessionRef.current === session) rdBusySessionRef.current = null;
      if (isCurrentSession()) setRdEnableBusy(false);
    }
  };

  const showTheme = sectionMode === "all" || sectionMode === "theme";
  const showSecurity = sectionMode === "all" || sectionMode === "security";

  return (
    <View style={styles.card}>
      <Text style={styles.cardEyebrow}>
        {sectionMode === "theme"
          ? strings.settingsThemeTitle.toUpperCase()
          : strings.settingsPreferencesEyebrow}
      </Text>

      {showTheme ? (
        <>
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>{strings.settingsThemeTitle}</Text>
              <Text style={styles.muted}>{strings.settingsThemeSubtitle}</Text>
            </View>
            <HorizonSwitch
              value={palette.mode === "dark"}
              palette={palette}
              accessibilityLabel={strings.settingsThemeA11y}
              onPress={() => chooseTheme(palette.mode === "dark" ? "light" : "dark")}
            />
          </View>

          <View accessibilityRole="radiogroup" style={styles.themeModeRow}>
            {(
              [
                { id: "system", label: strings.settingsThemeSystem },
                { id: "dark", label: strings.settingsThemeDark },
                { id: "light", label: strings.settingsThemeLight },
              ] as const
            ).map((opt) => {
              const active = themePref === opt.id;
              return (
                <MotionPressable
                  key={opt.id}
                  haptic="selection"
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                  onPress={() => chooseTheme(opt.id)}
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

          {themeSaveFailed ? (
            <Text accessibilityRole="alert" style={styles.policyNotice}>
              {strings.settingsThemeSaveFailed}
            </Text>
          ) : null}
        </>
      ) : null}

      {showTheme && showSecurity ? <View style={styles.divider} /> : null}

      {showSecurity ? (
        <>
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>{strings.settingsAppPinTitle}</Text>
              <Text style={styles.muted}>
                {pinEnabled ? strings.settingsAppPinEnabledSub : strings.settingsAppPinDisabledSub}
              </Text>
            </View>
            <HorizonSwitch
              value={pinEnabled || pinEditorOpen}
              palette={palette}
              accessibilityLabel={strings.settingsAppPinTitle}
              onPress={() => {
                if (pinEnabled) {
                  setPinEditorOpen((prev) => {
                    const next = !prev;
                    if (next && !pinNotice) {
                      setPinNotice(strings.settingsAppPinPromptCurrent);
                    }
                    return next;
                  });
                } else {
                  setPinNotice(null);
                  setPinEditorOpen((prev) => !prev);
                }
              }}
            />
          </View>

          {!pinEditorOpen && pinNotice ? <Text style={styles.policyNotice}>{pinNotice}</Text> : null}

          {pinEnabled && biometricAvail.supported && biometricAvail.enrolled ? (
            <View style={styles.switchRow}>
              <View style={styles.switchMeta}>
                <Text style={styles.switchTitle}>{`${biometricAvail.label} Unlock`}</Text>
                <Text style={styles.muted}>
                  {t("settingsBiometricUnlockDesc", { label: biometricAvail.label })}
                </Text>
              </View>
              <HorizonSwitch
                value={biometricEnabled}
                palette={palette}
                accessibilityLabel={`${biometricAvail.label} Unlock`}
                onPress={() => {
                  const next = !biometricEnabled;
                  void setBiometricUnlockEnabled(next)
                    .then(() => {
                      setBiometricEnabled(next);
                      setPinNotice(
                        next
                          ? t("settingsBiometricEnabledNotice", { label: biometricAvail.label })
                          : t("settingsBiometricDisabledNotice", { label: biometricAvail.label }),
                      );
                      triggerHaptic("selection");
                    })
                    .catch((err) => {
                      setPinNotice(
                        err instanceof Error ? err.message : strings.settingsBiometricToggleFailed,
                      );
                      triggerHaptic("error");
                    });
                }}
              />
            </View>
          ) : null}

          {pinEditorOpen && (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              {pinEnabled ? (
                <TextInput
                  value={currentAppPin}
                  onChangeText={setCurrentAppPin}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="default"
                  maxLength={12}
                  placeholder={strings.settingsAppPinCurrentPlaceholder}
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              ) : null}
              <TextInput
                value={newAppPin}
                onChangeText={setNewAppPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="default"
                maxLength={12}
                placeholder={
                  pinEnabled ? strings.settingsAppPinNewPlaceholder : strings.settingsAppPinCreatePlaceholder
                }
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <TextInput
                value={confirmAppPin}
                onChangeText={setConfirmAppPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="default"
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (!pinBusy && newAppPin.trim()) void handleSaveAppPin();
                }}
                maxLength={12}
                placeholder={strings.settingsAppPinConfirmPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={pinBusy || !newAppPin.trim()}
                  onPress={() => void handleSaveAppPin()}
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    (pinBusy || !newAppPin.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {pinEnabled ? strings.settingsAppPinUpdateBtn : strings.settingsAppPinEnableBtn}
                  </Text>
                </MotionPressable>
                {pinEnabled ? (
                  <>
                    <MotionPressable
                      haptic="warning"
                      disabled={pinBusy}
                      onPress={() => void handleDisableAppPin()}
                      style={[styles.secondaryBtn, pinBusy && styles.disabled]}
                    >
                      <Text style={styles.secondaryBtnText}>{strings.settingsAppPinDisableBtn}</Text>
                    </MotionPressable>
                    <MotionPressable haptic="selection" onPress={onLockNow} style={styles.secondaryBtn}>
                      <Text style={styles.secondaryBtnText}>{strings.settingsAppPinLockBtn}</Text>
                    </MotionPressable>
                  </>
                ) : null}
              </View>
              {pinNotice ? <Text style={styles.policyNotice}>{pinNotice}</Text> : null}
            </MotionEntrance>
          )}

          <View style={styles.divider} />

          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {isVpsHost ? strings.settingsRdHostTitle : strings.settingsRdMacTitle}
              </Text>
              <Text style={styles.muted}>
                {serverSettings?.remoteDesktopEnabled
                  ? strings.settingsRdEnabledSub
                  : isVpsHost
                    ? strings.settingsRdDisabledVpsSub
                    : strings.settingsRdDisabledMacSub}
              </Text>
            </View>
            <HorizonSwitch
              value={serverSettings?.remoteDesktopEnabled ?? false}
              palette={palette}
              accessibilityLabel={isVpsHost ? strings.settingsRdHostTitle : strings.settingsRdMacTitle}
              onPress={() => void handleToggleRemoteDesktop(!(serverSettings?.remoteDesktopEnabled ?? false))}
            />
          </View>
          {showRdEnablePinPrompt ? (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              <BiometricRemotePinButton
                disabled={rdEnableBusy}
                onUnlocked={(pin) => {
                  onSetSessionAdminPin(pin);
                  void handleToggleRemoteDesktop(true, pin);
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={onSetSessionAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (!rdEnableBusy && sessionAdminPin.trim()) {
                    void handleToggleRemoteDesktop(true, sessionAdminPin);
                  }
                }}
                maxLength={32}
                placeholder={strings.rdPinPlaceholderRange}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={rdEnableBusy || !sessionAdminPin.trim()}
                  onPress={() => void handleToggleRemoteDesktop(true, sessionAdminPin)}
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    (rdEnableBusy || !sessionAdminPin.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {rdEnableBusy ? strings.settingsRdEnablingBtn : strings.settingsRdEnableBtn}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    setShowRdEnablePinPrompt(false);
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}
          {policyNotice ? <Text style={styles.policyNotice}>{policyNotice}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

export function HostTelemetryPolicySection({
  client,
  isVpsHost,
  isDeviceSession = false,
  openPinEditorSignal = 0,
  sectionMode = "all",
  metrics,
  adminPinConfigured,
  serverSettings,
  sessionAdminPin,
  policyNotice,
  remoteAdminPinNotice,
  palette,
  strings,
  styles,
  t,
  onReloadAll,
  onSetAdminPinConfigured,
  onSetServerSettings,
  onSetSessionAdminPin,
  onSetPolicyNotice,
  onSetRemoteAdminPinNotice,
}: {
  client: SapBotMobileClient | null;
  isVpsHost: boolean;
  isDeviceSession?: boolean;
  openPinEditorSignal?: number;
  sectionMode?: "all" | "security" | "diagnostics";
  metrics: SystemMetrics | null;
  adminPinConfigured: boolean | null;
  serverSettings: ServerSettings | null;
  sessionAdminPin: string;
  policyNotice: string | null;
  remoteAdminPinNotice: string | null;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  t: MobileTranslator;
  onReloadAll: () => void;
  onSetAdminPinConfigured: (configured: boolean) => void;
  onSetServerSettings: (settings: ServerSettings) => void;
  onSetSessionAdminPin: (pin: string) => void;
  onSetPolicyNotice: (notice: string | null) => void;
  onSetRemoteAdminPinNotice: (notice: string | null) => void;
}) {
  const {
    biometricAdminPinAvailable,
    hasStoredBiometricAdminPin,
    saveBiometricAdminPin,
    clearBiometricAdminPin,
    adminUnlockStatus,
    refreshAdminUnlockStatus,
    lockAdminSession,
    requestAdminUnlock,
  } = useHost();
  const { language } = useI18n();
  const [comfortBusy, setComfortBusy] = useState(false);
  const [comfortNotice, setComfortNotice] = useState<string | null>(null);
  const [remoteAdminPinOpen, setRemoteAdminPinOpen] = useState(false);
  const [saveRemotePinBiometric, setSaveRemotePinBiometric] = useState(true);
  const [remoteCurrentAdminPin, setRemoteCurrentAdminPin] = useState("");
  const [remoteNewAdminPin, setRemoteNewAdminPin] = useState("");
  const [remoteOwnerPassword, setRemoteOwnerPassword] = useState("");
  const [remoteAdminPinBusy, setRemoteAdminPinBusy] = useState(false);
  const [showRdApprovalPinPrompt, setShowRdApprovalPinPrompt] = useState(false);
  const [pendingRdApprovalValue, setPendingRdApprovalValue] = useState<boolean | null>(null);
  const [rdApprovalBusy, setRdApprovalBusy] = useState(false);
  const [hostPersonalityDraft, setHostPersonalityDraft] = useState(serverSettings?.hostPersonality ?? "");
  const [hostPersonalityNotice, setHostPersonalityNotice] = useState<string | null>(null);
  const [showHostPersonalityPinPrompt, setShowHostPersonalityPinPrompt] = useState(false);
  const [hostPersonalityBusy, setHostPersonalityBusy] = useState(false);
  const [showGlobalTurboPinPrompt, setShowGlobalTurboPinPrompt] = useState(false);
  const [pendingGlobalTurboValue, setPendingGlobalTurboValue] = useState<boolean | null>(null);
  const [globalTurboBusy, setGlobalTurboBusy] = useState(false);
  const [globalTurboNotice, setGlobalTurboNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const comfortBusySessionRef = useRef<number | null>(null);
  const globalTurboBusySessionRef = useRef<number | null>(null);
  const hostPersonalityBusySessionRef = useRef<number | null>(null);
  const remoteAdminPinBusySessionRef = useRef<number | null>(null);
  const rdApprovalBusySessionRef = useRef<number | null>(null);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const tRef = useRef(t);
  tRef.current = t;
  const languageRef = useRef(language);
  languageRef.current = language;
  const onSetAdminPinConfiguredRef = useRef(onSetAdminPinConfigured);
  onSetAdminPinConfiguredRef.current = onSetAdminPinConfigured;
  const onSetServerSettingsRef = useRef(onSetServerSettings);
  onSetServerSettingsRef.current = onSetServerSettings;
  const onSetSessionAdminPinRef = useRef(onSetSessionAdminPin);
  onSetSessionAdminPinRef.current = onSetSessionAdminPin;
  const onSetPolicyNoticeRef = useRef(onSetPolicyNotice);
  onSetPolicyNoticeRef.current = onSetPolicyNotice;
  const onSetRemoteAdminPinNoticeRef = useRef(onSetRemoteAdminPinNotice);
  onSetRemoteAdminPinNoticeRef.current = onSetRemoteAdminPinNotice;
  const saveBiometricAdminPinRef = useRef(saveBiometricAdminPin);
  saveBiometricAdminPinRef.current = saveBiometricAdminPin;
  const clearBiometricAdminPinRef = useRef(clearBiometricAdminPin);
  clearBiometricAdminPinRef.current = clearBiometricAdminPin;
  const refreshAdminUnlockStatusRef = useRef(refreshAdminUnlockStatus);
  refreshAdminUnlockStatusRef.current = refreshAdminUnlockStatus;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      comfortBusySessionRef.current = null;
      globalTurboBusySessionRef.current = null;
      hostPersonalityBusySessionRef.current = null;
      remoteAdminPinBusySessionRef.current = null;
      rdApprovalBusySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    comfortBusySessionRef.current = null;
    globalTurboBusySessionRef.current = null;
    hostPersonalityBusySessionRef.current = null;
    remoteAdminPinBusySessionRef.current = null;
    rdApprovalBusySessionRef.current = null;
    setComfortBusy(false);
    setComfortNotice(null);
    setRemoteAdminPinOpen(false);
    setRemoteCurrentAdminPin("");
    setRemoteNewAdminPin("");
    setRemoteOwnerPassword("");
    setRemoteAdminPinBusy(false);
    setShowRdApprovalPinPrompt(false);
    setPendingRdApprovalValue(null);
    setRdApprovalBusy(false);
    setHostPersonalityDraft("");
    setHostPersonalityNotice(null);
    setShowHostPersonalityPinPrompt(false);
    setHostPersonalityBusy(false);
    setShowGlobalTurboPinPrompt(false);
    setPendingGlobalTurboValue(null);
    setGlobalTurboBusy(false);
    setGlobalTurboNotice(null);
  }, [client]);

  const currentComfortLevel: SecurityComfortLevel =
    serverSettings?.securityComfortLevel ?? adminUnlockStatus?.comfortLevel ?? "comfortable";
  const currentUnlockTtl = serverSettings?.adminUnlockTtlMinutes ?? adminUnlockStatus?.ttlMinutes ?? 30;
  const remainingMinutes = adminUnlockStatus?.unlocked
    ? Math.max(1, Math.ceil(adminUnlockStatus.remainingSeconds / 60))
    : 0;

  const handleUpdateComfortPolicy = async (patch: {
    securityComfortLevel?: SecurityComfortLevel;
    adminUnlockTtlMinutes?: number;
  }) => {
    const session = hostSessionRef.current;
    if (!client || comfortBusy || comfortBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    comfortBusySessionRef.current = session;
    setComfortBusy(true);
    setComfortNotice(null);
    try {
      const updated = await client.updateServerSettings(patch, sessionAdminPin.trim() || undefined);
      if (!isCurrentSession()) return;
      onSetServerSettingsRef.current(updated);
      await refreshAdminUnlockStatusRef.current();
      if (!isCurrentSession()) return;
      setComfortNotice(
        languageRef.current === "en"
          ? "Security comfort policy updated."
          : "Pengaturan kenyamanan keamanan diperbarui.",
      );
      triggerHaptic("success");
    } catch (err) {
      if (!isCurrentSession()) return;
      setComfortNotice(
        err instanceof Error
          ? err.message
          : languageRef.current === "en"
            ? "Failed to update security policy."
            : "Gagal memperbarui kebijakan keamanan.",
      );
      triggerHaptic("error");
    } finally {
      if (comfortBusySessionRef.current === session) comfortBusySessionRef.current = null;
      if (isCurrentSession()) setComfortBusy(false);
    }
  };

  const commitGlobalTurbo = async (enable: boolean, suppliedPin?: string, existingSession?: number) => {
    const session = existingSession ?? hostSessionRef.current;
    if (!client) return;
    if (existingSession === undefined) {
      if (globalTurboBusySessionRef.current === session) return;
      globalTurboBusySessionRef.current = session;
    }
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    setGlobalTurboBusy(true);
    setGlobalTurboNotice(null);
    const pin = (suppliedPin ?? sessionAdminPin).trim() || undefined;
    try {
      const updated = await client.updateServerSettings(
        enable
          ? { globalTurboModeEnabled: true, globalTurboAcknowledgedAt: new Date().toISOString() }
          : { globalTurboModeEnabled: false },
        pin,
      );
      if (!isCurrentSession()) return;
      onSetServerSettingsRef.current(updated);
      if (pin) onSetSessionAdminPinRef.current(pin);
      setShowGlobalTurboPinPrompt(false);
      setPendingGlobalTurboValue(null);
      setGlobalTurboNotice(
        updated.globalTurboModeEnabled
          ? languageRef.current === "en"
            ? "Global Turbo Mode enabled."
            : "Mode Turbo Global diaktifkan."
          : languageRef.current === "en"
            ? "Global Turbo Mode disabled."
            : "Mode Turbo Global dimatikan.",
      );
      triggerHaptic(updated.globalTurboModeEnabled ? "warning" : "selection");
    } catch (err) {
      if (!isCurrentSession()) return;
      if (isAdminPinRequiredError(err)) {
        setPendingGlobalTurboValue(enable);
        setShowGlobalTurboPinPrompt(true);
        setGlobalTurboNotice(
          err instanceof Error ? err.message : stringsRef.current.settingsRemotePinNeedCurrentUpdate,
        );
      } else {
        setGlobalTurboNotice(err instanceof Error ? err.message : "Failed to update Global Turbo.");
      }
      triggerHaptic("error");
    } finally {
      if (existingSession === undefined && globalTurboBusySessionRef.current === session) {
        globalTurboBusySessionRef.current = null;
      }
      if (isCurrentSession()) setGlobalTurboBusy(false);
    }
  };

  const handleToggleGlobalTurbo = () => {
    const session = hostSessionRef.current;
    if (!client || !serverSettings || globalTurboBusy || globalTurboBusySessionRef.current === session) {
      return;
    }
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    const nextVal = !serverSettings.globalTurboModeEnabled;
    globalTurboBusySessionRef.current = session;
    void (async () => {
      try {
        if (nextVal) {
          const confirmed = await confirmTurboModeEnable({ language: languageRef.current, scope: "global" });
          if (!confirmed || !isCurrentSession()) return;
        }
        await commitGlobalTurbo(nextVal, undefined, session);
      } finally {
        if (globalTurboBusySessionRef.current === session) {
          globalTurboBusySessionRef.current = null;
        }
      }
    })();
  };

  useEffect(() => {
    setHostPersonalityDraft(serverSettings?.hostPersonality ?? "");
  }, [client, serverSettings?.hostPersonality]);

  useEffect(() => {
    if (openPinEditorSignal > 0) {
      setRemoteAdminPinOpen(true);
    }
  }, [openPinEditorSignal]);

  const handleSaveHostPersonality = async (nextText: string, suppliedPin?: string) => {
    const session = hostSessionRef.current;
    if (!client || !serverSettings || hostPersonalityBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    setHostPersonalityNotice(null);
    const trimmed = nextText.slice(0, MAX_HOST_PERSONALITY_LENGTH);
    const effectivePin = (suppliedPin ?? sessionAdminPin).trim();
    if (adminPinConfigured && !effectivePin) {
      setShowHostPersonalityPinPrompt(true);
      setHostPersonalityNotice(stringsRef.current.settingsHostPersonalityNeedPin);
      return;
    }
    hostPersonalityBusySessionRef.current = session;
    setHostPersonalityBusy(true);
    try {
      const updated = await client.updateServerSettings(
        { hostPersonality: trimmed },
        effectivePin || undefined,
      );
      if (!isCurrentSession()) return;
      onSetServerSettingsRef.current(updated);
      if (effectivePin) onSetSessionAdminPinRef.current(effectivePin);
      setShowHostPersonalityPinPrompt(false);
      setHostPersonalityNotice(stringsRef.current.settingsHostPersonalityUpdated);
      triggerHaptic("success");
    } catch (err) {
      if (!isCurrentSession()) return;
      const msg = err instanceof Error ? err.message : stringsRef.current.settingsHostPersonalityUpdateFailed;
      setShowHostPersonalityPinPrompt(!isAdminPinUnconfiguredError(err));
      setHostPersonalityNotice(msg);
      triggerHaptic("error");
    } finally {
      if (hostPersonalityBusySessionRef.current === session) hostPersonalityBusySessionRef.current = null;
      if (isCurrentSession()) setHostPersonalityBusy(false);
    }
  };

  const handleSaveRemoteAdminPin = async () => {
    const session = hostSessionRef.current;
    if (!client || remoteAdminPinBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    onSetRemoteAdminPinNoticeRef.current(null);
    const nextPin = remoteNewAdminPin.trim();
    if (nextPin.length < 4 || nextPin.length > 32) {
      onSetRemoteAdminPinNoticeRef.current(stringsRef.current.settingsRemotePinLengthError);
      return;
    }
    if (adminPinConfigured && !remoteCurrentAdminPin.trim()) {
      onSetRemoteAdminPinNoticeRef.current(stringsRef.current.settingsRemotePinNeedCurrentUpdate);
      return;
    }
    if (!adminPinConfigured && isDeviceSession && !remoteOwnerPassword.trim()) {
      onSetRemoteAdminPinNoticeRef.current(
        languageRef.current === "en"
          ? "Enter your Owner account password to set the initial Remote Admin PIN."
          : "Masukkan password akun Owner Anda untuk mengatur PIN Admin pertama kali.",
      );
      return;
    }
    remoteAdminPinBusySessionRef.current = session;
    setRemoteAdminPinBusy(true);
    const wasConfigured = Boolean(adminPinConfigured);
    const hostLabel = isVpsHost ? "VPS" : "Mac";
    try {
      const res = await client.setAdminPin({
        pin: nextPin,
        currentPin: adminPinConfigured ? remoteCurrentAdminPin.trim() : undefined,
        ownerPassword: !adminPinConfigured && remoteOwnerPassword ? remoteOwnerPassword : undefined,
      });
      if (!isCurrentSession()) return;
      onSetAdminPinConfiguredRef.current(res.configured);
      onSetSessionAdminPinRef.current(nextPin);
      if (biometricAdminPinAvailable.supported && biometricAdminPinAvailable.enrolled) {
        if (saveRemotePinBiometric) {
          await saveBiometricAdminPinRef.current(nextPin).catch(() => {});
        } else {
          await clearBiometricAdminPinRef.current().catch(() => {});
        }
      }
      if (!isCurrentSession()) return;
      setRemoteCurrentAdminPin("");
      setRemoteNewAdminPin("");
      setRemoteOwnerPassword("");
      setRemoteAdminPinOpen(false);
      onSetRemoteAdminPinNoticeRef.current(
        wasConfigured
          ? tRef.current("settingsRemotePinUpdated", { host: hostLabel })
          : tRef.current("settingsRemotePinEnabled", { host: hostLabel }),
      );
      triggerHaptic("success");
    } catch (err) {
      if (!isCurrentSession()) return;
      onSetRemoteAdminPinNoticeRef.current(
        err instanceof Error ? err.message : stringsRef.current.settingsRemotePinSaveFailed,
      );
      triggerHaptic("error");
    } finally {
      if (remoteAdminPinBusySessionRef.current === session) remoteAdminPinBusySessionRef.current = null;
      if (isCurrentSession()) setRemoteAdminPinBusy(false);
    }
  };

  const handleClearRemoteAdminPin = async () => {
    const session = hostSessionRef.current;
    if (!client || !adminPinConfigured || remoteAdminPinBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    onSetRemoteAdminPinNoticeRef.current(null);
    if (!remoteCurrentAdminPin.trim()) {
      onSetRemoteAdminPinNoticeRef.current(stringsRef.current.settingsRemotePinNeedCurrentClear);
      return;
    }
    remoteAdminPinBusySessionRef.current = session;
    setRemoteAdminPinBusy(true);
    const hostLabel = isVpsHost ? "VPS" : "Mac";
    try {
      const res = await client.clearAdminPin(remoteCurrentAdminPin.trim());
      if (!isCurrentSession()) return;
      await clearBiometricAdminPinRef.current().catch(() => {});
      if (!isCurrentSession()) return;
      onSetAdminPinConfiguredRef.current(res.configured);
      onSetSessionAdminPinRef.current("");
      setRemoteCurrentAdminPin("");
      setRemoteNewAdminPin("");
      setRemoteOwnerPassword("");
      setRemoteAdminPinOpen(false);
      onSetRemoteAdminPinNoticeRef.current(tRef.current("settingsRemotePinCleared", { host: hostLabel }));
      triggerHaptic("warning");
    } catch (err) {
      if (!isCurrentSession()) return;
      onSetRemoteAdminPinNoticeRef.current(
        err instanceof Error ? err.message : stringsRef.current.settingsRemotePinClearFailed,
      );
      triggerHaptic("error");
    } finally {
      if (remoteAdminPinBusySessionRef.current === session) remoteAdminPinBusySessionRef.current = null;
      if (isCurrentSession()) setRemoteAdminPinBusy(false);
    }
  };

  const handleToggleRemoteControlApproval = async (nextValue: boolean, suppliedPin?: string) => {
    const session = hostSessionRef.current;
    if (!client || !serverSettings || rdApprovalBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    onSetPolicyNoticeRef.current(null);
    const effectivePin = (suppliedPin ?? sessionAdminPin).trim();
    if (!effectivePin) {
      setPendingRdApprovalValue(nextValue);
      setShowRdApprovalPinPrompt(true);
      onSetPolicyNoticeRef.current(stringsRef.current.settingsApprovalNeedPinNotice);
      return;
    }

    rdApprovalBusySessionRef.current = session;
    setRdApprovalBusy(true);
    try {
      const updated = await client.updateServerSettings(
        { remoteControlRequireApproval: nextValue },
        effectivePin,
      );
      if (!isCurrentSession()) return;
      onSetServerSettingsRef.current(updated);
      onSetSessionAdminPinRef.current(effectivePin);
      setShowRdApprovalPinPrompt(false);
      setPendingRdApprovalValue(null);
      onSetPolicyNoticeRef.current(
        nextValue
          ? stringsRef.current.settingsApprovalRequiredNotice
          : stringsRef.current.settingsApprovalDirectNotice,
      );
      triggerHaptic("selection");
    } catch (err) {
      if (!isCurrentSession()) return;
      const msg = err instanceof Error ? err.message : stringsRef.current.settingsApprovalFailed;
      setPendingRdApprovalValue(nextValue);
      setShowRdApprovalPinPrompt(!isAdminPinUnconfiguredError(err));
      onSetPolicyNoticeRef.current(msg);
      triggerHaptic("error");
    } finally {
      if (rdApprovalBusySessionRef.current === session) rdApprovalBusySessionRef.current = null;
      if (isCurrentSession()) setRdApprovalBusy(false);
    }
  };

  const showDiagnostics = sectionMode === "all" || sectionMode === "diagnostics";
  const showSecurity = sectionMode === "all" || sectionMode === "security";

  return (
    <View style={styles.card}>
      {showDiagnostics ? (
        <>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>
              {isVpsHost ? strings.settingsTelemetryVpsEyebrow : strings.settingsTelemetryMacEyebrow}
            </Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={onReloadAll}>
              <Text style={styles.linkText}>{strings.refresh}</Text>
            </MotionPressable>
          </View>
          {metrics ? (
            <View style={styles.metricsGrid}>
              <View style={styles.metricBox}>
                <Text style={styles.metricNum}>{metrics.loadAvg1m.toFixed(2)}</Text>
                <Text style={styles.metricSub}>{t("settingsCpuLoadSub", { cores: metrics.cpuCores })}</Text>
              </View>
              <View style={styles.metricBox}>
                <Text style={styles.metricNum}>{Math.round(metrics.usedMemoryPercent)}%</Text>
                <Text style={styles.metricSub}>
                  {t("settingsRamSub", {
                    used: (metrics.totalMemoryGb - metrics.freeMemoryGb).toFixed(1),
                    total: metrics.totalMemoryGb.toFixed(0),
                  })}
                </Text>
              </View>
            </View>
          ) : (
            <Text style={styles.muted}>
              {isVpsHost ? strings.settingsLoadingVpsTelemetry : strings.settingsLoadingMacTelemetry}
            </Text>
          )}
        </>
      ) : null}
      {showDiagnostics && showSecurity ? <View style={styles.divider} /> : null}
      {showSecurity ? (
        <>
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {isVpsHost ? strings.settingsRemoteAdminPinVps : strings.settingsRemoteAdminPinMac}
              </Text>
              <Text style={styles.muted}>
                {isVpsHost ? strings.settingsRemoteAdminPinVpsSub : strings.settingsRemoteAdminPinMacSub}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={styles.policyBadge}>
                <Text style={styles.policyBadgeText}>
                  {adminPinConfigured === null
                    ? strings.settingsCheckingBadge
                    : adminPinConfigured
                      ? strings.settingsConfiguredBadge
                      : strings.settingsUnsetBadge}
                </Text>
              </View>
              <MotionPressable
                haptic="light"
                onPress={() => {
                  onSetRemoteAdminPinNotice(null);
                  setRemoteAdminPinOpen((v) => !v);
                }}
                style={styles.pillBtn}
              >
                <Text style={styles.pillBtnText}>
                  {remoteAdminPinOpen ? strings.close : strings.settingsManagePin}
                </Text>
              </MotionPressable>
            </View>
          </View>
          {adminPinConfigured &&
          biometricAdminPinAvailable.supported &&
          biometricAdminPinAvailable.enrolled ? (
            <View style={styles.switchRow}>
              <View style={styles.switchMeta}>
                <Text style={styles.switchTitle}>
                  {t("settingsRemoteBiometricTitle", { label: biometricAdminPinAvailable.label })}
                </Text>
                <Text style={styles.muted}>
                  {hasStoredBiometricAdminPin
                    ? t("settingsRemoteBiometricDesc", { label: biometricAdminPinAvailable.label })
                    : language === "en"
                      ? `Tap to verify your Admin PIN once and save it behind ${biometricAdminPinAvailable.label}.`
                      : `Ketuk untuk verifikasi PIN Admin sekali dan simpan di Keychain ${biometricAdminPinAvailable.label}.`}
                </Text>
              </View>
              {hasStoredBiometricAdminPin ? (
                <HorizonSwitch
                  value={hasStoredBiometricAdminPin}
                  palette={palette}
                  accessibilityLabel={t("settingsRemoteBiometricTitle", {
                    label: biometricAdminPinAvailable.label,
                  })}
                  onPress={() => {
                    const session = hostSessionRef.current;
                    void clearBiometricAdminPin()
                      .then(() => {
                        if (!mountedRef.current || hostSessionRef.current !== session) return;
                        onSetRemoteAdminPinNoticeRef.current(
                          tRef.current("settingsRemoteBiometricDisabled", {
                            label: biometricAdminPinAvailable.label,
                          }),
                        );
                        triggerHaptic("selection");
                      })
                      .catch(() => {});
                  }}
                />
              ) : (
                <MotionPressable
                  haptic="light"
                  onPress={() => {
                    const session = hostSessionRef.current;
                    void requestAdminUnlock({
                      path: "/api/admin/unlock",
                      method: "POST",
                      tier: "sensitive",
                      error:
                        language === "en"
                          ? `Verify Admin PIN to enable ${biometricAdminPinAvailable.label}.`
                          : `Verifikasi PIN Admin untuk mengaktifkan ${biometricAdminPinAvailable.label}.`,
                    }).then((res) => {
                      if (!mountedRef.current || hostSessionRef.current !== session) return;
                      if (res?.pin) {
                        onSetRemoteAdminPinNoticeRef.current(
                          languageRef.current === "en"
                            ? `${biometricAdminPinAvailable.label} ready for Admin PIN unlocks.`
                            : `${biometricAdminPinAvailable.label} siap dipakai untuk membuka akses Admin.`,
                        );
                      }
                    });
                  }}
                  style={styles.pillBtn}
                >
                  <Text style={styles.pillBtnText}>{language === "en" ? "Enable" : "Aktifkan"}</Text>
                </MotionPressable>
              )}
            </View>
          ) : null}

          <View style={styles.divider} />
          <View style={{ gap: 8 }}>
            <View style={styles.switchRow}>
              <View style={styles.switchMeta}>
                <Text style={styles.switchTitle}>
                  {language === "en" ? "Security Comfort Level" : "Mode Kenyamanan Keamanan"}
                </Text>
                <Text style={styles.muted}>
                  {currentComfortLevel === "comfortable"
                    ? language === "en"
                      ? "Comfortable: daily chat, channels, workflows, MCP & skills run without PIN; Vault & settings unlock once per session."
                      : "Nyaman: chat, channel, workflow, MCP & skill jalan tanpa PIN; Vault & pengaturan cukup 1× buka per sesi."
                    : currentComfortLevel === "balanced"
                      ? language === "en"
                        ? "Balanced: daily workspace runs without PIN; integrations, Vault & settings unlock once per session."
                        : "Seimbang: aktivitas harian tanpa PIN; integrasi, Vault & pengaturan perlu 1× buka per sesi."
                      : language === "en"
                        ? "Strict: all protected host mutations require an unlocked session or direct PIN confirmation."
                        : "Ketat: semua perubahan host memerlukan sesi terbuka atau konfirmasi PIN langsung."}
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {(
                [
                  { id: "comfortable", en: "Comfortable", idLabel: "Nyaman" },
                  { id: "balanced", en: "Balanced", idLabel: "Seimbang" },
                  { id: "strict", en: "Strict", idLabel: "Ketat" },
                ] as const
              ).map((opt) => {
                const active = currentComfortLevel === opt.id;
                return (
                  <MotionPressable
                    key={opt.id}
                    haptic="selection"
                    disabled={comfortBusy || !client}
                    onPress={() => {
                      if (!active) void handleUpdateComfortPolicy({ securityComfortLevel: opt.id });
                    }}
                    style={[
                      styles.pillBtn,
                      active && { backgroundColor: palette.accent, borderColor: palette.accent },
                      (comfortBusy || !client) && styles.disabled,
                    ]}
                  >
                    <Text
                      style={[styles.pillBtnText, active && { color: palette.onAccent, fontWeight: "700" }]}
                    >
                      {language === "en" ? opt.en : opt.idLabel}
                    </Text>
                  </MotionPressable>
                );
              })}
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchMeta}>
                <Text style={styles.switchTitle}>
                  {language === "en" ? "Admin Unlock Session Duration" : "Durasi Sesi Unlock Admin"}
                </Text>
                <Text style={styles.muted}>
                  {adminUnlockStatus?.unlocked
                    ? language === "en"
                      ? `Session active · ~${remainingMinutes} min remaining on this device.`
                      : `Sesi aktif · sisa ~${remainingMinutes} menit di perangkat ini.`
                    : language === "en"
                      ? "Session locked · verify once with Face ID or PIN to unlock sensitive actions."
                      : "Sesi terkunci · verifikasi sekali pakai Face ID atau PIN untuk aksi sensitif."}
                </Text>
              </View>
              {adminPinConfigured ? (
                adminUnlockStatus?.unlocked ? (
                  <MotionPressable
                    haptic="warning"
                    onPress={() => {
                      const session = hostSessionRef.current;
                      void lockAdminSession(false).then(() => {
                        if (!mountedRef.current || hostSessionRef.current !== session) return;
                        setComfortNotice(
                          languageRef.current === "en"
                            ? "Admin session locked on this device."
                            : "Sesi Admin dikunci di perangkat ini.",
                        );
                        triggerHaptic("selection");
                      });
                    }}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnText}>{language === "en" ? "Lock Now" : "Kunci"}</Text>
                  </MotionPressable>
                ) : (
                  <MotionPressable
                    haptic="light"
                    onPress={() => {
                      void requestAdminUnlock({
                        path: "/api/admin/unlock",
                        method: "POST",
                        tier: "sensitive",
                        error:
                          language === "en"
                            ? "Unlock timed Admin session on this device."
                            : "Buka sesi Admin sementara di perangkat ini.",
                      });
                    }}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnText}>
                      {biometricAdminPinAvailable.supported &&
                      biometricAdminPinAvailable.enrolled &&
                      hasStoredBiometricAdminPin
                        ? biometricAdminPinAvailable.label
                        : language === "en"
                          ? "Unlock"
                          : "Buka"}
                    </Text>
                  </MotionPressable>
                )
              ) : null}
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {(
                [
                  { ttl: 0, en: "Always ask", idLabel: "Selalu tanya" },
                  { ttl: 15, en: "15m", idLabel: "15 mnt" },
                  { ttl: 30, en: "30m", idLabel: "30 mnt" },
                  { ttl: 60, en: "1h", idLabel: "1 jam" },
                  { ttl: 480, en: "8h", idLabel: "8 jam" },
                ] as const
              ).map((opt) => {
                const active = currentUnlockTtl === opt.ttl;
                return (
                  <MotionPressable
                    key={opt.ttl}
                    haptic="selection"
                    disabled={comfortBusy || !client}
                    onPress={() => {
                      if (!active) void handleUpdateComfortPolicy({ adminUnlockTtlMinutes: opt.ttl });
                    }}
                    style={[
                      styles.pillBtn,
                      active && { backgroundColor: palette.accent, borderColor: palette.accent },
                      (comfortBusy || !client) && styles.disabled,
                    ]}
                  >
                    <Text
                      style={[styles.pillBtnText, active && { color: palette.onAccent, fontWeight: "700" }]}
                    >
                      {language === "en" ? opt.en : opt.idLabel}
                    </Text>
                  </MotionPressable>
                );
              })}
            </View>
            {comfortNotice ? <Text style={styles.muted}>{comfortNotice}</Text> : null}
          </View>
          {remoteAdminPinOpen ? (
            <View style={styles.pinBox}>
              {adminPinConfigured ? (
                <View style={{ gap: 8 }}>
                  <BiometricRemotePinButton
                    disabled={remoteAdminPinBusy}
                    onUnlocked={(pin) => {
                      setRemoteCurrentAdminPin(pin);
                      onSetSessionAdminPin(pin);
                    }}
                  />
                  <TextInput
                    value={remoteCurrentAdminPin}
                    onChangeText={setRemoteCurrentAdminPin}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    maxLength={32}
                    placeholder={strings.settingsCurrentRemotePinPlaceholder}
                    placeholderTextColor={palette.textSubtle}
                    style={styles.pinInput}
                  />
                </View>
              ) : isDeviceSession ? (
                <TextInput
                  value={remoteOwnerPassword}
                  onChangeText={setRemoteOwnerPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={
                    language === "en"
                      ? "Owner account password (required)"
                      : "Password akun Owner (wajib diisi)"
                  }
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              ) : null}
              <TextInput
                value={remoteNewAdminPin}
                onChangeText={setRemoteNewAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (!remoteAdminPinBusy) void handleSaveRemoteAdminPin();
                }}
                maxLength={32}
                placeholder={strings.settingsNewRemotePinPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              {biometricAdminPinAvailable.supported && biometricAdminPinAvailable.enrolled ? (
                <View style={styles.switchRow}>
                  <View style={styles.switchMeta}>
                    <Text style={styles.switchTitle}>
                      {t("settingsSaveForBiometricTitle", { label: biometricAdminPinAvailable.label })}
                    </Text>
                    <Text style={styles.muted}>
                      {t("settingsSaveForBiometricDesc", { label: biometricAdminPinAvailable.label })}
                    </Text>
                  </View>
                  <HorizonSwitch
                    value={saveRemotePinBiometric}
                    palette={palette}
                    accessibilityLabel={t("settingsSaveForBiometricA11y", {
                      label: biometricAdminPinAvailable.label,
                    })}
                    onPress={() => setSaveRemotePinBiometric((prev) => !prev)}
                  />
                </View>
              ) : null}
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={remoteAdminPinBusy}
                  onPress={() => void handleSaveRemoteAdminPin()}
                  style={[styles.primaryCompactBtn, remoteAdminPinBusy && styles.disabled]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {remoteAdminPinBusy
                      ? strings.saving
                      : adminPinConfigured
                        ? strings.settingsUpdateAdminPinBtn
                        : strings.settingsEnableAdminPinBtn}
                  </Text>
                </MotionPressable>
                {adminPinConfigured ? (
                  <MotionPressable
                    haptic="warning"
                    disabled={remoteAdminPinBusy}
                    onPress={() => void handleClearRemoteAdminPin()}
                    style={[styles.secondaryBtn, remoteAdminPinBusy && styles.disabled]}
                  >
                    <Text style={styles.secondaryBtnText}>{strings.settingsClearAdminPinBtn}</Text>
                  </MotionPressable>
                ) : null}
              </View>
            </View>
          ) : null}
          {remoteAdminPinNotice ? <Text style={styles.muted}>{remoteAdminPinNotice}</Text> : null}
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {isVpsHost ? strings.settingsHostActionApprovalVps : strings.settingsHostActionApprovalMac}
              </Text>
              <Text style={styles.muted}>
                {serverSettings?.remoteControlRequireApproval
                  ? strings.settingsApprovalRequiredSub
                  : strings.settingsApprovalDirectSub}
              </Text>
            </View>
            <HorizonSwitch
              value={serverSettings?.remoteControlRequireApproval ?? true}
              palette={palette}
              accessibilityLabel={
                isVpsHost ? strings.settingsHostActionApprovalVps : strings.settingsHostActionApprovalMac
              }
              onPress={() =>
                void handleToggleRemoteControlApproval(
                  !(serverSettings?.remoteControlRequireApproval ?? true),
                )
              }
            />
          </View>
          {showRdApprovalPinPrompt ? (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              <BiometricRemotePinButton
                disabled={rdApprovalBusy}
                onUnlocked={(pin) => {
                  onSetSessionAdminPin(pin);
                  void handleToggleRemoteControlApproval(
                    pendingRdApprovalValue ?? !(serverSettings?.remoteControlRequireApproval ?? true),
                    pin,
                  );
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={onSetSessionAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (!rdApprovalBusy && sessionAdminPin.trim()) {
                    void handleToggleRemoteControlApproval(
                      pendingRdApprovalValue ?? !(serverSettings?.remoteControlRequireApproval ?? true),
                      sessionAdminPin,
                    );
                  }
                }}
                maxLength={32}
                placeholder={strings.rdPinPlaceholderRange}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={rdApprovalBusy || !sessionAdminPin.trim()}
                  onPress={() =>
                    void handleToggleRemoteControlApproval(
                      pendingRdApprovalValue ?? !(serverSettings?.remoteControlRequireApproval ?? true),
                      sessionAdminPin,
                    )
                  }
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    (rdApprovalBusy || !sessionAdminPin.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {rdApprovalBusy ? strings.saving : strings.settingsApplyPolicy}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    setShowRdApprovalPinPrompt(false);
                    setPendingRdApprovalValue(null);
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}
          {policyNotice ? <Text style={styles.policyNotice}>{policyNotice}</Text> : null}

          <View style={styles.divider} />
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>Host Personality</Text>
              <Text style={styles.muted}>
                {t("settingsHostPersonalityHint", {
                  count: hostPersonalityDraft.length,
                  max: MAX_HOST_PERSONALITY_LENGTH.toLocaleString(),
                })}
              </Text>
            </View>
            <MotionPressable
              haptic="selection"
              disabled={hostPersonalityBusy || !serverSettings}
              onPress={() => setHostPersonalityDraft(DEFAULT_HOST_PERSONALITY)}
              style={[styles.pillBtn, (hostPersonalityBusy || !serverSettings) && styles.disabled]}
            >
              <Text style={styles.pillBtnText}>Reset</Text>
            </MotionPressable>
          </View>
          <ExpandableTextArea
            modalTitle="Host Personality"
            minHeight={78}
            maxLength={MAX_HOST_PERSONALITY_LENGTH}
            value={hostPersonalityDraft}
            onChangeText={(txt) => setHostPersonalityDraft(txt.slice(0, MAX_HOST_PERSONALITY_LENGTH))}
            placeholder={DEFAULT_HOST_PERSONALITY}
          />
          {showHostPersonalityPinPrompt ? (
            <View style={{ gap: 8 }}>
              <BiometricRemotePinButton
                disabled={hostPersonalityBusy}
                onUnlocked={(pin) => {
                  onSetSessionAdminPin(pin);
                  if (
                    client &&
                    serverSettings &&
                    hostPersonalityDraft !== (serverSettings?.hostPersonality ?? "")
                  ) {
                    void handleSaveHostPersonality(hostPersonalityDraft, pin);
                  }
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={onSetSessionAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (
                    !hostPersonalityBusy &&
                    client &&
                    serverSettings &&
                    hostPersonalityDraft !== (serverSettings?.hostPersonality ?? "")
                  ) {
                    void handleSaveHostPersonality(hostPersonalityDraft, sessionAdminPin);
                  }
                }}
                maxLength={32}
                placeholder={strings.rdPinPlaceholderRange}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
            </View>
          ) : null}
          <View style={styles.pinActionRow}>
            <MotionPressable
              haptic="light"
              disabled={
                hostPersonalityBusy ||
                !client ||
                !serverSettings ||
                hostPersonalityDraft === (serverSettings?.hostPersonality ?? "")
              }
              onPress={() => void handleSaveHostPersonality(hostPersonalityDraft)}
              style={[
                styles.primaryCompactBtn,
                styles.flexOne,
                (hostPersonalityBusy ||
                  !client ||
                  !serverSettings ||
                  hostPersonalityDraft === (serverSettings?.hostPersonality ?? "")) &&
                  styles.disabled,
              ]}
            >
              <Text style={styles.primaryCompactBtnText}>
                {hostPersonalityBusy ? strings.saving : strings.settingsHostPersonalitySaveBtn}
              </Text>
            </MotionPressable>
          </View>
          {hostPersonalityNotice ? <Text style={styles.policyNotice}>{hostPersonalityNotice}</Text> : null}

          <View style={styles.divider} />
          <View style={styles.switchRow}>
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>
                {language === "en" ? "Global Turbo Mode (All Agents)" : "Mode Turbo Global (Semua Agen)"}
              </Text>
              <Text style={styles.muted}>
                {language === "en"
                  ? "Auto-run dangerous shell & external actions on all Owner turns (hard blocks & ESTOP stay locked)."
                  : "Otomatis jalankan shell berisiko & aksi eksternal untuk semua agen Owner (larangan mutlak & ESTOP tetap terkunci)."}
              </Text>
            </View>
            <HorizonSwitch
              value={Boolean(serverSettings?.globalTurboModeEnabled)}
              palette={palette}
              accessibilityLabel="Global Turbo Mode"
              onPress={handleToggleGlobalTurbo}
            />
          </View>
          {showGlobalTurboPinPrompt ? (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              <BiometricRemotePinButton
                disabled={globalTurboBusy}
                onUnlocked={(pin) => {
                  onSetSessionAdminPin(pin);
                  void commitGlobalTurbo(
                    pendingGlobalTurboValue ?? !serverSettings?.globalTurboModeEnabled,
                    pin,
                  );
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={onSetSessionAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (!globalTurboBusy && sessionAdminPin.trim()) {
                    void commitGlobalTurbo(
                      pendingGlobalTurboValue ?? !serverSettings?.globalTurboModeEnabled,
                      sessionAdminPin.trim(),
                    );
                  }
                }}
                maxLength={32}
                placeholder={strings.rdPinPlaceholderRange}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={globalTurboBusy || !sessionAdminPin.trim()}
                  onPress={() =>
                    void commitGlobalTurbo(
                      pendingGlobalTurboValue ?? !serverSettings?.globalTurboModeEnabled,
                      sessionAdminPin.trim(),
                    )
                  }
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    (globalTurboBusy || !sessionAdminPin.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {globalTurboBusy ? strings.saving : strings.settingsApplyPolicy}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    setShowGlobalTurboPinPrompt(false);
                    setPendingGlobalTurboValue(null);
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}
          {globalTurboNotice ? <Text style={styles.policyNotice}>{globalTurboNotice}</Text> : null}
        </>
      ) : null}
    </View>
  );
}
