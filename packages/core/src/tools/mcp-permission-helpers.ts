const READ_ONLY_VERBS = new Set([
  "list",
  "get",
  "read",
  "search",
  "fetch",
  "query",
  "find",
  "view",
  "inspect",
  "status",
  "whoami",
  "check",
  "describe",
  "show",
  "lookup",
  "resolve",
  "preview",
  "count",
  "stats",
  "history",
  "diff",
  "log",
  "logs",
  "users",
  "teams",
  "groups",
  "comments",
]);

const MUTATING_VERBS = new Set([
  "create",
  "update",
  "delete",
  "remove",
  "destroy",
  "drop",
  "write",
  "edit",
  "patch",
  "post",
  "put",
  "send",
  "publish",
  "exec",
  "execute",
  "run",
  "spawn",
  "merge",
  "close",
  "approve",
  "reject",
  "revoke",
  "invite",
  "set",
  "add",
  "archive",
  "unarchive",
  "restore",
  "move",
  "duplicate",
  "cancel",
  "trigger",
  "connect",
  "disconnect",
  "upload",
  "import",
  "export",
  "rename",
]);

/**
 * Normalizes MCP tool names (`mcp__<server>__<tool>` or ACP `Run mcp_sapbot_mcp__<server>__<tool>`)
 * into a per-server capability key `mcp_server:<server>` so "Always Allow" unlocks the whole integration.
 */
export function extractMcpServerPermissionScope(rawToolName: string): string | null {
  const cleaned = rawToolName.trim().replace(/^Run\s+/i, "");
  const bridgeMatch = cleaned.match(/^mcp_sapbot_mcp__([a-z0-9_-]+?)__(.+)$/i);
  if (bridgeMatch?.[1]) {
    return `mcp_server:${bridgeMatch[1].toLowerCase()}`;
  }
  const directMatch = cleaned.match(/^mcp__([a-z0-9_-]+?)__(.+)$/i);
  if (directMatch?.[1]) {
    return `mcp_server:${directMatch[1].toLowerCase()}`;
  }
  return null;
}

/**
 * Returns true when an ACP tool call targets SapBot's own McpBridgeServer tools (either
 * external MCP proxies `mcp_sapbot_mcp__*` or built-in SapBot tools `mcp_sapbot_*`), which
 * already enforce SapBotToolEngine policy & capability governance at execution time.
 */
export function isSapBotMcpBridgeToolCall(toolCall: Record<string, unknown>): boolean {
  const title = typeof toolCall.title === "string" ? toolCall.title.trim() : "";
  const name = typeof toolCall.name === "string" ? toolCall.name.trim() : "";
  const target = title || name;
  return /^(?:Run\s+)?mcp_sapbot_/i.test(target);
}

const DESTRUCTIVE_VERBS = new Set([
  "delete",
  "remove",
  "destroy",
  "drop",
  "purge",
  "wipe",
  "truncate",
  "revoke",
  "reset",
  "kill",
  "terminate",
  "uninstall",
]);

const SAPBOT_BUILTIN_READ_TOOLS = new Set([
  "read_file",
  "list_files",
  "grep_search",
  "memory_search",
  "memory_read",
  "history_search",
  "history_read",
  "read_local_skill",
  "list_local_skills",
  "tool_search",
  "read_agent_recent_activity",
  "list_task_leases",
  "list_issues",
  "list_artifacts",
  "read_artifact_comments",
  "web_search",
  "fetch_url",
  "inspect_online_video",
  "list_tables",
  "query_data",
  "list_agents",
  "list_channels",
  "list_routines",
  "list_workflows",
  "list_sites",
  "list_api_keys",
  "vault_lookup",
  "get_vault_totp",
  "list_agent_mail",
  "shared_kv_get",
  "routine_notepad_get",
  "mac_node_status",
  "gmail_search",
  "gmail_read",
  "gcal_list_events",
  "gdrive_search",
  "gdrive_read",
  "linkedin_get_profile",
]);

/**
 * Classifies whether an ACP bridge tool call is inherently read-only so path boundary checks
 * apply `"read"` instead of `"write"` authorization mode.
 */
export function isReadOnlySapBotBridgeToolCall(toolCall: Record<string, unknown>): boolean {
  const title = typeof toolCall.title === "string" ? toolCall.title.trim() : "";
  const name = typeof toolCall.name === "string" ? toolCall.name.trim() : "";
  const cleaned = (title || name).replace(/^Run\s+/i, "");
  if (/^mcp_sapbot_mcp__/i.test(cleaned)) {
    return isReadOnlyMcpToolName(cleaned);
  }
  const builtinMatch = cleaned.match(/^mcp_sapbot_(.+)$/i);
  if (!builtinMatch?.[1]) {
    return false;
  }
  const builtinName = builtinMatch[1].toLowerCase();
  if (builtinName === "call_mcp_tool") {
    const rawInput =
      toolCall.rawInput && typeof toolCall.rawInput === "object" && !Array.isArray(toolCall.rawInput)
        ? (toolCall.rawInput as Record<string, unknown>)
        : {};
    const innerName = typeof rawInput.toolName === "string" ? rawInput.toolName : "";
    return innerName ? isReadOnlyMcpToolName(innerName) : false;
  }
  return SAPBOT_BUILTIN_READ_TOOLS.has(builtinName);
}

/**
 * Classifies whether an MCP tool name represents a non-destructive read/query operation.
 */
export function isReadOnlyMcpToolName(rawToolName: string): boolean {
  const cleaned = rawToolName.trim().replace(/^Run\s+/i, "");
  const parts = cleaned.match(/^(?:mcp_sapbot_mcp|mcp)__[^_].*?__(.+)$/i);
  const methodName = (parts?.[1] ?? cleaned).toLowerCase();
  const tokens = methodName
    .split(/[^a-z0-9]+/i)
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.length === 0) return false;
  if (tokens.some((token) => MUTATING_VERBS.has(token))) {
    return false;
  }
  return tokens.some((token) => READ_ONLY_VERBS.has(token));
}

/**
 * Classifies whether an external MCP tool name implies destructive state deletion/purge.
 */
export function isDestructiveMcpToolName(rawToolName: string): boolean {
  const cleaned = rawToolName.trim().replace(/^Run\s+/i, "");
  const parts = cleaned.match(/^(?:mcp_sapbot_mcp|mcp)__[^_].*?__(.+)$/i);
  const methodName = (parts?.[1] ?? cleaned).toLowerCase();
  const tokens = methodName
    .split(/[^a-z0-9]+/i)
    .map((token) => token.trim())
    .filter(Boolean);
  return tokens.some((token) => DESTRUCTIVE_VERBS.has(token));
}
