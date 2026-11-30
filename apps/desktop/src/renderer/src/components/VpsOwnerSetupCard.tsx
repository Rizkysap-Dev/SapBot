import type { InitOwnerAccountInput } from "@sapbot/contracts";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n";
import { PasswordInput } from "./PasswordInput.js";

export interface VpsOwnerSetupCardProps {
  adminPinConfigured: boolean;
  externalAdminPin?: string;
  onInitOwnerAccount: (input: InitOwnerAccountInput, adminPin?: string) => Promise<void>;
  onNotify?: (message: string) => void;
  compact?: boolean;
}

export function VpsOwnerSetupCard({
  adminPinConfigured,
  externalAdminPin,
  onInitOwnerAccount,
  onNotify,
  compact = false,
}: VpsOwnerSetupCardProps): React.JSX.Element {
  const { t } = useI18n();
  const [username, setUsername] = useState("owner");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [localAdminPin, setLocalAdminPin] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    const cleanUser = username.trim();
    if (cleanUser.length < 2) {
      setError(t("Owner username must be at least 2 characters.", "Username Owner minimal 2 karakter."));
      return;
    }
    if (password.length < 8) {
      setError(t("Owner password must be at least 8 characters.", "Password Owner minimal 8 karakter."));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("Owner password confirmation does not match.", "Konfirmasi password Owner tidak cocok."));
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const resolvedPin = localAdminPin.trim() || externalAdminPin?.trim() || undefined;
      await onInitOwnerAccount({ username: cleanUser, password }, resolvedPin);
      setPassword("");
      setConfirmPassword("");
      setLocalAdminPin("");
      onNotify?.(
        t(
          `Owner account "${cleanUser}" created. You can now sign in from iPhone / Android after scanning the QR code.`,
          `Akun Owner "${cleanUser}" berhasil dibuat. Sekarang Anda bisa login dari iPhone / Android setelah scan QR.`,
        ),
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t("Failed to create Owner login account.", "Gagal membuat akun login Owner.");
      setError(msg);
      onNotify?.(msg);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      className={`rounded-xl border border-amber-500/40 bg-amber-950/20 ${compact ? "space-y-2 p-3" : "space-y-2.5 p-3.5"}`}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
        <div className="min-w-0 space-y-0.5">
          <div className="text-xs font-semibold text-amber-200">
            {t("Owner Login Not Set Up on VPS", "Akun Login Owner Belum Dibuat di VPS")}
          </div>
          <p className="text-[11px] leading-relaxed text-amber-100/80">
            {t(
              "Desktop uses a pairing token, while iPhone / Android requires an Owner username & password after scanning the QR. Create it once here:",
              "Desktop terhubung memakai token pairing, sedangkan iPhone / Android wajib login dengan username & password Owner setelah memindai QR. Buat sekali di sini:",
            )}
          </p>
        </div>
      </div>

      <div className={compact ? "space-y-2" : "grid gap-2 sm:grid-cols-2"}>
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder={t("Owner username (e.g. owner)", "Username Owner (mis. owner)")}
          aria-label={t("Owner username", "Username Owner")}
          className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
        />
        <PasswordInput
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t("Owner password (min. 8 chars)", "Password Owner (min. 8 karakter)")}
          aria-label={t("Owner password", "Password Owner")}
          className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
        />
        <PasswordInput
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder={t("Confirm Owner password", "Konfirmasi password Owner")}
          aria-label={t("Confirm Owner password", "Konfirmasi password Owner")}
          className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
        />
        {adminPinConfigured && !externalAdminPin?.trim() ? (
          <PasswordInput
            value={localAdminPin}
            onChange={(e) => setLocalAdminPin(e.target.value)}
            placeholder={t(
              "Admin PIN (optional if saved in profile)",
              "PIN Admin (opsional jika tersimpan di profil)",
            )}
            aria-label={t("Admin PIN", "PIN Admin")}
            className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
          />
        ) : null}
      </div>

      {error ? <p className="text-[11px] text-rose-300">{error}</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
          <ShieldCheck className="h-3 w-3 text-emerald-400" />
          {t("Stored salted-hashed on VPS only", "Disimpan ter-hash hanya di VPS")}
        </span>
        <button
          type="button"
          disabled={creating || !username.trim() || !password || !confirmPassword}
          onClick={() => void handleSubmit()}
          className="sapbot-linear-cta rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50"
        >
          {creating ? t("Creating...", "Membuat...") : t("Create Owner Account", "Buat Akun Owner")}
        </button>
      </div>
    </div>
  );
}
