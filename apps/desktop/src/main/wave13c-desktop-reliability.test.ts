import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createRemoteBridgeDesktopApi,
  extractSyncedRemotePersonalSettings,
} from "../shared/remote-bridge-desktop-api.js";
import { BiometricAdminPinStore } from "./biometric-admin-pin.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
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

describe("Wave 13C — Desktop Reliability, Remote VPS Sync & macOS Security", () => {
  it("13C-3: resets macOS password lockout failure counter after cooldown expires and avoids dscl argv password", async () => {
    const dir = makeTempDir("sapbot-w13c-pin-");
    let fakeNow = 1_000_000;
    let allowPassword = false;
    const store = new BiometricAdminPinStore(path.join(dir, "pins.json"), {
      platform: "darwin",
      username: "tester",
      isSafeStorageAvailable: () => false,
      encryptString: (s) => Buffer.from(s, "utf8"),
      decryptString: (b) => b.toString("utf8"),
      canPromptTouchID: () => false,
      promptTouchID: async () => {},
      verifyMacPassword: async () => allowPassword,
      allowPlaintextFallback: true,
      now: () => fakeNow,
    });

    store.savePin("local", "2468");

    // 5 failures trigger 60s lockout
    for (let i = 0; i < 4; i += 1) {
      const r = await store.unlockPin({ targetId: "local", method: "mac-password", macPassword: "bad" });
      assert.equal(r.ok, false);
      assert.equal(r.errorCode, "mac_password_wrong");
    }
    const locked = await store.unlockPin({ targetId: "local", method: "mac-password", macPassword: "bad" });
    assert.equal(locked.ok, false);
    assert.equal(locked.errorCode, "rate_limited");

    // Advance past 60s cooldown -> failure counter MUST reset so a single typo does NOT re-lock immediately!
    fakeNow += 61_000;
    const afterCooldownTypo = await store.unlockPin({
      targetId: "local",
      method: "mac-password",
      macPassword: "bad",
    });
    assert.equal(afterCooldownTypo.ok, false);
    assert.equal(
      afterCooldownTypo.errorCode,
      "mac_password_wrong",
      "Cooldown expiration must reset failure count instead of re-locking on first attempt",
    );

    allowPassword = true;
    const okRes = await store.unlockPin({ targetId: "local", method: "mac-password", macPassword: "good" });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.pin, "2468");

    // Verify source never passes password in argv to /usr/bin/dscl
    const src = readFileSync(path.join(REPO_ROOT, "apps/desktop/src/main/biometric-admin-pin.ts"), "utf8");
    assert.ok(!src.includes('"/usr/bin/dscl"'), "Must not pass password via dscl argv");
    assert.ok(src.includes("OpenDirectory"), "Should authenticate via macOS OpenDirectory stdin pipe");
  });

  it("13C-4 & 13C-6 & 13C-10: voiceStopSpeaking stops active Audio playback, listMessages forwards ?limit=, and appearanceMode/transparentWindow sync locally", async () => {
    const requestedPaths: string[] = [];
    let pausedCount = 0;
    let audioEnded = false;

    const origAudio = (globalThis as Record<string, unknown>).Audio;
    class FakeAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      currentTime = 0;
      async play() {
        // Stay playing until paused externally
      }
      pause() {
        pausedCount += 1;
        audioEnded = true;
      }
    }
    (globalThis as Record<string, unknown>).Audio = FakeAudio;

    try {
      const api = createRemoteBridgeDesktopApi({
        getAppInfo: async () => ({
          name: "SapBot",
          version: "0.7.0",
          platform: "darwin",
          hostName: "test-mac",
          workspaceRoot: "/tmp",
          dbPath: "/tmp/sapbot.db",
          isRemote: true,
        }),
        getConnectionState: async () => ({
          activeProfile: null,
          activeUrl: "https://vps.example.com",
          descriptor: null,
        }),
        request: async <T>(method: string, reqPath: string): Promise<T> => {
          requestedPaths.push(`${method} ${reqPath}`);
          if (reqPath.startsWith("/api/threads/t1/messages")) {
            return { messages: [] } as T;
          }
          if (reqPath === "/api/settings/personal") {
            return { settings: { speechModel: "elevenlabs-flash-v2.5" } } as T;
          }
          if (reqPath === "/api/voice/synthesize") {
            return {
              ok: true,
              engine: "elevenlabs-flash-v2.5",
              audioBase64: "AAAA",
              mimeType: "audio/mpeg",
              detectedLanguage: "en",
              voice: "Rachel",
              error: null,
            } as T;
          }
          return { ok: true } as T;
        },
        uploadLocalAttachments: async () => [],
        exportBundleFile: async () => ({ ok: false, filePath: null }),
        importBundleFile: async () => null,
        onStreamEvent: () => () => {},
        onConnectionState: () => () => {},
      });

      // 13C-6: listMessages forwards ?limit= query parameter
      await api.listMessages("t1", 50);
      assert.ok(
        requestedPaths.includes("GET /api/threads/t1/messages?limit=50"),
        `Expected ?limit=50 query string, got: ${JSON.stringify(requestedPaths)}`,
      );

      // 13C-4: voiceSpeak plays FakeAudio and voiceStopSpeaking stops it immediately
      const speakPromise = api.voiceSpeak("Hello VPS voice");
      await new Promise((r) => setTimeout(r, 20));
      await api.voiceStopSpeaking();
      const speakRes = await speakPromise;
      assert.equal(speakRes.ok, true);
      assert.equal(pausedCount, 1);
      assert.equal(audioEnded, true);

      // 13C-10: appearanceMode and transparentWindow included in extractSyncedRemotePersonalSettings
      const synced = extractSyncedRemotePersonalSettings({
        appearanceMode: "light",
        transparentWindow: true,
        language: "en",
      });
      assert.equal(synced.appearanceMode, "light");
      assert.equal(synced.transparentWindow, true);
    } finally {
      if (origAudio === undefined) {
        delete (globalThis as Record<string, unknown>).Audio;
      } else {
        (globalThis as Record<string, unknown>).Audio = origAudio;
      }
    }
  });

  it("13C-1, 13C-2, 13C-5, 13C-7, 13C-8, 13C-9, 13C-10: verifies structural fixes across desktop main & renderer", () => {
    const streamHookSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/hooks/useWorkspaceStream.ts"),
      "utf8",
    );
    assert.ok(streamHookSrc.includes("messagesRef?: MutableRefObject<Message[]>"));
    assert.ok(!streamHookSrc.includes("let staleDetected = false;"));
    assert.ok(!streamHookSrc.includes("let needsStaleReconcile = false;"));

    const hudSrc = readFileSync(path.join(REPO_ROOT, "apps/desktop/src/main/desktop-hud.ts"), "utf8");
    assert.ok(hudSrc.includes("pendingCuaHighlightChannel"));
    assert.ok(hudSrc.includes("this.#flashCuaOverlay(event.x, event.y, event, true)"));
    assert.ok(hudSrc.includes("updateRemotePersonalSettings"));

    const pipSrc = readFileSync(path.join(REPO_ROOT, "apps/desktop/src/main/embedded-browser.ts"), "utf8");
    assert.ok(pipSrc.includes('pipWin.on("close"'));
    assert.ok(pipSrc.includes("!tab || tab.view.webContents.isDestroyed()"));

    const rdSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/RemoteDesktopViewer.tsx"),
      "utf8",
    );
    assert.ok(rdSrc.includes('window.addEventListener("mouseup", onWindowMouseUp)'));
    assert.ok(rdSrc.includes("fullscreen, hasMedia"));

    const pillSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/SpotlightAndPillViews.tsx"),
      "utf8",
    );
    assert.ok(pillSrc.includes("statusPillSetMeetingRecording"));
    assert.ok(pillSrc.includes("!document.hidden"));

    const inspectorSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/RightInspector.tsx"),
      "utf8",
    );
    assert.ok(!inspectorSrc.includes('isRemote || platform === "linux"'));
    assert.ok(inspectorSrc.includes("transferTargetAgentId === agent.id"));
  });
});
