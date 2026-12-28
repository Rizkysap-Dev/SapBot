import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { BRIDGE_ADMIN_PIN_HASH_KEY, hashAdminPin, isValidSixDigitPin } from "./server/http-helpers.js";
import { WEB_DASHBOARD_CSS, WEB_DASHBOARD_HTML, WEB_DASHBOARD_JS } from "./server/web-dashboard.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Unified 2-Secret Security Model (Owner Password + 6-Digit PIN & Compact Web UI)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupBridgeWithOwner(ownerPassword = "OwnerPass!2026") {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-two-secret-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0, mode: "vps" });
    const info = await bridge.start();
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "owner",
        password: ownerPassword,
        deviceName: "Primary Mac",
        platform: "macos",
      }),
    });
    assert.equal(setupRes.status, 201);
    const setupData = (await setupRes.json()) as { token: string };

    return {
      db,
      orchestrator,
      bridge,
      baseUrl,
      masterToken: info.token,
      deviceToken: setupData.token,
      ownerPassword,
    };
  }

  it("validates 6-digit numeric PIN helper and enforces 6 numeric digits on POST /api/admin/pin", async () => {
    assert.equal(isValidSixDigitPin("482910"), true);
    assert.equal(isValidSixDigitPin("000123"), true);
    assert.equal(isValidSixDigitPin("1234"), false);
    assert.equal(isValidSixDigitPin("12345"), false);
    assert.equal(isValidSixDigitPin("1234567"), false);
    assert.equal(isValidSixDigitPin("abc123"), false);
    assert.equal(isValidSixDigitPin("12 345"), false);

    const { baseUrl, deviceToken, ownerPassword } = await setupBridgeWithOwner();
    const headers = {
      Authorization: `Bearer ${deviceToken}`,
      "Content-Type": "application/json",
    };

    for (const invalidPin of ["1234", "12345", "1234567", "abc123", "12a456"]) {
      const res = await fetch(`${baseUrl}/api/admin/pin`, {
        method: "POST",
        headers,
        body: JSON.stringify({ pin: invalidPin, ownerPassword }),
      });
      assert.equal(res.status, 400, `Expected 400 for non-6-digit PIN "${invalidPin}"`);
      const body = (await res.json()) as { error?: string };
      assert.match(body.error ?? "", /6 numeric digits/i);
    }

    const okRes = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers,
      body: JSON.stringify({ pin: "482910", ownerPassword }),
    });
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { configured: true });
  });

  it("stays 100% backward-compatible verifying legacy 4-32 char Admin PINs until replaced by a 6-digit PIN", async () => {
    const { db, baseUrl, deviceToken } = await setupBridgeWithOwner();
    const legacyPin = "LegacyAlphaPin!2026";
    // Simulate a pre-existing host database holding a legacy alphanumeric Admin PIN hash.
    db.setSetting(BRIDGE_ADMIN_PIN_HASH_KEY, hashAdminPin(legacyPin));

    const authHeaders = {
      Authorization: `Bearer ${deviceToken}`,
      "Content-Type": "application/json",
    };

    // 1. Legacy PIN verifies cleanly on /api/admin/unlock
    const unlockRes = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: legacyPin }),
    });
    assert.equal(unlockRes.status, 200);
    const unlockBody = (await unlockRes.json()) as { unlocked: boolean };
    assert.equal(unlockBody.unlocked, true);

    // 2. Legacy PIN works on direct header for sensitive/critical actions
    const pauseRes = await fetch(`${baseUrl}/api/bridge/pause`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": legacyPin },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(pauseRes.status, 200);
    const resumeRes = await fetch(`${baseUrl}/api/bridge/pause`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": legacyPin },
      body: JSON.stringify({ paused: false }),
    });
    assert.equal(resumeRes.status, 200);

    // 3. Updating from legacy PIN to another non-6-digit PIN is rejected (400)
    const badUpdateRes = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ currentPin: legacyPin, pin: "Short9" }),
    });
    assert.equal(badUpdateRes.status, 400);

    // 4. Updating from legacy PIN to a standard 6-digit PIN succeeds
    const goodUpdateRes = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ currentPin: legacyPin, pin: "654321" }),
    });
    assert.equal(goodUpdateRes.status, 200);

    // 5. Old legacy PIN is rejected; new 6-digit PIN unlocks cleanly
    const oldPinRes = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: legacyPin }),
    });
    assert.equal(oldPinRes.status, 403);

    const newPinRes = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: "654321" }),
    });
    assert.equal(newPinRes.status, 200);
  });

  it("resets a forgotten 6-digit PIN using Owner Password (even with stale PIN header) and enforces lockout on brute force", async () => {
    const { db, baseUrl, deviceToken, ownerPassword } = await setupBridgeWithOwner("ResetSecret!2026");
    const authHeaders = {
      Authorization: `Bearer ${deviceToken}`,
      "Content-Type": "application/json",
    };

    const initRes = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: "112233", ownerPassword }),
    });
    assert.equal(initRes.status, 200);

    // Wrong owner password must be rejected and preserve original PIN
    const wrongOwnerRes = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: "918273", ownerPassword: "WrongOwnerPassword!" }),
    });
    assert.equal(wrongOwnerRes.status, 403);

    // Valid owner password resets PIN even when an ambient stale X-SapBot-Admin-Pin header is attached
    const resetRes = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "000000" },
      body: JSON.stringify({ pin: "918273", ownerPassword }),
    });
    assert.equal(resetRes.status, 200);

    const auditEntries = db.listAuditLogs({ limit: 20 }).logs;
    assert.ok(
      auditEntries.some((entry) => entry.action === "Reset Security PIN via Owner Password"),
      "Expected audit log to record PIN reset via Owner Password",
    );

    const oldUnlock = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: "112233" }),
    });
    assert.equal(oldUnlock.status, 403);

    const newUnlock = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: "918273" }),
    });
    assert.equal(newUnlock.status, 200);

    // Strict cooldown lockout after repeated failed PIN attempts
    let hitLockout = false;
    for (let i = 0; i < 8; i += 1) {
      const attempt = await fetch(`${baseUrl}/api/admin/unlock`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ pin: "000000" }),
      });
      if (attempt.status === 429) {
        hitLockout = true;
        assert.ok(Number(attempt.headers.get("retry-after") ?? "0") > 0);
        break;
      }
      assert.equal(attempt.status, 403);
    }
    assert.equal(
      hitLockout,
      true,
      "Expected strict cooldown lockout (429) after repeated wrong PIN attempts",
    );
  });

  it("updates Owner Account Password via POST /api/auth/change-password with validation, audit log, and rate-limit lockout", async () => {
    const { db, baseUrl, deviceToken, ownerPassword } = await setupBridgeWithOwner("InitialOwner!2026");
    const authHeaders = {
      Authorization: `Bearer ${deviceToken}`,
      "Content-Type": "application/json",
    };

    // Short new password rejected with 400
    const shortRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ currentPassword: ownerPassword, newPassword: "short" }),
    });
    assert.equal(shortRes.status, 400);

    // Wrong current password rejected with 403
    const wrongCurrentRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ currentPassword: "NotTheCurrentPassword!", newPassword: "UpdatedOwner!2026" }),
    });
    assert.equal(wrongCurrentRes.status, 403);

    // Valid current + new password succeeds
    const okRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ currentPassword: ownerPassword, newPassword: "UpdatedOwner!2026" }),
    });
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true, username: "owner" });

    const auditEntries = db.listAuditLogs({ limit: 20 }).logs;
    assert.ok(
      auditEntries.some((entry) => entry.action === "Owner Password Changed"),
      "Expected audit log to record Owner Password change",
    );

    // Old password can no longer log in; new password logs in cleanly
    const oldLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "owner", password: ownerPassword, deviceName: "Second Device" }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "owner", password: "UpdatedOwner!2026", deviceName: "Second Device" }),
    });
    assert.equal(newLogin.status, 200);

    // Repeated wrong currentPassword attempts trigger 429 lockout
    let hitRateLimit = false;
    for (let i = 0; i < 10; i += 1) {
      const badTry = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ currentPassword: "BadCurrentPassword!", newPassword: "AnotherOwner!2026" }),
      });
      if (badTry.status === 429) {
        hitRateLimit = true;
        break;
      }
      assert.equal(badTry.status, 403);
    }
    assert.equal(hitRateLimit, true, "Expected rate-limit lockout (429) on repeated wrong Owner passwords");
  });

  it("renders Hosted Web Console with 1 Compact Security Status Card, collapsed Advanced Security accordion, and strict CSP", () => {
    assert.doesNotMatch(WEB_DASHBOARD_HTML, /<script[^>]*>[^<\s]/i);
    assert.doesNotMatch(WEB_DASHBOARD_HTML, /\sstyle\s*=/i);
    assert.doesNotMatch(WEB_DASHBOARD_JS, /\.innerHTML\s*=/);
    assert.doesNotMatch(WEB_DASHBOARD_JS, /\.style\.\w+\s*=/);
    assert.doesNotThrow(() => new Function(WEB_DASHBOARD_JS));

    for (const marker of [
      "security-status-card",
      "advanced-security-accordion",
      "Enable Passkey (Face ID / Touch ID)",
      "Forgot PIN? Reset with Owner Password",
      "Owner Account Password",
      "/api/auth/change-password",
      "Security PIN must be exactly 6 numeric digits.",
      'inputmode: "numeric"',
      "Resume Bridge",
    ]) {
      assert.ok(WEB_DASHBOARD_JS.includes(marker), `Expected WEB_DASHBOARD_JS to include ${marker}`);
    }

    assert.ok(WEB_DASHBOARD_HTML.includes('inputmode="numeric"'));
    assert.ok(WEB_DASHBOARD_HTML.includes("Security PIN Required"));
    assert.ok(WEB_DASHBOARD_CSS.includes(".security-status-grid"));
    assert.ok(WEB_DASHBOARD_CSS.includes(".security-accordion"));
  });
});
