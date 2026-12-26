import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Agent, ToolCallRecord } from "@sapbot/contracts";
import type { SapBotToolEngine } from "./builtin-tools";
import type { ToolExecutionContext } from "./builtin-types";

function tokensEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a, "utf8").digest();
  const hashB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

const STDIO_PROXY_SCRIPT = `import readline from "node:readline";

const url = process.env.SAPBOT_MCP_URL;
const token = process.env.SAPBOT_MCP_TOKEN;
const runId = process.env.SAPBOT_MCP_RUN_ID;

if (!url || !token || !runId) {
  process.stderr.write("Missing SAPBOT_MCP_* environment variables.\\n");
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const inFlight = new Set();
let stdinClosed = false;

const maybeExit = () => {
  if (stdinClosed && inFlight.size === 0) {
    process.exit(0);
  }
};

rl.on("close", () => {
  stdinClosed = true;
  maybeExit();
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const task = (async () => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer " + token,
          "X-SapBot-Run": runId,
        },
        body: trimmed,
      });
      const text = await res.text();
      if (text.trim()) {
        process.stdout.write(text.trim() + "\\n");
      }
    } catch (err) {
      let id = null;
      try {
        id = JSON.parse(trimmed).id ?? null;
      } catch {}
      if (id !== null) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
          }) + "\\n",
        );
      }
    }
  })().finally(() => {
    inFlight.delete(task);
    maybeExit();
  });
  inFlight.add(task);
});
`;

export type McpRunActivityEvent = "tool-start" | "tool-end" | "touch";

export interface RegisteredMcpRun {
  runId: string;
  url: string;
  token: string;
  stdioCommand: string;
  stdioArgs: string[];
  stdioEnv: Record<string, string>;
  subscribeActivity?: (listener: (event: McpRunActivityEvent) => void) => () => void;
  unregister: () => void;
}

interface RunEntry {
  context: ToolExecutionContext;
  runToken: string;
  onToolCall?: (record: ToolCallRecord) => void;
  getLiveAgent?: () => Agent;
  activityListeners: Set<(event: McpRunActivityEvent) => void>;
}

export interface RegisterMcpRunOptions {
  getLiveAgent?: () => Agent;
}

export class McpBridgeServer {
  readonly #engine: SapBotToolEngine;
  readonly #runtimeDir: string;
  readonly #runs = new Map<string, RunEntry>();
  #server: Server | null = null;
  #startPromise: Promise<string> | null = null;
  #baseUrl = "";
  #proxyPath = "";
  #closed = false;

  constructor(engine: SapBotToolEngine, runtimeDir: string) {
    this.#engine = engine;
    this.#runtimeDir = runtimeDir;
  }

  async ensureStarted(): Promise<string> {
    if (this.#closed) {
      this.#closed = false;
    }
    if (this.#baseUrl) return this.#baseUrl;
    if (this.#startPromise) return this.#startPromise;

    this.#startPromise = (async () => {
      mkdirSync(this.#runtimeDir, { recursive: true });
      this.#proxyPath = join(this.#runtimeDir, "mcp-stdio-proxy.mjs");
      writeFileSync(this.#proxyPath, STDIO_PROXY_SCRIPT, "utf8");

      const server = createServer((req, res) => {
        void this.#handleRequest(req, res);
      });

      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });

      if (this.#closed) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        throw new Error("McpBridgeServer was closed during startup.");
      }

      this.#server = server;
      const addr = server.address() as AddressInfo | null;
      const port = addr?.port ?? 0;
      this.#baseUrl = `http://127.0.0.1:${port}/mcp`;
      return this.#baseUrl;
    })();

    try {
      return await this.#startPromise;
    } finally {
      this.#startPromise = null;
    }
  }

  async registerRun(
    context: ToolExecutionContext,
    onToolCall?: (record: ToolCallRecord) => void,
    options?: RegisterMcpRunOptions,
  ): Promise<RegisteredMcpRun> {
    const url = await this.ensureStarted();
    const runId = randomUUID();
    const runToken = randomBytes(24).toString("hex");
    const activityListeners = new Set<(event: McpRunActivityEvent) => void>();
    this.#runs.set(runId, {
      context,
      runToken,
      onToolCall,
      getLiveAgent: options?.getLiveAgent,
      activityListeners,
    });

    const stdioEnv: Record<string, string> = {
      SAPBOT_MCP_URL: url,
      SAPBOT_MCP_TOKEN: runToken,
      SAPBOT_MCP_RUN_ID: runId,
    };
    if (process.versions.electron) {
      stdioEnv.ELECTRON_RUN_AS_NODE = "1";
    }

    return {
      runId,
      url,
      token: runToken,
      stdioCommand: process.execPath,
      stdioArgs: [this.#proxyPath],
      stdioEnv,
      subscribeActivity: (listener) => {
        activityListeners.add(listener);
        return () => {
          activityListeners.delete(listener);
        };
      },
      unregister: () => {
        activityListeners.clear();
        this.#runs.delete(runId);
      },
    };
  }

  async close(): Promise<void> {
    this.#closed = true;
    this.#runs.clear();
    const pendingStart = this.#startPromise;
    this.#startPromise = null;
    if (pendingStart) {
      await pendingStart.catch(() => {});
    }
    if (!this.#server) return;
    const srv = this.#server;
    this.#server = null;
    this.#baseUrl = "";
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  async #handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== "POST" || req.url !== "/mcp") {
      res.writeHead(404).end();
      return;
    }

    const authHeader = typeof req.headers.authorization === "string" ? req.headers.authorization.trim() : "";
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const providedToken = bearerMatch?.[1]?.trim() ?? "";
    const runIdHeader = req.headers["x-sapbot-run"];
    const runId = typeof runIdHeader === "string" ? runIdHeader : "";
    const runEntry = runId ? this.#runs.get(runId) : undefined;
    if (!providedToken || !runId) {
      res.writeHead(401).end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    if (!runEntry) {
      res.writeHead(404).end(JSON.stringify({ error: "Unknown MCP run context" }));
      return;
    }
    if (!tokensEqual(providedToken, runEntry.runToken)) {
      res.writeHead(401).end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    let bodyText: string;
    try {
      bodyText = await readRequestBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        res
          .writeHead(413, { "Content-Type": "application/json", Connection: "close" })
          .end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: err.message } }));
        return;
      }
      res.writeHead(400).end();
      return;
    }

    let rpc: { id?: string | number | null; method?: string; params?: Record<string, unknown> };
    try {
      rpc = JSON.parse(bodyText) as typeof rpc;
    } catch {
      res
        .writeHead(400, { "Content-Type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
      return;
    }

    const id = rpc.id ?? null;
    const method = rpc.method ?? "";
    const params = rpc.params ?? {};

    const notifyActivity = (event: McpRunActivityEvent) => {
      for (const listener of runEntry.activityListeners) {
        try {
          listener(event);
        } catch {
          // Ignore listener failures
        }
      }
    };

    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      notifyActivity("touch");
      res.writeHead(204).end();
      return;
    }

    if (method === "initialize") {
      notifyActivity("touch");
      this.#sendJsonRpc(res, id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "sapbot", version: "0.2.0" },
      });
      return;
    }

    if (method === "ping") {
      notifyActivity("touch");
      this.#sendJsonRpc(res, id, {});
      return;
    }

    if (method === "tools/list") {
      notifyActivity("touch");
      const liveAgent = runEntry.getLiveAgent?.() ?? runEntry.context.agent;
      const tools = this.#engine.listAuthorizedMcpToolSpecs(liveAgent, {
        threadId: runEntry.context.threadId,
      });
      this.#sendJsonRpc(res, id, { tools });
      return;
    }

    if (method === "tools/call") {
      const toolName = String(params.name ?? "");
      const args = (
        params.arguments && typeof params.arguments === "object" ? params.arguments : {}
      ) as Record<string, unknown>;
      const callId = `sapbot_${randomUUID().slice(0, 8)}`;

      notifyActivity("tool-start");
      runEntry.onToolCall?.({
        id: callId,
        name: toolName,
        input: JSON.stringify(args).slice(0, 500),
        status: "running",
      });

      try {
        const liveAgent = runEntry.getLiveAgent?.();
        const liveContext = liveAgent ? { ...runEntry.context, agent: liveAgent } : runEntry.context;
        const result = await this.#engine.executeTool(toolName, args, liveContext);
        runEntry.onToolCall?.({
          id: callId,
          name: toolName,
          input: JSON.stringify(args).slice(0, 500),
          output: result.content.slice(0, 2000),
          status: result.isError ? "error" : "completed",
        });

        this.#sendJsonRpc(res, id, {
          isError: result.isError,
          content: [{ type: "text", text: result.content }],
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        runEntry.onToolCall?.({
          id: callId,
          name: toolName,
          input: JSON.stringify(args).slice(0, 500),
          output: message.slice(0, 2000),
          status: "error",
        });
        this.#sendJsonRpc(res, id, {
          isError: true,
          content: [{ type: "text", text: message }],
        });
      } finally {
        notifyActivity("tool-end");
      }
      return;
    }

    res.writeHead(200, { "Content-Type": "application/json" }).end(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      }),
    );
  }

  #sendJsonRpc(res: ServerResponse, id: string | number | null, result: unknown): void {
    if (id === null || id === undefined) {
      res.writeHead(204).end();
      return;
    }
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  }
}

const MAX_MCP_BODY_BYTES = 4 * 1024 * 1024;

class PayloadTooLargeError extends Error {
  constructor() {
    super("Request payload exceeds 4MB limit.");
  }
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  const declaredLength = Number(req.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MCP_BODY_BYTES) {
    req.resume();
    return Promise.reject(new PayloadTooLargeError());
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let rejected = false;
    req.on("data", (c: Buffer) => {
      if (rejected) return;
      total += c.byteLength;
      if (total > MAX_MCP_BODY_BYTES) {
        rejected = true;
        chunks.length = 0;
        req.resume();
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!rejected) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => {
      if (!rejected) reject(err);
    });
  });
}
