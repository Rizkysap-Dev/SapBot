import { describe, expect, it, mock } from "bun:test";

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

describe("Mobile issue list response schema", () => {
  it("accepts a confirmed empty issue page and rejects malformed HTTP 200 payloads", async () => {
    const origFetch = globalThis.fetch;
    let mode: "ok" | "bad" = "ok";
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (mode === "bad") {
        return new Response(JSON.stringify(url.includes("/api/projects") ? {} : { issues: {} }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/api/projects")) {
        return new Response(JSON.stringify({ projects: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          issues: [],
          total: 0,
          loaded: 0,
          offset: 0,
          limit: 100,
          hasMore: false,
          nextOffset: null,
          nextCursor: null,
          stats: {
            total: 0,
            open: 0,
            done: 0,
            completionPercent: 0,
            byStatus: { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const client = new SapBotMobileClient({
        id: "host-schema",
        name: "Schema Host",
        url: "https://bot.example.com",
        token: "tok-test",
        mode: "vps",
      });
      const page = await client.listIssuesPage({ limit: 100 });
      expect(page.issues).toEqual([]);
      expect(page.total).toBe(0);
      expect(await client.listProjects()).toEqual([]);

      mode = "bad";
      await expect(client.listIssuesPage({ limit: 100 })).rejects.toThrow("Invalid issues response.");
      await expect(client.listIssues({ limit: 100 })).rejects.toThrow("Invalid issues response.");
      await expect(client.listProjects()).rejects.toThrow("Invalid projects response.");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
