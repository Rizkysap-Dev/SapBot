import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { BrowserContext } from "playwright-core";
import { PlaywrightBrowserManager } from "./playwright-browser.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function createFakeManager(dir: string) {
  let pageCounter = 0;
  const makeFakePage = () => {
    pageCounter += 1;
    let currentUrl = `https://example.com/tab-${pageCounter}`;
    let closed = false;
    return {
      isClosed: () => closed,
      url: () => currentUrl,
      title: async () => `Page ${pageCounter}`,
      goto: async (u: string) => {
        currentUrl = u;
        return null;
      },
      bringToFront: async () => {},
      on: () => {},
      addInitScript: async () => {},
      evaluate: async () => ({ elements: [], textExcerpt: `content-${pageCounter}` }),
      close: async () => {
        closed = true;
      },
    };
  };

  return new PlaywrightBrowserManager({
    dataDir: dir,
    resolveDns: false,
    contextFactory: async () =>
      ({
        pages: () => [],
        route: async () => {},
        newPage: async () => makeFakePage(),
        close: async () => {},
      }) as unknown as BrowserContext,
  });
}

describe("Wave 13A — Playwright closeAllSessions, profile isolation, and takeover guard", () => {
  it("13A-1: action 'close' resets sessions cleanly without bricking future 'open' calls", async () => {
    const dir = makeTempDir("sapbot-wave13a-pw-close-");
    const manager = createFakeManager(dir);
    try {
      const opened = await manager.executeAction({ action: "open", url: "https://example.com/one" });
      assert.equal(opened.ok, true);
      assert.equal((opened.tabs as unknown[]).length, 1);

      // User / agent triggers action: "close"
      const closed = await manager.executeAction({ action: "close" });
      assert.equal(closed.ok, true);
      assert.equal((closed.tabs as unknown[]).length, 0);

      // Subsequent open MUST still succeed (not bricked by #closed = true)
      const reopened = await manager.executeAction({ action: "open", url: "https://example.com/two" });
      assert.equal(reopened.ok, true);
      assert.equal(reopened.url, "https://example.com/two");
      assert.equal((reopened.tabs as unknown[]).length, 1);
    } finally {
      await manager.close();
    }

    // After explicit shutdown close(), new launches must fail
    const afterShutdown = await manager.executeAction({ action: "open", url: "https://example.com/three" });
    assert.equal(afterShutdown.ok, false);
    assert.match(String(afterShutdown.error ?? ""), /closed/i);
  });

  it("13A-4: enforces profileId isolation across tabs, filters tabs snapshot, and blocks agent 'open' on takeover", async () => {
    const dir = makeTempDir("sapbot-wave13a-pw-iso-");
    const manager = createFakeManager(dir);
    try {
      const tabA = await manager.executeAction(
        { action: "open", url: "https://finance.example.com", profileId: "finance" },
        "agent-finance",
      );
      assert.equal(tabA.ok, true);
      const tabAId = String(tabA.activeTabId);

      const tabB = await manager.executeAction(
        { action: "open", url: "https://sales.example.com", profileId: "sales" },
        "agent-sales",
      );
      assert.equal(tabB.ok, true);
      const tabBId = String(tabB.activeTabId);

      // Scoped sales agent must only see sales tabs in its snapshot
      const salesTabs = tabB.tabs as Array<{ tabId: string; profileId: string }>;
      assert.equal(salesTabs.length, 1);
      assert.equal(salesTabs[0]?.profileId, "sales");

      // Scoped sales agent CANNOT read/select/close finance tab by tabId
      const crossSnapshot = await manager.executeAction(
        { action: "snapshot", tabId: tabAId, profileId: "sales" },
        "agent-sales",
      );
      assert.equal(crossSnapshot.ok, false);
      assert.match(String(crossSnapshot.error ?? ""), /Access denied/i);

      const crossSelect = await manager.executeAction(
        { action: "select_tab", tabId: tabAId, profileId: "sales" },
        "agent-sales",
      );
      assert.equal(crossSelect.ok, false);
      assert.match(String(crossSelect.error ?? ""), /Access denied/i);

      const crossCloseTab = await manager.executeAction(
        { action: "close_tab", tabId: tabAId, profileId: "sales" },
        "agent-sales",
      );
      assert.equal(crossCloseTab.ok, false);
      assert.match(String(crossCloseTab.error ?? ""), /Access denied/i);

      // Scoped sales agent calling action "close" only closes sales profile, NOT finance!
      const closeSales = await manager.executeAction({ action: "close", profileId: "sales" }, "agent-sales");
      assert.equal(closeSales.ok, true);
      const fullState = await manager.getState();
      assert.equal(
        fullState.tabs.some((t) => t.tabId === tabAId),
        true,
      );
      assert.equal(
        fullState.tabs.some((t) => t.tabId === tabBId),
        false,
      );

      // Autonomous/Turbo agent (passing no profileId when addressing tabId) CAN still access finance tab freely
      const turboAccess = await manager.executeAction({ action: "snapshot", tabId: tabAId }, "agent-turbo");
      assert.equal(turboAccess.ok, true);

      // Human enables takeover on finance tab -> AI agent action "open" without tabId MUST be blocked
      await manager.setTakeover(true, tabAId);
      const blockedOpen = await manager.executeAction(
        { action: "open", url: "https://example.org", profileId: "sales" },
        "agent-sales",
      );
      assert.equal(blockedOpen.ok, false);
      assert.match(String(blockedOpen.error ?? ""), /takeover/i);

      // Human owner (no agentId) can still open a fresh tab freely
      const ownerOpen = await manager.executeAction({ action: "open", url: "https://example.org" });
      assert.equal(ownerOpen.ok, true);
    } finally {
      await manager.close();
    }
  });
});
