import { type EnvironmentDescriptor, parseMobileQrCodePayload } from "@sapbot/contracts";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { SapBotMobileClient } from "../src/client";
import { KeyboardSheetModal } from "../src/components/KeyboardSheetModal";
import { MobileIcon } from "../src/components/MobileIcons";
import { MotionEntrance, MotionPressable, triggerHaptic } from "../src/components/MobileMotion";
import { HorizonShell } from "../src/components/MobileShell";
import { useHost } from "../src/context/HostContext";
import { useI18n } from "../src/i18n";
import {
  assessHostCompatibility,
  diagnosePairingFailure,
  getTransportSecurityNotice,
  normalizeEndpointDraft,
} from "../src/pairingDiagnostics";
import { type HorizonPalette, useHorizonPalette } from "../src/theme";

interface PendingPairProposal {
  url: string;
  token: string;
  name: string;
  environmentId?: string;
  source: "qr";
}

function parseFallbackUrlList(raw: string): string[] {
  return raw
    .split(/[,\n\s]+/)
    .map((item) => normalizeEndpointDraft(item))
    .filter((item) => item.length > 0);
}

export default function PairingScreen() {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const reducedMotion = useReducedMotion();
  const laserY = useSharedValue(0);
  const { add } = useLocalSearchParams<{ add?: string }>();
  const isAddHostFlow = add === "1";
  const { booting, host, pairWithHost, loginWithCredentials } = useHost();
  const [permission, requestPermission] = useCameraPermissions();

  const [connectTab, setConnectTab] = useState<"account" | "qr">("qr");
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [serverUrlDraft, setServerUrlDraft] = useState("");
  const [fallbackUrlsDraft, setFallbackUrlsDraft] = useState("");
  const [usernameDraft, setUsernameDraft] = useState("owner");
  const [passwordDraft, setPasswordDraft] = useState("");
  const [pairingTokenDraft, setPairingTokenDraft] = useState("");
  const [deviceNameDraft, setDeviceNameDraft] = useState("");
  const [probedDescriptor, setProbedDescriptor] = useState<EnvironmentDescriptor | null>(null);
  const [probingServer, setProbingServer] = useState(false);
  const [accountModeOverride, setAccountModeOverride] = useState<"auto" | "setup" | "login">("auto");
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);
  const [qrPrefillNotice, setQrPrefillNotice] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState("");
  const [manualFallbacksDraft, setManualFallbacksDraft] = useState("");
  const [tokenDraft, setTokenDraft] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestedAuthMode, setSuggestedAuthMode] = useState<"login" | "setup" | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [pendingPair, setPendingPair] = useState<PendingPairProposal | null>(null);
  const passwordInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const scannedLockRef = useRef(false);
  const invalidQrAtRef = useRef(0);

  useEffect(() => {
    if (!scanning || reducedMotion) {
      laserY.value = withTiming(0, { duration: 150 });
      return;
    }
    laserY.value = withRepeat(
      withSequence(
        withTiming(-50, { duration: 900, easing: Easing.inOut(Easing.quad) }),
        withTiming(50, { duration: 900, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      true,
    );
  }, [laserY, reducedMotion, scanning]);

  const laserStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: laserY.value }],
  }));

  const attemptPair = useCallback(
    async (
      url: string,
      token: string,
      name = "SapBot Host",
      fromManual = false,
      environmentId?: string,
      fallbackUrls?: string[],
    ) => {
      const normalizedUrl = normalizeEndpointDraft(url);
      if (!normalizedUrl) {
        const msg = strings.pairValidHostUrlError;
        if (fromManual) setManualError(msg);
        else setError(msg);
        return;
      }
      setConnecting(true);
      if (fromManual) {
        setManualError(null);
      } else {
        setError(null);
      }
      try {
        await pairWithHost({
          url: normalizedUrl,
          token,
          name,
          environmentId,
          fallbackUrls,
        });
        triggerHaptic("success");
        setManualOpen(false);
        router.replace("/agents");
      } catch (err) {
        triggerHaptic("error");
        const diag = diagnosePairingFailure(err, language);
        const transportNote = getTransportSecurityNotice([normalizedUrl], Platform.OS, language);
        const msg =
          transportNote && !diag.message.includes("http")
            ? `${diag.message}\n\n${transportNote.message}`
            : diag.message;
        if (fromManual) {
          setManualError(msg);
        } else {
          setError(msg);
        }
        scannedLockRef.current = false;
      } finally {
        setConnecting(false);
      }
    },
    [language, pairWithHost, strings],
  );

  const probeServerEndpoint = useCallback(
    async (rawUrl: string) => {
      const clean = normalizeEndpointDraft(rawUrl);
      if (!clean) {
        setError(strings.pairServerUrlError);
        return;
      }
      setServerUrlDraft(clean);
      setProbingServer(true);
      setError(null);
      setSuggestedAuthMode(null);
      setPendingNotice(null);
      try {
        const desc = await SapBotMobileClient.probeDescriptor(clean, 4500);
        setProbedDescriptor(desc);
        triggerHaptic("light");
      } catch (err) {
        setProbedDescriptor(null);
        const diag = diagnosePairingFailure(err, language);
        const transportNote = getTransportSecurityNotice([clean], Platform.OS, language);
        setError(
          transportNote && !diag.message.includes("http")
            ? `${diag.message}\n\n${transportNote.message}`
            : diag.message,
        );
      } finally {
        setProbingServer(false);
      }
    },
    [language, strings],
  );

  const handleProbeServer = useCallback(async () => {
    await probeServerEndpoint(serverUrlDraft);
  }, [probeServerEndpoint, serverUrlDraft]);

  const effectiveAuthMode: "setup" | "login" =
    accountModeOverride !== "auto"
      ? accountModeOverride
      : probedDescriptor && !probedDescriptor.authConfigured
        ? "setup"
        : "login";

  const handleAccountSubmit = useCallback(async () => {
    const cleanUrl = normalizeEndpointDraft(serverUrlDraft);
    const cleanUser = usernameDraft.trim();
    if (!cleanUrl || !cleanUser || !passwordDraft) {
      setError(strings.pairFillRequiredFields);
      return;
    }
    if (cleanUrl !== serverUrlDraft.trim()) {
      setServerUrlDraft(cleanUrl);
    }
    setConnecting(true);
    setError(null);
    setSuggestedAuthMode(null);
    setPendingNotice(null);
    try {
      const resolvedMode =
        accountModeOverride !== "auto"
          ? accountModeOverride
          : probedDescriptor
            ? probedDescriptor.authConfigured
              ? "login"
              : "setup"
            : undefined;
      const result = await loginWithCredentials({
        url: cleanUrl,
        username: cleanUser,
        password: passwordDraft,
        pairingToken:
          resolvedMode !== "login" && pairingTokenDraft.trim() ? pairingTokenDraft.trim() : undefined,
        deviceName: deviceNameDraft.trim() || undefined,
        fallbackUrls: parseFallbackUrlList(fallbackUrlsDraft),
        mode: resolvedMode,
      });
      if (result.pendingApproval) {
        triggerHaptic("light");
        setPendingNotice(t("pairPendingBody", { deviceName: result.device.deviceName }));
        return;
      }
      triggerHaptic("success");
      router.replace("/agents");
    } catch (err) {
      triggerHaptic("error");
      const diag = diagnosePairingFailure(err, language);
      setSuggestedAuthMode(diag.suggestedAuthMode ?? null);
      if (diag.suggestedAuthMode === "setup") {
        setAccountModeOverride("setup");
      }
      const transportNote = getTransportSecurityNotice([cleanUrl], Platform.OS, language);
      setError(
        transportNote && !diag.message.includes("http")
          ? `${diag.message}\n\n${transportNote.message}`
          : diag.message,
      );
    } finally {
      setConnecting(false);
    }
  }, [
    accountModeOverride,
    deviceNameDraft,
    fallbackUrlsDraft,
    language,
    loginWithCredentials,
    pairingTokenDraft,
    passwordDraft,
    probedDescriptor,
    serverUrlDraft,
    strings,
    t,
    usernameDraft,
  ]);

  if (booting) {
    return (
      <HorizonShell activeDock="hub" hideDock hostPillLabel={strings.loading} hostPillTone="connecting">
        <View style={styles.center}>
          <ActivityIndicator color={palette.accent} size="large" />
        </View>
      </HorizonShell>
    );
  }

  if (host && !isAddHostFlow) {
    return <Redirect href="/agents" />;
  }

  const startScanner = async () => {
    setError(null);
    scannedLockRef.current = false;
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setError(strings.pairCameraPermissionError);
        return;
      }
    }
    setScanning(true);
  };

  const handleScannedQrData = (data: string) => {
    if (scannedLockRef.current) return;
    const parsedQr = parseMobileQrCodePayload(data);
    if (!parsedQr) {
      const now = Date.now();
      if (now - invalidQrAtRef.current > 2000) {
        invalidQrAtRef.current = now;
        setError(strings.pairInvalidQrError);
      }
      return;
    }

    scannedLockRef.current = true;
    setError(null);
    triggerHaptic("success");
    setScanning(false);

    if (parsedQr.kind === "mac-pair") {
      setQrPrefillNotice(false);
      setPendingPair({
        url: parsedQr.payload.url,
        token: parsedQr.payload.token,
        name: parsedQr.payload.name || "SapBot Host",
        environmentId: parsedQr.payload.environmentId,
        source: "qr",
      });
      return;
    }

    // Standalone VPS server URL QR: fill server URL only and direct user to mandatory Owner Login.
    setPendingPair(null);
    setProbedDescriptor(null);
    setAccountModeOverride("auto");
    setPairingTokenDraft("");
    setServerUrlDraft(parsedQr.url);
    setQrPrefillNotice(true);
    setConnectTab("account");
    void probeServerEndpoint(parsedQr.url);
    setTimeout(() => {
      passwordInputRef.current?.focus();
    }, 150);
  };

  const renderQrScanBox = () => (
    <MotionEntrance delayMs={40} offsetY={10}>
      <View style={styles.scanBox}>
        <MotionPressable
          haptic="light"
          disabled={scanning}
          accessibilityLabel={strings.pairScannerA11y}
          onPress={() => {
            if (!scanning) void startScanner();
          }}
          style={styles.viewfinder}
        >
          {scanning ? (
            <CameraView
              style={StyleSheet.absoluteFill}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={({ data }) => handleScannedQrData(data)}
            />
          ) : null}
          <Animated.View style={[styles.laserLine, laserStyle]} />
        </MotionPressable>
        <Text style={styles.scanMsg}>{scanning ? strings.pairScanActiveMsg : strings.pairScanIdleMsg}</Text>
        {scanning ? (
          <MotionPressable
            haptic="light"
            hitSlop={8}
            onPress={() => setScanning(false)}
            style={styles.cancelScanBtn}
          >
            <Text style={styles.cancelScanText}>{strings.pairCancelScan}</Text>
          </MotionPressable>
        ) : null}
      </View>
    </MotionEntrance>
  );

  return (
    <HorizonShell
      activeDock="hub"
      hideDock={!host || isAddHostFlow}
      hostPillLabel={strings.pairReadyPill}
      hostPillTone="connecting"
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <MotionEntrance offsetY={8}>
          <View style={styles.titleBlock}>
            {isAddHostFlow ? (
              <MotionPressable
                haptic="light"
                hitSlop={8}
                onPress={() => (router.canGoBack() ? router.back() : router.replace("/settings"))}
                style={styles.addBackBtn}
              >
                <MobileIcon name="chevron-left" size={16} color={palette.accentSoft} />
                <Text style={styles.addBackBtnText}>{strings.back}</Text>
              </MotionPressable>
            ) : null}
            <Text style={styles.title}>
              {isAddHostFlow ? strings.pairAddHostTitle : strings.pairConnectTitle}
            </Text>
            <Text style={styles.subtitle}>{strings.pairSubtitle}</Text>
          </View>
        </MotionEntrance>

        <View style={styles.modeTabs}>
          <MotionPressable
            haptic="selection"
            onPress={() => {
              setError(null);
              setPendingNotice(null);
              setConnectTab("qr");
            }}
            style={[styles.modeTabBtn, connectTab === "qr" && styles.modeTabBtnActive]}
          >
            <Text style={[styles.modeTabText, connectTab === "qr" && styles.modeTabTextActive]}>
              {strings.pairTabQr}
            </Text>
          </MotionPressable>
          <MotionPressable
            haptic="selection"
            onPress={() => {
              setError(null);
              setScanning(false);
              setConnectTab("account");
            }}
            style={[styles.modeTabBtn, connectTab === "account" && styles.modeTabBtnActive]}
          >
            <Text style={[styles.modeTabText, connectTab === "account" && styles.modeTabTextActive]}>
              {strings.pairTabAccount}
            </Text>
          </MotionPressable>
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            {suggestedAuthMode ? (
              <MotionPressable
                haptic="selection"
                onPress={() => {
                  setAccountModeOverride(suggestedAuthMode);
                  setSuggestedAuthMode(null);
                  setError(null);
                }}
                style={[styles.probeBtn, { alignSelf: "flex-start", marginTop: 8 }]}
              >
                <Text style={styles.probeBtnText}>
                  {suggestedAuthMode === "login"
                    ? strings.pairSwitchToLoginBtn
                    : strings.pairSwitchToSetupBtn}
                </Text>
              </MotionPressable>
            ) : null}
          </View>
        ) : null}

        {pendingNotice ? (
          <View style={styles.noticeBox}>
            <Text style={styles.noticeTitle}>{strings.pairPendingTitle}</Text>
            <Text style={styles.noticeText}>{pendingNotice}</Text>
          </View>
        ) : null}

        {connectTab === "account" ? (
          <MotionEntrance delayMs={40} offsetY={10}>
            <View style={styles.authCard}>
              {scanning ? renderQrScanBox() : null}

              {qrPrefillNotice ? (
                <View style={styles.descriptorPill}>
                  <Text style={styles.descriptorText}>{strings.pairVpsQrPrefilledTitle}</Text>
                  <Text style={{ color: palette.textSecondary, fontSize: 11.5, marginTop: 3 }}>
                    {strings.pairVpsQrPrefilledBody}
                  </Text>
                </View>
              ) : null}

              <View style={styles.inputGroup}>
                <View style={styles.labelRow}>
                  <Text style={styles.inputLabel}>{strings.pairServerUrlLabel}</Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                    <MotionPressable
                      haptic="light"
                      hitSlop={6}
                      disabled={probingServer || !serverUrlDraft.trim()}
                      onPress={() => void handleProbeServer()}
                      style={styles.probeBtn}
                    >
                      <Text style={styles.probeBtnText}>
                        {probingServer ? strings.pairCheckingServer : strings.pairCheckServer}
                      </Text>
                    </MotionPressable>
                  </View>
                </View>
                <TextInput
                  value={serverUrlDraft}
                  onChangeText={(txt) => {
                    setServerUrlDraft(txt);
                    if (qrPrefillNotice) setQrPrefillNotice(false);
                    if (probedDescriptor) setProbedDescriptor(null);
                    if (error) setError(null);
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder="https://bot.domainkamu.com"
                  placeholderTextColor={palette.textSubtle}
                  style={styles.input}
                />
              </View>

              {probedDescriptor ? (
                <View style={styles.descriptorPill}>
                  <Text style={styles.descriptorText}>
                    {probedDescriptor.name} ·{" "}
                    {probedDescriptor.mode === "vps" ? strings.pairModeVps : strings.pairModeMac}
                    {probedDescriptor.version && probedDescriptor.version !== "0.0.0"
                      ? ` · v${probedDescriptor.version}`
                      : ""}{" "}
                    ·{" "}
                    {probedDescriptor.authConfigured
                      ? strings.pairAuthConfigured
                      : strings.pairAuthUnconfigured}
                  </Text>
                  {(() => {
                    const compat = assessHostCompatibility(probedDescriptor, { lang: language });
                    return compat.warningMessage ? (
                      <Text style={{ color: palette.amber, fontSize: 11.5, marginTop: 4 }}>
                        {compat.warningMessage}
                      </Text>
                    ) : null;
                  })()}
                </View>
              ) : null}

              <View style={styles.authModeRow}>
                {(
                  [
                    { id: "login", label: strings.pairAccountLogin },
                    { id: "setup", label: strings.pairAccountSetup },
                  ] as const
                ).map((opt) => {
                  const selected = effectiveAuthMode === opt.id;
                  return (
                    <MotionPressable
                      key={opt.id}
                      haptic="selection"
                      onPress={() => setAccountModeOverride(opt.id)}
                      style={[styles.authModeChip, selected && styles.authModeChipActive]}
                    >
                      <Text style={[styles.authModeChipText, selected && styles.authModeChipTextActive]}>
                        {opt.label}
                      </Text>
                    </MotionPressable>
                  );
                })}
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>{strings.pairUsernameLabel}</Text>
                <TextInput
                  value={usernameDraft}
                  onChangeText={setUsernameDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="owner"
                  placeholderTextColor={palette.textSubtle}
                  style={styles.input}
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>
                  {strings.pairPasswordLabel}{" "}
                  {effectiveAuthMode === "setup" ? strings.pairPasswordMinSuffix : ""}
                </Text>
                <TextInput
                  ref={passwordInputRef}
                  value={passwordDraft}
                  onChangeText={setPasswordDraft}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  placeholder={
                    effectiveAuthMode === "setup"
                      ? strings.pairPasswordSetupPlaceholder
                      : strings.pairPasswordLoginPlaceholder
                  }
                  placeholderTextColor={palette.textSubtle}
                  style={styles.input}
                />
              </View>

              {effectiveAuthMode === "setup" ? (
                <View style={styles.inputGroup}>
                  <View style={styles.noticeBox}>
                    <Text style={styles.noticeTitle}>{strings.pairSetupBootstrapTitle}</Text>
                    <Text style={styles.noticeText}>{strings.pairSetupBootstrapBody}</Text>
                  </View>
                  <Text style={[styles.inputLabel, { marginTop: 6 }]}>{strings.pairBootstrapTokenLabel}</Text>
                  <TextInput
                    value={pairingTokenDraft}
                    onChangeText={setPairingTokenDraft}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    placeholder={strings.pairBootstrapTokenPlaceholder}
                    placeholderTextColor={palette.textSubtle}
                    style={styles.input}
                  />
                </View>
              ) : null}

              <MotionPressable
                haptic="selection"
                onPress={() => setShowAdvancedOptions((prev) => !prev)}
                style={[styles.probeBtn, { alignSelf: "flex-start" }]}
              >
                <Text style={styles.probeBtnText}>
                  {showAdvancedOptions
                    ? strings.pairAdditionalSettingsHide
                    : strings.pairAdditionalSettingsShow}
                </Text>
              </MotionPressable>

              {showAdvancedOptions ? (
                <>
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>{strings.pairFallbackUrlsLabel}</Text>
                    <TextInput
                      value={fallbackUrlsDraft}
                      onChangeText={setFallbackUrlsDraft}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      placeholder="https://mac.tailnet.ts.net, http://192.168.1.50:4820"
                      placeholderTextColor={palette.textSubtle}
                      style={styles.input}
                    />
                    {(() => {
                      const note = getTransportSecurityNotice(
                        [serverUrlDraft, ...fallbackUrlsDraft.split(/[,\n\s]+/).filter(Boolean)],
                        Platform.OS,
                        language,
                      );
                      return note ? (
                        <Text
                          style={{
                            color: note.tone === "error" ? palette.danger : palette.amber,
                            fontSize: 11.5,
                            marginTop: 4,
                          }}
                        >
                          {note.message}
                        </Text>
                      ) : null;
                    })()}
                  </View>

                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>{strings.pairDeviceNameLabel}</Text>
                    <TextInput
                      value={deviceNameDraft}
                      onChangeText={setDeviceNameDraft}
                      autoCapitalize="words"
                      placeholder={
                        Platform.OS === "ios"
                          ? strings.pairDeviceIosPlaceholder
                          : strings.pairDeviceOtherPlaceholder
                      }
                      placeholderTextColor={palette.textSubtle}
                      style={styles.input}
                    />
                  </View>
                </>
              ) : null}

              <MotionPressable
                disabled={connecting || !serverUrlDraft.trim() || !usernameDraft.trim() || !passwordDraft}
                haptic="light"
                onPress={() => void handleAccountSubmit()}
                style={[
                  styles.primaryButton,
                  (connecting || !serverUrlDraft.trim() || !usernameDraft.trim() || !passwordDraft) &&
                    styles.disabledButton,
                ]}
              >
                <Text style={styles.primaryButtonText}>
                  {connecting
                    ? strings.connecting
                    : effectiveAuthMode === "setup"
                      ? strings.pairSubmitSetup
                      : strings.pairSubmitLogin}
                </Text>
              </MotionPressable>
            </View>
          </MotionEntrance>
        ) : (
          <>
            {renderQrScanBox()}

            <MotionEntrance delayMs={80} offsetY={10}>
              <View style={styles.hostCard}>
                <View style={styles.hostMeta}>
                  <Text style={styles.hostTitle}>{strings.pairDirectConnectTitle}</Text>
                  <Text style={[styles.hostEndpoint, { color: palette.textMuted }]}>
                    {strings.pairDirectConnectSub}
                  </Text>
                </View>
              </View>
            </MotionEntrance>

            <MotionEntrance delayMs={120} offsetY={10}>
              <MotionPressable
                haptic="light"
                onPress={() => {
                  if (scanning) {
                    setScanning(false);
                  } else {
                    void startScanner();
                  }
                }}
                style={styles.primaryButton}
              >
                <MobileIcon name="qr-code" size={16} color={palette.dockActiveFg} />
                <Text style={styles.primaryButtonText}>
                  {scanning ? strings.pairCloseQrCamera : strings.pairStartQrScan}
                </Text>
              </MotionPressable>
            </MotionEntrance>
          </>
        )}

        <MotionPressable
          haptic="light"
          hitSlop={8}
          onPress={() => {
            setManualError(null);
            setManualOpen(true);
          }}
          style={styles.manualLinkBtn}
        >
          <Text style={styles.manualLinkText}>{strings.pairManualLinkBtn}</Text>
        </MotionPressable>
      </ScrollView>

      <KeyboardSheetModal
        visible={manualOpen}
        onClose={() => {
          setManualError(null);
          setManualOpen(false);
        }}
        header={
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{strings.pairManualTitle}</Text>
            <Pressable
              hitSlop={10}
              accessibilityLabel={strings.pairManualCloseA11y}
              onPress={() => {
                setManualError(null);
                setManualOpen(false);
              }}
            >
              <Text style={styles.closeText}>{strings.close}</Text>
            </Pressable>
          </View>
        }
      >
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>{strings.pairManualHostUrlLabel}</Text>
          <TextInput
            value={urlDraft}
            onChangeText={(txt) => {
              setUrlDraft(txt);
              if (manualError) setManualError(null);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://bot.domain.com / http://192.168.x.x:4820"
            placeholderTextColor={palette.textSubtle}
            style={styles.input}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>{strings.pairFallbackUrlsLabel}</Text>
          <TextInput
            value={manualFallbacksDraft}
            onChangeText={(txt) => {
              setManualFallbacksDraft(txt);
              if (manualError) setManualError(null);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://mac.tailnet.ts.net, http://192.168.x.x:4820"
            placeholderTextColor={palette.textSubtle}
            style={styles.input}
          />
          {(() => {
            const note = getTransportSecurityNotice(
              [urlDraft, ...manualFallbacksDraft.split(/[,\n\s]+/).filter(Boolean)],
              Platform.OS,
              language,
            );
            return note ? (
              <Text
                style={{
                  color: note.tone === "error" ? palette.danger : palette.amber,
                  fontSize: 11.5,
                  marginTop: 4,
                }}
              >
                {note.message}
              </Text>
            ) : null;
          })()}
        </View>

        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>{strings.pairManualTokenLabel}</Text>
          <TextInput
            value={tokenDraft}
            onChangeText={(txt) => {
              setTokenDraft(txt);
              if (manualError) setManualError(null);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            placeholder={strings.pairManualTokenPlaceholder}
            placeholderTextColor={palette.textSubtle}
            style={styles.input}
          />
        </View>

        {manualError ? <Text style={styles.errorText}>{manualError}</Text> : null}

        <MotionPressable
          disabled={connecting || !urlDraft.trim() || !tokenDraft.trim()}
          haptic="light"
          style={[
            styles.connectBtn,
            (connecting || !urlDraft.trim() || !tokenDraft.trim()) && styles.disabledButton,
          ]}
          onPress={() =>
            void attemptPair(
              urlDraft,
              tokenDraft,
              "SapBot Host",
              true,
              undefined,
              parseFallbackUrlList(manualFallbacksDraft),
            )
          }
        >
          <Text style={styles.connectBtnText}>
            {connecting ? strings.connecting : strings.pairConnectToHostBtn}
          </Text>
        </MotionPressable>
      </KeyboardSheetModal>

      <Modal
        visible={pendingPair !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          scannedLockRef.current = false;
          setPendingPair(null);
        }}
      >
        <View style={styles.confirmBackdrop}>
          <MotionEntrance offsetY={12}>
            <View style={styles.confirmCard}>
              <Text style={styles.confirmBadge}>
                {pendingPair?.source === "qr" ? strings.qrPairingDetectedBadge : strings.openPairingLinkBadge}
              </Text>
              <Text style={styles.confirmTitle}>{strings.connectToHostTitle}</Text>
              <Text style={styles.subtitle}>{strings.qrHostWarning}</Text>
              <View style={styles.confirmInfoBox}>
                <Text style={styles.inputLabel}>{strings.hostNameLabel}</Text>
                <Text style={styles.confirmValue}>{pendingPair?.name}</Text>
                <Text style={styles.inputLabel}>{strings.endpointUrlLabel}</Text>
                <Text style={styles.confirmMono}>{pendingPair?.url}</Text>
              </View>
              <View style={styles.confirmActions}>
                <MotionPressable
                  haptic="light"
                  style={[styles.secondaryButton, styles.confirmBtn]}
                  onPress={() => {
                    scannedLockRef.current = false;
                    setPendingPair(null);
                  }}
                >
                  <Text style={styles.secondaryButtonText}>{strings.cancel}</Text>
                </MotionPressable>
                <MotionPressable
                  disabled={connecting}
                  haptic="success"
                  style={[styles.confirmPrimaryBtn, styles.confirmBtn, connecting && styles.disabledButton]}
                  onPress={() => {
                    const target = pendingPair;
                    setPendingPair(null);
                    if (target) {
                      void attemptPair(target.url, target.token, target.name, false, target.environmentId);
                    }
                  }}
                >
                  <Text style={styles.primaryButtonText}>
                    {connecting ? strings.connecting : strings.confirmLink}
                  </Text>
                </MotionPressable>
              </View>
            </View>
          </MotionEntrance>
        </View>
      </Modal>
    </HorizonShell>
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    center: { flex: 1, alignItems: "center", justifyContent: "center" },
    scrollContent: { paddingBottom: 24, gap: 12 },
    titleBlock: { gap: 4 },
    addBackBtn: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 4,
      paddingVertical: 2,
      marginBottom: 2,
    },
    addBackBtnText: { color: palette.accentSoft, fontSize: 12.5, fontWeight: "700" },
    title: { color: palette.text, fontSize: 18, fontWeight: "700" },
    subtitle: { color: palette.textMuted, fontSize: 12, lineHeight: 17 },
    modeTabs: {
      flexDirection: "row",
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      padding: 4,
      gap: 4,
    },
    modeTabBtn: {
      flex: 1,
      borderRadius: 99,
      paddingVertical: 8,
      alignItems: "center",
    },
    modeTabBtnActive: {
      backgroundColor: palette.dockActiveBg,
    },
    modeTabText: { color: palette.textSecondary, fontSize: 12.5, fontWeight: "700" },
    modeTabTextActive: { color: palette.dockActiveFg },
    authCard: {
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 14,
      gap: 10,
    },
    labelRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 6,
    },
    probeBtn: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      minHeight: 34,
      justifyContent: "center",
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    probeBtnText: { color: palette.accentSoft, fontSize: 11, fontWeight: "700" },
    descriptorPill: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    descriptorText: { color: palette.emerald, fontSize: 11.5, fontWeight: "600" },
    authModeRow: { flexDirection: "row", gap: 6 },
    authModeChip: {
      flex: 1,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingVertical: 7,
      alignItems: "center",
    },
    authModeChipActive: {
      borderColor: palette.text,
      backgroundColor: palette.surfaceActive,
    },
    authModeChipText: { color: palette.textSecondary, fontSize: 11.5, fontWeight: "600" },
    authModeChipTextActive: { color: palette.text, fontWeight: "700" },
    errorBox: {
      backgroundColor: isLight ? "#FEF2F2" : "#2C0B12",
      borderColor: palette.danger,
      borderWidth: 1,
      borderRadius: 12,
      padding: 10,
    },
    errorText: { color: isLight ? "#991B1B" : "#FECDD3", fontSize: 12.5 },
    noticeBox: {
      backgroundColor: isLight ? "#FFFBEB" : "#2A1F09",
      borderColor: palette.amber,
      borderWidth: 1,
      borderRadius: 12,
      padding: 11,
      gap: 4,
    },
    noticeTitle: { color: palette.amber, fontSize: 12.5, fontWeight: "700" },
    noticeText: { color: palette.text, fontSize: 12, lineHeight: 17 },
    scanBox: {
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 16,
      padding: 18,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      minHeight: 220,
    },
    viewfinder: {
      width: 220,
      height: 150,
      backgroundColor: isLight ? "#ECEEF2" : "#08090A",
      borderColor: isLight ? "#CBD5E1" : "#52525B",
      borderWidth: 1,
      borderRadius: 12,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
    },
    laserLine: {
      width: "86%",
      height: 2,
      borderRadius: 2,
      backgroundColor: palette.emerald,
    },
    scanMsg: {
      color: palette.textSecondary,
      fontSize: 11.5,
      fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    },
    cancelScanBtn: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    cancelScanText: { color: palette.text, fontSize: 12, fontWeight: "600" },
    sectionLabel: {
      color: palette.textSubtle,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 1.1,
      marginTop: 2,
    },
    hostCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
    },
    hostMeta: { gap: 2, flex: 1 },
    hostTitle: { color: palette.text, fontSize: 13, fontWeight: "600" },
    hostEndpoint: {
      fontSize: 11.5,
      fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    },
    primaryButton: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 99,
      paddingVertical: 13,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 2,
    },
    primaryButtonText: { color: palette.dockActiveFg, fontSize: 13.5, fontWeight: "700" },
    manualLinkBtn: {
      alignItems: "center",
      paddingVertical: 6,
    },
    manualLinkText: {
      color: isLight ? "#1E293B" : "#E4E4E7",
      fontSize: 12,
      fontWeight: "600",
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: isLight ? "rgba(15, 16, 19, 0.45)" : "rgba(5, 6, 10, 0.85)",
      justifyContent: "flex-end",
    },
    modalSheet: {
      backgroundColor: palette.card,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderTopWidth: 1,
      borderColor: palette.borderStrong,
      padding: 18,
      gap: 12,
    },
    handleWrap: { alignItems: "center", paddingBottom: 2 },
    handlePill: { width: 38, height: 4, borderRadius: 99, backgroundColor: palette.borderStrong },
    modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    modalTitle: { color: palette.text, fontSize: 15, fontWeight: "700" },
    closeText: { color: palette.accentSoft, fontSize: 13, fontWeight: "600" },
    inputGroup: { gap: 4 },
    inputLabel: { color: palette.textMuted, fontSize: 10.5, fontWeight: "600" },
    input: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 12,
      color: palette.text,
      paddingHorizontal: 12,
      paddingVertical: 11,
      fontSize: 13.5,
    },
    connectBtn: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 99,
      paddingVertical: 13,
      alignItems: "center",
      marginTop: 4,
    },
    connectBtnText: { color: palette.dockActiveFg, fontSize: 13.5, fontWeight: "700" },
    disabledButton: { opacity: 0.45 },
    confirmBackdrop: {
      flex: 1,
      backgroundColor: isLight ? "rgba(15, 16, 19, 0.45)" : "rgba(5, 6, 10, 0.85)",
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
    confirmBadge: {
      color: palette.sky,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.4,
    },
    confirmTitle: { color: palette.text, fontSize: 18, fontWeight: "700" },
    confirmInfoBox: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
      gap: 4,
    },
    confirmValue: { color: palette.text, fontSize: 14.5, fontWeight: "600" },
    confirmMono: {
      color: palette.sky,
      fontSize: 12,
      fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    },
    confirmActions: { flexDirection: "row", gap: 10, marginTop: 4 },
    confirmBtn: { flex: 1 },
    secondaryButton: {
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingVertical: 12,
      alignItems: "center",
    },
    secondaryButtonText: { color: palette.text, fontSize: 13.5, fontWeight: "600" },
    confirmPrimaryBtn: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 99,
      paddingVertical: 12,
      alignItems: "center",
    },
  });
}
