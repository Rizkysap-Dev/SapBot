import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  type Agent,
  DEFAULT_SERVER_SETTINGS,
  type ProviderDescriptor,
  type ServerSettings,
  type WsServerEvent,
} from "@sapbot/contracts";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { ProviderRegistry } from "./providers/registry.js";
import { evaluateThreeLevelBudgets } from "./runtime/budget-guard.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 16C — 3-Level Budgets, Mid-Turn Cost Circuit Breaker & Enhanced Usage Analytics", () => {
  it("evaluates Server Daily/Monthly, Project/Workflow, Agent Daily/Monthly, and Mid-Turn Circuit Breaker cleanly", () => {
    const baseAgent = {
      id: "ag-1",
      name: "Analyst",
      dailyBudgetUsd: 5,
      monthlyBudgetUsd: 50,
      budgetWarnPercent: 80,
      budgetHardStopEnabled: true,
    } as Agent;

    const baseServer: ServerSettings = {
      ...DEFAULT_SERVER_SETTINGS,
      dailyBudgetUsd: 20,
      monthlyBudgetUsd: 200,
      maxTurnCostUsd: 1.5,
      budgetWarnPercent: 80,
      budgetHardStopEnabled: true,
    };

    // 1. Healthy state
    const okEval = evaluateThreeLevelBudgets({
      agent: baseAgent,
      serverSettings: baseServer,
      periodMonth: "2026-12",
      periodDay: "2026-12-20",
      serverMonthlySpentUsd: 10,
      serverDailySpentUsd: 2,
      agentMonthlySpentUsd: 4,
      agentDailySpentUsd: 1,
      inFlightTurnCostUsd: 0.2,
    });
    assert.equal(okEval.blocked, false);
    assert.equal(okEval.alerts.length, 0);

    // 2. Mid-turn circuit breaker trips immediately when in-flight cost hits maxTurnCostUsd
    const breakerEval = evaluateThreeLevelBudgets({
      agent: baseAgent,
      serverSettings: { ...baseServer, budgetHardStopEnabled: false },
      periodMonth: "2026-12",
      periodDay: "2026-12-20",
      serverMonthlySpentUsd: 10,
      serverDailySpentUsd: 2,
      agentMonthlySpentUsd: 4,
      agentDailySpentUsd: 1,
      inFlightTurnCostUsd: 1.75,
    });
    assert.equal(breakerEval.blocked, true);
    assert.equal(breakerEval.blockScope, "turn_circuit_breaker");
    assert.match(breakerEval.blockReason ?? "", /circuit breaker/i);

    // 3. Project budget cap hard-stop
    const projEval = evaluateThreeLevelBudgets({
      agent: baseAgent,
      serverSettings: baseServer,
      periodMonth: "2026-12",
      periodDay: "2026-12-20",
      serverMonthlySpentUsd: 10,
      serverDailySpentUsd: 2,
      agentMonthlySpentUsd: 4,
      agentDailySpentUsd: 1,
      project: { id: "proj-1", name: "Affiliate Q4", budgetUsd: 10, spentUsd: 10.5 },
    });
    assert.equal(projEval.blocked, true);
    assert.equal(projEval.blockScope, "project");
    assert.match(projEval.blockReason ?? "", /Affiliate Q4/);

    // 4. Agent daily budget hard-stop
    const agentDailyEval = evaluateThreeLevelBudgets({
      agent: baseAgent,
      serverSettings: baseServer,
      periodMonth: "2026-12",
      periodDay: "2026-12-20",
      serverMonthlySpentUsd: 10,
      serverDailySpentUsd: 5.5,
      agentMonthlySpentUsd: 5.5,
      agentDailySpentUsd: 5.1,
    });
    assert.equal(agentDailyEval.blocked, true);
    assert.equal(agentDailyEval.blockScope, "agent_daily");
  });

  it("tracks per-model, per-project, and per-workflow usage in SQLite v34, enforces workflow budget caps, and safely exports CSV/JSON", async () => {
    const dir = makeTempDir("sapbot-wave16c-analytics-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: workspaces, routinePollMs: 0 });

    try {
      orchestrator.updateServerSettings({
        dailyBudgetUsd: 10,
        monthlyBudgetUsd: 100,
        budgetHardStopEnabled: true,
      });

      const { agent, defaultThread } = db.createAgent({
        name: "=FormulaAgent,Inc",
        role: "Researcher",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Test",
        workspacePath: workspaces.ensureAgentWorkspace("formula-agent", "fa-1"),
        permissionMode: "turbo",
        dailyBudgetUsd: 4,
        monthlyBudgetUsd: 40,
      });

      const project = db.createProject({
        name: "Launch Campaign",
        description: "",
        status: "active",
        budgetUsd: 25,
      });
      const wf = orchestrator.createWorkflow({
        name: "Daily Scraper",
        description: "",
        steps: [],
        nodes: [],
        edges: [],
        budgetUsd: 0.05,
      });

      // Record usage tied to project + workflow (gpt-4o: $2.5/1M in, $10/1M out -> 10k in + 5k out = $0.075)
      db.recordUsageEvent({
        agentId: agent.id,
        agentName: agent.name,
        threadId: defaultThread.id,
        providerId: "openai",
        model: "gpt-4o",
        inputTokens: 10_000,
        outputTokens: 5_000,
        durationMs: 1200,
        projectId: project.id,
        workflowId: wf.id,
      });

      const summary = orchestrator.getUsageSummary(30);
      assert.ok(summary.dailyBudget);
      assert.equal(summary.dailyBudget.limitUsd, 10);
      assert.ok(summary.dailyBudget.spentUsd > 0.07);
      assert.equal(summary.agentDailyBudgets?.[agent.id]?.limitUsd, 4);
      assert.equal(summary.projectBudgets?.[project.id]?.limitUsd, 25);
      assert.equal(summary.workflowBudgets?.[wf.id]?.status, "exceeded");
      assert.equal(summary.byModel?.length, 1);
      assert.equal(summary.byModel?.[0]?.model, "gpt-4o");
      assert.equal(summary.byProject?.length, 1);
      assert.equal(summary.byProject?.[0]?.projectName, "Launch Campaign");
      assert.equal(summary.byWorkflow?.length, 1);
      assert.equal(summary.byWorkflow?.[0]?.workflowName, "Daily Scraper");

      // Workflow hard-stop should block running workflow once budgetUsd is exceeded
      await assert.rejects(
        () => orchestrator.runWorkflow(wf.id, "go"),
        /Workflow "Daily Scraper" budget hard-stop reached/,
      );

      // CSV export must neutralize leading `=` formula injection and quote commas
      const csvExport = orchestrator.exportUsageEvents(30, "csv");
      assert.equal(csvExport.recordCount, 1);
      assert.match(csvExport.contentType, /text\/csv/);
      assert.ok(csvExport.content.includes(`"'=FormulaAgent,Inc"`));
      assert.ok(csvExport.content.includes(project.id));
      assert.ok(csvExport.content.includes(wf.id));

      // JSON export round-trip
      const jsonExport = orchestrator.exportUsageEvents(30, "json");
      const parsedJson = JSON.parse(jsonExport.content) as {
        count: number;
        records: Array<{ projectId: string; workflowId: string }>;
      };
      assert.equal(parsedJson.count, 1);
      assert.equal(parsedJson.records[0]?.projectId, project.id);
      assert.equal(parsedJson.records[0]?.workflowId, wf.id);
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("aborts a live turn mid-flight when maxTurnCostUsd circuit breaker trips", async () => {
    const dir = makeTempDir("sapbot-wave16c-breaker-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));

    let capturedSignal: AbortSignal | undefined;
    let yieldedAfterLimit = false;
    const mockDriver: ProviderDriver = {
      id: "openai",
      checkAvailability: async (descriptor: ProviderDescriptor) =>
        ({
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: "mock",
          note: "Mock ready",
        }) as unknown as Awaited<ReturnType<ProviderDriver["checkAvailability"]>>,
      async *runTurn(_descriptor: ProviderDescriptor, input: TurnInput): AsyncGenerator<TurnEvent> {
        capturedSignal = input.signal;
        // 200k input + 100k output on gpt-4o = $0.50 + $1.00 = $1.50 (exceeds $0.50 breaker!)
        yield { type: "usage", inputTokens: 200_000, outputTokens: 100_000, model: "gpt-4o" };
        if (input.signal?.aborted) {
          return;
        }
        yieldedAfterLimit = true;
        yield { type: "text-delta", text: "Should never reach here" };
      },
    };

    const registry = new ProviderRegistry({ openai: mockDriver });
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: workspaces,
      registry,
      routinePollMs: 0,
    });
    const events: WsServerEvent[] = [];
    orchestrator.subscribe((ev) => events.push(ev));

    try {
      orchestrator.updateServerSettings({ maxTurnCostUsd: 0.5 });
      const { agent } = db.createAgent({
        name: "Expensive Bot",
        role: "Tester",
        accent: "rose",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Test",
        workspacePath: workspaces.ensureAgentWorkspace("expensive-bot", "eb-1"),
        permissionMode: "turbo",
      });

      await assert.rejects(
        () => orchestrator.runQuickPrompt(agent.id, "Do expensive work", []),
        /Mid-turn cost circuit breaker tripped|Orchestrator run aborted/i,
      );
      assert.equal(yieldedAfterLimit, false);
      assert.equal(capturedSignal?.aborted, true);
      assert.ok(
        events.some((ev) => ev.type === "budget.alert" && ev.scope === "turn_circuit_breaker"),
        "Expected budget.alert with turn_circuit_breaker scope",
      );
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("serves GET /api/usage/export and enforces Admin PIN when relaxing dailyBudgetUsd or maxTurnCostUsd", async () => {
    const dir = makeTempDir("sapbot-wave16c-http-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: workspaces, routinePollMs: 0 });
    const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });

    try {
      server.setAdminPin("135790");
      orchestrator.updateServerSettings({ dailyBudgetUsd: 5, maxTurnCostUsd: 1 });
      const info = await server.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const authHeaders = {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      };

      // Export CSV via HTTP
      const exportRes = await fetch(`${baseUrl}/api/usage/export?days=7&format=csv`, {
        headers: authHeaders,
      });
      assert.equal(exportRes.status, 200);
      const exportJson = (await exportRes.json()) as {
        export: { filename: string; contentType: string; content: string };
      };
      assert.match(exportJson.export.filename, /^sapbot-usage-7d-.*\.csv$/);
      assert.ok(exportJson.export.content.startsWith("created_at,"));

      // Raising dailyBudgetUsd without Admin PIN must fail closed (403)
      const blockedPatch = await fetch(`${baseUrl}/api/settings/server`, {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({ dailyBudgetUsd: 50 }),
      });
      assert.equal(blockedPatch.status, 403);

      // With Admin PIN it succeeds (200)
      const allowedPatch = await fetch(`${baseUrl}/api/settings/server`, {
        method: "PATCH",
        headers: { ...authHeaders, "x-sapbot-admin-pin": "135790" },
        body: JSON.stringify({ dailyBudgetUsd: 50, maxTurnCostUsd: 2 }),
      });
      assert.equal(allowedPatch.status, 200);
      const updated = (await allowedPatch.json()) as {
        settings: { dailyBudgetUsd: number; maxTurnCostUsd: number };
      };
      assert.equal(updated.settings.dailyBudgetUsd, 50);
      assert.equal(updated.settings.maxTurnCostUsd, 2);
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
    }
  });
});
