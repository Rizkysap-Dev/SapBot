const SPOKEN_BLOCK_RE = /<spoken>[\s\S]*?<\/spoken>/gi;
const SPOKEN_OPEN_TAIL_RE = /<spoken>[\s\S]*$/i;
const SPOKEN_TAG_RE = /<\/?spoken>/gi;
const REFERENCE_DEF_OR_FOOTNOTE_RE = /^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S|\[\^[^\]\s]+\]/m;
const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;
const INDENTED_LINE_RE = /^(?:[ ]{2,}|\t)/;
const LIST_ITEM_RE = /^[ \t]{0,3}(?:[-*+]|\d+[.)])[ \t]+/;
const BLOCKQUOTE_RE = /^[ \t]{0,3}>/;

export interface StreamingMarkdownSplit {
  stableBlocks: string[];
  tailBlock: string;
}

/**
 * Strips spoken-only HUD directives from Markdown message text without losing
 * fallback content if a response consists solely of spoken markers.
 */
export function stripSpokenTags(content: string): string {
  return (
    content.replace(SPOKEN_BLOCK_RE, "").replace(SPOKEN_OPEN_TAIL_RE, "").trim() ||
    content.replace(SPOKEN_TAG_RE, "").trim()
  );
}

/**
 * Reference-style links (`[id]: url`) and footnotes (`[^1]`) span multiple
 * blocks; splitting across separate Markdown trees would break resolution.
 */
export function hasMarkdownReferenceDefinitions(markdown: string): boolean {
  return REFERENCE_DEF_OR_FOOTNOTE_RE.test(markdown);
}

function nextNonBlankLine(lines: string[], startIndex: number): string | null {
  for (let i = startIndex; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.trim().length > 0) return line;
  }
  return null;
}

function lastNonBlankLine(lines: string[]): string | null {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i] ?? "";
    if (line.trim().length > 0) return line;
  }
  return null;
}

function isClosingFence(line: string, fenceChar: "`" | "~", fenceLen: number): boolean {
  const trimmedStart = line.replace(/^[ \t]{0,3}/, "");
  if (!trimmedStart.startsWith(fenceChar)) return false;
  let count = 0;
  while (count < trimmedStart.length && trimmedStart[count] === fenceChar) {
    count += 1;
  }
  if (count < fenceLen) return false;
  return trimmedStart.slice(count).trim().length === 0;
}

/**
 * Splits Markdown into independent top-level blocks in O(n) while keeping
 * fenced code blocks, `$$` math blocks, loose/numbered lists, and blockquotes
 * intact so memoized completed blocks never re-parse during token streaming.
 */
export function splitMarkdownIntoTopLevelBlocks(markdown: string, minLengthForSplit = 320): string[] {
  if (!markdown) return [];
  if (markdown.length < minLengthForSplit || hasMarkdownReferenceDefinitions(markdown)) {
    return [markdown];
  }

  const normalized = markdown.includes("\r\n") ? markdown.replace(/\r\n/g, "\n") : markdown;
  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let currentLines: string[] = [];
  let currentHasList = false;
  let fence: { char: "`" | "~"; len: number } | null = null;
  let inDisplayMath = false;

  const flushCurrent = () => {
    if (currentLines.length === 0) return;
    const joined = currentLines.join("\n").trim();
    if (joined.length > 0) {
      blocks.push(joined);
    }
    currentLines = [];
    currentHasList = false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";

    if (fence) {
      currentLines.push(line);
      if (isClosingFence(line, fence.char, fence.len)) {
        fence = null;
      }
      continue;
    }

    if (inDisplayMath) {
      currentLines.push(line);
      if (line.trim().endsWith("$$")) {
        inDisplayMath = false;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "";
      const info = fenceMatch[2] ?? "";
      const fenceChar = (marker[0] === "~" ? "~" : "`") as "`" | "~";
      // CommonMark forbids backticks in backtick fence info strings; avoid false positives on inline ````code````.
      if (fenceChar === "~" || !info.includes("`")) {
        fence = { char: fenceChar, len: marker.length };
        currentLines.push(line);
        continue;
      }
    }

    const trimmed = line.trim();
    if (trimmed.startsWith("$$")) {
      const afterOpen = trimmed.slice(2);
      if (!afterOpen.includes("$$")) {
        inDisplayMath = true;
      }
      currentLines.push(line);
      continue;
    }

    if (trimmed.length === 0) {
      if (currentLines.length === 0) continue;
      const nextLine = nextNonBlankLine(lines, i + 1);
      if (!nextLine) {
        flushCurrent();
        break;
      }
      const prevLine = lastNonBlankLine(currentLines);
      const continuesList =
        INDENTED_LINE_RE.test(nextLine) ||
        (currentHasList && LIST_ITEM_RE.test(nextLine)) ||
        Boolean(prevLine && LIST_ITEM_RE.test(prevLine) && LIST_ITEM_RE.test(nextLine));
      const continuesBlockquote = Boolean(
        prevLine && BLOCKQUOTE_RE.test(prevLine) && BLOCKQUOTE_RE.test(nextLine),
      );
      if (continuesList || continuesBlockquote) {
        currentLines.push(line);
      } else {
        flushCurrent();
      }
      continue;
    }

    if (LIST_ITEM_RE.test(line)) {
      currentHasList = true;
    }
    currentLines.push(line);
  }

  flushCurrent();
  return blocks.length > 0 ? blocks : [markdown];
}

/**
 * Separates immutable completed blocks (`stableBlocks`) from the single
 * active block (`tailBlock`) during streaming, avoiding O(N^2) re-parsing.
 */
export function partitionStreamingMarkdown(
  markdown: string,
  isStreaming: boolean,
  minLengthForSplit = 320,
): StreamingMarkdownSplit {
  if (!markdown) {
    return { stableBlocks: [], tailBlock: "" };
  }
  const blocks = splitMarkdownIntoTopLevelBlocks(markdown, minLengthForSplit);
  if (blocks.length === 0) {
    return { stableBlocks: [], tailBlock: "" };
  }
  if (!isStreaming) {
    if (blocks.length <= 1) {
      return { stableBlocks: [], tailBlock: blocks[0] ?? markdown };
    }
    // Keep completed long messages split cleanly too so code/mermaid subtrees isolate updates.
    return {
      stableBlocks: blocks.slice(0, -1),
      tailBlock: blocks[blocks.length - 1] ?? "",
    };
  }
  // If the stream ended with a blank line outside an open code fence / math block,
  // freeze the just-completed block into `stableBlocks` immediately.
  const endsWithBlankSeparator = /\n[ \t]*\n[ \t]*$/.test(markdown);
  const lastBlock = blocks[blocks.length - 1] ?? "";
  const lastFenceOpenMatch = lastBlock.match(/^[ \t]{0,3}(`{3,}|~{3,})/m);
  let hasUnclosedFenceOrMath = false;
  if (lastFenceOpenMatch || lastBlock.includes("$$")) {
    let fence: { char: "`" | "~"; len: number } | null = null;
    let inMath = false;
    for (const line of lastBlock.split("\n")) {
      if (fence) {
        if (isClosingFence(line, fence.char, fence.len)) fence = null;
        continue;
      }
      if (inMath) {
        if (line.trim().endsWith("$$")) inMath = false;
        continue;
      }
      const m = FENCE_OPEN_RE.exec(line);
      if (m) {
        const marker = m[1] ?? "";
        const info = m[2] ?? "";
        const ch = (marker[0] === "~" ? "~" : "`") as "`" | "~";
        if (ch === "~" || !info.includes("`")) {
          fence = { char: ch, len: marker.length };
          continue;
        }
      }
      const tr = line.trim();
      if (tr.startsWith("$$") && !tr.slice(2).includes("$$")) {
        inMath = true;
      }
    }
    hasUnclosedFenceOrMath = fence !== null || inMath;
  }

  if (
    endsWithBlankSeparator &&
    !hasUnclosedFenceOrMath &&
    markdown.length >= minLengthForSplit &&
    !hasMarkdownReferenceDefinitions(markdown)
  ) {
    return { stableBlocks: blocks, tailBlock: "" };
  }
  if (blocks.length <= 1) {
    return { stableBlocks: [], tailBlock: lastBlock };
  }
  return {
    stableBlocks: blocks.slice(0, -1),
    tailBlock: lastBlock,
  };
}
