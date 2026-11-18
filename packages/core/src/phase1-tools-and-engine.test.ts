import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { InteractionRequest, MessageBlock, WsServerEvent } from "@sapbot/contracts";
import { McpManager } from "./mcp/mcp-manager.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { ComputerUseController } from "./services/computer-use.js";
import { SapBotDatabase } from "./storage/database.js";
import { AgentDataDatabase } from "./tools/agent-data-db.js";
import { SapBotToolEngine } from "./tools/builtin-tools.js";
import { InteractionManager } from "./tools/interaction-manager.js";
import { McpBridgeServer } from "./tools/mcp-bridge-server.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function startToolLoopMockServer() {
  let requestCount = 0;
  let sawAskUserResult = false;
  const authHeadersSeen: string[] = [];
  let force429OnKey: string | null = null;

  const server = http.createServer(async (req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      requestCount += 1;
      const auth = req.headers.authorization ?? "";
      authHeadersSeen.push(auth);

      if (force429OnKey && auth === `Bearer ${force429OnKey}`) {
        res.writeHead(429, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "Rate limit exceeded (429)", code: 429 } }));
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        messages?: Array<{ role?: string; content?: string }>;
      };
      const msgs = parsed.messages ?? [];
      const hasToolMessages = msgs.some((m) => m.role === "tool");
      const lastToolTexts = msgs
        .filter((m) => m.role === "tool")
        .map((m) => m.content ?? "")
        .join("\n");
      if (lastToolTexts.includes("SkyBlue")) {
        sawAskUserResult = true;
      }

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });

      const lastUser = [...msgs].reverse().find((m) => m.role === "user")?.content ?? "";

      if (lastUser.includes("SLOW_CONCURRENCY")) {
        await new Promise((r) => setTimeout(r, 120));
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: `Completed: ${lastUser}` } }],
            usage: { prompt_tokens: 15, completion_tokens: 5 },
          })}\n\n`,
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      if (!hasToolMessages && lastUser.includes("RUN_PHASE1_TOOLS")) {
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_mem_1",
                      type: "function",
                      function: {
                        name: "remember",
                        arguments: JSON.stringify({ content: "Favorite color is SkyBlue" }),
                      },
                    },
                    {
                      index: 1,
                      id: "call_sql_1",
                      type: "function",
                      function: {
                        name: "execute_data",
                        arguments: JSON.stringify({
                          sql: "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT); INSERT INTO notes (body) VALUES ('hello');",
                        }),
                      },
                    },
                    {
                      index: 2,
                      id: "call_ask_1",
                      type: "function",
                      function: {
                        name: "ask_user",
                        arguments: JSON.stringify({
                          title: "Color Choice",
                          questions: [
                            {
                              id: "color",
                              question: "Pick a color",
                              options: [{ label: "SkyBlue" }, { label: "Emerald" }],
                            },
                          ],
                        }),
                      },
                    },
                    {
                      index: 3,
                      id: "call_write_1",
                      type: "function",
                      function: {
                        name: "write_file",
                        arguments: JSON.stringify({
                          path: "created-by-tool.txt",
                          content: "permission granted\n",
                        }),
                      },
                    },
                  ],
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 40 },
          })}\n\n`,
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content:
                  lastUser.includes("RUN_PHASE1_TOOLS") && sawAskUserResult
                    ? "Tools executed and confirmed SkyBlue!"
                    : `Reply from ${auth}`,
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 20 },
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return {
    setForce429Key(key: string | null) {
      force429OnKey = key;
    },
    getAuthHeaders() {
      return [...authHeadersSeen];
    },
    getRequestCount() {
      return requestCount;
    },
    async listen(): Promise<string> {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      return `http://127.0.0.1:${port}/v1`;
    },
    async close(): Promise<void> {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("Phase 1 Engine: AgentDataDb, ToolLoop + Interactions, MCP Bridge, Accounts & Usage", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("enforces owner isolation and read-only SQLite queries on AgentDataDatabase", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-data-test-"));
    cleanups.push(() => rm(tempDir, { recursive: true, force: true }));

    const agentDb = new AgentDataDatabase(path.join(tempDir, "agent-data.db"));
    cleanups.push(() => agentDb.close());

    const res = agentDb.executeData(
      "agent-alpha",
      "CREATE TABLE metrics (id INTEGER PRIMARY KEY, score INTEGER); INSERT INTO metrics (score) VALUES (99);",
    );
    assert.equal(res.createdTables.includes("metrics"), true);

    const tables = agentDb.listTables();
    assert.equal(tables.length, 1);
    assert.equal(tables[0]?.name, "metrics");
    assert.equal(tables[0]?.ownerAgentId, "agent-alpha");
    assert.equal(tables[0]?.rowCount, 1);

    const rows = agentDb.queryData("SELECT score FROM metrics");
    assert.deepEqual(rows.rows, [{ score: 99 }]);

    // Reject write SQL inside queryData
    assert.throws(() => agentDb.queryData("DELETE FROM metrics"), /SELECT/i);

    // Reject metadata access
    assert.throws(() => agentDb.queryData("SELECT * FROM _sapbot_table_meta"), /metadata/i);

    // Ownership isolation: agent-beta cannot drop agent-alpha's table
    assert.throws(() => agentDb.deleteTable("metrics", "agent-beta"), /owned by another agent/i);

    // Owner can delete
    assert.equal(agentDb.deleteTable("metrics", "agent-alpha"), true);
    assert.equal(agentDb.listTables().length, 0);
  });

  it("serves HTTP /mcp and STDIO proxy subprocess for builtin tools", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-mcp-test-"));
    cleanups.push(() => rm(tempDir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(tempDir, "sapbot.db"));
    cleanups.push(() => db.close());
    const agentDataDb = new AgentDataDatabase(path.join(tempDir, "agent-data.db"));
    cleanups.push(() => agentDataDb.close());
    const workspaces = new WorkspaceManager(path.join(tempDir, "workspaces"));
    const mcpManager = new McpManager();
    const interactions = new InteractionManager(() => {});
    const cua = new ComputerUseController();

    const engine = new SapBotToolEngine({
      db,
      agentDataDb,
      workspaceManager: workspaces,
      mcpManager,
      interactions,
      computerUse: cua,
      getBrowserHandler: () => undefined,
      createAgent: (input) =>
        db.createAgent({
          ...input,
          model: input.model ?? "gpt-4o",
          workspacePath: input.workspacePath ?? tempDir,
        }).agent,
      updateAgent: (input) => db.updateAgent(input),
      sendChannelMessage: async () => {
        throw new Error("unused");
      },
      sendAgentMail: async () => {
        throw new Error("unused");
      },
      runWorkflow: async () => {
        throw new Error("unused");
      },
      runRoutineNow: async () => null,
      getServerSettings: () => db.getServerSettings(),
    });

    const bridge = new McpBridgeServer(engine, path.join(tempDir, "mcp-runtime"));
    cleanups.push(() => bridge.close());

    const { agent } = db.createAgent({
      name: "McpTester",
      role: "Tester",
      accent: "sky",
      systemPrompt: "",
      providerId: "openai",
      model: "gpt-4o",
      permissionMode: "full-access",
      workspacePath: workspaces.ensureAgentWorkspace("mcptester", "agent-mcp-1"),
    });

    const blocks: MessageBlock[] = [];
    const reg = await bridge.registerRun({
      agent,
      threadId: "t-1",
      messageId: "m-1",
      signal: new AbortController().signal,
      serverSettings: db.getServerSettings(),
      emitBlock: (b) => blocks.push(b),
      addAttachment: () => {},
    });
    cleanups.push(() => reg.unregister());

    // 1. Direct HTTP /mcp JSON-RPC test
    const initRes = await fetch(reg.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${reg.token}`,
        "X-SapBot-Run": reg.runId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(initRes.status, 200);
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    assert.equal(initJson.result.serverInfo.name, "sapbot");

    const callRes = await fetch(reg.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${reg.token}`,
        "X-SapBot-Run": reg.runId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "html_render",
          arguments: { title: "Demo Chart", html: "<div>Hello SVG</div>" },
        },
      }),
    });
    assert.equal(callRes.status, 200);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0]?.type, "html");

    // 2. Spawned STDIO proxy test
    const child = spawn(reg.stdioCommand, reg.stdioArgs, {
      env: { ...process.env, ...reg.stdioEnv },
      stdio: ["pipe", "pipe", "pipe"],
    });
    cleanups.push(() => {
      if (!child.killed) child.kill("SIGKILL");
    });

    const stdoutLine = await new Promise<string>((resolve, reject) => {
      let buf = "";
      const timer = setTimeout(() => reject(new Error(`STDIO timeout. buf=${buf}`)), 5000);
      child.stdout.on("data", (chunk) => {
        buf += chunk.toString();
        const nl = buf.indexOf("\n");
        if (nl >= 0) {
          clearTimeout(timer);
          resolve(buf.slice(0, nl));
        }
      });
      child.stderr.on("data", (chunk) => {
        clearTimeout(timer);
        reject(new Error(`STDIO stderr: ${chunk.toString()}`));
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/list" })}\n`);
    });

    const toolsJson = JSON.parse(stdoutLine) as {
      id: number;
      result: { tools: Array<{ name: string }> };
    };
    assert.equal(toolsJson.id, 99);
    assert.ok(toolsJson.result.tools.some((t) => t.name === "execute_data"));
    assert.ok(toolsJson.result.tools.some((t) => t.name === "ask_user"));
  });

  it("executes OpenAI tool loop + ask_user + permission gating + 429 account rotation + usage tracking + customProviders", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-phase1-orch-"));
    cleanups.push(() => rm(tempDir, { recursive: true, force: true }));

    const mock = startToolLoopMockServer();
    const baseUrl = await mock.listen();
    cleanups.push(() => mock.close());

    const db = new SapBotDatabase(path.join(tempDir, "sapbot.db"));
    cleanups.push(() => db.close());
    const workspaces = new WorkspaceManager(path.join(tempDir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: workspaces,
      routinePollMs: 0,
    });
    cleanups.push(() => orchestrator.dispose());

    // Configure Custom Provider + Pool of 2 accounts on "openai"
    orchestrator.updateServerSettings({
      maxParallelTasks: 1,
      customProviders: [
        {
          id: "custom-together",
          name: "Together Mock",
          baseUrl,
          apiKeyHasValue: true,
          defaultModel: "llama-3.3-70b",
          models: ["llama-3.3-70b"],
        },
      ],
    });

    const customAvail = await orchestrator.listProviders();
    assert.ok(customAvail.some((p) => p.id === "custom-together" && p.isCustom));

    // Create two accounts for openai: key-1 (will 429) and key-2 (succeeds)
    const acc1 = orchestrator.createProviderAccount({
      providerId: "openai",
      label: "Primary RateLimited",
      authType: "api-key",
      apiKey: "sk-key-1",
      baseUrl,
      defaultModel: "gpt-4o",
      priority: 10,
      activate: true,
    });
    const acc2 = orchestrator.createProviderAccount({
      providerId: "openai",
      label: "Fallback Active",
      authType: "api-key",
      apiKey: "sk-key-2",
      baseUrl,
      defaultModel: "gpt-4o",
      priority: 5,
      activate: false,
    });
    orchestrator.activateProviderAccount(acc1.id);

    const agent = orchestrator.createAgent({
      name: "ToolRunner",
      role: "Tester",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "ask",
    });

    const requestedInteractions: InteractionRequest[] = [];
    const usageEvents: WsServerEvent[] = [];
    const unsub = orchestrator.subscribe((evt) => {
      if (evt.type === "usage.recorded") usageEvents.push(evt);
      if (evt.type === "interaction.requested") {
        requestedInteractions.push(evt.interaction);
        // Auto-resolve both ask_user and permission interactions!
        queueMicrotask(() => {
          if (evt.interaction.kind === "ask_user") {
            orchestrator.resolveInteraction({
              interactionId: evt.interaction.id,
              approved: true,
              answers: { color: "SkyBlue" },
            });
          } else if (evt.interaction.kind === "permission") {
            orchestrator.resolveInteraction({
              interactionId: evt.interaction.id,
              approved: true,
              alwaysAllow: true,
            });
          }
        });
      }
    });
    cleanups.push(unsub);

    const threadId = agent.activeThreadId ?? "";
    assert.ok(threadId);

    // Trigger tool loop turn
    await orchestrator.sendMessage({
      agentId: agent.id,
      prompt: "RUN_PHASE1_TOOLS please",
      attachmentPaths: [],
    });

    await waitFor(() => {
      const msgs = orchestrator.listMessages(threadId);
      return msgs.some((m) => m.role === "assistant" && m.status === "completed");
    }, 6000);

    const msgs = orchestrator.listMessages(threadId);
    const assistant = msgs.find((m) => m.role === "assistant");
    assert.ok(assistant);
    assert.match(assistant.content, /confirmed SkyBlue/i);
    assert.ok(requestedInteractions.some((i) => i.kind === "ask_user"));
    assert.ok(requestedInteractions.some((i) => i.kind === "permission"));

    // Verify remember + execute_data + write_file side effects
    const memories = orchestrator.listMemories(agent.id);
    assert.ok(memories.some((m) => m.content.includes("SkyBlue")));
    assert.ok(orchestrator.listAgentDataTables().some((t) => t.name === "notes"));
    assert.ok(orchestrator.getUsageSummary().totalTurns >= 1);
    assert.equal(usageEvents.length, 1);

    // Test HTTP 429 Account Pool automatic failover!
    mock.setForce429Key("sk-key-1");
    await orchestrator.sendMessage({
      agentId: agent.id,
      prompt: "Test rate-limit rotation",
      attachmentPaths: [],
    });

    await waitFor(() => {
      const latest = orchestrator.listMessages(threadId);
      const assistantMsgs = latest.filter((m) => m.role === "assistant" && m.status === "completed");
      return assistantMsgs.length >= 2;
    }, 5000);

    const secondAssistant = orchestrator
      .listMessages(threadId)
      .filter((m) => m.role === "assistant")
      .at(-1);
    assert.ok(secondAssistant);
    assert.match(secondAssistant.content, /sk-key-2/);

    // Account 2 should now be promoted/active in DB
    const accounts = orchestrator.listProviderAccounts("openai");
    assert.equal(accounts.find((a) => a.id === acc2.id)?.isActive, true);
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timed out waiting for condition");
}
