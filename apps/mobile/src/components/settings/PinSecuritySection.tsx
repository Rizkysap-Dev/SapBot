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
  isValidSixDigitPin,
  type PinLockErrorCode,
  setAppPin,
  setBiometricUnlockEnabled,
  syncAppLockPinIfEnabled,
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
  pinEnabled = false,
  onRefreshPinStatus,
  onLockNow,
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
  pinEnabled?: boolean;
  onRefreshPinStatus?: () => Promise<void>;
  onLockNow?: () => void;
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
  const isCompactSecurityView = sectionMode === "security";
  const [advancedOpen, setAdvancedOpen] = useState(!isCompactSecurityView);
  const [comfortBusy, setComfortBusy] = useState(false);
  const [comfortNotice, setComfortNotice] = useState<string | null>(null);
  const [remoteAdminPinOpen, setRemoteAdminPinOpen] = useState(false);
  const [remoteCurrentAdminPin, setRemoteCurrentAdminPin] = useState("");
  const [remoteCurrentLegacyMode, setRemoteCurrentLegacyMode] = useState(false);
  const [resetPinWithOwnerPw, setResetPinWithOwnerPw] = useState(false);
  const [remoteNewAdminPin, setRemoteNewAdminPin] = useState("");
  const [remoteConfirmAdminPin, setRemoteConfirmAdminPin] = useState("");
  const [remoteOwnerPassword, setRemoteOwnerPassword] = useState("");
  const [remoteAdminPinBusy, setRemoteAdminPinBusy] = useState(false);
  const [ownerPwOpen, setOwnerPwOpen] = useState(false);
  const [ownerCurrentPw, setOwnerCurrentPw] = useState("");
  const [ownerNewPw, setOwnerNewPw] = useState("");
  const [ownerConfirmPw, setOwnerConfirmPw] = useState("");
  const [ownerPwBusy, setOwnerPwBusy] = useState(false);
  const [ownerPwNotice, setOwnerPwNotice] = useState<string | null>(null);
  const [appLockBusy, setAppLockBusy] = useState(false);
  const [appLockPromptMode, setAppLockPromptMode] = useState<"enable" | "disable" | null>(null);
  const [appLockPinDraft, setAppLockPinDraft] = useState("");
  const [appLockLegacyMode, setAppLockLegacyMode] = useState(false);
  const [appLockNotice, setAppLockNotice] = useState<string | null>(null);
  const [showRdEnablePinPrompt, setShowRdEnablePinPrompt] = useState(false);
  const [rdEnableBusy, setRdEnableBusy] = useState(false);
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
  const ownerPwBusySessionRef = useRef<number | null>(null);
  const appLockBusyRef = useRef(false);
  const rdEnableBusySessionRef = useRef<number | null>(null);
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
      ownerPwBusySessionRef.current = null;
      rdEnableBusySessionRef.current = null;
      rdApprovalBusySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    comfortBusySessionRef.current = null;
    globalTurboBusySessionRef.current = null;
    hostPersonalityBusySessionRef.current = null;
    remoteAdminPinBusySessionRef.current = null;
    ownerPwBusySessionRef.current = null;
    rdEnableBusySessionRef.current = null;
    rdApprovalBusySessionRef.current = null;
    setAdvancedOpen(!isCompactSecurityView);
    setComfortBusy(false);
    setComfortNotice(null);
    setRemoteAdminPinOpen(false);
    setRemoteCurrentAdminPin("");
    setRemoteCurrentLegacyMode(false);
    setResetPinWithOwnerPw(false);
    setRemoteNewAdminPin("");
    setRemoteConfirmAdminPin("");
    setRemoteOwnerPassword("");
    setRemoteAdminPinBusy(false);
    setOwnerPwOpen(false);
    setOwnerCurrentPw("");
    setOwnerNewPw("");
    setOwnerConfirmPw("");
    setOwnerPwBusy(false);
    setOwnerPwNotice(null);
    setAppLockPromptMode(null);
    setAppLockPinDraft("");
    setAppLockLegacyMode(false);
    setAppLockNotice(null);
    setShowRdEnablePinPrompt(false);
    setRdEnableBusy(false);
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
  }, [client, isCompactSecurityView]);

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
      setAdvancedOpen(true);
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
    if (!isValidSixDigitPin(nextPin)) {
      onSetRemoteAdminPinNoticeRef.current(
        languageRef.current === "en"
          ? "Security PIN must be exactly 6 numeric digits (0-9)."
          : "PIN Keamanan harus tepat 6 digit angka (0–9).",
      );
      return;
    }
    if (isCompactSecurityView && remoteConfirmAdminPin.trim() !== nextPin) {
      onSetRemoteAdminPinNoticeRef.current(
        languageRef.current === "en" ? "PIN confirmation does not match." : "Konfirmasi PIN tidak cocok.",
      );
      return;
    }
    const usingOwnerReset = Boolean(adminPinConfigured && resetPinWithOwnerPw && isDeviceSession);
    if (adminPinConfigured && !usingOwnerReset && !remoteCurrentAdminPin.trim()) {
      onSetRemoteAdminPinNoticeRef.current(stringsRef.current.settingsRemotePinNeedCurrentUpdate);
      return;
    }
    if ((usingOwnerReset || (!adminPinConfigured && isDeviceSession)) && !remoteOwnerPassword.trim()) {
      onSetRemoteAdminPinNoticeRef.current(
        languageRef.current === "en"
          ? "Enter your Owner Account Password to set or reset the 6-digit PIN."
          : "Masukkan Password Akun Owner Anda untuk mengatur atau mereset PIN 6 angka.",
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
        currentPin: adminPinConfigured && !usingOwnerReset ? remoteCurrentAdminPin.trim() : undefined,
        ownerPassword:
          (usingOwnerReset || !adminPinConfigured) && remoteOwnerPassword ? remoteOwnerPassword : undefined,
      });
      if (!isCurrentSession()) return;
      onSetAdminPinConfiguredRef.current(res.configured);
      onSetSessionAdminPinRef.current(nextPin);
      if (biometricAdminPinAvailable.supported && biometricAdminPinAvailable.enrolled) {
        if (hasStoredBiometricAdminPin || !wasConfigured) {
          await saveBiometricAdminPinRef.current(nextPin).catch(() => {});
          await setBiometricUnlockEnabled(true).catch(() => {});
        }
      }
      // Keep optional Mobile App Screen Lock synced with the exact same 6-digit PIN.
      await syncAppLockPinIfEnabled?.(nextPin).catch(() => {});
      if (!isCurrentSession()) return;
      setRemoteCurrentAdminPin("");
      setRemoteCurrentLegacyMode(false);
      setResetPinWithOwnerPw(false);
      setRemoteNewAdminPin("");
      setRemoteConfirmAdminPin("");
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
      await setBiometricUnlockEnabled(false).catch(() => {});
      if (!isCurrentSession()) return;
      onSetAdminPinConfiguredRef.current(res.configured);
      onSetSessionAdminPinRef.current("");
      setRemoteCurrentAdminPin("");
      setRemoteCurrentLegacyMode(false);
      setResetPinWithOwnerPw(false);
      setRemoteNewAdminPin("");
      setRemoteConfirmAdminPin("");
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

  const handleChangeOwnerPassword = async () => {
    const session = hostSessionRef.current;
    if (!client || ownerPwBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    setOwnerPwNotice(null);
    if (!ownerCurrentPw) {
      setOwnerPwNotice(
        languageRef.current === "en"
          ? "Enter your current Owner password."
          : "Masukkan Password Owner saat ini.",
      );
      return;
    }
    if (ownerNewPw.length < 8) {
      setOwnerPwNotice(
        languageRef.current === "en"
          ? "New Owner password must be at least 8 characters."
          : "Password Owner baru minimal 8 karakter.",
      );
      return;
    }
    if (ownerNewPw !== ownerConfirmPw) {
      setOwnerPwNotice(
        languageRef.current === "en"
          ? "New password confirmation does not match."
          : "Konfirmasi password baru tidak cocok.",
      );
      return;
    }
    ownerPwBusySessionRef.current = session;
    setOwnerPwBusy(true);
    try {
      await client.changeOwnerPassword(ownerCurrentPw, ownerNewPw);
      if (!isCurrentSession()) return;
      setOwnerCurrentPw("");
      setOwnerNewPw("");
      setOwnerConfirmPw("");
      setOwnerPwOpen(false);
      setOwnerPwNotice(
        languageRef.current === "en"
          ? "Owner Account Password updated."
          : "Password Akun Owner berhasil diperbarui.",
      );
      triggerHaptic("success");
    } catch (err) {
      if (!isCurrentSession()) return;
      setOwnerPwNotice(
        err instanceof Error
          ? err.message
          : languageRef.current === "en"
            ? "Failed to update Owner password."
            : "Gagal memperbarui Password Owner.",
      );
      triggerHaptic("error");
    } finally {
      if (ownerPwBusySessionRef.current === session) ownerPwBusySessionRef.current = null;
      if (isCurrentSession()) setOwnerPwBusy(false);
    }
  };

  const handleToggleUnifiedBiometric = () => {
    const session = hostSessionRef.current;
    if (!biometricAdminPinAvailable.supported || !biometricAdminPinAvailable.enrolled) return;
    if (hasStoredBiometricAdminPin) {
      void Promise.all([
        clearBiometricAdminPinRef.current(),
        setBiometricUnlockEnabled(false).catch(() => {}),
      ])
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
      return;
    }
    if (!adminPinConfigured) {
      setAdvancedOpen(true);
      setRemoteAdminPinOpen(true);
      onSetRemoteAdminPinNoticeRef.current(
        languageRef.current === "en"
          ? `Set your 6-digit Security PIN first to enable ${biometricAdminPinAvailable.label}.`
          : `Atur PIN 6 angka terlebih dahulu untuk mengaktifkan ${biometricAdminPinAvailable.label}.`,
      );
      return;
    }
    void requestAdminUnlock({
      path: "/api/admin/unlock",
      method: "POST",
      tier: "sensitive",
      error:
        languageRef.current === "en"
          ? `Verify your PIN once to enable ${biometricAdminPinAvailable.label}.`
          : `Verifikasi PIN sekali untuk mengaktifkan ${biometricAdminPinAvailable.label}.`,
    }).then(async (res) => {
      if (!mountedRef.current || hostSessionRef.current !== session) return;
      if (res?.pin) {
        await setBiometricUnlockEnabled(true).catch(() => {});
        if (!mountedRef.current || hostSessionRef.current !== session) return;
        onSetRemoteAdminPinNoticeRef.current(
          languageRef.current === "en"
            ? `${biometricAdminPinAvailable.label} enabled for Admin actions and app lock.`
            : `${biometricAdminPinAvailable.label} aktif untuk aksi Admin dan kunci aplikasi.`,
        );
      }
    });
  };

  const handleToggleAppScreenLock = () => {
    if (appLockBusyRef.current || !onRefreshPinStatus) return;
    setAppLockNotice(null);
    if (pinEnabled) {
      setAppLockPromptMode("disable");
      setAppLockPinDraft("");
      setAppLockLegacyMode(false);
      return;
    }
    // Reuse the active verified PIN directly so the user never invents a second PIN.
    const activePin = sessionAdminPin.trim();
    if (activePin.length >= 4) {
      appLockBusyRef.current = true;
      setAppLockBusy(true);
      void setAppPin(activePin)
        .then(async () => {
          if (hasStoredBiometricAdminPin) {
            await setBiometricUnlockEnabled(true).catch(() => {});
          }
          await onRefreshPinStatus();
          if (!mountedRef.current) return;
          setAppLockPromptMode(null);
          setAppLockNotice(
            languageRef.current === "en"
              ? "App Screen Lock enabled using your Security PIN."
              : "Kunci Layar Aplikasi aktif menggunakan PIN Keamanan Anda.",
          );
          triggerHaptic("success");
        })
        .catch((err) => {
          if (!mountedRef.current) return;
          setAppLockNotice(err instanceof Error ? err.message : stringsRef.current.settingsAppPinSaveFailed);
          triggerHaptic("error");
        })
        .finally(() => {
          appLockBusyRef.current = false;
          if (mountedRef.current) setAppLockBusy(false);
        });
      return;
    }
    setAppLockPromptMode("enable");
    setAppLockPinDraft("");
    setAppLockLegacyMode(false);
  };

  const handleConfirmAppScreenLockPrompt = async () => {
    if (appLockBusyRef.current || !appLockPromptMode || !onRefreshPinStatus) return;
    const pin = appLockPinDraft.trim();
    if (pin.length < 4) {
      setAppLockNotice(
        languageRef.current === "en"
          ? "Enter your 6-digit Security PIN."
          : "Masukkan PIN Keamanan 6 angka Anda.",
      );
      return;
    }
    appLockBusyRef.current = true;
    setAppLockBusy(true);
    setAppLockNotice(null);
    try {
      if (appLockPromptMode === "enable") {
        if (adminPinConfigured && client) {
          await client.unlockAdminSession(pin);
          onSetSessionAdminPinRef.current(pin);
        } else if (!isValidSixDigitPin(pin)) {
          setAppLockNotice(
            languageRef.current === "en"
              ? "Security PIN must be exactly 6 numeric digits (0-9)."
              : "PIN Keamanan harus tepat 6 digit angka (0–9).",
          );
          return;
        }
        await setAppPin(pin);
        if (hasStoredBiometricAdminPin) {
          await setBiometricUnlockEnabled(true).catch(() => {});
        }
        await onRefreshPinStatus();
        if (!mountedRef.current) return;
        setAppLockPromptMode(null);
        setAppLockPinDraft("");
        setAppLockNotice(
          languageRef.current === "en"
            ? "App Screen Lock enabled using your Security PIN."
            : "Kunci Layar Aplikasi aktif menggunakan PIN Keamanan Anda.",
        );
        triggerHaptic("success");
      } else {
        const res = await verifyAppPin(pin);
        if (!res.ok) {
          setAppLockNotice(res.error);
          triggerHaptic("error");
          return;
        }
        await disableAppPin();
        await onRefreshPinStatus();
        if (!mountedRef.current) return;
        setAppLockPromptMode(null);
        setAppLockPinDraft("");
        setAppLockNotice(
          languageRef.current === "en" ? "App Screen Lock disabled." : "Kunci Layar Aplikasi dinonaktifkan.",
        );
        triggerHaptic("selection");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setAppLockNotice(err instanceof Error ? err.message : stringsRef.current.settingsAppPinSaveFailed);
      triggerHaptic("error");
    } finally {
      appLockBusyRef.current = false;
      if (mountedRef.current) setAppLockBusy(false);
    }
  };

  const handleToggleRemoteDesktopInline = async (nextValue: boolean, suppliedPin?: string) => {
    const session = hostSessionRef.current;
    if (!client || !serverSettings || rdEnableBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    onSetPolicyNoticeRef.current(null);
    if (!nextValue) {
      const prevSettings = serverSettings;
      onSetServerSettingsRef.current({ ...serverSettings, remoteDesktopEnabled: false });
      rdEnableBusySessionRef.current = session;
      setRdEnableBusy(true);
      try {
        const updated = await client.updateServerSettings({ remoteDesktopEnabled: false });
        if (!isCurrentSession()) return;
        onSetServerSettingsRef.current(updated);
        setShowRdEnablePinPrompt(false);
        onSetPolicyNoticeRef.current(stringsRef.current.settingsRdDisabledNotice);
        triggerHaptic("selection");
      } catch (err) {
        if (!isCurrentSession()) return;
        onSetServerSettingsRef.current(prevSettings);
        onSetPolicyNoticeRef.current(
          err instanceof Error ? err.message : stringsRef.current.settingsRdDisableFailed,
        );
        triggerHaptic("error");
      } finally {
        if (rdEnableBusySessionRef.current === session) rdEnableBusySessionRef.current = null;
        if (isCurrentSession()) setRdEnableBusy(false);
      }
      return;
    }

    const effectivePin = (suppliedPin ?? sessionAdminPin).trim();
    if (!effectivePin) {
      setShowRdEnablePinPrompt(true);
      onSetPolicyNoticeRef.current(stringsRef.current.settingsRdNeedPinNotice);
      return;
    }
    rdEnableBusySessionRef.current = session;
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
      if (rdEnableBusySessionRef.current === session) rdEnableBusySessionRef.current = null;
      if (isCurrentSession()) setRdEnableBusy(false);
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
  const isEn = language === "en";
  const comfortLabel =
    currentComfortLevel === "strict"
      ? isEn
        ? "Strict"
        : "Ketat"
      : currentComfortLevel === "balanced"
        ? isEn
          ? "Balanced"
          : "Seimbang"
        : isEn
          ? "Comfortable"
          : "Nyaman";
  const biometricHardwareReady = biometricAdminPinAvailable.supported && biometricAdminPinAvailable.enrolled;

  return (
    <View style={{ gap: 12 }}>
      {showDiagnostics ? (
        <View style={styles.card}>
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
        </View>
      ) : null}

      {showSecurity ? (
        <>
          {/* 1. Compact Security Status Card */}
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={styles.switchMeta}>
                <Text style={styles.cardEyebrow}>{isEn ? "SECURITY STATUS" : "STATUS KEAMANAN"}</Text>
                <Text style={styles.muted}>
                  {isEn
                    ? "2 secrets: Owner Password for account recovery + 1 six-digit PIN for everything else."
                    : "2 sandi: Password Owner untuk akun & reset + 1 PIN 6 angka untuk semua kebutuhan lain."}
                </Text>
              </View>
              <View style={styles.policyBadge}>
                <Text
                  style={[
                    styles.policyBadgeText,
                    adminPinConfigured === true && styles.menuSummaryOk,
                    adminPinConfigured === false && styles.menuSummaryWarn,
                  ]}
                >
                  {adminPinConfigured === null
                    ? strings.settingsCheckingBadge
                    : adminPinConfigured
                      ? isEn
                        ? "Protected"
                        : "Aman"
                      : isEn
                        ? "Set PIN"
                        : "Atur PIN"}
                </Text>
              </View>
            </View>

            <View style={styles.statusSummaryGrid}>
              <View style={styles.statusSummaryPill}>
                <Text style={styles.statusSummaryLabel}>{isEn ? "6-Digit PIN" : "PIN 6 Angka"}</Text>
                <Text
                  style={[
                    styles.statusSummaryValue,
                    adminPinConfigured === true && styles.menuSummaryOk,
                    adminPinConfigured === false && styles.menuSummaryWarn,
                  ]}
                >
                  {adminPinConfigured === null
                    ? strings.settingsCheckingBadge
                    : adminPinConfigured
                      ? isEn
                        ? "Active"
                        : "Aktif"
                      : isEn
                        ? "Not set"
                        : "Belum diatur"}
                </Text>
              </View>
              <View style={styles.statusSummaryPill}>
                <Text style={styles.statusSummaryLabel}>{biometricAdminPinAvailable.label}</Text>
                <Text style={[styles.statusSummaryValue, hasStoredBiometricAdminPin && styles.menuSummaryOk]}>
                  {!biometricHardwareReady
                    ? isEn
                      ? "Unavailable"
                      : "Tidak tersedia"
                    : hasStoredBiometricAdminPin
                      ? isEn
                        ? "Active"
                        : "Aktif"
                      : isEn
                        ? "Off"
                        : "Nonaktif"}
                </Text>
              </View>
              <View style={styles.statusSummaryPill}>
                <Text style={styles.statusSummaryLabel}>{isEn ? "Comfort Mode" : "Kenyamanan"}</Text>
                <Text style={styles.statusSummaryValue}>{comfortLabel}</Text>
              </View>
            </View>

            {/* Single Unified Biometric Switch (Admin Unlock + Mobile App Lock) */}
            {biometricHardwareReady ? (
              <>
                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <View style={styles.switchMeta}>
                    <Text style={styles.switchTitle}>{biometricAdminPinAvailable.label}</Text>
                    <Text style={styles.muted}>
                      {isEn
                        ? `One switch for sensitive actions${pinEnabled ? " and app screen lock" : ""}.`
                        : `Satu sakelar untuk aksi sensitif${pinEnabled ? " dan kunci layar aplikasi" : ""}.`}
                    </Text>
                  </View>
                  <HorizonSwitch
                    value={hasStoredBiometricAdminPin}
                    palette={palette}
                    accessibilityLabel={biometricAdminPinAvailable.label}
                    onPress={handleToggleUnifiedBiometric}
                  />
                </View>
              </>
            ) : null}

            {/* Primary 1-tap Session Unlock / Lock or Initial 6-Digit PIN CTA */}
            {adminPinConfigured === false ? (
              <MotionPressable
                haptic="selection"
                onPress={() => {
                  setAdvancedOpen(true);
                  setRemoteAdminPinOpen(true);
                }}
                style={[styles.primaryCompactBtn, { alignSelf: "flex-start" }]}
              >
                <Text style={styles.primaryCompactBtnText}>
                  {isEn ? "Set 6-Digit PIN" : "Atur PIN 6 Angka"}
                </Text>
              </MotionPressable>
            ) : adminPinConfigured === true ? (
              <View style={styles.rowBetween}>
                <Text style={[styles.muted, { flex: 1 }]}>
                  {adminUnlockStatus?.unlocked
                    ? isEn
                      ? `Session unlocked · ~${remainingMinutes}m left`
                      : `Sesi terbuka · sisa ~${remainingMinutes} mnt`
                    : isEn
                      ? "Session locked · verify once for sensitive actions"
                      : "Sesi terkunci · verifikasi sekali untuk aksi sensitif"}
                </Text>
                {adminUnlockStatus?.unlocked ? (
                  <MotionPressable
                    haptic="warning"
                    onPress={() => {
                      const session = hostSessionRef.current;
                      void lockAdminSession(false).then(() => {
                        if (!mountedRef.current || hostSessionRef.current !== session) return;
                        setComfortNotice(
                          isEn
                            ? "Admin session locked on this device."
                            : "Sesi Admin dikunci di perangkat ini.",
                        );
                        triggerHaptic("selection");
                      });
                    }}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnText}>{isEn ? "Lock Now" : "Kunci"}</Text>
                  </MotionPressable>
                ) : (
                  <MotionPressable
                    haptic="light"
                    onPress={() => {
                      void requestAdminUnlock({
                        path: "/api/admin/unlock",
                        method: "POST",
                        tier: "sensitive",
                        error: isEn
                          ? "Unlock timed Admin session on this device."
                          : "Buka sesi Admin sementara di perangkat ini.",
                      });
                    }}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnText}>
                      {biometricHardwareReady && hasStoredBiometricAdminPin
                        ? biometricAdminPinAvailable.label
                        : isEn
                          ? "Unlock"
                          : "Buka"}
                    </Text>
                  </MotionPressable>
                )}
              </View>
            ) : null}

            {remoteAdminPinNotice && !advancedOpen ? (
              <Text style={styles.muted}>{remoteAdminPinNotice}</Text>
            ) : null}
          </View>

          {/* 2. Collapsible Advanced Security Accordion */}
          <View style={styles.card}>
            <MotionPressable
              haptic="selection"
              accessibilityRole="button"
              accessibilityLabel={isEn ? "Advanced Security" : "Pengaturan Keamanan Lanjutan"}
              accessibilityState={{ expanded: advancedOpen }}
              onPress={() => setAdvancedOpen((prev) => !prev)}
              style={styles.accordionHeader}
            >
              <View style={styles.switchMeta}>
                <Text style={styles.kvTitle}>
                  {isEn ? "Advanced Security" : "Pengaturan Keamanan Lanjutan"}
                </Text>
                <Text style={styles.muted}>
                  {isEn
                    ? "6-digit PIN, Owner password, Comfort Mode, App lock, Turbo & Host policy"
                    : "PIN 6 angka, Password Owner, Mode Kenyamanan, Kunci aplikasi, Turbo & Kebijakan host"}
                </Text>
              </View>
              <Text style={[styles.kvTitle, { color: palette.textMuted }]}>{advancedOpen ? "▾" : "▸"}</Text>
            </MotionPressable>

            {advancedOpen ? (
              <View style={{ gap: 10 }}>
                <View style={styles.divider} />

                {/* 2a. 6-Digit Security PIN Management */}
                <View style={styles.switchRow}>
                  <View style={styles.switchMeta}>
                    <Text style={styles.switchTitle}>
                      {isEn ? "6-Digit Security PIN" : "PIN Keamanan 6 Angka"}
                    </Text>
                    <Text style={styles.muted}>
                      {isEn
                        ? "Numeric 6-digit PIN for Vault, settings, Turbo, and optional app lock (legacy 4–32 char PINs still verify)."
                        : "PIN 6 digit angka untuk Brankas, pengaturan, Turbo, dan kunci aplikasi (PIN lama 4–32 karakter tetap bisa diverifikasi)."}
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

                {remoteAdminPinOpen ? (
                  <View style={styles.pinBox}>
                    {adminPinConfigured ? (
                      <View style={{ gap: 8 }}>
                        {isDeviceSession ? (
                          <MotionPressable
                            haptic="selection"
                            onPress={() => {
                              setResetPinWithOwnerPw((prev) => !prev);
                              setRemoteCurrentAdminPin("");
                              setRemoteOwnerPassword("");
                            }}
                            style={{ alignSelf: "flex-start" }}
                          >
                            <Text style={styles.linkText}>
                              {resetPinWithOwnerPw
                                ? isEn
                                  ? "Use Current PIN instead"
                                  : "Gunakan PIN saat ini"
                                : isEn
                                  ? "Forgot PIN? Reset with Owner Password"
                                  : "Lupa PIN? Reset pakai Password Owner"}
                            </Text>
                          </MotionPressable>
                        ) : null}

                        {resetPinWithOwnerPw && isDeviceSession ? (
                          <TextInput
                            value={remoteOwnerPassword}
                            onChangeText={setRemoteOwnerPassword}
                            secureTextEntry
                            autoCapitalize="none"
                            autoCorrect={false}
                            placeholder={isEn ? "Owner Account Password" : "Password Akun Owner"}
                            placeholderTextColor={palette.textSubtle}
                            style={styles.pinInput}
                          />
                        ) : (
                          <>
                            <BiometricRemotePinButton
                              disabled={remoteAdminPinBusy}
                              onUnlocked={(pin) => {
                                setRemoteCurrentAdminPin(pin);
                                onSetSessionAdminPin(pin);
                              }}
                            />
                            <TextInput
                              value={remoteCurrentAdminPin}
                              onChangeText={(txt) =>
                                setRemoteCurrentAdminPin(
                                  remoteCurrentLegacyMode ? txt : txt.replace(/[^0-9]/g, "").slice(0, 6),
                                )
                              }
                              secureTextEntry
                              autoCapitalize="none"
                              autoCorrect={false}
                              keyboardType={remoteCurrentLegacyMode ? "default" : "number-pad"}
                              maxLength={remoteCurrentLegacyMode ? 32 : 6}
                              placeholder={strings.settingsCurrentRemotePinPlaceholder}
                              placeholderTextColor={palette.textSubtle}
                              style={styles.pinInput}
                            />
                            <MotionPressable
                              haptic="selection"
                              onPress={() => {
                                setRemoteCurrentLegacyMode((prev) => !prev);
                                setRemoteCurrentAdminPin("");
                              }}
                              style={{ alignSelf: "flex-end" }}
                            >
                              <Text style={[styles.muted, { fontWeight: "600" }]}>
                                {remoteCurrentLegacyMode
                                  ? isEn
                                    ? "Use 6-digit keypad (123)"
                                    : "Gunakan keypad 6 angka (123)"
                                  : isEn
                                    ? "Legacy PIN with letters? (ABC)"
                                    : "PIN lama pakai huruf? (ABC)"}
                              </Text>
                            </MotionPressable>
                          </>
                        )}
                      </View>
                    ) : isDeviceSession ? (
                      <TextInput
                        value={remoteOwnerPassword}
                        onChangeText={setRemoteOwnerPassword}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder={
                          isEn ? "Owner Account Password (required)" : "Password Akun Owner (wajib diisi)"
                        }
                        placeholderTextColor={palette.textSubtle}
                        style={styles.pinInput}
                      />
                    ) : null}

                    <TextInput
                      value={remoteNewAdminPin}
                      onChangeText={(txt) => setRemoteNewAdminPin(txt.replace(/[^0-9]/g, "").slice(0, 6))}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="number-pad"
                      returnKeyType={isCompactSecurityView ? "next" : "done"}
                      onSubmitEditing={() => {
                        if (!isCompactSecurityView && !remoteAdminPinBusy) void handleSaveRemoteAdminPin();
                      }}
                      maxLength={6}
                      placeholder={
                        isCompactSecurityView
                          ? isEn
                            ? "New 6-digit PIN"
                            : "PIN baru (6 angka)"
                          : strings.settingsNewRemotePinPlaceholder
                      }
                      placeholderTextColor={palette.textSubtle}
                      style={styles.pinInput}
                    />

                    {isCompactSecurityView ? (
                      <TextInput
                        value={remoteConfirmAdminPin}
                        onChangeText={(txt) =>
                          setRemoteConfirmAdminPin(txt.replace(/[^0-9]/g, "").slice(0, 6))
                        }
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="number-pad"
                        returnKeyType="done"
                        onSubmitEditing={() => {
                          if (!remoteAdminPinBusy) void handleSaveRemoteAdminPin();
                        }}
                        maxLength={6}
                        placeholder={isEn ? "Confirm 6-digit PIN" : "Konfirmasi PIN 6 angka"}
                        placeholderTextColor={palette.textSubtle}
                        style={styles.pinInput}
                      />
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
                              ? resetPinWithOwnerPw
                                ? isEn
                                  ? "Reset 6-Digit PIN"
                                  : "Reset PIN 6 Angka"
                                : strings.settingsUpdateAdminPinBtn
                              : strings.settingsEnableAdminPinBtn}
                        </Text>
                      </MotionPressable>
                      {adminPinConfigured && !resetPinWithOwnerPw ? (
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

                {/* 2b. Owner Account Password (Secret 1) */}
                {isDeviceSession ? (
                  <>
                    <View style={styles.divider} />
                    <View style={styles.switchRow}>
                      <View style={styles.switchMeta}>
                        <Text style={styles.switchTitle}>
                          {isEn ? "Owner Account Password" : "Password Akun Owner"}
                        </Text>
                        <Text style={styles.muted}>
                          {isEn
                            ? "For signing in on new devices and resetting a forgotten PIN."
                            : "Untuk login di perangkat baru dan mereset PIN saat lupa."}
                        </Text>
                      </View>
                      <MotionPressable
                        haptic="light"
                        onPress={() => {
                          setOwnerPwNotice(null);
                          setOwnerPwOpen((prev) => !prev);
                        }}
                        style={styles.pillBtn}
                      >
                        <Text style={styles.pillBtnText}>
                          {ownerPwOpen ? strings.close : isEn ? "Change" : "Ubah"}
                        </Text>
                      </MotionPressable>
                    </View>
                    {ownerPwOpen ? (
                      <View style={styles.pinBox}>
                        <TextInput
                          value={ownerCurrentPw}
                          onChangeText={setOwnerCurrentPw}
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          placeholder={isEn ? "Current Owner password" : "Password Owner saat ini"}
                          placeholderTextColor={palette.textSubtle}
                          style={styles.pinInput}
                        />
                        <TextInput
                          value={ownerNewPw}
                          onChangeText={setOwnerNewPw}
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          placeholder={
                            isEn ? "New Owner password (min 8 chars)" : "Password Owner baru (min 8 karakter)"
                          }
                          placeholderTextColor={palette.textSubtle}
                          style={styles.pinInput}
                        />
                        <TextInput
                          value={ownerConfirmPw}
                          onChangeText={setOwnerConfirmPw}
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          returnKeyType="done"
                          onSubmitEditing={() => {
                            if (!ownerPwBusy) void handleChangeOwnerPassword();
                          }}
                          placeholder={isEn ? "Confirm new Owner password" : "Konfirmasi Password Owner baru"}
                          placeholderTextColor={palette.textSubtle}
                          style={styles.pinInput}
                        />
                        <MotionPressable
                          haptic="light"
                          disabled={ownerPwBusy}
                          onPress={() => void handleChangeOwnerPassword()}
                          style={[
                            styles.primaryCompactBtn,
                            { alignSelf: "flex-start" },
                            ownerPwBusy && styles.disabled,
                          ]}
                        >
                          <Text style={styles.primaryCompactBtnText}>
                            {ownerPwBusy
                              ? strings.saving
                              : isEn
                                ? "Update Owner Password"
                                : "Perbarui Password Owner"}
                          </Text>
                        </MotionPressable>
                      </View>
                    ) : null}
                    {ownerPwNotice ? <Text style={styles.policyNotice}>{ownerPwNotice}</Text> : null}
                  </>
                ) : null}

                {/* 2c. Comfort Level & Session Duration */}
                <View style={styles.divider} />
                <View style={{ gap: 8 }}>
                  <View style={styles.switchRow}>
                    <View style={styles.switchMeta}>
                      <Text style={styles.switchTitle}>
                        {isEn ? "Security Comfort Level" : "Mode Kenyamanan Keamanan"}
                      </Text>
                      <Text style={styles.muted}>
                        {currentComfortLevel === "comfortable"
                          ? isEn
                            ? "Comfortable: daily chat, channels, workflows, MCP & skills run without PIN; Vault & settings unlock once per session."
                            : "Nyaman: chat, channel, workflow, MCP & skill jalan tanpa PIN; Vault & pengaturan cukup 1× buka per sesi."
                          : currentComfortLevel === "balanced"
                            ? isEn
                              ? "Balanced: daily workspace runs without PIN; integrations, Vault & settings unlock once per session."
                              : "Seimbang: aktivitas harian tanpa PIN; integrasi, Vault & pengaturan perlu 1× buka per sesi."
                            : isEn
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
                            style={[
                              styles.pillBtnText,
                              active && { color: palette.onAccent, fontWeight: "700" },
                            ]}
                          >
                            {isEn ? opt.en : opt.idLabel}
                          </Text>
                        </MotionPressable>
                      );
                    })}
                  </View>

                  <Text style={styles.fieldLabel}>
                    {isEn ? "Unlock Session Duration" : "Durasi Sesi Unlock"}
                  </Text>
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
                            style={[
                              styles.pillBtnText,
                              active && { color: palette.onAccent, fontWeight: "700" },
                            ]}
                          >
                            {isEn ? opt.en : opt.idLabel}
                          </Text>
                        </MotionPressable>
                      );
                    })}
                  </View>
                  {comfortNotice ? <Text style={styles.muted}>{comfortNotice}</Text> : null}
                </View>

                {/* 2d. Unified Mobile App Screen Lock (reuses the exact same 6-digit PIN & single Biometric toggle) */}
                {isCompactSecurityView && onRefreshPinStatus ? (
                  <>
                    <View style={styles.divider} />
                    <View style={styles.switchRow}>
                      <View style={styles.switchMeta}>
                        <Text style={styles.switchTitle}>
                          {isEn ? "Mobile App Screen Lock" : "Kunci Layar Aplikasi HP"}
                        </Text>
                        <Text style={styles.muted}>
                          {pinEnabled
                            ? isEn
                              ? "Active · uses your same 6-digit Security PIN and Face ID."
                              : "Aktif · memakai PIN 6 angka dan Face ID yang sama."
                            : isEn
                              ? "Optional · lock SapBot when returning from background using your same PIN."
                              : "Opsional · kunci SapBot saat dibuka ulang memakai PIN yang sama."}
                        </Text>
                      </View>
                      <HorizonSwitch
                        value={pinEnabled}
                        palette={palette}
                        accessibilityLabel={isEn ? "Mobile App Screen Lock" : "Kunci Layar Aplikasi HP"}
                        onPress={handleToggleAppScreenLock}
                      />
                    </View>
                    {pinEnabled && onLockNow ? (
                      <MotionPressable
                        haptic="selection"
                        onPress={onLockNow}
                        style={[styles.secondaryBtn, { alignSelf: "flex-start" }]}
                      >
                        <Text style={styles.secondaryBtnText}>{strings.settingsAppPinLockBtn}</Text>
                      </MotionPressable>
                    ) : null}
                    {appLockPromptMode ? (
                      <MotionEntrance offsetY={6} style={styles.pinBox}>
                        <Text style={styles.muted}>
                          {appLockPromptMode === "enable"
                            ? isEn
                              ? "Verify your 6-digit Security PIN once to enable App Screen Lock:"
                              : "Verifikasi PIN 6 angka sekali untuk mengaktifkan Kunci Layar Aplikasi:"
                            : isEn
                              ? "Enter your PIN to disable App Screen Lock:"
                              : "Masukkan PIN untuk menonaktifkan Kunci Layar Aplikasi:"}
                        </Text>
                        <TextInput
                          value={appLockPinDraft}
                          onChangeText={(txt) =>
                            setAppLockPinDraft(
                              appLockLegacyMode ? txt : txt.replace(/[^0-9]/g, "").slice(0, 6),
                            )
                          }
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          keyboardType={appLockLegacyMode ? "default" : "number-pad"}
                          maxLength={appLockLegacyMode ? 32 : 6}
                          returnKeyType="done"
                          onSubmitEditing={() => {
                            if (!appLockBusy) void handleConfirmAppScreenLockPrompt();
                          }}
                          placeholder={isEn ? "6-digit Security PIN" : "PIN Keamanan 6 angka"}
                          placeholderTextColor={palette.textSubtle}
                          style={styles.pinInput}
                        />
                        <MotionPressable
                          haptic="selection"
                          onPress={() => {
                            setAppLockLegacyMode((prev) => !prev);
                            setAppLockPinDraft("");
                          }}
                          style={{ alignSelf: "flex-end" }}
                        >
                          <Text style={[styles.muted, { fontWeight: "600" }]}>
                            {appLockLegacyMode
                              ? isEn
                                ? "Use 6-digit keypad (123)"
                                : "Gunakan keypad 6 angka (123)"
                              : isEn
                                ? "Legacy PIN with letters? (ABC)"
                                : "PIN lama pakai huruf? (ABC)"}
                          </Text>
                        </MotionPressable>
                        <View style={styles.pinActionRow}>
                          <MotionPressable
                            haptic="light"
                            disabled={appLockBusy || appLockPinDraft.trim().length < 4}
                            onPress={() => void handleConfirmAppScreenLockPrompt()}
                            style={[
                              styles.primaryCompactBtn,
                              styles.flexOne,
                              (appLockBusy || appLockPinDraft.trim().length < 4) && styles.disabled,
                            ]}
                          >
                            <Text style={styles.primaryCompactBtnText}>
                              {appLockBusy
                                ? strings.saving
                                : appLockPromptMode === "enable"
                                  ? isEn
                                    ? "Enable App Lock"
                                    : "Aktifkan Kunci Layar"
                                  : isEn
                                    ? "Disable App Lock"
                                    : "Matikan Kunci Layar"}
                            </Text>
                          </MotionPressable>
                          <MotionPressable
                            haptic="selection"
                            onPress={() => {
                              setAppLockPromptMode(null);
                              setAppLockPinDraft("");
                            }}
                            style={styles.secondaryBtn}
                          >
                            <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                          </MotionPressable>
                        </View>
                      </MotionEntrance>
                    ) : null}
                    {appLockNotice ? <Text style={styles.policyNotice}>{appLockNotice}</Text> : null}

                    {/* 2e. Remote Desktop Enable Toggle */}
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
                        accessibilityLabel={
                          isVpsHost ? strings.settingsRdHostTitle : strings.settingsRdMacTitle
                        }
                        onPress={() =>
                          void handleToggleRemoteDesktopInline(
                            !(serverSettings?.remoteDesktopEnabled ?? false),
                          )
                        }
                      />
                    </View>
                    {showRdEnablePinPrompt ? (
                      <MotionEntrance offsetY={6} style={styles.pinBox}>
                        <BiometricRemotePinButton
                          disabled={rdEnableBusy}
                          onUnlocked={(pin) => {
                            onSetSessionAdminPin(pin);
                            void handleToggleRemoteDesktopInline(true, pin);
                          }}
                        />
                        <TextInput
                          value={sessionAdminPin}
                          onChangeText={onSetSessionAdminPin}
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          keyboardType="number-pad"
                          returnKeyType="done"
                          onSubmitEditing={() => {
                            if (!rdEnableBusy && sessionAdminPin.trim()) {
                              void handleToggleRemoteDesktopInline(true, sessionAdminPin);
                            }
                          }}
                          maxLength={32}
                          placeholder={isEn ? "6-digit Security PIN" : "PIN Keamanan 6 angka"}
                          placeholderTextColor={palette.textSubtle}
                          style={styles.pinInput}
                        />
                        <View style={styles.pinActionRow}>
                          <MotionPressable
                            haptic="light"
                            disabled={rdEnableBusy || !sessionAdminPin.trim()}
                            onPress={() => void handleToggleRemoteDesktopInline(true, sessionAdminPin)}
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
                            onPress={() => setShowRdEnablePinPrompt(false)}
                            style={styles.secondaryBtn}
                          >
                            <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                          </MotionPressable>
                        </View>
                      </MotionEntrance>
                    ) : null}
                  </>
                ) : null}

                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <View style={styles.switchMeta}>
                    <Text style={styles.switchTitle}>
                      {isVpsHost
                        ? strings.settingsHostActionApprovalVps
                        : strings.settingsHostActionApprovalMac}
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
                      isVpsHost
                        ? strings.settingsHostActionApprovalVps
                        : strings.settingsHostActionApprovalMac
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
                {hostPersonalityNotice ? (
                  <Text style={styles.policyNotice}>{hostPersonalityNotice}</Text>
                ) : null}

                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <View style={styles.switchMeta}>
                    <Text style={styles.switchTitle}>
                      {language === "en"
                        ? "Global Turbo Mode (All Agents)"
                        : "Mode Turbo Global (Semua Agen)"}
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
              </View>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}
