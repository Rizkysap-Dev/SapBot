import { deleteStorageItem, readStorageItem, writeStorageItem } from "../storage";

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

export interface OfflineOutboxSender {
  sendMessage: (
    agentId: string,
    prompt: string,
    threadId?: string | null,
    attachmentPaths?: string[],
  ) => Promise<unknown>;
}

const MAX_OUTBOX_ITEMS = 40;

function sanitizeHostStorageKey(hostKey: string): string {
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

export async function listOfflineOutbox(hostKey: string): Promise<OfflineOutboxItem[]> {
  if (!hostKey) return [];
  const raw = await readStorageItem(sanitizeHostStorageKey(hostKey));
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

async function saveOfflineOutbox(hostKey: string, items: OfflineOutboxItem[]): Promise<void> {
  const key = sanitizeHostStorageKey(hostKey);
  if (items.length === 0) {
    await deleteStorageItem(key);
    return;
  }
  await writeStorageItem(key, JSON.stringify(items.slice(-MAX_OUTBOX_ITEMS)));
}

export async function enqueueOfflineOutboxItem(input: {
  hostKey: string;
  agentId: string;
  threadId?: string | null;
  prompt: string;
  attachmentPaths?: string[];
  lastError?: string | null;
}): Promise<OfflineOutboxItem> {
  const current = await listOfflineOutbox(input.hostKey);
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
  await saveOfflineOutbox(input.hostKey, [...current, item]);
  return item;
}

export async function removeOfflineOutboxItem(hostKey: string, id: string): Promise<OfflineOutboxItem[]> {
  const current = await listOfflineOutbox(hostKey);
  const next = current.filter((item) => item.id !== id);
  await saveOfflineOutbox(hostKey, next);
  return next;
}

export async function flushOfflineOutbox(
  hostKey: string,
  sender: OfflineOutboxSender,
): Promise<{ sentIds: string[]; remaining: OfflineOutboxItem[] }> {
  const current = await listOfflineOutbox(hostKey);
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

  await saveOfflineOutbox(hostKey, remaining);
  return { sentIds, remaining };
}
