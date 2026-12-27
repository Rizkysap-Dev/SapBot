import type { TurnHistoryEntry } from "./driver.js";

const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;
const HISTORY_BUDGET_RATIO = 0.55;
const HARD_CAP_RATIO = 0.78;
const CHARS_PER_TOKEN_LATIN = 3.6;
const CHARS_PER_TOKEN_NON_LATIN = 1.4;
const PER_MESSAGE_OVERHEAD_TOKENS = 12;
const DEFAULT_MIN_HISTORY_MESSAGES = 24;
const DEFAULT_MAX_HISTORY_MESSAGES = 160;
const ABSOLUTE_MIN_RECENT_MESSAGES = 6;

export interface HistoryWindowOptions {
  /** Model/compaction context window in tokens (defaults to 200k). */
  maxContextTokens?: number;
  /** Tokens reserved for system prompt, tools, and model output. */
  reservedTokens?: number;
  /** Minimum trailing messages to try to preserve (defaults to 24). */
  minMessages?: number;
  /** Upper bound on history messages sent in a single request (defaults to 160). */
  maxMessages?: number;
}

/**
 * Estimates tokens conservatively, accounting for denser CJK / emoji / non-Latin scripts.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let latinChars = 0;
  let denseChars = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x024f) {
      latinChars += 1;
    } else {
      denseChars += 1;
    }
  }
  return Math.ceil(latinChars / CHARS_PER_TOKEN_LATIN + denseChars / CHARS_PER_TOKEN_NON_LATIN);
}

export function estimateHistoryEntryTokens(entry: TurnHistoryEntry): number {
  return estimateTextTokens(entry.content ?? "") + PER_MESSAGE_OVERHEAD_TOKENS;
}

function trimEntryToTokenCap(entry: TurnHistoryEntry, maxTokens: number): TurnHistoryEntry {
  const original = entry.content ?? "";
  const marker = `… [truncated from ${original.length} chars to fit context window]`;
  const targetTokens = Math.max(PER_MESSAGE_OVERHEAD_TOKENS + estimateTextTokens(marker) + 8, maxTokens);
  const contentTokenBudget = Math.max(
    8,
    targetTokens - PER_MESSAGE_OVERHEAD_TOKENS - estimateTextTokens(marker),
  );

  let acc = "";
  let tokensUsed = 0;
  for (const ch of original) {
    const cp = ch.codePointAt(0) ?? 0;
    const cost = cp <= 0x024f ? 1 / CHARS_PER_TOKEN_LATIN : 1 / CHARS_PER_TOKEN_NON_LATIN;
    if (tokensUsed + cost > contentTokenBudget) break;
    acc += ch;
    tokensUsed += cost;
  }

  return {
    ...entry,
    content: `${acc.trimEnd()}${marker}`,
  };
}

/**
 * Selects trailing conversation history entries dynamically based on context token
 * budget while enforcing an absolute token ceiling after reserving output/system space.
 * Oversized recent messages are trimmed in-memory with a clear reference marker instead
 * of overflowing the model context window.
 */
export function selectHistoryMessagesForContext(
  history: readonly TurnHistoryEntry[],
  options?: HistoryWindowOptions,
): TurnHistoryEntry[] {
  if (history.length === 0) {
    return [];
  }

  const maxContextTokens =
    options?.maxContextTokens && Number.isFinite(options.maxContextTokens) && options.maxContextTokens > 0
      ? Math.max(4_000, Math.floor(options.maxContextTokens))
      : DEFAULT_CONTEXT_WINDOW_TOKENS;
  const defaultReserved = Math.min(4_096, Math.floor(maxContextTokens * (1 - HARD_CAP_RATIO)));
  const reservedTokens =
    typeof options?.reservedTokens === "number" && Number.isFinite(options.reservedTokens)
      ? Math.max(0, Math.floor(options.reservedTokens))
      : defaultReserved;
  const hardCapTokens = Math.max(
    1_024,
    Math.min(Math.floor(maxContextTokens * HARD_CAP_RATIO), maxContextTokens - reservedTokens),
  );
  const budgetTokens = Math.min(
    hardCapTokens,
    Math.max(1_024, Math.floor(maxContextTokens * HISTORY_BUDGET_RATIO)),
  );
  const maxMessages = Math.max(1, Math.floor(options?.maxMessages ?? DEFAULT_MAX_HISTORY_MESSAGES));
  const minMessages = Math.max(
    1,
    Math.min(maxMessages, Math.floor(options?.minMessages ?? DEFAULT_MIN_HISTORY_MESSAGES)),
  );
  const recentTarget = Math.min(ABSOLUTE_MIN_RECENT_MESSAGES, maxMessages, history.length);

  const selectedReversed: TurnHistoryEntry[] = [];
  let usedTokens = 0;

  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (selectedReversed.length >= maxMessages) {
      break;
    }
    const entry = history[i];
    if (!entry) continue;
    const entryTokens = estimateHistoryEntryTokens(entry);
    const inRecentTail = selectedReversed.length < recentTarget;

    // Reserve a fair slice for remaining immediate tail messages when an individual message is jumbo
    if (inRecentTail && usedTokens + entryTokens > hardCapTokens) {
      const remainingSlots = Math.max(1, recentTarget - selectedReversed.length);
      const remainingBudget = hardCapTokens - usedTokens;
      const slotCap = Math.floor(remainingBudget / remainingSlots);
      if (slotCap < PER_MESSAGE_OVERHEAD_TOKENS + 32) {
        if (selectedReversed.length > 0) break;
      }
      const trimmed = trimEntryToTokenCap(entry, Math.max(64, slotCap));
      const trimmedTokens = estimateHistoryEntryTokens(trimmed);
      if (usedTokens + trimmedTokens <= hardCapTokens || selectedReversed.length === 0) {
        selectedReversed.push(trimmed);
        usedTokens += trimmedTokens;
      }
      continue;
    }

    if (usedTokens + entryTokens > hardCapTokens) {
      break;
    }

    const wouldExceedSoftBudget = usedTokens + entryTokens > budgetTokens;
    if (wouldExceedSoftBudget && !inRecentTail && selectedReversed.length >= minMessages) {
      break;
    }

    selectedReversed.push(entry);
    usedTokens += entryTokens;
  }

  selectedReversed.reverse();
  return selectedReversed;
}
