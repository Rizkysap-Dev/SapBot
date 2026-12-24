import { deleteStorageItem, readStorageItem, writeStorageItem } from "../storage";
import {
  enqueueOfflineOutboxItemWithStorage,
  flushOfflineOutboxWithStorage,
  isLikelyNetworkOfflineError,
  listOfflineOutboxWithStorage,
  type OfflineOutboxItem,
  type OfflineOutboxSender,
  type OfflineOutboxStorageAdapter,
  removeOfflineOutboxItemWithStorage,
} from "./outboxCore";

export {
  isLikelyNetworkOfflineError,
  type OfflineOutboxItem,
  type OfflineOutboxSender,
  type OfflineOutboxStorageAdapter,
};

const DEFAULT_OUTBOX_STORAGE: OfflineOutboxStorageAdapter = {
  readItem: readStorageItem,
  writeItem: writeStorageItem,
  deleteItem: deleteStorageItem,
};

export function listOfflineOutbox(
  hostKey: string,
  storage: OfflineOutboxStorageAdapter = DEFAULT_OUTBOX_STORAGE,
): Promise<OfflineOutboxItem[]> {
  return listOfflineOutboxWithStorage(hostKey, storage);
}

export function enqueueOfflineOutboxItem(
  input: {
    hostKey: string;
    agentId: string;
    threadId?: string | null;
    prompt: string;
    attachmentPaths?: string[];
    lastError?: string | null;
  },
  storage: OfflineOutboxStorageAdapter = DEFAULT_OUTBOX_STORAGE,
): Promise<OfflineOutboxItem> {
  return enqueueOfflineOutboxItemWithStorage(input, storage);
}

export function removeOfflineOutboxItem(
  hostKey: string,
  id: string,
  storage: OfflineOutboxStorageAdapter = DEFAULT_OUTBOX_STORAGE,
): Promise<OfflineOutboxItem[]> {
  return removeOfflineOutboxItemWithStorage(hostKey, id, storage);
}

export function flushOfflineOutbox(
  hostKey: string,
  sender: OfflineOutboxSender,
  storage: OfflineOutboxStorageAdapter = DEFAULT_OUTBOX_STORAGE,
): Promise<{ sentIds: string[]; remaining: OfflineOutboxItem[] }> {
  return flushOfflineOutboxWithStorage(hostKey, sender, storage);
}
