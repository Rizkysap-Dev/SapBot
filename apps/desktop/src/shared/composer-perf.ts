import type { Message } from "@sapbot/contracts";

export type StreamToolCall = Message["toolCalls"][number];

export interface DraftStorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DebouncedDraftStorage {
  scheduleWrite(key: string, value: string): void;
  flush(key?: string): void;
  cancel(key?: string): void;
  pendingCount(): number;
}

function getDefaultStorage(): DraftStorageBackend | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Coalesces rapid draft keystroke writes into debounced storage updates while
 * allowing immediate flush before navigation, submit, or unmount.
 */
export function createDebouncedDraftStorage(
  delayMs = 250,
  storageOverride?: DraftStorageBackend | null,
): DebouncedDraftStorage {
  const pendingValues = new Map<string, string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const commitKey = (key: string) => {
    const timer = timers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(key);
    }
    if (!pendingValues.has(key)) return;
    const value = pendingValues.get(key) ?? "";
    pendingValues.delete(key);
    const storage = storageOverride !== undefined ? storageOverride : getDefaultStorage();
    if (!storage) return;
    try {
      if (value) storage.setItem(key, value);
      else storage.removeItem(key);
    } catch {
      // Ignore storage quota / restricted context errors
    }
  };

  return {
    scheduleWrite(key: string, value: string) {
      pendingValues.set(key, value);
      const existing = timers.get(key);
      if (existing !== undefined) {
        clearTimeout(existing);
      }
      if (delayMs <= 0) {
        commitKey(key);
        return;
      }
      timers.set(
        key,
        setTimeout(() => {
          commitKey(key);
        }, delayMs),
      );
    },
    flush(key?: string) {
      if (key !== undefined) {
        commitKey(key);
        return;
      }
      for (const pendingKey of [...pendingValues.keys()]) {
        commitKey(pendingKey);
      }
    },
    cancel(key?: string) {
      if (key !== undefined) {
        const timer = timers.get(key);
        if (timer !== undefined) clearTimeout(timer);
        timers.delete(key);
        pendingValues.delete(key);
        return;
      }
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
      pendingValues.clear();
    },
    pendingCount() {
      return pendingValues.size;
    },
  };
}

/**
 * Schedules textarea height measurement at most once per animation frame
 * to prevent synchronous layout thrashing during fast typing bursts.
 */
export function createRafTextareaResizer() {
  let rafId: number | null = null;
  let lastHeightPx: number | null = null;

  return {
    schedule(el: HTMLTextAreaElement | null, maxHeightPx: number) {
      if (!el || typeof window === "undefined") return;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!el.isConnected) return;
        el.style.height = "auto";
        const nextHeight = Math.min(el.scrollHeight, maxHeightPx);
        el.style.height = `${nextHeight}px`;
        lastHeightPx = nextHeight;
      });
    },
    cancel() {
      if (rafId !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastHeightPx = null;
    },
    getLastHeightPx() {
      return lastHeightPx;
    },
  };
}

/**
 * Coalesces repeated scroll-to-bottom updates within a single animation frame
 * so burst ResizeObserver or stream delta updates perform at most one layout
 * read/write per frame.
 */
export function createRafScrollScheduler() {
  let rafId: number | null = null;

  const cancel = () => {
    if (
      rafId !== null &&
      typeof window !== "undefined" &&
      typeof window.cancelAnimationFrame === "function"
    ) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  return {
    schedule(scroller: HTMLElement | null, onAfterScroll?: (nextScrollTop: number) => void) {
      if (!scroller) return;
      if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
        scroller.scrollTop = scroller.scrollHeight;
        onAfterScroll?.(scroller.scrollTop);
        return;
      }
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (!scroller.isConnected) return;
        scroller.scrollTop = scroller.scrollHeight;
        onAfterScroll?.(scroller.scrollTop);
      });
    },
    cancel,
  };
}

export interface AccumulatedMessageDelta {
  resetText?: boolean;
  textDelta: string;
  reasoningDelta: string;
  toolCalls: StreamToolCall[];
}

export function accumulateMessageDelta(
  pendingByMessageId: Map<string, AccumulatedMessageDelta>,
  delta: {
    messageId: string;
    resetText?: boolean;
    textDelta?: string;
    reasoningDelta?: string;
    toolCall?: StreamToolCall;
  },
): void {
  const existing = pendingByMessageId.get(delta.messageId);
  if (!existing) {
    pendingByMessageId.set(delta.messageId, {
      ...(delta.resetText ? { resetText: true } : {}),
      textDelta: delta.textDelta ?? "",
      reasoningDelta: delta.reasoningDelta ?? "",
      toolCalls: delta.toolCall ? [delta.toolCall] : [],
    });
    return;
  }
  if (delta.resetText) {
    existing.resetText = true;
    existing.textDelta = "";
  }
  if (delta.textDelta) existing.textDelta += delta.textDelta;
  if (delta.reasoningDelta) existing.reasoningDelta += delta.reasoningDelta;
  if (delta.toolCall) {
    const idx = existing.toolCalls.findIndex((tc) => tc.id === delta.toolCall?.id);
    if (idx >= 0) {
      existing.toolCalls[idx] = delta.toolCall;
    } else {
      existing.toolCalls.push(delta.toolCall);
    }
  }
}

export function applyAccumulatedMessageDeltas(
  prev: Message[],
  pendingByMessageId: ReadonlyMap<string, AccumulatedMessageDelta>,
): Message[] {
  if (pendingByMessageId.size === 0 || prev.length === 0) return prev;
  let changed = false;
  const next = prev.map((msg) => {
    const delta = pendingByMessageId.get(msg.id);
    if (!delta) return msg;
    let nextToolCalls = msg.toolCalls;
    if (delta.toolCalls.length > 0) {
      nextToolCalls = [...msg.toolCalls];
      for (const incomingTool of delta.toolCalls) {
        const idx = nextToolCalls.findIndex((tc) => tc.id === incomingTool.id);
        if (idx >= 0) {
          nextToolCalls[idx] = incomingTool;
        } else {
          nextToolCalls.push(incomingTool);
        }
      }
    }
    changed = true;
    return {
      ...msg,
      ...(delta.resetText ? { blocks: [], attachments: [] } : {}),
      content: delta.resetText
        ? (delta.textDelta ?? "")
        : delta.textDelta
          ? msg.content + delta.textDelta
          : msg.content,
      reasoning: delta.reasoningDelta ? msg.reasoning + delta.reasoningDelta : msg.reasoning,
      toolCalls: nextToolCalls,
    };
  });
  return changed ? next : prev;
}

/**
 * Merges a freshly fetched latest message window with live in-memory messages for a thread.
 * Terminal server statuses (`completed`, `error`, `interrupted`) always override stale `streaming`
 * rows even when in-memory buffers held more delta text before a missed WebSocket event.
 */
export function mergeLoadedThreadMessages(
  loadedSlice: Message[],
  prev: Message[],
  targetThreadId: string,
  preserveConcurrent = false,
): Message[] {
  const liveForThread = prev.filter((m) => m.threadId === targetThreadId);
  if (liveForThread.length === 0) return loadedSlice;
  const liveById = new Map(liveForThread.map((m) => [m.id, m]));
  const merged = loadedSlice.map((m) => {
    const live = liveById.get(m.id);
    if (live && live.status !== "streaming" && (m.status === "streaming" || live.updatedAt > m.updatedAt))
      return live;
    if (
      m.status === "streaming" &&
      live?.status === "streaming" &&
      (live.content.length > m.content.length ||
        live.reasoning.length > m.reasoning.length ||
        live.toolCalls.length > m.toolCalls.length)
    ) {
      return live;
    }
    return m;
  });
  const seenIds = new Set(merged.map((m) => m.id));
  const oldestLoadedCreatedAt = loadedSlice[0]?.createdAt;
  const earlierPreserved: Message[] = [];
  const trailingStreaming: Message[] = [];
  for (const live of liveForThread) {
    if (seenIds.has(live.id)) continue;
    if (oldestLoadedCreatedAt && live.createdAt < oldestLoadedCreatedAt) {
      earlierPreserved.push(live);
    } else if (preserveConcurrent || live.status === "streaming") {
      trailingStreaming.push(live);
    }
  }
  return earlierPreserved.length === 0 && trailingStreaming.length === 0
    ? merged
    : [...earlierPreserved, ...merged, ...trailingStreaming];
}

export function hasStaleStreamingMessage(
  messages: readonly Message[],
  threadId: string | null,
  excludeMessageId?: string,
): boolean {
  if (!threadId) return false;
  return messages.some(
    (m) => m.threadId === threadId && m.id !== excludeMessageId && m.status === "streaming",
  );
}
