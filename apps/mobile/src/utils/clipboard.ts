import * as Clipboard from "expo-clipboard";
import { Platform } from "react-native";

/**
 * Copies text directly to the native OS clipboard (iOS/Android via expo-clipboard,
 * Web via navigator.clipboard) without ever popping up the OS Share Sheet.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (Platform.OS === "web") {
      const nav = (
        globalThis as { navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } } }
      ).navigator;
      if (nav?.clipboard?.writeText) {
        await nav.clipboard.writeText(text);
        return true;
      }
    }
    if (typeof Clipboard?.setStringAsync === "function") {
      await Clipboard.setStringAsync(text);
      return true;
    }
  } catch {
    // Ignore clipboard write errors in restricted environments
  }
  return false;
}
