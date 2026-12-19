import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { promisify } from "node:util";
import { type WebSocket, WebSocketServer } from "ws";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(import.meta.dirname, "../../../bin/sapbot-cli.mjs");

async function runCli(
  args: string[],
  envOverrides: Record<string, string | undefined> = {},
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.SAPBOT_BRIDGE_TOKEN;
  delete env.SAPBOT_ADMIN_PIN;
  delete env.SAPBOT_DB_PATH;
  delete env.SAPBOT_BRIDGE_URL;
  delete env.SAPBOT_BRIDGE_PORT;
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) {
      delete env[k];
    } else {
      env[k] = v;
    }
  }

  try {
    const { stdout, stderr } = await execFileAsync("node", [CLI_PATH, ...args], {
      env,
      timeout: 15_000,
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err) {
    const execErr = err as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: execErr.stdout ?? "",
      stderr: execErr.stderr ?? (err instanceof Error ? err.message : String(err)),
      exitCode: typeof execErr.code === "number" ? execErr.code : 1,
    };
  }
}

async function readRequestBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

describe("sapbot-cli.mjs Phase 2B streaming, --admin-pin, and control commands", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function startLocalMockBridge() {
    const requests: Array<{
      method: string;
      url: string;
      headers: http.IncomingHttpHeaders;
      body: unknown;
    }> = [];
    const wsClients = new Set<WebSocket>();
    const expectedToken = "test-bridge-token";
    let customHandler:
      | ((
          req: http.IncomingMessage,
          res: http.ServerResponse,
          body: unknown,
          clients: Set<WebSocket>,
        ) => Promise<boolean> | boolean)
      | null = null;

    const server = http.createServer(async (req, res) => {
      const rawBody = await readRequestBody(req);
      let body: unknown = null;
      if (rawBody) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = rawBody;
        }
      }
      requests.push({
        method: req.method ?? "GET",
        url: req.url ?? "/",
        headers: req.headers,
        body,
      });

      if (customHandler) {
        const handled = await customHandler(req, res, body, wsClients);
        if (handled) return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });

    const wss = new WebSocketServer({ noServer: true });
    server.on("upgrade", (req, socket, head) => {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      if (reqUrl.pathname !== "/ws") {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    });

    wss.on("connection", (ws) => {
      let authed = false;
      ws.on("message", (raw) => {
        if (authed) return;
        const parsed = JSON.parse(raw.toString("utf8")) as { type?: string; token?: string };
        if (parsed.type === "auth" && parsed.token === expectedToken) {
          authed = true;
          wsClients.add(ws);
          ws.send(JSON.stringify({ type: "auth.ok" }));
          return;
        }
        ws.close(4001, "Unauthorized");
      });
      ws.on("close", () => {
        wsClients.delete(ws);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected numeric port on local mock bridge server");
    }

    cleanups.push(async () => {
      for (const client of wsClients) {
        try {
          client.close();
        } catch {
          // Ignore close errors
        }
      }
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    return {
      baseUrl: `http://127.0.0.1:${address.port}`,
      token: expectedToken,
      requests,
      wsClients,
      setHandler(
        fn: (
          req: http.IncomingMessage,
          res: http.ServerResponse,
          body: unknown,
          clients: Set<WebSocket>,
        ) => Promise<boolean> | boolean,
      ) {
        customHandler = fn;
      },
    };
  }

  async function setupRealBridge() {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "sapbot-cli-2b-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));

    const dbPath = path.join(tmpRoot, "sapbot.db");
    const db = new SapBotDatabase(dbPath);
    const workspaceManager = new WorkspaceManager(path.join(tmpRoot, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const agent = orchestrator.createAgent({
      name: "CliControlAgent",
      role: "Operator",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    return {
      orchestrator,
      bridge,
      agent,
      dbPath,
      baseUrl: `http://127.0.0.1:${info.port}`,
      token: info.token,
    };
  }

  it("forwards X-SapBot-Admin-Pin via --admin-pin (global & command) and shows clear hint on 403", async () => {
    const mock = await startLocalMockBridge();
    mock.setHandler((req, res) => {
      if (req.url === "/api/workflows/wf-1/run" || req.url === "/api/interactions/resolve") {
        const pin = req.headers["x-sapbot-admin-pin"];
        if (pin !== "246810" && pin !== "975310") {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: "Remote Admin PIN required for this action.",
              adminPinRequired: true,
            }),
          );
          return true;
        }
      }
      return false;
    });

    // Global --admin-pin <pin>
    const globalRes = await runCli(["--admin-pin", "246810", "workflows", "run", "wf-1", "go"], {
      SAPBOT_BRIDGE_URL: mock.baseUrl,
      SAPBOT_BRIDGE_TOKEN: mock.token,
    });
    assert.equal(globalRes.exitCode, 0, globalRes.stderr);
    assert.equal(mock.requests[0]?.headers["x-sapbot-admin-pin"], "246810");

    // Per-command --admin-pin=<pin>
    const cmdRes = await runCli(["interactions", "approve", "int-99", "--admin-pin=975310"], {
      SAPBOT_BRIDGE_URL: mock.baseUrl,
      SAPBOT_BRIDGE_TOKEN: mock.token,
    });
    assert.equal(cmdRes.exitCode, 0, cmdRes.stderr);
    assert.equal(mock.requests[1]?.headers["x-sapbot-admin-pin"], "975310");

    // Missing PIN in non-TTY fails with HTTP 403 and hint mentioning --admin-pin and SAPBOT_ADMIN_PIN
    const missingRes = await runCli(["workflows", "run", "wf-1"], {
      SAPBOT_BRIDGE_URL: mock.baseUrl,
      SAPBOT_BRIDGE_TOKEN: mock.token,
    });
    assert.notEqual(missingRes.exitCode, 0);
    assert.match(missingRes.stderr, /HTTP 403/);
    assert.match(missingRes.stderr, /--admin-pin/);
    assert.match(missingRes.stderr, /SAPBOT_ADMIN_PIN/);
  });

  it("polls for the exact reply even when the user message is outside the history window", async () => {
    const mock = await startLocalMockBridge();
    mock.setHandler((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          req.method === "POST"
            ? { thread: { id: "t" }, userMessage: { id: "u" } }
            : {
                messages: ["other", "u"].map((replyToMessageId) => ({
                  replyToMessageId,
                  role: "assistant",
                  status: "completed",
                  content: replyToMessageId,
                })),
              },
        ),
      );
      return true;
    });
    const result = await runCli(["agents", "send", "agent", "--wait", "--timeout", "5", "hello"], {
      SAPBOT_BRIDGE_URL: mock.baseUrl,
      SAPBOT_BRIDGE_TOKEN: mock.token,
    });
    assert.equal(result.exitCode, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).assistantMessage.content, "u");
  });
  it("streams message.delta and message.block tokens live for matching threadId and resolves on message.completed", async () => {
    const mock = await startLocalMockBridge();
    mock.setHandler((req, res, _body, clients) => {
      if (req.method === "POST" && req.url === "/api/agents/agent-stream/messages") {
        const threadId = "thread-stream-1";
        const userMessageId = "user-msg-1";
        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            thread: { id: threadId },
            userMessage: { id: userMessageId },
            queued: false,
          }),
        );

        setTimeout(() => {
          for (const ws of clients) {
            ws.send(
              JSON.stringify({
                type: "message.delta",
                threadId,
                messageId: "previous",
                textDelta: "WRONG_THREAD",
              }),
            );
            ws.send(
              JSON.stringify({ type: "turn.error", threadId, messageId: "previous", error: "unrelated" }),
            );
            ws.send(
              JSON.stringify({
                type: "message.created",
                replyToMessageId: userMessageId,
                message: { id: "msg-1", role: "assistant", threadId },
              }),
            );
            // Event on another thread must be ignored
            ws.send(
              JSON.stringify({
                type: "message.delta",
                agentId: "other-agent",
                threadId: "thread-unrelated",
                messageId: "msg-other",
                textDelta: "WRONG_THREAD ",
              }),
            );
            ws.send(
              JSON.stringify({
                type: "message.delta",
                agentId: "agent-stream",
                threadId,
                messageId: "msg-1",
                textDelta: "Hello ",
              }),
            );
            ws.send(
              JSON.stringify({
                type: "message.delta",
                agentId: "agent-stream",
                threadId,
                messageId: "msg-1",
                textDelta: "world!",
              }),
            );
            ws.send(
              JSON.stringify({
                type: "message.block",
                agentId: "agent-stream",
                threadId,
                messageId: "msg-1",
                block: {
                  id: "blk-1",
                  type: "interaction_summary",
                  kind: "permission",
                  title: "Permission Granted",
                  summary: "Read file",
                  data: {},
                },
              }),
            );
            ws.send(
              JSON.stringify({
                type: "message.completed",
                replyToMessageId: userMessageId,
                message: {
                  id: "msg-1",
                  threadId,
                  agentId: "agent-stream",
                  role: "assistant",
                  status: "completed",
                  content: "Hello world!",
                  reasoning: "",
                  toolCalls: [],
                  attachments: [],
                  blocks: [],
                  pinned: false,
                  reactions: {},
                  errorMessage: null,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              }),
            );
          }
        }, 25);
        return true;
      }
      return false;
    });

    const result = await runCli(["agents", "send", "agent-stream", "--stream", "--timeout", "5", "Say hi"], {
      SAPBOT_BRIDGE_URL: mock.baseUrl,
      SAPBOT_BRIDGE_TOKEN: mock.token,
    });
    assert.equal(result.exitCode, 0, result.stderr);
    assert.ok(result.stdout.includes("Hello world!"), `Expected streamed text in stdout: ${result.stdout}`);
    assert.ok(
      result.stdout.includes("[Permission Granted] Read file"),
      `Expected message.block output in stdout: ${result.stdout}`,
    );
    assert.equal(result.stdout.includes("WRONG_THREAD"), false);
  });

  it("rejects --stream with a clear error on turn.error and on unexpected disconnect", async () => {
    const mock = await startLocalMockBridge();
    mock.setHandler((req, res, _body, clients) => {
      if (req.method === "POST" && req.url === "/api/agents/agent-err/messages") {
        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ thread: { id: "thread-err" }, userMessage: { id: "u-err" } }));
        setTimeout(() => {
          for (const ws of clients) {
            ws.send(
              JSON.stringify({
                type: "message.created",
                replyToMessageId: "u-err",
                message: { id: "m-err", role: "assistant", threadId: "thread-err" },
              }),
            );
            ws.send(
              JSON.stringify({
                type: "turn.error",
                agentId: "agent-err",
                threadId: "thread-err",
                messageId: "m-err",
                error: "Upstream provider quota exceeded",
              }),
            );
          }
        }, 20);
        return true;
      }
      if (req.method === "POST" && req.url === "/api/agents/agent-drop/messages") {
        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ thread: { id: "thread-drop" }, userMessage: { id: "u-drop" } }));
        setTimeout(() => {
          for (const ws of clients) {
            ws.close(1011, "Server restart");
          }
        }, 20);
        return true;
      }
      return false;
    });

    const errRun = await runCli(
      ["agents", "send", "agent-err", "--stream", "--timeout", "5", "Trigger error"],
      {
        SAPBOT_BRIDGE_URL: mock.baseUrl,
        SAPBOT_BRIDGE_TOKEN: mock.token,
      },
    );
    assert.notEqual(errRun.exitCode, 0);
    assert.match(errRun.stderr, /Upstream provider quota exceeded/);

    const dropRun = await runCli(["agents", "send", "agent-drop", "--stream", "--timeout", "5", "Drop ws"], {
      SAPBOT_BRIDGE_URL: mock.baseUrl,
      SAPBOT_BRIDGE_TOKEN: mock.token,
    });
    assert.notEqual(dropRun.exitCode, 0);
    assert.match(dropRun.stderr, /disconnected before completion/i);
  });

  it("executes agents abort, agents queue, interactions list, interactions approve, and interactions deny against HostBridgeServer", async () => {
    const { orchestrator, bridge, agent, dbPath, baseUrl } = await setupRealBridge();
    bridge.setAdminPin("432100");
    const env = {
      SAPBOT_BRIDGE_URL: baseUrl,
      SAPBOT_DB_PATH: dbPath,
    };

    // 1. agents queue (initially empty)
    const queueRes = await runCli(["agents", "queue", agent.id], env);
    assert.equal(queueRes.exitCode, 0, queueRes.stderr);
    const queueJson = JSON.parse(queueRes.stdout) as { items: unknown[] };
    assert.deepEqual(queueJson.items, []);

    // 2. agents abort
    const abortRes = await runCli(["agents", "abort", agent.id], env);
    assert.equal(abortRes.exitCode, 0, abortRes.stderr);
    const abortJson = JSON.parse(abortRes.stdout) as { aborted: boolean };
    assert.equal(typeof abortJson.aborted, "boolean");

    // 3. interactions list + interactions approve --answer
    const askPromise = orchestrator.interactions.askUser({
      agentId: agent.id,
      threadId: "thread-int-1",
      messageId: "msg-int-1",
      title: "Clarification",
      questions: [
        {
          id: "q_1",
          question: "Which target?",
          multiSelect: false,
          allowOther: true,
          options: [{ label: "staging" }, { label: "prod" }],
        },
      ],
    });

    const listRes = await runCli(["interactions", "list"], env);
    assert.equal(listRes.exitCode, 0, listRes.stderr);
    const listJson = JSON.parse(listRes.stdout) as {
      interactions: Array<{ id: string; kind: string; status: string }>;
    };
    assert.equal(listJson.interactions.length, 1);
    const askId = listJson.interactions[0]?.id ?? "";
    assert.ok(askId);

    const approveRes = await runCli(["interactions", "approve", askId, "--answer", "staging"], env);
    assert.equal(approveRes.exitCode, 0, approveRes.stderr);
    const approveJson = JSON.parse(approveRes.stdout) as { interaction: { id: string; status: string } };
    assert.equal(approveJson.interaction.id, askId);
    assert.equal(approveJson.interaction.status, "resolved");

    const askOutcome = await askPromise;
    assert.equal(askOutcome.cancelled, false);
    assert.deepEqual(askOutcome.answers, { answer: "staging" });

    // 4. interactions deny + Admin PIN gating for mac_node_ permission
    const permPromise = orchestrator.interactions.requestPermission({
      agentId: agent.id,
      threadId: "thread-int-2",
      messageId: "msg-int-2",
      toolName: "mac_node_shell",
      actionSummary: "Run command on host",
    });

    const listPermRes = await runCli(["interactions", "list"], env);
    assert.equal(listPermRes.exitCode, 0, listPermRes.stderr);
    const listPermJson = JSON.parse(listPermRes.stdout) as {
      interactions: Array<{ id: string; kind: string }>;
    };
    assert.equal(listPermJson.interactions.length, 1);
    const permId = listPermJson.interactions[0]?.id ?? "";
    assert.ok(permId);

    // Without PIN -> 403 with clear hint
    const denyNoPin = await runCli(["interactions", "deny", permId], env);
    assert.notEqual(denyNoPin.exitCode, 0);
    assert.match(denyNoPin.stderr, /HTTP 403/);
    assert.match(denyNoPin.stderr, /--admin-pin/);

    // With --admin-pin -> 200 and interaction cancelled
    const denyWithPin = await runCli(["--admin-pin", "432100", "interactions", "deny", permId], env);
    assert.equal(denyWithPin.exitCode, 0, denyWithPin.stderr);
    const denyJson = JSON.parse(denyWithPin.stdout) as { interaction: { id: string; status: string } };
    assert.equal(denyJson.interaction.id, permId);
    assert.equal(denyJson.interaction.status, "cancelled");

    const permOutcome = await permPromise;
    assert.equal(permOutcome.approved, false);
  });

  it("prints updated usage/help output including new flags and subcommands", async () => {
    const helpRes = await runCli(["--help"]);
    assert.equal(helpRes.exitCode, 0, helpRes.stderr);
    for (const token of [
      "--admin-pin",
      "--stream",
      "agents abort",
      "agents queue",
      "interactions list",
      "interactions approve",
      "interactions deny",
    ]) {
      assert.ok(helpRes.stdout.includes(token), `Help output missing "${token}"`);
    }
  });
});
