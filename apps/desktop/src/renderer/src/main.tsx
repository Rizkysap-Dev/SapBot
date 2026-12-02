import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { ErrorBoundary } from "./components/ErrorBoundary.js";
import { HudOverlayViews, type HudSurfaceKind } from "./components/HudOverlayViews.js";
import { SapMotionProvider } from "./components/MotionPrimitives.js";
import "./styles/app.css";

const surfaceParam = new URLSearchParams(window.location.search).get("surface");
const hudSurface: HudSurfaceKind | null =
  surfaceParam === "cua-overlay"
    ? "cua-overlay"
    : surfaceParam === "voice-hud"
      ? "voice-hud"
      : surfaceParam === "spotlight"
        ? "spotlight"
        : surfaceParam === "status-pill"
          ? "status-pill"
          : null;

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(
    <StrictMode>
      <SapMotionProvider>
        <ErrorBoundary>{hudSurface ? <HudOverlayViews surface={hudSurface} /> : <App />}</ErrorBoundary>
      </SapMotionProvider>
    </StrictMode>,
  );
}
