import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

// Provide lightweight electron stub if not already mocked when running standalone
if (!process.versions.electron) {
  const bunTest = (await import("bun:test" as string)) as {
    mock: { module: (name: string, factory: () => Record<string, unknown>) => void };
  };
  bunTest.mock.module("electron", () => ({
    app: { getPath: () => os.tmpdir() },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (s: string) => Buffer.from(s, "utf8"),
      decryptString: (b: Buffer) => b.toString("utf8"),
    },
    systemPreferences: {
      canPromptTouchID: () => false,
      promptTouchID: async () => {
        throw new Error("Touch ID unavailable");
      },
    },
  }));
}

const { BiometricAdminPinStore } = await import("./biometric-admin-pin.js");

function xorSeal(text: string): Buffer {
  const raw = Buffer.from(text, "utf8");
  return Buffer.from(raw.map((b) => b ^ 0x5a));
}

function xorUnseal(buf: Buffer): string {
  return Buffer.from(buf.map((b) => b ^ 0x5a)).toString("utf8");
}

describe("Wave 7B: Desktop Biometric / Mac Password Admin PIN Store", () => {
  it("encrypts PIN with Keychain seal (never plaintext on disk) and requires Touch ID or Mac password before decrypting", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave7b-"));
    let touchIdShouldPass = true;
    let touchIdPrompts = 0;
    let currentTime = 1_000;

    try {
      const store = new BiometricAdminPinStore(tmpDir, {
        platform: "darwin",
        username: "rizkysap",
        isSafeStorageAvailable: () => true,
        encryptString: xorSeal,
        decryptString: xorUnseal,
        canPromptTouchID: () => true,
        promptTouchID: async () => {
          touchIdPrompts += 1;
          if (!touchIdShouldPass) {
            throw new Error("Biometric canceled");
          }
        },
        verifyMacPassword: async (_user, pw) => pw === "my-mac-login-pw",
        allowPlaintextFallback: false,
        now: () => currentTime,
      });

      const initial = store.getStatus("vps-1");
      assert.equal(initial.supported, true);
      assert.equal(initial.touchIdAvailable, true);
      assert.equal(initial.macPasswordAvailable, true);
      assert.equal(initial.hasStoredPin, false);

      const saved = store.savePin("vps-1", " 987654 ");
      assert.equal(saved.hasStoredPin, true);

      // Verify raw persisted JSON never contains the plaintext Admin PIN
      const diskRaw = readFileSync(path.join(tmpDir, "admin-pin-biometric.json"), "utf8");
      assert.equal(diskRaw.includes("987654"), false);
      assert.equal(diskRaw.includes('"enc"'), true);

      // Touch ID fail-closed when canceled/rejected
      touchIdShouldPass = false;
      const canceled = await store.unlockPin({ targetId: "vps-1", method: "touchid" });
      assert.equal(canceled.ok, false);
      if (!canceled.ok) assert.equal(canceled.errorCode, "touchid_failed");
      assert.equal(touchIdPrompts, 1);

      // Touch ID unlocks decrypted PIN on success
      touchIdShouldPass = true;
      const unlockedTouch = await store.unlockPin({ targetId: "vps-1", method: "touchid" });
      assert.deepEqual(unlockedTouch, { ok: true, pin: "987654" });

      // Empty or wrong Mac password stays fail-closed and rate-limits after 5 failures
      const emptyPw = await store.unlockPin({ targetId: "vps-1", method: "mac-password", macPassword: "" });
      assert.equal(emptyPw.ok, false);
      if (!emptyPw.ok) assert.equal(emptyPw.errorCode, "mac_password_empty");

      for (let i = 0; i < 4; i += 1) {
        const wrong = await store.unlockPin({
          targetId: "vps-1",
          method: "mac-password",
          macPassword: "wrong",
        });
        assert.equal(wrong.ok, false);
        if (!wrong.ok) assert.equal(wrong.errorCode, "mac_password_wrong");
      }
      const fifth = await store.unlockPin({
        targetId: "vps-1",
        method: "mac-password",
        macPassword: "wrong",
      });
      assert.equal(fifth.ok, false);
      if (!fifth.ok) assert.equal(fifth.errorCode, "rate_limited");

      // Even correct password is blocked while rate-limited
      const blocked = await store.unlockPin({
        targetId: "vps-1",
        method: "mac-password",
        macPassword: "my-mac-login-pw",
      });
      assert.equal(blocked.ok, false);
      if (!blocked.ok) assert.equal(blocked.errorCode, "rate_limited");

      // After cooldown, correct Mac password unlocks decrypted PIN
      currentTime += 65_000;
      const unlockedPw = await store.unlockPin({
        targetId: "vps-1",
        method: "mac-password",
        macPassword: "my-mac-login-pw",
      });
      assert.deepEqual(unlockedPw, { ok: true, pin: "987654" });

      // Clearing removes stored PIN
      const cleared = store.clearPin("vps-1");
      assert.equal(cleared.hasStoredPin, false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed on non-macOS hosts or when safeStorage is unavailable without fallback", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave7b-nonmac-"));
    try {
      const linuxStore = new BiometricAdminPinStore(tmpDir, {
        platform: "linux",
        username: "user",
        isSafeStorageAvailable: () => false,
        canPromptTouchID: () => false,
        allowPlaintextFallback: false,
      });
      assert.equal(linuxStore.getStatus("local").supported, false);
      assert.throws(() => linuxStore.savePin("local", "1234"), /Keychain|safeStorage/i);
      const res = await linuxStore.unlockPin({ targetId: "local", method: "touchid" });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.errorCode, "unsupported");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
