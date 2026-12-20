import type { TurnHistoryEntry } from "./driver.js";

const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;
const HISTORY_BUDGET_RATIO = 0.55;
const CHARS_PER_TOKEN_CONSERVATIVE = 3.6;
const PER_MESSAGE_OVERHEAD_TOKENS = 12;
const DEFAULT_MIN_HISTORY_MESSAGES = 24;
const DEFAULT_MAX_HISTORY_MESSAGES = 160;
const ABSOLUTE_MIN_RECENT_MESSAGES = 6;

export interface HistoryWindowOptions {
  /** Model/compaction context window in tokens (defaults to 200k). */
  maxContextTokens?: number;
  /** Minimum trailing messages to try to preserve (defaults to 24). */
  minMessages?: number;
  /** Upper bound on history messages sent in a single request (defaults to 160). */
  maxMessages?: number;
}

export function estimateHistoryEntryTokens(entry: TurnHistoryEntry): number {
  const chars = entry.content?.length ?? 0;
  return Math.ceil(chars / CHARS_PER_TOKEN_CONSERVATIVE) + PER_MESSAGE_OVERHEAD_TOKENS;
}

/**
 * Selects trailing conversation history entries dynamically based on context token
 * budget instead of a hardcoded 24-message slice, preserving older non-compacted
 * context on large-window models while staying safely within token limits.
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
      ? Math.max(8_000, Math.floor(options.maxContextTokens))
      : DEFAULT_CONTEXT_WINDOW_TOKENS;
  const budgetTokens = Math.max(4_000, Math.floor(maxContextTokens * HISTORY_BUDGET_RATIO));
  const maxMessages = Math.max(1, Math.floor(options?.maxMessages ?? DEFAULT_MAX_HISTORY_MESSAGES));
  const minMessages = Math.max(
    1,
    Math.min(maxMessages, Math.floor(options?.minMessages ?? DEFAULT_MIN_HISTORY_MESSAGES)),
  );

  const selectedReversed: TurnHistoryEntry[] = [];
  let usedTokens = 0;

  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (selectedReversed.length >= maxMessages) {
      break;
    }
    const entry = history[i];
    if (!entry) continue;
    const entryTokens = estimateHistoryEntryTokens(entry);
    const wouldExceed = usedTokens + entryTokens > budgetTokens;

    if (wouldExceed) {
      // Always keep at least a minimal tail so the immediate exchange isn't lost,
      // and allow up to minMessages when they still fit comfortably under 80% of context.
      const hardCapTokens = Math.floor(maxContextTokens * 0.78);
      const withinMinGrace =
        selectedReversed.length < ABSOLUTE_MIN_RECENT_MESSAGES ||
        (selectedReversed.length < minMessages && usedTokens + entryTokens <= hardCapTokens);
      if (!withinMinGrace) {
        break;
      }
    }

    selectedReversed.push(entry);
    usedTokens += entryTokens;
  }

  selectedReversed.reverse();
  return selectedReversed;
}
