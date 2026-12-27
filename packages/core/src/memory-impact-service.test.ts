import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import {
  applyMemoryCorrectionWithScope,
  previewMemoryCorrectionImpact,
} from "./services/memory-impact-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Memory Correction Impact Preview", () => {
  it("previews scope, reader agents, and affected routines without auto-rescheduling and preserves isolation across 30 bilingual sequences", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-mem-impact-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const wm = new WorkspaceManager(path.join(dir, "workspaces"));

    try {
      const { agent: primary } = db.createAgent({
        name: "Primary",
        role: "Coordinator",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Coordinate.",
        permissionMode: "ask",
        workspacePath: wm.sharedRoot,
      });
      const { agent: reader } = db.createAgent({
        name: "Reader",
        role: "Ops",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Ops.",
        permissionMode: "ask",
        workspacePath: wm.sharedRoot,
      });

      const clientOneThread = db.createThread(primary.id, "Client Nusantara A");
      const clientTwoThread = db.createThread(primary.id, "Client Nusantara B");

      // Routine referencing "jadwal rilis" owned by Primary
      const routine = db.createRoutine({
        agentId: primary.id,
        name: "Weekly Release Check",
        prompt: "Review jadwal rilis sebelum kirim ke klien.",
        intervalMinutes: 1440,
        cronExpression: "0 9 * * 5",
        enabled: true,
        catchUpMissed: false,
      });

      // Zero-impact fact hides preview panel
      const noImpact = previewMemoryCorrectionImpact(db, {
        agentId: primary.id,
        newContent: "Tema warna adalah gelap",
        scope: "private",
        threadId: clientOneThread.id,
      });
      assert.equal(noImpact.hasImpact, false);

      // Two clients with identical subject names in separate threads stay strictly isolated
      db.createMemory({
        agentId: primary.id,
        content: "Jadwal rilis adalah Jumat",
        tags: ["client"],
        scope: "private",
        threadId: clientOneThread.id,
        sharedWithAgents: [reader.id],
      });
      db.createMemory({
        agentId: primary.id,
        content: "Jadwal rilis adalah Jumat",
        tags: ["client"],
        scope: "private",
        threadId: clientTwoThread.id,
      });

      const preview = previewMemoryCorrectionImpact(db, {
        agentId: primary.id,
        newContent: "Jadwal rilis adalah Kamis",
        scope: "private",
        threadId: clientOneThread.id,
      });
      assert.equal(preview.hasImpact, true);
      assert.equal(preview.affectedMemories.length, 1);
      assert.ok(preview.readerAgentIds.includes(primary.id));
      assert.ok(preview.readerAgentIds.includes(reader.id));
      assert.equal(preview.potentiallyAffectedRoutines.length, 1);
      assert.equal(preview.potentiallyAffectedRoutines[0]?.routineId, routine.id);
      assert.equal(preview.potentiallyAffectedRoutines[0]?.autoRescheduled, false);

      // Apply only to clientOneThread; clientTwoThread MUST remain Jumat and routine schedule untouched
      const applied = applyMemoryCorrectionWithScope(db, {
        agentId: primary.id,
        newContent: "Jadwal rilis adalah Kamis",
        mode: "project-only",
        scope: "private",
        threadId: clientOneThread.id,
      });
      assert.equal(applied.applied, true);
      assert.equal(applied.supersededMemoryIds.length, 1);
      assert.deepEqual(preview.retainedAgentIds, [reader.id]);
      assert.deepEqual(applied.createdMemory?.sharedWithAgents, [reader.id]);
      assert.ok(db.listVisibleMemories(reader.id).some((m) => m.id === applied.createdMemory?.id));

      const clientOneActive = db.listVisibleMemories(primary.id, { threadId: clientOneThread.id });
      const clientTwoActive = db.listVisibleMemories(primary.id, { threadId: clientTwoThread.id });
      assert.equal(
        clientOneActive
          .filter((m) => m.content.includes("Jadwal rilis"))
          .map((m) => m.content)
          .join("|"),
        "Jadwal rilis adalah Kamis",
      );
      assert.equal(
        clientTwoActive
          .filter((m) => m.content.includes("Jadwal rilis"))
          .map((m) => m.content)
          .join("|"),
        "Jadwal rilis adalah Jumat",
      );
      // Routine schedule never mutated automatically
      assert.equal(db.listRoutines(primary.id)[0]?.cronExpression, "0 9 * * 5");

      // One-time mode does not write persistent memory
      const oneTime = applyMemoryCorrectionWithScope(db, {
        agentId: primary.id,
        newContent: "Jadwal rilis adalah Selasa",
        mode: "one-time",
        scope: "private",
        threadId: clientOneThread.id,
      });
      assert.equal(oneTime.applied, false);
      assert.equal(oneTime.createdMemory, null);

      // 30 bilingual correction sequences including value reverts (A -> B -> A) stay conflict-free
      const revertThread = db.createThread(primary.id, "Bilingual Sequence");
      for (let i = 0; i < 30; i += 1) {
        const isId = i % 2 === 0;
        const val = i % 3 === 0 ? "Alpha" : i % 3 === 1 ? "Beta" : "Alpha";
        const content = isId ? `Target klien adalah ${val}` : `Target klien is ${val}`;
        applyMemoryCorrectionWithScope(db, {
          agentId: primary.id,
          newContent: content,
          mode: "project-only",
          scope: "private",
          threadId: revertThread.id,
        });
        const active = db
          .listVisibleMemories(primary.id, { threadId: revertThread.id })
          .filter((m) => m.content.toLowerCase().startsWith("target klien"));
        assert.equal(active.length, 1, `Expected 1 active fact at iteration ${i}, got ${active.length}`);
      }

      // Multi-conflict atomic supersession: ALL conflicting active memories are superseded in SQLite
      const multiThread = db.createThread(primary.id, "Multi Conflict Scope");
      const firstConflict = db.createMemory({
        agentId: primary.id,
        content: "Server tujuan adalah staging-1",
        sharedWithAgents: [reader.id],
        tags: ["ops"],
        scope: "private",
        threadId: multiThread.id,
      });
      // Seed a second active row with the same subject and same value (different phrasing) so 2 active rows coexist
      const secondConflict = db.createMemory({
        agentId: primary.id,
        content: "Server tujuan is staging-1",
        tags: ["ops"],
        scope: "private",
        threadId: multiThread.id,
      });
      const multiPreview = previewMemoryCorrectionImpact(db, {
        agentId: primary.id,
        newContent: "Server tujuan adalah production-eu",
        scope: "private",
        threadId: multiThread.id,
      });
      assert.equal(multiPreview.affectedMemories.length, 2);
      assert.deepEqual(multiPreview.removedAgentIds, [reader.id]);
      assert.deepEqual(multiPreview.retainedAgentIds, []);

      const multiApply = applyMemoryCorrectionWithScope(db, {
        agentId: primary.id,
        newContent: "Server tujuan adalah production-eu",
        mode: "project-only",
        scope: "private",
        threadId: multiThread.id,
      });
      assert.equal(multiApply.applied, true);
      assert.ok(multiApply.createdMemory);
      assert.equal(multiApply.supersededMemoryIds.length, 2);
      assert.ok(multiApply.supersededMemoryIds.includes(firstConflict.id));
      assert.ok(multiApply.supersededMemoryIds.includes(secondConflict.id));

      // Verify in SQLite that BOTH old rows now carry supersededById === createdMemory.id
      const allMulti = db.listMemories(primary.id).filter((m) => m.threadId === multiThread.id);
      const old1 = allMulti.find((m) => m.id === firstConflict.id);
      const old2 = allMulti.find((m) => m.id === secondConflict.id);
      assert.equal(old1?.supersededById, multiApply.createdMemory.id);
      assert.equal(old2?.supersededById, multiApply.createdMemory.id);
      const activeMulti = db.listVisibleMemories(primary.id, { threadId: multiThread.id });
      assert.equal(activeMulti.length, 1);
      assert.equal(activeMulti[0]?.content, "Server tujuan adalah production-eu");
      const globalInput = {
        agentId: primary.id,
        newContent: "Release day is Thursday",
        mode: "global-preference",
        scope: "private",
        threadId: clientOneThread.id,
      } as const;
      const before = previewMemoryCorrectionImpact(db, globalInput);
      const globalFact = db.createMemory({
        agentId: primary.id,
        scope: "shared-global",
        content: "Release day is Friday",
        tags: [],
      });
      assert.throws(
        () => applyMemoryCorrectionWithScope(db, { ...globalInput, expectedRevision: before.revision }),
        /impact changed/i,
      );
      const refreshed = previewMemoryCorrectionImpact(db, globalInput);
      assert.equal(refreshed.targetScope, "shared-global");
      assert.equal(refreshed.targetThreadId, null);
      assert.deepEqual(
        refreshed.affectedMemories.map((m) => m.id),
        [globalFact.id],
      );
      assert.throws(
        () =>
          applyMemoryCorrectionWithScope(db, {
            ...globalInput,
            mode: "project-only",
            expectedRevision: refreshed.revision,
          }),
        /impact changed/i,
      );
      const globalResult = applyMemoryCorrectionWithScope(db, {
        ...globalInput,
        tags: [`thread:${clientOneThread.id}`, "channel-private"],
        expectedRevision: refreshed.revision,
      });
      assert.equal(globalResult.createdMemory?.threadId, null);
      assert.deepEqual(globalResult.supersededMemoryIds, [globalFact.id]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exposes preview and scoped apply via SapBotOrchestrator and HTTP routes", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-mem-impact-http-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const wm = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      registry: new ProviderRegistry(),
      workspaceManager: wm,
    });
    const server = new HostBridgeServer({ orchestrator, port: 0, host: "127.0.0.1" });
    try {
      const { agent, defaultThread } = db.createAgent({
        name: "MemApiAgent",
        role: "Ops",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Ops",
        permissionMode: "ask",
        workspacePath: wm.sharedRoot,
      });
      db.createMemory({
        agentId: agent.id,
        content: "Bahasa laporan adalah Inggris",
        tags: ["pref"],
        scope: "private",
        threadId: defaultThread.id,
      });

      server.setAdminPin("246810");
      const info = await server.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const headers = {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      };

      const prevRes = await fetch(`${baseUrl}/api/memories/correction-preview`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          agentId: agent.id,
          newContent: "Bahasa laporan adalah Indonesia",
          scope: "private",
          threadId: defaultThread.id,
        }),
      });
      assert.equal(prevRes.status, 200);
      const prevBody = (await prevRes.json()) as {
        preview: { revision: string; hasImpact: boolean; affectedMemories: Array<{ id: string }> };
      };
      assert.equal(prevBody.preview.hasImpact, true);
      assert.equal(prevBody.preview.affectedMemories.length, 1);

      assert.equal(prevBody.preview.revision.length, 64);
      for (const route of ["/api/memories", `/api/agents/${agent.id}/memories`]) {
        const denied = await fetch(`${baseUrl}${route}/correction-apply`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            agentId: agent.id,
            newContent: "Release day is Monday",
            mode: "project-only",
            scope: "shared-global",
          }),
        });
        assert.equal(denied.status, 403);
      }
      const applyRes = await fetch(`${baseUrl}/api/agents/${agent.id}/memories/correction-apply`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          newContent: "Bahasa laporan adalah Indonesia",
          mode: "project-only",
          expectedRevision: prevBody.preview.revision,
          scope: "private",
          threadId: defaultThread.id,
        }),
      });
      assert.equal(applyRes.status, 200);
      const applyBody = (await applyRes.json()) as {
        result: {
          applied: boolean;
          supersededMemoryIds: string[];
          createdMemory: { content: string } | null;
        };
      };
      assert.equal(applyBody.result.applied, true);
      assert.equal(applyBody.result.supersededMemoryIds.length, 1);
      assert.equal(applyBody.result.createdMemory?.content, "Bahasa laporan adalah Indonesia");
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
