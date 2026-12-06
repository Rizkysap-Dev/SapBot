import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { InteractionRequest } from "@sapbot/contracts";
import { McpManager } from "./mcp/mcp-manager.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { ComputerUseController } from "./services/computer-use.js";
import { SapBotDatabase } from "./storage/database.js";
import { AgentDataDatabase } from "./tools/agent-data-db.js";
import { SapBotToolEngine } from "./tools/builtin-tools.js";
import { InteractionManager } from "./tools/interaction-manager.js";
import { buildCommandProcessEnv } from "./tools/tool-security.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Phase 6 Security Hardening (C, D1+V1, E1)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("locks Remote Desktop host policies and blocks remote self-approval of remote_desktop interactions (C)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-sec-c-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });

    const agent = orchestrator.createAgent({
      name: "Bridge Guard Agent",
      role: "Ops",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const info = await bridge.start();
    bridge.setAdminPin("778899");
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const headers = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    // 1. Safe hardened defaults keep remote desktop disabled and approval required; mobile cannot toggle remoteControlRequireApproval
    assert.equal(orchestrator.getServerSettings().remoteDesktopEnabled, false);
    assert.equal(orchestrator.getServerSettings().remoteControlRequireApproval, true);
    orchestrator.updateServerSettings({
      remoteDesktopEnabled: true,
      remoteControlRequireApproval: false,
    });
    const toggleApprovalRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ remoteControlRequireApproval: true }),
    });
    assert.equal(toggleApprovalRes.status, 403);
    assert.equal(orchestrator.getServerSettings().remoteControlRequireApproval, false);

    // 2. Mobile CAN disable remoteDesktopEnabled as an emergency kill-switch, but CANNOT re-enable it remotely
    const killSwitchRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ remoteDesktopEnabled: false }),
    });
    assert.equal(killSwitchRes.status, 200);
    assert.equal(orchestrator.getServerSettings().remoteDesktopEnabled, false);

    const reEnableRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ remoteDesktopEnabled: true }),
    });
    assert.equal(reEnableRes.status, 403);
    assert.equal(orchestrator.getServerSettings().remoteDesktopEnabled, false);

    // 3. Re-enable & require approval directly on host Mac -> remote HTTP cannot turn approval off
    orchestrator.updateServerSettings({
      remoteDesktopEnabled: true,
      remoteControlRequireApproval: true,
    });
    const disableApprovalRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ remoteControlRequireApproval: false }),
    });
    assert.equal(disableApprovalRes.status, 403);
    assert.equal(orchestrator.getServerSettings().remoteControlRequireApproval, true);

    // 3b. With valid Remote Admin PIN on host Mac (mode: "local"), remote HTTP CAN enable Remote Desktop, toggle approval policy, and update Admin PIN
    const pinEnableRdRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: { ...headers, "X-SapBot-Admin-Pin": "778899" },
      body: JSON.stringify({ remoteDesktopEnabled: true, remoteControlRequireApproval: false }),
    });
    assert.equal(pinEnableRdRes.status, 200);
    assert.equal(orchestrator.getServerSettings().remoteDesktopEnabled, true);
    assert.equal(orchestrator.getServerSettings().remoteControlRequireApproval, false);

    const pinUpdateRes = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers: { ...headers, "X-SapBot-Admin-Pin": "778899" },
      body: JSON.stringify({ pin: "998877", currentPin: "778899" }),
    });
    assert.equal(pinUpdateRes.status, 200);

    // Restore PIN to 778899 and requireApproval = true for step 4
    const pinRestoreRes = await fetch(`${baseUrl}/api/admin/pin`, {
      method: "POST",
      headers: { ...headers, "X-SapBot-Admin-Pin": "998877" },
      body: JSON.stringify({ pin: "778899", currentPin: "998877" }),
    });
    assert.equal(pinRestoreRes.status, 200);
    const pinRestoreApprovalRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: { ...headers, "X-SapBot-Admin-Pin": "778899" },
      body: JSON.stringify({ remoteControlRequireApproval: true }),
    });
    assert.equal(pinRestoreApprovalRes.status, 200);
    assert.equal(orchestrator.getServerSettings().remoteControlRequireApproval, true);

    // 4. Remote session creation triggers a pending remote_desktop interaction; HTTP resolve is blocked (403), host resolve succeeds
    const rdPendingPromise = new Promise<InteractionRequest>((resolve) => {
      const unsub = orchestrator.subscribe((ev) => {
        if (
          ev.type === "interaction.requested" &&
          ev.interaction.kind === "permission" &&
          ev.interaction.toolName === "remote_desktop"
        ) {
          unsub();
          resolve(ev.interaction);
        }
      });
    });

    const sessionReqPromise = fetch(`${baseUrl}/api/remote-desktop/sessions`, {
      method: "POST",
      headers: { ...headers, "X-SapBot-Admin-Pin": "778899" },
      body: JSON.stringify({ clientName: "Coffee Shop iPhone" }),
    });

    const rdInteraction = await rdPendingPromise;
    const remoteResolveRes = await fetch(`${baseUrl}/api/interactions/resolve`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        interactionId: rdInteraction.id,
        approved: true,
      }),
    });
    assert.equal(remoteResolveRes.status, 403);

    // Host Mac Desktop IPC approves it
    orchestrator.resolveInteraction({
      interactionId: rdInteraction.id,
      approved: true,
    });
    const sessionRes = await sessionReqPromise;
    assert.equal(sessionRes.status, 201);

    // 5. Normal agent tool permission interactions CAN still be resolved from paired mobile
    const agentPermPromise = orchestrator.interactions.requestPermission({
      agentId: agent.id,
      threadId: agent.activeThreadId ?? "t-1",
      messageId: "m-1",
      toolName: "run_command",
      actionSummary: "Run ls",
      details: "{}",
      allowAlways: false,
    });
    const normalPending = orchestrator
      .listInteractions(agent.id)
      .find((i) => i.kind === "permission" && i.toolName === "run_command");
    assert.ok(normalPending);

    const mobileApproveRes = await fetch(`${baseUrl}/api/interactions/resolve`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        interactionId: normalPending.id,
        approved: true,
      }),
    });
    assert.equal(mobileApproveRes.status, 200);
    const permOutcome = await agentPermPromise;
    assert.equal(permOutcome.approved, true);
  });

  it("enforces D1 permissionMode gating and V1 Vault/internal env scoping on run_command", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-sec-d-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    cleanups.push(() => db.close());
    const agentDataDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    cleanups.push(() => agentDataDb.close());
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const mcpManager = new McpManager();

    const promptedTools: Array<{ agentId: string; toolName: string }> = [];
    let nextApproval = true;
    const interactions = new InteractionManager((ev) => {
      if (ev.type === "interaction.requested" && ev.interaction.kind === "permission") {
        promptedTools.push({
          agentId: ev.interaction.agentId,
          toolName: ev.interaction.toolName ?? "",
        });
        queueMicrotask(() => {
          interactions.resolve({
            interactionId: ev.interaction.id,
            approved: nextApproval,
            alwaysAllow: false,
          });
        });
      }
    });

    const engine = new SapBotToolEngine({
      db,
      agentDataDb,
      workspaceManager,
      mcpManager,
      interactions,
      computerUse: new ComputerUseController(),
      getBrowserHandler: () => undefined,
      createAgent: (input) =>
        db.createAgent({
          ...input,
          model: input.model ?? "gpt-4o",
          workspacePath: input.workspacePath ?? dir,
        }).agent,
      updateAgent: (input) => db.updateAgent(input),
      sendChannelMessage: async (input) => ({
        id: "msg-ch-1",
        channelId: input.channelId,
        senderType: input.senderType,
        senderId: input.senderId,
        senderName: input.senderName,
        content: input.content,
        replyToId: null,
        mentions: [],
        reactions: {},
        attachments: [],
        createdAt: new Date().toISOString(),
      }),
      sendAgentMail: async () => {
        throw new Error("unused");
      },
      runWorkflow: async () => {
        throw new Error("unused");
      },
      runRoutineNow: async () => null,
      getServerSettings: () => db.getServerSettings(),
    });

    // Store a Vault API secret + simulate internal SapBot env vars in process.env
    db.createVaultItem({
      label: "api-key:StripeTest",
      username: "SECRET_STRIPE_TEST",
      secret: "sk_live_mock_98765",
      domain: "api-key",
      notes: "ENV=SECRET_STRIPE_TEST",
    });

    const prevVaultKey = process.env.SAPBOT_VAULT_KEY;
    process.env.SAPBOT_VAULT_KEY = "internal-master-secret";
    cleanups.push(() => {
      if (prevVaultKey === undefined) delete process.env.SAPBOT_VAULT_KEY;
      else process.env.SAPBOT_VAULT_KEY = prevVaultKey;
    });

    const wsAgent = db.createAgent({
      name: "Workspace Agent",
      role: "Builder",
      accent: "sky",
      systemPrompt: "",
      providerId: "openai",
      model: "gpt-4o",
      permissionMode: "workspace-only",
      workspacePath: workspaceManager.ensureAgentWorkspace("ws-agent", "agent-ws"),
    }).agent;

    const askAgent = db.createAgent({
      name: "Ask Agent",
      role: "Reviewer",
      accent: "amber",
      systemPrompt: "",
      providerId: "openai",
      model: "gpt-4o",
      permissionMode: "ask",
      workspacePath: workspaceManager.ensureAgentWorkspace("ask-agent", "agent-ask"),
    }).agent;

    const fullAgent = db.createAgent({
      name: "Full Agent",
      role: "Admin",
      accent: "emerald",
      systemPrompt: "",
      providerId: "openai",
      model: "gpt-4o",
      permissionMode: "full-access",
      workspacePath: workspaceManager.ensureAgentWorkspace("full-agent", "agent-full"),
    }).agent;

    const makeCtx = (agent: typeof wsAgent) => ({
      agent,
      threadId: "t-sec",
      messageId: "m-sec",
      signal: new AbortController().signal,
      serverSettings: db.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    });

    // D1: workspace-only auto-allows in-workspace write_file without prompt, but prompts on exec & external
    const wsWrite = await engine.executeTool(
      "write_file",
      { path: "hello.txt", content: "ok" },
      makeCtx(wsAgent),
    );
    assert.equal(wsWrite.isError, false);
    assert.equal(promptedTools.length, 0);

    // Pure read-only shell inspection runs without prompt in workspace-only
    const wsReadShell = await engine.executeTool("run_command", { command: "echo ro-ok" }, makeCtx(wsAgent));
    assert.equal(wsReadShell.isError, false);
    assert.equal(promptedTools.length, 0);

    nextApproval = false;
    const wsExecDenied = await engine.executeTool(
      "run_command",
      { command: "touch blocked.txt" },
      makeCtx(wsAgent),
    );
    assert.equal(wsExecDenied.isError, true);
    assert.match(wsExecDenied.content, /Permission denied/i);
    assert.deepEqual(promptedTools.at(-1), { agentId: wsAgent.id, toolName: "run_command" });

    const wsExternalDenied = await engine.executeTool(
      "send_to_channel",
      { channelId: "ch-1", content: "hi" },
      makeCtx(wsAgent),
    );
    assert.equal(wsExternalDenied.isError, true);
    assert.match(wsExternalDenied.content, /Permission denied/i);
    assert.deepEqual(promptedTools.at(-1), { agentId: wsAgent.id, toolName: "send_to_channel" });

    // D1: ask prompts on write_file too
    const askWriteDenied = await engine.executeTool(
      "write_file",
      { path: "ask.txt", content: "nope" },
      makeCtx(askAgent),
    );
    assert.equal(askWriteDenied.isError, true);
    assert.deepEqual(promptedTools.at(-1), { agentId: askAgent.id, toolName: "write_file" });

    // V1: Unit check on buildCommandProcessEnv + live run_command env check
    const wsEnv = buildCommandProcessEnv(wsAgent, db);
    assert.equal(wsEnv.SECRET_STRIPE_TEST, undefined);
    assert.equal(wsEnv.SAPBOT_VAULT_KEY, undefined);

    const askEnv = buildCommandProcessEnv(askAgent, db);
    assert.equal(askEnv.SECRET_STRIPE_TEST, undefined);
    assert.equal(askEnv.SAPBOT_VAULT_KEY, undefined);

    const fullEnv = buildCommandProcessEnv(fullAgent, db);
    assert.equal(fullEnv.SECRET_STRIPE_TEST, "sk_live_mock_98765");
    assert.equal(fullEnv.SAPBOT_VAULT_KEY, undefined);

    nextApproval = true;
    const printEnvCmd =
      process.platform === "win32"
        ? "echo %SECRET_STRIPE_TEST%|%SAPBOT_VAULT_KEY%"
        : 'printf "%s|%s" "$SECRET_STRIPE_TEST" "$SAPBOT_VAULT_KEY"';

    const wsCmdRes = await engine.executeTool("run_command", { command: printEnvCmd }, makeCtx(wsAgent));
    assert.equal(wsCmdRes.isError, false);
    assert.equal(wsCmdRes.content.includes("sk_live_mock_98765"), false);
    assert.equal(wsCmdRes.content.includes("internal-master-secret"), false);

    // full-access runs without prompting, receives Vault API env var inside process,
    // and redacts raw secret values if a command prints them back to STDOUT/STDERR
    const promptCountBeforeFull = promptedTools.length;
    const fullCmdRes = await engine.executeTool("run_command", { command: printEnvCmd }, makeCtx(fullAgent));
    assert.equal(fullCmdRes.isError, false);
    assert.equal(promptedTools.length, promptCountBeforeFull);
    assert.equal(fullCmdRes.content.includes("sk_live_mock_98765"), false);
    assert.equal(fullCmdRes.content.includes("[REDACTED]"), true);
    const verifyChildEnvCmd =
      process.platform === "win32"
        ? 'if "%SECRET_STRIPE_TEST%"=="sk_live_mock_98765" (echo VAULT_ENV_ACTIVE) else (echo MISSING)'
        : 'test "$SECRET_STRIPE_TEST" = "sk_live_mock_98765" && echo VAULT_ENV_ACTIVE';
    const fullVerifyRes = await engine.executeTool(
      "run_command",
      { command: verifyChildEnvCmd },
      makeCtx(fullAgent),
    );
    assert.equal(fullVerifyRes.isError, false);
    assert.equal(fullVerifyRes.content.includes("VAULT_ENV_ACTIVE"), true);
    assert.equal(fullCmdRes.content.includes("internal-master-secret"), false);
  });

  it("hardens AgentDataDatabase against CTE mutations, dangerous PRAGMAs, and quote/comment tricks (E1)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-sec-e-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const agentDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    cleanups.push(() => agentDb.close());

    agentDb.executeData(
      "agent-1",
      "CREATE TABLE metrics (id INTEGER PRIMARY KEY, score INTEGER, note TEXT); INSERT INTO metrics (score, note) VALUES (42, 'delete me not');",
    );

    // Block CTE write bypass attempts & dangerous pragmas
    assert.throws(() => agentDb.queryData("WITH x AS (SELECT 1) DELETE FROM metrics"), /SELECT|read-only/i);
    assert.throws(
      () => agentDb.queryData("WITH x AS (SELECT 1) INSERT INTO metrics (score) VALUES (999)"),
      /SELECT|read-only/i,
    );
    assert.throws(
      () => agentDb.queryData("WITH x AS (SELECT 1) UPDATE metrics SET score = 0"),
      /SELECT|read-only/i,
    );
    assert.throws(() => agentDb.queryData("PRAGMA writable_schema = ON"), /Disallowed SQLite pragma/i);
    assert.throws(() => agentDb.queryData("PRAGMA query_only = OFF"), /Disallowed SQLite pragma/i);
    assert.throws(() => agentDb.executeData("agent-1", "PRAGMA writable_schema = ON;"), /disallowed/i);

    // Allow legitimate CRLF comments, escaped '' quotes with ';', CTE SELECT, and metadata PRAGMA
    const commented = agentDb.queryData(
      "-- leading comment\r\n-- second comment\r\nSELECT score FROM metrics WHERE note LIKE '%delete%'",
    );
    assert.deepEqual(commented.rows, [{ score: 42 }]);

    const quoted = agentDb.queryData("SELECT 'escaped '' quote ; DELETE FROM metrics' AS text;");
    assert.deepEqual(quoted.rows, [{ text: "escaped ' quote ; DELETE FROM metrics" }]);

    const cteSelect = agentDb.queryData("WITH top AS (SELECT score FROM metrics) SELECT score FROM top");
    assert.deepEqual(cteSelect.rows, [{ score: 42 }]);

    const pragmaInfo = agentDb.queryData('PRAGMA table_info("metrics")');
    assert.ok(pragmaInfo.rows.some((r) => r.name === "score"));

    // Verify PRAGMA query_only is cleanly restored to OFF after queryData so writes still work
    const postWrite = agentDb.executeData(
      "agent-1",
      "INSERT INTO metrics (score, note) VALUES (77, 'after query');",
    );
    assert.equal(postWrite.changes, 1);

    const verifyRows = agentDb.queryData("SELECT score FROM metrics ORDER BY id ASC");
    assert.deepEqual(verifyRows.rows, [{ score: 42 }, { score: 77 }]);
  });
});
