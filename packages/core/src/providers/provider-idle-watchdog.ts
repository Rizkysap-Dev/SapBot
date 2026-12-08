export const DEFAULT_PROVIDER_IDLE_TIMEOUT_MS = 300_000;

export type ProviderActivitySignal = "tool-start" | "tool-end" | "touch";

/** Idle time excludes explicit waits for a SapBot permission decision or active MCP tool execution. */
export class ProviderIdleWatchdog {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waits = 0;
  private stopped = false;

  constructor(
    private readonly expire: () => void,
    private readonly timeoutMs = DEFAULT_PROVIDER_IDLE_TIMEOUT_MS,
  ) {
    this.touch();
  }

  touch(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stopped || this.waits > 0) return;
    this.timer = setTimeout(() => {
      this.stop();
      this.expire();
    }, this.timeoutMs);
    this.timer.unref?.();
  }

  pause(): void {
    this.waits++;
    this.touch();
  }
  resume(): void {
    this.waits = Math.max(0, this.waits - 1);
    this.touch();
  }
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export function bindWatchdogActivity(
  idle: ProviderIdleWatchdog,
  subscribe?: (listener: (event: ProviderActivitySignal) => void) => () => void,
): () => void {
  if (!subscribe) return () => {};
  return subscribe((event) => {
    if (event === "tool-start") {
      idle.pause();
    } else if (event === "tool-end") {
      idle.resume();
    } else {
      idle.touch();
    }
  });
}
