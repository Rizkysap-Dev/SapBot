import type { RemoteDesktopInput } from "@sapbot/contracts";

export interface CoalescedMouseDrag {
  nx: number;
  ny: number;
  displayId?: string;
}

export interface RemoteDesktopInputCoalescerOptions {
  typeBatchMs?: number;
  maxTypeBatchChars?: number;
  dragCoalesceMs?: number;
  onDispatch: (payload: RemoteDesktopInput) => void;
}

/**
 * Coalesces rapid printable keystrokes (16ms window) and high-frequency drag coordinates (32ms window)
 * while strictly preserving causal order before discrete actions (Return, shortcuts, clicks, mouse_up).
 */
export class RemoteDesktopInputCoalescer {
  private readonly typeBatchMs: number;
  private readonly maxTypeBatchChars: number;
  private readonly dragCoalesceMs: number;
  private readonly onDispatch: (payload: RemoteDesktopInput) => void;

  private pendingTypeText = "";
  private typeTimer: ReturnType<typeof setTimeout> | null = null;

  private pendingDrag: CoalescedMouseDrag | null = null;
  private dragTimer: ReturnType<typeof setTimeout> | null = null;
  private lastDragSentAt = 0;

  constructor(options: RemoteDesktopInputCoalescerOptions) {
    this.typeBatchMs = options.typeBatchMs ?? 16;
    this.maxTypeBatchChars = options.maxTypeBatchChars ?? 32;
    this.dragCoalesceMs = options.dragCoalesceMs ?? 32;
    this.onDispatch = options.onDispatch;
  }

  enqueueType(text: string): void {
    if (!text) return;
    this.pendingTypeText += text;
    if (this.pendingTypeText.length >= this.maxTypeBatchChars) {
      this.flushType();
      return;
    }
    if (!this.typeTimer) {
      this.typeTimer = setTimeout(() => {
        this.typeTimer = null;
        this.flushType();
      }, this.typeBatchMs);
    }
  }

  flushType(): void {
    if (this.typeTimer) {
      clearTimeout(this.typeTimer);
      this.typeTimer = null;
    }
    if (!this.pendingTypeText) return;
    const text = this.pendingTypeText;
    this.pendingTypeText = "";
    this.onDispatch({ type: "keyboard", action: "type", text });
  }

  enqueueDrag(drag: CoalescedMouseDrag): void {
    this.pendingDrag = drag;
    const elapsed = Date.now() - this.lastDragSentAt;
    if (elapsed >= this.dragCoalesceMs && !this.dragTimer) {
      this.flushDrag();
      return;
    }
    if (!this.dragTimer) {
      const waitMs = Math.max(4, this.dragCoalesceMs - elapsed);
      this.dragTimer = setTimeout(() => {
        this.dragTimer = null;
        this.flushDrag();
      }, waitMs);
    }
  }

  flushDrag(): void {
    if (this.dragTimer) {
      clearTimeout(this.dragTimer);
      this.dragTimer = null;
    }
    const next = this.pendingDrag;
    this.pendingDrag = null;
    if (!next) return;
    this.lastDragSentAt = Date.now();
    this.onDispatch({
      type: "mouse",
      action: "mouse_drag",
      displayId: next.displayId,
      nx: next.nx,
      ny: next.ny,
    });
  }

  dispatchImmediate(payload: RemoteDesktopInput): void {
    this.flushType();
    this.flushDrag();
    this.onDispatch(payload);
  }

  dispose(): void {
    if (this.typeTimer) {
      clearTimeout(this.typeTimer);
      this.typeTimer = null;
    }
    if (this.dragTimer) {
      clearTimeout(this.dragTimer);
      this.dragTimer = null;
    }
    this.pendingTypeText = "";
    this.pendingDrag = null;
  }
}
