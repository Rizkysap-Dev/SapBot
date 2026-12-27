import type {
  AdminUnlockStatus,
  Agent,
  AuthDeviceSession,
  Channel,
  HostBridgeInfo,
  InitOwnerAccountInput,
  PersonalSettings,
  RoutineItem,
  SecurityComfortLevel,
  ServerSettings,
  Workflow,
} from "@sapbot/contracts";
import { ArrowRight, Fingerprint, Lock, ShieldCheck, Unlock } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import type { BiometricAdminPinStatus } from "../../../../../shared/desktop-api.js";
import { useI18n } from "../../../i18n";
import { detectDesktopPlatform } from "../../../utils/platform-labels.js";
import { BiometricAdminPinControl } from "../../BiometricAdminPinControl.js";
import { K3Checkbox, K3Skeleton } from "../../K3Primitives.js";
import { PasswordInput } from "../../PasswordInput.js";
import { VpsConnectQrBox } from "../../VpsConnectQrBox.js";
import { VpsOwnerSetupCard } from "../../VpsOwnerSetupCard.js";
import { SettingsCardGroup, SettingsSwitchRow } from "../SettingsPrimitives.js";

export interface ProfileTabProps {
  personalSettings: PersonalSettings;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  agents: Agent[];
  channels: Channel[];
  workflows: Workflow[];
  routines: RoutineItem[];
  scheduleDebouncedUpdate: (key: string, fn: () => void, delayMs?: number) => void;
  flushDebouncedUpdate: (key: string, fn: () => void) => void;
}

export function ProfileTab({
  personalSettings,
  onUpdatePersonal,
  agents,
  channels,
  workflows,
  routines,
  scheduleDebouncedUpdate,
  flushDebouncedUpdate,
}: ProfileTabProps): React.JSX.Element {
  const { t } = useI18n();
  const [profileDisplayNameDraft, setProfileDisplayNameDraft] = useState(personalSettings.profileDisplayName);
  const [profileHandleDraft, setProfileHandleDraft] = useState(personalSettings.profileHandle);
  const [profileBioDraft, setProfileBioDraft] = useState(personalSettings.profileBio);

  useEffect(() => {
    setProfileDisplayNameDraft(personalSettings.profileDisplayName);
  }, [personalSettings.profileDisplayName]);

  useEffect(() => {
    setProfileHandleDraft(personalSettings.profileHandle);
  }, [personalSettings.profileHandle]);

  useEffect(() => {
    setProfileBioDraft(personalSettings.profileBio);
  }, [personalSettings.profileBio]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("Your Local Profile", "Profil Lokal Anda")}>
        <div className="space-y-3 p-4">
          <div className="sapbot-matte-inset flex items-center gap-3 rounded-xl border p-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-xs font-bold text-emerald-300">
              {(profileDisplayNameDraft.trim() || "SB")
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0]?.toUpperCase() ?? "")
                .join("") || "SB"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-xs font-bold text-[var(--k3-text-primary)]">
                  {profileDisplayNameDraft.trim() || "SapBot User"}
                </span>
                <span className="truncate font-mono text-[11px] text-[var(--k3-text-tertiary)]">
                  {profileHandleDraft.trim() || "@user"}
                </span>
              </div>
              <div className="truncate text-[11px] text-[var(--k3-text-tertiary)]">
                {profileBioDraft.trim() || t("Owner · This Computer", "Pemilik · Komputer Ini")}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 block text-[11px] font-medium text-[var(--k3-text-tertiary)]">
                {t("Display Name", "Nama Tampilan")}
              </div>
              <input
                aria-label={t("Display Name", "Nama Tampilan")}
                type="text"
                value={profileDisplayNameDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setProfileDisplayNameDraft(val);
                  scheduleDebouncedUpdate("profileDisplayName", () => {
                    void onUpdatePersonal({ profileDisplayName: val });
                  });
                }}
                onBlur={() =>
                  flushDebouncedUpdate("profileDisplayName", () => {
                    if (profileDisplayNameDraft !== personalSettings.profileDisplayName) {
                      void onUpdatePersonal({ profileDisplayName: profileDisplayNameDraft });
                    }
                  })
                }
                className="k3-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <div>
              <div className="mb-1 block text-[11px] font-medium text-[var(--k3-text-tertiary)]">
                {t("Handle", "Username / Handle")}
              </div>
              <input
                aria-label={t("Handle", "Username / Handle")}
                type="text"
                value={profileHandleDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setProfileHandleDraft(val);
                  scheduleDebouncedUpdate("profileHandle", () => {
                    void onUpdatePersonal({ profileHandle: val });
                  });
                }}
                onBlur={() =>
                  flushDebouncedUpdate("profileHandle", () => {
                    if (profileHandleDraft !== personalSettings.profileHandle) {
                      void onUpdatePersonal({ profileHandle: profileHandleDraft });
                    }
                  })
                }
                className="k3-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div>
            <div className="mb-1 block text-[11px] font-medium text-[var(--k3-text-tertiary)]">
              {t("Role / Bio", "Peran / Bio")}
            </div>
            <input
              aria-label={t("Role / Bio", "Peran / Bio")}
              type="text"
              value={profileBioDraft}
              onChange={(e) => {
                const val = e.target.value;
                setProfileBioDraft(val);
                scheduleDebouncedUpdate("profileBio", () => {
                  void onUpdatePersonal({ profileBio: val });
                });
              }}
              onBlur={() =>
                flushDebouncedUpdate("profileBio", () => {
                  if (profileBioDraft !== personalSettings.profileBio) {
                    void onUpdatePersonal({ profileBio: profileBioDraft });
                  }
                })
              }
              className="k3-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup title={t("Activity Summary Card", "Kartu Ringkasan Aktivitas")}>
        <div className="grid grid-cols-2 divide-y divide-[var(--k3-border-subtle)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="p-4">
            <div className="k3-eyebrow">{t("Agents", "Agen")}</div>
            <div className="mt-1 text-lg font-bold text-emerald-400">{agents.length}</div>
          </div>
          <div className="p-4 max-sm:border-l max-sm:border-[var(--k3-border-subtle)]">
            <div className="k3-eyebrow">{t("Channels", "Channel")}</div>
            <div className="mt-1 text-lg font-bold text-sky-400">{channels.length}</div>
          </div>
          <div className="p-4">
            <div className="k3-eyebrow">{t("Workflows", "Alur Kerja")}</div>
            <div className="mt-1 text-lg font-bold text-violet-400">{workflows.length}</div>
          </div>
          <div className="p-4 max-sm:border-l max-sm:border-[var(--k3-border-subtle)]">
            <div className="k3-eyebrow">{t("Routines", "Rutinitas")}</div>
            <div className="mt-1 text-lg font-bold text-amber-400">{routines.length}</div>
          </div>
        </div>
      </SettingsCardGroup>
    </div>
  );
}

export interface MobileConnectTabProps {
  bridgeInfo: HostBridgeInfo | null;
  isRemote: boolean;
  activeServerId?: string;
  platform?: string;
  onRotateBridgeToken: (adminPin?: string) => Promise<void>;
  onSetBridgePaused: (paused: boolean, adminPin?: string) => Promise<void>;
  onSetBridgeAdminPin: (pin: string, ownerPassword?: string, currentPin?: string) => Promise<void>;
  onClearBridgeAdminPin: (currentPin?: string) => Promise<void>;
  onInitOwnerAccount?: (input: InitOwnerAccountInput, adminPin?: string) => Promise<void>;
  onOpenSecuritySettings?: () => void;
  onNotify: (msg: string, level?: "error" | "success" | "info") => void;
}

export function MobileConnectTab({
  bridgeInfo,
  isRemote,
  onRotateBridgeToken,
  onInitOwnerAccount,
  onOpenSecuritySettings,
  onNotify,
}: MobileConnectTabProps): React.JSX.Element {
  const { t } = useI18n();
  const [pinPromptDraft, setPinPromptDraft] = useState("");
  const [pinPromptOpen, setPinPromptOpen] = useState(false);

  if (!bridgeInfo) {
    return <div className="space-y-6" />;
  }

  const isRemoteVps = isRemote || bridgeInfo.mode === "vps" || (!bridgeInfo.token && !bridgeInfo.pairingUrl);
  const vpsServerUrl = bridgeInfo.connectUrl ?? bridgeInfo.publicUrl ?? bridgeInfo.lanUrls[0] ?? "";

  const executeRotateToken = async (pin?: string) => {
    try {
      await onRotateBridgeToken(pin);
      setPinPromptOpen(false);
      setPinPromptDraft("");
      onNotify(t("VPS bridge pairing token rotated!", "Token pairing bridge VPS diperbarui!"));
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : t("Failed to rotate bridge token.", "Gagal memutar token bridge."),
        "error",
      );
    }
  };

  return (
    <div className="space-y-6">
      {pinPromptOpen ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const pin = pinPromptDraft.trim();
            if (!pin) return;
            void executeRotateToken(pin);
          }}
          className="k3-surface flex flex-wrap items-center justify-between gap-2.5 border-amber-500/40 px-4 py-3 text-xs"
        >
          <span className="font-medium text-[var(--k3-text-primary)]">
            {t("Enter Admin PIN to rotate pairing token:", "Masukkan PIN Admin untuk memutar token pairing:")}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <PasswordInput
              wrapperClassName="w-40"
              inputMode="numeric"
              autoFocus
              value={pinPromptDraft}
              onChange={(e) => setPinPromptDraft(e.target.value)}
              placeholder={t("Admin PIN", "PIN Admin")}
              className="k3-input w-full px-2.5 py-1 text-xs"
            />
            <button
              type="submit"
              disabled={!pinPromptDraft.trim()}
              className="k3-cta-primary px-3 py-1 text-xs disabled:opacity-50"
            >
              {t("Confirm", "Konfirmasi")}
            </button>
            <button
              type="button"
              onClick={() => {
                setPinPromptOpen(false);
                setPinPromptDraft("");
              }}
              className="k3-cta-secondary px-2.5 py-1 text-xs"
            >
              {t("Cancel", "Batal")}
            </button>
          </div>
        </form>
      ) : null}

      {bridgeInfo.paused ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
          <span>
            {t(
              "Mobile Bridge is currently PAUSED. Paired phones are blocked until you resume access in Server Settings → Security & Access.",
              "Bridge Seluler sedang DIJEDA. Ponsel tertaut diblokir sampai Anda melanjutkan akses di Setelan Server → Keamanan & Akses.",
            )}
          </span>
          {onOpenSecuritySettings ? (
            <button
              type="button"
              onClick={onOpenSecuritySettings}
              className="k3-cta-secondary shrink-0 px-2.5 py-1 text-[11px]"
            >
              {t("Open Security & Access →", "Buka Keamanan & Akses →")}
            </button>
          ) : null}
        </div>
      ) : null}

      {isRemoteVps ? (
        <SettingsCardGroup title={t("Connect Phone to This VPS", "Hubungkan Ponsel ke VPS Ini")}>
          <div className="flex flex-col items-stretch gap-5 p-5 sm:flex-row sm:items-start">
            {vpsServerUrl ? (
              <div className="shrink-0 sm:w-56">
                <VpsConnectQrBox
                  serverUrl={vpsServerUrl}
                  preRenderedUrl={bridgeInfo.connectUrl}
                  preRenderedQrDataUrl={bridgeInfo.connectQrDataUrl}
                  sizeClassName="h-40 w-40"
                />
              </div>
            ) : null}
            <div className="flex-1 space-y-3">
              <p className="text-xs leading-relaxed text-[var(--k3-text-secondary)]">
                {t(
                  "This VPS requires Owner Username & Password authentication. Scan the QR code from SapBot Mobile (iPhone / Android) to auto-fill this Server URL (no password or access token is stored in the QR), or copy the URL below manually.",
                  "VPS ini wajib masuk dengan Username & Password Owner. Pindai kode QR dari SapBot Mobile (iPhone / Android) untuk mengisi otomatis URL Server ini (tanpa password atau token akses di dalam QR), atau salin URL di bawah secara manual.",
                )}
              </p>
              {vpsServerUrl ? (
                <div className="space-y-2">
                  <div className="sapbot-matte-inset rounded-xl border p-2.5 font-mono text-xs text-sky-300 break-all">
                    {vpsServerUrl}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(vpsServerUrl)
                          .then(() =>
                            onNotify(t("VPS URL copied to clipboard!", "URL VPS disalin ke papan klip!")),
                          )
                          .catch(() =>
                            onNotify(t("Failed to copy VPS URL.", "Gagal menyalin URL VPS."), "error"),
                          );
                      }}
                      className="sapbot-linear-cta rounded-xl px-3 py-1.5 text-xs font-semibold transition"
                    >
                      {t("Copy VPS URL", "Salin URL VPS")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isRemoteVps && bridgeInfo.adminPinConfigured) {
                          setPinPromptOpen(true);
                          return;
                        }
                        void executeRotateToken();
                      }}
                      className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs font-medium"
                    >
                      {t("Rotate Token", "Putar Token")}
                    </button>
                  </div>
                </div>
              ) : null}
              {bridgeInfo.authConfigured === false && onInitOwnerAccount ? (
                <VpsOwnerSetupCard
                  adminPinConfigured={bridgeInfo.adminPinConfigured}
                  onInitOwnerAccount={onInitOwnerAccount}
                  onNotify={onNotify}
                />
              ) : null}
            </div>
          </div>
        </SettingsCardGroup>
      ) : (
        <SettingsCardGroup
          title={t("Add Phone · Instant QR Code Pairing", "Tambah Ponsel · Pasangkan Kode QR Instan")}
        >
          <div className="flex flex-col items-center gap-6 p-5 sm:flex-row">
            {bridgeInfo.qrDataUrl ? (
              <img
                src={bridgeInfo.qrDataUrl}
                alt={t("SapBot Mobile Pairing QR", "QR Pemasangan Seluler SapBot")}
                className="h-44 w-44 rounded-2xl border border-[var(--k3-border-subtle)] bg-white p-2 shadow-lg"
              />
            ) : null}
            <div className="flex-1 space-y-2.5">
              <div className="text-sm font-semibold text-[var(--k3-text-primary)]">
                {t(
                  "Scan from SapBot Mobile (iPhone / Android)",
                  "Pindai dari SapBot Mobile (iPhone / Android)",
                )}
              </div>
              <p className="text-xs text-[var(--k3-text-tertiary)]">
                {t(
                  "Open the SapBot Mobile app (iOS / Android) on the same Wi-Fi or Tailscale network and scan this code, or copy the permanent pairing link below.",
                  "Buka aplikasi SapBot Mobile (iOS / Android) pada jaringan Wi-Fi atau Tailscale yang sama dan pindai kode ini, atau salin tautan permanen di bawah.",
                )}
              </p>
              <div className="sapbot-matte-inset rounded-xl border p-2.5 font-mono text-[11px] text-[#7D8BFF] break-all">
                {bridgeInfo.pairingUrl}
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(bridgeInfo.pairingUrl);
                      onNotify(
                        t("Pairing link copied to clipboard!", "Tautan pemasangan disalin ke papan klip!"),
                      );
                    } catch {
                      onNotify(
                        t("Failed to copy pairing link.", "Gagal menyalin tautan pemasangan."),
                        "error",
                      );
                    }
                  }}
                  className="sapbot-linear-cta rounded-xl px-3 py-1.5 text-xs font-semibold transition"
                >
                  {t("Copy Permanent Link", "Salin Tautan Permanen")}
                </button>
                <button
                  type="button"
                  onClick={() => void executeRotateToken()}
                  className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs font-medium"
                >
                  {t("Rotate Token", "Putar Token")}
                </button>
              </div>
            </div>
          </div>
        </SettingsCardGroup>
      )}

      {onOpenSecuritySettings ? (
        <SettingsCardGroup
          title={t(
            "Server Security, Admin PIN & Active Devices",
            "Keamanan Server, PIN Admin & Perangkat Aktif",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-[var(--k3-text-primary)]">
                <ShieldCheck className="h-4 w-4 text-[#2CE58B]" />
                <span>
                  {t(
                    "Owner Account, Remote Admin PIN, Kill-Switch & Sessions",
                    "Akun Owner, PIN Admin Server, Kill-Switch & Sesi Perangkat",
                  )}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    bridgeInfo.adminPinConfigured
                      ? "border border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
                      : "border border-amber-500/40 bg-amber-950/40 text-amber-300"
                  }`}
                >
                  {bridgeInfo.adminPinConfigured
                    ? t("Admin PIN Active", "PIN Admin Aktif")
                    : t("Admin PIN Not Set", "PIN Admin Belum Diatur")}
                </span>
              </div>
              <p className="text-[11px] text-[var(--k3-text-secondary)]">
                {t(
                  "Manage Owner login credentials, configure Remote Admin PIN / Touch ID, review connected devices, or pause remote bridge access in Server Settings.",
                  "Kelola akun login Owner, atur PIN Admin / Touch ID, tinjau perangkat terhubung, atau jeda akses bridge di Setelan Server.",
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSecuritySettings}
              className="k3-cta-primary inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
            >
              <span>{t("Open Security & Access", "Buka Keamanan & Akses")}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </SettingsCardGroup>
      ) : null}
    </div>
  );
}

export interface ServerSecurityAccessSectionProps extends MobileConnectTabProps {
  serverSettings?: ServerSettings;
  onUpdateServer?: (patch: Partial<ServerSettings>) => Promise<void>;
}

export function ServerSecurityAccessSection({
  bridgeInfo,
  serverSettings,
  onUpdateServer,
  isRemote,
  activeServerId = "local",
  platform,
  onRotateBridgeToken,
  onSetBridgePaused,
  onSetBridgeAdminPin,
  onClearBridgeAdminPin,
  onInitOwnerAccount,
  onNotify,
}: ServerSecurityAccessSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [currentAdminPinDraft, setCurrentAdminPinDraft] = useState("");
  const [adminPinDraft, setAdminPinDraft] = useState("");
  const [adminPinConfirmDraft, setAdminPinConfirmDraft] = useState("");
  const [adminPinOwnerPasswordDraft, setAdminPinOwnerPasswordDraft] = useState("");
  const [savingAdminPin, setSavingAdminPin] = useState(false);
  const [biometricPinStatus, setBiometricPinStatus] = useState<BiometricAdminPinStatus | null>(null);
  const [enableBiometricSave, setEnableBiometricSave] = useState(true);
  const [unlockStatus, setUnlockStatus] = useState<AdminUnlockStatus | null>(null);
  const [comfortBusy, setComfortBusy] = useState(false);
  const [quickUnlockOpen, setQuickUnlockOpen] = useState(false);
  const [quickUnlockPin, setQuickUnlockPin] = useState("");
  const [quickUnlockSaveKeychain, setQuickUnlockSaveKeychain] = useState(true);
  const [quickUnlockBusy, setQuickUnlockBusy] = useState(false);
  const [togglingBridgePause, setTogglingBridgePause] = useState(false);
  const [confirmClearPin, setConfirmClearPin] = useState(false);
  const [pinPromptAction, setPinPromptAction] = useState<
    null | { kind: "rotate" } | { kind: "pause"; nextPaused: boolean }
  >(null);
  const [pinPromptDraft, setPinPromptDraft] = useState("");
  const [authDevices, setAuthDevices] = useState<AuthDeviceSession[]>([]);
  const [requireDeviceApproval, setRequireDeviceApproval] = useState(false);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [busyDeviceAction, setBusyDeviceAction] = useState<string | null>(null);

  const loadDevices = useCallback(async () => {
    try {
      const res = await window.sapbot.listAuthDevices();
      setAuthDevices(res.devices);
      setRequireDeviceApproval(res.requireApproval);
      setDevicesLoaded(true);
    } catch {
      setDevicesLoaded(true);
    }
  }, []);

  const loadBiometricPinStatus = useCallback(async () => {
    try {
      const st = await window.sapbot.getAdminPinBiometricStatus?.(activeServerId);
      setBiometricPinStatus(st ?? null);
    } catch {
      setBiometricPinStatus(null);
    }
  }, [activeServerId]);

  const loadUnlockStatus = useCallback(async () => {
    if (!isRemote || !window.sapbot.remote?.getAdminUnlockStatus) {
      setUnlockStatus(null);
      return;
    }
    try {
      const st = await window.sapbot.remote.getAdminUnlockStatus();
      setUnlockStatus(st ?? null);
    } catch {
      setUnlockStatus(null);
    }
  }, [isRemote]);

  useEffect(() => {
    setDevicesLoaded(false);
    setCurrentAdminPinDraft("");
    setAdminPinDraft("");
    setAdminPinConfirmDraft("");
    setAdminPinOwnerPasswordDraft("");
    setQuickUnlockOpen(false);
    setQuickUnlockPin("");
    void loadDevices();
    void loadBiometricPinStatus();
    void loadUnlockStatus();
  }, [loadDevices, loadBiometricPinStatus, loadUnlockStatus, isRemote, activeServerId]);

  if (!bridgeInfo) {
    return <div className="space-y-6" />;
  }

  const isRemoteVps = isRemote || bridgeInfo.mode === "vps" || (!bridgeInfo.token && !bridgeInfo.pairingUrl);
  const vpsServerUrl = bridgeInfo.connectUrl ?? bridgeInfo.publicUrl ?? bridgeInfo.lanUrls[0] ?? "";

  const executeRotateToken = async (pin?: string) => {
    try {
      await onRotateBridgeToken(pin);
      setPinPromptAction(null);
      setPinPromptDraft("");
      onNotify(t("VPS bridge pairing token rotated!", "Token pairing bridge VPS diperbarui!"));
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : t("Failed to rotate bridge token.", "Gagal memutar token bridge."),
      );
    }
  };

  const executePauseBridge = (checked: boolean, pin?: string) => {
    if (togglingBridgePause) return;
    setTogglingBridgePause(true);
    void onSetBridgePaused(checked, pin)
      .then(() => {
        setPinPromptAction(null);
        setPinPromptDraft("");
        onNotify(
          checked
            ? t("Mobile bridge paused.", "Bridge seluler dijeda.")
            : t("Mobile bridge resumed.", "Bridge seluler dilanjutkan."),
        );
      })
      .catch((err) => {
        onNotify(
          err instanceof Error
            ? err.message
            : t("Failed to update mobile bridge state.", "Gagal mengubah status bridge seluler."),
        );
      })
      .finally(() => setTogglingBridgePause(false));
  };

  return (
    <div className="space-y-6">
      {pinPromptAction ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const pin = pinPromptDraft.trim();
            if (!pin) return;
            if (pinPromptAction.kind === "rotate") {
              void executeRotateToken(pin);
            } else {
              executePauseBridge(pinPromptAction.nextPaused, pin);
            }
          }}
          className="k3-surface flex flex-wrap items-center justify-between gap-2.5 border-amber-500/40 px-4 py-3 text-xs"
        >
          <span className="font-medium text-[var(--k3-text-primary)]">
            {pinPromptAction.kind === "rotate"
              ? t(
                  "Enter Admin PIN to rotate pairing token:",
                  "Masukkan PIN Admin untuk memutar token pairing:",
                )
              : t(
                  pinPromptAction.nextPaused
                    ? "Enter Admin PIN to pause Mobile Bridge:"
                    : "Enter Admin PIN to resume Mobile Bridge:",
                  pinPromptAction.nextPaused
                    ? "Masukkan PIN Admin untuk menjeda Bridge Seluler:"
                    : "Masukkan PIN Admin untuk melanjutkan Bridge Seluler:",
                )}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <BiometricAdminPinControl
              targetId={activeServerId}
              reason={
                pinPromptAction.kind === "rotate"
                  ? t("rotate Mobile Bridge pairing token", "putar token pairing Mobile Bridge")
                  : t("toggle Mobile Bridge access", "ubah akses Mobile Bridge")
              }
              triggerKey={`bridge-${pinPromptAction.kind}`}
              disabled={togglingBridgePause}
              onUnlocked={(pin) => {
                if (pinPromptAction.kind === "rotate") {
                  void executeRotateToken(pin);
                } else {
                  executePauseBridge(pinPromptAction.nextPaused, pin);
                }
              }}
            />
            <PasswordInput
              wrapperClassName="w-40"
              inputMode="numeric"
              autoFocus
              value={pinPromptDraft}
              onChange={(e) => setPinPromptDraft(e.target.value)}
              placeholder={t("Admin PIN", "PIN Admin")}
              className="k3-input w-full px-2.5 py-1 text-xs"
            />
            <button
              type="submit"
              disabled={!pinPromptDraft.trim() || togglingBridgePause}
              className="k3-cta-primary px-3 py-1 text-xs disabled:opacity-50"
            >
              {t("Confirm", "Konfirmasi")}
            </button>
            <button
              type="button"
              onClick={() => {
                setPinPromptAction(null);
                setPinPromptDraft("");
              }}
              className="k3-cta-secondary px-2.5 py-1 text-xs"
            >
              {t("Cancel", "Batal")}
            </button>
          </div>
        </form>
      ) : null}
      {bridgeInfo.paused ? (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
          {t(
            "Mobile Bridge is currently PAUSED. All paired phones are disconnected and blocked until you resume access below.",
            "Bridge Seluler sedang DIJEDA. Semua ponsel tertaut diputus dan diblokir sampai Anda melanjutkan akses di bawah.",
          )}
        </div>
      ) : null}

      {isRemoteVps ? (
        <SettingsCardGroup title={t("Owner Account & Remote Access", "Akun Owner & Akses Remote")}>
          <div className="space-y-3 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[var(--k3-text-primary)]">
                  {t("VPS Owner Login Protection", "Proteksi Login Owner VPS")}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                  {bridgeInfo.authConfigured
                    ? t(
                        "Owner username & password login is active on this VPS host. Rotate the bridge pairing token anytime if needed.",
                        "Login username & password Owner sudah aktif di VPS ini. Putar token pairing kapan saja bila diperlukan.",
                      )
                    : t(
                        "No Owner account is configured yet. Create an Owner username & password below to lock down public access.",
                        "Akun Owner belum diatur. Buat username & password Owner di bawah untuk mengunci akses publik.",
                      )}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  bridgeInfo.authConfigured
                    ? "border border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
                    : "border border-amber-500/40 bg-amber-950/40 text-amber-300"
                }`}
              >
                {bridgeInfo.authConfigured
                  ? t("Owner Account Active", "Akun Owner Aktif")
                  : t("Setup Needed", "Perlu Diatur")}
              </span>
            </div>
            {vpsServerUrl ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-3 py-2">
                <span className="truncate font-mono text-[11px] text-sky-300">{vpsServerUrl}</span>
                <button
                  type="button"
                  onClick={() => {
                    const pin = currentAdminPinDraft.trim();
                    if (isRemoteVps && bridgeInfo.adminPinConfigured && !pin) {
                      setPinPromptAction({ kind: "rotate" });
                      return;
                    }
                    void executeRotateToken(pin || undefined);
                  }}
                  className="k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                >
                  {t("Rotate Pairing Token", "Putar Token Pairing")}
                </button>
              </div>
            ) : null}
            {bridgeInfo.authConfigured === false && onInitOwnerAccount ? (
              <VpsOwnerSetupCard
                adminPinConfigured={bridgeInfo.adminPinConfigured}
                externalAdminPin={currentAdminPinDraft}
                onInitOwnerAccount={onInitOwnerAccount}
                onNotify={onNotify}
              />
            ) : null}
          </div>
        </SettingsCardGroup>
      ) : null}

      <SettingsCardGroup
        title={t("Security Comfort & Timed Unlock Session", "Mode Kenyamanan Keamanan & Sesi Unlock")}
      >
        <div className="space-y-4 p-4 text-xs">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[var(--k3-text-primary)]">
                  {t("Admin Security Comfort Level", "Level Kenyamanan Keamanan Admin")}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
                  {(serverSettings?.securityComfortLevel ?? unlockStatus?.comfortLevel ?? "comfortable") ===
                  "comfortable"
                    ? t(
                        "Comfortable: daily chat, channels, workflows, MCP & skills run without PIN; Vault & host settings unlock once per session.",
                        "Nyaman: chat, channel, workflow, MCP & skill jalan tanpa PIN; Brankas & pengaturan host cukup 1× buka per sesi.",
                      )
                    : (serverSettings?.securityComfortLevel ?? unlockStatus?.comfortLevel) === "balanced"
                      ? t(
                          "Balanced: daily workspace runs without PIN; integrations, Vault & settings unlock once per session.",
                          "Seimbang: aktivitas harian tanpa PIN; integrasi, Brankas & pengaturan perlu 1× buka per sesi.",
                        )
                      : t(
                          "Strict: all protected host mutations require an unlocked session or direct Admin PIN.",
                          "Ketat: semua perubahan host memerlukan sesi terbuka atau konfirmasi PIN Admin langsung.",
                        )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "comfortable", en: "Comfortable", idLabel: "Nyaman" },
                    { id: "balanced", en: "Balanced", idLabel: "Seimbang" },
                    { id: "strict", en: "Strict", idLabel: "Ketat" },
                  ] as const
                ).map((opt) => {
                  const currentLevel: SecurityComfortLevel =
                    serverSettings?.securityComfortLevel ?? unlockStatus?.comfortLevel ?? "comfortable";
                  const active = currentLevel === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={comfortBusy || !onUpdateServer}
                      onClick={() => {
                        if (active || !onUpdateServer) return;
                        setComfortBusy(true);
                        void onUpdateServer({ securityComfortLevel: opt.id })
                          .then(async () => {
                            await loadUnlockStatus();
                            onNotify(
                              t("Security comfort level updated.", "Level kenyamanan keamanan diperbarui."),
                              "success",
                            );
                          })
                          .catch((err) => {
                            onNotify(
                              err instanceof Error
                                ? err.message
                                : t(
                                    "Failed to update security comfort level.",
                                    "Gagal mengubah level keamanan.",
                                  ),
                              "error",
                            );
                          })
                          .finally(() => setComfortBusy(false));
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                        active
                          ? "sapbot-linear-cta font-semibold"
                          : "k3-cta-secondary text-[var(--k3-text-secondary)]"
                      }`}
                    >
                      {t(opt.en, opt.idLabel)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="border-t border-[var(--k3-border-subtle)] pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[var(--k3-text-primary)]">
                  {t("Admin Unlock Session Duration", "Durasi Sesi Unlock Admin")}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
                  {t(
                    "How long sensitive actions stay unlocked on a device after verifying once with Touch ID, Face ID, Passkey, or PIN.",
                    "Lama akses sensitif tetap terbuka di satu perangkat setelah verifikasi sekali dengan Touch ID, Face ID, Passkey, atau PIN.",
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { ttl: 0, en: "Always ask", idLabel: "Selalu tanya" },
                    { ttl: 15, en: "15m", idLabel: "15 mnt" },
                    { ttl: 30, en: "30m", idLabel: "30 mnt" },
                    { ttl: 60, en: "1h", idLabel: "1 jam" },
                    { ttl: 480, en: "8h", idLabel: "8 jam" },
                  ] as const
                ).map((opt) => {
                  const currentTtl = serverSettings?.adminUnlockTtlMinutes ?? unlockStatus?.ttlMinutes ?? 30;
                  const active = currentTtl === opt.ttl;
                  return (
                    <button
                      key={opt.ttl}
                      type="button"
                      disabled={comfortBusy || !onUpdateServer}
                      onClick={() => {
                        if (active || !onUpdateServer) return;
                        setComfortBusy(true);
                        void onUpdateServer({ adminUnlockTtlMinutes: opt.ttl })
                          .then(async () => {
                            await loadUnlockStatus();
                            onNotify(
                              t("Admin unlock duration updated.", "Durasi sesi unlock Admin diperbarui."),
                              "success",
                            );
                          })
                          .catch((err) => {
                            onNotify(
                              err instanceof Error
                                ? err.message
                                : t("Failed to update unlock duration.", "Gagal mengubah durasi sesi."),
                              "error",
                            );
                          })
                          .finally(() => setComfortBusy(false));
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                        active
                          ? "sapbot-linear-cta font-semibold"
                          : "k3-cta-secondary text-[var(--k3-text-secondary)]"
                      }`}
                    >
                      {t(opt.en, opt.idLabel)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {isRemoteVps && bridgeInfo.adminPinConfigured ? (
            <div className="space-y-2.5 border-t border-[var(--k3-border-subtle)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {unlockStatus?.unlocked ? (
                    <Unlock className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Lock className="h-4 w-4 text-[var(--k3-text-tertiary)]" />
                  )}
                  <div>
                    <div className="font-semibold text-[var(--k3-text-primary)]">
                      {unlockStatus?.unlocked
                        ? t(
                            `Admin Session Unlocked (~${Math.max(1, Math.ceil(unlockStatus.remainingSeconds / 60))}m remaining)`,
                            `Sesi Admin Terbuka (sisa ~${Math.max(1, Math.ceil(unlockStatus.remainingSeconds / 60))} menit)`,
                          )
                        : t("Admin Session Locked", "Sesi Admin Terkunci")}
                    </div>
                    <p className="text-[11px] text-[var(--k3-text-tertiary)]">
                      {unlockStatus?.unlocked
                        ? t(
                            "Sensitive actions on this Mac will proceed smoothly without re-prompting until locked or expired.",
                            "Aksi sensitif dari Mac ini berjalan lancar tanpa menanya ulang sampai dikunci atau kedaluwarsa.",
                          )
                        : t(
                            "Unlock once with Touch ID or Admin PIN to work smoothly across Vault, Providers, and Server settings.",
                            "Buka sekali pakai Touch ID atau PIN Admin agar akses Brankas, Penyedia AI, dan Setelan lancar.",
                          )}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {unlockStatus?.unlocked ? (
                    <button
                      type="button"
                      disabled={quickUnlockBusy}
                      onClick={() => {
                        setQuickUnlockBusy(true);
                        void window.sapbot.remote
                          ?.lockAdminSession?.(false)
                          .then((next) => {
                            setUnlockStatus(next ?? null);
                            onNotify(t("Admin session locked.", "Sesi Admin dikunci."), "info");
                          })
                          .catch((err) => {
                            onNotify(
                              err instanceof Error
                                ? err.message
                                : t("Failed to lock session.", "Gagal mengunci sesi."),
                              "error",
                            );
                          })
                          .finally(() => setQuickUnlockBusy(false));
                      }}
                      className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                    >
                      <Lock className="h-3 w-3" />
                      {t("Lock Now", "Kunci Sekarang")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setQuickUnlockOpen((prev) => !prev)}
                      className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                    >
                      <Unlock className="h-3 w-3" />
                      {quickUnlockOpen ? t("Close", "Tutup") : t("Unlock Session", "Buka Sesi")}
                    </button>
                  )}
                </div>
              </div>

              {quickUnlockOpen && !unlockStatus?.unlocked ? (
                <div className="space-y-2.5 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] p-3">
                  <BiometricAdminPinControl
                    targetId={activeServerId}
                    reason={t("unlock timed SapBot Admin session", "buka sesi Admin SapBot")}
                    triggerKey={`settings-unlock-${activeServerId}`}
                    autoPromptTouchId
                    disabled={quickUnlockBusy}
                    onUnlocked={(pin) => {
                      setQuickUnlockBusy(true);
                      void window.sapbot.remote
                        ?.unlockAdminSession?.(pin)
                        .then((next) => {
                          setUnlockStatus(next ?? null);
                          setQuickUnlockOpen(false);
                          setQuickUnlockPin("");
                          onNotify(t("Admin session unlocked.", "Sesi Admin terbuka."), "success");
                        })
                        .catch((err) => {
                          onNotify(
                            err instanceof Error ? err.message : t("Unlock failed.", "Gagal membuka sesi."),
                            "error",
                          );
                        })
                        .finally(() => setQuickUnlockBusy(false));
                    }}
                  />
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = quickUnlockPin.trim();
                      if (clean.length < 4 || quickUnlockBusy) return;
                      setQuickUnlockBusy(true);
                      void window.sapbot.remote
                        ?.unlockAdminSession?.(clean)
                        .then(async (next) => {
                          setUnlockStatus(next ?? null);
                          if (quickUnlockSaveKeychain && biometricPinStatus?.supported) {
                            await window.sapbot
                              .saveAdminPinBiometric?.(clean, activeServerId)
                              .catch(() => {});
                            await loadBiometricPinStatus();
                          }
                          setQuickUnlockOpen(false);
                          setQuickUnlockPin("");
                          onNotify(t("Admin session unlocked.", "Sesi Admin terbuka."), "success");
                        })
                        .catch((err) => {
                          onNotify(
                            err instanceof Error ? err.message : t("Invalid Admin PIN.", "PIN Admin salah."),
                            "error",
                          );
                        })
                        .finally(() => setQuickUnlockBusy(false));
                    }}
                    className="space-y-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <PasswordInput
                        wrapperClassName="flex-1 min-w-[180px]"
                        value={quickUnlockPin}
                        onChange={(e) => setQuickUnlockPin(e.target.value)}
                        placeholder={t("Enter Admin PIN (4–32 chars)", "Masukkan PIN Admin (4–32 karakter)")}
                        className="k3-input w-full px-2.5 py-1.5 font-mono text-xs"
                      />
                      <button
                        type="submit"
                        disabled={quickUnlockBusy || quickUnlockPin.trim().length < 4}
                        className="k3-cta-primary px-3 py-1.5 text-xs disabled:opacity-50"
                      >
                        {quickUnlockBusy ? t("Verifying...", "Memverifikasi...") : t("Unlock", "Buka")}
                      </button>
                    </div>
                    {biometricPinStatus?.supported && !biometricPinStatus.hasStoredPin ? (
                      <K3Checkbox
                        checked={quickUnlockSaveKeychain}
                        onChange={setQuickUnlockSaveKeychain}
                        className="text-[11px] text-[var(--k3-text-secondary)]"
                        label={
                          biometricPinStatus.touchIdAvailable
                            ? t(
                                "Save in Mac Keychain so Touch ID unlocks automatically next time",
                                "Simpan di Keychain Mac agar lain kali Touch ID membuka otomatis",
                              )
                            : t(
                                "Save in Mac Keychain for quick Mac login password unlock",
                                "Simpan di Keychain Mac untuk buka cepat pakai Password Mac",
                              )
                        }
                      />
                    ) : null}
                  </form>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t("Server Admin PIN & Bridge Kill-Switch", "PIN Admin Server & Kill-Switch Bridge")}
      >
        <SettingsSwitchRow
          title={t("Pause Mobile Bridge Access", "Jeda Akses Bridge Seluler")}
          description={
            isRemoteVps
              ? t(
                  "Immediately disconnect and block mobile clients (for example if your phone is lost or stolen). Requires Remote Admin PIN.",
                  "Langsung putus dan blokir klien seluler (misalnya jika ponsel hilang/dicuri). Membutuhkan PIN Admin Jarak Jauh.",
                )
              : t(
                  "Immediately disconnect and block all paired phones (for example if your phone is lost or stolen) without deleting chats or forcing token re-pairing.",
                  "Langsung putus dan blokir semua ponsel tertaut (misalnya jika ponsel hilang/dicuri) tanpa menghapus riwayat obrolan atau perlu scan QR ulang.",
                )
          }
          checked={bridgeInfo.paused}
          onChange={(checked) => {
            if (togglingBridgePause) return;
            const pin = currentAdminPinDraft.trim();
            if (isRemoteVps && bridgeInfo.adminPinConfigured && !pin) {
              setPinPromptAction({ kind: "pause", nextPaused: checked });
              return;
            }
            executePauseBridge(checked, isRemoteVps ? pin || undefined : undefined);
          }}
        />

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (savingAdminPin) return;
            const pin = adminPinDraft.trim();
            const confirmPin = adminPinConfirmDraft.trim();
            if (pin.length < 4 || pin.length > 32) {
              onNotify(
                t("Admin PIN must be 4 to 32 characters.", "PIN Admin harus 4 sampai 32 karakter."),
                "error",
              );
              return;
            }
            if (pin !== confirmPin) {
              onNotify(t("Admin PIN confirmation does not match.", "Konfirmasi PIN tidak cocok."), "error");
              return;
            }
            setSavingAdminPin(true);
            void onSetBridgeAdminPin(
              pin,
              adminPinOwnerPasswordDraft.trim() || undefined,
              currentAdminPinDraft.trim() || undefined,
            )
              .then(async () => {
                if (biometricPinStatus?.supported) {
                  if (enableBiometricSave) {
                    await window.sapbot.saveAdminPinBiometric?.(pin, activeServerId).catch(() => {});
                  } else {
                    await window.sapbot.clearAdminPinBiometric?.(activeServerId).catch(() => {});
                  }
                  await loadBiometricPinStatus();
                }
                setCurrentAdminPinDraft("");
                setAdminPinDraft("");
                setAdminPinConfirmDraft("");
                setAdminPinOwnerPasswordDraft("");
                onNotify(t("Remote Admin PIN saved.", "PIN Admin Jarak Jauh disimpan."));
              })
              .catch((err) => {
                onNotify(err instanceof Error ? err.message : "Failed to save PIN");
              })
              .finally(() => setSavingAdminPin(false));
          }}
          className="space-y-3 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("Remote Admin PIN", "PIN Admin Jarak Jauh")}
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
                {isRemoteVps
                  ? t(
                      "Required when creating full-access agents, elevating privileges, enabling Computer Use, opening Remote Screen, rotating tokens, pausing bridge access, or publishing sites. Stored salted-hashed on this VPS.",
                      "Diminta saat membuat bot full-access, menaikkan izin, mengaktifkan Computer Use, membuka Layar VPS, memutar token, menjeda akses bridge, atau publish situs. Disimpan ter-hash di VPS ini.",
                    )
                  : t(
                      "Required from mobile when creating full-access agents, elevating privileges, enabling Computer Use, enabling Remote Desktop, or publishing sites. Stored salted-hashed only on this Mac.",
                      "Diminta di HP saat membuat bot full-access, menaikkan izin, mengaktifkan Computer Use, mengaktifkan Remote Desktop, atau publish situs. Disimpan ter-hash hanya di Mac ini.",
                    )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {biometricPinStatus?.supported &&
              biometricPinStatus.hasStoredPin &&
              bridgeInfo.adminPinConfigured ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#5E6AD2]/40 bg-[#5E6AD2]/15 px-2.5 py-0.5 text-[11px] font-medium text-[#A5B4FC]">
                  <Fingerprint className="h-3 w-3" />
                  {biometricPinStatus.touchIdAvailable
                    ? t("Touch ID / Mac PW Active", "Touch ID / PW Mac Aktif")
                    : t("Mac PW Unlock Active", "Buka PW Mac Aktif")}
                </span>
              ) : null}
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  bridgeInfo.adminPinConfigured
                    ? "border border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
                    : "border border-amber-500/40 bg-amber-950/40 text-amber-300"
                }`}
              >
                {bridgeInfo.adminPinConfigured
                  ? t("PIN Configured", "PIN Aktif")
                  : t("Not Configured (Blocked)", "Belum Diatur (Diblokir)")}
              </span>
            </div>
          </div>

          {isRemoteVps && bridgeInfo.adminPinConfigured ? (
            <div className="space-y-2">
              <BiometricAdminPinControl
                targetId={activeServerId}
                reason={t("fill your current Remote Admin PIN", "isi PIN Admin Remote saat ini")}
                disabled={savingAdminPin}
                onUnlocked={(unlockedPin) => {
                  setCurrentAdminPinDraft(unlockedPin);
                  onNotify(t("Current Admin PIN unlocked.", "PIN Admin saat ini terisi."));
                }}
              />
              <PasswordInput
                aria-label={t("Current Admin PIN", "PIN Admin Saat Ini")}
                value={currentAdminPinDraft}
                onChange={(e) => setCurrentAdminPinDraft(e.target.value)}
                placeholder={t(
                  "Current Admin PIN (required to update or clear VPS PIN if not saved in profile)",
                  "PIN Admin saat ini (wajib diisi untuk mengubah atau menghapus PIN VPS jika belum tersimpan di profil)",
                )}
                className="k3-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-2">
            {(() => {
              const pinTrimmed = adminPinDraft.trim();
              const pinInvalid = pinTrimmed.length > 0 && (pinTrimmed.length < 4 || pinTrimmed.length > 32);
              const confirmInvalid =
                adminPinConfirmDraft.length > 0 && pinTrimmed !== adminPinConfirmDraft.trim();
              return (
                <>
                  <PasswordInput
                    aria-label={t("Remote Admin PIN", "PIN Admin Jarak Jauh")}
                    aria-invalid={pinInvalid}
                    value={adminPinDraft}
                    onChange={(e) => setAdminPinDraft(e.target.value)}
                    placeholder={t(
                      bridgeInfo.adminPinConfigured
                        ? "New Admin PIN (4-32 chars)"
                        : "Set Admin PIN (4-32 chars)",
                      bridgeInfo.adminPinConfigured
                        ? "PIN Admin baru (4-32 karakter)"
                        : "Atur PIN Admin (4-32 karakter)",
                    )}
                    className={`k3-input w-full rounded-xl px-3 py-2 text-xs ${pinInvalid ? "k3-input-error" : ""}`}
                  />
                  <PasswordInput
                    aria-label={t("Confirm Admin PIN", "Konfirmasi PIN Admin")}
                    aria-invalid={confirmInvalid}
                    value={adminPinConfirmDraft}
                    onChange={(e) => setAdminPinConfirmDraft(e.target.value)}
                    placeholder={t("Confirm Admin PIN", "Konfirmasi PIN Admin")}
                    className={`k3-input w-full rounded-xl px-3 py-2 text-xs ${confirmInvalid ? "k3-input-error" : ""}`}
                  />
                </>
              );
            })()}
          </div>

          {isRemoteVps && !bridgeInfo.adminPinConfigured && bridgeInfo.authConfigured !== false ? (
            <div>
              <PasswordInput
                aria-label={t("VPS Owner Password", "Kata Sandi Owner VPS")}
                value={adminPinOwnerPasswordDraft}
                onChange={(e) => setAdminPinOwnerPasswordDraft(e.target.value)}
                placeholder={t(
                  "Owner password (required if signed in with Owner account; leave blank if using master pairing token)",
                  "Password Owner (wajib jika masuk pakai akun Owner; kosongkan jika memakai token pairing master)",
                )}
                className="k3-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
          ) : null}

          {biometricPinStatus?.supported ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-3 py-2 text-[11px]">
              <K3Checkbox
                checked={enableBiometricSave}
                onChange={setEnableBiometricSave}
                label={
                  <span className="text-[11px] text-[var(--k3-text-secondary)]">
                    {biometricPinStatus.touchIdAvailable
                      ? t(
                          "Store encrypted Admin PIN in Mac Keychain (unlock with Touch ID or Mac password)",
                          "Simpan PIN Admin di Keychain Mac (buka pakai Touch ID / Password Mac)",
                        )
                      : t(
                          "Store encrypted Admin PIN in Mac Keychain (unlock with Mac login password)",
                          "Simpan PIN Admin di Keychain Mac (buka pakai Password Login Mac)",
                        )}
                  </span>
                }
              />
              {biometricPinStatus.hasStoredPin ? (
                <button
                  type="button"
                  disabled={savingAdminPin}
                  onClick={() => {
                    void window.sapbot
                      .clearAdminPinBiometric?.(activeServerId)
                      .then((next) => {
                        if (next) setBiometricPinStatus(next);
                        setEnableBiometricSave(false);
                        onNotify(
                          t(
                            "Cleared biometric Admin PIN from Keychain.",
                            "PIN biometrik dihapus dari Keychain.",
                          ),
                        );
                      })
                      .catch(() => {});
                  }}
                  className="text-[11px] font-medium text-rose-300 hover:underline disabled:opacity-50"
                >
                  {t("Disable Biometric", "Hapus dari Biometrik")}
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={savingAdminPin}
              className="sapbot-linear-cta rounded-xl px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50"
            >
              {savingAdminPin
                ? t("Saving...", "Menyimpan...")
                : bridgeInfo.adminPinConfigured
                  ? t("Update Admin PIN", "Perbarui PIN Admin")
                  : t("Set Admin PIN", "Atur PIN Admin")}
            </button>
            {bridgeInfo.adminPinConfigured ? (
              confirmClearPin ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={savingAdminPin}
                    onClick={() => {
                      setConfirmClearPin(false);
                      setSavingAdminPin(true);
                      void onClearBridgeAdminPin(currentAdminPinDraft.trim() || undefined)
                        .then(async () => {
                          await loadBiometricPinStatus();
                          setCurrentAdminPinDraft("");
                          setAdminPinDraft("");
                          setAdminPinConfirmDraft("");
                          onNotify(
                            t(
                              "Remote Admin PIN cleared. Privileged mobile edits are now blocked.",
                              "PIN Admin dihapus. Perubahan sensitif dari HP kini diblokir.",
                            ),
                          );
                        })
                        .catch((err) => {
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to clear Admin PIN.", "Gagal menghapus PIN Admin."),
                          );
                        })
                        .finally(() => setSavingAdminPin(false));
                    }}
                    className="k3-cta-danger px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                  >
                    {t("Confirm Clear PIN?", "Yakin Hapus PIN?")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearPin(false)}
                    className="k3-cta-secondary px-2.5 py-1.5 text-xs"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={savingAdminPin}
                  onClick={() => setConfirmClearPin(true)}
                  className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/40 disabled:opacity-50"
                >
                  {t("Clear Admin PIN", "Hapus PIN Admin")}
                </button>
              )
            ) : null}
          </div>
        </form>
      </SettingsCardGroup>

      <SettingsCardGroup title={t("Active Devices & Login Sessions", "Perangkat Aktif & Sesi Login")}>
        <SettingsSwitchRow
          title={t("Require New Device Approval", "Wajibkan Persetujuan Perangkat Baru")}
          description={t(
            "New logins stay in pending status until approved from an active session.",
            "Login dari perangkat baru berstatus menunggu sampai disetujui dari sesi aktif.",
          )}
          checked={requireDeviceApproval}
          onChange={(checked) => {
            if (busyDeviceAction) return;
            setBusyDeviceAction("policy");
            void window.sapbot
              .setAuthDeviceApprovalPolicy(
                checked,
                isRemoteVps ? currentAdminPinDraft.trim() || undefined : undefined,
              )
              .then((res) => {
                setRequireDeviceApproval(res.requireApproval);
                onNotify(
                  res.requireApproval
                    ? t("New device approval enabled.", "Persetujuan perangkat baru diaktifkan.")
                    : t("New device approval disabled.", "Persetujuan perangkat baru dinonaktifkan."),
                );
              })
              .catch((err) => {
                onNotify(
                  err instanceof Error
                    ? err.message
                    : t("Failed to update device approval policy.", "Gagal mengubah kebijakan perangkat."),
                );
              })
              .finally(() => setBusyDeviceAction(null));
          }}
        />

        <div className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--k3-text-tertiary)]">
              {t("Registered Device Sessions", "Daftar Sesi Perangkat")} ({authDevices.length})
            </span>
            <button
              type="button"
              onClick={() => void loadDevices()}
              className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px] font-medium"
            >
              {t("Refresh", "Segarkan")}
            </button>
          </div>

          {!devicesLoaded ? (
            <div className="space-y-2" aria-busy="true">
              <span className="sr-only">{t("Loading device sessions...", "Memuat sesi perangkat...")}</span>
              <K3Skeleton className="h-14 w-full rounded-xl" />
              <K3Skeleton className="h-14 w-full rounded-xl" />
            </div>
          ) : authDevices.length === 0 ? (
            <div className="k3-surface rounded-xl border-dashed px-3 py-3 text-xs text-[var(--k3-text-tertiary)]">
              {t(
                "No credential device sessions yet (phones connected via QR token use the bridge token above).",
                "Belum ada sesi login akun perangkat (ponsel yang terhubung lewat QR memakai token bridge di atas).",
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {authDevices.map((dev) => {
                const isPending = dev.status === "pending";
                const isRevoked = dev.status === "revoked";
                const isBusy = busyDeviceAction === dev.id;
                return (
                  <div
                    key={dev.id}
                    className="sapbot-matte-inset flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-[var(--k3-text-primary)]">
                          {dev.deviceName}
                        </span>
                        {dev.current && (
                          <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                            {detectDesktopPlatform(platform) === "win32"
                              ? t("This Windows PC", "PC Windows Ini")
                              : detectDesktopPlatform(platform) === "linux"
                                ? t("This Computer", "Komputer Ini")
                                : t("This Mac", "Mac Ini")}
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isPending
                              ? "bg-amber-500/20 text-amber-300"
                              : isRevoked
                                ? "bg-rose-500/20 text-rose-300"
                                : "bg-emerald-500/20 text-emerald-300"
                          }`}
                        >
                          {isPending
                            ? t("Pending", "Menunggu")
                            : isRevoked
                              ? t("Revoked", "Dicabut")
                              : t("Active", "Aktif")}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                        {dev.platform}
                        {dev.lastIp ? ` · ${dev.lastIp}` : ""}
                      </div>
                    </div>

                    {!isRevoked && !dev.current ? (
                      <div className="flex items-center gap-1.5">
                        {isPending ? (
                          <button
                            type="button"
                            disabled={Boolean(busyDeviceAction)}
                            onClick={() => {
                              setBusyDeviceAction(dev.id);
                              void window.sapbot
                                .approveAuthDevice(
                                  dev.id,
                                  isRemoteVps ? currentAdminPinDraft.trim() || undefined : undefined,
                                )
                                .then((updated) => {
                                  setAuthDevices((prev) =>
                                    prev.map((item) => (item.id === updated.id ? updated : item)),
                                  );
                                  onNotify(
                                    t(
                                      `Approved device "${updated.deviceName}".`,
                                      `Perangkat "${updated.deviceName}" disetujui.`,
                                    ),
                                  );
                                })
                                .catch((err) => {
                                  onNotify(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to approve device.", "Gagal menyetujui perangkat."),
                                  );
                                })
                                .finally(() => setBusyDeviceAction(null));
                            }}
                            className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-50"
                          >
                            {isBusy ? "..." : t("Approve", "Setujui")}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={Boolean(busyDeviceAction)}
                          onClick={() => {
                            setBusyDeviceAction(dev.id);
                            void window.sapbot
                              .revokeAuthDevice(
                                dev.id,
                                isRemoteVps ? currentAdminPinDraft.trim() || undefined : undefined,
                              )
                              .then((updated) => {
                                setAuthDevices((prev) =>
                                  prev.map((item) => (item.id === updated.id ? updated : item)),
                                );
                                onNotify(
                                  t(
                                    `Revoked access for "${updated.deviceName}".`,
                                    `Akses perangkat "${updated.deviceName}" dicabut.`,
                                  ),
                                );
                              })
                              .catch((err) => {
                                onNotify(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to revoke device.", "Gagal mencabut akses perangkat."),
                                );
                              })
                              .finally(() => setBusyDeviceAction(null));
                          }}
                          className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-900/40 disabled:opacity-50"
                        >
                          {isBusy ? "..." : t("Revoke", "Cabut Akses")}
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </SettingsCardGroup>
    </div>
  );
}
