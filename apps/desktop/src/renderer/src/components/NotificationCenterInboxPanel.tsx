import { buildTimezoneSelectOptions, type NotificationInboxSummary } from "@sapbot/contracts";
import { CheckCheck, MoonStar, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n.js";

export interface NotificationCenterInboxPanelProps {
  onSelectTarget?: (target: {
    agentId?: string | null;
    threadId?: string | null;
    channelId?: string | null;
  }) => void;
  onUnreadCountChange?: (count: number) => void;
}

export function NotificationCenterInboxPanel({
  onSelectTarget,
  onUnreadCountChange,
}: NotificationCenterInboxPanelProps) {
  const { t } = useI18n();
  const [summary, setSummary] = useState<NotificationInboxSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quietHoursOpen, setQuietHoursOpen] = useState(false);
  const [startHourDraft, setStartHourDraft] = useState(22);
  const [endHourDraft, setEndHourDraft] = useState(7);
  const [dndTimezoneDraft, setDndTimezoneDraft] = useState("");
  const [escalateMinsDraft, setEscalateMinsDraft] = useState(5);

  const load = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await window.sapbot.listNotifications({ limit: 15 });
      setSummary(res);
      setStartHourDraft(res.preferences.dndStartHour);
      setEndHourDraft(res.preferences.dndEndHour);
      setDndTimezoneDraft(res.preferences.dndTimezone ?? "");
      setEscalateMinsDraft(res.preferences.escalateApprovalMinutes);
      onUnreadCountChange?.(res.unreadCount);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : t("Failed to load inbox history.", "Gagal memuat riwayat notifikasi."),
      );
    }
  }, [onUnreadCountChange, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const timezoneOptions = useMemo(
    () =>
      buildTimezoneSelectOptions({
        currentValue: dndTimezoneDraft,
        specialOption: {
          value: "",
          label: t("Follow Server Settings timezone", "Ikuti zona waktu Setelan Server"),
        },
        deviceTimezoneLabel: (tz, offset) =>
          t(`Device timezone · ${tz} (${offset})`, `Zona perangkat · ${tz} (${offset})`),
      }),
    [dndTimezoneDraft, t],
  );

  if (!summary) {
    if (!loadError) return null;
    return (
      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200">
        <span className="min-w-0 flex-1 truncate">{loadError}</span>
        <button
          type="button"
          onClick={() => void load()}
          className="shrink-0 rounded-md border border-rose-400/40 px-2 py-0.5 text-[10px] font-semibold hover:bg-rose-500/20"
        >
          {t("Retry", "Coba Lagi")}
        </button>
      </div>
    );
  }

  return (
    <div className="mt-2.5 border-t border-[color:var(--k3-border-subtle)] pt-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[color:var(--k3-text-tertiary)]">
          {t("Inbox History", "Riwayat Notifikasi")} ({summary.unreadCount})
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await window.sapbot.updateNotificationPreferences({
                  dndEnabled: !summary.preferences.dndEnabled,
                });
                await load();
              } finally {
                setBusy(false);
              }
            }}
            title={t(
              `Quiet hours (${summary.preferences.dndStartHour}:00–${summary.preferences.dndEndHour}:00)`,
              `Jam tenang (${summary.preferences.dndStartHour}:00–${summary.preferences.dndEndHour}:00)`,
            )}
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition ${
              summary.preferences.dndEnabled
                ? "bg-violet-500/20 text-violet-300"
                : "text-[color:var(--k3-text-tertiary)] hover:bg-white/5"
            }`}
          >
            <MoonStar className="h-2.5 w-2.5" />
            <span>DND</span>
          </button>
          <button
            type="button"
            onClick={() => setQuietHoursOpen((v) => !v)}
            aria-expanded={quietHoursOpen}
            title={t("Configure Quiet Hours & Escalation", "Atur Jam Tenang & Eskalasi")}
            aria-label={t("Configure Quiet Hours & Escalation", "Atur Jam Tenang & Eskalasi")}
            className={`inline-flex items-center rounded-md p-1 text-[10px] transition ${
              quietHoursOpen
                ? "bg-sky-500/20 text-sky-300"
                : "text-[color:var(--k3-text-tertiary)] hover:bg-white/5"
            }`}
          >
            <SlidersHorizontal className="h-2.5 w-2.5" />
          </button>
          {summary.unreadCount > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await window.sapbot.markAllNotificationsRead();
                  await load();
                } finally {
                  setBusy(false);
                }
              }}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-sky-500/10"
            >
              <CheckCheck className="h-2.5 w-2.5" />
              <span>{t("Read all", "Tandai semua")}</span>
            </button>
          ) : null}
        </div>
      </div>

      {quietHoursOpen ? (
        <div className="k3-surface mb-2 space-y-2 rounded-xl p-2.5 text-[10.5px]">
          <div className="font-semibold text-[color:var(--k3-text-primary)]">
            {t("Quiet Hours & Approval Escalation", "Jam Tenang & Eskalasi Persetujuan")}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[color:var(--k3-text-tertiary)]">
                {t("Start (h)", "Mulai")}
              </span>
              <input
                type="number"
                min={0}
                max={23}
                value={startHourDraft}
                onChange={(e) => setStartHourDraft(Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
                className="k3-input w-full px-1.5 py-1 text-[11px]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[color:var(--k3-text-tertiary)]">
                {t("End (h)", "Selesai")}
              </span>
              <input
                type="number"
                min={0}
                max={23}
                value={endHourDraft}
                onChange={(e) => setEndHourDraft(Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
                className="k3-input w-full px-1.5 py-1 text-[11px]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[9.5px] text-[color:var(--k3-text-tertiary)]">
                {t("Escalate (m)", "Eskalasi (m)")}
              </span>
              <input
                type="number"
                min={0}
                max={1440}
                value={escalateMinsDraft}
                onChange={(e) =>
                  setEscalateMinsDraft(Math.max(0, Math.min(1440, Number(e.target.value) || 0)))
                }
                className="k3-input w-full px-1.5 py-1 text-[11px]"
              />
            </label>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9.5px] text-[color:var(--k3-text-tertiary)]">
                {t("Quiet Hours Timezone (IANA)", "Zona Waktu Jam Tenang (IANA)")}
              </span>
              <button
                type="button"
                onClick={() => {
                  try {
                    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
                    if (localTz) setDndTimezoneDraft(localTz);
                  } catch {
                    // Ignore
                  }
                }}
                className="text-[9.5px] font-medium text-sky-400 hover:underline"
              >
                {t("Use this device's timezone", "Pakai zona perangkat ini")}
              </button>
            </div>
            <select
              aria-label={t("Quiet Hours Timezone (IANA)", "Zona Waktu Jam Tenang (IANA)")}
              value={dndTimezoneDraft}
              onChange={(e) => setDndTimezoneDraft(e.target.value)}
              className="k3-input w-full px-1.5 py-1 text-[11px]"
            >
              {timezoneOptions.map((opt) => (
                <option key={opt.value || "__server_default__"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await window.sapbot.updateNotificationPreferences({
                    dndEnabled: true,
                    dndStartHour: startHourDraft,
                    dndEndHour: endHourDraft,
                    dndTimezone: dndTimezoneDraft.trim(),
                    escalateApprovalMinutes: escalateMinsDraft,
                  });
                  await load();
                  setQuietHoursOpen(false);
                } finally {
                  setBusy(false);
                }
              }}
              className="k3-cta-primary rounded-lg px-2.5 py-1 text-[10px] font-semibold disabled:opacity-50"
            >
              {t("Save Quiet Hours", "Simpan Jam Tenang")}
            </button>
          </div>
        </div>
      ) : null}

      {summary.items.length === 0 ? (
        <div className="text-[10.5px] text-[color:var(--k3-text-tertiary)]">
          {t("No recorded inbox alerts yet.", "Belum ada riwayat notifikasi tersimpan.")}
        </div>
      ) : (
        <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
          {summary.items.slice(0, 10).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={async () => {
                if (!item.readAt) {
                  await window.sapbot.markNotificationRead(item.id).catch(() => {});
                  await load();
                }
                onSelectTarget?.({
                  agentId: item.agentId,
                  threadId: item.threadId,
                  channelId: item.channelId,
                });
              }}
              className={`k3-surface w-full rounded-lg px-2 py-1.5 text-left transition hover:border-sky-500/40 ${
                item.readAt ? "opacity-65" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-semibold text-[color:var(--k3-text-primary)]">
                <span className="truncate">{item.title}</span>
                <span className="shrink-0 rounded bg-white/10 px-1 py-0.5 text-[9px] font-normal text-[color:var(--k3-text-tertiary)]">
                  {item.category}
                </span>
              </div>
              <div className="mt-0.5 line-clamp-2 text-[10px] text-[color:var(--k3-text-secondary)]">
                {item.body}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
