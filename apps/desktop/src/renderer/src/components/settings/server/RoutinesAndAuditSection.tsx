import type {
  AuditLogCategory,
  AuditLogEntry,
  AutomationHealthSummary,
  HostBridgeInfo,
  MessagingBridge,
  RoutineItem,
  WebhookRoute,
} from "@sapbot/contracts";
import { ArrowRight, RefreshCw, Trash2 } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useI18n } from "../../../i18n";
import { BiometricAdminPinControl } from "../../BiometricAdminPinControl.js";
import { K3Skeleton } from "../../K3Primitives.js";
import { PasswordInput } from "../../PasswordInput.js";
import { K3MetricStrip, K3StatusDot } from "../../ui/HorizonPrimitives";
import { SettingsCardGroup } from "../SettingsPrimitives.js";

export interface RoutinesSummarySectionProps {
  routines: RoutineItem[];
  webhooks: WebhookRoute[];
  bridges: MessagingBridge[];
  onOpenAutomationHub?: () => void;
}

export function RoutinesSummarySection({
  routines,
  webhooks,
  bridges,
  onOpenAutomationHub,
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
        <div className="space-y-3 p-4 text-xs">
          <K3MetricStrip
            items={[
              {
                label: t("Cron Routines", "Rutinitas Cron"),
                value: routines.length,
                mono: true,
                tone: routines.length > 0 ? "healthy" : "muted",
              },
              {
                label: t("HTTP Webhooks", "Webhook HTTP"),
                value: webhooks.length,
                mono: true,
                tone: webhooks.length > 0 ? "info" : "muted",
              },
              {
                label: t("Messaging Bridges", "Bridge Pesan"),
                value: bridges.length,
                mono: true,
                tone: bridges.length > 0 ? "info" : "muted",
              },
            ]}
          />
          {onOpenAutomationHub ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-3 py-2.5">
              <span className="text-[11px] text-[var(--k3-text-secondary)]">
                {t(
                  "Create or edit schedules, inbound webhooks, and Telegram/Discord/Slack/WhatsApp bridges in Automation Hub.",
                  "Buat atau ubah jadwal cron, webhook masuk, dan bridge Telegram/Discord/Slack/WhatsApp di Automation Hub.",
                )}
              </span>
              <button
                type="button"
                onClick={onOpenAutomationHub}
                className="k3-cta-primary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold"
              >
                <span>{t("Open Automation Hub", "Buka Automation Hub")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
        </div>

        {health && (
          <div className="space-y-3 border-t border-[var(--k3-border-subtle)] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-[var(--k3-text-primary)]">
                {t(
                  "Pending, Staged & Failing Automation Visibility",
                  "Visibilitas Otomasi Tertunda, Nonaktif & Gagal",
                )}
              </div>
              <span className="font-mono text-[11px] text-[var(--k3-text-secondary)]">
                {t("Staged/Paused:", "Nonaktif/Tertunda:")} {health.counts.pendingOrStagedRoutines} ·{" "}
                {t("Failing:", "Gagal:")} {health.counts.failingRoutines} ·{" "}
                {t("Interrupted Workflows:", "Alur Terhenti:")}{" "}
                {health.counts.interruptedOrFailedWorkflowRuns} · {t("Open Waits:", "Tunggu Terbuka:")}{" "}
                {health.counts.openAgentWaits} · {t("Pending/Failed Outbound:", "Pengiriman Tertunda/Gagal:")}{" "}
                {health.counts.pendingOrFailedDeliveries}
              </span>
            </div>

            {health.failingRoutines.length > 0 && (
              <div className="rounded-[10px] border border-[#E5484D]/35 bg-[#E5484D]/10 p-2.5 text-[11px] text-[#E5484D]">
                <div className="font-semibold">{t("Failing Routines", "Rutinitas Bermasalah")}</div>
                {health.failingRoutines.map((item) => (
                  <div key={item.routineId} className="mt-0.5">
                    • {item.name} ({item.agentName}) — {item.lastStatus}: {item.lastOutputPreview ?? ""}
                  </div>
                ))}
              </div>
            )}

            {health.interruptedOrFailedRuns.length > 0 && (
              <div className="rounded-[10px] border border-[#FF9829]/35 bg-[#FF9829]/10 p-2.5 text-[11px] text-[#FF9829]">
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
              <div className="rounded-[10px] border border-[#FF9829]/35 bg-[#FF9829]/10 p-2.5 text-[11px] text-[#FF9829]">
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
  const [confirmClearAudit, setConfirmClearAudit] = useState(false);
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
        <div className="space-y-3 p-4 text-xs">
          <div className="k3-surface overflow-hidden divide-y divide-[var(--k3-border-subtle)]">
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <div className="flex items-start gap-2.5">
                <K3StatusDot tone="healthy" className="mt-1" />
                <div>
                  <div className="font-semibold text-[var(--k3-text-primary)]">
                    {t("Host Bridge Token Verified", "Token Bridge Host Terverifikasi")}
                  </div>
                  <div className="text-[11px] text-[var(--k3-text-secondary)]">
                    {t(
                      `SHA-256 constant-time Bearer token guard active on port ${bridgeInfo?.port ?? 4820}`,
                      `Penjaga token Bearer waktu-konstan SHA-256 aktif di port ${bridgeInfo?.port ?? 4820}`,
                    )}
                  </div>
                </div>
              </div>
              <span className="font-mono text-[10px] text-[#2CE58B]">{t("Active", "Aktif")}</span>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <div className="flex items-start gap-2.5">
                <K3StatusDot tone="info" className="mt-1" />
                <div>
                  <div className="font-semibold text-[var(--k3-text-primary)]">
                    {t("Electron Preload Sandbox", "Sandbox Preload Electron")}
                  </div>
                  <div className="text-[11px] text-[var(--k3-text-secondary)]">
                    contextIsolation: true · sandbox: true · nodeIntegration: false
                  </div>
                </div>
              </div>
              <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                {t("Enforced", "Diterapkan")}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["all", "security", "tool", "permission", "provider", "vault", "bridge"] as const).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setAuditCategoryFilter(cat)}
                    className={`rounded-[8px] border px-2.5 py-1 text-[11px] font-medium transition ${
                      auditCategoryFilter === cat
                        ? "border-[#5E6AD2]/60 bg-[#5E6AD2]/15 text-[var(--k3-text-primary)]"
                        : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)] hover:text-[var(--k3-text-primary)]"
                    }`}
                  >
                    {cat === "all" ? t("All", "Semua") : cat}
                  </button>
                ),
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isRemote && bridgeInfo?.adminPinConfigured ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <BiometricAdminPinControl
                    reason={t("fill Admin PIN to clear audit logs", "isi PIN Admin untuk hapus log audit")}
                    triggerKey="clear-audit-log"
                    disabled={clearingAuditLogs}
                    onUnlocked={(pin) => setAuditAdminPinDraft(pin)}
                  />
                  <PasswordInput
                    wrapperClassName="w-36"
                    inputMode="numeric"
                    value={auditAdminPinDraft}
                    onChange={(e) => setAuditAdminPinDraft(e.target.value)}
                    placeholder={t("Admin PIN (to clear)", "PIN Admin (untuk hapus)")}
                    className="k3-input w-full px-2.5 py-1 text-[11px]"
                  />
                </div>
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
                className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${auditLoading ? "animate-spin" : ""}`} />
                {t("Refresh", "Muat Ulang")}
              </button>
              {confirmClearAudit ? (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={clearingAuditLogs || auditTotal === 0}
                    onClick={() => {
                      setConfirmClearAudit(false);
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
                    className="k3-cta-danger inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold disabled:opacity-40"
                  >
                    {t("Confirm Clear", "Ya, Bersihkan")} ({auditTotal})
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAudit(false)}
                    className="k3-cta-secondary px-2 py-1 text-[11px]"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={clearingAuditLogs || auditTotal === 0}
                  onClick={() => setConfirmClearAudit(true)}
                  className="k3-cta-danger inline-flex items-center gap-1 px-2.5 py-1 text-[11px] disabled:opacity-40"
                >
                  <Trash2 className="h-3 w-3" />
                  {t("Clear", "Bersihkan")} ({auditTotal})
                </button>
              )}
            </div>
          </div>

          {auditError ? (
            <div className="rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2 text-[11px] text-[#E5484D]">
              {auditError}
            </div>
          ) : null}

          {auditLoading && auditLogs.length === 0 ? (
            <div className="space-y-2" aria-busy="true">
              <span className="sr-only">{t("Loading audit logs...", "Memuat log audit...")}</span>
              <K3Skeleton className="h-12 w-full rounded-xl" />
              <K3Skeleton className="h-12 w-full rounded-xl" />
              <K3Skeleton className="h-12 w-full rounded-xl" />
            </div>
          ) : auditLogs.length === 0 ? (
            <div className="k3-surface px-3.5 py-5 text-center text-[11px] text-[var(--k3-text-tertiary)]">
              {t("No audit log entries recorded yet.", "Belum ada catatan log audit.")}
            </div>
          ) : (
            <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="k3-row-hover flex items-start justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                        {log.category}
                      </span>
                      <span className="font-semibold text-[var(--k3-text-primary)]">{log.action}</span>
                      <span className="text-[10px] text-[var(--k3-text-tertiary)]">· {log.actor}</span>
                    </div>
                    <div className="mt-0.5 break-words text-[11px] text-[var(--k3-text-secondary)]">
                      {log.detail}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                    {log.timestamp}
                  </span>
                </div>
              ))}
            </div>
          )}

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
              className="k3-cta-secondary w-full py-2 text-[11px] disabled:opacity-50"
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
