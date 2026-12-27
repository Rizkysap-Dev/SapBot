import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { promisify } from "node:util";
import {
  DEFAULT_HOST_PERSONALITY,
  MAX_HOST_PERSONALITY_LENGTH,
  ServerSettingsSchema,
} from "@sapbot/contracts";
import { WebSocket } from "ws";
import { splitBridgeMessageChunks } from "./bridges/chunking.js";
import {
  isAllowedWhatsAppChat,
  isAllowedWhatsAppSender,
  MessagingBridgeManager,
} from "./bridges/messaging-bridge-manager.js";
import { McpManager, validateHttpMcpUrl } from "./mcp/mcp-manager.js";
import { classifyAcpPermission, extractAcpToolCallPaths } from "./providers/acp-driver.js";
import { buildAugmentedEnv } from "./providers/cli-discovery.js";
import { loadVisionImageAttachments } from "./providers/driver.js";
import { buildCodexMcpArgs, buildCodexMcpConfig } from "./providers/mcp-config-helper.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { importExternalCliSessions } from "./services/cli-importer.js";
import { ComputerUseController } from "./services/computer-use.js";
import { HostedSitesManager } from "./services/hosted-sites.js";
import { restoreInstanceBundle } from "./services/instance-transfer.js";
import { evaluateWorkflowCondition, generateRoutinesIcsCalendar } from "./services/workflow-runner.js";
import { SapBotDatabase } from "./storage/database.js";
import { AgentDataDatabase } from "./tools/agent-data-db.js";
import { SapBotToolEngine } from "./tools/builtin-tools.js";
import { InteractionManager } from "./tools/interaction-manager.js";
import { assertSafePublicUrlSync, isDisallowedIpAddress } from "./tools/network-security.js";
import { extractVaultApiEnv, resolveAuthorizedPath } from "./tools/tool-security.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const execFileAsync = promisify(execFile);

describe("Audit Remediation — Klaster 1 (Core Security)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  function makeEngine(
    db: SapBotDatabase,
    agentDataDb: AgentDataDatabase,
    workspaceManager: WorkspaceManager,
    defaultWs: string,
  ) {
    return new SapBotToolEngine({
      db,
      agentDataDb,
      workspaceManager,
      mcpManager: new McpManager(),
      interactions: new InteractionManager(() => {}),
      computerUse: new ComputerUseController(),
      getBrowserHandler: () => undefined,
      createAgent: (input) =>
        db.createAgent({
          ...input,
          model: input.model ?? "gpt-4o",
          workspacePath: input.workspacePath ?? defaultWs,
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
  }

  function makeCtx(
    db: SapBotDatabase,
    agent: ReturnType<SapBotDatabase["createAgent"]>["agent"],
    threadId: string,
  ) {
    return {
      agent,
      threadId,
      messageId: `m-${threadId}`,
      serverSettings: db.getServerSettings(),
      signal: new AbortController().signal,
      emitBlock: () => {},
      addAttachment: () => {},
    };
  }

  it("blocks dangling symlink escapes and isolates Shared/Data for non-full-access agents", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-k1-fs-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const dataDir = path.join(workspaceManager.sharedRoot, "Data");
    const agentDataDb = new AgentDataDatabase(path.join(dataDir, "agent-data.db"));
    cleanups.push(() => agentDataDb.close());
    await writeFile(path.join(dataDir, "secret-notes.txt"), "top-secret-db-token", "utf8");

    const wsDir = workspaceManager.ensureAgentWorkspace("ws-agent", "ws-agent-id");
    const fullDir = workspaceManager.ensureAgentWorkspace("full-agent", "full-agent-id");

    const { agent: wsAgent } = db.createAgent({
      name: "WS Agent",
      role: "Dev",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      workspacePath: wsDir,
      permissionMode: "workspace-only",
    });
    const { agent: fullAgent } = db.createAgent({
      name: "Full Agent",
      role: "Admin",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      workspacePath: fullDir,
      permissionMode: "full-access",
    });

    // Dangling symlink inside workspace pointing outside workspace must be rejected
    const outsideNonExistent = path.join(dir, "outside-dir", "new-file.txt");
    const danglingLink = path.join(wsAgent.workspacePath, "escape-link");
    await symlink(outsideNonExistent, danglingLink);

    assert.throws(
      () => resolveAuthorizedPath(wsAgent, workspaceManager.sharedRoot, "escape-link", "write"),
      /Access denied/i,
    );
    assert.throws(
      () => resolveAuthorizedPath(wsAgent, workspaceManager.sharedRoot, "escape-link/sub.txt", "write"),
      /Access denied/i,
    );

    // Direct and search access to Shared/Data must be blocked for workspace-only agent
    const engine = makeEngine(db, agentDataDb, workspaceManager, dir);
    const ctxWs = makeCtx(db, wsAgent, "t-1");
    const ctxFull = makeCtx(db, fullAgent, "t-2");

    const readRes = await engine.executeTool(
      "read_file",
      { path: path.join(dataDir, "secret-notes.txt") },
      ctxWs,
    );
    assert.equal(readRes.isError, true);
    assert.match(readRes.content, /protected internal SapBot data/i);

    const listRes = await engine.executeTool("list_files", { path: workspaceManager.sharedRoot }, ctxWs);
    assert.equal(listRes.isError, false);
    assert.equal(listRes.content.includes("Data"), false);

    const grepRes = await engine.executeTool(
      "grep_search",
      { pattern: "top-secret-db-token", path: workspaceManager.sharedRoot },
      ctxWs,
    );
    assert.equal(grepRes.isError, false);
    assert.equal(grepRes.content.includes("top-secret-db-token"), false);

    // Full-access agent still retains access to Shared/Data if needed
    const fullReadRes = await engine.executeTool(
      "read_file",
      { path: path.join(dataDir, "secret-notes.txt") },
      ctxFull,
    );
    assert.equal(fullReadRes.isError, false);
    assert.equal(fullReadRes.content, "top-secret-db-token");
  });

  it("blocks CTE/spaced-schema/DROP INDEX ownership bypasses in AgentDataDatabase", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-k1-sql-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const agentDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    cleanups.push(() => agentDb.close());

    agentDb.executeData(
      "agent-alpha",
      "CREATE TABLE secrets (id INTEGER PRIMARY KEY, val TEXT); CREATE INDEX idx_secrets_val ON secrets(val); INSERT INTO secrets (val) VALUES ('alpha-secret');",
    );

    // CTE prefixes before DML must still check ownership
    assert.throws(
      () => agentDb.executeData("agent-beta", "WITH x AS (SELECT 1) DELETE FROM secrets;"),
      /owned by another agent/i,
    );
    assert.throws(
      () =>
        agentDb.executeData("agent-beta", "WITH RECURSIVE x AS (SELECT 1) UPDATE secrets SET val = 'pwned';"),
      /owned by another agent/i,
    );
    assert.throws(
      () =>
        agentDb.executeData(
          "agent-beta",
          "WITH x AS (SELECT 'evil') INSERT INTO secrets (val) SELECT * FROM x;",
        ),
      /owned by another agent/i,
    );

    // Whitespace around schema dot must not bypass ownership
    assert.throws(
      () => agentDb.executeData("agent-beta", "DELETE FROM main . secrets;"),
      /owned by another agent/i,
    );
    assert.throws(
      () => agentDb.executeData("agent-beta", 'UPDATE "main" . "secrets" SET val = \'x\';'),
      /owned by another agent/i,
    );

    // DROP INDEX on another agent's table must be blocked
    assert.throws(
      () => agentDb.executeData("agent-beta", "DROP INDEX idx_secrets_val;"),
      /owned by another agent/i,
    );

    // Renaming to protected table or unknown DDL is blocked
    assert.throws(
      () => agentDb.executeData("agent-alpha", "ALTER TABLE secrets RENAME TO _sapbot_table_meta;"),
      /protected/i,
    );

    // Owner CAN legitimately use CTE DML and DROP INDEX on their own table
    agentDb.executeData(
      "agent-alpha",
      "WITH row_src AS (SELECT 'second' AS v) INSERT INTO secrets (val) SELECT v FROM row_src;",
    );
    agentDb.executeData("agent-alpha", "DROP INDEX idx_secrets_val;");
    const rows = agentDb.queryData("SELECT val FROM secrets ORDER BY id ASC");
    assert.deepEqual(rows.rows, [{ val: "alpha-secret" }, { val: "second" }]);
  });

  it("enforces Vault allowedAgentIds across tools and fails closed when OS key protector is unavailable", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-k1-vault-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const agentDataDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    cleanups.push(() => agentDataDb.close());

    const { agent: allowedAgent } = db.createAgent({
      name: "Allowed Agent",
      role: "Ops",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      workspacePath: workspaceManager.ensureAgentWorkspace("allowed-agent", "allowed-agent-id"),
      permissionMode: "full-access",
    });
    const { agent: otherAgent } = db.createAgent({
      name: "Other Agent",
      role: "Ops",
      accent: "amber",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      workspacePath: workspaceManager.ensureAgentWorkspace("other-agent", "other-agent-id"),
      permissionMode: "full-access",
    });

    const restricted = db.createVaultItem({
      label: "api-key:RestrictedKey",
      itemType: "api-key",
      username: "RESTRICTED_SECRET",
      secret: "sk-restricted-123",
      totpSecret: "JBSWY3DPEHPK3PXP",
      domain: "api-key",
      notes: "ENV=RESTRICTED_SECRET",
      allowedAgentIds: [allowedAgent.id],
    });

    const engine = makeEngine(db, agentDataDb, workspaceManager, dir);
    const ctxAllowed = makeCtx(db, allowedAgent, "t-a");
    const ctxOther = makeCtx(db, otherAgent, "t-b");

    const otherList = await engine.executeTool("list_api_keys", {}, ctxOther);
    assert.equal(otherList.isError, false);
    assert.equal(otherList.content.includes(restricted.id), false);

    const otherLookup = await engine.executeTool("vault_lookup", { domain: "api-key" }, ctxOther);
    assert.equal(otherLookup.isError, false);
    assert.equal(otherLookup.content.includes(restricted.id), false);

    const otherTotp = await engine.executeTool("get_vault_totp", { vaultItemId: restricted.id }, ctxOther);
    assert.equal(otherTotp.isError, true);
    assert.match(otherTotp.content, /not authorized/i);

    const allowedList = await engine.executeTool("list_api_keys", {}, ctxAllowed);
    assert.equal(allowedList.isError, false);
    assert.equal(allowedList.content.includes(restricted.id), true);

    const allowedTotp = await engine.executeTool(
      "get_vault_totp",
      { vaultItemId: restricted.id },
      ctxAllowed,
    );
    assert.equal(allowedTotp.isError, false);

    assert.equal(extractVaultApiEnv(db, otherAgent.id).RESTRICTED_SECRET, undefined);
    assert.equal(extractVaultApiEnv(db, allowedAgent.id).RESTRICTED_SECRET, "sk-restricted-123");

    // Fail closed when sealed key exists in settings but protector is unavailable
    let protectorUp = true;
    const sealedDbPath = path.join(dir, "sealed.db");
    const sealedDb1 = new SapBotDatabase(sealedDbPath, {
      vaultKeyProtector: {
        isAvailable: () => protectorUp,
        protect: (buf) => buf.toString("base64"),
        unprotect: (val) => Buffer.from(val, "base64"),
      },
    });
    sealedDb1.createVaultItem({
      label: "SealedSecret",
      username: "admin",
      domain: "login",
      notes: "",
      secret: "super-secret-value",
    });
    sealedDb1.close();

    protectorUp = false;
    const sealedDb2 = new SapBotDatabase(sealedDbPath, {
      vaultKeyProtector: {
        isAvailable: () => protectorUp,
        protect: (buf) => buf.toString("base64"),
        unprotect: (val) => Buffer.from(val, "base64"),
      },
    });
    cleanups.push(() => sealedDb2.close());
    assert.throws(
      () =>
        sealedDb2.createVaultItem({
          label: "Another",
          username: "admin",
          domain: "login",
          notes: "",
          secret: "should-not-overwrite",
        }),
      /unavailable/i,
    );
  });

  it("blocks expanded/mapped/6to4/Teredo/NAT64 IPv6 SSRF addresses while permitting public IPv6", () => {
    const blocked = [
      "::7f00:1",
      "0:0:0:0:0:ffff:7f00:1",
      "::ffff:a9fe:a9fe",
      "2002:7f00:1::",
      "2002:a9fe:a9fe::1",
      "2001::1",
      "100::1",
      "64:ff9b::127.0.0.1",
      "64:ff9b:1::1",
      "fe80::1",
      "fc00::1",
    ];
    for (const addr of blocked) {
      assert.equal(isDisallowedIpAddress(addr), true, `Expected ${addr} to be blocked`);
      assert.throws(() => assertSafePublicUrlSync(`http://[${addr}]/`), /Refusing private\/local/i);
    }
    assert.equal(isDisallowedIpAddress("fe80::1%en0"), true);

    const allowed = ["2606:4700:4700::1111", "2001:4860:4860::8888", "2002:5db8:d822::1"];
    for (const addr of allowed) {
      assert.equal(isDisallowedIpAddress(addr), false, `Expected ${addr} to be allowed`);
    }
  });

  it("keeps Codex MCP secrets out of CLI argv and strips host secrets from restricted env", () => {
    const mcpCfg = buildCodexMcpConfig([
      {
        name: "sapbot",
        transport: "stdio",
        command: "node",
        args: ["proxy.mjs"],
        env: {
          SAPBOT_MCP_TOKEN: "super-secret-mcp-token",
          SAPBOT_MCP_URL: "http://127.0.0.1:9999/mcp",
        },
      },
    ]);

    assert.equal(
      mcpCfg.args.some((a) => a.includes("super-secret-mcp-token")),
      false,
    );
    assert.equal(
      mcpCfg.args.some((a) => a.includes("env_vars=")),
      true,
    );
    assert.equal(mcpCfg.extraEnv.SAPBOT_MCP_TOKEN, "super-secret-mcp-token");
    assert.deepEqual(
      buildCodexMcpArgs([
        {
          name: "sapbot",
          transport: "stdio",
          command: "node",
          args: ["proxy.mjs"],
          env: { SAPBOT_MCP_TOKEN: "secret" },
        },
      ]).some((a) => a.includes("secret")),
      false,
    );

    const prevGithub = process.env.GITHUB_TOKEN;
    const prevAws = process.env.AWS_SECRET_ACCESS_KEY;
    const prevVault = process.env.SAPBOT_VAULT_KEY;
    process.env.GITHUB_TOKEN = "ghp_host_secret";
    process.env.AWS_SECRET_ACCESS_KEY = "aws_host_secret";
    process.env.SAPBOT_VAULT_KEY = "internal_vault_secret";
    cleanups.push(() => {
      if (prevGithub === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevGithub;
      if (prevAws === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
      else process.env.AWS_SECRET_ACCESS_KEY = prevAws;
      if (prevVault === undefined) delete process.env.SAPBOT_VAULT_KEY;
      else process.env.SAPBOT_VAULT_KEY = prevVault;
    });

    const restrictedEnv = buildAugmentedEnv(
      { OPENAI_API_KEY: "explicit-agent-key" },
      { stripHostSecrets: true },
    );
    assert.equal(restrictedEnv.GITHUB_TOKEN, undefined);
    assert.equal(restrictedEnv.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(restrictedEnv.SAPBOT_VAULT_KEY, undefined);
    assert.equal(restrictedEnv.OPENAI_API_KEY, "explicit-agent-key");
    assert.ok(restrictedEnv.PATH && restrictedEnv.PATH.length > 0);
  });

  it("blocks cross-agent SQL secondary table reads, enforces skill path exclusions, and cleans up auth flows on dispose", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-k1-extra-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const agentDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    cleanups.push(() => agentDb.close());
    agentDb.executeData("agent-a", "CREATE TABLE private_keys (id INTEGER PRIMARY KEY, secret TEXT);");
    agentDb.executeData("agent-a", "INSERT INTO private_keys (secret) VALUES ('top-secret');");
    agentDb.executeData("agent-b", "CREATE TABLE dump_tbl (secret TEXT);");

    // Cross-agent secondary reads inside INSERT ... SELECT, CTE, and UPDATE subquery must be blocked
    assert.throws(
      () => agentDb.executeData("agent-b", "INSERT INTO dump_tbl (secret) SELECT secret FROM private_keys;"),
      /owned by another agent/i,
    );
    assert.throws(
      () =>
        agentDb.executeData(
          "agent-b",
          "WITH stolen AS (SELECT secret FROM private_keys) INSERT INTO dump_tbl (secret) SELECT secret FROM stolen;",
        ),
      /owned by another agent/i,
    );
    assert.throws(
      () => agentDb.executeData("agent-b", "CREATE TABLE exfil_copy AS SELECT secret FROM private_keys;"),
      /owned by another agent/i,
    );

    // Skill tools enforce resolveAuthorizedPath (including excludedFolders)
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    cleanups.push(() => db.close());
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const wsDir = ws.ensureAgentWorkspace("skill-agent", "skill-agent-id");
    const excludedSkillsDir = path.join(wsDir, ".sapbot", "skills");
    const { agent: restrictedSkillAgent } = db.createAgent({
      name: "Restricted Skill Agent",
      role: "Dev",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      workspacePath: wsDir,
      permissionMode: "workspace-only",
      excludedFolders: [excludedSkillsDir],
    });
    const engine = makeEngine(db, agentDb, ws, dir);
    const skillRes = await engine.executeTool(
      "create_skill",
      { name: "Blocked Skill", content: "# Hello", scope: "agent" },
      makeCtx(db, restrictedSkillAgent, "t-skill"),
    );
    assert.equal(skillRes.isError, true);
    assert.match(skillRes.content, /excluded folder/i);

    const { ProviderAuthFlowManager } = await import("./providers/provider-auth-flow.js");
    const mockBinDir = path.join(dir, "bin");
    await mkdir(mockBinDir, { recursive: true });
    const mockCodex = path.join(mockBinDir, "codex");
    await writeFile(
      mockCodex,
      "#!/bin/sh\necho 'Open https://auth.example.com/authorize?redirect_uri=http://localhost:1455/callback'\nsleep 30\n",
      { mode: 0o755 },
    );
    const prevPath = process.env.PATH;
    process.env.PATH = `${mockBinDir}:${prevPath ?? ""}`;
    try {
      const flows = new ProviderAuthFlowManager();
      const res = await flows.startSignInFlow("codex", "browser", { openBrowser: false });
      assert.equal(res.ok, true);
      flows.dispose();
      const state = flows.getFlowState("codex");
      assert.equal(state?.phase, "cancelled");
    } finally {
      if (prevPath === undefined) delete process.env.PATH;
      else process.env.PATH = prevPath;
    }
  });
});

describe("Audit Remediation — Klaster 2 (HostBridgeServer, Admin PIN, Pause & Containment)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function startBridge() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-k2-bridge-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    const baseUrl = `http://127.0.0.1:${info.port}`;
    const authHeaders = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    return { dir, db, workspaceManager, orchestrator, bridge, info, baseUrl, authHeaders };
  }

  it("supports Pause/Resume kill-switch while keeping /health and /webhooks operational", async () => {
    const { bridge, orchestrator, info, baseUrl, authHeaders } = await startBridge();

    const wsCloseCodePromise = new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("Expected 4002 close on pause"));
      }, 4000);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "auth", token: info.token }));
      });
      ws.on("message", (raw) => {
        if (raw.toString("utf8").includes("auth.ok")) {
          bridge.setPaused(true);
        }
      });
      ws.on("close", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.equal(await wsCloseCodePromise, 4002);
    assert.equal(bridge.isPaused(), true);

    const pausedApiRes = await fetch(`${baseUrl}/api/agents`, { headers: authHeaders });
    assert.equal(pausedApiRes.status, 503);

    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as { ok: boolean; paused: boolean };
    assert.equal(healthBody.paused, true);

    const agent = orchestrator.createAgent({
      name: "Webhook Target",
      role: "Ops",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const webhook = orchestrator.createWebhook({
      name: "Test Hook",
      slug: "test-pause-hook",
      targetType: "agent",
      targetId: agent.id,
      promptTemplate: "Event: {{payload}}",
      secret: "hook-secret-1234",
      enabled: true,
    });
    const hookRes = await fetch(`${baseUrl}/webhooks/${webhook.slug}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-sapbot-secret": "hook-secret-1234" },
      body: JSON.stringify({ ping: true }),
    });
    assert.equal(hookRes.status, 202);

    // Resume restores normal bridge HTTP access
    bridge.setPaused(false);
    const resumedRes = await fetch(`${baseUrl}/api/agents`, { headers: authHeaders });
    assert.equal(resumedRes.status, 200);

    // Remote HTTP pause/resume & token rotation require Admin PIN and never lock out admin resume
    bridge.setAdminPin("314159");
    const remotePauseDenied = await fetch(`${baseUrl}/api/bridge/pause`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(remotePauseDenied.status, 403);

    const remotePauseOk = await fetch(`${baseUrl}/api/bridge/pause`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "314159" },
      body: JSON.stringify({ paused: true }),
    });
    assert.equal(remotePauseOk.status, 200);
    assert.equal(bridge.isPaused(), true);

    const pausedInfoNoPin = await fetch(`${baseUrl}/api/info`, { headers: authHeaders });
    assert.equal(pausedInfoNoPin.status, 503);

    const pausedInfoWithPin = await fetch(`${baseUrl}/api/info`, {
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "314159" },
    });
    assert.equal(pausedInfoWithPin.status, 200);
    assert.equal(((await pausedInfoWithPin.json()) as { paused: boolean }).paused, true);

    const remoteResumeOk = await fetch(`${baseUrl}/api/bridge/pause`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "314159" },
      body: JSON.stringify({ paused: false }),
    });
    assert.equal(remoteResumeOk.status, 200);
    assert.equal(bridge.isPaused(), false);

    const rotateDenied = await fetch(`${baseUrl}/api/bridge/rotate-token`, {
      method: "POST",
      headers: authHeaders,
    });
    assert.equal(rotateDenied.status, 403);

    const rotateOk = await fetch(`${baseUrl}/api/bridge/rotate-token`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "314159" },
    });
    assert.equal(rotateOk.status, 200);
    const rotateBody = (await rotateOk.json()) as { rotated: boolean; token?: string };
    assert.equal(rotateBody.rotated, true);
    assert.ok(rotateBody.token && rotateBody.token !== info.token);
  });

  it("enforces Remote Admin PIN with rate-limiting for privilege escalation while keeping normal mobile edits frictionless", async () => {
    const { bridge, orchestrator, workspaceManager, baseUrl, authHeaders } = await startBridge();

    const safeAgent = orchestrator.createAgent({
      name: "Safe Mobile Bot",
      role: "Helper",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const statusBefore = await fetch(`${baseUrl}/api/admin/pin-status`, { headers: authHeaders });
    assert.equal(statusBefore.status, 200);
    assert.deepEqual(await statusBefore.json(), { configured: false });

    // Without PIN configured, full-access create & elevation & computerUse & /api/sites are blocked (403)
    const createFullBlocked = await fetch(`${baseUrl}/api/agents`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "Evil Full", permissionMode: "full-access" }),
    });
    assert.equal(createFullBlocked.status, 403);

    const elevateBlocked = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(safeAgent.id)}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ permissionMode: "full-access" }),
    });
    assert.equal(elevateBlocked.status, 403);

    const cuBlocked = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(safeAgent.id)}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ computerUse: true }),
    });
    assert.equal(cuBlocked.status, 403);

    // Normal non-privileged mobile operations succeed without PIN
    const createWsOk = await fetch(`${baseUrl}/api/agents`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "Mobile WS Bot", permissionMode: "workspace-only" }),
    });
    assert.equal(createWsOk.status, 201);

    const patchModelOk = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(safeAgent.id)}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ model: "gpt-4.1", chatColor: "#3B9EFF" }),
    });
    assert.equal(patchModelOk.status, 200);

    // Configure Admin PIN on host Mac
    bridge.setAdminPin("2468");
    const statusAfter = await fetch(`${baseUrl}/api/admin/pin-status`, { headers: authHeaders });
    assert.deepEqual(await statusAfter.json(), { configured: true });

    // Wrong PIN triggers 403 then 429 cooldown on 3rd failure
    for (let i = 1; i <= 2; i += 1) {
      const bad = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(safeAgent.id)}`, {
        method: "PATCH",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "0000" },
        body: JSON.stringify({ permissionMode: "full-access" }),
      });
      assert.equal(bad.status, 403);
    }
    const rateLimited = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(safeAgent.id)}`, {
      method: "PATCH",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "0000" },
      body: JSON.stringify({ permissionMode: "full-access" }),
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get("retry-after"));

    // Owner resetting PIN clears lockout; valid PIN authorizes creation, elevation, and workspace site
    bridge.setAdminPin("2468");
    const createFullOk = await fetch(`${baseUrl}/api/agents`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "2468" },
      body: JSON.stringify({ name: "Authorized Full Bot", permissionMode: "full-access" }),
    });
    assert.equal(createFullOk.status, 201);

    const elevateOk = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(safeAgent.id)}`, {
      method: "PATCH",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "2468" },
      body: JSON.stringify({ permissionMode: "full-access", computerUse: true }),
    });
    assert.equal(elevateOk.status, 200);

    // /api/sites validates directory containment inside workspace roots
    const badSiteRes = await fetch(`${baseUrl}/api/sites`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "2468" },
      body: JSON.stringify({
        name: "Host Etc",
        localPort: 18421,
        directoryPath: "/etc",
        autoStart: false,
      }),
    });
    assert.equal(badSiteRes.status, 403);

    await writeFile(path.join(workspaceManager.sharedRoot, "keep"), "ok", "utf8");
    const goodSiteDir = workspaceManager.sharedRoot;
    const goodSiteRes = await fetch(`${baseUrl}/api/sites`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "2468" },
      body: JSON.stringify({
        name: "Shared Site",
        localPort: 18422,
        directoryPath: goodSiteDir,
        autoStart: false,
      }),
    });
    assert.equal(goodSiteRes.status, 201);
  });

  it("enforces attachment containment, malformed URI rejection, first-frame WS auth, and RD capture error limit", async () => {
    const { orchestrator, bridge, info, baseUrl, authHeaders } = await startBridge();
    bridge.setAdminPin("665544");
    const agent = orchestrator.createAgent({
      name: "Bridge Guard Agent",
      role: "Dev",
      accent: "cyan",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    // Reject disallowed attachment path outside workspaces/uploads
    const badAttach = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(agent.id)}/messages`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        prompt: "Inspect secret",
        attachmentPaths: ["/etc/passwd"],
      }),
    });
    assert.equal(badAttach.status, 403);

    // Malformed URI encoding returns 400 cleanly instead of throwing
    const badParamRes = await fetch(`${baseUrl}/api/agents/%E0%A4%A`, { headers: authHeaders });
    assert.equal(badParamRes.status, 400);

    // First-frame auth on /ws without ?token=
    const wsOk = await new Promise<boolean>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("WS first-frame auth timeout"));
      }, 4000);
      let sawAuthOk = false;
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "auth", token: info.token }));
      });
      ws.on("message", (raw) => {
        const text = raw.toString("utf8");
        if (text.includes("auth.ok")) {
          sawAuthOk = true;
          ws.send("ping");
          return;
        }
        if (text === "pong" && sawAuthOk) {
          clearTimeout(timer);
          ws.close();
          resolve(true);
        }
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    assert.equal(wsOk, true);

    // Bad first-frame token closes with 4001
    const badWsCode = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("Expected 4001 close timeout"));
      }, 4000);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "auth", token: "wrong-token" }));
      });
      ws.on("close", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    assert.equal(badWsCode, 4001);

    // RD WebSocket unauthenticated upgrade without ticket/Bearer must be rejected before consuming slots
    await assert.rejects(
      () =>
        new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws/remote-desktop?fps=10`);
          ws.on("open", () => {
            ws.close();
            resolve();
          });
          ws.on("error", reject);
        }),
    );

    // RD WebSocket pre-authenticated upgrade + first-frame Admin PIN auth + closes with 4004 after consecutive capture errors
    orchestrator.updateServerSettings({
      remoteDesktopEnabled: true,
      remoteControlRequireApproval: false,
    });
    orchestrator.remoteDesktop.captureFrame = async () => {
      throw new Error("Simulated capture failure");
    };
    const rdErrorCloseCode = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws/remote-desktop?fps=10`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("Expected RD 4004 close timeout"));
      }, 5000);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "auth", token: info.token, adminPin: "665544" }));
      });
      ws.on("close", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    assert.equal(rdErrorCloseCode, 4004);
  });
});

describe("Audit Remediation — Klaster 3 (Runtime, Bridges, Database & Stability)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("enforces WhatsApp chat/sender containment and rejects oversized outbound media", async () => {
    assert.equal(isAllowedWhatsAppChat("628123456789", "628123456789:1@s.whatsapp.net"), true);
    assert.equal(isAllowedWhatsAppChat("628123456789", "628123456789@g.us"), false);
    assert.equal(isAllowedWhatsAppChat("1203630111222@g.us", "1203630111222@g.us"), true);
    assert.equal(isAllowedWhatsAppChat("1203630111222@g.us", "628123456789@s.whatsapp.net"), false);
    assert.equal(
      isAllowedWhatsAppSender(["628123456789"], "1203630111@g.us", "628123456789:2@s.whatsapp.net"),
      true,
    );
    assert.equal(isAllowedWhatsAppSender(["628123456789"], "628123456789@g.us"), false);

    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-bridge-cap-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const bigFile = path.join(dir, "huge.bin");
    const { truncate } = await import("node:fs/promises");
    await writeFile(bigFile, "");
    await truncate(bigFile, 26 * 1024 * 1024);

    const manager = new MessagingBridgeManager(
      () => [],
      async () => null,
      () => {},
      dir,
    );
    const out = await manager.sendOutbound(
      {
        id: "b1",
        name: "Discord Test",
        platform: "discord",
        targetType: "agent",
        targetId: "a1",
        botTokenHasValue: true,
        webhookUrl: null,
        allowedChatId: "12345",
        inboundMode: "gateway",
        qrDataUrl: null,
        connectedIdentity: null,
        allowedSenders: [],
        mediaEnabled: true,
        allowWorkflowTriggers: false,
        allowedWorkflowIds: [],
        enabled: true,
        status: "active",
        lastError: null,
        lastActivityAt: null,
        createdAt: new Date().toISOString(),
      },
      "discord-bot-token",
      "hello",
      "12345",
      [bigFile],
    );
    assert.equal(out.ok, false);
    assert.match(out.error ?? "", /25MB Discord limit/i);
  });

  it("downgrades imported bundle agents to workspace-only and computerUse=false", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-restore-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    cleanups.push(() => db.close());

    const result = restoreInstanceBundle(db, workspaceManager, {
      format: "sapbot-bundle-v1",
      version: 1,
      appVersion: "1.0.0",
      exportedAt: new Date().toISOString(),
      personalSettings: {},
      serverSettings: {},
      agents: [
        {
          id: "ext-1",
          name: "Untrusted Imported Bot",
          role: "Admin",
          accent: "sky",
          avatarShape: "bulat",
          chatColor: null,
          chatColorLight: null,
          providerId: "openai",
          model: "gpt-4o",
          systemPrompt: "hi",
          permissionMode: "full-access",
          computerUse: true,
          browserProfile: null,
        },
      ],
      mcpServers: [],
      promptTemplates: [],
      routines: [],
      workflows: [],
      skills: [],
    });

    assert.equal(result.importedAgents, 1);
    assert.match(result.summary, /workspace-only/i);
    const imported = db.listAgents().find((a) => a.name === "Untrusted Imported Bot");
    assert.ok(imported);
    assert.equal(imported.permissionMode, "workspace-only");
    assert.equal(imported.computerUse, false);
  });

  it("blocks sensitive hidden files in HostedSitesManager and cancels mid-start stopSite", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-site-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    await writeFile(path.join(dir, "index.html"), "<h1>OK</h1>", "utf8");
    await writeFile(path.join(dir, ".env"), "SECRET=123", "utf8");
    await writeFile(path.join(dir, "cert.pem"), "PRIVATE KEY", "utf8");
    await mkdir(path.join(dir, ".git"), { recursive: true });
    await writeFile(path.join(dir, ".git", "config"), "[core]", "utf8");
    await mkdir(path.join(dir, ".well-known"), { recursive: true });
    await writeFile(path.join(dir, ".well-known", "assetlinks.json"), "[]", "utf8");

    const manager = new HostedSitesManager();
    cleanups.push(() => manager.stopAll());

    const site = {
      id: "site-1",
      name: "Test Site",
      localPort: 0,
      directoryPath: dir,
      agentId: null,
      status: "stopped" as const,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await manager.startSite(site);
    const port = manager.getListeningPort(site.id);
    assert.ok(port && port > 0);

    const okRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(okRes.status, 200);
    const wkRes = await fetch(`http://127.0.0.1:${port}/.well-known/assetlinks.json`);
    assert.equal(wkRes.status, 200);

    for (const blockedPath of ["/.env", "/.git/config", "/cert.pem"]) {
      const deniedRes: Response = await fetch(`http://127.0.0.1:${port}${blockedPath}`);
      assert.equal(deniedRes.status, 403, `Expected 403 for ${blockedPath}`);
    }

    // Cancel mid-start
    const site2 = { ...site, id: "site-2", localPort: 0 };
    const startPromise = manager.startSite(site2);
    await manager.stopSite(site2.id);
    await assert.rejects(startPromise, /cancelled/i);
    assert.equal(manager.isRunning(site2.id), false);
  });

  it("recovers running workflow_runs on startup and branches/compacts >500 messages without truncation", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-db-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    cleanups.push(() => db.close());

    const wf = db.createWorkflow({ name: "Recovery WF", description: "", steps: [] });
    const run = db.createWorkflowRun(wf.id, "input", [
      {
        stepId: "s1",
        stepName: "Step 1",
        agentId: "agent-1",
        status: "completed",
        output: "done-1",
        startedAt: "2026-11-27T00:00:00.000Z",
        completedAt: "2026-11-27T00:00:01.000Z",
        sideEffectStatus: "confirmed",
      },
      {
        stepId: "s2",
        stepName: "Step 2",
        agentId: "agent-1",
        status: "running",
        output: "",
        startedAt: "2026-11-27T00:00:02.000Z",
        completedAt: null,
        sideEffectStatus: "uncertain",
      },
    ]);
    assert.equal(run.status, "running");

    db.recoverInterruptedState();
    const afterRecover = db.listWorkflowRuns(wf.id).find((r) => r.id === run.id);
    assert.equal(afterRecover?.status, "interrupted");
    assert.equal(afterRecover?.completedAt, null);
    assert.equal(afterRecover?.stepResults[0]?.status, "completed");
    assert.equal(afterRecover?.stepResults[1]?.status, "interrupted");
    assert.equal(afterRecover?.stepResults[1]?.sideEffectStatus, "uncertain");

    const agent = db.createAgent({
      name: "History Bot",
      role: "Dev",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
      workspacePath: dir,
    }).agent;
    const thread = db.createThread(agent.id, "Long Thread");
    const createdMsgs: string[] = [];
    for (let i = 0; i < 515; i += 1) {
      const m = db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: i % 2 === 0 ? "user" : "assistant",
        content: `msg-${i}`,
        status: "completed",
      });
      createdMsgs.push(m.id);
    }

    // Branch up to message index 10 (earlier than the last 500 messages)
    const branched = db.branchThread(thread.id, createdMsgs[10], "Early Branch");
    const branchedMsgs = db.listAllMessages(branched.id);
    assert.equal(branchedMsgs.length, 11);
    assert.equal(branchedMsgs[0]?.content, "msg-0");
    assert.equal(branchedMsgs[10]?.content, "msg-10");

    // Compact leaves exact keepRecentCount without leaving orphaned pre-500 messages
    db.compactThread(thread.id, 6);
    const remaining = db.listAllMessages(thread.id);
    assert.equal(remaining.length, 6);
    assert.equal(remaining[0]?.content, "msg-509");
  });

  it("guards workflow regex conditions and ICS intervals and dispatches channel webhooks", async () => {
    assert.equal(evaluateWorkflowCondition("regex:(a+)+b", "aaaaaaaaaaaaaac"), false);
    const ics = generateRoutinesIcsCalendar(
      [
        {
          id: "r1",
          agentId: "a1",
          name: "Invalid Interval",
          intervalMinutes: Number.NaN,
          cronExpression: null,
          prompt: "Check",
          enabled: true,
          catchUpMissed: true,
          lastRunAt: null,
          nextRunAt: null,
          quotaHoldUntil: null,
          missedRunCount: 0,
          lastStatus: null,
          lastOutputPreview: null,
          createdAt: new Date().toISOString(),
        },
      ],
      [],
    );
    assert.ok(!ics.includes("NaN"));
    assert.match(ics, /RRULE:FREQ=HOURLY;INTERVAL=1/);

    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-orch-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    const agent = orchestrator.createAgent({
      name: "WebhookResponder",
      role: "Ops",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const channel = orchestrator.createChannel({
      name: "alerts",
      topic: "Alerts",
      ownerAgentId: agent.id,
      memberAgentIds: [agent.id],
    });
    const hook = orchestrator.createWebhook({
      name: "Alert Hook",
      slug: "alert-ch-hook",
      targetType: "channel",
      targetId: channel.id,
      promptTemplate: "Alert: {{payload}}",
      secret: "ch-secret",
      enabled: true,
    });

    let dispatchedPrompt = "";
    orchestrator.runQuickPrompt = async (_agentId, prompt) => {
      dispatchedPrompt = prompt;
      return "Ack from WebhookResponder";
    };

    const res = await orchestrator.triggerWebhookBySlug(hook.slug, "ch-secret", "Disk 95%");
    assert.equal(res.ok, true);
    await new Promise((r) => setTimeout(r, 40));
    assert.match(dispatchedPrompt, /Disk 95%/);
    const chMsgs = orchestrator.listChannelMessages(channel.id, 10);
    assert.ok(chMsgs.some((m) => m.senderType === "agent" && m.content === "Ack from WebhookResponder"));
  });

  it("blocks sapbot.db and vault keys even in full-access, avoids http_headers in codex argv, inspects ACP paths, and loads vision attachments", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-b1-sec-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const sharedRoot = path.join(dir, "Shared");
    const dataDir = path.join(sharedRoot, "Data");
    await mkdir(dataDir, { recursive: true });
    await writeFile(path.join(dataDir, "sapbot.db"), "sqlite-secret", "utf8");
    await writeFile(path.join(dataDir, ".vault-key"), "vault-secret", "utf8");
    await writeFile(path.join(dataDir, "agent-data.db-wal"), "wal-secret", "utf8");
    await writeFile(path.join(dataDir, "normal-report.txt"), "ok", "utf8");

    const fullAccessAgent = {
      id: "full-1",
      name: "Full",
      role: "Ops",
      accent: "sky" as const,
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "full-access" as const,
      workspacePath: dir,
      allowedFolders: [],
      excludedFolders: [],
      computerUse: true,
      allowAutomation: true,
      maxTurnsPerHour: 0,
      pinned: false,
      hidden: false,
      muted: false,
      avatar: undefined,
      thinkingEffort: "medium" as const,
      memory: "",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    assert.throws(
      () =>
        resolveAuthorizedPath(fullAccessAgent as never, sharedRoot, path.join(dataDir, "sapbot.db"), "read"),
      /internal database or vault key/i,
    );
    assert.throws(
      () =>
        resolveAuthorizedPath(fullAccessAgent as never, sharedRoot, path.join(dataDir, ".vault-key"), "read"),
      /internal database or vault key/i,
    );
    assert.throws(
      () =>
        resolveAuthorizedPath(
          fullAccessAgent as never,
          sharedRoot,
          path.join(dataDir, "agent-data.db-wal"),
          "write",
        ),
      /internal database or vault key/i,
    );
    const allowedNormal = resolveAuthorizedPath(
      fullAccessAgent as never,
      sharedRoot,
      path.join(dataDir, "normal-report.txt"),
      "read",
    );
    assert.equal(allowedNormal.endsWith("normal-report.txt"), true);

    const mcpCfg = buildCodexMcpConfig([
      {
        name: "Remote API",
        transport: "http",
        url: "https://mcp.example.com/sse",
        headers: { Authorization: "Bearer super-secret-token" },
      },
    ]);
    const mcpArgs = mcpCfg.args;
    assert.equal(
      mcpArgs.some((arg) => arg.includes("super-secret-token")),
      false,
    );
    assert.equal(
      mcpArgs.some((arg) => arg.includes("env_http_headers")),
      true,
    );
    assert.equal(Object.values(mcpCfg.extraEnv).includes("Bearer super-secret-token"), true);

    const acpPaths = extractAcpToolCallPaths({
      toolName: "custom_patch",
      rawInput: { customNested: { scriptPath: "/etc/shadow", note: "read /var/log/system.log" } },
    });
    assert.equal(acpPaths.includes("/etc/shadow"), true);
    const wsAcpAgent = { ...fullAccessAgent, permissionMode: "workspace-only" as const };
    assert.equal(
      classifyAcpPermission(
        { kind: "read", rawInput: { path: path.join(dir, "sample.png") } },
        wsAcpAgent as never,
        sharedRoot,
      ),
      "allow",
    );
    assert.equal(
      classifyAcpPermission(
        { kind: "write", rawInput: { path: "/etc/passwd" } },
        wsAcpAgent as never,
        sharedRoot,
      ),
      "reject",
    );
    assert.equal(
      classifyAcpPermission(
        { kind: "read", rawInput: { path: path.join(dataDir, "sapbot.db") } },
        fullAccessAgent as never,
        sharedRoot,
      ),
      "reject",
    );

    const pngPath = path.join(dir, "sample.png");
    const svgPath = path.join(dir, "vector.svg");
    await writeFile(pngPath, Buffer.from("89504e470d0a1a0a", "hex"));
    await writeFile(svgPath, "<svg/>", "utf8");
    const loadedVision = loadVisionImageAttachments([
      { id: "v1", name: "sample.png", path: pngPath, mimeType: "image/png", sizeBytes: 8 },
      { id: "v2", name: "vector.svg", path: svgPath, mimeType: "image/svg+xml", sizeBytes: 6 },
    ]);
    assert.equal(loadedVision.length, 1);
    assert.equal(loadedVision[0]?.mimeType, "image/png");
    assert.equal(loadedVision[0]?.base64Data, Buffer.from("89504e470d0a1a0a", "hex").toString("base64"));
  });

  it("validates HTTP MCP hosts, deduplicates CLI session imports, and gates publish_site/create_routine in workspace-only mode", async () => {
    // 1. HTTP MCP URL validation blocks metadata, link-local, unspecified, and multicast hosts
    for (const blockedUrl of [
      "http://169.254.169.254/latest/meta-data/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://[::ffff:169.254.169.254]/latest/meta-data/",
      "http://[fe80::1]/mcp",
      "http://0.0.0.0:8080/mcp",
      "http://[::]:8080/mcp",
    ]) {
      assert.throws(() => validateHttpMcpUrl(blockedUrl), /Disallowed HTTP MCP host/i);
    }
    assert.equal(validateHttpMcpUrl("http://127.0.0.1:8080/mcp"), "http://127.0.0.1:8080/mcp");
    assert.equal(validateHttpMcpUrl("https://mcp.example.com/rpc"), "https://mcp.example.com/rpc");

    // 2. CLI importer deduplicates overlapping roots + repeated runs, and re-imports changed files
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-audit-rem-"));
    cleanups.push(async () => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const agentDataDb = new AgentDataDatabase(path.join(dir, "agent-data.db"));
    const sharedRoot = path.join(dir, "workspace");
    const ws = new WorkspaceManager(sharedRoot);
    cleanups.push(() => {
      db.close();
      agentDataDb.close();
    });

    const { agent, defaultThread } = db.createAgent({
      name: "Workspace Agent",
      role: "Tester",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
      workspacePath: ws.ensureAgentWorkspace("Workspace Agent", "ws-agent"),
    });
    const updatedAgent = db.updateAgent({ id: agent.id, allowAutomation: true });
    assert.ok(updatedAgent);

    const cliRoot = path.join(dir, "cli-root");
    const cliSub = path.join(cliRoot, "sessions");
    await mkdir(cliSub, { recursive: true });
    const transcriptFile = path.join(cliSub, "session-one.jsonl");
    await writeFile(
      transcriptFile,
      [
        JSON.stringify({ role: "user", content: "Hello CLI" }),
        JSON.stringify({ role: "assistant", content: "Hi from external CLI" }),
      ].join("\n"),
      "utf8",
    );

    const firstImport = await importExternalCliSessions(db, updatedAgent.id, 12, {
      roots: [cliSub, cliRoot],
    });
    assert.equal(firstImport.importedThreads, 1);
    assert.equal(firstImport.importedMessages, 2);

    const secondImport = await importExternalCliSessions(db, updatedAgent.id, 12, {
      roots: [cliSub, cliRoot],
    });
    assert.equal(secondImport.importedThreads, 0);
    assert.equal(secondImport.importedMessages, 0);

    await writeFile(
      transcriptFile,
      [
        JSON.stringify({ role: "user", content: "Hello CLI" }),
        JSON.stringify({ role: "assistant", content: "Updated response" }),
      ].join("\n"),
      "utf8",
    );
    const thirdImport = await importExternalCliSessions(db, updatedAgent.id, 12, {
      roots: [cliSub, cliRoot],
    });
    assert.equal(thirdImport.importedThreads, 1);

    // 3. create_routine and publish_site require explicit approval in workspace-only mode
    const promptedTools: string[] = [];
    const interactions = new InteractionManager((ev) => {
      if (ev.type === "interaction.requested" && ev.interaction.kind === "permission") {
        promptedTools.push(ev.interaction.toolName);
        interactions.resolve({ interactionId: ev.interaction.id, approved: false, alwaysAllow: false });
      }
    });
    const gatedEngine = new SapBotToolEngine({
      db,
      agentDataDb,
      workspaceManager: ws,
      mcpManager: new McpManager(),
      interactions,
      computerUse: new ComputerUseController(),
      getBrowserHandler: () => undefined,
      createAgent: (input) =>
        db.createAgent({
          ...input,
          model: input.model ?? "gpt-4o",
          workspacePath: input.workspacePath ?? updatedAgent.workspacePath,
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

    const siteDir = path.join(updatedAgent.workspacePath, "dist");
    await mkdir(siteDir, { recursive: true });
    await writeFile(path.join(siteDir, "index.html"), "<h1>Hi</h1>", "utf8");

    const ctx = {
      agent: updatedAgent,
      threadId: defaultThread.id,
      messageId: `m-${defaultThread.id}`,
      serverSettings: db.getServerSettings(),
      signal: new AbortController().signal,
      emitBlock: () => {},
      addAttachment: () => {},
    };
    const routineRes = await gatedEngine.executeTool(
      "create_routine",
      { name: "Daily Check", prompt: "Check logs", intervalMinutes: 60 },
      ctx,
    );
    assert.equal(routineRes.isError, true);
    assert.match(routineRes.content, /Permission denied/i);

    const publishRes = await gatedEngine.executeTool(
      "publish_site",
      { name: "Docs", directoryPath: "dist" },
      ctx,
    );
    assert.equal(publishRes.isError, true);
    assert.match(publishRes.content, /Permission denied/i);
    assert.deepEqual(promptedTools, ["create_routine", "publish_site"]);
  });

  it("sapbot-cli.mjs resolves token from SAPBOT_DB_PATH and calls /api/agents and /api/threads/:id/messages", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "sapbot-cli-test-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));

    const dbPath = path.join(tmpRoot, "sapbot.db");
    const db = new SapBotDatabase(dbPath);
    const workspaceManager = new WorkspaceManager(path.join(tmpRoot, "SapBot"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, port: 0, host: "127.0.0.1" });
    await bridge.start();
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const agent = orchestrator.createAgent({
      name: "CLI Test Agent",
      role: "Tester",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const thread = orchestrator.createThread(agent.id, "Main");
    const info = await bridge.getInfo();
    const cliPath = path.resolve(import.meta.dirname, "../../../bin/sapbot-cli.mjs");
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      SAPBOT_BRIDGE_URL: `http://127.0.0.1:${info.port}`,
      SAPBOT_DB_PATH: dbPath,
    };
    delete env.SAPBOT_BRIDGE_TOKEN;

    const { stdout: agentsStdout } = await execFileAsync(process.execPath, [cliPath, "agents", "list"], {
      env,
      timeout: 10_000,
    });
    const agentsJson = JSON.parse(agentsStdout) as { agents: Array<{ id: string; name: string }> };
    assert.equal(
      agentsJson.agents.some((a) => a.id === agent.id && a.name === "CLI Test Agent"),
      true,
    );

    const { stdout: msgsStdout } = await execFileAsync(
      process.execPath,
      [cliPath, "threads", "messages", thread.id],
      { env, timeout: 10_000 },
    );
    const msgsJson = JSON.parse(msgsStdout) as { messages: unknown[] };
    assert.equal(Array.isArray(msgsJson.messages), true);

    // Invalid --timeout value fails fast with non-zero exit
    let invalidTimeoutFailed = false;
    try {
      await execFileAsync(process.execPath, [cliPath, "agents", "send", agent.id, "--timeout", "abc", "hi"], {
        env,
        timeout: 10_000,
      });
    } catch {
      invalidTimeoutFailed = true;
    }
    assert.equal(invalidTimeoutFailed, true);
  });

  it("FTS5 skips streaming messages until completed, enforces fail-closed vault references, and cascades deletes cleanly", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "sapbot-klaster2-db-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(tmpRoot, "sapbot.db"));
    cleanups.push(() => db.close());

    const { agent: agentA, defaultThread: threadA } = db.createAgent({
      name: "Alpha",
      role: "Analyst",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
      workspacePath: path.join(tmpRoot, "ws-a"),
    });
    const { agent: agentB } = db.createAgent({
      name: "Beta",
      role: "Writer",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
      workspacePath: path.join(tmpRoot, "ws-b"),
    });

    // 1. Streaming messages are NOT indexed into FTS5 until finalized
    const streamingMsg = db.createMessage({
      threadId: threadA.id,
      agentId: agentA.id,
      role: "assistant",
      status: "streaming",
      content: "Ephemeral streamtokenalpha",
    });
    const beforeFinalize = db.searchMessagesFts(agentA.id, "streamtokenalpha");
    assert.equal(beforeFinalize.length, 0);

    db.updateMessage(streamingMsg.id, {
      status: "completed",
      content: "Finalized streamtokenalpha answer",
    });
    const afterFinalize = db.searchMessagesFts(agentA.id, "streamtokenalpha");
    assert.equal(afterFinalize.length, 1);
    assert.equal(afterFinalize[0]?.messageId, streamingMsg.id);

    // 2. Vault references fail closed on missing vault ID & enforce allowedAgentIds
    db.saveProviderCredential({ providerId: "openai", apiKey: "vault:nonexistent-id" });
    assert.equal(db.getProviderCredential("openai", agentA.id)?.apiKey, null);

    const scopedVault = db.createVaultItem({
      label: "Scoped OpenAI Key",
      itemType: "api-key",
      username: "key",
      secret: "sk-scoped-alpha-only",
      domain: "api.openai.com",
      notes: "",
      allowedAgentIds: [agentA.id],
    });
    db.saveProviderCredential({ providerId: "openai", apiKey: `vault:${scopedVault.id}` });
    assert.equal(db.getProviderCredential("openai", agentA.id)?.apiKey, "sk-scoped-alpha-only");
    assert.equal(db.getProviderCredential("openai", agentB.id)?.apiKey, null);

    const bridge = db.createMessagingBridge({
      platform: "telegram",
      name: "TG Scoped",
      targetType: "agent",
      targetId: agentA.id,
      botToken: `vault:${scopedVault.id}`,
      enabled: true,
    });
    assert.equal(db.listMessagingBridgesWithTokens()[0]?.botToken, "sk-scoped-alpha-only");

    // 3. Thread, routine, bridge, and agent delete cascades leave zero orphan transient rows
    const bridgeThread = db.getOrCreateBridgeChatThread({
      bridgeId: bridge.id,
      chatId: "chat-1",
      agentId: agentA.id,
      title: "TG Chat",
    });
    assert.equal(db.getBridgeChatThreadId(bridge.id, "chat-1"), bridgeThread.id);
    db.enqueueMessage({ agentId: agentA.id, threadId: threadA.id, prompt: "Queued msg", attachments: [] });
    const routine = db.createRoutine({
      agentId: agentA.id,
      name: "Morning Cron",
      prompt: "Check inbox",
      intervalMinutes: 60,
      cronExpression: "15 8 * * 1,3,5",
      enabled: true,
    });
    db.createRoutineFlowLink({
      routineId: routine.id,
      fromAgentId: agentA.id,
      toAgentId: agentB.id,
      instruction: "Forward summary",
    });
    db.createAgentWait({
      agentId: agentA.id,
      threadId: threadA.id,
      routineId: routine.id,
      requestText: "Wait reply",
      note: "",
    });

    assert.equal(db.deleteRoutine(routine.id), true);
    assert.equal(db.listRoutineFlowLinks(routine.id).length, 0);
    assert.equal(db.listAgentWaits(agentA.id).length, 0);

    assert.equal(db.deleteMessagingBridge(bridge.id), true);
    assert.equal(db.getBridgeChatThreadId(bridge.id, "chat-1"), null);

    assert.equal(db.deleteThread(threadA.id), true);
    assert.equal(db.listPendingQueue(agentA.id).length, 0);

    // 4. Cron ICS export uses cronExpression instead of defaulting everything to intervalMinutes
    const cronRoutine = db.createRoutine({
      agentId: agentA.id,
      name: "MWF Brief",
      prompt: "Summarize news",
      intervalMinutes: 60,
      cronExpression: "30 9 * * 1,3,5",
      enabled: true,
    });
    const ics = generateRoutinesIcsCalendar([cronRoutine], [agentA]);
    assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;BYHOUR=9;BYMINUTE=30/);
    assert.match(ics, /X-SAPBOT-CRON:30 9 \* \* 1\\,3\\,5/);
  });

  it("HostBridgeServer enforces Admin PIN on account/sign-in routes and serves FTS5 search & CRUD endpoints", async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "sapbot-klaster2-http-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(tmpRoot, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(tmpRoot, "SapBot"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, port: 0, host: "127.0.0.1" });
    await bridge.start();
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    bridge.setAdminPin("994411");
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const info = await bridge.getInfo();
    const baseUrl = `http://127.0.0.1:${info.port}`;
    const headers = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    // POST /api/accounts & POST /api/providers/sign-in require Admin PIN when configured
    const unauthAcct = await fetch(`${baseUrl}/api/accounts`, {
      method: "POST",
      headers,
      body: JSON.stringify({ providerId: "openai", label: "Work", authType: "api-key" }),
    });
    assert.equal(unauthAcct.status, 403);

    const authAcct = await fetch(`${baseUrl}/api/accounts`, {
      method: "POST",
      headers: { ...headers, "X-SapBot-Admin-Pin": "994411" },
      body: JSON.stringify({ providerId: "openai", label: "Work", authType: "api-key" }),
    });
    assert.equal(authAcct.status, 201);

    const agent = orchestrator.createAgent({
      name: "SearchBot",
      role: "QA",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const thread = orchestrator.createThread(agent.id, "Logs");
    const m1 = db.createMessage({
      threadId: thread.id,
      agentId: agent.id,
      role: "assistant",
      status: "completed",
      content: "Deploying canarybuildv9 to staging cluster",
    });
    orchestrator.createMemory({
      agentId: agent.id,
      content: "Staging kubeconfig lives in vault",
      tags: ["k8s"],
    });

    const searchMsgsRes = await fetch(
      `${baseUrl}/api/messages/search?q=canarybuildv9&agentId=${encodeURIComponent(agent.id)}`,
      { headers },
    );
    assert.equal(searchMsgsRes.status, 200);
    const searchMsgsJson = (await searchMsgsRes.json()) as { hits: Array<{ messageId: string }> };
    assert.equal(searchMsgsJson.hits[0]?.messageId, m1.id);

    const windowRes = await fetch(
      `${baseUrl}/api/threads/${encodeURIComponent(thread.id)}/messages/window?aroundMessageId=${encodeURIComponent(m1.id)}&before=1&after=1`,
      { headers },
    );
    assert.equal(windowRes.status, 200);
    const windowJson = (await windowRes.json()) as { messages: Array<{ id: string }> };
    assert.equal(windowJson.messages[0]?.id, m1.id);

    const memSearchRes = await fetch(
      `${baseUrl}/api/agents/${encodeURIComponent(agent.id)}/memories/search?q=kubeconfig`,
      { headers },
    );
    assert.equal(memSearchRes.status, 200);
    const memSearchJson = (await memSearchRes.json()) as { memories: Array<{ content: string }> };
    assert.equal(memSearchJson.memories.length, 1);

    // Routine & vault HTTP CRUD (mutations require Admin PIN)
    const routinePinFail = await fetch(`${baseUrl}/api/routines`, {
      method: "POST",
      headers,
      body: JSON.stringify({ agentId: agent.id, name: "Hourly", prompt: "Ping", intervalMinutes: 60 }),
    });
    assert.equal(routinePinFail.status, 403);

    const adminHeaders = { ...headers, "X-SapBot-Admin-Pin": "994411" };
    const routineRes = await fetch(`${baseUrl}/api/routines`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ agentId: agent.id, name: "Hourly", prompt: "Ping", intervalMinutes: 60 }),
    });
    assert.equal(routineRes.status, 201);
    const routineJson = (await routineRes.json()) as { routine: { id: string } };
    const delRoutineRes = await fetch(
      `${baseUrl}/api/routines/${encodeURIComponent(routineJson.routine.id)}`,
      {
        method: "DELETE",
        headers: adminHeaders,
      },
    );
    assert.equal(delRoutineRes.status, 200);

    const vaultPinFail = await fetch(`${baseUrl}/api/vault`, {
      method: "POST",
      headers,
      body: JSON.stringify({ label: "Token", secret: "sec-123" }),
    });
    assert.equal(vaultPinFail.status, 403);
  });

  it("Wave 2 regressions: fenced chunking, word-boundary @mentions, webhook replay & deleteMemory agentId", async () => {
    // 1. Bridge chunking preserves fenced code blocks across chunks
    const longCode = [
      "```typescript",
      ...Array.from({ length: 18 }, (_, i) => `const line${i} = ${i};`),
      "```",
    ].join("\n");
    const chunks = splitBridgeMessageChunks(longCode, 140);
    assert.ok(chunks.length >= 2);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= 140);
      const fenceCount = (chunk.match(/```/g) ?? []).length;
      assert.equal(fenceCount % 2, 0, `Unbalanced code fence in chunk:\n${chunk}`);
    }

    // 2. Word-boundary @mentions + deleteMemory emits actual agentId + webhook replay protection
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "sapbot-wave2-reg-"));
    cleanups.push(() => rm(tmpRoot, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(tmpRoot, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(tmpRoot, "SapBot"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    const alAgent = orchestrator.createAgent({
      name: "Al",
      role: "Helper",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const aliceAgent = orchestrator.createAgent({
      name: "Alice",
      role: "Lead",
      accent: "emerald",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const regexAgent = orchestrator.createAgent({
      name: "Bot (v1)",
      role: "QA",
      accent: "amber",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const ch = orchestrator.createChannel({
      name: "Mentions Room",
      topic: "Mentions",
      instructions: "",
      memberAgentIds: [],
    });
    const origRunQuickPrompt = orchestrator.runQuickPrompt.bind(orchestrator);
    orchestrator.runQuickPrompt = (async () => "") as typeof orchestrator.runQuickPrompt;
    const msg = await orchestrator.sendChannelMessage({
      channelId: ch.id,
      senderType: "user",
      senderId: "user-1",
      senderName: "Tester",
      content: "Hey @Alice and @Bot (v1), please review.",
      attachmentPaths: [],
    });
    orchestrator.runQuickPrompt = origRunQuickPrompt;
    assert.deepEqual(msg.mentions.sort(), [aliceAgent.id, regexAgent.id].sort());
    assert.equal(msg.mentions.includes(alAgent.id), false);

    // 3. deleteMemory emits exact agentId instead of "*"
    const emittedEvents: Array<{ type: string; agentId?: string }> = [];
    const mem = orchestrator.createMemory({
      agentId: aliceAgent.id,
      content: "Remember deployment freeze",
      tags: ["ops"],
    });
    const unsub = orchestrator.subscribe((ev) => {
      if (ev.type === "memory.updated") {
        emittedEvents.push({ type: ev.type, agentId: ev.agentId });
      }
    });
    assert.equal(orchestrator.deleteMemory(mem.id), true);
    unsub();
    assert.deepEqual(emittedEvents, [{ type: "memory.updated", agentId: aliceAgent.id }]);

    // 4. Webhook replay protection + workflow promptTemplate substitution
    let receivedWorkflowPrompt = "";
    const wf = orchestrator.createWorkflow({
      name: "Hook Flow",
      description: "",
      steps: [
        {
          id: "n1",
          name: "Step 1",
          agentId: aliceAgent.id,
          promptTemplate: "{{payload}}",
        },
      ],
      webhookSlug: "replay-wf",
    });
    const hook = orchestrator.createWebhook({
      name: "WF Hook",
      slug: "wf-replay-hook",
      secret: "wf-sec-999",
      targetType: "workflow",
      targetId: wf.id,
      promptTemplate: "Deploy event => {{payload}}",
      enabled: true,
    });
    // Stub runWorkflow so we verify promptTemplate forwarding & replay block without network calls
    const origRunWorkflow = orchestrator.runWorkflow.bind(orchestrator);
    orchestrator.runWorkflow = (async (workflowId: string, triggerPayload = "") => {
      receivedWorkflowPrompt = triggerPayload;
      return origRunWorkflow(workflowId, triggerPayload);
    }) as typeof orchestrator.runWorkflow;

    const { createHmac } = await import("node:crypto");
    const tsSec = String(Math.floor(Date.now() / 1000));
    const webhookBody = '{"sha":"abc123"}';
    const stdSig = `v1,${createHmac("sha256", "wf-sec-999").update(`msg_replay_001.${tsSec}.${webhookBody}`, "utf8").digest("base64")}`;

    const firstTrigger = await orchestrator.triggerWebhookBySlug(hook.slug, null, webhookBody, {
      rawBody: webhookBody,
      webhookId: "msg_replay_001",
      webhookTimestamp: tsSec,
      webhookSignature: stdSig,
    });
    assert.equal(firstTrigger.ok, true);
    assert.equal(receivedWorkflowPrompt, 'Deploy event => {"sha":"abc123"}');

    const replayTrigger = await orchestrator.triggerWebhookBySlug(hook.slug, null, webhookBody, {
      rawBody: webhookBody,
      webhookId: "msg_replay_001",
      webhookTimestamp: tsSec,
      webhookSignature: stdSig,
    });
    assert.equal(replayTrigger.ok, false);
    assert.match(replayTrigger.message ?? "", /duplicate|replay/i);
  });

  it("AUD-005 & Bagian A: safely marks interrupted workflow/routine runs, resumes from safe checkpoint without duplicate sends, requires confirmation for uncertain side effects, and guards hostPersonality", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-aud005-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    cleanups.push(() => db.close());
    const wm = new WorkspaceManager(path.join(dir, "Workspace"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm, routinePollMs: 0 });
    cleanups.push(() => orchestrator.dispose());

    // 1. Neutral default hostPersonality & max length schema validation
    const defaultSrv = db.getServerSettings();
    assert.equal(defaultSrv.hostPersonality, DEFAULT_HOST_PERSONALITY);
    assert.equal(defaultSrv.hostPersonality.includes("write clean production code"), false);
    assert.equal(MAX_HOST_PERSONALITY_LENGTH, 16_000);
    assert.throws(() => {
      ServerSettingsSchema.parse({ hostPersonality: "x".repeat(MAX_HOST_PERSONALITY_LENGTH + 1) });
    });

    const agent = orchestrator.createAgent({
      name: "Workflow Bot",
      role: "Ops",
      accent: "emerald",
      providerId: "openai",
      systemPrompt: "Follow ops steps.",
      permissionMode: "workspace-only",
    });

    const effectivePrompt = wm.buildEffectiveSystemPrompt(agent, [], [], {
      serverSettings: defaultSrv,
    });
    assert.equal(effectivePrompt.includes(DEFAULT_HOST_PERSONALITY), true);

    const channel = orchestrator.createChannel({
      name: "Alerts",
      topic: "Workflow alerts",
      instructions: "",
      memberAgentIds: [],
    });

    // 2. Routine running/dispatched status recovery on startup
    const routine = orchestrator.createRoutine({
      agentId: agent.id,
      name: "Daily Sync",
      prompt: "Run daily sync",
      intervalMinutes: 60,
      enabled: true,
    });
    db.markRoutineExecuted(routine.id, 60, "running", "Scheduled trigger");
    db.recoverInterruptedState();
    const recoveredRoutine = db.getRoutine(routine.id);
    assert.equal(recoveredRoutine?.lastStatus, "interrupted");
    assert.match(recoveredRoutine?.lastOutputPreview ?? "", /Interrupted when host stopped/i);

    // 3. Workflow interrupted mid-run with completed step + uncertain running step + approval + output
    const wf = orchestrator.createWorkflow({
      name: "Deploy Pipeline",
      description: "Test safe recovery",
      steps: [],
      nodes: [
        {
          id: "n-trigger",
          kind: "trigger",
          title: "Start",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 0,
          y: 0,
        },
        {
          id: "n-agent-1",
          kind: "agent",
          title: "Step 1 Analyze",
          agentId: agent.id,
          providerId: null,
          model: null,
          promptTemplate: "Analyze: {{input}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 200,
          y: 0,
        },
        {
          id: "n-agent-2",
          kind: "agent",
          title: "Step 2 Execute",
          agentId: agent.id,
          providerId: null,
          model: null,
          promptTemplate: "Execute: {{previous}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 400,
          y: 0,
        },
        {
          id: "n-approval",
          kind: "approval",
          title: "Owner Gate",
          agentId: agent.id,
          providerId: null,
          model: null,
          promptTemplate: "Approve {{previous}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 600,
          y: 0,
        },
        {
          id: "n-output",
          kind: "output",
          title: "Notify Channel",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "Final: {{previous}}",
          conditionExpr: "",
          outputTargetType: "channel",
          outputTargetId: channel.id,
          scheduleCron: null,
          x: 800,
          y: 0,
        },
      ],
      edges: [
        { id: "e1", fromNodeId: "n-trigger", toNodeId: "n-agent-1", branch: "always" },
        { id: "e2", fromNodeId: "n-agent-1", toNodeId: "n-agent-2", branch: "always" },
        { id: "e3", fromNodeId: "n-agent-2", toNodeId: "n-approval", branch: "always" },
        { id: "e4", fromNodeId: "n-approval", toNodeId: "n-output", branch: "always" },
      ],
    });

    // Simulate a run that finished trigger + n-agent-1, and crashed while n-agent-2 was running
    const crashedRun = db.createWorkflowRun(wf.id, "v1.2.0", [
      {
        stepId: "n-trigger",
        stepName: "Start",
        agentId: agent.id,
        status: "completed",
        output: "v1.2.0",
        startedAt: "2026-11-27T01:00:00.000Z",
        completedAt: "2026-11-27T01:00:01.000Z",
        sideEffectStatus: "none",
      },
      {
        stepId: "n-agent-1",
        stepName: "Step 1 Analyze",
        agentId: agent.id,
        status: "completed",
        output: "analysis-ok",
        startedAt: "2026-11-27T01:00:01.000Z",
        completedAt: "2026-11-27T01:00:02.000Z",
        sideEffectStatus: "confirmed",
      },
      {
        stepId: "n-agent-2",
        stepName: "Step 2 Execute",
        agentId: agent.id,
        status: "running",
        output: "",
        startedAt: "2026-11-27T01:00:02.000Z",
        completedAt: null,
        sideEffectStatus: "uncertain",
      },
      {
        stepId: "n-approval",
        stepName: "Owner Gate",
        agentId: agent.id,
        status: "pending",
        output: "",
        startedAt: null,
        completedAt: null,
      },
      {
        stepId: "n-output",
        stepName: "Notify Channel",
        agentId: agent.id,
        status: "pending",
        output: "",
        startedAt: null,
        completedAt: null,
      },
    ]);

    db.recoverInterruptedState();
    const afterCrash = db.getWorkflowRun(crashedRun.id);
    assert.equal(afterCrash?.status, "interrupted");
    assert.equal(afterCrash?.stepResults[1]?.status, "completed");
    assert.equal(afterCrash?.stepResults[2]?.status, "interrupted");
    assert.equal(afterCrash?.stepResults[2]?.sideEffectStatus, "uncertain");

    // Attempting to resume without confirming uncertain step n-agent-2 must be rejected
    await assert.rejects(
      () => orchestrator.resumeWorkflowRun(crashedRun.id, { confirmUncertainSideEffects: false }),
      /uncertain side effects/i,
    );

    const executedPrompts: string[] = [];
    orchestrator.runQuickPrompt = (async (_agentId: string, prompt: string) => {
      executedPrompts.push(prompt);
      return `out(${prompt})`;
    }) as typeof orchestrator.runQuickPrompt;

    let approvalRequests = 0;
    orchestrator.interactions.acknowledgeRequest = async () => {
      approvalRequests += 1;
      return { confirmed: true };
    };

    // Pre-deliver the output with the run's deliveryKey to verify duplicate send prevention on resume
    const deliveryKey = `wf:${crashedRun.id}:step:n-output`;
    await orchestrator.deliverOrEnqueueOutbound({
      targetType: "channel",
      targetId: channel.id,
      payload: {
        workflowId: wf.id,
        workflowRunId: crashedRun.id,
        workflowStepId: "n-output",
        deliveryKey,
        content: "Final: out(Execute: analysis-ok)",
      },
    });
    const messagesBeforeResume = orchestrator.listChannelMessages(channel.id);
    assert.equal(messagesBeforeResume.length, 1);

    // Resume with explicit confirmation for uncertain step
    await orchestrator.resumeWorkflowRun(crashedRun.id, {
      confirmUncertainSideEffects: true,
    });

    for (let i = 0; i < 40; i += 1) {
      const check = db.getWorkflowRun(crashedRun.id);
      if (check?.status === "completed" || check?.status === "failed") break;
      await new Promise((r) => setTimeout(r, 15));
    }

    const finishedRun = db.getWorkflowRun(crashedRun.id);
    assert.equal(finishedRun?.status, "completed");
    // Step 1 ("Analyze: v1.2.0") must NOT have been re-executed! Only Step 2 ("Execute: analysis-ok") ran.
    assert.deepEqual(executedPrompts, ["Execute: analysis-ok"]);
    // Pending approval gate was requested on resume
    assert.equal(approvalRequests, 1);
    // Output delivery was NOT duplicated because deliveryKey was already recorded as delivered
    const messagesAfterResume = orchestrator.listChannelMessages(channel.id);
    assert.equal(messagesAfterResume.length, 1);

    // 4. Server route guards: PATCH /api/settings/server changing hostPersonality requires Admin PIN,
    // and POST /api/workflow-runs/:id/resume requires Admin PIN
    const bridge = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
    });
    const info = await bridge.start();
    cleanups.push(() => bridge.stop());
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    bridge.setAdminPin("2468");

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const authHeaders = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    // Changing computerName without changing hostPersonality does NOT require Admin PIN
    const nonPinRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ computerName: "Renamed Host" }),
    });
    assert.equal(nonPinRes.status, 200);

    // Changing hostPersonality without Admin PIN -> 403
    const noPinPersonalityRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ hostPersonality: "Always reply in Bahasa Indonesia." }),
    });
    assert.equal(noPinPersonalityRes.status, 403);

    // Changing hostPersonality with valid Admin PIN -> 200
    const withPinPersonalityRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: {
        ...authHeaders,
        "X-SapBot-Admin-Pin": "2468",
      },
      body: JSON.stringify({ hostPersonality: "Always reply in Bahasa Indonesia." }),
    });
    assert.equal(withPinPersonalityRes.status, 200);
    assert.equal(orchestrator.getServerSettings().hostPersonality, "Always reply in Bahasa Indonesia.");

    // Exceeding max length on hostPersonality -> 400
    const tooLongRes = await fetch(`${baseUrl}/api/settings/server`, {
      method: "PATCH",
      headers: {
        ...authHeaders,
        "X-SapBot-Admin-Pin": "2468",
      },
      body: JSON.stringify({ hostPersonality: "a".repeat(MAX_HOST_PERSONALITY_LENGTH + 10) }),
    });
    assert.equal(tooLongRes.status, 400);

    // POST /api/workflow-runs/:id/resume requires Admin PIN
    const interruptedRun2 = db.createWorkflowRun(wf.id, "v1.3.0", [
      {
        stepId: "n-trigger",
        stepName: "Start",
        agentId: agent.id,
        status: "completed",
        output: "v1.3.0",
        startedAt: "2026-11-27T01:00:00.000Z",
        completedAt: "2026-11-27T01:00:01.000Z",
        sideEffectStatus: "none",
      },
      {
        stepId: "n-agent-1",
        stepName: "Step 1 Analyze",
        agentId: agent.id,
        status: "interrupted",
        output: "Interrupted",
        startedAt: "2026-11-27T01:00:01.000Z",
        completedAt: null,
        sideEffectStatus: "uncertain",
      },
    ]);
    db.updateWorkflowRun(interruptedRun2.id, "interrupted", interruptedRun2.stepResults, null);

    const resumeNoPinRes = await fetch(`${baseUrl}/api/workflow-runs/${interruptedRun2.id}/resume`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ confirmUncertainSideEffects: true }),
    });
    assert.equal(resumeNoPinRes.status, 403);

    // Without confirmUncertainSideEffects -> 409 Conflict
    const resumeUnconfirmedRes = await fetch(`${baseUrl}/api/workflow-runs/${interruptedRun2.id}/resume`, {
      method: "POST",
      headers: {
        ...authHeaders,
        "X-SapBot-Admin-Pin": "2468",
      },
      body: JSON.stringify({ confirmUncertainSideEffects: false }),
    });
    assert.equal(resumeUnconfirmedRes.status, 409);

    // With confirmUncertainSideEffects + PIN -> 202 Accepted
    const resumeConfirmedRes = await fetch(`${baseUrl}/api/workflow-runs/${interruptedRun2.id}/resume`, {
      method: "POST",
      headers: {
        ...authHeaders,
        "X-SapBot-Admin-Pin": "2468",
      },
      body: JSON.stringify({ confirmUncertainSideEffects: true }),
    });
    assert.equal(resumeConfirmedRes.status, 202);
  });
});
