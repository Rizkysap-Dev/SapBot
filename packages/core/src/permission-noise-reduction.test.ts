import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  AgentDataDatabase,
  ComputerUseController,
  MacNodeHub,
  McpManager,
  SapBotDatabase,
  SapBotToolEngine,
  WorkspaceManager,
} from "./index.js";
import { InteractionManager } from "./tools/interaction-manager.js";
import { isReadOnlySafeShellCommand } from "./tools/shell-guardrails.js";
import { classifyToolActionCategories } from "./tools/tool-security.js";

const tempDirs: string[] = [];

function createTestHarness() {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-perm-noise-")));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const agentDataDb = new AgentDataDatabase(path.join(ws.sharedRoot, "Data", "agent-data.db"));
  const interactions = new InteractionManager(() => {});
  const mcpManager = new McpManager();
  const computerUse = new ComputerUseController();
  const macNodeHub = new MacNodeHub();
  const sentMail: Array<{ toAgentId: string; subject: string }> = [];

  const engine = new SapBotToolEngine({
    db,
    agentDataDb,
    workspaceManager: ws,
    mcpManager,
    interactions,
    computerUse,
    macNodeHub,
    hostMode: "local",
    getBrowserHandler: () => undefined,
    createAgent: (input) =>
      db.createAgent({
        name: input.name,
        role: input.role ?? "",
        accent: input.accent ?? "emerald",
        model: input.model ?? "gpt-5.4",
        systemPrompt: input.systemPrompt ?? "",
        permissionMode: input.permissionMode ?? "workspace-only",
        workspacePath: ws.ensureAgentWorkspace(input.name, randomUUID()),
        runtimePolicy: input.runtimePolicy,
      }).agent,
    updateAgent: (input) => db.updateAgent(input),
    sendChannelMessage: async () => {
      throw new Error("unused");
    },
    sendAgentMail: async (input) => {
      sentMail.push({ toAgentId: input.toAgentId, subject: input.subject });
      return db.createAgentMail(input);
    },
    runWorkflow: async () => {
      throw new Error("unused");
    },
    runRoutineNow: async () => null,
    getServerSettings: () => db.getServerSettings(),
  });

  return { dir, ws, db, agentDataDb, interactions, engine, sentMail };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Sensitivity-Scoped Permissions & Noise Reduction", () => {
  it("eliminates Mandate Gate false positives on vault prose, markdown authoring, automation, and read-only Mac Node ops", () => {
    // Ordinary "vault" words in workspace paths, skills, docs, and routines must NOT trigger secret
    for (const sample of [
      {
        toolName: "write_file",
        toolRisk: "write" as const,
        args: { path: "KnowledgeVault/obsidian-vault-sop.md", content: "# Obsidian Vault SOP" },
      },
      {
        toolName: "run_command",
        toolRisk: "exec" as const,
        args: { command: "git commit -m 'docs(vault): update obsidian index'" },
      },
      {
        toolName: "create_skill",
        toolRisk: "write" as const,
        args: { name: "obsidian-vault-sync", content: "Sync KnowledgeVault notes" },
      },
      {
        toolName: "create_routine",
        toolRisk: "write" as const,
        args: { name: "Nightly KnowledgeVault sync", prompt: "Sync vault folder" },
      },
    ]) {
      const cats = classifyToolActionCategories(sample);
      assert.equal(
        cats.includes("secret"),
        false,
        `${sample.toolName} with "${JSON.stringify(sample.args)}" should not classify as secret`,
      );
    }

    // Real secret artifacts & explicit vault tools MUST still trigger secret
    for (const secretSample of [
      {
        toolName: "write_file",
        toolRisk: "write" as const,
        args: { path: ".env.local", content: "TOKEN=123" },
      },
      {
        toolName: "run_command",
        toolRisk: "exec" as const,
        args: { command: "cat .vault-key" },
      },
      {
        toolName: "write_file",
        toolRisk: "write" as const,
        args: { path: "config.ts", content: "const api_key = 'abc'" },
      },
      { toolName: "vault_lookup", toolRisk: "read" as const, args: { domain: "github.com" } },
      { toolName: "get_vault_totp", toolRisk: "read" as const, args: { vaultItemId: "v-1" } },
      { toolName: "save_api_key", toolRisk: "write" as const, args: { providerId: "openai" } },
    ]) {
      const cats = classifyToolActionCategories(secretSample);
      assert.equal(cats.includes("secret"), true, `${secretSample.toolName} should classify as secret`);
    }

    // Documentation/skill writes mentioning "deploy", "invoice", or "rm -rf" must NOT trigger operational gates
    const docCats = classifyToolActionCategories({
      toolName: "write_file",
      toolRisk: "write",
      args: {
        path: "docs/deploy-guide.md",
        content: "Run deploy after stripe invoice check; avoid rm -rf /",
      },
    });
    assert.equal(docCats.includes("production"), false);
    assert.equal(docCats.includes("spend"), false);
    assert.equal(docCats.includes("destructive"), false);

    // Operational shell commands STILL trigger production/spend/destructive/authority
    assert.equal(
      classifyToolActionCategories({
        toolName: "run_command",
        toolRisk: "exec",
        args: { command: "kubectl apply -f prod.yaml" },
      }).includes("production"),
      true,
    );
    assert.equal(
      classifyToolActionCategories({
        toolName: "run_command",
        toolRisk: "exec",
        args: { command: "terraform apply -auto-approve" },
      }).includes("spend"),
      true,
    );
    assert.equal(
      classifyToolActionCategories({
        toolName: "run_command",
        toolRisk: "exec",
        args: { command: "rm -rf ./build" },
      }).includes("destructive"),
      true,
    );
    assert.equal(
      classifyToolActionCategories({
        toolName: "run_command",
        toolRisk: "exec",
        args: { command: "sudo launchctl list" },
      }).includes("authority"),
      true,
    );

    // Skills and routines belong to automation/write, NOT authority; create_agent/update_profile keep authority
    assert.equal(
      classifyToolActionCategories({ toolName: "create_skill", toolRisk: "write" }).includes("authority"),
      false,
    );
    assert.equal(
      classifyToolActionCategories({ toolName: "create_routine", toolRisk: "write" }).includes("authority"),
      false,
    );
    assert.equal(
      classifyToolActionCategories({ toolName: "create_agent", toolRisk: "write" }).includes("authority"),
      true,
    );

    // Read-only Mac Node calls classify as read (not external)
    for (const roMac of [
      { toolName: "mac_node_status", toolRisk: "external" as const, args: {} },
      {
        toolName: "mac_node_fs",
        toolRisk: "external" as const,
        args: { operation: "read_file", path: "~/Notes/a.md" },
      },
      {
        toolName: "mac_node_apple_app",
        toolRisk: "external" as const,
        args: { app: "Notes", action: "list" },
      },
      {
        toolName: "mac_node_shell",
        toolRisk: "exec" as const,
        args: { command: "ls -la" },
      },
    ]) {
      const cats = classifyToolActionCategories(roMac);
      assert.equal(cats.includes("read"), true, `${roMac.toolName} should include read`);
      assert.equal(cats.includes("external"), false, `${roMac.toolName} should not include external`);
    }
  });

  it("allows internal send_agent_mail and full-access channel membership without spurious prompts", async () => {
    const h = createTestHarness();
    try {
      const fullAgentWs = h.ws.ensureAgentWorkspace("Full Boss", "a-full");
      const { agent: fullAgent, defaultThread: fullThread } = h.db.createAgent({
        id: "a-full",
        name: "Full Boss",
        role: "Coordinator",
        accent: "violet",
        providerId: "openai",
        model: "gpt-5.4",
        systemPrompt: "Coordinate",
        permissionMode: "full-access",
        workspacePath: fullAgentWs,
      });

      const wsAgentWs = h.ws.ensureAgentWorkspace("WS Helper", "a-ws");
      const { agent: wsAgent, defaultThread: wsThread } = h.db.createAgent({
        id: "a-ws",
        name: "WS Helper",
        role: "Worker",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        systemPrompt: "Work",
        permissionMode: "workspace-only",
        workspacePath: wsAgentWs,
      });

      // send_agent_mail runs without prompt even in nonInteractive workspace-only turn
      const mailRes = await h.engine.executeTool(
        "send_agent_mail",
        { toAgentId: fullAgent.id, subject: "Status update", body: "All clear" },
        {
          agent: wsAgent,
          threadId: wsThread.id,
          messageId: "m-mail-1",
          signal: new AbortController().signal,
          serverSettings: h.db.getServerSettings(),
          nonInteractive: true,
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(mailRes.isError, false);
      assert.equal(h.sentMail.length, 1);

      // create_channel & update_channel skip member prompt for full-access owner turns
      const chRes = await h.engine.executeTool(
        "create_channel",
        { name: "Team Ops", topic: "Ops", memberAgentIds: [wsAgent.id] },
        {
          agent: fullAgent,
          threadId: fullThread.id,
          messageId: "m-ch-1",
          signal: new AbortController().signal,
          serverSettings: h.db.getServerSettings(),
          nonInteractive: true,
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(chRes.isError, false);
      assert.equal(h.interactions.listPending().length, 0);

      // External non-owner triggers on full-access STILL require interactive Owner approval
      const createdChannel = JSON.parse(chRes.content) as { id: string };
      const extraWs = h.ws.ensureAgentWorkspace("Guest", "a-guest");
      const { agent: guest } = h.db.createAgent({
        id: "a-guest",
        name: "Guest",
        role: "Guest",
        accent: "amber",
        providerId: "openai",
        model: "gpt-5.4",
        systemPrompt: "",
        permissionMode: "workspace-only",
        workspacePath: extraWs,
      });
      const extBlocked = await h.engine.executeTool(
        "update_channel",
        { channelId: createdChannel.id, memberAgentIds: [wsAgent.id, guest.id] },
        {
          agent: fullAgent,
          threadId: fullThread.id,
          messageId: "m-ch-ext",
          signal: new AbortController().signal,
          serverSettings: h.db.getServerSettings(),
          nonInteractive: true,
          triggerOrigin: "bridge",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(extBlocked.isError, true);
      assert.match(extBlocked.content, /Owner approval/i);
    } finally {
      h.db.close();
    }
  });

  it("relaxes read-only workspace commands/web checks and enables Always Allow on safe run_command while keeping dangerous gated", async () => {
    // 1. Structural read-only shell validator checks
    assert.equal(isReadOnlySafeShellCommand("ls -la"), true);
    assert.equal(isReadOnlySafeShellCommand("git status && git diff main..HEAD | head -n 20"), true);
    assert.equal(isReadOnlySafeShellCommand("find . -maxdepth 2"), true);
    assert.equal(
      isReadOnlySafeShellCommand("bun test packages/core/src", { allowWorkspaceChecks: true }),
      true,
    );
    assert.equal(isReadOnlySafeShellCommand("echo hi > out.txt"), false);
    assert.equal(isReadOnlySafeShellCommand("cat ../secret"), false);
    assert.equal(isReadOnlySafeShellCommand("cat /etc/passwd"), false);
    assert.equal(isReadOnlySafeShellCommand("ls ~/.ssh"), false);
    assert.equal(isReadOnlySafeShellCommand("find . -delete"), false);
    assert.equal(isReadOnlySafeShellCommand("git branch -D feature"), false);
    assert.equal(isReadOnlySafeShellCommand("rm -rf build"), false);
    assert.equal(isReadOnlySafeShellCommand("echo $(whoami)"), false);
    assert.equal(isReadOnlySafeShellCommand("find . | xargs rm"), false);

    // 2. Runtime execution in workspace-only mode
    const h = createTestHarness();
    const origFetch = globalThis.fetch;
    try {
      const wsDir = h.ws.ensureAgentWorkspace("Dev Worker", "a-dev");
      writeFileSync(path.join(wsDir, "README.md"), "# Hello Workspace\n", "utf8");
      const { agent, defaultThread } = h.db.createAgent({
        id: "a-dev",
        name: "Dev Worker",
        role: "Engineer",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-5.4",
        systemPrompt: "Code cleanly.",
        permissionMode: "workspace-only",
        workspacePath: wsDir,
      });

      const ctxBase = {
        agent,
        threadId: defaultThread.id,
        signal: new AbortController().signal,
        serverSettings: h.db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // Safe read-only run_command runs WITHOUT prompting even in workspace-only + nonInteractive
      const lsRes = await h.engine.executeTool(
        "run_command",
        { command: "ls -la && cat README.md" },
        { ...ctxBase, messageId: "m-ro-1", nonInteractive: true },
      );
      assert.equal(lsRes.isError, false);
      assert.match(lsRes.content, /Hello Workspace/);

      // web_search and fetch_url run WITHOUT prompting in workspace-only
      globalThis.fetch = (async () =>
        new Response("<html><body><p>Example</p></body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        })) as unknown as typeof fetch;
      const fetchRes = await h.engine.executeTool(
        "fetch_url",
        { url: "https://93.184.216.34/" },
        { ...ctxBase, messageId: "m-fetch-1" },
      );
      assert.equal(fetchRes.isError, false);
      assert.equal(h.interactions.listPending(agent.id).length, 0);

      // Mutating non-dangerous run_command prompts ONCE with allowAlways=true
      const mkdirPromise = h.engine.executeTool(
        "run_command",
        { command: "mkdir subdir_one" },
        { ...ctxBase, messageId: "m-mut-1" },
      );
      await new Promise((r) => setTimeout(r, 20));
      const mutReq = h.interactions.listPending(agent.id)[0];
      assert.ok(mutReq && mutReq.kind === "permission");
      assert.equal(mutReq.allowAlways, true);
      h.interactions.resolve({ interactionId: mutReq.id, approved: true, alwaysAllow: true });
      const mkdirRes = await mkdirPromise;
      assert.equal(mkdirRes.isError, false);

      // Second mutating non-dangerous command skips prompting thanks to Always Allow
      const mkdir2Res = await h.engine.executeTool(
        "run_command",
        { command: "mkdir subdir_two" },
        { ...ctxBase, messageId: "m-mut-2", nonInteractive: true },
      );
      assert.equal(mkdir2Res.isError, false);

      // Dangerous shell command STILL prompts with allowAlways=false despite Always Allow grant!
      const dangerPromise = h.engine.executeTool(
        "run_command",
        { command: "rm -rf ./subdir_two" },
        { ...ctxBase, messageId: "m-danger-1" },
      );
      await new Promise((r) => setTimeout(r, 20));
      const dangerReq = h.interactions.listPending(agent.id)[0];
      assert.ok(dangerReq && dangerReq.kind === "permission");
      assert.equal(dangerReq.allowAlways, false);
      h.interactions.resolve({ interactionId: dangerReq.id, approved: true });
      const dangerRes = await dangerPromise;
      assert.equal(dangerRes.isError, false);
    } finally {
      globalThis.fetch = origFetch;
      h.db.close();
    }
  });

  it("allows read-only mac_node_apple_app without prompts in scoped mode on owner turns while blocking external bridges", async () => {
    const h = createTestHarness();
    try {
      const wsDir = h.ws.ensureAgentWorkspace("Mac Helper", "a-mac");
      const { agent, defaultThread } = h.db.createAgent({
        id: "a-mac",
        name: "Mac Helper",
        role: "Assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-5.4",
        systemPrompt: "Check Notes.",
        permissionMode: "workspace-only",
        workspacePath: wsDir,
      });

      let permCount = 0;
      const engineWithFakeMac = new SapBotToolEngine({
        db: h.db,
        agentDataDb: h.agentDataDb,
        workspaceManager: h.ws,
        mcpManager: new McpManager(),
        interactions: {
          requestPermission: async () => {
            permCount += 1;
            return { approved: true, alwaysAllow: false };
          },
          askUser: async () => ({ answers: {} }),
          askUi: async () => ({ approved: false }),
        } as never,
        computerUse: new ComputerUseController(),
        macNodeHub: {
          isConnected: () => true,
          appendAudit: () => {},
          getStatus: () => ({
            connected: true,
            mode: "scoped" as const,
            externalPolicy: "block" as const,
            allowComputerUse: true,
            allowAppleAutomation: true,
            allowRemoteDesktopRelay: false,
            scopedFolders: [],
            excludedFolders: [],
            pendingRpcCount: 0,
            capabilities: [],
          }),
          queryAppleApp: async () => ({ items: [{ title: "Grocery List" }] }),
        } as never,
        hostMode: "vps",
        getBrowserHandler: () => undefined,
        createAgent: () => agent,
        updateAgent: (i) => h.db.updateAgent(i),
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
        getServerSettings: () => h.db.getServerSettings(),
      });

      const appleRes = await engineWithFakeMac.executeTool(
        "mac_node_apple_app",
        { app: "Notes", action: "list" },
        {
          agent,
          threadId: defaultThread.id,
          messageId: "m-apple-1",
          signal: new AbortController().signal,
          serverSettings: h.db.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(appleRes.isError, false);
      assert.equal(permCount, 0);
      assert.match(appleRes.content, /Grocery List/);

      // External trigger must still be blocked
      const extAppleRes = await engineWithFakeMac.executeTool(
        "mac_node_apple_app",
        { app: "Notes", action: "list" },
        {
          agent,
          threadId: defaultThread.id,
          messageId: "m-apple-ext",
          signal: new AbortController().signal,
          serverSettings: h.db.getServerSettings(),
          triggerOrigin: "bridge",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(extAppleRes.isError, true);
      assert.match(extAppleRes.content, /Security Guardrail/i);
    } finally {
      h.db.close();
    }
  });
});
