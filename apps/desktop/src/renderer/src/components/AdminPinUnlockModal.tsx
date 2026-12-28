import { KeyRound, ShieldAlert, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { BiometricAdminPinStatus } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n.js";
import { BiometricAdminPinControl } from "./BiometricAdminPinControl.js";
import { K3Checkbox } from "./K3Primitives.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";

export interface AdminPinPromptRequest {
  profileId: string;
  profileName: string;
  method: string;
  path: string;
  error: string;
}

export interface AdminPinUnlockModalProps {
  request: AdminPinPromptRequest | null;
  onResolve: (result: { pin: string; saveToProfile: boolean } | null) => void;
}

function describeProtectedAction(
  method: string,
  path: string,
  t: (en: string, id: string) => string,
): string {
  const m = method.toUpperCase();
  if (path.startsWith("/api/vault")) return t("Access Encrypted Vault", "Akses Brankas Terenkripsi");
  if (path.startsWith("/api/providers")) return t("Configure AI Provider", "Atur Penyedia AI");
  if (path.startsWith("/api/estop")) {
    return m === "DELETE"
      ? t("Release Emergency Stop", "Nonaktifkan Emergency Stop")
      : t("Engage Emergency Stop", "Aktifkan Emergency Stop");
  }
  if (path.startsWith("/api/briefs")) return t("Manage Daily Brief", "Kelola Ringkasan Harian");
  if (path.startsWith("/api/plugins")) return t("Reload User Plugins", "Muat Ulang Plugin");
  if (path.startsWith("/api/bridge")) return t("Update Remote Bridge Access", "Ubah Akses Bridge Remote");
  if (path.startsWith("/api/auth/devices"))
    return t("Manage Connected Devices", "Kelola Perangkat Terhubung");
  if (path.startsWith("/api/agents")) return t("Update Agent Configuration", "Ubah Konfigurasi Agen");
  if (path.startsWith("/api/channels")) return t("Manage Team Channel", "Kelola Channel Tim");
  if (path.startsWith("/api/mcp") || path.startsWith("/api/connectors")) {
    return t("Manage MCP & Connectors", "Kelola MCP & Konektor");
  }
  if (path.startsWith("/api/interactions/resolve")) {
    return t("Approve Protected Action", "Setujui Aksi Sensitif");
  }
  if (path.startsWith("/api/settings")) return t("Update Host Settings", "Ubah Pengaturan Host");
  if (path.startsWith("/api/audit")) return t("Manage Audit Log", "Kelola Log Audit");
  return t("Protected Host Action", "Aksi Host Terlindungi");
}

export function AdminPinUnlockModal({ request, onResolve }: AdminPinUnlockModalProps) {
  const { t } = useI18n();
  const [pin, setPin] = useState("");
  const [saveToProfile, setSaveToProfile] = useState(false);
  const [saveBiometric, setSaveBiometric] = useState(false);
  const [biometricStatus, setBiometricStatus] = useState<BiometricAdminPinStatus | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const pinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!request) return;
    setPin("");
    setSaveToProfile(false);
    setSaveBiometric(false);
    setBiometricStatus(null);
    setValidationError(null);
    setSubmitting(false);
    window.requestAnimationFrame(() => pinInputRef.current?.focus());
  }, [request]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const clean = pin.trim();
    if (clean.length < 4) {
      setValidationError(
        t("Security PIN must be at least 4 characters.", "PIN Keamanan minimal 4 karakter."),
      );
      return;
    }
    setSubmitting(true);
    setValidationError(null);
    try {
      if (window.sapbot.remote?.unlockAdminSession) {
        try {
          await window.sapbot.remote.unlockAdminSession(clean);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // Reject wrong PIN or lockout before saving to macOS Keychain; ignore 404 on older servers.
          if (/invalid admin pin|too many incorrect|locked|not configured/i.test(msg)) {
            setValidationError(msg);
            return;
          }
        }
      }
      if (request && saveBiometric && biometricStatus?.supported) {
        await window.sapbot.saveAdminPinBiometric?.(clean, request.profileId).catch(() => {});
      }
      onResolve({ pin: clean, saveToProfile });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MotionDialog
      open={Boolean(request)}
      onClose={() => onResolve(null)}
      zIndexClassName="z-[100]"
      ariaLabel={t("Security PIN Required", "PIN Keamanan Diperlukan")}
      panelClassName="k3-pane w-full max-w-md p-5 shadow-2xl"
    >
      {request ? (
        <>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#FF9829]/30 bg-[#FF9829]/15 text-[#FF9829]">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <h2
                  id="admin-pin-unlock-title"
                  className="text-sm font-semibold text-[var(--k3-text-primary)]"
                >
                  {t("Security PIN Required", "PIN Keamanan Diperlukan")}
                </h2>
                <p className="text-[11px] text-[var(--k3-text-secondary)]">
                  {request.profileName} ·{" "}
                  <span className="font-medium text-[var(--k3-text-primary)]">
                    {describeProtectedAction(request.method, request.path, t)}
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onResolve(null)}
              aria-label={t("Close Security PIN prompt", "Tutup dialog PIN Keamanan")}
              className="rounded-[8px] p-1 text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
            <div className="flex items-start gap-2 rounded-[10px] border border-[#FF9829]/35 bg-[#FF9829]/10 px-3 py-2 text-[11px] text-[#FF9829]">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{request.error}</span>
            </div>

            <BiometricAdminPinControl
              targetId={request.profileId}
              reason={t("unlock SapBot Security PIN", "buka PIN Keamanan SapBot")}
              triggerKey={`${request.profileId}:${request.method}:${request.path}`}
              autoPromptTouchId
              disabled={submitting}
              onStatusLoaded={(nextStatus) => {
                setBiometricStatus(nextStatus);
                if (nextStatus.supported && !nextStatus.hasStoredPin) {
                  setSaveBiometric(true);
                }
              }}
              onUnlocked={(unlockedPin) => onResolve({ pin: unlockedPin, saveToProfile: false })}
            />

            <div>
              <label
                htmlFor="global-admin-pin-input"
                className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
              >
                {t("Enter 6-Digit Security PIN", "Masukkan PIN Keamanan 6 Angka")}
              </label>
              <PasswordInput
                ref={pinInputRef}
                id="global-admin-pin-input"
                inputMode="numeric"
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value);
                  setValidationError(null);
                }}
                placeholder={t(
                  "6-digit PIN (or legacy 4–32 chars)",
                  "PIN 6 angka (atau PIN lama 4–32 karakter)",
                )}
                className="k3-input w-full px-3 py-2 font-mono text-xs"
              />
            </div>

            {biometricStatus?.supported ? (
              <K3Checkbox
                checked={saveBiometric}
                onChange={setSaveBiometric}
                className="text-[11px] text-[var(--k3-text-secondary)]"
                label={
                  biometricStatus.touchIdAvailable
                    ? t(
                        "Save PIN in Mac Keychain (unlock with Touch ID or Mac password)",
                        "Simpan PIN di Keychain Mac (buka pakai Touch ID / Password Mac)",
                      )
                    : t(
                        "Save PIN in Mac Keychain (unlock with Mac login password)",
                        "Simpan PIN di Keychain Mac (buka pakai Password Login Mac)",
                      )
                }
              />
            ) : (
              <K3Checkbox
                checked={saveToProfile}
                onChange={setSaveToProfile}
                className="text-[11px] text-[var(--k3-text-secondary)]"
                label={t(
                  "Remember PIN in this device's encrypted storage for this server profile",
                  "Simpan PIN di penyimpanan terenkripsi perangkat ini untuk profil server ini",
                )}
              />
            )}

            {validationError ? <p className="text-xs text-[#E5484D]">{validationError}</p> : null}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => onResolve(null)}
                className="k3-cta-secondary px-3.5 py-1.5 text-xs"
              >
                {t("Cancel", "Batal")}
              </button>
              <button type="submit" className="k3-cta-primary px-4 py-1.5 text-xs">
                {t("Unlock & Retry", "Buka Kunci & Coba Lagi")}
              </button>
            </div>
          </form>
        </>
      ) : null}
    </MotionDialog>
  );
}
