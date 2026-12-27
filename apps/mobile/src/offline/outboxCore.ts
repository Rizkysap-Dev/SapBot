export interface OfflineOutboxItem {
  id: string;
  hostKey: string;
  agentId: string;
  threadId: string | null;
  prompt: string;
  attachmentPaths: string[];
  createdAt: string;
  attempts: number;
  requiresReview?: boolean;
  lastError: string | null;
}

export interface OfflineOutboxStorageAdapter {
  readItem: (key: string) => Promise<string | null>;
  writeItem: (key: string, value: string) => Promise<void>;
  deleteItem: (key: string) => Promise<void>;
}

export interface OfflineOutboxSender {
  getHostInfo?: () => Promise<{ messageOperationReceipts?: boolean }>;
  sendMessage: (
    agentId: string,
    prompt: string,
    threadId?: string | null,
    attachmentPaths?: string[],
    options?: { operationId?: string },
  ) => Promise<unknown>;
}

const MAX_OUTBOX_ITEMS = 40;

function legacyKey(hostKey: string): string {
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

// Encode each UTF-16 code unit in full. SecureStore accepts only alphanumerics, dots, underscores and dashes.
export function sanitizeHostStorageKey(hostKey: string): string {
  let encoded = "";
  for (let i = 0; i < hostKey.length; i++) encoded += hostKey.charCodeAt(i).toString(16).padStart(4, "0");
  return `sapbot.offline_outbox.v2.${encoded}`;
}

export class OutboxFullError extends Error {
  constructor() {
    super("Offline outbox full. Review queued messages in Inbox before sending again.");
  }
}
export type OutboxFlushOptions = { automatic: true } | { confirmedIds: readonly string[] };
type FlushResult = { sentIds: string[]; remaining: OfflineOutboxItem[] };
interface StorageState {
  writes: Map<string, Promise<void>>;
  flushes: Map<string, Promise<FlushResult>>;
}
const states = new WeakMap<OfflineOutboxStorageAdapter, StorageState>();
function stateFor(storage: OfflineOutboxStorageAdapter) {
  let state = states.get(storage);
  if (!state) {
    state = { writes: new Map(), flushes: new Map() };
    states.set(storage, state);
  }
  return state;
}

// Hosts that used to collide share a migration lock. Network requests never hold it.
async function serialized<T>(
  hostKey: string,
  storage: OfflineOutboxStorageAdapter,
  fn: () => Promise<T>,
): Promise<T> {
  const writes = stateFor(storage).writes;
  const key = legacyKey(hostKey);
  const previous = writes.get(key) ?? Promise.resolve();
  const result = previous.then(fn);
  const tail = result.then(
    () => {},
    () => {},
  );
  writes.set(key, tail);
  try {
    return await result;
  } finally {
    if (writes.get(key) === tail) writes.delete(key);
  }
}

function parse(raw: string): OfflineOutboxItem[] {
  const rows: unknown = JSON.parse(raw);
  if (
    !Array.isArray(rows) ||
    rows.some(
      (item) =>
        !item ||
        typeof item.id !== "string" ||
        typeof item.hostKey !== "string" ||
        typeof item.agentId !== "string" ||
        typeof item.prompt !== "string" ||
        (item.threadId !== null && typeof item.threadId !== "string") ||
        !Number.isInteger(item.attempts) ||
        (item.lastError != null && typeof item.lastError !== "string") ||
        !Array.isArray(item.attachmentPaths) ||
        !item.attachmentPaths.every((path: unknown) => typeof path === "string"),
    )
  )
    throw new Error("Invalid offline outbox. Local data was preserved.");
  return rows;
}

async function read(hostKey: string, storage: OfflineOutboxStorageAdapter): Promise<OfflineOutboxItem[]> {
  const key = sanitizeHostStorageKey(hostKey);
  const current = await storage.readItem(key);
  const items = current === null ? [] : parse(current);
  if (items.some((item) => item.hostKey !== hostKey)) throw new Error("Outbox host mismatch.");
  const oldKey = legacyKey(hostKey);
  const legacy = await storage.readItem(oldKey);
  if (legacy !== null) {
    const all = parse(legacy);
    const matching = all.filter((item) => item.hostKey === hostKey);
    if (matching.length) {
      // A v1 send may already have reached a host without a receipt. Require manual review.
      for (const item of matching)
        if (!items.some((m) => m.id === item.id)) items.push({ ...item, requiresReview: true });
      await storage.writeItem(key, JSON.stringify(items));
      await storage.writeItem(oldKey, JSON.stringify(all.filter((item) => item.hostKey !== hostKey)));
    }
  }
  return items;
}

export async function listOfflineOutboxWithStorage(hostKey: string, storage: OfflineOutboxStorageAdapter) {
  if (!hostKey) return [];
  return serialized(hostKey, storage, () => read(hostKey, storage));
}

async function mutate(
  hostKey: string,
  storage: OfflineOutboxStorageAdapter,
  change: (current: OfflineOutboxItem[]) => OfflineOutboxItem[],
) {
  if (!hostKey) throw new Error("Select a host before editing the outbox.");
  return serialized(hostKey, storage, async () => {
    const next = change(await read(hostKey, storage));
    // A durable empty list also prevents deleted items from reappearing after restart.
    await storage.writeItem(sanitizeHostStorageKey(hostKey), JSON.stringify(next));
    return next;
  });
}

export interface OutboxInput {
  hostKey: string;
  agentId: string;
  threadId?: string | null;
  prompt: string;
  attachmentPaths?: string[];
  lastError?: string | null;
  operationId?: string;
  requiresReview?: boolean;
}
export async function enqueueOfflineOutboxItemWithStorage(
  input: OutboxInput,
  storage: OfflineOutboxStorageAdapter,
): Promise<OfflineOutboxItem> {
  const item: OfflineOutboxItem = {
    id: input.operationId ?? `outbox_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`,
    requiresReview: input.requiresReview,
    hostKey: input.hostKey,
    agentId: input.agentId,
    threadId: input.threadId ?? null,
    prompt: input.prompt,
    attachmentPaths: input.attachmentPaths ?? [],
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: input.lastError ?? null,
  };
  await mutate(item.hostKey, storage, (items) => {
    if (items.length >= MAX_OUTBOX_ITEMS) throw new OutboxFullError();
    if (items.some((m) => m.id === item.id)) throw new Error("Operation already queued.");
    return [...items, item];
  });
  return item;
}

export function removeOfflineOutboxItemWithStorage(
  hostKey: string,
  id: string,
  storage: OfflineOutboxStorageAdapter,
) {
  return mutate(hostKey, storage, (items) => items.filter((item) => item.id !== id));
}

async function drain(
  hostKey: string,
  sender: OfflineOutboxSender,
  storage: OfflineOutboxStorageAdapter,
  options?: OutboxFlushOptions,
): Promise<FlushResult> {
  const automatic = options && "automatic" in options;
  const confirmed = options && "confirmedIds" in options ? new Set(options.confirmedIds) : null;
  const initial = await listOfflineOutboxWithStorage(hostKey, storage);
  const sentIds: string[] = [];
  if (!initial.length) return { sentIds, remaining: initial };
  const supports = (await sender.getHostInfo?.())?.messageOperationReceipts === true;
  if (automatic && !supports) return { sentIds, remaining: initial };
  for (const item of initial) {
    // An enqueue can finish after Inbox renders but before the first storage read.
    if (confirmed && !confirmed.has(item.id)) break;
    if (automatic && item.requiresReview) break;
    // Record uncertain delivery before contacting a host without receipts.
    const current =
      !supports && !item.requiresReview
        ? await mutate(hostKey, storage, (items) =>
            items.map((m) => (m.id === item.id ? { ...m, requiresReview: true } : m)),
          )
        : await listOfflineOutboxWithStorage(hostKey, storage);
    if (!current.some((m) => m.id === item.id)) continue;
    try {
      const response = await sender.sendMessage(
        item.agentId,
        item.prompt,
        item.threadId,
        item.attachmentPaths,
        { operationId: item.id },
      );
      if (
        supports &&
        (!response ||
          typeof response !== "object" ||
          !("operationId" in response) ||
          response.operationId !== item.id)
      )
        throw new Error("Delivery unconfirmed. Check the conversation before retrying.");
    } catch (err) {
      await mutate(hostKey, storage, (items) =>
        items.map((m) =>
          m.id === item.id
            ? { ...m, attempts: m.attempts + 1, lastError: err instanceof Error ? err.message : String(err) }
            : m,
        ),
      );
      break;
    }
    await removeOfflineOutboxItemWithStorage(hostKey, item.id, storage);
    sentIds.push(item.id);
  }
  return { sentIds, remaining: await listOfflineOutboxWithStorage(hostKey, storage) };
}

export function flushOfflineOutboxWithStorage(
  hostKey: string,
  sender: OfflineOutboxSender,
  storage: OfflineOutboxStorageAdapter,
  options?: OutboxFlushOptions,
): Promise<FlushResult> {
  const flushes = stateFor(storage).flushes;
  const active = flushes.get(hostKey);
  if (active) return active;
  const pending = drain(hostKey, sender, storage, options).finally(() => flushes.delete(hostKey));
  flushes.set(hostKey, pending);
  return pending;
}
