import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import {
  DEFAULT_PERSONAL_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  getProviderDescriptor,
  PersonalSettingsSchema,
  type ProviderDescriptor,
} from "@sapbot/contracts";
import { AnthropicApiDriver } from "./providers/anthropic-driver.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { streamOpenAiChatWithTools } from "./providers/openai-tool-loop.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { generateEmbeddingVector } from "./services/embedding-service.js";
import {
  type HybridMemoryStoreAdapter,
  type MemoryEmbeddingUpsertRecord,
  searchMemoriesHybrid,
} from "./services/hybrid-memory-service.js";
import {
  reindexKnowledgeBase,
  searchKnowledgeBase,
  searchKnowledgeBaseWithDiagnostics,
} from "./services/knowledge-rag-service.js";
import { buildReadinessDiagnostics } from "./services/readiness-service.js";
import { SwarmService } from "./services/swarm-service.js";
import { executeWebSearch } from "./services/web-search-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { runSandboxedBrowserScript } from "./tools/browser-script-sandbox.js";
import { runSandboxedCodeExecution } from "./tools/code-execution-sandbox.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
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

describe("Agent core resilience, tool loops, swarm guards, and sandbox abort signals", () => {
  it("preserves mid-turn budget circuit breaker errorMessage in main turn and runQuickPrompt", async () => {
    const dir = makeTempDir("sapbot-budget-msg-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    try {
      db.updateServerSettings({
        budgetHardStopEnabled: true,
        maxTurnCostUsd: 0.01,
      });

      const fakeDriver: ProviderDriver = {
        id: "openai",
        async checkAvailability() {
          return {
            id: "openai",
            displayName: "OpenAI",
            transport: "openai-api",
            available: true,
            configured: true,
            binaryPath: null,
            version: null,
            note: null,
            authMethod: "api-key",
            models: ["gpt-4o"],
            defaultModel: "gpt-4o",
          };
        },
        async *runTurn(_descriptor: ProviderDescriptor, input: TurnInput): AsyncGenerator<TurnEvent> {
          yield { type: "text-delta", text: "Partial work before cap..." };
          yield { type: "usage", inputTokens: 10_000, outputTokens: 2_000, model: "gpt-4o" };
          if (!input.signal.aborted) {
            yield { type: "text-delta", text: "Should never run after circuit breaker." };
          }
        },
      };
      (
        orchestrator.registry as unknown as {
          getDriver: (id: string) => ProviderDriver;
        }
      ).getDriver = () => fakeDriver;

      const agent = orchestrator.createAgent({
        name: "BudgetBot",
        role: "Analyst",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });

      const turnErrors: string[] = [];
      let completedStatus = "";
      let completedError: string | null = null;
      let resolveDone!: () => void;
      const donePromise = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      const unsub = orchestrator.subscribe((ev) => {
        if (ev.type === "turn.error" && ev.agentId === agent.id) {
          turnErrors.push(ev.error);
        }
        if (ev.type === "message.completed" && ev.message.agentId === agent.id) {
          completedStatus = ev.message.status;
          completedError = ev.message.errorMessage;
          resolveDone();
        }
      });

      await orchestrator.sendMessage({ agentId: agent.id, prompt: "Analyze", attachmentPaths: [] });
      await donePromise;
      unsub();

      assert.equal(completedStatus, "error");
      assert.match(completedError ?? "", /Mid-turn cost circuit breaker tripped/i);
      assert.ok(turnErrors.some((e) => /Mid-turn cost circuit breaker tripped/i.test(e)));

      await assert.rejects(
        () => orchestrator.runQuickPrompt(agent.id, "Quick budget test", []),
        /Mid-turn cost circuit breaker tripped/i,
      );
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("fails closed in delegateToAgent when worktreeIsolation cannot create a Git worktree", async () => {
    const dir = makeTempDir("sapbot-delegate-wt-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    try {
      const lead = orchestrator.createAgent({
        name: "Lead",
        role: "Coordinator",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const worker = orchestrator.createAgent({
        name: "Worker",
        role: "Builder",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });

      let providerInvoked = false;
      (
        orchestrator.registry as unknown as {
          getDriver: (id: string) => ProviderDriver;
        }
      ).getDriver = () => ({
        id: "openai",
        async checkAvailability() {
          return {
            id: "openai",
            displayName: "OpenAI",
            transport: "openai-api",
            available: true,
            configured: true,
            binaryPath: null,
            version: null,
            note: null,
            authMethod: "api-key",
            models: ["gpt-4o"],
            defaultModel: "gpt-4o",
          };
        },
        async *runTurn(): AsyncGenerator<TurnEvent> {
          providerInvoked = true;
          yield { type: "text-delta", text: "Should not run on main workspace" };
        },
      });

      // Worker workspace is a plain temp directory (not a Git repo), so worktree setup must fail closed.
      const res = await orchestrator.delegateToAgent({
        fromAgentId: lead.id,
        fromAgentName: lead.name,
        targetAgent: worker.id,
        taskPrompt: "Edit files safely",
        waitForCompletion: true,
        worktreeIsolation: true,
      });

      assert.equal(res.ok, false);
      assert.match(res.error ?? "", /isolated Git worktree/i);
      assert.equal(providerInvoked, false);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("treats empty provider responses as retryable errors and fails over to backup models", async () => {
    const dir = makeTempDir("sapbot-empty-failover-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    try {
      const calls: string[] = [];
      (
        orchestrator.registry as unknown as {
          getDriver: (id: string) => ProviderDriver;
        }
      ).getDriver = (providerId: string) => ({
        id: providerId,
        async checkAvailability() {
          return {
            id: providerId,
            displayName: providerId,
            transport: "openai-api",
            available: true,
            configured: true,
            binaryPath: null,
            version: null,
            note: null,
            authMethod: "api-key",
            models: ["primary-model", "backup-model"],
            defaultModel: "primary-model",
          };
        },
        async *runTurn(_descriptor: ProviderDescriptor, input: TurnInput): AsyncGenerator<TurnEvent> {
          calls.push(`${input.agent.providerId}:${input.agent.model}`);
          if (input.agent.model === "primary-model") {
            // Emit zero text, zero tool calls, zero blocks, zero attachments
            return;
          }
          yield { type: "text-delta", text: "Recovered via backup model." };
        },
      });

      const agent = orchestrator.createAgent({
        name: "FailoverBot",
        role: "Assistant",
        accent: "violet",
        providerId: "openai",
        model: "primary-model",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      orchestrator.updateAgent({
        id: agent.id,
        backupModels: [{ providerId: "openai", model: "backup-model" }],
      });

      const quickReply = await orchestrator.runQuickPrompt(agent.id, "Say hello", []);
      assert.equal(quickReply, "Recovered via backup model.");
      assert.deepEqual(calls, ["openai:primary-model", "openai:backup-model"]);

      calls.length = 0;
      let finalContent = "";
      let finalStatus = "";
      let resolveFailoverDone!: () => void;
      const failoverDone = new Promise<void>((resolve) => {
        resolveFailoverDone = resolve;
      });
      const unsub = orchestrator.subscribe((ev) => {
        if (ev.type === "message.completed" && ev.message.agentId === agent.id) {
          finalContent = ev.message.content;
          finalStatus = ev.message.status;
          resolveFailoverDone();
        }
      });
      await orchestrator.sendMessage({ agentId: agent.id, prompt: "Say hello again", attachmentPaths: [] });
      await failoverDone;
      unsub();

      assert.equal(finalStatus, "completed");
      assert.equal(finalContent, "Recovered via backup model.");
      assert.deepEqual(calls, ["openai:primary-model", "openai:backup-model"]);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("isolates throwing parallel tools and stream reader errors in OpenAI and Anthropic drivers", async () => {
    const encoder = new TextEncoder();
    const makeSseResponse = (chunks: string[], failAfterFirst = false): Response => {
      let idx = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (failAfterFirst && idx >= 1) {
            controller.error(new Error("socket reset by peer"));
            return;
          }
          const chunk = chunks[idx];
          idx += 1;
          if (chunk === undefined) {
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(chunk));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    const originalFetch = globalThis.fetch;
    try {
      // 1. OpenAI parallel tool wave where one tool throws and sibling succeeds
      let openaiTurn = 0;
      globalThis.fetch = (async () => {
        openaiTurn += 1;
        if (openaiTurn === 1) {
          return makeSseResponse([
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "tc_1",
                        function: { name: "read_file", arguments: '{"path":"a.txt"}' },
                      },
                      { index: 1, id: "tc_2", function: { name: "list_files", arguments: '{"path":"."}' } },
                    ],
                  },
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({ choices: [{ finish_reason: "tool_calls", delta: {} }] })}\n\n`,
            "data: [DONE]\n\n",
          ]);
        }
        return makeSseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Handled parallel error" } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ finish_reason: "stop", delta: {} }] })}\n\n`,
          "data: [DONE]\n\n",
        ]);
      }) as unknown as typeof fetch;

      const openaiEvents: TurnEvent[] = [];
      const openaiDesc = getProviderDescriptor("openai");
      assert.ok(openaiDesc);
      const driverTmp = makeTempDir("sapbot-driver-wave-");
      const driverDb = new SapBotDatabase(path.join(driverTmp, "sapbot.db"));
      const { agent: baseAgent } = driverDb.createAgent({
        name: "Test",
        role: "Dev",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: driverTmp,
        permissionMode: "workspace-only",
      });
      driverDb.close();
      for await (const ev of streamOpenAiChatWithTools({
        descriptor: openaiDesc,
        input: {
          agent: baseAgent,
          threadId: "t-1",
          prompt: "Check files",
          attachments: [],
          systemPrompt: "",
          history: [],
          sessionId: null,
          apiKey: "sk-test-fixture",
          baseUrl: "http://127.0.0.1:9999/v1",
          sharedRoot: "/tmp",
          mcpBridge: null,
          openAiTools: [
            { type: "function", function: { name: "read_file", description: "Read", parameters: {} } },
            { type: "function", function: { name: "list_files", description: "List", parameters: {} } },
          ],
          executeTool: async (name: string) => {
            if (name === "read_file") throw new Error("Simulated tool crash");
            return { content: "ok-list", isError: false };
          },
          signal: new AbortController().signal,
        },
        endpoint: "http://127.0.0.1:9999/v1/chat/completions",
        apiKey: "sk-test-fixture",
        model: "gpt-4o",
      })) {
        openaiEvents.push(ev);
      }
      assert.ok(
        openaiEvents.some(
          (e) =>
            e.type === "tool-call" &&
            e.name === "read_file" &&
            e.status === "error" &&
            /Simulated tool crash/.test(e.output ?? ""),
        ),
      );
      assert.ok(
        openaiEvents.some(
          (e) => e.type === "tool-call" && e.name === "list_files" && e.status === "completed",
        ),
      );
      assert.ok(openaiEvents.some((e) => e.type === "text-delta" && e.text === "Handled parallel error"));

      // 2. OpenAI stream reader error yields error event instead of uncaught throw
      globalThis.fetch = (async () =>
        makeSseResponse(
          [`data: ${JSON.stringify({ choices: [{ delta: { content: "part" } }] })}\n\n`],
          true,
        )) as unknown as typeof fetch;
      const openaiErrEvents: TurnEvent[] = [];
      for await (const ev of streamOpenAiChatWithTools({
        descriptor: openaiDesc,
        input: {
          agent: baseAgent,
          threadId: "t-1",
          prompt: "Stream test",
          attachments: [],
          systemPrompt: "",
          history: [],
          sessionId: null,
          apiKey: "sk-test-fixture",
          baseUrl: "http://127.0.0.1:9999/v1",
          sharedRoot: "/tmp",
          mcpBridge: null,
          signal: new AbortController().signal,
        },
        endpoint: "http://127.0.0.1:9999/v1/chat/completions",
        apiKey: "sk-test-fixture",
        model: "gpt-4o",
      })) {
        openaiErrEvents.push(ev);
      }
      assert.ok(
        openaiErrEvents.some((e) => e.type === "error" && /stream read error.*socket reset/i.test(e.message)),
      );

      // 3. Anthropic parallel tool wave error isolation + stream reader error handling
      const anthropicDriver = new AnthropicApiDriver();
      const anthropicDesc = getProviderDescriptor("anthropic");
      assert.ok(anthropicDesc);
      let anthropicTurn = 0;
      globalThis.fetch = (async () => {
        anthropicTurn += 1;
        if (anthropicTurn === 1) {
          return makeSseResponse([
            `data: ${JSON.stringify({
              type: "content_block_start",
              index: 0,
              content_block: { type: "tool_use", id: "tu_1", name: "read_file" },
            })}\n\n`,
            `data: ${JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: { type: "input_json_delta", partial_json: '{"path":"a.txt"}' },
            })}\n\n`,
            `data: ${JSON.stringify({
              type: "content_block_start",
              index: 1,
              content_block: { type: "tool_use", id: "tu_2", name: "list_files" },
            })}\n\n`,
            `data: ${JSON.stringify({
              type: "content_block_delta",
              index: 1,
              delta: { type: "input_json_delta", partial_json: '{"path":"."}' },
            })}\n\n`,
            `data: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "tool_use" } })}\n\n`,
            `data: ${JSON.stringify({ type: "message_stop" })}\n\n`,
          ]);
        }
        return makeSseResponse([
          `data: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Anthropic recovered" },
          })}\n\n`,
          `data: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        ]);
      }) as unknown as typeof fetch;

      const anthropicEvents: TurnEvent[] = [];
      for await (const ev of anthropicDriver.runTurn(anthropicDesc, {
        agent: { ...baseAgent, providerId: "anthropic", model: "claude-sonnet-4-6" },
        threadId: "t-2",
        prompt: "Check files",
        attachments: [],
        systemPrompt: "",
        history: [],
        sessionId: null,
        apiKey: "sk-ant-test-fixture",
        baseUrl: "http://127.0.0.1:9999",
        sharedRoot: "/tmp",
        mcpBridge: null,
        openAiTools: [
          { type: "function", function: { name: "read_file", description: "Read", parameters: {} } },
          { type: "function", function: { name: "list_files", description: "List", parameters: {} } },
        ],
        executeTool: async (name: string) => {
          if (name === "read_file") throw new Error("Anthropic tool crash");
          return { content: "ok-dir", isError: false };
        },
        signal: new AbortController().signal,
      })) {
        anthropicEvents.push(ev);
      }
      assert.ok(
        anthropicEvents.some(
          (e) =>
            e.type === "tool-call" &&
            e.name === "read_file" &&
            e.status === "error" &&
            /Anthropic tool crash/.test(e.output ?? ""),
        ),
      );
      assert.ok(
        anthropicEvents.some(
          (e) => e.type === "tool-call" && e.name === "list_files" && e.status === "completed",
        ),
      );
      assert.ok(anthropicEvents.some((e) => e.type === "text-delta" && e.text === "Anthropic recovered"));

      globalThis.fetch = (async () =>
        makeSseResponse(
          [
            `data: ${JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: { type: "text_delta", text: "partial" },
            })}\n\n`,
          ],
          true,
        )) as unknown as typeof fetch;
      const anthropicErrEvents: TurnEvent[] = [];
      for await (const ev of anthropicDriver.runTurn(anthropicDesc, {
        agent: { ...baseAgent, providerId: "anthropic", model: "claude-sonnet-4-6" },
        threadId: "t-2",
        prompt: "Stream fail",
        attachments: [],
        systemPrompt: "",
        history: [],
        sessionId: null,
        apiKey: "sk-ant-test-fixture",
        baseUrl: "http://127.0.0.1:9999",
        sharedRoot: "/tmp",
        mcpBridge: null,
        signal: new AbortController().signal,
      })) {
        anthropicErrEvents.push(ev);
      }
      assert.ok(
        anthropicErrEvents.some(
          (e) => e.type === "error" && /stream read error.*socket reset/i.test(e.message),
        ),
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("blocks SwarmService.retryFailedWorkers under ESTOP and times out hung Coordinator synthesis", async () => {
    const dir = makeTempDir("sapbot-swarm-guard-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent: coord } = db.createAgent({
        name: "Coord",
        role: "Coordinator",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: dir,
        permissionMode: "workspace-only",
      });
      const { agent: worker } = db.createAgent({
        name: "WorkerA",
        role: "Engineer",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: dir,
        permissionMode: "workspace-only",
      });

      let estop = false;
      const swarmService = new SwarmService({
        db,
        isEstopEngaged: () => estop,
        synthesisTimeoutMs: 60,
        runQuickPrompt: async (agentId, _prompt, _history, overrides) => {
          if (agentId === coord.id) {
            // Hang Coordinator synthesis until its timeout AbortSignal fires.
            await new Promise((_resolve, reject) => {
              overrides.signal?.addEventListener("abort", () => reject(new Error("Synthesis timed out")), {
                once: true,
              });
            });
          }
          return "Worker finished cleanly";
        },
      });

      const finished = await swarmService.launchSwarm({
        title: "Synthesis timeout check",
        goal: "Verify synthesis timeout fallback",
        coordinatorAgentId: coord.id,
        workers: [
          { name: "worker-a", agentId: worker.id, taskBrief: "Run checks", workspaceMode: "inherit" },
        ],
      });
      assert.equal(finished.status, "completed");
      assert.match(finished.summary, /Worker finished cleanly/);

      // Mark worker failed and verify ESTOP blocks retryFailedWorkers
      const failedWorkerId = finished.workers[0]?.id;
      assert.ok(failedWorkerId);
      db.swarms.updateSwarmWorker(failedWorkerId, { status: "failed", error: "transient" });
      estop = true;
      await assert.rejects(() => swarmService.retryFailedWorkers(finished.id), /Emergency Stop \(ESTOP\)/i);
    } finally {
      db.close();
    }
  });

  it("propagates AbortSignal into QuickJS execute_code and browser run_script sandboxes", async () => {
    // 1. Pre-aborted signal returns immediately
    const preAborted = new AbortController();
    preAborted.abort();
    const codePre = await runSandboxedCodeExecution(
      "return 1;",
      async () => ({ content: "", isError: false }),
      {
        signal: preAborted.signal,
      },
    );
    assert.equal(codePre.ok, false);
    assert.match(codePre.error ?? "", /aborted/i);

    const browserPre = await runSandboxedBrowserScript("return 1;", async () => ({ ok: true }), "tab-1", {
      signal: preAborted.signal,
    });
    assert.equal(browserPre.ok, false);
    assert.match(browserPre.error ?? "", /aborted/i);

    // 2. In-flight abort cuts off awaiting nested tool/step promptly
    const codeCtrl = new AbortController();
    setTimeout(() => codeCtrl.abort(new Error("Owner cancelled execute_code")), 40);
    const codeStarted = Date.now();
    const codeAborted = await runSandboxedCodeExecution(
      'await readFile("slow.txt"); return "done";',
      async () => await new Promise(() => {}),
      { timeoutMs: 5_000, signal: codeCtrl.signal },
    );
    assert.equal(codeAborted.ok, false);
    assert.match(codeAborted.error ?? "", /Owner cancelled execute_code|aborted/i);
    assert.ok(Date.now() - codeStarted < 2_000);

    const browserCtrl = new AbortController();
    setTimeout(() => browserCtrl.abort(new Error("Owner cancelled browser script")), 40);
    const browserStarted = Date.now();
    const browserAborted = await runSandboxedBrowserScript(
      "await snapshot(); return 'done';",
      async () => await new Promise(() => {}),
      "tab-2",
      { timeoutMs: 5_000, signal: browserCtrl.signal },
    );
    assert.equal(browserAborted.ok, false);
    assert.match(browserAborted.error ?? "", /Owner cancelled browser script|aborted/i);
    assert.ok(Date.now() - browserStarted < 2_000);
  });
});

describe("Knowledge RAG, Hybrid Memory, Search SSRF, Snapshot FTS, and Tool Readiness", () => {
  it("clears stale chunks on empty/unreadable files, indexes Obsidian Data/Agents/Skills folders, and queues force reindex", async () => {
    const dir = makeTempDir("sapbot-rag-scale-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    try {
      const obsidianRoot = path.join(dir, "obsidian-vault");
      mkdirSync(path.join(obsidianRoot, "Data"), { recursive: true });
      mkdirSync(path.join(obsidianRoot, "Agents"), { recursive: true });
      mkdirSync(path.join(obsidianRoot, "Skills"), { recursive: true });
      db.saveKnowledgeSyncConfig({
        ...db.getKnowledgeSyncConfig(),
        obsidianVaultPath: obsidianRoot,
      });

      writeFileSync(path.join(obsidianRoot, "Data", "metrics.md"), "# Metrics\nObsidian Data folder note.\n");
      writeFileSync(
        path.join(obsidianRoot, "Agents", "roster.md"),
        "# Roster\nObsidian Agents folder note.\n",
      );
      writeFileSync(path.join(obsidianRoot, "Skills", "guide.md"), "# Guide\nObsidian Skills folder note.\n");

      // Internal Shared/Data should still be excluded
      mkdirSync(path.join(workspaceManager.sharedRoot, "Data"), { recursive: true });
      writeFileSync(
        path.join(workspaceManager.sharedRoot, "Data", "internal.md"),
        "InternalExcludedSentinel778899",
      );

      const notePath = path.join(obsidianRoot, "volatile.md");
      writeFileSync(notePath, "# Volatile\nUniqueStaleToken987654321\n");

      const first = await reindexKnowledgeBase({ db, workspaceManager });
      assert.equal(first.indexedFiles, 4);

      const dataHits = await searchKnowledgeBase({
        db,
        workspaceManager,
        query: "Obsidian Data folder note",
        autoIndex: false,
      });
      assert.ok(dataHits.some((h) => h.relativePath.includes("Obsidian/Data/metrics.md")));

      const internalHits = await searchKnowledgeBase({
        db,
        workspaceManager,
        query: "InternalExcludedSentinel778899",
        autoIndex: false,
      });
      assert.equal(internalHits.length, 0);
      assert.equal(
        db.knowledgeRag.listDocuments().some((d) => d.filePath.endsWith("internal.md")),
        false,
      );

      // Replace volatile.md with whitespace-only content (size > 0, 0 chunks)
      writeFileSync(notePath, "   \n  \n");
      const second = await reindexKnowledgeBase({ db, workspaceManager });
      assert.equal(second.indexedFiles, 0);

      // Stale chunks must be cleared immediately
      const staleHits = await searchKnowledgeBase({
        db,
        workspaceManager,
        query: "UniqueStaleToken987654321",
        autoIndex: false,
      });
      assert.equal(staleHits.length, 0);

      // Third incremental pass skips volatile.md immediately via stored hash (no endless loop)
      const third = await reindexKnowledgeBase({ db, workspaceManager });
      assert.equal(third.indexedFiles, 0);
      assert.equal(third.unchangedFiles, 4);

      // Concurrent force: true reindex queues behind an in-flight non-forced reindex instead of being dropped
      const [nonForced, forced] = await Promise.all([
        reindexKnowledgeBase({ db, workspaceManager, force: false }),
        reindexKnowledgeBase({ db, workspaceManager, force: true }),
      ]);
      assert.equal(nonForced.indexedFiles, 0);
      assert.equal(forced.indexedFiles, 3);

      // Verify searchKnowledgeBaseWithDiagnostics reuses freshnessCache cleanly
      const diagRes = await searchKnowledgeBaseWithDiagnostics({
        db,
        workspaceManager,
        query: "Obsidian Agents folder",
        autoIndex: false,
      });
      assert.equal(diagRes.diagnostics.status, "ok");
      assert.equal(diagRes.diagnostics.missingDocumentCount, 0);

      // Verify portable snapshot rebuilds knowledge_chunks_fts cleanly
      const snapshotPath = path.join(dir, "portable-snapshot.db");
      db.exportPortableBackup(snapshotPath);
      const snapDb = new DatabaseSync(snapshotPath);
      try {
        const row = snapDb
          .prepare(
            "SELECT COUNT(*) AS cnt FROM knowledge_chunks_fts WHERE knowledge_chunks_fts MATCH 'Obsidian'",
          )
          .get() as { cnt?: number };
        assert.ok((row.cnt ?? 0) > 0);
      } finally {
        snapDb.close();
      }
    } finally {
      db.close();
    }
  });

  it("batches Hybrid Memory embedding backfills into a single transaction", async () => {
    let singleUpserts = 0;
    const batches: Array<readonly MemoryEmbeddingUpsertRecord[]> = [];
    const now = new Date().toISOString();
    const mockStore: HybridMemoryStoreAdapter = {
      searchMemoriesFts: () => [],
      listVisibleMemories: () => [
        {
          id: "m1",
          agentId: "ag1",
          content: "Deployment server uses Docker Compose",
          tags: ["ops"],
          scope: "private",
          channelId: null,
          threadId: null,
          memoryType: "semantic",
          confidence: 0.9,
          validUntil: null,
          supersededById: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "m2",
          agentId: "ag1",
          content: "Backup schedule runs nightly",
          tags: ["ops"],
          scope: "private",
          channelId: null,
          threadId: null,
          memoryType: "semantic",
          confidence: 0.9,
          validUntil: null,
          supersededById: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
      getMemoryEmbeddings: () => new Map(),
      upsertMemoryEmbedding: () => {
        singleUpserts += 1;
      },
      upsertMemoryEmbeddingsBatch: (records) => {
        batches.push(records);
      },
    };

    const hits = await searchMemoriesHybrid(mockStore, "ag1", "Docker Compose");
    assert.ok(hits.length > 0);
    assert.equal(singleUpserts, 0);
    assert.equal(batches.length, 1);
    assert.equal(batches[0]?.length, 2);
  });

  it("enforces redirect: 'manual' on local SearXNG and validates embedding provider base URLs", async () => {
    let capturedInit: RequestInit | undefined;
    const res = await executeWebSearch(
      { query: "sapbot release notes", maxResults: 3, signal: new AbortController().signal },
      {
        serverSettings: {
          ...DEFAULT_SERVER_SETTINGS,
          webSearchProvider: "searxng",
          webSearchFallbackPolicy: "strict",
          webSearchSearxngUrl: "http://127.0.0.1:8888",
        },
        localFetchFn: (async (_input: string | URL | Request, init?: RequestInit) => {
          capturedInit = init;
          return new Response(
            JSON.stringify({
              results: [{ title: "SapBot", url: "https://example.com", content: "Release notes" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }) as typeof fetch,
      },
    );
    assert.equal(res.providerUsed, "searxng");
    assert.equal(capturedInit?.redirect, "manual");

    // Embedding provider rejects private/metadata base URLs without calling fetchImpl
    let fetchCalled = false;
    const forbiddenFetch = (async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    const openaiBlocked = await generateEmbeddingVector("hello world", {
      openaiApiKey: "sk-test",
      openaiBaseUrl: "http://169.254.169.254/latest/meta-data",
      preferredProvider: "openai",
      fetchImpl: forbiddenFetch,
    });
    assert.equal(openaiBlocked.provider, "local");
    assert.equal(fetchCalled, false);

    const ollamaBlocked = await generateEmbeddingVector("hello world", {
      ollamaBaseUrl: "http://10.0.0.42:11434",
      preferredProvider: "ollama",
      fetchImpl: forbiddenFetch,
    });
    assert.equal(ollamaBlocked.provider, "local");
    assert.equal(fetchCalled, false);
  });

  it("populates MCP lastUsedAt in Tool Readiness diagnostics", () => {
    const dir = makeTempDir("sapbot-mcp-readiness-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    try {
      const server = db.createMcpServer({
        name: "Linear Tracker",
        transport: "http",
        url: "https://mcp.linear.app/sse",
        args: [],
        env: {},
        headers: {},
        enabled: true,
      });
      db.updateMcpServerProbe(
        server.id,
        "connected",
        [{ name: "list_issues", description: "List issues", inputSchemaJson: "{}" }],
        null,
      );
      db.appendAuditLog({
        actor: "Agent",
        category: "tool",
        action: "mcp__linear_tracker__list_issues",
        detail: "Fetched issues via MCP server",
      });

      const summary = buildReadinessDiagnostics({
        db,
        workspaceManager: ws,
        providers: [],
        hostMode: "local",
        macNodeConnected: false,
        macNodeMode: null,
        env: {},
      });
      const mcpRow = summary.tools?.find((t) => t.id === `mcp:${server.id}`);
      assert.ok(mcpRow);
      assert.ok(mcpRow.lastUsedAt, "Expected MCP server row to populate lastUsedAt from tool audit logs");
    } finally {
      db.close();
    }
  });

  it("keeps global neutral defaults and a clean CHANGELOG v0.12.0 boundary", () => {
    const defaults = PersonalSettingsSchema.parse({});
    assert.equal(defaults.language, "en");
    assert.equal(DEFAULT_PERSONAL_SETTINGS.language, "en");
    assert.equal(defaults.voiceWakePhrases[0], "hey sap");

    const changelog = readFileSync(path.join(REPO_ROOT, "CHANGELOG.md"), "utf8");
    const unreleasedIdx = changelog.indexOf("## [Unreleased]");
    const v012Idx = changelog.indexOf("## [0.12.0] - 2026-12-29");
    const v011Idx = changelog.indexOf("## [0.11.0] - 2026-12-28");
    assert.ok(unreleasedIdx !== -1 && v012Idx > unreleasedIdx && v011Idx > v012Idx);
    const v012Section = changelog.slice(v012Idx, v011Idx);
    assert.equal(v012Section.includes("Workflow Recovery Timeline"), false);
    assert.equal(v012Section.includes("Tool Readiness Status"), false);
    assert.equal(v012Section.includes("Skill Review Overlap Preview"), false);
  });
});
