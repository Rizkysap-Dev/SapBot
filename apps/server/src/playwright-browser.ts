import { existsSync, mkdirSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { BrowserActionInput, BrowserProfileItem } from "@sapbot/contracts";
import { assertSafePublicUrl, assertSafePublicUrlSync, isDisallowedIpAddress } from "@sapbot/core";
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
const SHARED_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "co.kr",
  "com.br",
  "com.cn",
  "co.id",
  "web.id",
  "my.id",
  "sch.id",
  "ac.id",
  "or.id",
  "com.sg",
  "com.my",
  "com.hk",
  "com.tw",
  "com.mx",
  "co.nz",
  "co.za",
  "co.in",
  "com.tr",
  "com.ar",
  "com.pl",
  "github.io",
  "gitlab.io",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "herokuapp.com",
  "appspot.com",
  "cloudfront.net",
  "fly.dev",
  "onrender.com",
  "railway.app",
  "web.app",
  "firebaseapp.com",
  "s3.amazonaws.com",
  "azurewebsites.net",
]);

export interface PlaywrightVaultEntry {
  username: string;
  password: string;
  domain?: string;
}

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
}

interface ManagedTab {
  id: string;
  profileId: string;
  page: Page;
}

function cleanProfileId(raw?: string): string {
  const clean = (raw ?? "default").trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  return clean || "default";
}

function resolveChromiumExecutable(explicitPath?: string): string | undefined {
  if (explicitPath?.trim()) {
    return explicitPath.trim();
  }
  const envPath =
    process.env.SAPBOT_CHROMIUM_PATH?.trim() ||
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() ||
    process.env.CHROME_BIN?.trim();
  if (envPath && existsSync(envPath)) {
    return envPath;
  }
  const candidates = [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  return candidates.find((p) => existsSync(p));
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
  let tabUrl: URL;
  try {
    tabUrl = new URL(currentUrl);
  } catch {
    return { ok: false, error: "Current tab does not have a valid URL." };
  }
  const tabHost = tabUrl.hostname.toLowerCase();
  const isLocalhost = tabHost === "localhost" || tabHost === "127.0.0.1" || tabHost === "[::1]";
  if (tabUrl.protocol !== "https:" && !(tabUrl.protocol === "http:" && isLocalhost)) {
    return { ok: false, error: "Refusing vault autofill on insecure non-HTTPS page." };
  }
  const rawDomain = (entry.domain ?? "").trim();
  if (!rawDomain || rawDomain.toLowerCase() === "api-key") {
    return { ok: false, error: "Vault item is not bound to a web domain and cannot be autofilled." };
  }
  let domainHost = "";
  let domainPort = "";
  try {
    const parsedDomain = rawDomain.includes("://") ? new URL(rawDomain) : new URL(`https://${rawDomain}`);
    domainHost = parsedDomain.hostname.toLowerCase().replace(/^\*\./, "");
    domainPort = parsedDomain.port;
  } catch {
    domainHost = "";
  }
  const isValidDomainLabel =
    domainHost === "localhost" ||
    (domainHost.includes(".") &&
      !domainHost.startsWith(".") &&
      !domainHost.endsWith(".") &&
      !domainHost.split(".").some((label) => !label) &&
      !SHARED_PUBLIC_SUFFIXES.has(domainHost));
  const tabEffectivePort = tabUrl.port || (tabUrl.protocol === "https:" ? "443" : "80");
  const portMatches = !domainPort || tabEffectivePort === domainPort;
  if (
    !domainHost ||
    !isValidDomainLabel ||
    !portMatches ||
    (tabHost !== domainHost && !tabHost.endsWith(`.${domainHost}`))
  ) {
    return {
      ok: false,
      error: `Vault item domain "${rawDomain}" does not match current origin "${tabUrl.host}".`,
    };
  }
  return { ok: true, tabUrl };
}

export class PlaywrightBrowserManager {
  readonly #options: PlaywrightBrowserManagerOptions;
  readonly #contexts = new Map<string, BrowserContext>();
  readonly #contextLocks = new Map<string, Promise<BrowserContext>>();
  readonly #tabs = new Map<string, ManagedTab>();
  #activeTabId: string | null = null;
  #tabSeq = 0;
  #pruneTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: PlaywrightBrowserManagerOptions) {
    this.#options = options;
  }

  private resolveHeadlessMode(): boolean {
    if (typeof this.#options.headless === "boolean") {
      return this.#options.headless;
    }
    const envRaw = process.env.SAPBOT_BROWSER_HEADLESS?.trim().toLowerCase();
    if (envRaw === "true" || envRaw === "1") return true;
    if (envRaw === "false" || envRaw === "0") return false;
    const desktopMode = process.env.SAPBOT_DESKTOP_MODE?.trim().toLowerCase();
    if ((desktopMode === "1" || desktopMode === "true" || desktopMode === "xvfb") && process.env.DISPLAY) {
      return false;
    }
    return true;
  }

  private validateProxyTarget(scheme: string, rawHost: string, rawPort: number): string {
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
    const formattedHost = cleanHost.includes(":") ? `[${cleanHost}]` : cleanHost;
    return `${cleanScheme}://${formattedHost}:${rawPort}`;
  }

  private resolveProfileSettings(profileId: string): {
    userAgent?: string;
    proxy?: { server: string; username?: string; password?: string };
  } {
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
      const server = this.validateProxyTarget(scheme, parsed.hostname, port);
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
      const server = this.validateProxyTarget(activeProxy.scheme, activeProxy.host, activeProxy.port);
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
    if (this.#contexts.get(cleanId) === targetContext) {
      this.#contexts.delete(cleanId);
    }
    for (const [tabId, tab] of this.#tabs.entries()) {
      if (tab.profileId === cleanId) {
        this.#tabs.delete(tabId);
        if (this.#activeTabId === tabId) {
          this.#activeTabId = null;
        }
      }
    }
  }

  private async getOrCreateContext(profileId: string): Promise<BrowserContext> {
    const cleanId = cleanProfileId(profileId);
    const existing = this.#contexts.get(cleanId);
    if (existing) {
      if (existing.browser?.()?.isConnected?.() !== false) {
        return existing;
      }
      this.evictContext(cleanId, existing);
    }

    const inflight = this.#contextLocks.get(cleanId);
    if (inflight) {
      return inflight;
    }

    const launchPromise = (async () => {
      const { userAgent, proxy } = this.resolveProfileSettings(cleanId);

      if (this.#options.contextFactory) {
        const customCtx = await this.#options.contextFactory(cleanId);
        await this.attachRequestGuard(customCtx);
        customCtx.on?.("close", () => this.evictContext(cleanId, customCtx));
        this.#contexts.set(cleanId, customCtx);
        return customCtx;
      }

      const profileDir = path.join(this.#options.dataDir, "browser-profiles", cleanId);
      mkdirSync(profileDir, { recursive: true });

      const headless = this.resolveHeadlessMode();
      const executablePath = resolveChromiumExecutable(this.#options.executablePath);

      const context = await chromium.launchPersistentContext(profileDir, {
        headless,
        ...(executablePath ? { executablePath } : {}),
        ...(userAgent ? { userAgent } : {}),
        ...(proxy ? { proxy } : {}),
        viewport: { width: 1280, height: 800 },
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-background-networking",
        ],
      });

      await this.attachRequestGuard(context);
      context.on?.("close", () => this.evictContext(cleanId, context));
      this.#contexts.set(cleanId, context);
      return context;
    })();

    this.#contextLocks.set(cleanId, launchPromise);
    try {
      return await launchPromise;
    } finally {
      this.#contextLocks.delete(cleanId);
    }
  }

  private async attachRequestGuard(context: BrowserContext): Promise<void> {
    await context.route("**/*", async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:") || reqUrl === "about:blank") {
        await route.continue();
        return;
      }
      try {
        await assertSafePublicUrl(reqUrl, {
          allowHttp: true,
          resolveDns: this.#options.resolveDns ?? true,
        });
        await route.continue();
      } catch {
        await route.abort("accessdenied");
      }
    });
  }

  private async ensureTab(tabId?: string, profileId?: string, createNew = false): Promise<ManagedTab> {
    const cleanProf = cleanProfileId(profileId);
    if (!createNew && tabId && this.#tabs.has(tabId)) {
      const found = this.#tabs.get(tabId);
      if (found && !found.page.isClosed()) {
        this.#activeTabId = found.id;
        return found;
      }
      this.#tabs.delete(tabId);
    }

    if (!createNew && this.#activeTabId) {
      const active = this.#tabs.get(this.#activeTabId);
      if (active && !active.page.isClosed() && (!profileId || active.profileId === cleanProf)) {
        return active;
      }
    }

    const context = await this.getOrCreateContext(cleanProf);
    const existingPages = context.pages().filter((p) => !p.isClosed());
    const reusedPage =
      !createNew &&
      existingPages.length > 0 &&
      ![...this.#tabs.values()].some((t) => t.page === existingPages[0])
        ? existingPages[0]
        : null;
    const page = reusedPage ?? (await context.newPage());
    this.#tabSeq += 1;
    const id = tabId?.trim() || `vps-tab-${this.#tabSeq}`;
    const tab: ManagedTab = { id, profileId: cleanProf, page };
    this.#tabs.set(id, tab);
    this.#activeTabId = id;
    return tab;
  }

  private async buildStateSnapshot(activeTab?: ManagedTab): Promise<Record<string, unknown>> {
    const tabs: Array<Record<string, unknown>> = [];
    for (const [id, t] of this.#tabs.entries()) {
      if (t.page.isClosed()) {
        this.#tabs.delete(id);
        continue;
      }
      const title = await t.page.title().catch(() => "");
      tabs.push({
        tabId: t.id,
        title,
        url: t.page.url(),
        loading: false,
        canGoBack: true,
        canGoForward: true,
        profileId: t.profileId,
        takeoverActive: false,
        pipOpen: false,
        recording: false,
        recordedActions: [],
      });
    }
    const current = activeTab && !activeTab.page.isClosed() ? activeTab : undefined;
    const currentTitle = current ? await current.page.title().catch(() => "") : "";
    return {
      open: tabs.length > 0,
      url: current ? current.page.url() : "",
      title: currentTitle,
      loading: false,
      activeTabId: current?.id ?? this.#activeTabId,
      pipTabId: null,
      tabs,
      engine: "playwright-chromium",
      headless: this.resolveHeadlessMode(),
    };
  }

  async getState(): Promise<Record<string, unknown>> {
    const active = this.#activeTabId ? this.#tabs.get(this.#activeTabId) : undefined;
    return this.buildStateSnapshot(active);
  }

  async executeAction(input: BrowserActionInput, agentId?: string): Promise<Record<string, unknown>> {
    try {
      if (input.action === "close") {
        await this.close();
        const state = await this.buildStateSnapshot();
        return {
          ...state,
          ok: true,
          action: "close",
        };
      }

      if (input.action === "select_tab") {
        const tab = input.tabId ? this.#tabs.get(input.tabId) : undefined;
        if (!input.tabId || !tab) {
          return {
            ...(await this.getState()),
            ok: false,
            action: "select_tab",
            error: `Browser tab "${input.tabId ?? ""}" not found.`,
          };
        }
        if (tab.page.isClosed()) {
          this.#tabs.delete(input.tabId);
          return {
            ...(await this.getState()),
            ok: false,
            action: "select_tab",
            error: `Browser tab "${input.tabId}" is closed.`,
          };
        }
        this.#activeTabId = tab.id;
        await tab.page.bringToFront().catch(() => {});
        const state = await this.buildStateSnapshot(tab);
        return {
          ...state,
          ok: true,
          action: "select_tab",
        };
      }

      if (input.action === "close_tab") {
        const targetId = input.tabId ?? this.#activeTabId;
        const closing = targetId ? this.#tabs.get(targetId) : undefined;
        if (!targetId || !closing) {
          return {
            ...(await this.getState()),
            ok: true,
            action: "close_tab",
          };
        }
        this.#tabs.delete(targetId);
        await closing.page.close().catch(() => {});
        if (this.#activeTabId === targetId) {
          const remaining = Array.from(this.#tabs.values()).find((t) => !t.page.isClosed());
          this.#activeTabId = remaining?.id ?? null;
        }
        const nextActive = this.#activeTabId ? this.#tabs.get(this.#activeTabId) : undefined;
        const state = await this.buildStateSnapshot(nextActive);
        return {
          ...state,
          ok: true,
          action: "close_tab",
        };
      }

      if (input.action === "new_tab") {
        const tab = await this.ensureTab(input.tabId, input.profileId, true);
        if (input.url?.trim()) {
          const safeUrl = await normalizeAndValidatePlaywrightUrl(input.url.trim(), {
            resolveDns: this.#options.resolveDns ?? true,
          });
          await tab.page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
        }
        const state = await this.buildStateSnapshot(tab);
        return {
          ...state,
          ok: true,
          action: "new_tab",
          url: tab.page.url(),
          title: await tab.page.title().catch(() => ""),
        };
      }

      if (input.action === "open" || input.action === "navigate") {
        const rawUrl = input.url?.trim() || DEFAULT_BROWSER_URL;
        const safeUrl = await normalizeAndValidatePlaywrightUrl(rawUrl, {
          resolveDns: this.#options.resolveDns ?? true,
        });
        const tab = await this.ensureTab(
          input.tabId,
          input.profileId,
          input.action === "open" && !input.tabId,
        );
        await tab.page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
        const state = await this.buildStateSnapshot(tab);
        return {
          ...state,
          ok: true,
          action: input.action,
          url: tab.page.url(),
          title: await tab.page.title().catch(() => ""),
        };
      }

      const tab = await this.ensureTab(input.tabId, input.profileId, false);
      const page = tab.page;

      if (input.url && page.url() === "about:blank") {
        const safeUrl = await normalizeAndValidatePlaywrightUrl(input.url, {
          resolveDns: this.#options.resolveDns ?? true,
        });
        await page.goto(safeUrl, { waitUntil: "domcontentloaded", timeout: 25_000 });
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

          const state = await this.buildStateSnapshot(tab);
          return {
            ...state,
            ok: true,
            action: "snapshot",
            url: page.url(),
            title: await page.title().catch(() => ""),
            text: snapshotData.bodyText,
            textExcerpt: snapshotData.bodyText,
            elements: snapshotData.elements,
            capturedAt: new Date().toISOString(),
          };
        }

        case "extract_text": {
          const selectorJson = input.selector ? JSON.stringify(input.selector) : "null";
          const extracted = (await page.evaluate(`(() => {
            const target = ${selectorJson} ? document.querySelector(${selectorJson}) : document.body;
            return target ? (target.innerText || target.textContent || "") : "";
          })()`)) as string;
          const state = await this.buildStateSnapshot(tab);
          return {
            ...state,
            ok: true,
            action: "extract_text",
            url: page.url(),
            title: await page.title().catch(() => ""),
            text: String(extracted).slice(0, 24_000),
          };
        }

        case "screenshot": {
          const buf = await page.screenshot({ type: "png", fullPage: false, timeout: 15_000 });
          const state = await this.buildStateSnapshot(tab);
          return {
            ...state,
            ok: true,
            action: "screenshot",
            url: page.url(),
            title: await page.title().catch(() => ""),
            dataUrl: `data:image/png;base64,${buf.toString("base64")}`,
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
          const state = await this.buildStateSnapshot(tab);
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
          const state = await this.buildStateSnapshot(tab);
          return {
            ...state,
            ok: Boolean(typed),
            action: "type",
            url: page.url(),
            error: typed ? undefined : `Selector not found: ${selector}`,
          };
        }

        case "back": {
          await page.goBack({ waitUntil: "domcontentloaded", timeout: 10_000 }).catch(() => null);
          const state = await this.buildStateSnapshot(tab);
          return { ...state, ok: true, action: "back", url: page.url() };
        }

        case "forward": {
          await page.goForward({ waitUntil: "domcontentloaded", timeout: 10_000 }).catch(() => null);
          const state = await this.buildStateSnapshot(tab);
          return { ...state, ok: true, action: "forward", url: page.url() };
        }

        case "reload": {
          await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 });
          const state = await this.buildStateSnapshot(tab);
          return { ...state, ok: true, action: "reload", url: page.url() };
        }

        case "wait": {
          const ms = Math.min(15_000, Math.max(50, Math.round(input.waitMs ?? 1000)));
          await new Promise((r) => setTimeout(r, ms));
          const state = await this.buildStateSnapshot(tab);
          return { ...state, ok: true, action: "wait", waitedMs: ms, url: page.url() };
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
          const selectorUser = JSON.stringify(
            input.selector ?? "input[type='email'],input[type='text'],input[name*='user']",
          );
          const userJson = JSON.stringify(entry.username);
          const secretJson = JSON.stringify(entry.password);
          const filled = (await page.evaluate(`(() => {
            const setNativeValue = (el, val) => {
              const proto = el instanceof HTMLTextAreaElement
                ? window.HTMLTextAreaElement?.prototype
                : window.HTMLInputElement?.prototype;
              const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : undefined;
              if (nativeSetter) {
                nativeSetter.call(el, val);
              } else {
                el.value = val;
              }
            };
            const userEl = document.querySelector(${selectorUser});
            const passEl = document.querySelector("input[type='password']");
            if (userEl) {
              userEl.focus();
              setNativeValue(userEl, ${userJson});
              userEl.dispatchEvent(new Event("input", { bubbles: true }));
              userEl.dispatchEvent(new Event("change", { bubbles: true }));
            }
            if (passEl) {
              passEl.focus();
              setNativeValue(passEl, ${secretJson});
              passEl.dispatchEvent(new Event("input", { bubbles: true }));
              passEl.dispatchEvent(new Event("change", { bubbles: true }));
            }
            return Boolean(userEl || passEl);
          })()`)) as boolean;
          const state = await this.buildStateSnapshot(tab);
          return {
            ...state,
            ok: Boolean(filled),
            action: "autofill_vault",
            url: page.url(),
            error: filled ? undefined : "No matching login inputs found on the page.",
          };
        }

        case "evaluate": {
          if (!input.script) {
            return { ok: false, action: "evaluate", error: "script is required for evaluate." };
          }
          const evaluationResult = await page.evaluate(input.script);
          const state = await this.buildStateSnapshot(tab);
          return {
            ...state,
            ok: true,
            action: "evaluate",
            evaluationResult,
            url: page.url(),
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
    this.#pruneTimer = setInterval(() => {
      void this.pruneProfiles().catch(() => {});
    }, intervalMs);
    this.#pruneTimer.unref?.();
  }

  async close(): Promise<void> {
    if (this.#pruneTimer) {
      clearInterval(this.#pruneTimer);
      this.#pruneTimer = null;
    }
    this.#tabs.clear();
    this.#activeTabId = null;
    this.#contextLocks.clear();
    const contexts = [...this.#contexts.values()];
    this.#contexts.clear();
    for (const ctx of contexts) {
      await ctx.close().catch(() => {});
    }
  }
}
