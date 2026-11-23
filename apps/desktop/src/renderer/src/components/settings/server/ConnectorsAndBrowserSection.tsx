import type { MacNodeStatus, ServerSettings } from "@sapbot/contracts";
import { Trash2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useI18n } from "../../../i18n";
import { BrowserProxiesPanel } from "../../BrowserProxiesPanel";
import { ConnectorsPanel } from "../../ConnectorsPanel";
import { SettingsCardGroup } from "../SettingsPrimitives.js";

export interface BrowserProfilesSectionProps {
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function BrowserProfilesSection({
  serverSettings,
  onUpdateServer,
  onNotify,
}: BrowserProfilesSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [profileNameDraft, setProfileNameDraft] = useState("");
  const [profileProxyDraft, setProfileProxyDraft] = useState("");
  const [profileUserAgentDraft, setProfileUserAgentDraft] = useState("");
  const [confirmProfileId, setConfirmProfileId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Named Browser Profiles & Proxy Routing", "Profil Peramban Bernama & Rute Proksi")}
      >
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              aria-label={t("Browser profile name", "Nama profil peramban")}
              value={profileNameDraft}
              onChange={(e) => setProfileNameDraft(e.target.value)}
              placeholder={t(
                "Profile Name (e.g. Trading / Social Media)",
                "Nama Profil (mis. Trading / Media Sosial)",
              )}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            />
            <input
              type="text"
              aria-label={t("Optional proxy URL", "URL proksi opsional")}
              value={profileProxyDraft}
              onChange={(e) => setProfileProxyDraft(e.target.value)}
              placeholder={t(
                "Optional Proxy (http://127.0.0.1:7890)",
                "Proksi Opsional (http://127.0.0.1:7890)",
              )}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
            />
            <div className="flex gap-2">
              <input
                type="text"
                aria-label={t("Optional User-Agent override", "User-Agent kustom opsional")}
                value={profileUserAgentDraft}
                onChange={(e) => setProfileUserAgentDraft(e.target.value)}
                placeholder={t("Optional User-Agent override", "User-Agent kustom (opsional)")}
                className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
              />
              <button
                type="button"
                onClick={() => {
                  if (!profileNameDraft.trim()) return;
                  const next = [
                    ...serverSettings.browserProfiles,
                    {
                      id: crypto.randomUUID(),
                      name: profileNameDraft.trim(),
                      proxyUrl: profileProxyDraft.trim(),
                      userAgent: profileUserAgentDraft.trim(),
                      createdAt: new Date().toISOString(),
                    },
                  ];
                  void onUpdateServer({ browserProfiles: next });
                  setProfileNameDraft("");
                  setProfileProxyDraft("");
                  setProfileUserAgentDraft("");
                  onNotify(t("Browser profile created!", "Profil peramban berhasil dibuat!"));
                }}
                className="shrink-0 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C]"
              >
                {t("Add Profile", "Tambah Profil")}
              </button>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            {serverSettings.browserProfiles.map((prof) => (
              <div
                key={prof.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-200">{prof.name}</div>
                  <div className="truncate font-mono text-[10px] text-slate-400">
                    {prof.proxyUrl
                      ? `${t("Proxy", "Proksi")}: ${prof.proxyUrl}`
                      : t("Direct connection · Isolated cookie jar", "Koneksi langsung · Cookie terisolasi")}
                  </div>
                  {prof.userAgent ? (
                    <div className="mt-0.5 truncate font-mono text-[10px] text-sky-400">
                      UA: {prof.userAgent}
                    </div>
                  ) : null}
                </div>
                {confirmProfileId === prof.id ? (
                  <div className="inline-flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmProfileId(null);
                        void onUpdateServer({
                          browserProfiles: serverSettings.browserProfiles.filter((p) => p.id !== prof.id),
                        });
                      }}
                      className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                    >
                      {t("Delete?", "Hapus?")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmProfileId(null)}
                      className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={t(`Delete profile ${prof.name}`, `Hapus profil ${prof.name}`)}
                    onClick={() => setConfirmProfileId(prof.id)}
                    className="shrink-0 text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          "Browser Proxy Relays (HTTP / HTTPS / SOCKS5)",
          "Relay Proksi Peramban (HTTP / HTTPS / SOCKS5)",
        )}
      >
        <div className="p-4">
          <BrowserProxiesPanel onNotify={onNotify} />
        </div>
      </SettingsCardGroup>
    </div>
  );
}

export interface ConnectorsSectionProps {
  isRemote: boolean;
  macNodeStatus: MacNodeStatus | null;
  onNotify: (msg: string) => void;
}

export function ConnectorsSection({
  isRemote,
  macNodeStatus,
  onNotify,
}: ConnectorsSectionProps): React.JSX.Element {
  const { t } = useI18n();

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t(
          "Enterprise Connectors & External Password Managers",
          "Konektor Enterprise & Pengelola Kata Sandi Eksternal",
        )}
      >
        <div className="p-4">
          <ConnectorsPanel
            isRemote={isRemote}
            macNodeConnected={Boolean(macNodeStatus?.connected)}
            macNodeAppleAllowed={Boolean(macNodeStatus?.allowAppleAutomation)}
            onNotify={onNotify}
          />
        </div>
      </SettingsCardGroup>
    </div>
  );
}
