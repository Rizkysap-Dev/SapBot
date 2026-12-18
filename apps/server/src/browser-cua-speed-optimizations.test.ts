import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ComputerUseController, clearPublicHostDnsCache, resolveAndValidatePublicHost } from "@sapbot/core";
import type { BrowserContext, Page } from "playwright-core";
import { PlaywrightBrowserManager } from "./playwright-browser.js";

const SAMPLE_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x05, 0x00, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01,
  0x03, 0x11, 0x01, 0xff, 0xd9,
]);

function createFakePlaywrightContext(options?: {
  onRoute?: (url: string) => void;
  onScreenshot?: (opts?: Record<string, unknown>) => Buffer;
}) {
  let routeHandler:
    | ((route: {
        request: () => { url: () => string };
        continue: () => Promise<void>;
        abort: (reason?: string) => Promise<void>;
      }) => Promise<void>)
    | null = null;
  let currentUrl = "about:blank";
  let closed = false;
  const screenshotCalls: Array<Record<string, unknown> | undefined> = [];

  const page = {
    url: () => currentUrl,
    title: async () => "Test Page",
    isClosed: () => closed,
    close: async () => {
      closed = true;
    },
    goto: async (url: string) => {
      currentUrl = url;
      return null;
    },
    evaluate: async (script: string) => {
      if (script.includes("elements") && script.includes("bodyText")) {
        return { title: "Test Page", bodyText: "Hello Batch", elements: [] };
      }
      if (script.includes('querySelector("#missing")')) {
        return false;
      }
      return true;
    },
    screenshot: async (opts?: Record<string, unknown>) => {
      screenshotCalls.push(opts);
      if (options?.onScreenshot) return options.onScreenshot(opts);
      return SAMPLE_JPEG;
    },
    goBack: async () => null,
    goForward: async () => null,
    reload: async () => null,
    on: () => {},
    off: () => {},
  } as unknown as Page;

  const ctx = {
    pages: () => (closed ? [] : [page]),
    newPage: async () => {
      closed = false;
      return page;
    },
    route: async (
      _pattern: string,
      handler: (route: {
        request: () => { url: () => string };
        continue: () => Promise<void>;
        abort: (reason?: string) => Promise<void>;
      }) => Promise<void>,
    ) => {
      routeHandler = handler;
    },
    close: async () => {
      closed = true;
    },
    on: () => {},
    browser: () => ({ isConnected: () => !closed }),
  } as unknown as BrowserContext;

  const dispatchRoute = async (url: string): Promise<"continued" | "aborted"> => {
    assert.ok(routeHandler, "request guard route handler must be registered");
    options?.onRoute?.(url);
    let outcome: "continued" | "aborted" = "aborted";
    await routeHandler({
      request: () => ({ url: () => url }),
      continue: async () => {
        outcome = "continued";
      },
      abort: async () => {
        outcome = "aborted";
      },
    });
    return outcome;
  };

  return { ctx, page, screenshotCalls, dispatchRoute };
}

describe("Browser & Laptop/VPS Speed Optimizations", () => {
  it("1. caches validated public hosts in DNS guard while still blocking private/loopback hosts immediately", async () => {
    clearPublicHostDnsCache();
    await assert.rejects(() => resolveAndValidatePublicHost("127.0.0.1"), /private\/local/i);
    await assert.rejects(() => resolveAndValidatePublicHost("169.254.169.254"), /private\/local/i);

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-speed-guard-"));
    try {
      const fake = createFakePlaywrightContext();
      const manager = new PlaywrightBrowserManager({
        dataDir: tmpDir,
        resolveDns: false,
        contextFactory: async () => fake.ctx,
      });

      const warmed = await manager.warmUp("default");
      assert.equal(warmed, true);

      // Repeated sub-resource requests for the same public host fast-path cleanly
      assert.equal(await fake.dispatchRoute("https://example.com/app.js"), "continued");
      assert.equal(await fake.dispatchRoute("https://example.com/style.css"), "continued");
      assert.equal(await fake.dispatchRoute("https://example.com/img.webp"), "continued");

      // Private / metadata / loopback URLs are ALWAYS aborted even after warm cache
      assert.equal(await fake.dispatchRoute("http://127.0.0.1:4820/api/settings"), "aborted");
      assert.equal(await fake.dispatchRoute("http://169.254.169.254/latest/meta-data/"), "aborted");
      assert.equal(await fake.dispatchRoute("http://localhost:3000/"), "aborted");

      await manager.close();
      assert.equal(await manager.warmUp("default"), false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("2. compresses browser screenshots to JPEG by default (with PNG opt-in) and runs multi-step browser batch", async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-speed-batch-"));
    try {
      const fake = createFakePlaywrightContext();
      const manager = new PlaywrightBrowserManager({
        dataDir: tmpDir,
        resolveDns: false,
        contextFactory: async () => fake.ctx,
      });

      await manager.executeAction({ action: "open", url: "https://example.com" });

      const shotJpeg = await manager.executeAction({ action: "screenshot" });
      assert.equal(shotJpeg.ok, true);
      assert.equal(shotJpeg.format, "jpeg");
      assert.ok(String(shotJpeg.dataUrl).startsWith("data:image/jpeg;base64,"));
      assert.equal(fake.screenshotCalls[0]?.type, "jpeg");
      assert.equal(fake.screenshotCalls[0]?.quality, 78);

      const shotPng = await manager.executeAction({ action: "screenshot", format: "png" });
      assert.equal(shotPng.ok, true);
      assert.equal(fake.screenshotCalls[1]?.type, "png");

      const batchOk = await manager.executeAction({
        action: "batch",
        steps: [
          { action: "click", selector: "#search" },
          { action: "type", selector: "#search", text: "sapbot" },
          { action: "wait", waitMs: 50 },
          { action: "snapshot" },
          { action: "screenshot", quality: 72 },
        ],
      });
      assert.equal(batchOk.ok, true);
      assert.equal(batchOk.completedSteps, 5);
      assert.equal(batchOk.totalSteps, 5);
      assert.ok(String(batchOk.dataUrl).startsWith("data:image/jpeg;base64,"));
      assert.ok(batchOk.lastSnapshot);

      const batchFail = await manager.executeAction({
        action: "batch",
        steps: [
          { action: "click", selector: "#ok" },
          { action: "click", selector: "#missing" },
          { action: "snapshot" },
        ],
      });
      assert.equal(batchFail.ok, false);
      assert.equal(batchFail.completedSteps, 1);
      assert.equal(batchFail.totalSteps, 3);

      await manager.close();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("3. uses persistent MacOsJxaInputWorker for fast macOS clicks, compresses macOS screenshots, and supports CUA batch", async () => {
    let pipeSpawns = 0;
    const pipeWrites: string[] = [];
    const execCalls: Array<{ file: string; args: readonly string[] }> = [];

    const createFakeMacPipe = () => {
      pipeSpawns += 1;
      const emitter = new EventEmitter();
      const stdout = new EventEmitter();
      let killed = false;
      const proc = Object.assign(emitter, {
        stdin: {
          write: (chunk: string) => {
            pipeWrites.push(chunk);
            const trimmed = chunk.trim();
            if (trimmed !== "QUIT") {
              const parsed = JSON.parse(trimmed) as { id: number };
              queueMicrotask(() => stdout.emit("data", `OK:${parsed.id}\n`));
            }
            return true;
          },
          end: () => {},
        },
        stdout: stdout as unknown as NodeJS.ReadableStream,
        stderr: null,
        get killed() {
          return killed;
        },
        kill: () => {
          killed = true;
          return true;
        },
      });
      return proc;
    };

    const cu = new ComputerUseController(
      true,
      "darwin",
      async (file, args) => {
        execCalls.push({ file, args });
        if (file === "/usr/sbin/screencapture") {
          const outPath = args[args.length - 1];
          if (outPath) writeFileSync(outPath, SAMPLE_JPEG);
        }
        return { stdout: "", stderr: "" };
      },
      undefined,
      createFakeMacPipe,
    );

    const batchRes = await cu.execute({
      action: "batch",
      steps: [
        { action: "click", x: 120, y: 240 },
        { action: "scroll", x: 120, y: 240, deltaY: -80 },
        { action: "wait", waitMs: 20 },
        { action: "screenshot", quality: 75, maxWidth: 1280 },
      ],
    });

    assert.equal(batchRes.ok, true);
    assert.ok(batchRes.screenshotDataUrl?.startsWith("data:image/jpeg;base64,"));
    // Both mouse events reused a SINGLE persistent JXA worker process with zero osascript spawns
    assert.equal(pipeSpawns, 1);
    assert.equal(pipeWrites.length, 2);
    assert.ok(pipeWrites[0]?.includes('"kind":"click"'));
    assert.ok(pipeWrites[1]?.includes('"kind":"scroll"'));
    assert.equal(
      execCalls.some((c) => c.file === "/usr/bin/osascript"),
      false,
    );
    // macOS screenshot used JPEG + sips downscale
    assert.ok(execCalls.some((c) => c.file === "/usr/sbin/screencapture" && c.args.includes("jpg")));
    assert.ok(execCalls.some((c) => c.file === "/usr/bin/sips" && c.args.includes("1280")));

    cu.dispose();
    assert.ok(pipeWrites.some((w) => w.trim() === "QUIT"));
  });
});
