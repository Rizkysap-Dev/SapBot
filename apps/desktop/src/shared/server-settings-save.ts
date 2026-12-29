export type ScopedServerSaveOutcome =
  | { status: "saved" }
  | { status: "failed"; message: string }
  | { status: "ignored_duplicate" }
  | { status: "stale" };

export interface ScopedServerSaveRequest {
  key: string;
  run: () => Promise<void>;
  successMessage: string;
  errorFallbackMessage: string;
  onSuccess?: () => void;
  onNotify: (msg: string) => void;
}

export interface ScopedServerSaveController {
  getHostKey(): string;
  setHostKey(nextHostKey: string): void;
  isPending(key: string): boolean;
  getPendingKeys(): string[];
  activate(): void;
  dispose(): void;
  runSave(req: ScopedServerSaveRequest): Promise<ScopedServerSaveOutcome>;
}

/**
 * Coordinates async ServerSettings mutations in Desktop settings panels:
 * - Awaits server confirmation before running `onSuccess` or notifying success
 * - Catches rejections cleanly (preventing unhandled rejections) and preserves drafts on failure
 * - Prevents duplicate concurrent saves on the same control key (double-click guard)
 * - Ignores stale resolutions/rejections when the active host changes or the component unmounts
 */
export function createScopedServerSaveController(
  initialHostKey: string,
  onPendingChange?: (pendingKeys: ReadonlySet<string>) => void,
): ScopedServerSaveController {
  let hostKey = initialHostKey;
  let epoch = 0;
  let disposed = false;
  const pending = new Set<string>();

  const notifyPending = () => {
    onPendingChange?.(new Set(pending));
  };

  return {
    getHostKey(): string {
      return hostKey;
    },

    setHostKey(nextHostKey: string): void {
      if (nextHostKey === hostKey) return;
      hostKey = nextHostKey;
      epoch += 1;
      if (pending.size > 0) {
        pending.clear();
        notifyPending();
      }
    },

    isPending(key: string): boolean {
      return pending.has(key);
    },

    getPendingKeys(): string[] {
      return Array.from(pending);
    },

    activate(): void {
      if (!disposed) return;
      disposed = false;
      epoch += 1;
      if (pending.size > 0) {
        pending.clear();
        notifyPending();
      }
    },

    dispose(): void {
      disposed = true;
      epoch += 1;
      pending.clear();
    },

    async runSave(req: ScopedServerSaveRequest): Promise<ScopedServerSaveOutcome> {
      if (disposed || pending.has(req.key)) {
        return { status: "ignored_duplicate" };
      }
      const startEpoch = epoch;
      pending.add(req.key);
      notifyPending();

      try {
        await req.run();
        if (disposed || epoch !== startEpoch) {
          return { status: "stale" };
        }
        req.onSuccess?.();
        req.onNotify(req.successMessage);
        return { status: "saved" };
      } catch (err) {
        if (disposed || epoch !== startEpoch) {
          return { status: "stale" };
        }
        const message = err instanceof Error && err.message.trim() ? err.message : req.errorFallbackMessage;
        req.onNotify(message);
        return { status: "failed", message };
      } finally {
        if (!disposed && epoch === startEpoch && pending.has(req.key)) {
          pending.delete(req.key);
          notifyPending();
        }
      }
    },
  };
}
