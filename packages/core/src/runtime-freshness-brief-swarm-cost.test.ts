import assert from "node:assert/strict";
import { mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { estimateHistoryEntryTokens, selectHistoryMessagesForContext } from "./providers/history-window.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { DailyBriefService } from "./services/daily-brief-service.js";
import { reindexKnowledgeBase, searchKnowledgeBase } from "./services/knowledge-rag-service.js";
import { SwarmService } from "./services/swarm-service.js";
import { describeModelCostEstimate } from "./storage/account-pool-store.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function withTempEnv<T>(fn: (ctx: { dir: string; db: SapBotDatabase; wm: WorkspaceManager }) => Promise<T>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-p4-runtime-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const wm = new WorkspaceManager(path.join(dir, "workspaces"));
  return fn({ dir, db, wm }).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("RAG freshness, Daily Brief retries/tool isolation, Swarm partial status, context window, and cost parity", () => {
  it("immediately refreshes or drops RAG citations after source edit or deletion without waiting 30s", async () => {
    await withTempEnv(async ({ db, wm }) => {
      const policyFile = path.join(wm.sharedRoot, "kebijakan-jadwal.md");
      writeFileSync(policyFile, "# Jadwal Rilis\nRilis produksi dijadwalkan setiap hari Rabu pukul 10:00.\n");

      await reindexKnowledgeBase({ db, workspaceManager: wm });
      const initialHits = await searchKnowledgeBase({
        db,
        workspaceManager: wm,
        query: "Rabu",
      });
      assert.equal(initialHits.length > 0, true);
      assert.ok(initialHits[0]?.excerpt.includes("Rabu"));

      // Edit file immediately (bump mtime by +2s so filesystem granularity always detects change)
      writeFileSync(
        policyFile,
        "# Jadwal Rilis\nRilis produksi dipindahkan ke hari Kamis sore setelah evaluasi.\n",
      );
      const future = new Date(Date.now() + 2000);
      utimesSync(policyFile, future, future);

      const afterEditOld = await searchKnowledgeBase({
        db,
        workspaceManager: wm,
        query: "Rabu",
      });
      assert.equal(
        afterEditOld.some((h) => h.excerpt.includes("Rabu")),
        false,
      );

      const afterEditNew = await searchKnowledgeBase({
        db,
        workspaceManager: wm,
        query: "Kamis",
      });
      assert.equal(
        afterEditNew.some((h) => h.excerpt.includes("Kamis")),
        true,
      );

      // Delete file immediately
      unlinkSync(policyFile);
      const afterDelete = await searchKnowledgeBase({
        db,
        workspaceManager: wm,
        query: "Kamis",
      });
      assert.equal(afterDelete.length, 0);
    });
  });

  it("retries failed Daily Brief deliveries without duplicating briefs and disables tools during synthesis", async () => {
    await withTempEnv(async ({ db, wm }) => {
      const observedToolStates: Array<{ disableTools: boolean; hasExecuteTool: boolean }> = [];
      const registry = new ProviderRegistry();
      const baseDriver = registry.getDriver("openai");
      registry.getDriver = () => ({
        id: baseDriver.id,
        checkAvailability: baseDriver.checkAvailability.bind(baseDriver),
        async *runTurn(_descriptor, input) {
          observedToolStates.push({
            disableTools: Boolean(input.disableTools),
            hasExecuteTool: typeof input.executeTool === "function",
          });
          yield { type: "text-delta", text: "- Prioritaskan verifikasi rilis." };
        },
      });
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm, registry });
      const chief = orchestrator.createAgent({
        name: "Chief",
        role: "Chief of Staff",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Summarize telemetry.",
        permissionMode: "turbo",
      });

      const bridge = db.createMessagingBridge({
        name: "Ops Telegram",
        platform: "telegram",
        targetType: "agent",
        targetId: chief.id,
        botToken: "synthetic-token",
        allowedChatId: "12345",
        allowedSenders: [],
        enabled: true,
      });

      let bridgeOnline = false;
      let bridgeSendCount = 0;
      let inboxSendCount = 0;

      const briefService = new DailyBriefService({
        db,
        bridgeManager: {
          sendOutbound: async () => {
            if (!bridgeOnline) return { ok: false, error: "offline" };
            bridgeSendCount += 1;
            return { ok: true };
          },
        } as unknown as ConstructorParameters<typeof DailyBriefService>[0]["bridgeManager"],
        notificationService: {
          notify: async () => {
            inboxSendCount += 1;
          },
        } as unknown as ConstructorParameters<typeof DailyBriefService>[0]["notificationService"],
        emit: () => {},
        listPendingInteractions: () => [],
        isEstopEngaged: () => false,
        runQuickPrompt: (agentId, prompt, options) =>
          orchestrator.runQuickPrompt(agentId, prompt, [], {
            disableTools: options?.disableTools ?? true,
            minimalContext: options?.minimalContext ?? true,
            nonInteractive: options?.nonInteractive ?? true,
            internalSystemCall: options?.internalSystemCall ?? true,
          }),
      });

      db.dailyBriefs.updateConfig({
        enabled: true,
        hour: 8,
        minute: 0,
        timezone: "UTC",
        chiefAgentId: chief.id,
        deliverToInbox: true,
        deliverToBridgeIds: [bridge.id],
      });

      const tick1Time = new Date("2026-12-27T08:05:00.000Z");
      const first = await briefService.checkScheduledBrief(tick1Time);
      assert.ok(first);
      assert.equal(first.deliveredInbox, true);
      assert.deepEqual(first.deliveredBridges, []);
      assert.equal(inboxSendCount, 1);
      assert.equal(bridgeSendCount, 0);
      assert.equal(briefService.getConfig().lastScheduledDateKey, null);
      assert.equal(observedToolStates.length, 1);
      assert.equal(observedToolStates[0]?.disableTools, true);
      assert.equal(observedToolStates[0]?.hasExecuteTool, false);

      // Bridge comes back online 4 minutes later: same brief is reused, inbox not duplicated, bridge delivered once
      bridgeOnline = true;
      const tick2Time = new Date("2026-12-27T08:09:00.000Z");
      const second = await briefService.checkScheduledBrief(tick2Time);
      assert.ok(second);
      assert.equal(second.id, first.id);
      assert.equal(inboxSendCount, 1);
      assert.equal(bridgeSendCount, 1);
      assert.equal(second.deliveredBridges.length, 1);
      assert.equal(briefService.getConfig().lastScheduledDateKey, "2026-12-27");
      assert.equal(db.dailyBriefs.listBriefs(10).length, 1);

      // Third tick same day is a no-op
      const third = await briefService.checkScheduledBrief(new Date("2026-12-27T08:15:00.000Z"));
      assert.equal(third, null);
      assert.equal(bridgeSendCount, 1);

      await orchestrator.dispose();
    });
  });

  it("reports partial Swarm completion with balanced per-worker digests and retries only failed workers", async () => {
    await withTempEnv(async ({ db, wm }) => {
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm });
      const coord = orchestrator.createAgent({
        name: "Coord",
        role: "Coordinator",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Coordinate.",
        permissionMode: "ask",
      });
      const workerA = orchestrator.createAgent({
        name: "WorkerA",
        role: "Specialist A",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Work A.",
        permissionMode: "ask",
      });
      const workerB = orchestrator.createAgent({
        name: "WorkerB",
        role: "Specialist B",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Work B.",
        permissionMode: "ask",
      });

      let workerACalls = 0;
      let workerBCalls = 0;
      let synthPromptSeen = "";

      const swarm = new SwarmService({
        db,
        runQuickPrompt: async (agentId, prompt) => {
          if (agentId === workerA.id) {
            workerACalls += 1;
            return `ALPHA_DONE ${"A".repeat(15_000)}`;
          }
          if (agentId === workerB.id) {
            workerBCalls += 1;
            if (workerBCalls === 1) throw new Error("Worker B timed out");
            return "BETA_RECOVERED";
          }
          synthPromptSeen = prompt;
          return "Executive digest complete.";
        },
      });

      const created = await swarm.launchSwarm({
        title: "Report Swarm",
        goal: "Ship report",
        coordinatorAgentId: coord.id,
        workers: [
          { agentId: workerA.id, name: "WorkerA", taskBrief: "Draft A", workspaceMode: "inherit" },
          { agentId: workerB.id, name: "WorkerB", taskBrief: "Draft B", workspaceMode: "inherit" },
        ],
      });

      // Wait for initial execution to settle
      for (let i = 0; i < 40; i += 1) {
        const cur = db.swarms.getSwarmDetail(created.id);
        if (cur && cur.status !== "running") break;
        await new Promise((r) => setTimeout(r, 15));
      }

      const afterFirst = db.swarms.getSwarmDetail(created.id);
      assert.ok(afterFirst);
      assert.ok(afterFirst.summary?.includes("Partial completion (1/2 succeeded, 1 failed: WorkerB)"));
      assert.ok(synthPromptSeen.includes("Worker B timed out"), "Coordinator must still see WorkerB failure");
      assert.equal(workerACalls, 1);
      assert.equal(workerBCalls, 1);

      // Retry only failed workers: WorkerA is NOT re-run, WorkerB succeeds
      const afterRetry = await swarm.retryFailedWorkers(created.id);
      assert.ok(afterRetry);
      assert.equal(workerACalls, 1);
      assert.equal(workerBCalls, 2);
      assert.equal(
        afterRetry.workers.every((w) => w.status === "completed"),
        true,
      );
      assert.equal(afterRetry.summary?.includes("Partial completion"), false);

      await orchestrator.dispose();
    });
  });

  it("caps jumbo, emoji, and CJK messages strictly inside the context token budget", () => {
    const jumboHistory = Array.from({ length: 8 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Turn ${i + 1}: ${"日本語テスト🚀".repeat(2500)}`,
    }));

    const selected = selectHistoryMessagesForContext(jumboHistory, {
      maxContextTokens: 16_000,
      reservedTokens: 3_520,
    });
    const totalTokens = selected.reduce((sum, entry) => sum + estimateHistoryEntryTokens(entry), 0);
    assert.ok(selected.length >= 1);
    assert.ok(totalTokens <= 12_480, `Expected <= 12480 tokens, got ${totalTokens}`);
    assert.ok(selected.some((e) => e.content.includes("truncated from")));
  });

  it("includes serialized history in fallback token estimates and aligns subscription budget guards with zero cost", async () => {
    await withTempEnv(async ({ db, wm }) => {
      // Unknown pricing vs local vs subscription distinction
      assert.equal(
        describeModelCostEstimate("openrouter", "unknown-custom-model", 10_000, 1_000, "api-key")
          .pricingStatus,
        "unknown",
      );
      assert.equal(
        describeModelCostEstimate("ollama", "llama3", 10_000, 1_000, "local").pricingStatus,
        "free-local",
      );
      assert.equal(
        describeModelCostEstimate("anthropic", "claude-sonnet-4-6", 10_000, 1_000, "subscription")
          .pricingStatus,
        "included-subscription",
      );

      let mode: "no-usage" | "heavy-usage" = "no-usage";
      const registry = new ProviderRegistry();
      const baseDriver = registry.getDriver("anthropic");
      registry.getDriver = () => ({
        id: baseDriver.id,
        checkAvailability: baseDriver.checkAvailability.bind(baseDriver),
        async *runTurn() {
          if (mode === "heavy-usage") {
            yield { type: "usage", inputTokens: 50_000, outputTokens: 2_000, model: "claude-sonnet-4-6" };
          }
          yield { type: "text-delta", text: "Done." };
        },
      });
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm, registry });
      const subAccount = db.createProviderAccount({
        providerId: "anthropic",
        label: "Claude Pro Sub",
        authType: "subscription",
        apiKey: "sub-session-token",
        activate: true,
        priority: 0,
      });
      db.updateServerSettings({
        budgetHardStopEnabled: true,
        dailyBudgetUsd: 0.1,
      });
      const agent = orchestrator.createAgent({
        name: "BudgetAgent",
        role: "Assistant",
        accent: "violet",
        providerId: "anthropic",
        model: "claude-sonnet-4-6",
        systemPrompt: "Helpful.",
        permissionMode: "ask",
        preferredAccountId: subAccount.id,
      });

      // 1. Without provider usage metadata, 50k chars of history increases estimated inputTokens significantly
      const shortOut = await orchestrator.runQuickPrompt(agent.id, "Short check", []);
      assert.equal(shortOut, "Done.");
      const longOut = await orchestrator.runQuickPrompt(agent.id, "Short check", [
        { role: "user", content: "H".repeat(50_000) },
      ]);
      assert.equal(longOut, "Done.");

      const events = db.getUsageSummary(1).recentRecords.filter((r) => r.agentId === agent.id);
      assert.ok(events.length >= 2);
      const longEvt = events[0];
      const shortEvt = events[1];
      assert.ok(longEvt && shortEvt);
      assert.ok(
        longEvt.inputTokens > shortEvt.inputTokens + 10_000,
        `Expected long history tokens (${longEvt.inputTokens}) >> short (${shortEvt.inputTokens})`,
      );

      // 2. With heavy usage on a subscription account ($0 cost), hard budget guard ($0.10) must NOT abort
      mode = "heavy-usage";
      const subResult = await orchestrator.runQuickPrompt(agent.id, "Heavy sub turn", []);
      assert.equal(subResult, "Done.");

      // 3. Same heavy usage on a paid api-key account MUST still be blocked by the $0.10 guard
      const apiAccount = db.createProviderAccount({
        providerId: "anthropic",
        label: "Paid API Key",
        authType: "api-key",
        apiKey: "sk-ant-synthetic",
        activate: true,
        priority: 0,
      });
      const apiAgent = orchestrator.createAgent({
        name: "ApiBudgetAgent",
        role: "Assistant",
        accent: "rose",
        providerId: "anthropic",
        model: "claude-sonnet-4-6",
        systemPrompt: "Helpful.",
        permissionMode: "ask",
        preferredAccountId: apiAccount.id,
      });
      await assert.rejects(
        () => orchestrator.runQuickPrompt(apiAgent.id, "Heavy API turn", []),
        /aborted|budget/i,
      );

      await orchestrator.dispose();
    });
  });
});
