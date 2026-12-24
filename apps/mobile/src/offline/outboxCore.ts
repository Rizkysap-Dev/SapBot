export interface OfflineOutboxItem {
  id: string;
  hostKey: string;
  agentId: string;
  threadId: string | null;
  prompt: string;
  attachmentPaths: string[];
  createdAt: string;
  attempts: number;
  lastError: string | null;
}

export interface OfflineOutboxStorageAdapter {
  readItem: (key: string) => Promise<string | null>;
  writeItem: (key: string, value: string) => Promise<void>;
  deleteItem: (key: string) => Promise<void>;
}

export interface OfflineOutboxSender {
  sendMessage: (
    agentId: string,
    prompt: string,
    threadId?: string | null,
    attachmentPaths?: string[],
  ) => Promise<unknown>;
}

const MAX_OUTBOX_ITEMS = 40;

export function sanitizeHostStorageKey(hostKey: string): string {
  const normalized = hostKey.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "default";
  return `sapbot.offline_outbox.v1.${normalized}`;
}

export function isLikelyNetworkOfflineError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
  if (!msg) return false;
  return (
    msg.includes("network request failed") ||
    msg.includes("failed to fetch") ||
    msg.includes("network error") ||
    msg.includes("offline") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("econnrefused") ||
    msg.includes("ehostunreach") ||
    msg.includes("enotfound") ||
    msg.includes("socket")
  );
}

export async function listOfflineOutboxWithStorage(
  hostKey: string,
  storage: OfflineOutboxStorageAdapter,
): Promise<OfflineOutboxItem[]> {
  if (!hostKey) return [];
  const raw = await storage.readItem(sanitizeHostStorageKey(hostKey));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineOutboxItem =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.agentId === "string" &&
        typeof item.prompt === "string",
    );
  } catch {
    return [];
  }
}

async function saveOfflineOutboxWithStorage(
  hostKey: string,
  items: OfflineOutboxItem[],
  storage: OfflineOutboxStorageAdapter,
): Promise<void> {
  const key = sanitizeHostStorageKey(hostKey);
  if (items.length === 0) {
    await storage.deleteItem(key);
    return;
  }
  await storage.writeItem(key, JSON.stringify(items.slice(-MAX_OUTBOX_ITEMS)));
}

export async function enqueueOfflineOutboxItemWithStorage(
  input: {
    hostKey: string;
    agentId: string;
    threadId?: string | null;
    prompt: string;
    attachmentPaths?: string[];
    lastError?: string | null;
  },
  storage: OfflineOutboxStorageAdapter,
): Promise<OfflineOutboxItem> {
  const current = await listOfflineOutboxWithStorage(input.hostKey, storage);
  const item: OfflineOutboxItem = {
    id: `outbox_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    hostKey: input.hostKey,
    agentId: input.agentId,
    threadId: input.threadId ?? null,
    prompt: input.prompt,
    attachmentPaths: input.attachmentPaths ?? [],
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: input.lastError ?? null,
  };
  await saveOfflineOutboxWithStorage(input.hostKey, [...current, item], storage);
  return item;
}

export async function removeOfflineOutboxItemWithStorage(
  hostKey: string,
  id: string,
  storage: OfflineOutboxStorageAdapter,
): Promise<OfflineOutboxItem[]> {
  const current = await listOfflineOutboxWithStorage(hostKey, storage);
  const next = current.filter((item) => item.id !== id);
  await saveOfflineOutboxWithStorage(hostKey, next, storage);
  return next;
}

export async function flushOfflineOutboxWithStorage(
  hostKey: string,
  sender: OfflineOutboxSender,
  storage: OfflineOutboxStorageAdapter,
): Promise<{ sentIds: string[]; remaining: OfflineOutboxItem[] }> {
  const current = await listOfflineOutboxWithStorage(hostKey, storage);
  if (current.length === 0) {
    return { sentIds: [], remaining: [] };
  }
  const sentIds: string[] = [];
  const remaining: OfflineOutboxItem[] = [];
  let stopOnNetworkError = false;

  for (const item of current) {
    if (stopOnNetworkError) {
      remaining.push(item);
      continue;
    }
    try {
      await sender.sendMessage(item.agentId, item.prompt, item.threadId, item.attachmentPaths);
      sentIds.push(item.id);
    } catch (err) {
      const errorText = err instanceof Error ? err.message : String(err);
      remaining.push({
        ...item,
        attempts: item.attempts + 1,
        lastError: errorText,
      });
      if (isLikelyNetworkOfflineError(err)) {
        stopOnNetworkError = true;
      }
    }
  }

  await saveOfflineOutboxWithStorage(hostKey, remaining, storage);
  return { sentIds, remaining };
}
