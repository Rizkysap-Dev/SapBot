import {
  type BitwardenConnectorStatus,
  type GitHubConnectorStatus,
  type GitHubDeviceFlowState,
  type GoogleWorkspaceConnectorStatus,
  type LinkedInConnectorStatus,
  type McpServer,
  REMOTE_OAUTH_MCP_PRESETS,
} from "@sapbot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Text, TextInput, View } from "react-native";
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
  const oauthPollGenRef = useRef(0);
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

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      oauthPollGenRef.current += 1;
    };
  }, []);

  const loadData = useCallback(async () => {
    if (!client) return;
    const [mcpRes, connRes] = await Promise.allSettled([
      client.listMcpServers(),
      client.getConnectorsStatus(),
    ]);
    if (!mountedRef.current) return;
    if (mcpRes.status === "fulfilled") {
      setServers(mcpRes.value);
    }
    if (connRes.status === "fulfilled") {
      setGhStatus(connRes.value.github);
      setBwStatus(connRes.value.bitwarden);
      if (connRes.value.googleWorkspace) setGoogleStatus(connRes.value.googleWorkspace);
      const nextLinkedIn = connRes.value.linkedIn ?? connRes.value.linkedin;
      if (nextLinkedIn) setLinkedinStatus(nextLinkedIn);
    }
  }, [client]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!client || !ghFlow || ghFlow.status !== "pending") return;
    let active = true;
    const timer = setInterval(() => {
      void client
        .getGitHubDeviceFlow(ghFlow.flowId)
        .then(async (latest) => {
          if (!active || !latest) return;
          setGhFlow(latest);
          if (latest.status === "completed") {
            await loadData();
            setNotice(strings.mcpGitHubBrowserConnected);
          } else if (latest.status === "failed" || latest.status === "cancelled") {
            setNotice(latest.error ?? strings.mcpGitHubOAuthCancelled);
          }
        })
        .catch(() => {});
    }, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, ghFlow, loadData]);

  if (!client) return null;

  const pin = pinDraft.trim() || sessionAdminPin || undefined;

  const handleActionError = (err: unknown, fallbackMsg: string) => {
    if (isAdminPinRequiredError(err)) {
      setNeedsPinPrompt(true);
    }
    if (mountedRef.current) {
      setNotice(err instanceof Error ? err.message : fallbackMsg);
    }
  };

  const handleCancelActiveOAuth = () => {
    oauthPollGenRef.current += 1;
    const active = activeOAuthFlowId;
    setActiveOAuthFlowId(null);
    setBusyId(null);
    if (active) {
      if (active.kind === "mcp") {
        void client.cancelMcpOAuth(active.flowId).catch(() => {});
      } else {
        void client.cancelConnectorOAuth(active.flowId).catch(() => {});
      }
    }
    setNotice(t("OAuth sign-in cancelled.", "Login OAuth dibatalkan."));
  };

  const startBrowserOAuthForServer = async (srv: McpServer) => {
    const myGen = ++oauthPollGenRef.current;
    setBusyId(srv.id);
    setNotice(null);
    try {
      await guardOAuth(async () => {
        const flow = await client.startMcpOAuth({ serverId: srv.id }, pin);
        if (!mountedRef.current || oauthPollGenRef.current !== myGen) return;
        setActiveOAuthFlowId({ kind: "mcp", flowId: flow.flowId });
        setNotice(t("mcpOpeningOAuthBrowser", { name: srv.name }));
        await Linking.openURL(flow.authUrl);

        const deadline = Date.now() + 180_000;
        while (mountedRef.current && oauthPollGenRef.current === myGen && Date.now() < deadline) {
          await new Promise<void>((resolve) => setTimeout(() => resolve(), 1500));
          if (!mountedRef.current || oauthPollGenRef.current !== myGen) return;
          const latest = await client.getMcpOAuthFlow(flow.flowId);
          if (!latest || oauthPollGenRef.current !== myGen) continue;
          if (latest.status === "completed") {
            await client.toggleMcpServer(srv.id, true, pin).catch(() => null);
            await loadData();
            if (mountedRef.current) {
              setNotice(t("mcpOAuthConnectedSuccess", { name: srv.name }));
            }
            return;
          }
          if (latest.status === "failed" || latest.status === "cancelled") {
            throw new Error(latest.error ?? strings.mcpOAuthSignInFailed);
          }
        }
        if (mountedRef.current && oauthPollGenRef.current === myGen) {
          throw new Error(strings.mcpOAuthTimeout);
        }
      });
    } catch (err) {
      if (oauthPollGenRef.current === myGen) {
        handleActionError(err, strings.mcpOAuthSignInFailed);
      }
    } finally {
      if (mountedRef.current && oauthPollGenRef.current === myGen) {
        setActiveOAuthFlowId(null);
        setBusyId(null);
      }
    }
  };

  const handleDeleteMcpServer = async (srv: McpServer) => {
    setBusyId(`del:${srv.id}`);
    setNotice(null);
    try {
      await client.deleteMcpServer(srv.id, pin);
      await loadData();
      setNotice(t("Removed MCP server {name}.", "Server MCP {name} dihapus.", { name: srv.name }));
    } catch (err) {
      handleActionError(err, strings.mcpConnectFailed);
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleDisconnectMcpOAuth = async (srv: McpServer) => {
    setBusyId(`disc:${srv.id}`);
    setNotice(null);
    try {
      await client.disconnectMcpOAuth(srv.id, pin);
      await loadData();
      setNotice(t("Disconnected OAuth for {name}.", "OAuth untuk {name} diputus.", { name: srv.name }));
    } catch (err) {
      handleActionError(err, strings.mcpConnectFailed);
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleDisconnectGitHub = async () => {
    setBusyId("github-disc");
    setNotice(null);
    try {
      const next = await client.disconnectGitHubConnector(pin);
      setGhStatus(next);
      setGhFlow(null);
      setNotice(t("GitHub connector disconnected.", "Konektor GitHub diputus."));
    } catch (err) {
      handleActionError(err, strings.mcpConnectFailed);
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleDisconnectBitwarden = async () => {
    setBusyId("bitwarden-disc");
    setNotice(null);
    try {
      const next = await client.disconnectBitwarden(pin);
      setBwStatus(next);
      setNotice(t("Bitwarden vault locked.", "Brankas Bitwarden dikunci."));
    } catch (err) {
      handleActionError(err, strings.mcpConnectFailed);
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleExternalConnectorOAuth = async (kind: "google" | "linkedin") => {
    const myGen = ++oauthPollGenRef.current;
    setBusyId(kind);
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
        setLinkedinStatus(updated);
        setLinkedinShowConfig(false);
        setLinkedinClientSecret("");
      }
      await guardOAuth(async () => {
        const flow =
          kind === "google"
            ? await client.startGoogleWorkspaceOAuth(undefined, pin)
            : await client.startLinkedInOAuth(undefined, pin);
        if (!mountedRef.current || oauthPollGenRef.current !== myGen) return;
        setActiveOAuthFlowId({ kind: "connector", flowId: flow.flowId });
        if (flow.authUrl) {
          await Linking.openURL(flow.authUrl);
        }
        const deadline = Date.now() + 180_000;
        while (mountedRef.current && oauthPollGenRef.current === myGen && Date.now() < deadline) {
          await new Promise<void>((resolve) => setTimeout(() => resolve(), 1500));
          if (!mountedRef.current || oauthPollGenRef.current !== myGen) return;
          const latest = await client.getConnectorOAuthFlow(flow.flowId);
          if (!latest || oauthPollGenRef.current !== myGen) continue;
          if (latest.status === "completed") {
            await loadData();
            if (mountedRef.current) {
              setNotice(
                kind === "google"
                  ? t("Google Workspace connected.", "Google Workspace terhubung.")
                  : t("LinkedIn connected.", "LinkedIn terhubung."),
              );
            }
            return;
          }
          if (latest.status === "error" || latest.status === "cancelled") {
            throw new Error(latest.error ?? strings.mcpOAuthSignInFailed);
          }
        }
        if (mountedRef.current && oauthPollGenRef.current === myGen) {
          throw new Error(strings.mcpOAuthTimeout);
        }
      });
    } catch (err) {
      if (oauthPollGenRef.current === myGen) {
        handleActionError(err, strings.mcpOAuthSignInFailed);
      }
    } finally {
      if (mountedRef.current && oauthPollGenRef.current === myGen) {
        setActiveOAuthFlowId(null);
        setBusyId(null);
      }
    }
  };

  const handlePresetTap = async (preset: RemoteMcpPreset) => {
    setBusyId(preset.name);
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
        await loadData();
        setNotice(t("mcpPresetSyncReady", { name: preset.name }));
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
      await startBrowserOAuthForServer(target);
    } catch (err) {
      handleActionError(err, strings.mcpConnectFailed);
      setBusyId(null);
    }
  };

  const handleGitHubBrowserLogin = async () => {
    setBusyId("github");
    setNotice(null);
    try {
      await guardOAuth(async () => {
        const flow = await client.startGitHubDeviceFlow(pin);
        setGhFlow(flow);
        await Linking.openURL(flow.verificationUri);
      });
    } catch (err) {
      handleActionError(err, strings.mcpGitHubStartFailed);
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleBitwardenUnlock = async () => {
    if (!bwPassword) {
      setNotice(strings.mcpBwEnterPasswordFirst);
      return;
    }
    setBusyId("bitwarden");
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
      setBwStatus(next);
      setBwShowUnlock(false);
      setNotice(t("mcpBwUnlockedCount", { count: next.itemCount }));
    } catch (err) {
      handleActionError(err, strings.mcpConnectFailed);
    } finally {
      if (mountedRef.current) setBusyId(null);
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
                    onPress={async () => {
                      await client.probeMcpServer(srv.id).catch(() => {});
                      await loadData();
                    }}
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
            {ghStatus?.ghAuthenticated || ghStatus?.patConfigured
              ? t("Connected as @{login} ({repos} repos)", "Terhubung sebagai @{login} ({repos} repo)", {
                  login: ghStatus.login ?? "github",
                  repos: ghStatus.reposCount,
                })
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
              {ghStatus?.ghAuthenticated
                ? t("Re-authenticate", "Login Ulang")
                : t("Browser Login", "Login Browser")}
            </Text>
          </MotionPressable>
          {ghStatus?.ghAuthenticated || ghStatus?.patConfigured ? (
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
              {googleStatus?.connected ? t("Reconnect", "Hubung Ulang") : t("Sign In", "Login")}
            </Text>
          </MotionPressable>
          {googleStatus?.connected ? (
            <MotionPressable
              haptic="medium"
              disabled={busyId !== null}
              onPress={() => {
                if (!client) return;
                setBusyId("google");
                void client
                  .disconnectGoogleWorkspace(false, pin)
                  .then((next) => {
                    setGoogleStatus(next);
                    setNotice(t("Google Workspace disconnected.", "Google Workspace diputuskan."));
                  })
                  .catch((err) => handleActionError(err, t("Disconnect failed.", "Gagal memutuskan.")))
                  .finally(() => setBusyId(null));
              }}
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
              {linkedinStatus?.connected ? t("Reconnect", "Hubung Ulang") : t("Sign In", "Login")}
            </Text>
          </MotionPressable>
          {linkedinStatus?.connected ? (
            <MotionPressable
              haptic="medium"
              disabled={busyId !== null}
              onPress={() => {
                if (!client) return;
                setBusyId("linkedin");
                void client
                  .disconnectLinkedIn(false, pin)
                  .then((next) => {
                    setLinkedinStatus(next);
                    setNotice(t("LinkedIn disconnected.", "LinkedIn diputuskan."));
                  })
                  .catch((err) => handleActionError(err, t("Disconnect failed.", "Gagal memutuskan.")))
                  .finally(() => setBusyId(null));
              }}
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
        </View>
      ) : null}
    </View>
  );
}
