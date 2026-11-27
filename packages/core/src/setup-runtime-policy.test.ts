import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  AgentDataDatabase,
  ComputerUseController,
  HostBridgeServer,
  MacNodeHub,
  McpManager,
  resolveAuthorizedPath,
  SapBotDatabase,
  SapBotOrchestrator,
  SapBotToolEngine,
  WorkspaceManager,
} from "./index.js";
import { InteractionManager } from "./tools/interaction-manager.js";

const tempDirs: string[] = [];

function createTestToolHarness(hostMode: "local" | "vps" = "local") {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-setup-policy-")));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const agentDataDb = new AgentDataDatabase(path.join(ws.sharedRoot, "Data", "agent-data.db"));
  const interactions = new InteractionManager(() => {});
  const mcpManager = new McpManager();
  const computerUse = new ComputerUseController();
  const macNodeHub = new MacNodeHub();
  const engine = new SapBotToolEngine({
    db,
    agentDataDb,
    workspaceManager: ws,
    mcpManager,
    interactions,
    computerUse,
    macNodeHub,
    hostMode,
    getBrowserHandler: () => undefined,
    createAgent: (input) =>
      db.createAgent({
        name: input.name,
        role: input.role ?? "",
        accent: input.accent ?? "emerald",
        model: input.model ?? "gpt-4o",
        systemPrompt: input.systemPrompt ?? "",
        permissionMode: input.permissionMode ?? "workspace-only",
        workspacePath: ws.ensureAgentWorkspace(input.name, randomUUID()),
        runtimePolicy: input.runtimePolicy,
      }).agent,
    updateAgent: (input) => db.updateAgent(input),
    sendChannelMessage: async () => {
      throw new Error("unused");
    },
    sendAgentMail: async () => {
      throw new Error("unused");
    },
    runWorkflow: async () => {
      throw new Error("unused");
    },
    runRoutineNow: async () => null,
    getServerSettings: () => db.getServerSettings(),
  });
  return { dir, ws, db, agentDataDb, interactions, engine };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("SETUP-02: Granular Runtime Policy per Agent, Tool, Host, Path Scope & Mandate Gates", () => {
  it("enforces path scope & writableFolders even when permissionMode is full-access", () => {
    const h = createTestToolHarness();
    const agentWs = h.ws.ensureAgentWorkspace("Scoped FullAccess", "a-path");
    const allowedRead = path.join(h.dir, "docs");
    const draftWrite = path.join(agentWs, "drafts");
    mkdirSync(allowedRead, { recursive: true });
    mkdirSync(draftWrite, { recursive: true });
    const outsideFile = path.join(h.dir, "outside-secret.txt");
    writeFileSync(outsideFile, "nope", "utf8");

    const { agent } = h.db.createAgent({
      id: "a-path",
      name: "Scoped FullAccess",
      role: "Writer",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Stay scoped.",
      permissionMode: "full-access",
      workspacePath: agentWs,
      allowedFolders: [allowedRead],
      runtimePolicy: {
        allowedHosts: [],
        toolAllowlist: [],
        toolDenylist: [],
        allowedActionCategories: [],
        approvalRequiredActionCategories: [],
        approvalRequiredTools: [],
        enforcePathScopeOnFullAccess: true,
        writableFolders: [draftWrite],
      },
    });

    // Can read inside allowedFolders
    assert.equal(
      resolveAuthorizedPath(agent, h.ws.sharedRoot, path.join(allowedRead, "spec.md"), "read"),
      path.join(allowedRead, "spec.md"),
    );
    // Blocked from reading outside workspace & allowedFolders despite full-access
    assert.throws(
      () => resolveAuthorizedPath(agent, h.ws.sharedRoot, outsideFile, "read"),
      /outside the agent workspace and allowed folders/i,
    );
    // Can write in workspace or writableFolders, blocked from writing into read-only allowedRead
    assert.equal(
      resolveAuthorizedPath(agent, h.ws.sharedRoot, path.join(draftWrite, "out.md"), "write"),
      path.join(draftWrite, "out.md"),
    );
    assert.throws(
      () => resolveAuthorizedPath(agent, h.ws.sharedRoot, path.join(allowedRead, "mutate.md"), "write"),
      /outside agent writableFolders/i,
    );

    h.db.close();
  });

  it("enforces host allowlist, tool allow/denylist, and allowedActionCategories with audit logs", async () => {
    const h = createTestToolHarness("vps");
    const agentWs = h.ws.ensureAgentWorkspace("Strict Policy Agent", "a-strict");
    const { agent, defaultThread } = h.db.createAgent({
      id: "a-strict",
      name: "Strict Policy Agent",
      role: "Read Auditor",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Audit only.",
      permissionMode: "full-access",
      workspacePath: agentWs,
      runtimePolicy: {
        allowedHosts: ["local"], // Disallows vps & mac-node
        toolAllowlist: ["read_file", "list_files", "write_file"],
        toolDenylist: ["write_file"],
        allowedActionCategories: ["read"],
        approvalRequiredActionCategories: [],
        approvalRequiredTools: [],
        enforcePathScopeOnFullAccess: true,
        writableFolders: [],
      },
    });

    const listedNames = h.engine.listOpenAiToolSpecs(agent).map((s) => s.function.name);
    assert.equal(listedNames.length, 0); // local host required, runtime host is vps

    const blockedHost = await h.engine.executeTool(
      "read_file",
      { path: "README.md" },
      {
        agent,
        threadId: defaultThread.id,
        messageId: "m1",
        signal: new AbortController().signal,
        serverSettings: h.db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      },
    );
    assert.equal(blockedHost.isError, true);
    assert.match(blockedHost.content, /allowedHosts/i);

    // Allow vps host, keep denylist + allowlist + allowedActionCategories
    const vpsAgent = h.db.updateAgent({
      id: agent.id,
      runtimePolicy: {
        allowedHosts: ["vps"],
        toolAllowlist: ["read_file", "list_files", "write_file"],
        toolDenylist: ["write_file"],
        allowedActionCategories: ["read"],
        approvalRequiredActionCategories: [],
        approvalRequiredTools: [],
        enforcePathScopeOnFullAccess: true,
        writableFolders: [],
      },
    });

    const visibleOnVps = h.engine.listOpenAiToolSpecs(vpsAgent).map((s) => s.function.name);
    assert.deepEqual(visibleOnVps.sort(), ["list_files", "read_file"]);

    const deniedTool = await h.engine.executeTool(
      "write_file",
      { path: "a.txt", content: "x" },
      {
        agent: vpsAgent,
        threadId: defaultThread.id,
        messageId: "m2",
        signal: new AbortController().signal,
        serverSettings: h.db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      },
    );
    assert.equal(deniedTool.isError, true);
    assert.match(deniedTool.content, /toolDenylist/i);

    const notAllowlisted = await h.engine.executeTool(
      "run_command",
      { command: "ls" },
      {
        agent: vpsAgent,
        threadId: defaultThread.id,
        messageId: "m3",
        signal: new AbortController().signal,
        serverSettings: h.db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      },
    );
    assert.equal(notAllowlisted.isError, true);
    assert.match(notAllowlisted.content, /toolAllowlist/i);

    const audit = h.db.listAuditLogs({ category: "security" });
    assert.ok(audit.logs.length >= 3);
    h.db.close();
  });

  it("enforces mandatory interactive approval gates for spend/production/destructive categories & blocks non-interactive", async () => {
    const h = createTestToolHarness("local");
    const agentWs = h.ws.ensureAgentWorkspace("Ops Approver", "a-ops");
    const { agent, defaultThread } = h.db.createAgent({
      id: "a-ops",
      name: "Ops Approver",
      role: "Deployer",
      accent: "amber",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Deploy carefully.",
      permissionMode: "full-access",
      workspacePath: agentWs,
      runtimePolicy: {
        allowedHosts: [],
        toolAllowlist: [],
        toolDenylist: [],
        allowedActionCategories: [],
        approvalRequiredActionCategories: ["spend", "production", "destructive"],
        approvalRequiredTools: [],
        enforcePathScopeOnFullAccess: false,
        writableFolders: [],
      },
    });

    // Non-interactive turn must fail closed on production command even in full-access
    const nonInteractive = await h.engine.executeTool(
      "run_command",
      { command: "kubectl apply -f prod.yaml" },
      {
        agent,
        threadId: defaultThread.id,
        messageId: "m1",
        signal: new AbortController().signal,
        serverSettings: h.db.getServerSettings(),
        nonInteractive: true,
        emitBlock: () => {},
        addAttachment: () => {},
      },
    );
    assert.equal(nonInteractive.isError, true);
    assert.match(nonInteractive.content, /production/i);

    // Interactive turn triggers explicit Owner permission request for spend command
    let requestedTool = "";
    const runPromise = h.engine.executeTool(
      "run_command",
      { command: "echo stripe invoice check" },
      {
        agent,
        threadId: defaultThread.id,
        messageId: "m2",
        signal: new AbortController().signal,
        serverSettings: h.db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      },
    );

    await new Promise((r) => setTimeout(r, 20));
    const firstPending = h.interactions.listPending(agent.id)[0];
    assert.ok(firstPending);
    assert.equal(firstPending.kind, "permission");
    requestedTool = firstPending.toolName;
    assert.equal(requestedTool, "run_command");
    h.interactions.resolve({ interactionId: firstPending.id, approved: true });

    const completed = await runPromise;
    assert.equal(completed.isError, false);
    assert.match(completed.content, /stripe invoice check/);

    h.db.close();
  });

  it("blocks agent self-edit of runtimePolicy and enforces Admin PIN over HTTP", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-setup-policy-http-"));
    tempDirs.push(dir);
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    const adminPin = "445566";
    bridge.setAdminPin(adminPin);
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      const target = orchestrator.createAgent({
        name: "Protected Agent",
        role: "Analyst",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Stay bounded.",
        permissionMode: "workspace-only",
      });

      // Agent self-edit of runtimePolicy must fail
      const selfEdit = await orchestrator.toolEngine.executeTool(
        "update_profile",
        { runtimePolicy: { allowedHosts: ["vps"] } },
        {
          agent: target,
          threadId: target.activeThreadId ?? "t1",
          messageId: "m1",
          signal: new AbortController().signal,
          serverSettings: db.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(selfEdit.isError, true);
      assert.match(selfEdit.content, /Owner-locked field "runtimePolicy"/i);

      // HTTP PATCH runtimePolicy without Admin PIN -> 403
      const denied = await fetch(`${baseUrl}/api/agents/${target.id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          runtimePolicy: {
            allowedHosts: ["vps"],
            toolAllowlist: ["read_file"],
          },
        }),
      });
      assert.equal(denied.status, 403);

      // HTTP PATCH runtimePolicy with Admin PIN -> 200 & persisted
      const allowed = await fetch(`${baseUrl}/api/agents/${target.id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          runtimePolicy: {
            allowedHosts: ["vps"],
            toolAllowlist: ["read_file"],
            enforcePathScopeOnFullAccess: true,
          },
        }),
      });
      assert.equal(allowed.status, 200);
      const updated = (await allowed.json()) as {
        agent: {
          runtimePolicy?: {
            allowedHosts: string[];
            toolAllowlist: string[];
            enforcePathScopeOnFullAccess: boolean;
          };
        };
      };
      assert.deepEqual(updated.agent.runtimePolicy?.allowedHosts, ["vps"]);
      assert.deepEqual(updated.agent.runtimePolicy?.toolAllowlist, ["read_file"]);
      assert.equal(updated.agent.runtimePolicy?.enforcePathScopeOnFullAccess, true);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });
});
