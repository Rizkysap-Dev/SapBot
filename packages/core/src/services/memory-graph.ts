import path from "node:path";
import {
  type AuditLogCategory,
  AuditLogCategorySchema,
  type AuditLogEntry,
  type BudgetUtilization,
  type CommandCenterAgentCard,
  type CommandCenterOverview,
  computeIssueCompletionPercent,
  DEFAULT_SERVER_SETTINGS,
  type EstopStatus,
  type IssueStatus,
  type IssueStatusCounts,
  type IssueSummaryStats,
  type MemoryGraphEdge,
  type MemoryGraphNode,
  type MemoryGraphQuery,
  type MemoryGraphResult,
  type MemoryItem,
  type ServerSettings,
  ServerSettingsSchema,
  type SystemMetrics,
  type TaskLease,
  type TaskLeaseStatus,
} from "@sapbot/contracts";
import { computeBudgetUtilization } from "../runtime/budget-guard.js";
import type { SapBotDatabase } from "../storage/database.js";
import {
  type AgentRow,
  type ChannelRow,
  type MemoryRow,
  mapAgentRow,
  mapChannelRow,
  mapMemoryRow,
  nowIso,
  parseJsonObject,
} from "../storage/row-mappers.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import {
  computeSkillEffectivenessRate,
  readSkillUsageManifest,
  resolveSkillMaturity,
  resolveSkillOrigin,
  type SkillUsageManifest,
} from "./skill-curator.js";

interface TaskLeaseRawRow {
  id: string;
  namespace: string;
  task_key: string;
  title: string;
  metadata_json: string;
  holder_agent_id: string | null;
  holder_agent_name: string | null;
  holder_run_id: string | null;
  status: string;
  fencing_token: number;
  ttl_ms: number;
  claimed_at: string | null;
  heartbeat_at: string | null;
  expires_at: string | null;
  result_summary: string | null;
  created_at: string;
  updated_at: string;
}

interface AuditLogRawRow {
  id: string;
  timestamp: string;
  actor: string;
  category: string;
  action: string;
  detail: string;
}

function normalizeAuditCategory(raw: unknown): AuditLogCategory {
  const parsed = AuditLogCategorySchema.safeParse(raw);
  return parsed.success ? parsed.data : "security";
}

function parseServerSettingsFromDb(raw: string | undefined): ServerSettings {
  if (!raw) return DEFAULT_SERVER_SETTINGS;
  try {
    const parsed = JSON.parse(raw);
    const result = ServerSettingsSchema.safeParse(parsed);
    return result.success ? result.data : DEFAULT_SERVER_SETTINGS;
  } catch {
    return DEFAULT_SERVER_SETTINGS;
  }
}

function mapRawLeaseRow(row: TaskLeaseRawRow): TaskLease {
  const validStatuses = new Set<TaskLeaseStatus>(["claimed", "completed", "failed", "released"]);
  const status: TaskLeaseStatus = validStatuses.has(row.status as TaskLeaseStatus)
    ? (row.status as TaskLeaseStatus)
    : "released";
  return {
    id: row.id,
    namespace: row.namespace,
    taskKey: row.task_key,
    title: row.title ?? "",
    metadata: parseJsonObject<Record<string, unknown>>(row.metadata_json, {}),
    holderAgentId: row.holder_agent_id,
    holderAgentName: row.holder_agent_name ?? null,
    holderRunId: row.holder_run_id,
    status,
    fencingToken: row.fencing_token,
    ttlMs: row.ttl_ms,
    claimedAt: row.claimed_at,
    heartbeatAt: row.heartbeat_at,
    expiresAt: row.expires_at,
    resultSummary: row.result_summary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isSystemMemoryTag(tag: string): boolean {
  const clean = tag.trim().toLowerCase();
  return (
    !clean ||
    clean.startsWith("channel:") ||
    clean.startsWith("thread:") ||
    clean === "shared-global" ||
    clean === "shared-agent" ||
    clean === "channel-private" ||
    clean === "needs-review" ||
    clean === "consolidated"
  );
}

/**
 * Aggregates the unified Wave 5B Command Center overview via SapBot's non-blocking WAL side reader
 * (`db.withLongRead`) so dashboard polling and heavy reads never stall write transactions.
 */
export function buildCommandCenterOverview(params: {
  db: SapBotDatabase;
  estop: EstopStatus;
  systemMetrics: SystemMetrics;
  activeActivities?: Map<string, string>;
  connectedBridgeIds?: Set<string>;
}): CommandCenterOverview {
  const now = nowIso();
  const periodMonth = now.slice(0, 7);
  const monthStartIso = `${periodMonth}-01T00:00:00.000Z`;
  const outboundCutoffIso = new Date(Date.now() - 24 * 3600_000).toISOString();

  return params.db.withLongRead((readDb, { usedSideReader }) => {
    const settingRow = readDb.prepare("SELECT value FROM settings WHERE key = 'server_settings'").get() as
      | { value?: string }
      | undefined;
    const serverSettings = parseServerSettingsFromDb(settingRow?.value);

    const spendRows = readDb
      .prepare(
        `SELECT agent_id, COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd
         FROM usage_events
         WHERE created_at >= ?
         GROUP BY agent_id`,
      )
      .all(monthStartIso) as Array<{ agent_id: string; cost_usd: number }>;

    const byAgentUsd: Record<string, number> = {};
    let serverSpentUsd = 0;
    for (const row of spendRows) {
      const val = Number((row.cost_usd ?? 0).toFixed(6));
      byAgentUsd[row.agent_id] = val;
      serverSpentUsd += val;
    }
    const serverBudget: BudgetUtilization = computeBudgetUtilization({
      periodMonth,
      spentUsd: Number(serverSpentUsd.toFixed(6)),
      limitUsd: serverSettings.monthlyBudgetUsd ?? 0,
      warnPercent: serverSettings.budgetWarnPercent ?? 80,
      hardStopEnabled: Boolean(serverSettings.budgetHardStopEnabled),
    });

    const queueCountRows = readDb
      .prepare(
        `SELECT agent_id, status, COUNT(*) AS cnt
         FROM message_queue
         WHERE status IN ('queued', 'pending', 'running')
         GROUP BY agent_id, status`,
      )
      .all() as Array<{ agent_id: string; status: string; cnt: number }>;
    const pendingByAgent = new Map<string, number>();
    let queuePending = 0;
    let queueRunning = 0;
    for (const row of queueCountRows) {
      if (row.status === "queued" || row.status === "pending") {
        queuePending += Number(row.cnt ?? 0);
        pendingByAgent.set(row.agent_id, (pendingByAgent.get(row.agent_id) ?? 0) + Number(row.cnt ?? 0));
      } else if (row.status === "running") {
        queueRunning += Number(row.cnt ?? 0);
      }
    }

    const memCountRows = readDb
      .prepare("SELECT agent_id, COUNT(*) AS cnt FROM memories GROUP BY agent_id")
      .all() as Array<{ agent_id: string; cnt: number }>;
    const memCountByAgent = new Map<string, number>();
    for (const row of memCountRows) {
      memCountByAgent.set(row.agent_id, Number(row.cnt ?? 0));
    }

    const leaseRows = readDb
      .prepare("SELECT * FROM task_leases ORDER BY updated_at DESC LIMIT 120")
      .all() as unknown as TaskLeaseRawRow[];
    const leases = leaseRows.map(mapRawLeaseRow);
    const activeLeasesByAgent = new Map<string, number>();
    let activeLeases = 0;
    let completedLeases = 0;
    let failedOrReleasedLeases = 0;
    for (const lease of leases) {
      if (lease.status === "claimed") {
        activeLeases += 1;
        if (lease.holderAgentId) {
          activeLeasesByAgent.set(
            lease.holderAgentId,
            (activeLeasesByAgent.get(lease.holderAgentId) ?? 0) + 1,
          );
        }
      } else if (lease.status === "completed") {
        completedLeases += 1;
      } else {
        failedOrReleasedLeases += 1;
      }
    }

    const agentRows = readDb
      .prepare("SELECT * FROM agents ORDER BY created_at ASC")
      .all() as unknown as AgentRow[];
    const agents: CommandCenterAgentCard[] = agentRows.map((row) => {
      const ag = mapAgentRow(row);
      return {
        id: ag.id,
        name: ag.name,
        role: ag.role,
        accent: ag.accent,
        avatarShape: ag.avatarShape ?? "bulat",
        status: ag.status,
        providerId: ag.providerId,
        model: ag.model,
        currentActivity: params.activeActivities?.get(ag.id) ?? null,
        monthlyBudgetUsd: ag.monthlyBudgetUsd ?? 0,
        budget: computeBudgetUtilization({
          periodMonth,
          spentUsd: byAgentUsd[ag.id] ?? 0,
          limitUsd: ag.monthlyBudgetUsd ?? 0,
          warnPercent: ag.budgetWarnPercent ?? 80,
          hardStopEnabled: Boolean(ag.budgetHardStopEnabled),
        }),
        queuedCount: pendingByAgent.get(ag.id) ?? 0,
        activeLeasesCount: activeLeasesByAgent.get(ag.id) ?? 0,
        memoryCount: memCountByAgent.get(ag.id) ?? 0,
        updatedAt: ag.updatedAt,
      };
    });

    const bridgeRows = readDb.prepare("SELECT id, enabled, status FROM messaging_bridges").all() as Array<{
      id: string;
      enabled: number;
      status: string;
    }>;
    let bridgesEnabled = 0;
    let bridgesConnected = 0;
    for (const b of bridgeRows) {
      if (Number(b.enabled) === 1) bridgesEnabled += 1;
      if (b.status === "active" || b.status === "connected" || params.connectedBridgeIds?.has(b.id)) {
        bridgesConnected += 1;
      }
    }

    const routineRow = readDb
      .prepare(
        `SELECT
           COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END), 0) AS enabled_cnt
         FROM routines`,
      )
      .get() as { total?: number; enabled_cnt?: number } | undefined;

    const waitsRow = readDb.prepare("SELECT COUNT(*) AS cnt FROM agent_waits WHERE status = 'open'").get() as
      | { cnt?: number }
      | undefined;

    const wfRunRow = readDb
      .prepare("SELECT COUNT(*) AS cnt FROM workflow_runs WHERE status IN ('running', 'waiting_approval')")
      .get() as { cnt?: number } | undefined;

    const outboundRow = readDb
      .prepare("SELECT COUNT(*) AS cnt FROM outbound_deliveries WHERE created_at >= ?")
      .get(outboundCutoffIso) as { cnt?: number } | undefined;

    const issueCountRows = readDb
      .prepare("SELECT status, COUNT(*) AS cnt FROM project_issues GROUP BY status")
      .all() as Array<{ status: string; cnt: number }>;
    const issueByStatus: IssueStatusCounts = {
      backlog: 0,
      in_progress: 0,
      review: 0,
      blocked: 0,
      done: 0,
    };
    let issueTotal = 0;
    for (const row of issueCountRows) {
      const cnt = Math.max(0, Number(row.cnt ?? 0));
      issueTotal += cnt;
      if (row.status in issueByStatus) {
        issueByStatus[row.status as IssueStatus] += cnt;
      } else {
        issueByStatus.backlog += cnt;
      }
    }
    const issueDone = issueByStatus.done;
    const issueSummary: IssueSummaryStats = {
      total: issueTotal,
      open: Math.max(0, issueTotal - issueDone),
      done: issueDone,
      completionPercent: computeIssueCompletionPercent(issueDone, issueTotal),
      byStatus: issueByStatus,
    };

    const auditRows = readDb
      .prepare(
        `SELECT id, timestamp, actor, category, action, detail
         FROM audit_logs
         ORDER BY timestamp DESC, rowid DESC
         LIMIT 20`,
      )
      .all() as unknown as AuditLogRawRow[];
    const recentAuditLogs: AuditLogEntry[] = auditRows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      actor: r.actor,
      category: normalizeAuditCategory(r.category),
      action: r.action,
      detail: r.detail,
    }));

    return {
      generatedAt: now,
      usedWalSideReader: usedSideReader,
      estop: params.estop,
      budget: serverBudget,
      systemMetrics: params.systemMetrics,
      agents,
      leases,
      leaseSummary: {
        active: activeLeases,
        completed: completedLeases,
        failedOrReleased: failedOrReleasedLeases,
      },
      bridges: {
        total: bridgeRows.length,
        enabled: bridgesEnabled,
        connected: bridgesConnected,
      },
      routines: {
        total: Number(routineRow?.total ?? 0),
        enabled: Number(routineRow?.enabled_cnt ?? 0),
        openWaits: Number(waitsRow?.cnt ?? 0),
      },
      queues: {
        pending: queuePending,
        running: queueRunning,
        runningWorkflowRuns: Number(wfRunRow?.cnt ?? 0),
        recentOutbound: Number(outboundRow?.cnt ?? 0),
      },
      issues: issueSummary,
      recentAuditLogs,
    };
  });
}

/**
 * Builds an interconnected knowledge graph of agents, memories, channels, and skills
 * using the non-blocking WAL side reader (`db.withLongRead`) with optional chronological
 * and agent/scope filters.
 */
export function buildMemoryGraph(params: {
  db: SapBotDatabase;
  workspaceManager?: WorkspaceManager;
  query?: MemoryGraphQuery;
}): MemoryGraphResult {
  const query = params.query ?? {};
  const limit = Math.max(10, Math.min(500, Math.floor(query.limit ?? 220)));
  const includeTagLinks = query.includeTagLinks ?? true;
  const generatedAt = nowIso();

  return params.db.withLongRead((readDb, { usedSideReader }) => {
    const agentRows = readDb
      .prepare("SELECT * FROM agents ORDER BY created_at ASC")
      .all() as unknown as AgentRow[];
    const allAgents = agentRows.map(mapAgentRow);
    const agentById = new Map(allAgents.map((a) => [a.id, a]));

    const channelRows = readDb
      .prepare("SELECT * FROM channels ORDER BY updated_at DESC")
      .all() as unknown as ChannelRow[];
    const allChannels = channelRows.map(mapChannelRow);
    const channelById = new Map(allChannels.map((c) => [c.id, c]));

    const includeSuperseded = query.includeSuperseded ?? true;
    const asOfIso = query.asOf?.trim() || null;
    const maxMemories = Math.max(10, limit - Math.min(40, allAgents.length + allChannels.length));

    const baseClauses: string[] = [];
    const baseParams: Array<string | number> = [];

    if (query.scope) {
      baseClauses.push("scope = ?");
      baseParams.push(query.scope);
    }
    if (asOfIso) {
      baseClauses.push("created_at <= ?");
      baseParams.push(asOfIso);
      baseClauses.push("(valid_until IS NULL OR valid_until > ?)");
      baseParams.push(asOfIso);
      if (!includeSuperseded) {
        baseClauses.push("NOT (superseded_by_id IS NOT NULL AND valid_until IS NULL)");
      }
    } else if (!includeSuperseded) {
      baseClauses.push("superseded_by_id IS NULL");
    }
    if (query.since) {
      baseClauses.push("updated_at >= ?");
      baseParams.push(query.since);
    }
    if (query.until) {
      baseClauses.push("updated_at <= ?");
      baseParams.push(query.until);
    }

    const selectedMemories: MemoryItem[] = [];

    if (!query.agentId) {
      const whereSql = baseClauses.length > 0 ? `WHERE ${baseClauses.join(" AND ")}` : "";
      const memRows = readDb
        .prepare(`SELECT * FROM memories ${whereSql} ORDER BY updated_at DESC, rowid DESC LIMIT ?`)
        .all(...baseParams, maxMemories) as unknown as MemoryRow[];
      for (const row of memRows) {
        selectedMemories.push(mapMemoryRow(row));
      }
    } else {
      // Split into index-backed own-agent lookup (uses idx_memories_agent(agent_id, updated_at DESC))
      // plus bounded cross-agent shared lookup, then merge-sort by (updated_at DESC, rowid DESC).
      const ownClauses = ["agent_id = ?", ...baseClauses];
      const ownRows = readDb
        .prepare(
          `SELECT rowid AS _rowid, * FROM memories WHERE ${ownClauses.join(" AND ")} ORDER BY updated_at DESC, rowid DESC LIMIT ?`,
        )
        .all(query.agentId, ...baseParams, maxMemories) as unknown as Array<MemoryRow & { _rowid: number }>;

      const candidates: Array<{ mem: MemoryItem; rowid: number }> = ownRows.map((row) => ({
        mem: mapMemoryRow(row),
        rowid: row._rowid,
      }));

      const hasOtherAgentRows = Boolean(
        readDb.prepare("SELECT 1 FROM memories WHERE agent_id != ? LIMIT 1").get(query.agentId),
      );
      if (hasOtherAgentRows) {
        const sharedClauses = [
          "agent_id != ?",
          "(scope = 'shared-global' OR shared_agents_json != '[]')",
          ...baseClauses,
        ];
        const batchSize = Math.max(maxMemories * 2, 100);
        const batchStmt = readDb.prepare(
          `SELECT rowid AS _rowid, * FROM memories WHERE ${sharedClauses.join(" AND ")} ORDER BY updated_at DESC, rowid DESC LIMIT ? OFFSET ?`,
        );
        let sharedMatched = 0;
        let offset = 0;
        while (sharedMatched < maxMemories) {
          const batchRows = batchStmt.all(
            query.agentId,
            ...baseParams,
            batchSize,
            offset,
          ) as unknown as Array<MemoryRow & { _rowid: number }>;
          if (batchRows.length === 0) break;
          for (const row of batchRows) {
            const mem = mapMemoryRow(row);
            const accessible =
              mem.scope === "shared-global" || (mem.sharedWithAgents ?? []).includes(query.agentId);
            if (!accessible) continue;
            candidates.push({ mem, rowid: row._rowid });
            sharedMatched += 1;
            if (sharedMatched >= maxMemories) break;
          }
          if (batchRows.length < batchSize) break;
          offset += batchRows.length;
        }
      }

      candidates.sort((a, b) => {
        if (b.mem.updatedAt !== a.mem.updatedAt) {
          return b.mem.updatedAt < a.mem.updatedAt ? -1 : 1;
        }
        return b.rowid - a.rowid;
      });
      for (const entry of candidates.slice(0, maxMemories)) {
        selectedMemories.push(entry.mem);
      }
    }

    const nodeMap = new Map<string, MemoryGraphNode>();
    const edgeMap = new Map<string, MemoryGraphEdge>();

    const addEdge = (edge: MemoryGraphEdge) => {
      if (!edgeMap.has(edge.id)) {
        edgeMap.set(edge.id, edge);
      }
    };

    const targetAgents = query.agentId
      ? allAgents.filter(
          (a) =>
            a.id === query.agentId ||
            selectedMemories.some((m) => m.agentId === a.id || (m.sharedWithAgents ?? []).includes(a.id)),
        )
      : allAgents;

    for (const agent of targetAgents) {
      nodeMap.set(`agent:${agent.id}`, {
        id: `agent:${agent.id}`,
        kind: "agent",
        label: agent.name,
        subtitle: agent.role || agent.model,
        timestamp: agent.updatedAt,
        agentId: agent.id,
        scope: null,
        tags: [agent.providerId, agent.status],
        weight: 2.2,
      });

      if (params.workspaceManager) {
        try {
          const skills = params.workspaceManager.listSkills(agent.workspacePath);
          const manifestCache = new Map<string, SkillUsageManifest>();
          for (const skill of skills.slice(0, 12)) {
            const slug = path.basename(path.dirname(skill.path)) || skill.name;
            const perm = params.db.isCapabilityAllowedForAgent("skill", slug, agent.id);
            if (!perm.allowed) continue;
            const skillsDir = path.dirname(path.dirname(skill.path));
            let manifest = manifestCache.get(skillsDir);
            if (!manifest) {
              manifest = readSkillUsageManifest(skillsDir);
              manifestCache.set(skillsDir, manifest);
            }
            const usage = manifest.skills[slug];
            const origin = resolveSkillOrigin(slug, usage);
            const maturity = resolveSkillMaturity(slug, usage);
            const rate = computeSkillEffectivenessRate(usage);
            const skillSubtitle = `${skill.scope} · ${origin === "auto-learned" ? "auto-learned" : "manual"} · ${maturity}${rate !== null ? ` · ${rate}%` : ""}`;
            const skillTags = [skill.scope, origin, maturity];
            const skillNodeId = `skill:${slug}`;
            const existingSkill = nodeMap.get(skillNodeId);
            if (existingSkill) {
              existingSkill.weight = Number((existingSkill.weight + 0.3).toFixed(2));
            } else {
              nodeMap.set(skillNodeId, {
                id: skillNodeId,
                kind: "skill",
                label: skill.name,
                subtitle: skillSubtitle,
                timestamp: usage?.lastUsedAt ?? null,
                agentId: null,
                scope: null,
                tags: skillTags,
                weight: maturity === "quarantined" ? 0.9 : origin === "auto-learned" ? 1.6 : 1.4,
              });
            }
            addEdge({
              id: `edge:uses_skill:${agent.id}:${slug}`,
              source: `agent:${agent.id}`,
              target: skillNodeId,
              kind: "uses_skill",
              label: origin === "auto-learned" ? "learned-skill" : "skill",
              timestamp: usage?.lastUsedAt ?? null,
            });
          }
        } catch {
          // Ignore unavailable workspace directory during graph inspection
        }
      }
    }

    const ensureChannelNode = (channelId: string) => {
      const nodeId = `channel:${channelId}`;
      if (nodeMap.has(nodeId)) return nodeId;
      const ch = channelById.get(channelId);
      nodeMap.set(nodeId, {
        id: nodeId,
        kind: "channel",
        label: ch ? `#${ch.name}` : `#${channelId.slice(0, 8)}`,
        subtitle: ch?.topic || "Channel",
        timestamp: ch?.updatedAt ?? null,
        agentId: ch?.ownerAgentId ?? null,
        scope: "channel",
        tags: ch ? [ch.status] : [],
        weight: 1.7,
      });
      return nodeId;
    };

    if (!query.agentId && !query.scope) {
      for (const ch of allChannels.slice(0, 20)) {
        ensureChannelNode(ch.id);
      }
    }

    const tagBuckets = new Map<string, MemoryGraphNode[]>();
    let earliestTimestamp: string | null = null;
    let latestTimestamp: string | null = null;

    for (const mem of selectedMemories) {
      if (!earliestTimestamp || mem.updatedAt < earliestTimestamp) {
        earliestTimestamp = mem.updatedAt;
      }
      if (!latestTimestamp || mem.updatedAt > latestTimestamp) {
        latestTimestamp = mem.updatedAt;
      }

      const memNodeId = `memory:${mem.id}`;
      const snippet = mem.content.replace(/\s+/g, " ").trim();
      const label = snippet.length > 48 ? `${snippet.slice(0, 47)}…` : snippet || "Memory";
      const cleanTags = mem.tags.filter((t) => !isSystemMemoryTag(t)).slice(0, 8);
      const memNode: MemoryGraphNode = {
        id: memNodeId,
        kind: "memory",
        label,
        subtitle: mem.content.slice(0, 220),
        timestamp: mem.updatedAt,
        validFrom: mem.createdAt,
        validUntil: mem.validUntil ?? null,
        supersedesId: mem.supersedesId ?? null,
        supersededById: mem.supersededById ?? null,
        agentId: mem.agentId,
        scope: mem.scope ?? null,
        tags: cleanTags,
        weight: mem.supersededById ? 0.75 : mem.scope === "shared-global" ? 1.5 : 1.0,
      };
      nodeMap.set(memNodeId, memNode);

      const ownerAgentNodeId = `agent:${mem.agentId}`;
      if (!nodeMap.has(ownerAgentNodeId)) {
        const owner = agentById.get(mem.agentId);
        if (owner) {
          nodeMap.set(ownerAgentNodeId, {
            id: ownerAgentNodeId,
            kind: "agent",
            label: owner.name,
            subtitle: owner.role || owner.model,
            timestamp: owner.updatedAt,
            agentId: owner.id,
            scope: null,
            tags: [owner.providerId, owner.status],
            weight: 2.0,
          });
        }
      }
      if (nodeMap.has(ownerAgentNodeId)) {
        addEdge({
          id: `edge:owns:${mem.agentId}:${mem.id}`,
          source: ownerAgentNodeId,
          target: memNodeId,
          kind: "owns",
          label: mem.scope ?? "private",
          timestamp: mem.updatedAt,
        });
      }

      if (mem.channelId) {
        const chNodeId = ensureChannelNode(mem.channelId);
        addEdge({
          id: `edge:origin_channel:${mem.id}:${mem.channelId}`,
          source: memNodeId,
          target: chNodeId,
          kind: "origin_channel",
          label: "origin",
          timestamp: mem.updatedAt,
        });
      }

      for (const sharedAgentId of mem.sharedWithAgents ?? []) {
        const targetAgent = agentById.get(sharedAgentId);
        if (!targetAgent) continue;
        const targetNodeId = `agent:${sharedAgentId}`;
        if (!nodeMap.has(targetNodeId)) {
          nodeMap.set(targetNodeId, {
            id: targetNodeId,
            kind: "agent",
            label: targetAgent.name,
            subtitle: targetAgent.role || targetAgent.model,
            timestamp: targetAgent.updatedAt,
            agentId: targetAgent.id,
            scope: null,
            tags: [targetAgent.providerId, targetAgent.status],
            weight: 2.0,
          });
        }
        addEdge({
          id: `edge:shared_agent:${mem.id}:${sharedAgentId}`,
          source: memNodeId,
          target: targetNodeId,
          kind: "shared_agent",
          label: "shared",
          timestamp: mem.updatedAt,
        });
      }

      for (const sharedChannelId of mem.sharedWithChannels ?? []) {
        const chNodeId = ensureChannelNode(sharedChannelId);
        addEdge({
          id: `edge:shared_channel:${mem.id}:${sharedChannelId}`,
          source: memNodeId,
          target: chNodeId,
          kind: "shared_channel",
          label: "shared",
          timestamp: mem.updatedAt,
        });
      }

      // Link skill:<slug> memory tags to skill nodes if referenced
      for (const rawTag of mem.tags) {
        const lower = rawTag.trim().toLowerCase();
        if (lower.startsWith("skill:") && lower.length > 6) {
          const slug = rawTag.trim().slice(6).trim();
          const skillNodeId = `skill:${slug}`;
          if (!nodeMap.has(skillNodeId)) {
            nodeMap.set(skillNodeId, {
              id: skillNodeId,
              kind: "skill",
              label: slug,
              subtitle: "tag-linked",
              timestamp: mem.updatedAt,
              agentId: null,
              scope: null,
              tags: [],
              weight: 1.2,
            });
          }
          addEdge({
            id: `edge:uses_skill:mem:${mem.id}:${slug}`,
            source: memNodeId,
            target: skillNodeId,
            kind: "uses_skill",
            label: "skill",
            timestamp: mem.updatedAt,
          });
        }
      }

      if (includeTagLinks) {
        for (const tag of cleanTags) {
          const key = tag.toLowerCase();
          const bucket = tagBuckets.get(key) ?? [];
          bucket.push(memNode);
          tagBuckets.set(key, bucket);
        }
      }
    }

    // Emit temporal "supersedes" edges between newer facts and replaced historical facts
    for (const mem of selectedMemories) {
      const memNodeId = `memory:${mem.id}`;
      if (mem.supersedesId) {
        const prevNodeId = `memory:${mem.supersedesId}`;
        if (nodeMap.has(prevNodeId)) {
          addEdge({
            id: `edge:supersedes:${mem.id}:${mem.supersedesId}`,
            source: memNodeId,
            target: prevNodeId,
            kind: "supersedes",
            label: "supersedes",
            timestamp: mem.createdAt,
          });
        }
      }
      if (mem.supersededById) {
        const nextNodeId = `memory:${mem.supersededById}`;
        if (nodeMap.has(nextNodeId)) {
          addEdge({
            id: `edge:supersedes:${mem.supersededById}:${mem.id}`,
            source: nextNodeId,
            target: memNodeId,
            kind: "supersedes",
            label: "supersedes",
            timestamp: mem.validUntil ?? mem.updatedAt,
          });
        }
      }
    }

    if (includeTagLinks) {
      for (const [tag, group] of tagBuckets.entries()) {
        if (group.length < 2 || group.length > 12) continue;
        for (let i = 0; i < group.length - 1; i += 1) {
          const a = group[i];
          const b = group[i + 1];
          if (!a || !b) continue;
          addEdge({
            id: `edge:tag_link:${tag}:${a.id}:${b.id}`,
            source: a.id,
            target: b.id,
            kind: "tag_link",
            label: `#${tag}`,
            timestamp: b.timestamp ?? a.timestamp,
          });
        }
      }
    }

    const nodes = Array.from(nodeMap.values());
    const edges = Array.from(edgeMap.values());

    let agentNodes = 0;
    let memoryNodes = 0;
    let supersededNodes = 0;
    let channelNodes = 0;
    let skillNodes = 0;
    for (const node of nodes) {
      if (node.kind === "agent") agentNodes += 1;
      else if (node.kind === "memory") {
        memoryNodes += 1;
        if (node.supersededById) supersededNodes += 1;
      } else if (node.kind === "channel") channelNodes += 1;
      else if (node.kind === "skill") skillNodes += 1;
    }

    return {
      generatedAt,
      usedWalSideReader: usedSideReader,
      nodes,
      edges,
      stats: {
        agentNodes,
        memoryNodes,
        supersededNodes,
        channelNodes,
        skillNodes,
        totalEdges: edges.length,
        earliestTimestamp,
        latestTimestamp,
      },
    };
  });
}
