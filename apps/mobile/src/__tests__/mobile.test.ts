import { afterEach, describe, expect, it, mock } from "bun:test";
import { createHash, pbkdf2Sync } from "node:crypto";
import {
  buildPairingUrl,
  DEFAULT_SERVER_SETTINGS,
  encodeRemoteDesktopBinaryFrame,
  extractSpokenForSpeech,
  formatVoiceShortcutLabel,
  isDarkBotHex,
  normalizeVpsConnectUrl,
  parseMobileQrCodePayload,
  parsePairingUrl,
  type RemoteDesktopFrame,
} from "@sapbot/contracts";

const memStore = new Map<string, string>();
let throwOnSecureStoreRead = false;
const mockPlatform = { OS: "ios" as "ios" | "android" | "web" };

let mockBiometricHardware = true;
let mockBiometricEnrolled = true;
let mockBiometricSuccess = true;

mock.module("react-native", () => ({
  Platform: mockPlatform,
  Alert: { alert: () => {} },
  useColorScheme: () => "dark",
}));

mock.module("expo-local-authentication", () => ({
  AuthenticationType: {
    FINGERPRINT: 1,
    FACIAL_RECOGNITION: 2,
    IRIS: 3,
  },
  hasHardwareAsync: async () => mockBiometricHardware,
  isEnrolledAsync: async () => mockBiometricEnrolled,
  supportedAuthenticationTypesAsync: async () => [2],
  authenticateAsync: async () =>
    mockBiometricSuccess ? { success: true } : { success: false, error: "user_cancel" },
}));

mock.module("expo-secure-store", () => ({
  getItemAsync: async (key: string) => {
    if (throwOnSecureStoreRead) {
      throw new Error("Keychain locked");
    }
    return memStore.get(key) ?? null;
  },
  setItemAsync: async (key: string, val: string) => {
    memStore.set(key, val);
  },
  deleteItemAsync: async (key: string) => {
    memStore.delete(key);
  },
}));

mock.module("expo-crypto", () => ({
  getRandomBytesAsync: async (len: number) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      out[i] = (i * 37 + 11) & 0xff;
    }
    return out;
  },
}));

function deriveLegacyV1Hash(pin: string, salt: string): string {
  let digest = createHash("sha256").update(`${salt}:${pin}`).digest();
  const saltBuf = Buffer.from(salt, "utf8");
  for (let i = 0; i < 5_000; i += 1) {
    digest = createHash("sha256")
      .update(Buffer.concat([digest, saltBuf]))
      .digest();
  }
  return digest.toString("hex");
}

function deriveLegacyV2Hash(pin: string, salt: string): string {
  let digest = createHash("sha256").update(`sapbot-pin-v2:${salt}:${pin}`).digest();
  const saltBuf = Buffer.from(salt, "utf8");
  for (let i = 0; i < 12_000; i += 1) {
    digest = createHash("sha256")
      .update(Buffer.concat([digest, saltBuf]))
      .digest();
  }
  return digest.toString("hex");
}

describe("Mobile pairing, storage, crypto lock, client & color helpers", () => {
  const originalUrl = globalThis.URL;
  const originalFetch = globalThis.fetch;
  const originalSessionStorage = (globalThis as { sessionStorage?: unknown }).sessionStorage;

  afterEach(() => {
    globalThis.URL = originalUrl;
    globalThis.fetch = originalFetch;
    if (originalSessionStorage === undefined) {
      delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    } else {
      (globalThis as { sessionStorage?: unknown }).sessionStorage = originalSessionStorage;
    }
    mockPlatform.OS = "ios";
    throwOnSecureStoreRead = false;
    memStore.clear();
  });

  it("parses sapbot://pair links even when global URL polyfill returns empty hostname for non-http schemes", () => {
    const built = buildPairingUrl({
      url: "http://192.168.1.42:4820",
      token: "secret-tok-123",
      name: "MacBook Pro",
    });

    // Simulate React Native Libraries/Blob/URL.js where hostname regex only matches ^https?://
    class RnCompatUrl extends originalUrl {
      override get hostname(): string {
        return this.protocol === "http:" || this.protocol === "https:" ? super.hostname : "";
      }
    }
    globalThis.URL = RnCompatUrl as unknown as typeof URL;

    const parsed = parsePairingUrl(built);
    expect(parsed).toEqual({
      url: "http://192.168.1.42:4820",
      token: "secret-tok-123",
      name: "MacBook Pro",
    });
  });

  it("rejects invalid schemes or non-http endpoints in parsePairingUrl", () => {
    expect(parsePairingUrl("https://evil.example/pair?url=http://127.0.0.1:4820&token=x")).toBeNull();
    expect(parsePairingUrl("sapbot://pair?url=javascript:alert(1)&token=x")).toBeNull();
    expect(parsePairingUrl("sapbot://pair?url=http://127.0.0.1:4820")).toBeNull();
  });

  it("uses ephemeral in-memory storage on web instead of sessionStorage or SecureStore", async () => {
    mockPlatform.OS = "web";
    let sessionTouches = 0;
    (globalThis as { sessionStorage?: unknown }).sessionStorage = {
      getItem: () => {
        sessionTouches += 1;
        return null;
      },
      setItem: () => {
        sessionTouches += 1;
      },
      removeItem: () => {
        sessionTouches += 1;
      },
    };

    const { deleteStorageItem, readStorageItem, writeStorageItem } = await import("../storage");
    await writeStorageItem("sapbot.test.key", "ephemeral-secret");
    expect(await readStorageItem("sapbot.test.key")).toBe("ephemeral-secret");
    expect(memStore.has("sapbot.test.key")).toBe(false);
    expect(sessionTouches).toBe(0);

    await deleteStorageItem("sapbot.test.key");
    expect(await readStorageItem("sapbot.test.key")).toBeNull();
    expect(sessionTouches).toBe(0);
  });

  it("enables, verifies, rate-limits, and disables App PIN via pinLock with expo-crypto fallback", async () => {
    const { disableAppPin, isAppPinEnabled, setAppPin, verifyAppPin } = await import("../security/pinLock");

    expect(await isAppPinEnabled()).toBe(false);
    await setAppPin("2468");
    expect(await isAppPinEnabled()).toBe(true);

    const okRes = await verifyAppPin("2468");
    expect(okRes).toEqual({ ok: true });

    expect((await verifyAppPin("0000")).ok).toBe(false);
    expect((await verifyAppPin("0000")).ok).toBe(false);
    const lockedRes = await verifyAppPin("0000");
    expect(lockedRes.ok).toBe(false);
    if (!lockedRes.ok) {
      expect(lockedRes.retryAfterSeconds).toBeGreaterThan(0);
    }

    await disableAppPin();
    expect(await isAppPinEnabled()).toBe(false);
  });

  it("serializes concurrent verifyAppPin calls and upgrades legacy v1 and v2 PIN records to v3 PBKDF2-HMAC-SHA256 on unlock", async () => {
    const { derivePbkdf2HmacSha256Hex, disableAppPin, setAppPin, verifyAppPin } = await import(
      "../security/pinLock"
    );

    // Verify pure-JS PBKDF2-HMAC-SHA256 matches Node crypto.pbkdf2Sync RFC 8018 vector
    const rfcVectorHex = await derivePbkdf2HmacSha256Hex(
      "sapbot-pin-v3:9876",
      "0123456789abcdef0123456789abcdef",
      4096,
    );
    const nodeExpectedHex = pbkdf2Sync(
      "sapbot-pin-v3:9876",
      "0123456789abcdef0123456789abcdef",
      4096,
      32,
      "sha256",
    ).toString("hex");
    expect(rfcVectorHex).toBe(nodeExpectedHex);

    await setAppPin("1357");
    const concurrentResults = await Promise.all([
      verifyAppPin("9999"),
      verifyAppPin("9999"),
      verifyAppPin("9999"),
    ]);
    expect(concurrentResults.every((r) => !r.ok)).toBe(true);
    const thirdResult = concurrentResults[2];
    expect(thirdResult?.ok).toBe(false);
    if (thirdResult && !thirdResult.ok) {
      expect(thirdResult.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Legacy v1 (5,000-round SHA-256) hash upgrade check -> v3 PBKDF2-HMAC-SHA256
    const legacySalt = "legacy-salt-hex";
    memStore.set(
      "sapbot.mobile_app_pin.v1",
      JSON.stringify({
        salt: legacySalt,
        hash: deriveLegacyV1Hash("4321", legacySalt),
        failedAttempts: 0,
        lockedUntil: 0,
      }),
    );

    const upgraded = await verifyAppPin("4321");
    expect(upgraded).toEqual({ ok: true });

    const persistedRaw = memStore.get("sapbot.mobile_app_pin.v1");
    expect(persistedRaw).toBeDefined();
    const persisted = JSON.parse(persistedRaw ?? "{}") as {
      version?: number;
      kdf?: string;
      iterations?: number;
      salt?: string;
    };
    expect(persisted.version).toBe(3);
    expect(persisted.kdf).toBe("pbkdf2-hmac-sha256");
    expect(persisted.iterations).toBe(20_000);
    expect(persisted.salt).not.toBe(legacySalt);
    expect(await verifyAppPin("4321")).toEqual({ ok: true });

    // Legacy v2 (12,000-round SHA-256) hash upgrade check -> v3 PBKDF2-HMAC-SHA256
    const legacyV2Salt = "legacy-v2-salt-hex";
    memStore.set(
      "sapbot.mobile_app_pin.v1",
      JSON.stringify({
        version: 2,
        salt: legacyV2Salt,
        hash: deriveLegacyV2Hash("8642", legacyV2Salt),
        failedAttempts: 0,
        lockedUntil: 0,
      }),
    );

    // Wrong PIN on legacy v2 record must not migrate it
    expect((await verifyAppPin("0000")).ok).toBe(false);
    const stillV2 = JSON.parse(memStore.get("sapbot.mobile_app_pin.v1") ?? "{}") as {
      version?: number;
      failedAttempts?: number;
    };
    expect(stillV2.version).toBe(2);
    expect(stillV2.failedAttempts).toBe(1);

    // Correct PIN on legacy v2 record migrates to v3 PBKDF2-HMAC-SHA256 and resets failedAttempts
    expect(await verifyAppPin("8642")).toEqual({ ok: true });
    const migratedV3 = JSON.parse(memStore.get("sapbot.mobile_app_pin.v1") ?? "{}") as {
      version?: number;
      kdf?: string;
      iterations?: number;
      failedAttempts?: number;
    };
    expect(migratedV3.version).toBe(3);
    expect(migratedV3.kdf).toBe("pbkdf2-hmac-sha256");
    expect(migratedV3.iterations).toBe(20_000);
    expect(migratedV3.failedAttempts).toBe(0);
    expect(await verifyAppPin("8642")).toEqual({ ok: true });

    await disableAppPin();
  });

  it("constructs expected endpoints/headers and aborts hung requests cleanly in SapBotMobileClient", async () => {
    const { SapBotMobileClient } = await import("../client");
    const recorded: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> =
      [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      recorded.push({
        url,
        method: init?.method ?? "GET",
        headers,
        body: typeof init?.body === "string" ? init.body : undefined,
      });

      if (url.includes("/api/slow")) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        });
      }

      if (url.includes("/api/remote-desktop/status")) {
        return new Response(JSON.stringify({ enabled: true, platform: "darwin", displays: [] }), {
          status: 200,
        });
      }
      if (url.includes("/api/remote-desktop/sessions/") && url.endsWith("/display")) {
        return new Response(JSON.stringify({ session: { id: "sess-1", displayId: "2" } }), { status: 200 });
      }
      if (url.includes("/api/remote-desktop/sessions")) {
        return new Response(
          JSON.stringify({
            session: { id: "sess-1", clientName: "Mobile", displayId: "1", fps: 4, maxWidth: 1080 },
          }),
          { status: 201 },
        );
      }
      if (url.includes("/api/remote-desktop/frame")) {
        return new Response(
          JSON.stringify({
            frame: {
              displayId: "1",
              width: 1440,
              height: 900,
              timestamp: "2026-01-01T00:00:00.000Z",
              imageBase64: "AQID",
              byteLength: 3,
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/remote-desktop/input")) {
        return new Response(JSON.stringify({ result: { ok: true, type: "mouse", summary: "Clicked" } }), {
          status: 200,
        });
      }
      if (url.includes("/messages/window")) {
        return new Response(JSON.stringify({ messages: [] }), { status: 200 });
      }
      if (url.includes("/api/messages/search")) {
        return new Response(JSON.stringify({ hits: [] }), { status: 200 });
      }
      if (url.includes("/api/threads/thr-1")) {
        return new Response(JSON.stringify({ thread: { id: "thr-1", title: "Renamed" }, deleted: true }), {
          status: 200,
        });
      }
      if (url.includes("/api/channels")) {
        return new Response(JSON.stringify({ channel: { id: "ch-1", name: "rilis", memberAgentIds: [] } }), {
          status: 200,
        });
      }
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const client = new SapBotMobileClient({
      url: "http://192.168.1.10:4820/",
      token: "tok-abc",
      name: "Studio Mac",
    });

    await client.sendRemoteDesktopInput({ type: "mouse", action: "click", nx: 0.5, ny: 0.5 }, "9988");
    expect(recorded[0]?.url).toBe("http://192.168.1.10:4820/api/remote-desktop/input");
    expect(recorded[0]?.headers["X-SapBot-Admin-Pin"]).toBe("9988");
    expect(recorded[0]?.headers.Authorization).toBe("Bearer tok-abc");

    await client.getRemoteDesktopStatus("9988");
    await client.createRemoteDesktopSession({ clientName: "Test iPhone", fps: 4 }, "9988");
    await client.selectRemoteDesktopDisplay("sess-1", "2", "9988");
    await client.captureRemoteDesktopFrame({ sessionId: "sess-1" }, "9988");
    await client.closeRemoteDesktopSession("sess-1", "9988");
    await client.sendRemoteDesktopInput({ type: "app", action: "open", appName: "Safari" }, "9988");
    await client.sendRemoteDesktopInput({ type: "keyboard", action: "paste", text: "Halo 🚀" }, "9988");
    await client.sendRemoteDesktopInput(
      { type: "mouse", action: "scroll", nx: 0.5, ny: 0.5, deltaY: -120, scrollX: 90 },
      "9988",
    );
    for (const call of recorded) {
      expect(call.headers["X-SapBot-Admin-Pin"]).toBe("9988");
    }

    const rdTargetOffset = recorded.length;
    await client.getRemoteDesktopStatus("9988", "host");
    expect(recorded[rdTargetOffset]?.url).toBe(
      "http://192.168.1.10:4820/api/remote-desktop/status?target=host",
    );
    await client.captureRemoteDesktopFrame({ sessionId: "sess-1", target: "mac-node" }, "9988");
    expect(recorded[rdTargetOffset + 1]?.url).toBe(
      "http://192.168.1.10:4820/api/remote-desktop/frame?format=json&sessionId=sess-1&target=mac-node",
    );

    const offset = recorded.length;
    await client.readMessageWindow("thr-1", { aroundMessageId: "m-50", before: 40, after: 10, limit: 51 });
    expect(recorded[offset]?.url).toBe(
      "http://192.168.1.10:4820/api/threads/thr-1/messages/window?aroundMessageId=m-50&before=40&after=10&limit=51",
    );

    await client.searchMessagesFts("deploy", { threadId: "thr-1", limit: 25 });
    expect(recorded[offset + 1]?.url).toBe(
      "http://192.168.1.10:4820/api/messages/search?q=deploy&threadId=thr-1&limit=25",
    );

    await client.renameThread("thr-1", "Judul Baru");
    expect(recorded[offset + 2]?.method).toBe("PATCH");
    expect(recorded[offset + 2]?.body).toBe(JSON.stringify({ title: "Judul Baru" }));

    await client.deleteThread("thr-1");
    expect(recorded[offset + 3]?.method).toBe("DELETE");

    await client.createChannel({ name: "tim-rilis", topic: "Deploy", memberAgentIds: ["a-1"] });
    expect(recorded[offset + 4]?.method).toBe("POST");
    expect(recorded[offset + 4]?.body).toBe(
      JSON.stringify({ name: "tim-rilis", topic: "Deploy", memberAgentIds: ["a-1"] }),
    );

    await expect(
      (
        client as unknown as {
          request: (path: string, init?: RequestInit & { timeoutMs?: number }) => Promise<unknown>;
        }
      ).request("/api/slow", { timeoutMs: 25 }),
    ).rejects.toThrow("Koneksi ke host SapBot habis waktu (timeout).");
  });

  it("handles isDarkBotHex safely for dark, light, and malformed colors", () => {
    expect(isDarkBotHex("#08090A")).toBe(true);
    expect(isDarkBotHex("#F4F5F7")).toBe(false);
    expect(isDarkBotHex("not-a-hex")).toBe(false);
  });

  it("parses #token= fragments, optional env param, and legacy ?token= pairing URLs cleanly", () => {
    const modern = buildPairingUrl({
      url: "https://vps.example.com",
      token: "frag-secret-99",
      name: "VPS Utama",
      environmentId: "env-vps-1",
    });
    expect(modern.includes("#token=frag-secret-99")).toBe(true);
    expect(modern.includes("?token=")).toBe(false);
    expect(parsePairingUrl(modern)).toEqual({
      url: "https://vps.example.com",
      token: "frag-secret-99",
      name: "VPS Utama",
      environmentId: "env-vps-1",
    });

    const legacy = "sapbot://pair?url=http%3A%2F%2F192.168.1.9%3A4820&token=legacy-tok&name=Mac";
    expect(parsePairingUrl(legacy)).toEqual({
      url: "http://192.168.1.9:4820",
      token: "legacy-tok",
      name: "Mac",
    });
  });

  it("trusts message receipts only for the paired environment", async () => {
    const { SapBotMobileClient } = await import("../client");
    const config = { url: "https://host.invalid", name: "Host", token: "synthetic" };
    const paired = new SapBotMobileClient({ ...config, environmentId: "env-A" });
    const legacy = new SapBotMobileClient(config);
    for (const environmentId of ["env-A", "env-B", undefined]) {
      globalThis.fetch = (async () =>
        Response.json({ environmentId, messageOperationReceipts: true })) as unknown as typeof fetch;
      await paired.getHostInfo();
      await legacy.getHostInfo();
      expect(paired.supportsMessageReceipts).toBe(environmentId === "env-A");
      expect(legacy.supportsMessageReceipts).toBe(false);
    }
  });

  it("supports auth, device session, and ws-ticket endpoints in SapBotMobileClient", async () => {
    const { SapBotMobileClient } = await import("../client");
    const calls: Array<{ url: string; method: string; body?: string; pin?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
        pin: headers["X-SapBot-Admin-Pin"],
      });

      if (url.endsWith("/api/descriptor")) {
        return new Response(
          JSON.stringify({
            environmentId: "env-vps-1",
            name: "SapBot VPS",
            mode: "vps",
            platform: "linux",
            version: "0.2.0",
            paused: false,
            authConfigured: false,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/auth/setup") || url.endsWith("/api/auth/login")) {
        return new Response(
          JSON.stringify({
            token: "sapbot_dev_abc",
            pendingApproval: false,
            device: {
              id: "dev-1",
              userId: "user-1",
              deviceName: "iPhone 16",
              platform: "ios",
              status: "active",
              lastIp: "1.2.3.4",
              lastSeenAt: "2026-01-01T00:00:00.000Z",
              expiresAt: "2026-02-01T00:00:00.000Z",
              createdAt: "2026-01-01T00:00:00.000Z",
              current: true,
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/auth/ws-ticket")) {
        return new Response(
          JSON.stringify({ ticket: "sbwt_123", expiresAt: "2026-01-01T00:00:30.000Z", ttlSeconds: 30 }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/auth/devices/policy")) {
        return new Response(JSON.stringify({ requireApproval: true }), { status: 200 });
      }
      if (url.endsWith("/api/auth/devices")) {
        return new Response(JSON.stringify({ devices: [], requireApproval: true }), { status: 200 });
      }
      if (url.endsWith("/approve")) {
        return new Response(JSON.stringify({ device: { id: "dev-2", status: "active" } }), { status: 200 });
      }
      if (url.includes("/api/auth/devices/dev-2")) {
        return new Response(JSON.stringify({ device: { id: "dev-2", status: "revoked" } }), { status: 200 });
      }
      if (url.endsWith("/api/auth/logout")) {
        return new Response(JSON.stringify({ loggedOut: true, deviceId: "dev-1" }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const desc = await SapBotMobileClient.probeDescriptor("https://vps.example.com/");
    expect(desc.environmentId).toBe("env-vps-1");
    expect(desc.authConfigured).toBe(false);

    const setup = await SapBotMobileClient.authSetup("https://vps.example.com", {
      username: "owner",
      password: "SafePassword123!",
      deviceName: "iPhone 16",
      platform: "ios",
    });
    expect(setup.token).toBe("sapbot_dev_abc");

    const client = new SapBotMobileClient({
      url: "https://vps.example.com",
      token: setup.token ?? "sapbot_dev_abc",
      name: "SapBot VPS",
    });
    const ticket = await client.requestWsTicket();
    expect(ticket.ticket).toBe("sbwt_123");
    await client.listAuthDevices();
    await client.setDeviceApprovalPolicy(true, "7788");
    expect(calls.find((c) => c.url.endsWith("/policy"))?.pin).toBe("7788");
    await client.approveAuthDevice("dev-2");
    await client.revokeAuthDevice("dev-2");
    const loggedOut = await client.logoutSession();
    expect(loggedOut.loggedOut).toBe(true);
  });

  it("selects fastest matching route and rejects mismatched environmentId in selectBestServerRoute", async () => {
    const { selectBestServerRoute } = await import("../routes");

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://down.example.com")) {
        throw new Error("Network offline");
      }
      if (url.startsWith("https://wrong-env.example.com")) {
        return new Response(
          JSON.stringify({
            environmentId: "env-other-999",
            name: "Other Bot",
            mode: "vps",
            platform: "linux",
            version: "0.2.0",
            paused: false,
            authConfigured: true,
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("http://100.64.0.10:4820")) {
        await new Promise((r) => setTimeout(r, 25));
        return new Response(
          JSON.stringify({
            environmentId: "env-vps-1",
            name: "VPS",
            mode: "vps",
            platform: "linux",
            version: "0.2.0",
            paused: false,
            authConfigured: true,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          environmentId: "env-vps-1",
          name: "VPS Fast",
          mode: "vps",
          platform: "linux",
          version: "0.2.0",
          paused: false,
          authConfigured: true,
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const failover = await selectBestServerRoute({
      currentUrl: "https://down.example.com",
      fallbackUrls: [
        "https://wrong-env.example.com",
        "http://100.64.0.10:4820",
        "https://fast-mirror.example.com",
      ],
      expectedEnvironmentId: "env-vps-1",
      routeMode: "auto",
    });

    expect(failover.switched).toBe(true);
    expect(failover.selectedUrl).toBe("https://fast-mirror.example.com");
    const wrongProbe = failover.probes.find((p) => p.url === "https://wrong-env.example.com");
    expect(wrongProbe?.ok).toBe(false);
    expect(wrongProbe?.environmentMatch).toBe(false);

    const pinned = await selectBestServerRoute({
      currentUrl: "https://down.example.com",
      fallbackUrls: ["https://fast-mirror.example.com"],
      expectedEnvironmentId: "env-vps-1",
      routeMode: "pinned",
    });
    expect(pinned.selectedUrl).toBeNull();
    expect(pinned.probes.length).toBe(1);
  });

  it("preserves reverse-proxy subpaths in normalizeRouteUrl and supports admin PIN endpoints", async () => {
    const { normalizeRouteUrl } = await import("../pairing");
    expect(normalizeRouteUrl("https://proxy.example.com/sapbot///?a=1#frag")).toBe(
      "https://proxy.example.com/sapbot",
    );
    expect(normalizeRouteUrl("http://192.168.1.50:4820/")).toBe("http://192.168.1.50:4820");
    expect(normalizeRouteUrl("ftp://bad.example.com")).toBeNull();

    const { SapBotMobileClient } = await import("../client");
    const calls: Array<{ url: string; method: string; body?: string; pin?: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
        pin: headers["X-SapBot-Admin-Pin"],
      });
      return new Response(JSON.stringify({ configured: init?.method === "POST" }), { status: 200 });
    }) as unknown as typeof fetch;

    const client = new SapBotMobileClient({
      url: "https://proxy.example.com/sapbot",
      token: "tok-vps",
      name: "VPS Subpath",
      mode: "vps",
    });

    const setRes = await client.setAdminPin({ pin: "8899", currentPin: "1122" });
    expect(setRes.configured).toBe(true);
    expect(calls[0]?.url).toBe("https://proxy.example.com/sapbot/api/admin/pin");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.pin).toBe("1122");

    const delRes = await client.clearAdminPin("8899");
    expect(delRes.configured).toBe(false);
    expect(calls[1]?.url).toBe("https://proxy.example.com/sapbot/api/admin/pin");
    expect(calls[1]?.method).toBe("DELETE");
    expect(calls[1]?.pin).toBe("8899");

    await client.updateServerSettings(
      { remoteDesktopEnabled: true, remoteControlRequireApproval: false },
      "8899",
    );
    expect(calls[2]?.url).toBe("https://proxy.example.com/sapbot/api/settings/server");
    expect(calls[2]?.method).toBe("PATCH");
    expect(calls[2]?.pin).toBe("8899");
  });

  it("preserves reverse-proxy subpaths in parsePairingUrl", () => {
    const built = buildPairingUrl({
      url: "https://proxy.example.com/sapbot/",
      token: "tok-proxy-1",
      name: "VPS Proxy",
      environmentId: "env-proxy",
    });
    const parsed = parsePairingUrl(built);
    expect(parsed).toEqual({
      url: "https://proxy.example.com/sapbot",
      token: "tok-proxy-1",
      name: "VPS Proxy",
      environmentId: "env-proxy",
    });

    const rawLink =
      "sapbot://pair?url=https%3A%2F%2Fgateway.example.com%2Fsub%2Fsapbot%2F&name=Sub#token=tok-sub";
    expect(parsePairingUrl(rawLink)).toEqual({
      url: "https://gateway.example.com/sub/sapbot",
      token: "tok-sub",
      name: "Sub",
    });
  });

  it("distinguishes Mac pairing QR tokens from standalone VPS URL-only QR codes", () => {
    const macQr = buildPairingUrl({
      url: "https://mac.tailnet.ts.net",
      token: "mac-pair-secret",
      name: "My Mac",
      environmentId: "env-mac",
    });
    expect(parseMobileQrCodePayload(macQr)).toEqual({
      kind: "mac-pair",
      payload: {
        url: "https://mac.tailnet.ts.net",
        token: "mac-pair-secret",
        name: "My Mac",
        environmentId: "env-mac",
      },
    });

    // Generic VPS URL QR for any user (Tailscale, custom domain, reverse proxy subpath)
    expect(parseMobileQrCodePayload("  https://vps.custom-user.example.com/  ")).toEqual({
      kind: "vps-url",
      url: "https://vps.custom-user.example.com",
    });
    expect(parseMobileQrCodePayload("https://proxy.example.org/sapbot/")).toEqual({
      kind: "vps-url",
      url: "https://proxy.example.org/sapbot",
    });
    expect(normalizeVpsConnectUrl("https://bot.tail123.ts.net/")).toBe("https://bot.tail123.ts.net");

    // VPS URL QR parser must never accept URLs containing credentials, tokens, or pairing links
    expect(parseMobileQrCodePayload("https://owner:secret@bot.example.com")).toBeNull();
    expect(parseMobileQrCodePayload("https://bot.example.com/?token=leak")).toBeNull();
    expect(parseMobileQrCodePayload("https://bot.example.com/#token=leak")).toBeNull();
    expect(parseMobileQrCodePayload("https://bot.example.com/?password=123")).toBeNull();
    expect(parseMobileQrCodePayload("sapbot://pair?url=https://bot.example.com")).toBeNull();
    expect(parseMobileQrCodePayload("WIFI:S:Home;T:WPA;P:pass;;")).toBeNull();
  });

  it("manages multi-host storage, switching, removal, and migrates v1 pairing records", async () => {
    const {
      clearPairedHost,
      getPairedHostKey,
      listPairedHosts,
      loadPairedHost,
      removePairedHost,
      savePairedHost,
      switchActivePairedHost,
    } = await import("../pairing");

    // Seed legacy v1 record directly
    memStore.set(
      "sapbot.paired_host.v1",
      JSON.stringify({
        url: "http://192.168.1.44:4820/",
        token: "legacy-tok-v1",
        name: "Local Mac Legacy",
        environmentId: "env-mac-1",
      }),
    );

    const migrated = await listPairedHosts();
    expect(migrated.hosts.length).toBe(1);
    expect(migrated.hosts[0]?.url).toBe("http://192.168.1.44:4820");
    expect(memStore.has("sapbot.paired_host.v1")).toBe(false);
    expect(memStore.has("sapbot.paired_hosts.v2")).toBe(false);
    expect(memStore.has("sapbot.paired_hosts_index.v3")).toBe(true);
    const shardKeysAfterV1 = Array.from(memStore.keys()).filter((k) => k.startsWith("sapbot.paired_host."));
    expect(shardKeysAfterV1.length).toBe(1);
    expect(shardKeysAfterV1[0]).toMatch(/^sapbot\.paired_host\.[0-9a-f]{16}$/);

    const vps = await savePairedHost({
      url: "https://vps.example.com/sapbot/",
      token: "vps-tok-2",
      name: "Cloud VPS",
      environmentId: "env-vps-2",
      mode: "vps",
      fallbackUrls: ["http://100.64.0.2:4820/"],
    });
    expect(vps.url).toBe("https://vps.example.com/sapbot");
    expect((await loadPairedHost())?.environmentId).toBe("env-vps-2");

    const all = await listPairedHosts();
    expect(all.hosts.length).toBe(2);

    const migratedHost = migrated.hosts[0];
    expect(migratedHost).toBeDefined();
    const macKey = migratedHost ? getPairedHostKey(migratedHost) : "";
    const switched = await switchActivePairedHost(macKey);
    expect(switched?.environmentId).toBe("env-mac-1");
    expect((await loadPairedHost())?.environmentId).toBe("env-mac-1");

    const afterRemove = await removePairedHost(macKey);
    expect(afterRemove.hosts.length).toBe(1);
    expect(afterRemove.activeHost?.environmentId).toBe("env-vps-2");
    expect(Array.from(memStore.keys()).filter((k) => k.startsWith("sapbot.paired_host.")).length).toBe(1);

    await clearPairedHost();
    expect(await loadPairedHost()).toBeNull();
    expect(Array.from(memStore.keys()).filter((k) => k.startsWith("sapbot.paired_host.")).length).toBe(0);

    // Verify v2 -> v3 sharded migration keeps each SecureStore entry well below 2048 bytes
    memStore.set(
      "sapbot.paired_hosts.v2",
      JSON.stringify({
        version: 2,
        activeHostId: "env:env-b",
        hosts: [
          {
            url: "https://vps-a.example.com",
            token: "tok-a-".padEnd(180, "x"),
            name: "VPS A",
            environmentId: "env-a",
            pairedAt: "2026-11-01T00:00:00.000Z",
          },
          {
            url: "https://vps-b.example.com",
            token: "tok-b-".padEnd(180, "y"),
            name: "VPS B",
            environmentId: "env-b",
            pairedAt: "2026-11-02T00:00:00.000Z",
          },
        ],
      }),
    );
    const fromV2 = await listPairedHosts();
    expect(fromV2.hosts.length).toBe(2);
    expect(fromV2.activeHostId).toBe("env:env-b");
    expect((await loadPairedHost())?.environmentId).toBe("env-b");
    expect(memStore.has("sapbot.paired_hosts.v2")).toBe(false);
    for (const [k, v] of memStore.entries()) {
      expect(k).toMatch(/^[A-Za-z0-9._-]+$/);
      expect(Buffer.byteLength(v, "utf8")).toBeLessThan(2048);
    }
    await clearPairedHost();
  });

  it("avoids route thrashing when currentUrl is healthy and rejects /health-only fallback when environmentId is expected", async () => {
    const { selectBestServerRoute } = await import("../routes");

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://primary.example.com/api/descriptor")) {
        await new Promise((r) => setTimeout(r, 30));
        return new Response(
          JSON.stringify({
            environmentId: "env-vps-1",
            name: "Primary",
            mode: "vps",
            platform: "linux",
            version: "0.2.0",
            paused: false,
            authConfigured: true,
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://faster-fallback.example.com/api/descriptor")) {
        return new Response(
          JSON.stringify({
            environmentId: "env-vps-1",
            name: "Fallback",
            mode: "vps",
            platform: "linux",
            version: "0.2.0",
            paused: false,
            authConfigured: true,
          }),
          { status: 200 },
        );
      }
      if (url.startsWith("https://health-only.example.com/api/descriptor")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.startsWith("https://health-only.example.com/health")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("Down", { status: 503 });
    }) as unknown as typeof fetch;

    const nonThrashing = await selectBestServerRoute({
      currentUrl: "https://primary.example.com",
      fallbackUrls: ["https://faster-fallback.example.com"],
      expectedEnvironmentId: "env-vps-1",
      routeMode: "auto",
    });
    expect(nonThrashing.switched).toBe(false);
    expect(nonThrashing.selectedUrl).toBe("https://primary.example.com");

    const healthFallbackRejected = await selectBestServerRoute({
      currentUrl: "https://down.example.com",
      fallbackUrls: ["https://health-only.example.com"],
      expectedEnvironmentId: "env-vps-1",
      routeMode: "auto",
    });
    expect(healthFallbackRejected.selectedUrl).toBeNull();
    const healthProbe = healthFallbackRejected.probes.find(
      (p) => p.url === "https://health-only.example.com",
    );
    expect(healthProbe?.ok).toBe(false);
    expect(healthProbe?.environmentMatch).toBe(false);
    expect(healthProbe?.error).toBe("Missing environment descriptor");
  });

  it("does not emit disconnected state when connectWebSocket is closed by caller and forces reconnect on nudgeWebSocket pong timeout", async () => {
    const { SapBotMobileClient } = await import("../client");
    const originalWebSocket = globalThis.WebSocket;
    class FakeWebSocket {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
      sent: string[] = [];
      closeCalls: Array<{ code?: number; reason?: string }> = [];
      static instances: FakeWebSocket[] = [];
      constructor(public url: string) {
        FakeWebSocket.instances.push(this);
      }
      send(payload: string) {
        this.sent.push(payload);
      }
      close(code?: number, reason?: string) {
        this.closeCalls.push({ code, reason });
        this.onclose?.({ code: code ?? 1000, reason: reason ?? "" });
      }
    }
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ticket: "ws-tkt-1", expiresInMs: 30000 }), {
        status: 200,
      })) as unknown as typeof fetch;

    try {
      const client = new SapBotMobileClient({
        url: "https://vps.example.com",
        token: "tok-ws-1",
        name: "VPS WS",
      });
      const states: string[] = [];
      const stop = client.connectWebSocket(
        () => {},
        (st) => states.push(st),
      );
      await new Promise((r) => setTimeout(r, 10));
      expect(states).toEqual(["connecting"]);
      const ws = FakeWebSocket.instances[0];
      expect(ws).toBeDefined();
      ws?.onopen?.();
      ws?.onmessage?.({ data: JSON.stringify({ type: "auth.ok" }) });
      expect(states).toEqual(["connecting", "connected"]);

      // Healthy pong cancels foreground heartbeat timeout
      client.nudgeWebSocket();
      expect(ws?.sent.includes("ping")).toBe(true);
      ws?.onmessage?.({ data: "pong" });

      // Caller closes explicitly (e.g. host switch or app background) -> must not emit spurious "disconnected"
      stop();
      expect(states).toEqual(["connecting", "connected"]);

      // Half-open socket without pong response closes with code 4000 after 2.5s watchdog
      const stop2 = client.connectWebSocket(() => {});
      await new Promise((r) => setTimeout(r, 10));
      const ws2 = FakeWebSocket.instances[1];
      ws2?.onopen?.();
      ws2?.onmessage?.({ data: JSON.stringify({ type: "auth.ok" }) });
      client.nudgeWebSocket();
      expect(ws2?.sent.includes("ping")).toBe(true);
      await new Promise((r) => setTimeout(r, 2600));
      expect(ws2?.closeCalls[0]).toEqual({
        code: 4000,
        reason: "Foreground heartbeat timeout",
      });
      stop2();
    } finally {
      globalThis.WebSocket = originalWebSocket;
    }
  });

  it("strips <spoken> tags and markdown cleanly for mobile TTS fallback and keeps defaultModel aligned", () => {
    expect(DEFAULT_SERVER_SETTINGS.defaultModel).toBe("claude-sonnet-5-5");
    expect(
      extractSpokenForSpeech(
        "Hasil **build** selesai:\n```sh\nbun test\n```\n<spoken>Build selesai tanpa error.</spoken>",
      ),
    ).toBe("Build selesai tanpa error.");
    expect(extractSpokenForSpeech("Cek [panduan](https://example.com) dan `app.json` ya.")).toBe(
      "Cek panduan dan app.json ya.",
    );
    expect(formatVoiceShortcutLabel("CommandOrControl+Space", "id", "darwin")).toBe("⌘Spasi");
  });

  it("fails closed in isAppPinEnabled when SecureStore throws or PIN record JSON is corrupt", async () => {
    const { isAppPinEnabled, setAppPin } = await import("../security/pinLock");

    await setAppPin("1234");
    throwOnSecureStoreRead = true;
    await expect(isAppPinEnabled()).rejects.toThrow();

    throwOnSecureStoreRead = false;
    memStore.set("sapbot.mobile_app_pin.v1", "{corrupt-json");
    await expect(isAppPinEnabled()).rejects.toThrow(
      "Data kunci PIN di perangkat rusak dan tidak dapat dibaca.",
    );
  });

  it("sends actor:'user' in reactMessage so mobile reactions match Desktop remote", async () => {
    const { SapBotMobileClient } = await import("../client");
    let capturedBody = "";
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = typeof init?.body === "string" ? init.body : "";
      return new Response(JSON.stringify({ message: null }), { status: 200 });
    }) as unknown as typeof fetch;

    const client = new SapBotMobileClient({
      url: "https://vps.example.com",
      token: "tok-react",
      name: "VPS",
    });
    await client.reactMessage("msg-1", "🔥");
    expect(JSON.parse(capturedBody)).toEqual({ emoji: "🔥", actor: "user" });
  });

  it("does not open an unticketed Remote Desktop WebSocket when ws-ticket acquisition fails", async () => {
    const { SapBotMobileClient } = await import("../client");
    const originalWebSocket = globalThis.WebSocket;
    const openedUrls: string[] = [];
    class SpyWebSocket {
      static OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
      constructor(url: string) {
        openedUrls.push(url);
      }
      send() {}
      close() {}
    }
    globalThis.WebSocket = SpyWebSocket as unknown as typeof WebSocket;

    try {
      const client = new SapBotMobileClient({
        url: "https://vps.example.com",
        token: "tok-rd",
        name: "VPS",
      });

      // Auth failure (401) stops cleanly in error state without opening WebSocket
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: "Unauthorized token" }), {
          status: 401,
        })) as unknown as typeof fetch;
      const authStates: string[] = [];
      const authErrors: string[] = [];
      const stream1 = client.connectRemoteDesktopStream(
        { sessionId: "sess-1" },
        {
          onFrame: () => {},
          onStateChange: (s) => authStates.push(s),
          onError: (e) => authErrors.push(e),
        },
      );
      await new Promise((r) => setTimeout(r, 15));
      expect(openedUrls.length).toBe(0);
      expect(authStates).toEqual(["connecting", "error"]);
      expect(authErrors[0]).toContain("Unauthorized");
      stream1.close();

      // Transient timeout schedules retry cleanly without opening unticketed WebSocket
      globalThis.fetch = (async () => {
        throw new Error("Network timeout");
      }) as unknown as typeof fetch;
      const retryStates: string[] = [];
      const stream2 = client.connectRemoteDesktopStream(
        { sessionId: "sess-2" },
        {
          onFrame: () => {},
          onStateChange: (s) => retryStates.push(s),
        },
      );
      await new Promise((r) => setTimeout(r, 15));
      expect(openedUrls.length).toBe(0);
      expect(retryStates).toEqual(["connecting", "disconnected"]);
      stream2.close();
    } finally {
      globalThis.WebSocket = originalWebSocket;
    }
  });

  it("sends X-SapBot-Admin-Pin on runWorkflow/runRoutineNow when provided and returns workflows + runs from listWorkflowsWithRuns", async () => {
    const { SapBotMobileClient } = await import("../client");
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

    const sampleWorkflow = {
      id: "wf-1",
      name: "Release Pipeline",
      description: "Build and verify",
      enabled: true,
      steps: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const sampleRun = {
      id: "run-1",
      workflowId: "wf-1",
      status: "completed" as const,
      input: "ship",
      triggeredBy: "manual" as const,
      stepResults: [],
      startedAt: "2026-01-01T00:00:00.000Z",
      completedAt: "2026-01-01T00:01:00.000Z",
    };
    const sampleRoutine = {
      id: "rt-1",
      name: "Morning Digest",
      agentId: "ag-1",
      prompt: "Summarize",
      cronExpression: "0 9 * * *",
      intervalMinutes: 60,
      enabled: true,
      lastStatus: "completed",
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url,
        method: init?.method ?? "GET",
        headers,
        body: typeof init?.body === "string" ? init.body : undefined,
      });

      if (url.endsWith("/api/workflows")) {
        return new Response(JSON.stringify({ workflows: [sampleWorkflow], runs: [sampleRun] }), {
          status: 200,
        });
      }
      if (url.endsWith("/api/workflows/wf-1/run")) {
        return new Response(JSON.stringify({ run: sampleRun }), { status: 202 });
      }
      if (url.endsWith("/api/routines/rt-1/run")) {
        return new Response(JSON.stringify({ routine: sampleRoutine }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const client = new SapBotMobileClient({
      url: "https://vps.example.com",
      token: "tok-auto",
      name: "VPS",
    });

    const wfWithRuns = await client.listWorkflowsWithRuns();
    expect(wfWithRuns.workflows).toEqual([sampleWorkflow as never]);
    expect(wfWithRuns.runs).toEqual([sampleRun]);

    const wfLegacy = await client.listWorkflows();
    expect(wfLegacy).toEqual([sampleWorkflow as never]);

    const runWithPin = await client.runWorkflow("wf-1", "ship", " 4321 ");
    expect(runWithPin.id).toBe("run-1");
    expect(calls[2]?.method).toBe("POST");
    expect(calls[2]?.headers["X-SapBot-Admin-Pin"]).toBe("4321");
    expect(calls[2]?.body).toBe(JSON.stringify({ input: "ship" }));

    await client.runWorkflow("wf-1", "ship-no-pin", null);
    expect(calls[3]?.headers["X-SapBot-Admin-Pin"]).toBeUndefined();

    const routineWithPin = await client.runRoutineNow("rt-1", "9876");
    expect(routineWithPin?.id).toBe("rt-1");
    expect(calls[4]?.method).toBe("POST");
    expect(calls[4]?.headers["X-SapBot-Admin-Pin"]).toBe("9876");

    await client.runRoutineNow("rt-1", "   ");
    expect(calls[5]?.headers["X-SapBot-Admin-Pin"]).toBeUndefined();
  });

  it("supports Routines CRUD, Routine Flows CRUD, Workflows CRUD with X-SapBot-Admin-Pin, and PersonalSettings get/update", async () => {
    const { SapBotMobileClient } = await import("../client");
    const { buildLinearWorkflowGraph } = await import("../utils/workflowGraph");
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

    const createdRoutine = {
      id: "rt-new",
      agentId: "ag-1",
      name: "Standup Check",
      prompt: "Check PRs",
      intervalMinutes: 30,
      cronExpression: null,
      enabled: true,
      lastRunAt: null,
      nextRunAt: "2026-11-23T01:00:00.000Z",
      lastStatus: null,
      lastOutputPreview: null,
      createdAt: "2026-11-23T00:00:00.000Z",
    };
    const flowLink = {
      id: "rf-1",
      routineId: "rt-new",
      fromAgentId: "ag-1",
      toAgentId: "ag-2",
      instruction: "Review summary",
      createdAt: "2026-11-23T00:00:00.000Z",
    };
    const step1 = {
      id: "step-1",
      name: "Analyze",
      agentId: "ag-1",
      promptTemplate: "Analyze {{input}}",
    };
    const step2 = {
      id: "step-2",
      name: "Report",
      agentId: "ag-2",
      promptTemplate: "Summarize {{prev}}",
    };
    const linearGraph = buildLinearWorkflowGraph([step1, step2]);
    expect(linearGraph.nodes.length).toBe(2);
    expect(linearGraph.edges).toEqual([
      { id: "edge-step-1-step-2", fromNodeId: "step-1", toNodeId: "step-2", branch: "always" },
    ]);

    const createdWorkflow = {
      id: "wf-new",
      name: "Deploy Check",
      description: "Two-step check",
      steps: [step1, step2],
      nodes: linearGraph.nodes,
      edges: linearGraph.edges,
      graphRevision: 1,
      webhookSlug: "deploy-check",
      createdAt: "2026-11-23T00:00:00.000Z",
      updatedAt: "2026-11-23T00:00:00.000Z",
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url,
        method,
        headers,
        body: typeof init?.body === "string" ? init.body : undefined,
      });

      if (url.endsWith("/api/routines") && method === "POST") {
        return new Response(JSON.stringify({ routine: createdRoutine }), { status: 201 });
      }
      if (url.endsWith("/api/routines/rt-new") && method === "PATCH") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ routine: { ...createdRoutine, ...parsed } }), { status: 200 });
      }
      if (url.endsWith("/api/routines/rt-new") && method === "DELETE") {
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (url.includes("/api/routine-flows") && method === "GET") {
        return new Response(JSON.stringify({ links: [flowLink] }), { status: 200 });
      }
      if (url.endsWith("/api/routine-flows") && method === "POST") {
        return new Response(JSON.stringify({ link: flowLink }), { status: 201 });
      }
      if (url.endsWith("/api/routine-flows/rf-1") && method === "DELETE") {
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (url.endsWith("/api/workflows") && method === "POST") {
        return new Response(JSON.stringify({ workflow: createdWorkflow }), { status: 201 });
      }
      if (url.endsWith("/api/workflows/wf-new") && method === "PATCH") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ workflow: { ...createdWorkflow, ...parsed } }), { status: 200 });
      }
      if (url.endsWith("/api/workflows/wf-new") && method === "DELETE") {
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (url.endsWith("/api/settings/personal") && method === "GET") {
        return new Response(JSON.stringify({ settings: { language: "id", appearanceMode: "dark" } }), {
          status: 200,
        });
      }
      if (url.endsWith("/api/settings/personal") && method === "PATCH") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ settings: { language: "en", appearanceMode: "light", ...parsed } }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;

    const client = new SapBotMobileClient({
      url: "https://vps.example.com",
      token: "tok-crud",
      name: "VPS",
    });

    // Routines CRUD
    const rtCreated = await client.createRoutine(
      {
        agentId: "ag-1",
        name: "Standup Check",
        prompt: "Check PRs",
        intervalMinutes: 30,
        cronExpression: null,
        enabled: true,
      },
      " 5566 ",
    );
    expect(rtCreated.id).toBe("rt-new");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers["X-SapBot-Admin-Pin"]).toBe("5566");

    const rtToggled = await client.toggleRoutine("rt-new", false, "5566");
    expect(rtToggled?.enabled).toBe(false);
    expect(calls[1]?.method).toBe("PATCH");
    expect(calls[1]?.body).toBe(JSON.stringify({ enabled: false }));
    expect(calls[1]?.headers["X-SapBot-Admin-Pin"]).toBe("5566");

    const rtUpdated = await client.updateRoutine("rt-new", { name: "Standup v2", enabled: true }, "5566");
    expect(rtUpdated?.name).toBe("Standup v2");
    expect(calls[2]?.method).toBe("PATCH");
    expect(calls[2]?.headers["X-SapBot-Admin-Pin"]).toBe("5566");

    const rtDeleted = await client.deleteRoutine("rt-new", "5566");
    expect(rtDeleted).toBe(true);
    expect(calls[3]?.method).toBe("DELETE");
    expect(calls[3]?.headers["X-SapBot-Admin-Pin"]).toBe("5566");

    // Routine Flows CRUD
    const links = await client.listRoutineFlowLinks("rt-new");
    expect(links).toEqual([flowLink]);
    expect(calls[4]?.url).toBe("https://vps.example.com/api/routine-flows?routineId=rt-new");

    const linkCreated = await client.createRoutineFlowLink(
      {
        routineId: "rt-new",
        fromAgentId: "ag-1",
        toAgentId: "ag-2",
        instruction: "Review summary",
      },
      "5566",
    );
    expect(linkCreated.id).toBe("rf-1");
    expect(calls[5]?.method).toBe("POST");
    expect(calls[5]?.headers["X-SapBot-Admin-Pin"]).toBe("5566");

    const linkDeleted = await client.deleteRoutineFlowLink("rf-1", "5566");
    expect(linkDeleted).toBe(true);
    expect(calls[6]?.method).toBe("DELETE");
    expect(calls[6]?.headers["X-SapBot-Admin-Pin"]).toBe("5566");

    // Workflows CRUD
    const wfCreated = await client.createWorkflow(
      {
        name: "Deploy Check",
        description: "Two-step check",
        steps: [step1, step2],
        nodes: linearGraph.nodes,
        edges: linearGraph.edges,
        webhookSlug: "deploy-check",
      },
      "7788",
    );
    expect(wfCreated.id).toBe("wf-new");
    expect(calls[7]?.method).toBe("POST");
    expect(calls[7]?.headers["X-SapBot-Admin-Pin"]).toBe("7788");

    const wfUpdated = await client.updateWorkflow(
      "wf-new",
      { description: "Updated desc", webhookSlug: null },
      "7788",
    );
    expect(wfUpdated?.description).toBe("Updated desc");
    expect(calls[8]?.method).toBe("PATCH");
    expect(calls[8]?.headers["X-SapBot-Admin-Pin"]).toBe("7788");

    const wfDeleted = await client.deleteWorkflow("wf-new", "7788");
    expect(wfDeleted).toBe(true);
    expect(calls[9]?.method).toBe("DELETE");
    expect(calls[9]?.headers["X-SapBot-Admin-Pin"]).toBe("7788");

    // PersonalSettings get & update
    const psGet = await client.getPersonalSettings();
    expect(psGet.language).toBe("id");
    expect(calls[10]?.url).toBe("https://vps.example.com/api/settings/personal");
    expect(calls[10]?.method).toBe("GET");

    const psPatch = await client.updatePersonalSettings({ language: "en", appearanceMode: "light" });
    expect(psPatch.language).toBe("en");
    expect(psPatch.appearanceMode).toBe("light");
    expect(calls[11]?.method).toBe("PATCH");
    expect(calls[11]?.body).toBe(JSON.stringify({ language: "en", appearanceMode: "light" }));
  });

  it("connects /ws/remote-desktop with encoding=binary, sets binaryType='arraybuffer', and decodes SBRD binary frames with JSON fallback", async () => {
    const { SapBotMobileClient } = await import("../client");
    const originalWebSocket = globalThis.WebSocket;

    class MockBinaryWebSocket {
      static OPEN = 1;
      static instances: MockBinaryWebSocket[] = [];
      readyState = 1;
      binaryType = "blob";
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
      sent: string[] = [];
      constructor(public url: string) {
        MockBinaryWebSocket.instances.push(this);
      }
      send(payload: string) {
        this.sent.push(payload);
      }
      close() {
        this.onclose?.({ code: 1000, reason: "closed" });
      }
    }

    globalThis.WebSocket = MockBinaryWebSocket as unknown as typeof WebSocket;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ticket: "rd-tkt-99", expiresInMs: 30_000 }), {
        status: 200,
      })) as unknown as typeof fetch;

    try {
      const client = new SapBotMobileClient({
        url: "https://vps.example.com",
        token: "tok-rd-bin",
        name: "VPS",
      });
      const frames: RemoteDesktopFrame[] = [];
      const errors: string[] = [];
      const states: string[] = [];

      const stream = client.connectRemoteDesktopStream(
        {
          sessionId: "sess-bin",
          displayId: "disp-1",
          fps: 6,
          maxWidth: 1280,
          target: "host",
          adminPin: "1234",
        },
        {
          onFrame: (frame) => frames.push(frame),
          onError: (err) => errors.push(err),
          onStateChange: (state) => states.push(state),
        },
      );

      await new Promise((r) => setTimeout(r, 15));
      const ws = MockBinaryWebSocket.instances[0];
      expect(ws).toBeDefined();
      expect(ws?.binaryType).toBe("arraybuffer");

      const parsedUrl = new URL(ws?.url ?? "");
      expect(parsedUrl.pathname).toBe("/ws/remote-desktop");
      expect(parsedUrl.searchParams.get("encoding")).toBe("binary");
      expect(parsedUrl.searchParams.get("ticket")).toBe("rd-tkt-99");
      expect(parsedUrl.searchParams.get("sessionId")).toBe("sess-bin");
      expect(parsedUrl.searchParams.get("displayId")).toBe("disp-1");
      expect(parsedUrl.searchParams.get("fps")).toBe("6");
      expect(parsedUrl.searchParams.get("maxWidth")).toBe("1280");
      expect(parsedUrl.searchParams.get("target")).toBe("host");

      ws?.onopen?.();
      expect(JSON.parse(ws?.sent[0] ?? "{}")).toEqual({ type: "auth", adminPin: "1234" });
      ws?.onmessage?.({ data: JSON.stringify({ type: "auth.ok" }) });
      expect(states).toEqual(["connecting", "connected"]);

      // Pong text frame should be ignored cleanly without error
      ws?.onmessage?.({ data: "pong" });

      // Binary SBRD frame delivered as Uint8Array
      const binaryFrame1: RemoteDesktopFrame = {
        displayId: "disp-1",
        width: 1280,
        height: 720,
        timestamp: "2026-11-23T06:00:00.000Z",
        imageBase64: "AQIDBA==",
        byteLength: 4,
      };
      const encoded1 = encodeRemoteDesktopBinaryFrame(binaryFrame1);
      ws?.onmessage?.({ data: encoded1 });

      // Binary SBRD frame delivered as ArrayBuffer (exact slice)
      const binaryFrame2: RemoteDesktopFrame = {
        displayId: "disp-1",
        width: 1024,
        height: 640,
        timestamp: "2026-11-23T06:00:01.000Z",
        imageBase64: "/9j/2w==",
        byteLength: 4,
      };
      const encoded2 = encodeRemoteDesktopBinaryFrame(binaryFrame2);
      const exactBuffer = encoded2.buffer.slice(
        encoded2.byteOffset,
        encoded2.byteOffset + encoded2.byteLength,
      );
      ws?.onmessage?.({ data: exactBuffer });

      // Binary SBRD frame delivered as Blob
      const binaryFrame3: RemoteDesktopFrame = {
        displayId: "disp-2",
        width: 800,
        height: 600,
        timestamp: "2026-11-23T06:00:02.000Z",
        imageBase64: "BAUG",
        byteLength: 3,
      };
      const encoded3 = encodeRemoteDesktopBinaryFrame(binaryFrame3);
      const blobCopy = new Uint8Array(encoded3.byteLength);
      blobCopy.set(encoded3);
      ws?.onmessage?.({ data: new Blob([blobCopy]) });
      await new Promise((r) => setTimeout(r, 20));

      // Non-SBRD / malformed binary payload should be ignored without throwing
      ws?.onmessage?.({ data: new Uint8Array([1, 2, 3, 4, 5]).buffer });
      ws?.onmessage?.({ data: new Uint8Array([0x53, 0x42, 0x52, 0x44, 0, 0, 0, 10]) });

      // Legacy text JSON { type: "frame" } and { type: "error" } fallback
      const legacyFrame: RemoteDesktopFrame = {
        displayId: "disp-1",
        width: 640,
        height: 480,
        timestamp: "2026-11-23T06:00:03.000Z",
        imageBase64: "AQID",
        byteLength: 3,
      };
      ws?.onmessage?.({ data: JSON.stringify({ type: "frame", frame: legacyFrame }) });
      ws?.onmessage?.({ data: JSON.stringify({ type: "error", error: "Capture paused" }) });

      expect(frames).toEqual([binaryFrame1, binaryFrame2, binaryFrame3, legacyFrame]);
      expect(errors).toEqual(["Capture paused"]);

      stream.close();
    } finally {
      globalThis.WebSocket = originalWebSocket;
    }
  });

  it("supports biometric unlock preference lifecycle via expo-local-authentication and clears on disableAppPin", async () => {
    const pinLock = await import("../security/pinLock");
    memStore.clear();
    mockBiometricHardware = true;
    mockBiometricEnrolled = true;
    mockBiometricSuccess = true;

    const avail = await pinLock.getBiometricUnlockAvailability();
    expect(avail).toEqual({ supported: true, enrolled: true, label: "Face ID" });

    // Disabled when App PIN is not set
    expect(await pinLock.isBiometricUnlockEnabled()).toBe(false);
    const unconfiguredAuth = await pinLock.authenticateBiometricUnlock();
    expect(unconfiguredAuth.ok).toBe(false);

    await pinLock.setAppPin("482910");
    await pinLock.setBiometricUnlockEnabled(true);
    expect(await pinLock.isBiometricUnlockEnabled()).toBe(true);

    const okAuth = await pinLock.authenticateBiometricUnlock();
    expect(okAuth.ok).toBe(true);

    mockBiometricSuccess = false;
    const cancelAuth = await pinLock.authenticateBiometricUnlock();
    expect(cancelAuth.ok).toBe(false);

    mockBiometricEnrolled = false;
    await expect(pinLock.setBiometricUnlockEnabled(true)).rejects.toThrow("not enrolled");

    // Disabling App PIN also clears biometric opt-in
    await pinLock.disableAppPin();
    expect(await pinLock.isBiometricUnlockEnabled()).toBe(false);
    mockBiometricEnrolled = true;
    mockBiometricSuccess = true;
  });

  it("reports Android biometric labels accurately when running on Platform.OS = android", async () => {
    const pinLock = await import("../security/pinLock");
    mockPlatform.OS = "android";
    mockBiometricHardware = true;
    mockBiometricEnrolled = true;

    try {
      const avail = await pinLock.getBiometricUnlockAvailability();
      expect(avail).toEqual({ supported: true, enrolled: true, label: "Face Unlock" });
    } finally {
      mockPlatform.OS = "ios";
    }
  });

  it("stores encrypted Remote Admin PIN per host in SecureStore and gates unlock on biometric success", async () => {
    const pinLock = await import("../security/pinLock");
    mockPlatform.OS = "ios";
    mockBiometricHardware = true;
    mockBiometricEnrolled = true;
    mockBiometricSuccess = true;
    const hostKey = "vps::https://sapbot.example.com:4820";

    expect(await pinLock.hasBiometricRemoteAdminPin(hostKey)).toBe(false);
    await pinLock.saveBiometricRemoteAdminPin(hostKey, " 246810 ");
    expect(await pinLock.hasBiometricRemoteAdminPin(hostKey)).toBe(true);

    // Biometric succeeds -> returns trimmed PIN
    const okUnlock = await pinLock.unlockBiometricRemoteAdminPin(hostKey);
    expect(okUnlock).toEqual({ ok: true, pin: "246810" });

    // Biometric fails/cancels -> fail-closed (never returns PIN)
    mockBiometricSuccess = false;
    const failedUnlock = await pinLock.unlockBiometricRemoteAdminPin(hostKey);
    expect(failedUnlock.ok).toBe(false);
    if (!failedUnlock.ok) {
      expect(failedUnlock.error.length).toBeGreaterThan(0);
    }

    // Clear removes stored PIN
    await pinLock.clearBiometricRemoteAdminPin(hostKey);
    expect(await pinLock.hasBiometricRemoteAdminPin(hostKey)).toBe(false);
    const afterClear = await pinLock.unlockBiometricRemoteAdminPin(hostKey);
    expect(afterClear.ok).toBe(false);

    mockBiometricSuccess = true;
  });

  it("calls POST /api/workflow-runs/:id/resume with Admin PIN header in SapBotMobileClient.resumeWorkflowRun", async () => {
    const { SapBotMobileClient } = await import("../client");
    const calls: Array<{ url: string; method?: string; headers?: Record<string, string>; body?: string }> =
      [];
    const client = new SapBotMobileClient({
      url: "https://vps.example.com",
      token: "tok-123",
      name: "VPS",
    });
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        headers: init?.headers as Record<string, string>,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(JSON.stringify({ run: { id: "run-9", status: "completed", stepResults: [] } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const resumed = await client.resumeWorkflowRun(
        "run-9",
        { confirmUncertainSideEffects: true },
        "pin-777",
      );
      expect(resumed.status).toBe("completed");
      expect(calls.length).toBe(1);
      expect(calls[0]?.url).toBe("https://vps.example.com/api/workflow-runs/run-9/resume");
      expect(calls[0]?.method).toBe("POST");
      expect(calls[0]?.headers?.["X-SapBot-Admin-Pin"]).toBe("pin-777");
      expect(calls[0]?.body).toBe(JSON.stringify({ confirmUncertainSideEffects: true }));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("calls POST /api/routines/preview-impact in SapBotMobileClient.previewRoutineImpactDraft", async () => {
    const { SapBotMobileClient } = await import("../client");
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    const client = new SapBotMobileClient({
      url: "https://vps.example.com",
      token: "tok-123",
      name: "VPS",
    });
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(
        JSON.stringify({
          preview: {
            routineId: "draft",
            routineName: "Draft Job",
            agentId: "ag-1",
            agentName: "Ops",
            agentPermissionMode: "workspace-only",
            currentlyEnabled: false,
            scheduleSummary: "Every 60 minute(s)",
            nextRunAt: "2026-11-28T07:00:00.000Z",
            downstreamHandoffs: [],
            inferredToolNeeds: ["run_command / shell"],
            requiredHost: "vps",
            impactLevel: "high",
            nonInteractiveWarnings: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const preview = await client.previewRoutineImpactDraft({
        agentId: "ag-1",
        name: "Draft Job",
        prompt: "Run shell check",
        intervalMinutes: 60,
        cronExpression: null,
      });
      expect(preview.impactLevel).toBe("high");
      expect(calls[0]?.url).toBe("https://vps.example.com/api/routines/preview-impact");
      expect(calls[0]?.method).toBe("POST");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("forwards optional pairingToken in SapBotMobileClient.authSetup for initial VPS setup", async () => {
    const { SapBotMobileClient } = await import("../client");
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(
        JSON.stringify({
          token: "dev-tok-1",
          device: {
            id: "dev-1",
            userId: "usr-1",
            deviceName: "Owner iPhone",
            platform: "ios",
            status: "active",
            lastIp: "100.64.0.10",
            lastSeenAt: null,
            expiresAt: "2027-01-01T00:00:00.000Z",
            createdAt: "2026-11-30T00:00:00.000Z",
          },
          pendingApproval: false,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const res = await SapBotMobileClient.authSetup("https://vps.example.com", {
        username: "owner",
        password: "StrongPassword123!",
        deviceName: "Owner iPhone",
        platform: "ios",
        pairingToken: "bootstrap-secret-token",
      });
      expect(res.token).toBe("dev-tok-1");
      expect(calls[0]?.url).toBe("https://vps.example.com/api/auth/setup");
      expect(calls[0]?.method).toBe("POST");
      expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
        username: "owner",
        password: "StrongPassword123!",
        deviceName: "Owner iPhone",
        platform: "ios",
        pairingToken: "bootstrap-secret-token",
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("connectRemoteDesktopStream().probe() sends ping and closes unresponsive half-open sockets", async () => {
    const { SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;
    const origWs = globalThis.WebSocket;
    const sentMessages: string[] = [];
    const closeCalls: Array<{ code?: number; reason?: string }> = [];

    class FakeWebSocket {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;
      readyState = FakeWebSocket.OPEN;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number; reason: string }) => void) | null = null;
      constructor(_url: string) {
        setTimeout(() => {
          this.onopen?.();
          setTimeout(() => {
            this.onmessage?.({ data: JSON.stringify({ type: "auth.ok" }) });
          }, 5);
        }, 5);
      }
      send(data: string) {
        sentMessages.push(data);
      }
      close(code?: number, reason?: string) {
        closeCalls.push({ code, reason });
        this.readyState = FakeWebSocket.CLOSED;
        this.onclose?.({ code: code ?? 1000, reason: reason ?? "" });
      }
    }

    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ ticket: "sbwt_probe", expiresAt: "2026-01-01T00:00:30Z", ttlSeconds: 30 }),
        {
          status: 200,
        },
      )) as typeof fetch;

    let streamHandle: ReturnType<
      InstanceType<typeof SapBotMobileClient>["connectRemoteDesktopStream"]
    > | null = null;
    try {
      let connected = false;
      const client = new SapBotMobileClient({ url: "https://vps.example.com", token: "tok-1" });
      streamHandle = client.connectRemoteDesktopStream(
        { sessionId: "rd-1" },
        {
          onFrame: () => {},
          onStateChange: (s) => {
            if (s === "connected") connected = true;
          },
        },
      );
      const deadline = Date.now() + 1_500;
      while (!connected && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(connected).toBe(true);

      sentMessages.length = 0;
      streamHandle.probe();
      expect(sentMessages).toEqual(["ping"]);
      // Clean close before 4s timeout keeps test instantaneous
      streamHandle.close();
      expect(closeCalls.length).toBeGreaterThanOrEqual(1);
    } finally {
      streamHandle?.close();
      globalThis.WebSocket = origWs;
      globalThis.fetch = origFetch;
    }
  });

  it("sends X-SapBot-Admin-Pin on createChannel, sendChannelMessage, and resolveInteraction, and appends download=1 for non-SVG previews", async () => {
    const { SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      const headerMap: Record<string, string> = {};
      headers.forEach((value, key) => {
        headerMap[key.toLowerCase()] = value;
      });
      calls.push({ url, method: init?.method ?? "GET", headers: headerMap });

      if (url.includes("/api/channels/") && url.endsWith("/messages")) {
        return new Response(
          JSON.stringify({
            message: {
              id: "cm-1",
              channelId: "ch-1",
              senderKind: "user",
              senderName: "User",
              content: "halo",
              createdAt: "2026-01-01T00:00:00Z",
            },
          }),
          { status: 201 },
        );
      }
      if (url.endsWith("/api/channels")) {
        return new Response(
          JSON.stringify({
            channel: {
              id: "ch-1",
              name: "tim-ops",
              topic: "",
              memberAgentIds: ["a-1"],
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-01-01T00:00:00Z",
            },
          }),
          { status: 201 },
        );
      }
      if (url.endsWith("/api/interactions/resolve")) {
        return new Response(JSON.stringify({ interaction: null }), { status: 200 });
      }
      if (url.includes("/api/media")) {
        return new Response('{"ok":true}', {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
      const client = new SapBotMobileClient({ url: "https://vps.example.com", token: "tok-1" });
      await client.createChannel({ name: "tim-ops", topic: "", memberAgentIds: ["a-1"] }, "4321");
      await client.sendChannelMessage("ch-1", "halo", "4321");
      await client.resolveInteraction({ interactionId: "int-1", approved: true }, "4321");

      expect(calls[0]?.headers["x-sapbot-admin-pin"]).toBe("4321");
      expect(calls[1]?.headers["x-sapbot-admin-pin"]).toBe("4321");
      expect(calls[2]?.headers["x-sapbot-admin-pin"]).toBe("4321");

      expect(client.getMediaUrl("/tmp/config.json")).toBe(
        "https://vps.example.com/api/media?path=%2Ftmp%2Fconfig.json",
      );
      expect(client.getMediaUrl("/tmp/config.json", { download: true })).toBe(
        "https://vps.example.com/api/media?path=%2Ftmp%2Fconfig.json&download=1",
      );

      await client.readMediaTextPreview("/tmp/config.json");
      await client.readMediaTextPreview("/tmp/diagram.svg");
      expect(calls[3]?.url).toBe("https://vps.example.com/api/media?path=%2Ftmp%2Fconfig.json&download=1");
      expect(calls[4]?.url).toBe("https://vps.example.com/api/media?path=%2Ftmp%2Fdiagram.svg");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("supports ESTOP get/engage/release with Admin PIN and /api/meetings CRUD + summarize in SapBotMobileClient", async () => {
    const { SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const headersRecord: Record<string, string> = {};
      if (init?.headers) {
        const entries =
          init.headers instanceof Headers
            ? Array.from(init.headers.entries())
            : Array.isArray(init.headers)
              ? init.headers
              : Object.entries(init.headers);
        for (const [k, v] of entries) {
          headersRecord[k.toLowerCase()] = String(v);
        }
      }
      calls.push({
        url,
        method: init?.method ?? "GET",
        headers: headersRecord,
        body: typeof init?.body === "string" ? init.body : undefined,
      });

      if (url.endsWith("/api/estop")) {
        return new Response(
          JSON.stringify({
            engaged: init?.method === "POST",
            engagedAt: init?.method === "POST" ? "2026-12-02T10:00:00.000Z" : null,
            engagedBy: init?.method === "POST" ? "mobile" : null,
            reason: init?.method === "POST" ? "Emergency" : null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/meetings/summarize")) {
        return new Response(
          JSON.stringify({
            note: {
              id: "mn-1",
              agentId: "a-1",
              threadId: null,
              title: "Weekly Sync",
              durationSeconds: 60,
              transcript: "Action item: ship parity update",
              summary: "Ship parity update",
              actionItems: ["Ship parity update"],
              markdownPath: null,
              memoryId: "mem-1",
              audioSources: ["microphone"],
              createdAt: "2026-12-02T10:00:00.000Z",
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/meetings/mn-1")) {
        return new Response('{"deleted":true}', {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/meetings")) {
        return new Response('{"notes":[{"id":"mn-1"}]}', {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    try {
      const client = new SapBotMobileClient({ url: "https://vps.example.com", token: "tok-1" });
      const st1 = await client.getEstopStatus();
      expect(st1.engaged).toBe(false);

      const st2 = await client.engageEmergencyStop("Mobile panic button", "4321");
      expect(st2.engaged).toBe(true);
      expect(calls[1]?.headers["x-sapbot-admin-pin"]).toBe("4321");

      const st3 = await client.releaseEmergencyStop("4321");
      expect(st3.engaged).toBe(false);
      expect(calls[2]?.headers["x-sapbot-admin-pin"]).toBe("4321");

      const created = await client.summarizeMeetingAudio({
        agentId: "a-1",
        transcript: "Action item: ship parity update",
        postToThread: false,
        saveToMemory: true,
      });
      expect(created.id).toBe("mn-1");

      const notes = await client.listMeetingNotes("a-1", 10);
      expect(notes.length).toBe(1);
      expect(calls[4]?.url).toBe("https://vps.example.com/api/meetings?agentId=a-1&limit=10");

      const deleted = await client.deleteMeetingNote("mn-1");
      expect(deleted).toBe(true);
      expect(calls[5]?.method).toBe("DELETE");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("supports Delta Brief config/generate and Memory Correction Impact preview/apply in SapBotMobileClient", async () => {
    const { SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const hdrs: Record<string, string> = {};
      if (init?.headers) {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          hdrs[k.toLowerCase()] = v;
        }
      }
      const body = typeof init?.body === "string" ? init.body : "";
      calls.push({ url, method, headers: hdrs, body });
      if (url.endsWith("/api/memories/correction-preview")) {
        return new Response(
          JSON.stringify({
            preview: {
              hasImpact: true,
              subject: "release day",
              proposedValue: "Thursday",
              targetScope: "private",
              targetChannelId: null,
              targetThreadId: null,
              affectedMemories: [],
              readerAgentIds: ["a-1"],
              potentiallyAffectedRoutines: [],
              recommendedModes: ["project-only", "global-preference", "one-time"],
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/memories/correction-apply")) {
        return new Response(
          JSON.stringify({
            result: {
              mode: "global-preference",
              applied: true,
              createdMemory: null,
              supersededMemoryIds: ["m-1"],
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/briefs/config")) {
        return new Response(JSON.stringify({ config: { briefMode: "delta", requireDailyProof: false } }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ brief: { id: "b-1", title: "SapBot Delta Brief" } }), {
        status: 201,
      });
    }) as unknown as typeof fetch;

    try {
      const client = new SapBotMobileClient({ url: "https://vps.example.com", token: "tok-1" });
      const preview = await client.previewMemoryCorrectionImpact({
        agentId: "a-1",
        newContent: "Release day is Thursday",
        scope: "private",
      });
      expect(preview.hasImpact).toBe(true);

      const applied = await client.applyMemoryCorrectionWithScope(
        {
          agentId: "a-1",
          newContent: "Release day is Thursday",
          mode: "global-preference",
          scope: "private",
        },
        "4321",
      );
      expect(applied.supersededMemoryIds).toEqual(["m-1"]);
      expect(calls[1]?.headers["x-sapbot-admin-pin"]).toBe("4321");

      const cfg = await client.updateDailyBriefConfig({ briefMode: "delta" }, "4321");
      expect(cfg.briefMode).toBe("delta");
      expect(calls[2]?.headers["x-sapbot-admin-pin"]).toBe("4321");

      const brief = await client.generateDailyBrief({ kind: "manual", deliver: true, mode: "delta" });
      expect(brief.id).toBe("b-1");
      expect(JSON.parse(calls[3]?.body ?? "{}").mode).toBe("delta");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
