import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { ReadinessDiagnosticsSummarySchema } from "@sapbot/contracts";
import { buildReadinessDiagnostics, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { WEB_DASHBOARD_JS } from "./server/web-dashboard.js";

const tempDirs: string[] = [];

function makeHarness() {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-readiness-sb006-")));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  return { dir, ws, db };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SB-006: Enriched capability readiness diagnostics across Core and Hosted Web Console", () => {
  it("reports Computer Use readiness, Web Search config, and cached connector status without live paid calls or leaking secrets", () => {
    const { db, ws } = makeHarness();
    try {
      const { agent } = db.createAgent({
        name: "VpsOperator",
        role: "Automation",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: ws.ensureAgentWorkspace("VpsOperator", "ag-1"),
        permissionMode: "turbo",
      });
      db.updateAgent({ id: agent.id, computerUse: true });

      // Configure explicit SearXNG without URL (should report needs_config / misconfigured)
      db.updateServerSettings({
        webSearchProvider: "searxng",
        webSearchFallbackPolicy: "strict",
        webSearchSearxngUrl: "",
      });

      // Configure GitHub connector with token (token must NEVER appear in readiness details)
      db.saveConnectorConfig("github", {
        token: "ghp_super_secret_never_leak_12345",
        login: "rizky-test",
        name: "Rizky",
      });

      const summary = buildReadinessDiagnostics({
        db,
        workspaceManager: ws,
        providers: [
          {
            id: "openai",
            displayName: "OpenAI",
            transport: "openai-api",
            authMethod: "api-key",
            available: true,
            configured: true,
            binaryPath: null,
            version: null,
            note: null,
            models: ["gpt-4o"],
            defaultModel: "gpt-4o",
            supportsCustomBaseUrl: true,
          },
        ],
        hostMode: "vps",
        macNodeConnected: false,
        macNodeMode: null,
        computerUseStatus: {
          enabled: true,
          ready: false,
          reason: "display_unavailable",
          platform: "linux",
          display: ":99",
          driverAvailable: true,
          displayAvailable: false,
          actionableMessage: "Linux X11 display (:99) is unavailable. Start Xvfb.",
        },
        env: {},
      });

      const parsed = ReadinessDiagnosticsSummarySchema.parse(summary);
      assert.ok(parsed.hostCapabilities && parsed.hostCapabilities.length >= 3);

      const serialized = JSON.stringify(parsed);
      assert.equal(serialized.includes("ghp_super_secret_never_leak_12345"), false);

      const cuaCap = parsed.hostCapabilities.find((c) => c.id === "computer_use");
      assert.equal(cuaCap?.status, "needs_config");
      assert.equal(cuaCap?.reason, "display_unavailable");
      assert.ok(cuaCap?.checkedAt);

      const searchCap = parsed.hostCapabilities.find((c) => c.id === "web_search");
      assert.equal(searchCap?.status, "needs_config");
      assert.equal(searchCap?.reason, "misconfigured");

      const ghCap = parsed.hostCapabilities.find((c) => c.id === "connector:github");
      assert.equal(ghCap?.status, "ready");
      assert.ok(ghCap?.detail.includes("@rizky-test"));

      // Agent with computerUse=true receives a dedicated computer_use blocker
      const agentReport = parsed.agents.find((a) => a.agentId === agent.id);
      assert.ok(agentReport);
      const agentCuaCheck = agentReport.checks.find((c) => c.area === "computer_use");
      assert.equal(agentCuaCheck?.status, "needs_config");
      assert.equal(agentReport.status, "needs_config");
    } finally {
      db.close();
    }
  });

  it("wires ComputerUseController status inside orchestrator.getReadinessDiagnostics and exposes strict-CSP readiness UI in Hosted Web Console", async () => {
    const { db, ws } = makeHarness();
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      mode: "local",
      routinePollMs: 0,
    });
    try {
      const readiness = await orchestrator.getReadinessDiagnostics({ forceRefresh: false });
      const parsed = ReadinessDiagnosticsSummarySchema.parse(readiness);
      assert.ok(parsed.hostCapabilities?.some((c) => c.id === "computer_use"));
      assert.ok(parsed.hostCapabilities?.some((c) => c.id === "web_search"));

      const js = WEB_DASHBOARD_JS;
      assert.ok(js.includes("/api/readiness"));
      assert.ok(js.includes("overview-readiness-card"));
      assert.ok(js.includes("Capability Readiness"));
      assert.equal(js.includes(".innerHTML"), false);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });
});
