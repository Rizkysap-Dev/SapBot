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
type ChannelAgentDeltaEvt = Extract<WsServerEvent, { type: "channel.agent.delta" }>;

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

    // Promoting a Channel Lead automatically includes them in memberAgentIds for consistent membership counts.
    const updatedChannel = orchestrator.updateChannel({
      id: channel.id,
      ownerAgentId: lead.id,
    });
    assert.deepEqual(updatedChannel.memberAgentIds, [lead.id, specialist.id]);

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

  it("supports Ketua -> Member -> Ketua multi-hop close-the-loop, prevents repeat edge ping-pong, and runs parallel @mentions with live delta + stopChannelDispatch", async () => {
    const { db, orchestrator } = await setupEnv("sapbot-ch-overhaul-");
    const lead = orchestrator.createAgent({
      name: "KetuaBot",
      role: "Lead",
      accent: "amber",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const researcher = orchestrator.createAgent({
      name: "ResearchBot",
      role: "Researcher",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const writer = orchestrator.createAgent({
      name: "WriterBot",
      role: "Writer",
      accent: "emerald",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const channel = orchestrator.createChannel({
      name: "Editorial",
      topic: "Multi-agent workflow",
      instructions: "",
      ownerAgentId: lead.id,
      memberAgentIds: [lead.id, researcher.id, writer.id],
    });

    // 1. Ketua -> ResearchBot (hop 1) -> Ketua (hop 2), with cycle prevention if Ketua mentions ResearchBot again
    const hopSequence: Array<{ agentId: string; prompt: string }> = [];
    const deltaEvents: ChannelAgentDeltaEvt[] = [];
    orchestrator.subscribe((ev) => {
      if (ev.type === "channel.agent.delta") {
        deltaEvents.push(ev);
      }
    });
    let ketuaCount = 0;
    orchestrator.runQuickPrompt = (async (agentId, prompt, _h, overrides) => {
      hopSequence.push({ agentId, prompt });
      overrides?.onTextDelta?.("chunk ");
      if (agentId === lead.id) {
        ketuaCount += 1;
        if (ketuaCount === 1) {
          return "@ResearchBot gather findings and report back.";
        }
        // Even if Ketua mentions @ResearchBot again on hop 2, edge Ketua->ResearchBot was visited
        return "Final summary complete. (Already coordinated with @ResearchBot)";
      }
      if (agentId === researcher.id) {
        return "Findings ready. Over to @KetuaBot for final review.";
      }
      return "Done";
    }) as typeof orchestrator.runQuickPrompt;

    const multiHopReplies = await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "Prepare the Q4 summary report",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );

    assert.deepEqual(
      hopSequence.map((s) => s.agentId),
      [lead.id, researcher.id, lead.id],
    );
    assert.ok(hopSequence[0]?.prompt.includes(orchestrator.workspaceManager.sharedRoot));
    assert.equal(multiHopReplies.length, 3);
    assert.equal(deltaEvents.length, 3);

    // 2. Parallel @mention execution + stopChannelDispatch cancellation
    const activeSet = new Set<string>();
    let sawParallel = false;
    orchestrator.runQuickPrompt = (async (agentId, _prompt, _h, overrides) => {
      activeSet.add(agentId);
      if (activeSet.size >= 2) {
        sawParallel = true;
      }
      await new Promise<void>((resolve) => {
        if (overrides?.signal?.aborted) {
          resolve();
          return;
        }
        overrides?.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      activeSet.delete(agentId);
      throw new Error("Stopped by user");
    }) as typeof orchestrator.runQuickPrompt;

    const statusStages: ChannelAgentStatusEvt[] = [];
    const unsubStatus = orchestrator.subscribe((ev) => {
      if (ev.type === "channel.agent.status" && ev.channelId === channel.id) {
        statusStages.push(ev);
      }
    });

    await orchestrator.sendChannelMessage(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "@ResearchBot @WriterBot run parallel draft",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(sawParallel, true, "Multiple @mentions must start in parallel");
    const stoppedCount = orchestrator.stopChannelDispatch(channel.id);
    assert.equal(stoppedCount, 2);
    await new Promise((r) => setTimeout(r, 25));
    unsubStatus();

    assert.equal(
      statusStages.filter((s) => s.stage === "aborted").length,
      2,
      "Stopped turns emit aborted without synthetic System error",
    );
    assert.equal(
      db
        .listChannelMessages(channel.id)
        .some((m) => m.senderType === "system" && m.content.includes("error:")),
      false,
    );
  });

  it("enforces channel browserPolicy, keepMemoriesInChannel, send_to_channel mentions, and LLM compactChannel upgrade", async () => {
    const { db, orchestrator } = await setupEnv("sapbot-ch-policy-");
    const agent = orchestrator.createAgent({
      name: "OpsAgent",
      role: "Operator",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "full-access",
    });
    const helper = orchestrator.createAgent({
      name: "HelperAgent",
      role: "Assistant",
      accent: "cyan",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const restrictedChannel = orchestrator.createChannel({
      name: "StrictChannel",
      topic: "No browser + shared mem",
      instructions: "",
      ownerAgentId: agent.id,
      memberAgentIds: [agent.id, helper.id],
      browserPolicy: "restricted",
      keepMemoriesInChannel: false,
    });

    let browserCalls = 0;
    orchestrator.setBrowserActionHandler(async () => {
      browserCalls += 1;
      return { ok: true };
    });

    const baseCtx = {
      agent,
      threadId: "t-1",
      channelId: restrictedChannel.id,
      messageId: "m-1",
      signal: new AbortController().signal,
      serverSettings: db.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    };

    const blockedRes = await orchestrator.toolEngine.executeTool(
      "browser_open",
      { url: "https://example.com" },
      baseCtx,
    );
    assert.equal(blockedRes.isError, true);
    assert.match(blockedRes.content, /restricted/i);
    assert.equal(browserCalls, 0);

    // Same agent in DM still opens browser normally
    const dmRes = await orchestrator.toolEngine.executeTool(
      "browser_open",
      { url: "https://example.com" },
      { ...baseCtx, channelId: undefined },
    );
    assert.equal(dmRes.isError, false);
    assert.equal(browserCalls, 1);

    // keepMemoriesInChannel = false saves memory as private rather than channel-scoped
    const remRes = await orchestrator.toolEngine.executeTool(
      "remember",
      { content: "Shared preference from strict channel" },
      baseCtx,
    );
    assert.equal(remRes.isError, false);
    const savedMem = db.listMemories(agent.id)[0];
    assert.ok(savedMem);
    assert.equal(savedMem.scope, "private");
    assert.equal(savedMem.channelId, null);

    // send_to_channel from agent mentioning @HelperAgent dispatches helper turn
    const triggeredByTool: string[] = [];
    orchestrator.runQuickPrompt = (async (targetAgentId) => {
      triggeredByTool.push(targetAgentId);
      return "Helper ACK";
    }) as typeof orchestrator.runQuickPrompt;

    await orchestrator.toolEngine.executeTool(
      "send_to_channel",
      { channelId: restrictedChannel.id, content: "@HelperAgent please confirm" },
      baseCtx,
    );
    await new Promise((r) => setTimeout(r, 35));
    assert.deepEqual(triggeredByTool, [helper.id]);

    // LLM-upgraded compactChannel updates compactedSummary asynchronously
    orchestrator.saveCredential({ providerId: "openai", apiKey: "sk-synthetic-test" });
    for (let i = 0; i < 4; i += 1) {
      db.createChannelMessage({
        channelId: restrictedChannel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: `Historic turn ${i} details`,
      });
    }
    orchestrator.runQuickPrompt = (async () =>
      "- User requested policy enforcement.\n- Confirmed helper integration.") as typeof orchestrator.runQuickPrompt;
    const immediate = orchestrator.compactChannel(restrictedChannel.id, 1);
    assert.ok(immediate.compactedSummary.includes("Historic turn"));
    await new Promise((r) => setTimeout(r, 35));
    const upgraded = db.getChannel(restrictedChannel.id);
    assert.ok(upgraded?.compactedSummary.includes("Confirmed helper integration."));
  });
});
