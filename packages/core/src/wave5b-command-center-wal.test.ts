import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  HostBridgeServer,
  ProviderRegistry,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 5B — Command Center, Memory Graph & WAL Side Reader", () => {
  it("runs analytical queries on a pooled readOnly WAL connection without blocking or permitting writes, and supports :memory: fallback", () => {
    const root = makeTempDir("sapbot-w5b-wal-");
    const dbPath = path.join(root, "sapbot.db");
    const db = new SapBotDatabase(dbPath);
    const { agent } = db.createAgent({
      name: "Analyst",
      role: "Analyst",
      accent: "emerald",
      model: "claude-sonnet-4-6",
      systemPrompt: "You analyze data.",
      workspacePath: path.join(root, "ws-analyst"),
      permissionMode: "ask",
    });

    db.createMemory({
      agentId: agent.id,
      content: "WAL baseline memory item",
      tags: ["wal-test"],
    });

    const sideResult = db.withLongRead((readDb, meta) => {
      assert.equal(meta.usedSideReader, true);
      const row = readDb.prepare("SELECT COUNT(*) AS cnt FROM memories").get() as { cnt: number };
      assert.throws(() => {
        readDb
          .prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
          .run("should_fail", "1", new Date().toISOString());
      });
      return row.cnt;
    });
    assert.equal(sideResult, 1);

    // Concurrent read sees committed snapshot while primary writer keeps writing
    db.createMemory({
      agentId: agent.id,
      content: "Second committed memory",
      tags: ["wal-test"],
    });
    const afterSecond = db.withLongRead((readDb, meta) => {
      assert.equal(meta.usedSideReader, true);
      const row = readDb.prepare("SELECT COUNT(*) AS cnt FROM memories").get() as { cnt: number };
      return row.cnt;
    });
    assert.equal(afterSecond, 2);

    db.reload();
    const afterReload = db.withLongRead((readDb, meta) => {
      assert.equal(meta.usedSideReader, true);
      const row = readDb.prepare("SELECT COUNT(*) AS cnt FROM memories").get() as { cnt: number };
      return row.cnt;
    });
    assert.equal(afterReload, 2);
    db.close();

    // :memory: DB fallback uses primary handle safely
    const memDb = new SapBotDatabase(":memory:");
    const memResult = memDb.withLongRead((readDb, meta) => {
      assert.equal(meta.usedSideReader, false);
      const row = readDb.prepare("SELECT COUNT(*) AS cnt FROM agents").get() as { cnt: number };
      return row.cnt;
    });
    assert.equal(memResult, 0);
    memDb.close();
  });

  it("aggregates Command Center overview, builds filtered Memory Graph, and enforces HTTP auth guards", async () => {
    const root = makeTempDir("sapbot-w5b-api-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const registry = new ProviderRegistry({});
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry,
      version: "0.5.0-test",
    });

    const alpha = orchestrator.createAgent({
      name: "Alpha Lead",
      role: "Architecture",
      accent: "sky",
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      systemPrompt: "Lead agent.",
      monthlyBudgetUsd: 50,
      permissionMode: "ask",
    });
    const beta = orchestrator.createAgent({
      name: "Beta Builder",
      role: "Implementation",
      accent: "amber",
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      systemPrompt: "Builder agent.",
      monthlyBudgetUsd: 25,
      permissionMode: "ask",
    });

    // Provision a skill directory inside Alpha's workspace so skill node + uses_skill edge are built
    const skillDir = path.join(alpha.workspacePath, "skills", "shadow-audit");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: Shadow Audit\ndescription: Audit repo safely\n---\nInstructions here.\n",
      "utf8",
    );

    const teamChannel = orchestrator.createChannel({
      name: "engineering",
      topic: "Wave 5 architecture",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id, beta.id],
    });

    const m1 = orchestrator.createMemory({
      agentId: alpha.id,
      content: "PostgreSQL connection pooling uses WAL snapshot readers.",
      tags: ["architecture", "sqlite", "skill:shadow-audit"],
      scope: "private",
    });
    const m2 = orchestrator.createMemory({
      agentId: beta.id,
      content: "Frontend graph renders agent and skill nodes smoothly.",
      tags: ["architecture", "ui"],
      scope: "channel",
      channelId: teamChannel.id,
    });
    orchestrator.shareMemory(
      {
        memoryId: m1.id,
        sharedWithAgents: [beta.id],
        sharedWithChannels: [teamChannel.id],
        markReviewed: true,
      },
      "Owner",
    );

    // Record usage, active lease, and audit entry for overview
    db.recordUsageEvent({
      agentId: alpha.id,
      agentName: alpha.name,
      threadId: alpha.activeThreadId ?? "thread-1",
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      inputTokens: 120_000,
      outputTokens: 40_000,
      durationMs: 250,
    });
    db.claimTaskLease({
      namespace: "wave5b",
      taskKey: "graph-render",
      title: "Render Command Center Graph",
      holderAgentId: beta.id,
      holderAgentName: beta.name,
      ttlMs: 60_000,
    });
    db.appendAuditLog({
      actor: "Owner",
      category: "security",
      action: "wave5b.verify",
      detail: "Verified overview telemetry",
    });

    // Bind HostBridgeServer on ephemeral loopback port
    const bridgeServer = new HostBridgeServer({
      orchestrator,
      host: "127.0.0.1",
      port: 0,
      mode: "vps",
    });
    const started = await bridgeServer.start();
    const baseUrl = `http://127.0.0.1:${started.port}`;

    try {
      // Unauthenticated access rejected
      const unauthRes = await fetch(`${baseUrl}/api/command-center/overview`);
      assert.equal(unauthRes.status, 401);

      const authHeaders = {
        Authorization: `Bearer ${started.token}`,
      };

      const overviewRes = await fetch(`${baseUrl}/api/command-center/overview`, {
        headers: authHeaders,
      });
      assert.equal(overviewRes.status, 200);
      const { overview } = (await overviewRes.json()) as {
        overview: ReturnType<typeof orchestrator.getCommandCenterOverview>;
      };

      assert.equal(overview.usedWalSideReader, true);
      assert.equal(overview.agents.length, 2);
      const alphaCard = overview.agents.find((a) => a.id === alpha.id);
      assert.ok(alphaCard);
      assert.equal(alphaCard.memoryCount, 1);
      assert.ok(alphaCard.budget.spentUsd > 0);
      assert.equal(overview.leaseSummary.active, 1);
      assert.equal(overview.leases[0]?.taskKey, "graph-render");
      assert.ok(overview.recentAuditLogs.some((l) => l.action === "wave5b.verify"));

      // Full memory graph via HTTP
      const graphRes = await fetch(`${baseUrl}/api/memories/graph`, { headers: authHeaders });
      assert.equal(graphRes.status, 200);
      const { graph } = (await graphRes.json()) as {
        graph: ReturnType<typeof orchestrator.getMemoryGraph>;
      };

      assert.equal(graph.usedWalSideReader, true);
      assert.equal(graph.stats.agentNodes, 2);
      assert.equal(graph.stats.memoryNodes, 2);
      assert.ok(graph.stats.channelNodes >= 1);
      assert.ok(graph.stats.skillNodes >= 1);
      assert.ok(graph.edges.some((e) => e.kind === "owns"));
      assert.ok(graph.edges.some((e) => e.kind === "shared_agent" && e.target === `agent:${beta.id}`));
      assert.ok(graph.edges.some((e) => e.kind === "shared_channel"));
      assert.ok(graph.edges.some((e) => e.kind === "origin_channel"));
      assert.ok(graph.edges.some((e) => e.kind === "uses_skill"));
      assert.ok(graph.edges.some((e) => e.kind === "tag_link" && e.label === "#architecture"));

      // Chronological & scope filtering
      const channelOnlyRes = await fetch(
        `${baseUrl}/api/memories/graph?scope=channel&includeTagLinks=false`,
        { headers: authHeaders },
      );
      assert.equal(channelOnlyRes.status, 200);
      const { graph: channelGraph } = (await channelOnlyRes.json()) as {
        graph: ReturnType<typeof orchestrator.getMemoryGraph>;
      };
      assert.equal(channelGraph.stats.memoryNodes, 1);
      assert.equal(channelGraph.nodes.find((n) => n.kind === "memory")?.id, `memory:${m2.id}`);
      assert.equal(
        channelGraph.edges.some((e) => e.kind === "tag_link"),
        false,
      );

      // Future `since` window returns 0 memory nodes cleanly
      const futureRes = await fetch(`${baseUrl}/api/memories/graph?since=2099-01-01T00:00:00.000Z`, {
        headers: authHeaders,
      });
      assert.equal(futureRes.status, 200);
      const { graph: futureGraph } = (await futureRes.json()) as {
        graph: ReturnType<typeof orchestrator.getMemoryGraph>;
      };
      assert.equal(futureGraph.stats.memoryNodes, 0);
    } finally {
      await bridgeServer.stop();
      await orchestrator.dispose();
    }
  });
});
