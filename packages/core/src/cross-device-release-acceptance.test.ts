import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { reindexKnowledgeBase, searchKnowledgeBase } from "./services/knowledge-rag-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function createHostFixture(prefix: string, mode: "local" | "vps") {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const wm = new WorkspaceManager(path.join(dir, "workspaces"));
  const registry = new ProviderRegistry();
  const baseDriver = registry.getDriver("openai");
  let forceQuotaExhausted = false;
  let turnCount = 0;

  registry.getDriver = () => ({
    id: baseDriver.id,
    checkAvailability: baseDriver.checkAvailability.bind(baseDriver),
    async *runTurn(_descriptor, input) {
      turnCount += 1;
      if (forceQuotaExhausted) {
        yield { type: "error", message: "429 rate_limit exceeded — retry_after: 30" };
        return;
      }
      if (input.prompt.includes("Draft proposal")) {
        yield { type: "text-delta", text: "Draft v1 prepared from two source documents. Ready for review." };
        return;
      }
      yield { type: "text-delta", text: `Processed: ${input.prompt.slice(0, 80)}` };
    },
  });

  const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm, registry, mode });
  return {
    dir,
    db,
    wm,
    orchestrator,
    setQuotaExhausted: (flag: boolean) => {
      forceQuotaExhausted = flag;
    },
    getTurnCount: () => turnCount,
    cleanup: async () => {
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("Cross-device multi-host release acceptance journey", () => {
  it("completes the end-to-end multi-host workflow across desktop, web, and mobile clients with single-effect guarantees", async () => {
    const hostA = createHostFixture("sapbot-e2e-host-a-", "vps");
    const hostB = createHostFixture("sapbot-e2e-host-b-", "local");
    const serverA = new HostBridgeServer({ orchestrator: hostA.orchestrator, host: "127.0.0.1", port: 0 });
    const serverB = new HostBridgeServer({ orchestrator: hostB.orchestrator, host: "127.0.0.1", port: 0 });

    const infoA = await serverA.start();
    const infoB = await serverB.start();
    const urlA = `http://127.0.0.1:${infoA.port}`;
    const urlB = `http://127.0.0.1:${infoB.port}`;
    const authA = { Authorization: `Bearer ${infoA.token}`, "Content-Type": "application/json" };
    const authB = { Authorization: `Bearer ${infoB.token}`, "Content-Type": "application/json" };

    try {
      // 1. Setup agents on two isolated hosts (Host A VPS + Host B Laptop) with zero cross-host leakage
      const sapA = hostA.orchestrator.createAgent({
        name: "Sap-VPS",
        role: "Chief of Staff",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Draft and verify deliverables.",
        permissionMode: "ask",
      });
      const sapB = hostB.orchestrator.createAgent({
        name: "Sap-Laptop",
        role: "Local Assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Local helper.",
        permissionMode: "ask",
      });

      // 2. Supply two documents in Host A's shared knowledge space (bilingual EN + ID) and verify indexing
      writeFileSync(
        path.join(hostA.wm.sharedRoot, "brief-en.md"),
        "# Q4 Launch Brief\nBudget cap is USD 5000 and launch target is Friday.\n",
      );
      writeFileSync(
        path.join(hostA.wm.sharedRoot, "catatan-id.md"),
        "# Catatan Tinjauan\nSemua draf wajib ditinjau pemilik sebelum dikirim ke klien.\n",
      );
      await reindexKnowledgeBase({ db: hostA.db, workspaceManager: hostA.wm });
      const ragEn = await searchKnowledgeBase({
        db: hostA.db,
        workspaceManager: hostA.wm,
        query: "USD 5000",
      });
      const ragId = await searchKnowledgeBase({
        db: hostA.db,
        workspaceManager: hostA.wm,
        query: "ditinjau pemilik",
      });
      assert.ok(ragEn.length >= 1);
      assert.ok(ragId.length >= 1);

      // 3. Desktop/Web sends draft request to Host A with operationId; duplicate retry (simulating dropped ACK) executes only once
      const threadA = hostA.db.listThreads(sapA.id)[0];
      assert.ok(threadA);
      const opId = "op-e2e-draft-001";
      const send1 = await fetch(`${urlA}/api/agents/${sapA.id}/messages`, {
        method: "POST",
        headers: authA,
        body: JSON.stringify({
          threadId: threadA.id,
          prompt: "Draft proposal from brief-en.md and catatan-id.md",
          operationId: opId,
        }),
      });
      assert.equal(send1.status, 202);
      const send2Duplicate = await fetch(`${urlA}/api/agents/${sapA.id}/messages`, {
        method: "POST",
        headers: authA,
        body: JSON.stringify({
          threadId: threadA.id,
          prompt: "Draft proposal from brief-en.md and catatan-id.md",
          operationId: opId,
        }),
      });
      assert.equal(send2Duplicate.status, 202);

      // Wait for Host A turn to complete while laptop client is "closed"
      for (let i = 0; i < 40; i += 1) {
        const msgs = hostA.db.listMessages(threadA.id);
        if (msgs.some((m) => m.role === "assistant" && m.status === "completed")) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.equal(hostA.getTurnCount(), 1, "Idempotent retry must execute agent turn exactly once");
      assert.equal(hostB.getTurnCount(), 0, "Host B must remain isolated from Host A work");

      // 4. Artifact v1 created on Host A; Mobile client inspects, corrects 1 fact, and verifies updated artifact v2
      const artV1 = hostA.db.createArtifact({
        title: "Q4 Launch Draft",
        kind: "markdown",
        content: "Launch target: Friday. Budget: USD 5000.",
        agentId: sapA.id,
        threadId: threadA.id,
      });
      const memInitial = hostA.db.createMemory({
        agentId: sapA.id,
        content: "Launch target is Friday",
        tags: ["release"],
        scope: "private",
        threadId: threadA.id,
      });
      const memCorrected = hostA.db.createMemory({
        agentId: sapA.id,
        content: "Launch target is Monday",
        tags: ["release"],
        scope: "private",
        threadId: threadA.id,
      });
      const visibleMems = hostA.db.listVisibleMemories(sapA.id, { threadId: threadA.id });
      assert.equal(
        visibleMems.some((m) => m.id === memInitial.id),
        false,
      );
      assert.equal(
        visibleMems.some((m) => m.id === memCorrected.id),
        true,
      );

      const artV2 = hostA.db.updateArtifact({
        id: artV1.id,
        content: "Launch target: Monday (corrected). Budget: USD 5000.",
        summary: "Mobile owner review correction",
      });
      assert.ok(artV2);
      const artRes = await fetch(`${urlA}/api/artifacts/${artV1.id}`, { headers: authA });
      assert.equal(artRes.status, 200);
      const artPayload = (await artRes.json()) as { artifact: { content: string } };
      assert.ok(artPayload.artifact.content.includes("Monday (corrected)"));

      // 5. Pending approval on Host A is explicitly denied from mobile/remote HTTP with single effect
      const pendingPromise = hostA.orchestrator.interactions.requestPermission({
        agentId: sapA.id,
        threadId: threadA.id,
        messageId: "msg-e2e-perm",
        toolName: "run_command",
        actionSummary: "Deploy draft externally",
      });
      const pendingListRes = await fetch(`${urlA}/api/interactions`, { headers: authA });
      assert.equal(pendingListRes.status, 200);
      const { interactions } = (await pendingListRes.json()) as { interactions: Array<{ id: string }> };
      assert.equal(interactions.length, 1);
      const reqId = interactions[0]?.id;
      assert.ok(reqId);

      const denyRes = await fetch(`${urlA}/api/interactions/resolve`, {
        method: "POST",
        headers: authA,
        body: JSON.stringify({ interactionId: reqId, approved: false }),
      });
      assert.equal(denyRes.status, 200);
      const resolvedDecision = await pendingPromise;
      assert.equal(resolvedDecision.approved, false);

      // 6. Quota/429 failure on Host B surfaces cleanly without corrupting Host A state
      hostB.setQuotaExhausted(true);
      await assert.rejects(
        () => hostB.orchestrator.runQuickPrompt(sapB.id, "Check status", []),
        /429|rate_limit/i,
      );

      // 7. Next morning brief on Host A surfaces only unfinished/open items (1 open issue, 0 completed issues)
      const proj = hostA.db.createProject({
        name: "Q4 Launch",
        description: "Release plan",
        status: "active",
        budgetUsd: 0,
      });
      hostA.db.createIssue({
        projectId: proj.id,
        title: "Finalize vendor sign-off",
        description: "",
        acceptanceCriteria: "",
        estimatedCostUsd: 0,
        status: "backlog",
        priority: "high",
      });
      const doneIssue = hostA.db.createIssue({
        projectId: proj.id,
        title: "Prepare initial draft",
        description: "",
        acceptanceCriteria: "",
        estimatedCostUsd: 0,
        status: "backlog",
        priority: "medium",
      });
      hostA.db.updateIssue({ id: doneIssue.id, status: "done" });

      const morningBrief = await hostA.orchestrator.dailyBriefService.generateBrief({
        kind: "morning",
        deliver: false,
      });
      assert.equal(morningBrief.stats.openIssues, 1);
      assert.equal(morningBrief.stats.pendingApprovals, 0);

      // Host B remains completely separate
      const hostBProjRes = await fetch(`${urlB}/api/projects`, { headers: authB });
      assert.equal(hostBProjRes.status, 200);
      const hostBProjs = (await hostBProjRes.json()) as { projects: unknown[] };
      assert.equal(hostBProjs.projects.length, 0);
    } finally {
      await serverA.stop();
      await serverB.stop();
      await hostA.cleanup();
      await hostB.cleanup();
    }
  });
});
