import { describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { filterSettingsCategories } from "../components/settings/settingsCategories";

mock.module("react-native", () => ({
  Platform: { OS: "ios" },
  Alert: { alert: () => {} },
  useColorScheme: () => "dark",
}));
mock.module("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));

const { SapBotMobileClient } = await import("../client");

describe("Mobile capability readiness diagnostics client and settings card", () => {
  it("fetches /api/readiness and /api/readiness?refresh=1 via SapBotMobileClient", async () => {
    const origFetch = globalThis.fetch;
    const seenUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      seenUrls.push(url);
      return new Response(
        JSON.stringify({
          readiness: {
            generatedAt: "2026-12-29T00:00:00.000Z",
            hostMode: "vps",
            macNodeConnected: false,
            macNodeMode: null,
            counts: { ready: 1, needsConfig: 0, unverified: 0, total: 1 },
            hostCapabilities: [
              {
                id: "web_search",
                label: "Web Search",
                category: "web_search",
                status: "ready",
                configured: true,
                checkedAt: "2026-12-29T00:00:00.000Z",
                detail: "Auto mode configured (tavily).",
              },
            ],
            agents: [],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const client = new SapBotMobileClient({
        id: "host-vps",
        name: "VPS",
        url: "https://bot.example.com",
        token: "tok-test",
        mode: "vps",
      });
      const cached = await client.getReadinessDiagnostics(false);
      expect(cached.hostMode).toBe("vps");
      expect(cached.counts.ready).toBe(1);
      expect(cached.hostCapabilities?.[0]?.id).toBe("web_search");

      await client.getReadinessDiagnostics(true);
      expect(seenUrls[0]?.endsWith("/api/readiness")).toBe(true);
      expect(seenUrls[1]?.endsWith("/api/readiness?refresh=1")).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("discovers readiness in Mobile Settings search and isolates ReadinessDiagnosticsCard across host switches", () => {
    const enMatches = filterSettingsCategories("readiness");
    expect(enMatches.some((m) => m.category.id === "meetings_audit")).toBe(true);

    const idMatches = filterSettingsCategories("kesiapan");
    expect(idMatches.some((m) => m.category.id === "meetings_audit")).toBe(true);

    const cardSource = readFileSync(
      path.resolve(import.meta.dirname, "../components/settings/ReadinessDiagnosticsCard.tsx"),
      "utf8",
    );
    expect(cardSource).toMatch(/useLayoutEffect\(/);
    expect(cardSource).toMatch(/hostSessionRef\.current/);
    expect(cardSource).toMatch(/client\.getReadinessDiagnostics/);
    expect(cardSource).toContain("Ready to use now");
    expect(cardSource).toContain("Tool readiness");
  });
});
