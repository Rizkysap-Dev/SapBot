/**
 * SapBot Hosted Web Console — HTML Shell Template (Option B — Horizon Matte K3 V2).
 *
 * Preserves strict CSP (zero inline `<script>`, zero external CDNs) and keeps
 * every tested element ID & `data-nav` hook intact for backward compatibility.
 */

import { SAPBOT_LOGO_SVG, staticIcon } from "./icons.js";

export const WEB_DASHBOARD_HTML = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>SapBot — Hosted Web Console</title>
  <link rel="stylesheet" href="/dashboard/app.css" />
</head>
<body>
  <div id="app" class="app-shell">
    <!-- Auth & First-Time VPS Setup View (Option B Editorial Calm) -->
    <div id="auth-view" class="auth-wrap">
      <div class="auth-corner-actions">
        <button type="button" id="auth-theme-toggle-btn" class="btn btn-icon btn-secondary" aria-label="Toggle color theme" title="Toggle Dark / Light theme">
          ${staticIcon("sun", 15)}
        </button>
      </div>

      <div class="auth-card">
        <div class="auth-brand">
          ${SAPBOT_LOGO_SVG}
          <div>
            <h1>SapBot Web Console</h1>
          </div>
          <div class="host-meta-pill">
            <span id="host-meta-dot" class="status-dot status-dot-safe" aria-hidden="true"></span>
            <span id="host-meta" class="truncate">Connecting to host...</span>
          </div>
        </div>

        <div class="tab-strip" role="tablist" aria-label="Sign-in method">
          <button type="button" class="tab-btn active" role="tab" aria-selected="true" data-auth-tab="login">Sign In</button>
          <button type="button" class="tab-btn" role="tab" aria-selected="false" data-auth-tab="setup">First-Time Setup</button>
          <button type="button" class="tab-btn" role="tab" aria-selected="false" data-auth-tab="token">Bearer Token</button>
        </div>

        <form id="login-form" class="auth-form">
          <label class="field">
            <span class="eyebrow">Username</span>
            <div class="input-group">
              ${staticIcon("user", 15, "ico input-lead-ico")}
              <input id="login-username" type="text" autocomplete="username" required placeholder="owner" />
            </div>
          </label>
          <label class="field">
            <span class="eyebrow">Password</span>
            <div class="input-group has-trail">
              ${staticIcon("lock", 15, "ico input-lead-ico")}
              <input id="login-password" type="password" autocomplete="current-password" required placeholder="••••••••" />
              <button type="button" class="input-trail-btn" data-toggle-pw="login-password" aria-label="Show password">${staticIcon("eye", 14)}</button>
            </div>
          </label>
          <label class="remember-row">
            <input id="login-remember" type="checkbox" checked />
            <span>Remember session in this browser</span>
          </label>
          <button type="submit" class="btn btn-primary btn-full">
            <span>Sign In</span>
          </button>
          <button type="button" id="passkey-login-btn" class="btn btn-secondary btn-full hidden">
            ${staticIcon("shieldCheck", 15)}
            <span>Sign In with Passkey (Face ID / Touch ID)</span>
          </button>
        </form>

        <form id="setup-form" class="auth-form hidden">
          <label class="field">
            <span class="eyebrow">Owner Username</span>
            <div class="input-group">
              ${staticIcon("user", 15, "ico input-lead-ico")}
              <input id="setup-username" type="text" autocomplete="username" required placeholder="owner" />
            </div>
          </label>
          <label class="field">
            <div class="field-head">
              <span class="eyebrow">Password (min 8 chars)</span>
              <span id="setup-pw-strength-label" class="tiny mono muted"></span>
            </div>
            <div class="input-group has-trail">
              ${staticIcon("lock", 15, "ico input-lead-ico")}
              <input id="setup-password" type="password" autocomplete="new-password" required minlength="8" placeholder="Create strong password" />
              <button type="button" class="input-trail-btn" data-toggle-pw="setup-password" aria-label="Show password">${staticIcon("eye", 14)}</button>
            </div>
            <div id="setup-pw-bars" class="pw-strength-bars" aria-hidden="true">
              <span class="pw-bar"></span>
              <span class="pw-bar"></span>
              <span class="pw-bar"></span>
              <span class="pw-bar"></span>
              <span class="pw-bar"></span>
            </div>
          </label>
          <label class="field">
            <span id="setup-pairing-label" class="eyebrow">Pairing Token (optional on localhost)</span>
            <div class="input-group has-trail">
              ${staticIcon("key", 15, "ico input-lead-ico")}
              <input id="setup-pairing" type="password" autocomplete="off" placeholder="Paste pairing token for VPS setup" />
              <button type="button" class="input-trail-btn" data-toggle-pw="setup-pairing" aria-label="Show pairing token">${staticIcon("eye", 14)}</button>
            </div>
            <div id="setup-pairing-hint" class="row-gap hidden">
              <span class="muted tiny">On your VPS, run:</span>
              <button type="button" id="copy-pairing-cmd-btn" class="cli-hint-chip" title="Copy command">
                <span>sapbot-server --print-pairing</span>
                ${staticIcon("copy", 12)}
              </button>
            </div>
          </label>
          <label class="remember-row">
            <input id="setup-remember" type="checkbox" checked />
            <span>Remember session in this browser</span>
          </label>
          <button type="submit" class="btn btn-primary btn-full">
            ${staticIcon("shieldCheck", 15)}
            <span>Create Owner Account</span>
          </button>
        </form>

        <form id="token-form" class="auth-form hidden">
          <label class="field">
            <span class="eyebrow">Host / Session Bearer Token</span>
            <div class="input-group has-trail">
              ${staticIcon("key", 15, "ico input-lead-ico")}
              <input id="token-input" type="password" autocomplete="off" required placeholder="Paste Bearer token" />
              <button type="button" class="input-trail-btn" data-toggle-pw="token-input" aria-label="Show bearer token">${staticIcon("eye", 14)}</button>
            </div>
          </label>
          <label class="remember-row">
            <input id="token-remember" type="checkbox" checked />
            <span>Remember session in this browser</span>
          </label>
          <button type="submit" class="btn btn-primary btn-full">
            ${staticIcon("link", 15)}
            <span>Connect with Token</span>
          </button>
        </form>

        <div id="auth-error" class="alert alert-danger hidden" role="alert"></div>

        <div class="auth-foot">
          <span class="tiny muted">First-time VPS setup? Run</span>
          <button type="button" class="cli-hint-chip" data-copy-text="sapbot-server --print-pairing">
            <span>sapbot-server --print-pairing</span>
            ${staticIcon("copy", 12)}
          </button>
        </div>
      </div>

      <div class="auth-brand-caption">Self-Owned Multi-Agent AI Operating System · @sapbot/server</div>
    </div>

    <!-- Logged-In Option B Console Shell -->
    <div id="console-view" class="console-layout hidden">
      <div id="sidebar-backdrop" class="sheet-backdrop hidden" aria-hidden="true"></div>

      <main class="main-pane">
        <!-- Slim 56px Top Host Bar -->
        <header class="topbar">
          <div class="topbar-left min-w-0">
            <button type="button" id="menu-toggle-btn" class="btn btn-icon btn-secondary mobile-only" aria-label="Open menu">
              ${staticIcon("more", 16)}
            </button>
            <div class="topbar-brand">
              ${SAPBOT_LOGO_SVG}
              <span>SapBot</span>
            </div>
            <span class="topbar-sep desktop-only" aria-hidden="true"></span>
            <span id="sidebar-host" class="topbar-host truncate">Host</span>
            <span class="topbar-sep desktop-only" aria-hidden="true"></span>
            <h2 id="page-title" class="topbar-page-title truncate">Overview &amp; Daily Brief</h2>
          </div>

          <div class="topbar-actions">
            <span id="ws-badge" class="pill pill-muted">
              ${staticIcon("wifi", 13)}
              <span id="ws-badge-label">WS</span>
            </span>

            <div id="estop-combo" class="estop-combo">
              <span id="estop-pill" class="estop-state-label pill-ok">
                ${staticIcon("octagonAlert", 13)}
                <span>ESTOP Clear</span>
              </span>
              <button type="button" id="estop-btn" class="estop-action-btn">Engage ESTOP</button>
            </div>

            <button type="button" id="refresh-btn" class="btn btn-icon btn-secondary desktop-only" aria-label="Refresh console" title="Refresh">
              ${staticIcon("refresh", 14)}
            </button>
            <button type="button" id="theme-toggle-btn" class="btn btn-icon btn-secondary desktop-only" aria-label="Toggle color theme" title="Toggle Dark / Light theme">
              ${staticIcon("sun", 14)}
            </button>
            <button type="button" id="logout-btn" class="btn btn-secondary btn-sm desktop-only">
              ${staticIcon("logOut", 14)}
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <!-- Persistent Governance & Connection Banners -->
        <div class="banner-stack">
          <div id="ws-reconnecting-banner" class="alert alert-warn hidden" role="status">
            <div class="row-gap">
              ${staticIcon("wifiOff", 15)}
              <span id="ws-reconnecting-text">WebSocket connection interrupted. Reconnecting automatically...</span>
            </div>
            <button type="button" id="ws-retry-btn" class="btn btn-secondary btn-sm">Retry Now</button>
          </div>

          <div id="estop-engaged-banner" class="alert alert-estop hidden" role="alert">
            <div class="row-gap">
              ${staticIcon("octagonAlert", 16)}
              <span><strong>EMERGENCY STOP ENGAGED</strong> — Autonomous agents are halted until you release ESTOP.</span>
            </div>
            <button type="button" id="estop-banner-clear-btn" class="btn btn-primary btn-sm">Clear ESTOP</button>
          </div>

          <div id="pin-setup-banner" class="alert alert-warn hidden" role="status">
            <div class="row-gap">
              ${staticIcon("shieldAlert", 15)}
              <span>Security PIN is not configured yet on this host. Set a 6-digit Security PIN to enable ESTOP, approvals, and sensitive actions.</span>
            </div>
            <button type="button" id="pin-setup-banner-btn" class="btn btn-primary btn-sm">Set 6-Digit PIN</button>
          </div>
        </div>

        <div id="toast-bar" class="toast hidden" role="status"></div>
        <div id="approvals-strip" class="approvals-strip hidden"></div>

        <!-- 7 Console Panels -->
        <section id="panel-overview" class="panel"></section>
        <section id="panel-chat" class="panel hidden"></section>
        <section id="panel-channels" class="panel hidden"></section>
        <section id="panel-kanban" class="panel hidden"></section>
        <section id="panel-swarms" class="panel hidden"></section>
        <section id="panel-inbox" class="panel hidden"></section>
        <section id="panel-security" class="panel hidden"></section>
      </main>

      <!-- Desktop Floating Obsidian Pill Bottom Dock (7 Modules with Self-Hosted Icons) -->
      <nav id="desktop-bottom-dock" class="bottom-dock" aria-label="Console navigation">
        <button type="button" class="dock-item active" data-nav="overview" title="Overview &amp; Daily Brief (1)">
          ${staticIcon("compass", 15)}
          <span>Overview &amp; Daily Brief</span>
        </button>
        <button type="button" class="dock-item" data-nav="chat" title="Agent Chat (2)">
          ${staticIcon("chat", 15)}
          <span>Agent Chat</span>
        </button>
        <button type="button" class="dock-item" data-nav="channels" title="Channels (3)">
          ${staticIcon("hash", 15)}
          <span>Channels</span>
        </button>
        <button type="button" class="dock-item" data-nav="kanban" title="Kanban Board (4)">
          ${staticIcon("kanban", 15)}
          <span>Kanban Board</span>
        </button>
        <button type="button" class="dock-item" data-nav="swarms" title="Swarms &amp; Canvas (5)">
          ${staticIcon("swarms", 15)}
          <span>Swarms &amp; Canvas</span>
        </button>
        <button type="button" class="dock-item" data-nav="inbox" title="Notifications (6)">
          ${staticIcon("bell", 15)}
          <span>Notifications</span>
          <span id="nav-unread-badge" class="badge hidden">0</span>
        </button>
        <button type="button" class="dock-item" data-nav="security" title="Security &amp; Setup (7)">
          ${staticIcon("shieldCheck", 15)}
          <span>Security &amp; Setup</span>
          <span id="nav-pin-badge" class="badge hidden">!</span>
        </button>
      </nav>

      <!-- Mobile 5-Item Floating Pill Bottom Dock -->
      <nav id="mobile-bottom-dock" class="mobile-dock" aria-label="Mobile console navigation">
        <button type="button" class="mobile-dock-item active" data-mobile-nav="overview">
          ${staticIcon("compass", 17)}
          <span>Overview</span>
        </button>
        <button type="button" class="mobile-dock-item" data-mobile-nav="chat">
          ${staticIcon("chat", 17)}
          <span>Chat</span>
        </button>
        <button type="button" class="mobile-dock-item" data-mobile-nav="kanban">
          ${staticIcon("kanban", 17)}
          <span>Kanban</span>
        </button>
        <button type="button" class="mobile-dock-item" data-mobile-nav="inbox">
          ${staticIcon("bell", 17)}
          <span>Inbox</span>
          <span id="mobile-unread-badge" class="mobile-dock-badge hidden">0</span>
        </button>
        <button type="button" id="mobile-more-btn" class="mobile-dock-item" aria-haspopup="dialog" aria-expanded="false">
          ${staticIcon("more", 17)}
          <span>More</span>
        </button>
      </nav>

      <!-- Mobile More Bottom Sheet -->
      <aside id="console-sidebar" class="more-sheet hidden" role="dialog" aria-modal="true" aria-label="More console sections">
        <div class="sheet-handle" aria-hidden="true"></div>
        <div class="sheet-host-card">
          <div class="row-gap min-w-0">
            ${SAPBOT_LOGO_SVG}
            <div class="min-w-0">
              <div class="truncate fw-600" id="more-sheet-host">SapBot Host</div>
              <div class="tiny mono muted truncate" id="more-sheet-meta">Connected</div>
            </div>
          </div>
          <span class="pill pill-ok tiny mono">Live</span>
        </div>

        <button type="button" class="sheet-row" data-sheet-nav="channels">
          <span class="row-gap">${staticIcon("hash", 16)}<span>Team Channels</span></span>
          ${staticIcon("chevronRight", 15, "ico muted")}
        </button>
        <button type="button" class="sheet-row" data-sheet-nav="swarms">
          <span class="row-gap">${staticIcon("swarms", 16)}<span>Swarms &amp; Canvas</span></span>
          ${staticIcon("chevronRight", 15, "ico muted")}
        </button>
        <button type="button" class="sheet-row" data-sheet-nav="security">
          <span class="row-gap">${staticIcon("shieldCheck", 16)}<span>Security &amp; Setup</span></span>
          <span class="row-gap">
            <span id="more-pin-status" class="pill pill-ok tiny">Configured</span>
            ${staticIcon("chevronRight", 15, "ico muted")}
          </span>
        </button>

        <div class="sheet-divider"></div>

        <div class="sheet-row sheet-row-static">
          <span class="row-gap">${staticIcon("sun", 16)}<span>Appearance</span></span>
          <div class="theme-seg" role="group" aria-label="Appearance">
            <button type="button" id="sheet-theme-dark" class="active">Dark</button>
            <button type="button" id="sheet-theme-light">Light</button>
          </div>
        </div>

        <div class="sheet-row sheet-row-static">
          <span class="row-gap">${staticIcon("lock", 16)}<span>Session Security PIN</span></span>
          <input id="admin-pin-input" type="password" inputmode="numeric" class="input input-sm" autocomplete="off" placeholder="6-digit PIN" />
        </div>

        <div class="row-gap">
          <button type="button" id="sheet-logout-btn" class="btn btn-danger flex-1">
            ${staticIcon("logOut", 15)}
            <span>Sign Out</span>
          </button>
          <button type="button" id="sidebar-close-btn" class="btn btn-secondary flex-1">Close</button>
        </div>
      </aside>
    </div>

    <!-- Security PIN Required Modal V2 -->
    <div id="pin-modal-backdrop" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="pin-modal-title">
      <form id="pin-modal-form" class="modal-card">
        <div class="modal-head">
          <span class="modal-icon-box">${staticIcon("lock", 18)}</span>
          <div class="min-w-0">
            <h3 id="pin-modal-title" class="modal-title">Security PIN Required</h3>
            <p id="pin-modal-desc" class="muted tiny modal-desc">Enter your 6-digit Security PIN (or legacy Admin PIN) to authorize this protected action.</p>
          </div>
        </div>
        <button type="button" id="pin-modal-passkey-btn" class="btn btn-primary btn-full hidden">
          ${staticIcon("shieldCheck", 15)}
          <span>Unlock with Passkey (Face ID / Touch ID)</span>
        </button>
        <label class="field">
          <span class="eyebrow">6-Digit Security PIN</span>
          <div class="input-group has-trail">
            ${staticIcon("key", 15, "ico input-lead-ico")}
            <input id="pin-modal-input" type="password" inputmode="numeric" autocomplete="off" required placeholder="6-digit PIN (or legacy PIN)" />
            <button type="button" class="input-trail-btn" data-toggle-pw="pin-modal-input" aria-label="Show Security PIN">${staticIcon("eye", 14)}</button>
          </div>
          <span class="tiny tertiary">Your PIN stays in memory for this browser tab only.</span>
        </label>
        <div class="row-gap modal-actions">
          <button type="button" id="pin-modal-cancel" class="btn btn-secondary btn-sm">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">
            ${staticIcon("check", 14)}
            <span>Unlock &amp; Continue</span>
          </button>
        </div>
      </form>
    </div>
  </div>
  <script type="module" src="/dashboard/app.js"></script>
</body>
</html>
`;
