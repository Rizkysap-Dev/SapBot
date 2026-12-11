import type { BuiltinToolDeps, ToolExecutionContext } from "./builtin-types.js";

/**
 * Records a security/permission audit entry and emits a `permission.blocked` bell
 * notification whenever a non-interactive or non-owner execution hits an interactive gate.
 */
export function recordAndEmitPermissionBlocked(params: {
  deps: Pick<BuiltinToolDeps, "db" | "emitEvent">;
  ctx: Pick<ToolExecutionContext, "agent" | "threadId" | "channelId">;
  toolName: string;
  summary: string;
  reason: string;
  allowAlways?: boolean;
  scopeKey?: string | null;
  auditCategory?: "permission" | "security";
  auditAction?: string;
}): void {
  params.deps.db.appendAuditLog({
    actor: params.ctx.agent.name,
    category: params.auditCategory ?? "permission",
    action: params.auditAction ?? "Non-Interactive Permission Blocked",
    detail: `${params.summary} (${params.reason})`,
  });
  params.deps.emitEvent?.({
    type: "permission.blocked",
    agentId: params.ctx.agent.id,
    agentName: params.ctx.agent.name,
    threadId: params.ctx.threadId,
    ...(params.ctx.channelId ? { channelId: params.ctx.channelId } : {}),
    toolName: params.toolName,
    summary: params.summary,
    reason: params.reason,
    allowAlways: Boolean(params.allowAlways),
    ...(params.scopeKey ? { scopeKey: params.scopeKey } : {}),
    timestamp: new Date().toISOString(),
  });
}
