import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { InteractionRequest, WsServerEvent } from "@sapbot/contracts";
import { ProviderRegistry, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { isReadOnlySafeShellCommand } from "./tools/shell-parser.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for condition after ${timeoutMs}ms`);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 7D.2 — Routine Target Delegation, BG Permission Alerts & Safe gh Read-Only", () => {
  it("allows managers/autonomous agents to create_routine for targetAgentId while enforcing hierarchy & anti-escalation", async () => {
    const root = makeTempDir("sapbot-w7d2-routine-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry({}),
      routinePollMs: 0,
    });

    const events: WsServerEvent[] = [];
    const unsubscribe = orchestrator.subscribe((ev) => events.push(ev));

    try {
      const manager = orchestrator.createAgent({
        name: "Agent Manager",
        role: "Coordinator",
        accent: "cyan",
        model: "claude-sonnet-4-5",
        systemPrompt: "Coordinate team routines.",
        permissionMode: "workspace-only",
        workspacePath: path.join(root, "workspaces", "manager"),
      });
      const researcher = orchestrator.createAgent({
        name: "Research Specialist",
        role: "Researcher",
        accent: "emerald",
        model: "claude-sonnet-4-5",
        systemPrompt: "Research carefully.",
        permissionMode: "workspace-only",
        parentAgentId: manager.id,
        workspacePath: path.join(root, "workspaces", "researcher"),
      });
      const peerAgent = orchestrator.createAgent({
        name: "Peer Bot",
        role: "Peer",
        accent: "violet",
        model: "claude-sonnet-4-5",
        systemPrompt: "Peer duties.",
        permissionMode: "workspace-only",
        workspacePath: path.join(root, "workspaces", "peer"),
      });
      const fullAccessPeer = orchestrator.createAgent({
        name: "Full Ops",
        role: "Ops",
        accent: "amber",
        model: "claude-sonnet-4-5",
        systemPrompt: "Full ops.",
        permissionMode: "full-access",
        workspacePath: path.join(root, "workspaces", "ops"),
      });

      const managerCtx = {
        agent: manager,
        threadId: manager.activeThreadId ?? "t-mgr",
        messageId: "m-mgr",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        triggerOrigin: "owner" as const,
        nonInteractive: false,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Manager creates routine on direct-report Research Specialist with Owner approval
      const pendingCreate = orchestrator.toolEngine.executeTool(
        "create_routine",
        {
          name: "Daily AI Brief",
          prompt: "Summarize latest AI updates",
          intervalMinutes: 1440,
          targetAgentId: "Research Specialist",
        },
        managerCtx,
      );
      await waitForCondition(() => orchestrator.interactions.listPending(manager.id).length === 1);
      const permReq = orchestrator.interactions.listPending(manager.id)[0] as Extract<
        InteractionRequest,
        { kind: "permission" }
      >;
      assert.equal(permReq.toolName, "create_routine");
      assert.match(permReq.actionSummary, /Research Specialist/);
      orchestrator.resolveInteraction({
        interactionId: permReq.id,
        approved: true,
        alwaysAllow: false,
      });

      const createdRes = await pendingCreate;
      assert.equal(createdRes.isError, false, `Expected create_routine success: ${createdRes.content}`);
      const routine = JSON.parse(createdRes.content) as { agentId: string; name: string };
      assert.equal(routine.agentId, researcher.id);
      assert.equal(db.listRoutines(researcher.id).length, 1);
      assert.ok(events.some((e) => e.type === "routine.updated" && e.agentId === researcher.id));

      // 2. Non-manager workspace-only agent cannot schedule on non-reporting peer
      orchestrator.grantAgentToolPermission(researcher.id, "create_routine");
      const peerDeny = await orchestrator.toolEngine.executeTool(
        "create_routine",
        {
          name: "Cross peer",
          prompt: "Run check",
          targetAgentId: peerAgent.id,
        },
        {
          ...managerCtx,
          agent: researcher,
          nonInteractive: true,
        },
      );
      assert.equal(peerDeny.isError, true);
      assert.match(peerDeny.content, /Hierarchy guardrail/i);

      // 3. Low-privilege caller cannot escalate onto full-access target
      const escalDeny = await orchestrator.toolEngine.executeTool(
        "create_routine",
        {
          name: "Escalate",
          prompt: "Run privileged job",
          targetAgentId: fullAccessPeer.id,
        },
        {
          ...managerCtx,
          agent: researcher,
          nonInteractive: true,
        },
      );
      assert.equal(escalDeny.isError, true);
      assert.match(escalDeny.content, /Security guardrail/i);
    } finally {
      unsubscribe();
      orchestrator.dispose();
    }
  });

  it("emits permission.blocked & audit log on non-interactive denial and supports grantAgentToolPermission", async () => {
    const root = makeTempDir("sapbot-w7d2-bg-alert-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry({}),
      routinePollMs: 0,
    });

    const events: WsServerEvent[] = [];
    const unsubscribe = orchestrator.subscribe((ev) => events.push(ev));

    try {
      const specialist = orchestrator.createAgent({
        name: "Technology Intelligence Analyst",
        role: "Analyst",
        accent: "sky",
        model: "claude-sonnet-4-5",
        systemPrompt: "Analyze technology.",
        permissionMode: "workspace-only",
        workspacePath: path.join(root, "workspaces", "analyst"),
      });

      const bgRes = await orchestrator.toolEngine.executeTool(
        "create_routine",
        {
          name: "Weekly Tech Watch",
          prompt: "Analyze repos",
          intervalMinutes: 60,
        },
        {
          agent: specialist,
          threadId: specialist.activeThreadId ?? "t-1",
          messageId: "m-bg-1",
          signal: new AbortController().signal,
          serverSettings: db.getServerSettings(),
          nonInteractive: true,
          triggerOrigin: "bridge",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(bgRes.isError, true);
      assert.match(bgRes.content, /non-interactive/i);

      const blockedEvt = events.find((e) => e.type === "permission.blocked");
      assert.ok(blockedEvt && blockedEvt.type === "permission.blocked");
      assert.equal(blockedEvt.agentId, specialist.id);
      assert.equal(blockedEvt.agentName, "Technology Intelligence Analyst");
      assert.equal(blockedEvt.toolName, "create_routine");
      assert.equal(blockedEvt.allowAlways, true);

      const audit = db.listAuditLogs({ category: "permission", limit: 10 }).logs;
      assert.ok(audit.some((l) => l.action === "Non-Interactive Permission Blocked"));

      // Grant persistent permission -> subsequent non-interactive execution succeeds
      assert.equal(orchestrator.grantAgentToolPermission(specialist.id, "create_routine"), true);
      const retryRes = await orchestrator.toolEngine.executeTool(
        "create_routine",
        {
          name: "Weekly Tech Watch",
          prompt: "Analyze repos",
          intervalMinutes: 60,
        },
        {
          agent: specialist,
          threadId: specialist.activeThreadId ?? "t-1",
          messageId: "m-bg-2",
          signal: new AbortController().signal,
          serverSettings: db.getServerSettings(),
          nonInteractive: true,
          triggerOrigin: "bridge",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(retryRes.isError, false, `Expected granted tool to run in BG: ${retryRes.content}`);

      // Security check: permanently dangerous tools cannot be allowlisted
      assert.throws(
        () => orchestrator.grantAgentToolPermission(specialist.id, "create_agent"),
        /cannot be permanently allowlisted/i,
      );
    } finally {
      unsubscribe();
      orchestrator.dispose();
    }
  });

  it("allows strictly read-only gh inspection commands in workspace-only while blocking mutations", () => {
    assert.equal(isReadOnlySafeShellCommand("gh repo view vercel/next.js --json name,description"), true);
    assert.equal(isReadOnlySafeShellCommand("gh pr list --limit 10"), true);
    assert.equal(isReadOnlySafeShellCommand("gh pr view 102"), true);
    assert.equal(isReadOnlySafeShellCommand("gh issue list"), true);
    assert.equal(isReadOnlySafeShellCommand("gh release view v0.6.0"), true);
    assert.equal(isReadOnlySafeShellCommand("gh status"), true);

    assert.equal(isReadOnlySafeShellCommand("gh repo delete org/repo"), false);
    assert.equal(isReadOnlySafeShellCommand("gh pr merge 102"), false);
    assert.equal(isReadOnlySafeShellCommand("gh issue create --title test"), false);
    assert.equal(isReadOnlySafeShellCommand("gh api /user -X DELETE"), false);
    assert.equal(isReadOnlySafeShellCommand("gh auth token"), false);
    assert.equal(isReadOnlySafeShellCommand("gh repo view org/repo --web"), false);
  });

  it("exposes mcp_manage_connections/request_api_key eagerly and returns governance status via list_agents & list_governance_drafts", async () => {
    const root = makeTempDir("sapbot-w7d2-gov-mcp-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry({}),
      routinePollMs: 0,
    });

    try {
      const manager = orchestrator.createAgent({
        name: "Manager",
        role: "Lead",
        accent: "cyan",
        model: "claude-sonnet-4-5",
        systemPrompt: "Lead.",
        permissionMode: "workspace-only",
        workspacePath: path.join(root, "workspaces", "manager"),
      });
      const analyst = orchestrator.createAgent({
        name: "Research Specialist",
        role: "Researcher",
        accent: "emerald",
        model: "claude-sonnet-4-5",
        systemPrompt: "Research.",
        permissionMode: "workspace-only",
        mandatePolicy: "Never fabricate citations.",
        systemPromptLocked: true,
        workspacePath: path.join(root, "workspaces", "research"),
      });

      const ctx = {
        agent: manager,
        threadId: manager.activeThreadId ?? "t-gov",
        messageId: "m-gov",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        triggerOrigin: "owner" as const,
        nonInteractive: false,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      const deferredSpecs = orchestrator.toolEngine.listOpenAiToolSpecs(manager, {
        threadId: ctx.threadId,
        deferBuiltins: true,
      });
      assert.equal(
        deferredSpecs.some((s) => s.function.name === "mcp_manage_connections"),
        true,
      );
      assert.equal(
        deferredSpecs.some((s) => s.function.name === "request_api_key"),
        true,
      );

      // Misdirected call_mcp_tool("mcp_manage_connections") points the model to call it directly
      const misdirected = await orchestrator.toolEngine.executeTool(
        "call_mcp_tool",
        { toolName: "mcp_manage_connections", arguments: { action: "status" } },
        ctx,
      );
      assert.equal(misdirected.isError, true);
      assert.match(misdirected.content, /builtin tool.*Invoke "mcp_manage_connections" directly/i);

      // list_agents exposes governance & permission status fields
      const agentsRes = await orchestrator.toolEngine.executeTool("list_agents", {}, ctx);
      assert.equal(agentsRes.isError, false);
      const agentsList = JSON.parse(agentsRes.content) as Array<{
        id: string;
        permissionMode: string;
        systemPromptLocked: boolean;
        hasMandatePolicy: boolean;
        mandatePolicy: string | null;
      }>;
      const foundAnalyst = agentsList.find((a) => a.id === analyst.id);
      assert.ok(foundAnalyst);
      assert.equal(foundAnalyst.permissionMode, "workspace-only");
      assert.equal(foundAnalyst.systemPromptLocked, true);
      assert.equal(foundAnalyst.hasMandatePolicy, true);
      assert.equal(foundAnalyst.mandatePolicy, "Never fabricate citations.");

      // Propose governance draft & inspect status via list_governance_drafts
      const draft = orchestrator.proposeGovernanceDraft({
        agentId: analyst.id,
        proposedByAgentId: manager.id,
        proposedByAgentName: manager.name,
        sourceTool: "propose_agent_governance",
        mandatePolicy: "Strictly cite primary DOIs.",
        systemPromptLocked: true,
      });
      const draftsRes = await orchestrator.toolEngine.executeTool(
        "list_governance_drafts",
        { agentId: "Research Specialist", status: "pending" },
        ctx,
      );
      assert.equal(draftsRes.isError, false);
      const drafts = JSON.parse(draftsRes.content) as Array<{
        id: string;
        status: string;
        hasProposedMandatePolicy: boolean;
        proposedSystemPromptLocked: boolean;
      }>;
      assert.equal(drafts.length, 1);
      assert.equal(drafts[0]?.id, draft.id);
      assert.equal(drafts[0]?.status, "pending");
      assert.equal(drafts[0]?.hasProposedMandatePolicy, true);
      assert.equal(drafts[0]?.proposedSystemPromptLocked, true);
    } finally {
      orchestrator.dispose();
    }
  });
});
