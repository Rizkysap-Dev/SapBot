import { KeyRound, ShieldAlert, X } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n.js";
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
  const [validationError, setValidationError] = useState<string | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!request) return;
    setPin("");
    setSaveToProfile(false);
    setValidationError(null);
    window.requestAnimationFrame(() => pinInputRef.current?.focus());
  }, [request]);

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onResolve(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onResolve, request]);

  if (!request) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = pin.trim();
    if (clean.length < 4) {
      setValidationError(t("Admin PIN must be at least 4 characters.", "Admin PIN minimal 4 karakter."));
      return;
    }
    onResolve({ pin: clean, saveToProfile });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-pin-unlock-title"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="sapbot-matte-panel w-full max-w-md rounded-2xl border border-slate-700/80 bg-slate-950 p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 id="admin-pin-unlock-title" className="text-sm font-semibold text-white">
                {t("Remote Admin PIN Required", "Memerlukan Admin PIN Remote")}
              </h2>
              <p className="text-[11px] text-slate-400">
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
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>{request.error}</span>
          </div>

          <div>
            <label
              htmlFor="global-admin-pin-input"
              className="mb-1 block text-[11px] font-medium text-slate-300"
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
              className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-amber-500/60"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={saveToProfile}
              onChange={(e) => setSaveToProfile(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900"
            />
            <span>
              {t(
                "Remember PIN in this Mac's Keychain for this server profile",
                "Simpan PIN di Keychain Mac ini untuk profil server ini",
              )}
            </span>
          </label>

          {validationError ? <p className="text-xs text-rose-400">{validationError}</p> : null}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => onResolve(null)}
              className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              {t("Cancel", "Batal")}
            </button>
            <button
              type="submit"
              className="rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-amber-400"
            >
              {t("Unlock & Retry", "Buka Kunci & Coba Lagi")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
