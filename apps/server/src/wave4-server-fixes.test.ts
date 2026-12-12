import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { BrowserContext, Route } from "playwright-core";
import { importServerBackup, pruneOrphanedTempCaptures, resolveServerConfig } from "./bootstrap.js";
import {
  buildPlaywrightLaunchOptions,
  PlaywrightBrowserManager,
  resolveChromiumExecutable,
  resolvePlaywrightHeadlessMode,
} from "./playwright-browser.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave 4 Audit Fixes (Server & VPS)", () => {
  it("resolvePlaywrightHeadlessMode falls back to headless on Linux when SAPBOT_DESKTOP_MODE=0 or DISPLAY is missing", () => {
    assert.equal(
      resolvePlaywrightHeadlessMode({
        platform: "linux",
        env: { SAPBOT_DESKTOP_MODE: "0", SAPBOT_BROWSER_HEADLESS: "false", DISPLAY: ":99" },
      }),
      true,
    );
    assert.equal(
      resolvePlaywrightHeadlessMode({
        platform: "linux",
        env: { SAPBOT_DESKTOP_MODE: "1", SAPBOT_BROWSER_HEADLESS: "false", DISPLAY: "" },
      }),
      true,
    );
    assert.equal(
      resolvePlaywrightHeadlessMode({
        platform: "linux",
        env: { SAPBOT_DESKTOP_MODE: "1", SAPBOT_BROWSER_HEADLESS: "false", DISPLAY: ":99" },
      }),
      false,
    );
    assert.equal(
      resolvePlaywrightHeadlessMode({
        explicitHeadless: false,
        platform: "linux",
        env: { SAPBOT_DESKTOP_MODE: "0", DISPLAY: "" },
      }),
      false,
    );
  });

  it("PlaywrightBrowserManager.close awaits and closes in-flight context launches and tolerates closed route handlers", async () => {
    const dir = makeTempDir("sapbot-pw-close-");
    const launchGate: { resolve?: () => void } = {};
    const launchStarted = new Promise<void>((resolve) => {
      launchGate.resolve = resolve;
    });
    const contextHolder: { resolve?: (ctx: BrowserContext) => void } = {};
    const routeHolder: { handler?: (route: Route) => Promise<void> } = {};
    let closedCount = 0;

    const fakeContext = {
      pages: () => [],
      on: () => {},
      route: async (_pattern: string, handler: (route: Route) => Promise<void>) => {
        routeHolder.handler = handler;
      },
      newPage: async () => ({
        isClosed: () => false,
        url: () => "https://example.com",
        title: async () => "Example",
        on: () => {},
        goto: async () => null,
      }),
      close: async () => {
        closedCount += 1;
      },
    } as unknown as BrowserContext;

    const manager = new PlaywrightBrowserManager({
      dataDir: dir,
      resolveDns: false,
      contextFactory: () => {
        launchGate.resolve?.();
        return new Promise<BrowserContext>((resolve) => {
          contextHolder.resolve = resolve;
        });
      },
    });

    const openPromise = manager.executeAction({
      action: "new_tab",
      url: "about:blank",
    });
    await launchStarted;

    // Route guard tolerates rejected route.continue / route.abort when target is already closed
    const directGuardManager = new PlaywrightBrowserManager({
      dataDir: dir,
      resolveDns: false,
      contextFactory: async () => fakeContext,
    });
    await directGuardManager.executeAction({ action: "snapshot" }).catch(() => {});
    assert.ok(routeHolder.handler);
    await routeHolder.handler?.({
      request: () => ({ url: () => "http://127.0.0.1/blocked" }),
      continue: async () => {
        throw new Error("Target page, context or browser has been closed");
      },
      abort: async () => {
        throw new Error("Target page, context or browser has been closed");
      },
    } as unknown as Route);
    await directGuardManager.close();
    closedCount = 0;

    const closePromise = manager.close();
    // Resolve in-flight context launch AFTER close() was called
    contextHolder.resolve?.(fakeContext);
    await closePromise;
    const openResult = await openPromise;

    assert.equal(openResult.ok, false);
    assert.equal(closedCount, 1, "in-flight launched context must be closed on shutdown");
  });

  it("pruneOrphanedTempCaptures sweeps aged sapbot temp files and importServerBackup cleans probe dir on invalid source", () => {
    const tmpRoot = os.tmpdir();
    const stalePath = path.join(tmpRoot, `sapbot-rd-stale-test-${Date.now()}.jpg`);
    tempDirs.push(stalePath);
    writeFileSync(stalePath, "stale");
    const pastSec = (Date.now() - 10 * 60_000) / 1000;
    utimesSync(stalePath, pastSec, pastSec);

    pruneOrphanedTempCaptures(5 * 60_000);
    assert.equal(existsSync(stalePath), false);

    // Corrupt source DB must clean up its sapbot-probe-* directory in finally
    const srcDir = makeTempDir("sapbot-corrupt-src-");
    const destDir = makeTempDir("sapbot-corrupt-dest-");
    mkdirSync(destDir, { recursive: true });
    const badDbPath = path.join(srcDir, "not-sqlite.db");
    writeFileSync(badDbPath, "this is not valid sqlite data");

    const beforeProbes = new Set(readdirSync(tmpRoot).filter((f) => f.startsWith("sapbot-probe-")));
    assert.throws(() => importServerBackup(badDbPath, resolveServerConfig({ SAPBOT_DATA_DIR: destDir })));
    const afterProbes = readdirSync(tmpRoot).filter((f) => f.startsWith("sapbot-probe-"));
    const newlyLeaked = afterProbes.filter((f) => !beforeProbes.has(f));
    assert.deepEqual(newlyLeaked, []);
  });

  it("prioritizes official google-chrome-stable over chromium and strips automation detection flags", () => {
    assert.equal(
      resolveChromiumExecutable(undefined, {}, (candidate) =>
        ["/usr/bin/google-chrome-stable", "/usr/bin/chromium"].includes(candidate),
      ),
      "/usr/bin/google-chrome-stable",
    );
    assert.equal(
      resolveChromiumExecutable(undefined, {}, (candidate) => candidate === "/usr/bin/chromium"),
      "/usr/bin/chromium",
    );
    assert.equal(
      resolveChromiumExecutable(
        undefined,
        { SAPBOT_CHROMIUM_PATH: "/custom/bin/chrome" },
        (candidate) => candidate === "/custom/bin/chrome" || candidate === "/usr/bin/chromium",
      ),
      "/custom/bin/chrome",
    );

    const launchOpts = buildPlaywrightLaunchOptions({
      headless: false,
      executablePath: "/usr/bin/google-chrome-stable",
      sandboxArgs: ["--disable-dev-shm-usage"],
    });
    assert.deepEqual(launchOpts.ignoreDefaultArgs, ["--enable-automation"]);
    assert.ok(launchOpts.args.includes("--disable-blink-features=AutomationControlled"));
    assert.ok(launchOpts.args.includes("--password-store=basic"));
    assert.ok(launchOpts.args.includes("--disable-dev-shm-usage"));

    const serverDir = path.resolve(import.meta.dirname, "..");
    const compose = readFileSync(path.join(serverDir, "docker-compose.yml"), "utf8");
    const dockerfile = readFileSync(path.join(serverDir, "Dockerfile"), "utf8");
    const bundleDockerfile = readFileSync(path.join(serverDir, "Dockerfile.bundle"), "utf8");
    const wrapper = readFileSync(path.join(serverDir, "desktop", "sapbot-chromium"), "utf8");
    const entrypoint = readFileSync(path.join(serverDir, "desktop", "sapbot-entrypoint.sh"), "utf8");

    assert.ok(dockerfile.includes("google-chrome-stable"));
    assert.ok(bundleDockerfile.includes("google-chrome-stable"));
    assert.ok(!compose.includes("SAPBOT_CHROMIUM_PATH: /usr/bin/chromium"));
    assert.ok(wrapper.includes("/usr/bin/google-chrome-stable"));
    assert.ok(wrapper.includes("--disable-blink-features=AutomationControlled"));
    assert.ok(wrapper.includes("--password-store=basic"));
    assert.ok(entrypoint.includes("config-google-chrome"));
  });
});
