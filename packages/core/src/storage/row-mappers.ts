import {
  type Agent,
  type AgentMailItem,
  type AgentRuntimePolicy,
  AgentRuntimePolicySchema,
  type AgentStatus,
  type AgentWait,
  type AttachmentRef,
  type AuthDeviceSession,
  type AuthDeviceStatus,
  type AvatarAccent,
  type BackupModelChoice,
  type BotShape,
  BotShapeSchema,
  type BrowserProxy,
  type BusyMessageMode,
  type Channel,
  type ChannelMessage,
  type ChannelStatus,
  type CrossAgentActivityAccess,
  type ExecutionSandbox,
  type GoalItem,
  GoalItemSchema,
  type HostedSite,
  type McpServer,
  type McpToolDescriptor,
  type McpTransport,
  type MemoryItem,
  type MemoryScope,
  MemoryScopeSchema,
  type Message,
  type MessageBlock,
  type MessageRole,
  type MessageStatus,
  type MessagingBridge,
  type MessagingInboundMode,
  type MessagingPlatform,
  type PermissionMode,
  type PromptTemplate,
  type QueueItem,
  type QueueStatus,
  type ReasoningEffort,
  type RoutineFlowLink,
  type RoutineItem,
  type SharedKvItem,
  type Thread,
  type ToolCallRecord,
  type VaultItem,
  type WebhookRoute,
  type Workflow,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowStepResult,
} from "@sapbot/contracts";

export type WithTransaction = <T>(fn: () => T) => T;

export function nowIso(): string {
  return new Date().toISOString();
}

export function estimateTokenCount(text: string): number {
  return Math.ceil(text.length / 4);
}

export function buildSafeFtsQuery(rawQuery: string): string | null {
  const cleaned =
    rawQuery
      .toLowerCase()
      .match(/[\p{L}\p{N}_-]+/gu)
      ?.map((t) => t.replace(/^[-_]+|[-_]+$/g, ""))
      .filter((t) => t.length > 0) ?? [];
  const longTokens = cleaned.filter((t) => t.length >= 2);
  const tokens = (longTokens.length > 0 ? longTokens : cleaned).slice(0, 12);
  if (tokens.length === 0) {
    return null;
  }
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"*`).join(" OR ");
}

export function buildMatchSnippet(content: string, query: string, maxChars = 260): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }
  const lower = normalized.toLowerCase();
  const terms = query
    .toLowerCase()
    .match(/[\p{L}\p{N}_-]+/gu)
    ?.filter((t) => t.length >= 2) ?? [query.toLowerCase()];
  let firstIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx >= 0 && (firstIdx < 0 || idx < firstIdx)) {
      firstIdx = idx;
    }
  }
  if (firstIdx < 0) {
    return `${normalized.slice(0, maxChars - 1)}…`;
  }
  const half = Math.floor(maxChars / 2);
  const start = Math.max(0, firstIdx - half);
  const end = Math.min(normalized.length, start + maxChars);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < normalized.length ? "…" : "";
  return `${prefix}${normalized.slice(start, end).trim()}${suffix}`;
}

export function parseJsonArray<T>(raw: string | null | undefined, fallback: T[] = []): T[] {
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

export function parseJsonObject<T extends Record<string, unknown>>(
  raw: string | null | undefined,
  fallback: T,
): T {
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

export function parseAllowedAgentIds(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string" && value.length > 0)
      : [];
  } catch {
    return [];
  }
}

export interface AgentMetadata {
  description?: string;
  preferredAccountId?: string | null;
  reasoningEffort?: ReasoningEffort;
  fastMode?: boolean;
  ultrafast?: boolean;
  avatarShape?: BotShape;
  chatColor?: string | null;
  chatColorLight?: string | null;
  computerUse?: boolean;
  allowAutomation?: boolean;
  allowNewChat?: boolean;
  quickAcknowledgement?: boolean;
  busyMessageMode?: BusyMessageMode;
  browserProfile?: string;
  notificationLevel?: "default" | "all" | "mentions" | "muted";
  backupModels?: BackupModelChoice[];
  backupModelsAutomatic?: boolean;
  allowedFolders?: string[];
  excludedFolders?: string[];
  pinned?: boolean;
  hidden?: boolean;
  muted?: boolean;
  maxTurnsPerHour?: number;
  dailyBudgetUsd?: number;
  monthlyBudgetUsd?: number;
  budgetWarnPercent?: number;
  budgetHardStopEnabled?: boolean;
  parentAgentId?: string | null;
  goals?: GoalItem[];
  executionSandbox?: ExecutionSandbox;
  crossAgentActivityAccess?: CrossAgentActivityAccess;
  mandatePolicy?: string;
  systemPromptLocked?: boolean;
  runtimePolicy?: AgentRuntimePolicy;
}

export interface AgentRow {
  id: string;
  name: string;
  role: string;
  accent: AvatarAccent;
  provider_id: string;
  model: string;
  system_prompt: string;
  workspace_path: string;
  workspace_rel_path?: string | null;
  permission_mode: PermissionMode;
  status: AgentStatus;
  active_thread_id: string | null;
  custom_command: string | null;
  metadata_json?: string;
  created_at: string;
  updated_at: string;
}

export interface ThreadRow {
  id: string;
  agent_id: string;
  title: string;
  parent_thread_id?: string | null;
  compacted_summary?: string;
  token_count?: number;
  context_limit?: number;
  is_hidden?: number;
  is_pinned?: number;
  created_at: string;
  updated_at: string;
}

export interface PromptTemplateRow {
  id: string;
  command: string;
  title: string;
  description: string;
  content: string;
  category: "builtin" | "custom";
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  reply_to_message_id?: string | null;
  id: string;
  thread_id: string;
  agent_id: string;
  role: MessageRole;
  status: MessageStatus;
  content: string;
  reasoning: string;
  tool_calls_json: string;
  attachments_json: string;
  pinned?: number;
  reactions_json?: string;
  blocks_json?: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface QueueRow {
  id: string;
  agent_id: string;
  thread_id: string;
  prompt: string;
  attachments_json: string;
  status: QueueStatus;
  position: number;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface MemoryRow {
  id: string;
  agent_id: string;
  content: string;
  tags_json: string;
  scope?: string | null;
  channel_id?: string | null;
  thread_id?: string | null;
  shared_channels_json?: string | null;
  shared_agents_json?: string | null;
  needs_review?: number | null;
  memory_type?: string | null;
  confidence?: number | null;
  valid_until?: string | null;
  supersedes_id?: string | null;
  superseded_by_id?: string | null;
  source_ref?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RoutineRow {
  id: string;
  agent_id: string;
  target_channel_id?: string | null;
  name: string;
  prompt: string;
  interval_minutes: number;
  cron_expression?: string | null;
  enabled: number;
  catch_up_missed?: number | null;
  last_run_at: string | null;
  next_run_at: string | null;
  quota_hold_until?: string | null;
  missed_run_count?: number | null;
  last_status?: string | null;
  last_output_preview?: string | null;
  created_at: string;
}

export interface CredentialRow {
  provider_id: string;
  api_key: string | null;
  base_url: string | null;
  default_model: string | null;
}

export interface McpServerRow {
  id: string;
  name: string;
  transport: McpTransport;
  command: string | null;
  args_json: string;
  env_json: string;
  url: string | null;
  headers_json: string;
  enabled: number;
  status: "connected" | "disconnected" | "error";
  last_error: string | null;
  tools_json: string;
  created_at: string;
  updated_at: string;
}

export interface ChannelRow {
  id: string;
  name: string;
  topic: string;
  instructions?: string;
  owner_agent_id: string | null;
  member_agent_ids_json: string;
  status: ChannelStatus;
  routing_mode?: "lead" | "broadcast" | "round-table";
  mirror_to_bridge?: number;
  browser_policy?: "shared" | "unrestricted" | "restricted";
  keep_memories_in_channel?: number;
  goals_json?: string;
  compacted_summary?: string;
  last_read_at?: string | null;
  unread_count?: number | null;
  created_at: string;
  updated_at: string;
}

export interface ChannelMessageRow {
  id: string;
  channel_id: string;
  sender_type: "user" | "agent" | "system";
  sender_id: string;
  sender_name: string;
  content: string;
  reply_to_id: string | null;
  mentions_json: string;
  reactions_json: string;
  attachments_json: string;
  pinned?: number;
  edited_at?: string | null;
  created_at: string;
}

export interface AgentMailRow {
  id: string;
  from_agent_id: string | null;
  from_name: string;
  to_agent_id: string;
  subject: string;
  body: string;
  attachment_paths_json: string;
  status: "unread" | "delivered" | "completed";
  idempotency_key?: string | null;
  created_at: string;
}

export interface SharedKvRow {
  namespace: string;
  key: string;
  value: string;
  updated_by_agent_id: string | null;
  updated_at: string;
}

export interface WebhookRow {
  id: string;
  name: string;
  slug: string;
  secret: string;
  target_type: "agent" | "channel" | "workflow";
  target_id: string;
  prompt_template: string;
  enabled: number;
  last_triggered_at: string | null;
  trigger_count: number;
  created_at: string;
}

export interface WorkflowRow {
  id: string;
  name: string;
  description: string;
  steps_json: string;
  nodes_json?: string;
  edges_json?: string;
  graph_revision?: number;
  webhook_slug?: string | null;
  budget_usd?: number;
  created_at: string;
  updated_at: string;
}

export interface WorkflowRunRow {
  id: string;
  workflow_id: string;
  status: "running" | "waiting_approval" | "completed" | "interrupted" | "failed";
  input: string;
  triggered_by?: "manual" | "schedule" | "webhook";
  step_results_json: string;
  started_at: string;
  completed_at: string | null;
  suspended_at?: string | null;
  pending_approval_node_id?: string | null;
  approval_prompt?: string | null;
  approval_note?: string | null;
}

export interface MessagingBridgeRow {
  id: string;
  platform: MessagingPlatform;
  name: string;
  target_type: "agent" | "channel";
  target_id: string;
  bot_token: string | null;
  webhook_url: string | null;
  allowed_chat_id: string | null;
  inbound_mode?: MessagingInboundMode;
  connected_identity?: string | null;
  allowed_senders_json?: string;
  media_enabled?: number;
  allow_workflow_triggers?: number;
  allowed_workflow_ids_json?: string;
  enabled: number;
  status: "active" | "idle" | "error" | "awaiting_qr";
  last_error: string | null;
  last_activity_at: string | null;
  created_at: string;
}

export interface RoutineFlowLinkRow {
  id: string;
  routine_id: string;
  from_agent_id: string;
  to_agent_id: string;
  instruction: string;
  created_at: string;
}

export interface AgentWaitRow {
  id: string;
  agent_id: string;
  thread_id: string | null;
  routine_id: string | null;
  request_text: string;
  note: string;
  status: "open" | "woken" | "closed" | "cancelled";
  woken_at: string | null;
  created_at: string;
}

export interface BrowserProxyRow {
  id: string;
  name: string;
  scheme: "http" | "https" | "socks5";
  host: string;
  port: number;
  username: string | null;
  password_encrypted: string | null;
  enabled: number;
  created_at: string;
}

export interface VaultItemRow {
  id: string;
  label: string;
  item_type?: "login" | "api-key" | "card" | "address";
  username: string;
  encrypted_secret: string;
  encrypted_totp_secret?: string | null;
  domain: string;
  notes: string;
  allowed_agent_ids_json?: string;
  created_at: string;
  updated_at: string;
}

export interface HostedSiteRow {
  id: string;
  name: string;
  local_port: number;
  directory_path: string;
  agent_id: string | null;
  status: "running" | "stopped";
  created_at: string;
  updated_at: string;
}

export interface AuthDeviceRow {
  id: string;
  user_id: string;
  device_name: string;
  platform: string;
  token_hash: string;
  status: AuthDeviceStatus;
  last_ip: string | null;
  last_seen_at: string | null;
  expires_at: string;
  created_at: string;
}

export interface ProviderAccountRow {
  id: string;
  provider_id: string;
  label: string;
  email: string | null;
  plan: string | null;
  auth_type: "api-key" | "subscription" | "custom-endpoint" | "local";
  encrypted_api_key: string | null;
  profile_dir: string | null;
  source: string | null;
  base_url: string | null;
  default_model: string | null;
  is_active: number;
  priority: number;
  cooldown_until: string | null;
  last_error: string | null;
  last_used_at: string | null;
  created_at: string;
}

export function mapAuthDeviceRow(row: AuthDeviceRow): AuthDeviceSession {
  return {
    id: row.id,
    userId: row.user_id,
    deviceName: row.device_name,
    platform: row.platform,
    status: row.status,
    lastIp: row.last_ip,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export function mapAgentRow(row: AgentRow): Agent {
  const meta = parseJsonObject<Record<string, unknown>>(row.metadata_json, {}) as AgentMetadata;
  const parsedRuntimePolicy = meta.runtimePolicy
    ? AgentRuntimePolicySchema.safeParse(meta.runtimePolicy)
    : null;
  const parsedGoals = Array.isArray(meta.goals)
    ? meta.goals
        .map((g) => GoalItemSchema.safeParse(g))
        .filter((res) => res.success)
        .map((res) => res.data)
    : [];
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    description: meta.description ?? "",
    accent: row.accent,
    avatarShape: BotShapeSchema.catch("bulat").parse(meta.avatarShape ?? "bulat"),
    providerId: row.provider_id,
    model: row.model,
    preferredAccountId: meta.preferredAccountId ?? null,
    reasoningEffort: meta.reasoningEffort ?? "medium",
    fastMode: meta.fastMode ?? false,
    ultrafast: meta.ultrafast ?? false,
    chatColor: meta.chatColor ?? null,
    chatColorLight: meta.chatColorLight ?? null,
    systemPrompt: row.system_prompt,
    mandatePolicy: typeof meta.mandatePolicy === "string" ? meta.mandatePolicy : "",
    systemPromptLocked: Boolean(meta.systemPromptLocked),
    workspacePath: row.workspace_path,
    permissionMode: row.permission_mode,
    crossAgentActivityAccess:
      meta.crossAgentActivityAccess === "progress-only" || meta.crossAgentActivityAccess === "off"
        ? meta.crossAgentActivityAccess
        : "full",
    executionSandbox: meta.executionSandbox === "docker" ? "docker" : "host",
    computerUse: meta.computerUse ?? false,
    allowAutomation: meta.allowAutomation ?? true,
    allowNewChat: meta.allowNewChat ?? true,
    quickAcknowledgement: meta.quickAcknowledgement ?? true,
    busyMessageMode: meta.busyMessageMode ?? "default",
    browserProfile: meta.browserProfile ?? "shared",
    notificationLevel: meta.notificationLevel ?? "default",
    backupModels: Array.isArray(meta.backupModels) ? meta.backupModels : [],
    backupModelsAutomatic: meta.backupModelsAutomatic ?? true,
    allowedFolders: Array.isArray(meta.allowedFolders) ? meta.allowedFolders : [],
    excludedFolders: Array.isArray(meta.excludedFolders) ? meta.excludedFolders : [],
    pinned: meta.pinned ?? false,
    hidden: meta.hidden ?? false,
    muted: meta.muted ?? false,
    maxTurnsPerHour: meta.maxTurnsPerHour ?? 0,
    dailyBudgetUsd: typeof meta.dailyBudgetUsd === "number" ? Math.max(0, meta.dailyBudgetUsd) : 0,
    monthlyBudgetUsd: typeof meta.monthlyBudgetUsd === "number" ? Math.max(0, meta.monthlyBudgetUsd) : 0,
    budgetWarnPercent:
      typeof meta.budgetWarnPercent === "number" ? Math.min(100, Math.max(1, meta.budgetWarnPercent)) : 80,
    budgetHardStopEnabled: Boolean(meta.budgetHardStopEnabled),
    parentAgentId: typeof meta.parentAgentId === "string" && meta.parentAgentId ? meta.parentAgentId : null,
    goals: parsedGoals,
    status: row.status,
    activeThreadId: row.active_thread_id,
    customCommand: row.custom_command,
    ...(parsedRuntimePolicy?.success ? { runtimePolicy: parsedRuntimePolicy.data } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapThreadRow(row: ThreadRow): Thread {
  return {
    id: row.id,
    agentId: row.agent_id,
    title: row.title,
    parentThreadId: row.parent_thread_id ?? null,
    compactedSummary: row.compacted_summary ?? "",
    tokenCount: row.token_count ?? 0,
    contextLimit: row.context_limit ?? 200_000,
    isHidden: row.is_hidden === 1,
    isPinned: row.is_pinned === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapPromptTemplateRow(row: PromptTemplateRow): PromptTemplate {
  return {
    id: row.id,
    command: row.command,
    title: row.title,
    description: row.description,
    content: row.content,
    category: row.category,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapMessageRow(row: MessageRow): Message {
  return {
    ...(row.reply_to_message_id ? { replyToMessageId: row.reply_to_message_id } : {}),
    id: row.id,
    threadId: row.thread_id,
    agentId: row.agent_id,
    role: row.role,
    status: row.status,
    content: row.content,
    reasoning: row.reasoning,
    toolCalls: parseJsonArray<ToolCallRecord>(row.tool_calls_json),
    attachments: parseJsonArray<AttachmentRef>(row.attachments_json),
    blocks: parseJsonArray<MessageBlock>(row.blocks_json),
    pinned: row.pinned === 1,
    reactions: parseJsonObject<Record<string, string[]>>(row.reactions_json, {}),
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapQueueRow(row: QueueRow): QueueItem {
  return {
    id: row.id,
    agentId: row.agent_id,
    threadId: row.thread_id,
    prompt: row.prompt,
    attachments: parseJsonArray<AttachmentRef>(row.attachments_json),
    status: row.status,
    position: row.position,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

export function resolveMemoryOriginMetadata(params: {
  tags?: readonly string[];
  scope?: string | null;
  channelId?: string | null;
  threadId?: string | null;
}): {
  scope: MemoryScope;
  channelId: string | null;
  threadId: string | null;
} {
  const tags = params.tags ?? [];
  const tagChannel = tags.find((t) => t.startsWith("channel:") && t.slice(8).trim().length > 0);
  const tagThread = tags.find((t) => t.startsWith("thread:") && t.slice(7).trim().length > 0);
  const channelId = params.channelId?.trim() || (tagChannel ? tagChannel.slice(8).trim() : null);
  const threadId = params.threadId?.trim() || (tagThread ? tagThread.slice(7).trim() : null);

  const parsedScope = params.scope ? MemoryScopeSchema.safeParse(params.scope) : null;
  if (parsedScope?.success) {
    if (parsedScope.data === "private" && (channelId || tags.includes("channel-private"))) {
      return { scope: "channel", channelId, threadId };
    }
    if (parsedScope.data === "private" && tags.includes("shared-global")) {
      return { scope: "shared-global", channelId, threadId };
    }
    if (parsedScope.data === "private" && (tags.includes("global") || tags.includes("shared-agent"))) {
      return { scope: "shared-agent", channelId, threadId };
    }
    return { scope: parsedScope.data, channelId, threadId };
  }

  if (channelId || tags.includes("channel-private")) {
    return { scope: "channel", channelId, threadId };
  }
  if (tags.includes("shared-global")) {
    return { scope: "shared-global", channelId: null, threadId };
  }
  if (tags.includes("global") || tags.includes("shared-agent")) {
    return { scope: "shared-agent", channelId: null, threadId };
  }
  return { scope: "private", channelId: null, threadId };
}

/**
 * Evaluates whether a memory item is visible in the requested execution scope (AUD-004).
 * - Channel memories stay in their origin channel unless explicitly shared by the Owner.
 * - Private memories stay in private threads of the owning agent (and origin thread when thread-scoped)
 *   and never leak into multi-agent channels or other agents unless explicitly shared by the Owner.
 * - Legacy unreviewed memories (`needsReview === true`) never leak into channels or other agents.
 */
export function isMemoryVisibleInScope(
  memory: Pick<
    MemoryItem,
    | "agentId"
    | "tags"
    | "scope"
    | "channelId"
    | "threadId"
    | "sharedWithChannels"
    | "sharedWithAgents"
    | "needsReview"
  >,
  context: {
    agentId: string;
    channelId?: string | null;
    threadId?: string | null;
  },
): boolean {
  const tags = memory.tags ?? [];
  const resolved = resolveMemoryOriginMetadata({
    tags,
    scope: memory.scope,
    channelId: memory.channelId,
    threadId: memory.threadId,
  });
  const sharedChannels = memory.sharedWithChannels ?? [];
  const sharedAgents = memory.sharedWithAgents ?? [];
  const needsReview = Boolean(memory.needsReview);
  const isOwnerAgent = memory.agentId === context.agentId;
  const isSharedWithAgent = sharedAgents.includes(context.agentId);
  const activeChannelId = context.channelId?.trim() || null;
  const activeThreadId = context.threadId?.trim() || null;

  if (activeChannelId) {
    if (needsReview) {
      return false;
    }
    if (sharedChannels.includes(activeChannelId)) {
      return true;
    }
    if (resolved.scope === "shared-global") {
      return true;
    }
    if (resolved.scope === "shared-agent" && (isOwnerAgent || isSharedWithAgent)) {
      return true;
    }
    if (resolved.scope === "channel" && resolved.channelId === activeChannelId && isOwnerAgent) {
      return true;
    }
    return false;
  }

  // Private / non-channel context:
  if (!isOwnerAgent && !isSharedWithAgent && resolved.scope !== "shared-global") {
    return false;
  }
  if (!isOwnerAgent && needsReview) {
    return false;
  }
  if (resolved.scope === "shared-global" || resolved.scope === "shared-agent") {
    return true;
  }
  if (isSharedWithAgent && !needsReview) {
    return true;
  }
  if (resolved.scope === "channel" || resolved.channelId || tags.includes("channel-private")) {
    return false;
  }
  if (tags.includes("thread-private") && (!activeThreadId || resolved.threadId !== activeThreadId)) {
    return false;
  }
  if (resolved.threadId && activeThreadId && resolved.threadId !== activeThreadId) {
    return false;
  }
  return true;
}

function normalizeMemoryType(
  raw: string | null | undefined,
  tags: readonly string[],
): MemoryItem["memoryType"] {
  if (raw === "user_profile" || raw === "episodic" || raw === "semantic" || raw === "procedural") {
    return raw;
  }
  const lower = tags.map((t) => t.toLowerCase());
  if (lower.includes("user-profile") || lower.includes("user-preference")) return "user_profile";
  if (lower.includes("procedural") || lower.includes("runbook") || lower.includes("workflow"))
    return "procedural";
  if (lower.includes("episodic") || lower.includes("meeting") || lower.includes("session")) return "episodic";
  return "semantic";
}

export function mapMemoryRow(row: MemoryRow): MemoryItem {
  const tags = parseJsonArray<string>(row.tags_json);
  const resolved = resolveMemoryOriginMetadata({
    tags,
    scope: row.scope,
    channelId: row.channel_id,
    threadId: row.thread_id,
  });
  const confidence =
    typeof row.confidence === "number" && Number.isFinite(row.confidence)
      ? Math.min(1, Math.max(0, row.confidence))
      : 0.85;
  return {
    id: row.id,
    agentId: row.agent_id,
    content: row.content,
    tags,
    scope: resolved.scope,
    channelId: resolved.channelId,
    threadId: resolved.threadId,
    sharedWithChannels: parseJsonArray<string>(row.shared_channels_json),
    sharedWithAgents: parseJsonArray<string>(row.shared_agents_json),
    needsReview: row.needs_review === 1,
    memoryType: normalizeMemoryType(row.memory_type, tags),
    confidence,
    validUntil: row.valid_until ?? null,
    supersedesId: row.supersedes_id ?? null,
    supersededById: row.superseded_by_id ?? null,
    sourceRef: row.source_ref ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapRoutineRow(row: RoutineRow): RoutineItem {
  return {
    id: row.id,
    agentId: row.agent_id,
    targetChannelId: row.target_channel_id ?? null,
    name: row.name,
    prompt: row.prompt,
    intervalMinutes: row.interval_minutes,
    cronExpression: row.cron_expression ?? null,
    enabled: row.enabled === 1,
    catchUpMissed: row.catch_up_missed !== 0,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    quotaHoldUntil: row.quota_hold_until ?? null,
    missedRunCount: Math.max(0, row.missed_run_count ?? 0),
    lastStatus: row.last_status ?? null,
    lastOutputPreview: row.last_output_preview ?? null,
    createdAt: row.created_at,
  };
}

export function mapMcpServerRow(row: McpServerRow): McpServer {
  return {
    id: row.id,
    name: row.name,
    transport: row.transport,
    command: row.command,
    args: parseJsonArray<string>(row.args_json),
    env: parseJsonObject<Record<string, string>>(row.env_json, {}),
    url: row.url,
    headers: parseJsonObject<Record<string, string>>(row.headers_json, {}),
    enabled: row.enabled === 1,
    status: row.status,
    lastError: row.last_error,
    tools: parseJsonArray<McpToolDescriptor>(row.tools_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapChannelRow(row: ChannelRow): Channel {
  const parsedGoals = parseJsonArray<unknown>(row.goals_json)
    .map((g) => GoalItemSchema.safeParse(g))
    .filter((res) => res.success)
    .map((res) => res.data);
  const routingMode =
    row.routing_mode === "broadcast" || row.routing_mode === "round-table" ? row.routing_mode : "lead";
  return {
    id: row.id,
    name: row.name,
    topic: row.topic,
    instructions: row.instructions ?? "",
    ownerAgentId: row.owner_agent_id,
    memberAgentIds: parseJsonArray<string>(row.member_agent_ids_json),
    status: row.status,
    routingMode,
    mirrorToBridge: row.mirror_to_bridge === 1,
    browserPolicy: row.browser_policy ?? "shared",
    keepMemoriesInChannel: row.keep_memories_in_channel !== 0,
    goals: parsedGoals,
    compactedSummary: row.compacted_summary ?? "",
    lastReadAt: row.last_read_at ?? null,
    unreadCount: Math.max(0, Number(row.unread_count ?? 0) || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapChannelMessageRow(row: ChannelMessageRow): ChannelMessage {
  return {
    id: row.id,
    channelId: row.channel_id,
    senderType: row.sender_type,
    senderId: row.sender_id,
    senderName: row.sender_name,
    content: row.content,
    replyToId: row.reply_to_id,
    mentions: parseJsonArray<string>(row.mentions_json),
    reactions: parseJsonObject<Record<string, string[]>>(row.reactions_json, {}),
    attachments: parseJsonArray<AttachmentRef>(row.attachments_json),
    pinned: row.pinned === 1,
    editedAt: row.edited_at ?? null,
    createdAt: row.created_at,
  };
}

export function mapAgentMailRow(row: AgentMailRow): AgentMailItem {
  return {
    id: row.id,
    fromAgentId: row.from_agent_id,
    fromName: row.from_name,
    toAgentId: row.to_agent_id,
    subject: row.subject,
    body: row.body,
    attachmentPaths: parseJsonArray<string>(row.attachment_paths_json),
    status: row.status,
    ...(row.idempotency_key !== undefined ? { idempotencyKey: row.idempotency_key } : {}),
    createdAt: row.created_at,
  };
}

export function mapSharedKvRow(row: SharedKvRow): SharedKvItem {
  return {
    namespace: row.namespace,
    key: row.key,
    value: row.value,
    updatedByAgentId: row.updated_by_agent_id,
    updatedAt: row.updated_at,
  };
}

export function mapWebhookRow(row: WebhookRow): WebhookRoute {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    secret: row.secret,
    targetType: row.target_type,
    targetId: row.target_id,
    promptTemplate: row.prompt_template,
    enabled: row.enabled === 1,
    lastTriggeredAt: row.last_triggered_at,
    triggerCount: row.trigger_count,
    createdAt: row.created_at,
  };
}

export function mapWorkflowRow(row: WorkflowRow): Workflow {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    steps: parseJsonArray<WorkflowStep>(row.steps_json),
    nodes: parseJsonArray<WorkflowNode>(row.nodes_json),
    edges: parseJsonArray<WorkflowEdge>(row.edges_json),
    graphRevision: row.graph_revision ?? 1,
    webhookSlug: row.webhook_slug ?? null,
    budgetUsd: typeof row.budget_usd === "number" ? Math.max(0, row.budget_usd) : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapWorkflowRunRow(row: WorkflowRunRow): WorkflowRun {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    status: row.status,
    input: row.input,
    triggeredBy: row.triggered_by ?? "manual",
    stepResults: parseJsonArray<WorkflowStepResult>(row.step_results_json),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    suspendedAt: row.suspended_at ?? null,
    pendingApprovalNodeId: row.pending_approval_node_id ?? null,
    approvalPrompt: row.approval_prompt ?? null,
    approvalNote: row.approval_note ?? null,
  };
}

export function mapRoutineFlowLinkRow(row: RoutineFlowLinkRow): RoutineFlowLink {
  return {
    id: row.id,
    routineId: row.routine_id,
    fromAgentId: row.from_agent_id,
    toAgentId: row.to_agent_id,
    instruction: row.instruction,
    createdAt: row.created_at,
  };
}

export function mapAgentWaitRow(row: AgentWaitRow): AgentWait {
  return {
    id: row.id,
    agentId: row.agent_id,
    threadId: row.thread_id,
    routineId: row.routine_id,
    requestText: row.request_text,
    note: row.note,
    status: row.status,
    wokenAt: row.woken_at,
    createdAt: row.created_at,
  };
}

export function mapBrowserProxyRow(row: BrowserProxyRow): BrowserProxy {
  return {
    id: row.id,
    name: row.name,
    scheme: row.scheme,
    host: row.host,
    port: row.port,
    username: row.username,
    hasPassword: Boolean(row.password_encrypted),
    enabled: row.enabled === 1,
    createdAt: row.created_at,
  };
}

export function mapMessagingBridgeRow(row: MessagingBridgeRow): MessagingBridge {
  return {
    id: row.id,
    platform: row.platform,
    name: row.name,
    targetType: row.target_type,
    targetId: row.target_id,
    botTokenHasValue: Boolean(row.bot_token),
    webhookUrl: row.webhook_url,
    allowedChatId: row.allowed_chat_id,
    inboundMode: row.inbound_mode ?? "webhook",
    qrDataUrl: null,
    connectedIdentity: row.connected_identity ?? null,
    allowedSenders: parseJsonArray<string>(row.allowed_senders_json),
    mediaEnabled: row.media_enabled !== 0,
    allowWorkflowTriggers: row.allow_workflow_triggers === 1,
    allowedWorkflowIds: parseJsonArray<string>(row.allowed_workflow_ids_json),
    enabled: row.enabled === 1,
    status: row.status,
    lastError: row.last_error,
    lastActivityAt: row.last_activity_at,
    createdAt: row.created_at,
  };
}

export function mapVaultItemRow(row: VaultItemRow): VaultItem {
  return {
    id: row.id,
    label: row.label,
    itemType: row.item_type ?? "login",
    username: row.username,
    domain: row.domain,
    notes: row.notes,
    allowedAgentIds: parseAllowedAgentIds(row.allowed_agent_ids_json),
    hasSecret: Boolean(row.encrypted_secret),
    hasTotp: Boolean(row.encrypted_totp_secret),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapHostedSiteRow(row: HostedSiteRow): HostedSite {
  return {
    id: row.id,
    name: row.name,
    localPort: row.local_port,
    directoryPath: row.directory_path,
    agentId: row.agent_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface MeetingNoteRow {
  id: string;
  agent_id: string;
  thread_id: string | null;
  title: string;
  duration_seconds: number;
  transcript: string;
  summary: string;
  action_items_json: string;
  markdown_path: string | null;
  memory_id: string | null;
  audio_sources_json: string;
  created_at: string;
}

export function mapMeetingNoteRow(row: MeetingNoteRow): import("@sapbot/contracts").MeetingNoteRecord {
  const sources = parseJsonArray<"microphone" | "system">(row.audio_sources_json);
  return {
    id: row.id,
    agentId: row.agent_id,
    threadId: row.thread_id ?? null,
    title: row.title,
    durationSeconds: Number(row.duration_seconds ?? 0),
    transcript: row.transcript ?? "",
    summary: row.summary ?? "",
    actionItems: parseJsonArray<string>(row.action_items_json),
    markdownPath: row.markdown_path ?? null,
    memoryId: row.memory_id ?? null,
    audioSources: sources.length > 0 ? sources : ["microphone"],
    createdAt: row.created_at,
  };
}
