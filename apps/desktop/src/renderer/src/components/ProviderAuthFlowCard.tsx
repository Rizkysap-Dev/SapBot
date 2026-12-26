import type { ProviderAuthFlowState } from "@sapbot/contracts";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Send,
  Terminal,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";

interface ProviderAuthFlowCardProps {
  flow: ProviderAuthFlowState | null;
  compact?: boolean;
  onRefresh?: () => void;
  onSelectAuthMethod?: (methodId: string) => void;
  onSubmitted?: (updatedFlow?: ProviderAuthFlowState) => void;
  onCancelled?: () => void;
  onDismiss?: () => void;
  onTerminalFallback?: () => void;
}

export function ProviderAuthFlowCard({
  flow,
  compact = false,
  onRefresh,
  onSelectAuthMethod,
  onSubmitted,
  onCancelled,
  onDismiss,
  onTerminalFallback,
}: ProviderAuthFlowCardProps) {
  const { t } = useI18n();
  const [callbackInput, setCallbackInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showOutputTail, setShowOutputTail] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [relayListeningPort, setRelayListeningPort] = useState<number | null>(null);
  const codeTimerRef = useRef<number | null>(null);
  const urlTimerRef = useRef<number | null>(null);
  const autoOpenedUrlRef = useRef<string | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const scrolledFlowIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!flow || flow.phase === "idle" || scrolledFlowIdRef.current === flow.flowId) {
      return;
    }
    scrolledFlowIdRef.current = flow.flowId;
    cardRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [flow?.flowId, flow?.phase]);

  useEffect(() => {
    return () => {
      if (codeTimerRef.current !== null) window.clearTimeout(codeTimerRef.current);
      if (urlTimerRef.current !== null) window.clearTimeout(urlTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const port = flow?.loopbackPort ?? null;
    const active =
      flow &&
      flow.phase === "waiting_browser" &&
      flow.acceptsCallbackUrl &&
      typeof port === "number" &&
      port >= 1024;
    if (!active || !port || !window.sapbot.awaitOAuthLoopbackRelay) {
      setRelayListeningPort(null);
      return;
    }

    let cancelled = false;
    setRelayListeningPort(port);
    void window.sapbot
      .awaitOAuthLoopbackRelay(port)
      .then(async (relayRes) => {
        if (cancelled) return;
        setRelayListeningPort(null);
        if (relayRes.ok && relayRes.callbackUrl) {
          const submitted = await window.sapbot.submitProviderAuthCallback(flow.flowId, relayRes.callbackUrl);
          if (!submitted.ok && !cancelled) {
            setLocalError(submitted.message);
          }
          onSubmitted?.(submitted.flow);
          onRefresh?.();
        }
      })
      .catch(() => {
        if (!cancelled) setRelayListeningPort(null);
      });

    return () => {
      cancelled = true;
      setRelayListeningPort(null);
      void window.sapbot.cancelOAuthLoopbackRelay?.(port).catch(() => {});
    };
  }, [flow?.flowId, flow?.phase, flow?.acceptsCallbackUrl, flow?.loopbackPort]);

  useEffect(() => {
    const targetUrl = flow?.verificationUri ?? flow?.authorizationUrl ?? null;
    if (
      flow?.mode !== "browser" ||
      (flow.phase !== "waiting_browser" && flow.phase !== "waiting_device_code") ||
      flow.browserOpenedOnHost ||
      !targetUrl ||
      !window.sapbot.openExternalUrl
    ) {
      return;
    }
    const openKey = `${flow.flowId}:${targetUrl}`;
    if (autoOpenedUrlRef.current === openKey) {
      return;
    }
    autoOpenedUrlRef.current = openKey;
    void window.sapbot.openExternalUrl(targetUrl).catch(() => {
      // Fall back cleanly to manual "Open Browser" button if OS launch fails
    });
  }, [
    flow?.flowId,
    flow?.mode,
    flow?.phase,
    flow?.browserOpenedOnHost,
    flow?.authorizationUrl,
    flow?.verificationUri,
  ]);

  if (!flow || flow.phase === "idle") {
    return null;
  }

  const isRunning =
    flow.phase === "starting" ||
    flow.phase === "waiting_browser" ||
    flow.phase === "waiting_device_code" ||
    flow.phase === "waiting_input" ||
    flow.phase === "verifying";

  const showCallbackInput =
    isRunning &&
    (flow.acceptsCallbackUrl ||
      flow.acceptsInput ||
      flow.phase === "waiting_browser" ||
      flow.phase === "waiting_input");

  const handleCopyCode = async () => {
    if (!flow.userCode) return;
    try {
      await navigator.clipboard.writeText(flow.userCode);
      setCopiedCode(true);
      if (codeTimerRef.current !== null) window.clearTimeout(codeTimerRef.current);
      codeTimerRef.current = window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleCopyUrl = async () => {
    const targetUrl = flow.verificationUri ?? flow.authorizationUrl;
    if (!targetUrl) return;
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopiedUrl(true);
      if (urlTimerRef.current !== null) window.clearTimeout(urlTimerRef.current);
      urlTimerRef.current = window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard error
    }
  };

  const handleOpenBrowser = async () => {
    const targetUrl = flow.verificationUri ?? flow.authorizationUrl;
    if (!targetUrl) return;
    setLocalError(null);
    try {
      await window.sapbot.openExternalUrl(targetUrl);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : t("Failed to open sign-in URL in browser.", "Gagal membuka URL login di peramban."),
      );
    }
  };

  const handleSubmitCallback = async () => {
    const trimmed = callbackInput.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setLocalError(null);
    try {
      const res = await window.sapbot.submitProviderAuthCallback(flow.flowId, trimmed);
      if (!res.ok) {
        setLocalError(res.message);
      } else {
        setCallbackInput("");
      }
      onSubmitted?.(res.flow);
      onRefresh?.();
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : t("Failed to submit callback URL or code.", "Gagal mengirim URL callback atau kode."),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setLocalError(null);
    try {
      await window.sapbot.cancelProviderAuthFlow(flow.flowId);
      onCancelled?.();
      onRefresh?.();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : t("Failed to cancel sign-in flow.", "Gagal membatalkan login."),
      );
    }
  };

  const phaseBadge = () => {
    switch (flow.phase) {
      case "starting":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t("Starting Sign-In...", "Memulai Proses Masuk...")}
          </span>
        );
      case "waiting_device_code":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
            <KeyRound className="h-3 w-3" />
            {t("Enter Device Code in Browser", "Masukkan Kode Perangkat di Browser")}
          </span>
        );
      case "waiting_browser":
      case "waiting_input":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t("Waiting for Browser Sign-In", "Menunggu Login di Browser")}
          </span>
        );
      case "verifying":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t("Verifying Account & Subscription...", "Memverifikasi Akun & Langganan...")}
          </span>
        );
      case "succeeded":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            {t("Account Connected", "Akun Terhubung")}
          </span>
        );
      case "failed":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300">
            <AlertTriangle className="h-3.5 w-3.5" />
            {t("Sign-In Needs Attention", "Login Memerlukan Perhatian")}
          </span>
        );
      case "cancelled":
        return (
          <span className="k3-surface inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-[color:var(--k3-text-secondary)]">
            {t("Cancelled", "Dibatalkan")}
          </span>
        );
      default:
        return null;
    }
  };

  const targetUrl = flow.verificationUri ?? flow.authorizationUrl;

  return (
    <div
      ref={cardRef}
      className={`k3-surface mt-2.5 text-xs text-[var(--k3-text-primary)] ${compact ? "p-3" : "p-3.5"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {phaseBadge()}
          {relayListeningPort && (
            <span className="font-mono text-[10.5px] text-[var(--k3-text-secondary)]">
              · {t(`Callback :${relayListeningPort}`, `Callback :${relayListeningPort}`)}
            </span>
          )}
          {(flow.verifiedAccountEmail || flow.verifiedAccountLabel) && (
            <span className="font-mono text-[11px] font-semibold text-[#2CE58B]">
              · {flow.verifiedAccountEmail ?? flow.verifiedAccountLabel}
              {flow.verifiedAccountPlan ? ` (${flow.verifiedAccountPlan})` : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isRunning && onTerminalFallback && flow.mode !== "terminal" && (
            <button
              type="button"
              onClick={onTerminalFallback}
              className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium"
            >
              <Terminal className="h-3 w-3 text-[#3B9EFF]" />
              {t("Open in Terminal", "Buka di Terminal")}
            </button>
          )}
          {isRunning ? (
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
            >
              <X className="h-3 w-3" />
              {t("Cancel", "Batal")}
            </button>
          ) : (
            onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                aria-label={t("Dismiss auth status", "Tutup status masuk")}
                className="rounded-lg p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )
          )}
        </div>
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--k3-text-secondary)]">{flow.message}</p>

      {/* ACP / Provider Auth Methods */}
      {flow.authMethods.length > 0 && (
        <div className="mt-2.5 space-y-1.5 rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-3 py-2">
          <div className="k3-eyebrow">{t("Available Sign-In Methods", "Metode Masuk Tersedia")}</div>
          <div className="flex flex-wrap gap-1.5">
            {flow.authMethods.map((method) => (
              <button
                key={method.id}
                type="button"
                disabled={!onSelectAuthMethod}
                onClick={() => onSelectAuthMethod?.(method.id)}
                title={method.description ?? method.id}
                className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[10.5px] disabled:cursor-default disabled:opacity-80"
              >
                <span className="font-semibold">{method.name}</span>
                <span className="font-mono text-[9.5px] text-[var(--k3-text-tertiary)]">({method.type})</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Device Code OTP Box */}
      {flow.userCode && isRunning && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--k3-border-strong)] bg-[var(--k3-bg-sidebar)] px-3.5 py-2.5">
          <div>
            <div className="k3-eyebrow text-[#FF9829]">
              {t("One-Time Verification Code", "Kode Verifikasi Sekali Pakai")}
            </div>
            <div className="mt-0.5 font-mono text-base font-bold tracking-widest text-[var(--k3-text-primary)]">
              {flow.userCode}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium"
            >
              {copiedCode ? (
                <Check className="h-3.5 w-3.5 text-[#2CE58B]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedCode ? t("Copied!", "Tersalin!") : t("Copy Code", "Salin Kode")}
            </button>
            {targetUrl && (
              <button
                type="button"
                onClick={() => void handleOpenBrowser()}
                className="k3-cta-primary inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {t("Open Verification Page", "Buka Halaman Verifikasi")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Waiting for OAuth URL notice */}
      {!targetUrl &&
        !flow.userCode &&
        isRunning &&
        flow.mode === "browser" &&
        flow.phase === "waiting_browser" && (
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-2.5 py-1.5 text-[10.5px] text-[var(--k3-text-secondary)]">
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-400" />
            <span>
              {t(
                "Waiting for sign-in link from CLI. If nothing opens after a few seconds, check CLI Output below or cancel and retry.",
                "Menunggu tautan login dari CLI. Jika belum terbuka setelah beberapa detik, cek Output CLI di bawah atau batalkan lalu coba lagi.",
              )}
            </span>
          </div>
        )}

      {/* OAuth Authorization URL Actions */}
      {targetUrl && !flow.userCode && isRunning && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-2.5 py-1.5">
          <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[var(--k3-text-tertiary)]">
            {targetUrl}
          </span>
          <button
            type="button"
            onClick={() => void handleCopyUrl()}
            className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium"
          >
            {copiedUrl ? <Check className="h-3 w-3 text-[#2CE58B]" /> : <Copy className="h-3 w-3" />}
            {copiedUrl ? t("Copied", "Disalin") : t("Copy Link", "Salin Link")}
          </button>
          <button
            type="button"
            onClick={() => void handleOpenBrowser()}
            className="k3-cta-primary inline-flex items-center gap-1 px-2.5 py-1 text-[10px]"
          >
            <ExternalLink className="h-3 w-3" />
            {t("Open Browser", "Buka Browser")}
          </button>
        </div>
      )}

      {/* Callback URL / Authorization Code Forwarder */}
      {showCallbackInput && (
        <div className="mt-2.5 space-y-1.5 border-t border-[var(--k3-border-subtle)] pt-2.5">
          <label
            htmlFor={`provider-auth-input-${flow.flowId}`}
            className="block text-[10.5px] font-medium text-[var(--k3-text-secondary)]"
          >
            {flow.inputPrompt ??
              t(
                "Paste callback URL or authorization code from browser:",
                "Tempel URL callback atau kode otorisasi dari browser:",
              )}
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id={`provider-auth-input-${flow.flowId}`}
              type="text"
              value={callbackInput}
              onChange={(e) => setCallbackInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && !submitting) {
                  e.preventDefault();
                  void handleSubmitCallback();
                }
              }}
              placeholder={
                flow.acceptsInput && !flow.acceptsCallbackUrl
                  ? t(
                      "Paste authorization code or callback URL (https://...)",
                      "Tempel kode otorisasi atau URL callback (https://...)",
                    )
                  : t(
                      "http://localhost:.../auth/callback?code=... or auth code",
                      "http://localhost:.../auth/callback?code=... atau kode otorisasi",
                    )
              }
              className="k3-input min-w-0 flex-1 px-2.5 py-1.5 font-mono text-[11px]"
            />
            <button
              type="button"
              disabled={submitting || !callbackInput.trim()}
              onClick={() => void handleSubmitCallback()}
              className="k3-cta-primary inline-flex shrink-0 items-center gap-1 px-3 py-1.5 text-[11px] disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
              {t("Complete Login", "Selesaikan Login")}
            </button>
          </div>
        </div>
      )}

      {(localError || (flow.phase === "failed" && flow.errorHint && flow.errorHint !== flow.message)) && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-[#F05252]/35 bg-[#F05252]/10 px-2.5 py-1.5 text-[11px] text-[#F05252]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{localError ?? flow.errorHint}</span>
        </div>
      )}

      {/* Collapsible CLI Output Tail */}
      {flow.outputTail.trim().length > 0 && (
        <div className="mt-2 border-t border-[var(--k3-border-subtle)] pt-1.5">
          <button
            type="button"
            aria-expanded={showOutputTail}
            onClick={() => setShowOutputTail((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          >
            {showOutputTail ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            {showOutputTail
              ? t("Hide CLI Output", "Sembunyikan Output CLI")
              : t("Show CLI Output", "Tampilkan Output CLI")}
          </button>
          {showOutputTail && (
            <pre className="mt-1.5 max-h-36 overflow-auto rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap text-[var(--k3-text-secondary)]">
              {flow.outputTail}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
