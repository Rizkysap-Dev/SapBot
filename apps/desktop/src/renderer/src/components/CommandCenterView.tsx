import type { Agent, CommandCenterOverview } from "@sapbot/contracts";
import {
  Activity,
  FlaskConical,
  Globe,
  Lock,
  MessageSquare,
  Network,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Unlock,
  Users,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { DailyBriefPanel } from "./DailyBriefPanel";
import { EvalSuitePanel } from "./EvalSuitePanel";
import { K3Checkbox } from "./K3Primitives.js";
import { MemoryGraphPanel } from "./MemoryGraphPanel";
import { MultiHostCockpitPanel } from "./MultiHostCockpitPanel";
import { SwarmMissionControlPanel } from "./SwarmMissionControlPanel";
import { K3EqualizerBar, K3MetricStrip, K3SegmentControl, K3StatusDot } from "./ui/HorizonPrimitives";

interface CommandCenterViewProps {
  agents: Agent[];
  onOpenAgentChat: (agentId: string) => void;
  onFlash: (msg: string) => void;
}

export function CommandCenterView({
  agents,
  onOpenAgentChat,
  onFlash,
}: CommandCenterViewProps): React.JSX.Element {
  const onFlashRef = useRef(onFlash);
  onFlashRef.current = onFlash;
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<
    "overview" | "brief" | "multi-host" | "swarm" | "evals" | "memory-graph"
  >("overview");
  const [overview, setOverview] = useState<CommandCenterOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [isVisible, setIsVisible] = useState(() =>
    typeof document !== "undefined" ? !document.hidden : true,
  );
  const [busyEstop, setBusyEstop] = useState(false);
  const [releasingLeaseId, setReleasingLeaseId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      setLoadError(null);
      const next = await window.sapbot.getCommandCenterOverview();
      setOverview(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLoadError(msg);
      onFlashRef.current(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => {
      setIsVisible(!document.hidden);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Pause background polling automatically whenever tab is switched away or window is hidden
  useEffect(() => {
    if (!autoRefresh || activeTab !== "overview" || !isVisible) return;
    const timer = window.setInterval(() => {
      void loadOverview();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, activeTab, isVisible, loadOverview]);

  useEffect(() => setConfirmRelease(false), [overview?.estop.engagedAt, activeTab]);
  const handleToggleEstop = async () => {
    if (!overview || busyEstop) return;
    setBusyEstop(true);
    try {
      if (overview.estop.engaged) {
        if (!confirmRelease) return;
        setConfirmRelease(false);
        const status = await window.sapbot.releaseEmergencyStop();
        if (status.engaged)
          throw new Error(t("Emergency Stop is still active.", "Penghentian darurat masih aktif."));
        onFlash(t("Emergency Stop released.", "Emergency Stop dinonaktifkan."));
      } else {
        setConfirmRelease(false);
        await window.sapbot.engageEmergencyStop({
          reason: "Triggered from Command Center",
          abortActiveRuns: true,
        });
        onFlash(t("Emergency Stop engaged.", "Emergency Stop diaktifkan."));
      }
      await loadOverview();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyEstop(false);
    }
  };

  const handleReleaseLease = async (leaseId: string) => {
    setReleasingLeaseId(leaseId);
    try {
      await window.sapbot.releaseTaskLease(leaseId);
      onFlash(t("Task lease released.", "Task lease dilepaskan."));
      await loadOverview();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setReleasingLeaseId(null);
    }
  };

  const runningAgentsCount = overview?.agents.filter((a) => a.status === "running").length ?? 0;

  return (
    <div className="space-y-5">
      {/* Sub-navigation Tabs & Global Cockpit Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <K3SegmentControl<"overview" | "brief" | "multi-host" | "swarm" | "evals" | "memory-graph">
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              id: "overview",
              label: t("Live Cockpit", "Kokpit Live"),
              icon: <Activity className="h-3.5 w-3.5" />,
            },
            {
              id: "brief",
              label: t("Daily Brief", "Daily Brief"),
              icon: <Sun className="h-3.5 w-3.5" />,
            },
            {
              id: "multi-host",
              label: t("Multi-Host", "Multi-Host"),
              icon: <Globe className="h-3.5 w-3.5" />,
            },
            {
              id: "swarm",
              label: t("Swarm & BYOA", "Swarm & BYOA"),
              icon: <Users className="h-3.5 w-3.5" />,
            },
            {
              id: "evals",
              label: t("Eval Suite", "Suite Eval"),
              icon: <FlaskConical className="h-3.5 w-3.5" />,
            },
            {
              id: "memory-graph",
              label: t("Memory Graph", "Peta Memori"),
              icon: <Network className="h-3.5 w-3.5" />,
            },
          ]}
        />

        {activeTab === "overview" ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="k3-surface flex items-center px-2.5 py-1.5">
              <K3Checkbox
                checked={autoRefresh}
                onChange={setAutoRefresh}
                label={t("Auto 6s", "Otomatis 6dtk")}
                className="text-xs text-[var(--k3-text-secondary)]"
              />
            </div>

            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading}
              className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{t("Refresh", "Muat Ulang")}</span>
            </button>

            {overview?.estop.engaged && !confirmRelease ? (
              <button
                type="button"
                onClick={() => setConfirmRelease(true)}
                disabled={busyEstop || !overview}
                className="k3-cta-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{t("Release ESTOP", "Lepas ESTOP")}</span>
              </button>
            ) : overview?.estop.engaged && confirmRelease ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleToggleEstop()}
                  disabled={busyEstop || !overview}
                  className="k3-cta-danger inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold transition"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  <span>{t("Confirm release", "Konfirmasi pelepasan")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRelease(false)}
                  className="k3-cta-secondary px-2.5 py-1.5 text-xs"
                >
                  {t("Cancel", "Batal")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleToggleEstop()}
                disabled={busyEstop || !overview}
                className="k3-cta-danger inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold transition"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>{t("Engage ESTOP", "Aktifkan ESTOP")}</span>
              </button>
            )}
          </div>
        ) : null}
      </div>

      {activeTab === "brief" ? (
        <DailyBriefPanel onFlash={onFlash} />
      ) : activeTab === "multi-host" ? (
        <MultiHostCockpitPanel onFlash={onFlash} />
      ) : activeTab === "swarm" ? (
        <SwarmMissionControlPanel agents={agents} onFlash={onFlash} />
      ) : activeTab === "evals" ? (
        <EvalSuitePanel agents={agents} onFlash={onFlash} />
      ) : activeTab === "memory-graph" ? (
        <MemoryGraphPanel agents={agents} />
      ) : !overview ? (
        loadError ? (
          <div role="alert" className="k3-pane space-y-3 p-6 text-center text-xs">
            <p className="text-[var(--k3-status-danger)]">{loadError}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void loadOverview();
              }}
              className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{t("Retry", "Coba Lagi")}</span>
            </button>
          </div>
        ) : (
          <div className="k3-pane p-8 text-center text-xs text-[var(--k3-text-secondary)]">
            {t("Loading Command Center overview...", "Memuat ringkasan Pusat Komando...")}
          </div>
        )
      ) : (
        <div className="space-y-5">
          {/* Top Editorial Telemetry Bar */}
          <div className="k3-pane px-5 py-1">
            <K3MetricStrip
              className="border-y-0"
              items={[
                {
                  label: t("Agents Fleet", "Armada Agen"),
                  value: `${runningAgentsCount} / ${overview.agents.length} · ${overview.queues.pending} ${t("queued", "antre")}`,
                  mono: true,
                  tone: runningAgentsCount > 0 ? "healthy" : "muted",
                },
                {
                  label: t("Monthly Budget", "Anggaran Bulan Ini"),
                  value:
                    overview.budget.limitUsd > 0
                      ? `$${overview.budget.spentUsd.toFixed(2)} / $${overview.budget.limitUsd.toFixed(0)} (${overview.budget.percentUsed}%)`
                      : `$${overview.budget.spentUsd.toFixed(2)}`,
                  mono: true,
                  tone:
                    overview.budget.status === "exceeded"
                      ? "danger"
                      : overview.budget.status === "warning"
                        ? "warning"
                        : "healthy",
                },
                {
                  label: t("Leases & Bridges", "Lease & Bridge"),
                  value: `${overview.leaseSummary.active} ${t("leases", "lease")} · ${overview.bridges.connected}/${overview.bridges.total} bridges`,
                  mono: true,
                },
                {
                  label: t("Host Telemetry", "Telemetri Host"),
                  value: `${overview.systemMetrics.usedMemoryPercent}% RAM · ${overview.systemMetrics.cpuCores}c · ${overview.routines.enabled} cron`,
                  mono: true,
                },
              ]}
            />
          </div>

          {/* Agent Matrix */}
          <section className="k3-pane p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="k3-eyebrow">
                {t("Agent Status & Activity Matrix", "Matriks Status & Aktivitas Agen")}
              </h2>
              <span className="font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                {t("Updated", "Diperbarui")} {new Date(overview.generatedAt).toLocaleTimeString()}
              </span>
            </div>
            {overview.agents.length === 0 ? (
              <div className="k3-surface rounded-2xl p-6 text-center">
                <p className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("No agents deployed on this host yet", "Belum ada agen yang dibuat di host ini")}
                </p>
                <p className="mt-1 text-[11px] text-[var(--k3-text-secondary)]">
                  {t(
                    "Create an agent from the sidebar or import a setup bundle to monitor live status, queues, and budgets here.",
                    "Buat agen dari sidebar atau impor bundel setup untuk memantau status aktif, antrean, dan anggaran di sini.",
                  )}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {overview.agents.map((ag) => (
                  <div key={ag.id} className="k3-surface flex flex-col justify-between p-3.5">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <K3StatusDot
                              tone={
                                ag.status === "running"
                                  ? "healthy"
                                  : ag.status === "error"
                                    ? "danger"
                                    : "muted"
                              }
                              pulse={ag.status === "running"}
                            />
                            <span className="truncate text-[13px] font-semibold text-[var(--k3-text-primary)]">
                              {ag.name}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate pl-4 font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                            {ag.providerId} · {ag.model}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onOpenAgentChat(ag.id)}
                          className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 px-2.5 py-1 text-[11px] font-medium"
                        >
                          <MessageSquare className="h-3 w-3" />
                          <span>{t("Chat", "Chat")}</span>
                        </button>
                      </div>

                      <div className="mt-2.5 flex flex-wrap gap-2 pl-4 font-mono text-[10.5px] text-[var(--k3-text-secondary)]">
                        <span>
                          {t("Mem", "Mem")}: {ag.memoryCount}
                        </span>
                        <span>·</span>
                        <span>
                          {t("Queue", "Antre")}: {ag.queuedCount}
                        </span>
                        <span>·</span>
                        <span>
                          {t("Leases", "Lease")}: {ag.activeLeasesCount}
                        </span>
                      </div>
                    </div>

                    {ag.monthlyBudgetUsd > 0 ? (
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--k3-border-subtle)] pt-2.5">
                        <K3EqualizerBar
                          percent={ag.budget.percentUsed}
                          totalTicks={14}
                          tone={
                            ag.budget.status === "exceeded"
                              ? "danger"
                              : ag.budget.status === "warning"
                                ? "warning"
                                : "healthy"
                          }
                        />
                        <span className="font-mono text-[10.5px] text-[var(--k3-text-secondary)] tabular-nums">
                          ${ag.budget.spentUsd.toFixed(2)} / ${ag.monthlyBudgetUsd.toFixed(0)}
                        </span>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Task Leases + Recent Audit Log Split */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Active & Recent Task Leases */}
            <section className="k3-pane overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-4 py-3">
                <div className="flex items-center gap-2">
                  <Lock className="h-3.5 w-3.5 text-[color:var(--k3-status-accent)]" />
                  <h2 className="text-xs font-semibold text-[var(--k3-text-primary)]">
                    {t("Task Leases & Concurrency", "Task Lease & Konkurensi")}
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-[var(--k3-text-secondary)]">
                  {overview.leaseSummary.active} {t("active", "aktif")} · {overview.leaseSummary.completed}{" "}
                  {t("done", "selesai")}
                </span>
              </div>

              {overview.leases.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--k3-text-tertiary)]">
                  {t("No task leases recorded yet.", "Belum ada task lease yang tercatat.")}
                </div>
              ) : (
                <div className="max-h-72 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
                  {overview.leases.slice(0, 20).map((lease) => (
                    <div
                      key={lease.id}
                      className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <K3StatusDot
                            tone={
                              lease.status === "claimed"
                                ? "healthy"
                                : lease.status === "completed"
                                  ? "muted"
                                  : "warning"
                            }
                          />
                          <span className="truncate font-medium text-[var(--k3-text-primary)]">
                            {lease.title || lease.taskKey}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                            {lease.status}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate pl-4 font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                          {lease.namespace}/{lease.taskKey} ·{" "}
                          {lease.holderAgentName || lease.holderAgentId || "unassigned"}
                        </div>
                      </div>

                      {lease.status === "claimed" ? (
                        <button
                          type="button"
                          onClick={() => void handleReleaseLease(lease.id)}
                          disabled={releasingLeaseId === lease.id}
                          className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          <Unlock className="h-3 w-3 text-[#FF9829]" />
                          <span>{t("Release", "Lepas")}</span>
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Audit Stream */}
            <section className="k3-pane overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-4 py-3">
                <h2 className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("Recent Audit Stream", "Log Audit Terbaru")}
                </h2>
                <span className="font-mono text-[11px] text-[var(--k3-text-tertiary)]">
                  {overview.recentAuditLogs.length} {t("events", "event")}
                </span>
              </div>

              {overview.recentAuditLogs.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--k3-text-tertiary)]">
                  {t("No audit events yet.", "Belum ada event audit.")}
                </div>
              ) : (
                <div className="max-h-72 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
                  {overview.recentAuditLogs.map((log) => (
                    <div key={log.id} className="px-4 py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10.5px] font-semibold uppercase text-[color:var(--k3-status-accent)]">
                          {log.category}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                          {new Date(log.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="mt-0.5 font-medium text-[var(--k3-text-primary)]">{log.action}</div>
                      {log.detail ? (
                        <div className="mt-0.5 truncate text-[11px] text-[var(--k3-text-secondary)]">
                          {log.actor}: {log.detail}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
