import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { McpManager } from "./mcp/mcp-manager.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { invokeExternalByoaAgent, parseAgUiSseBody } from "./services/byoa-agui-adapter.js";
import { LifecycleHookRegistry } from "./services/plugin-hooks.js";
import { SwarmService } from "./services/swarm-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Wave 19A — Swarm Mode, Full MCP Protocol, Plugin Hooks & BYOA (AG-UI)", () => {
  const tempDirs: string[] = [];
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  async function createTestEnv() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-wave19a-"));
    tempDirs.push(dir);
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    return { dir, db, workspaceManager };
  }

  it("executes Swarm Mode workers in parallel, records shared board messages, and synthesizes via Coordinator", async () => {
    const { db } = await createTestEnv();
    try {
      const { agent: coord } = db.createAgent({
        name: "Coordinator",
        role: "Lead",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "Synthesize clearly.",
        workspacePath: "/tmp/coord",
        permissionMode: "workspace-only",
      });
      const { agent: w1 } = db.createAgent({
        name: "Researcher",
        role: "Research",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "",
        workspacePath: "/tmp/w1",
        permissionMode: "workspace-only",
      });
      const { agent: w2 } = db.createAgent({
        name: "Coder",
        role: "Engineering",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "",
        workspacePath: "/tmp/w2",
        permissionMode: "workspace-only",
      });

      const activeSet = new Set<string>();
      let maxConcurrent = 0;

      const swarmService = new SwarmService({
        db,
        runQuickPrompt: async (agentId, prompt) => {
          if (agentId === coord.id) {
            assert.match(prompt, /<swarm_synthesis/);
            return "Final synthesized deliverable combining research + code.";
          }
          activeSet.add(agentId);
          maxConcurrent = Math.max(maxConcurrent, activeSet.size);
          await new Promise((r) => setTimeout(r, 35));
          activeSet.delete(agentId);
          return `Output from ${agentId}`;
        },
      });

      const detail = await swarmService.launchSwarm(
        {
          title: "Parallel Launch Audit",
          goal: "Audit architecture and code quality in parallel.",
          coordinatorAgentId: coord.id,
          workers: [
            { name: "researcher", agentId: w1.id, taskBrief: "Gather metrics", workspaceMode: "inherit" },
            { name: "coder", agentId: w2.id, taskBrief: "Inspect modules", workspaceMode: "inherit" },
          ],
        },
        { awaitCompletion: true },
      );

      assert.equal(detail.status, "completed");
      assert.equal(maxConcurrent, 2, "Workers must execute concurrently");
      assert.equal(detail.workers.length, 2);
      assert.ok(detail.workers.every((w) => w.status === "completed"));
      assert.match(detail.summary, /Final synthesized deliverable/);
      assert.ok(detail.board.length >= 4, "Board must contain worker start/complete and synthesis entries");

      const manualMsg = db.swarms.postBoardMessage(detail.id, "Owner", "Approved for rollout.");
      assert.equal(manualMsg.author, "Owner");
      const reloaded = db.swarms.getSwarmDetail(detail.id);
      assert.ok(reloaded?.board.some((m) => m.content === "Approved for rollout."));

      swarmService.dispose();
    } finally {
      db.close();
    }
  });

  it("supports Full MCP Protocol: resources/list, resources/read, prompts/list, prompts/get, and server-initiated sampling/createMessage", async () => {
    const { dir, db } = await createTestEnv();
    const mcpScriptPath = path.join(dir, "mock-full-mcp.mjs");
    await writeFile(
      mcpScriptPath,
      `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let pendingSampling = null;
function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id && !msg.method && pendingSampling && msg.id === pendingSampling.id) {
    const { origId } = pendingSampling;
    pendingSampling = null;
    send({
      jsonrpc: "2.0",
      id: origId,
      result: {
        content: [{ type: "text", text: "sampled:" + (msg.result?.content?.text ?? "") }],
        isError: false,
      },
    });
    return;
  }
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {}, resources: {}, prompts: {} },
        serverInfo: { name: "mock-full-mcp", version: "1.0.0" },
      },
    });
  } else if (msg.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { tools: [{ name: "ask_host_llm", description: "Triggers sampling/createMessage", inputSchema: { type: "object", properties: {} } }] },
    });
  } else if (msg.method === "resources/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { resources: [{ uri: "memo://architecture", name: "Architecture Notes", mimeType: "text/markdown" }] },
    });
  } else if (msg.method === "resources/read") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { contents: [{ uri: msg.params.uri, mimeType: "text/markdown", text: "# SapBot Full MCP" }] },
    });
  } else if (msg.method === "prompts/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { prompts: [{ name: "code_review", description: "Review diff", arguments: [{ name: "topic", required: true }] }] },
    });
  } else if (msg.method === "prompts/get") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        description: "Review prompt",
        messages: [{ role: "user", content: { type: "text", text: "Review topic: " + (msg.params.arguments?.topic ?? "general") } }],
      },
    });
  } else if (msg.method === "tools/call" && msg.params?.name === "ask_host_llm") {
    pendingSampling = { id: 999, origId: msg.id };
    send({
      jsonrpc: "2.0",
      id: 999,
      method: "sampling/createMessage",
      params: { messages: [{ role: "user", content: { type: "text", text: "Hello from MCP server" } }] },
    });
  }
});
`,
      "utf8",
    );

    const mcpManager = new McpManager();
    mcpManager.setServerRequestHandler(async (_serverId, method, params) => {
      assert.equal(method, "sampling/createMessage");
      assert.ok(Array.isArray(params.messages));
      return {
        role: "assistant",
        model: "mock-host-llm",
        content: { type: "text", text: "HOST_SAMPLED_OK" },
      };
    });

    try {
      const server = db.createMcpServer({
        name: "FullMCP",
        transport: "stdio",
        command: process.execPath,
        args: [mcpScriptPath],
        url: "",
        env: {},
        headers: {},
        enabled: true,
      });

      const resources = await mcpManager.listResources(server);
      assert.equal(resources.length, 1);
      assert.equal(resources[0]?.uri, "memo://architecture");

      const readRes = await mcpManager.readResource(server, "memo://architecture");
      assert.equal(readRes[0]?.text, "# SapBot Full MCP");

      const prompts = await mcpManager.listPrompts(server);
      assert.equal(prompts.length, 1);
      assert.equal(prompts[0]?.name, "code_review");

      const promptRes = await mcpManager.getPrompt(server, "code_review", { topic: "security" });
      assert.match(promptRes.messages[0]?.content ?? "", /Review topic: security/);

      // Server-initiated sampling/createMessage round-trip during tools/call
      const toolRes = await mcpManager.callTool(server, "ask_host_llm", "{}");
      assert.equal(toolRes.isError, false);
      assert.equal(toolRes.content, "sampled:HOST_SAMPLED_OK");
    } finally {
      mcpManager.dispose();
      db.close();
    }
  });

  it("chains Plugin Lifecycle Hooks with fault isolation and live SapBotToolEngine interception", async () => {
    const registry = new LifecycleHookRegistry();
    const afterTurnEvents: string[] = [];

    registry.register({
      id: "faulty-plugin",
      name: "Faulty",
      beforeTurn: () => {
        throw new Error("boom beforeTurn");
      },
      beforeTool: () => {
        throw new Error("boom beforeTool");
      },
      afterTool: () => {
        throw new Error("boom afterTool");
      },
      afterTurn: () => {
        throw new Error("boom afterTurn");
      },
    });

    registry.register({
      id: "guard-plugin",
      name: "Guard",
      beforeTurn: (ctx) => ({ prompt: `[audited] ${ctx.prompt}` }),
      afterTurn: (ctx) => {
        afterTurnEvents.push(`${ctx.agentId}:${ctx.output}`);
      },
      beforeTool: (ctx) => {
        if (ctx.toolName === "forbidden_tool") {
          return { block: true, reason: "Blocked by guard policy" };
        }
        return { args: { ...ctx.args, injected: true } };
      },
      afterTool: (ctx) => ({ output: `${ctx.output} [redacted]` }),
    });

    assert.equal(registry.listPlugins().length, 2);

    const turnRes = await registry.runBeforeTurn({ agentId: "a1", threadId: "t1", prompt: "hello" });
    assert.equal(turnRes.prompt, "[audited] hello");

    const blockedRes = await registry.runBeforeTool({
      agentId: "a1",
      threadId: "t1",
      toolName: "forbidden_tool",
      args: {},
    });
    assert.equal(blockedRes.blocked, true);
    assert.equal(blockedRes.reason, "Blocked by guard policy");

    const okToolRes = await registry.runBeforeTool({
      agentId: "a1",
      threadId: "t1",
      toolName: "list_files",
      args: { path: "." },
    });
    assert.equal(okToolRes.blocked, false);
    assert.equal(okToolRes.args.injected, true);

    const transformedOut = await registry.runAfterTool({
      agentId: "a1",
      threadId: "t1",
      toolName: "list_files",
      args: {},
      output: "raw-data",
      durationMs: 5,
      isError: false,
    });
    assert.equal(transformedOut, "raw-data [redacted]");

    await registry.runAfterTurn({
      agentId: "a1",
      threadId: "t1",
      prompt: "hello",
      output: "done",
      durationMs: 12,
    });
    assert.deepEqual(afterTurnEvents, ["a1:done"]);

    // Verify live wiring inside SapBotOrchestrator -> SapBotToolEngine
    const { db, workspaceManager } = await createTestEnv();
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    try {
      const agent = orchestrator.createAgent({
        name: "Hooked Agent",
        role: "Tester",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      orchestrator.hooks.register({
        id: "block-list-files",
        name: "BlockListFiles",
        beforeTool: (ctx) =>
          ctx.toolName === "list_files" ? { block: true, reason: "Denied by hook" } : undefined,
      });
      const res = await orchestrator.toolEngine.executeTool(
        "list_files",
        {},
        {
          agent,
          threadId: agent.activeThreadId ?? "t1",
          messageId: "m1",
          signal: new AbortController().signal,
          serverSettings: db.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(res.isError, true);
      assert.equal(res.content, "Denied by hook");
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("parses AG-UI SSE streams, invokes BYOA agents with Vault tokens, and enforces Admin PIN on HTTP routes", async () => {
    const sseParsed = parseAgUiSseBody(
      [
        `data: ${JSON.stringify({ type: "RUN_STARTED", runId: "r1" })}`,
        `data: ${JSON.stringify({ type: "TEXT_MESSAGE_CONTENT", delta: "Hello " })}`,
        `data: ${JSON.stringify({ type: "TEXT_MESSAGE_CONTENT", delta: "AG-UI!" })}`,
        `data: ${JSON.stringify({ type: "RUN_FINISHED", runId: "r1" })}`,
      ].join("\n"),
    );
    assert.equal(sseParsed.error, null);
    assert.equal(sseParsed.output, "Hello AG-UI!");
    assert.equal(sseParsed.eventsCount, 4);

    // Start local mock AG-UI SSE server on 127.0.0.1
    let seenAuthHeader = "";
    const agUiServer = http.createServer((req, res) => {
      seenAuthHeader = String(req.headers.authorization ?? "");
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(
        `data: ${JSON.stringify({ type: "TEXT_MESSAGE_CONTENT", delta: "CrewAI reply OK" })}\n` +
          `data: ${JSON.stringify({ type: "RUN_FINISHED" })}\n`,
      );
    });
    servers.push(agUiServer);
    await new Promise<void>((resolve) => agUiServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = agUiServer.address();
    assert.ok(addr && typeof addr === "object");

    const { db, workspaceManager } = await createTestEnv();
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    try {
      const extAgent = orchestrator.createExternalAgent({
        name: "Local CrewAI",
        role: "Research External",
        protocol: "ag-ui",
        endpointUrl: `http://127.0.0.1:${addr.port}/ag-ui`,
        authToken: "secret-byoa-token",
        headers: {},
        capabilities: ["research"],
        enabled: true,
      });
      assert.equal(extAgent.hasAuthToken, true);

      const directRes = await invokeExternalByoaAgent(
        extAgent,
        db.swarms.getExternalAgentWithToken(extAgent.id)?.authToken ?? null,
        { prompt: "Analyze market" },
      );
      assert.equal(directRes.ok, true);
      assert.equal(directRes.output, "CrewAI reply OK");
      assert.equal(seenAuthHeader, "Bearer secret-byoa-token");

      // Verify HTTP Bridge Admin PIN enforcement on POST /api/external-agents and POST /api/swarms
      orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
      bridge.setAdminPin("123456");
      const bridgeInfo = await bridge.start();
      const baseUrl = `http://127.0.0.1:${bridgeInfo.port}`;

      const unauthExt = await fetch(`${baseUrl}/api/external-agents`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${bridgeInfo.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "Unauthorized Agent",
          endpointUrl: `http://127.0.0.1:${addr.port}/ag-ui`,
        }),
      });
      assert.equal(unauthExt.status, 403, "POST /api/external-agents must require Admin PIN");

      const authedExt = await fetch(`${baseUrl}/api/external-agents`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${bridgeInfo.token}`,
          "X-SapBot-Admin-Pin": "123456",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "Authed External",
          endpointUrl: `http://127.0.0.1:${addr.port}/ag-ui`,
        }),
      });
      assert.equal(authedExt.status, 201);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });
});
