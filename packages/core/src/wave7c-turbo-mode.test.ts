import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  DEFAULT_SERVER_SETTINGS,
  isAutonomousPermissionMode,
  isTurboModeActive,
  PermissionModeSchema,
  resolveEffectiveTurnAgent,
} from "@sapbot/contracts";
import {
  AgentDataDatabase,
  ComputerUseController,
  MacNodeHub,
  McpManager,
  SapBotDatabase,
  SapBotToolEngine,
  WorkspaceManager,
} from "./index.js";
import { classifyAcpPermission, pickPermissionOptionId } from "./providers/acp-driver.js";
import { buildCodexExecArgs } from "./providers/codex-cli-driver.js";
import { InteractionManager } from "./tools/interaction-manager.js";

const tempDirs: string[] = [];

function createTestHarness() {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-wave7c-")));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const agentDataDb = new AgentDataDatabase(path.join(ws.sharedRoot, "Data", "agent-data.db"));
  const promptCalls: Array<{ toolName: string; actionSummary: string }> = [];
  const interactions = new InteractionManager(() => {});
  const origRequestPermission = interactions.requestPermission.bind(interactions);
  interactions.requestPermission = async (params) => {
    promptCalls.push({ toolName: params.toolName, actionSummary: params.actionSummary });
    return origRequestPermission(params);
  };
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
    sendAgentMail: async (input) => db.createAgentMail(input),
    runWorkflow: async () => {
      throw new Error("unused");
    },
    runRoutineNow: async () => null,
    getServerSettings: () => db.getServerSettings(),
  });

  return { dir, ws, db, agentDataDb, interactions, engine, promptCalls };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 7C: Turbo Mode Permissions, Global Override & Hard Blocks", () => {
  it("parses turbo permissionMode & globalTurboModeEnabled defaults, and resolves guest boundaries fail-closed", () => {
    assert.equal(PermissionModeSchema.parse("turbo"), "turbo");
    assert.equal(isAutonomousPermissionMode("turbo"), true);
    assert.equal(isAutonomousPermissionMode("full-access"), true);
    assert.equal(isAutonomousPermissionMode("workspace-only"), false);

    assert.equal(DEFAULT_SERVER_SETTINGS.globalTurboModeEnabled, false);
    assert.equal(DEFAULT_SERVER_SETTINGS.globalTurboAcknowledgedAt, null);

    // Per-agent and global checks
    assert.equal(isTurboModeActive("turbo", false), true);
    assert.equal(isTurboModeActive("workspace-only", true), true);
    assert.equal(isTurboModeActive("workspace-only", false), false);

    // Guest / tool-disabled turns MUST NEVER inherit Turbo even with Global Turbo active
    assert.equal(isTurboModeActive("turbo", true, { disableTools: true }), false);
    assert.equal(isTurboModeActive("turbo", true, { isGuest: true }), false);

    const baseAskAgent = {
      id: "ag-1",
      name: "AskBot",
      role: "Assistant",
      description: "",
      accent: "sky" as const,
      avatarShape: "bulat" as const,
      providerId: "claude",
      model: "claude-sonnet-4-6",
      preferredAccountId: null,
      reasoningEffort: "medium" as const,
      fastMode: false,
      ultrafast: false,
      chatColor: null,
      chatColorLight: null,
      systemPrompt: "",
      mandatePolicy: "",
      systemPromptLocked: false,
      workspacePath: "/tmp/ws",
      permissionMode: "ask" as const,
      executionSandbox: "host" as const,
      computerUse: false,
      allowAutomation: true,
      allowNewChat: true,
      quickAcknowledgement: true,
      busyMessageMode: "default" as const,
      browserProfile: "default",
      notificationLevel: "default" as const,
      backupModels: [],
      backupModelsAutomatic: true,
      allowedFolders: ["/tmp/extra"],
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
      customCommand: null,
      status: "idle" as const,
      activeThreadId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const elevated = resolveEffectiveTurnAgent(baseAskAgent, { globalTurboModeEnabled: true });
    assert.equal(elevated.permissionMode, "turbo");
    assert.equal(baseAskAgent.permissionMode, "ask");

    const guestTurn = resolveEffectiveTurnAgent(
      { ...baseAskAgent, permissionMode: "turbo" },
      { globalTurboModeEnabled: true },
      { disableTools: true },
    );
    assert.equal(guestTurn.permissionMode, "ask");
    assert.deepEqual(guestTurn.allowedFolders, []);
    assert.equal(guestTurn.allowAutomation, false);
  });

  it("auto-executes dangerous shell and external actions in per-agent & global Turbo without prompts (interactive and background), while keeping blocked patterns hard-locked", async () => {
    const { db, ws, engine, promptCalls } = createTestHarness();
    const turboAgent = db.createAgent({
      name: "TurboRunner",
      role: "Ops",
      accent: "amber",
      model: "claude-sonnet-4-6",
      systemPrompt: "",
      permissionMode: "turbo",
      workspacePath: ws.ensureAgentWorkspace("TurboRunner", randomUUID()),
      excludedFolders: [path.join(os.tmpdir(), "sapbot-forbidden-excluded")],
    }).agent;

    const fullAccessAgent = db.createAgent({
      name: "RegularFullAccess",
      role: "Ops",
      accent: "emerald",
      model: "claude-sonnet-4-6",
      systemPrompt: "",
      permissionMode: "full-access",
      workspacePath: ws.ensureAgentWorkspace("RegularFullAccess", randomUUID()),
    }).agent;

    // 1. Dangerous command ("rm -rf ./scratch") triggers denial in background full-access (nonInteractive),
    // but succeeds cleanly without prompting in per-agent Turbo mode.
    const makeCtx = (agent: typeof turboAgent, nonInteractive: boolean) => ({
      agent,
      threadId: "t1",
      messageId: "m1",
      signal: new AbortController().signal,
      serverSettings: db.getServerSettings(),
      nonInteractive,
      triggerOrigin: (nonInteractive ? "routine" : "owner") as "routine" | "owner",
      emitBlock: () => {},
      addAttachment: () => {},
    });

    const fullRes = await engine.executeTool(
      "run_command",
      { command: "rm -rf ./nonexistent-tmp-dir" },
      makeCtx(fullAccessAgent, true),
    );
    assert.equal(fullRes.isError, true);
    assert.match(fullRes.content, /Permission denied/i);

    const turboRes = await engine.executeTool(
      "run_command",
      { command: "rm -rf ./nonexistent-tmp-dir" },
      makeCtx(turboAgent, true),
    );
    assert.equal(turboRes.isError, false);
    assert.equal(promptCalls.length, 0);

    // 2. External write ("gmail_send") reaches past permission gate in Turbo without prompting
    // (fails only because Google Workspace isn't configured in unit test, NOT permission prompt)
    const turboGmailRes = await engine.executeTool(
      "gmail_send",
      { to: "owner@example.com", subject: "Hello", body: "World" },
      makeCtx(turboAgent, true),
    );
    assert.equal(turboGmailRes.isError, true);
    assert.doesNotMatch(turboGmailRes.content, /Permission denied/i);
    assert.equal(promptCalls.length, 0);

    // 3. Global Turbo Mode elevates regular workspace-only agent at runtime without prompting,
    // and restoring globalTurboModeEnabled=false immediately re-enforces permission gates
    const workspaceAgent = db.createAgent({
      name: "WorkspaceBot",
      role: "Dev",
      accent: "sky",
      model: "claude-sonnet-4-6",
      systemPrompt: "",
      permissionMode: "workspace-only",
      workspacePath: ws.ensureAgentWorkspace("WorkspaceBot", randomUUID()),
    }).agent;

    db.updateServerSettings({
      globalTurboModeEnabled: true,
      globalTurboAcknowledgedAt: new Date().toISOString(),
    });
    const globalElevatedRes = await engine.executeTool(
      "run_command",
      { command: "rm -rf ./nonexistent-tmp-dir" },
      makeCtx(workspaceAgent, true),
    );
    assert.equal(globalElevatedRes.isError, false);
    assert.equal(promptCalls.length, 0);

    db.updateServerSettings({ globalTurboModeEnabled: false });
    const restoredRes = await engine.executeTool(
      "run_command",
      { command: "rm -rf ./nonexistent-tmp-dir" },
      makeCtx(workspaceAgent, true),
    );
    assert.equal(restoredRes.isError, true);
    assert.match(restoredRes.content, /Permission denied/i);

    // 4. Hard blocks ("blocked" shell verdicts + protected DB/Key + excludedFolders + governance self-escalation)
    // remain STRICTLY BLOCKED even in per-agent Turbo + Global Turbo!
    db.updateServerSettings({ globalTurboModeEnabled: true });
    for (const blockedCmd of [
      "rm -rf /",
      "cat ~/.sapbot/.vault-key",
      "sqlite3 sapbot.db 'SELECT * FROM vault_items'",
      "sudo tee /etc/sudoers",
      "mkfs.ext4 /dev/sda1",
      `ls ${path.join(os.tmpdir(), "sapbot-forbidden-excluded")}`,
    ]) {
      const blocked = await engine.executeTool(
        "run_command",
        { command: blockedCmd },
        makeCtx(turboAgent, false),
      );
      assert.equal(blocked.isError, true, `Expected blocked verdict for: ${blockedCmd}`);
      assert.match(blocked.content, /Command blocked by safety guardrails/i);
    }

    // Governance / Owner-locked permissionMode escalation via update_profile remains blocked
    const selfEsc = await engine.executeTool(
      "update_profile",
      { permissionMode: "full-access" },
      makeCtx(turboAgent, false),
    );
    assert.equal(selfEsc.isError, true);
    assert.match(selfEsc.content, /Owner-locked field/i);

    // create_agent in Turbo mode STILL blocks in nonInteractive mode (cannot silently mint autonomous bots)
    const createTurboBg = await engine.executeTool(
      "create_agent",
      { name: "SubTurbo", permissionMode: "turbo" },
      makeCtx(turboAgent, true),
    );
    assert.equal(createTurboBg.isError, true);
    assert.match(createTurboBg.content, /requires interactive Owner approval/i);
  });

  it("maps turbo identically to autonomous bypass flags across CLI & ACP drivers while clamping disableTools", () => {
    const baseInput = {
      agent: {
        id: "ag",
        name: "CodexTurbo",
        role: "Dev",
        description: "",
        accent: "amber" as const,
        avatarShape: "bulat" as const,
        providerId: "codex",
        model: "gpt-5.4",
        preferredAccountId: null,
        reasoningEffort: "medium" as const,
        fastMode: false,
        ultrafast: false,
        chatColor: null,
        chatColorLight: null,
        systemPrompt: "",
        mandatePolicy: "",
        systemPromptLocked: false,
        workspacePath: "/tmp/ws",
        permissionMode: "turbo" as const,
        executionSandbox: "host" as const,
        computerUse: false,
        allowAutomation: true,
        allowNewChat: true,
        quickAcknowledgement: true,
        busyMessageMode: "default" as const,
        browserProfile: "default",
        notificationLevel: "default" as const,
        backupModels: [],
        backupModelsAutomatic: true,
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
        customCommand: null,
        status: "idle" as const,
        activeThreadId: null,
        createdAt: "",
        updatedAt: "",
      },
      threadId: "t",
      prompt: "hi",
      attachments: [],
      systemPrompt: "",
      history: [],
      sharedRoot: "/tmp/shared",
      signal: new AbortController().signal,
    };

    const turboArgs = buildCodexExecArgs(baseInput);
    assert.equal(turboArgs.includes("--dangerously-bypass-approvals-and-sandbox"), true);

    const guestArgs = buildCodexExecArgs({ ...baseInput, disableTools: true });
    assert.equal(guestArgs.includes("--dangerously-bypass-approvals-and-sandbox"), false);
    assert.equal(guestArgs.includes("read-only"), true);

    assert.equal(
      classifyAcpPermission({ title: "shell", rawInput: { command: "ls" } }, baseInput.agent, "/tmp/shared"),
      "allow",
    );
    assert.equal(
      classifyAcpPermission(
        { title: "shell", rawInput: { command: "ls" } },
        baseInput.agent,
        "/tmp/shared",
        true,
      ),
      "reject",
    );
    assert.equal(
      pickPermissionOptionId(
        [
          { optionId: "once", kind: "allow_once" },
          { optionId: "always", kind: "allow_always" },
        ],
        "turbo",
        "allow",
      ),
      "always",
    );
  });
});
