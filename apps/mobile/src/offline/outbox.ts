import { deleteStorageItem, readStorageItemStrict, writeStorageItem } from "../storage";
import {
  enqueueOfflineOutboxItemWithStorage,
  flushOfflineOutboxWithStorage,
  isLikelyNetworkOfflineError,
  listOfflineOutboxWithStorage,
  type OfflineOutboxItem,
  type OfflineOutboxSender,
  type OfflineOutboxStorageAdapter,
  type OutboxFlushOptions,
  OutboxFullError,
  type OutboxInput,
  removeOfflineOutboxItemWithStorage,
} from "./outboxCore";

export {
  isLikelyNetworkOfflineError,
  type OfflineOutboxItem,
  type OfflineOutboxSender,
  type OfflineOutboxStorageAdapter,
  type OutboxFlushOptions,
  OutboxFullError,
  type OutboxInput,
};

const DEFAULT_OUTBOX_STORAGE: OfflineOutboxStorageAdapter = {
  readItem: readStorageItemStrict,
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
  input: OutboxInput,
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
  options?: OutboxFlushOptions,
): Promise<{ sentIds: string[]; remaining: OfflineOutboxItem[] }> {
  return flushOfflineOutboxWithStorage(hostKey, sender, storage, options);
}
