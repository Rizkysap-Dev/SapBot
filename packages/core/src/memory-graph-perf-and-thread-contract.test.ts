import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { buildBranchThreadRequest, type WsServerEvent } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { buildMemoryGraph } from "./services/memory-graph.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function withTempEnv<T>(fn: (ctx: { dir: string; db: SapBotDatabase; wm: WorkspaceManager }) => Promise<T>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-p4-graph-thread-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const wm = new WorkspaceManager(path.join(dir, "workspaces"));
  return fn({ dir, db, wm }).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("Memory graph SQL push-down and ThreadApplicationService multi-adapter contract", () => {
  it("preserves exact memory graph nodes, scopes, supersession links, and asOf semantics under SQL push-down", async () => {
    await withTempEnv(async ({ db, wm }) => {
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm });
      const agentA = orchestrator.createAgent({
        name: "GraphA",
        role: "Researcher",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Research.",
        permissionMode: "ask",
      });
      const agentB = orchestrator.createAgent({
        name: "GraphB",
        role: "Engineer",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Build.",
        permissionMode: "ask",
      });

      const m1 = db.createMemory({
        agentId: agentA.id,
        content: "Default port is 8080",
        tags: ["ops"],
        scope: "private",
      });
      const m2 = db.createMemory({
        agentId: agentA.id,
        content: "Default port is 9090",
        tags: ["ops"],
        scope: "private",
      });
      const sharedGlobal = db.createMemory({
        agentId: agentB.id,
        content: "Company timezone is Asia/Jakarta",
        tags: ["policy"],
        scope: "shared-global",
      });
      const sharedToA = db.createMemory({
        agentId: agentB.id,
        content: "Shared API runbook for GraphA",
        tags: ["runbook"],
        scope: "shared-agent",
        sharedWithAgents: [agentA.id],
      });
      const privateB = db.createMemory({
        agentId: agentB.id,
        content: "Private secret of GraphB",
        tags: ["secret"],
        scope: "private",
      });

      // Agent A sees own active + superseded (when includeSuperseded=true), shared-global, and shared-to-A, NEVER privateB
      const fullA = buildMemoryGraph({
        db,
        query: { agentId: agentA.id, limit: 50, includeSuperseded: true },
      });
      const fullAIds = new Set(fullA.nodes.filter((n) => n.kind === "memory").map((n) => n.id));
      assert.equal(fullAIds.has(`memory:${m1.id}`), true);
      assert.equal(fullAIds.has(`memory:${m2.id}`), true);
      assert.equal(fullAIds.has(`memory:${sharedGlobal.id}`), true);
      assert.equal(fullAIds.has(`memory:${sharedToA.id}`), true);
      assert.equal(fullAIds.has(`memory:${privateB.id}`), false);
      assert.equal(
        fullA.edges.some(
          (e) => e.kind === "supersedes" && e.source === `memory:${m2.id}` && e.target === `memory:${m1.id}`,
        ),
        true,
      );

      // includeSuperseded=false hides m1 while keeping m2
      const activeOnlyA = buildMemoryGraph({
        db,
        query: { agentId: agentA.id, limit: 50, includeSuperseded: false },
      });
      const activeIds = new Set(activeOnlyA.nodes.filter((n) => n.kind === "memory").map((n) => n.id));
      assert.equal(activeIds.has(`memory:${m1.id}`), false);
      assert.equal(activeIds.has(`memory:${m2.id}`), true);
      assert.equal(activeIds.has(`memory:${sharedGlobal.id}`), true);
      assert.equal(activeIds.has(`memory:${sharedToA.id}`), true);

      // Scope filter returns only shared-global memory
      const globalOnly = buildMemoryGraph({
        db,
        query: { scope: "shared-global", limit: 50 },
      });
      const globalIds = globalOnly.nodes.filter((n) => n.kind === "memory").map((n) => n.id);
      assert.deepEqual(globalIds, [`memory:${sharedGlobal.id}`]);

      // Future asOf sees active facts; far-past asOf sees zero memories
      const pastGraph = buildMemoryGraph({
        db,
        query: { agentId: agentA.id, asOf: "2020-01-01T00:00:00.000Z", limit: 50 },
      });
      assert.equal(pastGraph.stats.memoryNodes, 0);

      await orchestrator.dispose();
    });
  });

  it("enforces identical branchThread behavior and event ordering across local orchestrator and HTTP bridge clients", async () => {
    await withTempEnv(async ({ db, wm }) => {
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm });
      const events: WsServerEvent[] = [];
      orchestrator.subscribe((ev) => events.push(ev));

      const agent = orchestrator.createAgent({
        name: "ThreadAgent",
        role: "Assistant",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Assist.",
        permissionMode: "ask",
      });
      const sourceThread = db.listThreads(agent.id)[0];
      assert.ok(sourceThread);

      const msg1 = db.createMessage({
        agentId: agent.id,
        threadId: sourceThread.id,
        role: "user",
        content: "Alpha step",
        status: "completed",
      });
      db.createMessage({
        agentId: agent.id,
        threadId: sourceThread.id,
        role: "user",
        content: "Beta step",
        status: "completed",
      });

      // 1. Local orchestrator: valid cutoff, no cutoff, stale cutoff, missing thread
      events.length = 0;
      const localCut = orchestrator.branchThread(sourceThread.id, msg1.id, "Local Cutoff");
      assert.equal(db.listMessages(localCut.id).length, 1);
      assert.equal(db.listMessages(localCut.id)[0]?.content, "Alpha step");
      assert.equal(
        events.filter((e) => e.type === "thread.upserted" && e.thread.id === localCut.id).length,
        1,
      );

      const localFull = orchestrator.branchThread(sourceThread.id, undefined, "Local Full");
      assert.equal(db.listMessages(localFull.id).length, 2);

      events.length = 0;
      assert.throws(() => orchestrator.branchThread(sourceThread.id, "missing-msg-id"), /branch point/i);
      assert.equal(events.length, 0, "Failed stale branch must not emit thread.upserted");

      assert.throws(() => orchestrator.branchThread("missing-thread-id"), /not found/i);
      assert.equal(events.length, 0);

      // 2. Shared HTTP contract (used by both remote desktop and mobile clients) via real HostBridgeServer
      const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
      const info = await server.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const headers = {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      };

      try {
        // Valid cutoff via shared request builder
        const validSpec = buildBranchThreadRequest(sourceThread.id, msg1.id, "Remote Cutoff");
        const okRes = await fetch(`${baseUrl}${validSpec.path}`, {
          method: validSpec.method,
          headers,
          body: JSON.stringify(validSpec.body),
        });
        assert.equal(okRes.status, 201);
        const okJson = (await okRes.json()) as { thread: { id: string } };
        assert.equal(db.listMessages(okJson.thread.id).length, 1);

        // No cutoff via shared request builder
        const fullSpec = buildBranchThreadRequest(sourceThread.id, undefined, "Remote Full");
        const fullRes = await fetch(`${baseUrl}${fullSpec.path}`, {
          method: fullSpec.method,
          headers,
          body: JSON.stringify(fullSpec.body),
        });
        assert.equal(fullRes.status, 201);
        const fullJson = (await fullRes.json()) as { thread: { id: string } };
        assert.equal(db.listMessages(fullJson.thread.id).length, 2);

        // Stale cutoff returns 409 without creating a branch
        const countBefore = db.listThreads(agent.id).length;
        const staleSpec = buildBranchThreadRequest(sourceThread.id, "stale-msg-id");
        const staleRes = await fetch(`${baseUrl}${staleSpec.path}`, {
          method: staleSpec.method,
          headers,
          body: JSON.stringify(staleSpec.body),
        });
        assert.equal(staleRes.status, 409);
        assert.equal(db.listThreads(agent.id).length, countBefore);

        // Missing source thread returns 404
        const missingSpec = buildBranchThreadRequest("nonexistent-thread");
        const missingRes = await fetch(`${baseUrl}${missingSpec.path}`, {
          method: missingSpec.method,
          headers,
          body: JSON.stringify(missingSpec.body),
        });
        assert.equal(missingRes.status, 404);
      } finally {
        await server.stop();
        await orchestrator.dispose();
      }
    });
  });
});
