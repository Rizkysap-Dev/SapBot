export interface ChatScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface ChatAutoScrollState {
  pinnedToBottom: boolean;
  lastScrollTop: number;
  lastScrollHeight: number;
  programmaticUntilMs: number;
}

export interface ChatScrollUpdateResult {
  pinnedToBottom: boolean;
  shouldCancelScheduled: boolean;
  shouldSnapToBottom: boolean;
  showScrollToBottom: boolean;
}

export const DEFAULT_REPIN_THRESHOLD_PX = 24;
export const DEFAULT_SHOW_BUTTON_MIN_OVERFLOW_PX = 80;
export const DEFAULT_PROGRAMMATIC_GUARD_MS = 180;

export function createChatAutoScrollState(initialPinned = true): ChatAutoScrollState {
  return {
    pinnedToBottom: initialPinned,
    lastScrollTop: 0,
    lastScrollHeight: 0,
    programmaticUntilMs: 0,
  };
}

export function getDistanceFromBottom(metrics: ChatScrollMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight);
}

/**
 * Immediately unpins auto-scroll on ANY upward wheel gesture (even 1px while at the exact bottom),
 * preventing the scroll-fighting / bouncing loop when streaming or resizing.
 */
export function handleUserWheelUp(
  state: ChatAutoScrollState,
  deltaY: number,
  metrics?: ChatScrollMetrics,
): { unpinned: boolean; shouldCancelScheduled: boolean; showScrollToBottom: boolean } {
  if (deltaY >= 0) {
    return {
      unpinned: false,
      shouldCancelScheduled: false,
      showScrollToBottom: false,
    };
  }
  state.pinnedToBottom = false;
  state.programmaticUntilMs = 0;
  const hasOverflow = metrics
    ? metrics.scrollHeight > metrics.clientHeight + DEFAULT_SHOW_BUTTON_MIN_OVERFLOW_PX
    : false;
  return {
    unpinned: true,
    shouldCancelScheduled: true,
    showScrollToBottom: hasOverflow,
  };
}

/**
 * Immediately unpins auto-scroll on upward touch drag or upward keyboard navigation
 * (ArrowUp / PageUp / Home).
 */
export function handleUserScrollIntentUp(state: ChatAutoScrollState): void {
  state.pinnedToBottom = false;
  state.programmaticUntilMs = 0;
}

/**
 * Records a programmatic snap-to-bottom so the immediate async `scroll` event fired by the browser
 * is never mistaken for a user scroll-up, while still allowing any upward wheel gesture to cancel immediately.
 */
export function markProgrammaticSnap(
  state: ChatAutoScrollState,
  metrics: ChatScrollMetrics,
  nowMs: number = Date.now(),
  guardMs: number = DEFAULT_PROGRAMMATIC_GUARD_MS,
): number {
  const targetTop = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
  state.pinnedToBottom = true;
  state.lastScrollTop = targetTop;
  state.lastScrollHeight = metrics.scrollHeight;
  state.programmaticUntilMs = nowMs + guardMs;
  return targetTop;
}

/**
 * Processes a DOM `scroll` event cleanly without:
 * - fighting the user when they scroll up near the bottom, OR
 * - falsely unpinning / popping "Latest messages" when streaming text, tool outputs,
 *   or bottom bars grow `scrollHeight` or shrink `clientHeight`.
 */
export function handleScrollUpdate(
  state: ChatAutoScrollState,
  metrics: ChatScrollMetrics,
  nowMs: number = Date.now(),
  options?: {
    suppressRePin?: boolean;
    repinThresholdPx?: number;
    showButtonMinOverflowPx?: number;
  },
): ChatScrollUpdateResult {
  const repinThresholdPx = options?.repinThresholdPx ?? DEFAULT_REPIN_THRESHOLD_PX;
  const minOverflowPx = options?.showButtonMinOverflowPx ?? DEFAULT_SHOW_BUTTON_MIN_OVERFLOW_PX;
  const distanceFromBottom = getDistanceFromBottom(metrics);
  const scrolledUp = metrics.scrollTop < state.lastScrollTop - 2;
  const scrolledDown = metrics.scrollTop > state.lastScrollTop + 1;
  const dragged =
    state.lastScrollHeight === metrics.scrollHeight && state.lastScrollTop - metrics.scrollTop > 24;
  const inProgrammaticWindow = !dragged && nowMs < state.programmaticUntilMs;
  const hasOverflow = metrics.scrollHeight > metrics.clientHeight + minOverflowPx;

  state.lastScrollTop = metrics.scrollTop;
  state.lastScrollHeight = metrics.scrollHeight;

  if (state.pinnedToBottom) {
    if (!inProgrammaticWindow && scrolledUp && distanceFromBottom > 8) {
      // User moved scrollbar thumb upward (or momentum-scrolled up away from bottom)
      state.pinnedToBottom = false;
      state.programmaticUntilMs = 0;
      return {
        pinnedToBottom: false,
        shouldCancelScheduled: true,
        shouldSnapToBottom: false,
        showScrollToBottom: hasOverflow && distanceFromBottom > repinThresholdPx,
      };
    }

    // Content grew or viewport shrank while pinned — stay locked to bottom cleanly!
    return {
      pinnedToBottom: true,
      shouldCancelScheduled: false,
      shouldSnapToBottom: distanceFromBottom > 2,
      showScrollToBottom: false,
    };
  }

  // Currently unpinned (user scrolled up to read history)
  if (
    !options?.suppressRePin &&
    distanceFromBottom <= repinThresholdPx &&
    (scrolledDown || distanceFromBottom <= 4)
  ) {
    state.pinnedToBottom = true;
    return {
      pinnedToBottom: true,
      shouldCancelScheduled: false,
      shouldSnapToBottom: false,
      showScrollToBottom: false,
    };
  }

  return {
    pinnedToBottom: false,
    shouldCancelScheduled: false,
    shouldSnapToBottom: false,
    showScrollToBottom: hasOverflow && distanceFromBottom > repinThresholdPx,
  };
}
