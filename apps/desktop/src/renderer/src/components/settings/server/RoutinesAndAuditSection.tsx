import type {
  AuditLogCategory,
  AuditLogEntry,
  AutomationHealthSummary,
  HostBridgeInfo,
  MessagingBridge,
  RoutineItem,
  WebhookRoute,
} from "@sapbot/contracts";
import { RefreshCw, Trash2 } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useI18n } from "../../../i18n";
import { PasswordInput } from "../../PasswordInput.js";
import { SettingsCardGroup } from "../SettingsPrimitives.js";

export interface RoutinesSummarySectionProps {
  routines: RoutineItem[];
  webhooks: WebhookRoute[];
  bridges: MessagingBridge[];
}

export function RoutinesSummarySection({
  routines,
  webhooks,
  bridges,
}: RoutinesSummarySectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [health, setHealth] = useState<AutomationHealthSummary | null>(null);

  useEffect(() => {
    void window.sapbot
      .getAutomationHealthSummary()
      .then(setHealth)
      .catch(() => {});
  }, [routines.length]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t(
          "Host Automation Summary (Routines · Webhooks · Messaging Bridges)",
          "Ringkasan Otomasi Host (Rutinitas · Webhook · Bridge Pesan)",
        )}
      >
        <div className="grid grid-cols-1 gap-3 p-4 text-xs sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="text-[10px] text-slate-400 uppercase">{t("Cron Routines", "Rutinitas Cron")}</div>
            <div className="mt-1 text-lg font-bold text-emerald-400">{routines.length}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="text-[10px] text-slate-400 uppercase">{t("HTTP Webhooks", "Webhook HTTP")}</div>
            <div className="mt-1 text-lg font-bold text-sky-400">{webhooks.length}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="text-[10px] text-slate-400 uppercase">
              {t("Messaging Bridges", "Bridge Pesan")}
            </div>
            <div className="mt-1 text-lg font-bold text-violet-400">{bridges.length}</div>
          </div>
        </div>

        {health && (
          <div className="space-y-3 border-t border-slate-800/80 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-200">
                {t(
                  "Pending, Staged & Failing Automation Visibility (SETUP-07)",
                  "Visibilitas Otomasi Tertunda, Nonaktif & Gagal (SETUP-07)",
                )}
              </div>
              <span className="text-[11px] text-slate-400">
                {t("Staged/Paused:", "Nonaktif/Tertunda:")} {health.counts.pendingOrStagedRoutines} •{" "}
                {t("Failing:", "Gagal:")} {health.counts.failingRoutines} •{" "}
                {t("Interrupted Workflows:", "Alur Terhenti:")}{" "}
                {health.counts.interruptedOrFailedWorkflowRuns} • {t("Open Waits:", "Tunggu Terbuka:")}{" "}
                {health.counts.openAgentWaits} • {t("Pending/Failed Outbound:", "Pengiriman Tertunda/Gagal:")}{" "}
                {health.counts.pendingOrFailedDeliveries}
              </span>
            </div>

            {health.failingRoutines.length > 0 && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
                <div className="font-semibold">{t("Failing Routines", "Rutinitas Bermasalah")}</div>
                {health.failingRoutines.map((item) => (
                  <div key={item.routineId} className="mt-0.5">
                    • {item.name} ({item.agentName}) — {item.lastStatus}: {item.lastOutputPreview ?? ""}
                  </div>
                ))}
              </div>
            )}

            {health.interruptedOrFailedRuns.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                <div className="font-semibold">
                  {t("Interrupted / Failed Workflow Runs", "Eksekusi Alur Kerja Terhenti / Gagal")}
                </div>
                {health.interruptedOrFailedRuns.map((run) => (
                  <div key={run.runId} className="mt-0.5">
                    • {run.workflowName} ({run.status}) — {new Date(run.startedAt).toLocaleString()}
                  </div>
                ))}
              </div>
            )}

            {health.pendingOrFailedDeliveries.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
                <div className="font-semibold">
                  {t("Pending / Failed Outbound Deliveries", "Pengiriman Keluar Tertunda / Gagal")}
                </div>
                {health.pendingOrFailedDeliveries.map((deliv) => (
                  <div key={deliv.id} className="mt-0.5">
                    • {deliv.targetType}:{deliv.targetId} ({deliv.status}, {deliv.attempts}/
                    {deliv.maxAttempts}) {deliv.lastError ? `— ${deliv.lastError}` : ""}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </SettingsCardGroup>
    </div>
  );
}

export interface AuditLogSectionProps {
  bridgeInfo: HostBridgeInfo | null;
  isRemote: boolean;
  onNotify: (msg: string) => void;
}

export function AuditLogSection({ bridgeInfo, isRemote, onNotify }: AuditLogSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<AuditLogCategory | "all">("all");
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [clearingAuditLogs, setClearingAuditLogs] = useState(false);
  const [auditAdminPinDraft, setAuditAdminPinDraft] = useState("");

  useEffect(() => {
    let cancelled = false;
    setAuditLoading(true);
    setAuditError(null);
    void window.sapbot
      .listAuditLogs({
        limit: 50,
        offset: 0,
        ...(auditCategoryFilter !== "all" ? { category: auditCategoryFilter } : {}),
      })
      .then((res) => {
        if (cancelled) return;
        setAuditLogs(res.logs);
        setAuditTotal(res.total);
      })
      .catch((err) => {
        if (cancelled) return;
        setAuditError(err instanceof Error ? err.message : "Failed to load audit logs.");
      })
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [auditCategoryFilter]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Host Security & Tool Execution Audit Log", "Log Audit Keamanan Host & Eksekusi Alat")}
      >
        <div className="space-y-2 p-4 text-xs">
          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5">
            <div>
              <div className="font-semibold text-emerald-300">
                {t("Host Bridge Token Verified", "Token Bridge Host Terverifikasi")}
              </div>
              <div className="text-[11px] text-slate-400">
                {t(
                  `SHA-256 constant-time Bearer token guard active on port ${bridgeInfo?.port ?? 4820}`,
                  `Penjaga token Bearer waktu-konstan SHA-256 aktif di port ${bridgeInfo?.port ?? 4820}`,
                )}
              </div>
            </div>
            <span className="font-mono text-[10px] text-slate-500">{t("Active", "Aktif")}</span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5">
            <div>
              <div className="font-semibold text-sky-300">
                {t("Electron Preload Sandbox", "Sandbox Preload Electron")}
              </div>
              <div className="text-[11px] text-slate-400">
                contextIsolation: true · sandbox: true · nodeIntegration: false
              </div>
            </div>
            <span className="font-mono text-[10px] text-slate-500">{t("Enforced", "Diterapkan")}</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "security", "tool", "permission", "provider", "vault", "bridge"] as const).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setAuditCategoryFilter(cat)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      auditCategoryFilter === cat
                        ? "sapbot-active-chip"
                        : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                    }`}
                  >
                    {cat === "all" ? t("All", "Semua") : cat}
                  </button>
                ),
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isRemote && bridgeInfo?.adminPinConfigured ? (
                <PasswordInput
                  wrapperClassName="w-36"
                  inputMode="numeric"
                  value={auditAdminPinDraft}
                  onChange={(e) => setAuditAdminPinDraft(e.target.value)}
                  placeholder={t("Admin PIN (to clear)", "PIN Admin (untuk hapus)")}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500"
                />
              ) : null}
              <button
                type="button"
                disabled={auditLoading}
                onClick={() => {
                  setAuditLoading(true);
                  setAuditError(null);
                  void window.sapbot
                    .listAuditLogs({
                      limit: 50,
                      offset: 0,
                      ...(auditCategoryFilter !== "all" ? { category: auditCategoryFilter } : {}),
                    })
                    .then((res) => {
                      setAuditLogs(res.logs);
                      setAuditTotal(res.total);
                    })
                    .catch((err) => {
                      setAuditError(
                        err instanceof Error ? err.message : t("Failed to refresh.", "Gagal memuat."),
                      );
                    })
                    .finally(() => setAuditLoading(false));
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${auditLoading ? "animate-spin" : ""}`} />
                {t("Refresh", "Muat Ulang")}
              </button>
              <button
                type="button"
                disabled={clearingAuditLogs || auditTotal === 0}
                onClick={() => {
                  setClearingAuditLogs(true);
                  setAuditError(null);
                  void window.sapbot
                    .clearAuditLogs(auditAdminPinDraft.trim() || undefined)
                    .then(() => {
                      setAuditLogs([]);
                      setAuditTotal(0);
                      setAuditAdminPinDraft("");
                      onNotify(t("Audit logs cleared.", "Log audit dibersihkan."));
                    })
                    .catch((err) => {
                      setAuditError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to clear audit logs.", "Gagal membersihkan log audit."),
                      );
                    })
                    .finally(() => setClearingAuditLogs(false));
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                {t("Clear", "Bersihkan")} ({auditTotal})
              </button>
            </div>
          </div>
          {auditError ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
              {auditError}
            </div>
          ) : null}
          {auditLogs.length === 0 && !auditLoading ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-4 text-center text-[11px] text-slate-500">
              {t("No audit log entries recorded yet.", "Belum ada catatan log audit.")}
            </div>
          ) : null}
          {auditLogs.map((log) => (
            <div
              key={log.id}
              className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                    {log.category}
                  </span>
                  <span className="font-semibold text-slate-200">{log.action}</span>
                  <span className="text-[10px] text-slate-500">· {log.actor}</span>
                </div>
                <div className="mt-0.5 break-words text-[11px] text-slate-400">{log.detail}</div>
              </div>
              <span className="shrink-0 font-mono text-[10px] text-slate-500">{log.timestamp}</span>
            </div>
          ))}
          {auditLogs.length < auditTotal ? (
            <button
              type="button"
              disabled={auditLoading}
              onClick={() => {
                setAuditLoading(true);
                void window.sapbot
                  .listAuditLogs({
                    limit: 50,
                    offset: auditLogs.length,
                    ...(auditCategoryFilter !== "all" ? { category: auditCategoryFilter } : {}),
                  })
                  .then((res) => {
                    setAuditLogs((prev) => [...prev, ...res.logs]);
                    setAuditTotal(res.total);
                  })
                  .catch((err) => {
                    setAuditError(
                      err instanceof Error ? err.message : t("Failed to load more.", "Gagal memuat."),
                    );
                  })
                  .finally(() => setAuditLoading(false));
              }}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2 text-[11px] font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              {t(
                `Load more (${auditTotal - auditLogs.length} remaining)`,
                `Muat lebih banyak (${auditTotal - auditLogs.length} tersisa)`,
              )}
            </button>
          ) : null}
        </div>
      </SettingsCardGroup>
    </div>
  );
}
