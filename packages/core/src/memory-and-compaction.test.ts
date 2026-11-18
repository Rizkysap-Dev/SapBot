import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { ProviderAvailability, ProviderDescriptor } from "@sapbot/contracts";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { selectRelevantMemoriesWithinBudget, WorkspaceManager } from "./workspace/workspace-manager.js";

class MockLearningDriver implements ProviderDriver {
  readonly id = "openai";

  async checkAvailability(descriptor: ProviderDescriptor): Promise<ProviderAvailability> {
    return {
      id: descriptor.id,
      displayName: descriptor.displayName,
      transport: descriptor.transport,
      available: true,
      configured: true,
      binaryPath: null,
      version: "1.0.0",
      models: [descriptor.defaultModel],
      note: "Mock driver for unit tests",
      authMethod: "api-key",
      accountLabel: "Mock",
    };
  }

  async *runTurn(
    _descriptor: ProviderDescriptor,
    input: TurnInput,
  ): AsyncGenerator<TurnEvent, void, unknown> {
    if (input.prompt.includes("[System Compaction Task")) {
      yield {
        type: "text-delta",
        text: "- User requested PostgreSQL migration and strict FTS5 indexing\n- Updated packages/core/src/storage/database.ts\n- Verified all unit tests pass",
      };
      return;
    }
    yield {
      type: "tool-call",
      id: "tc-1",
      name: "web_fetch",
      input: JSON.stringify({ url: "https://docs.example.com/sqlite-fts5" }),
      status: "completed",
      output: "SQLite FTS5 provides BM25 full-text ranking for local tables.",
    };
    yield {
      type: "tool-call",
      id: "tc-2",
      name: "read_file",
      input: JSON.stringify({ path: "src/db.ts" }),
      status: "completed",
      output: "export class Database {}",
    };
    yield {
      type: "tool-call",
      id: "tc-3",
      name: "edit_file",
      input: JSON.stringify({ path: "src/db.ts" }),
      status: "completed",
      output: "Updated 1 file",
    };
    yield {
      type: "tool-call",
      id: "tc-4",
      name: "run_command",
      input: JSON.stringify({ command: "bun test" }),
      status: "completed",
      output: "12 tests passed",
    };
    yield {
      type: "text-delta",
      text: "Completed the full-text search setup, verified schema triggers, and confirmed all 12 unit tests pass cleanly in the workspace.",
    };
  }
}

describe("Memory FTS5 Search, Budgeted Selection, Two-Stage Compaction & Background Review", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function setupEnv() {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-mem-compact-"));
    tempDirs.push(root);
    const workspaceManager = new WorkspaceManager(root);
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    return { root, workspaceManager, db };
  }

  it("indexes messages and memories in SQLite FTS5 with sync triggers, deduplication, and window reading", async () => {
    const { db, workspaceManager } = await setupEnv();
    try {
      const ws = workspaceManager.ensureAgentWorkspace("Archivist", "11112222");
      const { agent, defaultThread } = db.createAgent({
        name: "Archivist",
        role: "Researcher",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Index everything.",
        workspacePath: ws,
        permissionMode: "workspace-only",
      });

      const m1 = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "user",
        status: "completed",
        content: "We need to configure Kysely with PostgreSQL connection pooling.",
      });
      const m2 = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "assistant",
        status: "completed",
        content: "Configured pg.Pool with max=20 connections in packages/db/pool.ts.",
      });
      const m3 = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "user",
        status: "completed",
        content: "Now let us add Redis rate limiting for the webhook endpoint.",
      });

      const ftsHits = db.searchMessagesFts(agent.id, "PostgreSQL pooling");
      assert.equal(ftsHits.length >= 1, true);
      assert.equal(ftsHits[0]?.messageId, m1.id);

      const windowMsgs = db.readMessageWindow(defaultThread.id, {
        aroundMessageId: m2.id,
        before: 1,
        after: 1,
      });
      assert.deepEqual(
        windowMsgs.map((m) => m.id),
        [m1.id, m2.id, m3.id],
      );

      // Update message content and verify FTS5 trigger updates index
      db.updateMessage(m3.id, {
        content: "Switched rate limiter to Cloudflare Turnstile and SQLite WAL.",
      });
      const updatedHits = db.searchMessagesFts(agent.id, "Turnstile");
      assert.equal(updatedHits.length, 1);
      assert.equal(updatedHits[0]?.messageId, m3.id);

      // Memory deduplication and FTS5 search
      const memA = db.createMemory({
        agentId: agent.id,
        content: "Always run bun run typecheck before committing.",
        tags: ["workflow"],
      });
      const memDuplicate = db.createMemory({
        agentId: agent.id,
        content: "  always run bun run typecheck before committing. ",
        tags: ["pinned"],
      });
      assert.equal(memA.id, memDuplicate.id);
      assert.deepEqual(new Set(memDuplicate.tags), new Set(["workflow", "pinned"]));

      const memHits = db.searchMemoriesFts(agent.id, "typecheck committing");
      assert.equal(memHits.length, 1);
      assert.equal(memHits[0]?.id, memA.id);
    } finally {
      db.close();
    }
  });

  it("ranks memories by prompt relevance and enforces character budget in buildEffectiveSystemPrompt", async () => {
    const { db, workspaceManager } = await setupEnv();
    try {
      const ws = workspaceManager.ensureAgentWorkspace("Planner", "33334444");
      const { agent } = db.createAgent({
        name: "Planner",
        role: "Architect",
        accent: "violet",
        providerId: "claude",
        model: "claude-sonnet-4-6",
        systemPrompt: "Plan carefully.",
        workspacePath: ws,
        permissionMode: "workspace-only",
      });

      for (let i = 0; i < 15; i += 1) {
        db.createMemory({
          agentId: agent.id,
          content: `Generic background note number ${i} about miscellaneous UI spacing and padding tokens.`,
          tags: ["general"],
        });
      }
      const targetMem = db.createMemory({
        agentId: agent.id,
        content:
          "Database migrations in packages/core/src/storage/database.ts must increment MIGRATIONS version.",
        tags: ["architecture"],
      });
      const browsingMem = db.createMemory({
        agentId: agent.id,
        content: "Visited https://sqlite.org/fts5.html — FTS5 BM25 documentation.",
        tags: ["browsing"],
      });

      const allMemories = db.listMemories(agent.id);
      const selected = selectRelevantMemoriesWithinBudget(
        allMemories,
        "Add a new SQLite migration in database.ts",
        500,
      );
      assert.equal(selected[0]?.id, targetMem.id);
      const totalChars = selected.reduce((sum, m) => sum + m.content.length, 0);
      assert.equal(totalChars <= 500, true);

      // Verify browsingMemoryEnabled filter
      const serverSettingsDisabledBrowsing = db.updateServerSettings({
        browsingMemoryEnabled: false,
      });
      const promptWithoutBrowsing = workspaceManager.buildEffectiveSystemPrompt(agent, allMemories, [], {
        serverSettings: serverSettingsDisabledBrowsing,
        activePrompt: "Check sqlite.org/fts5.html documentation",
      });
      assert.equal(promptWithoutBrowsing.includes(browsingMem.content), false);
    } finally {
      db.close();
    }
  });

  it("executes Stage 1 tool output pruning and Stage 2 compaction while preserving pinned messages", async () => {
    const { db, workspaceManager } = await setupEnv();
    try {
      const ws = workspaceManager.ensureAgentWorkspace("Compactor", "55556666");
      const { agent, defaultThread } = db.createAgent({
        name: "Compactor",
        role: "Builder",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Compact cleanly.",
        workspacePath: ws,
        permissionMode: "workspace-only",
      });

      const pinnedMsg = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "user",
        status: "completed",
        content: "CRITICAL CONSTRAINT: Never modify production credentials in /etc/prod.env.",
      });
      db.toggleMessagePin(pinnedMsg.id);

      const bulkyOutput = "LINE_OF_TOOL_OUTPUT_0123456789\n".repeat(120);
      const oldToolMsg = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "assistant",
        status: "completed",
        content: `Inspected /Users/dev/project/src/server.ts and ran diagnostics.\n${"DETAIL ".repeat(600)}`,
        reasoning: "Thinking deeply about server architecture ".repeat(30),
        toolCalls: [
          {
            id: "tc-bulky",
            name: "run_command",
            input: '{"command":"cat big.log"}',
            status: "completed",
            output: bulkyOutput,
          },
        ],
      });

      for (let i = 0; i < 6; i += 1) {
        db.createMessage({
          threadId: defaultThread.id,
          agentId: agent.id,
          role: "user",
          status: "completed",
          content: `Recent message ${i}`,
        });
      }

      const pruneResult = db.pruneThreadToolOutputs(defaultThread.id, {
        keepRecentMessages: 4,
        maxToolOutputChars: 300,
      });
      assert.equal(pruneResult.prunedMessages >= 1, true);
      assert.equal(pruneResult.prunedToolCalls, 1);

      const afterPruneMsg = db.getMessage(oldToolMsg.id);
      assert.match(afterPruneMsg?.toolCalls[0]?.output ?? "", /pruned .* chars of older tool output/i);

      const compactedThread = db.compactThread(defaultThread.id, 4);
      assert.match(compactedThread.compactedSummary, /\/Users\/dev\/project\/src\/server\.ts/);
      assert.match(compactedThread.compactedSummary, /run_command/);

      const remaining = db.listAllMessages(defaultThread.id);
      assert.equal(
        remaining.some((m) => m.id === pinnedMsg.id),
        true,
        "Pinned message must never be deleted during compaction",
      );
    } finally {
      db.close();
    }
  });

  it("curates memories, browsing history, and reusable skills during post-turn review", async () => {
    const { db, workspaceManager } = await setupEnv();
    const driver = new MockLearningDriver();
    const registry = new ProviderRegistry({
      openai: driver,
      claude: driver,
    });
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry,
      routinePollMs: 0,
    });

    try {
      orchestrator.updateServerSettings({
        memoryReviewFrequency: "every-turn",
        skillLearningFromMemory: true,
        browsingMemoryEnabled: true,
      });
      orchestrator.saveCredential({
        providerId: "openai",
        apiKey: "sk-test-local-key",
      });

      const agent = orchestrator.createAgent({
        name: "Learner",
        role: "Fullstack",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Learn from turns.",
        permissionMode: "full-access",
      });

      await orchestrator.sendMessage({
        agentId: agent.id,
        prompt: "Saya lebih suka menggunakan Biome untuk formatting dan bun test untuk verifikasi.",
        attachmentPaths: [],
      });

      // Wait for queue drain completion
      for (let i = 0; i < 40; i += 1) {
        if (orchestrator.getAgent(agent.id)?.status === "idle") break;
        await new Promise((r) => setTimeout(r, 25));
      }

      const memories = orchestrator.listMemories(agent.id);
      assert.equal(
        memories.some((m) => m.tags.includes("user-preference") && /Biome/i.test(m.content)),
        true,
      );
      assert.equal(
        memories.some(
          (m) => m.tags.includes("browsing") && /docs\.example\.com\/sqlite-fts5/i.test(m.content),
        ),
        true,
      );

      const skills = orchestrator.listSkills(agent.id);
      assert.equal(
        skills.some((s) => s.name.startsWith("learned-")),
        true,
        "Expected post-turn skill synthesis for 4+ completed tool calls",
      );

      // Add extra messages and verify Stage 2 LLM compaction summary upgrade
      const threads = orchestrator.listThreads(agent.id);
      const threadId = threads[0]?.id ?? "";
      assert.ok(threadId);
      for (let i = 0; i < 6; i += 1) {
        db.createMessage({
          threadId,
          agentId: agent.id,
          role: "user",
          status: "completed",
          content: `Follow-up context item ${i} with enough content to trigger LLM compaction upgrade.`,
        });
      }
      orchestrator.compactThread(threadId, 2);
      for (let i = 0; i < 20; i += 1) {
        const updatedThread = orchestrator.listThreads(agent.id).find((t) => t.id === threadId);
        if (updatedThread?.compactedSummary?.includes("PostgreSQL migration and strict FTS5 indexing")) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      const finalThread = orchestrator.listThreads(agent.id).find((t) => t.id === threadId);
      assert.match(finalThread?.compactedSummary ?? "", /PostgreSQL migration and strict FTS5 indexing/);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });
});
