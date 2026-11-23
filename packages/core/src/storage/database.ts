import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

import {
  type Agent,
  type AgentMailItem,
  type AgentStatus,
  type AgentWait,
  type AttachmentRef,
  type AuditLogCategory,
  type AuditLogEntry,
  type AuditLogListQuery,
  type AuditLogListResult,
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
  type CreateAgentWaitInput,
  type CreateBrowserProxyInput,
  type CreateChannelInput,
  type CreateHostedSiteInput,
  type CreateMcpServerInput,
  type CreateMemoryInput,
  type CreateMessagingBridgeInput,
  type CreatePromptTemplateInput,
  type CreateProviderAccountInput,
  type CreateRoutineFlowLinkInput,
  type CreateRoutineInput,
  type CreateVaultItemInput,
  type CreateWebhookInput,
  type CreateWorkflowInput,
  DEFAULT_PERSONAL_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  type ExecutionSandbox,
  type HostedSite,
  type McpServer,
  type McpToolDescriptor,
  type McpTransport,
  type MemoryItem,
  type Message,
  type MessageBlock,
  type MessageRole,
  type MessageStatus,
  type MessagingBridge,
  type MessagingInboundMode,
  type MessagingPlatform,
  type PermissionMode,
  type PersonalSettings,
  PersonalSettingsSchema,
  type PromptTemplate,
  type ProviderAccount,
  type ProviderCredentialInput,
  type ProviderCredentialSummary,
  type QueueItem,
  type QueueStatus,
  type ReasoningEffort,
  type RoutineFlowLink,
  type RoutineItem,
  type SendAgentMailInput,
  type ServerSettings,
  ServerSettingsSchema,
  type SetSharedKvInput,
  type SharedKvItem,
  type Thread,
  type ToolCallRecord,
  type UpdateAgentInput,
  type UpdateChannelInput,
  type UpdatePromptTemplateInput,
  type UpdateRoutineInput,
  type UpdateVaultItemInput,
  type UpdateWorkflowInput,
  type UsageRecord,
  type UsageSummary,
  type VaultItem,
  type WebhookRoute,
  type Workflow,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowStepResult,
} from "@sapbot/contracts";
import { type DiscoveredCliAccount, readCliAccountTelemetry } from "../providers/account-discovery.js";
import { getCachedAccountUsageLimits, pickPrimaryQuotaSummary } from "../providers/usage-limits.js";
import { computeNextRunIso } from "../runtime/cron.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import { AuditStore, backfillAuditLogsFromServerSettings } from "./audit-store.js";

export interface VaultKeyProtector {
  isAvailable(): boolean;
  protect(plaintext: Buffer): string;
  unprotect(sealed: string): Buffer;
}

export interface SapBotDatabaseOptions {
  vaultKeyProtector?: VaultKeyProtector;
  vaultKeyFilePath?: string;
}

const ENCRYPTED_SECRET_PREFIX = "enc:v1:";
const VAULT_MASTER_KEY_HEX_SETTING = "vault_master_key_hex";
const VAULT_MASTER_KEY_SEALED_SETTING = "vault_master_key_sealed";

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
  readonly run?: (db: DatabaseSync) => void;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT '',
        accent TEXT NOT NULL DEFAULT 'emerald',
        provider_id TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT '',
        system_prompt TEXT NOT NULL DEFAULT '',
        workspace_path TEXT NOT NULL,
        permission_mode TEXT NOT NULL DEFAULT 'full-access',
        status TEXT NOT NULL DEFAULT 'idle',
        active_thread_id TEXT,
        custom_command TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_threads_agent ON threads(agent_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        reasoning TEXT NOT NULL DEFAULT '',
        tool_calls_json TEXT NOT NULL DEFAULT '[]',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at ASC, id ASC);

      CREATE TABLE IF NOT EXISTS message_queue (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        prompt TEXT NOT NULL,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_queue_agent ON message_queue(agent_id, status, position ASC);

      CREATE TABLE IF NOT EXISTS provider_sessions (
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        provider_id TEXT NOT NULL,
        external_session_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (agent_id, thread_id, provider_id)
      );

      CREATE TABLE IF NOT EXISTS provider_credentials (
        provider_id TEXT PRIMARY KEY,
        api_key TEXT,
        base_url TEXT,
        default_model TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memories_agent ON memories(agent_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS routines (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        interval_minutes INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        next_run_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_routines_agent ON routines(agent_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "extended_threads_mcp_workflows",
    sql: `
      ALTER TABLE threads ADD COLUMN parent_thread_id TEXT;
      ALTER TABLE threads ADD COLUMN compacted_summary TEXT NOT NULL DEFAULT '';
      ALTER TABLE threads ADD COLUMN token_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE threads ADD COLUMN context_limit INTEGER NOT NULL DEFAULT 128000;

      ALTER TABLE messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE messages ADD COLUMN reactions_json TEXT NOT NULL DEFAULT '{}';

      ALTER TABLE routines ADD COLUMN cron_expression TEXT;
      ALTER TABLE routines ADD COLUMN last_status TEXT;
      ALTER TABLE routines ADD COLUMN last_output_preview TEXT;

      CREATE TABLE IF NOT EXISTS mcp_servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        transport TEXT NOT NULL DEFAULT 'stdio',
        command TEXT,
        args_json TEXT NOT NULL DEFAULT '[]',
        env_json TEXT NOT NULL DEFAULT '{}',
        url TEXT,
        headers_json TEXT NOT NULL DEFAULT '{}',
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'disconnected',
        last_error TEXT,
        tools_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT '',
        owner_agent_id TEXT,
        member_agent_ids_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS channel_messages (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        sender_type TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        content TEXT NOT NULL,
        reply_to_id TEXT,
        mentions_json TEXT NOT NULL DEFAULT '[]',
        reactions_json TEXT NOT NULL DEFAULT '{}',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_channel_messages_channel ON channel_messages(channel_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS agent_mailbox (
        id TEXT PRIMARY KEY,
        from_agent_id TEXT,
        from_name TEXT NOT NULL,
        to_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        attachment_paths_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'unread',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_mailbox_to ON agent_mailbox(to_agent_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS shared_kv (
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_by_agent_id TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (namespace, key)
      );

      CREATE TABLE IF NOT EXISTS webhooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        secret TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        prompt_template TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_triggered_at TEXT,
        trigger_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        steps_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        input TEXT NOT NULL DEFAULT '',
        step_results_json TEXT NOT NULL DEFAULT '[]',
        started_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_runs_wf ON workflow_runs(workflow_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS messaging_bridges (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        name TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        bot_token TEXT,
        webhook_url TEXT,
        allowed_chat_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'idle',
        last_error TEXT,
        last_activity_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vault_items (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        username TEXT NOT NULL DEFAULT '',
        encrypted_secret TEXT NOT NULL,
        domain TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: "agent_metadata_and_settings",
    sql: `
      ALTER TABLE agents ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';
    `,
  },
  {
    version: 4,
    name: "phase1_accounts_usage_blocks_permissions",
    sql: `
      ALTER TABLE messages ADD COLUMN blocks_json TEXT NOT NULL DEFAULT '[]';

      CREATE TABLE IF NOT EXISTS provider_accounts (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        label TEXT NOT NULL,
        auth_type TEXT NOT NULL DEFAULT 'api-key',
        encrypted_api_key TEXT,
        base_url TEXT,
        default_model TEXT,
        is_active INTEGER NOT NULL DEFAULT 0,
        priority INTEGER NOT NULL DEFAULT 0,
        cooldown_until TEXT,
        last_error TEXT,
        last_used_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_provider_accounts_provider ON provider_accounts(provider_id, is_active DESC, priority ASC);

      CREATE TABLE IF NOT EXISTS usage_events (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        account_id TEXT,
        model TEXT NOT NULL DEFAULT '',
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_events_created ON usage_events(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_usage_events_provider ON usage_events(provider_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_permissions (
        agent_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        granted INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        PRIMARY KEY (agent_id, tool_name)
      );
    `,
  },
  {
    version: 5,
    name: "phase2_threads_and_prompt_templates",
    sql: `
      ALTER TABLE threads ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE threads ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS prompt_templates (
        id TEXT PRIMARY KEY,
        command TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'custom',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_prompt_templates_cmd ON prompt_templates(command ASC);
    `,
  },
  {
    version: 6,
    name: "phase3_workflows_waits_bridges_proxies_connectors",
    sql: `
      ALTER TABLE workflows ADD COLUMN nodes_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE workflows ADD COLUMN edges_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE workflows ADD COLUMN graph_revision INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE workflows ADD COLUMN webhook_slug TEXT;

      ALTER TABLE workflow_runs ADD COLUMN triggered_by TEXT NOT NULL DEFAULT 'manual';

      ALTER TABLE messaging_bridges ADD COLUMN inbound_mode TEXT NOT NULL DEFAULT 'webhook';
      ALTER TABLE messaging_bridges ADD COLUMN connected_identity TEXT;
      ALTER TABLE messaging_bridges ADD COLUMN allowed_senders_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE messaging_bridges ADD COLUMN media_enabled INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE IF NOT EXISTS routine_flow_links (
        id TEXT PRIMARY KEY,
        routine_id TEXT NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
        from_agent_id TEXT NOT NULL,
        to_agent_id TEXT NOT NULL,
        instruction TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_routine_flow_routine ON routine_flow_links(routine_id);

      CREATE TABLE IF NOT EXISTS agent_waits (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        thread_id TEXT,
        routine_id TEXT,
        request_text TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        woken_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_agent_waits_agent ON agent_waits(agent_id, status);

      CREATE TABLE IF NOT EXISTS browser_proxies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        scheme TEXT NOT NULL DEFAULT 'http',
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        username TEXT,
        password_encrypted TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS connector_credentials (
        connector_id TEXT PRIMARY KEY,
        config_json_encrypted TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 7,
    name: "hosted_sites_table",
    sql: `
      CREATE TABLE IF NOT EXISTS hosted_sites (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        local_port INTEGER NOT NULL,
        directory_path TEXT NOT NULL,
        agent_id TEXT,
        status TEXT NOT NULL DEFAULT 'running',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 8,
    name: "multi_account_email_profiles",
    sql: `
      ALTER TABLE provider_accounts ADD COLUMN email TEXT;
      ALTER TABLE provider_accounts ADD COLUMN plan TEXT;
      ALTER TABLE provider_accounts ADD COLUMN profile_dir TEXT;
      ALTER TABLE provider_accounts ADD COLUMN source TEXT NOT NULL DEFAULT 'sapbot';

      CREATE TABLE IF NOT EXISTS provider_account_sessions (
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        provider_id TEXT NOT NULL,
        account_id TEXT NOT NULL DEFAULT '',
        external_session_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (agent_id, thread_id, provider_id, account_id)
      );
    `,
  },
  {
    version: 9,
    name: "vault_totp_and_item_type",
    sql: `
      ALTER TABLE vault_items ADD COLUMN item_type TEXT NOT NULL DEFAULT 'login';
      ALTER TABLE vault_items ADD COLUMN encrypted_totp_secret TEXT;
    `,
  },
  {
    version: 10,
    name: "vault_allowed_agents",
    sql: `
      ALTER TABLE vault_items ADD COLUMN allowed_agent_ids_json TEXT NOT NULL DEFAULT '[]';
    `,
  },
  {
    version: 11,
    name: "linear_obsidian_chat_color_defaults",
    sql: `
      UPDATE settings
      SET value = REPLACE(
        REPLACE(value, '"chatColor":"#4B5BFF"', '"chatColor":"#1E1F25"'),
        '"chatColorLight":"#3B9EFF"',
        '"chatColorLight":"#111216"'
      )
      WHERE key = 'personal_settings';
    `,
  },
  {
    version: 12,
    name: "fts5_messages_and_memories",
    sql: `
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        message_id UNINDEXED,
        thread_id UNINDEXED,
        agent_id UNINDEXED,
        role UNINDEXED,
        content,
        reasoning,
        tokenize='unicode61'
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        memory_id UNINDEXED,
        agent_id UNINDEXED,
        content,
        tags_text,
        tokenize='unicode61'
      );

      INSERT INTO messages_fts (message_id, thread_id, agent_id, role, content, reasoning)
      SELECT id, thread_id, agent_id, role, content, reasoning FROM messages;

      INSERT INTO memories_fts (memory_id, agent_id, content, tags_text)
      SELECT id, agent_id, content, tags_json FROM memories;

      CREATE TRIGGER IF NOT EXISTS trg_messages_fts_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts (message_id, thread_id, agent_id, role, content, reasoning)
        VALUES (NEW.id, NEW.thread_id, NEW.agent_id, NEW.role, NEW.content, NEW.reasoning);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_messages_fts_au AFTER UPDATE OF content, reasoning, role ON messages BEGIN
        DELETE FROM messages_fts WHERE message_id = OLD.id;
        INSERT INTO messages_fts (message_id, thread_id, agent_id, role, content, reasoning)
        VALUES (NEW.id, NEW.thread_id, NEW.agent_id, NEW.role, NEW.content, NEW.reasoning);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_messages_fts_ad AFTER DELETE ON messages BEGIN
        DELETE FROM messages_fts WHERE message_id = OLD.id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_memories_fts_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts (memory_id, agent_id, content, tags_text)
        VALUES (NEW.id, NEW.agent_id, NEW.content, NEW.tags_json);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_memories_fts_au AFTER UPDATE OF content, tags_json ON memories BEGIN
        DELETE FROM memories_fts WHERE memory_id = OLD.id;
        INSERT INTO memories_fts (memory_id, agent_id, content, tags_text)
        VALUES (NEW.id, NEW.agent_id, NEW.content, NEW.tags_json);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_memories_fts_ad AFTER DELETE ON memories BEGIN
        DELETE FROM memories_fts WHERE memory_id = OLD.id;
      END;
    `,
  },
  {
    version: 13,
    name: "bridge_threads_and_outbound_deliveries",
    sql: `
      CREATE TABLE IF NOT EXISTS bridge_chat_threads (
        bridge_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (bridge_id, chat_id)
      );
      CREATE INDEX IF NOT EXISTS idx_bridge_chat_threads_thread ON bridge_chat_threads(thread_id);

      CREATE TABLE IF NOT EXISTS outbound_deliveries (
        id TEXT PRIMARY KEY,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 5,
        last_error TEXT,
        next_retry_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_outbound_deliveries_due ON outbound_deliveries(status, next_retry_at);
    `,
  },
  {
    version: 14,
    name: "fts5_skip_streaming_messages",
    sql: `
      DROP TRIGGER IF EXISTS trg_messages_fts_ai;
      DROP TRIGGER IF EXISTS trg_messages_fts_au;
      DELETE FROM messages_fts WHERE message_id IN (SELECT id FROM messages WHERE status = 'streaming');

      CREATE TRIGGER IF NOT EXISTS trg_messages_fts_ai AFTER INSERT ON messages WHEN NEW.status != 'streaming' BEGIN
        INSERT INTO messages_fts (message_id, thread_id, agent_id, role, content, reasoning)
        VALUES (NEW.id, NEW.thread_id, NEW.agent_id, NEW.role, NEW.content, NEW.reasoning);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_messages_fts_au AFTER UPDATE OF status, content, reasoning, role ON messages BEGIN
        DELETE FROM messages_fts WHERE message_id = OLD.id;
        INSERT INTO messages_fts (message_id, thread_id, agent_id, role, content, reasoning)
        SELECT NEW.id, NEW.thread_id, NEW.agent_id, NEW.role, NEW.content, NEW.reasoning
        WHERE NEW.status != 'streaming';
      END;
    `,
  },
  {
    version: 15,
    name: "denormalize_channel_metadata",
    sql: `
      ALTER TABLE channels ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
      ALTER TABLE channels ADD COLUMN browser_policy TEXT NOT NULL DEFAULT 'shared';
      ALTER TABLE channels ADD COLUMN keep_memories_in_channel INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE channels ADD COLUMN compacted_summary TEXT NOT NULL DEFAULT '';

      UPDATE channels SET
        instructions = COALESCE(
          (SELECT value FROM settings WHERE key = 'channel_instructions:' || channels.id),
          ''
        ),
        browser_policy = COALESCE(
          (SELECT value FROM settings WHERE key = 'channel_browser_policy:' || channels.id),
          'shared'
        ),
        keep_memories_in_channel = CASE
          WHEN (SELECT value FROM settings WHERE key = 'channel_keep_memories:' || channels.id) = 'false' THEN 0
          ELSE 1
        END,
        compacted_summary = COALESCE(
          (SELECT value FROM settings WHERE key = 'channel_compacted_summary:' || channels.id),
          ''
        );

      DELETE FROM settings
      WHERE key LIKE 'channel_instructions:%' ESCAPE '\\'
         OR key LIKE 'channel_browser_policy:%' ESCAPE '\\'
         OR key LIKE 'channel_keep_memories:%' ESCAPE '\\'
         OR key LIKE 'channel_compacted_summary:%' ESCAPE '\\';
    `,
  },
  {
    version: 16,
    name: "portable_agent_workspace_rel_path",
    sql: `
      ALTER TABLE agents ADD COLUMN workspace_rel_path TEXT;
    `,
  },
  {
    version: 17,
    name: "auth_users_and_devices",
    sql: `
      CREATE TABLE IF NOT EXISTS auth_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        totp_secret_enc TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_devices (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
        device_name TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'unknown',
        token_hash TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active',
        last_ip TEXT,
        last_seen_at TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_devices_token_hash ON auth_devices(token_hash);
      CREATE INDEX IF NOT EXISTS idx_auth_devices_user_status ON auth_devices(user_id, status);
    `,
  },
  {
    version: 18,
    name: "fts5_rowid_triggers",
    sql: `
      DROP TRIGGER IF EXISTS trg_messages_fts_ai;
      DROP TRIGGER IF EXISTS trg_messages_fts_au;
      DROP TRIGGER IF EXISTS trg_messages_fts_ad;
      DROP TRIGGER IF EXISTS trg_memories_fts_ai;
      DROP TRIGGER IF EXISTS trg_memories_fts_au;
      DROP TRIGGER IF EXISTS trg_memories_fts_ad;

      DELETE FROM messages_fts;
      INSERT INTO messages_fts (rowid, message_id, thread_id, agent_id, role, content, reasoning)
      SELECT rowid, id, thread_id, agent_id, role, content, reasoning
      FROM messages
      WHERE status != 'streaming';

      DELETE FROM memories_fts;
      INSERT INTO memories_fts (rowid, memory_id, agent_id, content, tags_text)
      SELECT rowid, id, agent_id, content, tags_json
      FROM memories;

      CREATE TRIGGER trg_messages_fts_ai AFTER INSERT ON messages WHEN NEW.status != 'streaming' BEGIN
        INSERT INTO messages_fts (rowid, message_id, thread_id, agent_id, role, content, reasoning)
        VALUES (NEW.rowid, NEW.id, NEW.thread_id, NEW.agent_id, NEW.role, NEW.content, NEW.reasoning);
      END;

      CREATE TRIGGER trg_messages_fts_au AFTER UPDATE OF status, content, reasoning, role ON messages BEGIN
        DELETE FROM messages_fts WHERE rowid = OLD.rowid;
        INSERT INTO messages_fts (rowid, message_id, thread_id, agent_id, role, content, reasoning)
        SELECT NEW.rowid, NEW.id, NEW.thread_id, NEW.agent_id, NEW.role, NEW.content, NEW.reasoning
        WHERE NEW.status != 'streaming';
      END;

      CREATE TRIGGER trg_messages_fts_ad AFTER DELETE ON messages BEGIN
        DELETE FROM messages_fts WHERE rowid = OLD.rowid;
      END;

      CREATE TRIGGER trg_memories_fts_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts (rowid, memory_id, agent_id, content, tags_text)
        VALUES (NEW.rowid, NEW.id, NEW.agent_id, NEW.content, NEW.tags_json);
      END;

      CREATE TRIGGER trg_memories_fts_au AFTER UPDATE OF content, tags_json ON memories BEGIN
        DELETE FROM memories_fts WHERE rowid = OLD.rowid;
        INSERT INTO memories_fts (rowid, memory_id, agent_id, content, tags_text)
        VALUES (NEW.rowid, NEW.id, NEW.agent_id, NEW.content, NEW.tags_json);
      END;

      CREATE TRIGGER trg_memories_fts_ad AFTER DELETE ON memories BEGIN
        DELETE FROM memories_fts WHERE rowid = OLD.rowid;
      END;
    `,
  },
  {
    version: 19,
    name: "audit_logs_table",
    sql: `
      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        actor TEXT NOT NULL,
        category TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_category_timestamp ON audit_logs(category, timestamp DESC);
    `,
    run: (db) => {
      backfillAuditLogsFromServerSettings(db);
    },
  },
];

function nowIso(): string {
  return new Date().toISOString();
}

function estimateTokenCount(text: string): number {
  return Math.ceil(text.length / 4);
}

function buildSafeFtsQuery(rawQuery: string): string | null {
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

function buildMatchSnippet(content: string, query: string, maxChars = 260): string {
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

function parseJsonArray<T>(raw: string | null | undefined, fallback: T[] = []): T[] {
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function parseJsonObject<T extends Record<string, unknown>>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

interface AgentMetadata {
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
  executionSandbox?: ExecutionSandbox;
}

interface AgentRow {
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

interface ThreadRow {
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

interface PromptTemplateRow {
  id: string;
  command: string;
  title: string;
  description: string;
  content: string;
  category: "builtin" | "custom";
  created_at: string;
  updated_at: string;
}

interface MessageRow {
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

interface QueueRow {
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

interface MemoryRow {
  id: string;
  agent_id: string;
  content: string;
  tags_json: string;
  created_at: string;
  updated_at: string;
}

interface RoutineRow {
  id: string;
  agent_id: string;
  name: string;
  prompt: string;
  interval_minutes: number;
  cron_expression?: string | null;
  enabled: number;
  last_run_at: string | null;
  next_run_at: string | null;
  last_status?: string | null;
  last_output_preview?: string | null;
  created_at: string;
}

interface CredentialRow {
  provider_id: string;
  api_key: string | null;
  base_url: string | null;
  default_model: string | null;
}

interface McpServerRow {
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

interface ChannelRow {
  id: string;
  name: string;
  topic: string;
  instructions?: string;
  owner_agent_id: string | null;
  member_agent_ids_json: string;
  status: ChannelStatus;
  browser_policy?: "shared" | "unrestricted" | "restricted";
  keep_memories_in_channel?: number;
  compacted_summary?: string;
  created_at: string;
  updated_at: string;
}

interface ChannelMessageRow {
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
  created_at: string;
}

interface AgentMailRow {
  id: string;
  from_agent_id: string | null;
  from_name: string;
  to_agent_id: string;
  subject: string;
  body: string;
  attachment_paths_json: string;
  status: "unread" | "delivered" | "completed";
  created_at: string;
}

interface SharedKvRow {
  namespace: string;
  key: string;
  value: string;
  updated_by_agent_id: string | null;
  updated_at: string;
}

interface WebhookRow {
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

interface WorkflowRow {
  id: string;
  name: string;
  description: string;
  steps_json: string;
  nodes_json?: string;
  edges_json?: string;
  graph_revision?: number;
  webhook_slug?: string | null;
  created_at: string;
  updated_at: string;
}

interface WorkflowRunRow {
  id: string;
  workflow_id: string;
  status: "running" | "completed" | "failed";
  input: string;
  triggered_by?: "manual" | "schedule" | "webhook";
  step_results_json: string;
  started_at: string;
  completed_at: string | null;
}

interface MessagingBridgeRow {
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
  enabled: number;
  status: "active" | "idle" | "error" | "awaiting_qr";
  last_error: string | null;
  last_activity_at: string | null;
  created_at: string;
}

interface RoutineFlowLinkRow {
  id: string;
  routine_id: string;
  from_agent_id: string;
  to_agent_id: string;
  instruction: string;
  created_at: string;
}

interface AgentWaitRow {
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

interface BrowserProxyRow {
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

interface VaultItemRow {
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

interface HostedSiteRow {
  id: string;
  name: string;
  local_port: number;
  directory_path: string;
  agent_id: string | null;
  status: "running" | "stopped";
  created_at: string;
  updated_at: string;
}

export class SapBotDatabase {
  #db: DatabaseSync;
  #auditStore!: AuditStore;
  readonly path: string;
  readonly #vaultKeyProtector?: VaultKeyProtector;
  readonly #vaultKeyFilePath: string | null;
  #vaultMasterKey: Buffer | null = null;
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

    this.#auditStore = new AuditStore(this.#db);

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

  #migrateLegacyPlaintextSecrets(): void {
    const hasLegacyHexKey = Boolean(this.getSetting(VAULT_MASTER_KEY_HEX_SETTING));
    const keyFilePath =
      this.#vaultKeyFilePath ?? (this.path !== ":memory:" ? `${this.path}.vault-key` : null);
    const needsKeySealUpgrade = Boolean(
      this.#vaultKeyProtector?.isAvailable() && keyFilePath && existsSync(keyFilePath),
    );
    if (hasLegacyHexKey || needsKeySealUpgrade) {
      this.#getVaultMasterKey();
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
        updateCred.run(this.#encryptColumnSecret(row.api_key), row.provider_id);
      }

      const updateBridge = this.#db.prepare("UPDATE messaging_bridges SET bot_token = ? WHERE id = ?");
      for (const row of legacyBridges) {
        updateBridge.run(this.#encryptColumnSecret(row.bot_token), row.id);
      }

      const updateWebhook = this.#db.prepare("UPDATE webhooks SET secret = ? WHERE id = ?");
      for (const row of legacyWebhooks) {
        updateWebhook.run(this.#encryptColumnSecret(row.secret) ?? row.secret, row.id);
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

  close(): void {
    this.#db.close();
  }

  /** Reopens the SQLite database file and reloads the vault master key after an on-disk portable backup restore. */
  reload(): void {
    try {
      this.#db.close();
    } catch {
      // Ignore if already closed
    }
    this.#vaultMasterKey = null;
    this.#txDepth = 0;
    this.#db = new DatabaseSync(this.path);
    this.#initialize();
  }

  /** Marks interrupted streaming messages and running queue items safely on startup. */
  recoverInterruptedState(): void {
    const now = nowIso();
    this.#withTransaction(() => {
      this.#db.prepare("UPDATE agents SET status = 'idle', updated_at = ? WHERE status = 'running'").run(now);
      this.#db
        .prepare(
          "UPDATE messages SET status = 'interrupted', error_message = COALESCE(error_message, 'Interrupted when SapBot exited.'), updated_at = ? WHERE status = 'streaming'",
        )
        .run(now);
      this.#db
        .prepare("UPDATE message_queue SET status = 'failed', completed_at = ? WHERE status = 'running'")
        .run(now);
      this.#db
        .prepare(
          "UPDATE workflow_runs SET status = 'failed', completed_at = COALESCE(completed_at, ?) WHERE status = 'running'",
        )
        .run(now);
    });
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
  } {
    const cutoffIso = new Date(Date.now() - Math.max(1, maxAgeDays) * 86_400_000).toISOString();
    const longCutoffIso = new Date(Date.now() - Math.max(30, maxAgeDays) * 86_400_000).toISOString();
    const usageCutoffIso = new Date(Date.now() - Math.max(90, maxAgeDays) * 86_400_000).toISOString();
    const keep = Math.max(0, Math.floor(keepRecent));
    const keepUsage = Math.max(keep, 5000);
    return this.#withTransaction(() => {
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
      return {
        queueDeleted: Number(queueRes.changes ?? 0),
        deliveriesDeleted: Number(deliveriesRes.changes ?? 0),
        usageDeleted: Number(usageRes.changes ?? 0),
        workflowRunsDeleted: Number(workflowRunsRes.changes ?? 0),
        mailboxDeleted: Number(mailboxRes.changes ?? 0),
        waitsDeleted: Number(waitsRes.changes ?? 0),
        auditLogsDeleted,
      };
    });
  }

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

  getPersonalSettings(): PersonalSettings {
    const raw = this.getSetting("personal_settings");
    if (!raw) return DEFAULT_PERSONAL_SETTINGS;
    try {
      return PersonalSettingsSchema.parse(JSON.parse(raw));
    } catch {
      return DEFAULT_PERSONAL_SETTINGS;
    }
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
    let base: ServerSettings;
    if (!raw) {
      base = DEFAULT_SERVER_SETTINGS;
    } else {
      try {
        base = ServerSettingsSchema.parse(JSON.parse(raw));
      } catch {
        base = DEFAULT_SERVER_SETTINGS;
      }
    }
    return {
      ...base,
      auditLogs: this.#auditStore.list({ limit: 200 }).logs,
    };
  }

  updateServerSettings(patch: Partial<ServerSettings>): ServerSettings {
    const merged = ServerSettingsSchema.parse({
      ...this.getServerSettings(),
      ...patch,
    });
    const { auditLogs: _omitAuditLogs, ...persisted } = merged;
    this.setSetting("server_settings", JSON.stringify(persisted));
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

  clearAuditLogs(): number {
    return this.#auditStore.clear();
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
    systemPrompt: string;
    workspacePath: string;
    workspaceRelPath?: string | null;
    permissionMode: PermissionMode;
    executionSandbox?: ExecutionSandbox;
    allowedFolders?: string[];
    excludedFolders?: string[];
    customCommand?: string | null;
    preferredAccountId?: string | null;
  }): { agent: Agent; defaultThread: Thread } {
    const id = params.id ?? randomUUID();
    const providerId = params.providerId?.trim() || this.getServerSettings().defaultProviderId;
    const threadId = randomUUID();
    const now = nowIso();
    const initialMeta: AgentMetadata = {
      ...(params.description ? { description: params.description } : {}),
      ...(params.preferredAccountId ? { preferredAccountId: params.preferredAccountId } : {}),
      ...(params.avatarShape ? { avatarShape: params.avatarShape } : {}),
      ...(params.chatColor !== undefined ? { chatColor: params.chatColor } : {}),
      ...(params.chatColorLight !== undefined ? { chatColorLight: params.chatColorLight } : {}),
      ...(params.executionSandbox ? { executionSandbox: params.executionSandbox } : {}),
      ...(params.allowedFolders ? { allowedFolders: params.allowedFolders } : {}),
      ...(params.excludedFolders ? { excludedFolders: params.excludedFolders } : {}),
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
      executionSandbox: input.executionSandbox ?? existing.executionSandbox,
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
        executionSandbox: source.executionSandbox,
        pinned: source.pinned,
        hidden: source.hidden,
        muted: source.muted,
      });
      return { agent: updated, defaultThread: created.defaultThread };
    });
  }

  clearThreadMessages(threadId: string): Thread {
    const thread = this.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    this.#db.prepare("DELETE FROM messages WHERE thread_id = ?").run(threadId);
    this.#db
      .prepare("UPDATE threads SET compacted_summary = '', token_count = 0, updated_at = ? WHERE id = ?")
      .run(nowIso(), threadId);
    return this.getThread(threadId) ?? thread;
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

  // ---- Threads, Branching & Compaction ----

  listThreads(agentId: string): Thread[] {
    const rows = this.#db
      .prepare("SELECT * FROM threads WHERE agent_id = ? ORDER BY updated_at DESC")
      .all(agentId) as unknown as ThreadRow[];
    return rows.map(mapThreadRow);
  }

  getThread(threadId: string): Thread | null {
    const row = this.#db.prepare("SELECT * FROM threads WHERE id = ?").get(threadId) as ThreadRow | undefined;
    return row ? mapThreadRow(row) : null;
  }

  createThread(agentId: string, title: string, parentThreadId: string | null = null): Thread {
    const id = randomUUID();
    const now = nowIso();
    this.#withTransaction(() => {
      this.#db
        .prepare(
          "INSERT INTO threads (id, agent_id, title, parent_thread_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(id, agentId, title, parentThreadId, now, now);
      this.#db
        .prepare("UPDATE agents SET active_thread_id = ?, updated_at = ? WHERE id = ?")
        .run(id, now, agentId);
    });
    const thread = this.getThread(id);
    if (!thread) throw new Error("Failed to create thread.");
    return thread;
  }

  renameThread(threadId: string, title: string): Thread {
    const existing = this.getThread(threadId);
    if (!existing) throw new Error(`Thread not found: ${threadId}`);
    const trimmed = title.trim() || existing.title;
    this.#db
      .prepare("UPDATE threads SET title = ?, updated_at = ? WHERE id = ?")
      .run(trimmed, nowIso(), threadId);
    return this.getThread(threadId) ?? existing;
  }

  setThreadHidden(threadId: string, isHidden: boolean): Thread {
    const existing = this.getThread(threadId);
    if (!existing) throw new Error(`Thread not found: ${threadId}`);
    this.#db
      .prepare("UPDATE threads SET is_hidden = ?, updated_at = ? WHERE id = ?")
      .run(isHidden ? 1 : 0, nowIso(), threadId);
    return this.getThread(threadId) ?? existing;
  }

  setThreadPinned(threadId: string, isPinned: boolean): Thread {
    const existing = this.getThread(threadId);
    if (!existing) throw new Error(`Thread not found: ${threadId}`);
    this.#db
      .prepare("UPDATE threads SET is_pinned = ?, updated_at = ? WHERE id = ?")
      .run(isPinned ? 1 : 0, nowIso(), threadId);
    return this.getThread(threadId) ?? existing;
  }

  deleteThread(threadId: string): boolean {
    const existing = this.getThread(threadId);
    if (!existing) return false;
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM bridge_chat_threads WHERE thread_id = ?").run(threadId);
      this.#db.prepare("DELETE FROM message_queue WHERE thread_id = ? AND status = 'queued'").run(threadId);
      this.#db.prepare("DELETE FROM agent_waits WHERE thread_id = ?").run(threadId);
      const result = this.#db.prepare("DELETE FROM threads WHERE id = ?").run(threadId);
      const remaining = this.listThreads(existing.agentId);
      const nextActive = remaining[0]?.id ?? null;
      this.#db
        .prepare(
          "UPDATE agents SET active_thread_id = ?, updated_at = ? WHERE id = ? AND active_thread_id = ?",
        )
        .run(nextActive, nowIso(), existing.agentId, threadId);
      return result.changes > 0;
    });
  }

  branchThread(sourceThreadId: string, upToMessageId?: string, customTitle?: string): Thread {
    const source = this.getThread(sourceThreadId);
    if (!source) throw new Error(`Thread not found: ${sourceThreadId}`);
    const messages = this.listAllMessages(sourceThreadId);
    const cutoffIdx = upToMessageId ? messages.findIndex((m) => m.id === upToMessageId) : -1;
    const slice = cutoffIdx >= 0 ? messages.slice(0, cutoffIdx + 1) : messages;

    return this.#withTransaction(() => {
      const nextThread = this.createThread(
        source.agentId,
        customTitle?.trim() || `${source.title} (Branch)`,
        source.id,
      );

      for (const msg of slice) {
        this.createMessage({
          threadId: nextThread.id,
          agentId: source.agentId,
          role: msg.role,
          status: msg.status,
          content: msg.content,
          reasoning: msg.reasoning,
          toolCalls: msg.toolCalls,
          attachments: msg.attachments,
          blocks: msg.blocks,
          reactions: msg.reactions,
          errorMessage: msg.errorMessage,
        });
      }
      return this.getThread(nextThread.id) ?? nextThread;
    });
  }

  pruneThreadToolOutputs(
    threadId: string,
    options?: {
      keepRecentMessages?: number;
      maxToolOutputChars?: number;
    },
  ): { prunedMessages: number; prunedToolCalls: number; tokensSaved: number } {
    const keepRecentMessages = Math.max(2, options?.keepRecentMessages ?? 6);
    const maxToolOutputChars = Math.max(120, options?.maxToolOutputChars ?? 420);
    const allMessages = this.listAllMessages(threadId);
    if (allMessages.length <= keepRecentMessages) {
      return { prunedMessages: 0, prunedToolCalls: 0, tokensSaved: 0 };
    }

    const candidates = allMessages.slice(0, allMessages.length - keepRecentMessages);
    let prunedMessages = 0;
    let prunedToolCalls = 0;
    let tokensSaved = 0;

    this.#withTransaction(() => {
      const now = nowIso();
      const updateStmt = this.#db.prepare(
        "UPDATE messages SET content = ?, reasoning = ?, tool_calls_json = ?, updated_at = ? WHERE id = ?",
      );

      for (const msg of candidates) {
        if (msg.pinned) continue;
        let msgModified = false;
        let nextContent = msg.content;
        let nextReasoning = msg.reasoning;

        const nextToolCalls = msg.toolCalls.map((tc) => {
          const out = tc.output ?? "";
          if (out.length <= maxToolOutputChars) return tc;
          msgModified = true;
          prunedToolCalls += 1;
          const head = out.slice(0, Math.floor(maxToolOutputChars * 0.65)).trimEnd();
          const tail = out.slice(-Math.floor(maxToolOutputChars * 0.25)).trimStart();
          const omittedChars = out.length - head.length - tail.length;
          return {
            ...tc,
            output: `${head}\n...[pruned ${omittedChars} chars of older tool output]...\n${tail}`,
          };
        });

        if (nextReasoning.length > 600) {
          nextReasoning = `${nextReasoning.slice(0, 480).trimEnd()}\n...[earlier reasoning pruned]`;
          msgModified = true;
        }

        if (msg.role === "assistant" && nextContent.length > 3200) {
          const prevTokens = estimateTokenCount(nextContent);
          const head = nextContent.slice(0, 1800).trimEnd();
          const tail = nextContent.slice(-800).trimStart();
          nextContent = `${head}\n\n...[pruned ${nextContent.length - head.length - tail.length} chars from earlier turn]...\n\n${tail}`;
          tokensSaved += Math.max(0, prevTokens - estimateTokenCount(nextContent));
          msgModified = true;
        }

        if (msgModified) {
          prunedMessages += 1;
          updateStmt.run(nextContent, nextReasoning, JSON.stringify(nextToolCalls), now, msg.id);
        }
      }

      if (tokensSaved > 0) {
        this.#db
          .prepare("UPDATE threads SET token_count = MAX(0, token_count - ?), updated_at = ? WHERE id = ?")
          .run(tokensSaved, now, threadId);
      }
    });

    return { prunedMessages, prunedToolCalls, tokensSaved };
  }

  compactThread(
    threadId: string,
    keepRecentCount = 6,
    options?: {
      customSummary?: string;
    },
  ): Thread {
    const thread = this.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    this.pruneThreadToolOutputs(threadId, { keepRecentMessages: keepRecentCount });
    const allMessages = this.listAllMessages(threadId);
    if (allMessages.length <= keepRecentCount) {
      return thread;
    }

    const toCompact = allMessages.slice(0, allMessages.length - keepRecentCount);
    const compactableMessages = toCompact.filter((m) => !m.pinned);
    if (compactableMessages.length === 0) {
      return thread;
    }

    const mentionedFiles = new Set<string>();
    const toolNames = new Set<string>();
    const bulletLines = compactableMessages.map((m) => {
      const fileMatches = m.content.match(/(?:\/[\w.-]+)+(?:\.[a-zA-Z0-9]{1,8})?/g) ?? [];
      for (const fileMatch of fileMatches) {
        if (fileMatch.length >= 4 && fileMatch.length <= 120) {
          mentionedFiles.add(fileMatch);
        }
      }
      for (const tc of m.toolCalls) {
        if (tc.name) toolNames.add(tc.name);
      }
      const preview = m.content.replace(/\s+/g, " ").trim().slice(0, 240);
      return `- [${m.role.toUpperCase()}]: ${preview}`;
    });

    const filesLine =
      mentionedFiles.size > 0 ? `Referenced paths: ${Array.from(mentionedFiles).slice(-14).join(", ")}` : "";
    const toolsLine =
      toolNames.size > 0 ? `Tools used: ${Array.from(toolNames).slice(0, 14).join(", ")}` : "";

    const synthesizedBlock = options?.customSummary?.trim()
      ? [
          `Compacted ${compactableMessages.length} earlier messages (${nowIso().slice(0, 16)}):`,
          filesLine,
          toolsLine,
          options.customSummary.trim(),
        ]
          .filter(Boolean)
          .join("\n")
      : [
          `Compacted ${compactableMessages.length} earlier messages (${nowIso().slice(0, 16)}):`,
          filesLine,
          toolsLine,
          ...bulletLines.slice(-25),
        ]
          .filter(Boolean)
          .join("\n");

    const nextSummary = [thread.compactedSummary ? `${thread.compactedSummary}\n` : "", synthesizedBlock]
      .filter(Boolean)
      .join("\n")
      .slice(-8_000);

    const idsToDelete = compactableMessages.map((m) => m.id);
    this.#withTransaction(() => {
      const delStmt = this.#db.prepare("DELETE FROM messages WHERE id = ?");
      for (const id of idsToDelete) {
        delStmt.run(id);
      }
      const remaining = this.listAllMessages(threadId);
      const tokenCount =
        estimateTokenCount(nextSummary) +
        remaining.reduce((sum, m) => sum + estimateTokenCount(m.content), 0);
      this.#db
        .prepare("UPDATE threads SET compacted_summary = ?, token_count = ?, updated_at = ? WHERE id = ?")
        .run(nextSummary, tokenCount, nowIso(), threadId);
    });

    return this.getThread(threadId) ?? thread;
  }

  updateThreadCompactedSummary(threadId: string, nextSummary: string): Thread | null {
    const thread = this.getThread(threadId);
    if (!thread) return null;
    const boundedSummary = nextSummary.trim().slice(-8_000);
    const remaining = this.listAllMessages(threadId);
    const tokenCount =
      estimateTokenCount(boundedSummary) +
      remaining.reduce((sum, m) => sum + estimateTokenCount(m.content), 0);
    this.#db
      .prepare("UPDATE threads SET compacted_summary = ?, token_count = ?, updated_at = ? WHERE id = ?")
      .run(boundedSummary, tokenCount, nowIso(), threadId);
    return this.getThread(threadId);
  }

  // ---- Messages, Pins & Reactions ----

  listAllMessages(threadId: string): Message[] {
    const rows = this.#db
      .prepare(
        "SELECT rowid AS _rowid, * FROM messages WHERE thread_id = ? ORDER BY created_at ASC, _rowid ASC",
      )
      .all(threadId) as unknown as MessageRow[];
    return rows.map(mapMessageRow);
  }

  listMessages(threadId: string, limit = 200): Message[] {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit) || 200));
    const rows = this.#db
      .prepare(
        `SELECT * FROM (
           SELECT rowid AS _rowid, * FROM messages WHERE thread_id = ? ORDER BY created_at DESC, _rowid DESC LIMIT ?
         ) ORDER BY created_at ASC, _rowid ASC`,
      )
      .all(threadId, safeLimit) as unknown as MessageRow[];
    return rows.map(mapMessageRow);
  }

  readMessageWindow(
    threadId: string,
    options?: {
      aroundMessageId?: string;
      before?: number;
      after?: number;
      limit?: number;
    },
  ): Message[] {
    const all = this.listAllMessages(threadId);
    if (options?.aroundMessageId) {
      const idx = all.findIndex((m) => m.id === options.aroundMessageId);
      if (idx >= 0) {
        const before = Math.max(0, Math.min(50, Math.floor(options.before ?? 5)));
        const after = Math.max(0, Math.min(50, Math.floor(options.after ?? 5)));
        return all.slice(Math.max(0, idx - before), Math.min(all.length, idx + after + 1));
      }
    }
    const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 30)));
    return all.slice(-limit);
  }

  searchMessagesFts(
    agentId: string,
    query: string,
    options?: {
      threadId?: string;
      limit?: number;
    },
  ): Array<{
    messageId: string;
    threadId: string;
    threadTitle: string;
    role: MessageRole;
    createdAt: string;
    snippet: string;
    score: number;
  }> {
    const rawQuery = query.trim();
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 20)));
    if (!rawQuery) return [];

    const ftsQuery = buildSafeFtsQuery(rawQuery);
    const results: Array<{
      messageId: string;
      threadId: string;
      threadTitle: string;
      role: MessageRole;
      createdAt: string;
      snippet: string;
      score: number;
    }> = [];
    const seenIds = new Set<string>();

    if (ftsQuery) {
      try {
        const rows = (
          options?.threadId
            ? this.#db
                .prepare(
                  `SELECT
                     m.id AS message_id,
                     m.thread_id,
                     COALESCE(t.title, 'Thread') AS thread_title,
                     m.role,
                     m.created_at,
                     m.content,
                     bm25(messages_fts, 0.0, 0.0, 0.0, 0.0, 2.0, 0.6) AS rank_score
                   FROM messages_fts
                   JOIN messages m ON m.id = messages_fts.message_id
                   LEFT JOIN threads t ON t.id = m.thread_id
                   WHERE messages_fts MATCH ? AND m.agent_id = ? AND m.thread_id = ?
                   ORDER BY rank_score ASC, m.created_at DESC
                   LIMIT ?`,
                )
                .all(ftsQuery, agentId, options.threadId, limit)
            : this.#db
                .prepare(
                  `SELECT
                     m.id AS message_id,
                     m.thread_id,
                     COALESCE(t.title, 'Thread') AS thread_title,
                     m.role,
                     m.created_at,
                     m.content,
                     bm25(messages_fts, 0.0, 0.0, 0.0, 0.0, 2.0, 0.6) AS rank_score
                   FROM messages_fts
                   JOIN messages m ON m.id = messages_fts.message_id
                   LEFT JOIN threads t ON t.id = m.thread_id
                   WHERE messages_fts MATCH ? AND m.agent_id = ?
                   ORDER BY rank_score ASC, m.created_at DESC
                   LIMIT ?`,
                )
                .all(ftsQuery, agentId, limit)
        ) as Array<{
          message_id: string;
          thread_id: string;
          thread_title: string;
          role: MessageRole;
          created_at: string;
          content: string;
          rank_score: number;
        }>;

        for (const row of rows) {
          seenIds.add(row.message_id);
          results.push({
            messageId: row.message_id,
            threadId: row.thread_id,
            threadTitle: row.thread_title,
            role: row.role,
            createdAt: row.created_at,
            snippet: buildMatchSnippet(row.content, rawQuery, 260),
            score: Number.isFinite(row.rank_score) ? Math.round(Math.abs(row.rank_score) * 1000) / 1000 : 1,
          });
        }
      } catch {
        // Fall through to deterministic LIKE fallback
      }
    }

    if (results.length < limit) {
      const remaining = limit - results.length;
      const likePattern = `%${rawQuery.replace(/[\\%_]/g, "\\$&")}%`;
      const likeRows = (
        options?.threadId
          ? this.#db
              .prepare(
                `SELECT
                   m.id AS message_id,
                   m.thread_id,
                   COALESCE(t.title, 'Thread') AS thread_title,
                   m.role,
                   m.created_at,
                   m.content
                 FROM messages m
                 LEFT JOIN threads t ON t.id = m.thread_id
                 WHERE m.agent_id = ? AND m.thread_id = ?
                   AND m.status != 'streaming'
                   AND (LOWER(m.content) LIKE LOWER(?) ESCAPE '\\' OR LOWER(m.reasoning) LIKE LOWER(?) ESCAPE '\\')
                 ORDER BY m.created_at DESC
                 LIMIT ?`,
              )
              .all(agentId, options.threadId, likePattern, likePattern, remaining + seenIds.size)
          : this.#db
              .prepare(
                `SELECT
                   m.id AS message_id,
                   m.thread_id,
                   COALESCE(t.title, 'Thread') AS thread_title,
                   m.role,
                   m.created_at,
                   m.content
                 FROM messages m
                 LEFT JOIN threads t ON t.id = m.thread_id
                 WHERE m.agent_id = ?
                   AND m.status != 'streaming'
                   AND (LOWER(m.content) LIKE LOWER(?) ESCAPE '\\' OR LOWER(m.reasoning) LIKE LOWER(?) ESCAPE '\\')
                 ORDER BY m.created_at DESC
                 LIMIT ?`,
              )
              .all(agentId, likePattern, likePattern, remaining + seenIds.size)
      ) as Array<{
        message_id: string;
        thread_id: string;
        thread_title: string;
        role: MessageRole;
        created_at: string;
        content: string;
      }>;

      for (const row of likeRows) {
        if (seenIds.has(row.message_id)) continue;
        seenIds.add(row.message_id);
        results.push({
          messageId: row.message_id,
          threadId: row.thread_id,
          threadTitle: row.thread_title,
          role: row.role,
          createdAt: row.created_at,
          snippet: buildMatchSnippet(row.content, rawQuery, 260),
          score: 0.25,
        });
        if (results.length >= limit) break;
      }
    }

    return results;
  }

  getMessage(id: string): Message | null {
    const row = this.#db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow | undefined;
    return row ? mapMessageRow(row) : null;
  }

  createMessage(params: {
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
    return this.#withTransaction(() => {
      const id = params.id ?? randomUUID();
      const now = nowIso();
      const addedTokens = estimateTokenCount(params.content);
      this.#db
        .prepare(
          `INSERT INTO messages (
            id, thread_id, agent_id, role, status, content, reasoning,
            tool_calls_json, attachments_json, blocks_json, reactions_json, error_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.threadId,
          params.agentId,
          params.role,
          params.status,
          params.content,
          params.reasoning ?? "",
          JSON.stringify(params.toolCalls ?? []),
          JSON.stringify(params.attachments ?? []),
          JSON.stringify(params.blocks ?? []),
          JSON.stringify(params.reactions ?? {}),
          params.errorMessage ?? null,
          now,
          now,
        );

      this.#db
        .prepare("UPDATE threads SET token_count = token_count + ?, updated_at = ? WHERE id = ?")
        .run(addedTokens, now, params.threadId);
      const created = this.getMessage(id);
      if (!created) throw new Error("Failed to read created message.");
      return created;
    });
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
    return this.#withTransaction(() => {
      const existing = this.getMessage(id);
      if (!existing) throw new Error(`Message not found: ${id}`);

      const now = nowIso();
      const nextContent = patch.content ?? existing.content;
      const tokenDelta = estimateTokenCount(nextContent) - estimateTokenCount(existing.content);

      this.#db
        .prepare(
          `UPDATE messages
           SET status = ?, content = ?, reasoning = ?, tool_calls_json = ?, attachments_json = ?, blocks_json = ?, error_message = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.status ?? existing.status,
          nextContent,
          patch.reasoning ?? existing.reasoning,
          JSON.stringify(patch.toolCalls ?? existing.toolCalls),
          JSON.stringify(patch.attachments ?? existing.attachments),
          JSON.stringify(patch.blocks ?? existing.blocks),
          patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
          now,
          id,
        );

      if (tokenDelta !== 0) {
        this.#db
          .prepare("UPDATE threads SET token_count = MAX(0, token_count + ?), updated_at = ? WHERE id = ?")
          .run(tokenDelta, now, existing.threadId);
      }

      const updated = this.getMessage(id);
      if (!updated) throw new Error(`Message disappeared: ${id}`);
      return updated;
    });
  }

  toggleMessagePin(messageId: string): Message | null {
    const existing = this.getMessage(messageId);
    if (!existing) return null;
    const nextPinned = existing.pinned ? 0 : 1;
    this.#db
      .prepare("UPDATE messages SET pinned = ?, updated_at = ? WHERE id = ?")
      .run(nextPinned, nowIso(), messageId);
    return this.getMessage(messageId);
  }

  toggleMessageReaction(messageId: string, emoji: string, actor = "user"): Message | null {
    return this.#withTransaction(() => {
      const existing = this.getMessage(messageId);
      if (!existing) {
        return null;
      }
      const reactions = { ...existing.reactions };
      const current = reactions[emoji] ?? [];
      if (current.includes(actor)) {
        const filtered = current.filter((a) => a !== actor);
        if (filtered.length === 0) {
          delete reactions[emoji];
        } else {
          reactions[emoji] = filtered;
        }
      } else {
        reactions[emoji] = [...current, actor];
      }
      this.#db
        .prepare("UPDATE messages SET reactions_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(reactions), nowIso(), messageId);
      return this.getMessage(messageId);
    });
  }

  deleteMessage(messageId: string): boolean {
    return this.#withTransaction(() => {
      const existing = this.getMessage(messageId);
      if (!existing) return false;
      const removedTokens = estimateTokenCount(existing.content);
      const res = this.#db.prepare("DELETE FROM messages WHERE id = ?").run(messageId);
      if (res.changes > 0 && removedTokens > 0) {
        this.#db
          .prepare("UPDATE threads SET token_count = MAX(0, token_count - ?), updated_at = ? WHERE id = ?")
          .run(removedTokens, nowIso(), existing.threadId);
      }
      return res.changes > 0;
    });
  }

  // ---- FIFO Queue ----

  enqueueMessage(params: {
    agentId: string;
    threadId: string;
    prompt: string;
    attachments: AttachmentRef[];
  }): QueueItem {
    return this.#withTransaction(() => {
      const id = randomUUID();
      const now = nowIso();
      const maxRow = this.#db
        .prepare("SELECT COALESCE(MAX(position), -1) AS max_pos FROM message_queue WHERE agent_id = ?")
        .get(params.agentId) as { max_pos: number };
      const position = maxRow.max_pos + 1;

      this.#db
        .prepare(
          `INSERT INTO message_queue (id, agent_id, thread_id, prompt, attachments_json, status, position, created_at)
           VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`,
        )
        .run(
          id,
          params.agentId,
          params.threadId,
          params.prompt,
          JSON.stringify(params.attachments),
          position,
          now,
        );

      const item = this.getQueueItem(id);
      if (!item) throw new Error("Failed to enqueue message.");
      return item;
    });
  }

  getQueueItem(id: string): QueueItem | null {
    const row = this.#db.prepare("SELECT * FROM message_queue WHERE id = ?").get(id) as QueueRow | undefined;
    return row ? mapQueueRow(row) : null;
  }

  listPendingQueue(agentId: string): QueueItem[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM message_queue WHERE agent_id = ? AND status IN ('queued', 'running') ORDER BY position ASC",
      )
      .all(agentId) as unknown as QueueRow[];
    return rows.map(mapQueueRow);
  }

  claimNextQueuedItem(agentId: string): QueueItem | null {
    return this.#withTransaction(() => {
      const active = this.#db
        .prepare("SELECT id FROM message_queue WHERE agent_id = ? AND status = 'running' LIMIT 1")
        .get(agentId);
      if (active) {
        return null;
      }
      const next = this.#db
        .prepare(
          "SELECT * FROM message_queue WHERE agent_id = ? AND status = 'queued' ORDER BY position ASC LIMIT 1",
        )
        .get(agentId) as QueueRow | undefined;
      if (!next) {
        return null;
      }
      const now = nowIso();
      this.#db
        .prepare("UPDATE message_queue SET status = 'running', started_at = ? WHERE id = ?")
        .run(now, next.id);
      return this.getQueueItem(next.id);
    });
  }

  finishQueueItem(id: string, status: "completed" | "cancelled" | "failed"): void {
    this.#db
      .prepare("UPDATE message_queue SET status = ?, completed_at = ? WHERE id = ?")
      .run(status, nowIso(), id);
  }

  cancelQueueItem(id: string): boolean {
    const result = this.#db
      .prepare(
        "UPDATE message_queue SET status = 'cancelled', completed_at = ? WHERE id = ? AND status = 'queued'",
      )
      .run(nowIso(), id);
    return result.changes > 0;
  }

  updateQueueItemPrompt(id: string, prompt: string): QueueItem | null {
    const clean = prompt.trim();
    if (!clean) return null;
    const res = this.#db
      .prepare("UPDATE message_queue SET prompt = ? WHERE id = ? AND status = 'queued'")
      .run(clean, id);
    return res.changes > 0 ? this.getQueueItem(id) : null;
  }

  reorderQueueItem(id: string, direction: "up" | "down"): boolean {
    const target = this.getQueueItem(id);
    if (target?.status !== "queued") return false;
    const queuedItems = this.listPendingQueue(target.agentId).filter((i) => i.status === "queued");
    const idx = queuedItems.findIndex((i) => i.id === id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    const swapItem = queuedItems[swapIdx];
    if (idx < 0 || !swapItem) return false;
    return this.#withTransaction(() => {
      this.#db
        .prepare("UPDATE message_queue SET position = ? WHERE id = ?")
        .run(swapItem.position, target.id);
      this.#db
        .prepare("UPDATE message_queue SET position = ? WHERE id = ?")
        .run(target.position, swapItem.id);
      return true;
    });
  }

  promoteQueueItemToFront(id: string): boolean {
    const target = this.getQueueItem(id);
    if (target?.status !== "queued") return false;
    return this.#withTransaction(() => {
      const minRow = this.#db
        .prepare(
          "SELECT MIN(position) AS min_pos FROM message_queue WHERE agent_id = ? AND status = 'queued' AND id != ?",
        )
        .get(target.agentId, id) as { min_pos: number | null } | undefined;
      if (minRow && typeof minRow.min_pos === "number" && target.position >= minRow.min_pos) {
        this.#db
          .prepare("UPDATE message_queue SET position = ? WHERE id = ? AND status = 'queued'")
          .run(minRow.min_pos - 1, id);
      }
      return true;
    });
  }

  listPinnedMessagesForAgent(agentId: string): Array<Message & { threadTitle: string }> {
    const rows = this.#db
      .prepare(
        `SELECT m.*, t.title AS thread_title
         FROM messages m
         LEFT JOIN threads t ON t.id = m.thread_id
         WHERE m.agent_id = ? AND m.pinned = 1
         ORDER BY m.created_at DESC
         LIMIT 100`,
      )
      .all(agentId) as unknown as Array<MessageRow & { thread_title?: string | null }>;
    return rows.map((row) => ({
      ...mapMessageRow(row),
      threadTitle: row.thread_title?.trim() || "Thread",
    }));
  }

  // ---- Provider Sessions & Credentials ----

  getProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    accountId?: string | null,
  ): string | null {
    if (accountId) {
      const scoped = this.#db
        .prepare(
          "SELECT external_session_id FROM provider_account_sessions WHERE agent_id = ? AND thread_id = ? AND provider_id = ? AND account_id = ?",
        )
        .get(agentId, threadId, providerId, accountId) as { external_session_id: string } | undefined;
      return scoped ? scoped.external_session_id : null;
    }

    const row = this.#db
      .prepare(
        "SELECT external_session_id FROM provider_sessions WHERE agent_id = ? AND thread_id = ? AND provider_id = ?",
      )
      .get(agentId, threadId, providerId) as { external_session_id: string } | undefined;
    return row ? row.external_session_id : null;
  }

  saveProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    externalSessionId: string,
    accountId?: string | null,
  ): void {
    const now = nowIso();
    if (accountId) {
      this.#db
        .prepare(
          `INSERT INTO provider_account_sessions (agent_id, thread_id, provider_id, account_id, external_session_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(agent_id, thread_id, provider_id, account_id)
           DO UPDATE SET external_session_id = excluded.external_session_id, updated_at = excluded.updated_at`,
        )
        .run(agentId, threadId, providerId, accountId, externalSessionId, now);
      return;
    }

    this.#db
      .prepare(
        `INSERT INTO provider_sessions (agent_id, thread_id, provider_id, external_session_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(agent_id, thread_id, provider_id)
         DO UPDATE SET external_session_id = excluded.external_session_id, updated_at = excluded.updated_at`,
      )
      .run(agentId, threadId, providerId, externalSessionId, now);
  }

  clearProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    accountId?: string | null,
  ): void {
    if (accountId) {
      this.#db
        .prepare(
          "DELETE FROM provider_account_sessions WHERE agent_id = ? AND thread_id = ? AND provider_id = ? AND account_id = ?",
        )
        .run(agentId, threadId, providerId, accountId);
    }
    this.#db
      .prepare("DELETE FROM provider_sessions WHERE agent_id = ? AND thread_id = ? AND provider_id = ?")
      .run(agentId, threadId, providerId);
  }

  saveProviderCredential(input: ProviderCredentialInput): ProviderCredentialSummary {
    return this.#withTransaction(() => {
      const existing = this.getProviderCredential(input.providerId);
      const apiKey = input.apiKey !== undefined ? input.apiKey.trim() || null : (existing?.apiKey ?? null);
      const baseUrl =
        input.baseUrl !== undefined ? input.baseUrl.trim() || null : (existing?.baseUrl ?? null);
      const defaultModel =
        input.defaultModel !== undefined
          ? input.defaultModel.trim() || null
          : (existing?.defaultModel ?? null);

      this.#db
        .prepare(
          `INSERT INTO provider_credentials (provider_id, api_key, base_url, default_model, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(provider_id) DO UPDATE SET
             api_key = excluded.api_key,
             base_url = excluded.base_url,
             default_model = excluded.default_model,
             updated_at = excluded.updated_at`,
        )
        .run(input.providerId, this.#encryptColumnSecret(apiKey), baseUrl, defaultModel, nowIso());

      const existingAccounts = this.listProviderAccounts(input.providerId);
      if (existingAccounts.length === 0 && (apiKey || baseUrl || defaultModel)) {
        this.createProviderAccount({
          providerId: input.providerId,
          label: "Primary Account",
          authType: apiKey ? "api-key" : baseUrl ? "custom-endpoint" : "local",
          apiKey: apiKey ?? undefined,
          baseUrl: baseUrl ?? undefined,
          defaultModel: defaultModel ?? undefined,
          priority: 0,
          activate: true,
        });
      } else if (existingAccounts.length > 0) {
        const primary = existingAccounts.find((a) => a.isActive) ?? existingAccounts[0];
        if (primary) {
          const encryptedKey = apiKey ? this.#encryptSecret(apiKey) : null;
          const nextAuthType =
            primary.authType === "subscription"
              ? "subscription"
              : apiKey
                ? "api-key"
                : baseUrl
                  ? "custom-endpoint"
                  : "local";
          this.#db
            .prepare(
              "UPDATE provider_accounts SET auth_type = ?, encrypted_api_key = ?, base_url = ?, default_model = ? WHERE id = ?",
            )
            .run(nextAuthType, encryptedKey, baseUrl, defaultModel, primary.id);
        }
      }

      return {
        providerId: input.providerId,
        hasApiKey: Boolean(apiKey),
        baseUrl,
        defaultModel,
      };
    });
  }

  #resolveVaultReferenceOrSecret(decrypted: string | null, agentId?: string): string | null {
    if (!decrypted) return null;
    const trimmed = decrypted.trim();
    if (trimmed.toLowerCase().startsWith("vault:")) {
      const vaultId = trimmed.slice("vault:".length).trim();
      if (!vaultId) {
        return null;
      }
      const resolved = this.getVaultSecret(vaultId);
      if (!resolved?.secret) {
        return null;
      }
      if (
        resolved.item.allowedAgentIds.length > 0 &&
        (!agentId || !resolved.item.allowedAgentIds.includes(agentId))
      ) {
        return null;
      }
      return resolved.secret;
    }
    return decrypted;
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
    const row = this.#db
      .prepare(
        "SELECT provider_id, api_key, base_url, default_model FROM provider_credentials WHERE provider_id = ?",
      )
      .get(providerId) as CredentialRow | undefined;
    if (!row) return null;
    return {
      providerId: row.provider_id,
      apiKey: this.#resolveVaultReferenceOrSecret(this.#decryptColumnSecret(row.api_key), agentId),
      baseUrl: row.base_url,
      defaultModel: row.default_model,
    };
  }

  listProviderCredentialSummaries(): ProviderCredentialSummary[] {
    const rows = this.#db
      .prepare("SELECT provider_id, api_key, base_url, default_model FROM provider_credentials")
      .all() as unknown as CredentialRow[];
    return rows.map((row) => ({
      providerId: row.provider_id,
      hasApiKey: Boolean(this.#decryptColumnSecret(row.api_key)),
      baseUrl: row.base_url,
      defaultModel: row.default_model,
    }));
  }

  // ---- Memories & Routines (with Cron) ----

  listMemories(agentId: string): MemoryItem[] {
    const rows = this.#db
      .prepare("SELECT * FROM memories WHERE agent_id = ? ORDER BY updated_at DESC")
      .all(agentId) as unknown as MemoryRow[];
    return rows.map(mapMemoryRow);
  }

  searchMemoriesFts(
    agentId: string,
    query: string,
    options?: {
      limit?: number;
      channelId?: string;
    },
  ): Array<MemoryItem & { score: number }> {
    const rawQuery = query.trim();
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 20)));
    if (!rawQuery) {
      return this.listMemories(agentId)
        .filter(
          (m) =>
            !m.tags.includes("channel-private") ||
            (options?.channelId ? m.tags.includes(`channel:${options.channelId}`) : false),
        )
        .slice(0, limit)
        .map((m) => ({ ...m, score: 1 }));
    }

    const ftsQuery = buildSafeFtsQuery(rawQuery);
    const results: Array<MemoryItem & { score: number }> = [];
    const seenIds = new Set<string>();

    const isVisible = (item: MemoryItem): boolean =>
      !item.tags.includes("channel-private") ||
      (options?.channelId ? item.tags.includes(`channel:${options.channelId}`) : false);

    if (ftsQuery) {
      try {
        const rows = this.#db
          .prepare(
            `SELECT
               m.*,
               bm25(memories_fts, 0.0, 0.0, 2.0, 0.8) AS rank_score
             FROM memories_fts
             JOIN memories m ON m.id = memories_fts.memory_id
             WHERE memories_fts MATCH ? AND m.agent_id = ?
             ORDER BY rank_score ASC, m.updated_at DESC
             LIMIT ?`,
          )
          .all(ftsQuery, agentId, limit * 2) as unknown as Array<MemoryRow & { rank_score: number }>;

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
           WHERE agent_id = ?
             AND (LOWER(content) LIKE LOWER(?) ESCAPE '\\' OR LOWER(tags_json) LIKE LOWER(?) ESCAPE '\\')
           ORDER BY updated_at DESC
           LIMIT ?`,
        )
        .all(agentId, likePattern, likePattern, limit * 2) as unknown as MemoryRow[];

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

    this.#withTransaction(() => {
      const existing = this.#db
        .prepare("SELECT * FROM memories WHERE agent_id = ? AND LOWER(TRIM(content)) = LOWER(?) LIMIT 1")
        .get(input.agentId, cleanContent) as MemoryRow | undefined;

      if (existing) {
        targetId = existing.id;
        const mergedTags = Array.from(
          new Set([...parseJsonArray<string>(existing.tags_json), ...(input.tags ?? [])]),
        );
        this.#db
          .prepare("UPDATE memories SET content = ?, tags_json = ?, updated_at = ? WHERE id = ?")
          .run(cleanContent, JSON.stringify(mergedTags), now, existing.id);
      } else {
        this.#db
          .prepare(
            "INSERT INTO memories (id, agent_id, content, tags_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .run(targetId, input.agentId, cleanContent, JSON.stringify(input.tags ?? []), now, now);
      }

      const overflow = this.#db
        .prepare(
          "SELECT id FROM memories WHERE agent_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT -1 OFFSET ?",
        )
        .all(input.agentId, limit) as Array<{ id: string }>;
      if (overflow.length > 0) {
        const delStmt = this.#db.prepare("DELETE FROM memories WHERE id = ?");
        for (const extra of overflow) {
          delStmt.run(extra.id);
        }
      }
    });

    const row = this.#db.prepare("SELECT * FROM memories WHERE id = ?").get(targetId) as
      | MemoryRow
      | undefined;
    if (!row) throw new Error("Failed to create memory.");
    return mapMemoryRow(row);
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

  listRoutines(agentId: string): RoutineItem[] {
    const rows = this.#db
      .prepare("SELECT * FROM routines WHERE agent_id = ? ORDER BY created_at ASC")
      .all(agentId) as unknown as RoutineRow[];
    return rows.map(mapRoutineRow);
  }

  getRoutine(routineId: string): RoutineItem | null {
    const row = this.#db.prepare("SELECT * FROM routines WHERE id = ?").get(routineId) as
      | RoutineRow
      | undefined;
    return row ? mapRoutineRow(row) : null;
  }

  listDueRoutines(referenceIso: string): RoutineItem[] {
    const rows = this.#db
      .prepare("SELECT * FROM routines WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?")
      .all(referenceIso) as unknown as RoutineRow[];
    return rows.map(mapRoutineRow);
  }

  createRoutine(input: CreateRoutineInput): RoutineItem {
    const id = randomUUID();
    const now = new Date();
    const cron = input.cronExpression?.trim() || null;
    const tz = this.getServerSettings().timezone;
    const nextRun = input.enabled ? computeNextRunIso(cron, input.intervalMinutes, now, tz) : null;
    this.#db
      .prepare(
        `INSERT INTO routines (
          id, agent_id, name, prompt, interval_minutes, cron_expression,
          enabled, last_run_at, next_run_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        input.agentId,
        input.name,
        input.prompt,
        input.intervalMinutes,
        cron,
        input.enabled ? 1 : 0,
        nextRun,
        now.toISOString(),
      );

    const row = this.#db.prepare("SELECT * FROM routines WHERE id = ?").get(id) as RoutineRow | undefined;
    if (!row) throw new Error("Failed to create routine.");
    return mapRoutineRow(row);
  }

  toggleRoutine(routineId: string, enabled: boolean): RoutineItem | null {
    const row = this.#db.prepare("SELECT * FROM routines WHERE id = ?").get(routineId) as
      | RoutineRow
      | undefined;
    if (!row) return null;
    const tz = this.getServerSettings().timezone;
    const nextRun = enabled
      ? computeNextRunIso(row.cron_expression ?? null, row.interval_minutes, new Date(), tz)
      : null;
    this.#db
      .prepare("UPDATE routines SET enabled = ?, next_run_at = ? WHERE id = ?")
      .run(enabled ? 1 : 0, nextRun, routineId);
    return this.getRoutine(routineId);
  }

  updateRoutine(input: UpdateRoutineInput): RoutineItem {
    return this.#withTransaction(() => {
      const existing = this.getRoutine(input.id);
      if (!existing) {
        throw new Error(`Routine not found: ${input.id}`);
      }
      const nextAgentId = input.agentId ?? existing.agentId;
      if (nextAgentId !== existing.agentId && !this.getAgent(nextAgentId)) {
        throw new Error(`Agent not found: ${nextAgentId}`);
      }
      const nextName = input.name ?? existing.name;
      const nextPrompt = input.prompt ?? existing.prompt;
      const nextIntervalMinutes = input.intervalMinutes ?? existing.intervalMinutes;
      const nextCron =
        input.cronExpression !== undefined ? input.cronExpression?.trim() || null : existing.cronExpression;
      const nextEnabled = input.enabled ?? existing.enabled;

      const scheduleChanged =
        nextIntervalMinutes !== existing.intervalMinutes || nextCron !== existing.cronExpression;
      const enabledChanged = nextEnabled !== existing.enabled;

      let nextRunAt = existing.nextRunAt;
      if (!nextEnabled) {
        nextRunAt = null;
      } else if (scheduleChanged || enabledChanged || !nextRunAt) {
        const tz = this.getServerSettings().timezone;
        nextRunAt = computeNextRunIso(nextCron, nextIntervalMinutes, new Date(), tz);
      }

      this.#db
        .prepare(
          `UPDATE routines
           SET agent_id = ?, name = ?, prompt = ?, interval_minutes = ?,
               cron_expression = ?, enabled = ?, next_run_at = ?
           WHERE id = ?`,
        )
        .run(
          nextAgentId,
          nextName,
          nextPrompt,
          nextIntervalMinutes,
          nextCron,
          nextEnabled ? 1 : 0,
          nextRunAt,
          input.id,
        );

      const updated = this.getRoutine(input.id);
      if (!updated) {
        throw new Error(`Failed to read updated routine: ${input.id}`);
      }
      return updated;
    });
  }

  markRoutineExecuted(routineId: string, intervalMinutes: number, status = "dispatched", preview = ""): void {
    const existing = this.getRoutine(routineId);
    const now = new Date();
    const tz = this.getServerSettings().timezone;
    const nextRun = computeNextRunIso(existing?.cronExpression ?? null, intervalMinutes, now, tz);
    this.#db
      .prepare(
        "UPDATE routines SET last_run_at = ?, next_run_at = ?, last_status = ?, last_output_preview = ? WHERE id = ?",
      )
      .run(now.toISOString(), nextRun, status, preview.slice(0, 300), routineId);
  }

  deleteRoutine(routineId: string): boolean {
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM routine_flow_links WHERE routine_id = ?").run(routineId);
      this.#db.prepare("DELETE FROM agent_waits WHERE routine_id = ?").run(routineId);
      return this.#db.prepare("DELETE FROM routines WHERE id = ?").run(routineId).changes > 0;
    });
  }

  // ---- MCP Servers ----

  listMcpServers(): McpServer[] {
    const rows = this.#db
      .prepare("SELECT * FROM mcp_servers ORDER BY created_at ASC")
      .all() as unknown as McpServerRow[];
    return rows.map(mapMcpServerRow);
  }

  getMcpServer(id: string): McpServer | null {
    const row = this.#db.prepare("SELECT * FROM mcp_servers WHERE id = ?").get(id) as
      | McpServerRow
      | undefined;
    return row ? mapMcpServerRow(row) : null;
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
        JSON.stringify(input.env ?? {}),
        input.url ?? null,
        JSON.stringify(input.headers ?? {}),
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

  updateMcpServerProbe(
    id: string,
    status: "connected" | "disconnected" | "error",
    tools: McpToolDescriptor[],
    lastError: string | null,
  ): McpServer | null {
    this.#db
      .prepare(
        "UPDATE mcp_servers SET status = ?, tools_json = ?, last_error = ?, updated_at = ? WHERE id = ?",
      )
      .run(status, JSON.stringify(tools), lastError, nowIso(), id);
    return this.getMcpServer(id);
  }

  deleteMcpServer(id: string): boolean {
    return this.#db.prepare("DELETE FROM mcp_servers WHERE id = ?").run(id).changes > 0;
  }

  // ---- Shared Channels, Mailbox & Shared KV ----

  listChannels(): Channel[] {
    const rows = this.#db
      .prepare("SELECT * FROM channels ORDER BY updated_at DESC")
      .all() as unknown as ChannelRow[];
    return rows.map(mapChannelRow);
  }

  getChannel(id: string): Channel | null {
    const row = this.#db.prepare("SELECT * FROM channels WHERE id = ?").get(id) as ChannelRow | undefined;
    return row ? mapChannelRow(row) : null;
  }

  createChannel(input: CreateChannelInput): Channel {
    const id = randomUUID();
    const now = nowIso();
    const members = Array.from(
      new Set([...(input.ownerAgentId ? [input.ownerAgentId] : []), ...(input.memberAgentIds ?? [])]),
    );
    this.#db
      .prepare(
        `INSERT INTO channels (
          id, name, topic, instructions, owner_agent_id, member_agent_ids_json,
          status, browser_policy, keep_memories_in_channel, compacted_summary, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', 'shared', 1, '', ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.topic ?? "",
        input.instructions ?? "",
        input.ownerAgentId ?? null,
        JSON.stringify(members),
        now,
        now,
      );
    const created = this.getChannel(id);
    if (!created) throw new Error("Failed to create channel");
    return created;
  }

  updateChannel(input: UpdateChannelInput): Channel {
    return this.#withTransaction(() => {
      const existing = this.getChannel(input.id);
      if (!existing) throw new Error(`Channel not found: ${input.id}`);
      const nextName = input.name ?? existing.name;
      const nextTopic = input.topic ?? existing.topic;
      const nextOwner = input.ownerAgentId !== undefined ? input.ownerAgentId : existing.ownerAgentId;
      const nextMembers = input.memberAgentIds ?? existing.memberAgentIds;
      const nextStatus = input.status ?? existing.status;
      const nextInstructions = input.instructions !== undefined ? input.instructions : existing.instructions;
      const nextBrowserPolicy =
        input.browserPolicy !== undefined ? input.browserPolicy : existing.browserPolicy;
      const nextKeepMemories =
        input.keepMemoriesInChannel !== undefined
          ? input.keepMemoriesInChannel
          : existing.keepMemoriesInChannel;

      this.#db
        .prepare(
          `UPDATE channels
           SET name = ?, topic = ?, instructions = ?, owner_agent_id = ?, member_agent_ids_json = ?,
               status = ?, browser_policy = ?, keep_memories_in_channel = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextName,
          nextTopic,
          nextInstructions,
          nextOwner,
          JSON.stringify(nextMembers),
          nextStatus,
          nextBrowserPolicy,
          nextKeepMemories ? 1 : 0,
          nowIso(),
          input.id,
        );
      return this.getChannel(input.id) ?? existing;
    });
  }

  deleteChannel(id: string): boolean {
    return this.#withTransaction(() => {
      this.#db
        .prepare(
          "DELETE FROM bridge_chat_threads WHERE bridge_id IN (SELECT id FROM messaging_bridges WHERE target_type = 'channel' AND target_id = ?)",
        )
        .run(id);
      this.#db
        .prepare("DELETE FROM messaging_bridges WHERE target_type = 'channel' AND target_id = ?")
        .run(id);
      this.#db.prepare("DELETE FROM webhooks WHERE target_type = 'channel' AND target_id = ?").run(id);
      this.#db
        .prepare("DELETE FROM outbound_deliveries WHERE target_type = 'channel' AND target_id = ?")
        .run(id);
      const changed = this.#db.prepare("DELETE FROM channels WHERE id = ?").run(id).changes > 0;
      if (changed) {
        this.#db
          .prepare("DELETE FROM settings WHERE key IN (?, ?, ?, ?)")
          .run(
            `channel_instructions:${id}`,
            `channel_browser_policy:${id}`,
            `channel_keep_memories:${id}`,
            `channel_compacted_summary:${id}`,
          );
      }
      return changed;
    });
  }

  clearChannelMessages(channelId: string): boolean {
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM channel_messages WHERE channel_id = ?").run(channelId);
      this.#db
        .prepare("UPDATE channels SET compacted_summary = '', updated_at = ? WHERE id = ?")
        .run(nowIso(), channelId);
      return true;
    });
  }

  compactChannel(
    channelId: string,
    keepRecentCount = 8,
    options?: {
      customSummary?: string;
    },
  ): Channel {
    const channel = this.getChannel(channelId);
    if (!channel) throw new Error(`Channel not found: ${channelId}`);
    const rows = this.#db
      .prepare(
        "SELECT rowid AS _rowid, * FROM channel_messages WHERE channel_id = ? ORDER BY created_at ASC, _rowid ASC",
      )
      .all(channelId) as unknown as ChannelMessageRow[];
    const allMessages = rows.map(mapChannelMessageRow);
    if (allMessages.length <= keepRecentCount) {
      return channel;
    }

    const toCompact = allMessages.slice(0, allMessages.length - keepRecentCount);
    const bulletLines = toCompact.map((m) => {
      const preview = m.content.replace(/\s+/g, " ").trim().slice(0, 220);
      return `- [${m.senderName}]: ${preview}`;
    });
    const synthesizedBlock = options?.customSummary?.trim()
      ? [
          `Compacted ${toCompact.length} earlier channel messages (${nowIso().slice(0, 16)}):`,
          options.customSummary.trim(),
        ].join("\n")
      : [
          `Compacted ${toCompact.length} earlier channel messages (${nowIso().slice(0, 16)}):`,
          ...bulletLines.slice(-25),
        ].join("\n");

    const nextSummary = [channel.compactedSummary ? `${channel.compactedSummary}\n` : "", synthesizedBlock]
      .filter(Boolean)
      .join("\n")
      .slice(-8_000);

    this.#withTransaction(() => {
      const delStmt = this.#db.prepare("DELETE FROM channel_messages WHERE id = ?");
      for (const msg of toCompact) {
        delStmt.run(msg.id);
      }
      this.#db
        .prepare("UPDATE channels SET compacted_summary = ?, updated_at = ? WHERE id = ?")
        .run(nextSummary, nowIso(), channelId);
    });
    return this.getChannel(channelId) ?? channel;
  }

  listChannelMessages(channelId: string, limit = 200): ChannelMessage[] {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit) || 200));
    const rows = this.#db
      .prepare(
        `SELECT * FROM (
           SELECT rowid AS _rowid, * FROM channel_messages WHERE channel_id = ? ORDER BY created_at DESC, _rowid DESC LIMIT ?
         ) ORDER BY created_at ASC, _rowid ASC`,
      )
      .all(channelId, safeLimit) as unknown as ChannelMessageRow[];
    return rows.map(mapChannelMessageRow);
  }

  createChannelMessage(params: {
    channelId: string;
    senderType: "user" | "agent" | "system";
    senderId: string;
    senderName: string;
    content: string;
    replyToId?: string | null;
    mentions?: string[];
    attachments?: AttachmentRef[];
  }): ChannelMessage {
    const id = randomUUID();
    const now = nowIso();
    return this.#withTransaction(() => {
      this.#db
        .prepare(
          `INSERT INTO channel_messages (
            id, channel_id, sender_type, sender_id, sender_name, content,
            reply_to_id, mentions_json, reactions_json, attachments_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
        )
        .run(
          id,
          params.channelId,
          params.senderType,
          params.senderId,
          params.senderName,
          params.content,
          params.replyToId ?? null,
          JSON.stringify(params.mentions ?? []),
          JSON.stringify(params.attachments ?? []),
          now,
        );
      this.#db.prepare("UPDATE channels SET updated_at = ? WHERE id = ?").run(now, params.channelId);
      const row = this.#db.prepare("SELECT * FROM channel_messages WHERE id = ?").get(id) as
        | ChannelMessageRow
        | undefined;
      if (!row) throw new Error("Failed to read channel message");
      return mapChannelMessageRow(row);
    });
  }

  toggleChannelMessageReaction(messageId: string, emoji: string, actor = "user"): ChannelMessage | null {
    return this.#withTransaction(() => {
      const row = this.#db.prepare("SELECT * FROM channel_messages WHERE id = ?").get(messageId) as
        | ChannelMessageRow
        | undefined;
      if (!row) {
        return null;
      }
      const msg = mapChannelMessageRow(row);
      const reactions = { ...msg.reactions };
      const list = reactions[emoji] ?? [];
      if (list.includes(actor)) {
        const next = list.filter((a) => a !== actor);
        if (next.length === 0) delete reactions[emoji];
        else reactions[emoji] = next;
      } else {
        reactions[emoji] = [...list, actor];
      }
      this.#db
        .prepare("UPDATE channel_messages SET reactions_json = ? WHERE id = ?")
        .run(JSON.stringify(reactions), messageId);
      const updated = this.#db.prepare("SELECT * FROM channel_messages WHERE id = ?").get(messageId) as
        | ChannelMessageRow
        | undefined;
      return updated ? mapChannelMessageRow(updated) : null;
    });
  }

  listAgentMail(toAgentId?: string): AgentMailItem[] {
    const rows = toAgentId
      ? (this.#db
          .prepare("SELECT * FROM agent_mailbox WHERE to_agent_id = ? ORDER BY created_at DESC LIMIT 100")
          .all(toAgentId) as unknown as AgentMailRow[])
      : (this.#db
          .prepare("SELECT * FROM agent_mailbox ORDER BY created_at DESC LIMIT 100")
          .all() as unknown as AgentMailRow[]);
    return rows.map(mapAgentMailRow);
  }

  createAgentMail(input: SendAgentMailInput): AgentMailItem {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO agent_mailbox (
          id, from_agent_id, from_name, to_agent_id, subject, body, attachment_paths_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'unread', ?)`,
      )
      .run(
        id,
        input.fromAgentId ?? null,
        input.fromName,
        input.toAgentId,
        input.subject,
        input.body,
        JSON.stringify(input.attachmentPaths ?? []),
        now,
      );
    const row = this.#db.prepare("SELECT * FROM agent_mailbox WHERE id = ?").get(id) as
      | AgentMailRow
      | undefined;
    if (!row) throw new Error("Failed to create agent mail");
    return mapAgentMailRow(row);
  }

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

  // ---- Webhooks & Multi-Step Workflows ----

  #mapWebhook(row: WebhookRow): WebhookRoute {
    return mapWebhookRow({
      ...row,
      secret: this.#decryptColumnSecret(row.secret) ?? "",
    });
  }

  listWebhooks(): WebhookRoute[] {
    const rows = this.#db
      .prepare("SELECT * FROM webhooks ORDER BY created_at DESC")
      .all() as unknown as WebhookRow[];
    return rows.map((row) => this.#mapWebhook(row));
  }

  getWebhookBySlug(slug: string): WebhookRoute | null {
    const row = this.#db.prepare("SELECT * FROM webhooks WHERE LOWER(slug) = LOWER(?) LIMIT 1").get(slug) as
      | WebhookRow
      | undefined;
    return row ? this.#mapWebhook(row) : null;
  }

  createWebhook(input: CreateWebhookInput): WebhookRoute {
    const duplicate = this.#db
      .prepare("SELECT id FROM webhooks WHERE LOWER(slug) = LOWER(?) LIMIT 1")
      .get(input.slug) as { id: string } | undefined;
    if (duplicate) {
      throw new Error(`Webhook slug "${input.slug}" already exists.`);
    }
    const id = randomUUID();
    const secret = input.secret?.trim() || randomBytes(16).toString("hex");
    const encryptedSecret = this.#encryptColumnSecret(secret) ?? secret;
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO webhooks (
          id, name, slug, secret, target_type, target_id, prompt_template,
          enabled, last_triggered_at, trigger_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`,
      )
      .run(
        id,
        input.name,
        input.slug,
        encryptedSecret,
        input.targetType,
        input.targetId,
        input.promptTemplate,
        input.enabled ? 1 : 0,
        now,
      );
    const row = this.#db.prepare("SELECT * FROM webhooks WHERE id = ?").get(id) as WebhookRow | undefined;
    if (!row) throw new Error("Failed to create webhook");
    return this.#mapWebhook(row);
  }

  recordWebhookTrigger(id: string): void {
    this.#db
      .prepare("UPDATE webhooks SET trigger_count = trigger_count + 1, last_triggered_at = ? WHERE id = ?")
      .run(nowIso(), id);
  }

  deleteWebhook(id: string): boolean {
    return this.#withTransaction(() => {
      this.#db
        .prepare("DELETE FROM outbound_deliveries WHERE target_type = 'webhook' AND target_id = ?")
        .run(id);
      return this.#db.prepare("DELETE FROM webhooks WHERE id = ?").run(id).changes > 0;
    });
  }

  listWorkflows(): Workflow[] {
    const rows = this.#db
      .prepare("SELECT * FROM workflows ORDER BY updated_at DESC")
      .all() as unknown as WorkflowRow[];
    return rows.map(mapWorkflowRow);
  }

  getWorkflow(id: string): Workflow | null {
    const row = this.#db.prepare("SELECT * FROM workflows WHERE id = ?").get(id) as WorkflowRow | undefined;
    return row ? mapWorkflowRow(row) : null;
  }

  createWorkflow(input: CreateWorkflowInput): Workflow {
    const slug = input.webhookSlug ?? null;
    if (slug) {
      const dup = this.#db
        .prepare("SELECT id FROM workflows WHERE LOWER(webhook_slug) = LOWER(?) LIMIT 1")
        .get(slug) as { id: string } | undefined;
      if (dup) {
        throw new Error(`Workflow webhookSlug "${slug}" already exists.`);
      }
    }
    const id = randomUUID();
    const now = nowIso();
    const nodes = input.nodes ?? [];
    const edges = input.edges ?? [];
    this.#db
      .prepare(
        `INSERT INTO workflows (
          id, name, description, steps_json, nodes_json, edges_json, graph_revision, webhook_slug, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.description,
        JSON.stringify(input.steps ?? []),
        JSON.stringify(nodes),
        JSON.stringify(edges),
        slug,
        now,
        now,
      );
    const wf = this.getWorkflow(id);
    if (!wf) throw new Error("Failed to create workflow");
    return wf;
  }

  updateWorkflow(input: UpdateWorkflowInput): Workflow | null {
    return this.#withTransaction(() => {
      const existing = this.getWorkflow(input.id);
      if (!existing) return null;
      const nextSlug = input.webhookSlug !== undefined ? input.webhookSlug : existing.webhookSlug;
      if (nextSlug) {
        const dup = this.#db
          .prepare("SELECT id FROM workflows WHERE LOWER(webhook_slug) = LOWER(?) AND id != ? LIMIT 1")
          .get(nextSlug, input.id) as { id: string } | undefined;
        if (dup) {
          throw new Error(`Workflow webhookSlug "${nextSlug}" already exists.`);
        }
      }
      const now = nowIso();
      this.#db
        .prepare(
          `UPDATE workflows
           SET name = ?, description = ?, steps_json = ?, nodes_json = ?, edges_json = ?,
               graph_revision = graph_revision + 1, webhook_slug = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.name ?? existing.name,
          input.description ?? existing.description,
          JSON.stringify(input.steps ?? existing.steps),
          JSON.stringify(input.nodes ?? existing.nodes),
          JSON.stringify(input.edges ?? existing.edges),
          nextSlug,
          now,
          input.id,
        );
      return this.getWorkflow(input.id);
    });
  }

  deleteWorkflow(id: string): boolean {
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM webhooks WHERE target_type = 'workflow' AND target_id = ?").run(id);
      return this.#db.prepare("DELETE FROM workflows WHERE id = ?").run(id).changes > 0;
    });
  }

  listWorkflowRuns(workflowId?: string): WorkflowRun[] {
    const rows = workflowId
      ? (this.#db
          .prepare("SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY started_at DESC LIMIT 50")
          .all(workflowId) as unknown as WorkflowRunRow[])
      : (this.#db
          .prepare("SELECT * FROM workflow_runs ORDER BY started_at DESC LIMIT 50")
          .all() as unknown as WorkflowRunRow[]);
    return rows.map(mapWorkflowRunRow);
  }

  createWorkflowRun(
    workflowId: string,
    input: string,
    stepResults: WorkflowStepResult[],
    triggeredBy: "manual" | "schedule" | "webhook" = "manual",
  ): WorkflowRun {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO workflow_runs (id, workflow_id, status, input, triggered_by, step_results_json, started_at, completed_at)
         VALUES (?, ?, 'running', ?, ?, ?, ?, NULL)`,
      )
      .run(id, workflowId, input, triggeredBy, JSON.stringify(stepResults), now);
    const row = this.#db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(id) as
      | WorkflowRunRow
      | undefined;
    if (!row) throw new Error("Failed to create workflow run");
    return mapWorkflowRunRow(row);
  }

  updateWorkflowRun(
    runId: string,
    status: "running" | "completed" | "failed",
    stepResults: WorkflowStepResult[],
    completedAt: string | null = null,
  ): WorkflowRun | null {
    this.#db
      .prepare("UPDATE workflow_runs SET status = ?, step_results_json = ?, completed_at = ? WHERE id = ?")
      .run(status, JSON.stringify(stepResults), completedAt, runId);
    const row = this.#db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(runId) as
      | WorkflowRunRow
      | undefined;
    return row ? mapWorkflowRunRow(row) : null;
  }

  // ---- Routine Flow Links & Agent Waits (Phase 3) ----

  listRoutineFlowLinks(routineId?: string): RoutineFlowLink[] {
    const rows = routineId
      ? (this.#db
          .prepare("SELECT * FROM routine_flow_links WHERE routine_id = ? ORDER BY created_at ASC")
          .all(routineId) as unknown as RoutineFlowLinkRow[])
      : (this.#db
          .prepare("SELECT * FROM routine_flow_links ORDER BY created_at ASC")
          .all() as unknown as RoutineFlowLinkRow[]);
    return rows.map(mapRoutineFlowLinkRow);
  }

  createRoutineFlowLink(input: CreateRoutineFlowLinkInput): RoutineFlowLink {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO routine_flow_links (id, routine_id, from_agent_id, to_agent_id, instruction, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.routineId, input.fromAgentId, input.toAgentId, input.instruction, now);
    const row = this.#db.prepare("SELECT * FROM routine_flow_links WHERE id = ?").get(id) as
      | RoutineFlowLinkRow
      | undefined;
    if (!row) throw new Error("Failed to create routine flow link");
    return mapRoutineFlowLinkRow(row);
  }

  deleteRoutineFlowLink(id: string): boolean {
    return this.#db.prepare("DELETE FROM routine_flow_links WHERE id = ?").run(id).changes > 0;
  }

  listAgentWaits(agentId?: string): AgentWait[] {
    const rows = agentId
      ? (this.#db
          .prepare("SELECT * FROM agent_waits WHERE agent_id = ? ORDER BY created_at DESC")
          .all(agentId) as unknown as AgentWaitRow[])
      : (this.#db
          .prepare("SELECT * FROM agent_waits ORDER BY created_at DESC")
          .all() as unknown as AgentWaitRow[]);
    return rows.map(mapAgentWaitRow);
  }

  createAgentWait(input: CreateAgentWaitInput): AgentWait {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO agent_waits (id, agent_id, thread_id, routine_id, request_text, note, status, woken_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, ?)`,
      )
      .run(
        id,
        input.agentId,
        input.threadId ?? null,
        input.routineId ?? null,
        input.requestText,
        input.note ?? "",
        now,
      );
    const row = this.#db.prepare("SELECT * FROM agent_waits WHERE id = ?").get(id) as
      | AgentWaitRow
      | undefined;
    if (!row) throw new Error("Failed to create agent wait");
    return mapAgentWaitRow(row);
  }

  wakeMatchingWaits(agentId: string, routineId?: string): AgentWait[] {
    const now = nowIso();
    return this.#withTransaction(() => {
      const openRows = (routineId
        ? this.#db
            .prepare(
              "SELECT * FROM agent_waits WHERE status = 'open' AND (routine_id = ? OR (agent_id = ? AND routine_id IS NULL))",
            )
            .all(routineId, agentId)
        : this.#db
            .prepare(
              "SELECT * FROM agent_waits WHERE status = 'open' AND agent_id = ? AND routine_id IS NULL",
            )
            .all(agentId)) as unknown as AgentWaitRow[];
      const woken: AgentWait[] = [];
      for (const row of openRows) {
        this.#db
          .prepare("UPDATE agent_waits SET status = 'woken', woken_at = ? WHERE id = ?")
          .run(now, row.id);
        const updated = this.#db.prepare("SELECT * FROM agent_waits WHERE id = ?").get(row.id) as
          | AgentWaitRow
          | undefined;
        if (updated) woken.push(mapAgentWaitRow(updated));
      }
      return woken;
    });
  }

  closeAgentWait(id: string, status: "closed" | "cancelled" = "closed"): AgentWait | null {
    this.#db.prepare("UPDATE agent_waits SET status = ? WHERE id = ?").run(status, id);
    const row = this.#db.prepare("SELECT * FROM agent_waits WHERE id = ?").get(id) as
      | AgentWaitRow
      | undefined;
    return row ? mapAgentWaitRow(row) : null;
  }

  listOpenAgentWaits(): AgentWait[] {
    const rows = this.#db
      .prepare("SELECT * FROM agent_waits WHERE status = 'open' ORDER BY created_at DESC")
      .all() as unknown as AgentWaitRow[];
    return rows.map(mapAgentWaitRow);
  }

  expireStaleOpenWaits(maxAgeMs = 7 * 86_400_000, now: Date = new Date()): AgentWait[] {
    const cutoffIso = new Date(now.getTime() - Math.max(1_000, maxAgeMs)).toISOString();
    return this.#withTransaction(() => {
      const staleRows = this.#db
        .prepare("SELECT * FROM agent_waits WHERE status = 'open' AND created_at < ?")
        .all(cutoffIso) as unknown as AgentWaitRow[];
      if (staleRows.length === 0) return [];
      const stmt = this.#db.prepare("UPDATE agent_waits SET status = 'closed' WHERE id = ?");
      const updated: AgentWait[] = [];
      for (const row of staleRows) {
        stmt.run(row.id);
        const refreshed = this.#db.prepare("SELECT * FROM agent_waits WHERE id = ?").get(row.id) as
          | AgentWaitRow
          | undefined;
        if (refreshed) updated.push(mapAgentWaitRow(refreshed));
      }
      return updated;
    });
  }

  // ---- Messaging Bridges (Telegram / Discord / Slack / WhatsApp) ----

  listMessagingBridges(): MessagingBridge[] {
    const rows = this.#db
      .prepare("SELECT * FROM messaging_bridges ORDER BY created_at DESC")
      .all() as unknown as MessagingBridgeRow[];
    return rows.map(mapMessagingBridgeRow);
  }

  listMessagingBridgesWithTokens(): Array<{ bridge: MessagingBridge; botToken: string | null }> {
    const rows = this.#db
      .prepare("SELECT * FROM messaging_bridges ORDER BY created_at DESC")
      .all() as unknown as MessagingBridgeRow[];
    return rows.map((row) => ({
      bridge: mapMessagingBridgeRow(row),
      botToken: this.#resolveVaultReferenceOrSecret(
        this.#decryptColumnSecret(row.bot_token),
        row.target_type === "agent" ? row.target_id : undefined,
      ),
    }));
  }

  getMessagingBridge(id: string): MessagingBridge | null {
    const row = this.#db.prepare("SELECT * FROM messaging_bridges WHERE id = ?").get(id) as
      | MessagingBridgeRow
      | undefined;
    return row ? mapMessagingBridgeRow(row) : null;
  }

  createMessagingBridge(input: CreateMessagingBridgeInput): MessagingBridge {
    const id = randomUUID();
    const now = nowIso();
    const defaultMode: MessagingInboundMode =
      input.inboundMode ??
      (input.platform === "whatsapp"
        ? "baileys-qr"
        : input.platform === "telegram" && input.botToken
          ? "polling"
          : input.platform === "discord" && input.botToken
            ? "gateway"
            : "webhook");
    this.#db
      .prepare(
        `INSERT INTO messaging_bridges (
          id, platform, name, target_type, target_id, bot_token, webhook_url,
          allowed_chat_id, inbound_mode, connected_identity, allowed_senders_json, media_enabled,
          enabled, status, last_error, last_activity_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'idle', NULL, NULL, ?)`,
      )
      .run(
        id,
        input.platform,
        input.name,
        input.targetType,
        input.targetId,
        this.#encryptColumnSecret(input.botToken?.trim() || null),
        input.webhookUrl?.trim() || null,
        input.allowedChatId?.trim() || null,
        defaultMode,
        JSON.stringify(input.allowedSenders ?? []),
        (input.mediaEnabled ?? true) ? 1 : 0,
        input.enabled ? 1 : 0,
        now,
      );
    const row = this.#db.prepare("SELECT * FROM messaging_bridges WHERE id = ?").get(id) as
      | MessagingBridgeRow
      | undefined;
    if (!row) throw new Error("Failed to create messaging bridge");
    return mapMessagingBridgeRow(row);
  }

  toggleMessagingBridge(id: string, enabled: boolean): MessagingBridge | null {
    this.#db.prepare("UPDATE messaging_bridges SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
    const row = this.#db.prepare("SELECT * FROM messaging_bridges WHERE id = ?").get(id) as
      | MessagingBridgeRow
      | undefined;
    return row ? mapMessagingBridgeRow(row) : null;
  }

  updateMessagingBridgeStatus(
    id: string,
    status: "active" | "idle" | "error" | "awaiting_qr",
    lastError: string | null,
    connectedIdentity?: string | null,
  ): void {
    if (connectedIdentity !== undefined) {
      this.#db
        .prepare(
          "UPDATE messaging_bridges SET status = ?, last_error = ?, connected_identity = ?, last_activity_at = ? WHERE id = ?",
        )
        .run(status, lastError, connectedIdentity, nowIso(), id);
    } else {
      this.#db
        .prepare("UPDATE messaging_bridges SET status = ?, last_error = ?, last_activity_at = ? WHERE id = ?")
        .run(status, lastError, nowIso(), id);
    }
  }

  deleteMessagingBridge(id: string): boolean {
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM bridge_chat_threads WHERE bridge_id = ?").run(id);
      this.#db
        .prepare("DELETE FROM outbound_deliveries WHERE target_type = 'bridge' AND target_id = ?")
        .run(id);
      return this.#db.prepare("DELETE FROM messaging_bridges WHERE id = ?").run(id).changes > 0;
    });
  }

  // ---- Browser Proxies & Encrypted Connector Credentials (Phase 3) ----

  listBrowserProxies(): BrowserProxy[] {
    const rows = this.#db
      .prepare("SELECT * FROM browser_proxies ORDER BY created_at DESC")
      .all() as unknown as BrowserProxyRow[];
    return rows.map(mapBrowserProxyRow);
  }

  createBrowserProxy(input: CreateBrowserProxyInput): BrowserProxy {
    const id = randomUUID();
    const now = nowIso();
    const passwordEncrypted = input.password ? this.#encryptSecret(input.password) : null;
    this.#db
      .prepare(
        `INSERT INTO browser_proxies (id, name, scheme, host, port, username, password_encrypted, enabled, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.scheme,
        input.host,
        input.port,
        input.username?.trim() || null,
        passwordEncrypted,
        input.enabled ? 1 : 0,
        now,
      );
    const row = this.#db.prepare("SELECT * FROM browser_proxies WHERE id = ?").get(id) as
      | BrowserProxyRow
      | undefined;
    if (!row) throw new Error("Failed to create browser proxy");
    return mapBrowserProxyRow(row);
  }

  toggleBrowserProxy(id: string, enabled: boolean): BrowserProxy | null {
    this.#db.prepare("UPDATE browser_proxies SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
    const row = this.#db.prepare("SELECT * FROM browser_proxies WHERE id = ?").get(id) as
      | BrowserProxyRow
      | undefined;
    return row ? mapBrowserProxyRow(row) : null;
  }

  deleteBrowserProxy(id: string): boolean {
    return this.#db.prepare("DELETE FROM browser_proxies WHERE id = ?").run(id).changes > 0;
  }

  getBrowserProxySecret(id: string): (BrowserProxy & { password: string | null }) | null {
    const row = this.#db.prepare("SELECT * FROM browser_proxies WHERE id = ?").get(id) as
      | BrowserProxyRow
      | undefined;
    if (!row) return null;
    return {
      ...mapBrowserProxyRow(row),
      password: row.password_encrypted ? this.#tryDecryptSecret(row.password_encrypted) : null,
    };
  }

  saveConnectorConfig(connectorId: string, config: Record<string, unknown>): void {
    const encrypted = this.#encryptSecret(JSON.stringify(config));
    this.#db
      .prepare(
        `INSERT INTO connector_credentials (connector_id, config_json_encrypted, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(connector_id) DO UPDATE SET
           config_json_encrypted = excluded.config_json_encrypted,
           updated_at = excluded.updated_at`,
      )
      .run(connectorId, encrypted, nowIso());
  }

  getConnectorConfig<T extends Record<string, unknown>>(connectorId: string): T | null {
    const row = this.#db
      .prepare("SELECT config_json_encrypted FROM connector_credentials WHERE connector_id = ?")
      .get(connectorId) as { config_json_encrypted: string } | undefined;
    if (!row) return null;
    try {
      const decrypted = this.#tryDecryptSecret(row.config_json_encrypted);
      if (!decrypted) return null;
      return JSON.parse(decrypted) as T;
    } catch {
      return null;
    }
  }

  deleteConnectorConfig(connectorId: string): boolean {
    return (
      this.#db.prepare("DELETE FROM connector_credentials WHERE connector_id = ?").run(connectorId).changes >
      0
    );
  }

  // ---- Encrypted Password / Secret Vault ----

  #getVaultMasterKey(): Buffer {
    if (this.#vaultMasterKey) {
      return this.#vaultMasterKey;
    }

    const protectorAvailable = Boolean(this.#vaultKeyProtector?.isAvailable());
    const keyFilePath =
      this.#vaultKeyFilePath ?? (this.path !== ":memory:" ? `${this.path}.vault-key` : null);
    const legacyHex = this.getSetting(VAULT_MASTER_KEY_HEX_SETTING);

    if (protectorAvailable && this.#vaultKeyProtector) {
      const sealed = this.getSetting(VAULT_MASTER_KEY_SEALED_SETTING);
      if (sealed) {
        const unsealed = this.#vaultKeyProtector.unprotect(sealed);
        if (unsealed.length !== 32) {
          throw new Error("Invalid sealed vault master key length");
        }
        if (legacyHex) {
          this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
        }
        if (keyFilePath && existsSync(keyFilePath)) {
          unlinkSync(keyFilePath);
        }
        this.#vaultMasterKey = unsealed;
        return unsealed;
      }

      if (keyFilePath && existsSync(keyFilePath)) {
        const fileHex = readFileSync(keyFilePath, "utf8").trim();
        if (/^[0-9a-fA-F]{64}$/.test(fileHex)) {
          const migrated = Buffer.from(fileHex, "hex");
          this.setSetting(VAULT_MASTER_KEY_SEALED_SETTING, this.#vaultKeyProtector.protect(migrated));
          unlinkSync(keyFilePath);
          if (legacyHex) {
            this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
          }
          this.#vaultMasterKey = migrated;
          return migrated;
        }
      }

      if (legacyHex && /^[0-9a-fA-F]{64}$/.test(legacyHex)) {
        const migrated = Buffer.from(legacyHex, "hex");
        this.setSetting(VAULT_MASTER_KEY_SEALED_SETTING, this.#vaultKeyProtector.protect(migrated));
        this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
        this.#vaultMasterKey = migrated;
        return migrated;
      }

      const generated = randomBytes(32);
      this.setSetting(VAULT_MASTER_KEY_SEALED_SETTING, this.#vaultKeyProtector.protect(generated));
      this.#vaultMasterKey = generated;
      return generated;
    }

    if (this.getSetting(VAULT_MASTER_KEY_SEALED_SETTING)) {
      throw new Error(
        "Vault master key is protected by OS keychain/safeStorage, which is currently unavailable. Refusing to generate a replacement key.",
      );
    }

    if (keyFilePath && existsSync(keyFilePath)) {
      try {
        chmodSync(keyFilePath, 0o600);
      } catch {
        // Best-effort on filesystems that don't support POSIX mode bits
      }
      const fileHex = readFileSync(keyFilePath, "utf8").trim();
      if (/^[0-9a-fA-F]{64}$/.test(fileHex)) {
        if (legacyHex) {
          this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
        }
        const key = Buffer.from(fileHex, "hex");
        this.#vaultMasterKey = key;
        return key;
      }
    }

    if (legacyHex && /^[0-9a-fA-F]{64}$/.test(legacyHex)) {
      const migrated = Buffer.from(legacyHex, "hex");
      if (keyFilePath) {
        writeFileSync(keyFilePath, `${legacyHex}\n`, { encoding: "utf8", mode: 0o600 });
        chmodSync(keyFilePath, 0o600);
      }
      this.#deleteSetting(VAULT_MASTER_KEY_HEX_SETTING);
      this.#vaultMasterKey = migrated;
      return migrated;
    }

    const generated = randomBytes(32);
    if (keyFilePath) {
      writeFileSync(keyFilePath, `${generated.toString("hex")}\n`, { encoding: "utf8", mode: 0o600 });
      chmodSync(keyFilePath, 0o600);
    }
    this.#vaultMasterKey = generated;
    return generated;
  }

  /**
   * Exports a consistent SQLite snapshot paired with a portable `.vault-key` file (0o600)
   * and strips OS-bound `safeStorage` sealing from the snapshot so it can boot on Linux VPS or another Mac.
   */
  exportPortableBackup(destDbPath: string): { dbPath: string; keyFilePath: string } {
    const resolvedDest = resolve(destDbPath);
    mkdirSync(dirname(resolvedDest), { recursive: true });
    if (existsSync(resolvedDest)) {
      unlinkSync(resolvedDest);
    }
    const masterKey = this.#getVaultMasterKey();
    const escaped = resolvedDest.replaceAll("'", "''");
    this.#db.exec(`VACUUM INTO '${escaped}';`);

    const snapshotDb = new DatabaseSync(resolvedDest);
    try {
      snapshotDb.prepare("DELETE FROM settings WHERE key = ?").run(VAULT_MASTER_KEY_SEALED_SETTING);
      snapshotDb.prepare("DELETE FROM settings WHERE key = ?").run(VAULT_MASTER_KEY_HEX_SETTING);
    } finally {
      snapshotDb.close();
    }

    const destKeyPath = `${resolvedDest}.vault-key`;
    writeFileSync(destKeyPath, `${masterKey.toString("hex")}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(destKeyPath, 0o600);
    } catch {
      // Best-effort on filesystems without POSIX chmod
    }
    return { dbPath: resolvedDest, keyFilePath: destKeyPath };
  }

  #encryptSecret(plaintext: string): string {
    const key = this.#getVaultMasterKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
  }

  #decryptSecret(payload: string): string {
    const [ivHex, tagHex, dataHex] = payload.split(":");
    if (!ivHex || !tagHex || !dataHex) return "";
    const key = this.#getVaultMasterKey();
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
    return decrypted.toString("utf8");
  }

  #tryDecryptSecret(payload: string): string | null {
    try {
      return this.#decryptSecret(payload);
    } catch (error) {
      if (error instanceof Error && error.message.includes("Vault master key is protected")) {
        throw error;
      }
      console.warn(
        `[SapBotDatabase] Failed to decrypt encrypted secret: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  #encryptColumnSecret(plaintext: string | null): string | null {
    if (!plaintext) return null;
    return `${ENCRYPTED_SECRET_PREFIX}${this.#encryptSecret(plaintext)}`;
  }

  #decryptColumnSecret(stored: string | null): string | null {
    if (!stored) return null;
    if (stored.startsWith(ENCRYPTED_SECRET_PREFIX)) {
      return this.#tryDecryptSecret(stored.slice(ENCRYPTED_SECRET_PREFIX.length));
    }
    return stored;
  }

  listVaultItems(): VaultItem[] {
    const rows = this.#db
      .prepare("SELECT * FROM vault_items ORDER BY label ASC")
      .all() as unknown as VaultItemRow[];
    return rows.map(mapVaultItemRow);
  }

  createVaultItem(input: CreateVaultItemInput): VaultItem {
    const id = randomUUID();
    const now = nowIso();
    const encrypted = this.#encryptSecret(input.secret);
    const cleanTotp = input.totpSecret?.trim() || "";
    const encryptedTotp = cleanTotp ? this.#encryptSecret(cleanTotp) : null;
    const itemType = input.itemType ?? "login";
    const allowedAgentIds = Array.from(new Set((input.allowedAgentIds ?? []).filter(Boolean)));
    this.#db
      .prepare(
        `INSERT INTO vault_items (id, label, item_type, username, encrypted_secret, encrypted_totp_secret, domain, notes, allowed_agent_ids_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.label,
        itemType,
        input.username,
        encrypted,
        encryptedTotp,
        input.domain,
        input.notes,
        JSON.stringify(allowedAgentIds),
        now,
        now,
      );
    const row = this.#db.prepare("SELECT * FROM vault_items WHERE id = ?").get(id) as
      | VaultItemRow
      | undefined;
    if (!row) throw new Error("Failed to create vault item");
    return mapVaultItemRow(row);
  }

  updateVaultItem(input: UpdateVaultItemInput): VaultItem | null {
    const existing = this.#db.prepare("SELECT * FROM vault_items WHERE id = ?").get(input.id) as
      | VaultItemRow
      | undefined;
    if (!existing) return null;
    const nextLabel = input.label ?? existing.label;
    const nextType = input.itemType ?? existing.item_type ?? "login";
    const nextUsername = input.username ?? existing.username;
    const nextDomain = input.domain ?? existing.domain;
    const nextNotes = input.notes ?? existing.notes;
    const nextSecret =
      input.secret !== undefined ? this.#encryptSecret(input.secret) : existing.encrypted_secret;
    let nextTotp = existing.encrypted_totp_secret ?? null;
    if (input.totpSecret !== undefined) {
      const cleanedTotp = input.totpSecret?.trim() || "";
      nextTotp = cleanedTotp ? this.#encryptSecret(cleanedTotp) : null;
    }
    const nextAllowedAgentsJson =
      input.allowedAgentIds !== undefined
        ? JSON.stringify(Array.from(new Set(input.allowedAgentIds.filter(Boolean))))
        : (existing.allowed_agent_ids_json ?? "[]");
    const updatedAt = nowIso();
    this.#db
      .prepare(
        `UPDATE vault_items
         SET label = ?, item_type = ?, username = ?, encrypted_secret = ?, encrypted_totp_secret = ?,
             domain = ?, notes = ?, allowed_agent_ids_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextLabel,
        nextType,
        nextUsername,
        nextSecret,
        nextTotp,
        nextDomain,
        nextNotes,
        nextAllowedAgentsJson,
        updatedAt,
        input.id,
      );
    const updated = this.#db.prepare("SELECT * FROM vault_items WHERE id = ?").get(input.id) as
      | VaultItemRow
      | undefined;
    return updated ? mapVaultItemRow(updated) : null;
  }

  generateVaultTotp(
    id: string,
    nowMs = Date.now(),
  ): { code: string; remainingSeconds: number; period: number } | null {
    const row = this.#db.prepare("SELECT encrypted_totp_secret FROM vault_items WHERE id = ?").get(id) as
      | { encrypted_totp_secret?: string | null }
      | undefined;
    if (!row?.encrypted_totp_secret) return null;
    const rawSecret = this.#tryDecryptSecret(row.encrypted_totp_secret);
    if (!rawSecret) return null;
    return computeTotpCode(rawSecret, nowMs);
  }

  getVaultSecret(id: string): { item: VaultItem; secret: string } | null {
    const row = this.#db.prepare("SELECT * FROM vault_items WHERE id = ?").get(id) as
      | VaultItemRow
      | undefined;
    if (!row) return null;
    const secret = this.#tryDecryptSecret(row.encrypted_secret);
    if (secret === null) return null;
    return {
      item: mapVaultItemRow(row),
      secret,
    };
  }

  deleteVaultItem(id: string): boolean {
    return this.#db.prepare("DELETE FROM vault_items WHERE id = ?").run(id).changes > 0;
  }

  getVaultSecretByQuery(query: string, itemType?: VaultItem["itemType"], agentId?: string): string | null {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const candidates = this.listVaultItems().filter(
      (v) =>
        (!itemType || v.itemType === itemType) &&
        (!agentId || v.allowedAgentIds.length === 0 || v.allowedAgentIds.includes(agentId)),
    );
    const exactMatch = candidates.find((v) => v.domain.toLowerCase() === q || v.label.toLowerCase() === q);
    const matched =
      exactMatch ??
      (q.length >= 3
        ? candidates.find((v) => v.domain.toLowerCase().includes(q) || v.label.toLowerCase().includes(q))
        : undefined);
    if (!matched) return null;
    return this.getVaultSecret(matched.id)?.secret ?? null;
  }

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

  // ---- Multi-Account Pool ----

  listProviderAccounts(providerId?: string): ProviderAccount[] {
    const rows = (providerId
      ? this.#db
          .prepare(
            "SELECT * FROM provider_accounts WHERE provider_id = ? ORDER BY is_active DESC, priority ASC, created_at ASC",
          )
          .all(providerId)
      : this.#db
          .prepare(
            "SELECT * FROM provider_accounts ORDER BY provider_id ASC, is_active DESC, priority ASC, created_at ASC",
          )
          .all()) as unknown as Array<{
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
    }>;

    return rows.map((row) => {
      const source: "sapbot" | "cli-default" = row.source === "cli-default" ? "cli-default" : "sapbot";
      const telemetry = row.profile_dir ? readCliAccountTelemetry(row.provider_id, row.profile_dir) : null;
      const cachedLimits = getCachedAccountUsageLimits(row.provider_id, row.profile_dir);
      const usageLimits =
        cachedLimits && (cachedLimits.windows.length > 0 || !telemetry?.usageLimits?.windows.length)
          ? cachedLimits
          : (telemetry?.usageLimits ?? cachedLimits ?? null);
      const liveSummary =
        usageLimits && usageLimits.windows.length > 0 ? pickPrimaryQuotaSummary(usageLimits) : null;
      return {
        id: row.id,
        providerId: row.provider_id,
        label: row.label,
        email: row.email ?? null,
        plan: row.plan ?? null,
        authType: row.auth_type,
        hasApiKey: Boolean(row.encrypted_api_key),
        profileDir: row.profile_dir ?? null,
        source,
        baseUrl: row.base_url,
        defaultModel: row.default_model,
        isActive: row.is_active === 1,
        priority: row.priority,
        cooldownUntil: row.cooldown_until,
        lastError: row.last_error,
        lastUsedAt: row.last_used_at ?? telemetry?.lastActivityAt ?? null,
        quotaUsedPercent: liveSummary?.quotaUsedPercent ?? telemetry?.quotaUsedPercent ?? null,
        quotaWindowMinutes: liveSummary?.quotaWindowMinutes ?? telemetry?.quotaWindowMinutes ?? null,
        quotaResetsAt: liveSummary?.quotaResetsAt ?? telemetry?.quotaResetsAt ?? null,
        usageLimits,
        cliInputTokens: telemetry?.cliInputTokens ?? 0,
        cliOutputTokens: telemetry?.cliOutputTokens ?? 0,
        cliSessions: telemetry?.cliSessions ?? 0,
        createdAt: row.created_at,
      };
    });
  }

  getProviderAccountStats(providerId: string): {
    count: number;
    activeId: string | null;
    activeEmail: string | null;
    activeLabel: string | null;
  } {
    const accounts = this.listProviderAccounts(providerId);
    const active = accounts.find((a) => a.isActive) ?? accounts[0] ?? null;
    return {
      count: accounts.length,
      activeId: active?.id ?? null,
      activeEmail: active?.email ?? null,
      activeLabel: active?.label ?? null,
    };
  }

  createProviderAccount(input: CreateProviderAccountInput): ProviderAccount {
    const id = randomUUID();
    const now = nowIso();
    const existing = this.listProviderAccounts(input.providerId);
    const shouldActivate = input.activate || existing.length === 0;
    const encryptedKey = input.apiKey?.trim() ? this.#encryptSecret(input.apiKey.trim()) : null;
    const baseUrl = input.baseUrl?.trim() || null;
    const defaultModel = input.defaultModel?.trim() || null;
    const email = input.email?.trim() || null;
    const plan = input.plan?.trim() || null;
    const profileDir = input.profileDir?.trim() || null;
    const source = input.source ?? "sapbot";

    this.#withTransaction(() => {
      if (shouldActivate) {
        this.#db
          .prepare("UPDATE provider_accounts SET is_active = 0 WHERE provider_id = ?")
          .run(input.providerId);
      }
      this.#db
        .prepare(
          `INSERT INTO provider_accounts (
            id, provider_id, label, email, plan, auth_type, encrypted_api_key, profile_dir, source,
            base_url, default_model, is_active, priority, cooldown_until, last_error, last_used_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
        )
        .run(
          id,
          input.providerId,
          input.label,
          email,
          plan,
          input.authType,
          encryptedKey,
          profileDir,
          source,
          baseUrl,
          defaultModel,
          shouldActivate ? 1 : 0,
          input.priority ?? 0,
          now,
        );
      if (shouldActivate) {
        const existingCred = this.getProviderCredential(input.providerId);
        const credBaseUrl =
          input.authType === "subscription" && baseUrl === null ? (existingCred?.baseUrl ?? null) : baseUrl;
        const credDefaultModel =
          input.authType === "subscription" && defaultModel === null
            ? (existingCred?.defaultModel ?? null)
            : defaultModel;
        this.#db
          .prepare(
            `INSERT INTO provider_credentials (provider_id, api_key, base_url, default_model, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(provider_id) DO UPDATE SET
               api_key = excluded.api_key,
               base_url = excluded.base_url,
               default_model = excluded.default_model,
               updated_at = excluded.updated_at`,
          )
          .run(
            input.providerId,
            this.#encryptColumnSecret(input.apiKey?.trim() || null),
            credBaseUrl,
            credDefaultModel,
            now,
          );
      }
    });

    const created = this.listProviderAccounts(input.providerId).find((a) => a.id === id);
    if (!created) throw new Error("Failed to create provider account.");
    return created;
  }

  upsertDiscoveredProviderAccount(discovered: DiscoveredCliAccount): ProviderAccount {
    const existing = this.listProviderAccounts(discovered.providerId);
    const resolvedDir = resolve(discovered.profileDir);
    const normEmail = discovered.email?.trim().toLowerCase() ?? null;

    const matched =
      existing.find((acc) => acc.profileDir && resolve(acc.profileDir) === resolvedDir) ??
      (normEmail ? existing.find((acc) => acc.email?.trim().toLowerCase() === normEmail) : undefined) ??
      existing.find(
        (acc) => acc.authType === "subscription" && !acc.profileDir && !acc.email && !acc.hasApiKey,
      );

    if (matched) {
      const nextEmail = discovered.email ?? matched.email;
      const nextPlan = discovered.plan ?? matched.plan;
      const nextProfileDir = matched.profileDir ? resolve(matched.profileDir) : resolvedDir;
      const isGenericLabel =
        matched.label === "Primary Account" ||
        matched.label.endsWith(" Account") ||
        (matched.email && matched.label === matched.email);
      const nextLabel =
        isGenericLabel && (discovered.email || discovered.label)
          ? (discovered.email ?? discovered.label)
          : matched.label;
      const nextSource = matched.source === "sapbot" ? discovered.source : matched.source;

      this.#db
        .prepare(
          `UPDATE provider_accounts
           SET label = ?, email = ?, plan = ?, profile_dir = ?, source = ?
           WHERE id = ?`,
        )
        .run(nextLabel, nextEmail, nextPlan, nextProfileDir, nextSource, matched.id);

      return this.listProviderAccounts(discovered.providerId).find((a) => a.id === matched.id) ?? matched;
    }

    return this.createProviderAccount({
      providerId: discovered.providerId,
      label: discovered.label,
      email: discovered.email ?? undefined,
      plan: discovered.plan ?? undefined,
      authType: "subscription",
      profileDir: resolvedDir,
      source: discovered.source,
      priority: existing.length,
      activate: existing.length === 0,
    });
  }

  #activateProviderAccountInTxn(accountId: string): string | null {
    const row = this.#db.prepare("SELECT * FROM provider_accounts WHERE id = ?").get(accountId) as
      | {
          id: string;
          provider_id: string;
          auth_type: string;
          encrypted_api_key: string | null;
          base_url: string | null;
          default_model: string | null;
        }
      | undefined;
    if (!row) return null;

    const now = nowIso();
    const decryptedKey = row.encrypted_api_key ? this.#tryDecryptSecret(row.encrypted_api_key) : null;
    const existingCred = this.getProviderCredential(row.provider_id);
    const effectiveBaseUrl =
      row.auth_type === "subscription" && row.base_url === null
        ? (existingCred?.baseUrl ?? null)
        : row.base_url;
    const effectiveDefaultModel =
      row.auth_type === "subscription" && row.default_model === null
        ? (existingCred?.defaultModel ?? null)
        : row.default_model;

    this.#db.prepare("UPDATE provider_accounts SET is_active = 0 WHERE provider_id = ?").run(row.provider_id);
    this.#db
      .prepare(
        "UPDATE provider_accounts SET is_active = 1, cooldown_until = NULL, last_error = NULL WHERE id = ?",
      )
      .run(accountId);
    this.#db
      .prepare(
        `INSERT INTO provider_credentials (provider_id, api_key, base_url, default_model, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           api_key = excluded.api_key,
           base_url = excluded.base_url,
           default_model = excluded.default_model,
           updated_at = excluded.updated_at`,
      )
      .run(
        row.provider_id,
        this.#encryptColumnSecret(decryptedKey),
        effectiveBaseUrl,
        effectiveDefaultModel,
        now,
      );
    return row.provider_id;
  }

  activateProviderAccount(accountId: string): ProviderAccount | null {
    const providerId = this.#withTransaction(() => this.#activateProviderAccountInTxn(accountId));
    if (!providerId) return null;
    return this.listProviderAccounts(providerId).find((a) => a.id === accountId) ?? null;
  }

  clearProviderApiKey(providerId: string): void {
    this.#withTransaction(() => {
      this.#db
        .prepare("UPDATE provider_credentials SET api_key = NULL, updated_at = ? WHERE provider_id = ?")
        .run(nowIso(), providerId);
      this.#db
        .prepare(
          "DELETE FROM provider_account_sessions WHERE account_id IN (SELECT id FROM provider_accounts WHERE provider_id = ? AND auth_type = 'api-key')",
        )
        .run(providerId);
      this.#db
        .prepare("DELETE FROM provider_accounts WHERE provider_id = ? AND auth_type = 'api-key'")
        .run(providerId);
    });
  }

  deleteProviderAccount(accountId: string): boolean {
    return this.#withTransaction(() => {
      const row = this.#db
        .prepare("SELECT id, provider_id, is_active FROM provider_accounts WHERE id = ?")
        .get(accountId) as { id: string; provider_id: string; is_active: number } | undefined;
      if (!row) {
        return false;
      }
      this.#db.prepare("DELETE FROM provider_account_sessions WHERE account_id = ?").run(accountId);
      const res = this.#db.prepare("DELETE FROM provider_accounts WHERE id = ?").run(accountId);
      if (res.changes > 0 && row.is_active === 1) {
        const next = this.listProviderAccounts(row.provider_id)[0];
        if (next) {
          this.#activateProviderAccountInTxn(next.id);
        } else {
          this.#db
            .prepare("UPDATE provider_credentials SET api_key = NULL, updated_at = ? WHERE provider_id = ?")
            .run(nowIso(), row.provider_id);
        }
      }
      return res.changes > 0;
    });
  }

  pickAvailableAccount(
    providerId: string,
    preferredAccountId?: string | null,
    agentId?: string,
  ): {
    accountId: string | null;
    label: string | null;
    email: string | null;
    authType: "api-key" | "subscription" | "custom-endpoint" | "local" | null;
    profileDir: string | null;
    apiKey: string | null;
    baseUrl: string | null;
    defaultModel: string | null;
  } {
    const now = nowIso();
    const pref = preferredAccountId?.trim() || null;
    const rows = this.#db
      .prepare(
        `SELECT * FROM provider_accounts
         WHERE provider_id = ?
         ORDER BY
           is_active DESC,
           priority ASC,
           created_at ASC`,
      )
      .all(providerId) as unknown as Array<{
      id: string;
      label: string;
      email: string | null;
      auth_type: "api-key" | "subscription" | "custom-endpoint" | "local";
      profile_dir: string | null;
      encrypted_api_key: string | null;
      base_url: string | null;
      default_model: string | null;
      cooldown_until: string | null;
      is_active: number;
      priority: number;
      created_at: string;
    }>;

    const scored = rows.map((row, idx) => {
      const telemetry = row.profile_dir ? readCliAccountTelemetry(providerId, row.profile_dir) : null;
      const quotaResetPassed = Boolean(telemetry?.quotaResetsAt && telemetry.quotaResetsAt <= now);
      const inCooldown = Boolean(row.cooldown_until && row.cooldown_until > now && !quotaResetPassed);
      const nearQuotaLimit = Boolean(
        telemetry?.quotaUsedPercent !== null &&
          telemetry?.quotaUsedPercent !== undefined &&
          telemetry.quotaUsedPercent >= 95 &&
          !quotaResetPassed,
      );
      return {
        row,
        idx,
        healthy: !inCooldown && !nearQuotaLimit,
        isPreferred: Boolean(pref && row.id === pref),
      };
    });

    scored.sort((a, b) => {
      if (a.healthy !== b.healthy) return a.healthy ? -1 : 1;
      if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
      return a.idx - b.idx;
    });

    const chosen = scored[0]?.row;
    if (chosen) {
      return {
        accountId: chosen.id,
        label: chosen.label,
        email: chosen.email ?? null,
        authType: chosen.auth_type,
        profileDir: chosen.profile_dir ?? null,
        apiKey: chosen.encrypted_api_key
          ? this.#resolveVaultReferenceOrSecret(this.#tryDecryptSecret(chosen.encrypted_api_key), agentId)
          : null,
        baseUrl: chosen.base_url,
        defaultModel: chosen.default_model,
      };
    }

    const legacy = this.getProviderCredential(providerId, agentId);
    return {
      accountId: null,
      label: legacy ? "Default" : null,
      email: null,
      authType: null,
      profileDir: null,
      apiKey: legacy?.apiKey ?? null,
      baseUrl: legacy?.baseUrl ?? null,
      defaultModel: legacy?.defaultModel ?? null,
    };
  }

  markProviderAccountUsed(accountId: string): void {
    this.#db
      .prepare(
        "UPDATE provider_accounts SET last_used_at = ?, cooldown_until = NULL, last_error = NULL WHERE id = ?",
      )
      .run(nowIso(), accountId);
  }

  markProviderAccountRateLimited(accountId: string, cooldownSeconds: number, errorMessage: string): void {
    const until = new Date(Date.now() + cooldownSeconds * 1000).toISOString();
    this.#db
      .prepare("UPDATE provider_accounts SET cooldown_until = ?, last_error = ? WHERE id = ?")
      .run(until, errorMessage.slice(0, 400), accountId);
  }

  // ---- Usage Tracking & Cost Estimates ----

  recordUsageEvent(params: {
    agentId: string;
    agentName: string;
    threadId: string;
    providerId: string;
    accountId?: string | null;
    model: string;
    inputTokens: number;
    outputTokens: number;
    durationMs: number;
  }): UsageRecord {
    const id = randomUUID();
    const createdAt = nowIso();
    const estimatedCostUsd = estimateModelCostUsd(
      params.providerId,
      params.model,
      params.inputTokens,
      params.outputTokens,
    );
    this.#db
      .prepare(
        `INSERT INTO usage_events (
          id, agent_id, agent_name, thread_id, provider_id, account_id, model,
          input_tokens, output_tokens, estimated_cost_usd, duration_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.agentId,
        params.agentName,
        params.threadId,
        params.providerId,
        params.accountId ?? null,
        params.model,
        Math.max(0, Math.round(params.inputTokens)),
        Math.max(0, Math.round(params.outputTokens)),
        estimatedCostUsd,
        Math.max(0, Math.round(params.durationMs)),
        createdAt,
      );
    return {
      id,
      agentId: params.agentId,
      agentName: params.agentName,
      threadId: params.threadId,
      providerId: params.providerId,
      accountId: params.accountId ?? null,
      model: params.model,
      inputTokens: Math.max(0, Math.round(params.inputTokens)),
      outputTokens: Math.max(0, Math.round(params.outputTokens)),
      estimatedCostUsd,
      durationMs: Math.max(0, Math.round(params.durationMs)),
      createdAt,
    };
  }

  getUsageSummary(days = 30): UsageSummary {
    const safeDays = Number.isFinite(days) && days > 0 ? Math.min(3650, days) : 30;
    const cutoff = new Date(Date.now() - safeDays * 86_400_000).toISOString();
    const totals = this.#db
      .prepare(
        `SELECT
          COALESCE(SUM(input_tokens), 0) AS input_tokens,
          COALESCE(SUM(output_tokens), 0) AS output_tokens,
          COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
          COUNT(*) AS turns
         FROM usage_events WHERE created_at >= ?`,
      )
      .get(cutoff) as {
      input_tokens: number;
      output_tokens: number;
      cost_usd: number;
      turns: number;
    };

    const byProvider = (
      this.#db
        .prepare(
          `SELECT provider_id,
             COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events WHERE created_at >= ?
           GROUP BY provider_id ORDER BY cost_usd DESC, input_tokens DESC`,
        )
        .all(cutoff) as Array<{
        provider_id: string;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      providerId: r.provider_id,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
    }));

    const byAgent = (
      this.#db
        .prepare(
          `SELECT agent_id, MAX(agent_name) AS agent_name,
             COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events WHERE created_at >= ?
           GROUP BY agent_id ORDER BY cost_usd DESC, input_tokens DESC`,
        )
        .all(cutoff) as Array<{
        agent_id: string;
        agent_name: string;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      agentId: r.agent_id,
      agentName: r.agent_name,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
    }));

    const recentDaily = (
      this.#db
        .prepare(
          `SELECT substr(created_at, 1, 10) AS date,
             COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events WHERE created_at >= ?
           GROUP BY substr(created_at, 1, 10) ORDER BY date ASC`,
        )
        .all(cutoff) as Array<{
        date: string;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      date: r.date,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
    }));

    const recentRecords = (
      this.#db
        .prepare("SELECT * FROM usage_events WHERE created_at >= ? ORDER BY created_at DESC LIMIT 40")
        .all(cutoff) as unknown as Array<{
        id: string;
        agent_id: string;
        agent_name: string;
        thread_id: string;
        provider_id: string;
        account_id: string | null;
        model: string;
        input_tokens: number;
        output_tokens: number;
        estimated_cost_usd: number;
        duration_ms: number;
        created_at: string;
      }>
    ).map((r) => ({
      id: r.id,
      agentId: r.agent_id,
      agentName: r.agent_name,
      threadId: r.thread_id,
      providerId: r.provider_id,
      accountId: r.account_id,
      model: r.model,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      estimatedCostUsd: Number(r.estimated_cost_usd.toFixed(6)),
      durationMs: r.duration_ms,
      createdAt: r.created_at,
    }));

    const accountUsageRows = this.#db
      .prepare(
        `SELECT COALESCE(account_id, '') AS account_id, provider_id,
           COALESCE(SUM(input_tokens), 0) AS input_tokens,
           COALESCE(SUM(output_tokens), 0) AS output_tokens,
           COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
           COUNT(*) AS turns,
           MAX(created_at) AS last_used_at
         FROM usage_events
         WHERE created_at >= ?
         GROUP BY COALESCE(account_id, ''), provider_id`,
      )
      .all(cutoff) as Array<{
      account_id: string;
      provider_id: string;
      input_tokens: number;
      output_tokens: number;
      cost_usd: number;
      turns: number;
      last_used_at: string | null;
    }>;

    const allAccounts = this.listProviderAccounts();
    const accountsById = new Map(allAccounts.map((acc) => [acc.id, acc]));
    const usageByAccountId = new Map<
      string,
      {
        inputTokens: number;
        outputTokens: number;
        costUsd: number;
        turns: number;
        lastUsedAt: string | null;
      }
    >();
    const unlinkedProviderRows: typeof accountUsageRows = [];

    for (const row of accountUsageRows) {
      if (row.account_id && accountsById.has(row.account_id)) {
        usageByAccountId.set(row.account_id, {
          inputTokens: row.input_tokens,
          outputTokens: row.output_tokens,
          costUsd: row.cost_usd,
          turns: row.turns,
          lastUsedAt: row.last_used_at,
        });
      } else if (row.turns > 0) {
        unlinkedProviderRows.push(row);
      }
    }

    const byAccount: UsageSummary["byAccount"] = allAccounts.map((acc) => {
      const ev = usageByAccountId.get(acc.id);
      return {
        accountId: acc.id,
        providerId: acc.providerId,
        label: acc.label,
        email: acc.email,
        plan: acc.plan,
        authType: acc.authType,
        inputTokens: ev?.inputTokens ?? 0,
        outputTokens: ev?.outputTokens ?? 0,
        costUsd: Number((ev?.costUsd ?? 0).toFixed(6)),
        turns: ev?.turns ?? 0,
        cliInputTokens: acc.cliInputTokens,
        cliOutputTokens: acc.cliOutputTokens,
        cliSessions: acc.cliSessions,
        quotaUsedPercent: acc.quotaUsedPercent,
        quotaWindowMinutes: acc.quotaWindowMinutes,
        quotaResetsAt: acc.quotaResetsAt,
        usageLimits: acc.usageLimits ?? null,
        isActive: acc.isActive,
        lastUsedAt: ev?.lastUsedAt ?? acc.lastUsedAt,
      };
    });

    for (const row of unlinkedProviderRows) {
      byAccount.push({
        accountId: row.account_id || `default:${row.provider_id}`,
        providerId: row.provider_id,
        label: row.account_id ? row.account_id : `${row.provider_id} (Default)`,
        email: null,
        plan: null,
        authType: "api-key",
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        costUsd: Number(row.cost_usd.toFixed(6)),
        turns: row.turns,
        cliInputTokens: 0,
        cliOutputTokens: 0,
        cliSessions: 0,
        quotaUsedPercent: null,
        quotaWindowMinutes: null,
        quotaResetsAt: null,
        usageLimits: null,
        isActive: false,
        lastUsedAt: row.last_used_at,
      });
    }

    byAccount.sort(
      (a, b) =>
        b.costUsd - a.costUsd ||
        b.inputTokens + b.cliInputTokens - (a.inputTokens + a.cliInputTokens) ||
        b.outputTokens + b.cliOutputTokens - (a.outputTokens + a.cliOutputTokens),
    );

    return {
      totalInputTokens: totals.input_tokens,
      totalOutputTokens: totals.output_tokens,
      totalTokens: totals.input_tokens + totals.output_tokens,
      totalCostUsd: Number(totals.cost_usd.toFixed(6)),
      totalTurns: totals.turns,
      byProvider,
      byAgent,
      byAccount,
      recentDaily,
      recentRecords,
    };
  }

  clearUsageEvents(): void {
    this.#db.prepare("DELETE FROM usage_events").run();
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

  // ---- Composer Prompt Templates (Phase 2) ----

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

  // ---- Messaging Bridge Persistent Chat Threads ----

  getBridgeChatThreadId(bridgeId: string, chatId: string): string | null {
    const row = this.#db
      .prepare("SELECT thread_id FROM bridge_chat_threads WHERE bridge_id = ? AND chat_id = ?")
      .get(bridgeId, chatId) as { thread_id: string } | undefined;
    if (!row) return null;
    const thread = this.getThread(row.thread_id);
    return thread ? thread.id : null;
  }

  getOrCreateBridgeChatThread(input: {
    bridgeId: string;
    chatId: string;
    agentId: string;
    title: string;
  }): Thread {
    const existingRow = this.#db
      .prepare("SELECT thread_id, agent_id FROM bridge_chat_threads WHERE bridge_id = ? AND chat_id = ?")
      .get(input.bridgeId, input.chatId) as { thread_id: string; agent_id: string } | undefined;

    if (existingRow && existingRow.agent_id === input.agentId) {
      const existingThread = this.getThread(existingRow.thread_id);
      if (existingThread) {
        this.#db
          .prepare("UPDATE bridge_chat_threads SET updated_at = ? WHERE bridge_id = ? AND chat_id = ?")
          .run(nowIso(), input.bridgeId, input.chatId);
        return existingThread;
      }
    }

    const createdThread = this.createThread(input.agentId, input.title);
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO bridge_chat_threads (bridge_id, chat_id, agent_id, thread_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bridge_id, chat_id) DO UPDATE SET
           agent_id = excluded.agent_id,
           thread_id = excluded.thread_id,
           updated_at = excluded.updated_at`,
      )
      .run(input.bridgeId, input.chatId, input.agentId, createdThread.id, now);
    return createdThread;
  }

  // ---- Crash-Resilient Outbound Delivery Queue ----

  enqueueOutboundDelivery(input: {
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
  }): {
    id: string;
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    status: "pending" | "delivered" | "failed";
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    nextRetryAt: string;
    createdAt: string;
    updatedAt: string;
  } {
    const id = randomUUID();
    const now = nowIso();
    const maxAttempts = Math.max(1, Math.min(20, input.maxAttempts ?? 5));
    this.#db
      .prepare(
        `INSERT INTO outbound_deliveries (
          id, target_type, target_id, payload_json, status, attempts, max_attempts, last_error, next_retry_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', 0, ?, NULL, ?, ?, ?)`,
      )
      .run(id, input.targetType, input.targetId, JSON.stringify(input.payload), maxAttempts, now, now, now);

    return {
      id,
      targetType: input.targetType,
      targetId: input.targetId,
      payload: input.payload,
      status: "pending",
      attempts: 0,
      maxAttempts,
      lastError: null,
      nextRetryAt: now,
      createdAt: now,
      updatedAt: now,
    };
  }

  listDueOutboundDeliveries(
    nowIsoStr = nowIso(),
    limit = 25,
  ): Array<{
    id: string;
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    status: "pending" | "delivered" | "failed";
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    nextRetryAt: string;
    createdAt: string;
    updatedAt: string;
  }> {
    const rows = this.#db
      .prepare(
        `SELECT * FROM outbound_deliveries
         WHERE status = 'pending' AND next_retry_at <= ?
         ORDER BY next_retry_at ASC
         LIMIT ?`,
      )
      .all(nowIsoStr, limit) as Array<{
      id: string;
      target_type: "channel" | "bridge" | "webhook";
      target_id: string;
      payload_json: string;
      status: "pending" | "delivered" | "failed";
      attempts: number;
      max_attempts: number;
      last_error: string | null;
      next_retry_at: string;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      targetType: row.target_type,
      targetId: row.target_id,
      payload: (() => {
        try {
          return JSON.parse(row.payload_json) as Record<string, unknown>;
        } catch {
          return {};
        }
      })(),
      status: row.status,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      lastError: row.last_error,
      nextRetryAt: row.next_retry_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  markOutboundDeliverySucceeded(id: string): void {
    const now = nowIso();
    this.#db
      .prepare(
        `UPDATE outbound_deliveries
         SET status = 'delivered', attempts = attempts + 1, last_error = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, id);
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
    const row = this.#db
      .prepare("SELECT attempts, max_attempts FROM outbound_deliveries WHERE id = ?")
      .get(id) as { attempts: number; max_attempts: number } | undefined;
    const nextAttempts = (row?.attempts ?? 0) + 1;
    const maxAttempts = row?.max_attempts ?? 5;
    const exhausted = nextAttempts >= maxAttempts;
    const status: "pending" | "failed" = exhausted ? "failed" : "pending";
    const delayMs =
      retryDelayMs !== undefined
        ? retryDelayMs
        : Math.min(300_000, 5_000 * 2 ** Math.min(5, Math.max(0, nextAttempts - 1)));
    const nextRetryAt = new Date(Date.now() + delayMs).toISOString();
    const now = nowIso();
    this.#db
      .prepare(
        `UPDATE outbound_deliveries
         SET status = ?, attempts = ?, last_error = ?, next_retry_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(status, nextAttempts, errorMessage.slice(0, 500), nextRetryAt, now, id);
    return { status, attempts: nextAttempts, nextRetryAt };
  }

  listRecentOutboundDeliveries(limit = 30): Array<{
    id: string;
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    status: "pending" | "delivered" | "failed";
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    nextRetryAt: string;
    createdAt: string;
    updatedAt: string;
  }> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.#db
      .prepare(
        `SELECT id, target_type, target_id, status, attempts, max_attempts, last_error, next_retry_at, created_at, updated_at
         FROM outbound_deliveries
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(safeLimit) as Array<{
      id: string;
      target_type: "channel" | "bridge" | "webhook";
      target_id: string;
      status: "pending" | "delivered" | "failed";
      attempts: number;
      max_attempts: number;
      last_error: string | null;
      next_retry_at: string;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      targetType: row.target_type,
      targetId: row.target_id,
      status: row.status,
      attempts: row.attempts,
      maxAttempts: row.max_attempts,
      lastError: row.last_error,
      nextRetryAt: row.next_retry_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  // ---- Built-in Single-Owner Auth & Device Sessions ----

  hasAuthUsers(): boolean {
    const row = this.#db.prepare("SELECT COUNT(*) AS cnt FROM auth_users").get() as { cnt: number };
    return row.cnt > 0;
  }

  createAuthUser(input: { username: string; password: string; totpSecret?: string | null }): {
    id: string;
    username: string;
    createdAt: string;
  } {
    const normalizedUsername = input.username.trim().toLowerCase();
    if (normalizedUsername.length < 2) {
      throw new Error("Username must be at least 2 characters.");
    }
    if (input.password.length < 8) {
      throw new Error("Password must be at least 8 characters.");
    }
    if (this.hasAuthUsers()) {
      throw new Error("Owner account is already configured on this host.");
    }
    const id = randomUUID();
    const now = nowIso();
    const passwordHash = hashAuthPassword(input.password);
    const totpSecretEnc = input.totpSecret?.trim() ? this.#encryptSecret(input.totpSecret.trim()) : null;
    this.#db
      .prepare(
        `INSERT INTO auth_users (id, username, password_hash, totp_secret_enc, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, normalizedUsername, passwordHash, totpSecretEnc, now, now);
    return { id, username: normalizedUsername, createdAt: now };
  }

  verifyAuthCredentials(username: string, password: string): { id: string; username: string } | null {
    const normalizedUsername = username.trim().toLowerCase();
    if (!normalizedUsername || !password) return null;
    const row = this.#db
      .prepare("SELECT id, username, password_hash FROM auth_users WHERE username = ?")
      .get(normalizedUsername) as { id: string; username: string; password_hash: string } | undefined;
    if (!row) return null;
    if (!verifyAuthPasswordHash(password, row.password_hash)) {
      return null;
    }
    return { id: row.id, username: row.username };
  }

  async verifyAuthCredentialsAsync(
    username: string,
    password: string,
  ): Promise<{ id: string; username: string } | null> {
    const normalizedUsername = username.trim().toLowerCase();
    if (!normalizedUsername || !password) return null;
    const row = this.#db
      .prepare("SELECT id, username, password_hash FROM auth_users WHERE username = ?")
      .get(normalizedUsername) as { id: string; username: string; password_hash: string } | undefined;
    if (!row) return null;
    if (!(await verifyAuthPasswordHashAsync(password, row.password_hash))) {
      return null;
    }
    return { id: row.id, username: row.username };
  }

  verifyOwnerPassword(password: string): boolean {
    if (!password) return false;
    const rows = this.#db.prepare("SELECT password_hash FROM auth_users").all() as Array<{
      password_hash: string;
    }>;
    if (rows.length === 0) return false;
    return rows.some((row) => verifyAuthPasswordHash(password, row.password_hash));
  }

  async verifyOwnerPasswordAsync(password: string): Promise<boolean> {
    if (!password) return false;
    const rows = this.#db.prepare("SELECT password_hash FROM auth_users").all() as Array<{
      password_hash: string;
    }>;
    if (rows.length === 0) return false;
    for (const row of rows) {
      if (await verifyAuthPasswordHashAsync(password, row.password_hash)) {
        return true;
      }
    }
    return false;
  }

  createAuthDeviceSession(input: {
    userId: string;
    deviceName: string;
    platform?: string;
    status?: AuthDeviceStatus;
    lastIp?: string | null;
    ttlDays?: number;
  }): { device: AuthDeviceSession; token: string } {
    const id = randomUUID();
    const token = `sapbot_dev_${randomBytes(32).toString("hex")}`;
    const tokenHash = hashAuthDeviceToken(token);
    const now = nowIso();
    const ttlDays = Math.max(1, Math.min(365, input.ttlDays ?? 30));
    const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString();
    const status: AuthDeviceStatus = input.status ?? "active";
    const deviceName = input.deviceName.trim() || "Unknown Device";
    const platform = input.platform?.trim() || "unknown";
    const lastIp = input.lastIp?.trim() || null;

    this.#db
      .prepare(
        `INSERT INTO auth_devices (
          id, user_id, device_name, platform, token_hash, status, last_ip, last_seen_at, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.userId, deviceName, platform, tokenHash, status, lastIp, now, expiresAt, now);

    return {
      token,
      device: {
        id,
        userId: input.userId,
        deviceName,
        platform,
        status,
        lastIp,
        lastSeenAt: now,
        expiresAt,
        createdAt: now,
      },
    };
  }

  authenticateDeviceToken(
    rawToken: string,
    clientIp?: string | null,
  ): { device: AuthDeviceSession; userId: string } | null {
    const trimmed = rawToken.trim();
    if (!trimmed.startsWith("sapbot_dev_")) {
      return null;
    }
    const tokenHash = hashAuthDeviceToken(trimmed);
    const row = this.#db.prepare("SELECT * FROM auth_devices WHERE token_hash = ?").get(tokenHash) as
      | AuthDeviceRow
      | undefined;
    if (row?.status !== "active") {
      return null;
    }
    const now = nowIso();
    if (row.expires_at <= now) {
      return null;
    }
    const nextIp = clientIp?.trim() || row.last_ip;
    this.#db
      .prepare("UPDATE auth_devices SET last_seen_at = ?, last_ip = ? WHERE id = ?")
      .run(now, nextIp, row.id);
    return {
      userId: row.user_id,
      device: mapAuthDeviceRow({ ...row, last_seen_at: now, last_ip: nextIp }),
    };
  }

  listAuthDevices(): AuthDeviceSession[] {
    const rows = this.#db
      .prepare("SELECT * FROM auth_devices ORDER BY created_at DESC")
      .all() as unknown as AuthDeviceRow[];
    return rows.map(mapAuthDeviceRow);
  }

  approveAuthDevice(deviceId: string): AuthDeviceSession | null {
    const row = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(deviceId) as
      | AuthDeviceRow
      | undefined;
    if (!row) return null;
    if (row.status === "revoked") {
      throw new Error("Cannot approve a revoked device session.");
    }
    if (row.status === "pending") {
      this.#db.prepare("UPDATE auth_devices SET status = 'active' WHERE id = ?").run(deviceId);
    }
    const updated = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(deviceId) as
      | AuthDeviceRow
      | undefined;
    return updated ? mapAuthDeviceRow(updated) : null;
  }

  revokeAuthDevice(deviceId: string): AuthDeviceSession | null {
    const row = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(deviceId) as
      | AuthDeviceRow
      | undefined;
    if (!row) return null;
    this.#db.prepare("UPDATE auth_devices SET status = 'revoked' WHERE id = ?").run(deviceId);
    const updated = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(deviceId) as
      | AuthDeviceRow
      | undefined;
    return updated ? mapAuthDeviceRow(updated) : null;
  }

  revokeAuthDeviceByToken(rawToken: string): AuthDeviceSession | null {
    const trimmed = rawToken.trim();
    if (!trimmed.startsWith("sapbot_dev_")) {
      return null;
    }
    const tokenHash = hashAuthDeviceToken(trimmed);
    const row = this.#db.prepare("SELECT * FROM auth_devices WHERE token_hash = ?").get(tokenHash) as
      | AuthDeviceRow
      | undefined;
    if (!row) return null;
    this.#db.prepare("UPDATE auth_devices SET status = 'revoked' WHERE id = ?").run(row.id);
    const updated = this.#db.prepare("SELECT * FROM auth_devices WHERE id = ?").get(row.id) as
      | AuthDeviceRow
      | undefined;
    return updated ? mapAuthDeviceRow(updated) : null;
  }

  cleanupExpiredAuthDevices(nowIsoStr = nowIso()): number {
    const res = this.#db.prepare("DELETE FROM auth_devices WHERE expires_at <= ?").run(nowIsoStr);
    return Number(res.changes ?? 0);
  }
}

interface AuthDeviceRow {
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

function mapAuthDeviceRow(row: AuthDeviceRow): AuthDeviceSession {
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

function hashAuthPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64, { N: 16_384, r: 8, p: 1 }).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

function verifyAuthPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(password, salt, 64, { N: 16_384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

async function verifyAuthPasswordHashAsync(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = await scryptAsync(password, salt, 64, { N: 16_384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashAuthDeviceToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function estimateModelCostUsd(
  providerId: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  if (providerId === "ollama" || providerId === "lmstudio") return 0;
  const lower = model.toLowerCase();
  let inPerM = 2.0;
  let outPerM = 8.0;
  if (lower.includes("opus")) {
    inPerM = 15.0;
    outPerM = 75.0;
  } else if (lower.includes("sonnet")) {
    inPerM = 3.0;
    outPerM = 15.0;
  } else if (
    lower.includes("haiku") ||
    lower.includes("mini") ||
    lower.includes("flash") ||
    lower.includes("nano")
  ) {
    inPerM = 0.25;
    outPerM = 1.25;
  } else if (lower.includes("gpt-5") || lower.includes("o3") || lower.includes("pro")) {
    inPerM = 5.0;
    outPerM = 20.0;
  } else if (lower.includes("deepseek") || lower.includes("qwen")) {
    inPerM = 0.27;
    outPerM = 1.1;
  }
  return (inputTokens / 1_000_000) * inPerM + (outputTokens / 1_000_000) * outPerM;
}

function mapAgentRow(row: AgentRow): Agent {
  const meta = parseJsonObject<Record<string, unknown>>(row.metadata_json, {}) as AgentMetadata;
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
    workspacePath: row.workspace_path,
    permissionMode: row.permission_mode,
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
    status: row.status,
    activeThreadId: row.active_thread_id,
    customCommand: row.custom_command,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapThreadRow(row: ThreadRow): Thread {
  return {
    id: row.id,
    agentId: row.agent_id,
    title: row.title,
    parentThreadId: row.parent_thread_id ?? null,
    compactedSummary: row.compacted_summary ?? "",
    tokenCount: row.token_count ?? 0,
    contextLimit: row.context_limit ?? 128_000,
    isHidden: row.is_hidden === 1,
    isPinned: row.is_pinned === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPromptTemplateRow(row: PromptTemplateRow): PromptTemplate {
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

function mapMessageRow(row: MessageRow): Message {
  return {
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

function mapQueueRow(row: QueueRow): QueueItem {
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

function mapMemoryRow(row: MemoryRow): MemoryItem {
  return {
    id: row.id,
    agentId: row.agent_id,
    content: row.content,
    tags: parseJsonArray<string>(row.tags_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRoutineRow(row: RoutineRow): RoutineItem {
  return {
    id: row.id,
    agentId: row.agent_id,
    name: row.name,
    prompt: row.prompt,
    intervalMinutes: row.interval_minutes,
    cronExpression: row.cron_expression ?? null,
    enabled: row.enabled === 1,
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    lastStatus: row.last_status ?? null,
    lastOutputPreview: row.last_output_preview ?? null,
    createdAt: row.created_at,
  };
}

function mapMcpServerRow(row: McpServerRow): McpServer {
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

function mapChannelRow(row: ChannelRow): Channel {
  return {
    id: row.id,
    name: row.name,
    topic: row.topic,
    instructions: row.instructions ?? "",
    ownerAgentId: row.owner_agent_id,
    memberAgentIds: parseJsonArray<string>(row.member_agent_ids_json),
    status: row.status,
    browserPolicy: row.browser_policy ?? "shared",
    keepMemoriesInChannel: row.keep_memories_in_channel !== 0,
    compactedSummary: row.compacted_summary ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapChannelMessageRow(row: ChannelMessageRow): ChannelMessage {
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
    createdAt: row.created_at,
  };
}

function mapAgentMailRow(row: AgentMailRow): AgentMailItem {
  return {
    id: row.id,
    fromAgentId: row.from_agent_id,
    fromName: row.from_name,
    toAgentId: row.to_agent_id,
    subject: row.subject,
    body: row.body,
    attachmentPaths: parseJsonArray<string>(row.attachment_paths_json),
    status: row.status,
    createdAt: row.created_at,
  };
}

function mapSharedKvRow(row: SharedKvRow): SharedKvItem {
  return {
    namespace: row.namespace,
    key: row.key,
    value: row.value,
    updatedByAgentId: row.updated_by_agent_id,
    updatedAt: row.updated_at,
  };
}

function mapWebhookRow(row: WebhookRow): WebhookRoute {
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

function mapWorkflowRow(row: WorkflowRow): Workflow {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    steps: parseJsonArray<WorkflowStep>(row.steps_json),
    nodes: parseJsonArray<WorkflowNode>(row.nodes_json),
    edges: parseJsonArray<WorkflowEdge>(row.edges_json),
    graphRevision: row.graph_revision ?? 1,
    webhookSlug: row.webhook_slug ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowRunRow(row: WorkflowRunRow): WorkflowRun {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    status: row.status,
    input: row.input,
    triggeredBy: row.triggered_by ?? "manual",
    stepResults: parseJsonArray<WorkflowStepResult>(row.step_results_json),
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function mapRoutineFlowLinkRow(row: RoutineFlowLinkRow): RoutineFlowLink {
  return {
    id: row.id,
    routineId: row.routine_id,
    fromAgentId: row.from_agent_id,
    toAgentId: row.to_agent_id,
    instruction: row.instruction,
    createdAt: row.created_at,
  };
}

function mapAgentWaitRow(row: AgentWaitRow): AgentWait {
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

function mapBrowserProxyRow(row: BrowserProxyRow): BrowserProxy {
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

function mapMessagingBridgeRow(row: MessagingBridgeRow): MessagingBridge {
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
    enabled: row.enabled === 1,
    status: row.status,
    lastError: row.last_error,
    lastActivityAt: row.last_activity_at,
    createdAt: row.created_at,
  };
}

function parseAllowedAgentIds(raw: string | undefined): string[] {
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

function mapVaultItemRow(row: VaultItemRow): VaultItem {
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

/** RFC 6238 TOTP generator (6-digit, 30s step, HMAC-SHA1) supporting base32 seeds and otpauth:// URIs. */
export function computeTotpCode(
  secretOrUri: string,
  nowMs = Date.now(),
): { code: string; remainingSeconds: number; period: number } | null {
  let seed = secretOrUri.trim();
  let period = 30;
  let digits = 6;
  if (seed.toLowerCase().startsWith("otpauth://")) {
    try {
      const parsed = new URL(seed);
      seed = parsed.searchParams.get("secret") ?? seed;
      const p = Number(parsed.searchParams.get("period") ?? "30");
      if (Number.isFinite(p) && p > 0) period = Math.floor(p);
      const d = Number(parsed.searchParams.get("digits") ?? "6");
      if (Number.isFinite(d) && d >= 6 && d <= 8) digits = Math.floor(d);
    } catch {
      // Fall back to treating raw string as Base32 seed
    }
  }

  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = seed.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bytes.length === 0) {
    return null;
  }

  const epochSec = Math.floor(nowMs / 1000);
  const counter = Math.floor(epochSec / period);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = createHmac("sha1", Buffer.from(bytes)).update(counterBuf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  const mod = 10 ** digits;
  const code = String(binary % mod).padStart(digits, "0");
  return {
    code,
    remainingSeconds: period - (epochSec % period),
    period,
  };
}

function mapHostedSiteRow(row: HostedSiteRow): HostedSite {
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
