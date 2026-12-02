export interface DisplayBoundsLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CuaOverlayPlacement {
  bounds: DisplayBoundsLike;
  localX: number;
  localY: number;
}

export function resolveCuaOverlayPlacement(
  x: number,
  y: number,
  getDisplayNearestPoint: (point: {
    x: number;
    y: number;
  }) => { bounds: DisplayBoundsLike } | null | undefined,
  getPrimaryDisplay: () => { bounds: DisplayBoundsLike },
): CuaOverlayPlacement {
  const targetPoint = {
    x: Number.isFinite(x) ? Math.round(x) : 0,
    y: Number.isFinite(y) ? Math.round(y) : 0,
  };
  const display = getDisplayNearestPoint(targetPoint) ?? getPrimaryDisplay();
  const bounds: DisplayBoundsLike = {
    x: Math.round(display.bounds.x),
    y: Math.round(display.bounds.y),
    width: Math.round(display.bounds.width),
    height: Math.round(display.bounds.height),
  };
  return {
    bounds,
    localX: targetPoint.x - bounds.x,
    localY: targetPoint.y - bounds.y,
  };
}

export function resolveVoiceHudPlacement(
  cursorPoint: { x: number; y: number } | null | undefined,
  getDisplayNearestPoint: (point: {
    x: number;
    y: number;
  }) => { workArea: DisplayBoundsLike } | null | undefined,
  getPrimaryDisplay: () => { workArea: DisplayBoundsLike },
  width = 568,
  height = 424,
): DisplayBoundsLike {
  const safePoint = {
    x: cursorPoint && Number.isFinite(cursorPoint.x) ? Math.round(cursorPoint.x) : 0,
    y: cursorPoint && Number.isFinite(cursorPoint.y) ? Math.round(cursorPoint.y) : 0,
  };
  const display = (cursorPoint ? getDisplayNearestPoint(safePoint) : null) ?? getPrimaryDisplay();
  const area = display.workArea;
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + 42),
    width,
    height,
  };
}

export function resolveSpotlightPlacement(
  cursorPoint: { x: number; y: number } | null | undefined,
  getDisplayNearestPoint: (point: {
    x: number;
    y: number;
  }) => { workArea: DisplayBoundsLike } | null | undefined,
  getPrimaryDisplay: () => { workArea: DisplayBoundsLike },
  width = 680,
  height = 472,
): DisplayBoundsLike {
  const safePoint = {
    x: cursorPoint && Number.isFinite(cursorPoint.x) ? Math.round(cursorPoint.x) : 0,
    y: cursorPoint && Number.isFinite(cursorPoint.y) ? Math.round(cursorPoint.y) : 0,
  };
  const display = (cursorPoint ? getDisplayNearestPoint(safePoint) : null) ?? getPrimaryDisplay();
  const area = display.workArea;
  const topOffset = Math.max(48, Math.round(area.height * 0.16));
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(Math.min(area.y + area.height - height - 24, area.y + topOffset)),
    width,
    height,
  };
}

export function resolveStatusPillPlacement(
  getPrimaryDisplay: () => { workArea: DisplayBoundsLike },
  width = 360,
  height = 54,
): DisplayBoundsLike {
  const area = getPrimaryDisplay().workArea;
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + 8),
    width,
    height,
  };
}

export function normalizeElectronAccelerator(rawShortcut: string | null | undefined): string {
  const trimmed = (rawShortcut ?? "").trim();
  if (!trimmed) return "Alt+Space";
  return trimmed
    .replace(/\bOption\b/gi, "Alt")
    .replace(/\bOpt\b/gi, "Alt")
    .replace(/\bCmd\b/gi, "Command");
}
