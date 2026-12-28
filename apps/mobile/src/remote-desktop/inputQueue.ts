// A WebSocket write normally resolves immediately. A clipboard read or an
// HTTP fallback must finish before sending subsequent keys to this session.
export class RemoteInputQueue {
  private tail = Promise.resolve();
  private generation = 0;

  clear() {
    this.generation++;
    this.tail = Promise.resolve();
  }

  enqueue(operation: (current: () => boolean) => Promise<void>, onError: () => void) {
    const generation = this.generation;
    const current = () => this.generation === generation;
    this.tail = this.tail
      .then(async () => {
        if (current()) await operation(current);
      })
      .catch(() => {
        if (current()) onError();
      });
    return this.tail;
  }
}
