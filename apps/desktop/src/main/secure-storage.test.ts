import assert from "node:assert/strict";
import { it } from "node:test";
import { hasProtectedStorage } from "./secure-storage.js";

it("requires a working Linux keyring even when encryption reports availability", () => {
  const backend = (name: string) => ({
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => name,
  });
  for (const name of ["basic_text", "unknown", ""])
    assert.equal(hasProtectedStorage(backend(name), "linux"), false);
  for (const name of ["gnome_libsecret", "kwallet5", "kwallet6"])
    assert.equal(hasProtectedStorage(backend(name), "linux"), true);
  assert.equal(hasProtectedStorage(backend("unknown"), "darwin"), true);
  assert.equal(
    hasProtectedStorage({ ...backend("kwallet"), isEncryptionAvailable: () => false }, "linux"),
    false,
  );
});
