import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { Workflow } from "@sapbot/contracts";
import { ConnectorsManager } from "./services/connectors-manager.js";
import {
  evaluateWorkflowCondition,
  executeWorkflowGraph,
  generateRoutinesIcsCalendar,
  sortWorkflowNodesTopologically,
} from "./services/workflow-runner.js";
import { SapBotDatabase } from "./storage/database.js";

describe("Phase 3 Visual Workflow DAGs, Routine Flows & Waits, Proxies & Connectors", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function openTempDb(): Promise<SapBotDatabase> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-phase3-"));
    tempDirs.push(dir);
    return new SapBotDatabase(path.join(dir, "sapbot.db"));
  }

  it("evaluates workflow condition expressions and sorts DAG nodes topologically", () => {
    assert.equal(evaluateWorkflowCondition("notempty", "ok"), true);
    assert.equal(evaluateWorkflowCondition("notempty", "false"), false);
    assert.equal(evaluateWorkflowCondition("contains:ERROR", "Build failed with ERROR line 4"), true);
    assert.equal(evaluateWorkflowCondition("contains:ERROR", "All checks green"), false);
    assert.equal(evaluateWorkflowCondition("equals:PASS", " pass "), true);
    assert.equal(evaluateWorkflowCondition("regex:\\d{3}-\\d{4}", "Ticket 404-9001"), true);
    assert.equal(evaluateWorkflowCondition("minlen:10", "short"), false);
    assert.equal(evaluateWorkflowCondition("minlen:5", "hello world"), true);

    const nodes: Workflow["nodes"] = [
      {
        id: "n-out",
        kind: "output",
        title: "Output",
        agentId: null,
        providerId: null,
        model: null,
        promptTemplate: "",
        conditionExpr: "",
        outputTargetType: "none",
        outputTargetId: null,
        scheduleCron: null,
        x: 600,
        y: 100,
      },
      {
        id: "n-agent",
        kind: "agent",
        title: "Worker",
        agentId: "a1",
        providerId: null,
        model: null,
        promptTemplate: "{{input}}",
        conditionExpr: "",
        outputTargetType: "none",
        outputTargetId: null,
        scheduleCron: null,
        x: 300,
        y: 100,
      },
      {
        id: "n-trig",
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
        x: 50,
        y: 100,
      },
    ];
    const edges: Workflow["edges"] = [
      { id: "e1", fromNodeId: "n-trig", toNodeId: "n-agent", branch: "always" },
      { id: "e2", fromNodeId: "n-agent", toNodeId: "n-out", branch: "always" },
    ];
    const sorted = sortWorkflowNodesTopologically(nodes, edges);
    assert.deepEqual(
      sorted.map((n) => n.id),
      ["n-trig", "n-agent", "n-out"],
    );
  });

  it("executes conditional DAG branches, approval gates, and output delivery", async () => {
    const workflow: Workflow = {
      id: "wf-dag-1",
      name: "Conditional Alert DAG",
      description: "Branches on CRITICAL",
      steps: [],
      graphRevision: 1,
      webhookSlug: "alert-hook",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      nodes: [
        {
          id: "start",
          kind: "trigger",
          title: "Trigger",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 20,
          y: 100,
        },
        {
          id: "check",
          kind: "condition",
          title: "Is Critical?",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "{{input}}",
          conditionExpr: "contains:CRITICAL",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 240,
          y: 100,
        },
        {
          id: "yes-node",
          kind: "output",
          title: "Page On-Call",
          agentId: null,
          providerId: null,
          model: null,
          promptTemplate: "ESCALATED: {{input}}",
          conditionExpr: "",
          outputTargetType: "channel",
          outputTargetId: "ch-alerts",
          scheduleCron: null,
          x: 480,
          y: 40,
        },
        {
          id: "no-node",
          kind: "agent",
          title: "Quiet Summary",
          agentId: "agent-1",
          providerId: null,
          model: null,
          promptTemplate: "Summarize: {{input}}",
          conditionExpr: "",
          outputTargetType: "none",
          outputTargetId: null,
          scheduleCron: null,
          x: 480,
          y: 200,
        },
      ],
      edges: [
        { id: "e1", fromNodeId: "start", toNodeId: "check", branch: "always" },
        { id: "e2", fromNodeId: "check", toNodeId: "yes-node", branch: "yes" },
        { id: "e3", fromNodeId: "check", toNodeId: "no-node", branch: "no" },
      ],
    };

    const delivered: Array<{ targetType: string; targetId: string | null; content: string }> = [];
    let agentRan = false;

    const run = await executeWorkflowGraph(workflow, "CRITICAL database timeout", "agent-1", {
      runAgentPrompt: async () => {
        agentRan = true;
        return "summarized";
      },
      requestApproval: async () => true,
      deliverOutput: async (params) => {
        delivered.push(params);
      },
      onProgress: () => {},
    });

    assert.equal(run.status, "completed");
    assert.equal(agentRan, false);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0]?.targetType, "channel");
    assert.equal(delivered[0]?.targetId, "ch-alerts");
    assert.match(delivered[0]?.content ?? "", /^ESCALATED: CRITICAL/);
  });

  it("persists DAG revisions, routine flow links, wakes agent waits, encrypts proxy passwords & generates .ics", async () => {
    const db = await openTempDb();
    try {
      const { agent: agentA } = db.createAgent({
        name: "Planner Bot",
        role: "Planner",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Plan",
        workspacePath: "/tmp/p3-a",
        permissionMode: "workspace-only",
      });
      const { agent: agentB } = db.createAgent({
        name: "Reviewer Bot",
        role: "Reviewer",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Review",
        workspacePath: "/tmp/p3-b",
        permissionMode: "workspace-only",
      });

      const wf = db.createWorkflow({
        name: "Visual Pipeline",
        description: "v1",
        steps: [],
        nodes: [
          {
            id: "n1",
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
            x: 50,
            y: 50,
          },
        ],
        edges: [],
        webhookSlug: "vis-pipe",
      });
      assert.equal(wf.webhookSlug, "vis-pipe");
      assert.equal(wf.graphRevision, 1);

      const updatedWf = db.updateWorkflow({
        id: wf.id,
        name: "Visual Pipeline v2",
        nodes: [
          ...wf.nodes,
          {
            id: "n2",
            kind: "agent",
            title: "Execute",
            agentId: agentA.id,
            providerId: null,
            model: null,
            promptTemplate: "{{input}}",
            conditionExpr: "",
            outputTargetType: "none",
            outputTargetId: null,
            scheduleCron: null,
            x: 280,
            y: 50,
          },
        ],
        edges: [{ id: "e1", fromNodeId: "n1", toNodeId: "n2", branch: "always" }],
      });
      assert.equal(updatedWf?.graphRevision, 2);
      assert.equal(updatedWf?.nodes.length, 2);

      const routine = db.createRoutine({
        agentId: agentA.id,
        name: "Daily Audit",
        prompt: "Check repo health, errors & latency",
        intervalMinutes: 60,
        cronExpression: "0 * * * *",
        enabled: true,
      });

      const flowLink = db.createRoutineFlowLink({
        routineId: routine.id,
        fromAgentId: agentA.id,
        toAgentId: agentB.id,
        instruction: "Verify audit results",
      });
      assert.equal(db.listRoutineFlowLinks(routine.id).length, 1);
      assert.equal(flowLink.toAgentId, agentB.id);

      const wait = db.createAgentWait({
        agentId: agentB.id,
        routineId: routine.id,
        requestText: "Wait for Daily Audit completion",
        note: "high-priority",
      });
      assert.equal(wait.status, "open");

      const woken = db.wakeMatchingWaits(agentB.id, routine.id);
      assert.equal(woken.length, 1);
      assert.equal(woken[0]?.status, "woken");
      assert.ok(woken[0]?.wokenAt);

      const ics = generateRoutinesIcsCalendar([routine], [agentA, agentB]);
      assert.match(ics, /BEGIN:VCALENDAR/);
      assert.match(ics, /SUMMARY:\[Planner Bot\] Daily Audit/);
      assert.match(ics, /RRULE:FREQ=HOURLY;INTERVAL=1/);

      // Encrypted BrowserProxy password roundtrip
      const proxy = db.createBrowserProxy({
        name: "Office SOCKS5",
        scheme: "socks5",
        host: "10.0.0.5",
        port: 1080,
        username: "proxyuser",
        password: "super-secret-proxy-password",
        enabled: true,
      });
      assert.equal(proxy.hasPassword, true);
      const secretProxy = db.getBrowserProxySecret(proxy.id);
      assert.equal(secretProxy?.password, "super-secret-proxy-password");

      // Encrypted connector & local vault lookup
      const vaultItem = db.createVaultItem({
        label: "Admin Portal",
        username: "admin@sapbot.local",
        secret: "admin-pass-123",
        domain: "admin.sapbot.local",
        notes: "",
      });
      const connectors = new ConnectorsManager(db);
      const combined = await connectors.listCombinedVaultLogins();
      assert.ok(combined.some((item) => item.id === vaultItem.id && item.source === "local-vault"));
      const resolvedLocal = await connectors.resolveAnyVaultCredential(vaultItem.id);
      assert.deepEqual(resolvedLocal, {
        username: "admin@sapbot.local",
        password: "admin-pass-123",
      });

      // MessagingBridge Phase 3 fields roundtrip
      const wa = db.createMessagingBridge({
        platform: "whatsapp",
        name: "WA Support",
        targetType: "agent",
        targetId: agentA.id,
        inboundMode: "baileys-qr",
        allowedSenders: ["628111222333"],
        mediaEnabled: true,
        enabled: true,
      });
      assert.equal(wa.inboundMode, "baileys-qr");
      assert.deepEqual(wa.allowedSenders, ["628111222333"]);
      assert.equal(wa.mediaEnabled, true);
    } finally {
      db.close();
    }
  });
});
