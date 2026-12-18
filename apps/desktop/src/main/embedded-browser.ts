import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  BrowserActionInput,
  BrowserProfileItem,
  BrowserRecordedAction,
  BrowserTabState,
} from "@sapbot/contracts";
import {
  browserSensitiveValueScrubber,
  buildCardAutofillScript,
  buildLoginAutofillScript,
  parseVaultCardDetails,
  type ResolvedBrowserVaultEntry,
  runSandboxedBrowserScript,
  validateVaultAutofillTargetUrl,
} from "@sapbot/core";
import {
  BrowserWindow,
  type BrowserWindow as ElectronBrowserWindow,
  session,
  shell,
  WebContentsView,
} from "electron";
import { hardenAppWebContents } from "./security-helpers.js";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const RECORDER_WORLD_ID = 99;

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserProxyResolution {
  id: string;
  name: string;
  scheme: "http" | "https" | "socks5";
  host: string;
  port: number;
  username?: string | null;
  password?: string | null;
  enabled: boolean;
}

export interface EmbeddedBrowserState {
  open: boolean;
  url: string;
  title: string;
  loading: boolean;
  activeTabId: string | null;
  pipTabId: string | null;
  tabs: BrowserTabState[];
}

export interface BrowserRecorderResult {
  tabId: string;
  actions: BrowserRecordedAction[];
  playwrightScript: string;
}

interface InternalTab {
  id: string;
  profileId: string;
  view: WebContentsView;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  takeoverActive: boolean;
  recording: boolean;
  recordedActions: BrowserRecordedAction[];
}

const DEFAULT_BROWSER_URL = "https://www.google.com";
const PASSIVE_ACTIONS = new Set<BrowserActionInput["action"]>(["snapshot", "screenshot", "extract_text"]);
const ALLOWED_RECORDED_KINDS = new Set<BrowserRecordedAction["kind"]>([
  "navigate",
  "click",
  "type",
  "submit",
  "keypress",
]);
const MAX_DRAINED_RECORDED_ACTIONS = 500;

function isSafeBrowserUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === "about:blank") return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sanitizeRecordedActions(raw: unknown): BrowserRecordedAction[] {
  if (!Array.isArray(raw)) return [];
  const out: BrowserRecordedAction[] = [];
  for (const entry of raw.slice(0, MAX_DRAINED_RECORDED_ACTIONS)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    if (
      typeof item.kind !== "string" ||
      !ALLOWED_RECORDED_KINDS.has(item.kind as BrowserRecordedAction["kind"])
    ) {
      continue;
    }
    const kind = item.kind as BrowserRecordedAction["kind"];
    const url = typeof item.url === "string" && isSafeBrowserUrl(item.url) ? item.url.slice(0, 2048) : null;
    if (kind === "navigate" && !url) continue;
    const id =
      typeof item.id === "string" && item.id.trim().length > 0
        ? item.id.trim().slice(0, 64)
        : `rec-${crypto.randomUUID().slice(0, 8)}`;
    const selector = typeof item.selector === "string" ? item.selector.slice(0, 512) : null;
    const value = typeof item.value === "string" ? item.value.slice(0, 4096) : null;
    const rawTs = typeof item.timestamp === "string" ? item.timestamp : "";
    const timestamp = rawTs && !Number.isNaN(Date.parse(rawTs)) ? rawTs : new Date().toISOString();
    out.push({ id, kind, selector, url, value, timestamp });
  }
  return out;
}

function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return DEFAULT_BROWSER_URL;
  if (trimmed.toLowerCase() === "about:blank") return "about:blank";
  // Reject explicit non-HTTP(S) schemes (while still allowing host:port like localhost:3000)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(?:[/?#]|$))/.test(trimmed)) {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported URL scheme for embedded browser: ${parsed.protocol}`);
    }
    return parsed.toString();
  }
  const parsed = new URL(`https://${trimmed}`);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL scheme for embedded browser: ${parsed.protocol}`);
  }
  return parsed.toString();
}

function partitionForProfile(profileId: string): string {
  const clean = profileId.trim().replace(/[^a-zA-Z0-9._-]/g, "_") || "default";
  return `persist:sapbot-browser-${clean}`;
}

function proxyRuleForConfig(proxy: BrowserProxyResolution): string {
  return `${proxy.scheme}://${proxy.host}:${proxy.port}`;
}

function parseProfileProxy(profile: BrowserProfileItem): BrowserProxyResolution | null {
  const raw = profile.proxyUrl.trim();
  if (!raw) return null;
  const candidate = /^[a-z0-9+.-]+:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const parsed = new URL(candidate);
    const proto = parsed.protocol.replace(":", "").toLowerCase();
    const scheme: "http" | "https" | "socks5" =
      proto === "https" ? "https" : proto === "socks5" || proto === "socks" ? "socks5" : "http";
    const port =
      Number.parseInt(parsed.port, 10) || (scheme === "https" ? 443 : scheme === "socks5" ? 1080 : 8080);
    if (!parsed.hostname) return null;
    return {
      id: `profile:${profile.id}`,
      name: profile.name,
      scheme,
      host: parsed.hostname,
      port,
      username: parsed.username ? decodeURIComponent(parsed.username) : null,
      password: parsed.password ? decodeURIComponent(parsed.password) : null,
      enabled: true,
    };
  } catch {
    return null;
  }
}

function buildPlaywrightScript(actions: BrowserRecordedAction[], initialUrl: string): string {
  const lines: string[] = [
    'import { test } from "@playwright/test";',
    "",
    'test("recorded browser workflow", async ({ page }) => {',
  ];
  const firstNav = actions.find((a) => a.kind === "navigate");
  lines.push(`  await page.goto(${JSON.stringify(firstNav?.url || initialUrl || DEFAULT_BROWSER_URL)});`);

  for (const act of actions) {
    if (act.kind === "navigate" && act.url) {
      lines.push(`  await page.goto(${JSON.stringify(act.url)});`);
    } else if (act.kind === "click" && act.selector) {
      lines.push(`  await page.locator(${JSON.stringify(act.selector)}).first().click();`);
    } else if (act.kind === "type" && act.selector) {
      lines.push(
        `  await page.locator(${JSON.stringify(act.selector)}).first().fill(${JSON.stringify(act.value ?? "")});`,
      );
    } else if (act.kind === "submit" && act.selector) {
      lines.push(`  await page.locator(${JSON.stringify(act.selector)}).first().press("Enter");`);
    } else if (act.kind === "keypress" && act.value) {
      lines.push(`  await page.keyboard.press(${JSON.stringify(act.value)});`);
    }
  }

  lines.push("});");
  return lines.join("\n");
}

function buildRecorderInjectionScript(): string {
  return `(() => {
    if (window.__sapbotRecorderInstalled) return true;
    window.__sapbotRecorderInstalled = true;
    window.__sapbotRecorderActive = true;
    window.__sapbotRecordedEvents = window.__sapbotRecordedEvents || [];

    const cssEscape = (v) => (window.CSS && typeof window.CSS.escape === "function" ? window.CSS.escape(v) : String(v).replace(/[^a-zA-Z0-9_-]/g, "\\\\$&"));

    const makeId = () => "rec-" + Math.random().toString(36).slice(2, 10);

    const buildSelector = (el) => {
      if (!el || el.nodeType !== 1) return null;
      const testId = el.getAttribute("data-testid") || el.getAttribute("data-test");
      if (testId) return '[data-testid="' + String(testId).replace(/"/g, '\\\\"') + '"]';
      if (el.id) return "#" + cssEscape(el.id);
      const name = el.getAttribute("name");
      if (name) return el.tagName.toLowerCase() + '[name="' + String(name).replace(/"/g, '\\\\"') + '"]';
      const aria = el.getAttribute("aria-label");
      if (aria) return el.tagName.toLowerCase() + '[aria-label="' + String(aria).replace(/"/g, '\\\\"') + '"]';
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && parts.length < 4) {
        let seg = cur.tagName.toLowerCase();
        const parent = cur.parentElement;
        if (parent) {
          const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
          if (sameTag.length > 1) {
            seg += ":nth-of-type(" + (sameTag.indexOf(cur) + 1) + ")";
          }
        }
        parts.unshift(seg);
        if (cur.id) break;
        cur = parent;
      }
      return parts.join(" > ");
    };

    const onClick = (ev) => {
      if (!window.__sapbotRecorderActive) return;
      const target = ev.target instanceof Element ? ev.target.closest("a,button,input,select,textarea,[role='button']") || ev.target : null;
      if (!(target instanceof Element)) return;
      window.__sapbotRecordedEvents.push({
        id: makeId(),
        kind: "click",
        selector: buildSelector(target),
        url: location.href,
        value: null,
        timestamp: new Date().toISOString()
      });
    };

    const onChange = (ev) => {
      if (!window.__sapbotRecorderActive) return;
      const target = ev.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) return;
      const isSecret = target instanceof HTMLInputElement && target.type === "password";
      window.__sapbotRecordedEvents.push({
        id: makeId(),
        kind: "type",
        selector: buildSelector(target),
        value: isSecret ? "•••" : String(target.value ?? ""),
        url: location.href,
        timestamp: new Date().toISOString()
      });
    };

    const onSubmit = (ev) => {
      if (!window.__sapbotRecorderActive) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      window.__sapbotRecordedEvents.push({
        id: makeId(),
        kind: "submit",
        selector: buildSelector(target),
        url: location.href,
        value: null,
        timestamp: new Date().toISOString()
      });
    };

    document.addEventListener("click", onClick, true);
    document.addEventListener("change", onChange, true);
    document.addEventListener("submit", onSubmit, true);

    window.__sapbotDrainRecorded = () => {
      const items = Array.isArray(window.__sapbotRecordedEvents) ? window.__sapbotRecordedEvents.slice() : [];
      window.__sapbotRecordedEvents = [];
      return items;
    };

    window.__sapbotStopRecorder = () => {
      window.__sapbotRecorderActive = false;
      window.__sapbotRecorderInstalled = false;
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("change", onChange, true);
      document.removeEventListener("submit", onSubmit, true);
      const items = Array.isArray(window.__sapbotRecordedEvents) ? window.__sapbotRecordedEvents.slice() : [];
      window.__sapbotRecordedEvents = [];
      return items;
    };

    return true;
  })()`;
}

export class EmbeddedBrowserManager {
  private readonly tabs = new Map<string, InternalTab>();
  private activeTabId: string | null = null;
  private lastBounds: BrowserBounds = { x: 0, y: 0, width: 0, height: 0 };
  private pipWindow: ElectronBrowserWindow | null = null;
  private pipTabId: string | null = null;
  private attachedMainTabId: string | null = null;
  private proxyResolver: (() => BrowserProxyResolution[] | Promise<BrowserProxyResolution[]>) | null = null;
  private profileResolver: (() => BrowserProfileItem[] | Promise<BrowserProfileItem[]>) | null = null;
  private readonly stateListeners = new Set<(state: EmbeddedBrowserState) => void>();
  private activeProxy: BrowserProxyResolution | null = null;
  private readonly profileProxies = new Map<string, BrowserProxyResolution | null>();
  private readonly profileActionLocks = new Map<string, Promise<void>>();

  constructor(private readonly mainWindow: ElectronBrowserWindow) {}

  setProxyResolver(resolver: () => BrowserProxyResolution[] | Promise<BrowserProxyResolution[]>): void {
    this.proxyResolver = resolver;
  }

  setProfileResolver(resolver: () => BrowserProfileItem[] | Promise<BrowserProfileItem[]>): void {
    this.profileResolver = resolver;
  }

  onStateChange(listener: (state: EmbeddedBrowserState) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private emitState(): void {
    if (this.stateListeners.size === 0) return;
    const snapshot = this.getState();
    for (const listener of this.stateListeners) {
      listener(snapshot);
    }
  }

  getState(): EmbeddedBrowserState {
    const tabs: BrowserTabState[] = [...this.tabs.values()].map((tab) => ({
      tabId: tab.id,
      title: tab.title || tab.url || "New Tab",
      url: tab.url,
      loading: tab.loading,
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
      profileId: tab.profileId,
      takeoverActive: tab.takeoverActive,
      pipOpen: this.pipTabId === tab.id,
      recording: tab.recording,
      recordedActions: tab.recordedActions,
    }));
    const active = tabs.find((t) => t.tabId === this.activeTabId) ?? tabs[0];
    return {
      open: tabs.length > 0,
      url: active?.url ?? "",
      title: active?.title ?? "",
      loading: active?.loading ?? false,
      activeTabId: this.activeTabId,
      pipTabId: this.pipTabId,
      tabs,
    };
  }

  async reapplyProxies(): Promise<void> {
    const proxies = this.proxyResolver ? await this.proxyResolver() : [];
    const enabledGlobalProxy = proxies.find((p) => p.enabled) ?? null;
    this.activeProxy = enabledGlobalProxy;

    const profiles = this.profileResolver ? await this.profileResolver() : [];
    const seenProfiles = new Set<string>(["default", ...profiles.map((p) => p.id)]);
    for (const tab of this.tabs.values()) {
      seenProfiles.add(tab.profileId);
    }

    for (const profileId of seenProfiles) {
      const resolved = this.resolveEffectiveProxy(profileId, profiles, enabledGlobalProxy);
      await this.applySessionProxy(profileId, resolved);
    }

    for (const tab of this.tabs.values()) {
      if (tab.view.webContents.isDestroyed()) continue;
      const matchingProfile = profiles.find((p) => p.id === tab.profileId || p.name === tab.profileId);
      const customUa = matchingProfile?.userAgent?.trim();
      const ses = session.fromPartition(partitionForProfile(tab.profileId));
      tab.view.webContents.setUserAgent(customUa || ses.getUserAgent());
    }
  }

  private resolveEffectiveProxy(
    profileId: string,
    profiles: BrowserProfileItem[],
    globalProxy: BrowserProxyResolution | null,
  ): BrowserProxyResolution | null {
    const matchingProfile = profiles.find((p) => p.id === profileId || p.name === profileId);
    const profileProxy = matchingProfile ? parseProfileProxy(matchingProfile) : null;
    return profileProxy ?? globalProxy;
  }

  private async applySessionProxy(profileId: string, proxy: BrowserProxyResolution | null): Promise<void> {
    const cleanProfile = profileId.trim() || "default";
    this.profileProxies.set(cleanProfile, proxy);
    const ses = session.fromPartition(partitionForProfile(cleanProfile));
    if (proxy?.enabled) {
      await ses.setProxy({
        proxyRules: proxyRuleForConfig(proxy),
        proxyBypassRules: "localhost,127.0.0.1,[::1]",
      });
    } else {
      await ses.setProxy({ mode: "direct" });
    }
  }

  private async resolveActiveProxy(): Promise<BrowserProxyResolution | null> {
    if (!this.proxyResolver) return null;
    const proxies = await this.proxyResolver();
    const enabled = proxies.find((p) => p.enabled) ?? null;
    this.activeProxy = enabled;
    return enabled;
  }

  private syncTabMeta(tab: InternalTab): void {
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) return;
    tab.url = wc.getURL() || tab.url;
    tab.title = wc.getTitle() || tab.title || tab.url;
    tab.canGoBack = wc.navigationHistory.canGoBack();
    tab.canGoForward = wc.navigationHistory.canGoForward();
  }

  private detachMainViewIfAttached(): void {
    if (!this.attachedMainTabId || this.mainWindow.isDestroyed()) return;
    const current = this.tabs.get(this.attachedMainTabId);
    if (current) {
      try {
        this.mainWindow.contentView.removeChildView(current.view);
      } catch {
        // already detached
      }
    }
    this.attachedMainTabId = null;
  }

  private attachActiveTabToMain(): void {
    if (this.mainWindow.isDestroyed() || !this.activeTabId) return;
    if (this.pipTabId === this.activeTabId) return;
    const tab = this.tabs.get(this.activeTabId);
    if (!tab || tab.view.webContents.isDestroyed()) return;

    const { width, height, x, y } = this.lastBounds;
    if (width <= 10 || height <= 10) {
      tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      tab.view.setVisible(false);
      this.detachMainViewIfAttached();
      return;
    }

    if (this.attachedMainTabId && this.attachedMainTabId !== tab.id) {
      this.detachMainViewIfAttached();
    }

    if (this.attachedMainTabId !== tab.id) {
      this.mainWindow.contentView.addChildView(tab.view);
      this.attachedMainTabId = tab.id;
    }

    tab.view.setBounds({
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    });
    tab.view.setVisible(true);
  }

  private readonly hardenedPartitions = new Set<string>();

  private ensurePartitionPermissionsHardened(partition: string): void {
    if (this.hardenedPartitions.has(partition)) return;
    this.hardenedPartitions.add(partition);
    const ses = session.fromPartition(partition);
    ses.setPermissionRequestHandler((_wc, _permission, callback) => {
      callback(false);
    });
    ses.setPermissionCheckHandler(() => false);
  }

  private async drainTabDomRecorder(tab: InternalTab, stop = false): Promise<void> {
    if (!tab.recording || tab.view.webContents.isDestroyed()) return;
    const fnName = stop ? "__sapbotStopRecorder" : "__sapbotDrainRecorded";
    const drained = await tab.view.webContents
      .executeJavaScriptInIsolatedWorld(RECORDER_WORLD_ID, [
        { code: `typeof globalThis.${fnName} === "function" ? globalThis.${fnName}() : []` },
      ])
      .catch(() => []);
    const sanitized = sanitizeRecordedActions(drained);
    if (sanitized.length > 0) {
      const combined = [...tab.recordedActions, ...sanitized];
      tab.recordedActions = combined.length > 2000 ? combined.slice(-2000) : combined;
    }
  }

  private async createTabInternal(
    rawUrl: string,
    profileId = "default",
    bounds?: BrowserBounds,
  ): Promise<InternalTab> {
    if (bounds) {
      this.lastBounds = bounds;
    }

    const cleanProfile = profileId.trim() || "default";
    const partition = partitionForProfile(cleanProfile);
    this.ensurePartitionPermissionsHardened(partition);
    const profiles = this.profileResolver ? await this.profileResolver() : [];
    const matchingProfile = profiles.find((p) => p.id === cleanProfile || p.name === cleanProfile);
    const globalProxy = await this.resolveActiveProxy();
    const effectiveProxy = this.resolveEffectiveProxy(cleanProfile, profiles, globalProxy);
    await this.applySessionProxy(cleanProfile, effectiveProxy);

    const view = new WebContentsView({
      webPreferences: {
        partition,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });
    if (matchingProfile?.userAgent?.trim()) {
      view.webContents.setUserAgent(matchingProfile.userAgent.trim());
    }

    const tabId = `tab-${crypto.randomUUID().slice(0, 8)}`;
    const normalized = normalizeUrl(rawUrl);
    const tab: InternalTab = {
      id: tabId,
      profileId: cleanProfile,
      view,
      url: normalized,
      title: normalized,
      loading: true,
      canGoBack: false,
      canGoForward: false,
      takeoverActive: false,
      recording: false,
      recordedActions: [],
    };

    const wc = view.webContents;
    let proxyAuthAttempts = 0;

    wc.on("login", (event, _req, authInfo, callback) => {
      if (!authInfo.isProxy) return;
      const effectiveProxy = this.profileProxies.get(cleanProfile) ?? this.activeProxy;
      if (effectiveProxy?.enabled && effectiveProxy.username && proxyAuthAttempts < 2) {
        event.preventDefault();
        proxyAuthAttempts += 1;
        callback(effectiveProxy.username, effectiveProxy.password ?? "");
      }
    });

    wc.on("did-start-loading", () => {
      proxyAuthAttempts = 0;
      tab.loading = true;
      this.syncTabMeta(tab);
      this.emitState();
    });

    wc.on("did-stop-loading", () => {
      tab.loading = false;
      this.syncTabMeta(tab);
      this.emitState();
    });

    wc.on("did-finish-load", () => {
      this.syncTabMeta(tab);
      if (tab.recording) {
        tab.recordedActions.push({
          id: `rec-${crypto.randomUUID().slice(0, 8)}`,
          kind: "navigate",
          selector: null,
          url: tab.url,
          value: null,
          timestamp: new Date().toISOString(),
        });
        if (tab.recordedActions.length > 2000) {
          tab.recordedActions = tab.recordedActions.slice(-2000);
        }
        void wc
          .executeJavaScriptInIsolatedWorld(RECORDER_WORLD_ID, [{ code: buildRecorderInjectionScript() }])
          .catch(() => {});
      }
      this.emitState();
    });

    wc.on("page-title-updated", (_e, title) => {
      tab.title = title;
      this.emitState();
    });

    wc.on("will-navigate", (event, targetUrl) => {
      if (!isSafeBrowserUrl(targetUrl)) {
        event.preventDefault();
        return;
      }
      if (tab.recording) {
        void this.drainTabDomRecorder(tab, false).catch(() => {});
      }
    });

    wc.on("did-navigate-in-page", () => {
      if (tab.recording) {
        void this.drainTabDomRecorder(tab, false).catch(() => {});
      }
    });

    wc.on("enter-html-full-screen", () => {
      // Prevent embedded webpages/video fullscreen from pushing the docked host window into a blank macOS Space
      void wc
        .executeJavaScript(
          "if (document.fullscreenElement && document.exitFullscreen) { void document.exitFullscreen().catch(() => {}); }",
        )
        .catch(() => {});
    });

    wc.on("leave-html-full-screen", () => {
      if (this.activeTabId === tab.id && this.pipTabId !== tab.id) {
        this.attachActiveTabToMain();
      }
    });

    wc.on("will-redirect", (event, targetUrl) => {
      if (!isSafeBrowserUrl(targetUrl)) {
        event.preventDefault();
      }
    });

    wc.on("did-navigate", () => {
      this.syncTabMeta(tab);
      this.emitState();
    });

    wc.setWindowOpenHandler(({ url }) => {
      if (isSafeBrowserUrl(url)) {
        void this.newTab(url, tab.profileId);
      }
      return { action: "deny" };
    });

    this.tabs.set(tabId, tab);
    this.activeTabId = tabId;
    this.attachActiveTabToMain();

    await this.loadTabUrl(wc, normalized);
    this.syncTabMeta(tab);
    this.emitState();
    return tab;
  }

  private async loadTabUrl(wc: Electron.WebContents, url: string): Promise<void> {
    try {
      await wc.loadURL(url);
    } catch (err) {
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code ?? "")
          : "";
      const errno =
        typeof err === "object" && err !== null && "errno" in err
          ? Number((err as { errno?: unknown }).errno)
          : NaN;
      const message = err instanceof Error ? err.message : String(err ?? "");
      if (code === "ERR_ABORTED" || errno === -3 || message.includes("ERR_ABORTED")) {
        return;
      }
      throw err;
    }
  }

  private getTargetTab(tabId?: string): InternalTab | null {
    if (tabId && this.tabs.has(tabId)) {
      return this.tabs.get(tabId) ?? null;
    }
    if (this.activeTabId && this.tabs.has(this.activeTabId)) {
      return this.tabs.get(this.activeTabId) ?? null;
    }
    return this.tabs.values().next().value ?? null;
  }

  async open(
    rawUrl: string,
    bounds?: BrowserBounds,
    opts?: { profileId?: string; tabId?: string; newTab?: boolean },
  ): Promise<EmbeddedBrowserState> {
    if (bounds) {
      this.lastBounds = bounds;
    }
    const existing = !opts?.newTab ? this.getTargetTab(opts?.tabId) : null;
    if (!existing) {
      await this.createTabInternal(rawUrl, opts?.profileId ?? "default", bounds);
      return this.getState();
    }

    if (opts?.profileId && opts.profileId !== existing.profileId) {
      await this.createTabInternal(rawUrl, opts.profileId, bounds);
      return this.getState();
    }

    this.activeTabId = existing.id;
    this.attachActiveTabToMain();
    const targetUrl = normalizeUrl(rawUrl);
    await this.loadTabUrl(existing.view.webContents, targetUrl);
    this.syncTabMeta(existing);
    this.emitState();
    return this.getState();
  }

  async newTab(
    rawUrl?: string,
    profileId = "default",
    bounds?: BrowserBounds,
  ): Promise<EmbeddedBrowserState> {
    await this.createTabInternal(rawUrl || DEFAULT_BROWSER_URL, profileId, bounds);
    return this.getState();
  }

  selectTab(tabId: string, bounds?: BrowserBounds): EmbeddedBrowserState {
    if (bounds) {
      this.lastBounds = bounds;
    }
    if (this.tabs.has(tabId)) {
      this.activeTabId = tabId;
      if (this.pipTabId === tabId && this.pipWindow && !this.pipWindow.isDestroyed()) {
        this.pipWindow.focus();
      } else {
        this.attachActiveTabToMain();
      }
      this.emitState();
    }
    return this.getState();
  }

  closeTab(tabId: string): EmbeddedBrowserState {
    const tab = this.tabs.get(tabId);
    if (!tab) return this.getState();

    if (this.pipTabId === tabId) {
      this.pipTabId = null;
      if (this.pipWindow && !this.pipWindow.isDestroyed()) {
        this.pipWindow.close();
      }
      this.pipWindow = null;
    }

    if (this.attachedMainTabId === tabId && !this.mainWindow.isDestroyed()) {
      try {
        this.mainWindow.contentView.removeChildView(tab.view);
      } catch {
        // ignore
      }
      this.attachedMainTabId = null;
    }

    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close({ waitForBeforeUnload: false });
    }
    this.tabs.delete(tabId);

    if (this.activeTabId === tabId) {
      this.activeTabId = this.tabs.keys().next().value ?? null;
    }
    this.attachActiveTabToMain();
    this.emitState();
    return this.getState();
  }

  async navigate(rawUrl: string, tabId?: string): Promise<EmbeddedBrowserState> {
    const tab = this.getTargetTab(tabId);
    if (!tab) {
      return this.open(rawUrl);
    }
    const target = normalizeUrl(rawUrl);
    await this.loadTabUrl(tab.view.webContents, target);
    this.syncTabMeta(tab);
    this.emitState();
    return this.getState();
  }

  goBack(tabId?: string): EmbeddedBrowserState {
    const tab = this.getTargetTab(tabId);
    if (tab?.view.webContents.navigationHistory.canGoBack()) {
      tab.view.webContents.navigationHistory.goBack();
    }
    return this.getState();
  }

  goForward(tabId?: string): EmbeddedBrowserState {
    const tab = this.getTargetTab(tabId);
    if (tab?.view.webContents.navigationHistory.canGoForward()) {
      tab.view.webContents.navigationHistory.goForward();
    }
    return this.getState();
  }

  reload(tabId?: string): EmbeddedBrowserState {
    const tab = this.getTargetTab(tabId);
    if (tab && !tab.view.webContents.isDestroyed()) {
      tab.view.webContents.reload();
    }
    return this.getState();
  }

  setTakeover(enabled: boolean, tabId?: string): EmbeddedBrowserState {
    const tab = this.getTargetTab(tabId);
    if (tab) {
      tab.takeoverActive = enabled;
      this.emitState();
    }
    return this.getState();
  }

  togglePip(tabId?: string): EmbeddedBrowserState {
    const target = this.getTargetTab(tabId);
    if (!target) return this.getState();

    if (this.pipTabId === target.id && this.pipWindow && !this.pipWindow.isDestroyed()) {
      this.dockPipView(target);
      return this.getState();
    }

    if (this.pipTabId && this.pipWindow && !this.pipWindow.isDestroyed()) {
      const prev = this.tabs.get(this.pipTabId);
      if (prev) this.dockPipView(prev);
    }

    if (this.attachedMainTabId === target.id && !this.mainWindow.isDestroyed()) {
      try {
        this.mainWindow.contentView.removeChildView(target.view);
      } catch {
        // ignore
      }
      this.attachedMainTabId = null;
    }

    const pipWin = new BrowserWindow({
      width: 560,
      height: 400,
      minWidth: 360,
      minHeight: 260,
      alwaysOnTop: true,
      fullscreenable: false,
      maximizable: false,
      minimizable: false,
      ...(process.platform === "darwin"
        ? {
            type: "panel" as const,
            hiddenInMissionControl: true,
            excludedFromShownWindowsMenu: true,
          }
        : {}),
      backgroundColor: "#0c1018",
      title: `SapBot PiP — ${target.title || target.url}`,
      autoHideMenuBar: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });
    hardenAppWebContents(pipWin.webContents, path.join(CURRENT_DIR, "../renderer/index.html"), shell);

    pipWin.contentView.addChildView(target.view);
    const fitPip = () => {
      if (pipWin.isDestroyed() || target.view.webContents.isDestroyed()) return;
      const [w = 560, h = 400] = pipWin.getContentSize();
      target.view.setBounds({ x: 0, y: 0, width: w, height: h });
      target.view.setVisible(true);
    };
    fitPip();
    pipWin.on("resize", fitPip);

    pipWin.on("close", () => {
      // Detach the WebContentsView BEFORE Electron destroys pipWin so closing PiP with the red X
      // preserves the tab's webContents intact for re-docking into the main Inspector.
      if (!pipWin.isDestroyed()) {
        try {
          pipWin.contentView.removeChildView(target.view);
        } catch {
          // ignore if already detached
        }
      }
    });

    pipWin.on("closed", () => {
      if (this.pipWindow === pipWin) {
        this.pipWindow = null;
        this.pipTabId = null;
        if (
          this.tabs.has(target.id) &&
          !target.view.webContents.isDestroyed() &&
          !this.mainWindow.isDestroyed()
        ) {
          if (this.activeTabId === target.id) {
            this.attachActiveTabToMain();
          }
        }
        this.emitState();
      }
    });

    this.pipWindow = pipWin;
    this.pipTabId = target.id;
    this.emitState();
    return this.getState();
  }

  private dockPipView(tab: InternalTab): void {
    const win = this.pipWindow;
    this.pipWindow = null;
    this.pipTabId = null;
    if (win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(tab.view);
      } catch {
        // ignore
      }
      win.close();
    }
    this.activeTabId = tab.id;
    this.attachActiveTabToMain();
    this.emitState();
  }

  async startRecorder(tabId?: string): Promise<EmbeddedBrowserState> {
    const tab = this.getTargetTab(tabId);
    if (!tab) return this.getState();

    tab.recording = true;
    tab.recordedActions = [
      {
        id: `rec-${crypto.randomUUID().slice(0, 8)}`,
        kind: "navigate",
        selector: null,
        url: tab.url || tab.view.webContents.getURL(),
        value: null,
        timestamp: new Date().toISOString(),
      },
    ];
    await tab.view.webContents
      .executeJavaScriptInIsolatedWorld(RECORDER_WORLD_ID, [{ code: buildRecorderInjectionScript() }])
      .catch(() => {});
    this.emitState();
    return this.getState();
  }

  async stopRecorder(tabId?: string): Promise<BrowserRecorderResult> {
    const tab = this.getTargetTab(tabId);
    if (!tab) {
      return {
        tabId: tabId ?? "",
        actions: [],
        playwrightScript: buildPlaywrightScript([], DEFAULT_BROWSER_URL),
      };
    }

    await this.drainTabDomRecorder(tab, true);

    const merged = [...tab.recordedActions].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    tab.recording = false;
    tab.recordedActions = merged;
    this.emitState();

    return {
      tabId: tab.id,
      actions: merged,
      playwrightScript: buildPlaywrightScript(merged, tab.url),
    };
  }

  setBounds(bounds: BrowserBounds): void {
    this.lastBounds = bounds;
    if (!this.activeTabId) return;
    if (this.pipTabId === this.activeTabId) return;
    const tab = this.tabs.get(this.activeTabId);
    if (!tab || this.mainWindow.isDestroyed()) return;

    if (bounds.width <= 10 || bounds.height <= 10) {
      tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      tab.view.setVisible(false);
      return;
    }

    if (this.attachedMainTabId !== tab.id) {
      this.attachActiveTabToMain();
    }
    tab.view.setVisible(true);
    tab.view.setBounds({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    });
  }

  close(): void {
    this.detachMainViewIfAttached();
    const pip = this.pipWindow;
    this.pipWindow = null;
    this.pipTabId = null;
    if (pip && !pip.isDestroyed()) {
      pip.close();
    }
    for (const tab of this.tabs.values()) {
      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close({ waitForBeforeUnload: false });
      }
    }
    this.tabs.clear();
    this.activeTabId = null;
    this.emitState();
  }

  dispose(): void {
    this.close();
  }

  private async ensureTab(rawUrl?: string, tabId?: string, profileId?: string): Promise<InternalTab> {
    const cleanProf = profileId?.trim() || "default";
    const existing =
      (tabId ? this.tabs.get(tabId) : null) ??
      (profileId
        ? (() => {
            const active = this.activeTabId ? this.tabs.get(this.activeTabId) : null;
            if (active && active.profileId === cleanProf) return active;
            return Array.from(this.tabs.values()).find((t) => t.profileId === cleanProf) ?? null;
          })()
        : this.getTargetTab());
    if (existing) {
      if (this.activeTabId !== existing.id) {
        this.activeTabId = existing.id;
        this.attachActiveTabToMain();
      }
      return existing;
    }
    return this.createTabInternal(rawUrl ?? DEFAULT_BROWSER_URL, cleanProf);
  }

  private async withProfileLock<T>(profileKey: string, fn: () => Promise<T>): Promise<T> {
    const key = profileKey.trim() || "default";
    const previous = this.profileActionLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.profileActionLocks.set(key, current);
    await previous.catch(() => {});
    try {
      return await fn();
    } finally {
      if (this.profileActionLocks.get(key) === current) {
        this.profileActionLocks.delete(key);
      }
      release();
    }
  }

  async executeAction(
    input: BrowserActionInput,
    lookupVaultSecret?: (
      id: string,
    ) => Promise<ResolvedBrowserVaultEntry | null> | ResolvedBrowserVaultEntry | null,
  ): Promise<Record<string, unknown>> {
    const resolvedTab = input.tabId ? this.tabs.get(input.tabId) : this.getTargetTab();
    const lockProfile = input.profileId?.trim() || resolvedTab?.profileId || "default";
    return this.withProfileLock(lockProfile, () => this.executeActionUnlocked(input, lookupVaultSecret));
  }

  private async executeActionUnlocked(
    input: BrowserActionInput,
    lookupVaultSecret?: (
      id: string,
    ) => Promise<ResolvedBrowserVaultEntry | null> | ResolvedBrowserVaultEntry | null,
  ): Promise<Record<string, unknown>> {
    const requestedTab = this.getTargetTab(input.tabId);
    if (requestedTab?.takeoverActive && !PASSIVE_ACTIONS.has(input.action)) {
      return {
        ...this.getState(),
        ok: false,
        action: input.action,
        error: "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
      };
    }

    if (input.action === "open" || input.action === "navigate") {
      if (requestedTab?.id) {
        browserSensitiveValueScrubber.clearTab(`desktop:${requestedTab.id}`);
      }
      if (!input.url) {
        return { ok: false, action: input.action, error: "URL is required for open/navigate." };
      }
      try {
        const state =
          input.tabId || input.profileId
            ? await this.open(input.url, undefined, {
                tabId: input.tabId,
                profileId: input.profileId,
              })
            : await this.navigate(input.url);
        return {
          ...state,
          ok: true,
          action: input.action,
        };
      } catch (err) {
        return {
          ...this.getState(),
          ok: false,
          action: input.action,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    if (input.action === "new_tab") {
      try {
        const state = await this.newTab(input.url, input.profileId ?? "default");
        return {
          ...state,
          ok: true,
          action: "new_tab",
        };
      } catch (err) {
        return {
          ...this.getState(),
          ok: false,
          action: "new_tab",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    if (input.action === "select_tab") {
      if (!input.tabId || !this.tabs.has(input.tabId)) {
        return {
          ...this.getState(),
          ok: false,
          action: "select_tab",
          error: `Browser tab "${input.tabId ?? ""}" not found.`,
        };
      }
      const state = this.selectTab(input.tabId);
      return {
        ...state,
        ok: true,
        action: "select_tab",
      };
    }

    if (input.action === "close_tab") {
      const targetId = input.tabId ?? this.activeTabId;
      if (targetId) browserSensitiveValueScrubber.clearTab(`desktop:${targetId}`);
      const state = targetId ? this.closeTab(targetId) : this.getState();
      return {
        ...state,
        ok: true,
        action: "close_tab",
      };
    }

    if (input.action === "close") {
      for (const id of this.tabs.keys()) {
        browserSensitiveValueScrubber.clearTab(`desktop:${id}`);
      }
      this.close();
      return {
        ...this.getState(),
        ok: true,
        action: "close",
      };
    }

    const tab = await this.ensureTab(input.url, input.tabId, input.profileId);
    if (tab.takeoverActive && !PASSIVE_ACTIONS.has(input.action)) {
      return {
        ...this.getState(),
        ok: false,
        action: input.action,
        error: "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
      };
    }

    const wc = tab.view.webContents;
    if (wc.isDestroyed()) {
      return {
        ...this.getState(),
        ok: false,
        action: input.action,
        error: "Browser tab webContents has been destroyed.",
      };
    }

    switch (input.action) {
      case "snapshot": {
        const text = (await wc.executeJavaScript("document.body?.innerText || ''")) as string;
        const interactive = await wc.executeJavaScript(`(() => {
          return Array.from(document.querySelectorAll("a,button,input,select,textarea")).slice(0, 60).map((el, i) => {
            const nameAttr = el.getAttribute("name");
            const safeSelector = el.id
              ? "#" + CSS.escape(el.id)
              : nameAttr
                ? el.tagName.toLowerCase() + '[name="' + CSS.escape(nameAttr) + '"]'
                : el.tagName.toLowerCase();
            return {
              index: i,
              tag: el.tagName.toLowerCase(),
              role: el.getAttribute("role"),
              text: (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").slice(0, 80),
              selector: safeSelector,
              href: el.getAttribute("href"),
              type: el.getAttribute("type"),
              value: typeof el.value === "string" && el.getAttribute("type") !== "password" ? el.value.slice(0, 60) : null
            };
          });
        })()`);
        if (wc.isDestroyed()) {
          return { ...this.getState(), ok: false, action: "snapshot", error: "Tab closed during snapshot." };
        }
        const tabKey = `desktop:${tab.id}`;
        const rawExcerpt = String(text).slice(0, 16_000);
        const excerpt = browserSensitiveValueScrubber.scrubText(tabKey, rawExcerpt);
        const scrubbedElements = browserSensitiveValueScrubber.scrubPayload(tabKey, interactive);
        return {
          ...this.getState(),
          ok: true,
          action: "snapshot",
          url: browserSensitiveValueScrubber.scrubText(tabKey, wc.getURL()),
          title: browserSensitiveValueScrubber.scrubText(tabKey, wc.getTitle()),
          text: excerpt,
          textExcerpt: excerpt,
          elements: scrubbedElements,
          capturedAt: new Date().toISOString(),
        };
      }

      case "extract_text": {
        const selector = input.selector ? JSON.stringify(input.selector) : "null";
        const extracted = (await wc.executeJavaScript(`(() => {
          const target = ${selector} ? document.querySelector(${selector}) : document.body;
          return target ? (target.innerText || target.textContent || "") : "";
        })()`)) as string;
        if (wc.isDestroyed()) {
          return {
            ...this.getState(),
            ok: false,
            action: "extract_text",
            error: "Tab closed during extract_text.",
          };
        }
        const tabKey = `desktop:${tab.id}`;
        return {
          ...this.getState(),
          ok: true,
          action: "extract_text",
          url: browserSensitiveValueScrubber.scrubText(tabKey, wc.getURL()),
          title: browserSensitiveValueScrubber.scrubText(tabKey, wc.getTitle()),
          text: browserSensitiveValueScrubber.scrubText(tabKey, String(extracted).slice(0, 24_000)),
        };
      }

      case "screenshot": {
        const image = await wc.capturePage();
        if (wc.isDestroyed()) {
          return {
            ...this.getState(),
            ok: false,
            action: "screenshot",
            error: "Tab closed during screenshot.",
          };
        }
        const wantPng = input.format === "png";
        const quality = Math.min(95, Math.max(30, Math.round(input.quality ?? 78)));
        const maxWidth = Math.min(3840, Math.max(320, Math.round(input.maxWidth ?? 1440)));
        let dataUrl: string;
        let format: "jpeg" | "png" = "png";
        const imgAny = image as unknown as {
          getSize?: () => { width: number; height: number };
          resize?: (opts: { width: number }) => typeof image;
          toJPEG?: (q: number) => Buffer;
          toDataURL: () => string;
        };
        if (!wantPng && typeof imgAny.toJPEG === "function") {
          let targetImg = imgAny;
          if (typeof imgAny.getSize === "function" && typeof imgAny.resize === "function") {
            const sz = imgAny.getSize();
            if (sz && sz.width > maxWidth) {
              targetImg = imgAny.resize({ width: maxWidth }) as typeof imgAny;
            }
          }
          const jpgBuf = targetImg.toJPEG?.(quality);
          if (jpgBuf && jpgBuf.length > 0) {
            dataUrl = `data:image/jpeg;base64,${jpgBuf.toString("base64")}`;
            format = "jpeg";
          } else {
            dataUrl = image.toDataURL();
          }
        } else {
          dataUrl = image.toDataURL();
        }
        return {
          ...this.getState(),
          ok: true,
          action: "screenshot",
          format,
          url: wc.getURL(),
          title: wc.getTitle(),
          dataUrl,
        };
      }

      case "batch": {
        const rawSteps = Array.isArray(input.steps) ? input.steps.slice(0, 20) : [];
        if (rawSteps.length === 0) {
          return {
            ...this.getState(),
            ok: false,
            action: "batch",
            error: "Provide at least 1 step in `steps` for batch browser action.",
          };
        }
        const results: Array<{ index: number; action: string; ok: boolean; error?: string }> = [];
        let lastSnapshot: Record<string, unknown> | undefined;
        let lastScreenshotDataUrl: string | undefined;
        let lastExtractedText: string | undefined;
        for (let i = 0; i < rawSteps.length; i += 1) {
          const step = rawSteps[i];
          if (!step) continue;
          const stepRes = await this.executeAction(
            {
              ...step,
              tabId: tab.id,
              profileId: input.profileId,
            } as BrowserActionInput,
            lookupVaultSecret,
          );
          const ok = stepRes.ok === true;
          results.push({
            index: i,
            action: step.action,
            ok,
            error: typeof stepRes.error === "string" ? stepRes.error : undefined,
          });
          if (step.action === "snapshot" && ok) {
            lastSnapshot = {
              url: stepRes.url,
              title: stepRes.title,
              textExcerpt: stepRes.textExcerpt,
              elements: stepRes.elements,
              capturedAt: stepRes.capturedAt,
            };
          }
          if (step.action === "screenshot" && ok && typeof stepRes.dataUrl === "string") {
            lastScreenshotDataUrl = stepRes.dataUrl;
          }
          if (step.action === "extract_text" && ok && typeof stepRes.text === "string") {
            lastExtractedText = stepRes.text;
          }
          if (!ok) {
            return {
              ...this.getState(),
              ok: false,
              action: "batch",
              completedSteps: i,
              totalSteps: rawSteps.length,
              results,
              lastSnapshot,
              lastScreenshotDataUrl,
              lastExtractedText,
              error:
                typeof stepRes.error === "string"
                  ? `Batch step ${i} (${step.action}) failed: ${stepRes.error}`
                  : `Batch step ${i} (${step.action}) failed.`,
            };
          }
        }
        return {
          ...this.getState(),
          ok: true,
          action: "batch",
          completedSteps: rawSteps.length,
          totalSteps: rawSteps.length,
          results,
          ...(lastSnapshot ? { lastSnapshot } : {}),
          ...(lastScreenshotDataUrl ? { dataUrl: lastScreenshotDataUrl } : {}),
          ...(lastExtractedText !== undefined ? { text: lastExtractedText } : {}),
          url: wc.isDestroyed() ? "" : wc.getURL(),
          title: wc.isDestroyed() ? "" : wc.getTitle(),
        };
      }

      case "click": {
        const selector = JSON.stringify(input.selector ?? "");
        const clicked = await wc.executeJavaScript(`(() => {
          const el = document.querySelector(${selector});
          if (!el) return false;
          el.scrollIntoView({ behavior: 'instant', block: 'center' });
          el.click();
          return true;
        })()`);
        if (wc.isDestroyed()) {
          return {
            ...this.getState(),
            ok: Boolean(clicked),
            action: "click",
            error: "Tab closed after click.",
          };
        }
        return {
          ...this.getState(),
          ok: Boolean(clicked),
          action: "click",
          url: wc.getURL(),
          error: clicked ? undefined : `Selector not found: ${input.selector}`,
        };
      }

      case "type": {
        const selector = JSON.stringify(input.selector ?? "");
        const text = JSON.stringify(input.text ?? "");
        const clearFirst = input.clearFirst !== false;
        const submit = Boolean(input.submit);
        const typed = await wc.executeJavaScript(`(() => {
          const el = document.querySelector(${selector});
          if (!el) return false;
          el.focus();
          const nextVal = ${clearFirst} ? ${text} : ((el.value || "") + ${text});
          const proto = el instanceof HTMLTextAreaElement
            ? window.HTMLTextAreaElement?.prototype
            : window.HTMLInputElement?.prototype;
          const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : undefined;
          if (nativeSetter) {
            nativeSetter.call(el, nextVal);
          } else {
            el.value = nextVal;
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          if (${submit} && el.form) {
            el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
          }
          return true;
        })()`);
        if (wc.isDestroyed()) {
          return {
            ...this.getState(),
            ok: Boolean(typed),
            action: "type",
            error: "Tab closed after type.",
          };
        }
        return {
          ...this.getState(),
          ok: Boolean(typed),
          action: "type",
          url: wc.getURL(),
          error: typed ? undefined : `Selector not found: ${input.selector}`,
        };
      }

      case "back": {
        if (wc.navigationHistory.canGoBack()) {
          wc.navigationHistory.goBack();
          await new Promise((r) => setTimeout(r, 250));
          if (wc.isDestroyed()) {
            return { ...this.getState(), ok: false, action: "back", error: "Tab closed." };
          }
          this.syncTabMeta(tab);
          this.emitState();
          return { ...this.getState(), ok: true, action: "back", url: wc.getURL() };
        }
        return { ...this.getState(), ok: false, action: "back", url: wc.getURL(), error: "Cannot go back." };
      }

      case "forward": {
        if (wc.navigationHistory.canGoForward()) {
          wc.navigationHistory.goForward();
          await new Promise((r) => setTimeout(r, 250));
          if (wc.isDestroyed()) {
            return { ...this.getState(), ok: false, action: "forward", error: "Tab closed." };
          }
          this.syncTabMeta(tab);
          this.emitState();
          return { ...this.getState(), ok: true, action: "forward", url: wc.getURL() };
        }
        return {
          ...this.getState(),
          ...({ ok: false, action: "forward", url: wc.getURL(), error: "Cannot go forward." } as const),
        };
      }

      case "reload": {
        wc.reload();
        await new Promise((r) => setTimeout(r, 300));
        if (wc.isDestroyed()) {
          return { ...this.getState(), ok: false, action: "reload", error: "Tab closed." };
        }
        this.syncTabMeta(tab);
        this.emitState();
        return { ...this.getState(), ok: true, action: "reload", url: wc.getURL() };
      }

      case "wait": {
        const ms = Math.min(15_000, Math.max(50, Math.round(input.waitMs ?? 1000)));
        await new Promise((r) => setTimeout(r, ms));
        this.syncTabMeta(tab);
        this.emitState();
        return { ...this.getState(), ok: true, action: "wait", waitedMs: ms, url: wc.getURL() };
      }

      case "autofill_vault": {
        if (!input.vaultItemId || !lookupVaultSecret) {
          return { ok: false, action: "autofill_vault", error: "vaultItemId and lookup function required." };
        }
        const entry = await lookupVaultSecret(input.vaultItemId);
        if (!entry) {
          return { ok: false, action: "autofill_vault", error: `Vault item ${input.vaultItemId} not found.` };
        }
        if (wc.isDestroyed()) {
          return { ok: false, action: "autofill_vault", error: "Browser tab was closed." };
        }
        const originCheck = validateVaultAutofillTargetUrl(wc.getURL(), entry);
        if (!originCheck.ok) {
          return {
            ok: false,
            action: "autofill_vault",
            error: originCheck.error,
          };
        }
        const tabKey = `desktop:${tab.id}`;
        let fillScript: string;
        if (entry.itemType === "card") {
          const card = parseVaultCardDetails(entry);
          if (!card) {
            return {
              ok: false,
              action: "autofill_vault",
              error: "Vault card item does not contain a valid card number.",
            };
          }
          browserSensitiveValueScrubber.registerCardSecret(tabKey, {
            cardNumber: card.cardNumber,
            cvc: card.cvc,
            cardHolder: card.cardHolder,
          });
          fillScript = buildCardAutofillScript({
            expectedOrigin: originCheck.tabUrl.origin,
            card,
          });
        } else {
          browserSensitiveValueScrubber.registerLoginSecret(tabKey, { password: entry.password });
          fillScript = buildLoginAutofillScript({
            expectedOrigin: originCheck.tabUrl.origin,
            userSelector: input.selector ?? "input[type='email'],input[type='text'],input[name*='user']",
            username: entry.username,
            password: entry.password,
          });
        }
        if (wc.isDestroyed()) {
          return { ok: false, action: "autofill_vault", error: "Browser tab was closed." };
        }
        const filled = (await wc.executeJavaScript(fillScript)) as {
          filled?: boolean;
          originMismatch?: boolean;
        };
        if (filled?.originMismatch) {
          return {
            ...this.getState(),
            ok: false,
            action: "autofill_vault",
            url: wc.getURL(),
            error: "Page origin changed during vault autofill; aborted for security.",
          };
        }
        return {
          ...this.getState(),
          ok: Boolean(filled?.filled),
          action: "autofill_vault",
          url: browserSensitiveValueScrubber.scrubText(tabKey, wc.getURL()),
          error: filled?.filled
            ? undefined
            : entry.itemType === "card"
              ? "No matching card inputs found on the page."
              : "No matching login inputs found on the page.",
        };
      }

      case "evaluate": {
        if (!input.script) {
          return { ok: false, action: "evaluate", error: "script is required for evaluate." };
        }
        const tabKey = `desktop:${tab.id}`;
        const result = await wc.executeJavaScript(input.script);
        return {
          ...this.getState(),
          ok: true,
          action: "evaluate",
          evaluationResult: browserSensitiveValueScrubber.scrubPayload(tabKey, result),
          url: browserSensitiveValueScrubber.scrubText(tabKey, wc.getURL()),
        };
      }

      case "run_script": {
        if (!input.script) {
          return { ok: false, action: "run_script", error: "script is required for run_script." };
        }
        const tabKey = `desktop:${tab.id}`;
        const runRes = await runSandboxedBrowserScript(
          input.script,
          async (step) =>
            this.executeActionUnlocked(
              { ...step, tabId: tab.id, profileId: tab.profileId },
              lookupVaultSecret,
            ),
          tabKey,
        );
        return {
          ...this.getState(),
          ok: runRes.ok,
          action: "run_script",
          result: runRes.result,
          logs: runRes.logs,
          stepCount: runRes.stepCount,
          url: browserSensitiveValueScrubber.scrubText(tabKey, wc.getURL()),
          ...(runRes.error ? { error: runRes.error } : {}),
        };
      }
    }
  }
}
