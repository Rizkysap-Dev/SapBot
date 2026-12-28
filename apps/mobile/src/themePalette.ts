/**
 * Pure Horizon Matte Solid palette tokens for SapBot Mobile.
 * Kept free of React Native runtime imports so theme contrast audits
 * and unit tests can import palettes directly in Node/Bun.
 */
export interface HorizonPalette {
  mode: "dark" | "light";
  outer: string;
  canvas: string;
  horizonTint: string;
  card: string;
  surface: string;
  surfaceActive: string;
  dock: string;
  dockActiveBg: string;
  dockActiveFg: string;
  border: string;
  borderStrong: string;
  accent: string;
  /** High-contrast foreground text/icon color rendered on top of `accent`. */
  accentText: string;
  /** Semantic alias for `accentText` (foreground on solid `accent` fills). */
  onAccent: string;
  /** Subtle surface fill paired with `text` for active chips and toggles. */
  accentSurface: string;
  accentSoft: string;
  sky: string;
  skySolid: string;
  onSky: string;
  rose: string;
  emerald: string;
  emeraldSolid: string;
  onEmerald: string;
  amber: string;
  amberSolid: string;
  onAmber: string;
  violet: string;
  cyan: string;
  danger: string;
  dangerSolid: string;
  onDanger: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  textSubtle: string;
}

export const HORIZON: HorizonPalette = {
  mode: "dark",
  outer: "#08090A",
  canvas: "#08090A",
  horizonTint: "#151952",
  card: "#0E0F12",
  surface: "#141518",
  surfaceActive: "#1C1D22",
  dock: "#08090A",
  dockActiveBg: "#F4F5F7",
  dockActiveFg: "#090A0C",
  border: "#1F2025",
  borderStrong: "#24252B",
  accent: "#F4F5F7",
  accentText: "#090A0C",
  onAccent: "#090A0C",
  accentSurface: "#23242B",
  accentSoft: "#D4D4D8",
  sky: "#3B9EFF",
  skySolid: "#3B9EFF",
  onSky: "#090A0C",
  rose: "#FF4D8D",
  emerald: "#2CE58B",
  emeraldSolid: "#2CE58B",
  onEmerald: "#08090A",
  amber: "#FF9829",
  amberSolid: "#FF9829",
  onAmber: "#090A0C",
  violet: "#A67BFF",
  cyan: "#29E0D4",
  danger: "#FF5468",
  dangerSolid: "#DC2626",
  onDanger: "#FFFFFF",
  text: "#F4F4F5",
  textSecondary: "#D4D4D8",
  textMuted: "#93959D",
  textSubtle: "#868891",
};

export const HORIZON_LIGHT: HorizonPalette = {
  mode: "light",
  outer: "#ECEEF2",
  canvas: "#F5F6F8",
  horizonTint: "#C4D0FC",
  card: "#FFFFFF",
  surface: "#F5F6F8",
  surfaceActive: "#F1F2F5",
  dock: "#FFFFFF",
  dockActiveBg: "#111216",
  dockActiveFg: "#FFFFFF",
  border: "#E2E4E9",
  borderStrong: "#D1D5DB",
  accent: "#111216",
  accentText: "#FFFFFF",
  onAccent: "#FFFFFF",
  accentSurface: "#E8ECF4",
  accentSoft: "#3F414A",
  sky: "#0284C7",
  skySolid: "#0369A1",
  onSky: "#FFFFFF",
  rose: "#E11D64",
  emerald: "#16A34A",
  emeraldSolid: "#15803D",
  onEmerald: "#FFFFFF",
  amber: "#D97706",
  amberSolid: "#D97706",
  onAmber: "#090A0C",
  violet: "#7C3AED",
  cyan: "#0D9488",
  danger: "#B91C1C",
  dangerSolid: "#DC2626",
  onDanger: "#FFFFFF",
  text: "#0F1013",
  textSecondary: "#2C2E35",
  textMuted: "#4E5058",
  textSubtle: "#6E707A",
};

export const MOBILE_ACCENT_HEX: Record<string, string> = {
  rose: "#FF4D8D",
  sky: "#3B9EFF",
  emerald: "#2CE58B",
  amber: "#FF9829",
  violet: "#A67BFF",
  cyan: "#29E0D4",
};
