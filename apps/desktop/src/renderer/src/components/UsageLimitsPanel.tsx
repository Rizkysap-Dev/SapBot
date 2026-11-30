import type { UsageLimitWindow, UsageSummary } from "@sapbot/contracts";
import { AlertCircle, CheckCircle2, Clock, Gauge, RefreshCw, Sparkles } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n";
import {
  formatCheckedAgo,
  formatResetCountdown,
  groupAccountsByProviderPool,
  windowEvenPaceLeftPercent,
  windowPaceStatus,
  windowRemainingPercent,
} from "../utils/usage-limits";

interface UsageLimitsPanelProps {
  usageSummary: UsageSummary | null;
  providers: Array<{ id: string; displayName?: string; name?: string }>;
  onRefreshLimits: () => Promise<void>;
  refreshing?: boolean;
}

function getFallbackWindows(acc: UsageSummary["byAccount"][number]): UsageLimitWindow[] {
  if (acc.usageLimits?.windows && acc.usageLimits.windows.length > 0) {
    return acc.usageLimits.windows;
  }
  if (acc.quotaUsedPercent !== null && acc.quotaUsedPercent !== undefined) {
    const mins = acc.quotaWindowMinutes ?? null;
    const kind = mins && mins <= 360 ? "session" : mins && mins <= 10_080 ? "weekly" : "other";
    const label =
      kind === "session" && mins
        ? `${Math.max(1, Math.round(mins / 60))}-hour`
        : kind === "weekly"
          ? "Weekly"
          : "Quota";
    return [
      {
        id: "primary",
        kind,
        label,
        usedPercent: Math.max(0, Math.min(100, acc.quotaUsedPercent)),
        resetsAt: acc.quotaResetsAt ?? null,
        windowDurationMins: mins,
      },
    ];
  }
  return [];
}

function progressTone(leftPct: number): {
  bar: string;
  text: string;
  pill: string;
} {
  if (leftPct <= 10) {
    return {
      bar: "bg-rose-500/80",
      text: "text-rose-300",
      pill: "border-rose-500/40 bg-rose-500/10 text-rose-300",
    };
  }
  if (leftPct <= 30) {
    return {
      bar: "bg-amber-400/85",
      text: "text-amber-300",
      pill: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    };
  }
  return {
    bar: "bg-emerald-400/85",
    text: "text-emerald-300",
    pill: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  };
}

export function UsageLimitsPanel({
  usageSummary,
  providers,
  onRefreshLimits,
  refreshing = false,
}: UsageLimitsPanelProps): React.JSX.Element {
  const { t } = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const providerLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of providers) {
      map.set(p.id, p.displayName ?? p.name ?? p.id);
    }
    return map;
  }, [providers]);

  const pools = useMemo(
    () => groupAccountsByProviderPool(usageSummary?.byAccount ?? []),
    [usageSummary?.byAccount],
  );

  // Order providers with live quota windows first, then active/configured providers
  const sortedPools = useMemo(
    () =>
      [...pools].sort((a, b) => {
        if (a.hasWindows !== b.hasWindows) return a.hasWindows ? -1 : 1;
        return a.providerId.localeCompare(b.providerId);
      }),
    [pools],
  );

  return (
    <div className="sapbot-matte-card rounded-2xl border p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">
              {t("Subscription Usage & Rate Limits", "Kuota & Batas Langganan Live")}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            {t(
              "Live remaining quota, reset countdowns, and even-pace markers across your signed-in providers",
              "Sisa kuota live, hitung mundur reset, dan indikator pace rata per akun & provider",
            )}
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void onRefreshLimits()}
          className="inline-flex items-center gap-1.5 rounded-xl sapbot-matte-pill border px-3 py-1.5 text-xs text-slate-200 transition hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-sky-400" : ""}`} />
          {refreshing
            ? t("Checking limits...", "Mengecek kuota...")
            : t("Refresh Limits", "Periksa Kuota Live")}
        </button>
      </div>

      {sortedPools.length === 0 ? (
        <div className="rounded-xl sapbot-matte-inset border px-4 py-6 text-center text-xs text-slate-400">
          {t(
            "No provider accounts discovered yet. Click Sync Accounts to detect signed-in CLIs.",
            "Belum ada akun provider yang terdeteksi. Klik Sinkronkan Akun untuk memindai CLI yang login.",
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {sortedPools.map((pool) => {
            const displayName = providerLabelById.get(pool.providerId) ?? pool.providerId;
            const checkedAgo = formatCheckedAgo(pool.latestCheckedAt, nowMs);
            return (
              <div
                key={pool.providerId}
                className="sapbot-matte-inset flex flex-col gap-3 rounded-xl border p-3.5"
              >
                <div className="flex items-center justify-between gap-2 border-b border-white/5 pb-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-xs font-semibold text-white">{displayName}</span>
                    <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                      {pool.providerId}
                    </span>
                    {pool.accounts.length > 1 && (
                      <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                        {pool.accounts.length} {t("accounts", "akun")}
                      </span>
                    )}
                  </div>
                  {checkedAgo && (
                    <span className="flex shrink-0 items-center gap-1 text-[10px] text-slate-500">
                      <Clock className="h-3 w-3" />
                      {checkedAgo}
                    </span>
                  )}
                </div>

                <div className="space-y-3">
                  {pool.accounts.map((acc) => {
                    const windows = getFallbackWindows(acc);
                    const unavailableMsg = acc.usageLimits?.unavailableMessage ?? null;
                    return (
                      <div key={acc.accountId} className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-medium text-slate-200">
                              {acc.email ?? acc.label}
                            </span>
                            {acc.plan && (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                {acc.plan}
                              </span>
                            )}
                            {acc.isActive && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                {t("Active", "Aktif")}
                              </span>
                            )}
                          </div>
                          {acc.turns > 0 && (
                            <span className="font-mono text-[10px] text-slate-400">
                              {(acc.inputTokens + acc.outputTokens).toLocaleString()} tok ·{" "}
                              {acc.costUsd > 0
                                ? `~est. $${acc.costUsd.toFixed(4)}`
                                : t("Plan quota / $0", "Kuota langganan / $0")}
                            </span>
                          )}
                        </div>

                        {windows.length > 0 ? (
                          <div className="space-y-2">
                            {windows.map((win) => {
                              const leftPct = windowRemainingPercent(win);
                              const resetStr = formatResetCountdown(win.resetsAt, nowMs);
                              const resetClock = win.resetsAt
                                ? new Date(win.resetsAt).toLocaleString([], {
                                    month: "short",
                                    day: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })
                                : null;
                              const evenPaceLeft = windowEvenPaceLeftPercent(win, nowMs);
                              const pace = windowPaceStatus(win, nowMs);
                              const tone = progressTone(leftPct);

                              return (
                                <div key={win.id} className="space-y-1">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      <span className="truncate font-medium text-slate-300">{win.label}</span>
                                      {pace && (
                                        <span
                                          title={
                                            evenPaceLeft !== null
                                              ? t(
                                                  `Even pace: ${evenPaceLeft}% left by now`,
                                                  `Pace rata: seharusnya tersisa ${evenPaceLeft}%`,
                                                )
                                              : undefined
                                          }
                                          className={`rounded border px-1 py-0.2 text-[9px] font-medium ${
                                            pace === "ahead"
                                              ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                                              : pace === "under"
                                                ? "border-sky-500/35 bg-sky-500/10 text-sky-300"
                                                : "border-slate-700 bg-slate-800/80 text-slate-400"
                                          }`}
                                        >
                                          {pace === "ahead"
                                            ? t("Fast burn", "Cepat habis")
                                            : pace === "under"
                                              ? t("Under pace", "Hemat")
                                              : t("On pace", "Stabil")}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                                      {resetStr && (
                                        <span
                                          title={resetClock ?? undefined}
                                          className="text-[10px] text-slate-400"
                                        >
                                          ↻ {resetStr}
                                        </span>
                                      )}
                                      <span className={`font-semibold ${tone.text}`}>
                                        {leftPct}% {t("left", "tersisa")}
                                      </span>
                                    </div>
                                  </div>

                                  <div
                                    className="relative h-2 w-full overflow-hidden rounded-full bg-slate-800/90"
                                    title={`${win.label}: ${leftPct}% ${t("left", "tersisa")} (${Math.round(win.usedPercent)}% ${t("used", "terpakai")})${
                                      evenPaceLeft !== null
                                        ? ` · ${t("Even pace", "Pace rata")}: ${evenPaceLeft}%`
                                        : ""
                                    }${resetClock ? ` · ${t("Resets", "Reset")} ${resetClock}` : ""}`}
                                  >
                                    <div
                                      style={{ width: `${leftPct}%` }}
                                      className={`h-full rounded-full transition-[width] duration-300 ${tone.bar}`}
                                    />
                                    {evenPaceLeft !== null && (
                                      <div
                                        style={{ left: `${evenPaceLeft}%` }}
                                        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white/85 shadow-[0_0_4px_rgba(255,255,255,0.6)]"
                                      />
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 rounded-lg border border-slate-800/80 bg-slate-900/50 px-2.5 py-1.5 text-[11px] text-slate-400">
                            {acc.usageLimits?.unavailableReason === "probeFailed" ? (
                              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                            )}
                            <span className="truncate">
                              {unavailableMsg ??
                                t(
                                  "No subscription quota windows reported for this account.",
                                  "Tidak ada jendela kuota langganan untuk akun ini.",
                                )}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
