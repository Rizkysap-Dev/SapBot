import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import type {
  McpPromptDescriptor,
  McpPromptGetResult,
  McpResourceDescriptor,
  McpResourceReadResult,
  McpServer,
  McpToolDescriptor,
} from "@sapbot/contracts";
import { buildAugmentedEnv, resolveExecutable } from "../providers/cli-discovery.js";
import {
  isDisallowedIpAddress,
  type ResolvedPublicAddress,
  stripIpBrackets,
} from "../tools/network-security.js";
import { inspectShellCommand } from "../tools/shell-guardrails.js";
import { isBlockedVaultEnvKey, stripInternalProcessEnv } from "../tools/tool-security.js";

const MAX_MCP_PAYLOAD_BYTES = 8 * 1024 * 1024;
const STDIO_POOL_IDLE_TTL_MS = 60_000;
const MAX_STDIO_POOL_SIZE = 12;

export type McpServerRequestHandler = (
  serverId: string,
  method: string,
  params: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

interface JsonRpcResponse {
  jsonrpc: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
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

export interface HttpMcpRequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  signal: AbortSignal;
}

export async function safeHttpMcpRequest(
  rawUrl: string | null | undefined,
  options: HttpMcpRequestOptions,
): Promise<Response> {
  const endpoint = validateHttpMcpUrl(rawUrl);
  const parsed = new URL(endpoint);
  const method = options.method ?? "GET";
  const bodyStr = options.body;
  const pinnedRecords = await resolveSafeMcpRecords(parsed);
  const mergedHeaders: Record<string, string> = {
    ...(options.headers ?? {}),
  };

  if (!pinnedRecords) {
    return fetch(endpoint, {
      method,
      headers: mergedHeaders,
      ...(bodyStr !== undefined ? { body: bodyStr } : {}),
      redirect: "error",
      signal: options.signal,
    });
  }

  return new Promise<Response>((resolve, reject) => {
    if (options.signal.aborted) {
      reject(options.signal.reason ?? new Error("MCP request aborted"));
      return;
    }
    const bodyBuffer = bodyStr !== undefined ? Buffer.from(bodyStr, "utf8") : null;
    const transport = parsed.protocol === "https:" ? https : http;
    const reqHeaders: Record<string, string> = {
      ...mergedHeaders,
      ...(bodyBuffer ? { "content-length": String(bodyBuffer.byteLength) } : {}),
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
        method,
        headers: reqHeaders,
        lookup: customLookup,
        signal: options.signal,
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
    if (bodyBuffer) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}

async function postHttpMcpJsonRpc(
  rawUrl: string | null | undefined,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  signal: AbortSignal,
  sessionId?: string,
): Promise<Response> {
  return safeHttpMcpRequest(rawUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
      ...headers,
    },
    body: JSON.stringify(payload),
    signal,
  });
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return await res.text();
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
    return text;
  } finally {
    reader.releaseLock();
  }
}

function matchJsonRpcMessage(
  candidate: unknown,
  expectedId: number | string | undefined,
): JsonRpcResponse | null {
  if (!candidate || typeof candidate !== "object") return null;
  if (Array.isArray(candidate)) {
    for (const item of candidate) {
      const hit = matchJsonRpcMessage(item, expectedId);
      if (hit) return hit;
    }
    return null;
  }
  const msg = candidate as JsonRpcResponse;
  if (expectedId !== undefined) {
    if (msg.id === expectedId && ("result" in msg || "error" in msg)) {
      return msg;
    }
    return null;
  }
  if ("result" in msg || "error" in msg) {
    return msg;
  }
  return null;
}

function parseSseEventBlock(block: string): string | null {
  const dataLines: string[] = [];
  for (const rawLine of block.split("\n")) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("data:")) {
      const payload = rawLine.slice(5);
      dataLines.push(payload.startsWith(" ") ? payload.slice(1) : payload);
    }
  }
  if (dataLines.length === 0) return null;
  const joined = dataLines.join("\n").trim();
  if (!joined || joined === "[DONE]") return null;
  return joined;
}

async function readHttpMcpSse(
  res: Response,
  expectedId: number | string | undefined,
  maxBytes: number,
): Promise<JsonRpcResponse> {
  if (!res.body) {
    throw new Error("HTTP MCP SSE response has no body.");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let buffer = "";
  let lastRpcMessage: JsonRpcResponse | null = null;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        received += value.byteLength;
        if (received > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`HTTP MCP SSE stream exceeded ${maxBytes} bytes limit.`);
        }
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      }
      if (done) {
        buffer += decoder.decode().replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      }

      let sepIdx = buffer.indexOf("\n\n");
      while (sepIdx !== -1) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        const dataText = parseSseEventBlock(block);
        if (dataText) {
          try {
            const parsed: unknown = JSON.parse(dataText);
            const matched = matchJsonRpcMessage(parsed, expectedId);
            if (matched) {
              await reader.cancel().catch(() => {});
              return matched;
            }
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              const maybeMsg = parsed as JsonRpcResponse;
              if ("result" in maybeMsg || "error" in maybeMsg) {
                lastRpcMessage = maybeMsg;
              }
            }
          } catch {
            // Ignore non-JSON SSE event payload
          }
        }
        sepIdx = buffer.indexOf("\n\n");
      }

      if (done) {
        if (buffer.trim()) {
          const dataText = parseSseEventBlock(buffer);
          if (dataText) {
            try {
              const parsed: unknown = JSON.parse(dataText);
              const matched = matchJsonRpcMessage(parsed, expectedId);
              if (matched) return matched;
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                const maybeMsg = parsed as JsonRpcResponse;
                if ("result" in maybeMsg || "error" in maybeMsg) {
                  lastRpcMessage = maybeMsg;
                }
              }
            } catch {
              // Ignore trailing non-JSON SSE text
            }
          }
        }
        break;
      }
    }
    if (lastRpcMessage) {
      return lastRpcMessage;
    }
    throw new Error("HTTP MCP SSE stream ended without a JSON-RPC response.");
  } finally {
    reader.releaseLock();
  }
}

async function readHttpMcpResponse(
  res: Response,
  expectedId: number | string | undefined,
  maxBytes: number,
): Promise<JsonRpcResponse> {
  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/event-stream")) {
    return readHttpMcpSse(res, expectedId, maxBytes);
  }
  const text = await readBoundedText(res, maxBytes);
  if (!text.trim()) {
    throw new Error(`HTTP MCP returned empty response (${res.status})`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    const snippet = text.trim().replace(/\s+/g, " ").slice(0, 180);
    throw new Error(`HTTP MCP invalid JSON (${res.status}): ${snippet}`);
  }
  const matched = matchJsonRpcMessage(parsed, expectedId);
  if (matched) return matched;
  return (Array.isArray(parsed) ? parsed[0] : parsed) as JsonRpcResponse;
}

async function readHttpErrorDetail(res: Response): Promise<string> {
  try {
    const text = await readBoundedText(res, 4096);
    const trimmed = text.trim();
    if (!trimmed) return "";
    try {
      const parsed = JSON.parse(trimmed) as { error?: { message?: string } | string; message?: string };
      if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
      if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
      if (parsed.error && typeof parsed.error === "object" && typeof parsed.error.message === "string") {
        return parsed.error.message.trim();
      }
    } catch {
      // Plain text error body
    }
    return trimmed.replace(/\s+/g, " ").slice(0, 220);
  } catch {
    await res.body?.cancel().catch(() => {});
    return "";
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
    cwd: string | undefined,
    private readonly onEvict: () => void,
    private readonly onServerRequest?: (
      method: string,
      params: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>,
  ) {
    this.configHash = configHash;
    this.child = spawn(resolved, allArgs, {
      ...(cwd && existsSync(cwd) ? { cwd } : {}),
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
              capabilities: { sampling: {}, elicitation: {} },
              clientInfo: { name: "SapBot", version: "0.9.1" },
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
      // Server-initiated JSON-RPC request (e.g. sampling/createMessage, elicitation/create)
      if (msg.method && msg.id !== undefined) {
        const reqId = msg.id;
        const method = msg.method;
        const params = msg.params && typeof msg.params === "object" ? msg.params : {};
        if (!this.onServerRequest) {
          safeWriteJsonLine(this.child, {
            jsonrpc: "2.0",
            id: reqId,
            error: { code: -32601, message: `Server request method "${method}" not handled.` },
          });
          return;
        }
        void this.onServerRequest(method, params)
          .then((result) => {
            safeWriteJsonLine(this.child, { jsonrpc: "2.0", id: reqId, result });
          })
          .catch((err) => {
            safeWriteJsonLine(this.child, {
              jsonrpc: "2.0",
              id: reqId,
              error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
            });
          });
        return;
      }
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

export interface McpOAuthTokenResolver {
  getAccessToken(serverId: string, options?: { forceRefresh?: boolean }): Promise<string | null>;
}

export interface McpConnectorEnvResolver {
  resolveServerAuthOverrides(server: McpServer): Promise<{
    headers?: Record<string, string>;
    env?: Record<string, string>;
  } | null>;
}

export interface McpManagerOptions {
  defaultCwd?: string;
  oauthTokenResolver?: McpOAuthTokenResolver;
  connectorEnvResolver?: McpConnectorEnvResolver;
}

interface CachedHttpMcpSession {
  configHash: string;
  sessionId?: string;
  initialized: boolean;
}

export class McpManager {
  private readonly defaultCwd?: string;
  private oauthTokenResolver?: McpOAuthTokenResolver;
  private connectorEnvResolver?: McpConnectorEnvResolver;
  private readonly stdioPool = new Map<string, PooledStdioConnection>();
  private readonly httpSessions = new Map<string, CachedHttpMcpSession>();

  constructor(options?: McpManagerOptions) {
    this.defaultCwd = options?.defaultCwd?.trim() || undefined;
    this.oauthTokenResolver = options?.oauthTokenResolver;
    this.connectorEnvResolver = options?.connectorEnvResolver;
  }

  setOAuthTokenResolver(resolver: McpOAuthTokenResolver | undefined): void {
    this.oauthTokenResolver = resolver;
  }

  private serverRequestHandler: McpServerRequestHandler | null = null;

  setConnectorEnvResolver(resolver: McpConnectorEnvResolver | undefined): void {
    this.connectorEnvResolver = resolver;
  }

  setServerRequestHandler(handler: McpServerRequestHandler | null): void {
    this.serverRequestHandler = handler;
  }

  private async resolveHttpHeaders(
    server: McpServer,
    forceRefreshOAuth = false,
  ): Promise<Record<string, string>> {
    const headers: Record<string, string> = { ...server.headers };
    const hasExplicitAuth = Object.entries(headers).some(
      ([k, v]) => k.toLowerCase() === "authorization" && v.trim().length > 0,
    );
    if (!hasExplicitAuth) {
      if (this.oauthTokenResolver) {
        const oauthToken = await this.oauthTokenResolver
          .getAccessToken(server.id, { forceRefresh: forceRefreshOAuth })
          .catch(() => null);
        if (oauthToken) {
          headers.Authorization = `Bearer ${oauthToken}`;
          return headers;
        }
      }
      if (this.connectorEnvResolver) {
        const overrides = await this.connectorEnvResolver
          .resolveServerAuthOverrides(server)
          .catch(() => null);
        if (overrides?.headers) {
          for (const [key, val] of Object.entries(overrides.headers)) {
            if (val.trim().length > 0) {
              const existingKey = Object.keys(headers).find((k) => k.toLowerCase() === key.toLowerCase());
              if (!existingKey || !headers[existingKey]?.trim()) {
                headers[key] = val;
              }
            }
          }
        }
      }
    }
    return headers;
  }

  evictServer(serverId: string): void {
    const conn = this.stdioPool.get(serverId);
    if (conn) {
      conn.close();
      this.stdioPool.delete(serverId);
    }
    this.httpSessions.delete(serverId);
  }

  dispose(): void {
    for (const conn of Array.from(this.stdioPool.values())) {
      conn.close();
    }
    this.stdioPool.clear();
    this.httpSessions.clear();
  }

  async probeServer(server: McpServer): Promise<{
    status: "connected" | "error";
    tools: McpToolDescriptor[];
    error: string | null;
  }> {
    try {
      if (server.transport === "http" || (server.transport as string) === "sse") {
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

    if (server.transport === "http" || (server.transport as string) === "sse") {
      return this.callHttpTool(server, toolName, parsedArgs, signal);
    }
    return this.callStdioTool(server, toolName, parsedArgs, signal);
  }

  /** Lists MCP resources (`resources/list`) across HTTP or Stdio servers. */
  async listResources(server: McpServer, signal?: AbortSignal): Promise<McpResourceDescriptor[]> {
    const result = await this.invokeMcpMethod(server, "resources/list", {}, signal);
    const raw = Array.isArray(result?.resources) ? result.resources : [];
    return raw
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        uri: String(item.uri ?? ""),
        name: String(item.name ?? item.uri ?? "resource"),
        ...(typeof item.description === "string" ? { description: item.description } : {}),
        ...(typeof item.mimeType === "string" ? { mimeType: item.mimeType } : {}),
      }))
      .filter((r) => r.uri.length > 0);
  }

  /** Reads an MCP resource (`resources/read`) by URI across HTTP or Stdio servers. */
  async readResource(server: McpServer, uri: string, signal?: AbortSignal): Promise<McpResourceReadResult[]> {
    const result = await this.invokeMcpMethod(server, "resources/read", { uri }, signal);
    const raw = Array.isArray(result?.contents) ? result.contents : [];
    return raw
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        uri: String(item.uri ?? uri),
        ...(typeof item.mimeType === "string" ? { mimeType: item.mimeType } : {}),
        ...(typeof item.text === "string" ? { text: item.text } : {}),
        ...(typeof item.blob === "string" ? { blobBase64: item.blob } : {}),
      }));
  }

  /** Lists MCP prompt templates (`prompts/list`) across HTTP or Stdio servers. */
  async listPrompts(server: McpServer, signal?: AbortSignal): Promise<McpPromptDescriptor[]> {
    const result = await this.invokeMcpMethod(server, "prompts/list", {}, signal);
    const raw = Array.isArray(result?.prompts) ? result.prompts : [];
    return raw
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        name: String(item.name ?? ""),
        ...(typeof item.description === "string" ? { description: item.description } : {}),
        arguments: Array.isArray(item.arguments)
          ? item.arguments
              .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
              .map((a) => ({
                name: String(a.name ?? ""),
                ...(typeof a.description === "string" ? { description: a.description } : {}),
                ...(typeof a.required === "boolean" ? { required: a.required } : {}),
              }))
              .filter((a) => a.name.length > 0)
          : [],
      }))
      .filter((p) => p.name.length > 0);
  }

  /** Resolves an MCP prompt (`prompts/get`) with optional template arguments. */
  async getPrompt(
    server: McpServer,
    name: string,
    args?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<McpPromptGetResult> {
    const result = await this.invokeMcpMethod(
      server,
      "prompts/get",
      { name, ...(args ? { arguments: args } : {}) },
      signal,
    );
    const rawMsgs = Array.isArray(result?.messages) ? result.messages : [];
    const messages = rawMsgs
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
      .map((m) => {
        const role = String(m.role ?? "user");
        const contentObj = m.content as Record<string, unknown> | string | undefined;
        const content =
          typeof contentObj === "string"
            ? contentObj
            : contentObj && typeof contentObj === "object" && typeof contentObj.text === "string"
              ? contentObj.text
              : JSON.stringify(contentObj ?? "");
        return { role, content };
      });
    return {
      ...(typeof result?.description === "string" ? { description: result.description } : {}),
      messages,
    };
  }

  private async invokeMcpMethod(
    server: McpServer,
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown> | undefined> {
    if (server.transport === "http" || (server.transport as string) === "sse") {
      const data = await this.runHttpRpc(
        server,
        { jsonrpc: "2.0", id: 10, method, params },
        combineSignals(signal, 20_000),
      );
      if (data.error) {
        throw new Error(data.error.message ?? `MCP ${method} error`);
      }
      return data.result;
    }
    return this.runStdioSession(server, { jsonrpc: "2.0", id: 10, method, params }, signal);
  }

  private async ensureHttpSession(
    server: McpServer,
    signal: AbortSignal,
    forceReinit = false,
    resolvedHeadersOverride?: Record<string, string>,
  ): Promise<{ session: CachedHttpMcpSession; headers: Record<string, string> }> {
    const resolvedHeaders = resolvedHeadersOverride ?? (await this.resolveHttpHeaders(server, false));
    const configHash = createHash("sha256")
      .update(JSON.stringify({ url: server.url, headers: resolvedHeaders }))
      .digest("hex");
    if (!forceReinit) {
      const existing = this.httpSessions.get(server.id);
      if (existing && existing.configHash === configHash && existing.initialized) {
        return { session: existing, headers: resolvedHeaders };
      }
    }

    const initRes = await postHttpMcpJsonRpc(
      server.url,
      resolvedHeaders,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: { sampling: {}, elicitation: {} },
          clientInfo: { name: "SapBot", version: "0.9.1" },
        },
      },
      signal,
    );

    if (initRes.status === 401 || initRes.status === 403) {
      const detail = await readHttpErrorDetail(initRes);
      if (initRes.status === 401 && !forceReinit && this.oauthTokenResolver) {
        const refreshedHeaders = await this.resolveHttpHeaders(server, true);
        if (
          refreshedHeaders.Authorization &&
          refreshedHeaders.Authorization !== resolvedHeaders.Authorization
        ) {
          return this.ensureHttpSession(server, signal, true, refreshedHeaders);
        }
      }
      throw new Error(
        `HTTP MCP status ${initRes.status}${detail ? `: ${detail}` : ""}${
          initRes.status === 401
            ? " (Authentication required — sign in via Browser OAuth or configure token)"
            : ""
        }`,
      );
    }

    if (initRes.status === 404 || initRes.status === 405) {
      await initRes.body?.cancel().catch(() => {});
      const legacySession: CachedHttpMcpSession = { configHash, initialized: true };
      this.httpSessions.set(server.id, legacySession);
      return { session: legacySession, headers: resolvedHeaders };
    }

    if (!initRes.ok) {
      const detail = await readHttpErrorDetail(initRes);
      throw new Error(`HTTP MCP status ${initRes.status}${detail ? `: ${detail}` : ""}`);
    }

    const sessionId = initRes.headers.get("mcp-session-id")?.trim() || undefined;
    const initRpc = await readHttpMcpResponse(initRes, 1, MAX_MCP_PAYLOAD_BYTES);
    if (initRpc.error) {
      if (initRpc.error.code === -32601) {
        // Legacy stateless HTTP MCP server that does not implement initialize
        const legacySession: CachedHttpMcpSession = { configHash, initialized: true };
        this.httpSessions.set(server.id, legacySession);
        return { session: legacySession, headers: resolvedHeaders };
      }
      throw new Error(initRpc.error.message ?? "MCP initialize error");
    }

    const notifyRes = await postHttpMcpJsonRpc(
      server.url,
      resolvedHeaders,
      {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      },
      signal,
      sessionId,
    ).catch(() => null);
    await notifyRes?.body?.cancel().catch(() => {});

    const session: CachedHttpMcpSession = { configHash, sessionId, initialized: true };
    this.httpSessions.set(server.id, session);
    return { session, headers: resolvedHeaders };
  }

  private async runHttpRpc(
    server: McpServer,
    payload: { jsonrpc: "2.0"; id: number; method: string; params: Record<string, unknown> },
    signal: AbortSignal,
  ): Promise<JsonRpcResponse> {
    let { session, headers } = await this.ensureHttpSession(server, signal, false);
    let res = await postHttpMcpJsonRpc(server.url, headers, payload, signal, session.sessionId);

    if (res.status === 401 && this.oauthTokenResolver) {
      const refreshedHeaders = await this.resolveHttpHeaders(server, true);
      if (refreshedHeaders.Authorization && refreshedHeaders.Authorization !== headers.Authorization) {
        await res.body?.cancel().catch(() => {});
        const reinit = await this.ensureHttpSession(server, signal, true, refreshedHeaders);
        session = reinit.session;
        headers = reinit.headers;
        res = await postHttpMcpJsonRpc(server.url, headers, payload, signal, session.sessionId);
      }
    }

    // Retry once with a fresh initialize handshake if the remote server expired Mcp-Session-Id.
    if ((res.status === 404 || res.status === 410 || res.status === 400) && session.sessionId) {
      await res.body?.cancel().catch(() => {});
      const reinit = await this.ensureHttpSession(server, signal, true, headers);
      session = reinit.session;
      headers = reinit.headers;
      res = await postHttpMcpJsonRpc(server.url, headers, payload, signal, session.sessionId);
    }

    if (!res.ok) {
      const detail = await readHttpErrorDetail(res);
      throw new Error(
        `HTTP MCP status ${res.status}${detail ? `: ${detail}` : ""}${
          res.status === 401
            ? " (Authentication required — sign in via Browser OAuth or configure token)"
            : ""
        }`,
      );
    }
    return readHttpMcpResponse(res, payload.id, MAX_MCP_PAYLOAD_BYTES);
  }

  private async listHttpTools(server: McpServer): Promise<McpToolDescriptor[]> {
    const data = await this.runHttpRpc(
      server,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      },
      AbortSignal.timeout(15_000),
    );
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
    const data = await this.runHttpRpc(
      server,
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: toolName, arguments: args },
      },
      combineSignals(signal, 30_000),
    );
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
    const rawEnv: Record<string, string> = { ...server.env };
    if (this.connectorEnvResolver) {
      const overrides = await this.connectorEnvResolver.resolveServerAuthOverrides(server).catch(() => null);
      if (overrides?.env) {
        for (const [key, val] of Object.entries(overrides.env)) {
          if (val.trim().length > 0 && !rawEnv[key]?.trim()) {
            rawEnv[key] = val;
          }
        }
      }
    }
    const filteredEnv = Object.fromEntries(
      Object.entries(rawEnv).filter(([key]) => !isBlockedVaultEnvKey(key)),
    );
    const safeServerEnv = stripInternalProcessEnv(filteredEnv);
    const effectiveCwd = this.defaultCwd && existsSync(this.defaultCwd) ? this.defaultCwd : undefined;
    const configHash = createHash("sha256")
      .update(JSON.stringify({ resolved, allArgs, env: safeServerEnv, cwd: effectiveCwd ?? null }))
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
        effectiveCwd,
        () => {
          if (this.stdioPool.get(server.id) === created) {
            this.stdioPool.delete(server.id);
          }
        },
        this.serverRequestHandler
          ? (method, params) => {
              const handler = this.serverRequestHandler;
              if (!handler) {
                return Promise.reject(new Error(`Server request "${method}" not handled.`));
              }
              return handler(server.id, method, params);
            }
          : undefined,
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

export interface McpServerLifecycleSummary {
  id: string;
  name: string;
  transport: McpServer["transport"];
  target: string;
  enabled: boolean;
  status: McpServer["status"];
  toolCount: number;
  tools: Array<{ name: string; description: string }>;
  lastError: string | null;
  updatedAt: string;
}

/**
 * Produces a concise status + `toolCount` lifecycle summary for an MCP server.
 */
export function summarizeMcpServerLifecycle(server: McpServer): McpServerLifecycleSummary {
  const target =
    server.transport === "stdio"
      ? [server.command ?? "", ...(server.args ?? [])].filter(Boolean).join(" ").trim()
      : (server.url ?? "").trim();
  return {
    id: server.id,
    name: server.name,
    transport: server.transport,
    target,
    enabled: server.enabled,
    status: server.status,
    toolCount: server.tools.length,
    tools: server.tools.map((tool) => ({ name: tool.name, description: tool.description })),
    lastError: server.lastError,
    updatedAt: server.updatedAt,
  };
}

/**
 * Validates a proposed MCP server definition against SSRF URL policies, environment key
 * restrictions, and Shell AST guardrails before saving or requesting Owner consent.
 */
export function validateProposedMcpConfig(input: {
  name: string;
  transport: "stdio" | "http" | "sse";
  command?: string | null;
  args?: readonly string[];
  env?: Record<string, string>;
  url?: string | null;
}): {
  target: string;
  envKeysRequested: string[];
} {
  if (!input.name.trim()) {
    throw new Error("MCP server name is required.");
  }

  const envKeys = Object.keys(input.env ?? {});
  for (const key of envKeys) {
    if (isBlockedVaultEnvKey(key)) {
      throw new Error(`Disallowed environment variable key "${key}" in MCP server proposal.`);
    }
  }

  if (input.transport === "http" || input.transport === "sse") {
    const normalizedUrl = validateHttpMcpUrl(input.url);
    return { target: normalizedUrl, envKeysRequested: envKeys };
  }

  const command = input.command?.trim() ?? "";
  if (!command) {
    throw new Error("STDIO MCP server requires a command.");
  }
  if (/[;|&$`><\n\r]/.test(command)) {
    throw new Error(`Unsafe characters in MCP stdio command binary "${command}".`);
  }
  const quoteForAst = (arg: string): string =>
    /[\s"'\\$`|&;<>()!]/.test(arg) ? `'${arg.replace(/'/g, "'\\''")}'` : arg;
  const joinedForAst = [command, ...(input.args ?? []).map(quoteForAst)].join(" ").trim();
  const inspected = inspectShellCommand(joinedForAst);
  if (inspected.verdict !== "safe") {
    throw new Error(
      `Blocked MCP stdio command by Shell AST Guard (${inspected.verdict}): ${inspected.reasons.join("; ")}`,
    );
  }
  const target = [command, ...(input.args ?? [])].join(" ").trim();
  return { target, envKeysRequested: envKeys };
}

/**
 * Resolves and validates DNS records for proposed HTTP/SSE MCP targets to block SSRF DNS rebinding.
 */
export async function validateProposedMcpNetworkTarget(rawUrl: string): Promise<string> {
  const endpoint = validateHttpMcpUrl(rawUrl);
  await resolveSafeMcpRecords(new URL(endpoint));
  return endpoint;
}
