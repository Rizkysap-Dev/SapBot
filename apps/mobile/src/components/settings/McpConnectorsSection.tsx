import {
  type BitwardenConnectorStatus,
  type GitHubConnectorStatus,
  type GitHubDeviceFlowState,
  type GoogleWorkspaceConnectorStatus,
  isGitHubConnectorConnected,
  type LinkedInConnectorStatus,
  type McpServer,
  REMOTE_OAUTH_MCP_PRESETS,
} from "@sapbot/contracts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Linking, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
import { useI18n } from "../../i18n";
import type { SettingsStyles } from "../../styles/settingsStyles";
import type { HorizonPalette } from "../../theme";
import { useOptionalAppPinLock } from "../AppPinLockGate";
import { isAdminPinRequiredError } from "../agents/shared";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { MobileBrandIcon } from "../MobileBrandIcon";
import { MotionPressable } from "../MobileMotion";

interface RemoteMcpPreset {
  name: string;
  url: string;
  mode: "oauth" | "connector-sync";
}

const REMOTE_OAUTH_PRESETS: RemoteMcpPreset[] = REMOTE_OAUTH_MCP_PRESETS.filter((p) => Boolean(p.url)).map(
  (p) => ({
    name: p.name,
    url: p.url ?? "",
    mode: p.authMethod === "connector-sync" ? "connector-sync" : "oauth",
  }),
);

export function McpConnectorsSection({
  client,
  sessionAdminPin,
  palette,
  styles,
}: {
  client: SapBotMobileClient | null;
  sessionAdminPin: string | null;
  palette: HorizonPalette;
  styles: SettingsStyles;
}) {
  const { strings, t } = useI18n();
  const { setSessionAdminPin } = useHost();
  const [servers, setServers] = useState<McpServer[]>([]);
  const [ghStatus, setGhStatus] = useState<GitHubConnectorStatus | null>(null);
  const [bwStatus, setBwStatus] = useState<BitwardenConnectorStatus | null>(null);
  const [googleStatus, setGoogleStatus] = useState<GoogleWorkspaceConnectorStatus | null>(null);
  const [linkedinStatus, setLinkedinStatus] = useState<LinkedInConnectorStatus | null>(null);
  const [ghFlow, setGhFlow] = useState<GitHubDeviceFlowState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeOAuthFlowId, setActiveOAuthFlowId] = useState<{
    kind: "mcp" | "connector";
    flowId: string;
  } | null>(null);
  const [pinDraft, setPinDraft] = useState("");
  const [needsPinPrompt, setNeedsPinPrompt] = useState(false);
  const [googleShowConfig, setGoogleShowConfig] = useState(false);
  const [googleClientId, setGoogleClientId] = useState("");
  const [googleClientSecret, setGoogleClientSecret] = useState("");
  const [linkedinShowConfig, setLinkedinShowConfig] = useState(false);
  const [linkedinClientId, setLinkedinClientId] = useState("");
  const [linkedinClientSecret, setLinkedinClientSecret] = useState("");
  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const loadSeqRef = useRef(0);
  const oauthPollGenRef = useRef(0);
  const busySessionRef = useRef<number | null>(null);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const tRef = useRef(t);
  tRef.current = t;
  const pinLock = useOptionalAppPinLock();
  const guardOAuth = <T,>(fn: () => Promise<T>) =>
    pinLock ? pinLock.runWithExternalAuthGuard(fn, 180_000) : fn();
  const [notice, setNotice] = useState<string | null>(null);
  const [bwEmail, setBwEmail] = useState("");
  const [bwPassword, setBwPassword] = useState("");
  const [bwTwoFactorMethod, setBwTwoFactorMethod] = useState<"authenticator" | "email" | "yubikey">(
    "authenticator",
  );
  const [bwTwoFactorCode, setBwTwoFactorCode] = useState("");
  const [bwShowUnlock, setBwShowUnlock] = useState(false);

  const isCurrentSession = useCallback(
    (session: number) => mountedRef.current && hostSessionRef.current === session,
    [],
  );

  const acquireBusy = useCallback((session: number, id: string): boolean => {
    if (busySessionRef.current === session) return false;
    busySessionRef.current = session;
    setBusyId(id);
    return true;
  }, []);

  const releaseBusy = useCallback(
    (session: number) => {
      if (busySessionRef.current === session) {
        busySessionRef.current = null;
      }
      if (isCurrentSession(session)) {
        setBusyId(null);
      }
    },
    [isCurrentSession],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      loadSeqRef.current += 1;
      oauthPollGenRef.current += 1;
      busySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    loadSeqRef.current += 1;
    oauthPollGenRef.current += 1;
    busySessionRef.current = null;
    setServers([]);
    setGhStatus(null);
    setBwStatus(null);
    setGoogleStatus(null);
    setLinkedinStatus(null);
    setGhFlow(null);
    setBusyId(null);
    setActiveOAuthFlowId(null);
    setPinDraft("");
    setNeedsPinPrompt(false);
    setGoogleShowConfig(false);
    setGoogleClientId("");
    setGoogleClientSecret("");
    setLinkedinShowConfig(false);
    setLinkedinClientId("");
    setLinkedinClientSecret("");
    setNotice(null);
    setBwEmail("");
    setBwPassword("");
    setBwTwoFactorMethod("authenticator");
    setBwTwoFactorCode("");
    setBwShowUnlock(false);
  }, [client]);

  const loadData = useCallback(async () => {
    if (!client) return;
    const session = hostSessionRef.current;
    const seq = ++loadSeqRef.current;
    const [mcpRes, connRes] = await Promise.allSettled([
      client.listMcpServers(),
      client.getConnectorsStatus(),
    ]);
    if (!mountedRef.current || hostSessionRef.current !== session || loadSeqRef.current !== seq) {
      return;
    }
    if (mcpRes.status === "fulfilled") {
      setServers(mcpRes.value);
    }
    if (connRes.status === "fulfilled") {
      setGhStatus(connRes.value.github);
      setBwStatus(connRes.value.bitwarden);
      setGoogleStatus(connRes.value.googleWorkspace ?? null);
      setLinkedinStatus(connRes.value.linkedIn ?? connRes.value.linkedin ?? null);
    }
  }, [client]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") void loadData();
    });
    return () => sub.remove();
  }, [loadData]);

  useEffect(() => {
    if (!client || !ghFlow || ghFlow.status !== "pending") return;
    const session = hostSessionRef.current;
    let active = true;
    const timer = setInterval(() => {
      if (!active || !isCurrentSession(session)) return;
      void client
        .getGitHubDeviceFlow(ghFlow.flowId)
        .then(async (latest) => {
          if (!active || !latest || !isCurrentSession(session)) return;
          setGhFlow(latest);
          if (latest.status === "completed") {
            await loadData();
            if (!active || !isCurrentSession(session)) return;
            setNotice(stringsRef.current.mcpGitHubBrowserConnected);
          } else if (latest.status === "failed" || latest.status === "cancelled") {
            setNotice(latest.error ?? stringsRef.current.mcpGitHubOAuthCancelled);
          }
        })
        .catch(() => {});
    }, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, ghFlow, loadData, isCurrentSession]);

  if (!client) return null;

  const pin = pinDraft.trim() || sessionAdminPin || undefined;

  const handleActionError = (err: unknown, fallbackMsg: string, session: number) => {
    if (!isCurrentSession(session)) return;
    if (isAdminPinRequiredError(err)) {
      setNeedsPinPrompt(true);
    }
    setNotice(err instanceof Error ? err.message : fallbackMsg);
  };

  const handleCancelActiveOAuth = () => {
    const session = hostSessionRef.current;
    oauthPollGenRef.current += 1;
    const active = activeOAuthFlowId;
    setActiveOAuthFlowId(null);
    releaseBusy(session);
    if (active) {
      if (active.kind === "mcp") {
        void client.cancelMcpOAuth(active.flowId).catch(() => {});
      } else {
        void client.cancelConnectorOAuth(active.flowId).catch(() => {});
      }
    }
    setNotice(tRef.current("OAuth sign-in cancelled.", "Login OAuth dibatalkan."));
  };

  const runBrowserOAuthForServer = async (srv: McpServer, session: number) => {
    const myGen = ++oauthPollGenRef.current;
    try {
      await guardOAuth(async () => {
        const flow = await client.startMcpOAuth({ serverId: srv.id }, pin);
        if (!isCurrentSession(session) || oauthPollGenRef.current !== myGen) return;
        setActiveOAuthFlowId({ kind: "mcp", flowId: flow.flowId });
        setNotice(tRef.current("mcpOpeningOAuthBrowser", { name: srv.name }));
        await Linking.openURL(flow.authUrl);

        const deadline = Date.now() + 180_000;
        while (isCurrentSession(session) && oauthPollGenRef.current === myGen && Date.now() < deadline) {
          await new Promise<void>((resolve) => setTimeout(() => resolve(), 1500));
          if (!isCurrentSession(session) || oauthPollGenRef.current !== myGen) return;
          let latest = null;
          try {
            latest = await client.getMcpOAuthFlow(flow.flowId);
          } catch {
            continue;
          }
          if (!latest || !isCurrentSession(session) || oauthPollGenRef.current !== myGen) continue;
          if (latest.status === "completed") {
            await client.toggleMcpServer(srv.id, true, pin).catch(() => null);
            if (!isCurrentSession(session) || oauthPollGenRef.current !== myGen) return;
            await loadData();
            if (isCurrentSession(session) && oauthPollGenRef.current === myGen) {
              setNotice(tRef.current("mcpOAuthConnectedSuccess", { name: srv.name }));
            }
            return;
          }
          if (latest.status === "failed" || latest.status === "cancelled") {
            throw new Error(latest.error ?? stringsRef.current.mcpOAuthSignInFailed);
          }
        }
        if (isCurrentSession(session) && oauthPollGenRef.current === myGen) {
          throw new Error(stringsRef.current.mcpOAuthTimeout);
        }
      });
    } catch (err) {
      if (isCurrentSession(session) && oauthPollGenRef.current === myGen) {
        handleActionError(err, stringsRef.current.mcpOAuthSignInFailed, session);
      }
    } finally {
      if (isCurrentSession(session) && oauthPollGenRef.current === myGen) {
        setActiveOAuthFlowId(null);
      }
    }
  };

  const startBrowserOAuthForServer = async (srv: McpServer) => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, srv.id)) return;
    setNotice(null);
    try {
      await runBrowserOAuthForServer(srv, session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleProbeMcpServer = async (srv: McpServer) => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, `probe:${srv.id}`)) return;
    try {
      await client.probeMcpServer(srv.id).catch(() => {});
      if (!isCurrentSession(session)) return;
      await loadData();
    } finally {
      releaseBusy(session);
    }
  };

  const handleDeleteMcpServer = async (srv: McpServer) => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, `del:${srv.id}`)) return;
    setNotice(null);
    try {
      await client.deleteMcpServer(srv.id, pin);
      if (!isCurrentSession(session)) return;
      await loadData();
      if (!isCurrentSession(session)) return;
      setNotice(tRef.current("Removed MCP server {name}.", "Server MCP {name} dihapus.", { name: srv.name }));
    } catch (err) {
      handleActionError(err, stringsRef.current.mcpConnectFailed, session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleDisconnectMcpOAuth = async (srv: McpServer) => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, `disc:${srv.id}`)) return;
    setNotice(null);
    try {
      await client.disconnectMcpOAuth(srv.id, pin);
      if (!isCurrentSession(session)) return;
      await loadData();
      if (!isCurrentSession(session)) return;
      setNotice(
        tRef.current("Disconnected OAuth for {name}.", "OAuth untuk {name} diputus.", { name: srv.name }),
      );
    } catch (err) {
      handleActionError(err, stringsRef.current.mcpConnectFailed, session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleDisconnectGitHub = async () => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, "github-disc")) return;
    setNotice(null);
    try {
      const next = await client.disconnectGitHubConnector(pin);
      if (!isCurrentSession(session)) return;
      setGhStatus(next);
      setGhFlow(null);
      setNotice(tRef.current("GitHub connector disconnected.", "Konektor GitHub diputus."));
    } catch (err) {
      handleActionError(err, stringsRef.current.mcpConnectFailed, session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleDisconnectBitwarden = async () => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, "bitwarden-disc")) return;
    setNotice(null);
    try {
      const next = await client.disconnectBitwarden(pin);
      if (!isCurrentSession(session)) return;
      setBwStatus(next);
      setNotice(tRef.current("Bitwarden vault locked.", "Brankas Bitwarden dikunci."));
    } catch (err) {
      handleActionError(err, stringsRef.current.mcpConnectFailed, session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleDisconnectGoogleWorkspace = async () => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, "google-disc")) return;
    setNotice(null);
    try {
      const next = await client.disconnectGoogleWorkspace(false, pin);
      if (!isCurrentSession(session)) return;
      setGoogleStatus(next);
      setNotice(tRef.current("Google Workspace disconnected.", "Google Workspace diputuskan."));
    } catch (err) {
      handleActionError(err, tRef.current("Disconnect failed.", "Gagal memutuskan."), session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleDisconnectLinkedIn = async () => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, "linkedin-disc")) return;
    setNotice(null);
    try {
      const next = await client.disconnectLinkedIn(false, pin);
      if (!isCurrentSession(session)) return;
      setLinkedinStatus(next);
      setNotice(tRef.current("LinkedIn disconnected.", "LinkedIn diputuskan."));
    } catch (err) {
      handleActionError(err, tRef.current("Disconnect failed.", "Gagal memutuskan."), session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleExternalConnectorOAuth = async (kind: "google" | "linkedin") => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, kind)) return;
    const myGen = ++oauthPollGenRef.current;
    setNotice(null);
    try {
      if (kind === "google" && googleClientId.trim()) {
        const updated = await client.configureGoogleWorkspace(
          {
            clientId: googleClientId.trim(),
            clientSecret: googleClientSecret.trim() || undefined,
          },
          pin,
        );
        if (!isCurrentSession(session) || oauthPollGenRef.current !== myGen) return;
        setGoogleStatus(updated);
        setGoogleShowConfig(false);
        setGoogleClientSecret("");
      } else if (kind === "linkedin" && linkedinClientId.trim()) {
        const updated = await client.configureLinkedIn(
          {
            clientId: linkedinClientId.trim(),
            clientSecret: linkedinClientSecret.trim() || undefined,
          },
          pin,
        );
        if (!isCurrentSession(session) || oauthPollGenRef.current !== myGen) return;
        setLinkedinStatus(updated);
        setLinkedinShowConfig(false);
        setLinkedinClientSecret("");
      }
      await guardOAuth(async () => {
        if (!isCurrentSession(session) || oauthPollGenRef.current !== myGen) return;
        const flow =
          kind === "google"
            ? await client.startGoogleWorkspaceOAuth(undefined, pin)
            : await client.startLinkedInOAuth(undefined, pin);
        if (!isCurrentSession(session) || oauthPollGenRef.current !== myGen) return;
        setActiveOAuthFlowId({ kind: "connector", flowId: flow.flowId });
        if (flow.authUrl) {
          await Linking.openURL(flow.authUrl);
        }
        const deadline = Date.now() + 180_000;
        while (isCurrentSession(session) && oauthPollGenRef.current === myGen && Date.now() < deadline) {
          await new Promise<void>((resolve) => setTimeout(() => resolve(), 1500));
          if (!isCurrentSession(session) || oauthPollGenRef.current !== myGen) return;
          let latest = null;
          try {
            latest = await client.getConnectorOAuthFlow(flow.flowId);
          } catch {
            continue;
          }
          if (!latest || !isCurrentSession(session) || oauthPollGenRef.current !== myGen) continue;
          if (latest.status === "completed") {
            await loadData();
            if (isCurrentSession(session) && oauthPollGenRef.current === myGen) {
              setNotice(
                kind === "google"
                  ? tRef.current("Google Workspace connected.", "Google Workspace terhubung.")
                  : tRef.current("LinkedIn connected.", "LinkedIn terhubung."),
              );
            }
            return;
          }
          if (latest.status === "error" || latest.status === "cancelled") {
            throw new Error(latest.error ?? stringsRef.current.mcpOAuthSignInFailed);
          }
        }
        if (isCurrentSession(session) && oauthPollGenRef.current === myGen) {
          throw new Error(stringsRef.current.mcpOAuthTimeout);
        }
      });
    } catch (err) {
      if (isCurrentSession(session) && oauthPollGenRef.current === myGen) {
        handleActionError(err, stringsRef.current.mcpOAuthSignInFailed, session);
      }
    } finally {
      if (isCurrentSession(session) && oauthPollGenRef.current === myGen) {
        setActiveOAuthFlowId(null);
      }
      releaseBusy(session);
    }
  };

  const handlePresetTap = async (preset: RemoteMcpPreset) => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, preset.name)) return;
    setNotice(null);
    try {
      let target = servers.find((s) => s.name === preset.name) ?? null;
      if (preset.mode === "connector-sync") {
        if (!target) {
          target = await client.createMcpServer(
            {
              name: preset.name,
              transport: "http",
              command: null,
              args: [],
              env: {},
              url: preset.url,
              headers: {},
              enabled: true,
            },
            pin,
          );
        } else {
          await client.probeMcpServer(target.id);
        }
        if (!isCurrentSession(session)) return;
        await loadData();
        if (!isCurrentSession(session)) return;
        setNotice(tRef.current("mcpPresetSyncReady", { name: preset.name }));
        return;
      }

      if (!target) {
        target = await client.createMcpServer(
          {
            name: preset.name,
            transport: "http",
            command: null,
            args: [],
            env: {},
            url: preset.url,
            headers: {},
            enabled: false,
          },
          pin,
        );
      } else if (target.transport === "stdio") {
        const updated = await client.updateMcpServer(
          {
            id: target.id,
            transport: "http",
            command: null,
            args: [],
            env: {},
            url: preset.url,
            headers: {},
            enabled: false,
          },
          pin,
        );
        if (updated) target = updated;
      }
      if (!isCurrentSession(session)) return;
      setBusyId(target.id);
      await runBrowserOAuthForServer(target, session);
    } catch (err) {
      handleActionError(err, stringsRef.current.mcpConnectFailed, session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleGitHubBrowserLogin = async () => {
    const session = hostSessionRef.current;
    if (!acquireBusy(session, "github")) return;
    setNotice(null);
    try {
      await guardOAuth(async () => {
        const flow = await client.startGitHubDeviceFlow(pin);
        if (!isCurrentSession(session)) return;
        setGhFlow(flow);
        await Linking.openURL(flow.verificationUri);
      });
    } catch (err) {
      handleActionError(err, stringsRef.current.mcpGitHubStartFailed, session);
    } finally {
      releaseBusy(session);
    }
  };

  const handleBitwardenUnlock = async () => {
    const session = hostSessionRef.current;
    if (busySessionRef.current === session) return;
    if (!bwPassword) {
      setNotice(stringsRef.current.mcpBwEnterPasswordFirst);
      return;
    }
    if (!acquireBusy(session, "bitwarden")) return;
    setNotice(null);
    const password = bwPassword;
    const twoFactorCode = bwTwoFactorCode.trim();
    setBwPassword("");
    setBwTwoFactorCode("");
    try {
      const next = await client.unlockBitwarden(
        {
          email: bwEmail.trim() || undefined,
          password,
          ...(twoFactorCode
            ? {
                twoFactorMethod: bwTwoFactorMethod,
                twoFactorCode,
              }
            : {}),
        },
        pin,
      );
      if (!isCurrentSession(session)) return;
      setBwStatus(next);
      setBwShowUnlock(false);
      setNotice(tRef.current("mcpBwUnlockedCount", { count: next.itemCount }));
    } catch (err) {
      handleActionError(err, stringsRef.current.mcpConnectFailed, session);
    } finally {
      releaseBusy(session);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <Text style={styles.cardEyebrow}>
          {t("MCP & APP CONNECTORS (1-CLICK)", "MCP & KONEKTOR APLIKASI (1-KLIK)")}
        </Text>
        <MotionPressable haptic="light" onPress={() => void loadData()} style={styles.policyBadge}>
          <Text style={styles.policyBadgeText}>{t("Refresh", "Segarkan")}</Text>
        </MotionPressable>
      </View>

      {notice ? <Text style={styles.policyNotice}>{notice}</Text> : null}

      {activeOAuthFlowId ? (
        <View style={[styles.rowBetween, { gap: 8 }]}>
          <Text style={styles.muted}>{strings.waitingBrowserLogin}</Text>
          <MotionPressable haptic="light" onPress={handleCancelActiveOAuth} style={styles.pillBtn}>
            <Text style={[styles.pillBtnText, { color: palette.danger }]}>{strings.cancel}</Text>
          </MotionPressable>
        </View>
      ) : null}

      {needsPinPrompt ? (
        <View style={[styles.accountRow, { gap: 8 }]}>
          <Text style={styles.muted}>
            {t("Admin PIN required for connector changes:", "Admin PIN diperlukan untuk mengubah konektor:")}
          </Text>
          <TextInput
            value={pinDraft}
            onChangeText={(val) => {
              setPinDraft(val);
              if (val.trim()) setSessionAdminPin(val.trim());
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Admin PIN"
            placeholderTextColor={palette.textMuted}
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.borderStrong,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: palette.text,
              fontSize: 13,
            }}
          />
          <BiometricRemotePinButton
            disabled={busyId !== null}
            onUnlocked={(unlockedPin) => {
              setSessionAdminPin(unlockedPin);
              setPinDraft(unlockedPin);
              setNeedsPinPrompt(false);
              setNotice(null);
            }}
          />
        </View>
      ) : null}

      <View style={{ gap: 6 }}>
        <Text style={styles.muted}>
          {t(
            "Add & sign in directly via Browser (OAuth 2.1):",
            "Tambah & login langsung lewat Browser (OAuth 2.1):",
          )}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {REMOTE_OAUTH_PRESETS.filter((p) => !servers.some((s) => s.name === p.name)).map((preset) => (
            <MotionPressable
              key={preset.name}
              haptic="light"
              disabled={busyId !== null}
              onPress={() => void handlePresetTap(preset)}
              style={[
                styles.pillBtn,
                { flexDirection: "row", alignItems: "center", gap: 6 },
                busyId !== null && styles.disabled,
              ]}
            >
              <MobileBrandIcon name={preset.name} size={14} variant="glyph" tone="color" />
              <Text style={styles.pillBtnText}>
                {busyId === preset.name ? t("Preparing...", "Menyiapkan...") : `+ ${preset.name}`}
              </Text>
            </MotionPressable>
          ))}
        </View>
      </View>

      {servers.length > 0 ? (
        <View style={{ gap: 8 }}>
          {servers.map((srv) => {
            const preset = REMOTE_OAUTH_PRESETS.find((p) => p.name === srv.name);
            const canOAuth =
              (srv.transport === "http" &&
                Boolean(srv.url) &&
                srv.authMode !== "connector" &&
                !srv.oauthConnected) ||
              (srv.transport === "stdio" && preset?.mode === "oauth");
            return (
              <View key={srv.id} style={styles.accountRow}>
                <View style={styles.rowBetween}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                    <MobileBrandIcon name={srv.name} size={24} variant="badge" tone="color" />
                    <Text style={styles.accountEmail}>{srv.name}</Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "700",
                      color:
                        srv.status === "connected"
                          ? palette.emerald
                          : srv.status === "error"
                            ? palette.danger
                            : palette.textMuted,
                    }}
                  >
                    {srv.status === "connected"
                      ? t("Connected · {count} tools", "Terhubung · {count} alat", {
                          count: srv.tools.length,
                        })
                      : srv.oauthConnected
                        ? t("OAuth Active", "OAuth Aktif")
                        : t("Sign-in Needed", "Perlu Login")}
                  </Text>
                </View>
                {srv.lastError ? (
                  <Text style={[styles.muted, { color: palette.danger }]} numberOfLines={2}>
                    {srv.lastError}
                  </Text>
                ) : null}
                <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
                  {canOAuth && preset?.mode === "oauth" && srv.transport === "stdio" ? (
                    <MotionPressable
                      haptic="medium"
                      disabled={busyId !== null}
                      onPress={() => void handlePresetTap(preset)}
                      style={styles.pillBtn}
                    >
                      <Text style={[styles.pillBtnText, { color: palette.emerald }]}>
                        {busyId === preset.name
                          ? t("Opening...", "Membuka...")
                          : t("Upgrade Browser OAuth", "Upgrade Browser OAuth")}
                      </Text>
                    </MotionPressable>
                  ) : canOAuth ? (
                    <MotionPressable
                      haptic="medium"
                      disabled={busyId !== null}
                      onPress={() => void startBrowserOAuthForServer(srv)}
                      style={styles.pillBtn}
                    >
                      <Text style={[styles.pillBtnText, { color: palette.emerald }]}>
                        {busyId === srv.id ? strings.waitingBrowserLogin : strings.signInBrowserOAuth}
                      </Text>
                    </MotionPressable>
                  ) : null}
                  <MotionPressable
                    haptic="light"
                    disabled={busyId !== null}
                    onPress={() => void handleProbeMcpServer(srv)}
                    style={styles.pillBtn}
                  >
                    <Text style={styles.pillBtnText}>{t("Test", "Uji")}</Text>
                  </MotionPressable>
                  {srv.oauthConnected ? (
                    <MotionPressable
                      haptic="light"
                      disabled={busyId !== null}
                      onPress={() => void handleDisconnectMcpOAuth(srv)}
                      style={styles.pillBtn}
                    >
                      <Text style={styles.pillBtnText}>{t("Disconnect", "Putus")}</Text>
                    </MotionPressable>
                  ) : null}
                  <MotionPressable
                    haptic="light"
                    disabled={busyId !== null}
                    onPress={() => void handleDeleteMcpServer(srv)}
                    style={styles.pillBtn}
                  >
                    <Text style={[styles.pillBtnText, { color: palette.danger }]}>
                      {t("Delete", "Hapus")}
                    </Text>
                  </MotionPressable>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      <View style={styles.divider} />

      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kvTitle}>GitHub Connector</Text>
          <Text style={styles.muted}>
            {isGitHubConnectorConnected(ghStatus)
              ? t("Connected as @{login} ({repos} repos)", "Terhubung sebagai @{login} ({repos} repo)", {
                  login: ghStatus?.login ?? "github",
                  repos: ghStatus?.reposCount ?? 0,
                })
              : ghStatus?.error
                ? ghStatus.error
                : t(
                    "Not signed in — also automatically used by GitHub MCP",
                    "Belum login — otomatis dipakai juga oleh GitHub MCP",
                  )}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <MotionPressable
            haptic="medium"
            disabled={busyId !== null}
            onPress={() => void handleGitHubBrowserLogin()}
            style={styles.pillBtn}
          >
            <Text style={styles.pillBtnText}>
              {isGitHubConnectorConnected(ghStatus) || ghStatus?.patConfigured
                ? t("Re-authenticate", "Login Ulang")
                : t("Browser Login", "Login Browser")}
            </Text>
          </MotionPressable>
          {isGitHubConnectorConnected(ghStatus) || ghStatus?.patConfigured ? (
            <MotionPressable
              haptic="light"
              disabled={busyId !== null}
              onPress={() => void handleDisconnectGitHub()}
              style={styles.pillBtn}
            >
              <Text style={[styles.pillBtnText, { color: palette.danger }]}>{t("Disconnect", "Putus")}</Text>
            </MotionPressable>
          ) : null}
        </View>
      </View>

      {ghFlow && ghFlow.status === "pending" && ghFlow.userCode ? (
        <View style={styles.accountRow}>
          <Text style={styles.accountEmail} selectable>
            {t("GitHub Code: {code}", "Kode GitHub: {code}", { code: ghFlow.userCode })}
          </Text>
          <Text style={styles.muted}>
            {t(
              "Long-press code to copy, then paste in GitHub browser.",
              "Tekan tahan kode untuk menyalin, lalu tempel di GitHub browser.",
            )}
          </Text>
        </View>
      ) : null}

      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kvTitle}>Bitwarden Vault</Text>
          <Text style={styles.muted}>
            {bwStatus?.unlocked
              ? t("Unlocked ({count} login(s))", "Terbuka ({count} login)", { count: bwStatus.itemCount })
              : bwStatus?.cliAvailable
                ? t(
                    "Locked — unlock directly with email & password",
                    "Terkunci — buka langsung pakai email & password",
                  )
                : t("bw CLI not installed on host", "bw CLI belum terpasang di host")}
          </Text>
        </View>
        {bwStatus?.cliAvailable ? (
          <View style={{ flexDirection: "row", gap: 6 }}>
            <MotionPressable
              haptic="light"
              onPress={() => setBwShowUnlock((prev) => !prev)}
              style={styles.pillBtn}
            >
              <Text style={styles.pillBtnText}>
                {bwShowUnlock ? strings.close : t("Unlock Vault", "Buka Vault")}
              </Text>
            </MotionPressable>
            {bwStatus.unlocked ? (
              <MotionPressable
                haptic="light"
                disabled={busyId !== null}
                onPress={() => void handleDisconnectBitwarden()}
                style={styles.pillBtn}
              >
                <Text style={[styles.pillBtnText, { color: palette.danger }]}>{t("Lock", "Kunci")}</Text>
              </MotionPressable>
            ) : null}
          </View>
        ) : null}
      </View>

      {bwShowUnlock ? (
        <View style={{ gap: 8 }}>
          <TextInput
            value={bwEmail}
            onChangeText={setBwEmail}
            placeholder={t("Bitwarden Email", "Email Bitwarden")}
            placeholderTextColor={palette.textMuted}
            autoCapitalize="none"
            keyboardType="email-address"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.borderStrong,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: palette.text,
              fontSize: 13,
            }}
          />
          <TextInput
            value={bwPassword}
            onChangeText={setBwPassword}
            placeholder="Master Password"
            placeholderTextColor={palette.textMuted}
            secureTextEntry
            returnKeyType="next"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.borderStrong,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: palette.text,
              fontSize: 13,
            }}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(
              [
                { id: "authenticator", label: t("2FA: TOTP", "2FA: TOTP") },
                { id: "email", label: t("2FA: Email", "2FA: Email") },
                { id: "yubikey", label: "2FA: YubiKey" },
              ] as const
            ).map((opt) => (
              <MotionPressable
                key={opt.id}
                haptic="selection"
                onPress={() => setBwTwoFactorMethod(opt.id)}
                style={[styles.agentChip, bwTwoFactorMethod === opt.id && styles.agentChipActive]}
              >
                <Text
                  style={[styles.agentChipText, bwTwoFactorMethod === opt.id && styles.agentChipTextActive]}
                >
                  {opt.label}
                </Text>
              </MotionPressable>
            ))}
          </View>
          <TextInput
            value={bwTwoFactorCode}
            onChangeText={setBwTwoFactorCode}
            placeholder={t("2FA Code (if enabled)", "Kode 2FA (jika aktif)")}
            placeholderTextColor={palette.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => {
              if (busyId !== "bitwarden") void handleBitwardenUnlock();
            }}
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.borderStrong,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: palette.text,
              fontSize: 13,
            }}
          />
          <MotionPressable
            haptic="medium"
            disabled={busyId === "bitwarden"}
            onPress={() => void handleBitwardenUnlock()}
            style={styles.pillBtn}
          >
            <Text style={styles.pillBtnText}>
              {busyId === "bitwarden"
                ? t("Unlocking...", "Membuka...")
                : t("Sign In & Unlock Bitwarden", "Login & Buka Bitwarden")}
            </Text>
          </MotionPressable>
        </View>
      ) : null}

      <View style={styles.divider} />

      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kvTitle}>Google Workspace</Text>
          <Text style={styles.muted}>
            {googleStatus?.connected
              ? t("Connected ({email})", "Terhubung ({email})", {
                  email: googleStatus.accountEmail ?? "Google",
                })
              : googleStatus?.error
                ? googleStatus.error
                : t("Connect Gmail, Drive, Calendar & Docs", "Hubungkan Gmail, Drive, Kalender & Docs")}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <MotionPressable
            haptic="light"
            onPress={() => setGoogleShowConfig((v) => !v)}
            style={styles.pillBtn}
          >
            <Text style={styles.pillBtnText}>{googleShowConfig ? strings.close : t("Config", "Atur")}</Text>
          </MotionPressable>
          <MotionPressable
            haptic="medium"
            disabled={busyId !== null}
            onPress={() => void handleExternalConnectorOAuth("google")}
            style={styles.pillBtn}
          >
            <Text style={styles.pillBtnText}>
              {googleStatus?.connected || googleStatus?.reconnectRequired
                ? t("Reconnect", "Hubung Ulang")
                : t("Sign In", "Login")}
            </Text>
          </MotionPressable>
          {googleStatus?.connected ? (
            <MotionPressable
              haptic="medium"
              disabled={busyId !== null}
              onPress={() => void handleDisconnectGoogleWorkspace()}
              style={styles.pillBtn}
            >
              <Text style={styles.pillBtnText}>{t("Disconnect", "Putus")}</Text>
            </MotionPressable>
          ) : null}
        </View>
      </View>

      {googleStatus?.defaultRedirectUri ? (
        <Text style={[styles.muted, { fontSize: 11 }]} selectable>
          {t("Redirect URI:", "URI Pengalihan:")} {googleStatus.defaultRedirectUri}
        </Text>
      ) : null}

      {googleShowConfig ? (
        <View style={{ gap: 8 }}>
          <TextInput
            value={googleClientId}
            onChangeText={setGoogleClientId}
            placeholder="Google OAuth Client ID"
            placeholderTextColor={palette.textMuted}
            autoCapitalize="none"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.borderStrong,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: palette.text,
              fontSize: 13,
            }}
          />
          <TextInput
            value={googleClientSecret}
            onChangeText={setGoogleClientSecret}
            placeholder="Google OAuth Client Secret"
            placeholderTextColor={palette.textMuted}
            secureTextEntry
            autoCapitalize="none"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.borderStrong,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: palette.text,
              fontSize: 13,
            }}
          />
          <MotionPressable
            haptic="medium"
            disabled={busyId !== null}
            onPress={() => {
              const session = hostSessionRef.current;
              if (!acquireBusy(session, "google-save")) return;
              if (!googleClientId.trim()) {
                setNotice(
                  tRef.current(
                    "Enter the Google Client ID to save configuration.",
                    "Masukkan Google Client ID untuk menyimpan konfigurasi.",
                  ),
                );
                releaseBusy(session);
                return;
              }
              void client
                .configureGoogleWorkspace(
                  {
                    clientId: googleClientId.trim(),
                    ...(googleClientSecret.trim() ? { clientSecret: googleClientSecret.trim() } : {}),
                  },
                  pin,
                )
                .then((updated) => {
                  if (!isCurrentSession(session)) return;
                  setGoogleStatus(updated);
                  setGoogleClientSecret("");
                  setNotice(
                    tRef.current("Google Workspace config saved.", "Konfigurasi Google Workspace disimpan."),
                  );
                })
                .catch((err) =>
                  handleActionError(err, tRef.current("Save failed.", "Gagal menyimpan."), session),
                )
                .finally(() => releaseBusy(session));
            }}
            style={styles.pillBtn}
          >
            <Text style={styles.pillBtnText}>{t("Save Config", "Simpan Konfigurasi")}</Text>
          </MotionPressable>
        </View>
      ) : null}

      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kvTitle}>LinkedIn</Text>
          <Text style={styles.muted}>
            {linkedinStatus?.connected
              ? t("Connected ({name})", "Terhubung ({name})", {
                  name: linkedinStatus.displayName ?? linkedinStatus.email ?? "LinkedIn",
                })
              : linkedinStatus?.error
                ? linkedinStatus.error
                : t("Connect profile & posting", "Hubungkan profil & posting")}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <MotionPressable
            haptic="light"
            onPress={() => setLinkedinShowConfig((v) => !v)}
            style={styles.pillBtn}
          >
            <Text style={styles.pillBtnText}>{linkedinShowConfig ? strings.close : t("Config", "Atur")}</Text>
          </MotionPressable>
          <MotionPressable
            haptic="medium"
            disabled={busyId !== null}
            onPress={() => void handleExternalConnectorOAuth("linkedin")}
            style={styles.pillBtn}
          >
            <Text style={styles.pillBtnText}>
              {linkedinStatus?.connected || linkedinStatus?.reconnectRequired
                ? t("Reconnect", "Hubung Ulang")
                : t("Sign In", "Login")}
            </Text>
          </MotionPressable>
          {linkedinStatus?.connected ? (
            <MotionPressable
              haptic="medium"
              disabled={busyId !== null}
              onPress={() => void handleDisconnectLinkedIn()}
              style={styles.pillBtn}
            >
              <Text style={styles.pillBtnText}>{t("Disconnect", "Putus")}</Text>
            </MotionPressable>
          ) : null}
        </View>
      </View>

      {linkedinStatus?.defaultRedirectUri ? (
        <Text style={[styles.muted, { fontSize: 11 }]} selectable>
          {t("Redirect URI:", "URI Pengalihan:")} {linkedinStatus.defaultRedirectUri}
        </Text>
      ) : null}

      {linkedinShowConfig ? (
        <View style={{ gap: 8 }}>
          <TextInput
            value={linkedinClientId}
            onChangeText={setLinkedinClientId}
            placeholder="LinkedIn Client ID"
            placeholderTextColor={palette.textMuted}
            autoCapitalize="none"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.borderStrong,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: palette.text,
              fontSize: 13,
            }}
          />
          <TextInput
            value={linkedinClientSecret}
            onChangeText={setLinkedinClientSecret}
            placeholder="LinkedIn Client Secret"
            placeholderTextColor={palette.textMuted}
            secureTextEntry
            autoCapitalize="none"
            style={{
              backgroundColor: palette.surface,
              borderColor: palette.borderStrong,
              borderWidth: 1,
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              color: palette.text,
              fontSize: 13,
            }}
          />
          <MotionPressable
            haptic="medium"
            disabled={busyId !== null}
            onPress={() => {
              const session = hostSessionRef.current;
              if (!acquireBusy(session, "linkedin-save")) return;
              if (!linkedinClientId.trim()) {
                setNotice(
                  tRef.current(
                    "Enter the LinkedIn Client ID to save configuration.",
                    "Masukkan LinkedIn Client ID untuk menyimpan konfigurasi.",
                  ),
                );
                releaseBusy(session);
                return;
              }
              void client
                .configureLinkedIn(
                  {
                    clientId: linkedinClientId.trim(),
                    ...(linkedinClientSecret.trim() ? { clientSecret: linkedinClientSecret.trim() } : {}),
                  },
                  pin,
                )
                .then((updated) => {
                  if (!isCurrentSession(session)) return;
                  setLinkedinStatus(updated);
                  setLinkedinClientSecret("");
                  setNotice(tRef.current("LinkedIn config saved.", "Konfigurasi LinkedIn disimpan."));
                })
                .catch((err) =>
                  handleActionError(err, tRef.current("Save failed.", "Gagal menyimpan."), session),
                )
                .finally(() => releaseBusy(session));
            }}
            style={styles.pillBtn}
          >
            <Text style={styles.pillBtnText}>{t("Save Config", "Simpan Konfigurasi")}</Text>
          </MotionPressable>
        </View>
      ) : null}
    </View>
  );
}
