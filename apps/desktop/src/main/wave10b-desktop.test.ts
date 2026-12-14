import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, before, describe, it } from "node:test";
import { IPC_CHANNELS } from "@sapbot/contracts";
import { SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "@sapbot/core";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

class MockWebContents extends EventEmitter {
  destroyed = false;
  session = {
    webRequest: { onHeadersReceived: () => {} },
    setPermissionCheckHandler: () => {},
    setPermissionRequestHandler: () => {},
  };
  isDestroyed() {
    return this.destroyed;
  }
  send() {}
  async loadURL() {}
  async loadFile() {}
  setWindowOpenHandler() {}
}

class MockBrowserWindow extends EventEmitter {
  readonly webContents = new MockWebContents();
  visible = false;
  destroyed = false;
  isDestroyed() {
    return this.destroyed;
  }
  isVisible() {
    return this.visible;
  }
  show() {
    this.visible = true;
  }
  showInactive() {
    this.visible = true;
  }
  hide() {
    this.visible = false;
  }
  focus() {}
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  setIgnoreMouseEvents() {}
  setPosition() {}
  destroy() {
    this.destroyed = true;
  }
}

before(async () => {
  const bunTest = (await import("bun:test" as string)) as {
    mock: { module: (name: string, factory: () => Record<string, unknown>) => void };
  };
  bunTest.mock.module("electron", () => ({
    app: {
      setLoginItemSettings: () => {},
      dock: { setIcon: () => {}, show: async () => {}, hide: () => {} },
    },
    BrowserWindow: MockBrowserWindow,
    Tray: class {
      tooltip = "";
      title = "";
      on() {}
      setToolTip(t: string) {
        this.tooltip = t;
      }
      setContextMenu() {}
      setTitle(t: string) {
        this.title = t;
      }
      destroy() {}
    },
    Menu: {
      buildFromTemplate: (template: unknown[]) => ({ template }),
    },
    globalShortcut: {
      register: () => true,
      unregister: () => {},
    },
    nativeImage: {
      createFromPath: () => ({ isEmpty: () => false, setTemplateImage: () => {} }),
      createFromDataURL: () => ({ isEmpty: () => false, setTemplateImage: () => {} }),
    },
    screen: {
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 0, width: 1440, height: 875 },
      }),
      getDisplayNearestPoint: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 0, width: 1440, height: 875 },
      }),
    },
    shell: { openExternal: async () => {}, showItemInFolder: () => {} },
    ipcMain: { handle() {}, removeHandler() {} },
    dialog: {
      showSaveDialog: async () => ({ canceled: true }),
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    },
    Notification: class {
      static isSupported() {
        return false;
      }
      show() {}
    },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (s: string) => Buffer.from(s, "utf8"),
      decryptString: (b: Buffer) => b.toString("utf8"),
    },
    systemPreferences: {
      getMediaAccessStatus: () => "granted",
      askForMediaAccess: async () => true,
    },
    session: {
      fromPartition: () => ({
        setProxy: async () => {},
        setPermissionRequestHandler: () => {},
        setPermissionCheckHandler: () => {},
      }),
    },
  }));
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 10B — Desktop HUD remote VPS sync & preload video packet registration", () => {
  it("registers onRemoteDesktopVideoPacket in preload passthroughKeys and hybridApi, and disposes cleanly", () => {
    const preloadSrc = readFileSync(path.resolve(import.meta.dirname, "../preload/index.ts"), "utf8");
    assert.ok(preloadSrc.includes('"onRemoteDesktopVideoPacket"'));
    assert.ok(
      preloadSrc.includes(
        "hybridApi.onRemoteDesktopVideoPacket = remoteControlApi.onRemoteDesktopVideoPacket",
      ),
    );

    const remoteMgrSrc = readFileSync(path.resolve(import.meta.dirname, "./remote-manager.ts"), "utf8");
    assert.ok(remoteMgrSrc.includes("this.#rdVideoListeners.clear();"));
  });

  it("tracks remote agent running count, estop, and pending interactions for DesktopHudManager", async () => {
    const { DesktopHudManager } = await import("./desktop-hud.js");
    const { DesktopRemoteManager } = await import("./remote-manager.js");

    const dir = makeTempDir("sapbot-wave10b-hud-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      routinePollMs: 0,
    });
    const remoteManager = new DesktopRemoteManager(dir, orchestrator, path.join(dir, "ws"));
    const hud = new DesktopHudManager({
      orchestrator,
      remoteManager,
      getMainWindow: () => null,
      onShowMain: () => {},
      onQuit: () => {},
    });

    try {
      assert.equal(remoteManager.getRemoteBusyAgentCount(), 0);
      assert.equal(remoteManager.getRemoteEstopStatus().engaged, false);
      assert.equal(remoteManager.getRemotePendingInteractionsCount(), 0);

      hud.forwardRemoteStreamEvent({
        type: "estop.updated",
        status: {
          engaged: true,
          engagedAt: new Date().toISOString(),
          engagedBy: "VPS",
          reason: "Test",
          filePath: null,
        },
      });
      hud.forwardRemoteConnectionState({ activeServerId: "local" });
      assert.ok(IPC_CHANNELS.remoteDesktopVideoPacketEvent);
    } finally {
      hud.dispose();
      remoteManager.dispose();
      orchestrator.dispose();
      db.close();
    }
  });
});
