import type { ConnectorOAuthFlowStatus } from "@sapbot/contracts";
import { CheckCircle2, Copy, ExternalLink, Loader2, ShieldAlert, Unlink } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n.js";
import { BrandIcon } from "./BrandIcon.js";
import { PasswordInput } from "./PasswordInput.js";

export interface OAuthConnectorCardProps {
  brandName: string;
  title: string;
  subtitle: string;
  fallbackColor: string;
  configured: boolean;
  connected: boolean;
  hasClientSecret: boolean;
  clientIdPreview: string | null;
  accountSummary: string | null;
  scopes: string[];
  expiresAt: string | null;
  defaultRedirectUri: string;
  error: string | null;
  isRemote?: boolean;
  safetyHint: string;
  onSaveConfig: (input: { clientId: string; clientSecret?: string; redirectUri?: string }) => Promise<void>;
  onStartOAuth: (redirectUri?: string) => Promise<ConnectorOAuthFlowStatus>;
  onDisconnect: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onNotify?: (message: string) => void;
}

/**
 * Shared OAuth 2.0 configuration and browser-authorization card used for native
 * external service connectors (Google Workspace, LinkedIn).
 */
export function OAuthConnectorCard({
  brandName,
  title,
  subtitle,
  fallbackColor,
  configured,
  connected,
  hasClientSecret,
  clientIdPreview,
  accountSummary,
  scopes,
  expiresAt,
  defaultRedirectUri,
  error,
  isRemote = false,
  safetyHint,
  onSaveConfig,
  onStartOAuth,
  onDisconnect,
  onRefreshStatus,
  onNotify,
}: OAuthConnectorCardProps) {
  const { t } = useI18n();
  const [showConfig, setShowConfig] = useState(!configured);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [customRedirectUri, setCustomRedirectUri] = useState("");
  const [busy, setBusy] = useState(false);
  const [awaitingBrowserOAuth, setAwaitingBrowserOAuth] = useState(false);
  const [submittingManual, setSubmittingManual] = useState(false);
  const [activeFlow, setActiveFlow] = useState<ConnectorOAuthFlowStatus | null>(null);
  const [manualCallback, setManualCallback] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (activeFlow?.status !== "pending") return;
    if (activeFlow.loopbackPort && !isRemote) return;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const updated = await window.sapbot.getConnectorOAuthFlow(activeFlow.flowId);
          if (!updated) return;
          setActiveFlow(updated);
          if (updated.status === "completed") {
            setActiveFlow(null);
            await onRefreshStatus();
            onNotify?.(t(`${title} authorized via OAuth2.`, `${title} terotorisasi via OAuth2.`));
          } else if (updated.status === "error") {
            setLocalError(updated.error ?? t("OAuth authorization failed.", "Otorisasi OAuth gagal."));
            setActiveFlow(null);
          }
        } catch {
          // Transient poll error; next tick retries.
        }
      })();
    }, 1200);
    return () => clearInterval(timer);
  }, [activeFlow, isRemote, onNotify, onRefreshStatus, t, title]);

  const handleSave = async () => {
    if (!clientId.trim()) {
      setLocalError(t("Enter Client ID first.", "Masukkan Client ID terlebih dahulu."));
      return;
    }
    setBusy(true);
    setLocalError(null);
    try {
      await onSaveConfig({
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim() || undefined,
        redirectUri: customRedirectUri.trim() || undefined,
      });
      setClientSecret("");
      setShowConfig(false);
      onNotify?.(t(`${title} OAuth config saved.`, `Konfigurasi OAuth ${title} disimpan.`));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleBrowserOAuth = async () => {
    setAwaitingBrowserOAuth(true);
    setLocalError(null);
    try {
      const flow = await onStartOAuth(customRedirectUri.trim() || undefined);
      setActiveFlow(flow);
      const relayPromise =
        flow.loopbackPort && !isRemote && window.sapbot.awaitOAuthLoopbackRelay
          ? window.sapbot.awaitOAuthLoopbackRelay(flow.loopbackPort)
          : null;
      if (flow.authUrl) {
        await window.sapbot.openExternalUrl(flow.authUrl);
      }

      if (relayPromise) {
        const relay = await relayPromise;
        if (relay.ok && relay.callbackUrl) {
          const completed = await window.sapbot.completeConnectorOAuth({
            flowId: flow.flowId,
            callbackUrlOrCode: relay.callbackUrl,
          });
          setActiveFlow(completed.status === "pending" ? completed : null);
          if (completed.status === "completed") {
            await onRefreshStatus();
            onNotify?.(t(`${title} connected cleanly.`, `${title} berhasil terhubung.`));
          } else if (completed.error) {
            setLocalError(completed.error);
          }
        } else if (relay.reason && relay.reason !== "cancelled") {
          setLocalError(relay.reason);
        }
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
      setActiveFlow(null);
    } finally {
      setAwaitingBrowserOAuth(false);
    }
  };

  const handleManualComplete = async () => {
    if (!activeFlow || !manualCallback.trim() || submittingManual) return;
    setSubmittingManual(true);
    setLocalError(null);
    try {
      const res = await window.sapbot.completeConnectorOAuth({
        flowId: activeFlow.flowId,
        callbackUrlOrCode: manualCallback.trim(),
      });
      if (res.status === "completed") {
        if (activeFlow.loopbackPort && !isRemote) {
          void window.sapbot.cancelOAuthLoopbackRelay?.(activeFlow.loopbackPort);
        }
        setActiveFlow(null);
        setManualCallback("");
        setAwaitingBrowserOAuth(false);
        await onRefreshStatus();
        onNotify?.(t(`${title} connected cleanly.`, `${title} berhasil terhubung.`));
      } else {
        setLocalError(
          res.error ?? t("OAuth callback completion failed.", "Penyelesaian callback OAuth gagal."),
        );
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingManual(false);
    }
  };

  const displayError = localError || error;

  return (
    <div className="k3-surface space-y-3 rounded-2xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <BrandIcon name={brandName} size="sm" fallbackColor={fallbackColor} />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[var(--k3-text-primary)]">{title}</span>
              {connected ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  {t("Connected", "Terhubung")}
                </span>
              ) : configured ? (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                  {t("Needs OAuth Login", "Perlu Login OAuth")}
                </span>
              ) : null}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {connected && accountSummary ? accountSummary : subtitle}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowConfig((v) => !v)}
            className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px]"
          >
            {showConfig
              ? t("Hide Setup", "Tutup Pengaturan")
              : configured
                ? t("Edit OAuth App", "Ubah Aplikasi OAuth")
                : t("Configure OAuth App", "Atur Aplikasi OAuth")}
          </button>
          {connected && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setLocalError(null);
                try {
                  await onDisconnect();
                } catch (err) {
                  setLocalError(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-950/30"
            >
              <Unlink className="h-3 w-3" />
              {t("Disconnect", "Putus")}
            </button>
          )}
        </div>
      </div>

      {displayError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
          {displayError}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-3 py-2 text-[11px]">
        <div className="min-w-0 flex-1">
          <span className="text-[var(--k3-text-tertiary)]">{t("Redirect URI:", "URI Pengalihan:")} </span>
          <code className="break-all font-mono text-[10.5px] text-[var(--k3-text-primary)]">
            {defaultRedirectUri}
          </code>
        </div>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(defaultRedirectUri);
            onNotify?.(t("Redirect URI copied.", "Redirect URI disalin."));
          }}
          className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[10.5px]"
        >
          <Copy className="h-3 w-3" />
          {t("Copy", "Salin")}
        </button>
      </div>

      {showConfig && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void handleSave();
          }}
          className="space-y-2 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-3"
        >
          {clientIdPreview && (
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t("Saved Client ID:", "Client ID Tersimpan:")}{" "}
              <code className="text-[var(--k3-text-primary)]">{clientIdPreview}</code>{" "}
              {hasClientSecret ? t("(Secret saved)", "(Secret tersimpan)") : ""}
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="OAuth Client ID"
              aria-label="OAuth Client ID"
              className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
            />
            <PasswordInput
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder={
                hasClientSecret
                  ? t("Client Secret (leave blank to keep)", "Client Secret (kosongkan jika tetap)")
                  : "OAuth Client Secret"
              }
              aria-label="OAuth Client Secret"
              className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="url"
              value={customRedirectUri}
              onChange={(e) => setCustomRedirectUri(e.target.value)}
              placeholder={t(
                `Optional custom redirect URI (default: ${defaultRedirectUri})`,
                `URI redirect kustom opsional (bawaan: ${defaultRedirectUri})`,
              )}
              aria-label={t("Custom Redirect URI", "URI Redirect Kustom")}
              className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 font-mono text-xs"
            />
            <button
              type="submit"
              disabled={busy}
              className="k3-cta-primary shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              {t("Save Config", "Simpan Konfigurasi")}
            </button>
          </div>
        </form>
      )}

      {configured && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--k3-text-tertiary)]">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
            <span>{safetyHint}</span>
          </div>
          <button
            type="button"
            disabled={busy || awaitingBrowserOAuth || activeFlow?.status === "pending"}
            onClick={() => void handleBrowserOAuth()}
            className="k3-cta-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            {busy || awaitingBrowserOAuth || activeFlow?.status === "pending" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ExternalLink className="h-3.5 w-3.5" />
            )}
            {connected
              ? t("Re-authorize OAuth2", "Otorisasi Ulang OAuth2")
              : t("Connect with OAuth2 Browser", "Hubungkan via Browser OAuth2")}
          </button>
        </div>
      )}

      {activeFlow && activeFlow.status === "pending" && (
        <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px]">
          <div className="flex items-center justify-between gap-2 text-amber-200">
            <span>
              {t(
                "Waiting for OAuth callback in browser. You can also paste the callback URL or code below:",
                "Menunggu callback OAuth di browser. Anda juga dapat menempelkan URL callback atau kode di bawah:",
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                if (activeFlow.loopbackPort && !isRemote) {
                  void window.sapbot.cancelOAuthLoopbackRelay?.(activeFlow.loopbackPort);
                }
                void window.sapbot.cancelConnectorOAuth(activeFlow.flowId);
                setActiveFlow(null);
              }}
              className="text-rose-300 hover:underline"
            >
              {t("Cancel", "Batal")}
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!submittingManual && manualCallback.trim()) void handleManualComplete();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={manualCallback}
              onChange={(e) => setManualCallback(e.target.value)}
              placeholder="http://127.0.0.1:.../oauth/callback?code=..."
              aria-label={t("OAuth callback URL or code", "URL callback OAuth atau kode")}
              className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1 font-mono text-xs"
            />
            <button
              type="submit"
              disabled={submittingManual || !manualCallback.trim()}
              className="rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-3 py-1 font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
            >
              {submittingManual ? t("Completing...", "Menyelesaikan...") : t("Complete", "Selesaikan")}
            </button>
          </form>
        </div>
      )}

      {connected && (
        <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-[color:var(--k3-text-secondary)]">
          {expiresAt && (
            <span>
              {t("Token expires:", "Token kedaluwarsa:")} {new Date(expiresAt).toLocaleString()}
            </span>
          )}
          <span className="min-w-0 max-w-full truncate">
            {t("Scopes:", "Cakupan:")} {scopes.slice(0, 4).join(", ")}
            {scopes.length > 4 ? ` (+${scopes.length - 4})` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
