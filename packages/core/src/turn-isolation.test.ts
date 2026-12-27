import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SwarmService } from "./services/swarm-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "turn-scope-"));
  const db = new SapBotDatabase(path.join(root, "test.db"));
  const { agent, defaultThread } = db.createAgent({
    name: "Alpha",
    role: "Writer",
    accent: "sky",
    providerId: "openai",
    model: "gpt-4o",
    systemPrompt: "",
    permissionMode: "workspace-only",
    workspacePath: root,
  });
  return {
    root,
    db,
    agent,
    defaultThread,
    close: () => {
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

it("applies the requested thread scope before building a quick prompt", async () => {
  const { root, db, agent, defaultThread, close } = fixture();
  const registry = new ProviderRegistry();
  const driver = registry.getDriver("openai");
  const seen: string[] = [];
  registry.getDriver = () => ({
    id: driver.id,
    checkAvailability: driver.checkAvailability.bind(driver),
    async *runTurn(_, input) {
      seen.push(input.turnContext ?? "");
      yield { type: "text-delta", text: "ok" };
    },
  });
  const host = new SapBotOrchestrator({
    db,
    workspaceManager: new WorkspaceManager(root),
    registry,
    routinePollMs: 0,
  });
  try {
    const other = db.createThread(agent.id, "Other");
    db.createMemory({
      agentId: agent.id,
      threadId: other.id,
      content: "otherMarker",
      scope: "private",
      tags: [],
    });
    db.createMemory({
      agentId: agent.id,
      threadId: defaultThread.id,
      content: "hereMarker",
      scope: "private",
      tags: ["thread-private"],
    });
    db.createMemory({ agentId: agent.id, content: "sharedMarker", scope: "shared-global", tags: [] });
    await host.runQuickPrompt(agent.id, "read", [], { threadId: defaultThread.id });
    await host.runQuickPrompt(agent.id, "read");
    assert.match(seen[0] ?? "", /hereMarker/);
    assert.doesNotMatch(seen[0] ?? "", /otherMarker/);
    assert.doesNotMatch(seen[1] ?? "", /otherMarker|hereMarker/);
    for (const context of seen) assert.match(context, /sharedMarker/);
  } finally {
    await host.disposeAsync();
    close();
  }
});

it("keeps swarm cancellation final even when synthesis returns late", async () => {
  const { db, agent, close } = fixture();
  const input = {
    title: "Draft",
    goal: "Write a report",
    coordinatorAgentId: agent.id,
    workers: [{ agentId: agent.id, name: "Worker", taskBrief: "Draft", workspaceMode: "inherit" as const }],
  };
  let notify!: () => void;
  let release!: (value: string) => void;
  const ready = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const finish = new Promise<string>((resolve) => {
    release = resolve;
  });
  const service = new SwarmService({
    db,
    runQuickPrompt: async (_, prompt) => {
      if (prompt.includes("<swarm_synthesis")) {
        notify();
        return finish;
      }
      return "worker result";
    },
  });
  try {
    const running = await service.launchSwarm(input, { awaitCompletion: false });
    await ready;
    assert.equal(service.cancelSwarm(running.id)?.status, "cancelled");
    release("late answer");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const cancelled = db.swarms.getSwarmDetail(running.id);
    assert.equal(cancelled?.status, "cancelled");
    assert.notEqual(cancelled?.summary, "late answer");
    const completed = await service.launchSwarm(input);
    assert.equal(completed.status, "completed");
    assert.equal(service.cancelSwarm(completed.id)?.status, "completed");
  } finally {
    service.dispose();
    close();
  }
});

it("refuses an isolated worker in a non-repository without starting a turn", async () => {
  const { db, agent, close } = fixture();
  let calls = 0;
  const service = new SwarmService({
    db,
    runQuickPrompt: async () => {
      calls++;
      return "unexpected";
    },
  });
  try {
    const result = await service.launchSwarm({
      title: "Review",
      goal: "Review documents",
      coordinatorAgentId: agent.id,
      workers: [
        { agentId: agent.id, name: "worker", taskBrief: "Review documents", workspaceMode: "worktree" },
      ],
    });
    assert.equal(result.status, "failed");
    assert.match(result.workers[0]?.error ?? "", /worktree/i);
    assert.equal(calls, 0);
  } finally {
    service.dispose();
    close();
  }
});

it("reconciles interrupted local tasks twice and ignores late worker completion", () => {
  const { db, agent, close } = fixture();
  try {
    const swarm = db.swarms.createSwarmSession({
      title: "Review",
      goal: "Check documents",
      coordinatorAgentId: agent.id,
      workers: [
        { agentId: agent.id, name: "worker", taskBrief: "Review documents", workspaceMode: "inherit" },
      ],
    });
    const worker = swarm.workers[0];
    assert.ok(worker);
    db.swarms.updateSwarmWorker(worker.id, { status: "running" });
    for (const state of ["working", "submitted"] as const)
      db.a2aTasks.upsertTask({
        agentId: agent.id,
        id: state,
        sessionId: null,
        status: { state, timestamp: new Date().toISOString() },
        history: [],
        artifacts: [],
        metadata: {},
      });
    db.reload();
    db.recoverInterruptedState();
    db.swarms.updateSwarmWorker(worker.id, { status: "completed", output: "late" });
    db.reload();
    db.recoverInterruptedState();
    const recovered = db.swarms.getSwarmDetail(swarm.id);
    assert.equal(recovered?.status, "failed");
    assert.equal(recovered?.workers[0]?.status, "failed");
    assert.equal(db.a2aTasks.getTask("working")?.status.state, "failed");
    assert.equal(db.a2aTasks.getTask("submitted")?.status.state, "submitted");
  } finally {
    close();
  }
});

it("cancels only the requested task before or after acquiring a slot", async () => {
  const { db, agent, root, close } = fixture();
  const registry = new ProviderRegistry();
  const driver = registry.getDriver("openai");
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  registry.getDriver = () => ({
    id: driver.id,
    checkAvailability: driver.checkAvailability.bind(driver),
    async *runTurn(_, input) {
      calls.push(input.prompt);
      await Promise.race([
        gate,
        new Promise<void>((resolve) =>
          input.signal.addEventListener("abort", () => resolve(), { once: true }),
        ),
      ]);
      input.signal.throwIfAborted();
      yield { type: "text-delta", text: "ok" };
    },
  });
  db.updateServerSettings({ maxParallelTasks: 2 });
  const host = new SapBotOrchestrator({
    db,
    registry,
    workspaceManager: new WorkspaceManager(root),
    routinePollMs: 0,
  });
  const send = (id: string) =>
    host.a2a.handleJsonRpc({
      jsonrpc: "2.0",
      id,
      method: "tasks/send",
      params: { id, agentId: agent.id, prompt: id },
    });
  try {
    const running = [send("first"), send("second"), send("waiting")];
    for (let n = 0; n < 100 && calls.length < 2; n++) await new Promise((resolve) => setTimeout(resolve, 5));
    host.a2a.cancelTask("waiting");
    host.a2a.cancelTask("first");
    release();
    await Promise.all(running);
    assert.deepEqual(calls, ["first", "second"]);
    assert.deepEqual(
      ["first", "second", "waiting"].map((id) => host.a2a.getTask(id)?.status.state),
      ["canceled", "completed", "canceled"],
    );
  } finally {
    release();
    await host.disposeAsync();
    close();
  }
});

it("preserves a single active fact when reverting a correction", () => {
  const { db, agent, close } = fixture();
  try {
    const facts = [9000, 9001, 9000].map((port) =>
      db.createMemory({ agentId: agent.id, content: `Default port is ${port}`, tags: [] }),
    );
    db.reload();
    assert.deepEqual(
      db.listVisibleMemories(agent.id).map((m) => m.content),
      ["Default port is 9000"],
    );
    assert.equal(facts[2]?.supersedesId, facts[1]?.id);
    assert.notEqual(facts[2]?.id, facts[0]?.id);
  } finally {
    close();
  }
});

it("blocks asynchronous delegation cycles while allowing independent branches", async () => {
  const { db, agent, root, close } = fixture();
  const registry = new ProviderRegistry();
  const driver = registry.getDriver("openai");
  const host = new SapBotOrchestrator({
    db,
    registry,
    workspaceManager: new WorkspaceManager(root),
    routinePollMs: 0,
  });
  const peers = ["Beta", "Gamma"].map((name) =>
    host.createAgent({
      name,
      role: "Editor",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    }),
  );
  const visited: string[] = [];
  const rejected: boolean[] = [];
  registry.getDriver = () => ({
    id: driver.id,
    checkAvailability: driver.checkAvailability.bind(driver),
    async *runTurn(_, input) {
      if (input.prompt.includes("handoff")) {
        visited.push(input.agent.id);
        if (visited.length <= 3) {
          for (const target of input.agent.id === agent.id ? peers : [agent]) {
            const result = await input.executeTool?.("delegate_to_agent", {
              targetAgent: target.id,
              taskPrompt: "handoff",
              waitForCompletion: false,
            });
            if (target.id === agent.id) rejected.push(Boolean(result?.isError));
          }
        }
      }
      yield { type: "text-delta", text: "ok" };
    },
  });
  try {
    await host.sendMessage({ agentId: agent.id, prompt: "handoff", attachmentPaths: [] });
    for (let i = 0; i < 150 && rejected.length < 2; i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(rejected, [true, true]);
    assert.deepEqual(visited.sort(), [agent.id, ...peers.map((p) => p.id)].sort());
  } finally {
    await host.disposeAsync();
    close();
  }
});

it("replaces failed attempt text in both the stream and durable reply", async () => {
  const { db, agent, root, close } = fixture();
  db.updateServerSettings({ backupModels: [{ providerId: "openai", model: "gpt-4.1" }] });
  const registry = new ProviderRegistry();
  const driver = registry.getDriver("openai");
  registry.getDriver = () => ({
    id: driver.id,
    checkAvailability: driver.checkAvailability.bind(driver),
    async *runTurn(_, input) {
      if (input.agent.model === agent.model) {
        yield { type: "text-delta", text: "failed draft" };
        yield { type: "error", message: "offline" };
        return;
      }
      yield { type: "text-delta", text: "corrected answer" };
    },
  });
  const host = new SapBotOrchestrator({
    db,
    registry,
    workspaceManager: new WorkspaceManager(root),
    routinePollMs: 0,
  });
  let stream = "";
  try {
    const done = new Promise<string>((resolve) =>
      host.subscribe((event) => {
        if (event.type === "message.delta") {
          if (event.resetText) stream = "";
          stream += event.textDelta ?? "";
        }
        if (event.type === "message.completed" && event.message.role === "assistant")
          resolve(event.message.id);
      }),
    );
    await host.sendMessage({ agentId: agent.id, prompt: "review", attachmentPaths: [] });
    const reply = db.getMessage(await done);
    assert.equal(reply?.content, "corrected answer");
    assert.equal(stream, "corrected answer");
  } finally {
    await host.disposeAsync();
    close();
  }
});

it("restores delegation ancestry before dispatching queued mail after restart", async () => {
  const { db, agent, defaultThread, root, close } = fixture();
  const peers = ["Beta", "Gamma"].map(
    (name) =>
      db.createAgent({
        name,
        role: "Editor",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: root,
        permissionMode: "workspace-only",
      }).agent,
  );
  const target = peers[0];
  const intermediate = peers[1];
  assert.ok(target && intermediate);
  const message = db.createMessage({
    agentId: agent.id,
    threadId: defaultThread.id,
    role: "user",
    content: "mail",
    status: "completed",
  });
  db.enqueueMessage({
    agentId: agent.id,
    threadId: defaultThread.id,
    prompt: "mail",
    attachments: [],
    context: {
      userMessageId: message.id,
      nonInteractive: true,
      triggerOrigin: "bridge",
      trace: { rootId: "first", chain: [target.id, intermediate.id, agent.id] },
    },
  });
  db.reload();
  const registry = new ProviderRegistry();
  const driver = registry.getDriver("openai");
  let blocked = false;
  registry.getDriver = () => ({
    id: driver.id,
    checkAvailability: driver.checkAvailability.bind(driver),
    async *runTurn(_, input) {
      if (input.agent.id === agent.id) {
        const outcome = await input.executeTool?.("delegate_to_agent", {
          targetAgent: target.id,
          taskPrompt: "cycle",
          waitForCompletion: false,
        });
        blocked = Boolean(outcome?.isError);
      }
      yield { type: "text-delta", text: "ok" };
    },
  });
  const host = new SapBotOrchestrator({
    db,
    registry,
    workspaceManager: new WorkspaceManager(root),
    routinePollMs: 0,
  });
  try {
    for (let i = 0; i < 100 && db.listPendingQueue(agent.id).length; i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(blocked, true);
    assert.equal(db.listAgentMail(target.id).length, 0);
  } finally {
    await host.disposeAsync();
    close();
  }
});
