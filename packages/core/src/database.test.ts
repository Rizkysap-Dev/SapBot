import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  BOT_COLOR_PRESETS,
  BOT_SHAPES,
  formatModelDisplayName,
  getProviderModels,
  isDarkBotHex,
  listProviders,
} from "@sapbot/contracts";
import { detectProviderSubscriptionStatus, discoverCachedProviderModels } from "./providers/cli-discovery.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { ThemeManager } from "./services/theme-manager.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("SapBotDatabase", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  async function openTempDb(): Promise<SapBotDatabase> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-db-test-"));
    tempDirs.push(dir);
    return new SapBotDatabase(path.join(dir, "sapbot.db"));
  }

  it("creates agents, threads, messages, and memories cleanly", async () => {
    const db = await openTempDb();
    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Research Lead",
        role: "Analyst",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "Be concise.",
        workspacePath: "/tmp/research",
        permissionMode: "workspace-only",
      });
      assert.equal(agent.name, "Research Lead");
      assert.equal(agent.status, "idle");
      assert.equal(agent.activeThreadId, defaultThread.id);

      const thread = db.createThread(agent.id, "Kickoff");
      assert.equal(db.getAgent(agent.id)?.activeThreadId, thread.id);

      const userMsg = db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: "user",
        content: "Summarize Q4 metrics",
        status: "completed",
      });
      assert.equal(db.listMessages(thread.id).length, 1);
      assert.equal(db.getMessage(userMsg.id)?.content, "Summarize Q4 metrics");

      const mem = db.createMemory({
        agentId: agent.id,
        content: "Always cite primary sources.",
        tags: ["style"],
      });
      assert.equal(db.listMemories(agent.id).length, 1);
      assert.equal(db.deleteMemory(mem.id), true);
      assert.equal(db.listMemories(agent.id).length, 0);
    } finally {
      db.close();
    }
  });

  it("enforces FIFO queueing, cancellation, and boot state recovery", async () => {
    const db = await openTempDb();
    try {
      const { agent, defaultThread: thread } = db.createAgent({
        name: "Coder",
        role: "Engineer",
        accent: "emerald",
        providerId: "claude",
        model: "sonnet",
        systemPrompt: "",
        workspacePath: "/tmp/coder",
        permissionMode: "full-access",
      });

      const first = db.enqueueMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: "First task",
        attachments: [],
      });
      const second = db.enqueueMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: "Second task",
        attachments: [],
      });
      const third = db.enqueueMessage({
        agentId: agent.id,
        threadId: thread.id,
        prompt: "Third task",
        attachments: [],
      });

      assert.equal(db.listPendingQueue(agent.id).length, 3);
      assert.equal(db.cancelQueueItem(second.id), true);
      assert.equal(db.listPendingQueue(agent.id).length, 2);

      const claimed = db.claimNextQueuedItem(agent.id);
      assert.equal(claimed?.id, first.id);
      assert.equal(claimed?.status, "running");

      // Simulate interrupted process state before restart.
      db.setAgentStatus(agent.id, "running");
      const streamingMsg = db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: "assistant",
        content: "Partial...",
        status: "streaming",
      });

      db.recoverInterruptedState();

      assert.equal(db.getAgent(agent.id)?.status, "idle");
      assert.equal(db.getMessage(streamingMsg.id)?.status, "interrupted");

      const nextClaimed = db.claimNextQueuedItem(agent.id);
      assert.equal(nextClaimed?.id, third.id);
      db.finishQueueItem(third.id, "completed");
      assert.equal(db.listPendingQueue(agent.id).length, 0);
    } finally {
      db.close();
    }
  });

  it("supports channels, vault encryption, thread compaction/branching, cron routines, MCP, and workflows", async () => {
    const db = await openTempDb();
    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Architect",
        role: "Lead",
        accent: "violet",
        providerId: "claude",
        model: "sonnet",
        systemPrompt: "",
        workspacePath: "/tmp/arch",
        permissionMode: "full-access",
      });

      // Thread messages + pins + reactions + branching + compaction
      const m1 = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "user",
        content: "Message 1",
        status: "completed",
      });
      const m2 = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "assistant",
        content: "Message 2",
        status: "completed",
      });
      db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "user",
        content: "Message 3",
        status: "completed",
      });

      const pinned = db.toggleMessagePin(m1.id);
      assert.equal(pinned?.pinned, true);
      const reacted = db.toggleMessageReaction(m2.id, "🚀", "user");
      assert.deepEqual(reacted?.reactions["🚀"], ["user"]);

      const priorThreads = db.listThreads(agent.id);
      assert.throws(() => db.branchThread(defaultThread.id, "missing"), /branch point/i);
      assert.deepEqual(db.listThreads(agent.id), priorThreads);
      const branched = db.branchThread(defaultThread.id, m2.id, "Feature Branch");
      assert.equal(branched.parentThreadId, defaultThread.id);
      assert.equal(db.listMessages(branched.id).length, 2);

      const compacted = db.compactThread(defaultThread.id, 1);
      // Pinned m1 is preserved verbatim (not duplicated into the summary); unpinned m2 is summarized.
      assert.equal(compacted.compactedSummary.includes("Message 2"), true);
      assert.equal(compacted.compactedSummary.includes("Message 1"), false);
      // Pinned message m1 + last 1 message remain
      assert.equal(db.listMessages(defaultThread.id).length, 2);

      // Encrypted Vault
      const vaultItem = db.createVaultItem({
        label: "Prod DB",
        username: "admin",
        secret: "s3cr3t-p@ssw0rd!",
        domain: "db.internal",
        notes: "Primary cluster",
        allowedAgentIds: [agent.id],
      });
      assert.equal(vaultItem.hasSecret, true);
      assert.deepEqual(vaultItem.allowedAgentIds, [agent.id]);
      const decrypted = db.getVaultSecret(vaultItem.id);
      assert.equal(decrypted?.secret, "s3cr3t-p@ssw0rd!");
      assert.equal(db.getVaultSecretByQuery("db.internal", "login", agent.id), "s3cr3t-p@ssw0rd!");
      assert.equal(db.getVaultSecretByQuery("db.internal", "login", "other-agent"), null);

      const updatedVault = db.updateVaultItem({
        id: vaultItem.id,
        username: "root",
        totpSecret: "JBSWY3DPEHPK3PXP",
        allowedAgentIds: [],
      });
      assert.equal(updatedVault?.username, "root");
      assert.equal(updatedVault?.hasTotp, true);
      assert.deepEqual(updatedVault?.allowedAgentIds, []);
      assert.equal(db.generateVaultTotp(vaultItem.id)?.code.length, 6);
      assert.equal(db.getVaultSecretByQuery("db.internal", "login", "other-agent"), "s3cr3t-p@ssw0rd!");

      const clearedTotp = db.updateVaultItem({
        id: vaultItem.id,
        totpSecret: null,
      });
      assert.equal(clearedTotp?.hasTotp, false);
      assert.equal(db.generateVaultTotp(vaultItem.id), null);

      // Shared Channels
      const channel = db.createChannel({
        name: "engineering",
        topic: "Release coordination",
        ownerAgentId: agent.id,
        memberAgentIds: [agent.id],
      });
      const chanMsg = db.createChannelMessage({
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "You",
        content: "Hello @Architect",
      });
      assert.equal(db.listChannelMessages(channel.id).length, 1);
      const chanReacted = db.toggleChannelMessageReaction(chanMsg.id, "🔥", "user");
      assert.deepEqual(chanReacted?.reactions["🔥"], ["user"]);

      // Cron Routine
      const routine = db.createRoutine({
        agentId: agent.id,
        name: "Morning Standup",
        prompt: "Summarize tasks",
        intervalMinutes: 60,
        cronExpression: "0 9 * * 1-5",
        enabled: true,
      });
      assert.equal(routine.cronExpression, "0 9 * * 1-5");
      assert.equal(Boolean(routine.nextRunAt), true);

      // Shared KV & Workflows
      const kv = db.setSharedKv({ namespace: "release", key: "version", value: "1.0.0" });
      assert.equal(kv.value, "1.0.0");
      assert.equal(db.listSharedKv("release").length, 1);

      const wf = db.createWorkflow({
        name: "Deploy Check",
        description: "Verify build",
        steps: [{ id: "s1", name: "Audit", agentId: agent.id, promptTemplate: "Check {{input}}" }],
      });
      assert.equal(db.listWorkflows().length, 1);
      assert.equal(wf.steps.length, 1);
    } finally {
      db.close();
    }
  });

  it("persists personal settings, server settings, agent metadata, and duplication", async () => {
    const db = await openTempDb();
    try {
      const personal = db.getPersonalSettings();
      assert.equal(personal.sendShortcut, "enter");
      assert.equal(personal.chatColor, "#1E1F25");
      assert.equal(personal.chatColorLight, "#111216");
      const updatedPersonal = db.updatePersonalSettings({
        sendShortcut: "mod-enter",
        interfaceSize: "110",
        macBookNotch: false,
      });
      assert.equal(updatedPersonal.sendShortcut, "mod-enter");
      assert.equal(updatedPersonal.interfaceSize, "110");
      assert.equal(updatedPersonal.macBookNotch, false);

      const server = db.getServerSettings();
      assert.equal(server.computerName, "This Computer");
      const updatedServer = db.updateServerSettings({
        computerName: "Studio M4 Max",
        promptCacheTtl: "1h",
      });
      assert.equal(updatedServer.computerName, "Studio M4 Max");
      assert.equal(updatedServer.promptCacheTtl, "1h");
      db.appendAuditLog({
        actor: "Owner",
        category: "security",
        action: "server.updated",
        detail: "Updated host settings",
      });
      assert.equal(db.getServerSettings().auditLogs.length >= 1, true);

      const { agent, defaultThread } = db.createAgent({
        name: "Grok Engineer",
        role: "Backend",
        accent: "cyan",
        providerId: "grok",
        model: "grok-4",
        systemPrompt: "Write fast code.",
        workspacePath: "/tmp/grok-eng",
        permissionMode: "full-access",
      });
      const updatedAgent = db.updateAgent({
        id: agent.id,
        reasoningEffort: "max",
        fastMode: true,
        pinned: true,
        backupModels: [
          { providerId: "claude", model: "sonnet" },
          { providerId: "openai", model: "gpt-4.1" },
        ],
        allowedFolders: ["/tmp/shared"],
      });
      assert.equal(updatedAgent.reasoningEffort, "max");
      assert.equal(updatedAgent.fastMode, true);
      assert.equal(updatedAgent.pinned, true);
      assert.deepEqual(updatedAgent.backupModels, [
        { providerId: "claude", model: "sonnet" },
        { providerId: "openai", model: "gpt-4.1" },
      ]);
      assert.deepEqual(updatedAgent.allowedFolders, ["/tmp/shared"]);

      const { agent: duplicated } = db.duplicateAgent(agent.id, "/tmp/grok-eng-copy");
      assert.equal(duplicated.name, "Grok Engineer Copy");
      assert.equal(duplicated.reasoningEffort, "max");

      const tempMsg = db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "user",
        content: "Temporary message",
        status: "completed",
      });
      assert.equal(db.listMessages(defaultThread.id).length, 1);
      assert.equal(db.deleteMessage(tempMsg.id), true);
      assert.equal(db.listMessages(defaultThread.id).length, 0);

      const secondThread = db.createThread(agent.id, "Draft Thread");
      const renamedThread = db.renameThread(secondThread.id, "Renamed Thread");
      assert.equal(renamedThread.title, "Renamed Thread");
      const deleteResult = db.deleteThread(secondThread.id);
      assert.equal(deleteResult, true);
      assert.equal(db.getAgent(agent.id)?.activeThreadId, defaultThread.id);

      const waBridge = db.createMessagingBridge({
        platform: "whatsapp",
        name: "WhatsApp Cloud",
        targetType: "agent",
        targetId: agent.id,
        botToken: "EAAB...",
        webhookUrl: "https://graph.facebook.com/v20.0/12345/messages",
        allowedChatId: "6281234567890",
        enabled: true,
      });
      assert.equal(waBridge.platform, "whatsapp");
    } finally {
      db.close();
    }
  });

  it("cleanly deletes an agent along with owned channels, webhooks, bridges, threads, and backup model preferences", async () => {
    const db = await openTempDb();
    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Disposable Bot",
        role: "Temp",
        accent: "rose",
        providerId: "codex",
        model: "gpt-5.4",
        systemPrompt: "",
        workspacePath: "/tmp/disposable-bot",
        permissionMode: "workspace-only",
      });

      const updated = db.updateAgent({
        id: agent.id,
        backupModelsAutomatic: false,
        backupModels: [
          { providerId: "claude", model: "claude-opus-4-6" },
          { providerId: "grok", model: "grok-4.20-0309-reasoning" },
        ],
      });
      assert.equal(updated.backupModelsAutomatic, false);
      assert.equal(updated.backupModels.length, 2);

      // Attach dependent records across tables
      db.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "user",
        content: "Hello",
        status: "completed",
      });
      const ch = db.createChannel({
        name: "bot-channel",
        topic: "Test",
        ownerAgentId: agent.id,
        memberAgentIds: [agent.id],
      });
      db.createWebhook({
        name: "Bot Hook",
        slug: "bot-hook",
        secret: "sec",
        targetType: "agent",
        targetId: agent.id,
        promptTemplate: "{{payload}}",
        enabled: true,
      });
      db.createMessagingBridge({
        platform: "telegram",
        name: "TG Bridge",
        targetType: "agent",
        targetId: agent.id,
        botToken: "123:abc",
        webhookUrl: "",
        allowedChatId: "",
        enabled: true,
      });

      const deleted = db.deleteAgent(agent.id);
      assert.equal(deleted, true);
      assert.equal(db.getAgent(agent.id), null);
      assert.equal(db.listThreads(agent.id).length, 0);
      assert.equal(db.listWebhooks().length, 0);
      assert.equal(db.listMessagingBridges().length, 0);
      const updatedChannel = db.listChannels().find((c) => c.id === ch.id);
      assert.equal(updatedChannel?.ownerAgentId, null);
      assert.deepEqual(updatedChannel?.memberAgentIds, []);
    } finally {
      db.close();
    }
  });

  it("exposes rich 2026 model catalogs and subscription discovery for all 23 providers", async () => {
    const allProviders = listProviders();
    assert.equal(allProviders.length, 23);
    for (const provider of allProviders) {
      const models = getProviderModels(provider.id);
      assert.equal(models.length >= 2, true, `Expected >=2 models for ${provider.id}`);
      const cached = await discoverCachedProviderModels(provider.id);
      assert.equal(cached.length >= models.length, true);
    }
    assert.equal(formatModelDisplayName("claude", "claude-opus-4-6"), "Claude Opus 4.6");
    assert.equal(formatModelDisplayName("codex", "gpt-5.4"), "GPT-5.4");
    const subStatus = detectProviderSubscriptionStatus("claude");
    assert.equal(typeof subStatus.signedIn, "boolean");
  });

  it("persists Horizon Matte bot avatarShape, color presets, and default themes", async () => {
    assert.equal(BOT_SHAPES.length, 10);
    assert.equal(BOT_SHAPES.find((shape) => shape.isDefault)?.id, "bulat");
    assert.equal(BOT_COLOR_PRESETS.length >= 21, true);
    assert.equal(isDarkBotHex("#0F111A"), true);
    assert.equal(isDarkBotHex("#FFFFFF"), false);

    const db = await openTempDb();
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "sapbot-theme-test-"));
    tempDirs.push(workspaceRoot);
    const workspaceManager = new WorkspaceManager(workspaceRoot);
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      routinePollMs: 0,
    });
    try {
      const { agent: defaultBot } = db.createAgent({
        name: "Default Bulat Bot",
        role: "Assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "Ready.",
        workspacePath: "/tmp/default-bulat",
        permissionMode: "workspace-only",
      });
      assert.equal(defaultBot.avatarShape, "bulat");

      const updated = db.updateAgent({
        id: defaultBot.id,
        avatarShape: "heksagon",
        chatColor: "#0F111A",
        chatColorLight: "#1E293B",
      });
      assert.equal(updated.avatarShape, "heksagon");
      assert.equal(updated.chatColor, "#0F111A");
      assert.equal(updated.chatColorLight, "#1E293B");
      assert.equal(db.getAgent(defaultBot.id)?.avatarShape, "heksagon");

      const { agent: duplicated } = db.duplicateAgent(defaultBot.id, "/tmp/horizon-copy");
      assert.equal(duplicated.avatarShape, "heksagon");
      assert.equal(duplicated.chatColor, "#0F111A");
      assert.equal(duplicated.chatColorLight, "#1E293B");

      const { agent: customBot } = db.createAgent({
        name: "Squircle Bot",
        role: "Designer",
        accent: "violet",
        avatarShape: "squircle",
        chatColor: "#FFFFFF",
        providerId: "claude",
        model: "sonnet",
        systemPrompt: "",
        workspacePath: "/tmp/squircle-bot",
        permissionMode: "workspace-only",
      });
      assert.equal(customBot.avatarShape, "squircle");
      assert.equal(customBot.chatColor, "#FFFFFF");

      const themes = new ThemeManager(workspaceRoot).listThemes();
      const themeIds = themes.map((theme) => theme.id);
      assert.equal(themeIds.includes("horizon-matte-dark"), true);
      assert.equal(themeIds.includes("horizon-matte-light"), true);
      const darkTheme = themes.find((theme) => theme.id === "horizon-matte-dark");
      const lightTheme = themes.find((theme) => theme.id === "horizon-matte-light");
      assert.equal(darkTheme?.colors.frame, "#0E0F12");
      assert.equal(darkTheme?.colors.surface, "#141518");
      assert.equal(darkTheme?.colors.accent, "#F4F5F7");
      assert.equal(lightTheme?.colors.accent, "#111216");
      assert.equal(orchestrator.getActiveThemeId(), "horizon-matte-dark");
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("persists agent description, channel instructions/keepMemories, channel compaction, and channel-private isolation", async () => {
    const db = await openTempDb();
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "sapbot-channel-mem-"));
    tempDirs.push(workspaceRoot);
    const workspaceManager = new WorkspaceManager(workspaceRoot);
    try {
      const { agent } = db.createAgent({
        name: "Fleet Builder",
        role: "Agent Architect",
        description: "Designs and audits agents, skills, and routines.",
        accent: "amber",
        providerId: "claude",
        model: "claude-sonnet-4-6",
        systemPrompt: "Always audit tool specs.",
        workspacePath: path.join(workspaceRoot, "fleet-builder"),
        permissionMode: "workspace-only",
      });
      assert.equal(agent.description, "Designs and audits agents, skills, and routines.");

      const updatedAgent = db.updateAgent({
        id: agent.id,
        description: "Updated specialist description.",
      });
      assert.equal(updatedAgent.description, "Updated specialist description.");
      const { agent: cloned } = db.duplicateAgent(agent.id, path.join(workspaceRoot, "fleet-copy"));
      assert.equal(cloned.description, "Updated specialist description.");

      const channel = db.createChannel({
        name: "investasi",
        topic: "Quant Crypto",
        instructions: "Gunakan @ChiefInvestmentOfficer sebagai koordinator utama.",
        ownerAgentId: agent.id,
        memberAgentIds: [agent.id],
      });
      assert.equal(channel.instructions, "Gunakan @ChiefInvestmentOfficer sebagai koordinator utama.");
      assert.equal(channel.keepMemoriesInChannel, true);

      const updatedCh = db.updateChannel({
        id: channel.id,
        instructions: "Updated channel protocol.",
        keepMemoriesInChannel: false,
      });
      assert.equal(updatedCh.instructions, "Updated channel protocol.");
      assert.equal(updatedCh.keepMemoriesInChannel, false);
      assert.equal(db.getChannel(channel.id)?.instructions, "Updated channel protocol.");
      assert.equal(db.getChannel(channel.id)?.keepMemoriesInChannel, false);

      db.createChannelMessage({
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "You",
        content: "First analysis turn",
      });
      db.createChannelMessage({
        channelId: channel.id,
        senderType: "agent",
        senderId: agent.id,
        senderName: agent.name,
        content: "Second analysis turn",
      });
      const compacted = db.compactChannel(channel.id, 1);
      assert.equal(compacted.compactedSummary.includes("First analysis turn"), true);
      assert.equal(db.listChannelMessages(channel.id).length, 1);

      db.clearChannelMessages(channel.id);
      assert.equal(db.getChannel(channel.id)?.compactedSummary, "");

      const pubMem = db.createMemory({
        agentId: agent.id,
        content: "Public memory always visible.",
        tags: ["global"],
      });
      const privMem = db.createMemory({
        agentId: agent.id,
        content: "Secret alpha in investasi only.",
        tags: ["channel-private", `channel:${channel.id}`],
      });
      const memories = [pubMem, privMem];

      const dmPrompt = await workspaceManager.buildEffectiveSystemPrompt(updatedAgent, memories, []);
      assert.equal(dmPrompt.includes("Updated specialist description."), true);
      assert.equal(dmPrompt.includes("Public memory always visible."), true);
      assert.equal(dmPrompt.includes("Secret alpha in investasi only."), false);

      const chPrompt = await workspaceManager.buildEffectiveSystemPrompt(updatedAgent, memories, [], {
        channelId: channel.id,
      });
      assert.equal(chPrompt.includes("Secret alpha in investasi only."), true);
    } finally {
      db.close();
    }
  });

  it("upgrades a v0.1.0 (schema v17) database cleanly to v44 without losing agents, messages, memories, or settings", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-v010-upgrade-"));
    try {
      const dbPath = path.join(dir, "sapbot.db");
      const seed = new SapBotDatabase(dbPath);
      const { agent, defaultThread } = seed.createAgent({
        name: "Release Tester",
        role: "QA",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "Keep answers short.",
        workspacePath: path.join(dir, "Agents", "release-tester"),
        permissionMode: "workspace-only",
      });
      seed.createMessage({
        threadId: defaultThread.id,
        agentId: agent.id,
        role: "user",
        content: "Historical message before upgrade",
        status: "completed",
      });
      seed.createMemory({
        agentId: agent.id,
        content: "Tagged global fact",
        tags: ["global"],
      });
      seed.createMemory({
        agentId: agent.id,
        content: "Untagged v0.1.0 fact",
        tags: [],
      });
      seed.close();

      // Revert post-v0.1.0 migrations (v18 fts triggers, v19 audit_logs table, v20 memory scope columns)
      // and seed a legacy server_settings blob with custom hostPersonality + legacy auditLogs
      const { DatabaseSync } = await import("node:sqlite");
      const raw = new DatabaseSync(dbPath);
      raw.exec(`
        DROP TABLE IF EXISTS audit_logs;
        DROP INDEX IF EXISTS idx_memories_agent_scope;
        ALTER TABLE memories DROP COLUMN scope;
        ALTER TABLE memories DROP COLUMN channel_id;
        ALTER TABLE memories DROP COLUMN thread_id;
        ALTER TABLE memories DROP COLUMN shared_channels_json;
        ALTER TABLE memories DROP COLUMN shared_agents_json;
        ALTER TABLE memories DROP COLUMN needs_review;
        DELETE FROM schema_migrations WHERE version >= 18;
      `);
      raw
        .prepare(
          `INSERT INTO settings (key, value, updated_at)
           VALUES ('server_settings', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        )
        .run(
          JSON.stringify({
            hostPersonality: "Legacy custom host personality preserved across upgrade.",
            auditLogs: [
              {
                id: "v010-audit-1",
                timestamp: "2026-11-22T00:00:00.000Z",
                actor: "Owner",
                category: "security",
                action: "v0.1.0 Init",
                detail: "Seeded before v19/v20 migration",
              },
            ],
          }),
          new Date().toISOString(),
        );
      const preVersionRow = raw.prepare("SELECT MAX(version) as v FROM schema_migrations").get() as {
        v: number;
      };
      assert.equal(preVersionRow.v, 17);
      raw.close();

      // Reopen on current SapBotDatabase and verify lossless upgrade through latest migration
      const upgraded = new SapBotDatabase(dbPath);
      try {
        const postRaw = new DatabaseSync(dbPath, { readOnly: true });
        const postVersionRow = postRaw.prepare("SELECT MAX(version) as v FROM schema_migrations").get() as {
          v: number;
        };
        postRaw.close();
        assert.equal(postVersionRow.v, 44);

        const loadedAgent = upgraded.getAgent(agent.id);
        assert.equal(loadedAgent?.name, "Release Tester");
        assert.equal(upgraded.listMessages(defaultThread.id).length, 1);
        assert.equal(
          upgraded.listMessages(defaultThread.id)[0]?.content,
          "Historical message before upgrade",
        );
        assert.equal(
          upgraded.getServerSettings().hostPersonality,
          "Legacy custom host personality preserved across upgrade.",
        );
        const migratedAudit = upgraded.listAuditLogs({ limit: 10 });
        assert.ok(migratedAudit.logs.some((e) => e.id === "v010-audit-1"));

        const allMems = upgraded.listMemories(agent.id);
        assert.equal(allMems.length, 2);
        const globalMem = allMems.find((m) => m.content === "Tagged global fact");
        const untaggedMem = allMems.find((m) => m.content === "Untagged v0.1.0 fact");
        assert.equal(globalMem?.scope, "shared-agent");
        assert.equal(globalMem?.needsReview, false);
        assert.equal(untaggedMem?.scope, "private");
        assert.equal(untaggedMem?.needsReview, true);
      } finally {
        upgraded.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
