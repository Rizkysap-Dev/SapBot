import { Eye, EyeOff } from "lucide-react";
import type React from "react";
import { forwardRef, useState } from "react";
import { useI18n } from "../i18n";

export interface PasswordInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  wrapperClassName?: string;
  /** Set false to temporarily show plain text (e.g. `vault:` references) without unmounting the input. */
  masked?: boolean;
}

/** Accessible password/secret input with show/hide eye toggle button. */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput(
  { className = "", wrapperClassName = "", masked = true, disabled, ...rest },
  ref,
) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  return (
    <div className={`relative flex items-center ${wrapperClassName}`}>
      <input
        {...rest}
        ref={ref}
        disabled={disabled}
        type={!masked || visible ? "text" : "password"}
        className={`${className} ${masked ? "pr-9" : ""}`}
      />
      {masked && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setVisible((prev) => !prev)}
          aria-label={visible ? t("Hide secret", "Sembunyikan sandi") : t("Show secret", "Lihat sandi")}
          title={visible ? t("Hide", "Sembunyikan") : t("Show", "Lihat")}
          tabIndex={-1}
          className="absolute right-2 inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--k3-text-tertiary)] transition hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      )}
    </div>
  );
});
