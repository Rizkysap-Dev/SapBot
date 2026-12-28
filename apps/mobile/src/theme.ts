import { useSyncExternalStore } from "react";
import { useColorScheme } from "react-native";
import { readStorageItem, writeStorageItem } from "./storage";
import { HORIZON, HORIZON_LIGHT, type HorizonPalette, MOBILE_ACCENT_HEX } from "./themePalette";
import { createThemePreferenceStore, resolveThemeMode } from "./themePreference";

export type { MobileThemePreference } from "./themePreference";
export { HORIZON, HORIZON_LIGHT, type HorizonPalette, MOBILE_ACCENT_HEX };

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

export function useHorizonPalette(): HorizonPalette {
  const scheme = useColorScheme();
  const pref = useMobileThemePreference();
  return resolveThemeMode(pref, scheme) === "light" ? HORIZON_LIGHT : HORIZON;
}
