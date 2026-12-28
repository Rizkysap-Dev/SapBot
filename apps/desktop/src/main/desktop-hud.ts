import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IPC_CHANNELS, type PersonalSettings, type WsServerEvent } from "@sapbot/contracts";
import type { SapBotOrchestrator } from "@sapbot/core";
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  Menu,
  Notification,
  nativeImage,
  type Session,
  screen,
  shell,
  Tray,
} from "electron";
import {
  type CuaOverlayPlacement,
  type DisplayBoundsLike,
  normalizeElectronAccelerator,
  resolveCuaOverlayPlacement,
  resolveSpotlightPlacement,
  resolveStatusPillPlacement,
  resolveVoiceHudPlacement,
} from "./hud-placement.js";
import type { DesktopRemoteManager } from "./remote-manager.js";
import { hardenAppWebContents } from "./security-helpers.js";

export {
  type CuaOverlayPlacement,
  type DisplayBoundsLike,
  normalizeElectronAccelerator,
  resolveCuaOverlayPlacement,
  resolveSpotlightPlacement,
  resolveStatusPillPlacement,
  resolveVoiceHudPlacement,
};

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PRELOAD_PATH = path.join(CURRENT_DIR, "../preload/index.cjs");

const TRAY_ICON_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAfUlEQVQ4y2NgGAVDFfxfwMDAwPDf////fwYGhv8MDAz/GRgYGJiYmBiYmJgYmJmZGViYWRgYGJgYGP7///+fkZGRgZGRkYGBgYHh////DIyMjAyMjIwMDAwMDP////8ZGhoaGBoaGhoaGBgYGBgYGBgYGBgY/v///x8An+cN2m3F6H8AAAAASUVORK5CYII=";

export type VoiceHudTriggerSource = "shortcut" | "tray" | "wake-word" | "ui";
export type SpotlightTriggerSource = "shortcut" | "tray" | "pill" | "ui";
export type SpotlightInitialMode = "chat" | "capture" | "meeting";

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

export class DesktopHudManager {
  readonly #orchestrator: SapBotOrchestrator;
  readonly #remoteManager?: DesktopRemoteManager;
  readonly #getMainWindow: () => BrowserWindow | null;
  readonly #onShowMain: (agentId?: string) => void;
  readonly #onQuit: () => void;
  readonly #ensureSessionPermissions?: (ses: Session) => void;

  private tray: Tray | null = null;
  private cuaOverlayWin: BrowserWindow | null = null;
  private cuaOverlayReady = false;
  private pendingCuaHighlightEvent: Extract<WsServerEvent, { type: "cua.highlight" }> | null = null;
  private pendingCuaHighlightChannel: string = IPC_CHANNELS.streamEvent;
  private pendingCuaOverlayBounds: DisplayBoundsLike | null = null;
  private voiceHudWin: BrowserWindow | null = null;
  private voiceHudReady = false;
  private lastVoiceHudSyncKey: string | null = null;
  private pendingVoiceTrigger: VoiceHudTriggerSource | null = null;
  private spotlightWin: BrowserWindow | null = null;
  private spotlightReady = false;
  private pendingSpotlightPayload: {
    open: boolean;
    trigger: SpotlightTriggerSource;
    mode?: SpotlightInitialMode;
  } | null = null;
  private statusPillWin: BrowserWindow | null = null;
  private statusPillPinned: boolean | null = null;
  private meetingRecordingActive = false;
  private registeredShortcut: string | null = null;
  private registeredSpotlightShortcut: string | null = null;
  private micListeningActive = false;
  private standbyActive = false;
  private standbyError: string | null = null;
  private clientSpeaking = false;
  private cuaHideTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribeStream: (() => void) | null = null;

  constructor(options: {
    orchestrator: SapBotOrchestrator;
    remoteManager?: DesktopRemoteManager;
    getMainWindow: () => BrowserWindow | null;
    onShowMain: (agentId?: string) => void;
    onQuit: () => void;
    ensureSessionPermissions?: (ses: Session) => void;
  }) {
    this.#orchestrator = options.orchestrator;
    this.#remoteManager = options.remoteManager;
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
        this.#syncStatusPillVisibility();
      } else if (
        event.type === "interaction.requested" ||
        event.type === "interaction.resolved" ||
        event.type === "estop.updated"
      ) {
        this.refreshTrayMenu();
        this.#syncStatusPillVisibility();
      }
    });
    this.#syncStatusPillVisibility();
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

  #isRemoteActive(): boolean {
    return Boolean(
      this.#remoteManager && this.#remoteManager.getConnectionState().activeServerId !== "local",
    );
  }

  #getEffectivePersonalSettings(): PersonalSettings {
    if (this.#isRemoteActive()) {
      return this.#remoteManager?.getRemotePersonalSettings() ?? this.#orchestrator.getPersonalSettings();
    }
    return this.#orchestrator.getPersonalSettings();
  }

  async #toggleRemoteEstopFromTray(): Promise<void> {
    if (!this.#remoteManager || !this.#isRemoteActive()) return;
    try {
      await this.#remoteManager.toggleRemoteEstop();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.#onShowMain();
      if (Notification.isSupported()) {
        const isId = this.#getEffectivePersonalSettings().language === "id";
        new Notification({
          title: isId ? "ESTOP VPS Memerlukan Aksi" : "VPS ESTOP Action Required",
          body: /admin pin/i.test(msg)
            ? isId
              ? "Masukkan Admin PIN di jendela SapBot untuk mengubah status ESTOP VPS."
              : "Unlock Admin PIN in SapBot to change the VPS ESTOP status."
            : msg,
        }).show();
      }
    } finally {
      this.refreshTrayMenu();
      this.#syncStatusPillVisibility();
    }
  }

  refreshTrayMenu(): void {
    if (!this.tray) return;
    const remote = this.#remoteManager;
    const isRemote = Boolean(remote && remote.getConnectionState().activeServerId !== "local");
    const connState = isRemote && remote ? remote.getConnectionState() : null;
    const hostLabel = connState?.activeProfile?.name || connState?.descriptor?.name || "VPS";
    const agents =
      isRemote && remote
        ? remote.getRemoteAgentsSummary()
        : this.#orchestrator.listAgents().map((a) => ({ id: a.id, name: a.name, status: a.status }));
    const runningCount = agents.filter((a) => a.status === "running").length;
    const settings = this.#getEffectivePersonalSettings();
    const isId = settings.language === "id";
    const estopEngaged =
      isRemote && remote
        ? remote.getRemoteEstopStatus().engaged
        : this.#orchestrator.getEstopStatus().engaged;
    const voiceEnabled = settings.voiceAssistantEnabled !== false;
    const wakeWordEnabled = voiceEnabled && Boolean(settings.voiceWakeWordEnabled);
    const shortcutLabel = normalizeElectronAccelerator(settings.voiceShortcut);
    const spotlightLabel = normalizeElectronAccelerator(
      settings.spotlightShortcut || "CommandOrControl+Shift+Space",
    );
    const statusPillVisible = Boolean(
      this.statusPillWin && !this.statusPillWin.isDestroyed() && this.statusPillWin.isVisible(),
    );
    this.tray.setToolTip(isRemote ? `SapBot — ${hostLabel} (VPS)` : "SapBot — Local Multi-Agent Workspace");

    const statusPrefix = isRemote ? `SapBot (${hostLabel})` : "SapBot";
    const menu = Menu.buildFromTemplate([
      {
        label: estopEngaged
          ? isId
            ? `🛑 ESTOP AKTIF (${isRemote ? hostLabel : "Lokal"}) — Semua Eksekusi Dijeda`
            : `🛑 ESTOP ENGAGED (${isRemote ? hostLabel : "Local"}) — Execution Paused`
          : runningCount > 0
            ? isId
              ? `${statusPrefix} · ${runningCount} agen berjalan`
              : `${statusPrefix} · ${runningCount} agent(s) running`
            : isId
              ? `${statusPrefix} · Siap`
              : `${statusPrefix} · Ready`,
        enabled: false,
      },
      {
        label: estopEngaged
          ? isId
            ? `▶️ Nonaktifkan Emergency Stop${isRemote ? ` (${hostLabel})` : ""} (Resume)`
            : `▶️ Release Emergency Stop${isRemote ? ` (${hostLabel})` : ""} (Resume)`
          : isId
            ? `🛑 Emergency Stop${isRemote ? ` (${hostLabel})` : ""} (Hentikan Semua)`
            : `🛑 Emergency Stop${isRemote ? ` (${hostLabel})` : ""} (Pause All)`,
        click: () => {
          const currentRemote = this.#isRemoteActive();
          if (
            currentRemote !== isRemote ||
            (currentRemote && remote?.getConnectionState().activeServerId !== connState?.activeServerId)
          )
            return;
          const currentEstop = currentRemote
            ? remote?.getRemoteEstopStatus()
            : this.#orchestrator.getEstopStatus();
          if (currentEstop?.engaged !== estopEngaged) return;
          if (
            estopEngaged &&
            dialog.showMessageBoxSync({
              type: "warning",
              buttons: isId ? ["Batal", "Lepas ESTOP"] : ["Cancel", "Release ESTOP"],
              defaultId: 0,
              cancelId: 0,
              message: isId
                ? "Lepas penghentian darurat dan izinkan antrean berjalan?"
                : "Release Emergency Stop and allow queued work to start?",
            }) !== 1
          )
            return;
          if (currentRemote) {
            void this.#toggleRemoteEstopFromTray();
            return;
          }
          if (this.#orchestrator.getEstopStatus().engaged) {
            this.#orchestrator.releaseEmergencyStop({ by: "Desktop Tray" });
          } else {
            this.#orchestrator.engageEmergencyStop({
              by: "Desktop Tray",
              reason: "Emergency Stop triggered from menu bar tray.",
            });
          }
          this.refreshTrayMenu();
          this.#syncStatusPillVisibility();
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
                if (this.#isRemoteActive() && this.#remoteManager) {
                  void this.#remoteManager
                    .updateRemotePersonalSettings({ voiceWakeWordEnabled: !wakeWordEnabled })
                    .then((updated) => {
                      this.syncWithSettings(updated);
                    })
                    .catch(() => {
                      this.refreshTrayMenu();
                    });
                  return;
                }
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
        label: isId ? `⚡ Quick Spotlight (${spotlightLabel})` : `⚡ Quick Spotlight (${spotlightLabel})`,
        click: () => this.toggleSpotlight("tray", "chat"),
      },
      {
        label: isId ? "🎯 Tangkap Jendela / Area (OCR)" : "🎯 Capture Window / Area (OCR)",
        click: () => this.showSpotlight("tray", "capture"),
      },
      {
        label: isId ? "📝 Rekam Catatan Rapat (Meeting Notes)" : "📝 Record Meeting Notes",
        click: () => this.showSpotlight("tray", "meeting"),
      },
      {
        label: statusPillVisible
          ? isId
            ? "🫧 Sembunyikan Status Pill HUD"
            : "🫧 Hide Status Pill HUD"
          : isId
            ? "🫧 Tampilkan Status Pill HUD"
            : "🫧 Show Status Pill HUD",
        click: () => this.toggleStatusPill(),
      },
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

  #loadSurface(win: BrowserWindow, surface: "cua-overlay" | "voice-hud" | "spotlight" | "status-pill"): void {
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
    // allow active overlays above full-screen Spaces, and unpin when hidden so Mission Control stays clean.
    if (process.platform === "darwin") {
      win.setVisibleOnAllWorkspaces(visible, {
        visibleOnFullScreen: visible,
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
    this.lastVoiceHudSyncKey = null;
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
    win.setAlwaysOnTop(true, "pop-up-menu");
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
      this.lastVoiceHudSyncKey = null;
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

  #ensureSpotlightWindow(): BrowserWindow {
    if (this.spotlightWin && !this.spotlightWin.isDestroyed()) {
      return this.spotlightWin;
    }
    let cursorPoint: { x: number; y: number } | null = null;
    try {
      cursorPoint = screen.getCursorScreenPoint();
    } catch {
      cursorPoint = null;
    }
    const { x, y, width, height } = resolveSpotlightPlacement(
      cursorPoint,
      (pt) => screen.getDisplayNearestPoint(pt),
      () => screen.getPrimaryDisplay(),
      680,
      472,
    );

    this.spotlightReady = false;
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
    win.setAlwaysOnTop(true, "pop-up-menu");
    this.#applyWorkspaceOverlayBehavior(win, false);

    win.webContents.on("did-finish-load", () => {
      this.spotlightReady = true;
      const pending = this.pendingSpotlightPayload ?? {
        open: win.isVisible(),
        trigger: "ui" as SpotlightTriggerSource,
      };
      this.pendingSpotlightPayload = null;
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.spotlightTriggerEvent, pending);
      }
    });

    win.on("hide", () => {
      this.#applyWorkspaceOverlayBehavior(win, false);
      if (this.spotlightReady && !win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.spotlightTriggerEvent, {
          open: false,
          trigger: "ui",
        });
      }
    });

    win.on("closed", () => {
      this.spotlightWin = null;
      this.spotlightReady = false;
      this.pendingSpotlightPayload = null;
    });

    this.#loadSurface(win, "spotlight");
    this.spotlightWin = win;
    return win;
  }

  showSpotlight(
    trigger: SpotlightTriggerSource = "ui",
    mode: SpotlightInitialMode = "chat",
  ): { open: boolean } {
    if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
      return { open: false };
    }
    const win = this.#ensureSpotlightWindow();
    try {
      const cursor = screen.getCursorScreenPoint();
      const bounds = win.getBounds();
      const placement = resolveSpotlightPlacement(
        cursor,
        (pt) => screen.getDisplayNearestPoint(pt),
        () => screen.getPrimaryDisplay(),
        bounds.width,
        bounds.height,
      );
      win.setPosition(placement.x, placement.y, false);
    } catch {
      // Keep prior bounds
    }
    this.#applyWorkspaceOverlayBehavior(win, true);
    win.show();
    win.focus();
    const payload = { open: true, trigger, mode };
    if (this.spotlightReady) {
      win.webContents.send(IPC_CHANNELS.spotlightTriggerEvent, payload);
    } else {
      this.pendingSpotlightPayload = payload;
    }
    return { open: true };
  }

  hideSpotlight(): { open: boolean } {
    if (this.spotlightWin && !this.spotlightWin.isDestroyed()) {
      if (this.spotlightWin.isVisible()) {
        this.spotlightWin.hide();
      } else if (this.spotlightReady) {
        this.spotlightWin.webContents.send(IPC_CHANNELS.spotlightTriggerEvent, {
          open: false,
          trigger: "ui",
        });
      }
    }
    return { open: false };
  }

  toggleSpotlight(
    trigger: SpotlightTriggerSource = "shortcut",
    mode: SpotlightInitialMode = "chat",
  ): { open: boolean } {
    if (this.spotlightWin && !this.spotlightWin.isDestroyed() && this.spotlightWin.isVisible()) {
      return this.hideSpotlight();
    }
    return this.showSpotlight(trigger, mode);
  }

  #ensureStatusPillWindow(): BrowserWindow {
    if (this.statusPillWin && !this.statusPillWin.isDestroyed()) {
      return this.statusPillWin;
    }
    const placement = resolveStatusPillPlacement(() => screen.getPrimaryDisplay(), 360, 54);
    const win = new BrowserWindow({
      x: placement.x,
      y: placement.y,
      width: placement.width,
      height: placement.height,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      roundedCorners: false,
      resizable: false,
      movable: true,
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
        backgroundThrottling: false,
      },
    });

    this.#ensureSessionPermissions?.(win.webContents.session);
    hardenAppWebContents(win.webContents, path.join(CURRENT_DIR, "../renderer/index.html"), shell);
    win.setAlwaysOnTop(true, "status");
    this.#applyWorkspaceOverlayBehavior(win, false);
    win.on("closed", () => {
      this.statusPillWin = null;
    });
    this.#loadSurface(win, "status-pill");
    this.statusPillWin = win;
    return win;
  }

  #shouldStatusPillBeVisible(): boolean {
    const settings = this.#getEffectivePersonalSettings();
    if (settings.statusPillEnabled === false) return false;
    if (this.statusPillPinned === false) return false;
    if (this.statusPillPinned === true) return true;
    const remote = this.#remoteManager;
    const isRemote = Boolean(remote && remote.getConnectionState().activeServerId !== "local");
    const estopActive =
      isRemote && remote
        ? remote.getRemoteEstopStatus().engaged
        : this.#orchestrator.getEstopStatus().engaged;
    const anyRunning =
      isRemote && remote
        ? remote.getRemoteBusyAgentCount() > 0
        : this.#orchestrator.listAgents().some((a) => a.status === "running");
    const openInteractions =
      isRemote && remote
        ? remote.getRemotePendingInteractionsCount() > 0
        : this.#orchestrator.listInteractions().length > 0;
    return estopActive || anyRunning || openInteractions || this.meetingRecordingActive;
  }

  #syncStatusPillVisibility(): void {
    if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
      return;
    }
    const wantVisible = this.#shouldStatusPillBeVisible();
    if (wantVisible) {
      this.showStatusPill(false);
    } else if (this.statusPillWin && !this.statusPillWin.isDestroyed() && this.statusPillWin.isVisible()) {
      this.#applyWorkspaceOverlayBehavior(this.statusPillWin, false);
      this.statusPillWin.hide();
      this.refreshTrayMenu();
    }
  }

  showStatusPill(pinExplicit = true): { visible: boolean } {
    if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
      return { visible: false };
    }
    if (pinExplicit) {
      this.statusPillPinned = true;
    }
    const win = this.#ensureStatusPillWindow();
    try {
      const placement = resolveStatusPillPlacement(() => screen.getPrimaryDisplay(), 360, 54);
      win.setPosition(placement.x, placement.y, false);
    } catch {
      // Ignore screen query error
    }
    this.#applyWorkspaceOverlayBehavior(win, true);
    if (!win.isVisible()) {
      // Critical: non-focus activation (`showInactive`) so the user never loses typing focus
      win.showInactive();
    }
    this.refreshTrayMenu();
    return { visible: true };
  }

  hideStatusPill(unpinExplicit = true): { visible: boolean } {
    if (unpinExplicit) {
      this.statusPillPinned = false;
    }
    if (this.statusPillWin && !this.statusPillWin.isDestroyed()) {
      this.#applyWorkspaceOverlayBehavior(this.statusPillWin, false);
      if (this.statusPillWin.isVisible()) {
        this.statusPillWin.hide();
      }
    }
    this.refreshTrayMenu();
    return { visible: false };
  }

  toggleStatusPill(): { visible: boolean } {
    const currentlyVisible = Boolean(
      this.statusPillWin && !this.statusPillWin.isDestroyed() && this.statusPillWin.isVisible(),
    );
    return currentlyVisible ? this.hideStatusPill(true) : this.showStatusPill(true);
  }

  setMeetingRecordingActive(active: boolean): void {
    this.meetingRecordingActive = active;
    this.#syncStatusPillVisibility();
    this.refreshTrayMenu();
  }

  temporarilyHideForScreenCapture(): () => void {
    const restoreMain = (() => {
      const m = this.#getMainWindow();
      if (m && !m.isDestroyed() && m.isVisible()) {
        m.hide();
        return () => {
          if (!m.isDestroyed()) {
            m.showInactive();
          }
        };
      }
      return null;
    })();
    const restoreSpotlight =
      this.spotlightWin && !this.spotlightWin.isDestroyed() && this.spotlightWin.isVisible()
        ? (() => {
            const win = this.spotlightWin;
            win.hide();
            return () => {
              if (!win.isDestroyed()) {
                this.#applyWorkspaceOverlayBehavior(win, true);
                win.show();
                win.focus();
              }
            };
          })()
        : null;
    return () => {
      restoreMain?.();
      restoreSpotlight?.();
    };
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

    if (desired && this.registeredShortcut !== desired) {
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

    const desiredSpotlight = normalizeElectronAccelerator(
      settings.spotlightShortcut || "CommandOrControl+Shift+Space",
    );
    if (this.registeredSpotlightShortcut && this.registeredSpotlightShortcut !== desiredSpotlight) {
      try {
        globalShortcut.unregister(this.registeredSpotlightShortcut);
      } catch {
        // Ignore unregister failure
      }
      this.registeredSpotlightShortcut = null;
    }

    if (
      desiredSpotlight &&
      desiredSpotlight !== desired &&
      this.registeredSpotlightShortcut !== desiredSpotlight
    ) {
      try {
        const ok = globalShortcut.register(desiredSpotlight, () => {
          this.toggleSpotlight("shortcut", "chat");
        });
        if (ok) {
          this.registeredSpotlightShortcut = desiredSpotlight;
        } else {
          console.warn(`[SapBot HUD] Failed to register Spotlight shortcut "${desiredSpotlight}".`);
        }
      } catch (err) {
        console.warn(
          `[SapBot HUD] Invalid Spotlight shortcut "${desiredSpotlight}": ${err instanceof Error ? err.message : String(err)}`,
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
      const payload = {
        voiceAssistantEnabled: settings.voiceAssistantEnabled !== false,
        voiceWakeWordEnabled: Boolean(settings.voiceWakeWordEnabled),
      };
      const syncKey = JSON.stringify(payload);
      if (syncKey !== this.lastVoiceHudSyncKey) {
        this.lastVoiceHudSyncKey = syncKey;
        this.voiceHudWin.webContents.send(IPC_CHANNELS.voiceHudSettingsSyncEvent, payload);
      }
    }
    this.refreshTrayMenu();
    this.#syncStatusPillVisibility();
  }

  #flashCuaOverlay(
    x: number,
    y: number,
    event?: Extract<WsServerEvent, { type: "cua.highlight" }>,
    isRemote = false,
  ): void {
    if (process.env.SAPBOT_HEADLESS_SMOKE === "1" || process.env.SAPBOT_WINDOW_SMOKE === "1") {
      return;
    }
    const targetChannel = isRemote ? IPC_CHANNELS.remoteStreamEvent : IPC_CHANNELS.streamEvent;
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
      this.pendingCuaHighlightChannel = targetChannel;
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
          this.cuaOverlayWin.webContents.send(this.pendingCuaHighlightChannel, this.pendingCuaHighlightEvent);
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
          this.cuaOverlayWin.webContents.send(targetChannel, localizedEvent);
        } else {
          this.pendingCuaHighlightEvent = localizedEvent;
          this.pendingCuaHighlightChannel = targetChannel;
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
    if (this.spotlightWin && !this.spotlightWin.isDestroyed()) {
      this.spotlightWin.webContents.send(IPC_CHANNELS.streamEvent, event);
    }
    if (this.statusPillWin && !this.statusPillWin.isDestroyed()) {
      this.statusPillWin.webContents.send(IPC_CHANNELS.streamEvent, event);
    }
  }

  forwardRemoteStreamEvent(event: WsServerEvent): void {
    if (event.type === "cua.highlight") {
      this.#flashCuaOverlay(event.x, event.y, event, true);
      return;
    }
    if (this.cuaOverlayWin && !this.cuaOverlayWin.isDestroyed()) {
      this.cuaOverlayWin.webContents.send(IPC_CHANNELS.remoteStreamEvent, event);
    }
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      this.voiceHudWin.webContents.send(IPC_CHANNELS.remoteStreamEvent, event);
    }
    if (this.spotlightWin && !this.spotlightWin.isDestroyed()) {
      this.spotlightWin.webContents.send(IPC_CHANNELS.remoteStreamEvent, event);
    }
    if (this.statusPillWin && !this.statusPillWin.isDestroyed()) {
      this.statusPillWin.webContents.send(IPC_CHANNELS.remoteStreamEvent, event);
    }
    if (
      event.type === "agent.upserted" ||
      event.type === "agent.deleted" ||
      event.type === "interaction.requested" ||
      event.type === "interaction.resolved" ||
      event.type === "estop.updated"
    ) {
      this.refreshTrayMenu();
      this.#syncStatusPillVisibility();
    }
  }

  forwardRemoteConnectionState(state: unknown): void {
    if (this.cuaOverlayWin && !this.cuaOverlayWin.isDestroyed()) {
      this.cuaOverlayWin.webContents.send(IPC_CHANNELS.remoteConnectionStateEvent, state);
    }
    if (this.voiceHudWin && !this.voiceHudWin.isDestroyed()) {
      this.voiceHudWin.webContents.send(IPC_CHANNELS.remoteConnectionStateEvent, state);
    }
    if (this.spotlightWin && !this.spotlightWin.isDestroyed()) {
      this.spotlightWin.webContents.send(IPC_CHANNELS.remoteConnectionStateEvent, state);
    }
    if (this.statusPillWin && !this.statusPillWin.isDestroyed()) {
      this.statusPillWin.webContents.send(IPC_CHANNELS.remoteConnectionStateEvent, state);
    }
    this.syncWithSettings(this.#getEffectivePersonalSettings());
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
    if (this.registeredSpotlightShortcut) {
      try {
        globalShortcut.unregister(this.registeredSpotlightShortcut);
      } catch {
        // Ignore teardown error
      }
      this.registeredSpotlightShortcut = null;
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
    if (this.spotlightWin && !this.spotlightWin.isDestroyed()) {
      this.spotlightWin.destroy();
    }
    this.spotlightWin = null;
    if (this.statusPillWin && !this.statusPillWin.isDestroyed()) {
      this.statusPillWin.destroy();
    }
    this.statusPillWin = null;
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
    if (app.dock && process.platform === "darwin") {
      // Nothing forced on teardown
    }
  }
}
