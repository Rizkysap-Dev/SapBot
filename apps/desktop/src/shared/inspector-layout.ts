export interface DynamicInspectorBoundsParams {
  viewportWidth: number;
  minWidth: number;
  maxWidth: number;
  reservedHorizontalPx?: number;
  /** CSS zoom scale factor applied on `.sapbot-root` (e.g. `1.15` for `115%`). Defaults to `1`. */
  zoomFactor?: number;
}

/**
 * Computes the maximum inspector panel width so the center chat/channel column
 * retains a readable minimum width alongside collapsed or expanded sidebars.
 */
export function computeDynamicInspectorMaxWidth(params: DynamicInspectorBoundsParams): number {
  const safeZoom =
    typeof params.zoomFactor === "number" && Number.isFinite(params.zoomFactor) && params.zoomFactor > 0.25
      ? params.zoomFactor
      : 1;
  const effectiveViewportWidth = params.viewportWidth / safeZoom;
  const reserved = Math.max(360, Math.round(params.reservedHorizontalPx ?? 620));
  return Math.max(params.minWidth, Math.min(params.maxWidth, Math.round(effectiveViewportWidth) - reserved));
}
