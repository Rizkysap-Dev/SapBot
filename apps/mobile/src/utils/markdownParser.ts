export type MarkdownBlock =
  | { type: "spacer" }
  | { type: "hr" }
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: "code"; language: string; code: string; isStreaming: boolean }
  | { type: "blockquote"; text: string }
  | {
      type: "list_item";
      ordered: boolean;
      marker?: string;
      indent: number;
      checked?: boolean;
      text: string;
    }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "math"; expression: string }
  | { type: "paragraph"; text: string };

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "math"; expression: string }
  | { type: "bold"; children: InlineToken[] }
  | { type: "italic"; children: InlineToken[] }
  | { type: "strikethrough"; children: InlineToken[] }
  | {
      type: "link";
      label: string;
      url: string;
      safeUrl: string | null;
      workspacePath: string | null;
    }
  | {
      type: "image";
      alt: string;
      url: string;
      safeUrl: string | null;
      workspacePath?: string;
      mediaPath?: string;
    };

export function getSafeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function getSafeImageUrl(rawUrl: string): {
  safeUrl: string | null;
  workspacePath: string | null;
  mediaPath: string | null;
} {
  const trimmed = rawUrl.trim();
  const ws = parseWorkspaceUrl(trimmed);
  if (ws) {
    if (/\.(?:svg|svgz)(?:\?|$)/i.test(ws)) {
      return { safeUrl: null, workspacePath: null, mediaPath: null };
    }
    return { safeUrl: null, workspacePath: ws, mediaPath: null };
  }
  if (/^sapbot-media:/i.test(trimmed)) {
    const rel = trimmed.slice("sapbot-media:".length).trim().replace(/^\/+/, "");
    if (!rel || rel.includes("..") || rel.includes("\0") || /\.(?:svg|svgz)(?:\?|$)/i.test(rel)) {
      return { safeUrl: null, workspacePath: null, mediaPath: null };
    }
    return { safeUrl: null, workspacePath: null, mediaPath: rel };
  }
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return { safeUrl: trimmed, workspacePath: null, mediaPath: null };
  }
  const ext = getSafeExternalUrl(trimmed);
  if (!ext) {
    return { safeUrl: null, workspacePath: null, mediaPath: null };
  }
  try {
    const parsed = new URL(ext);
    if (/\.(?:svg|svgz)$/i.test(parsed.pathname)) {
      return { safeUrl: null, workspacePath: null, mediaPath: null };
    }
  } catch {
    return { safeUrl: null, workspacePath: null, mediaPath: null };
  }
  return { safeUrl: ext, workspacePath: null, mediaPath: null };
}

export function parseWorkspaceUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!/^workspace:/i.test(trimmed)) return null;
  const rawPath = trimmed
    .slice("workspace:".length)
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
  if (!rawPath || rawPath.includes("\0")) return null;
  const segments = rawPath.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) return null;
  return rawPath;
}

/**
 * Extract a local or workspace file target from a Markdown link URL (`workspace:`, `file:///`, `/abs/path`, or relative file paths)
 * without relaxing `<img src>` validation in `parseWorkspaceUrl`.
 */
export function parseWorkspaceLinkTarget(rawUrl: string): string | null {
  const direct = parseWorkspaceUrl(rawUrl);
  if (direct) return direct;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes("\0") || trimmed.startsWith("#")) return null;
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "file:") return null;
      if (parsed.hostname && parsed.hostname.toLowerCase() !== "localhost") {
        return null;
      }
      return decodeURIComponent(parsed.pathname);
    } catch {
      return null;
    }
  }
  if (
    /^(?:https?|mailto|javascript|vbscript|data|blob|sapbot-media):/i.test(trimmed) ||
    trimmed.includes("://")
  ) {
    return null;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return null;
  }
  const normalized = trimmed.replace(/^\.\//, "");
  if (!normalized || normalized.split(/[\\/]+/).some((seg) => seg === "..")) {
    return null;
  }
  return normalized;
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length >= 3;
}

function parseTableCells(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.slice(1, -1);
  return stripped.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = parseTableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}

function computeIndentLevel(leadingWhitespace: string): number {
  let spaces = 0;
  for (const ch of leadingWhitespace) {
    spaces += ch === "\t" ? 2 : 1;
  }
  return Math.min(4, Math.floor(spaces / 2));
}

export function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const normalized = content.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    const fenceOpen = line.match(/^\s{0,3}```(.*)$/);
    if (fenceOpen) {
      const rest = fenceOpen[1] ?? "";
      // Handle single-line fenced snippet such as ```const x = 1```
      if (rest.length >= 3 && rest.endsWith("```") && !rest.slice(0, -3).includes("```")) {
        blocks.push({
          type: "code",
          language: "",
          code: rest.slice(0, -3),
          isStreaming: false,
        });
        i += 1;
        continue;
      }

      const language = rest.trim();
      const codeLines: string[] = [];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i] ?? "";
        if (/^\s{0,3}```\s*$/.test(nextLine)) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(nextLine);
        i += 1;
      }
      blocks.push({
        type: "code",
        language,
        code: codeLines.join("\n").trimEnd(),
        isStreaming: !closed,
      });
      continue;
    }

    // Display math block: $$ ... $$
    if (trimmed.startsWith("$$")) {
      const rest = trimmed.slice(2).trim();
      if (rest.endsWith("$$") && rest.length > 2) {
        blocks.push({ type: "math", expression: rest.slice(0, -2).trim() });
        i += 1;
        continue;
      }
      const mathLines: string[] = [];
      if (rest) mathLines.push(rest);
      let j = i + 1;
      let closedMath = false;
      while (j < lines.length) {
        const nextLine = (lines[j] ?? "").trim();
        if (nextLine === "$$" || nextLine.endsWith("$$")) {
          const beforeEnd = nextLine.slice(0, -2).trim();
          if (beforeEnd) mathLines.push(beforeEnd);
          closedMath = true;
          j += 1;
          break;
        }
        mathLines.push(lines[j] ?? "");
        j += 1;
      }
      if (closedMath) {
        blocks.push({ type: "math", expression: mathLines.join(" ").trim() });
        i = j;
        continue;
      }
    }

    if (isTableRow(trimmed) && i + 1 < lines.length && isTableSeparator((lines[i + 1] ?? "").trim())) {
      const headers = parseTableCells(trimmed);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow((lines[i] ?? "").trim())) {
        rows.push(parseTableCells(lines[i] ?? ""));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    if (!trimmed) {
      blocks.push({ type: "spacer" });
      i += 1;
      continue;
    }

    if (/^([-*_])(?:\s*\1){2,}$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 1;
      blocks.push({
        type: "heading",
        level: Math.min(6, Math.max(1, level)) as 1 | 2 | 3 | 4 | 5 | 6,
        text: headingMatch[2] ?? "",
      });
      i += 1;
      continue;
    }

    if (trimmed.startsWith("> ") || trimmed === ">") {
      blocks.push({
        type: "blockquote",
        text: trimmed === ">" ? "" : trimmed.slice(2),
      });
      i += 1;
      continue;
    }

    const taskMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      blocks.push({
        type: "list_item",
        ordered: false,
        indent: computeIndentLevel(taskMatch[1] ?? ""),
        checked: (taskMatch[2] ?? "").toLowerCase() === "x",
        text: taskMatch[3] ?? "",
      });
      i += 1;
      continue;
    }

    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      blocks.push({
        type: "list_item",
        ordered: false,
        indent: computeIndentLevel(bulletMatch[1] ?? ""),
        text: bulletMatch[2] ?? "",
      });
      i += 1;
      continue;
    }

    const orderedMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      blocks.push({
        type: "list_item",
        ordered: true,
        marker: orderedMatch[2] ?? "1",
        indent: computeIndentLevel(orderedMatch[1] ?? ""),
        text: orderedMatch[3] ?? "",
      });
      i += 1;
      continue;
    }

    blocks.push({ type: "paragraph", text: line });
    i += 1;
  }

  return blocks;
}

function findBalancedParenEnd(text: string, openParenIdx: number): number {
  if (text[openParenIdx] !== "(") return -1;
  let depth = 1;
  for (let i = openParenIdx + 1; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (ch === "\n" || ch === "\r") {
      return -1;
    }
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingDelimiter(text: string, startIdx: number, delim: string): number {
  let idx = startIdx;
  while (idx < text.length) {
    const ch = text[idx] ?? "";
    if (ch === "\n") return -1;
    if (text.startsWith(delim, idx)) {
      if (delim === "*" && text.startsWith("**", idx)) {
        idx += 2;
        continue;
      }
      if (idx > startIdx && !/\s/.test(text[idx - 1] ?? "")) {
        return idx;
      }
    }
    idx += 1;
  }
  return -1;
}

function isWordBoundaryBefore(text: string, idx: number): boolean {
  if (idx === 0) return true;
  const prev = text[idx - 1] ?? "";
  return /[\s(["']/.test(prev);
}

function isWordBoundaryAfter(text: string, idxAfter: number): boolean {
  if (idxAfter >= text.length) return true;
  const next = text[idxAfter] ?? "";
  return /[\s.,;:!?)\]"']/.test(next);
}

export function parseInlineTokens(text: string, depth = 0): InlineToken[] {
  const tokens: InlineToken[] = [];
  let plainStart = 0;
  let i = 0;

  const flushPlain = (endIdx: number) => {
    if (endIdx > plainStart) {
      const slice = text.slice(plainStart, endIdx);
      const last = tokens[tokens.length - 1];
      if (last && last.type === "text") {
        last.text += slice;
      } else {
        tokens.push({ type: "text", text: slice });
      }
    }
  };

  while (i < text.length) {
    const ch = text[i] ?? "";

    // Inline code: `...`
    if (ch === "`") {
      const closeIdx = text.indexOf("`", i + 1);
      if (closeIdx > i + 1) {
        const inner = text.slice(i + 1, closeIdx);
        if (!inner.includes("\n")) {
          flushPlain(i);
          tokens.push({ type: "code", text: inner });
          i = closeIdx + 1;
          plainStart = i;
          continue;
        }
      }
      i += 1;
      continue;
    }

    // Inline image: ![alt](url)
    if (ch === "!" && text[i + 1] === "[") {
      const closeBracket = text.indexOf("](", i + 2);
      if (closeBracket >= i + 2) {
        const alt = text.slice(i + 2, closeBracket);
        if (!alt.includes("\n") && !alt.includes("]")) {
          const urlEnd = findBalancedParenEnd(text, closeBracket + 1);
          if (urlEnd > closeBracket + 2) {
            const url = text.slice(closeBracket + 2, urlEnd);
            const imgSource = getSafeImageUrl(url);
            flushPlain(i);
            tokens.push({
              type: "image",
              alt,
              url,
              safeUrl: imgSource.safeUrl,
              ...(imgSource.workspacePath ? { workspacePath: imgSource.workspacePath } : {}),
              ...(imgSource.mediaPath ? { mediaPath: imgSource.mediaPath } : {}),
            });
            i = urlEnd + 1;
            plainStart = i;
            continue;
          }
        }
      }
      i += 1;
      continue;
    }

    // Markdown link: [label](url)
    if (ch === "[") {
      const closeBracket = text.indexOf("](", i + 1);
      if (closeBracket > i + 1) {
        const label = text.slice(i + 1, closeBracket);
        if (!label.includes("\n") && !label.includes("]")) {
          const urlEnd = findBalancedParenEnd(text, closeBracket + 1);
          if (urlEnd > closeBracket + 2) {
            const rawLinkUrl = text.slice(closeBracket + 2, urlEnd).trim();
            const url =
              rawLinkUrl.startsWith("<") && rawLinkUrl.endsWith(">")
                ? rawLinkUrl.slice(1, -1).trim()
                : rawLinkUrl;
            const workspacePath = parseWorkspaceLinkTarget(url);
            const safeUrl = workspacePath ? null : getSafeExternalUrl(url);
            flushPlain(i);
            tokens.push({
              type: "link",
              label,
              url,
              safeUrl,
              workspacePath,
            });
            i = urlEnd + 1;
            plainStart = i;
            continue;
          }
        }
      }
      i += 1;
      continue;
    }

    // Inline math: $expr$ (guarded so standalone prices like "$100" remain plain text)
    if (ch === "$" && text[i + 1] !== "$" && !/\s/.test(text[i + 1] ?? "")) {
      const closeIdx = findClosingDelimiter(text, i + 1, "$");
      if (closeIdx > i + 1) {
        const inner = text.slice(i + 1, closeIdx);
        const looksLikeMath =
          /[\\^_=+\-*/<>]|alpha|beta|gamma|theta|sigma|sum|frac|sqrt/i.test(inner) &&
          !/^\d[\d,.\s]*$/.test(inner.trim());
        if (looksLikeMath && !/\s/.test(inner.at(-1) ?? "")) {
          flushPlain(i);
          tokens.push({ type: "math", expression: inner });
          i = closeIdx + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // Strikethrough: ~~text~~
    if (text.startsWith("~~", i) && !/\s/.test(text[i + 2] ?? "")) {
      const closeIdx = findClosingDelimiter(text, i + 2, "~~");
      if (closeIdx > i + 2) {
        const inner = text.slice(i + 2, closeIdx);
        flushPlain(i);
        tokens.push({
          type: "strikethrough",
          children: depth < 3 ? parseInlineTokens(inner, depth + 1) : [{ type: "text", text: inner }],
        });
        i = closeIdx + 2;
        plainStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Bold: **text**
    if (text.startsWith("**", i) && !/\s/.test(text[i + 2] ?? "")) {
      const closeIdx = findClosingDelimiter(text, i + 2, "**");
      if (closeIdx > i + 2) {
        const inner = text.slice(i + 2, closeIdx);
        flushPlain(i);
        tokens.push({
          type: "bold",
          children: depth < 3 ? parseInlineTokens(inner, depth + 1) : [{ type: "text", text: inner }],
        });
        i = closeIdx + 2;
        plainStart = i;
        continue;
      }
      i += 2;
      continue;
    }

    // Italic: *text*
    if (ch === "*" && text[i + 1] !== "*" && !/\s/.test(text[i + 1] ?? "")) {
      const closeIdx = findClosingDelimiter(text, i + 1, "*");
      if (closeIdx > i + 1) {
        const inner = text.slice(i + 1, closeIdx);
        flushPlain(i);
        tokens.push({
          type: "italic",
          children: depth < 3 ? parseInlineTokens(inner, depth + 1) : [{ type: "text", text: inner }],
        });
        i = closeIdx + 1;
        plainStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    // Italic: _text_ (word-boundary guarded so snake_case stays plain)
    if (ch === "_" && isWordBoundaryBefore(text, i) && !/[\s_]/.test(text[i + 1] ?? "")) {
      let closeIdx = -1;
      for (let j = i + 1; j < text.length; j += 1) {
        if (text[j] === "\n") break;
        if (text[j] === "_" && !/\s/.test(text[j - 1] ?? "") && isWordBoundaryAfter(text, j + 1)) {
          closeIdx = j;
          break;
        }
      }
      if (closeIdx > i + 1) {
        const inner = text.slice(i + 1, closeIdx);
        flushPlain(i);
        tokens.push({
          type: "italic",
          children: depth < 3 ? parseInlineTokens(inner, depth + 1) : [{ type: "text", text: inner }],
        });
        i = closeIdx + 1;
        plainStart = i;
        continue;
      }
      i += 1;
      continue;
    }

    i += 1;
  }

  flushPlain(text.length);
  return tokens;
}

export function isVideoAttachment(name?: string, mimeType?: string): boolean {
  const mime = mimeType?.trim().toLowerCase() ?? "";
  if (mime.startsWith("video/")) return true;
  const cleanName = name?.trim().toLowerCase() ?? "";
  return /\.(?:mp4|m4v|mov|webm|mkv|ogv)$/iu.test(cleanName);
}

export function isMarkdownFile(name?: string, contentType?: string, pathStr?: string): boolean {
  const mime = contentType?.trim().toLowerCase() ?? "";
  if (mime.includes("markdown")) return true;
  return [name, pathStr].some((candidate) => {
    const clean = (candidate || "").trim().toLowerCase();
    return /\.(?:md|markdown|mdx)(?:\?|$)/iu.test(clean);
  });
}

export function isPdfAttachment(name?: string, contentType?: string, pathStr?: string): boolean {
  const mime = contentType?.trim().toLowerCase() ?? "";
  if (mime.includes("pdf")) return true;
  return [name, pathStr].some((candidate) => {
    const clean = (candidate || "").trim().toLowerCase();
    return /\.pdf(?:\?|$)/iu.test(clean);
  });
}

const INLINE_DOC_MEDIA_EXT_RE =
  /\.(?:md|markdown|mdx|txt|json|ya?ml|csv|tsv|log|pdf|png|jpe?g|webp|gif|bmp|avif|mp4|m4v|mov|webm|mkv|mp3|wav|m4a|ogg|srt|vtt|html?|xml|toml|ini|env)$/iu;
const INLINE_PATH_CODE_EXT_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|py|sh|zsh|bash|sql|css|scss|go|rs|java|kt|swift|rb|php|c|cpp|h|hpp)$/iu;

/**
 * Resolves whether an inline backtick code span represents a workspace/shared file target.
 * Bare code filenames without `/` (like `index.ts`) intentionally return `null`.
 */
export function resolveInlineFileChipTarget(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 260 || /[\r\n\0]/.test(trimmed)) return null;
  if (/^(?:https?|mailto|javascript|data):/i.test(trimmed) || trimmed.includes("://")) return null;
  const cleaned = trimmed.replace(/^['"`]+|['"`]+$/g, "").replace(/^\.\//, "");
  if (!cleaned || cleaned.endsWith("/")) return null;
  if (cleaned.split(/[\\/]+/).some((seg) => seg === "..")) return null;
  const hasSlash = cleaned.includes("/");
  if (INLINE_DOC_MEDIA_EXT_RE.test(cleaned)) {
    return cleaned;
  }
  if (hasSlash && INLINE_PATH_CODE_EXT_RE.test(cleaned)) {
    return cleaned;
  }
  return null;
}

/**
 * Extracts folder paths mentioned in a message (e.g. `/data/sapbot/SapBot/Shared/foo/` or `Shared/foo/`)
 * so bare inline file chips like `README_FACT_SUMMARY.md` can resolve their parent folder automatically.
 */
export function extractMessageFolderContexts(content: string): string[] {
  if (!content) return [];
  const folders: string[] = [];
  const seen = new Set<string>();
  const rx =
    /(?:^|[\s(`"'])((?:\/[A-Za-z0-9._-]*[A-Za-z0-9_-](?:\/[A-Za-z0-9._-]*[A-Za-z0-9_-])+|Shared\/[A-Za-z0-9._-]*[A-Za-z0-9_-](?:\/[A-Za-z0-9._-]*[A-Za-z0-9_-])*))\/?(?=[\s)`"',.:;!?]|$)/gu;
  for (const match of content.matchAll(rx)) {
    const raw = (match[1] ?? "").replace(/\/+$/, "");
    if (!raw || raw.includes("..")) continue;
    // Skip paths that clearly end with a file extension
    if (INLINE_DOC_MEDIA_EXT_RE.test(raw) || INLINE_PATH_CODE_EXT_RE.test(raw)) continue;
    if (!seen.has(raw)) {
      seen.add(raw);
      folders.push(raw);
    }
  }
  return folders;
}

export function buildCandidateFilePaths(target: string, folderContexts: readonly string[]): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const push = (p: string) => {
    const norm = p.replace(/\/{2,}/g, "/");
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      candidates.push(norm);
    }
  };
  if (target.startsWith("/")) {
    push(target);
    return candidates;
  }
  if (!target.includes("/")) {
    for (const dir of folderContexts) {
      push(`${dir}/${target}`);
    }
  }
  push(target);
  if (!target.startsWith("Shared/")) {
    push(`Shared/${target}`);
  }
  return candidates;
}
