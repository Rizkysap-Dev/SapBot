import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, before, describe, it } from "node:test";
import { encodeRemoteDesktopBinaryFrame, IPC_CHANNELS, type RemoteDesktopFrame } from "@sapbot/contracts";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "@sapbot/core";
import { createRemoteBridgeDesktopApi } from "../shared/remote-bridge-desktop-api.js";
import { setupElectronMock } from "./test-electron-mock.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

class MockWebContents extends EventEmitter {
  destroyed = false;
  sent: Array<{ channel: string; payload: unknown }> = [];
  currentUrl = "https://app.example.com/login";
  currentTitle = "Example";
  loadUrlImpl: (url: string) => Promise<void> = async (url) => {
    this.currentUrl = url;
  };
  executeJsImpl: (script: string) => Promise<unknown> = async () => ({
    filled: true,
    originMismatch: false,
  });
  navigationHistory = {
    canGoBack: () => false,
    canGoForward: () => false,
    goBack: () => {},
    goForward: () => {},
  };
  session = {
    webRequest: { onHeadersReceived: () => {} },
    setPermissionCheckHandler: () => {},
    setPermissionRequestHandler: () => {},
  };

  isDestroyed(): boolean {
    return this.destroyed;
  }
  send(channel: string, payload: unknown): void {
    this.sent.push({ channel, payload });
  }
  async loadURL(url: string): Promise<void> {
    await this.loadUrlImpl(url);
  }
  async loadFile(): Promise<void> {}
  setWindowOpenHandler(): void {}
  getURL(): string {
    return this.currentUrl;
  }
  getTitle(): string {
    return this.currentTitle;
  }
  setUserAgent(): void {}
  close(): void {
    this.destroyed = true;
  }
  async executeJavaScript(script: string): Promise<unknown> {
    return this.executeJsImpl(script);
  }
  async executeJavaScriptInIsolatedWorld(): Promise<unknown> {
    return [];
  }
  reload(): void {}
}

class MockBrowserWindow extends EventEmitter {
  static allWindows: MockBrowserWindow[] = [];
  readonly webContents = new MockWebContents();
  readonly options: Record<string, unknown>;
  visible: boolean;
  destroyed = false;
  closeCalls = 0;
  alwaysOnTopCalls: Array<{ flag: boolean; level?: string }> = [];
  visibleOnAllWorkspacesCalls: Array<{ visible: boolean; options?: Record<string, unknown> }> = [];
  readonly contentView = {
    children: [] as unknown[],
    addChildView(view: unknown) {
      this.children.push(view);
    },
    removeChildView(view: unknown) {
      this.children = this.children.filter((c) => c !== view);
    },
  };

  constructor(options: Record<string, unknown> = {}) {
    super();
    this.options = options;
    this.visible = options.show !== false;
    MockBrowserWindow.allWindows.push(this);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }
  isVisible(): boolean {
    return this.visible;
  }
  show(): void {
    this.visible = true;
    this.emit("show");
  }
  showInactive(): void {
    this.visible = true;
  }
  hide(): void {
    this.visible = false;
    this.emit("hide");
  }
  focus(): void {}
  setAlwaysOnTop(flag = true, level?: string): void {
    this.alwaysOnTopCalls.push({ flag, level });
  }
  setVisibleOnAllWorkspaces(visible: boolean, options?: Record<string, unknown>): void {
    this.visibleOnAllWorkspacesCalls.push({ visible, options });
  }
  setIgnoreMouseEvents(): void {}
  setPosition(): void {}
  getBounds(): { x: number; y: number; width: number; height: number } {
    return { x: 0, y: 0, width: 560, height: 500 };
  }
  getContentSize(): [number, number] {
    return [560, 400];
  }
  close(): void {
    this.closeCalls += 1;
    this.destroyed = true;
    this.emit("closed");
  }
  destroy(): void {
    this.destroyed = true;
    this.emit("closed");
  }
  async loadFile(): Promise<void> {}
  async loadURL(): Promise<void> {}
}

class MockWebContentsView {
  readonly webContents = new MockWebContents();
  setBounds(): void {}
  setVisible(): void {}
}

const mockSessions = new Map<
  string,
  {
    proxyCalls: Array<Record<string, unknown>>;
    setProxy: (cfg: Record<string, unknown>) => Promise<void>;
    setPermissionRequestHandler: () => void;
    setPermissionCheckHandler: () => void;
  }
>();

const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>();
const shortcutMap = new Map<string, () => void>();
let lastTrayTemplate: Array<Record<string, unknown>> = [];
let nextDialogSavePath: string | null = null;
let nextDialogOpenPaths: string[] = [];

before(async () => {
  const bunTest = (await import("bun:test" as string)) as {
    mock: { module: (name: string, factory: () => Record<string, unknown>) => void };
  };

  setupElectronMock(bunTest.mock.module, {
    app: {
      getVersion: () => "0.1.0-test",
      getPath: () => makeTempDir("sapbot-electron-user-"),
      setLoginItemSettings: () => {},
      dock: undefined,
    },
    BrowserWindow: MockBrowserWindow,
    WebContentsView: MockWebContentsView,
    Menu: {
      buildFromTemplate(template: Array<Record<string, unknown>>) {
        lastTrayTemplate = template;
        return { template };
      },
    },
    globalShortcut: {
      register(accel: string, cb: () => void) {
        shortcutMap.set(accel, cb);
        return true;
      },
      unregister(accel: string) {
        shortcutMap.delete(accel);
      },
    },
    screen: {
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 0, width: 1440, height: 875 },
      }),
      getCursorScreenPoint: () => ({ x: 500, y: 400 }),
      getDisplayNearestPoint: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 0, width: 1440, height: 875 },
      }),
    },
    ipcMain: {
      handle(channel: string, fn: (...args: unknown[]) => unknown) {
        ipcHandlers.set(channel, fn);
      },
      removeHandler(channel: string) {
        ipcHandlers.delete(channel);
      },
    },
    dialog: {
      showSaveDialog: async () =>
        nextDialogSavePath ? { canceled: false, filePath: nextDialogSavePath } : { canceled: true },
      showOpenDialog: async () =>
        nextDialogOpenPaths.length > 0
          ? { canceled: false, filePaths: nextDialogOpenPaths }
          : { canceled: true, filePaths: [] },
    },
    session: {
      fromPartition(partition: string) {
        let entry = mockSessions.get(partition);
        if (!entry) {
          const proxyCalls: Array<Record<string, unknown>> = [];
          entry = {
            proxyCalls,
            setProxy: async (cfg: Record<string, unknown>) => {
              proxyCalls.push(cfg);
            },
            setPermissionRequestHandler: () => {},
            setPermissionCheckHandler: () => {},
          };
          mockSessions.set(partition, entry);
        }
        return entry;
      },
    },
  });
});

afterEach(() => {
  MockBrowserWindow.allWindows = [];
  ipcHandlers.clear();
  shortcutMap.clear();
  mockSessions.clear();
  lastTrayTemplate = [];
  nextDialogSavePath = null;
  nextDialogOpenPaths = [];
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave 2 — Desktop main, HUD, IPC, embedded browser & remote parity", () => {
  it("normalizes accelerators and emits initial hidden HUD visibility + Hey Sap English tray label", async () => {
    const { DesktopHudManager, normalizeElectronAccelerator } = await import("./desktop-hud.js");
    assert.equal(normalizeElectronAccelerator("Option+Space"), "Alt+Space");
    assert.equal(normalizeElectronAccelerator("Cmd+Shift+V"), "Command+Shift+V");

    const dir = makeTempDir("sapbot-g2-hud-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.1.0",
      routinePollMs: 0,
    });
    orchestrator.updatePersonalSettings({
      language: "en",
      voiceAssistantEnabled: true,
      voiceWakeWordEnabled: true,
    });

    const hud = new DesktopHudManager({
      orchestrator,
      getMainWindow: () => null,
      onShowMain: () => {},
      onQuit: () => {},
    });
    hud.start();

    assert.equal(MockBrowserWindow.allWindows.length, 1);
    const voiceWin = MockBrowserWindow.allWindows[0];
    assert.ok(voiceWin);
    assert.equal(voiceWin.isVisible(), false);
    assert.equal(voiceWin.options.fullscreenable, false);
    assert.equal(voiceWin.options.maximizable, false);
    assert.equal(voiceWin.options.minimizable, false);
    assert.equal(
      voiceWin.alwaysOnTopCalls.some((c) => c.level === "screen-saver"),
      false,
    );
    if (process.platform === "darwin") {
      assert.equal(voiceWin.options.type, "panel");
      assert.equal(voiceWin.options.hiddenInMissionControl, true);
      assert.equal(voiceWin.options.excludedFromShownWindowsMenu, true);
      assert.deepEqual(voiceWin.visibleOnAllWorkspacesCalls, [
        { visible: false, options: { visibleOnFullScreen: false, skipTransformProcessType: true } },
      ]);
    }

    // Simulate renderer load completion on hidden wake-word window
    voiceWin.webContents.emit("did-finish-load");
    assert.deepEqual(voiceWin.webContents.sent.at(-1), {
      channel: IPC_CHANNELS.voiceHudTriggerEvent,
      payload: { open: false, trigger: "ui" },
    });

    // Simulate show then hide sync
    hud.showVoiceHud("shortcut");
    assert.deepEqual(voiceWin.webContents.sent.at(-1), {
      channel: IPC_CHANNELS.voiceHudTriggerEvent,
      payload: { open: true, trigger: "shortcut" },
    });
    if (process.platform === "darwin") {
      assert.deepEqual(voiceWin.visibleOnAllWorkspacesCalls.at(-1), {
        visible: true,
        options: { visibleOnFullScreen: true, skipTransformProcessType: true },
      });
    }
    hud.hideVoiceHud();
    if (process.platform === "darwin") {
      assert.deepEqual(voiceWin.visibleOnAllWorkspacesCalls.at(-1), {
        visible: false,
        options: { visibleOnFullScreen: false, skipTransformProcessType: true },
      });
    }
    assert.deepEqual(voiceWin.webContents.sent.at(-1), {
      channel: IPC_CHANNELS.voiceHudTriggerEvent,
      payload: { open: false, trigger: "ui" },
    });

    // Verify Quick Spotlight shares full-screen-auxiliary visibility while open and unpins on hide
    hud.showSpotlight("shortcut", "chat");
    const spotlightWin = MockBrowserWindow.allWindows.at(-1);
    assert.ok(spotlightWin && spotlightWin !== voiceWin);
    if (process.platform === "darwin") {
      assert.deepEqual(spotlightWin.visibleOnAllWorkspacesCalls.at(-1), {
        visible: true,
        options: { visibleOnFullScreen: true, skipTransformProcessType: true },
      });
    }
    hud.hideSpotlight();
    if (process.platform === "darwin") {
      assert.deepEqual(spotlightWin.visibleOnAllWorkspacesCalls.at(-1), {
        visible: false,
        options: { visibleOnFullScreen: false, skipTransformProcessType: true },
      });
    }

    const spotlightMenu = lastTrayTemplate.find(
      (item) => typeof item.label === "string" && item.label.includes("Voice Spotlight"),
    );
    assert.ok(spotlightMenu);
    assert.match(String(spotlightMenu.label), /"Hey Sap" Voice Spotlight/);

    hud.dispose();
    orchestrator.dispose();
    db.close();
  });

  it("keeps IPC handlers alive for Voice HUD after mainWindow closes and forwards remote PIN/pairingToken", async () => {
    const { registerIpcHandlers } = await import("./ipc.js");
    const { DesktopHudManager } = await import("./desktop-hud.js");

    const dir = makeTempDir("sapbot-g2-ipc-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.1.0",
      routinePollMs: 0,
    });
    const bridge = new HostBridgeServer({
      orchestrator,
      port: 0,
      mode: "local",
      version: "0.1.0",
    });

    let currentMainWin: MockBrowserWindow | null = new MockBrowserWindow({ show: false });
    const hud = new DesktopHudManager({
      orchestrator,
      getMainWindow: () => currentMainWin as unknown as Electron.BrowserWindow | null,
      onShowMain: () => {},
      onQuit: () => {},
    });
    hud.start();

    const receivedAdminPins: Array<Record<string, unknown>> = [];
    const receivedCreds: Array<Record<string, unknown>> = [];
    const mockRemote = {
      onStreamEvent: () => () => {},
      onConnectionState: () => () => {},
      onMacNodeState: () => () => {},
      onRemoteDesktopFrame: () => () => {},
      onRemoteDesktopState: () => () => {},
      listProfiles: () => ({ activeServerId: "local", profiles: [] }),
      getConnectionState: () => ({
        activeServerId: "local",
        activeProfile: null,
        status: "local",
        activeUrl: null,
        lastError: null,
        descriptor: null,
      }),
      setVpsAdminPin: async (input: Record<string, unknown>) => {
        receivedAdminPins.push(input);
        return { configured: true };
      },
      connectWithCredentials: async (input: Record<string, unknown>) => {
        receivedCreds.push(input);
        return { profile: { id: "srv_1" }, pendingApproval: false };
      },
    };

    const controller = registerIpcHandlers({
      getMainWindow: () => currentMainWin as unknown as Electron.BrowserWindow | null,
      orchestrator,
      bridge,
      remoteManager: mockRemote as unknown as import("./remote-manager.js").DesktopRemoteManager,
      appInfo: {
        name: "SapBot",
        version: "0.1.0",
        platform: process.platform,
        workspaceRoot: path.join(dir, "ws"),
        dbPath: path.join(dir, "sapbot.db"),
      },
      getHudManager: () => hud,
    });

    // Simulate main window closing
    currentMainWin.destroy();
    currentMainWin = null;
    controller.attachBrowserManager(null);

    // Voice HUD handler must still be registered & working
    const showHandler = ipcHandlers.get(IPC_CHANNELS.voiceHudShow);
    assert.ok(showHandler);
    const shown = showHandler({}, "tray") as { open: boolean };
    assert.equal(shown.open, true);

    // Closed browser state returns safe default without throwing
    const getStateHandler = ipcHandlers.get(IPC_CHANNELS.browserGetState);
    assert.ok(getStateHandler);
    assert.deepEqual(getStateHandler({}), {
      open: false,
      url: "",
      title: "",
      loading: false,
      activeTabId: null,
      pipTabId: null,
      tabs: [],
    });

    // Remote PIN & pairingToken plumbing
    const setPinHandler = ipcHandlers.get(IPC_CHANNELS.remoteProfileSetAdminPin);
    assert.ok(setPinHandler);
    await setPinHandler({}, { profileId: "srv_1", pin: "2468", ownerPassword: "owner-pw" });
    assert.deepEqual(receivedAdminPins[0], {
      profileId: "srv_1",
      pin: "2468",
      ownerPassword: "owner-pw",
    });

    const connectCredsHandler = ipcHandlers.get(IPC_CHANNELS.remoteProfileConnectCredentials);
    assert.ok(connectCredsHandler);
    await connectCredsHandler(
      {},
      {
        url: "https://vps.example.com",
        username: "owner",
        password: "pw",
        pairingToken: "pair-123",
      },
    );
    assert.equal(receivedCreds[0]?.pairingToken, "pair-123");

    controller.dispose();
    assert.equal(ipcHandlers.size, 0);
    hud.dispose();
    orchestrator.dispose();
    db.close();
  });

  it("forwards ownerPassword via createRemoteBridgeDesktopApi", async () => {
    const forwarded: Array<{ pin: string; ownerPassword?: string }> = [];
    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.1.0",
        platform: "linux",
        workspaceRoot: "/data",
        dbPath: "/data/sapbot.db",
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      request: async <T = unknown>(_method: string, reqPath: string): Promise<T> => {
        if (reqPath === "/api/info") {
          return {
            hostName: "vps",
            port: 4820,
            lanUrls: [],
            paused: false,
            adminPinConfigured: true,
            environmentId: "env-1",
          } as unknown as T;
        }
        return {} as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
      setVpsAdminPin: async (pin, ownerPassword) => {
        forwarded.push({ pin, ownerPassword });
      },
    });

    await api.setBridgeAdminPin("5678", "my-owner-password");
    assert.deepEqual(forwarded, [{ pin: "5678", ownerPassword: "my-owner-password" }]);

    const bridgeCalls: Array<{ method: string; path: string; body?: unknown; adminPin?: string }> = [];
    const bridgeApi = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.1.0",
        platform: "linux",
        workspaceRoot: "/data",
        dbPath: "/data/sapbot.db",
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      request: async <T = unknown>(
        method: string,
        reqPath: string,
        body?: unknown,
        adminPin?: string,
      ): Promise<T> => {
        bridgeCalls.push({ method, path: reqPath, body, adminPin });
        return {
          hostName: "vps",
          port: 4820,
          lanUrls: ["https://vps.example.com"],
          paused: reqPath === "/api/bridge/pause" ? Boolean((body as { paused?: boolean })?.paused) : false,
          adminPinConfigured: true,
          environmentId: "env-1",
          mode: "vps",
          platform: "linux",
        } as unknown as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    });

    const pausedInfo = await bridgeApi.setBridgePaused(true, "5678");
    assert.equal(pausedInfo.paused, true);
    await bridgeApi.rotateBridgeToken("5678");
    assert.deepEqual(bridgeCalls, [
      { method: "POST", path: "/api/bridge/pause", body: { paused: true }, adminPin: "5678" },
      { method: "POST", path: "/api/bridge/rotate-token", body: undefined, adminPin: "5678" },
    ]);
  });

  it("hardens EmbeddedBrowserManager proxy bypass, loadURL error reporting, PiP close, and autofill origin", async () => {
    const { EmbeddedBrowserManager } = await import("./embedded-browser.js");
    const mainWin = new MockBrowserWindow();
    const bm = new EmbeddedBrowserManager(mainWin as unknown as Electron.BrowserWindow);

    bm.setProxyResolver(async () => [
      {
        id: "px-1",
        name: "Local Proxy",
        scheme: "http",
        host: "127.0.0.1",
        port: 8888,
        enabled: true,
      },
    ]);

    const opened = await bm.open("https://app.example.com/login", { x: 0, y: 0, width: 800, height: 600 });
    assert.equal(opened.open, true);
    const defaultSession = mockSessions.get("persist:sapbot-browser-default");
    assert.ok(defaultSession);
    assert.equal(defaultSession.proxyCalls.at(-1)?.proxyBypassRules, "localhost,127.0.0.1,[::1]");

    // Simulate real DNS/network error -> executeAction must return ok: false
    const activeTabId = opened.activeTabId;
    assert.ok(activeTabId);
    const tabWin = bm as unknown as {
      tabs: Map<string, { view: MockWebContentsView }>;
      pipWindow: MockBrowserWindow | null;
    };
    const internalTab = tabWin.tabs.get(activeTabId);
    assert.ok(internalTab);

    internalTab.view.webContents.loadUrlImpl = async () => {
      const err = new Error("ERR_NAME_NOT_RESOLVED (-105)") as Error & { code?: string };
      err.code = "ERR_NAME_NOT_RESOLVED";
      throw err;
    };
    const failedNav = await bm.executeAction({ action: "navigate", url: "https://missing.invalid" });
    assert.equal(failedNav.ok, false);
    assert.match(String(failedNav.error), /ERR_NAME_NOT_RESOLVED/);

    // ERR_ABORTED (-3) must be treated as benign redirect/cancellation
    internalTab.view.webContents.loadUrlImpl = async () => {
      const err = new Error("ERR_ABORTED") as Error & { errno?: number };
      err.errno = -3;
      throw err;
    };
    const abortedNav = await bm.executeAction({
      action: "navigate",
      url: "https://app.example.com/redirect",
    });
    assert.equal(abortedNav.ok, true);

    // Atomic origin check in autofill_vault
    let capturedScript = "";
    internalTab.view.webContents.currentUrl = "https://app.example.com/login";
    internalTab.view.webContents.executeJsImpl = async (script) => {
      capturedScript = script;
      return { filled: false, originMismatch: true };
    };
    const mismatchRes = await bm.executeAction({ action: "autofill_vault", vaultItemId: "v-1" }, () => ({
      username: "alice",
      password: "secret",
      domain: "app.example.com",
    }));
    assert.match(capturedScript, /window\.location\.origin !== "https:\/\/app\.example\.com"/);
    assert.equal(mismatchRes.ok, false);
    assert.match(String(mismatchRes.error), /origin changed/i);

    // PiP close race: close() nulls pipWindow before closing PiP window
    bm.togglePip(activeTabId);
    const pipWin = tabWin.pipWindow;
    assert.ok(pipWin);
    bm.close();
    assert.equal(pipWin.closeCalls, 1);
    assert.equal(mainWin.contentView.children.length, 0);
  });

  it("handles DesktopRemoteManager pairingToken, ownerPassword, ZIP Admin PIN header, and Mac Node kill-switch race", async () => {
    const { DesktopRemoteManager } = await import("./remote-manager.js");

    const requests: Array<{
      method: string;
      url: string;
      headers: http.IncomingHttpHeaders;
      body: string;
    }> = [];
    let delayWsTicket = false;
    const wsTicketGate: { release: (() => void) | null } = { release: null };

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        requests.push({
          method: req.method ?? "GET",
          url: req.url ?? "/",
          headers: req.headers,
          body,
        });

        if (req.url === "/api/descriptor" || req.url === "/api/environment") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              environmentId: "env-vps-1",
              name: "VPS Test",
              mode: "remote",
              platform: "linux",
              version: "0.1.0",
              authConfigured: false,
            }),
          );
          return;
        }
        if (req.url === "/api/auth/setup") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              token: "tok-vps-1",
              device: { id: "dev-1" },
            }),
          );
          return;
        }
        if (req.url === "/api/admin/pin") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ configured: true }));
          return;
        }
        if (req.url === "/api/bundle/export?format=zip") {
          res.writeHead(200, { "Content-Type": "application/zip" });
          res.end(Buffer.from("PK\x03\x04mock-zip"));
          return;
        }
        if (req.url === "/api/auth/ws-ticket") {
          const finish = () => {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ticket: "ws-ticket-1" }));
          };
          if (delayWsTicket) {
            wsTicketGate.release = finish;
          } else {
            finish();
          }
          return;
        }
        res.writeHead(404);
        res.end("Not found");
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const dir = makeTempDir("sapbot-g2-remote-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.1.0",
      routinePollMs: 0,
    });

    const mgr = new DesktopRemoteManager(dir, orchestrator);

    try {
      // 1. connectWithCredentials forwards pairingToken to /api/auth/setup
      const { profile } = await mgr.connectWithCredentials({
        url: baseUrl,
        username: "owner",
        password: "secret-password",
        pairingToken: "pair-token-abc",
        activate: false,
      });
      const setupReq = requests.find((r) => r.url === "/api/auth/setup");
      assert.ok(setupReq);
      assert.equal(JSON.parse(setupReq.body).pairingToken, "pair-token-abc");

      // 2. setVpsAdminPin forwards ownerPassword to /api/admin/pin
      await mgr.setVpsAdminPin({
        profileId: profile.id,
        pin: "4321",
        ownerPassword: "secret-password",
      });
      const pinReq = requests.find((r) => r.url === "/api/admin/pin");
      assert.ok(pinReq);
      assert.deepEqual(JSON.parse(pinReq.body), {
        pin: "4321",
        ownerPassword: "secret-password",
      });

      // 3. exportBundleFile (.zip) relies on the timed admin unlock session instead of a cached PIN
      const outZipPath = path.join(dir, "exported.zip");
      nextDialogSavePath = outZipPath;
      const stateFile = path.join(dir, "remote-servers.json");
      const saved = JSON.parse(readFileSync(stateFile, "utf8")) as {
        activeServerId: string;
        profiles: Array<Record<string, unknown>>;
      };
      assert.equal(saved.profiles[0]?.id, profile.id);

      // Re-instantiate mgr with activeServerId set to profile.id so exportBundleFile & Mac Node use it cleanly
      const { writeFileSync } = await import("node:fs");
      writeFileSync(stateFile, JSON.stringify({ ...saved, activeServerId: profile.id }), "utf8");
      const mgrActive = new DesktopRemoteManager(dir, orchestrator);
      const exportRes = await mgrActive.exportBundleFile(null);
      assert.equal(exportRes.ok, true);
      const zipReq = requests.find((r) => r.url === "/api/bundle/export?format=zip");
      assert.ok(zipReq);
      assert.equal(zipReq.headers["x-sapbot-admin-pin"], undefined);

      // 4. Mac Node kill-switch race: if kill switch triggers while ws-ticket is in flight, no WS opens
      let wsConstructedCount = 0;
      const handleUpgrade = (req: http.IncomingMessage, socket: import("node:stream").Duplex) => {
        if (req.url?.startsWith("/ws/mac-node")) {
          wsConstructedCount += 1;
        }
        socket.destroy();
      };
      server.on("upgrade", handleUpgrade);

      try {
        delayWsTicket = false;
        await mgrActive.activateServer(profile.id);

        // Now mgrActive is connected! Enable Mac Node with delayed ws-ticket and immediately trigger kill-switch
        delayWsTicket = true;
        mgrActive.updateMacNodeConfig({ enabled: true, mode: "scoped" });
        await new Promise((r) => setTimeout(r, 30));
        mgrActive.triggerMacNodeKillSwitch("Test kill switch during connect");
        wsTicketGate.release?.();
        await new Promise((r) => setTimeout(r, 40));

        assert.equal(wsConstructedCount, 0);
        assert.equal(mgrActive.getMacNodeConfig().enabled, false);
        assert.equal(mgrActive.getMacNodeConfig().mode, "off");
      } finally {
        server.off("upgrade", handleUpgrade);
        mgrActive.dispose();
      }
    } finally {
      mgr.dispose();
      orchestrator.dispose();
      db.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("createRemoteBridgeDesktopApi forwards Remote Desktop target queries, inputs, and live stream calls", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const streamCalls: Array<{ fn: string; arg?: unknown }> = [];
    let frameCb: ((frame: import("@sapbot/contracts").RemoteDesktopFrame) => void) | null = null;
    let stateCb: ((ev: import("../shared/desktop-api.js").RemoteDesktopStreamStateEvent) => void) | null =
      null;

    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.1.0",
        platform: "darwin",
        arch: "arm64",
        userDataDir: "/tmp/sapbot",
        dbPath: "/tmp/sapbot/sapbot.db",
        workspaceRoot: "/tmp/sapbot/ws",
        isPackaged: false,
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      request: async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        calls.push({ method, path: reqPath, body });
        if (reqPath.startsWith("/api/remote-desktop/status")) {
          return {
            enabled: true,
            requireApproval: false,
            platform: "linux",
            activeTarget: "host",
            displays: [
              {
                id: "xvfb:0",
                name: "Xvfb 1280x800",
                displayIndex: 0,
                width: 1280,
                height: 800,
                scaleFactor: 1,
                x: 0,
                y: 0,
                isPrimary: true,
              },
            ],
            sessions: [],
          } as T;
        }
        if (reqPath === "/api/remote-desktop/sessions") {
          return {
            session: {
              id: "rd-1",
              clientName: "Mac",
              displayId: "xvfb:0",
              fps: 6,
              maxWidth: 1280,
              createdAt: new Date().toISOString(),
              lastActiveAt: new Date().toISOString(),
            },
          } as T;
        }
        if (reqPath.endsWith("/display")) {
          return {
            session: {
              id: "rd-1",
              clientName: "Mac",
              displayId: "xvfb:1",
              fps: 6,
              maxWidth: 1280,
              createdAt: new Date().toISOString(),
              lastActiveAt: new Date().toISOString(),
            },
          } as T;
        }
        if (reqPath.startsWith("/api/remote-desktop/frame")) {
          return {
            frame: {
              displayId: "xvfb:0",
              width: 1280,
              height: 800,
              timestamp: new Date().toISOString(),
              imageBase64: "abc",
              byteLength: 3,
            },
          } as T;
        }
        if (reqPath === "/api/remote-desktop/input") {
          return { result: { ok: true, type: "mouse", summary: "click", data: null } } as T;
        }
        return {} as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
      remoteDesktopStream: {
        startRemoteDesktopStream: async (params) => {
          streamCalls.push({ fn: "start", arg: params });
        },
        updateRemoteDesktopStream: async (params) => {
          streamCalls.push({ fn: "update", arg: params });
        },
        stopRemoteDesktopStream: async () => {
          streamCalls.push({ fn: "stop" });
        },
        onRemoteDesktopFrame: (cb) => {
          frameCb = cb;
          return () => {
            frameCb = null;
          };
        },
        onRemoteDesktopState: (cb) => {
          stateCb = cb;
          return () => {
            stateCb = null;
          };
        },
      },
    });

    const status = await api.getRemoteDesktopStatus("host");
    assert.equal(status.activeTarget, "host");
    const sess = await api.createRemoteDesktopSession({ target: "host", fps: 6, maxWidth: 1280 });
    assert.equal(sess.id, "rd-1");
    await api.selectRemoteDesktopDisplay("rd-1", "xvfb:1", "host");
    const frame = await api.testRemoteDesktopFrame("xvfb:0", "host");
    assert.equal(frame.width, 1280);
    const inputRes = await api.sendRemoteDesktopInput({
      type: "mouse",
      action: "click",
      nx: 0.5,
      ny: 0.5,
      target: "host",
    });
    assert.equal(inputRes.ok, true);

    assert.equal(calls[0]?.path, "/api/remote-desktop/status?target=host");
    assert.deepEqual(calls[1]?.body, {
      clientName: "SapBot Desktop (Mac)",
      fps: 6,
      maxWidth: 1280,
      target: "host",
    });
    assert.equal(calls[2]?.path, "/api/remote-desktop/sessions/rd-1/display");
    assert.deepEqual(calls[2]?.body, { displayId: "xvfb:1", target: "host" });
    assert.equal(
      calls[3]?.path,
      "/api/remote-desktop/frame?format=json&maxWidth=1280&displayId=xvfb%3A0&target=host",
    );
    assert.deepEqual(calls[4]?.body, {
      type: "mouse",
      action: "click",
      nx: 0.5,
      ny: 0.5,
      target: "host",
    });

    let gotFrame = false;
    let gotState = false;
    const unsubFrame = api.onRemoteDesktopFrame(() => {
      gotFrame = true;
    });
    const unsubState = api.onRemoteDesktopState(() => {
      gotState = true;
    });
    await api.startRemoteDesktopStream({ target: "host", fps: 8, maxWidth: 1280 });
    await api.updateRemoteDesktopStream({ fps: 12 });
    const emitFrame = frameCb as ((frame: import("@sapbot/contracts").RemoteDesktopFrame) => void) | null;
    const emitState = stateCb as
      | ((ev: import("../shared/desktop-api.js").RemoteDesktopStreamStateEvent) => void)
      | null;
    emitFrame?.({
      displayId: "xvfb:0",
      width: 1280,
      height: 800,
      timestamp: new Date().toISOString(),
      imageBase64: "abc",
      byteLength: 3,
    });
    emitState?.({ state: "connected" });
    await api.stopRemoteDesktopStream();
    unsubFrame();
    unsubState();

    assert.equal(gotFrame, true);
    assert.equal(gotState, true);
    assert.deepEqual(streamCalls, [
      { fn: "start", arg: { target: "host", fps: 8, maxWidth: 1280 } },
      { fn: "update", arg: { fps: 12 } },
      { fn: "stop" },
    ]);
  });

  it("syncWithSettings emits voiceHudSettingsSyncEvent without re-firing voiceHudTriggerEvent and IPC exposes standby/speaking state", async () => {
    MockBrowserWindow.allWindows = [];
    ipcHandlers.clear();
    shortcutMap.clear();

    const { DesktopHudManager } = await import("./desktop-hud.js");
    const { registerIpcHandlers } = await import("./ipc.js");

    const dir = makeTempDir("sapbot-voice-hud-sync-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.1.0",
      routinePollMs: 0,
    });
    const bridge = new HostBridgeServer({
      orchestrator,
      port: 0,
      mode: "local",
      version: "0.1.0",
    });

    const mainWin = new MockBrowserWindow({ show: true });
    const hud = new DesktopHudManager({
      orchestrator,
      getMainWindow: () => mainWin as unknown as Electron.BrowserWindow,
      onShowMain: () => {},
      onQuit: () => {},
    });
    hud.start();

    orchestrator.updatePersonalSettings({ voiceWakeWordEnabled: true });
    hud.syncWithSettings(orchestrator.getPersonalSettings());

    const voiceWin = MockBrowserWindow.allWindows.find((w) => w !== mainWin);
    assert.ok(voiceWin);
    voiceWin.webContents.emit("did-finish-load");
    const sentBefore = voiceWin.webContents.sent.length;
    hud.syncWithSettings(orchestrator.getPersonalSettings());
    const newlySent = voiceWin.webContents.sent.slice(sentBefore);
    assert.equal(
      newlySent.some((e) => e.channel === IPC_CHANNELS.voiceHudTriggerEvent),
      false,
    );
    assert.deepEqual(newlySent.at(-1), {
      channel: IPC_CHANNELS.voiceHudSettingsSyncEvent,
      payload: {
        voiceAssistantEnabled: true,
        voiceWakeWordEnabled: true,
      },
    });

    // Repeated syncWithSettings with unchanged voice flags must not re-emit IPC sync
    const sentAfterFirstSync = voiceWin.webContents.sent.length;
    hud.syncWithSettings(orchestrator.getPersonalSettings());
    assert.equal(
      voiceWin.webContents.sent
        .slice(sentAfterFirstSync)
        .filter((e) => e.channel === IPC_CHANNELS.voiceHudSettingsSyncEvent).length,
      0,
    );

    // Changing wake word flag emits exactly one updated sync event
    orchestrator.updatePersonalSettings({ voiceWakeWordEnabled: false });
    hud.syncWithSettings(orchestrator.getPersonalSettings());
    const afterToggle = voiceWin.webContents.sent
      .slice(sentAfterFirstSync)
      .filter((e) => e.channel === IPC_CHANNELS.voiceHudSettingsSyncEvent);
    assert.deepEqual(afterToggle, [
      {
        channel: IPC_CHANNELS.voiceHudSettingsSyncEvent,
        payload: {
          voiceAssistantEnabled: true,
          voiceWakeWordEnabled: false,
        },
      },
    ]);
    orchestrator.updatePersonalSettings({ voiceWakeWordEnabled: true });
    hud.syncWithSettings(orchestrator.getPersonalSettings());

    const mockRemote = {
      onStreamEvent: () => () => {},
      onConnectionState: () => () => {},
      onMacNodeState: () => () => {},
      onRemoteDesktopFrame: () => () => {},
      onRemoteDesktopState: () => () => {},
      listProfiles: () => ({ activeServerId: "local", profiles: [] }),
      getConnectionState: () => ({
        activeServerId: "local",
        activeProfile: null,
        status: "local",
        activeUrl: null,
        lastError: null,
        descriptor: null,
      }),
    };

    const controller = registerIpcHandlers({
      getMainWindow: () => mainWin as unknown as Electron.BrowserWindow,
      orchestrator,
      bridge,
      remoteManager: mockRemote as unknown as import("./remote-manager.js").DesktopRemoteManager,
      appInfo: {
        name: "SapBot",
        version: "0.1.0",
        platform: process.platform,
        workspaceRoot: path.join(dir, "ws"),
        dbPath: path.join(dir, "sapbot.db"),
      },
      getHudManager: () => hud,
    });

    const reportStandby = ipcHandlers.get(IPC_CHANNELS.voiceHudReportStandby);
    const getStatus = ipcHandlers.get(IPC_CHANNELS.voiceGetStatus);
    const setSpeaking = ipcHandlers.get(IPC_CHANNELS.voiceSetClientSpeaking);
    assert.ok(reportStandby);
    assert.ok(getStatus);
    assert.ok(setSpeaking);

    await reportStandby({}, { active: true, error: null });
    const status = (await getStatus({})) as { standbyActive: boolean; standbyError: string | null };
    assert.equal(status.standbyActive, true);
    assert.equal(status.standbyError, null);

    await setSpeaking({}, true);
    assert.equal(
      voiceWin.webContents.sent.some(
        (e) =>
          e.channel === IPC_CHANNELS.voiceSpeakingChangedEvent &&
          (e.payload as { speaking: boolean }).speaking === true,
      ),
      true,
    );

    controller.dispose();
    hud.dispose();
    orchestrator.dispose();
    db.close();
  });

  it("createRemoteBridgeDesktopApi does not fall back to remote VPS voice when local macOS speaker is muted", async () => {
    const remoteCalls: string[] = [];
    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.1.0",
        platform: "darwin",
        arch: "arm64",
        userDataDir: "/tmp/sapbot",
        dbPath: "/tmp/sapbot/sapbot.db",
        workspaceRoot: "/tmp/sapbot/ws",
        isPackaged: false,
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      voiceFallback: {
        voiceSpeak: async () => ({
          ok: false,
          engine: "macos-say",
          error: "Mac speaker is muted (volume 0%). Unmute audio so SapBot can speak aloud.",
        }),
        voiceStopSpeaking: async () => ({ ok: true }),
        voiceTranscribe: async () => ({ ok: false, transcript: "", engine: "none", error: null }),
        voiceGetStatus: async () => ({
          speakerMuted: true,
          speakerVolume: 0,
          micPermission: "granted",
          whisperServerReady: false,
          whisperServerModel: null,
          whisperCliAvailable: false,
          activeSpeech: false,
          standbyActive: false,
          standbyError: null,
        }),
        voiceSetClientSpeaking: async () => ({ ok: true }),
        voiceHudToggle: async () => ({ open: false }),
        voiceHudShow: async () => ({ open: true }),
        voiceHudHide: async () => ({ open: false }),
        voiceHudSetListening: async () => ({ ok: true }),
        voiceHudReportStandby: async () => ({ ok: true }),
        onVoiceHudTrigger: () => () => {},
        onVoiceHudSettingsSync: () => () => {},
        onVoiceSpeakingChanged: () => () => {},
      },
      request: async <T>(method: string, reqPath: string): Promise<T> => {
        remoteCalls.push(`${method} ${reqPath}`);
        return {} as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    });

    const speakRes = await api.voiceSpeak("Halo dunia");
    assert.equal(speakRes.ok, false);
    assert.match(String(speakRes.error), /muted/i);
    assert.equal(remoteCalls.length, 0);
  });

  it("routes VPS browser controls to remote /api/browser/*, syncs personal settings without voiceCoordinatorAgentId, and handles EmbeddedBrowser tabs & reload guard", async () => {
    const remoteRequests: Array<{ method: string; path: string; body?: unknown }> = [];
    const syncedPatches: Array<Record<string, unknown>> = [];
    let fallbackBrowserCalled = false;

    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.1.0",
        platform: "darwin",
        arch: "arm64",
        userDataDir: "/tmp/sapbot",
        dbPath: "/tmp/sapbot/sapbot.db",
        workspaceRoot: "/tmp/sapbot/ws",
        isPackaged: false,
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      browserFallback: {
        browserOpen: async () => {
          fallbackBrowserCalled = true;
          throw new Error("Should not call local browserFallback in VPS remote mode");
        },
      } as never,
      request: async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        remoteRequests.push({ method, path: reqPath, body });
        if (reqPath === "/api/settings/personal" && method === "PATCH") {
          return { settings: { language: "en", voiceCoordinatorAgentId: "vps-agent-1" } } as T;
        }
        if (reqPath === "/api/browser/state") {
          return {
            state: {
              open: true,
              url: "https://example.com",
              title: "Example",
              loading: false,
              activeTabId: "tab-1",
              pipTabId: null,
              tabs: [
                {
                  id: "tab-1",
                  title: "Example",
                  url: "https://example.com",
                  loading: false,
                  profileId: "shared",
                  takeover: false,
                  recording: false,
                },
              ],
            },
          } as T;
        }
        return {
          ok: true,
          open: true,
          url: "https://example.org",
          title: "Org",
          loading: false,
          activeTabId: "tab-2",
          pipTabId: null,
          tabs: [
            {
              id: "tab-2",
              title: "Org",
              url: "https://example.org",
              loading: false,
              profileId: "shared",
              takeover: false,
              recording: false,
            },
          ],
        } as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
      syncLocalPersonalSettings: async (patch) => {
        syncedPatches.push(patch);
      },
    });

    const observedStates: Array<string | null> = [];
    const unsubBrowser = api.onBrowserState((st) => {
      observedStates.push(st.activeTabId);
    });

    const st = await api.browserGetState();
    assert.equal(st.activeTabId, "tab-1");
    await api.browserOpen("https://example.org", { x: 0, y: 0, width: 800, height: 600 });
    await api.browserNewTab("https://example.org");
    await api.browserSelectTab("tab-2");
    await api.browserCloseTab("tab-2");
    await api.browserClose();
    unsubBrowser();

    assert.equal(fallbackBrowserCalled, false);
    assert.equal(observedStates.length, 6);
    assert.equal(remoteRequests[0]?.path, "/api/browser/state");
    assert.equal(remoteRequests[1]?.path, "/api/browser/action");
    assert.deepEqual(remoteRequests[2]?.body, { action: "new_tab", url: "https://example.org" });
    assert.deepEqual(remoteRequests[3]?.body, { action: "select_tab", tabId: "tab-2" });
    assert.deepEqual(remoteRequests[4]?.body, { action: "close_tab", tabId: "tab-2" });
    assert.deepEqual(remoteRequests[5]?.body, { action: "close" });

    // Local personal settings sync strips remote-only voiceCoordinatorAgentId
    await api.updatePersonalSettings({
      language: "en",
      voiceWakeWordEnabled: true,
      voiceCoordinatorAgentId: "vps-agent-1",
    });
    assert.deepEqual(syncedPatches, [{ language: "en", voiceWakeWordEnabled: true }]);

    // EmbeddedBrowserManager supports new_tab, select_tab, close_tab, native value setter on type, and destroyed reload guard
    const { EmbeddedBrowserManager } = await import("./embedded-browser.js");
    const mainWin = new MockBrowserWindow();
    const bm = new EmbeddedBrowserManager(mainWin as unknown as Electron.BrowserWindow);
    const openRes = await bm.executeAction({ action: "open", url: "https://example.com" });
    assert.equal(openRes.ok, true);
    const tab1 = openRes.activeTabId as string;

    const newTabRes = await bm.executeAction({ action: "new_tab", url: "https://example.org" });
    assert.equal(newTabRes.ok, true);
    assert.equal((newTabRes.tabs as unknown[]).length, 2);
    const tab2 = newTabRes.activeTabId as string;
    assert.notEqual(tab2, tab1);

    const selRes = await bm.executeAction({ action: "select_tab", tabId: tab1 });
    assert.equal(selRes.ok, true);
    assert.equal(selRes.activeTabId, tab1);

    // Check React controlled-input setter injection on "type"
    const internal = (bm as unknown as { tabs: Map<string, { view: MockWebContentsView }> }).tabs.get(tab1);
    assert.ok(internal);
    let typeScript = "";
    internal.view.webContents.executeJsImpl = async (script) => {
      typeScript = script;
      return true;
    };
    const typeRes = await bm.executeAction({ action: "type", selector: "#email", text: "a@b.com" });
    assert.equal(typeRes.ok, true);
    assert.ok(typeScript.includes("Object.getOwnPropertyDescriptor(proto, 'value')?.set"));

    // Destroyed webContents reload must not throw
    internal.view.webContents.destroyed = true;
    assert.doesNotThrow(() => {
      bm.reload(tab1);
    });

    const closeTabRes = await bm.executeAction({ action: "close_tab", tabId: tab1 });
    assert.equal(closeTabRes.ok, true);
    assert.equal((closeTabRes.tabs as unknown[]).length, 1);
    bm.close();
  });

  it("tracks remote busy agent count across remote WS agent.upserted/agent.deleted events and returns 0 in local mode", async () => {
    const { writeFileSync } = await import("node:fs");
    const { DesktopRemoteManager } = await import("./remote-manager.js");

    const dir = makeTempDir("sapbot-g2-busy-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.1.0",
      routinePollMs: 0,
    });

    const origWs = globalThis.WebSocket;
    class FakeDesktopWs {
      static instances: FakeDesktopWs[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public url: string) {
        FakeDesktopWs.instances.push(this);
        queueMicrotask(() => {
          this.onopen?.();
          this.onmessage?.({ data: JSON.stringify({ type: "auth.ok" }) });
        });
      }
      send(): void {}
      close(): void {
        this.onclose?.();
      }
    }
    globalThis.WebSocket = FakeDesktopWs as unknown as typeof WebSocket;

    const srv = http.createServer((req, res) => {
      if (req.url === "/api/descriptor" || req.url === "/api/environment") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            environmentId: "env-busy-1",
            name: "Busy VPS",
            mode: "vps",
            platform: "linux",
            version: "0.1.0",
            authConfigured: true,
          }),
        );
        return;
      }
      if (req.url === "/api/auth/ws-ticket") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ticket: "tkt-busy-1" }));
        return;
      }
      if (req.url === "/api/agents") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ agents: [{ id: "a1", status: "running" }] }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const addr = srv.address();
    assert.ok(addr && typeof addr === "object");

    writeFileSync(
      path.join(dir, "remote-servers.json"),
      JSON.stringify({
        activeServerId: "srv-busy",
        profiles: [
          {
            id: "srv-busy",
            name: "Busy VPS",
            url: `http://127.0.0.1:${addr.port}`,
            environmentId: "env-busy-1",
            mode: "vps",
            tokenPlain: "tok-busy",
            fallbackUrls: [],
            routeMode: "auto",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
      "utf8",
    );

    const mgr = new DesktopRemoteManager(dir, orchestrator);
    try {
      await mgr.activateServer("srv-busy");
      for (let i = 0; i < 40 && FakeDesktopWs.instances.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 15));
      }
      const activeWs = FakeDesktopWs.instances[0];
      assert.ok(activeWs);
      for (let i = 0; i < 40 && mgr.getRemoteBusyAgentCount() === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(mgr.getRemoteBusyAgentCount(), 1);

      activeWs.onmessage?.({
        data: JSON.stringify({ type: "agent.upserted", agent: { id: "a2", status: "running" } }),
      });
      assert.equal(mgr.getRemoteBusyAgentCount(), 2);

      activeWs.onmessage?.({
        data: JSON.stringify({ type: "agent.upserted", agent: { id: "a1", status: "idle" } }),
      });
      activeWs.onmessage?.({
        data: JSON.stringify({ type: "agent.deleted", agentId: "a2" }),
      });
      assert.equal(mgr.getRemoteBusyAgentCount(), 0);
    } finally {
      mgr.dispose();
      orchestrator.dispose();
      db.close();
      globalThis.WebSocket = origWs;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("resolves multi-display CUA overlay bounds and display-local coordinates accurately", async () => {
    const { resolveCuaOverlayPlacement } = await import("./desktop-hud.js");

    const primaryDisplay = { bounds: { x: 0, y: 0, width: 1440, height: 900 } };
    const leftSecondary = { bounds: { x: -1920, y: 0, width: 1920, height: 1080 } };
    const rightSecondary = { bounds: { x: 1440, y: 120, width: 2560, height: 1440 } };

    const displays = [primaryDisplay, leftSecondary, rightSecondary];
    const findNearest = (pt: { x: number; y: number }) =>
      displays.find(
        (d) =>
          pt.x >= d.bounds.x &&
          pt.x < d.bounds.x + d.bounds.width &&
          pt.y >= d.bounds.y &&
          pt.y < d.bounds.y + d.bounds.height,
      ) ?? null;

    // 1. Primary display coordinate
    const p1 = resolveCuaOverlayPlacement(320.6, 480.2, findNearest, () => primaryDisplay);
    assert.deepEqual(p1, {
      bounds: { x: 0, y: 0, width: 1440, height: 900 },
      localX: 321,
      localY: 480,
    });

    // 2. Left secondary display (negative global x) -> positive display-local coordinates
    const p2 = resolveCuaOverlayPlacement(-500, 400, findNearest, () => primaryDisplay);
    assert.deepEqual(p2, {
      bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
      localX: 1420,
      localY: 400,
    });

    // 3. Right secondary display (vertical offset y: 120)
    const p3 = resolveCuaOverlayPlacement(2000, 620, findNearest, () => primaryDisplay);
    assert.deepEqual(p3, {
      bounds: { x: 1440, y: 120, width: 2560, height: 1440 },
      localX: 560,
      localY: 500,
    });

    // 4. Fallback to primary display when nearest display lookup returns null
    const p4 = resolveCuaOverlayPlacement(
      99999,
      99999,
      () => null,
      () => primaryDisplay,
    );
    assert.deepEqual(p4.bounds, primaryDisplay.bounds);

    // 5. CUA overlay window never uses screen-saver level or fullscreenable/Mission Control tiling
    const { DesktopHudManager } = await import("./desktop-hud.js");
    MockBrowserWindow.allWindows = [];
    const dir = makeTempDir("sapbot-cua-guard-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
    });
    const hud = new DesktopHudManager({
      orchestrator,
      getMainWindow: () => null,
      onShowMain: () => {},
      onQuit: () => {},
    });
    hud.forwardRemoteStreamEvent({
      type: "cua.highlight",
      x: 240,
      y: 360,
      action: "click",
      label: "click",
      timestamp: new Date().toISOString(),
    });
    const cuaWin = MockBrowserWindow.allWindows[0];
    assert.ok(cuaWin);
    assert.equal(cuaWin.options.fullscreenable, false);
    assert.equal(cuaWin.options.maximizable, false);
    assert.equal(cuaWin.options.minimizable, false);
    assert.equal(
      cuaWin.alwaysOnTopCalls.some((c) => c.level === "screen-saver"),
      false,
    );
    if (process.platform === "darwin") {
      assert.equal(cuaWin.options.type, "panel");
      assert.equal(cuaWin.options.hiddenInMissionControl, true);
      assert.equal(cuaWin.options.excludedFromShownWindowsMenu, true);
    }
    hud.dispose();
    orchestrator.dispose();
    db.close();
  });

  it("forwards closeAgentWait status via query string in createRemoteBridgeDesktopApi", async () => {
    const calls: Array<{ method: string; path: string }> = [];
    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "Test",
        version: "0.1.0",
        platform: "linux",
        workspaceRoot: "/tmp",
        dbPath: "/tmp/sapbot.db",
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: null,
        descriptor: null,
      }),
      request: async <T>(method: string, reqPath: string) => {
        calls.push({ method, path: reqPath });
        return { wait: null } as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    });

    await api.closeAgentWait("wait-1", "closed");
    await api.closeAgentWait("wait-2", "cancelled");
    await api.closeAgentWait("wait-3");

    assert.deepEqual(calls, [
      { method: "DELETE", path: "/api/waits/wait-1?status=closed" },
      { method: "DELETE", path: "/api/waits/wait-2?status=cancelled" },
      { method: "DELETE", path: "/api/waits/wait-3" },
    ]);
  });

  it("supports VPS browser takeover/recorder/frame/input/pip, browser.state.updated WS forwarding, voiceGetStatus merge, voiceSpeak synthesize, checkForUpdates VPS routing, PersonalSettings sync, and Admin PIN prompt retry", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown; adminPin?: string }> = [];
    const syncedPatches: Array<Record<string, unknown>> = [];
    const streamListeners = new Set<(event: import("@sapbot/contracts").WsServerEvent) => void>();
    let promptCount = 0;

    const baseTab = {
      tabId: "vps-tab-1",
      title: "VPS Page",
      url: "https://vps-app.example.com",
      loading: false,
      canGoBack: true,
      canGoForward: false,
      profileId: "default",
      takeoverActive: false,
      pipOpen: false,
      recording: false,
      recordedActions: [],
    };

    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.1.0",
        platform: "darwin",
        workspaceRoot: "/tmp/ws",
        dbPath: "/tmp/sapbot.db",
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      request: async <T>(method: string, reqPath: string, body?: unknown, adminPin?: string): Promise<T> => {
        calls.push({ method, path: reqPath, body, adminPin });
        if (
          (reqPath === "/api/browser/takeover" ||
            reqPath === "/api/browser/recorder/start" ||
            reqPath === "/api/browser/recorder/stop" ||
            reqPath === "/api/browser/input") &&
          adminPin !== "9876"
        ) {
          throw new Error("Remote Admin PIN required for this action.");
        }
        if (reqPath === "/api/browser/takeover") {
          return {
            state: {
              open: true,
              url: baseTab.url,
              title: baseTab.title,
              loading: false,
              activeTabId: "vps-tab-1",
              pipTabId: null,
              tabs: [{ ...baseTab, takeoverActive: Boolean((body as { enabled?: boolean })?.enabled) }],
            },
          } as T;
        }
        if (reqPath === "/api/browser/recorder/start") {
          return {
            state: {
              open: true,
              url: baseTab.url,
              title: baseTab.title,
              loading: false,
              activeTabId: "vps-tab-1",
              pipTabId: null,
              tabs: [{ ...baseTab, recording: true }],
            },
          } as T;
        }
        if (reqPath === "/api/browser/recorder/stop") {
          return {
            tabId: "vps-tab-1",
            actions: [
              {
                id: "a1",
                kind: "click",
                selector: "#go",
                url: baseTab.url,
                value: null,
                timestamp: "2026-01-01T00:00:00.000Z",
              },
            ],
            playwrightScript: 'await page.locator("#go").first().click();',
          } as T;
        }
        if (reqPath.startsWith("/api/browser/frame")) {
          return {
            dataUrl: "data:image/jpeg;base64,/9j/test",
            width: 1280,
            height: 800,
            url: baseTab.url,
            title: baseTab.title,
            state: {
              open: true,
              url: baseTab.url,
              title: baseTab.title,
              loading: false,
              activeTabId: "vps-tab-1",
              pipTabId: null,
              tabs: [baseTab],
            },
          } as T;
        }
        if (reqPath === "/api/browser/input") {
          return {
            ok: true,
            state: {
              open: true,
              url: baseTab.url,
              title: baseTab.title,
              loading: false,
              activeTabId: "vps-tab-1",
              pipTabId: null,
              tabs: [{ ...baseTab, takeoverActive: true }],
            },
          } as T;
        }
        if (reqPath === "/api/voice/status") {
          return {
            speakerMuted: true,
            speakerVolume: 0,
            micPermission: "unknown",
            whisperServerReady: true,
            whisperServerModel: "ggml-base.bin",
            whisperCliAvailable: true,
            activeSpeech: false,
            standbyActive: false,
            standbyError: null,
          } as T;
        }
        if (reqPath === "/api/voice/synthesize") {
          return {
            ok: true,
            engine: "elevenlabs-flash-v2.5",
            audioBase64: "",
            mimeType: "audio/mpeg",
            spokenText: "Halo",
            detectedLanguage: "id",
            error: null,
          } as T;
        }
        if (reqPath === "/api/updates/check") {
          return {
            update: {
              status: "update-available",
              track: "Stable",
              currentVersion: "0.1.0",
              latestVersion: "0.2.0",
              releaseUrl: "https://example.com/releases/0.2.0",
              releaseNotes: "VPS build",
              publishedAt: "2026-01-01T00:00:00.000Z",
              checkedAt: "2026-01-01T00:00:00.000Z",
              error: null,
            },
          } as T;
        }
        if (reqPath === "/api/settings/personal" && method === "GET") {
          return {
            settings: {
              language: "id",
              voiceCoordinatorAgentId: "remote-agent-99",
              voiceAssistantEnabled: true,
              voiceWakeWordEnabled: true,
              desktopNotifications: true,
              serverMuted: false,
              serverNotificationLevel: "mentions",
              launchAtLogin: true,
              quitGuard: "always",
              keepAwake: true,
            },
          } as T;
        }
        return {} as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: (cb) => {
        streamListeners.add(cb);
        return () => streamListeners.delete(cb);
      },
      promptForAdminPin: async () => {
        promptCount += 1;
        return "9876";
      },
      syncLocalPersonalSettings: async (patch) => {
        syncedPatches.push(patch);
      },
      voiceFallback: {
        voiceSpeak: async () => ({ ok: false, engine: "unavailable", error: "Local TTS unavailable" }),
        voiceStopSpeaking: async () => ({ ok: true }),
        voiceTranscribe: async () => ({ ok: false, transcript: "", engine: "none", error: null }),
        voiceGetStatus: async () => ({
          speakerMuted: false,
          speakerVolume: 75,
          micPermission: "granted",
          whisperServerReady: false,
          whisperServerModel: null,
          whisperCliAvailable: false,
          activeSpeech: false,
          standbyActive: true,
          standbyError: null,
        }),
        voiceSetClientSpeaking: async () => ({ ok: true }),
        voiceHudToggle: async () => ({ open: false }),
        voiceHudShow: async () => ({ open: true }),
        voiceHudHide: async () => ({ open: false }),
        voiceHudSetListening: async () => ({ ok: true }),
        voiceHudReportStandby: async () => ({ ok: true }),
        onVoiceHudTrigger: () => () => {},
        onVoiceHudSettingsSync: () => () => {},
        onVoiceSpeakingChanged: () => () => {},
      },
    });

    const browserEvents: Array<{ url: string; takeover: boolean; pipTabId: string | null }> = [];
    const offBrowser = api.onBrowserState((st) => {
      browserEvents.push({
        url: st.url,
        takeover: Boolean(st.tabs[0]?.takeoverActive),
        pipTabId: st.pipTabId,
      });
    });

    // 1. Admin PIN 403 triggers single prompt, caches PIN for session, and retries seamlessly
    const takeoverState = await api.browserSetTakeover(true, "vps-tab-1");
    assert.equal(takeoverState.tabs[0]?.takeoverActive, true);
    assert.equal(promptCount, 1);

    // 2. Subsequent privileged calls reuse cached PIN without re-prompting
    const recStart = await api.browserRecorderStart("vps-tab-1");
    assert.equal(recStart.tabs[0]?.recording, true);
    assert.equal(promptCount, 1);

    const recStop = await api.browserRecorderStop("vps-tab-1");
    assert.equal(recStop.actions.length, 1);
    assert.ok(recStop.playwrightScript.includes("#go"));

    // 3. Frame + input + non-crashing PiP toggle
    assert.ok(api.browserGetFrame);
    const frame = await api.browserGetFrame("vps-tab-1", 75);
    assert.equal(frame.dataUrl, "data:image/jpeg;base64,/9j/test");
    assert.equal(frame.width, 1280);

    assert.ok(api.browserSendInput);
    const inputRes = await api.browserSendInput("vps-tab-1", {
      type: "mouse",
      action: "click",
      x: 0.5,
      y: 0.25,
      normalized: true,
    });
    assert.equal(inputRes.ok, true);

    const pipOn = await api.browserTogglePip("vps-tab-1");
    assert.equal(pipOn.pipTabId, "vps-tab-1");
    assert.equal(pipOn.tabs[0]?.pipOpen, true);
    const pipOff = await api.browserTogglePip("vps-tab-1");
    assert.equal(pipOff.pipTabId, null);
    assert.equal(pipOff.tabs[0]?.pipOpen, false);

    // 4. browser.state.updated WS event forwards to onBrowserState
    for (const listener of streamListeners) {
      listener({
        type: "browser.state.updated",
        state: {
          open: true,
          url: "https://ws-updated.example.com",
          title: "WS Updated",
          loading: false,
          activeTabId: "vps-tab-1",
          pipTabId: null,
          tabs: [{ ...baseTab, url: "https://ws-updated.example.com", takeoverActive: true }],
        },
      });
    }
    assert.equal(browserEvents.at(-1)?.url, "https://ws-updated.example.com");
    assert.equal(browserEvents.at(-1)?.takeover, true);
    offBrowser();

    // 5. voiceGetStatus merges Mac mic/speaker/standby with VPS whisper flags
    const voiceStatus = await api.voiceGetStatus();
    assert.equal(voiceStatus.micPermission, "granted");
    assert.equal(voiceStatus.speakerVolume, 75);
    assert.equal(voiceStatus.standbyActive, true);
    assert.equal(voiceStatus.whisperServerReady, true);
    assert.equal(voiceStatus.whisperServerModel, "ggml-base.bin");
    assert.equal(voiceStatus.whisperCliAvailable, true);

    // 6. voiceSpeak falls back to POST /api/voice/synthesize (never /api/voice/speak)
    const speakRes = await api.voiceSpeak("Halo");
    assert.equal(speakRes.ok, true);
    assert.equal(
      calls.some((c) => c.path === "/api/voice/speak"),
      false,
    );
    assert.equal(
      calls.some((c) => c.path === "/api/voice/synthesize"),
      true,
    );

    // 7. checkForUpdates routes to VPS GET /api/updates/check
    const updateRes = await api.checkForUpdates();
    assert.equal(updateRes.status, "update-available");
    assert.equal(updateRes.latestVersion, "0.2.0");

    // 8. getPersonalSettings syncs HUD/voice/notification prefs while stripping voiceCoordinatorAgentId & Mac-only keys
    const fetchedPersonal = await api.getPersonalSettings();
    assert.equal(fetchedPersonal.voiceCoordinatorAgentId, "remote-agent-99");
    assert.equal(syncedPatches.length, 1);
    assert.equal(syncedPatches[0]?.voiceWakeWordEnabled, true);
    assert.equal(syncedPatches[0]?.serverNotificationLevel, "mentions");
    assert.equal("voiceCoordinatorAgentId" in (syncedPatches[0] ?? {}), false);
    assert.equal("launchAtLogin" in (syncedPatches[0] ?? {}), false);
    assert.equal("quitGuard" in (syncedPatches[0] ?? {}), false);
    assert.equal("keepAwake" in (syncedPatches[0] ?? {}), false);
  });

  it("syncs remote PersonalSettings into DesktopRemoteManager on WS connect and resets on local switch", async () => {
    const { writeFileSync } = await import("node:fs");
    const { DesktopRemoteManager } = await import("./remote-manager.js");

    const dir = makeTempDir("sapbot-g3-personal-sync-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.1.0",
      routinePollMs: 0,
    });

    const origWs = globalThis.WebSocket;
    class FakeSyncWs {
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor(public url: string) {
        queueMicrotask(() => {
          this.onopen?.();
          this.onmessage?.({ data: JSON.stringify({ type: "auth.ok" }) });
        });
      }
      send(): void {}
      close(): void {
        this.onclose?.();
      }
    }
    globalThis.WebSocket = FakeSyncWs as unknown as typeof WebSocket;

    const srv = http.createServer((req, res) => {
      if (req.url === "/api/descriptor" || req.url === "/api/environment") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            environmentId: "env-sync-1",
            name: "Sync VPS",
            mode: "vps",
            platform: "linux",
            version: "0.1.0",
            authConfigured: true,
          }),
        );
        return;
      }
      if (req.url === "/api/auth/ws-ticket") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ticket: "tkt-sync-1" }));
        return;
      }
      if (req.url === "/api/settings/personal") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            settings: {
              ...orchestrator.getPersonalSettings(),
              voiceCoordinatorAgentId: "vps-coord-1",
              voiceWakeWordEnabled: true,
              desktopNotifications: false,
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const addr = srv.address();
    assert.ok(addr && typeof addr === "object");

    writeFileSync(
      path.join(dir, "remote-servers.json"),
      JSON.stringify({
        activeServerId: "srv-sync",
        profiles: [
          {
            id: "srv-sync",
            name: "Sync VPS",
            url: `http://127.0.0.1:${addr.port}`,
            environmentId: "env-sync-1",
            mode: "vps",
            tokenPlain: "tok-sync",
            fallbackUrls: [],
            routeMode: "auto",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
      "utf8",
    );

    const mgr = new DesktopRemoteManager(dir, orchestrator);
    const observed: Array<string | null> = [];
    const off = mgr.onRemotePersonalSettings((settings) => {
      observed.push(settings?.voiceCoordinatorAgentId ?? null);
    });
    try {
      await mgr.activateServer("srv-sync");
      for (let i = 0; i < 40 && !mgr.getRemotePersonalSettings(); i += 1) {
        await new Promise((r) => setTimeout(r, 15));
      }
      const synced = mgr.getRemotePersonalSettings();
      assert.ok(synced);
      assert.equal(synced.voiceCoordinatorAgentId, "vps-coord-1");
      assert.equal(synced.voiceWakeWordEnabled, true);
      assert.equal(synced.desktopNotifications, false);
      assert.ok(observed.includes("vps-coord-1"));

      await mgr.activateServer("local");
      assert.equal(mgr.getRemotePersonalSettings(), null);
      assert.equal(observed.at(-1), null);
    } finally {
      off();
      mgr.dispose();
      orchestrator.dispose();
      db.close();
      globalThis.WebSocket = origWs;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("requests encoding=binary on /ws/remote-desktop, decodes binary SBRD frames, and keeps JSON fallback intact", async () => {
    const { writeFileSync } = await import("node:fs");
    const { DesktopRemoteManager } = await import("./remote-manager.js");

    const dir = makeTempDir("sapbot-rd-binary-ws-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.1.0",
      routinePollMs: 0,
    });

    const origWs = globalThis.WebSocket;
    class FakeRdWs {
      static instances: FakeRdWs[] = [];
      readyState = 1;
      binaryType = "blob";
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number; reason: string }) => void) | null = null;
      sent: unknown[] = [];
      constructor(public url: string) {
        FakeRdWs.instances.push(this);
        queueMicrotask(() => {
          this.onopen?.();
          this.onmessage?.({ data: JSON.stringify({ type: "auth.ok" }) });
        });
      }
      send(data: unknown): void {
        this.sent.push(data);
      }
      close(): void {
        this.readyState = 3;
        this.onclose?.({ code: 1000, reason: "" });
      }
    }
    globalThis.WebSocket = FakeRdWs as unknown as typeof WebSocket;

    const srv = http.createServer((req, res) => {
      if (req.url === "/api/descriptor" || req.url === "/api/environment") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            environmentId: "env-rd-bin-1",
            name: "RD Binary VPS",
            mode: "vps",
            platform: "linux",
            version: "0.1.0",
            authConfigured: true,
          }),
        );
        return;
      }
      if (req.url === "/api/auth/ws-ticket") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ticket: "tkt-rd-bin-1" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const addr = srv.address();
    assert.ok(addr && typeof addr === "object");

    writeFileSync(
      path.join(dir, "remote-servers.json"),
      JSON.stringify({
        activeServerId: "srv-rd-bin",
        profiles: [
          {
            id: "srv-rd-bin",
            name: "RD Binary VPS",
            url: `http://127.0.0.1:${addr.port}`,
            environmentId: "env-rd-bin-1",
            mode: "vps",
            tokenPlain: "tok-rd-bin",
            fallbackUrls: [],
            routeMode: "auto",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
      "utf8",
    );

    const mgr = new DesktopRemoteManager(dir, orchestrator);
    const frames: RemoteDesktopFrame[] = [];
    const states: Array<{
      state: string;
      ackOk?: boolean;
      ackSummary?: string | null;
      error?: string | null;
    }> = [];
    const offFrame = mgr.onRemoteDesktopFrame((frame) => {
      frames.push(frame);
    });
    const offState = mgr.onRemoteDesktopState((ev) => {
      states.push({ state: ev.state, ackOk: ev.ackOk, ackSummary: ev.ackSummary, error: ev.error });
    });

    try {
      await mgr.activateServer("srv-rd-bin");
      await mgr.startRemoteDesktopStream({
        sessionId: "rd-sess-1",
        displayId: "display-0",
        fps: 10,
        maxWidth: 1280,
        target: "host",
      });

      let rdWs: FakeRdWs | undefined;
      for (let i = 0; i < 40; i += 1) {
        rdWs = FakeRdWs.instances.find((ws) => ws.url.includes("/ws/remote-desktop"));
        if (rdWs && states.some((s) => s.state === "connected")) break;
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.ok(rdWs, "Expected /ws/remote-desktop WebSocket instance");
      const parsedUrl = new URL(rdWs.url);
      assert.equal(parsedUrl.pathname, "/ws/remote-desktop");
      assert.equal(parsedUrl.searchParams.get("encoding"), "binary");
      assert.equal(parsedUrl.searchParams.get("ticket"), "tkt-rd-bin-1");
      assert.equal(parsedUrl.searchParams.get("sessionId"), "rd-sess-1");
      assert.equal(parsedUrl.searchParams.get("displayId"), "display-0");
      assert.equal(parsedUrl.searchParams.get("fps"), "10");
      assert.equal(parsedUrl.searchParams.get("maxWidth"), "1280");
      assert.equal(parsedUrl.searchParams.get("target"), "host");
      assert.equal(rdWs.binaryType, "arraybuffer");

      const jpegPayload = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]).toString(
        "base64",
      );
      const frameUint8: RemoteDesktopFrame = {
        displayId: "display-0",
        width: 1280,
        height: 720,
        timestamp: "2026-11-23T06:50:00.001Z",
        imageBase64: jpegPayload,
        byteLength: 10,
      };
      const frameArrayBuffer: RemoteDesktopFrame = {
        ...frameUint8,
        timestamp: "2026-11-23T06:50:00.002Z",
      };
      const frameBuffer: RemoteDesktopFrame = {
        ...frameUint8,
        timestamp: "2026-11-23T06:50:00.003Z",
      };
      const legacyJsonFrame: RemoteDesktopFrame = {
        ...frameUint8,
        timestamp: "2026-11-23T06:50:00.004Z",
      };

      const encodedUint8 = encodeRemoteDesktopBinaryFrame(frameUint8);
      const encodedForAb = encodeRemoteDesktopBinaryFrame(frameArrayBuffer);
      const encodedArrayBuffer = encodedForAb.buffer.slice(
        encodedForAb.byteOffset,
        encodedForAb.byteOffset + encodedForAb.byteLength,
      );
      const encodedBuffer = Buffer.from(encodeRemoteDesktopBinaryFrame(frameBuffer));

      rdWs.onmessage?.({ data: encodedUint8 });
      rdWs.onmessage?.({ data: encodedArrayBuffer });
      rdWs.onmessage?.({ data: encodedBuffer });

      // Malformed SBRD packet must be ignored safely
      rdWs.onmessage?.({ data: new Uint8Array([0x53, 0x42, 0x52, 0x44, 0, 0, 0, 5]) });

      // Heartbeat pong and legacy JSON frame / ack / error fallback remain intact
      rdWs.onmessage?.({ data: "pong" });
      rdWs.onmessage?.({ data: JSON.stringify({ type: "frame", frame: legacyJsonFrame }) });
      rdWs.onmessage?.({ data: JSON.stringify({ type: "ack", ok: true, result: { summary: "clicked" } }) });
      rdWs.onmessage?.({ data: JSON.stringify({ type: "error", error: "Temporary capture failure" }) });

      assert.equal(frames.length, 4);
      assert.deepEqual(frames[0], frameUint8);
      assert.deepEqual(frames[1], frameArrayBuffer);
      assert.deepEqual(frames[2], frameBuffer);
      assert.deepEqual(frames[3], legacyJsonFrame);

      assert.ok(
        states.some((s) => s.state === "connected" && s.ackOk === true && s.ackSummary === "clicked"),
      );
      assert.ok(states.some((s) => s.state === "error" && s.error === "Temporary capture failure"));
    } finally {
      offFrame();
      offState();
      mgr.dispose();
      orchestrator.dispose();
      db.close();
      globalThis.WebSocket = origWs;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("enforces transport guard, EnvironmentId/version/paused checks, remote logout on removeProfile, and local IPC device revocation", async () => {
    const { DesktopRemoteManager } = await import("./remote-manager.js");
    const { registerIpcHandlers } = await import("./ipc.js");
    const { DESKTOP_AUTH_IPC_CHANNELS } = await import("../shared/desktop-api.js");
    const { buildPairingUrl } = await import("@sapbot/contracts");

    let descriptorPaused = false;
    let descriptorVersion = "0.13.0";
    let revokeHttpCalls = false;
    const seenRequests: Array<{ method: string; url: string; auth?: string }> = [];

    const server = http.createServer((req, res) => {
      seenRequests.push({
        method: req.method ?? "GET",
        url: req.url ?? "",
        auth: typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
      });

      if (req.url === "/api/descriptor") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            environmentId: "env-vps-real",
            name: "SapBot Cloud",
            mode: "vps",
            platform: "linux",
            version: descriptorVersion,
            paused: descriptorPaused,
            authConfigured: true,
          }),
        );
        return;
      }
      if (req.url === "/api/info") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            hostName: "SapBot Cloud",
            port: 4820,
            primaryUrl: "http://127.0.0.1",
            environmentId: "env-vps-real",
            currentDeviceId: "dev-mac-1",
          }),
        );
        return;
      }
      if (req.url === "/api/auth/logout" && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ loggedOut: true, deviceId: "dev-mac-1" }));
        return;
      }
      if (req.url === "/api/agents") {
        if (revokeHttpCalls) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Device access revoked" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ agents: [] }));
        return;
      }
      if (req.url === "/api/auth/ws-ticket" && req.method === "POST") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ticket: "sbwt_ok", expiresAt: "2026-12-01T00:00:00Z", ttlSeconds: 30 }));
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const loopbackUrl = `http://127.0.0.1:${addr.port}`;

    const origWs = globalThis.WebSocket;
    class StubWs {
      static readonly OPEN = 1;
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number; reason: string }) => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.());
      }
      send(): void {}
      close(): void {}
    }
    globalThis.WebSocket = StubWs as unknown as typeof WebSocket;

    const dir = makeTempDir("sapbot-pairing-compat-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.1.0",
      routinePollMs: 0,
    });
    const bridge = new HostBridgeServer({ orchestrator, port: 0, mode: "local", version: "0.1.0" });
    const mgr = new DesktopRemoteManager(dir, orchestrator);
    const ipcCtrl = registerIpcHandlers({
      getMainWindow: () => null,
      orchestrator,
      bridge,
      remoteManager: mgr,
      appInfo: {
        name: "SapBot",
        version: "0.1.0",
        platform: "darwin",
        workspaceRoot: path.join(dir, "ws"),
        dbPath: path.join(dir, "sapbot.db"),
      },
    });

    try {
      // 1. Public cleartext HTTP is blocked before touching network
      await assert.rejects(
        () =>
          mgr.connectWithCredentials({
            url: "http://public-vps.example.com:4820",
            username: "owner",
            password: "password123",
          }),
        /Unencrypted HTTP to public host/,
      );
      assert.equal(seenRequests.length, 0);

      // 2. EnvironmentId mismatch in sapbot://pair link is rejected
      const mismatchedPair = buildPairingUrl({
        url: loopbackUrl,
        token: "sapbot_tok_test",
        name: "Expected Other Server",
        environmentId: "env-expected-different",
      });
      await assert.rejects(
        () => mgr.connectWithToken({ urlOrPairingUrl: mismatchedPair, activate: false }),
        /Environment mismatch/,
      );

      // 3. Paused host bridge is rejected clearly on pairing
      descriptorPaused = true;
      await assert.rejects(
        () =>
          mgr.connectWithToken({
            urlOrPairingUrl: loopbackUrl,
            token: "sapbot_tok_test",
            activate: false,
          }),
        /currently paused/,
      );
      descriptorPaused = false;

      // 4. Valid pairing succeeds, reports versionWarning on probeProfile (0.12.0 vs 0.13.0), and activates
      const validPair = buildPairingUrl({
        url: loopbackUrl,
        token: "sapbot_tok_live",
        name: "SapBot Cloud",
        environmentId: "env-vps-real",
      });
      const connected = await mgr.connectWithToken({
        urlOrPairingUrl: validPair,
        activate: true,
      });
      const probe = await mgr.probeProfile(connected.profile.id);
      assert.equal(probe.reachable, true);
      assert.ok(probe.versionWarning?.includes("v0.13.0"));

      descriptorVersion = "0.12.0";
      const exactProbe = await mgr.probeProfile(connected.profile.id);
      assert.equal(exactProbe.versionWarning, null);

      // 5. Remote 401 Device access revoked flips connection state to error immediately
      revokeHttpCalls = true;
      await assert.rejects(
        () => mgr.httpRequest({ method: "GET", path: "/api/agents" }),
        /Device access revoked/,
      );
      const errState = mgr.getConnectionState();
      assert.equal(errState.status, "error");
      assert.ok(errState.lastError?.includes("Device access revoked"));

      // 6. removeProfile calls POST /api/auth/logout with Bearer token before deleting profile
      const remRes = await mgr.removeProfile(connected.profile.id);
      assert.equal(remRes.removed, true);
      assert.equal(remRes.activeServerId, "local");
      const logoutCall = seenRequests.find((r) => r.url === "/api/auth/logout" && r.method === "POST");
      assert.ok(logoutCall);
      assert.equal(logoutCall.auth, "Bearer sapbot_tok_live");

      // 6b. Legacy saved profile with unencrypted public http:// skips remote logout without leaking token, while still deleting locally
      const legacyDir = makeTempDir("sapbot-legacy-public-http-");
      const { writeFileSync } = await import("node:fs");
      writeFileSync(
        path.join(legacyDir, "remote-servers.json"),
        JSON.stringify(
          {
            version: 1,
            activeServerId: "local",
            profiles: [
              {
                id: "srv_legacy_http",
                name: "Legacy Public HTTP VPS",
                url: "http://legacy-public.example.com:4820",
                fallbackUrls: [],
                routeMode: "auto",
                hasAdminPin: false,
                lastConnectedAt: null,
                tokenPlain: "sapbot_legacy_secret_token",
              },
            ],
          },
          null,
          2,
        ),
        "utf8",
      );
      const origFetch = globalThis.fetch;
      const leakedFetchUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        leakedFetchUrls.push(String(input));
        return new Response("{}", { status: 200 });
      }) as typeof fetch;
      const legacyMgr = new DesktopRemoteManager(legacyDir, orchestrator);
      try {
        assert.equal(legacyMgr.listProfiles().profiles.length, 1);
        await assert.rejects(
          () => legacyMgr.fetchFullBackupZip({ profileId: "srv_legacy_http" }),
          /Unencrypted HTTP to public host/,
        );
        assert.equal(leakedFetchUrls.length, 0);

        const legacyRem = await legacyMgr.removeProfile("srv_legacy_http");
        assert.equal(legacyRem.removed, true);
        assert.equal(leakedFetchUrls.length, 0);
        assert.equal(legacyMgr.listProfiles().profiles.length, 0);
      } finally {
        globalThis.fetch = origFetch;
        legacyMgr.dispose();
      }

      // 7. Local Mac IPC device approval & revocation lifecycle
      const user = db.createAuthUser({ username: "owner", password: "OwnerPassword123!" });
      const createdDev = db.createAuthDeviceSession({
        userId: user.id,
        deviceName: "Owner iPhone",
        platform: "ios",
        lastIp: "192.168.1.25",
        status: "pending",
      });

      const setPolicyHandler = ipcHandlers.get(DESKTOP_AUTH_IPC_CHANNELS.setPolicy);
      const listHandler = ipcHandlers.get(DESKTOP_AUTH_IPC_CHANNELS.listDevices);
      const approveHandler = ipcHandlers.get(DESKTOP_AUTH_IPC_CHANNELS.approveDevice);
      const revokeHandler = ipcHandlers.get(DESKTOP_AUTH_IPC_CHANNELS.revokeDevice);
      assert.ok(setPolicyHandler && listHandler && approveHandler && revokeHandler);

      assert.deepEqual(await setPolicyHandler({}, true), { requireApproval: true });
      const listed = (await listHandler({})) as {
        devices: Array<{ id: string; status: string }>;
        requireApproval: boolean;
      };
      assert.equal(listed.requireApproval, true);
      assert.equal(listed.devices[0]?.id, createdDev.device.id);
      assert.equal(listed.devices[0]?.status, "pending");

      const approved = (await approveHandler({}, createdDev.device.id)) as { status: string };
      assert.equal(approved.status, "active");
      assert.ok(db.authenticateDeviceToken(createdDev.token));

      const revoked = (await revokeHandler({}, createdDev.device.id)) as { status: string };
      assert.equal(revoked.status, "revoked");
      assert.equal(db.authenticateDeviceToken(createdDev.token), null);
    } finally {
      ipcCtrl.dispose();
      mgr.dispose();
      orchestrator.dispose();
      db.close();
      globalThis.WebSocket = origWs;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("positions Voice HUD on the active cursor display across multiple monitors with primary fallback", async () => {
    const { resolveVoiceHudPlacement } = await import("./desktop-hud.js");
    const primary = { workArea: { x: 0, y: 25, width: 1512, height: 957 } };
    const secondary = { workArea: { x: 1512, y: 0, width: 2560, height: 1415 } };

    const onSecondary = resolveVoiceHudPlacement(
      { x: 2100, y: 400 },
      (pt) => (pt.x >= 1512 ? secondary : primary),
      () => primary,
      568,
      424,
    );
    assert.equal(onSecondary.x, Math.round(1512 + (2560 - 568) / 2));
    assert.equal(onSecondary.y, 42);

    const fallback = resolveVoiceHudPlacement(
      null,
      () => undefined,
      () => primary,
      568,
      424,
    );
    assert.equal(fallback.x, Math.round((1512 - 568) / 2));
    assert.equal(fallback.y, 67);
  });

  it("Wave 4: EmbeddedBrowserManager hardens PiP flags & exits HTML5 fullscreen, security-helpers gates attachment downloads, and removeMessageAttachment preserves text", async () => {
    const { EmbeddedBrowserManager } = await import("./embedded-browser.js");
    const { authorizeMediaPaths, isAllowedMediaFile } = await import("./security-helpers.js");

    MockBrowserWindow.allWindows.length = 0;
    const mainWin = new MockBrowserWindow({ width: 1200, height: 800 });
    const browserMgr = new EmbeddedBrowserManager(mainWin as unknown as import("electron").BrowserWindow);
    const opened = await browserMgr.open("https://example.com", { x: 10, y: 10, width: 400, height: 300 });
    assert.equal(opened.open, true);

    const pipState = browserMgr.togglePip();
    assert.ok(pipState.pipTabId);
    const pipWin = MockBrowserWindow.allWindows.at(-1);
    assert.ok(pipWin && pipWin !== mainWin);
    assert.equal(pipWin.options.fullscreenable, false);
    assert.equal(pipWin.options.maximizable, false);
    assert.equal(pipWin.options.minimizable, false);
    if (process.platform === "darwin") {
      assert.equal(pipWin.options.type, "panel");
      assert.equal(pipWin.options.hiddenInMissionControl, true);
      assert.equal(pipWin.options.excludedFromShownWindowsMenu, true);
    }

    // Toggle back to docked & verify enter-html-full-screen exits fullscreen inside page
    browserMgr.togglePip();
    const tabView = mainWin.contentView.children[0] as MockWebContentsView | undefined;
    assert.ok(tabView);
    const executedScripts: string[] = [];
    tabView.webContents.executeJsImpl = async (script) => {
      executedScripts.push(script);
      return true;
    };
    tabView.webContents.emit("enter-html-full-screen");
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(
      executedScripts.some((s) => s.includes("exitFullscreen")),
      "embedded WebContentsView should immediately exit HTML5 fullscreen",
    );
    browserMgr.close();

    // security-helpers download gating
    const dlDir = makeTempDir("sapbot-dl-sec-");
    const { writeFileSync } = await import("node:fs");
    const txtPath = path.join(dlDir, "notes.txt");
    const htmlPath = path.join(dlDir, "evil.html");
    const vaultPath = path.join(dlDir, "sapbot.db.vault-key");
    writeFileSync(txtPath, "hello");
    writeFileSync(htmlPath, "<script>alert(1)</script>");
    writeFileSync(vaultPath, "secret");
    authorizeMediaPaths([txtPath, htmlPath, vaultPath]);

    assert.equal(await isAllowedMediaFile(txtPath, dlDir), null);
    assert.ok(await isAllowedMediaFile(txtPath, dlDir, { allowDownloads: true }));
    assert.equal(await isAllowedMediaFile(htmlPath, dlDir, { allowDownloads: true }), null);
    assert.equal(await isAllowedMediaFile(vaultPath, dlDir, { allowDownloads: true }), null);

    // removeMessageAttachment preserves message text & sibling attachments locally and over HTTP
    const dbDir = makeTempDir("sapbot-remove-att-");
    const db = new SapBotDatabase(path.join(dbDir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dbDir, "ws"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: ws, mode: "local" });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    try {
      const info = await bridge.start();
      const { agent, defaultThread } = db.createAgent({
        name: "MediaKeeper",
        role: "Ops",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "",
        workspacePath: path.join(ws.sharedRoot, "media-keeper"),
        permissionMode: "workspace-only",
      });
      const keepPath = path.join(ws.sharedRoot, "report.txt");
      const dropPath = path.join(ws.sharedRoot, "temp.png");
      writeFileSync(keepPath, "important report");
      writeFileSync(dropPath, "fake-png");
      const msg = db.createMessage({
        agentId: agent.id,
        threadId: defaultThread.id,
        role: "assistant",
        content: "Keep this explanation text.",
        attachments: [
          { id: "att-keep", name: "report.txt", path: keepPath, mimeType: "text/plain", sizeBytes: 16 },
          { id: "att-drop", name: "temp.png", path: dropPath, mimeType: "image/png", sizeBytes: 8 },
        ],
        status: "completed",
      });

      const localOutcome = orchestrator.removeMessageAttachment(msg.id, "att-drop");
      assert.equal(localOutcome.deleted, false);
      assert.equal(localOutcome.updated?.content, "Keep this explanation text.");
      assert.deepEqual(
        localOutcome.updated?.attachments.map((a) => a.id),
        ["att-keep"],
      );

      const baseUrl = `http://127.0.0.1:${info.port}`;
      const delRes = await fetch(`${baseUrl}/api/messages/${msg.id}/attachments/att-keep`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(delRes.status, 200);
      const delJson = (await delRes.json()) as {
        updated: { content: string; attachments: unknown[] } | null;
        deleted: boolean;
      };
      assert.equal(delJson.deleted, false);
      assert.equal(delJson.updated?.content, "Keep this explanation text.");
      assert.equal(delJson.updated?.attachments.length, 0);

      // Attachment download over HTTP /api/media?download=1
      const dlRes = await fetch(`${baseUrl}/api/media?download=1&path=${encodeURIComponent(keepPath)}`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(dlRes.status, 200);
      assert.match(dlRes.headers.get("content-disposition") ?? "", /attachment; filename="report\.txt"/);
      assert.equal(await dlRes.text(), "important report");
    } finally {
      await bridge.stop();
      await orchestrator.disposeAsync();
      db.close();
    }
  });

  it("validates canonical channel attachment paths in IPC and stages OS-picked files safely", async () => {
    const baseDir = makeTempDir("sapbot-ipc-ch-att-");
    const dbDir = path.join(baseDir, "state");
    const wsRoot = path.join(baseDir, "workspaces");
    const outsideDir = path.join(baseDir, "outside");
    const { mkdirSync, realpathSync, symlinkSync, writeFileSync } = await import("node:fs");
    mkdirSync(dbDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const db = new SapBotDatabase(path.join(dbDir, "sapbot.db"));
    const ws = new WorkspaceManager(wsRoot);
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      mode: "local",
      routinePollMs: 0,
    });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    try {
      const excludedDir = path.join(outsideDir, "excluded");
      mkdirSync(excludedDir, { recursive: true });
      const agent = orchestrator.createAgent({
        name: "ChannelGuard",
        role: "Reviewer",
        accent: "sky",
        providerId: "openai",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      orchestrator.updateAgent({ id: agent.id, excludedFolders: [excludedDir] });
      const channel = orchestrator.createChannel({
        name: "SecReview",
        topic: "Check channel IPC paths",
        instructions: "",
        memberAgentIds: [agent.id],
      });

      const tmpDir = path.join(ws.sharedRoot, ".tmp-attachments");
      const dataDir = path.join(ws.sharedRoot, "Data");
      mkdirSync(tmpDir, { recursive: true });
      mkdirSync(dataDir, { recursive: true });

      const stagedPng = path.join(tmpDir, "ok.png");
      const secretOutside = path.join(outsideDir, "ssh-key.txt");
      const symlinkToOutside = path.join(tmpDir, "symlink-leak.png");
      const internalData = path.join(dataDir, "internal.txt");
      const pickedDesktopPng = path.join(outsideDir, "picked.png");
      const pickedExcludedPng = path.join(excludedDir, "secret.png");

      writeFileSync(stagedPng, "png-ok");
      writeFileSync(secretOutside, "private-key");
      writeFileSync(internalData, "internal-data");
      writeFileSync(pickedDesktopPng, "picked-png");
      writeFileSync(pickedExcludedPng, "excluded-png");
      symlinkSync(secretOutside, symlinkToOutside);

      const { filterSafeChannelPreviewPaths, resolveChannelAttachmentPathsForIpc } = await import("./ipc.js");
      const { authorizePickedAttachmentPaths } = await import("./security-helpers.js");

      // Valid staged file inside Shared/.tmp-attachments passes and canonicalizes
      const okResolved = resolveChannelAttachmentPathsForIpc(orchestrator, channel.id, undefined, [
        stagedPng,
      ]);
      assert.deepEqual(okResolved, [realpathSync(stagedPng)]);

      // Arbitrary outside path without OS picker is rejected
      assert.throws(() => {
        resolveChannelAttachmentPathsForIpc(orchestrator, channel.id, undefined, [secretOutside]);
      }, /outside authorized directories/i);

      // Symlink inside .tmp-attachments pointing outside is rejected before storage
      assert.throws(() => {
        resolveChannelAttachmentPathsForIpc(orchestrator, channel.id, undefined, [symlinkToOutside]);
      }, /outside authorized directories/i);

      // Shared/Data internal path is rejected
      assert.throws(() => {
        resolveChannelAttachmentPathsForIpc(orchestrator, channel.id, undefined, [internalData]);
      }, /protected SapBot internal or system file/i);

      // Preview filter strips outside/symlink/protected paths
      assert.deepEqual(
        filterSafeChannelPreviewPaths(
          [stagedPng, secretOutside, symlinkToOutside, internalData],
          ws.sharedRoot,
        ),
        [realpathSync(stagedPng)],
      );

      // Explicit OS picker authorization stages external picked file safely into .tmp-attachments
      authorizePickedAttachmentPaths([pickedDesktopPng, pickedExcludedPng]);
      const stagedFromPick = resolveChannelAttachmentPathsForIpc(orchestrator, channel.id, undefined, [
        pickedDesktopPng,
      ]);
      assert.equal(stagedFromPick.length, 1);
      assert.ok(stagedFromPick[0]?.startsWith(realpathSync(tmpDir)));

      // Picked file inside an agent's excludedFolders is still rejected rather than copied to Shared/.tmp-attachments
      assert.throws(() => {
        resolveChannelAttachmentPathsForIpc(orchestrator, channel.id, undefined, [pickedExcludedPng]);
      }, /excluded folder/i);
    } finally {
      await bridge.stop();
      await orchestrator.disposeAsync();
      db.close();
    }
  });
});
