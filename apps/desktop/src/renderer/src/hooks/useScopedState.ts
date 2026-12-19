import { type SetStateAction, useCallback, useState } from "react";

// Each setter keeps its original destination, even when an upload or send
// settles after the user has switched servers, agents or conversations.
export function useScopedState<T>(scope: string, initial: T) {
  const [states, setStates] = useState(() => new Map<string, T>());
  const [fallback] = useState(() => initial);
  const set = useCallback(
    (action: SetStateAction<T>) => {
      setStates((prev) => {
        const current = prev.get(scope) ?? fallback;
        const value = typeof action === "function" ? (action as (s: T) => T)(current) : action;
        if (Object.is(current, value)) return prev;
        const next = new Map(prev);
        if (value === null || (Array.isArray(value) && !value.length)) next.delete(scope);
        else next.set(scope, value);
        return next;
      });
    },
    [scope, fallback],
  );
  return [states.get(scope) ?? fallback, set] as const;
}
