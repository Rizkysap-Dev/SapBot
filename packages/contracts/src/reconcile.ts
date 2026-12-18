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
