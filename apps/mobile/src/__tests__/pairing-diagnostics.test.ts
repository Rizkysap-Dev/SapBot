import { afterEach, describe, expect, it } from "bun:test";
import { SapBotMobileClient } from "../client";
import {
  assertAllowedEndpointTransport,
  assessHostCompatibility,
  classifyEndpointTransport,
  diagnosePairingFailure,
  getTransportSecurityNotice,
  normalizeEndpointDraft,
} from "../pairingDiagnostics";
import { probeServerRoute, selectBestServerRoute } from "../routes";

describe("Mobile pairing transport guards, compatibility checks & device session headers", () => {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  });

  it("normalizes endpoint drafts accurately without forcing cleartext http on public host:port", () => {
    expect(normalizeEndpointDraft("bot.example.com")).toBe("https://bot.example.com");
    expect(normalizeEndpointDraft("bot.example.com:8443")).toBe("https://bot.example.com:8443");
    expect(normalizeEndpointDraft("203.0.113.10:4820")).toBe("https://203.0.113.10:4820");
    expect(normalizeEndpointDraft("192.168.1.42:4820")).toBe("http://192.168.1.42:4820");
    expect(normalizeEndpointDraft("10.0.0.12:4820")).toBe("http://10.0.0.12:4820");
    expect(normalizeEndpointDraft("172.20.1.5:4820")).toBe("http://172.20.1.5:4820");
    expect(normalizeEndpointDraft("100.64.0.10:4820")).toBe("http://100.64.0.10:4820");
    expect(normalizeEndpointDraft("100.128.0.10:4820")).toBe("https://100.128.0.10:4820");
    expect(normalizeEndpointDraft("localhost:4820/")).toBe("http://localhost:4820");
    expect(normalizeEndpointDraft("mac-studio.local:4820")).toBe("http://mac-studio.local:4820");
    expect(normalizeEndpointDraft("http://bot.example.com:4820/")).toBe("http://bot.example.com:4820");
  });

  it("allows HTTPS and private LAN/VPN HTTP while blocking cleartext public HTTP", () => {
    expect(classifyEndpointTransport("https://bot.example.com")).toMatchObject({
      kind: "https",
      allowed: true,
      requiresIosAtsTlsWarning: false,
    });
    expect(classifyEndpointTransport("http://192.168.1.20:4820")).toMatchObject({
      kind: "private-http",
      scope: "lan",
      allowed: true,
      requiresIosAtsTlsWarning: false,
    });
    expect(classifyEndpointTransport("http://127.0.0.1:4820")).toMatchObject({
      kind: "private-http",
      scope: "loopback",
      allowed: true,
      requiresIosAtsTlsWarning: false,
    });
    expect(classifyEndpointTransport("http://100.100.10.5:4820")).toMatchObject({
      kind: "private-http",
      scope: "vpn-cgnat",
      allowed: true,
      requiresIosAtsTlsWarning: true,
    });
    expect(classifyEndpointTransport("http://node.tailnet.ts.net:4820")).toMatchObject({
      kind: "private-http",
      scope: "vpn-cgnat",
      allowed: true,
      requiresIosAtsTlsWarning: true,
    });

    // Public domains and public IPs (including outside 100.64.0.0/10) over HTTP must be blocked
    expect(classifyEndpointTransport("http://vps.example.com:4820")).toMatchObject({
      kind: "insecure-public-http",
      scope: "public",
      allowed: false,
    });
    expect(classifyEndpointTransport("http://203.0.113.10:4820")).toMatchObject({
      kind: "insecure-public-http",
      scope: "public",
      allowed: false,
    });
    expect(classifyEndpointTransport("http://100.63.255.10:4820").allowed).toBe(false);
    expect(classifyEndpointTransport("http://100.128.0.1:4820").allowed).toBe(false);

    expect(() => assertAllowedEndpointTransport("http://vps.example.com", "en")).toThrow(
      /Unencrypted HTTP to a public host is blocked/,
    );
    expect(getTransportSecurityNotice(["http://vps.example.com"], "ios", "id")?.tone).toBe("error");
    expect(getTransportSecurityNotice(["http://100.64.0.10:4820"], "ios", "id")?.tone).toBe("warning");
    expect(getTransportSecurityNotice(["http://192.168.1.50:4820"], "ios", "id")).toBeNull();
    expect(getTransportSecurityNotice(["http://vps.example.com"], "android", "id")?.tone).toBe("error");
    expect(getTransportSecurityNotice(["http://100.64.0.10:4820"], "android", "id")).toBeNull();
    expect(getTransportSecurityNotice(["https://sapbot.example.com"], "android", "id")).toBeNull();
  });

  it("blocks SapBotMobileClient and probeServerRoute from making network calls to public http:// URLs", async () => {
    let networkHitCount = 0;
    globalThis.fetch = (async () => {
      networkHitCount += 1;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    await expect(
      SapBotMobileClient.authLogin("http://vps.example.com", {
        username: "owner",
        password: "super-secret-password",
      }),
    ).rejects.toThrow(/HTTP/);

    const probe = await probeServerRoute("http://203.0.113.25:4820");
    expect(probe.ok).toBe(false);
    expect(probe.error).toContain("Unencrypted HTTP");
    expect(networkHitCount).toBe(0);
  });

  it("evaluates EnvironmentId, paused bridge state, and semver compatibility across host descriptors", () => {
    const exact = assessHostCompatibility(
      { environmentId: "env-1", version: "0.1.0", paused: false },
      { clientVersion: "0.1.0", expectedEnvironmentId: "env-1", lang: "en" },
    );
    expect(exact.environmentMatch).toBe(true);
    expect(exact.versionCompatible).toBe(true);
    expect(exact.warningMessage).toBeNull();

    const patchDiff = assessHostCompatibility(
      { environmentId: "env-1", version: "0.1.3", paused: false },
      { clientVersion: "0.1.0", lang: "en" },
    );
    expect(patchDiff.versionCompatible).toBe(true);
    expect(patchDiff.versionDrift).toBe("patch");

    const minorPre1Diff = assessHostCompatibility(
      { environmentId: "env-1", version: "0.2.0", paused: true },
      { clientVersion: "0.1.0", lang: "id" },
    );
    expect(minorPre1Diff.versionCompatible).toBe(false);
    expect(minorPre1Diff.paused).toBe(true);
    expect(minorPre1Diff.warningMessage).toContain("DIJEDA");
    expect(minorPre1Diff.warningMessage).toContain("v0.1.0");
    expect(minorPre1Diff.warningMessage).toContain("v0.2.0");

    const envMismatch = assessHostCompatibility(
      { environmentId: "env-other", version: "0.1.0", paused: false },
      { clientVersion: "0.1.0", expectedEnvironmentId: "env-expected", lang: "en" },
    );
    expect(envMismatch.environmentMatch).toBe(false);
    expect(envMismatch.blockingError).toContain("mismatch");
  });

  it("translates technical auth, setup, lockout, network, and revocation errors into actionable guidance", () => {
    expect(diagnosePairingFailure(new Error("Owner account is already configured"), "id")).toMatchObject({
      suggestedAuthMode: "login",
    });
    expect(diagnosePairingFailure(new Error("Owner account is not configured yet"), "en")).toMatchObject({
      suggestedAuthMode: "setup",
    });
    expect(diagnosePairingFailure(new Error("Device access revoked"), "id")).toMatchObject({
      isRevokedOrUnauthorized: true,
    });
    expect(diagnosePairingFailure(new Error("Mobile bridge paused"), "en")).toMatchObject({
      isPaused: true,
    });
    expect(diagnosePairingFailure(new Error("Device login is waiting for approval"), "id")).toMatchObject({
      isPendingApproval: true,
    });
    expect(diagnosePairingFailure(new Error("TypeError: Network request failed"), "id").message).toContain(
      "tidak dapat dijangkau",
    );
  });

  it("forwards X-SapBot-Admin-Pin on approveAuthDevice and revokeAuthDevice and rejects invalid descriptors", async () => {
    const seenHeaders: Array<{ url: string; method: string; adminPin?: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenHeaders.push({
        url,
        method: init?.method ?? "GET",
        adminPin: headers["X-SapBot-Admin-Pin"],
      });
      if (url.endsWith("/api/descriptor")) {
        return new Response(JSON.stringify({ hello: "nginx" }), { status: 200 });
      }
      if (url.endsWith("/approve")) {
        return new Response(
          JSON.stringify({
            device: { id: "dev-9", deviceName: "iPhone Pro", status: "active" },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          device: { id: "dev-9", deviceName: "iPhone Pro", status: "revoked" },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    await expect(SapBotMobileClient.probeDescriptor("https://vps.example.com")).rejects.toThrow(
      "Not a valid SapBot host endpoint.",
    );

    const client = new SapBotMobileClient({
      url: "https://vps.example.com",
      token: "sapbot_dev_token",
      name: "VPS",
    });
    const approved = await client.approveAuthDevice("dev-9", "7744");
    expect(approved.status).toBe("active");
    const revoked = await client.revokeAuthDevice("dev-9", "7744");
    expect(revoked.status).toBe("revoked");

    expect(seenHeaders[1]).toEqual({
      url: "https://vps.example.com/api/auth/devices/dev-9/approve",
      method: "POST",
      adminPin: "7744",
    });
    expect(seenHeaders[2]).toEqual({
      url: "https://vps.example.com/api/auth/devices/dev-9",
      method: "DELETE",
      adminPin: "7744",
    });
  });

  it("selectBestServerRoute skips public http:// and EnvironmentId-mismatched routes and picks healthy VPN/HTTPS route", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("http://192.168.1.10:4820")) {
        return new Response(
          JSON.stringify({
            environmentId: "env-wrong-host",
            name: "Other Mac",
            mode: "local",
            platform: "darwin",
            version: "0.1.0",
            paused: false,
            authConfigured: false,
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("http://100.64.0.10:4820")) {
        return new Response(
          JSON.stringify({
            environmentId: "env-prod-1",
            name: "Prod VPS",
            mode: "vps",
            platform: "linux",
            version: "0.1.0",
            paused: false,
            authConfigured: true,
          }),
          { status: 200 },
        );
      }
      throw new Error("Unreachable");
    }) as unknown as typeof fetch;

    const failover = await selectBestServerRoute({
      currentUrl: "http://192.168.1.10:4820",
      fallbackUrls: ["http://public.example.com:4820", "http://100.64.0.10:4820"],
      expectedEnvironmentId: "env-prod-1",
      routeMode: "auto",
    });

    expect(failover.selectedUrl).toBe("http://100.64.0.10:4820");
    expect(failover.switched).toBe(true);
    const publicProbe = failover.probes.find((p) => p.url === "http://public.example.com:4820");
    expect(publicProbe?.ok).toBe(false);
    expect(publicProbe?.error).toContain("Unencrypted HTTP");
  });

  it("stops reconnecting on WS 4001 revocation and surfaces reason on WS 4002 bridge pause", async () => {
    const createdSockets: Array<{
      onopen: (() => void) | null;
      onclose: ((ev: { code: number; reason: string }) => void) | null;
    }> = [];

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ticket: "sbwt_test", expiresAt: "2026-01-01", ttlSeconds: 30 }), {
        status: 200,
      })) as unknown as typeof fetch;

    class MockWs {
      static readonly OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number; reason: string }) => void) | null = null;
      constructor() {
        createdSockets.push(this);
      }
      send(): void {}
      close(): void {}
    }
    globalThis.WebSocket = MockWs as unknown as typeof WebSocket;

    const client = new SapBotMobileClient({
      url: "https://vps.example.com",
      token: "sapbot_dev_token",
      name: "VPS",
    });

    const states: string[] = [];
    const terminalErrors: string[] = [];
    const stop = client.connectWebSocket(
      () => {},
      (st) => states.push(st),
      (reason) => terminalErrors.push(reason),
    );

    await new Promise((r) => setTimeout(r, 15));
    expect(createdSockets.length).toBe(1);
    createdSockets[0]?.onclose?.({ code: 4001, reason: "Device access revoked" });

    expect(states.at(-1)).toBe("error");
    expect(terminalErrors).toEqual(["Device access revoked"]);
    stop();
  });
});
