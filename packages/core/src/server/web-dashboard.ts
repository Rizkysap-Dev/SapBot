import type { PreAuthRouteContext } from "./routes/route-context.js";

const WEB_DASHBOARD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self' ws: wss:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export function isWebDashboardEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.SAPBOT_WEB_DASHBOARD ?? "").trim().toLowerCase();
  return raw !== "0" && raw !== "false" && raw !== "off" && raw !== "no";
}

function writeDashboardAsset(
  ctx: PreAuthRouteContext,
  contentType: string,
  body: string,
  cacheControl = "no-store",
): void {
  ctx.res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Security-Policy": WEB_DASHBOARD_CSP,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cache-Control": cacheControl,
  });
  ctx.res.end(body);
}

export const WEB_DASHBOARD_HTML = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SapBot — Hosted Web Console</title>
  <link rel="stylesheet" href="/dashboard/app.css" />
</head>
<body>
  <div id="app" class="app-shell">
    <div id="auth-view" class="auth-wrap">
      <div class="auth-card">
        <div class="brand-row">
          <span class="brand-dot" aria-hidden="true"></span>
          <div>
            <h1>SapBot Web Console</h1>
            <p id="host-meta" class="muted">Connecting to host...</p>
          </div>
        </div>

        <div class="tab-strip" role="tablist" aria-label="Sign-in method">
          <button type="button" class="tab-btn active" data-auth-tab="login">Sign In</button>
          <button type="button" class="tab-btn" data-auth-tab="setup">First-Time Setup</button>
          <button type="button" class="tab-btn" data-auth-tab="token">Bearer Token</button>
        </div>

        <form id="login-form" class="auth-form">
          <label class="field">
            <span>Username</span>
            <input id="login-username" type="text" autocomplete="username" required placeholder="owner" />
          </label>
          <label class="field">
            <span>Password</span>
            <input id="login-password" type="password" autocomplete="current-password" required placeholder="••••••••" />
          </label>
          <button type="submit" class="btn btn-primary">Sign In</button>
        </form>

        <form id="setup-form" class="auth-form hidden">
          <label class="field">
            <span>Owner Username</span>
            <input id="setup-username" type="text" autocomplete="username" required placeholder="owner" />
          </label>
          <label class="field">
            <span>Password (min 8 chars)</span>
            <input id="setup-password" type="password" autocomplete="new-password" required minlength="8" placeholder="Create strong password" />
          </label>
          <label class="field">
            <span>Pairing Token (optional on localhost)</span>
            <input id="setup-pairing" type="password" autocomplete="off" placeholder="Paste pairing token for VPS setup" />
          </label>
          <button type="submit" class="btn btn-primary">Create Owner Account</button>
        </form>

        <form id="token-form" class="auth-form hidden">
          <label class="field">
            <span>Host / Session Bearer Token</span>
            <input id="token-input" type="password" autocomplete="off" required placeholder="Paste Bearer token" />
          </label>
          <button type="submit" class="btn btn-primary">Connect with Token</button>
        </form>

        <div id="auth-error" class="alert alert-danger hidden" role="alert"></div>
      </div>
    </div>

    <div id="console-view" class="console-layout hidden">
      <aside class="sidebar">
        <div class="sidebar-head">
          <div class="brand-row">
            <span class="brand-dot" aria-hidden="true"></span>
            <div class="min-w-0">
              <div class="brand-title">SapBot</div>
              <div id="sidebar-host" class="muted tiny truncate">Host</div>
            </div>
          </div>
          <span id="ws-badge" class="pill pill-muted">WS</span>
        </div>

        <nav class="nav-list" aria-label="Console navigation">
          <button type="button" class="nav-item active" data-nav="overview">Overview &amp; Daily Brief</button>
          <button type="button" class="nav-item" data-nav="chat">Agent Chat</button>
          <button type="button" class="nav-item" data-nav="channels">Channels</button>
          <button type="button" class="nav-item" data-nav="kanban">Kanban Board</button>
          <button type="button" class="nav-item" data-nav="swarms">Swarms &amp; Canvas</button>
          <button type="button" class="nav-item" data-nav="inbox">
            <span>Notifications</span>
            <span id="nav-unread-badge" class="badge hidden">0</span>
          </button>
        </nav>

        <div class="sidebar-foot">
          <label class="field compact">
            <span>Admin PIN (optional)</span>
            <input id="admin-pin-input" type="password" autocomplete="off" placeholder="Required for ESTOP / approvals" />
          </label>
          <div class="foot-actions">
            <button type="button" id="theme-toggle-btn" class="btn btn-secondary btn-sm">Light Mode</button>
            <button type="button" id="logout-btn" class="btn btn-danger btn-sm">Sign Out</button>
          </div>
        </div>
      </aside>

      <main class="main-pane">
        <header class="topbar">
          <h2 id="page-title">Overview &amp; Daily Brief</h2>
          <div class="topbar-actions">
            <span id="estop-pill" class="pill pill-ok">ESTOP Clear</span>
            <button type="button" id="estop-btn" class="btn btn-danger btn-sm">Engage ESTOP</button>
            <button type="button" id="refresh-btn" class="btn btn-secondary btn-sm">Refresh</button>
          </div>
        </header>

        <div id="toast-bar" class="toast hidden" role="status"></div>
        <div id="approvals-strip" class="approvals-strip hidden"></div>

        <section id="panel-overview" class="panel"></section>
        <section id="panel-chat" class="panel hidden"></section>
        <section id="panel-channels" class="panel hidden"></section>
        <section id="panel-kanban" class="panel hidden"></section>
        <section id="panel-swarms" class="panel hidden"></section>
        <section id="panel-inbox" class="panel hidden"></section>
      </main>
    </div>
  </div>
  <script type="module" src="/dashboard/app.js"></script>
</body>
</html>
`;

export const WEB_DASHBOARD_CSS = `:root {
  --bg: #0b0c10;
  --surface: #13151b;
  --elevated: #1b1e27;
  --border: #272b36;
  --text: #f3f4f6;
  --muted: #9ca3af;
  --accent: #3b82f6;
  --accent-hover: #2563eb;
  --ok: #10b981;
  --warn: #f59e0b;
  --danger: #ef4444;
  --radius: 14px;
  --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --sans: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
}

html[data-theme="light"] {
  --bg: #f4f6fa;
  --surface: #ffffff;
  --elevated: #eef1f7;
  --border: #d8dee9;
  --text: #0f172a;
  --muted: #475569;
  --accent: #2563eb;
  --accent-hover: #1d4ed8;
}

* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; height: 100%; background: var(--bg); color: var(--text); font-family: var(--sans); font-size: 14px; }
.hidden { display: none !important; }
.muted { color: var(--muted); }
.tiny { font-size: 11px; }
.mono { font-family: var(--mono); }
.min-w-0 { min-width: 0; }
.truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.auth-wrap { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
.auth-card { width: 100%; max-width: 420px; background: var(--surface); border: 1px solid var(--border); border-radius: 18px; padding: 24px; display: flex; flex-direction: column; gap: 16px; box-shadow: 0 20px 50px rgba(0,0,0,0.35); }
.brand-row { display: flex; align-items: center; gap: 12px; }
.brand-dot { width: 14px; height: 14px; border-radius: 999px; background: linear-gradient(135deg, #3b82f6, #10b981); flex-shrink: 0; box-shadow: 0 0 12px rgba(59,130,246,0.55); }
.brand-title { font-weight: 700; font-size: 15px; }
.auth-card h1 { margin: 0; font-size: 18px; }
.auth-card p { margin: 2px 0 0; font-size: 12px; }

.tab-strip { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; background: var(--elevated); padding: 4px; border-radius: 12px; }
.tab-btn { border: 0; background: transparent; color: var(--muted); padding: 7px 6px; border-radius: 9px; font-size: 12px; font-weight: 600; cursor: pointer; }
.tab-btn.active { background: var(--surface); color: var(--text); box-shadow: 0 1px 4px rgba(0,0,0,0.2); }

.auth-form { display: flex; flex-direction: column; gap: 12px; }
.field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--muted); }
.field input, .field textarea, .field select, .input {
  width: 100%; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--border);
  background: var(--bg); color: var(--text); font: inherit; outline: none;
}
.field input:focus, .field textarea:focus, .input:focus { border-color: var(--accent); }
.field.compact input { padding: 6px 9px; font-size: 12px; }

.btn { border: 1px solid var(--border); background: var(--elevated); color: var(--text); padding: 9px 14px; border-radius: 10px; font: inherit; font-weight: 600; cursor: pointer; transition: opacity 0.15s, border-color 0.15s; }
.btn:hover:not(:disabled) { opacity: 0.92; border-color: var(--accent); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
.btn-secondary { background: var(--elevated); color: var(--text); }
.btn-danger { background: rgba(239,68,68,0.14); border-color: rgba(239,68,68,0.4); color: #fca5a5; }
html[data-theme="light"] .btn-danger { color: #b91c1c; }
.btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 8px; }

.alert { padding: 10px 12px; border-radius: 10px; font-size: 12.5px; border: 1px solid var(--border); }
.alert-danger { background: rgba(239,68,68,0.12); border-color: rgba(239,68,68,0.45); color: #fca5a5; }
html[data-theme="light"] .alert-danger { color: #b91c1c; }

.console-layout { display: grid; grid-template-columns: 248px minmax(0, 1fr); height: 100vh; overflow: hidden; }
.sidebar { background: var(--surface); border-right: 1px solid var(--border); display: flex; flex-direction: column; padding: 16px; gap: 16px; overflow-y: auto; }
.sidebar-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.nav-list { display: flex; flex-direction: column; gap: 4px; flex: 1; }
.nav-item { display: flex; align-items: center; justify-content: space-between; width: 100%; border: 1px solid transparent; background: transparent; color: var(--muted); padding: 9px 11px; border-radius: 10px; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer; }
.nav-item:hover { background: var(--elevated); color: var(--text); }
.nav-item.active { background: var(--elevated); border-color: var(--border); color: var(--text); font-weight: 600; }
.sidebar-foot { border-top: 1px solid var(--border); padding-top: 12px; display: flex; flex-direction: column; gap: 10px; }
.foot-actions { display: flex; gap: 8px; }
.foot-actions .btn { flex: 1; }

.main-pane { display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
.topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--border); background: var(--surface); flex-shrink: 0; }
.topbar h2 { margin: 0; font-size: 15px; }
.topbar-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.pill { display: inline-flex; align-items: center; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 600; border: 1px solid var(--border); }
.pill-ok { background: rgba(16,185,129,0.12); border-color: rgba(16,185,129,0.35); color: #34d399; }
.pill-warn { background: rgba(245,158,11,0.14); border-color: rgba(245,158,11,0.4); color: #fbbf24; }
.pill-danger { background: rgba(239,68,68,0.16); border-color: rgba(239,68,68,0.45); color: #f87171; }
.pill-muted { background: var(--elevated); color: var(--muted); }
.badge { background: var(--accent); color: #fff; border-radius: 999px; padding: 1px 7px; font-size: 11px; font-weight: 700; }

.toast { margin: 10px 20px 0; padding: 9px 12px; border-radius: 10px; background: var(--elevated); border: 1px solid var(--border); font-size: 12.5px; }
.approvals-strip { margin: 10px 20px 0; padding: 10px 14px; border-radius: 12px; background: rgba(245,158,11,0.1); border: 1px solid rgba(245,158,11,0.35); display: flex; flex-direction: column; gap: 8px; }
.approval-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 12.5px; }

.panel { flex: 1; overflow-y: auto; padding: 20px; display: flex; flex-direction: column; gap: 16px; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; }
.card h3 { margin: 0 0 10px; font-size: 14px; }
.kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.kpi-value { font-family: var(--mono); font-size: 22px; font-weight: 700; margin-top: 6px; }
.row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.pre-wrap { white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--sans); line-height: 1.55; margin: 0; font-size: 13px; }
.code-pre { white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--mono); background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 12px; font-size: 12px; max-height: 360px; overflow-y: auto; }

.split-grid { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 14px; min-height: 460px; }
.list-col { display: flex; flex-direction: column; gap: 6px; max-height: 68vh; overflow-y: auto; }
.list-btn { width: 100%; text-align: left; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; color: var(--text); cursor: pointer; }
.list-btn.active { border-color: var(--accent); background: var(--elevated); }
.chat-shell { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; height: 68vh; }
.chat-messages { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.msg { max-width: 85%; padding: 10px 13px; border-radius: 14px; border: 1px solid var(--border); background: var(--elevated); overflow-wrap: anywhere; }
.msg.user { align-self: flex-end; background: var(--accent); border-color: var(--accent); color: #fff; }
.msg-meta { font-size: 11px; opacity: 0.75; margin-bottom: 4px; }
.chat-composer { display: flex; gap: 8px; padding: 10px; border-top: 1px solid var(--border); background: var(--surface); }

.kanban-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.kanban-col { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.issue-card { background: var(--elevated); border: 1px solid var(--border); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; }

@media (max-width: 820px) {
  .console-layout { grid-template-columns: 1fr; height: auto; min-height: 100vh; }
  .sidebar { border-right: 0; border-bottom: 1px solid var(--border); }
  .split-grid { grid-template-columns: 1fr; }
}
`;

export const WEB_DASHBOARD_JS = `const STORAGE_TOKEN_KEY = "sapbot.web.token";
const STORAGE_THEME_KEY = "sapbot.web.theme";

const state = {
  token: sessionStorage.getItem(STORAGE_TOKEN_KEY) || "",
  adminPin: "",
  descriptor: null,
  activeNav: "overview",
  ws: null,
  wsReconnectTimer: null,
  estopEngaged: false,
  confirmEstop: false,
  overview: null,
  briefs: [],
  agents: [],
  selectedAgentId: null,
  threads: [],
  selectedThreadId: null,
  messages: [],
  streamingDrafts: {},
  channels: [],
  selectedChannelId: null,
  channelMessages: [],
  projects: [],
  issues: [],
  swarms: [],
  artifacts: [],
  notifications: [],
  unreadCount: 0,
  interactions: [],
};

const $ = (id) => document.getElementById(id);

function setTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(STORAGE_THEME_KEY, theme);
  const btn = $("theme-toggle-btn");
  if (btn) btn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
}

function showToast(msg) {
  const bar = $("toast-bar");
  if (!bar) return;
  bar.textContent = msg;
  bar.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => bar.classList.add("hidden"), 4000);
}

function showAuthError(msg) {
  const el = $("auth-error");
  if (!el) return;
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "className") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

async function api(method, path, body) {
  const headers = { Accept: "application/json" };
  if (state.token) headers.Authorization = "Bearer " + state.token;
  if (state.adminPin) headers["X-SapBot-Admin-Pin"] = state.adminPin;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    if (res.status === 401 && state.token) {
      disconnectSession("Session expired or unauthorized. Please sign in again.");
    }
    throw new Error(data.error || "Request failed (" + res.status + ")");
  }
  return data;
}

function disconnectSession(reason) {
  state.token = "";
  sessionStorage.removeItem(STORAGE_TOKEN_KEY);
  if (state.ws) {
    try { state.ws.close(); } catch {}
    state.ws = null;
  }
  clearTimeout(state.wsReconnectTimer);
  $("console-view").classList.add("hidden");
  $("auth-view").classList.remove("hidden");
  if (reason) showAuthError(reason);
}

async function connectWebSocket() {
  if (!state.token) return;
  if (state.ws) {
    try { state.ws.close(); } catch {}
    state.ws = null;
  }
  const badge = $("ws-badge");
  try {
    const ticketRes = await api("POST", "/api/auth/ws-ticket", {});
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(proto + "//" + location.host + "/ws?ticket=" + encodeURIComponent(ticketRes.ticket));
    state.ws = ws;
    ws.onopen = () => {
      if (badge) {
        badge.textContent = "Live";
        badge.className = "pill pill-ok";
      }
    };
    ws.onmessage = (ev) => {
      try {
        handleWsEvent(JSON.parse(ev.data));
      } catch {}
    };
    ws.onclose = () => {
      if (badge) {
        badge.textContent = "Offline";
        badge.className = "pill pill-muted";
      }
      if (state.token) {
        clearTimeout(state.wsReconnectTimer);
        state.wsReconnectTimer = setTimeout(() => void connectWebSocket(), 4000);
      }
    };
  } catch {
    if (badge) {
      badge.textContent = "HTTP";
      badge.className = "pill pill-warn";
    }
  }
}

function handleWsEvent(event) {
  if (!event || typeof event.type !== "string") return;
  if (event.type === "message.delta" && event.threadId === state.selectedThreadId) {
    const id = event.messageId || "streaming";
    state.streamingDrafts[id] = (state.streamingDrafts[id] || "") + (event.delta || "");
    if (state.activeNav === "chat") renderChat();
  } else if (event.type === "message.completed" || event.type === "message.created") {
    state.streamingDrafts = {};
    if (event.threadId === state.selectedThreadId) void loadThreadMessages(state.selectedThreadId);
  } else if (event.type === "notification.created") {
    void loadInbox();
  } else if (event.type === "brief.created") {
    void loadOverviewAndBriefs();
  } else if (event.type === "interaction.requested" || event.type === "interaction.resolved") {
    void loadInteractions();
  } else if (event.type === "channel.message.created" && event.channelId === state.selectedChannelId) {
    void loadChannelMessages(state.selectedChannelId);
  }
}

function updateEstopBanner() {
  const pill = $("estop-pill");
  const btn = $("estop-btn");
  if (!pill || !btn) return;
  if (state.estopEngaged) {
    pill.textContent = "ESTOP ENGAGED";
    pill.className = "pill pill-danger";
    btn.textContent = "Release ESTOP";
  } else {
    pill.textContent = "ESTOP Clear";
    pill.className = "pill pill-ok";
    btn.textContent = state.confirmEstop ? "Confirm Engage ESTOP" : "Engage ESTOP";
  }
}

function renderApprovalsStrip() {
  const strip = $("approvals-strip");
  if (!strip) return;
  strip.textContent = "";
  const pending = state.interactions.filter((item) => item.status === "pending");
  if (pending.length === 0) {
    strip.classList.add("hidden");
    return;
  }
  strip.classList.remove("hidden");
  for (const req of pending.slice(0, 5)) {
    const summary = req.actionSummary || req.summary || req.title || req.toolName || req.kind;
    strip.appendChild(
      el("div", { className: "approval-row" }, [
        el("div", {}, [
          el("strong", { text: "Approval Required (" + req.kind + "): " }),
          el("span", { text: summary }),
        ]),
        el("div", { className: "topbar-actions" }, [
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: "Approve",
            onClick: () => void resolveApproval(req.id, "allow"),
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Deny",
            onClick: () => void resolveApproval(req.id, "deny"),
          }),
        ]),
      ]),
    );
  }
}

async function resolveApproval(interactionId, decision) {
  try {
    await api("POST", "/api/interactions/resolve", { interactionId, decision });
    showToast("Approval " + decision + "ed.");
    await loadInteractions();
  } catch (err) {
    showToast(err.message);
  }
}

function renderOverview() {
  const panel = $("panel-overview");
  panel.textContent = "";
  const ov = state.overview;
  const latestBrief = state.briefs[0] || null;
  const runningCount = ov ? (ov.agents || []).filter((a) => a.status === "running").length : 0;
  const pendingCount = state.interactions.filter((i) => i.status === "pending").length;
  const openIssues = state.issues.filter((i) => i.status !== "done").length;

  panel.appendChild(
    el("div", { className: "kpi-grid" }, [
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "Agents (Running / Total)" }),
        el("div", { className: "kpi-value", text: runningCount + " / " + (ov ? ov.agents.length : state.agents.length) }),
      ]),
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "Pending Approvals" }),
        el("div", { className: "kpi-value", text: String(pendingCount) }),
      ]),
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "Open Kanban Issues" }),
        el("div", { className: "kpi-value", text: String(openIssues) }),
      ]),
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "24h / 30d Spend" }),
        el("div", {
          className: "kpi-value",
          text: latestBrief
            ? "$" + Number(latestBrief.stats.spend24hUsd || 0).toFixed(2)
            : "$" + Number(ov?.usageSummary30d?.totalCostUsd || 0).toFixed(2),
        }),
      ]),
    ]),
  );

  const briefCard = el("div", { className: "card" }, [
    el("div", { className: "row-between" }, [
      el("h3", { text: latestBrief ? latestBrief.title : "Chief-of-Staff Daily Brief" }),
      el("button", {
        type: "button",
        className: "btn btn-primary btn-sm",
        text: "Generate Brief Now",
        onClick: async () => {
          try {
            await api("POST", "/api/briefs/generate", { kind: "manual", deliver: true });
            showToast("Daily Brief generated.");
            await loadOverviewAndBriefs();
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    ]),
  ]);

  if (latestBrief) {
    briefCard.appendChild(el("p", { className: "muted tiny", text: new Date(latestBrief.createdAt).toLocaleString() }));
    briefCard.appendChild(el("pre", { className: "pre-wrap", text: latestBrief.markdown }));
  } else {
    briefCard.appendChild(el("p", { className: "muted", text: "No Daily Brief generated yet. Click Generate Brief Now for an instant executive snapshot." }));
  }
  panel.appendChild(briefCard);
}

function renderChat() {
  const panel = $("panel-chat");
  panel.textContent = "";
  const left = el("div", { className: "list-col" });
  if (state.agents.length === 0) {
    left.appendChild(el("div", { className: "card muted", text: "No agents configured yet." }));
  }
  for (const ag of state.agents) {
    left.appendChild(
      el("button", {
        type: "button",
        className: "list-btn" + (ag.id === state.selectedAgentId ? " active" : ""),
        onClick: () => void selectAgent(ag.id),
      }, [
        el("div", { text: ag.name }),
        el("div", { className: "muted tiny", text: ag.model + " · " + ag.status }),
      ]),
    );
  }

  const msgBox = el("div", { className: "chat-messages" });
  for (const msg of state.messages) {
    msgBox.appendChild(
      el("div", { className: "msg" + (msg.role === "user" ? " user" : "") }, [
        el("div", { className: "msg-meta", text: msg.role + " · " + new Date(msg.createdAt).toLocaleTimeString() }),
        el("pre", { className: "pre-wrap", text: msg.content || "" }),
      ]),
    );
  }
  for (const draft of Object.values(state.streamingDrafts)) {
    if (!draft) continue;
    msgBox.appendChild(
      el("div", { className: "msg" }, [
        el("div", { className: "msg-meta", text: "assistant · streaming..." }),
        el("pre", { className: "pre-wrap", text: draft }),
      ]),
    );
  }

  const input = el("input", {
    type: "text",
    className: "input",
    placeholder: state.selectedAgentId ? "Send a message to this agent..." : "Select an agent first",
  });
  const sendForm = el("form", {
    className: "chat-composer",
    onSubmit: async (ev) => {
      ev.preventDefault();
      const content = input.value.trim();
      if (!content || !state.selectedAgentId) return;
      input.value = "";
      try {
        await api("POST", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/messages", {
          threadId: state.selectedThreadId || undefined,
          content,
        });
        await loadThreadMessages(state.selectedThreadId);
      } catch (err) {
        showToast(err.message);
      }
    },
  }, [
    input,
    el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Send" }),
  ]);

  const right = el("div", { className: "chat-shell" }, [msgBox, sendForm]);
  panel.appendChild(el("div", { className: "split-grid" }, [left, right]));
  msgBox.scrollTop = msgBox.scrollHeight;
}

function renderChannels() {
  const panel = $("panel-channels");
  panel.textContent = "";
  const left = el("div", { className: "list-col" });
  if (state.channels.length === 0) {
    left.appendChild(el("div", { className: "card muted", text: "No collaboration channels yet." }));
  }
  for (const ch of state.channels) {
    left.appendChild(
      el("button", {
        type: "button",
        className: "list-btn" + (ch.id === state.selectedChannelId ? " active" : ""),
        onClick: () => void selectChannel(ch.id),
      }, [
        el("div", { text: "#" + ch.name }),
        el("div", { className: "muted tiny", text: ch.topic || ch.status }),
      ]),
    );
  }

  const msgBox = el("div", { className: "chat-messages" });
  for (const msg of state.channelMessages) {
    msgBox.appendChild(
      el("div", { className: "msg" + (msg.senderType === "user" ? " user" : "") }, [
        el("div", { className: "msg-meta", text: msg.senderName + " · " + new Date(msg.createdAt).toLocaleTimeString() }),
        el("pre", { className: "pre-wrap", text: msg.content || "" }),
      ]),
    );
  }

  const input = el("input", {
    type: "text",
    className: "input",
    placeholder: state.selectedChannelId ? "Message #channel (use @AgentName)..." : "Select a channel first",
  });
  const sendForm = el("form", {
    className: "chat-composer",
    onSubmit: async (ev) => {
      ev.preventDefault();
      const content = input.value.trim();
      if (!content || !state.selectedChannelId) return;
      input.value = "";
      try {
        await api("POST", "/api/channels/" + encodeURIComponent(state.selectedChannelId) + "/messages", {
          content,
        });
        await loadChannelMessages(state.selectedChannelId);
      } catch (err) {
        showToast(err.message);
      }
    },
  }, [
    input,
    el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Send" }),
  ]);

  const right = el("div", { className: "chat-shell" }, [msgBox, sendForm]);
  panel.appendChild(el("div", { className: "split-grid" }, [left, right]));
  msgBox.scrollTop = msgBox.scrollHeight;
}

function renderKanban() {
  const panel = $("panel-kanban");
  panel.textContent = "";

  const titleInput = el("input", { type: "text", className: "input", placeholder: "New issue title..." });
  const createBar = el("form", {
    className: "card row-between",
    onSubmit: async (ev) => {
      ev.preventDefault();
      const title = titleInput.value.trim();
      if (!title) return;
      titleInput.value = "";
      try {
        await api("POST", "/api/issues", {
          projectId: state.projects[0]?.id || null,
          title,
          status: "backlog",
          priority: "medium",
        });
        showToast("Issue created.");
        await loadKanban();
      } catch (err) {
        showToast(err.message);
      }
    },
  }, [
    titleInput,
    el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Add Issue" }),
  ]);
  panel.appendChild(createBar);

  const columns = ["backlog", "in_progress", "review", "blocked", "done"];
  const grid = el("div", { className: "kanban-grid" });
  for (const status of columns) {
    const colIssues = state.issues.filter((i) => i.status === status);
    const col = el("div", { className: "kanban-col" }, [
      el("div", { className: "row-between" }, [
        el("strong", { text: status.replace("_", " ").toUpperCase() }),
        el("span", { className: "pill pill-muted", text: String(colIssues.length) }),
      ]),
    ]);
    for (const issue of colIssues) {
      const sel = el("select", {
        className: "input",
        onChange: async (ev) => {
          try {
            await api("PATCH", "/api/issues/" + encodeURIComponent(issue.id), { status: ev.target.value });
            await loadKanban();
          } catch (err) {
            showToast(err.message);
          }
        },
      });
      for (const opt of columns) {
        const o = el("option", { value: opt, text: opt });
        if (opt === issue.status) o.selected = true;
        sel.appendChild(o);
      }
      col.appendChild(
        el("div", { className: "issue-card" }, [
          el("div", { text: issue.title }),
          el("div", { className: "muted tiny", text: "Priority: " + issue.priority }),
          sel,
        ]),
      );
    }
    grid.appendChild(col);
  }
  panel.appendChild(grid);
}

function renderSwarmsAndArtifacts() {
  const panel = $("panel-swarms");
  panel.textContent = "";

  const swarmCard = el("div", { className: "card" }, [el("h3", { text: "Swarm Sessions (" + state.swarms.length + ")" })]);
  if (state.swarms.length === 0) {
    swarmCard.appendChild(el("p", { className: "muted", text: "No Swarm sessions yet." }));
  } else {
    for (const sw of state.swarms.slice(0, 15)) {
      swarmCard.appendChild(
        el("div", { className: "issue-card" }, [
          el("div", { className: "row-between" }, [
            el("strong", { text: sw.title }),
            el("span", { className: "pill pill-muted", text: sw.status }),
          ]),
          el("div", { className: "muted tiny", text: sw.goal || "" }),
        ]),
      );
    }
  }
  panel.appendChild(swarmCard);

  const artCard = el("div", { className: "card" }, [el("h3", { text: "Canvas Artifacts (" + state.artifacts.length + ")" })]);
  if (state.artifacts.length === 0) {
    artCard.appendChild(el("p", { className: "muted", text: "No Canvas artifacts created yet." }));
  } else {
    for (const art of state.artifacts.slice(0, 15)) {
      artCard.appendChild(
        el("div", { className: "issue-card" }, [
          el("div", { className: "row-between" }, [
            el("strong", { text: art.title }),
            el("span", { className: "pill pill-muted", text: art.kind + " · v" + (art.version || 1) }),
          ]),
          el("pre", { className: "code-pre", text: (art.content || "").slice(0, 1200) }),
        ]),
      );
    }
  }
  panel.appendChild(artCard);
}

function renderInbox() {
  const panel = $("panel-inbox");
  panel.textContent = "";
  const badge = $("nav-unread-badge");
  if (badge) {
    if (state.unreadCount > 0) {
      badge.textContent = String(state.unreadCount);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }
  panel.appendChild(
    el("div", { className: "card row-between" }, [
      el("h3", { text: "Notifications (" + state.unreadCount + " unread)" }),
      el("button", {
        type: "button",
        className: "btn btn-secondary btn-sm",
        text: "Mark All Read",
        onClick: async () => {
          try {
            await api("POST", "/api/notifications/read-all", {});
            await loadInbox();
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    ]),
  );
  if (state.notifications.length === 0) {
    panel.appendChild(el("div", { className: "card muted", text: "Inbox is empty." }));
    return;
  }
  for (const n of state.notifications) {
    panel.appendChild(
      el("div", { className: "card" }, [
        el("div", { className: "row-between" }, [
          el("strong", { text: n.title }),
          el("span", { className: "pill " + (n.readAt ? "pill-muted" : "pill-warn"), text: n.readAt ? "Read" : n.severity }),
        ]),
        el("p", { className: "pre-wrap", text: n.body }),
        el("div", { className: "muted tiny", text: new Date(n.createdAt).toLocaleString() }),
      ]),
    );
  }
}

async function selectAgent(agentId) {
  state.selectedAgentId = agentId;
  state.streamingDrafts = {};
  try {
    const res = await api("GET", "/api/agents/" + encodeURIComponent(agentId) + "/threads");
    state.threads = res.threads || [];
    state.selectedThreadId = state.threads[0]?.id || null;
    if (state.selectedThreadId) {
      await loadThreadMessages(state.selectedThreadId);
    } else {
      state.messages = [];
      renderChat();
    }
  } catch (err) {
    showToast(err.message);
  }
}

async function loadThreadMessages(threadId) {
  if (!threadId) return;
  try {
    const res = await api("GET", "/api/threads/" + encodeURIComponent(threadId) + "/messages");
    state.messages = res.messages || [];
    renderChat();
  } catch {}
}

async function selectChannel(channelId) {
  state.selectedChannelId = channelId;
  await loadChannelMessages(channelId);
}

async function loadChannelMessages(channelId) {
  if (!channelId) return;
  try {
    const res = await api("GET", "/api/channels/" + encodeURIComponent(channelId) + "/messages");
    state.channelMessages = res.messages || [];
    renderChannels();
  } catch {}
}

async function loadOverviewAndBriefs() {
  const [ov, briefRes, estopRes] = await Promise.all([
    api("GET", "/api/command-center/overview").catch(() => null),
    api("GET", "/api/briefs?limit=15").catch(() => ({ briefs: [] })),
    api("GET", "/api/estop").catch(() => ({ engaged: false })),
  ]);
  state.overview = ov;
  state.briefs = briefRes.briefs || [];
  state.estopEngaged = Boolean(estopRes.engaged ?? ov?.estop?.engaged);
  updateEstopBanner();
  renderOverview();
}

async function loadAgentsAndChannels() {
  const [agRes, chRes] = await Promise.all([
    api("GET", "/api/agents").catch(() => ({ agents: [] })),
    api("GET", "/api/channels").catch(() => ({ channels: [] })),
  ]);
  state.agents = agRes.agents || [];
  state.channels = chRes.channels || [];
  if (!state.selectedAgentId && state.agents[0]) {
    await selectAgent(state.agents[0].id);
  } else {
    renderChat();
  }
  if (!state.selectedChannelId && state.channels[0]) {
    await selectChannel(state.channels[0].id);
  } else {
    renderChannels();
  }
}

async function loadKanban() {
  const [projRes, issRes] = await Promise.all([
    api("GET", "/api/projects").catch(() => ({ projects: [] })),
    api("GET", "/api/issues?limit=200").catch(() => ({ issues: [] })),
  ]);
  state.projects = projRes.projects || [];
  state.issues = issRes.issues || [];
  renderKanban();
}

async function loadSwarmsAndArtifacts() {
  const [swRes, artRes] = await Promise.all([
    api("GET", "/api/swarms").catch(() => ({ swarms: [] })),
    api("GET", "/api/artifacts?limit=50").catch(() => ({ artifacts: [] })),
  ]);
  state.swarms = swRes.swarms || [];
  state.artifacts = artRes.artifacts || [];
  renderSwarmsAndArtifacts();
}

async function loadInbox() {
  const res = await api("GET", "/api/notifications?limit=40").catch(() => ({ items: [], unreadCount: 0 }));
  state.notifications = res.items || [];
  state.unreadCount = Number(res.unreadCount || 0);
  renderInbox();
}

async function loadInteractions() {
  const res = await api("GET", "/api/interactions").catch(() => ({ interactions: [] }));
  state.interactions = res.interactions || [];
  renderApprovalsStrip();
  if (state.activeNav === "overview") renderOverview();
}

async function refreshAll() {
  await Promise.all([
    loadOverviewAndBriefs(),
    loadAgentsAndChannels(),
    loadKanban(),
    loadSwarmsAndArtifacts(),
    loadInbox(),
    loadInteractions(),
  ]);
}

async function enterConsole(token) {
  state.token = token;
  sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
  const info = await api("GET", "/api/info");
  $("sidebar-host").textContent = (info.hostName || "SapBot") + " · " + (info.mode || "local");
  $("auth-view").classList.add("hidden");
  $("console-view").classList.remove("hidden");
  showAuthError("");
  await refreshAll();
  void connectWebSocket();
}

function switchNav(navId) {
  state.activeNav = navId;
  const titles = {
    overview: "Overview & Daily Brief",
    chat: "Agent Chat",
    channels: "Channels",
    kanban: "Kanban Board",
    swarms: "Swarms & Canvas",
    inbox: "Notifications",
  };
  $("page-title").textContent = titles[navId] || "SapBot";
  for (const btn of document.querySelectorAll("[data-nav]")) {
    btn.classList.toggle("active", btn.getAttribute("data-nav") === navId);
  }
  for (const id of Object.keys(titles)) {
    $("panel-" + id).classList.toggle("hidden", id !== navId);
  }
}

function wireEvents() {
  setTheme(localStorage.getItem(STORAGE_THEME_KEY) === "light" ? "light" : "dark");

  for (const btn of document.querySelectorAll("[data-auth-tab]")) {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-auth-tab");
      for (const b of document.querySelectorAll("[data-auth-tab]")) {
        b.classList.toggle("active", b === btn);
      }
      $("login-form").classList.toggle("hidden", target !== "login");
      $("setup-form").classList.toggle("hidden", target !== "setup");
      $("token-form").classList.toggle("hidden", target !== "token");
      showAuthError("");
    });
  }

  $("login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    showAuthError("");
    try {
      const res = await api("POST", "/api/auth/login", {
        username: $("login-username").value.trim(),
        password: $("login-password").value,
        deviceName: "Web Console (" + navigator.platform + ")",
      });
      if (res.pendingApproval) {
        showAuthError("Device pending owner approval. Approve this device from Desktop or CLI and retry.");
        return;
      }
      await enterConsole(res.token);
    } catch (err) {
      showAuthError(err.message);
    }
  });

  $("setup-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    showAuthError("");
    try {
      const pairingToken = $("setup-pairing").value.trim();
      const res = await api("POST", "/api/auth/setup", {
        username: $("setup-username").value.trim(),
        password: $("setup-password").value,
        deviceName: "Web Console Owner",
        ...(pairingToken ? { pairingToken } : {}),
      });
      await enterConsole(res.token);
    } catch (err) {
      showAuthError(err.message);
    }
  });

  $("token-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    showAuthError("");
    const tok = $("token-input").value.trim();
    if (!tok) return;
    try {
      await enterConsole(tok);
    } catch (err) {
      disconnectSession(err.message);
    }
  });

  for (const btn of document.querySelectorAll("[data-nav]")) {
    btn.addEventListener("click", () => switchNav(btn.getAttribute("data-nav")));
  }

  $("admin-pin-input").addEventListener("input", (ev) => {
    state.adminPin = ev.target.value.trim();
  });

  $("theme-toggle-btn").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    setTheme(next);
  });

  $("logout-btn").addEventListener("click", async () => {
    try { await api("POST", "/api/auth/logout", {}); } catch {}
    disconnectSession("");
  });

  $("refresh-btn").addEventListener("click", () => void refreshAll().then(() => showToast("Refreshed.")));

  $("estop-btn").addEventListener("click", async () => {
    try {
      if (state.estopEngaged) {
        await api("DELETE", "/api/estop");
        state.confirmEstop = false;
        showToast("Emergency Stop released.");
      } else if (!state.confirmEstop) {
        state.confirmEstop = true;
        updateEstopBanner();
        setTimeout(() => {
          state.confirmEstop = false;
          updateEstopBanner();
        }, 5000);
        return;
      } else {
        await api("POST", "/api/estop", { reason: "Triggered from Web Console", abortActiveRuns: true });
        state.confirmEstop = false;
        showToast("Emergency Stop engaged.");
      }
      await loadOverviewAndBriefs();
    } catch (err) {
      showToast(err.message);
    }
  });
}

async function boot() {
  wireEvents();
  try {
    const desc = await fetch("/api/descriptor").then((r) => r.json());
    state.descriptor = desc;
    $("host-meta").textContent =
      (desc.hostName || "SapBot Host") +
      " · v" +
      (desc.version || "0.8.0") +
      " · " +
      (desc.mode || "local").toUpperCase();
    if (desc.authConfigured === false) {
      const setupBtn = document.querySelector('[data-auth-tab="setup"]');
      if (setupBtn) setupBtn.click();
    }
  } catch {
    $("host-meta").textContent = "SapBot Host";
  }

  if (state.token) {
    try {
      await enterConsole(state.token);
    } catch {
      disconnectSession("");
    }
  }
}

void boot();
`;

/**
 * Serves the self-contained SapBot Hosted Web Dashboard directly from `@sapbot/server`
 * on `GET /` and `GET /dashboard` (with strict CSP & no unauthenticated API exposure).
 */
export function handlePublicWebDashboardRoutes(ctx: PreAuthRouteContext): boolean {
  if (ctx.method !== "GET" && ctx.method !== "HEAD") return false;
  if (!isWebDashboardEnabled()) return false;

  if (ctx.pathname === "/" || ctx.pathname === "/dashboard" || ctx.pathname === "/dashboard/") {
    writeDashboardAsset(ctx, "text/html; charset=utf-8", ctx.method === "HEAD" ? "" : WEB_DASHBOARD_HTML);
    return true;
  }

  if (ctx.pathname === "/dashboard/app.css") {
    writeDashboardAsset(ctx, "text/css; charset=utf-8", ctx.method === "HEAD" ? "" : WEB_DASHBOARD_CSS);
    return true;
  }

  if (ctx.pathname === "/dashboard/app.js") {
    writeDashboardAsset(
      ctx,
      "application/javascript; charset=utf-8",
      ctx.method === "HEAD" ? "" : WEB_DASHBOARD_JS,
    );
    return true;
  }

  return false;
}
