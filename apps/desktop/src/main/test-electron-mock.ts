import { EventEmitter } from "node:events";
import os from "node:os";

/**
 * Minimal WebContents stub for Electron main-process unit tests.
 */
export class BaseMockWebContents extends EventEmitter {
  destroyed = false;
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
  send(_channel: string, _payload?: unknown): void {}
  async loadURL(_url: string): Promise<void> {}
  async loadFile(_filePath: string): Promise<void> {}
  setWindowOpenHandler(_handler: unknown): void {}
  getURL(): string {
    return "https://example.com/";
  }
  getTitle(): string {
    return "Mock";
  }
  setUserAgent(_ua: string): void {}
  close(): void {
    this.destroyed = true;
  }
  async executeJavaScript(_script: string): Promise<unknown> {
    return undefined;
  }
  async executeJavaScriptInIsolatedWorld(): Promise<unknown> {
    return [];
  }
  reload(): void {}
}

/**
 * Minimal BrowserWindow stub for Electron main-process unit tests.
 */
export class BaseMockBrowserWindow extends EventEmitter {
  readonly webContents = new BaseMockWebContents();
  visible = false;
  destroyed = false;
  readonly contentView = {
    children: [] as unknown[],
    addChildView(view: unknown) {
      this.children.push(view);
    },
    removeChildView(view: unknown) {
      this.children = this.children.filter((c) => c !== view);
    },
  };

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
  setAlwaysOnTop(_flag = true, _level?: string): void {}
  setVisibleOnAllWorkspaces(_visible: boolean, _options?: Record<string, unknown>): void {}
  setIgnoreMouseEvents(): void {}
  setPosition(): void {}
  getBounds(): { x: number; y: number; width: number; height: number } {
    return { x: 0, y: 0, width: 560, height: 500 };
  }
  getContentSize(): [number, number] {
    return [560, 400];
  }
  close(): void {
    this.destroyed = true;
    this.emit("closed");
  }
  destroy(): void {
    this.destroyed = true;
    this.emit("closed");
  }
  async loadFile(_filePath: string): Promise<void> {}
  async loadURL(_url: string): Promise<void> {}
}

/**
 * Minimal WebContentsView stub so `"electron"` always exposes `WebContentsView`
 * regardless of test discovery order across Linux/macOS filesystems.
 */
export class BaseMockWebContentsView {
  readonly webContents = new BaseMockWebContents();
  setBounds(): void {}
  setVisible(): void {}
}

export interface ElectronMockOverrides {
  app?: {
    getVersion?: () => string;
    getPath?: (name: string) => string;
    setLoginItemSettings?: (...args: unknown[]) => void;
    dock?: { setIcon: () => void; show: () => Promise<void>; hide: () => void } | undefined;
  };
  BrowserWindow?: new (options?: Record<string, unknown>) => unknown;
  WebContentsView?: new () => unknown;
  Tray?: new (image: unknown) => unknown;
  Menu?: {
    buildFromTemplate: (template: Array<Record<string, unknown>>) => unknown;
  };
  globalShortcut?: {
    register: (accel: string, cb: () => void) => boolean;
    unregister: (accel: string) => void;
  };
  nativeImage?: {
    createFromPath: (...args: unknown[]) => unknown;
    createFromDataURL: (...args: unknown[]) => unknown;
  };
  screen?: {
    getPrimaryDisplay: () => unknown;
    getCursorScreenPoint: () => { x: number; y: number };
    getDisplayNearestPoint: (point: { x: number; y: number }) => unknown;
  };
  shell?: {
    openExternal: (url: string) => Promise<void>;
    showItemInFolder: (filePath: string) => void;
  };
  ipcMain?: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => void;
    removeHandler: (channel: string) => void;
  };
  dialog?: {
    showSaveDialog: (...args: unknown[]) => Promise<unknown>;
    showOpenDialog: (...args: unknown[]) => Promise<unknown>;
  };
  Notification?: {
    isSupported: () => boolean;
    new (options?: unknown): { show: () => void };
  };
  safeStorage?: {
    isEncryptionAvailable: () => boolean;
    encryptString: (s: string) => Buffer;
    decryptString: (b: Buffer) => string;
  };
  systemPreferences?: {
    getMediaAccessStatus?: (mediaType: string) => string;
    askForMediaAccess?: (mediaType: string) => Promise<boolean>;
    canPromptTouchID?: () => boolean;
    promptTouchID?: (reason: string) => Promise<void>;
  };
  session?: {
    fromPartition: (partition: string) => unknown;
  };
}

function createDefaultState(): Required<ElectronMockOverrides> {
  return {
    app: {
      getVersion: () => "0.1.0-test",
      getPath: () => os.tmpdir(),
      setLoginItemSettings: () => {},
      dock: { setIcon: () => {}, show: async () => {}, hide: () => {} },
    },
    BrowserWindow: BaseMockBrowserWindow,
    WebContentsView: BaseMockWebContentsView,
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
      getCursorScreenPoint: () => ({ x: 500, y: 400 }),
      getDisplayNearestPoint: () => ({
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 0, width: 1440, height: 875 },
      }),
    },
    shell: {
      openExternal: async () => {},
      showItemInFolder: () => {},
    },
    ipcMain: {
      handle() {},
      removeHandler() {},
    },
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
      canPromptTouchID: () => false,
      promptTouchID: async () => {
        throw new Error("Touch ID unavailable");
      },
    },
    session: {
      fromPartition: () => ({
        setProxy: async () => {},
        setPermissionRequestHandler: () => {},
        setPermissionCheckHandler: () => {},
      }),
    },
  };
}

let activeState: Required<ElectronMockOverrides> = createDefaultState();
let moduleRegistered = false;

function makeDelegatingCtor<TArgs extends unknown[]>(
  getTarget: () => new (...args: TArgs) => unknown,
): new (
  ...args: TArgs
) => object {
  return new Proxy(class {} as unknown as new (...args: TArgs) => object, {
    construct(_target, args) {
      return Reflect.construct(getTarget(), args) as object;
    },
  });
}

const delegatingNotification = Object.assign(
  makeDelegatingCtor<[options?: unknown]>(() => activeState.Notification),
  {
    isSupported: () => activeState.Notification.isSupported(),
  },
);

const delegatingElectronModule: Record<string, unknown> = {
  app: {
    getVersion: () => activeState.app.getVersion?.() ?? "0.1.0-test",
    getPath: (name: string) => activeState.app.getPath?.(name) ?? os.tmpdir(),
    setLoginItemSettings: (...args: unknown[]) => activeState.app.setLoginItemSettings?.(...args),
    get dock() {
      return activeState.app.dock;
    },
  },
  BrowserWindow: makeDelegatingCtor<[options?: Record<string, unknown>]>(() => activeState.BrowserWindow),
  WebContentsView: makeDelegatingCtor<[]>(() => activeState.WebContentsView),
  Tray: makeDelegatingCtor<[image: unknown]>(() => activeState.Tray),
  Menu: {
    buildFromTemplate: (template: Array<Record<string, unknown>>) =>
      activeState.Menu.buildFromTemplate(template),
  },
  globalShortcut: {
    register: (accel: string, cb: () => void) => activeState.globalShortcut.register(accel, cb),
    unregister: (accel: string) => activeState.globalShortcut.unregister(accel),
  },
  nativeImage: {
    createFromPath: (...args: unknown[]) => activeState.nativeImage.createFromPath(...args),
    createFromDataURL: (...args: unknown[]) => activeState.nativeImage.createFromDataURL(...args),
  },
  screen: {
    getPrimaryDisplay: () => activeState.screen.getPrimaryDisplay(),
    getCursorScreenPoint: () => activeState.screen.getCursorScreenPoint(),
    getDisplayNearestPoint: (point: { x: number; y: number }) =>
      activeState.screen.getDisplayNearestPoint(point),
  },
  shell: {
    openExternal: (url: string) => activeState.shell.openExternal(url),
    showItemInFolder: (filePath: string) => activeState.shell.showItemInFolder(filePath),
  },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => activeState.ipcMain.handle(channel, fn),
    removeHandler: (channel: string) => activeState.ipcMain.removeHandler(channel),
  },
  dialog: {
    showSaveDialog: (...args: unknown[]) => activeState.dialog.showSaveDialog(...args),
    showOpenDialog: (...args: unknown[]) => activeState.dialog.showOpenDialog(...args),
  },
  Notification: delegatingNotification,
  safeStorage: {
    isEncryptionAvailable: () => activeState.safeStorage.isEncryptionAvailable(),
    encryptString: (s: string) => activeState.safeStorage.encryptString(s),
    decryptString: (b: Buffer) => activeState.safeStorage.decryptString(b),
  },
  systemPreferences: {
    getMediaAccessStatus: (mediaType: string) =>
      activeState.systemPreferences.getMediaAccessStatus?.(mediaType) ?? "granted",
    askForMediaAccess: (mediaType: string) =>
      activeState.systemPreferences.askForMediaAccess?.(mediaType) ?? Promise.resolve(true),
    canPromptTouchID: () => activeState.systemPreferences.canPromptTouchID?.() ?? false,
    promptTouchID: (reason: string) =>
      activeState.systemPreferences.promptTouchID?.(reason) ??
      Promise.reject(new Error("Touch ID unavailable")),
  },
  session: {
    fromPartition: (partition: string) => activeState.session.fromPartition(partition),
  },
};

/**
 * Installs (idempotently) the canonical delegating `"electron"` mock module and applies
 * any file-specific spy/stub overrides onto `activeState`.
 */
export function setupElectronMock(
  mockModuleFn: (name: string, factory: () => Record<string, unknown>) => void,
  overrides: ElectronMockOverrides = {},
): void {
  const defaults = createDefaultState();
  activeState = {
    ...defaults,
    ...overrides,
    app: { ...defaults.app, ...overrides.app },
    systemPreferences: { ...defaults.systemPreferences, ...overrides.systemPreferences },
  };
  if (!moduleRegistered) {
    moduleRegistered = true;
    mockModuleFn("electron", () => delegatingElectronModule);
  }
}
