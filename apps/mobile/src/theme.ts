import { useSyncExternalStore } from "react";
import { useColorScheme } from "react-native";
import { readStorageItem, writeStorageItem } from "./storage";
import { createThemePreferenceStore, resolveThemeMode } from "./themePreference";

export type { MobileThemePreference } from "./themePreference";

const THEME_STORAGE_KEY = "sapbot.mobile_theme.v1";
const theme = createThemePreferenceStore(
  () => readStorageItem(THEME_STORAGE_KEY),
  (pref) => writeStorageItem(THEME_STORAGE_KEY, pref),
);

export const loadMobileThemePreference = theme.load;
export const setMobileThemePreference = theme.set;

export function useMobileThemePreference() {
  return useSyncExternalStore(theme.subscribe, theme.getSnapshot, theme.getSnapshot);
}

/**
 * Horizon Matte Solid shared colors for SapBot Mobile.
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
  accentSoft: string;
  sky: string;
  rose: string;
  emerald: string;
  amber: string;
  violet: string;
  cyan: string;
  danger: string;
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
  accentSoft: "#D4D4D8",
  sky: "#3B9EFF",
  rose: "#FF4D8D",
  emerald: "#2CE58B",
  amber: "#FF9829",
  violet: "#A67BFF",
  cyan: "#29E0D4",
  danger: "#FF5468",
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
  accentSoft: "#3F414A",
  sky: "#0284C7",
  rose: "#E11D64",
  emerald: "#16A34A",
  amber: "#D97706",
  violet: "#7C3AED",
  cyan: "#0D9488",
  danger: "#DC2626",
  text: "#0F1013",
  textSecondary: "#2C2E35",
  textMuted: "#4E5058",
  textSubtle: "#6E707A",
};

export function useHorizonPalette(): HorizonPalette {
  const scheme = useColorScheme();
  const pref = useMobileThemePreference();
  return resolveThemeMode(pref, scheme) === "light" ? HORIZON_LIGHT : HORIZON;
}

export const MOBILE_ACCENT_HEX: Record<string, string> = {
  rose: "#FF4D8D",
  sky: "#3B9EFF",
  emerald: "#2CE58B",
  amber: "#FF9829",
  violet: "#A67BFF",
  cyan: "#29E0D4",
};
