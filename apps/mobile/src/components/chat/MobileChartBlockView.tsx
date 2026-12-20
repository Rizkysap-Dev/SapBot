import { useMemo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, G, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { useHorizonPalette } from "../../theme";
import { type MobileChartSpec, parseMobileChartSpec } from "../../utils/richRenderHelpers";

const CHART_COLORS = ["#3B9EFF", "#2CE58B", "#F59E0B", "#A78BFA", "#F05252", "#14B8A6"];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function buildPieSlicePath(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? "0" : "1";
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`;
}

function BarOrLineChart({
  spec,
  textColor,
  gridColor,
}: {
  spec: MobileChartSpec;
  textColor: string;
  gridColor: string;
}) {
  const width = Math.max(260, spec.labels.length * 52 + 44);
  const height = 168;
  const padLeft = 34;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const allValues = spec.series.flatMap((s) => s.data);
  const maxVal = Math.max(1, ...allValues.map((v) => Math.max(0, v)));
  const count = spec.labels.length;
  const slotW = plotW / Math.max(1, count);

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled>
      <Svg width={width} height={height}>
        {[0, 0.5, 1].map((ratio) => {
          const y = padTop + plotH * (1 - ratio);
          return (
            <G key={ratio}>
              <Line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke={gridColor} strokeWidth={1} />
              <SvgText x={padLeft - 5} y={y + 3} fontSize={9} fill={textColor} textAnchor="end">
                {Math.round(maxVal * ratio)}
              </SvgText>
            </G>
          );
        })}

        {spec.type === "bar"
          ? spec.labels.map((label, idx) => {
              const seriesCount = spec.series.length;
              const groupW = Math.min(34, slotW * 0.72);
              const barW = Math.max(6, groupW / Math.max(1, seriesCount) - 2);
              const groupX = padLeft + idx * slotW + (slotW - groupW) / 2;
              return (
                <G key={`${label}-${idx}`}>
                  {spec.series.map((s, sIdx) => {
                    const val = Math.max(0, s.data[idx] ?? 0);
                    const barH = (val / maxVal) * plotH;
                    const x = groupX + sIdx * (barW + 2);
                    const y = padTop + plotH - barH;
                    return (
                      <Rect
                        key={s.name}
                        x={x}
                        y={y}
                        width={barW}
                        height={Math.max(2, barH)}
                        rx={3}
                        fill={CHART_COLORS[sIdx % CHART_COLORS.length]}
                      />
                    );
                  })}
                  <SvgText
                    x={padLeft + idx * slotW + slotW / 2}
                    y={height - 10}
                    fontSize={9}
                    fill={textColor}
                    textAnchor="middle"
                  >
                    {label.length > 8 ? `${label.slice(0, 7)}…` : label}
                  </SvgText>
                </G>
              );
            })
          : spec.series.map((s, sIdx) => {
              const color = CHART_COLORS[sIdx % CHART_COLORS.length] ?? "#3B9EFF";
              const pts = spec.labels.map((_, idx) => {
                const val = Math.max(0, s.data[idx] ?? 0);
                const x = padLeft + idx * slotW + slotW / 2;
                const y = padTop + plotH - (val / maxVal) * plotH;
                return { x, y };
              });
              const pointsAttr = pts.map((p) => `${p.x},${p.y}`).join(" ");
              return (
                <G key={s.name}>
                  <Polyline fill="none" stroke={color} strokeWidth={2.2} points={pointsAttr} />
                  {pts.map((p, idx) => (
                    <Circle key={idx} cx={p.x} cy={p.y} r={3.2} fill={color} />
                  ))}
                  {sIdx === 0
                    ? spec.labels.map((label, idx) => (
                        <SvgText
                          key={`${label}-${idx}`}
                          x={padLeft + idx * slotW + slotW / 2}
                          y={height - 10}
                          fontSize={9}
                          fill={textColor}
                          textAnchor="middle"
                        >
                          {label.length > 8 ? `${label.slice(0, 7)}…` : label}
                        </SvgText>
                      ))
                    : null}
                </G>
              );
            })}
      </Svg>
    </ScrollView>
  );
}

function PieChart({ spec }: { spec: MobileChartSpec }) {
  const values = spec.series[0]?.data ?? [];
  const total = values.reduce((sum, v) => sum + Math.max(0, v), 0);
  if (total <= 0) return null;

  const size = 148;
  const cx = size / 2;
  const cy = size / 2;
  const r = 58;

  let currentAngle = 0;
  const slices = values.map((raw, idx) => {
    const val = Math.max(0, raw);
    const sweep = (val / total) * 359.99;
    const startAngle = currentAngle;
    const endAngle = currentAngle + sweep;
    currentAngle = endAngle;
    return {
      label: spec.labels[idx] ?? `#${idx + 1}`,
      value: val,
      percent: Math.round((val / total) * 100),
      color: CHART_COLORS[idx % CHART_COLORS.length] ?? "#3B9EFF",
      path: buildPieSlicePath(cx, cy, r, startAngle, endAngle),
    };
  });

  return (
    <View style={styles.pieRow}>
      <Svg width={size} height={size}>
        {slices.map((s, idx) => (
          <Path key={idx} d={s.path} fill={s.color} />
        ))}
      </Svg>
      <View style={styles.pieLegend}>
        {slices.map((s, idx) => (
          <View key={idx} style={styles.legendRow}>
            <View style={[styles.legendDot, { backgroundColor: s.color }]} />
            <Text style={styles.legendText} numberOfLines={1}>
              {s.label}: {s.value} ({s.percent}%)
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function MobileChartBlockView({ code, isStreaming }: { code: string; isStreaming: boolean }) {
  const palette = useHorizonPalette();
  const spec = useMemo(() => parseMobileChartSpec(code), [code]);

  if (!spec) {
    return (
      <View style={[styles.container, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Text style={[styles.title, { color: palette.textMuted }]}>
          {isStreaming ? "Rendering chart..." : "Chart data"}
        </Text>
        <Text selectable style={[styles.fallbackCode, { color: palette.textSecondary }]}>
          {code}
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      {spec.title ? <Text style={[styles.title, { color: palette.text }]}>{spec.title}</Text> : null}

      {spec.type === "pie" ? (
        <PieChart spec={spec} />
      ) : (
        <BarOrLineChart spec={spec} textColor={palette.textMuted} gridColor={palette.border} />
      )}

      {spec.type !== "pie" && spec.series.length > 1 ? (
        <View style={styles.seriesLegend}>
          {spec.series.map((s, idx) => (
            <View key={s.name} style={styles.legendRow}>
              <View
                style={[styles.legendDot, { backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }]}
              />
              <Text style={[styles.legendText, { color: palette.textSecondary }]}>{s.name}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginVertical: 6,
    gap: 8,
  },
  title: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  fallbackCode: {
    fontSize: 11,
    fontFamily: "monospace",
  },
  pieRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  pieLegend: {
    flex: 1,
    gap: 5,
  },
  seriesLegend: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    paddingTop: 2,
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 11,
    color: "#94A3B8",
  },
});
