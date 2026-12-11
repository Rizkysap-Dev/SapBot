import {
  type ConnectServiceKeyField,
  type ConnectServiceKind,
  type McpServer,
  redactMcpServerSecrets,
} from "@sapbot/contracts";
import { summarizeMcpServerLifecycle } from "../mcp/mcp-manager.js";
import type { BuiltinToolDeps, ToolExecutionContext } from "./builtin-types.js";
import { recordAndEmitPermissionBlocked } from "./permission-blocked.js";
import { registerRuntimeSecretValues } from "./secret-redaction.js";
import { isBlockedVaultEnvKey } from "./tool-security.js";

const PLACEHOLDER_EXACT_RE =
  /^(?:your[-_ ]?(?:api[-_ ]?key|token|secret|pat|password|key|credential)|replace[-_ ]?(?:me|this|with[-_ ]?.*)|changeme|todo|fixme|dummy|example|sample|placeholder|none|null|undefined|x{3,}|\*{3,}|\.{3,})$/i;
const PLACEHOLDER_BRACKET_RE = /^(?:<[^>]+>|\[[^\]]+\]|\$\{[^}]+\}|\{\{[^}]+\}\})$/;
const PLACEHOLDER_PREFIX_RE = /^(?:your|replace|paste|insert|enter|put)[_-][a-z0-9_-]{2,}$/i;

/** Returns true only for live interactive Owner turns where chat cards can be resolved. */
export function isInteractiveOwnerSession(ctx: ToolExecutionContext): boolean {
  return !ctx.nonInteractive && (!ctx.triggerOrigin || ctx.triggerOrigin === "owner");
}

/** Detects empty or placeholder secret strings supplied when proposing an MCP server. */
export function isPlaceholderSecretValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_BRACKET_RE.test(trimmed) || PLACEHOLDER_EXACT_RE.test(trimmed)) return true;
  if (PLACEHOLDER_PREFIX_RE.test(trimmed)) return true;
  const bearerMatch = trimmed.match(/^(?:bearer|token)\s*(.*)$/i);
  if (bearerMatch) {
    const rest = (bearerMatch[1] ?? "").trim();
    if (!rest) return true;
    return (
      PLACEHOLDER_BRACKET_RE.test(rest) || PLACEHOLDER_EXACT_RE.test(rest) || PLACEHOLDER_PREFIX_RE.test(rest)
    );
  }
  return false;
}

/** Extracts unresolved MCP env/header keys that need Owner input in chat. */
export function findUnresolvedMcpSecrets(
  env: Record<string, string>,
  headers: Record<string, string>,
): ConnectServiceKeyField[] {
  const fields: ConnectServiceKeyField[] = [];
  for (const [key, val] of Object.entries(env)) {
    if (!key.trim() || isBlockedVaultEnvKey(key.trim().toUpperCase())) continue;
    if (isPlaceholderSecretValue(val)) {
      fields.push({
        key,
        label: key,
        target: "env",
        secret: true,
        placeholder: val.trim() || `Enter ${key}...`,
      });
    }
  }
  for (const [key, val] of Object.entries(headers)) {
    if (!key.trim()) continue;
    if (isPlaceholderSecretValue(val)) {
      fields.push({
        key,
        label: key,
        target: "header",
        secret: true,
        placeholder: val.trim() || `Enter ${key}...`,
      });
    }
  }
  return fields;
}

/** Matches HTTP/MCP errors indicating Browser OAuth or Bearer credentials are required. */
export function isMcpAuthRequiredError(message?: string | null): boolean {
  if (!message) return false;
  return (
    /\b401\b/i.test(message) ||
    /authentication required/i.test(message) ||
    /\bunauthorized\b/i.test(message) ||
    /invalid_token/i.test(message) ||
    /sign in via browser oauth/i.test(message)
  );
}

/** Matches native OAuth connector errors indicating sign-in or re-authorization is required. */
export function isExternalOAuthMissingError(message?: string | null): boolean {
  if (!message) return false;
  return (
    /is not connected/i.test(message) ||
    /configure client id/i.test(message) ||
    /access token expired/i.test(message) ||
    /token refresh failed/i.test(message) ||
    /\b401\b/i.test(message) ||
    /invalid_grant/i.test(message)
  );
}

function normalizeHeaderSecret(key: string, value: string, existingValue?: string): string {
  const trimmed = value.trim();
  const isAuthHeader = key.toLowerCase() === "authorization";
  const hadBearerPrefix = typeof existingValue === "string" && /^\s*bearer\b/i.test(existingValue.trim());
  if ((isAuthHeader || hadBearerPrefix) && !/^(?:bearer|basic|token)\s+/i.test(trimmed)) {
    return `Bearer ${trimmed}`;
  }
  return trimmed;
}

/** Saves submitted env/header secrets and manual tokens to an MCP server and evicts caches. */
export async function applyMcpSecretResolution(params: {
  deps: BuiltinToolDeps;
  server: McpServer;
  answers: Record<string, unknown>;
  secretValue?: string;
  requiredKeys?: ConnectServiceKeyField[];
}): Promise<McpServer> {
  const { deps, server, answers, secretValue, requiredKeys = [] } = params;
  const nextEnv = { ...(server.env ?? {}) };
  const nextHeaders = { ...(server.headers ?? {}) };
  const secretStrings: string[] = [];

  for (const [rawKey, rawVal] of Object.entries(answers)) {
    if (typeof rawVal !== "string") continue;
    const val = rawVal.trim();
    if (!val) continue;
    secretStrings.push(val);
    const keyMeta = requiredKeys.find((item) => item.key === rawKey);
    const isHeader =
      keyMeta?.target === "header" ||
      (keyMeta === undefined && rawKey in nextHeaders && !(rawKey in nextEnv));
    if (isHeader) {
      nextHeaders[rawKey] = normalizeHeaderSecret(rawKey, val, nextHeaders[rawKey]);
    } else if (!isBlockedVaultEnvKey(rawKey.trim().toUpperCase())) {
      nextEnv[rawKey] = val;
    }
  }

  if (typeof secretValue === "string" && secretValue.trim()) {
    const trimmed = secretValue.trim();
    secretStrings.push(trimmed);
    nextHeaders.Authorization = normalizeHeaderSecret("Authorization", trimmed, nextHeaders.Authorization);
  }

  registerRuntimeSecretValues(secretStrings);

  if (deps.updateMcpServer) {
    const updated = await deps.updateMcpServer({
      id: server.id,
      env: nextEnv,
      headers: nextHeaders,
      enabled: true,
    });
    if (updated) return updated;
  }

  const saved = deps.db.updateMcpServer({
    id: server.id,
    env: nextEnv,
    headers: nextHeaders,
    enabled: true,
  });
  deps.mcpManager.evictServer(server.id);
  if (!saved) return server;
  const probe = await deps.mcpManager.probeServer(saved);
  return deps.db.updateMcpServerProbe(saved.id, probe.status, probe.tools, probe.error) ?? saved;
}

/** Probes or enables an MCP server via fresh DB/probe state after OAuth login in chat. */
export async function refreshMcpServerAfterInlineAuth(
  deps: BuiltinToolDeps,
  serverId: string,
): Promise<McpServer | null> {
  deps.mcpManager.evictServer(serverId);
  const existing = deps.db.getMcpServer(serverId);
  if (!existing) return null;
  if (!existing.enabled) {
    if (deps.toggleMcpServer) {
      return deps.toggleMcpServer(serverId, true);
    }
    deps.db.toggleMcpServer(serverId, true);
  }
  if (deps.probeMcpServer) {
    return deps.probeMcpServer(serverId);
  }
  const latest = deps.db.getMcpServer(serverId);
  if (!latest) return null;
  const probe = await deps.mcpManager.probeServer(latest);
  return deps.db.updateMcpServerProbe(latest.id, probe.status, probe.tools, probe.error) ?? latest;
}

/** Collects unresolved MCP env/header secrets through an inline chat card (fail-closed outside interactive Owner turns). */
export async function promptInlineMcpSecretsBeforeCreate(params: {
  deps: BuiltinToolDeps;
  ctx: ToolExecutionContext;
  serverName: string;
  serverUrl?: string;
  env: Record<string, string>;
  headers: Record<string, string>;
}): Promise<{ env: Record<string, string>; headers: Record<string, string> }> {
  const { deps, ctx, serverName, serverUrl } = params;
  const env = { ...params.env };
  const headers = { ...params.headers };
  const requiredKeys = findUnresolvedMcpSecrets(env, headers);
  if (requiredKeys.length === 0) {
    return { env, headers };
  }
  if (!isInteractiveOwnerSession(ctx)) {
    recordAndEmitPermissionBlocked({
      deps,
      ctx,
      toolName: "mcp_manage_connections",
      summary: `Configure secrets for MCP "${serverName}"`,
      reason: `Missing required MCP credentials (${requiredKeys.map((k) => k.key).join(", ")})`,
    });
    throw new Error(
      `MCP server "${serverName}" requires missing credentials (${requiredKeys.map((k) => k.key).join(", ")}), which cannot be prompted in non-interactive or external sessions.`,
    );
  }

  const res = await deps.interactions.requestServiceConnection({
    agentId: ctx.agent.id,
    threadId: ctx.threadId,
    ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
    messageId: ctx.messageId,
    serviceKind: "mcp_secrets",
    title: `Configure credentials for MCP "${serverName}"`,
    description: `MCP "${serverName}" requires API keys or tokens before connecting. Values are stored encrypted in SapBot.`,
    serverName,
    ...(serverUrl ? { serverUrl } : {}),
    configured: true,
    requiredKeys,
    allowManualToken: false,
    signal: ctx.signal,
  });

  if (!res.connected) {
    throw new Error(`MCP credential setup cancelled by Owner for "${serverName}".`);
  }

  const secretsToRedact: string[] = [];
  for (const field of requiredKeys) {
    const entered = res.answers[field.key];
    if (typeof entered !== "string" || !entered.trim()) {
      throw new Error(`Missing required MCP credential "${field.key}" for "${serverName}".`);
    }
    const val = entered.trim();
    secretsToRedact.push(val);
    if (field.target === "header") {
      headers[field.key] = normalizeHeaderSecret(field.key, val, headers[field.key]);
    } else {
      env[field.key] = val;
    }
  }
  registerRuntimeSecretValues(secretsToRedact);
  return { env, headers };
}

/** Prompts the Owner inline in chat to sign in via OAuth or enter credentials for an existing MCP server. */
export async function promptInlineMcpAuthForServer(params: {
  deps: BuiltinToolDeps;
  ctx: ToolExecutionContext;
  server: McpServer;
  requiredKeys?: ConnectServiceKeyField[];
  reason?: string;
}): Promise<McpServer> {
  const { deps, ctx, server, requiredKeys = [], reason } = params;
  if (!isInteractiveOwnerSession(ctx)) {
    recordAndEmitPermissionBlocked({
      deps,
      ctx,
      toolName: "mcp_manage_connections",
      summary: `Authenticate MCP "${server.name}"`,
      reason: reason || `MCP "${server.name}" requires interactive Owner authentication`,
    });
    throw new Error(
      reason ||
        `MCP server "${server.name}" requires interactive Owner authentication, which is unavailable in non-interactive or external turns.`,
    );
  }

  const serviceKind: ConnectServiceKind =
    requiredKeys.length > 0 && server.transport !== "http" ? "mcp_secrets" : "mcp_oauth";

  const res = await deps.interactions.requestServiceConnection({
    agentId: ctx.agent.id,
    threadId: ctx.threadId,
    ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
    messageId: ctx.messageId,
    serviceKind,
    title:
      serviceKind === "mcp_oauth"
        ? `Sign in to MCP "${server.name}"`
        : `Configure credentials for MCP "${server.name}"`,
    description:
      reason ||
      (serviceKind === "mcp_oauth"
        ? `MCP "${server.name}" requires OAuth login or an access token before its tools can run.`
        : `Enter the required environment keys or headers for MCP "${server.name}".`),
    serverId: server.id,
    serverName: server.name,
    ...(server.url ? { serverUrl: server.url } : {}),
    configured: true,
    requiredKeys,
    allowManualToken: serviceKind === "mcp_oauth",
    signal: ctx.signal,
  });

  if (!res.connected) {
    throw new Error(`MCP authentication cancelled by Owner for "${server.name}".`);
  }

  const hasEnteredSecrets =
    Boolean(res.secretValue?.trim()) ||
    Object.values(res.answers).some((v) => typeof v === "string" && v.trim().length > 0);

  const updated = hasEnteredSecrets
    ? await applyMcpSecretResolution({
        deps,
        server,
        answers: res.answers,
        secretValue: res.secretValue,
        requiredKeys,
      })
    : ((await refreshMcpServerAfterInlineAuth(deps, server.id)) ?? server);

  deps.db.appendAuditLog({
    actor: "Owner",
    category: "permission",
    action: "MCP Inline Authentication Completed",
    detail: summarizeMcpServerLifecycle(redactMcpServerSecrets(updated)).target,
  });

  return updated;
}

/** Runs a Google Workspace or LinkedIn connector operation, popping an inline chat OAuth card when disconnected. */
export async function executeConnectorToolWithInlineOAuth<T>(params: {
  deps: BuiltinToolDeps;
  ctx: ToolExecutionContext;
  serviceKind: "google_workspace" | "linkedin";
  serviceName: string;
  getStatus: () => Promise<{
    configured: boolean;
    connected: boolean;
    defaultRedirectUri?: string | null;
  }>;
  run: () => Promise<T>;
}): Promise<T> {
  const { deps, ctx, serviceKind, serviceName, getStatus, run } = params;
  const initialStatus = await getStatus();

  if (initialStatus.connected) {
    try {
      return await run();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isExternalOAuthMissingError(msg)) {
        throw err;
      }
      if (!isInteractiveOwnerSession(ctx)) {
        recordAndEmitPermissionBlocked({
          deps,
          ctx,
          toolName: serviceKind,
          summary: `Connect ${serviceName}`,
          reason: `${serviceName} OAuth token needs interactive Owner re-authorization`,
        });
        throw err;
      }
    }
  } else if (!isInteractiveOwnerSession(ctx)) {
    recordAndEmitPermissionBlocked({
      deps,
      ctx,
      toolName: serviceKind,
      summary: `Connect ${serviceName}`,
      reason: `${serviceName} is not connected and requires interactive Owner sign-in`,
    });
    throw new Error(
      `${serviceName} is not connected and cannot prompt interactive OAuth in non-interactive or external turns.`,
    );
  }

  const latestStatus = await getStatus();
  const res = await deps.interactions.requestServiceConnection({
    agentId: ctx.agent.id,
    threadId: ctx.threadId,
    ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
    messageId: ctx.messageId,
    serviceKind,
    title: `Connect ${serviceName}`,
    description: latestStatus.configured
      ? `Sign in with your ${serviceName} account directly from chat to continue.`
      : `Enter your ${serviceName} OAuth App credentials and sign in directly from chat to continue.`,
    configured: latestStatus.configured,
    ...(latestStatus.defaultRedirectUri ? { defaultRedirectUri: latestStatus.defaultRedirectUri } : {}),
    requiredKeys: [],
    allowManualToken: false,
    signal: ctx.signal,
  });

  if (!res.connected) {
    throw new Error(`${serviceName} sign-in cancelled by Owner.`);
  }

  const postStatus = await getStatus();
  if (!postStatus.connected) {
    throw new Error(`${serviceName} OAuth login did not complete. Please try again.`);
  }

  deps.db.appendAuditLog({
    actor: "Owner",
    category: "permission",
    action: `${serviceName} Inline OAuth Connected`,
    detail: `Connected inline during ${ctx.agent.name} chat turn`,
  });

  return run();
}
