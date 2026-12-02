import type { PersonalSettings } from "@sapbot/contracts";
import type React from "react";
import { useI18n } from "../../../i18n";
import { formatModKey, isDarwinPlatform } from "../../../utils/platform-labels.js";
import { SettingsCardGroup, SettingsSelectRow, SettingsSwitchRow } from "../SettingsPrimitives.js";

export interface GeneralTabProps {
  personalSettings: PersonalSettings;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  platform?: string;
}

export function GeneralTab({
  personalSettings,
  onUpdatePersonal,
  platform,
}: GeneralTabProps): React.JSX.Element {
  const { t } = useI18n();
  const modKey = formatModKey(platform);

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("Conversations", "Percakapan")}>
        <SettingsSelectRow
          title={t("Send shortcut", "Pintasan kirim")}
          description={t(
            "Choose which key chord sends a message in agent and channel chats.",
            "Pilih tombol yang mengirimkan pesan di obrolan agen dan channel.",
          )}
          value={personalSettings.sendShortcut}
          options={[
            {
              value: "enter",
              label: t("Enter (Shift + Enter for new line)", "Enter (Shift + Enter untuk baris baru)"),
            },
            {
              value: "mod-enter",
              label: t(
                `${modKey} + Enter (Enter for new line)`,
                `${modKey} + Enter (Enter untuk baris baru)`,
              ),
            },
          ]}
          onChange={(val) => void onUpdatePersonal({ sendShortcut: val as PersonalSettings["sendShortcut"] })}
        />
        <SettingsSelectRow
          title={t("When an agent is busy", "Saat agen sedang sibuk")}
          description={t(
            "How SapBot handles a message sent while the agent is already running a turn.",
            "Cara SapBot menangani pesan yang dikirim saat agen masih menjalankan giliran.",
          )}
          value={personalSettings.busyMessageMode}
          options={[
            {
              value: "queue",
              label: t("Queue message for next turn", "Antrekan pesan untuk giliran berikutnya"),
            },
            {
              value: "steer",
              label: t("Steer running turn immediately", "Arahkan giliran yang berjalan seketika"),
            },
            { value: "default", label: t("Follow host default", "Ikuti default host") },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              busyMessageMode: val as PersonalSettings["busyMessageMode"],
            })
          }
        />
        <SettingsSelectRow
          title={t("Sidebar chat order", "Urutan obrolan sidebar")}
          description={t(
            "Sort agents in the left sidebar by recent activity, alphabetical A–Z, or manual order.",
            "Urutkan agen di sidebar kiri berdasarkan aktivitas terbaru, alfabetis A–Z, atau urutan manual.",
          )}
          value={personalSettings.sidebarChatOrder}
          options={[
            { value: "recent", label: t("Recent activity", "Aktivitas terbaru") },
            { value: "alphabetical", label: t("Alphabetical (A–Z)", "Alfabetis (A–Z)") },
            { value: "manual", label: t("Manual order", "Urutan manual") },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              sidebarChatOrder: val as PersonalSettings["sidebarChatOrder"],
            })
          }
        />
        <SettingsSwitchRow
          title={t("Show agent steps", "Tampilkan langkah agen")}
          description={t(
            "Expand reasoning thoughts, tool calls, and memory updates automatically.",
            "Buka proses penalaran, pemanggilan alat, dan pembaruan memori secara otomatis.",
          )}
          checked={personalSettings.showAgentSteps}
          onChange={(checked) => void onUpdatePersonal({ showAgentSteps: checked })}
        />
        <SettingsSwitchRow
          title={t("Compact message actions", "Aksi pesan ringkas")}
          description={t(
            "Show quick React, Branch, and Pin buttons inline beside each message.",
            "Tampilkan tombol Reaksi, Cabang, dan Sematkan secara ringkas di samping pesan.",
          )}
          checked={personalSettings.compactMessageActions}
          onChange={(checked) => void onUpdatePersonal({ compactMessageActions: checked })}
        />
        <SettingsSelectRow
          title={t("Open external links in", "Buka tautan eksternal di")}
          description={t(
            "Where web links clicked in conversations should open.",
            "Tempat tautan web yang diklik dalam percakapan akan dibuka.",
          )}
          value={personalSettings.externalLinkTarget}
          options={[
            {
              value: "default-browser",
              label: isDarwinPlatform(platform)
                ? t("Default macOS browser", "Browser default macOS")
                : t("Default system browser", "Browser default sistem"),
            },
            {
              value: "sapbot-browser",
              label: t("SapBot embedded browser", "Browser tersemat SapBot"),
            },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              externalLinkTarget: val as PersonalSettings["externalLinkTarget"],
            })
          }
        />
        <div className="flex items-center justify-between gap-4 border-t border-slate-800/70 px-4 py-3">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {t("First-run Setup Wizard", "Panduan Penyiapan Awal")}
            </div>
            <div className="text-[11px] text-slate-400">
              {isDarwinPlatform(platform)
                ? t(
                    "Re-open onboarding to connect AI subscriptions, free local models, or macOS permissions.",
                    "Buka kembali penyiapan awal untuk menghubungkan langganan AI, model lokal gratis, atau izin macOS.",
                  )
                : t(
                    "Re-open onboarding to connect AI subscriptions, free local models, or host permissions.",
                    "Buka kembali penyiapan awal untuk menghubungkan langganan AI, model lokal gratis, atau izin sistem.",
                  )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onUpdatePersonal({ onboardingCompleted: false })}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-sky-300 hover:border-sky-500/50 hover:bg-slate-800"
          >
            {t("Launch Setup Wizard", "Buka Panduan Penyiapan")}
          </button>
        </div>
      </SettingsCardGroup>
    </div>
  );
}
