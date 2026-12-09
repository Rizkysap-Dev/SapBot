import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { type Agent, getProviderDescriptor, type McpServer } from "@sapbot/contracts";
import {
  allocateProviderProfileDir,
  discoverSystemProviderAccounts,
  getSapBotProviderAccountsRoot,
} from "./providers/account-discovery.js";
import type { TurnEvent, TurnInput } from "./providers/driver.js";
import {
  buildCodexMcpConfig,
  buildMcpServerEntries,
  buildOpenCodeMcpConfigEnv,
} from "./providers/mcp-config-helper.js";
import { buildPiRpcArgs, PiRpcDriver } from "./providers/pi-rpc-driver.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { buildMacSeatbeltProfile } from "./tools/shell-guardrails.js";
import { isProtectedSapBotSystemFile } from "./tools/tool-security.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function makeAgent(dir: string, overrides: Partial<Agent> = {}): Agent {
  const now = new Date().toISOString();
  return {
    id: "agent-phase6",
    name: "Phase6 Agent",
    role: "Verifier",
    description: "",
    accent: "sky",
    avatarShape: "bulat",
    providerId: "pi",
    model: "test-model",
    preferredAccountId: null,
    reasoningEffort: "medium",
    fastMode: false,
    ultrafast: false,
    chatColor: null,
    chatColorLight: null,
    systemPrompt: "",
    workspacePath: dir,
    permissionMode: "ask",
    executionSandbox: "host",
    computerUse: false,
    allowAutomation: false,
    allowNewChat: false,
    quickAcknowledgement: false,
    busyMessageMode: "default",
    browserProfile: "shared",
    notificationLevel: "muted",
    backupModels: [],
    backupModelsAutomatic: false,
    allowedFolders: [],
    excludedFolders: [],
    pinned: false,
    hidden: false,
    muted: false,
    maxTurnsPerHour: 0,
    monthlyBudgetUsd: 0,
    budgetWarnPercent: 80,
    budgetHardStopEnabled: false,
    parentAgentId: null,
    goals: [],
    status: "idle",
    activeThreadId: null,
    customCommand: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMcpServer(overrides: Partial<McpServer> = {}): McpServer {
  const now = new Date().toISOString();
  return {
    id: "mcp-ext-1",
    name: "External API",
    transport: "http",
    command: null,
    args: [],
    env: {},
    url: "https://mcp.example.com/rpc",
    headers: { Authorization: "Bearer raw-mcp-secret" },
    enabled: true,
    status: "connected",
    lastError: null,
    tools: [
      { name: "search_docs", description: "Search docs", inputSchemaJson: "{}" },
      { name: "delete_page", description: "Delete page", inputSchemaJson: "{}" },
    ],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Provider Remediation Phase 6: permissions, MCP boundaries, and profile isolation", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("enforces SapBot permission modes and runtimePolicy on Pi native tools", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p6-pi-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const baseInput = (agent: Agent, disableTools = false): TurnInput => ({
      agent,
      threadId: "thr-pi",
      prompt: "Inspect repo",
      systemPrompt: "",
      attachments: [],
      history: [],
      disableTools,
      signal: AbortSignal.timeout(5000),
    });

    assert.equal(
      buildPiRpcArgs(baseInput(makeAgent(dir, { permissionMode: "full-access" }), true)).includes(
        "--no-tools",
      ),
      true,
    );

    const askArgs = buildPiRpcArgs(baseInput(makeAgent(dir, { permissionMode: "ask" })));
    const askToolsIdx = askArgs.indexOf("--tools");
    assert.notEqual(askToolsIdx, -1);
    assert.equal(askArgs[askToolsIdx + 1], "read,grep,find,ls");

    const wsArgs = buildPiRpcArgs(baseInput(makeAgent(dir, { permissionMode: "workspace-only" })));
    const wsToolsIdx = wsArgs.indexOf("--tools");
    assert.notEqual(wsToolsIdx, -1);
    assert.equal(wsArgs[wsToolsIdx + 1], "read,grep,find,ls,write,edit");

    const fullArgs = buildPiRpcArgs(baseInput(makeAgent(dir, { permissionMode: "full-access" })));
    assert.equal(fullArgs.includes("--tools"), false);
    assert.equal(fullArgs.includes("--no-tools"), false);

    const denyBashArgs = buildPiRpcArgs(
      baseInput(
        makeAgent(dir, {
          permissionMode: "full-access",
          runtimePolicy: {
            allowedHosts: [],
            toolAllowlist: [],
            toolDenylist: ["bash"],
            allowedActionCategories: [],
            approvalRequiredActionCategories: [],
            approvalRequiredTools: [],
            enforcePathScopeOnFullAccess: false,
            writableFolders: [],
          },
        }),
      ),
    );
    assert.equal(denyBashArgs[denyBashArgs.indexOf("--tools") + 1], "read,write,edit");

    const blockedAllArgs = buildPiRpcArgs(
      baseInput(
        makeAgent(dir, {
          permissionMode: "ask",
          runtimePolicy: {
            allowedHosts: [],
            toolAllowlist: ["read_file"],
            toolDenylist: [],
            allowedActionCategories: [],
            approvalRequiredActionCategories: [],
            approvalRequiredTools: [],
            enforcePathScopeOnFullAccess: false,
            writableFolders: [],
          },
        }),
      ),
    );
    assert.equal(blockedAllArgs.includes("--no-tools"), true);

    const argvLog = path.join(dir, "argv.json");
    const piScript = path.join(dir, "pi-stub.mjs");
    await writeFile(
      piScript,
      `#!${process.execPath}
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(argvLog)}, JSON.stringify(process.argv.slice(2)));
console.log(JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "ok" } }));
console.log(JSON.stringify({ type: "agent_settled", aborted: false }));
`,
      { mode: 0o755 },
    );

    const descriptor = getProviderDescriptor("pi");
    assert.ok(descriptor);
    const driver = new PiRpcDriver({ idleTimeoutMs: 5000 });
    const events: TurnEvent[] = [];
    for await (const ev of driver.runTurn(
      { ...descriptor, cliBinary: piScript },
      baseInput(makeAgent(dir, { permissionMode: "ask" })),
    )) {
      events.push(ev);
    }
    assert.equal(
      events.some((e) => e.type === "text-delta" && e.text === "ok"),
      true,
    );
    const seenArgv = JSON.parse(await readFile(argvLog, "utf8")) as string[];
    assert.equal(seenArgv[seenArgv.indexOf("--tools") + 1], "read,grep,find,ls");
  });

  it("prevents direct unproxied MCP connections from bypassing SapBot ToolEngine", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p6-mcp-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const connectedSrv = makeMcpServer();
    const unprobedSrv = makeMcpServer({
      id: "mcp-unprobed",
      name: "Unprobed API",
      status: "disconnected",
      tools: [],
    });
    const oauthSrv = makeMcpServer({
      id: "mcp-oauth",
      name: "Notion OAuth",
      authMode: "oauth",
      status: "disconnected",
      tools: [],
    });

    const dummyBridge = {
      runId: "run-1",
      url: "http://127.0.0.1:49999/mcp",
      token: "bridge-token",
      stdioCommand: process.execPath,
      stdioArgs: ["proxy.mjs"],
      stdioEnv: {
        SAPBOT_MCP_URL: "http://127.0.0.1:49999/mcp",
        SAPBOT_MCP_TOKEN: "t",
        SAPBOT_MCP_RUN_ID: "run-1",
      },
      unregister: () => {},
    };

    // Connected server with tools is already proxied by `sapbot` bridge: never duplicate directly
    const withBridge = buildMcpServerEntries({
      agent: makeAgent(dir, { permissionMode: "full-access" }),
      threadId: "t1",
      prompt: "hi",
      systemPrompt: "",
      attachments: [],
      history: [],
      mcpBridge: dummyBridge,
      additionalMcpServers: [connectedSrv],
      signal: AbortSignal.timeout(5000),
    });
    assert.deepEqual(
      withBridge.map((e) => e.name),
      ["sapbot"],
    );
    const codexCfg = buildCodexMcpConfig(withBridge);
    assert.equal(Object.values(codexCfg.extraEnv).includes("Bearer raw-mcp-secret"), false);
    assert.equal(buildOpenCodeMcpConfigEnv(withBridge)?.includes("raw-mcp-secret"), false);

    // Unprobed direct MCP fallback must fail closed in ask, workspace-only, custom runtimePolicy, or OAuth
    for (const restrictedAgent of [
      makeAgent(dir, { permissionMode: "ask" }),
      makeAgent(dir, { permissionMode: "workspace-only" }),
      makeAgent(dir, {
        permissionMode: "full-access",
        runtimePolicy: {
          allowedHosts: [],
          toolAllowlist: [],
          toolDenylist: ["*delete*"],
          allowedActionCategories: [],
          approvalRequiredActionCategories: [],
          approvalRequiredTools: [],
          enforcePathScopeOnFullAccess: false,
          writableFolders: [],
        },
      }),
    ]) {
      const restrictedEntries = buildMcpServerEntries({
        agent: restrictedAgent,
        threadId: "t1",
        prompt: "hi",
        systemPrompt: "",
        attachments: [],
        history: [],
        mcpBridge: dummyBridge,
        additionalMcpServers: [connectedSrv, unprobedSrv, oauthSrv],
        signal: AbortSignal.timeout(5000),
      });
      assert.deepEqual(
        restrictedEntries.map((e) => e.name),
        ["sapbot"],
      );
    }

    // Unrestricted full-access fallback still allows unprobed non-OAuth server when unbridged, but still blocks OAuth raw bypass
    const fullFallback = buildMcpServerEntries({
      agent: makeAgent(dir, { permissionMode: "full-access" }),
      threadId: "t1",
      prompt: "hi",
      systemPrompt: "",
      attachments: [],
      history: [],
      mcpBridge: null,
      additionalMcpServers: [unprobedSrv, oauthSrv],
      signal: AbortSignal.timeout(5000),
    });
    assert.deepEqual(
      fullFallback.map((e) => e.name),
      ["unprobed_api"],
    );

    // Verify McpBridgeServer + ToolEngine enforces per-tool denylist while allowing sibling MCP tools
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      routinePollMs: 0,
    });
    cleanups.push(async () => {
      orchestrator.dispose();
      await orchestrator.mcpBridge.close();
      db.close();
    });
    const engine = orchestrator.toolEngine;
    const bridge = orchestrator.mcpBridge;

    const createdSrv = db.createMcpServer({
      name: connectedSrv.name,
      transport: connectedSrv.transport,
      command: connectedSrv.command,
      args: connectedSrv.args,
      env: connectedSrv.env,
      url: connectedSrv.url,
      headers: connectedSrv.headers,
      enabled: true,
    });
    db.updateMcpServerProbe(createdSrv.id, "connected", connectedSrv.tools, null);
    const { agent, defaultThread } = db.createAgent({
      name: "MCP Governed",
      role: "Tester",
      accent: "sky",
      providerId: "codex",
      model: "gpt-5.2-codex",
      systemPrompt: "",
      permissionMode: "full-access",
      workspacePath: ws.ensureAgentWorkspace("MCP Governed", "mcp-gov"),
      runtimePolicy: {
        allowedHosts: [],
        toolAllowlist: [],
        toolDenylist: ["mcp__external_api__delete_page"],
        allowedActionCategories: [],
        approvalRequiredActionCategories: [],
        approvalRequiredTools: [],
        enforcePathScopeOnFullAccess: false,
        writableFolders: [],
      },
    });
    const specs = engine.listAuthorizedMcpToolSpecs(agent).map((s) => s.name);
    assert.equal(specs.includes("mcp__external_api__search_docs"), true);
    assert.equal(specs.includes("mcp__external_api__delete_page"), false);

    const run = await bridge.registerRun({
      agent,
      threadId: defaultThread.id,
      messageId: "msg-1",
      signal: AbortSignal.timeout(5000),
      serverSettings: db.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    });
    const res = await fetch(run.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${run.token}`,
        "X-SapBot-Run": run.runId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "mcp__external_api__delete_page", arguments: {} },
      }),
    });
    const rpcBody = (await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    assert.equal(rpcBody.result.isError, true);
    assert.match(rpcBody.result.content[0]?.text ?? "", /toolDenylist/i);
  });

  it("isolates SapBot provider accounts under SAPBOT_DATA_DIR across all platforms and protects SapBot-Dev", async () => {
    const devDataDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-p6-devdir-"));
    cleanups.push(() => rm(devDataDir, { recursive: true, force: true }));

    const prevDataDir = process.env.SAPBOT_DATA_DIR;
    process.env.SAPBOT_DATA_DIR = devDataDir;
    cleanups.push(() => {
      if (prevDataDir === undefined) delete process.env.SAPBOT_DATA_DIR;
      else process.env.SAPBOT_DATA_DIR = prevDataDir;
    });

    const accountsRoot = getSapBotProviderAccountsRoot();
    assert.equal(accountsRoot, path.join(path.resolve(devDataDir), "provider-accounts"));

    const allocated = allocateProviderProfileDir("codex", "devacct123");
    assert.equal(allocated.startsWith(accountsRoot + path.sep), true);
    mkdirSync(allocated, { recursive: true });
    await writeFile(
      path.join(allocated, "auth.json"),
      JSON.stringify({ tokens: { access_token: "test-token" }, email: "dev@example.com" }),
      "utf8",
    );

    const discovered = discoverSystemProviderAccounts({ providerId: "codex" });
    assert.equal(
      discovered.some((acct) => path.resolve(acct.profileDir) === path.resolve(allocated)),
      true,
    );

    const macHyphenDevRoot = path.join(os.homedir(), "Library", "Application Support", "SapBot-Dev");
    assert.equal(isProtectedSapBotSystemFile(path.join(macHyphenDevRoot, "sapbot.db"), devDataDir), true);
    assert.equal(
      isProtectedSapBotSystemFile(
        path.join(macHyphenDevRoot, "provider-accounts", "codex-1", "auth.json"),
        devDataDir,
      ),
      true,
    );

    const seatbelt = buildMacSeatbeltProfile({
      agent: {
        workspacePath: devDataDir,
        allowedFolders: [],
        excludedFolders: [],
        permissionMode: "workspace-only",
      },
      sharedRoot: devDataDir,
    });
    assert.match(seatbelt, /SapBot-Dev\/provider-accounts/);
  });
});
