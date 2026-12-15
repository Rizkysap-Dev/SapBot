import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { type PropsWithChildren, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export const SAPBOT_SPRING = { type: "spring", duration: 0.28, bounce: 0 } as const;
export const SAPBOT_FAST_SPRING = { type: "spring", duration: 0.2, bounce: 0 } as const;
export const SAPBOT_EXIT_TRANSITION = { duration: 0.15, ease: "easeOut" } as const;

const openDialogStack: string[] = [];
const dialogListeners = new Set<(count: number) => void>();

function notifyDialogListeners() {
  const count = openDialogStack.length;
  for (const listener of dialogListeners) {
    listener(count);
  }
}

export function useOpenDialogCount(): number {
  const [count, setCount] = useState(() => openDialogStack.length);
  useEffect(() => {
    setCount(openDialogStack.length);
    dialogListeners.add(setCount);
    return () => {
      dialogListeners.delete(setCount);
    };
  }, []);
  return count;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

export function SapMotionProvider({ children }: PropsWithChildren) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/**
 * Temporarily disables CSS color/background transitions across a theme flip so dark/light
 * switches commit cleanly in one frame without smearing.
 */
export function suppressThemeTransitions(applyThemeChange: () => void): void {
  if (typeof document === "undefined") {
    applyThemeChange();
    return;
  }
  const style = document.createElement("style");
  style.append(document.createTextNode("*,*::before,*::after{transition:none !important}"));
  document.head.append(style);
  applyThemeChange();
  void document.body.offsetHeight;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => style.remove());
  });
}

interface MotionDialogProps {
  open: boolean;
  onClose?: () => void;
  zIndexClassName?: string;
  panelClassName?: string;
  ariaLabel?: string;
  children: ReactNode;
}

export function MotionDialog({
  open,
  onClose,
  zIndexClassName = "z-50",
  panelClassName = "",
  ariaLabel,
  children,
}: MotionDialogProps) {
  const reduced = useReducedMotion();
  const dialogId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const mouseDownOnBackdropRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    if (!openDialogStack.includes(dialogId)) {
      openDialogStack.push(dialogId);
      notifyDialogListeners();
    }

    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const rafId = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      if (panel.contains(document.activeElement)) return;
      const preferredInput = panel.querySelector<HTMLElement>(
        "input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled])",
      );
      const allFocusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      const nonCloseFocusable = allFocusable.find(
        (el) => !/^(close|tutup)/i.test(el.getAttribute("aria-label") ?? ""),
      );
      const targetFocus = preferredInput ?? nonCloseFocusable ?? allFocusable[0];
      if (targetFocus) {
        targetFocus.focus({ preventScroll: true });
      } else {
        panel.focus({ preventScroll: true });
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      const isTopmost = openDialogStack[openDialogStack.length - 1] === dialogId;
      if (!isTopmost) return;

      if (event.key === "Escape") {
        if (onCloseRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }

      if (event.key === "Tab") {
        const panel = panelRef.current;
        if (!panel) return;
        const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) => el.offsetParent !== null || el === document.activeElement,
        );
        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!first || !last) return;
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !panel.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !panel.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", handleKeyDown, true);
      const idx = openDialogStack.indexOf(dialogId);
      if (idx >= 0) {
        openDialogStack.splice(idx, 1);
        notifyDialogListeners();
      }
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev?.isConnected) {
        window.requestAnimationFrame(() => {
          prev.focus({ preventScroll: true });
        });
      }
    };
  }, [open, dialogId]);

  const portalTarget =
    typeof document !== "undefined" ? (document.querySelector(".sapbot-root") ?? document.body) : null;

  const dialogTree = (
    <AnimatePresence>
      {open ? (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: 0.18, ease: "easeOut" } }}
          exit={{ opacity: 0, transition: SAPBOT_EXIT_TRANSITION }}
          onMouseDown={(e) => {
            mouseDownOnBackdropRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            const shouldClose = mouseDownOnBackdropRef.current && e.target === e.currentTarget;
            mouseDownOnBackdropRef.current = false;
            if (shouldClose && onClose) {
              onClose();
            }
          }}
          className={`sapbot-modal-scrim fixed inset-0 ${zIndexClassName} flex items-center justify-center p-4`}
        >
          <motion.div
            ref={panelRef}
            tabIndex={-1}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={
              reduced
                ? { opacity: 1, transition: { duration: 0.18 } }
                : { opacity: 1, scale: 1, y: 0, transition: SAPBOT_SPRING }
            }
            exit={
              reduced
                ? { opacity: 0, transition: SAPBOT_EXIT_TRANSITION }
                : { opacity: 0, scale: 0.97, y: -6, transition: SAPBOT_EXIT_TRANSITION }
            }
            className={`overscroll-contain outline-none ${panelClassName}`}
          >
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );

  return portalTarget ? createPortal(dialogTree, portalTarget) : dialogTree;
}

interface MotionRevealProps {
  children: ReactNode;
  className?: string;
  delay?: number;
}

export function MotionReveal({ children, className = "", delay = 0 }: MotionRevealProps) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
      animate={
        reduced
          ? { opacity: 1, transition: { duration: 0.16, delay } }
          : { opacity: 1, y: 0, transition: { duration: 0.24, ease: "easeOut", delay } }
      }
      exit={
        reduced
          ? { opacity: 0, transition: SAPBOT_EXIT_TRANSITION }
          : { opacity: 0, y: -6, transition: SAPBOT_EXIT_TRANSITION }
      }
      className={className}
    >
      {children}
    </motion.div>
  );
}
