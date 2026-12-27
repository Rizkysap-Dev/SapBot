/**
 * Shared desktop UI glossary and platform-aware display helpers so labels,
 * keyboard shortcut hints, and default thread names stay consistent across
 * onboarding, sidebar, dock, and settings.
 */

export function isMacDesktopPlatform(platform?: string): boolean {
  const value =
    platform ?? (typeof navigator !== "undefined" ? navigator.platform || navigator.userAgent : "");
  return /mac|darwin/i.test(value);
}

/**
 * Formats a macOS-style shortcut string (e.g. `"⌘⇧Space"`, `"⌘,"`) for the active OS.
 */
export function formatPlatformShortcut(macShortcut: string, platform?: string): string {
  if (isMacDesktopPlatform(platform)) return macShortcut;
  return macShortcut
    .replaceAll("⌘", "Ctrl+")
    .replaceAll("⇧", "Shift+")
    .replaceAll("⌥", "Alt+")
    .replace(/\+\+/g, "+");
}

/**
 * Localizes only the built-in default `"Main Thread"` label for display without
 * mutating persisted database titles or custom user-renamed threads.
 */
export function formatDefaultThreadTitle(title: string, isIndonesian: boolean): string {
  if (title === "Main Thread" && isIndonesian) {
    return "Thread Utama";
  }
  return title;
}

export const UI_GLOSSARY = {
  connectPhone: { en: "Connect Phone", id: "Hubungkan Ponsel" },
  usageAndCosts: { en: "Usage & Costs", id: "Penggunaan & Biaya" },
  createFirstAgent: { en: "Create Your First Agent", id: "Buat Agen Pertama Anda" },
  createFirstAgentNow: { en: "Create First Agent Now", id: "Buat Agen Pertama Sekarang" },
} as const;
