import { afterEach, describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AdminPinChallenge } from "../client";
import type { PairedHostConfig } from "../pairing";

const mockPlatform = { OS: "ios" as "ios" | "android" | "web" };

mock.module("react-native", () => ({
  Platform: mockPlatform,
  Alert: { alert: () => {} },
  useColorScheme: () => "dark",
}));

mock.module("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));

const TEST_HOST: PairedHostConfig = {
  id: "host-1",
  name: "VPS 24/7",
  url: "https://bot.sapdev.dev",
  token: "sapbot_dev_token_1234567890",
  pairedAt: "2026-12-28T00:00:00.000Z",
};

describe("Stage 2 — Mobile Global Admin PIN / Face ID Unlock Interceptor", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    mockPlatform.OS = "ios";
  });

  it("supports getAdminUnlockStatus, unlockAdminSession, and lockAdminSession endpoints", async () => {
    const { SapBotMobileClient } = await import("../client");
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: typeof init?.body === "string" ? init.body : undefined });
      if (url.endsWith("/api/admin/unlock-status")) {
        return new Response(
          JSON.stringify({
            unlocked: false,
            expiresAt: null,
            remainingSeconds: 0,
            comfortLevel: "comfortable",
            ttlMinutes: 30,
            adminPinConfigured: true,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/admin/unlock")) {
        return new Response(
          JSON.stringify({
            unlocked: true,
            expiresAt: "2026-12-28T01:00:00.000Z",
            remainingSeconds: 1800,
            comfortLevel: "comfortable",
            ttlMinutes: 30,
            adminPinConfigured: true,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          unlocked: false,
          expiresAt: null,
          remainingSeconds: 0,
          comfortLevel: "comfortable",
          ttlMinutes: 30,
          adminPinConfigured: true,
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const client = new SapBotMobileClient(TEST_HOST);
    const before = await client.getAdminUnlockStatus();
    expect(before.unlocked).toBe(false);
    expect(before.comfortLevel).toBe("comfortable");

    const unlocked = await client.unlockAdminSession("246810", 30);
    expect(unlocked.unlocked).toBe(true);
    expect(unlocked.remainingSeconds).toBe(1800);

    const locked = await client.lockAdminSession(false);
    expect(locked.unlocked).toBe(false);

    expect(calls[1]?.method).toBe("POST");
    expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({ pin: "246810", ttlMinutes: 30 });
  });

  it("intercepts 403 ADMIN_PIN_REQUIRED globally, invokes challenge handler once, and retries automatically", async () => {
    const { SapBotMobileClient } = await import("../client");
    let attempts = 0;
    let receivedPinHeader: string | null = null;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      attempts += 1;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      receivedPinHeader = headers["X-SapBot-Admin-Pin"] ?? null;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({
            error: "Admin PIN re-entry is required for this action.",
            code: "ADMIN_PIN_REQUIRED",
            tier: "sensitive",
            comfortLevel: "comfortable",
            adminPinConfigured: true,
          }),
          { status: 403 },
        );
      }
      return new Response(JSON.stringify({ deleted: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const challenges: AdminPinChallenge[] = [];
    const client = new SapBotMobileClient(TEST_HOST);
    client.setAdminPinChallengeHandler(async (challenge) => {
      challenges.push(challenge);
      return { pin: "998877", sessionUnlocked: true };
    });

    const deleted = await client.deleteAgent("agent-1");
    expect(deleted).toBe(true);
    expect(attempts).toBe(2);
    expect(challenges).toHaveLength(1);
    expect(challenges[0]?.tier).toBe("sensitive");
    expect(challenges[0]?.code).toBe("ADMIN_PIN_REQUIRED");
    expect(receivedPinHeader).toBe("998877");
  });

  it("does not prompt when Admin PIN is not configured or on /api/admin/unlock itself, and preserves metadata on cancel", async () => {
    const { BridgeHttpError, SapBotMobileClient } = await import("../client");
    const client = new SapBotMobileClient(TEST_HOST);
    let handlerCalls = 0;
    client.setAdminPinChallengeHandler(async () => {
      handlerCalls += 1;
      return null;
    });

    // 1. ADMIN_PIN_NOT_CONFIGURED -> skip challenge handler
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: "Admin PIN is not configured on the VPS host.",
          code: "ADMIN_PIN_NOT_CONFIGURED",
          tier: "critical",
          comfortLevel: "comfortable",
          adminPinConfigured: false,
        }),
        { status: 403 },
      )) as unknown as typeof fetch;

    let caughtUnconfigured: unknown = null;
    try {
      await client.deleteAgent("agent-1");
    } catch (err) {
      caughtUnconfigured = err;
    }
    expect(caughtUnconfigured).toBeInstanceOf(BridgeHttpError);
    expect((caughtUnconfigured as InstanceType<typeof BridgeHttpError>).code).toBe(
      "ADMIN_PIN_NOT_CONFIGURED",
    );
    expect((caughtUnconfigured as InstanceType<typeof BridgeHttpError>).adminPinConfigured).toBe(false);
    expect(handlerCalls).toBe(0);

    // 2. /api/admin/unlock wrong PIN -> never recurses into challenge handler
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: "Invalid Admin PIN.",
          code: "ADMIN_PIN_REQUIRED",
          adminPinConfigured: true,
        }),
        { status: 403 },
      )) as unknown as typeof fetch;

    let caughtUnlock: unknown = null;
    try {
      await client.unlockAdminSession("0000");
    } catch (err) {
      caughtUnlock = err;
    }
    expect(caughtUnlock).toBeInstanceOf(BridgeHttpError);
    expect(handlerCalls).toBe(0);

    // 3. Normal protected route when user cancels modal -> rethrows BridgeHttpError with tier metadata
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: "Admin PIN re-entry is required for this action.",
          code: "ADMIN_PIN_REQUIRED",
          tier: "critical",
          comfortLevel: "comfortable",
          adminPinConfigured: true,
        }),
        { status: 403 },
      )) as unknown as typeof fetch;

    let caughtCancel: unknown = null;
    try {
      await client.deleteAgent("agent-1");
    } catch (err) {
      caughtCancel = err;
    }
    expect(caughtCancel).toBeInstanceOf(BridgeHttpError);
    expect((caughtCancel as InstanceType<typeof BridgeHttpError>).tier).toBe("critical");
    expect(handlerCalls).toBe(1);
  });

  it("mounts GlobalAdminUnlockModal in root layout with picker guard, auto-save biometric, and Settings comfort controls", () => {
    const mobileRoot = path.resolve(import.meta.dir, "../..");
    const layoutSrc = readFileSync(path.join(mobileRoot, "app/_layout.tsx"), "utf8");
    const modalSrc = readFileSync(path.join(mobileRoot, "src/components/GlobalAdminUnlockModal.tsx"), "utf8");
    const settingsSrc = readFileSync(
      path.join(mobileRoot, "src/components/settings/PinSecuritySection.tsx"),
      "utf8",
    );

    expect(layoutSrc).toContain("<GlobalAdminUnlockModal />");
    expect(modalSrc).toContain("runWithPickerGuard");
    expect(modalSrc).toContain("saveBiometricAdminPin");
    expect(modalSrc).toContain("unlockAdminSession");
    expect(settingsSrc).toContain("securityComfortLevel");
    expect(settingsSrc).toContain("adminUnlockTtlMinutes");
    expect(settingsSrc).toContain("lockAdminSession");
    expect(settingsSrc).toContain("requestAdminUnlock");
  });
});
