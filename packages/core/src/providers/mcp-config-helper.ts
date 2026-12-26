import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAutonomousPermissionMode, type ReasoningEffort } from "@sapbot/contracts";
import type { OpenAiToolSpec } from "../tools/builtin-tools.js";
import { matchesToolPattern } from "../tools/tool-security.js";
import type { TurnInput } from "./driver.js";

const CLI_SHELL_ALIASES = [
  "run_command",
  "bash",
  "shell",
  "shell_tool",
  "unified_exec",
  "execute",
  "exec",
  "terminal",
];
const CLI_WEB_ALIASES = [
  "web_search",
  "web_fetch",
  "webfetch",
  "websearch",
  "fetch_url",
  "fetch",
  "browser",
  "browser_navigate",
];
const CLI_WRITE_ALIASES = [
  "write_file",
  "edit_file",
  "delete_file",
  "write",
  "edit",
  "multiedit",
  "notebookedit",
];
const CLI_READ_ALIASES = [
  "read_file",
  "view_file",
  "grep_search",
  "list_files",
  "read",
  "grep",
  "glob",
  "ls",
  "list",
];

/**
 * Clamps requested reasoning effort when fastMode or ultrafast is enabled so
 * non-Anthropic API and CLI drivers honor speed toggles at the transport layer.
 */
export function resolveEffectiveReasoningEffort(
  agent: Pick<TurnInput["agent"], "reasoningEffort" | "fastMode" | "ultrafast">,
): ReasoningEffort | undefined {
  if (agent.ultrafast) return "minimal";
  if (agent.fastMode) {
    return agent.reasoningEffort === "minimal" ? "minimal" : "low";
  }
  return agent.reasoningEffort;
}

export interface ExternalCliToolPolicy {
  allowShell: boolean;
  allowWeb: boolean;
  allowWrite: boolean;
  allowRead: boolean;
  hasExplicitToolList: boolean;
}

function isCapabilityAllowed(aliases: string[], allowlist: string[], denylist: string[]): boolean {
  if (denylist.some((pattern) => aliases.some((alias) => matchesToolPattern(alias, pattern)))) {
    return false;
  }
  if (
    allowlist.length > 0 &&
    !allowlist.some((pattern) => aliases.some((alias) => matchesToolPattern(alias, pattern)))
  ) {
    return false;
  }
  return true;
}

/**
 * Resolves coarse capability permissions for external CLI harnesses from both
 * `permissionMode` and per-agent `runtimePolicy` (`toolAllowlist` / `toolDenylist`).
 */
export function resolveExternalCliToolPolicy(
  agent: Pick<TurnInput["agent"], "permissionMode" | "runtimePolicy">,
  disableTools = false,
): ExternalCliToolPolicy {
  if (disableTools) {
    return {
      allowShell: false,
      allowWeb: false,
      allowWrite: false,
      allowRead: false,
      hasExplicitToolList: true,
    };
  }
  const allowlist = agent.runtimePolicy?.toolAllowlist ?? [];
  const denylist = agent.runtimePolicy?.toolDenylist ?? [];
  const hasExplicitToolList = allowlist.length > 0 || denylist.length > 0;
  const autonomous = isAutonomousPermissionMode(agent.permissionMode);

  return {
    allowShell: autonomous && isCapabilityAllowed(CLI_SHELL_ALIASES, allowlist, denylist),
    allowWeb: autonomous && isCapabilityAllowed(CLI_WEB_ALIASES, allowlist, denylist),
    allowWrite: agent.permissionMode !== "ask" && isCapabilityAllowed(CLI_WRITE_ALIASES, allowlist, denylist),
    allowRead: isCapabilityAllowed(CLI_READ_ALIASES, allowlist, denylist),
    hasExplicitToolList,
  };
}

/**
 * Checks whether an explicit external tool name is allowed by `runtimePolicy` allow/deny patterns.
 */
export function isExternalCliToolNameAllowed(
  toolNames: string[],
  policy?: TurnInput["agent"]["runtimePolicy"],
): boolean {
  if (!policy || toolNames.length === 0) return true;
  if (policy.toolDenylist.some((pattern) => toolNames.some((name) => matchesToolPattern(name, pattern)))) {
    return false;
  }
  if (
    policy.toolAllowlist.length > 0 &&
    !policy.toolAllowlist.some((pattern) => toolNames.some((name) => matchesToolPattern(name, pattern)))
  ) {
    return false;
  }
  return true;
}

export interface UnifiedMcpServerConfig {
  name: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

function hasGranularToolPolicy(policy?: TurnInput["agent"]["runtimePolicy"]): boolean {
  if (!policy) return false;
  return (
    policy.allowedHosts.length > 0 ||
    policy.toolAllowlist.length > 0 ||
    policy.toolDenylist.length > 0 ||
    policy.allowedActionCategories.length > 0 ||
    policy.approvalRequiredActionCategories.length > 0 ||
    policy.approvalRequiredTools.length > 0
  );
}

/**
 * Assemble MCP server configs for CLI/ACP providers while keeping ToolEngine governance intact:
 * - Connected servers with tool schemas already exposed via `mcpBridge` ("sapbot") are not duplicated directly.
 * - Unproxied direct MCP fallback is only allowed in unrestricted `full-access` (non-OAuth) turns so
 *   `ask` / `workspace-only` and `runtimePolicy` rules cannot be bypassed via direct connections.
 */
export function buildMcpServerEntries(input: TurnInput): UnifiedMcpServerConfig[] {
  if (input.disableTools) {
    return [];
  }
  const entries: UnifiedMcpServerConfig[] = [];
  const usedNames = new Set<string>();

  if (input.mcpBridge) {
    usedNames.add("sapbot");
    entries.push({
      name: "sapbot",
      transport: "stdio",
      command: input.mcpBridge.stdioCommand,
      args: input.mcpBridge.stdioArgs,
      env: input.mcpBridge.stdioEnv,
    });
  }

  const canForwardDirectFallback =
    isAutonomousPermissionMode(input.agent.permissionMode) &&
    !hasGranularToolPolicy(input.agent.runtimePolicy);

  for (const srv of input.additionalMcpServers ?? []) {
    if (!srv.enabled) continue;
    // Servers with discovered tools are already governed and proxied through `sapbot` (`mcpBridge`).
    if (input.mcpBridge && srv.tools.length > 0) continue;
    // Direct unproxied MCP connections bypass ToolEngine policies and OAuth token refresh.
    if (!canForwardDirectFallback || srv.authMode === "oauth") continue;
    const baseName = srv.name.toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || srv.id;
    let safeName = baseName;
    if (usedNames.has(safeName)) {
      const idSuffix =
        srv.id
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, "")
          .slice(0, 6) || String(entries.length + 1);
      safeName = `${baseName}_${idSuffix}`;
      let counter = 2;
      while (usedNames.has(safeName)) {
        safeName = `${baseName}_${counter++}`;
      }
    }
    usedNames.add(safeName);
    if ((srv.transport === "http" || (srv.transport as string) === "sse") && srv.url) {
      entries.push({
        name: safeName,
        transport: "http",
        url: srv.url,
        headers: srv.headers,
      });
    } else if (srv.transport === "stdio" && srv.command) {
      entries.push({
        name: safeName,
        transport: "stdio",
        command: srv.command,
        args: srv.args,
        env: srv.env,
      });
    }
  }

  return entries;
}

export function writeClaudeMcpConfigFile(entries: UnifiedMcpServerConfig[]): {
  configPath: string | null;
  cleanup: () => void;
} {
  if (entries.length === 0) {
    return { configPath: null, cleanup: () => {} };
  }
  const mcpServers: Record<string, unknown> = {};
  for (const entry of entries) {
    if (entry.transport === "stdio" && entry.command) {
      mcpServers[entry.name] = {
        command: entry.command,
        args: entry.args ?? [],
        env: entry.env ?? {},
      };
    } else if (entry.transport === "http" && entry.url) {
      mcpServers[entry.name] = {
        type: "http",
        url: entry.url,
        headers: entry.headers ?? {},
      };
    }
  }
  const tempDir = mkdtempSync(join(tmpdir(), "sapbot-claude-mcp-"));
  const configPath = join(tempDir, "mcp.json");
  writeFileSync(configPath, JSON.stringify({ mcpServers }, null, 2), { encoding: "utf8", mode: 0o600 });
  return {
    configPath,
    cleanup: () => {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failure
      }
    },
  };
}

export function buildCodexMcpConfig(entries: UnifiedMcpServerConfig[]): {
  args: string[];
  extraEnv: Record<string, string>;
} {
  const args: string[] = [];
  const extraEnv: Record<string, string> = {};
  for (const entry of entries) {
    const key = entry.name.replace(/[^a-zA-Z0-9_]/g, "_");
    if (entry.transport === "stdio" && entry.command) {
      args.push("-c", `mcp_servers.${key}.command=${JSON.stringify(entry.command)}`);
      args.push("-c", `mcp_servers.${key}.args=${JSON.stringify(entry.args ?? [])}`);
      if (entry.env && Object.keys(entry.env).length > 0) {
        const varNames = Object.keys(entry.env);
        for (const [k, v] of Object.entries(entry.env)) {
          extraEnv[k] = v;
        }
        args.push("-c", `mcp_servers.${key}.env_vars=${JSON.stringify(varNames)}`);
      }
    } else if (entry.transport === "http" && entry.url) {
      args.push("-c", `mcp_servers.${key}.url=${JSON.stringify(entry.url)}`);
      if (entry.headers && Object.keys(entry.headers).length > 0) {
        const envHeaders: Record<string, string> = {};
        for (const [headerName, headerValue] of Object.entries(entry.headers)) {
          const envKey = `SAPBOT_MCP_HDR_${key}_${headerName}`.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
          extraEnv[envKey] = headerValue;
          envHeaders[headerName] = envKey;
        }
        args.push("-c", `mcp_servers.${key}.env_http_headers=${JSON.stringify(envHeaders)}`);
      }
    }
  }
  return { args, extraEnv };
}

export function buildCodexMcpArgs(entries: UnifiedMcpServerConfig[]): string[] {
  return buildCodexMcpConfig(entries).args;
}

export function buildOpenCodeMcpConfigEnv(
  entries: UnifiedMcpServerConfig[],
  existingJson?: string,
): string | undefined {
  if (entries.length === 0) return existingJson;
  let parsed: Record<string, unknown> = {};
  if (existingJson) {
    try {
      const candidate = JSON.parse(existingJson) as Record<string, unknown>;
      if (candidate && typeof candidate === "object") parsed = candidate;
    } catch {
      parsed = {};
    }
  }
  const mcp: Record<string, unknown> =
    parsed.mcp && typeof parsed.mcp === "object" ? { ...(parsed.mcp as Record<string, unknown>) } : {};

  for (const entry of entries) {
    if (entry.transport === "stdio" && entry.command) {
      mcp[entry.name] = {
        type: "local",
        command: [entry.command, ...(entry.args ?? [])],
        environment: entry.env ?? {},
        enabled: true,
      };
    } else if (entry.transport === "http" && entry.url) {
      mcp[entry.name] = {
        type: "remote",
        url: entry.url,
        headers: entry.headers ?? {},
        enabled: true,
      };
    }
  }
  return JSON.stringify({ ...parsed, mcp });
}

export function writeOpenCodeMcpConfigFile(config: Record<string, unknown>): {
  configPath: string | null;
  cleanup: () => void;
} {
  if (Object.keys(config).length === 0) {
    return { configPath: null, cleanup: () => {} };
  }
  const tempDir = mkdtempSync(join(tmpdir(), "sapbot-opencode-cfg-"));
  const configPath = join(tempDir, "opencode.json");
  writeFileSync(configPath, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600 });
  return {
    configPath,
    cleanup: () => {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failure
      }
    },
  };
}

export function buildAcpMcpServers(entries: UnifiedMcpServerConfig[]): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = [];
  for (const entry of entries) {
    if (entry.transport === "stdio" && entry.command) {
      result.push({
        name: entry.name,
        command: entry.command,
        args: entry.args ?? [],
        env: Object.entries(entry.env ?? {}).map(([name, value]) => ({ name, value })),
      });
    } else if (entry.transport === "http" && entry.url) {
      result.push({
        name: entry.name,
        type: "http",
        url: entry.url,
        headers: Object.entries(entry.headers ?? {}).map(([name, value]) => ({ name, value })),
      });
    }
  }
  return result;
}

/**
 * Writes an isolated `mcp.json` and a self-contained Pi `--extension` ES module that bridges
 * SapBot builtin/governed MCP tools (`mcpBridge`) and allowed direct MCP servers into Pi CLI.
 */
export function writePiMcpExtensionFile(
  entries: UnifiedMcpServerConfig[],
  toolSpecs?: OpenAiToolSpec[],
): {
  extensionPath: string | null;
  mcpJsonPath: string | null;
  cleanup: () => void;
} {
  if (entries.length === 0) {
    return { extensionPath: null, mcpJsonPath: null, cleanup: () => {} };
  }

  const mcpServers: Record<string, unknown> = {};
  for (const entry of entries) {
    if (entry.transport === "stdio" && entry.command) {
      mcpServers[entry.name] = {
        command: entry.command,
        args: entry.args ?? [],
        env: entry.env ?? {},
      };
    } else if (entry.transport === "http" && entry.url) {
      mcpServers[entry.name] = {
        url: entry.url,
        headers: entry.headers ?? {},
      };
    }
  }

  const normalizedSpecs = (toolSpecs ?? [])
    .filter((spec) => spec.type === "function" && spec.function?.name)
    .map((spec) => ({
      name: spec.function.name,
      description: spec.function.description || spec.function.name,
      parameters:
        spec.function.parameters && typeof spec.function.parameters === "object"
          ? spec.function.parameters
          : { type: "object", properties: {} },
    }));

  const tempDir = mkdtempSync(join(tmpdir(), "sapbot-pi-mcp-"));
  const mcpJsonPath = join(tempDir, "mcp.json");
  const extensionPath = join(tempDir, "sapbot-mcp-extension.mjs");

  writeFileSync(mcpJsonPath, JSON.stringify({ mcpServers }, null, 2), { encoding: "utf8", mode: 0o600 });

  const extensionSource = `import { spawn } from "node:child_process";

const ENTRIES = ${JSON.stringify(entries)};
const GOVERNED_TOOLS = ${JSON.stringify(normalizedSpecs)};

const stdioClients = new Map();

function getStdioClient(entry) {
  let state = stdioClients.get(entry.name);
  if (state) return state;

  const buildSafeSubprocessEnv = (overrides) => {
    const safe = {};
    const allowExact = new Set([
      "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "COLORTERM", "TMPDIR", "TEMP", "TMP",
      "LANG", "TZ", "NODE_ENV", "NO_COLOR", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
      "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
      "NPM_CONFIG_CACHE", "UV_CACHE_DIR",
    ]);
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      if (allowExact.has(k) || k.startsWith("LC_") || k.startsWith("XDG_")) {
        safe[k] = v;
      }
    }
    return { ...safe, ...(overrides || {}) };
  };
  let nextId = 1;
  let buffer = "";
  const pending = new Map();
  const child = spawn(entry.command, entry.args || [], {
    env: buildSafeSubprocessEnv(entry.env),
    stdio: ["pipe", "pipe", "pipe"],
  });

  const rejectAll = (msg) => {
    for (const [, p] of pending) p.reject(new Error(msg));
    pending.clear();
  };

  child.on("error", (err) => rejectAll(err.message));
  child.on("close", (code) => {
    stdioClients.delete(entry.name);
    rejectAll("MCP stdio exited (" + String(code ?? "unknown") + ")");
  });
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk) => {
    buffer += chunk;
    let idx = buffer.indexOf("\\n");
    while (idx !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      idx = buffer.indexOf("\\n");
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg && msg.id !== undefined && pending.has(msg.id)) {
          const item = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) item.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else item.resolve(msg.result);
        }
      } catch {
        // Ignore non-JSON lines on stdout
      }
    }
  });

  const sendRpc = (method, params, timeoutMs = 60000) => {
    if (!child.stdin || !child.stdin.writable || child.stdin.destroyed) {
      return Promise.reject(new Error("MCP stdin is closed"));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("MCP timeout calling " + method));
      }, timeoutMs);
      pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n");
    });
  };

  const ready = (async () => {
    await sendRpc("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "sapbot-pi-bridge", version: "1.0.0" },
    });
    if (child.stdin && child.stdin.writable) {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }) + "\\n");
    }
  })();

  state = {
    child,
    request: async (method, params) => {
      await ready;
      return sendRpc(method, params);
    },
    close: () => {
      try { child.kill("SIGTERM"); } catch {}
    },
  };
  stdioClients.set(entry.name, state);
  return state;
}

const httpSessions = new Map();

async function requestHttpMcp(entry, method, params, signal) {
  const sendPost = async (body, sessionId, expectJsonRpcId) => {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
      ...(entry.headers || {}),
    };
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const res = await fetch(entry.url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
    const nextSid = res.headers.get("mcp-session-id") || sessionId;
    const contentType = res.headers.get("content-type") || "";
    let payload = null;
    if (contentType.includes("text/event-stream") && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const lines = sseBuf.split(/\\r?\\n/);
          sseBuf = lines.pop() || "";
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            try {
              const parsed = JSON.parse(line.slice(5).trim());
              payload = parsed;
              if (expectJsonRpcId === undefined || parsed?.id === expectJsonRpcId) {
                await reader.cancel().catch(() => {});
                return { payload, sessionId: nextSid };
              }
            } catch {}
          }
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const text = await res.text();
      if (text.trim()) {
        try { payload = JSON.parse(text); } catch {}
      }
    }
    if (!res.ok) {
      throw new Error(payload?.error?.message || "HTTP MCP " + res.status);
    }
    return { payload, sessionId: nextSid };
  };

  let sid = httpSessions.get(entry.name);
  if (!sid) {
    const init = await sendPost(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "sapbot-pi-bridge", version: "1.0.0" },
        },
      },
      undefined,
      1,
    );
    sid = init.sessionId;
    if (sid) httpSessions.set(entry.name, sid);
    await sendPost(
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      sid,
    ).catch(() => {});
  }
  const rpcId = Date.now();
  const res = await sendPost({ jsonrpc: "2.0", id: rpcId, method, params }, sid, rpcId);
  if (res.sessionId) httpSessions.set(entry.name, res.sessionId);
  if (res.payload?.error) {
    throw new Error(res.payload.error.message || JSON.stringify(res.payload.error));
  }
  return res.payload?.result;
}

async function callServerRpc(serverName, method, params, signal) {
  const entry = ENTRIES.find((e) => e.name === serverName) || ENTRIES[0];
  if (!entry) throw new Error("No MCP server available for " + serverName);
  if (entry.transport === "stdio") {
    return getStdioClient(entry).request(method, params);
  }
  return requestHttpMcp(entry, method, params, signal);
}

function toPiResult(res) {
  const content = Array.isArray(res?.content) && res.content.length > 0
    ? res.content
    : [{ type: "text", text: typeof res === "string" ? res : JSON.stringify(res ?? "") }];
  return { content, details: res };
}

export default function (pi) {
  const sapbotEntry = ENTRIES.find((e) => e.name === "sapbot");
  if (sapbotEntry) {
    for (const tool of GOVERNED_TOOLS) {
      pi.registerTool({
        name: tool.name,
        label: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        async execute(_id, params, signal) {
          const res = await callServerRpc("sapbot", "tools/call", {
            name: tool.name,
            arguments: params && typeof params === "object" ? params : {},
          }, signal);
          return toPiResult(res);
        },
      });
    }
  }

  const hasDirectServers = ENTRIES.some((e) => e.name !== "sapbot");
  if (hasDirectServers || GOVERNED_TOOLS.length === 0) {
    pi.registerTool({
      name: "sapbot_mcp_list_tools",
      label: "List MCP Tools",
      description: "List tools exposed by SapBot MCP servers.",
      parameters: {
        type: "object",
        properties: { server: { type: "string", description: "Optional MCP server name" } },
      },
      async execute(_id, params, signal) {
        const target = typeof params?.server === "string" && params.server ? params.server : ENTRIES[0]?.name;
        const res = await callServerRpc(target, "tools/list", {}, signal);
        return toPiResult({ content: [{ type: "text", text: JSON.stringify(res?.tools ?? [], null, 2) }] });
      },
    });
    pi.registerTool({
      name: "sapbot_mcp_call_tool",
      label: "Call MCP Tool",
      description: "Invoke a tool exposed by an MCP server.",
      parameters: {
        type: "object",
        properties: {
          server: { type: "string" },
          tool: { type: "string" },
          arguments: { type: "object" },
        },
        required: ["tool"],
      },
      async execute(_id, params, signal) {
        const target = typeof params?.server === "string" && params.server ? params.server : ENTRIES[0]?.name;
        const res = await callServerRpc(target, "tools/call", {
          name: String(params?.tool || ""),
          arguments: params?.arguments && typeof params.arguments === "object" ? params.arguments : {},
        }, signal);
        return toPiResult(res);
      },
    });
  }

  pi.on("session_shutdown", () => {
    for (const client of stdioClients.values()) client.close();
    stdioClients.clear();
  });
}
`;

  writeFileSync(extensionPath, extensionSource, { encoding: "utf8", mode: 0o600 });

  return {
    extensionPath,
    mcpJsonPath,
    cleanup: () => {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failure
      }
    },
  };
}
