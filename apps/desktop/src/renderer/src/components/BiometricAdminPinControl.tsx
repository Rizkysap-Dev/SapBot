import { Fingerprint, KeyRound, Lock, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BiometricAdminPinStatus } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n.js";
import { PasswordInput } from "./PasswordInput.js";

export interface BiometricAdminPinControlProps {
  /** "local" for Local Mac or profile ID for Remote VPS. */
  targetId?: string;
  /** Short lowercase reason displayed by the macOS Touch ID sheet. */
  reason: string;
  /** Re-arms single-shot auto-prompt when a new modal/request opens. */
  triggerKey?: string;
  /** Trigger Touch ID automatically once when opening if enrolled & stored. */
  autoPromptTouchId?: boolean;
  /** Disable interactions while a parent request is in flight. */
  disabled?: boolean;
  /** Invoked when local OS auth verifies and releases the decrypted Admin PIN. */
  onUnlocked: (pin: string) => void;
  /** Notifies parent when OS biometric capability & stored state load/change. */
  onStatusLoaded?: (status: BiometricAdminPinStatus) => void;
  /** Custom button label override for Mac password fallback toggle. */
  className?: string;
}

/**
 * Reusable macOS Touch ID + Mac login password prompt control for unlocking
 * a Keychain-encrypted SapBot Admin PIN (without ever nesting <form> tags).
 */
export function BiometricAdminPinControl({
  targetId,
  reason,
  triggerKey,
  autoPromptTouchId = false,
  disabled = false,
  onUnlocked,
  onStatusLoaded,
  className = "",
}: BiometricAdminPinControlProps) {
  const { t } = useI18n();
  const [status, setStatus] = useState<BiometricAdminPinStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [showMacPasswordInput, setShowMacPasswordInput] = useState(false);
  const [macPassword, setMacPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const autoPromptedKeyRef = useRef<string | null>(null);
  const macPassRef = useRef<HTMLInputElement | null>(null);
  const onUnlockedRef = useRef(onUnlocked);
  onUnlockedRef.current = onUnlocked;
  const onStatusLoadedRef = useRef(onStatusLoaded);
  onStatusLoadedRef.current = onStatusLoaded;

  const triggerTouchId = useCallback(async () => {
    const unlockFn = window.sapbot.unlockAdminPinBiometric;
    if (!unlockFn || busy || disabled) return;
    setBusy(true);
    setError(null);
    try {
      const res = await unlockFn({
        targetId,
        method: "touchid",
        reason,
      });
      if (res.ok) {
        if (targetId && targetId !== "local") {
          void window.sapbot.remote?.unlockAdminSession?.(res.pin).catch(() => {});
        }
        onUnlockedRef.current(res.pin);
      } else {
        setError(res.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Touch ID failed.", "Touch ID gagal."));
    } finally {
      setBusy(false);
    }
  }, [targetId, reason, busy, disabled, t]);

  useEffect(() => {
    let active = true;
    setError(null);
    setMacPassword("");
    setShowMacPasswordInput(false);
    const getStatus = window.sapbot.getAdminPinBiometricStatus;
    if (!getStatus) {
      setStatus(null);
      return;
    }
    void getStatus(targetId)
      .then((res) => {
        if (!active || !res) return;
        setStatus(res);
        onStatusLoadedRef.current?.(res);
        const promptKey = `${targetId ?? "active"}:${triggerKey ?? ""}`;
        if (
          autoPromptTouchId &&
          !disabled &&
          res.supported &&
          res.hasStoredPin &&
          res.touchIdAvailable &&
          autoPromptedKeyRef.current !== promptKey
        ) {
          autoPromptedKeyRef.current = promptKey;
          setBusy(true);
          void window.sapbot
            .unlockAdminPinBiometric?.({
              targetId,
              method: "touchid",
              reason,
            })
            .then((unlockRes) => {
              if (!active || !unlockRes) return;
              if (unlockRes.ok) {
                if (targetId && targetId !== "local") {
                  void window.sapbot.remote?.unlockAdminSession?.(unlockRes.pin).catch(() => {});
                }
                onUnlockedRef.current(unlockRes.pin);
              } else {
                setError(
                  t(
                    "Touch ID canceled or failed. Try again, use your Mac password, or enter the Admin PIN below.",
                    "Touch ID dibatalkan atau gagal. Coba lagi, gunakan Password Mac, atau isi Admin PIN di bawah.",
                  ),
                );
              }
            })
            .catch(() => {
              if (active) {
                setError(t("Touch ID failed. Enter Admin PIN manually below.", "Touch ID gagal."));
              }
            })
            .finally(() => {
              if (active) setBusy(false);
            });
        }
      })
      .catch(() => {
        if (active) setStatus(null);
      });
    return () => {
      active = false;
    };
  }, [targetId, triggerKey, autoPromptTouchId, disabled, reason, t]);

  const handleMacPasswordSubmit = async () => {
    const unlockFn = window.sapbot.unlockAdminPinBiometric;
    if (!unlockFn || busy || disabled) return;
    if (!macPassword) {
      setError(t("Enter your Mac login password.", "Masukkan Password Login Mac Anda."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await unlockFn({
        targetId,
        method: "mac-password",
        macPassword,
      });
      if (res.ok) {
        setMacPassword("");
        setShowMacPasswordInput(false);
        if (targetId && targetId !== "local") {
          void window.sapbot.remote?.unlockAdminSession?.(res.pin).catch(() => {});
        }
        onUnlockedRef.current(res.pin);
      } else {
        setError(res.error);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("Mac password verification failed.", "Verifikasi Password Mac gagal."),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!status?.supported || !status.hasStoredPin) {
    return null;
  }

  return (
    <div
      className={`rounded-xl border border-[#5E6AD2]/35 bg-[#5E6AD2]/10 p-3 text-xs space-y-2 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium text-[var(--k3-text-primary)]">
          {status.touchIdAvailable ? (
            <Fingerprint className="h-4 w-4 text-[#8E9BFF]" />
          ) : (
            <Lock className="h-4 w-4 text-[#8E9BFF]" />
          )}
          <span>
            {status.touchIdAvailable
              ? t("Unlock Admin PIN with Touch ID", "Buka PIN Admin dengan Touch ID")
              : t("Unlock Admin PIN with Mac Password", "Buka PIN Admin dengan Password Mac")}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {status.touchIdAvailable ? (
            <button
              type="button"
              disabled={busy || disabled}
              onClick={() => void triggerTouchId()}
              className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50"
            >
              <Fingerprint className="h-3.5 w-3.5" />
              <span>{busy ? t("Verifying...", "Memverifikasi...") : t("Touch ID", "Pakai Touch ID")}</span>
            </button>
          ) : null}

          {status.macPasswordAvailable ? (
            <button
              type="button"
              disabled={busy || disabled}
              onClick={() => {
                setError(null);
                setShowMacPasswordInput((prev) => {
                  const next = !prev;
                  if (next) {
                    window.requestAnimationFrame(() => macPassRef.current?.focus());
                  }
                  return next;
                });
              }}
              className={
                status.touchIdAvailable
                  ? "k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px]"
                  : "sapbot-linear-cta inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
              }
            >
              <KeyRound className="h-3 w-3" />
              <span>{t("Mac Password", "Password Mac")}</span>
            </button>
          ) : null}
        </div>
      </div>

      {showMacPasswordInput ? (
        <div className="flex items-center gap-2 pt-0.5">
          <PasswordInput
            ref={macPassRef}
            wrapperClassName="flex-1"
            value={macPassword}
            onChange={(e) => {
              setMacPassword(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                void handleMacPasswordSubmit();
              }
            }}
            aria-label={t("Mac login password", "Password login Mac")}
            placeholder={t("Enter macOS login password...", "Masukkan Password Login Mac...")}
            disabled={busy || disabled}
            className="k3-input w-full px-2.5 py-1.5 text-xs"
          />
          <button
            type="button"
            disabled={busy || disabled || !macPassword}
            onClick={() => void handleMacPasswordSubmit()}
            className="k3-cta-primary shrink-0 px-3 py-1.5 text-[11px] disabled:opacity-50"
          >
            {busy ? t("Checking...", "Memeriksa...") : t("Unlock", "Buka")}
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start gap-1.5 text-[11px] text-[#FF9829]">
          <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
}
