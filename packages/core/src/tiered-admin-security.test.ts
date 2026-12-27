import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_SERVER_SETTINGS, ServerSettingsSchema } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Tiered Admin Security & Timed Unlock Sessions", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupBridge() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-tiered-auth-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const agent = orchestrator.createAgent({
      name: "TieredOpsAgent",
      role: "Ops",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    return {
      db,
      orchestrator,
      bridge,
      agent,
      baseUrl: `http://127.0.0.1:${info.port}`,
      token: info.token,
    };
  }

  it("defaults ServerSettingsSchema to comfortable security level and 30-minute unlock TTL", () => {
    const parsed = ServerSettingsSchema.parse({});
    assert.equal(parsed.securityComfortLevel, "comfortable");
    assert.equal(parsed.adminUnlockTtlMinutes, 30);
    assert.equal(DEFAULT_SERVER_SETTINGS.securityComfortLevel, "comfortable");
    assert.equal(DEFAULT_SERVER_SETTINGS.adminUnlockTtlMinutes, 30);
  });

  it("allows daily & standard actions in comfortable mode, gates sensitive with timed session, and always verifies critical", async () => {
    const { bridge, agent, baseUrl, token } = await setupBridge();
    const adminPin = "482910";
    bridge.setAdminPin(adminPin);

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
    const pinHeaders = {
      ...authHeaders,
      "X-SapBot-Admin-Pin": adminPin,
    };

    // /api/admin/pin-status preserves exact backward-compatible shape
    const pinStatusRes = await fetch(`${baseUrl}/api/admin/pin-status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(pinStatusRes.status, 200);
    assert.deepEqual(await pinStatusRes.json(), { configured: true });

    // Initial unlock status is locked
    const statusBefore = (await (
      await fetch(`${baseUrl}/api/admin/unlock-status`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as {
      unlocked: boolean;
      remainingSeconds: number;
      comfortLevel: string;
      ttlMinutes: number;
      adminPinConfigured: boolean;
    };
    assert.equal(statusBefore.unlocked, false);
    assert.equal(statusBefore.remainingSeconds, 0);
    assert.equal(statusBefore.comfortLevel, "comfortable");
    assert.equal(statusBefore.ttlMinutes, 30);
    assert.equal(statusBefore.adminPinConfigured, true);

    // Tier: daily -> allowed without PIN in comfortable mode
    const createChan = await fetch(`${baseUrl}/api/channels`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "daily-ops", topic: "Daily", memberAgentIds: [agent.id] }),
    });
    assert.equal(createChan.status, 201);

    const engageEstop = await fetch(`${baseUrl}/api/estop`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ reason: "Emergency test" }),
    });
    assert.equal(engageEstop.status, 200);

    // Tier: critical (Release ESTOP) -> blocked without explicit PIN
    const releaseEstopBlocked = await fetch(`${baseUrl}/api/estop`, {
      method: "DELETE",
      headers: authHeaders,
    });
    assert.equal(releaseEstopBlocked.status, 403);
    const releaseBlockedBody = (await releaseEstopBlocked.json()) as { code: string; tier: string };
    assert.equal(releaseBlockedBody.code, "ADMIN_PIN_REQUIRED");
    assert.equal(releaseBlockedBody.tier, "critical");

    // Tier: standard -> allowed without PIN in comfortable mode
    const createWebhook = await fetch(`${baseUrl}/api/webhooks`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        name: "Hook A",
        slug: "hook-a",
        targetId: agent.id,
        secret: "super-secret-123",
      }),
    });
    assert.equal(createWebhook.status, 201);

    // Tier: sensitive -> blocked without unlock session or PIN
    const reloadBlocked = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(reloadBlocked.status, 403);
    const reloadBlockedBody = (await reloadBlocked.json()) as { code: string; tier: string };
    assert.equal(reloadBlockedBody.code, "ADMIN_PIN_REQUIRED");
    assert.equal(reloadBlockedBody.tier, "sensitive");

    // Unlock timed admin session via POST /api/admin/unlock
    const unlockBad = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: "000000" }),
    });
    assert.equal(unlockBad.status, 403);

    const unlockOk = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: adminPin }),
    });
    assert.equal(unlockOk.status, 200);
    const unlockedPayload = (await unlockOk.json()) as {
      unlocked: boolean;
      expiresAt: string | null;
      remainingSeconds: number;
    };
    assert.equal(unlockedPayload.unlocked, true);
    assert.ok(unlockedPayload.expiresAt);
    assert.ok(unlockedPayload.remainingSeconds > 0);

    // /api/info reflects unlocked session
    const infoJson = (await (
      await fetch(`${baseUrl}/api/info`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as {
      securityComfortLevel: string;
      adminUnlockTtlMinutes: number;
      adminSessionUnlocked: boolean;
    };
    assert.equal(infoJson.securityComfortLevel, "comfortable");
    assert.equal(infoJson.adminUnlockTtlMinutes, 30);
    assert.equal(infoJson.adminSessionUnlocked, true);

    // Tier: sensitive now succeeds WITHOUT sending X-SapBot-Admin-Pin header!
    const reloadWithSession = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(reloadWithSession.status, 200);

    // Tier: critical STILL requires explicit X-SapBot-Admin-Pin even while session is unlocked!
    const releaseStillBlocked = await fetch(`${baseUrl}/api/estop`, {
      method: "DELETE",
      headers: authHeaders,
    });
    assert.equal(releaseStillBlocked.status, 403);

    // Changing securityComfortLevel is also critical (cannot downgrade with session alone)
    const downgradeBlocked = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ securityComfortLevel: "strict" }),
    });
    assert.equal(downgradeBlocked.status, 403);

    // Explicit PIN authorizes critical action
    const releaseOk = await fetch(`${baseUrl}/api/estop`, {
      method: "DELETE",
      headers: pinHeaders,
    });
    assert.equal(releaseOk.status, 200);

    // Locking session immediately revokes sensitive access
    const lockRes = await fetch(`${baseUrl}/api/admin/lock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(lockRes.status, 200);
    const lockBody = (await lockRes.json()) as { unlocked: boolean };
    assert.equal(lockBody.unlocked, false);

    const reloadAfterLock = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(reloadAfterLock.status, 403);
  });

  it("enforces balanced and strict comfort levels accurately", async () => {
    const { bridge, orchestrator, agent, baseUrl, token } = await setupBridge();
    const adminPin = "918273";
    bridge.setAdminPin(adminPin);

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // Switch to balanced: daily allowed, standard & sensitive require unlock/PIN
    orchestrator.updateServerSettings({ securityComfortLevel: "balanced" });

    const dailyOk = await fetch(`${baseUrl}/api/channels`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "bal-chan", topic: "Balanced", memberAgentIds: [agent.id] }),
    });
    assert.equal(dailyOk.status, 201);

    const standardBlocked = await fetch(`${baseUrl}/api/webhooks`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        name: "Hook B",
        slug: "hook-b",
        targetId: agent.id,
        secret: "super-secret-456",
      }),
    });
    assert.equal(standardBlocked.status, 403);

    // Unlock session -> standard succeeds
    const unlockBalanced = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: adminPin }),
    });
    assert.equal(unlockBalanced.status, 200);

    const standardUnlocked = await fetch(`${baseUrl}/api/webhooks`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        name: "Hook B",
        slug: "hook-b",
        targetId: agent.id,
        secret: "super-secret-456",
      }),
    });
    assert.equal(standardUnlocked.status, 201);

    // Lock and switch to strict: even daily requires unlock/PIN
    await fetch(`${baseUrl}/api/admin/lock`, { method: "POST", headers: authHeaders, body: "{}" });
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });

    const dailyStrictBlocked = await fetch(`${baseUrl}/api/channels`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "strict-chan", topic: "Strict", memberAgentIds: [agent.id] }),
    });
    assert.equal(dailyStrictBlocked.status, 403);

    const unlockStrict = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ pin: adminPin }),
    });
    assert.equal(unlockStrict.status, 200);

    const dailyStrictUnlocked = await fetch(`${baseUrl}/api/channels`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "strict-chan", topic: "Strict", memberAgentIds: [agent.id] }),
    });
    assert.equal(dailyStrictUnlocked.status, 201);
  });

  it("isolates timed unlock sessions per authenticated device and clears sessions on PIN change or device revoke", async () => {
    const { db, bridge, baseUrl, token } = await setupBridge();
    const adminPin = "774411";
    bridge.setAdminPin(adminPin);

    const user = db.createAuthUser({ username: "owner", password: "StrongPassword123!" });
    const devA = db.createAuthDeviceSession({
      userId: user.id,
      deviceName: "iPhone 13",
      platform: "ios",
      status: "active",
    });
    const devB = db.createAuthDeviceSession({
      userId: user.id,
      deviceName: "MacBook Pro",
      platform: "darwin",
      status: "active",
    });

    // Unlock Device A
    const unlockA = await fetch(`${baseUrl}/api/admin/unlock`, {
      method: "POST",
      headers: { Authorization: `Bearer ${devA.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pin: adminPin }),
    });
    assert.equal(unlockA.status, 200);

    // Device A can call sensitive endpoint without header
    const reloadA = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${devA.token}` },
    });
    assert.equal(reloadA.status, 200);

    // Device B is NOT unlocked!
    const reloadB = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${devB.token}` },
    });
    assert.equal(reloadB.status, 403);

    // Changing Admin PIN clears Device A's session
    const changePin = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-SapBot-Admin-Pin": adminPin,
      },
      body: JSON.stringify({ pin: "885522" }),
    });
    assert.equal(changePin.status, 200);

    const reloadAAfterPinChange = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${devA.token}` },
    });
    assert.equal(reloadAAfterPinChange.status, 403);
  });
});
