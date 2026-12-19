import { type SetStateAction, useCallback, useState } from "react";

export function useThreadDraft<T>(id: string | null, empty: T) {
  const [values, setValues] = useState(() => new Map<string | null, T>());
  const [initial] = useState(() => empty);
  const update = useCallback(
    (change: SetStateAction<T>) => {
      setValues((prev) => {
        const was = prev.get(id) ?? initial;
        const value = typeof change === "function" ? (change as (x: T) => T)(was) : change;
        const next = new Map(prev);
        if (value === null || value === "" || (Array.isArray(value) && !value.length)) next.delete(id);
        else next.set(id, value);
        return next;
      });
    },
    [id, initial],
  );
  return [values.get(id) ?? initial, update] as const;
}
