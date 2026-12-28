import type { ChildProcess } from "node:child_process";

type ProcessHandle = Pick<ChildProcess, "kill"> &
  Partial<Pick<ChildProcess, "exitCode" | "signalCode" | "once">>;

// ChildProcess.killed only means a signal was sent, not that the process exited.
export function terminateChildProcess(child: ProcessHandle, graceMs = 1500): void {
  const running = () => child.exitCode == null && child.signalCode == null;
  if (!running()) return;
  try {
    child.kill("SIGTERM");
  } catch {
    // The process may have exited between the check and the signal.
  }
  if (!running()) return;
  const timer = setTimeout(() => {
    if (running()) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    }
  }, graceMs);
  timer.unref?.();
  child.once?.("exit", () => clearTimeout(timer));
}

/** FIFO slots shared by concurrent requests using the same resource. */
export class TaskPool {
  private readonly waiting: Array<() => void> = [];
  private available: number;
  constructor(private readonly limit: number) {
    this.available = limit;
  }

  get idle() {
    return this.available === this.limit;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.available > 0) this.available--;
    else await new Promise<void>((resume) => this.waiting.push(resume));
    try {
      return await task();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.available++;
    }
  }

  map<T, R>(items: readonly T[], task: (item: T) => Promise<R>): Promise<R[]> {
    return Promise.all(items.map((item) => this.run(() => task(item))));
  }
}

/** Serialize mutations of one resource while allowing unrelated resources to progress. */
export class KeyedQueue {
  private readonly slots = new Map<string, TaskPool>();
  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const slot = this.slots.get(key) ?? new TaskPool(1);
    this.slots.set(key, slot);
    try {
      return await slot.run(task);
    } finally {
      if (slot.idle && this.slots.get(key) === slot) this.slots.delete(key);
    }
  }
}

/** Share pending work and reuse successful results for a short time after completion. */
export class ProbeCache<T> {
  private readonly entries = new Map<string, { promise: Promise<T>; expires: number }>();
  constructor(private readonly ttlMs: number) {}

  clear(): void {
    this.entries.clear();
  }

  get(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    for (const [id, entry] of this.entries) {
      if (entry.expires <= now) this.entries.delete(id);
    }
    const current = this.entries.get(key);
    if (current) return current.promise;
    const entry = { promise: load(), expires: Infinity };
    this.entries.set(key, entry);
    const remove = () => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    };
    void entry.promise.then(() => {
      if (this.ttlMs === 0) remove();
      else entry.expires = Date.now() + this.ttlMs;
    }, remove);
    return entry.promise;
  }
}

/** Remove expired entries and reserve one slot for the next insertion. */
export function pruneBoundedMap<K, V>(
  map: Map<K, V>,
  maxEntries: number,
  isExpired?: (value: V) => boolean,
): void {
  if (isExpired) {
    for (const [k, v] of map) {
      if (isExpired(v)) map.delete(k);
    }
  }
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}
