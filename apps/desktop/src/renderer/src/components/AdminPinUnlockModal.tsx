import { KeyRound, ShieldAlert, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { BiometricAdminPinStatus } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n.js";
import { BiometricAdminPinControl } from "./BiometricAdminPinControl.js";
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

export function AdminPinUnlockModal({ request, onResolve }: AdminPinUnlockModalProps) {
  const { t } = useI18n();
  const [pin, setPin] = useState("");
  const [saveToProfile, setSaveToProfile] = useState(false);
  const [saveBiometric, setSaveBiometric] = useState(false);
  const [biometricStatus, setBiometricStatus] = useState<BiometricAdminPinStatus | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!request) return;
    setPin("");
    setSaveToProfile(false);
    setSaveBiometric(false);
    setBiometricStatus(null);
    setValidationError(null);
    window.requestAnimationFrame(() => pinInputRef.current?.focus());
  }, [request]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = pin.trim();
    if (clean.length < 4) {
      setValidationError(t("Admin PIN must be at least 4 characters.", "Admin PIN minimal 4 karakter."));
      return;
    }
    if (request && saveBiometric && biometricStatus?.supported) {
      await window.sapbot.saveAdminPinBiometric?.(clean, request.profileId).catch(() => {});
    }
    onResolve({ pin: clean, saveToProfile });
  };

  return (
    <MotionDialog
      open={Boolean(request)}
      onClose={() => onResolve(null)}
      zIndexClassName="z-[100]"
      ariaLabel={t("Remote Admin PIN Required", "Memerlukan Admin PIN Remote")}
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
                  {t("Remote Admin PIN Required", "Memerlukan Admin PIN Remote")}
                </h2>
                <p className="text-[11px] text-[var(--k3-text-secondary)]">
                  {request.profileName} ·{" "}
                  <span className="font-mono">
                    {request.method} {request.path}
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onResolve(null)}
              aria-label={t("Close Admin PIN prompt", "Tutup dialog Admin PIN")}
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
              reason={t("unlock SapBot Admin PIN", "buka Admin PIN SapBot")}
              triggerKey={`${request.profileId}:${request.method}:${request.path}`}
              autoPromptTouchId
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
                {t("Enter Remote Admin PIN", "Masukkan Admin PIN Remote")}
              </label>
              <PasswordInput
                ref={pinInputRef}
                id="global-admin-pin-input"
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value);
                  setValidationError(null);
                }}
                placeholder={t("4–32 digit/character PIN", "PIN 4–32 karakter")}
                className="k3-input w-full px-3 py-2 font-mono text-xs"
              />
            </div>

            {biometricStatus?.supported ? (
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--k3-text-secondary)]">
                <input
                  type="checkbox"
                  checked={saveBiometric}
                  onChange={(e) => setSaveBiometric(e.target.checked)}
                  className="rounded border-[var(--k3-border-strong)] bg-[var(--k3-bg-surface)] accent-[#5E6AD2]"
                />
                <span>
                  {biometricStatus.touchIdAvailable
                    ? t(
                        "Save PIN in Mac Keychain (unlock with Touch ID or Mac password)",
                        "Simpan PIN di Keychain Mac (buka pakai Touch ID / Password Mac)",
                      )
                    : t(
                        "Save PIN in Mac Keychain (unlock with Mac login password)",
                        "Simpan PIN di Keychain Mac (buka pakai Password Login Mac)",
                      )}
                </span>
              </label>
            ) : (
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--k3-text-secondary)]">
                <input
                  type="checkbox"
                  checked={saveToProfile}
                  onChange={(e) => setSaveToProfile(e.target.checked)}
                  className="rounded border-[var(--k3-border-strong)] bg-[var(--k3-bg-surface)] accent-[#5E6AD2]"
                />
                <span>
                  {t(
                    "Remember PIN in this device's encrypted storage for this server profile",
                    "Simpan PIN di penyimpanan terenkripsi perangkat ini untuk profil server ini",
                  )}
                </span>
              </label>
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
