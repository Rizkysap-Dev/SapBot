import { type BrandSvgShape, resolveBrandIconSpec } from "@sapbot/contracts";
import {
  BookOpen,
  Bot,
  Braces,
  Brain,
  Clock,
  Code2,
  Flame,
  Folder,
  Globe,
  Layers,
  PenTool,
  Plug,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import type React from "react";

const FALLBACK_RULES: readonly [readonly string[], typeof Plug][] = [
  [["filesystem", "folder"], Folder],
  [["memory", "thinking"], Brain],
  [["time"], Clock],
  [["firecrawl"], Flame],
  [["context7"], Braces],
  [["semgrep"], Code2],
  [["craft"], BookOpen],
  [["pencil", "pen.dev"], PenTool],
  [["paper", "composio"], Layers],
  [["proton"], ShieldCheck],
  [["fetch", "browserbase", "web", "http"], Globe],
  [["search", "exa", "tavily"], Search],
  [["ollama", "lmstudio", "local"], Bot],
  [["opencode", "acp", "cli"], Terminal],
  [["e2b", "apify"], Sparkles],
];

function resolveFallbackIcon(name: string, className: string, style?: React.CSSProperties) {
  const lower = name.trim().toLowerCase();
  const matched = FALLBACK_RULES.find(([kws]) => kws.some((kw) => lower.includes(kw)));
  const IconComp = matched?.[1] ?? Plug;
  return <IconComp style={style} className={className} />;
}

function renderShape(
  shape: BrandSvgShape,
  idx: number,
  useMono: boolean,
  defaultFill: string,
): React.JSX.Element {
  const fill = useMono ? "currentColor" : (shape.fill ?? defaultFill);
  const opacity = shape.opacity;
  switch (shape.tag) {
    case "path":
      return <path key={idx} d={shape.d} fill={fill} fillRule={shape.fillRule} opacity={opacity} />;
    case "circle":
      return <circle key={idx} cx={shape.cx} cy={shape.cy} r={shape.r} fill={fill} opacity={opacity} />;
    case "rect":
      return (
        <rect
          key={idx}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
          fill={fill}
          opacity={opacity}
        />
      );
    case "polygon":
      return <polygon key={idx} points={shape.points} fill={fill} opacity={opacity} />;
  }
}

const SIZE_MAP = {
  xs: { box: "h-5 w-5 rounded-md", glyph: "h-3 w-3" },
  sm: { box: "h-7 w-7 rounded-lg", glyph: "h-3.5 w-3.5" },
  md: { box: "h-9 w-9 rounded-xl", glyph: "h-4 w-4" },
} as const;

export interface BrandIconProps {
  name: string;
  size?: "xs" | "sm" | "md";
  variant?: "badge" | "glyph";
  /**
   * Hybrid rendering mode:
   * - `"color"` (default): authentic official brand colors (including multi-color Google/Gmail/Drive/Calendar/Slack/Figma/Mistral marks).
   * - `"mono"`: crisp monochrome `currentColor` fill for dense sidebars and compact pickers.
   */
  tone?: "color" | "mono";
  fallbackColor?: string;
  className?: string;
}

/** Renders the official self-hosted SVG brand mark from `@sapbot/contracts`, or a semantic Lucide icon fallback. */
export function BrandIcon({
  name,
  size = "sm",
  variant = "badge",
  tone = "color",
  fallbackColor = "#71717A",
  className,
}: BrandIconProps): React.JSX.Element {
  const spec = resolveBrandIconSpec(name);
  const dims = SIZE_MAP[size];
  const isMonoGlyph = tone === "mono" || Boolean(spec?.mono);

  const glyph = spec ? (
    <svg
      viewBox={spec.viewBox}
      className={`${dims.glyph} shrink-0 ${isMonoGlyph ? "text-[var(--k3-text-primary)]" : ""}`}
      aria-hidden="true"
    >
      <title>{spec.label}</title>
      {spec.shapes.map((shape, idx) =>
        renderShape(shape, idx, isMonoGlyph, isMonoGlyph ? "currentColor" : spec.color),
      )}
    </svg>
  ) : (
    resolveFallbackIcon(name, `${dims.glyph} shrink-0`, {
      color: tone === "mono" ? "currentColor" : fallbackColor,
    })
  );

  if (variant === "glyph") {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center ${className ?? ""}`}>{glyph}</span>
    );
  }

  const useNeutralBadge = tone === "mono" || Boolean(spec?.mono);
  const tintColor =
    spec && !useNeutralBadge ? spec.color : !spec && tone !== "mono" ? fallbackColor : undefined;

  return (
    <span
      style={
        tintColor
          ? {
              backgroundColor: spec?.multicolor ? "rgba(255,255,255,0.06)" : `${tintColor}1A`,
              borderColor: spec?.multicolor ? "rgba(255,255,255,0.14)" : `${tintColor}42`,
            }
          : undefined
      }
      className={`inline-flex shrink-0 items-center justify-center border ${dims.box} ${
        useNeutralBadge ? "sapbot-matte-inset" : ""
      } ${className ?? ""}`}
    >
      {glyph}
    </span>
  );
}
