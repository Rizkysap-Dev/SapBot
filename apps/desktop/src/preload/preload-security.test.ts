import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { IPC_CHANNELS } from "@sapbot/contracts";
import { assertAuthorizedIpcSender, isAuthorizedIpcSender } from "../main/path-guards.js";
import { DESKTOP_AUTH_IPC_CHANNELS } from "../shared/desktop-api.js";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = path.resolve(CURRENT_DIR, "../..");
const PRELOAD_SRC_PATH = path.join(DESKTOP_ROOT, "src/preload/index.ts");
const IPC_MAIN_SRC_PATH = path.join(DESKTOP_ROOT, "src/main/ipc.ts");
const PRELOAD_BUNDLE_PATH = path.join(DESKTOP_ROOT, "out/preload/index.cjs");
const RENDERER_INDEX_PATH = path.join(DESKTOP_ROOT, "out/renderer/index.html");

describe("Desktop IPC origin & preload sandbox parity", () => {
  it("authorizes only trusted renderer origins and rejects untrusted sender frames", () => {
    const trustedFileUrl = pathToFileURL(RENDERER_INDEX_PATH).toString();
    assert.equal(
      isAuthorizedIpcSender(
        {
          senderFrame: { url: `${trustedFileUrl}#chat` },
          sender: { getURL: () => trustedFileUrl },
        },
        RENDERER_INDEX_PATH,
        true,
      ),
      true,
    );

    assert.equal(
      isAuthorizedIpcSender(
        {
          senderFrame: { url: "https://untrusted.example/phish.html" },
          sender: { getURL: () => trustedFileUrl },
        },
        RENDERER_INDEX_PATH,
        true,
      ),
      false,
    );

    assert.equal(
      isAuthorizedIpcSender(
        {
          senderFrame: {
            url: trustedFileUrl,
            top: { url: "https://evil-embed.example/" },
          },
        },
        RENDERER_INDEX_PATH,
        true,
      ),
      false,
    );

    assert.throws(
      () =>
        assertAuthorizedIpcSender(
          IPC_CHANNELS.appGetInfo,
          { senderFrame: { url: "data:text/html,<script>alert(1)</script>" } },
          RENDERER_INDEX_PATH,
        ),
      /Rejected unauthorized IPC invocation/,
    );
  });

  it("routes all main-process invoke handlers through trusted-ipc without raw ipcMain.handle leaks", () => {
    const ipcMainSource = readFileSync(IPC_MAIN_SRC_PATH, "utf8");
    assert.equal(/\bipcMain\.handle\s*\(/.test(ipcMainSource), false);
    assert.match(ipcMainSource, /createTrustedIpcRegistrar/);
    assert.match(ipcMainSource, /\bhandleTrusted\s*\(/);

    for (const [key, channel] of Object.entries(IPC_CHANNELS)) {
      if (key.endsWith("Event") || channel.endsWith(":event")) continue;
      assert.equal(
        ipcMainSource.includes(`IPC_CHANNELS.${key}`),
        true,
        `Missing main IPC binding for IPC_CHANNELS.${key} (${channel})`,
      );
    }
    for (const key of Object.keys(DESKTOP_AUTH_IPC_CHANNELS)) {
      assert.equal(
        ipcMainSource.includes(`DESKTOP_AUTH_IPC_CHANNELS.${key}`),
        true,
        `Missing main IPC binding for DESKTOP_AUTH_IPC_CHANNELS.${key}`,
      );
    }
  });

  it("keeps preload free of Node built-ins and verifies compiled preload bundle in node:vm when built", () => {
    const preloadSource = readFileSync(PRELOAD_SRC_PATH, "utf8");
    assert.equal(/["']node:/.test(preloadSource), false);
    assert.equal(/\bprocess\.versions\b/.test(preloadSource), false);

    if (!existsSync(PRELOAD_BUNDLE_PATH)) {
      assert.notEqual(process.env.SAPBOT_REQUIRE_PRELOAD, "1", "Required desktop preload was not built");
      return;
    }

    const bundleSource = readFileSync(PRELOAD_BUNDLE_PATH, "utf8");
    let exposedName = "";
    const state: { api: Record<string, unknown> | null } = { api: null };
    const invokedChannels: string[] = [];

    const mockElectron = {
      contextBridge: {
        exposeInMainWorld(name: string, api: Record<string, unknown>) {
          exposedName = name;
          state.api = api;
        },
      },
      ipcRenderer: {
        invoke(channel: string) {
          invokedChannels.push(channel);
          if (channel === IPC_CHANNELS.remoteConnectionGetState) {
            return Promise.resolve({ activeServerId: "local", profiles: [] });
          }
          return Promise.resolve(undefined);
        },
        on() {
          return mockElectron.ipcRenderer;
        },
        removeListener() {
          return mockElectron.ipcRenderer;
        },
      },
    };

    const moduleObj: { exports: unknown } = { exports: {} };
    const sandboxRequire = (specifier: string) => {
      if (specifier === "electron") return mockElectron;
      throw new Error(`Disallowed preload require("${specifier}")`);
    };

    const context = vm.createContext({
      module: moduleObj,
      exports: moduleObj.exports,
      require: sandboxRequire,
      __filename: PRELOAD_BUNDLE_PATH,
      __dirname: path.dirname(PRELOAD_BUNDLE_PATH),
      console,
      Buffer,
      URL,
      URLSearchParams,
      TextEncoder,
      TextDecoder,
      AbortController,
      AbortSignal,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      fetch: async () => {
        throw new Error("Unexpected preload startup fetch");
      },
      WebSocket: class {},
    });

    vm.runInContext(bundleSource, context, { filename: PRELOAD_BUNDLE_PATH, timeout: 3000 });
    assert.equal(exposedName, "sapbot");
    const exposedApi = state.api;
    assert.ok(exposedApi && typeof exposedApi.getAppInfo === "function");
    assert.ok(exposedApi && typeof exposedApi.sendMessage === "function");
    assert.ok(exposedApi && typeof exposedApi.engageEmergencyStop === "function");
    assert.ok(exposedApi && typeof exposedApi.remote === "object");

    // Ensure every passthrough event/method excluded from the generic proxy loop is explicitly wired.
    const passthroughKeys = [
      "quitAppNow",
      "onStreamEvent",
      "onBrowserState",
      "onHudFocusAgent",
      "onAppQuitWarning",
      "onVoiceHudTrigger",
      "onSpotlightTrigger",
      "onVoiceHudSettingsSync",
      "onVoiceSpeakingChanged",
      "onRemoteDesktopFrame",
      "onRemoteDesktopState",
    ] as const;
    for (const key of passthroughKeys) {
      assert.equal(
        typeof exposedApi?.[key],
        "function",
        `Missing passthrough preload binding for window.sapbot.${key}`,
      );
    }

    // Verify all non-optional SapBotDesktopApi methods exist on window.sapbot in the compiled bundle.
    const desktopApiSource = readFileSync(path.join(DESKTOP_ROOT, "src/shared/desktop-api.ts"), "utf8");
    const ifaceMatch = desktopApiSource.match(/export interface SapBotDesktopApi \{([\s\S]*?)\n\}/);
    const ifaceBody = ifaceMatch?.[1];
    assert.ok(ifaceBody, "SapBotDesktopApi interface should exist");
    const requiredMethods = [...ifaceBody.matchAll(/^\s{2}([a-zA-Z0-9_]+)\s*\(/gm)]
      .map((m) => m[1])
      .filter((m): m is string => Boolean(m));
    assert.ok(requiredMethods.length > 0);
    for (const methodName of requiredMethods) {
      assert.equal(
        typeof exposedApi?.[methodName],
        "function",
        `Missing required SapBotDesktopApi method window.sapbot.${methodName} in preload bundle`,
      );
    }
  });
});
