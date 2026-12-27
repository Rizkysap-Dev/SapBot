import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));

function readRepoFile(relPath: string): string {
  const root = path.resolve(CURRENT_DIR, "../../../..");
  return readFileSync(path.join(root, relPath), "utf8");
}

describe("Stage 3 — Desktop Touch ID Seamless Unlock & Security Comfort Controls", () => {
  it("exposes timed admin unlock APIs in desktop-api.ts and preload/index.ts and warms unlock on prompt", () => {
    const apiSrc = readRepoFile("apps/desktop/src/shared/desktop-api.ts");
    const preloadSrc = readRepoFile("apps/desktop/src/preload/index.ts");

    assert.ok(apiSrc.includes("getAdminUnlockStatus?(): Promise<AdminUnlockStatus>"));
    assert.ok(
      apiSrc.includes("unlockAdminSession?(pin: string, ttlMinutes?: number): Promise<AdminUnlockStatus>"),
    );
    assert.ok(apiSrc.includes("lockAdminSession?(all?: boolean): Promise<AdminUnlockStatus>"));

    assert.ok(preloadSrc.includes('path: "/api/admin/unlock-status"'));
    assert.ok(preloadSrc.includes('path: "/api/admin/unlock"'));
    assert.ok(preloadSrc.includes('path: "/api/admin/lock"'));
    assert.ok(preloadSrc.includes("await remoteControlApi.unlockAdminSession?.(cleanPin)"));
  });

  it("verifies Admin PIN before saving to macOS Keychain in AdminPinUnlockModal and warms remote session on Touch ID", () => {
    const modalSrc = readRepoFile("apps/desktop/src/renderer/src/components/AdminPinUnlockModal.tsx");
    const bioSrc = readRepoFile("apps/desktop/src/renderer/src/components/BiometricAdminPinControl.tsx");

    assert.ok(modalSrc.includes("window.sapbot.remote?.unlockAdminSession"));
    assert.ok(modalSrc.includes("saveAdminPinBiometric"));
    assert.ok(modalSrc.includes("autoPromptTouchId"));
    assert.ok(bioSrc.includes("window.sapbot.remote?.unlockAdminSession?.(res.pin)"));
    assert.ok(bioSrc.includes("window.sapbot.remote?.unlockAdminSession?.(unlockRes.pin)"));
  });

  it("wires Security Comfort Level, Admin Unlock TTL, and live Lock/Unlock controls in Desktop Server Security Settings", () => {
    const settingsPageSrc = readRepoFile("apps/desktop/src/renderer/src/components/SettingsPage.tsx");
    const securitySrc = readRepoFile(
      "apps/desktop/src/renderer/src/components/settings/personal/ProfileAndMobileTab.tsx",
    );

    assert.ok(settingsPageSrc.includes("serverSettings={serverSettings}"));
    assert.ok(settingsPageSrc.includes("onUpdateServer={onUpdateServer}"));
    assert.ok(securitySrc.includes("securityComfortLevel"));
    assert.ok(securitySrc.includes("adminUnlockTtlMinutes"));
    assert.ok(securitySrc.includes("getAdminUnlockStatus"));
    assert.ok(securitySrc.includes("unlockAdminSession"));
    assert.ok(securitySrc.includes("lockAdminSession"));
  });
});
