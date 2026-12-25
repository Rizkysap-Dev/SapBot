import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  HostBridgeServer,
  isWebDashboardEnabled,
  SapBotDatabase,
  SapBotOrchestrator,
  WEB_DASHBOARD_HTML,
  WEB_DASHBOARD_JS,
  WorkspaceManager,
} from "@sapbot/core";

describe("Wave 23B — Hosted Web Dashboard on @sapbot/server (/)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  const originalEnvVal = process.env.SAPBOT_WEB_DASHBOARD;

  afterEach(async () => {
    if (originalEnvVal === undefined) {
      delete process.env.SAPBOT_WEB_DASHBOARD;
    } else {
      process.env.SAPBOT_WEB_DASHBOARD = originalEnvVal;
    }
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function startTestServer() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave23b-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      routinePollMs: 0,
    });
    const server = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
      mode: "vps",
    });
    const info = await server.start();
    cleanups.push(async () => {
      await server.stop();
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });
    return { baseUrl: `http://127.0.0.1:${info.port}`, info, orchestrator };
  }

  it("23B-1: serves GET / and GET /dashboard with strict CSP, security headers, and zero external CDNs", async () => {
    const { baseUrl } = await startTestServer();

    for (const route of ["/", "/dashboard"]) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") ?? "", /^text\/html/i);
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("referrer-policy"), "no-referrer");
      assert.equal(res.headers.get("cache-control"), "no-store");

      const csp = res.headers.get("content-security-policy") ?? "";
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /script-src 'self'/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/i);

      const html = await res.text();
      assert.match(html, /SapBot Web Console/);
      assert.match(html, /src="\/dashboard\/app\.js"/);
      assert.match(html, /href="\/dashboard\/app\.css"/);
      assert.doesNotMatch(html, /https?:\/\/cdn\.|unpkg\.com|jsdelivr\.net|fonts\.googleapis/i);
    }
  });

  it("23B-2: serves /dashboard/app.css and /dashboard/app.js with valid JS syntax, safe DOM rendering, and full API wiring", async () => {
    const { baseUrl } = await startTestServer();

    const cssRes = await fetch(`${baseUrl}/dashboard/app.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get("content-type") ?? "", /^text\/css/i);
    assert.equal(cssRes.headers.get("x-content-type-options"), "nosniff");

    const jsRes = await fetch(`${baseUrl}/dashboard/app.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get("content-type") ?? "", /^application\/javascript/i);
    const js = await jsRes.text();

    // Verify zero unsafe innerHTML sinks and valid JS syntax
    assert.doesNotMatch(js, /\.innerHTML\s*=/);
    assert.doesNotMatch(WEB_DASHBOARD_HTML, /<script[^>]*>[^<\s]/i);
    new Function(js);

    // Verify key API routes & live WS ticket auth are wired
    for (const expected of [
      "/api/descriptor",
      "/api/auth/login",
      "/api/auth/setup",
      "/api/auth/ws-ticket",
      "/api/briefs/generate",
      "/api/command-center/overview",
      "/api/interactions/resolve",
      "/api/estop",
      "/api/issues",
      "/api/swarms",
      "/api/artifacts",
      "/api/notifications",
    ]) {
      assert.ok(WEB_DASHBOARD_JS.includes(expected), `Expected dashboard JS to reference ${expected}`);
    }
  });

  it("23B-3: keeps all private APIs strictly authenticated (401) and supports SAPBOT_WEB_DASHBOARD=0 opt-out", async () => {
    const { baseUrl } = await startTestServer();

    // Unauthenticated API endpoints must remain 401
    for (const apiPath of ["/api/info", "/api/agents", "/api/briefs", "/api/command-center/overview"]) {
      const res = await fetch(`${baseUrl}${apiPath}`);
      assert.equal(res.status, 401, `Expected ${apiPath} to require auth`);
    }

    // Opt-out check via SAPBOT_WEB_DASHBOARD=0
    assert.equal(isWebDashboardEnabled({ SAPBOT_WEB_DASHBOARD: "0" }), false);
    assert.equal(isWebDashboardEnabled({ SAPBOT_WEB_DASHBOARD: "false" }), false);
    assert.equal(isWebDashboardEnabled({ SAPBOT_WEB_DASHBOARD: "1" }), true);
    assert.equal(isWebDashboardEnabled({}), true);

    process.env.SAPBOT_WEB_DASHBOARD = "0";
    const disabledRes = await fetch(`${baseUrl}/`);
    assert.notEqual(disabledRes.status, 200);
  });

  it("25A2-1: fixes overview unwrapping, approval boolean payload, non-destructive streaming, and v2 console wiring", async () => {
    const { baseUrl, info } = await startTestServer();
    const authHeaders = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    // Verify real /api/descriptor and /api/command-center/overview shapes match dashboard expectations
    const descRes = await fetch(`${baseUrl}/api/descriptor`);
    assert.equal(descRes.status, 200);
    const desc = (await descRes.json()) as Record<string, unknown>;
    assert.equal(typeof desc.name, "string");
    assert.ok(WEB_DASHBOARD_JS.includes("desc.name || desc.hostName"));

    const ovRes = await fetch(`${baseUrl}/api/command-center/overview`, { headers: authHeaders });
    assert.equal(ovRes.status, 200);
    const ovPayload = (await ovRes.json()) as {
      overview?: { agents?: unknown[]; budget?: { spentUsd?: number } };
    };
    assert.ok(Array.isArray(ovPayload.overview?.agents));
    assert.equal(typeof ovPayload.overview?.budget?.spentUsd, "number");

    // Verify P0 overview crash & wrong field fixes in client script
    assert.ok(WEB_DASHBOARD_JS.includes("ovRes && ovRes.overview ? ovRes.overview : ovRes"));
    assert.ok(WEB_DASHBOARD_JS.includes("ov?.budget?.spentUsd"));
    assert.doesNotMatch(WEB_DASHBOARD_JS, /usageSummary30d/);

    // Verify P0 approval fix: uses approved: true / false (never legacy { decision })
    assert.doesNotMatch(WEB_DASHBOARD_JS, /\{\s*interactionId,\s*decision\s*\}/);
    assert.ok(WEB_DASHBOARD_JS.includes("approved: true"));
    assert.ok(WEB_DASHBOARD_JS.includes("approved: false"));
    assert.ok(WEB_DASHBOARD_JS.includes('req.kind === "request_api_key"'));
    assert.ok(WEB_DASHBOARD_JS.includes('req.kind === "ask_user"'));
    assert.ok(WEB_DASHBOARD_JS.includes('req.kind === "ask_ui"'));

    // Verify P0 chat streaming & first-message threadId capture fixes
    assert.ok(WEB_DASHBOARD_JS.includes("res.thread?.id || res.userMessage?.threadId"));
    assert.ok(WEB_DASHBOARD_JS.includes("renderChatMessagesOnly()"));
    assert.ok(WEB_DASHBOARD_JS.includes("streamingByThread"));

    // Verify Web Console v2 capabilities (Markdown/a2ui, threads, abort, attachments, brief schedule, mobile drawer)
    for (const token of [
      "renderRichContent",
      "renderA2UiCard",
      "/api/attachments/stage",
      "/api/media?download=1&path=",
      "/api/briefs/config",
      "/abort",
      "menu-toggle-btn",
      "sidebar-backdrop",
    ]) {
      assert.ok(
        WEB_DASHBOARD_JS.includes(token) || WEB_DASHBOARD_HTML.includes(token),
        `Expected Web Console v2 to include ${token}`,
      );
    }
  });
});
