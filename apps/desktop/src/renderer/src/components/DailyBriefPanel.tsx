import {
  buildTimezoneSelectOptions,
  computeNextDailyBriefSchedule,
  type DailyBriefConfig,
  type DailyBriefRecord,
  isValidDailyBriefTimezone,
  type MessagingBridge,
} from "@sapbot/contracts";
import {
  Bell,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { K3Checkbox } from "./K3Primitives.js";
import { MarkdownBody } from "./MarkdownBody.js";

interface DailyBriefPanelProps {
  onFlash: (msg: string) => void;
}

function formatTimeInput(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function parseTimeInput(
  value: string,
  fallbackHour: number,
  fallbackMinute: number,
): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return { hour: fallbackHour, minute: fallbackMinute };
  const h = Number.parseInt(match[1] ?? "", 10);
  const m = Number.parseInt(match[2] ?? "", 10);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return { hour: fallbackHour, minute: fallbackMinute };
  }
  return { hour: h, minute: m };
}

export function DailyBriefPanel({ onFlash }: DailyBriefPanelProps): React.JSX.Element {
  const onFlashRef = useRef(onFlash);
  onFlashRef.current = onFlash;
  const { t, language } = useI18n();
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [briefs, setBriefs] = useState<DailyBriefRecord[]>([]);
  const [selectedBriefId, setSelectedBriefId] = useState<string | null>(null);
  const [config, setConfig] = useState<DailyBriefConfig | null>(null);
  const [bridges, setBridges] = useState<MessagingBridge[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [briefList, cfg, bridgeList] = await Promise.all([
        window.sapbot.listDailyBriefs(30),
        window.sapbot.getDailyBriefConfig(),
        window.sapbot.listBridges().catch(() => [] as MessagingBridge[]),
      ]);
      setBriefs(briefList);
      setConfig(cfg);
      setBridges(bridgeList);
      setSelectedBriefId((prev) =>
        prev && briefList.some((b) => b.id === prev) ? prev : (briefList[0]?.id ?? null),
      );
    } catch (err) {
      onFlashRef.current(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    const unsubscribe = window.sapbot.onStreamEvent((event) => {
      if (event.type === "brief.created") {
        setBriefs((prev) => [event.brief, ...prev.filter((b) => b.id !== event.brief.id)]);
        setSelectedBriefId((prev) => prev ?? event.brief.id);
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, [loadData]);

  const activeBrief = briefs.find((b) => b.id === selectedBriefId) ?? briefs[0] ?? null;

  const handleGenerateNow = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      const created = await window.sapbot.generateDailyBrief({
        kind: "manual",
        deliver: true,
        language: language === "en" ? "en" : "id",
        mode: config?.briefMode ?? "full",
        requireDailyProof: config?.requireDailyProof ?? false,
      });
      setBriefs((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
      setSelectedBriefId(created.id);
      onFlash(t("Daily Brief generated and delivered.", "Daily Brief berhasil dibuat & dikirim."));
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!config || savingConfig) return;
    setSavingConfig(true);
    try {
      const updated = await window.sapbot.updateDailyBriefConfig({
        enabled: config.enabled,
        hour: config.hour,
        minute: config.minute,
        eveningEnabled: config.eveningEnabled,
        eveningHour: config.eveningHour,
        eveningMinute: config.eveningMinute,
        timezone: config.timezone,
        language: config.language,
        briefMode: config.briefMode,
        requireDailyProof: config.requireDailyProof,
        includePendingApprovals: config.includePendingApprovals,
        includeKanbanSummary: config.includeKanbanSummary,
        includeUsageSpend: config.includeUsageSpend,
        includeAgentStatus: config.includeAgentStatus,
        includeRoutinesHealth: config.includeRoutinesHealth,
        includeMeetings: config.includeMeetings,
        deliverToInbox: config.deliverToInbox,
        deliverToBridgeIds: config.deliverToBridgeIds,
      });
      setConfig(updated);
      onFlash(t("Daily Brief schedule saved.", "Jadwal Daily Brief tersimpan."));
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingConfig(false);
    }
  };

  const handleDeleteBrief = async (id: string) => {
    try {
      const deleted = await window.sapbot.deleteDailyBrief(id);
      if (deleted) {
        setBriefs((prev) => {
          const next = prev.filter((b) => b.id !== id);
          if (selectedBriefId === id) {
            setSelectedBriefId(next[0]?.id ?? null);
          }
          return next;
        });
        onFlash(t("Brief removed.", "Ringkasan dihapus."));
      }
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleBridgeDelivery = (bridgeId: string) => {
    setConfig((prev) => {
      if (!prev) return prev;
      const exists = prev.deliverToBridgeIds.includes(bridgeId);
      return {
        ...prev,
        deliverToBridgeIds: exists
          ? prev.deliverToBridgeIds.filter((id) => id !== bridgeId)
          : [...prev.deliverToBridgeIds, bridgeId],
      };
    });
  };

  const timezoneOptions = useMemo(
    () =>
      buildTimezoneSelectOptions({
        currentValue: config?.timezone,
        specialOption: {
          value: "local",
          label: t("Host default timezone (local)", "Zona waktu bawaan host (local)"),
        },
        deviceTimezoneLabel: (tz, offset) =>
          t(`Device timezone · ${tz} (${offset})`, `Zona perangkat · ${tz} (${offset})`),
      }),
    [config?.timezone, t],
  );

  if (loading) {
    return (
      <div className="k3-surface flex items-center justify-center gap-2 rounded-2xl p-10 text-xs text-[color:var(--k3-text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{t("Loading Daily Brief...", "Memuat Daily Brief...")}</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Quick Actions */}
      <div className="k3-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <Sun className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-[color:var(--k3-text-primary)]">
              {t("Chief-of-Staff Daily Brief", "Ringkasan Harian Chief-of-Staff")}
            </h2>
            {config?.enabled ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                <Clock className="h-2.5 w-2.5" />
                {formatTimeInput(config.hour, config.minute)}
                {config.eveningEnabled
                  ? ` · ${formatTimeInput(config.eveningHour, config.eveningMinute)}`
                  : ""}
              </span>
            ) : (
              <span className="rounded-full border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-2 py-0.5 text-[10px] text-[color:var(--k3-text-tertiary)]">
                {t("Manual only", "Manual")}
              </span>
            )}
            {config?.briefMode === "delta" ? (
              <span className="rounded-full border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-[color:var(--k3-text-primary)]">
                {t("Delta mode", "Mode Perubahan")}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-[color:var(--k3-text-secondary)]">
            {t(
              "Automated executive summary of pending approvals, Kanban issues, 24h AI spend, agent health, routines, and meeting action items.",
              "Ringkasan eksekutif otomatis berisi persetujuan tertunda, status Kanban, biaya AI 24 jam, kesehatan agen, rutinitas, dan tindak lanjut rapat.",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              showSettings ? "sapbot-active-chip" : "k3-cta-secondary"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              {t("Schedule & Delivery", "Jadwal & Pengiriman")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            aria-label={t("Refresh briefs", "Segarkan ringkasan")}
            className="k3-cta-secondary rounded-full p-2"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateNow()}
            className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold disabled:opacity-60"
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>{t("Generate Brief Now", "Buat Ringkasan Sekarang")}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Schedule & Delivery Config */}
      {showSettings && config && (
        <div className="k3-surface space-y-4 rounded-2xl p-4 text-xs">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-2 rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[color:var(--k3-text-primary)]">
                  {t("Morning Brief", "Ringkasan Pagi")}
                </span>
                <K3Checkbox
                  checked={config.enabled}
                  onChange={(checked) => setConfig({ ...config, enabled: checked })}
                  label={t("Enabled", "Aktif")}
                />
              </div>
              <input
                type="time"
                aria-label={t("Morning brief time", "Waktu ringkasan pagi")}
                value={formatTimeInput(config.hour, config.minute)}
                onChange={(e) => {
                  const next = parseTimeInput(e.target.value, config.hour, config.minute);
                  setConfig({ ...config, hour: next.hour, minute: next.minute });
                }}
                className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div className="space-y-2 rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[color:var(--k3-text-primary)]">
                  {t("Evening Wrap-Up", "Ringkasan Sore")}
                </span>
                <K3Checkbox
                  checked={config.eveningEnabled}
                  onChange={(checked) => setConfig({ ...config, eveningEnabled: checked })}
                  label={t("Enabled", "Aktif")}
                />
              </div>
              <input
                type="time"
                aria-label={t("Evening wrap-up time", "Waktu ringkasan sore")}
                value={formatTimeInput(config.eveningHour, config.eveningMinute)}
                onChange={(e) => {
                  const next = parseTimeInput(e.target.value, config.eveningHour, config.eveningMinute);
                  setConfig({ ...config, eveningHour: next.hour, eveningMinute: next.minute });
                }}
                className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div className="space-y-2 rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-3">
              <span className="block font-semibold text-[color:var(--k3-text-primary)]">
                {t("Timezone & Language", "Zona Waktu & Bahasa")}
              </span>
              <div className="flex gap-2">
                <select
                  aria-label={t("Timezone", "Zona waktu")}
                  value={config.timezone || "local"}
                  onChange={(e) => setConfig({ ...config, timezone: e.target.value })}
                  className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 font-mono text-xs"
                >
                  {timezoneOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t("Brief language", "Bahasa ringkasan")}
                  value={config.language}
                  onChange={(e) => setConfig({ ...config, language: e.target.value === "en" ? "en" : "id" })}
                  className="k3-input rounded-lg px-2 py-1.5 text-xs"
                >
                  <option value="id">ID</option>
                  <option value="en">EN</option>
                </select>
              </div>
              {(() => {
                const tzValid = isValidDailyBriefTimezone(config.timezone || "local");
                const nextRun = computeNextDailyBriefSchedule(config);
                return (
                  <div className="space-y-1">
                    {!tzValid ? (
                      <div className="rounded-md border border-[#E5484D]/40 bg-[#E5484D]/10 px-2 py-1 text-[10px] text-[#E5484D]">
                        {t(
                          `Invalid IANA timezone "${config.timezone}". Select a valid timezone before saving.`,
                          `Zona waktu IANA tidak valid "${config.timezone}". Pilih zona waktu yang valid sebelum menyimpan.`,
                        )}
                      </div>
                    ) : null}
                    <div className="font-mono text-[10px] text-[color:var(--k3-text-secondary)]">
                      {nextRun.slot && nextRun.localDateKey && nextRun.localTime
                        ? t(
                            `Next scheduled (${nextRun.slot}): ${nextRun.localDateKey} ${nextRun.localTime} (${nextRun.timezone})`,
                            `Jadwal berikutnya (${nextRun.slot === "morning" ? "pagi" : "sore"}): ${nextRun.localDateKey} ${nextRun.localTime} (${nextRun.timezone})`,
                          )
                        : t(
                            "Automatic daily schedule is currently disabled.",
                            "Jadwal otomatis harian sedang nonaktif.",
                          )}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-semibold text-[color:var(--k3-text-primary)]">
                  {t("Brief Mode", "Mode Ringkasan")}
                </div>
                <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                  {t(
                    "Full mode sends every section; Delta mode highlights urgent decisions and real changes since the last brief.",
                    "Mode Penuh mengirim seluruh bagian; Mode Perubahan menonjolkan keputusan mendesak dan perubahan nyata sejak brief terakhir.",
                  )}
                </div>
              </div>
              <fieldset
                className="flex items-center gap-1.5 border-0 p-0"
                aria-label={t("Brief mode", "Mode ringkasan")}
              >
                <button
                  type="button"
                  onClick={() => setConfig({ ...config, briefMode: "full" })}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    config.briefMode !== "delta" ? "sapbot-active-chip" : "k3-cta-secondary"
                  }`}
                >
                  {t("Full", "Penuh")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfig({ ...config, briefMode: "delta" })}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    config.briefMode === "delta" ? "sapbot-active-chip" : "k3-cta-secondary"
                  }`}
                >
                  {t("Delta (Changes Only)", "Mode Perubahan")}
                </button>
              </fieldset>
            </div>
            {config.briefMode === "delta" ? (
              <div className="mt-2.5 border-t border-[color:var(--k3-border-subtle)] pt-2.5">
                <K3Checkbox
                  checked={config.requireDailyProof}
                  onChange={(v) => setConfig({ ...config, requireDailyProof: v })}
                  label={t(
                    "Send quiet-day confirmation even when nothing changed",
                    "Tetap kirim konfirmasi di hari sepi meski tidak ada perubahan",
                  )}
                />
              </div>
            ) : null}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2">
              <div className="text-[10.5px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
                {t("Included Sections", "Bagian yang Disertakan")}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <K3Checkbox
                  checked={config.includePendingApprovals}
                  onChange={(v) => setConfig({ ...config, includePendingApprovals: v })}
                  label={t("Pending approvals", "Persetujuan tertunda")}
                />
                <K3Checkbox
                  checked={config.includeKanbanSummary}
                  onChange={(v) => setConfig({ ...config, includeKanbanSummary: v })}
                  label={t("Kanban issues", "Status Kanban")}
                />
                <K3Checkbox
                  checked={config.includeUsageSpend}
                  onChange={(v) => setConfig({ ...config, includeUsageSpend: v })}
                  label={t("24h & 30d spend", "Biaya 24j & 30h")}
                />
                <K3Checkbox
                  checked={config.includeAgentStatus}
                  onChange={(v) => setConfig({ ...config, includeAgentStatus: v })}
                  label={t("Agent health", "Kesehatan agen")}
                />
                <K3Checkbox
                  checked={config.includeRoutinesHealth}
                  onChange={(v) => setConfig({ ...config, includeRoutinesHealth: v })}
                  label={t("Routines", "Rutinitas")}
                />
                <K3Checkbox
                  checked={config.includeMeetings}
                  onChange={(v) => setConfig({ ...config, includeMeetings: v })}
                  label={t("Recent meetings", "Catatan rapat")}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[10.5px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
                {t("Delivery Targets", "Tujuan Pengiriman")}
              </div>
              <K3Checkbox
                checked={config.deliverToInbox}
                onChange={(v) => setConfig({ ...config, deliverToInbox: v })}
                label={t("Notification Inbox & Mobile Push", "Kotak Notifikasi & Push HP")}
              />
              {bridges.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {bridges.map((br) => {
                    const active = config.deliverToBridgeIds.includes(br.id);
                    return (
                      <button
                        key={br.id}
                        type="button"
                        onClick={() => toggleBridgeDelivery(br.id)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
                          active ? "sapbot-active-chip" : "k3-cta-secondary"
                        }`}
                      >
                        <Send className="h-3 w-3" />
                        <span>
                          {br.platform}: {br.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                  {t(
                    "Connect a Telegram, Discord, Slack, or WhatsApp bridge in Settings to also send briefs there.",
                    "Hubungkan bridge Telegram, Discord, Slack, atau WhatsApp di Pengaturan agar ringkasan juga terkirim ke sana.",
                  )}
                </p>
              )}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveConfig()}
              className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-60"
            >
              {savingConfig ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>{t("Save Schedule", "Simpan Jadwal")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Brief Reader & History */}
      {!activeBrief ? (
        <div className="k3-surface flex flex-col items-center justify-center gap-3 rounded-2xl p-10 text-center">
          <Sun className="h-8 w-8 text-amber-400/80" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[color:var(--k3-text-primary)]">
              {t("No Daily Briefs generated yet", "Belum ada Daily Brief yang dibuat")}
            </p>
            <p className="max-w-md text-xs text-[color:var(--k3-text-secondary)]">
              {t(
                "Click “Generate Brief Now” to create an instant executive snapshot of your workspace, or enable scheduled Morning/Evening delivery above.",
                "Klik “Buat Ringkasan Sekarang” untuk membuat laporan eksekutif instan dari ruang kerjamu, atau aktifkan jadwal otomatis Pagi/Sore di atas.",
              )}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
          {/* History List */}
          <div className="k3-surface flex max-h-[540px] flex-col overflow-hidden rounded-2xl p-2">
            <div className="px-2.5 py-1.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
              {t(`Brief History (${briefs.length})`, `Riwayat Ringkasan (${briefs.length})`)}
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto">
              {briefs.map((item) => {
                const selected = item.id === activeBrief.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedBriefId(item.id)}
                    className={`w-full rounded-xl border px-2.5 py-2 text-left transition ${
                      selected
                        ? "sapbot-active-row border-[color:var(--k3-border-strong)]"
                        : "k3-row-hover border-transparent"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-mono text-[10.5px] font-semibold text-[color:var(--k3-text-primary)]">
                        {item.dateKey}
                      </span>
                      <span className="rounded bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 text-[9.5px] uppercase text-[color:var(--k3-text-secondary)]">
                        {item.kind}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-[color:var(--k3-text-secondary)]">
                      {item.summary}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Brief Detail */}
          <div className="k3-surface min-w-0 space-y-4 rounded-2xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[color:var(--k3-border-subtle)] pb-3">
              <div className="min-w-0 space-y-1">
                <h3 className="text-base font-semibold text-[color:var(--k3-text-primary)]">
                  {activeBrief.title}
                </h3>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[color:var(--k3-text-tertiary)]">
                  <span>{new Date(activeBrief.createdAt).toLocaleString()}</span>
                  {activeBrief.deliveredInbox && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
                      <Bell className="h-2.5 w-2.5" />
                      {t("Inbox", "Kotak Masuk")}
                    </span>
                  )}
                  {activeBrief.deliveredBridges.map((receipt) => {
                    const destination = bridges.find((bridge) => bridge.id === receipt);
                    const label = destination ? `${destination.platform}:${destination.name}` : receipt;
                    return (
                      <span
                        key={receipt}
                        className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-300"
                      >
                        <CheckCircle2 className="h-2.5 w-2.5" />
                        {label}
                      </span>
                    );
                  })}
                </div>
              </div>
              {confirmDeleteId === activeBrief.id ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteId(null);
                      void handleDeleteBrief(activeBrief.id);
                    }}
                    className="rounded-full border border-rose-500/50 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/25"
                  >
                    {t("Confirm Delete", "Konfirmasi Hapus")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="k3-cta-secondary rounded-full px-2 py-1 text-[11px]"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(activeBrief.id)}
                  title={t("Delete brief", "Hapus ringkasan")}
                  aria-label={t("Delete brief", "Hapus ringkasan")}
                  className="k3-cta-secondary rounded-full p-1.5 text-[color:var(--k3-text-secondary)] hover:border-rose-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-2">
                <div className="text-[10px] uppercase text-[color:var(--k3-text-tertiary)]">
                  {t("Approvals", "Persetujuan")}
                </div>
                <div
                  className={`mt-0.5 font-mono text-base font-bold ${
                    activeBrief.stats.pendingApprovals > 0
                      ? "text-amber-300"
                      : "text-[color:var(--k3-text-primary)]"
                  }`}
                >
                  {activeBrief.stats.pendingApprovals}
                </div>
              </div>
              <div className="rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-2">
                <div className="text-[10px] uppercase text-[color:var(--k3-text-tertiary)]">
                  {t("Open / Blocked", "Aktif / Terhambat")}
                </div>
                <div className="mt-0.5 font-mono text-base font-bold text-[color:var(--k3-text-primary)]">
                  {activeBrief.stats.openIssues} / {activeBrief.stats.blockedIssues}
                </div>
              </div>
              <div className="rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-2">
                <div className="text-[10px] uppercase text-[color:var(--k3-text-tertiary)]">
                  {t("24h Spend", "Biaya 24j")}
                </div>
                <div className="mt-0.5 font-mono text-base font-bold text-[color:var(--k3-text-primary)]">
                  ${activeBrief.stats.spend24hUsd.toFixed(2)}
                </div>
              </div>
              <div className="rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-2">
                <div className="text-[10px] uppercase text-[color:var(--k3-text-tertiary)]">
                  {t("Routines / Meetings", "Rutinitas / Rapat")}
                </div>
                <div className="mt-0.5 font-mono text-base font-bold text-[color:var(--k3-text-primary)]">
                  {activeBrief.stats.enabledRoutines} / {activeBrief.stats.recentMeetings}
                </div>
              </div>
            </div>

            {/* Rendered Markdown Brief */}
            <div className="rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-4">
              <MarkdownBody content={activeBrief.markdown} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
