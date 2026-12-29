import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  type AccountSelectionReason,
  type AddArtifactCommentInput,
  type AddIssueCommentInput,
  type Agent,
  type AgentGovernanceDraft,
  type AgentGovernanceDraftSource,
  type AgentMailItem,
  type AgentRuntimePolicy,
  type AgentStatus,
  type AgentWait,
  type Artifact,
  type ArtifactComment,
  type ArtifactCommentStatus,
  type ArtifactVersion,
  type AttachmentRef,
  type AuditLogCategory,
  type AuditLogEntry,
  type AuditLogListQuery,
  type AuditLogListResult,
  type AuthDeviceSession,
  type AuthDeviceStatus,
  type AvatarAccent,
  type BotShape,
  type BrowserProxy,
  type BudgetUtilization,
  type CapabilityGovernanceRecord,
  CapabilityGovernanceRecordSchema,
  type CapabilityKind,
  type Channel,
  type ChannelMessage,
  type ClaimTaskLeaseResult,
  type CreateAgentWaitInput,
  type CreateArtifactInput,
  type CreateBrowserProxyInput,
  type CreateChannelInput,
  type CreateEventTriggerInput,
  type CreateHostedSiteInput,
  type CreateMcpServerInput,
  type CreateMemoryInput,
  type CreateMessagingBridgeInput,
  type CreateProjectInput,
  type CreateProjectIssueInput,
  type CreatePromptTemplateInput,
  type CreateProviderAccountInput,
  type CreateRoutineFlowLinkInput,
  type CreateRoutineInput,
  type CreateVaultItemInput,
  type CreateWebhookInput,
  type CreateWorkflowInput,
  DEFAULT_PERSONAL_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  type EventTrigger,
  type ExecutionSandbox,
  type GoalItem,
  type HeartbeatEvent,
  type HeartbeatEventStatus,
  type HeartbeatEventType,
  type HostedSite,
  type IssueListPage,
  type IssueSummaryStats,
  type KnowledgeSyncConfig,
  KnowledgeSyncConfigSchema,
  type KnowledgeSyncConflict,
  KnowledgeSyncConflictSchema,
  MCP_SECRET_MASK,
  type McpServer,
  type McpToolDescriptor,
  type MeetingNoteRecord,
  type MemoryAccessPreview,
  type MemoryItem,
  type MemoryScope,
  type MemorySearchHit,
  type MemoryType,
  type Message,
  type MessageBlock,
  type MessageRole,
  type MessageStatus,
  type MessagingBridge,
  type PermissionMode,
  type PersonalSettings,
  PersonalSettingsSchema,
  type Project,
  type ProjectIssue,
  type ProjectIssueComment,
  type ProjectStatus,
  type PromptTemplate,
  type ProviderAccount,
  type ProviderCredentialInput,
  type ProviderCredentialSummary,
  type ProviderPoolStrategy,
  type QueueItem,
  type ResolveArtifactCommentInput,
  type RestoreArtifactVersionInput,
  type RevokeMemoryShareInput,
  type RoutineFlowLink,
  type RoutineItem,
  type SendAgentMailInput,
  type ServerSettings,
  ServerSettingsSchema,
  type SetSharedKvInput,
  type SharedKvItem,
  type ShareMemoryInput,
  type TaskLease,
  type TaskLeaseStatus,
  type Thread,
  type ToolCallRecord,
  type TurnCheckpoint,
  type UpdateAgentInput,
  type UpdateArtifactInput,
  type UpdateChannelInput,
  type UpdateEventTriggerInput,
  type UpdateMcpServerInput,
  type UpdateProjectInput,
  type UpdateProjectIssueInput,
  type UpdatePromptTemplateInput,
  type UpdateRoutineInput,
  type UpdateVaultItemInput,
  type UpdateWorkflowInput,
  type UpsertCapabilityGovernanceInput,
  type UsageExportFormat,
  type UsageExportResult,
  type UsageRecord,
  type UsageSummary,
  type VaultItem,
  type WatchdogAlert,
  type WatchdogAlertKind,
  type WatchdogAlertSeverity,
  type WebhookRoute,
  type Workflow,
  type WorkflowRun,
  type WorkflowStepResult,
} from "@sapbot/contracts";
import type { DiscoveredCliAccount } from "../providers/account-discovery.js";
import { computeBudgetUtilization } from "../runtime/budget-guard.js";
import {
  computeLocalSemanticVector,
  type EmbeddingProviderConfig,
  LOCAL_EMBEDDING_DIMS,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_PROVIDER,
  sha256Text,
} from "../services/embedding-service.js";
import {
  findSupersededMemoryCandidate,
  type HybridMemorySearchOptions,
  inferMemoryType,
  isMemoryActive,
  searchMemoriesHybrid as runHybridMemorySearch,
  type StoredMemoryEmbedding,
} from "../services/hybrid-memory-service.js";
import { runTransfer } from "../services/transfer-client.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import { A2ATaskStore } from "./a2a-task-store.js";
import { AccountPoolStore } from "./account-pool-store.js";
import { ArtifactStore, type ListArtifactsFilter } from "./artifact-store.js";
import { AuditStore } from "./audit-store.js";
import { type AuthPasskeyRecord, type AuthPasskeySummary, AuthStore } from "./auth-store.js";
import {
  AutomationStore,
  type OutboundDeliveryRecord,
  type OutboundDeliverySummary,
} from "./automation-store.js";
import { CheckpointStore } from "./checkpoint-store.js";
import { DailyBriefStore } from "./daily-brief-store.js";
import {
  computeAgentGovernanceProfileFingerprint,
  GovernanceDraftStore,
  type SweepTransition,
} from "./governance-draft-store.js";
import { HeartbeatStore } from "./heartbeat-store.js";
import { KnowledgeRagStore } from "./knowledge-rag-store.js";
import { MessagingStore } from "./messaging-store.js";
import { MIGRATIONS } from "./migrations.js";
import { NotificationStore } from "./notification-store.js";
import { type ListIssuesFilter, ProjectIssueStore } from "./project-issue-store.js";
import {
  type AgentMetadata,
  type AgentRow,
  buildSafeFtsQuery,
  type HostedSiteRow,
  isMemoryVisibleInScope,
  type McpServerRow,
  type MeetingNoteRow,
  type MemoryRow,
  mapAgentRow,
  mapHostedSiteRow,
  mapMcpServerRow,
  mapMeetingNoteRow,
  mapMemoryRow,
  mapPromptTemplateRow,
  mapSharedKvRow,
  nowIso,
  type PromptTemplateRow,
  parseJsonArray,
  resolveMemoryOriginMetadata,
  type SharedKvRow,
} from "./row-mappers.js";
import { SwarmAndByoaStore } from "./swarm-store.js";
import { TaskLeaseStore } from "./task-lease-store.js";
import {
  computeTotpCode,
  ENCRYPTED_SECRET_PREFIX,
  VAULT_MASTER_KEY_HEX_SETTING,
  type VaultKeyProtector,
  VaultStore,
} from "./vault-store.js";

export { computeTotpCode, type VaultKeyProtector };

export interface SapBotDatabaseOptions {
  vaultKeyProtector?: VaultKeyProtector;
  vaultKeyFilePath?: string;
}

export interface ConfigImportBatchSkillUndo {
  skillDir: string;
  skillFilePath: string;
  existedBefore: boolean;
  previousContent: string | null;
  dirExistedBefore?: boolean;
  writtenContentHash?: string;
}

export interface ConfigImportBatchAgentUndo {
  id: string;
  workspacePath: string;
  configSignature: string;
  initialWorkspaceFiles: Record<string, string>;
}

export interface ConfigImportBatchEntityUndo {
  id: string;
  configSignature: string;
}

export interface ConfigImportBatchRecord {
  id: string;
  sourceLabel: string;
  appliedAt: string;
  status: "applied" | "rolled_back";
  rolledBackAt: string | null;
  stagedInactiveRoutines: number;
  stagedInactiveMcpServers: number;
  settingsUpdated: boolean;
  personalUpdatedKeys?: string[];
  beforePersonalSettings: PersonalSettings | null;
  afterPersonalSettings?: PersonalSettings | null;
  serverUpdatedKeys?: string[];
  beforeServerSettings: ServerSettings | null;
  afterServerSettings?: ServerSettings | null;
  createdAgentIds: string[];
  createdMcpServerIds: string[];
  createdPromptIds: string[];
  createdRoutineIds: string[];
  createdWorkflowIds: string[];
  createdAgentSnapshots?: ConfigImportBatchAgentUndo[];
  createdMcpSnapshots?: ConfigImportBatchEntityUndo[];
  createdPromptSnapshots?: ConfigImportBatchEntityUndo[];
  createdRoutineSnapshots?: ConfigImportBatchEntityUndo[];
  createdWorkflowSnapshots?: ConfigImportBatchEntityUndo[];
  skillChanges: ConfigImportBatchSkillUndo[];
}

const CONFIG_IMPORT_BATCHES_SETTING = "setup_config_import_batches";
const MAX_STORED_IMPORT_BATCHES = 20;

export class MessageOperationConflict extends Error {
  constructor() {
    super("This operation was already accepted with different data or its message has been removed.");
  }
}

export class SapBotDatabase {
  #db: DatabaseSync;
  #auditStore!: AuditStore;
  #vaultStore!: VaultStore;
  #messagingStore!: MessagingStore;
  #automationStore!: AutomationStore;
  #accountPoolStore!: AccountPoolStore;
  #authStore!: AuthStore;
  #governanceDraftStore!: GovernanceDraftStore;
  #taskLeaseStore!: TaskLeaseStore;
  #projectIssueStore!: ProjectIssueStore;
  #heartbeatStore!: HeartbeatStore;
  #artifactStore!: ArtifactStore;
  #salvagedRawHashes = new Set<string>();
  #checkpointStore!: CheckpointStore;
  #knowledgeRagStore!: KnowledgeRagStore;
  #notificationStore!: NotificationStore;
  #dailyBriefStore!: DailyBriefStore;
  #a2aTaskStore!: A2ATaskStore;
  #swarmStore!: SwarmAndByoaStore;
  #readPool: DatabaseSync[] = [];
  readonly #maxReadPoolSize = 3;
  #isClosing = false;
  readonly path: string;
  readonly #vaultKeyProtector?: VaultKeyProtector;
  readonly #vaultKeyFilePath: string | null;
  #txDepth = 0;

  #withTransaction<T>(fn: () => T): T {
    const isOuter = this.#txDepth === 0;
    const savepoint = `sp_${this.#txDepth}`;
    this.#db.exec(isOuter ? "BEGIN IMMEDIATE;" : `SAVEPOINT ${savepoint};`);
    this.#txDepth += 1;
    try {
      const result = fn();
      this.#db.exec(isOuter ? "COMMIT;" : `RELEASE SAVEPOINT ${savepoint};`);
      return result;
    } catch (error) {
      try {
        this.#db.exec(
          isOuter ? "ROLLBACK;" : `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint};`,
        );
      } catch {
        // Ignore secondary rollback errors
      }
      throw error;
    } finally {
      this.#txDepth -= 1;
    }
  }

  constructor(dbPath: string, options?: SapBotDatabaseOptions) {
    this.path = dbPath;
    this.#vaultKeyProtector = options?.vaultKeyProtector;
    this.#vaultKeyFilePath = options?.vaultKeyFilePath ?? null;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.#db = new DatabaseSync(dbPath);
    this.#initialize();
  }

  #initialize(): void {
    this.#db.exec("PRAGMA journal_mode = WAL;");
    this.#db.exec("PRAGMA synchronous = NORMAL;");
    this.#db.exec("PRAGMA foreign_keys = ON;");
    this.#db.exec("PRAGMA busy_timeout = 5000;");
    this.#db.exec("PRAGMA journal_size_limit = 67108864;");

    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.#db.prepare("SELECT version FROM schema_migrations").all() as Array<{
      version: number;
    }>;
    const applied = new Set(appliedRows.map((row) => row.version));
    const maxKnownVersion = MIGRATIONS.reduce((max, migration) => Math.max(max, migration.version), 0);
    const maxAppliedVersion = appliedRows.reduce((max, row) => Math.max(max, row.version), 0);
    if (maxAppliedVersion > maxKnownVersion) {
      throw new Error(
        `Database schema version ${maxAppliedVersion} is newer than this SapBot build supports (${maxKnownVersion}). Upgrade the server image instead of rolling back to an older release.`,
      );
    }

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.#withTransaction(() => {
        this.#db.exec(migration.sql);
        migration.run?.(this.#db);
        this.#db
          .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, nowIso());
      });
    }

    const withTx = <T>(fn: () => T) => this.#withTransaction(fn);
    this.#auditStore = new AuditStore(this.#db);
    this.#vaultStore = new VaultStore(this.#db, {
      dbPath: this.path,
      vaultKeyProtector: this.#vaultKeyProtector,
      vaultKeyFilePath: this.#vaultKeyFilePath,
      getSetting: (key) => this.getSetting(key),
      setSetting: (key, value) => this.setSetting(key, value),
      deleteSetting: (key) => this.#deleteSetting(key),
    });
    this.#messagingStore = new MessagingStore(this.#db, withTx);
    this.#automationStore = new AutomationStore(this.#db, withTx, {
      vault: this.#vaultStore,
      getTimezone: () => this.getServerSettings().timezone,
      hasAgent: (agentId) => Boolean(this.getAgent(agentId)),
      getThread: (threadId) => this.#messagingStore.getThread(threadId),
      createThread: (agentId, title) => this.#messagingStore.createThread(agentId, title),
    });
    this.#accountPoolStore = new AccountPoolStore(this.#db, withTx, this.#vaultStore);
    this.#authStore = new AuthStore(this.#db, this.#vaultStore);
    this.#governanceDraftStore = new GovernanceDraftStore(this.#db, withTx);
    this.#taskLeaseStore = new TaskLeaseStore(this.#db, withTx);
    this.#knowledgeRagStore = new KnowledgeRagStore(this.#db, withTx);
    this.#notificationStore = new NotificationStore(this.#db, {
      getSetting: (key) => this.getSetting(key),
      setSetting: (key, value) => this.setSetting(key, value),
    });
    this.#dailyBriefStore = new DailyBriefStore(this.#db, {
      getSetting: (key) => this.getSetting(key),
      setSetting: (key, value) => this.setSetting(key, value),
    });
    this.#a2aTaskStore = new A2ATaskStore(this.#db);
    this.#swarmStore = new SwarmAndByoaStore(this.#db, withTx, this.#vaultStore);
    this.#projectIssueStore = new ProjectIssueStore(this.#db, withTx);
    this.#heartbeatStore = new HeartbeatStore(this.#db);
    this.#artifactStore = new ArtifactStore(this.#db, withTx);
    this.#checkpointStore = new CheckpointStore(this.#db, withTx);
    this.#ensureWave3CoordinationSchema();

    const integrity = this.#db.prepare("PRAGMA quick_check;").get() as Record<string, unknown> | undefined;
    const result = integrity ? Object.values(integrity)[0] : undefined;
    if (result !== "ok") {
      throw new Error(`SQLite integrity check failed: ${String(result)}`);
    }

    this.#ensureDefaultPromptTemplates();
    this.#migrateLegacyPlaintextSecrets();
  }

  #deleteSetting(key: string): void {
    this.#db.prepare("DELETE FROM settings WHERE key = ?").run(key);
  }

  #ensureWave3CoordinationSchema(): void {
    this.#taskLeaseStore.ensureSchema();
  }

  #assertValidParentAgent(agentId: string, candidateParentId: string | null | undefined): void {
    const parentId = candidateParentId?.trim() || null;
    if (!parentId) return;
    if (parentId === agentId) {
      throw new Error("An agent cannot report to itself.");
    }
    const allAgents = new Map(this.listAgents().map((a) => [a.id, a]));
    if (!allAgents.has(parentId)) {
      throw new Error(`Parent agent not found: ${parentId}`);
    }
    const visited = new Set<string>([agentId]);
    let cursor: string | null = parentId;
    while (cursor) {
      if (visited.has(cursor)) {
        throw new Error("Organization hierarchy cycle detected in parentAgentId assignment.");
      }
      visited.add(cursor);
      cursor = allAgents.get(cursor)?.parentAgentId ?? null;
    }
  }

  #migrateLegacyPlaintextSecrets(): void {
    const hasLegacyHexKey = Boolean(this.getSetting(VAULT_MASTER_KEY_HEX_SETTING));
    if (hasLegacyHexKey || this.#vaultStore.needsKeySealUpgrade()) {
      this.#vaultStore.getMasterKey();
    }

    const legacyCreds = this.#db
      .prepare(
        `SELECT provider_id, api_key FROM provider_credentials
         WHERE api_key IS NOT NULL AND api_key != '' AND api_key NOT LIKE ?`,
      )
      .all(`${ENCRYPTED_SECRET_PREFIX}%`) as Array<{ provider_id: string; api_key: string }>;

    const legacyBridges = this.#db
      .prepare(
        `SELECT id, bot_token FROM messaging_bridges
         WHERE bot_token IS NOT NULL AND bot_token != '' AND bot_token NOT LIKE ?`,
      )
      .all(`${ENCRYPTED_SECRET_PREFIX}%`) as Array<{ id: string; bot_token: string }>;

    const legacyWebhooks = this.#db
      .prepare("SELECT id, secret FROM webhooks WHERE secret != '' AND secret NOT LIKE ?")
      .all(`${ENCRYPTED_SECRET_PREFIX}%`) as Array<{ id: string; secret: string }>;

    if (legacyCreds.length === 0 && legacyBridges.length === 0 && legacyWebhooks.length === 0) {
      return;
    }

    this.#withTransaction(() => {
      const updateCred = this.#db.prepare(
        "UPDATE provider_credentials SET api_key = ? WHERE provider_id = ?",
      );
      for (const row of legacyCreds) {
        updateCred.run(this.#vaultStore.encryptColumnSecret(row.api_key), row.provider_id);
      }

      const updateBridge = this.#db.prepare("UPDATE messaging_bridges SET bot_token = ? WHERE id = ?");
      for (const row of legacyBridges) {
        updateBridge.run(this.#vaultStore.encryptColumnSecret(row.bot_token), row.id);
      }

      const updateWebhook = this.#db.prepare("UPDATE webhooks SET secret = ? WHERE id = ?");
      for (const row of legacyWebhooks) {
        updateWebhook.run(this.#vaultStore.encryptColumnSecret(row.secret) ?? row.secret, row.id);
      }
    });
  }

  #ensureDefaultPromptTemplates(): void {
    if (this.getSetting("prompt_templates_seeded") === "1") return;
    const builtins: Array<CreatePromptTemplateInput & { category: "builtin" }> = [
      {
        command: "summarize",
        title: "Summarize Conversation",
        description: "Summarize decisions, open questions, and next steps concisely.",
        content:
          "Summarize the key decisions, open questions, and concrete next steps from our current work cleanly in bullet points.",
        category: "builtin",
      },
      {
        command: "review",
        title: "Code Review",
        description: "Audit changes for bugs, edge cases, security risks, and style.",
        content:
          "Review the referenced files or recent changes carefully for correctness bugs, edge cases, security risks, and code quality.",
        category: "builtin",
      },
      {
        command: "explain",
        title: "Explain Code",
        description: "Walk through architecture, data flow, and assumptions.",
        content:
          "Explain how this code works step-by-step, including its key data flow, state invariants, assumptions, and potential gotchas.",
        category: "builtin",
      },
      {
        command: "fix",
        title: "Investigate & Fix Bug",
        description: "Find root cause, implement minimal fix, and verify.",
        content:
          "Investigate the root cause of the issue described below, implement a clean minimal fix, and verify it with tests or checks.",
        category: "builtin",
      },
      {
        command: "test",
        title: "Write Tests",
        description: "Add unit and edge-case tests matching project conventions.",
        content:
          "Design and write focused tests covering happy paths, boundary conditions, and error cases for the current module.",
        category: "builtin",
      },
      {
        command: "commit",
        title: "Draft Commit Message",
        description: "Write a Conventional Commit title and summary.",
        content:
          "Draft a crisp Conventional Commit title (`feat:`, `fix:`, etc.) and concise bulleted changelog based on our completed edits.",
        category: "builtin",
      },
    ];

    const now = nowIso();
    const stmt = this.#db.prepare(
      `INSERT OR IGNORE INTO prompt_templates (id, command, title, description, content, category, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const tpl of builtins) {
      stmt.run(randomUUID(), tpl.command, tpl.title, tpl.description, tpl.content, tpl.category, now, now);
    }
    this.setSetting("prompt_templates_seeded", "1");
  }

  #closeReadPool(): void {
    const pooled = this.#readPool.splice(0, this.#readPool.length);
    for (const reader of pooled) {
      try {
        reader.close();
      } catch {
        // Ignore close errors on pooled read connections
      }
    }
  }

  /**
   * Executes a read-only analytical query on a separate SQLite WAL reader connection
   * (pooled, bounded, query_only) so long reads do not block on `#db` write transactions.
   * Safely falls back to `#db` for `:memory:` databases or readOnly open fallback.
   */
  withLongRead<T>(fn: (readDb: DatabaseSync, meta: { usedSideReader: boolean }) => T): T {
    if (this.#isClosing || this.path === ":memory:" || this.path.startsWith("file::memory:")) {
      return fn(this.#db, { usedSideReader: false });
    }

    let reader = this.#readPool.pop();
    if (!reader) {
      try {
        reader = new DatabaseSync(this.path, { readOnly: true });
        reader.exec("PRAGMA busy_timeout = 3000;");
        reader.exec("PRAGMA query_only = ON;");
      } catch {
        return fn(this.#db, { usedSideReader: false });
      }
    }

    try {
      return fn(reader, { usedSideReader: true });
    } finally {
      if (!this.#isClosing && this.#readPool.length < this.#maxReadPoolSize) {
        this.#readPool.push(reader);
      } else {
        try {
          reader.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  }

  checkpointWal(): void {
    try {
      this.#db.exec("PRAGMA wal_checkpoint(PASSIVE);");
      this.#db.exec("PRAGMA optimize;");
    } catch {
      // Best-effort during periodic maintenance.
    }
  }

  close(): void {
    this.#isClosing = true;
    this.#closeReadPool();
    try {
      this.#db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Ignore checkpoint failures on already-closed or in-memory databases.
    }
    try {
      this.#db.close();
    } catch {
      // Ignore if already closed
    }
  }

  /** Reopens the SQLite database file and reloads the vault master key after an on-disk portable backup restore. */
  reload(): void {
    this.#closeReadPool();
    try {
      this.#db.close();
    } catch {
      // Ignore if already closed
    }
    this.#isClosing = false;
    this.#txDepth = 0;
    this.#db = new DatabaseSync(this.path);
    this.#initialize();
  }

  /** Marks interrupted streaming messages, running queue items, and active workflow/routine runs safely on startup. */
  recoverInterruptedState(): void {
    const now = nowIso();
    this.#withTransaction(() => {
      // These executions are owned by the local orchestrator. Leave submitted requests
      // and separately managed external agents alone. Never replay an uncertain effect.
      const reason = "Host stopped during execution. Verify results before retrying.";
      const interrupted = this.#db
        .prepare(`
        SELECT m.channel_id, d.message_id, d.stage, COALESCE(a.name, d.agent_id) AS name
        FROM channel_dispatches d JOIN channel_messages m ON m.id=d.message_id
        LEFT JOIN agents a ON a.id=d.agent_id ORDER BY d.rowid
      `)
        .all() as Array<{ channel_id: string; message_id: string; name: string; stage: string }>;
      for (const row of interrupted) {
        this.createChannelMessage({
          channelId: row.channel_id,
          replyToId: row.message_id,
          senderType: "system",
          senderId: "system",
          senderName: "System",
          content: `${row.name} was interrupted (${row.stage}). ${reason}`,
        });
      }
      this.#db.exec("DELETE FROM channel_dispatches");
      this.#db
        .prepare(
          "UPDATE swarm_workers SET status='failed', error=?, completed_at=? WHERE status IN ('queued','running')",
        )
        .run(reason, now);
      this.#db
        .prepare(
          "UPDATE swarm_sessions SET status='failed', summary=?, completed_at=? WHERE status='running'",
        )
        .run(reason, now);
      this.#db
        .prepare(
          "UPDATE a2a_tasks SET state='failed', status_message=?, status_timestamp=?, updated_at=? WHERE state='working' AND agent_id IN (SELECT id FROM agents)",
        )
        .run(reason, now, now);
      this.#db.prepare("UPDATE agents SET status = 'idle', updated_at = ? WHERE status = 'running'").run(now);
      this.#db
        .prepare(
          "UPDATE messages SET status = 'interrupted', error_message = COALESCE(error_message, 'Interrupted when SapBot exited.'), updated_at = ? WHERE status = 'streaming'",
        )
        .run(now);
      this.#db
        .prepare("UPDATE message_queue SET status = 'failed', completed_at = ? WHERE status = 'running'")
        .run(now);
    });
    this.#automationStore.recoverInterruptedAutomations();
    this.#taskLeaseStore.releaseAllClaimedOnBoot();
    this.pruneCompletedTransientRows();
  }

  /**
   * Prunes old terminal transient rows (`message_queue` and `outbound_deliveries`)
   * older than `maxAgeDays` while always preserving at least `keepRecent` most recent terminal rows.
   */
  pruneCompletedTransientRows(
    maxAgeDays = 7,
    keepRecent = 500,
  ): {
    queueDeleted: number;
    deliveriesDeleted: number;
    usageDeleted: number;
    workflowRunsDeleted: number;
    mailboxDeleted: number;
    waitsDeleted: number;
    auditLogsDeleted: number;
    heartbeatEventsDeleted: number;
    watchdogAlertsDeleted: number;
    clientReceiptsDeleted: number;
    swarmSessionsDeleted: number;
    governanceDraftsDeleted: number;
  } {
    const cutoffIso = new Date(Date.now() - Math.max(1, maxAgeDays) * 86_400_000).toISOString();
    const longCutoffIso = new Date(Date.now() - Math.max(30, maxAgeDays) * 86_400_000).toISOString();
    const usageCutoffIso = new Date(Date.now() - Math.max(90, maxAgeDays) * 86_400_000).toISOString();
    const keep = Math.max(0, Math.floor(keepRecent));
    const keepUsage = Math.max(keep, 5000);
    return this.#withTransaction(() => {
      this.#taskLeaseStore.pruneOldLeases(longCutoffIso);
      const queueRes = this.#db
        .prepare(
          `DELETE FROM message_queue
           WHERE status IN ('completed', 'failed', 'cancelled')
             AND COALESCE(completed_at, created_at) < ?
             AND id NOT IN (
               SELECT id FROM message_queue
               WHERE status IN ('completed', 'failed', 'cancelled')
               ORDER BY COALESCE(completed_at, created_at) DESC
               LIMIT ?
             )`,
        )
        .run(cutoffIso, keep);
      const deliveriesRes = this.#db
        .prepare(
          `DELETE FROM outbound_deliveries
           WHERE status IN ('delivered', 'failed')
             AND updated_at < ?
             AND id NOT IN (
               SELECT id FROM outbound_deliveries
               WHERE status IN ('delivered', 'failed')
               ORDER BY updated_at DESC
               LIMIT ?
             )`,
        )
        .run(cutoffIso, keep);
      const usageRes = this.#db
        .prepare(
          `DELETE FROM usage_events
           WHERE created_at < ?
             AND id NOT IN (
               SELECT id FROM usage_events
               ORDER BY created_at DESC
               LIMIT ?
             )`,
        )
        .run(usageCutoffIso, keepUsage);
      const workflowRunsRes = this.#db
        .prepare(
          `DELETE FROM workflow_runs
           WHERE status IN ('completed', 'failed')
             AND COALESCE(completed_at, started_at) < ?
             AND id NOT IN (
               SELECT id FROM workflow_runs
               WHERE status IN ('completed', 'failed')
               ORDER BY COALESCE(completed_at, started_at) DESC
               LIMIT ?
             )`,
        )
        .run(longCutoffIso, keep);
      const mailboxRes = this.#db
        .prepare(
          `DELETE FROM agent_mailbox
           WHERE status IN ('delivered', 'completed')
             AND created_at < ?
             AND id NOT IN (
               SELECT id FROM agent_mailbox
               WHERE status IN ('delivered', 'completed')
               ORDER BY created_at DESC
               LIMIT ?
             )`,
        )
        .run(longCutoffIso, keep);
      const waitsRes = this.#db
        .prepare(
          `DELETE FROM agent_waits
           WHERE status IN ('woken', 'closed', 'cancelled')
             AND COALESCE(woken_at, created_at) < ?
             AND id NOT IN (
               SELECT id FROM agent_waits
               WHERE status IN ('woken', 'closed', 'cancelled')
               ORDER BY COALESCE(woken_at, created_at) DESC
               LIMIT ?
             )`,
        )
        .run(longCutoffIso, keep);
      const auditLogsDeleted = this.#auditStore.prune(Math.max(90, maxAgeDays), 5000);
      const heartbeatRes = this.#db
        .prepare(
          `DELETE FROM heartbeat_events
           WHERE created_at < ?
             AND id NOT IN (
               SELECT id FROM heartbeat_events
               ORDER BY created_at DESC
               LIMIT ?
             )`,
        )
        .run(longCutoffIso, keep);
      const watchdogRes = this.#db
        .prepare(
          `DELETE FROM watchdog_alerts
           WHERE resolved_at IS NOT NULL
             AND resolved_at < ?
             AND id NOT IN (
               SELECT id FROM watchdog_alerts
               WHERE resolved_at IS NOT NULL
               ORDER BY resolved_at DESC
               LIMIT ?
             )`,
        )
        .run(longCutoffIso, keep);
      const receiptsRes = this.#db
        .prepare(
          `DELETE FROM client_message_receipts
           WHERE operation_id NOT IN (
             SELECT operation_id FROM client_message_receipts
             ORDER BY rowid DESC
             LIMIT ?
           )
           AND (
             message_id IS NULL
             OR message_id IN (SELECT id FROM messages WHERE created_at < ?)
           )`,
        )
        .run(keep, longCutoffIso);
      const swarmRes = this.#db
        .prepare(
          `DELETE FROM swarm_sessions
           WHERE status != 'running'
             AND COALESCE(completed_at, created_at) < ?
             AND id NOT IN (
               SELECT id FROM swarm_sessions
               WHERE status != 'running'
               ORDER BY COALESCE(completed_at, created_at) DESC
               LIMIT ?
             )`,
        )
        .run(longCutoffIso, keep);
      const draftsRes = this.#db
        .prepare(
          `DELETE FROM agent_governance_drafts
           WHERE (
             status != 'pending'
             OR expires_at < ?
           )
             AND COALESCE(resolved_at, expires_at, created_at) < ?
             AND id NOT IN (
               SELECT id FROM agent_governance_drafts
               WHERE status != 'pending' OR expires_at < ?
               ORDER BY COALESCE(resolved_at, expires_at, created_at) DESC
               LIMIT ?
             )`,
        )
        .run(new Date().toISOString(), longCutoffIso, new Date().toISOString(), keep);
      return {
        queueDeleted: Number(queueRes.changes ?? 0),
        deliveriesDeleted: Number(deliveriesRes.changes ?? 0),
        usageDeleted: Number(usageRes.changes ?? 0),
        workflowRunsDeleted: Number(workflowRunsRes.changes ?? 0),
        mailboxDeleted: Number(mailboxRes.changes ?? 0),
        waitsDeleted: Number(waitsRes.changes ?? 0),
        auditLogsDeleted,
        heartbeatEventsDeleted: Number(heartbeatRes.changes ?? 0),
        watchdogAlertsDeleted: Number(watchdogRes.changes ?? 0),
        clientReceiptsDeleted: Number(receiptsRes.changes ?? 0),
        swarmSessionsDeleted: Number(swarmRes.changes ?? 0),
        governanceDraftsDeleted: Number(draftsRes.changes ?? 0),
      };
    });
  }

  // ---- Settings & Audit Logs ----

  getSetting(key: string): string | null {
    const row = this.#db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string): void {
    this.#db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, nowIso());
  }

  #salvageSettings<T extends Record<string, unknown>>(params: {
    settingKey: "personal_settings" | "server_settings";
    raw: string;
    schema: {
      parse: (v: unknown) => T;
      shape: Record<string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }>;
    };
    defaults: T;
  }): T {
    const { settingKey, raw, schema, defaults } = params;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.#backupCorruptSettingOnce(settingKey, raw, "Invalid JSON syntax");
      return defaults;
    }

    try {
      return schema.parse(parsed);
    } catch {
      const invalidKeys: string[] = [];
      const salvaged: Record<string, unknown> = { ...defaults };
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        for (const [fieldKey, fieldSchema] of Object.entries(schema.shape)) {
          if (!(fieldKey in record)) continue;
          const res = fieldSchema.safeParse(record[fieldKey]);
          if (res.success) {
            salvaged[fieldKey] = res.data;
          } else {
            invalidKeys.push(fieldKey);
          }
        }
      }
      this.#backupCorruptSettingOnce(
        settingKey,
        raw,
        invalidKeys.length > 0
          ? `Salvaged valid fields; reset invalid key(s): ${invalidKeys.join(", ")}`
          : "Root payload failed schema validation; fell back to defaults",
      );
      try {
        return schema.parse(salvaged);
      } catch {
        return defaults;
      }
    }
  }

  #backupCorruptSettingOnce(settingKey: string, raw: string, detail: string): void {
    const fingerprint = `${settingKey}:${raw.length}:${raw.slice(0, 64)}`;
    if (this.#salvagedRawHashes.has(fingerprint)) return;
    this.#salvagedRawHashes.add(fingerprint);
    try {
      this.setSetting(`${settingKey}_corrupt_backup`, raw);
      this.setSetting(`${settingKey}_corrupt_backup_at`, nowIso());
      this.#auditStore?.append({
        actor: "system",
        category: "security",
        action: "settings.salvage",
        detail: `${settingKey}: ${detail}. Raw backup stored under ${settingKey}_corrupt_backup.`,
      });
    } catch {
      // Never block settings read on backup/audit write failure
    }
  }

  getPersonalSettings(): PersonalSettings {
    const raw = this.getSetting("personal_settings");
    if (!raw) return DEFAULT_PERSONAL_SETTINGS;
    return this.#salvageSettings({
      settingKey: "personal_settings",
      raw,
      schema: PersonalSettingsSchema as unknown as {
        parse: (v: unknown) => PersonalSettings;
        shape: Record<string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }>;
      },
      defaults: DEFAULT_PERSONAL_SETTINGS,
    });
  }

  updatePersonalSettings(patch: Partial<PersonalSettings>): PersonalSettings {
    const merged = PersonalSettingsSchema.parse({
      ...this.getPersonalSettings(),
      ...patch,
    });
    this.setSetting("personal_settings", JSON.stringify(merged));
    return merged;
  }

  getServerSettings(): ServerSettings {
    const raw = this.getSetting("server_settings");
    const base = raw
      ? this.#salvageSettings({
          settingKey: "server_settings",
          raw,
          schema: ServerSettingsSchema as unknown as {
            parse: (v: unknown) => ServerSettings;
            shape: Record<string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }>;
          },
          defaults: DEFAULT_SERVER_SETTINGS,
        })
      : DEFAULT_SERVER_SETTINGS;
    return {
      ...base,
      auditLogs: this.#auditStore.list({ limit: 200 }).logs,
    };
  }

  updateServerSettings(patch: Partial<ServerSettings>): ServerSettings {
    const previous = this.getServerSettings();
    const merged = ServerSettingsSchema.parse({
      ...previous,
      ...patch,
    });
    const { auditLogs: _omitAuditLogs, ...persisted } = merged;
    this.setSetting("server_settings", JSON.stringify(persisted));
    if (previous.timezone !== merged.timezone) {
      this.#automationStore.rescheduleEnabledRoutines();
    }
    return {
      ...merged,
      auditLogs: this.#auditStore.list({ limit: 200 }).logs,
    };
  }

  appendAuditLog(entry: {
    actor: string;
    category: AuditLogCategory;
    action: string;
    detail: string;
  }): AuditLogEntry {
    return this.#auditStore.append(entry);
  }

  listAuditLogs(options?: AuditLogListQuery): AuditLogListResult {
    return this.#auditStore.list(options);
  }

  clearAuditLogs(actor = "Owner"): number {
    return this.#auditStore.clear(actor);
  }

  // ---- Agents ----

  listAgents(): Agent[] {
    const rows = this.#db
      .prepare("SELECT * FROM agents ORDER BY created_at ASC")
      .all() as unknown as AgentRow[];
    return rows.map(mapAgentRow);
  }

  getAgent(id: string): Agent | null {
    const row = this.#db.prepare("SELECT * FROM agents WHERE id = ?").get(id) as AgentRow | undefined;
    return row ? mapAgentRow(row) : null;
  }

  getOrCreateEnvironmentId(): string {
    const existing = this.getSetting("environment_id")?.trim();
    if (existing) {
      return existing;
    }
    const created = randomUUID();
    this.setSetting("environment_id", created);
    return created;
  }

  /**
   * Backfills `workspace_rel_path` for agents inside `workspaceManager.baseRoot` and
   * automatically re-homes agent workspaces and stored attachment paths when the database
   * is moved between macOS and Linux VPS environments.
   */
  reconcilePortablePaths(workspaceManager: WorkspaceManager): {
    relocatedAgents: number;
    relocatedAttachments: number;
  } {
    let relocatedAgents = 0;
    let relocatedAttachments = 0;

    this.#withTransaction(() => {
      const agentRows = this.#db
        .prepare("SELECT id, workspace_path, workspace_rel_path FROM agents")
        .all() as Array<{ id: string; workspace_path: string; workspace_rel_path: string | null }>;

      const updateAgentStmt = this.#db.prepare(
        "UPDATE agents SET workspace_path = ?, workspace_rel_path = ? WHERE id = ?",
      );
      for (const row of agentRows) {
        const resolved = workspaceManager.resolvePortableWorkspacePath(
          row.workspace_path,
          row.workspace_rel_path,
          true,
        );
        const nextRel = resolved.relPath ?? row.workspace_rel_path ?? null;
        if (resolved.relocated || nextRel !== (row.workspace_rel_path ?? null)) {
          updateAgentStmt.run(resolved.resolvedPath, nextRel, row.id);
          if (resolved.relocated) {
            relocatedAgents += 1;
          }
        }
      }

      const rehomeAttachmentRows = (table: "messages" | "message_queue" | "channel_messages") => {
        const rows = this.#db
          .prepare(
            `SELECT id, attachments_json FROM ${table} WHERE attachments_json != '[]' AND attachments_json != ''`,
          )
          .all() as Array<{ id: string; attachments_json: string }>;
        const updateStmt = this.#db.prepare(`UPDATE ${table} SET attachments_json = ? WHERE id = ?`);
        for (const row of rows) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(row.attachments_json);
          } catch {
            continue;
          }
          if (!Array.isArray(parsed) || parsed.length === 0) continue;
          let changed = false;
          const updated = parsed.map((item) => {
            if (!item || typeof item !== "object" || typeof (item as { path?: unknown }).path !== "string") {
              return item;
            }
            const att = item as { path: string };
            const nextPath = workspaceManager.resolvePortableAttachmentPath(att.path);
            if (nextPath !== att.path) {
              changed = true;
              relocatedAttachments += 1;
              return { ...att, path: nextPath };
            }
            return item;
          });
          if (changed) {
            updateStmt.run(JSON.stringify(updated), row.id);
          }
        }
      };

      rehomeAttachmentRows("messages");
      rehomeAttachmentRows("message_queue");
      rehomeAttachmentRows("channel_messages");
    });

    return { relocatedAgents, relocatedAttachments };
  }

  createAgent(params: {
    id?: string;
    name: string;
    role: string;
    description?: string;
    accent: AvatarAccent;
    avatarShape?: BotShape;
    chatColor?: string | null;
    chatColorLight?: string | null;
    providerId?: string;
    model: string;
    reasoningEffort?: Agent["reasoningEffort"];
    systemPrompt: string;
    mandatePolicy?: string;
    systemPromptLocked?: boolean;
    workspacePath: string;
    workspaceRelPath?: string | null;
    permissionMode: PermissionMode;
    crossAgentActivityAccess?: Agent["crossAgentActivityAccess"];
    executionSandbox?: ExecutionSandbox;
    allowedFolders?: string[];
    excludedFolders?: string[];
    customCommand?: string | null;
    preferredAccountId?: string | null;
    dailyBudgetUsd?: number;
    monthlyBudgetUsd?: number;
    budgetWarnPercent?: number;
    budgetHardStopEnabled?: boolean;
    parentAgentId?: string | null;
    goals?: GoalItem[];
    runtimePolicy?: AgentRuntimePolicy;
  }): { agent: Agent; defaultThread: Thread } {
    const id = params.id ?? randomUUID();
    this.#assertValidParentAgent(id, params.parentAgentId);
    const providerId = params.providerId?.trim() || this.getServerSettings().defaultProviderId;
    const threadId = randomUUID();
    const now = nowIso();
    const initialMeta: AgentMetadata = {
      ...(params.description ? { description: params.description } : {}),
      ...(params.preferredAccountId ? { preferredAccountId: params.preferredAccountId } : {}),
      ...(params.reasoningEffort ? { reasoningEffort: params.reasoningEffort } : {}),
      ...(params.avatarShape ? { avatarShape: params.avatarShape } : {}),
      ...(params.chatColor !== undefined ? { chatColor: params.chatColor } : {}),
      ...(params.chatColorLight !== undefined ? { chatColorLight: params.chatColorLight } : {}),
      ...(params.executionSandbox ? { executionSandbox: params.executionSandbox } : {}),
      ...(params.crossAgentActivityAccess
        ? { crossAgentActivityAccess: params.crossAgentActivityAccess }
        : {}),
      ...(params.allowedFolders ? { allowedFolders: params.allowedFolders } : {}),
      ...(params.excludedFolders ? { excludedFolders: params.excludedFolders } : {}),
      ...(params.mandatePolicy !== undefined ? { mandatePolicy: params.mandatePolicy } : {}),
      ...(params.systemPromptLocked !== undefined ? { systemPromptLocked: params.systemPromptLocked } : {}),
      ...(params.dailyBudgetUsd !== undefined ? { dailyBudgetUsd: params.dailyBudgetUsd } : {}),
      ...(params.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: params.monthlyBudgetUsd } : {}),
      ...(params.budgetWarnPercent !== undefined ? { budgetWarnPercent: params.budgetWarnPercent } : {}),
      ...(params.budgetHardStopEnabled !== undefined
        ? { budgetHardStopEnabled: params.budgetHardStopEnabled }
        : {}),
      ...(params.parentAgentId !== undefined ? { parentAgentId: params.parentAgentId } : {}),
      ...(params.goals !== undefined ? { goals: params.goals } : {}),
      ...(params.runtimePolicy !== undefined ? { runtimePolicy: params.runtimePolicy } : {}),
    };

    this.#withTransaction(() => {
      this.#db
        .prepare(
          `INSERT INTO agents (
            id, name, role, accent, provider_id, model, system_prompt,
            workspace_path, workspace_rel_path, permission_mode, status, active_thread_id, custom_command, metadata_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.name,
          params.role,
          params.accent,
          providerId,
          params.model,
          params.systemPrompt,
          params.workspacePath,
          params.workspaceRelPath ?? null,
          params.permissionMode,
          threadId,
          params.customCommand ?? null,
          JSON.stringify(initialMeta),
          now,
          now,
        );

      this.#db
        .prepare("INSERT INTO threads (id, agent_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run(threadId, id, "Main Thread", now, now);
    });

    const agent = this.getAgent(id);
    const thread = this.getThread(threadId);
    if (!agent || !thread) {
      throw new Error("Failed to read newly created agent.");
    }
    return { agent, defaultThread: thread };
  }

  updateAgent(input: UpdateAgentInput): Agent {
    const existing = this.getAgent(input.id);
    if (!existing) {
      throw new Error(`Agent not found: ${input.id}`);
    }
    if (input.parentAgentId !== undefined) {
      this.#assertValidParentAgent(input.id, input.parentAgentId);
    }

    const sets: string[] = [];
    const values: SQLInputValue[] = [];
    const assign = (col: string, val: SQLInputValue) => {
      sets.push(`${col} = ?`);
      values.push(val);
    };

    if (input.name !== undefined) assign("name", input.name);
    if (input.role !== undefined) assign("role", input.role);
    if (input.accent !== undefined) assign("accent", input.accent);
    if (input.providerId !== undefined) assign("provider_id", input.providerId);
    if (input.model !== undefined) assign("model", input.model);
    if (input.systemPrompt !== undefined) assign("system_prompt", input.systemPrompt);
    if (input.permissionMode !== undefined) assign("permission_mode", input.permissionMode);
    if (input.customCommand !== undefined) assign("custom_command", input.customCommand);

    const metadata: AgentMetadata = {
      description: input.description !== undefined ? input.description : existing.description,
      preferredAccountId:
        input.preferredAccountId !== undefined ? input.preferredAccountId : existing.preferredAccountId,
      reasoningEffort: input.reasoningEffort ?? existing.reasoningEffort,
      fastMode: input.fastMode ?? existing.fastMode,
      ultrafast: input.ultrafast ?? existing.ultrafast,
      avatarShape: input.avatarShape ?? existing.avatarShape,
      chatColor: input.chatColor !== undefined ? input.chatColor : existing.chatColor,
      chatColorLight: input.chatColorLight !== undefined ? input.chatColorLight : existing.chatColorLight,
      computerUse: input.computerUse ?? existing.computerUse,
      allowAutomation: input.allowAutomation ?? existing.allowAutomation,
      allowNewChat: input.allowNewChat ?? existing.allowNewChat,
      quickAcknowledgement: input.quickAcknowledgement ?? existing.quickAcknowledgement,
      busyMessageMode: input.busyMessageMode ?? existing.busyMessageMode,
      browserProfile: input.browserProfile ?? existing.browserProfile,
      notificationLevel: input.notificationLevel ?? existing.notificationLevel,
      backupModels: input.backupModels ?? existing.backupModels,
      backupModelsAutomatic: input.backupModelsAutomatic ?? existing.backupModelsAutomatic,
      allowedFolders: input.allowedFolders ?? existing.allowedFolders,
      excludedFolders: input.excludedFolders ?? existing.excludedFolders,
      pinned: input.pinned ?? existing.pinned,
      hidden: input.hidden ?? existing.hidden,
      muted: input.muted ?? existing.muted,
      maxTurnsPerHour: input.maxTurnsPerHour ?? existing.maxTurnsPerHour,
      dailyBudgetUsd: input.dailyBudgetUsd ?? existing.dailyBudgetUsd,
      monthlyBudgetUsd: input.monthlyBudgetUsd ?? existing.monthlyBudgetUsd,
      budgetWarnPercent: input.budgetWarnPercent ?? existing.budgetWarnPercent,
      budgetHardStopEnabled: input.budgetHardStopEnabled ?? existing.budgetHardStopEnabled,
      parentAgentId: input.parentAgentId !== undefined ? input.parentAgentId : existing.parentAgentId,
      goals: input.goals !== undefined ? input.goals : existing.goals,
      executionSandbox: input.executionSandbox ?? existing.executionSandbox,
      crossAgentActivityAccess: input.crossAgentActivityAccess ?? existing.crossAgentActivityAccess,
      mandatePolicy: input.mandatePolicy !== undefined ? input.mandatePolicy : existing.mandatePolicy,
      systemPromptLocked:
        input.systemPromptLocked !== undefined ? input.systemPromptLocked : existing.systemPromptLocked,
      runtimePolicy: input.runtimePolicy !== undefined ? input.runtimePolicy : existing.runtimePolicy,
    };
    assign("metadata_json", JSON.stringify(metadata));

    assign("updated_at", nowIso());
    values.push(input.id);

    this.#db.prepare(`UPDATE agents SET ${sets.join(", ")} WHERE id = ?`).run(...values);
    const updated = this.getAgent(input.id);
    if (!updated) throw new Error(`Agent disappeared: ${input.id}`);
    return updated;
  }

  duplicateAgent(
    agentId: string,
    newWorkspacePath: string,
    newWorkspaceRelPath?: string | null,
  ): { agent: Agent; defaultThread: Thread } {
    const source = this.getAgent(agentId);
    if (!source) throw new Error(`Agent not found: ${agentId}`);
    return this.#withTransaction(() => {
      const created = this.createAgent({
        name: `${source.name} Copy`,
        role: source.role,
        description: source.description,
        accent: source.accent,
        providerId: source.providerId,
        model: source.model,
        systemPrompt: source.systemPrompt,
        workspacePath: newWorkspacePath,
        workspaceRelPath: newWorkspaceRelPath ?? null,
        permissionMode: source.permissionMode,
        crossAgentActivityAccess: source.crossAgentActivityAccess,
        executionSandbox: source.executionSandbox,
        customCommand: source.customCommand,
      });
      const updated = this.updateAgent({
        id: created.agent.id,
        preferredAccountId: source.preferredAccountId,
        reasoningEffort: source.reasoningEffort,
        fastMode: source.fastMode,
        ultrafast: source.ultrafast,
        avatarShape: source.avatarShape,
        chatColor: source.chatColor,
        chatColorLight: source.chatColorLight,
        computerUse: source.computerUse,
        allowAutomation: source.allowAutomation,
        allowNewChat: source.allowNewChat,
        quickAcknowledgement: source.quickAcknowledgement,
        busyMessageMode: source.busyMessageMode,
        browserProfile: source.browserProfile,
        notificationLevel: source.notificationLevel,
        backupModels: source.backupModels,
        backupModelsAutomatic: source.backupModelsAutomatic,
        allowedFolders: source.allowedFolders,
        excludedFolders: source.excludedFolders,
        maxTurnsPerHour: source.maxTurnsPerHour,
        dailyBudgetUsd: source.dailyBudgetUsd,
        monthlyBudgetUsd: source.monthlyBudgetUsd,
        budgetWarnPercent: source.budgetWarnPercent,
        budgetHardStopEnabled: source.budgetHardStopEnabled,
        parentAgentId: source.parentAgentId,
        goals: source.goals,
        executionSandbox: source.executionSandbox,
        mandatePolicy: source.mandatePolicy,
        systemPromptLocked: source.systemPromptLocked,
        runtimePolicy: source.runtimePolicy,
        pinned: source.pinned,
        hidden: source.hidden,
        muted: source.muted,
      });
      return { agent: updated, defaultThread: created.defaultThread };
    });
  }

  setAgentStatus(agentId: string, status: AgentStatus): Agent | null {
    this.#db
      .prepare("UPDATE agents SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, nowIso(), agentId);
    return this.getAgent(agentId);
  }

  setActiveThread(agentId: string, threadId: string): void {
    this.#db
      .prepare("UPDATE agents SET active_thread_id = ?, updated_at = ? WHERE id = ?")
      .run(threadId, nowIso(), agentId);
  }

  deleteAgent(agentId: string): boolean {
    const existing = this.getAgent(agentId);
    if (!existing) return false;

    return this.#withTransaction(() => {
      // Release any active task leases and re-parent direct reports before deleting
      this.#taskLeaseStore.releaseLeasesForAgent(agentId);
      const children = this.listAgents().filter((a) => a.parentAgentId === agentId);
      for (const child of children) {
        this.updateAgent({ id: child.id, parentAgentId: existing.parentAgentId ?? null });
      }
      // Clean up channel membership & ownership references
      const channels = this.listChannels();
      for (const ch of channels) {
        if (ch.ownerAgentId === agentId || ch.memberAgentIds.includes(agentId)) {
          const nextMembers = ch.memberAgentIds.filter((id) => id !== agentId);
          const nextOwner = ch.ownerAgentId === agentId ? (nextMembers[0] ?? null) : ch.ownerAgentId;
          this.#db
            .prepare(
              "UPDATE channels SET owner_agent_id = ?, member_agent_ids_json = ?, updated_at = ? WHERE id = ?",
            )
            .run(nextOwner, JSON.stringify(nextMembers), nowIso(), ch.id);
        }
      }

      this.#db.prepare("DELETE FROM webhooks WHERE target_type = 'agent' AND target_id = ?").run(agentId);
      this.#db
        .prepare(
          "DELETE FROM bridge_chat_threads WHERE agent_id = ? OR bridge_id IN (SELECT id FROM messaging_bridges WHERE target_type = 'agent' AND target_id = ?)",
        )
        .run(agentId, agentId);
      this.#db
        .prepare("DELETE FROM messaging_bridges WHERE target_type = 'agent' AND target_id = ?")
        .run(agentId);
      this.#db.prepare("UPDATE hosted_sites SET agent_id = NULL WHERE agent_id = ?").run(agentId);
      this.#db
        .prepare("UPDATE shared_kv SET updated_by_agent_id = NULL WHERE updated_by_agent_id = ?")
        .run(agentId);
      this.#db
        .prepare("DELETE FROM agent_mailbox WHERE from_agent_id = ? OR to_agent_id = ?")
        .run(agentId, agentId);
      this.#db.prepare("DELETE FROM agent_waits WHERE agent_id = ?").run(agentId);
      this.#db
        .prepare("DELETE FROM routine_flow_links WHERE from_agent_id = ? OR to_agent_id = ?")
        .run(agentId, agentId);
      this.#db.prepare("DELETE FROM routines WHERE agent_id = ?").run(agentId);
      this.#db.prepare("DELETE FROM meeting_notes WHERE agent_id = ?").run(agentId);
      this.#db.prepare("DELETE FROM memories WHERE agent_id = ?").run(agentId);
      this.#db.prepare("DELETE FROM agent_permissions WHERE agent_id = ?").run(agentId);
      this.#db.prepare("DELETE FROM provider_account_sessions WHERE agent_id = ?").run(agentId);
      this.#db.prepare("DELETE FROM provider_sessions WHERE agent_id = ?").run(agentId);
      this.#db.prepare("DELETE FROM message_queue WHERE agent_id = ?").run(agentId);
      this.#db.prepare("DELETE FROM messages WHERE agent_id = ?").run(agentId);
      this.#db.prepare("UPDATE agents SET active_thread_id = NULL WHERE id = ?").run(agentId);
      this.#db.prepare("DELETE FROM threads WHERE agent_id = ?").run(agentId);
      const result = this.#db.prepare("DELETE FROM agents WHERE id = ?").run(agentId);
      return result.changes > 0;
    });
  }

  // ---- Threads, Messages, Queue, Channels & Agent Mail (MessagingStore) ----

  listThreads(agentId: string): Thread[] {
    return this.#messagingStore.listThreads(agentId);
  }

  getThread(threadId: string): Thread | null {
    return this.#messagingStore.getThread(threadId);
  }

  createThread(agentId: string, title: string, parentThreadId: string | null = null): Thread {
    return this.#messagingStore.createThread(agentId, title, parentThreadId);
  }

  renameThread(threadId: string, title: string): Thread {
    return this.#messagingStore.renameThread(threadId, title);
  }

  setThreadHidden(threadId: string, isHidden: boolean): Thread {
    return this.#messagingStore.setThreadHidden(threadId, isHidden);
  }

  setThreadPinned(threadId: string, isPinned: boolean): Thread {
    return this.#messagingStore.setThreadPinned(threadId, isPinned);
  }

  clearThreadMessages(threadId: string): Thread {
    return this.#messagingStore.clearThreadMessages(threadId);
  }

  deleteThread(threadId: string): boolean {
    return this.#messagingStore.deleteThread(threadId);
  }

  branchThread(sourceThreadId: string, upToMessageId?: string, customTitle?: string): Thread {
    return this.#messagingStore.branchThread(sourceThreadId, upToMessageId, customTitle);
  }

  pruneThreadToolOutputs(
    threadId: string,
    options?: { keepRecentMessages?: number; maxToolOutputChars?: number },
  ): { prunedMessages: number; prunedToolCalls: number; tokensSaved: number } {
    return this.#messagingStore.pruneThreadToolOutputs(threadId, options);
  }

  compactThread(
    threadId: string,
    keepRecentCount = 6,
    options?: { onArchived?: (rows: Message[]) => void; customSummary?: string },
  ): Thread {
    return this.#messagingStore.compactThread(threadId, keepRecentCount, options);
  }

  updateThreadCompactedSummary(threadId: string, nextSummary: string): Thread | null {
    return this.#messagingStore.updateThreadCompactedSummary(threadId, nextSummary);
  }

  listAllMessages(threadId: string): Message[] {
    return this.#messagingStore.listAllMessages(threadId);
  }

  listMessages(threadId: string, limit = 200): Message[] {
    return this.#messagingStore.listMessages(threadId, limit);
  }

  finalizeStaleStreamingMessages(threadId: string, excludeMessageId?: string): Message[] {
    return this.#messagingStore.finalizeStaleStreamingMessages(threadId, excludeMessageId);
  }

  readMessageWindow(
    threadId: string,
    options?: { aroundMessageId?: string; before?: number; after?: number; limit?: number },
  ): Message[] {
    return this.#messagingStore.readMessageWindow(threadId, options);
  }

  searchMessagesFts(
    agentId: string,
    query: string,
    options?: { threadId?: string; excludeThreadId?: string; role?: MessageRole; limit?: number },
  ): Array<{
    messageId: string;
    threadId: string;
    threadTitle: string;
    role: MessageRole;
    createdAt: string;
    snippet: string;
    score: number;
  }> {
    return this.#messagingStore.searchMessagesFts(agentId, query, options);
  }

  getMessage(id: string): Message | null {
    return this.#messagingStore.getMessage(id);
  }

  createMessage(params: {
    replyToMessageId?: string;
    id?: string;
    threadId: string;
    agentId: string;
    role: MessageRole;
    status: MessageStatus;
    content: string;
    reasoning?: string;
    toolCalls?: ToolCallRecord[];
    attachments?: AttachmentRef[];
    blocks?: MessageBlock[];
    reactions?: Record<string, string[]>;
    errorMessage?: string | null;
  }): Message {
    return this.#messagingStore.createMessage(params);
  }

  updateMessage(
    id: string,
    patch: {
      status?: MessageStatus;
      content?: string;
      reasoning?: string;
      toolCalls?: ToolCallRecord[];
      attachments?: AttachmentRef[];
      blocks?: MessageBlock[];
      errorMessage?: string | null;
    },
  ): Message {
    return this.#messagingStore.updateMessage(id, patch);
  }

  toggleMessagePin(messageId: string): Message | null {
    return this.#messagingStore.toggleMessagePin(messageId);
  }

  toggleMessageReaction(messageId: string, emoji: string, actor = "user"): Message | null {
    return this.#messagingStore.toggleMessageReaction(messageId, emoji, actor);
  }

  deleteMessage(messageId: string): boolean {
    return this.#messagingStore.deleteMessage(messageId);
  }

  removeMessageAttachment(
    messageId: string,
    attachmentId: string,
  ): { updated: Message | null; deleted: boolean } {
    return this.#messagingStore.removeMessageAttachment(messageId, attachmentId);
  }

  getAcceptedMessage(operationId: string, digest: string): Message | null {
    const receipt = this.#db
      .prepare("SELECT request_digest, message_id FROM client_message_receipts WHERE operation_id=?")
      .get(operationId);
    if (!receipt) return null;
    if (receipt.request_digest !== digest || typeof receipt.message_id !== "string")
      throw new MessageOperationConflict();
    const message = this.getMessage(receipt.message_id);
    if (!message) throw new MessageOperationConflict();
    return message;
  }

  // The receipt, visible message and queue entry have one commit point. A cleared
  // message leaves only an opaque operation ID, preventing a delayed retry from restoring it.
  acceptClientMessage(
    operationId: string,
    digest: string,
    create: () => { userMessage: Message; enqueued: QueueItem },
  ) {
    return this.#withTransaction(() => {
      const existing = this.getAcceptedMessage(operationId, digest);
      if (existing) return { userMessage: existing, enqueued: null };
      const result = create();
      this.#db
        .prepare(
          "INSERT INTO client_message_receipts(operation_id, request_digest, message_id) VALUES (?, ?, ?)",
        )
        .run(operationId, digest, result.userMessage.id);
      return result;
    });
  }

  enqueueMessage(params: {
    agentId: string;
    threadId: string;
    prompt: string;
    attachments: AttachmentRef[];
    context?: object;
  }): QueueItem {
    return this.#messagingStore.enqueueMessage(params);
  }

  queuedContexts() {
    return this.#db
      .prepare(
        "SELECT id,agent_id AS agentId,thread_id AS threadId,context_json AS context FROM message_queue WHERE status='queued' ORDER BY position ASC",
      )
      .all() as Array<{ id: string; agentId: string; threadId: string; context: string | null }>;
  }

  getQueueItem(id: string): QueueItem | null {
    return this.#messagingStore.getQueueItem(id);
  }

  listPendingQueue(agentId: string): QueueItem[] {
    return this.#messagingStore.listPendingQueue(agentId);
  }

  claimNextQueuedItem(agentId: string): QueueItem | null {
    return this.#messagingStore.claimNextQueuedItem(agentId);
  }

  finishQueueItem(id: string, status: "completed" | "cancelled" | "failed"): void {
    this.#messagingStore.finishQueueItem(id, status);
  }

  cancelQueueItem(id: string, steering = false): boolean {
    return this.#messagingStore.cancelQueueItem(id, steering);
  }

  updateQueueItemPrompt(id: string, prompt: string): QueueItem | null {
    return this.#messagingStore.updateQueueItemPrompt(id, prompt);
  }

  reorderQueueItem(id: string, direction: "up" | "down"): boolean {
    return this.#messagingStore.reorderQueueItem(id, direction);
  }

  promoteQueueItemToFront(id: string): boolean {
    return this.#messagingStore.promoteQueueItemToFront(id);
  }

  listPinnedMessagesForAgent(agentId: string): Array<Message & { threadTitle: string }> {
    return this.#messagingStore.listPinnedMessagesForAgent(agentId);
  }

  listChannels(): Channel[] {
    return this.#messagingStore.listChannels();
  }

  getChannel(id: string): Channel | null {
    return this.#messagingStore.getChannel(id);
  }

  createChannel(input: CreateChannelInput): Channel {
    return this.#messagingStore.createChannel(input);
  }

  updateChannel(input: UpdateChannelInput): Channel {
    return this.#messagingStore.updateChannel(input);
  }

  deleteChannel(id: string): boolean {
    return this.#messagingStore.deleteChannel(id);
  }

  clearChannelMessages(channelId: string): boolean {
    return this.#messagingStore.clearChannelMessages(channelId);
  }

  compactChannel(
    channelId: string,
    keepRecentCount = 8,
    options?: { onArchived?: (rows: ChannelMessage[]) => void; customSummary?: string },
  ): Channel {
    return this.#messagingStore.compactChannel(channelId, keepRecentCount, options);
  }

  updateChannelCompactedSummary(channelId: string, nextSummary: string): Channel | null {
    return this.#messagingStore.updateChannelCompactedSummary(channelId, nextSummary);
  }

  iterateChannelHistory(channelId: string) {
    return this.#messagingStore.iterateChannelHistory(channelId);
  }

  listChannelMessages(
    channelId: string,
    limit = 200,
    options?: { before?: string; includeArchive?: boolean },
  ): ChannelMessage[] {
    return this.#messagingStore.listChannelMessages(channelId, limit, options);
  }

  queueChannelDispatches(messageId: string, entries: { processId: string; agentId: string }[]): void {
    this.#withTransaction(() => {
      const save = this.#db.prepare(`INSERT INTO channel_dispatches(process_id,message_id,agent_id,stage)
        VALUES(?,?,?,'queued') ON CONFLICT(process_id) DO UPDATE SET message_id=excluded.message_id`);
      for (const entry of entries) save.run(entry.processId, messageId, entry.agentId);
    });
  }

  advanceChannelDispatch(processId: string, stage: "thinking" | "tool"): void {
    if (this.#isClosing) return;
    // Retain evidence that tools may already have run, even after another thinking step.
    this.#db
      .prepare("UPDATE channel_dispatches SET stage=? WHERE process_id=? AND stage!='tool'")
      .run(stage, processId);
  }

  finishChannelDispatch(processId: string): void {
    if (!this.#isClosing)
      this.#db.prepare("DELETE FROM channel_dispatches WHERE process_id=?").run(processId);
  }

  createChannelMessage(
    params: {
      channelId: string;
      senderType: "user" | "agent" | "system";
      senderId: string;
      senderName: string;
      content: string;
      replyToId?: string | null;
      mentions?: string[];
      attachments?: AttachmentRef[];
    },
    replaceReply?: ChannelMessage,
    processId?: string,
  ): ChannelMessage {
    if (processId) {
      return this.#withTransaction(() => {
        const message = this.createChannelMessage(params, replaceReply);
        this.finishChannelDispatch(processId);
        return message;
      });
    }
    if (!replaceReply) return this.#messagingStore.createChannelMessage(params);
    return this.#withTransaction(() => {
      const current = this.getChannelMessage(replaceReply.id);
      if (
        !current ||
        current.channelId !== params.channelId ||
        current.senderId !== params.senderId ||
        current.senderType !== "agent" ||
        current.content !== replaceReply.content ||
        current.editedAt !== replaceReply.editedAt
      ) {
        throw new Error("The reply changed during regeneration. Refresh and try again.");
      }
      const created = this.#messagingStore.createChannelMessage(params);
      if (!this.deleteChannelMessage(current.id)) throw new Error("Could not replace the previous reply.");
      return created;
    });
  }

  toggleChannelMessageReaction(messageId: string, emoji: string, actor = "user"): ChannelMessage | null {
    return this.#messagingStore.toggleChannelMessageReaction(messageId, emoji, actor);
  }

  getChannelMessage(messageId: string): ChannelMessage | null {
    return this.#messagingStore.getChannelMessage(messageId);
  }

  updateChannelMessage(messageId: string, content: string): ChannelMessage | null {
    return this.#messagingStore.updateChannelMessage(messageId, content);
  }

  deleteChannelMessage(messageId: string): ChannelMessage | null {
    return this.#messagingStore.deleteChannelMessage(messageId);
  }

  toggleChannelMessagePin(messageId: string): ChannelMessage | null {
    return this.#messagingStore.toggleChannelMessagePin(messageId);
  }

  listPinnedChannelMessages(channelId: string, limit = 50): ChannelMessage[] {
    return this.#messagingStore.listPinnedChannelMessages(channelId, limit);
  }

  readChannelMessageWindow(
    channelId: string,
    aroundMessageId: string,
    before = 15,
    after = 15,
  ): ChannelMessage[] {
    return this.#messagingStore.readChannelMessageWindow(channelId, aroundMessageId, before, after);
  }

  searchChannelMessagesFts(channelId: string, query: string, limit = 40) {
    return this.#messagingStore.searchChannelMessagesFts(channelId, query, limit);
  }

  markChannelRead(channelId: string, timestamp?: string, through?: string): Channel | null {
    return this.#messagingStore.markChannelRead(channelId, timestamp, through);
  }

  countActiveChannelMessages(channelId: string): number {
    return this.#messagingStore.countActiveChannelMessages(channelId);
  }

  listAgentMail(toAgentId?: string): AgentMailItem[] {
    return this.#messagingStore.listAgentMail(toAgentId);
  }

  findAgentMailByIdempotencyKey(toAgentId: string, idempotencyKey: string): AgentMailItem | null {
    return this.#messagingStore.findAgentMailByIdempotencyKey(toAgentId, idempotencyKey);
  }

  createAgentMail(input: SendAgentMailInput): AgentMailItem {
    return this.#messagingStore.createAgentMail(input);
  }

  // ---- Provider Sessions, Credentials, Accounts & Usage (AccountPoolStore) ----

  getProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    accountId?: string | null,
  ): string | null {
    return this.#accountPoolStore.getProviderSession(agentId, threadId, providerId, accountId);
  }

  saveProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    externalSessionId: string,
    accountId?: string | null,
  ): void {
    this.#accountPoolStore.saveProviderSession(agentId, threadId, providerId, externalSessionId, accountId);
  }

  clearProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    accountId?: string | null,
  ): void {
    this.#accountPoolStore.clearProviderSession(agentId, threadId, providerId, accountId);
  }

  saveProviderCredential(input: ProviderCredentialInput): ProviderCredentialSummary {
    return this.#accountPoolStore.saveProviderCredential(input);
  }

  getProviderCredential(
    providerId: string,
    agentId?: string,
  ): {
    providerId: string;
    apiKey: string | null;
    baseUrl: string | null;
    defaultModel: string | null;
  } | null {
    return this.#accountPoolStore.getProviderCredential(providerId, agentId);
  }

  listProviderCredentialSummaries(): ProviderCredentialSummary[] {
    return this.#accountPoolStore.listProviderCredentialSummaries();
  }

  listProviderAccounts(providerId?: string): ProviderAccount[] {
    return this.#accountPoolStore.listProviderAccounts(providerId);
  }

  getProviderAccountStats(providerId: string): {
    count: number;
    activeId: string | null;
    activeEmail: string | null;
    activeLabel: string | null;
  } {
    return this.#accountPoolStore.getProviderAccountStats(providerId);
  }

  createProviderAccount(input: CreateProviderAccountInput): ProviderAccount {
    return this.#accountPoolStore.createProviderAccount(input);
  }

  upsertDiscoveredProviderAccount(discovered: DiscoveredCliAccount): ProviderAccount {
    return this.#accountPoolStore.upsertDiscoveredProviderAccount(discovered);
  }

  activateProviderAccount(accountId: string): ProviderAccount | null {
    return this.#accountPoolStore.activateProviderAccount(accountId);
  }

  clearProviderApiKey(providerId: string): void {
    this.#accountPoolStore.clearProviderApiKey(providerId);
  }

  deleteProviderAccount(accountId: string): boolean {
    return this.#accountPoolStore.deleteProviderAccount(accountId);
  }

  pickAvailableAccount(
    providerId: string,
    preferredAccountId?: string | null,
    agentId?: string,
    poolStrategy: ProviderPoolStrategy = "failover",
  ): {
    accountId: string | null;
    label: string | null;
    email: string | null;
    authType: "api-key" | "subscription" | "custom-endpoint" | "local" | null;
    profileDir: string | null;
    apiKey: string | null;
    baseUrl: string | null;
    defaultModel: string | null;
    allAccountsLimited: boolean;
    nextResetAt: string | null;
    selectionReason: AccountSelectionReason;
    skippedAccountCount: number;
  } {
    return this.#accountPoolStore.pickAvailableAccount(providerId, preferredAccountId, agentId, poolStrategy);
  }

  touchProviderAccountLastUsed(accountId: string): void {
    this.#accountPoolStore.touchProviderAccountLastUsed(accountId);
  }

  markProviderAccountUsed(accountId: string): void {
    this.#accountPoolStore.markProviderAccountUsed(accountId);
  }

  markProviderAccountRateLimited(accountId: string, cooldownSeconds: number, errorMessage: string): void {
    this.#accountPoolStore.markProviderAccountRateLimited(accountId, cooldownSeconds, errorMessage);
  }

  recordUsageEvent(params: {
    agentId: string;
    agentName: string;
    threadId: string;
    providerId: string;
    accountId?: string | null;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    durationMs: number;
    queueMs?: number;
    llmMs?: number;
    toolMs?: number;
    projectId?: string | null;
    workflowId?: string | null;
  }): UsageRecord {
    return this.#accountPoolStore.recordUsageEvent(params);
  }

  getMonthlySpendSnapshot(nowMs = Date.now()) {
    return this.#accountPoolStore.getMonthlySpendSnapshot(nowMs);
  }

  getDailySpendSnapshot(nowMs = Date.now()) {
    return this.#accountPoolStore.getDailySpendSnapshot(nowMs);
  }

  getProjectSpendMap(): Record<string, number> {
    return this.#accountPoolStore.getProjectSpendMap();
  }

  getWorkflowSpendMap(): Record<string, number> {
    return this.#accountPoolStore.getWorkflowSpendMap();
  }

  exportUsageEvents(days = 30, format: UsageExportFormat = "csv"): UsageExportResult {
    return this.#accountPoolStore.exportUsageEvents(days, format);
  }

  getUsageSummary(days = 30): UsageSummary {
    const base = this.#accountPoolStore.getUsageSummary(days);
    const serverSettings = this.getServerSettings();
    const monthly = this.#accountPoolStore.getMonthlySpendSnapshot();
    const daily = this.#accountPoolStore.getDailySpendSnapshot();
    const projectSpend = this.#accountPoolStore.getProjectSpendMap();
    const workflowSpend = this.#accountPoolStore.getWorkflowSpendMap();

    const budget = computeBudgetUtilization({
      periodMonth: monthly.periodMonth,
      spentUsd: monthly.serverSpentUsd,
      limitUsd: serverSettings.monthlyBudgetUsd ?? 0,
      warnPercent: serverSettings.budgetWarnPercent ?? 80,
      hardStopEnabled: Boolean(serverSettings.budgetHardStopEnabled),
    });
    const dailyBudget = computeBudgetUtilization({
      periodMonth: daily.periodDay,
      spentUsd: daily.serverSpentUsd,
      limitUsd: serverSettings.dailyBudgetUsd ?? 0,
      warnPercent: serverSettings.budgetWarnPercent ?? 80,
      hardStopEnabled: Boolean(serverSettings.budgetHardStopEnabled),
    });
    const agentBudgets: Record<string, BudgetUtilization> = {};
    const agentDailyBudgets: Record<string, BudgetUtilization> = {};
    for (const ag of this.listAgents()) {
      agentBudgets[ag.id] = computeBudgetUtilization({
        periodMonth: monthly.periodMonth,
        spentUsd: monthly.byAgentUsd[ag.id] ?? 0,
        limitUsd: ag.monthlyBudgetUsd ?? 0,
        warnPercent: ag.budgetWarnPercent ?? 80,
        hardStopEnabled: Boolean(ag.budgetHardStopEnabled),
      });
      agentDailyBudgets[ag.id] = computeBudgetUtilization({
        periodMonth: daily.periodDay,
        spentUsd: daily.byAgentUsd[ag.id] ?? 0,
        limitUsd: ag.dailyBudgetUsd ?? 0,
        warnPercent: ag.budgetWarnPercent ?? 80,
        hardStopEnabled: Boolean(ag.budgetHardStopEnabled),
      });
    }
    const projectBudgets: Record<string, BudgetUtilization> = {};
    for (const proj of this.listProjects()) {
      if (proj.budgetUsd > 0) {
        projectBudgets[proj.id] = computeBudgetUtilization({
          periodMonth: monthly.periodMonth,
          spentUsd: projectSpend[proj.id] ?? 0,
          limitUsd: proj.budgetUsd,
          warnPercent: serverSettings.budgetWarnPercent ?? 80,
          hardStopEnabled: Boolean(serverSettings.budgetHardStopEnabled),
        });
      }
    }
    const workflowBudgets: Record<string, BudgetUtilization> = {};
    for (const wf of this.listWorkflows()) {
      const wfBudget = wf.budgetUsd ?? 0;
      if (wfBudget > 0) {
        workflowBudgets[wf.id] = computeBudgetUtilization({
          periodMonth: monthly.periodMonth,
          spentUsd: workflowSpend[wf.id] ?? 0,
          limitUsd: wfBudget,
          warnPercent: serverSettings.budgetWarnPercent ?? 80,
          hardStopEnabled: Boolean(serverSettings.budgetHardStopEnabled),
        });
      }
    }
    return {
      ...base,
      budget,
      dailyBudget,
      agentBudgets,
      agentDailyBudgets,
      projectBudgets,
      workflowBudgets,
    };
  }

  clearUsageEvents(): void {
    this.#accountPoolStore.clearUsageEvents();
  }

  // ---- Atomic Task Leases ----

  listTaskLeases(options?: {
    namespace?: string;
    status?: TaskLeaseStatus;
    includeTerminal?: boolean;
  }): TaskLease[] {
    return this.#taskLeaseStore.listLeases(options);
  }

  claimTaskLease(input: {
    namespace: string;
    taskKey: string;
    title?: string;
    metadata?: Record<string, unknown>;
    holderAgentId: string;
    holderAgentName: string;
    holderRunId?: string | null;
    ttlMs?: number;
  }): ClaimTaskLeaseResult {
    return this.#taskLeaseStore.claimLease(input);
  }

  renewTaskLease(input: {
    namespace: string;
    taskKey: string;
    holderAgentId: string;
    fencingToken: number;
    ttlMs?: number;
  }): TaskLease {
    return this.#taskLeaseStore.renewLease(input);
  }

  completeTaskLease(input: {
    namespace: string;
    taskKey: string;
    holderAgentId: string;
    fencingToken: number;
    outcome: "completed" | "failed" | "released";
    resultSummary?: string;
  }): TaskLease {
    return this.#taskLeaseStore.completeOrReleaseLease(input);
  }

  forceReleaseTaskLease(leaseId: string): TaskLease | null {
    return this.#taskLeaseStore.forceReleaseLease(leaseId);
  }

  expireOverdueTaskLeases(referenceIso?: string): TaskLease[] {
    return this.#taskLeaseStore.expireOverdueLeases(referenceIso);
  }

  // ---- Projects & Issue Kanban Board ----

  listProjects(status?: ProjectStatus): Project[] {
    return this.#projectIssueStore.listProjects(status);
  }

  getProject(id: string): Project | null {
    return this.#projectIssueStore.getProject(id);
  }

  findProjectByName(name: string): Project | null {
    return this.#projectIssueStore.findProjectByName(name);
  }

  createProject(input: CreateProjectInput): Project {
    return this.#projectIssueStore.createProject(input);
  }

  updateProject(input: UpdateProjectInput): Project | null {
    return this.#projectIssueStore.updateProject(input);
  }

  deleteProject(id: string): boolean {
    return this.#projectIssueStore.deleteProject(id);
  }

  listIssues(filter?: ListIssuesFilter): ProjectIssue[] {
    return this.#projectIssueStore.listIssues(filter);
  }

  listIssuesPage(filter?: ListIssuesFilter): IssueListPage {
    return this.#projectIssueStore.listIssuesPage(filter);
  }

  getIssueStats(filter?: Omit<ListIssuesFilter, "limit" | "offset" | "cursor" | "sort">): IssueSummaryStats {
    return this.#projectIssueStore.getIssueStats(filter);
  }

  getIssue(id: string): ProjectIssue | null {
    return this.#projectIssueStore.getIssue(id);
  }

  createIssue(input: CreateProjectIssueInput): ProjectIssue {
    return this.#projectIssueStore.createIssue(input);
  }

  updateIssue(input: UpdateProjectIssueInput): ProjectIssue | null {
    return this.#projectIssueStore.updateIssue(input);
  }

  deleteIssue(id: string): boolean {
    return this.#projectIssueStore.deleteIssue(id);
  }

  listIssueComments(issueId: string): ProjectIssueComment[] {
    return this.#projectIssueStore.listComments(issueId);
  }

  addIssueComment(input: AddIssueCommentInput): ProjectIssueComment {
    return this.#projectIssueStore.addComment(input);
  }

  // ---- Event-Driven Heartbeats & Watchdog Alerts ----

  listEventTriggers(eventType?: HeartbeatEventType): EventTrigger[] {
    return this.#heartbeatStore.listEventTriggers(eventType);
  }

  getEventTrigger(id: string): EventTrigger | null {
    return this.#heartbeatStore.getEventTrigger(id);
  }

  createEventTrigger(input: CreateEventTriggerInput): EventTrigger {
    return this.#heartbeatStore.createEventTrigger(input);
  }

  updateEventTrigger(input: UpdateEventTriggerInput): EventTrigger | null {
    return this.#heartbeatStore.updateEventTrigger(input);
  }

  markEventTriggerFired(id: string, atIso?: string): EventTrigger | null {
    return this.#heartbeatStore.markEventTriggerFired(id, atIso);
  }

  deleteEventTrigger(id: string): boolean {
    return this.#heartbeatStore.deleteEventTrigger(id);
  }

  recordHeartbeatEvent(input: {
    triggerId?: string | null;
    eventType: HeartbeatEventType;
    sourceId: string;
    summary: string;
    payload?: Record<string, unknown>;
    targetId?: string | null;
    status: HeartbeatEventStatus;
    error?: string | null;
    createdAt?: string;
  }): HeartbeatEvent {
    return this.#heartbeatStore.recordHeartbeatEvent(input);
  }

  listHeartbeatEvents(limit = 100, eventType?: HeartbeatEventType): HeartbeatEvent[] {
    return this.#heartbeatStore.listHeartbeatEvents(limit, eventType);
  }

  hasUnresolvedWatchdogAlert(kind: WatchdogAlertKind, entityId: string): boolean {
    return this.#heartbeatStore.hasUnresolvedWatchdogAlert(kind, entityId);
  }

  recordWatchdogAlert(input: {
    kind: WatchdogAlertKind;
    severity: WatchdogAlertSeverity;
    entityId: string;
    agentId?: string | null;
    title: string;
    detail: string;
    createdAt?: string;
  }): WatchdogAlert {
    return this.#heartbeatStore.recordWatchdogAlert(input);
  }

  resolveWatchdogAlertsForEntity(kind: WatchdogAlertKind, entityId: string, atIso?: string): number {
    return this.#heartbeatStore.resolveWatchdogAlertsForEntity(kind, entityId, atIso);
  }

  listWatchdogAlerts(options?: { includeResolved?: boolean; limit?: number }): WatchdogAlert[] {
    return this.#heartbeatStore.listWatchdogAlerts(options);
  }

  // ---- Persistent Canvas Artifacts, Versioning & Inline Comments ----

  listArtifacts(filter?: ListArtifactsFilter): Artifact[] {
    return this.#artifactStore.listArtifacts(filter);
  }

  countArtifacts(filter?: Omit<ListArtifactsFilter, "limit">): number {
    return this.#artifactStore.countArtifacts(filter);
  }

  getArtifact(id: string): Artifact | null {
    return this.#artifactStore.getArtifact(id);
  }

  createArtifact(input: CreateArtifactInput): Artifact {
    return this.#artifactStore.createArtifact(input);
  }

  updateArtifact(input: UpdateArtifactInput): Artifact | null {
    return this.#artifactStore.updateArtifact(input);
  }

  deleteArtifact(id: string): boolean {
    return this.#artifactStore.deleteArtifact(id);
  }

  listArtifactVersions(artifactId: string): ArtifactVersion[] {
    return this.#artifactStore.listVersions(artifactId);
  }

  restoreArtifactVersion(input: RestoreArtifactVersionInput): Artifact | null {
    return this.#artifactStore.restoreVersion(input);
  }

  listArtifactComments(artifactId: string, status?: ArtifactCommentStatus): ArtifactComment[] {
    return this.#artifactStore.listComments(artifactId, status);
  }

  addArtifactComment(input: AddArtifactCommentInput): ArtifactComment {
    return this.#artifactStore.addComment(input);
  }

  resolveArtifactComment(input: ResolveArtifactCommentInput): ArtifactComment | null {
    return this.#artifactStore.resolveComment(input);
  }

  // ---- Turn Checkpoints ----

  insertTurnCheckpoint(input: Omit<TurnCheckpoint, "createdAt"> & { createdAt?: string }): TurnCheckpoint {
    return this.#checkpointStore.insertCheckpoint(input);
  }

  getTurnCheckpoint(checkpointId: string): TurnCheckpoint | null {
    return this.#checkpointStore.getCheckpoint(checkpointId);
  }

  listThreadCheckpoints(threadId: string, limit = 100): TurnCheckpoint[] {
    return this.#checkpointStore.listThreadCheckpoints(threadId, limit);
  }

  listWorkspaceCheckpoints(workspacePath: string, limit = 200): TurnCheckpoint[] {
    return this.#checkpointStore.listWorkspaceCheckpoints(workspacePath, limit);
  }

  markTurnCheckpointRestored(checkpointId: string, safetyCheckpointId: string | null): TurnCheckpoint | null {
    return this.#checkpointStore.markRestored(checkpointId, safetyCheckpointId);
  }

  deleteTurnCheckpointsByIds(ids: readonly string[]): number {
    return this.#checkpointStore.deleteCheckpointsByIds(ids);
  }

  // ---- Memories ----

  listMemories(agentId: string): MemoryItem[] {
    const rows = this.#db
      .prepare("SELECT * FROM memories WHERE agent_id = ? ORDER BY updated_at DESC")
      .all(agentId) as unknown as MemoryRow[];
    return rows.map(mapMemoryRow);
  }

  /**
   * Lists memories owned by `agentId` plus memories from other agents that have been
   * explicitly shared by the Owner (global, agent-shared, or channel-shared).
   * Callers still filter returned items through `isMemoryVisibleInScope` for the active turn scope.
   */
  listAccessibleMemories(agentId: string): MemoryItem[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM memories
         WHERE agent_id = ?
            OR scope = 'shared-global'
            OR shared_agents_json != '[]'
            OR shared_channels_json != '[]'
         ORDER BY updated_at DESC`,
      )
      .all(agentId) as unknown as MemoryRow[];
    return rows.map(mapMemoryRow);
  }

  listVisibleMemories(
    agentId: string,
    options?: {
      channelId?: string;
      threadId?: string;
      memoryType?: MemoryType;
      includeExpired?: boolean;
      includeSuperseded?: boolean;
      nowMs?: number;
    },
  ): MemoryItem[] {
    const nowMs = options?.nowMs ?? Date.now();
    return this.listAccessibleMemories(agentId).filter((item) => {
      if (
        !isMemoryVisibleInScope(item, {
          agentId,
          channelId: options?.channelId,
          threadId: options?.threadId,
        })
      ) {
        return false;
      }
      if (options?.memoryType && item.memoryType !== options.memoryType) {
        return false;
      }
      if (!options?.includeSuperseded && item.supersededById) {
        return false;
      }
      if (
        !options?.includeExpired &&
        !(options?.includeSuperseded && item.supersededById) &&
        !isMemoryActive({ validUntil: item.validUntil, supersededById: null }, nowMs)
      ) {
        return false;
      }
      return true;
    });
  }

  getMemoryEmbeddings(memoryIds: readonly string[]): Map<string, StoredMemoryEmbedding> {
    const out = new Map<string, StoredMemoryEmbedding>();
    if (memoryIds.length === 0) return out;
    const placeholders = memoryIds.map(() => "?").join(", ");
    const rows = this.#db
      .prepare(`SELECT * FROM memory_embeddings WHERE memory_id IN (${placeholders})`)
      .all(...memoryIds) as Array<{
      memory_id: string;
      provider: string;
      model: string;
      dimensions: number;
      vector_json: string;
      content_sha256: string;
      updated_at: string;
    }>;
    for (const row of rows) {
      const vec = parseJsonArray<number>(row.vector_json).filter(
        (v) => typeof v === "number" && Number.isFinite(v),
      );
      out.set(row.memory_id, {
        memoryId: row.memory_id,
        provider: row.provider,
        model: row.model,
        dimensions: row.dimensions,
        vector: vec,
        contentSha256: row.content_sha256,
        updatedAt: row.updated_at,
      });
    }
    return out;
  }

  upsertMemoryEmbedding(record: {
    memoryId: string;
    provider: string;
    model: string;
    dimensions: number;
    vector: number[];
    contentSha256: string;
  }): void {
    this.upsertMemoryEmbeddingsBatch([record]);
  }

  upsertMemoryEmbeddingsBatch(
    records: ReadonlyArray<{
      memoryId: string;
      provider: string;
      model: string;
      dimensions: number;
      vector: number[];
      contentSha256: string;
    }>,
  ): void {
    if (records.length === 0) return;
    const now = nowIso();
    this.#withTransaction(() => {
      const stmt = this.#db.prepare(
        `INSERT INTO memory_embeddings (
           memory_id, provider, model, dimensions, vector_json, content_sha256, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(memory_id) DO UPDATE SET
           provider = excluded.provider,
           model = excluded.model,
           dimensions = excluded.dimensions,
           vector_json = excluded.vector_json,
           content_sha256 = excluded.content_sha256,
           updated_at = excluded.updated_at`,
      );
      for (const record of records) {
        stmt.run(
          record.memoryId,
          record.provider,
          record.model,
          record.dimensions,
          JSON.stringify(record.vector),
          record.contentSha256,
          now,
        );
      }
    });
  }

  searchMemoriesHybrid(
    agentId: string,
    query: string,
    options?: HybridMemorySearchOptions,
  ): Promise<MemorySearchHit[]> {
    return runHybridMemorySearch(this, agentId, query, options);
  }

  /** Resolves available OpenAI / Gemini / Ollama embedding credentials from account pool, provider credentials, or env. */
  resolveEmbeddingProviderConfig(): EmbeddingProviderConfig {
    const openaiAcct = this.pickAvailableAccount("openai");
    const geminiAcct = this.pickAvailableAccount("gemini");
    const legacyGoogleCred = this.getProviderCredential("google");
    const ollamaAcct = this.pickAvailableAccount("ollama");
    return {
      openaiApiKey: openaiAcct.apiKey || process.env.OPENAI_API_KEY || null,
      openaiBaseUrl: openaiAcct.baseUrl || null,
      geminiApiKey:
        geminiAcct.apiKey ||
        legacyGoogleCred?.apiKey ||
        process.env.GEMINI_API_KEY ||
        process.env.GOOGLE_API_KEY ||
        null,
      ollamaBaseUrl: ollamaAcct.baseUrl || process.env.OLLAMA_BASE_URL || null,
      preferredProvider: "auto",
    };
  }

  searchMemoriesFts(
    agentId: string,
    query: string,
    options?: {
      limit?: number;
      channelId?: string;
      threadId?: string;
      memoryType?: MemoryType;
      includeExpired?: boolean;
      includeSuperseded?: boolean;
      nowMs?: number;
    },
  ): Array<MemoryItem & { score: number }> {
    const rawQuery = query.trim();
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 20)));
    const nowMs = options?.nowMs ?? Date.now();
    const isVisible = (item: MemoryItem): boolean => {
      if (
        !isMemoryVisibleInScope(item, {
          agentId,
          channelId: options?.channelId,
          threadId: options?.threadId,
        })
      ) {
        return false;
      }
      if (options?.memoryType && item.memoryType !== options.memoryType) return false;
      if (!options?.includeSuperseded && item.supersededById) return false;
      if (
        !options?.includeExpired &&
        !(options?.includeSuperseded && item.supersededById) &&
        !isMemoryActive({ validUntil: item.validUntil, supersededById: null }, nowMs)
      ) {
        return false;
      }
      return true;
    };

    if (!rawQuery) {
      return this.listAccessibleMemories(agentId)
        .filter(isVisible)
        .slice(0, limit)
        .map((m) => ({ ...m, score: 1 }));
    }

    const ftsQuery = buildSafeFtsQuery(rawQuery);
    const results: Array<MemoryItem & { score: number }> = [];
    const seenIds = new Set<string>();

    if (ftsQuery) {
      try {
        const rows = this.#db
          .prepare(
            `SELECT
               m.*,
               bm25(memories_fts, 0.0, 0.0, 2.0, 0.8) AS rank_score
             FROM memories_fts
             JOIN memories m ON m.id = memories_fts.memory_id
             WHERE memories_fts MATCH ?
               AND (
                 m.agent_id = ?
                 OR m.scope = 'shared-global'
                 OR m.shared_agents_json != '[]'
                 OR m.shared_channels_json != '[]'
               )
             ORDER BY rank_score ASC, m.updated_at DESC
             LIMIT ?`,
          )
          .all(ftsQuery, agentId, limit * 4) as unknown as Array<MemoryRow & { rank_score: number }>;

        for (const row of rows) {
          const mapped = mapMemoryRow(row);
          if (!isVisible(mapped)) continue;
          seenIds.add(mapped.id);
          results.push({
            ...mapped,
            score: Number.isFinite(row.rank_score) ? Math.round(Math.abs(row.rank_score) * 1000) / 1000 : 1,
          });
          if (results.length >= limit) break;
        }
      } catch {
        // Fall through to deterministic LIKE fallback
      }
    }

    if (results.length < limit) {
      const likePattern = `%${rawQuery.replace(/[\\%_]/g, "\\$&")}%`;
      const likeRows = this.#db
        .prepare(
          `SELECT * FROM memories
           WHERE (
             agent_id = ?
             OR scope = 'shared-global'
             OR shared_agents_json != '[]'
             OR shared_channels_json != '[]'
           )
             AND (LOWER(content) LIKE LOWER(?) ESCAPE '\\' OR LOWER(tags_json) LIKE LOWER(?) ESCAPE '\\')
           ORDER BY updated_at DESC
           LIMIT ?`,
        )
        .all(agentId, likePattern, likePattern, limit * 4) as unknown as MemoryRow[];

      for (const row of likeRows) {
        if (seenIds.has(row.id)) continue;
        const mapped = mapMemoryRow(row);
        if (!isVisible(mapped)) continue;
        seenIds.add(mapped.id);
        results.push({ ...mapped, score: 0.25 });
        if (results.length >= limit) break;
      }
    }

    return results;
  }

  createMemory(input: CreateMemoryInput): MemoryItem {
    const cleanContent = input.content.trim();
    const now = nowIso();
    const limit = Math.max(10, this.getServerSettings().memoryLimitPerAgent || 200);
    let targetId: string = randomUUID();

    const baseTags = Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    const resolved = resolveMemoryOriginMetadata({
      tags: baseTags,
      scope: input.scope,
      channelId: input.channelId,
      threadId: input.threadId,
    });
    const normalizedTags = [...baseTags];
    if (resolved.channelId && !normalizedTags.includes(`channel:${resolved.channelId}`)) {
      normalizedTags.push(`channel:${resolved.channelId}`);
    }
    if (resolved.scope === "channel" && !normalizedTags.includes("channel-private")) {
      normalizedTags.push("channel-private");
    }
    if (resolved.threadId && !normalizedTags.includes(`thread:${resolved.threadId}`)) {
      normalizedTags.push(`thread:${resolved.threadId}`);
    }
    const sharedWithChannels = Array.from(
      new Set((input.sharedWithChannels ?? []).map((id) => id.trim()).filter(Boolean)),
    );
    const sharedWithAgents = Array.from(
      new Set((input.sharedWithAgents ?? []).map((id) => id.trim()).filter(Boolean)),
    );
    const needsReview = input.needsReview ? 1 : 0;
    const memoryType = inferMemoryType(cleanContent, normalizedTags, input.memoryType);
    const confidence =
      typeof input.confidence === "number" && Number.isFinite(input.confidence)
        ? Math.min(1, Math.max(0, input.confidence))
        : 0.85;
    const validUntil = input.validUntil?.trim() || null;
    const sourceRef = input.sourceRef?.trim() || null;

    this.#withTransaction(() => {
      const requestedSupersedeIds = Array.from(
        new Set(
          [
            ...(input.supersedesId?.trim() ? [input.supersedesId.trim()] : []),
            ...(input.supersedesIds ?? []).map((id) => id.trim()).filter(Boolean),
          ].filter(Boolean),
        ),
      );
      const existing = this.#db
        .prepare(
          `SELECT * FROM memories
           WHERE agent_id = ?
             AND superseded_by_id IS NULL
             AND LOWER(TRIM(content)) = LOWER(?)
             AND scope = ?
             AND COALESCE(channel_id, '') = COALESCE(?, '')
             AND COALESCE(thread_id, '') = COALESCE(?, '')
           LIMIT 1`,
        )
        .get(input.agentId, cleanContent, resolved.scope, resolved.channelId, resolved.threadId) as
        | MemoryRow
        | undefined;

      if (existing) {
        targetId = existing.id;
        const mergedTags = Array.from(
          new Set([...parseJsonArray<string>(existing.tags_json), ...normalizedTags]),
        );
        const mergedChannels = Array.from(
          new Set([...parseJsonArray<string>(existing.shared_channels_json), ...sharedWithChannels]),
        );
        const mergedAgents = Array.from(
          new Set([...parseJsonArray<string>(existing.shared_agents_json), ...sharedWithAgents]),
        );
        this.#db
          .prepare(
            `UPDATE memories
             SET content = ?,
                 tags_json = ?,
                 scope = ?,
                 channel_id = ?,
                 thread_id = ?,
                 shared_channels_json = ?,
                 shared_agents_json = ?,
                 needs_review = ?,
                 memory_type = ?,
                 confidence = ?,
                 valid_until = ?,
                 superseded_by_id = NULL,
                 source_ref = COALESCE(?, source_ref),
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            cleanContent,
            JSON.stringify(mergedTags),
            resolved.scope,
            resolved.channelId,
            resolved.threadId,
            JSON.stringify(mergedChannels),
            JSON.stringify(mergedAgents),
            needsReview,
            memoryType,
            confidence,
            validUntil,
            sourceRef,
            now,
            existing.id,
          );
        const supersedeStmt = this.#db.prepare(
          "UPDATE memories SET superseded_by_id = ?, valid_until = COALESCE(valid_until, ?), updated_at = ? WHERE id = ? AND agent_id = ? AND superseded_by_id IS NULL",
        );
        for (const oldId of requestedSupersedeIds) {
          if (oldId === existing.id) continue;
          supersedeStmt.run(existing.id, now, now, oldId, input.agentId);
        }
      } else {
        // Contradiction resolution: link explicit supersedesId/supersedesIds or detect a contradicting active fact in the same scope
        const supersedeIdsToApply = [...requestedSupersedeIds];
        if (supersedeIdsToApply.length === 0) {
          const sameAgentRows = this.#db
            .prepare(
              `SELECT * FROM memories
               WHERE agent_id = ?
                 AND superseded_by_id IS NULL
               ORDER BY updated_at DESC
               LIMIT 100`,
            )
            .all(input.agentId) as unknown as MemoryRow[];
          const contradicted = findSupersededMemoryCandidate(cleanContent, sameAgentRows.map(mapMemoryRow), {
            scope: resolved.scope,
            channelId: resolved.channelId,
            threadId: resolved.threadId,
          });
          if (contradicted) {
            supersedeIdsToApply.push(contradicted.id);
          }
        }
        const resolvedSupersedesId = supersedeIdsToApply[0] ?? null;

        this.#db
          .prepare(
            `INSERT INTO memories (
               id, agent_id, content, tags_json, scope, channel_id, thread_id,
               shared_channels_json, shared_agents_json, needs_review,
               memory_type, confidence, valid_until, supersedes_id, superseded_by_id, source_ref,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
          )
          .run(
            targetId,
            input.agentId,
            cleanContent,
            JSON.stringify(normalizedTags),
            resolved.scope,
            resolved.channelId,
            resolved.threadId,
            JSON.stringify(sharedWithChannels),
            JSON.stringify(sharedWithAgents),
            needsReview,
            memoryType,
            confidence,
            validUntil,
            resolvedSupersedesId,
            sourceRef,
            now,
            now,
          );

        if (supersedeIdsToApply.length > 0) {
          const supersedeStmt = this.#db.prepare(
            "UPDATE memories SET superseded_by_id = ?, valid_until = COALESCE(valid_until, ?), updated_at = ? WHERE id = ? AND agent_id = ? AND superseded_by_id IS NULL",
          );
          for (const oldId of supersedeIdsToApply) {
            if (oldId === targetId) continue;
            supersedeStmt.run(targetId, now, now, oldId, input.agentId);
          }
        }
      }

      const totalRow = this.#db
        .prepare("SELECT COUNT(*) as cnt FROM memories WHERE agent_id = ?")
        .get(input.agentId) as { cnt: number };
      if ((totalRow?.cnt ?? 0) > limit) {
        // 1. First purge superseded or expired rows before touching active memories
        const staleRows = this.#db
          .prepare(
            `SELECT id FROM memories
             WHERE agent_id = ?
               AND (superseded_by_id IS NOT NULL OR (valid_until IS NOT NULL AND valid_until <= ?))
             ORDER BY updated_at ASC, rowid ASC`,
          )
          .all(input.agentId, now) as Array<{ id: string }>;
        let excess = (totalRow?.cnt ?? 0) - limit;
        if (staleRows.length > 0 && excess > 0) {
          const delStmt = this.#db.prepare("DELETE FROM memories WHERE id = ?");
          for (const stale of staleRows) {
            if (excess <= 0) break;
            delStmt.run(stale.id);
            excess -= 1;
          }
        }

        // 2. If still over limit, LRU-evict only non-durable memories (never evict user_profile or pinned/essential/core)
        if (excess > 0) {
          const candidates = this.#db
            .prepare(
              `SELECT id, memory_type, tags_json FROM memories
               WHERE agent_id = ?
               ORDER BY updated_at ASC, rowid ASC`,
            )
            .all(input.agentId) as Array<{ id: string; memory_type: string; tags_json: string }>;
          const delStmt = this.#db.prepare("DELETE FROM memories WHERE id = ?");
          for (const row of candidates) {
            if (excess <= 0) break;
            if (row.id === targetId) continue;
            if (row.memory_type === "user_profile") continue;
            let parsedTags: string[] = [];
            try {
              const raw = JSON.parse(row.tags_json);
              if (Array.isArray(raw)) parsedTags = raw.map((t) => String(t).toLowerCase());
            } catch {
              parsedTags = [];
            }
            if (
              parsedTags.some(
                (tag) => tag === "user-profile" || tag === "pinned" || tag === "essential" || tag === "core",
              )
            ) {
              continue;
            }
            delStmt.run(row.id);
            excess -= 1;
          }
        }
      }
    });

    const row = this.#db.prepare("SELECT * FROM memories WHERE id = ?").get(targetId) as
      | MemoryRow
      | undefined;
    if (!row) throw new Error("Failed to create memory.");
    const mapped = mapMemoryRow(row);
    // Index deterministic local semantic vector immediately so hybrid search works with 0 cold-start latency
    const compositeText = `${mapped.content}${mapped.tags.length > 0 ? ` [${mapped.tags.join(", ")}]` : ""}`;
    const localVec = computeLocalSemanticVector(compositeText, LOCAL_EMBEDDING_DIMS);
    this.upsertMemoryEmbedding({
      memoryId: mapped.id,
      provider: LOCAL_EMBEDDING_PROVIDER,
      model: LOCAL_EMBEDDING_MODEL,
      dimensions: localVec.length,
      vector: localVec,
      contentSha256: sha256Text(compositeText),
    });
    return mapped;
  }

  getMemoryQuotaSummary(agentId: string): {
    limit: number;
    total: number;
    regularCount: number;
    protectedCount: number;
    profileCount: number;
    pinnedCount: number;
    staleCount: number;
  } {
    const limit = Math.max(10, this.getServerSettings().memoryLimitPerAgent || 200);
    const now = nowIso();
    const rows = this.#db
      .prepare(
        `SELECT memory_type, tags_json, superseded_by_id, valid_until
         FROM memories
         WHERE agent_id = ?`,
      )
      .all(agentId) as Array<{
      memory_type: string;
      tags_json: string;
      superseded_by_id: string | null;
      valid_until: string | null;
    }>;

    let profileCount = 0;
    let pinnedCount = 0;
    let protectedCount = 0;
    let staleCount = 0;
    let regularCount = 0;

    for (const row of rows) {
      const isStale = Boolean(row.superseded_by_id) || (row.valid_until !== null && row.valid_until <= now);
      if (isStale) {
        staleCount += 1;
        continue;
      }
      const tags = parseJsonArray<string>(row.tags_json).map((t) => t.toLowerCase());
      const isProfile = row.memory_type === "user_profile" || tags.includes("user-profile");
      const isPinned = tags.includes("pinned") || tags.includes("essential") || tags.includes("core");
      if (isProfile) profileCount += 1;
      if (isPinned) pinnedCount += 1;
      if (isProfile || isPinned) {
        protectedCount += 1;
      } else {
        regularCount += 1;
      }
    }

    return {
      limit,
      total: rows.length,
      regularCount,
      protectedCount,
      profileCount,
      pinnedCount,
      staleCount,
    };
  }

  getMemory(memoryId: string): MemoryItem | null {
    const row = this.#db.prepare("SELECT * FROM memories WHERE id = ?").get(memoryId) as
      | MemoryRow
      | undefined;
    return row ? mapMemoryRow(row) : null;
  }

  deleteMemory(memoryId: string): boolean {
    return this.#db.prepare("DELETE FROM memories WHERE id = ?").run(memoryId).changes > 0;
  }

  /**
   * Owner-controlled memory sharing and promotion across channels or agents (AUD-004).
   */
  shareMemory(input: ShareMemoryInput): MemoryItem {
    const existing = this.getMemory(input.memoryId);
    if (!existing) {
      throw new Error(`Memory not found: ${input.memoryId}`);
    }
    const nextScope: MemoryScope = input.scope ?? existing.scope ?? "private";
    const existingSharedChannels = existing.sharedWithChannels ?? [];
    const existingSharedAgents = existing.sharedWithAgents ?? [];
    const nextSharedChannels =
      input.sharedWithChannels !== undefined
        ? Array.from(new Set(input.sharedWithChannels.map((id) => id.trim()).filter(Boolean)))
        : existingSharedChannels;
    const nextSharedAgents =
      input.sharedWithAgents !== undefined
        ? Array.from(new Set(input.sharedWithAgents.map((id) => id.trim()).filter(Boolean)))
        : existingSharedAgents;
    const nextNeedsReview = input.markReviewed === false ? (existing.needsReview ? 1 : 0) : 0;

    let nextTags = existing.tags.filter(
      (t) => t !== "global" && t !== "shared-agent" && t !== "shared-global",
    );
    if (nextScope === "shared-agent") {
      nextTags = nextTags.filter((t) => t !== "channel-private" && t !== "thread-private");
      nextTags.push("shared-agent");
    } else if (nextScope === "shared-global") {
      nextTags = nextTags.filter((t) => t !== "channel-private" && t !== "thread-private");
      nextTags.push("shared-global");
    } else if (nextScope === "channel" && !nextTags.includes("channel-private")) {
      nextTags.push("channel-private");
    }
    nextTags = Array.from(new Set(nextTags));

    this.#db
      .prepare(
        `UPDATE memories
         SET scope = ?,
             tags_json = ?,
             shared_channels_json = ?,
             shared_agents_json = ?,
             needs_review = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextScope,
        JSON.stringify(nextTags),
        JSON.stringify(nextSharedChannels),
        JSON.stringify(nextSharedAgents),
        nextNeedsReview,
        nowIso(),
        existing.id,
      );

    const updated = this.getMemory(existing.id);
    if (!updated) throw new Error(`Memory disappeared: ${existing.id}`);
    return updated;
  }

  /**
   * Owner-controlled revocation of cross-scope memory sharing (AUD-004).
   */
  revokeMemoryShare(input: RevokeMemoryShareInput): MemoryItem {
    const existing = this.getMemory(input.memoryId);
    if (!existing) {
      throw new Error(`Memory not found: ${input.memoryId}`);
    }
    const originScope: MemoryScope = existing.channelId ? "channel" : "private";
    const revokeAll = Boolean(input.resetToOrigin || (!input.channelId && !input.agentId));
    const existingSharedChannels = existing.sharedWithChannels ?? [];
    const existingSharedAgents = existing.sharedWithAgents ?? [];

    const nextScope: MemoryScope = revokeAll ? originScope : (existing.scope ?? originScope);
    const nextSharedChannels = revokeAll
      ? []
      : input.channelId
        ? existingSharedChannels.filter((id) => id !== input.channelId)
        : existingSharedChannels;
    const nextSharedAgents = revokeAll
      ? []
      : input.agentId
        ? existingSharedAgents.filter((id) => id !== input.agentId)
        : existingSharedAgents;

    let nextTags = [...existing.tags];
    if (revokeAll) {
      nextTags = nextTags.filter((t) => t !== "global" && t !== "shared-agent" && t !== "shared-global");
      if (originScope === "channel" && !nextTags.includes("channel-private")) {
        nextTags.push("channel-private");
      }
    }
    nextTags = Array.from(new Set(nextTags));

    this.#db
      .prepare(
        `UPDATE memories
         SET scope = ?,
             tags_json = ?,
             shared_channels_json = ?,
             shared_agents_json = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextScope,
        JSON.stringify(nextTags),
        JSON.stringify(nextSharedChannels),
        JSON.stringify(nextSharedAgents),
        nowIso(),
        existing.id,
      );

    const updated = this.getMemory(existing.id);
    if (!updated) throw new Error(`Memory disappeared: ${existing.id}`);
    return updated;
  }

  /**
   * Previews which channels and agents currently have read access to a memory (AUD-004).
   */
  previewMemoryAccess(memoryId: string): MemoryAccessPreview | null {
    const memory = this.getMemory(memoryId);
    if (!memory) return null;

    const allChannels = this.listChannels();
    const allAgents = this.listAgents();

    const accessibleChannelIds = allChannels
      .filter((ch) => {
        const checkAgents = Array.from(
          new Set([memory.agentId, ...(ch.ownerAgentId ? [ch.ownerAgentId] : []), ...ch.memberAgentIds]),
        );
        return checkAgents.some((agentId) => isMemoryVisibleInScope(memory, { agentId, channelId: ch.id }));
      })
      .map((ch) => ch.id);

    const accessibleAgentIds = allAgents
      .filter(
        (ag) =>
          isMemoryVisibleInScope(memory, {
            agentId: ag.id,
            threadId: memory.agentId === ag.id ? memory.threadId : null,
          }) ||
          allChannels.some(
            (ch) =>
              (ch.ownerAgentId === ag.id || ch.memberAgentIds.includes(ag.id)) &&
              isMemoryVisibleInScope(memory, { agentId: ag.id, channelId: ch.id }),
          ),
      )
      .map((ag) => ag.id);

    return {
      memoryId: memory.id,
      ownerAgentId: memory.agentId,
      scope: memory.scope ?? "private",
      originChannelId: memory.channelId ?? null,
      originThreadId: memory.threadId ?? null,
      sharedWithChannels: memory.sharedWithChannels ?? [],
      sharedWithAgents: memory.sharedWithAgents ?? [],
      accessibleChannelIds,
      accessibleAgentIds,
      visibleInOwnerPrivateThreads: isMemoryVisibleInScope(memory, {
        agentId: memory.agentId,
        threadId: memory.threadId,
      }),
      needsReview: Boolean(memory.needsReview),
    };
  }

  upsertTaggedSingletonMemory(
    agentId: string,
    singletonTag: string,
    content: string,
    extraTags: readonly string[] = [],
  ): MemoryItem {
    const cleanContent = content.trim().slice(0, 1200);
    const normalizedTag = singletonTag.trim().toLowerCase();
    const now = nowIso();
    const allTags = Array.from(
      new Set([normalizedTag, ...extraTags.map((t) => t.trim().toLowerCase()).filter(Boolean)]),
    );

    return this.#withTransaction(() => {
      const existing = this.listMemories(agentId).find((m) =>
        m.tags.some((t) => t.toLowerCase() === normalizedTag),
      );
      if (!existing) {
        return this.createMemory({
          agentId,
          content: cleanContent,
          tags: allTags,
        });
      }

      const mergedTags = Array.from(new Set([...existing.tags, ...allTags]));
      this.#db
        .prepare("UPDATE memories SET content = ?, tags_json = ?, updated_at = ? WHERE id = ?")
        .run(cleanContent, JSON.stringify(mergedTags), now, existing.id);

      const updated = this.getMemory(existing.id);
      if (!updated) throw new Error("Failed to read updated singleton memory.");
      return updated;
    });
  }

  // ---- Knowledge Sync Governance & Conflict State (SETUP-06) ----

  get knowledgeRag(): KnowledgeRagStore {
    return this.#knowledgeRagStore;
  }

  get notifications(): NotificationStore {
    return this.#notificationStore;
  }

  get dailyBriefs(): DailyBriefStore {
    return this.#dailyBriefStore;
  }

  get a2aTasks(): A2ATaskStore {
    return this.#a2aTaskStore;
  }

  get swarms(): SwarmAndByoaStore {
    return this.#swarmStore;
  }

  getKnowledgeSyncConfig(): KnowledgeSyncConfig {
    const raw = this.getSetting("setup_knowledge_sync_config");
    if (!raw) return KnowledgeSyncConfigSchema.parse({});
    try {
      return KnowledgeSyncConfigSchema.parse(JSON.parse(raw));
    } catch {
      return KnowledgeSyncConfigSchema.parse({});
    }
  }

  saveKnowledgeSyncConfig(config: KnowledgeSyncConfig): KnowledgeSyncConfig {
    const parsed = KnowledgeSyncConfigSchema.parse(config);
    this.setSetting("setup_knowledge_sync_config", JSON.stringify(parsed));
    return parsed;
  }

  listKnowledgeSyncConflicts(): KnowledgeSyncConflict[] {
    const raw = this.getSetting("setup_knowledge_sync_conflicts");
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const list: KnowledgeSyncConflict[] = [];
      for (const item of parsed) {
        const res = KnowledgeSyncConflictSchema.safeParse(item);
        if (res.success) list.push(res.data);
      }
      return list;
    } catch {
      return [];
    }
  }

  saveKnowledgeSyncConflicts(conflicts: KnowledgeSyncConflict[]): void {
    this.setSetting("setup_knowledge_sync_conflicts", JSON.stringify(conflicts.slice(0, 200)));
  }

  getKnowledgeSyncManifest(): Record<string, string> {
    const raw = this.getSetting("setup_knowledge_sync_manifest");
    if (!raw) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, string>)
        : {};
    } catch {
      return {};
    }
  }

  saveKnowledgeSyncManifest(manifest: Record<string, string>): void {
    this.setSetting("setup_knowledge_sync_manifest", JSON.stringify(manifest));
  }

  // ---- Automation: Routines, Webhooks, Workflows, Waits, Bridges & Outbound Queue ----

  listRoutines(agentId: string): RoutineItem[] {
    return this.#automationStore.listRoutines(agentId);
  }

  getRoutine(routineId: string): RoutineItem | null {
    return this.#automationStore.getRoutine(routineId);
  }

  listDueRoutines(referenceIso: string): RoutineItem[] {
    return this.#automationStore.listDueRoutines(referenceIso);
  }

  createRoutine(input: CreateRoutineInput): RoutineItem {
    return this.#withTransaction(() => {
      const routine = this.#automationStore.createRoutine(input);
      for (const link of input.handoffs ?? []) {
        if (!this.getAgent(link.toAgentId)) throw new Error("Routine handoff target no longer exists.");
        if (link.toAgentId === routine.agentId) throw new Error("Choose another agent for the handoff.");
        this.#automationStore.createRoutineFlowLink({
          ...link,
          routineId: routine.id,
          fromAgentId: routine.agentId,
        });
      }
      return routine;
    });
  }

  toggleRoutine(routineId: string, enabled: boolean): RoutineItem | null {
    return this.#automationStore.toggleRoutine(routineId, enabled);
  }

  updateRoutine(input: UpdateRoutineInput): RoutineItem {
    return this.#automationStore.updateRoutine(input);
  }

  markRoutineExecuted(
    routineId: string,
    intervalMinutes: number,
    status = "dispatched",
    preview = "",
    options?: { preserveNextRun?: boolean; missedCountDelta?: number },
  ): void {
    this.#automationStore.markRoutineExecuted(routineId, intervalMinutes, status, preview, options);
  }

  setRoutineQuotaHold(routineId: string, holdUntilIso: string, preview: string): RoutineItem | null {
    return this.#automationStore.setRoutineQuotaHold(routineId, holdUntilIso, preview);
  }

  fastForwardMissedRoutine(routineId: string, missedSlots: number, now?: Date): RoutineItem | null {
    return this.#automationStore.fastForwardMissedRoutine(routineId, missedSlots, now);
  }

  deleteRoutine(routineId: string): boolean {
    return this.#automationStore.deleteRoutine(routineId);
  }

  listWebhooks(): WebhookRoute[] {
    return this.#automationStore.listWebhooks();
  }

  getWebhookBySlug(slug: string): WebhookRoute | null {
    return this.#automationStore.getWebhookBySlug(slug);
  }

  createWebhook(input: CreateWebhookInput): WebhookRoute {
    return this.#automationStore.createWebhook(input);
  }

  recordWebhookTrigger(id: string): void {
    this.#automationStore.recordWebhookTrigger(id);
  }

  deleteWebhook(id: string): boolean {
    return this.#automationStore.deleteWebhook(id);
  }

  listWorkflows(): Workflow[] {
    return this.#automationStore.listWorkflows();
  }

  getWorkflow(id: string): Workflow | null {
    return this.#automationStore.getWorkflow(id);
  }

  createWorkflow(input: CreateWorkflowInput): Workflow {
    return this.#automationStore.createWorkflow(input);
  }

  updateWorkflow(input: UpdateWorkflowInput): Workflow | null {
    return this.#automationStore.updateWorkflow(input);
  }

  deleteWorkflow(id: string): boolean {
    return this.#automationStore.deleteWorkflow(id);
  }

  listWorkflowRuns(workflowId?: string): WorkflowRun[] {
    return this.#automationStore.listWorkflowRuns(workflowId);
  }

  listRunningWorkflowRuns(): WorkflowRun[] {
    return this.#automationStore.listRunningWorkflowRuns();
  }

  getRunSnapshot(id: string): { wf: Workflow; triggerNodeId?: string } | null {
    const row = this.#db.prepare("SELECT snapshot_json FROM workflow_runs WHERE id=?").get(id) as
      | { snapshot_json: string | null }
      | undefined;
    return row?.snapshot_json ? JSON.parse(row.snapshot_json) : null;
  }

  hasScheduleSlot(workflowId: string, slot: string) {
    return !!this.#db
      .prepare("SELECT 1 FROM workflow_runs WHERE workflow_id=? AND schedule_slot=?")
      .get(workflowId, slot);
  }

  getWorkflowRun(runId: string): WorkflowRun | null {
    return this.#automationStore.getWorkflowRun(runId);
  }

  createWorkflowRun(
    workflowId: string,
    input: string,
    stepResults: WorkflowStepResult[],
    triggeredBy: "manual" | "schedule" | "webhook" = "manual",
    snapshot?: { wf: Workflow; triggerNodeId?: string; scheduleSlot?: string },
  ): WorkflowRun {
    return this.#automationStore.createWorkflowRun(workflowId, input, stepResults, triggeredBy, snapshot);
  }

  updateWorkflowRun(
    runId: string,
    status: "running" | "waiting_approval" | "completed" | "interrupted" | "failed",
    stepResults: WorkflowStepResult[],
    completedAt: string | null = null,
    approvalMeta?: {
      suspendedAt?: string | null;
      pendingApprovalNodeId?: string | null;
      approvalPrompt?: string | null;
      approvalNote?: string | null;
    },
  ): WorkflowRun | null {
    return this.#automationStore.updateWorkflowRun(runId, status, stepResults, completedAt, approvalMeta);
  }

  // A lease alone cannot tell whether the recipient already accepted a request.
  // Persist the dispatch boundary before calling external I/O. If the process
  // loses the acknowledgement, a later worker must not replay it blindly.
  beginOutboundAttempt(id: string): boolean {
    const started = this.#db
      .prepare("UPDATE outbound_deliveries SET in_flight=1 WHERE id=? AND status='pending' AND in_flight=0")
      .run(id);
    if (started.changes) return true;
    this.markDeliveryUncertain(id);
    return false;
  }
  markDeliveryUncertain(id: string) {
    this.#db
      .prepare(
        "UPDATE outbound_deliveries SET status='uncertain',in_flight=0,last_error=?,updated_at=? WHERE id=? AND status='pending'",
      )
      .run("Delivery uncertain (timeout) — check destination before retrying.", new Date().toISOString(), id);
  }
  findOutboundByKey(key: string) {
    return this.#db
      .prepare(
        "SELECT id,status FROM outbound_deliveries WHERE json_extract(payload_json,'$.deliveryKey')=? ORDER BY rowid DESC LIMIT 1",
      )
      .get(key) as { id: string; status: "delivered" | "failed" | "pending" | "uncertain" } | undefined;
  }
  pendingWorkflowDeliveries() {
    return this.#db
      .prepare(
        `SELECT id FROM workflow_runs WHERE status='interrupted' AND step_results_json LIKE '%"sideEffectStatus":"pending"%'`,
      )
      .all() as Array<{ id: string }>;
  }
  hasDeliveredOutboundByDeliveryKey(deliveryKey: string): boolean {
    return this.#automationStore.hasDeliveredOutboundByDeliveryKey(deliveryKey);
  }

  listRoutineFlowLinks(routineId?: string): RoutineFlowLink[] {
    return this.#automationStore.listRoutineFlowLinks(routineId);
  }

  createRoutineFlowLink(input: CreateRoutineFlowLinkInput): RoutineFlowLink {
    return this.#automationStore.createRoutineFlowLink(input);
  }

  deleteRoutineFlowLink(id: string): boolean {
    return this.#automationStore.deleteRoutineFlowLink(id);
  }

  listAgentWaits(agentId?: string): AgentWait[] {
    return this.#automationStore.listAgentWaits(agentId);
  }

  createAgentWait(input: CreateAgentWaitInput): AgentWait {
    return this.#automationStore.createAgentWait(input);
  }

  wakeMatchingWaits(agentId: string, routineId?: string): AgentWait[] {
    return this.#automationStore.wakeMatchingWaits(agentId, routineId);
  }

  closeAgentWait(id: string, status: "closed" | "cancelled" = "closed"): AgentWait | null {
    return this.#automationStore.closeAgentWait(id, status);
  }

  listOpenAgentWaits(): AgentWait[] {
    return this.#automationStore.listOpenAgentWaits();
  }

  expireStaleOpenWaits(maxAgeMs = 7 * 86_400_000, now: Date = new Date()): AgentWait[] {
    return this.#automationStore.expireStaleOpenWaits(maxAgeMs, now);
  }

  listMessagingBridges(): MessagingBridge[] {
    return this.#automationStore.listMessagingBridges();
  }

  listMessagingBridgesWithTokens(): Array<{ bridge: MessagingBridge; botToken: string | null }> {
    return this.#automationStore.listMessagingBridgesWithTokens();
  }

  getMessagingBridge(id: string): MessagingBridge | null {
    return this.#automationStore.getMessagingBridge(id);
  }

  createMessagingBridge(input: CreateMessagingBridgeInput): MessagingBridge {
    return this.#automationStore.createMessagingBridge(input);
  }

  toggleMessagingBridge(id: string, enabled: boolean): MessagingBridge | null {
    return this.#automationStore.toggleMessagingBridge(id, enabled);
  }

  updateMessagingBridgeStatus(
    id: string,
    status: "active" | "idle" | "error" | "awaiting_qr",
    lastError: string | null,
    connectedIdentity?: string | null,
  ): void {
    this.#automationStore.updateMessagingBridgeStatus(id, status, lastError, connectedIdentity);
  }

  deleteMessagingBridge(id: string): boolean {
    return this.#automationStore.deleteMessagingBridge(id);
  }

  getBridgeChatThreadId(bridgeId: string, chatId: string): string | null {
    return this.#automationStore.getBridgeChatThreadId(bridgeId, chatId);
  }

  getOrCreateBridgeChatThread(input: {
    bridgeId: string;
    chatId: string;
    agentId: string;
    title: string;
  }): Thread {
    return this.#automationStore.getOrCreateBridgeChatThread(input);
  }

  enqueueOutboundDelivery(input: {
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    initialLease?: boolean;
  }): OutboundDeliveryRecord {
    return this.#automationStore.enqueueOutboundDelivery(input);
  }

  listDueOutboundDeliveries(nowIsoStr = nowIso(), limit = 25): OutboundDeliveryRecord[] {
    return this.#automationStore.listDueOutboundDeliveries(nowIsoStr, limit);
  }

  claimDueOutboundDeliveries(nowIsoStr = nowIso(), limit = 25, leaseMs = 60_000): OutboundDeliveryRecord[] {
    return this.#automationStore.claimDueOutboundDeliveries(nowIsoStr, limit, leaseMs);
  }

  markOutboundDeliverySucceeded(id: string): void {
    this.#automationStore.markOutboundDeliverySucceeded(id);
  }

  markOutboundDeliveryFailed(
    id: string,
    errorMessage: string,
    retryDelayMs?: number,
  ): {
    status: "pending" | "failed";
    attempts: number;
    nextRetryAt: string;
  } {
    return this.#automationStore.markOutboundDeliveryFailed(id, errorMessage, retryDelayMs);
  }

  listRecentOutboundDeliveries(limit = 30): OutboundDeliverySummary[] {
    return this.#automationStore.listRecentOutboundDeliveries(limit);
  }

  // ---- MCP Servers ----

  #encryptMcpSecretMap(map: Record<string, string>): string {
    const entries = Object.entries(map);
    if (entries.length === 0) return "{}";
    return this.#vaultStore.encryptColumnSecret(JSON.stringify(map)) ?? "{}";
  }

  #decryptMcpRow(row: McpServerRow): McpServerRow {
    return {
      ...row,
      env_json: this.#vaultStore.decryptColumnSecret(row.env_json) ?? "{}",
      headers_json: this.#vaultStore.decryptColumnSecret(row.headers_json) ?? "{}",
    };
  }

  listMcpServers(): McpServer[] {
    const rows = this.#db
      .prepare("SELECT * FROM mcp_servers ORDER BY created_at ASC")
      .all() as unknown as McpServerRow[];
    return rows.map((row) => mapMcpServerRow(this.#decryptMcpRow(row)));
  }

  getMcpServer(id: string): McpServer | null {
    const row = this.#db.prepare("SELECT * FROM mcp_servers WHERE id = ?").get(id) as
      | McpServerRow
      | undefined;
    return row ? mapMcpServerRow(this.#decryptMcpRow(row)) : null;
  }

  createMcpServer(input: CreateMcpServerInput): McpServer {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO mcp_servers (
          id, name, transport, command, args_json, env_json, url, headers_json,
          enabled, status, last_error, tools_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'disconnected', NULL, '[]', ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.transport,
        input.command ?? null,
        JSON.stringify(input.args ?? []),
        this.#encryptMcpSecretMap(input.env ?? {}),
        input.url ?? null,
        this.#encryptMcpSecretMap(input.headers ?? {}),
        input.enabled ? 1 : 0,
        now,
        now,
      );
    const created = this.getMcpServer(id);
    if (!created) throw new Error("Failed to create MCP server");
    return created;
  }

  toggleMcpServer(id: string, enabled: boolean): McpServer | null {
    this.#db
      .prepare("UPDATE mcp_servers SET enabled = ?, updated_at = ? WHERE id = ?")
      .run(enabled ? 1 : 0, nowIso(), id);
    return this.getMcpServer(id);
  }

  /** Update an existing MCP server while preserving masked secret entries untouched. */
  updateMcpServer(input: UpdateMcpServerInput): McpServer | null {
    const existing = this.getMcpServer(input.id);
    if (!existing) return null;

    const mergeMaskedMap = (
      nextMap: Record<string, string> | undefined,
      prevMap: Record<string, string>,
    ): Record<string, string> => {
      if (!nextMap) return prevMap;
      const merged: Record<string, string> = {};
      for (const [rawKey, rawVal] of Object.entries(nextMap)) {
        const key = rawKey.trim();
        if (!key) continue;
        if (rawVal === MCP_SECRET_MASK && prevMap[key] !== undefined) {
          merged[key] = prevMap[key];
        } else {
          merged[key] = rawVal;
        }
      }
      return merged;
    };

    const nextTransport = input.transport ?? existing.transport;
    const nextCommand = input.command !== undefined ? input.command?.trim() || null : existing.command;
    const nextUrl = input.url !== undefined ? input.url?.trim() || null : existing.url;
    const nextArgs = input.args !== undefined ? input.args : existing.args;
    const nextEnv = mergeMaskedMap(input.env, existing.env);
    const nextHeaders = mergeMaskedMap(input.headers, existing.headers);
    const nextEnabled = input.enabled !== undefined ? input.enabled : existing.enabled;

    this.#db
      .prepare(
        `UPDATE mcp_servers SET
          name = ?,
          transport = ?,
          command = ?,
          args_json = ?,
          env_json = ?,
          url = ?,
          headers_json = ?,
          enabled = ?,
          status = 'disconnected',
          last_error = NULL,
          updated_at = ?
        WHERE id = ?`,
      )
      .run(
        input.name ?? existing.name,
        nextTransport,
        nextTransport === "stdio" ? nextCommand : null,
        JSON.stringify(nextTransport === "stdio" ? nextArgs : []),
        this.#encryptMcpSecretMap(nextEnv),
        nextTransport === "http" ? nextUrl : null,
        this.#encryptMcpSecretMap(nextTransport === "http" ? nextHeaders : {}),
        nextEnabled ? 1 : 0,
        nowIso(),
        input.id,
      );
    return this.getMcpServer(input.id);
  }

  updateMcpServerProbe(
    id: string,
    status: "connected" | "disconnected" | "error",
    tools: McpToolDescriptor[],
    lastError: string | null,
  ): McpServer | null {
    // Preserve explicit per-tool `enabled: false` toggles across re-probes.
    const existing = this.getMcpServer(id);
    const disabledSet = new Set(
      (existing?.tools ?? []).filter((t) => t.enabled === false).map((t) => t.name),
    );
    const mergedTools =
      disabledSet.size > 0
        ? tools.map((t) => (disabledSet.has(t.name) ? { ...t, enabled: false } : t))
        : tools;
    this.#db
      .prepare(
        "UPDATE mcp_servers SET status = ?, tools_json = ?, last_error = ?, updated_at = ? WHERE id = ?",
      )
      .run(status, JSON.stringify(mergedTools), lastError, nowIso(), id);
    return this.getMcpServer(id);
  }

  toggleMcpServerTool(id: string, toolName: string, enabled: boolean): McpServer | null {
    const existing = this.getMcpServer(id);
    if (!existing) return null;
    const updatedTools = existing.tools.map((t) => (t.name === toolName ? { ...t, enabled } : t));
    this.#db
      .prepare("UPDATE mcp_servers SET tools_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(updatedTools), nowIso(), id);
    return this.getMcpServer(id);
  }

  deleteMcpServer(id: string): boolean {
    return this.#db.prepare("DELETE FROM mcp_servers WHERE id = ?").run(id).changes > 0;
  }

  // ---- Governed Skill & MCP Capability Catalog (SETUP-05) ----

  listCapabilityGovernanceRecords(): CapabilityGovernanceRecord[] {
    const raw = this.getSetting("setup_capability_catalog_governance");
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const valid: CapabilityGovernanceRecord[] = [];
      for (const item of parsed) {
        const res = CapabilityGovernanceRecordSchema.safeParse(item);
        if (res.success) valid.push(res.data);
      }
      return valid;
    } catch {
      return [];
    }
  }

  getCapabilityGovernance(kind: CapabilityKind, key: string): CapabilityGovernanceRecord | null {
    const norm = key.trim().toLowerCase();
    return (
      this.listCapabilityGovernanceRecords().find(
        (item) => item.kind === kind && item.key.toLowerCase() === norm,
      ) ?? null
    );
  }

  upsertCapabilityGovernance(input: UpsertCapabilityGovernanceInput): CapabilityGovernanceRecord {
    const normKey = input.key.trim().toLowerCase();
    const existingList = this.listCapabilityGovernanceRecords();
    const prev = existingList.find((item) => item.kind === input.kind && item.key.toLowerCase() === normKey);
    const nextRecord: CapabilityGovernanceRecord = CapabilityGovernanceRecordSchema.parse({
      id: `${input.kind}:${normKey}`,
      kind: input.kind,
      key: normKey,
      name: input.name ?? prev?.name ?? input.key.trim(),
      scope: input.scope ?? prev?.scope,
      source: input.source ?? prev?.source ?? "local",
      version: input.version ?? prev?.version ?? "1.0.0",
      ownerAgentId: input.ownerAgentId !== undefined ? input.ownerAgentId : (prev?.ownerAgentId ?? null),
      allowedAgentIds: input.allowedAgentIds ?? prev?.allowedAgentIds ?? [],
      permissionLevel: input.permissionLevel ?? prev?.permissionLevel ?? "external",
      dependencies: input.dependencies ?? prev?.dependencies ?? [],
      verificationStatus: input.verificationStatus ?? prev?.verificationStatus ?? "unverified",
      verificationNotes: input.verificationNotes ?? prev?.verificationNotes ?? "",
      enabled: input.enabled ?? prev?.enabled ?? true,
      updatedAt: nowIso(),
    });
    const nextList = [
      nextRecord,
      ...existingList.filter((item) => !(item.kind === input.kind && item.key.toLowerCase() === normKey)),
    ];
    this.setSetting("setup_capability_catalog_governance", JSON.stringify(nextList));
    if (input.kind === "mcp" && input.enabled !== undefined) {
      this.toggleMcpServer(input.key.trim(), input.enabled);
    }
    return nextRecord;
  }

  deleteCapabilityGovernance(kind: CapabilityKind, key: string): boolean {
    const normKey = key.trim().toLowerCase();
    const existingList = this.listCapabilityGovernanceRecords();
    const filtered = existingList.filter(
      (item) => !(item.kind === kind && item.key.toLowerCase() === normKey),
    );
    if (filtered.length === existingList.length) return false;
    this.setSetting("setup_capability_catalog_governance", JSON.stringify(filtered));
    return true;
  }

  isCapabilityAllowedForAgent(
    kind: CapabilityKind,
    key: string,
    agentId: string,
  ): { allowed: boolean; reason?: string; record: CapabilityGovernanceRecord | null } {
    const record = this.getCapabilityGovernance(kind, key);
    if (!record) return { allowed: true, record: null };
    if (!record.enabled) {
      return {
        allowed: false,
        reason: `${kind.toUpperCase()} "${record.name}" is disabled in the governance catalog.`,
        record,
      };
    }
    if (record.verificationStatus === "blocked") {
      return {
        allowed: false,
        reason: `${kind.toUpperCase()} "${record.name}" is marked blocked (${record.verificationNotes || "governance policy"}).`,
        record,
      };
    }
    if (record.allowedAgentIds.length > 0 && !record.allowedAgentIds.includes(agentId)) {
      return {
        allowed: false,
        reason: `${kind.toUpperCase()} "${record.name}" is restricted to authorized agents and cannot be used by this agent.`,
        record,
      };
    }
    return { allowed: true, record };
  }

  // ---- Shared KV ----

  listSharedKv(namespace?: string): SharedKvItem[] {
    const rows = namespace
      ? (this.#db
          .prepare("SELECT * FROM shared_kv WHERE namespace = ? ORDER BY key ASC")
          .all(namespace) as unknown as SharedKvRow[])
      : (this.#db
          .prepare("SELECT * FROM shared_kv ORDER BY namespace ASC, key ASC")
          .all() as unknown as SharedKvRow[]);
    return rows.map(mapSharedKvRow);
  }

  setSharedKv(input: SetSharedKvInput): SharedKvItem {
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO shared_kv (namespace, key, value, updated_by_agent_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(namespace, key) DO UPDATE SET
           value = excluded.value,
           updated_by_agent_id = excluded.updated_by_agent_id,
           updated_at = excluded.updated_at`,
      )
      .run(input.namespace, input.key, input.value, input.updatedByAgentId ?? null, now);
    const row = this.#db
      .prepare("SELECT * FROM shared_kv WHERE namespace = ? AND key = ?")
      .get(input.namespace, input.key) as SharedKvRow | undefined;
    if (!row) throw new Error("Failed to write shared KV");
    return mapSharedKvRow(row);
  }

  deleteSharedKv(namespace: string, key: string): boolean {
    return (
      this.#db.prepare("DELETE FROM shared_kv WHERE namespace = ? AND key = ?").run(namespace, key).changes >
      0
    );
  }

  // ---- Vault, Proxies, Connectors & Portable Backup (VaultStore) ----

  async drillLiveSnapshot(workspaceRoot: string) {
    return runTransfer({
      type: "live",
      dbPath: this.path,
      workspaceRoot,
      credentials: this.#vaultStore.snapshotCredentials(),
    });
  }

  exportPortableBackup(
    destDbPath: string,
    options?: { passphrase?: string },
  ): { dbPath: string; keyFilePath: string; encryptedKey: boolean } {
    return this.#vaultStore.exportPortableBackup(destDbPath, options);
  }

  #readRawConfigImportBatches(): ConfigImportBatchRecord[] {
    const raw = this.getSetting(CONFIG_IMPORT_BATCHES_SETTING);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as ConfigImportBatchRecord[]) : [];
    } catch {
      return [];
    }
  }

  saveConfigImportBatch(record: ConfigImportBatchRecord): void {
    const existing = this.#readRawConfigImportBatches().filter((item) => item.id !== record.id);
    const next = [record, ...existing].slice(0, MAX_STORED_IMPORT_BATCHES);
    this.setSetting(CONFIG_IMPORT_BATCHES_SETTING, JSON.stringify(next));
  }

  detectBatchExternalSideEffects(batch: ConfigImportBatchRecord): string[] {
    const effects: string[] = [];

    if (batch.createdRoutineIds.length > 0) {
      const placeholders = batch.createdRoutineIds.map(() => "?").join(",");
      const executed = this.#db
        .prepare(
          `SELECT name, last_run_at, last_status FROM routines WHERE id IN (${placeholders}) AND last_run_at IS NOT NULL AND last_run_at >= ?`,
        )
        .all(...batch.createdRoutineIds, batch.appliedAt) as Array<{
        name: string;
        last_run_at: string;
        last_status: string | null;
      }>;
      for (const row of executed) {
        effects.push(
          `Routine "${row.name}" already ran (${row.last_status ?? "executed"} at ${row.last_run_at}).`,
        );
      }
    }

    if (batch.createdWorkflowIds.length > 0) {
      const placeholders = batch.createdWorkflowIds.map(() => "?").join(",");
      const wfRuns = this.#db
        .prepare(
          `SELECT workflow_id, status, started_at FROM workflow_runs WHERE workflow_id IN (${placeholders}) AND started_at >= ?`,
        )
        .all(...batch.createdWorkflowIds, batch.appliedAt) as Array<{
        workflow_id: string;
        status: string;
        started_at: string;
      }>;
      for (const run of wfRuns) {
        effects.push(`Workflow ${run.workflow_id} started run (${run.status} at ${run.started_at}).`);
      }
    }

    if (batch.createdAgentIds.length > 0) {
      const placeholders = batch.createdAgentIds.map(() => "?").join(",");
      const msgRow = this.#db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM messages WHERE agent_id IN (${placeholders}) AND created_at >= ?`,
        )
        .get(...batch.createdAgentIds, batch.appliedAt) as { cnt: number } | undefined;
      if ((msgRow?.cnt ?? 0) > 0) {
        effects.push(`Imported agent(s) already recorded ${msgRow?.cnt} conversation message(s).`);
      }

      const chRow = this.#db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM channel_messages WHERE sender_type = 'agent' AND sender_id IN (${placeholders}) AND created_at >= ?`,
        )
        .get(...batch.createdAgentIds, batch.appliedAt) as { cnt: number } | undefined;
      if ((chRow?.cnt ?? 0) > 0) {
        effects.push(`Imported agent(s) already posted ${chRow?.cnt} channel message(s).`);
      }
    }

    if (
      batch.createdAgentIds.length > 0 ||
      batch.createdRoutineIds.length > 0 ||
      batch.createdWorkflowIds.length > 0
    ) {
      const deliveryRow = this.#db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM outbound_deliveries WHERE created_at >= ? AND status IN ('delivered', 'pending')`,
        )
        .get(batch.appliedAt) as { cnt: number } | undefined;
      if ((deliveryRow?.cnt ?? 0) > 0) {
        effects.push(`${deliveryRow?.cnt} outbound delivery event(s) occurred since import.`);
      }
    }

    return effects;
  }

  listConfigImportBatches(): Array<
    ConfigImportBatchRecord & { canRollback: boolean; externalSideEffects: string[] }
  > {
    return this.#readRawConfigImportBatches().map((batch) => {
      const externalSideEffects =
        batch.status === "applied" ? this.detectBatchExternalSideEffects(batch) : [];
      return {
        ...batch,
        canRollback: batch.status === "applied" && externalSideEffects.length === 0,
        externalSideEffects,
      };
    });
  }

  getConfigImportBatch(
    batchId: string,
  ): (ConfigImportBatchRecord & { canRollback: boolean; externalSideEffects: string[] }) | null {
    const found = this.#readRawConfigImportBatches().find((item) => item.id === batchId);
    if (!found) return null;
    const externalSideEffects = found.status === "applied" ? this.detectBatchExternalSideEffects(found) : [];
    return {
      ...found,
      canRollback: found.status === "applied" && externalSideEffects.length === 0,
      externalSideEffects,
    };
  }

  markConfigImportBatchRolledBack(batchId: string, rolledBackAt: string): void {
    const existing = this.#readRawConfigImportBatches();
    const updated = existing.map((item) =>
      item.id === batchId ? { ...item, status: "rolled_back" as const, rolledBackAt } : item,
    );
    this.setSetting(CONFIG_IMPORT_BATCHES_SETTING, JSON.stringify(updated));
  }

  restoreSettingsSnapshot(input: {
    personalSettings?: PersonalSettings | null;
    serverSettings?: ServerSettings | null;
  }): void {
    if (input.personalSettings) {
      this.setSetting("personal_settings", JSON.stringify(input.personalSettings));
    }
    if (input.serverSettings) {
      const { auditLogs: _omitAuditLogs, ...persisted } = input.serverSettings;
      this.setSetting("server_settings", JSON.stringify(persisted));
    }
  }

  listBrowserProxies(): BrowserProxy[] {
    return this.#vaultStore.listBrowserProxies();
  }

  createBrowserProxy(input: CreateBrowserProxyInput): BrowserProxy {
    return this.#vaultStore.createBrowserProxy(input);
  }

  toggleBrowserProxy(id: string, enabled: boolean): BrowserProxy | null {
    return this.#vaultStore.toggleBrowserProxy(id, enabled);
  }

  deleteBrowserProxy(id: string): boolean {
    return this.#vaultStore.deleteBrowserProxy(id);
  }

  getBrowserProxySecret(id: string): (BrowserProxy & { password: string | null }) | null {
    return this.#vaultStore.getBrowserProxySecret(id);
  }

  saveConnectorConfig(connectorId: string, config: Record<string, unknown>): void {
    this.#vaultStore.saveConnectorConfig(connectorId, config);
  }

  getConnectorConfig<T extends Record<string, unknown>>(connectorId: string): T | null {
    return this.#vaultStore.getConnectorConfig<T>(connectorId);
  }

  deleteConnectorConfig(connectorId: string): boolean {
    return this.#vaultStore.deleteConnectorConfig(connectorId);
  }

  listVaultItems(): VaultItem[] {
    return this.#vaultStore.listVaultItems();
  }

  createVaultItem(input: CreateVaultItemInput): VaultItem {
    return this.#vaultStore.createVaultItem(input);
  }

  updateVaultItem(input: UpdateVaultItemInput): VaultItem | null {
    return this.#vaultStore.updateVaultItem(input);
  }

  generateVaultTotp(
    id: string,
    nowMs = Date.now(),
  ): { code: string; remainingSeconds: number; period: number } | null {
    return this.#vaultStore.generateVaultTotp(id, nowMs);
  }

  getVaultSecret(id: string): { item: VaultItem; secret: string } | null {
    return this.#vaultStore.getVaultSecret(id);
  }

  deleteVaultItem(id: string): boolean {
    return this.#vaultStore.deleteVaultItem(id);
  }

  getVaultSecretByQuery(query: string, itemType?: VaultItem["itemType"], agentId?: string): string | null {
    return this.#vaultStore.getVaultSecretByQuery(query, itemType, agentId);
  }

  getHostVaultSecretByQuery(query: string, itemType?: VaultItem["itemType"]): string | null {
    return this.#vaultStore.getHostVaultSecretByQuery(query, itemType);
  }

  // ---- Hosted Sites ----

  listHostedSites(): HostedSite[] {
    const rows = this.#db
      .prepare("SELECT * FROM hosted_sites ORDER BY created_at DESC")
      .all() as unknown as HostedSiteRow[];
    return rows.map(mapHostedSiteRow);
  }

  getHostedSite(id: string): HostedSite | null {
    const row = this.#db.prepare("SELECT * FROM hosted_sites WHERE id = ?").get(id) as
      | HostedSiteRow
      | undefined;
    return row ? mapHostedSiteRow(row) : null;
  }

  createHostedSite(input: CreateHostedSiteInput): HostedSite {
    const id = randomUUID();
    const now = nowIso();
    const status = input.autoStart === false ? "stopped" : "running";
    this.#db
      .prepare(
        `INSERT INTO hosted_sites (id, name, local_port, directory_path, agent_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name.trim(),
        input.localPort,
        input.directoryPath.trim(),
        input.agentId ?? null,
        status,
        now,
        now,
      );
    const created = this.getHostedSite(id);
    if (!created) throw new Error("Failed to create hosted site.");
    return created;
  }

  updateHostedSiteStatus(id: string, status: "running" | "stopped"): HostedSite | null {
    this.#db
      .prepare("UPDATE hosted_sites SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, nowIso(), id);
    return this.getHostedSite(id);
  }

  updateHostedSiteDirectory(id: string, directoryPath: string): HostedSite | null {
    this.#db
      .prepare("UPDATE hosted_sites SET directory_path = ?, updated_at = ? WHERE id = ?")
      .run(directoryPath.trim(), nowIso(), id);
    return this.getHostedSite(id);
  }

  deleteHostedSite(id: string): boolean {
    return this.#db.prepare("DELETE FROM hosted_sites WHERE id = ?").run(id).changes > 0;
  }

  // ---- Per-Agent Tool Permissions ----

  hasAgentToolPermission(agentId: string, toolName: string): boolean {
    const row = this.#db
      .prepare("SELECT granted FROM agent_permissions WHERE agent_id = ? AND tool_name = ?")
      .get(agentId, toolName) as { granted: number } | undefined;
    return row?.granted === 1;
  }

  grantAgentToolPermission(agentId: string, toolName: string): void {
    this.#db
      .prepare(
        `INSERT INTO agent_permissions (agent_id, tool_name, granted, created_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(agent_id, tool_name) DO UPDATE SET granted = 1, created_at = excluded.created_at`,
      )
      .run(agentId, toolName, nowIso());
  }

  revokeAgentPermissions(agentId: string): void {
    this.#db.prepare("DELETE FROM agent_permissions WHERE agent_id = ?").run(agentId);
  }

  // ---- Composer Prompt Templates ----

  listPromptTemplates(): PromptTemplate[] {
    const rows = this.#db
      .prepare("SELECT * FROM prompt_templates ORDER BY category ASC, command ASC")
      .all() as unknown as PromptTemplateRow[];
    return rows.map(mapPromptTemplateRow);
  }

  createPromptTemplate(input: CreatePromptTemplateInput): PromptTemplate {
    const id = randomUUID();
    const now = nowIso();
    const command = input.command.trim().replace(/^\/+/, "").toLowerCase();
    this.#db
      .prepare(
        `INSERT INTO prompt_templates (id, command, title, description, content, category, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'custom', ?, ?)`,
      )
      .run(id, command, input.title.trim(), input.description.trim(), input.content, now, now);
    const created = this.#db.prepare("SELECT * FROM prompt_templates WHERE id = ?").get(id) as
      | PromptTemplateRow
      | undefined;
    if (!created) throw new Error("Failed to create prompt template.");
    return mapPromptTemplateRow(created);
  }

  updatePromptTemplate(input: UpdatePromptTemplateInput): PromptTemplate | null {
    const existing = this.#db.prepare("SELECT * FROM prompt_templates WHERE id = ?").get(input.id) as
      | PromptTemplateRow
      | undefined;
    if (!existing) return null;
    const command =
      input.command !== undefined ? input.command.trim().replace(/^\/+/, "").toLowerCase() : existing.command;
    const title = input.title !== undefined ? input.title.trim() : existing.title;
    const description = input.description !== undefined ? input.description.trim() : existing.description;
    const content = input.content !== undefined ? input.content : existing.content;
    const now = nowIso();
    this.#db
      .prepare(
        "UPDATE prompt_templates SET command = ?, title = ?, description = ?, content = ?, updated_at = ? WHERE id = ?",
      )
      .run(command, title, description, content, now, input.id);
    const updated = this.#db.prepare("SELECT * FROM prompt_templates WHERE id = ?").get(input.id) as
      | PromptTemplateRow
      | undefined;
    return updated ? mapPromptTemplateRow(updated) : null;
  }

  deletePromptTemplate(id: string): boolean {
    const res = this.#db.prepare("DELETE FROM prompt_templates WHERE id = ?").run(id);
    return res.changes > 0;
  }

  // ---- Built-in Single-Owner Auth & Device Sessions (AuthStore) ----

  hasAuthUsers(): boolean {
    return this.#authStore.hasAuthUsers();
  }

  createAuthUser(input: { username: string; password: string; totpSecret?: string | null }): {
    id: string;
    username: string;
    createdAt: string;
  } {
    return this.#authStore.createAuthUser(input);
  }

  verifyAuthCredentials(username: string, password: string): { id: string; username: string } | null {
    return this.#authStore.verifyAuthCredentials(username, password);
  }

  verifyAuthCredentialsAsync(
    username: string,
    password: string,
  ): Promise<{ id: string; username: string } | null> {
    return this.#authStore.verifyAuthCredentialsAsync(username, password);
  }

  verifyOwnerPassword(password: string): boolean {
    return this.#authStore.verifyOwnerPassword(password);
  }

  verifyOwnerPasswordAsync(password: string): Promise<boolean> {
    return this.#authStore.verifyOwnerPasswordAsync(password);
  }

  updateOwnerPasswordAsync(
    currentPassword: string,
    newPassword: string,
  ): Promise<{ id: string; username: string } | null> {
    return this.#authStore.updateOwnerPasswordAsync(currentPassword, newPassword);
  }

  createAuthDeviceSession(input: {
    userId: string;
    deviceName: string;
    platform?: string;
    status?: AuthDeviceStatus;
    lastIp?: string | null;
    ttlDays?: number;
  }): { device: AuthDeviceSession; token: string } {
    return this.#authStore.createAuthDeviceSession(input);
  }

  authenticateDeviceToken(
    rawToken: string,
    clientIp?: string | null,
  ): { device: AuthDeviceSession; userId: string } | null {
    return this.#authStore.authenticateDeviceToken(rawToken, clientIp);
  }

  listAuthDevices(): AuthDeviceSession[] {
    return this.#authStore.listAuthDevices();
  }

  approveAuthDevice(deviceId: string): AuthDeviceSession | null {
    return this.#authStore.approveAuthDevice(deviceId);
  }

  revokeAuthDevice(deviceId: string): AuthDeviceSession | null {
    return this.#authStore.revokeAuthDevice(deviceId);
  }

  revokeAuthDeviceByToken(rawToken: string): AuthDeviceSession | null {
    return this.#authStore.revokeAuthDeviceByToken(rawToken);
  }

  getPrimaryAuthUser(): { id: string; username: string } | null {
    return this.#authStore.getPrimaryAuthUser();
  }

  hasAuthPasskeys(): boolean {
    return this.#authStore.hasAuthPasskeys();
  }

  listAuthPasskeys(userId?: string): AuthPasskeySummary[] {
    return this.#authStore.listAuthPasskeys(userId);
  }

  getAuthPasskeyByCredentialId(credentialId: string): AuthPasskeyRecord | null {
    return this.#authStore.getAuthPasskeyByCredentialId(credentialId);
  }

  createAuthPasskey(input: {
    userId: string;
    credentialId: string;
    label: string;
    publicKeyJwk: string;
    algorithm: number;
    signCount: number;
    transports?: string[];
  }): AuthPasskeySummary {
    return this.#authStore.createAuthPasskey(input);
  }

  touchAuthPasskeyUsage(id: string, nextSignCount: number): void {
    this.#authStore.touchAuthPasskeyUsage(id, nextSignCount);
  }

  deleteAuthPasskey(id: string): boolean {
    return this.#authStore.deleteAuthPasskey(id);
  }

  cleanupExpiredAuthDevices(nowIsoStr = nowIso()): number {
    return this.#authStore.cleanupExpiredAuthDevices(nowIsoStr);
  }

  // ---- Meeting Notes ----

  createMeetingNote(input: {
    agentId: string;
    threadId?: string | null;
    title: string;
    durationSeconds: number;
    transcript: string;
    summary: string;
    actionItems: string[];
    markdownPath?: string | null;
    memoryId?: string | null;
    audioSources?: ("microphone" | "system")[];
  }): MeetingNoteRecord {
    const id = randomUUID();
    const createdAt = nowIso();
    const sources = input.audioSources && input.audioSources.length > 0 ? input.audioSources : ["microphone"];
    this.#db
      .prepare(
        `INSERT INTO meeting_notes (
          id, agent_id, thread_id, title, duration_seconds, transcript, summary,
          action_items_json, markdown_path, memory_id, audio_sources_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.agentId,
        input.threadId ?? null,
        input.title,
        Math.max(0, Number(input.durationSeconds) || 0),
        input.transcript,
        input.summary,
        JSON.stringify(input.actionItems ?? []),
        input.markdownPath ?? null,
        input.memoryId ?? null,
        JSON.stringify(sources),
        createdAt,
      );
    const created = this.getMeetingNote(id);
    if (!created) {
      throw new Error("Failed to create meeting note.");
    }
    return created;
  }

  getMeetingNote(id: string): MeetingNoteRecord | null {
    const row = this.#db.prepare("SELECT * FROM meeting_notes WHERE id = ?").get(id) as
      | MeetingNoteRow
      | undefined;
    return row ? mapMeetingNoteRow(row) : null;
  }

  listMeetingNotes(agentId?: string, limit = 50): MeetingNoteRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = agentId
      ? (this.#db
          .prepare("SELECT * FROM meeting_notes WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?")
          .all(agentId, safeLimit) as unknown as MeetingNoteRow[])
      : (this.#db
          .prepare("SELECT * FROM meeting_notes ORDER BY created_at DESC LIMIT ?")
          .all(safeLimit) as unknown as MeetingNoteRow[]);
    return rows.map(mapMeetingNoteRow);
  }

  deleteMeetingNote(id: string): boolean {
    const res = this.#db.prepare("DELETE FROM meeting_notes WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }

  // ---- Agent Governance Proposal Drafts ----

  createGovernanceDraft(input: {
    id?: string;
    agent: Agent;
    proposedByAgentId?: string | null;
    proposedByAgentName: string;
    sourceTool: AgentGovernanceDraftSource;
    proposedMandatePolicy: string;
    proposedSystemPromptLocked: boolean;
    proposedSystemPrompt: string;
    createdAt?: string;
    expiresAt?: string;
  }): AgentGovernanceDraft {
    return this.#governanceDraftStore.create({
      id: input.id,
      agentId: input.agent.id,
      agentName: input.agent.name,
      proposedByAgentId: input.proposedByAgentId,
      proposedByAgentName: input.proposedByAgentName,
      sourceTool: input.sourceTool,
      proposedMandatePolicy: input.proposedMandatePolicy,
      proposedSystemPromptLocked: input.proposedSystemPromptLocked,
      proposedSystemPrompt: input.proposedSystemPrompt,
      profileFingerprint: computeAgentGovernanceProfileFingerprint(input.agent),
      createdAt: input.createdAt,
      expiresAt: input.expiresAt,
    });
  }

  getGovernanceDraft(draftId: string): AgentGovernanceDraft | null {
    return this.#governanceDraftStore.get(draftId);
  }

  sweepPendingGovernanceDrafts(nowMs = Date.now()): SweepTransition[] {
    return this.#governanceDraftStore.sweepPending((id) => this.getAgent(id), nowMs);
  }

  listGovernanceDrafts(options?: { agentId?: string; limit?: number }): AgentGovernanceDraft[] {
    return this.#governanceDraftStore.list(options);
  }

  consumePendingGovernanceDraft(
    draftId: string,
    decision: "approved" | "rejected",
    resolvedBy: string,
    reason?: string | null,
    nowMs = Date.now(),
  ): AgentGovernanceDraft | null {
    return this.#governanceDraftStore.consumePending(draftId, decision, resolvedBy, reason, nowMs);
  }
}
