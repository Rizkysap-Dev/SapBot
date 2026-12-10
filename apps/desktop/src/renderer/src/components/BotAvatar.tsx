import {
  type AvatarAccent,
  BOT_COLOR_PRESETS,
  BOT_SHAPES,
  type BotShape,
  isDarkBotHex,
} from "@sapbot/contracts";
import { Palette } from "lucide-react";

export const ACCENT_HEX: Record<AvatarAccent, string> = {
  rose: "#FF4D8D",
  sky: "#3B9EFF",
  emerald: "#2CE58B",
  amber: "#FF9829",
  violet: "#A67BFF",
  cyan: "#29E0D4",
};

/** Multi-shade preset variants per accent archetype. */
export const CHARACTER_COLOR_VARIANTS: Record<AvatarAccent, readonly string[]> = {
  rose: ["#FF4D8D", "#EC4899", "#FF5468", "#F8FAFC", "#262B3D"],
  sky: ["#3B9EFF", "#4B5BFF", "#60A5FA", "#1E3A8A", "#F8FAFC"],
  emerald: ["#2CE58B", "#10B981", "#A3E635", "#29E0D4", "#262B3D"],
  amber: ["#FF9829", "#FACC15", "#F59E0B", "#EAE6DF", "#161925"],
  violet: ["#A67BFF", "#8B5CF6", "#C4B5FD", "#4B5BFF", "#161925"],
  cyan: ["#29E0D4", "#22D3EE", "#3B9EFF", "#CBD5E1", "#262B3D"],
};

export function resolveAgentAccentColor(accent: AvatarAccent, chatColor?: string | null): string {
  return chatColor?.trim() || ACCENT_HEX[accent];
}

interface BotAvatarProps {
  accent: AvatarAccent;
  shape?: BotShape;
  color?: string | null;
  size?: number;
  running?: boolean;
  className?: string;
}

interface EyeLayout {
  lx: number;
  ly: number;
  lw: number;
  lh: number;
  rx: number;
  ry: number;
  rw: number;
  rh: number;
}

const DEFAULT_EYES: EyeLayout = {
  lx: 7.4,
  ly: 12.2,
  lw: 2.6,
  lh: 6.2,
  rx: 12.5,
  ry: 11.8,
  rw: 3.5,
  rh: 7.2,
};

const SHAPE_EYES: Partial<Record<BotShape, EyeLayout>> = {
  segitiga: { lx: 9.0, ly: 15.2, lw: 2.6, lh: 5.6, rx: 13.8, ry: 14.8, rw: 3.4, rh: 6.4 },
  kubah: { lx: 7.4, ly: 13.4, lw: 2.6, lh: 6.2, rx: 12.5, ry: 13.0, rw: 3.5, rh: 7.2 },
  kapsul: { lx: 7.4, ly: 12.6, lw: 2.6, lh: 5.4, rx: 12.5, ry: 12.2, rw: 3.5, rh: 6.2 },
  perisai: { lx: 7.4, ly: 11.6, lw: 2.6, lh: 6.2, rx: 12.5, ry: 11.2, rw: 3.5, rh: 7.2 },
  berlian: { lx: 9.2, ly: 12.6, lw: 2.5, lh: 5.4, rx: 13.8, ry: 12.2, rw: 3.3, rh: 6.2 },
  antena: { lx: 7.8, ly: 15.6, lw: 2.6, lh: 5.6, rx: 12.8, ry: 15.2, rw: 3.4, rh: 6.4 },
};

/**
 * Flat 2D Multi-Shape Bot Avatar (default: "bulat").
 * Renders 10 distinct silhouettes with left-offset 3/4 twin pill eyes and
 * automatic dark/light eye & rim contrast for white, near-black, blue, and vivid hues.
 */
export function BotAvatar({
  accent,
  shape = "bulat",
  color,
  size = 36,
  running = false,
  className = "",
}: BotAvatarProps) {
  const fill = resolveAgentAccentColor(accent, color);
  const darkFill = isDarkBotHex(fill);
  const eyeFill = darkFill ? "#F8FAFC" : "#0B0C10";
  const strokeColor = darkFill ? "var(--sapbot-dark-rim, #3A3C44)" : "var(--sapbot-light-rim, transparent)";
  const eyes = SHAPE_EYES[shape] ?? DEFAULT_EYES;

  return (
    <span
      style={{ width: size, height: size }}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-visible ${className}`}
    >
      <svg viewBox="0 0 32 32" fill="none" className="h-full w-full" aria-hidden="true">
        {shape === "bulat" && (
          <circle cx="16" cy="16" r="14.2" fill={fill} stroke={strokeColor} strokeWidth="1.15" />
        )}
        {shape === "squircle" && (
          <rect
            x="2.4"
            y="2.4"
            width="27.2"
            height="27.2"
            rx="7.6"
            fill={fill}
            stroke={strokeColor}
            strokeWidth="1.15"
          />
        )}
        {shape === "heksagon" && (
          <path
            d="M 16 1.5 L 28.5 8.7 L 28.5 23.3 L 16 30.5 L 3.5 23.3 L 3.5 8.7 Z"
            fill={fill}
            stroke={strokeColor}
            strokeWidth="1.15"
            strokeLinejoin="round"
          />
        )}
        {shape === "segitiga" && (
          <path
            d="M 16 2.5 C 20 2.5 23.2 5.6 26.2 11.6 L 29.8 21.6 C 32 27.2 28.4 30.5 22.4 30.5 L 9.6 30.5 C 3.6 30.5 0 27.2 2.2 21.6 L 5.8 11.6 C 8.8 5.6 12 2.5 16 2.5 Z"
            fill={fill}
            stroke={strokeColor}
            strokeWidth="1.15"
          />
        )}
        {shape === "awan" && (
          <path
            d="M 10 6.5 C 12.8 2.5 19.2 2.5 22 6.5 C 27.2 6.8 30.8 11.2 29.5 16.4 C 31.2 21.6 27.6 27.4 22.4 27.8 C 19.2 31 12.8 31 9.6 27.8 C 4.4 27.4 0.8 21.6 2.5 16.4 C 1.2 11.2 4.8 6.8 10 6.5 Z"
            fill={fill}
            stroke={strokeColor}
            strokeWidth="1.15"
          />
        )}
        {shape === "kubah" && (
          <path
            d="M 16 2.5 C 24.2 2.5 29.5 8.5 29.5 17.5 L 29.7 24.5 C 29.7 28.3 26.7 30 22.1 30 L 9.9 30 C 5.3 30 2.3 28.3 2.3 24.5 L 2.5 17.5 C 2.5 8.5 7.8 2.5 16 2.5 Z"
            fill={fill}
            stroke={strokeColor}
            strokeWidth="1.15"
          />
        )}
        {shape === "kapsul" && (
          <rect
            x="1.4"
            y="5.4"
            width="29.2"
            height="21.2"
            rx="10.6"
            fill={fill}
            stroke={strokeColor}
            strokeWidth="1.15"
          />
        )}
        {shape === "perisai" && (
          <path
            d="M 16 2 C 21.2 2 25.5 3.2 28.4 4.8 C 29.3 5.3 29.8 6.2 29.8 7.5 L 29.8 15.2 C 29.8 22.4 23.2 28.1 16 30.2 C 8.8 28.1 2.2 22.4 2.2 15.2 L 2.2 7.5 C 2.2 6.2 2.7 5.3 3.6 4.8 C 6.5 3.2 10.8 2 16 2 Z"
            fill={fill}
            stroke={strokeColor}
            strokeWidth="1.15"
          />
        )}
        {shape === "berlian" && (
          <path
            d="M 16 1.5 C 17.5 1.5 19 2.1 20.2 3.3 L 28.7 11.8 C 31.1 14.2 31.1 17.8 28.7 20.2 L 20.2 28.7 C 17.8 31.1 14.2 31.1 11.8 28.7 L 3.3 20.2 C 0.9 17.8 0.9 14.2 3.3 11.8 L 11.8 3.3 C 13 2.1 14.5 1.5 16 1.5 Z"
            fill={fill}
            stroke={strokeColor}
            strokeWidth="1.15"
          />
        )}
        {shape === "antena" && (
          <g>
            <circle cx="16" cy="4" r="2.8" fill={fill} stroke={strokeColor} strokeWidth="1" />
            <rect x="14.7" y="5.8" width="2.6" height="3.6" fill={fill} />
            <rect
              x="2.6"
              y="8.6"
              width="26.8"
              height="21.4"
              rx="8"
              fill={fill}
              stroke={strokeColor}
              strokeWidth="1.15"
            />
          </g>
        )}

        <rect
          x={eyes.lx}
          y={eyes.ly}
          width={eyes.lw}
          height={eyes.lh}
          rx="1.3"
          fill={eyeFill}
          className="sapbot-eye"
        />
        <rect
          x={eyes.rx}
          y={eyes.ry}
          width={eyes.rw}
          height={eyes.rh}
          rx="1.7"
          fill={eyeFill}
          className="sapbot-eye"
        />
      </svg>

      {running && (
        <span className="absolute -right-0.5 -bottom-0.5 flex h-2.5 w-2.5 items-center justify-center">
          <span className="sapbot-live-ring absolute inset-0 rounded-full bg-[#2CE58B]" />
          <span className="relative h-2.5 w-2.5 rounded-full border-2 border-[var(--sapbot-frame,#0E0F12)] bg-[#2CE58B]" />
        </span>
      )}
    </span>
  );
}

interface BotShapeAndColorPickerProps {
  shape: BotShape;
  color: string;
  onChangeShape: (shape: BotShape) => void;
  onChangeColor: (hex: string) => void;
  language?: string;
  compact?: boolean;
}

/**
 * Unified customizer showing all 10 shapes (Bulat marked as Default) and
 * the 21-color palette (White, Near-Black, Blue spectrum, and Vivid hues + Custom HEX).
 */
export function BotShapeAndColorPicker({
  shape,
  color,
  onChangeShape,
  onChangeColor,
  language = "id",
  compact = false,
}: BotShapeAndColorPickerProps) {
  const isId = language === "id";
  const normalizedColor = color.trim().toLowerCase();

  const activeShapeMeta = BOT_SHAPES.find((s) => s.id === shape) ?? BOT_SHAPES[0];

  return (
    <div className={compact ? "space-y-2.5" : "space-y-3"}>
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="truncate text-[11px] font-semibold text-[var(--k3-text-secondary)]">
            {isId ? "Bentuk Bot" : "Bot Shape"}
          </span>
          <span className="sapbot-active-chip shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[10px]">
            {isId ? activeShapeMeta?.labelId : activeShapeMeta?.label}
            {activeShapeMeta?.isDefault ? " · Default" : ""}
          </span>
        </div>
        <div className={`grid gap-1.5 ${compact ? "grid-cols-5" : "grid-cols-5 sm:grid-cols-10"}`}>
          {BOT_SHAPES.map((item) => {
            const active = shape === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeShape(item.id)}
                aria-label={`${isId ? item.labelId : item.label}${item.isDefault ? " (Default)" : ""}`}
                title={`${isId ? item.labelId : item.label}${item.isDefault ? " (Default)" : ""}`}
                className={`sapbot-press flex flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 ${
                  active
                    ? "sapbot-active-chip"
                    : "k3-surface text-[var(--k3-text-muted)] hover:border-[var(--k3-border-strong)] hover:text-[var(--k3-text-primary)]"
                }`}
              >
                <BotAvatar accent="sky" shape={item.id} color={color} size={compact ? 22 : 24} />
                {!compact && (
                  <span className="max-w-full truncate text-[9.5px] font-medium leading-none">
                    {isId ? item.labelId : item.label}
                    {item.isDefault ? "*" : ""}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="truncate text-[11px] font-semibold text-[var(--k3-text-secondary)]">
            {isId ? "Varian Warna Bot" : "Bot Color Variants"}
          </span>
          <label className="k3-cta-secondary inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-0.5 font-mono text-[10px]">
            <Palette className="h-3 w-3 text-[var(--k3-text-secondary)]" />
            <span>{color.toUpperCase()}</span>
            <input
              type="color"
              aria-label={isId ? "Pilih warna kustom" : "Pick custom color"}
              value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : "#2CE58B"}
              onChange={(e) => onChangeColor(e.target.value.toUpperCase())}
              className="sr-only"
            />
          </label>
        </div>
        <div className={compact ? "grid grid-cols-7 gap-1" : "flex flex-wrap items-center gap-1.5"}>
          {BOT_COLOR_PRESETS.map((preset) => {
            const active = normalizedColor === preset.hex.toLowerCase();
            return (
              <button
                key={preset.hex}
                type="button"
                onClick={() => onChangeColor(preset.hex)}
                aria-label={`${isId ? preset.nameId : preset.name} (${preset.hex})`}
                title={`${isId ? preset.nameId : preset.name} (${preset.hex})`}
                className={`sapbot-press inline-flex items-center justify-center rounded-lg border ${
                  compact ? "h-7 w-full" : "gap-1.5 px-2 py-1 text-[10.5px]"
                } ${
                  active
                    ? "sapbot-active-chip font-semibold"
                    : "k3-surface text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)]"
                }`}
              >
                <BotAvatar accent="sky" shape={shape} color={preset.hex} size={compact ? 16 : 15} />
                {!compact && <span>{isId ? preset.nameId : preset.name}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface ChannelLogoProps {
  channelId: string;
  channelName: string;
  active?: boolean;
  size?: number;
  memberColors?: readonly string[];
}

const CHANNEL_QUARTETS: ReadonlyArray<readonly [string, string, string, string]> = [
  ["#FF4D8D", "#F8FAFC", "#3B9EFF", "#FF9829"],
  ["#2CE58B", "#F8FAFC", "#29E0D4", "#3B9EFF"],
  ["#A67BFF", "#FF4D8D", "#F8FAFC", "#4B5BFF"],
  ["#FF9829", "#2CE58B", "#262B3D", "#3B9EFF"],
  ["#29E0D4", "#A67BFF", "#F8FAFC", "#FF4D8D"],
  ["#3B9EFF", "#FF9829", "#2CE58B", "#F8FAFC"],
];

/**
 * 2x2 Mini Bot Cluster icon for shared channels (never renders '#').
 */
export function ChannelLogo({
  channelId,
  channelName,
  active = false,
  size = 28,
  memberColors,
}: ChannelLogoProps) {
  const seed = `${channelId}:${channelName}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const fallbackQuartet: readonly [string, string, string, string] = CHANNEL_QUARTETS[
    hash % CHANNEL_QUARTETS.length
  ] ?? ["#FF4D8D", "#F8FAFC", "#3B9EFF", "#FF9829"];
  const colors: [string, string, string, string] = [
    memberColors?.[0] || fallbackQuartet[0],
    memberColors?.[1] || fallbackQuartet[1],
    memberColors?.[2] || fallbackQuartet[2],
    memberColors?.[3] || fallbackQuartet[3],
  ];

  const miniPos: ReadonlyArray<{ cx: number; cy: number; c: string }> = [
    { cx: 8, cy: 8, c: colors[0] },
    { cx: 24, cy: 8, c: colors[1] },
    { cx: 8, cy: 24, c: colors[2] },
    { cx: 24, cy: 24, c: colors[3] },
  ];

  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center rounded-xl transition ${
        active ? "ring-1 ring-zinc-400" : ""
      }`}
    >
      <svg viewBox="0 0 32 32" fill="none" className="h-full w-full" aria-hidden="true">
        {miniPos.map((dot, idx) => {
          const dark = isDarkBotHex(dot.c);
          const eye = dark ? "#F8FAFC" : "#0B0C10";
          return (
            <g key={`${dot.cx}-${dot.cy}-${idx}`}>
              <circle
                cx={dot.cx}
                cy={dot.cy}
                r="6.6"
                fill={dot.c}
                stroke={dark ? "var(--sapbot-dark-rim, #3A3C44)" : "var(--sapbot-light-rim, transparent)"}
                strokeWidth="0.9"
              />
              <rect x={dot.cx - 3.2} y={dot.cy - 1.6} width="1.4" height="3.2" rx="0.7" fill={eye} />
              <rect x={dot.cx - 0.8} y={dot.cy - 1.8} width="1.8" height="3.6" rx="0.9" fill={eye} />
            </g>
          );
        })}
      </svg>
    </span>
  );
}
