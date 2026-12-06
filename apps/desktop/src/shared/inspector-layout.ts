export interface DynamicInspectorBoundsParams {
  viewportWidth: number;
  minWidth: number;
  maxWidth: number;
  reservedHorizontalPx?: number;
}

/**
 * Computes the maximum inspector panel width so the center chat/channel column
 * retains a readable minimum width alongside collapsed or expanded sidebars.
 */
export function computeDynamicInspectorMaxWidth(params: DynamicInspectorBoundsParams): number {
  const reserved = Math.max(360, Math.round(params.reservedHorizontalPx ?? 620));
  return Math.max(params.minWidth, Math.min(params.maxWidth, params.viewportWidth - reserved));
}
