/**
 * SapBot Hosted Web Console — Horizon Matte K3 V2 Stylesheet
 * Direction: Option B — Editorial Calm & Floating Pill Bottom Dock.
 * Zero external CDNs, zero glassmorphism, monochrome inverted primary CTAs.
 */

export const WEB_DASHBOARD_CSS = `:root {
  --k3-bg-sidebar: #08090a;
  --k3-bg-pane: #0e0f12;
  --k3-bg-surface: #141519;
  --k3-bg-elevated: #18191e;
  --k3-bg-hover: #1c1e24;
  --k3-border-subtle: #1f2126;
  --k3-border-strong: #2c2e35;
  --k3-specular-top: inset 0 1px 0 rgba(255, 255, 255, 0.06);
  --k3-horizon-ambient: radial-gradient(58% 120% at 50% 0%, rgba(50, 66, 220, 0.09) 0%, transparent 100%);
  --k3-text-primary: #f7f8f8;
  --k3-text-secondary: #9ca2ac;
  --k3-text-tertiary: #6e747f;
  --k3-cta-bg: #f7f8f8;
  --k3-cta-text: #08090a;
  --k3-safe: #2ce58b;
  --k3-safe-bg: rgba(44, 229, 139, 0.12);
  --k3-safe-border: rgba(44, 229, 139, 0.34);
  --k3-warn: #ff9829;
  --k3-on-warn: #08090a;
  --k3-warn-bg: rgba(255, 152, 41, 0.12);
  --k3-warn-border: rgba(255, 152, 41, 0.38);
  --k3-danger: #f05252;
  --k3-danger-bg: rgba(240, 82, 82, 0.12);
  --k3-danger-border: rgba(240, 82, 82, 0.42);
  --k3-accent: #8a94e8;
  --k3-on-accent: #08090a;
  --k3-accent-bg: rgba(138, 148, 232, 0.13);
  --k3-accent-soft: var(--k3-accent-bg);
  --k3-accent-border: rgba(138, 148, 232, 0.34);
  --k3-dock-shadow: 0 14px 36px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.07);
  --k3-modal-shadow: 0 24px 64px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  --radius-pane: 16px;
  --radius-card: 14px;
  --radius-control: 9px;
  --radius-pill: 9999px;
  --font-display: "Plus Jakarta Sans", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;

  /* Backward-compatible semantic aliases */
  --bg: var(--k3-bg-sidebar);
  --surface: var(--k3-bg-pane);
  --elevated: var(--k3-bg-surface);
  --border: var(--k3-border-subtle);
  --text: var(--k3-text-primary);
  --muted: var(--k3-text-secondary);
  --accent: var(--k3-accent);
  --ok: var(--k3-safe);
  --warn: var(--k3-warn);
  --danger: var(--k3-danger);
  --radius: var(--radius-card);
  --mono: var(--font-mono);
  --sans: var(--font-sans);
}

html[data-theme="light"] {
  --k3-bg-sidebar: #f4f5f7;
  --k3-bg-pane: #ffffff;
  --k3-bg-surface: #f8fafc;
  --k3-bg-elevated: #ffffff;
  --k3-bg-hover: #eef2f6;
  --k3-border-subtle: #e2e8f0;
  --k3-border-strong: #cbd5e1;
  --k3-specular-top: inset 0 1px 0 rgba(255, 255, 255, 0.9);
  --k3-horizon-ambient: radial-gradient(58% 120% at 50% 0%, rgba(50, 66, 220, 0.05) 0%, transparent 100%);
  --k3-text-primary: #111827;
  --k3-text-secondary: #4b5563;
  --k3-text-tertiary: #6b7280;
  --k3-cta-bg: #111827;
  --k3-cta-text: #ffffff;
  --k3-safe: #047857;
  --k3-safe-bg: rgba(4, 120, 87, 0.1);
  --k3-safe-border: rgba(4, 120, 87, 0.28);
  --k3-warn: #92400e;
  --k3-on-warn: #ffffff;
  --k3-warn-bg: rgba(146, 64, 14, 0.1);
  --k3-warn-border: rgba(146, 64, 14, 0.3);
  --k3-danger: #b91c1c;
  --k3-danger-bg: rgba(185, 28, 28, 0.09);
  --k3-danger-border: rgba(185, 28, 28, 0.32);
  --k3-accent: #4f46e5;
  --k3-on-accent: #ffffff;
  --k3-accent-bg: rgba(79, 70, 229, 0.09);
  --k3-accent-soft: var(--k3-accent-bg);
  --k3-accent-border: rgba(79, 70, 229, 0.26);
  --k3-dock-shadow: 0 12px 30px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.95);
  --k3-modal-shadow: 0 20px 50px rgba(15, 23, 42, 0.18);
}

html.theme-switching *,
html.theme-switching *::before,
html.theme-switching *::after {
  transition: none !important;
}

* {
  box-sizing: border-box;
  -webkit-tap-highlight-color: transparent;
}

html,
body {
  margin: 0;
  padding: 0;
  height: 100%;
  background: var(--k3-bg-sidebar);
  color: var(--k3-text-primary);
  font-family: var(--font-sans);
  font-size: 13.5px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}

h1, h2, h3, h4 {
  font-family: var(--font-display);
  letter-spacing: -0.02em;
}

.hidden { display: none !important; }
.muted { color: var(--k3-text-secondary); }
.tertiary { color: var(--k3-text-tertiary); }
.tiny { font-size: 11.5px; }
.eyebrow {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--k3-text-tertiary);
}
.mono {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.min-w-0 { min-width: 0; }
.truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-gap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.stack { display: flex; flex-direction: column; gap: 14px; }
.stack-sm { display: flex; flex-direction: column; gap: 8px; }
.mobile-only { display: none; }
.fw-600 { font-weight: 600; }
.flex-1 { flex: 1; }
.sheet-row-static { cursor: default; }
.modal-title { margin: 0 0 4px; font-size: 15.5px; }
.modal-desc { margin: 0; }
.modal-actions { justify-content: flex-end; }

.ico {
  flex-shrink: 0;
  display: inline-block;
  vertical-align: middle;
}
.sapbot-logo-svg {
  flex-shrink: 0;
  display: block;
}

/* Live dots & role avatars */
.status-dot {
  width: 7px;
  height: 7px;
  border-radius: var(--radius-pill);
  background: var(--k3-text-tertiary);
  flex-shrink: 0;
}
.status-dot-safe { background: var(--k3-safe); }
.status-dot-warn { background: var(--k3-warn); }
.status-dot-danger { background: var(--k3-danger); }
.status-dot-accent { background: var(--k3-accent); }

.agent-avatar {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--k3-text-secondary);
}
.agent-avatar-sm {
  width: 22px;
  height: 22px;
  border-radius: 6px;
}
.role-indigo { color: var(--k3-accent); background: var(--k3-accent-bg); border-color: var(--k3-accent-border); }
.role-emerald { color: var(--k3-safe); background: var(--k3-safe-bg); border-color: var(--k3-safe-border); }
.role-sky { color: #7dd3fc; background: rgba(125, 211, 252, 0.11); border-color: rgba(125, 211, 252, 0.3); }
html[data-theme="light"] .role-sky { color: #0369a1; }
.role-amber { color: var(--k3-warn); background: var(--k3-warn-bg); border-color: var(--k3-warn-border); }

.prio-urgent { color: var(--k3-danger); }
.prio-high { color: var(--k3-warn); }
.prio-medium { color: var(--k3-accent); }
.prio-low { color: var(--k3-text-tertiary); }

/* Inputs & Buttons */
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--k3-text-secondary);
}
.field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.field-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--k3-text-primary);
  cursor: pointer;
}
.input-group {
  position: relative;
  display: flex;
  align-items: center;
}
.input-group .input-lead-ico {
  position: absolute;
  left: 11px;
  color: var(--k3-text-tertiary);
  pointer-events: none;
}
.field .input-group input {
  min-width: 0;
  box-sizing: border-box;
  padding-left: 34px;
}
.input-group.has-trail input {
  padding-right: 36px;
}
.input-trail-btn {
  position: absolute;
  right: 6px;
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--k3-text-tertiary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.field input,
.field textarea,
.field select,
.input {
  width: 100%;
  padding: 9px 11px;
  border-radius: var(--radius-control);
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
  color: var(--k3-text-primary);
  font: inherit;
  outline: none;
  transition-property: border-color, background-color;
  transition-duration: 140ms;
}
.field input:focus,
.field textarea:focus,
.field select:focus,
.input:focus {
  border-color: var(--k3-border-strong);
  box-shadow: 0 0 0 1px var(--k3-border-strong);
}
.field.compact input { padding: 6px 9px; font-size: 12px; }
.input-sm { padding: 6px 10px; font-size: 12px; width: auto; min-width: 140px; }

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-elevated);
  color: var(--k3-text-primary);
  padding: 8px 13px;
  border-radius: var(--radius-control);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition-property: background-color, border-color, color, opacity, transform;
  transition-duration: 140ms;
  transition-timing-function: ease-out;
}
.btn:not(:disabled):active {
  transform: scale(0.96);
}
.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.btn-primary {
  background: var(--k3-cta-bg);
  border-color: var(--k3-cta-bg);
  color: var(--k3-cta-text);
}
.btn-secondary {
  background: var(--k3-bg-surface);
  border-color: var(--k3-border-strong);
  color: var(--k3-text-primary);
}
.btn-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--k3-text-secondary);
}
.btn-danger {
  background: var(--k3-danger-bg);
  border-color: var(--k3-danger-border);
  color: var(--k3-danger);
}
.btn-icon {
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: var(--radius-control);
}
.btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 8px; }
.btn-xs { padding: 4px 8px; font-size: 11px; border-radius: 7px; }
.btn-pill { border-radius: var(--radius-pill); }
.btn-full { width: 100%; }

@media (hover: hover) {
  .btn:hover:not(:disabled) { background: var(--k3-bg-hover); border-color: var(--k3-border-strong); }
  .btn-primary:hover:not(:disabled) { background: var(--k3-cta-bg); border-color: var(--k3-cta-bg); opacity: 0.9; }
  .btn-danger:hover:not(:disabled) { background: rgba(240, 82, 82, 0.15); border-color: var(--k3-danger); }
  .input-trail-btn:hover { color: var(--k3-text-primary); background: var(--k3-bg-hover); }
}

/* Auth View V2 (Editorial Calm Centered) */
.auth-wrap {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 28px 20px;
  background-color: var(--k3-bg-sidebar);
  background-image: var(--k3-horizon-ambient);
  position: relative;
}
.auth-corner-actions {
  position: fixed;
  top: 18px;
  right: 20px;
  z-index: 10;
}
.auth-card {
  width: 100%;
  max-width: 440px;
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  border-radius: var(--radius-pane);
  padding: 28px 26px 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  box-shadow: var(--k3-modal-shadow);
}
.auth-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
}
.auth-brand .sapbot-logo-svg {
  width: 42px;
  height: 42px;
}
.auth-brand h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
.host-meta-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 11px;
  border-radius: var(--radius-pill);
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--k3-text-secondary);
  max-width: 100%;
}

.tab-strip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  padding: 4px;
  border-radius: 12px;
}
.tab-btn {
  border: 1px solid transparent;
  background: transparent;
  color: var(--k3-text-secondary);
  padding: 7px 6px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition-property: background-color, color, border-color;
  transition-duration: 140ms;
}
.tab-btn.active {
  background: var(--k3-bg-elevated);
  border-color: var(--k3-border-strong);
  color: var(--k3-text-primary);
  box-shadow: var(--k3-specular-top);
}

.auth-form { display: flex; flex-direction: column; gap: 13px; }
.remember-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--k3-text-secondary);
  cursor: pointer;
}
.remember-row input[type="checkbox"] {
  accent-color: var(--k3-accent);
  width: 14px;
  height: 14px;
}

.pw-strength-bars {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 5px;
  margin-top: 2px;
}
.pw-bar {
  height: 3px;
  border-radius: var(--radius-pill);
  background: var(--k3-border-subtle);
  transition-property: background-color;
  transition-duration: 150ms;
}
.pw-bar.filled-weak { background: var(--k3-danger); }
.pw-bar.filled-med { background: var(--k3-warn); }
.pw-bar.filled-strong { background: var(--k3-safe); }

.cli-hint-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 7px;
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-sidebar);
  color: var(--k3-text-secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  cursor: pointer;
}
.auth-foot {
  padding-top: 12px;
  border-top: 1px solid var(--k3-border-subtle);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
}
.auth-brand-caption {
  margin-top: 20px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--k3-text-tertiary);
}

/* Option B Console App Shell */
.console-layout {
  display: flex;
  flex-direction: column;
  height: 100dvh;
  overflow: hidden;
  position: relative;
  background-color: var(--k3-bg-sidebar);
  background-image: var(--k3-horizon-ambient);
}
.main-pane {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* Slim 56px Top Host Bar */
.topbar {
  height: 56px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 20px;
  border-bottom: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-pane);
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.topbar-brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 14.5px;
  color: var(--k3-text-primary);
  flex-shrink: 0;
}
.topbar-sep {
  width: 1px;
  height: 16px;
  background: var(--k3-border-subtle);
  flex-shrink: 0;
}
.topbar-host {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--k3-text-secondary);
}
.topbar-page-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--k3-text-tertiary);
}
.topbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* Status Pills & Badges */
.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  font-size: 11.5px;
  font-weight: 600;
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
  color: var(--k3-text-secondary);
  white-space: nowrap;
}
.pill-ok {
  background: var(--k3-safe-bg);
  border-color: var(--k3-safe-border);
  color: var(--k3-safe);
}
.pill-warn {
  background: var(--k3-warn-bg);
  border-color: var(--k3-warn-border);
  color: var(--k3-warn);
}
.pill-danger {
  background: var(--k3-danger-bg);
  border-color: var(--k3-danger-border);
  color: var(--k3-danger);
}
.pill-accent {
  background: var(--k3-accent-bg);
  border-color: var(--k3-accent-border);
  color: var(--k3-accent);
}
.pill-muted {
  background: var(--k3-bg-surface);
  border-color: var(--k3-border-subtle);
  color: var(--k3-text-secondary);
}
.estop-combo {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 4px 3px 10px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
}
.estop-combo.engaged {
  background: var(--k3-danger-bg);
  border-color: var(--k3-danger-border);
}
.estop-combo .estop-state-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
}
.estop-combo .estop-action-btn {
  border: 0;
  background: transparent;
  color: var(--k3-text-secondary);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: var(--radius-pill);
  cursor: pointer;
}
.estop-combo.engaged .estop-action-btn {
  color: var(--k3-danger);
  text-decoration: underline;
}

.badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--k3-warn-bg);
  border: 1px solid var(--k3-warn-border);
  color: var(--k3-warn);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
}

/* System Banners & Toasts */
.banner-stack {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
}
.alert {
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 12.5px;
  border: 1px solid var(--k3-border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.alert-danger {
  background: var(--k3-danger-bg);
  border-color: var(--k3-danger-border);
  color: var(--k3-danger);
}
.alert-warn {
  margin: 0;
  border-radius: 0;
  border-left: 0;
  border-right: 0;
  border-top: 0;
  padding: 9px 20px;
  background: var(--k3-warn-bg);
  border-bottom: 1px solid var(--k3-warn-border);
  color: var(--k3-warn);
  font-size: 12px;
}
.alert-estop {
  margin: 0;
  border-radius: 0;
  border-left: 0;
  border-right: 0;
  border-top: 0;
  padding: 10px 20px;
  background: #1a0e11;
  border-bottom: 1px solid var(--k3-danger-border);
  color: var(--k3-text-primary);
  font-size: 12.5px;
}
html[data-theme="light"] .alert-estop {
  background: #fef2f2;
  color: #7f1d1d;
}
.toast {
  position: fixed;
  top: 68px;
  right: 20px;
  z-index: 90;
  max-width: 380px;
  padding: 10px 14px;
  border-radius: 11px;
  background: var(--k3-bg-elevated);
  border: 1px solid var(--k3-border-strong);
  box-shadow: var(--k3-dock-shadow);
  color: var(--k3-text-primary);
  font-size: 12.5px;
}

.approvals-strip {
  margin: 12px 24px 0;
  padding: 12px 14px;
  border-radius: var(--radius-card);
  background: var(--k3-warn-bg);
  border: 1px solid var(--k3-warn-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.approval-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: 10px;
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  box-shadow: var(--k3-specular-top);
  font-size: 12.5px;
}
.approval-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

/* Panels & Editorial Content */
.panel {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 24px 28px 104px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.card {
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  border-radius: var(--radius-card);
  padding: 18px;
  box-shadow: var(--k3-specular-top);
}
.card h3 { margin: 0 0 10px; font-size: 14.5px; font-weight: 600; }
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
}
.kpi-label {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--k3-text-tertiary);
}
.kpi-value {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 22px;
  font-weight: 700;
  margin-top: 6px;
}
.kpi-sub { font-size: 11.5px; color: var(--k3-text-secondary); margin-top: 4px; }
.progress-track {
  width: 100%;
  height: 3px;
  border-radius: var(--radius-pill);
  background: var(--k3-border-subtle);
  overflow: hidden;
  margin-top: 8px;
}
.k3-progress {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 3px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--k3-border-subtle);
  overflow: hidden;
  display: block;
  margin-top: 8px;
}
.k3-progress::-webkit-progress-bar {
  background: var(--k3-border-subtle);
  border-radius: var(--radius-pill);
}
.k3-progress::-webkit-progress-value {
  background: var(--k3-text-primary);
  border-radius: var(--radius-pill);
}
.k3-progress::-moz-progress-bar {
  background: var(--k3-text-primary);
  border-radius: var(--radius-pill);
}
.k3-progress-safe::-webkit-progress-value,
.k3-progress-safe::-moz-progress-bar { background: var(--k3-safe); }
.k3-progress-warn::-webkit-progress-value,
.k3-progress-warn::-moz-progress-bar { background: var(--k3-warn); }
.progress-fill {
  height: 100%;
  border-radius: var(--radius-pill);
  background: var(--k3-text-primary);
}
.progress-fill-safe { background: var(--k3-safe); }
.progress-fill-warn { background: var(--k3-warn); }

.pre-wrap { white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--font-sans); line-height: 1.58; margin: 0; font-size: 13.5px; }
.code-pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--font-mono);
  background: var(--k3-bg-sidebar);
  border: 1px solid var(--k3-border-subtle);
  border-radius: 10px;
  padding: 12px;
  font-size: 12px;
  max-height: 360px;
  overflow-y: auto;
  margin: 0;
}

/* Rich Markdown & A2UI */
.md-body { display: flex; flex-direction: column; gap: 8px; line-height: 1.6; font-size: 13.5px; overflow-wrap: anywhere; }
.md-body h1, .md-body h2, .md-body h3, .md-body h4 { margin: 6px 0 2px; line-height: 1.3; }
.md-body h1 { font-size: 17px; }
.md-body h2 { font-size: 15px; }
.md-body h3 { font-size: 14px; }
.md-body p { margin: 0; }
.md-body ul, .md-body ol { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; }
.md-body blockquote {
  margin: 0;
  padding: 7px 12px;
  border-left: 2px solid var(--k3-accent);
  background: var(--k3-accent-bg);
  border-radius: 0 8px 8px 0;
}
.md-body hr { border: 0; border-top: 1px solid var(--k3-border-subtle); margin: 4px 0; }
.md-body code.md-inline {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
}
.md-body a { color: var(--k3-accent); text-decoration: underline; word-break: break-all; }
.md-code-wrap {
  border: 1px solid var(--k3-border-subtle);
  border-radius: 10px;
  overflow: hidden;
  background: var(--k3-bg-sidebar);
}
.md-code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 11px;
  background: var(--k3-bg-surface);
  border-bottom: 1px solid var(--k3-border-subtle);
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--k3-text-secondary);
}
.md-code-body {
  margin: 0;
  padding: 11px 13px;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.5;
  white-space: pre;
}
.md-table-wrap { overflow-x: auto; }
.md-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.md-table th, .md-table td { border: 1px solid var(--k3-border-subtle); padding: 7px 10px; text-align: left; }
.md-table th { background: var(--k3-bg-surface); font-weight: 600; }

.a2ui-card {
  border: 1px solid var(--k3-border-strong);
  background: var(--k3-bg-surface);
  border-radius: 12px;
  padding: 13px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--k3-text-primary);
  box-shadow: var(--k3-specular-top);
}
.a2ui-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 8px; }
.a2ui-stat { background: var(--k3-bg-pane); border: 1px solid var(--k3-border-subtle); border-radius: 9px; padding: 8px 10px; }

/* Split Chat / Channels / Kanban */
.split-grid {
  display: grid;
  grid-template-columns: 256px minmax(0, 1fr);
  gap: 16px;
  min-height: 0;
  flex: 1;
}
.list-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: calc(100dvh - 180px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.list-btn {
  width: 100%;
  text-align: left;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 10px;
  padding: 10px 12px;
  color: var(--k3-text-primary);
  cursor: pointer;
  transition-property: background-color, border-color;
  transition-duration: 140ms;
}
.list-btn.active {
  border-color: var(--k3-border-strong);
  background: var(--k3-bg-surface);
  box-shadow: var(--k3-specular-top);
}
.chat-shell {
  display: flex;
  flex-direction: column;
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  border-radius: var(--radius-pane);
  overflow: hidden;
  height: calc(100dvh - 184px);
  box-shadow: var(--k3-specular-top);
}
.chat-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-bottom: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-pane);
}
.chat-messages {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.msg {
  max-width: 86%;
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
  overflow-wrap: anywhere;
}
.msg.user {
  align-self: flex-end;
  background: var(--k3-bg-elevated);
  border-color: var(--k3-border-strong);
  color: var(--k3-text-primary);
}
.msg-meta { font-size: 11px; color: var(--k3-text-tertiary); margin-bottom: 6px; font-family: var(--font-mono); }
.msg-attachments { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.att-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: var(--radius-pill);
  font-size: 11.5px;
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  color: var(--k3-text-secondary);
  cursor: pointer;
}
.composer-wrap {
  border-top: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-pane);
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 14px;
}
.chat-composer { display: flex; gap: 8px; align-items: center; }
.staged-strip { display: flex; flex-wrap: wrap; gap: 6px; }
.brief-config-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--k3-border-subtle); }

.kanban-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
.kanban-col {
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  border-radius: var(--radius-card);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.issue-card {
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  border-radius: 10px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12.5px;
}

/* Signature Option B Floating Obsidian Pill Bottom Dock (Desktop 7-Module) */
.bottom-dock {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 45;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px;
  border-radius: var(--radius-pill);
  background: var(--k3-bg-elevated);
  border: 1px solid var(--k3-border-strong);
  box-shadow: var(--k3-dock-shadow);
  max-width: calc(100vw - 24px);
  overflow-x: auto;
}
.dock-item {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 7px 13px 7px 11px;
  border-radius: var(--radius-pill);
  border: 1px solid transparent;
  background: transparent;
  color: var(--k3-text-secondary);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition-property: background-color, color, transform;
  transition-duration: 140ms;
}
.dock-item:active {
  transform: scale(0.96);
}
.dock-item.active {
  background: var(--k3-cta-bg);
  color: var(--k3-cta-text);
  font-weight: 600;
}
.dock-item.active .badge {
  background: var(--k3-cta-text);
  border-color: transparent;
  color: var(--k3-cta-bg);
}

/* Mobile 5-Item Floating Pill Bottom Dock */
.mobile-dock {
  display: none;
  position: fixed;
  left: 50%;
  bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  z-index: 45;
  width: calc(100vw - 24px);
  max-width: 420px;
  padding: 5px;
  border-radius: var(--radius-pill);
  background: var(--k3-bg-elevated);
  border: 1px solid var(--k3-border-strong);
  box-shadow: var(--k3-dock-shadow);
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 3px;
}
.mobile-dock-item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 7px 4px;
  border-radius: var(--radius-pill);
  border: 0;
  background: transparent;
  color: var(--k3-text-secondary);
  font: inherit;
  font-size: 10px;
  font-weight: 500;
  cursor: pointer;
  transition-property: background-color, color, transform;
  transition-duration: 140ms;
}
.mobile-dock-item:active {
  transform: scale(0.96);
}
.mobile-dock-item.active {
  background: var(--k3-cta-bg);
  color: var(--k3-cta-text);
  font-weight: 600;
}
.mobile-dock-badge {
  position: absolute;
  top: 4px;
  right: calc(50% - 17px);
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: var(--radius-pill);
  background: var(--k3-warn);
  color: var(--k3-on-warn);
  font-family: var(--font-mono);
  font-size: 9.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

/* Mobile More Bottom Sheet & Backdrop */
.sheet-backdrop {
  position: fixed;
  inset: 0;
  z-index: 65;
  background: rgba(5, 6, 10, 0.76);
}
.more-sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 70;
  margin: 0 auto;
  max-width: 460px;
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-strong);
  border-bottom: 0;
  border-radius: 20px 20px 0 0;
  padding: 10px 16px calc(20px + env(safe-area-inset-bottom, 0px));
  box-shadow: var(--k3-modal-shadow);
  display: flex;
  flex-direction: column;
  gap: 10px;
  overscroll-behavior: contain;
}
.sheet-handle {
  width: 38px;
  height: 4px;
  border-radius: var(--radius-pill);
  background: var(--k3-border-strong);
  margin: 2px auto 6px;
}
.sheet-host-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px;
  border-radius: 12px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
}
.sheet-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 12px;
  border-radius: 11px;
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
  color: var(--k3-text-primary);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
}
.sheet-divider {
  height: 1px;
  background: var(--k3-border-subtle);
  margin: 2px 0;
}
.theme-seg {
  display: inline-flex;
  padding: 2px;
  border-radius: var(--radius-pill);
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
}
.theme-seg button {
  border: 0;
  background: transparent;
  color: var(--k3-text-secondary);
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.theme-seg button.active {
  background: var(--k3-cta-bg);
  color: var(--k3-cta-text);
}

/* Admin PIN Required Modal V2 */
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(5, 6, 10, 0.78);
  padding: 16px;
  overscroll-behavior: contain;
}
.modal-card {
  width: 100%;
  max-width: 420px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-strong);
  border-radius: var(--radius-pane);
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: var(--k3-modal-shadow);
}
.modal-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.modal-icon-box {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--k3-warn-bg);
  border: 1px solid var(--k3-warn-border);
  color: var(--k3-warn);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

@media (hover: hover) {
  .dock-item:hover:not(.active) { background: var(--k3-bg-hover); color: var(--k3-text-primary); }
  .list-btn:hover:not(.active) { background: var(--k3-bg-surface); }
  .sheet-row:hover { background: var(--k3-bg-hover); border-color: var(--k3-border-strong); }
  .cli-hint-chip:hover { border-color: var(--k3-border-strong); color: var(--k3-text-primary); }
}

@media (max-width: 860px) {
  .desktop-only { display: none !important; }
  .mobile-only { display: inline-flex; }
  .bottom-dock { display: none; }
  .mobile-dock { display: grid; }
  .topbar { padding: 0 10px; height: 52px; gap: 8px; overflow: hidden; }
  .topbar-page-title { display: none; }
  .topbar-host { display: none; }
  .topbar-brand span { display: none; }
  .topbar-actions { flex-shrink: 0; margin-left: auto; }
  #ws-badge { display: none; }
  .estop-combo { flex-shrink: 0; }
  .panel {
    padding: 16px 14px calc(94px + env(safe-area-inset-bottom, 0px));
  }
  .approvals-strip { margin: 10px 14px 0; }
  .split-grid { grid-template-columns: 1fr; }
  .list-col { max-height: 170px; }
  .chat-shell { height: calc(100dvh - 210px); }
}

/* Stage 2 — Overview Editorial Layout, Live Inspector, Schedule Drawer, Chat & Channels V2 */
.overview-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 348px;
  gap: 24px;
  align-items: start;
  min-height: 0;
}
.overview-grid.inspector-collapsed {
  grid-template-columns: minmax(0, 1fr);
}
.overview-main {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}
.overview-rail {
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  border-radius: var(--radius-pane);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  box-shadow: var(--k3-specular-top);
}
.inspector-kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border: 1px solid var(--k3-border-subtle);
  border-radius: 12px;
  background: var(--k3-bg-surface);
  overflow: hidden;
}
.inspector-kpi-cell {
  padding: 12px 13px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-right: 1px solid var(--k3-border-subtle);
  border-bottom: 1px solid var(--k3-border-subtle);
}
.inspector-kpi-cell:nth-child(2n) { border-right: 0; }
.inspector-kpi-cell:nth-child(n + 3) { border-bottom: 0; }
.inspector-kpi-val {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 18px;
  font-weight: 700;
  color: var(--k3-text-primary);
  margin-top: 4px;
}

.brief-header {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--k3-border-subtle);
}
.brief-title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.25;
}
.brief-history-pills {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: var(--radius-pill);
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  max-width: 100%;
  overflow-x: auto;
}
.brief-pill {
  border: 1px solid transparent;
  background: transparent;
  color: var(--k3-text-secondary);
  padding: 5px 11px;
  border-radius: var(--radius-pill);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
.brief-pill.active {
  background: var(--k3-bg-elevated);
  border-color: var(--k3-border-strong);
  color: var(--k3-text-primary);
  font-weight: 600;
}
.brief-reader-card {
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  border-radius: var(--radius-pane);
  padding: 22px 24px;
  box-shadow: var(--k3-specular-top);
}

/* Empty State Editorial Card */
.empty-state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
  padding: 40px 24px;
  border-radius: var(--radius-pane);
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  box-shadow: var(--k3-specular-top);
}
.empty-icon-capsule {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-strong);
  color: var(--k3-accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.empty-state-inline {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px;
  border-radius: 10px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  color: var(--k3-text-secondary);
  font-size: 12px;
}

/* Agent Fleet Rows */
.fleet-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.fleet-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 10px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
}
.fleet-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.fleet-avatar-wrap {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}
.fleet-live-dot {
  position: absolute;
  top: -2px;
  right: -2px;
  width: 8px;
  height: 8px;
  border-radius: var(--radius-pill);
  border: 1.5px solid var(--k3-bg-surface);
  background: var(--k3-text-tertiary);
}
.fleet-live-dot.running { background: var(--k3-safe); }
.fleet-live-dot.halted { background: var(--k3-danger); }

/* Slide-Over Daily Brief Schedule Drawer */
.drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 68;
  background: rgba(5, 6, 10, 0.7);
}
.schedule-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(420px, 100vw);
  z-index: 72;
  background: var(--k3-bg-pane);
  border-left: 1px solid var(--k3-border-strong);
  box-shadow: var(--k3-modal-shadow);
  display: flex;
  flex-direction: column;
  overscroll-behavior: contain;
}
.drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 18px 20px;
  border-bottom: 1px solid var(--k3-border-subtle);
}
.drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.drawer-foot {
  padding: 14px 20px;
  border-top: 1px solid var(--k3-border-subtle);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.toggle-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 13px;
  border-radius: 11px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  cursor: pointer;
}
.toggle-card input[type="checkbox"] {
  accent-color: var(--k3-safe);
  width: 17px;
  height: 17px;
  cursor: pointer;
}
.time-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.time-inputs {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 6px;
}
.time-inputs input {
  text-align: center;
  font-family: var(--font-mono);
}

/* Interactive Approvals V2 */
.approval-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.approval-kind-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--k3-accent-bg);
  border: 1px solid var(--k3-accent-border);
  color: var(--k3-accent);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
}

/* Agent Chat V2 & Team Channels V2 */
.rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 4px 8px;
}
.agent-list-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.msg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.msg-author {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  font-size: 13px;
}
.msg-model-chip {
  font-family: var(--font-mono);
  font-size: 10.5px;
  padding: 1px 7px;
  border-radius: 6px;
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  color: var(--k3-text-secondary);
}
.msg-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--k3-border-subtle);
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--k3-text-tertiary);
}
.tool-pill {
  margin: 4px 0 8px;
  border-radius: 9px;
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-pane);
  overflow: hidden;
}
.tool-pill summary {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 11px;
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--k3-text-secondary);
  cursor: pointer;
}
.tool-pill summary::-webkit-details-marker { display: none; }
.tool-pill-body {
  padding: 8px 11px;
  border-top: 1px solid var(--k3-border-subtle);
  font-family: var(--font-mono);
  font-size: 11.5px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--k3-text-secondary);
  background: var(--k3-bg-sidebar);
}
.channel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 11px 16px;
  border-bottom: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-pane);
}
.participant-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/* Stage 3 — Kanban V2, Swarms & Canvas V2, Notifications Inbox V2, Security & Setup V2 */
.kanban-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  border-radius: var(--radius-card);
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  box-shadow: var(--k3-specular-top);
}
.kanban-controls-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.kanban-search-input {
  width: 170px;
  min-width: 130px;
}
.kanban-sort-select {
  width: auto;
}
.kanban-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
}
.kanban-col-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.kanban-col-foot {
  display: flex;
  justify-content: center;
  padding-top: 4px;
}
.kanban-col-more-btn {
  width: 100%;
  justify-content: center;
}
.kanban-create-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 240px;
  flex-wrap: wrap;
}
.kanban-create-inline .kanban-title-input {
  flex: 1;
  min-width: 180px;
}
.kanban-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--k3-border-subtle);
}
.issue-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.issue-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-top: 4px;
}
.prio-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  text-transform: capitalize;
}
.kanban-status-select {
  width: auto;
  min-width: 0;
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--k3-border-strong);
  background: var(--k3-bg-pane);
  color: var(--k3-text-secondary);
  font-family: var(--font-mono);
  font-size: 10.5px;
  cursor: pointer;
}

.swarms-split {
  display: grid;
  grid-template-columns: minmax(280px, 40%) minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}
.swarm-item-card,
.artifact-item-card {
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  border-radius: 12px;
  padding: 13px 14px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  box-shadow: var(--k3-specular-top);
}

.inbox-shell {
  width: 100%;
  max-width: 860px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.inbox-filter-pills {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: var(--radius-pill);
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  flex-wrap: wrap;
}
.notif-card {
  background: var(--k3-bg-pane);
  border: 1px solid var(--k3-border-subtle);
  border-radius: 12px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: var(--k3-specular-top);
}
.notif-card.unread {
  border-color: var(--k3-border-strong);
}

.security-shell {
  width: 100%;
  max-width: 1180px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.security-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
  align-items: start;
}
.security-col {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.security-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.security-status-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.security-status-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  min-width: 0;
}
.security-status-val {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--k3-text-primary);
}
.security-accordion {
  padding: 0;
  overflow: hidden;
}
.security-accordion-summary {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 18px;
  cursor: pointer;
  user-select: none;
  transition-property: background-color;
  transition-duration: 140ms;
}
.security-accordion-summary::-webkit-details-marker {
  display: none;
}
.security-accordion-summary:hover {
  background: var(--k3-bg-surface);
}
.security-accordion-chevron {
  color: var(--k3-text-secondary);
  transition-property: transform;
  transition-duration: 150ms;
}
.security-accordion[open] > .security-accordion-summary {
  border-bottom: 1px solid var(--k3-border-subtle);
}
.security-accordion[open] .security-accordion-chevron {
  transform: rotate(90deg);
}
.security-accordion-body {
  padding: 16px 18px 18px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.security-subsection {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 16px;
  border-top: 1px solid var(--k3-border-subtle);
}
.security-subsection:first-child {
  padding-top: 0;
  border-top: 0;
}
.security-inline-link {
  border: 0;
  background: transparent;
  padding: 2px 0;
  color: var(--k3-accent);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
  width: fit-content;
}
.security-inline-link:hover {
  text-decoration: underline;
}
@media (max-width: 640px) {
  .security-status-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
.provider-pill-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 6px;
}
.provider-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 9px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
  font-size: 11.5px;
  color: var(--k3-text-secondary);
}
.provider-pill.active {
  border-color: var(--k3-border-strong);
  color: var(--k3-text-primary);
}
.device-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.device-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 11px 12px;
  border-radius: 11px;
  background: var(--k3-bg-surface);
  border: 1px solid var(--k3-border-subtle);
}
.device-row.pending {
  border-color: var(--k3-warn-border);
  background: var(--k3-warn-bg);
}

.channel-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.channel-subbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 14px;
  border-bottom: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
}
.channel-pinned-drawer,
.channel-search-results,
.channel-editor-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
  max-height: 280px;
  overflow-y: auto;
}
.channel-editor-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.channel-member-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.channel-member-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-pane);
  color: var(--k3-text-secondary);
  font-size: 11px;
  cursor: pointer;
}
.channel-member-chip.selected {
  border-color: var(--k3-accent);
  background: var(--k3-accent-soft);
  color: var(--k3-text-primary);
}
.channel-quote-box {
  margin-bottom: 6px;
  padding: 6px 10px;
  border-left: 2px solid var(--k3-accent);
  border-radius: 6px;
  background: var(--k3-bg-pane);
  font-size: 11px;
  color: var(--k3-text-secondary);
}
.channel-msg-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--k3-border-subtle);
}
.channel-action-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--k3-border-subtle);
  background: transparent;
  color: var(--k3-text-secondary);
  font-size: 10.5px;
  cursor: pointer;
}
.channel-action-chip:hover {
  border-color: var(--k3-border-strong);
  color: var(--k3-text-primary);
}
.channel-action-chip.active {
  border-color: var(--k3-accent);
  color: var(--k3-accent);
}
.channel-live-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 14px;
  border-top: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
  font-size: 11px;
}
.channel-reply-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--k3-border-subtle);
  background: var(--k3-bg-surface);
  font-size: 11px;
}
.channel-unread-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--k3-accent);
  color: var(--k3-on-accent);
  font-size: 10px;
  font-weight: 700;
}
.channel-file-input-hidden {
  display: none;
}

@media (max-width: 1020px) {
  .overview-grid,
  .swarms-split,
  .security-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .provider-pill-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
`;
