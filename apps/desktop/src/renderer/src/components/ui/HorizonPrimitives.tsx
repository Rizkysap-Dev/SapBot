import type React from "react";
import { useRef } from "react";

export type K3StatusTone = "healthy" | "warning" | "danger" | "info" | "muted";

const STATUS_DOT_COLOR: Record<K3StatusTone, string> = {
  healthy: "bg-[#2CE58B]",
  warning: "bg-[#FF9829]",
  danger: "bg-[#F05252]",
  info: "bg-[#3B9EFF]",
  muted: "bg-[var(--k3-text-tertiary)]",
};

/** Compact 7px status dot aligned with Horizon Matte K3 semantics. */
export function K3StatusDot({
  tone = "muted",
  pulse = false,
  className = "",
}: {
  tone?: K3StatusTone;
  pulse?: boolean;
  className?: string;
}): React.JSX.Element {
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${STATUS_DOT_COLOR[tone]} ${
        pulse ? "animate-pulse" : ""
      } ${className}`}
    />
  );
}

const BAR_ACTIVE_COLOR: Record<K3StatusTone, string> = {
  healthy: "bg-[#2CE58B]",
  warning: "bg-[#FF9829]",
  danger: "bg-[#F05252]",
  info: "bg-[#3B9EFF]",
  muted: "bg-[var(--k3-text-secondary)]",
};

/** Equalizer segmented tick meter matching SapBot.pen K3 quota/budget bars. */
export function K3EqualizerBar({
  percent,
  totalTicks = 16,
  tone,
  heightClass = "h-2.5",
}: {
  percent: number;
  totalTicks?: number;
  tone?: K3StatusTone;
  heightClass?: string;
}): React.JSX.Element {
  const clamped = Math.max(0, Math.min(100, percent));
  const filledTicks = Math.round((clamped / 100) * totalTicks);
  const resolvedTone: K3StatusTone =
    tone ?? (clamped >= 90 ? "danger" : clamped >= 70 ? "warning" : "healthy");
  const activeBg = BAR_ACTIVE_COLOR[resolvedTone];

  return (
    <span className="inline-flex items-center gap-[2px]" aria-hidden="true">
      {Array.from({ length: totalTicks }, (_, idx) => (
        <span
          key={idx}
          className={`w-[3.5px] ${heightClass} rounded-[1px] ${
            idx < filledTicks ? activeBg : "bg-[var(--k3-border-subtle)]"
          }`}
        />
      ))}
    </span>
  );
}

/** Flat editorial hairline-divided KPI strip (zero stacked cards). */
export function K3MetricStrip({
  items,
  className = "",
}: {
  items: Array<{ label: string; value: React.ReactNode; mono?: boolean; tone?: K3StatusTone }>;
  className?: string;
}): React.JSX.Element {
  const valueToneClass: Record<K3StatusTone, string> = {
    healthy: "text-[var(--k3-status-safe)]",
    warning: "text-[var(--k3-status-warn)]",
    danger: "text-[var(--k3-status-danger)]",
    info: "text-[#3B9EFF]",
    muted: "text-[var(--k3-text-secondary)]",
  };

  return (
    <div
      className={`grid grid-cols-2 border-y border-[var(--k3-border-subtle)] sm:grid-cols-4 sm:divide-x sm:divide-[var(--k3-border-subtle)] ${className}`}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className="min-w-0 border-t border-[var(--k3-border-subtle)] px-3 py-3 first:border-t-0 [&:nth-child(2)]:border-t-0 sm:border-t-0 sm:px-4 sm:first:pl-0 sm:last:pr-0"
        >
          <div className="k3-eyebrow truncate">{item.label}</div>
          <div
            className={`mt-1 truncate text-[13px] font-semibold ${
              item.mono ? "font-mono tabular-nums" : ""
            } ${item.tone ? valueToneClass[item.tone] : "text-[var(--k3-text-primary)]"}`}
          >
            {item.value}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Crisp Linear-style segmented switcher backed by Horizon Matte K3 tokens. */
export function K3SegmentControl<T extends string>({
  value,
  onChange,
  options,
  fullWidth = false,
  className = "",
}: {
  value: T;
  onChange: (next: T) => void;
  options: Array<{ id: T; label: string; icon?: React.ReactNode }>;
  fullWidth?: boolean;
  className?: string;
}): React.JSX.Element {
  const hasExplicitDisplay = /\b(grid|flex|inline-flex|inline-grid|block)\b/.test(className);
  const expandFull = fullWidth || hasExplicitDisplay || /\bw-full\b/.test(className);
  const cleanedClassName = className.replace(/\binline-flex\b/g, "").trim();
  const containerDisplay = hasExplicitDisplay
    ? ""
    : expandFull
      ? "grid w-full grid-flow-col auto-cols-fr"
      : "inline-flex items-center";
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (options.length === 0) return;
    let nextIndex = idx;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (idx + 1) % options.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (idx - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = options.length - 1;
    } else {
      return;
    }
    const nextOption = options[nextIndex];
    if (!nextOption) return;
    event.preventDefault();
    onChange(nextOption.id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <div
      role="tablist"
      className={`${containerDisplay} gap-0.5 rounded-[10px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-0.5 ${cleanedClassName}`}
    >
      {options.map((opt, idx) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            onKeyDown={(event) => handleTabKeyDown(event, idx)}
            className={`inline-flex items-center justify-center gap-1.5 rounded-[7px] border px-3 py-1.5 text-center text-xs font-medium transition ${
              expandFull ? "w-full min-w-0" : ""
            } ${
              active
                ? "border-[var(--k3-border-strong)] bg-[var(--k3-bg-elevated)] font-semibold text-[var(--k3-text-primary)] shadow-xs"
                : "border-transparent text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
            }`}
          >
            {opt.icon}
            <span className={expandFull ? "truncate" : ""}>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
