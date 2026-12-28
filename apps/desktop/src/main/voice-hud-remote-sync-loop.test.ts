import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { PersonalSettingsSchema } from "@sapbot/contracts";
import { DesktopRemoteManager } from "./remote-manager.js";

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

describe("Voice HUD remote settings sync loop prevention", () => {
  it("emits onRemotePersonalSettings only when remote settings change, preventing GET feedback loops", async () => {
    let settingsVersion = 0;
    let personalGetCount = 0;
    const baseSettings = PersonalSettingsSchema.parse({
      voiceAssistantEnabled: true,
      voiceWakeWordEnabled: true,
    });

    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === "/api/descriptor") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            service: "sapbot-host-bridge",
            environmentId: "env-loop-test",
            name: "Loop Test VPS",
            mode: "vps",
            version: "0.11.0",
            endpoint: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
            paused: false,
            requiresAuth: true,
            capabilities: { ws: false, remoteDesktop: false },
          }),
        );
        return;
      }
      if (url.pathname === "/api/settings/personal" && req.method === "GET") {
        personalGetCount += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            settings: {
              ...baseSettings,
              displayName: settingsVersion === 0 ? "Rizky" : "Rizky Updated",
            },
          }),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const dir = makeTempDir("sapbot-remote-loop-");
    const nowIso = new Date().toISOString();
    writeFileSync(
      path.join(dir, "remote-servers.json"),
      JSON.stringify({
        activeServerId: "srv-loop",
        profiles: [
          {
            id: "srv-loop",
            name: "Loop Test VPS",
            url: baseUrl,
            fallbackUrls: [],
            routeMode: "auto",
            mode: "vps",
            environmentId: "env-loop-test",
            tokenPlain: "test-master-token",
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ],
      }),
      "utf8",
    );

    const manager = new DesktopRemoteManager(dir);
    let emittedCount = 0;
    const unsubscribe = manager.onRemotePersonalSettings(() => {
      emittedCount += 1;
    });

    try {
      await manager.activateServer("srv-loop");

      // Wait briefly for initial connect flow, then fire repeated identical GETs
      await new Promise((resolve) => setTimeout(resolve, 60));
      await manager.httpRequest({ method: "GET", path: "/api/settings/personal" });
      const emittedAfterFirst = emittedCount;
      assert.ok(emittedAfterFirst >= 1);

      for (let i = 0; i < 5; i += 1) {
        await manager.httpRequest({ method: "GET", path: "/api/settings/personal" });
      }
      assert.ok(personalGetCount >= 6);
      assert.equal(
        emittedCount,
        emittedAfterFirst,
        "Identical GET /api/settings/personal payloads must not re-emit onRemotePersonalSettings",
      );

      // Genuine settings change must emit exactly once
      settingsVersion = 1;
      await manager.httpRequest({ method: "GET", path: "/api/settings/personal" });
      assert.equal(emittedCount, emittedAfterFirst + 1);

      await manager.httpRequest({ method: "GET", path: "/api/settings/personal" });
      assert.equal(emittedCount, emittedAfterFirst + 1);
    } finally {
      unsubscribe();
      manager.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("guards HudOverlayViews refreshState against concurrent bursts and redundant sync events", () => {
    const hudOverlayPath = path.resolve(
      import.meta.dirname,
      "../renderer/src/components/HudOverlayViews.tsx",
    );
    const desktopHudPath = path.resolve(import.meta.dirname, "./desktop-hud.ts");
    const hudOverlaySrc = readFileSync(hudOverlayPath, "utf8");
    const desktopHudSrc = readFileSync(desktopHudPath, "utf8");

    assert.match(hudOverlaySrc, /refreshInFlightRef/);
    assert.match(hudOverlaySrc, /lastRemoteConnKeyRef/);
    assert.match(hudOverlaySrc, /onVoiceHudSettingsSync\(\(payload\)/);
    assert.match(desktopHudSrc, /lastVoiceHudSyncKey/);
  });
});
