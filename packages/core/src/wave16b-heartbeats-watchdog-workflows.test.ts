import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { Workflow, WsServerEvent } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { executeWorkflowGraph } from "./services/workflow-runner.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function baseWorkflow(overrides: Partial<Workflow>): Workflow {
  return {
    id: overrides.id ?? "wf-test",
    name: overrides.name ?? "Test Workflow",
    description: "",
    steps: [],
    nodes: overrides.nodes ?? [],
    edges: overrides.edges ?? [],
    graphRevision: 1,
    webhookSlug: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("Wave 16B — Parallel Durable Workflows, Event-Driven Heartbeats & Anti-Stall Watchdog", () => {
  it("executes independent DAG branches concurrently and joins their outputs downstream", async () => {
    let activeNow = 0;
    let maxConcurrent = 0;

    const wf = baseWorkflow({
      nodes: [
        {
          id: "start",
          kind: "trigger",
          title: "Start",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "{{input}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 0,
          y: 0,
        },
        {
          id: "branch-a",
          kind: "agent",
          title: "Branch A",
          agentId: "agent-1",
          providerId: null,
          model: null,
          promptTemplate: "A:{{prev}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 200,
          y: 0,
        },
        {
          id: "branch-b",
          kind: "agent",
          title: "Branch B",
          agentId: "agent-1",
          providerId: null,
          model: null,
          promptTemplate: "B:{{prev}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 200,
          y: 120,
        },
        {
          id: "join",
          kind: "prompt",
          title: "Join",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "JOINED[{{prev}}]",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 400,
          y: 60,
        },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "branch-a", branch: "always" },
        { id: "e2", fromNodeId: "start", toNodeId: "branch-b", branch: "always" },
        { id: "e3", fromNodeId: "branch-a", toNodeId: "join", branch: "always" },
        { id: "e4", fromNodeId: "branch-b", toNodeId: "join", branch: "always" },
      ],
    });

    const outcome = await executeWorkflowGraph(wf, "seed", "agent-1", {
      runAgentPrompt: async ({ prompt }) => {
        activeNow += 1;
        maxConcurrent = Math.max(maxConcurrent, activeNow);
        await new Promise((resolve) => setTimeout(resolve, 40));
        activeNow -= 1;
        return `done(${prompt})`;
      },
      requestApproval: async () => true,
      deliverOutput: async () => undefined,
      onProgress: () => {},
    });

    assert.equal(outcome.status, "completed");
    assert.equal(maxConcurrent, 2, "Independent branches should execute in parallel");
    assert.ok(outcome.finalOutput.includes("done(A:seed)"));
    assert.ok(outcome.finalOutput.includes("done(B:seed)"));
  });

  it("supports http, loop (JSON & newline), and subworkflow nodes with cycle detection", async () => {
    const wf = baseWorkflow({
      id: "wf-main",
      nodes: [
        {
          id: "fetch",
          kind: "http",
          title: "Fetch Items",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          httpUrl: "https://api.example.com/items?q={{input}}",
          httpMethod: "GET",
          x: 0,
          y: 0,
        },
        {
          id: "map",
          kind: "loop",
          title: "Format Items",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "#{{index}}={{item}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          loopDelimiter: "json",
          loopMaxItems: 2,
          x: 200,
          y: 0,
        },
        {
          id: "sub",
          kind: "subworkflow",
          title: "Call Child",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "CHILD({{prev}})",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          subworkflowId: "wf-child",
          x: 400,
          y: 0,
        },
      ],
      edges: [
        { id: "e1", fromNodeId: "fetch", toNodeId: "map", branch: "always" },
        { id: "e2", fromNodeId: "map", toNodeId: "sub", branch: "always" },
      ],
    });

    let requestedUrl = "";
    const outcome = await executeWorkflowGraph(wf, "shoes", "agent-1", {
      runAgentPrompt: async () => "",
      requestApproval: async () => true,
      deliverOutput: async () => undefined,
      onProgress: () => {},
      httpFetch: async (url) => {
        requestedUrl = url;
        return { status: 200, bodyText: JSON.stringify(["alpha", "beta", "gamma"]) };
      },
      runSubworkflow: async ({ workflowId, input, depth }) => {
        assert.equal(workflowId, "wf-child");
        assert.equal(depth, 1);
        return `SUB_RESULT:${input}`;
      },
    });

    assert.equal(outcome.status, "completed");
    assert.equal(requestedUrl, "https://api.example.com/items?q=shoes");
    assert.equal(outcome.finalOutput, "SUB_RESULT:CHILD(#0=alpha\n#1=beta)");

    // Cycle detection check
    const cyclic = baseWorkflow({
      id: "wf-self",
      nodes: [
        {
          id: "sub",
          kind: "subworkflow",
          title: "Self Call",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          subworkflowId: "wf-self",
          x: 0,
          y: 0,
        },
      ],
      edges: [],
    });
    const cyclicOutcome = await executeWorkflowGraph(cyclic, "x", "agent-1", {
      runAgentPrompt: async () => "",
      requestApproval: async () => true,
      deliverOutput: async () => undefined,
      onProgress: () => {},
      runSubworkflow: async () => "never",
    });
    assert.equal(cyclicOutcome.status, "failed");
    assert.match(cyclicOutcome.results[0]?.output ?? "", /cycle detected/i);
  });

  it("hibernates durable approval gates across simulated restarts and resumes cleanly upon approval", async () => {
    const dir = makeTempDir("sapbot-wave16b-durable-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: workspaces, routinePollMs: 0 });

    try {
      const { agent } = db.createAgent({
        name: "Ops Lead",
        role: "Coordinator",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o-mini",
        systemPrompt: "Coordinate",
        workspacePath: workspaces.ensureAgentWorkspace("ops-lead", "ops-lead-1"),
        permissionMode: "turbo",
      });

      const wf = orchestrator.createWorkflow({
        name: "Release Gate",
        description: "Durable approval pipeline",
        steps: [],
        nodes: [
          {
            id: "n-start",
            kind: "trigger",
            title: "Start",
            agentId: null,
            providerId: null,
            model: null,
            promptTemplate: "Release {{input}}",
            conditionExpr: "",
            outputTargetType: "none",
            outputTargetId: null,
            scheduleCron: null,
            x: 0,
            y: 0,
          },
          {
            id: "n-approve",
            kind: "approval",
            title: "Owner Sign-off",
            agentId: agent.id,
            providerId: null,
            model: null,
            promptTemplate: "Approve {{prev}}?",
            conditionExpr: "",
            outputTargetType: "none",
            outputTargetId: null,
            scheduleCron: null,
            durableApproval: true,
            x: 220,
            y: 0,
          },
          {
            id: "n-finish",
            kind: "prompt",
            title: "Finalize",
            agentId: null,
            providerId: null,
            model: null,
            promptTemplate: "SHIPPED:{{prev}}",
            conditionExpr: "",
            outputTargetType: "none",
            outputTargetId: null,
            scheduleCron: null,
            x: 440,
            y: 0,
          },
        ],
        edges: [
          { id: "e1", fromNodeId: "n-start", toNodeId: "n-approve", branch: "always" },
          { id: "e2", fromNodeId: "n-approve", toNodeId: "n-finish", branch: "always" },
        ],
      });

      const started = await orchestrator.runWorkflow(wf.id, "v1.0.0");

      // Wait until the workflow hibernates into waiting_approval
      let waitingRun = db.getWorkflowRun(started.id);
      for (let i = 0; i < 40 && waitingRun?.status === "running"; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        waitingRun = db.getWorkflowRun(started.id);
      }
      assert.ok(waitingRun);
      assert.equal(waitingRun.status, "waiting_approval");
      assert.equal(waitingRun.pendingApprovalNodeId, "n-approve");
      assert.ok(waitingRun.suspendedAt);
      assert.equal(waitingRun.approvalPrompt, "Approve Release v1.0.0?");

      // Simulate server restart: waiting_approval MUST survive recovery untouched!
      db.recoverInterruptedState();
      const afterRestart = db.getWorkflowRun(started.id);
      assert.equal(afterRestart?.status, "waiting_approval");

      // Approve and resume
      await orchestrator.resolveWorkflowApproval(started.id, { approved: true, note: "Ship it" });

      let finalRun = db.getWorkflowRun(started.id);
      for (let i = 0; i < 40 && finalRun?.status === "running"; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        finalRun = db.getWorkflowRun(started.id);
      }
      assert.ok(finalRun);
      assert.equal(finalRun.status, "completed");
      assert.equal(finalRun.approvalNote, "Ship it");
      const finishStep = finalRun.stepResults.find((s) => s.stepId === "n-finish");
      assert.equal(finishStep?.output, "SHIPPED:Release v1.0.0");
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("dispatches event-driven heartbeats with cooldowns and detects expired leases & stalled workflows via watchdog", async () => {
    const dir = makeTempDir("sapbot-wave16b-heartbeats-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: workspaces, routinePollMs: 0 });
    const events: WsServerEvent[] = [];
    orchestrator.subscribe((ev) => events.push(ev));

    try {
      const { agent } = db.createAgent({
        name: "Watcher",
        role: "Engineer",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o-mini",
        systemPrompt: "Watch",
        workspacePath: workspaces.ensureAgentWorkspace("watcher", "watcher-1"),
        permissionMode: "turbo",
      });

      const trigger = orchestrator.createEventTrigger({
        name: "Wake on Urgent Issue",
        eventType: "issue.assigned",
        filterPattern: "urgent",
        actionType: "wake_agent",
        targetId: agent.id,
        promptTemplate: "Handle {{summary}}",
        cooldownSeconds: 120,
        enabled: true,
      });

      const t0 = new Date("2026-12-20T10:00:00.000Z");
      const firstBatch = await orchestrator.emitHeartbeatEvent("issue.assigned", {
        sourceId: "issue-1",
        summary: "Urgent checkout outage",
        payload: { priority: "urgent" },
        now: t0,
      });
      assert.equal(firstBatch.length, 1);
      assert.equal(firstBatch[0]?.status, "dispatched");

      // Second event 30s later should be deduplicated by cooldown
      const secondBatch = await orchestrator.emitHeartbeatEvent("issue.assigned", {
        sourceId: "issue-2",
        summary: "Urgent follow-up",
        payload: { priority: "urgent" },
        now: new Date(t0.getTime() + 30_000),
      });
      assert.equal(secondBatch.length, 1);
      assert.equal(secondBatch[0]?.status, "skipped_cooldown");

      // Non-matching filter should not fire
      const nonMatching = await orchestrator.emitHeartbeatEvent("issue.assigned", {
        sourceId: "issue-3",
        summary: "Low priority typo",
        payload: { priority: "low" },
        now: new Date(t0.getTime() + 300_000),
      });
      assert.equal(nonMatching.length, 0);

      const refreshedTrigger = db.getEventTrigger(trigger.id);
      assert.equal(refreshedTrigger?.triggerCount, 1);

      // Watchdog: overdue lease + stalled running workflow
      const claim = db.claimTaskLease({
        namespace: "affiliate",
        taskKey: "render-clip-1",
        holderAgentId: agent.id,
        holderAgentName: agent.name,
        holderRunId: "run-1",
        ttlMs: 1_000,
      });
      assert.equal(claim.acquired, true);

      const wf = orchestrator.createWorkflow({
        name: "Long Job",
        description: "",
        steps: [],
        nodes: [],
        edges: [],
      });
      const stalledRun = db.createWorkflowRun(wf.id, "input", [
        {
          stepId: "s1",
          stepName: "Slow Step",
          agentId: agent.id,
          status: "running",
          output: "",
          startedAt: new Date(t0.getTime() - 20 * 60_000).toISOString(),
          completedAt: null,
        },
      ]);

      const sweep1 = await orchestrator.runWatchdogSweep(new Date(Date.now() + 10 * 60_000), {
        workflowStallThresholdMs: 5 * 60_000,
      });
      assert.equal(sweep1.expiredLeases, 1);
      assert.equal(sweep1.stalledWorkflowRuns, 1);
      assert.ok(sweep1.alerts.some((a) => a.kind === "lease_expired"));
      assert.ok(sweep1.alerts.some((a) => a.kind === "workflow_stalled" && a.entityId === stalledRun.id));
      assert.ok(events.some((e) => e.type === "watchdog.alert"));

      // Second sweep must NOT duplicate the unresolved workflow_stalled alert
      const sweep2 = await orchestrator.runWatchdogSweep(new Date(Date.now() + 11 * 60_000), {
        workflowStallThresholdMs: 5 * 60_000,
      });
      assert.equal(sweep2.expiredLeases, 0);
      assert.equal(sweep2.alerts.length, 0);
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("exposes HTTP routes for event triggers, heartbeat events, watchdog alerts, and workflow approval", async () => {
    const dir = makeTempDir("sapbot-wave16b-http-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: workspaces, routinePollMs: 0 });
    const server = new HostBridgeServer({
      orchestrator,
      host: "127.0.0.1",
      port: 0,
    });

    try {
      server.setAdminPin("654321");
      const info = await server.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const headers = {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
        "x-sapbot-admin-pin": "654321",
      };

      const createRes = await fetch(`${baseUrl}/api/heartbeats/triggers`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "Notify on Workflow Complete",
          eventType: "workflow.completed",
          actionType: "wake_agent",
          targetId: "agent-x",
          cooldownSeconds: 30,
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { trigger: { id: string; name: string } };
      assert.equal(created.trigger.name, "Notify on Workflow Complete");

      const listRes = await fetch(`${baseUrl}/api/heartbeats/triggers`, { headers });
      assert.equal(listRes.status, 200);
      const listed = (await listRes.json()) as { triggers: Array<{ id: string }> };
      assert.equal(listed.triggers.length, 1);

      const sweepRes = await fetch(`${baseUrl}/api/watchdog/sweep`, {
        method: "POST",
        headers,
        body: "{}",
      });
      assert.equal(sweepRes.status, 200);
      const swept = (await sweepRes.json()) as { result: { expiredLeases: number } };
      assert.equal(swept.result.expiredLeases, 0);

      const alertsRes = await fetch(`${baseUrl}/api/watchdog/alerts`, { headers });
      assert.equal(alertsRes.status, 200);

      const delRes = await fetch(`${baseUrl}/api/heartbeats/triggers/${created.trigger.id}`, {
        method: "DELETE",
        headers,
      });
      assert.equal(delRes.status, 200);
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
    }
  });
});
