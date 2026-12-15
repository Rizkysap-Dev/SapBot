import { ArrowLeft, Maximize2, Minimize2, PanelRightClose, Plus, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { computeDynamicInspectorMaxWidth } from "../../../shared/inspector-layout.js";
import { SAPBOT_EXIT_TRANSITION, SAPBOT_FAST_SPRING, SAPBOT_SPRING } from "./MotionPrimitives.js";

export interface DynamicInspectorTab {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  closable?: boolean;
}

export interface InspectorPlusMenuItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active?: boolean;
  onSelect: () => void;
}

export interface InspectorLauncherAction {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
}

interface ResizableInspectorFrameProps {
  storageKey: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  expandedWidth?: number;
  /** Horizontal viewport pixels reserved for sidebar, outer padding, and minimum chat column */
  reservedHorizontalPx?: number;
  className?: string;
  /** Dynamic tabs currently pinned in the top tab strip */
  tabs: DynamicInspectorTab[];
  activeTabId: string | null;
  onSelectTab: (tabId: string) => void;
  onCloseTab?: (tabId: string) => void;
  /** Optional '+' menu items to open/re-open tabs */
  plusMenuItems: InspectorPlusMenuItem[];
  plusMenuTitle?: string;
  /** Optional nested sub-page override header (e.g., Back button + title) */
  subPageTitle?: string | null;
  onBackSubPage?: () => void;
  /** Optional trailing controls */
  saveToast?: string | null;
  onToggleRailCollapse?: () => void;
  railCollapseTitle?: string;
  onClosePanel?: () => void;
  closePanelTitle?: string;
  expandTitle?: string;
  shrinkTitle?: string;
  resizeHandleTitle?: string;
  children: React.ReactNode;
}

export { computeDynamicInspectorMaxWidth };

/** Shared resizable right inspector shell with minimum 262px width, drag handle, dynamic tab strip, '+' menu, and expand/restore toggle. */
export function ResizableInspectorFrame({
  storageKey,
  defaultWidth = 320,
  minWidth = 280,
  maxWidth = 760,
  expandedWidth = 580,
  reservedHorizontalPx = 620,
  className = "sapbot-matte-panel relative flex h-full shrink-0 flex-col overflow-hidden rounded-[18px] border select-none",
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  plusMenuItems,
  plusMenuTitle = "Add or focus inspector tab",
  subPageTitle,
  onBackSubPage,
  saveToast,
  onToggleRailCollapse,
  railCollapseTitle = "Shrink to icon rail",
  onClosePanel,
  closePanelTitle = "Close inspector",
  expandTitle = "Expand inspector",
  shrinkTitle = "Restore compact width (320px)",
  resizeHandleTitle = "Drag left edge to resize inspector",
  children,
}: ResizableInspectorFrameProps): React.JSX.Element {
  const getDynamicMaxWidth = useCallback(() => {
    if (typeof window === "undefined") return maxWidth;
    let zoomFactor = 1;
    try {
      const rootEl = document.querySelector<HTMLElement>(".sapbot-root");
      const rawZoom = rootEl?.style.zoom ?? "";
      if (rawZoom.endsWith("%")) {
        const pct = Number.parseFloat(rawZoom);
        if (Number.isFinite(pct) && pct > 25) zoomFactor = pct / 100;
      } else if (rawZoom) {
        const scale = Number.parseFloat(rawZoom);
        if (Number.isFinite(scale) && scale > 0.25) zoomFactor = scale;
      }
    } catch {
      zoomFactor = 1;
    }
    return computeDynamicInspectorMaxWidth({
      viewportWidth: window.innerWidth,
      minWidth,
      maxWidth,
      reservedHorizontalPx,
      zoomFactor,
    });
  }, [maxWidth, minWidth, reservedHorizontalPx]);

  const clampWidth = useCallback(
    (w: number): number => Math.max(minWidth, Math.min(getDynamicMaxWidth(), Math.round(w))),
    [minWidth, getDynamicMaxWidth],
  );

  const [width, setWidth] = useState<number>(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed)) return clampWidth(parsed);
      }
    } catch {
      // Ignore storage access failures in headless contexts
    }
    return clampWidth(defaultWidth);
  });

  const reduced = useReducedMotion();
  const [isResizing, setIsResizing] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const widthRef = useRef(width);
  widthRef.current = width;

  const isExpanded = width > minWidth + 40;

  useEffect(() => {
    const onResize = () => {
      setWidth((prev) => clampWidth(prev));
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [clampWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, String(width));
    } catch {
      // Ignore storage failures
    }
  }, [storageKey, width]);

  useEffect(() => {
    if (!activeTabId) return;
    const chip = menuRef.current?.querySelector(`[data-inspector-tab="${activeTabId}"]`);
    if (chip instanceof HTMLElement && typeof chip.scrollIntoView === "function") {
      chip.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [activeTabId]);

  useEffect(() => {
    if (!plusMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setPlusMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setPlusMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [plusMenuOpen]);

  const startResizeDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = widthRef.current;
    setIsResizing(true);

    const onMove = (moveEvt: PointerEvent) => {
      // Moving pointer left (smaller clientX) widens the right-docked inspector
      const delta = startX - moveEvt.clientX;
      setWidth(clampWidth(startWidth + delta));
    };

    const onUp = () => {
      setIsResizing(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const toggleExpandWidth = () => {
    setWidth((prev) => (prev > minWidth + 40 ? minWidth : clampWidth(expandedWidth)));
  };

  return (
    <motion.aside
      data-testid="resizable-inspector-aside"
      data-inspector-width={width}
      initial={reduced ? { opacity: 0 } : { opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0, transition: SAPBOT_SPRING }}
      style={{ width }}
      className={`${className} ${isResizing ? "" : "transition-[width] duration-150 ease-out"}`}
    >
      {/* Left-edge interactive resize handle (minimum locked at 262px) */}
      {/* biome-ignore lint/a11y/useSemanticElements: interactive drag handle needs pointer events; <hr> cannot host them */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={resizeHandleTitle}
        aria-valuemin={minWidth}
        aria-valuemax={getDynamicMaxWidth()}
        aria-valuenow={width}
        title={resizeHandleTitle}
        onPointerDown={startResizeDrag}
        onDoubleClick={toggleExpandWidth}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            setWidth((prev) => clampWidth(prev + 24));
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            setWidth((prev) => clampWidth(prev - 24));
          } else if (e.key === "Home") {
            e.preventDefault();
            setWidth(clampWidth(minWidth));
          } else if (e.key === "End") {
            e.preventDefault();
            setWidth(clampWidth(expandedWidth));
          } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleExpandWidth();
          }
        }}
        className={`group absolute inset-y-0 left-0 z-30 flex w-2 cursor-ew-resize items-center justify-center ${
          isResizing ? "bg-white/15" : "hover:bg-white/[0.08]"
        }`}
      >
        <div
          className={`h-10 w-[2px] rounded-full transition-opacity ${
            isResizing ? "bg-zinc-300 opacity-100" : "bg-zinc-400/70 opacity-0 group-hover:opacity-100"
          }`}
        />
      </div>

      {/* Dynamic Top Header Strip */}
      <div
        ref={menuRef}
        className="relative z-20 flex h-10 shrink-0 items-center justify-between gap-1 border-b border-[var(--k3-border-subtle)] px-2.5"
      >
        {subPageTitle && onBackSubPage ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              onClick={onBackSubPage}
              aria-label="Back"
              className="rounded-lg p-1 text-[var(--k3-text-tertiary)] transition hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
              title="Back"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <span className="truncate text-xs font-bold tracking-wide text-[var(--k3-text-primary)]">
              {subPageTitle}
            </span>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <div className="flex min-w-0 items-center gap-1 overflow-x-auto no-scrollbar">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const active = activeTabId === tab.id;
                return (
                  <div
                    key={tab.id}
                    data-inspector-tab={tab.id}
                    className={`group inline-flex min-w-0 max-w-[108px] shrink items-center gap-1 rounded-lg border px-1.5 py-1 text-[10.5px] font-medium transition ${
                      active
                        ? "sapbot-active-chip font-medium"
                        : "border-transparent text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTab(tab.id)}
                      className="flex min-w-0 items-center gap-1 text-left"
                    >
                      {Icon ? <Icon className="h-3 w-3 shrink-0 opacity-85" /> : null}
                      <span className="truncate">{tab.label}</span>
                    </button>
                    {tab.closable && onCloseTab ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCloseTab(tab.id);
                        }}
                        aria-label={`Close ${tab.label}`}
                        title={`Close ${tab.label}`}
                        className={`ml-0.5 inline-flex shrink-0 rounded p-0.5 text-[var(--k3-text-tertiary)] transition hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)] ${
                          active
                            ? "opacity-75 group-hover:opacity-100"
                            : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                        }`}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* '+' Dynamic Tab Launcher Trigger */}
            <button
              type="button"
              data-testid="inspector-plus-btn"
              onClick={() => setPlusMenuOpen((v) => !v)}
              aria-label={plusMenuTitle}
              aria-expanded={plusMenuOpen}
              title={plusMenuTitle}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition ${
                plusMenuOpen ? "sapbot-linear-cta border-transparent" : "k3-cta-secondary"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Popover anchored to header container so overflow-x-auto on tab chips never clips it */}
        <AnimatePresence>
          {plusMenuOpen && !subPageTitle ? (
            <motion.div
              initial={{ opacity: 0, y: -4, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1, transition: SAPBOT_FAST_SPRING }}
              exit={{ opacity: 0, y: -4, scale: 0.97, transition: SAPBOT_EXIT_TRANSITION }}
              className="sapbot-matte-panel absolute left-2.5 top-full z-50 mt-1.5 w-52 overflow-hidden rounded-xl border p-1 shadow-xl"
            >
              {plusMenuItems.map((item) => {
                const ItemIcon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      item.onSelect();
                      setPlusMenuOpen(false);
                    }}
                    className={`sapbot-press flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                      item.active
                        ? "sapbot-active-row font-semibold"
                        : "k3-row-hover text-[var(--k3-text-primary)]"
                    }`}
                  >
                    <ItemIcon className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </button>
                );
              })}
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* Right Utility Buttons: Save toast, Expand/Restore Width (262 <-> 580), Collapse Rail, Close */}
        <div className="flex shrink-0 items-center gap-1">
          {saveToast ? (
            <span
              title={saveToast}
              className="max-w-[96px] truncate whitespace-nowrap rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
            >
              {saveToast}
            </span>
          ) : null}

          <button
            type="button"
            data-testid="inspector-expand-toggle"
            onClick={toggleExpandWidth}
            aria-label={isExpanded ? shrinkTitle : expandTitle}
            title={isExpanded ? shrinkTitle : expandTitle}
            className="sapbot-press k3-cta-secondary flex h-7 w-7 items-center justify-center rounded-lg"
          >
            {isExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          {onToggleRailCollapse ? (
            <button
              type="button"
              onClick={onToggleRailCollapse}
              aria-label={railCollapseTitle}
              title={railCollapseTitle}
              className="sapbot-press k3-cta-secondary flex h-7 w-7 items-center justify-center rounded-lg"
            >
              <PanelRightClose className="h-3.5 w-3.5" />
            </button>
          ) : null}

          {onClosePanel ? (
            <button
              type="button"
              onClick={onClosePanel}
              aria-label={closePanelTitle}
              title={closePanelTitle}
              className="sapbot-press flex h-7 w-7 items-center justify-center rounded-lg text-[var(--k3-text-tertiary)] transition hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </motion.aside>
  );
}

/** Shared empty-tab quick launcher card stack (K2 · 01I State A & K2 · 01J State A). */
export function InspectorLauncher({ actions }: { actions: InspectorLauncherAction[] }): React.JSX.Element {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-3.5 py-8">
      <div className="w-full max-w-[232px] space-y-2.5">
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <button
              key={action.id}
              type="button"
              onClick={action.onClick}
              className="k3-surface k3-row-hover sapbot-press flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium text-[var(--k3-text-primary)]"
            >
              <Icon className="h-4 w-4 shrink-0 text-[var(--k3-text-tertiary)]" />
              <span className="truncate">{action.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
