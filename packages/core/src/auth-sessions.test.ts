import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { buildPairingUrl, parsePairingUrl } from "@sapbot/contracts";
import WebSocket from "ws";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function createTestServer(mode: "local" | "vps" = "vps") {
  const root = makeTempDir("sapbot-auth-sessions-");
  const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
    vaultKeyFilePath: path.join(root, ".vault-key"),
  });
  const workspaceManager = new WorkspaceManager(path.join(root, "SapBot"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    routinePollMs: 0,
    mode,
    version: "0.2.0-test",
  });
  const bridge = new HostBridgeServer({
    orchestrator,
    host: "127.0.0.1",
    port: 0,
    mode,
    version: "0.2.0-test",
    ...(mode === "vps" ? { publicUrl: "https://sapbot.example.com", trustProxy: true } : {}),
  });
  const info = await bridge.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;
  return {
    db,
    orchestrator,
    bridge,
    info,
    baseUrl,
    cleanup: async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    },
  };
}

describe("Built-in Auth, Device Sessions, Rate Limit & WS Tickets", () => {
  it("builds and parses #token= fragment pairing URLs with environmentId and legacy ?token= fallback", () => {
    const modern = buildPairingUrl({
      url: "https://bot.example.com",
      token: "pair-secret-123",
      name: "Hostinger VPS",
      environmentId: "env-abc-99",
    });
    assert.ok(modern.includes("#token=pair-secret-123"));
    assert.ok(!modern.includes("?token="));
    assert.deepEqual(parsePairingUrl(modern), {
      url: "https://bot.example.com",
      token: "pair-secret-123",
      name: "Hostinger VPS",
      environmentId: "env-abc-99",
    });

    const legacy = "sapbot://pair?url=http%3A%2F%2F192.168.1.5%3A4820&token=old-tok&name=Mac";
    assert.deepEqual(parsePairingUrl(legacy), {
      url: "http://192.168.1.5:4820",
      token: "old-tok",
      name: "Mac",
    });
  });

  it("handles v17 database auth_users and auth_devices lifecycle", () => {
    const root = makeTempDir("sapbot-db-auth-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"), {
      vaultKeyFilePath: path.join(root, ".vault-key"),
    });
    try {
      assert.equal(db.hasAuthUsers(), false);
      const owner = db.createAuthUser({ username: "Owner", password: "SuperStrongPassword1!" });
      assert.equal(owner.username, "owner");
      assert.equal(db.hasAuthUsers(), true);
      assert.throws(() => db.createAuthUser({ username: "second", password: "AnotherPassword1!" }));

      assert.equal(db.verifyAuthCredentials("owner", "wrong"), null);
      assert.deepEqual(db.verifyAuthCredentials("OWNER", "SuperStrongPassword1!"), {
        id: owner.id,
        username: "owner",
      });

      const pending = db.createAuthDeviceSession({
        userId: owner.id,
        deviceName: "iPad Pro",
        platform: "ios",
        status: "pending",
        lastIp: "10.0.0.2",
      });
      assert.ok(pending.token.startsWith("sapbot_dev_"));
      assert.equal(db.authenticateDeviceToken(pending.token), null);

      const approved = db.approveAuthDevice(pending.device.id);
      assert.equal(approved?.status, "active");
      const auth = db.authenticateDeviceToken(pending.token, "10.0.0.9");
      assert.equal(auth?.device.id, pending.device.id);
      assert.equal(auth?.device.lastIp, "10.0.0.9");

      const revoked = db.revokeAuthDevice(pending.device.id);
      assert.equal(revoked?.status, "revoked");
      assert.equal(db.authenticateDeviceToken(pending.token), null);

      const expired = db.createAuthDeviceSession({
        userId: owner.id,
        deviceName: "Expired Phone",
        ttlDays: 1,
      });
      const futureIso = new Date(Date.now() + 5 * 86_400_000).toISOString();
      assert.ok(db.cleanupExpiredAuthDevices(futureIso) >= 1);
      assert.equal(db.authenticateDeviceToken(expired.token), null);
    } finally {
      db.close();
    }
  });

  it("enforces single-owner setup, login brute-force rate limit, approval workflow, and live WS revocation", async () => {
    const srv = await createTestServer("vps");
    try {
      const preDesc = (await (await fetch(`${srv.baseUrl}/api/descriptor`)).json()) as {
        authConfigured: boolean;
      };
      assert.equal(preDesc.authConfigured, false);
      assert.ok(srv.info.pairingUrl.includes("#token="));
      assert.ok(srv.info.connectUrl && /^https?:\/\//.test(srv.info.connectUrl));
      assert.ok(srv.info.connectQrDataUrl?.startsWith("data:image/png;base64,"));

      const setupRes = await fetch(`${srv.baseUrl}/api/auth/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "owner",
          password: "PasswordAman123!",
          deviceName: "iPhone 16 Pro",
          platform: "ios",
        }),
      });
      assert.equal(setupRes.status, 201);
      const setupData = (await setupRes.json()) as {
        token: string;
        device: { id: string; status: string };
        descriptor: { authConfigured: boolean; environmentId: string };
      };
      assert.ok(setupData.token.startsWith("sapbot_dev_"));
      assert.equal(setupData.device.status, "active");
      assert.equal(setupData.descriptor.authConfigured, true);

      // /api/info in VPS mode exposes the URL-only connectQrDataUrl but NEVER leaks token/pairingUrl/qrDataUrl
      const infoRes = (await (
        await fetch(`${srv.baseUrl}/api/info`, {
          headers: { Authorization: `Bearer ${setupData.token}` },
        })
      ).json()) as Record<string, unknown>;
      assert.equal(infoRes.token, undefined);
      assert.equal(infoRes.pairingUrl, undefined);
      assert.equal(infoRes.qrDataUrl, undefined);
      assert.equal(infoRes.connectUrl, srv.info.connectUrl);
      assert.equal(infoRes.connectQrDataUrl, srv.info.connectQrDataUrl);

      // Duplicate setup must return 409 Conflict
      const dupRes = await fetch(`${srv.baseUrl}/api/auth/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "attacker",
          password: "PasswordAman123!",
        }),
      });
      assert.equal(dupRes.status, 409);

      // Admin PIN must be required for device policy, approve, and revoke endpoints
      const unauthPolicyRes = await fetch(`${srv.baseUrl}/api/auth/devices/policy`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${setupData.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ requireApproval: true }),
      });
      assert.equal(unauthPolicyRes.status, 403);

      srv.bridge.setAdminPin("665544");

      // Enable requireApproval policy
      const policyRes = await fetch(`${srv.baseUrl}/api/auth/devices/policy`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${setupData.token}`,
          "X-SapBot-Admin-Pin": "665544",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ requireApproval: true }),
      });
      assert.equal(policyRes.status, 200);

      // Login from a new device queues pending approval (202, token: null)
      const pendingLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.10" },
        body: JSON.stringify({
          username: "owner",
          password: "PasswordAman123!",
          deviceName: "MacBook Travel",
          platform: "macos",
        }),
      });
      assert.equal(pendingLoginRes.status, 202);
      const pendingLogin = (await pendingLoginRes.json()) as {
        token: string | null;
        pendingApproval: boolean;
        device: { id: string; status: string };
      };
      assert.equal(pendingLogin.token, null);
      assert.equal(pendingLogin.pendingApproval, true);
      assert.equal(pendingLogin.device.status, "pending");

      // Approve without Admin PIN must be rejected with 403
      const approveNoPin = await fetch(`${srv.baseUrl}/api/auth/devices/${pendingLogin.device.id}/approve`, {
        method: "POST",
        headers: { Authorization: `Bearer ${setupData.token}` },
      });
      assert.equal(approveNoPin.status, 403);

      // Approve the pending device from active device session with Admin PIN
      const approveRes = await fetch(`${srv.baseUrl}/api/auth/devices/${pendingLogin.device.id}/approve`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${setupData.token}`,
          "X-SapBot-Admin-Pin": "665544",
        },
      });
      assert.equal(approveRes.status, 200);
      const approvedBody = (await approveRes.json()) as { device: { status: string } };
      assert.equal(approvedBody.device.status, "active");

      // Disable policy so another device can log in directly with its own token for WS revocation test
      await fetch(`${srv.baseUrl}/api/auth/devices/policy`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${setupData.token}`,
          "X-SapBot-Admin-Pin": "665544",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ requireApproval: false }),
      });

      const secondLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.11" },
        body: JSON.stringify({
          username: "owner",
          password: "PasswordAman123!",
          deviceName: "iPad Air",
          platform: "ios",
        }),
      });
      assert.equal(secondLoginRes.status, 200);
      const secondLogin = (await secondLoginRes.json()) as {
        token: string;
        device: { id: string };
      };
      assert.ok(secondLogin.token.startsWith("sapbot_dev_"));

      // Request WS ticket for second device and verify single-use + ?token= rejection
      const ticketRes = await fetch(`${srv.baseUrl}/api/auth/ws-ticket`, {
        method: "POST",
        headers: { Authorization: `Bearer ${secondLogin.token}` },
      });
      assert.equal(ticketRes.status, 200);
      const ticketData = (await ticketRes.json()) as { ticket: string; ttlSeconds: number };
      assert.ok(ticketData.ticket.startsWith("sbwt_"));
      assert.equal(ticketData.ttlSeconds, 30);

      const wsPort = srv.info.port;
      // Legacy ?token= query param on WS upgrade must be rejected with 401
      await assert.rejects(async () => {
        await new Promise<void>((resolve, reject) => {
          const sock = new WebSocket(
            `ws://127.0.0.1:${wsPort}/ws?token=${encodeURIComponent(secondLogin.token)}`,
          );
          sock.once("open", () => {
            sock.close();
            resolve();
          });
          sock.once("error", reject);
        });
      });

      // Valid ticket connects and receives auth.ok immediately
      const secondWs = await new Promise<WebSocket>((resolve, reject) => {
        const sock = new WebSocket(
          `ws://127.0.0.1:${wsPort}/ws?ticket=${encodeURIComponent(ticketData.ticket)}`,
        );
        sock.once("message", (raw) => {
          const msg = JSON.parse(raw.toString("utf8")) as { type?: string };
          if (msg.type === "auth.ok") {
            resolve(sock);
          } else {
            reject(new Error(`Unexpected initial message: ${raw.toString("utf8")}`));
          }
        });
        sock.once("error", reject);
      });

      // Reusing the same WS ticket a second time must fail with 401
      await assert.rejects(async () => {
        await new Promise<void>((resolve, reject) => {
          const reuse = new WebSocket(
            `ws://127.0.0.1:${wsPort}/ws?ticket=${encodeURIComponent(ticketData.ticket)}`,
          );
          reuse.once("open", () => {
            reuse.close();
            resolve();
          });
          reuse.once("error", reject);
        });
      });

      // Revoking without Admin PIN must fail with 403
      const revokeNoPin = await fetch(`${srv.baseUrl}/api/auth/devices/${secondLogin.device.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${setupData.token}` },
      });
      assert.equal(revokeNoPin.status, 403);

      // Revoking the second device immediately closes its active WebSocket with close code 4001
      const closeCodePromise = new Promise<number>((resolve) => {
        secondWs.once("close", (code) => resolve(code));
      });
      const revokeRes = await fetch(`${srv.baseUrl}/api/auth/devices/${secondLogin.device.id}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${setupData.token}`,
          "X-SapBot-Admin-Pin": "665544",
        },
      });
      assert.equal(revokeRes.status, 200);
      assert.equal(await closeCodePromise, 4001);

      // Revoked token is immediately rejected by authenticated HTTP routes
      const revokedInfo = await fetch(`${srv.baseUrl}/api/info`, {
        headers: { Authorization: `Bearer ${secondLogin.token}` },
      });
      assert.equal(revokedInfo.status, 401);

      // Brute-force login protection triggers 429 on 5th consecutive failed attempt from an IP
      for (let i = 1; i <= 4; i += 1) {
        const badRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.77" },
          body: JSON.stringify({ username: "owner", password: "WrongPassword!" }),
        });
        assert.equal(badRes.status, 401);
      }
      const lockedRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.77" },
        body: JSON.stringify({ username: "owner", password: "WrongPassword!" }),
      });
      assert.equal(lockedRes.status, 429);
      assert.ok(Number(lockedRes.headers.get("retry-after")) >= 1);

      // Master pairing token still works cleanly alongside per-device tokens
      const masterInfo = await fetch(`${srv.baseUrl}/api/info`, {
        headers: { Authorization: `Bearer ${srv.info.token}` },
      });
      assert.equal(masterInfo.status, 200);
      const infoPayload = (await masterInfo.json()) as {
        authConfigured: boolean;
        environmentId: string;
        currentDeviceId: string | null;
      };
      assert.equal(infoPayload.authConfigured, true);
      assert.equal(infoPayload.environmentId, srv.info.environmentId);
      assert.equal(infoPayload.currentDeviceId, null);

      // Logout revokes caller's own device token
      const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${setupData.token}` },
      });
      assert.equal(logoutRes.status, 200);
      const postLogoutInfo = await fetch(`${srv.baseUrl}/api/info`, {
        headers: { Authorization: `Bearer ${setupData.token}` },
      });
      assert.equal(postLogoutInfo.status, 401);
    } finally {
      await srv.cleanup();
    }
  });

  it("initializes Owner login via POST /api/auth/init-owner with Master Token + Admin PIN enforcement and enables mobile login", async () => {
    const srv = await createTestServer("vps");
    try {
      assert.equal((await srv.bridge.getInfo()).authConfigured, false);

      // Unauthenticated request must fail
      const unauthRes = await fetch(`${srv.baseUrl}/api/auth/init-owner`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "owner", password: "StrongPassword123!" }),
      });
      assert.equal(unauthRes.status, 401);

      // Set Admin PIN first; init-owner must enforce Admin PIN when configured
      srv.bridge.setAdminPin("246810");
      const missingPinRes = await fetch(`${srv.baseUrl}/api/auth/init-owner`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${srv.info.token}`,
        },
        body: JSON.stringify({ username: "owner", password: "StrongPassword123!" }),
      });
      assert.equal(missingPinRes.status, 403);

      const okRes = await fetch(`${srv.baseUrl}/api/auth/init-owner`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${srv.info.token}`,
          "X-SapBot-Admin-Pin": "246810",
        },
        body: JSON.stringify({ username: "owner", password: "StrongPassword123!" }),
      });
      assert.equal(okRes.status, 201);
      const okPayload = (await okRes.json()) as {
        ok: boolean;
        username: string;
        authConfigured: boolean;
      };
      assert.equal(okPayload.ok, true);
      assert.equal(okPayload.username, "owner");
      assert.equal(okPayload.authConfigured, true);

      // Duplicate initialization must return 409 Conflict
      const dupRes = await fetch(`${srv.baseUrl}/api/auth/init-owner`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${srv.info.token}`,
          "X-SapBot-Admin-Pin": "246810",
        },
        body: JSON.stringify({ username: "owner2", password: "StrongPassword123!" }),
      });
      assert.equal(dupRes.status, 409);

      // Mobile login over proxy now succeeds with newly initialized Owner credentials
      const mobileLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "100.88.12.9",
        },
        body: JSON.stringify({
          username: "owner",
          password: "StrongPassword123!",
          deviceName: "Owner iPhone",
          platform: "ios",
        }),
      });
      assert.equal(mobileLoginRes.status, 200);
      const loginData = (await mobileLoginRes.json()) as {
        token: string;
        descriptor: { authConfigured: boolean };
      };
      assert.ok(loginData.token);
      assert.equal(loginData.descriptor.authConfigured, true);
    } finally {
      await srv.cleanup();
    }
  });
});
