import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { CreateAgentInputSchema } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Wave 24A — Temporal Memory Graph (validFrom/validUntil, supersedes edges & asOf time-travel)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("24A-1: emits supersedes edges, tracks supersededNodes, and filters point-in-time asOf snapshots", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave24a-"));
    const dbPath = path.join(dir, "sapbot.db");
    const db = new SapBotDatabase(dbPath);
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      routinePollMs: 0,
    });
    const server = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
    });
    const info = await server.start();
    cleanups.push(async () => {
      await server.stop();
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const agent = orchestrator.createAgent(
      CreateAgentInputSchema.parse({
        name: "Knowledge Architect",
        role: "Memory",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4o-mini",
      }),
    );

    // Seed an older fact that was later superseded by a newer fact
    const oldMem = db.createMemory({
      agentId: agent.id,
      content: "Primary deployment region is us-west-1",
      tags: ["infra", "region"],
      validUntil: "2026-06-01T00:00:00.000Z",
    });
    const newMem = db.createMemory({
      agentId: agent.id,
      content: "Primary deployment region migrated to ap-southeast-1",
      tags: ["infra", "region"],
      supersedesId: oldMem.id,
    });

    // Stamp deterministic timestamps directly on SQLite rows for exact time-travel assertions
    const { DatabaseSync } = await import("node:sqlite");
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare(
        "UPDATE memories SET created_at = ?, updated_at = ?, valid_until = ?, superseded_by_id = ? WHERE id = ?",
      )
      .run(
        "2026-01-10T00:00:00.000Z",
        "2026-01-10T00:00:00.000Z",
        "2026-06-01T00:00:00.000Z",
        newMem.id,
        oldMem.id,
      );
    raw
      .prepare("UPDATE memories SET created_at = ?, updated_at = ?, supersedes_id = ? WHERE id = ?")
      .run("2026-06-01T00:00:00.000Z", "2026-06-01T00:00:00.000Z", oldMem.id, newMem.id);
    raw.close();

    // 1. Default graph includes superseded history and emits a "supersedes" edge
    const fullGraph = orchestrator.getMemoryGraph({ agentId: agent.id });
    assert.equal(fullGraph.stats.memoryNodes, 2);
    assert.equal(fullGraph.stats.supersededNodes, 1);
    const supersedesEdge = fullGraph.edges.find(
      (e) =>
        e.kind === "supersedes" && e.source === `memory:${newMem.id}` && e.target === `memory:${oldMem.id}`,
    );
    assert.ok(supersedesEdge, "Expected temporal supersedes edge from newer memory to older memory");

    // 2. includeSuperseded: false hides superseded historical memories
    const currentOnly = orchestrator.getMemoryGraph({
      agentId: agent.id,
      includeSuperseded: false,
    });
    assert.equal(currentOnly.stats.memoryNodes, 1);
    assert.ok(currentOnly.nodes.some((n) => n.id === `memory:${newMem.id}`));
    assert.ok(!currentOnly.nodes.some((n) => n.id === `memory:${oldMem.id}`));

    // 3. Time-travel asOf=2026-03-15 sees ONLY oldMem (before migration on 2026-06-01)
    const marchSnapshot = orchestrator.getMemoryGraph({
      agentId: agent.id,
      asOf: "2026-03-15T00:00:00.000Z",
    });
    assert.equal(marchSnapshot.stats.memoryNodes, 1);
    assert.ok(marchSnapshot.nodes.some((n) => n.id === `memory:${oldMem.id}`));
    assert.ok(!marchSnapshot.nodes.some((n) => n.id === `memory:${newMem.id}`));

    // 4. HTTP GET /api/memories/graph forwards asOf & includeSuperseded accurately
    const res = await fetch(
      `http://127.0.0.1:${info.port}/api/memories/graph?agentId=${encodeURIComponent(agent.id)}&asOf=2026-07-01T00:00:00.000Z`,
      { headers: { Authorization: `Bearer ${info.token}` } },
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { graph: { nodes: Array<{ id: string }> } };
    assert.ok(body.graph.nodes.some((n) => n.id === `memory:${newMem.id}`));
    assert.ok(!body.graph.nodes.some((n) => n.id === `memory:${oldMem.id}`));
  });
});
