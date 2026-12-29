import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WEB_DASHBOARD_JS } from "./web-dashboard.js";

interface FakeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
  snapshot(): Record<string, string>;
}

function createFakeStorage(initial: Record<string, string> = {}): FakeStorage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
    clear: () => map.clear(),
    snapshot: () => Object.fromEntries(map.entries()),
  };
}

class FakeNode {
  id = "";
  className = "";
  textContent = "";
  value = "";
  checked = false;
  disabled = false;
  selected = false;
  parent: FakeNode | null = null;
  children: FakeNode[] = [];
  attrs = new Map<string, string>();
  handlers = new Map<string, Array<(ev: unknown) => unknown>>();
  classes = new Set<string>();
  classList = {
    add: (...names: string[]) => {
      for (const n of names) this.classes.add(n);
    },
    remove: (...names: string[]) => {
      for (const n of names) this.classes.delete(n);
    },
    toggle: (name: string, force?: boolean) => {
      const next = force === undefined ? !this.classes.has(name) : Boolean(force);
      if (next) this.classes.add(name);
      else this.classes.delete(name);
    },
    contains: (name: string) => this.classes.has(name),
  };

  constructor(
    readonly tag: string,
    private readonly registry: Map<string, FakeNode>,
  ) {}

  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
    if (k === "id") {
      this.id = v;
      this.registry.set(v, this);
    }
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  appendChild(child: FakeNode | string) {
    if (typeof child === "string") {
      const txt = new FakeNode("#text", this.registry);
      txt.textContent = child;
      txt.parent = this;
      this.children.push(txt);
      return txt;
    }
    if (child.tag === "#fragment") {
      for (const c of child.children) {
        c.parent = this;
        this.children.push(c);
      }
      child.children = [];
      return child;
    }
    child.parent = this;
    this.children.push(child);
    if (this.tag === "select" && child.tag === "option" && child.selected) {
      this.value = child.value;
    }
    if (child.id) this.registry.set(child.id, child);
    return child;
  }
  replaceChildren(...items: Array<FakeNode | string>) {
    this.children = [];
    for (const item of items) {
      if (item !== null && item !== undefined) this.appendChild(item);
    }
  }
  contains(target: FakeNode | null): boolean {
    if (!target) return false;
    if (target === this) return true;
    return this.children.some((c) => c.contains(target));
  }
  addEventListener(name: string, fn: (ev: unknown) => unknown) {
    const list = this.handlers.get(name) ?? [];
    list.push(fn);
    this.handlers.set(name, list);
  }
  async fire(name: string, extra: Record<string, unknown> = {}) {
    const list = this.handlers.get(name) ?? [];
    const ev = { preventDefault() {}, target: this, ...extra };
    let out: unknown;
    for (const fn of list) {
      out = await fn(ev);
    }
    return out;
  }
  findAll(pred: (n: FakeNode) => boolean): FakeNode[] {
    const out: FakeNode[] = [];
    if (pred(this)) out.push(this);
    for (const c of this.children) out.push(...c.findAll(pred));
    return out;
  }
  allText(): string {
    return [this.textContent, ...this.children.map((c) => c.allText())].filter(Boolean).join(" ");
  }
}

interface SandboxApp {
  state: Record<string, unknown>;
  toasts: string[];
  boot: () => Promise<void>;
  enterConsole: (token: string, remember?: boolean) => Promise<void>;
  disconnectSession: (reason: string) => void;
  loadKanban: () => Promise<{ ok: boolean; error: string | null }>;
  loadInbox: () => Promise<{ ok: boolean; error: string | null }>;
  loadSwarmsAndArtifacts: () => Promise<{ ok: boolean; error: string | null }>;
  loadAgentsAndChannels: () => Promise<{ ok: boolean; error: string | null }>;
  loadOverviewAndBriefs: () => Promise<{ ok: boolean; error: string | null }>;
  refreshAll: () => Promise<{ ok: boolean; errors: string[] }>;
  renderKanban: () => void;
  getNode: (id: string) => FakeNode;
}

function mountWebConsole(options: {
  localStorage: FakeStorage;
  sessionStorage: FakeStorage;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  enableOverview?: boolean;
}): SandboxApp {
  const nodes = new Map<string, FakeNode>();
  const ensure = (id: string, tag = "div") => {
    let n = nodes.get(id);
    if (!n) {
      n = new FakeNode(tag, nodes);
      n.id = id;
      nodes.set(id, n);
    }
    return n;
  };
  for (const id of [
    "auth-view",
    "console-view",
    "auth-error",
    "host-meta",
    "host-meta-dot",
    "sidebar-host",
    "more-sheet-host",
    "more-sheet-meta",
    "panel-overview",
    "panel-chat",
    "panel-channels",
    "panel-kanban",
    "panel-swarms",
    "panel-inbox",
    "panel-security",
    "toast-bar",
    "refresh-btn",
    "logout-btn",
    "sheet-logout-btn",
    "login-form",
    "setup-form",
    "token-form",
    "login-username",
    "login-password",
    "login-remember",
    "setup-username",
    "setup-password",
    "setup-pairing",
    "setup-remember",
    "token-input",
    "token-remember",
    "passkey-login-btn",
    "approvals-strip",
    "estop-banner",
    "estop-btn",
  ]) {
    ensure(id);
  }
  ensure("login-remember", "input").checked = true;
  ensure("setup-remember", "input").checked = true;
  ensure("token-remember", "input").checked = true;

  const doc = {
    documentElement: {
      setAttribute() {},
      getAttribute: () => "dark",
      classList: { add() {}, remove() {}, toggle() {} },
    },
    getElementById: (id: string) => nodes.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag: string) => new FakeNode(tag, nodes),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag, nodes),
    createTextNode: (t: string) => {
      const n = new FakeNode("#text", nodes);
      n.textContent = String(t);
      return n;
    },
    createDocumentFragment: () => new FakeNode("#fragment", nodes),
    addEventListener() {},
  };

  const win = {
    location: { host: "qa.invalid", hostname: "qa.invalid", protocol: "https:" },
    confirm: () => true,
  };
  const nav = { platform: "MacIntel", clipboard: { writeText: async () => {} } };

  const script = WEB_DASHBOARD_JS.slice(
    WEB_DASHBOARD_JS.indexOf("const STORAGE_TOKEN_KEY"),
    WEB_DASHBOARD_JS.lastIndexOf("void boot();"),
  );

  const init = new Function(
    "fetch",
    "document",
    "window",
    "navigator",
    "localStorage",
    "sessionStorage",
    "requestAnimationFrame",
    `
      const svgIcon = () => document.createElement("span");
      const prioritySignalIcon = () => document.createElement("span");
      const agentRoleAvatar = () => document.createElement("span");
      const brandSvgIcon = () => document.createElement("span");
      const deviceIcon = () => document.createElement("span");
      ${script}
      const toasts = [];
      showToast = (msg) => { toasts.push(String(msg)); };
      connectWebSocket = async () => {};
      closeWebSocket = () => {};
      ${options.enableOverview ? "" : "renderOverview = () => {};"}
      renderChat = () => {};
      renderChannels = () => {};
      renderSecurityPanel = () => {};
      loadSecurityPanel = async () => {};
      ${options.enableOverview ? "" : "loadOverviewAndBriefs = async () => ({ ok: true });"}
      loadInteractions = async () => {};
      return {
        state,
        toasts,
        boot,
        enterConsole,
        disconnectSession,
        loadKanban,
        loadInbox,
        loadSwarmsAndArtifacts,
        loadAgentsAndChannels,
        loadOverviewAndBriefs,
        refreshAll,
        renderKanban,
      };
    `,
  );

  const app = init(
    options.fetchImpl,
    doc,
    win,
    nav,
    options.localStorage,
    options.sessionStorage,
    (fn: () => void) => fn(),
  );
  return {
    ...app,
    getNode: (id: string) => ensure(id),
  };
}

function okJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function defaultConsoleJson(url: string): Response | null {
  if (url.includes("/api/command-center/overview")) {
    return okJson({
      overview: {
        agents: [],
        budget: { spentUsd: 0, monthlyLimitUsd: 100 },
        issues: {
          total: 0,
          open: 0,
          done: 0,
          completionPercent: 0,
          byStatus: { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 },
        },
        estop: { engaged: false },
      },
    });
  }
  if (url.includes("/api/briefs")) return okJson({ briefs: [], config: null });
  if (url.endsWith("/api/estop")) return okJson({ engaged: false });
  if (url.includes("/api/readiness")) {
    return okJson({
      readiness: { counts: { ready: 0, needsConfig: 0, unverified: 0 }, hostCapabilities: [] },
    });
  }
  if (url.endsWith("/api/interactions")) return okJson({ interactions: [] });
  return null;
}

describe("Hosted Web Console session storage persistence and Kanban sync resilience", () => {
  it("preserves sessionStorage-only mode across repeated reloads, clears on session close/logout, and respects all login forms", async () => {
    const localStore = createFakeStorage();
    const sessionStore = createFakeStorage();

    const fetchStub = async (url: string) => {
      if (url.endsWith("/api/descriptor"))
        return okJson({ name: "SapBot", mode: "local", authConfigured: true });
      if (url.endsWith("/api/auth/login")) return okJson({ token: "tok-session-only" });
      if (url.endsWith("/api/auth/setup")) return okJson({ token: "tok-setup-only" });
      if (url.endsWith("/api/info")) return okJson({ hostName: "SapBot", mode: "local", version: "0.12.0" });
      if (url.endsWith("/api/projects")) return okJson({ projects: [] });
      if (url.includes("/api/issues")) return okJson({ issues: [] });
      if (url.endsWith("/api/agents")) return okJson({ agents: [] });
      if (url.endsWith("/api/channels")) return okJson({ channels: [] });
      if (url.endsWith("/api/swarms")) return okJson({ swarms: [] });
      if (url.includes("/api/artifacts")) return okJson({ artifacts: [] });
      if (url.includes("/api/notifications")) return okJson({ items: [], unreadCount: 0 });
      if (url.endsWith("/api/auth/logout")) return okJson({ ok: true });
      return okJson({});
    };

    // 1. Login with Remember OFF -> token stored ONLY in sessionStorage
    const app1 = mountWebConsole({
      localStorage: localStore,
      sessionStorage: sessionStore,
      fetchImpl: fetchStub,
    });
    await app1.boot();
    app1.getNode("login-username").value = "owner";
    app1.getNode("login-password").value = "dummy-pass";
    app1.getNode("login-remember").checked = false;
    await app1.getNode("login-form").fire("submit");

    assert.equal(localStore.getItem("sapbot.web.token"), null);
    assert.equal(sessionStore.getItem("sapbot.web.token"), "tok-session-only");

    // 2. Repeated reloads must NEVER promote sessionStorage token into localStorage
    for (let reload = 0; reload < 2; reload++) {
      const reloaded = mountWebConsole({
        localStorage: localStore,
        sessionStorage: sessionStore,
        fetchImpl: fetchStub,
      });
      await reloaded.boot();
      assert.equal(reloaded.state.token, "tok-session-only");
      assert.equal(localStore.getItem("sapbot.web.token"), null);
      assert.equal(sessionStore.getItem("sapbot.web.token"), "tok-session-only");
    }

    // 3. Closing browser tab (fresh sessionStorage) ends non-remembered session
    const reopenedTab = mountWebConsole({
      localStorage: localStore,
      sessionStorage: createFakeStorage(),
      fetchImpl: fetchStub,
    });
    await reopenedTab.boot();
    assert.equal(reopenedTab.state.token, "");

    // 4. Token form with Remember ON persists in localStorage and survives fresh sessionStorage
    reopenedTab.getNode("token-input").value = "tok-remembered";
    reopenedTab.getNode("token-remember").checked = true;
    await reopenedTab.getNode("token-form").fire("submit");
    assert.equal(localStore.getItem("sapbot.web.token"), "tok-remembered");
    assert.equal(reopenedTab.state.tokenStorage, "local");

    const afterReopen = mountWebConsole({
      localStorage: localStore,
      sessionStorage: createFakeStorage(),
      fetchImpl: fetchStub,
    });
    await afterReopen.boot();
    assert.equal(afterReopen.state.token, "tok-remembered");
    assert.equal(localStore.getItem("sapbot.web.token"), "tok-remembered");

    // 5. Setup form with Remember OFF stays in sessionStorage only, and logout clears both stores
    const setupSession = createFakeStorage();
    const setupLocal = createFakeStorage();
    const appSetup = mountWebConsole({
      localStorage: setupLocal,
      sessionStorage: setupSession,
      fetchImpl: fetchStub,
    });
    await appSetup.boot();
    appSetup.getNode("setup-username").value = "owner";
    appSetup.getNode("setup-password").value = "dummy-setup-pass";
    appSetup.getNode("setup-remember").checked = false;
    await appSetup.getNode("setup-form").fire("submit");
    assert.equal(setupLocal.getItem("sapbot.web.token"), null);
    assert.equal(setupSession.getItem("sapbot.web.token"), "tok-setup-only");

    await appSetup.getNode("logout-btn").fire("click");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(setupLocal.getItem("sapbot.web.token"), null);
    assert.equal(setupSession.getItem("sapbot.web.token"), null);
  });

  it("distinguishes complete -> 503 stale (with retry & no false success toast) -> 200 confirmed empty -> 200 recovered, without cross-project leaks", async () => {
    let issuesMode: "ok" | "fail" | "empty" = "ok";
    let inboxFail = false;

    const fetchStub = async (url: string) => {
      if (url.endsWith("/api/info")) return okJson({ hostName: "SapBot", mode: "local", version: "0.12.0" });
      if (url.endsWith("/api/projects")) {
        return okJson({
          projects: [
            { id: "1", name: "Alpha" },
            { id: "2", name: "Beta" },
          ],
        });
      }
      if (url.includes("/api/issues")) {
        if (issuesMode === "fail") return okJson({ error: "temporary failure" }, 503);
        if (issuesMode === "empty") return okJson({ issues: [] });
        return okJson({
          issues: [{ id: "A", title: "TASK-A", projectId: "1", status: "backlog", priority: "high" }],
        });
      }
      if (url.includes("/api/notifications")) {
        if (inboxFail) return okJson({ error: "inbox outage" }, 503);
        return okJson({ items: [{ id: "n1", title: "Alert 1", body: "Hello" }], unreadCount: 1 });
      }
      if (url.endsWith("/api/agents")) return okJson({ agents: [] });
      if (url.endsWith("/api/channels")) return okJson({ channels: [] });
      if (url.endsWith("/api/swarms")) return okJson({ swarms: [] });
      if (url.includes("/api/artifacts")) return okJson({ artifacts: [] });
      return defaultConsoleJson(url) ?? okJson({});
    };

    const app = mountWebConsole({
      localStorage: createFakeStorage(),
      sessionStorage: createFakeStorage(),
      fetchImpl: fetchStub,
      enableOverview: true,
    });
    await app.boot();
    await app.enterConsole("tok-1", false);

    // 200 ok with TASK-A
    const panel = app.getNode("panel-kanban");
    assert.ok(panel.allText().includes("TASK-A"));
    assert.equal((app.state.kanbanSync as { status: string }).status, "complete");

    // 503 failure keeps TASK-A visible as STALE with retry banner and failure toast (never "Refreshed.")
    issuesMode = "fail";
    app.toasts.length = 0;
    await app.getNode("refresh-btn").fire("click");
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(panel.allText().includes("TASK-A"));
    assert.equal((app.state.kanbanSync as { status: string }).status, "stale");
    assert.ok(panel.allText().includes("Stale tasks"));
    assert.ok(panel.allText().includes("temporary failure"));
    assert.equal(app.toasts.includes("Refreshed."), false);
    assert.ok(app.toasts.some((t) => t.includes("Refresh failed")));

    // Cross-project check: switching to Beta ("2") while stale must NOT display Alpha's cached TASK-A
    const projSel = panel.findAll((n) => n.tag === "select")[0];
    assert.ok(projSel);
    projSel.value = "2";
    await projSel.fire("change");
    assert.equal(panel.allText().includes("TASK-A"), false);
    projSel.value = "all";
    await projSel.fire("change");
    assert.ok(panel.allText().includes("TASK-A"));

    // 200 confirmed empty clears TASK-A and clears error banner
    issuesMode = "empty";
    app.toasts.length = 0;
    await app.getNode("refresh-btn").fire("click");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(panel.allText().includes("TASK-A"), false);
    assert.equal((app.state.kanbanSync as { status: string }).status, "empty");
    assert.equal(panel.allText().includes("Stale tasks"), false);
    assert.ok(app.toasts.includes("Refreshed."));

    // 200 recovered restores TASK-A
    issuesMode = "ok";
    await app.loadKanban();
    assert.ok(panel.allText().includes("TASK-A"));
    assert.equal((app.state.kanbanSync as { status: string }).status, "complete");

    // Sibling inbox loader: 503 preserves existing notification as stale instead of wiping to empty
    inboxFail = true;
    const inboxRes = await app.loadInbox();
    assert.equal(inboxRes.ok, false);
    assert.equal((app.state.inboxSync as { status: string }).status, "stale");
    assert.equal((app.state.notifications as unknown[]).length, 1);
  });

  it("rejects HTTP 200 payloads with the wrong shape, keeps the last valid snapshot, and never toasts Refreshed", async () => {
    let issuesPayload: unknown = {
      issues: [{ id: "A", title: "TASK-A", projectId: "1", status: "backlog", priority: "high" }],
    };
    let inboxPayload: unknown = { items: [{ id: "n1", title: "Alert 1", body: "Hello" }], unreadCount: 1 };
    let agentsPayload: unknown = { agents: [{ id: "ag-1", name: "Planner", status: "idle" }] };
    let overviewPayload: unknown = {
      overview: {
        agents: [],
        budget: { spentUsd: 0, monthlyLimitUsd: 100 },
        issues: {
          total: 1,
          open: 1,
          done: 0,
          completionPercent: 0,
          byStatus: { backlog: 1, in_progress: 0, review: 0, blocked: 0, done: 0 },
        },
        estop: { engaged: false },
      },
    };

    const fetchStub = async (url: string) => {
      if (url.endsWith("/api/info")) return okJson({ hostName: "SapBot", mode: "local", version: "0.12.0" });
      if (url.endsWith("/api/projects")) return okJson({ projects: [{ id: "1", name: "Alpha" }] });
      if (url.includes("/api/issues")) return okJson(issuesPayload);
      if (url.includes("/api/notifications")) return okJson(inboxPayload);
      if (url.endsWith("/api/agents")) return okJson(agentsPayload);
      if (url.includes("/api/command-center/overview")) return okJson(overviewPayload);
      if (url.endsWith("/api/channels")) return okJson({ channels: [] });
      if (url.endsWith("/api/swarms")) return okJson({ swarms: [] });
      if (url.includes("/api/artifacts")) return okJson({ artifacts: [] });
      return defaultConsoleJson(url) ?? okJson({});
    };

    const app = mountWebConsole({
      localStorage: createFakeStorage(),
      sessionStorage: createFakeStorage(),
      fetchImpl: fetchStub,
      enableOverview: true,
    });
    await app.boot();
    await app.enterConsole("tok-schema", false);

    const panel = app.getNode("panel-kanban");
    assert.ok(panel.allText().includes("TASK-A"));
    assert.equal((app.state.kanbanSync as { status: string }).status, "complete");

    issuesPayload = {};
    app.toasts.length = 0;
    await app.getNode("refresh-btn").fire("click");
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(panel.allText().includes("TASK-A"));
    assert.equal((app.state.kanbanSync as { status: string }).status, "invalid");
    assert.ok(panel.allText().includes("Invalid tasks response"));
    assert.ok(panel.allText().includes("Retry"));
    assert.equal(app.toasts.includes("Refreshed."), false);
    assert.ok(app.toasts.some((t) => t.includes("Refresh failed")));

    issuesPayload = { issues: {} };
    await app.loadKanban();
    assert.ok(panel.allText().includes("TASK-A"));
    assert.equal((app.state.issues as unknown[]).length, 1);
    assert.equal((app.state.kanbanSync as { status: string }).status, "invalid");

    const overviewBefore = app.state.overview;
    overviewPayload = {};
    const overviewRes = await app.loadOverviewAndBriefs();
    assert.equal(overviewRes.ok, false);
    assert.equal(app.state.overview, overviewBefore);
    assert.equal((app.state.overviewSync as { status: string }).status, "invalid");

    inboxPayload = { items: {} };
    const inboxRes = await app.loadInbox();
    assert.equal(inboxRes.ok, false);
    assert.equal((app.state.inboxSync as { status: string }).status, "invalid");
    assert.equal((app.state.notifications as unknown[]).length, 1);

    agentsPayload = {};
    const agentsRes = await app.loadAgentsAndChannels();
    assert.equal(agentsRes.ok, false);
    assert.equal((app.state.agents as unknown[]).length, 1);
    assert.equal((app.state.agentsSync as { status: string }).status, "invalid");

    issuesPayload = { issues: [] };
    inboxPayload = { items: [], unreadCount: 0 };
    agentsPayload = { agents: [] };
    overviewPayload = {
      overview: {
        agents: [],
        budget: { spentUsd: 0, monthlyLimitUsd: 100 },
        issues: {
          total: 0,
          open: 0,
          done: 0,
          completionPercent: 0,
          byStatus: { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 },
        },
        estop: { engaged: false },
      },
    };
    app.toasts.length = 0;
    await app.getNode("refresh-btn").fire("click");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(panel.allText().includes("TASK-A"), false);
    assert.equal((app.state.kanbanSync as { status: string }).status, "empty");
    assert.ok(app.toasts.includes("Refreshed."));
  });

  it("reverts failed PATCH, guards double-clicks/races, and preserves per-project drafts across refresh and project switches", async () => {
    let patchShouldFail = true;
    let patchCalls = 0;
    let postCalls = 0;
    let postShouldFail = true;
    let issueStatus = "backlog";
    const slowGate: { promise: Promise<void>; resolve: () => void } = {
      promise: Promise.resolve(),
      resolve: () => {},
    };
    slowGate.promise = new Promise<void>((r) => {
      slowGate.resolve = r;
    });
    let issuesFetchCount = 0;

    const fetchStub = async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/info")) return okJson({ hostName: "SapBot", mode: "local", version: "0.12.0" });
      if (url.endsWith("/api/projects")) {
        return okJson({
          projects: [
            { id: "1", name: "Alpha" },
            { id: "2", name: "Beta" },
          ],
        });
      }
      if (url.includes("/api/issues") && init?.method === "PATCH") {
        patchCalls += 1;
        if (patchShouldFail) return okJson({ error: "save rejected" }, 503);
        const body = JSON.parse(String(init.body || "{}")) as { status?: string };
        if (body.status) issueStatus = body.status;
        return okJson({ ok: true });
      }
      if (url.includes("/api/issues") && init?.method === "POST") {
        postCalls += 1;
        if (postShouldFail) return okJson({ error: "create rejected" }, 503);
        return okJson({ id: "B" }, 201);
      }
      if (url.includes("/api/issues")) {
        issuesFetchCount += 1;
        if (issuesFetchCount === 100) {
          await slowGate.promise;
          return okJson({ issues: [{ id: "OLD", title: "STALE-RACE", projectId: "1", status: "backlog" }] });
        }
        return okJson({
          issues: [{ id: "A", title: "TASK-A", projectId: "1", status: issueStatus, priority: "high" }],
        });
      }
      if (url.endsWith("/api/agents")) return okJson({ agents: [] });
      if (url.endsWith("/api/channels")) return okJson({ channels: [] });
      if (url.endsWith("/api/swarms")) return okJson({ swarms: [] });
      if (url.includes("/api/artifacts")) return okJson({ artifacts: [] });
      if (url.includes("/api/notifications")) return okJson({ items: [], unreadCount: 0 });
      return okJson({});
    };

    const app = mountWebConsole({
      localStorage: createFakeStorage(),
      sessionStorage: createFakeStorage(),
      fetchImpl: fetchStub,
      enableOverview: true,
    });
    await app.boot();
    await app.enterConsole("tok-1", false);

    const panel = app.getNode("panel-kanban");

    // Failed PATCH reverts select back to backlog and reports error
    const statusSel = panel.findAll((n) => n.className === "kanban-status-select")[0];
    assert.ok(statusSel);
    statusSel.value = "done";
    await statusSel.fire("change");
    assert.equal(patchCalls, 1);
    assert.ok(app.toasts.includes("save rejected"));
    const revertedSel = panel.findAll((n) => n.className === "kanban-status-select")[0];
    assert.ok(revertedSel);
    assert.equal(revertedSel.value, "backlog");

    // Successful PATCH moves card to done
    patchShouldFail = false;
    revertedSel.value = "done";
    await revertedSel.fire("change");
    const movedSel = panel.findAll((n) => n.className === "kanban-status-select")[0];
    assert.ok(movedSel);
    assert.equal(movedSel.value, "done");

    // Per-project draft persists across refresh and restores when returning to original project
    const projSel = panel.findAll((n) => n.tag === "select")[0];
    const titleInput = panel.findAll((n) => n.className.includes("kanban-title-input"))[0];
    const form = panel.findAll((n) => n.tag === "form")[0];
    assert.ok(projSel && titleInput && form);

    projSel.value = "1";
    await projSel.fire("change");
    titleInput.value = "Alpha Unsaved Draft";
    await titleInput.fire("input");

    // Refresh preserves exact same input element and draft value
    await app.loadKanban();
    const inputAfterRefresh = panel.findAll((n) => n.className.includes("kanban-title-input"))[0];
    assert.equal(inputAfterRefresh, titleInput);
    assert.equal(titleInput.value, "Alpha Unsaved Draft");

    // Switching to Beta clears input (no cross-project draft leak), returning to Alpha restores draft
    projSel.value = "2";
    await projSel.fire("change");
    assert.equal(titleInput.value, "");
    projSel.value = "1";
    await projSel.fire("change");
    assert.equal(titleInput.value, "Alpha Unsaved Draft");

    // Failed POST keeps draft; double-click on submit sends only one request while in flight
    await form.fire("submit");
    assert.equal(postCalls, 1);
    assert.equal(titleInput.value, "Alpha Unsaved Draft");

    postShouldFail = false;
    await Promise.all([form.fire("submit"), form.fire("submit")]);
    assert.equal(postCalls, 2);
    assert.equal(titleInput.value, "");

    // Out-of-order response race: older slow response must NOT overwrite newer response
    issuesFetchCount = 99; // next call (100) stalls
    const slowReq = app.loadKanban();
    const fastReq = app.loadKanban();
    await fastReq;
    slowGate.resolve();
    await slowReq;
    assert.equal(panel.allText().includes("STALE-RACE"), false);
    assert.ok(panel.allText().includes("TASK-A"));
  });

  it("displays accurate Overview stats and paginates >200 issues without duplicates while reusing DOM cards and capping per-column initial render", async () => {
    const allIssues = Array.from({ length: 201 }, (_, i) => ({
      id: `issue-${i + 1}`,
      projectId: "p1",
      title: i === 200 ? "Remaining Open Task" : `Completed Task ${i + 1}`,
      status: i === 200 ? "backlog" : "done",
      priority: i === 200 ? "low" : "high",
      updatedAt: "2026-12-29T00:00:00.000Z",
    }));

    let renderTitleVersion = 1;
    let oversizedDataset = false;

    const fetchStub = async (url: string) => {
      if (url.endsWith("/api/info")) return okJson({ hostName: "SapBot", mode: "local", version: "0.12.0" });
      if (url.endsWith("/api/projects")) return okJson({ projects: [{ id: "p1", name: "Alpha" }] });
      if (url.includes("/api/command-center/overview")) {
        return okJson({
          overview: {
            agents: [],
            budget: { spentUsd: 0, monthlyLimitUsd: 100 },
            issues: {
              total: 201,
              open: 1,
              done: 200,
              completionPercent: 99,
              byStatus: { backlog: 1, in_progress: 0, review: 0, blocked: 0, done: 200 },
            },
          },
        });
      }
      if (url.includes("/api/issues")) {
        const parsed = new URL(url, "https://console.example");
        if (oversizedDataset) {
          const big = Array.from({ length: 1000 }, (_, i) => ({
            id: `big-${i}`,
            projectId: "p1",
            title: `Card v${renderTitleVersion} #${i}`,
            status: "backlog",
            priority: "high",
            updatedAt: "2026-12-29T00:00:00.000Z",
          }));
          return okJson({
            issues: big,
            total: 1000,
            loaded: 1000,
            offset: 0,
            limit: 1000,
            hasMore: false,
            nextOffset: null,
            nextCursor: null,
            stats: {
              total: 1000,
              open: 1000,
              done: 0,
              completionPercent: 0,
              byStatus: { backlog: 1000, in_progress: 0, review: 0, blocked: 0, done: 0 },
            },
          });
        }
        const limit = Math.max(1, Number(parsed.searchParams.get("limit") || 100));
        const cursor = parsed.searchParams.get("cursor");
        const offset = cursor
          ? Number(cursor.replace("cur:", ""))
          : Number(parsed.searchParams.get("offset") || 0);
        const slice = allIssues.slice(offset, offset + limit);
        const nextOffset = offset + slice.length;
        const hasMore = nextOffset < allIssues.length;
        return okJson({
          issues: slice,
          total: allIssues.length,
          loaded: slice.length,
          offset,
          limit,
          hasMore,
          nextOffset: hasMore ? nextOffset : null,
          nextCursor: hasMore ? `cur:${nextOffset}` : null,
          stats: {
            total: 201,
            open: 1,
            done: 200,
            completionPercent: 99,
            byStatus: { backlog: 1, in_progress: 0, review: 0, blocked: 0, done: 200 },
          },
        });
      }
      if (url.endsWith("/api/agents")) return okJson({ agents: [] });
      if (url.endsWith("/api/channels")) return okJson({ channels: [] });
      if (url.endsWith("/api/swarms")) return okJson({ swarms: [], total: 0, hasMore: false });
      if (url.includes("/api/artifacts")) return okJson({ artifacts: [], total: 0, hasMore: false });
      if (url.includes("/api/notifications")) return okJson({ items: [], unreadCount: 0 });
      return defaultConsoleJson(url) ?? okJson({});
    };

    const app = mountWebConsole({
      localStorage: createFakeStorage(),
      sessionStorage: createFakeStorage(),
      fetchImpl: fetchStub,
      enableOverview: true,
    });
    await app.boot();
    await app.enterConsole("tok-201", false);

    // Page 1 loaded 100 of 201, yet Overview KPI MUST report 1 open and 99% (never 0 / 100%)
    const overviewText = app.getNode("panel-overview").allText();
    assert.ok(overviewText.includes("Open Issues"));
    assert.ok(overviewText.includes("99%"));
    assert.equal(overviewText.includes("100%"), false);

    const kanbanPanel = app.getNode("panel-kanban");
    assert.ok(kanbanPanel.allText().includes("All Projects (201)"));
    assert.ok(kanbanPanel.allText().includes("Showing 100 of 201 tasks · 1 open · 99% done"));
    assert.ok(kanbanPanel.allText().includes("Load more (101 remaining)"));

    // Load page 2 and page 3 via button — reaches the 201st open task with zero duplicates
    const loadMoreBtn = app.getNode("kanban-load-more-btn");
    await loadMoreBtn.fire("click");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal((app.state.issues as unknown[]).length, 200);
    assert.ok(kanbanPanel.allText().includes("Showing 200 of 201 tasks"));

    await loadMoreBtn.fire("click");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal((app.state.issues as unknown[]).length, 201);
    assert.ok(kanbanPanel.allText().includes("Remaining Open Task"));
    assert.ok(kanbanPanel.allText().includes("Showing 201 of 201 tasks · 1 open · 99% done"));
    assert.equal(kanbanPanel.allText().includes("Load more"), false);

    // Oversized single-column payload (1,000 cards) renders progressively (100 cards + Show more)
    // and reuses exact DOM card nodes in-place across refreshes
    oversizedDataset = true;
    await app.loadKanban();
    const cardsBefore = kanbanPanel.findAll((n) => n.className === "issue-card");
    assert.equal(cardsBefore.length, 100);
    assert.ok(kanbanPanel.allText().includes("Show more (+900 loaded)"));
    const firstCardBefore = cardsBefore[0];
    assert.ok(firstCardBefore?.allText().includes("Card v1 #0"));

    renderTitleVersion = 2;
    await app.loadKanban();
    const cardsAfter = kanbanPanel.findAll((n) => n.className === "issue-card");
    assert.equal(cardsAfter.length, 100);
    assert.equal(
      cardsAfter[0],
      firstCardBefore,
      "Expected existing issue-card DOM node to be reused in place",
    );
    assert.ok(cardsAfter[0]?.allText().includes("Card v2 #0"));
  });
});
