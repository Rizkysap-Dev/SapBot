import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { WsServerEvent } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

type ChannelAgentStatusEvt = Extract<WsServerEvent, { type: "channel.agent.status" }>;

describe("Channel Experience Upgrade & create_agent optional description", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupEnv(prefix: string) {
    const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
      routinePollMs: 0,
    });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
      return rm(dir, { recursive: true, force: true });
    });
    return { db, orchestrator };
  }

  it("persists optional description via create_agent tool and respects schema bounds", async () => {
    const { db, orchestrator } = await setupEnv("sapbot-create-agent-desc-");
    const caller = orchestrator.createAgent({
      name: "Coordinator",
      role: "Lead",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "full-access",
    });

    const makeToolCtx = (messageId: string) => ({
      agent: caller,
      threadId: "thread-1",
      messageId,
      nonInteractive: false,
      triggerOrigin: "owner" as const,
      signal: new AbortController().signal,
      serverSettings: orchestrator.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    });

    const longDesc = `  Detailed specialist summary ${"x".repeat(520)}  `;
    const toolRes = await orchestrator.toolEngine.executeTool(
      "create_agent",
      {
        name: "QA Auditor",
        role: "Quality Engineer",
        description: longDesc,
        systemPrompt: "Audit code carefully.",
      },
      makeToolCtx("msg-1"),
    );
    assert.equal(toolRes.isError, false);
    const created = JSON.parse(toolRes.content) as { id: string; description: string };
    assert.equal(created.description.length, 500);
    assert.ok(created.description.startsWith("Detailed specialist summary"));

    const persisted = db.getAgent(created.id);
    assert.equal(persisted?.description, created.description);

    // Description remains optional when omitted
    const minimalRes = await orchestrator.toolEngine.executeTool(
      "create_agent",
      { name: "Helper", role: "Helper" },
      makeToolCtx("msg-2"),
    );
    assert.equal(minimalRes.isError, false);
    const minimalParsed = JSON.parse(minimalRes.content) as { id: string; description: string };
    assert.equal(minimalParsed.description, "");
  });

  it("emits live per-process channel status events (queued -> thinking -> tool -> terminal) and clears remaining queued targets on pause", async () => {
    const { orchestrator } = await setupEnv("sapbot-ch-live-status-");
    const lead = orchestrator.createAgent({
      name: "LeadBot",
      role: "Channel Lead",
      accent: "emerald",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const worker = orchestrator.createAgent({
      name: "WorkerBot",
      role: "Worker",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const channel = orchestrator.createChannel({
      name: "OpsRoom",
      topic: "Incident coordination",
      instructions: "",
      ownerAgentId: lead.id,
      memberAgentIds: [lead.id, worker.id],
    });

    const statusEvents: ChannelAgentStatusEvt[] = [];
    orchestrator.subscribe((evt) => {
      if (evt.type === "channel.agent.status") {
        statusEvents.push(evt);
      }
    });

    orchestrator.runQuickPrompt = (async (agentId, _prompt, _history, overrides) => {
      if (agentId === lead.id) {
        overrides?.onStatusChange?.({ stage: "tool", toolName: "grep_search" });
        overrides?.onStatusChange?.({ stage: "thinking" });
        return "Checked logs.";
      }
      throw new Error("worker crashed");
    }) as typeof orchestrator.runQuickPrompt;

    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "@LeadBot @WorkerBot investigate failure",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );

    const leadStages = statusEvents.filter((e) => e.agentId === lead.id).map((e) => e.stage);
    const workerStages = statusEvents.filter((e) => e.agentId === worker.id).map((e) => e.stage);
    assert.deepEqual(leadStages, ["queued", "thinking", "tool", "thinking", "completed"]);
    assert.equal(
      statusEvents.find((e) => e.agentId === lead.id && e.stage === "tool")?.toolName,
      "grep_search",
    );
    assert.deepEqual(workerStages, ["queued", "thinking", "failed"]);

    // Verify pausing channel mid-dispatch aborts queued second agent instead of leaving zombie state
    statusEvents.length = 0;
    orchestrator.runQuickPrompt = (async (agentId) => {
      if (agentId === lead.id) {
        orchestrator.updateChannel({ id: channel.id, status: "paused" });
      }
      return "Paused cleanly";
    }) as typeof orchestrator.runQuickPrompt;

    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "@LeadBot @WorkerBot check while pausing",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );

    assert.deepEqual(
      statusEvents.filter((e) => e.agentId === lead.id).map((e) => e.stage),
      ["queued", "thinking", "completed"],
    );
    assert.deepEqual(
      statusEvents.filter((e) => e.agentId === worker.id).map((e) => e.stage),
      ["queued", "aborted"],
    );
  });

  it("includes Channel Lead (ownerAgentId) prompt context and quoted replies while preserving @mention precedence", async () => {
    const { db, orchestrator } = await setupEnv("sapbot-ch-owner-precedence-");
    const specialist = orchestrator.createAgent({
      name: "SecurityPro",
      role: "Security Auditor",
      accent: "violet",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const lead = orchestrator.createAgent({
      name: "ArchitectLead",
      role: "Coordinator",
      accent: "emerald",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const channel = orchestrator.createChannel({
      name: "CoreTeam",
      topic: "Architecture",
      instructions: "",
      ownerAgentId: null,
      memberAgentIds: [specialist.id],
    });

    // The lead resolves as a channel participant without rewriting explicit membership.
    const updatedChannel = orchestrator.updateChannel({
      id: channel.id,
      ownerAgentId: lead.id,
    });
    assert.deepEqual(updatedChannel.memberAgentIds, [specialist.id]);

    const dispatched: Array<{ agentId: string; prompt: string }> = [];
    orchestrator.runQuickPrompt = (async (agentId, prompt) => {
      dispatched.push({ agentId, prompt });
      return `Reply from ${agentId}`;
    }) as typeof orchestrator.runQuickPrompt;

    // 1. Unmentioned message routes to ownerAgentId with Lead self-instruction
    const initialReplies = await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "Summarize sprint goals",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0]?.agentId, lead.id);
    assert.ok(dispatched[0]?.prompt.includes("You are the Channel Lead (Ketua Kanal)"));
    assert.ok(dispatched[0]?.prompt.includes("@ArchitectLead"));

    // 2. Explicit @mention beats ownerAgentId, preserves Lead context, and includes replyToId quote snippet
    dispatched.length = 0;
    const leadReply = initialReplies[0];
    assert.ok(leadReply);
    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        replyToId: leadReply.id,
        content: "@SecurityPro review auth scope from that reply",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );

    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0]?.agentId, specialist.id);
    assert.ok(dispatched[0]?.prompt.includes("Channel Lead (Ketua Kanal): @ArchitectLead."));
    assert.ok(!dispatched[0]?.prompt.includes("You are the Channel Lead"));
    assert.ok(dispatched[0]?.prompt.includes(`[Replying to ${lead.name}:`));

    const storedMessages = db.listChannelMessages(channel.id);
    assert.ok(storedMessages.some((m) => m.replyToId === leadReply.id && m.senderType === "user"));
  });
});
