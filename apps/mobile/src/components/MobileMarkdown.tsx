import { type ReactNode, useMemo } from "react";
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { type HorizonPalette, useHorizonPalette } from "../theme";

interface MobileMarkdownProps {
  content: string;
  tone?: "default" | "onAccent" | "onDarkBubble";
}

type MarkdownStyles = ReturnType<typeof createStyles>;

function getSafeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function renderInlineSpans(text: string, keyPrefix: string, styles: MarkdownStyles, depth = 0): ReactNode[] {
  const tokens: ReactNode[] = [];
  const regex =
    /(`[^`]+`|\[[^\]\n]+\]\([^)\s\n]+\)|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*?\*|(?:^|(?<=[\s(["']))_[^_\s][^_\n]*?_(?=$|[\s.,;:!?)\]"']))/g;
  let lastIndex = 0;
  let idx = 0;

  for (const match of text.matchAll(regex)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      tokens.push(text.slice(lastIndex, matchIndex));
    }
    const raw = match[0];
    if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push(
        <Text key={`${keyPrefix}-code-${idx++}`} style={styles.inlineCode}>
          {raw.slice(1, -1)}
        </Text>,
      );
    } else if (raw.startsWith("[") && raw.includes("](") && raw.endsWith(")")) {
      const splitAt = raw.lastIndexOf("](");
      const label = raw.slice(1, splitAt);
      const url = raw.slice(splitAt + 2, -1);
      const safeUrl = getSafeExternalUrl(url);
      if (safeUrl) {
        tokens.push(
          <Text
            key={`${keyPrefix}-link-${idx++}`}
            style={styles.link}
            accessibilityRole="link"
            onPress={() => {
              void Linking.openURL(safeUrl).catch(() => {});
            }}
          >
            {label}
          </Text>,
        );
      } else {
        tokens.push(
          <Text key={`${keyPrefix}-ref-${idx++}`} style={styles.inlineCode}>
            {label}
          </Text>,
        );
      }
    } else if (raw.startsWith("**") && raw.endsWith("**")) {
      const inner = raw.slice(2, -2);
      tokens.push(
        <Text key={`${keyPrefix}-bold-${idx++}`} style={styles.bold}>
          {depth < 2 ? renderInlineSpans(inner, `${keyPrefix}-b${idx}`, styles, depth + 1) : inner}
        </Text>,
      );
    } else if ((raw.startsWith("*") && raw.endsWith("*")) || (raw.startsWith("_") && raw.endsWith("_"))) {
      const inner = raw.slice(1, -1);
      tokens.push(
        <Text key={`${keyPrefix}-em-${idx++}`} style={styles.italic}>
          {depth < 2 ? renderInlineSpans(inner, `${keyPrefix}-i${idx}`, styles, depth + 1) : inner}
        </Text>,
      );
    } else {
      tokens.push(raw);
    }
    lastIndex = matchIndex + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length >= 3;
}

function isTableSeparator(line: string): boolean {
  const cells = parseTableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}

function parseTableCells(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.slice(1, -1);
  return stripped.split("|").map((cell) => cell.trim());
}

export function MobileMarkdown({ content, tone = "default" }: MobileMarkdownProps) {
  const palette = useHorizonPalette();
  const styles = useMemo(() => createStyles(palette, tone), [palette, tone]);
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <View style={styles.root}>
      {segments.map((segment, segIdx) => {
        if (segment.startsWith("```") && segment.endsWith("```")) {
          const inner = segment.slice(3, -3);
          const firstNewline = inner.indexOf("\n");
          const lang = firstNewline >= 0 ? inner.slice(0, firstNewline).trim() : "";
          const code = firstNewline >= 0 ? inner.slice(firstNewline + 1) : inner;
          return (
            <View key={`blk-${segIdx}`} style={styles.codeBlock}>
              {lang ? <Text style={styles.codeLang}>{lang}</Text> : null}
              <Text style={styles.codeText}>{code.trimEnd()}</Text>
            </View>
          );
        }

        const lines = segment.split("\n");
        const nodes: ReactNode[] = [];
        let i = 0;

        while (i < lines.length) {
          const line = lines[i] ?? "";
          const trimmed = line.trim();
          const lineKey = `ln-${segIdx}-${i}`;

          if (isTableRow(trimmed) && i + 1 < lines.length && isTableSeparator((lines[i + 1] ?? "").trim())) {
            const headers = parseTableCells(trimmed);
            const rows: string[][] = [];
            i += 2;
            while (i < lines.length && isTableRow((lines[i] ?? "").trim())) {
              rows.push(parseTableCells(lines[i] ?? ""));
              i += 1;
            }
            const colCount = Math.max(headers.length, ...rows.map((r) => r.length));
            nodes.push(
              <ScrollView
                key={`${lineKey}-tbl`}
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.tableScroll}
              >
                <View style={styles.tableBox}>
                  <View style={styles.tableHeaderRow}>
                    {Array.from({ length: colCount }).map((_, colIdx) => (
                      <View key={`th-${colIdx}`} style={styles.tableCell}>
                        <Text style={styles.tableHeaderText}>
                          {renderInlineSpans(headers[colIdx] ?? "", `${lineKey}-th-${colIdx}`, styles)}
                        </Text>
                      </View>
                    ))}
                  </View>
                  {rows.map((row, rowIdx) => (
                    <View
                      key={`tr-${rowIdx}`}
                      style={[styles.tableRow, rowIdx % 2 === 1 && styles.tableRowAlt]}
                    >
                      {Array.from({ length: colCount }).map((_, colIdx) => (
                        <View key={`td-${rowIdx}-${colIdx}`} style={styles.tableCell}>
                          <Text style={styles.tableCellText}>
                            {renderInlineSpans(
                              row[colIdx] ?? "",
                              `${lineKey}-td-${rowIdx}-${colIdx}`,
                              styles,
                            )}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>,
            );
            continue;
          }

          if (!trimmed) {
            nodes.push(<View key={lineKey} style={styles.spacer} />);
            i += 1;
            continue;
          }

          if (trimmed.startsWith("### ")) {
            nodes.push(
              <Text key={lineKey} style={styles.h3}>
                {renderInlineSpans(trimmed.slice(4), lineKey, styles)}
              </Text>,
            );
          } else if (trimmed.startsWith("## ")) {
            nodes.push(
              <Text key={lineKey} style={styles.h2}>
                {renderInlineSpans(trimmed.slice(3), lineKey, styles)}
              </Text>,
            );
          } else if (trimmed.startsWith("# ")) {
            nodes.push(
              <Text key={lineKey} style={styles.h1}>
                {renderInlineSpans(trimmed.slice(2), lineKey, styles)}
              </Text>,
            );
          } else if (trimmed.startsWith("> ") || trimmed === ">") {
            const quoteText = trimmed === ">" ? "" : trimmed.slice(2);
            nodes.push(
              <View key={lineKey} style={styles.blockquote}>
                <Text style={styles.blockquoteText}>{renderInlineSpans(quoteText, lineKey, styles)}</Text>
              </View>,
            );
          } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
            nodes.push(
              <Text key={lineKey} style={styles.paragraph}>
                {"• "}
                {renderInlineSpans(trimmed.slice(2), lineKey, styles)}
              </Text>,
            );
          } else {
            const ordered = trimmed.match(/^(\d+)\.\s+(.*)$/);
            if (ordered) {
              nodes.push(
                <Text key={lineKey} style={styles.paragraph}>
                  {`${ordered[1]}. `}
                  {renderInlineSpans(ordered[2] ?? "", lineKey, styles)}
                </Text>,
              );
            } else {
              nodes.push(
                <Text key={lineKey} style={styles.paragraph}>
                  {renderInlineSpans(line, lineKey, styles)}
                </Text>,
              );
            }
          }
          i += 1;
        }

        return nodes;
      })}
    </View>
  );
}

function createStyles(palette: HorizonPalette, tone: "default" | "onAccent" | "onDarkBubble") {
  const isDarkBubble = tone === "onDarkBubble";
  const fg = isDarkBubble ? "#FFFFFF" : tone === "onAccent" ? palette.dockActiveFg : palette.text;
  const headingSecondary = isDarkBubble
    ? "#E4E4E7"
    : tone === "onAccent"
      ? palette.dockActiveFg
      : palette.textSecondary;
  const inlineCodeBg = isDarkBubble
    ? "rgba(255, 255, 255, 0.14)"
    : tone === "onAccent"
      ? palette.mode === "light"
        ? "rgba(255, 255, 255, 0.16)"
        : "rgba(9, 10, 12, 0.12)"
      : palette.surfaceActive;
  const inlineCodeFg = isDarkBubble
    ? "#F4F4F5"
    : tone === "onAccent"
      ? palette.dockActiveFg
      : palette.textSecondary;
  const linkFg = isDarkBubble ? "#93C5FD" : tone === "onAccent" ? palette.dockActiveFg : palette.sky;
  const quoteBorder = isDarkBubble ? "rgba(255, 255, 255, 0.35)" : palette.borderStrong;
  const quoteFg = isDarkBubble ? "#D4D4D8" : palette.textSecondary;
  const monoFont = Platform.OS === "ios" ? "Courier" : "monospace";

  return StyleSheet.create({
    root: { gap: 4 },
    spacer: { height: 4 },
    paragraph: { color: fg, fontSize: 15, lineHeight: 21 },
    h1: { color: fg, fontSize: 18, fontWeight: "700", lineHeight: 24, marginTop: 2 },
    h2: { color: fg, fontSize: 16.5, fontWeight: "700", lineHeight: 22, marginTop: 2 },
    h3: { color: headingSecondary, fontSize: 15.5, fontWeight: "600", lineHeight: 21 },
    bold: { fontWeight: "700", color: fg },
    italic: { fontStyle: "italic", color: fg },
    link: {
      color: linkFg,
      textDecorationLine: "underline",
      fontWeight: "600",
    },
    blockquote: {
      borderLeftWidth: 3,
      borderLeftColor: quoteBorder,
      paddingLeft: 10,
      paddingVertical: 2,
      marginVertical: 2,
    },
    blockquoteText: {
      color: quoteFg,
      fontSize: 14.5,
      lineHeight: 20,
      fontStyle: "italic",
    },
    inlineCode: {
      fontFamily: monoFont,
      backgroundColor: inlineCodeBg,
      color: inlineCodeFg,
      fontSize: 13.5,
    },
    codeBlock: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 10,
      marginVertical: 4,
      gap: 4,
    },
    codeLang: {
      color: palette.textMuted,
      fontSize: 10,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    codeText: {
      fontFamily: monoFont,
      color: palette.text,
      fontSize: 12.5,
      lineHeight: 18,
    },
    tableScroll: { marginVertical: 4 },
    tableBox: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      overflow: "hidden",
    },
    tableHeaderRow: {
      flexDirection: "row",
      backgroundColor: palette.surfaceActive,
      borderBottomWidth: 1,
      borderBottomColor: palette.borderStrong,
    },
    tableRow: {
      flexDirection: "row",
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },
    tableRowAlt: {
      backgroundColor: palette.card,
    },
    tableCell: {
      minWidth: 96,
      maxWidth: 220,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRightWidth: 1,
      borderRightColor: palette.border,
    },
    tableHeaderText: {
      color: palette.text,
      fontSize: 12.5,
      fontWeight: "700",
    },
    tableCellText: {
      color: palette.textSecondary,
      fontSize: 12.5,
      lineHeight: 18,
    },
  });
}
