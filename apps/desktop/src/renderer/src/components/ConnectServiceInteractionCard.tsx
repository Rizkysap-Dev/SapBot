import type {
  ConnectorOAuthFlowStatus,
  InteractionRequest,
  ResolveInteractionInput,
} from "@sapbot/contracts";
import { Check, ExternalLink, Eye, EyeOff, KeyRound, Link2, Plug, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isLoopbackHttpUrl, resolveRemoteOAuthRedirectUri } from "../../../shared/interaction-ux.js";
import { useI18n } from "../i18n.js";
import { runMcpBrowserOAuthFlow } from "../utils/mcp-oauth-browser.js";
import { PasswordInput } from "./PasswordInput.js";

type ConnectServiceRequest = Extract<InteractionRequest, { kind: "connect_service" }>;

interface ConnectServiceInteractionCardProps {
  item: ConnectServiceRequest;
  submitting: boolean;
  submitError: string | null;
  onResolve: (payload: Omit<ResolveInteractionInput, "interactionId">) => Promise<void>;
}

export function ConnectServiceInteractionCard({
  item,
  submitting,
  submitError,
  onResolve,
}: ConnectServiceInteractionCardProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [awaitingBrowserOAuth, setAwaitingBrowserOAuth] = useState(false);
  const [submittingManualCallback, setSubmittingManualCallback] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isRemote, setIsRemote] = useState(false);
  const [remoteActiveUrl, setRemoteActiveUrl] = useState<string | null>(null);

  // mcp_secrets state
  const [secretFields, setSecretFields] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of item.requiredKeys) {
      init[f.key] = "";
    }
    return init;
  });
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});

  // mcp_oauth manual token fallback
  const [showManualToken, setShowManualToken] = useState(false);
  const [manualToken, setManualToken] = useState("");

  // google_workspace / linkedin OAuth state
  const [configured, setConfigured] = useState(item.configured);
  const [showAppConfig, setShowAppConfig] = useState(!item.configured);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showClientSecret, setShowClientSecret] = useState(false);
  const [redirectUri, setRedirectUri] = useState(item.defaultRedirectUri ?? "");
  const [activeConnectorFlow, setActiveConnectorFlow] = useState<ConnectorOAuthFlowStatus | null>(null);
  const [manualCallbackUrl, setManualCallbackUrl] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const redirectEditedRef = useRef(false);

  useEffect(() => {
    setConfigured(item.configured);
    setShowAppConfig(!item.configured);
    redirectEditedRef.current = false;
    setRedirectUri(
      resolveRemoteOAuthRedirectUri({
        providedRedirectUri: item.defaultRedirectUri,
        remoteServerUrl: isRemote ? remoteActiveUrl : null,
        callbackPath: "/api/connectors/oauth/callback",
      }) ??
        item.defaultRedirectUri ??
        "",
    );
    setLocalError(null);
    setActiveConnectorFlow(null);
    setManualCallbackUrl("");
  }, [item.id, item.configured, item.defaultRedirectUri, isRemote, remoteActiveUrl]);

  useEffect(() => {
    let active = true;
    void window.sapbot.remote
      ?.getConnectionState()
      .then((state) => {
        if (active && state) {
          const remote = state.activeServerId !== "local";
          setIsRemote(remote);
          setRemoteActiveUrl(remote ? (state.activeUrl ?? null) : null);
          if (remote && state.activeUrl && !redirectEditedRef.current) {
            setRedirectUri((prev) =>
              !prev.trim() || isLoopbackHttpUrl(prev)
                ? (resolveRemoteOAuthRedirectUri({
                    providedRedirectUri: prev,
                    remoteServerUrl: state.activeUrl,
                    callbackPath: "/api/connectors/oauth/callback",
                  }) ?? prev)
                : prev,
            );
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  // Poll connector OAuth flow when waiting on Remote/VPS redirect or background completion
  useEffect(() => {
    if (activeConnectorFlow?.status !== "pending") return;
    if (activeConnectorFlow.loopbackPort && !isRemote) return;
    let cancelled = false;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const latest = await window.sapbot.getConnectorOAuthFlow(activeConnectorFlow.flowId);
          if (cancelled || !latest) return;
          setActiveConnectorFlow(latest);
          if (latest.status === "completed") {
            setActiveConnectorFlow(null);
            setAwaitingBrowserOAuth(false);
            setBusy(false);
            await onResolve({ approved: true });
          } else if (latest.status === "error" || latest.status === "cancelled") {
            setLocalError(latest.error ?? t("OAuth authorization failed.", "Otorisasi OAuth gagal."));
            setActiveConnectorFlow(null);
            setAwaitingBrowserOAuth(false);
            setBusy(false);
          }
        } catch {
          // Next poll retries cleanly.
        }
      })();
    }, 1200);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeConnectorFlow, isRemote, onResolve, t]);

  const combinedBusy = busy || awaitingBrowserOAuth || submittingManualCallback || submitting;
  const displayError = localError || submitError;

  const handleCancel = () => {
    abortRef.current?.abort();
    if (activeConnectorFlow) {
      if (activeConnectorFlow.loopbackPort && !isRemote) {
        void window.sapbot.cancelOAuthLoopbackRelay?.(activeConnectorFlow.loopbackPort);
      }
      void window.sapbot.cancelConnectorOAuth(activeConnectorFlow.flowId).catch(() => {});
    }
    setAwaitingBrowserOAuth(false);
    setBusy(false);
    void onResolve({ approved: false });
  };

  if (item.serviceKind === "mcp_secrets") {
    const allFilled = item.requiredKeys.every((f) => (secretFields[f.key] ?? "").trim().length > 0);
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (combinedBusy || !allFilled) return;
          setLocalError(null);
          void onResolve({ approved: true, answers: secretFields });
        }}
        className="k3-surface rounded-2xl border border-amber-500/40 p-4 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-amber-300">
            <KeyRound className="h-4 w-4 shrink-0" />
            <span>{item.title}</span>
          </div>
          {item.serverName && (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] text-amber-300">
              {item.serverName}
            </span>
          )}
        </div>
        {item.description && (
          <p className="mt-1.5 leading-relaxed text-[var(--k3-text-secondary)]">{item.description}</p>
        )}

        <div className="mt-3 space-y-2.5">
          {item.requiredKeys.map((field) => {
            const revealed = Boolean(revealedKeys[field.key]);
            return (
              <div key={field.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`connect-secret-${item.id}-${field.key}`}
                    className="font-mono text-[11px] font-medium text-[var(--k3-text-primary)]"
                  >
                    {field.label || field.key}
                  </label>
                  <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-[var(--k3-text-tertiary)]">
                    {field.target}
                  </span>
                </div>
                <div className="relative flex items-center">
                  <input
                    id={`connect-secret-${item.id}-${field.key}`}
                    type={field.secret && !revealed ? "password" : "text"}
                    value={secretFields[field.key] ?? ""}
                    onChange={(e) => setSecretFields((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    placeholder={field.placeholder || `Enter ${field.key}...`}
                    className="k3-input w-full rounded-lg px-3 py-2 pr-9 font-mono text-xs"
                  />
                  {field.secret && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setRevealedKeys((prev) => ({ ...prev, [field.key]: !prev[field.key] }))}
                      aria-label={revealed ? t("Hide value", "Sembunyikan") : t("Show value", "Tampilkan")}
                      className="absolute right-2.5 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                    >
                      {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {displayError && (
          <div
            role="alert"
            className="mt-2.5 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200"
          >
            {displayError}
          </div>
        )}

        <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={combinedBusy}
            onClick={handleCancel}
            className="k3-cta-secondary sapbot-press inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 font-semibold disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
            {t("Cancel", "Batal")}
          </button>
          <button
            type="submit"
            disabled={combinedBusy || !allFilled}
            className="sapbot-press inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-4 py-1.5 font-semibold text-[#090A0C] transition hover:bg-amber-300 disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            {t("Save & Connect", "Simpan & Hubungkan")}
          </button>
        </div>
      </form>
    );
  }

  if (item.serviceKind === "mcp_oauth") {
    const handleStartMcpOAuth = async () => {
      if (!item.serverId || combinedBusy) return;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setBusy(true);
      setLocalError(null);
      try {
        const res = await runMcpBrowserOAuthFlow(item.serverId, { signal: ac.signal });
        if (res.flow.status === "completed") {
          await onResolve({ approved: true });
        } else {
          setLocalError(res.flow.error || t("OAuth login did not finish.", "Login OAuth belum selesai."));
        }
      } catch (err) {
        if (!ac.signal.aborted) {
          setLocalError(
            err instanceof Error ? err.message : t("Browser OAuth failed.", "Login Browser OAuth gagal."),
          );
        }
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="k3-surface rounded-2xl border-l-2 border-l-[#3B9EFF] p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 font-semibold text-[var(--k3-text-primary)]">
            <Plug className="h-4 w-4 shrink-0 text-[#3B9EFF]" />
            <span className="truncate">{item.title}</span>
          </div>
          {item.serverName && (
            <span className="k3-badge-live max-w-[160px] truncate rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium">
              {item.serverName}
            </span>
          )}
        </div>
        {item.description && (
          <p className="mt-1.5 leading-relaxed text-[var(--k3-text-secondary)]">{item.description}</p>
        )}
        {item.serverUrl && (
          <div className="k3-surface mt-2 truncate rounded-lg px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
            {item.serverUrl}
          </div>
        )}

        {showManualToken && item.allowManualToken && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (combinedBusy || !manualToken.trim()) return;
              setLocalError(null);
              void onResolve({ approved: true, secretValue: manualToken.trim() });
            }}
            className="k3-surface mt-3 space-y-2 rounded-xl p-3"
          >
            <label
              htmlFor={`manual-mcp-token-${item.id}`}
              className="block font-medium text-[var(--k3-text-primary)]"
            >
              {t("Bearer Token / API Key", "Token Bearer / Kunci API")}
            </label>
            <div className="flex flex-wrap gap-2">
              <PasswordInput
                id={`manual-mcp-token-${item.id}`}
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                aria-invalid={Boolean(displayError)}
                wrapperClassName="min-w-0 flex-1"
                placeholder="Bearer ntn_... / api_key..."
                className={`k3-input w-full rounded-lg px-3 py-1.5 font-mono text-xs ${
                  displayError ? "k3-input-error" : ""
                }`}
              />
              <button
                type="submit"
                disabled={combinedBusy || !manualToken.trim()}
                className="k3-cta-primary sapbot-press shrink-0 rounded-lg px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {t("Save Token", "Simpan Token")}
              </button>
            </div>
          </form>
        )}

        {displayError && (
          <div
            role="alert"
            className="mt-2.5 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200"
          >
            {displayError}
          </div>
        )}

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
          {item.allowManualToken ? (
            <button
              type="button"
              disabled={combinedBusy}
              onClick={() => setShowManualToken((prev) => !prev)}
              className="text-[11px] font-medium text-cyan-300 hover:underline disabled:opacity-50"
            >
              {showManualToken
                ? t("Hide Manual Token", "Sembunyikan Token Manual")
                : t("Or enter token manually", "Atau masukkan token manual")}
            </button>
          ) : (
            <span />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={handleCancel}
              className="k3-cta-secondary sapbot-press inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 font-semibold disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
              {t("Cancel", "Batal")}
            </button>
            {item.serverId && (
              <button
                type="button"
                disabled={combinedBusy}
                onClick={() => void handleStartMcpOAuth()}
                className="sapbot-press inline-flex items-center gap-1.5 rounded-full bg-cyan-500 px-4 py-1.5 font-semibold text-[#090A0C] transition hover:bg-cyan-400 disabled:opacity-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {busy
                  ? t("Waiting Browser Login...", "Menunggu Login Browser...")
                  : t("Sign In with OAuth", "Login via Browser OAuth")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Google Workspace or LinkedIn OAuth card
  const isGoogle = item.serviceKind === "google_workspace";
  const handleConnectorOAuthSubmit = async () => {
    if (combinedBusy) return;
    setAwaitingBrowserOAuth(true);
    setLocalError(null);
    try {
      if (!configured || showAppConfig) {
        if (clientId.trim()) {
          const cfgInput = {
            clientId: clientId.trim(),
            clientSecret: clientSecret.trim() || undefined,
            redirectUri: redirectUri.trim() || undefined,
          };
          if (isGoogle) {
            await window.sapbot.configureGoogleWorkspace(cfgInput);
          } else {
            await window.sapbot.configureLinkedIn(cfgInput);
          }
          setConfigured(true);
          setShowAppConfig(false);
          setClientSecret("");
        } else if (!configured) {
          setLocalError(t("Enter OAuth Client ID first.", "Masukkan OAuth Client ID terlebih dahulu."));
          setAwaitingBrowserOAuth(false);
          return;
        }
      }

      const flowInput = redirectUri.trim() ? { redirectUri: redirectUri.trim() } : undefined;
      const flow = isGoogle
        ? await window.sapbot.startGoogleWorkspaceOAuth(flowInput)
        : await window.sapbot.startLinkedInOAuth(flowInput);
      setActiveConnectorFlow(flow);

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
          setActiveConnectorFlow(completed.status === "pending" ? completed : null);
          if (completed.status === "completed") {
            await onResolve({ approved: true });
            return;
          }
          setLocalError(
            completed.error ?? t("OAuth callback completion failed.", "Penyelesaian callback OAuth gagal."),
          );
        } else if (relay.reason && relay.reason !== "cancelled") {
          setLocalError(relay.reason);
        }
        setAwaitingBrowserOAuth(false);
      }
      // Remote/VPS mode stays pending and polls getConnectorOAuthFlow in useEffect.
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
      setAwaitingBrowserOAuth(false);
    }
  };

  const handleManualConnectorCallback = async () => {
    if (!activeConnectorFlow || !manualCallbackUrl.trim() || submittingManualCallback || submitting) return;
    setSubmittingManualCallback(true);
    setLocalError(null);
    try {
      const res = await window.sapbot.completeConnectorOAuth({
        flowId: activeConnectorFlow.flowId,
        callbackUrlOrCode: manualCallbackUrl.trim(),
      });
      if (res.status === "completed") {
        if (activeConnectorFlow.loopbackPort && !isRemote) {
          void window.sapbot.cancelOAuthLoopbackRelay?.(activeConnectorFlow.loopbackPort);
        }
        setActiveConnectorFlow(null);
        setManualCallbackUrl("");
        setAwaitingBrowserOAuth(false);
        await onResolve({ approved: true });
        return;
      }
      setLocalError(res.error ?? t("OAuth completion failed.", "Penyelesaian OAuth gagal."));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingManualCallback(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleConnectorOAuthSubmit();
      }}
      className="k3-surface rounded-2xl border-l-2 border-l-[#5E6AD2] p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 font-semibold text-[var(--k3-text-primary)]">
          <Link2 className="h-4 w-4 shrink-0 text-[var(--k3-status-accent)]" />
          <span className="truncate">{item.title}</span>
        </div>
      </div>
      {item.description && (
        <p className="mt-1.5 leading-relaxed text-[var(--k3-text-secondary)]">{item.description}</p>
      )}

      {showAppConfig && (
        <div className="mt-3 space-y-2 border-t border-[var(--k3-border-subtle)] pt-3">
          <div>
            <label
              htmlFor={`oauth-client-id-${item.id}`}
              className="mb-1 block text-[11px] font-medium text-[var(--k3-text-primary)]"
            >
              OAuth Client ID
            </label>
            <input
              id={`oauth-client-id-${item.id}`}
              type="text"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={
                isGoogle
                  ? "xxxx.apps.googleusercontent.com"
                  : t("LinkedIn App Client ID", "Client ID Aplikasi LinkedIn")
              }
              className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
          <div>
            <label
              htmlFor={`oauth-client-secret-${item.id}`}
              className="mb-1 block text-[11px] font-medium text-[var(--k3-text-primary)]"
            >
              {t("OAuth Client Secret (if required)", "OAuth Client Secret (jika perlu)")}
            </label>
            <div className="relative flex items-center">
              <input
                id={`oauth-client-secret-${item.id}`}
                type={showClientSecret ? "text" : "password"}
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder="GOCSPX-... / secret"
                className="k3-input w-full rounded-lg px-2.5 py-1.5 pr-8 font-mono text-xs"
              />
              <button
                type="button"
                aria-label={
                  showClientSecret
                    ? t("Hide OAuth client secret", "Sembunyikan Client Secret OAuth")
                    : t("Show OAuth client secret", "Tampilkan Client Secret OAuth")
                }
                onClick={() => setShowClientSecret((v) => !v)}
                className="absolute right-2.5 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
              >
                {showClientSecret ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
          <div>
            <label
              htmlFor={`oauth-redirect-${item.id}`}
              className="mb-1 block text-[11px] font-medium text-[var(--k3-text-primary)]"
            >
              Redirect URI
            </label>
            <input
              id={`oauth-redirect-${item.id}`}
              type="text"
              value={redirectUri}
              onChange={(e) => {
                redirectEditedRef.current = true;
                setRedirectUri(e.target.value);
              }}
              placeholder="http://127.0.0.1:43820/oauth/callback"
              className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
            />
          </div>
        </div>
      )}

      {activeConnectorFlow?.status === "pending" && (
        <div className="mt-3 space-y-2 border-t border-[var(--k3-border-subtle)] pt-3">
          <div className="text-[11px] font-medium text-[var(--k3-text-primary)]">
            {t(
              "Finish signing in using your browser, or paste the callback URL / code below:",
              "Selesaikan login di browser Anda, atau tempel URL callback / kode di bawah ini:",
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              aria-label={t(
                "OAuth callback URL or authorization code",
                "URL callback atau kode otorisasi OAuth",
              )}
              value={manualCallbackUrl}
              onChange={(e) => setManualCallbackUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (manualCallbackUrl.trim()) {
                    void handleManualConnectorCallback();
                  }
                }
              }}
              placeholder="http://127.0.0.1:.../oauth/callback?code=...&state=..."
              className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 font-mono text-xs"
            />
            <button
              type="button"
              disabled={!manualCallbackUrl.trim() || submittingManualCallback || submitting}
              onClick={() => void handleManualConnectorCallback()}
              className="sapbot-linear-cta rounded-lg px-3 py-1.5 font-semibold disabled:opacity-50"
            >
              {submittingManualCallback
                ? t("Completing...", "Menyelesaikan...")
                : t("Complete", "Selesaikan")}
            </button>
          </div>
        </div>
      )}

      {displayError && (
        <div
          role="alert"
          className="mt-2.5 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200"
        >
          {displayError}
        </div>
      )}

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={combinedBusy}
          onClick={() => setShowAppConfig((prev) => !prev)}
          className="text-[11px] font-medium text-indigo-300 hover:underline disabled:opacity-50"
        >
          {showAppConfig
            ? t("Hide OAuth Config", "Tutup Pengaturan OAuth")
            : t("Edit OAuth App Config", "Ubah Aplikasi OAuth")}
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={handleCancel}
            className="k3-cta-secondary sapbot-press inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 font-semibold disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
            {t("Cancel", "Batal")}
          </button>
          <button
            type="submit"
            disabled={combinedBusy}
            className="sapbot-linear-cta sapbot-press inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 font-semibold transition disabled:opacity-50"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {awaitingBrowserOAuth || busy
              ? t("Waiting Browser Login...", "Menunggu Login Browser...")
              : !configured || showAppConfig
                ? t("Save & Sign In", "Simpan & Login OAuth")
                : isGoogle
                  ? t("Sign In with Google", "Login dengan Google")
                  : t("Sign In with LinkedIn", "Login dengan LinkedIn")}
          </button>
        </div>
      </div>
    </form>
  );
}
