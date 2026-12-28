import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useI18n } from "../i18n";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { copyToClipboard } from "../utils/clipboard";
import {
  buildCandidateFilePaths,
  extractMessageFolderContexts,
  type InlineToken,
  type MarkdownBlock,
  parseInlineTokens,
  parseMarkdownBlocks,
  resolveInlineFileChipTarget,
} from "../utils/markdownParser";
import { tokenizeMentionSegments } from "../utils/mentionHelpers";
import { formatLatexToUnicode, tokenizeCodeLine } from "../utils/richRenderHelpers";
import { AuthenticatedImage } from "./chat/AuthenticatedImage";
import { MermaidBlockView } from "./chat/MermaidBlockView";
import { MobileChartBlockView } from "./chat/MobileChartBlockView";
import { MobileIcon } from "./MobileIcons";

export interface MobileMarkdownProps {
  content: string;
  tone?: "default" | "onAccent" | "onDarkBubble";
  mentionAgents?: ReadonlyArray<{ id: string; name: string }>;
  resolveMediaUrl?: (relativePath: string) => string;
  authHeaders?: Record<string, string>;
  onOpenLightbox?: (uri: string) => void;
  onOpenWorkspaceFile?: (relativePath: string, label: string, fallbackPaths?: string[]) => void;
  onCopyCode?: (code: string) => void | Promise<void>;
  onGenerativeUiAction?: (summary: string, payload: Record<string, unknown>) => void;
}

function MobileA2UiBlockView({
  code,
  palette,
  onAction,
}: {
  code: string;
  palette: HorizonPalette;
  onAction?: (summary: string, payload: Record<string, unknown>) => void;
}) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const spec = useMemo(() => {
    try {
      const parsed = JSON.parse(code) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      return parsed;
    } catch {
      return null;
    }
  }, [code]);

  if (!spec) {
    return (
      <View
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: palette.border,
          backgroundColor: palette.surface,
          padding: 10,
        }}
      >
        <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{code}</Text>
      </View>
    );
  }

  const title = typeof spec.title === "string" ? spec.title : "Interactive Card";
  const summary = typeof spec.summary === "string" ? spec.summary : "";
  const metrics = Array.isArray(spec.metrics)
    ? (spec.metrics as Array<Record<string, unknown>>)
    : Array.isArray(spec.stats)
      ? (spec.stats as Array<Record<string, unknown>>)
      : [];
  const actions = Array.isArray(spec.actions) ? (spec.actions as Array<Record<string, unknown>>) : [];

  return (
    <View
      style={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor: palette.accent,
        backgroundColor: palette.card,
        padding: 12,
        gap: 8,
        marginVertical: 4,
      }}
    >
      <Text style={{ color: palette.text, fontSize: 14, fontWeight: "700" }}>{title}</Text>
      {summary ? <Text style={{ color: palette.textMuted, fontSize: 12.5 }}>{summary}</Text> : null}
      {metrics.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {metrics.slice(0, 6).map((item, idx) => (
            <View
              key={idx}
              style={{
                borderRadius: 8,
                borderWidth: 1,
                borderColor: palette.border,
                backgroundColor: palette.surface,
                paddingHorizontal: 10,
                paddingVertical: 6,
                minWidth: 96,
              }}
            >
              <Text style={{ color: palette.textMuted, fontSize: 10.5 }}>
                {String(item.label ?? item.name ?? "Metric")}
              </Text>
              <Text style={{ color: palette.text, fontSize: 14, fontWeight: "700" }}>
                {String(item.value ?? "")}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {actions.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {actions.slice(0, 6).map((act, idx) => {
            const label = String(act.label ?? act.id ?? "Submit");
            const actionId = String(act.id ?? label);
            return (
              <Pressable
                key={idx}
                onPress={() => {
                  const payload = { actionId, label };
                  if (onAction) {
                    onAction(`[A2UI: ${title}] ${label}`, payload);
                    setFeedback(`Sent: ${label}`);
                  } else {
                    void copyToClipboard(JSON.stringify(payload, null, 2));
                    setFeedback(`Copied: ${label}`);
                  }
                }}
                style={{
                  borderRadius: 999,
                  backgroundColor: act.variant === "danger" ? palette.dangerSolid : palette.accent,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                }}
              >
                <Text
                  style={{
                    color: act.variant === "danger" ? palette.onDanger : palette.onAccent,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {feedback ? <Text style={{ color: palette.emerald, fontSize: 11 }}>{feedback}</Text> : null}
    </View>
  );
}

type MarkdownStyles = ReturnType<typeof createStyles>;

interface RenderInlineContext {
  styles: MarkdownStyles;
  mentionAgents?: ReadonlyArray<{ id: string; name: string }>;
  folderContexts: readonly string[];
  onOpenWorkspaceFile?: (relativePath: string, label: string, fallbackPaths?: string[]) => void;
}

function renderInlineTokenList(
  tokens: InlineToken[],
  keyPrefix: string,
  ctx: RenderInlineContext,
): ReactNode[] {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case "text": {
        if (!ctx.mentionAgents || ctx.mentionAgents.length === 0 || !token.text.includes("@")) {
          return token.text;
        }
        const segments = tokenizeMentionSegments(token.text, ctx.mentionAgents);
        if (!segments.some((s) => s.isMention)) return token.text;
        return segments.map((seg, sIdx) =>
          seg.isMention ? (
            <Text key={`${key}-m-${sIdx}`} style={ctx.styles.mentionText}>
              {seg.text}
            </Text>
          ) : (
            seg.text
          ),
        );
      }
      case "code": {
        const chipTarget = ctx.onOpenWorkspaceFile ? resolveInlineFileChipTarget(token.text) : null;
        if (chipTarget && ctx.onOpenWorkspaceFile) {
          const openWs = ctx.onOpenWorkspaceFile;
          const candidates = buildCandidateFilePaths(chipTarget, ctx.folderContexts);
          const primaryPath = candidates[0] ?? chipTarget;
          const fallbacks = candidates.slice(1);
          const displayLabel = chipTarget.split("/").pop() || chipTarget;
          return (
            <Text
              key={key}
              style={ctx.styles.workspaceLink}
              accessibilityRole="link"
              onPress={() => openWs(primaryPath, displayLabel, fallbacks)}
            >
              📄 {token.text}
            </Text>
          );
        }
        return (
          <Text key={key} style={ctx.styles.inlineCode}>
            {token.text}
          </Text>
        );
      }
      case "math":
        return (
          <Text key={key} style={ctx.styles.inlineMath}>
            {formatLatexToUnicode(token.expression)}
          </Text>
        );
      case "bold":
        return (
          <Text key={key} style={ctx.styles.bold}>
            {renderInlineTokenList(token.children, `${key}-b`, ctx)}
          </Text>
        );
      case "italic":
        return (
          <Text key={key} style={ctx.styles.italic}>
            {renderInlineTokenList(token.children, `${key}-i`, ctx)}
          </Text>
        );
      case "strikethrough":
        return (
          <Text key={key} style={ctx.styles.strikethrough}>
            {renderInlineTokenList(token.children, `${key}-s`, ctx)}
          </Text>
        );
      case "link": {
        const wsPath = token.workspacePath;
        if (wsPath) {
          if (ctx.onOpenWorkspaceFile) {
            const openWs = ctx.onOpenWorkspaceFile;
            const candidates = buildCandidateFilePaths(wsPath, ctx.folderContexts);
            return (
              <Text
                key={key}
                style={ctx.styles.workspaceLink}
                accessibilityRole="link"
                onPress={() => openWs(candidates[0] ?? wsPath, token.label, candidates.slice(1))}
              >
                {token.label}
              </Text>
            );
          }
          return (
            <Text key={key} style={ctx.styles.inlineCode}>
              {token.label}
            </Text>
          );
        }
        const safeUrl = token.safeUrl;
        if (safeUrl) {
          return (
            <Text
              key={key}
              style={ctx.styles.link}
              accessibilityRole="link"
              onPress={() => {
                void Linking.openURL(safeUrl).catch(() => {});
              }}
            >
              {token.label}
            </Text>
          );
        }
        return (
          <Text key={key} style={ctx.styles.inlineCode}>
            {token.label}
          </Text>
        );
      }
      case "image": {
        if (!token.safeUrl) {
          return (
            <Text key={key} style={ctx.styles.inlineCode}>
              {token.alt || token.url}
            </Text>
          );
        }
        const safeUrl = token.safeUrl;
        return (
          <Text
            key={key}
            style={ctx.styles.link}
            accessibilityRole="link"
            onPress={() => {
              void Linking.openURL(safeUrl).catch(() => {});
            }}
          >
            {token.alt || safeUrl}
          </Text>
        );
      }
      default:
        return null;
    }
  });
}

function renderInlineText(text: string, keyPrefix: string, ctx: RenderInlineContext): ReactNode[] {
  return renderInlineTokenList(parseInlineTokens(text), keyPrefix, ctx);
}

function extractBlockImages(
  tokens: InlineToken[],
  resolveMediaUrl?: (relativePath: string) => string,
): Array<{ alt: string; uri: string; isAuthenticated: boolean }> {
  const images: Array<{ alt: string; uri: string; isAuthenticated: boolean }> = [];
  for (const token of tokens) {
    if (token.type !== "image") continue;
    if (token.safeUrl) {
      images.push({ alt: token.alt, uri: token.safeUrl, isAuthenticated: false });
      continue;
    }
    const rel = token.mediaPath ?? token.workspacePath;
    if (rel && resolveMediaUrl) {
      images.push({ alt: token.alt, uri: resolveMediaUrl(rel), isAuthenticated: true });
    }
  }
  return images;
}

function CodeBlockView({
  block,
  styles,
  copiedColor,
  onCopyCode,
}: {
  block: Extract<MarkdownBlock, { type: "code" }>;
  styles: MarkdownStyles;
  copiedColor: string;
  onCopyCode?: (code: string) => void | Promise<void>;
}) {
  const { strings } = useI18n();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (!block.code) return;
    try {
      if (onCopyCode) {
        await onCopyCode(block.code);
      } else {
        await copyToClipboard(block.code);
      }
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore user-cancelled share sheet or clipboard permission errors
    }
  };

  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHeader}>
        <Text style={styles.codeLang}>
          {block.language || strings.codeBlockDefaultLang}
          {block.isStreaming ? ` · ${strings.streamingCode}` : ""}
        </Text>
        <Pressable
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={copied ? strings.copiedCode : strings.copyCode}
          onPress={() => void handleCopy()}
          style={styles.copyBtn}
        >
          {copied ? <MobileIcon name="check" size={11} color={copiedColor} strokeWidth={2.3} /> : null}
          <Text style={[styles.copyBtnText, copied && styles.copyBtnTextCopied]}>
            {copied ? strings.copiedCode : strings.copyCode}
          </Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>
        <Text selectable style={styles.codeText}>
          {block.code.split("\n").map((line, lineIdx, arr) => {
            const tokens = tokenizeCodeLine(line, block.language);
            return (
              <Text key={lineIdx}>
                {tokens.map((tok, tokIdx) => {
                  const tokStyle =
                    tok.kind === "keyword"
                      ? styles.codeTokKeyword
                      : tok.kind === "string"
                        ? styles.codeTokString
                        : tok.kind === "comment"
                          ? styles.codeTokComment
                          : tok.kind === "number"
                            ? styles.codeTokNumber
                            : tok.kind === "property"
                              ? styles.codeTokProperty
                              : undefined;
                  return tokStyle ? (
                    <Text key={tokIdx} style={tokStyle}>
                      {tok.text}
                    </Text>
                  ) : (
                    tok.text
                  );
                })}
                {lineIdx < arr.length - 1 ? "\n" : ""}
              </Text>
            );
          })}
        </Text>
      </ScrollView>
    </View>
  );
}

export function MobileMarkdown({
  content,
  tone = "default",
  mentionAgents,
  resolveMediaUrl,
  authHeaders,
  onOpenLightbox,
  onOpenWorkspaceFile,
  onCopyCode,
  onGenerativeUiAction,
}: MobileMarkdownProps) {
  const palette = useHorizonPalette();
  const styles = useMemo(() => createStyles(palette, tone), [palette, tone]);
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);
  const folderContexts = useMemo(() => extractMessageFolderContexts(content), [content]);
  const ctx = useMemo<RenderInlineContext>(
    () => ({ styles, mentionAgents, folderContexts, onOpenWorkspaceFile }),
    [styles, mentionAgents, folderContexts, onOpenWorkspaceFile],
  );

  return (
    <View style={styles.root}>
      {blocks.map((block, idx) => {
        const key = `blk-${idx}`;
        switch (block.type) {
          case "spacer":
            return <View key={key} style={styles.spacer} />;

          case "hr":
            return <View key={key} style={styles.hr} />;

          case "code": {
            const langLower = block.language.trim().toLowerCase();
            if (langLower === "mermaid") {
              return (
                <MermaidBlockView
                  key={key}
                  code={block.code}
                  isStreaming={block.isStreaming}
                  onCopyCode={onCopyCode}
                />
              );
            }
            if (langLower === "chart" || langLower === "sapbot-chart") {
              return <MobileChartBlockView key={key} code={block.code} isStreaming={block.isStreaming} />;
            }
            if (langLower === "a2ui") {
              return (
                <MobileA2UiBlockView
                  key={key}
                  code={block.code}
                  palette={palette}
                  onAction={onGenerativeUiAction}
                />
              );
            }
            return (
              <CodeBlockView
                key={key}
                block={block}
                styles={styles}
                copiedColor={palette.emerald}
                onCopyCode={onCopyCode}
              />
            );
          }

          case "math":
            return (
              <View key={key} style={styles.mathBlock}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled>
                  <Text selectable style={styles.mathBlockText}>
                    {formatLatexToUnicode(block.expression)}
                  </Text>
                </ScrollView>
              </View>
            );

          case "heading": {
            const headingStyle =
              block.level === 1
                ? styles.h1
                : block.level === 2
                  ? styles.h2
                  : block.level === 3
                    ? styles.h3
                    : styles.h4;
            return (
              <Text key={key} selectable style={headingStyle}>
                {renderInlineText(block.text, key, ctx)}
              </Text>
            );
          }

          case "blockquote":
            return (
              <View key={key} style={styles.blockquote}>
                <Text selectable style={styles.blockquoteText}>
                  {renderInlineText(block.text, key, ctx)}
                </Text>
              </View>
            );

          case "list_item": {
            const indentStyle = block.indent > 0 ? { marginLeft: block.indent * 14 } : undefined;
            if (block.checked !== undefined) {
              return (
                <View key={key} style={[styles.taskRow, indentStyle]}>
                  <View style={[styles.taskBox, block.checked && styles.taskBoxChecked]}>
                    {block.checked ? (
                      <MobileIcon name="check" size={10} color={palette.dockActiveFg} strokeWidth={2.6} />
                    ) : null}
                  </View>
                  <Text
                    selectable
                    style={[styles.paragraph, styles.flexText, block.checked && styles.taskCheckedText]}
                  >
                    {renderInlineText(block.text, key, ctx)}
                  </Text>
                </View>
              );
            }
            const prefix = block.ordered ? `${block.marker ?? "1"}. ` : block.indent > 0 ? "◦ " : "• ";
            return (
              <Text key={key} selectable style={[styles.paragraph, indentStyle]}>
                {prefix}
                {renderInlineText(block.text, key, ctx)}
              </Text>
            );
          }

          case "table": {
            const colCount = Math.max(block.headers.length, ...block.rows.map((r) => r.length));
            return (
              <ScrollView
                key={key}
                horizontal
                showsHorizontalScrollIndicator
                nestedScrollEnabled
                style={styles.tableScroll}
              >
                <View style={styles.tableBox}>
                  <View style={styles.tableHeaderRow}>
                    {Array.from({ length: colCount }).map((_, colIdx) => (
                      <View key={`th-${colIdx}`} style={styles.tableCell}>
                        <Text selectable style={styles.tableHeaderText}>
                          {renderInlineText(block.headers[colIdx] ?? "", `${key}-th-${colIdx}`, ctx)}
                        </Text>
                      </View>
                    ))}
                  </View>
                  {block.rows.map((row, rowIdx) => (
                    <View
                      key={`tr-${rowIdx}`}
                      style={[styles.tableRow, rowIdx % 2 === 1 && styles.tableRowAlt]}
                    >
                      {Array.from({ length: colCount }).map((_, colIdx) => (
                        <View key={`td-${rowIdx}-${colIdx}`} style={styles.tableCell}>
                          <Text selectable style={styles.tableCellText}>
                            {renderInlineText(row[colIdx] ?? "", `${key}-td-${rowIdx}-${colIdx}`, ctx)}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            );
          }

          case "paragraph": {
            const tokens = parseInlineTokens(block.text);
            const images = extractBlockImages(tokens, resolveMediaUrl);
            const hasNonImageContent = tokens.some(
              (tok) => tok.type !== "image" && (tok.type !== "text" || tok.text.trim().length > 0),
            );
            return (
              <View key={key} style={styles.paragraphWrap}>
                {hasNonImageContent || images.length === 0 ? (
                  <Text selectable style={styles.paragraph}>
                    {renderInlineTokenList(tokens, key, ctx)}
                  </Text>
                ) : null}
                {images.map((img, imgIdx) => {
                  const imgNode = img.isAuthenticated ? (
                    <AuthenticatedImage
                      uri={img.uri}
                      headers={authHeaders ?? {}}
                      style={styles.inlineImage}
                    />
                  ) : (
                    <Image
                      source={{ uri: img.uri }}
                      accessibilityLabel={img.alt || undefined}
                      style={styles.inlineImage}
                      resizeMode="contain"
                    />
                  );
                  return onOpenLightbox ? (
                    <Pressable
                      key={`${key}-img-${imgIdx}`}
                      accessibilityLabel={img.alt || undefined}
                      onPress={() => onOpenLightbox(img.uri)}
                    >
                      {imgNode}
                    </Pressable>
                  ) : (
                    <View key={`${key}-img-${imgIdx}`}>{imgNode}</View>
                  );
                })}
              </View>
            );
          }
          default:
            return null;
        }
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
  const hrColor = isDarkBubble ? "rgba(255, 255, 255, 0.2)" : palette.borderStrong;
  const monoFont = Platform.OS === "ios" ? "Courier" : "monospace";

  return StyleSheet.create({
    root: { gap: 4 },
    spacer: { height: 4 },
    hr: {
      height: 1,
      backgroundColor: hrColor,
      marginVertical: 6,
    },
    paragraphWrap: { gap: 6 },
    paragraph: { color: fg, fontSize: 15, lineHeight: 21 },
    flexText: { flex: 1 },
    h1: { color: fg, fontSize: 18, fontWeight: "700", lineHeight: 24, marginTop: 2 },
    h2: { color: fg, fontSize: 16.5, fontWeight: "700", lineHeight: 22, marginTop: 2 },
    h3: { color: headingSecondary, fontSize: 15.5, fontWeight: "600", lineHeight: 21 },
    h4: {
      color: headingSecondary,
      fontSize: 14.5,
      fontWeight: "600",
      lineHeight: 20,
      opacity: 0.92,
    },
    bold: { fontWeight: "700", color: fg },
    italic: { fontStyle: "italic", color: fg },
    strikethrough: { textDecorationLine: "line-through", color: fg, opacity: 0.8 },
    link: {
      color: linkFg,
      textDecorationLine: "underline",
      fontWeight: "600",
    },
    workspaceLink: {
      color: linkFg,
      backgroundColor: inlineCodeBg,
      fontFamily: monoFont,
      fontSize: 13.5,
      textDecorationLine: "underline",
      fontWeight: "600",
    },
    inlineImage: {
      width: "100%",
      height: 180,
      borderRadius: 10,
      backgroundColor: palette.surface,
    },
    taskRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    taskBox: {
      width: 16,
      height: 16,
      marginTop: 3,
      borderRadius: 4,
      borderWidth: 1.5,
      borderColor: isDarkBubble ? "rgba(255, 255, 255, 0.5)" : palette.borderStrong,
      alignItems: "center",
      justifyContent: "center",
    },
    taskBoxChecked: {
      backgroundColor: palette.dockActiveBg,
      borderColor: palette.dockActiveBg,
    },
    taskCheckedText: {
      opacity: 0.72,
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
      gap: 6,
    },
    codeHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    codeLang: {
      color: palette.textMuted,
      fontSize: 10,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    copyBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    copyBtnText: {
      color: palette.textSecondary,
      fontSize: 10.5,
      fontWeight: "600",
    },
    copyBtnTextCopied: {
      color: palette.emerald,
    },
    codeText: {
      fontFamily: monoFont,
      color: palette.text,
      fontSize: 12.5,
      lineHeight: 18,
    },
    codeTokKeyword: {
      color: palette.violet,
      fontWeight: "600",
    },
    codeTokString: {
      color: palette.emerald,
    },
    codeTokComment: {
      color: palette.textMuted,
      fontStyle: "italic",
    },
    codeTokNumber: {
      color: palette.amber,
    },
    codeTokProperty: {
      color: palette.sky,
    },
    inlineMath: {
      fontFamily: monoFont,
      color: palette.sky,
      fontSize: 13.5,
      fontWeight: "600",
    },
    mathBlock: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginVertical: 5,
    },
    mathBlockText: {
      fontFamily: monoFont,
      color: palette.text,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: "600",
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
    mentionText: {
      color: tone === "onAccent" ? "#FFFFFF" : palette.sky,
      backgroundColor: tone === "onAccent" ? "rgba(255,255,255,0.18)" : "rgba(56, 189, 248, 0.16)",
      fontWeight: "700",
    },
  });
}
