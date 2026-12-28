import type {
  ConnectorOAuthFlowStatus,
  InteractionRequest,
  ResolveInteractionInput,
} from "@sapbot/contracts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Linking, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { resolveMobileOAuthRedirectUri } from "../utils/oauthRedirect";
import { useOptionalAppPinLock } from "./AppPinLockGate";
import { isAdminPinRequiredError } from "./agents/shared";
import { BiometricRemotePinButton } from "./BiometricRemotePinButton";
import { MotionEntrance, MotionPressable, triggerHaptic } from "./MobileMotion";

type ConnectServiceRequest = Extract<InteractionRequest, { kind: "connect_service" }>;

interface MobileConnectServiceCardProps {
  request: ConnectServiceRequest;
  onResolve: (input: ResolveInteractionInput) => Promise<void>;
}

/**
 * Renders inline OAuth sign-in, OAuth app config, and MCP secret input forms
 * directly inside the Mobile chat timeline.
 */
export function MobileConnectServiceCard({ request, onResolve }: MobileConnectServiceCardProps) {
  const palette = useHorizonPalette();
  const { strings } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { host, client, sessionAdminPin, setSessionAdminPin } = useHost();
  const pinLock = useOptionalAppPinLock();
  const guardOAuth = <T,>(fn: () => Promise<T>) =>
    pinLock ? pinLock.runWithExternalAuthGuard(fn, 180_000) : fn();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPinPrompt, setNeedsPinPrompt] = useState(false);
  const [pinDraft, setPinDraft] = useState("");

  // mcp_secrets values
  const [secretFields, setSecretFields] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of request.requiredKeys) {
      init[f.key] = "";
    }
    return init;
  });

  // mcp_oauth manual token fallback
  const [showManualToken, setShowManualToken] = useState(false);
  const [manualToken, setManualToken] = useState("");

  // google_workspace / linkedin OAuth config + pending flow
  const [configured, setConfigured] = useState(request.configured);
  const [showAppConfig, setShowAppConfig] = useState(!request.configured);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const resolvedDefaultRedirectUri =
    resolveMobileOAuthRedirectUri({
      providedRedirectUri: request.defaultRedirectUri,
      serverBaseUrl: host?.url,
      callbackPath: "/api/connectors/oauth/callback",
    }) ??
    request.defaultRedirectUri ??
    "";
  const [redirectUri, setRedirectUri] = useState(resolvedDefaultRedirectUri);
  const [activeConnectorFlow, setActiveConnectorFlow] = useState<ConnectorOAuthFlowStatus | null>(null);
  const [manualCallbackUrl, setManualCallbackUrl] = useState("");
  const [pollingFlow, setPollingFlow] = useState(false);
  const [submittingManual, setSubmittingManual] = useState(false);

  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const pollGenRef = useRef(0);
  const busySessionRef = useRef<number | null>(null);
  const pollSessionRef = useRef<number | null>(null);
  const manualSessionRef = useRef<number | null>(null);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const onResolveRef = useRef(onResolve);
  onResolveRef.current = onResolve;
  const latestInitRef = useRef({
    configured: request.configured,
    requiredKeys: request.requiredKeys,
    defaultRedirectUri: resolvedDefaultRedirectUri,
  });
  latestInitRef.current = {
    configured: request.configured,
    requiredKeys: request.requiredKeys,
    defaultRedirectUri: resolvedDefaultRedirectUri,
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      pollGenRef.current += 1;
      busySessionRef.current = null;
      pollSessionRef.current = null;
      manualSessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    sessionRef.current += 1;
    pollGenRef.current += 1;
    busySessionRef.current = null;
    pollSessionRef.current = null;
    manualSessionRef.current = null;
    const initSnapshot = latestInitRef.current;
    setBusy(false);
    setPollingFlow(false);
    setSubmittingManual(false);
    setError(null);
    setNeedsPinPrompt(false);
    setPinDraft("");
    setShowManualToken(false);
    setManualToken("");
    setConfigured(initSnapshot.configured);
    setShowAppConfig(!initSnapshot.configured);
    setClientId("");
    setClientSecret("");
    setRedirectUri(initSnapshot.defaultRedirectUri);
    setActiveConnectorFlow(null);
    setManualCallbackUrl("");
    const init: Record<string, string> = {};
    for (const f of initSnapshot.requiredKeys) {
      init[f.key] = "";
    }
    setSecretFields(init);
  }, [client, request.id]);

  const submit = async (patch: Omit<ResolveInteractionInput, "interactionId">) => {
    const session = sessionRef.current;
    const reqId = request.id;
    if (
      busy ||
      submittingManual ||
      busySessionRef.current === session ||
      manualSessionRef.current === session
    ) {
      return;
    }
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    busySessionRef.current = session;
    pollGenRef.current += 1;
    if (pollSessionRef.current === session) pollSessionRef.current = null;
    setPollingFlow(false);
    if (patch.approved === false && activeConnectorFlow?.flowId && client) {
      void client.cancelConnectorOAuth(activeConnectorFlow.flowId).catch(() => {});
      setActiveConnectorFlow(null);
    }
    setBusy(true);
    setError(null);
    try {
      await onResolveRef.current({ interactionId: reqId, ...patch });
    } catch (err) {
      if (!isCurrentSession()) return;
      triggerHaptic("error");
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setError(err instanceof Error ? err.message : stringsRef.current.failedSubmitResponse);
    } finally {
      if (busySessionRef.current === session) busySessionRef.current = null;
      if (isCurrentSession()) setBusy(false);
    }
  };

  const resolveAdminPin = (overridePin?: string) =>
    (overridePin ?? pinDraft.trim()) || sessionAdminPin.trim() || undefined;

  const handleMcpOAuth = async (overridePin?: string) => {
    const serverId = request.serverId;
    const session = sessionRef.current;
    const reqId = request.id;
    if (
      !client ||
      !serverId ||
      busy ||
      pollingFlow ||
      busySessionRef.current === session ||
      pollSessionRef.current === session
    ) {
      return;
    }
    pollSessionRef.current = session;
    const myGen = ++pollGenRef.current;
    const isCurrentPoll = () =>
      mountedRef.current && sessionRef.current === session && pollGenRef.current === myGen;
    setPollingFlow(true);
    setError(null);
    setNeedsPinPrompt(false);
    try {
      const pin = resolveAdminPin(overridePin);
      await guardOAuth(async () => {
        const flow = await client.startMcpOAuth({ serverId }, pin);
        if (!isCurrentPoll()) return;
        await Linking.openURL(flow.authUrl);

        const deadline = Date.now() + 180_000;
        while (isCurrentPoll() && Date.now() < deadline) {
          await new Promise<void>((resolve) => setTimeout(() => resolve(), 1500));
          if (!isCurrentPoll()) return;
          const latest = await client.getMcpOAuthFlow(flow.flowId);
          if (!latest || !isCurrentPoll()) continue;
          if (latest.status === "completed") {
            await client.toggleMcpServer(serverId, true, pin).catch(() => null);
            if (!isCurrentPoll()) return;
            await onResolveRef.current({ interactionId: reqId, approved: true });
            return;
          }
          if (latest.status === "failed" || latest.status === "cancelled") {
            throw new Error(latest.error ?? stringsRef.current.mcpOAuthSignInFailed);
          }
        }
        if (isCurrentPoll()) {
          throw new Error(strings.mcpOAuthTimeout);
        }
      });
    } catch (err) {
      if (!isCurrentPoll()) return;
      triggerHaptic("error");
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setError(err instanceof Error ? err.message : stringsRef.current.failedSubmitResponse);
    } finally {
      if (pollSessionRef.current === session && pollGenRef.current === myGen) {
        pollSessionRef.current = null;
      }
      if (isCurrentPoll()) {
        setPollingFlow(false);
      }
    }
  };

  const handleConnectorOAuth = async (overridePin?: string) => {
    const session = sessionRef.current;
    const reqId = request.id;
    if (
      !client ||
      busy ||
      pollingFlow ||
      busySessionRef.current === session ||
      pollSessionRef.current === session
    ) {
      return;
    }
    const isGoogle = request.serviceKind === "google_workspace";
    const pin = resolveAdminPin(overridePin);
    pollSessionRef.current = session;
    const myGen = ++pollGenRef.current;
    const isCurrentPoll = () =>
      mountedRef.current && sessionRef.current === session && pollGenRef.current === myGen;
    setPollingFlow(true);
    setError(null);
    setNeedsPinPrompt(false);
    try {
      if (!configured || showAppConfig) {
        if (clientId.trim()) {
          const cfg = {
            clientId: clientId.trim(),
            clientSecret: clientSecret.trim() || undefined,
            redirectUri: redirectUri.trim() || undefined,
          };
          if (isGoogle) {
            await client.configureGoogleWorkspace(cfg, pin);
          } else {
            await client.configureLinkedIn(cfg, pin);
          }
          if (!isCurrentPoll()) return;
          setConfigured(true);
          setShowAppConfig(false);
          setClientSecret("");
        } else if (!configured) {
          throw new Error(stringsRef.current.enterClientIdFirst);
        }
      }

      await guardOAuth(async () => {
        if (!isCurrentPoll()) return;
        const flowInput = redirectUri.trim() ? { redirectUri: redirectUri.trim() } : undefined;
        const flow = isGoogle
          ? await client.startGoogleWorkspaceOAuth(flowInput, pin)
          : await client.startLinkedInOAuth(flowInput, pin);
        if (!isCurrentPoll()) return;
        setActiveConnectorFlow(flow);
        if (flow.authUrl) {
          await Linking.openURL(flow.authUrl);
        }

        const deadline = Date.now() + 180_000;
        while (isCurrentPoll() && Date.now() < deadline) {
          await new Promise<void>((resolve) => setTimeout(() => resolve(), 1500));
          if (!isCurrentPoll()) return;
          const latest = await client.getConnectorOAuthFlow(flow.flowId);
          if (!latest || !isCurrentPoll()) continue;
          setActiveConnectorFlow(latest);
          if (latest.status === "completed") {
            setActiveConnectorFlow(null);
            await onResolveRef.current({ interactionId: reqId, approved: true });
            return;
          }
          if (latest.status === "error" || latest.status === "cancelled") {
            throw new Error(latest.error ?? stringsRef.current.mcpOAuthSignInFailed);
          }
        }
        if (isCurrentPoll()) {
          throw new Error(strings.mcpOAuthTimeout);
        }
      });
    } catch (err) {
      if (!isCurrentPoll()) return;
      triggerHaptic("error");
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setError(err instanceof Error ? err.message : stringsRef.current.failedSubmitResponse);
    } finally {
      if (pollSessionRef.current === session && pollGenRef.current === myGen) {
        pollSessionRef.current = null;
      }
      if (isCurrentPoll()) {
        setPollingFlow(false);
      }
    }
  };

  const handleManualCallbackComplete = async () => {
    const session = sessionRef.current;
    const reqId = request.id;
    const flowId = activeConnectorFlow?.flowId;
    if (
      !client ||
      !flowId ||
      !manualCallbackUrl.trim() ||
      submittingManual ||
      busy ||
      manualSessionRef.current === session ||
      busySessionRef.current === session
    ) {
      return;
    }
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    manualSessionRef.current = session;
    setSubmittingManual(true);
    setError(null);
    try {
      const res = await client.completeConnectorOAuth(
        { flowId, callbackUrlOrCode: manualCallbackUrl.trim() },
        resolveAdminPin(),
      );
      if (!isCurrentSession()) return;
      if (res.status === "completed") {
        pollGenRef.current += 1;
        if (pollSessionRef.current === session) pollSessionRef.current = null;
        setPollingFlow(false);
        setActiveConnectorFlow(null);
        setManualCallbackUrl("");
        await onResolveRef.current({ interactionId: reqId, approved: true });
        return;
      }
      setError(res.error ?? "OAuth completion failed.");
    } catch (err) {
      if (!isCurrentSession()) return;
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setError(err instanceof Error ? err.message : stringsRef.current.failedSubmitResponse);
    } finally {
      if (manualSessionRef.current === session) manualSessionRef.current = null;
      if (isCurrentSession()) setSubmittingManual(false);
    }
  };

  if (request.serviceKind === "mcp_secrets") {
    const allFilled = request.requiredKeys.every((f) => (secretFields[f.key] ?? "").trim().length > 0);
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.connectCard]}>
          <Text style={styles.kicker}>{strings.connectServiceBadge}</Text>
          <Text style={styles.title}>{request.title}</Text>
          {request.serverName ? <Text style={styles.monoHint}>{request.serverName}</Text> : null}
          {request.description ? <Text style={styles.detail}>{request.description}</Text> : null}

          <View style={styles.stack}>
            {request.requiredKeys.map((field, idx) => (
              <View key={field.key} style={styles.subCard}>
                <Text style={styles.fieldLabel}>{field.label || field.key}</Text>
                <TextInput
                  value={secretFields[field.key] ?? ""}
                  onChangeText={(txt) => setSecretFields((prev) => ({ ...prev, [field.key]: txt }))}
                  secureTextEntry={field.secret}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType={idx === request.requiredKeys.length - 1 ? "done" : "next"}
                  onSubmitEditing={() => {
                    if (idx === request.requiredKeys.length - 1 && allFilled && !busy) {
                      void submit({ approved: true, answers: secretFields });
                    }
                  }}
                  placeholder={field.placeholder || `Enter ${field.key}...`}
                  placeholderTextColor={palette.textSubtle}
                  style={styles.input}
                />
              </View>
            ))}
          </View>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <View style={styles.actions}>
            <MotionPressable
              disabled={busy}
              haptic="light"
              onPress={() => void submit({ approved: false })}
              style={[styles.secondaryBtn, styles.flexAction, busy && styles.disabled]}
            >
              <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
            </MotionPressable>
            <MotionPressable
              disabled={busy || !allFilled}
              haptic="success"
              onPress={() => void submit({ approved: true, answers: secretFields })}
              style={[styles.emeraldBtn, styles.flexAction, (busy || !allFilled) && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>{strings.saveAndConnect}</Text>
            </MotionPressable>
          </View>
        </View>
      </MotionEntrance>
    );
  }

  return (
    <MotionEntrance offsetY={8}>
      <View style={[styles.card, styles.connectCard]}>
        <Text style={styles.kicker}>{strings.connectServiceBadge}</Text>
        <Text style={styles.title}>{request.title}</Text>
        {request.serverName ? <Text style={styles.monoHint}>{request.serverName}</Text> : null}
        {request.description ? <Text style={styles.detail}>{request.description}</Text> : null}
        {request.serverUrl ? <Text style={styles.monoBox}>{request.serverUrl}</Text> : null}

        {request.serviceKind !== "mcp_oauth" && showAppConfig ? (
          <View style={styles.subCard}>
            <TextInput
              value={clientId}
              onChangeText={setClientId}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="OAuth Client ID"
              placeholderTextColor={palette.textSubtle}
              style={styles.input}
            />
            <TextInput
              value={clientSecret}
              onChangeText={setClientSecret}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="OAuth Client Secret"
              placeholderTextColor={palette.textSubtle}
              style={styles.input}
            />
            <TextInput
              value={redirectUri}
              onChangeText={setRedirectUri}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Redirect URI"
              placeholderTextColor={palette.textSubtle}
              style={styles.input}
            />
          </View>
        ) : null}

        {request.serviceKind === "mcp_oauth" && showManualToken && request.allowManualToken ? (
          <View style={styles.subCard}>
            <Text style={styles.fieldLabel}>{strings.bearerTokenLabel}</Text>
            <TextInput
              value={manualToken}
              onChangeText={setManualToken}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (manualToken.trim() && !busy) {
                  void submit({ approved: true, secretValue: manualToken.trim() });
                }
              }}
              placeholder="Bearer ntn_... / api_key..."
              placeholderTextColor={palette.textSubtle}
              style={styles.input}
            />
            <MotionPressable
              disabled={busy || !manualToken.trim()}
              haptic="success"
              onPress={() => void submit({ approved: true, secretValue: manualToken.trim() })}
              style={[styles.emeraldBtn, (busy || !manualToken.trim()) && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>{strings.saveToken}</Text>
            </MotionPressable>
          </View>
        ) : null}

        {activeConnectorFlow?.status === "pending" ? (
          <View style={styles.subCard}>
            <Text style={styles.detail}>{strings.pasteCallbackPrompt}</Text>
            <TextInput
              value={manualCallbackUrl}
              onChangeText={setManualCallbackUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="https://.../oauth/callback?code=...&state=..."
              placeholderTextColor={palette.textSubtle}
              style={styles.input}
            />
            <MotionPressable
              disabled={submittingManual || !manualCallbackUrl.trim()}
              haptic="success"
              onPress={() => void handleManualCallbackComplete()}
              style={[styles.emeraldBtn, (submittingManual || !manualCallbackUrl.trim()) && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>{strings.completeOAuthBtn}</Text>
            </MotionPressable>
          </View>
        ) : null}

        {needsPinPrompt ? (
          <View style={styles.subCard}>
            <TextInput
              value={pinDraft}
              onChangeText={setPinDraft}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Admin PIN"
              placeholderTextColor={palette.textSubtle}
              style={styles.input}
            />
            <BiometricRemotePinButton
              disabled={busy || pollingFlow || submittingManual}
              onUnlocked={(unlockedPin) => {
                setSessionAdminPin(unlockedPin);
                setPinDraft(unlockedPin);
                setNeedsPinPrompt(false);
                setError(null);
              }}
            />
          </View>
        ) : null}

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <View style={styles.linkRow}>
          {request.serviceKind === "mcp_oauth" && request.allowManualToken ? (
            <MotionPressable onPress={() => setShowManualToken((v) => !v)}>
              <Text style={styles.linkText}>
                {showManualToken ? strings.hideManualToken : strings.orEnterTokenManually}
              </Text>
            </MotionPressable>
          ) : null}
          {request.serviceKind !== "mcp_oauth" ? (
            <MotionPressable onPress={() => setShowAppConfig((v) => !v)}>
              <Text style={styles.linkText}>
                {showAppConfig ? strings.hideOAuthConfig : strings.editOAuthAppConfig}
              </Text>
            </MotionPressable>
          ) : null}
        </View>

        <View style={styles.actions}>
          <MotionPressable
            disabled={busy || submittingManual}
            haptic="light"
            onPress={() => void submit({ approved: false })}
            style={[styles.secondaryBtn, styles.flexAction, (busy || submittingManual) && styles.disabled]}
          >
            <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
          </MotionPressable>
          <MotionPressable
            disabled={busy || pollingFlow || submittingManual}
            haptic="success"
            onPress={() =>
              void (request.serviceKind === "mcp_oauth" ? handleMcpOAuth() : handleConnectorOAuth())
            }
            style={[
              styles.primaryBtn,
              styles.flexAction,
              (busy || pollingFlow || submittingManual) && styles.disabled,
            ]}
          >
            <Text style={styles.primaryBtnText}>
              {pollingFlow || busy
                ? strings.waitingBrowserLogin
                : request.serviceKind !== "mcp_oauth" && (!configured || showAppConfig)
                  ? strings.saveAndSignIn
                  : strings.signInBrowserOAuth}
            </Text>
          </MotionPressable>
        </View>
      </View>
    </MotionEntrance>
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    card: {
      borderRadius: 12,
      padding: 12,
      gap: 8,
    },
    connectCard: {
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.sky,
    },
    kicker: {
      color: palette.sky,
      fontSize: 12,
      fontWeight: "600",
    },
    title: { color: palette.text, fontSize: 13, fontWeight: "700" },
    detail: { color: palette.textSecondary, fontSize: 12, lineHeight: 17 },
    monoHint: { color: palette.amber, fontSize: 11, fontWeight: "600" },
    monoBox: {
      color: isLight ? "#2C2E35" : "#D4D4D8",
      fontSize: 11,
      fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    },
    stack: { gap: 8 },
    subCard: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 12,
      padding: 10,
      gap: 6,
    },
    fieldLabel: { color: palette.text, fontSize: 12.5, fontWeight: "600" },
    input: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 10,
      color: palette.text,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 12.5,
    },
    errorText: { color: palette.danger, fontSize: 11.5, fontWeight: "600" },
    linkRow: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
    linkText: { color: palette.sky, fontSize: 11.5, fontWeight: "600" },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
    flexAction: { flex: 1, alignItems: "center" },
    emeraldBtn: {
      backgroundColor: palette.emerald,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      alignItems: "center",
    },
    emeraldBtnText: {
      color: isLight ? "#FFFFFF" : "#08090A",
      fontSize: 12,
      fontWeight: "700",
    },
    primaryBtn: {
      backgroundColor: palette.dockActiveBg,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      alignItems: "center",
    },
    primaryBtnText: { color: palette.dockActiveFg, fontSize: 12, fontWeight: "700" },
    secondaryBtn: {
      backgroundColor: isLight ? "#F1F2F5" : "#252730",
      borderWidth: 1,
      borderColor: palette.borderStrong,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      alignItems: "center",
    },
    secondaryBtnText: { color: palette.text, fontSize: 12, fontWeight: "600" },
    disabled: { opacity: 0.45 },
  });
}
