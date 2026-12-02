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
 * Returns true when an ACP tool call targets SapBot's own McpBridgeServer tools, which already
 * enforce SapBotToolEngine policy & capability governance at execution time.
 */
export function isSapBotMcpBridgeToolCall(toolCall: Record<string, unknown>): boolean {
  const title = typeof toolCall.title === "string" ? toolCall.title.trim() : "";
  const name = typeof toolCall.name === "string" ? toolCall.name.trim() : "";
  const target = title || name;
  return /^(?:Run\s+)?mcp_sapbot_mcp__/i.test(target);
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
