import type { DatabaseSync } from "node:sqlite";
import { backfillAuditLogsFromServerSettings } from "./audit-store.js";

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
  readonly run?: (db: DatabaseSync) => void;
}

export const MIGRATIONS: readonly Migration[] = [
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
  {
    version: 20,
    name: "memory_origin_scope_and_sharing",
    sql: `
      SELECT 1;
    `,
    run: (db) => {
      const existingCols = new Set(
        (db.prepare("PRAGMA table_info(memories)").all() as Array<{ name: string }>).map((c) => c.name),
      );
      const columnsToAdd: Array<[string, string]> = [
        ["scope", "TEXT NOT NULL DEFAULT 'private'"],
        ["channel_id", "TEXT"],
        ["thread_id", "TEXT"],
        ["shared_channels_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["shared_agents_json", "TEXT NOT NULL DEFAULT '[]'"],
        ["needs_review", "INTEGER NOT NULL DEFAULT 0"],
      ];
      for (const [colName, colDef] of columnsToAdd) {
        if (!existingCols.has(colName)) {
          db.exec(`ALTER TABLE memories ADD COLUMN ${colName} ${colDef};`);
        }
      }
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_memories_agent_scope ON memories(agent_id, scope, channel_id);",
      );

      const rows = db.prepare("SELECT id, tags_json FROM memories").all() as Array<{
        id: string;
        tags_json: string;
      }>;
      const updateStmt = db.prepare(
        "UPDATE memories SET scope = ?, channel_id = ?, thread_id = ?, needs_review = ? WHERE id = ?",
      );
      for (const row of rows) {
        let tags: string[] = [];
        try {
          const parsed = JSON.parse(row.tags_json);
          if (Array.isArray(parsed)) {
            tags = parsed.filter((t): t is string => typeof t === "string");
          }
        } catch {
          tags = [];
        }
        const channelTag = tags.find((t) => t.startsWith("channel:") && t.slice(8).trim().length > 0);
        const threadTag = tags.find((t) => t.startsWith("thread:") && t.slice(7).trim().length > 0);
        const channelId = channelTag ? channelTag.slice(8).trim() : null;
        const threadId = threadTag ? threadTag.slice(7).trim() : null;

        if (channelId || tags.includes("channel-private")) {
          updateStmt.run("channel", channelId, threadId, 0, row.id);
        } else if (tags.includes("shared-global")) {
          updateStmt.run("shared-global", null, threadId, 0, row.id);
        } else if (tags.includes("global") || tags.includes("shared-agent")) {
          updateStmt.run("shared-agent", null, threadId, 0, row.id);
        } else if (threadId || tags.includes("thread-private")) {
          updateStmt.run("private", null, threadId, 0, row.id);
        } else {
          updateStmt.run("private", null, null, 1, row.id);
        }
      }
    },
  },
  {
    version: 21,
    name: "agent_mailbox_idempotency",
    sql: "",
    run: (db) => {
      const cols = db.prepare("PRAGMA table_info(agent_mailbox)").all() as Array<{ name: string }>;
      const existing = new Set(cols.map((c) => c.name));
      if (!existing.has("idempotency_key")) {
        db.exec("ALTER TABLE agent_mailbox ADD COLUMN idempotency_key TEXT;");
      }
      db.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_mailbox_idempotency ON agent_mailbox(to_agent_id, idempotency_key) WHERE idempotency_key IS NOT NULL;",
      );
    },
  },
  {
    version: 22,
    name: "routine_quota_hold_and_catchup",
    sql: "",
    run: (db) => {
      const cols = db.prepare("PRAGMA table_info(routines)").all() as Array<{ name: string }>;
      const existing = new Set(cols.map((c) => c.name));
      const additions: Array<[string, string]> = [
        ["catch_up_missed", "INTEGER NOT NULL DEFAULT 1"],
        ["quota_hold_until", "TEXT"],
        ["missed_run_count", "INTEGER NOT NULL DEFAULT 0"],
      ];
      for (const [colName, colDef] of additions) {
        if (!existing.has(colName)) {
          db.exec(`ALTER TABLE routines ADD COLUMN ${colName} ${colDef};`);
        }
      }
    },
  },
  {
    version: 23,
    name: "meeting_notes_and_context",
    sql: `
      CREATE TABLE IF NOT EXISTS meeting_notes (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        thread_id TEXT,
        title TEXT NOT NULL,
        duration_seconds REAL NOT NULL DEFAULT 0,
        transcript TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        action_items_json TEXT NOT NULL DEFAULT '[]',
        markdown_path TEXT,
        memory_id TEXT,
        audio_sources_json TEXT NOT NULL DEFAULT '["microphone"]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_meeting_notes_agent_created
        ON meeting_notes(agent_id, created_at DESC);
    `,
  },
  {
    version: 24,
    name: "agent_governance_drafts",
    sql: `
      CREATE TABLE IF NOT EXISTS agent_governance_drafts (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_name TEXT NOT NULL,
        proposed_by_agent_id TEXT,
        proposed_by_agent_name TEXT NOT NULL DEFAULT 'Agent',
        source_tool TEXT NOT NULL DEFAULT 'create_agent',
        proposed_mandate_policy TEXT NOT NULL DEFAULT '',
        proposed_system_prompt_locked INTEGER NOT NULL DEFAULT 0,
        proposed_system_prompt TEXT NOT NULL DEFAULT '',
        profile_fingerprint TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        status_reason TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        resolved_at TEXT,
        resolved_by TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_governance_drafts_agent_status
        ON agent_governance_drafts(agent_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_governance_drafts_status_expires
        ON agent_governance_drafts(status, expires_at);
    `,
  },
  {
    version: 25,
    name: "upgrade_sapbot_git_coauthor_trailer",
    sql: "",
    run: (db) => {
      const row = db.prepare("SELECT value FROM settings WHERE key = 'server_settings'").get() as
        | { value?: string }
        | undefined;
      if (!row?.value) return;
      try {
        const parsed = JSON.parse(row.value) as Record<string, unknown>;
        if (parsed.gitCoAuthorTrailer === "Co-Authored-By: SapBot <agent@sapbot.local>") {
          parsed.gitCoAuthorTrailer = "Co-Authored-By: SapBot <365882615+sapbot-ai@users.noreply.github.com>";
          db.prepare("UPDATE settings SET value = ? WHERE key = 'server_settings'").run(
            JSON.stringify(parsed),
          );
        }
      } catch {
        // Ignore malformed legacy settings JSON; schema parser falls back cleanly.
      }
    },
  },
  {
    version: 26,
    name: "upgrade_default_compact_window_200k",
    sql: "",
    run: (db) => {
      db.prepare("UPDATE threads SET context_limit = 200000 WHERE context_limit = 128000").run();
      const row = db.prepare("SELECT value FROM settings WHERE key = 'server_settings'").get() as
        | { value?: string }
        | undefined;
      if (!row?.value) return;
      try {
        const parsed = JSON.parse(row.value) as Record<string, unknown>;
        if (parsed.claudeCompactWindowTokens === 128000) {
          parsed.claudeCompactWindowTokens = 200000;
          db.prepare("UPDATE settings SET value = ? WHERE key = 'server_settings'").run(
            JSON.stringify(parsed),
          );
        }
      } catch {
        // Ignore malformed legacy settings JSON; schema parser falls back cleanly.
      }
    },
  },
  {
    version: 27,
    name: "turn_checkpoints",
    sql: `
      CREATE TABLE IF NOT EXISTS turn_checkpoints (
        id TEXT PRIMARY KEY,
        workspace_path TEXT NOT NULL,
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        pre_tree_hash TEXT NOT NULL,
        post_tree_hash TEXT NOT NULL,
        files_changed_json TEXT NOT NULL DEFAULT '[]',
        restored_at TEXT,
        restored_safety_checkpoint_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_turn_checkpoints_thread_created
        ON turn_checkpoints(thread_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_turn_checkpoints_message
        ON turn_checkpoints(message_id);
      CREATE INDEX IF NOT EXISTS idx_turn_checkpoints_workspace_created
        ON turn_checkpoints(workspace_path, created_at DESC);
    `,
  },
  {
    version: 28,
    name: "wave3_coordination_indexes_and_goals",
    sql: "",
    run: (db) => {
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_usage_events_agent_created ON usage_events(agent_id, created_at DESC);",
      );
      const channelCols = db.prepare("PRAGMA table_info(channels)").all() as Array<{
        name?: string;
      }>;
      if (!channelCols.some((c) => c.name === "goals_json")) {
        db.exec("ALTER TABLE channels ADD COLUMN goals_json TEXT NOT NULL DEFAULT '[]';");
      }
    },
  },
  {
    version: 29,
    name: "wave12b_usage_phase_telemetry",
    sql: "",
    run: (db) => {
      const usageCols = db.prepare("PRAGMA table_info(usage_events)").all() as Array<{
        name?: string;
      }>;
      if (!usageCols.some((c) => c.name === "queue_ms")) {
        db.exec("ALTER TABLE usage_events ADD COLUMN queue_ms INTEGER;");
      }
      if (!usageCols.some((c) => c.name === "llm_ms")) {
        db.exec("ALTER TABLE usage_events ADD COLUMN llm_ms INTEGER;");
      }
      if (!usageCols.some((c) => c.name === "tool_ms")) {
        db.exec("ALTER TABLE usage_events ADD COLUMN tool_ms INTEGER;");
      }
    },
  },
  {
    version: 30,
    name: "wave13a_bridge_workflow_policy",
    sql: "",
    run: (db) => {
      const bridgeCols = db.prepare("PRAGMA table_info(messaging_bridges)").all() as Array<{
        name?: string;
      }>;
      if (!bridgeCols.some((c) => c.name === "allow_workflow_triggers")) {
        db.exec(
          "ALTER TABLE messaging_bridges ADD COLUMN allow_workflow_triggers INTEGER NOT NULL DEFAULT 0;",
        );
      }
      if (!bridgeCols.some((c) => c.name === "allowed_workflow_ids_json")) {
        db.exec(
          "ALTER TABLE messaging_bridges ADD COLUMN allowed_workflow_ids_json TEXT NOT NULL DEFAULT '[]';",
        );
      }
    },
  },
  {
    version: 31,
    name: "durable_queue_history_and_workflow_runs",
    sql: "",
    run(db) {
      for (const [table, column, definition] of [
        ["messages", "archived", "INTEGER NOT NULL DEFAULT 0"],
        ["channel_messages", "archived", "INTEGER NOT NULL DEFAULT 0"],
        ["message_queue", "context_json", "TEXT"],
        ["outbound_deliveries", "in_flight", "INTEGER NOT NULL DEFAULT 0"],
        ["messages", "reply_to_message_id", "TEXT"],
        ["workflow_runs", "snapshot_json", "TEXT"],
        ["workflow_runs", "schedule_slot", "TEXT"],
      ] as const) {
        if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name=?`).get(column))
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
      db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_run_slot ON workflow_runs(workflow_id,schedule_slot) WHERE schedule_slot IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_active_chat ON messages(thread_id,archived,created_at);
      CREATE INDEX IF NOT EXISTS idx_active_channel ON channel_messages(channel_id,archived,created_at);`);
    },
  },
  {
    version: 32,
    name: "wave16a_projects_and_issue_kanban_board",
    sql: `
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        owner_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
        budget_usd REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS project_issues (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        parent_issue_id TEXT REFERENCES project_issues(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'backlog',
        priority TEXT NOT NULL DEFAULT 'medium',
        assignee_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
        thread_id TEXT,
        acceptance_criteria TEXT NOT NULL DEFAULT '',
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL DEFAULT 'Owner',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_project_issues_project_status ON project_issues(project_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_project_issues_assignee ON project_issues(assignee_agent_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_project_issues_parent ON project_issues(parent_issue_id);

      CREATE TABLE IF NOT EXISTS project_issue_comments (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL REFERENCES project_issues(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        author_agent_id TEXT,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_issue_comments_issue ON project_issue_comments(issue_id, created_at ASC);
    `,
  },
  {
    version: 33,
    name: "wave16b_heartbeats_watchdog_durable_workflows",
    sql: "",
    run(db) {
      for (const [table, column, definition] of [
        ["workflow_runs", "suspended_at", "TEXT"],
        ["workflow_runs", "pending_approval_node_id", "TEXT"],
        ["workflow_runs", "approval_prompt", "TEXT"],
        ["workflow_runs", "approval_note", "TEXT"],
      ] as const) {
        if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name=?`).get(column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS event_triggers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          event_type TEXT NOT NULL,
          filter_pattern TEXT NOT NULL DEFAULT '',
          action_type TEXT NOT NULL DEFAULT 'wake_agent',
          target_id TEXT NOT NULL,
          prompt_template TEXT NOT NULL DEFAULT '',
          cooldown_seconds INTEGER NOT NULL DEFAULT 60,
          enabled INTEGER NOT NULL DEFAULT 1,
          last_triggered_at TEXT,
          trigger_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_event_triggers_type ON event_triggers(event_type, enabled);

        CREATE TABLE IF NOT EXISTS heartbeat_events (
          id TEXT PRIMARY KEY,
          trigger_id TEXT REFERENCES event_triggers(id) ON DELETE SET NULL,
          event_type TEXT NOT NULL,
          source_id TEXT NOT NULL,
          summary TEXT NOT NULL,
          payload_json TEXT NOT NULL DEFAULT '{}',
          target_id TEXT,
          status TEXT NOT NULL,
          error TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_heartbeat_events_created ON heartbeat_events(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_heartbeat_events_type ON heartbeat_events(event_type, created_at DESC);

        CREATE TABLE IF NOT EXISTS watchdog_alerts (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          severity TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          agent_id TEXT,
          title TEXT NOT NULL,
          detail TEXT NOT NULL,
          resolved_at TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_watchdog_alerts_open ON watchdog_alerts(resolved_at, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_watchdog_alerts_entity ON watchdog_alerts(kind, entity_id, resolved_at);
      `);
    },
  },
  {
    version: 34,
    name: "wave16c_3level_budgets_and_usage_dimensions",
    sql: "",
    run(db) {
      for (const [table, column, definition] of [
        ["usage_events", "project_id", "TEXT"],
        ["usage_events", "workflow_id", "TEXT"],
        ["workflows", "budget_usd", "REAL NOT NULL DEFAULT 0"],
      ] as const) {
        if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name=?`).get(column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_usage_events_project ON usage_events(project_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_usage_events_workflow ON usage_events(workflow_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_usage_events_model ON usage_events(provider_id, model, created_at DESC);
      `);
    },
  },
  {
    version: 35,
    name: "wave17a_artifacts_canvas_versions_comments",
    sql: `
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'markdown',
        language TEXT,
        content TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        thread_id TEXT,
        channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL DEFAULT 'Owner',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_artifacts_thread ON artifacts(thread_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_artifacts_agent ON artifacts(agent_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_artifacts_channel ON artifacts(channel_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS artifact_versions (
        id TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        edited_by TEXT NOT NULL DEFAULT 'Owner',
        created_at TEXT NOT NULL,
        UNIQUE(artifact_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_artifact_versions_artifact ON artifact_versions(artifact_id, version DESC);

      CREATE TABLE IF NOT EXISTS artifact_comments (
        id TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
        version INTEGER NOT NULL DEFAULT 1,
        quote TEXT NOT NULL DEFAULT '',
        line_start INTEGER,
        line_end INTEGER,
        author TEXT NOT NULL,
        author_agent_id TEXT,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        resolved_by TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_artifact_comments_artifact ON artifact_comments(artifact_id, status, created_at ASC);
    `,
  },
  {
    version: 36,
    name: "wave18a_hybrid_semantic_memory_and_lifecycle",
    sql: "",
    run(db) {
      for (const [column, definition] of [
        ["memory_type", "TEXT NOT NULL DEFAULT 'semantic'"],
        ["confidence", "REAL NOT NULL DEFAULT 0.85"],
        ["valid_until", "TEXT"],
        ["supersedes_id", "TEXT"],
        ["superseded_by_id", "TEXT"],
        ["source_ref", "TEXT"],
      ] as const) {
        if (!db.prepare("SELECT 1 FROM pragma_table_info('memories') WHERE name=?").get(column)) {
          db.exec(`ALTER TABLE memories ADD COLUMN ${column} ${definition}`);
        }
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS memory_embeddings (
          memory_id TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
          provider TEXT NOT NULL,
          model TEXT NOT NULL,
          dimensions INTEGER NOT NULL,
          vector_json TEXT NOT NULL,
          content_sha256 TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_memory_embeddings_provider
          ON memory_embeddings(provider, model);
        CREATE INDEX IF NOT EXISTS idx_memories_agent_type
          ON memories(agent_id, memory_type, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_memories_superseded_by
          ON memories(superseded_by_id);
      `);
      // Backfill existing user-profile memories so typed queries work immediately after upgrade
      db.exec(`
        UPDATE memories
        SET memory_type = 'user_profile'
        WHERE memory_type = 'semantic'
          AND (LOWER(tags_json) LIKE '%"user-profile"%' OR LOWER(tags_json) LIKE '%"user-preference"%');
      `);
    },
  },
  {
    version: 37,
    name: "wave18b_knowledge_base_rag_index",
    sql: `
      CREATE TABLE IF NOT EXISTS knowledge_documents (
        id TEXT PRIMARY KEY,
        source_kind TEXT NOT NULL,
        file_path TEXT NOT NULL UNIQUE,
        relative_path TEXT NOT NULL,
        title TEXT NOT NULL,
        file_ext TEXT NOT NULL,
        content_sha256 TEXT NOT NULL,
        byte_size INTEGER NOT NULL DEFAULT 0,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        indexed_at TEXT NOT NULL,
        mtime_iso TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_knowledge_documents_source
        ON knowledge_documents(source_kind, indexed_at DESC);

      CREATE TABLE IF NOT EXISTS knowledge_chunks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        heading TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL,
        line_start INTEGER NOT NULL DEFAULT 1,
        line_end INTEGER NOT NULL DEFAULT 1,
        embedding_provider TEXT NOT NULL,
        embedding_model TEXT NOT NULL,
        vector_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_document
        ON knowledge_chunks(document_id, chunk_index ASC);

      CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
        chunk_id UNINDEXED,
        document_id UNINDEXED,
        heading,
        content,
        tokenize='unicode61'
      );

      CREATE TRIGGER IF NOT EXISTS trg_knowledge_chunks_fts_ai AFTER INSERT ON knowledge_chunks BEGIN
        INSERT INTO knowledge_chunks_fts (chunk_id, document_id, heading, content)
        VALUES (NEW.id, NEW.document_id, NEW.heading, NEW.content);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_knowledge_chunks_fts_au AFTER UPDATE OF heading, content ON knowledge_chunks BEGIN
        DELETE FROM knowledge_chunks_fts WHERE chunk_id = OLD.id;
        INSERT INTO knowledge_chunks_fts (chunk_id, document_id, heading, content)
        VALUES (NEW.id, NEW.document_id, NEW.heading, NEW.content);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_knowledge_chunks_fts_ad AFTER DELETE ON knowledge_chunks BEGIN
        DELETE FROM knowledge_chunks_fts WHERE chunk_id = OLD.id;
      END;
    `,
  },
  {
    version: 38,
    name: "wave18c_notification_center_and_push_tokens",
    sql: `
      CREATE TABLE IF NOT EXISTS notification_inbox (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'info',
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        agent_id TEXT,
        thread_id TEXT,
        channel_id TEXT,
        interaction_id TEXT,
        read_at TEXT,
        escalated_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_notification_inbox_created
        ON notification_inbox(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_notification_inbox_unread
        ON notification_inbox(read_at, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_notification_inbox_interaction
        ON notification_inbox(interaction_id);

      CREATE TABLE IF NOT EXISTS push_device_tokens (
        id TEXT PRIMARY KEY,
        expo_push_token TEXT NOT NULL UNIQUE,
        platform TEXT NOT NULL DEFAULT 'ios',
        device_name TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        last_sent_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 39,
    name: "wave19a_swarm_mode_and_external_byoa_agents",
    sql: `
      CREATE TABLE IF NOT EXISTS swarm_sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        goal TEXT NOT NULL,
        coordinator_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'running',
        summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_swarm_sessions_created
        ON swarm_sessions(created_at DESC);

      CREATE TABLE IF NOT EXISTS swarm_workers (
        id TEXT PRIMARY KEY,
        swarm_id TEXT NOT NULL REFERENCES swarm_sessions(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        task_brief TEXT NOT NULL,
        workspace_mode TEXT NOT NULL DEFAULT 'inherit',
        worktree_branch TEXT,
        worktree_path TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        output TEXT NOT NULL DEFAULT '',
        error TEXT,
        started_at TEXT,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_swarm_workers_swarm
        ON swarm_workers(swarm_id);

      CREATE TABLE IF NOT EXISTS swarm_board_messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        swarm_id TEXT NOT NULL REFERENCES swarm_sessions(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_swarm_board_swarm_seq
        ON swarm_board_messages(swarm_id, seq ASC);

      CREATE TABLE IF NOT EXISTS external_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'External Agent',
        protocol TEXT NOT NULL DEFAULT 'ag-ui',
        endpoint_url TEXT NOT NULL,
        auth_token_enc TEXT,
        headers_json TEXT NOT NULL DEFAULT '{}',
        capabilities_json TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'idle',
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 40,
    name: "wave23a_proactive_daily_briefs",
    sql: `
      CREATE TABLE IF NOT EXISTS daily_briefs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'manual',
        date_key TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        markdown TEXT NOT NULL,
        sections_json TEXT NOT NULL DEFAULT '[]',
        stats_json TEXT NOT NULL DEFAULT '{}',
        delivered_inbox INTEGER NOT NULL DEFAULT 0,
        delivered_bridges_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_daily_briefs_created
        ON daily_briefs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_daily_briefs_date_kind
        ON daily_briefs(date_key, kind);
    `,
  },
  {
    version: 41,
    name: "wave25a1_a2a_tasks",
    sql: `
      CREATE TABLE IF NOT EXISTS a2a_tasks (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        agent_id TEXT,
        state TEXT NOT NULL DEFAULT 'submitted',
        status_message TEXT,
        status_timestamp TEXT NOT NULL,
        history_json TEXT NOT NULL DEFAULT '[]',
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_a2a_tasks_updated
        ON a2a_tasks(updated_at DESC);
    `,
  },
  {
    version: 42,
    name: "channel_routing_pins_fts_read_and_routines",
    sql: "",
    run(db) {
      for (const [table, column, definition] of [
        ["channels", "routing_mode", "TEXT NOT NULL DEFAULT 'lead'"],
        ["channels", "mirror_to_bridge", "INTEGER NOT NULL DEFAULT 0"],
        ["channels", "last_read_at", "TEXT"],
        ["channel_messages", "pinned", "INTEGER NOT NULL DEFAULT 0"],
        ["channel_messages", "edited_at", "TEXT"],
        ["routines", "target_channel_id", "TEXT"],
      ] as const) {
        if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name=?`).get(column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_channel_messages_pinned
          ON channel_messages(channel_id, pinned, created_at DESC);
        CREATE VIRTUAL TABLE IF NOT EXISTS channel_messages_fts USING fts5(
          message_id UNINDEXED,
          channel_id UNINDEXED,
          sender_name,
          content,
          tokenize='unicode61'
        );
        DELETE FROM channel_messages_fts;
        INSERT INTO channel_messages_fts (rowid, message_id, channel_id, sender_name, content)
        SELECT rowid, id, channel_id, sender_name, content FROM channel_messages;
        DROP TRIGGER IF EXISTS trg_channel_messages_fts_ai;
        DROP TRIGGER IF EXISTS trg_channel_messages_fts_au;
        DROP TRIGGER IF EXISTS trg_channel_messages_fts_ad;
        CREATE TRIGGER trg_channel_messages_fts_ai AFTER INSERT ON channel_messages BEGIN
          INSERT INTO channel_messages_fts (rowid, message_id, channel_id, sender_name, content)
          VALUES (NEW.rowid, NEW.id, NEW.channel_id, NEW.sender_name, NEW.content);
        END;
        CREATE TRIGGER trg_channel_messages_fts_au AFTER UPDATE OF content, sender_name ON channel_messages BEGIN
          DELETE FROM channel_messages_fts WHERE rowid = OLD.rowid;
          INSERT INTO channel_messages_fts (rowid, message_id, channel_id, sender_name, content)
          VALUES (NEW.rowid, NEW.id, NEW.channel_id, NEW.sender_name, NEW.content);
        END;
        CREATE TRIGGER trg_channel_messages_fts_ad AFTER DELETE ON channel_messages BEGIN
          DELETE FROM channel_messages_fts WHERE rowid = OLD.rowid;
        END;
      `);
    },
  },
  {
    version: 43,
    name: "client_message_receipts",
    sql: `
      CREATE TABLE IF NOT EXISTS client_message_receipts (
        operation_id TEXT PRIMARY KEY,
        request_digest TEXT,
        message_id TEXT REFERENCES messages(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_client_receipts_message ON client_message_receipts(message_id);
      CREATE TRIGGER IF NOT EXISTS clear_client_receipt_digest AFTER UPDATE OF message_id ON client_message_receipts
        WHEN NEW.message_id IS NULL BEGIN
          UPDATE client_message_receipts SET request_digest=NULL WHERE operation_id=NEW.operation_id;
        END;
    `,
  },
  {
    version: 44,
    name: "channel_dispatch_recovery",
    sql: `
      CREATE TABLE IF NOT EXISTS channel_unread (
        message_id TEXT PRIMARY KEY REFERENCES channel_messages(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_channel_unread ON channel_unread(channel_id);
      INSERT OR IGNORE INTO channel_unread(message_id, channel_id)
        SELECT m.id, m.channel_id FROM channel_messages m JOIN channels c ON c.id=m.channel_id
        WHERE m.sender_type!='user' AND m.created_at>c.last_read_at;
      CREATE TRIGGER IF NOT EXISTS track_channel_unread AFTER INSERT ON channel_messages
        WHEN NEW.sender_type!='user' BEGIN
          INSERT INTO channel_unread(message_id,channel_id) VALUES(NEW.id,NEW.channel_id);
        END;
      CREATE TABLE IF NOT EXISTS channel_dispatches (
        process_id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL REFERENCES channel_messages(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL,
        stage TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dispatch_message ON channel_dispatches(message_id);
    `,
  },
  {
    version: 45,
    name: "webauthn_passkeys",
    sql: `
      CREATE TABLE IF NOT EXISTS auth_passkeys (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
        credential_id TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        public_key_jwk TEXT NOT NULL,
        algorithm INTEGER NOT NULL,
        sign_count INTEGER NOT NULL DEFAULT 0,
        transports_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_auth_passkeys_user ON auth_passkeys(user_id);
    `,
  },
];
