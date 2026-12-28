import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  type BrowserControlState,
  type BrowserFrameResult,
  type BrowserRecordedAction,
  type BrowserRecorderStopResult,
  type BrowserViewerInput,
  DEFAULT_MAC_NODE_CONFIG,
  type MacNodeConfig,
  WsServerEventSchema,
} from "@sapbot/contracts";
import { WebSocket } from "ws";
import {
  buildBrowserRecorderInjectionScript,
  buildPlaywrightScriptFromActions,
  HostBridgeServer,
  MacNodeLocalWorker,
  SapBotDatabase,
  SapBotOrchestrator,
  sanitizeBrowserRecordedActions,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function createTestServer(mode: "local" | "vps" = "vps") {
  const root = makeTempDir(`sapbot-p3a-${mode}-`);
  const dbPath = path.join(root, "sapbot.db");
  const db = new SapBotDatabase(dbPath, { vaultKeyFilePath: `${dbPath}.vault-key` });
  const workspaceManager = new WorkspaceManager(path.join(root, "SapBot"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    routinePollMs: 0,
    mode,
    version: "0.3.0-test",
  });
  orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
  const bridge = new HostBridgeServer({
    orchestrator,
    host: "127.0.0.1",
    port: 0,
    mode,
    version: "0.3.0-test",
  });
  const info = await bridge.start();
  const baseUrl = `http://127.0.0.1:${info.port}`;
  const wsUrl = `ws://127.0.0.1:${info.port}`;

  return {
    db,
    workspaceManager,
    orchestrator,
    bridge,
    info,
    baseUrl,
    wsUrl,
    cleanup: async () => {
      await bridge.stop();
      await orchestrator.disposeAsync();
      db.close();
    },
  };
}

describe("Phase 3A VPS Remote Parity Backend", () => {
  it("generates Playwright recorder script and sanitizes DOM recorder payloads", () => {
    const script = buildBrowserRecorderInjectionScript();
    assert.ok(script.includes("__sapbotRecorderInstalled"));
    assert.ok(script.includes("__sapbotDrainRecorded"));
    assert.ok(script.includes("__sapbotStopRecorder"));

    const sanitized = sanitizeBrowserRecordedActions([
      {
        id: "rec-1",
        kind: "navigate",
        url: "https://example.com/login",
        selector: null,
        value: null,
        timestamp: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "rec-2",
        kind: "type",
        selector: "#email",
        url: "https://example.com/login",
        value: "owner@sapbot.dev",
        timestamp: "2026-01-01T00:00:01.000Z",
      },
      {
        id: "rec-3",
        kind: "click",
        selector: '[data-testid="submit-btn"]',
        url: "https://example.com/login",
        value: null,
        timestamp: "2026-01-01T00:00:02.000Z",
      },
      {
        id: "bad-js-url",
        kind: "navigate",
        url: "javascript:alert(1)",
        selector: null,
        value: null,
      },
      {
        id: "bad-kind",
        kind: "unknown",
        selector: "#x",
      },
    ]);
    assert.equal(sanitized.length, 3);

    const pwScript = buildPlaywrightScriptFromActions(sanitized, "https://example.com/login");
    assert.ok(pwScript.includes('import { test } from "@playwright/test";'));
    assert.ok(pwScript.includes('await page.goto("https://example.com/login");'));
    assert.ok(pwScript.includes('await page.locator("#email").first().fill("owner@sapbot.dev");'));
    assert.ok(pwScript.includes('await page.locator("[data-testid=\\"submit-btn\\"]").first().click();'));
  });

  it("exposes browser takeover, recorder, frame, viewer input (with Admin PIN gate), voice status, and browser.state.updated WS events", async () => {
    const srv = await createTestServer("vps");
    const adminPin = "432109";

    let takeoverActive = false;
    let recording = false;
    const recordedActions: BrowserRecordedAction[] = [];
    const dispatchedInputs: BrowserViewerInput[] = [];

    const buildState = (): BrowserControlState => ({
      open: true,
      url: "https://example.com/app",
      title: "Example App",
      loading: false,
      activeTabId: "vps-tab-1",
      pipTabId: null,
      engine: "playwright-chromium",
      headless: true,
      tabs: [
        {
          tabId: "vps-tab-1",
          title: "Example App",
          url: "https://example.com/app",
          loading: false,
          canGoBack: true,
          canGoForward: false,
          profileId: "default",
          takeoverActive,
          pipOpen: false,
          recording,
          recordedActions: [...recordedActions],
        },
      ],
    });

    srv.orchestrator.setBrowserControlHandlers({
      setTakeover: async (enabled) => {
        takeoverActive = enabled;
        const state = buildState();
        srv.orchestrator.notifyBrowserStateUpdated(state);
        return state;
      },
      startRecorder: async () => {
        recording = true;
        recordedActions.splice(0, recordedActions.length, {
          id: "rec-nav-1",
          kind: "navigate",
          selector: null,
          url: "https://example.com/app",
          value: null,
          timestamp: "2026-01-01T00:00:00.000Z",
        });
        const state = buildState();
        srv.orchestrator.notifyBrowserStateUpdated(state);
        return state;
      },
      stopRecorder: async (tabId): Promise<BrowserRecorderStopResult> => {
        recording = false;
        recordedActions.push({
          id: "rec-click-1",
          kind: "click",
          selector: "#save",
          url: "https://example.com/app",
          value: null,
          timestamp: "2026-01-01T00:00:02.000Z",
        });
        const state = buildState();
        srv.orchestrator.notifyBrowserStateUpdated(state);
        return {
          tabId: tabId ?? "vps-tab-1",
          actions: [...recordedActions],
          playwrightScript: buildPlaywrightScriptFromActions(recordedActions, "https://example.com/app"),
        };
      },
      captureFrame: async (): Promise<BrowserFrameResult> => ({
        dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
        width: 1280,
        height: 800,
        url: "https://example.com/app",
        title: "Example App",
        state: buildState(),
      }),
      dispatchInput: async (_tabId, input) => {
        dispatchedInputs.push(input);
        return { ok: true, state: buildState() };
      },
    });

    try {
      // Configure Admin PIN
      const pinRes = await fetch(`${srv.baseUrl}/api/admin/pin`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${srv.info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ pin: adminPin }),
      });
      assert.equal(pinRes.status, 200);

      // Connect WebSocket client to capture browser.state.updated broadcasts
      const wsEvents: Array<ReturnType<typeof WsServerEventSchema.parse>> = [];
      const ws = new WebSocket(`${srv.wsUrl}/ws`, {
        headers: { Authorization: `Bearer ${srv.info.token}` },
      });
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });
      ws.on("message", (raw) => {
        const parsed = WsServerEventSchema.safeParse(JSON.parse(raw.toString()));
        if (parsed.success) {
          wsEvents.push(parsed.data);
        }
      });

      try {
        const authHeaders = {
          Authorization: `Bearer ${srv.info.token}`,
          "Content-Type": "application/json",
        };
        const pinHeaders = {
          ...authHeaders,
          "X-SapBot-Admin-Pin": adminPin,
        };

        // 1. Mutations reject without Admin PIN
        for (const [route, payload] of [
          ["/api/browser/takeover", { enabled: true }],
          ["/api/browser/recorder/start", { tabId: "vps-tab-1" }],
          ["/api/browser/recorder/stop", { tabId: "vps-tab-1" }],
          ["/api/browser/input", { type: "mouse", action: "click", x: 100, y: 200 }],
        ] as const) {
          const blockedRes = await fetch(`${srv.baseUrl}${route}`, {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify(payload),
          });
          assert.equal(blockedRes.status, 403, `${route} should require Admin PIN`);
          const errBody = (await blockedRes.json()) as { error?: string };
          assert.match(errBody.error ?? "", /admin pin/i);
        }

        // 2. GET /api/browser/frame works without Admin PIN
        const frameRes = await fetch(`${srv.baseUrl}/api/browser/frame?tabId=vps-tab-1`, {
          headers: { Authorization: `Bearer ${srv.info.token}` },
        });
        assert.equal(frameRes.status, 200);
        const frameJson = (await frameRes.json()) as BrowserFrameResult;
        assert.ok(frameJson.dataUrl.startsWith("data:image/jpeg;base64,"));
        assert.equal(frameJson.width, 1280);
        assert.equal(frameJson.height, 800);
        assert.equal(frameJson.url, "https://example.com/app");
        assert.equal(frameJson.state.activeTabId, "vps-tab-1");

        // 3. GET /api/voice/status returns orchestrator voice status
        const voiceRes = await fetch(`${srv.baseUrl}/api/voice/status`, {
          headers: { Authorization: `Bearer ${srv.info.token}` },
        });
        assert.equal(voiceRes.status, 200);
        const voiceJson = (await voiceRes.json()) as {
          speakerMuted: boolean;
          whisperServerReady: boolean;
          whisperCliAvailable: boolean;
          activeSpeech: boolean;
        };
        assert.equal(typeof voiceJson.speakerMuted, "boolean");
        assert.equal(typeof voiceJson.whisperServerReady, "boolean");
        assert.equal(typeof voiceJson.whisperCliAvailable, "boolean");
        assert.equal(typeof voiceJson.activeSpeech, "boolean");

        // 4. Takeover toggle with Admin PIN
        const takeoverRes = await fetch(`${srv.baseUrl}/api/browser/takeover`, {
          method: "POST",
          headers: pinHeaders,
          body: JSON.stringify({ enabled: true, tabId: "vps-tab-1" }),
        });
        assert.equal(takeoverRes.status, 200);
        const takeoverJson = (await takeoverRes.json()) as { state: BrowserControlState };
        assert.equal(takeoverJson.state.tabs[0]?.takeoverActive, true);

        // 5. Recorder start + stop with Admin PIN
        const recStartRes = await fetch(`${srv.baseUrl}/api/browser/recorder/start`, {
          method: "POST",
          headers: pinHeaders,
          body: JSON.stringify({ tabId: "vps-tab-1" }),
        });
        assert.equal(recStartRes.status, 200);
        const recStartJson = (await recStartRes.json()) as { state: BrowserControlState };
        assert.equal(recStartJson.state.tabs[0]?.recording, true);

        const recStopRes = await fetch(`${srv.baseUrl}/api/browser/recorder/stop`, {
          method: "POST",
          headers: pinHeaders,
          body: JSON.stringify({ tabId: "vps-tab-1" }),
        });
        assert.equal(recStopRes.status, 200);
        const recStopJson = (await recStopRes.json()) as BrowserRecorderStopResult;
        assert.equal(recStopJson.tabId, "vps-tab-1");
        assert.equal(recStopJson.actions.length, 2);
        assert.ok(recStopJson.playwrightScript.includes('await page.locator("#save").first().click();'));

        // 6. Browser viewer input validation & dispatch
        const invalidInputRes = await fetch(`${srv.baseUrl}/api/browser/input`, {
          method: "POST",
          headers: pinHeaders,
          body: JSON.stringify({ type: "mouse", action: "unknown", x: 1, y: 2 }),
        });
        assert.equal(invalidInputRes.status, 400);

        const mouseInputRes = await fetch(`${srv.baseUrl}/api/browser/input`, {
          method: "POST",
          headers: pinHeaders,
          body: JSON.stringify({
            type: "mouse",
            tabId: "vps-tab-1",
            action: "click",
            x: 320,
            y: 240,
            button: "left",
          }),
        });
        assert.equal(mouseInputRes.status, 200);

        const keyInputRes = await fetch(`${srv.baseUrl}/api/browser/input`, {
          method: "POST",
          headers: pinHeaders,
          body: JSON.stringify({
            type: "key",
            tabId: "vps-tab-1",
            action: "press",
            key: "Enter",
            modifiers: ["Shift"],
          }),
        });
        assert.equal(keyInputRes.status, 200);
        assert.equal(dispatchedInputs.length, 2);

        // 7. WS client received browser.state.updated events
        await new Promise((r) => setTimeout(r, 40));
        const browserEvents = wsEvents.filter((e) => e.type === "browser.state.updated");
        assert.ok(browserEvents.length >= 3);
      } finally {
        ws.close();
      }
    } finally {
      await srv.cleanup();
    }
  });

  it("relays orchestrator.queryAppleApp through Mac Node in vps mode and returns clear errors when offline or disabled", async () => {
    const srv = await createTestServer("vps");
    try {
      // 1. Offline Mac Node -> descriptive error
      const offlineRes = await srv.orchestrator.queryAppleApp({
        app: "Notes",
        action: "list",
        limit: 5,
      });
      assert.equal(offlineRes.ok, false);
      assert.equal(offlineRes.app, "Notes");
      assert.equal(offlineRes.error, "Apple Apps requires Local Mac or a connected Mac Node.");

      // 2. Connected Mac Node with allowAppleAutomation=false -> respects access rule error
      const worker = new MacNodeLocalWorker({
        getConfig: () => config,
        sharedRoot: srv.workspaceManager.sharedRoot,
        connectors: {
          queryAppleApp: async (input) => ({
            ok: true,
            app: input.app,
            output: JSON.stringify([{ title: "Quarterly Plan" }]),
            error: null,
          }),
        },
      });

      let config: MacNodeConfig = {
        ...DEFAULT_MAC_NODE_CONFIG,
        enabled: true,
        mode: "scoped",
        allowAppleAutomation: false,
      };
      srv.orchestrator.macNodeHub.attachDirectWorker(worker, config);

      const deniedRes = await srv.orchestrator.queryAppleApp({
        app: "Notes",
        action: "list",
        limit: 5,
      });
      assert.equal(deniedRes.ok, false);
      assert.match(deniedRes.error ?? "", /Apple Apps automation is disabled/i);

      // 3. Connected Mac Node with allowAppleAutomation=true -> relays and returns Mac result
      config = {
        ...config,
        allowAppleAutomation: true,
      };
      srv.orchestrator.macNodeHub.updateDirectConfig(config);

      const okRes = await srv.orchestrator.queryAppleApp({
        app: "Notes",
        action: "search",
        query: "Quarterly",
        limit: 3,
      });
      assert.equal(okRes.ok, true);
      assert.equal(okRes.app, "Notes");
      assert.ok(okRes.output.includes("Quarterly Plan"));
      assert.equal(okRes.error, null);
    } finally {
      await srv.cleanup();
    }
  });
});
