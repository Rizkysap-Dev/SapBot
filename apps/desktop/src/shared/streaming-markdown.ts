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

/** Returns true when content includes visible prose beyond `<spoken>` directives. */
export function hasNonSpokenMarkdownContent(content: string): boolean {
  return content.replace(SPOKEN_BLOCK_RE, "").replace(SPOKEN_OPEN_TAIL_RE, "").trim().length > 0;
}

export type StreamingBubbleStage = "idle" | "thinking" | "tool" | "writing";

export interface MessageStreamingUiState {
  stage: StreamingBubbleStage;
  hasVisibleContent: boolean;
  activeToolName: string | null;
  reasoningPreview: string;
}

/**
 * Computes the live indicator state for an assistant message bubble so users
 * always see whether the agent is thinking, running a tool, or writing text.
 */
export function resolveMessageStreamingUiState(input: {
  status: string;
  content: string;
  reasoning: string;
  toolCalls: ReadonlyArray<{ name: string; status: string }>;
}): MessageStreamingUiState {
  const isStreaming = input.status === "streaming";
  const hasVisibleContent = isStreaming
    ? hasNonSpokenMarkdownContent(input.content)
    : stripSpokenTags(input.content).length > 0;
  const activeTool = input.toolCalls.find((tc) => tc.status === "running");
  const trimmedReasoning = input.reasoning.trim();
  const reasoningPreview = trimmedReasoning ? trimmedReasoning.split(/\r?\n/).slice(-2).join(" ").trim() : "";

  if (!isStreaming) {
    return {
      stage: "idle",
      hasVisibleContent,
      activeToolName: null,
      reasoningPreview,
    };
  }
  if (activeTool) {
    return {
      stage: "tool",
      hasVisibleContent,
      activeToolName: activeTool.name,
      reasoningPreview,
    };
  }
  return {
    stage: hasVisibleContent ? "writing" : "thinking",
    hasVisibleContent,
    activeToolName: null,
    reasoningPreview,
  };
}

/**
 * Separates truly queued prompts (`status === "queued"`) from active running
 * prompts and determines whether a pre-stream Thinking card should appear.
 */
export function resolveChatThinkingAndQueueState<
  TQueue extends { status: string; threadId?: string },
  TMessage extends { role: string; status?: string },
>(input: {
  queueItems: ReadonlyArray<TQueue>;
  visibleMessages: ReadonlyArray<TMessage>;
  hasSelectedAgent: boolean;
  agentStatus?: string;
  selectedThreadId: string | null;
  isSendingMessage: boolean;
  isFilteredOrLoading: boolean;
}): {
  queuedPrompts: TQueue[];
  showPreStreamThinking: boolean;
} {
  const queuedPrompts = input.queueItems.filter((item) => item.status === "queued");
  const hasRunningQueueItem = input.queueItems.some(
    (item) =>
      item.status === "running" && (!input.selectedThreadId || item.threadId === input.selectedThreadId),
  );
  const lastVisible = input.visibleMessages[input.visibleMessages.length - 1];
  const hasStreamingAssistantMessage =
    lastVisible?.role === "assistant" && lastVisible.status === "streaming";
  const showPreStreamThinking =
    input.hasSelectedAgent &&
    !input.isFilteredOrLoading &&
    !hasStreamingAssistantMessage &&
    (input.isSendingMessage || input.agentStatus === "running" || hasRunningQueueItem);
  return { queuedPrompts, showPreStreamThinking };
}

export interface StepsAutoExpandInput {
  defaultExpandSteps: boolean;
  prevDefaultExpandSteps: boolean;
  prevStatus: string;
  currentStatus: string;
  hasSteps: boolean;
  hasErrorStep: boolean;
  prevShowSteps: boolean;
  userOverrode: boolean;
}

/**
 * Auto-expands tool/reasoning steps while a message is actively streaming and
 * auto-collapses them upon clean completion unless the user toggled manually
 * or enabled `defaultExpandSteps`.
 */
export function reduceStepsAutoExpand(input: StepsAutoExpandInput): {
  showSteps: boolean;
  userOverrode: boolean;
} {
  if (input.defaultExpandSteps !== input.prevDefaultExpandSteps) {
    return {
      showSteps: input.defaultExpandSteps || (input.currentStatus === "streaming" && input.hasSteps),
      userOverrode: false,
    };
  }
  if (input.defaultExpandSteps) {
    return { showSteps: true, userOverrode: input.userOverrode };
  }
  if (input.userOverrode) {
    return { showSteps: input.prevShowSteps, userOverrode: true };
  }
  if (input.currentStatus === "streaming") {
    return {
      showSteps: input.hasSteps ? true : input.prevShowSteps,
      userOverrode: false,
    };
  }
  if (input.prevStatus === "streaming") {
    const keepOpenForError = input.hasErrorStep || input.currentStatus === "error";
    return {
      showSteps: keepOpenForError,
      userOverrode: false,
    };
  }
  return { showSteps: input.prevShowSteps, userOverrode: false };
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

export const STEPS_LOG_DISPLAY_LIMITS = {
  maxToolCallsCollapsed: 25,
  maxToolInputChars: 800,
  maxToolOutputChars: 2400,
  maxReasoningChars: 12_000,
} as const;

export interface TruncatedDisplayText {
  text: string;
  truncated: boolean;
  hiddenChars: number;
}

/**
 * Enforces a display character budget on noisy tool/reasoning logs while reporting
 * how many characters were omitted so callers can offer an on-demand expand toggle.
 */
export function truncateTextForDisplay(
  value: string,
  maxChars: number,
  tailMode = false,
): TruncatedDisplayText {
  if (!value || maxChars <= 0 || value.length <= maxChars) {
    return { text: value, truncated: false, hiddenChars: 0 };
  }
  const hiddenChars = value.length - maxChars;
  if (tailMode) {
    return {
      text: `… (${hiddenChars} earlier chars hidden)\n${value.slice(-maxChars)}`,
      truncated: true,
      hiddenChars,
    };
  }
  return {
    text: `${value.slice(0, maxChars)}\n… (${hiddenChars} more chars)`,
    truncated: true,
    hiddenChars,
  };
}

export const THREAD_VIRTUALIZATION_THRESHOLD = 100;

export interface ThreadVirtualWindow {
  virtualized: boolean;
  startIndex: number;
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  totalHeightPx: number;
}

/**
 * Computes the visible slice and spacer heights for long chat threads so
 * threads beyond `threshold` items render only viewport-nearby messages.
 */
export function computeThreadVirtualWindow(input: {
  itemCount: number;
  heights: ReadonlyArray<number>;
  estimatedItemHeight?: number;
  scrollTop: number;
  viewportHeight: number;
  overscan?: number;
  threshold?: number;
  alwaysIncludeTailCount?: number;
}): ThreadVirtualWindow {
  const {
    itemCount,
    heights,
    estimatedItemHeight = 180,
    scrollTop,
    viewportHeight,
    overscan = 8,
    threshold = THREAD_VIRTUALIZATION_THRESHOLD,
    alwaysIncludeTailCount = 6,
  } = input;

  if (itemCount <= 0) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeightPx: 0,
    };
  }

  let totalHeightPx = 0;
  const offsets = new Array<number>(itemCount + 1);
  offsets[0] = 0;
  for (let i = 0; i < itemCount; i += 1) {
    const measured = heights[i];
    const h = typeof measured === "number" && measured > 0 ? measured : estimatedItemHeight;
    totalHeightPx += h;
    offsets[i + 1] = totalHeightPx;
  }

  if (itemCount <= threshold) {
    return {
      virtualized: false,
      startIndex: 0,
      endIndex: itemCount,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeightPx,
    };
  }

  const safeTop = Math.max(0, scrollTop);
  const safeViewport = Math.max(200, viewportHeight);
  const viewBottom = safeTop + safeViewport;

  let firstVisible = 0;
  while (firstVisible < itemCount - 1 && (offsets[firstVisible + 1] ?? 0) < safeTop) {
    firstVisible += 1;
  }

  let lastVisible = firstVisible;
  while (lastVisible < itemCount && (offsets[lastVisible] ?? 0) < viewBottom) {
    lastVisible += 1;
  }

  const startIndex = Math.max(0, firstVisible - overscan);
  let endIndex = Math.min(itemCount, lastVisible + overscan);
  if (endIndex >= itemCount - alwaysIncludeTailCount) {
    endIndex = itemCount;
  }

  const topSpacerPx = offsets[startIndex] ?? 0;
  const renderedEndOffset = offsets[endIndex] ?? totalHeightPx;
  const bottomSpacerPx = Math.max(0, totalHeightPx - renderedEndOffset);

  return {
    virtualized: true,
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    totalHeightPx,
  };
}
