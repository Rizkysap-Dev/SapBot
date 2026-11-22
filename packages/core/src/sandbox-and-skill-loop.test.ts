import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { ProviderAvailability, ProviderDescriptor } from "@sapbot/contracts";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { ProviderRegistry } from "./providers/registry.js";
import { detectUsedSkills, extractUserProfileUpdates, SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { buildInstanceBundle, restoreInstanceBundle } from "./services/instance-transfer.js";
import { SapBotDatabase } from "./storage/database.js";
import { buildDockerSandboxInvocation } from "./tools/shell-guardrails.js";
import {
  refineSkillMarkdownFile,
  selectRelevantMemoriesWithinBudget,
  WorkspaceManager,
} from "./workspace/workspace-manager.js";

class MockSkillLoopDriver implements ProviderDriver {
  readonly id = "openai";

  async checkAvailability(descriptor: ProviderDescriptor): Promise<ProviderAvailability> {
    return {
      id: descriptor.id,
      displayName: descriptor.displayName,
      transport: descriptor.transport,
      available: true,
      configured: true,
      binaryPath: null,
      version: "1.0.0",
      models: [descriptor.defaultModel],
      note: "Mock driver",
      authMethod: "api-key",
      accountLabel: "Mock",
    };
  }

  async *runTurn(
    _descriptor: ProviderDescriptor,
    input: TurnInput,
  ): AsyncGenerator<TurnEvent, void, unknown> {
    if (input.prompt.includes("[System Skill-Refinement Task")) {
      yield {
        type: "text-delta",
        text: "- Always verify `vitest.config.ts` exists before running `bunx vitest` in deploy checks.",
      };
      return;
    }

    yield {
      type: "tool-call",
      id: "tc-err-1",
      name: "run_command",
      input: JSON.stringify({ command: "bunx vitest run" }),
      status: "error",
      output: "Error: ENOENT vitest.config.ts not found",
    };
    yield {
      type: "tool-call",
      id: "tc-ok-2",
      name: "run_command",
      input: JSON.stringify({ command: "bun test" }),
      status: "completed",
      output: "All tests passed (12/12)",
    };
    yield {
      type: "text-delta",
      text: "Deployment check recovered by switching from vitest to `bun test` and passed cleanly.",
    };
  }
}

describe("Docker execution sandbox & closed-loop skill refinement", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  const origDockerBin = process.env.SAPBOT_DOCKER_BIN;

  afterEach(async () => {
    if (origDockerBin === undefined) {
      delete process.env.SAPBOT_DOCKER_BIN;
    } else {
      process.env.SAPBOT_DOCKER_BIN = origDockerBin;
    }
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn?.();
    }
  });

  it("builds hardened docker run invocation, masks Data/ and excludedFolders, and strips secrets", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-docker-inv-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));

    const workspacePath = path.join(root, "Agents", "SandboxBot");
    const sharedRoot = path.join(root, "Shared");
    const dataDir = path.join(sharedRoot, "Data");
    const excludedDir = path.join(workspacePath, "secrets");
    await mkdir(workspacePath, { recursive: true });
    await mkdir(dataDir, { recursive: true });
    await mkdir(excludedDir, { recursive: true });

    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    cleanups.push(() => db.close());

    const { agent } = db.createAgent({
      name: "SandboxBot",
      role: "Security",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath,
      permissionMode: "workspace-only",
      executionSandbox: "docker",
    });
    const updatedAgent = db.updateAgent({
      id: agent.id,
      excludedFolders: [excludedDir],
    });
    assert.equal(updatedAgent.executionSandbox, "docker");

    const realWs = await realpath(workspacePath);
    const realShared = await realpath(sharedRoot);
    const realData = await realpath(dataDir);
    const realExcluded = await realpath(excludedDir);

    const invocation = buildDockerSandboxInvocation({
      agent: updatedAgent,
      sharedRoot,
      cwd: workspacePath,
      command: "echo hello",
      dockerBin: "/usr/local/bin/docker",
      env: {
        SAFE_FLAG: "1",
        OPENAI_API_KEY: "sk-must-be-stripped",
        ANTHROPIC_API_KEY: "sk-ant-must-be-stripped",
        HOME: "/Users/host-home",
        PATH: "/host/only/path",
      },
    });

    assert.equal(invocation.bin, "/usr/local/bin/docker");
    assert.ok(invocation.args.includes("--cap-drop=ALL"));
    assert.ok(invocation.args.includes("--security-opt=no-new-privileges:true"));
    assert.ok(invocation.args.includes("--read-only"));
    assert.ok(invocation.args.includes("--rm"));
    assert.ok(invocation.args.includes(`${realWs}:${realWs}:rw`));
    assert.ok(invocation.args.includes(`${realShared}:${realShared}:ro`));
    assert.ok(invocation.args.includes(`${realData}:ro,size=1m`));
    assert.ok(invocation.args.includes(`${realExcluded}:ro,size=1m`));

    const joinedArgs = invocation.args.join(" ");
    assert.ok(joinedArgs.includes("SAFE_FLAG=1"));
    assert.equal(joinedArgs.includes("sk-must-be-stripped"), false);
    assert.equal(joinedArgs.includes("sk-ant-must-be-stripped"), false);
    assert.equal(joinedArgs.includes("/Users/host-home"), false);
    assert.equal(joinedArgs.includes("/host/only/path"), false);
  });

  it("run_command fails closed when docker is unavailable and routes via docker when available", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-docker-run-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(root);
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry(),
      routinePollMs: 0,
    });
    cleanups.push(() => orchestrator.dispose());

    const agent = orchestrator.createAgent({
      name: "DockerExec",
      role: "Runner",
      accent: "cyan",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "full-access",
      executionSandbox: "docker",
    });

    const serverSettings = orchestrator.getServerSettings();

    // 1. Docker binary missing -> fail closed (must NOT fall back to host shell)
    process.env.SAPBOT_DOCKER_BIN = path.join(root, "missing-docker");
    const failRes = await orchestrator.toolEngine.executeTool(
      "run_command",
      { command: "echo should-not-run-on-host", persistent: false },
      {
        agent,
        threadId: "thread-docker-fail",
        messageId: "msg-docker-fail",
        serverSettings,
        emitBlock: () => {},
        addAttachment: () => {},
        signal: new AbortController().signal,
      },
    );
    assert.equal(failRes.isError, true);
    assert.match(
      failRes.content,
      /Docker sandbox is enabled on this agent, but Docker CLI\/daemon is unavailable/i,
    );

    // 2. Mock Docker CLI script -> succeeds and passes container flags
    const mockDockerPath = path.join(root, "mock-docker.sh");
    const mockScript = `#!/bin/sh
if [ "$1" = "info" ]; then
  echo "27.0.0"
  exit 0
fi
printf "MOCK_DOCKER_ARGS=%s\\n" "$*"
`;
    await writeFile(mockDockerPath, mockScript, "utf8");
    await chmod(mockDockerPath, 0o755);
    process.env.SAPBOT_DOCKER_BIN = mockDockerPath;

    const okRes = await orchestrator.toolEngine.executeTool(
      "run_command",
      { command: "echo inside-container", persistent: false },
      {
        agent,
        threadId: "thread-docker-ok",
        messageId: "msg-docker-ok",
        serverSettings,
        emitBlock: () => {},
        addAttachment: () => {},
        signal: new AbortController().signal,
      },
    );
    assert.equal(okRes.isError, false);
    assert.ok(okRes.content.includes("MOCK_DOCKER_ARGS=run"));
    assert.ok(okRes.content.includes("--cap-drop=ALL"));
    assert.ok(okRes.content.includes("echo inside-container"));
  });

  it("enforces Admin PIN when weakening executionSandbox from docker to host and preserves docker in bundle", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-docker-pin-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(root);
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry(),
      routinePollMs: 0,
    });
    cleanups.push(() => orchestrator.dispose());

    const agent = orchestrator.createAgent({
      name: "IsolatedBot",
      role: "Ops",
      accent: "emerald",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
      executionSandbox: "docker",
    });
    assert.equal(agent.executionSandbox, "docker");

    const duplicated = orchestrator.duplicateAgent(agent.id);
    assert.equal(duplicated.executionSandbox, "docker");

    const bundle = buildInstanceBundle(db, workspaceManager, "1.0.0");
    assert.equal(bundle.agents[0]?.executionSandbox, "docker");

    const root2 = await mkdtemp(path.join(os.tmpdir(), "sapbot-docker-restore-"));
    cleanups.push(() => rm(root2, { recursive: true, force: true }));
    const db2 = new SapBotDatabase(path.join(root2, "sapbot2.db"));
    cleanups.push(() => db2.close());
    const wm2 = new WorkspaceManager(root2);
    restoreInstanceBundle(db2, wm2, bundle);
    const restoredAgent = db2.listAgents().find((a) => a.name === "IsolatedBot");
    assert.equal(restoredAgent?.executionSandbox, "docker");

    // Admin PIN enforcement on PATCH /api/agents/:id
    const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    server.setAdminPin("2468");
    const info = await server.start();
    cleanups.push(() => server.stop());

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const token = info.token;

    const blockedRes = await fetch(`${baseUrl}/api/agents/${agent.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ executionSandbox: "host" }),
    });
    assert.equal(blockedRes.status, 403);
    assert.equal(orchestrator.getAgent(agent.id)?.executionSandbox, "docker");

    const allowedRes = await fetch(`${baseUrl}/api/agents/${agent.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-SapBot-Admin-Pin": "2468",
      },
      body: JSON.stringify({ executionSandbox: "host" }),
    });
    assert.equal(allowedRes.status, 200);
    assert.equal(orchestrator.getAgent(agent.id)?.executionSandbox, "host");
  });

  it("maintains singleton user-profile memory in FTS5 and ranks it highest in budget selection", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-profile-mem-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    cleanups.push(() => db.close());

    const { agent } = db.createAgent({
      name: "ProfileBot",
      role: "Assistant",
      accent: "amber",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: root,
      permissionMode: "workspace-only",
    });

    const p1 = extractUserProfileUpdates("Nama saya Rizky dan saya lebih suka pakai bun.");
    assert.ok(p1);
    db.upsertTaggedSingletonMemory(agent.id, "user-profile", p1, ["user-preference"]);

    const p2 = extractUserProfileUpdates("Always use TypeScript strict mode.", p1);
    assert.ok(p2);
    db.upsertTaggedSingletonMemory(agent.id, "user-profile", p2, ["user-preference"]);

    // Repeating same fact returns null (no churn)
    assert.equal(extractUserProfileUpdates("Saya lebih suka pakai bun.", p2), null);

    const profileRows = db.listMemories(agent.id).filter((m) => m.tags.includes("user-profile"));
    assert.equal(profileRows.length, 1);
    assert.ok(profileRows[0]?.content.includes("Rizky"));
    assert.ok(profileRows[0]?.content.includes("TypeScript strict mode"));

    // Verify SQLite FTS5 trigger updated index on singleton UPDATE
    const ftsHits = db.searchMemoriesFts(agent.id, "TypeScript");
    assert.equal(ftsHits.length, 1);
    assert.equal(ftsHits[0]?.id, profileRows[0]?.id);

    // Verify user-profile floats above regular pinned & unpinned memories under tight budget
    const fillerPinned = db.createMemory({
      agentId: agent.id,
      content: "Pinned note ".repeat(25),
      tags: ["pinned"],
    });
    const fillerRegular = db.createMemory({
      agentId: agent.id,
      content: "Random note ".repeat(25),
      tags: ["notes"],
    });
    assert.ok(fillerPinned.id && fillerRegular.id);

    const selected = selectRelevantMemoriesWithinBudget(db.listMemories(agent.id), "hello", 450, 10);
    assert.equal(selected[0]?.tags.includes("user-profile"), true);
  });

  it("refines existing SKILL.md safely with dedup/size cap and updates used skill after error recovery", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-skill-loop-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));

    const workspaceManager = new WorkspaceManager(root);
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    cleanups.push(() => db.close());

    const registry = new ProviderRegistry({
      openai: new MockSkillLoopDriver(),
    });
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry,
      routinePollMs: 0,
    });
    cleanups.push(() => orchestrator.dispose());

    orchestrator.updateServerSettings({
      skillLearningFromMemory: true,
      memoryReviewFrequency: "every-turn",
    });
    orchestrator.saveCredential({
      providerId: "openai",
      apiKey: "sk-mock-key",
    });

    const agent = orchestrator.createAgent({
      name: "SkillImprover",
      role: "Deployer",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Deploy cleanly.",
      permissionMode: "workspace-only",
    });

    const skillDir = path.join(agent.workspacePath, ".sapbot", "skills", "deploy-checks");
    await mkdir(skillDir, { recursive: true });
    const skillPath = path.join(skillDir, "SKILL.md");
    await writeFile(
      skillPath,
      "---\nname: deploy-checks\ndescription: Run deployment verification checks and test suites\n---\n\n# Deploy Checks\nRun project test verification before deploying.\n",
      "utf8",
    );

    // 1. Direct unit test of refineSkillMarkdownFile + traversal rejection
    const outsideFile = path.join(agent.workspacePath, "SKILL.md");
    await writeFile(outsideFile, "# Not a skill", "utf8");
    assert.throws(
      () =>
        refineSkillMarkdownFile({
          skillPath: outsideFile,
          agentWorkspacePath: agent.workspacePath,
          sharedSkillsRoot: workspaceManager.sharedSkillsRoot,
          learnedNotes: ["Should be rejected outside skill directory"],
        }),
      /outside authorized skill directories/i,
    );

    const directRes = refineSkillMarkdownFile({
      skillPath,
      agentWorkspacePath: agent.workspacePath,
      sharedSkillsRoot: workspaceManager.sharedSkillsRoot,
      learnedNotes: ["Always clean build cache if incremental types look stale."],
    });
    assert.equal(directRes.updated, true);

    // Duplicate note should be skipped
    const dupRes = refineSkillMarkdownFile({
      skillPath,
      agentWorkspacePath: agent.workspacePath,
      sharedSkillsRoot: workspaceManager.sharedSkillsRoot,
      learnedNotes: ["Always clean build cache if incremental types look stale."],
    });
    assert.equal(dupRes.updated, false);

    // detectUsedSkills recognizes read_local_skill calls
    const allSkills = workspaceManager.listSkills(agent.workspacePath);
    const detected = detectUsedSkills(
      [],
      [
        {
          id: "read-1",
          name: "read_local_skill",
          input: JSON.stringify({ name: "deploy-checks" }),
          status: "completed",
          output: "...",
        },
      ],
      allSkills,
    );
    assert.equal(detected.length, 1);
    assert.equal(detected[0]?.name, "deploy-checks");

    // 2. End-to-end turn with preloaded deploy-checks skill + error recovery triggers closed-loop refinement
    await orchestrator.sendMessage({
      agentId: agent.id,
      prompt: "Saya lebih suka pakai bun test. Tolong jalankan deploy checks sekarang.",
      attachmentPaths: [],
    });

    for (let i = 0; i < 60; i += 1) {
      const current = await readFile(skillPath, "utf8");
      if (current.includes("vitest.config.ts") && orchestrator.getAgent(agent.id)?.status === "idle") {
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }

    const updatedSkillMd = await readFile(skillPath, "utf8");
    assert.ok(updatedSkillMd.startsWith("---\nname: deploy-checks\n"));
    assert.ok(updatedSkillMd.includes("## Learned Notes & Edge Cases"));
    assert.ok(updatedSkillMd.includes("vitest.config.ts"));

    const userProfileMem = orchestrator.listMemories(agent.id).find((m) => m.tags.includes("user-profile"));
    assert.ok(userProfileMem);
    assert.ok(userProfileMem.content.includes("bun test"));
  });
});
