import { useState } from "react";

type Change<T> = (items: T[]) => T[];

// A list request can overlap local saves and WebSocket events. Replay only changes
// received during the latest request, so unrelated rows still come from the server.
export function useLiveList<T extends { id: string }>() {
  const [items, setItems] = useState<T[]>([]);
  const [actions] = useState(() => {
    let pending: Change<T>[] | null = null;

    function apply(change: Change<T>) {
      pending?.push(change);
      setItems(change);
    }

    return {
      async refresh(load: () => Promise<T[]>, isCurrent: () => boolean) {
        const changes: Change<T>[] = [];
        pending = changes;
        try {
          const snapshot = await load();
          if (pending === changes && isCurrent()) {
            setItems(changes.reduce((rows, change) => change(rows), snapshot));
          }
        } catch (error) {
          if (pending === changes && isCurrent()) throw error;
        } finally {
          if (pending === changes) pending = null;
        }
      },
      reset() {
        pending = null;
        setItems([]);
      },
      insert(item: T) {
        // A live update may have reached us before the create response.
        apply((rows) => (rows.some((row) => row.id === item.id) ? rows : [...rows, item]));
      },
      prepend(item: T) {
        apply((rows) => [item, ...rows.filter((row) => row.id !== item.id)]);
      },
      upsert(item: T) {
        apply((rows) =>
          rows.some((row) => row.id === item.id)
            ? rows.map((row) => (row.id === item.id ? item : row))
            : [...rows, item],
        );
      },
      update(id: string, patch: Partial<T>) {
        apply((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
      },
      map(transform: (item: T) => T) {
        apply((rows) => rows.map(transform));
      },
      remove(id: string) {
        apply((rows) => rows.filter((row) => row.id !== id));
      },
    };
  });
  return [items, actions] as const;
}
