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

describe("Wave 12C — Playwright Per-Profile Action Lock & Tab Isolation", () => {
  it("serializes same-profile Playwright actions without deadlocking run_script and reuses existing profile tabs", async () => {
    const dir = makeTempDir("sapbot-pw-wave12c-");
    let createdPages = 0;
    const timeline: string[] = [];
    let inflightDefault = 0;
    let maxInflightDefault = 0;

    const makeFakeContext = (profileId: string): BrowserContext => {
      const makePage = () => {
        createdPages += 1;
        const pageNum = createdPages;
        let currentUrl = `https://example.com/${profileId}/page-${pageNum}`;
        return {
          isClosed: () => false,
          url: () => currentUrl,
          title: async () => `${profileId}-${pageNum}`,
          goto: async (u: string) => {
            if (profileId === "default") {
              inflightDefault += 1;
              maxInflightDefault = Math.max(maxInflightDefault, inflightDefault);
            }
            timeline.push(`goto-start:${profileId}:${u}`);
            await new Promise((r) => setTimeout(r, 25));
            currentUrl = u;
            timeline.push(`goto-end:${profileId}:${u}`);
            if (profileId === "default") {
              inflightDefault -= 1;
            }
            return null;
          },
          bringToFront: async () => {},
          on: () => {},
          addInitScript: async () => {},
          evaluate: async () => ({ elements: [], textExcerpt: currentUrl }),
          close: async () => {},
        };
      };
      return {
        pages: () => [],
        route: async () => {},
        newPage: async () => makePage(),
        close: async () => {},
      } as unknown as BrowserContext;
    };

    const manager = new PlaywrightBrowserManager({
      dataDir: dir,
      resolveDns: false,
      contextFactory: async (profileId) => makeFakeContext(profileId),
    });

    try {
      // Open two distinct profile tabs first
      await manager.executeAction({ action: "open", url: "https://example.com/a", profileId: "default" });
      await manager.executeAction({ action: "open", url: "https://example.com/b", profileId: "profile-b" });
      assert.equal(createdPages, 2);

      // Re-targeting "default" after "profile-b" became active must reuse default's open tab (no extra page)
      const reused = await manager.executeAction({ action: "snapshot", profileId: "default" });
      assert.equal(reused.ok, true);
      assert.equal(createdPages, 2);

      // Concurrent actions on "default" serialize while "profile-b" runs independently, and run_script does not deadlock
      const [r1, r2, r3] = await Promise.all([
        manager.executeAction({ action: "navigate", url: "https://example.com/nav-1", profileId: "default" }),
        manager.executeAction({
          action: "run_script",
          profileId: "default",
          script: `await waitFor(5); return await extractText();`,
        }),
        manager.executeAction({
          action: "navigate",
          url: "https://example.com/nav-b",
          profileId: "profile-b",
        }),
      ]);

      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);
      assert.equal(r3.ok, true);
      assert.equal(maxInflightDefault, 1);
    } finally {
      await manager.close();
    }
  });
});
