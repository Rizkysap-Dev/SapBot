import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WEB_DASHBOARD_CSS, WEB_DASHBOARD_HTML, WEB_DASHBOARD_JS } from "@sapbot/core";

describe("Hosted Web Console — Option B V2 Shell, Icon Engine & CSP Hardening", () => {
  it("enforces zero inline scripts, zero inline styles, zero external CDNs, and zero innerHTML sinks", () => {
    assert.doesNotMatch(WEB_DASHBOARD_HTML, /<script[^>]*>[^<\s]/i, "HTML must not contain inline scripts");
    assert.doesNotMatch(
      WEB_DASHBOARD_HTML,
      /\sstyle\s*=/i,
      "HTML must not contain inline style attributes under style-src 'self'",
    );
    assert.doesNotMatch(
      WEB_DASHBOARD_HTML.replaceAll("http://www.w3.org/2000/svg", ""),
      /https?:\/\//i,
      "HTML must not reference external CDNs",
    );
    assert.doesNotMatch(WEB_DASHBOARD_CSS, /https?:\/\//i, "CSS must not import external fonts or CDNs");
    assert.doesNotMatch(WEB_DASHBOARD_JS, /\.innerHTML\s*=/, "Client JS must never assign innerHTML");

    // Client JS must compile cleanly
    assert.doesNotThrow(() => new Function(WEB_DASHBOARD_JS));
  });

  it("ships Horizon Matte K3 V2 tokens, no-flash theme switching, and accessibility motion guards", () => {
    for (const token of [
      "--k3-bg-sidebar: #08090a",
      "--k3-bg-pane: #0e0f12",
      "--k3-bg-surface: #141519",
      "--k3-bg-elevated: #18191e",
      "--k3-cta-bg: #f7f8f8",
      "--k3-safe: #2ce58b",
      "--k3-warn: #ff9829",
      "--k3-danger: #f05252",
      'html[data-theme="light"]',
      "html.theme-switching",
      "prefers-reduced-motion: reduce",
      ".bottom-dock",
      ".mobile-dock",
      ".more-sheet",
    ]) {
      assert.ok(WEB_DASHBOARD_CSS.includes(token), `Expected CSS to include ${token}`);
    }
  });

  it("renders Option B Floating Pill Bottom Dock, Mobile More Sheet, Auth V2, and Governance Banners", () => {
    for (const marker of [
      "sapbot-logo-svg",
      'id="desktop-bottom-dock"',
      'id="mobile-bottom-dock"',
      'id="mobile-more-btn"',
      'id="more-sheet-host"',
      'id="more-pin-status"',
      'id="auth-theme-toggle-btn"',
      'id="setup-pw-bars"',
      'id="copy-pairing-cmd-btn"',
      'id="ws-reconnecting-banner"',
      'id="ws-retry-btn"',
      'id="estop-engaged-banner"',
      'id="estop-banner-clear-btn"',
      'data-nav="overview"',
      'data-nav="chat"',
      'data-nav="channels"',
      'data-nav="kanban"',
      'data-nav="swarms"',
      'data-nav="inbox"',
      'data-nav="security"',
    ]) {
      assert.ok(WEB_DASHBOARD_HTML.includes(marker), `Expected HTML to include ${marker}`);
    }
  });

  it("provides the self-hosted createElementNS SVG icon engine and role/provider/device/priority helpers", () => {
    for (const fnName of [
      "document.createElementNS",
      "function svgIcon(",
      "function agentRoleAvatar(",
      "function providerGlyph(",
      "function deviceIcon(",
      "function prioritySignalIcon(",
      "function updatePasswordStrength(",
      "function updateWsUi(",
      "function toggleEstopAction(",
      "function buildApprovalCard(",
      "function buildScheduleDrawer(",
      "function buildToolCallPills(",
      "overview-live-inspector",
      "brief-schedule-drawer-root",
      "k3-progress",
      "empty-state-card",
      "tool-pill",
      "channel-header",
      "kanban-toolbar",
      "kanban-status-select",
      "swarms-split",
      "inbox-filter-pills",
      "security-grid",
      "provider-pill-grid",
      "device-list",
    ]) {
      assert.ok(WEB_DASHBOARD_JS.includes(fnName), `Expected client JS to include ${fnName}`);
    }
    assert.doesNotMatch(
      WEB_DASHBOARD_JS,
      /\.style\.\w+\s*=/,
      "Client JS must not mutate inline element.style under strict style-src 'self'",
    );
  });
});
