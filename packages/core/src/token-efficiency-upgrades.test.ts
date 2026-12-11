import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { AgentSchema, getProviderDescriptor, type ServerSettings } from "@sapbot/contracts";
import { AnthropicApiDriver } from "./providers/anthropic-driver.js";
import { condenseToolResultForLlm, pruneTurnHistoryForContext } from "./providers/loop-guard.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator, selectLightweightUtilityModel } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Token efficiency & quality upgrades", () => {
  const tempDirs: string[] = [];
  const originalFetch = globalThis.fetch;

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  async function setupOrchestratorHarness() {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-eff-test-"));
    tempDirs.push(root);
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(root);
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry(),
      routinePollMs: 60_000,
    });
    return { root, db, workspaceManager, orchestrator };
  }

  it("1. Defers non-core builtin tools when deferBuiltins=true, unlocks via tool_search, and summarizes MCP servers in prompt", async () => {
    const { root, db, workspaceManager, orchestrator } = await setupOrchestratorHarness();
    try {
      const createdAgent = orchestrator.createAgent({
        name: "Tiered Agent",
        role: "Engineer",
        accent: "amber",
        providerId: "claude",
        systemPrompt: "Follow best practices.",
        permissionMode: "workspace-only",
      });
      const agent = orchestrator.updateAgent({
        id: createdAgent.id,
        computerUse: true,
      });

      const fullSpecs = orchestrator.toolEngine.listOpenAiToolSpecs(agent);
      const tieredSpecs = orchestrator.toolEngine.listOpenAiToolSpecs(agent, {
        threadId: "thread-tier-1",
        deferBuiltins: true,
        deferMcpThreshold: 8,
      });

      assert.ok(fullSpecs.length > 35, `Expected full builtin specs > 35, got ${fullSpecs.length}`);
      assert.ok(tieredSpecs.length <= 26, `Expected tiered specs <= 26, got ${tieredSpecs.length}`);
      assert.equal(
        tieredSpecs.some((s) => s.function.name === "read_file"),
        true,
      );
      assert.equal(
        tieredSpecs.some((s) => s.function.name === "mcp_manage_connections"),
        true,
      );
      assert.equal(
        tieredSpecs.some((s) => s.function.name === "request_api_key"),
        true,
      );
      assert.equal(
        tieredSpecs.some((s) => s.function.name === "tool_search"),
        true,
      );
      assert.equal(
        tieredSpecs.some((s) => s.function.name === "computer_use"),
        true,
      );
      assert.equal(
        tieredSpecs.some((s) => s.function.name === "execute_data"),
        false,
      );

      const searchRes = await orchestrator.toolEngine.executeTool(
        "tool_search",
        { query: "execute_data", source: "builtin" },
        {
          agent,
          threadId: "thread-tier-1",
          messageId: "msg-tier-1",
          signal: new AbortController().signal,
          serverSettings: orchestrator.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(searchRes.isError, false);

      const afterUnlockSpecs = orchestrator.toolEngine.listOpenAiToolSpecs(agent, {
        threadId: "thread-tier-1",
        deferBuiltins: true,
        deferMcpThreshold: 8,
      });
      assert.equal(
        afterUnlockSpecs.some((s) => s.function.name === "execute_data"),
        true,
      );

      // Thread isolation: another thread still sees deferred list
      const otherThreadSpecs = orchestrator.toolEngine.listOpenAiToolSpecs(agent, {
        threadId: "thread-tier-2",
        deferBuiltins: true,
        deferMcpThreshold: 8,
      });
      assert.equal(
        otherThreadSpecs.some((s) => s.function.name === "execute_data"),
        false,
      );

      // Compact MCP server summary in system prompt instead of listing every single verbose MCP tool
      const srv = db.createMcpServer({
        name: "NotionWorkspace",
        transport: "stdio",
        command: "npx",
        args: ["-y", "notion-mcp"],
        env: {},
        headers: {},
        enabled: true,
      });
      const mcpTools = Array.from({ length: 12 }, (_, idx) => ({
        name: `notion_op_${idx}`,
        description: `Long verbose Notion operation description number ${idx} with lots of redundant text`,
        inputSchemaJson: JSON.stringify({ type: "object", properties: {} }),
      }));
      const connectedSrv = { ...srv, status: "connected" as const, tools: mcpTools };
      const sysPrompt = workspaceManager.buildEffectiveSystemPrompt(agent, [], [], {
        mcpServers: [connectedSrv],
        activePrompt: "Check workspace files",
      });
      assert.match(sysPrompt, /Connected MCP Servers/);
      assert.match(sysPrompt, /\[NotionWorkspace\] 12 tools/);
      assert.match(sysPrompt, /\+6 more/);
      assert.doesNotMatch(sysPrompt, /Long verbose Notion operation description/);
      assert.ok(root.length > 0);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("2. Condenses oversized tool outputs while stripping ANSI escapes and preserving diagnostics", () => {
    const ansiInput = "\x1B[32mPASS\x1B[0m short\r\n\r\n\r\nok";
    assert.equal(condenseToolResultForLlm(ansiInput), "PASS short\n\nok");

    const headBlock = Array.from({ length: 120 }, (_, i) => `head-line-${i}: normal build info`).join("\n");
    const middleNoise = Array.from({ length: 500 }, (_, i) =>
      i === 240
        ? "ERROR: TypeError: Cannot read properties of undefined (reading 'cache_control')"
        : `noise-line-${i}: compiling module chunk_${i}.ts`,
    ).join("\n");
    const tailBlock = Array.from({ length: 120 }, (_, i) => `tail-line-${i}: summary status ok`).join("\n");
    const hugeOutput = `${headBlock}\n${middleNoise}\n${tailBlock}`;

    const condensed = condenseToolResultForLlm(hugeOutput, {
      maxChars: 4000,
      toolName: "run_command",
    });

    assert.ok(condensed.length < hugeOutput.length);
    assert.match(condensed, /head-line-0/);
    assert.match(condensed, /tail-line-119/);
    assert.match(condensed, /Key diagnostics from omitted section/);
    assert.match(condensed, /Cannot read properties of undefined/);
    assert.match(condensed, /middle chars condensed/);
    assert.match(condensed, /run_command/);
  });

  it("3. Attaches multi-breakpoint Anthropic cache_control on system, tools[-1], and messages[-2] safely", async () => {
    const capturedPayloads: Array<Record<string, unknown>> = [];
    let callCount = 0;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      callCount += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedPayloads.push(body);

      const sseChunks: string[] = [];
      if (callCount === 1) {
        sseChunks.push(
          `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 100 } } })}\n\n`,
          `data: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "thinking", thinking: "" },
          })}\n\n`,
          `data: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "thinking_delta", thinking: "Inspecting..." },
          })}\n\n`,
          `data: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "signature_delta", signature: "sig_123" },
          })}\n\n`,
          `data: ${JSON.stringify({
            type: "content_block_start",
            index: 1,
            content_block: { type: "tool_use", id: "toolu_1", name: "read_file" },
          })}\n\n`,
          `data: ${JSON.stringify({
            type: "content_block_delta",
            index: 1,
            delta: { type: "input_json_delta", partial_json: '{"path":"package.json"}' },
          })}\n\n`,
          `data: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        );
      } else {
        sseChunks.push(
          `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 50, cache_read_input_tokens: 90 } } })}\n\n`,
          `data: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Done." },
          })}\n\n`,
          `data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 12 } })}\n\n`,
          `data: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        );
      }

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(sseChunks.join("")));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }) as typeof fetch;

    const driver = new AnthropicApiDriver();
    const descriptor = getProviderDescriptor("anthropic");
    assert.ok(descriptor);

    const agent = AgentSchema.parse({
      id: "agent-anth",
      name: "AnthropicBot",
      role: "Dev",
      accent: "amber",
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      systemPrompt: "",
      workspacePath: "/tmp",
      allowedFolders: [],
      excludedFolders: [],
      permissionMode: "workspace-only",
      computerUse: false,
      allowAutomation: false,
      reasoningEffort: "high",
      activeThreadId: null,
      customCommand: null,
      status: "idle",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const hugeToolResult = "X".repeat(16_000);
    const events: string[] = [];
    for await (const ev of driver.runTurn(descriptor, {
      agent,
      threadId: "t-anth",
      prompt: "Check package.json",
      attachments: [],
      systemPrompt: "You are a helpful coding assistant.",
      history: [
        { role: "user", content: "Earlier question" },
        { role: "assistant", content: "Earlier answer" },
      ],
      sessionId: null,
      apiKey: "sk-ant-test",
      baseUrl: "https://api.anthropic.com/v1",
      accountProfileDir: null,
      sharedRoot: "/tmp",
      mcpBridge: null,
      additionalMcpServers: [],
      openAiTools: [
        { type: "function", function: { name: "read_file", description: "Read", parameters: {} } },
        { type: "function", function: { name: "write_file", description: "Write", parameters: {} } },
      ],
      executeTool: async () => ({ content: hugeToolResult, isError: false }),
      requestPermission: async () => ({ approved: true, alwaysAllow: true }),
      promptCacheTtl: "5m",
      signal: new AbortController().signal,
    })) {
      if (ev.type === "text-delta") events.push(ev.text);
    }

    assert.equal(events.join(""), "Done.");
    assert.equal(capturedPayloads.length, 2);

    // Check turn 2 payload for 3 breakpoints: system, tools[last], and messages[length - 2] (skipping thinking!)
    const turn2 = capturedPayloads[1];
    assert.ok(turn2);
    const sys = turn2.system as Array<{ cache_control?: unknown }>;
    assert.deepEqual(sys[0]?.cache_control, { type: "ephemeral" });

    const tools = turn2.tools as Array<{ cache_control?: unknown }>;
    assert.equal(tools[0]?.cache_control, undefined);
    assert.deepEqual(tools[1]?.cache_control, { type: "ephemeral" });

    const msgs = turn2.messages as Array<{
      role: string;
      content: Array<{ type: string; cache_control?: unknown; content?: string }>;
    }>;
    const cachedMsg = msgs[msgs.length - 2];
    assert.ok(cachedMsg);
    const hasCacheOnThinking = cachedMsg.content.some(
      (b) => (b.type === "thinking" || b.type === "redacted_thinking") && Boolean(b.cache_control),
    );
    assert.equal(hasCacheOnThinking, false);
    assert.equal(
      cachedMsg.content.some((b) => b.type !== "thinking" && Boolean(b.cache_control)),
      true,
    );

    const lastMsg = msgs[msgs.length - 1];
    assert.ok(lastMsg);
    const toolResultBlock = lastMsg.content.find((b) => b.type === "tool_result");
    assert.ok(toolResultBlock?.content && toolResultBlock.content.length < hugeToolResult.length);
  });

  it("4. Selects lightweight utility models safely and supports minimalContext + disableTools in background runs", async () => {
    assert.equal(selectLightweightUtilityModel("claude", "claude-opus-5-5"), "claude-haiku-5-5");
    assert.equal(selectLightweightUtilityModel("claude", "claude-haiku-5-5"), null);
    assert.equal(
      selectLightweightUtilityModel("anthropic", "claude-sonnet-4-6"),
      "claude-haiku-4-5-20251001",
    );
    assert.equal(selectLightweightUtilityModel("anthropic", "claude-haiku-4-5-20251001"), null);
    assert.equal(selectLightweightUtilityModel("codex", "gpt-6.1-sol"), "gpt-5.4-mini");
    assert.equal(selectLightweightUtilityModel("codex", "gpt-5.4-mini"), null);
    assert.equal(selectLightweightUtilityModel("openai", "gpt-5.4"), "gpt-5.4-mini");
    assert.equal(selectLightweightUtilityModel("openai", "gpt-4.1"), "gpt-4.1-mini");
    assert.equal(selectLightweightUtilityModel("openai", "gpt-4.1-mini"), null);
    assert.equal(selectLightweightUtilityModel("gemini", "gemini-3.1-pro"), "gemini-2.5-flash");
    assert.equal(selectLightweightUtilityModel("antigravity", "gemini-4-hydrogen-high"), "gemini-2.5-flash");
    assert.equal(selectLightweightUtilityModel("gemini", "gemini-2.5-flash"), null);
    // Custom proxy, local Ollama/LMStudio, or unknown providers must NOT be overridden
    assert.equal(selectLightweightUtilityModel("openai", "gpt-5.4", "https://my-proxy.internal/v1"), null);
    assert.equal(selectLightweightUtilityModel("ollama", "qwen3:8b"), null);
    assert.equal(selectLightweightUtilityModel("custom-proxy", "model-x"), null);

    const { db, workspaceManager, orchestrator } = await setupOrchestratorHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "SummaryBot",
        role: "Summarizer",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        systemPrompt:
          "Very long custom agent instruction block that is unnecessary during background compaction.",
        permissionMode: "workspace-only",
      });
      db.createMemory({
        agentId: agent.id,
        content: "Long persistent memory entry for regular turns",
        tags: ["core"],
      });
      db.setSharedKv({
        namespace: "global",
        key: "release_notes",
        value: "Verbose KV payload",
        updatedByAgentId: agent.id,
      });

      const minimalPrompt = workspaceManager.buildEffectiveSystemPrompt(
        agent,
        db.listMemories(agent.id),
        [],
        {
          sharedKv: db.listSharedKv(),
          serverSettings: orchestrator.getServerSettings() as ServerSettings,
          minimalBackgroundMode: true,
        },
      );
      assert.doesNotMatch(minimalPrompt, /Very long custom agent instruction/);
      assert.doesNotMatch(minimalPrompt, /Persistent Memories/);
      assert.doesNotMatch(minimalPrompt, /Shared Cross-Agent Key-Value/);
      assert.match(minimalPrompt, /You are SummaryBot/);

      // Spy on openai provider fetch to verify minimalContext + disableTools behavior via runQuickPrompt
      db.saveProviderCredential({
        providerId: "openai",
        apiKey: "sk-test-123",
        baseUrl: "https://api.openai.com/v1",
      });
      let capturedQuickBody: Record<string, unknown> | null = null;
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        capturedQuickBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `data: ${JSON.stringify({ choices: [{ delta: { content: "- Concise summary bullet" } }] })}\n\ndata: [DONE]\n\n`,
              ),
            );
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }) as typeof fetch;

      const reply = await orchestrator.runQuickPrompt(agent.id, "Summarize earlier context", [], {
        nonInteractive: true,
        minimalContext: true,
        disableTools: true,
        overrideModel: "gpt-5.4-mini",
      });
      assert.equal(reply, "- Concise summary bullet");
      assert.ok(capturedQuickBody);
      assert.equal((capturedQuickBody as Record<string, unknown>).model, "gpt-5.4-mini");
      assert.equal((capturedQuickBody as Record<string, unknown>).tools, undefined);
      const msgs = (capturedQuickBody as { messages: Array<{ role: string; content: string }> }).messages;
      const sysMsg = msgs.find((m) => m.role === "system")?.content ?? "";
      assert.doesNotMatch(sysMsg, /Long persistent memory entry/);
      assert.doesNotMatch(sysMsg, /Verbose KV payload/);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("5. Progressively prunes old code blocks and long dumps while keeping the recent 6 turns verbatim", () => {
    const bigCode = "const x = 1;\n".repeat(40);
    const oldVerboseMessage = `Here is the file dump:\n\`\`\`ts\n${bigCode}\`\`\`\n${"extra line details ".repeat(70)}`;
    const recentVerboseMessage = `Recent code:\n\`\`\`ts\n${bigCode}\`\`\`\n${"recent detail ".repeat(70)}`;

    const history = [
      { role: "system", content: `System pinned context ${"S".repeat(1200)}` },
      { role: "user", content: oldVerboseMessage },
      { role: "assistant", content: oldVerboseMessage },
      // 6 most recent turns:
      { role: "user", content: "recent-1" },
      { role: "assistant", content: "recent-2" },
      { role: "user", content: "recent-3" },
      { role: "assistant", content: recentVerboseMessage },
      { role: "user", content: "recent-5" },
      { role: "assistant", content: "recent-6" },
    ];

    const pruned = pruneTurnHistoryForContext(history, {
      keepFullRecentCount: 6,
      maxOldMessageChars: 900,
    });

    assert.equal(pruned.length, history.length);
    // System message untouched
    assert.equal(pruned[0]?.content, history[0]?.content);
    // Older turns condensed
    const prunedOld1 = pruned[1];
    const prunedOld2 = pruned[2];
    assert.ok(prunedOld1 && prunedOld2);
    assert.match(prunedOld1.content, /code block omitted/);
    assert.ok(prunedOld1.content.length < oldVerboseMessage.length);
    assert.ok(prunedOld2.content.length < oldVerboseMessage.length);
    // Last 6 turns kept 100% verbatim
    for (let i = 3; i < history.length; i += 1) {
      assert.equal(pruned[i]?.content, history[i]?.content);
    }
  });
});
