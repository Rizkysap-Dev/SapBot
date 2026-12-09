import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import {
  AgentSchema,
  DEFAULT_COMPACT_WINDOW_TOKENS,
  getProviderDescriptor,
  type ProviderDescriptor,
  ServerSettingsSchema,
  ThreadSchema,
} from "@sapbot/contracts";
import { AnthropicApiDriver } from "./providers/anthropic-driver.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { MIGRATIONS } from "./storage/migrations.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Wave 1A & 1B: prompt-cache stability, 200K compaction default, and SQLite flush throttle", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it("sets default auto-compaction window to 200,000 tokens in contracts", () => {
    assert.equal(DEFAULT_COMPACT_WINDOW_TOKENS, 200_000);
    const settings = ServerSettingsSchema.parse({});
    assert.equal(settings.claudeCompactWindowTokens, 200_000);
    const thread = ThreadSchema.parse({
      id: "th-default",
      agentId: "ag-1",
      title: "Main",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    assert.equal(thread.contextLimit, 200_000);
  });

  it("migrates legacy 128,000 compaction defaults to 200,000 while preserving custom limits", () => {
    const rawDb = new DatabaseSync(":memory:");
    rawDb.exec(`
      CREATE TABLE threads (id TEXT PRIMARY KEY, context_limit INTEGER NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    rawDb.prepare("INSERT INTO threads (id, context_limit) VALUES (?, ?)").run("t-legacy", 128000);
    rawDb.prepare("INSERT INTO threads (id, context_limit) VALUES (?, ?)").run("t-custom", 64000);
    rawDb
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?)")
      .run("server_settings", JSON.stringify({ claudeCompactWindowTokens: 128000, computerName: "Mac" }));

    const m26 = MIGRATIONS.find((m) => m.version === 26);
    assert.ok(m26?.run, "Migration v26 should define a run callback");
    m26.run(rawDb);

    const legacyThread = rawDb.prepare("SELECT context_limit FROM threads WHERE id = 't-legacy'").get() as {
      context_limit: number;
    };
    const customThread = rawDb.prepare("SELECT context_limit FROM threads WHERE id = 't-custom'").get() as {
      context_limit: number;
    };
    const settingsRow = rawDb.prepare("SELECT value FROM settings WHERE key = 'server_settings'").get() as {
      value: string;
    };
    assert.equal(legacyThread.context_limit, 200000);
    assert.equal(customThread.context_limit, 64000);
    assert.equal(JSON.parse(settingsRow.value).claudeCompactWindowTokens, 200000);
    rawDb.close();
  });

  it("keeps static systemPrompt prefix byte-identical across changing turn context", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-cache-prefix-"));
    tempDirs.push(root);
    const manager = new WorkspaceManager(root);
    const agentDir = path.join(root, "agent-1");
    const skillDirA = path.join(agentDir, ".agents", "skills", "git-release");
    const skillDirB = path.join(agentDir, ".agents", "skills", "docker-deploy");
    await mkdir(skillDirA, { recursive: true });
    await mkdir(skillDirB, { recursive: true });
    await writeFile(
      path.join(skillDirA, "SKILL.md"),
      "---\nname: git-release\ndescription: Prepare clean git release commits and tags\n---\nCheck git status before committing.\n",
      "utf8",
    );
    await writeFile(
      path.join(skillDirB, "SKILL.md"),
      "---\nname: docker-deploy\ndescription: Deploy Docker services safely\n---\nVerify container healthchecks after rollout.\n",
      "utf8",
    );

    const nowIso = new Date().toISOString();
    const agent = AgentSchema.parse({
      id: "ag-cache",
      name: "Cache Keeper",
      role: "Architect",
      accent: "emerald",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      workspacePath: agentDir,
      allowedFolders: [],
      excludedFolders: [],
      systemPrompt: "Always write concise, verified TypeScript.",
      permissionMode: "workspace-only",
      computerUse: false,
      allowAutomation: false,
      reasoningEffort: "high",
      activeThreadId: null,
      customCommand: null,
      status: "idle",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const skills = manager.listSkills(agentDir);
    const memories = [
      {
        id: "m-1",
        agentId: agent.id,
        scope: "private" as const,
        channelId: "",
        threadId: "",
        source: "manual" as const,
        tags: ["git"],
        content: "Always run git diff before tagging a release.",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: "m-2",
        agentId: agent.id,
        scope: "private" as const,
        channelId: "",
        threadId: "",
        source: "manual" as const,
        tags: ["docker"],
        content: "Compose services live under infra/docker.",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    const turnOne = manager.buildCacheSafePromptParts(agent, memories, skills, {
      compactedSummary: "Summary turn 1: inspected auth module.",
      activePrompt: "Prepare a git release commit and tag",
      sharedKv: [
        { namespace: "team", key: "step", value: "1", updatedByAgentId: agent.id, updatedAt: nowIso },
      ],
    });
    const turnTwo = manager.buildCacheSafePromptParts(agent, memories, skills, {
      compactedSummary: "Summary turn 2: refactored cache layer and tests.",
      activePrompt: "Deploy Docker services to staging",
      sharedKv: [
        { namespace: "team", key: "step", value: "2", updatedByAgentId: agent.id, updatedAt: nowIso },
      ],
    });

    assert.equal(turnOne.systemPrompt, turnTwo.systemPrompt);
    assert.doesNotMatch(turnOne.systemPrompt, /Earlier Thread Context Summary/);
    assert.doesNotMatch(turnOne.systemPrompt, /Persistent Memories/);
    assert.doesNotMatch(turnOne.systemPrompt, /Auto-Activated Skills/);
    assert.match(turnOne.turnContext, /^<sapbot_turn_context>/);
    assert.match(turnOne.turnContext, /<\/sapbot_turn_context>$/);
    assert.match(turnOne.turnContext, /Summary turn 1/);
    assert.match(turnOne.turnContext, /### git-release/);
    assert.match(turnTwo.turnContext, /Summary turn 2/);
    assert.match(turnTwo.turnContext, /### docker-deploy/);
    assert.notEqual(turnOne.turnContext, turnTwo.turnContext);
  });

  it("throttles intermediate SQLite updates to >=1000ms during rapid token deltas", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-throttle-test-"));
    tempDirs.push(root);
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(root);
    const registry = new ProviderRegistry();

    const capturedTurns: Array<{ systemPrompt: string; turnContext?: string; prompt: string }> = [];
    const origGetDriver = registry.getDriver.bind(registry);
    const fakeDriver: ProviderDriver = {
      id: "openai",
      async *runTurn(_descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
        capturedTurns.push({
          systemPrompt: input.systemPrompt,
          turnContext: input.turnContext,
          prompt: input.prompt,
        });
        yield { type: "session", sessionId: "sess-1" };
        for (let i = 0; i < 12; i += 1) {
          yield { type: "text-delta", text: `chunk-${i} ` };
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        yield { type: "usage", inputTokens: 100, outputTokens: 25, model: "gpt-5" };
      },
      checkAvailability(descriptor, credential, options) {
        return origGetDriver("openai").checkAvailability(descriptor, credential, options);
      },
    };
    registry.getDriver = () => fakeDriver;

    let streamingUpdateCount = 0;
    const origUpdateMessage = db.updateMessage.bind(db);
    db.updateMessage = ((id, patch) => {
      if (!patch.status) {
        streamingUpdateCount += 1;
      }
      return origUpdateMessage(id, patch);
    }) as typeof db.updateMessage;

    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry,
      routinePollMs: 60_000,
    });

    try {
      const agent = orchestrator.createAgent({
        name: "Throttle Tester",
        role: "Engineer",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-5",
        systemPrompt: "Keep system instructions constant.",
        permissionMode: "workspace-only",
      });
      db.createMemory({
        agentId: agent.id,
        scope: "private",
        content: "Remember API rate limit targets.",
        tags: ["perf"],
      });

      const threads = db.listThreads(agent.id);
      const threadId = threads[0]?.id;
      assert.ok(threadId);

      const enqueued = await orchestrator.sendMessage({
        agentId: agent.id,
        threadId,
        prompt: "Run quick check",
        attachmentPaths: [],
      });
      assert.ok(enqueued.userMessage.id);

      const deadline = Date.now() + 5000;
      let completedFound = false;
      while (Date.now() < deadline) {
        const msgs = db.listMessages(threadId, 20);
        const doneMsg = msgs.find((m) => m.role === "assistant" && m.status === "completed");
        if (doneMsg) {
          assert.match(doneMsg.content, /chunk-0/);
          assert.match(doneMsg.content, /chunk-11/);
          completedFound = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.ok(completedFound, "Assistant turn should finish within 5s");

      const firstTurn = capturedTurns[0];
      assert.ok(firstTurn);
      assert.doesNotMatch(firstTurn.systemPrompt, /Persistent Memories/);
      assert.match(firstTurn.turnContext ?? "", /<sapbot_turn_context>/);
      assert.match(firstTurn.turnContext ?? "", /Remember API rate limit targets/);
      assert.equal(firstTurn.prompt, "Run quick check");
      assert.ok(
        streamingUpdateCount <= 2,
        `Expected <=2 throttled intermediate DB flushes during a ~120ms burst, got ${streamingUpdateCount}`,
      );
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("places turnContext in an uncached trailing Anthropic system block while preserving system[0] cache_control", async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body === "string") {
        capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      }
      const sse = [
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"OK"}}\n\n',
        'data: {"type":"message_delta","usage":{"output_tokens":2}}\n\n',
        'data: {"type":"message_stop"}\n\n',
      ].join("");
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }) as typeof fetch;

    try {
      const driver = new AnthropicApiDriver();
      const descriptor = getProviderDescriptor("anthropic");
      assert.ok(descriptor);
      const nowIso = new Date().toISOString();
      const agent = AgentSchema.parse({
        id: "ag-anth-cache",
        name: "Anthropic Cache",
        role: "Engineer",
        accent: "amber",
        providerId: "anthropic",
        model: "claude-sonnet-4-6",
        workspacePath: "/tmp",
        allowedFolders: [],
        excludedFolders: [],
        systemPrompt: "Static core rules.",
        permissionMode: "workspace-only",
        computerUse: false,
        allowAutomation: false,
        reasoningEffort: "high",
        activeThreadId: null,
        customCommand: null,
        status: "idle",
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      for await (const _ev of driver.runTurn(descriptor, {
        agent,
        threadId: "th-anth-cache",
        prompt: "Say OK",
        attachments: [],
        systemPrompt: "Static prefix instructions",
        turnContext: "<sapbot_turn_context>\nDynamic memory item\n</sapbot_turn_context>",
        history: [],
        apiKey: "sk-ant-test",
        baseUrl: "https://api.anthropic.com/v1",
        promptCacheTtl: "5m",
        signal: new AbortController().signal,
      })) {
        // drain
      }
      assert.equal(capturedBodies.length, 1);
      const sys = capturedBodies[0]?.system as Array<{ text?: string; cache_control?: unknown }>;
      assert.equal(sys.length, 2);
      assert.equal(sys[0]?.text, "Static prefix instructions");
      assert.deepEqual(sys[0]?.cache_control, { type: "ephemeral" });
      assert.match(sys[1]?.text ?? "", /Dynamic memory item/);
      assert.equal(sys[1]?.cache_control, undefined);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
