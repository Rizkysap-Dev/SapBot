export type ChartType = "bar" | "line" | "area" | "pie" | "donut";

export interface NormalizedChartSeries {
  name: string;
  color: string;
  values: number[];
}

export interface NormalizedChartSpec {
  type: ChartType;
  title?: string;
  subtitle?: string;
  unit?: string;
  labels: string[];
  series: NormalizedChartSeries[];
  pointColors: string[];
}

export type ChartParseResult = { ok: true; spec: NormalizedChartSpec } | { ok: false; error: string };

export const DEFAULT_CHART_PALETTE = [
  "#10b981", // emerald
  "#3b82f6", // blue
  "#f59e0b", // amber
  "#8b5cf6", // violet
  "#ec4899", // pink
  "#06b6d4", // cyan
  "#f97316", // orange
  "#84cc16", // lime
] as const;

const VALID_CHART_TYPES = new Set<ChartType>(["bar", "line", "area", "pie", "donut"]);

function getPaletteColor(index: number): string {
  return DEFAULT_CHART_PALETTE[index % DEFAULT_CHART_PALETTE.length] ?? "#10b981";
}

function pickString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
    if (typeof val === "number" && Number.isFinite(val)) {
      return String(val);
    }
  }
  return undefined;
}

function pickFiniteNumber(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === "string" && val.trim()) {
      const parsed = Number(val.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

/**
 * Parses a fenced `chart` JSON block into a normalized chart specification for
 * zero-dependency SVG rendering.
 */
export function parseChartSpec(rawCode: string): ChartParseResult {
  const trimmed = rawCode.trim();
  if (!trimmed) {
    return { ok: false, error: "Empty chart specification" };
  }

  let rawObj: unknown;
  try {
    rawObj = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Invalid JSON (${err.message})` : "Invalid JSON",
    };
  }

  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
    return { ok: false, error: "Chart specification must be a JSON object" };
  }

  const obj = rawObj as Record<string, unknown>;
  const rawType = typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "bar";
  if (!VALID_CHART_TYPES.has(rawType as ChartType)) {
    return {
      ok: false,
      error: `Unsupported chart type "${rawType}". Expected bar, line, area, pie, or donut`,
    };
  }
  const type = rawType as ChartType;
  const title = pickString(obj, ["title", "name"]);
  const subtitle = pickString(obj, ["subtitle", "description"]);
  const unit = pickString(obj, ["unit", "suffix"]);

  // Format 1: Multi-series `{ labels: [...], series: [{ name, values, color? }] }`
  if (Array.isArray(obj.series) && obj.series.length > 0) {
    const labels = Array.isArray(obj.labels)
      ? obj.labels.map((item, idx) =>
          typeof item === "string" || typeof item === "number" ? String(item) : `#${idx + 1}`,
        )
      : [];
    const normalizedSeries: NormalizedChartSeries[] = [];
    for (let sIdx = 0; sIdx < obj.series.length; sIdx += 1) {
      const rawSeries = obj.series[sIdx];
      if (!rawSeries || typeof rawSeries !== "object" || Array.isArray(rawSeries)) continue;
      const entry = rawSeries as Record<string, unknown>;
      const valuesRaw = Array.isArray(entry.values)
        ? entry.values
        : Array.isArray(entry.data)
          ? entry.data
          : [];
      const values = valuesRaw.map((v) => {
        const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
        return Number.isFinite(n) ? n : 0;
      });
      if (values.length === 0) continue;
      normalizedSeries.push({
        name: pickString(entry, ["name", "label"]) ?? `Series ${sIdx + 1}`,
        color: pickString(entry, ["color"]) ?? getPaletteColor(sIdx),
        values,
      });
    }
    if (normalizedSeries.length === 0) {
      return { ok: false, error: "Series array has no numeric values" };
    }
    const maxLen = Math.max(...normalizedSeries.map((s) => s.values.length), labels.length);
    const resolvedLabels = Array.from({ length: maxLen }, (_, idx) => labels[idx] ?? `#${idx + 1}`);
    const paddedSeries = normalizedSeries.map((s) => ({
      ...s,
      values: Array.from({ length: maxLen }, (_, idx) => s.values[idx] ?? 0),
    }));
    const pointColors = resolvedLabels.map((_, idx) => getPaletteColor(idx));
    return {
      ok: true,
      spec: {
        type,
        title,
        subtitle,
        unit,
        labels: resolvedLabels,
        series: paddedSeries,
        pointColors,
      },
    };
  }

  // Format 2: Shorthand `{ labels: [...], values: [...] }`
  if (Array.isArray(obj.labels) && Array.isArray(obj.values) && obj.values.length > 0) {
    const labels = obj.labels.map((item, idx) =>
      typeof item === "string" || typeof item === "number" ? String(item) : `#${idx + 1}`,
    );
    const values = obj.values.map((v) => {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
      return Number.isFinite(n) ? n : 0;
    });
    const maxLen = Math.max(labels.length, values.length);
    const resolvedLabels = Array.from({ length: maxLen }, (_, idx) => labels[idx] ?? `#${idx + 1}`);
    const resolvedValues = Array.from({ length: maxLen }, (_, idx) => values[idx] ?? 0);
    return {
      ok: true,
      spec: {
        type,
        title,
        subtitle,
        unit,
        labels: resolvedLabels,
        series: [
          {
            name: title ?? "Value",
            color: pickString(obj, ["color"]) ?? DEFAULT_CHART_PALETTE[0],
            values: resolvedValues,
          },
        ],
        pointColors: resolvedLabels.map((_, idx) => getPaletteColor(idx)),
      },
    };
  }

  // Format 3: Object-row array `{ data: [{ label, value, color? }, ...] }`
  const rowsRaw = Array.isArray(obj.data) ? obj.data : Array.isArray(obj.points) ? obj.points : null;
  if (!rowsRaw || rowsRaw.length === 0) {
    return { ok: false, error: "Missing non-empty 'data' or 'series' array" };
  }

  const labels: string[] = [];
  const values: number[] = [];
  const pointColors: string[] = [];
  for (let i = 0; i < rowsRaw.length; i += 1) {
    const row = rowsRaw[i];
    if (typeof row === "number" && Number.isFinite(row)) {
      labels.push(`#${i + 1}`);
      values.push(row);
      pointColors.push(getPaletteColor(i));
      continue;
    }
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const rec = row as Record<string, unknown>;
    const val = pickFiniteNumber(rec, ["value", "y", "count", "amount", "score"]);
    if (val === null) continue;
    labels.push(pickString(rec, ["label", "name", "category", "x", "date"]) ?? `#${i + 1}`);
    values.push(val);
    pointColors.push(pickString(rec, ["color"]) ?? getPaletteColor(i));
  }

  if (values.length === 0) {
    return { ok: false, error: "Chart 'data' contains no numeric points" };
  }

  return {
    ok: true,
    spec: {
      type,
      title,
      subtitle,
      unit,
      labels,
      series: [
        {
          name: title ?? "Value",
          color: pickString(obj, ["color"]) ?? DEFAULT_CHART_PALETTE[0],
          values,
        },
      ],
      pointColors,
    },
  };
}

/** Formats numeric tick/tooltip values concisely without overflowing labels. */
export function formatChartValue(value: number, unit?: string): string {
  if (!Number.isFinite(value)) return "0";
  const abs = Math.abs(value);
  let numStr: string;
  if (abs >= 1_000_000) {
    numStr = `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  } else if (abs >= 10_000) {
    numStr = `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  } else if (Number.isInteger(value)) {
    numStr = value.toLocaleString("en-US");
  } else {
    numStr = value.toFixed(2).replace(/\.?0+$/, "");
  }
  return unit ? `${numStr} ${unit}` : numStr;
}
