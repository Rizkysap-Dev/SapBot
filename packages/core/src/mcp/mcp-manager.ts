import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import type { McpServer, McpToolDescriptor } from "@sapbot/contracts";
import { buildAugmentedEnv, resolveExecutable } from "../providers/cli-discovery.js";
import {
  isDisallowedIpAddress,
  type ResolvedPublicAddress,
  stripIpBrackets,
} from "../tools/network-security.js";
import { isBlockedVaultEnvKey, stripInternalProcessEnv } from "../tools/tool-security.js";

const MAX_MCP_PAYLOAD_BYTES = 8 * 1024 * 1024;
const STDIO_POOL_IDLE_TTL_MS = 60_000;
const MAX_STDIO_POOL_SIZE = 12;

interface JsonRpcResponse {
  jsonrpc: string;
  id?: number | string;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

function isLoopbackIpAddress(rawIp: string): boolean {
  const ip = stripIpBrackets(rawIp);
  if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") return true;
  if (isIP(ip) === 4 && ip.startsWith("127.")) return true;
  const mappedV4 = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mappedV4?.[1]?.startsWith("127.")) return true;
  return false;
}

function isDisallowedMcpHost(rawHostname: string): boolean {
  const host = stripIpBrackets(rawHostname);
  if (!host) return true;
  if (
    host === "metadata" ||
    host === "metadata.google.internal" ||
    host.endsWith(".metadata.internal") ||
    host === "instance-data"
  ) {
    return true;
  }
  const family = isIP(host);
  if (family !== 0) {
    if (isLoopbackIpAddress(host)) return false;
    return isDisallowedIpAddress(host);
  }
  return false;
}

export function validateHttpMcpUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl?.trim()) {
    throw new Error("HTTP MCP server requires a URL");
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported HTTP MCP URL protocol: ${parsed.protocol}`);
  }
  if (isDisallowedMcpHost(parsed.hostname)) {
    throw new Error(`Disallowed HTTP MCP host: ${parsed.hostname}`);
  }
  return parsed.toString();
}

async function resolveSafeMcpRecords(parsed: URL): Promise<ResolvedPublicAddress[] | null> {
  const host = stripIpBrackets(parsed.hostname);
  if (isIP(host) !== 0) {
    return null;
  }
  const isLocalhost = host === "localhost" || host.endsWith(".localhost");
  const records = await lookup(host, { all: true }).catch(() => null);
  if (!records || records.length === 0) {
    throw new Error(`Unable to resolve HTTP MCP host: ${parsed.hostname}`);
  }
  const validated: ResolvedPublicAddress[] = [];
  for (const rec of records) {
    if (isDisallowedMcpHost(rec.address) || (!isLocalhost && isLoopbackIpAddress(rec.address))) {
      throw new Error(`Disallowed DNS-resolved HTTP MCP address for host: ${parsed.hostname}`);
    }
    validated.push({
      address: rec.address,
      family: rec.family === 6 ? 6 : 4,
    });
  }
  return validated;
}

async function postHttpMcpJsonRpc(
  rawUrl: string | null | undefined,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Response> {
  const endpoint = validateHttpMcpUrl(rawUrl);
  const parsed = new URL(endpoint);
  const bodyStr = JSON.stringify(payload);
  const pinnedRecords = await resolveSafeMcpRecords(parsed);

  if (!pinnedRecords) {
    return fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: bodyStr,
      redirect: "error",
      signal,
    });
  }

  return new Promise<Response>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error("MCP request aborted"));
      return;
    }
    const bodyBuffer = Buffer.from(bodyStr, "utf8");
    const transport = parsed.protocol === "https:" ? https : http;
    const reqHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      ...headers,
      "content-length": String(bodyBuffer.byteLength),
    };

    const customLookup: NonNullable<http.RequestOptions["lookup"]> = (_hostname, lookupOpts, cb) => {
      const fallback = pinnedRecords[0];
      if (!fallback) {
        cb(new Error("No resolved HTTP MCP address"), "", 4);
        return;
      }
      const maybeOpts = lookupOpts as unknown;
      if (typeof maybeOpts === "function") {
        (maybeOpts as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
          null,
          fallback.address,
          fallback.family,
        );
        return;
      }
      if (lookupOpts && typeof lookupOpts === "object" && "all" in lookupOpts && lookupOpts.all) {
        cb(
          null,
          pinnedRecords.map((rec) => ({ address: rec.address, family: rec.family })),
        );
        return;
      }
      const reqFamily =
        lookupOpts && typeof lookupOpts === "object" && "family" in lookupOpts
          ? lookupOpts.family
          : undefined;
      const chosen =
        (reqFamily ? pinnedRecords.find((rec) => rec.family === reqFamily) : undefined) ?? fallback;
      cb(null, chosen.address, chosen.family);
    };

    const req = transport.request(
      parsed,
      {
        method: "POST",
        headers: reqHeaders,
        lookup: customLookup,
        signal,
      },
      (res) => {
        const status = res.statusCode ?? 200;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new Error(`HTTP MCP unexpected redirect (${status})`));
          return;
        }
        const resHeaders = new Headers();
        for (const [key, val] of Object.entries(res.headers)) {
          if (Array.isArray(val)) {
            for (const v of val) resHeaders.append(key, v);
          } else if (typeof val === "string") {
            resHeaders.set(key, val);
          }
        }
        const webStream = Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>;
        resolve(
          new Response(webStream, {
            status,
            statusText: res.statusMessage ?? "",
            headers: resHeaders,
          }),
        );
      },
    );

    req.on("error", reject);
    req.write(bodyBuffer);
    req.end();
  });
}

async function readBoundedJson(res: Response, maxBytes: number): Promise<JsonRpcResponse> {
  if (!res.body) {
    return (await res.json()) as JsonRpcResponse;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`HTTP MCP response exceeded ${maxBytes} bytes limit.`);
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as JsonRpcResponse;
  } finally {
    reader.releaseLock();
  }
}

function combineSignals(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function tokenizeCommand(cmd: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let hasToken = false;

  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i] ?? "";
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < cmd.length) {
        const next = cmd[i + 1] ?? "";
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          current += next;
          i += 1;
          continue;
        }
      }
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === "\\" && i + 1 < cmd.length) {
      current += cmd[i + 1] ?? "";
      i += 1;
      hasToken = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (quote) {
    throw new Error("Unterminated quote in MCP command");
  }
  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

function safeWriteJsonLine(child: ChildProcessWithoutNullStreams, payload: Record<string, unknown>): boolean {
  if (child.stdin.destroyed || !child.stdin.writable) return false;
  try {
    child.stdin.write(`${JSON.stringify(payload)}\n`);
    return true;
  } catch {
    return false;
  }
}

class PooledStdioConnection {
  readonly configHash: string;
  private child: ChildProcessWithoutNullStreams;
  private stdoutBuf = "";
  private stderrBuf = "";
  private readonly stdoutDecoder = new StringDecoder("utf8");
  private readonly stderrDecoder = new StringDecoder("utf8");
  private nextId = 2;
  private initialized = false;
  private closed = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private killTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private readonly pending = new Map<
    number,
    { resolve: (result: Record<string, unknown> | undefined) => void; reject: (err: Error) => void }
  >();

  constructor(
    configHash: string,
    resolved: string,
    allArgs: string[],
    env: NodeJS.ProcessEnv,
    private readonly onEvict: () => void,
  ) {
    this.configHash = configHash;
    this.child = spawn(resolved, allArgs, {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.child.stdin.on("error", () => {
      // Prevent unhandled EPIPE
    });

    this.child.on("error", (err) => {
      this.handleClosed(err);
    });

    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderrBuf = (this.stderrBuf + this.stderrDecoder.write(chunk)).slice(-32_768);
    });

    this.child.stdout.on("data", (chunk: Buffer) => {
      this.stdoutBuf += this.stdoutDecoder.write(chunk);
      if (this.stdoutBuf.length > MAX_MCP_PAYLOAD_BYTES) {
        this.handleClosed(new Error(`MCP stdio stdout exceeded ${MAX_MCP_PAYLOAD_BYTES} bytes limit.`));
        this.close();
        return;
      }
      this.drainStdout();
    });

    this.child.on("close", (code) => {
      if (this.killTimer) {
        clearTimeout(this.killTimer);
        this.killTimer = null;
      }
      const err = new Error(
        this.stderrBuf.trim() || `MCP process exited with code ${String(code ?? "unknown")} before replying`,
      );
      this.handleClosed(err);
    });
  }

  get isAlive(): boolean {
    return !this.closed && this.child.exitCode === null;
  }

  request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown> | undefined> {
    if (!this.isAlive) {
      return Promise.reject(new Error("MCP stdio process is closed"));
    }
    const run = async () => {
      this.clearIdleTimer();
      try {
        if (!this.initialized) {
          await this.sendRpc(
            1,
            "initialize",
            {
              protocolVersion: "2024-11-05",
              capabilities: {},
              clientInfo: { name: "SapBot", version: "0.2.0" },
            },
            12_000,
            signal,
          );
          if (!safeWriteJsonLine(this.child, { jsonrpc: "2.0", method: "notifications/initialized" })) {
            throw new Error("Failed to write notifications/initialized to MCP stdio process");
          }
          this.initialized = true;
        }
        const reqId = this.nextId++;
        return await this.sendRpc(reqId, method, params, timeoutMs, signal);
      } finally {
        if (this.isAlive) {
          this.resetIdleTimer();
        }
      }
    };

    const next = this.queue.then(run, run);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  close(): void {
    this.clearIdleTimer();
    if (!this.closed) {
      this.closed = true;
      this.onEvict();
    }
    if (this.child.exitCode !== null) return;
    try {
      this.child.kill("SIGTERM");
    } catch {
      return;
    }
    this.killTimer = setTimeout(() => {
      this.killTimer = null;
      if (this.child.exitCode === null) {
        try {
          this.child.kill("SIGKILL");
        } catch {
          // Ignore already exited
        }
      }
    }, 1_500);
    this.killTimer.unref?.();
  }

  private sendRpc(
    id: number,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown> | undefined> {
    if (!this.isAlive) {
      return Promise.reject(new Error(this.stderrBuf.trim() || "MCP stdio process closed"));
    }
    if (signal?.aborted) {
      return Promise.reject(new Error("MCP tool call aborted."));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
        this.pending.delete(id);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("MCP tool call aborted."));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        this.close();
        reject(new Error(`MCP stdio timeout (${this.stderrBuf.trim() || "no response"})`));
      }, timeoutMs);
      timer.unref?.();

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      this.pending.set(id, {
        resolve: (result) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(result);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        },
      });

      if (!safeWriteJsonLine(this.child, { jsonrpc: "2.0", id, method, params })) {
        this.pending.get(id)?.reject(new Error("Failed to write JSON-RPC request to MCP stdio stdin"));
      }
    });
  }

  private drainStdout(): void {
    while (this.stdoutBuf.length > 0) {
      const clMatch = /^(?:Content-Length:\s*(\d+)\r?\n(?:[^\r\n]*\r?\n)*\r?\n)/i.exec(this.stdoutBuf);
      if (clMatch) {
        const headerLen = clMatch[0].length;
        const bodyLen = Number.parseInt(clMatch[1] ?? "0", 10);
        const remainingBytes = Buffer.byteLength(this.stdoutBuf.slice(headerLen), "utf8");
        if (remainingBytes < bodyLen) break;
        const afterHeaderBuf = Buffer.from(this.stdoutBuf.slice(headerLen), "utf8");
        const bodyText = afterHeaderBuf.subarray(0, bodyLen).toString("utf8");
        this.stdoutBuf = afterHeaderBuf.subarray(bodyLen).toString("utf8");
        this.handleJsonMessage(bodyText);
        continue;
      }
      const nlIdx = this.stdoutBuf.indexOf("\n");
      if (nlIdx === -1) break;
      const line = this.stdoutBuf.slice(0, nlIdx).trim();
      if (/^Content-Length:/i.test(line)) {
        break;
      }
      this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1);
      if (!line.startsWith("{")) continue;
      this.handleJsonMessage(line);
    }
  }

  private handleJsonMessage(rawJson: string): void {
    try {
      const msg = JSON.parse(rawJson) as JsonRpcResponse;
      if (typeof msg.id === "number") {
        const waiter = this.pending.get(msg.id);
        if (waiter) {
          if (msg.error) {
            waiter.reject(new Error(msg.error.message ?? "MCP error"));
          } else {
            waiter.resolve(msg.result);
          }
        }
      }
    } catch {
      // Ignore non-JSON lines on stdout
    }
  }

  private handleClosed(err: Error): void {
    if (!this.closed) {
      this.closed = true;
      this.onEvict();
    }
    this.clearIdleTimer();
    for (const [, waiter] of this.pending) {
      waiter.reject(err);
    }
    this.pending.clear();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private resetIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.close();
    }, STDIO_POOL_IDLE_TTL_MS);
    this.idleTimer.unref?.();
  }
}

export class McpManager {
  private readonly stdioPool = new Map<string, PooledStdioConnection>();

  dispose(): void {
    for (const conn of Array.from(this.stdioPool.values())) {
      conn.close();
    }
    this.stdioPool.clear();
  }

  async probeServer(server: McpServer): Promise<{
    status: "connected" | "error";
    tools: McpToolDescriptor[];
    error: string | null;
  }> {
    try {
      if (server.transport === "http") {
        const tools = await this.listHttpTools(server);
        return { status: "connected", tools, error: null };
      }
      const tools = await this.listStdioTools(server);
      return { status: "connected", tools, error: null };
    } catch (err) {
      return {
        status: "error",
        tools: [],
        error: err instanceof Error ? err.message : "Failed to connect to MCP server",
      };
    }
  }

  async callTool(
    server: McpServer,
    toolName: string,
    rawArgsJson: string,
    signal?: AbortSignal,
  ): Promise<{ content: string; isError: boolean }> {
    let parsedArgs: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawArgsJson || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("MCP tool arguments must be a JSON object");
      }
      parsedArgs = parsed as Record<string, unknown>;
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : "Invalid JSON arguments for MCP tool call");
    }

    if (server.transport === "http") {
      return this.callHttpTool(server, toolName, parsedArgs, signal);
    }
    return this.callStdioTool(server, toolName, parsedArgs, signal);
  }

  private async listHttpTools(server: McpServer): Promise<McpToolDescriptor[]> {
    const res = await postHttpMcpJsonRpc(
      server.url,
      server.headers,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      },
      AbortSignal.timeout(15_000),
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`HTTP MCP status ${res.status}`);
    }
    const data = await readBoundedJson(res, MAX_MCP_PAYLOAD_BYTES);
    if (data.error) {
      throw new Error(data.error.message ?? "MCP RPC error");
    }
    return extractTools(data.result);
  }

  private async callHttpTool(
    server: McpServer,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ content: string; isError: boolean }> {
    const res = await postHttpMcpJsonRpc(
      server.url,
      server.headers,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: toolName, arguments: args },
      },
      combineSignals(signal, 30_000),
    );
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`HTTP MCP status ${res.status}`);
    }
    const data = await readBoundedJson(res, MAX_MCP_PAYLOAD_BYTES);
    if (data.error) {
      return { content: data.error.message ?? "MCP error", isError: true };
    }
    return formatToolResult(data.result);
  }

  private async listStdioTools(server: McpServer): Promise<McpToolDescriptor[]> {
    const result = await this.runStdioSession(server, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    return extractTools(result);
  }

  private async callStdioTool(
    server: McpServer,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ content: string; isError: boolean }> {
    const result = await this.runStdioSession(
      server,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: toolName, arguments: args },
      },
      signal,
    );
    return formatToolResult(result);
  }

  private async runStdioSession(
    server: McpServer,
    request: { jsonrpc: "2.0"; id: number; method: string; params: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<Record<string, unknown> | undefined> {
    if (signal?.aborted) {
      throw new Error("MCP tool call aborted.");
    }
    const cmd = server.command?.trim();
    if (!cmd) {
      throw new Error("Stdio MCP server requires a command");
    }
    const tokens = tokenizeCommand(cmd);
    const [binary, ...inlineArgs] = tokens;
    if (!binary) {
      throw new Error("Empty MCP command");
    }
    const resolved = (await resolveExecutable(binary)) ?? binary;
    const allArgs = [...inlineArgs, ...server.args];
    const timeoutMs = request.method === "tools/call" ? 30_000 : 12_000;
    const filteredEnv = Object.fromEntries(
      Object.entries(server.env).filter(([key]) => !isBlockedVaultEnvKey(key)),
    );
    const safeServerEnv = stripInternalProcessEnv(filteredEnv);
    const configHash = createHash("sha256")
      .update(JSON.stringify({ resolved, allArgs, env: safeServerEnv }))
      .digest("hex");

    let conn = this.stdioPool.get(server.id);
    if (conn && (!conn.isAlive || conn.configHash !== configHash)) {
      conn.close();
      conn = undefined;
    }
    if (!conn) {
      if (this.stdioPool.size >= MAX_STDIO_POOL_SIZE) {
        const oldestKey = this.stdioPool.keys().next().value;
        if (oldestKey) {
          this.stdioPool.get(oldestKey)?.close();
          this.stdioPool.delete(oldestKey);
        }
      }
      const created = new PooledStdioConnection(
        configHash,
        resolved,
        allArgs,
        buildAugmentedEnv(safeServerEnv, { stripHostSecrets: true }),
        () => {
          if (this.stdioPool.get(server.id) === created) {
            this.stdioPool.delete(server.id);
          }
        },
      );
      this.stdioPool.set(server.id, created);
      conn = created;
    }

    return conn.request(request.method, request.params, timeoutMs, signal);
  }
}

function extractTools(result: Record<string, unknown> | undefined): McpToolDescriptor[] {
  const rawTools = Array.isArray(result?.tools) ? result.tools : [];
  return rawTools
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      name: String(item.name ?? "unnamed_tool"),
      description: String(item.description ?? ""),
      inputSchemaJson: JSON.stringify(item.inputSchema ?? {}),
    }));
}

function formatToolResult(result: Record<string, unknown> | undefined): {
  content: string;
  isError: boolean;
} {
  if (!result) return { content: "", isError: false };
  const isError = Boolean(result.isError);
  if (Array.isArray(result.content)) {
    const text = result.content
      .map((part) => {
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text: unknown }).text ?? "");
        }
        return JSON.stringify(part);
      })
      .join("\n");
    return { content: text, isError };
  }
  return { content: JSON.stringify(result, null, 2), isError };
}
