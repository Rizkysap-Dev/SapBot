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

  it("unlocks the remote admin session with the prompted PIN before retrying bundle export/import", async () => {
    if (!existsSync(PRELOAD_BUNDLE_PATH)) {
      assert.notEqual(process.env.SAPBOT_REQUIRE_PRELOAD, "1", "Required desktop preload was not built");
      return;
    }

    const bundleSource = readFileSync(PRELOAD_BUNDLE_PATH, "utf8");

    const loadPreload = (
      invokeImpl: (channel: string, ...args: unknown[]) => Promise<unknown>,
    ): {
      remote: {
        setAdminPinPrompter: (
          handler: (ctx: {
            profileId: string;
            profileName: string;
            method: string;
            path: string;
            error: string;
          }) => Promise<{ pin: string; saveToProfile?: boolean } | null>,
        ) => () => void;
        exportBundleFile: () => Promise<{ ok: boolean; filePath: string | null }>;
        importBundleFile: () => Promise<unknown>;
      };
    } => {
      const exposedState: { api: Record<string, unknown> | null } = { api: null };
      const mockElectron = {
        contextBridge: {
          exposeInMainWorld(_name: string, api: Record<string, unknown>) {
            exposedState.api = api;
          },
        },
        ipcRenderer: {
          invoke(channel: string, ...args: unknown[]) {
            return invokeImpl(channel, ...args);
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
      const context = vm.createContext({
        module: moduleObj,
        exports: moduleObj.exports,
        require: (specifier: string) => {
          if (specifier === "electron") return mockElectron;
          throw new Error(`Disallowed preload require("${specifier}")`);
        },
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
      const exposedApi = exposedState.api;
      assert.ok(exposedApi && typeof exposedApi.remote === "object");
      return exposedApi as unknown as {
        remote: {
          setAdminPinPrompter: (
            handler: (ctx: {
              profileId: string;
              profileName: string;
              method: string;
              path: string;
              error: string;
            }) => Promise<{ pin: string; saveToProfile?: boolean } | null>,
          ) => () => void;
          exportBundleFile: () => Promise<{ ok: boolean; filePath: string | null }>;
          importBundleFile: () => Promise<unknown>;
        };
      };
    };

    for (const kind of ["export", "import"] as const) {
      const targetChannel =
        kind === "export" ? IPC_CHANNELS.remoteExportBundleFile : IPC_CHANNELS.remoteImportBundleFile;
      const calls: Array<{ channel: string; args: unknown[] }> = [];
      let bundleAttempts = 0;

      const api = loadPreload(async (channel, ...args) => {
        calls.push({ channel, args });
        if (channel === IPC_CHANNELS.remoteConnectionGetState) {
          return {
            activeServerId: "srv-1",
            activeProfile: { id: "srv-1", name: "Prod VPS" },
            descriptor: { name: "Prod VPS" },
            profiles: [],
          };
        }
        if (channel === targetChannel) {
          bundleAttempts += 1;
          if (bundleAttempts === 1) {
            throw new Error("Admin PIN required to transfer bundle.");
          }
          return kind === "export" ? { ok: true, filePath: "/tmp/out.zip" } : { imported: true };
        }
        if (channel === IPC_CHANNELS.remoteHttpRequest) {
          const req = args[0] as { method?: string; path?: string; body?: { pin?: string } };
          assert.equal(req.method, "POST");
          assert.equal(req.path, "/api/admin/unlock");
          assert.equal(req.body?.pin, "654321");
          return {
            unlocked: true,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            remainingSeconds: 60,
            comfortLevel: "balanced",
            ttlMinutes: 30,
            adminPinConfigured: true,
          };
        }
        return undefined;
      });

      api.remote.setAdminPinPrompter(async (ctx) => {
        assert.equal(ctx.profileId, "srv-1");
        assert.equal(ctx.profileName, "Prod VPS");
        return { pin: "  654321  " };
      });

      const res =
        kind === "export" ? await api.remote.exportBundleFile() : await api.remote.importBundleFile();
      assert.ok(res);
      const relevant = calls
        .map((c) => c.channel)
        .filter((ch) => ch === targetChannel || ch === IPC_CHANNELS.remoteHttpRequest);
      assert.deepEqual(relevant, [targetChannel, IPC_CHANNELS.remoteHttpRequest, targetChannel]);

      // Abort without retrying when unlockAdminSession throws an error (e.g., invalid PIN).
      let failAttempts = 0;
      const apiReject = loadPreload(async (channel) => {
        if (channel === IPC_CHANNELS.remoteConnectionGetState) {
          return { activeServerId: "srv-1", activeProfile: { id: "srv-1", name: "Prod VPS" }, profiles: [] };
        }
        if (channel === targetChannel) {
          failAttempts += 1;
          throw new Error("Admin PIN required");
        }
        if (channel === IPC_CHANNELS.remoteHttpRequest) {
          throw new Error("Invalid Admin PIN.");
        }
        return undefined;
      });
      apiReject.remote.setAdminPinPrompter(async () => ({ pin: "000000" }));
      await assert.rejects(
        () => (kind === "export" ? apiReject.remote.exportBundleFile() : apiReject.remote.importBundleFile()),
        /Invalid Admin PIN/,
      );
      assert.equal(failAttempts, 1);

      // Abort without retrying when unlockAdminSession resolves with unlocked: false.
      let lockedAttempts = 0;
      const apiLocked = loadPreload(async (channel) => {
        if (channel === IPC_CHANNELS.remoteConnectionGetState) {
          return { activeServerId: "srv-1", activeProfile: { id: "srv-1", name: "Prod VPS" }, profiles: [] };
        }
        if (channel === targetChannel) {
          lockedAttempts += 1;
          throw new Error("Admin PIN required");
        }
        if (channel === IPC_CHANNELS.remoteHttpRequest) {
          return {
            unlocked: false,
            expiresAt: null,
            remainingSeconds: 0,
            comfortLevel: "strict",
            ttlMinutes: 0,
            adminPinConfigured: true,
          };
        }
        return undefined;
      });
      apiLocked.remote.setAdminPinPrompter(async () => ({ pin: "654321" }));
      await assert.rejects(
        () => (kind === "export" ? apiLocked.remote.exportBundleFile() : apiLocked.remote.importBundleFile()),
        /Failed to unlock admin session/,
      );
      assert.equal(lockedAttempts, 1);
    }
  });
});
