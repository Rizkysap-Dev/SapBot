import type { NotificationInboxSummary } from "@sapbot/contracts";
import { CheckCheck, MoonStar } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n.js";

export interface NotificationCenterInboxPanelProps {
  onSelectTarget?: (target: {
    agentId?: string | null;
    threadId?: string | null;
    channelId?: string | null;
  }) => void;
}

export function NotificationCenterInboxPanel({ onSelectTarget }: NotificationCenterInboxPanelProps) {
  const { t } = useI18n();
  const [summary, setSummary] = useState<NotificationInboxSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await window.sapbot.listNotifications({ limit: 15 });
      setSummary(res);
    } catch {
      // Ignore if host session is not ready
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!summary) return null;

  return (
    <div className="mt-2.5 border-t border-[color:var(--k3-border-subtle)] pt-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[color:var(--k3-text-tertiary)]">
          {t("Inbox History", "Riwayat Notifikasi")} ({summary.unreadCount})
        </span>
        <div className="flex items-center gap-1.5">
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
