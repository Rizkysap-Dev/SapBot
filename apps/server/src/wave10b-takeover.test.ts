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

describe("Wave 10B — Playwright human takeover blocks select_tab and new_tab for AI agents", () => {
  it("blocks select_tab and new_tab when takeoverActive is locked on an open tab", async () => {
    const dir = makeTempDir("sapbot-pw-takeover-");
    let pageCounter = 0;
    const makeFakePage = () => {
      pageCounter += 1;
      let currentUrl = `https://example.com/tab-${pageCounter}`;
      return {
        isClosed: () => false,
        url: () => currentUrl,
        title: async () => `Page ${pageCounter}`,
        goto: async (u: string) => {
          currentUrl = u;
          return null;
        },
        bringToFront: async () => {},
        on: () => {},
        addInitScript: async () => {},
        evaluate: async () => ({ elements: [], textExcerpt: "" }),
        close: async () => {},
      };
    };

    const fakeContext = {
      pages: () => [],
      route: async () => {},
      newPage: async () => makeFakePage(),
      close: async () => {},
    } as unknown as BrowserContext;

    const manager = new PlaywrightBrowserManager({
      dataDir: dir,
      resolveDns: false,
      contextFactory: async () => fakeContext,
    });

    try {
      const first = await manager.executeAction({ action: "open", url: "https://example.com" });
      const firstTabId = String(first.activeTabId);
      const second = await manager.executeAction({ action: "new_tab", url: "https://example.org" });
      const secondTabId = String(second.activeTabId);
      assert.notEqual(firstTabId, secondTabId);

      // Human enables takeover lock on active tab
      const lockRes = await manager.setTakeover(true, secondTabId);
      assert.equal(lockRes.tabs.find((t) => t.tabId === secondTabId)?.takeoverActive, true);

      // AI agent (agentId passed) must be blocked from switching tabs or opening a new tab
      const blockedSelect = await manager.executeAction(
        { action: "select_tab", tabId: firstTabId },
        "agent-1",
      );
      assert.equal(blockedSelect.ok, false);
      assert.match(String(blockedSelect.error ?? ""), /takeover/i);

      const blockedNew = await manager.executeAction(
        { action: "new_tab", url: "https://example.net" },
        "agent-1",
      );
      assert.equal(blockedNew.ok, false);
      assert.match(String(blockedNew.error ?? ""), /takeover/i);

      // Desktop human owner (no agentId) can still switch tabs freely
      const ownerSelect = await manager.executeAction({ action: "select_tab", tabId: firstTabId });
      assert.equal(ownerSelect.ok, true);
    } finally {
      await manager.close();
    }
  });
});
