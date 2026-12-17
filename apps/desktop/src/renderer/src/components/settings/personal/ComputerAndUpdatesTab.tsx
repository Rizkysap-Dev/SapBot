import type {
  ComputerUseResult,
  MacAutomationResult,
  PersonalSettings,
  UpdateCheckResult,
} from "@sapbot/contracts";
import { ExternalLink } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import type { AppInfo, RemoteConnectionState } from "../../../../../shared/desktop-api.js";
import { useI18n } from "../../../i18n";
import { SettingsCardGroup, SettingsSelectRow, SettingsSwitchRow } from "../SettingsPrimitives.js";

export interface AppBehaviorTabProps {
  isRemote: boolean;
  localPlatform?: string;
  personalSettings: PersonalSettings;
  macBehaviorSettings: PersonalSettings;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  updateMacAppBehavior: (patch: Partial<PersonalSettings>) => Promise<void>;
}

export function AppBehaviorTab({
  isRemote,
  localPlatform = "darwin",
  personalSettings,
  macBehaviorSettings,
  onUpdatePersonal,
  updateMacAppBehavior,
}: AppBehaviorTabProps): React.JSX.Element {
  const { t } = useI18n();
  const isMacHost = localPlatform === "darwin";
  const hostNameEn = isMacHost ? "Mac" : localPlatform === "win32" ? "Windows" : "Desktop";
  const osNameEn = isMacHost ? "macOS" : localPlatform === "win32" ? "Windows" : "Linux";

  return (
    <div className="space-y-6">
      {isRemote ? (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-200">
          <span className="font-semibold">{t(`This ${hostNameEn} App`, `Aplikasi ${hostNameEn} Ini`)}:</span>{" "}
          {t(
            `Startup${isMacHost ? ", ⌘Q guard" : ""}, tray backgrounding, and sleep prevention apply only to This ${hostNameEn} App and are saved locally without overwriting your Remote VPS profile.`,
            `Pengaturan mulai otomatis${isMacHost ? ", pelindung ⌘Q" : ""}, latar belakang tray, dan cegah tidur hanya berlaku untuk Aplikasi ${hostNameEn} Ini dan disimpan secara lokal tanpa menimpa profil VPS Remote Anda.`,
          )}
        </div>
      ) : null}
      <SettingsCardGroup
        title={
          isRemote
            ? t(
                `Startup & Quit Behavior (This ${hostNameEn} App)`,
                `Perilaku Mulai & Keluar (Aplikasi ${hostNameEn} Ini)`,
              )
            : t("Startup & Quit Behavior", "Perilaku Mulai & Keluar")
        }
      >
        <SettingsSwitchRow
          title={t("Launch SapBot at login", "Buka SapBot saat masuk")}
          description={t(
            `Start SapBot automatically when you sign in to ${osNameEn}.`,
            `Mulai SapBot otomatis saat Anda masuk ke ${osNameEn}.`,
          )}
          checked={macBehaviorSettings.launchAtLogin}
          onChange={(checked) => void updateMacAppBehavior({ launchAtLogin: checked })}
        />
        <SettingsSwitchRow
          title={t("Restore last workspace on launch", "Pulihkan workspace terakhir saat dibuka")}
          description={t(
            "Reopen the active agent or channel conversation from your previous session.",
            "Buka kembali percakapan agen atau channel aktif dari sesi sebelumnya.",
          )}
          checked={personalSettings.restoreLastWorkspace}
          onChange={(checked) => void onUpdatePersonal({ restoreLastWorkspace: checked })}
        />
        <SettingsSelectRow
          title={
            isMacHost
              ? t("Confirm before quitting (⌘Q Guard)", "Konfirmasi sebelum keluar (Pelindung ⌘Q)")
              : t("Confirm before quitting", "Konfirmasi sebelum keluar")
          }
          description={t(
            "Warn before closing SapBot when agents are actively executing turns.",
            "Beri peringatan sebelum menutup SapBot saat agen sedang aktif menjalankan tugas.",
          )}
          value={macBehaviorSettings.quitGuard}
          options={[
            { value: "working", label: t("When agents are working", "Saat agen sedang bekerja") },
            { value: "always", label: t("Always ask before quitting", "Selalu tanya sebelum keluar") },
            { value: "never", label: t("Quit immediately", "Langsung keluar") },
          ]}
          onChange={(val) => void updateMacAppBehavior({ quitGuard: val as PersonalSettings["quitGuard"] })}
        />
        {isMacHost ? (
          <SettingsSwitchRow
            title={t("Require double ⌘Q press to quit", "Wajib tekan ⌘Q dua kali untuk keluar")}
            description={t(
              "Prevents accidental Cmd+Q quits on macOS by requiring a second ⌘Q press within 4 seconds.",
              "Mencegah aplikasi tertutup tak sengaja lewat Cmd+Q di macOS dengan meminta tekan ⌘Q dua kali dalam 4 detik.",
            )}
            checked={macBehaviorSettings.confirmQuitWithDoubleCmdQ}
            onChange={(checked) => void updateMacAppBehavior({ confirmQuitWithDoubleCmdQ: checked })}
          />
        ) : null}
      </SettingsCardGroup>

      <SettingsCardGroup
        title={
          isRemote
            ? t(
                `Background & Power (This ${hostNameEn} App)`,
                `Latar Belakang & Daya (Aplikasi ${hostNameEn} Ini)`,
              )
            : t("Background & Power", "Latar Belakang & Daya")
        }
      >
        <SettingsSwitchRow
          title={
            isMacHost
              ? t(
                  "Keep running in menu bar when window closes",
                  "Tetap berjalan di bilah menu saat jendela ditutup",
                )
              : t(
                  "Keep running in system tray when window closes",
                  "Tetap berjalan di system tray saat jendela ditutup",
                )
          }
          description={t(
            "Allow cron routines, webhooks, and mobile connections to continue in background.",
            "Izinkan rutinitas cron, webhook, dan koneksi seluler tetap berjalan di latar belakang.",
          )}
          checked={macBehaviorSettings.keepRunningInBackground}
          onChange={(checked) => void updateMacAppBehavior({ keepRunningInBackground: checked })}
        />
        <SettingsSwitchRow
          title={t(
            `Keep ${hostNameEn} awake while agents work`,
            `Cegah ${hostNameEn} tidur saat agen bekerja`,
          )}
          description={t(
            `Prevent ${osNameEn} from sleeping while an agent turn or workflow is running.`,
            `Cegah ${osNameEn} masuk mode tidur saat agen atau alur kerja sedang berjalan.`,
          )}
          checked={macBehaviorSettings.keepAwake}
          onChange={(checked) => void updateMacAppBehavior({ keepAwake: checked })}
        />
        <SettingsSwitchRow
          title={t("Keep awake on battery power", "Tetap terjaga dengan daya baterai")}
          description={t(
            "Continue preventing sleep even when your laptop is unplugged.",
            "Terus cegah mode tidur meskipun laptop tidak terhubung ke pengisi daya.",
          )}
          checked={macBehaviorSettings.keepAwakeOnBattery}
          onChange={(checked) => void updateMacAppBehavior({ keepAwakeOnBattery: checked })}
        />
      </SettingsCardGroup>
    </div>
  );
}

export interface ComputerUseTabProps {
  isRemoteLinux: boolean;
  cuaStatus: { enabled: boolean; platform: string };
  onCuaStatusChange: (next: { enabled: boolean; platform: string }) => void;
  onNotify: (msg: string) => void;
}

export function ComputerUseTab({
  isRemoteLinux,
  cuaStatus,
  onCuaStatusChange,
  onNotify,
}: ComputerUseTabProps): React.JSX.Element {
  const { t } = useI18n();
  const [cuaResult, setCuaResult] = useState<ComputerUseResult | null>(null);
  const [macAutomationResults, setMacAutomationResults] = useState<MacAutomationResult[]>([]);
  const [requestingMacAuto, setRequestingMacAuto] = useState(false);

  const isMacHost = !isRemoteLinux && cuaStatus.platform === "darwin";
  const isWindowsHost = !isRemoteLinux && cuaStatus.platform === "win32";

  return (
    <div className="space-y-6">
      {isWindowsHost ? (
        <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 px-4 py-3 text-xs text-amber-200">
          {t(
            "Local Windows GUI Computer Use (screen capture & OS pointer automation) is not supported in this release. You can still use Browser Playwright automation, terminal tools, or connect to a Linux VPS / Mac host.",
            "Kontrol Komputer GUI lokal di Windows (tangkapan layar & otomasi kursor OS) belum didukung pada rilis ini. Anda tetap bisa memakai otomasi Browser Playwright, terminal, atau menghubungkan ke host Linux VPS / Mac.",
          )}
        </div>
      ) : null}
      <SettingsCardGroup
        title={
          isRemoteLinux
            ? t("VPS Computer Use & GUI Automation", "Penggunaan Komputer VPS & Otomasi GUI")
            : isWindowsHost
              ? t("Windows Computer Use & GUI Automation", "Penggunaan Komputer Windows & Otomasi GUI")
              : t("macOS Computer Use & GUI Automation", "Penggunaan Komputer macOS & Otomasi GUI")
        }
      >
        <SettingsSwitchRow
          title={
            isRemoteLinux
              ? t(
                  "Enable Computer Use (Xvfb Screen Capture & xdotool Control)",
                  "Aktifkan Penggunaan Komputer (Tangkapan Layar Xvfb & Kontrol xdotool)",
                )
              : t(
                  "Enable Computer Use (Accessibility & Screen Capture)",
                  "Aktifkan Penggunaan Komputer (Aksesibilitas & Tangkapan Layar)",
                )
          }
          description={
            isRemoteLinux
              ? t(
                  "Allow authorized agents to capture screenshots, inspect windows, and click/type on the VPS virtual desktop.",
                  "Izinkan agen terotorisasi mengambil tangkapan layar, memeriksa jendela, dan mengklik/mengetik di desktop virtual VPS.",
                )
              : t(
                  "Allow authorized agents to capture screenshots, inspect windows, and click/type on macOS.",
                  "Izinkan agen terotorisasi mengambil tangkapan layar, memeriksa jendela, dan mengklik/mengetik di macOS.",
                )
          }
          checked={cuaStatus.enabled}
          onChange={async (checked) => {
            try {
              const next = await window.sapbot.setComputerUseEnabled(checked);
              onCuaStatusChange(next);
              onNotify(
                next.enabled
                  ? t("Computer Use enabled", "Penggunaan Komputer diaktifkan")
                  : t("Computer Use disabled", "Penggunaan Komputer dinonaktifkan"),
              );
            } catch (err) {
              onNotify(
                err instanceof Error
                  ? err.message
                  : t("Failed to update Computer Use state.", "Gagal mengubah status Kontrol Komputer."),
              );
            }
          }}
        />
        <div className="space-y-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
            {t("Test Computer Use Actions", "Uji Aksi Penggunaan Komputer")}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await window.sapbot.runComputerUseAction({ action: "screenshot" });
                  setCuaResult(res);
                } catch (err) {
                  onNotify(
                    err instanceof Error
                      ? err.message
                      : t("Failed to capture screenshot.", "Gagal mengambil tangkapan layar."),
                  );
                }
              }}
              className="rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
            >
              {t("Capture Screenshot", "Ambil Tangkapan Layar")}
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await window.sapbot.runComputerUseAction({ action: "active_window" });
                  setCuaResult(res);
                } catch (err) {
                  onNotify(
                    err instanceof Error
                      ? err.message
                      : t("Failed to inspect active window.", "Gagal memeriksa jendela aktif."),
                  );
                }
              }}
              className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs"
            >
              {t("Active Window Info", "Info Jendela Aktif")}
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await window.sapbot.runComputerUseAction({ action: "clipboard_get" });
                  setCuaResult(res);
                } catch (err) {
                  onNotify(
                    err instanceof Error
                      ? err.message
                      : t("Failed to read clipboard.", "Gagal membaca papan klip."),
                  );
                }
              }}
              className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs"
            >
              {t("Read Clipboard", "Baca Papan Klip")}
            </button>
          </div>
          {cuaResult ? (
            <div className="k3-surface rounded-xl p-3 text-xs">
              <div className="font-semibold text-emerald-300">{cuaResult.summary}</div>
              {cuaResult.data ? (
                <pre className="mt-1 overflow-x-auto font-mono text-[11px] text-[var(--k3-text-secondary)]">
                  {cuaResult.data}
                </pre>
              ) : null}
              {cuaResult.screenshotDataUrl ? (
                <img
                  src={cuaResult.screenshotDataUrl}
                  alt={t("Captured screen", "Tangkapan layar")}
                  className="mt-2 max-h-56 rounded-lg border border-[var(--k3-border-subtle)]"
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </SettingsCardGroup>

      {isMacHost ? (
        <SettingsCardGroup title={t("Apple Apps Automation Permissions", "Izin Otomasi Aplikasi Apple")}>
          <div className="space-y-3 p-4">
            <p className="text-xs text-[var(--k3-text-tertiary)]">
              {t(
                "Request macOS Automation consent for Apple productivity apps before agents run Calendar, Contacts, Mail, Notes, Reminders, Messages, or Safari workflows.",
                "Minta persetujuan Otomasi macOS untuk aplikasi produktivitas Apple sebelum agen menjalankan alur Kalender, Kontak, Mail, Catatan, Pengingat, Pesan, atau Safari.",
              )}
            </p>
            <button
              type="button"
              disabled={requestingMacAuto}
              onClick={async () => {
                setRequestingMacAuto(true);
                try {
                  const results = await window.sapbot.requestMacAutomation([
                    "calendar",
                    "contacts",
                    "mail",
                    "notes",
                    "reminders",
                    "messages",
                    "safari",
                  ]);
                  setMacAutomationResults(results);
                } catch (err) {
                  onNotify(
                    err instanceof Error
                      ? err.message
                      : t("Failed to request macOS permissions.", "Gagal meminta izin macOS."),
                  );
                } finally {
                  setRequestingMacAuto(false);
                }
              }}
              className="rounded-xl bg-sky-500/20 px-3.5 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30 disabled:opacity-50"
            >
              {requestingMacAuto
                ? t("Checking macOS Prompts...", "Memeriksa Dialog macOS...")
                : t("Request Apple App Permissions", "Minta Izin Aplikasi Apple")}
            </button>
            {macAutomationResults.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {macAutomationResults.map((res) => (
                  <span
                    key={res.target}
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                      res.status === "granted"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : res.status === "denied"
                          ? "bg-rose-500/15 text-rose-300"
                          : "k3-elevated text-[var(--k3-text-tertiary)]"
                    }`}
                  >
                    {res.target}:{" "}
                    {res.status === "granted"
                      ? t("granted", "diizinkan")
                      : res.status === "denied"
                        ? t("denied", "ditolak")
                        : res.status}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </SettingsCardGroup>
      ) : null}
    </div>
  );
}

export interface UpdatesTabProps {
  personalSettings: PersonalSettings;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  appInfo: AppInfo | null;
  isRemote: boolean;
  remoteState?: RemoteConnectionState | null;
  onNotify: (msg: string) => void;
}

export function UpdatesTab({
  personalSettings,
  onUpdatePersonal,
  appInfo,
  isRemote,
  remoteState,
  onNotify,
}: UpdatesTabProps): React.JSX.Element {
  const { t } = useI18n();
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [vpsUpdateCheckResult, setVpsUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [checkingVpsUpdates, setCheckingVpsUpdates] = useState(false);

  const activeServerId = remoteState?.activeServerId ?? "local";
  useEffect(() => {
    setVpsUpdateCheckResult(null);
  }, [activeServerId]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("Desktop App Updates", "Pembaruan Aplikasi Desktop")}>
        <SettingsSelectRow
          title={t("Release track", "Jalur rilis")}
          description={t(
            "Choose Stable production releases or early Preview builds for your Desktop app.",
            "Pilih rilis produksi Stabil atau versi Pratinjau awal untuk aplikasi Desktop.",
          )}
          value={personalSettings.updateTrack}
          options={[
            { value: "Stable", label: t("Stable (Recommended)", "Stabil (Disarankan)") },
            { value: "Preview", label: t("Preview", "Pratinjau") },
          ]}
          onChange={(val) => void onUpdatePersonal({ updateTrack: val as PersonalSettings["updateTrack"] })}
        />
        <div className="space-y-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("Installed Desktop App version:", "Versi Aplikasi Desktop terpasang:")} SapBot v
                {appInfo?.version ?? "0.7.1"}
              </div>
              <div
                className={`text-[11px] ${
                  updateCheckResult?.status === "unavailable"
                    ? "text-[#FF9829]"
                    : updateCheckResult?.status === "update-available"
                      ? "text-[#3B9EFF]"
                      : updateCheckResult
                        ? "text-[#2CE58B]"
                        : "text-[var(--k3-text-secondary)]"
                }`}
              >
                {updateCheckResult
                  ? updateCheckResult.status === "update-available"
                    ? t(
                        `Update available: v${updateCheckResult.latestVersion} (${updateCheckResult.track})`,
                        `Pembaruan tersedia: v${updateCheckResult.latestVersion} (${updateCheckResult.track})`,
                      )
                    : updateCheckResult.status === "unavailable"
                      ? (updateCheckResult.error ??
                        t("Update feed unavailable", "Sumber pembaruan tidak tersedia"))
                      : t(
                          `Up to date (v${updateCheckResult.latestVersion ?? appInfo?.version ?? "0.7.1"})`,
                          `Sudah versi terbaru (v${updateCheckResult.latestVersion ?? appInfo?.version ?? "0.7.1"})`,
                        )
                  : t("Local-First Desktop Host", "Host Desktop Lokal-Utama")}
              </div>
            </div>
            <button
              type="button"
              disabled={checkingUpdates}
              onClick={async () => {
                setCheckingUpdates(true);
                try {
                  const res = await (
                    window.sapbot.remote?.checkDesktopUpdates ?? window.sapbot.checkForUpdates
                  )();
                  setUpdateCheckResult(res);
                  onNotify(
                    res.status === "update-available"
                      ? t(
                          `Update v${res.latestVersion} available!`,
                          `Pembaruan v${res.latestVersion} tersedia!`,
                        )
                      : res.status === "unavailable"
                        ? (res.error ??
                          t(
                            "Unable to reach the update server right now.",
                            "Tidak dapat menghubungi server pembaruan saat ini.",
                          ))
                        : t(
                            "SapBot Desktop is running the latest version.",
                            "Aplikasi SapBot Desktop sudah menggunakan versi terbaru.",
                          ),
                  );
                } catch (err) {
                  onNotify(
                    err instanceof Error
                      ? err.message
                      : t("Failed to check for updates.", "Gagal memeriksa pembaruan."),
                  );
                } finally {
                  setCheckingUpdates(false);
                }
              }}
              className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            >
              {checkingUpdates
                ? t("Checking...", "Memeriksa...")
                : t("Check Desktop App Updates", "Periksa Pembaruan Aplikasi Desktop")}
            </button>
          </div>
          {updateCheckResult?.releaseNotes ? (
            <div className="k3-surface rounded-xl p-3 text-[11px] text-[var(--k3-text-secondary)]">
              <p className="whitespace-pre-wrap">{updateCheckResult.releaseNotes}</p>
              {updateCheckResult.releaseUrl ? (
                <button
                  type="button"
                  onClick={() =>
                    updateCheckResult.releaseUrl &&
                    void window.sapbot.openExternalUrl(updateCheckResult.releaseUrl).catch(() => {})
                  }
                  className="mt-2 inline-flex items-center gap-1 font-semibold text-emerald-300 hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{t("Open Release Page", "Buka Halaman Rilis")}</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </SettingsCardGroup>

      {isRemote ? (
        <SettingsCardGroup
          title={t("VPS Server Updates (Remote Host)", "Pembaruan Server VPS (Host Remote)")}
        >
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("Active VPS Server:", "Server VPS Aktif:")}{" "}
                  {remoteState?.activeProfile?.name ?? remoteState?.activeServerId} (v
                  {remoteState?.descriptor?.version ?? appInfo?.version ?? "0.7.1"})
                </div>
                <div
                  className={`text-[11px] ${
                    vpsUpdateCheckResult?.status === "unavailable"
                      ? "text-[#FF9829]"
                      : vpsUpdateCheckResult?.status === "update-available"
                        ? "text-[#3B9EFF]"
                        : vpsUpdateCheckResult
                          ? "text-[#2CE58B]"
                          : "text-[var(--k3-text-secondary)]"
                  }`}
                >
                  {vpsUpdateCheckResult
                    ? vpsUpdateCheckResult.status === "update-available"
                      ? t(
                          `VPS update available: v${vpsUpdateCheckResult.latestVersion} (${vpsUpdateCheckResult.track})`,
                          `Pembaruan VPS tersedia: v${vpsUpdateCheckResult.latestVersion} (${vpsUpdateCheckResult.track})`,
                        )
                      : vpsUpdateCheckResult.status === "unavailable"
                        ? (vpsUpdateCheckResult.error ??
                          t("VPS update feed unavailable", "Sumber pembaruan VPS tidak tersedia"))
                        : t(
                            `VPS up to date (v${vpsUpdateCheckResult.latestVersion ?? remoteState?.descriptor?.version ?? appInfo?.version ?? "0.7.1"})`,
                            `Server VPS versi terbaru (v${vpsUpdateCheckResult.latestVersion ?? remoteState?.descriptor?.version ?? appInfo?.version ?? "0.7.1"})`,
                          )
                    : t(
                        "Check the Remote VPS host build against the configured update feed.",
                        "Periksa versi host VPS Remote terhadap sumber pembaruan.",
                      )}
                </div>
              </div>
              <button
                type="button"
                disabled={checkingVpsUpdates}
                onClick={async () => {
                  setCheckingVpsUpdates(true);
                  try {
                    const res = await window.sapbot.checkForUpdates();
                    setVpsUpdateCheckResult(res);
                    onNotify(
                      res.status === "update-available"
                        ? t(
                            `VPS update v${res.latestVersion} available!`,
                            `Pembaruan VPS v${res.latestVersion} tersedia!`,
                          )
                        : t(
                            "Remote VPS server is running the latest version.",
                            "Server VPS Remote sudah menggunakan versi terbaru.",
                          ),
                    );
                  } catch (err) {
                    onNotify(
                      err instanceof Error
                        ? err.message
                        : t("Failed to check VPS updates.", "Gagal memeriksa pembaruan VPS."),
                    );
                  } finally {
                    setCheckingVpsUpdates(false);
                  }
                }}
                className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                {checkingVpsUpdates
                  ? t("Checking...", "Memeriksa...")
                  : t("Check VPS Server Updates", "Periksa Pembaruan Server VPS")}
              </button>
            </div>
            {vpsUpdateCheckResult?.releaseNotes ? (
              <div className="k3-surface rounded-xl p-3 text-[11px] text-[var(--k3-text-secondary)]">
                <p className="whitespace-pre-wrap">{vpsUpdateCheckResult.releaseNotes}</p>
                {vpsUpdateCheckResult.releaseUrl ? (
                  <button
                    type="button"
                    onClick={() =>
                      vpsUpdateCheckResult.releaseUrl &&
                      void window.sapbot.openExternalUrl(vpsUpdateCheckResult.releaseUrl).catch(() => {})
                    }
                    className="mt-2 inline-flex items-center gap-1 font-semibold text-emerald-300 hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{t("Open Release Page", "Buka Halaman Rilis")}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </SettingsCardGroup>
      ) : null}
    </div>
  );
}
