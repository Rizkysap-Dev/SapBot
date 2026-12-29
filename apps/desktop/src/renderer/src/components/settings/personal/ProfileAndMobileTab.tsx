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
import { ArrowRight, ChevronDown, ChevronRight, Fingerprint, Lock, ShieldCheck, Unlock } from "lucide-react";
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
            {t(
              "Enter Security PIN to rotate pairing token:",
              "Masukkan PIN Keamanan untuk memutar token pairing:",
            )}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <PasswordInput
              wrapperClassName="w-40"
              inputMode="numeric"
              autoFocus
              value={pinPromptDraft}
              onChange={(e) => setPinPromptDraft(e.target.value)}
              placeholder={t("6-digit PIN", "PIN 6 angka")}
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
            "Server Security, Security PIN & Active Devices",
            "Keamanan Server, PIN Keamanan & Perangkat Aktif",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-semibold text-[var(--k3-text-primary)]">
                <ShieldCheck className="h-4 w-4 text-[#2CE58B]" />
                <span>
                  {t(
                    "Owner Password, 6-Digit PIN, Kill-Switch & Sessions",
                    "Password Owner, PIN 6 Angka, Kill-Switch & Sesi Perangkat",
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
                    ? t("6-Digit PIN Active", "PIN 6 Angka Aktif")
                    : t("PIN Not Set", "PIN Belum Diatur")}
                </span>
              </div>
              <p className="text-[11px] text-[var(--k3-text-secondary)]">
                {t(
                  "Manage Owner Password, 6-digit Security PIN / Touch ID, connected devices, and bridge access in Server Settings.",
                  "Kelola Password Owner, PIN Keamanan 6 angka / Touch ID, perangkat terhubung, dan akses bridge di Setelan Server.",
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
  const [advancedSecurityOpen, setAdvancedSecurityOpen] = useState(false);
  const [currentAdminPinDraft, setCurrentAdminPinDraft] = useState("");
  const [resetPinWithOwnerPassword, setResetPinWithOwnerPassword] = useState(false);
  const [adminPinDraft, setAdminPinDraft] = useState("");
  const [adminPinConfirmDraft, setAdminPinConfirmDraft] = useState("");
  const [adminPinOwnerPasswordDraft, setAdminPinOwnerPasswordDraft] = useState("");
  const [savingAdminPin, setSavingAdminPin] = useState(false);
  const [ownerCurrentPasswordDraft, setOwnerCurrentPasswordDraft] = useState("");
  const [ownerNewPasswordDraft, setOwnerNewPasswordDraft] = useState("");
  const [ownerConfirmPasswordDraft, setOwnerConfirmPasswordDraft] = useState("");
  const [savingOwnerPassword, setSavingOwnerPassword] = useState(false);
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
    setAdvancedSecurityOpen(false);
    setCurrentAdminPinDraft("");
    setResetPinWithOwnerPassword(false);
    setAdminPinDraft("");
    setAdminPinConfirmDraft("");
    setAdminPinOwnerPasswordDraft("");
    setOwnerCurrentPasswordDraft("");
    setOwnerNewPasswordDraft("");
    setOwnerConfirmPasswordDraft("");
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
  const currentComfortLevel: SecurityComfortLevel =
    serverSettings?.securityComfortLevel ?? unlockStatus?.comfortLevel ?? "comfortable";
  const currentComfortLabel =
    currentComfortLevel === "strict"
      ? t("Strict", "Ketat")
      : currentComfortLevel === "balanced"
        ? t("Balanced", "Seimbang")
        : t("Comfortable", "Nyaman");
  const biometricPrimaryLabel = biometricPinStatus?.touchIdAvailable
    ? t("Touch ID / Mac Keychain", "Touch ID / Keychain Mac")
    : t("Mac Keychain Unlock", "Kunci Keychain Mac");
  const biometricActive = Boolean(
    biometricPinStatus?.supported && biometricPinStatus.hasStoredPin && bridgeInfo.adminPinConfigured,
  );
  const remainingUnlockMinutes = unlockStatus?.unlocked
    ? Math.max(1, Math.ceil(unlockStatus.remainingSeconds / 60))
    : 0;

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
                  "Enter Security PIN to rotate pairing token:",
                  "Masukkan PIN Keamanan untuk memutar token pairing:",
                )
              : t(
                  pinPromptAction.nextPaused
                    ? "Enter Security PIN to pause Mobile Bridge:"
                    : "Enter Security PIN to resume Mobile Bridge:",
                  pinPromptAction.nextPaused
                    ? "Masukkan PIN Keamanan untuk menjeda Bridge Seluler:"
                    : "Masukkan PIN Keamanan untuk melanjutkan Bridge Seluler:",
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
              placeholder={t("6-digit PIN", "PIN 6 angka")}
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

      {/* 1. Compact Security Status Card (Always Visible) */}
      <SettingsCardGroup title={t("Security Status", "Status Keamanan")}>
        <div className="space-y-4 p-4 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <div className="font-semibold text-[var(--k3-text-primary)]">
                  {t("2-Secret Protection Model", "Model Perlindungan 2 Sandi")}
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                  {t(
                    "Owner Password for account login & PIN recovery + 1 six-digit PIN (with Touch ID / Passkey) for everything else.",
                    "Password Owner untuk login akun & reset PIN + 1 PIN 6 angka (didukung Touch ID / Passkey) untuk semua aksi lain.",
                  )}
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                bridgeInfo.paused
                  ? "border border-rose-500/40 bg-rose-950/40 text-rose-300"
                  : bridgeInfo.adminPinConfigured
                    ? "border border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
                    : "border border-amber-500/40 bg-amber-950/40 text-amber-300"
              }`}
            >
              {bridgeInfo.paused
                ? t("Bridge Paused", "Bridge Dijeda")
                : bridgeInfo.adminPinConfigured
                  ? t("Protected", "Aman")
                  : t("PIN Setup Needed", "Perlu Atur PIN")}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="sapbot-matte-inset rounded-xl border px-3 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--k3-text-tertiary)]">
                {t("6-Digit Security PIN", "PIN Keamanan 6 Angka")}
              </div>
              <div
                className={`mt-0.5 text-xs font-semibold ${
                  bridgeInfo.adminPinConfigured ? "text-emerald-400" : "text-amber-300"
                }`}
              >
                {bridgeInfo.adminPinConfigured ? t("Active", "Aktif") : t("Not Configured", "Belum Diatur")}
              </div>
            </div>
            <div className="sapbot-matte-inset rounded-xl border px-3 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--k3-text-tertiary)]">
                {t("Biometrics / Keychain", "Biometrik / Keychain")}
              </div>
              <div
                className={`mt-0.5 text-xs font-semibold ${
                  biometricActive ? "text-emerald-400" : "text-[var(--k3-text-secondary)]"
                }`}
              >
                {!biometricPinStatus?.supported
                  ? t("Passkey / PIN", "Passkey / PIN")
                  : biometricActive
                    ? t("Active", "Aktif")
                    : t("Off", "Nonaktif")}
              </div>
            </div>
            <div className="sapbot-matte-inset rounded-xl border px-3 py-2.5">
              <div className="text-[10.5px] font-medium text-[var(--k3-text-tertiary)]">
                {t("Comfort Mode", "Mode Kenyamanan")}
              </div>
              <div className="mt-0.5 text-xs font-semibold text-[var(--k3-text-primary)]">
                {currentComfortLabel}
                {isRemoteVps && bridgeInfo.adminPinConfigured
                  ? unlockStatus?.unlocked
                    ? ` · ${t(`~${remainingUnlockMinutes}m`, `~${remainingUnlockMinutes} mnt`)}`
                    : ` · ${t("Locked", "Terkunci")}`
                  : ""}
              </div>
            </div>
          </div>

          {/* Primary Biometric / Unlock Control Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--k3-border-subtle)] pt-3">
            <div className="flex items-center gap-2">
              <Fingerprint className="h-4 w-4 text-[var(--k3-text-secondary)]" />
              <div>
                <div className="font-semibold text-[var(--k3-text-primary)]">{biometricPrimaryLabel}</div>
                <p className="text-[11px] text-[var(--k3-text-tertiary)]">
                  {!bridgeInfo.adminPinConfigured
                    ? t(
                        "Set a 6-digit Security PIN to enable 1-tap Touch ID / Keychain authorization.",
                        "Atur PIN 6 angka untuk mengaktifkan otorisasi 1-ketuk Touch ID / Keychain.",
                      )
                    : biometricActive
                      ? t(
                          "Ready for 1-tap Vault, settings, and timed session unlock on this Mac.",
                          "Siap dipakai untuk buka Brankas, setelan, dan sesi sementara di Mac ini.",
                        )
                      : t(
                          "Verify your PIN once to unlock with Touch ID or Mac password automatically.",
                          "Verifikasi PIN sekali agar akses berikutnya cukup pakai Touch ID atau password Mac.",
                        )}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!bridgeInfo.adminPinConfigured ? (
                <button
                  type="button"
                  onClick={() => setAdvancedSecurityOpen(true)}
                  className="sapbot-linear-cta rounded-lg px-3 py-1.5 text-xs font-semibold"
                >
                  {t("Set 6-Digit PIN", "Atur PIN 6 Angka")}
                </button>
              ) : (
                <>
                  {biometricPinStatus?.supported ? (
                    biometricActive ? (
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
                                  "Touch ID / Keychain unlock disabled for this host.",
                                  "Buka Touch ID / Keychain dinonaktifkan untuk host ini.",
                                ),
                              );
                            })
                            .catch(() => {});
                        }}
                        className="k3-cta-secondary rounded-lg px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"
                      >
                        {t("Disable Biometric", "Matikan Biometrik")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (isRemoteVps) {
                            setQuickUnlockOpen(true);
                          } else {
                            setAdvancedSecurityOpen(true);
                          }
                        }}
                        className="sapbot-linear-cta rounded-lg px-3 py-1.5 text-xs font-semibold"
                      >
                        {t("Enable Biometric", "Aktifkan Biometrik")}
                      </button>
                    )
                  ) : null}

                  {isRemoteVps ? (
                    unlockStatus?.unlocked ? (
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
                        className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        {t("Lock Now", "Kunci Sekarang")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setQuickUnlockOpen((prev) => !prev)}
                        className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        {quickUnlockOpen ? t("Close", "Tutup") : t("Unlock Session", "Buka Sesi")}
                      </button>
                    )
                  ) : null}
                </>
              )}
            </div>
          </div>

          {isRemoteVps && bridgeInfo.adminPinConfigured && quickUnlockOpen && !unlockStatus?.unlocked ? (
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
                        await window.sapbot.saveAdminPinBiometric?.(clean, activeServerId).catch(() => {});
                        await loadBiometricPinStatus();
                      }
                      setQuickUnlockOpen(false);
                      setQuickUnlockPin("");
                      onNotify(t("Admin session unlocked.", "Sesi Admin terbuka."), "success");
                    })
                    .catch((err) => {
                      onNotify(
                        err instanceof Error
                          ? err.message
                          : t("Invalid Security PIN.", "PIN Keamanan salah."),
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
                    inputMode="numeric"
                    value={quickUnlockPin}
                    onChange={(e) => setQuickUnlockPin(e.target.value)}
                    placeholder={t(
                      "6-digit Security PIN (or legacy PIN)",
                      "PIN Keamanan 6 angka (atau PIN lama)",
                    )}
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

          {isRemoteVps && bridgeInfo.authConfigured === false && onInitOwnerAccount ? (
            <div className="border-t border-[var(--k3-border-subtle)] pt-3">
              <VpsOwnerSetupCard
                adminPinConfigured={bridgeInfo.adminPinConfigured}
                externalAdminPin={currentAdminPinDraft}
                onInitOwnerAccount={onInitOwnerAccount}
                onNotify={onNotify}
              />
            </div>
          ) : null}
        </div>
      </SettingsCardGroup>

      {/* 2. Collapsible Advanced Security Accordion */}
      <div className="k3-surface overflow-hidden rounded-2xl">
        <button
          type="button"
          aria-expanded={advancedSecurityOpen}
          onClick={() => setAdvancedSecurityOpen((prev) => !prev)}
          className="k3-row-hover flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left"
        >
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Advanced Security", "Pengaturan Keamanan Lanjutan")}
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "6-digit PIN, Owner password, Comfort Mode, unlock session duration & Bridge Kill-Switch",
                "Form PIN 6 angka, ganti Password Owner, Mode Kenyamanan, durasi sesi unlock & Bridge Kill-Switch",
              )}
            </p>
          </div>
          {advancedSecurityOpen ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--k3-text-secondary)]" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--k3-text-secondary)]" />
          )}
        </button>

        {advancedSecurityOpen ? (
          <div className="divide-y divide-[var(--k3-border-subtle)] border-t border-[var(--k3-border-subtle)]">
            {/* 2a. 6-Digit Security PIN Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (savingAdminPin) return;
                const pin = adminPinDraft.trim();
                const confirmPin = adminPinConfirmDraft.trim();
                if (!/^\d{6}$/.test(pin)) {
                  onNotify(
                    t(
                      "Security PIN must be exactly 6 numeric digits (0-9).",
                      "PIN Keamanan harus tepat 6 digit angka (0–9).",
                    ),
                    "error",
                  );
                  return;
                }
                if (pin !== confirmPin) {
                  onNotify(t("PIN confirmation does not match.", "Konfirmasi PIN tidak cocok."), "error");
                  return;
                }
                const useOwnerReset = Boolean(
                  bridgeInfo.adminPinConfigured &&
                    resetPinWithOwnerPassword &&
                    bridgeInfo.authConfigured !== false,
                );
                if (useOwnerReset && !adminPinOwnerPasswordDraft.trim()) {
                  onNotify(
                    t(
                      "Enter your Owner Account Password to reset the 6-digit PIN.",
                      "Masukkan Password Akun Owner Anda untuk mereset PIN 6 angka.",
                    ),
                    "error",
                  );
                  return;
                }
                setSavingAdminPin(true);
                void onSetBridgeAdminPin(
                  pin,
                  useOwnerReset || !bridgeInfo.adminPinConfigured
                    ? adminPinOwnerPasswordDraft.trim() || undefined
                    : undefined,
                  useOwnerReset ? undefined : currentAdminPinDraft.trim() || undefined,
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
                    setResetPinWithOwnerPassword(false);
                    setAdminPinDraft("");
                    setAdminPinConfirmDraft("");
                    setAdminPinOwnerPasswordDraft("");
                    onNotify(t("6-digit Security PIN saved.", "PIN Keamanan 6 angka disimpan."), "success");
                  })
                  .catch((err) => {
                    onNotify(err instanceof Error ? err.message : "Failed to save PIN", "error");
                  })
                  .finally(() => setSavingAdminPin(false));
              }}
              className="space-y-3 p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--k3-text-primary)]">
                    {t("6-Digit Security PIN", "PIN Keamanan 6 Angka")}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
                    {t(
                      "Single 6-digit numeric PIN for Vault, settings, Turbo, checkpoints, and governance. Existing 4–32 char PINs still verify until replaced.",
                      "Satu PIN 6 digit angka untuk Brankas, pengaturan, Turbo, checkpoint, dan tata kelola. PIN lama 4–32 karakter tetap kompatibel sampai diganti.",
                    )}
                  </p>
                </div>
                {bridgeInfo.adminPinConfigured && bridgeInfo.authConfigured !== false ? (
                  <button
                    type="button"
                    onClick={() => {
                      setResetPinWithOwnerPassword((prev) => !prev);
                      setCurrentAdminPinDraft("");
                      setAdminPinOwnerPasswordDraft("");
                    }}
                    className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px] font-medium"
                  >
                    {resetPinWithOwnerPassword
                      ? t("Use Current PIN", "Pakai PIN Saat Ini")
                      : t("Forgot PIN? Reset via Owner Password", "Lupa PIN? Reset pakai Password Owner")}
                  </button>
                ) : null}
              </div>

              {bridgeInfo.adminPinConfigured ? (
                resetPinWithOwnerPassword && bridgeInfo.authConfigured !== false ? (
                  <PasswordInput
                    aria-label={t("Owner Account Password", "Password Akun Owner")}
                    value={adminPinOwnerPasswordDraft}
                    onChange={(e) => setAdminPinOwnerPasswordDraft(e.target.value)}
                    placeholder={t(
                      "Enter Owner Account Password to reset PIN",
                      "Masukkan Password Akun Owner untuk mereset PIN",
                    )}
                    className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                ) : isRemoteVps ? (
                  <div className="space-y-2">
                    <BiometricAdminPinControl
                      targetId={activeServerId}
                      reason={t("fill your current Security PIN", "isi PIN Keamanan saat ini")}
                      disabled={savingAdminPin}
                      onUnlocked={(unlockedPin) => {
                        setCurrentAdminPinDraft(unlockedPin);
                        onNotify(t("Current PIN unlocked.", "PIN saat ini terisi."));
                      }}
                    />
                    <PasswordInput
                      aria-label={t("Current PIN", "PIN Saat Ini")}
                      inputMode="numeric"
                      value={currentAdminPinDraft}
                      onChange={(e) => setCurrentAdminPinDraft(e.target.value)}
                      placeholder={t(
                        "Current PIN (6-digit or legacy 4–32 chars)",
                        "PIN saat ini (6 angka atau PIN lama 4–32 karakter)",
                      )}
                      className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                    />
                  </div>
                ) : null
              ) : isRemoteVps && bridgeInfo.authConfigured !== false ? (
                <PasswordInput
                  aria-label={t("Owner Account Password", "Password Akun Owner")}
                  value={adminPinOwnerPasswordDraft}
                  onChange={(e) => setAdminPinOwnerPasswordDraft(e.target.value)}
                  placeholder={t(
                    "Owner password (required when signed in with Owner account)",
                    "Password Owner (wajib jika masuk pakai akun Owner)",
                  )}
                  className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                />
              ) : null}

              <div className="grid gap-2 sm:grid-cols-2">
                {(() => {
                  const pinTrimmed = adminPinDraft.trim();
                  const pinInvalid = pinTrimmed.length > 0 && !/^\d{6}$/.test(pinTrimmed);
                  const confirmInvalid =
                    adminPinConfirmDraft.length > 0 && pinTrimmed !== adminPinConfirmDraft.trim();
                  return (
                    <>
                      <PasswordInput
                        aria-label={t("New 6-digit PIN", "PIN baru 6 angka")}
                        aria-invalid={pinInvalid}
                        inputMode="numeric"
                        maxLength={6}
                        value={adminPinDraft}
                        onChange={(e) => setAdminPinDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                        placeholder={t(
                          bridgeInfo.adminPinConfigured ? "New 6-digit PIN" : "Create 6-digit PIN",
                          bridgeInfo.adminPinConfigured ? "PIN baru (6 angka)" : "Buat PIN (6 angka)",
                        )}
                        className={`k3-input w-full rounded-xl px-3 py-2 font-mono text-xs ${pinInvalid ? "k3-input-error" : ""}`}
                      />
                      <PasswordInput
                        aria-label={t("Confirm 6-digit PIN", "Konfirmasi PIN 6 angka")}
                        aria-invalid={confirmInvalid}
                        inputMode="numeric"
                        maxLength={6}
                        value={adminPinConfirmDraft}
                        onChange={(e) =>
                          setAdminPinConfirmDraft(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))
                        }
                        placeholder={t("Confirm 6-digit PIN", "Konfirmasi PIN 6 angka")}
                        className={`k3-input w-full rounded-xl px-3 py-2 font-mono text-xs ${confirmInvalid ? "k3-input-error" : ""}`}
                      />
                    </>
                  );
                })()}
              </div>

              {biometricPinStatus?.supported ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-3 py-2 text-[11px]">
                  <K3Checkbox
                    checked={enableBiometricSave}
                    onChange={setEnableBiometricSave}
                    label={
                      <span className="text-[11px] text-[var(--k3-text-secondary)]">
                        {biometricPinStatus.touchIdAvailable
                          ? t(
                              "Store encrypted PIN in Mac Keychain (unlock with Touch ID or Mac password)",
                              "Simpan PIN di Keychain Mac (buka pakai Touch ID / Password Mac)",
                            )
                          : t(
                              "Store encrypted PIN in Mac Keychain (unlock with Mac login password)",
                              "Simpan PIN di Keychain Mac (buka pakai Password Login Mac)",
                            )}
                      </span>
                    }
                  />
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
                      ? resetPinWithOwnerPassword
                        ? t("Reset 6-Digit PIN", "Reset PIN 6 Angka")
                        : t("Update 6-Digit PIN", "Perbarui PIN 6 Angka")
                      : t("Set 6-Digit PIN", "Atur PIN 6 Angka")}
                </button>
                {bridgeInfo.adminPinConfigured && !resetPinWithOwnerPassword ? (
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
                                  "Security PIN cleared. Protected remote edits are now blocked.",
                                  "PIN Keamanan dihapus. Perubahan sensitif dari remote kini diblokir.",
                                ),
                              );
                            })
                            .catch((err) => {
                              onNotify(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to clear Security PIN.", "Gagal menghapus PIN Keamanan."),
                                "error",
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
                      className="k3-cta-danger px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                    >
                      {t("Clear PIN", "Hapus PIN")}
                    </button>
                  )
                ) : null}
              </div>
            </form>

            {/* 2b. Owner Account Password Change (Secret 1) */}
            {bridgeInfo.authConfigured && window.sapbot.changeOwnerPassword ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (savingOwnerPassword) return;
                  if (!ownerCurrentPasswordDraft) {
                    onNotify(
                      t("Enter your current Owner password.", "Masukkan Password Owner saat ini."),
                      "error",
                    );
                    return;
                  }
                  if (ownerNewPasswordDraft.length < 8) {
                    onNotify(
                      t(
                        "New Owner password must be at least 8 characters.",
                        "Password Owner baru minimal 8 karakter.",
                      ),
                      "error",
                    );
                    return;
                  }
                  if (ownerNewPasswordDraft !== ownerConfirmPasswordDraft) {
                    onNotify(
                      t("New password confirmation does not match.", "Konfirmasi password baru tidak cocok."),
                      "error",
                    );
                    return;
                  }
                  setSavingOwnerPassword(true);
                  void window.sapbot
                    .changeOwnerPassword?.({
                      currentPassword: ownerCurrentPasswordDraft,
                      newPassword: ownerNewPasswordDraft,
                    })
                    .then(() => {
                      setOwnerCurrentPasswordDraft("");
                      setOwnerNewPasswordDraft("");
                      setOwnerConfirmPasswordDraft("");
                      onNotify(
                        t("Owner Account Password updated.", "Password Akun Owner berhasil diperbarui."),
                        "success",
                      );
                    })
                    .catch((err) => {
                      onNotify(
                        err instanceof Error
                          ? err.message
                          : t("Failed to update Owner password.", "Gagal memperbarui Password Owner."),
                        "error",
                      );
                    })
                    .finally(() => setSavingOwnerPassword(false));
                }}
                className="space-y-3 p-4 text-xs"
              >
                <div>
                  <div className="font-semibold text-[var(--k3-text-primary)]">
                    {t("Change Owner Account Password", "Ubah Password Akun Owner")}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
                    {t(
                      "Used for signing in on new devices and resetting a forgotten 6-digit PIN.",
                      "Dipakai untuk login di perangkat baru dan mereset PIN 6 angka saat lupa.",
                    )}
                  </p>
                </div>
                <PasswordInput
                  aria-label={t("Current Owner Password", "Password Owner Saat Ini")}
                  value={ownerCurrentPasswordDraft}
                  onChange={(e) => setOwnerCurrentPasswordDraft(e.target.value)}
                  placeholder={t("Current Owner password", "Password Owner saat ini")}
                  className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                />
                <div className="grid gap-2 sm:grid-cols-2">
                  <PasswordInput
                    aria-label={t("New Owner Password", "Password Owner Baru")}
                    value={ownerNewPasswordDraft}
                    onChange={(e) => setOwnerNewPasswordDraft(e.target.value)}
                    placeholder={t("New password (min 8 chars)", "Password baru (min 8 karakter)")}
                    className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                  <PasswordInput
                    aria-label={t("Confirm New Owner Password", "Konfirmasi Password Owner Baru")}
                    value={ownerConfirmPasswordDraft}
                    onChange={(e) => setOwnerConfirmPasswordDraft(e.target.value)}
                    placeholder={t("Confirm new password", "Konfirmasi password baru")}
                    className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingOwnerPassword}
                  className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  {savingOwnerPassword
                    ? t("Updating...", "Memperbarui...")
                    : t("Update Owner Password", "Perbarui Password Owner")}
                </button>
              </form>
            ) : null}

            {/* 2c. Security Comfort Level & Unlock Session Duration */}
            <div className="space-y-4 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[var(--k3-text-primary)]">
                    {t("Security Comfort Level", "Mode Kenyamanan Keamanan")}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
                    {currentComfortLevel === "comfortable"
                      ? t(
                          "Comfortable: daily chat, channels, workflows, MCP & skills run without PIN; Vault & host settings unlock once per session.",
                          "Nyaman: chat, channel, workflow, MCP & skill jalan tanpa PIN; Brankas & pengaturan host cukup 1× buka per sesi.",
                        )
                      : currentComfortLevel === "balanced"
                        ? t(
                            "Balanced: daily workspace runs without PIN; integrations, Vault & settings unlock once per session.",
                            "Seimbang: aktivitas harian tanpa PIN; integrasi, Brankas & pengaturan perlu 1× buka per sesi.",
                          )
                        : t(
                            "Strict: all protected host mutations require an unlocked session or direct PIN.",
                            "Ketat: semua perubahan host memerlukan sesi terbuka atau konfirmasi PIN langsung.",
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
                    const active = currentComfortLevel === opt.id;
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
                                t("Security comfort level updated.", "Mode kenyamanan keamanan diperbarui."),
                                "success",
                              );
                            })
                            .catch((err) => {
                              onNotify(
                                err instanceof Error
                                  ? err.message
                                  : t(
                                      "Failed to update security comfort level.",
                                      "Gagal mengubah mode keamanan.",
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

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--k3-border-subtle)] pt-3">
                <div>
                  <div className="font-semibold text-[var(--k3-text-primary)]">
                    {t("Unlock Session Duration", "Durasi Sesi Unlock")}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
                    {t(
                      "How long sensitive actions stay unlocked after verifying once with Touch ID, Face ID, Passkey, or PIN.",
                      "Lama akses sensitif tetap terbuka setelah verifikasi sekali dengan Touch ID, Face ID, Passkey, atau PIN.",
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
                    const currentTtl =
                      serverSettings?.adminUnlockTtlMinutes ?? unlockStatus?.ttlMinutes ?? 30;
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
                                t("Unlock session duration updated.", "Durasi sesi unlock diperbarui."),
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

            {/* 2d. Bridge Kill-Switch & Pairing Token Rotation */}
            <div>
              <SettingsSwitchRow
                title={t(
                  "Bridge Kill-Switch (Pause Mobile Access)",
                  "Bridge Kill-Switch (Jeda Akses Seluler)",
                )}
                description={
                  isRemoteVps
                    ? t(
                        "Immediately disconnect and block mobile clients (for example if your phone is lost or stolen).",
                        "Langsung putus dan blokir klien seluler (misalnya jika ponsel hilang atau dicuri).",
                      )
                    : t(
                        "Immediately disconnect and block paired phones without deleting chats or forcing QR re-pairing.",
                        "Langsung putus dan blokir semua ponsel tertaut tanpa menghapus obrolan atau perlu scan QR ulang.",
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
              {isRemoteVps && vpsServerUrl ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--k3-border-subtle)] px-4 py-3 text-xs">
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
            </div>
          </div>
        ) : null}
      </div>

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
                            className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-[var(--k3-text-primary)] hover:bg-emerald-500/25 disabled:opacity-50"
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
