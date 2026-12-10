import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_SERVER_SETTINGS, type ToolCallRecord } from "@sapbot/contracts";
import { SapBotDatabase, WorkspaceManager } from "./index.js";
import {
  CompactionAndReviewService,
  hasNearDuplicateMemory,
  parseExtractedMemoryLines,
  parseSynthesizedSkillPayload,
  resolveReviewCadence,
} from "./runtime/compaction-and-review.js";
import { buildMemoryGraph } from "./services/memory-graph.js";
import {
  recordSkillUsage,
  resolveSkillMaturity,
  resolveSkillOrigin,
  setSkillOriginAndMaturity,
} from "./services/skill-curator.js";
import { getSkillStudioDetail } from "./services/skill-studio.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 6 — Hermes-Grade Self-Learning Upgrade", () => {
  it("evaluates dual review cadence for memory turns and tool iteration thresholds", () => {
    const firstDaily = resolveReviewCadence({
      frequency: "daily",
      turnsSinceMemory: 0,
      toolItersSinceSkill: 1,
      currentTurnToolCount: 2,
      minIntervalElapsed: false,
    });
    assert.equal(firstDaily.memoryDue, false);
    assert.equal(firstDaily.nextTurnsSinceMemory, 1);
    assert.equal(firstDaily.skillDue, false);
    assert.equal(firstDaily.nextToolItersSinceSkill, 3);

    const triggeredTurn = resolveReviewCadence({
      frequency: "daily",
      turnsSinceMemory: 3,
      toolItersSinceSkill: 4,
      currentTurnToolCount: 2,
      minIntervalElapsed: false,
    });
    assert.equal(triggeredTurn.memoryDue, true);
    assert.equal(triggeredTurn.nextTurnsSinceMemory, 0);
    assert.equal(triggeredTurn.skillDue, true);
    assert.equal(triggeredTurn.nextToolItersSinceSkill, 0);
  });

  it("parses AI-extracted memory bullets and deduplicates near-identical facts", () => {
    assert.deepEqual(parseExtractedMemoryLines("NONE"), []);
    const bullets = parseExtractedMemoryLines(
      "- Staging API runs on port 8081 behind Nginx proxy\n* Postgres pool max connections is 24\n- Extra ignored item",
      2,
    );
    assert.equal(bullets.length, 2);
    assert.equal(hasNearDuplicateMemory("staging api runs on port 8081 behind nginx proxy!", bullets), true);
    assert.equal(hasNearDuplicateMemory("Redis cache sits on port 6379", bullets), false);
  });

  it("parses structured skill synthesis JSON and enforces <=60 char description", () => {
    const parsed = parseSynthesizedSkillPayload(
      JSON.stringify({
        slug: "deploy-vps-docker",
        name: "Deploy VPS Docker",
        description: "Very long description explaining step by step how we deploy containers to VPS over SSH",
        instructions:
          "# Deploy VPS Docker\n\n## When to Use\n- Updating server.\n\n## Procedure\n1. Pull & build.\n\n## Pitfalls\n- Keep override file.\n\n## Verification\n- curl /health",
      }),
    );
    assert.ok(parsed);
    assert.equal(parsed.slug, "learned-deploy-vps-docker");
    assert.ok(parsed.description.length <= 60);
    assert.equal(parseSynthesizedSkillPayload("NONE"), null);
  });

  it("runs cache-forked semantic memory extraction and honors preemption when new turn arrives", async () => {
    const root = makeTempDir("sapbot-w6-mem-");
    const db = new SapBotDatabase(path.join(root, "db.sqlite"));
    const wm = new WorkspaceManager(root);
    try {
      const { agent } = db.createAgent({
        name: "Learner",
        role: "Engineer",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "You are helpful.",
        permissionMode: "workspace-only",
        workspacePath: wm.ensureAgentWorkspace("agent-learner-1", "Learner"),
      });
      db.saveProviderCredential({ providerId: "openai", apiKey: "sk-test-key" });

      let quickCalls = 0;
      const service = new CompactionAndReviewService({
        db,
        workspaceManager: wm,
        emit: () => {},
        isDisposed: () => false,
        runQuickPrompt: async (_agentId, _prompt, _hist, overrides) => {
          quickCalls += 1;
          assert.equal(overrides?.forkFromSystemPrefix, "STATIC_PREFIX");
          assert.deepEqual(overrides?.allowedToolNames, []);
          return "- Staging API server moved to port 8081 behind nginx timeout 60s";
        },
      });

      const serverSettings = {
        ...DEFAULT_SERVER_SETTINGS,
        memoryReviewFrequency: "every-turn" as const,
        skillLearningFromMemory: false,
      };

      service.runPostTurnMemoryAndSkillReview({
        agent,
        prompt: "Btw staging server kita kemarin pindah ke port 8081 di belakang nginx ya.",
        assistantReply: "Baik, saya catat konfigurasi port 8081 di belakang nginx dengan timeout 60 detik.",
        toolCalls: [],
        serverSettings,
        parentSystemPrompt: "STATIC_PREFIX",
      });
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(quickCalls, 1);

      const memories = db.listMemories(agent.id);
      assert.ok(memories.some((m) => m.content.includes("port 8081") && m.tags.includes("ai-review")));

      // Verify preemption discards writes if a new owner turn begins while review is in-flight
      let releaseSlowPrompt: (val: string) => void = () => {};
      const slowService = new CompactionAndReviewService({
        db,
        workspaceManager: wm,
        emit: () => {},
        isDisposed: () => false,
        runQuickPrompt: () =>
          new Promise<string>((resolve) => {
            releaseSlowPrompt = resolve;
          }),
      });
      slowService.runPostTurnMemoryAndSkillReview({
        agent,
        prompt: "Also remember staging uses Redis DB 2 for ephemeral cache entries.",
        assistantReply: "Noted, Redis DB 2 is reserved for ephemeral staging cache keys.",
        toolCalls: [],
        serverSettings,
        parentSystemPrompt: "STATIC_PREFIX",
      });
      slowService.cancelAgentBackgroundReview(agent.id);
      releaseSlowPrompt("- Redis DB 2 is used for ephemeral staging cache");
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(
        db.listMemories(agent.id).some((m) => m.content.includes("Redis DB 2")),
        false,
      );
    } finally {
      db.close();
    }
  });

  it("synthesizes structured learned skill drafts and tracks Draft -> Verified -> Quarantined lifecycle", async () => {
    const root = makeTempDir("sapbot-w6-skill-");
    const db = new SapBotDatabase(path.join(root, "db.sqlite"));
    const wm = new WorkspaceManager(root);
    try {
      const ws = wm.ensureAgentWorkspace("agent-builder-1", "Builder");
      const { agent } = db.createAgent({
        name: "Builder",
        role: "Builder",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "You build workflows.",
        permissionMode: "workspace-only",
        workspacePath: ws,
      });

      const service = new CompactionAndReviewService({
        db,
        workspaceManager: wm,
        emit: () => {},
        isDisposed: () => false,
        runQuickPrompt: async () => "",
      });

      const tools: ToolCallRecord[] = [
        { id: "1", name: "list_files", input: ".", output: "ok", status: "completed" },
        { id: "2", name: "read_file", input: "package.json", output: "ok", status: "completed" },
        { id: "3", name: "run_command", input: "bun test", output: "missing env", status: "error" },
        { id: "4", name: "run_command", input: "bun test --env", output: "pass", status: "completed" },
      ];

      service.runPostTurnMemoryAndSkillReview({
        agent,
        prompt: "Debug failing bun test workflow with missing env",
        assistantReply:
          "Resolved the failing bun test suite completely by checking the environment file, loading all required test environment variables cleanly, and re-running full verification.",
        toolCalls: tools,
        serverSettings: {
          ...DEFAULT_SERVER_SETTINGS,
          memoryReviewFrequency: "manual",
          skillLearningFromMemory: true,
        },
      });

      await new Promise((r) => setTimeout(r, 40));

      const skills = wm.listSkills(ws);
      const learned = skills.find((s) => path.dirname(s.path).includes("learned-"));
      assert.ok(learned);
      assert.ok(learned.description.length <= 60);
      const md = readFileSync(learned.path, "utf8");
      assert.ok(md.includes("## When to Use"));
      assert.ok(md.includes("## Procedure"));
      assert.ok(md.includes("## Pitfalls"));
      assert.ok(md.includes("## Verification"));

      // Initially draft; promotes to verified after 2 successful runs (>=70%)
      assert.equal(resolveSkillOrigin("learned-debug", undefined), "auto-learned");
      assert.equal(resolveSkillMaturity("learned-debug", undefined), "draft");

      const r1 = recordSkillUsage(learned.path, { outcome: "success" });
      assert.equal(r1.maturity, "draft");
      const r2 = recordSkillUsage(learned.path, { outcome: "success" });
      assert.equal(r2.maturity, "verified");

      const detail = getSkillStudioDetail({
        skillPath: learned.path,
        workspaceManager: wm,
        agentWorkspaces: [ws],
      });
      assert.equal(detail.origin, "auto-learned");
      assert.equal(detail.maturity, "verified");

      // Graph marks auto-learned skills explicitly
      const graph = buildMemoryGraph({ db, workspaceManager: wm });
      const skillNode = graph.nodes.find((n) => n.id.startsWith("skill:learned-"));
      assert.ok(skillNode);
      assert.ok(skillNode.tags.includes("auto-learned"));
      assert.ok(skillNode.tags.includes("verified"));

      // Repeated failures drop unpinned skill into quarantined
      for (let i = 0; i < 6; i += 1) {
        recordSkillUsage(learned.path, { outcome: "failure" });
      }
      const afterFails = getSkillStudioDetail({
        skillPath: learned.path,
        workspaceManager: wm,
        agentWorkspaces: [ws],
      });
      assert.equal(afterFails.maturity, "quarantined");

      setSkillOriginAndMaturity(learned.path, { origin: "auto-learned", maturity: "draft" });
      assert.equal(existsSync(learned.path), true);
    } finally {
      db.close();
    }
  });

  it("supports role and cross-thread filtering in searchMessagesFts", () => {
    const root = makeTempDir("sapbot-w6-fts-");
    const db = new SapBotDatabase(path.join(root, "db.sqlite"));
    try {
      const { agent } = db.createAgent({
        name: "Searcher",
        role: "Researcher",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "You search sessions.",
        permissionMode: "workspace-only",
        workspacePath: root,
      });
      const t1 = db.createThread(agent.id, "Thread One");
      const t2 = db.createThread(agent.id, "Thread Two");
      db.createMessage({
        threadId: t1.id,
        agentId: agent.id,
        role: "user",
        status: "completed",
        content: "Configure nginx upstream timeout 60s",
      });
      db.createMessage({
        threadId: t1.id,
        agentId: agent.id,
        role: "assistant",
        status: "completed",
        content: "Updated nginx upstream timeout setting",
      });
      db.createMessage({
        threadId: t2.id,
        agentId: agent.id,
        role: "user",
        status: "completed",
        content: "Current nginx upstream question",
      });

      const onlyAssistant = db.searchMessagesFts(agent.id, "nginx upstream", { role: "assistant" });
      assert.equal(onlyAssistant.length, 1);
      assert.equal(onlyAssistant[0]?.role, "assistant");

      const excludeT2 = db.searchMessagesFts(agent.id, "nginx upstream", { excludeThreadId: t2.id });
      assert.equal(excludeT2.length, 2);
      assert.ok(excludeT2.every((h) => h.threadId === t1.id));
    } finally {
      db.close();
    }
  });
});
