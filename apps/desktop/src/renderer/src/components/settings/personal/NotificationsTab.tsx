import type { Agent, PersonalSettings, ServerSettings, UpdateAgentInput } from "@sapbot/contracts";
import { Volume2 } from "lucide-react";
import type React from "react";
import { useI18n } from "../../../i18n";
import { playTaskCompletionSound, playUiInteractionSound } from "../../../sound-fx.js";
import { SettingsCardGroup, SettingsSelectRow, SettingsSwitchRow } from "../SettingsPrimitives.js";

export interface NotificationsTabProps {
  personalSettings: PersonalSettings;
  serverSettings: ServerSettings;
  platform?: string;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  agents: Agent[];
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function NotificationsTab({
  personalSettings,
  serverSettings,
  platform,
  onUpdatePersonal,
  agents,
  onUpdateAgent,
  onNotify,
}: NotificationsTabProps): React.JSX.Element {
  const { t } = useI18n();
  const osLabel = platform === "win32" ? "Windows" : platform === "linux" ? "Linux" : "macOS";

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("What you hear · All devices", "Yang Anda dengar · Semua perangkat")}>
        <SettingsSelectRow
          title={t(
            `${serverSettings.computerName} default level`,
            `Level bawaan ${serverSettings.computerName}`,
          )}
          description={t(
            "Default notification policy for all agents on this computer.",
            "Kebijakan notifikasi bawaan untuk semua agen di komputer ini.",
          )}
          value={personalSettings.serverNotificationLevel}
          options={[
            {
              value: "all",
              label: t("All messages & finished turns", "Semua pesan & giliran selesai"),
            },
            {
              value: "mentions",
              label: t("Mentions & replies only", "Hanya penyebutan & balasan"),
            },
            { value: "muted", label: t("Nothing (Muted)", "Senyap (Dibisukan)") },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              serverNotificationLevel: val as PersonalSettings["serverNotificationLevel"],
            })
          }
        />
        <SettingsSwitchRow
          title={t(`Mute ${serverSettings.computerName}`, `Bisukan ${serverSettings.computerName}`)}
          description={t(
            "Temporarily silence all notifications from this computer.",
            "Matikan suara semua notifikasi dari komputer ini untuk sementara.",
          )}
          checked={personalSettings.serverMuted}
          onChange={(checked) => void onUpdatePersonal({ serverMuted: checked })}
        />
        <div className="border-t border-[var(--k3-border-subtle)] p-4">
          <div className="mb-2 text-xs font-semibold text-[var(--k3-text-primary)]">
            {t("Per-Agent Overrides", "Pengaturan Khusus Per Agen")}
          </div>
          <div className="space-y-2">
            {agents.map((agent) => (
              <div
                key={agent.id}
                className="k3-surface k3-row-hover flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-[var(--k3-text-primary)]">
                    {agent.name}
                  </div>
                  <div className="truncate text-[10px] text-[var(--k3-text-tertiary)]">
                    {agent.role || agent.providerId}
                  </div>
                </div>
                <select
                  aria-label={t(
                    `Notification level for ${agent.name}`,
                    `Level notifikasi untuk ${agent.name}`,
                  )}
                  value={agent.notificationLevel}
                  onChange={(e) =>
                    void onUpdateAgent({
                      id: agent.id,
                      notificationLevel: e.target.value as Agent["notificationLevel"],
                    })
                  }
                  className="k3-input rounded-lg px-2.5 py-1 text-xs"
                >
                  <option value="default">
                    {t(
                      `Follow computer (${personalSettings.serverNotificationLevel})`,
                      `Ikuti komputer (${personalSettings.serverNotificationLevel})`,
                    )}
                  </option>
                  <option value="all">{t("All messages", "Semua pesan")}</option>
                  <option value="mentions">{t("Mentions only", "Hanya penyebutan")}</option>
                  <option value="muted">{t("Muted", "Dibisukan")}</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup title={t("This App · Alerts & Sounds", "Aplikasi Ini · Peringatan & Suara")}>
        <SettingsSwitchRow
          title={t("Desktop notifications", "Notifikasi desktop")}
          description={t(
            `Show native ${osLabel} banner alerts when an agent completes a turn or asks a question.`,
            `Tampilkan spanduk peringatan bawaan ${osLabel} saat agen menyelesaikan giliran atau bertanya.`,
          )}
          checked={personalSettings.desktopNotifications}
          onChange={(checked) => void onUpdatePersonal({ desktopNotifications: checked })}
        />
        <SettingsSwitchRow
          title={t("Show message preview", "Tampilkan pratinjau pesan")}
          description={t(
            "Include the beginning of the agent's reply inside the notification banner.",
            "Sertakan awal balasan agen di dalam spanduk notifikasi.",
          )}
          checked={personalSettings.notificationPreview}
          onChange={(checked) => void onUpdatePersonal({ notificationPreview: checked })}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Test desktop notification", "Uji notifikasi desktop")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-secondary)]">
              {t(
                `Send a sample notification right now to verify ${osLabel} permissions.`,
                `Kirim notifikasi contoh sekarang untuk memverifikasi izin ${osLabel}.`,
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (personalSettings.serverMuted) {
                onNotify(
                  t("Notifications are muted for this computer.", "Notifikasi dibisukan untuk komputer ini."),
                );
                return;
              }
              if (!personalSettings.desktopNotifications) {
                onNotify(
                  t(
                    "Desktop notifications are currently turned off.",
                    "Notifikasi desktop sedang dinonaktifkan.",
                  ),
                );
                return;
              }
              const title = t("SapBot Notification Test", "Uji Notifikasi SapBot");
              const body = t(
                "Agents on This Computer are ready to notify you.",
                "Agen di Komputer Ini siap memberi tahu Anda.",
              );
              void window.sapbot
                .testDesktopNotification(title, body)
                .then((res) => {
                  if (res.ok) {
                    playTaskCompletionSound(personalSettings.taskSound);
                    onNotify(t("Test notification dispatched!", "Notifikasi uji dikirim!"));
                  } else {
                    onNotify(
                      res.error ||
                        t(
                          "Desktop notifications are unavailable in this runtime.",
                          "Notifikasi desktop tidak tersedia di runtime ini.",
                        ),
                    );
                  }
                })
                .catch(() => {
                  if (!("Notification" in window)) {
                    onNotify(
                      t(
                        "Desktop notifications are unavailable in this runtime.",
                        "Notifikasi desktop tidak tersedia di runtime ini.",
                      ),
                    );
                    return;
                  }
                  if (Notification.permission === "granted") {
                    new Notification(title, { body });
                    playTaskCompletionSound(personalSettings.taskSound);
                    onNotify(t("Test notification dispatched!", "Notifikasi uji dikirim!"));
                  } else if (Notification.permission === "default") {
                    void Notification.requestPermission().then((perm) => {
                      if (perm === "granted") {
                        new Notification(title, { body });
                        playTaskCompletionSound(personalSettings.taskSound);
                        onNotify(t("Test notification dispatched!", "Notifikasi uji dikirim!"));
                      } else {
                        onNotify(
                          t(
                            "Notification permission was denied. Enable it in macOS System Settings.",
                            "Izin notifikasi ditolak. Aktifkan di Pengaturan Sistem macOS.",
                          ),
                        );
                      }
                    });
                  } else {
                    onNotify(
                      t(
                        "Notifications are blocked. Enable SapBot in macOS System Settings → Notifications.",
                        "Notifikasi diblokir. Aktifkan SapBot di Pengaturan Sistem macOS → Notifikasi.",
                      ),
                    );
                  }
                });
            }}
            className="k3-cta-secondary px-3 py-1.5 text-xs"
          >
            {t("Send test notification", "Kirim notifikasi uji")}
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Task completion sound", "Suara penyelesaian tugas")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-secondary)]">
              {t(
                "Play a subtle audio cue when an agent finishes a background task.",
                "Putar isyarat suara halus saat agen menyelesaikan tugas latar belakang.",
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label={t("Task completion sound", "Suara penyelesaian tugas")}
              value={personalSettings.taskSound}
              onChange={(e) => {
                const next = e.target.value as PersonalSettings["taskSound"];
                playTaskCompletionSound(next);
                void onUpdatePersonal({ taskSound: next });
              }}
              className="k3-input px-2.5 py-1.5 text-xs"
            >
              <option value="off">{t("Off", "Mati")}</option>
              <option value="classic">{t("Classic Tone", "Nada Klasik")}</option>
              <option value="default">{t("SapBot Default", "Bawaan SapBot")}</option>
              <option value="mech">{t("Mechanical Key", "Tombol Mekanis")}</option>
              <option value="bubble">{t("Soft Bubble", "Gelembung Halus")}</option>
              <option value="press">{t("Tactile Press", "Tekan Taktil")}</option>
            </select>
            <button
              type="button"
              aria-label={t("Preview task completion sound", "Pratinjau suara penyelesaian tugas")}
              onClick={() => playTaskCompletionSound(personalSettings.taskSound)}
              className="k3-cta-secondary p-1.5"
              title={t("Preview sound", "Pratinjau suara")}
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <SettingsSwitchRow
          title={t("Interface sound feedback", "Umpan balik suara antarmuka")}
          description={t(
            "Play subtle tactile sounds when sending messages or toggling controls.",
            "Putar suara taktil halus saat mengirim pesan atau menekan tombol kontrol.",
          )}
          checked={personalSettings.soundFeedback}
          onChange={(checked) => {
            if (checked) {
              playUiInteractionSound(true, personalSettings.soundTheme);
            }
            void onUpdatePersonal({ soundFeedback: checked });
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Interface sound theme", "Tema suara antarmuka")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-secondary)]">
              {t(
                "Audio style used for tactile clicks and message send feedback.",
                "Gaya audio untuk klik taktil dan umpan balik pengiriman pesan.",
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label={t("Interface sound theme", "Tema suara antarmuka")}
              value={personalSettings.soundTheme}
              onChange={(e) => {
                const next = e.target.value as PersonalSettings["soundTheme"];
                playUiInteractionSound(true, next);
                void onUpdatePersonal({ soundTheme: next });
              }}
              className="k3-input px-2.5 py-1.5 text-xs"
            >
              <option value="default">{t("SapBot Default", "Bawaan SapBot")}</option>
              <option value="mech">{t("Mechanical Key", "Tombol Mekanis")}</option>
              <option value="bubble">{t("Soft Bubble", "Gelembung Halus")}</option>
              <option value="press">{t("Tactile Press", "Tekan Taktil")}</option>
            </select>
            <button
              type="button"
              aria-label={t("Preview interface sound theme", "Pratinjau tema suara antarmuka")}
              onClick={() => playUiInteractionSound(true, personalSettings.soundTheme)}
              className="k3-cta-secondary p-1.5"
              title={t("Preview sound theme", "Pratinjau tema suara")}
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </SettingsCardGroup>
    </div>
  );
}
