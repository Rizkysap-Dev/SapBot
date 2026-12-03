import type { QuickJSContext, QuickJSDeferredPromise } from "quickjs-emscripten-core";

/** Owns host-backed promises until the VM closes, including calls the script never awaits. */
export class QuickJsAsyncLifetime {
  private closed = false;
  private readonly deferreds = new Set<QuickJSDeferredPromise>();

  constructor(private readonly vm: QuickJSContext) {}

  newPromise(): QuickJSDeferredPromise {
    const deferred = this.vm.newPromise();
    this.deferreds.add(deferred);
    return deferred;
  }

  async run(
    deferred: QuickJSDeferredPromise,
    work: () => Promise<string>,
    sanitizeError: (text: string) => string,
  ): Promise<void> {
    try {
      const payload = await work();
      if (this.closed) return;
      const result = this.vm.evalCode(`(${payload})`);
      if (result.error) {
        deferred.reject(result.error);
        result.error.dispose();
      } else {
        deferred.resolve(result.value);
        result.value.dispose();
      }
    } catch (err) {
      if (this.closed) return;
      const error = this.vm.newError(sanitizeError(err instanceof Error ? err.message : String(err)));
      deferred.reject(error);
      error.dispose();
    }
    if (!this.closed) this.vm.runtime.executePendingJobs().dispose();
  }

  dispose(): void {
    this.closed = true;
    for (const deferred of this.deferreds) deferred.dispose();
    this.deferreds.clear();
  }
}
