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
