interface StorageBackend {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend(): string;
}

export function hasProtectedStorage(storage: StorageBackend, platform = process.platform): boolean {
  try {
    if (!storage.isEncryptionAvailable()) return false;
    if (platform !== "linux") return true;
    return ["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"].includes(
      storage.getSelectedStorageBackend(),
    );
  } catch {
    return false;
  }
}
