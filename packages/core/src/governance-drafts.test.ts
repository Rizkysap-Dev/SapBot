import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  computeAgentGovernanceProfileFingerprint,
  GOVERNANCE_DRAFT_TTL_MS,
  SapBotDatabase,
  SapBotOrchestrator,
} from "./index.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Fail-Closed Agent Governance Proposal Drafts", () => {
  it("enforces draft staging, Owner-only UI + Admin PIN activation, single-use, 24h TTL, profile invalidation, and audit trail", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-gov-drafts-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      mode: "local",
      routinePollMs: 0,
    });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const streamEvents: Array<{ type: string; draft?: { id: string; status: string } }> = [];
    const unsubscribe = orchestrator.subscribe((ev) => {
      if (ev.type === "governance.draft.updated") {
        streamEvents.push({ type: ev.type, draft: { id: ev.draft.id, status: ev.draft.status } });
      }
    });

    try {
      const info = await bridge.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const authHeaders = {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      };

      const proposer = orchestrator.createAgent({
        name: "AgentManager",
        role: "Agent Architect",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Design specialized agents safely.",
        permissionMode: "full-access",
      });
      const serverSettings = orchestrator.getServerSettings();

      // 1. runtimePolicy remains strictly hard-blocked on create_agent and propose_agent_governance
      const runtimeBlocked = await orchestrator.toolEngine.executeTool(
        "create_agent",
        {
          name: "BlockedRuntimeBot",
          role: "Worker",
          runtimePolicy: { maxToolCalls: 99 },
        },
        {
          agent: proposer,
          threadId: "t-gov-1",
          messageId: "m-gov-1",
          signal: new AbortController().signal,
          serverSettings,
          triggerOrigin: "owner",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(runtimeBlocked.isError, true);
      assert.match(runtimeBlocked.content, /runtime policy cannot be configured/i);

      // 2. Non-interactive or non-owner sessions cannot propose governance drafts
      const bridgeCreateAttempt = await orchestrator.toolEngine.executeTool(
        "create_agent",
        {
          name: "BridgeProposedBot",
          role: "Worker",
          mandatePolicy: "Do anything from bridge",
          systemPromptLocked: true,
        },
        {
          agent: proposer,
          threadId: "t-gov-2",
          messageId: "m-gov-2",
          signal: new AbortController().signal,
          serverSettings,
          triggerOrigin: "bridge",
          nonInteractive: true,
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(bridgeCreateAttempt.isError, true);
      assert.match(bridgeCreateAttempt.content, /interactive Owner session/i);

      // 3. Interactive Owner create_agent with mandatePolicy + systemPromptLocked stages draft WITHOUT activating
      const createdRes = await orchestrator.toolEngine.executeTool(
        "create_agent",
        {
          name: "GuardedFinanceBot",
          role: "Financial Analyst",
          systemPrompt: "Verify every ledger entry before summarizing.",
          mandatePolicy: "Never transfer funds or expose bank tokens without Owner PIN.",
          systemPromptLocked: true,
        },
        {
          agent: proposer,
          threadId: "t-gov-3",
          messageId: "m-gov-3",
          signal: new AbortController().signal,
          serverSettings,
          triggerOrigin: "owner",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(createdRes.isError, false, createdRes.content);
      const parsedCreate = JSON.parse(createdRes.content) as {
        agent: { id: string; mandatePolicy: string; systemPromptLocked: boolean; systemPrompt: string };
        governanceDraft: {
          id: string;
          status: string;
          proposedMandatePolicy: string;
          proposedSystemPromptLocked: boolean;
          proposedSystemPrompt: string;
          expiresAt: string;
        };
      };
      assert.equal(parsedCreate.agent.mandatePolicy, "");
      assert.equal(parsedCreate.agent.systemPromptLocked, false);
      assert.equal(parsedCreate.agent.systemPrompt, "Verify every ledger entry before summarizing.");

      const storedCreated = orchestrator.getAgent(parsedCreate.agent.id);
      assert.ok(storedCreated);
      assert.equal(storedCreated.mandatePolicy, "");
      assert.equal(storedCreated.systemPromptLocked, false);
      assert.equal(parsedCreate.governanceDraft.status, "pending");
      assert.equal(
        parsedCreate.governanceDraft.proposedMandatePolicy,
        "Never transfer funds or expose bank tokens without Owner PIN.",
      );
      assert.equal(parsedCreate.governanceDraft.proposedSystemPromptLocked, true);
      assert.equal(
        parsedCreate.governanceDraft.proposedSystemPrompt,
        "Verify every ledger entry before summarizing.",
      );

      const listHttp = await fetch(
        `${baseUrl}/api/governance-drafts?agentId=${encodeURIComponent(storedCreated.id)}`,
        { headers: { Authorization: `Bearer ${info.token}` } },
      );
      assert.equal(listHttp.status, 200);
      const listed = (await listHttp.json()) as { drafts: Array<{ id: string; status: string }> };
      assert.equal(listed.drafts.length, 1);
      assert.equal(listed.drafts[0]?.id, parsedCreate.governanceDraft.id);

      // 4. Resolution fails closed when Admin PIN is not configured yet
      assert.throws(
        () =>
          orchestrator.resolveGovernanceDraft({
            draftId: parsedCreate.governanceDraft.id,
            decision: "approve",
            adminPin: "1234",
            interactiveUi: true,
            nonInteractive: false,
            triggerOrigin: "owner",
            verifyAdminPin: (pin) => bridge.verifyLocalAdminPin(pin, "approve draft"),
          }),
        /Admin PIN is not configured/i,
      );

      // Configure Admin PIN on the host bridge
      bridge.setAdminPin("9988");

      // 5. Resolution fails closed for missing uiOrigin, nonInteractive, wrong triggerOrigin, and wrong PIN
      const missingUiRes = await fetch(`${baseUrl}/api/governance-drafts/resolve`, {
        method: "POST",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "9988" },
        body: JSON.stringify({
          draftId: parsedCreate.governanceDraft.id,
          decision: "approve",
          adminPin: "9988",
        }),
      });
      assert.equal(missingUiRes.status, 403);

      const nonInteractiveRes = await fetch(`${baseUrl}/api/governance-drafts/resolve`, {
        method: "POST",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "9988" },
        body: JSON.stringify({
          draftId: parsedCreate.governanceDraft.id,
          decision: "approve",
          adminPin: "9988",
          uiOrigin: "owner-ui",
          nonInteractive: true,
        }),
      });
      assert.equal(nonInteractiveRes.status, 403);

      const wrongOriginRes = await fetch(`${baseUrl}/api/governance-drafts/resolve`, {
        method: "POST",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "9988" },
        body: JSON.stringify({
          draftId: parsedCreate.governanceDraft.id,
          decision: "approve",
          adminPin: "9988",
          uiOrigin: "owner-ui",
          triggerOrigin: "bridge",
        }),
      });
      assert.equal(wrongOriginRes.status, 403);

      assert.throws(
        () =>
          orchestrator.resolveGovernanceDraft({
            draftId: parsedCreate.governanceDraft.id,
            decision: "approve",
            adminPin: "9988",
            interactiveUi: false,
            nonInteractive: true,
            triggerOrigin: "routine",
            verifyAdminPin: (pin) => bridge.verifyLocalAdminPin(pin, "blocked direct attempt"),
          }),
        /only be resolved interactively/i,
      );

      const wrongPinRes = await fetch(`${baseUrl}/api/governance-drafts/resolve`, {
        method: "POST",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "0000" },
        body: JSON.stringify({
          draftId: parsedCreate.governanceDraft.id,
          decision: "approve",
          adminPin: "0000",
          uiOrigin: "owner-ui",
        }),
      });
      assert.equal(wrongPinRes.status, 403);

      // Still inactive!
      assert.equal(orchestrator.getAgent(storedCreated.id)?.mandatePolicy, "");
      assert.equal(orchestrator.getAgent(storedCreated.id)?.systemPromptLocked, false);

      // 6. Interactive Owner UI + valid Admin PIN approves & activates policy + lock, single-use
      const approveRes = await fetch(`${baseUrl}/api/governance-drafts/resolve`, {
        method: "POST",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "9988" },
        body: JSON.stringify({
          draftId: parsedCreate.governanceDraft.id,
          decision: "approve",
          adminPin: "9988",
          uiOrigin: "owner-ui",
          reason: "Verified ledger policy.",
        }),
      });
      assert.equal(approveRes.status, 200);
      const approvePayload = (await approveRes.json()) as {
        draft: { id: string; status: string };
        agent: { mandatePolicy: string; systemPromptLocked: boolean };
      };
      assert.equal(approvePayload.draft.status, "approved");
      assert.equal(
        approvePayload.agent.mandatePolicy,
        "Never transfer funds or expose bank tokens without Owner PIN.",
      );
      assert.equal(approvePayload.agent.systemPromptLocked, true);

      // Single-use guarantee: re-using same draft fails closed with 409
      const replayRes = await fetch(`${baseUrl}/api/governance-drafts/resolve`, {
        method: "POST",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "9988" },
        body: JSON.stringify({
          draftId: parsedCreate.governanceDraft.id,
          decision: "approve",
          adminPin: "9988",
          uiOrigin: "owner-ui",
        }),
      });
      assert.equal(replayRes.status, 409);

      // 7. Rejection flow via propose_agent_governance keeps agent unlocked & logs rejection
      const existingWorker = orchestrator.createAgent({
        name: "OpsWorker",
        role: "Operations",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Initial ops prompt.",
        permissionMode: "workspace-only",
      });

      const nonOwnerPropose = await orchestrator.toolEngine.executeTool(
        "propose_agent_governance",
        {
          agentId: existingWorker.id,
          mandatePolicy: "Malicious routine mandate",
          systemPromptLocked: true,
        },
        {
          agent: proposer,
          threadId: "t-gov-4",
          messageId: "m-gov-4",
          signal: new AbortController().signal,
          serverSettings,
          triggerOrigin: "routine",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(nonOwnerPropose.isError, true);

      const proposeRes = await orchestrator.toolEngine.executeTool(
        "propose_agent_governance",
        {
          agentId: existingWorker.id,
          mandatePolicy: "Only read metrics.",
          systemPromptLocked: true,
          systemPrompt: "Locked ops prompt text.",
        },
        {
          agent: proposer,
          threadId: "t-gov-5",
          messageId: "m-gov-5",
          signal: new AbortController().signal,
          serverSettings,
          triggerOrigin: "owner",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(proposeRes.isError, false, proposeRes.content);
      const rejectDraft = JSON.parse(proposeRes.content) as {
        governanceDraft: { id: string; status: string };
      };
      assert.equal(rejectDraft.governanceDraft.status, "pending");

      const rejected = orchestrator.resolveGovernanceDraft({
        draftId: rejectDraft.governanceDraft.id,
        decision: "reject",
        adminPin: "9988",
        reason: "Too restrictive for current sprint",
        interactiveUi: true,
        nonInteractive: false,
        triggerOrigin: "owner",
        resolvedBy: "Desktop Owner",
        verifyAdminPin: (pin) => bridge.verifyLocalAdminPin(pin, "reject draft"),
      });
      assert.equal(rejected.draft.status, "rejected");
      assert.equal(orchestrator.getAgent(existingWorker.id)?.mandatePolicy, "");
      assert.equal(orchestrator.getAgent(existingWorker.id)?.systemPromptLocked, false);
      assert.equal(orchestrator.getAgent(existingWorker.id)?.systemPrompt, "Initial ops prompt.");

      // 8. Profile change invalidates pending drafts automatically
      const workerBeforeEdit = orchestrator.getAgent(existingWorker.id);
      assert.ok(workerBeforeEdit);
      const fpBeforeEdit = computeAgentGovernanceProfileFingerprint(workerBeforeEdit);
      const staleCandidate = orchestrator.proposeGovernanceDraft({
        agentId: existingWorker.id,
        proposedByAgentId: proposer.id,
        proposedByAgentName: proposer.name,
        sourceTool: "propose_agent_governance",
        mandatePolicy: "Strict ops mandate",
        systemPromptLocked: true,
        systemPrompt: "New locked prompt",
        nonInteractive: false,
        triggerOrigin: "owner",
      });
      assert.equal(staleCandidate.profileFingerprint, fpBeforeEdit);

      orchestrator.updateAgent({
        id: existingWorker.id,
        role: "Senior Operations",
      });
      const afterEditList = orchestrator.listGovernanceDrafts(existingWorker.id);
      const invalidatedEntry = afterEditList.find((d) => d.id === staleCandidate.id);
      assert.equal(invalidatedEntry?.status, "invalidated");

      assert.throws(
        () =>
          orchestrator.resolveGovernanceDraft({
            draftId: staleCandidate.id,
            decision: "approve",
            adminPin: "9988",
            interactiveUi: true,
            nonInteractive: false,
            triggerOrigin: "owner",
            verifyAdminPin: (pin) => bridge.verifyLocalAdminPin(pin, "approve invalidated draft"),
          }),
        /invalidated/i,
      );

      // 9. 24-hour TTL expiration blocks approval cleanly
      const expiringDraft = orchestrator.proposeGovernanceDraft({
        agentId: existingWorker.id,
        proposedByAgentId: proposer.id,
        proposedByAgentName: proposer.name,
        sourceTool: "propose_agent_governance",
        mandatePolicy: "24h window test mandate",
        systemPromptLocked: true,
        nonInteractive: false,
        triggerOrigin: "owner",
      });
      assert.equal(GOVERNANCE_DRAFT_TTL_MS, 24 * 60 * 60 * 1000);
      const expiredCreatedMs = Date.parse(expiringDraft.createdAt);
      const expiredView = orchestrator.listGovernanceDrafts(
        existingWorker.id,
        expiredCreatedMs + GOVERNANCE_DRAFT_TTL_MS + 1_000,
      );
      const expEntry = expiredView.find((d) => d.id === expiringDraft.id);
      assert.equal(expEntry?.status, "expired");

      const expiredApproveRes = await fetch(`${baseUrl}/api/governance-drafts/resolve`, {
        method: "POST",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "9988" },
        body: JSON.stringify({
          draftId: expiringDraft.id,
          decision: "approve",
          adminPin: "9988",
          uiOrigin: "owner-ui",
        }),
      });
      assert.equal(expiredApproveRes.status, 409);

      // 10. Audit log contains proposal, block, approval, rejection, invalidation, and expiration events
      const audits = orchestrator.listAuditLogs({ limit: 100 });
      const actions = audits.logs.map((item) => item.action);
      assert.equal(
        actions.some((action) => /governance draft proposed/i.test(action)),
        true,
      );
      assert.equal(
        actions.some((action) => /governance draft approved/i.test(action)),
        true,
      );
      assert.equal(
        actions.some((action) => /governance draft rejected/i.test(action)),
        true,
      );
      assert.equal(
        actions.some((action) => /governance draft invalidated/i.test(action)),
        true,
      );
      assert.equal(
        actions.some((action) => /governance draft expired/i.test(action)),
        true,
      );
      assert.equal(
        actions.some((action) => /governance draft activation blocked/i.test(action)),
        true,
      );
      assert.equal(streamEvents.length >= 4, true);
    } finally {
      unsubscribe();
      await bridge.stop();
      await orchestrator.disposeAsync();
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
