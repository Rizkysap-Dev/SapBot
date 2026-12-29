import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { filterDesktopSettingsSearch, type SettingsSearchRow } from "../shared/settings-search.js";

async function loadDesktopSearchIndex(): Promise<readonly SettingsSearchRow[]> {
  const navPath = path.resolve(import.meta.dirname, "../renderer/src/components/settings/settings-nav.ts");
  const mod = (await import(pathToFileURL(navPath).href)) as {
    SEARCH_INDEX: readonly SettingsSearchRow[];
  };
  return mod.SEARCH_INDEX;
}

describe("SB-036: Desktop Settings order-independent token search & EN/ID visible-panel coverage", () => {
  it("matches all 22 audit queries across English, Indonesian, and reordered multi-token queries", async () => {
    const searchIndex = await loadDesktopSearchIndex();
    const expectations: ReadonlyArray<{ query: string; expectedTab: string }> = [
      { query: "readiness", expectedTab: "providers" },
      { query: "kesiapan", expectedTab: "providers" },
      { query: "duckduckgo", expectedTab: "browser-profiles" },
      { query: "fallback", expectedTab: "browser-profiles" },
      { query: "web search", expectedTab: "browser-profiles" },
      { query: "search web", expectedTab: "browser-profiles" },
      { query: "pencarian web", expectedTab: "browser-profiles" },
      { query: "web pencarian", expectedTab: "browser-profiles" },
      { query: "openai", expectedTab: "providers" },
      { query: "model openai", expectedTab: "providers" },
      { query: "backup", expectedTab: "transfer" },
      { query: "cadangan", expectedTab: "transfer" },
      { query: "agent", expectedTab: "agents" },
      { query: "agen", expectedTab: "agents" },
      { query: "mcp", expectedTab: "mcp" },
      { query: "api key", expectedTab: "providers" },
      { query: "kunci api", expectedTab: "providers" },
      { query: "routine", expectedTab: "routines" },
      { query: "rutinitas", expectedTab: "routines" },
      { query: "kanban", expectedTab: "agents" },
      { query: "telegram", expectedTab: "routines" },
      { query: "google drive", expectedTab: "connectors" },
    ];

    for (const { query, expectedTab } of expectations) {
      const hits = filterDesktopSettingsSearch(query, searchIndex);
      assert.ok(hits.length > 0, `Expected Desktop settings search hits for "${query}"`);
      assert.ok(
        hits.some((r) => r.tab === expectedTab),
        `Expected tab "${expectedTab}" for query "${query}", got ${hits.map((h) => h.tab).join(", ")}`,
      );
    }
  });

  it("returns empty results for blank and negative-control queries without false positives", async () => {
    const searchIndex = await loadDesktopSearchIndex();
    assert.equal(filterDesktopSettingsSearch("", searchIndex).length, 0);
    assert.equal(filterDesktopSettingsSearch("   ", searchIndex).length, 0);
    assert.equal(filterDesktopSettingsSearch("xyznonexistent", searchIndex).length, 0);
    assert.equal(filterDesktopSettingsSearch("openai kanban nonexistent", searchIndex).length, 0);
    assert.ok(searchIndex.length > 15);
  });
});
