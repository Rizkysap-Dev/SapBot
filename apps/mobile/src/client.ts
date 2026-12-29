import {
  type AdminActionTier,
  type AdminUnlockStatus,
  type Agent,
  type AgentGovernanceDraft,
  type ApplyRecordedSkillRepairInput,
  type Artifact,
  type ArtifactComment,
  type ArtifactCommentStatus,
  type ArtifactKind,
  type ArtifactVersion,
  type AttachmentRef,
  type AuditLogListQuery,
  type AuditLogListResult,
  type AuthDeviceSession,
  type AuthLoginInput,
  type AuthSessionResult,
  type AuthSetupInput,
  type AutomationHealthSummary,
  type BitwardenConnectorStatus,
  buildBranchThreadRequest,
  type Channel,
  type ChannelMessage,
  type CheckpointDiffResult,
  type CompleteConnectorOAuthInput,
  type CompleteMcpOAuthInput,
  type ComposioConnectorStatus,
  type ConnectorOAuthFlowStatus,
  type CreateAgentInput,
  type CreateArtifactInput,
  type CreateChannelInput,
  type CreateEventTriggerInput,
  type CreateExternalAgentInput,
  type CreateMcpServerInput,
  type CreateMemoryInput,
  type CreateMessagingBridgeInput,
  type CreateRoutineFlowLinkInput,
  type CreateRoutineInput,
  type CreateVaultItemInput,
  type CreateWebhookInput,
  type CreateWorkflowInput,
  computeIssueCompletionPercent,
  createStreamCursor,
  type DailyBriefConfig,
  type DailyBriefRecord,
  decodeRemoteDesktopBinaryFrame,
  decodeRemoteDesktopVideoFrame,
  type EnvironmentDescriptor,
  type EstopStatus,
  type EvalSuiteReport,
  type EventTrigger,
  type ExternalAgent,
  type GenerateDailyBriefInput,
  type GitHubConnectorStatus,
  type GitHubDeviceFlowState,
  type GoogleWorkspaceConfigInput,
  type GoogleWorkspaceConnectorStatus,
  type HeartbeatEvent,
  type HeartbeatEventType,
  type InteractionRequest,
  type InvokeExternalAgentResult,
  type IssueListPage,
  type IssuePriority,
  type IssueSortOrder,
  type IssueStatusCounts,
  isRemoteDesktopBinaryFrame,
  isRemoteDesktopVideoFrame,
  type KnowledgeRagIndexResult,
  type KnowledgeRagStatus,
  type KnowledgeSearchHit,
  type KnowledgeSourceKind,
  type LaunchSwarmInput,
  type LinkedInConfigInput,
  type LinkedInConnectorStatus,
  type MacNodeStatus,
  type McpOAuthFlowState,
  type McpPromptDescriptor,
  type McpPromptGetResult,
  type McpResourceDescriptor,
  type McpResourceReadResult,
  type McpServer,
  type MeetingNoteRecord,
  type MemoryCorrectionApplyInput,
  type MemoryCorrectionApplyResult,
  type MemoryCorrectionImpactPreview,
  type MemoryCorrectionPreviewInput,
  type MemoryItem,
  type Message,
  type MessageSearchHit,
  type MessagingBridge,
  type NotificationCategory,
  type NotificationInboxItem,
  type NotificationInboxSummary,
  type NotificationPreferences,
  type OnePasswordConnectorStatus,
  type PersonalSettings,
  type PreviewRoutineImpactDraftInput,
  type Project,
  type ProjectIssue,
  type ProjectIssueComment,
  type PromptModelComparisonInput,
  type PromptModelComparisonResult,
  type PromptTemplate,
  type ProtonPassConnectorStatus,
  type ProviderAccount,
  type ProviderAvailability,
  type ProviderCredentialInput,
  type ProviderCredentialSummary,
  type PushDeviceToken,
  type QueueItem,
  type ReadinessDiagnosticsSummary,
  type ReasoningEffort,
  type RegisterPushTokenInput,
  type RemoteDesktopFrame,
  type RemoteDesktopInput,
  type RemoteDesktopInputResult,
  type RemoteDesktopSession,
  type RemoteDesktopStatus,
  type RemoteDesktopTarget,
  type RemoteDesktopVideoPacket,
  type ResolveGovernanceDraftInput,
  type ResolveInteractionInput,
  type ResolveWorkflowApprovalInput,
  type RestoreCheckpointResult,
  type ResumeWorkflowRunInput,
  type RoutineFlowLink,
  type RoutineImpactPreview,
  type RoutineItem,
  type RunRecordedBrowserSkillInput,
  type RunRecordedBrowserSkillResult,
  type SaveRecordedBrowserSkillInput,
  type SaveRecordedBrowserSkillResult,
  type SecurityComfortLevel,
  type ServerSettings,
  type SkillStudioDetail,
  type SkillSummary,
  type StartConnectorOAuthInput,
  type StartMcpOAuthInput,
  type SubagentWorktreeDiffResult,
  type SubagentWorktreeMergeResult,
  type SubagentWorktreeSummary,
  type SummarizeMeetingInput,
  type SwarmBoardMessage,
  type SwarmSession,
  type SwarmSessionDetail,
  type SystemMetrics,
  type Thread,
  type TurnCheckpoint,
  type UnlockBitwardenInput,
  type UpdateAgentInput,
  type UpdateArtifactInput,
  type UpdateChannelInput,
  type UpdateDailyBriefConfigInput,
  type UpdateEventTriggerInput,
  type UpdateMcpServerInput,
  type UpdateNotificationPreferencesInput,
  type UpdateRoutineInput,
  type UpdateWorkflowInput,
  type UsageExportFormat,
  type UsageExportResult,
  type UsageSummary,
  type VaultItem,
  type VoiceSpeakResult,
  type VoiceSynthesizeResult,
  type VoiceTranscribeResult,
  type WatchdogAlert,
  type WatchdogSweepResult,
  type WebhookRoute,
  type Workflow,
  type WorkflowRun,
  type WorkspaceFileEntry,
  type WsServerEvent,
  type WsTicketResponse,
} from "@sapbot/contracts";
import type { PairedHostConfig } from "./pairing";
import { assertAllowedEndpointTransport } from "./pairingDiagnostics";
import { bytesToBase64 } from "./utils/chatHelpers";
import { resolveMobileOAuthRedirectUri } from "./utils/oauthRedirect";

export type WsConnectionState = "disconnected" | "connecting" | "connected" | "error";

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const UPLOAD_REQUEST_TIMEOUT_MS = 45_000;
const WS_TICKET_TIMEOUT_MS = 3_000;

function reconnectDelayMs(attempt: number): number {
  const base = Math.min(30_000, 1500 * 2 ** Math.min(attempt, 5));
  return Math.min(30_000, Math.round(base * (0.8 + Math.random() * 0.4)));
}

async function publicRequest<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<T> {
  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal: externalSignal, ...fetchInit } = init ?? {};
  const cleanBase = assertAllowedEndpointTransport(baseUrl.trim().replace(/\/+$/, ""));
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(`${cleanBase}${path}`, {
      ...fetchInit,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(fetchInit.headers ?? {}),
      },
    });
    const text = await response.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = {};
      }
    }
    if (!response.ok) {
      throw new Error(typeof data.error === "string" ? data.error : `HTTP ${response.status} from host`);
    }
    return data as T;
  } catch (err) {
    if (timedOut) {
      throw new Error("Koneksi ke server habis waktu (timeout).");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export interface BridgeHttpErrorMetadata {
  code?: string;
  tier?: AdminActionTier;
  comfortLevel?: SecurityComfortLevel;
  adminPinConfigured?: boolean;
  retryAfterSeconds?: number;
}

export class BridgeHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly tier?: AdminActionTier;
  readonly comfortLevel?: SecurityComfortLevel;
  readonly adminPinConfigured?: boolean;
  readonly retryAfterSeconds?: number;

  constructor(status: number, message: string, meta?: BridgeHttpErrorMetadata) {
    super(message);
    this.name = "BridgeHttpError";
    this.status = status;
    this.code = meta?.code;
    this.tier = meta?.tier;
    this.comfortLevel = meta?.comfortLevel;
    this.adminPinConfigured = meta?.adminPinConfigured;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
  }
}

// Only the prompt and its retry are cancellable. An already submitted decision
// may still complete on the host.
export interface AdminPinPrompt {
  onCancel?: () => void;
  signal: AbortSignal;
  label: string;
}

export interface AdminPinChallenge {
  prompt?: AdminPinPrompt;
  path: string;
  method: string;
  error: string;
  code?: string;
  tier?: AdminActionTier;
  comfortLevel?: SecurityComfortLevel;
  adminPinConfigured?: boolean;
}

export type AdminPinChallengeHandler = (
  challenge: AdminPinChallenge,
) => Promise<{ pin: string; sessionUnlocked?: boolean } | null>;

interface MobileSendResult {
  agent: Agent;
  thread: Thread;
  queued: boolean;
  operationId?: string;
}

interface MobileHostInfo {
  messageOperationReceipts?: boolean;
  hostName: string;
  port: number;
  primaryUrl: string;
  paused?: boolean;
  adminPinConfigured?: boolean;
  securityComfortLevel?: SecurityComfortLevel;
  adminUnlockTtlMinutes?: number;
  adminSessionUnlocked?: boolean;
  adminSessionExpiresAt?: string | null;
  environmentId?: string;
  authConfigured?: boolean;
  currentDeviceId?: string | null;
}

export class SapBotMobileClient {
  private readonly baseUrl: string;
  private readonly expectedEnvironmentId?: string;
  private readonly token: string;
  private activeWsProbe: (() => void) | null = null;
  private adminPinChallengeHandler: AdminPinChallengeHandler | null = null;

  constructor(config: PairedHostConfig) {
    this.baseUrl = config.url.replace(/\/+$/, "");
    this.token = config.token;
    this.expectedEnvironmentId = config.environmentId;
  }

  setAdminPinChallengeHandler(handler: AdminPinChallengeHandler | null): void {
    this.adminPinChallengeHandler = handler;
  }

  nudgeWebSocket(): void {
    this.activeWsProbe?.();
  }

  static async probeDescriptor(baseUrl: string, timeoutMs = 4000): Promise<EnvironmentDescriptor> {
    const raw = await publicRequest<Partial<EnvironmentDescriptor>>(baseUrl, "/api/descriptor", {
      method: "GET",
      timeoutMs,
    });
    if (!raw || typeof raw.environmentId !== "string" || !raw.environmentId.trim()) {
      throw new Error("Not a valid SapBot host endpoint.");
    }
    return {
      environmentId: raw.environmentId,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name : "SapBot",
      mode: raw.mode === "vps" ? "vps" : "local",
      platform: typeof raw.platform === "string" ? raw.platform : "unknown",
      version: typeof raw.version === "string" ? raw.version : "0.0.0",
      paused: Boolean(raw.paused),
      authConfigured: Boolean(raw.authConfigured),
    };
  }

  static async authSetup(baseUrl: string, input: AuthSetupInput): Promise<AuthSessionResult> {
    return publicRequest<AuthSessionResult>(baseUrl, "/api/auth/setup", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  static async authLogin(baseUrl: string, input: AuthLoginInput): Promise<AuthSessionResult> {
    return publicRequest<AuthSessionResult>(baseUrl, "/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  private async request<T>(
    path: string,
    init?: RequestInit & { timeoutMs?: number; skipAdminPinPrompt?: boolean; adminPrompt?: AdminPinPrompt },
  ): Promise<T> {
    assertAllowedEndpointTransport(this.baseUrl);
    const {
      timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
      signal: externalSignal,
      skipAdminPinPrompt = false,
      adminPrompt,
      ...fetchInit
    } = init ?? {};

    const executeOnce = async (overrideAdminPin?: string): Promise<T> => {
      const controller = new AbortController();
      let timedOut = false;
      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort();
        } else {
          externalSignal.addEventListener("abort", onExternalAbort, { once: true });
        }
      }
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      try {
        const mergedHeaders: Record<string, string> = {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          ...(fetchInit.headers as Record<string, string> | undefined),
        };
        if (overrideAdminPin) {
          mergedHeaders["X-SapBot-Admin-Pin"] = overrideAdminPin;
        }
        const response = await fetch(`${this.baseUrl}${path}`, {
          ...fetchInit,
          signal: controller.signal,
          headers: mergedHeaders,
        });
        const text = await response.text();
        let data: Record<string, unknown> = {};
        if (text) {
          try {
            data = JSON.parse(text) as Record<string, unknown>;
          } catch {
            data = {};
          }
        }
        if (!response.ok) {
          const msg = typeof data.error === "string" ? data.error : `HTTP ${response.status} from host`;
          const code = typeof data.code === "string" ? data.code : undefined;
          const tier =
            data.tier === "daily" ||
            data.tier === "standard" ||
            data.tier === "sensitive" ||
            data.tier === "critical"
              ? data.tier
              : undefined;
          const comfortLevel =
            data.comfortLevel === "comfortable" ||
            data.comfortLevel === "balanced" ||
            data.comfortLevel === "strict"
              ? data.comfortLevel
              : undefined;
          const adminPinConfigured =
            typeof data.adminPinConfigured === "boolean" ? data.adminPinConfigured : undefined;
          const retryAfterSeconds =
            typeof data.retryAfterSeconds === "number" ? data.retryAfterSeconds : undefined;
          throw new BridgeHttpError(response.status, msg, {
            code,
            tier,
            comfortLevel,
            adminPinConfigured,
            retryAfterSeconds,
          });
        }
        return data as T;
      } catch (err) {
        if (timedOut) {
          throw new Error("Koneksi ke host SapBot habis waktu (timeout).");
        }
        throw err;
      } finally {
        clearTimeout(timer);
        if (externalSignal) {
          externalSignal.removeEventListener("abort", onExternalAbort);
        }
      }
    };

    try {
      return await executeOnce();
    } catch (err) {
      const isBypassPath =
        path === "/api/admin/unlock" || path === "/api/admin/lock" || path === "/api/admin/pin";
      const isPinChallenge =
        err instanceof BridgeHttpError &&
        err.status === 403 &&
        err.code !== "ADMIN_PIN_NOT_CONFIGURED" &&
        !/not configured/i.test(err.message) &&
        (err.code === "ADMIN_PIN_REQUIRED" || /admin pin/i.test(err.message));

      if (!skipAdminPinPrompt && !isBypassPath && isPinChallenge && this.adminPinChallengeHandler) {
        if (adminPrompt?.signal.aborted) throw err;
        const resolution = await this.adminPinChallengeHandler({
          prompt: adminPrompt,
          path,
          method: (fetchInit.method ?? "GET").toUpperCase(),
          error: err.message,
          code: err.code,
          tier: err.tier,
          comfortLevel: err.comfortLevel,
          adminPinConfigured: err.adminPinConfigured,
        });
        if (resolution?.pin && !adminPrompt?.signal.aborted) {
          return await executeOnce(resolution.pin);
        }
        if (!resolution) adminPrompt?.onCancel?.();
      }
      throw err;
    }
  }

  async getDescriptor(): Promise<EnvironmentDescriptor> {
    return SapBotMobileClient.probeDescriptor(this.baseUrl);
  }

  private messageReceipts = false;

  get supportsMessageReceipts(): boolean {
    return this.messageReceipts;
  }

  async getHostInfo(): Promise<MobileHostInfo> {
    const info = await this.request<MobileHostInfo>("/api/info");
    this.messageReceipts =
      info.messageOperationReceipts === true &&
      Boolean(this.expectedEnvironmentId) &&
      info.environmentId === this.expectedEnvironmentId;
    return info;
  }

  async requestWsTicket(): Promise<WsTicketResponse> {
    return this.request<WsTicketResponse>("/api/auth/ws-ticket", {
      method: "POST",
      timeoutMs: WS_TICKET_TIMEOUT_MS,
      skipAdminPinPrompt: true,
    });
  }

  async logoutSession(): Promise<{ loggedOut: boolean; deviceId: string | null }> {
    return this.request("/api/auth/logout", { method: "POST" });
  }

  async listAuthDevices(): Promise<{ devices: AuthDeviceSession[]; requireApproval: boolean }> {
    return this.request("/api/auth/devices");
  }

  async setDeviceApprovalPolicy(
    requireApproval: boolean,
    adminPin?: string,
  ): Promise<{ requireApproval: boolean }> {
    return this.request("/api/auth/devices/policy", {
      method: "PATCH",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ requireApproval }),
    });
  }

  async approveAuthDevice(deviceId: string, adminPin?: string): Promise<AuthDeviceSession> {
    const data = await this.request<{ device: AuthDeviceSession }>(
      `/api/auth/devices/${encodeURIComponent(deviceId)}/approve`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
      },
    );
    return data.device;
  }

  async revokeAuthDevice(deviceId: string, adminPin?: string): Promise<AuthDeviceSession> {
    const data = await this.request<{ device: AuthDeviceSession }>(
      `/api/auth/devices/${encodeURIComponent(deviceId)}`,
      {
        method: "DELETE",
        headers: this.adminHeaders(adminPin),
      },
    );
    return data.device;
  }

  async getAdminPinStatus(): Promise<{ configured: boolean }> {
    return this.request("/api/admin/pin-status");
  }

  async getAdminUnlockStatus(): Promise<AdminUnlockStatus> {
    return this.request<AdminUnlockStatus>("/api/admin/unlock-status", { skipAdminPinPrompt: true });
  }

  async unlockAdminSession(pin: string, ttlMinutes?: number): Promise<AdminUnlockStatus> {
    return this.request<AdminUnlockStatus>("/api/admin/unlock", {
      method: "POST",
      skipAdminPinPrompt: true,
      body: JSON.stringify({
        pin: pin.trim(),
        ...(ttlMinutes !== undefined ? { ttlMinutes } : {}),
      }),
    });
  }

  async lockAdminSession(all = false): Promise<AdminUnlockStatus> {
    return this.request<AdminUnlockStatus>("/api/admin/lock", {
      method: "POST",
      skipAdminPinPrompt: true,
      body: JSON.stringify(all ? { all: true } : {}),
    });
  }

  async setBridgePaused(paused: boolean, adminPin?: string): Promise<{ paused: boolean }> {
    return this.request<{ paused: boolean }>("/api/bridge/pause", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ paused }),
    });
  }

  async setAdminPin(input: {
    pin: string;
    currentPin?: string;
    ownerPassword?: string;
  }): Promise<{ configured: boolean }> {
    return this.request<{ configured: boolean }>("/api/admin/pin", {
      method: "POST",
      headers: this.adminHeaders(input.currentPin),
      body: JSON.stringify({
        pin: input.pin.trim(),
        currentPin: input.currentPin?.trim() || undefined,
        ownerPassword: input.ownerPassword || undefined,
      }),
    });
  }

  async clearAdminPin(currentPin: string): Promise<{ configured: boolean }> {
    return this.request<{ configured: boolean }>("/api/admin/pin", {
      method: "DELETE",
      headers: this.adminHeaders(currentPin),
    });
  }

  async changeOwnerPassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<{ ok: boolean; username: string }> {
    return this.request<{ ok: boolean; username: string }>("/api/auth/change-password", {
      method: "POST",
      skipAdminPinPrompt: true,
      body: JSON.stringify({
        currentPassword,
        newPassword,
      }),
    });
  }

  async listAgents(): Promise<Agent[]> {
    const res = await this.request<{ agents: Agent[] }>("/api/agents");
    return res.agents;
  }

  async createAgent(
    input: CreateAgentInput,
    adminPin?: string | null,
    options?: { adminPrompt: AdminPinPrompt; skipAdminPinPrompt: boolean },
  ): Promise<Agent> {
    const res = await this.request<{ agent: Agent }>("/api/agents", {
      method: "POST",
      adminPrompt: options?.adminPrompt,
      skipAdminPinPrompt: options?.skipAdminPinPrompt,
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return res.agent;
  }

  async deleteAgent(agentId: string, adminPin?: string, adminPrompt?: AdminPinPrompt): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/agents/${encodeURIComponent(agentId)}`, {
      method: "DELETE",
      adminPrompt,
      headers: this.adminHeaders(adminPin),
    });
    return res.deleted;
  }

  async updateAgent(
    agentId: string,
    patch: Omit<UpdateAgentInput, "id">,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<Agent> {
    const res = await this.request<{ agent: Agent }>(`/api/agents/${encodeURIComponent(agentId)}`, {
      method: "PATCH",
      adminPrompt,
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(patch),
    });
    return res.agent;
  }

  async grantAgentToolPermission(
    agentId: string,
    toolName: string,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<boolean> {
    const res = await this.request<{ granted: boolean }>(
      `/api/agents/${encodeURIComponent(agentId)}/permissions`,
      {
        method: "POST",
        adminPrompt,
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({ toolName }),
      },
    );
    return res.granted;
  }

  async listProviders(forceRefresh = false): Promise<ProviderAvailability[]> {
    const query = forceRefresh ? "?refresh=1" : "";
    const res = await this.request<{ providers: ProviderAvailability[] }>(`/api/providers${query}`);
    return res.providers;
  }

  async listProviderAccounts(providerId?: string): Promise<ProviderAccount[]> {
    const query = providerId ? `?providerId=${encodeURIComponent(providerId)}` : "";
    const res = await this.request<{ accounts: ProviderAccount[] }>(`/api/accounts${query}`);
    return res.accounts;
  }

  async listAgentFiles(agentId: string): Promise<WorkspaceFileEntry[]> {
    const res = await this.request<{ files: WorkspaceFileEntry[] }>(
      `/api/agents/${encodeURIComponent(agentId)}/files`,
    );
    return res.files;
  }

  getAuthHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${this.token}` };
  }

  getMediaUrl(filePath: string, options?: { download?: boolean }): string {
    const downloadParam = options?.download ? "&download=1" : "";
    return `${this.baseUrl}/api/media?path=${encodeURIComponent(filePath)}${downloadParam}`;
  }

  async readFilePreview(
    agentId: string,
    relativePath: string,
  ): Promise<{ content: string; truncated: boolean }> {
    const res = await this.request<{ preview: { content: string; truncated: boolean } }>(
      `/api/agents/${encodeURIComponent(agentId)}/file?path=${encodeURIComponent(relativePath)}`,
    );
    return res.preview;
  }

  async readMediaTextPreview(
    filePath: string,
    maxChars = 40_000,
  ): Promise<{ content: string; truncated: boolean; contentType: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(this.getMediaUrl(filePath, { download: !/\.svg$/i.test(filePath) }), {
        method: "GET",
        headers: this.getAuthHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} saat membuka pratinjau file.`);
      }
      const rawContentType = response.headers.get("content-type") ?? "application/octet-stream";
      const normalizedType = rawContentType.split(";")[0]?.trim().toLowerCase() ?? "application/octet-stream";
      const extMatch = /\.([a-z0-9]+)(?:$|\?)/i.exec(filePath.trim());
      const ext = extMatch?.[1]?.toLowerCase() ?? "";
      const inferredExtMime =
        ext === "md" || ext === "markdown" || ext === "mdx"
          ? "text/markdown; charset=utf-8"
          : ext === "json"
            ? "application/json"
            : ext === "csv"
              ? "text/csv; charset=utf-8"
              : [
                    "txt",
                    "log",
                    "yaml",
                    "yml",
                    "toml",
                    "ini",
                    "env",
                    "xml",
                    "svg",
                    "html",
                    "htm",
                    "css",
                    "js",
                    "mjs",
                    "cjs",
                    "ts",
                    "tsx",
                    "jsx",
                    "py",
                    "sh",
                    "sql",
                    "go",
                    "rs",
                    "java",
                    "c",
                    "cpp",
                    "h",
                  ].includes(ext)
                ? "text/plain; charset=utf-8"
                : null;
      const isDeclaredText =
        normalizedType.startsWith("text/") ||
        normalizedType.includes("json") ||
        normalizedType.includes("xml") ||
        normalizedType.includes("javascript") ||
        normalizedType.includes("typescript") ||
        normalizedType.includes("yaml") ||
        normalizedType.includes("markdown");
      if (!isDeclaredText && !(normalizedType === "application/octet-stream" && inferredExtMime)) {
        return {
          content: "",
          truncated: false,
          contentType: rawContentType,
        };
      }
      const rawText = await response.text();
      if (!isDeclaredText && rawText.includes("\u0000")) {
        return {
          content: "",
          truncated: false,
          contentType: rawContentType,
        };
      }
      const resolvedMime =
        inferredExtMime && (normalizedType === "application/octet-stream" || normalizedType === "text/plain")
          ? inferredExtMime
          : rawContentType;
      if (rawText.length > maxChars) {
        return {
          content: rawText.slice(0, maxChars),
          truncated: true,
          contentType: resolvedMime,
        };
      }
      return {
        content: rawText,
        truncated: false,
        contentType: resolvedMime,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async listThreads(agentId: string): Promise<Thread[]> {
    const res = await this.request<{ threads: Thread[] }>(
      `/api/agents/${encodeURIComponent(agentId)}/threads`,
    );
    return res.threads;
  }

  async createThread(agentId: string, title?: string): Promise<Thread> {
    const res = await this.request<{ thread: Thread }>(`/api/agents/${encodeURIComponent(agentId)}/threads`, {
      method: "POST",
      body: JSON.stringify({ title }),
    });
    return res.thread;
  }

  async renameThread(threadId: string, title: string): Promise<Thread> {
    const res = await this.request<{ thread: Thread }>(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    });
    return res.thread;
  }

  async deleteThread(threadId: string): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: "DELETE",
    });
    return res.deleted;
  }

  async compactThread(threadId: string): Promise<Thread | null> {
    const res = await this.request<{ thread: Thread | null }>(
      `/api/threads/${encodeURIComponent(threadId)}/compact`,
      { method: "POST" },
    );
    return res.thread;
  }

  async branchThread(threadId: string, upToMessageId?: string, title?: string): Promise<Thread | null> {
    const spec = buildBranchThreadRequest(threadId, upToMessageId, title);
    const res = await this.request<{ thread: Thread | null }>(spec.path, {
      method: spec.method,
      body: JSON.stringify(spec.body),
    });
    return res.thread;
  }

  async listThreadCheckpoints(threadId: string): Promise<TurnCheckpoint[]> {
    const res = await this.request<{ checkpoints?: TurnCheckpoint[] }>(
      `/api/threads/${encodeURIComponent(threadId)}/checkpoints`,
    );
    return Array.isArray(res.checkpoints) ? res.checkpoints : [];
  }

  previewCheckpoint(id: string, adminPrompt?: AdminPinPrompt) {
    return this.request<{ tree: string; count: number }>(
      `/api/checkpoints/${encodeURIComponent(id)}/preview`,
      { adminPrompt },
    );
  }

  async getCheckpointDiff(checkpointId: string, filePath?: string): Promise<CheckpointDiffResult> {
    const qs = filePath ? `?filePath=${encodeURIComponent(filePath)}` : "";
    const res = await this.request<{ diff: CheckpointDiffResult }>(
      `/api/checkpoints/${encodeURIComponent(checkpointId)}/diff${qs}`,
    );
    return res.diff;
  }

  async listAgentWorktrees(agentId: string): Promise<SubagentWorktreeSummary[]> {
    const res = await this.request<{ worktrees: SubagentWorktreeSummary[] }>(
      `/api/agents/${encodeURIComponent(agentId)}/worktrees`,
    );
    return res.worktrees ?? [];
  }

  async getAgentWorktreeDiff(agentId: string, branchName: string): Promise<SubagentWorktreeDiffResult> {
    const res = await this.request<{ diff: SubagentWorktreeDiffResult }>(
      `/api/agents/${encodeURIComponent(agentId)}/worktrees/diff?branchName=${encodeURIComponent(branchName)}`,
    );
    return res.diff;
  }

  async mergeAgentWorktree(
    agentId: string,
    branchName: string,
    adminPin?: string | null,
  ): Promise<SubagentWorktreeMergeResult> {
    const res = await this.request<{ result: SubagentWorktreeMergeResult }>(
      `/api/agents/${encodeURIComponent(agentId)}/worktrees/merge`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({ branchName }),
      },
    );
    return res.result;
  }

  async discardAgentWorktree(
    agentId: string,
    branchName: string,
    adminPin?: string | null,
  ): Promise<boolean> {
    const res = await this.request<{ discarded: boolean }>(
      `/api/agents/${encodeURIComponent(agentId)}/worktrees/discard`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({ branchName }),
      },
    );
    return res.discarded;
  }
  async restoreCheckpoint(
    checkpointId: string,
    adminPin?: string | null,
    tree?: string,
    adminPrompt?: AdminPinPrompt,
  ): Promise<RestoreCheckpointResult> {
    const res = await this.request<{ result: RestoreCheckpointResult }>(
      `/api/checkpoints/${encodeURIComponent(checkpointId)}/restore${tree ? `?expectedTree=${encodeURIComponent(tree)}` : ""}`,
      {
        method: "POST",
        adminPrompt,
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({}),
      },
    );
    return res.result;
  }

  async listMessages(threadId: string): Promise<Message[]> {
    const res = await this.request<{ messages: Message[] }>(
      `/api/threads/${encodeURIComponent(threadId)}/messages`,
    );
    return res.messages;
  }

  async readMessageWindow(
    threadId: string,
    options?: { aroundMessageId?: string; before?: number; after?: number; limit?: number },
  ): Promise<Message[]> {
    const q = new URLSearchParams();
    if (options?.aroundMessageId) q.set("aroundMessageId", options.aroundMessageId);
    if (options?.before !== undefined) q.set("before", String(options.before));
    if (options?.after !== undefined) q.set("after", String(options.after));
    if (options?.limit !== undefined) q.set("limit", String(options.limit));
    const qs = q.toString();
    const res = await this.request<{ messages: Message[] }>(
      `/api/threads/${encodeURIComponent(threadId)}/messages/window${qs ? `?${qs}` : ""}`,
    );
    return res.messages;
  }

  async searchMessagesFts(
    query: string,
    options?: { threadId?: string; agentId?: string; limit?: number },
  ): Promise<MessageSearchHit[]> {
    const q = new URLSearchParams({ q: query });
    if (options?.threadId) q.set("threadId", options.threadId);
    if (options?.agentId) q.set("agentId", options.agentId);
    if (options?.limit !== undefined) q.set("limit", String(options.limit));
    const res = await this.request<{ hits: MessageSearchHit[] }>(`/api/messages/search?${q.toString()}`);
    return res.hits;
  }

  async reactMessage(messageId: string, emoji: string): Promise<Message | null> {
    const res = await this.request<{ message: Message | null }>(
      `/api/messages/${encodeURIComponent(messageId)}/react`,
      {
        method: "POST",
        body: JSON.stringify({ emoji, actor: "user" }),
      },
    );
    return res.message;
  }

  async toggleMessagePin(messageId: string): Promise<Message | null> {
    const res = await this.request<{ message: Message | null }>(
      `/api/messages/${encodeURIComponent(messageId)}/pin`,
      { method: "POST" },
    );
    return res.message;
  }

  async deleteMessage(messageId: string): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/messages/${encodeURIComponent(messageId)}`, {
      method: "DELETE",
    });
    return res.deleted;
  }

  async listChannels(): Promise<Channel[]> {
    const res = await this.request<{ channels: Channel[] }>("/api/channels");
    return res.channels;
  }

  async createChannel(
    input: CreateChannelInput,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<Channel> {
    const res = await this.request<{ channel: Channel }>("/api/channels", {
      method: "POST",
      adminPrompt,
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return res.channel;
  }

  async updateChannel(
    input: UpdateChannelInput,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<Channel> {
    const { id, ...rest } = input;
    const res = await this.request<{ channel: Channel }>(`/api/channels/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: this.adminHeaders(adminPin),
      adminPrompt,
      body: JSON.stringify(rest),
    });
    return res.channel;
  }

  async deleteChannel(
    channelId: string,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/channels/${encodeURIComponent(channelId)}`, {
      method: "DELETE",
      adminPrompt,
      headers: this.adminHeaders(adminPin),
    });
    return res.deleted;
  }

  async clearChannelHistory(
    channelId: string,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<boolean> {
    const res = await this.request<{ cleared: boolean }>(
      `/api/channels/${encodeURIComponent(channelId)}/clear`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        adminPrompt,
      },
    );
    return res.cleared;
  }

  async compactChannel(
    channelId: string,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<Channel> {
    const res = await this.request<{ channel: Channel }>(
      `/api/channels/${encodeURIComponent(channelId)}/compact`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        adminPrompt,
      },
    );
    return res.channel;
  }

  async stopChannelDispatch(
    channelId: string,
    processId?: string,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<number> {
    const res = await this.request<{ stopped: number }>(
      `/api/channels/${encodeURIComponent(channelId)}/stop`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        adminPrompt,
        body: JSON.stringify(processId ? { processId } : {}),
      },
    );
    return res.stopped;
  }

  async listAuditLogs(query: AuditLogListQuery = {}): Promise<AuditLogListResult> {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    if (query.category) params.set("category", query.category);
    if (query.actor) params.set("actor", query.actor);
    if (query.search) params.set("search", query.search);
    const qs = params.toString();
    return this.request<AuditLogListResult>(`/api/audit-logs${qs ? `?${qs}` : ""}`);
  }

  async clearAuditLogs(adminPin?: string | null): Promise<number> {
    const res = await this.request<{ cleared: number }>("/api/audit-logs", {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
    });
    return res.cleared;
  }

  async listChannelMessages(channelId: string, before?: string): Promise<ChannelMessage[]> {
    const res = await this.request<{ messages: ChannelMessage[] }>(
      `/api/channels/${encodeURIComponent(channelId)}/messages${before ? `?before=${encodeURIComponent(before)}` : ""}`,
    );
    return res.messages;
  }

  async sendChannelMessage(
    channelId: string,
    content: string,
    adminPin?: string | null,
    attachmentPaths?: string[],
    options?: { replyToId?: string | null; targetAgentId?: string | null; adminPrompt?: AdminPinPrompt },
  ): Promise<ChannelMessage> {
    const res = await this.request<{ message: ChannelMessage }>(
      `/api/channels/${encodeURIComponent(channelId)}/messages`,
      {
        method: "POST",
        adminPrompt: options?.adminPrompt,
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({
          content,
          ...(attachmentPaths && attachmentPaths.length > 0 ? { attachmentPaths } : {}),
          ...(options?.replyToId ? { replyToId: options.replyToId } : {}),
          ...(options?.targetAgentId ? { targetAgentId: options.targetAgentId } : {}),
        }),
      },
    );
    return res.message;
  }

  async reactChannelMessage(messageId: string, emoji: string): Promise<ChannelMessage | null> {
    const res = await this.request<{ message: ChannelMessage | null }>(
      `/api/channel-messages/${encodeURIComponent(messageId)}/react`,
      {
        method: "POST",
        body: JSON.stringify({ emoji, actor: "user" }),
      },
    );
    return res.message;
  }

  async editChannelMessage(messageId: string, content: string): Promise<ChannelMessage | null> {
    const res = await this.request<{ message: ChannelMessage | null }>(
      `/api/channel-messages/${encodeURIComponent(messageId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ content }),
      },
    );
    return res.message;
  }

  async deleteChannelMessage(messageId: string): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(
      `/api/channel-messages/${encodeURIComponent(messageId)}`,
      {
        method: "DELETE",
      },
    );
    return res.deleted;
  }

  async toggleChannelMessagePin(messageId: string): Promise<ChannelMessage | null> {
    const res = await this.request<{ message: ChannelMessage | null }>(
      `/api/channel-messages/${encodeURIComponent(messageId)}/pin`,
      {
        method: "POST",
      },
    );
    return res.message;
  }

  async listPinnedChannelMessages(channelId: string, limit = 50): Promise<ChannelMessage[]> {
    const res = await this.request<{ messages: ChannelMessage[] }>(
      `/api/channels/${encodeURIComponent(channelId)}/pinned?limit=${encodeURIComponent(String(limit))}`,
    );
    return res.messages;
  }

  async regenerateChannelMessage(
    messageId: string,
  ): Promise<{ regenerated: boolean; channelId: string; agentId: string }> {
    return this.request<{ regenerated: boolean; channelId: string; agentId: string }>(
      `/api/channel-messages/${encodeURIComponent(messageId)}/regenerate`,
      { method: "POST" },
    );
  }

  async searchChannelMessages(
    channelId: string,
    query: string,
    limit = 40,
  ): Promise<import("@sapbot/contracts").ChannelMessageSearchHit[]> {
    const res = await this.request<{ hits: import("@sapbot/contracts").ChannelMessageSearchHit[] }>(
      `/api/channels/${encodeURIComponent(channelId)}/messages/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
    );
    return res.hits;
  }

  async readChannelMessageWindow(
    channelId: string,
    aroundMessageId: string,
    before = 15,
    after = 15,
  ): Promise<ChannelMessage[]> {
    const res = await this.request<{ messages: ChannelMessage[] }>(
      `/api/channels/${encodeURIComponent(channelId)}/messages/window?around=${encodeURIComponent(aroundMessageId)}&before=${encodeURIComponent(String(before))}&after=${encodeURIComponent(String(after))}`,
    );
    return res.messages;
  }

  async markChannelRead(channelId: string): Promise<Channel | null> {
    const res = await this.request<{ channel: Channel | null }>(
      `/api/channels/${encodeURIComponent(channelId)}/read`,
      { method: "POST" },
    );
    return res.channel;
  }

  async exportChannelMarkdown(channelId: string): Promise<{ fileName: string; markdown: string }> {
    return this.request<{ fileName: string; markdown: string }>(
      `/api/channels/${encodeURIComponent(channelId)}/export`,
    );
  }

  async listWorkflows(): Promise<Workflow[]> {
    const res = await this.listWorkflowsWithRuns();
    return res.workflows;
  }

  async listWorkflowsWithRuns(): Promise<{ workflows: Workflow[]; runs: WorkflowRun[] }> {
    const res = await this.request<{ workflows?: Workflow[]; runs?: WorkflowRun[] }>("/api/workflows");
    return {
      workflows: Array.isArray(res.workflows) ? res.workflows : [],
      runs: Array.isArray(res.runs) ? res.runs : [],
    };
  }

  async runWorkflow(
    workflowId: string,
    input: string,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<WorkflowRun> {
    const res = await this.request<{ run: WorkflowRun }>(
      `/api/workflows/${encodeURIComponent(workflowId)}/run`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        adminPrompt,
        body: JSON.stringify({ input }),
      },
    );
    return res.run;
  }

  async resumeWorkflowRun(
    runId: string,
    options?: Partial<ResumeWorkflowRunInput>,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<WorkflowRun> {
    const res = await this.request<{ run: WorkflowRun }>(
      `/api/workflow-runs/${encodeURIComponent(runId)}/resume`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        adminPrompt,
        body: JSON.stringify(options ?? {}),
      },
    );
    return res.run;
  }

  async resolveWorkflowApproval(
    runId: string,
    input: ResolveWorkflowApprovalInput,
    adminPin?: string | null,
  ): Promise<WorkflowRun> {
    const res = await this.request<{ run: WorkflowRun }>(
      `/api/workflow-runs/${encodeURIComponent(runId)}/approve`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify(input),
      },
    );
    return res.run;
  }

  async listEventTriggers(eventType?: HeartbeatEventType): Promise<EventTrigger[]> {
    const qs = eventType ? `?eventType=${encodeURIComponent(eventType)}` : "";
    const res = await this.request<{ triggers: EventTrigger[] }>(`/api/heartbeats/triggers${qs}`);
    return res.triggers;
  }

  async createEventTrigger(input: CreateEventTriggerInput, adminPin?: string | null): Promise<EventTrigger> {
    const res = await this.request<{ trigger: EventTrigger }>("/api/heartbeats/triggers", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return res.trigger;
  }

  async updateEventTrigger(
    id: string,
    patch: Omit<UpdateEventTriggerInput, "id">,
    adminPin?: string | null,
  ): Promise<EventTrigger | null> {
    const res = await this.request<{ trigger: EventTrigger | null }>(
      `/api/heartbeats/triggers/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify(patch),
      },
    );
    return res.trigger;
  }

  async deleteEventTrigger(id: string, adminPin?: string | null): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(
      `/api/heartbeats/triggers/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: this.adminHeaders(adminPin),
      },
    );
    return res.deleted;
  }

  async listHeartbeatEvents(limit = 100, eventType?: HeartbeatEventType): Promise<HeartbeatEvent[]> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (eventType) params.set("eventType", eventType);
    const res = await this.request<{ events: HeartbeatEvent[] }>(
      `/api/heartbeats/events?${params.toString()}`,
    );
    return res.events;
  }

  async listWatchdogAlerts(options?: {
    includeResolved?: boolean;
    limit?: number;
  }): Promise<WatchdogAlert[]> {
    const params = new URLSearchParams();
    if (options?.includeResolved) params.set("includeResolved", "true");
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await this.request<{ alerts: WatchdogAlert[] }>(`/api/watchdog/alerts${qs}`);
    return res.alerts;
  }

  async runWatchdogSweep(adminPin?: string | null): Promise<WatchdogSweepResult> {
    const res = await this.request<{ result: WatchdogSweepResult }>("/api/watchdog/sweep", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({}),
    });
    return res.result;
  }

  async createWorkflow(input: CreateWorkflowInput, adminPin?: string | null): Promise<Workflow> {
    const res = await this.request<{ workflow: Workflow }>("/api/workflows", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return res.workflow;
  }

  async updateWorkflow(
    id: string,
    patch: Omit<UpdateWorkflowInput, "id">,
    adminPin?: string | null,
  ): Promise<Workflow | null> {
    const res = await this.request<{ workflow: Workflow | null }>(
      `/api/workflows/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify(patch),
      },
    );
    return res.workflow;
  }

  async deleteWorkflow(id: string, adminPin?: string | null, adminPrompt?: AdminPinPrompt): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/workflows/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
      adminPrompt,
    });
    return Boolean(res.deleted);
  }

  async speakText(text: string): Promise<void> {
    await this.request("/api/voice/speak", {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  }

  async listQueue(agentId: string): Promise<QueueItem[]> {
    const res = await this.request<{ items: QueueItem[] }>(
      `/api/agents/${encodeURIComponent(agentId)}/queue`,
    );
    return res.items;
  }

  async cancelQueueItem(itemId: string): Promise<void> {
    await this.request(`/api/queue/${encodeURIComponent(itemId)}`, {
      method: "DELETE",
    });
  }

  async steerQueueItemNow(itemId: string): Promise<boolean> {
    const res = await this.request<{ steered: boolean }>(`/api/queue/${encodeURIComponent(itemId)}/steer`, {
      method: "POST",
    });
    return res.steered;
  }

  async updateQueueItem(itemId: string, prompt: string): Promise<QueueItem | null> {
    const res = await this.request<{ item: QueueItem | null }>(`/api/queue/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      body: JSON.stringify({ prompt }),
    });
    return res.item;
  }

  async stageTempAttachment(fileName: string, content: string, isText = false): Promise<AttachmentRef> {
    try {
      const res = await this.request<{ attachment: AttachmentRef }>("/api/attachments/stage", {
        method: "POST",
        timeoutMs: UPLOAD_REQUEST_TIMEOUT_MS,
        body: JSON.stringify({ fileName, content, isText }),
      });
      return res.attachment;
    } catch (err) {
      if (err instanceof BridgeHttpError && err.status === 413) {
        throw new Error(
          "Lampiran ditolak karena melewati batas ukuran body server/proxy (HTTP 413). Gunakan file lebih kecil atau tingkatkan batas ukuran upload proxy.",
        );
      }
      throw err;
    }
  }

  async transcribeVoice(
    audioBase64: string,
    mimeType = "audio/webm",
    options?: { model?: string; prompt?: string },
  ): Promise<VoiceTranscribeResult> {
    return this.request<VoiceTranscribeResult>("/api/voice/transcribe", {
      method: "POST",
      timeoutMs: UPLOAD_REQUEST_TIMEOUT_MS,
      body: JSON.stringify({
        audioBase64,
        mimeType,
        language: "auto",
        model: options?.model,
        prompt: options?.prompt,
      }),
    });
  }

  async synthesizeVoice(text: string): Promise<VoiceSynthesizeResult> {
    return this.request<VoiceSynthesizeResult>("/api/voice/synthesize", {
      method: "POST",
      timeoutMs: UPLOAD_REQUEST_TIMEOUT_MS,
      body: JSON.stringify({ text }),
    });
  }

  async speakVoice(text: string): Promise<VoiceSpeakResult> {
    return this.request<VoiceSpeakResult>("/api/voice/speak", {
      method: "POST",
      timeoutMs: UPLOAD_REQUEST_TIMEOUT_MS,
      body: JSON.stringify({ text }),
    });
  }

  async stopVoice(): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>("/api/voice/stop", {
      method: "POST",
    });
  }

  async sendMessage(
    agentId: string,
    prompt: string,
    threadId?: string | null,
    attachmentPaths: string[] = [],
    options?: {
      operationId?: string;
      voiceTurn?: boolean;
      overrideProviderId?: string | null;
      overrideModel?: string | null;
      overrideReasoningEffort?: ReasoningEffort | null;
    },
  ): Promise<MobileSendResult> {
    const result = await this.request<MobileSendResult>(
      `/api/agents/${encodeURIComponent(agentId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({
          prompt,
          threadId: threadId ?? undefined,
          attachmentPaths,
          operationId: options?.operationId,
          voiceTurn: options?.voiceTurn,
          overrideProviderId: options?.overrideProviderId,
          overrideModel: options?.overrideModel,
          overrideReasoningEffort: options?.overrideReasoningEffort,
        }),
      },
    );
    if (options?.operationId && !result?.thread?.id)
      throw new Error("Delivery unconfirmed. Check the conversation before retrying.");
    return result;
  }

  async abortAgent(agentId: string): Promise<void> {
    await this.request(`/api/agents/${encodeURIComponent(agentId)}/abort`, {
      method: "POST",
    });
  }

  connectWebSocket(
    onEvent: (event: WsServerEvent) => void,
    onStateChange?: (state: WsConnectionState) => void,
    onTerminalAuthError?: (reason: string) => void,
    onReconnectDisconnect?: (attempt: number) => void,
  ): () => void {
    let closedByCaller = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let pongWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;

    const clearHeartbeat = () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (pongWatchdogTimer) {
        clearTimeout(pongWatchdogTimer);
        pongWatchdogTimer = null;
      }
    };

    const clearPongWatchdog = () => {
      if (pongWatchdogTimer) {
        clearTimeout(pongWatchdogTimer);
        pongWatchdogTimer = null;
      }
    };

    const wsBase = assertAllowedEndpointTransport(this.baseUrl)
      .replace(/^http:/i, "ws:")
      .replace(/^https:/i, "wss:");

    const scheduleReconnect = () => {
      if (closedByCaller || reconnectTimer !== null) return;
      const delayMs = reconnectDelayMs(reconnectAttempt++);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delayMs);
      onStateChange?.("disconnected");
      onReconnectDisconnect?.(reconnectAttempt);
    };

    const connect = async () => {
      if (closedByCaller) return;
      onStateChange?.("connecting");

      let ticket: string | null = null;
      try {
        const res = await this.requestWsTicket();
        ticket = res.ticket?.trim() || null;
        if (!ticket) return scheduleReconnect();
      } catch (err) {
        if (closedByCaller) return;
        if (err instanceof BridgeHttpError && (err.status === 401 || err.status === 403)) {
          closedByCaller = true;
          onStateChange?.("error");
          onTerminalAuthError?.(err.message || "Sesi atau token perangkat tidak valid. Silakan masuk ulang.");
          return;
        }
        // Only a legacy host without the ticket endpoint accepts first-frame authentication.
        if (!(err instanceof BridgeHttpError && err.status === 404)) return scheduleReconnect();
      }
      if (closedByCaller) return;

      let authenticated = false;
      const wsUrl = ticket ? `${wsBase}/ws?ticket=${encodeURIComponent(ticket)}` : `${wsBase}/ws`;
      let currentSocket: WebSocket;
      try {
        currentSocket = new WebSocket(wsUrl);
      } catch {
        return scheduleReconnect();
      }
      socket = currentSocket;

      currentSocket.onopen = () => {
        if (closedByCaller || socket !== currentSocket) return;
        if (!ticket && currentSocket.readyState === WebSocket.OPEN) {
          currentSocket.send(JSON.stringify({ type: "auth", token: this.token }));
        }
      };

      const acceptSequence = createStreamCursor();
      currentSocket.onmessage = (msg) => {
        if (closedByCaller || socket !== currentSocket) return;
        clearPongWatchdog();
        if (typeof msg.data !== "string" || msg.data === "pong") return;
        try {
          const parsed = JSON.parse(msg.data) as { type?: unknown; sequence?: unknown };
          if (!acceptSequence(parsed.sequence)) {
            currentSocket.close(1013, "Resync required");
            return;
          }
          if (!authenticated && parsed?.type === "auth.ok") {
            authenticated = true;
            reconnectAttempt = 0;
            onStateChange?.("connected");
            clearHeartbeat();
            heartbeatTimer = setInterval(() => {
              if (currentSocket.readyState === WebSocket.OPEN) {
                currentSocket.send("ping");
                clearPongWatchdog();
                pongWatchdogTimer = setTimeout(() => {
                  if (
                    !closedByCaller &&
                    socket === currentSocket &&
                    currentSocket.readyState === WebSocket.OPEN
                  ) {
                    currentSocket.close(4000, "Heartbeat timeout");
                  }
                }, 12_000);
              }
            }, 20_000);
            return;
          }
          if (parsed?.type === "auth.ok") return;
          onEvent(parsed as WsServerEvent);
        } catch {
          // Ignore malformed frame.
        }
      };

      currentSocket.onerror = () => {
        if (closedByCaller || socket !== currentSocket) return;
        onStateChange?.("error");
      };

      currentSocket.onclose = (ev) => {
        if (closedByCaller || socket !== currentSocket) return;
        socket = null;
        clearHeartbeat();
        const reason = typeof ev.reason === "string" ? ev.reason : "";
        const isTerminalAuth = ev.code === 4001 && reason !== "Authentication timeout";
        if (isTerminalAuth) {
          closedByCaller = true;
          onStateChange?.("error");
          onTerminalAuthError?.(reason || "Sesi atau token perangkat tidak valid. Silakan masuk ulang.");
          return;
        }
        if (ev.code === 4002 || reason.toLowerCase().includes("paused")) {
          onTerminalAuthError?.(reason || "Mobile bridge paused");
        }
        scheduleReconnect();
      };
    };

    const probeLiveness = () => {
      if (closedByCaller || !socket || socket.readyState !== WebSocket.OPEN) {
        return;
      }
      try {
        socket.send("ping");
      } catch {
        socket.close(4000, "Foreground probe send failed");
        return;
      }
      clearPongWatchdog();
      pongWatchdogTimer = setTimeout(() => {
        if (!closedByCaller && socket && socket.readyState === WebSocket.OPEN) {
          socket.close(4000, "Foreground heartbeat timeout");
        }
      }, 2_500);
    };
    this.activeWsProbe = probeLiveness;

    void connect();

    return () => {
      closedByCaller = true;
      if (this.activeWsProbe === probeLiveness) {
        this.activeWsProbe = null;
      }
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearHeartbeat();
      socket?.close();
    };
  }

  async listInteractions(agentId?: string): Promise<InteractionRequest[]> {
    const query = agentId ? `?agentId=${encodeURIComponent(agentId)}` : "";
    const data = await this.request<{ interactions: InteractionRequest[] }>(`/api/interactions${query}`);
    return data.interactions;
  }

  async resolveInteraction(
    input: ResolveInteractionInput,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<InteractionRequest | null> {
    const data = await this.request<{ interaction: InteractionRequest | null }>("/api/interactions/resolve", {
      method: "POST",
      adminPrompt,
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return data.interaction;
  }

  async listGovernanceDrafts(agentId?: string): Promise<AgentGovernanceDraft[]> {
    const query = agentId ? `?agentId=${encodeURIComponent(agentId)}` : "";
    const data = await this.request<{ drafts: AgentGovernanceDraft[] }>(`/api/governance-drafts${query}`);
    return data.drafts;
  }

  async resolveGovernanceDraft(
    input: ResolveGovernanceDraftInput,
    adminPrompt?: AdminPinPrompt,
  ): Promise<{ draft: AgentGovernanceDraft; agent: Agent | null }> {
    // The server prioritizes a body PIN over the header replaced on retry.
    const { adminPin, ...decision } = input;
    return this.request<{ draft: AgentGovernanceDraft; agent: Agent | null }>(
      "/api/governance-drafts/resolve",
      {
        method: "POST",
        adminPrompt,
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({ ...decision, uiOrigin: "owner-ui" }),
      },
    );
  }

  async listRoutines(): Promise<RoutineItem[]> {
    const data = await this.request<{ routines: RoutineItem[] }>("/api/routines");
    return data.routines;
  }

  async createRoutine(input: CreateRoutineInput, adminPin?: string | null): Promise<RoutineItem> {
    const data = await this.request<{ routine: RoutineItem }>("/api/routines", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return data.routine;
  }

  async toggleRoutine(
    id: string,
    enabled: boolean,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<RoutineItem | null> {
    const data = await this.request<{ routine: RoutineItem | null }>(
      `/api/routines/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: this.adminHeaders(adminPin),
        adminPrompt,
        body: JSON.stringify({ enabled }),
      },
    );
    return data.routine;
  }

  async updateRoutine(
    id: string,
    patch: Omit<UpdateRoutineInput, "id">,
    adminPin?: string | null,
  ): Promise<RoutineItem | null> {
    const data = await this.request<{ routine: RoutineItem | null }>(
      `/api/routines/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify(patch),
      },
    );
    return data.routine;
  }

  async deleteRoutine(id: string, adminPin?: string | null, adminPrompt?: AdminPinPrompt): Promise<boolean> {
    const data = await this.request<{ deleted: boolean }>(`/api/routines/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
      adminPrompt,
    });
    return Boolean(data.deleted);
  }

  async listRoutineFlowLinks(routineId?: string): Promise<RoutineFlowLink[]> {
    const query = routineId ? `?routineId=${encodeURIComponent(routineId)}` : "";
    const data = await this.request<{ links: RoutineFlowLink[] }>(`/api/routine-flows${query}`);
    return Array.isArray(data.links) ? data.links : [];
  }

  async createRoutineFlowLink(
    input: CreateRoutineFlowLinkInput,
    adminPin?: string | null,
  ): Promise<RoutineFlowLink> {
    const data = await this.request<{ link: RoutineFlowLink }>("/api/routine-flows", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return data.link;
  }

  async deleteRoutineFlowLink(id: string, adminPin?: string | null): Promise<boolean> {
    const data = await this.request<{ deleted: boolean }>(`/api/routine-flows/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
    });
    return Boolean(data.deleted);
  }

  async runRoutineNow(
    routineId: string,
    adminPin?: string | null,
    adminPrompt?: AdminPinPrompt,
  ): Promise<RoutineItem | null> {
    const data = await this.request<{ routine: RoutineItem | null }>(
      `/api/routines/${encodeURIComponent(routineId)}/run`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        adminPrompt,
      },
    );
    return data.routine;
  }

  async previewRoutineImpact(
    routineId: string,
    adminPrompt?: AdminPinPrompt,
  ): Promise<RoutineImpactPreview | null> {
    const data = await this.request<{ preview: RoutineImpactPreview | null }>(
      `/api/routines/${encodeURIComponent(routineId)}/impact`,
      { adminPrompt },
    );
    return data.preview ?? null;
  }

  async previewRoutineImpactDraft(input: PreviewRoutineImpactDraftInput): Promise<RoutineImpactPreview> {
    const data = await this.request<{ preview: RoutineImpactPreview }>("/api/routines/preview-impact", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.preview;
  }

  async getAutomationHealthSummary(): Promise<AutomationHealthSummary> {
    const data = await this.request<{ health: AutomationHealthSummary }>("/api/automation/health");
    return data.health;
  }

  async getSystemMetrics(): Promise<SystemMetrics> {
    const data = await this.request<{ metrics: SystemMetrics }>("/api/system/metrics");
    return data.metrics;
  }

  async getUsageSummary(days = 30, refresh = false): Promise<UsageSummary> {
    const q = refresh ? `days=${days}&refresh=1` : `days=${days}`;
    const data = await this.request<{ summary: UsageSummary }>(`/api/usage?${q}`);
    return data.summary;
  }

  async refreshUsageSummary(days = 30): Promise<UsageSummary> {
    const data = await this.request<{ summary: UsageSummary }>(`/api/usage/refresh?days=${days}`, {
      method: "POST",
    });
    return data.summary;
  }

  async exportUsageEvents(days = 30, format: UsageExportFormat = "csv"): Promise<UsageExportResult> {
    const data = await this.request<{ export: UsageExportResult }>(
      `/api/usage/export?days=${encodeURIComponent(String(days))}&format=${encodeURIComponent(format)}`,
    );
    return data.export;
  }

  async getPersonalSettings(): Promise<PersonalSettings> {
    const data = await this.request<{ settings: PersonalSettings }>("/api/settings/personal");
    return data.settings;
  }

  async updatePersonalSettings(
    patch: Partial<PersonalSettings>,
    adminPin?: string | null,
  ): Promise<PersonalSettings> {
    const data = await this.request<{ settings: PersonalSettings }>("/api/settings/personal", {
      method: "PATCH",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(patch),
    });
    return data.settings;
  }

  async getServerSettings(): Promise<ServerSettings> {
    const data = await this.request<{ settings: ServerSettings }>("/api/settings/server");
    return data.settings;
  }

  async updateServerSettings(
    patch: Partial<ServerSettings>,
    adminPin?: string,
    adminPrompt?: AdminPinPrompt,
  ): Promise<ServerSettings> {
    const data = await this.request<{ settings: ServerSettings }>("/api/settings/server", {
      adminPrompt,
      method: "PATCH",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(patch),
    });
    return data.settings;
  }

  async listPromptTemplates(): Promise<PromptTemplate[]> {
    const data = await this.request<{ prompts: PromptTemplate[] }>("/api/prompts");
    return data.prompts;
  }

  private adminHeaders(adminPin?: string | null): Record<string, string> {
    if (adminPin && adminPin.trim().length > 0) {
      return { "X-SapBot-Admin-Pin": adminPin.trim() };
    }
    return {};
  }

  async getRemoteDesktopStatus(
    adminPin?: string,
    target?: RemoteDesktopTarget,
    adminPrompt?: AdminPinPrompt,
  ): Promise<RemoteDesktopStatus> {
    const query = target && target !== "auto" ? `?target=${encodeURIComponent(target)}` : "";
    return this.request<RemoteDesktopStatus>(`/api/remote-desktop/status${query}`, {
      adminPrompt,
      headers: this.adminHeaders(adminPin),
    });
  }

  async getMacNodeStatus(): Promise<MacNodeStatus> {
    const data = await this.request<{ status: MacNodeStatus }>("/api/mac-node/status");
    return data.status;
  }

  // ---- Emergency Stop (ESTOP) & Meeting Notes ----

  async getEstopStatus(): Promise<EstopStatus> {
    return this.request<EstopStatus>("/api/estop");
  }

  async engageEmergencyStop(reason?: string, adminPin?: string | null): Promise<EstopStatus> {
    return this.request<EstopStatus>("/api/estop", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ reason }),
    });
  }

  async releaseEmergencyStop(adminPin?: string | null): Promise<EstopStatus> {
    return this.request<EstopStatus>("/api/estop", {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
    });
  }

  async listMeetingNotes(agentId?: string, limit?: number): Promise<MeetingNoteRecord[]> {
    const qs = new URLSearchParams();
    if (agentId) qs.set("agentId", agentId);
    if (limit !== undefined) qs.set("limit", String(limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const data = await this.request<{ notes: MeetingNoteRecord[] }>(`/api/meetings${suffix}`);
    return Array.isArray(data.notes) ? data.notes : [];
  }

  async summarizeMeetingAudio(input: SummarizeMeetingInput): Promise<MeetingNoteRecord> {
    const data = await this.request<{ note: MeetingNoteRecord }>("/api/meetings/summarize", {
      method: "POST",
      timeoutMs: UPLOAD_REQUEST_TIMEOUT_MS,
      body: JSON.stringify(input),
    });
    return data.note;
  }

  async deleteMeetingNote(id: string): Promise<boolean> {
    const data = await this.request<{ deleted: boolean }>(`/api/meetings/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    return Boolean(data.deleted);
  }

  async triggerMacNodeKillSwitch(reason?: string, adminPrompt?: AdminPinPrompt): Promise<MacNodeStatus> {
    const data = await this.request<{ status: MacNodeStatus }>("/api/mac-node/kill-switch", {
      adminPrompt,
      method: "POST",
      body: JSON.stringify({ reason }),
    });
    return data.status;
  }

  // ---- MCP Servers & OAuth 2.1 ----

  async listMcpServers(): Promise<McpServer[]> {
    const data = await this.request<{ servers: McpServer[] }>("/api/mcp/servers");
    return data.servers;
  }

  async createMcpServer(input: CreateMcpServerInput, adminPin?: string): Promise<McpServer> {
    const data = await this.request<{ server: McpServer }>("/api/mcp/servers", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return data.server;
  }

  async updateMcpServer(input: UpdateMcpServerInput, adminPin?: string): Promise<McpServer | null> {
    const data = await this.request<{ server: McpServer | null }>(
      `/api/mcp/servers/${encodeURIComponent(input.id)}`,
      {
        method: "PATCH",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify(input),
      },
    );
    return data.server;
  }

  async toggleMcpServer(id: string, enabled: boolean, adminPin?: string): Promise<McpServer | null> {
    const data = await this.request<{ server: McpServer | null }>(
      `/api/mcp/servers/${encodeURIComponent(id)}/toggle`,
      {
        method: "PATCH",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({ enabled }),
      },
    );
    return data.server;
  }

  async probeMcpServer(id: string): Promise<McpServer | null> {
    const data = await this.request<{ server: McpServer | null }>(
      `/api/mcp/servers/${encodeURIComponent(id)}/probe`,
      { method: "POST" },
    );
    return data.server;
  }

  async deleteMcpServer(id: string, adminPin?: string): Promise<boolean> {
    const data = await this.request<{ deleted: boolean }>(`/api/mcp/servers/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
    });
    return data.deleted;
  }

  async startMcpOAuth(input: StartMcpOAuthInput, adminPin?: string): Promise<McpOAuthFlowState> {
    const redirectUri = resolveMobileOAuthRedirectUri({
      providedRedirectUri: input.redirectUri,
      serverBaseUrl: this.baseUrl,
      callbackPath: "/api/mcp/oauth/callback",
    });
    const data = await this.request<{ flow: McpOAuthFlowState }>(
      `/api/mcp/servers/${encodeURIComponent(input.serverId)}/oauth/start`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({ ...input, ...(redirectUri ? { redirectUri } : {}) }),
      },
    );
    return data.flow;
  }

  async getMcpOAuthFlow(flowId: string): Promise<McpOAuthFlowState | null> {
    const data = await this.request<{ flow: McpOAuthFlowState | null }>(
      `/api/mcp/oauth/flows/${encodeURIComponent(flowId)}`,
    );
    return data.flow;
  }

  async completeMcpOAuth(
    input: CompleteMcpOAuthInput,
    adminPin?: string,
  ): Promise<{ flow: McpOAuthFlowState; server: McpServer | null }> {
    return this.request<{ flow: McpOAuthFlowState; server: McpServer | null }>("/api/mcp/oauth/complete", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
  }

  async cancelMcpOAuth(flowId: string): Promise<McpOAuthFlowState | null> {
    const data = await this.request<{ flow: McpOAuthFlowState | null }>(
      `/api/mcp/oauth/flows/${encodeURIComponent(flowId)}/cancel`,
      { method: "POST" },
    );
    return data.flow;
  }

  async disconnectMcpOAuth(serverId: string, adminPin?: string): Promise<McpServer | null> {
    const data = await this.request<{ server: McpServer | null }>(
      `/api/mcp/servers/${encodeURIComponent(serverId)}/oauth/disconnect`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
      },
    );
    return data.server;
  }

  // ---- Enterprise Connectors ----

  async getConnectorsStatus(): Promise<{
    github: GitHubConnectorStatus;
    onePassword: OnePasswordConnectorStatus;
    bitwarden: BitwardenConnectorStatus;
    protonPass: ProtonPassConnectorStatus;
    composio: ComposioConnectorStatus;
    googleWorkspace?: GoogleWorkspaceConnectorStatus;
    linkedIn?: LinkedInConnectorStatus;
    linkedin?: LinkedInConnectorStatus;
  }> {
    return this.request("/api/connectors/status");
  }

  async startGitHubDeviceFlow(adminPin?: string): Promise<GitHubDeviceFlowState> {
    const data = await this.request<{ flow: GitHubDeviceFlowState }>(
      "/api/connectors/github/device-flow/start",
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
      },
    );
    return data.flow;
  }

  async getGitHubDeviceFlow(flowId: string): Promise<GitHubDeviceFlowState | null> {
    const data = await this.request<{ flow: GitHubDeviceFlowState | null }>(
      `/api/connectors/github/device-flow/${encodeURIComponent(flowId)}`,
    );
    return data.flow;
  }

  async cancelGitHubDeviceFlow(flowId: string): Promise<GitHubDeviceFlowState | null> {
    const data = await this.request<{ flow: GitHubDeviceFlowState | null }>(
      `/api/connectors/github/device-flow/${encodeURIComponent(flowId)}/cancel`,
      { method: "POST" },
    );
    return data.flow;
  }

  async connectGitHubConnector(token: string, adminPin?: string): Promise<GitHubConnectorStatus> {
    return this.request<GitHubConnectorStatus>("/api/connectors/github/connect", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ token }),
    });
  }

  async disconnectGitHubConnector(adminPin?: string): Promise<GitHubConnectorStatus> {
    return this.request<GitHubConnectorStatus>("/api/connectors/github/disconnect", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
    });
  }

  async unlockBitwarden(input: UnlockBitwardenInput, adminPin?: string): Promise<BitwardenConnectorStatus> {
    return this.request<BitwardenConnectorStatus>("/api/connectors/bitwarden/unlock", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
  }

  async disconnectBitwarden(adminPin?: string): Promise<BitwardenConnectorStatus> {
    return this.request<BitwardenConnectorStatus>("/api/connectors/bitwarden/disconnect", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
    });
  }

  async configureGoogleWorkspace(
    input: GoogleWorkspaceConfigInput,
    adminPin?: string,
  ): Promise<GoogleWorkspaceConnectorStatus> {
    return this.request<GoogleWorkspaceConnectorStatus>("/api/connectors/google/configure", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
  }

  async startGoogleWorkspaceOAuth(
    input?: StartConnectorOAuthInput,
    adminPin?: string,
  ): Promise<ConnectorOAuthFlowStatus> {
    const redirectUri = resolveMobileOAuthRedirectUri({
      providedRedirectUri: input?.redirectUri,
      serverBaseUrl: this.baseUrl,
      callbackPath: "/api/connectors/oauth/callback",
    });
    return this.request<ConnectorOAuthFlowStatus>("/api/connectors/google/oauth/start", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ ...(input ?? {}), ...(redirectUri ? { redirectUri } : {}) }),
    });
  }

  async disconnectGoogleWorkspace(
    clearClientConfig = false,
    adminPin?: string,
  ): Promise<GoogleWorkspaceConnectorStatus> {
    return this.request<GoogleWorkspaceConnectorStatus>("/api/connectors/google/disconnect", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ clearClientConfig }),
    });
  }

  async configureLinkedIn(input: LinkedInConfigInput, adminPin?: string): Promise<LinkedInConnectorStatus> {
    return this.request<LinkedInConnectorStatus>("/api/connectors/linkedin/configure", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
  }

  async startLinkedInOAuth(
    input?: StartConnectorOAuthInput,
    adminPin?: string,
  ): Promise<ConnectorOAuthFlowStatus> {
    const redirectUri = resolveMobileOAuthRedirectUri({
      providedRedirectUri: input?.redirectUri,
      serverBaseUrl: this.baseUrl,
      callbackPath: "/api/connectors/oauth/callback",
    });
    return this.request<ConnectorOAuthFlowStatus>("/api/connectors/linkedin/oauth/start", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ ...(input ?? {}), ...(redirectUri ? { redirectUri } : {}) }),
    });
  }

  async disconnectLinkedIn(clearClientConfig = false, adminPin?: string): Promise<LinkedInConnectorStatus> {
    return this.request<LinkedInConnectorStatus>("/api/connectors/linkedin/disconnect", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ clearClientConfig }),
    });
  }

  async getConnectorOAuthFlow(flowId: string): Promise<ConnectorOAuthFlowStatus | null> {
    const data = await this.request<{ flow: ConnectorOAuthFlowStatus | null }>(
      `/api/connectors/oauth/flows/${encodeURIComponent(flowId)}`,
    );
    return data.flow;
  }

  async completeConnectorOAuth(
    input: CompleteConnectorOAuthInput,
    adminPin?: string,
  ): Promise<ConnectorOAuthFlowStatus> {
    return this.request<ConnectorOAuthFlowStatus>("/api/connectors/oauth/complete", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
  }

  async cancelConnectorOAuth(flowId: string): Promise<boolean> {
    const data = await this.request<{ cancelled: boolean }>(
      `/api/connectors/oauth/flows/${encodeURIComponent(flowId)}/cancel`,
      { method: "POST" },
    );
    return data.cancelled;
  }

  async createRemoteDesktopSession(
    input?: {
      clientName?: string;
      displayId?: string;
      fps?: number;
      maxWidth?: number;
      target?: RemoteDesktopTarget;
    },
    adminPin?: string,
    adminPrompt?: AdminPinPrompt,
  ): Promise<RemoteDesktopSession> {
    const data = await this.request<{ session: RemoteDesktopSession }>("/api/remote-desktop/sessions", {
      adminPrompt,
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input ?? {}),
    });
    return data.session;
  }

  async selectRemoteDesktopDisplay(
    sessionId: string,
    displayId: string,
    adminPin?: string,
    target?: RemoteDesktopTarget,
    adminPrompt?: AdminPinPrompt,
  ): Promise<RemoteDesktopSession | null> {
    const data = await this.request<{ session: RemoteDesktopSession | null }>(
      `/api/remote-desktop/sessions/${encodeURIComponent(sessionId)}/display`,
      {
        adminPrompt,
        method: "POST",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify(target ? { displayId, target } : { displayId }),
      },
    );
    return data.session;
  }

  async closeRemoteDesktopSession(
    sessionId: string,
    adminPin?: string,
  ): Promise<RemoteDesktopSession | null> {
    const data = await this.request<{ session: RemoteDesktopSession | null }>(
      `/api/remote-desktop/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: "DELETE",
        skipAdminPinPrompt: true,
        headers: this.adminHeaders(adminPin),
      },
    );
    return data.session;
  }

  async captureRemoteDesktopFrame(
    options?: {
      sessionId?: string;
      displayId?: string;
      maxWidth?: number;
      target?: RemoteDesktopTarget;
    },
    adminPin?: string,
  ): Promise<RemoteDesktopFrame> {
    const params = new URLSearchParams({ format: "json" });
    if (options?.sessionId) params.set("sessionId", options.sessionId);
    if (options?.displayId) params.set("displayId", options.displayId);
    if (options?.maxWidth) params.set("maxWidth", String(options.maxWidth));
    if (options?.target && options.target !== "auto") params.set("target", options.target);
    const data = await this.request<{ frame: RemoteDesktopFrame }>(
      `/api/remote-desktop/frame?${params.toString()}`,
      { headers: this.adminHeaders(adminPin) },
    );
    return data.frame;
  }

  async sendRemoteDesktopInput(
    input: RemoteDesktopInput,
    adminPin?: string,
    adminPrompt?: AdminPinPrompt,
  ): Promise<RemoteDesktopInputResult> {
    const data = await this.request<{ result: RemoteDesktopInputResult }>("/api/remote-desktop/input", {
      adminPrompt,
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return data.result;
  }

  async listMessagingBridges(): Promise<MessagingBridge[]> {
    const data = await this.request<{ bridges: MessagingBridge[] }>("/api/bridges");
    return Array.isArray(data.bridges) ? data.bridges : [];
  }

  async createMessagingBridge(
    input: CreateMessagingBridgeInput,
    adminPin?: string | null,
  ): Promise<MessagingBridge> {
    const data = await this.request<{ bridge: MessagingBridge }>("/api/bridges", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return data.bridge;
  }

  async toggleMessagingBridge(
    id: string,
    enabled: boolean,
    adminPin?: string | null,
  ): Promise<MessagingBridge | null> {
    const data = await this.request<{ bridge: MessagingBridge | null }>(
      `/api/bridges/${encodeURIComponent(id)}/toggle`,
      {
        method: "PATCH",
        headers: this.adminHeaders(adminPin),
        body: JSON.stringify({ enabled }),
      },
    );
    return data.bridge ?? null;
  }

  async testMessagingBridge(
    id: string,
    text?: string,
    adminPin?: string | null,
  ): Promise<{ ok: boolean; error: string | null }> {
    try {
      const data = await this.request<{ ok: boolean; error: string | null }>(
        `/api/bridges/${encodeURIComponent(id)}/test`,
        {
          method: "POST",
          headers: this.adminHeaders(adminPin),
          body: JSON.stringify(text?.trim() ? { text: text.trim() } : {}),
        },
      );
      return { ok: Boolean(data.ok), error: data.error ?? null };
    } catch (err) {
      if (err instanceof BridgeHttpError && err.status === 400) {
        return { ok: false, error: err.message };
      }
      throw err;
    }
  }

  async deleteMessagingBridge(id: string, adminPin?: string | null): Promise<boolean> {
    const data = await this.request<{ deleted: boolean }>(`/api/bridges/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
    });
    return Boolean(data.deleted);
  }

  async connectWhatsAppBridge(
    id: string,
    adminPin?: string | null,
  ): Promise<{ qrDataUrl: string | null; status: string }> {
    return this.request<{ qrDataUrl: string | null; status: string }>(
      `/api/bridges/${encodeURIComponent(id)}/whatsapp/connect`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
      },
    );
  }

  async disconnectWhatsAppBridge(id: string, adminPin?: string | null): Promise<boolean> {
    const data = await this.request<{ ok: boolean }>(
      `/api/bridges/${encodeURIComponent(id)}/whatsapp/disconnect`,
      {
        method: "POST",
        headers: this.adminHeaders(adminPin),
      },
    );
    return Boolean(data.ok);
  }

  async listWebhooks(): Promise<WebhookRoute[]> {
    const data = await this.request<{ webhooks: WebhookRoute[] }>("/api/webhooks");
    return Array.isArray(data.webhooks) ? data.webhooks : [];
  }

  async createWebhook(input: CreateWebhookInput, adminPin?: string | null): Promise<WebhookRoute> {
    const data = await this.request<{ webhook: WebhookRoute }>("/api/webhooks", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return data.webhook;
  }

  async deleteWebhook(id: string, adminPin?: string | null): Promise<boolean> {
    const data = await this.request<{ deleted: boolean }>(`/api/webhooks/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
    });
    return Boolean(data.deleted);
  }

  connectRemoteDesktopStream(
    params: {
      sessionId?: string;
      displayId?: string;
      fps?: number;
      maxWidth?: number;
      encoding?: "h264" | "binary";
      target?: RemoteDesktopTarget;
      adminPin?: string;
    },
    handlers: {
      onFrame: (frame: RemoteDesktopFrame) => void;
      onVideoPacket?: (packet: RemoteDesktopVideoPacket) => void;
      onAck?: (ok: boolean, summary: string) => void;
      onError?: (error: string) => void;
      onAdminPinRequired?: (reason: string) => void;
      onSessionExpired?: (reason: string) => void;
      onStateChange?: (state: "connecting" | "connected" | "disconnected" | "error") => void;
    },
  ): {
    updateParams: (next: { displayId?: string; fps?: number; maxWidth?: number }) => void;
    sendInput: (payload: RemoteDesktopInput | Record<string, unknown>) => boolean;
    probe: () => void;
    close: () => void;
  } {
    let closedByCaller = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let pongWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let connecting = false;
    let authenticated = false;
    let lastStreamError: string | null = null;

    const clearHeartbeat = () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (pongWatchdogTimer) {
        clearTimeout(pongWatchdogTimer);
        pongWatchdogTimer = null;
      }
    };

    const clearPongWatchdog = () => {
      if (pongWatchdogTimer) {
        clearTimeout(pongWatchdogTimer);
        pongWatchdogTimer = null;
      }
    };

    const buildWsUrl = (ticket: string | null) => {
      const wsBase = assertAllowedEndpointTransport(this.baseUrl)
        .replace(/^http:/i, "ws:")
        .replace(/^https:/i, "wss:");
      const q = new URLSearchParams();
      if (params.sessionId) q.set("sessionId", params.sessionId);
      if (params.displayId) q.set("displayId", params.displayId);
      if (params.fps) q.set("fps", String(params.fps));
      if (params.maxWidth) q.set("maxWidth", String(params.maxWidth));
      if (params.target && params.target !== "auto") q.set("target", params.target);
      q.set("encoding", params.encoding === "h264" ? "h264" : "binary");
      if (ticket) q.set("ticket", ticket);
      const queryStr = q.toString();
      return queryStr ? `${wsBase}/ws/remote-desktop?${queryStr}` : `${wsBase}/ws/remote-desktop`;
    };

    const clearReconnect = () => {
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
    };

    const scheduleReconnect = () => {
      if (closedByCaller) return;
      clearReconnect();
      const delayMs = reconnectDelayMs(reconnectAttempt++);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delayMs);
      handlers.onStateChange?.("disconnected");
    };

    const connect = async () => {
      if (closedByCaller || connecting || (socket && socket.readyState !== WebSocket.CLOSED)) return;
      clearReconnect();
      clearHeartbeat();
      socket = null;
      connecting = true;
      authenticated = false;
      lastStreamError = null;
      handlers.onStateChange?.("connecting");

      let ticket: string | null = null;
      let ticketError: unknown = null;
      try {
        const res = await this.requestWsTicket();
        ticket = res.ticket?.trim() || null;
      } catch (err) {
        ticket = null;
        ticketError = err;
      } finally {
        connecting = false;
      }
      if (closedByCaller) return;

      if (!ticket) {
        const errMsg =
          ticketError instanceof Error ? ticketError.message : "Gagal memperoleh tiket WebSocket.";
        const status = ticketError instanceof BridgeHttpError ? ticketError.status : 0;
        const isAuthFailure =
          status === 401 ||
          status === 403 ||
          /unauthorized|invalid.*token|revoked|pending approval|expired|forbidden/i.test(errMsg);
        if (isAuthFailure) {
          closedByCaller = true;
          handlers.onStateChange?.("error");
          handlers.onError?.(errMsg);
          return;
        }
        return scheduleReconnect();
      }

      let currentSocket: WebSocket;
      try {
        currentSocket = new WebSocket(buildWsUrl(ticket));
      } catch {
        return scheduleReconnect();
      }
      socket = currentSocket;
      try {
        (currentSocket as WebSocket & { binaryType?: string }).binaryType = "arraybuffer";
      } catch {
        // Ignore if WebSocket implementation does not allow assigning binaryType.
      }

      const handleBinaryPayload = (bytes: Uint8Array | ArrayBuffer) => {
        if (isRemoteDesktopVideoFrame(bytes)) {
          try {
            const packet = decodeRemoteDesktopVideoFrame(bytes);
            lastStreamError = null;
            if (handlers.onVideoPacket) {
              handlers.onVideoPacket(packet);
            } else if (packet.meta.codec === "jpeg") {
              handlers.onFrame({
                displayId: packet.meta.displayId,
                width: packet.meta.width,
                height: packet.meta.height,
                timestamp: packet.meta.timestamp,
                imageBase64: bytesToBase64(packet.payload),
                byteLength: packet.meta.byteLength,
              });
            }
          } catch {
            // Ignore malformed SBVD video frame.
          }
          return;
        }
        if (!isRemoteDesktopBinaryFrame(bytes)) return;
        try {
          const frame = decodeRemoteDesktopBinaryFrame(bytes);
          lastStreamError = null;
          handlers.onFrame(frame);
        } catch {
          // Ignore malformed binary stream frame.
        }
      };

      currentSocket.onopen = () => {
        if (closedByCaller || socket !== currentSocket) return;
        if (currentSocket.readyState === WebSocket.OPEN) {
          const authPayload: Record<string, string> = { type: "auth" };
          if (params.adminPin && params.adminPin.trim().length > 0) {
            authPayload.adminPin = params.adminPin.trim();
          }
          currentSocket.send(JSON.stringify(authPayload));
        }
      };

      currentSocket.onmessage = (event) => {
        if (closedByCaller || socket !== currentSocket) return;
        clearPongWatchdog();
        const data = event.data as unknown;
        if (data instanceof ArrayBuffer) {
          handleBinaryPayload(data);
          return;
        }
        if (ArrayBuffer.isView(data)) {
          const bytes =
            data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          handleBinaryPayload(bytes);
          return;
        }
        if (typeof Blob !== "undefined" && data instanceof Blob) {
          const blob = data as Blob & { arrayBuffer?: () => Promise<ArrayBuffer> };
          if (typeof blob.arrayBuffer === "function") {
            void blob
              .arrayBuffer()
              .then((buffer: ArrayBuffer) => {
                if (closedByCaller || socket !== currentSocket) return;
                handleBinaryPayload(buffer);
              })
              .catch(() => {
                // Ignore unreadable binary Blob frame.
              });
          }
          return;
        }
        if (typeof data !== "string") return;
        const raw = data;
        if (raw === "pong") return;
        try {
          const payload = JSON.parse(raw) as Record<string, unknown>;
          if (payload.type === "auth.ok") {
            authenticated = true;
            lastStreamError = null;
            reconnectAttempt = 0;
            handlers.onStateChange?.("connected");
            clearHeartbeat();
            heartbeatTimer = setInterval(() => {
              if (
                !closedByCaller &&
                socket === currentSocket &&
                currentSocket.readyState === WebSocket.OPEN
              ) {
                currentSocket.send("ping");
                clearPongWatchdog();
                pongWatchdogTimer = setTimeout(() => {
                  if (
                    !closedByCaller &&
                    socket === currentSocket &&
                    currentSocket.readyState === WebSocket.OPEN
                  ) {
                    currentSocket.close(4000, "Heartbeat timeout");
                  }
                }, 12_000);
              }
            }, 20_000);
            return;
          }
          if (payload.type === "frame" && payload.frame) {
            lastStreamError = null;
            handlers.onFrame(payload.frame as RemoteDesktopFrame);
          } else if (payload.type === "ack") {
            const res = payload.result as { summary?: string } | undefined;
            handlers.onAck?.(Boolean(payload.ok), res?.summary ?? "OK");
          } else if (payload.type === "error" && typeof payload.error === "string") {
            lastStreamError = payload.error;
            handlers.onError?.(payload.error);
          }
        } catch {
          // Ignore malformed stream frame.
        }
      };

      currentSocket.onerror = () => {
        if (closedByCaller || socket !== currentSocket) return;
        handlers.onStateChange?.("error");
      };

      currentSocket.onclose = (ev) => {
        if (closedByCaller || socket !== currentSocket) return;
        socket = null;
        clearHeartbeat();
        authenticated = false;
        const reason = typeof ev.reason === "string" ? ev.reason : "";
        const isTerminal =
          (ev.code === 4001 && reason !== "Authentication timeout") ||
          ev.code === 4003 ||
          ev.code === 4004 ||
          ev.code === 1008;
        if (isTerminal) {
          closedByCaller = true;
          handlers.onStateChange?.("error");
          if (ev.code === 4003 && reason.toLowerCase().includes("admin pin")) {
            handlers.onAdminPinRequired?.(reason || "PIN Admin Remote Mac diperlukan.");
          } else if (ev.code === 4003) {
            handlers.onSessionExpired?.(reason || "Sesi Remote Desktop berakhir.");
          }
          handlers.onError?.(lastStreamError || reason || `Stream closed (${ev.code}).`);
          return;
        }
        scheduleReconnect();
      };
    };

    void connect();

    return {
      updateParams: (next) => {
        if (next.displayId !== undefined) params.displayId = next.displayId;
        if (next.fps !== undefined) params.fps = next.fps;
        if (next.maxWidth !== undefined) params.maxWidth = next.maxWidth;
        if (authenticated && socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "setParams", ...next }));
        }
      },
      sendInput: (payload) => {
        if (authenticated && socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify(payload));
          return true;
        }
        return false;
      },
      probe: () => {
        if (closedByCaller) return;
        clearReconnect();
        const activeSock = socket;
        if (!activeSock || activeSock.readyState === WebSocket.CLOSED) {
          void connect();
          return;
        }
        if (authenticated && activeSock.readyState === WebSocket.OPEN) {
          try {
            activeSock.send("ping");
            clearPongWatchdog();
            pongWatchdogTimer = setTimeout(() => {
              if (!closedByCaller && socket === activeSock && activeSock.readyState === WebSocket.OPEN) {
                activeSock.close(4000, "Resume heartbeat timeout");
              }
            }, 4_000);
          } catch {
            activeSock.close();
          }
        }
      },
      close: () => {
        closedByCaller = true;
        authenticated = false;
        clearReconnect();
        clearHeartbeat();
        socket?.close();
      },
    };
  }

  async listProjects(): Promise<Project[]> {
    const res = await this.request<{ projects: Project[] }>("/api/projects");
    return res.projects ?? [];
  }

  async createProject(input: {
    name: string;
    description?: string;
    ownerAgentId?: string | null;
    channelId?: string | null;
    budgetUsd?: number;
  }): Promise<Project> {
    const res = await this.request<{ project: Project }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.project;
  }

  async listIssues(filter?: {
    projectId?: string;
    status?: ProjectIssue["status"];
    priority?: IssuePriority;
    assigneeAgentId?: string;
    unassigned?: boolean;
    search?: string;
    sort?: IssueSortOrder;
    limit?: number;
    offset?: number;
    cursor?: string;
  }): Promise<ProjectIssue[]> {
    const page = await this.listIssuesPage(filter);
    return page.issues;
  }

  async listIssuesPage(filter?: {
    projectId?: string;
    status?: ProjectIssue["status"];
    priority?: IssuePriority;
    assigneeAgentId?: string;
    unassigned?: boolean;
    search?: string;
    sort?: IssueSortOrder;
    limit?: number;
    offset?: number;
    cursor?: string;
  }): Promise<IssueListPage> {
    const qs = new URLSearchParams();
    if (filter?.projectId) qs.set("projectId", filter.projectId);
    if (filter?.status) qs.set("status", filter.status);
    if (filter?.priority) qs.set("priority", filter.priority);
    if (filter?.assigneeAgentId) qs.set("assigneeAgentId", filter.assigneeAgentId);
    if (filter?.unassigned) qs.set("unassigned", "true");
    if (filter?.search) qs.set("search", filter.search);
    if (filter?.sort) qs.set("sort", filter.sort);
    if (filter?.limit) qs.set("limit", String(filter.limit));
    if (filter?.offset) qs.set("offset", String(filter.offset));
    if (filter?.cursor) qs.set("cursor", filter.cursor);
    const query = qs.toString();
    const res = await this.request<Partial<IssueListPage> & { issues?: ProjectIssue[] }>(
      `/api/issues${query ? `?${query}` : ""}`,
    );
    const issues = Array.isArray(res.issues) ? res.issues : [];
    if (res.stats && typeof res.total === "number") {
      return {
        issues,
        total: res.total,
        loaded: typeof res.loaded === "number" ? res.loaded : issues.length,
        offset: typeof res.offset === "number" ? res.offset : (filter?.offset ?? 0),
        limit: typeof res.limit === "number" ? res.limit : (filter?.limit ?? 100),
        hasMore: Boolean(res.hasMore),
        nextOffset: typeof res.nextOffset === "number" ? res.nextOffset : null,
        nextCursor: typeof res.nextCursor === "string" ? res.nextCursor : null,
        stats: res.stats,
      };
    }
    const byStatus: IssueStatusCounts = { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 };
    for (const item of issues) {
      if (item.status in byStatus) byStatus[item.status] += 1;
    }
    const total = issues.length;
    const done = byStatus.done;
    return {
      issues,
      total,
      loaded: total,
      offset: filter?.offset ?? 0,
      limit: filter?.limit ?? 100,
      hasMore: false,
      nextOffset: null,
      nextCursor: null,
      stats: {
        total,
        open: Math.max(0, total - done),
        done,
        completionPercent: computeIssueCompletionPercent(done, total),
        byStatus,
      },
    };
  }

  async createIssue(input: {
    title: string;
    description?: string;
    projectId?: string | null;
    parentIssueId?: string | null;
    status?: ProjectIssue["status"];
    priority?: ProjectIssue["priority"];
    assigneeAgentId?: string | null;
    acceptanceCriteria?: string;
  }): Promise<ProjectIssue> {
    const res = await this.request<{ issue: ProjectIssue }>("/api/issues", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.issue;
  }

  async updateIssue(
    id: string,
    patch: Partial<{
      title: string;
      description: string;
      status: ProjectIssue["status"];
      priority: ProjectIssue["priority"];
      assigneeAgentId: string | null;
      acceptanceCriteria: string;
    }>,
  ): Promise<ProjectIssue | null> {
    const res = await this.request<{ issue: ProjectIssue | null }>(`/api/issues/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    return res.issue ?? null;
  }

  async deleteIssue(id: string): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/issues/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    return Boolean(res.deleted);
  }

  async listIssueComments(issueId: string): Promise<ProjectIssueComment[]> {
    const res = await this.request<{ comments: ProjectIssueComment[] }>(
      `/api/issues/${encodeURIComponent(issueId)}/comments`,
    );
    return res.comments ?? [];
  }

  async addIssueComment(issueId: string, body: string, author = "Owner"): Promise<ProjectIssueComment> {
    const res = await this.request<{ comment: ProjectIssueComment }>(
      `/api/issues/${encodeURIComponent(issueId)}/comments`,
      {
        method: "POST",
        body: JSON.stringify({ body, author }),
      },
    );
    return res.comment;
  }

  // ---- Wave 17A: Canvas Artifacts, Versioning & Inline Comments ----

  async listArtifacts(filter?: {
    agentId?: string;
    threadId?: string;
    channelId?: string;
    kind?: ArtifactKind;
    limit?: number;
  }): Promise<Artifact[]> {
    const params = new URLSearchParams();
    if (filter?.agentId) params.set("agentId", filter.agentId);
    if (filter?.threadId) params.set("threadId", filter.threadId);
    if (filter?.channelId) params.set("channelId", filter.channelId);
    if (filter?.kind) params.set("kind", filter.kind);
    if (filter?.limit !== undefined) params.set("limit", String(filter.limit));
    const qs = params.toString() ? `?${params.toString()}` : "";
    const res = await this.request<{ artifacts: Artifact[] }>(`/api/artifacts${qs}`);
    return res.artifacts ?? [];
  }

  async createArtifact(input: CreateArtifactInput): Promise<Artifact> {
    const res = await this.request<{ artifact: Artifact }>("/api/artifacts", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.artifact;
  }

  async updateArtifact(id: string, patch: Omit<UpdateArtifactInput, "id">): Promise<Artifact | null> {
    const res = await this.request<{ artifact: Artifact | null }>(
      `/api/artifacts/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
    return res.artifact;
  }

  async listArtifactVersions(artifactId: string): Promise<ArtifactVersion[]> {
    const res = await this.request<{ versions: ArtifactVersion[] }>(
      `/api/artifacts/${encodeURIComponent(artifactId)}/versions`,
    );
    return res.versions ?? [];
  }

  async restoreArtifactVersion(artifactId: string, version: number): Promise<Artifact | null> {
    const res = await this.request<{ artifact: Artifact | null }>(
      `/api/artifacts/${encodeURIComponent(artifactId)}/versions/${encodeURIComponent(String(version))}/restore`,
      { method: "POST", body: JSON.stringify({ restoredBy: "Owner" }) },
    );
    return res.artifact;
  }

  async listArtifactComments(artifactId: string, status?: ArtifactCommentStatus): Promise<ArtifactComment[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : "";
    const res = await this.request<{ comments: ArtifactComment[] }>(
      `/api/artifacts/${encodeURIComponent(artifactId)}/comments${qs}`,
    );
    return res.comments ?? [];
  }

  async addArtifactComment(
    artifactId: string,
    body: string,
    options?: { quote?: string; lineStart?: number | null; lineEnd?: number | null },
  ): Promise<ArtifactComment> {
    const res = await this.request<{ comment: ArtifactComment }>(
      `/api/artifacts/${encodeURIComponent(artifactId)}/comments`,
      {
        method: "POST",
        body: JSON.stringify({
          body,
          quote: options?.quote ?? "",
          lineStart: options?.lineStart ?? null,
          lineEnd: options?.lineEnd ?? null,
          author: "Owner",
        }),
      },
    );
    return res.comment;
  }

  async resolveArtifactComment(
    artifactId: string,
    commentId: string,
    status: ArtifactCommentStatus,
  ): Promise<ArtifactComment | null> {
    const res = await this.request<{ comment: ArtifactComment | null }>(
      `/api/artifacts/${encodeURIComponent(artifactId)}/comments/${encodeURIComponent(commentId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ status, resolvedBy: "Owner" }),
      },
    );
    return res.comment;
  }

  async saveRecordedBrowserSkill(
    input: SaveRecordedBrowserSkillInput,
    adminPin?: string,
  ): Promise<SaveRecordedBrowserSkillResult> {
    const headers: Record<string, string> = {};
    if (adminPin?.trim()) headers["X-SapBot-Admin-Pin"] = adminPin.trim();
    const res = await this.request<{ result: SaveRecordedBrowserSkillResult }>(
      "/api/skills/studio/record-to-skill",
      {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      },
    );
    return res.result;
  }

  async runRecordedBrowserSkill(
    input: RunRecordedBrowserSkillInput,
    adminPin?: string,
  ): Promise<RunRecordedBrowserSkillResult> {
    const headers: Record<string, string> = {};
    if (adminPin?.trim()) headers["X-SapBot-Admin-Pin"] = adminPin.trim();
    const res = await this.request<{ result: RunRecordedBrowserSkillResult }>(
      "/api/skills/studio/run-recorded",
      {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      },
    );
    return res.result;
  }

  async applyRecordedSkillRepair(
    input: ApplyRecordedSkillRepairInput,
    adminPin?: string,
  ): Promise<SkillStudioDetail> {
    const headers: Record<string, string> = {};
    if (adminPin?.trim()) headers["X-SapBot-Admin-Pin"] = adminPin.trim();
    const res = await this.request<{ detail: SkillStudioDetail }>("/api/skills/studio/apply-repair", {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    });
    return res.detail;
  }

  async getKnowledgeRagStatus(): Promise<KnowledgeRagStatus> {
    const res = await this.request<{ status: KnowledgeRagStatus }>("/api/knowledge/index/status");
    return res.status;
  }

  async reindexKnowledgeBase(
    options?: { force?: boolean },
    adminPin?: string,
  ): Promise<KnowledgeRagIndexResult> {
    const headers: Record<string, string> = {};
    if (adminPin?.trim()) headers["X-SapBot-Admin-Pin"] = adminPin.trim();
    const res = await this.request<{ result: KnowledgeRagIndexResult }>("/api/knowledge/index/reindex", {
      method: "POST",
      headers,
      body: JSON.stringify(options ?? {}),
    });
    return res.result;
  }

  async searchKnowledgeBase(
    query: string,
    options?: { limit?: number; sourceKind?: KnowledgeSourceKind; autoIndex?: boolean },
  ): Promise<KnowledgeSearchHit[]> {
    const qs = new URLSearchParams();
    qs.set("q", query);
    if (options?.limit !== undefined) qs.set("limit", String(options.limit));
    if (options?.sourceKind) qs.set("sourceKind", options.sourceKind);
    if (options?.autoIndex === false) qs.set("autoIndex", "false");
    const res = await this.request<{ hits: KnowledgeSearchHit[] }>(
      `/api/knowledge/index/search?${qs.toString()}`,
    );
    return res.hits ?? [];
  }

  async listNotifications(options?: {
    limit?: number;
    unreadOnly?: boolean;
    category?: NotificationCategory;
  }): Promise<NotificationInboxSummary> {
    const qs = new URLSearchParams();
    if (options?.limit !== undefined) qs.set("limit", String(options.limit));
    if (options?.unreadOnly) qs.set("unreadOnly", "true");
    if (options?.category) qs.set("category", options.category);
    const query = qs.toString();
    return this.request<NotificationInboxSummary>(`/api/notifications${query ? `?${query}` : ""}`);
  }

  async markNotificationRead(id: string): Promise<NotificationInboxItem | null> {
    const res = await this.request<{ item: NotificationInboxItem | null }>(
      `/api/notifications/${encodeURIComponent(id)}/read`,
      { method: "POST", body: JSON.stringify({}) },
    );
    return res.item;
  }

  async markAllNotificationsRead(): Promise<number> {
    const res = await this.request<{ updated: number }>("/api/notifications/read-all", {
      method: "POST",
      body: JSON.stringify({}),
    });
    return res.updated;
  }

  async getNotificationPreferences(): Promise<NotificationPreferences> {
    const res = await this.request<{ preferences: NotificationPreferences }>(
      "/api/notifications/preferences",
    );
    return res.preferences;
  }

  async updateNotificationPreferences(
    patch: UpdateNotificationPreferencesInput,
  ): Promise<NotificationPreferences> {
    const res = await this.request<{ preferences: NotificationPreferences }>(
      "/api/notifications/preferences",
      {
        method: "PUT",
        body: JSON.stringify(patch),
      },
    );
    return res.preferences;
  }

  async getDailyBriefConfig(): Promise<DailyBriefConfig> {
    const res = await this.request<{ config: DailyBriefConfig }>("/api/briefs/config");
    return res.config;
  }

  async updateDailyBriefConfig(
    patch: UpdateDailyBriefConfigInput,
    adminPin?: string,
  ): Promise<DailyBriefConfig> {
    const res = await this.request<{ config: DailyBriefConfig }>("/api/briefs/config", {
      method: "PUT",
      headers: adminPin ? { "X-SapBot-Admin-Pin": adminPin } : undefined,
      body: JSON.stringify(patch),
    });
    return res.config;
  }

  async deleteDailyBrief(id: string, adminPin?: string): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/briefs/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: adminPin ? { "X-SapBot-Admin-Pin": adminPin } : undefined,
    });
    return Boolean(res.deleted);
  }

  async listDailyBriefs(limit = 20): Promise<{ briefs: DailyBriefRecord[]; config: DailyBriefConfig }> {
    return this.request<{ briefs: DailyBriefRecord[]; config: DailyBriefConfig }>(
      `/api/briefs?limit=${encodeURIComponent(String(limit))}`,
    );
  }

  async generateDailyBrief(input?: Partial<GenerateDailyBriefInput>): Promise<DailyBriefRecord> {
    const res = await this.request<{ brief: DailyBriefRecord }>("/api/briefs/generate", {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    });
    return res.brief;
  }

  async registerPushToken(input: RegisterPushTokenInput): Promise<PushDeviceToken> {
    const res = await this.request<{ device: PushDeviceToken }>("/api/notifications/push-tokens", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.device;
  }

  async unregisterPushToken(expoPushToken: string): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>("/api/notifications/push-tokens", {
      method: "DELETE",
      body: JSON.stringify({ expoPushToken }),
    });
    return res.deleted;
  }

  async listSwarmSessions(limit?: number): Promise<SwarmSession[]> {
    const qs = limit !== undefined ? `?limit=${limit}` : "";
    const res = await this.request<{ swarms: SwarmSession[] }>(`/api/swarms${qs}`);
    return res.swarms;
  }

  async getSwarmDetail(swarmId: string): Promise<SwarmSessionDetail | null> {
    const res = await this.request<{ swarm: SwarmSessionDetail | null }>(
      `/api/swarms/${encodeURIComponent(swarmId)}`,
    );
    return res.swarm;
  }

  async launchSwarm(input: LaunchSwarmInput, awaitCompletion?: boolean): Promise<SwarmSessionDetail> {
    const res = await this.request<{ swarm: SwarmSessionDetail }>("/api/swarms", {
      method: "POST",
      body: JSON.stringify({ ...input, ...(awaitCompletion ? { awaitCompletion: true } : {}) }),
    });
    return res.swarm;
  }

  async postSwarmBoardMessage(swarmId: string, author: string, content: string): Promise<SwarmBoardMessage> {
    const res = await this.request<{ message: SwarmBoardMessage }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/board`,
      {
        method: "POST",
        body: JSON.stringify({ author, content }),
      },
    );
    return res.message;
  }

  async cancelSwarm(swarmId: string): Promise<SwarmSession | null> {
    const res = await this.request<{ swarm: SwarmSession | null }>(
      `/api/swarms/${encodeURIComponent(swarmId)}/cancel`,
      { method: "POST", body: JSON.stringify({}) },
    );
    return res.swarm;
  }

  async listMcpResources(serverId: string): Promise<McpResourceDescriptor[]> {
    const res = await this.request<{ resources: McpResourceDescriptor[] }>(
      `/api/mcp-servers/${encodeURIComponent(serverId)}/resources`,
    );
    return res.resources;
  }

  async readMcpResource(serverId: string, uri: string): Promise<McpResourceReadResult[]> {
    const res = await this.request<{ contents: McpResourceReadResult[] }>(
      `/api/mcp-servers/${encodeURIComponent(serverId)}/resources/read`,
      {
        method: "POST",
        body: JSON.stringify({ uri }),
      },
    );
    return res.contents;
  }

  async listMcpPrompts(serverId: string): Promise<McpPromptDescriptor[]> {
    const res = await this.request<{ prompts: McpPromptDescriptor[] }>(
      `/api/mcp-servers/${encodeURIComponent(serverId)}/prompts`,
    );
    return res.prompts;
  }

  async getMcpPrompt(
    serverId: string,
    name: string,
    args?: Record<string, string>,
  ): Promise<McpPromptGetResult> {
    const res = await this.request<{ prompt: McpPromptGetResult }>(
      `/api/mcp-servers/${encodeURIComponent(serverId)}/prompts/get`,
      {
        method: "POST",
        body: JSON.stringify({ name, ...(args ? { arguments: args } : {}) }),
      },
    );
    return res.prompt;
  }

  async listExternalAgents(): Promise<ExternalAgent[]> {
    const res = await this.request<{ agents: ExternalAgent[] }>("/api/external-agents");
    return res.agents;
  }

  async createExternalAgent(input: CreateExternalAgentInput): Promise<ExternalAgent> {
    const res = await this.request<{ agent: ExternalAgent }>("/api/external-agents", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.agent;
  }

  async deleteExternalAgent(id: string): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/external-agents/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    return res.deleted;
  }

  async invokeExternalAgent(id: string, prompt: string): Promise<InvokeExternalAgentResult> {
    const res = await this.request<{ result: InvokeExternalAgentResult }>(
      `/api/external-agents/${encodeURIComponent(id)}/invoke`,
      {
        method: "POST",
        body: JSON.stringify({ prompt }),
      },
    );
    return res.result;
  }

  async runOfflineEvalSuite(): Promise<EvalSuiteReport> {
    const res = await this.request<{ report: EvalSuiteReport }>("/api/evals/offline", {
      method: "POST",
      body: JSON.stringify({}),
    });
    return res.report;
  }

  async runPromptModelComparison(input: PromptModelComparisonInput): Promise<PromptModelComparisonResult> {
    const res = await this.request<{ comparison: PromptModelComparisonResult }>("/api/evals/compare", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.comparison;
  }

  async listMemories(agentId: string): Promise<MemoryItem[]> {
    const res = await this.request<{ memories: MemoryItem[] }>(
      `/api/agents/${encodeURIComponent(agentId)}/memories`,
    );
    return res.memories;
  }

  async createMemory(input: CreateMemoryInput): Promise<MemoryItem> {
    const { agentId, ...rest } = input;
    const res = await this.request<{ memory: MemoryItem }>(
      `/api/agents/${encodeURIComponent(agentId)}/memories`,
      {
        method: "POST",
        body: JSON.stringify(rest),
      },
    );
    return res.memory;
  }

  async deleteMemory(memoryId: string): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/memories/${encodeURIComponent(memoryId)}`, {
      method: "DELETE",
    });
    return res.deleted;
  }

  async previewMemoryCorrectionImpact(
    input: MemoryCorrectionPreviewInput,
  ): Promise<MemoryCorrectionImpactPreview> {
    const res = await this.request<{ preview: MemoryCorrectionImpactPreview }>(
      "/api/memories/correction-preview",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    return res.preview;
  }

  async applyMemoryCorrectionWithScope(
    input: MemoryCorrectionApplyInput,
    adminPin?: string,
  ): Promise<MemoryCorrectionApplyResult> {
    const res = await this.request<{ result: MemoryCorrectionApplyResult }>(
      "/api/memories/correction-apply",
      {
        method: "POST",
        headers: adminPin ? { "X-SapBot-Admin-Pin": adminPin } : undefined,
        body: JSON.stringify(input),
      },
    );
    return res.result;
  }

  async listSkills(agentId: string): Promise<SkillSummary[]> {
    const res = await this.request<{ skills: SkillSummary[] }>(
      `/api/agents/${encodeURIComponent(agentId)}/skills`,
    );
    return res.skills;
  }

  async listAllSkills(options?: { includeArchived?: boolean }): Promise<SkillSummary[]> {
    const qs = options?.includeArchived ? "?includeArchived=true" : "";
    const res = await this.request<{ skills: SkillSummary[] }>(`/api/skills${qs}`);
    return res.skills ?? [];
  }

  async getSkillStudioDetail(skillPath: string): Promise<SkillStudioDetail> {
    const res = await this.request<{ detail: SkillStudioDetail }>("/api/skills/studio/detail", {
      method: "POST",
      body: JSON.stringify({ skillPath }),
    });
    return res.detail;
  }

  async deleteSkill(
    skillPath: string,
    adminPin?: string | null,
  ): Promise<{ deleted: boolean; slug: string; scope: "shared" | "agent" }> {
    const res = await this.request<{
      result: { deleted: boolean; slug: string; scope: "shared" | "agent" };
    }>("/api/skills/delete", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ skillPath }),
    });
    return res.result;
  }

  async installSkillFromUrl(
    url: string,
    agentId?: string,
    selectedSlugs?: string[],
    adminPin?: string | null,
  ): Promise<SkillSummary> {
    const res = await this.request<{ skill: SkillSummary }>("/api/skills/from-url", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify({ url, agentId, selectedSlugs }),
    });
    return res.skill;
  }

  async listProviderCredentials(): Promise<ProviderCredentialSummary[]> {
    const res = await this.request<{ credentials: ProviderCredentialSummary[] }>(
      "/api/providers/credentials",
    );
    return res.credentials ?? [];
  }

  async getReadinessDiagnostics(forceRefresh = false): Promise<ReadinessDiagnosticsSummary> {
    const query = forceRefresh ? "/api/readiness?refresh=1" : "/api/readiness";
    const res = await this.request<{ readiness: ReadinessDiagnosticsSummary }>(query);
    return res.readiness;
  }

  async saveProviderCredential(
    input: ProviderCredentialInput,
    adminPin?: string | null,
  ): Promise<ProviderCredentialSummary> {
    const res = await this.request<{ credential: ProviderCredentialSummary }>("/api/providers/credentials", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return res.credential;
  }

  async listVaultItems(): Promise<VaultItem[]> {
    const res = await this.request<{ items: VaultItem[] }>("/api/vault");
    return res.items ?? [];
  }

  async createVaultItem(input: CreateVaultItemInput, adminPin?: string | null): Promise<VaultItem> {
    const res = await this.request<{ item: VaultItem }>("/api/vault", {
      method: "POST",
      headers: this.adminHeaders(adminPin),
      body: JSON.stringify(input),
    });
    return res.item;
  }

  async deleteVaultItem(vaultId: string, adminPin?: string | null): Promise<boolean> {
    const res = await this.request<{ deleted: boolean }>(`/api/vault/${encodeURIComponent(vaultId)}`, {
      method: "DELETE",
      headers: this.adminHeaders(adminPin),
    });
    return Boolean(res.deleted);
  }
}
