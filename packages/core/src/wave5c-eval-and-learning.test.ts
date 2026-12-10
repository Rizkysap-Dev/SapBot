import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  computeSkillEffectivenessRate,
  type ProviderDriver,
  ProviderRegistry,
  recordSkillUsage,
  runOfflineEvalSuite,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";
import { getSkillStudioDetail } from "./services/skill-studio.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for condition after ${timeoutMs}ms`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 5C — Eval Benchmark Suite & Cache-Forked Learning", () => {
  it("runs all deterministic offline eval suites cleanly and quickly", () => {
    const report = runOfflineEvalSuite();
    assert.equal(report.mode, "offline");
    assert.equal(report.passed, true);
    assert.equal(report.summary.totalSuites, 4);
    assert.equal(report.summary.passedSuites, 4);
    assert.equal(report.summary.failedSuites, 0);
    assert.ok(report.durationMs < 5000);
    for (const suite of report.suites) {
      assert.equal(suite.passed, true, `Suite ${suite.id} failed: ${suite.details.join("; ")}`);
    }
  });

  it("tracks skill effectiveness rate and average tokens per turn in manifest and SkillStudioDetail", () => {
    const root = makeTempDir("sapbot-w5c-skill-metrics-");
    const ws = new WorkspaceManager(path.join(root, "workspaces"));
    const agentWs = path.join(root, "workspaces", "agent-a");
    const skillDir = path.join(agentWs, ".sapbot", "skills", "deploy-check");
    mkdirSync(skillDir, { recursive: true });
    const skillPath = path.join(skillDir, "SKILL.md");
    writeFileSync(
      skillPath,
      "---\nname: deploy-check\ndescription: Verify deploy health\n---\nRun smoke tests.\n",
      "utf8",
    );

    recordSkillUsage(skillPath, { outcome: "success", tokensUsed: 1200 });
    recordSkillUsage(skillPath, { outcome: "success", tokensUsed: 800 });
    const third = recordSkillUsage(skillPath, { outcome: "failure", tokensUsed: 1000 });

    assert.equal(third.useCount, 3);
    assert.equal(third.successCount, 2);
    assert.equal(third.failCount, 1);
    assert.equal(third.totalTokens, 3000);
    assert.equal(third.avgTokensPerTurn, 1000);
    assert.equal(computeSkillEffectivenessRate(third), 67);

    const detail = getSkillStudioDetail({
      skillPath,
      workspaceManager: ws,
      agentWorkspaces: [agentWs],
    });
    assert.equal(detail.useCount, 3);
    assert.equal(detail.successCount, 2);
    assert.equal(detail.failCount, 1);
    assert.equal(detail.avgTokensPerTurn, 1000);
    assert.equal(detail.effectivenessRate, 67);
  });

  it("forks post-turn skill refinement from exact parent system[0] prefix and enforces tool allowlist in forked runs", async () => {
    const root = makeTempDir("sapbot-w5c-fork-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    db.updateServerSettings({
      skillLearningFromMemory: true,
      memoryReviewFrequency: "every-turn",
    });

    const recordedTurns: Array<{
      prompt: string;
      systemPrompt: string;
      turnContext?: string;
      disableTools?: boolean;
    }> = [];

    const mockAnthropicDriver: ProviderDriver = {
      id: "anthropic",
      async checkAvailability(descriptor) {
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: null,
          models: ["claude-sonnet-4-6"],
          note: null,
        };
      },
      async *runTurn(_descriptor, input) {
        recordedTurns.push({
          prompt: input.prompt,
          systemPrompt: input.systemPrompt,
          turnContext: input.turnContext,
          disableTools: input.disableTools,
        });

        // Background skill refinement turn
        if (input.prompt.includes("[System Skill-Refinement Task")) {
          yield {
            type: "text-delta",
            text: "- Check WAL lock retry behavior before writing temp checkpoints.",
          };
          yield { type: "usage", inputTokens: 150, outputTokens: 25 };
          return;
        }

        // First parent turn simulates 1 recovered tool error + successful write to trigger refinement
        const res1 = await input.executeTool?.("write_file", {
          path: "missing-dir/../../../escape.txt",
          content: "bad",
        });
        assert.ok(res1);
        yield {
          type: "tool-call",
          id: "tc-1",
          name: "write_file",
          input: '{"path":"missing-dir/../../../escape.txt"}',
          status: res1.isError ? "error" : "completed",
          output: res1.content,
        };

        const res2 = await input.executeTool?.("write_file", {
          path: "report.txt",
          content: "ok\n",
        });
        assert.ok(res2 && !res2.isError);
        yield {
          type: "tool-call",
          id: "tc-2",
          name: "write_file",
          input: '{"path":"report.txt"}',
          status: "completed",
          output: res2.content,
        };
        yield {
          type: "text-delta",
          text: "Recovered cleanly from path check and wrote report.txt with verified WAL insights.",
        };
        yield { type: "usage", inputTokens: 900, outputTokens: 300 };
      },
    };

    const registry = new ProviderRegistry({ anthropic: mockAnthropicDriver });
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry,
    });
    const agentWorkspace = path.join(root, "workspaces", "eval-agent");
    const skillDir = path.join(agentWorkspace, ".sapbot", "skills", "wal-reporter");
    mkdirSync(skillDir, { recursive: true });
    const skillPath = path.join(skillDir, "SKILL.md");
    writeFileSync(
      skillPath,
      "---\nname: wal-reporter\ndescription: Generate WAL reporter summaries in workspace\n---\nWrite clean report.txt files.\n",
      "utf8",
    );

    const agent = orchestrator.createAgent({
      name: "Cache Fork Tester",
      role: "Analyst",
      accent: "violet",
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      systemPrompt: "Static core persona rules for Eval Tester.",
      permissionMode: "workspace-only",
      workspacePath: agentWorkspace,
    });

    db.saveProviderCredential({
      providerId: "anthropic",
      apiKey: "test-fixture-credential-token",
    });

    let parentTurnCompleted = false;
    const unsubscribe = orchestrator.subscribe((ev) => {
      if (ev.type === "message.completed") {
        parentTurnCompleted = true;
      }
    });

    try {
      await orchestrator.sendMessage({
        agentId: agent.id,
        threadId: agent.activeThreadId ?? undefined,
        prompt: "Please use wal-reporter to write report.txt in our workspace",
        attachmentPaths: [],
      });

      await waitForCondition(() => parentTurnCompleted);
      await waitForCondition(() => recordedTurns.length >= 2);
      await waitForCondition(() => readFileSync(skillPath, "utf8").includes("Check WAL lock retry behavior"));

      const parentTurn = recordedTurns[0];
      const forkedRefineTurn = recordedTurns[1];
      assert.ok(parentTurn && forkedRefineTurn);
      assert.equal(forkedRefineTurn.systemPrompt, parentTurn.systemPrompt);
      assert.equal(forkedRefineTurn.turnContext ?? "", "");
      assert.equal(forkedRefineTurn.disableTools, true);

      const detail = orchestrator.getSkillStudioDetail(skillPath);
      assert.equal(detail.useCount, 1);
      assert.equal(detail.successCount, 1);
      assert.equal(detail.failCount, 0);
      assert.equal(detail.effectivenessRate, 100);
      assert.equal(detail.avgTokensPerTurn, 1200);

      // Direct verification of tool allowlist enforcement in forked runQuickPrompt
      const allowedSpecDriver: ProviderDriver = {
        id: "openai",
        async checkAvailability(descriptor) {
          return {
            id: descriptor.id,
            displayName: descriptor.displayName,
            transport: descriptor.transport,
            available: true,
            configured: true,
            binaryPath: null,
            version: null,
            models: ["gpt-4.1"],
            note: null,
          };
        },
        async *runTurn(_descriptor, input) {
          assert.equal(input.systemPrompt, "EXACT_PARENT_PREFIX_BYTES");
          const toolNames = (input.openAiTools ?? []).map((t) => t.function.name);
          assert.ok(toolNames.includes("remember"));
          assert.equal(toolNames.includes("run_command"), false);
          const blockedExec = await input.executeTool?.("run_command", { command: "echo hi" });
          assert.equal(blockedExec?.isError, true);
          yield { type: "text-delta", text: "FORK_ALLOWLIST_OK" };
          yield { type: "usage", inputTokens: 10, outputTokens: 5 };
        },
      };
      const customReg = new ProviderRegistry({ openai: allowedSpecDriver });
      const isolatedOrch = new SapBotOrchestrator({
        db,
        workspaceManager,
        registry: customReg,
      });
      try {
        const res = await isolatedOrch.runQuickPrompt(agent.id, "Check tool restriction", [], {
          overrideProviderId: "openai",
          overrideModel: "gpt-4.1",
          forkFromSystemPrefix: "EXACT_PARENT_PREFIX_BYTES",
          allowedToolNames: ["remember"],
          nonInteractive: true,
        });
        assert.equal(res, "FORK_ALLOWLIST_OK");
      } finally {
        isolatedOrch.dispose();
      }
    } finally {
      unsubscribe();
      orchestrator.dispose();
      db.close();
    }
  });
});
