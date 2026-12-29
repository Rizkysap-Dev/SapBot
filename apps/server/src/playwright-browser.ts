import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import type {
  BrowserActionInput,
  BrowserControlState,
  BrowserFrameResult,
  BrowserProfileItem,
  BrowserRecordedAction,
  BrowserRecorderStopResult,
  BrowserTabState,
  BrowserViewerInput,
} from "@sapbot/contracts";
import {
  assertSafePublicUrl,
  assertSafePublicUrlSync,
  browserSensitiveValueScrubber,
  buildBrowserRecorderInjectionScript,
  buildCardAutofillScript,
  buildLoginAutofillScript,
  buildPlaywrightScriptFromActions,
  isDisallowedIpAddress,
  parseVaultCardDetails,
  type ResolvedBrowserVaultEntry,
  resolveAndValidatePublicHost,
  resolveChromiumSandboxArgs,
  runSandboxedBrowserScript,
  sanitizeBrowserRecordedActions,
  validateVaultAutofillTargetUrl,
} from "@sapbot/core";
import { type BrowserContext, chromium, type Page } from "playwright-core";

export interface PlaywrightProxyResolution {
  id: string;
  name: string;
  scheme: "http" | "https" | "socks5";
  host: string;
  port: number;
  username?: string | null;
  password?: string | null;
  enabled: boolean;
}

const DEFAULT_BROWSER_URL = "https://www.google.com";
const DEFAULT_VIEWPORT = { width: 1280, height: 800 } as const;
const PASSIVE_ACTIONS = new Set<BrowserActionInput["action"]>(["snapshot", "screenshot", "extract_text"]);
const MAX_RECORDED_ACTIONS = 2000;

export type PlaywrightVaultEntry = ResolvedBrowserVaultEntry;

export interface PlaywrightBrowserManagerOptions {
  dataDir: string;
  headless?: boolean;
  executablePath?: string;
  resolveDns?: boolean;
  getProfiles?: () => BrowserProfileItem[];
  getProxies?: () => PlaywrightProxyResolution[];
  lookupVaultSecret?: (
    vaultItemId: string,
    agentId?: string,
  ) => Promise<PlaywrightVaultEntry | null> | PlaywrightVaultEntry | null;
  contextFactory?: (profileId: string) => Promise<BrowserContext>;
  onStateChange?: (state: BrowserControlState) => void;
}

export const MAX_OPEN_TABS = 8;
export const MAX_BROWSER_CONTEXTS = 2;
const TAB_IDLE_MS = 15 * 60_000;
const CONTEXT_IDLE_MS = 30 * 60_000;

interface ManagedTab {
  lastUsed: number;
  id: string;
  profileId: string;
  page: Page;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  takeoverActive: boolean;
  recording: boolean;
  recordedActions: BrowserRecordedAction[];
  historyUrls: string[];
  historyIndex: number;
}

function cleanProfileId(raw?: string): string {
  const clean = (raw ?? "default").trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  return clean || "default";
}

export function resolvePlaywrightHeadlessMode(
  options: { explicitHeadless?: boolean; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {},
): boolean {
  if (typeof options.explicitHeadless === "boolean") {
    return options.explicitHeadless;
  }
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const envRaw = env.SAPBOT_BROWSER_HEADLESS?.trim().toLowerCase();
  const desktopMode = env.SAPBOT_DESKTOP_MODE?.trim().toLowerCase();
  const desktopDisabled = desktopMode === "0" || desktopMode === "false" || desktopMode === "off";
  const hasDisplay = Boolean(env.DISPLAY?.trim());

  if (envRaw === "true" || envRaw === "1") return true;
  if (envRaw === "false" || envRaw === "0") {
    if (platform === "linux" && (desktopDisabled || !hasDisplay)) {
      return true;
    }
    return false;
  }
  if ((desktopMode === "1" || desktopMode === "true" || desktopMode === "xvfb") && hasDisplay) {
    return false;
  }
  return true;
}

function cleanStaleChromiumLocks(profileDir: string): void {
  const lockNames = ["SingletonLock", "SingletonCookie", "SingletonSocket"];
  for (const dir of [profileDir, path.join(profileDir, "Default")]) {
    for (const lockName of lockNames) {
      rmSync(path.join(dir, lockName), { force: true });
    }
  }
}

export function resolveChromiumExecutable(
  explicitPath?: string,
  env: NodeJS.ProcessEnv = process.env,
  pathExists: (candidate: string) => boolean = existsSync,
): string | undefined {
  if (explicitPath?.trim()) {
    return explicitPath.trim();
  }
  const envPath =
    env.SAPBOT_CHROMIUM_PATH?.trim() ||
    env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() ||
    env.CHROME_BIN?.trim();
  if (envPath && pathExists(envPath)) {
    return envPath;
  }
  const candidates = [
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  return candidates.find((p) => pathExists(p));
}

export function buildPlaywrightLaunchOptions(params: {
  headless: boolean;
  executablePath?: string;
  userAgent?: string;
  proxy?: { server: string; username?: string; password?: string };
  sandboxArgs: string[];
}) {
  const args = [
    ...params.sandboxArgs,
    "--disable-blink-features=AutomationControlled",
    "--password-store=basic",
    "--no-first-run",
    "--no-default-browser-check",
  ];
  return {
    headless: params.headless,
    ignoreDefaultArgs: ["--enable-automation"],
    ...(params.executablePath ? { executablePath: params.executablePath } : {}),
    ...(params.userAgent ? { userAgent: params.userAgent } : {}),
    ...(params.proxy ? { proxy: params.proxy } : {}),
    viewport: { width: 1280, height: 800 },
    args,
  };
}

export function normalizeAndValidatePlaywrightUrlSync(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("URL is required.");
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  const validated = assertSafePublicUrlSync(withScheme, { allowHttp: true });
  return validated.toString();
}

export async function normalizeAndValidatePlaywrightUrl(
  rawUrl: string,
  options?: { resolveDns?: boolean },
): Promise<string> {
  const normalized = normalizeAndValidatePlaywrightUrlSync(rawUrl);
  const validated = await assertSafePublicUrl(normalized, {
    allowHttp: true,
    resolveDns: options?.resolveDns ?? true,
  });
  return validated.toString();
}

export function validateVaultOriginForUrl(
  currentUrl: string,
  entry: PlaywrightVaultEntry,
): { ok: true; tabUrl: URL } | { ok: false; error: string } {
  return validateVaultAutofillTargetUrl(currentUrl, entry);
}

export class PlaywrightBrowserManager {
  readonly #options: PlaywrightBrowserManagerOptions;
  readonly #contexts = new Map<string, BrowserContext>();
  readonly #contextLocks = new Map<string, Promise<BrowserContext>>();
  readonly #profileActionLocks = new Map<string, Promise<void>>();
  readonly #tabs = new Map<string, ManagedTab>();
  readonly #stateListeners = new Set<(state: BrowserControlState) => void>();
  readonly #wiredPages = new WeakSet<Page>();
  #activeTabId: string | null = null;
  #tabSeq = 0;
  #idleTimer: ReturnType<typeof setInterval> | null = null;
  readonly #contextActivity = new Map<string, number>();
  #capacity = Promise.resolve();

  // Serialize allocation and eviction across profiles, without serializing navigation.
  private withCapacity<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#capacity.then(task);
    this.#capacity = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private touch(tab: ManagedTab): ManagedTab {
    tab.lastUsed = Date.now();
    this.#contextActivity.set(tab.profileId, tab.lastUsed);
    return tab;
  }

  private canRelease(tab: ManagedTab): boolean {
    return !tab.takeoverActive && !tab.recording && !tab.loading;
  }

  private releaseTab(tab: ManagedTab): Promise<void> {
    this.#tabs.delete(tab.id);
    browserSensitiveValueScrubber.clearTab(`playwright:${tab.id}`);
    if (this.#activeTabId === tab.id) this.#activeTabId = this.#tabs.keys().next().value ?? null;
    return tab.page.close();
  }

  private canReleaseContext(id: string): boolean {
    return (
      !this.#profileActionLocks.has(id) &&
      !Array.from(this.#tabs.values()).some((t) => t.profileId === id && !this.canRelease(t))
    );
  }

  async reapIdleSessions(now = Date.now()): Promise<void> {
    await this.withCapacity(async () => {
      let changed = false;
      for (const tab of this.#tabs.values()) {
        if (
          now - tab.lastUsed > TAB_IDLE_MS &&
          this.canRelease(tab) &&
          !this.#profileActionLocks.has(tab.profileId)
        ) {
          await this.releaseTab(tab);
          changed = true;
        }
      }
      for (const [id, last] of this.#contextActivity) {
        if (now - last > CONTEXT_IDLE_MS && this.canReleaseContext(id)) await this.closeProfileSessions(id);
      }
      if (changed) await this.emitState();
    });
  }

  #pruneTimer: ReturnType<typeof setInterval> | null = null;
  #closed = false;

  constructor(options: PlaywrightBrowserManagerOptions) {
    this.#options = options;
    if (options.onStateChange) {
      this.#stateListeners.add(options.onStateChange);
    }
  }

  onStateChange(listener: (state: BrowserControlState) => void): () => void {
    this.#stateListeners.add(listener);
    return () => {
      this.#stateListeners.delete(listener);
    };
  }

  private notifyStateListeners(state: BrowserControlState): void {
    for (const listener of this.#stateListeners) {
      try {
        listener(state);
      } catch {
        // Isolate listener errors
      }
    }
  }

  private async emitState(activeTab?: ManagedTab): Promise<BrowserControlState> {
    const state = await this.buildStateSnapshot(activeTab);
    this.notifyStateListeners(state);
    return state;
  }

  private resolveHeadlessMode(): boolean {
    return resolvePlaywrightHeadlessMode({ explicitHeadless: this.#options.headless });
  }

  private async validateProxyTarget(scheme: string, rawHost: string, rawPort: number): Promise<string> {
    const cleanScheme = scheme.toLowerCase().replace(/:$/, "");
    if (cleanScheme !== "http" && cleanScheme !== "https" && cleanScheme !== "socks5") {
      throw new Error(`Unsupported browser proxy scheme: ${scheme}`);
    }
    const cleanHost = rawHost
      .trim()
      .toLowerCase()
      .replace(/^\[(.*)\]$/, "$1");
    if (
      !cleanHost ||
      cleanHost === "localhost" ||
      cleanHost.endsWith(".localhost") ||
      cleanHost.endsWith(".local") ||
      cleanHost.endsWith(".internal") ||
      isDisallowedIpAddress(cleanHost)
    ) {
      throw new Error(`Refusing private/local network address for browser proxy: ${rawHost}`);
    }
    if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
      throw new Error(`Invalid browser proxy port: ${rawPort}`);
    }
    if (this.#options.resolveDns !== false && !isIP(cleanHost)) {
      await resolveAndValidatePublicHost(cleanHost);
    }
    const formattedHost = cleanHost.includes(":") ? `[${cleanHost}]` : cleanHost;
    return `${cleanScheme}://${formattedHost}:${rawPort}`;
  }

  private async resolveProfileSettings(profileId: string): Promise<{
    userAgent?: string;
    proxy?: { server: string; username?: string; password?: string };
  }> {
    const profiles = this.#options.getProfiles?.() ?? [];
    const matchedProfile = profiles.find((p) => p.id === profileId || p.name === profileId);
    const userAgent = matchedProfile?.userAgent?.trim() || undefined;

    if (matchedProfile?.proxyUrl?.trim()) {
      const raw = matchedProfile.proxyUrl.trim();
      const candidate = /^[a-z0-9+.-]+:\/\//i.test(raw) ? raw : `http://${raw}`;
      let parsed: URL;
      try {
        parsed = new URL(candidate);
      } catch {
        throw new Error(`Invalid browser profile proxyUrl: ${raw}`);
      }
      const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
      const defaultPort = scheme === "https" ? 443 : scheme === "socks5" ? 1080 : 8080;
      const port = parsed.port ? Number(parsed.port) : defaultPort;
      const server = await this.validateProxyTarget(scheme, parsed.hostname, port);
      return {
        userAgent,
        proxy: {
          server,
          ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
          ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
        },
      };
    }

    const activeProxy = (this.#options.getProxies?.() ?? []).find((p) => p.enabled);
    if (activeProxy) {
      const server = await this.validateProxyTarget(activeProxy.scheme, activeProxy.host, activeProxy.port);
      return {
        userAgent,
        proxy: {
          server,
          ...(activeProxy.username ? { username: activeProxy.username } : {}),
          ...(activeProxy.password ? { password: activeProxy.password } : {}),
        },
      };
    }

    return { userAgent };
  }

  private evictContext(cleanId: string, targetContext: BrowserContext): void {
    if (this.#contexts.get(cleanId) !== targetContext) return;
    this.#contexts.delete(cleanId);
    this.#contextActivity.delete(cleanId);
    for (const [tabId, tab] of this.#tabs.entries()) {
      if (tab.profileId === cleanId) {
        browserSensitiveValueScrubber.clearTab(`playwright:${tabId}`);
        this.#tabs.delete(tabId);
        if (this.#activeTabId === tabId) {
          this.#activeTabId = null;
        }
      }
    }
  }

  /**
   * Pre-launches the persistent Chromium context for a profile in the background so the
   * first agent browser call avoids a 3–6s cold-start delay on low-vCPU VPS hosts.
   */
  async warmUp(profileId = "default"): Promise<boolean> {
    if (this.#closed) return false;
    try {
      await this.withCapacity(() => this.getOrCreateContext(profileId));
      return true;
    } catch {
      return false;
    }
  }

  private async registerContext(id: string, context: BrowserContext): Promise<BrowserContext> {
    try {
      await this.attachRequestGuard(context);
      if (this.#closed) throw new Error("Playwright browser manager closed during context launch.");
    } catch (err) {
      await context.close().catch(() => {});
      throw err;
    }
    this.#contexts.set(id, context);
    this.#contextActivity.set(id, Date.now());
    context.on?.("close", () => this.evictContext(id, context));
    // Popups and restored pages also consume Chromium resources. Recheck after any
    // current allocation has claimed its page, without evicting a managed tab.
    const checkPages = () => {
      void this.withCapacity(() => this.trimUnmanagedPages(MAX_OPEN_TABS)).catch(() => {});
    };
    context.on?.("page", checkPages);
    checkPages();
    return context;
  }

  private async trimUnmanagedPages(limit: number): Promise<void> {
    const managed = new Set([...this.#tabs.values()].map((tab) => tab.page));
    const extra = [...this.#contexts.values()]
      .flatMap((context) => context.pages())
      .filter((page) => !page.isClosed() && !managed.has(page));
    for (const page of extra.slice(Math.max(0, limit - managed.size))) await page.close();
  }

  private async getOrCreateContext(profileId: string): Promise<BrowserContext> {
    if (this.#closed) {
      throw new Error("Playwright browser manager is closed.");
    }
    const cleanId = cleanProfileId(profileId);
    const existing = this.#contexts.get(cleanId);
    if (existing) {
      if (existing.browser?.()?.isConnected?.() !== false) {
        this.#contextActivity.set(cleanId, Date.now());
        return existing;
      }
      this.evictContext(cleanId, existing);
    }

    const inflight = this.#contextLocks.get(cleanId);
    if (inflight) {
      return inflight;
    }

    if (this.#contexts.size >= MAX_BROWSER_CONTEXTS) {
      const candidate = [...this.#contextActivity]
        .filter(([id]) => this.canReleaseContext(id))
        .sort((a, b) => a[1] - b[1])[0];
      if (!candidate) throw new Error("Browser context limit reached. All profiles are in use.");
      await this.closeProfileSessions(candidate[0]);
    }
    const launchPromise = (async () => {
      const { userAgent, proxy } = await this.resolveProfileSettings(cleanId);

      if (this.#options.contextFactory) {
        const customCtx = await this.#options.contextFactory(cleanId);
        return this.registerContext(cleanId, customCtx);
      }

      const profileDir = path.join(this.#options.dataDir, "browser-profiles", cleanId);
      mkdirSync(profileDir, { recursive: true });
      cleanStaleChromiumLocks(profileDir);

      const headless = this.resolveHeadlessMode();
      const executablePath = resolveChromiumExecutable(this.#options.executablePath);
      const sandboxResolution = resolveChromiumSandboxArgs({ includeBackgroundNetworking: true });

      const context = await chromium.launchPersistentContext(
        profileDir,
        buildPlaywrightLaunchOptions({
          headless,
          executablePath,
          userAgent,
          proxy,
          sandboxArgs: sandboxResolution.args,
        }),
      );

      return this.registerContext(cleanId, context);
    })();

    this.#contextLocks.set(cleanId, launchPromise);
    try {
      return await launchPromise;
    } finally {
      this.#contextLocks.delete(cleanId);
    }
  }

  private async attachRequestGuard(context: BrowserContext): Promise<void> {
    // Per-context fast-path cache for already-validated public hostnames (60s TTL).
    // Prevents 100-300 redundant async DNS validations per page while still running
    // synchronous private/loopback/metadata checks on every single request.
    const validatedHostExpiry = new Map<string, number>();
    const HOST_TTL_MS = 60_000;
    const resolveDns = this.#options.resolveDns ?? true;

    await context.route("**/*", async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:") || reqUrl === "about:blank") {
        await route.continue().catch(() => {});
        return;
      }
      try {
        const parsed = assertSafePublicUrlSync(reqUrl, { allowHttp: true });
        const hostKey = parsed.hostname.toLowerCase();
        const now = Date.now();
        const cachedUntil = validatedHostExpiry.get(hostKey);
        if (cachedUntil !== undefined && cachedUntil > now) {
          await route.continue().catch(() => {});
          return;
        }
        await assertSafePublicUrl(reqUrl, {
          allowHttp: true,
          resolveDns,
        });
        if (validatedHostExpiry.size >= 512) {
          const oldest = validatedHostExpiry.keys().next().value;
          if (oldest !== undefined) validatedHostExpiry.delete(oldest);
        }
        validatedHostExpiry.set(hostKey, now + HOST_TTL_MS);
        await route.continue().catch(() => {});
      } catch {
        await route.abort("accessdenied").catch(() => {});
      }
    });
  }

  private getTargetTab(tabId?: string, requiredProfileId?: string): ManagedTab | null {
    const cleanRequired = requiredProfileId ? cleanProfileId(requiredProfileId) : undefined;
    if (tabId) {
      const found = this.#tabs.get(tabId);
      if (found && !found.page.isClosed()) {
        if (cleanRequired && found.profileId !== cleanRequired) {
          throw new Error(
            `Access denied: browser tab "${tabId}" belongs to profile "${found.profileId}", not "${cleanRequired}".`,
          );
        }
        return this.touch(found);
      }
      if (found) {
        this.#tabs.delete(tabId);
        if (this.#activeTabId === tabId) {
          this.#activeTabId = null;
        }
      }
      return null;
    }
    if (this.#activeTabId) {
      const active = this.#tabs.get(this.#activeTabId);
      if (active && !active.page.isClosed()) {
        if (!cleanRequired || active.profileId === cleanRequired) {
          return this.touch(active);
        }
      } else {
        this.#tabs.delete(this.#activeTabId);
        this.#activeTabId = null;
      }
    }
    for (const [id, tab] of this.#tabs.entries()) {
      if (!tab.page.isClosed()) {
        if (cleanRequired && tab.profileId !== cleanRequired) {
          continue;
        }
        this.#activeTabId = id;
        return this.touch(tab);
      }
      this.#tabs.delete(id);
    }
    return null;
  }

  private recordTabNavigation(tab: ManagedTab, rawUrl: string): void {
    const url = rawUrl.trim();
    if (!url || url === "about:blank") return;
    if (tab.historyIndex >= 0 && tab.historyUrls[tab.historyIndex] === url) {
      tab.canGoBack = tab.historyIndex > 0;
      tab.canGoForward = tab.historyIndex < tab.historyUrls.length - 1;
      return;
    }
    tab.historyUrls = [...tab.historyUrls.slice(0, tab.historyIndex + 1), url];
    tab.historyIndex = tab.historyUrls.length - 1;
    tab.canGoBack = tab.historyIndex > 0;
    tab.canGoForward = false;
  }

  private appendRecordedNavigation(tab: ManagedTab, rawUrl: string): void {
    if (!tab.recording) return;
    const url = rawUrl.trim();
    if (!url) return;
    const last = tab.recordedActions[tab.recordedActions.length - 1];
    if (last && last.kind === "navigate" && last.url === url) {
      return;
    }
    tab.recordedActions.push({
      id: `rec-${randomUUID().slice(0, 8)}`,
      kind: "navigate",
      selector: null,
      url,
      value: null,
      timestamp: new Date().toISOString(),
    });
    if (tab.recordedActions.length > MAX_RECORDED_ACTIONS) {
      tab.recordedActions = tab.recordedActions.slice(-MAX_RECORDED_ACTIONS);
    }
  }

  private async injectRecorderIfActive(tab: ManagedTab): Promise<void> {
    if (!tab.recording || tab.page.isClosed()) return;
    if (typeof tab.page.evaluate !== "function") return;
    await tab.page.evaluate(buildBrowserRecorderInjectionScript()).catch(() => {});
  }

  private async drainTabDomRecorder(tab: ManagedTab, stop = false): Promise<void> {
    if (!tab.recording || tab.page.isClosed()) return;
    if (typeof tab.page.evaluate !== "function") return;
    const fnName = stop ? "__sapbotStopRecorder" : "__sapbotDrainRecorded";
    const drained = await tab.page
      .evaluate(`typeof globalThis.${fnName} === "function" ? globalThis.${fnName}() : []`)
      .catch(() => []);
    const sanitized = sanitizeBrowserRecordedActions(drained);
    if (sanitized.length > 0) {
      const combined = [...tab.recordedActions, ...sanitized];
      tab.recordedActions =
        combined.length > MAX_RECORDED_ACTIONS ? combined.slice(-MAX_RECORDED_ACTIONS) : combined;
    }
  }

  private wireTabPageEvents(tab: ManagedTab): void {
    const page = tab.page;
    if (this.#wiredPages.has(page) || typeof page.on !== "function") {
      return;
    }
    this.#wiredPages.add(page);

    page.on("framenavigated", (frame) => {
      const isMain = typeof page.mainFrame !== "function" || frame === page.mainFrame();
      if (!isMain) return;
      const navUrl = typeof frame?.url === "function" ? frame.url() : page.url();
      this.recordTabNavigation(tab, navUrl);
      this.appendRecordedNavigation(tab, navUrl);
      void this.emitState().catch(() => {});
    });

    page.on("load", () => {
      tab.loading = false;
      void this.injectRecorderIfActive(tab)
        .then(() => this.emitState())
        .catch(() => {});
    });

    page.on("close", () => {
      if (this.#tabs.get(tab.id) === tab) {
        this.#tabs.delete(tab.id);
        if (this.#activeTabId === tab.id) {
          const remaining = Array.from(this.#tabs.values()).find((t) => !t.page.isClosed());
          this.#activeTabId = remaining?.id ?? null;
        }
        void this.emitState().catch(() => {});
      }
    });
  }

  private async ensureTab(
    tabId?: string,
    profileId?: string,
    createNew = false,
    requiredProfileId?: string,
  ): Promise<ManagedTab> {
    return this.withCapacity(() => this.allocateTab(tabId, profileId, createNew, requiredProfileId));
  }

  private async allocateTab(
    tabId?: string,
    profileId?: string,
    createNew = false,
    requiredProfileId?: string,
  ): Promise<ManagedTab> {
    const cleanProf = cleanProfileId(requiredProfileId ?? profileId);
    const cleanRequired = requiredProfileId ? cleanProfileId(requiredProfileId) : undefined;
    if (tabId && this.#tabs.has(tabId)) {
      const found = this.#tabs.get(tabId);
      if (found && !found.page.isClosed()) {
        if (cleanRequired && found.profileId !== cleanRequired) {
          throw new Error(
            `Access denied: browser tab "${tabId}" belongs to profile "${found.profileId}", not "${cleanRequired}".`,
          );
        }
        if (!createNew) {
          this.#activeTabId = found.id;
          return this.touch(found);
        }
      } else {
        this.#tabs.delete(tabId);
      }
    }

    if (!createNew && this.#activeTabId) {
      const active = this.#tabs.get(this.#activeTabId);
      if (
        active &&
        !active.page.isClosed() &&
        (!profileId && !cleanRequired ? true : active.profileId === cleanProf)
      ) {
        return this.touch(active);
      }
    }

    if (!createNew && (profileId || cleanRequired)) {
      const profileTab = Array.from(this.#tabs.values()).find(
        (t) => !t.page.isClosed() && t.profileId === cleanProf,
      );
      if (profileTab) {
        this.#activeTabId = profileTab.id;
        return this.touch(profileTab);
      }
    }

    const context = await this.getOrCreateContext(cleanProf);
    if (this.#tabs.size >= MAX_OPEN_TABS) {
      const oldest = [...this.#tabs.values()]
        .filter(
          (tab) =>
            this.canRelease(tab) &&
            (tab.profileId === cleanProf || !this.#profileActionLocks.has(tab.profileId)),
        )
        .sort((a, b) => a.lastUsed - b.lastUsed)[0];
      if (!oldest) throw new Error("Browser tab limit reached. All tabs are in use.");
      await this.releaseTab(oldest);
    }
    const existingPages = context.pages().filter((p) => !p.isClosed());
    const trackedPages = new Set(Array.from(this.#tabs.values()).map((t) => t.page));
    const reusedPage = existingPages.find(
      (p) => !trackedPages.has(p) && (!createNew || p.url() === "about:blank"),
    );
    if (!reusedPage) await this.trimUnmanagedPages(MAX_OPEN_TABS - 1);
    const page = reusedPage ?? (await context.newPage());
    let id = tabId?.trim();
    while (!id || this.#tabs.has(id)) id = `vps-tab-${++this.#tabSeq}`;
    const initialUrl = page.url();
    const tab: ManagedTab = {
      id,
      lastUsed: Date.now(),
      profileId: cleanProf,
      page,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      takeoverActive: false,
      recording: false,
      recordedActions: [],
      historyUrls: initialUrl && initialUrl !== "about:blank" ? [initialUrl] : [],
      historyIndex: initialUrl && initialUrl !== "about:blank" ? 0 : -1,
    };
    this.wireTabPageEvents(tab);
    this.#tabs.set(id, tab);
    this.#activeTabId = id;
    return this.touch(tab);
  }

  private async buildStateSnapshot(
    activeTab?: ManagedTab,
    filterProfileId?: string,
  ): Promise<BrowserControlState> {
    const cleanFilter = filterProfileId ? cleanProfileId(filterProfileId) : undefined;
    const tabs: BrowserTabState[] = [];
    for (const [id, t] of this.#tabs.entries()) {
      if (t.page.isClosed()) {
        this.#tabs.delete(id);
        continue;
      }
      if (cleanFilter && t.profileId !== cleanFilter) {
        continue;
      }
      const title = await t.page.title().catch(() => "");
      tabs.push({
        tabId: t.id,
        title,
        url: t.page.url(),
        loading: t.loading,
        canGoBack: t.canGoBack,
        canGoForward: t.canGoForward,
        profileId: t.profileId,
        takeoverActive: t.takeoverActive,
        pipOpen: false,
        recording: t.recording,
        recordedActions: [...t.recordedActions],
      });
    }
    const candidateActive =
      activeTab && !activeTab.page.isClosed()
        ? activeTab
        : this.#activeTabId
          ? this.#tabs.get(this.#activeTabId)
          : undefined;
    const current =
      candidateActive &&
      !candidateActive.page.isClosed() &&
      (!cleanFilter || candidateActive.profileId === cleanFilter)
        ? candidateActive
        : undefined;
    const fallbackFirst = tabs[0];
    const currentTitle = current ? await current.page.title().catch(() => "") : (fallbackFirst?.title ?? "");
    return {
      open: tabs.length > 0,
      url: current ? current.page.url() : (fallbackFirst?.url ?? ""),
      title: currentTitle,
      loading: current?.loading ?? fallbackFirst?.loading ?? false,
      activeTabId: current?.id ?? fallbackFirst?.tabId ?? null,
      pipTabId: null,
      tabs,
      engine: "playwright-chromium",
      headless: this.resolveHeadlessMode(),
    };
  }

  async getState(): Promise<BrowserControlState> {
    const active = this.#activeTabId ? this.#tabs.get(this.#activeTabId) : undefined;
    return this.buildStateSnapshot(active);
  }

  async setTakeover(enabled: boolean, tabId?: string): Promise<BrowserControlState> {
    const tab = this.getTargetTab(tabId);
    if (tab) {
      tab.takeoverActive = enabled;
      return this.emitState(tab);
    }
    return this.getState();
  }

  async startRecorder(tabId?: string): Promise<BrowserControlState> {
    const tab = this.getTargetTab(tabId);
    if (!tab) {
      return this.getState();
    }
    tab.recording = true;
    tab.recordedActions = [
      {
        id: `rec-${randomUUID().slice(0, 8)}`,
        kind: "navigate",
        selector: null,
        url: tab.page.url() || "about:blank",
        value: null,
        timestamp: new Date().toISOString(),
      },
    ];
    await this.injectRecorderIfActive(tab);
    return this.emitState(tab);
  }

  async stopRecorder(tabId?: string): Promise<BrowserRecorderStopResult> {
    const tab = this.getTargetTab(tabId);
    if (!tab) {
      return {
        tabId: tabId ?? "",
        actions: [],
        playwrightScript: buildPlaywrightScriptFromActions([], DEFAULT_BROWSER_URL),
      };
    }

    await this.drainTabDomRecorder(tab, true);
    const merged = [...tab.recordedActions].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    tab.recording = false;
    tab.recordedActions = merged;
    await this.emitState(tab);

    return {
      tabId: tab.id,
      actions: merged,
      playwrightScript: buildPlaywrightScriptFromActions(merged, tab.page.url()),
    };
  }

  async capturePreviewFrame(tabId?: string, options?: { quality?: number }): Promise<BrowserFrameResult> {
    const tab = this.getTargetTab(tabId);
    if (!tab || tab.page.isClosed()) {
      const state = await this.getState();
      return {
        dataUrl: "",
        width: 0,
        height: 0,
        url: "",
        title: "",
        state,
      };
    }
    const quality = Math.min(100, Math.max(20, Math.round(options?.quality ?? 75)));
    const buf = await tab.page.screenshot({ type: "jpeg", quality, fullPage: false, timeout: 15_000 });
    const viewport = tab.page.viewportSize?.() ?? DEFAULT_VIEWPORT;
    const url = tab.page.url();
    const title = await tab.page.title().catch(() => "");
    const state = await this.buildStateSnapshot(tab);
    return {
      dataUrl: `data:image/jpeg;base64,${buf.toString("base64")}`,
      width: viewport.width,
      height: viewport.height,
      url,
      title,
      state,
    };
  }

  async dispatchViewerInput(
    tabId: string | undefined,
    input: BrowserViewerInput,
  ): Promise<{ ok: boolean; state: BrowserControlState }> {
    const targetTabId = tabId ?? input.tabId;
    const tab = this.getTargetTab(targetTabId);
    if (!tab || tab.page.isClosed()) {
      throw new Error(targetTabId ? `Browser tab "${targetTabId}" not found.` : "No active browser tab.");
    }
    const page = tab.page;
    const prevUrl = page.url();
    const prevActionCount = tab.recordedActions.length;

    if (input.type === "mouse") {
      const viewport = page.viewportSize?.() ?? DEFAULT_VIEWPORT;
      const rawX = input.normalized ? input.x * viewport.width : input.x;
      const rawY = input.normalized ? input.y * viewport.height : input.y;
      const x = Math.max(0, Math.min(viewport.width, Math.round(rawX)));
      const y = Math.max(0, Math.min(viewport.height, Math.round(rawY)));
      const button = input.button ?? "left";

      switch (input.action) {
        case "move":
          await page.mouse.move(x, y);
          break;
        case "click":
          await page.mouse.click(x, y, {
            button,
            ...(input.clickCount ? { clickCount: input.clickCount } : {}),
          });
          break;
        case "dblclick":
          await page.mouse.dblclick(x, y, { button });
          break;
        case "down":
          await page.mouse.move(x, y);
          await page.mouse.down({ button });
          break;
        case "up":
          await page.mouse.move(x, y);
          await page.mouse.up({ button });
          break;
        case "wheel":
          await page.mouse.move(x, y);
          await page.mouse.wheel(input.deltaX ?? 0, input.deltaY ?? 0);
          break;
      }
    } else {
      switch (input.action) {
        case "press": {
          if (!input.key) {
            throw new Error("key is required for key press.");
          }
          const modifiers = input.modifiers ?? [];
          for (const mod of modifiers) {
            await page.keyboard.down(mod);
          }
          try {
            await page.keyboard.press(input.key);
          } finally {
            for (let i = modifiers.length - 1; i >= 0; i -= 1) {
              const mod = modifiers[i];
              if (mod) {
                await page.keyboard.up(mod).catch(() => {});
              }
            }
          }
          break;
        }
        case "down":
          if (!input.key) {
            throw new Error("key is required for key down.");
          }
          await page.keyboard.down(input.key);
          break;
        case "up":
          if (!input.key) {
            throw new Error("key is required for key up.");
          }
          await page.keyboard.up(input.key);
          break;
        case "type":
          if (input.text === undefined) {
            throw new Error("text is required for key type.");
          }
          await page.keyboard.type(input.text);
          break;
      }
    }

    if (tab.recording) {
      await this.drainTabDomRecorder(tab, false);
    }

    const nextUrl = page.url();
    if (nextUrl !== prevUrl) {
      this.recordTabNavigation(tab, nextUrl);
      this.appendRecordedNavigation(tab, nextUrl);
      await this.injectRecorderIfActive(tab);
    }

    const state = await this.buildStateSnapshot(tab);
    const shouldNotify =
      nextUrl !== prevUrl ||
      tab.recordedActions.length !== prevActionCount ||
      !(input.type === "mouse" && input.action === "move");
    if (shouldNotify) {
      this.notifyStateListeners(state);
    }
    return { ok: true, state };
  }

  async #withProfileLock<T>(profileKey: string, fn: () => Promise<T>): Promise<T> {
    const key = cleanProfileId(profileKey);
    const previous = this.#profileActionLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#profileActionLocks.set(key, current);
    await previous.catch(() => {});
    try {
      return await fn();
    } finally {
      if (this.#profileActionLocks.get(key) === current) {
        this.#profileActionLocks.delete(key);
      }
      release();
    }
  }

  async executeAction(
    input: BrowserActionInput,
    agentId?: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const existingTargetTab = input.tabId
      ? this.#tabs.get(input.tabId)
      : input.action !== "new_tab" && input.action !== "open" && this.#activeTabId
        ? this.#tabs.get(this.#activeTabId)
        : undefined;
    const lockProfile =
      (existingTargetTab && !existingTargetTab.page.isClosed() ? existingTargetTab.profileId : undefined) ??
      input.profileId ??
      "default";
    return this.#withProfileLock(lockProfile, () => this.#executeActionUnlocked(input, agentId, signal));
  }

  private async closeProfileSessions(profileId: string): Promise<void> {
    const cleanProf = cleanProfileId(profileId);
    const tabsToClose = Array.from(this.#tabs.values()).filter((t) => t.profileId === cleanProf);
    for (const tab of tabsToClose) {
      browserSensitiveValueScrubber.clearTab(`playwright:${tab.id}`);
      this.#tabs.delete(tab.id);
      if (this.#activeTabId === tab.id) {
        this.#activeTabId = null;
      }
      await tab.page.close().catch(() => {});
    }
    const ctx = this.#contexts.get(cleanProf);
    if (ctx) {
      this.#contexts.delete(cleanProf);
      this.#contextActivity.delete(cleanProf);
      await ctx.close().catch(() => {});
    }
    if (!this.#activeTabId) {
      const remaining = Array.from(this.#tabs.values()).find((t) => !t.page.isClosed());
      this.#activeTabId = remaining?.id ?? null;
    }
    if (tabsToClose.length > 0 || ctx) {
      await this.emitState();
    }
  }

  private async finalizeActionResult(
    result: Record<string, unknown>,
    scopedProfileId?: string,
  ): Promise<Record<string, unknown>> {
    if (!scopedProfileId || !Array.isArray(result.tabs)) {
      return result;
    }
    const cleanScoped = cleanProfileId(scopedProfileId);
    const filteredTabs = (result.tabs as BrowserTabState[]).filter((t) => t.profileId === cleanScoped);
    const activeStillVisible =
      typeof result.activeTabId === "string" && filteredTabs.some((t) => t.tabId === result.activeTabId);
    const fallback = filteredTabs[0];
    return {
      ...result,
      open: filteredTabs.length > 0,
      tabs: filteredTabs,
      activeTabId: activeStillVisible ? result.activeTabId : (fallback?.tabId ?? null),
      ...(activeStillVisible
        ? {}
        : {
            url: fallback?.url ?? "",
            title: fallback?.title ?? "",
            loading: fallback?.loading ?? false,
          }),
    };
  }

  async #executeActionUnlocked(
    input: BrowserActionInput,
    agentId?: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const scopedProfileId = agentId && input.profileId?.trim() ? cleanProfileId(input.profileId) : undefined;
    const result = await this.#executeActionBody(input, agentId, scopedProfileId, signal);
    return this.finalizeActionResult(result, scopedProfileId);
  }

  async #executeActionBody(
    input: BrowserActionInput,
    agentId: string | undefined,
    scopedProfileId: string | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    try {
      if (input.action === "close") {
        const lockedTab = agentId
          ? Array.from(this.#tabs.values()).find(
              (t) =>
                !t.page.isClosed() &&
                t.takeoverActive &&
                (!scopedProfileId || t.profileId === scopedProfileId),
            )
          : undefined;
        if (lockedTab) {
          return {
            ...(await this.buildStateSnapshot(lockedTab, scopedProfileId)),
            ok: false,
            action: input.action,
            error:
              "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
          };
        }
        if (scopedProfileId) {
          await this.closeProfileSessions(scopedProfileId);
        } else {
          await this.closeAllSessions();
        }
        const state = await this.buildStateSnapshot(undefined, scopedProfileId);
        return {
          ...state,
          ok: true,
          action: "close",
        };
      }

      if (input.action === "select_tab") {
        if (agentId) {
          const lockedTab = Array.from(this.#tabs.values()).find(
            (t) => !t.page.isClosed() && t.takeoverActive,
          );
          if (lockedTab) {
            return {
              ...(await this.buildStateSnapshot(lockedTab, scopedProfileId)),
              ok: false,
              action: input.action,
              error:
                "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
            };
          }
        }
        const tab = input.tabId ? this.#tabs.get(input.tabId) : undefined;
        if (!input.tabId || !tab) {
          return {
            ...(await this.buildStateSnapshot(undefined, scopedProfileId)),
            ok: false,
            action: "select_tab",
            error: `Browser tab "${input.tabId ?? ""}" not found.`,
          };
        }
        if (scopedProfileId && tab.profileId !== scopedProfileId) {
          return {
            ...(await this.buildStateSnapshot(undefined, scopedProfileId)),
            ok: false,
            action: "select_tab",
            error: `Access denied: browser tab "${input.tabId}" belongs to profile "${tab.profileId}", not "${scopedProfileId}".`,
          };
        }
        if (tab.page.isClosed()) {
          this.#tabs.delete(input.tabId);
          return {
            ...(await this.buildStateSnapshot(undefined, scopedProfileId)),
            ok: false,
            action: "select_tab",
            error: `Browser tab "${input.tabId}" is closed.`,
          };
        }
        this.#activeTabId = this.touch(tab).id;
        await tab.page.bringToFront().catch(() => {});
        const state = await this.emitState(tab);
        return {
          ...state,
          ok: true,
          action: "select_tab",
        };
      }

      if (input.action === "close_tab") {
        const targetId =
          input.tabId ??
          (scopedProfileId ? this.getTargetTab(undefined, scopedProfileId)?.id : this.#activeTabId);
        const closing = targetId ? this.#tabs.get(targetId) : undefined;
        if (!targetId || !closing) {
          return {
            ...(await this.buildStateSnapshot(undefined, scopedProfileId)),
            ok: true,
            action: "close_tab",
          };
        }
        if (scopedProfileId && closing.profileId !== scopedProfileId) {
          return {
            ...(await this.buildStateSnapshot(undefined, scopedProfileId)),
            ok: false,
            action: "close_tab",
            error: `Access denied: browser tab "${targetId}" belongs to profile "${closing.profileId}", not "${scopedProfileId}".`,
          };
        }
        if (agentId && closing.takeoverActive) {
          return {
            ...(await this.buildStateSnapshot(closing, scopedProfileId)),
            ok: false,
            action: input.action,
            error:
              "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
          };
        }
        browserSensitiveValueScrubber.clearTab(`playwright:${targetId}`);
        this.#tabs.delete(targetId);
        await closing.page.close().catch(() => {});
        if (this.#activeTabId === targetId) {
          const remaining = Array.from(this.#tabs.values()).find((t) => !t.page.isClosed());
          this.#activeTabId = remaining?.id ?? null;
        }
        const nextActive = this.#activeTabId ? this.#tabs.get(this.#activeTabId) : undefined;
        const state = await this.emitState(nextActive);
        return {
          ...state,
          ok: true,
          action: "close_tab",
        };
      }

      if (input.action === "new_tab") {
        if (agentId) {
          const lockedTab = Array.from(this.#tabs.values()).find(
            (t) => !t.page.isClosed() && t.takeoverActive,
          );
          if (lockedTab) {
            return {
              ...(await this.buildStateSnapshot(lockedTab, scopedProfileId)),
              ok: false,
              action: input.action,
              error:
                "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
            };
          }
        }
        const tab = await this.ensureTab(input.tabId, input.profileId, true, scopedProfileId);
        if (input.url?.trim()) {
          const safeUrl = await normalizeAndValidatePlaywrightUrl(input.url.trim(), {
            resolveDns: this.#options.resolveDns ?? true,
          });
          await tab.page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
          this.recordTabNavigation(tab, tab.page.url() || safeUrl);
        }
        const state = await this.emitState(tab);
        return {
          ...state,
          ok: true,
          action: "new_tab",
          url: tab.page.url(),
          title: await tab.page.title().catch(() => ""),
        };
      }

      if (input.action === "open" || input.action === "navigate") {
        const createFreshTab = input.action === "open" && !input.tabId;
        if (createFreshTab && agentId) {
          const lockedTab = Array.from(this.#tabs.values()).find(
            (t) => !t.page.isClosed() && t.takeoverActive,
          );
          if (lockedTab) {
            return {
              ...(await this.buildStateSnapshot(lockedTab, scopedProfileId)),
              ok: false,
              action: input.action,
              error:
                "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
            };
          }
        }
        if (!createFreshTab) {
          const requestedTab = this.getTargetTab(input.tabId, scopedProfileId);
          if (requestedTab?.takeoverActive && !PASSIVE_ACTIONS.has(input.action)) {
            return {
              ...(await this.buildStateSnapshot(requestedTab, scopedProfileId)),
              ok: false,
              action: input.action,
              error:
                "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
            };
          }
        }
        const rawUrl = input.url?.trim() || DEFAULT_BROWSER_URL;
        const safeUrl = await normalizeAndValidatePlaywrightUrl(rawUrl, {
          resolveDns: this.#options.resolveDns ?? true,
        });
        const tab = await this.ensureTab(input.tabId, input.profileId, createFreshTab, scopedProfileId);
        if (tab.takeoverActive && !PASSIVE_ACTIONS.has(input.action)) {
          return {
            ...(await this.buildStateSnapshot(tab, scopedProfileId)),
            ok: false,
            action: input.action,
            error:
              "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
          };
        }
        await this.drainTabDomRecorder(tab, false);
        browserSensitiveValueScrubber.clearTab(`playwright:${tab.id}`);
        await tab.page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
        const finalUrl = tab.page.url() || safeUrl;
        this.recordTabNavigation(tab, finalUrl);
        this.appendRecordedNavigation(tab, finalUrl);
        await this.injectRecorderIfActive(tab);
        const state = await this.emitState(tab);
        return {
          ...state,
          ok: true,
          action: input.action,
          url: tab.page.url(),
          title: await tab.page.title().catch(() => ""),
        };
      }

      const requestedTab = this.getTargetTab(input.tabId, scopedProfileId);
      if (requestedTab?.takeoverActive && !PASSIVE_ACTIONS.has(input.action)) {
        return {
          ...(await this.buildStateSnapshot(requestedTab, scopedProfileId)),
          ok: false,
          action: input.action,
          error:
            "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
        };
      }

      const tab = await this.ensureTab(input.tabId, input.profileId, false, scopedProfileId);
      if (tab.takeoverActive && !PASSIVE_ACTIONS.has(input.action)) {
        return {
          ...(await this.buildStateSnapshot(tab)),
          ok: false,
          action: input.action,
          error:
            "Human takeover lock is active on this browser tab. Disable takeover to resume AI automation.",
        };
      }
      const page = tab.page;

      if (input.url && page.url() === "about:blank") {
        const safeUrl = await normalizeAndValidatePlaywrightUrl(input.url, {
          resolveDns: this.#options.resolveDns ?? true,
        });
        await page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
        const finalUrl = page.url() || safeUrl;
        this.recordTabNavigation(tab, finalUrl);
        this.appendRecordedNavigation(tab, finalUrl);
        await this.injectRecorderIfActive(tab);
      }

      switch (input.action) {
        case "snapshot": {
          const snapshotData = (await page.evaluate(`(() => {
            const bodyText = document.body?.innerText || "";
            const elements = Array.from(document.querySelectorAll("a,button,input,select,textarea"))
              .slice(0, 60)
              .map((el, i) => {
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
                  text: (
                    el.innerText ||
                    el.value ||
                    el.getAttribute("aria-label") ||
                    el.getAttribute("placeholder") ||
                    ""
                  ).slice(0, 80),
                  selector: safeSelector,
                  href: el.getAttribute("href"),
                  type: el.getAttribute("type"),
                  value:
                    typeof el.value === "string" && el.getAttribute("type") !== "password"
                      ? el.value.slice(0, 60)
                      : null,
                };
              });
            return { bodyText: String(bodyText).slice(0, 16000), elements };
          })()`)) as { bodyText: string; elements: unknown[] };

          const tabKey = `playwright:${tab.id}`;
          const state = await this.buildStateSnapshot(tab);
          const scrubbedBody = browserSensitiveValueScrubber.scrubText(tabKey, snapshotData.bodyText);
          return {
            ...state,
            ok: true,
            action: "snapshot",
            url: browserSensitiveValueScrubber.scrubText(tabKey, page.url()),
            title: browserSensitiveValueScrubber.scrubText(tabKey, await page.title().catch(() => "")),
            text: scrubbedBody,
            textExcerpt: scrubbedBody,
            elements: browserSensitiveValueScrubber.scrubPayload(tabKey, snapshotData.elements),
            capturedAt: new Date().toISOString(),
          };
        }

        case "extract_text": {
          const selectorJson = input.selector ? JSON.stringify(input.selector) : "null";
          const extracted = (await page.evaluate(`(() => {
            const target = ${selectorJson} ? document.querySelector(${selectorJson}) : document.body;
            return target ? (target.innerText || target.textContent || "") : "";
          })()`)) as string;
          const tabKey = `playwright:${tab.id}`;
          const state = await this.buildStateSnapshot(tab);
          return {
            ...state,
            ok: true,
            action: "extract_text",
            url: browserSensitiveValueScrubber.scrubText(tabKey, page.url()),
            title: browserSensitiveValueScrubber.scrubText(tabKey, await page.title().catch(() => "")),
            text: browserSensitiveValueScrubber.scrubText(tabKey, String(extracted).slice(0, 24_000)),
          };
        }

        case "screenshot": {
          const wantPng = input.format === "png";
          const quality = Math.min(95, Math.max(30, Math.round(input.quality ?? 78)));
          const buf = await page.screenshot(
            wantPng
              ? { type: "png", fullPage: false, timeout: 15_000 }
              : { type: "jpeg", quality, fullPage: false, timeout: 15_000 },
          );
          const isPngBytes =
            buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
          const mime = isPngBytes ? "image/png" : "image/jpeg";
          const state = await this.buildStateSnapshot(tab);
          return {
            ...state,
            ok: true,
            action: "screenshot",
            format: isPngBytes ? "png" : "jpeg",
            bytes: buf.byteLength,
            url: page.url(),
            title: await page.title().catch(() => ""),
            dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
          };
        }

        case "batch": {
          const rawSteps = Array.isArray(input.steps) ? input.steps.slice(0, 20) : [];
          if (rawSteps.length === 0) {
            return {
              ...(await this.buildStateSnapshot(tab)),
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
            const stepRes = await this.#executeActionUnlocked(
              {
                ...step,
                tabId: tab.id,
                profileId: input.profileId,
              } as BrowserActionInput,
              agentId,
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
              const state = await this.emitState(tab);
              return {
                ...state,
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
          const state = await this.emitState(tab);
          return {
            ...state,
            ok: true,
            action: "batch",
            completedSteps: rawSteps.length,
            totalSteps: rawSteps.length,
            results,
            ...(lastSnapshot ? { lastSnapshot } : {}),
            ...(lastScreenshotDataUrl ? { dataUrl: lastScreenshotDataUrl } : {}),
            ...(lastExtractedText !== undefined ? { text: lastExtractedText } : {}),
            url: page.url(),
            title: await page.title().catch(() => ""),
          };
        }

        case "click": {
          const selector = input.selector?.trim();
          if (!selector) {
            return { ok: false, action: "click", error: "selector is required for click." };
          }
          const selectorJson = JSON.stringify(selector);
          const clicked = (await page.evaluate(`(() => {
            const el = document.querySelector(${selectorJson});
            if (!el) return false;
            el.scrollIntoView({ behavior: "instant", block: "center" });
            el.click();
            return true;
          })()`)) as boolean;
          const state = await this.emitState(tab);
          return {
            ...state,
            ok: Boolean(clicked),
            action: "click",
            url: page.url(),
            error: clicked ? undefined : `Selector not found: ${selector}`,
          };
        }

        case "type": {
          const selector = input.selector?.trim();
          if (!selector) {
            return { ok: false, action: "type", error: "selector is required for type." };
          }
          const selectorJson = JSON.stringify(selector);
          const textJson = JSON.stringify(input.text ?? "");
          const clearFirst = input.clearFirst !== false;
          const submit = Boolean(input.submit);
          const typed = (await page.evaluate(`(() => {
            const el = document.querySelector(${selectorJson});
            if (!el) return false;
            el.focus();
            const nextVal = ${clearFirst} ? ${textJson} : ((el.value || "") + ${textJson});
            const proto = el instanceof HTMLTextAreaElement
              ? window.HTMLTextAreaElement?.prototype
              : window.HTMLInputElement?.prototype;
            const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
            if (nativeSetter) {
              nativeSetter.call(el, nextVal);
            } else {
              el.value = nextVal;
            }
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            if (${submit} && el.form) {
              el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
            }
            return true;
          })()`)) as boolean;
          const state = await this.emitState(tab);
          return {
            ...state,
            ok: Boolean(typed),
            action: "type",
            url: page.url(),
            error: typed ? undefined : `Selector not found: ${selector}`,
          };
        }

        case "back": {
          await this.drainTabDomRecorder(tab, false);
          if (tab.historyIndex > 0) {
            tab.historyIndex -= 1;
            tab.canGoBack = tab.historyIndex > 0;
            tab.canGoForward = tab.historyIndex < tab.historyUrls.length - 1;
          }
          await page.goBack({ waitUntil: "domcontentloaded", timeout: 10_000 }).catch(() => null);
          this.appendRecordedNavigation(tab, page.url());
          await this.injectRecorderIfActive(tab);
          const state = await this.emitState(tab);
          return { ...state, ok: true, action: "back", url: page.url() };
        }

        case "forward": {
          await this.drainTabDomRecorder(tab, false);
          if (tab.historyIndex >= 0 && tab.historyIndex < tab.historyUrls.length - 1) {
            tab.historyIndex += 1;
            tab.canGoBack = tab.historyIndex > 0;
            tab.canGoForward = tab.historyIndex < tab.historyUrls.length - 1;
          }
          await page.goForward({ waitUntil: "domcontentloaded", timeout: 10_000 }).catch(() => null);
          this.appendRecordedNavigation(tab, page.url());
          await this.injectRecorderIfActive(tab);
          const state = await this.emitState(tab);
          return { ...state, ok: true, action: "forward", url: page.url() };
        }

        case "reload": {
          await this.drainTabDomRecorder(tab, false);
          await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 });
          await this.injectRecorderIfActive(tab);
          const state = await this.emitState(tab);
          return { ...state, ok: true, action: "reload", url: page.url() };
        }

        case "wait": {
          const ms = Math.min(15_000, Math.max(50, Math.round(input.waitMs ?? 1000)));
          await new Promise((r) => setTimeout(r, ms));
          const state = await this.buildStateSnapshot(tab);
          return { ...state, ok: true, action: "wait", waitedMs: ms, url: page.url() };
        }

        case "keypress": {
          const key = (input.text?.trim() || "Enter").slice(0, 64);
          if (input.selector?.trim()) {
            await page
              .locator(input.selector.trim())
              .first()
              .focus({ timeout: 5_000 })
              .catch(() => {});
          }
          await page.keyboard.press(key);
          await page.waitForTimeout(80);
          const state = await this.buildStateSnapshot(tab);
          return { ...state, ok: true, action: "keypress", key, url: page.url() };
        }

        case "autofill_vault": {
          if (!input.vaultItemId || !this.#options.lookupVaultSecret) {
            return {
              ok: false,
              action: "autofill_vault",
              error: "vaultItemId and lookupVaultSecret are required.",
            };
          }
          const entry = await this.#options.lookupVaultSecret(input.vaultItemId, agentId ?? input.agentId);
          if (!entry) {
            return {
              ok: false,
              action: "autofill_vault",
              error: `Vault item ${input.vaultItemId} not found or not authorized for this agent.`,
            };
          }
          const originCheck = validateVaultOriginForUrl(page.url(), entry);
          if (!originCheck.ok) {
            return {
              ok: false,
              action: "autofill_vault",
              error: originCheck.error,
            };
          }
          const tabKey = `playwright:${tab.id}`;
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
          const fillRes = (await page.evaluate(fillScript)) as
            | boolean
            | { filled?: boolean; originMismatch?: boolean };
          if (typeof fillRes === "object" && fillRes?.originMismatch) {
            return {
              ok: false,
              action: "autofill_vault",
              url: browserSensitiveValueScrubber.scrubText(tabKey, page.url()),
              error: "Page origin changed during vault autofill; aborted for security.",
            };
          }
          const didFill = typeof fillRes === "boolean" ? fillRes : Boolean(fillRes?.filled);
          const state = await this.emitState(tab);
          return {
            ...state,
            ok: didFill,
            action: "autofill_vault",
            url: browserSensitiveValueScrubber.scrubText(tabKey, page.url()),
            error: didFill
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
          const tabKey = `playwright:${tab.id}`;
          const evaluationResult = await page.evaluate(input.script);
          const state = await this.emitState(tab);
          return {
            ...state,
            ok: true,
            action: "evaluate",
            evaluationResult: browserSensitiveValueScrubber.scrubPayload(tabKey, evaluationResult),
            url: browserSensitiveValueScrubber.scrubText(tabKey, page.url()),
          };
        }

        case "run_script": {
          if (!input.script) {
            return { ok: false, action: "run_script", error: "script is required for run_script." };
          }
          const tabKey = `playwright:${tab.id}`;
          const runRes = await runSandboxedBrowserScript(
            input.script,
            async (step) =>
              this.#executeActionUnlocked(
                { ...step, tabId: tab.id, profileId: tab.profileId },
                agentId,
                signal,
              ),
            tabKey,
            { signal },
          );
          const state = await this.emitState(tab);
          return {
            ...state,
            ok: runRes.ok,
            action: "run_script",
            result: runRes.result,
            logs: runRes.logs,
            stepCount: runRes.stepCount,
            url: browserSensitiveValueScrubber.scrubText(tabKey, page.url()),
            ...(runRes.error ? { error: runRes.error } : {}),
          };
        }
      }
    } catch (err) {
      return {
        ok: false,
        action: input.action,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async pruneProfiles(options?: {
    maxInactiveProfiles?: number;
    maxInactiveAgeMs?: number;
  }): Promise<{ cleanedCaches: number; removedProfiles: number }> {
    const profilesRoot = path.join(this.#options.dataDir, "browser-profiles");
    if (!existsSync(profilesRoot)) {
      return { cleanedCaches: 0, removedProfiles: 0 };
    }
    const maxInactiveProfiles = Math.max(1, options?.maxInactiveProfiles ?? 20);
    const maxInactiveAgeMs = Math.max(60_000, options?.maxInactiveAgeMs ?? 30 * 24 * 3_600_000);
    const configuredIds = new Set(
      (this.#options.getProfiles?.() ?? []).flatMap((p) => [cleanProfileId(p.id), cleanProfileId(p.name)]),
    );
    const cacheSubdirs = [
      "Cache",
      "Code Cache",
      "GPUCache",
      "GrShaderCache",
      "ShaderCache",
      "DawnCache",
      "DawnGraphiteCache",
      "DawnWebGPUCache",
      path.join("Default", "Cache"),
      path.join("Default", "Code Cache"),
      path.join("Default", "GPUCache"),
      path.join("Default", "Service Worker", "CacheStorage"),
    ];

    const entries = await readdir(profilesRoot, { withFileTypes: true }).catch(() => []);
    let cleanedCaches = 0;
    let removedProfiles = 0;
    const unconfiguredInactive: Array<{ dir: string; mtimeMs: number }> = [];
    const cutoffMs = Date.now() - maxInactiveAgeMs;

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const profileId = entry.name;
      if (this.#contexts.has(profileId) || this.#contextLocks.has(profileId)) {
        continue;
      }
      const profileDir = path.join(profilesRoot, profileId);
      for (const rel of cacheSubdirs) {
        const cachePath = path.join(profileDir, rel);
        if (existsSync(cachePath)) {
          await rm(cachePath, { recursive: true, force: true }).catch(() => {});
          cleanedCaches += 1;
        }
      }
      if (profileId !== "default" && !configuredIds.has(profileId)) {
        const info = await stat(profileDir).catch(() => null);
        if (info) {
          if (info.mtimeMs < cutoffMs) {
            await rm(profileDir, { recursive: true, force: true }).catch(() => {});
            removedProfiles += 1;
          } else {
            unconfiguredInactive.push({ dir: profileDir, mtimeMs: info.mtimeMs });
          }
        }
      }
    }

    if (unconfiguredInactive.length > maxInactiveProfiles) {
      unconfiguredInactive.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const excessCount = unconfiguredInactive.length - maxInactiveProfiles;
      for (const stale of unconfiguredInactive.slice(0, excessCount)) {
        await rm(stale.dir, { recursive: true, force: true }).catch(() => {});
        removedProfiles += 1;
      }
    }

    return { cleanedCaches, removedProfiles };
  }

  startMaintenance(intervalMs = 6 * 3_600_000): void {
    void this.pruneProfiles().catch(() => {});
    if (this.#pruneTimer || intervalMs <= 0) return;
    this.#idleTimer = setInterval(() => void this.reapIdleSessions().catch(() => {}), 60_000);
    this.#idleTimer.unref?.();
    this.#pruneTimer = setInterval(() => {
      void this.pruneProfiles().catch(() => {});
    }, intervalMs);
    this.#pruneTimer.unref?.();
  }

  async closeAllSessions(): Promise<void> {
    const hadTabs = this.#tabs.size > 0;
    for (const id of this.#tabs.keys()) {
      browserSensitiveValueScrubber.clearTab(`playwright:${id}`);
    }
    this.#tabs.clear();
    this.#activeTabId = null;

    const inflightLaunches = [...this.#contextLocks.values()];
    if (inflightLaunches.length > 0) {
      const settled = await Promise.allSettled(inflightLaunches);
      for (const item of settled) {
        if (item.status === "fulfilled" && item.value) {
          await item.value.close().catch(() => {});
        }
      }
    }
    this.#contextLocks.clear();

    const contexts = [...this.#contexts.values()];
    this.#contexts.clear();
    this.#contextActivity.clear();
    for (const ctx of contexts) {
      await ctx.close().catch(() => {});
    }
    if (hadTabs) {
      await this.emitState();
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    if (this.#idleTimer) clearInterval(this.#idleTimer);
    await this.#capacity;
    if (this.#pruneTimer) {
      clearInterval(this.#pruneTimer);
      this.#pruneTimer = null;
    }
    await this.closeAllSessions();
  }
}
