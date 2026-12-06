import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertAllowedRemoteEndpoint,
  assessRemoteHostCompatibility,
  classifyRemoteEndpointTransport,
  diagnoseRemoteConnectionError,
  normalizeRemoteEndpointDraft,
} from "../shared/pairing-diagnostics.js";
import { createRemoteBridgeDesktopApi } from "../shared/remote-bridge-desktop-api.js";

describe("Desktop pairing diagnostics, transport policy & remote device management API", () => {
  it("classifies HTTPS, private LAN/VPN HTTP, and rejects public cleartext HTTP", () => {
    assert.equal(normalizeRemoteEndpointDraft("vps.example.com:8443"), "https://vps.example.com:8443");
    assert.equal(normalizeRemoteEndpointDraft("192.168.1.40:4820"), "http://192.168.1.40:4820");
    assert.equal(normalizeRemoteEndpointDraft("100.64.5.9:4820"), "http://100.64.5.9:4820");
    assert.equal(normalizeRemoteEndpointDraft("100.128.5.9:4820"), "https://100.128.5.9:4820");

    assert.equal(classifyRemoteEndpointTransport("https://vps.example.com").allowed, true);
    assert.equal(classifyRemoteEndpointTransport("http://127.0.0.1:4820").allowed, true);
    assert.equal(classifyRemoteEndpointTransport("http://10.0.1.2:4820").allowed, true);
    assert.equal(classifyRemoteEndpointTransport("http://100.100.1.2:4820").allowed, true);
    assert.equal(classifyRemoteEndpointTransport("http://vps.example.com:4820").allowed, false);
    assert.equal(classifyRemoteEndpointTransport("http://203.0.113.5:4820").allowed, false);

    assert.throws(
      () => assertAllowedRemoteEndpoint("http://vps.example.com:4820"),
      /Unencrypted HTTP to public host/,
    );
  });

  it("evaluates host version compatibility and bilingual connection diagnostics", () => {
    const same = assessRemoteHostCompatibility(
      { environmentId: "env-1", version: "0.1.0", paused: false },
      { clientVersion: "0.1.0", expectedEnvironmentId: "env-1" },
    );
    assert.equal(same.environmentMatch, true);
    assert.equal(same.versionCompatible, true);
    assert.equal(same.versionWarningEn, null);

    const minorMismatch = assessRemoteHostCompatibility(
      { environmentId: "env-1", version: "0.2.0", paused: true },
      { clientVersion: "0.1.0" },
    );
    assert.equal(minorMismatch.versionCompatible, false);
    assert.equal(minorMismatch.paused, true);
    assert.ok(minorMismatch.versionWarningEn?.includes("v0.2.0"));
    assert.ok(minorMismatch.versionWarningId?.includes("v0.2.0"));

    const revoked = diagnoseRemoteConnectionError(new Error("Unauthorized: Device access revoked"));
    assert.equal(revoked.isRevokedOrUnauthorized, true);
    assert.ok(revoked.id.includes("Masuk Ulang"));

    const paused = diagnoseRemoteConnectionError(new Error("Remote Bridge access is currently paused"));
    assert.equal(paused.isPaused, true);
  });

  it("routes device session list/policy/approve/revoke through createRemoteBridgeDesktopApi with Admin PIN retry", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown; adminPin?: string }> = [];
    let promptCount = 0;

    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.1.0",
        platform: "darwin",
        workspaceRoot: "/tmp/ws",
        dbPath: "/tmp/ws/sapbot.db",
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      request: async <T>(method: string, path: string, body?: unknown, adminPin?: string): Promise<T> => {
        calls.push({ method, path, body, adminPin });
        if (path === "/api/auth/devices" && method === "GET") {
          return { devices: [], requireApproval: false } as T;
        }
        if (!adminPin) {
          throw new Error("Remote Admin PIN required for sensitive changes.");
        }
        if (path === "/api/auth/devices/policy") {
          return { requireApproval: true } as T;
        }
        if (path.endsWith("/approve")) {
          return { device: { id: "dev-iphone", deviceName: "iPhone", status: "active" } } as T;
        }
        return { device: { id: "dev-iphone", deviceName: "iPhone", status: "revoked" } } as T;
      },
      promptForAdminPin: async () => {
        promptCount += 1;
        return "2468";
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    });

    const initial = await api.listAuthDevices();
    assert.deepEqual(initial, { devices: [], requireApproval: false });

    // First privileged call prompts for Admin PIN and caches it for subsequent device actions in session
    const policyRes = await api.setAuthDeviceApprovalPolicy(true);
    assert.deepEqual(policyRes, { requireApproval: true });
    assert.equal(promptCount, 1);

    const approved = await api.approveAuthDevice("dev-iphone");
    assert.equal(approved.status, "active");
    const revoked = await api.revokeAuthDevice("dev-iphone");
    assert.equal(revoked.status, "revoked");
    assert.equal(promptCount, 1);

    assert.equal(calls.at(-2)?.path, "/api/auth/devices/dev-iphone/approve");
    assert.equal(calls.at(-2)?.adminPin, "2468");
    assert.equal(calls.at(-1)?.path, "/api/auth/devices/dev-iphone");
    assert.equal(calls.at(-1)?.method, "DELETE");
    assert.equal(calls.at(-1)?.adminPin, "2468");
  });

  it("maps VPS connectUrl from activeUrl cleanly without exposing tokens in remote getBridgeInfo", async () => {
    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.3.6",
        platform: "darwin",
        arch: "arm64",
        electronVersion: "45.3.2",
        nodeVersion: "22.0.0",
        userDataDir: "/tmp/sapbot",
        workspaceRoot: "/tmp/sapbot/SapBot",
        dbPath: "/tmp/sapbot/sapbot.sqlite",
        isPackaged: false,
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://any-user-vps.tail123.ts.net/",
        descriptor: {
          environmentId: "env-any-vps",
          name: "User VPS",
          mode: "vps",
          platform: "linux",
          version: "0.3.6",
          paused: false,
          authConfigured: true,
        },
      }),
      request: async <T>(_method: string, path: string): Promise<T> => {
        if (path === "/api/info") {
          return {
            hostName: "User VPS",
            port: 4820,
            lanUrls: ["http://172.18.0.2:4820"],
            primaryUrl: "http://172.18.0.2:4820",
            publicUrl: null,
            connectUrl: "http://172.18.0.2:4820",
            connectQrDataUrl: "data:image/png;base64,OLDLAN",
            paused: false,
            adminPinConfigured: false,
            environmentId: "env-any-vps",
          } as T;
        }
        return {} as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    });

    const bridgeInfo = await api.getBridgeInfo();
    assert.equal(bridgeInfo.token, "");
    assert.equal(bridgeInfo.pairingUrl, "");
    assert.equal(bridgeInfo.connectUrl, "https://any-user-vps.tail123.ts.net");
    // Must drop stale server QR when connected public URL differs from server's internal LAN connectUrl
    assert.equal(bridgeInfo.connectQrDataUrl, null);
  });

  it("maps authConfigured and forwards initOwnerAccount with Admin PIN to /api/auth/init-owner", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown; adminPin?: string }> = [];
    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.3.6",
        platform: "darwin",
        arch: "arm64",
        electronVersion: "45.3.2",
        nodeVersion: "22.0.0",
        userDataDir: "/tmp/sapbot",
        workspaceRoot: "/tmp/sapbot/SapBot",
        dbPath: "/tmp/sapbot/sapbot.sqlite",
        isPackaged: false,
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.ts.net",
        descriptor: {
          environmentId: "env-vps-init",
          name: "VPS",
          mode: "vps",
          platform: "linux",
          version: "0.3.6",
          paused: false,
          authConfigured: false,
        },
      }),
      request: async <T>(method: string, path: string, body?: unknown, adminPin?: string): Promise<T> => {
        calls.push({ method, path, body, adminPin });
        const configured = path === "/api/auth/init-owner";
        return {
          hostName: "VPS",
          port: 4820,
          lanUrls: ["https://vps.example.ts.net"],
          publicUrl: "https://vps.example.ts.net",
          connectUrl: "https://vps.example.ts.net",
          paused: false,
          adminPinConfigured: true,
          authConfigured: configured,
          environmentId: "env-vps-init",
        } as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    });

    const before = await api.getBridgeInfo();
    assert.equal(before.authConfigured, false);

    assert.ok(api.initOwnerAccount);
    const after = await api.initOwnerAccount({ username: "owner", password: "StrongPassword123!" }, "654321");
    assert.equal(after.authConfigured, true);
    assert.equal(after.token, "");
    assert.deepEqual(calls[1], {
      method: "POST",
      path: "/api/auth/init-owner",
      body: { username: "owner", password: "StrongPassword123!" },
      adminPin: "654321",
    });
  });
});
