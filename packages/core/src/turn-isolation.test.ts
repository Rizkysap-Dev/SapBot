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
