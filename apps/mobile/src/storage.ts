import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const webMemoryStorage = new Map<string, string>();

export async function readStorageItemStrict(key: string): Promise<string | null> {
  if (Platform.OS === "web") {
    return webMemoryStorage.get(key) ?? null;
  }
  return await SecureStore.getItemAsync(key);
}

export async function readStorageItem(key: string): Promise<string | null> {
  try {
    return await readStorageItemStrict(key);
  } catch {
    return null;
  }
}

export async function writeStorageItem(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    webMemoryStorage.set(key, value);
    return;
  }
  const accessibility = (
    SecureStore as { WHEN_UNLOCKED_THIS_DEVICE_ONLY?: SecureStore.KeychainAccessibilityConstant }
  ).WHEN_UNLOCKED_THIS_DEVICE_ONLY;
  if (accessibility !== undefined) {
    await SecureStore.setItemAsync(key, value, { keychainAccessible: accessibility });
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

export async function deleteStorageItem(key: string): Promise<void> {
  if (Platform.OS === "web") {
    webMemoryStorage.delete(key);
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Ignore missing entry or keystore error during delete.
  }
}
