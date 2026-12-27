// Page order is authoritative for equal timestamps. Keep live edits that
// arrived after the read started, including reactions on existing messages.
export function mergeHistoryPage<T extends { id: string; createdAt: string }>(
  page: readonly T[],
  current: readonly T[],
  atRequest: readonly T[],
): T[] {
  const previous = new Map(atRequest.map((m) => [m.id, m]));
  const merged = new Map(page.map((m) => [m.id, m]));
  for (const row of current) {
    if (!merged.has(row.id) || previous.get(row.id) !== row) merged.set(row.id, row);
  }
  return Array.from(merged.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

// Legacy servers send unnumbered events. Each socket owns a fresh cursor.
export function createStreamCursor() {
  let previous: number | undefined;
  return (sequence: unknown) => {
    if (typeof sequence !== "number") return true;
    if (previous !== undefined && sequence !== previous + 1) return false;
    previous = sequence;
    return true;
  };
}

/**
 * Selects the authoritative checkpoint to display per message across ASC/DESC lists
 * and restore/undo-restore safety-checkpoint chains.
 */
export function selectDisplayCheckpointByMessage<
  T extends {
    id: string;
    messageId: string;
    createdAt: string;
    restoredAt?: string | null;
    restoredSafetyCheckpointId?: string | null;
  },
>(checkpoints: readonly T[]): Record<string, T> {
  const byMessage = new Map<string, T[]>();
  for (const cp of checkpoints) {
    const group = byMessage.get(cp.messageId);
    if (group) group.push(cp);
    else byMessage.set(cp.messageId, [cp]);
  }
  const result: Record<string, T> = {};
  for (const [messageId, list] of byMessage.entries()) {
    const newestFirst = [...list].sort((a, b) =>
      b.createdAt === a.createdAt ? 0 : b.createdAt > a.createdAt ? 1 : -1,
    );
    const byId = new Map(newestFirst.map((cp) => [cp.id, cp]));
    const activeRestored = newestFirst.find((cp) => {
      if (!cp.restoredAt || !cp.restoredSafetyCheckpointId) return false;
      const safety = byId.get(cp.restoredSafetyCheckpointId);
      return !safety?.restoredAt;
    });
    if (activeRestored) {
      result[messageId] = activeRestored;
      continue;
    }
    const safetyIds = new Set(
      newestFirst.map((cp) => cp.restoredSafetyCheckpointId).filter((id): id is string => Boolean(id)),
    );
    const primary = newestFirst.find((cp) => !safetyIds.has(cp.id)) ?? newestFirst[0];
    if (primary) {
      result[messageId] = primary;
    }
  }
  return result;
}

// Channel windows include the anchor. Walk forward until the page meets the
// current history, never presenting disconnected ranges as adjacent rows.
export async function connectChannelHistory<T extends { id: string }>(
  target: string,
  current: readonly T[],
  read: (anchor: string, before: number, after: number) => Promise<T[]>,
  valid: () => boolean,
) {
  if (current.some((row) => row.id === target)) return { rows: [] as T[], hasEarlier: undefined };
  const first = current[0]?.id;
  const rows: T[] = [];
  const seen = new Set<string>();
  let anchor = target;
  let hasEarlier = false;
  while (valid()) {
    const initial = rows.length === 0;
    const page = await read(anchor, initial ? 100 : 0, 100);
    if (!valid()) return null;
    const index = page.findIndex((row) => row.id === anchor);
    if (index < 0) throw new Error("The message is no longer available. Refresh the channel.");
    if (initial) hasEarlier = index === 100;
    for (const row of page.slice(initial ? 0 : index + 1)) {
      if (row.id === first) return { rows, hasEarlier };
      if (seen.has(row.id)) throw new Error("Channel history changed. Refresh the channel.");
      rows.push(row);
      seen.add(row.id);
    }
    if (page.length - index <= 100) return { rows, hasEarlier };
    const next = page.at(-1)?.id;
    if (!next || next === anchor) throw new Error("Channel history stopped advancing.");
    anchor = next;
  }
  return null;
}

export async function readEarlierChannelHistory<T extends { id: string }>(
  anchor: string,
  read: (anchor: string, before: number, after: number) => Promise<T[]>,
) {
  const page = await read(anchor, 100, 0);
  if (page.at(-1)?.id !== anchor) throw new Error("Channel history changed. Refresh the channel.");
  return page.slice(0, -1);
}

export function reconcileChannelPin<T extends { id: string; pinned?: boolean }>(
  pins: T[],
  change: T | { id: string; deleted: true },
): T[] {
  const index = pins.findIndex((item) => item.id === change.id);
  if ("deleted" in change || !change.pinned)
    return index < 0 ? pins : pins.filter((item) => item.id !== change.id);
  return index < 0 ? [change, ...pins] : pins.map((item) => (item.id === change.id ? change : item));
}

export interface BranchThreadHttpRequestSpec {
  method: "POST";
  path: string;
  body: {
    upToMessageId?: string;
    title?: string;
  };
}

/**
 * Shared inert HTTP request builder for branching a thread so desktop remote
 * and mobile clients construct identical paths and payloads.
 */
export function buildBranchThreadRequest(
  threadId: string,
  upToMessageId?: string,
  title?: string,
): BranchThreadHttpRequestSpec {
  const body: BranchThreadHttpRequestSpec["body"] = {};
  if (upToMessageId !== undefined) body.upToMessageId = upToMessageId;
  if (title !== undefined) body.title = title;
  return {
    method: "POST",
    path: `/api/threads/${encodeURIComponent(threadId)}/branch`,
    body,
  };
}
