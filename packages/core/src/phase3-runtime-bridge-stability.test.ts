import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  type Agent,
  AgentSchema,
  DEFAULT_SERVER_SETTINGS,
  type McpServer,
  type MessagingBridge,
  MessagingBridgeSchema,
  type ProviderDescriptor,
} from "@sapbot/contracts";
import { WebSocketServer } from "ws";
import { MessagingBridgeManager } from "./bridges/messaging-bridge-manager.js";
import { WhatsAppBaileysSession } from "./bridges/whatsapp-baileys-session.js";
import { McpManager } from "./mcp/mcp-manager.js";
import {
  type ProviderDriver,
  spawnStreamingLines,
  type TurnEvent,
  type TurnInput,
} from "./providers/driver.js";
import { streamOpenAiChatWithTools } from "./providers/openai-tool-loop.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { ComputerUseController } from "./services/computer-use.js";
import { SapBotDatabase } from "./storage/database.js";
import { AgentDataDatabase } from "./tools/agent-data-db.js";
import { SapBotToolEngine } from "./tools/builtin-tools.js";
import type { BuiltinToolDeps, ToolExecutionContext } from "./tools/builtin-types.js";
import { InteractionManager } from "./tools/interaction-manager.js";
import { McpBridgeServer } from "./tools/mcp-bridge-server.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function waitForCondition(predicate: () => boolean, timeoutMs = 4_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
        return;
      }
      if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for condition`));
      }
    }, 20);
  });
}

function makeToolDeps(
  db: SapBotDatabase,
  agentDataDb: AgentDataDatabase,
  workspaceManager: WorkspaceManager,
): BuiltinToolDeps {
  return {
    db,
    agentDataDb,
    workspaceManager,
    mcpManager: new McpManager(),
    interactions: new InteractionManager(() => {}),
    computerUse: new ComputerUseController(),
    getBrowserHandler: () => undefined,
    createAgent: (input) =>
      db.createAgent({
        ...input,
        model: input.model ?? "gpt-4.1-mini",
        workspacePath: input.workspacePath ?? workspaceManager.sharedRoot,
      }).agent,
    updateAgent: (input) => db.updateAgent(input),
    sendChannelMessage: async () => {
      throw new Error("Unused in test");
    },
    sendAgentMail: async () => {
      throw new Error("Unused in test");
    },
    runWorkflow: async () => {
      throw new Error("Unused in test");
    },
    runRoutineNow: async () => null,
    getServerSettings: () => DEFAULT_SERVER_SETTINGS,
  };
}

function makeToolCtx(agent: Agent, signal = new AbortController().signal): ToolExecutionContext {
  return {
    agent,
    threadId: "t1",
    messageId: "m1",
    signal,
    serverSettings: DEFAULT_SERVER_SETTINGS,
    emitBlock: () => {},
    addAttachment: () => {},
  };
}

describe("Phase 3 Runtime, Tooling, and Bridge Stability (G & I)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn?.();
    }
  });

  it("preserves agent error status on failed turn and resets to idle on subsequent success", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p3-orch-err-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));

    let turnCount = 0;
    const fakeDriver: ProviderDriver = {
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
          models: [descriptor.defaultModel],
          note: null,
        };
      },
      async *runTurn(_descriptor, _input): AsyncIterable<TurnEvent> {
        turnCount += 1;
        if (turnCount === 1) {
          yield { type: "error", message: "Simulated provider failure" };
          return;
        }
        yield { type: "text-delta", text: "Recovered OK" };
      },
    };

    class TestRegistry extends ProviderRegistry {
      override getDriver(): ProviderDriver {
        return fakeDriver;
      }
    }

    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new TestRegistry(),
      routinePollMs: 60_000,
    });
    cleanups.push(() => orchestrator.dispose());

    const agent = orchestrator.createAgent({
      name: "Error Recovery Agent",
      role: "Tester",
      accent: "cyan",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: path.join(dir, "agent-ws"),
      permissionMode: "workspace-only",
    });

    await orchestrator.sendMessage({
      agentId: agent.id,
      prompt: "Trigger failure",
      attachmentPaths: [],
    });

    await waitForCondition(() => orchestrator.getAgent(agent.id)?.status === "error");
    // Give microtasks a chance to settle so any erroneous finally-block overwrite would show up
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(orchestrator.getAgent(agent.id)?.status, "error");

    const { thread } = await orchestrator.sendMessage({
      agentId: agent.id,
      threadId: orchestrator.getAgent(agent.id)?.activeThreadId ?? undefined,
      prompt: "Recover now",
      attachmentPaths: [],
    });

    await waitForCondition(() => orchestrator.getAgent(agent.id)?.status === "idle");
    const messages = orchestrator.listMessages(thread.id);
    const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
    assert.ok(lastAssistant);
    assert.equal(lastAssistant.content.includes("Recovered OK"), true);
  });

  it("dispose() aborts in-flight runQuickPrompt and rejects subsequent sends", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p3-orch-dispose-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));

    let driverStarted = false;
    let driverAborted = false;
    const hangingDriver: ProviderDriver = {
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
          models: [descriptor.defaultModel],
          note: null,
        };
      },
      async *runTurn(_descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
        driverStarted = true;
        await new Promise<void>((resolve) => {
          if (input.signal.aborted) {
            driverAborted = true;
            resolve();
            return;
          }
          input.signal.addEventListener(
            "abort",
            () => {
              driverAborted = true;
              resolve();
            },
            { once: true },
          );
        });
      },
    };

    class HangingRegistry extends ProviderRegistry {
      override getDriver(): ProviderDriver {
        return hangingDriver;
      }
    }

    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new HangingRegistry(),
      routinePollMs: 60_000,
    });

    const agent = orchestrator.createAgent({
      name: "Dispose Agent",
      role: "Tester",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: path.join(dir, "agent-ws"),
      permissionMode: "workspace-only",
    });

    const quickPromise = orchestrator.runQuickPrompt(agent.id, "Hang indefinitely");
    await waitForCondition(() => driverStarted);

    orchestrator.dispose();
    await assert.rejects(() => quickPromise, /abort/i);
    assert.equal(driverAborted, true);

    await assert.rejects(
      () => orchestrator.sendMessage({ agentId: agent.id, prompt: "After dispose", attachmentPaths: [] }),
      /disposed/i,
    );
  });

  it("bounds read_file memory usage, handles invalid regex in grep_search, and kills process tree on run_command abort", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p3-fs-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const agentWs = path.join(dir, "agent-ws");
    const { agent } = db.createAgent({
      name: "FS Agent",
      role: "FS",
      accent: "amber",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: agentWs,
      permissionMode: "full-access",
    });

    const agentDataDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    cleanups.push(() => agentDataDb.close());

    const engine = new SapBotToolEngine(makeToolDeps(db, agentDataDb, workspaceManager));

    workspaceManager.ensureAgentWorkspace(agent.name, agent.id, agentWs);
    const largeFile = path.join(agentWs, "huge.txt");
    await writeFile(largeFile, "X".repeat(350 * 1024), "utf8");

    const readRes = await engine.executeTool("read_file", { path: "huge.txt" }, makeToolCtx(agent));
    assert.equal(readRes.isError, false, readRes.content);
    assert.ok(readRes.content.includes("[Truncated at"));
    assert.ok(readRes.content.length < 250 * 1024);

    const grepRes = await engine.executeTool("grep_search", { pattern: "[" }, makeToolCtx(agent));
    assert.equal(grepRes.isError, true);
    assert.ok(grepRes.content.includes("Invalid search regex pattern"));

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);
    const start = Date.now();
    const cmdRes = await engine.executeTool(
      "run_command",
      { command: `${process.execPath} -e "setInterval(() => {}, 1000)"` },
      makeToolCtx(agent, ac.signal),
    );
    assert.equal(cmdRes.isError, true);
    assert.ok(Date.now() - start < 2_000);
    assert.ok(cmdRes.content.toLowerCase().includes("abort"));
  });

  it("caps fetch_url response body size cleanly", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      const chunk = "B".repeat(64 * 1024);
      for (let i = 0; i < 10; i += 1) {
        res.write(chunk);
      }
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    );
    const port = (server.address() as AddressInfo).port;

    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p3-web-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    const agentDataDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    cleanups.push(() => agentDataDb.close());
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const { agent } = db.createAgent({
      name: "Web Agent",
      role: "Web",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: path.join(dir, "agent-ws"),
      permissionMode: "full-access",
    });

    const engine = new SapBotToolEngine(makeToolDeps(db, agentDataDb, workspaceManager));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (target.startsWith(`http://93.184.216.34:${port}`)) {
        return originalFetch(target.replace("93.184.216.34", "127.0.0.1"), init);
      }
      return originalFetch(input as Parameters<typeof fetch>[0], init);
    }) as typeof fetch;
    cleanups.push(() => {
      globalThis.fetch = originalFetch;
    });

    const res = await engine.executeTool(
      "fetch_url",
      { url: `http://93.184.216.34:${port}/big`, maxChars: 600 },
      makeToolCtx(agent),
    );
    assert.equal(res.isError, false, res.content);
    assert.ok(res.content.includes("Status: 200"));
    assert.ok(res.content.length < 1_000);
  });

  it("handles McpManager quoted commands, early process exit without EPIPE, and AbortSignal cancellation", async () => {
    const mcpManager = new McpManager();

    const mcpScript =
      "const rl = require('readline').createInterface({ input: process.stdin }); rl.on('line', (l) => { const m = JSON.parse(l); if (m.id === 1) console.log(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2024-11-05', capabilities: {} } })); else if (m.id === 2) console.log(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'quoted-ok' }] } })); });";
    const quotedServer: McpServer = {
      id: "mcp-1",
      name: "Echo Quoted",
      transport: "stdio",
      command: `${process.execPath} -e "${mcpScript}"`,
      args: [],
      env: {},
      url: null,
      headers: {},
      enabled: true,
      status: "connected",
      lastError: null,
      tools: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const okRes = await mcpManager.callTool(quotedServer, "echo", "{}");
    assert.equal(okRes.isError, false);
    assert.equal(okRes.content, "quoted-ok");

    const earlyExitServer: McpServer = {
      ...quotedServer,
      id: "mcp-2",
      command: `${process.execPath} -e "process.exit(0)"`,
    };
    await assert.rejects(
      () => mcpManager.callTool(earlyExitServer, "fail", JSON.stringify({ data: "Z".repeat(64 * 1024) })),
      /closed|exited/i,
    );

    const slowServer: McpServer = {
      ...quotedServer,
      id: "mcp-3",
      command: `${process.execPath} -e "setInterval(() => {}, 1000)"`,
    };
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);
    await assert.rejects(() => mcpManager.callTool(slowServer, "slow", "{}", ac.signal), /abort/i);
  });

  it("deduplicates McpBridgeServer concurrent starts and rejects oversized payloads with HTTP 413", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p3-bridge-srv-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    const agentDataDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    cleanups.push(() => agentDataDb.close());
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const { agent } = db.createAgent({
      name: "Bridge Agent",
      role: "Bridge",
      accent: "cyan",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: path.join(dir, "agent-ws"),
      permissionMode: "workspace-only",
    });

    const engine = new SapBotToolEngine(makeToolDeps(db, agentDataDb, workspaceManager));

    const bridge = new McpBridgeServer(engine, path.join(dir, "mcp-runtime"));
    cleanups.push(() => bridge.close());

    const [url1, url2] = await Promise.all([bridge.ensureStarted(), bridge.ensureStarted()]);
    assert.equal(url1, url2);

    const reg = await bridge.registerRun(makeToolCtx(agent));
    cleanups.push(() => reg.unregister());

    const oversizedBody = "A".repeat(4 * 1024 * 1024 + 128);
    const res = await fetch(reg.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${reg.token}`,
        "X-SapBot-Run": reg.runId,
      },
      body: oversizedBody,
    });
    assert.equal(res.status, 413);
    const json = (await res.json()) as { error?: { message?: string } };
    assert.ok(json.error?.message?.includes("4MB limit"));
  });

  it("handles spawnStreamingLines stdin EPIPE safely and terminates child on early break", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p3-drv-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const ac1 = new AbortController();
    const lines1: string[] = [];
    for await (const line of spawnStreamingLines({
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      cwd: dir,
      stdinText: "S".repeat(128 * 1024),
      signal: ac1.signal,
    })) {
      lines1.push(line);
    }
    assert.deepEqual(lines1, []);

    const ac2 = new AbortController();
    const received: string[] = [];
    for await (const line of spawnStreamingLines({
      command: process.execPath,
      args: ["-e", "console.log('first'); setInterval(() => console.log('tick'), 1000);"],
      cwd: dir,
      signal: ac2.signal,
    })) {
      received.push(line);
      break;
    }
    assert.deepEqual(received, ["first"]);
  });

  it("stops streamOpenAiChatWithTools cleanly on abort during tool execution without running queued tools", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: "call_1", function: { name: "tool_a", arguments: "{}" } },
                  { index: 1, id: "call_2", function: { name: "tool_b", arguments: "{}" } },
                ],
              },
            },
          ],
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    );
    const port = (server.address() as AddressInfo).port;

    const ac = new AbortController();
    const executedTools: string[] = [];
    const descriptor: ProviderDescriptor = {
      id: "openai",
      displayName: "OpenAI",
      cliName: "OpenAI",
      onboardingDescription: "",
      signInMessage: "",
      transport: "openai-api",
      authType: "api-key",
      subscriptionLabel: null,
      loginCommand: null,
      logoutCommand: null,
      installCommand: null,
      cliBinary: null,
      acpArgs: [],
      defaultModel: "gpt-4.1-mini",
      models: [],
      description: "",
      supportsResume: false,
      requiresApiKey: false,
      supportsCustomBaseUrl: true,
      defaultBaseUrl: null,
      envKeyName: null,
      pickerOrder: 1,
      reportsUsage: false,
      steer: "deferred",
      skillFolders: [],
      workspaceInstructionFiles: [],
    };

    const testAgent = AgentSchema.parse({
      id: "a1",
      name: "A",
      role: "R",
      accent: "cyan",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: os.tmpdir(),
      permissionMode: "workspace-only",
      status: "idle",
      activeThreadId: null,
      customCommand: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const events: TurnEvent[] = [];
    for await (const ev of streamOpenAiChatWithTools({
      descriptor,
      endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
      model: "gpt-4.1-mini",
      apiKey: "test-key",
      input: {
        agent: testAgent,
        threadId: "t1",
        prompt: "hi",
        history: [],
        attachments: [],
        systemPrompt: "",
        sessionId: null,
        apiKey: "test-key",
        baseUrl: null,
        accountProfileDir: null,
        signal: ac.signal,
        openAiTools: [
          { type: "function", function: { name: "tool_a", description: "a", parameters: {} } },
          { type: "function", function: { name: "tool_b", description: "b", parameters: {} } },
        ],
        executeTool: async (name) => {
          executedTools.push(name);
          ac.abort();
          return { content: "aborted-during-tool", isError: false };
        },
      },
    })) {
      events.push(ev);
    }

    assert.deepEqual(executedTools, ["tool_a"]);
    assert.equal(
      events.some((e) => e.type === "error"),
      false,
    );
  });

  it("enforces Slack allowedSenders, handles socket teardown cleanly, and cancels pending WhatsApp starts", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p3-bridges-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    let waCallbacksCalled = 0;
    const waSession = new WhatsAppBaileysSession(path.join(dir, "wa-auth"), {
      onQrCode: () => {
        waCallbacksCalled += 1;
      },
      onConnected: () => {
        waCallbacksCalled += 1;
      },
      onErrorOrClosed: () => {
        waCallbacksCalled += 1;
      },
      onIncomingMessage: async () => null,
    });
    const startPromise = waSession.start();
    await waSession.stop(false);
    await startPromise;
    assert.equal(waCallbacksCalled, 0);

    const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await new Promise<void>((resolve) => wss.once("listening", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          wss.close(() => resolve());
        }),
    );
    const wsPort = (wss.address() as AddressInfo).port;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === "https://slack.com/api/apps.connections.open") {
        return new Response(JSON.stringify({ ok: true, url: `ws://127.0.0.1:${wsPort}` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    cleanups.push(() => {
      globalThis.fetch = originalFetch;
    });

    const receivedIncoming: Array<{ senderName: string; text: string }> = [];
    const bridge: MessagingBridge = MessagingBridgeSchema.parse({
      id: "slack-bridge-1",
      platform: "slack",
      name: "Slack Test",
      targetType: "agent",
      targetId: "agent-1",
      allowedChatId: "C123",
      allowedSenders: ["U_ALLOWED"],
      webhookUrl: null,
      botTokenHasValue: true,
      enabled: true,
      status: "idle",
      connectedIdentity: null,
      lastError: null,
      lastActivityAt: null,
      createdAt: new Date().toISOString(),
    });

    const socketConnected = new Promise<import("ws").WebSocket>((resolve) => {
      wss.once("connection", (ws) => resolve(ws));
    });

    const manager = new MessagingBridgeManager(
      () => [{ bridge, botToken: "xapp-test-token;xoxb-test-token" }],
      async (msg) => {
        receivedIncoming.push({ senderName: msg.senderName, text: msg.text });
        return null;
      },
      () => {},
      path.join(dir, "bridges"),
    );
    cleanups.push(() => manager.stop());

    await manager.syncLiveConnections();
    const serverWs = await socketConnected;

    serverWs.send(
      JSON.stringify({
        envelope_id: "env-1",
        type: "events_api",
        payload: {
          event: { type: "message", user: "U_BLOCKED", text: "ignore me", channel: "C123" },
        },
      }),
    );
    serverWs.send(
      JSON.stringify({
        envelope_id: "env-2",
        type: "events_api",
        payload: {
          event: { type: "message", user: "U_ALLOWED", text: "hello bot", channel: "C123" },
        },
      }),
    );

    await waitForCondition(() => receivedIncoming.length === 1);
    assert.deepEqual(receivedIncoming, [{ senderName: "U_ALLOWED", text: "hello bot" }]);

    manager.stop();
  });
});
