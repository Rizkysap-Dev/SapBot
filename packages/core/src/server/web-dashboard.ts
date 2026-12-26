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
          <label class="remember-row">
            <input id="login-remember" type="checkbox" checked />
            <span>Remember session in this browser</span>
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
            <span id="setup-pairing-label">Pairing Token (optional on localhost)</span>
            <input id="setup-pairing" type="password" autocomplete="off" placeholder="Paste pairing token for VPS setup" />
            <span id="setup-pairing-hint" class="muted tiny hidden">On your VPS, run: sapbot-server --print-pairing</span>
          </label>
          <label class="remember-row">
            <input id="setup-remember" type="checkbox" checked />
            <span>Remember session in this browser</span>
          </label>
          <button type="submit" class="btn btn-primary">Create Owner Account</button>
        </form>

        <form id="token-form" class="auth-form hidden">
          <label class="field">
            <span>Host / Session Bearer Token</span>
            <input id="token-input" type="password" autocomplete="off" required placeholder="Paste Bearer token" />
          </label>
          <label class="remember-row">
            <input id="token-remember" type="checkbox" checked />
            <span>Remember session in this browser</span>
          </label>
          <button type="submit" class="btn btn-primary">Connect with Token</button>
        </form>

        <div id="auth-error" class="alert alert-danger hidden" role="alert"></div>
      </div>
    </div>

    <div id="console-view" class="console-layout hidden">
      <div id="sidebar-backdrop" class="sidebar-backdrop hidden" aria-hidden="true"></div>
      <aside id="console-sidebar" class="sidebar" aria-label="Primary sidebar">
        <div class="sidebar-head">
          <div class="brand-row min-w-0">
            <span class="brand-dot" aria-hidden="true"></span>
            <div class="min-w-0">
              <div class="brand-title">SapBot</div>
              <div id="sidebar-host" class="muted tiny truncate">Host</div>
            </div>
          </div>
          <div class="row-gap">
            <span id="ws-badge" class="pill pill-muted">WS</span>
            <button type="button" id="sidebar-close-btn" class="btn btn-secondary btn-sm mobile-only" aria-label="Close navigation">Close</button>
          </div>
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
          <button type="button" class="nav-item" data-nav="security">
            <span>Security &amp; Setup</span>
            <span id="nav-pin-badge" class="badge hidden">!</span>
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
          <div class="row-gap min-w-0">
            <button type="button" id="menu-toggle-btn" class="btn btn-secondary btn-sm mobile-only" aria-label="Open navigation">Menu</button>
            <h2 id="page-title" class="truncate">Overview &amp; Daily Brief</h2>
          </div>
          <div class="topbar-actions">
            <span id="estop-pill" class="pill pill-ok">ESTOP Clear</span>
            <button type="button" id="estop-btn" class="btn btn-danger btn-sm">Engage ESTOP</button>
            <button type="button" id="refresh-btn" class="btn btn-secondary btn-sm">Refresh</button>
          </div>
        </header>

        <div id="pin-setup-banner" class="alert alert-warn hidden" role="status">
          <span>Admin PIN is not configured yet on this host. Set an Admin PIN to enable ESTOP, approvals, and Daily Brief edits.</span>
          <button type="button" id="pin-setup-banner-btn" class="btn btn-primary btn-sm">Set Admin PIN</button>
        </div>
        <div id="toast-bar" class="toast hidden" role="status"></div>
        <div id="approvals-strip" class="approvals-strip hidden"></div>

        <section id="panel-overview" class="panel"></section>
        <section id="panel-chat" class="panel hidden"></section>
        <section id="panel-channels" class="panel hidden"></section>
        <section id="panel-kanban" class="panel hidden"></section>
        <section id="panel-swarms" class="panel hidden"></section>
        <section id="panel-inbox" class="panel hidden"></section>
        <section id="panel-security" class="panel hidden"></section>
      </main>
    </div>

    <div id="pin-modal-backdrop" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="pin-modal-title">
      <form id="pin-modal-form" class="card modal-card">
        <h3 id="pin-modal-title">Admin PIN Required</h3>
        <p id="pin-modal-desc" class="muted tiny">Enter your Remote Admin PIN to authorize this protected action.</p>
        <label class="field">
          <span>Admin PIN</span>
          <input id="pin-modal-input" type="password" autocomplete="off" required placeholder="Enter Admin PIN" />
        </label>
        <div class="row-gap">
          <button type="submit" class="btn btn-primary btn-sm">Unlock &amp; Continue</button>
          <button type="button" id="pin-modal-cancel" class="btn btn-secondary btn-sm">Cancel</button>
        </div>
      </form>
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
.row-gap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.stack-sm { display: flex; flex-direction: column; gap: 8px; }
.mobile-only { display: none; }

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
.field-inline { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text); cursor: pointer; }
.field input, .field textarea, .field select, .input {
  width: 100%; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--border);
  background: var(--bg); color: var(--text); font: inherit; outline: none;
}
.field input:focus, .field textarea:focus, .field select:focus, .input:focus { border-color: var(--accent); }
.field.compact input { padding: 6px 9px; font-size: 12px; }
.input-sm { padding: 6px 9px; font-size: 12px; width: auto; min-width: 140px; }

.btn { border: 1px solid var(--border); background: var(--elevated); color: var(--text); padding: 9px 14px; border-radius: 10px; font: inherit; font-weight: 600; cursor: pointer; transition: opacity 0.15s, border-color 0.15s; white-space: nowrap; }
.btn:hover:not(:disabled) { opacity: 0.92; border-color: var(--accent); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
.btn-secondary { background: var(--elevated); color: var(--text); }
.btn-danger { background: rgba(239,68,68,0.14); border-color: rgba(239,68,68,0.4); color: #fca5a5; }
html[data-theme="light"] .btn-danger { color: #b91c1c; }
.btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 8px; }
.btn-xs { padding: 3px 8px; font-size: 11px; border-radius: 7px; }

.alert { padding: 10px 12px; border-radius: 10px; font-size: 12.5px; border: 1px solid var(--border); }
.alert-danger { background: rgba(239,68,68,0.12); border-color: rgba(239,68,68,0.45); color: #fca5a5; }
html[data-theme="light"] .alert-danger { color: #b91c1c; }

.console-layout { display: grid; grid-template-columns: 248px minmax(0, 1fr); height: 100vh; overflow: hidden; position: relative; }
.sidebar-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.55); z-index: 40; }
.sidebar { background: var(--surface); border-right: 1px solid var(--border); display: flex; flex-direction: column; padding: 16px; gap: 16px; overflow-y: auto; z-index: 50; }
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
.approvals-strip { margin: 10px 20px 0; padding: 12px 14px; border-radius: 12px; background: rgba(245,158,11,0.1); border: 1px solid rgba(245,158,11,0.35); display: flex; flex-direction: column; gap: 10px; }
.approval-card { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 10px; background: var(--surface); border: 1px solid var(--border); font-size: 12.5px; }
.approval-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }

.panel { flex: 1; overflow-y: auto; padding: 20px; display: flex; flex-direction: column; gap: 16px; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; }
.card h3 { margin: 0 0 10px; font-size: 14px; }
.kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
.kpi-value { font-family: var(--mono); font-size: 22px; font-weight: 700; margin-top: 6px; }
.kpi-sub { font-size: 11px; color: var(--muted); margin-top: 4px; }
.row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.pre-wrap { white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--sans); line-height: 1.55; margin: 0; font-size: 13px; }
.code-pre { white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--mono); background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 12px; font-size: 12px; max-height: 360px; overflow-y: auto; margin: 0; }

.md-body { display: flex; flex-direction: column; gap: 8px; line-height: 1.58; font-size: 13.5px; overflow-wrap: anywhere; }
.md-body h1, .md-body h2, .md-body h3, .md-body h4 { margin: 6px 0 2px; line-height: 1.3; }
.md-body h1 { font-size: 17px; }
.md-body h2 { font-size: 15px; }
.md-body h3 { font-size: 14px; }
.md-body p { margin: 0; }
.md-body ul, .md-body ol { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; }
.md-body blockquote { margin: 0; padding: 6px 12px; border-left: 3px solid var(--accent); background: rgba(59,130,246,0.08); border-radius: 0 8px 8px 0; }
.md-body hr { border: 0; border-top: 1px solid var(--border); margin: 4px 0; }
.md-body code.md-inline { font-family: var(--mono); font-size: 12px; padding: 1px 5px; border-radius: 6px; background: rgba(127,127,127,0.18); }
.md-body a { color: #60a5fa; text-decoration: underline; word-break: break-all; }
.msg.user .md-body a { color: #dbeafe; }
.md-code-wrap { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; background: var(--bg); }
.md-code-head { display: flex; align-items: center; justify-content: space-between; padding: 5px 10px; background: var(--elevated); border-bottom: 1px solid var(--border); font-size: 11px; color: var(--muted); }
.md-code-body { margin: 0; padding: 10px 12px; overflow-x: auto; font-family: var(--mono); font-size: 12px; line-height: 1.45; white-space: pre; }
.md-table-wrap { overflow-x: auto; }
.md-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.md-table th, .md-table td { border: 1px solid var(--border); padding: 6px 9px; text-align: left; }
.md-table th { background: var(--elevated); font-weight: 600; }

.a2ui-card { border: 1px solid var(--accent); background: var(--surface); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 10px; color: var(--text); }
.a2ui-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 8px; }
.a2ui-stat { background: var(--elevated); border: 1px solid var(--border); border-radius: 9px; padding: 8px; }

.split-grid { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 14px; min-height: 460px; }
.list-col { display: flex; flex-direction: column; gap: 6px; max-height: 74vh; overflow-y: auto; }
.list-btn { width: 100%; text-align: left; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; color: var(--text); cursor: pointer; }
.list-btn.active { border-color: var(--accent); background: var(--elevated); }
.chat-shell { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; height: 74vh; }
.chat-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 10px 12px; border-bottom: 1px solid var(--border); background: var(--elevated); }
.chat-messages { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.msg { max-width: 88%; padding: 10px 13px; border-radius: 14px; border: 1px solid var(--border); background: var(--elevated); overflow-wrap: anywhere; }
.msg.user { align-self: flex-end; background: var(--accent); border-color: var(--accent); color: #fff; }
.msg-meta { font-size: 11px; opacity: 0.78; margin-bottom: 5px; }
.msg-attachments { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.att-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 999px; font-size: 11.5px; background: rgba(127,127,127,0.16); border: 1px solid var(--border); color: inherit; cursor: pointer; }
.composer-wrap { border-top: 1px solid var(--border); background: var(--surface); display: flex; flex-direction: column; gap: 6px; padding: 10px; }
.chat-composer { display: flex; gap: 8px; align-items: center; }
.staged-strip { display: flex; flex-wrap: wrap; gap: 6px; }

.brief-config-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); }

.kanban-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
.kanban-col { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.issue-card { background: var(--elevated); border: 1px solid var(--border); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; }

@media (max-width: 820px) {
  .mobile-only { display: inline-flex; }
  .console-layout { grid-template-columns: 1fr; }
  .sidebar {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: min(290px, 84vw);
    transform: translateX(-105%);
    transition: transform 0.18s ease;
    box-shadow: 12px 0 32px rgba(0, 0, 0, 0.45);
  }
  .sidebar.drawer-open { transform: translateX(0); }
  .panel { padding: 14px; }
  .topbar { padding: 10px 14px; }
  .split-grid { grid-template-columns: 1fr; }
  .list-col { max-height: 180px; }
  .chat-shell { height: 64vh; }
}
.remember-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--muted); cursor: pointer; }
.alert-warn {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  margin: 12px 20px 0; padding: 10px 14px; border-radius: 10px;
  border: 1px solid rgba(255, 152, 41, 0.45); background: rgba(255, 152, 41, 0.12);
  color: #ffd399; font-size: 12px;
}
.modal-backdrop {
  position: fixed; inset: 0; z-index: 80;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.62); padding: 16px;
}
.modal-card { width: 100%; max-width: 400px; display: flex; flex-direction: column; gap: 12px; }
`;

export const WEB_DASHBOARD_JS = `const STORAGE_TOKEN_KEY = "sapbot.web.token";
const STORAGE_THEME_KEY = "sapbot.web.theme";

const state = {
  token: localStorage.getItem(STORAGE_TOKEN_KEY) || sessionStorage.getItem(STORAGE_TOKEN_KEY) || "",
  adminPin: "",
  hostInfo: null,
  adminPinConfigured: true,
  bridgePaused: false,
  devices: [],
  providers: [],
  descriptor: null,
  activeNav: "overview",
  drawerOpen: false,
  ws: null,
  wsReconnectTimer: null,
  estopEngaged: false,
  confirmEstop: false,
  overview: null,
  briefs: [],
  briefConfig: null,
  selectedBriefId: null,
  briefConfigOpen: false,
  confirmDeleteBriefId: null,
  agents: [],
  selectedAgentId: null,
  threads: [],
  selectedThreadId: null,
  confirmDeleteThreadId: null,
  messages: [],
  streamingByThread: {},
  stagedAttachments: [],
  sendingChat: false,
  channels: [],
  selectedChannelId: null,
  channelMessages: [],
  projects: [],
  selectedProjectId: "all",
  issues: [],
  confirmDeleteIssueId: null,
  swarms: [],
  artifacts: [],
  expandedArtifactIds: {},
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

function setDrawerOpen(open) {
  state.drawerOpen = Boolean(open);
  const sidebar = $("console-sidebar");
  const backdrop = $("sidebar-backdrop");
  if (sidebar) sidebar.classList.toggle("drawer-open", state.drawerOpen);
  if (backdrop) backdrop.classList.toggle("hidden", !state.drawerOpen);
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
  const elNode = $("auth-error");
  if (!elNode) return;
  if (!msg) {
    elNode.classList.add("hidden");
    elNode.textContent = "";
    return;
  }
  elNode.textContent = msg;
  elNode.classList.remove("hidden");
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "className") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "checked") node.checked = Boolean(v);
    else if (k === "disabled") node.disabled = Boolean(v);
    else if (k === "value") node.value = v === undefined || v === null ? "" : String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function isSafeHref(url) {
  const raw = String(url || "").trim();
  return /^https?:\\/\\//i.test(raw) || /^mailto:/i.test(raw);
}

function appendInlineMarkdown(parent, text) {
  const src = String(text || "");
  const tokenRe = /\\*\\*([^*]+)\\*\\*|\`([^\`]+)\`|\\[([^\\]]+)\\]\\(([^)\\s]+)\\)|\\*([^*]+)\\*/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(src)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(src.slice(lastIndex, match.index)));
    }
    if (match[1] !== undefined) {
      parent.appendChild(el("strong", { text: match[1] }));
    } else if (match[2] !== undefined) {
      parent.appendChild(el("code", { className: "md-inline", text: match[2] }));
    } else if (match[3] !== undefined && match[4] !== undefined) {
      if (isSafeHref(match[4])) {
        parent.appendChild(
          el("a", { href: match[4], target: "_blank", rel: "noopener noreferrer", text: match[3] }),
        );
      } else {
        parent.appendChild(document.createTextNode(match[0]));
      }
    } else if (match[5] !== undefined) {
      parent.appendChild(el("em", { text: match[5] }));
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < src.length) {
    parent.appendChild(document.createTextNode(src.slice(lastIndex)));
  }
}

function renderA2UiCard(rawJson, onUiAction) {
  let spec = null;
  try {
    spec = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return null;

  const card = el("div", { className: "a2ui-card" });
  const title = typeof spec.title === "string" ? spec.title : "Interactive Card";
  card.appendChild(el("strong", { text: title }));
  if (typeof spec.summary === "string" && spec.summary.trim()) {
    card.appendChild(el("div", { className: "muted tiny", text: spec.summary }));
  }

  const metrics = Array.isArray(spec.metrics) ? spec.metrics : Array.isArray(spec.stats) ? spec.stats : [];
  if (metrics.length > 0) {
    const grid = el("div", { className: "a2ui-stats" });
    for (const item of metrics.slice(0, 8)) {
      if (!item || typeof item !== "object") continue;
      grid.appendChild(
        el("div", { className: "a2ui-stat" }, [
          el("div", { className: "tiny muted", text: String(item.label || item.name || "Metric") }),
          el("div", { className: "mono", text: String(item.value ?? "") }),
        ]),
      );
    }
    card.appendChild(grid);
  }

  const fieldValues = {};
  const fields = Array.isArray(spec.fields) ? spec.fields : [];
  for (const field of fields.slice(0, 12)) {
    if (!field || typeof field !== "object") continue;
    const key = String(field.name || field.id || field.label || "field");
    fieldValues[key] = field.defaultValue ?? "";
    const inputEl =
      Array.isArray(field.options) && field.options.length > 0
        ? el(
            "select",
            {
              className: "input",
              onChange: (ev) => {
                fieldValues[key] = ev.target.value;
              },
            },
            field.options.map((opt) => {
              const val = typeof opt === "object" && opt !== null ? String(opt.value ?? opt.label ?? "") : String(opt);
              const lbl = typeof opt === "object" && opt !== null ? String(opt.label ?? opt.value ?? "") : String(opt);
              return el("option", { value: val, text: lbl });
            }),
          )
        : el("input", {
            type: field.type === "number" ? "number" : "text",
            className: "input",
            value: String(fieldValues[key]),
            placeholder: String(field.placeholder || ""),
            onInput: (ev) => {
              fieldValues[key] = ev.target.value;
            },
          });
    card.appendChild(el("label", { className: "field" }, [el("span", { text: String(field.label || key) }), inputEl]));
  }

  const actions = Array.isArray(spec.actions) ? spec.actions : [];
  if (actions.length > 0) {
    const row = el("div", { className: "row-gap" });
    for (const act of actions.slice(0, 6)) {
      if (!act || typeof act !== "object") continue;
      const label = String(act.label || act.id || "Submit");
      const actionId = String(act.id || label);
      row.appendChild(
        el("button", {
          type: "button",
          className: "btn btn-sm " + (act.variant === "danger" ? "btn-danger" : act.variant === "secondary" ? "btn-secondary" : "btn-primary"),
          text: label,
          onClick: () => {
            const payload = { actionId, label, values: { ...fieldValues } };
            if (typeof onUiAction === "function") {
              void onUiAction(payload);
            } else if (navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
              showToast("Copied action payload.");
            }
          },
        }),
      );
    }
    card.appendChild(row);
  }
  return card;
}

function renderRichContent(markdown, onUiAction) {
  const root = el("div", { className: "md-body" });
  const lines = String(markdown || "").replace(/\\r\\n/g, "\\n").split("\\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code blocks & a2ui blocks
    const fenceMatch = /^\`\`\`([a-zA-Z0-9_-]*)/.exec(line.trim());
    if (fenceMatch) {
      const lang = (fenceMatch[1] || "").toLowerCase();
      const buf = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("\`\`\`")) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const codeText = buf.join("\\n");
      if (lang === "a2ui") {
        const card = renderA2UiCard(codeText, onUiAction);
        if (card) {
          root.appendChild(card);
          continue;
        }
      }
      root.appendChild(
        el("div", { className: "md-code-wrap" }, [
          el("div", { className: "md-code-head" }, [
            el("span", { className: "mono", text: lang || "code" }),
            el("button", {
              type: "button",
              className: "btn btn-secondary btn-xs",
              text: "Copy",
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(codeText);
                  showToast("Code copied.");
                } catch {
                  showToast("Clipboard unavailable.");
                }
              },
            }),
          ]),
          el("pre", { className: "md-code-body", text: codeText }),
        ]),
      );
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\\*{3,}|_{3,})$/.test(line.trim())) {
      root.appendChild(el("hr"));
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length);
      const h = el("h" + level);
      appendInlineMarkdown(h, headingMatch[2]);
      root.appendChild(h);
      i += 1;
      continue;
    }

    // Markdown table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\\s*\\|?[\\s:-]+\\|[\\s|:-]+$/.test(lines[i + 1])
    ) {
      const parseCells = (row) =>
        row
          .trim()
          .replace(/^\\|/, "")
          .replace(/\\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseCells(line);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        bodyRows.push(parseCells(lines[i]));
        i += 1;
      }
      const table = el("table", { className: "md-table" });
      const thead = el("thead");
      const headTr = el("tr");
      for (const cell of headers) {
        const th = el("th");
        appendInlineMarkdown(th, cell);
        headTr.appendChild(th);
      }
      thead.appendChild(headTr);
      table.appendChild(thead);
      const tbody = el("tbody");
      for (const r of bodyRows) {
        const tr = el("tr");
        for (let c = 0; c < headers.length; c += 1) {
          const td = el("td");
          appendInlineMarkdown(td, r[c] || "");
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      root.appendChild(el("div", { className: "md-table-wrap" }, [table]));
      continue;
    }

    // Blockquote
    if (/^>\\s?/.test(line.trim())) {
      const qLines = [];
      while (i < lines.length && /^>\\s?/.test(lines[i].trim())) {
        qLines.push(lines[i].trim().replace(/^>\\s?/, ""));
        i += 1;
      }
      const bq = el("blockquote");
      appendInlineMarkdown(bq, qLines.join(" "));
      root.appendChild(bq);
      continue;
    }

    // Unordered list
    if (/^\\s*[-*+]\\s+/.test(line)) {
      const ul = el("ul");
      while (i < lines.length && /^\\s*[-*+]\\s+/.test(lines[i])) {
        const li = el("li");
        appendInlineMarkdown(li, lines[i].replace(/^\\s*[-*+]\\s+/, ""));
        ul.appendChild(li);
        i += 1;
      }
      root.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\\s*\\d+\\.\\s+/.test(line)) {
      const ol = el("ol");
      while (i < lines.length && /^\\s*\\d+\\.\\s+/.test(lines[i])) {
        const li = el("li");
        appendInlineMarkdown(li, lines[i].replace(/^\\s*\\d+\\.\\s+/, ""));
        ol.appendChild(li);
        i += 1;
      }
      root.appendChild(ol);
      continue;
    }

    // Paragraph
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("\`\`\`") &&
      !/^(#{1,4})\\s+/.test(lines[i].trim()) &&
      !/^\\s*[-*+]\\s+/.test(lines[i]) &&
      !/^\\s*\\d+\\.\\s+/.test(lines[i]) &&
      !/^>\\s?/.test(lines[i].trim())
    ) {
      pLines.push(lines[i]);
      i += 1;
    }
    const p = el("p");
    appendInlineMarkdown(p, pLines.join("\\n"));
    root.appendChild(p);
  }
  return root;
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
    const errMsg = data.error || "Request failed (" + res.status + ")";
    if (res.status === 403 && /admin pin/i.test(errMsg)) {
      if (/not configured/i.test(errMsg)) {
        state.adminPinConfigured = false;
        updatePinSetupBanner();
        switchNav("security");
      } else {
        openPinPromptModal(errMsg);
      }
    }
    throw new Error(errMsg);
  }
  return data;
}

async function downloadMediaFile(filePath, fileName) {
  try {
    const headers = {};
    if (state.token) headers.Authorization = "Bearer " + state.token;
    const res = await fetch("/api/media?download=1&path=" + encodeURIComponent(filePath), { headers });
    if (!res.ok) throw new Error("Failed to download attachment (" + res.status + ")");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName || "attachment";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    showToast(err.message);
  }
}

function disconnectSession(reason) {
  state.token = "";
  localStorage.removeItem(STORAGE_TOKEN_KEY);
  sessionStorage.removeItem(STORAGE_TOKEN_KEY);
  setDrawerOpen(false);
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
  if (event.type === "message.delta" && event.threadId) {
    const tid = event.threadId;
    const mid = event.messageId || "streaming";
    if (!state.streamingByThread[tid]) state.streamingByThread[tid] = {};
    state.streamingByThread[tid][mid] = (state.streamingByThread[tid][mid] || "") + (event.delta || "");
    if (tid === state.selectedThreadId && state.activeNav === "chat") {
      renderChatMessagesOnly();
    }
  } else if (event.type === "message.completed" || event.type === "message.created") {
    if (event.threadId && state.streamingByThread[event.threadId]) {
      delete state.streamingByThread[event.threadId];
    }
    if (event.threadId && event.threadId === state.selectedThreadId) {
      void loadThreadMessages(state.selectedThreadId, true);
    }
  } else if (event.type === "notification.created") {
    void loadInbox();
  } else if (event.type === "brief.created") {
    void loadOverviewAndBriefs();
  } else if (event.type === "interaction.requested" || event.type === "interaction.resolved") {
    void loadInteractions();
  } else if (event.type === "channel.message.created" && event.channelId === state.selectedChannelId) {
    void loadChannelMessages(state.selectedChannelId, true);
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

async function resolveInteraction(interactionId, payload, toastLabel) {
  try {
    await api("POST", "/api/interactions/resolve", {
      interactionId,
      ...payload,
    });
    showToast(toastLabel || (payload.approved === false ? "Request denied." : "Request approved."));
    await loadInteractions();
  } catch (err) {
    showToast(err.message);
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
    const summary = req.actionSummary || req.summary || req.description || req.title || req.toolName || req.kind;
    const card = el("div", { className: "approval-card" }, [
      el("div", { className: "approval-row" }, [
        el("div", {}, [
          el("strong", { text: "Action Required (" + req.kind + "): " }),
          el("span", { text: summary }),
        ]),
      ]),
    ]);

    if (req.kind === "request_api_key") {
      const secretInput = el("input", {
        type: "password",
        className: "input",
        placeholder: "Enter " + (req.keyName || "API key / secret") + "...",
      });
      card.appendChild(
        el("div", { className: "row-gap" }, [
          secretInput,
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: "Save & Approve",
            onClick: () => {
              const secretValue = secretInput.value.trim();
              if (!secretValue) {
                showToast("Enter a secret value first.");
                return;
              }
              void resolveInteraction(req.id, { approved: true, secretValue }, "Secret submitted.");
            },
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Deny",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Secret request denied."),
          }),
        ]),
      );
    } else if (req.kind === "ask_user") {
      const answers = {};
      const qBox = el("div", { className: "stack-sm" });
      for (const q of req.questions || []) {
        const qKey = q.id || q.question || "answer";
        const qInput =
          Array.isArray(q.options) && q.options.length > 0
            ? el(
                "select",
                {
                  className: "input",
                  onChange: (ev) => {
                    answers[qKey] = ev.target.value;
                  },
                },
                q.options.map((opt, idx) => {
                  const val = typeof opt === "object" && opt !== null ? String(opt.value ?? opt.label ?? "") : String(opt);
                  const lbl = typeof opt === "object" && opt !== null ? String(opt.label ?? opt.value ?? "") : String(opt);
                  if (idx === 0) answers[qKey] = val;
                  return el("option", { value: val, text: lbl });
                }),
              )
            : el("input", {
                type: "text",
                className: "input",
                placeholder: "Type your answer...",
                onInput: (ev) => {
                  answers[qKey] = ev.target.value;
                },
              });
        qBox.appendChild(el("label", { className: "field" }, [el("span", { text: q.question || q.header || qKey }), qInput]));
      }
      card.appendChild(qBox);
      card.appendChild(
        el("div", { className: "row-gap" }, [
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: "Submit Answers",
            onClick: () => void resolveInteraction(req.id, { approved: true, answers }, "Answers submitted."),
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Cancel",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Question cancelled."),
          }),
        ]),
      );
    } else if (req.kind === "ask_ui") {
      const answers = {};
      const fBox = el("div", { className: "stack-sm" });
      for (const f of req.fields || []) {
        const fKey = f.name || f.id || f.label || "value";
        answers[fKey] = f.defaultValue ?? "";
        const fInput = el("input", {
          type: f.type === "password" ? "password" : "text",
          className: "input",
          value: String(answers[fKey]),
          placeholder: f.placeholder || "",
          onInput: (ev) => {
            answers[fKey] = ev.target.value;
          },
        });
        fBox.appendChild(el("label", { className: "field" }, [el("span", { text: f.label || fKey }), fInput]));
      }
      card.appendChild(fBox);
      card.appendChild(
        el("div", { className: "row-gap" }, [
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: req.submitLabel || "Submit",
            onClick: () => void resolveInteraction(req.id, { approved: true, answers }, "Form submitted."),
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Cancel",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Form cancelled."),
          }),
        ]),
      );
    } else if (req.kind === "connect_service") {
      let secretVal = "";
      const cBox = el("div", { className: "stack-sm" });
      if (req.authorizeUrl && isSafeHref(req.authorizeUrl)) {
        cBox.appendChild(
          el("a", {
            href: req.authorizeUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            className: "btn btn-secondary btn-sm",
            text: "Open Authorization Link",
          }),
        );
      }
      cBox.appendChild(
        el("input", {
          type: "password",
          className: "input",
          placeholder: req.secretLabel || "Optional access token / API key",
          onInput: (ev) => {
            secretVal = ev.target.value;
          },
        }),
      );
      card.appendChild(cBox);
      card.appendChild(
        el("div", { className: "row-gap" }, [
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: req.confirmLabel || "Connect Service",
            onClick: () =>
              void resolveInteraction(
                req.id,
                { approved: true, ...(secretVal.trim() ? { secretValue: secretVal.trim() } : {}) },
                "Service connection submitted.",
              ),
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: req.cancelLabel || "Cancel",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Connection cancelled."),
          }),
        ]),
      );
    } else {
      const actions = [
        el("button", {
          type: "button",
          className: "btn btn-primary btn-sm",
          text: req.confirmLabel || "Approve",
          onClick: () => void resolveInteraction(req.id, { approved: true }, "Approved."),
        }),
      ];
      if (req.kind === "permission" && req.allowAlways !== false) {
        actions.push(
          el("button", {
            type: "button",
            className: "btn btn-secondary btn-sm",
            text: "Always Allow",
            onClick: () => void resolveInteraction(req.id, { approved: true, alwaysAllow: true }, "Approved (Always Allow)."),
          }),
        );
      }
      actions.push(
        el("button", {
          type: "button",
          className: "btn btn-danger btn-sm",
          text: req.cancelLabel || "Deny",
          onClick: () => void resolveInteraction(req.id, { approved: false }, "Denied."),
        }),
      );
      card.appendChild(el("div", { className: "row-gap" }, actions));
    }

    strip.appendChild(card);
  }
}

function renderOverview() {
  const panel = $("panel-overview");
  panel.textContent = "";
  const ov = state.overview;
  const ovAgents = Array.isArray(ov?.agents) ? ov.agents : state.agents;
  const runningCount = ovAgents.filter((a) => a.status === "running").length;
  const pendingCount = state.interactions.filter((i) => i.status === "pending").length;
  const openIssues = state.issues.filter((i) => i.status !== "done").length;

  const selectedBrief =
    state.briefs.find((b) => b.id === state.selectedBriefId) || state.briefs[0] || null;
  if (selectedBrief && state.selectedBriefId !== selectedBrief.id) {
    state.selectedBriefId = selectedBrief.id;
  }

  const spend30d = Number(ov?.budget?.spentUsd ?? selectedBrief?.stats?.spend30dUsd ?? 0);
  const spend24h = selectedBrief ? Number(selectedBrief.stats?.spend24hUsd || 0) : null;

  panel.appendChild(
    el("div", { className: "kpi-grid" }, [
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "Agents (Running / Total)" }),
        el("div", { className: "kpi-value", text: runningCount + " / " + ovAgents.length }),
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
        el("div", { className: "kpi-label", text: "Monthly Budget Spend" }),
        el("div", { className: "kpi-value", text: "$" + spend30d.toFixed(2) }),
        spend24h !== null
          ? el("div", { className: "kpi-sub", text: "Last 24h: $" + spend24h.toFixed(2) })
          : null,
      ]),
    ]),
  );

  const briefControls = [
    el("button", {
      type: "button",
      className: "btn btn-secondary btn-sm",
      text: state.briefConfigOpen ? "Hide Schedule" : "Schedule Settings",
      onClick: () => {
        state.briefConfigOpen = !state.briefConfigOpen;
        renderOverview();
      },
    }),
    el("button", {
      type: "button",
      className: "btn btn-primary btn-sm",
      text: "Generate Brief Now",
      onClick: async () => {
        try {
          const res = await api("POST", "/api/briefs/generate", { kind: "manual", deliver: true });
          if (res.brief?.id) state.selectedBriefId = res.brief.id;
          showToast("Daily Brief generated.");
          await loadOverviewAndBriefs();
        } catch (err) {
          showToast(err.message);
        }
      },
    }),
  ];

  const briefCard = el("div", { className: "card stack-sm" }, [
    el("div", { className: "row-between" }, [
      el("h3", { text: selectedBrief ? selectedBrief.title : "Chief-of-Staff Daily Brief" }),
      el("div", { className: "row-gap" }, briefControls),
    ]),
  ]);

  if (state.briefConfigOpen && state.briefConfig) {
    const cfg = state.briefConfig;
    const enabledChk = el("input", { type: "checkbox", checked: Boolean(cfg.enabled) });
    const eveningChk = el("input", { type: "checkbox", checked: Boolean(cfg.eveningEnabled) });
    const inboxChk = el("input", { type: "checkbox", checked: cfg.deliverToInbox !== false });
    const morningHour = el("input", { type: "number", min: 0, max: 23, className: "input", value: cfg.hour ?? 8 });
    const morningMin = el("input", { type: "number", min: 0, max: 59, className: "input", value: cfg.minute ?? 0 });
    const eveningHour = el("input", { type: "number", min: 0, max: 23, className: "input", value: cfg.eveningHour ?? 18 });
    const eveningMin = el("input", { type: "number", min: 0, max: 59, className: "input", value: cfg.eveningMinute ?? 0 });
    const tzInput = el("input", { type: "text", className: "input", value: cfg.timezone || "local", placeholder: "Asia/Jakarta or local" });
    const langSel = el("select", { className: "input" }, [
      el("option", { value: "en", text: "English (en)" }),
      el("option", { value: "id", text: "Indonesian (id)" }),
    ]);
    langSel.value = cfg.language === "id" ? "id" : "en";

    const configForm = el(
      "form",
      {
        className: "stack-sm",
        onSubmit: async (ev) => {
          ev.preventDefault();
          try {
            const res = await api("PUT", "/api/briefs/config", {
              enabled: enabledChk.checked,
              hour: Number(morningHour.value) || 0,
              minute: Number(morningMin.value) || 0,
              eveningEnabled: eveningChk.checked,
              eveningHour: Number(eveningHour.value) || 0,
              eveningMinute: Number(eveningMin.value) || 0,
              timezone: tzInput.value.trim() || "local",
              language: langSel.value,
              deliverToInbox: inboxChk.checked,
            });
            state.briefConfig = res.config || state.briefConfig;
            showToast("Daily Brief schedule saved.");
            renderOverview();
          } catch (err) {
            showToast(err.message);
          }
        },
      },
      [
        el("div", { className: "brief-config-grid" }, [
          el("label", { className: "field-inline" }, [enabledChk, el("span", { text: "Enable Morning Brief" })]),
          el("label", { className: "field-inline" }, [eveningChk, el("span", { text: "Enable Evening Recap" })]),
          el("label", { className: "field-inline" }, [inboxChk, el("span", { text: "Deliver to Inbox" })]),
          el("label", { className: "field" }, [el("span", { text: "Morning Hour (0-23)" }), morningHour]),
          el("label", { className: "field" }, [el("span", { text: "Morning Minute (0-59)" }), morningMin]),
          el("label", { className: "field" }, [el("span", { text: "Evening Hour (0-23)" }), eveningHour]),
          el("label", { className: "field" }, [el("span", { text: "Evening Minute (0-59)" }), eveningMin]),
          el("label", { className: "field" }, [el("span", { text: "Timezone (IANA / local)" }), tzInput]),
          el("label", { className: "field" }, [el("span", { text: "Brief Language" }), langSel]),
        ]),
        el("div", { className: "row-gap" }, [
          el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Save Schedule" }),
        ]),
      ],
    );
    briefCard.appendChild(configForm);
  }

  if (state.briefs.length > 0) {
    const historySel = el(
      "select",
      {
        className: "input input-sm",
        onChange: (ev) => {
          state.selectedBriefId = ev.target.value;
          state.confirmDeleteBriefId = null;
          renderOverview();
        },
      },
      state.briefs.map((b) => {
        const opt = el("option", {
          value: b.id,
          text: new Date(b.createdAt).toLocaleString() + " · " + b.kind + " · " + b.title,
        });
        if (selectedBrief && b.id === selectedBrief.id) opt.selected = true;
        return opt;
      }),
    );

    const isConfirming = selectedBrief && state.confirmDeleteBriefId === selectedBrief.id;
    briefCard.appendChild(
      el("div", { className: "row-between" }, [
        historySel,
        selectedBrief
          ? el("button", {
              type: "button",
              className: "btn btn-danger btn-sm",
              text: isConfirming ? "Confirm Delete Brief" : "Delete Brief",
              onClick: async () => {
                if (!isConfirming) {
                  state.confirmDeleteBriefId = selectedBrief.id;
                  renderOverview();
                  return;
                }
                try {
                  await api("DELETE", "/api/briefs/" + encodeURIComponent(selectedBrief.id));
                  state.confirmDeleteBriefId = null;
                  state.selectedBriefId = null;
                  showToast("Brief deleted.");
                  await loadOverviewAndBriefs();
                } catch (err) {
                  showToast(err.message);
                }
              },
            })
          : null,
      ]),
    );
  }

  if (selectedBrief) {
    briefCard.appendChild(el("div", { className: "muted tiny", text: new Date(selectedBrief.createdAt).toLocaleString() }));
    briefCard.appendChild(renderRichContent(selectedBrief.markdown));
  } else {
    briefCard.appendChild(
      el("p", {
        className: "muted",
        text: "No Daily Brief generated yet. Click Generate Brief Now for an instant executive snapshot.",
      }),
    );
  }
  panel.appendChild(briefCard);
}

function buildMessageAttachmentsNode(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;
  const wrap = el("div", { className: "msg-attachments" });
  for (const att of attachments) {
    const name = att.fileName || att.name || "attachment";
    const filePath = att.filePath || att.path || "";
    wrap.appendChild(
      el("button", {
        type: "button",
        className: "att-chip",
        text: "File: " + name,
        onClick: () => {
          if (filePath) void downloadMediaFile(filePath, name);
        },
      }),
    );
  }
  return wrap;
}

async function sendChatText(content, attachmentPaths = []) {
  if (!state.selectedAgentId) return;
  const trimmed = String(content || "").trim();
  if (!trimmed && attachmentPaths.length === 0) return;
  state.sendingChat = true;
  renderChatToolbarStatus();
  try {
    const res = await api("POST", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/messages", {
      threadId: state.selectedThreadId || undefined,
      content: trimmed || "Attached files.",
      ...(attachmentPaths.length > 0 ? { attachmentPaths } : {}),
    });
    const resolvedThreadId = res.thread?.id || res.userMessage?.threadId || state.selectedThreadId;
    const isNewThread = resolvedThreadId && resolvedThreadId !== state.selectedThreadId;
    if (resolvedThreadId) {
      state.selectedThreadId = resolvedThreadId;
    }
    if (isNewThread) {
      const tRes = await api("GET", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/threads").catch(() => ({
        threads: state.threads,
      }));
      state.threads = tRes.threads || [];
      renderChat();
    }
    if (state.selectedThreadId) {
      await loadThreadMessages(state.selectedThreadId, true);
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    state.sendingChat = false;
    renderChatToolbarStatus();
  }
}

function renderChatToolbarStatus() {
  const pill = $("chat-stream-pill");
  const stopBtn = $("chat-stop-btn");
  const activeDrafts = state.selectedThreadId ? state.streamingByThread[state.selectedThreadId] : null;
  const isStreaming = Boolean(state.sendingChat || (activeDrafts && Object.keys(activeDrafts).length > 0));
  if (pill) {
    pill.textContent = isStreaming ? "Streaming..." : "Ready";
    pill.className = "pill " + (isStreaming ? "pill-warn" : "pill-muted");
  }
  if (stopBtn) {
    stopBtn.classList.toggle("hidden", !isStreaming);
  }
}

function renderChatMessagesOnly() {
  const msgBox = $("chat-messages-box");
  if (!msgBox) {
    renderChat();
    return;
  }
  const nearBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 120;
  msgBox.textContent = "";

  if (!state.selectedAgentId) {
    msgBox.appendChild(el("div", { className: "muted", text: "Select an agent to start chatting." }));
    renderChatToolbarStatus();
    return;
  }

  if (state.messages.length === 0) {
    msgBox.appendChild(el("div", { className: "muted", text: "No messages in this thread yet. Send a prompt below." }));
  }

  const handleUiAction = async (payload) => {
    await sendChatText("UI Action (" + payload.actionId + "): " + JSON.stringify(payload.values));
  };

  for (const msg of state.messages) {
    const bubble = el("div", { className: "msg" + (msg.role === "user" ? " user" : "") }, [
      el("div", { className: "msg-meta", text: msg.role + " · " + new Date(msg.createdAt).toLocaleTimeString() }),
      renderRichContent(msg.content || "", handleUiAction),
    ]);
    const attNode = buildMessageAttachmentsNode(msg.attachments);
    if (attNode) bubble.appendChild(attNode);
    msgBox.appendChild(bubble);
  }

  const threadDrafts = state.selectedThreadId ? state.streamingByThread[state.selectedThreadId] || {} : {};
  for (const draft of Object.values(threadDrafts)) {
    if (!draft) continue;
    msgBox.appendChild(
      el("div", { className: "msg" }, [
        el("div", { className: "msg-meta", text: "assistant · streaming..." }),
        renderRichContent(draft, handleUiAction),
      ]),
    );
  }

  renderChatToolbarStatus();
  if (nearBottom) {
    msgBox.scrollTop = msgBox.scrollHeight;
  }
}

function renderStagedAttachmentsStrip() {
  const strip = $("chat-staged-strip");
  if (!strip) return;
  strip.textContent = "";
  strip.classList.toggle("hidden", state.stagedAttachments.length === 0);
  for (const att of state.stagedAttachments) {
    strip.appendChild(
      el("button", {
        type: "button",
        className: "att-chip",
        text: att.fileName + " ×",
        onClick: () => {
          state.stagedAttachments = state.stagedAttachments.filter((item) => item.filePath !== att.filePath);
          renderStagedAttachmentsStrip();
        },
      }),
    );
  }
}

function renderChat() {
  const panel = $("panel-chat");
  const prevInput = $("chat-composer-input");
  const preservedDraft = prevInput ? prevInput.value : "";
  const hadFocus = prevInput && document.activeElement === prevInput;

  panel.textContent = "";
  const left = el("div", { className: "list-col" });
  if (state.agents.length === 0) {
    left.appendChild(el("div", { className: "card muted", text: "No agents configured yet." }));
  }
  for (const ag of state.agents) {
    left.appendChild(
      el(
        "button",
        {
          type: "button",
          className: "list-btn" + (ag.id === state.selectedAgentId ? " active" : ""),
          onClick: () => void selectAgent(ag.id),
        },
        [
          el("div", { text: ag.name }),
          el("div", { className: "muted tiny", text: ag.model + " · " + ag.status }),
        ],
      ),
    );
  }

  // Thread toolbar
  const threadSel = el(
    "select",
    {
      className: "input input-sm",
      disabled: !state.selectedAgentId || state.threads.length === 0,
      onChange: (ev) => {
        state.selectedThreadId = ev.target.value || null;
        state.confirmDeleteThreadId = null;
        void loadThreadMessages(state.selectedThreadId, true);
      },
    },
    state.threads.length > 0
      ? state.threads.map((th) => {
          const opt = el("option", { value: th.id, text: th.title || "Untitled Thread" });
          if (th.id === state.selectedThreadId) opt.selected = true;
          return opt;
        })
      : [el("option", { value: "", text: "New Thread (auto)" })],
  );

  const confirmingDel = state.selectedThreadId && state.confirmDeleteThreadId === state.selectedThreadId;
  const toolbar = el("div", { className: "chat-toolbar" }, [
    el("div", { className: "row-gap" }, [
      threadSel,
      el("button", {
        type: "button",
        className: "btn btn-secondary btn-sm",
        text: "+ New Thread",
        disabled: !state.selectedAgentId,
        onClick: async () => {
          if (!state.selectedAgentId) return;
          try {
            const res = await api("POST", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/threads", {
              title: "Web Thread " + new Date().toLocaleTimeString(),
            });
            if (res.thread) {
              state.threads = [res.thread, ...state.threads];
              state.selectedThreadId = res.thread.id;
              state.messages = [];
              state.confirmDeleteThreadId = null;
              renderChat();
            }
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
      state.selectedThreadId
        ? el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: confirmingDel ? "Confirm Delete" : "Delete Thread",
            onClick: async () => {
              if (!confirmingDel) {
                state.confirmDeleteThreadId = state.selectedThreadId;
                renderChat();
                return;
              }
              try {
                await api("DELETE", "/api/threads/" + encodeURIComponent(state.selectedThreadId));
                state.confirmDeleteThreadId = null;
                showToast("Thread deleted.");
                await selectAgent(state.selectedAgentId);
              } catch (err) {
                showToast(err.message);
              }
            },
          })
        : null,
    ]),
    el("div", { className: "row-gap" }, [
      el("span", { id: "chat-stream-pill", className: "pill pill-muted", text: "Ready" }),
      el("button", {
        id: "chat-stop-btn",
        type: "button",
        className: "btn btn-danger btn-sm hidden",
        text: "Stop",
        onClick: async () => {
          if (!state.selectedAgentId) return;
          try {
            await api("POST", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/abort", {});
            if (state.selectedThreadId) delete state.streamingByThread[state.selectedThreadId];
            state.sendingChat = false;
            showToast("Aborted agent run.");
            renderChatMessagesOnly();
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    ]),
  ]);

  const msgBox = el("div", { id: "chat-messages-box", className: "chat-messages" });

  const fileInput = el("input", {
    type: "file",
    className: "hidden",
    onChange: async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = "";
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) {
        showToast("File too large (max 8 MB).");
        return;
      }
      try {
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const str = String(reader.result || "");
            const idx = str.indexOf(",");
            resolve(idx >= 0 ? str.slice(idx + 1) : str);
          };
          reader.onerror = () => reject(new Error("Failed to read file."));
          reader.readAsDataURL(file);
        });
        const res = await api("POST", "/api/attachments/stage", {
          fileName: file.name,
          content: base64,
          isText: false,
        });
        if (res.attachment?.filePath) {
          state.stagedAttachments.push({
            fileName: res.attachment.fileName || file.name,
            filePath: res.attachment.filePath,
          });
          renderStagedAttachmentsStrip();
          showToast("Attached " + file.name);
        }
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  const input = el("input", {
    id: "chat-composer-input",
    type: "text",
    className: "input",
    value: preservedDraft,
    placeholder: state.selectedAgentId ? "Send a message to this agent..." : "Select an agent first",
  });

  const sendForm = el(
    "form",
    {
      className: "chat-composer",
      onSubmit: async (ev) => {
        ev.preventDefault();
        const content = input.value.trim();
        const paths = state.stagedAttachments.map((a) => a.filePath);
        if ((!content && paths.length === 0) || !state.selectedAgentId) return;
        input.value = "";
        state.stagedAttachments = [];
        renderStagedAttachmentsStrip();
        await sendChatText(content, paths);
      },
    },
    [
      fileInput,
      el("button", {
        type: "button",
        className: "btn btn-secondary btn-sm",
        text: "Attach",
        disabled: !state.selectedAgentId,
        onClick: () => fileInput.click(),
      }),
      input,
      el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Send" }),
    ],
  );

  const composerWrap = el("div", { className: "composer-wrap" }, [
    el("div", { id: "chat-staged-strip", className: "staged-strip hidden" }),
    sendForm,
  ]);

  const right = el("div", { className: "chat-shell" }, [toolbar, msgBox, composerWrap]);
  panel.appendChild(el("div", { className: "split-grid" }, [left, right]));
  renderStagedAttachmentsStrip();
  renderChatMessagesOnly();
  if (hadFocus) input.focus();
}

function renderChannelMessagesOnly() {
  const msgBox = $("channel-messages-box");
  if (!msgBox) {
    renderChannels();
    return;
  }
  const nearBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 120;
  msgBox.textContent = "";

  const handleUiAction = async (payload) => {
    if (!state.selectedChannelId) return;
    try {
      await api("POST", "/api/channels/" + encodeURIComponent(state.selectedChannelId) + "/messages", {
        content: "UI Action (" + payload.actionId + "): " + JSON.stringify(payload.values),
      });
      await loadChannelMessages(state.selectedChannelId, true);
    } catch (err) {
      showToast(err.message);
    }
  };

  if (state.channelMessages.length === 0) {
    msgBox.appendChild(el("div", { className: "muted", text: "No messages in this channel yet." }));
  }
  for (const msg of state.channelMessages) {
    const bubble = el("div", { className: "msg" + (msg.senderType === "user" ? " user" : "") }, [
      el("div", { className: "msg-meta", text: msg.senderName + " · " + new Date(msg.createdAt).toLocaleTimeString() }),
      renderRichContent(msg.content || "", handleUiAction),
    ]);
    const attNode = buildMessageAttachmentsNode(msg.attachments);
    if (attNode) bubble.appendChild(attNode);
    msgBox.appendChild(bubble);
  }
  if (nearBottom) {
    msgBox.scrollTop = msgBox.scrollHeight;
  }
}

function renderChannels() {
  const panel = $("panel-channels");
  const prevInput = $("channel-composer-input");
  const preservedDraft = prevInput ? prevInput.value : "";
  const hadFocus = prevInput && document.activeElement === prevInput;

  panel.textContent = "";
  const left = el("div", { className: "list-col" });
  if (state.channels.length === 0) {
    left.appendChild(el("div", { className: "card muted", text: "No collaboration channels yet." }));
  }
  for (const ch of state.channels) {
    left.appendChild(
      el(
        "button",
        {
          type: "button",
          className: "list-btn" + (ch.id === state.selectedChannelId ? " active" : ""),
          onClick: () => void selectChannel(ch.id),
        },
        [
          el("div", { text: "#" + ch.name }),
          el("div", { className: "muted tiny", text: ch.topic || ch.status }),
        ],
      ),
    );
  }

  const msgBox = el("div", { id: "channel-messages-box", className: "chat-messages" });

  const input = el("input", {
    id: "channel-composer-input",
    type: "text",
    className: "input",
    value: preservedDraft,
    placeholder: state.selectedChannelId ? "Message #channel (use @AgentName)..." : "Select a channel first",
  });
  const sendForm = el(
    "form",
    {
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
          await loadChannelMessages(state.selectedChannelId, true);
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [
      input,
      el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Send" }),
    ],
  );

  const right = el("div", { className: "chat-shell" }, [msgBox, el("div", { className: "composer-wrap" }, [sendForm])]);
  panel.appendChild(el("div", { className: "split-grid" }, [left, right]));
  renderChannelMessagesOnly();
  if (hadFocus) input.focus();
}

function renderKanban() {
  const panel = $("panel-kanban");
  panel.textContent = "";

  const projFilter = el(
    "select",
    {
      className: "input input-sm",
      onChange: (ev) => {
        state.selectedProjectId = ev.target.value;
        renderKanban();
      },
    },
    [
      el("option", { value: "all", text: "All Projects (" + state.issues.length + ")" }),
      ...state.projects.map((p) => el("option", { value: p.id, text: p.name })),
    ],
  );
  projFilter.value = state.selectedProjectId;

  const titleInput = el("input", { type: "text", className: "input", placeholder: "New issue title..." });
  const prioritySel = el("select", { className: "input input-sm" }, [
    el("option", { value: "low", text: "Low" }),
    el("option", { value: "medium", text: "Medium" }),
    el("option", { value: "high", text: "High" }),
    el("option", { value: "urgent", text: "Urgent" }),
  ]);
  prioritySel.value = "medium";

  const createBar = el(
    "form",
    {
      className: "card row-gap",
      onSubmit: async (ev) => {
        ev.preventDefault();
        const title = titleInput.value.trim();
        if (!title) return;
        titleInput.value = "";
        try {
          const targetProjectId =
            state.selectedProjectId !== "all" ? state.selectedProjectId : state.projects[0]?.id || null;
          await api("POST", "/api/issues", {
            projectId: targetProjectId,
            title,
            status: "backlog",
            priority: prioritySel.value,
          });
          showToast("Issue created.");
          await loadKanban();
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [
      projFilter,
      titleInput,
      prioritySel,
      el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Add Issue" }),
    ],
  );
  panel.appendChild(createBar);

  const visibleIssues =
    state.selectedProjectId === "all"
      ? state.issues
      : state.issues.filter((i) => i.projectId === state.selectedProjectId);

  const columns = ["backlog", "in_progress", "review", "blocked", "done"];
  const grid = el("div", { className: "kanban-grid" });
  for (const status of columns) {
    const colIssues = visibleIssues.filter((i) => i.status === status);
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
      const confirmingDel = state.confirmDeleteIssueId === issue.id;
      col.appendChild(
        el("div", { className: "issue-card" }, [
          el("div", { text: issue.title }),
          el("div", { className: "row-between" }, [
            el("span", { className: "muted tiny", text: "Priority: " + issue.priority }),
            el("button", {
              type: "button",
              className: "btn btn-danger btn-xs",
              text: confirmingDel ? "Confirm" : "Delete",
              onClick: async () => {
                if (!confirmingDel) {
                  state.confirmDeleteIssueId = issue.id;
                  renderKanban();
                  return;
                }
                try {
                  await api("DELETE", "/api/issues/" + encodeURIComponent(issue.id));
                  state.confirmDeleteIssueId = null;
                  showToast("Issue deleted.");
                  await loadKanban();
                } catch (err) {
                  showToast(err.message);
                }
              },
            }),
          ]),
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

  const swarmCard = el("div", { className: "card stack-sm" }, [
    el("h3", { text: "Swarm Sessions (" + state.swarms.length + ")" }),
  ]);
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

  const artCard = el("div", { className: "card stack-sm" }, [
    el("h3", { text: "Canvas Artifacts (" + state.artifacts.length + ")" }),
  ]);
  if (state.artifacts.length === 0) {
    artCard.appendChild(el("p", { className: "muted", text: "No Canvas artifacts created yet." }));
  } else {
    for (const art of state.artifacts.slice(0, 15)) {
      const fullContent = art.content || "";
      const isExpanded = Boolean(state.expandedArtifactIds[art.id]);
      const isLong = fullContent.length > 1000;
      const preview = isExpanded ? fullContent : fullContent.slice(0, 1000) + (isLong ? "\\n..." : "");
      artCard.appendChild(
        el("div", { className: "issue-card" }, [
          el("div", { className: "row-between" }, [
            el("strong", { text: art.title }),
            el("div", { className: "row-gap" }, [
              el("span", { className: "pill pill-muted", text: art.kind + " · v" + (art.version || 1) }),
              el("button", {
                type: "button",
                className: "btn btn-secondary btn-xs",
                text: "Copy",
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(fullContent);
                    showToast("Artifact copied.");
                  } catch {
                    showToast("Clipboard unavailable.");
                  }
                },
              }),
              isLong
                ? el("button", {
                    type: "button",
                    className: "btn btn-secondary btn-xs",
                    text: isExpanded ? "Collapse" : "Expand",
                    onClick: () => {
                      state.expandedArtifactIds[art.id] = !isExpanded;
                      renderSwarmsAndArtifacts();
                    },
                  })
                : null,
            ]),
          ]),
          art.kind === "markdown" || art.kind === "document"
            ? renderRichContent(preview)
            : el("pre", { className: "code-pre", text: preview }),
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
      el("div", { className: "card stack-sm" }, [
        el("div", { className: "row-between" }, [
          el("strong", { text: n.title }),
          el("span", { className: "pill " + (n.readAt ? "pill-muted" : "pill-warn"), text: n.readAt ? "Read" : n.severity }),
        ]),
        renderRichContent(n.body),
        el("div", { className: "muted tiny", text: new Date(n.createdAt).toLocaleString() }),
      ]),
    );
  }
}

async function selectAgent(agentId) {
  state.selectedAgentId = agentId;
  state.confirmDeleteThreadId = null;
  try {
    const res = await api("GET", "/api/agents/" + encodeURIComponent(agentId) + "/threads");
    state.threads = res.threads || [];
    state.selectedThreadId = state.threads[0]?.id || null;
    if (state.selectedThreadId) {
      const mRes = await api("GET", "/api/threads/" + encodeURIComponent(state.selectedThreadId) + "/messages");
      state.messages = mRes.messages || [];
    } else {
      state.messages = [];
    }
    renderChat();
  } catch (err) {
    showToast(err.message);
  }
}

async function loadThreadMessages(threadId, incremental = false) {
  if (!threadId) return;
  try {
    const res = await api("GET", "/api/threads/" + encodeURIComponent(threadId) + "/messages");
    state.messages = res.messages || [];
    if (incremental && $("chat-messages-box")) {
      renderChatMessagesOnly();
    } else {
      renderChat();
    }
  } catch {}
}

async function selectChannel(channelId) {
  state.selectedChannelId = channelId;
  await loadChannelMessages(channelId, false);
}

async function loadChannelMessages(channelId, incremental = false) {
  if (!channelId) return;
  try {
    const res = await api("GET", "/api/channels/" + encodeURIComponent(channelId) + "/messages");
    state.channelMessages = res.messages || [];
    if (incremental && $("channel-messages-box")) {
      renderChannelMessagesOnly();
    } else {
      renderChannels();
    }
  } catch {}
}

async function loadOverviewAndBriefs() {
  const [ovRes, briefRes, estopRes] = await Promise.all([
    api("GET", "/api/command-center/overview").catch(() => null),
    api("GET", "/api/briefs?limit=20").catch(() => ({ briefs: [], config: null })),
    api("GET", "/api/estop").catch(() => ({ engaged: false })),
  ]);
  const overview = ovRes && ovRes.overview ? ovRes.overview : ovRes;
  state.overview = overview;
  state.briefs = briefRes.briefs || [];
  if (briefRes.config) state.briefConfig = briefRes.config;
  state.estopEngaged = Boolean(estopRes.engaged ?? overview?.estop?.engaged);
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
  } else if (!$("chat-messages-box")) {
    renderChat();
  }
  if (!state.selectedChannelId && state.channels[0]) {
    await selectChannel(state.channels[0].id);
  } else if (!$("channel-messages-box")) {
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

function updatePinSetupBanner() {
  const banner = $("pin-setup-banner");
  const badge = $("nav-pin-badge");
  const show = state.adminPinConfigured === false;
  if (banner) banner.classList.toggle("hidden", !show);
  if (badge) badge.classList.toggle("hidden", !show);
}

function openPinPromptModal(descText) {
  const backdrop = $("pin-modal-backdrop");
  const desc = $("pin-modal-desc");
  const input = $("pin-modal-input");
  if (!backdrop || !input) return;
  if (desc && descText) desc.textContent = descText;
  input.value = state.adminPin || "";
  backdrop.classList.remove("hidden");
  setTimeout(() => input.focus(), 20);
}

function closePinPromptModal() {
  const backdrop = $("pin-modal-backdrop");
  if (backdrop) backdrop.classList.add("hidden");
}

async function loadSecurityPanel() {
  try {
    const [infoRes, devRes, provRes] = await Promise.all([
      api("GET", "/api/info"),
      api("GET", "/api/auth/devices").catch(() => ({ devices: [] })),
      api("GET", "/api/providers").catch(() => ({ providers: [] })),
    ]);
    state.hostInfo = infoRes;
    state.adminPinConfigured = infoRes.adminPinConfigured !== false;
    state.bridgePaused = Boolean(infoRes.paused);
    state.devices = Array.isArray(devRes.devices) ? devRes.devices : [];
    state.providers = Array.isArray(provRes.providers) ? provRes.providers : [];
    updatePinSetupBanner();
  } catch {
    // Ignore partial security fetch failures
  }
  renderSecurityPanel();
}

function renderSecurityPanel() {
  const panel = $("panel-security");
  if (!panel) return;
  panel.textContent = "";

  const grid = el("div", { className: "stack" });

  // 1. Admin PIN setup & update card
  const pinCard = el("div", { className: "card stack-sm" });
  pinCard.appendChild(
    el("div", { className: "row-between" }, [
      el("strong", { text: "Remote Admin PIN" }),
      el("span", {
        className: "pill " + (state.adminPinConfigured ? "pill-ok" : "pill-warn"),
        text: state.adminPinConfigured ? "Configured" : "Not Configured",
      }),
    ]),
  );
  pinCard.appendChild(
    el("div", {
      className: "muted tiny",
      text: "Required on remote VPS hosts for ESTOP, privileged approvals, Daily Brief edits, provider keys, and device management.",
    }),
  );

  let newPinVal = "";
  let confirmPinVal = "";
  let ownerPwVal = "";
  let currentPinVal = state.adminPin || "";

  const pinForm = el("form", {
    className: "stack-sm",
    onSubmit: async (ev) => {
      ev.preventDefault();
      const pin = newPinVal.trim();
      if (pin.length < 4 || pin.length > 32) {
        showToast("Admin PIN must be 4 to 32 characters.");
        return;
      }
      if (pin !== confirmPinVal.trim()) {
        showToast("Admin PIN confirmation does not match.");
        return;
      }
      try {
        if (currentPinVal.trim()) {
          state.adminPin = currentPinVal.trim();
          const sideInput = $("admin-pin-input");
          if (sideInput) sideInput.value = state.adminPin;
        }
        await api("POST", "/api/admin/pin", {
          pin,
          ...(ownerPwVal.trim() ? { ownerPassword: ownerPwVal.trim() } : {}),
        });
        state.adminPin = pin;
        state.adminPinConfigured = true;
        const sideInput = $("admin-pin-input");
        if (sideInput) sideInput.value = pin;
        updatePinSetupBanner();
        showToast("Remote Admin PIN saved and unlocked for this session.");
        await loadSecurityPanel();
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  if (state.adminPinConfigured) {
    pinForm.appendChild(
      el("label", { className: "field" }, [
        el("span", { text: "Current Admin PIN" }),
        el("input", {
          type: "password",
          className: "input",
          value: currentPinVal,
          placeholder: "Current Admin PIN",
          onInput: (ev) => { currentPinVal = ev.target.value; },
        }),
      ]),
    );
  } else {
    pinForm.appendChild(
      el("label", { className: "field" }, [
        el("span", { text: "Owner Password (required when signed in with Owner account)" }),
        el("input", {
          type: "password",
          className: "input",
          placeholder: "Enter Owner password (leave blank if using master token)",
          onInput: (ev) => { ownerPwVal = ev.target.value; },
        }),
      ]),
    );
  }

  pinForm.appendChild(
    el("label", { className: "field" }, [
      el("span", { text: state.adminPinConfigured ? "New Admin PIN (4–32 chars)" : "Set Admin PIN (4–32 chars)" }),
      el("input", {
        type: "password",
        className: "input",
        required: true,
        placeholder: "••••••",
        onInput: (ev) => { newPinVal = ev.target.value; },
      }),
    ]),
  );
  pinForm.appendChild(
    el("label", { className: "field" }, [
      el("span", { text: "Confirm Admin PIN" }),
      el("input", {
        type: "password",
        className: "input",
        required: true,
        placeholder: "••••••",
        onInput: (ev) => { confirmPinVal = ev.target.value; },
      }),
    ]),
  );
  pinForm.appendChild(
    el("div", { className: "row-gap" }, [
      el("button", {
        type: "submit",
        className: "btn btn-primary btn-sm",
        text: state.adminPinConfigured ? "Update Admin PIN" : "Set Admin PIN",
      }),
    ]),
  );
  pinCard.appendChild(pinForm);
  grid.appendChild(pinCard);

  // 2. Remote Bridge Pause / Resume card
  const bridgeCard = el("div", { className: "card row-between" }, [
    el("div", {}, [
      el("strong", { text: "Remote Bridge Access" }),
      el("div", {
        className: "muted tiny",
        text: state.bridgePaused
          ? "Bridge is currently PAUSED. Remote clients are blocked until resumed."
          : "Bridge is active and accepting authenticated clients.",
      }),
    ]),
    el("button", {
      type: "button",
      className: state.bridgePaused ? "btn btn-primary btn-sm" : "btn btn-danger btn-sm",
      text: state.bridgePaused ? "Resume Bridge" : "Pause Bridge",
      onClick: async () => {
        try {
          await api("POST", "/api/bridge/pause", { paused: !state.bridgePaused });
          showToast(state.bridgePaused ? "Remote Bridge resumed." : "Remote Bridge paused.");
          await loadSecurityPanel();
        } catch (err) {
          showToast(err.message);
        }
      },
    }),
  ]);
  grid.appendChild(bridgeCard);

  // 3. Quick Provider API Key card
  const provCard = el("div", { className: "card stack-sm" });
  provCard.appendChild(el("strong", { text: "Quick AI Provider API Key" }));
  provCard.appendChild(
    el("div", {
      className: "muted tiny",
      text: "Save an encrypted provider API key directly to this host (requires Admin PIN on remote VPS).",
    }),
  );
  let selectedProv = "anthropic";
  let provKeyVal = "";
  const provOptions = [
    ["anthropic", "Anthropic (Claude)"],
    ["openai", "OpenAI"],
    ["gemini", "Google Gemini"],
    ["openrouter", "OpenRouter"],
    ["xai", "xAI (Grok)"],
    ["deepseek", "DeepSeek"],
    ["groq", "Groq"],
  ];
  const provSelect = el(
    "select",
    {
      className: "input",
      onChange: (ev) => { selectedProv = ev.target.value; },
    },
    provOptions.map(([id, label]) => el("option", { value: id, text: label })),
  );
  const provForm = el(
    "form",
    {
      className: "stack-sm",
      onSubmit: async (ev) => {
        ev.preventDefault();
        if (!provKeyVal.trim()) return;
        try {
          await api("POST", "/api/providers/credentials", {
            providerId: selectedProv,
            apiKey: provKeyVal.trim(),
          });
          provKeyVal = "";
          showToast("Saved encrypted API key for " + selectedProv + ".");
          await loadSecurityPanel();
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [
      el("label", { className: "field" }, [el("span", { text: "Provider" }), provSelect]),
      el("label", { className: "field" }, [
        el("span", { text: "API Key" }),
        el("input", {
          type: "password",
          className: "input",
          required: true,
          placeholder: "sk-...",
          onInput: (ev) => { provKeyVal = ev.target.value; },
        }),
      ]),
      el("div", { className: "row-gap" }, [
        el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Save API Key" }),
      ]),
    ],
  );
  provCard.appendChild(provForm);
  grid.appendChild(provCard);

  // 4. Connected Devices card
  const devCard = el("div", { className: "card stack-sm" });
  devCard.appendChild(el("strong", { text: "Connected Devices (" + state.devices.length + ")" }));
  if (state.devices.length === 0) {
    devCard.appendChild(el("div", { className: "muted tiny", text: "No registered device sessions yet." }));
  } else {
    for (const dev of state.devices) {
      const actions = [];
      if (dev.status === "pending") {
        actions.push(
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: "Approve",
            onClick: async () => {
              try {
                await api("POST", "/api/auth/devices/" + encodeURIComponent(dev.id) + "/approve", {});
                showToast("Approved " + dev.deviceName);
                await loadSecurityPanel();
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
        );
      }
      if (dev.status !== "revoked" && !dev.current) {
        actions.push(
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Revoke",
            onClick: async () => {
              try {
                await api("POST", "/api/auth/devices/" + encodeURIComponent(dev.id) + "/revoke", {});
                showToast("Revoked " + dev.deviceName);
                await loadSecurityPanel();
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
        );
      }
      devCard.appendChild(
        el("div", { className: "row-between" }, [
          el("div", {}, [
            el("div", { text: dev.deviceName + (dev.current ? " (This Browser)" : "") }),
            el("div", { className: "muted tiny mono", text: dev.status + " · " + (dev.platform || "web") }),
          ]),
          el("div", { className: "row-gap" }, actions),
        ]),
      );
    }
  }
  grid.appendChild(devCard);
  panel.appendChild(grid);
}

async function refreshAll() {
  await Promise.all([
    loadOverviewAndBriefs(),
    loadAgentsAndChannels(),
    loadKanban(),
    loadSwarmsAndArtifacts(),
    loadInbox(),
    loadInteractions(),
    loadSecurityPanel(),
  ]);
}

async function enterConsole(token, remember = true) {
  state.token = token;
  if (remember) {
    localStorage.setItem(STORAGE_TOKEN_KEY, token);
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
  } else {
    sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
    localStorage.removeItem(STORAGE_TOKEN_KEY);
  }
  const info = await api("GET", "/api/info");
  state.hostInfo = info;
  state.adminPinConfigured = info.adminPinConfigured !== false;
  state.bridgePaused = Boolean(info.paused);
  updatePinSetupBanner();
  $("sidebar-host").textContent = (info.hostName || info.name || "SapBot") + " · " + (info.mode || "local");
  $("auth-view").classList.add("hidden");
  $("console-view").classList.remove("hidden");
  showAuthError("");
  await refreshAll();
  void connectWebSocket();
}

function switchNav(navId) {
  state.activeNav = navId;
  setDrawerOpen(false);
  const titles = {
    overview: "Overview & Daily Brief",
    chat: "Agent Chat",
    channels: "Channels",
    kanban: "Kanban Board",
    swarms: "Swarms & Canvas",
    inbox: "Notifications",
    security: "Security & Setup",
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

  const menuBtn = $("menu-toggle-btn");
  if (menuBtn) menuBtn.addEventListener("click", () => setDrawerOpen(!state.drawerOpen));
  const closeBtn = $("sidebar-close-btn");
  if (closeBtn) closeBtn.addEventListener("click", () => setDrawerOpen(false));
  const backdrop = $("sidebar-backdrop");
  if (backdrop) backdrop.addEventListener("click", () => setDrawerOpen(false));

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
        showAuthError("Device pending owner approval. Approve this device from an already signed-in SapBot Desktop, Mobile, or Web Console session and retry.");
        return;
      }
      await enterConsole(res.token, Boolean($("login-remember")?.checked));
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
      await enterConsole(res.token, Boolean($("setup-remember")?.checked));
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
      await enterConsole(tok, Boolean($("token-remember")?.checked));
    } catch (err) {
      disconnectSession(err.message);
    }
  });

  const pinBannerBtn = $("pin-setup-banner-btn");
  if (pinBannerBtn) pinBannerBtn.addEventListener("click", () => switchNav("security"));

  const pinModalCancel = $("pin-modal-cancel");
  if (pinModalCancel) pinModalCancel.addEventListener("click", () => closePinPromptModal());

  const pinModalForm = $("pin-modal-form");
  if (pinModalForm) {
    pinModalForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const pinVal = $("pin-modal-input").value.trim();
      if (!pinVal) return;
      state.adminPin = pinVal;
      const sideInput = $("admin-pin-input");
      if (sideInput) sideInput.value = pinVal;
      closePinPromptModal();
      showToast("Admin PIN unlocked for this session — please click the action again to continue.");
    });
  }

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
      (desc.name || desc.hostName || "SapBot Host") +
      " · v" +
      (desc.version || "0.9.1") +
      " · " +
      (desc.mode || "local").toUpperCase();
    const isRemoteHost =
      desc.mode === "vps" ||
      !["localhost", "127.0.0.1", "::1"].includes(String(window.location.hostname || "").toLowerCase());
    if (isRemoteHost) {
      const lbl = $("setup-pairing-label");
      const inp = $("setup-pairing");
      const hint = $("setup-pairing-hint");
      if (lbl) lbl.textContent = "Bootstrap Pairing Token (required for remote VPS)";
      if (inp) {
        inp.required = true;
        inp.placeholder = "Paste pairing token from sapbot-server --print-pairing";
      }
      if (hint) hint.classList.remove("hidden");
    }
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
