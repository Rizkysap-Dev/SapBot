import { BarChart3, Check, Code2, Copy, Maximize2, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatChartValue, type NormalizedChartSpec, parseChartSpec } from "../../../shared/chart-spec.js";
import { useI18n } from "../i18n.js";
import { useActiveIsLight, useIsMarkdownBlockStreaming } from "./MarkdownCodeBlock.js";
import { MotionDialog } from "./MotionPrimitives.js";

function truncateAxisLabel(label: string, maxLen = 14): string {
  return label.length > maxLen ? `${label.slice(0, maxLen - 1)}…` : label;
}

function buildLinearYTicks(minValue: number, maxValue: number): number[] {
  const low = Math.min(0, minValue);
  const high = Math.max(0, maxValue);
  const span = high - low || 1;
  return [low, low + span * 0.25, low + span * 0.5, low + span * 0.75, high];
}

function describeArcSector(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const fullCircle = endAngle - startAngle >= Math.PI * 2 - 0.0001;
  const clampedEnd = fullCircle ? startAngle + Math.PI * 1.9999 : endAngle;
  const largeArc = clampedEnd - startAngle > Math.PI ? 1 : 0;
  const x0 = cx + outerR * Math.cos(startAngle);
  const y0 = cy + outerR * Math.sin(startAngle);
  const x1 = cx + outerR * Math.cos(clampedEnd);
  const y1 = cy + outerR * Math.sin(clampedEnd);

  if (innerR <= 0) {
    return `M ${cx} ${cy} L ${x0} ${y0} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x1} ${y1} Z`;
  }
  const ix1 = cx + innerR * Math.cos(clampedEnd);
  const iy1 = cy + innerR * Math.sin(clampedEnd);
  const ix0 = cx + innerR * Math.cos(startAngle);
  const iy0 = cy + innerR * Math.sin(startAngle);
  return `M ${x0} ${y0} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x1} ${y1} L ${ix1} ${iy1} A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix0} ${iy0} Z`;
}

function InteractiveSvgChart({
  spec,
  isLight,
  expanded = false,
}: {
  spec: NormalizedChartSpec;
  isLight: boolean;
  expanded?: boolean;
}) {
  const gradId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const axisColor = isLight ? "#64748b" : "#94a3b8";
  const gridColor = isLight ? "rgba(15, 23, 42, 0.09)" : "rgba(148, 163, 184, 0.14)";
  const bgStroke = isLight ? "#ffffff" : "var(--k3-bg-surface)";

  if (spec.type === "pie" || spec.type === "donut") {
    const primary = spec.series[0];
    const values = primary?.values.map((v) => Math.max(0, v)) ?? [];
    const total = values.reduce((acc, v) => acc + v, 0);
    const size = expanded ? 320 : 250;
    const cx = size / 2;
    const cy = size / 2;
    const outerR = expanded ? 132 : 104;
    const innerR = spec.type === "donut" ? outerR * 0.56 : 0;

    let angle = -Math.PI / 2;
    const slices = spec.labels.map((label, idx) => {
      const val = values[idx] ?? 0;
      const pct = total > 0 ? val / total : 0;
      const sweep = pct * Math.PI * 2;
      const start = angle;
      const end = angle + sweep;
      angle = end;
      return {
        idx,
        label,
        val,
        pct,
        color: spec.pointColors[idx] ?? spec.series[0]?.color ?? "#10b981",
        path: sweep > 0 ? describeArcSector(cx, cy, outerR, innerR, start, end) : "",
      };
    });

    const activeSlice = hoveredIdx !== null ? slices[hoveredIdx] : null;

    return (
      <div className="flex flex-col items-center gap-5 md:flex-row md:items-center">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={spec.title || `${spec.type} chart`}
          className="h-auto w-[220px] shrink-0 md:w-[250px]"
        >
          {slices.map((slice) =>
            slice.path ? (
              <path
                key={`${slice.label}-${slice.idx}`}
                d={slice.path}
                fill={slice.color}
                stroke={bgStroke}
                strokeWidth={2}
                opacity={hoveredIdx === null || hoveredIdx === slice.idx ? 1 : 0.45}
                onPointerEnter={() => setHoveredIdx(slice.idx)}
                onPointerLeave={() => setHoveredIdx(null)}
                className="cursor-pointer transition-opacity duration-150"
              />
            ) : null,
          )}
          {spec.type === "donut" && (
            <g textAnchor="middle">
              <text x={cx} y={cy - 4} fill={axisColor} fontSize={11} fontWeight={500}>
                {activeSlice ? truncateAxisLabel(activeSlice.label, 16) : "Total"}
              </text>
              <text x={cx} y={cy + 16} fill={isLight ? "#0f172a" : "#f1f5f9"} fontSize={16} fontWeight={700}>
                {formatChartValue(activeSlice ? activeSlice.val : total, spec.unit)}
              </text>
            </g>
          )}
        </svg>

        <div className="grid w-full flex-1 gap-1.5">
          {slices.map((slice) => (
            <button
              key={`legend-${slice.label}-${slice.idx}`}
              type="button"
              onMouseEnter={() => setHoveredIdx(slice.idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(slice.idx)}
              onBlur={() => setHoveredIdx(null)}
              className={`flex items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                hoveredIdx === slice.idx ? "bg-[var(--k3-bg-elevated)]" : "k3-row-hover"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 font-medium text-[var(--k3-text-primary)]">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: slice.color }} />
                <span className="truncate">{slice.label}</span>
              </span>
              <span className="shrink-0 font-mono text-[11px] text-[var(--k3-text-tertiary)]">
                {`${formatChartValue(slice.val, spec.unit)} (${(slice.pct * 100).toFixed(1)}%)`}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  // Cartesian charts: bar, line, area
  const width = 680;
  const height = expanded ? 380 : 270;
  const margin = { top: 18, right: 20, bottom: 42, left: 60 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  const allValues = spec.series.flatMap((s) => s.values);
  const rawMin = Math.min(0, ...allValues);
  const rawMax = Math.max(0, ...allValues);
  const span = rawMax - rawMin || 1;
  const yTicks = buildLinearYTicks(rawMin, rawMax);
  const yToPx = (val: number) => margin.top + plotH - ((val - rawMin) / span) * plotH;
  const zeroY = yToPx(0);
  const count = Math.max(1, spec.labels.length);
  const slotW = plotW / count;
  const singleSeries = spec.series.length === 1;

  const activeLabel = hoveredIdx !== null ? spec.labels[hoveredIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          {!singleSeries &&
            spec.series.map((s) => (
              <span
                key={s.name}
                className="inline-flex items-center gap-1.5 font-medium text-[var(--k3-text-secondary)]"
              >
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
                {s.name}
              </span>
            ))}
        </div>
        <span className="min-h-[16px] font-mono text-[11px] text-[var(--k3-text-tertiary)]">
          {hoveredIdx !== null && activeLabel
            ? `${activeLabel}: ${spec.series
                .map((s) =>
                  singleSeries
                    ? formatChartValue(s.values[hoveredIdx] ?? 0, spec.unit)
                    : `${s.name} ${formatChartValue(s.values[hoveredIdx] ?? 0, spec.unit)}`,
                )
                .join(" · ")}`
            : spec.subtitle || ""}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={spec.title || `${spec.type} chart`}
        className="h-auto w-full"
      >
        <defs>
          {spec.series.map((s, sIdx) => (
            <linearGradient key={`grad-${sIdx}`} id={`${gradId}-${sIdx}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.34} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0.03} />
            </linearGradient>
          ))}
        </defs>

        {yTicks.map((tick, idx) => {
          const y = yToPx(tick);
          return (
            <g key={`ytick-${idx}`}>
              <line
                x1={margin.left}
                x2={width - margin.right}
                y1={y}
                y2={y}
                stroke={gridColor}
                strokeDasharray={tick === 0 ? undefined : "3 3"}
              />
              <text x={margin.left - 8} y={y + 4} textAnchor="end" fill={axisColor} fontSize={10.5}>
                {formatChartValue(tick)}
              </text>
            </g>
          );
        })}

        {spec.type === "bar" &&
          spec.labels.map((label, idx) => {
            const innerW = slotW * 0.68;
            const seriesW = innerW / spec.series.length;
            const slotStart = margin.left + idx * slotW + (slotW - innerW) / 2;
            const isActive = hoveredIdx === idx;
            return (
              <g
                key={`bar-${label}-${idx}`}
                onPointerEnter={() => setHoveredIdx(idx)}
                onPointerLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={margin.left + idx * slotW}
                  y={margin.top}
                  width={Math.max(1, slotW)}
                  height={plotH}
                  fill="transparent"
                />
                {spec.series.map((s, sIdx) => {
                  const val = s.values[idx] ?? 0;
                  const valY = yToPx(val);
                  const barTop = Math.min(valY, zeroY);
                  const barHeight = Math.max(2, Math.abs(zeroY - valY));
                  const barColor = singleSeries ? (spec.pointColors[idx] ?? s.color) : s.color;
                  return (
                    <rect
                      key={`bar-${idx}-${sIdx}`}
                      x={slotStart + sIdx * seriesW + 1}
                      y={barTop}
                      width={Math.max(4, seriesW - 2)}
                      height={barHeight}
                      rx={4}
                      fill={barColor}
                      opacity={hoveredIdx === null || isActive ? 0.94 : 0.45}
                    />
                  );
                })}
              </g>
            );
          })}

        {(spec.type === "line" || spec.type === "area") &&
          spec.series.map((s, sIdx) => {
            const points = s.values.map((val, idx) => {
              const x = count === 1 ? margin.left + plotW / 2 : margin.left + idx * slotW + slotW / 2;
              const y = yToPx(val);
              return { x, y, val, idx };
            });
            const polyline = points.map((p) => `${p.x},${p.y}`).join(" ");
            const firstPt = points[0];
            const lastPt = points[points.length - 1];
            const areaPath =
              firstPt && lastPt
                ? `M ${firstPt.x} ${zeroY} ${points.map((p) => `L ${p.x} ${p.y}`).join(" ")} L ${lastPt.x} ${zeroY} Z`
                : "";
            return (
              <g key={`line-${s.name}-${sIdx}`}>
                {spec.type === "area" && areaPath && <path d={areaPath} fill={`url(#${gradId}-${sIdx})`} />}
                <polyline
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polyline}
                />
                {points.map((pt) => {
                  const isActive = hoveredIdx === pt.idx;
                  return (
                    <circle
                      key={`pt-${sIdx}-${pt.idx}`}
                      cx={pt.x}
                      cy={pt.y}
                      r={isActive ? 5.5 : 3.5}
                      fill={s.color}
                      stroke={bgStroke}
                      strokeWidth={1.5}
                      onPointerEnter={() => setHoveredIdx(pt.idx)}
                      onPointerLeave={() => setHoveredIdx(null)}
                      className="cursor-pointer"
                    />
                  );
                })}
              </g>
            );
          })}

        {spec.labels.map((label, idx) => {
          const skipStep = spec.labels.length > 12 ? Math.ceil(spec.labels.length / 8) : 1;
          if (idx % skipStep !== 0 && idx !== spec.labels.length - 1) return null;
          const x = count === 1 ? margin.left + plotW / 2 : margin.left + idx * slotW + slotW / 2;
          return (
            <text
              key={`xlabel-${label}-${idx}`}
              x={x}
              y={height - 14}
              textAnchor="middle"
              fill={hoveredIdx === idx ? (isLight ? "#0f172a" : "#f8fafc") : axisColor}
              fontSize={10.5}
              fontWeight={hoveredIdx === idx ? 700 : 400}
            >
              {truncateAxisLabel(label, spec.labels.length > 8 ? 10 : 14)}
            </text>
          );
        })}
      </svg>

      {spec.labels.length <= 16 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {spec.labels.map((label, idx) => (
            <button
              key={`chip-${label}-${idx}`}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
              className={`rounded-md border px-2 py-0.5 text-[10.5px] transition ${
                hoveredIdx === idx
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                  : "k3-row-hover border-[color:var(--k3-border-subtle)] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
              }`}
            >
              {truncateAxisLabel(label, 16)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Renders interactive vector charts for ```` ```chart ```` fenced JSON specs
 * without heavyweight external dependencies, deferring visual parsing while streaming.
 */
export function MarkdownChartBlock({ code }: { code: string }) {
  const { t } = useI18n();
  const isLight = useActiveIsLight();
  const isBlockStreaming = useIsMarkdownBlockStreaming();
  const [showSource, setShowSource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const parsed = useMemo(() => {
    if (isBlockStreaming) return null;
    return parseChartSpec(code);
  }, [code, isBlockStreaming]);

  const spec = parsed?.ok ? parsed.spec : null;
  const parseError = parsed && !parsed.ok ? parsed.error : null;

  return (
    <div className="k3-surface overflow-hidden rounded-xl">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-1.5 text-[11px]">
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 font-mono font-medium uppercase tracking-wide text-[var(--k3-text-secondary)]">
          <BarChart3 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="truncate">{spec?.title ? spec.title : `chart · ${spec?.type ?? "spec"}`}</span>
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {spec && !showSource && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="k3-row-hover inline-flex items-center gap-1 rounded px-2 py-0.5 text-[var(--k3-text-secondary)]"
            >
              <Maximize2 className="h-3 w-3" />
              {t("Expand", "Perluas")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            className="k3-row-hover inline-flex items-center gap-1 rounded px-2 py-0.5 text-[var(--k3-text-secondary)]"
          >
            <Code2 className="h-3 w-3" />
            {showSource || parseError ? t("Chart", "Grafik") : t("Source", "Sumber")}
          </button>
          <button
            type="button"
            onClick={() => {
              void (async () => {
                try {
                  await navigator.clipboard.writeText(code);
                  setCopied(true);
                  if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                  copyTimerRef.current = setTimeout(() => setCopied(false), 1400);
                } catch {
                  // Ignore clipboard write failure.
                }
              })();
            }}
            className="k3-row-hover inline-flex items-center gap-1 rounded px-2 py-0.5 text-[var(--k3-text-secondary)]"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            {copied ? t("Copied", "Tersalin") : t("Copy", "Salin")}
          </button>
        </div>
      </div>

      {showSource || parseError || isBlockStreaming || !spec ? (
        <div className="p-3">
          {parseError && (
            <div className="mb-2 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200">
              {t(`Showing chart source (${parseError})`, `Menampilkan sumber grafik (${parseError})`)}
            </div>
          )}
          {!parseError && isBlockStreaming && (
            <div className="k3-elevated mb-2 rounded px-2.5 py-1 text-[11px] text-[var(--k3-text-secondary)]">
              {t("Streaming chart data...", "Mengalirkan data grafik...")}
            </div>
          )}
          <pre className="m-0 overflow-x-auto bg-transparent p-0 font-mono text-[12px] text-[var(--k3-text-primary)]">
            <code>{code}</code>
          </pre>
        </div>
      ) : (
        <div className="sapbot-matte-inset p-3.5">
          <InteractiveSvgChart spec={spec} isLight={isLight} />
        </div>
      )}

      <MotionDialog
        open={Boolean(expanded && spec)}
        onClose={() => setExpanded(false)}
        panelClassName="flex max-h-[86vh] w-full max-w-5xl flex-col"
        ariaLabel={spec?.title || t("CHART VIEWER", "PENAMPIL GRAFIK")}
      >
        {spec ? (
          <div className="flex w-full flex-col">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-[var(--k3-text-primary)]">
                {spec.title || t("CHART VIEWER", "PENAMPIL GRAFIK")}
              </span>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label={t("Close chart viewer", "Tutup penampil grafik")}
                className="k3-cta-secondary inline-flex h-8 w-8 items-center justify-center rounded-lg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="sapbot-matte-inset rounded-xl border p-4">
              <InteractiveSvgChart spec={spec} isLight={isLight} expanded />
            </div>
          </div>
        ) : null}
      </MotionDialog>
    </div>
  );
}
