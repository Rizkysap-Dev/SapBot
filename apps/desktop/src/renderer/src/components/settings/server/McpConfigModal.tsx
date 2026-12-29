import {
  type GitHubConnectorStatus,
  isGitHubConnectorConnected,
  MCP_SECRET_MASK,
  type McpServer,
} from "@sapbot/contracts";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  X,
} from "lucide-react";
import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import type { MarketplaceAppEntry } from "../../../data/marketplace-catalog";
import { useI18n } from "../../../i18n";
import { runMcpBrowserOAuthFlow } from "../../../utils/mcp-oauth-browser";
import { BrandIcon } from "../../BrandIcon.js";
import { K3Checkbox } from "../../K3Primitives.js";
import { MotionDialog } from "../../MotionPrimitives.js";
import {
  formatArgsString,
  McpKeyValueEditor,
  type McpKeyValuePair,
  mcpPairsToRecord,
  parseArgsString,
  recordToMcpPairs,
} from "./McpKeyValueEditor.js";

export interface McpConfigModalProps {
  open: boolean;
  appEntry?: MarketplaceAppEntry | null;
  existingServer?: McpServer | null;
  isRemoteLinux?: boolean;
  onClose: () => void;
  onSaved: (server: McpServer) => Promise<void> | void;
  onNotify: (msg: string) => void;
}

export function McpConfigModal({
  open,
  appEntry,
  existingServer,
  isRemoteLinux = false,
  onClose,
  onSaved,
  onNotify,
}: McpConfigModalProps): React.JSX.Element | null {
  const { language, t } = useI18n();
  const uid = useId();
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<"stdio" | "http">("stdio");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [envPairs, setEnvPairs] = useState<McpKeyValuePair[]>([]);
  const [headerPairs, setHeaderPairs] = useState<McpKeyValuePair[]>([]);
  const [reqEnvValues, setReqEnvValues] = useState<Record<string, string>>({});
  const [reqHeaderValues, setReqHeaderValues] = useState<Record<string, string>>({});
  const [reqArgValues, setReqArgValues] = useState<string[]>([]);
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthStatusMsg, setOauthStatusMsg] = useState<string | null>(null);
  const [ghStatus, setGhStatus] = useState<GitHubConnectorStatus | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [maskedEnvKeys, setMaskedEnvKeys] = useState<Record<string, boolean>>({});
  const [maskedHeaderKeys, setMaskedHeaderKeys] = useState<Record<string, boolean>>({});
  const oauthAbortRef = useRef<AbortController | null>(null);
  const draftServerRef = useRef<McpServer | null>(null);

  useEffect(() => {
    if (!open) {
      oauthAbortRef.current?.abort();
      oauthAbortRef.current = null;
      draftServerRef.current = null;
      return;
    }
    draftServerRef.current = existingServer ?? null;
    setErrorText(existingServer?.lastError ?? null);
    setRevealedKeys({});
    setMaskedEnvKeys({});
    setMaskedHeaderKeys({});
    setSaving(false);
    setOauthBusy(false);
    setOauthStatusMsg(null);
    if (appEntry?.authMethod === "connector-sync" || existingServer?.authMode === "connector") {
      void window.sapbot
        .getGitHubConnectorStatus()
        .then(setGhStatus)
        .catch(() => setGhStatus(null));
    } else {
      setGhStatus(null);
    }

    if (appEntry) {
      setName(existingServer?.name ?? appEntry.name);
      setTransport(existingServer?.transport ?? appEntry.transport);
      setCommand(existingServer?.command ?? appEntry.command);
      setUrl(existingServer?.url ?? appEntry.url ?? "");
      setEnabled(existingServer?.enabled ?? true);

      const reqEnvKeys = new Set((appEntry.requiredEnv ?? []).map((item) => item.key));
      const reqHeaderKeys = new Set((appEntry.requiredHeaders ?? []).map((item) => item.key));

      const nextReqEnv: Record<string, string> = {};
      for (const req of appEntry.requiredEnv ?? []) {
        nextReqEnv[req.key] = existingServer?.env?.[req.key] ?? "";
      }
      setReqEnvValues(nextReqEnv);

      const nextReqHeaders: Record<string, string> = {};
      for (const req of appEntry.requiredHeaders ?? []) {
        nextReqHeaders[req.key] = existingServer?.headers?.[req.key] ?? "";
      }
      setReqHeaderValues(nextReqHeaders);

      const extraEnv = Object.fromEntries(
        Object.entries(existingServer?.env ?? {}).filter(([k]) => !reqEnvKeys.has(k)),
      );
      const extraHeaders = Object.fromEntries(
        Object.entries(existingServer?.headers ?? {}).filter(([k]) => !reqHeaderKeys.has(k)),
      );
      setEnvPairs(recordToMcpPairs(extraEnv));
      setHeaderPairs(recordToMcpPairs(extraHeaders));

      const reqArgs = appEntry.requiredArgs ?? [];
      const baseArgs = existingServer?.args ?? appEntry.args;
      if (reqArgs.length > 0) {
        const extracted: string[] = [];
        for (const reqArg of reqArgs) {
          if (reqArg.flag) {
            const flagIdx = baseArgs.indexOf(reqArg.flag);
            extracted.push((flagIdx !== -1 ? baseArgs[flagIdx + 1] : undefined) ?? reqArg.defaultValue ?? "");
          } else {
            const lastArg = baseArgs[appEntry.args.length - 1];
            extracted.push(lastArg ?? reqArg.defaultValue ?? "");
          }
        }
        setReqArgValues(extracted);
      } else {
        setReqArgValues([]);
      }
      setArgsText(formatArgsString(baseArgs));
      setShowAdvanced(false);
    } else if (existingServer) {
      setName(existingServer.name);
      setTransport(existingServer.transport);
      setCommand(existingServer.command ?? "");
      setArgsText(formatArgsString(existingServer.args));
      setUrl(existingServer.url ?? "");
      setEnabled(existingServer.enabled);
      setReqEnvValues({});
      setReqHeaderValues({});
      setReqArgValues([]);
      setEnvPairs(recordToMcpPairs(existingServer.env));
      setHeaderPairs(recordToMcpPairs(existingServer.headers));
      setShowAdvanced(true);
    }
  }, [open, appEntry, existingServer]);

  const isEditing = Boolean(existingServer);
  const dialogTitle = isEditing
    ? t(`Configure ${name}`, `Atur ${name}`)
    : t(`Connect ${appEntry?.name ?? "MCP Server"}`, `Hubungkan ${appEntry?.name ?? "Server MCP"}`);
  const reqEnvList = appEntry?.requiredEnv ?? [];
  const reqHeaderList = appEntry?.requiredHeaders ?? [];
  const reqArgList = appEntry?.requiredArgs ?? [];
  const isMacOnlyOnLinux = appEntry?.platform === "macos" && isRemoteLinux;
  const setupHint = language === "id" ? appEntry?.setupHintId : appEntry?.setupHint;
  const isLegacyStdioForOAuthPreset = Boolean(
    existingServer &&
      existingServer.transport === "stdio" &&
      appEntry?.transport === "http" &&
      appEntry.authMethod === "oauth" &&
      appEntry.url,
  );
  const supportsBrowserOAuth = Boolean(
    !isLegacyStdioForOAuthPreset &&
      (appEntry?.authMethod === "oauth" || (!appEntry && transport === "http" && url.trim().length > 0)),
  );
  const isOAuthPrimaryPreset = Boolean(appEntry?.authMethod === "oauth" && !isLegacyStdioForOAuthPreset);
  const isConnectorSync = Boolean(
    appEntry?.authMethod === "connector-sync" || existingServer?.authMode === "connector",
  );
  const hasOAuthSession = Boolean(existingServer?.oauthConnected);

  const handleBrowserOAuth = async (upgradeLegacyStdio = false) => {
    setErrorText(null);
    setOauthBusy(true);
    setOauthStatusMsg(
      t("Preparing secure OAuth 2.1 browser sign-in...", "Menyiapkan login browser OAuth 2.1 yang aman..."),
    );
    const controller = new AbortController();
    oauthAbortRef.current?.abort();
    oauthAbortRef.current = controller;

    try {
      const targetUrl =
        (upgradeLegacyStdio ? appEntry?.url : undefined) || url.trim() || appEntry?.url || null;
      if (!targetUrl) {
        throw new Error(t("Endpoint URL is required for OAuth.", "URL endpoint wajib diisi untuk OAuth."));
      }

      let server = existingServer ?? draftServerRef.current ?? null;
      if (upgradeLegacyStdio && server) {
        server = await window.sapbot.updateMcpServer({
          id: server.id,
          name: name.trim() || server.name,
          transport: "http",
          command: null,
          args: [],
          env: {},
          url: targetUrl,
          headers: {},
          enabled: false,
        });
        setTransport("http");
        setUrl(targetUrl);
      } else if (!server) {
        server = await window.sapbot.createMcpServer({
          name: (name.trim() || appEntry?.name || "OAuth MCP").trim(),
          transport: "http",
          command: null,
          args: [],
          env: {},
          url: targetUrl,
          headers: {},
          enabled: false,
        });
        draftServerRef.current = server;
      }

      if (!server) {
        throw new Error(t("Unable to register MCP server.", "Gagal mendaftarkan server MCP."));
      }

      setOauthStatusMsg(
        t(
          "Waiting for authorization in your browser...",
          "Menunggu persetujuan otorisasi di browser Anda...",
        ),
      );
      const result = await runMcpBrowserOAuthFlow(server.id, {
        signal: controller.signal,
      });

      const finalServer = result.server ?? server;
      await onSaved(finalServer);
      if (finalServer.status === "connected") {
        onNotify(
          t(
            `Connected ${finalServer.name} via Browser OAuth (${finalServer.tools.length} tools)!`,
            `${finalServer.name} terhubung lewat Browser OAuth (${finalServer.tools.length} alat)!`,
          ),
        );
        onClose();
      } else {
        setErrorText(
          finalServer.lastError ??
            t("OAuth succeeded, but MCP server probe failed.", "OAuth berhasil, tetapi uji alat gagal."),
        );
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setOauthBusy(false);
      setOauthStatusMsg(null);
      if (oauthAbortRef.current === controller) {
        oauthAbortRef.current = null;
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorText(t("Server name is required.", "Nama server wajib diisi."));
      return;
    }
    if (transport === "stdio" && !command.trim()) {
      setErrorText(t("Command is required for STDIO MCP.", "Perintah wajib diisi untuk MCP STDIO."));
      return;
    }
    if (transport === "http" && !url.trim()) {
      setErrorText(t("Endpoint URL is required for HTTP MCP.", "URL endpoint wajib diisi untuk MCP HTTP."));
      return;
    }

    for (const req of reqEnvList) {
      if (req.required && !reqEnvValues[req.key]?.trim()) {
        setErrorText(
          t(`${language === "id" ? req.labelId : req.label} is required.`, `${req.labelId} wajib diisi.`),
        );
        return;
      }
    }
    for (const req of reqHeaderList) {
      if (req.required && !reqHeaderValues[req.key]?.trim()) {
        setErrorText(
          t(`${language === "id" ? req.labelId : req.label} is required.`, `${req.labelId} wajib diisi.`),
        );
        return;
      }
    }
    for (const [i, reqArg] of reqArgList.entries()) {
      if (reqArg.required && !reqArgValues[i]?.trim()) {
        setErrorText(
          t(
            `${language === "id" ? reqArg.labelId : reqArg.label} is required.`,
            `${reqArg.labelId} wajib diisi.`,
          ),
        );
        return;
      }
    }

    let finalArgs = parseArgsString(argsText);
    if (appEntry && reqArgList.length > 0 && !showAdvanced) {
      const builtArgs = [...appEntry.args];
      for (const [i, reqArg] of reqArgList.entries()) {
        const val = reqArgValues[i]?.trim() ?? "";
        if (reqArg.flag) {
          const idx = builtArgs.indexOf(reqArg.flag);
          if (idx !== -1) {
            if (idx + 1 < builtArgs.length) {
              builtArgs[idx + 1] = val;
            } else {
              builtArgs.push(val);
            }
          } else if (val) {
            builtArgs.push(reqArg.flag, val);
          }
        } else if (
          builtArgs.length > 0 &&
          (builtArgs[builtArgs.length - 1] === "." || builtArgs[builtArgs.length - 1]?.startsWith("/"))
        ) {
          builtArgs[builtArgs.length - 1] = val;
        } else if (val) {
          builtArgs.push(val);
        }
      }
      finalArgs = builtArgs;
    }

    const combinedEnv: Record<string, string> = { ...mcpPairsToRecord(envPairs) };
    for (const req of reqEnvList) {
      const val = reqEnvValues[req.key]?.trim() ?? "";
      if (val) {
        combinedEnv[req.key] = val;
      }
    }

    const combinedHeaders: Record<string, string> = { ...mcpPairsToRecord(headerPairs) };
    for (const req of reqHeaderList) {
      const val = reqHeaderValues[req.key]?.trim() ?? "";
      if (val) {
        combinedHeaders[req.key] = val;
      }
    }

    setSaving(true);
    setErrorText(null);
    try {
      const saved = existingServer
        ? await window.sapbot.updateMcpServer({
            id: existingServer.id,
            name: name.trim(),
            transport,
            command: transport === "stdio" ? command.trim() : null,
            args: transport === "stdio" ? finalArgs : [],
            env: combinedEnv,
            url: transport === "http" ? url.trim() : null,
            headers: combinedHeaders,
            enabled,
          })
        : await window.sapbot.createMcpServer({
            name: name.trim(),
            transport,
            command: transport === "stdio" ? command.trim() : null,
            args: transport === "stdio" ? finalArgs : [],
            env: combinedEnv,
            url: transport === "http" ? url.trim() : null,
            headers: combinedHeaders,
            enabled,
          });

      if (!saved) {
        throw new Error(t("MCP server no longer exists.", "Server MCP sudah tidak ditemukan."));
      }

      await onSaved(saved);

      if (!saved.enabled) {
        onNotify(t(`Saved ${saved.name} (paused).`, `${saved.name} disimpan (dijeda).`));
        onClose();
        return;
      }

      if (saved.status === "connected") {
        onNotify(
          t(
            `Connected ${saved.name} (${saved.tools.length} tools)!`,
            `${saved.name} terhubung (${saved.tools.length} alat)!`,
          ),
        );
        onClose();
        return;
      }

      setErrorText(
        saved.lastError ??
          t(
            `Saved, but connection check returned "${saved.status}". Verify credentials or endpoint below.`,
            `Tersimpan, tetapi pemeriksaan koneksi berstatus "${saved.status}". Periksa token atau konfigurasi di bawah.`,
          ),
      );
      onNotify(
        t(
          `${saved.name} saved (${saved.status}): check configuration.`,
          `${saved.name} tersimpan (${saved.status}): periksa konfigurasi.`,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorText(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <MotionDialog
      open={open}
      onClose={onClose}
      ariaLabel={dialogTitle}
      panelClassName="sapbot-matte-panel k3-elevated max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl p-5 text-xs text-[color:var(--k3-text-primary)] shadow-2xl"
    >
      <form onSubmit={handleSubmit}>
        <div className="flex items-start justify-between gap-3 border-b border-[color:var(--k3-border-subtle)] pb-3">
          <div className="flex min-w-0 items-center gap-3">
            <BrandIcon name={name || appEntry?.name || "MCP"} size="md" fallbackColor="#2CE58B" />
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-[color:var(--k3-text-primary)]">
                {dialogTitle}
              </h3>
              {appEntry ? (
                <p className="mt-0.5 text-[11px] text-[color:var(--k3-text-secondary)]">
                  {language === "id" ? appEntry.descriptionId : appEntry.description}
                </p>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Tutup")}
            className="k3-row-hover rounded-lg p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {isMacOnlyOnLinux ? (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <div className="font-semibold">{t("macOS-only integration", "Integrasi khusus macOS")}</div>
                <p className="mt-0.5 text-amber-200/85">
                  {t(
                    "This app connects to a remote Linux VPS, where macOS local tools cannot run unless hosted on a local Mac.",
                    "Anda sedang terhubung ke VPS Linux; aplikasi khusus macOS tidak dapat berjalan di container Linux.",
                  )}
                </p>
              </div>
            </div>
          ) : null}

          {setupHint ? (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-[11px] leading-relaxed text-sky-200">
              {setupHint}
            </div>
          ) : null}

          {errorText ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-[11px] text-rose-200">
              <span className="font-semibold">{t("Connection error: ", "Kendala koneksi: ")}</span>
              {errorText}
            </div>
          ) : null}

          {isLegacyStdioForOAuthPreset ? (
            <div className="space-y-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5">
              <div className="font-semibold text-emerald-200">
                {t(
                  "Upgrade to 1-Click Browser OAuth available",
                  "Tersedia Upgrade ke Login Browser 1-Klik (OAuth)",
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-emerald-100/80">
                {t(
                  `This integration currently uses legacy STDIO tokens. Switch to ${appEntry?.url} and sign in directly in your browser without manual secrets.`,
                  `Integrasi ini masih memakai STDIO token manual. Beralih ke ${appEntry?.url} dan login langsung via browser tanpa salin secret.`,
                )}
              </p>
              <button
                type="button"
                disabled={oauthBusy}
                onClick={() => void handleBrowserOAuth(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-60"
              >
                {oauthBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5" />
                )}
                <span>
                  {t("Upgrade & Login with Browser (OAuth)", "Upgrade & Login via Browser (OAuth)")}
                </span>
              </button>
            </div>
          ) : null}

          {supportsBrowserOAuth ? (
            <div className="k3-surface space-y-2.5 rounded-xl border-emerald-500/30 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                    {t("Browser OAuth 2.1 Sign-In", "Login Browser OAuth 2.1")}
                  </span>
                  {hasOAuthSession ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      {existingServer?.oauthAccountLabel || t("OAuth Connected", "OAuth Terhubung")}
                    </span>
                  ) : null}
                </div>
                {hasOAuthSession && existingServer ? (
                  <button
                    type="button"
                    disabled={oauthBusy}
                    onClick={async () => {
                      setErrorText(null);
                      try {
                        const updated = await window.sapbot.disconnectMcpOAuth(existingServer.id);
                        if (updated) await onSaved(updated);
                        onNotify(t("Disconnected OAuth session.", "Sesi OAuth diputuskan."));
                      } catch (err) {
                        setErrorText(err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2 py-1 text-[10.5px] text-rose-300 hover:bg-rose-500/10"
                  >
                    <LogOut className="h-3 w-3" />
                    <span>{t("Disconnect OAuth", "Putuskan OAuth")}</span>
                  </button>
                ) : null}
              </div>

              {oauthStatusMsg ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-200">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {oauthStatusMsg}
                  </span>
                  <button
                    type="button"
                    onClick={() => oauthAbortRef.current?.abort()}
                    className="rounded border border-sky-400/30 px-2 py-0.5 text-[10px] font-semibold hover:bg-sky-500/20"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={oauthBusy || saving}
                    onClick={() => void handleBrowserOAuth(false)}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-60"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>
                      {hasOAuthSession
                        ? t("Reconnect with Browser (OAuth)", "Hubungkan Ulang via Browser (OAuth)")
                        : t("Login with Browser (OAuth)", "Login via Browser (OAuth)")}
                    </span>
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {isConnectorSync ? (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-[11px] text-sky-100">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  {t("Unified GitHub Connector Auth", "Autentikasi GitHub Terpadu")}
                </span>
                {isGitHubConnectorConnected(ghStatus) ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    {ghStatus?.login ? `@${ghStatus.login}` : t("Active", "Aktif")}
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                    {t("Not signed in yet", "Belum login")}
                  </span>
                )}
              </div>
              <p className="mt-1 text-sky-100/80">
                {isGitHubConnectorConnected(ghStatus)
                  ? t(
                      "Click 'Connect & Test' below to use your active GitHub Connector session automatically.",
                      "Klik 'Hubungkan & Uji' di bawah — MCP otomatis memakai akun GitHub yang sudah login.",
                    )
                  : t(
                      "Sign in from Settings -> Connectors (1-click GitHub browser login), or click 'Connect & Test' after signing in.",
                      "Login sekali lewat Pengaturan -> Konektor (1-klik browser GitHub), atau tempel PAT di Pengaturan Lanjutan.",
                    )}
              </p>
            </div>
          ) : null}

          {reqArgList.length > 0 ? (
            <div className="space-y-3">
              {reqArgList.map((reqArg, idx) => {
                const argInputId = `${uid}-arg-${idx}`;
                return (
                  <div key={`${reqArg.label}-${idx}`} className="space-y-1">
                    <label
                      htmlFor={argInputId}
                      className="block text-[11px] font-semibold text-[color:var(--k3-text-primary)]"
                    >
                      {language === "id" ? reqArg.labelId : reqArg.label}
                      {reqArg.required ? <span className="ml-1 text-rose-400">*</span> : null}
                    </label>
                    <input
                      id={argInputId}
                      type="text"
                      value={reqArgValues[idx] ?? ""}
                      onChange={(e) => {
                        const next = [...reqArgValues];
                        next[idx] = e.target.value;
                        setReqArgValues(next);
                      }}
                      placeholder={reqArg.placeholder}
                      className="k3-input w-full px-3 py-2 font-mono text-xs"
                    />
                    {(language === "id" ? reqArg.hintId : reqArg.hint) ? (
                      <p className="text-[10.5px] text-[color:var(--k3-text-secondary)]">
                        {language === "id" ? reqArg.hintId : reqArg.hint}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {reqEnvList.length > 0 ? (
            <div className="space-y-3">
              {reqEnvList.map((req) => {
                const envInputId = `${uid}-env-${req.key}`;
                const rawVal = reqEnvValues[req.key] ?? "";
                const isMasked = rawVal === MCP_SECRET_MASK;
                const isSecret = Boolean(req.secret) || isMasked;
                const isRevealed = Boolean(revealedKeys[req.key]) && !isMasked;
                const hint = language === "id" ? req.hintId : req.hint;
                return (
                  <div key={req.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={envInputId}
                        className="block text-[11px] font-semibold text-[color:var(--k3-text-primary)]"
                      >
                        {language === "id" ? req.labelId : req.label}
                        {req.required ? <span className="ml-1 text-rose-400">*</span> : null}
                      </label>
                      <span className="font-mono text-[10px] text-[color:var(--k3-text-tertiary)]">
                        {req.key}
                      </span>
                    </div>
                    <div className="relative flex items-center">
                      <input
                        id={envInputId}
                        type={isSecret && !isRevealed ? "password" : "text"}
                        value={rawVal}
                        onFocus={() => {
                          if (rawVal === MCP_SECRET_MASK) {
                            setMaskedEnvKeys((prev) => ({ ...prev, [req.key]: true }));
                            setReqEnvValues((prev) => ({ ...prev, [req.key]: "" }));
                          }
                        }}
                        onBlur={() => {
                          if (maskedEnvKeys[req.key] && !(reqEnvValues[req.key] ?? "").trim()) {
                            setReqEnvValues((prev) => ({ ...prev, [req.key]: MCP_SECRET_MASK }));
                          }
                        }}
                        onChange={(e) => {
                          if (e.target.value.trim()) {
                            setMaskedEnvKeys((prev) => ({ ...prev, [req.key]: false }));
                          }
                          setReqEnvValues((prev) => ({ ...prev, [req.key]: e.target.value }));
                        }}
                        placeholder={
                          isMasked
                            ? t("Saved secret (click to replace)", "Rahasia tersimpan (klik untuk ganti)")
                            : (req.placeholder ?? "")
                        }
                        className="k3-input w-full px-3 py-2 pr-9 font-mono text-xs"
                      />
                      {isSecret && !isMasked ? (
                        <button
                          type="button"
                          onClick={() => setRevealedKeys((prev) => ({ ...prev, [req.key]: !prev[req.key] }))}
                          className="absolute right-2.5 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                        >
                          {isRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      ) : null}
                    </div>
                    {hint ? (
                      <p className="text-[10.5px] text-[color:var(--k3-text-secondary)]">{hint}</p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {reqHeaderList.length > 0 ? (
            <div className="space-y-3">
              {reqHeaderList.map((req) => {
                const hdrInputId = `${uid}-hdr-${req.key}`;
                const rawVal = reqHeaderValues[req.key] ?? "";
                const isMasked = rawVal === MCP_SECRET_MASK;
                const isRevealed = Boolean(revealedKeys[`hdr:${req.key}`]) && !isMasked;
                return (
                  <div key={req.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={hdrInputId}
                        className="block text-[11px] font-semibold text-[color:var(--k3-text-primary)]"
                      >
                        {language === "id" ? req.labelId : req.label}
                        {req.required ? <span className="ml-1 text-rose-400">*</span> : null}
                      </label>
                      <span className="font-mono text-[10px] text-[color:var(--k3-text-tertiary)]">
                        {req.key}
                      </span>
                    </div>
                    <div className="relative flex items-center">
                      <input
                        id={hdrInputId}
                        type={!isRevealed ? "password" : "text"}
                        value={rawVal}
                        onFocus={() => {
                          if (rawVal === MCP_SECRET_MASK) {
                            setMaskedHeaderKeys((prev) => ({ ...prev, [req.key]: true }));
                            setReqHeaderValues((prev) => ({ ...prev, [req.key]: "" }));
                          }
                        }}
                        onBlur={() => {
                          if (maskedHeaderKeys[req.key] && !(reqHeaderValues[req.key] ?? "").trim()) {
                            setReqHeaderValues((prev) => ({ ...prev, [req.key]: MCP_SECRET_MASK }));
                          }
                        }}
                        onChange={(e) => {
                          if (e.target.value.trim()) {
                            setMaskedHeaderKeys((prev) => ({ ...prev, [req.key]: false }));
                          }
                          setReqHeaderValues((prev) => ({ ...prev, [req.key]: e.target.value }));
                        }}
                        placeholder={
                          isMasked
                            ? t("Saved header (click to replace)", "Header tersimpan (klik untuk ganti)")
                            : (req.placeholder ?? "")
                        }
                        className="k3-input w-full px-3 py-2 pr-9 font-mono text-xs"
                      />
                      {!isMasked ? (
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedKeys((prev) => ({
                              ...prev,
                              [`hdr:${req.key}`]: !prev[`hdr:${req.key}`],
                            }))
                          }
                          className="absolute right-2.5 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                        >
                          {isRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {appEntry ? (
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
            >
              {showAdvanced ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>
                {t(
                  "Advanced configuration (command, env & headers)",
                  "Pengaturan lanjutan (perintah, env & header)",
                )}
              </span>
            </button>
          ) : null}

          {!appEntry || showAdvanced ? (
            <div className="k3-surface space-y-3 p-3.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${uid}-name`} className="k3-eyebrow mb-1 block">
                    {t("Server Name", "Nama Server")}
                  </label>
                  <input
                    id={`${uid}-name`}
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="k3-input w-full px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-transport`} className="k3-eyebrow mb-1 block">
                    {t("Transport", "Transpor")}
                  </label>
                  <select
                    id={`${uid}-transport`}
                    value={transport}
                    onChange={(e) => setTransport(e.target.value as "stdio" | "http")}
                    className="k3-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="stdio">STDIO</option>
                    <option value="http">HTTP / Streamable HTTP</option>
                  </select>
                </div>
              </div>

              {transport === "stdio" ? (
                <div className="space-y-2.5">
                  <div>
                    <label htmlFor={`${uid}-command`} className="k3-eyebrow mb-1 block">
                      {t("Command", "Perintah")}
                    </label>
                    <input
                      id={`${uid}-command`}
                      type="text"
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      className="k3-input w-full px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor={`${uid}-args`} className="k3-eyebrow mb-1 block">
                      {t("Arguments", "Argumen")}
                    </label>
                    <input
                      id={`${uid}-args`}
                      type="text"
                      value={argsText}
                      onChange={(e) => setArgsText(e.target.value)}
                      className="k3-input w-full px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <McpKeyValueEditor
                    title={t("Environment Variables (ENV)", "Variabel Lingkungan (ENV)")}
                    pairs={envPairs}
                    onChange={setEnvPairs}
                    keyPlaceholder="NOTION_TOKEN"
                    valuePlaceholder="ntn_..."
                  />
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor={`${uid}-url`}
                      className="mb-1 block text-[11px] text-[color:var(--k3-text-secondary)]"
                    >
                      {t("Endpoint URL", "URL Endpoint")}
                    </label>
                    <input
                      id={`${uid}-url`}
                      type="text"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://mcp.example.com/mcp"
                      className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs outline-none focus:border-sky-500"
                    />
                  </div>
                  <McpKeyValueEditor
                    title={t("HTTP Headers (Auth / Custom)", "Header HTTP (Autentikasi / Kustom)")}
                    pairs={headerPairs}
                    onChange={setHeaderPairs}
                    keyPlaceholder="Authorization"
                    valuePlaceholder="Bearer ntn_..."
                    treatAllValuesSecret
                  />
                </div>
              )}

              <K3Checkbox
                checked={enabled}
                onChange={setEnabled}
                label={t("Enable & probe immediately on save", "Aktifkan & uji koneksi saat disimpan")}
                className="pt-1 text-[11px] text-[color:var(--k3-text-secondary)]"
              />
            </div>
          ) : null}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-[color:var(--k3-border-subtle)] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="k3-cta-secondary rounded-xl px-3.5 py-1.5 text-xs font-medium"
          >
            {t("Cancel", "Batal")}
          </button>
          {appEntry && (supportsBrowserOAuth || isConnectorSync) ? null : null}
          {!isOAuthPrimaryPreset || isEditing || showAdvanced ? (
            <button
              type="submit"
              disabled={saving || oauthBusy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>
                {saving
                  ? t("Connecting...", "Menghubungkan...")
                  : isEditing
                    ? t("Save & Test Connection", "Simpan & Uji Koneksi")
                    : t("Connect & Test", "Hubungkan & Uji")}
              </span>
            </button>
          ) : null}
        </div>
      </form>
    </MotionDialog>
  );
}
