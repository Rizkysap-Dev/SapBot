import type { Agent, CommandCenterOverview } from "@sapbot/contracts";
import {
  Activity,
  Bot,
  Cpu,
  Database,
  DollarSign,
  Lock,
  MessageSquare,
  Network,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Workflow,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { MemoryGraphPanel } from "./MemoryGraphPanel";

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
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<"overview" | "memory-graph">("overview");
  const [overview, setOverview] = useState<CommandCenterOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [isVisible, setIsVisible] = useState(() =>
    typeof document !== "undefined" ? !document.hidden : true,
  );
  const [busyEstop, setBusyEstop] = useState(false);
  const [releasingLeaseId, setReleasingLeaseId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const next = await window.sapbot.getCommandCenterOverview();
      setOverview(next);
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [onFlash]);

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

  const handleToggleEstop = async () => {
    if (!overview || busyEstop) return;
    setBusyEstop(true);
    try {
      if (overview.estop.engaged) {
        await window.sapbot.releaseEmergencyStop();
        onFlash(t("Emergency Stop released.", "Emergency Stop dinonaktifkan."));
      } else {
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
        <div className="flex items-center gap-1 rounded-xl border border-slate-800/90 bg-slate-900/70 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "overview"
                ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>{t("Live Cockpit", "Kokpit Live")}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("memory-graph")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeTab === "memory-graph"
                ? "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Network className="h-3.5 w-3.5" />
            <span>{t("Memory Graph", "Peta Memori")}</span>
          </button>
        </div>

        {activeTab === "overview" ? (
          <div className="flex flex-wrap items-center gap-2">
            {overview ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-400">
                <Database className="h-3 w-3 text-emerald-400" />
                <span>
                  {overview.usedWalSideReader
                    ? t("WAL Side Reader Active", "WAL Side Reader Aktif")
                    : t("Direct Snapshot", "Snapshot Langsung")}
                </span>
              </span>
            ) : null}

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="accent-emerald-500"
              />
              <span>{t("Auto 6s", "Otomatis 6dtk")}</span>
            </label>

            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading}
              className="sapbot-matte-pill inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{t("Refresh", "Muat Ulang")}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleToggleEstop()}
              disabled={busyEstop || !overview}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                overview?.estop.engaged
                  ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                  : "border-rose-500/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
              }`}
            >
              {overview?.estop.engaged ? (
                <ShieldCheck className="h-3.5 w-3.5" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" />
              )}
              <span>
                {overview?.estop.engaged
                  ? t("Release ESTOP", "Lepas ESTOP")
                  : t("Engage ESTOP", "Aktifkan ESTOP")}
              </span>
            </button>
          </div>
        ) : null}
      </div>

      {activeTab === "memory-graph" ? (
        <MemoryGraphPanel agents={agents} />
      ) : !overview ? (
        <div className="sapbot-matte-card rounded-2xl border p-8 text-center text-xs text-slate-400">
          {t("Loading Command Center overview...", "Memuat ringkasan Pusat Komando...")}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Top KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="sapbot-matte-card rounded-2xl border p-4">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>{t("Agents Fleet", "Armada Agen")}</span>
                <Bot className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-white">
                {runningAgentsCount} / {overview.agents.length}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {overview.queues.pending} {t("queued", "antre")} · {overview.queues.runningWorkflowRuns}{" "}
                {t("workflows running", "workflow berjalan")}
              </div>
            </div>

            <div className="sapbot-matte-card rounded-2xl border p-4">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>{t("Monthly Budget", "Anggaran Bulan Ini")}</span>
                <DollarSign className="h-4 w-4 text-amber-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-white">
                ${overview.budget.spentUsd.toFixed(2)}
                {overview.budget.limitUsd > 0 ? (
                  <span className="text-sm font-normal text-slate-400">
                    {" "}
                    / ${overview.budget.limitUsd.toFixed(0)}
                  </span>
                ) : null}
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${
                    overview.budget.status === "exceeded"
                      ? "bg-rose-500"
                      : overview.budget.status === "warning"
                        ? "bg-amber-400"
                        : "bg-emerald-500"
                  }`}
                  style={{
                    width: `${
                      overview.budget.limitUsd > 0 ? Math.min(100, overview.budget.percentUsed) : 18
                    }%`,
                  }}
                />
              </div>
            </div>

            <div className="sapbot-matte-card rounded-2xl border p-4">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>{t("Leases & Bridges", "Lease & Bridge")}</span>
                <Radio className="h-4 w-4 text-cyan-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-white">
                {overview.leaseSummary.active} {t("leases", "lease")}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {t("Bridges", "Bridge")}: {overview.bridges.connected}/{overview.bridges.total} ·{" "}
                {t("Waits", "Wait")}: {overview.routines.openWaits}
              </div>
            </div>

            <div className="sapbot-matte-card rounded-2xl border p-4">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>{t("Host Telemetry", "Telemetri Host")}</span>
                <Cpu className="h-4 w-4 text-indigo-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-white">
                {overview.systemMetrics.usedMemoryPercent}% RAM
              </div>
              <div className="mt-1 text-[11px] text-slate-400">
                {overview.systemMetrics.cpuCores} cores · load {overview.systemMetrics.loadAvg1m} ·{" "}
                {overview.routines.enabled} cron
              </div>
            </div>
          </div>

          {/* Agent Matrix */}
          <section className="sapbot-matte-card rounded-2xl border p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">
                {t("Agent Status & Activity Matrix", "Matriks Status & Aktivitas Agen")}
              </h2>
              <span className="text-[11px] text-slate-500">
                {t("Updated", "Diperbarui")} {new Date(overview.generatedAt).toLocaleTimeString()}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {overview.agents.map((ag) => (
                <div
                  key={ag.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-800/80 bg-slate-900/60 p-3.5"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              ag.status === "running"
                                ? "bg-emerald-400"
                                : ag.status === "error"
                                  ? "bg-rose-400"
                                  : "bg-slate-500"
                            }`}
                          />
                          <span className="truncate text-sm font-semibold text-white">{ag.name}</span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-400">
                          {ag.providerId} · {ag.model}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenAgentChat(ag.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-emerald-500/50 hover:text-emerald-200"
                      >
                        <MessageSquare className="h-3 w-3" />
                        <span>{t("Chat", "Chat")}</span>
                      </button>
                    </div>

                    <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] text-slate-400">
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
                    <div className="mt-3">
                      <div className="flex justify-between text-[10px] text-slate-400">
                        <span>${ag.budget.spentUsd.toFixed(2)}</span>
                        <span>
                          {ag.budget.percentUsed}% / ${ag.monthlyBudgetUsd.toFixed(0)}
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full ${
                            ag.budget.status === "exceeded"
                              ? "bg-rose-500"
                              : ag.budget.status === "warning"
                                ? "bg-amber-400"
                                : "bg-emerald-500"
                          }`}
                          style={{ width: `${Math.min(100, ag.budget.percentUsed)}%` }}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </section>

          {/* Task Leases + Recent Audit Log Split */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Active & Recent Task Leases */}
            <section className="sapbot-matte-card rounded-2xl border p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-cyan-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {t("Task Leases & Concurrency", "Task Lease & Konkurensi")}
                  </h2>
                </div>
                <span className="text-[11px] text-slate-400">
                  {overview.leaseSummary.active} {t("active", "aktif")} · {overview.leaseSummary.completed}{" "}
                  {t("done", "selesai")}
                </span>
              </div>

              {overview.leases.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                  {t("No task leases recorded yet.", "Belum ada task lease yang tercatat.")}
                </div>
              ) : (
                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {overview.leases.slice(0, 20).map((lease) => (
                    <div
                      key={lease.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              lease.status === "claimed"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : lease.status === "completed"
                                  ? "bg-slate-700 text-slate-300"
                                  : "bg-amber-500/20 text-amber-300"
                            }`}
                          >
                            {lease.status}
                          </span>
                          <span className="truncate font-medium text-slate-200">
                            {lease.title || lease.taskKey}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-500">
                          {lease.namespace}/{lease.taskKey} ·{" "}
                          {lease.holderAgentName || lease.holderAgentId || "unassigned"} · fence #
                          {lease.fencingToken}
                        </div>
                      </div>

                      {lease.status === "claimed" ? (
                        <button
                          type="button"
                          onClick={() => void handleReleaseLease(lease.id)}
                          disabled={releasingLeaseId === lease.id}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                        >
                          <Unlock className="h-3 w-3" />
                          <span>{t("Release", "Lepas")}</span>
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Audit Stream */}
            <section className="sapbot-matte-card rounded-2xl border p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Workflow className="h-4 w-4 text-amber-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {t("Recent Audit Stream", "Log Audit Terbaru")}
                  </h2>
                </div>
                <span className="text-[11px] text-slate-500">
                  {overview.recentAuditLogs.length} {t("events", "event")}
                </span>
              </div>

              {overview.recentAuditLogs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                  {t("No audit events yet.", "Belum ada event audit.")}
                </div>
              ) : (
                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {overview.recentAuditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                          {log.category}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {new Date(log.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="mt-1 font-medium text-slate-200">{log.action}</div>
                      {log.detail ? (
                        <div className="mt-0.5 truncate text-[11px] text-slate-400">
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
