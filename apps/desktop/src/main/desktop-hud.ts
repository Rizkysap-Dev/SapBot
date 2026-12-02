import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IPC_CHANNELS, type PersonalSettings, type WsServerEvent } from "@sapbot/contracts";
import type { SapBotOrchestrator } from "@sapbot/core";
import {
  app,
  BrowserWindow,
  globalShortcut,
  Menu,
  nativeImage,
  type Session,
  screen,
  shell,
  Tray,
} from "electron";
import { hardenAppWebContents } from "./security-helpers.js";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD_PATH = path.join(CURRENT_DIR, "../preload/index.cjs");

const TRAY_ICON_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAfUlEQVQ4y2NgGAVDFfxfwMDAwPDf////fwYGhv8MDAz/GRgYGJiYmBiYmJgYmJmZGViYWRgYGJgYGP7///+fkZGRgZGRkYGBgYHh////DIyMjAyMjIwMDAwMDP////8ZGhoaGBoaGhoaGBgYGBgYGBgYGBgY/v///x8An+cN2m3F6H8AAAAASUVORK5CYII=";

export type VoiceHudTriggerSource = "shortcut" | "tray" | "wake-word" | "ui";

export interface DisplayBoundsLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CuaOverlayPlacement {
  bounds: DisplayBoundsLike;
  localX: number;
  localY: number;
}

export function resolveCuaOverlayPlacement(
  x: number,
  y: number,
  getDisplayNearestPoint: (point: {
    x: number;
    y: number;
  }) => { bounds: DisplayBoundsLike } | null | undefined,
  getPrimaryDisplay: () => { bounds: DisplayBoundsLike },
): CuaOverlayPlacement {
  const targetPoint = {
    x: Number.isFinite(x) ? Math.round(x) : 0,
    y: Number.isFinite(y) ? Math.round(y) : 0,
  };
  const display = getDisplayNearestPoint(targetPoint) ?? getPrimaryDisplay();
  const bounds: DisplayBoundsLike = {
    x: Math.round(display.bounds.x),
    y: Math.round(display.bounds.y),
    width: Math.round(display.bounds.width),
    height: Math.round(display.bounds.height),
  };
  return {
    bounds,
    localX: targetPoint.x - bounds.x,
    localY: targetPoint.y - bounds.y,
  };
}

export function resolveVoiceHudPlacement(
  cursorPoint: { x: number; y: number } | null | undefined,
  getDisplayNearestPoint: (point: {
    x: number;
    y: number;
  }) => { workArea: DisplayBoundsLike } | null | undefined,
  getPrimaryDisplay: () => { workArea: DisplayBoundsLike },
  width = 568,
  height = 424,
): DisplayBoundsLike {
  const safePoint = {
    x: cursorPoint && Number.isFinite(cursorPoint.x) ? Math.round(cursorPoint.x) : 0,
    y: cursorPoint && Number.isFinite(cursorPoint.y) ? Math.round(cursorPoint.y) : 0,
  };
  const display = (cursorPoint ? getDisplayNearestPoint(safePoint) : null) ?? getPrimaryDisplay();
  const area = display.workArea;
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + 42),
    width,
    height,
  };
}

function resolveTrayIcon(): Electron.NativeImage {
  const candidates =
    process.platform === "darwin"
      ? [
          path.resolve(CURRENT_DIR, "../../resources/trayTemplate.png"),
          path.join(process.resourcesPath ?? "", "trayTemplate.png"),
        ]
      : [
          path.resolve(CURRENT_DIR, "../../resources/icon.png"),
          path.join(process.resourcesPath ?? "", "icon.png"),
          path.resolve(CURRENT_DIR, "../../resources/icon.ico"),
          path.join(process.resourcesPath ?? "", "icon.ico"),
          path.resolve(CURRENT_DIR, "../../resources/trayTemplate.png"),
          path.join(process.resourcesPath ?? "", "trayTemplate.png"),
        ];
  const filePath = candidates.find((p) => p && existsSync(p));
  if (filePath) {
    const img = nativeImage.createFromPath(filePath);
    if (!img.isEmpty()) return img;
  }
  return nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
}

export function normalizeElectronAccelerator(rawShortcut: string | null | undefined): string {
  const trimmed = (rawShortcut ?? "").trim();
  if (!trimmed) return "Alt+Space";
  return trimmed
    .replace(/\bOption\b/gi, "Alt")
    .replace(/\bOpt\b/gi, "Alt")
    .replace(/\bCmd\b/gi, "Command");
}

export class DesktopHudManager {
  readonly #orchestrator: SapBotOrchestrator;
  readonly #getMainWindow: () => BrowserWindow | null;
  readonly #onShowMain: (agentId?: string) => void;
  readonly #onQuit: () => void;
  readonly #ensureSessionPermissions?: (ses: Session) => void;

  private tray: Tray | null = null;
  private cuaOverlayWin: BrowserWindow | null = null;
  private cuaOverlayReady = false;
  private pendingCuaHighlightEvent: Extract<WsServerEvent, { type: "cua.highlight" }> | null = null;
  private pendingCuaOverlayBounds: DisplayBoundsLike | null = null;
  private voiceHudWin: BrowserWindow | null = null;
  private voiceHudReady = false;
  private pendingVoiceTrigger: VoiceHudTriggerSource | null = null;
  private registeredShortcut: string | null = null;
  private micListeningActive = false;
  private standbyActive = false;
  private standbyError: string | null = null;
  private clientSpeaking = false;
  private cuaHideTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribeStream: (() => void) | null = null;

  constructor(options: {
    orchestrator: SapBotOrchestrator;
    getMainWindow: () => BrowserWindow | null;
    onShowMain: (agentId?: string) => void;
    onQuit: () => void;
    ensureSessionPermissions?: (ses: Session) => void;
  }) {
    this.#orchestrator = options.orchestrator;
    this.#getMainWindow = options.getMainWindow;
    this.#onShowMain = options.onShowMain;
    this.#onQuit = options.onQuit;
    this.#ensureSessionPermissions = options.ensureSessionPermissions;
  }

  start(): void {
    if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
      return;
    }

    this.#createTray();
    this.syncWithSettings(this.#orchestrator.getPersonalSettings());

    this.unsubscribeStream = this.#orchestrator.subscribe((event) => {
      if (event.type === "cua.highlight") {
        this.#flashCuaOverlay(event.x, event.y, event);
        return;
      }
      this.#forwardToHudWindows(event);
      if (event.type === "agent.upserted" || event.type === "agent.deleted") {
        this.refreshTrayMenu();
      }
    });
  }

  #createTray(): void {
    if (this.tray) return;
    try {
      const icon = resolveTrayIcon();
      if (process.platform === "darwin") {
        icon.setTemplateImage(true);
      }
      this.tray = new Tray(icon);
      this.tray.setToolTip("SapBot — Local Multi-Agent Workspace");
      this.tray.on("click", () => {
        this.#onShowMain();
      });
      this.refreshTrayMenu();
    } catch {
      this.tray = null;
    }
  }

  refreshTrayMenu(): void {
    if (!this.tray) return;
    const agents = this.#orchestrator.listAgents();
    const runningCount = agents.filter((a) => a.status === "running").length;
    const settings = this.#orchestrator.getPersonalSettings();
    const isId = settings.language === "id";
    const estopEngaged = this.#orchestrator.getEstopStatus().engaged;
    const voiceEnabled = settings.voiceAssistantEnabled !== false;
    const wakeWordEnabled = voiceEnabled && Boolean(settings.voiceWakeWordEnabled);
    const shortcutLabel = normalizeElectronAccelerator(settings.voiceShortcut);

    const menu = Menu.buildFromTemplate([
      {
        label: estopEngaged
          ? isId
            ? "🛑 ESTOP AKTIF — Semua Eksekusi Dijeda"
            : "🛑 ESTOP ENGAGED — Execution Paused"
          : runningCount > 0
            ? isId
              ? `SapBot · ${runningCount} agen berjalan`
              : `SapBot · ${runningCount} agent(s) running`
            : isId
              ? "SapBot · Siap"
              : "SapBot · Ready",
        enabled: false,
      },
      {
        label: estopEngaged
          ? isId
            ? "▶️ Nonaktifkan Emergency Stop (Resume)"
            : "▶️ Release Emergency Stop (Resume)"
          : isId
            ? "🛑 Emergency Stop (Hentikan Semua)"
            : "🛑 Emergency Stop (Pause All)",
        click: () => {
          if (this.#orchestrator.getEstopStatus().engaged) {
            this.#orchestrator.releaseEmergencyStop({ by: "Desktop Tray" });
          } else {
            this.#orchestrator.engageEmergencyStop({
              by: "Desktop Tray",
              reason: "Emergency Stop triggered from menu bar tray.",
            });
          }
          this.refreshTrayMenu();
        },
      },
      ...(voiceEnabled
        ? [
            { type: "separator" as const },
            {
              label: isId
                ? `🎙️ "Hai Sap" Voice Spotlight (${shortcutLabel})`
                : `🎙️ "Hey Sap" Voice Spotlight (${shortcutLabel})`,
              click: () => {
                this.toggleVoiceHud("tray");
              },
            },
            {
              label: wakeWordEnabled
                ? isId
                  ? "🟢 Pendengar 'Hai Sap' Aktif (Matikan)"
                  : "🟢 'Hai Sap' Wake Word Active (Disable)"
                : isId
                  ? "⚪ Aktifkan Panggilan 'Hai Sap' Hands-Free"
                  : "⚪ Enable Hands-Free 'Hai Sap' Wake Word",
              click: () => {
                const updated = this.#orchestrator.updatePersonalSettings({
                  voiceWakeWordEnabled: !wakeWordEnabled,
                });
                this.syncWithSettings(updated);
              },
            },
          ]
        : []),
      { type: "separator" },
      {
        label: isId ? "Buka Jendela SapBot" : "Open SapBot Window",
        click: () => this.#onShowMain(),
      },
      { type: "separator" },
      ...agents.slice(0, 6).map((agent) => ({
        label: `${agent.status === "running" ? "● " : "○ "}${agent.name}`,
        click: () => this.#onShowMain(agent.id),
      })),
      { type: "separator" },
      {
        label: isId ? "Keluar SapBot" : "Quit SapBot",
        accelerator: process.platform === "darwin" ? "Command+Q" : undefined,
        click: () => this.#onQuit(),
      },
    ]);

    this.tray.setContextMenu(menu);
    if (process.platform === "darwin") {
      const micBadge = this.micListeningActive || wakeWordEnabled ? " 🎙" : "";
      const runBadge = runningCount > 0 ? ` ${runningCount}` : "";
      this.tray.setTitle(`${micBadge}${runBadge}`);
    }
  }

  #loadSurface(win: BrowserWindow, surface: "cua-overlay" | "voice-hud"): void {
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (devUrl) {
      const target = new URL(devUrl);
      target.searchParams.set("surface", surface);
      void win.loadURL(target.toString());
    } else {
      void win.loadFile(path.join(CURRENT_DIR, "../renderer/index.html"), {
        query: { surface },
      });
    }
  }

  #auxiliaryWindowOptions(): Record<string, unknown> {
    return {
      fullscreenable: false,
      maximizable: false,
      minimizable: false,
      ...(process.platform === "darwin"
        ? {
            type: "panel",
            hiddenInMissionControl: true,
            excludedFromShownWindowsMenu: true,
          }
        : {}),
    };
  }

  #applyWorkspaceOverlayBehavior(win: BrowserWindow, visible: boolean): void {
    // Keep SapBot as a standard ForegroundApplication on macOS so Dock icon & Force Quit stay intact,
    // and unpin from Workspaces/Spaces while hidden so macOS never tiles it as a blank Space.
    if (process.platform === "darwin") {
      win.setVisibleOnAllWorkspaces(visible, {
        visibleOnFullScreen: false,
        skipTransformProcessType: true,
      });
    } else {
      win.setVisibleOnAllWorkspaces(visible);
    }
  }

  #ensureVoiceHudWindow(): BrowserWindow {
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      return this.voiceHudWin;
    }
    let cursorPoint: { x: number; y: number } | null = null;
    try {
      cursorPoint = screen.getCursorScreenPoint();
    } catch {
      cursorPoint = null;
    }
    const { x, y, width, height } = resolveVoiceHudPlacement(
      cursorPoint,
      (pt) => screen.getDisplayNearestPoint(pt),
      () => screen.getPrimaryDisplay(),
      568,
      424,
    );

    this.voiceHudReady = false;
    const win = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      roundedCorners: false,
      resizable: false,
      movable: true,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      ...this.#auxiliaryWindowOptions(),
      webPreferences: {
        preload: PRELOAD_PATH,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        backgroundThrottling: false,
      },
    });

    this.#ensureSessionPermissions?.(win.webContents.session);
    hardenAppWebContents(win.webContents, path.join(CURRENT_DIR, "../renderer/index.html"), shell);
    win.setAlwaysOnTop(true, "floating");
    this.#applyWorkspaceOverlayBehavior(win, false);

    win.webContents.on("did-finish-load", () => {
      this.voiceHudReady = true;
      const trigger = this.pendingVoiceTrigger ?? "ui";
      this.pendingVoiceTrigger = null;
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.voiceHudTriggerEvent, {
          open: win.isVisible(),
          trigger,
        });
      }
    });

    win.on("hide", () => {
      this.#applyWorkspaceOverlayBehavior(win, false);
      if (this.voiceHudReady && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.voiceHudTriggerEvent, {
          open: false,
          trigger: "ui",
        });
      }
    });

    win.on("closed", () => {
      this.voiceHudWin = null;
      this.voiceHudReady = false;
    });

    this.#loadSurface(win, "voice-hud");
    this.voiceHudWin = win;
    return win;
  }

  #positionVoiceHudOnActiveDisplay(win: BrowserWindow): void {
    try {
      const cursor = screen.getCursorScreenPoint();
      const bounds = win.getBounds();
      const placement = resolveVoiceHudPlacement(
        cursor,
        (pt) => screen.getDisplayNearestPoint(pt),
        () => screen.getPrimaryDisplay(),
        bounds.width,
        bounds.height,
      );
      win.setPosition(placement.x, placement.y, false);
    } catch {
      // Keep previous bounds if screen query fails
    }
  }

  showVoiceHud(trigger: VoiceHudTriggerSource = "ui"): { open: boolean } {
    if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
      return { open: false };
    }
    const win = this.#ensureVoiceHudWindow();
    this.#positionVoiceHudOnActiveDisplay(win);
    this.#applyWorkspaceOverlayBehavior(win, true);
    win.show();
    win.focus();
    if (this.voiceHudReady) {
      win.webContents.send(IPC_CHANNELS.voiceHudTriggerEvent, {
        open: true,
        trigger,
      });
    } else {
      this.pendingVoiceTrigger = trigger;
    }
    return { open: true };
  }

  hideVoiceHud(): { open: boolean } {
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      if (this.voiceHudWin.isVisible()) {
        // `win.on("hide")` emits `voiceHudTriggerEvent` cleanly once
        this.voiceHudWin.hide();
      } else if (this.voiceHudReady) {
        this.voiceHudWin.webContents.send(IPC_CHANNELS.voiceHudTriggerEvent, {
          open: false,
          trigger: "ui",
        });
      }
    }
    return { open: false };
  }

  toggleVoiceHud(trigger: VoiceHudTriggerSource = "shortcut"): { open: boolean } {
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed() && this.voiceHudWin.isVisible()) {
      return this.hideVoiceHud();
    }
    return this.showVoiceHud(trigger);
  }

  setVoiceListeningIndicator(listening: boolean): { ok: boolean } {
    this.micListeningActive = listening;
    this.refreshTrayMenu();
    return { ok: true };
  }

  reportStandbyStatus(status: { active: boolean; error?: string | null }): { ok: boolean } {
    this.standbyActive = status.active;
    this.standbyError = status.error ?? null;
    this.refreshTrayMenu();
    return { ok: true };
  }

  getStandbyStatus(): { standbyActive: boolean; standbyError: string | null; clientSpeaking: boolean } {
    return {
      standbyActive: this.standbyActive,
      standbyError: this.standbyError,
      clientSpeaking: this.clientSpeaking,
    };
  }

  setClientSpeaking(speaking: boolean): { ok: boolean } {
    this.clientSpeaking = speaking;
    this.broadcastVoiceSpeaking(speaking);
    return { ok: true };
  }

  broadcastVoiceSpeaking(speaking: boolean): void {
    const mainWin = this.#getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send(IPC_CHANNELS.voiceSpeakingChangedEvent, { speaking });
    }
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      this.voiceHudWin.webContents.send(IPC_CHANNELS.voiceSpeakingChangedEvent, { speaking });
    }
  }

  #syncGlobalShortcut(settings: PersonalSettings): void {
    const enabled = settings.voiceAssistantEnabled !== false;
    const desired = enabled ? normalizeElectronAccelerator(settings.voiceShortcut) : null;

    if (this.registeredShortcut && this.registeredShortcut !== desired) {
      try {
        globalShortcut.unregister(this.registeredShortcut);
      } catch {
        // Ignore unregister failure
      }
      this.registeredShortcut = null;
    }

    if (!desired) return;

    if (this.registeredShortcut !== desired) {
      try {
        const ok = globalShortcut.register(desired, () => {
          this.toggleVoiceHud("shortcut");
        });
        if (ok) {
          this.registeredShortcut = desired;
        } else {
          console.warn(`[SapBot HUD] Failed to register global shortcut "${desired}".`);
        }
      } catch (err) {
        console.warn(
          `[SapBot HUD] Invalid global shortcut "${desired}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  syncWithSettings(settings: PersonalSettings): void {
    if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
      return;
    }
    this.#syncGlobalShortcut(settings);
    const wakeEnabled = settings.voiceAssistantEnabled !== false && Boolean(settings.voiceWakeWordEnabled);
    if (wakeEnabled) {
      this.#ensureVoiceHudWindow();
    } else {
      this.standbyActive = false;
      this.standbyError = null;
    }
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed() && this.voiceHudReady) {
      this.voiceHudWin.webContents.send(IPC_CHANNELS.voiceHudSettingsSyncEvent, {
        voiceAssistantEnabled: settings.voiceAssistantEnabled !== false,
        voiceWakeWordEnabled: Boolean(settings.voiceWakeWordEnabled),
      });
    }
    this.refreshTrayMenu();
  }

  #flashCuaOverlay(x: number, y: number, event?: Extract<WsServerEvent, { type: "cua.highlight" }>): void {
    if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
      return;
    }
    const placement = resolveCuaOverlayPlacement(
      x,
      y,
      (point) => screen.getDisplayNearestPoint(point),
      () => screen.getPrimaryDisplay(),
    );
    const localizedEvent: Extract<WsServerEvent, { type: "cua.highlight" }> | null = event
      ? {
          ...event,
          x: placement.localX,
          y: placement.localY,
        }
      : null;

    if (!this.cuaOverlayWin || this.cuaOverlayWin.isDestroyed()) {
      this.cuaOverlayReady = false;
      this.pendingCuaOverlayBounds = placement.bounds;
      this.pendingCuaHighlightEvent = localizedEvent;
      this.cuaOverlayWin = new BrowserWindow({
        x: placement.bounds.x,
        y: placement.bounds.y,
        width: placement.bounds.width,
        height: placement.bounds.height,
        frame: false,
        transparent: true,
        backgroundColor: "#00000000",
        resizable: false,
        movable: false,
        skipTaskbar: true,
        focusable: false,
        hasShadow: false,
        alwaysOnTop: true,
        show: false,
        ...this.#auxiliaryWindowOptions(),
        webPreferences: {
          preload: PRELOAD_PATH,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true,
          allowRunningInsecureContent: false,
        },
      });
      this.#ensureSessionPermissions?.(this.cuaOverlayWin.webContents.session);
      hardenAppWebContents(
        this.cuaOverlayWin.webContents,
        path.join(CURRENT_DIR, "../renderer/index.html"),
        shell,
      );
      this.cuaOverlayWin.webContents.on("did-finish-load", () => {
        this.cuaOverlayReady = true;
        if (this.pendingCuaHighlightEvent && this.cuaOverlayWin && !this.cuaOverlayWin.isDestroyed()) {
          this.cuaOverlayWin.webContents.send(IPC_CHANNELS.streamEvent, this.pendingCuaHighlightEvent);
          this.pendingCuaHighlightEvent = null;
        }
      });
      this.cuaOverlayWin.on("closed", () => {
        this.cuaOverlayWin = null;
        this.cuaOverlayReady = false;
        this.pendingCuaHighlightEvent = null;
        this.pendingCuaOverlayBounds = null;
      });
      this.cuaOverlayWin.setIgnoreMouseEvents(true, { forward: true });
      this.cuaOverlayWin.setAlwaysOnTop(true, "floating");
      this.#applyWorkspaceOverlayBehavior(this.cuaOverlayWin, false);
      this.cuaOverlayWin.once("ready-to-show", () => {
        if (!this.cuaOverlayWin || this.cuaOverlayWin.isDestroyed()) return;
        if (this.pendingCuaOverlayBounds) {
          this.cuaOverlayWin.setBounds(this.pendingCuaOverlayBounds);
        }
        this.#applyWorkspaceOverlayBehavior(this.cuaOverlayWin, true);
        this.cuaOverlayWin.showInactive();
      });
      this.#loadSurface(this.cuaOverlayWin, "cua-overlay");
    } else {
      this.pendingCuaOverlayBounds = placement.bounds;
      this.cuaOverlayWin.setBounds(placement.bounds);
      if (!this.cuaOverlayWin.isVisible()) {
        this.#applyWorkspaceOverlayBehavior(this.cuaOverlayWin, true);
        this.cuaOverlayWin.showInactive();
      }
      if (localizedEvent) {
        if (this.cuaOverlayReady) {
          this.cuaOverlayWin.webContents.send(IPC_CHANNELS.streamEvent, localizedEvent);
        } else {
          this.pendingCuaHighlightEvent = localizedEvent;
        }
      }
    }

    if (this.cuaHideTimer) clearTimeout(this.cuaHideTimer);
    this.cuaHideTimer = setTimeout(() => {
      if (this.cuaOverlayWin && !this.cuaOverlayWin.isDestroyed()) {
        this.#applyWorkspaceOverlayBehavior(this.cuaOverlayWin, false);
        this.cuaOverlayWin.hide();
      }
    }, 1800);
  }

  #forwardToHudWindows(event: WsServerEvent): void {
    if (this.cuaOverlayWin && !this.cuaOverlayWin.isDestroyed()) {
      this.cuaOverlayWin.webContents.send(IPC_CHANNELS.streamEvent, event);
    }
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      this.voiceHudWin.webContents.send(IPC_CHANNELS.streamEvent, event);
    }
  }

  forwardRemoteStreamEvent(event: WsServerEvent): void {
    if (event.type === "cua.highlight") {
      this.#flashCuaOverlay(event.x, event.y, event);
      return;
    }
    if (this.cuaOverlayWin && !this.cuaOverlayWin.isDestroyed()) {
      this.cuaOverlayWin.webContents.send(IPC_CHANNELS.remoteStreamEvent, event);
    }
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      this.voiceHudWin.webContents.send(IPC_CHANNELS.remoteStreamEvent, event);
    }
  }

  forwardRemoteConnectionState(state: unknown): void {
    if (this.cuaOverlayWin && !this.cuaOverlayWin.isDestroyed()) {
      this.cuaOverlayWin.webContents.send(IPC_CHANNELS.remoteConnectionStateEvent, state);
    }
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      this.voiceHudWin.webContents.send(IPC_CHANNELS.remoteConnectionStateEvent, state);
    }
  }

  dispose(): void {
    if (this.registeredShortcut) {
      try {
        globalShortcut.unregister(this.registeredShortcut);
      } catch {
        // Ignore teardown error
      }
      this.registeredShortcut = null;
    }
    if (this.cuaHideTimer) {
      clearTimeout(this.cuaHideTimer);
      this.cuaHideTimer = null;
    }
    this.unsubscribeStream?.();
    this.unsubscribeStream = null;
    if (this.cuaOverlayWin && !this.cuaOverlayWin.isDestroyed()) {
      this.cuaOverlayWin.destroy();
    }
    this.cuaOverlayWin = null;
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      this.voiceHudWin.destroy();
    }
    this.voiceHudWin = null;
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
    if (app.dock && process.platform === "darwin") {
      // Nothing forced on teardown
    }
  }
}
