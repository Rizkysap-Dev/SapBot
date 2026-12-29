import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { AgentSchema, getProviderDescriptor } from "@sapbot/contracts";
import { selectHistoryMessagesForContext } from "./providers/history-window.js";
import { streamOpenAiChatWithTools } from "./providers/openai-tool-loop.js";
import { isParallelSafeToolCall, partitionToolCallWaves } from "./providers/tool-parallelism.js";
import { buildCommandCenterOverview } from "./services/memory-graph.js";
import {
  buildDeepResearchQueries,
  executeWebSearch,
  normalizeUrlForDedup,
  type PublicFetchFn,
  runDeepResearch,
} from "./services/web-search-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { EXECUTE_CODE_ALLOWED_TOOLS, runSandboxedCodeExecution } from "./tools/code-execution-sandbox.js";
import { isUntrustedExternalToolName } from "./tools/external-content-guard.js";

const tempDirs: string[] = [];

function makeTempDb(): SapBotDatabase {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-w15a-"));
  tempDirs.push(dir);
  return new SapBotDatabase(path.join(dir, "sapbot.db"));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave 15A — Speed Fixes, Parallel Tools, History Window, Multi-Search & Deep Research", () => {
  it("counts 'queued' message_queue rows accurately in buildCommandCenterOverview", () => {
    const db = makeTempDb();
    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Researcher",
        role: "Analyst",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: tempDirs[tempDirs.length - 1] ?? os.tmpdir(),
        permissionMode: "turbo",
      });
      db.enqueueMessage({
        agentId: agent.id,
        threadId: defaultThread.id,
        prompt: "Task 1",
        attachments: [],
      });
      db.enqueueMessage({
        agentId: agent.id,
        threadId: defaultThread.id,
        prompt: "Task 2",
        attachments: [],
      });

      const overview = buildCommandCenterOverview({
        db,
        estop: { engaged: false, engagedAt: null, engagedBy: null, reason: null, filePath: null },
        systemMetrics: {
          cpuModel: "test-cpu",
          cpuCores: 4,
          loadAvg1m: 0.2,
          totalMemoryGb: 16,
          freeMemoryGb: 8,
          usedMemoryPercent: 50,
          uptimeHours: 1,
          platform: process.platform,
          arch: process.arch,
          workspaceDiskBytes: 0,
        },
      });

      assert.equal(overview.queues.pending, 2);
      const card = overview.agents.find((a) => a.id === agent.id);
      assert.ok(card);
      assert.equal(card.queuedCount, 2);
    } finally {
      db.close();
    }
  });

  it("selectHistoryMessagesForContext keeps >24 messages within budget and trims safely on small windows", () => {
    const fortyMessages = Array.from({ length: 40 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Turn ${i + 1}: short message content for verification.`,
    }));

    const fullWindow = selectHistoryMessagesForContext(fortyMessages, { maxContextTokens: 200_000 });
    assert.equal(fullWindow.length, 40);
    assert.ok(fullWindow[0]?.content.includes("Turn 1:"));
    assert.ok(fullWindow[39]?.content.includes("Turn 40:"));

    const hugeMessages = Array.from({ length: 30 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Msg ${i + 1}: ${"x".repeat(4_000)}`,
    }));
    const tightWindow = selectHistoryMessagesForContext(hugeMessages, { maxContextTokens: 16_000 });
    assert.ok(tightWindow.length < 30);
    assert.ok(tightWindow.length >= 6);
    assert.ok(tightWindow[tightWindow.length - 1]?.content.includes("Msg 30:"));
  });

  it("partitions consecutive read-only tools into parallel waves and keeps mutating tools sequential", () => {
    assert.equal(isParallelSafeToolCall("read_file"), true);
    assert.equal(isParallelSafeToolCall("deep_research"), true);
    assert.equal(isParallelSafeToolCall("mcp__github__list_issues"), true);
    assert.equal(isParallelSafeToolCall("write_file"), false);
    assert.equal(isParallelSafeToolCall("run_command"), false);
    assert.equal(isParallelSafeToolCall("mcp__github__create_issue"), false);

    const calls = [
      { id: "1", name: "read_file" },
      { id: "2", name: "grep_search" },
      { id: "3", name: "web_search" },
      { id: "4", name: "edit_file" },
      { id: "5", name: "read_file" },
      { id: "6", name: "list_files" },
    ];
    const waves = partitionToolCallWaves(calls);
    assert.equal(waves.length, 3);
    assert.equal(waves[0]?.parallel, true);
    assert.deepEqual(
      waves[0]?.calls.map((c) => c.id),
      ["1", "2", "3"],
    );
    assert.equal(waves[1]?.parallel, false);
    assert.deepEqual(
      waves[1]?.calls.map((c) => c.id),
      ["4"],
    );
    assert.equal(waves[2]?.parallel, true);
    assert.deepEqual(
      waves[2]?.calls.map((c) => c.id),
      ["5", "6"],
    );
  });

  it("executes consecutive read-only tool calls concurrently in streamOpenAiChatWithTools while preserving result order", async () => {
    const origFetch = globalThis.fetch;
    let requestIndex = 0;
    const seenToolResultOrder: string[] = [];

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      requestIndex += 1;
      if (requestIndex === 1) {
        const sse = [
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_a",
                      function: { name: "read_file", arguments: '{"path":"a.txt"}' },
                    },
                    {
                      index: 1,
                      id: "call_b",
                      function: { name: "read_file", arguments: '{"path":"b.txt"}' },
                    },
                    {
                      index: 2,
                      id: "call_c",
                      function: { name: "read_file", arguments: '{"path":"c.txt"}' },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
          })}\n\n`,
          "data: [DONE]\n\n",
        ].join("");
        return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ role: string; tool_call_id?: string }>;
      };
      for (const msg of parsedBody.messages ?? []) {
        if (msg.role === "tool" && msg.tool_call_id) {
          seenToolResultOrder.push(msg.tool_call_id);
        }
      }
      const finalSse = [
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "All 3 files read." }, finish_reason: "stop" }],
        })}\n\n`,
        "data: [DONE]\n\n",
      ].join("");
      return new Response(finalSse, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;

    let activeCount = 0;
    let peakConcurrency = 0;

    try {
      const descriptor = getProviderDescriptor("openai");
      assert.ok(descriptor);
      const agent = AgentSchema.parse({
        id: "a1",
        name: "Coder",
        role: "Dev",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: "/tmp",
        permissionMode: "turbo",
        status: "idle",
        activeThreadId: "t1",
        customCommand: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });

      const events = [];
      for await (const ev of streamOpenAiChatWithTools({
        descriptor,
        endpoint: "https://api.openai.com/v1/chat/completions",
        model: "gpt-4o",
        apiKey: "sk-test",
        input: {
          agent,
          threadId: "t1",
          prompt: "Read a, b, c",
          attachments: [],
          systemPrompt: "You are helpful.",
          history: [],
          openAiTools: [
            {
              type: "function",
              function: { name: "read_file", description: "Read", parameters: { type: "object" } },
            },
          ],
          executeTool: async (_name, rawArgs) => {
            activeCount += 1;
            peakConcurrency = Math.max(peakConcurrency, activeCount);
            const argsStr = typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs);
            const delayMs = argsStr.includes("a.txt") ? 35 : argsStr.includes("b.txt") ? 20 : 5;
            await new Promise((r) => setTimeout(r, delayMs));
            activeCount -= 1;
            return { content: `content of ${argsStr}`, isError: false };
          },
          signal: new AbortController().signal,
        },
      })) {
        events.push(ev);
      }

      assert.equal(peakConcurrency, 3);
      assert.deepEqual(seenToolResultOrder, ["call_a", "call_b", "call_c"]);
      assert.equal(
        events.some((e) => e.type === "text-delta" && e.text.includes("All 3 files read.")),
        true,
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("routes multi-provider web_search (Tavily, Brave, Exa, Perplexity, SearXNG, Vault) and falls back cleanly to DuckDuckGo", async () => {
    const db = makeTempDb();
    try {
      const tavilyVault = db.createVaultItem({
        label: "Tavily Production Key",
        itemType: "api-key",
        username: "",
        secret: "tvly-secret-123",
        domain: "tavily",
        notes: "",
        allowedAgentIds: ["agent-allowed"],
      });

      const seenRequests: string[] = [];
      const mockFetch: PublicFetchFn = async (rawUrl, init) => {
        seenRequests.push(rawUrl);
        if (rawUrl.includes("api.tavily.com")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as { api_key?: string };
          assert.equal(body.api_key, "tvly-secret-123");
          return {
            finalUrl: new URL(rawUrl),
            response: new Response(
              JSON.stringify({
                answer: "Tavily synthesized answer",
                results: [{ title: "Tavily Hit", url: "https://example.com/t", content: "Tavily snippet" }],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          };
        }
        if (rawUrl.includes("api.search.brave.com")) {
          return {
            finalUrl: new URL(rawUrl),
            response: new Response("rate limited", { status: 429 }),
          };
        }
        if (rawUrl.includes("html.duckduckgo.com")) {
          return {
            finalUrl: new URL(rawUrl),
            response: new Response(
              `<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fddg">DDG Hit</a><a class="result__snippet">DDG Snippet</a>`,
              { status: 200, headers: { "content-type": "text/html" } },
            ),
          };
        }
        throw new Error(`Unexpected URL: ${rawUrl}`);
      };

      const tavilyRes = await executeWebSearch(
        { query: "sapbot architecture", signal: new AbortController().signal },
        {
          db,
          agentId: "agent-allowed",
          serverSettings: { webSearchProvider: "auto", webSearchVaultItemId: tavilyVault.id },
          env: {},
          fetchFn: mockFetch,
        },
      );
      assert.equal(tavilyRes.providerUsed, "tavily");
      assert.equal(tavilyRes.answer, "Tavily synthesized answer");
      assert.equal(tavilyRes.results[0]?.url, "https://example.com/t");

      const deniedRes = await executeWebSearch(
        { query: "sapbot architecture", signal: new AbortController().signal },
        {
          db,
          agentId: "agent-other",
          serverSettings: { webSearchProvider: "auto", webSearchVaultItemId: tavilyVault.id },
          env: {},
          fetchFn: mockFetch,
        },
      );
      assert.equal(deniedRes.providerUsed, "duckduckgo");
      assert.equal(deniedRes.results[0]?.url, "https://example.org/ddg");

      // Explicit provider defaults to strict (never leaks query to DuckDuckGo on 429)
      await assert.rejects(
        () =>
          executeWebSearch(
            { query: "sapbot", providerOverride: "brave", signal: new AbortController().signal },
            {
              env: { BRAVE_SEARCH_API_KEY: "brave-test-key" },
              fetchFn: mockFetch,
            },
          ),
        /strict fallback policy/i,
      );

      // Opt-in fallbackPolicy: "allow_fallback" falls back cleanly to DuckDuckGo
      const fallbackRes = await executeWebSearch(
        {
          query: "sapbot",
          providerOverride: "brave",
          fallbackPolicy: "allow_fallback",
          signal: new AbortController().signal,
        },
        {
          env: { BRAVE_SEARCH_API_KEY: "brave-test-key" },
          fetchFn: mockFetch,
        },
      );
      assert.equal(fallbackRes.providerUsed, "duckduckgo");
      assert.ok(fallbackRes.fallbackFrom?.includes("brave"));
      assert.equal(
        seenRequests.some((u) => u.includes("api.search.brave.com")),
        true,
      );
    } finally {
      db.close();
    }
  });

  it("runDeepResearch executes queries in parallel, deduplicates URLs, and fetches sources concurrently", async () => {
    assert.equal(isUntrustedExternalToolName("deep_research"), true);
    assert.equal(
      normalizeUrlForDedup("https://Example.COM/page/?utm_source=x&id=1#top"),
      "https://example.com/page?id=1",
    );
    assert.equal(buildDeepResearchQueries("ECOCO spice rack").length, 3);

    const mockFetch: PublicFetchFn = async (rawUrl) => {
      if (rawUrl.includes("api.tavily.com")) {
        return {
          finalUrl: new URL(rawUrl),
          response: new Response(
            JSON.stringify({
              answer: "Summary from Tavily",
              results: [
                {
                  title: "Shared Official Product Page",
                  url: "https://example.com/product/?utm_medium=cpc",
                  content: "Official specs snippet",
                },
                {
                  title: "Blocked Marketplace Page",
                  url: "https://blocked.example.com/item",
                  content: "Fallback snippet when blocked",
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        };
      }
      if (rawUrl.includes("example.com/product")) {
        return {
          finalUrl: new URL("https://example.com/product"),
          response: new Response(
            "<html><body><h1>ECOCO 360</h1><p>30cm rotatable organizer</p></body></html>",
            {
              status: 200,
              headers: { "content-type": "text/html" },
            },
          ),
        };
      }
      return {
        finalUrl: new URL(rawUrl),
        response: new Response("Forbidden", { status: 403 }),
      };
    };

    const dossier = await runDeepResearch(
      {
        topic: "ECOCO 360",
        queries: ["ECOCO 360 specs", "ECOCO 360 review"],
        maxSources: 4,
        signal: new AbortController().signal,
      },
      {
        env: { TAVILY_API_KEY: "tvly-key" },
        fetchFn: mockFetch,
      },
    );

    assert.deepEqual(dossier.queriesRun, ["ECOCO 360 specs", "ECOCO 360 review"]);
    assert.deepEqual(dossier.providersUsed, ["tavily"]);
    assert.equal(dossier.sources.length, 2);
    const okSource = dossier.sources.find((s) => s.url === "https://example.com/product");
    assert.equal(okSource?.fetchStatus, "ok");
    assert.ok(okSource?.excerpt.includes("30cm rotatable organizer"));
    assert.equal(okSource?.matchedQueries.length, 2);
    const blockedSource = dossier.sources.find((s) => s.url.includes("blocked.example.com"));
    assert.equal(blockedSource?.fetchStatus, "failed");
    assert.equal(blockedSource?.fetchError, "HTTP 403");
    assert.equal(blockedSource?.excerpt, "Fallback snippet when blocked");
  });

  it("allows list_tables, query_data, and web_search inside execute_code QuickJS sandbox while blocking mutations", async () => {
    assert.equal(EXECUTE_CODE_ALLOWED_TOOLS.has("list_tables"), true);
    assert.equal(EXECUTE_CODE_ALLOWED_TOOLS.has("query_data"), true);
    assert.equal(EXECUTE_CODE_ALLOWED_TOOLS.has("web_search"), true);
    assert.equal(EXECUTE_CODE_ALLOWED_TOOLS.has("write_file"), false);

    const invoked: Array<{ name: string; args: Record<string, unknown> }> = [];
    const res = await runSandboxedCodeExecution(
      `
      const tables = await listTables();
      const rows = await queryData("SELECT count(*) AS n FROM leads");
      const web = await webSearch("sapbot", 3);
      return { tables: jsonParse(tables.content), rows: jsonParse(rows.content), web: jsonParse(web.content) };
      `,
      async (name, args) => {
        invoked.push({ name, args });
        if (name === "list_tables") return { content: JSON.stringify(["leads"]), isError: false };
        if (name === "query_data") return { content: JSON.stringify([{ n: 7 }]), isError: false };
        if (name === "web_search") {
          return { content: JSON.stringify({ results: [{ title: "SapBot" }] }), isError: false };
        }
        return { content: "unexpected", isError: true };
      },
    );

    assert.equal(res.ok, true);
    assert.equal(res.toolCallCount, 3);
    assert.deepEqual(
      invoked.map((i) => i.name),
      ["list_tables", "query_data", "web_search"],
    );
    assert.deepEqual(res.result, {
      tables: ["leads"],
      rows: [{ n: 7 }],
      web: { results: [{ title: "SapBot" }] },
    });

    const blocked = await runSandboxedCodeExecution(
      `return await callTool("run_command", { command: "echo nope" });`,
      async () => ({ content: "should not run", isError: false }),
    );
    assert.equal(blocked.ok, false);
    assert.ok(blocked.error?.includes("not permitted inside execute_code"));
  });
});
