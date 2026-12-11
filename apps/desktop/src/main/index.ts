import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { IPC_CHANNELS, type PersonalSettings } from "@sapbot/contracts";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "@sapbot/core";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  Menu,
  Notification,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  type Session,
  safeStorage,
  shell,
  systemPreferences,
} from "electron";
import type { AppInfo } from "../shared/desktop-api.js";
import { resolveDesktopPaths } from "./app-paths.js";
import { DesktopHudManager } from "./desktop-hud.js";
import { EmbeddedBrowserManager } from "./embedded-browser.js";
import { type RegisteredIpcController, registerIpcHandlers } from "./ipc.js";
import { DesktopRemoteManager } from "./remote-manager.js";
import { hardenAppWebContents, isAllowedMediaFile, isTrustedAppUrl } from "./security-helpers.js";

const desktopPaths = resolveDesktopPaths({
  isPackaged: app.isPackaged,
  appDataDir: app.getPath("appData"),
  defaultUserDataDir: app.getPath("userData"),
});
if (app.getPath("userData") !== desktopPaths.userDataDir) {
  app.setPath("userData", desktopPaths.userDataDir);
}
if (!process.env.SAPBOT_DATA_DIR?.trim()) {
  process.env.SAPBOT_DATA_DIR = desktopPaths.userDataDir;
}

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD_PATH = path.join(CURRENT_DIR, "../preload/index.cjs");

function resolveDesktopIconPath(): string | undefined {
  const candidates =
    process.platform === "win32"
      ? [
          path.resolve(CURRENT_DIR, "../../resources/icon.ico"),
          path.join(process.resourcesPath ?? "", "icon.ico"),
          path.resolve(CURRENT_DIR, "../../resources/icon.png"),
          path.join(process.resourcesPath ?? "", "icon.png"),
        ]
      : [
          path.resolve(CURRENT_DIR, "../../resources/icon.png"),
          path.join(process.resourcesPath ?? "", "icon.png"),
        ];
  return candidates.find((p) => p && existsSync(p));
}

let mainWindow: BrowserWindow | null = null;
let database: SapBotDatabase | null = null;
let orchestrator: SapBotOrchestrator | null = null;
let bridgeServer: HostBridgeServer | null = null;
let remoteManager: DesktopRemoteManager | null = null;
let hudManager: DesktopHudManager | null = null;
let ipcController: RegisteredIpcController | null = null;
let unsubscribeNotifications: (() => void) | null = null;
let powerSaveId: number | null = null;
let powerSaveMode: "prevent-app-suspension" | "prevent-display-sleep" | null = null;
let isMacScreenLocked = false;
const CMD_Q_CONFIRM_WINDOW_MS = 4_000;

let isQuitting = false;
let lastQuitAttemptAt = 0;
let quitDialogOpen = false;
let lastAppliedLaunchAtLogin: boolean | null = null;

function ensureMacDockVisible(): void {
  if (
    process.platform === "darwin" &&
    process.env.SAPBOT_HEADLESS_SMOKE !== "1" &&
    process.env.SAPBOT_WINDOW_SMOKE !== "1" &&
    app.dock &&
    typeof app.dock.show === "function"
  ) {
    try {
      void Promise.resolve(app.dock.show()).catch(() => {});
    } catch {
      // Best-effort Dock visibility
    }
  }
}

function readBootAttempts(markerPath: string): number {
  try {
    if (!existsSync(markerPath)) return 0;
    const raw = JSON.parse(readFileSync(markerPath, "utf8")) as { crashes?: number };
    return typeof raw.crashes === "number" ? raw.crashes : 0;
  } catch {
    return 0;
  }
}

function writeBootAttempts(markerPath: string, crashes: number): void {
  try {
    mkdirSync(path.dirname(markerPath), { recursive: true });
    writeFileSync(markerPath, JSON.stringify({ crashes, updatedAt: new Date().toISOString() }), "utf8");
  } catch {
    // Best-effort boot guard marker
  }
}

function installMacApplicationMenu(appName: string): void {
  if (process.platform !== "darwin") return;
  try {
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: appName,
        submenu: [
          { role: "about", label: `About ${appName}` },
          { type: "separator" },
          { role: "hide", label: `Hide ${appName}` },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit", label: `Quit ${appName}` },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "Window",
        submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } catch {
    // Ignore menu setup failures in stripped/test environments
  }
}

function focusMainWindow(agentId?: string): void {
  ensureMacDockVisible();
  if ((!mainWindow || mainWindow.isDestroyed()) && orchestrator) {
    mainWindow = createWindow(true);
    if (agentId) {
      const targetWin = mainWindow;
      targetWin.webContents.once("did-finish-load", () => {
        if (!targetWin.isDestroyed()) {
          targetWin.webContents.send(IPC_CHANNELS.hudFocusAgentEvent, agentId);
        }
      });
    }
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    if (agentId) {
      mainWindow.webContents.send(IPC_CHANNELS.hudFocusAgentEvent, agentId);
    }
  }
}

function handlePowerStateChange(): void {
  if (!isQuitting && orchestrator) {
    syncOsBehaviors(orchestrator.getPersonalSettings());
  }
}

function handleSystemResume(): void {
  handlePowerStateChange();
  if (!isQuitting) {
    remoteManager?.handleSystemResume();
  }
}

function handleLockScreen(): void {
  isMacScreenLocked = true;
}

function handleUnlockScreen(): void {
  isMacScreenLocked = false;
  handleSystemResume();
}

function syncOsBehaviors(settings: PersonalSettings): void {
  hudManager?.syncWithSettings(settings);
  try {
    nativeTheme.themeSource = settings.appearanceMode;
    const isLight =
      settings.appearanceMode === "light" ||
      (settings.appearanceMode === "system" && !nativeTheme.shouldUseDarkColors);
    if (mainWindow && !mainWindow.isDestroyed()) {
      const transparent = process.platform === "darwin" && Boolean(settings.transparentWindow);
      mainWindow.setBackgroundColor(transparent ? "#00000000" : isLight ? "#ECEEF2" : "#08090A");
      if (process.platform === "darwin" && typeof mainWindow.setVibrancy === "function") {
        mainWindow.setVibrancy(transparent ? "under-window" : null);
      }
    }
  } catch {
    // Ignore nativeTheme errors in headless smoke environments
  }
  try {
    const onBattery = powerMonitor.isOnBatteryPower?.() ?? false;
    const hasActiveRdSession = (orchestrator?.remoteDesktop.listSessions().length ?? 0) > 0;
    const rdEnabled = orchestrator?.getServerSettings().remoteDesktopEnabled ?? false;
    const allowOnCurrentPower = !onBattery || settings.keepAwakeOnBattery;
    const shouldKeepAwake = (settings.keepAwake && allowOnCurrentPower) || hasActiveRdSession;
    const desiredMode: "prevent-app-suspension" | "prevent-display-sleep" =
      hasActiveRdSession || (rdEnabled && settings.keepAwake && allowOnCurrentPower)
        ? "prevent-display-sleep"
        : "prevent-app-suspension";

    if (shouldKeepAwake) {
      if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId) && powerSaveMode !== desiredMode) {
        powerSaveBlocker.stop(powerSaveId);
        powerSaveId = null;
        powerSaveMode = null;
      }
      if (powerSaveId === null || !powerSaveBlocker.isStarted(powerSaveId)) {
        powerSaveId = powerSaveBlocker.start(desiredMode);
        powerSaveMode = desiredMode;
      }
    } else if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
      powerSaveBlocker.stop(powerSaveId);
      powerSaveId = null;
      powerSaveMode = null;
    }
  } catch {
    // Ignore powerSaveBlocker errors on headless CI environments
  }

  if (
    (process.platform === "darwin" || process.platform === "win32") &&
    process.env.SAPBOT_HEADLESS_SMOKE !== "1" &&
    process.env.SAPBOT_WINDOW_SMOKE !== "1" &&
    lastAppliedLaunchAtLogin !== settings.launchAtLogin
  ) {
    lastAppliedLaunchAtLogin = settings.launchAtLogin;
    try {
      app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin });
    } catch {
      // Ignore login item permission errors in unsigned dev builds
    }
  }
}

const cspInstalledSessions = new WeakSet<Session>();

function ensureDesktopCspHeaders(ses: Session): void {
  if (cspInstalledSessions.has(ses)) return;
  cspInstalledSessions.add(ses);

  ses.webRequest.onHeadersReceived((details, callback) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    let isDevOrigin = false;
    let devWsOrigin = "";
    if (devUrl) {
      try {
        const parsedDevUrl = new URL(devUrl);
        isDevOrigin = new URL(details.url).origin === parsedDevUrl.origin;
        devWsOrigin = parsedDevUrl.origin.replace(/^http/, "ws");
      } catch {
        isDevOrigin = false;
      }
    }
    if (!details.url.startsWith("file://") && !isDevOrigin) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    const csp = isDevOrigin
      ? `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: file: sapbot-media:; media-src 'self' data: blob: file: sapbot-media:; font-src 'self' data:; frame-src 'self' data: blob:; connect-src 'self' sapbot-media: ${devWsOrigin}`
      : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: file: sapbot-media:; media-src 'self' data: blob: file: sapbot-media:; font-src 'self' data:; frame-src 'self' data: blob:; connect-src 'self' sapbot-media:";

    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [csp],
      },
    });
  });

  const rendererIndexPath = path.join(CURRENT_DIR, "../renderer/index.html");
  ses.setPermissionCheckHandler((webContents, permission) => {
    const requestingUrl = webContents?.getURL() ?? "";
    if (!requestingUrl || !isTrustedAppUrl(requestingUrl, rendererIndexPath)) {
      return false;
    }
    if (
      permission === "media" ||
      permission === "display-capture" ||
      permission === "notifications" ||
      permission === "clipboard-read" ||
      permission === "clipboard-sanitized-write"
    ) {
      if (process.platform === "darwin" && permission === "media") {
        try {
          const status = systemPreferences.getMediaAccessStatus("microphone");
          return status === "granted" || status === "not-determined";
        } catch {
          return true;
        }
      }
      return true;
    }
    return false;
  });

  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    const requestingUrl = webContents?.getURL() ?? "";
    if (!requestingUrl || !isTrustedAppUrl(requestingUrl, rendererIndexPath)) {
      callback(false);
      return;
    }
    if (permission === "media") {
      if (process.platform === "darwin") {
        try {
          const status = systemPreferences.getMediaAccessStatus("microphone");
          if (status === "granted") {
            callback(true);
            return;
          }
          if (status === "denied" || status === "restricted") {
            callback(false);
            return;
          }
          void systemPreferences
            .askForMediaAccess("microphone")
            .then((granted) => callback(granted))
            .catch(() => callback(false));
          return;
        } catch {
          callback(true);
          return;
        }
      }
      callback(true);
      return;
    }
    if (
      permission === "display-capture" ||
      permission === "notifications" ||
      permission === "clipboard-read" ||
      permission === "clipboard-sanitized-write"
    ) {
      callback(true);
      return;
    }
    callback(false);
  });

  if (typeof ses.setDisplayMediaRequestHandler === "function") {
    ses.setDisplayMediaRequestHandler(
      (request, callback) => {
        const frameUrl = request.frame?.url ?? "";
        if (!frameUrl || !isTrustedAppUrl(frameUrl, rendererIndexPath)) {
          callback({});
          return;
        }
        void desktopCapturer
          .getSources({ types: ["screen"] })
          .then((sources) => {
            const primaryScreen = sources[0];
            if (!primaryScreen) {
              callback({});
              return;
            }
            callback({ video: primaryScreen, audio: "loopback" });
          })
          .catch(() => {
            callback({});
          });
      },
      { useSystemPicker: false },
    );
  }
}

function createWindow(show = true): BrowserWindow {
  const initialSettings = orchestrator?.getPersonalSettings();
  if (initialSettings) {
    try {
      nativeTheme.themeSource = initialSettings.appearanceMode;
    } catch {
      // Ignore nativeTheme errors in headless smoke environments
    }
  }
  const initialIsLight =
    initialSettings?.appearanceMode === "light" ||
    (initialSettings?.appearanceMode === "system" && !nativeTheme.shouldUseDarkColors);
  const initialTransparent = process.platform === "darwin" && Boolean(initialSettings?.transparentWindow);

  const desktopIconPath = resolveDesktopIconPath();
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    show,
    title: desktopPaths.appName,
    ...(desktopIconPath ? { icon: desktopIconPath } : {}),
    transparent: initialTransparent,
    ...(process.platform === "darwin" && initialTransparent ? { vibrancy: "under-window" } : {}),
    backgroundColor: initialTransparent ? "#00000000" : initialIsLight ? "#ECEEF2" : "#08090A",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: process.platform === "darwin" ? { x: 16, y: 16 } : undefined,
    webPreferences: {
      preload: PRELOAD_PATH,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  const rendererIndexPath = path.join(CURRENT_DIR, "../renderer/index.html");
  ensureDesktopCspHeaders(win.webContents.session);
  hardenAppWebContents(win.webContents, rendererIndexPath, shell);

  const browserManager = new EmbeddedBrowserManager(win);
  ipcController?.attachBrowserManager(browserManager);

  win.on("close", (event) => {
    if (
      !isQuitting &&
      (process.platform === "darwin" || process.platform === "win32") &&
      process.env.SAPBOT_WINDOW_SMOKE !== "1" &&
      orchestrator?.getPersonalSettings().keepRunningInBackground
    ) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on("closed", () => {
    ipcController?.attachBrowserManager(null);
    browserManager.close();
    mainWindow = null;
  });

  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    void win.loadURL(rendererUrl);
  } else {
    void win.loadFile(rendererIndexPath);
  }

  return win;
}

async function bootstrap(): Promise<void> {
  const desktopIconPath = resolveDesktopIconPath();
  if (process.platform === "darwin" && app.dock && desktopIconPath) {
    try {
      app.dock.setIcon(nativeImage.createFromPath(desktopIconPath));
    } catch {
      // Best-effort Dock icon assignment
    }
  }
  ensureMacDockVisible();
  const userDataDir = desktopPaths.userDataDir;
  const bootMarkerPath = path.join(userDataDir, ".boot-recovery.json");
  const isSmoke = process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1";
  const priorBootCrashes = isSmoke ? 0 : readBootAttempts(bootMarkerPath);
  const recoverySafeMode = !isSmoke && priorBootCrashes >= 3;
  if (!isSmoke) {
    writeBootAttempts(bootMarkerPath, priorBootCrashes + 1);
  }
  const dbPath = path.join(userDataDir, "sapbot.db");
  const workspaceRoot = desktopPaths.workspaceRoot;

  database = new SapBotDatabase(dbPath, {
    vaultKeyProtector: {
      isAvailable: () => {
        try {
          return safeStorage.isEncryptionAvailable();
        } catch {
          return false;
        }
      },
      protect: (plaintext) => safeStorage.encryptString(plaintext.toString("hex")).toString("base64"),
      unprotect: (sealed) => {
        const hex = safeStorage.decryptString(Buffer.from(sealed, "base64"));
        return Buffer.from(hex, "hex");
      },
    },
  });
  const workspaceManager = new WorkspaceManager(workspaceRoot);

  orchestrator = new SapBotOrchestrator({
    db: database,
    workspaceManager,
    mode: "local",
    version: app.getVersion(),
    isScreenLocked: () => isMacScreenLocked,
    hasScreenCaptureAccess: () => {
      if (process.platform !== "darwin") return true;
      try {
        return systemPreferences.getMediaAccessStatus("screen") === "granted";
      } catch {
        return true;
      }
    },
    ...(recoverySafeMode ? { routinePollMs: 0 } : {}),
  });
  orchestrator.reconcilePortablePaths();
  if (recoverySafeMode) {
    orchestrator.updateServerSettings({ remoteDesktopEnabled: false });
    dialog.showMessageBox({
      type: "warning",
      title: "SapBot Safe Recovery Mode",
      message:
        "SapBot detected repeated unexpected shutdowns during startup and booted in Safe Recovery Mode (background routines and Remote Desktop paused).",
    });
  }
  orchestrator.syncDiscoveredCliAccounts();

  const bridgePort = desktopPaths.bridgePort;
  bridgeServer = new HostBridgeServer({
    orchestrator,
    port: bridgePort,
    mode: "local",
    version: app.getVersion(),
  });
  await bridgeServer.start();

  remoteManager = new DesktopRemoteManager(userDataDir, orchestrator, workspaceRoot);
  remoteManager.start();

  const appInfo: AppInfo = {
    name: desktopPaths.appName,
    version: app.getVersion(),
    platform: process.platform,
    workspaceRoot,
    dbPath,
  };

  ipcController?.dispose();
  ipcController = registerIpcHandlers({
    getMainWindow: () => mainWindow,
    orchestrator,
    bridge: bridgeServer,
    remoteManager,
    appInfo,
    getHudManager: () => hudManager,
    onPersonalSettingsUpdated: syncOsBehaviors,
    onFocusMainWindow: focusMainWindow,
    onQuitAppNow: () => {
      isQuitting = true;
      lastQuitAttemptAt = 0;
      app.quit();
    },
  });

  if (orchestrator.listAgents().length === 0 && process.env.SAPBOT_SEED_DEFAULT_AGENT === "1") {
    const providers = await orchestrator.listProviders();
    const preferredOrder = [
      "claude",
      "codex",
      "antigravity",
      "gemini",
      "grok",
      "opencode",
      "ollama",
      "openai",
    ] as const;
    const defaultProvider =
      preferredOrder.find((id) => providers.find((p) => p.id === id && p.available)) ?? "claude";

    orchestrator.createAgent({
      name: "SapBot Assistant",
      role: "Personal Engineer & Strategist",
      accent: "sky",
      providerId: defaultProvider,
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
  }

  if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
    const info = await bridgeServer.getInfo();
    if (process.env.SAPBOT_WINDOW_SMOKE !== "1") {
      console.log(
        JSON.stringify({
          smoke: "ok",
          bridgeUrl: info.lanUrls[0] ?? `http://127.0.0.1:${info.port}`,
          agentsCount: orchestrator.listAgents().length,
        }),
      );
      app.quit();
      return;
    }

    const smokeWin = createWindow(false);
    const consoleErrors: string[] = [];
    smokeWin.webContents.on("console-message", (details) => {
      if (details.level === "error" || details.message.includes("Unable to load preload script")) {
        consoleErrors.push(details.message);
      }
    });
    smokeWin.webContents.on("did-fail-load", (_event, errorCode, errorDescription) => {
      consoleErrors.push(`did-fail-load(${errorCode}): ${errorDescription}`);
    });

    await new Promise<void>((resolve) => {
      smokeWin.webContents.once("did-finish-load", () => resolve());
      setTimeout(resolve, 6000);
    });

    const firstAgentName = orchestrator.listAgents()[0]?.name ?? "";
    let probe: { hasPreloadBridge: boolean; rootChildren: number; hydrated: boolean; titleText: string } = {
      hasPreloadBridge: false,
      rootChildren: 0,
      hydrated: false,
      titleText: "",
    };
    for (let attempt = 0; attempt < 30; attempt++) {
      probe = await smokeWin.webContents.executeJavaScript(`(() => {
        const root = document.getElementById("root");
        const text = root ? (root.textContent || "") : "";
        const expectedAgent = ${JSON.stringify(firstAgentName)};
        return {
          hasPreloadBridge: typeof window.sapbot === "object" && window.sapbot !== null,
          rootChildren: root ? root.children.length : 0,
          hydrated: !expectedAgent || text.includes(expectedAgent),
          titleText: text.slice(0, 180),
        };
      })()`);
      if (probe.hasPreloadBridge && probe.rootChildren > 0 && probe.hydrated) {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    const passed =
      probe.hasPreloadBridge && probe.rootChildren > 0 && probe.hydrated && consoleErrors.length === 0;
    console.log(
      JSON.stringify({
        smoke: passed ? "ok" : "failed",
        bridgeUrl: info.lanUrls[0] ?? `http://127.0.0.1:${info.port}`,
        agentsCount: orchestrator.listAgents().length,
        ...probe,
        consoleErrors,
      }),
    );
    if (!passed) {
      process.exitCode = 1;
    }
    smokeWin.destroy();
    app.quit();
    return;
  }

  installMacApplicationMenu(desktopPaths.appName);
  mainWindow = createWindow();
  if (!isSmoke && mainWindow) {
    mainWindow.webContents.once("did-finish-load", () => {
      writeBootAttempts(bootMarkerPath, 0);
    });
  } else if (!isSmoke) {
    writeBootAttempts(bootMarkerPath, 0);
  }
  hudManager = new DesktopHudManager({
    orchestrator,
    getMainWindow: () => mainWindow,
    onShowMain: focusMainWindow,
    onQuit: () => {
      isQuitting = true;
      app.quit();
    },
    ensureSessionPermissions: ensureDesktopCspHeaders,
  });
  hudManager.start();
  syncOsBehaviors(orchestrator.getPersonalSettings());
  powerMonitor.on("on-battery", handlePowerStateChange);
  powerMonitor.on("on-ac", handlePowerStateChange);
  powerMonitor.on("resume", handleSystemResume);
  powerMonitor.on("lock-screen", handleLockScreen);
  powerMonitor.on("unlock-screen", handleUnlockScreen);

  unsubscribeNotifications = orchestrator.subscribe((event) => {
    if (!orchestrator) return;
    if (event.type === "remoteDesktop.session.updated") {
      handlePowerStateChange();
      return;
    }
    if (remoteManager && remoteManager.getConnectionState().activeServerId !== "local") {
      return;
    }
    if (event.type === "permission.blocked") {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) return;
      const personal = orchestrator.getPersonalSettings();
      if (
        !personal.desktopNotifications ||
        personal.serverMuted ||
        personal.serverNotificationLevel === "muted"
      ) {
        return;
      }
      if (Notification.isSupported()) {
        const isId = personal.language === "id";
        const notif = new Notification({
          title: isId
            ? `Izin Background Diblokir · ${event.agentName}`
            : `Background Permission Blocked · ${event.agentName}`,
          body: `${event.summary} (${event.reason})`,
          silent: personal.taskSound === "off",
        });
        notif.on("click", () => {
          focusMainWindow(event.agentId);
        });
        notif.show();
      }
      return;
    }
    if (event.type !== "message.completed") return;
    const msg = event.message;
    if (msg.role !== "assistant" || msg.status !== "completed" || !msg.content.trim()) return;
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) return;

    const personal = orchestrator.getPersonalSettings();
    if (
      !personal.desktopNotifications ||
      personal.serverMuted ||
      personal.serverNotificationLevel === "muted"
    ) {
      return;
    }
    const agent = orchestrator.getAgent(msg.agentId);
    if (!agent || agent.muted || agent.notificationLevel === "muted") return;
    const effectiveLevel =
      agent.notificationLevel === "default" ? personal.serverNotificationLevel : agent.notificationLevel;
    if (effectiveLevel === "mentions") {
      const lower = msg.content.toLowerCase();
      const agentTag = `@${agent.name.toLowerCase()}`;
      const compactAgentTag = `@${agent.name.toLowerCase().replace(/\s+/gu, "")}`;
      const handle = personal.profileHandle.trim().replace(/^@/u, "").toLowerCase();
      const hasMention =
        lower.includes(agentTag) ||
        lower.includes(compactAgentTag) ||
        (handle.length > 0 && lower.includes(`@${handle}`)) ||
        lower.includes("@you") ||
        lower.includes("@owner");
      if (!hasMention) return;
    }

    if (Notification.isSupported()) {
      const notif = new Notification({
        title: `${agent.name} (${orchestrator.getServerSettings().computerName})`,
        body: personal.notificationPreview
          ? msg.content.replace(/\s+/g, " ").trim().slice(0, 140)
          : personal.language === "id"
            ? "Agen selesai merespons."
            : "Agent finished responding.",
        silent: personal.taskSound === "off",
      });
      notif.on("click", () => {
        focusMainWindow(agent.id);
      });
      notif.show();
    }
  });

  const unsubscribeRemoteNotifications = remoteManager
    ? remoteManager.onStreamEvent((event) => {
        if (!remoteManager || remoteManager.getConnectionState().activeServerId === "local") return;
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) return;
        if (
          event.type !== "message.completed" &&
          event.type !== "interaction.requested" &&
          event.type !== "permission.blocked"
        ) {
          return;
        }
        const localPersonal =
          remoteManager.getRemotePersonalSettings() ?? orchestrator?.getPersonalSettings();
        if (
          localPersonal &&
          (!localPersonal.desktopNotifications ||
            localPersonal.serverMuted ||
            localPersonal.serverNotificationLevel === "muted")
        ) {
          return;
        }
        if (!Notification.isSupported()) return;
        const isId = (localPersonal?.language ?? "id") === "id";
        const hostName =
          remoteManager.getConnectionState().activeProfile?.name ??
          remoteManager.getConnectionState().descriptor?.name ??
          "VPS";
        if (event.type === "permission.blocked") {
          const notif = new Notification({
            title: isId
              ? `Izin Background Diblokir · ${event.agentName} (${hostName})`
              : `Background Permission Blocked · ${event.agentName} (${hostName})`,
            body: `${event.summary} (${event.reason})`,
            silent: localPersonal?.taskSound === "off",
          });
          notif.on("click", () => {
            focusMainWindow(event.agentId);
          });
          notif.show();
          return;
        }
        if (event.type === "interaction.requested") {
          const interaction = event.interaction;
          const interactionBody =
            interaction.kind === "permission"
              ? interaction.actionSummary || interaction.toolName
              : interaction.kind === "request_api_key"
                ? `${interaction.keyName}${interaction.description ? ` — ${interaction.description}` : ""}`
                : interaction.title;
          const notif = new Notification({
            title: isId ? `Persetujuan Diperlukan (${hostName})` : `Approval Required (${hostName})`,
            body:
              interactionBody ||
              (isId ? "Agen membutuhkan konfirmasi Anda." : "Agent needs your confirmation."),
            silent: localPersonal?.taskSound === "off",
          });
          notif.on("click", () => {
            focusMainWindow(interaction.agentId);
          });
          notif.show();
          return;
        }
        const msg = event.message;
        if (msg.role !== "assistant" || msg.status !== "completed" || !msg.content.trim()) return;
        if (localPersonal?.serverNotificationLevel === "mentions") {
          const lower = msg.content.toLowerCase();
          const handle = (localPersonal.profileHandle || "").trim().replace(/^@/u, "").toLowerCase();
          const hasMention =
            (handle.length > 0 && lower.includes(`@${handle}`)) ||
            lower.includes("@you") ||
            lower.includes("@owner") ||
            lower.includes("@anda");
          if (!hasMention) return;
        }
        const notif = new Notification({
          title: `SapBot (${hostName})`,
          body:
            localPersonal?.notificationPreview === false
              ? isId
                ? "Agen selesai merespons."
                : "Agent finished responding."
              : msg.content.replace(/\s+/g, " ").trim().slice(0, 140),
          silent: localPersonal?.taskSound === "off",
        });
        notif.on("click", () => {
          focusMainWindow(msg.agentId);
        });
        notif.show();
      })
    : null;

  app.on("will-quit", () => {
    unsubscribeRemoteNotifications?.();
  });

  app.on("activate", () => {
    ensureMacDockVisible();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
      return;
    }
    mainWindow = createWindow();
  });
}

if (process.env.SAPBOT_HEADLESS_SMOKE !== "1") {
  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "sapbot-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

const isSmokeLaunch = process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1";
const hasSingleInstanceLock = isSmokeLaunch ? true : app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

if (hasSingleInstanceLock) {
  app.whenReady().then(() => {
    protocol.handle("sapbot-media", async (request) => {
      try {
        const parsed = new URL(request.url);
        const rawPath = parsed.searchParams.get("path") || decodeURIComponent(parsed.pathname);
        const isDownload = parsed.searchParams.get("download") === "1";
        if (remoteManager && remoteManager.getConnectionState().activeServerId !== "local" && rawPath) {
          return remoteManager.fetchRemoteMedia(rawPath, request.headers, isDownload);
        }
        const safePath = rawPath
          ? await isAllowedMediaFile(rawPath, desktopPaths.workspaceRoot, { allowDownloads: isDownload })
          : null;
        if (!safePath) {
          return new Response("Forbidden or missing media file", { status: 403 });
        }
        const upstream = await net.fetch(pathToFileURL(safePath).toString(), {
          headers: request.headers,
        });
        const headers = new Headers(upstream.headers);
        headers.set("X-Content-Type-Options", "nosniff");
        const isSvg = path.extname(safePath).toLowerCase() === ".svg";
        if (isSvg || isDownload) {
          headers.set("Content-Security-Policy", "sandbox");
        }
        if (isDownload) {
          const safeBase = path.basename(safePath).replace(/["\r\n]/g, "_");
          headers.set("Content-Type", "application/octet-stream");
          headers.set("Content-Disposition", `attachment; filename="${safeBase}"`);
        }
        return new Response(upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers,
        });
      } catch {
        return new Response("Invalid media request", { status: 400 });
      }
    });
    void bootstrap().catch((err) => {
      console.error("[SapBot Desktop] Fatal bootstrap failure:", err);
      if (!isSmokeLaunch) {
        try {
          dialog.showErrorBox("SapBot Startup Error", err instanceof Error ? err.message : String(err));
        } catch {
          // Ignore dialog failures during shutdown
        }
      }
      isQuitting = true;
      app.quit();
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (quitDialogOpen) {
    event.preventDefault();
    return;
  }
  if (
    !isQuitting &&
    orchestrator &&
    process.env.SAPBOT_HEADLESS_SMOKE !== "1" &&
    process.env.SAPBOT_WINDOW_SMOKE !== "1"
  ) {
    const personal =
      remoteManager && remoteManager.getConnectionState().activeServerId !== "local"
        ? (remoteManager.getRemotePersonalSettings() ?? orchestrator.getPersonalSettings())
        : orchestrator.getPersonalSettings();
    const localBusyCount = orchestrator.listAgents().filter((a) => a.status === "running").length;
    const remoteBusyCount =
      remoteManager && remoteManager.getConnectionState().activeServerId !== "local"
        ? remoteManager.getRemoteBusyAgentCount()
        : 0;
    const busyCount = localBusyCount + remoteBusyCount;
    const nowMs = Date.now();
    const withinDoubleCmdQ =
      personal.confirmQuitWithDoubleCmdQ &&
      lastQuitAttemptAt > 0 &&
      nowMs - lastQuitAttemptAt <= CMD_Q_CONFIRM_WINDOW_MS;

    if (withinDoubleCmdQ) {
      lastQuitAttemptAt = 0;
    } else if (
      personal.confirmQuitWithDoubleCmdQ &&
      process.platform === "darwin" &&
      (personal.quitGuard !== "never" || busyCount > 0)
    ) {
      lastQuitAttemptAt = nowMs;
      event.preventDefault();
      const windowVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
      if (windowVisible && mainWindow) {
        mainWindow.webContents.send(IPC_CHANNELS.appQuitWarningEvent, {
          expiresInMs: CMD_Q_CONFIRM_WINDOW_MS,
          busyCount,
        });
      }
      if ((!windowVisible || !mainWindow?.isFocused()) && Notification.isSupported()) {
        new Notification({
          title: "SapBot",
          body:
            personal.language === "id"
              ? busyCount > 0
                ? `${busyCount} agen masih berjalan. Tekan ⌘Q sekali lagi dalam 4 detik untuk keluar.`
                : "Tekan ⌘Q sekali lagi dalam 4 detik untuk keluar dari SapBot."
              : busyCount > 0
                ? `${busyCount} agent(s) still running. Press ⌘Q again within 4 seconds to quit.`
                : "Press ⌘Q again within 4 seconds to quit SapBot.",
          silent: true,
        }).show();
      }
      return;
    } else {
      const shouldPrompt =
        personal.quitGuard === "always" || (personal.quitGuard === "working" && busyCount > 0);
      if (shouldPrompt) {
        event.preventDefault();
        quitDialogOpen = true;
        const isId = personal.language === "id";
        const dialogOpts = {
          type: "question" as const,
          buttons: [isId ? "Keluar SapBot" : "Quit SapBot", isId ? "Batal" : "Cancel"],
          defaultId: 0,
          cancelId: 1,
          title: isId ? "Keluar dari SapBot?" : "Quit SapBot?",
          message:
            busyCount > 0
              ? isId
                ? `${busyCount} agen sedang berjalan. Yakin ingin keluar dari SapBot?`
                : `${busyCount} agent(s) are currently working. Are you sure you want to quit SapBot?`
              : isId
                ? "Yakin ingin keluar dari SapBot?"
                : "Are you sure you want to quit SapBot?",
        };
        const promptPromise =
          mainWindow && !mainWindow.isDestroyed()
            ? (() => {
                if (!mainWindow.isVisible()) mainWindow.show();
                return dialog.showMessageBox(mainWindow, dialogOpts);
              })()
            : dialog.showMessageBox(dialogOpts);
        void promptPromise
          .then(({ response }) => {
            quitDialogOpen = false;
            if (response === 0) {
              isQuitting = true;
              lastQuitAttemptAt = 0;
              app.quit();
            }
          })
          .catch(() => {
            quitDialogOpen = false;
          });
        return;
      }
    }
  }
  isQuitting = true;
  powerMonitor.off("on-battery", handlePowerStateChange);
  powerMonitor.off("on-ac", handlePowerStateChange);
  powerMonitor.off("resume", handleSystemResume);
  powerMonitor.off("lock-screen", handleLockScreen);
  powerMonitor.off("unlock-screen", handleUnlockScreen);
  if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
    powerSaveBlocker.stop(powerSaveId);
    powerSaveId = null;
    powerSaveMode = null;
  }
  unsubscribeNotifications?.();
  unsubscribeNotifications = null;
  hudManager?.dispose();
  hudManager = null;
  ipcController?.dispose();
  ipcController = null;
  remoteManager?.dispose();
  remoteManager = null;
  orchestrator?.dispose();
  orchestrator = null;
  if (bridgeServer) {
    event.preventDefault();
    const serverToStop = bridgeServer;
    bridgeServer = null;
    const stopPromise = Promise.resolve(serverToStop.stop()).catch(() => {});
    const timeoutPromise = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 2000);
      timer.unref?.();
    });
    void Promise.race([stopPromise, timeoutPromise]).finally(() => {
      try {
        database?.close();
      } catch {
        // Ignore if already closed
      }
      database = null;
      app.quit();
    });
    return;
  }
  try {
    database?.close();
  } catch {
    // Ignore if already closed
  }
  database = null;
});
