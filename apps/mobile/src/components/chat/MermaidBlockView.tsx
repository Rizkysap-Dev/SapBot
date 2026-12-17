import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import Svg, { G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { parseMermaidDiagram } from "../../utils/mermaidParser";
import { MobileIcon } from "../MobileIcons";

export interface MermaidBlockViewProps {
  code: string;
  isStreaming: boolean;
  onCopyCode?: (code: string) => void | Promise<void>;
}

export function MermaidBlockView({ code, isStreaming, onCopyCode }: MermaidBlockViewProps) {
  const palette = useHorizonPalette();
  const { strings } = useI18n();
  const parsed = isStreaming ? { kind: "unsupported" as const } : parseMermaidDiagram(code);
  const canRenderDiagram = !isStreaming && parsed.kind !== "unsupported";
  const [showSource, setShowSource] = useState(!canRenderDiagram);
  const userToggledSourceRef = useRef(false);
  const prevStreamingRef = useRef(isStreaming);
  const [copied, setCopied] = useState(false);

  // Auto-switch from raw source to diagram once streaming completes, unless the user explicitly toggled Source.
  useEffect(() => {
    const finishedStreaming = prevStreamingRef.current && !isStreaming;
    prevStreamingRef.current = isStreaming;
    if (canRenderDiagram && (finishedStreaming || !userToggledSourceRef.current)) {
      setShowSource(false);
    } else if (!canRenderDiagram) {
      setShowSource(true);
    }
  }, [canRenderDiagram, isStreaming]);

  const handleCopy = async () => {
    try {
      if (onCopyCode) {
        await onCopyCode(code);
      } else {
        const nav = (
          globalThis as { navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } } }
        ).navigator;
        if (Platform.OS === "web" && nav?.clipboard?.writeText) {
          await nav.clipboard.writeText(code);
        } else {
          await Share.share({ message: code });
        }
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore share cancel
    }
  };

  const renderSvgDiagram = () => {
    if (parsed.kind === "flowchart") {
      const boxW = 132;
      const boxH = 42;
      const gap = 34;
      const pad = 16;
      const isLR = parsed.direction === "LR";

      const posMap = new Map<string, { x: number; y: number }>();
      parsed.nodes.forEach((node, idx) => {
        if (isLR) {
          posMap.set(node.id, { x: pad + idx * (boxW + gap), y: pad + 18 });
        } else {
          posMap.set(node.id, { x: pad + 28, y: pad + idx * (boxH + gap) });
        }
      });

      const width = isLR
        ? Math.max(260, pad * 2 + parsed.nodes.length * boxW + Math.max(0, parsed.nodes.length - 1) * gap)
        : 260;
      const height = isLR
        ? 110
        : Math.max(96, pad * 2 + parsed.nodes.length * boxH + Math.max(0, parsed.nodes.length - 1) * gap);

      return (
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <Svg width={width} height={height}>
            {parsed.edges.map((edge, idx) => {
              const p1 = posMap.get(edge.from);
              const p2 = posMap.get(edge.to);
              if (!p1 || !p2) return null;
              const x1 = isLR ? p1.x + boxW : p1.x + boxW / 2;
              const y1 = isLR ? p1.y + boxH / 2 : p1.y + boxH;
              const x2 = isLR ? p2.x : p2.x + boxW / 2;
              const y2 = isLR ? p2.y + boxH / 2 : p2.y;
              const midX = (x1 + x2) / 2;
              const midY = (y1 + y2) / 2;
              const isBackEdge = isLR ? x2 <= x1 : y2 <= y1;
              const arrowPath = isBackEdge
                ? isLR
                  ? `M ${x1} ${y1} Q ${midX} ${Math.min(y1, y2) - 34} ${x2} ${y2}`
                  : `M ${x1} ${y1} Q ${Math.max(x1, x2) + 38} ${midY} ${x2} ${y2}`
                : `M ${x1} ${y1} L ${x2} ${y2}`;
              const arrowHead = isLR
                ? isBackEdge
                  ? `M ${x2 + 5} ${y2 - 4} L ${x2} ${y2} L ${x2 + 5} ${y2 + 4}`
                  : `M ${x2 - 5} ${y2 - 4} L ${x2} ${y2} L ${x2 - 5} ${y2 + 4}`
                : isBackEdge
                  ? `M ${x2 - 4} ${y2 + 5} L ${x2} ${y2} L ${x2 + 4} ${y2 + 5}`
                  : `M ${x2 - 4} ${y2 - 5} L ${x2} ${y2} L ${x2 + 4} ${y2 - 5}`;
              return (
                <G key={`e-${idx}`}>
                  <Path d={arrowPath} stroke={palette.accent} strokeWidth={1.6} fill="none" />
                  <Path d={arrowHead} stroke={palette.accent} strokeWidth={1.6} fill="none" />
                  {edge.label ? (
                    <SvgText x={midX + 6} y={midY} fontSize={10} fill={palette.textSecondary}>
                      {edge.label.slice(0, 18)}
                    </SvgText>
                  ) : null}
                </G>
              );
            })}
            {parsed.nodes.map((node) => {
              const pos = posMap.get(node.id);
              if (!pos) return null;
              const clipped = node.label.length > 18 ? `${node.label.slice(0, 16)}…` : node.label;
              return (
                <G key={node.id}>
                  <Rect
                    x={pos.x}
                    y={pos.y}
                    width={boxW}
                    height={boxH}
                    rx={8}
                    fill={palette.card}
                    stroke={palette.borderStrong}
                    strokeWidth={1.2}
                  />
                  <SvgText
                    x={pos.x + boxW / 2}
                    y={pos.y + boxH / 2 + 4}
                    fontSize={11}
                    fontWeight="600"
                    fill={palette.text}
                    textAnchor="middle"
                  >
                    {clipped}
                  </SvgText>
                </G>
              );
            })}
          </Svg>
        </ScrollView>
      );
    }

    if (parsed.kind === "sequence") {
      const colW = 110;
      const pad = 20;
      const headH = 30;
      const rowH = 38;
      const width = Math.max(260, pad * 2 + parsed.participants.length * colW);
      const height = pad + headH + 16 + parsed.messages.length * rowH + 20;

      const xFor = (name: string) => {
        const idx = Math.max(0, parsed.participants.indexOf(name));
        return pad + idx * colW + colW / 2;
      };

      return (
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <Svg width={width} height={height}>
            {parsed.participants.map((p) => {
              const cx = xFor(p);
              return (
                <G key={`p-${p}`}>
                  <Rect
                    x={cx - 44}
                    y={pad}
                    width={88}
                    height={headH}
                    rx={6}
                    fill={palette.card}
                    stroke={palette.borderStrong}
                    strokeWidth={1}
                  />
                  <SvgText
                    x={cx}
                    y={pad + 19}
                    fontSize={10.5}
                    fontWeight="600"
                    fill={palette.text}
                    textAnchor="middle"
                  >
                    {p.slice(0, 12)}
                  </SvgText>
                  <Line
                    x1={cx}
                    y1={pad + headH}
                    x2={cx}
                    y2={height - 10}
                    stroke={palette.border}
                    strokeDasharray="4,4"
                    strokeWidth={1}
                  />
                </G>
              );
            })}
            {parsed.messages.map((msg, idx) => {
              const x1 = xFor(msg.from);
              const x2 = xFor(msg.to);
              const y = pad + headH + 26 + idx * rowH;
              const dir = x2 >= x1 ? 1 : -1;
              return (
                <G key={`m-${idx}`}>
                  <Line
                    x1={x1}
                    y1={y}
                    x2={x2}
                    y2={y}
                    stroke={palette.emerald}
                    strokeDasharray={msg.dashed ? "4,3" : undefined}
                    strokeWidth={1.5}
                  />
                  <Path
                    d={`M ${x2 - 5 * dir} ${y - 4} L ${x2} ${y} L ${x2 - 5 * dir} ${y + 4}`}
                    stroke={palette.emerald}
                    strokeWidth={1.5}
                    fill="none"
                  />
                  <SvgText
                    x={(x1 + x2) / 2}
                    y={y - 6}
                    fontSize={10}
                    fill={palette.textSecondary}
                    textAnchor="middle"
                  >
                    {msg.label.slice(0, 24)}
                  </SvgText>
                </G>
              );
            })}
          </Svg>
        </ScrollView>
      );
    }

    return null;
  };

  const styles = createStyles(palette);

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <Text style={styles.lang}>mermaid{isStreaming ? ` · ${strings.streamingCode}` : ""}</Text>
        <View style={styles.actions}>
          {canRenderDiagram ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                userToggledSourceRef.current = true;
                setShowSource((prev) => !prev);
              }}
              style={styles.btn}
            >
              <Text style={styles.btnText}>{showSource ? "Diagram" : "Source"}</Text>
            </Pressable>
          ) : null}
          <Pressable hitSlop={8} onPress={() => void handleCopy()} style={styles.btn}>
            {copied ? <MobileIcon name="check" size={11} color={palette.emerald} strokeWidth={2.3} /> : null}
            <Text style={[styles.btnText, copied && { color: palette.emerald }]}>
              {copied ? strings.copiedCode : strings.copyCode}
            </Text>
          </Pressable>
        </View>
      </View>

      {showSource || !canRenderDiagram ? (
        <Text selectable style={styles.code}>
          {code}
        </Text>
      ) : (
        <View style={styles.canvas}>{renderSvgDiagram()}</View>
      )}
    </View>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    wrap: {
      borderRadius: 12,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
      overflow: "hidden",
      marginVertical: 4,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 10,
      paddingVertical: 6,
      backgroundColor: palette.surfaceActive,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: palette.border,
    },
    lang: {
      color: palette.textMuted,
      fontSize: 10.5,
      fontWeight: "600",
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    actions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    btn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
      backgroundColor: palette.card,
    },
    btnText: {
      color: palette.textSecondary,
      fontSize: 10.5,
      fontWeight: "600",
    },
    code: {
      color: palette.text,
      fontFamily: Platform.OS === "android" ? "monospace" : "Menlo",
      fontSize: 12,
      lineHeight: 17,
      padding: 10,
    },
    canvas: {
      padding: 8,
    },
  });
}
