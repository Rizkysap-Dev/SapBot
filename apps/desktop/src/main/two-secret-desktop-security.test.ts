import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { createRemoteBridgeDesktopApi } from "../shared/remote-bridge-desktop-api.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("Desktop Unified 2-Secret Security Model & Compact Security UI", () => {
  it("forwards changeOwnerPassword to POST /api/auth/change-password over Remote Bridge", async () => {
    const calls: Array<{ method: string; reqPath: string; body?: unknown }> = [];
    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.11.0",
        platform: "linux",
        workspaceRoot: "/data",
        dbPath: "/data/sapbot.db",
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      request: async <T = unknown>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        calls.push({ method, reqPath, body });
        return { ok: true, username: "owner" } as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    });

    assert.ok(api.changeOwnerPassword, "Expected changeOwnerPassword method on remote bridge desktop API");
    const res = await api.changeOwnerPassword({
      currentPassword: "OldOwnerPassword!1",
      newPassword: "NewOwnerPassword!2",
    });
    assert.deepEqual(res, { ok: true, username: "owner" });
    assert.deepEqual(calls, [
      {
        method: "POST",
        reqPath: "/api/auth/change-password",
        body: {
          currentPassword: "OldOwnerPassword!1",
          newPassword: "NewOwnerPassword!2",
        },
      },
    ]);
  });

  it("enforces 6-digit numeric PIN on local IPC and omits stale storedPin on Owner Password reset in remote-manager", () => {
    const ipcSrc = readRepoFile("apps/desktop/src/main/ipc.ts");
    assert.ok(ipcSrc.includes("DESKTOP_AUTH_IPC_CHANNELS.changeOwnerPassword"));
    assert.ok(ipcSrc.includes("updateOwnerPasswordAsync"));
    assert.ok(ipcSrc.includes('.regex(/^\\d{6}$/, "Security PIN must be exactly 6 numeric digits (0-9).")'));

    const remoteMgrSrc = readRepoFile("apps/desktop/src/main/remote-manager.ts");
    assert.ok(
      remoteMgrSrc.includes(
        "const currentPin = input.currentPin?.trim() || (ownerPassword ? undefined : storedPin) || undefined;",
      ),
      "remote-manager setVpsAdminPin must not send stale cached storedPin when resetting via ownerPassword",
    );
  });

  it("renders 1 Compact Security Status Card, collapsed Advanced Security accordion, and numeric PIN inputs in Desktop UI", () => {
    const securityTab = readRepoFile(
      "apps/desktop/src/renderer/src/components/settings/personal/ProfileAndMobileTab.tsx",
    );
    for (const marker of [
      "const [advancedSecurityOpen, setAdvancedSecurityOpen] = useState(false);",
      "Security Status",
      "Status Keamanan",
      "Advanced Security",
      "Pengaturan Keamanan Lanjutan",
      "Forgot PIN? Reset via Owner Password",
      "Lupa PIN? Reset pakai Password Owner",
      "Change Owner Account Password",
      "Ubah Password Akun Owner",
      "window.sapbot.changeOwnerPassword",
      'inputMode="numeric"',
      "maxLength={6}",
      "if (!/^\\d{6}$/.test(pin))",
    ]) {
      assert.ok(securityTab.includes(marker), `Expected ProfileAndMobileTab.tsx to include ${marker}`);
    }

    const pinModal = readRepoFile("apps/desktop/src/renderer/src/components/AdminPinUnlockModal.tsx");
    assert.ok(pinModal.includes('inputMode="numeric"'));
    assert.ok(pinModal.includes("Security PIN Required"));
    assert.ok(pinModal.includes("PIN Keamanan Diperlukan"));
  });
});
