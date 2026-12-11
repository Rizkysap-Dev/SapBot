import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAutonomousPermissionMode } from "@sapbot/contracts";
import type { TurnInput } from "./driver.js";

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
    if (srv.transport === "http" && srv.url) {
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
