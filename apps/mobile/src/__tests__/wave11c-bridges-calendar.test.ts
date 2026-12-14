import { afterEach, describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { RoutineItem } from "@sapbot/contracts";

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

function makeRoutine(overrides: Partial<RoutineItem>): RoutineItem {
  return {
    id: overrides.id ?? "r-1",
    name: overrides.name ?? "Daily Digest",
    agentId: overrides.agentId ?? "agent-1",
    prompt: overrides.prompt ?? "Summarize updates",
    intervalMinutes: overrides.intervalMinutes ?? 0,
    cronExpression: overrides.cronExpression ?? null,
    enabled: overrides.enabled ?? true,
    nextRunAt: overrides.nextRunAt ?? "2026-12-14T08:00:00.000Z",
    lastRunAt: overrides.lastRunAt ?? null,
    lastStatus: overrides.lastStatus ?? null,
    lastError: overrides.lastError ?? null,
    lastOutputPreview: overrides.lastOutputPreview ?? null,
    missedRunCount: overrides.missedRunCount ?? 0,
    quotaHoldUntil: overrides.quotaHoldUntil ?? null,
    createdAt: overrides.createdAt ?? "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("Wave 11C — Mobile Messaging Bridges, Webhooks & Routine Calendar", () => {
  afterEach(() => {
    mockPlatform.OS = "ios";
  });

  it("manages messaging bridges, WhatsApp QR connect/disconnect, test 400 vs 403, and webhooks with Admin PIN", async () => {
    const { BridgeHttpError, SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = (init?.headers as Record<string, string> | undefined) ?? {};
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method, headers, body });

      if (url.endsWith("/api/bridges") && method === "GET") {
        return new Response(JSON.stringify({ bridges: [{ id: "br-1", platform: "whatsapp" }] }), {
          status: 200,
        });
      }
      if (url.endsWith("/api/bridges") && method === "POST") {
        return new Response(
          JSON.stringify({
            bridge: {
              id: "br-wa",
              platform: "whatsapp",
              name: "Team WA",
              targetType: "agent",
              targetId: "a-1",
              botTokenHasValue: false,
              webhookUrl: null,
              allowedChatId: null,
              inboundMode: "baileys-qr",
              qrDataUrl: null,
              connectedIdentity: null,
              allowedSenders: ["628111"],
              mediaEnabled: true,
              enabled: true,
              status: "idle",
              lastError: null,
              lastActivityAt: null,
              createdAt: "2026-12-14T10:00:00.000Z",
            },
          }),
          { status: 201 },
        );
      }
      if (url.endsWith("/api/bridges/br-wa/toggle") && method === "PATCH") {
        return new Response(JSON.stringify({ bridge: { id: "br-wa", enabled: false } }), {
          status: 200,
        });
      }
      if (url.endsWith("/api/bridges/br-wa/whatsapp/connect") && method === "POST") {
        return new Response(
          JSON.stringify({ qrDataUrl: "data:image/png;base64,AAA", status: "awaiting_qr" }),
          { status: 200 },
        );
      }
      if (url.endsWith("/api/bridges/br-wa/whatsapp/disconnect") && method === "POST") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/api/bridges/br-ok/test") && method === "POST") {
        return new Response(JSON.stringify({ ok: true, error: null }), { status: 200 });
      }
      if (url.endsWith("/api/bridges/br-bad/test") && method === "POST") {
        return new Response(JSON.stringify({ ok: false, error: "Bot token missing" }), {
          status: 400,
        });
      }
      if (url.endsWith("/api/bridges/br-pin/test") && method === "POST") {
        return new Response(JSON.stringify({ error: "Admin PIN required" }), { status: 403 });
      }
      if (url.endsWith("/api/bridges/br-wa") && method === "DELETE") {
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }
      if (url.endsWith("/api/webhooks") && method === "GET") {
        return new Response(JSON.stringify({ webhooks: [{ id: "wh-1", slug: "deploy" }] }), {
          status: 200,
        });
      }
      if (url.endsWith("/api/webhooks") && method === "POST") {
        return new Response(
          JSON.stringify({ webhook: { id: "wh-2", name: "Deploy Hook", slug: "deploy-hook" } }),
          { status: 201 },
        );
      }
      if (url.endsWith("/api/webhooks/wh-2") && method === "DELETE") {
        return new Response(JSON.stringify({ deleted: true }), { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    try {
      const client = new SapBotMobileClient({
        id: "host-1",
        name: "VPS",
        url: "https://sapbot.example.ts.net",
        token: "tok-123",
      });

      const bridges = await client.listMessagingBridges();
      expect(bridges).toHaveLength(1);

      const created = await client.createMessagingBridge(
        {
          platform: "whatsapp",
          name: "Team WA",
          targetType: "agent",
          targetId: "a-1",
          inboundMode: "baileys-qr",
          allowedSenders: ["628111"],
          enabled: true,
        },
        "123456",
      );
      expect(created.id).toBe("br-wa");

      const toggled = await client.toggleMessagingBridge("br-wa", false, "123456");
      expect(toggled?.enabled).toBe(false);

      const qrRes = await client.connectWhatsAppBridge("br-wa", "123456");
      expect(qrRes.status).toBe("awaiting_qr");
      expect(qrRes.qrDataUrl).toBe("data:image/png;base64,AAA");

      expect(await client.disconnectWhatsAppBridge("br-wa", "123456")).toBe(true);
      expect(await client.testMessagingBridge("br-ok", "ping", "123456")).toEqual({
        ok: true,
        error: null,
      });
      expect(await client.testMessagingBridge("br-bad", undefined, "123456")).toEqual({
        ok: false,
        error: "Bot token missing",
      });
      await expect(client.testMessagingBridge("br-pin")).rejects.toBeInstanceOf(BridgeHttpError);
      expect(await client.deleteMessagingBridge("br-wa", "123456")).toBe(true);

      const webhooks = await client.listWebhooks();
      expect(webhooks).toHaveLength(1);

      const createdWh = await client.createWebhook(
        {
          name: "Deploy Hook",
          slug: "deploy-hook",
          targetType: "workflow",
          targetId: "wf-1",
          promptTemplate: "Deploy: {{payload}}",
          enabled: true,
        },
        "123456",
      );
      expect(createdWh.slug).toBe("deploy-hook");
      expect(await client.deleteWebhook("wh-2", "123456")).toBe(true);

      const postCalls = calls.filter((c) => c.method !== "GET" && !c.url.endsWith("br-pin/test"));
      for (const c of postCalls) {
        expect(c.headers["X-SapBot-Admin-Pin"]).toBe("123456");
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("computes 7-day mobile routine calendar slots across cron and interval schedules", async () => {
    const { buildRoutineCalendarDays, computeRoutineSlotsForDay, parseCronFieldMatch, toCalendarDayKey } =
      await import("../components/agents/routineCalendarHelpers");

    expect(parseCronFieldMatch("*/15", 30, 0, 59)).toBe(true);
    expect(parseCronFieldMatch("*/15", 17, 0, 59)).toBe(false);
    expect(parseCronFieldMatch("1-5", 3, 0, 6)).toBe(true);
    expect(parseCronFieldMatch("1-5", 0, 0, 6)).toBe(false);
    expect(parseCronFieldMatch("7", 0, 0, 6)).toBe(true);

    // 2026-12-14 is Monday (dow = 1), 2026-12-19 is Saturday (dow = 6)
    const monday = new Date(2026, 11, 14, 10, 0, 0);
    const saturday = new Date(2026, 11, 19, 10, 0, 0);
    const nowMs = new Date(2026, 11, 14, 10, 0, 0).getTime();

    const weekdayCron = makeRoutine({
      id: "r-cron-weekday",
      name: "Weekday Brief",
      cronExpression: "30 8 * * 1-5",
      enabled: true,
    });
    const eveningInterval = makeRoutine({
      id: "r-interval",
      name: "Health Poll",
      cronExpression: null,
      intervalMinutes: 60,
      nextRunAt: new Date(2026, 11, 14, 19, 15, 0).toISOString(),
      enabled: true,
      lastStatus: "error",
      quotaHoldUntil: new Date(nowMs + 3600_000).toISOString(),
    });
    const pausedDaily = makeRoutine({
      id: "r-paused",
      name: "Paused Morning",
      cronExpression: "0 6 * * *",
      enabled: false,
    });

    const monSlots = computeRoutineSlotsForDay([eveningInterval, weekdayCron, pausedDaily], monday, nowMs);
    expect(monSlots.map((s) => `${s.timeLabel}:${s.routine.id}`)).toEqual([
      "06:00:r-paused",
      "08:30:r-cron-weekday",
      "19:15:r-interval",
    ]);
    expect(monSlots[2]?.isInterval).toBe(true);
    expect(monSlots[2]?.isFailed).toBe(true);
    expect(monSlots[2]?.isQuotaHold).toBe(true);

    const satSlots = computeRoutineSlotsForDay([eveningInterval, weekdayCron, pausedDaily], saturday, nowMs);
    expect(satSlots.some((s) => s.routine.id === "r-cron-weekday")).toBe(false);
    expect(satSlots.some((s) => s.routine.id === "r-interval")).toBe(true);

    const weekDays = buildRoutineCalendarDays([weekdayCron, eveningInterval], monday, 7, nowMs);
    expect(weekDays).toHaveLength(7);
    expect(weekDays[0]?.dayKey).toBe(toCalendarDayKey(monday));
    expect(weekDays[0]?.isToday).toBe(true);
    expect(weekDays[5]?.isToday).toBe(false);
  });

  it("keeps EN/ID i18n parity and wires live bridge events + webhook URLs cleanly", async () => {
    const { MOBILE_DICTIONARIES } = await import("../i18n");
    expect(Object.keys(MOBILE_DICTIONARIES.en).sort()).toEqual(Object.keys(MOBILE_DICTIONARIES.id).sort());

    const bridgesSrc = readFileSync(
      path.join(import.meta.dir, "../components/settings/BridgesWebhooksSection.tsx"),
      "utf8",
    );
    expect(bridgesSrc).toContain("bridge.upserted");
    expect(bridgesSrc).toContain("BiometricRemotePinButton");
    expect(bridgesSrc).toContain("/webhooks/");

    const routinesSrc = readFileSync(
      path.join(import.meta.dir, "../components/agents/RoutinesTabView.tsx"),
      "utf8",
    );
    expect(routinesSrc).toContain("buildRoutineCalendarDays");
    expect(routinesSrc).toContain("hubRoutinesViewCalendar");

    const settingsSrc = readFileSync(path.join(import.meta.dir, "../../app/settings.tsx"), "utf8");
    expect(settingsSrc).toContain("BridgesWebhooksSection");
    expect(settingsSrc).toContain("subscribeEvents");
  });
});
