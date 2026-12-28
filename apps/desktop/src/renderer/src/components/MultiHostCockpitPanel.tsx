import type { MultiHostOverviewSnapshot } from "@sapbot/contracts";
import { ArrowRightLeft, Cloud, Laptop, RefreshCw, ShieldAlert } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { K3StatusDot } from "./ui/HorizonPrimitives";

interface MultiHostCockpitPanelProps {
  onFlash: (msg: string) => void;
}

export function MultiHostCockpitPanel({ onFlash }: MultiHostCockpitPanelProps): React.JSX.Element {
  const onFlashRef = useRef(onFlash);
  onFlashRef.current = onFlash;
  const { t } = useI18n();
  const [hosts, setHosts] = useState<MultiHostOverviewSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const loadHosts = useCallback(async () => {
    setLoading(true);
    try {
      const api = window.sapbot.remote;
      if (!api?.probeAllHostsOverview) {
        const localOverview = await window.sapbot.getCommandCenterOverview();
        setHosts([
          {
            id: "local",
            name: t("This Computer (Local)", "Komputer Ini (Lokal)"),
            kind: "local",
            url: "local://ipc",
            isActive: true,
            reachable: true,
            latencyMs: 0,
            error: null,
            overview: localOverview,
          },
        ]);
        return;
      }
      const snapshots = await api.probeAllHostsOverview();
      setHosts(snapshots);
    } catch (err) {
      onFlashRef.current(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadHosts();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadHosts();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [loadHosts]);

  const handleSwitchHost = async (hostId: string, hostName: string) => {
    if (!window.sapbot.remote?.activateServer) return;
    setSwitchingId(hostId);
    try {
      await window.sapbot.remote.activateServer(hostId);
      onFlash(t(`Switched active host to ${hostName}.`, `Host aktif berpindah ke ${hostName}.`));
      await loadHosts();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setSwitchingId(null);
    }
  };

  const totalOnline = hosts.filter((h) => h.reachable).length;
  const totalRunningAgents = hosts.reduce(
    (sum, h) => sum + (h.overview?.agents.filter((a) => a.status === "running").length ?? 0),
    0,
  );
  const totalMonthlySpend = hosts.reduce((sum, h) => sum + (h.overview?.budget.spentUsd ?? 0), 0);
  const totalQueuedTasks = hosts.reduce((sum, h) => sum + (h.overview?.queues.pending ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
            {t("Multi-Host Unified Cockpit", "Kokpit Terpadu Multi-Host")}
          </h3>
          <p className="text-xs text-[var(--k3-text-muted)]">
            {t(
              "Monitor your Local Mac and saved VPS hosts simultaneously without switching servers.",
              "Pantau Mac lokal dan seluruh server VPS tersimpan secara bersamaan tanpa perlu berpindah server.",
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadHosts()}
          disabled={loading}
          className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{t("Refresh All Hosts", "Muat Ulang Semua Host")}</span>
        </button>
      </div>

      {/* Fleet Summary Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="k3-pane p-3">
          <div className="text-[11px] text-[var(--k3-text-muted)]">{t("Hosts Online", "Host Aktif")}</div>
          <div className="mt-1 text-lg font-semibold text-[var(--k3-text-primary)]">
            {totalOnline} / {hosts.length}
          </div>
        </div>
        <div className="k3-pane p-3">
          <div className="text-[11px] text-[var(--k3-text-muted)]">
            {t("Running Agents (Fleet)", "Agen Berjalan (Total)")}
          </div>
          <div className="mt-1 text-lg font-semibold text-[var(--k3-text-primary)]">{totalRunningAgents}</div>
        </div>
        <div className="k3-pane p-3">
          <div className="text-[11px] text-[var(--k3-text-muted)]">
            {t("Queued Tasks (Fleet)", "Antrean Tugas (Total)")}
          </div>
          <div className="mt-1 text-lg font-semibold text-[var(--k3-text-primary)]">{totalQueuedTasks}</div>
        </div>
        <div className="k3-pane p-3">
          <div className="text-[11px] text-[var(--k3-text-muted)]">
            {t("Combined Monthly Spend", "Total Biaya Bulanan")}
          </div>
          <div className="mt-1 text-lg font-semibold text-[var(--k3-text-primary)]">
            ${totalMonthlySpend.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Host Cards */}
      <div className="grid gap-4 lg:grid-cols-2">
        {hosts.map((host) => {
          const ov = host.overview;
          const running = ov?.agents.filter((a) => a.status === "running").length ?? 0;
          const totalAgents = ov?.agents.length ?? 0;
          return (
            <div key={host.id} className="k3-pane space-y-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--k3-surface-2)] text-[var(--k3-text-secondary)]">
                    {host.kind === "local" ? <Laptop className="h-4 w-4" /> : <Cloud className="h-4 w-4" />}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <K3StatusDot tone={host.reachable ? "healthy" : "danger"} />
                      <span className="text-sm font-semibold text-[var(--k3-text-primary)]">{host.name}</span>
                      {host.isActive ? (
                        <span className="rounded bg-[var(--k3-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--k3-accent)]">
                          {t("Active", "Aktif")}
                        </span>
                      ) : null}
                    </div>
                    <div className="font-mono text-[11px] text-[var(--k3-text-muted)]">
                      {host.url} {host.latencyMs !== null ? `· ${host.latencyMs}ms` : ""}
                    </div>
                  </div>
                </div>

                {!host.isActive && window.sapbot.remote?.activateServer ? (
                  <button
                    type="button"
                    disabled={switchingId === host.id}
                    onClick={() => void handleSwitchHost(host.id, host.name)}
                    className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium"
                  >
                    <ArrowRightLeft className="h-3 w-3" />
                    <span>
                      {switchingId === host.id ? t("Switching...", "Pindah...") : t("Switch", "Pindah")}
                    </span>
                  </button>
                ) : null}
              </div>

              {!host.reachable || !ov ? (
                <div className="rounded-lg border border-[var(--k3-border)] bg-[var(--k3-surface-0)] p-3 text-xs text-[var(--k3-status-danger)]">
                  {host.error || t("Host unreachable.", "Host tidak dapat dijangkau.")}
                </div>
              ) : (
                <>
                  {ov.estop.engaged ? (
                    <div className="flex items-center gap-2 rounded-lg bg-[var(--k3-status-danger)]/15 px-3 py-1.5 text-xs font-medium text-[var(--k3-status-danger)]">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      <span>{t("ESTOP Engaged", "ESTOP Aktif")}</span>
                    </div>
                  ) : null}

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="k3-surface p-2">
                      <div className="text-[10px] text-[var(--k3-text-muted)]">{t("Agents", "Agen")}</div>
                      <div className="mt-0.5 font-semibold text-[var(--k3-text-primary)]">
                        {running} {t("busy", "aktif")} / {totalAgents}
                      </div>
                    </div>
                    <div className="k3-surface p-2">
                      <div className="text-[10px] text-[var(--k3-text-muted)]">{t("Queued", "Antre")}</div>
                      <div className="mt-0.5 font-semibold text-[var(--k3-text-primary)]">
                        {ov.queues.pending}
                      </div>
                    </div>
                    <div className="k3-surface p-2">
                      <div className="text-[10px] text-[var(--k3-text-muted)]">{t("Month", "Bulan")}</div>
                      <div className="mt-0.5 font-semibold text-[var(--k3-text-primary)]">
                        ${ov.budget.spentUsd.toFixed(2)}
                      </div>
                    </div>
                  </div>

                  {ov.agents.length > 0 ? (
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--k3-text-muted)]">
                        {t("Agent Status", "Status Agen")}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {ov.agents.slice(0, 8).map((a) => (
                          <span
                            key={a.id}
                            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--k3-surface-1)] px-2 py-1 text-[11px] text-[var(--k3-text-secondary)]"
                          >
                            <K3StatusDot
                              tone={
                                a.status === "running"
                                  ? "warning"
                                  : a.status === "error"
                                    ? "danger"
                                    : "healthy"
                              }
                            />
                            <span className="max-w-[140px] truncate">{a.name}</span>
                          </span>
                        ))}
                        {ov.agents.length > 8 ? (
                          <span className="px-1.5 py-1 text-[11px] text-[var(--k3-text-muted)]">
                            +{ov.agents.length - 8}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
