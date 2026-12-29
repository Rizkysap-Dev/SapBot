import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  listFailedWorkflowSteps,
  ResumeWorkflowRunInputSchema,
  shouldRetryFailedWorkflowStep,
  type Workflow,
  WorkflowNodeSchema,
  workflowRunCanResume,
  workflowStepHasUncertainSideEffects,
} from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { executeWorkflowGraph } from "./services/workflow-runner.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function node(
  partial: Partial<Workflow["nodes"][number]> & Pick<Workflow["nodes"][number], "id" | "kind" | "title">,
): Workflow["nodes"][number] {
  return WorkflowNodeSchema.parse({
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
    ...partial,
  });
}

function dagWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    id: "wf-recovery",
    name: "Recovery Pipeline",
    description: "",
    steps: [],
    nodes: overrides.nodes ?? [],
    edges: overrides.edges ?? [],
    graphRevision: 1,
    webhookSlug: null,
    createdAt: "2026-12-29T00:00:00.000Z",
    updatedAt: "2026-12-29T00:00:00.000Z",
    ...overrides,
  };
}

describe("Workflow recovery timeline helpers and selective retry", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it("parses retryFailedStepIds and classifies resume eligibility", () => {
    const parsed = ResumeWorkflowRunInputSchema.parse({
      confirmUncertainSideEffects: true,
      retryFailedStepIds: ["n-agent-2"],
    });
    assert.deepEqual(parsed.retryFailedStepIds, ["n-agent-2"]);
    assert.equal(parsed.rerunUncertainStepIds.length, 0);

    assert.equal(
      workflowRunCanResume({
        status: "failed",
        stepResults: [
          {
            stepId: "n1",
            stepName: "Analyze",
            agentId: "a1",
            status: "failed",
            output: "boom",
            startedAt: null,
            completedAt: null,
            sideEffectStatus: "uncertain",
          },
        ],
      }),
      true,
    );
    assert.equal(
      workflowRunCanResume({
        status: "failed",
        stepResults: [
          {
            stepId: "n1",
            stepName: "Notify",
            agentId: "a1",
            status: "interrupted",
            output: "",
            startedAt: null,
            completedAt: null,
            sideEffectStatus: "pending",
          },
        ],
      }),
      false,
    );
    assert.equal(
      workflowStepHasUncertainSideEffects({ status: "failed", sideEffectStatus: "uncertain" }),
      true,
    );
    assert.equal(workflowStepHasUncertainSideEffects({ status: "failed", sideEffectStatus: "none" }), false);
    assert.equal(shouldRetryFailedWorkflowStep("n2", ["n2"]), true);
    assert.equal(shouldRetryFailedWorkflowStep("n1", ["n2"]), false);
    assert.equal(shouldRetryFailedWorkflowStep("n1", []), true);
  });

  it("retries only the failed step and keeps completed steps intact", async () => {
    const executed: string[] = [];
    const wf = dagWorkflow({
      nodes: [
        node({ id: "n-start", kind: "trigger", title: "Start", promptTemplate: "{{input}}" }),
        node({
          id: "n-agent-1",
          kind: "agent",
          title: "Analyze",
          agentId: "agent-1",
          promptTemplate: "Analyze: {{previous}}",
        }),
        node({
          id: "n-agent-2",
          kind: "agent",
          title: "Execute",
          agentId: "agent-1",
          promptTemplate: "Execute: {{previous}}",
        }),
      ],
      edges: [
        { id: "e1", fromNodeId: "n-start", toNodeId: "n-agent-1", branch: "always" },
        { id: "e2", fromNodeId: "n-agent-1", toNodeId: "n-agent-2", branch: "always" },
      ],
    });

    const hooks = {
      runAgentPrompt: async ({ prompt }: { prompt: string }) => {
        executed.push(prompt);
        if (prompt.startsWith("Execute:")) throw new Error("execute failed");
        return "analysis-ok";
      },
      requestApproval: async () => true,
      deliverOutput: async () => {},
      onProgress: () => {},
    };

    const first = await executeWorkflowGraph(wf, "release", "agent-1", hooks);
    assert.equal(first.status, "failed");
    assert.deepEqual(executed, ["Analyze: release", "Execute: analysis-ok"]);
    assert.equal(first.results.find((step) => step.stepId === "n-agent-1")?.status, "completed");
    assert.equal(first.results.find((step) => step.stepId === "n-agent-2")?.status, "failed");
    assert.equal(first.results.find((step) => step.stepId === "n-agent-2")?.sideEffectStatus, "uncertain");

    executed.length = 0;
    await assert.rejects(
      () =>
        executeWorkflowGraph(wf, "release", "agent-1", {
          ...hooks,
          previousResults: first.results,
        }),
      /uncertain side effects/i,
    );

    const retried = await executeWorkflowGraph(wf, "release", "agent-1", {
      ...hooks,
      previousResults: first.results,
      confirmUncertainSideEffects: true,
      retryFailedStepIds: ["n-agent-2"],
      runAgentPrompt: async ({ prompt }: { prompt: string }) => {
        executed.push(prompt);
        return `ok(${prompt})`;
      },
    });
    assert.equal(retried.status, "completed");
    assert.deepEqual(executed, ["Execute: analysis-ok"]);
    assert.equal(retried.results.find((step) => step.stepId === "n-agent-1")?.output, "analysis-ok");
  });

  it("retries only the selected failed parallel step", async () => {
    const executed: string[] = [];
    const wf = dagWorkflow({
      nodes: [
        node({ id: "n-start", kind: "trigger", title: "Start", promptTemplate: "{{input}}" }),
        node({
          id: "n-left",
          kind: "agent",
          title: "Left",
          agentId: "agent-1",
          promptTemplate: "Left: {{previous}}",
        }),
        node({
          id: "n-right",
          kind: "agent",
          title: "Right",
          agentId: "agent-1",
          promptTemplate: "Right: {{previous}}",
        }),
      ],
      edges: [
        { id: "e1", fromNodeId: "n-start", toNodeId: "n-left", branch: "always" },
        { id: "e2", fromNodeId: "n-start", toNodeId: "n-right", branch: "always" },
      ],
    });

    const first = await executeWorkflowGraph(wf, "seed", "agent-1", {
      runAgentPrompt: async ({ prompt }: { prompt: string }) => {
        executed.push(prompt);
        throw new Error(`${prompt} failed`);
      },
      requestApproval: async () => true,
      deliverOutput: async () => {},
      onProgress: () => {},
    });
    assert.equal(first.status, "failed");
    assert.equal(listFailedWorkflowSteps({ stepResults: first.results }).length, 2);

    executed.length = 0;
    const retried = await executeWorkflowGraph(wf, "seed", "agent-1", {
      previousResults: first.results,
      confirmUncertainSideEffects: true,
      retryFailedStepIds: ["n-left"],
      runAgentPrompt: async ({ prompt }: { prompt: string }) => {
        executed.push(prompt);
        return `ok(${prompt})`;
      },
      requestApproval: async () => true,
      deliverOutput: async () => {},
      onProgress: () => {},
    });
    assert.equal(retried.status, "failed");
    assert.deepEqual(executed, ["Left: seed"]);
    assert.equal(retried.results.find((step) => step.stepId === "n-left")?.status, "completed");
    assert.equal(retried.results.find((step) => step.stepId === "n-right")?.status, "failed");
  });

  it("lets the owner resume a failed run after confirming uncertain side effects", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-wf-recovery-"));
    tempDirs.push(dir);
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "Workspace")),
      routinePollMs: 0,
    });

    try {
      const agent = orchestrator.createAgent({
        name: "Recovery Bot",
        role: "Ops",
        accent: "emerald",
        providerId: "openai",
        systemPrompt: "Follow recovery steps.",
        permissionMode: "workspace-only",
      });
      const wf = orchestrator.createWorkflow({
        name: "Retry Pipeline",
        description: "Selective retry",
        steps: [],
        nodes: [
          node({ id: "n-start", kind: "trigger", title: "Start", promptTemplate: "{{input}}" }),
          node({
            id: "n-agent-1",
            kind: "agent",
            title: "Analyze",
            agentId: agent.id,
            promptTemplate: "Analyze: {{previous}}",
          }),
          node({
            id: "n-agent-2",
            kind: "agent",
            title: "Execute",
            agentId: agent.id,
            promptTemplate: "Execute: {{previous}}",
          }),
        ],
        edges: [
          { id: "e1", fromNodeId: "n-start", toNodeId: "n-agent-1", branch: "always" },
          { id: "e2", fromNodeId: "n-agent-1", toNodeId: "n-agent-2", branch: "always" },
        ],
      });

      const failedRun = db.createWorkflowRun(wf.id, "release", [
        {
          stepId: "n-start",
          stepName: "Start",
          agentId: agent.id,
          status: "completed",
          output: "release",
          startedAt: "2026-12-29T01:00:00.000Z",
          completedAt: "2026-12-29T01:00:01.000Z",
          sideEffectStatus: "none",
        },
        {
          stepId: "n-agent-1",
          stepName: "Analyze",
          agentId: agent.id,
          status: "completed",
          output: "analysis-ok",
          startedAt: "2026-12-29T01:00:01.000Z",
          completedAt: "2026-12-29T01:00:02.000Z",
          sideEffectStatus: "confirmed",
        },
        {
          stepId: "n-agent-2",
          stepName: "Execute",
          agentId: agent.id,
          status: "failed",
          output: "execute failed",
          startedAt: "2026-12-29T01:00:02.000Z",
          completedAt: "2026-12-29T01:00:03.000Z",
          sideEffectStatus: "uncertain",
        },
      ]);
      db.updateWorkflowRun(failedRun.id, "failed", failedRun.stepResults, "2026-12-29T01:00:03.000Z");

      await assert.rejects(
        () => orchestrator.resumeWorkflowRun(failedRun.id, { confirmUncertainSideEffects: false }),
        /uncertain side effects/i,
      );
      await assert.rejects(
        () =>
          orchestrator.resumeWorkflowRun(failedRun.id, {
            confirmUncertainSideEffects: true,
            retryFailedStepIds: ["n-agent-1"],
          }),
        /not failed/i,
      );

      const executed: string[] = [];
      orchestrator.runQuickPrompt = (async (_agentId: string, prompt: string) => {
        executed.push(prompt);
        return `ok(${prompt})`;
      }) as typeof orchestrator.runQuickPrompt;

      await orchestrator.resumeWorkflowRun(failedRun.id, {
        confirmUncertainSideEffects: true,
        retryFailedStepIds: ["n-agent-2"],
      });

      for (let i = 0; i < 40; i += 1) {
        const check = db.getWorkflowRun(failedRun.id);
        if (check?.status === "completed" || check?.status === "failed") break;
        await new Promise((resolve) => setTimeout(resolve, 15));
      }

      const finished = db.getWorkflowRun(failedRun.id);
      assert.equal(finished?.status, "completed");
      assert.deepEqual(executed, ["Execute: analysis-ok"]);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });
});
