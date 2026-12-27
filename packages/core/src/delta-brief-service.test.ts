import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { InteractionRequest } from "@sapbot/contracts";
import { DailyBriefService } from "./services/daily-brief-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Delta Decision Daily Brief (7-day synthetic comparison)", () => {
  it("never misses urgent decisions, flags unreachable bridges as unchecked, and reduces quiet-day interruptions and tokens", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-delta-brief-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const wm = new WorkspaceManager(path.join(dir, "workspaces"));

    try {
      const { agent } = db.createAgent({
        name: "BriefAgent",
        role: "Chief",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Summarize.",
        permissionMode: "ask",
        workspacePath: wm.sharedRoot,
      });

      const proj = db.createProject({
        name: "Client Portal",
        description: "Delivery",
        status: "active",
        budgetUsd: 0,
      });

      const bridge = db.createMessagingBridge({
        platform: "telegram",
        name: "Ops Bot",
        targetType: "agent",
        targetId: agent.id,
        botToken: "tok",
        allowedChatId: "99",
        allowedSenders: [],
        enabled: true,
      });
      db.updateMessagingBridgeStatus(bridge.id, "active", null);

      let pending: InteractionRequest[] = [];
      let llmCalls = 0;

      const service = new DailyBriefService({
        db,
        bridgeManager: {
          sendOutbound: async () => ({ ok: true }),
        } as unknown as ConstructorParameters<typeof DailyBriefService>[0]["bridgeManager"],
        notificationService: {
          notify: async () => {},
        } as unknown as ConstructorParameters<typeof DailyBriefService>[0]["notificationService"],
        emit: () => {},
        listPendingInteractions: () => pending,
        isEstopEngaged: () => false,
        runQuickPrompt: async () => {
          llmCalls += 1;
          return "- Synthesized long delta.";
        },
      });

      db.dailyBriefs.updateConfig({
        enabled: true,
        chiefAgentId: agent.id,
        language: "id",
      });

      // Baseline Day 0 snapshot
      const day0 = await service.generateBrief({
        kind: "morning",
        deliver: false,
        now: new Date("2026-12-20T08:00:00Z"),
      });
      const baselineLlmCalls = llmCalls;

      let deltaNotifications = 0;
      let urgentDecisionsMissed = 0;
      let deltaLlmCalls = 0;
      let prevBrief = day0;

      // Simulate 7 synthetic days:
      // Day 1: quiet (no changes) -> shouldNotify = false
      // Day 2: urgent approval pending -> MUST notify
      // Day 3: quiet again after approval cleared -> shouldNotify = false
      // Day 4: bridge disconnects -> MUST surface "belum diperiksa" (unchecked)
      // Day 5: bridge recovers, 2 grouped open issues added -> MUST notify
      // Day 6: quiet (same 2 open issues) -> shouldNotify = false
      // Day 7: quiet with requireDailyProof = true -> notifies explicitly
      for (let day = 1; day <= 7; day += 1) {
        const now = new Date(`2026-12-${20 + day}T08:00:00Z`);
        pending = [];
        if (day === 2) {
          pending = [
            {
              id: "req-urgent-2",
              kind: "permission",
              agentId: agent.id,
              threadId: "t1",
              messageId: "m1",
              status: "pending",
              toolName: "run_command",
              actionSummary: "Deploy release tag",
              details: "Deploy release tag",
              allowAlways: false,
              createdAt: now.toISOString(),
            },
          ];
        }
        if (day === 4) {
          db.updateMessagingBridgeStatus(bridge.id, "error", "timeout");
        }
        if (day === 5) {
          db.updateMessagingBridgeStatus(bridge.id, "active", null);
          db.createIssue({
            projectId: proj.id,
            title: "Task A",
            description: "",
            acceptanceCriteria: "",
            estimatedCostUsd: 0,
            status: "backlog",
            priority: "high",
          });
          db.createIssue({
            projectId: proj.id,
            title: "Task B",
            description: "",
            acceptanceCriteria: "",
            estimatedCostUsd: 0,
            status: "backlog",
            priority: "medium",
          });
        }

        const beforeCalls = llmCalls;
        const delta = await service.generateDeltaBrief({
          now,
          previousBrief: prevBrief,
          requireDailyProof: day === 7,
          language: "id",
        });
        deltaLlmCalls += llmCalls - beforeCalls;
        if (delta.shouldNotify) deltaNotifications += 1;

        if (day === 1 || day === 3 || day === 6) {
          assert.equal(delta.shouldNotify, false, `Quiet day ${day} should suppress notification`);
        }
        if (day === 2) {
          if (!delta.shouldNotify || delta.decisionsRequired.length === 0) urgentDecisionsMissed += 1;
          assert.equal(delta.shouldNotify, true);
        }
        if (day === 4) {
          assert.equal(delta.uncheckedSources.length, 1);
          assert.ok(delta.uncheckedSources[0]?.reason.includes("belum diperiksa"));
          assert.equal(delta.shouldNotify, true);
        }
        if (day === 5) {
          assert.equal(delta.shouldNotify, true);
          assert.equal(
            delta.changesSinceLastSeen.some((c) => c.groupedCount === 2),
            true,
          );
          // Advance baseline snapshot after day 5 changes were seen
          prevBrief = {
            ...prevBrief,
            createdAt: now.toISOString(),
            stats: { ...prevBrief.stats, openIssues: 2 },
          };
        }
        if (day === 7) {
          assert.equal(delta.shouldNotify, true);
        }
      }

      assert.equal(urgentDecisionsMissed, 0);
      assert.ok(deltaNotifications < 7, `Expected fewer than 7 notifications, got ${deltaNotifications}`);
      assert.equal(deltaLlmCalls, 0, "Short/quiet delta days should not spend LLM tokens");
      assert.equal(baselineLlmCalls, 1);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
