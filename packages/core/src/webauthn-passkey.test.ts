import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { base64UrlDecode, base64UrlEncode } from "./server/webauthn-passkey.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function encodeCborUint(major: number, value: number): Buffer {
  const prefix = major << 5;
  if (value < 24) return Buffer.from([prefix | value]);
  if (value < 256) return Buffer.from([prefix | 24, value]);
  if (value < 65536) {
    const b = Buffer.alloc(3);
    b[0] = prefix | 25;
    b.writeUInt16BE(value, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = prefix | 26;
  b.writeUInt32BE(value, 1);
  return b;
}

function encodeCborInt(value: number): Buffer {
  return value >= 0 ? encodeCborUint(0, value) : encodeCborUint(1, -1 - value);
}

function encodeCborBytes(buf: Buffer): Buffer {
  return Buffer.concat([encodeCborUint(2, buf.length), buf]);
}

function encodeCborText(str: string): Buffer {
  const raw = Buffer.from(str, "utf8");
  return Buffer.concat([encodeCborUint(3, raw.length), raw]);
}

function encodeCborMap(entries: Array<[Buffer, Buffer]>): Buffer {
  return Buffer.concat([encodeCborUint(5, entries.length), ...entries.flat()]);
}

function buildEs256PasskeyFixture(rpId: string, credentialIdBuf: Buffer) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const xBuf = base64UrlDecode(jwk.x);
  const yBuf = base64UrlDecode(jwk.y);

  const cosePublicKey = encodeCborMap([
    [encodeCborInt(1), encodeCborInt(2)], // kty: EC2
    [encodeCborInt(3), encodeCborInt(-7)], // alg: ES256
    [encodeCborInt(-1), encodeCborInt(1)], // crv: P-256
    [encodeCborInt(-2), encodeCborBytes(xBuf)],
    [encodeCborInt(-3), encodeCborBytes(yBuf)],
  ]);

  const rpIdHash = createHash("sha256").update(rpId).digest();
  const flags = Buffer.from([0x45]); // UP (0x01) | UV (0x04) | AT (0x40)
  const signCount = Buffer.alloc(4);
  signCount.writeUInt32BE(1, 0);
  const aaguid = Buffer.alloc(16, 0);
  const credLen = Buffer.alloc(2);
  credLen.writeUInt16BE(credentialIdBuf.length, 0);
  const authData = Buffer.concat([
    rpIdHash,
    flags,
    signCount,
    aaguid,
    credLen,
    credentialIdBuf,
    cosePublicKey,
  ]);

  const attestationObject = encodeCborMap([
    [encodeCborText("fmt"), encodeCborText("none")],
    [encodeCborText("authData"), encodeCborBytes(authData)],
    [encodeCborText("attStmt"), encodeCborMap([])],
  ]);

  return {
    credentialId: base64UrlEncode(credentialIdBuf),
    attestationObject: base64UrlEncode(attestationObject),
    signAssertion(challenge: string, origin: string, nextSignCount: number) {
      const clientDataRaw = Buffer.from(
        JSON.stringify({ type: "webauthn.get", challenge, origin, crossOrigin: false }),
        "utf8",
      );
      const assertionFlags = Buffer.from([0x05]); // UP | UV
      const countBuf = Buffer.alloc(4);
      countBuf.writeUInt32BE(nextSignCount, 0);
      const assertionAuthData = Buffer.concat([rpIdHash, assertionFlags, countBuf]);
      const clientHash = createHash("sha256").update(clientDataRaw).digest();
      const signature = sign("sha256", Buffer.concat([assertionAuthData, clientHash]), privateKey);
      return {
        clientDataJSON: base64UrlEncode(clientDataRaw),
        authenticatorData: base64UrlEncode(assertionAuthData),
        signature: base64UrlEncode(signature),
      };
    },
  };
}

describe("Stage 4 — WebAuthn Passkeys (Face ID / Touch ID) & Web Console Unlock", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupBridge() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-passkey-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({
      orchestrator,
      host: "127.0.0.1",
      port: 0,
      mode: "vps",
      publicUrl: "https://bot.sapdev.dev",
    });
    const info = await bridge.start();
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const owner = db.createAuthUser({ username: "owner", password: "StrongPassword123!" });
    bridge.setAdminPin("246810");

    return {
      db,
      orchestrator,
      bridge,
      owner,
      baseUrl: `http://127.0.0.1:${info.port}`,
      token: info.token,
    };
  }

  it("registers an ES256 Passkey, signs in via Passkey, unlocks timed Admin sessions, and authorizes single-use critical proof", async () => {
    const { baseUrl, token } = await setupBridge();
    const rpId = "bot.sapdev.dev";
    const origin = "https://bot.sapdev.dev";
    const fixture = buildEs256PasskeyFixture(rpId, Buffer.from("cred-iphone-13-faceid"));

    // 1. Public status reports no passkeys initially
    const statusBefore = (await (await fetch(`${baseUrl}/api/auth/passkeys/status`)).json()) as {
      hasPasskeys: boolean;
      rpId: string;
    };
    assert.equal(statusBefore.hasPasskeys, false);
    assert.equal(statusBefore.rpId, rpId);

    // 2. Register Passkey options requires Admin PIN when configured
    const regNoPin = await fetch(`${baseUrl}/api/auth/passkeys/register/options`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(regNoPin.status, 403);

    const regOptsRes = await fetch(`${baseUrl}/api/auth/passkeys/register/options`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-SapBot-Admin-Pin": "246810",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(regOptsRes.status, 200);
    const regOpts = (await regOptsRes.json()) as { challenge: string; rp: { id: string } };
    assert.equal(regOpts.rp.id, rpId);

    const regClientData = base64UrlEncode(
      Buffer.from(
        JSON.stringify({
          type: "webauthn.create",
          challenge: regOpts.challenge,
          origin,
          crossOrigin: false,
        }),
        "utf8",
      ),
    );
    const regVerifyRes = await fetch(`${baseUrl}/api/auth/passkeys/register/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        challenge: regOpts.challenge,
        label: "iPhone Safari",
        clientDataJSON: regClientData,
        attestationObject: fixture.attestationObject,
        transports: ["internal"],
      }),
    });
    assert.equal(regVerifyRes.status, 201);
    const regJson = (await regVerifyRes.json()) as { passkey: { id: string; label: string } };
    assert.equal(regJson.passkey.label, "iPhone Safari");

    // 3. Public status now reports hasPasskeys: true
    const statusAfter = (await (await fetch(`${baseUrl}/api/auth/passkeys/status`)).json()) as {
      hasPasskeys: boolean;
    };
    assert.equal(statusAfter.hasPasskeys, true);

    // 4. Sign in via Passkey (public endpoint) -> issues working device token
    const loginOptsRes = await fetch(`${baseUrl}/api/auth/passkeys/login/options`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(loginOptsRes.status, 200);
    const loginOpts = (await loginOptsRes.json()) as { challenge: string };
    const loginAssertion = fixture.signAssertion(loginOpts.challenge, origin, 2);

    const loginVerifyRes = await fetch(`${baseUrl}/api/auth/passkeys/login/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challenge: loginOpts.challenge,
        credentialId: fixture.credentialId,
        ...loginAssertion,
        deviceName: "Web Console (iPhone Safari)",
      }),
    });
    assert.equal(loginVerifyRes.status, 200);
    const loginJson = (await loginVerifyRes.json()) as { token: string; pendingApproval: boolean };
    assert.ok(loginJson.token.startsWith("sapbot_dev_"));
    assert.equal(loginJson.pendingApproval, false);

    // Replaying the same login challenge must fail
    const replayLogin = await fetch(`${baseUrl}/api/auth/passkeys/login/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challenge: loginOpts.challenge,
        credentialId: fixture.credentialId,
        ...loginAssertion,
      }),
    });
    assert.equal(replayLogin.status, 401);

    // 5. Unlock timed Admin session via Passkey using the newly signed-in device token
    const devHeaders = {
      Authorization: `Bearer ${loginJson.token}`,
      "Content-Type": "application/json",
    };

    const reloadBefore = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: devHeaders,
    });
    assert.equal(reloadBefore.status, 403);

    const unlockOptsRes = await fetch(`${baseUrl}/api/admin/unlock/passkey/options`, {
      method: "POST",
      headers: devHeaders,
      body: "{}",
    });
    assert.equal(unlockOptsRes.status, 200);
    const unlockOpts = (await unlockOptsRes.json()) as { challenge: string };
    const unlockAssertion = fixture.signAssertion(unlockOpts.challenge, origin, 3);

    const unlockVerifyRes = await fetch(`${baseUrl}/api/admin/unlock/passkey/verify`, {
      method: "POST",
      headers: devHeaders,
      body: JSON.stringify({
        challenge: unlockOpts.challenge,
        credentialId: fixture.credentialId,
        ...unlockAssertion,
      }),
    });
    assert.equal(unlockVerifyRes.status, 200);
    const unlockJson = (await unlockVerifyRes.json()) as {
      unlocked: boolean;
      criticalProofToken: string;
    };
    assert.equal(unlockJson.unlocked, true);
    assert.ok(unlockJson.criticalProofToken.startsWith("sbpk_"));

    // Sensitive route now succeeds without PIN or proof header!
    const reloadAfter = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: devHeaders,
    });
    assert.equal(reloadAfter.status, 200);

    // Critical route succeeds ONCE with single-use X-SapBot-Passkey-Proof
    const criticalOk = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: {
        ...devHeaders,
        "X-SapBot-Passkey-Proof": unlockJson.criticalProofToken,
      },
      body: JSON.stringify({ securityComfortLevel: "balanced" }),
    });
    assert.equal(criticalOk.status, 200);

    // Reusing the same criticalProofToken MUST be rejected (single-use!)
    const criticalReplay = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: {
        ...devHeaders,
        "X-SapBot-Passkey-Proof": unlockJson.criticalProofToken,
      },
      body: JSON.stringify({ securityComfortLevel: "strict" }),
    });
    assert.equal(criticalReplay.status, 403);

    // 6. Cloned authenticator (non-advancing signCount <= 3) must be rejected
    const cloneOpts = (await (
      await fetch(`${baseUrl}/api/admin/unlock/passkey/options`, {
        method: "POST",
        headers: devHeaders,
        body: "{}",
      })
    ).json()) as { challenge: string };
    const clonedAssertion = fixture.signAssertion(cloneOpts.challenge, origin, 3);
    const cloneRes = await fetch(`${baseUrl}/api/admin/unlock/passkey/verify`, {
      method: "POST",
      headers: devHeaders,
      body: JSON.stringify({
        challenge: cloneOpts.challenge,
        credentialId: fixture.credentialId,
        ...clonedAssertion,
      }),
    });
    assert.equal(cloneRes.status, 403);

    // 7. Deleting Passkey requires critical authorization
    const delBlocked = await fetch(`${baseUrl}/api/auth/passkeys/${encodeURIComponent(regJson.passkey.id)}`, {
      method: "DELETE",
      headers: devHeaders,
    });
    assert.equal(delBlocked.status, 403);

    const delOk = await fetch(`${baseUrl}/api/auth/passkeys/${encodeURIComponent(regJson.passkey.id)}`, {
      method: "DELETE",
      headers: { ...devHeaders, "X-SapBot-Admin-Pin": "246810" },
    });
    assert.equal(delOk.status, 200);
  });

  it("wires Passkey sign-in, auto-retry Admin unlock, and Security Comfort controls in Hosted Web Console under strict CSP", async () => {
    const { WEB_DASHBOARD_HTML, WEB_DASHBOARD_JS } = await import("./server/web-dashboard.js");
    assert.ok(WEB_DASHBOARD_HTML.includes('id="passkey-login-btn"'));
    assert.ok(WEB_DASHBOARD_HTML.includes('id="pin-modal-passkey-btn"'));
    assert.ok(WEB_DASHBOARD_JS.includes("signInWithPasskeyFlow"));
    assert.ok(WEB_DASHBOARD_JS.includes("registerPasskeyFlow"));
    assert.ok(WEB_DASHBOARD_JS.includes("unlockAdminWithPasskeyFlow"));
    assert.ok(WEB_DASHBOARD_JS.includes("requestAdminUnlockModal"));
    assert.ok(WEB_DASHBOARD_JS.includes("X-SapBot-Passkey-Proof"));
    assert.ok(WEB_DASHBOARD_JS.includes("securityComfortLevel"));
    assert.ok(WEB_DASHBOARD_JS.includes("adminUnlockTtlMinutes"));
  });
});
