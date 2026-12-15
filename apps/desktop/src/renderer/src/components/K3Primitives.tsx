import type React from "react";
import { useId } from "react";

export interface K3SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
  activeColor?: string;
  className?: string;
}

/**
 * Unified K3 toggle switch replacing inconsistent switch variants (K3 · 16).
 */
export function K3Switch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
  activeColor,
  className = "",
}: K3SwitchProps): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      style={checked && activeColor ? { backgroundColor: activeColor } : undefined}
      className={`sapbot-press relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
        checked
          ? activeColor
            ? "border-transparent"
            : "border-[var(--k3-status-safe)] bg-[var(--k3-status-safe)]"
          : "border-[var(--k3-border-strong)] bg-[var(--k3-bg-hover)] hover:border-[var(--k3-text-tertiary)]"
      } ${disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer"} ${className}`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full border border-black/15 bg-white shadow-sm transition-transform duration-150 ${
          checked ? "translate-x-[18px]" : "translate-x-[2px]"
        }`}
      />
    </button>
  );
}

export interface K3CheckboxProps {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  ariaLabel?: string;
  className?: string;
}

/**
 * Explicit K3 matte checkbox with label support (K3 · 16).
 */
export function K3Checkbox({
  checked,
  indeterminate = false,
  onChange,
  disabled = false,
  label,
  ariaLabel,
  className = "",
}: K3CheckboxProps): React.JSX.Element {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={`inline-flex items-center gap-2 select-none ${
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
      } ${className}`}
    >
      <input
        id={id}
        type="checkbox"
        aria-label={ariaLabel}
        disabled={disabled}
        checked={checked}
        ref={(el) => {
          if (el) el.indeterminate = indeterminate;
        }}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label ? <span className="text-xs text-[var(--k3-text-primary)]">{label}</span> : null}
    </label>
  );
}

export interface K3TooltipProps {
  content: string;
  shortcut?: string;
  side?: "top" | "bottom";
  children: React.ReactNode;
  className?: string;
}

/**
 * Compact K3 tooltip replacing native OS title attributes (K3 · 17).
 */
export function K3Tooltip({
  content,
  shortcut,
  side = "top",
  children,
  className = "",
}: K3TooltipProps): React.JSX.Element {
  return (
    <span className={`k3-tooltip-anchor relative inline-flex ${className}`}>
      {children}
      {content ? (
        <span
          role="tooltip"
          className={`k3-elevated k3-tooltip-bubble pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-[7px] px-2.5 py-1 text-[11px] font-medium text-[var(--k3-text-primary)] ${
            side === "top" ? "bottom-full mb-1.5" : "top-full mt-1.5"
          }`}
        >
          <span>{content}</span>
          {shortcut ? (
            <kbd className="rounded border border-[var(--k3-border-strong)] bg-[var(--k3-bg-sidebar)] px-1 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--k3-text-secondary)]">
              {shortcut}
            </kbd>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

export type K3BadgeVariant = "safe" | "warn" | "danger" | "live";

const BADGE_CLASS: Record<K3BadgeVariant, string> = {
  safe: "k3-badge-safe",
  warn: "k3-badge-warn",
  danger: "k3-badge-danger",
  live: "k3-badge-live",
};

/**
 * Semantic risk/status pill safe in both Dark & Light modes (K3 · 17).
 */
export function K3StatusBadge({
  variant,
  children,
  className = "",
}: {
  variant: K3BadgeVariant;
  children: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${BADGE_CLASS[variant]} ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * Calm K3 skeleton placeholder honoring prefers-reduced-motion (K3 · 17).
 */
export function K3Skeleton({ className = "h-3 w-28 rounded" }: { className?: string }): React.JSX.Element {
  return <span aria-hidden="true" className={`k3-skeleton block ${className}`} />;
}

export { isSubmitShortcut } from "../../../shared/form-shortcuts.js";
