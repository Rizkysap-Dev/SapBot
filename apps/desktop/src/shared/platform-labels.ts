export type NormalizedDesktopPlatform = "darwin" | "win32" | "linux";

export function detectDesktopPlatform(platform?: string): NormalizedDesktopPlatform {
  if (platform === "win32" || platform === "darwin" || platform === "linux") {
    return platform;
  }
  if (typeof navigator !== "undefined") {
    const ua = navigator.userAgent.toLowerCase();
    if (ua.includes("windows")) return "win32";
    if (ua.includes("linux") && !ua.includes("mac")) return "linux";
  }
  return "darwin";
}

export function isDarwinPlatform(platform?: string): boolean {
  return detectDesktopPlatform(platform) === "darwin";
}

export function formatModKey(platform?: string): string {
  return isDarwinPlatform(platform) ? "⌘" : "Ctrl";
}

export function formatAltKey(platform?: string): string {
  return isDarwinPlatform(platform) ? "Option" : "Alt";
}

export function getFileManagerLabel(platform?: string): { en: string; id: string } {
  const p = detectDesktopPlatform(platform);
  if (p === "win32") return { en: "File Explorer", id: "File Explorer" };
  if (p === "linux") return { en: "File Manager", id: "Manajer Berkas" };
  return { en: "Finder", id: "Finder" };
}

export function getCliDefaultPath(platform?: string): string {
  const p = detectDesktopPlatform(platform);
  if (p === "win32") return "%LocalAppData%\\Programs\\SapBot\\resources\\bin\\sapbot-cli.mjs";
  if (p === "linux") return "/opt/SapBot/resources/bin/sapbot-cli.mjs";
  return "/Applications/SapBot.app/Contents/Resources/bin/sapbot-cli.mjs";
}

export function scaleBoundsForZoom(
  rect: { left: number; top: number; width: number; height: number },
  interfaceZoomPercent: number | string = 100,
): { x: number; y: number; width: number; height: number } {
  const zoomFactor = Math.max(0.5, (Number(interfaceZoomPercent) || 100) / 100);
  return {
    x: Math.max(0, Math.round(rect.left * zoomFactor)),
    y: Math.max(0, Math.round(rect.top * zoomFactor)),
    width: Math.max(0, Math.round(rect.width * zoomFactor)),
    height: Math.max(0, Math.round(rect.height * zoomFactor)),
  };
}
