import { z } from "zod";
import { AnyProviderIdSchema } from "./providers";
import { detectSystemTimezone, isValidDailyBriefTimezone } from "./timezones";

function stripDefaultsToPatch<T extends z.ZodRawShape>(
  schema: z.ZodObject<T>,
): z.ZodType<Partial<z.infer<z.ZodObject<T>>>> {
  const nextShape: Record<string, z.ZodTypeAny> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    let inner: z.ZodTypeAny = field as z.ZodTypeAny;
    while (inner instanceof z.ZodDefault) {
      inner = inner.removeDefault() as z.ZodTypeAny;
    }
    nextShape[key] = inner.optional();
  }
  return z.object(nextShape) as unknown as z.ZodType<Partial<z.infer<z.ZodObject<T>>>>;
}

export const AgentStatusSchema = z.enum(["idle", "running", "error"]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const PermissionModeSchema = z.enum(["workspace-only", "ask", "full-access", "turbo"]);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

/** True when a permission mode grants autonomous execution beyond workspace-only/ask. */
export function isAutonomousPermissionMode(mode?: PermissionMode | null): boolean {
  return mode === "full-access" || mode === "turbo";
}

/**
 * True when Turbo auto-approval applies (via per-agent `"turbo"` or Global Turbo setting),
 * while refusing escalation on tool-disabled / guest turns.
 */
export function isTurboModeActive(
  agentPermissionMode?: PermissionMode | null,
  globalTurboModeEnabled?: boolean | null,
  options?: { disableTools?: boolean; isGuest?: boolean },
): boolean {
  if (options?.disableTools || options?.isGuest) return false;
  if (agentPermissionMode === "turbo") return true;
  return Boolean(globalTurboModeEnabled);
}

export const EffectivePermissionSourceSchema = z.enum([
  "global-turbo",
  "agent-setting",
  "guest-restricted",
  "tools-disabled",
]);
export type EffectivePermissionSource = z.infer<typeof EffectivePermissionSourceSchema>;

export interface EffectivePermissionDetails {
  effectiveMode: PermissionMode;
  configuredMode: PermissionMode;
  source: EffectivePermissionSource;
}

/**
 * Resolves the effective runtime permission mode AND the reason/source why it applies.
 */
export function resolveEffectivePermissionDetails(
  agent: Pick<Agent, "permissionMode">,
  serverSettings?: Pick<ServerSettings, "globalTurboModeEnabled"> | null,
  options?: { disableTools?: boolean; isGuest?: boolean },
): EffectivePermissionDetails {
  const configuredMode = agent.permissionMode;
  if (options?.disableTools) {
    return { effectiveMode: "ask", configuredMode, source: "tools-disabled" };
  }
  if (options?.isGuest) {
    return { effectiveMode: "ask", configuredMode, source: "guest-restricted" };
  }
  if (serverSettings?.globalTurboModeEnabled && configuredMode !== "turbo") {
    return { effectiveMode: "turbo", configuredMode, source: "global-turbo" };
  }
  return { effectiveMode: configuredMode, configuredMode, source: "agent-setting" };
}

/**
 * Resolves runtime Agent permissions for a turn:
 * clamps guest / tool-disabled turns to `"ask"`, or applies Global Turbo when enabled.
 */
export function resolveEffectiveTurnAgent(
  agent: Agent,
  serverSettings?: Pick<ServerSettings, "globalTurboModeEnabled"> | null,
  options?: { disableTools?: boolean; isGuest?: boolean },
): Agent {
  const resolved = resolveEffectivePermissionDetails(agent, serverSettings, options);
  if (resolved.source === "tools-disabled" || resolved.source === "guest-restricted") {
    return {
      ...agent,
      permissionMode: "ask",
      allowedFolders: [],
      computerUse: false,
      allowAutomation: false,
    };
  }
  if (resolved.effectiveMode !== agent.permissionMode) {
    return { ...agent, permissionMode: resolved.effectiveMode };
  }
  return agent;
}

export const AccountSelectionReasonSchema = z.enum([
  "preferred-healthy",
  "active-healthy",
  "round-robin",
  "quota-failover",
  "cooldown-failover",
  "fallback-limited",
  "legacy-credential",
  "none",
]);
export type AccountSelectionReason = z.infer<typeof AccountSelectionReasonSchema>;

export const ExecutionSandboxSchema = z.enum(["host", "docker"]);
export type ExecutionSandbox = z.infer<typeof ExecutionSandboxSchema>;

export const AvatarAccentSchema = z.enum(["emerald", "violet", "sky", "amber", "rose", "cyan"]);
export type AvatarAccent = z.infer<typeof AvatarAccentSchema>;

export const BotShapeSchema = z.enum([
  "bulat",
  "squircle",
  "heksagon",
  "segitiga",
  "awan",
  "kubah",
  "kapsul",
  "perisai",
  "berlian",
  "antena",
]);
export type BotShape = z.infer<typeof BotShapeSchema>;

export interface BotShapeMeta {
  readonly id: BotShape;
  readonly label: string;
  readonly labelId: string;
  readonly isDefault?: boolean;
}

export const BOT_SHAPES: readonly BotShapeMeta[] = [
  { id: "bulat", label: "Round", labelId: "Bulat", isDefault: true },
  { id: "squircle", label: "Squircle", labelId: "Squircle" },
  { id: "heksagon", label: "Hexagon", labelId: "Heksagon" },
  { id: "segitiga", label: "Triangle", labelId: "Segitiga" },
  { id: "awan", label: "Cloud", labelId: "Awan" },
  { id: "kubah", label: "Arch", labelId: "Kubah" },
  { id: "kapsul", label: "Capsule", labelId: "Kapsul" },
  { id: "perisai", label: "Shield", labelId: "Perisai" },
  { id: "berlian", label: "Diamond", labelId: "Berlian" },
  { id: "antena", label: "Antenna", labelId: "Antena" },
] as const;

export interface BotColorPreset {
  readonly name: string;
  readonly nameId: string;
  readonly hex: string;
  readonly group: "neutral" | "dark" | "blue" | "vivid";
}

export const BOT_COLOR_PRESETS: readonly BotColorPreset[] = [
  // White & Neutrals
  { name: "Snow White", nameId: "Putih Salju", hex: "#F8FAFC", group: "neutral" },
  { name: "Warm White", nameId: "Putih Krem", hex: "#EAE6DF", group: "neutral" },
  { name: "Silver Mist", nameId: "Abu Perak", hex: "#CBD5E1", group: "neutral" },
  { name: "Cool Slate", nameId: "Abu Slate", hex: "#64748B", group: "neutral" },
  // Dark / Near-Black ("Agak Hitam")
  { name: "Charcoal Matte", nameId: "Arang Matte", hex: "#33394F", group: "dark" },
  { name: "Near Black", nameId: "Agak Hitam", hex: "#262B3D", group: "dark" },
  { name: "Obsidian Matte", nameId: "Obsidian", hex: "#161925", group: "dark" },
  { name: "Deep Ink", nameId: "Hitam Pekat", hex: "#0D0F17", group: "dark" },
  // Blue Spectrum
  { name: "Ice Blue", nameId: "Biru Es", hex: "#60A5FA", group: "blue" },
  { name: "Sky Blue", nameId: "Biru Langit", hex: "#3B9EFF", group: "blue" },
  { name: "Cobalt Blue", nameId: "Biru Kobalt", hex: "#4B5BFF", group: "blue" },
  { name: "Royal Blue", nameId: "Biru Royal", hex: "#2563EB", group: "blue" },
  { name: "Navy Blue", nameId: "Biru Navy", hex: "#1E3A8A", group: "blue" },
  // Vivid & Expressive
  { name: "Aqua Cyan", nameId: "Tosca Cyan", hex: "#29E0D4", group: "vivid" },
  { name: "Fresh Mint", nameId: "Hijau Mint", hex: "#2CE58B", group: "vivid" },
  { name: "Lime Pop", nameId: "Lime", hex: "#A3E635", group: "vivid" },
  { name: "Sun Gold", nameId: "Kuning Emas", hex: "#FACC15", group: "vivid" },
  { name: "Amber Pop", nameId: "Oranye Amber", hex: "#FF9829", group: "vivid" },
  { name: "Coral Red", nameId: "Merah Coral", hex: "#FF5468", group: "vivid" },
  { name: "Vivid Rose", nameId: "Pink Rose", hex: "#FF4D8D", group: "vivid" },
  { name: "Bright Violet", nameId: "Ungu Violet", hex: "#A67BFF", group: "vivid" },
] as const;

export function isDarkBotHex(hex: string): boolean {
  const cleaned = hex.trim().replace(/^#/, "");
  const normalized =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return false;
  }
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 132;
}

export const ReasoningEffortSchema = z.enum([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
]);
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const BusyMessageModeSchema = z.enum(["default", "queue", "steer"]);
export type BusyMessageMode = z.infer<typeof BusyMessageModeSchema>;

export const BackupModelChoiceSchema = z.object({
  providerId: AnyProviderIdSchema,
  model: z.string().min(1),
});
export type BackupModelChoice = z.infer<typeof BackupModelChoiceSchema>;

export const RuntimeHostTargetSchema = z.enum(["local", "vps", "mac-node"]);
export type RuntimeHostTarget = z.infer<typeof RuntimeHostTargetSchema>;

export const RuntimeActionCategorySchema = z.enum([
  "read",
  "write",
  "exec",
  "browser",
  "automation",
  "delegation",
  "secret",
  "spend",
  "production",
  "authority",
  "destructive",
  "external",
]);
export type RuntimeActionCategory = z.infer<typeof RuntimeActionCategorySchema>;

export const ToolRiskTierSchema = z.enum(["read", "write", "destructive"]);
export type ToolRiskTier = z.infer<typeof ToolRiskTierSchema>;

export const MandateApprovalCategorySchema = z.enum([
  "secret",
  "spend",
  "production",
  "authority",
  "destructive",
  "external",
]);
export type MandateApprovalCategory = z.infer<typeof MandateApprovalCategorySchema>;

export const AgentRuntimePolicySchema = z.object({
  allowedHosts: z.array(RuntimeHostTargetSchema).default([]),
  toolAllowlist: z.array(z.string().trim().min(1).max(120)).default([]),
  toolDenylist: z.array(z.string().trim().min(1).max(120)).default([]),
  allowedActionCategories: z.array(RuntimeActionCategorySchema).default([]),
  approvalRequiredActionCategories: z.array(MandateApprovalCategorySchema).default([]),
  approvalRequiredTools: z.array(z.string().trim().min(1).max(120)).default([]),
  enforcePathScopeOnFullAccess: z.boolean().default(false),
  writableFolders: z.array(z.string().trim().min(1).max(500)).default([]),
});
export type AgentRuntimePolicy = z.infer<typeof AgentRuntimePolicySchema>;

export const GoalStatusSchema = z.enum(["active", "paused", "achieved"]);
export type GoalStatus = z.infer<typeof GoalStatusSchema>;

export const GoalPrioritySchema = z.enum(["high", "medium", "low"]);
export type GoalPriority = z.infer<typeof GoalPrioritySchema>;

export const GoalItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).default(""),
  status: GoalStatusSchema.default("active"),
  priority: GoalPrioritySchema.default("medium"),
  parentGoalId: z.string().nullable().default(null),
});
export type GoalItem = z.infer<typeof GoalItemSchema>;

export const BudgetUtilizationSchema = z.object({
  periodMonth: z.string(),
  spentUsd: z.number().nonnegative(),
  limitUsd: z.number().nonnegative(),
  percentUsed: z.number().nonnegative(),
  warnPercent: z.number().min(1).max(100),
  hardStopEnabled: z.boolean(),
  status: z.enum(["ok", "warning", "exceeded", "unlimited"]),
});
export type BudgetUtilization = z.infer<typeof BudgetUtilizationSchema>;

export const CrossAgentActivityAccessSchema = z.enum(["full", "progress-only", "off"]);
export type CrossAgentActivityAccess = z.infer<typeof CrossAgentActivityAccessSchema>;

export const AgentSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  role: z.string().trim().max(160),
  description: z.string().trim().max(500).default(""),
  accent: AvatarAccentSchema,
  avatarShape: BotShapeSchema.default("bulat"),
  providerId: AnyProviderIdSchema,
  model: z.string().trim().max(160),
  preferredAccountId: z.string().nullable().default(null),
  reasoningEffort: ReasoningEffortSchema.default("medium"),
  fastMode: z.boolean().default(false),
  ultrafast: z.boolean().default(false),
  chatColor: z.string().nullable().default(null),
  chatColorLight: z.string().nullable().default(null),
  systemPrompt: z.string().max(16_000),
  mandatePolicy: z.string().max(8_000).optional(),
  systemPromptLocked: z.boolean().optional(),
  workspacePath: z.string().min(1),
  permissionMode: PermissionModeSchema,
  crossAgentActivityAccess: CrossAgentActivityAccessSchema.optional(),
  executionSandbox: ExecutionSandboxSchema.default("host"),
  computerUse: z.boolean().default(false),
  allowAutomation: z.boolean().default(true),
  allowNewChat: z.boolean().default(true),
  quickAcknowledgement: z.boolean().default(true),
  busyMessageMode: BusyMessageModeSchema.default("default"),
  browserProfile: z.string().default("shared"),
  notificationLevel: z.enum(["default", "all", "mentions", "muted"]).default("default"),
  backupModels: z.array(BackupModelChoiceSchema).default([]),
  backupModelsAutomatic: z.boolean().default(true),
  allowedFolders: z.array(z.string()).default([]),
  excludedFolders: z.array(z.string()).default([]),
  pinned: z.boolean().default(false),
  hidden: z.boolean().default(false),
  muted: z.boolean().default(false),
  maxTurnsPerHour: z.number().int().min(0).max(500).default(0),
  dailyBudgetUsd: z.number().min(0).max(1_000_000).optional(),
  monthlyBudgetUsd: z.number().min(0).max(1_000_000).default(0),
  budgetWarnPercent: z.number().min(1).max(100).default(80),
  budgetHardStopEnabled: z.boolean().default(false),
  parentAgentId: z.string().nullable().default(null),
  goals: z.array(GoalItemSchema).max(12).default([]),
  status: AgentStatusSchema,
  activeThreadId: z.string().nullable(),
  customCommand: z.string().max(500).nullable(),
  runtimePolicy: AgentRuntimePolicySchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Agent = z.infer<typeof AgentSchema>;

export const CreateAgentInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.string().trim().max(160).default(""),
  description: z.string().trim().max(500).optional(),
  accent: AvatarAccentSchema.default("emerald"),
  avatarShape: BotShapeSchema.optional(),
  chatColor: z.string().nullable().optional(),
  chatColorLight: z.string().nullable().optional(),
  providerId: AnyProviderIdSchema.optional(),
  model: z.string().trim().max(160).optional(),
  preferredAccountId: z.string().nullable().optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  systemPrompt: z.string().max(16_000).default(""),
  mandatePolicy: z.string().max(8_000).optional(),
  systemPromptLocked: z.boolean().optional(),
  workspacePath: z.string().trim().min(1).max(500).optional(),
  permissionMode: PermissionModeSchema.default("full-access"),
  crossAgentActivityAccess: CrossAgentActivityAccessSchema.optional(),
  executionSandbox: ExecutionSandboxSchema.optional(),
  dailyBudgetUsd: z.number().min(0).max(1_000_000).optional(),
  monthlyBudgetUsd: z.number().min(0).max(1_000_000).optional(),
  budgetWarnPercent: z.number().min(1).max(100).optional(),
  budgetHardStopEnabled: z.boolean().optional(),
  parentAgentId: z.string().nullable().optional(),
  goals: z.array(GoalItemSchema).max(12).optional(),
  customCommand: z.string().max(500).nullable().optional(),
  runtimePolicy: AgentRuntimePolicySchema.optional(),
});
export type CreateAgentInput = z.infer<typeof CreateAgentInputSchema>;

export const UpdateAgentInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(80).optional(),
  role: z.string().trim().max(160).optional(),
  description: z.string().trim().max(500).optional(),
  accent: AvatarAccentSchema.optional(),
  avatarShape: BotShapeSchema.optional(),
  providerId: AnyProviderIdSchema.optional(),
  model: z.string().trim().max(160).optional(),
  preferredAccountId: z.string().nullable().optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  fastMode: z.boolean().optional(),
  ultrafast: z.boolean().optional(),
  chatColor: z.string().nullable().optional(),
  chatColorLight: z.string().nullable().optional(),
  systemPrompt: z.string().max(16_000).optional(),
  mandatePolicy: z.string().max(8_000).optional(),
  systemPromptLocked: z.boolean().optional(),
  permissionMode: PermissionModeSchema.optional(),
  crossAgentActivityAccess: CrossAgentActivityAccessSchema.optional(),
  executionSandbox: ExecutionSandboxSchema.optional(),
  computerUse: z.boolean().optional(),
  allowAutomation: z.boolean().optional(),
  allowNewChat: z.boolean().optional(),
  quickAcknowledgement: z.boolean().optional(),
  busyMessageMode: BusyMessageModeSchema.optional(),
  browserProfile: z.string().optional(),
  notificationLevel: z.enum(["default", "all", "mentions", "muted"]).optional(),
  backupModels: z.array(BackupModelChoiceSchema).optional(),
  backupModelsAutomatic: z.boolean().optional(),
  allowedFolders: z.array(z.string()).optional(),
  excludedFolders: z.array(z.string()).optional(),
  pinned: z.boolean().optional(),
  hidden: z.boolean().optional(),
  muted: z.boolean().optional(),
  maxTurnsPerHour: z.number().int().min(0).max(500).optional(),
  dailyBudgetUsd: z.number().min(0).max(1_000_000).optional(),
  monthlyBudgetUsd: z.number().min(0).max(1_000_000).optional(),
  budgetWarnPercent: z.number().min(1).max(100).optional(),
  budgetHardStopEnabled: z.boolean().optional(),
  parentAgentId: z.string().nullable().optional(),
  goals: z.array(GoalItemSchema).max(12).optional(),
  customCommand: z.string().max(500).nullable().optional(),
  runtimePolicy: AgentRuntimePolicySchema.optional(),
});
export type UpdateAgentInput = z.infer<typeof UpdateAgentInputSchema>;

export const DEFAULT_COMPACT_WINDOW_TOKENS = 200_000;

export const ThreadSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  title: z.string().trim().min(1).max(160),
  parentThreadId: z.string().nullable().default(null),
  compactedSummary: z.string().default(""),
  tokenCount: z.number().int().nonnegative().default(0),
  contextLimit: z.number().int().positive().default(DEFAULT_COMPACT_WINDOW_TOKENS),
  isHidden: z.boolean().default(false),
  isPinned: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Thread = z.infer<typeof ThreadSchema>;

export const ToolCallRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  input: z.string().optional(),
  output: z.string().optional(),
  status: z.enum(["running", "completed", "error"]),
});
export type ToolCallRecord = z.infer<typeof ToolCallRecordSchema>;

export const AttachmentRefSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
});
export type AttachmentRef = z.infer<typeof AttachmentRefSchema>;

export const MessageRoleSchema = z.enum(["user", "assistant", "system"]);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

export const MessageStatusSchema = z.enum(["streaming", "completed", "interrupted", "error"]);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

export const MessageBlockSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string(),
    type: z.literal("html"),
    title: z.string().default("Visual"),
    html: z.string(),
    height: z.number().int().min(120).max(1600).default(360),
  }),
  z.object({
    id: z.string(),
    type: z.literal("interaction_summary"),
    kind: z.string(),
    title: z.string(),
    summary: z.string(),
    data: z.record(z.string(), z.unknown()).default({}),
  }),
]);
export type MessageBlock = z.infer<typeof MessageBlockSchema>;

export const MessageSchema = z.object({
  replyToMessageId: z.string().optional(),
  id: z.string().min(1),
  threadId: z.string().min(1),
  agentId: z.string().min(1),
  role: MessageRoleSchema,
  status: MessageStatusSchema,
  content: z.string(),
  reasoning: z.string(),
  toolCalls: z.array(ToolCallRecordSchema),
  attachments: z.array(AttachmentRefSchema),
  blocks: z.array(MessageBlockSchema).default([]),
  pinned: z.boolean().default(false),
  reactions: z.record(z.string(), z.array(z.string())).default({}),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Message = z.infer<typeof MessageSchema>;

export const QueueStatusSchema = z.enum(["queued", "running", "completed", "cancelled", "failed"]);
export type QueueStatus = z.infer<typeof QueueStatusSchema>;

export const QueueItemSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  threadId: z.string().min(1),
  prompt: z.string().min(1),
  attachments: z.array(AttachmentRefSchema),
  status: QueueStatusSchema,
  position: z.number().int().nonnegative(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

export const SendMessageInputSchema = z.object({
  operationId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{8,128}$/)
    .optional(),
  separateTurn: z.boolean().optional(),
  agentId: z.string().min(1),
  threadId: z.string().min(1).optional(),
  prompt: z.string().trim().min(1).max(100_000),
  attachmentPaths: z.array(z.string().min(1)).max(10).default([]),
  voiceTurn: z.boolean().optional(),
  overrideProviderId: AnyProviderIdSchema.nullable().optional(),
  overrideModel: z.string().trim().max(160).nullable().optional(),
  overrideReasoningEffort: ReasoningEffortSchema.nullable().optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageInputSchema>;

export const ProviderAvailabilitySchema = z.object({
  id: AnyProviderIdSchema,
  displayName: z.string(),
  transport: z.enum(["cli", "acp", "openai-api", "anthropic-api"]),
  available: z.boolean(),
  configured: z.boolean(),
  binaryPath: z.string().nullable(),
  version: z.string().nullable(),
  models: z.array(z.string()),
  modelLabels: z.record(z.string(), z.string()).optional(),
  modelBadges: z.record(z.string(), z.enum(["new"])).optional(),
  modelSource: z.enum(["live", "cache", "catalog"]).optional(),
  detectedModels: z.array(z.string()).optional(),
  modelsUpdatedAt: z.string().nullable().optional(),
  note: z.string().nullable(),
  compatibilityStatus: z.enum(["supported", "graceful", "unsupported", "broken", "unknown"]).optional(),
  compatibilityNote: z.string().nullable().optional(),
  authMethod: z.enum(["subscription", "api-key", "cli", "local", "none"]).optional(),
  accountLabel: z.string().nullable().optional(),
  isCustom: z.boolean().optional(),
  customKind: z.enum(["openai-compatible", "acp"]).optional(),
  defaultModel: z.string().optional(),
  defaultBaseUrl: z.string().nullable().optional(),
  envKeyName: z.string().nullable().optional(),
  supportsCustomBaseUrl: z.boolean().optional(),
  activeAccountId: z.string().nullable().optional(),
  activeAccountEmail: z.string().nullable().optional(),
  activeAccountLabel: z.string().nullable().optional(),
  accountCount: z.number().int().nonnegative().optional(),
  supportsManagedInstall: z.boolean().optional(),
  supportsMultiAccountOAuth: z.boolean().optional(),
  headlessAuthSupported: z.boolean().optional(),
  authStrategy: z.enum(["browser", "acp", "device", "api-key", "free-or-key", "local", "custom"]).optional(),
  noAuthRequired: z.boolean().optional(),
});
export type ProviderAvailability = z.infer<typeof ProviderAvailabilitySchema>;

export const ProviderCredentialInputSchema = z.object({
  providerId: AnyProviderIdSchema,
  apiKey: z.string().max(1_000).optional(),
  baseUrl: z.string().max(500).optional(),
  defaultModel: z.string().max(160).optional(),
});
export type ProviderCredentialInput = z.infer<typeof ProviderCredentialInputSchema>;

export const ProviderCredentialSummarySchema = z.object({
  providerId: AnyProviderIdSchema,
  hasApiKey: z.boolean(),
  baseUrl: z.string().nullable(),
  defaultModel: z.string().nullable(),
});
export type ProviderCredentialSummary = z.infer<typeof ProviderCredentialSummarySchema>;

export const MemoryScopeSchema = z.enum(["private", "channel", "shared-agent", "shared-global"]);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

export const MemoryTypeSchema = z.enum(["user_profile", "episodic", "semantic", "procedural"]);
export type MemoryType = z.infer<typeof MemoryTypeSchema>;

export const MemoryItemSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  content: z.string().min(1).max(4_000),
  tags: z.array(z.string()),
  scope: MemoryScopeSchema.optional(),
  channelId: z.string().nullable().optional(),
  threadId: z.string().nullable().optional(),
  sharedWithChannels: z.array(z.string()).optional(),
  sharedWithAgents: z.array(z.string()).optional(),
  needsReview: z.boolean().optional(),
  memoryType: MemoryTypeSchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
  validUntil: z.string().nullable().optional(),
  supersedesId: z.string().nullable().optional(),
  supersededById: z.string().nullable().optional(),
  sourceRef: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MemoryItem = z.infer<typeof MemoryItemSchema>;

export const CreateMemoryInputSchema = z.object({
  agentId: z.string().min(1),
  content: z.string().trim().min(1).max(4_000),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  scope: MemoryScopeSchema.optional(),
  channelId: z.string().nullable().optional(),
  threadId: z.string().nullable().optional(),
  sharedWithChannels: z.array(z.string().trim().min(1)).max(50).optional(),
  sharedWithAgents: z.array(z.string().trim().min(1)).max(50).optional(),
  needsReview: z.boolean().optional(),
  memoryType: MemoryTypeSchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
  validUntil: z.string().nullable().optional(),
  supersedesId: z.string().nullable().optional(),
  supersedesIds: z.array(z.string().min(1)).max(100).optional(),
  sourceRef: z.string().trim().max(500).nullable().optional(),
});
export type CreateMemoryInput = z.infer<typeof CreateMemoryInputSchema>;

export const MemoryCorrectionApplyModeSchema = z.enum(["project-only", "global-preference", "one-time"]);
export type MemoryCorrectionApplyMode = z.infer<typeof MemoryCorrectionApplyModeSchema>;

export const MemoryCorrectionPreviewInputSchema = z.object({
  mode: MemoryCorrectionApplyModeSchema.optional(),
  agentId: z.string().min(1),
  newContent: z.string().trim().min(1).max(4_000),
  scope: MemoryScopeSchema.optional(),
  channelId: z.string().nullable().optional(),
  threadId: z.string().nullable().optional(),
});
export type MemoryCorrectionPreviewInput = z.infer<typeof MemoryCorrectionPreviewInputSchema>;

export const MemoryCorrectionApplyInputSchema = MemoryCorrectionPreviewInputSchema.extend({
  expectedRevision: z.string().length(64).optional(),
  mode: MemoryCorrectionApplyModeSchema,
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
});
export type MemoryCorrectionApplyInput = z.infer<typeof MemoryCorrectionApplyInputSchema>;

export const MemoryCorrectionRoutineImpactSchema = z.object({
  routineId: z.string(),
  name: z.string(),
  agentId: z.string(),
  matchedTerms: z.array(z.string()),
  autoRescheduled: z.literal(false),
});
export type MemoryCorrectionRoutineImpact = z.infer<typeof MemoryCorrectionRoutineImpactSchema>;

export const MemoryCorrectionImpactPreviewSchema = z.object({
  revision: z.string(),
  retainedAgentIds: z.array(z.string()),
  retainedChannelIds: z.array(z.string()),
  removedAgentIds: z.array(z.string()),
  removedChannelIds: z.array(z.string()),
  hasImpact: z.boolean(),
  subject: z.string().nullable(),
  proposedValue: z.string().nullable(),
  targetScope: MemoryScopeSchema,
  targetChannelId: z.string().nullable(),
  targetThreadId: z.string().nullable(),
  affectedMemories: z.array(
    z.object({
      id: z.string(),
      content: z.string(),
      scope: MemoryScopeSchema,
      channelId: z.string().nullable(),
      threadId: z.string().nullable(),
      agentId: z.string(),
    }),
  ),
  readerAgentIds: z.array(z.string()),
  potentiallyAffectedRoutines: z.array(MemoryCorrectionRoutineImpactSchema),
  recommendedModes: z.array(MemoryCorrectionApplyModeSchema),
});
export type MemoryCorrectionImpactPreview = z.infer<typeof MemoryCorrectionImpactPreviewSchema>;

export const MemoryCorrectionApplyResultSchema = z.object({
  mode: MemoryCorrectionApplyModeSchema,
  applied: z.boolean(),
  createdMemory: MemoryItemSchema.nullable(),
  supersededMemoryIds: z.array(z.string()),
});
export type MemoryCorrectionApplyResult = z.infer<typeof MemoryCorrectionApplyResultSchema>;

export const ShareMemoryInputSchema = z.object({
  memoryId: z.string().min(1),
  scope: MemoryScopeSchema.optional(),
  sharedWithChannels: z.array(z.string().trim().min(1)).max(50).optional(),
  sharedWithAgents: z.array(z.string().trim().min(1)).max(50).optional(),
  markReviewed: z.boolean().default(true),
});
export type ShareMemoryInput = z.infer<typeof ShareMemoryInputSchema>;

export const RevokeMemoryShareInputSchema = z.object({
  memoryId: z.string().min(1),
  channelId: z.string().trim().min(1).optional(),
  agentId: z.string().trim().min(1).optional(),
  resetToOrigin: z.boolean().default(false),
});
export type RevokeMemoryShareInput = z.infer<typeof RevokeMemoryShareInputSchema>;

export const MemoryAccessPreviewSchema = z.object({
  memoryId: z.string().min(1),
  ownerAgentId: z.string().min(1),
  scope: MemoryScopeSchema,
  originChannelId: z.string().nullable(),
  originThreadId: z.string().nullable(),
  sharedWithChannels: z.array(z.string()),
  sharedWithAgents: z.array(z.string()),
  accessibleChannelIds: z.array(z.string()),
  accessibleAgentIds: z.array(z.string()),
  visibleInOwnerPrivateThreads: z.boolean(),
  needsReview: z.boolean(),
});
export type MemoryAccessPreview = z.infer<typeof MemoryAccessPreviewSchema>;

// ---- Knowledge Layers & Obsidian Sync Governance (SETUP-06) ----

export const KnowledgeLayerKindSchema = z.enum([
  "agent_memory",
  "knowledge_base",
  "operational_data",
  "secrets",
]);
export type KnowledgeLayerKind = z.infer<typeof KnowledgeLayerKindSchema>;

export const KnowledgeHostAuthoritySchema = z.enum(["vps", "mac", "local"]);
export type KnowledgeHostAuthority = z.infer<typeof KnowledgeHostAuthoritySchema>;

export const KnowledgeSharingPolicySchema = z.enum(["channel-isolated", "owner-curated", "shared-org"]);
export type KnowledgeSharingPolicy = z.infer<typeof KnowledgeSharingPolicySchema>;

export const KnowledgeConflictPolicySchema = z.enum([
  "manual-review",
  "halt-sync",
  "keep-primary-flag-secondary",
]);
export type KnowledgeConflictPolicy = z.infer<typeof KnowledgeConflictPolicySchema>;

export const KnowledgeSyncConfigSchema = z.object({
  obsidianVaultPath: z.string().max(500).nullable().default(null),
  primaryAuthorityHost: KnowledgeHostAuthoritySchema.default("vps"),
  backupTargetPath: z.string().max(500).nullable().default(null),
  sharingPolicy: KnowledgeSharingPolicySchema.default("channel-isolated"),
  twoWaySyncEnabled: z.boolean().default(false),
  conflictPolicy: KnowledgeConflictPolicySchema.default("manual-review"),
  updatedAt: z.string().optional(),
});
export type KnowledgeSyncConfig = z.infer<typeof KnowledgeSyncConfigSchema>;

export const UpdateKnowledgeSyncConfigInputSchema = stripDefaultsToPatch(KnowledgeSyncConfigSchema);
export type UpdateKnowledgeSyncConfigInput = z.infer<typeof UpdateKnowledgeSyncConfigInputSchema>;

export const KnowledgeSyncConflictSchema = z.object({
  id: z.string(),
  relativePath: z.string(),
  primaryHash: z.string(),
  secondaryHash: z.string(),
  primaryModifiedAt: z.string().nullable(),
  secondaryModifiedAt: z.string().nullable(),
  status: z.enum(["open", "resolved_keep_primary", "resolved_keep_secondary", "dismissed"]),
  detectedAt: z.string(),
  resolvedAt: z.string().nullable().default(null),
});
export type KnowledgeSyncConflict = z.infer<typeof KnowledgeSyncConflictSchema>;

export const KnowledgeLayerDescriptorSchema = z.object({
  layer: KnowledgeLayerKindSchema,
  label: z.string(),
  storageLocation: z.string(),
  syncMode: z.string(),
  isolationRule: z.string(),
  itemCount: z.number().int().nonnegative(),
});
export type KnowledgeLayerDescriptor = z.infer<typeof KnowledgeLayerDescriptorSchema>;

export const KnowledgeArchitectureSummarySchema = z.object({
  config: KnowledgeSyncConfigSchema,
  layers: z.array(KnowledgeLayerDescriptorSchema),
  conflicts: z.array(KnowledgeSyncConflictSchema),
  syncHalted: z.boolean(),
});
export type KnowledgeArchitectureSummary = z.infer<typeof KnowledgeArchitectureSummarySchema>;

// ---- Wave 18B: Document & Knowledge Base RAG Indexing ----

export const KnowledgeSourceKindSchema = z.enum(["obsidian", "shared", "workspace"]);
export type KnowledgeSourceKind = z.infer<typeof KnowledgeSourceKindSchema>;

export const KnowledgeRagStatusSchema = z.object({
  totalDocuments: z.number().int().nonnegative(),
  totalChunks: z.number().int().nonnegative(),
  bySource: z.record(z.string(), z.number().int().nonnegative()).default({}),
  lastIndexedAt: z.string().nullable().default(null),
  obsidianConfigured: z.boolean().default(false),
  sharedRoot: z.string(),
});
export type KnowledgeRagStatus = z.infer<typeof KnowledgeRagStatusSchema>;

export const KnowledgeRagIndexResultSchema = z.object({
  scannedFiles: z.number().int().nonnegative(),
  indexedFiles: z.number().int().nonnegative(),
  unchangedFiles: z.number().int().nonnegative(),
  removedFiles: z.number().int().nonnegative(),
  totalChunksIndexed: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  truncated: z.boolean().default(false),
  skippedOverflowFiles: z.number().int().nonnegative().default(0),
  skippedUnsupportedCount: z.number().int().nonnegative().default(0),
  skippedUnsupportedByExt: z.record(z.string(), z.number().int().nonnegative()).default({}),
  warnings: z.array(z.string()).default([]),
  status: KnowledgeRagStatusSchema,
});
export type KnowledgeRagIndexResult = z.infer<typeof KnowledgeRagIndexResultSchema>;

export const KnowledgeSearchHitSchema = z.object({
  chunkId: z.string(),
  documentId: z.string(),
  sourceKind: KnowledgeSourceKindSchema,
  filePath: z.string(),
  relativePath: z.string(),
  title: z.string(),
  heading: z.string(),
  lineStart: z.number().int().positive(),
  lineEnd: z.number().int().positive(),
  excerpt: z.string(),
  citation: z.string(),
  score: z.number(),
  searchMode: z.enum(["hybrid", "bm25", "vector"]),
  bm25Score: z.number().optional(),
  vectorScore: z.number().optional(),
});
export type KnowledgeSearchHit = z.infer<typeof KnowledgeSearchHitSchema>;

export const KnowledgeSyncScanResultSchema = z.object({
  scannedFiles: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  copiedToBackup: z.number().int().nonnegative(),
  copiedFromBackup: z.number().int().nonnegative(),
  newConflicts: z.number().int().nonnegative(),
  openConflicts: z.number().int().nonnegative(),
  syncHalted: z.boolean(),
  warnings: z.array(z.string()),
  conflicts: z.array(KnowledgeSyncConflictSchema),
});
export type KnowledgeSyncScanResult = z.infer<typeof KnowledgeSyncScanResultSchema>;

export const ResolveKnowledgeConflictInputSchema = z.object({
  conflictId: z.string().min(1),
  resolution: z.enum(["keep_primary", "keep_secondary", "dismiss"]),
});
export type ResolveKnowledgeConflictInput = z.infer<typeof ResolveKnowledgeConflictInputSchema>;

export const WorkspaceFileEntrySchema = z.object({
  name: z.string(),
  relativePath: z.string(),
  isDirectory: z.boolean(),
  sizeBytes: z.number().int().nonnegative(),
  modifiedAt: z.string(),
});
export type WorkspaceFileEntry = z.infer<typeof WorkspaceFileEntrySchema>;

export const SkillSummarySchema = z.object({
  name: z.string(),
  description: z.string(),
  path: z.string(),
  scope: z.enum(["agent", "shared"]),
  archived: z.boolean().optional(),
  slug: z.string().optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  bundledFileCount: z.number().int().nonnegative().optional(),
});
export type SkillSummary = z.infer<typeof SkillSummarySchema>;

export const SkillOverlapPairSchema = z.object({
  leftPath: z.string().min(1),
  rightPath: z.string().min(1),
  leftName: z.string(),
  rightName: z.string(),
  leftSlug: z.string(),
  rightSlug: z.string(),
  overlapPercent: z.number().min(0).max(100),
  reason: z.string(),
});
export type SkillOverlapPair = z.infer<typeof SkillOverlapPairSchema>;

export const SkillMergePreviewSchema = z.object({
  keepPath: z.string().min(1),
  archivePath: z.string().min(1),
  keepName: z.string(),
  archiveName: z.string(),
  overlapPercent: z.number().min(0).max(100),
  keepPinned: z.boolean(),
  archivePinned: z.boolean(),
  archiveUsedByRoutine: z.boolean(),
  canArchive: z.boolean(),
  blockReason: z.string().nullable(),
  diffLines: z.array(z.string()),
});
export type SkillMergePreview = z.infer<typeof SkillMergePreviewSchema>;

export const ConfirmSkillMergeInputSchema = z.object({
  keepPath: z.string().min(1),
  archivePath: z.string().min(1),
  confirm: z.literal(true),
});
export type ConfirmSkillMergeInput = z.infer<typeof ConfirmSkillMergeInputSchema>;

export const RoutineItemSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  targetChannelId: z.string().nullable().optional(),
  name: z.string().min(1).max(120),
  prompt: z.string().min(1).max(20_000),
  intervalMinutes: z.number().int().min(1).max(43_200),
  cronExpression: z.string().nullable().default(null),
  enabled: z.boolean(),
  catchUpMissed: z.boolean().default(true),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  quotaHoldUntil: z.string().nullable().default(null),
  missedRunCount: z.number().int().min(0).default(0),
  lastStatus: z.string().nullable().default(null),
  lastOutputPreview: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type RoutineItem = z.infer<typeof RoutineItemSchema>;

export const CreateRoutineInputSchema = z.object({
  handoffs: z
    .array(z.object({ toAgentId: z.string().min(1), instruction: z.string().max(4000) }))
    .max(50)
    .optional(),
  agentId: z.string().min(1),
  targetChannelId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(20_000),
  intervalMinutes: z.number().int().min(1).max(43_200).default(60),
  cronExpression: z.string().trim().max(120).nullable().optional(),
  enabled: z.boolean().default(true),
  catchUpMissed: z.boolean().optional(),
});
export type CreateRoutineInput = z.infer<typeof CreateRoutineInputSchema>;

export const UpdateRoutineInputSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1).optional(),
  targetChannelId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  prompt: z.string().trim().min(1).max(20_000).optional(),
  intervalMinutes: z.number().int().min(1).max(43_200).optional(),
  cronExpression: z.string().trim().max(120).nullable().optional(),
  enabled: z.boolean().optional(),
  catchUpMissed: z.boolean().optional(),
});
export type UpdateRoutineInput = z.infer<typeof UpdateRoutineInputSchema>;

export const HostBridgeInfoSchema = z.object({
  port: z.number().int().positive(),
  hostName: z.string(),
  lanUrls: z.array(z.string()),
  token: z.string(),
  pairingUrl: z.string(),
  qrDataUrl: z.string().nullable(),
  paused: z.boolean().default(false),
  adminPinConfigured: z.boolean().default(false),
  authConfigured: z.boolean().optional(),
  environmentId: z.string().optional(),
  publicUrl: z.string().nullable().optional(),
  connectUrl: z.string().nullable().optional(),
  connectQrDataUrl: z.string().nullable().optional(),
  mode: z.enum(["local", "vps"]).optional(),
  platform: z.string().optional(),
  workspaceRoot: z.string().optional(),
  dbPath: z.string().optional(),
});
export type HostBridgeInfo = z.infer<typeof HostBridgeInfoSchema>;

export const EnvironmentDescriptorSchema = z.object({
  environmentId: z.string().min(1),
  name: z.string(),
  mode: z.enum(["local", "vps"]).default("local"),
  platform: z.string(),
  version: z.string(),
  paused: z.boolean().default(false),
  authConfigured: z.boolean().default(false),
});
export type EnvironmentDescriptor = z.infer<typeof EnvironmentDescriptorSchema>;

export const AuthDeviceStatusSchema = z.enum(["pending", "active", "revoked"]);
export type AuthDeviceStatus = z.infer<typeof AuthDeviceStatusSchema>;

export const AuthDeviceSessionSchema = z.object({
  id: z.string(),
  userId: z.string(),
  deviceName: z.string(),
  platform: z.string(),
  status: AuthDeviceStatusSchema,
  lastIp: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  expiresAt: z.string(),
  createdAt: z.string(),
  current: z.boolean().optional(),
});
export type AuthDeviceSession = z.infer<typeof AuthDeviceSessionSchema>;

export const AuthSetupInputSchema = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(8).max(200),
  deviceName: z.string().trim().min(1).max(120).optional(),
  platform: z.string().trim().min(1).max(40).optional(),
  pairingToken: z.string().trim().min(1).max(256).optional(),
});
export type AuthSetupInput = z.infer<typeof AuthSetupInputSchema>;

export const InitOwnerAccountInputSchema = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(8).max(200),
});
export type InitOwnerAccountInput = z.infer<typeof InitOwnerAccountInputSchema>;

export const AuthLoginInputSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
  deviceName: z.string().trim().min(1).max(120).optional(),
  platform: z.string().trim().min(1).max(40).optional(),
});
export type AuthLoginInput = z.infer<typeof AuthLoginInputSchema>;

export const AuthSessionResultSchema = z.object({
  token: z.string().nullable(),
  device: AuthDeviceSessionSchema,
  pendingApproval: z.boolean().default(false),
  descriptor: EnvironmentDescriptorSchema.optional(),
});
export type AuthSessionResult = z.infer<typeof AuthSessionResultSchema>;

export const WsTicketResponseSchema = z.object({
  ticket: z.string().min(1),
  expiresAt: z.string(),
  ttlSeconds: z.number().int().positive(),
});
export type WsTicketResponse = z.infer<typeof WsTicketResponseSchema>;

export const ServerRouteProfileSchema = z.object({
  environmentId: z.string().optional(),
  name: z.string(),
  primaryUrl: z.string().min(1),
  fallbackUrls: z.array(z.string()).default([]),
  mode: z.enum(["local", "vps"]).default("local"),
  routeMode: z.enum(["auto", "pinned"]).default("auto"),
});
export type ServerRouteProfile = z.infer<typeof ServerRouteProfileSchema>;

export const DesktopServerProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  url: z.string().min(1),
  fallbackUrls: z.array(z.string()).default([]),
  environmentId: z.string().optional(),
  username: z.string().optional(),
  deviceId: z.string().optional(),
  routeMode: z.enum(["auto", "pinned"]).default("auto"),
  hasAdminPin: z.boolean().default(false),
  lastConnectedAt: z.string().nullable().default(null),
});
export type DesktopServerProfile = z.infer<typeof DesktopServerProfileSchema>;

export const FullBackupSkippedFileSchema = z.object({
  path: z.string(),
  reason: z.enum([
    "exceeds_file_limit",
    "exceeds_total_size_limit",
    "exceeds_file_count_limit",
    "read_error",
    "symlink_skipped",
  ]),
  sizeBytes: z.number().int().nonnegative().optional(),
});
export type FullBackupSkippedFile = z.infer<typeof FullBackupSkippedFileSchema>;

export const FullBackupManifestSchema = z.object({
  format: z.literal("sapbot-full-backup-v1"),
  environmentId: z.string(),
  name: z.string(),
  mode: z.enum(["local", "vps"]),
  platform: z.string(),
  version: z.string(),
  exportedAt: z.string(),
  agentsCount: z.number().int().nonnegative(),
  workspaceFilesCount: z.number().int().nonnegative(),
  skippedFilesCount: z.number().int().nonnegative().optional(),
  skippedFiles: z.array(FullBackupSkippedFileSchema).max(200).optional(),
  incompleteBackup: z.boolean().optional(),
  encrypted: z.boolean().optional(),
  encryptionAlgorithm: z.literal("aes-256-gcm").optional(),
  kdf: z.literal("scrypt").optional(),
});
export type FullBackupManifest = z.infer<typeof FullBackupManifestSchema>;

export const PullBackupResultSchema = z.object({
  ok: z.boolean(),
  restoredAt: z.string(),
  environmentId: z.string(),
  agentsCount: z.number().int().nonnegative(),
  threadsCount: z.number().int().nonnegative(),
  vaultItemsCount: z.number().int().nonnegative(),
  workspaceFilesCount: z.number().int().nonnegative(),
  previousBackupPath: z.string().nullable().default(null),
  skippedFilesCount: z.number().int().nonnegative().optional(),
  incompleteBackup: z.boolean().optional(),
  warnings: z.array(z.string()).optional(),
});
export type PullBackupResult = z.infer<typeof PullBackupResultSchema>;

// ---- 1. Browser Automation & Computer Use ----

export const BrowserInteractiveElementSchema = z.object({
  index: z.number().int(),
  tag: z.string(),
  role: z.string().nullable(),
  text: z.string(),
  selector: z.string(),
  href: z.string().nullable(),
  type: z.string().nullable(),
  value: z.string().nullable(),
});
export type BrowserInteractiveElement = z.infer<typeof BrowserInteractiveElementSchema>;

export const BrowserSnapshotSchema = z.object({
  url: z.string(),
  title: z.string(),
  textExcerpt: z.string(),
  elements: z.array(BrowserInteractiveElementSchema),
  capturedAt: z.string(),
});
export type BrowserSnapshot = z.infer<typeof BrowserSnapshotSchema>;

export const BrowserBatchStepSchema = z.object({
  action: z.enum([
    "navigate",
    "snapshot",
    "extract_text",
    "click",
    "type",
    "keypress",
    "evaluate",
    "screenshot",
    "back",
    "forward",
    "reload",
    "wait",
    "keypress",
  ]),
  url: z.string().optional(),
  selector: z.string().optional(),
  text: z.string().optional(),
  clearFirst: z.boolean().optional(),
  waitMs: z.number().optional(),
  submit: z.boolean().optional(),
  script: z.string().optional(),
  format: z.enum(["jpeg", "png"]).optional(),
  quality: z.number().int().min(30).max(95).optional(),
  maxWidth: z.number().int().min(320).max(3840).optional(),
});
export type BrowserBatchStep = z.infer<typeof BrowserBatchStepSchema>;

export const BrowserActionInputSchema = z.object({
  action: z.enum([
    "open",
    "navigate",
    "new_tab",
    "select_tab",
    "close_tab",
    "close",
    "snapshot",
    "extract_text",
    "click",
    "type",
    "keypress",
    "evaluate",
    "run_script",
    "batch",
    "screenshot",
    "autofill_vault",
    "back",
    "forward",
    "reload",
    "wait",
    "keypress",
  ]),
  tabId: z.string().optional(),
  profileId: z.string().optional(),
  url: z.string().optional(),
  selector: z.string().optional(),
  text: z.string().optional(),
  clearFirst: z.boolean().optional(),
  waitMs: z.number().optional(),
  submit: z.boolean().optional(),
  script: z.string().optional(),
  vaultItemId: z.string().optional(),
  agentId: z.string().optional(),
  format: z.enum(["jpeg", "png"]).optional(),
  quality: z.number().int().min(30).max(95).optional(),
  maxWidth: z.number().int().min(320).max(3840).optional(),
  steps: z.array(BrowserBatchStepSchema).max(20).optional(),
});
export type BrowserActionInput = z.infer<typeof BrowserActionInputSchema>;

export const ComputerUseBatchStepSchema = z.object({
  action: z.enum([
    "screenshot",
    "active_window",
    "list_apps",
    "click",
    "double_click",
    "right_click",
    "mouse_down",
    "mouse_drag",
    "mouse_up",
    "move",
    "scroll",
    "type",
    "type_text",
    "paste_text",
    "press_keys",
    "key_press",
    "launch_app",
    "open_app",
    "open_url",
    "wait",
    "clipboard_get",
    "clipboard_set",
  ]),
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  text: z.string().optional(),
  key: z.string().optional(),
  keys: z.array(z.string()).optional(),
  deltaX: z.number().int().optional(),
  deltaY: z.number().int().optional(),
  appName: z.string().optional(),
  url: z.string().optional(),
  waitMs: z.number().int().min(0).max(15_000).optional(),
  format: z.enum(["jpeg", "png"]).optional(),
  quality: z.number().int().min(30).max(95).optional(),
  maxWidth: z.number().int().min(320).max(3840).optional(),
});
export type ComputerUseBatchStep = z.infer<typeof ComputerUseBatchStepSchema>;

export const ComputerUseActionInputSchema = z.object({
  action: z.enum([
    "status",
    "screenshot",
    "active_window",
    "list_apps",
    "click",
    "double_click",
    "right_click",
    "mouse_down",
    "mouse_drag",
    "mouse_up",
    "move",
    "scroll",
    "type",
    "type_text",
    "paste_text",
    "press_keys",
    "key_press",
    "launch_app",
    "open_app",
    "open_url",
    "wait",
    "batch",
    "clipboard_get",
    "clipboard_set",
  ]),
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  text: z.string().optional(),
  key: z.string().optional(),
  keys: z.array(z.string()).optional(),
  deltaX: z.number().int().optional(),
  deltaY: z.number().int().optional(),
  appName: z.string().optional(),
  url: z.string().optional(),
  waitMs: z.number().int().min(0).max(15_000).optional(),
  format: z.enum(["jpeg", "png"]).optional(),
  quality: z.number().int().min(30).max(95).optional(),
  maxWidth: z.number().int().min(320).max(3840).optional(),
  steps: z.array(ComputerUseBatchStepSchema).max(20).optional(),
});
export type ComputerUseActionInput = z.infer<typeof ComputerUseActionInputSchema>;

export const ComputerUseReadinessReasonSchema = z.enum([
  "ready",
  "disabled",
  "platform_unsupported",
  "driver_missing",
  "display_unavailable",
]);
export type ComputerUseReadinessReason = z.infer<typeof ComputerUseReadinessReasonSchema>;

export const ComputerUseResultSchema = z.object({
  ok: z.boolean(),
  action: z.string(),
  summary: z.string(),
  reason: ComputerUseReadinessReasonSchema.optional(),
  screenshotDataUrl: z.string().nullable().default(null),
  screenshotPath: z.string().nullable().default(null),
  data: z.string().nullable().default(null),
});
export type ComputerUseResult = z.infer<typeof ComputerUseResultSchema>;

// ---- 2. MCP Server Manager & Gateway ----

export const McpToolAnnotationsSchema = z.object({
  readOnlyHint: z.boolean().optional(),
  destructiveHint: z.boolean().optional(),
  idempotentHint: z.boolean().optional(),
  openWorldHint: z.boolean().optional(),
});
export type McpToolAnnotations = z.infer<typeof McpToolAnnotationsSchema>;

export const McpToolDescriptorSchema = z.object({
  name: z.string(),
  description: z.string(),
  inputSchemaJson: z.string().default("{}"),
  enabled: z.boolean().optional(),
  annotations: McpToolAnnotationsSchema.optional(),
});
export type McpToolDescriptor = z.infer<typeof McpToolDescriptorSchema>;

export const McpRegistryServerItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  description: z.string(),
  version: z.string().nullable().optional(),
  websiteUrl: z.string().nullable().optional(),
  repositoryUrl: z.string().nullable().optional(),
  suggestedConfig: z
    .object({
      name: z.string(),
      transport: z.enum(["stdio", "http"]),
      url: z.string().nullable().optional(),
      command: z.string().nullable().optional(),
      args: z.array(z.string()).default([]),
    })
    .nullable()
    .optional(),
});
export type McpRegistryServerItem = z.infer<typeof McpRegistryServerItemSchema>;

export const McpTransportSchema = z.enum(["stdio", "http"]);
export type McpTransport = z.infer<typeof McpTransportSchema>;

export const McpServerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  transport: McpTransportSchema,
  command: z.string().nullable(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  url: z.string().nullable(),
  headers: z.record(z.string(), z.string()),
  enabled: z.boolean(),
  status: z.enum(["connected", "disconnected", "error"]),
  lastError: z.string().nullable(),
  tools: z.array(McpToolDescriptorSchema),
  authMode: z.enum(["none", "oauth", "token", "connector"]).optional(),
  oauthConnected: z.boolean().optional(),
  oauthExpiresAt: z.string().nullable().optional(),
  oauthScope: z.string().nullable().optional(),
  oauthAccountLabel: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type McpServer = z.infer<typeof McpServerSchema>;

export const CreateMcpServerInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  transport: McpTransportSchema.default("stdio"),
  command: z.string().trim().max(500).nullable().optional(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  url: z.string().trim().max(500).nullable().optional(),
  headers: z.record(z.string(), z.string()).default({}),
  enabled: z.boolean().default(true),
});
export type CreateMcpServerInput = z.infer<typeof CreateMcpServerInputSchema>;

export const UpdateMcpServerInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  transport: McpTransportSchema.optional(),
  command: z.string().trim().max(500).nullable().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  url: z.string().trim().max(500).nullable().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
});
export type UpdateMcpServerInput = z.infer<typeof UpdateMcpServerInputSchema>;

/** Sentinel string returned to UI/HTTP clients for masked MCP secrets and preserved on update. */
export const MCP_SECRET_MASK = "••••••••";

const SENSITIVE_MCP_ENV_KEY_RE =
  /(?:token|secret|key|pass(?:word)?|pwd|auth|bearer|credential|dsn|cookie|session|private|webhook|header|connection|database_url|postgres|mysql|mongo|redis|snowflake)/i;
const SENSITIVE_MCP_VALUE_RE = /(?:^Bearer\s+\S+|^[a-z]+:\/\/[^:\s]+:[^@\s]+@)/i;

/** Returns true when an MCP env variable name likely holds a credential or sensitive connection string. */
export function isSensitiveMcpEnvKey(key: string): boolean {
  return SENSITIVE_MCP_ENV_KEY_RE.test(key);
}

/** Redacts sensitive env values and all HTTP headers before returning an McpServer record to UI/HTTP clients. */
export function redactMcpServerSecrets(server: McpServer): McpServer {
  const redactedEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(server.env ?? {})) {
    if (!value) {
      redactedEnv[key] = "";
    } else if (isSensitiveMcpEnvKey(key) || SENSITIVE_MCP_VALUE_RE.test(value)) {
      redactedEnv[key] = MCP_SECRET_MASK;
    } else {
      redactedEnv[key] = value;
    }
  }
  const redactedHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(server.headers ?? {})) {
    redactedHeaders[key] = value ? MCP_SECRET_MASK : "";
  }
  return {
    ...server,
    env: redactedEnv,
    headers: redactedHeaders,
  };
}

export const CallMcpToolInputSchema = z.object({
  serverId: z.string().min(1),
  toolName: z.string().min(1),
  argumentsJson: z.string().default("{}"),
});
export type CallMcpToolInput = z.infer<typeof CallMcpToolInputSchema>;

export const McpOAuthFlowStatusSchema = z.enum(["pending", "completed", "failed", "cancelled"]);
export type McpOAuthFlowStatus = z.infer<typeof McpOAuthFlowStatusSchema>;

export const McpOAuthFlowStateSchema = z.object({
  flowId: z.string().min(1),
  serverId: z.string().min(1),
  serverName: z.string(),
  resourceUrl: z.string(),
  authUrl: z.string(),
  redirectUri: z.string(),
  loopbackPort: z.number().int().positive().nullable(),
  status: McpOAuthFlowStatusSchema,
  error: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
});
export type McpOAuthFlowState = z.infer<typeof McpOAuthFlowStateSchema>;

export const StartMcpOAuthInputSchema = z.object({
  serverId: z.string().min(1),
  redirectUri: z.string().url().optional(),
  clientName: z.string().trim().min(1).max(80).optional(),
});
export type StartMcpOAuthInput = z.infer<typeof StartMcpOAuthInputSchema>;

export const CompleteMcpOAuthInputSchema = z.object({
  flowId: z.string().min(1).optional(),
  callbackUrl: z.string().min(1).optional(),
  code: z.string().min(1).optional(),
  state: z.string().min(1).optional(),
  error: z.string().min(1).optional(),
  errorDescription: z.string().optional(),
});
export type CompleteMcpOAuthInput = z.infer<typeof CompleteMcpOAuthInputSchema>;

// ---- Setup Readiness Diagnostics (SETUP-04) & Governed Capability Catalog (SETUP-05) ----

export const AgentReadinessStatusSchema = z.enum(["ready", "needs_config", "unverified"]);
export type AgentReadinessStatus = z.infer<typeof AgentReadinessStatusSchema>;

export const AgentReadinessCheckSchema = z.object({
  area: z.enum(["provider", "account_quota", "host", "mcp", "skills", "computer_use"]),
  label: z.string(),
  status: AgentReadinessStatusSchema,
  detail: z.string(),
});
export type AgentReadinessCheck = z.infer<typeof AgentReadinessCheckSchema>;

export const HostCapabilityReadinessItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  category: z.enum(["computer_use", "web_search", "connector"]),
  status: AgentReadinessStatusSchema,
  configured: z.boolean(),
  checkedAt: z.string().nullable(),
  reason: z.string().optional(),
  detail: z.string(),
});
export type HostCapabilityReadinessItem = z.infer<typeof HostCapabilityReadinessItemSchema>;

export const AgentReadinessReportSchema = z.object({
  agentId: z.string(),
  agentName: z.string(),
  role: z.string(),
  providerId: z.string(),
  model: z.string(),
  status: AgentReadinessStatusSchema,
  checks: z.array(AgentReadinessCheckSchema),
  blockers: z.array(z.string()),
  warnings: z.array(z.string()),
  accountSummary: z
    .object({
      accountId: z.string().nullable(),
      label: z.string().nullable(),
      authType: z.string().nullable(),
      quotaObserved: z.boolean(),
      remainingPct: z.number().nullable(),
      windowLabel: z.string().nullable(),
      exhausted: z.boolean(),
    })
    .nullable(),
});
export type AgentReadinessReport = z.infer<typeof AgentReadinessReportSchema>;

export const ToolReadinessStatusSchema = z.enum(["ready", "needs_config", "unverified", "blocked"]);
export type ToolReadinessStatus = z.infer<typeof ToolReadinessStatusSchema>;

export const ToolReadinessKindSchema = z.enum(["host", "builtin", "mcp", "skill"]);
export type ToolReadinessKind = z.infer<typeof ToolReadinessKindSchema>;

export const ToolReadinessImpactSchema = z.enum(["read", "write", "exec", "external", "interactive"]);
export type ToolReadinessImpact = z.infer<typeof ToolReadinessImpactSchema>;

export const ToolReadinessCostSchema = z.enum(["free", "paid", "unknown"]);
export type ToolReadinessCost = z.infer<typeof ToolReadinessCostSchema>;

export const ToolReadinessItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: ToolReadinessKindSchema,
  status: ToolReadinessStatusSchema,
  lastUsedAt: z.string().nullable(),
  impact: ToolReadinessImpactSchema,
  cost: ToolReadinessCostSchema,
  readyNow: z.boolean(),
  detail: z.string(),
  reason: z.string().optional(),
});
export type ToolReadinessItem = z.infer<typeof ToolReadinessItemSchema>;

export const ReadinessDiagnosticsSummarySchema = z.object({
  generatedAt: z.string(),
  hostMode: z.enum(["local", "vps"]),
  macNodeConnected: z.boolean(),
  macNodeMode: z.enum(["off", "scoped", "full-access"]).nullable(),
  counts: z.object({
    ready: z.number().int().nonnegative(),
    needsConfig: z.number().int().nonnegative(),
    unverified: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  hostCapabilities: z.array(HostCapabilityReadinessItemSchema).optional(),
  tools: z.array(ToolReadinessItemSchema).optional(),
  agents: z.array(AgentReadinessReportSchema),
});
export type ReadinessDiagnosticsSummary = z.infer<typeof ReadinessDiagnosticsSummarySchema>;

export const CapabilityKindSchema = z.enum(["skill", "mcp"]);
export type CapabilityKind = z.infer<typeof CapabilityKindSchema>;

export const CapabilityVerificationStatusSchema = z.enum(["verified", "unverified", "deprecated", "blocked"]);
export type CapabilityVerificationStatus = z.infer<typeof CapabilityVerificationStatusSchema>;

export const CapabilityPermissionLevelSchema = z.enum(["read", "write", "exec", "external"]);
export type CapabilityPermissionLevel = z.infer<typeof CapabilityPermissionLevelSchema>;

export const CapabilityGovernanceRecordSchema = z.object({
  id: z.string().min(1),
  kind: CapabilityKindSchema,
  key: z.string().min(1),
  name: z.string().min(1),
  scope: z.string().optional(),
  source: z.string().max(300).default("local"),
  version: z.string().max(64).default("1.0.0"),
  ownerAgentId: z.string().nullable().default(null),
  allowedAgentIds: z.array(z.string()).default([]),
  permissionLevel: CapabilityPermissionLevelSchema.default("external"),
  dependencies: z.array(z.string()).default([]),
  verificationStatus: CapabilityVerificationStatusSchema.default("unverified"),
  verificationNotes: z.string().max(1000).default(""),
  enabled: z.boolean().default(true),
  updatedAt: z.string(),
});
export type CapabilityGovernanceRecord = z.infer<typeof CapabilityGovernanceRecordSchema>;

export const UpsertCapabilityGovernanceInputSchema = z.object({
  kind: CapabilityKindSchema,
  key: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(160).optional(),
  scope: z.string().optional(),
  source: z.string().trim().max(300).optional(),
  version: z.string().trim().max(64).optional(),
  ownerAgentId: z.string().nullable().optional(),
  allowedAgentIds: z.array(z.string()).optional(),
  permissionLevel: CapabilityPermissionLevelSchema.optional(),
  dependencies: z.array(z.string().trim().min(1)).optional(),
  verificationStatus: CapabilityVerificationStatusSchema.optional(),
  verificationNotes: z.string().max(1000).optional(),
  enabled: z.boolean().optional(),
});
export type UpsertCapabilityGovernanceInput = z.infer<typeof UpsertCapabilityGovernanceInputSchema>;

export const CapabilityCatalogItemSchema = CapabilityGovernanceRecordSchema.extend({
  installed: z.boolean(),
  runtimeStatus: z.string().nullable().default(null),
  toolCount: z.number().int().nonnegative().default(0),
  location: z.string().nullable().default(null),
  description: z.string().default(""),
  unmetDependencies: z.array(z.string()).default([]),
});
export type CapabilityCatalogItem = z.infer<typeof CapabilityCatalogItemSchema>;

// ---- 3. Multi-Agent Shared Channels, Mailbox & Shared Data ----

export const ChannelStatusSchema = z.enum(["active", "paused", "archived"]);
export type ChannelStatus = z.infer<typeof ChannelStatusSchema>;

export const ChannelRoutingModeSchema = z.enum(["lead", "broadcast", "round-table"]);
export type ChannelRoutingMode = z.infer<typeof ChannelRoutingModeSchema>;

export const ChannelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  topic: z.string().max(500),
  instructions: z.string().max(16_000).default(""),
  ownerAgentId: z.string().nullable(),
  memberAgentIds: z.array(z.string()),
  status: ChannelStatusSchema,
  routingMode: ChannelRoutingModeSchema.optional(),
  mirrorToBridge: z.boolean().optional(),
  browserPolicy: z.enum(["shared", "unrestricted", "restricted"]).default("shared"),
  keepMemoriesInChannel: z.boolean().default(true),
  goals: z.array(GoalItemSchema).max(12).default([]),
  compactedSummary: z.string().max(16_000).default(""),
  lastReadAt: z.string().nullable().optional(),
  unreadCount: z.number().int().min(0).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Channel = z.infer<typeof ChannelSchema>;

export const CreateChannelInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  topic: z.string().trim().max(500).default(""),
  instructions: z.string().max(16_000).optional(),
  ownerAgentId: z.string().nullable().optional(),
  memberAgentIds: z.array(z.string()).default([]),
  routingMode: ChannelRoutingModeSchema.optional(),
  mirrorToBridge: z.boolean().optional(),
  browserPolicy: z.enum(["shared", "unrestricted", "restricted"]).optional(),
  keepMemoriesInChannel: z.boolean().optional(),
  goals: z.array(GoalItemSchema).max(12).optional(),
});
export type CreateChannelInput = z.infer<typeof CreateChannelInputSchema>;

export const UpdateChannelInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  topic: z.string().trim().max(500).optional(),
  instructions: z.string().max(16_000).optional(),
  ownerAgentId: z.string().nullable().optional(),
  memberAgentIds: z.array(z.string()).optional(),
  status: ChannelStatusSchema.optional(),
  routingMode: ChannelRoutingModeSchema.optional(),
  mirrorToBridge: z.boolean().optional(),
  browserPolicy: z.enum(["shared", "unrestricted", "restricted"]).optional(),
  keepMemoriesInChannel: z.boolean().optional(),
  goals: z.array(GoalItemSchema).max(12).optional(),
});
export type UpdateChannelInput = z.infer<typeof UpdateChannelInputSchema>;

export const ChannelMessageSchema = z.object({
  id: z.string().min(1),
  channelId: z.string().min(1),
  senderType: z.enum(["user", "agent", "system"]),
  senderId: z.string(),
  senderName: z.string(),
  content: z.string(),
  replyToId: z.string().nullable(),
  mentions: z.array(z.string()),
  reactions: z.record(z.string(), z.array(z.string())).default({}),
  attachments: z.array(AttachmentRefSchema).default([]),
  pinned: z.boolean().optional(),
  editedAt: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type ChannelMessage = z.infer<typeof ChannelMessageSchema>;

export const ChannelMessageSearchHitSchema = z.object({
  messageId: z.string().min(1),
  channelId: z.string().min(1),
  senderType: z.enum(["user", "agent", "system"]),
  senderId: z.string(),
  senderName: z.string(),
  createdAt: z.string(),
  snippet: z.string(),
  score: z.number(),
  pinned: z.boolean().default(false),
});
export type ChannelMessageSearchHit = z.infer<typeof ChannelMessageSearchHitSchema>;

export const SendChannelMessageInputSchema = z
  .object({
    channelId: z.string().min(1),
    content: z.string().trim().max(50_000).default(""),
    senderType: z.enum(["user", "agent", "system"]).default("user"),
    senderId: z.string().default("user"),
    senderName: z.string().default("You"),
    replyToId: z.string().nullable().optional(),
    targetAgentId: z.string().nullable().optional(),
    attachmentPaths: z.array(z.string().min(1)).max(10).default([]),
  })
  .refine((data) => data.content.length > 0 || data.attachmentPaths.length > 0, {
    message: "Message content or at least one attachment is required.",
    path: ["content"],
  });
export type SendChannelMessageInput = z.infer<typeof SendChannelMessageInputSchema>;

export const AgentMailItemSchema = z.object({
  id: z.string().min(1),
  fromAgentId: z.string().nullable(),
  fromName: z.string(),
  toAgentId: z.string(),
  subject: z.string(),
  body: z.string(),
  attachmentPaths: z.array(z.string()),
  status: z.enum(["unread", "delivered", "completed"]),
  idempotencyKey: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type AgentMailItem = z.infer<typeof AgentMailItemSchema>;

export const SendAgentMailInputSchema = z.object({
  fromAgentId: z.string().nullable().default(null),
  fromName: z.string().default("User"),
  toAgentId: z.string().min(1),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20_000),
  attachmentPaths: z.array(z.string()).default([]),
  autoTriggerTurn: z.boolean().default(true),
  idempotencyKey: z.string().trim().min(1).max(160).optional(),
});
export type SendAgentMailInput = z.infer<typeof SendAgentMailInputSchema>;

export const EstopStatusSchema = z.object({
  engaged: z.boolean(),
  engagedAt: z.string().nullable(),
  engagedBy: z.string().nullable(),
  reason: z.string().nullable(),
  filePath: z.string().nullable(),
});
export type EstopStatus = z.infer<typeof EstopStatusSchema>;

export const SharedKvItemSchema = z.object({
  namespace: z.string(),
  key: z.string(),
  value: z.string(),
  updatedByAgentId: z.string().nullable(),
  updatedAt: z.string(),
});
export type SharedKvItem = z.infer<typeof SharedKvItemSchema>;

export const SetSharedKvInputSchema = z.object({
  namespace: z.string().trim().min(1).max(80).default("default"),
  key: z.string().trim().min(1).max(120),
  value: z.string().max(100_000),
  updatedByAgentId: z.string().nullable().optional(),
});
export type SetSharedKvInput = z.infer<typeof SetSharedKvInputSchema>;

// ---- 4. Webhooks & Visual Multi-Step Workflows ----

export const WebhookRouteSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  slug: z.string().min(1).max(80),
  secret: z.string(),
  targetType: z.enum(["agent", "channel", "workflow"]),
  targetId: z.string().min(1),
  promptTemplate: z.string().max(10_000),
  enabled: z.boolean(),
  lastTriggeredAt: z.string().nullable(),
  triggerCount: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type WebhookRoute = z.infer<typeof WebhookRouteSchema>;

export const CreateWebhookInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-_]+$/i),
  secret: z.string().max(200).optional(),
  targetType: z.enum(["agent", "channel", "workflow"]).default("agent"),
  targetId: z.string().min(1),
  promptTemplate: z.string().max(10_000).default("Webhook payload received:\n{{payload}}"),
  enabled: z.boolean().default(true),
});
export type CreateWebhookInput = z.infer<typeof CreateWebhookInputSchema>;

export const WorkflowNodeKindSchema = z.enum([
  "trigger",
  "prompt",
  "llm",
  "agent",
  "condition",
  "approval",
  "http",
  "loop",
  "subworkflow",
  "output",
  "note",
]);
export type WorkflowNodeKind = z.infer<typeof WorkflowNodeKindSchema>;

export const WorkflowHttpMethodSchema = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);
export type WorkflowHttpMethod = z.infer<typeof WorkflowHttpMethodSchema>;

export const WorkflowNodeSchema = z.object({
  id: z.string().min(1),
  kind: WorkflowNodeKindSchema,
  title: z.string().min(1).max(120),
  agentId: z.string().nullable().default(null),
  providerId: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  promptTemplate: z.string().max(20_000).default(""),
  conditionExpr: z.string().max(1_000).default(""),
  conditionSemantics: z.enum(["legacy", "v2"]).optional(),
  outputTargetType: z.enum(["none", "channel", "bridge", "webhook"]).default("none"),
  outputTargetId: z.string().nullable().default(null),
  scheduleCron: z.string().max(120).nullable().default(null),
  httpUrl: z.string().max(2_000).nullable().optional(),
  httpMethod: WorkflowHttpMethodSchema.optional(),
  httpHeaders: z.record(z.string(), z.string()).optional(),
  loopDelimiter: z.string().max(32).optional(),
  loopMaxItems: z.number().int().min(1).max(100).optional(),
  subworkflowId: z.string().max(120).nullable().optional(),
  durableApproval: z.boolean().optional(),
  x: z.number().default(120),
  y: z.number().default(120),
});
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;

export const WorkflowEdgeSchema = z.object({
  id: z.string().min(1),
  fromNodeId: z.string().min(1),
  toNodeId: z.string().min(1),
  branch: z.enum(["always", "yes", "no"]).default("always"),
});
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;

export const WorkflowStepSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  agentId: z.string().min(1),
  promptTemplate: z.string().min(1).max(20_000),
});
export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

export const WorkflowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  description: z.string().max(500),
  steps: z.array(WorkflowStepSchema),
  nodes: z.array(WorkflowNodeSchema).default([]),
  edges: z.array(WorkflowEdgeSchema).default([]),
  graphRevision: z.number().int().default(1),
  webhookSlug: z.string().nullable().default(null),
  budgetUsd: z.number().min(0).max(1_000_000).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Workflow = z.infer<typeof WorkflowSchema>;

export const CreateWorkflowInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).default(""),
  steps: z.array(WorkflowStepSchema).max(20).default([]),
  nodes: z.array(WorkflowNodeSchema).max(50).optional(),
  edges: z.array(WorkflowEdgeSchema).max(100).optional(),
  budgetUsd: z.number().min(0).max(1_000_000).default(0).optional(),
  webhookSlug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-_]+$/i, "Webhook slug must only contain letters, numbers, hyphens, or underscores")
    .nullable()
    .optional(),
});
export type CreateWorkflowInput = z.infer<typeof CreateWorkflowInputSchema>;

export const UpdateWorkflowInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  steps: z.array(WorkflowStepSchema).max(20).optional(),
  nodes: z.array(WorkflowNodeSchema).max(50).optional(),
  edges: z.array(WorkflowEdgeSchema).max(100).optional(),
  budgetUsd: z.number().min(0).max(1_000_000).optional(),
  webhookSlug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-_]+$/i, "Webhook slug must only contain letters, numbers, hyphens, or underscores")
    .nullable()
    .optional(),
});
export type UpdateWorkflowInput = z.infer<typeof UpdateWorkflowInputSchema>;

export const WorkflowStepStatusSchema = z.enum([
  "pending",
  "running",
  "waiting_approval",
  "completed",
  "interrupted",
  "failed",
]);
export type WorkflowStepStatus = z.infer<typeof WorkflowStepStatusSchema>;

export const WorkflowStepSideEffectStatusSchema = z.enum(["none", "pending", "confirmed", "uncertain"]);
export type WorkflowStepSideEffectStatus = z.infer<typeof WorkflowStepSideEffectStatusSchema>;

export const WorkflowStepResultSchema = z.object({
  stepId: z.string(),
  stepName: z.string(),
  agentId: z.string(),
  status: WorkflowStepStatusSchema,
  output: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  sideEffectStatus: WorkflowStepSideEffectStatusSchema.optional(),
  deliveryKey: z.string().nullable().optional(),
  forwardedOutput: z.string().optional(),
  deliveryId: z.string().optional(),
  conditionMatched: z.boolean().optional(),
});
export type WorkflowStepResult = z.infer<typeof WorkflowStepResultSchema>;

export const WorkflowRunStatusSchema = z.enum([
  "running",
  "waiting_approval",
  "completed",
  "interrupted",
  "failed",
]);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>;

export const WorkflowRunSchema = z.object({
  id: z.string().min(1),
  workflowId: z.string().min(1),
  status: WorkflowRunStatusSchema,
  input: z.string(),
  triggeredBy: z.enum(["manual", "schedule", "webhook"]).default("manual"),
  stepResults: z.array(WorkflowStepResultSchema),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
  suspendedAt: z.string().nullable().optional(),
  pendingApprovalNodeId: z.string().nullable().optional(),
  approvalPrompt: z.string().nullable().optional(),
  approvalNote: z.string().nullable().optional(),
});
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

export const ResumeWorkflowRunInputSchema = z.object({
  confirmUncertainSideEffects: z.boolean().default(false),
  rerunUncertainStepIds: z.array(z.string().min(1)).default([]),
  retryFailedStepIds: z.array(z.string().min(1)).default([]),
});
export type ResumeWorkflowRunInput = z.infer<typeof ResumeWorkflowRunInputSchema>;

export const ResolveWorkflowApprovalInputSchema = z.object({
  approved: z.boolean(),
  note: z.string().max(2_000).optional(),
});
export type ResolveWorkflowApprovalInput = z.infer<typeof ResolveWorkflowApprovalInputSchema>;

// ---- Staged Routine Impact Preview & Failure/Pending Visibility (SETUP-07) ----

export const RoutineImpactPreviewSchema = z.object({
  routineId: z.string(),
  routineName: z.string(),
  agentId: z.string(),
  agentName: z.string(),
  agentPermissionMode: PermissionModeSchema,
  currentlyEnabled: z.boolean(),
  scheduleSummary: z.string(),
  nextRunAt: z.string().nullable(),
  downstreamHandoffs: z.array(
    z.object({
      linkId: z.string(),
      fromAgentId: z.string(),
      toAgentId: z.string(),
      toAgentName: z.string(),
      instruction: z.string(),
    }),
  ),
  inferredToolNeeds: z.array(z.string()),
  requiredHost: z.enum(["local", "vps", "mac-node"]),
  impactLevel: z.enum(["low", "medium", "high"]),
  nonInteractiveWarnings: z.array(z.string()),
});
export type RoutineImpactPreview = z.infer<typeof RoutineImpactPreviewSchema>;

export const PreviewRoutineImpactDraftInputSchema = z.object({
  routineId: z.string().min(1).optional(),
  agentId: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(20_000),
  intervalMinutes: z.number().int().min(1).max(43_200).default(60),
  cronExpression: z.string().trim().max(120).nullable().optional(),
});
export type PreviewRoutineImpactDraftInput = z.infer<typeof PreviewRoutineImpactDraftInputSchema>;

export const AutomationHealthSummarySchema = z.object({
  generatedAt: z.string(),
  counts: z.object({
    pendingOrStagedRoutines: z.number().int().nonnegative(),
    activeRoutines: z.number().int().nonnegative(),
    failingRoutines: z.number().int().nonnegative(),
    interruptedOrFailedWorkflowRuns: z.number().int().nonnegative(),
    openAgentWaits: z.number().int().nonnegative(),
    pendingOrFailedDeliveries: z.number().int().nonnegative(),
  }),
  failingRoutines: z.array(
    z.object({
      routineId: z.string(),
      name: z.string(),
      agentId: z.string(),
      agentName: z.string(),
      lastStatus: z.string().nullable(),
      lastRunAt: z.string().nullable(),
      lastOutputPreview: z.string().nullable(),
    }),
  ),
  pausedOrStagedRoutines: z.array(
    z.object({
      routineId: z.string(),
      name: z.string(),
      agentId: z.string(),
      agentName: z.string(),
      nextRunAt: z.string().nullable(),
    }),
  ),
  interruptedOrFailedRuns: z.array(
    z.object({
      runId: z.string(),
      workflowId: z.string(),
      workflowName: z.string(),
      status: WorkflowRunStatusSchema,
      startedAt: z.string(),
    }),
  ),
  openWaits: z.array(
    z.object({
      id: z.string(),
      agentId: z.string(),
      requestText: z.string(),
      createdAt: z.string(),
    }),
  ),
  pendingOrFailedDeliveries: z.array(
    z.object({
      id: z.string(),
      targetType: z.enum(["channel", "bridge", "webhook"]),
      targetId: z.string(),
      status: z.enum(["pending", "delivered", "failed", "uncertain"]),
      attempts: z.number().int().nonnegative(),
      maxAttempts: z.number().int().nonnegative(),
      lastError: z.string().nullable(),
      nextRetryAt: z.string(),
    }),
  ),
});
export type AutomationHealthSummary = z.infer<typeof AutomationHealthSummarySchema>;

// ---- 5. Messaging Bridges (Telegram, Discord, Slack, WhatsApp) ----

export const MessagingPlatformSchema = z.enum(["telegram", "discord", "slack", "whatsapp"]);
export type MessagingPlatform = z.infer<typeof MessagingPlatformSchema>;

export const MessagingInboundModeSchema = z.enum(["polling", "webhook", "gateway", "baileys-qr"]);
export type MessagingInboundMode = z.infer<typeof MessagingInboundModeSchema>;

export const MessagingBridgeSchema = z.object({
  id: z.string().min(1),
  platform: MessagingPlatformSchema,
  name: z.string().min(1).max(120),
  targetType: z.enum(["agent", "channel"]),
  targetId: z.string().min(1),
  botTokenHasValue: z.boolean(),
  webhookUrl: z.string().nullable(),
  allowedChatId: z.string().nullable(),
  inboundMode: MessagingInboundModeSchema.default("webhook"),
  qrDataUrl: z.string().nullable().default(null),
  connectedIdentity: z.string().nullable().default(null),
  allowedSenders: z.array(z.string()).default([]),
  mediaEnabled: z.boolean().default(true),
  allowWorkflowTriggers: z.boolean().default(false),
  allowedWorkflowIds: z.array(z.string().min(1)).default([]),
  enabled: z.boolean(),
  status: z.enum(["active", "idle", "error", "awaiting_qr"]),
  lastError: z.string().nullable(),
  lastActivityAt: z.string().nullable(),
  createdAt: z.string(),
});
export type MessagingBridge = z.infer<typeof MessagingBridgeSchema>;

export const CreateMessagingBridgeInputSchema = z.object({
  platform: MessagingPlatformSchema,
  name: z.string().trim().min(1).max(120),
  targetType: z.enum(["agent", "channel"]).default("agent"),
  targetId: z.string().min(1),
  botToken: z.string().max(500).optional(),
  webhookUrl: z.string().max(500).optional(),
  allowedChatId: z.string().max(200).optional(),
  inboundMode: MessagingInboundModeSchema.optional(),
  allowedSenders: z.array(z.string()).optional(),
  mediaEnabled: z.boolean().optional(),
  allowWorkflowTriggers: z.boolean().optional(),
  allowedWorkflowIds: z.array(z.string().min(1)).optional(),
  enabled: z.boolean().default(true),
});
export type CreateMessagingBridgeInput = z.infer<typeof CreateMessagingBridgeInputSchema>;

// ---- 6. Password Vault, Themes, CLI Importer & Diagnostics ----

export const VaultItemTypeSchema = z.enum(["login", "api-key", "card", "address"]);
export type VaultItemType = z.infer<typeof VaultItemTypeSchema>;

export const VaultItemSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(120),
  itemType: VaultItemTypeSchema.default("login"),
  username: z.string().max(200),
  domain: z.string().max(200),
  notes: z.string().max(2_000),
  allowedAgentIds: z.array(z.string().min(1)).default([]),
  hasSecret: z.boolean(),
  hasTotp: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type VaultItem = z.infer<typeof VaultItemSchema>;

export const CreateVaultItemInputSchema = z.object({
  label: z.string().trim().min(1).max(120),
  itemType: VaultItemTypeSchema.optional(),
  username: z.string().trim().max(200).default(""),
  secret: z.string().min(1).max(4_000),
  totpSecret: z.string().trim().max(256).optional(),
  domain: z.string().trim().max(200).default(""),
  notes: z.string().trim().max(2_000).default(""),
  allowedAgentIds: z.array(z.string().min(1)).optional(),
});
export type CreateVaultItemInput = z.infer<typeof CreateVaultItemInputSchema>;

export const UpdateVaultItemInputSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(120).optional(),
  itemType: VaultItemTypeSchema.optional(),
  username: z.string().trim().max(200).optional(),
  secret: z.string().min(1).max(4_000).optional(),
  totpSecret: z.string().trim().max(256).nullable().optional(),
  domain: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(2_000).optional(),
  allowedAgentIds: z.array(z.string().min(1)).optional(),
});
export type UpdateVaultItemInput = z.infer<typeof UpdateVaultItemInputSchema>;

export const VaultTotpCodeSchema = z.object({
  code: z.string(),
  remainingSeconds: z.number().int().nonnegative(),
  period: z.number().int().positive(),
});
export type VaultTotpCode = z.infer<typeof VaultTotpCodeSchema>;

export const ThemeColorsSchema = z.object({
  canvas: z.string(),
  frame: z.string(),
  sidebar: z.string(),
  surface: z.string(),
  text: z.string(),
  textMuted: z.string(),
  border: z.string(),
  accent: z.string(),
  accentForeground: z.string(),
  success: z.string(),
  warning: z.string(),
  danger: z.string(),
});
export type ThemeColors = z.infer<typeof ThemeColorsSchema>;

export const ThemePaletteSchema = z.object({
  id: z.string(),
  name: z.string(),
  appearance: z.enum(["dark", "light"]),
  colors: ThemeColorsSchema,
  source: z.enum(["builtin", "file"]),
});
export type ThemePalette = z.infer<typeof ThemePaletteSchema>;

export const CliImportResultSchema = z.object({
  importedThreads: z.number().int().nonnegative(),
  importedMessages: z.number().int().nonnegative(),
  sourcesScanned: z.array(z.string()),
  summary: z.string(),
});
export type CliImportResult = z.infer<typeof CliImportResultSchema>;

// ---- 7. Personal Settings & This Computer (Server) Settings ----

export const SidebarSectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(60),
  parentId: z.string().nullable().optional(),
});
export type SidebarSection = z.infer<typeof SidebarSectionSchema>;

export const SidebarLayoutSchema = z.object({
  sections: z.array(SidebarSectionSchema).default([]),
  order: z.array(z.string()).default([]),
  agentAssignments: z.record(z.string(), z.string()).default({}),
  collapsedSectionIds: z.array(z.string()).default([]),
});
export type SidebarLayout = z.infer<typeof SidebarLayoutSchema>;

export const PersonalSettingsSchema = z.object({
  // Onboarding & Sidebar Layout
  onboardingCompleted: z.boolean().default(false),
  sidebarLayout: SidebarLayoutSchema.default({
    sections: [],
    order: [],
    agentAssignments: {},
    collapsedSectionIds: [],
  }),

  // General > Conversations
  sendShortcut: z.enum(["enter", "mod-enter"]).default("enter"),
  sidebarChatOrder: z.enum(["recent", "manual", "alphabetical"]).default("recent"),
  showAgentSteps: z.boolean().default(false),
  compactMessageActions: z.boolean().default(true),
  externalLinkTarget: z
    .preprocess(
      (val) => (val === "qibot-browser" ? "sapbot-browser" : val),
      z.enum(["default-browser", "sapbot-browser"]),
    )
    .default("default-browser"),
  busyMessageMode: BusyMessageModeSchema.default("queue"),
  pinnedRailPages: z
    .array(
      z.enum([
        "command-center",
        "routines",
        "workflows",
        "tasks",
        "meetings",
        "schedule",
        "usage",
        "library",
      ]),
    )
    .default(["command-center", "routines", "workflows", "tasks", "meetings", "usage", "library"]),

  // Appearance > Colors & Text
  appearanceMode: z.enum(["dark", "light", "system"]).default("dark"),
  transparentWindow: z.boolean().default(false),
  defaultBotShape: BotShapeSchema.default("bulat"),
  logoColor: z.enum(["emerald", "violet", "sky", "amber", "rose", "cyan"]).default("sky"),
  chatColor: z.string().nullable().default("#1E1F25"),
  chatColorLight: z.string().nullable().default("#111216"),
  bubbleStyle: z.enum(["filled", "minimal"]).default("filled"),
  chatBackground: z.enum(["default", "dots", "grid", "aurora"]).default("default"),
  language: z
    .preprocess(
      (val) => (val === "id" || val === "en" ? val : typeof val === "string" ? "en" : val),
      z.enum(["id", "en"]),
    )
    .default("id"),
  interfaceSize: z.enum(["80", "90", "100", "110", "120"]).default("100"),
  interfaceFont: z.enum(["Inter", "System UI", "SF Pro Display", "Plus Jakarta Sans"]).default("Inter"),
  codeFont: z.enum(["JetBrains Mono", "SF Mono", "Fira Code", "Menlo"]).default("JetBrains Mono"),

  // Notifications
  desktopNotifications: z.boolean().default(true),
  notificationPreview: z.boolean().default(true),
  serverNotificationLevel: z.enum(["all", "mentions", "muted"]).default("all"),
  serverMuted: z.boolean().default(false),
  taskSound: z.enum(["off", "classic", "default", "mech", "bubble", "press"]).default("classic"),
  soundFeedback: z.boolean().default(false),
  soundTheme: z.enum(["default", "mech", "bubble", "press"]).default("default"),

  // Voice
  dictationModel: z
    .preprocess(
      (val) =>
        val === "parakeet-tdt-0.6b-v3" || val === "cohere-transcribe-03-2026" ? "whisper-turbo" : val,
      z.enum([
        "whisper-turbo",
        "whisper-small-local",
        "elevenlabs-scribe",
        "groq-whisper-large-v3-turbo",
        "gemini-audio",
        "openai-whisper",
      ]),
    )
    .default("whisper-turbo"),
  spokenLanguage: z.string().default("auto"),
  readRepliesAloud: z.boolean().default(false),
  speechModel: z
    .preprocess(
      (val) => (val === "xai-tts" ? "supertonic-local" : val),
      z.enum(["supertonic-local", "kokoro-local", "piper-local", "elevenlabs-flash-v2.5"]),
    )
    .default("supertonic-local"),
  localTtsEndpoint: z.string().max(512).default("http://127.0.0.1:8880/v1/audio/speech"),
  piperVoiceModelPath: z.string().max(512).default(""),
  realtimeVoiceEnabled: z.boolean().default(false),
  realtimeVoiceModel: z.string().max(120).default("gpt-4o-realtime-preview"),
  realtimeVoiceName: z.string().max(64).default("alloy"),
  speechVoice: z.string().default("Samantha"),
  speechVoiceId: z.string().default("Damayanti"),
  speechVoiceEn: z.string().default("Samantha"),
  speechSpeed: z.number().min(0.5).max(2.0).default(1.0),
  liveVoiceMode: z.boolean().default(false),
  liveVoiceChoice: z.string().default("automatic"),

  // Voice Assistant ("Hai Sap")
  voiceAssistantEnabled: z.boolean().default(true),
  voiceShortcut: z.string().default("Alt+Space"),
  spotlightShortcut: z.string().default("CommandOrControl+Shift+Space"),
  statusPillEnabled: z.boolean().default(true),
  voiceWakeWordEnabled: z.boolean().default(false),
  voiceWakePhrases: z
    .array(z.string().trim().min(1).max(60))
    .default(["hai sap", "hey sap", "halo sap", "hi sap"]),
  voiceCoordinatorAgentId: z.string().nullable().default(null),
  voiceOverrideProviderId: AnyProviderIdSchema.nullable().default(null),
  voiceOverrideModel: z.string().nullable().default(null),
  voiceOverrideReasoningEffort: ReasoningEffortSchema.nullable().default(null),
  voiceAutoSpeak: z.boolean().default(true),

  // Profile & Mobile Connect
  profileDisplayName: z.string().default("SapBot User"),
  profileHandle: z.string().default("@user"),
  profileBio: z.string().default("Owner · This Computer"),
  mobileNetworkRoute: z.enum(["private-lan", "direct-all"]).default("private-lan"),
  permanentMobileLinkEnabled: z.boolean().default(true),

  // App Behavior (Startup & Background)
  launchAtLogin: z.boolean().default(false),
  restoreLastWorkspace: z.boolean().default(true),
  keepRemoteSessions: z.boolean().default(true),
  quitGuard: z.enum(["working", "always", "never"]).default("working"),
  confirmQuitWithDoubleCmdQ: z.boolean().default(true),
  keepRunningInBackground: z.boolean().default(true),
  keepAwake: z.boolean().default(true),
  keepAwakeOnBattery: z.boolean().default(false),

  // Legacy HUD settings retained for DB compatibility
  macBookNotch: z.boolean().default(false),
  macBookNotchIdle: z.boolean().default(true),
  macBookNotchAdditionalDisplays: z.boolean().default(true),
  macBookNotchHaptics: z.boolean().default(true),
  macBookNotchWidthPercent: z.number().int().min(70).max(140).default(100),
  macBookNotchHeightPercent: z.number().int().min(70).max(140).default(100),

  // Agent Dock
  agentDockShown: z.boolean().default(false),
  agentDockPlacement: z.enum(["window", "screen"]).default("window"),
  agentDockEdge: z.enum(["right", "left"]).default("right"),
  agentDockSizePercent: z.number().int().min(70).max(130).default(100),
  agentDockAutoHide: z.boolean().default(false),
  agentDockEdgeStrip: z.boolean().default(true),
  agentDockShowResults: z.boolean().default(true),
  agentDockActiveSeats: z.boolean().default(true),
  agentDockAgentIds: z.array(z.string()).default([]),

  // Updates
  updateTrack: z.enum(["Stable", "Preview"]).default("Stable"),
  autoDownloadUpdates: z.boolean().default(true),
  autoInstallUpdates: z.boolean().default(false),
  allowRemoteUpdates: z.boolean().default(true),
});
export type PersonalSettings = z.infer<typeof PersonalSettingsSchema>;

export const DEFAULT_PERSONAL_SETTINGS: PersonalSettings = PersonalSettingsSchema.parse({});
export const PersonalSettingsPatchSchema = stripDefaultsToPatch(PersonalSettingsSchema);

export const CustomProviderEndpointSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  baseUrl: z.string().min(1),
  apiKeyHasValue: z.boolean().default(false),
  defaultModel: z.string().default("gpt-4o"),
  models: z.array(z.string()).default(["gpt-4o"]),
});
export type CustomProviderEndpoint = z.infer<typeof CustomProviderEndpointSchema>;

export const CustomAcpAgentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  workingDirectory: z.string().default(""),
});
export type CustomAcpAgent = z.infer<typeof CustomAcpAgentSchema>;

export const BrowserProfileItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  proxyUrl: z.string().default(""),
  userAgent: z.string().default(""),
  createdAt: z.string(),
});
export type BrowserProfileItem = z.infer<typeof BrowserProfileItemSchema>;

export const HostedSiteItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  localPort: z.number().int().positive(),
  directoryPath: z.string(),
  agentId: z.string().nullable().default(null),
  status: z.enum(["running", "stopped"]).default("running"),
});
export type HostedSiteItem = z.infer<typeof HostedSiteItemSchema>;

export const AuditLogCategorySchema = z.enum([
  "tool",
  "permission",
  "provider",
  "vault",
  "security",
  "bridge",
]);
export type AuditLogCategory = z.infer<typeof AuditLogCategorySchema>;

export const AuditLogEntrySchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  actor: z.string(),
  category: AuditLogCategorySchema,
  action: z.string(),
  detail: z.string(),
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;

export const AuditLogListQuerySchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
  category: AuditLogCategorySchema.optional(),
  actor: z.string().trim().min(1).max(120).optional(),
  search: z.string().trim().min(1).max(200).optional(),
});
export type AuditLogListQuery = z.infer<typeof AuditLogListQuerySchema>;

export const AuditLogListResultSchema = z.object({
  logs: z.array(AuditLogEntrySchema),
  total: z.number().int().nonnegative(),
});
export type AuditLogListResult = z.infer<typeof AuditLogListResultSchema>;

export const MAX_HOST_PERSONALITY_LENGTH = 16_000;
export const DEFAULT_HOST_PERSONALITY =
  "You are running on a SapBot host. Be concise, proactive, accurate, and verify results before reporting completion.";

export const ProviderPoolStrategySchema = z.enum(["failover", "round-robin"]);
export type ProviderPoolStrategy = z.infer<typeof ProviderPoolStrategySchema>;

export const DEFAULT_SAPBOT_GIT_CO_AUTHOR_TRAILER =
  "Co-Authored-By: SapBot <365882615+sapbot-ai@users.noreply.github.com>";
export const LEGACY_SAPBOT_GIT_CO_AUTHOR_TRAILER = "Co-Authored-By: SapBot <agent@sapbot.local>";

export const WebSearchProviderSchema = z.enum([
  "auto",
  "tavily",
  "brave",
  "exa",
  "perplexity",
  "searxng",
  "duckduckgo",
]);
export type WebSearchProvider = z.infer<typeof WebSearchProviderSchema>;

export const WebSearchFallbackPolicySchema = z.enum(["strict", "allow_fallback"]);
export type WebSearchFallbackPolicy = z.infer<typeof WebSearchFallbackPolicySchema>;

export const MediaImageProviderSchema = z.enum(["auto", "gemini", "openai", "openai-compatible"]);
export type MediaImageProvider = z.infer<typeof MediaImageProviderSchema>;

export const MediaVoiceProviderSchema = z.enum(["auto", "elevenlabs", "openai"]);
export type MediaVoiceProvider = z.infer<typeof MediaVoiceProviderSchema>;

export const SecurityComfortLevelSchema = z.enum(["comfortable", "balanced", "strict"]);
export type SecurityComfortLevel = z.infer<typeof SecurityComfortLevelSchema>;

export const AdminActionTierSchema = z.enum(["daily", "standard", "sensitive", "critical"]);
export type AdminActionTier = z.infer<typeof AdminActionTierSchema>;

export const AdminUnlockStatusSchema = z.object({
  unlocked: z.boolean(),
  expiresAt: z.string().nullable(),
  remainingSeconds: z.number().int().min(0),
  comfortLevel: SecurityComfortLevelSchema,
  ttlMinutes: z.number().int().min(0).max(1440),
  adminPinConfigured: z.boolean(),
});
export type AdminUnlockStatus = z.infer<typeof AdminUnlockStatusSchema>;

export const ServerSettingsSchema = z.object({
  // 1. General (This Computer)
  computerName: z.string().default("This Computer"),
  computerSubtitle: z.string().default("MacBook · Local Host"),
  plushVariant: z.enum(["emerald", "violet", "sky", "amber", "rose"]).default("emerald"),

  // 1b. Admin Security & Unlock Session Comfort
  securityComfortLevel: SecurityComfortLevelSchema.default("comfortable"),
  adminUnlockTtlMinutes: z.number().int().min(0).max(1440).default(30),

  // 2. Personality
  hostPersonality: z.string().max(MAX_HOST_PERSONALITY_LENGTH).default(DEFAULT_HOST_PERSONALITY),

  // 3. Agent Defaults
  timezone: z.string().default(() => detectSystemTimezone()),
  maxTurnLimit: z.number().int().min(1).max(200).default(40),
  maxParallelTasks: z.number().int().min(1).max(16).default(4),
  dailyBudgetUsd: z.number().min(0).max(1_000_000).default(0),
  monthlyBudgetUsd: z.number().min(0).max(1_000_000).default(0),
  maxTurnCostUsd: z.number().min(0).max(10_000).default(0),
  budgetWarnPercent: z.number().min(1).max(100).default(80),
  budgetHardStopEnabled: z.boolean().default(false),
  defaultAllowAutomation: z.boolean().default(true),
  defaultAllowNewChat: z.boolean().default(true),
  defaultQuickAcknowledgement: z.boolean().default(true),
  defaultBusyMessageMode: BusyMessageModeSchema.default("queue"),
  gitCoAuthorEnabled: z.boolean().default(true),
  gitCoAuthorTrailer: z.string().default(DEFAULT_SAPBOT_GIT_CO_AUTHOR_TRAILER),
  globalTurboModeEnabled: z.boolean().default(false),
  globalTurboAcknowledgedAt: z.string().nullable().default(null),

  // 4. Memory
  memoryLimitPerAgent: z.number().int().min(10).max(2000).default(200),
  memoryReviewFrequency: z.enum(["every-turn", "daily", "weekly", "manual"]).default("daily"),
  autoProfileMemoryEnabled: z.boolean().default(true),
  skillLearningFromMemory: z.boolean().default(true),
  browsingMemoryEnabled: z.boolean().default(true),

  // 5. Desktop / Remote Control
  remoteDesktopEnabled: z.boolean().default(false),
  remoteControlRequireApproval: z.boolean().default(true),

  // 6. Providers & Model Tuning
  defaultProviderId: AnyProviderIdSchema.default("claude"),
  defaultModel: z.string().default("claude-sonnet-5-5"),
  backupModels: z.array(BackupModelChoiceSchema).default([]),
  promptCacheTtl: z.enum(["5m", "1h", "off"]).default("5m"),
  claudeCompactWindowTokens: z.number().int().min(16_000).max(500_000).default(DEFAULT_COMPACT_WINDOW_TOKENS),
  hiddenModels: z.array(z.string()).default([]),
  customProviders: z.array(CustomProviderEndpointSchema).default([]),
  customAcpAgents: z.array(CustomAcpAgentSchema).default([]),
  providerPoolStrategies: z.record(z.string(), ProviderPoolStrategySchema).default({}),

  // 7. Browser Profiles, Web Search, Native Media Generation, Sites & Audit
  webSearchProvider: WebSearchProviderSchema.default("auto"),
  webSearchFallbackPolicy: WebSearchFallbackPolicySchema.default("strict"),
  webSearchSearxngUrl: z.string().default(""),
  webSearchVaultItemId: z.string().default(""),
  mediaImageProvider: MediaImageProviderSchema.default("auto"),
  mediaImageModel: z.string().default(""),
  mediaImageBaseUrl: z.string().default(""),
  mediaImageVaultItemId: z.string().default(""),
  mediaVoiceProvider: MediaVoiceProviderSchema.default("auto"),
  mediaVoiceModel: z.string().default(""),
  mediaVoiceId: z.string().default(""),
  mediaVoiceVaultItemId: z.string().default(""),
  browserProfiles: z.array(BrowserProfileItemSchema).default([
    {
      id: "default-work",
      name: "Work Profile",
      proxyUrl: "",
      userAgent: "",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ]),
  hostedSites: z.array(HostedSiteItemSchema).default([]),
  auditLogs: z.array(AuditLogEntrySchema).default([]),
});
export type ServerSettings = z.infer<typeof ServerSettingsSchema>;

export const DEFAULT_SERVER_SETTINGS: ServerSettings = ServerSettingsSchema.parse({});
export const ServerSettingsPatchSchema = stripDefaultsToPatch(ServerSettingsSchema);

export const LocalServerProbeResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  online: z.boolean(),
  models: z.array(z.string()),
  latencyMs: z.number().nullable(),
});
export type LocalServerProbeResult = z.infer<typeof LocalServerProbeResultSchema>;

export const ProviderConnectionTestResultSchema = z.object({
  ok: z.boolean(),
  providerId: z.string(),
  displayName: z.string(),
  model: z.string(),
  configured: z.boolean(),
  available: z.boolean(),
  liveChecked: z.boolean(),
  latencyMs: z.number().nullable(),
  detail: z.string(),
});
export type ProviderConnectionTestResult = z.infer<typeof ProviderConnectionTestResultSchema>;

export const SystemMetricsSchema = z.object({
  cpuModel: z.string(),
  cpuCores: z.number().int(),
  loadAvg1m: z.number(),
  totalMemoryGb: z.number(),
  freeMemoryGb: z.number(),
  usedMemoryPercent: z.number(),
  uptimeHours: z.number(),
  platform: z.string(),
  arch: z.string(),
  workspaceDiskBytes: z.number(),
});
export type SystemMetrics = z.infer<typeof SystemMetricsSchema>;

// ---- 8. Phase 1 Additions: Multi-Account Pool, Interactive Prompts, Usage & Agent Data Tables ----

export const UsageLimitWindowKindSchema = z.enum(["session", "weekly", "monthly", "other"]);
export type UsageLimitWindowKind = z.infer<typeof UsageLimitWindowKindSchema>;

export const UsageLimitWindowSchema = z.object({
  id: z.string().min(1),
  kind: UsageLimitWindowKindSchema,
  label: z.string().min(1),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.string().nullable().default(null),
  windowDurationMins: z.number().int().positive().nullable().default(null),
});
export type UsageLimitWindow = z.infer<typeof UsageLimitWindowSchema>;

export const AccountUsageLimitsSchema = z.object({
  checkedAt: z.string(),
  windows: z.array(UsageLimitWindowSchema).default([]),
  unavailableReason: z.enum(["unsupported", "probeFailed"]).nullable().default(null),
  unavailableMessage: z.string().nullable().default(null),
});
export type AccountUsageLimits = z.infer<typeof AccountUsageLimitsSchema>;

export const ProviderAccountSchema = z.object({
  id: z.string().min(1),
  providerId: AnyProviderIdSchema,
  label: z.string().trim().min(1).max(120),
  email: z.string().nullable().default(null),
  plan: z.string().nullable().default(null),
  authType: z.enum(["api-key", "subscription", "custom-endpoint", "local"]).default("api-key"),
  hasApiKey: z.boolean(),
  profileDir: z.string().nullable().default(null),
  source: z
    .preprocess((val) => (val === "qibot" ? "sapbot" : val), z.enum(["sapbot", "cli-default"]))
    .default("sapbot"),
  baseUrl: z.string().nullable(),
  defaultModel: z.string().nullable(),
  isActive: z.boolean(),
  priority: z.number().int().default(0),
  cooldownUntil: z.string().nullable(),
  lastError: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  quotaUsedPercent: z.number().nullable().default(null),
  quotaWindowMinutes: z.number().int().nullable().default(null),
  quotaResetsAt: z.string().nullable().default(null),
  usageLimits: AccountUsageLimitsSchema.nullable().default(null),
  cliInputTokens: z.number().int().nonnegative().default(0),
  cliOutputTokens: z.number().int().nonnegative().default(0),
  cliSessions: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
});
export type ProviderAccount = z.infer<typeof ProviderAccountSchema>;

export const CreateProviderAccountInputSchema = z.object({
  providerId: AnyProviderIdSchema,
  label: z.string().trim().min(1).max(120),
  email: z.string().trim().max(200).optional(),
  plan: z.string().trim().max(80).optional(),
  authType: z.enum(["api-key", "subscription", "custom-endpoint", "local"]).default("api-key"),
  apiKey: z.string().max(1_000).optional(),
  profileDir: z.string().max(600).optional(),
  source: z
    .preprocess((val) => (val === "qibot" ? "sapbot" : val), z.enum(["sapbot", "cli-default"]))
    .optional(),
  baseUrl: z.string().max(500).optional(),
  defaultModel: z.string().max(160).optional(),
  priority: z.number().int().default(0),
  activate: z.boolean().default(true),
});
export type CreateProviderAccountInput = z.infer<typeof CreateProviderAccountInputSchema>;

export const SignInProviderOptionsSchema = z.object({
  mode: z.enum(["browser", "terminal"]).default("browser"),
  addNewAccount: z.boolean().default(false),
  accountId: z.string().min(1).optional(),
  label: z.string().trim().max(120).optional(),
  authMethodId: z.string().trim().max(120).optional(),
  preferDeviceCode: z.boolean().optional(),
});
export type SignInProviderOptions = z.infer<typeof SignInProviderOptionsSchema>;
export const SignInProviderOptionsPatchSchema = stripDefaultsToPatch(SignInProviderOptionsSchema);

export const ProviderAuthPhaseSchema = z.enum([
  "idle",
  "starting",
  "waiting_browser",
  "waiting_device_code",
  "waiting_input",
  "verifying",
  "succeeded",
  "failed",
  "cancelled",
]);
export type ProviderAuthPhase = z.infer<typeof ProviderAuthPhaseSchema>;

export const ProviderAuthMethodInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().default(null),
  type: z.enum(["agent", "terminal", "env_var", "browser"]).default("browser"),
});
export type ProviderAuthMethodInfo = z.infer<typeof ProviderAuthMethodInfoSchema>;

export const ProviderAuthFlowStateSchema = z.object({
  flowId: z.string().min(1),
  providerId: AnyProviderIdSchema,
  mode: z.enum(["browser", "terminal"]).default("browser"),
  phase: ProviderAuthPhaseSchema,
  message: z.string(),
  authorizationUrl: z.string().nullable().default(null),
  verificationUri: z.string().nullable().default(null),
  userCode: z.string().nullable().default(null),
  loopbackPort: z.number().int().positive().nullable().default(null),
  acceptsCallbackUrl: z.boolean().default(false),
  acceptsInput: z.boolean().default(false),
  inputPrompt: z.string().nullable().default(null),
  outputTail: z.string().default(""),
  authMethods: z.array(ProviderAuthMethodInfoSchema).default([]),
  verifiedAccountEmail: z.string().nullable().default(null),
  verifiedAccountLabel: z.string().nullable().default(null),
  verifiedAccountPlan: z.string().nullable().default(null),
  browserOpenedOnHost: z.boolean().default(false).optional(),
  errorHint: z.string().nullable().default(null),
  startedAt: z.string(),
  updatedAt: z.string(),
});
export type ProviderAuthFlowState = z.infer<typeof ProviderAuthFlowStateSchema>;

export const SignInProviderResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  flow: ProviderAuthFlowStateSchema.optional(),
});
export type SignInProviderResult = z.infer<typeof SignInProviderResultSchema>;

export const SubmitProviderAuthCallbackInputSchema = z.object({
  providerIdOrFlowId: z.string().trim().min(1).max(160),
  callbackUrlOrCode: z.string().trim().min(1).max(4_000),
});
export type SubmitProviderAuthCallbackInput = z.infer<typeof SubmitProviderAuthCallbackInputSchema>;

export const UsageRecordSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string(),
  threadId: z.string().min(1),
  providerId: z.string().min(1),
  accountId: z.string().nullable(),
  model: z.string(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  queueMs: z.number().int().nonnegative().optional(),
  llmMs: z.number().int().nonnegative().optional(),
  toolMs: z.number().int().nonnegative().optional(),
  projectId: z.string().nullable().optional(),
  workflowId: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type UsageRecord = z.infer<typeof UsageRecordSchema>;

export const UsageExportFormatSchema = z.enum(["csv", "json"]);
export type UsageExportFormat = z.infer<typeof UsageExportFormatSchema>;

export const UsageExportResultSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  content: z.string(),
  recordCount: z.number().int().nonnegative(),
});
export type UsageExportResult = z.infer<typeof UsageExportResultSchema>;

export const UsageSummarySchema = z.object({
  totalInputTokens: z.number().int().nonnegative(),
  totalOutputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
  totalTurns: z.number().int().nonnegative(),
  byProvider: z.array(
    z.object({
      providerId: z.string(),
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
      costUsd: z.number().nonnegative(),
      turns: z.number().int().nonnegative(),
    }),
  ),
  byAgent: z.array(
    z.object({
      agentId: z.string(),
      agentName: z.string(),
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
      costUsd: z.number().nonnegative(),
      turns: z.number().int().nonnegative(),
    }),
  ),
  byAccount: z
    .array(
      z.object({
        accountId: z.string(),
        providerId: z.string(),
        label: z.string(),
        email: z.string().nullable(),
        plan: z.string().nullable(),
        authType: z.enum(["api-key", "subscription", "custom-endpoint", "local"]),
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
        costUsd: z.number().nonnegative(),
        turns: z.number().int().nonnegative(),
        cliInputTokens: z.number().int().nonnegative(),
        cliOutputTokens: z.number().int().nonnegative(),
        cliSessions: z.number().int().nonnegative(),
        quotaUsedPercent: z.number().nullable(),
        quotaWindowMinutes: z.number().int().nullable(),
        quotaResetsAt: z.string().nullable(),
        usageLimits: AccountUsageLimitsSchema.nullable().default(null),
        isActive: z.boolean().optional(),
        lastUsedAt: z.string().nullable(),
      }),
    )
    .default([]),
  recentDaily: z.array(
    z.object({
      date: z.string(),
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
      costUsd: z.number().nonnegative(),
      turns: z.number().int().nonnegative(),
    }),
  ),
  recentRecords: z.array(UsageRecordSchema),
  byModel: z
    .array(
      z.object({
        providerId: z.string(),
        model: z.string(),
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
        costUsd: z.number().nonnegative(),
        turns: z.number().int().nonnegative(),
      }),
    )
    .optional(),
  byProject: z
    .array(
      z.object({
        projectId: z.string(),
        projectName: z.string(),
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
        costUsd: z.number().nonnegative(),
        turns: z.number().int().nonnegative(),
        budgetUsd: z.number().nonnegative(),
      }),
    )
    .optional(),
  byWorkflow: z
    .array(
      z.object({
        workflowId: z.string(),
        workflowName: z.string(),
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
        costUsd: z.number().nonnegative(),
        turns: z.number().int().nonnegative(),
        budgetUsd: z.number().nonnegative(),
      }),
    )
    .optional(),
  budget: BudgetUtilizationSchema.optional(),
  dailyBudget: BudgetUtilizationSchema.optional(),
  agentBudgets: z.record(z.string(), BudgetUtilizationSchema).optional(),
  agentDailyBudgets: z.record(z.string(), BudgetUtilizationSchema).optional(),
  projectBudgets: z.record(z.string(), BudgetUtilizationSchema).optional(),
  workflowBudgets: z.record(z.string(), BudgetUtilizationSchema).optional(),
});
export type UsageSummary = z.infer<typeof UsageSummarySchema>;

export const AskUserOptionSchema = z.object({
  label: z.string().min(1),
  description: z.string().optional(),
});
export type AskUserOption = z.infer<typeof AskUserOptionSchema>;

export const AskUserQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  header: z.string().optional(),
  multiSelect: z.boolean().default(false),
  allowOther: z.boolean().default(true),
  options: z.array(AskUserOptionSchema).default([]),
});
export type AskUserQuestion = z.infer<typeof AskUserQuestionSchema>;

export const AskUiFieldSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: z
    .enum(["text", "textarea", "number", "boolean", "select", "multiselect", "date", "password"])
    .default("text"),
  placeholder: z.string().optional(),
  required: z.boolean().default(false),
  defaultValue: z.unknown().optional(),
  options: z.array(z.string()).default([]),
});
export type AskUiField = z.infer<typeof AskUiFieldSchema>;

export const InteractionStatusSchema = z.enum(["pending", "resolved", "cancelled"]);
export type InteractionStatus = z.infer<typeof InteractionStatusSchema>;

export const CapabilityConsentSummarySchema = z.object({
  subjectName: z.string(),
  action: z.enum(["propose_install", "enable", "disable", "remove"]),
  transport: z.enum(["stdio", "http", "sse"]),
  target: z.string(),
  envKeysRequested: z.array(z.string()).default([]),
  toolCount: z.number().int().nonnegative().default(0),
  riskSummary: z.string(),
});
export type CapabilityConsentSummary = z.infer<typeof CapabilityConsentSummarySchema>;

export const ConnectServiceKindSchema = z.enum(["mcp_oauth", "mcp_secrets", "google_workspace", "linkedin"]);
export type ConnectServiceKind = z.infer<typeof ConnectServiceKindSchema>;

export const ConnectServiceKeyFieldSchema = z.object({
  key: z.string().min(1),
  label: z.string().optional(),
  target: z.enum(["env", "header"]).default("env"),
  secret: z.boolean().default(true),
  placeholder: z.string().optional(),
});
export type ConnectServiceKeyField = z.infer<typeof ConnectServiceKeyFieldSchema>;

export const InteractionRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string().min(1),
    kind: z.literal("permission"),
    agentId: z.string().min(1),
    threadId: z.string().min(1),
    channelId: z.string().optional(),
    messageId: z.string().min(1),
    status: InteractionStatusSchema,
    toolName: z.string(),
    actionSummary: z.string(),
    details: z.string().default(""),
    allowAlways: z.boolean().default(true),
    riskTier: ToolRiskTierSchema.optional(),
    actionCategories: z.array(RuntimeActionCategorySchema).optional(),
    externalWriteTarget: z.string().optional(),
    capabilityConsent: CapabilityConsentSummarySchema.optional(),
    createdAt: z.string(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal("ask_user"),
    agentId: z.string().min(1),
    threadId: z.string().min(1),
    channelId: z.string().optional(),
    messageId: z.string().min(1),
    status: InteractionStatusSchema,
    title: z.string().default("Questions"),
    questions: z.array(AskUserQuestionSchema),
    createdAt: z.string(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal("ask_ui"),
    agentId: z.string().min(1),
    threadId: z.string().min(1),
    channelId: z.string().optional(),
    messageId: z.string().min(1),
    status: InteractionStatusSchema,
    title: z.string(),
    description: z.string().default(""),
    fields: z.array(AskUiFieldSchema),
    submitLabel: z.string().default("Submit"),
    createdAt: z.string(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal("acknowledge_request"),
    agentId: z.string().min(1),
    threadId: z.string().min(1),
    channelId: z.string().optional(),
    messageId: z.string().min(1),
    status: InteractionStatusSchema,
    title: z.string(),
    summary: z.string(),
    confirmLabel: z.string().default("Approve & Continue"),
    cancelLabel: z.string().default("Decline"),
    createdAt: z.string(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal("request_api_key"),
    agentId: z.string().min(1),
    threadId: z.string().min(1),
    channelId: z.string().optional(),
    messageId: z.string().min(1),
    status: InteractionStatusSchema,
    keyName: z.string(),
    description: z.string(),
    envVar: z.string().optional(),
    secretType: VaultItemTypeSchema.default("api-key"),
    createdAt: z.string(),
  }),
  z.object({
    id: z.string().min(1),
    kind: z.literal("connect_service"),
    agentId: z.string().min(1),
    threadId: z.string().min(1),
    channelId: z.string().optional(),
    messageId: z.string().min(1),
    status: InteractionStatusSchema,
    serviceKind: ConnectServiceKindSchema,
    title: z.string().min(1),
    description: z.string().default(""),
    serverId: z.string().optional(),
    serverName: z.string().optional(),
    serverUrl: z.string().optional(),
    configured: z.boolean().default(true),
    defaultRedirectUri: z.string().optional(),
    requiredKeys: z.array(ConnectServiceKeyFieldSchema).default([]),
    allowManualToken: z.boolean().default(false),
    createdAt: z.string(),
  }),
]);
export type InteractionRequest = z.infer<typeof InteractionRequestSchema>;

export const ResolveInteractionInputSchema = z.object({
  interactionId: z.string().min(1),
  approved: z.boolean().optional(),
  alwaysAllow: z.boolean().optional(),
  answers: z.record(z.string(), z.unknown()).optional(),
  secretValue: z.string().optional(),
});
export type ResolveInteractionInput = z.infer<typeof ResolveInteractionInputSchema>;

export const AgentDataTableSummarySchema = z.object({
  name: z.string(),
  ownerAgentId: z.string().nullable(),
  rowCount: z.number().int().nonnegative(),
  columns: z.array(z.string()),
  sql: z.string(),
});
export type AgentDataTableSummary = z.infer<typeof AgentDataTableSummarySchema>;

export const AgentDataQueryResultSchema = z.object({
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.unknown())),
  rowCount: z.number().int().nonnegative(),
});
export type AgentDataQueryResult = z.infer<typeof AgentDataQueryResultSchema>;

// ---- 10. Composer Prompt Templates (Phase 2) ----

export const PromptTemplateSchema = z.object({
  id: z.string().min(1),
  command: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9-_]*$/i),
  title: z.string().trim().min(1).max(80),
  description: z.string().max(240).default(""),
  content: z.string().min(1).max(8000),
  category: z.enum(["builtin", "custom"]).default("custom"),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PromptTemplate = z.infer<typeof PromptTemplateSchema>;

export const CreatePromptTemplateInputSchema = z.object({
  command: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9-_]*$/i),
  title: z.string().trim().min(1).max(80),
  description: z.string().max(240).default(""),
  content: z.string().min(1).max(8000),
});
export type CreatePromptTemplateInput = z.infer<typeof CreatePromptTemplateInputSchema>;

export const UpdatePromptTemplateInputSchema = z.object({
  id: z.string().min(1),
  command: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9-_]*$/i)
    .optional(),
  title: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(240).optional(),
  content: z.string().min(1).max(8000).optional(),
});
export type UpdatePromptTemplateInput = z.infer<typeof UpdatePromptTemplateInputSchema>;

// ---- 11. Routine Flows, Agent Waits, Enterprise Connectors & Browser Multi-Tab/Proxy (Phase 3) ----

export const RoutineFlowLinkSchema = z.object({
  id: z.string().min(1),
  routineId: z.string().min(1),
  fromAgentId: z.string().min(1),
  toAgentId: z.string().min(1),
  instruction: z.string().max(4_000).default(""),
  createdAt: z.string(),
});
export type RoutineFlowLink = z.infer<typeof RoutineFlowLinkSchema>;

export const CreateRoutineFlowLinkInputSchema = z.object({
  routineId: z.string().min(1),
  fromAgentId: z.string().min(1),
  toAgentId: z.string().min(1),
  instruction: z.string().max(4_000).default(""),
});
export type CreateRoutineFlowLinkInput = z.infer<typeof CreateRoutineFlowLinkInputSchema>;

export const AgentWaitSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  threadId: z.string().nullable().default(null),
  routineId: z.string().nullable().default(null),
  requestText: z.string().min(1).max(4_000),
  note: z.string().max(2_000).default(""),
  status: z.enum(["open", "woken", "closed", "cancelled"]).default("open"),
  wokenAt: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type AgentWait = z.infer<typeof AgentWaitSchema>;

export const CreateAgentWaitInputSchema = z.object({
  agentId: z.string().min(1),
  threadId: z.string().optional(),
  routineId: z.string().optional(),
  requestText: z.string().trim().min(1).max(4_000),
  note: z.string().trim().max(2_000).default(""),
});
export type CreateAgentWaitInput = z.infer<typeof CreateAgentWaitInputSchema>;

export const ConnectorAuthStateSchema = z.enum([
  "connected",
  "disconnected",
  "expired",
  "insufficient_permissions",
  "rate_limited",
  "provider_unavailable",
  "ready",
]);
export type ConnectorAuthState = z.infer<typeof ConnectorAuthStateSchema>;

export const GitHubConnectorStatusSchema = z.object({
  cliAvailable: z.boolean(),
  cliVersion: z.string().nullable(),
  ghAuthenticated: z.boolean(),
  patConfigured: z.boolean(),
  login: z.string().nullable(),
  name: z.string().nullable(),
  reposCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
  authState: ConnectorAuthStateSchema.default("disconnected"),
  reconnectRequired: z.boolean().default(false),
});
export type GitHubConnectorStatus = z.infer<typeof GitHubConnectorStatusSchema>;

export function isGitHubConnectorConnected(
  status: Pick<GitHubConnectorStatus, "ghAuthenticated" | "authState"> | null | undefined,
): boolean {
  if (!status) return false;
  if (status.authState) return status.authState === "connected";
  return Boolean(status.ghAuthenticated);
}

export const GitHubDeviceFlowStatusSchema = z.enum(["pending", "completed", "failed", "cancelled"]);
export type GitHubDeviceFlowStatus = z.infer<typeof GitHubDeviceFlowStatusSchema>;

export const GitHubDeviceFlowStateSchema = z.object({
  flowId: z.string().min(1),
  status: GitHubDeviceFlowStatusSchema,
  method: z.enum(["oauth_device", "gh_cli"]),
  verificationUri: z.string(),
  userCode: z.string().nullable(),
  expiresInSeconds: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type GitHubDeviceFlowState = z.infer<typeof GitHubDeviceFlowStateSchema>;

export const BitwardenTwoFactorMethodSchema = z.enum(["authenticator", "email", "yubikey"]);
export type BitwardenTwoFactorMethod = z.infer<typeof BitwardenTwoFactorMethodSchema>;

export const UnlockBitwardenInputSchema = z.object({
  serverUrl: z.string().trim().max(500).optional(),
  email: z.string().trim().max(300).optional(),
  password: z.string().min(1).max(1000),
  twoFactorMethod: BitwardenTwoFactorMethodSchema.optional(),
  twoFactorCode: z.string().trim().min(4).max(64).optional(),
});
export type UnlockBitwardenInput = z.infer<typeof UnlockBitwardenInputSchema>;

export const GitHubRepoSummarySchema = z.object({
  fullName: z.string(),
  private: z.boolean(),
  description: z.string(),
  defaultBranch: z.string(),
  updatedAt: z.string(),
  url: z.string(),
});
export type GitHubRepoSummary = z.infer<typeof GitHubRepoSummarySchema>;

export const GitHubIssueOrPrSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  state: z.string(),
  author: z.string(),
  isPr: z.boolean(),
  url: z.string(),
  updatedAt: z.string(),
});
export type GitHubIssueOrPr = z.infer<typeof GitHubIssueOrPrSchema>;

export const OnePasswordConnectorStatusSchema = z.object({
  cliAvailable: z.boolean(),
  cliVersion: z.string().nullable(),
  serviceAccountConfigured: z.boolean(),
  accounts: z.array(z.object({ url: z.string(), email: z.string() })),
  vaultNames: z.array(z.string()),
  itemCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type OnePasswordConnectorStatus = z.infer<typeof OnePasswordConnectorStatusSchema>;

export const BitwardenConnectorStatusSchema = z.object({
  cliAvailable: z.boolean(),
  cliVersion: z.string().nullable(),
  connected: z.boolean(),
  serverUrl: z.string().nullable(),
  email: z.string().nullable(),
  unlocked: z.boolean(),
  itemCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type BitwardenConnectorStatus = z.infer<typeof BitwardenConnectorStatusSchema>;

export const ConnectorVaultEntrySchema = z.object({
  id: z.string(),
  source: z.enum(["local-vault", "1password", "bitwarden", "proton-pass"]),
  title: z.string(),
  username: z.string(),
  domain: z.string(),
  hasSecret: z.boolean(),
});
export type ConnectorVaultEntry = z.infer<typeof ConnectorVaultEntrySchema>;

export const ProtonPassConnectorStatusSchema = z.object({
  cliAvailable: z.boolean(),
  cliVersion: z.string().nullable(),
  signedIn: z.boolean(),
  vaultCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type ProtonPassConnectorStatus = z.infer<typeof ProtonPassConnectorStatusSchema>;

export const ComposioConnectorStatusSchema = z.object({
  configured: z.boolean(),
  accountLabel: z.string().nullable(),
  error: z.string().nullable(),
  authState: ConnectorAuthStateSchema.default("disconnected"),
  reconnectRequired: z.boolean().default(false),
});
export type ComposioConnectorStatus = z.infer<typeof ComposioConnectorStatusSchema>;

export const ConnectorOAuthFlowStatusSchema = z.object({
  flowId: z.string().min(1),
  connectorId: z.enum(["google_workspace", "linkedin"]),
  status: z.enum(["pending", "completed", "error", "cancelled"]),
  authUrl: z.string().nullable(),
  redirectUri: z.string(),
  loopbackPort: z.number().int().positive().nullable(),
  error: z.string().nullable(),
  updatedAt: z.string(),
});
export type ConnectorOAuthFlowStatus = z.infer<typeof ConnectorOAuthFlowStatusSchema>;

export const GOOGLE_WORKSPACE_READ_ONLY_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
] as const;

export const GOOGLE_WORKSPACE_CALENDAR_DRIVE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/spreadsheets",
] as const;

export const GOOGLE_WORKSPACE_FULL_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/spreadsheets",
] as const;

export const GoogleWorkspaceConfigInputSchema = z.object({
  clientId: z.string().trim().min(1).max(400),
  clientSecret: z.string().trim().max(400).optional(),
  redirectUri: z.string().trim().max(500).optional(),
  scopes: z.array(z.string().trim().min(1).max(300)).optional(),
});
export type GoogleWorkspaceConfigInput = z.infer<typeof GoogleWorkspaceConfigInputSchema>;

export const GoogleWorkspaceConnectorStatusSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  hasClientSecret: z.boolean(),
  clientIdPreview: z.string().nullable(),
  accountEmail: z.string().nullable(),
  accountName: z.string().nullable(),
  scopes: z.array(z.string()),
  expiresAt: z.string().nullable(),
  defaultRedirectUri: z.string(),
  error: z.string().nullable(),
  authState: ConnectorAuthStateSchema.default("disconnected"),
  reconnectRequired: z.boolean().default(false),
});
export type GoogleWorkspaceConnectorStatus = z.infer<typeof GoogleWorkspaceConnectorStatusSchema>;

export const LinkedInConfigInputSchema = z.object({
  clientId: z.string().trim().min(1).max(400),
  clientSecret: z.string().trim().max(400).optional(),
  redirectUri: z.string().trim().max(500).optional(),
  scopes: z.array(z.string().trim().min(1).max(200)).optional(),
});
export type LinkedInConfigInput = z.infer<typeof LinkedInConfigInputSchema>;

export const LinkedInConnectorStatusSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  hasClientSecret: z.boolean(),
  clientIdPreview: z.string().nullable(),
  memberUrn: z.string().nullable(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  scopes: z.array(z.string()),
  expiresAt: z.string().nullable(),
  defaultRedirectUri: z.string(),
  error: z.string().nullable(),
  authState: ConnectorAuthStateSchema.default("disconnected"),
  reconnectRequired: z.boolean().default(false),
});
export type LinkedInConnectorStatus = z.infer<typeof LinkedInConnectorStatusSchema>;

export const StartConnectorOAuthInputSchema = z.object({
  redirectUri: z.string().trim().max(500).optional(),
  scopes: z.array(z.string().trim().min(1).max(300)).optional(),
});
export type StartConnectorOAuthInput = z.infer<typeof StartConnectorOAuthInputSchema>;

export const CompleteConnectorOAuthInputSchema = z.object({
  flowId: z.string().trim().min(1),
  callbackUrlOrCode: z.string().trim().min(1).max(4000),
});
export type CompleteConnectorOAuthInput = z.infer<typeof CompleteConnectorOAuthInputSchema>;

export const AppleAppQueryResultSchema = z.object({
  ok: z.boolean(),
  app: z.enum(["Mail", "Calendar", "Contacts", "Reminders", "Notes", "Safari"]),
  output: z.string(),
  error: z.string().nullable(),
});
export type AppleAppQueryResult = z.infer<typeof AppleAppQueryResultSchema>;

export const BrowserProxySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  scheme: z.enum(["http", "https", "socks5"]),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  username: z.string().nullable(),
  hasPassword: z.boolean(),
  enabled: z.boolean(),
  createdAt: z.string(),
});
export type BrowserProxy = z.infer<typeof BrowserProxySchema>;

export const CreateBrowserProxyInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  scheme: z.enum(["http", "https", "socks5"]).default("http"),
  host: z.string().trim().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  username: z.string().trim().max(200).optional(),
  password: z.string().max(500).optional(),
  enabled: z.boolean().default(true),
});
export type CreateBrowserProxyInput = z.infer<typeof CreateBrowserProxyInputSchema>;

export const BrowserRecordedActionSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  kind: z.enum(["navigate", "click", "type", "keypress", "submit"]),
  selector: z.string().nullable(),
  url: z.string().nullable(),
  value: z.string().nullable(),
  label: z.string().nullable().optional(),
  fallbackSelectors: z.array(z.string()).max(6).optional(),
});
export type BrowserRecordedAction = z.infer<typeof BrowserRecordedActionSchema>;

export const BrowserTabStateSchema = z.object({
  tabId: z.string(),
  title: z.string(),
  url: z.string(),
  loading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  profileId: z.string(),
  takeoverActive: z.boolean(),
  pipOpen: z.boolean(),
  recording: z.boolean(),
  recordedActions: z.array(BrowserRecordedActionSchema),
});
export type BrowserTabState = z.infer<typeof BrowserTabStateSchema>;

export const BrowserControlStateSchema = z.object({
  open: z.boolean(),
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
  activeTabId: z.string().nullable(),
  pipTabId: z.string().nullable(),
  tabs: z.array(BrowserTabStateSchema),
  engine: z.string().optional(),
  headless: z.boolean().optional(),
});
export type BrowserControlState = z.infer<typeof BrowserControlStateSchema>;

export const BrowserRecorderStopResultSchema = z.object({
  tabId: z.string(),
  actions: z.array(BrowserRecordedActionSchema),
  playwrightScript: z.string(),
});
export type BrowserRecorderStopResult = z.infer<typeof BrowserRecorderStopResultSchema>;

export const BrowserFrameResultSchema = z.object({
  dataUrl: z.string(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  url: z.string(),
  title: z.string(),
  state: BrowserControlStateSchema,
});
export type BrowserFrameResult = z.infer<typeof BrowserFrameResultSchema>;

export const BrowserViewerInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("mouse"),
    tabId: z.string().optional(),
    action: z.enum(["click", "dblclick", "move", "down", "up", "wheel"]),
    x: z.number().finite(),
    y: z.number().finite(),
    normalized: z.boolean().optional(),
    button: z.enum(["left", "right", "middle"]).optional(),
    clickCount: z.number().int().min(1).max(3).optional(),
    deltaX: z.number().finite().optional(),
    deltaY: z.number().finite().optional(),
  }),
  z.object({
    type: z.literal("key"),
    tabId: z.string().optional(),
    action: z.enum(["press", "type", "down", "up"]),
    key: z.string().min(1).max(64).optional(),
    text: z.string().max(10_000).optional(),
    modifiers: z.array(z.enum(["Alt", "Control", "Meta", "Shift"])).optional(),
  }),
]);
export type BrowserViewerInput = z.infer<typeof BrowserViewerInputSchema>;

// ---- 12. Phase 4: Voice STT/TTS, Hosted Sites HTTP Server, Updates, Bundle Transfer & Mac Automation ----

export const VoiceTranscribeInputSchema = z.object({
  audioBase64: z.string().min(1),
  mimeType: z.string().default("audio/webm"),
  language: z.string().default("auto"),
  model: z.string().optional(),
  prompt: z.string().max(1_000).optional(),
  purpose: z.enum(["command", "wake"]).optional(),
});
export type VoiceTranscribeInput = z.infer<typeof VoiceTranscribeInputSchema>;

export const VoiceTranscribeResultSchema = z.object({
  ok: z.boolean(),
  transcript: z.string(),
  engine: z.string(),
  model: z.string().optional(),
  detectedLanguage: z.enum(["id", "en"]).optional(),
  usedFallback: z.boolean().optional(),
  fallbackReason: z.string().nullable().optional(),
  error: z.string().nullable().default(null),
});
export type VoiceTranscribeResult = z.infer<typeof VoiceTranscribeResultSchema>;

export const VoiceSpeakResultSchema = z.object({
  ok: z.boolean(),
  engine: z.string().default("macos-say"),
  requestedEngine: z.string().optional(),
  detectedLanguage: z.enum(["id", "en"]).optional(),
  voice: z.string().optional(),
  usedFallback: z.boolean().optional(),
  fallbackReason: z.string().nullable().optional(),
  error: z.string().nullable().default(null),
});
export type VoiceSpeakResult = z.infer<typeof VoiceSpeakResultSchema>;

export const VoiceSynthesizeResultSchema = z.object({
  ok: z.boolean(),
  engine: z.string().default("macos-say"),
  requestedEngine: z.string().optional(),
  audioBase64: z.string().nullable().default(null),
  mimeType: z.string().nullable().default(null),
  spokenText: z.string().default(""),
  detectedLanguage: z.enum(["id", "en"]).optional(),
  voice: z.string().optional(),
  usedFallback: z.boolean().optional(),
  fallbackReason: z.string().nullable().optional(),
  error: z.string().nullable().default(null),
});
export type VoiceSynthesizeResult = z.infer<typeof VoiceSynthesizeResultSchema>;

export const VoiceStatusSchema = z.object({
  speakerMuted: z.boolean(),
  speakerVolume: z.number().int().min(0).max(100).nullable(),
  micPermission: z.enum(["granted", "denied", "restricted", "not-determined", "unknown"]).default("unknown"),
  whisperServerReady: z.boolean(),
  whisperServerModel: z.string().nullable(),
  whisperCliAvailable: z.boolean(),
  activeSpeech: z.boolean(),
  standbyActive: z.boolean().default(false),
  standbyError: z.string().nullable().default(null),
});
export type VoiceStatus = z.infer<typeof VoiceStatusSchema>;

export const HostedSiteSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  localPort: z.number().int().min(1024).max(65535),
  directoryPath: z.string().min(1),
  agentId: z.string().nullable().default(null),
  status: z.enum(["running", "stopped"]).default("running"),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type HostedSite = z.infer<typeof HostedSiteSchema>;

export const CreateHostedSiteInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  localPort: z.number().int().min(1024).max(65535),
  directoryPath: z.string().trim().min(1),
  agentId: z.string().nullable().optional(),
  autoStart: z.boolean().optional(),
});
export type CreateHostedSiteInput = z.infer<typeof CreateHostedSiteInputSchema>;

export const UpdateCheckResultSchema = z.object({
  status: z.enum(["up-to-date", "update-available", "unavailable"]),
  track: z.enum(["Stable", "Preview"]),
  currentVersion: z.string(),
  latestVersion: z.string().nullable(),
  releaseUrl: z.string().nullable(),
  releaseNotes: z.string().nullable(),
  publishedAt: z.string().nullable(),
  checkedAt: z.string(),
  error: z.string().nullable().default(null),
});
export type UpdateCheckResult = z.infer<typeof UpdateCheckResultSchema>;

export const InstallMarketplaceSkillInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-z0-9-]+$/i, "Skill slug must use letters, numbers, or hyphens"),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(400),
  instructions: z.string().trim().min(1).max(20_000),
  agentId: z.string().nullable().optional(),
});
export type InstallMarketplaceSkillInput = z.infer<typeof InstallMarketplaceSkillInputSchema>;

export const BundleSkillFileSchema = z.object({
  slug: z.string().min(1),
  scope: z.enum(["shared", "agent"]),
  agentName: z.string().nullable().default(null),
  content: z.string().min(1),
});
export type BundleSkillFile = z.infer<typeof BundleSkillFileSchema>;

export const BundleComponentSelectionSchema = z.object({
  personalSettings: z.boolean().default(true),
  serverSettings: z.boolean().default(true),
  agents: z.boolean().default(true),
  mcpServers: z.boolean().default(true),
  promptTemplates: z.boolean().default(true),
  routines: z.boolean().default(true),
  workflows: z.boolean().default(true),
  skills: z.boolean().default(true),
});
export type BundleComponentSelection = z.infer<typeof BundleComponentSelectionSchema>;

export const BundleConflictTypeSchema = z.enum([
  "missing_routine_target",
  "missing_skill_target",
  "existing_agent_name",
  "existing_mcp_name",
  "existing_prompt_command",
  "existing_routine_name",
  "existing_workflow_name",
  "existing_skill_overwrite",
]);
export type BundleConflictType = z.infer<typeof BundleConflictTypeSchema>;

export const BundleConflictResolutionActionSchema = z.enum([
  "skip",
  "map_agent",
  "promote_shared",
  "overwrite",
]);
export type BundleConflictResolutionAction = z.infer<typeof BundleConflictResolutionActionSchema>;

export const BundleConflictResolutionSchema = z.object({
  conflictId: z.string().min(1),
  action: BundleConflictResolutionActionSchema,
  targetAgentId: z.string().min(1).optional(),
  targetAgentName: z.string().min(1).optional(),
});
export type BundleConflictResolution = z.infer<typeof BundleConflictResolutionSchema>;

export const BundleImportConflictSchema = z.object({
  conflictId: z.string(),
  type: BundleConflictTypeSchema,
  component: z.enum(["agent", "mcpServer", "promptTemplate", "routine", "workflow", "skill"]),
  itemKey: z.string(),
  title: z.string(),
  sourceAgentName: z.string().nullable().optional(),
  reason: z.string(),
  severity: z.enum(["blocking", "warning", "info"]),
  defaultAction: BundleConflictResolutionActionSchema,
  allowedActions: z.array(BundleConflictResolutionActionSchema),
});
export type BundleImportConflict = z.infer<typeof BundleImportConflictSchema>;

export const BundlePreviewItemSchema = z.object({
  component: z.enum(["agent", "mcpServer", "promptTemplate", "routine", "workflow", "skill"]),
  key: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  action: z.enum(["create", "skip", "conflict", "overwrite"]),
  stagedInactive: z.boolean().default(false),
  targetAgentName: z.string().nullable().optional(),
  conflictId: z.string().nullable().optional(),
});
export type BundlePreviewItem = z.infer<typeof BundlePreviewItemSchema>;

export const BundleImportOptionsSchema = z.object({
  include: BundleComponentSelectionSchema.partial().optional(),
  selectedAgents: z.array(z.string()).optional(),
  selectedMcpServers: z.array(z.string()).optional(),
  selectedPromptCommands: z.array(z.string()).optional(),
  selectedRoutines: z.array(z.string()).optional(),
  selectedWorkflows: z.array(z.string()).optional(),
  selectedSkills: z.array(z.string()).optional(),
  stagedActivation: z.boolean().optional(),
  activateRoutines: z.boolean().optional(),
  activateMcpServers: z.boolean().optional(),
  conflictResolutions: z.array(BundleConflictResolutionSchema).optional(),
  sourceLabel: z.string().max(200).optional(),
});
export type BundleImportOptions = z.infer<typeof BundleImportOptionsSchema>;

export const InstanceBundleSchema = z.object({
  format: z.enum(["sapbot-bundle-v1", "qibot-bundle-v1"]).default("sapbot-bundle-v1"),
  version: z.number().int().default(1),
  appVersion: z.string(),
  exportedAt: z.string(),
  personalSettings: PersonalSettingsPatchSchema,
  serverSettings: ServerSettingsPatchSchema,
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      role: z.string(),
      description: z.string().optional(),
      accent: AvatarAccentSchema,
      avatarShape: BotShapeSchema.optional(),
      chatColor: z.string().nullable().optional(),
      chatColorLight: z.string().nullable().optional(),
      providerId: AnyProviderIdSchema,
      model: z.string().nullable(),
      reasoningEffort: ReasoningEffortSchema.optional(),
      systemPrompt: z.string(),
      mandatePolicy: z.string().optional(),
      systemPromptLocked: z.boolean().optional(),
      permissionMode: PermissionModeSchema,
      executionSandbox: ExecutionSandboxSchema.optional(),
      computerUse: z.boolean(),
      allowAutomation: z.boolean().optional(),
      allowNewChat: z.boolean().optional(),
      quickAcknowledgement: z.boolean().optional(),
      busyMessageMode: BusyMessageModeSchema.optional(),
      browserProfile: z.string().nullable().optional(),
      allowedFolders: z.array(z.string()).optional(),
      excludedFolders: z.array(z.string()).optional(),
      maxTurnsPerHour: z.number().int().min(0).max(500).optional(),
      monthlyBudgetUsd: z.number().min(0).max(1_000_000).optional(),
      budgetWarnPercent: z.number().min(1).max(100).optional(),
      budgetHardStopEnabled: z.boolean().optional(),
      parentAgentName: z.string().nullable().optional(),
      goals: z.array(GoalItemSchema).optional(),
      runtimePolicy: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  mcpServers: z.array(
    z.object({
      name: z.string(),
      transport: McpTransportSchema,
      command: z.string().nullable(),
      args: z.array(z.string()),
      env: z.record(z.string(), z.string()),
      url: z.string().nullable(),
      headers: z.record(z.string(), z.string()),
      enabled: z.boolean(),
    }),
  ),
  promptTemplates: z.array(
    z.object({
      command: z.string(),
      title: z.string(),
      body: z.string(),
      description: z.string(),
    }),
  ),
  routines: z.array(
    z.object({
      agentName: z.string(),
      name: z.string(),
      intervalMinutes: z.number().int().positive().default(60),
      cronExpression: z.string().nullable().default(null),
      prompt: z.string(),
      enabled: z.boolean(),
    }),
  ),
  workflows: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      steps: z.array(WorkflowStepSchema),
      nodes: z.array(WorkflowNodeSchema).default([]),
      edges: z.array(WorkflowEdgeSchema).default([]),
      webhookSlug: z.string().nullable().default(null),
    }),
  ),
  skills: z.array(BundleSkillFileSchema),
});
export type InstanceBundle = z.infer<typeof InstanceBundleSchema>;

export const BundleImportPreviewSchema = z.object({
  bundleSummary: z.object({
    format: z.string(),
    version: z.number().int(),
    appVersion: z.string(),
    exportedAt: z.string(),
  }),
  stagedActivationDefault: z.boolean(),
  counts: z.object({
    agentsCreate: z.number().int().nonnegative(),
    agentsSkip: z.number().int().nonnegative(),
    mcpCreate: z.number().int().nonnegative(),
    mcpSkip: z.number().int().nonnegative(),
    promptsCreate: z.number().int().nonnegative(),
    promptsSkip: z.number().int().nonnegative(),
    routinesCreate: z.number().int().nonnegative(),
    routinesConflictOrSkip: z.number().int().nonnegative(),
    workflowsCreate: z.number().int().nonnegative(),
    workflowsSkip: z.number().int().nonnegative(),
    skillsCreate: z.number().int().nonnegative(),
    skillsOverwrite: z.number().int().nonnegative(),
    skillsConflictOrSkip: z.number().int().nonnegative(),
    blockingConflicts: z.number().int().nonnegative(),
  }),
  settingsDiff: z.object({
    personalKeys: z.array(z.string()),
    serverKeys: z.array(z.string()),
    ignoredProtectedServerKeys: z.array(z.string()),
  }),
  items: z.array(BundlePreviewItemSchema),
  conflicts: z.array(BundleImportConflictSchema),
  existingAgents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      role: z.string(),
    }),
  ),
});
export type BundleImportPreview = z.infer<typeof BundleImportPreviewSchema>;

export const BundleImportResultSchema = z.object({
  ok: z.boolean(),
  summary: z.string(),
  importedAgents: z.number().int().nonnegative(),
  importedMcpServers: z.number().int().nonnegative(),
  importedPromptTemplates: z.number().int().nonnegative(),
  importedRoutines: z.number().int().nonnegative(),
  importedWorkflows: z.number().int().nonnegative(),
  importedSkills: z.number().int().nonnegative(),
  batchId: z.string().optional(),
  stagedInactiveRoutines: z.number().int().nonnegative().optional(),
  stagedInactiveMcpServers: z.number().int().nonnegative().optional(),
  skippedConflicts: z.number().int().nonnegative().optional(),
  warnings: z.array(z.string()).optional(),
});
export type BundleImportResult = z.infer<typeof BundleImportResultSchema>;

export const ConfigImportBatchSummarySchema = z.object({
  id: z.string(),
  sourceLabel: z.string(),
  appliedAt: z.string(),
  status: z.enum(["applied", "rolled_back"]),
  rolledBackAt: z.string().nullable(),
  stagedInactiveRoutines: z.number().int().nonnegative(),
  stagedInactiveMcpServers: z.number().int().nonnegative(),
  counts: z.object({
    agents: z.number().int().nonnegative(),
    mcpServers: z.number().int().nonnegative(),
    promptTemplates: z.number().int().nonnegative(),
    routines: z.number().int().nonnegative(),
    workflows: z.number().int().nonnegative(),
    skills: z.number().int().nonnegative(),
    settingsUpdated: z.boolean(),
  }),
  canRollback: z.boolean(),
  externalSideEffects: z.array(z.string()),
});
export type ConfigImportBatchSummary = z.infer<typeof ConfigImportBatchSummarySchema>;

export const BundleRollbackResultSchema = z.object({
  ok: z.boolean(),
  batchId: z.string(),
  summary: z.string(),
  revertedAgents: z.number().int().nonnegative(),
  revertedMcpServers: z.number().int().nonnegative(),
  revertedPromptTemplates: z.number().int().nonnegative(),
  revertedRoutines: z.number().int().nonnegative(),
  revertedWorkflows: z.number().int().nonnegative(),
  revertedSkills: z.number().int().nonnegative(),
  revertedSettings: z.boolean(),
  blockedReason: z.string().nullable(),
  externalSideEffects: z.array(z.string()),
  preservedPostImportChanges: z.array(z.string()).optional(),
});
export type BundleRollbackResult = z.infer<typeof BundleRollbackResultSchema>;

export const MacAutomationTargetSchema = z.enum([
  "calendar",
  "contacts",
  "mail",
  "notes",
  "reminders",
  "messages",
  "safari",
]);
export type MacAutomationTarget = z.infer<typeof MacAutomationTargetSchema>;

export const MacAutomationResultSchema = z.object({
  target: MacAutomationTargetSchema,
  status: z.enum(["granted", "denied", "failed"]),
});
export type MacAutomationResult = z.infer<typeof MacAutomationResultSchema>;

export const RemoteDisplayInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  displayIndex: z.number().int().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  x: z.number().int(),
  y: z.number().int(),
  scaleFactor: z.number().positive().default(1),
  isPrimary: z.boolean().default(false),
});
export type RemoteDisplayInfo = z.infer<typeof RemoteDisplayInfoSchema>;

export const RemoteDesktopTargetSchema = z.enum(["auto", "host", "mac-node"]);
export type RemoteDesktopTarget = z.infer<typeof RemoteDesktopTargetSchema>;

export const RemoteDesktopResolvedTargetSchema = z.enum(["host", "mac-node"]);
export type RemoteDesktopResolvedTarget = z.infer<typeof RemoteDesktopResolvedTargetSchema>;

export const RemoteDesktopTargetDescriptorSchema = z.object({
  id: RemoteDesktopResolvedTargetSchema,
  label: z.string(),
  platform: z.string(),
  enabled: z.boolean(),
  available: z.boolean(),
});
export type RemoteDesktopTargetDescriptor = z.infer<typeof RemoteDesktopTargetDescriptorSchema>;

export const RemoteDesktopSessionSchema = z.object({
  id: z.string(),
  clientName: z.string(),
  displayId: z.string(),
  fps: z.number().int().min(1).max(30).default(4),
  maxWidth: z.number().int().min(320).max(3840).default(1280),
  status: z.enum(["active", "closed"]),
  target: RemoteDesktopResolvedTargetSchema.optional(),
  createdAt: z.string(),
  lastActivityAt: z.string(),
});
export type RemoteDesktopSession = z.infer<typeof RemoteDesktopSessionSchema>;

export const RemoteDesktopStatusSchema = z.object({
  enabled: z.boolean(),
  requireApproval: z.boolean(),
  platform: z.string(),
  displays: z.array(RemoteDisplayInfoSchema),
  sessions: z.array(RemoteDesktopSessionSchema),
  activeTarget: RemoteDesktopResolvedTargetSchema.optional(),
  availableTargets: z.array(RemoteDesktopTargetDescriptorSchema).optional(),
});
export type RemoteDesktopStatus = z.infer<typeof RemoteDesktopStatusSchema>;

export const RemoteDesktopFrameSchema = z.object({
  displayId: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  timestamp: z.string(),
  imageBase64: z.string(),
  byteLength: z.number().int().nonnegative(),
});
export type RemoteDesktopFrame = z.infer<typeof RemoteDesktopFrameSchema>;

export const RemoteDesktopInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("mouse"),
    sessionId: z.string().optional(),
    target: RemoteDesktopTargetSchema.optional(),
    displayId: z.string().optional(),
    action: z.enum([
      "move",
      "click",
      "double_click",
      "right_click",
      "mouse_down",
      "mouse_drag",
      "mouse_up",
      "scroll",
    ]),
    nx: z.number().min(0).max(1),
    ny: z.number().min(0).max(1),
    deltaY: z.number().int().min(-2000).max(2000).optional(),
    scrollX: z.number().int().min(-2000).max(2000).optional(),
    scrollY: z.number().int().min(-2000).max(2000).optional(),
  }),
  z.object({
    type: z.literal("keyboard"),
    sessionId: z.string().optional(),
    target: RemoteDesktopTargetSchema.optional(),
    action: z.enum(["type", "paste", "press_keys"]),
    text: z.string().max(10_000).optional(),
    keys: z.array(z.string().min(1).max(32)).max(8).optional(),
  }),
  z.object({
    type: z.literal("clipboard"),
    sessionId: z.string().optional(),
    target: RemoteDesktopTargetSchema.optional(),
    action: z.enum(["get", "set"]),
    text: z.string().max(100_000).optional(),
  }),
  z.object({
    type: z.literal("app"),
    sessionId: z.string().optional(),
    target: RemoteDesktopTargetSchema.optional(),
    action: z.enum(["list", "open", "activate", "active_window"]),
    appName: z.string().trim().min(1).max(160).optional(),
  }),
]);
export type RemoteDesktopInput = z.infer<typeof RemoteDesktopInputSchema>;

export const RemoteDesktopInputResultSchema = z.object({
  ok: z.boolean(),
  type: z.enum(["mouse", "keyboard", "clipboard", "app"]),
  summary: z.string(),
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  data: z.string().nullable().default(null),
});
export type RemoteDesktopInputResult = z.infer<typeof RemoteDesktopInputResultSchema>;

export const MacNodeModeSchema = z.enum(["off", "scoped", "full-access"]);
export type MacNodeMode = z.infer<typeof MacNodeModeSchema>;

export const MacNodeExternalPolicySchema = z.enum(["block", "ask"]);
export type MacNodeExternalPolicy = z.infer<typeof MacNodeExternalPolicySchema>;

export const MacNodeConfigSchema = z.object({
  enabled: z.boolean().default(false),
  mode: MacNodeModeSchema.default("scoped"),
  scopedFolders: z.array(z.string()).default([]),
  excludedFolders: z.array(z.string()).default([]),
  externalPolicy: MacNodeExternalPolicySchema.default("block"),
  allowComputerUse: z.boolean().default(true),
  allowAppleAutomation: z.boolean().default(true),
  allowRemoteDesktopRelay: z.boolean().default(true),
});
export type MacNodeConfig = z.infer<typeof MacNodeConfigSchema>;
export const DEFAULT_MAC_NODE_CONFIG: MacNodeConfig = MacNodeConfigSchema.parse({});
export const MacNodeConfigPatchSchema = stripDefaultsToPatch(MacNodeConfigSchema);
export type MacNodeConfigPatch = z.infer<typeof MacNodeConfigPatchSchema>;

export const MacNodeAuditEntrySchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  action: z.string(),
  summary: z.string(),
  origin: z.enum(["owner", "bridge", "webhook", "routine", "workflow", "remote-desktop"]).default("owner"),
  status: z.enum(["completed", "blocked", "error"]),
  error: z.string().nullable().default(null),
});
export type MacNodeAuditEntry = z.infer<typeof MacNodeAuditEntrySchema>;

export const MacNodeStatusSchema = z.object({
  connected: z.boolean(),
  mode: MacNodeModeSchema,
  hostName: z.string().nullable(),
  platform: z.string().nullable(),
  arch: z.string().nullable(),
  connectedAt: z.string().nullable(),
  lastHeartbeatAt: z.string().nullable(),
  scopedFolders: z.array(z.string()),
  excludedFolders: z.array(z.string()).default([]),
  externalPolicy: MacNodeExternalPolicySchema,
  allowComputerUse: z.boolean(),
  allowAppleAutomation: z.boolean(),
  allowRemoteDesktopRelay: z.boolean(),
  recentAudit: z.array(MacNodeAuditEntrySchema).default([]),
});
export type MacNodeStatus = z.infer<typeof MacNodeStatusSchema>;

export const MessageSearchHitSchema = z.object({
  messageId: z.string(),
  threadId: z.string(),
  threadTitle: z.string(),
  role: MessageRoleSchema,
  createdAt: z.string(),
  snippet: z.string(),
  score: z.number(),
});
export type MessageSearchHit = z.infer<typeof MessageSearchHitSchema>;

export const MemorySearchHitSchema = MemoryItemSchema.extend({
  score: z.number(),
  searchMode: z.enum(["hybrid", "bm25", "vector"]).optional(),
  bm25Score: z.number().optional(),
  vectorScore: z.number().optional(),
});
export type MemorySearchHit = z.infer<typeof MemorySearchHitSchema>;

export const OutboundDeliverySummarySchema = z.object({
  id: z.string(),
  targetType: z.enum(["channel", "bridge", "webhook"]),
  targetId: z.string(),
  status: z.enum(["pending", "delivered", "failed", "uncertain"]),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
  lastError: z.string().nullable(),
  nextRetryAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OutboundDeliverySummary = z.infer<typeof OutboundDeliverySummarySchema>;

export function stripMarkdownForSpeechText(text: string): string {
  return (text ?? "")
    .replace(/<spoken>([\s\S]*?)<\/spoken>/gi, "$1")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[#*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
}

export function extractSpokenForSpeech(rawContent: string): string {
  const raw = rawContent ?? "";
  const matches = Array.from(raw.matchAll(/<spoken>([\s\S]*?)<\/spoken>/gi));
  if (matches.length > 0) {
    let rawSpoken = "";
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const candidate = (matches[i]?.[1] ?? "").trim();
      if (candidate) {
        rawSpoken = candidate;
        break;
      }
    }
    const displayMarkdown = raw
      .replace(/<spoken>[\s\S]*?<\/spoken>/gi, "")
      .replace(/<spoken>[\s\S]*$/i, "")
      .trim();
    return stripMarkdownForSpeechText(rawSpoken || displayMarkdown);
  }

  const displayMarkdown = raw.replace(/<\/?spoken>/gi, "").trim();
  const cleanAll = stripMarkdownForSpeechText(displayMarkdown);
  if (cleanAll.length <= 320) {
    return cleanAll;
  }

  const sentences = cleanAll
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  let summary = "";
  for (const sentence of sentences.slice(0, 3)) {
    if (`${summary} ${sentence}`.trim().length > 360 && summary.length > 0) {
      break;
    }
    summary = (summary ? `${summary} ${sentence}` : sentence).trim();
  }
  return summary || cleanAll.slice(0, 320);
}

export function formatVoiceShortcutLabel(
  shortcut?: string | null,
  language: "id" | "en" = "id",
  platform = "darwin",
): string {
  const raw = (shortcut ?? "").trim() || "Alt+Space";
  const isMac = platform === "darwin";
  const spaceWord = language === "id" ? "Spasi" : "Space";
  const parts = raw
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return isMac ? `⌥${spaceWord}` : `Alt+${spaceWord}`;
  }

  const mapped = parts.map((part) => {
    const lower = part.toLowerCase();
    if (lower === "commandorcontrol" || lower === "cmdorctrl" || lower === "command" || lower === "cmd") {
      return isMac ? "⌘" : "Ctrl+";
    }
    if (lower === "alt" || lower === "option") {
      return isMac ? "⌥" : "Alt+";
    }
    if (lower === "shift") {
      return isMac ? "⇧" : "Shift+";
    }
    if (lower === "control" || lower === "ctrl") {
      return isMac ? "⌃" : "Ctrl+";
    }
    if (lower === "space") {
      return spaceWord;
    }
    return part;
  });

  if (isMac) {
    return mapped.join("");
  }
  return mapped.join("").replace(/\+$/, "");
}

// Screen Context, Vision OCR & Interactive Picker
export const ScreenWindowInfoSchema = z.object({
  id: z.string().min(1),
  windowId: z.number().int().nonnegative().default(0),
  name: z.string().default("Window"),
  ownerName: z.string().default(""),
  bundleId: z.string().optional(),
  thumbnailDataUrl: z.string().optional(),
  appIconDataUrl: z.string().optional(),
  bounds: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    })
    .optional(),
});
export type ScreenWindowInfo = z.infer<typeof ScreenWindowInfoSchema>;

export const OcrTextBlockSchema = z.object({
  text: z.string(),
  confidence: z.number().min(0).max(1).default(1),
  box: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    })
    .optional(),
});
export type OcrTextBlock = z.infer<typeof OcrTextBlockSchema>;

export const ScreenContextElementInfoSchema = z.object({
  appName: z.string().optional(),
  role: z.string().optional(),
  title: z.string().optional(),
  label: z.string().optional(),
  value: z.string().optional(),
  description: z.string().optional(),
  bounds: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    })
    .optional(),
});
export type ScreenContextElementInfo = z.infer<typeof ScreenContextElementInfoSchema>;

export const ScreenContextCaptureResultSchema = z.object({
  ok: z.boolean(),
  cancelled: z.boolean().optional(),
  sourceKind: z.enum(["window", "region", "element"]),
  windowTitle: z.string().optional(),
  appName: z.string().optional(),
  imagePath: z.string().optional(),
  imageDataUrl: z.string().optional(),
  ocrText: z.string().default(""),
  ocrBlocks: z.array(OcrTextBlockSchema).default([]),
  elementInfo: ScreenContextElementInfoSchema.optional(),
  engine: z.enum(["apple-vision", "accessibility-tree", "electron-capture"]).default("electron-capture"),
  error: z.string().optional(),
});
export type ScreenContextCaptureResult = z.infer<typeof ScreenContextCaptureResultSchema>;

// Meeting Notes Recorder
export const MeetingNoteRecordSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  threadId: z.string().nullable().default(null),
  title: z.string().min(1).max(200),
  durationSeconds: z.number().nonnegative().default(0),
  transcript: z.string().default(""),
  summary: z.string().default(""),
  actionItems: z.array(z.string()).default([]),
  markdownPath: z.string().nullable().default(null),
  memoryId: z.string().nullable().default(null),
  audioSources: z.array(z.enum(["microphone", "system"])).default(["microphone"]),
  createdAt: z.string(),
});
export type MeetingNoteRecord = z.infer<typeof MeetingNoteRecordSchema>;

export const SummarizeMeetingInputSchema = z.object({
  agentId: z.string().min(1).optional(),
  threadId: z.string().min(1).optional(),
  title: z.string().max(200).optional(),
  durationSeconds: z.number().nonnegative().max(43_200).optional(),
  audioBase64: z.string().optional(),
  mimeType: z.string().max(120).optional(),
  transcript: z.string().max(200_000).optional(),
  audioSources: z.array(z.enum(["microphone", "system"])).optional(),
  postToThread: z.boolean().default(true),
  saveToMemory: z.boolean().default(true),
});
export type SummarizeMeetingInput = z.infer<typeof SummarizeMeetingInputSchema>;

// Agent Governance Proposal Drafts (Fail-Closed Mandate & System Prompt Lock Workflow)
export const AgentGovernanceDraftStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "expired",
  "invalidated",
]);
export type AgentGovernanceDraftStatus = z.infer<typeof AgentGovernanceDraftStatusSchema>;

export const AgentGovernanceDraftSourceSchema = z.enum(["create_agent", "propose_agent_governance"]);
export type AgentGovernanceDraftSource = z.infer<typeof AgentGovernanceDraftSourceSchema>;

export const AgentGovernanceDraftSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string().min(1),
  proposedByAgentId: z.string().nullable().default(null),
  proposedByAgentName: z.string().min(1),
  sourceTool: AgentGovernanceDraftSourceSchema.default("create_agent"),
  proposedMandatePolicy: z.string().max(8_000).default(""),
  proposedSystemPromptLocked: z.boolean().default(false),
  proposedSystemPrompt: z.string().max(16_000).default(""),
  profileFingerprint: z.string().min(1),
  status: AgentGovernanceDraftStatusSchema.default("pending"),
  statusReason: z.string().nullable().default(null),
  createdAt: z.string().min(1),
  expiresAt: z.string().min(1),
  resolvedAt: z.string().nullable().default(null),
  resolvedBy: z.string().nullable().default(null),
});
export type AgentGovernanceDraft = z.infer<typeof AgentGovernanceDraftSchema>;

export const ResolveGovernanceDraftInputSchema = z.object({
  draftId: z.string().min(1),
  decision: z.enum(["approve", "reject"]),
  adminPin: z.string().trim().min(4).max(32),
  reason: z.string().trim().max(500).optional(),
});
export type ResolveGovernanceDraftInput = z.infer<typeof ResolveGovernanceDraftInputSchema>;

// ---- Wave 3B: Skill Studio & Revision Ledger ----

export const SkillSecurityFindingSummarySchema = z.object({
  id: z.string(),
  severity: z.enum(["low", "medium", "high"]),
  message: z.string(),
});
export type SkillSecurityFindingSummary = z.infer<typeof SkillSecurityFindingSummarySchema>;

export const SkillRevisionEntrySchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  action: z.enum(["install", "refine", "stale", "archive", "restore", "rollback"]),
  slug: z.string(),
  targetPath: z.string(),
  beforeSha256: z.string().nullable(),
  afterSha256: z.string().nullable(),
  note: z.string().optional(),
  beforePreview: z.string().nullable().optional(),
  afterPreview: z.string().nullable().optional(),
});
export type SkillRevisionEntry = z.infer<typeof SkillRevisionEntrySchema>;

export const SkillOriginSchema = z.enum(["auto-learned", "manual", "installed"]);
export type SkillOrigin = z.infer<typeof SkillOriginSchema>;

export const SkillMaturitySchema = z.enum(["draft", "verified", "quarantined"]);
export type SkillMaturity = z.infer<typeof SkillMaturitySchema>;

export const SkillBundledFileSchema = z.object({
  relativePath: z.string(),
  sizeBytes: z.number().int().nonnegative(),
});
export type SkillBundledFile = z.infer<typeof SkillBundledFileSchema>;

export const SkillSourcePreviewItemSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  sourceUrl: z.string(),
  markdown: z.string(),
  bundledFiles: z.array(z.string()).default([]),
  securityPassed: z.boolean(),
  securityFindings: z.array(SkillSecurityFindingSummarySchema).default([]),
});
export type SkillSourcePreviewItem = z.infer<typeof SkillSourcePreviewItemSchema>;

export const SkillStudioDetailSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  path: z.string(),
  scope: z.enum(["shared", "agent"]),
  content: z.string(),
  pinned: z.boolean().default(false),
  origin: SkillOriginSchema.default("manual"),
  maturity: SkillMaturitySchema.default("verified"),
  useCount: z.number().int().nonnegative().default(0),
  successCount: z.number().int().nonnegative().default(0),
  failCount: z.number().int().nonnegative().default(0),
  avgTokensPerTurn: z.number().nonnegative().default(0),
  effectivenessRate: z.number().min(0).max(100).nullable().default(null),
  lastUsedAt: z.string().nullable().default(null),
  archived: z.boolean().default(false),
  readOnly: z.boolean().optional(),
  bundledFiles: z.array(SkillBundledFileSchema).default([]),
  securityPassed: z.boolean().default(true),
  securityFindings: z.array(SkillSecurityFindingSummarySchema).default([]),
  revisions: z.array(SkillRevisionEntrySchema).default([]),
});
export type SkillStudioDetail = z.infer<typeof SkillStudioDetailSchema>;

export const SaveSkillStudioInputSchema = z.object({
  skillPath: z.string().trim().min(1).optional(),
  agentId: z.string().trim().min(1).optional(),
  slug: z.string().trim().min(1).max(80).optional(),
  content: z.string().min(1).max(60_000),
  note: z.string().trim().max(240).optional(),
});
export type SaveSkillStudioInput = z.infer<typeof SaveSkillStudioInputSchema>;

export const RollbackSkillRevisionInputSchema = z.object({
  skillPath: z.string().trim().min(1),
  entryId: z.string().trim().min(1).optional(),
});
export type RollbackSkillRevisionInput = z.infer<typeof RollbackSkillRevisionInputSchema>;

export const TestSkillStudioInputSchema = z.object({
  skillPath: z.string().trim().min(1),
  agentId: z.string().trim().min(1),
  testPrompt: z.string().trim().min(1).max(4000),
});
export type TestSkillStudioInput = z.infer<typeof TestSkillStudioInputSchema>;

export const TestSkillStudioResultSchema = z.object({
  ok: z.boolean(),
  output: z.string(),
  durationMs: z.number().int().nonnegative(),
  error: z.string().nullable().default(null),
  securityFindings: z.array(SkillSecurityFindingSummarySchema).default([]),
});
export type TestSkillStudioResult = z.infer<typeof TestSkillStudioResultSchema>;

// ---- Wave 17C: Record-to-Skill (Deterministic Browser Skills + Auto-Repair) ----

export const RecordedSkillParameterSchema = z.object({
  key: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  defaultValue: z.string().max(4096).default(""),
  sensitive: z.boolean().default(false),
});
export type RecordedSkillParameter = z.infer<typeof RecordedSkillParameterSchema>;

export const RecordedBrowserPlaybookStepSchema = z.object({
  stepIndex: z.number().int().nonnegative(),
  kind: z.enum(["navigate", "click", "type", "keypress", "submit", "wait"]),
  selector: z.string().nullable().default(null),
  fallbackSelectors: z.array(z.string()).max(6).default([]),
  label: z.string().nullable().default(null),
  url: z.string().nullable().default(null),
  value: z.string().nullable().default(null),
  paramKey: z.string().nullable().default(null),
  waitMs: z.number().int().min(0).max(30_000).optional(),
});
export type RecordedBrowserPlaybookStep = z.infer<typeof RecordedBrowserPlaybookStepSchema>;

export const RecordedBrowserPlaybookSchema = z.object({
  version: z.literal(1).default(1),
  startUrl: z.string().max(2048).nullable().default(null),
  profileId: z.string().trim().max(80).optional(),
  parameters: z.array(RecordedSkillParameterSchema).default([]),
  steps: z.array(RecordedBrowserPlaybookStepSchema).max(200),
});
export type RecordedBrowserPlaybook = z.infer<typeof RecordedBrowserPlaybookSchema>;

export const SaveRecordedBrowserSkillInputSchema = z.object({
  slug: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  agentId: z.string().trim().min(1).optional(),
  startUrl: z.string().trim().max(2048).optional(),
  profileId: z.string().trim().max(80).optional(),
  actions: z.array(BrowserRecordedActionSchema).min(1).max(200),
  parameters: z.array(RecordedSkillParameterSchema).max(50).optional(),
  note: z.string().trim().max(240).optional(),
});
export type SaveRecordedBrowserSkillInput = z.infer<typeof SaveRecordedBrowserSkillInputSchema>;

export const SaveRecordedBrowserSkillResultSchema = z.object({
  detail: SkillStudioDetailSchema,
  playbook: RecordedBrowserPlaybookSchema,
  playwrightScriptPath: z.string(),
  playbookJsonPath: z.string(),
});
export type SaveRecordedBrowserSkillResult = z.infer<typeof SaveRecordedBrowserSkillResultSchema>;

export const RecordedSkillStepLogSchema = z.object({
  stepIndex: z.number().int().nonnegative(),
  kind: z.enum(["navigate", "click", "type", "keypress", "submit", "wait"]),
  status: z.enum(["ok", "repaired", "failed", "skipped"]),
  selectorUsed: z.string().nullable().default(null),
  durationMs: z.number().int().nonnegative(),
  error: z.string().nullable().default(null),
});
export type RecordedSkillStepLog = z.infer<typeof RecordedSkillStepLogSchema>;

export const RecordedSkillRepairPatchSchema = z.object({
  stepIndex: z.number().int().nonnegative(),
  oldSelector: z.string(),
  newSelector: z.string(),
  matchedLabel: z.string().nullable().default(null),
  strategy: z.enum(["fallback_selector", "dom_heuristic", "llm_repair"]),
  confidence: z.number().min(0).max(1),
});
export type RecordedSkillRepairPatch = z.infer<typeof RecordedSkillRepairPatchSchema>;

export const RunRecordedBrowserSkillInputSchema = z.object({
  skillPath: z.string().trim().min(1),
  agentId: z.string().trim().min(1).optional(),
  tabId: z.string().trim().min(1).optional(),
  profileId: z.string().trim().max(80).optional(),
  variables: z.record(z.string(), z.string()).default({}),
  resumeFromStep: z.number().int().nonnegative().default(0),
  autoRepair: z.boolean().default(true),
  autoApplyRepair: z.boolean().default(false),
});
export type RunRecordedBrowserSkillInput = z.infer<typeof RunRecordedBrowserSkillInputSchema>;

export const RunRecordedBrowserSkillResultSchema = z.object({
  ok: z.boolean(),
  skillPath: z.string(),
  slug: z.string(),
  completedSteps: z.number().int().nonnegative(),
  totalSteps: z.number().int().nonnegative(),
  failedAtStep: z.number().int().nonnegative().nullable().default(null),
  resumeFromStep: z.number().int().nonnegative().default(0),
  durationMs: z.number().int().nonnegative(),
  llmTokensUsed: z.number().int().nonnegative().default(0),
  stepLogs: z.array(RecordedSkillStepLogSchema).default([]),
  repairedPatches: z.array(RecordedSkillRepairPatchSchema).default([]),
  suggestedPatchedSkillContent: z.string().nullable().default(null),
  patchApplied: z.boolean().default(false),
  error: z.string().nullable().default(null),
});
export type RunRecordedBrowserSkillResult = z.infer<typeof RunRecordedBrowserSkillResultSchema>;

export const ApplyRecordedSkillRepairInputSchema = z.object({
  skillPath: z.string().trim().min(1),
  patches: z.array(RecordedSkillRepairPatchSchema).min(1).max(100),
  note: z.string().trim().max(240).optional(),
});
export type ApplyRecordedSkillRepairInput = z.infer<typeof ApplyRecordedSkillRepairInputSchema>;

// ---- Wave 18C: Notification Center Inbox, DND, Escalation & Mobile Push ----

export const NotificationCategorySchema = z.enum([
  "approval",
  "watchdog",
  "task_done",
  "budget",
  "bridge",
  "system",
]);
export type NotificationCategory = z.infer<typeof NotificationCategorySchema>;

export const NotificationSeveritySchema = z.enum(["info", "warning", "critical"]);
export type NotificationSeverity = z.infer<typeof NotificationSeveritySchema>;

export const NotificationInboxItemSchema = z.object({
  id: z.string(),
  category: NotificationCategorySchema,
  severity: NotificationSeveritySchema,
  title: z.string(),
  body: z.string(),
  agentId: z.string().nullable().default(null),
  threadId: z.string().nullable().default(null),
  channelId: z.string().nullable().default(null),
  interactionId: z.string().nullable().default(null),
  readAt: z.string().nullable().default(null),
  escalatedAt: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type NotificationInboxItem = z.infer<typeof NotificationInboxItemSchema>;

export const NotificationPreferencesSchema = z.object({
  dndEnabled: z.boolean().default(false),
  dndStartHour: z.number().int().min(0).max(23).default(22),
  dndEndHour: z.number().int().min(0).max(23).default(7),
  /** Optional IANA timezone override (e.g. "America/New_York"). Empty = follow Server Settings timezone. */
  dndTimezone: z.string().trim().max(80).default(""),
  pushEnabled: z.boolean().default(true),
  escalateApprovalMinutes: z.number().int().min(0).max(1440).default(5),
  escalateBridgeId: z.string().nullable().default(null),
});
export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const UpdateNotificationPreferencesInputSchema = stripDefaultsToPatch(NotificationPreferencesSchema);
export type UpdateNotificationPreferencesInput = z.infer<typeof UpdateNotificationPreferencesInputSchema>;

export const PushDevicePlatformSchema = z.enum(["ios", "android", "web"]);
export type PushDevicePlatform = z.infer<typeof PushDevicePlatformSchema>;

export const PushDeviceTokenSchema = z.object({
  id: z.string(),
  expoPushToken: z.string(),
  platform: PushDevicePlatformSchema,
  deviceName: z.string().default(""),
  enabled: z.boolean().default(true),
  lastSentAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PushDeviceToken = z.infer<typeof PushDeviceTokenSchema>;

export const RegisterPushTokenInputSchema = z.object({
  expoPushToken: z.string().trim().min(10).max(300),
  platform: PushDevicePlatformSchema.default("ios"),
  deviceName: z.string().trim().max(120).optional(),
});
export type RegisterPushTokenInput = z.infer<typeof RegisterPushTokenInputSchema>;

export const NotificationInboxSummarySchema = z.object({
  items: z.array(NotificationInboxItemSchema),
  unreadCount: z.number().int().nonnegative(),
  preferences: NotificationPreferencesSchema,
  registeredDevices: z.number().int().nonnegative(),
});
export type NotificationInboxSummary = z.infer<typeof NotificationInboxSummarySchema>;

// ---- Wave 19A: Swarm Mode, Full MCP Protocol, Plugin Hooks & BYOA (AG-UI) ----

export const SwarmStatusSchema = z.enum(["running", "completed", "cancelled", "failed"]);
export type SwarmStatus = z.infer<typeof SwarmStatusSchema>;

export const SwarmWorkerStatusSchema = z.enum(["queued", "running", "completed", "failed", "cancelled"]);
export type SwarmWorkerStatus = z.infer<typeof SwarmWorkerStatusSchema>;

export const SwarmWorkerSpecSchema = z.object({
  name: z.string().trim().min(1).max(64),
  agentId: z.string().trim().min(1),
  taskBrief: z.string().trim().min(1).max(4000),
  workspaceMode: z.enum(["inherit", "worktree"]).default("inherit"),
});
export type SwarmWorkerSpec = z.infer<typeof SwarmWorkerSpecSchema>;

export const LaunchSwarmInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  goal: z.string().trim().min(1).max(8000),
  coordinatorAgentId: z.string().trim().min(1),
  workers: z.array(SwarmWorkerSpecSchema).min(1).max(12),
});
export type LaunchSwarmInput = z.infer<typeof LaunchSwarmInputSchema>;

export const SwarmWorkerRecordSchema = z.object({
  id: z.string(),
  swarmId: z.string(),
  name: z.string(),
  agentId: z.string(),
  taskBrief: z.string(),
  workspaceMode: z.enum(["inherit", "worktree"]),
  worktreeBranch: z.string().nullable().default(null),
  worktreePath: z.string().nullable().default(null),
  status: SwarmWorkerStatusSchema,
  output: z.string().default(""),
  error: z.string().nullable().default(null),
  startedAt: z.string().nullable().default(null),
  completedAt: z.string().nullable().default(null),
});
export type SwarmWorkerRecord = z.infer<typeof SwarmWorkerRecordSchema>;

export const SwarmBoardMessageSchema = z.object({
  seq: z.number().int().positive(),
  swarmId: z.string(),
  author: z.string(),
  content: z.string(),
  createdAt: z.string(),
});
export type SwarmBoardMessage = z.infer<typeof SwarmBoardMessageSchema>;

export const SwarmSessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  goal: z.string(),
  coordinatorAgentId: z.string(),
  status: SwarmStatusSchema,
  summary: z.string().default(""),
  createdAt: z.string(),
  completedAt: z.string().nullable().default(null),
});
export type SwarmSession = z.infer<typeof SwarmSessionSchema>;

export const SwarmSessionDetailSchema = SwarmSessionSchema.extend({
  workers: z.array(SwarmWorkerRecordSchema),
  board: z.array(SwarmBoardMessageSchema),
});
export type SwarmSessionDetail = z.infer<typeof SwarmSessionDetailSchema>;

export const McpResourceDescriptorSchema = z.object({
  uri: z.string(),
  name: z.string(),
  description: z.string().optional(),
  mimeType: z.string().optional(),
});
export type McpResourceDescriptor = z.infer<typeof McpResourceDescriptorSchema>;

export const McpResourceReadResultSchema = z.object({
  uri: z.string(),
  mimeType: z.string().optional(),
  text: z.string().optional(),
  blobBase64: z.string().optional(),
});
export type McpResourceReadResult = z.infer<typeof McpResourceReadResultSchema>;

export const McpPromptArgumentSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  required: z.boolean().optional(),
});
export type McpPromptArgument = z.infer<typeof McpPromptArgumentSchema>;

export const McpPromptDescriptorSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  arguments: z.array(McpPromptArgumentSchema).default([]),
});
export type McpPromptDescriptor = z.infer<typeof McpPromptDescriptorSchema>;

export const McpPromptGetResultSchema = z.object({
  description: z.string().optional(),
  messages: z.array(
    z.object({
      role: z.string(),
      content: z.string(),
    }),
  ),
});
export type McpPromptGetResult = z.infer<typeof McpPromptGetResultSchema>;

export const ExternalAgentProtocolSchema = z.enum(["ag-ui", "http-json"]);
export type ExternalAgentProtocol = z.infer<typeof ExternalAgentProtocolSchema>;

export const ExternalAgentSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string().default("External Agent"),
  protocol: ExternalAgentProtocolSchema.default("ag-ui"),
  endpointUrl: z.string(),
  hasAuthToken: z.boolean().default(false),
  headers: z.record(z.string(), z.string()).default({}),
  capabilities: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
  status: z.enum(["idle", "running", "error"]).default("idle"),
  lastError: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ExternalAgent = z.infer<typeof ExternalAgentSchema>;

export const CreateExternalAgentInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  role: z.string().trim().max(160).default("External Agent"),
  protocol: ExternalAgentProtocolSchema.default("ag-ui"),
  endpointUrl: z.string().trim().url().max(2048),
  authToken: z.string().max(4096).optional(),
  headers: z.record(z.string(), z.string()).default({}),
  capabilities: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
  enabled: z.boolean().default(true),
});
export type CreateExternalAgentInput = z.infer<typeof CreateExternalAgentInputSchema>;

export const InvokeExternalAgentResultSchema = z.object({
  ok: z.boolean(),
  agentId: z.string(),
  protocol: ExternalAgentProtocolSchema,
  output: z.string(),
  eventsCount: z.number().int().nonnegative().default(0),
  durationMs: z.number().int().nonnegative(),
  error: z.string().nullable().default(null),
});
export type InvokeExternalAgentResult = z.infer<typeof InvokeExternalAgentResultSchema>;

// ---- Wave 3C: Atomic Task Leases & Multi-Agent Coordination ----

export const TaskLeaseStatusSchema = z.enum(["claimed", "completed", "failed", "released"]);
export type TaskLeaseStatus = z.infer<typeof TaskLeaseStatusSchema>;

export const TaskLeaseSchema = z.object({
  id: z.string().min(1),
  namespace: z.string().min(1),
  taskKey: z.string().min(1),
  title: z.string().default(""),
  metadata: z.record(z.string(), z.unknown()).default({}),
  holderAgentId: z.string().nullable(),
  holderAgentName: z.string().nullable().default(null),
  holderRunId: z.string().nullable(),
  status: TaskLeaseStatusSchema,
  fencingToken: z.number().int().positive(),
  ttlMs: z.number().int().positive(),
  claimedAt: z.string().nullable(),
  heartbeatAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  resultSummary: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TaskLease = z.infer<typeof TaskLeaseSchema>;

export const ClaimTaskLeaseResultSchema = z.object({
  acquired: z.boolean(),
  lease: TaskLeaseSchema,
  reason: z.string().optional(),
});
export type ClaimTaskLeaseResult = z.infer<typeof ClaimTaskLeaseResultSchema>;

// ---- Wave 5A: Auto Shadow Checkpoints & Undo Turn ----

export const CheckpointFileStatusSchema = z.enum(["added", "modified", "deleted"]);
export type CheckpointFileStatus = z.infer<typeof CheckpointFileStatusSchema>;

export const CheckpointChangedFileSchema = z.object({
  path: z.string().min(1),
  status: CheckpointFileStatusSchema,
});
export type CheckpointChangedFile = z.infer<typeof CheckpointChangedFileSchema>;

export const TurnCheckpointSchema = z.object({
  id: z.string().min(1),
  workspacePath: z.string().min(1),
  threadId: z.string().min(1),
  messageId: z.string().min(1),
  agentId: z.string().min(1),
  preTreeHash: z.string().min(1),
  postTreeHash: z.string().min(1),
  filesChanged: z.array(CheckpointChangedFileSchema).default([]),
  restoredAt: z.string().nullable().default(null),
  restoredSafetyCheckpointId: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type TurnCheckpoint = z.infer<typeof TurnCheckpointSchema>;

export const RestoreCheckpointResultSchema = z.object({
  checkpoint: TurnCheckpointSchema,
  restoredFiles: z.array(CheckpointChangedFileSchema),
  safetyCheckpointId: z.string().nullable(),
});
export type RestoreCheckpointResult = z.infer<typeof RestoreCheckpointResultSchema>;

// ---- Wave 5B: Unified Command Center, Memory Graph & WAL Side Reader ----

export const CommandCenterAgentCardSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  role: z.string(),
  accent: AvatarAccentSchema,
  avatarShape: BotShapeSchema.default("bulat"),
  status: AgentStatusSchema,
  providerId: z.string(),
  model: z.string(),
  currentActivity: z.string().nullable().default(null),
  monthlyBudgetUsd: z.number().nonnegative().default(0),
  budget: BudgetUtilizationSchema,
  queuedCount: z.number().int().nonnegative().default(0),
  activeLeasesCount: z.number().int().nonnegative().default(0),
  memoryCount: z.number().int().nonnegative().default(0),
  updatedAt: z.string(),
});
export type CommandCenterAgentCard = z.infer<typeof CommandCenterAgentCardSchema>;

export const CommandCenterOverviewSchema = z.object({
  generatedAt: z.string(),
  usedWalSideReader: z.boolean().default(false),
  estop: EstopStatusSchema,
  budget: BudgetUtilizationSchema,
  systemMetrics: SystemMetricsSchema,
  agents: z.array(CommandCenterAgentCardSchema),
  leases: z.array(TaskLeaseSchema),
  leaseSummary: z.object({
    active: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    failedOrReleased: z.number().int().nonnegative(),
  }),
  bridges: z.object({
    total: z.number().int().nonnegative(),
    enabled: z.number().int().nonnegative(),
    connected: z.number().int().nonnegative(),
  }),
  routines: z.object({
    total: z.number().int().nonnegative(),
    enabled: z.number().int().nonnegative(),
    openWaits: z.number().int().nonnegative(),
  }),
  queues: z.object({
    pending: z.number().int().nonnegative(),
    running: z.number().int().nonnegative(),
    runningWorkflowRuns: z.number().int().nonnegative(),
    recentOutbound: z.number().int().nonnegative(),
  }),
  issues: z
    .object({
      total: z.number().int().nonnegative().default(0),
      open: z.number().int().nonnegative().default(0),
      done: z.number().int().nonnegative().default(0),
      completionPercent: z.number().int().min(0).max(100).default(0),
      byStatus: z
        .object({
          backlog: z.number().int().nonnegative().default(0),
          in_progress: z.number().int().nonnegative().default(0),
          review: z.number().int().nonnegative().default(0),
          blocked: z.number().int().nonnegative().default(0),
          done: z.number().int().nonnegative().default(0),
        })
        .default({
          backlog: 0,
          in_progress: 0,
          review: 0,
          blocked: 0,
          done: 0,
        }),
    })
    .optional(),
  recentAuditLogs: z.array(AuditLogEntrySchema),
});
export type CommandCenterOverview = z.infer<typeof CommandCenterOverviewSchema>;

export const MemoryGraphNodeKindSchema = z.enum(["agent", "memory", "channel", "skill"]);
export type MemoryGraphNodeKind = z.infer<typeof MemoryGraphNodeKindSchema>;

export const MemoryGraphNodeSchema = z.object({
  id: z.string().min(1),
  kind: MemoryGraphNodeKindSchema,
  label: z.string(),
  subtitle: z.string().default(""),
  timestamp: z.string().nullable().default(null),
  validFrom: z.string().nullable().optional(),
  validUntil: z.string().nullable().optional(),
  supersedesId: z.string().nullable().optional(),
  supersededById: z.string().nullable().optional(),
  agentId: z.string().nullable().default(null),
  scope: MemoryScopeSchema.nullable().default(null),
  tags: z.array(z.string()).default([]),
  weight: z.number().nonnegative().default(1),
});
export type MemoryGraphNode = z.infer<typeof MemoryGraphNodeSchema>;

export const MemoryGraphEdgeKindSchema = z.enum([
  "owns",
  "shared_agent",
  "shared_channel",
  "origin_channel",
  "uses_skill",
  "tag_link",
  "supersedes",
]);
export type MemoryGraphEdgeKind = z.infer<typeof MemoryGraphEdgeKindSchema>;

export const MemoryGraphEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  kind: MemoryGraphEdgeKindSchema,
  label: z.string().default(""),
  timestamp: z.string().nullable().default(null),
});
export type MemoryGraphEdge = z.infer<typeof MemoryGraphEdgeSchema>;

export const MemoryGraphQuerySchema = z.object({
  agentId: z.string().min(1).optional(),
  scope: MemoryScopeSchema.optional(),
  since: z.string().optional(),
  until: z.string().optional(),
  asOf: z.string().optional(),
  includeSuperseded: z.boolean().optional(),
  limit: z.number().int().min(10).max(500).optional(),
  includeTagLinks: z.boolean().optional(),
});
export type MemoryGraphQuery = z.infer<typeof MemoryGraphQuerySchema>;

export const MemoryGraphResultSchema = z.object({
  generatedAt: z.string(),
  usedWalSideReader: z.boolean().default(false),
  nodes: z.array(MemoryGraphNodeSchema),
  edges: z.array(MemoryGraphEdgeSchema),
  stats: z.object({
    agentNodes: z.number().int().nonnegative(),
    memoryNodes: z.number().int().nonnegative(),
    supersededNodes: z.number().int().nonnegative().optional(),
    channelNodes: z.number().int().nonnegative(),
    skillNodes: z.number().int().nonnegative(),
    totalEdges: z.number().int().nonnegative(),
    earliestTimestamp: z.string().nullable(),
    latestTimestamp: z.string().nullable(),
  }),
});
export type MemoryGraphResult = z.infer<typeof MemoryGraphResultSchema>;

// ============================================================================
// Wave 16A — Projects & Issue Kanban Board (Structured Work Coordination)
// ============================================================================

export const ProjectStatusSchema = z.enum(["active", "paused", "completed", "archived"]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  description: z.string().max(4000).default(""),
  status: ProjectStatusSchema.default("active"),
  ownerAgentId: z.string().nullable().default(null),
  channelId: z.string().nullable().default(null),
  budgetUsd: z.number().min(0).max(1_000_000).default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const CreateProjectInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(4000).default(""),
  status: ProjectStatusSchema.default("active"),
  ownerAgentId: z.string().nullable().optional(),
  channelId: z.string().nullable().optional(),
  budgetUsd: z.number().min(0).max(1_000_000).default(0),
});
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>;

export const UpdateProjectInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(4000).optional(),
  status: ProjectStatusSchema.optional(),
  ownerAgentId: z.string().nullable().optional(),
  channelId: z.string().nullable().optional(),
  budgetUsd: z.number().min(0).max(1_000_000).optional(),
});
export type UpdateProjectInput = z.infer<typeof UpdateProjectInputSchema>;

export const IssueStatusSchema = z.enum(["backlog", "in_progress", "review", "blocked", "done"]);
export type IssueStatus = z.infer<typeof IssueStatusSchema>;

export const IssuePrioritySchema = z.enum(["low", "medium", "high", "urgent"]);
export type IssuePriority = z.infer<typeof IssuePrioritySchema>;

export const IssueSortOrderSchema = z.enum(["priority_desc", "open_first", "updated_desc", "created_desc"]);
export type IssueSortOrder = z.infer<typeof IssueSortOrderSchema>;

export const IssueStatusCountsSchema = z.object({
  backlog: z.number().int().nonnegative().default(0),
  in_progress: z.number().int().nonnegative().default(0),
  review: z.number().int().nonnegative().default(0),
  blocked: z.number().int().nonnegative().default(0),
  done: z.number().int().nonnegative().default(0),
});
export type IssueStatusCounts = z.infer<typeof IssueStatusCountsSchema>;

export const IssueSummaryStatsSchema = z.object({
  total: z.number().int().nonnegative().default(0),
  open: z.number().int().nonnegative().default(0),
  done: z.number().int().nonnegative().default(0),
  completionPercent: z.number().int().min(0).max(100).default(0),
  byStatus: IssueStatusCountsSchema.default({
    backlog: 0,
    in_progress: 0,
    review: 0,
    blocked: 0,
    done: 0,
  }),
});
export type IssueSummaryStats = z.infer<typeof IssueSummaryStatsSchema>;

/**
 * Computes completion percentage from full issue totals without ever rounding
 * up to 100% while at least one issue remains open.
 */
export function computeIssueCompletionPercent(doneCount: number, totalCount: number): number {
  const total = Math.max(0, Math.trunc(Number(totalCount) || 0));
  const done = Math.max(0, Math.min(total, Math.trunc(Number(doneCount) || 0)));
  if (total === 0 || done === 0) return 0;
  if (done >= total) return 100;
  return Math.min(99, Math.floor((done / total) * 100));
}

export const ProjectIssueCommentSchema = z.object({
  id: z.string().min(1),
  issueId: z.string().min(1),
  author: z.string().min(1),
  authorAgentId: z.string().nullable().default(null),
  body: z.string().min(1).max(16_000),
  createdAt: z.string(),
});
export type ProjectIssueComment = z.infer<typeof ProjectIssueCommentSchema>;

export const ProjectIssueSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable().default(null),
  parentIssueId: z.string().nullable().default(null),
  title: z.string().min(1).max(200),
  description: z.string().max(16_000).default(""),
  status: IssueStatusSchema.default("backlog"),
  priority: IssuePrioritySchema.default("medium"),
  assigneeAgentId: z.string().nullable().default(null),
  channelId: z.string().nullable().default(null),
  threadId: z.string().nullable().default(null),
  acceptanceCriteria: z.string().max(4000).default(""),
  estimatedCostUsd: z.number().min(0).default(0),
  commentsCount: z.number().int().nonnegative().default(0),
  createdBy: z.string().default("Owner"),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable().default(null),
});
export type ProjectIssue = z.infer<typeof ProjectIssueSchema>;

export const IssueListPageSchema = z.object({
  issues: z.array(ProjectIssueSchema),
  total: z.number().int().nonnegative(),
  loaded: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  hasMore: z.boolean(),
  nextOffset: z.number().int().nonnegative().nullable(),
  nextCursor: z.string().nullable(),
  stats: IssueSummaryStatsSchema,
});
export type IssueListPage = z.infer<typeof IssueListPageSchema>;

export const CreateProjectIssueInputSchema = z.object({
  projectId: z.string().nullable().optional(),
  parentIssueId: z.string().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(16_000).default(""),
  status: IssueStatusSchema.default("backlog"),
  priority: IssuePrioritySchema.default("medium"),
  assigneeAgentId: z.string().nullable().optional(),
  channelId: z.string().nullable().optional(),
  threadId: z.string().nullable().optional(),
  acceptanceCriteria: z.string().max(4000).default(""),
  estimatedCostUsd: z.number().min(0).default(0),
  createdBy: z.string().max(120).optional(),
});
export type CreateProjectIssueInput = z.infer<typeof CreateProjectIssueInputSchema>;

export const UpdateProjectIssueInputSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().nullable().optional(),
  parentIssueId: z.string().nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(16_000).optional(),
  status: IssueStatusSchema.optional(),
  priority: IssuePrioritySchema.optional(),
  assigneeAgentId: z.string().nullable().optional(),
  channelId: z.string().nullable().optional(),
  threadId: z.string().nullable().optional(),
  acceptanceCriteria: z.string().max(4000).optional(),
  estimatedCostUsd: z.number().min(0).optional(),
});
export type UpdateProjectIssueInput = z.infer<typeof UpdateProjectIssueInputSchema>;

export const AddIssueCommentInputSchema = z.object({
  issueId: z.string().min(1),
  author: z.string().trim().min(1).max(120).default("Owner"),
  authorAgentId: z.string().nullable().optional(),
  body: z.string().trim().min(1).max(16_000),
});
export type AddIssueCommentInput = z.infer<typeof AddIssueCommentInputSchema>;

// ============================================================================
// Wave 16B — Event-Driven Heartbeats & Anti-Stall Watchdog
// ============================================================================

export const HeartbeatEventTypeSchema = z.enum([
  "issue.assigned",
  "issue.status_changed",
  "file.created",
  "webhook.received",
  "workflow.completed",
  "turn.stalled",
]);
export type HeartbeatEventType = z.infer<typeof HeartbeatEventTypeSchema>;

export const EventTriggerActionTypeSchema = z.enum(["wake_agent", "run_workflow", "post_channel"]);
export type EventTriggerActionType = z.infer<typeof EventTriggerActionTypeSchema>;

export const EventTriggerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  eventType: HeartbeatEventTypeSchema,
  filterPattern: z.string().max(300).default(""),
  actionType: EventTriggerActionTypeSchema.default("wake_agent"),
  targetId: z.string().min(1),
  promptTemplate: z.string().max(8_000).default(""),
  cooldownSeconds: z.number().int().min(0).max(86_400).default(60),
  enabled: z.boolean().default(true),
  lastTriggeredAt: z.string().nullable().default(null),
  triggerCount: z.number().int().nonnegative().default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EventTrigger = z.infer<typeof EventTriggerSchema>;

export const CreateEventTriggerInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  eventType: HeartbeatEventTypeSchema,
  filterPattern: z.string().max(300).default(""),
  actionType: EventTriggerActionTypeSchema.default("wake_agent"),
  targetId: z.string().trim().min(1),
  promptTemplate: z.string().max(8_000).default(""),
  cooldownSeconds: z.number().int().min(0).max(86_400).default(60),
  enabled: z.boolean().default(true),
});
export type CreateEventTriggerInput = z.infer<typeof CreateEventTriggerInputSchema>;

export const UpdateEventTriggerInputSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  eventType: HeartbeatEventTypeSchema.optional(),
  filterPattern: z.string().max(300).optional(),
  actionType: EventTriggerActionTypeSchema.optional(),
  targetId: z.string().trim().min(1).optional(),
  promptTemplate: z.string().max(8_000).optional(),
  cooldownSeconds: z.number().int().min(0).max(86_400).optional(),
  enabled: z.boolean().optional(),
});
export type UpdateEventTriggerInput = z.infer<typeof UpdateEventTriggerInputSchema>;

export const HeartbeatEventStatusSchema = z.enum(["dispatched", "skipped_cooldown", "failed"]);
export type HeartbeatEventStatus = z.infer<typeof HeartbeatEventStatusSchema>;

export const HeartbeatEventSchema = z.object({
  id: z.string().min(1),
  triggerId: z.string().nullable().default(null),
  eventType: HeartbeatEventTypeSchema,
  sourceId: z.string(),
  summary: z.string(),
  payloadJson: z.string().default("{}"),
  targetId: z.string().nullable().default(null),
  status: HeartbeatEventStatusSchema,
  error: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type HeartbeatEvent = z.infer<typeof HeartbeatEventSchema>;

export const WatchdogAlertKindSchema = z.enum(["lease_expired", "workflow_stalled", "turn_stalled"]);
export type WatchdogAlertKind = z.infer<typeof WatchdogAlertKindSchema>;

export const WatchdogAlertSeveritySchema = z.enum(["warning", "critical"]);
export type WatchdogAlertSeverity = z.infer<typeof WatchdogAlertSeveritySchema>;

export const WatchdogAlertSchema = z.object({
  id: z.string().min(1),
  kind: WatchdogAlertKindSchema,
  severity: WatchdogAlertSeveritySchema,
  entityId: z.string(),
  agentId: z.string().nullable().default(null),
  title: z.string(),
  detail: z.string(),
  resolvedAt: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type WatchdogAlert = z.infer<typeof WatchdogAlertSchema>;

export const WatchdogSweepResultSchema = z.object({
  expiredLeases: z.number().int().nonnegative(),
  stalledWorkflowRuns: z.number().int().nonnegative(),
  stalledTurns: z.number().int().nonnegative(),
  alerts: z.array(WatchdogAlertSchema),
  sweptAt: z.string(),
});
export type WatchdogSweepResult = z.infer<typeof WatchdogSweepResultSchema>;

// ============================================================================
// Wave 17A — Persistent Artifacts / Canvas Panel, Versioning & Inline Comments
// ============================================================================

export const ArtifactKindSchema = z.enum(["markdown", "code", "html", "mermaid", "json", "plan", "diff"]);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

export const ArtifactCommentStatusSchema = z.enum(["open", "resolved"]);
export type ArtifactCommentStatus = z.infer<typeof ArtifactCommentStatusSchema>;

export const ArtifactSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  kind: ArtifactKindSchema.default("markdown"),
  language: z.string().max(60).nullable().default(null),
  content: z.string(),
  version: z.number().int().min(1).default(1),
  agentId: z.string().nullable().default(null),
  threadId: z.string().nullable().default(null),
  channelId: z.string().nullable().default(null),
  projectId: z.string().nullable().default(null),
  pinned: z.boolean().default(false),
  unresolvedCommentsCount: z.number().int().nonnegative().default(0),
  createdBy: z.string().default("Owner"),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const ArtifactVersionSchema = z.object({
  id: z.string().min(1),
  artifactId: z.string().min(1),
  version: z.number().int().min(1),
  title: z.string().min(1).max(200),
  content: z.string(),
  summary: z.string().max(500).default(""),
  editedBy: z.string().default("Owner"),
  createdAt: z.string(),
});
export type ArtifactVersion = z.infer<typeof ArtifactVersionSchema>;

export const ArtifactCommentSchema = z.object({
  id: z.string().min(1),
  artifactId: z.string().min(1),
  version: z.number().int().min(1).default(1),
  quote: z.string().max(500).default(""),
  lineStart: z.number().int().min(1).nullable().default(null),
  lineEnd: z.number().int().min(1).nullable().default(null),
  author: z.string().min(1).max(120),
  authorAgentId: z.string().nullable().default(null),
  body: z.string().min(1).max(8_000),
  status: ArtifactCommentStatusSchema.default("open"),
  resolvedBy: z.string().nullable().default(null),
  resolvedAt: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type ArtifactComment = z.infer<typeof ArtifactCommentSchema>;

export const CreateArtifactInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  kind: ArtifactKindSchema.default("markdown"),
  language: z.string().max(60).nullable().optional(),
  content: z.string().max(500_000).default(""),
  agentId: z.string().nullable().optional(),
  threadId: z.string().nullable().optional(),
  channelId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  pinned: z.boolean().optional(),
  summary: z.string().max(500).optional(),
  createdBy: z.string().max(120).optional(),
});
export type CreateArtifactInput = z.infer<typeof CreateArtifactInputSchema>;

export const UpdateArtifactInputSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(200).optional(),
  kind: ArtifactKindSchema.optional(),
  language: z.string().max(60).nullable().optional(),
  content: z.string().max(500_000).optional(),
  pinned: z.boolean().optional(),
  summary: z.string().max(500).optional(),
  editedBy: z.string().max(120).optional(),
});
export type UpdateArtifactInput = z.infer<typeof UpdateArtifactInputSchema>;

export const RestoreArtifactVersionInputSchema = z.object({
  artifactId: z.string().min(1),
  version: z.number().int().min(1),
  restoredBy: z.string().max(120).optional(),
});
export type RestoreArtifactVersionInput = z.infer<typeof RestoreArtifactVersionInputSchema>;

export const AddArtifactCommentInputSchema = z.object({
  artifactId: z.string().min(1),
  version: z.number().int().min(1).optional(),
  quote: z.string().max(500).default(""),
  lineStart: z.number().int().min(1).nullable().optional(),
  lineEnd: z.number().int().min(1).nullable().optional(),
  author: z.string().trim().min(1).max(120).default("Owner"),
  authorAgentId: z.string().nullable().optional(),
  body: z.string().trim().min(1).max(8_000),
});
export type AddArtifactCommentInput = z.infer<typeof AddArtifactCommentInputSchema>;

export const ResolveArtifactCommentInputSchema = z.object({
  commentId: z.string().min(1),
  status: ArtifactCommentStatusSchema,
  resolvedBy: z.string().max(120).optional(),
});
export type ResolveArtifactCommentInput = z.infer<typeof ResolveArtifactCommentInputSchema>;

// ============================================================================
// Wave 17B — Visual Diff Viewer (Checkpoints & Tools) + Subagent Git Worktrees
// ============================================================================

export const CheckpointDiffResultSchema = z.object({
  checkpointId: z.string().min(1),
  workspacePath: z.string(),
  diff: z.string(),
  truncated: z.boolean().default(false),
  filesChanged: z.array(CheckpointChangedFileSchema),
});
export type CheckpointDiffResult = z.infer<typeof CheckpointDiffResultSchema>;

export const SubagentWorktreeSummarySchema = z.object({
  repoRoot: z.string(),
  worktreePath: z.string(),
  branchName: z.string(),
  headCommit: z.string(),
  commitCount: z.number().int().nonnegative(),
  hasUncommittedChanges: z.boolean(),
  changedFiles: z.array(z.string()),
});
export type SubagentWorktreeSummary = z.infer<typeof SubagentWorktreeSummarySchema>;

export const SubagentWorktreeDiffResultSchema = z.object({
  branchName: z.string(),
  worktreePath: z.string(),
  diff: z.string(),
  truncated: z.boolean().default(false),
  changedFiles: z.array(z.string()),
});
export type SubagentWorktreeDiffResult = z.infer<typeof SubagentWorktreeDiffResultSchema>;

export const SubagentWorktreeMergeResultSchema = z.object({
  merged: z.boolean(),
  branchName: z.string(),
  message: z.string(),
  conflictedFiles: z.array(z.string()).default([]),
});
export type SubagentWorktreeMergeResult = z.infer<typeof SubagentWorktreeMergeResultSchema>;

// ============================================================================
// Wave 19B — Multi-Host Cockpit & Desktop Eval Suite + Prompt/Model Comparison
// ============================================================================

export const MultiHostOverviewSnapshotSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["local", "remote"]),
  url: z.string(),
  isActive: z.boolean(),
  reachable: z.boolean(),
  latencyMs: z.number().int().nonnegative().nullable().default(null),
  error: z.string().nullable().default(null),
  overview: CommandCenterOverviewSchema.nullable().default(null),
});
export type MultiHostOverviewSnapshot = z.infer<typeof MultiHostOverviewSnapshotSchema>;

export const EvalSuiteCaseResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  passed: z.boolean(),
  durationMs: z.number().nonnegative(),
  metrics: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
  details: z.array(z.string()),
});
export type EvalSuiteCaseResult = z.infer<typeof EvalSuiteCaseResultSchema>;

export const EvalSuiteReportSchema = z.object({
  mode: z.enum(["offline", "live"]),
  generatedAt: z.string(),
  durationMs: z.number().nonnegative(),
  passed: z.boolean(),
  summary: z.object({
    totalSuites: z.number().int().nonnegative(),
    passedSuites: z.number().int().nonnegative(),
    failedSuites: z.number().int().nonnegative(),
  }),
  suites: z.array(EvalSuiteCaseResultSchema),
});
export type EvalSuiteReport = z.infer<typeof EvalSuiteReportSchema>;

export const PromptModelComparisonCandidateInputSchema = z.object({
  label: z.string().trim().min(1).max(80),
  agentId: z.string().trim().min(1),
  overrideProviderId: AnyProviderIdSchema.nullable().optional(),
  overrideModel: z.string().trim().max(160).nullable().optional(),
});
export type PromptModelComparisonCandidateInput = z.infer<typeof PromptModelComparisonCandidateInputSchema>;

export const PromptModelComparisonInputSchema = z.object({
  prompt: z.string().trim().min(1).max(16_000),
  candidates: z.array(PromptModelComparisonCandidateInputSchema).min(1).max(4),
});
export type PromptModelComparisonInput = z.infer<typeof PromptModelComparisonInputSchema>;

export const PromptModelComparisonCandidateResultSchema = z.object({
  label: z.string(),
  agentId: z.string(),
  agentName: z.string(),
  providerId: z.string(),
  model: z.string(),
  ok: z.boolean(),
  output: z.string(),
  error: z.string().nullable().default(null),
  durationMs: z.number().int().nonnegative(),
  charCount: z.number().int().nonnegative(),
});
export type PromptModelComparisonCandidateResult = z.infer<typeof PromptModelComparisonCandidateResultSchema>;

export const PromptModelComparisonResultSchema = z.object({
  prompt: z.string(),
  generatedAt: z.string(),
  totalDurationMs: z.number().int().nonnegative(),
  results: z.array(PromptModelComparisonCandidateResultSchema),
});
export type PromptModelComparisonResult = z.infer<typeof PromptModelComparisonResultSchema>;

// ============================================================================
// Wave 23A — Proactive Daily Brief / Chief-of-Staff Engine
// ============================================================================

export const DailyBriefKindSchema = z.enum(["morning", "evening", "manual"]);
export type DailyBriefKind = z.infer<typeof DailyBriefKindSchema>;

export const DailyBriefSectionStatusSchema = z.enum(["ok", "attention", "alert"]);
export type DailyBriefSectionStatus = z.infer<typeof DailyBriefSectionStatusSchema>;

export const DailyBriefSectionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: DailyBriefSectionStatusSchema,
  highlights: z.array(z.string()),
});
export type DailyBriefSection = z.infer<typeof DailyBriefSectionSchema>;

export const DailyBriefIssueFingerprintSchema = z.object({
  id: z.string(),
  status: z.string(),
  updatedAt: z.string(),
  projectId: z.string().nullable().optional(),
});
export type DailyBriefIssueFingerprint = z.infer<typeof DailyBriefIssueFingerprintSchema>;

export const DailyBriefStatsSchema = z.object({
  pendingApprovals: z.number().int().nonnegative().default(0),
  openIssues: z.number().int().nonnegative().default(0),
  inProgressIssues: z.number().int().nonnegative().default(0),
  blockedIssues: z.number().int().nonnegative().default(0),
  spend24hUsd: z.number().nonnegative().default(0),
  spend30dUsd: z.number().nonnegative().default(0),
  activeAgents: z.number().int().nonnegative().default(0),
  errorAgents: z.number().int().nonnegative().default(0),
  enabledRoutines: z.number().int().nonnegative().default(0),
  recentMeetings: z.number().int().nonnegative().default(0),
  openIssueFingerprints: z.array(DailyBriefIssueFingerprintSchema).optional(),
});
export type DailyBriefStats = z.infer<typeof DailyBriefStatsSchema>;

export const DailyBriefModeSchema = z.enum(["full", "delta"]);
export type DailyBriefMode = z.infer<typeof DailyBriefModeSchema>;

export const DailyBriefConfigSchema = z.object({
  enabled: z.boolean().default(false),
  hour: z.number().int().min(0).max(23).default(8),
  minute: z.number().int().min(0).max(59).default(0),
  eveningEnabled: z.boolean().default(false),
  eveningHour: z.number().int().min(0).max(23).default(18),
  eveningMinute: z.number().int().min(0).max(59).default(0),
  timezone: z
    .string()
    .trim()
    .max(80)
    .refine(isValidDailyBriefTimezone, {
      message:
        "Invalid IANA timezone (use 'local' or a valid IANA identifier such as 'UTC', 'America/New_York', 'Europe/London', or 'Asia/Tokyo').",
    })
    .default("local"),
  language: z.enum(["en", "id"]).default("id"),
  briefMode: DailyBriefModeSchema.default("full"),
  requireDailyProof: z.boolean().default(false),
  includePendingApprovals: z.boolean().default(true),
  includeKanbanSummary: z.boolean().default(true),
  includeUsageSpend: z.boolean().default(true),
  includeAgentStatus: z.boolean().default(true),
  includeRoutinesHealth: z.boolean().default(true),
  includeMeetings: z.boolean().default(true),
  deliverToInbox: z.boolean().default(true),
  deliverToBridgeIds: z.array(z.string().min(1)).default([]),
  chiefAgentId: z.string().nullable().default(null),
  lastScheduledDateKey: z.string().nullable().default(null),
  lastEveningDateKey: z.string().nullable().default(null),
});
export type DailyBriefConfig = z.infer<typeof DailyBriefConfigSchema>;

export const UpdateDailyBriefConfigInputSchema = stripDefaultsToPatch(
  DailyBriefConfigSchema.omit({
    lastScheduledDateKey: true,
    lastEveningDateKey: true,
  }),
);
export type UpdateDailyBriefConfigInput = z.infer<typeof UpdateDailyBriefConfigInputSchema>;

export const DailyBriefRecordSchema = z.object({
  id: z.string(),
  kind: DailyBriefKindSchema,
  dateKey: z.string(),
  title: z.string(),
  summary: z.string(),
  markdown: z.string(),
  sections: z.array(DailyBriefSectionSchema).default([]),
  stats: DailyBriefStatsSchema,
  deliveredInbox: z.boolean().default(false),
  deliveredBridges: z.array(z.string()).default([]),
  createdAt: z.string(),
});
export type DailyBriefRecord = z.infer<typeof DailyBriefRecordSchema>;

export const GenerateDailyBriefInputSchema = z.object({
  kind: DailyBriefKindSchema.default("manual"),
  deliver: z.boolean().default(true),
  language: z.enum(["en", "id"]).optional(),
  mode: DailyBriefModeSchema.optional(),
  requireDailyProof: z.boolean().optional(),
});
export type GenerateDailyBriefInput = z.infer<typeof GenerateDailyBriefInputSchema>;

export const RestoreDrillReportSchema = z.object({
  ok: z.boolean(),
  sourceKind: z.enum(["db", "zip", "live"]),
  checkedAt: z.string(),
  diskSpaceOk: z.boolean(),
  requiredBytes: z.number().nonnegative(),
  availableBytes: z.number().nonnegative(),
  sqliteIntegrityOk: z.boolean(),
  schemaVersion: z.number().int().nonnegative(),
  hostSchemaVersion: z.number().int().nonnegative(),
  latestRecordTimestamp: z.string().nullable(),
  agentCount: z.number().int().nonnegative(),
  matchedWorkspaces: z.number().int().nonnegative(),
  missingWorkspacePaths: z.array(z.string()),
  workspaceFilesCount: z.number().int().nonnegative(),
  encrypted: z.boolean(),
  vaultKeyStatus: z.enum(["valid", "wrong-passphrase", "missing", "corrupt", "unverified", "mismatch"]),
  walRecoveryStatus: z.enum(["clean", "wal-replayed", "wal-orphaned"]),
  rollbackLimitations: z.array(z.string()),
  warnings: z.array(z.string()),
  tempDirCleaned: z.boolean(),
});
export type RestoreDrillReport = z.infer<typeof RestoreDrillReportSchema>;
