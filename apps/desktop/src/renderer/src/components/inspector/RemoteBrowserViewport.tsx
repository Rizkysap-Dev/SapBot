import type { BrowserFrameResult, BrowserViewerInput } from "@sapbot/contracts";
import { Globe, Hand, Keyboard, Lock, PictureInPicture2, RefreshCw } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import type { EmbeddedBrowserState } from "../../../../shared/desktop-api.js";
import { useI18n } from "../../i18n.js";

export interface RemoteBrowserViewportProps {
  browserActive: boolean;
  browserState: EmbeddedBrowserState | null;
  activeTabId?: string | null;
  takeoverActive?: boolean;
  recording?: boolean;
  compact?: boolean;
  pipModal?: boolean;
  onClosePip?: () => void;
  onStateUpdated?: (state: EmbeddedBrowserState) => void;
  onError?: (error: string) => void;
}

const MODIFIER_ONLY_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

function collectModifiers(e: KeyboardEvent<HTMLElement>): Array<"Alt" | "Control" | "Meta" | "Shift"> {
  const mods: Array<"Alt" | "Control" | "Meta" | "Shift"> = [];
  if (e.altKey) mods.push("Alt");
  if (e.ctrlKey) mods.push("Control");
  if (e.metaKey) mods.push("Meta");
  if (e.shiftKey) mods.push("Shift");
  return mods;
}

function mapMouseButton(button: number): "left" | "middle" | "right" {
  if (button === 2) return "right";
  if (button === 1) return "middle";
  return "left";
}

export function RemoteBrowserViewport({
  browserActive,
  browserState: _browserState,
  activeTabId,
  takeoverActive = false,
  recording = false,
  compact = false,
  pipModal = false,
  onClosePip,
  onStateUpdated,
  onError,
}: RemoteBrowserViewportProps) {
  const { t } = useI18n();
  const [frame, setFrame] = useState<BrowserFrameResult | null>(null);
  const [manualInteractive, setManualInteractive] = useState(false);
  const [togglingTakeover, setTogglingTakeover] = useState(false);
  const [focused, setFocused] = useState(false);
  const [fetching, setFetching] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const inFlightRef = useRef(false);
  const lastWheelAtRef = useRef(0);
  const onStateUpdatedRef = useRef(onStateUpdated);
  onStateUpdatedRef.current = onStateUpdated;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const tRef = useRef(t);
  tRef.current = t;

  const interactiveEnabled = takeoverActive || recording || manualInteractive;

  const fetchFrame = useCallback(async () => {
    if (document.hidden || !browserActive || !window.sapbot.browserGetFrame || inFlightRef.current) return;
    inFlightRef.current = true;
    setFetching(true);
    try {
      const next = await window.sapbot.browserGetFrame(activeTabId ?? undefined, 75);
      if (next.dataUrl) {
        setFrame(next);
      }
      if (next.state) {
        onStateUpdatedRef.current?.({
          ...next.state,
          tabs: next.state.tabs,
        });
      }
    } catch (err) {
      onErrorRef.current?.(
        err instanceof Error
          ? err.message
          : tRef.current("Failed to load VPS browser frame", "Gagal memuat frame browser VPS"),
      );
    } finally {
      inFlightRef.current = false;
      setFetching(false);
    }
  }, [activeTabId, browserActive]);

  useEffect(() => {
    if (!browserActive) {
      setFrame(null);
      return;
    }
    const intervalMs = takeoverActive ? 220 : interactiveEnabled ? 360 : 750;
    let timer: number | undefined;
    const updateVisibility = () => {
      window.clearInterval(timer);
      if (document.hidden) return;
      void fetchFrame();
      timer = window.setInterval(() => void fetchFrame(), intervalMs);
    };
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      document.removeEventListener("visibilitychange", updateVisibility);
      window.clearInterval(timer);
    };
  }, [browserActive, activeTabId, interactiveEnabled, takeoverActive, fetchFrame]);

  const sendInput = useCallback(
    async (input: BrowserViewerInput) => {
      if (!window.sapbot.browserSendInput) return;
      try {
        const res = await window.sapbot.browserSendInput(activeTabId ?? undefined, input);
        if (res.state) {
          onStateUpdatedRef.current?.(res.state);
        }
        window.setTimeout(() => {
          void fetchFrame();
        }, 80);
      } catch (err) {
        onErrorRef.current?.(
          err instanceof Error
            ? err.message
            : tRef.current("Failed to send browser input", "Gagal mengirim input browser"),
        );
      }
    },
    [activeTabId, fetchFrame],
  );

  const getNormalizedCoords = (e: MouseEvent<HTMLElement>): { x: number; y: number } | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleMouseClick = (e: MouseEvent<HTMLImageElement>) => {
    viewportRef.current?.focus();
    if (!interactiveEnabled) return;
    const coords = getNormalizedCoords(e);
    if (!coords) return;
    void sendInput({
      type: "mouse",
      tabId: activeTabId ?? undefined,
      action: e.detail >= 2 ? "dblclick" : "click",
      x: coords.x,
      y: coords.y,
      normalized: true,
      button: mapMouseButton(e.button),
      clickCount: e.detail >= 2 ? 2 : 1,
    });
  };

  const handleContextMenu = (e: MouseEvent<HTMLImageElement>) => {
    e.preventDefault();
    viewportRef.current?.focus();
    if (!interactiveEnabled) return;
    const coords = getNormalizedCoords(e);
    if (!coords) return;
    void sendInput({
      type: "mouse",
      tabId: activeTabId ?? undefined,
      action: "click",
      x: coords.x,
      y: coords.y,
      normalized: true,
      button: "right",
    });
  };

  const handleWheel = (e: WheelEvent<HTMLImageElement>) => {
    if (!interactiveEnabled) return;
    const now = Date.now();
    if (now - lastWheelAtRef.current < 90) return;
    lastWheelAtRef.current = now;
    const coords = getNormalizedCoords(e);
    if (!coords) return;
    void sendInput({
      type: "mouse",
      tabId: activeTabId ?? undefined,
      action: "wheel",
      x: coords.x,
      y: coords.y,
      normalized: true,
      deltaX: Math.round(e.deltaX),
      deltaY: Math.round(e.deltaY),
    });
  };

  const handleToggleSharedTakeover = async () => {
    if (togglingTakeover || !window.sapbot.browserSetTakeover) return;
    setTogglingTakeover(true);
    try {
      const nextEnabled = !takeoverActive;
      const nextState = await window.sapbot.browserSetTakeover(nextEnabled, activeTabId ?? undefined);
      onStateUpdatedRef.current?.(nextState);
      if (nextEnabled) {
        viewportRef.current?.focus();
      }
    } catch (err) {
      onErrorRef.current?.(
        err instanceof Error
          ? err.message
          : tRef.current("Failed to toggle shared browser takeover", "Gagal mengubah mode kendali browser"),
      );
    } finally {
      setTogglingTakeover(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!interactiveEnabled) return;
    if (e.key === "Escape") {
      e.preventDefault();
      viewportRef.current?.blur();
      setFocused(false);
      return;
    }
    if (MODIFIER_ONLY_KEYS.has(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const modifiers = collectModifiers(e);
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      void sendInput({
        type: "key",
        tabId: activeTabId ?? undefined,
        action: "type",
        text: e.key,
      });
      return;
    }
    const playwrightKey = e.key === " " ? "Space" : e.key;
    void sendInput({
      type: "key",
      tabId: activeTabId ?? undefined,
      action: "press",
      key: playwrightKey,
      ...(modifiers.length > 0 ? { modifiers } : {}),
    });
  };

  if (!browserActive) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[var(--k3-text-tertiary)]">
        <Globe className="h-6 w-6 text-[var(--k3-text-tertiary)]" />
        <p>
          {t(
            "Click Launch to start the VPS Playwright browser and stream live frames.",
            "Klik Jalankan untuk memulai browser Playwright VPS dan menampilkan stream frame langsung.",
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <div className="k3-pane flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--k3-border-subtle)] px-2.5 py-1.5 text-[10px]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-300">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
            VPS
          </span>
          {frame && frame.width > 0 ? (
            <span className="shrink-0 font-mono text-[var(--k3-text-tertiary)]">
              {frame.width}×{frame.height}
            </span>
          ) : null}
          {interactiveEnabled ? (
            <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-300">
              <Keyboard className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">
                {focused
                  ? t("Input Active", "Input Aktif")
                  : t("Click viewport to control", "Klik layar untuk kendali")}
              </span>
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[var(--k3-text-tertiary)]">
              <Lock className="h-2.5 w-2.5 shrink-0" />
              {t("View Only", "Lihat Saja")}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {!recording &&
          typeof window !== "undefined" &&
          typeof window.sapbot?.browserSetTakeover === "function" ? (
            <button
              type="button"
              disabled={togglingTakeover}
              onClick={() => void handleToggleSharedTakeover()}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium transition disabled:opacity-50 ${
                takeoverActive
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                  : "border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
              }`}
            >
              <Hand className="h-2.5 w-2.5" />
              {takeoverActive
                ? t("Hand Back to Agent", "Serahkan ke Agen")
                : t("Take Over Browser", "Ambil Alih Browser")}
            </button>
          ) : !takeoverActive && !recording ? (
            <button
              type="button"
              onClick={() => setManualInteractive((prev) => !prev)}
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-medium transition ${
                manualInteractive ? "border-amber-500/50 bg-amber-500/15 text-amber-200" : "k3-cta-secondary"
              }`}
            >
              <Hand className="h-2.5 w-2.5" />
              {manualInteractive ? t("Interactive", "Interaktif") : t("Interact", "Kendalikan")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void fetchFrame()}
            aria-label={t("Refresh browser frame", "Segarkan frame browser")}
            className="k3-cta-secondary rounded p-1"
          >
            <RefreshCw className={`h-2.5 w-2.5 ${fetching ? "animate-spin" : ""}`} />
          </button>
          {pipModal && onClosePip ? (
            <button
              type="button"
              onClick={onClosePip}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded px-1.5 py-0.5"
            >
              <PictureInPicture2 className="h-2.5 w-2.5" />
              {t("Dock", "Tautkan")}
            </button>
          ) : null}
        </div>
      </div>

      <div
        ref={viewportRef}
        role="application"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: interactive browser stage with role="application" captures keyboard input directly
        tabIndex={0}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={handleKeyDown}
        aria-label={t("Remote VPS Browser Viewport", "Layar Browser VPS Remote")}
        className={`k3-surface relative flex flex-1 items-center justify-center overflow-hidden rounded-none border-0 ${
          focused && interactiveEnabled
            ? "ring-1 ring-inset ring-amber-500/60"
            : "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#3b82f6]"
        } ${compact ? "min-h-[180px]" : "min-h-[220px]"}`}
      >
        {frame?.dataUrl ? (
          // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard input is captured on the parent application viewport
          <img
            ref={imgRef}
            src={frame.dataUrl}
            alt={frame.title || frame.url || "Remote VPS Browser"}
            draggable={false}
            onClick={handleMouseClick}
            onContextMenu={handleContextMenu}
            onWheel={handleWheel}
            className={`max-h-full max-w-full select-none object-contain ${
              interactiveEnabled ? "cursor-pointer" : "cursor-default"
            }`}
          />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-xs text-[var(--k3-text-tertiary)]">
            <RefreshCw className="h-4 w-4 animate-spin text-[var(--k3-text-tertiary)]" />
            <span>{t("Capturing VPS browser frame...", "Mengambil frame browser VPS...")}</span>
          </div>
        )}
      </div>
    </div>
  );
}
