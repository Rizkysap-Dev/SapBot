import type { InteractionRequest, ResolveInteractionInput } from "@sapbot/contracts";
import { useLayoutEffect, useMemo, useRef } from "react";
import { useHost } from "../context/HostContext";

// Keep one decision per pending item. Leaving the screen or losing the item
// withdraws the PIN prompt without cancelling an already submitted request.
export function usePendingDecision<T extends { id: string; status: string }, Input>(
  rows: T[],
  scope: object | null,
  decide: (row: T, input: Input, signal: AbortSignal) => Promise<void>,
) {
  // Native controls can retain a callback across a session lock.
  const latestDecision = useRef(decide);
  useLayoutEffect(() => {
    latestDecision.current = decide;
  }, [decide]);

  const session = useMemo(
    () => ({
      scope,
      pending: new Map<string, T>(),
      active: new Map<string, AbortController>(),
    }),
    [scope],
  );

  useLayoutEffect(
    () => () => {
      session.pending.clear();
      for (const controller of session.active.values()) controller.abort();
      session.active.clear();
    },
    [session],
  );

  useLayoutEffect(() => {
    session.pending = new Map(rows.filter((row) => row.status === "pending").map((row) => [row.id, row]));
    for (const [id, controller] of session.active) {
      if (session.pending.has(id)) continue;
      controller.abort();
      session.active.delete(id);
    }
  }, [session, rows]);

  return async (id: string, input: Input) => {
    const row = session.pending.get(id);
    if (!row || !session.scope || session.active.has(id)) return;
    const controller = new AbortController();
    session.active.set(id, controller);
    try {
      await latestDecision.current(row, input, controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) throw err;
    } finally {
      if (session.active.get(id) === controller) session.active.delete(id);
    }
  };
}

export function useInteractionApprovals(rows: InteractionRequest[], scope: object | null) {
  const { resolveInteraction } = useHost();
  const decide = usePendingDecision(rows, scope, async (target, input: ResolveInteractionInput, signal) => {
    const label =
      "actionSummary" in target ? target.actionSummary : "title" in target ? target.title : target.keyName;
    await resolveInteraction(input, undefined, { signal, label });
  });
  return (input: ResolveInteractionInput) => decide(input.interactionId, input);
}
