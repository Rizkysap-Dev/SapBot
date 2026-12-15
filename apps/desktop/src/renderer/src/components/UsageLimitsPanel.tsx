import type { UsageLimitWindow, UsageSummary } from "@sapbot/contracts";
import { AlertCircle, Clock, Gauge, RefreshCw, Sparkles } from "lucide-react";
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
import { K3EqualizerBar, K3StatusDot } from "./ui/HorizonPrimitives";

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
    <div className="k3-pane p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-[#3B9EFF]" />
            <h2 className="text-sm font-semibold text-[var(--k3-text-primary)]">
              {t("Subscription Usage & Rate Limits", "Kuota & Batas Langganan Live")}
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-[var(--k3-text-secondary)]">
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
          className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-[#3B9EFF]" : ""}`} />
          {refreshing
            ? t("Checking limits...", "Mengecek kuota...")
            : t("Refresh Limits", "Periksa Kuota Live")}
        </button>
      </div>

      {sortedPools.length === 0 ? (
        <div className="k3-surface px-4 py-6 text-center text-xs text-[var(--k3-text-tertiary)]">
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
              <div key={pool.providerId} className="k3-surface flex flex-col gap-3 p-4">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] pb-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--k3-text-primary)]">{displayName}</span>
                    <span className="font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                      {pool.providerId}
                    </span>
                    {pool.accounts.length > 1 && (
                      <span className="font-mono text-[10.5px] text-[var(--k3-text-secondary)]">
                        · {pool.accounts.length} {t("accounts", "akun")}
                      </span>
                    )}
                  </div>
                  {checkedAgo && (
                    <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-[var(--k3-text-tertiary)]">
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
                          <div className="flex min-w-0 items-center gap-2">
                            <K3StatusDot tone={acc.isActive ? "healthy" : "muted"} className="h-1.5 w-1.5" />
                            <span className="truncate font-medium text-[var(--k3-text-primary)]">
                              {acc.email ?? acc.label}
                            </span>
                            {acc.plan && (
                              <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                                {acc.plan}
                              </span>
                            )}
                          </div>
                          {acc.turns > 0 && (
                            <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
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
                              const eqTone = leftPct <= 10 ? "danger" : leftPct <= 30 ? "warning" : "healthy";

                              return (
                                <div key={win.id} className="space-y-1">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span className="truncate font-medium text-[var(--k3-text-secondary)]">
                                        {win.label}
                                      </span>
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
                                          className={`font-mono text-[10px] ${
                                            pace === "ahead"
                                              ? "text-[#FF9829]"
                                              : pace === "under"
                                                ? "text-[#3B9EFF]"
                                                : "text-[var(--k3-text-tertiary)]"
                                          }`}
                                        >
                                          ·{" "}
                                          {pace === "ahead"
                                            ? t("Fast burn", "Cepat habis")
                                            : pace === "under"
                                              ? t("Under pace", "Hemat")
                                              : t("On pace", "Stabil")}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2.5 font-mono text-[11px]">
                                      {resetStr && (
                                        <span
                                          title={resetClock ?? undefined}
                                          className="inline-flex items-center gap-1 text-[10px] text-[var(--k3-text-tertiary)]"
                                        >
                                          <RefreshCw className="h-2.5 w-2.5 shrink-0" />
                                          <span>{resetStr}</span>
                                        </span>
                                      )}
                                      <K3EqualizerBar percent={leftPct} totalTicks={14} tone={eqTone} />
                                      <span className={`font-semibold tabular-nums ${tone.text}`}>
                                        {leftPct}% {t("left", "tersisa")}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-2.5 py-1.5 text-[11px] text-[var(--k3-text-secondary)]">
                            {acc.usageLimits?.unavailableReason === "probeFailed" ? (
                              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#FF9829]" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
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
