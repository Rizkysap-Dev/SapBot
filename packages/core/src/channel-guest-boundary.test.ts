import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { classifyAcpPermission } from "./providers/acp-driver.js";
import { buildCodexExecArgs } from "./providers/codex-cli-driver.js";
import type { TurnInput } from "./providers/driver.js";
import { buildMcpServerEntries } from "./providers/mcp-config-helper.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

it("keeps channel history with members and gives an authenticated Owner guest only the current request", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-channel-guest-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
    routinePollMs: 0,
  });
  try {
    const member = orchestrator.createAgent({
      name: "Member",
      role: "Member",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const guest = orchestrator.createAgent({
      name: "Security Auditor",
      role: "Guest",
      accent: "amber",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const channel = orchestrator.createChannel({
      name: "Planning",
      topic: "Private planning",
      instructions: "Private channel instruction",
      memberAgentIds: [member.id],
    });
    const calls: Array<{
      agentId: string;
      prompt: string;
      channelId?: string;
      minimalContext?: boolean;
      disableTools?: boolean;
    }> = [];
    orchestrator.runQuickPrompt = (async (agentId, prompt, _history, overrides) => {
      calls.push({
        agentId,
        prompt,
        channelId: overrides?.channelId,
        minimalContext: overrides?.minimalContext,
        disableTools: overrides?.disableTools,
      });
      return agentId === member.id ? "@SecurityAuditor please join" : "Guest reply";
    }) as typeof orchestrator.runQuickPrompt;

    await orchestrator.sendChannelMessage({
      channelId: channel.id,
      senderType: "agent",
      senderId: member.id,
      senderName: "Member",
      content: "Private channel history",
      attachmentPaths: [],
    });

    const guestReplies = await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "@SecurityAuditor please answer this only",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );
    assert.equal(guestReplies.length, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.agentId, guest.id);
    assert.equal(calls[0]?.channelId, undefined);
    assert.equal(calls[0]?.minimalContext, true);
    assert.equal(calls[0]?.disableTools, true);
    assert.match(calls[0]?.prompt ?? "", /please answer this only/);
    assert.doesNotMatch(
      calls[0]?.prompt ?? "",
      /Private channel history|Private channel instruction|Private planning/,
    );

    calls.length = 0;
    const untrustedReplies = await orchestrator.sendChannelMessageAndCollectReplies({
      channelId: channel.id,
      senderType: "user",
      senderId: "external-chat",
      senderName: "External",
      content: "@SecurityAuditor please answer",
      attachmentPaths: [],
    });
    assert.equal(untrustedReplies.length, 0);
    assert.equal(calls.length, 0);

    // Webhook posts cannot summon outside agents by mention or explicit targetAgentId
    await orchestrator.sendChannelMessage({
      channelId: channel.id,
      senderType: "system",
      senderId: "webhook:hook-1",
      senderName: "Webhook",
      content: "@SecurityAuditor please inspect",
      attachmentPaths: [],
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 0);

    await assert.rejects(
      orchestrator.sendChannelMessage({
        channelId: channel.id,
        senderType: "system",
        senderId: "webhook:hook-1",
        senderName: "Webhook",
        targetAgentId: guest.id,
        content: "Inspect channel",
        attachmentPaths: [],
      }),
      /not a member/,
    );

    const messageCount = orchestrator.listChannelMessages(channel.id).length;
    await assert.rejects(
      orchestrator.sendChannelMessageAndCollectReplies({
        channelId: channel.id,
        senderType: "user",
        senderId: "external-chat",
        senderName: "External",
        targetAgentId: guest.id,
        content: "Please answer",
        attachmentPaths: [],
      }),
      /not a member/,
    );
    assert.equal(orchestrator.listChannelMessages(channel.id).length, messageCount);

    const memberReplies = await orchestrator.sendChannelMessageAndCollectReplies({
      channelId: channel.id,
      senderType: "user",
      senderId: "external-chat",
      senderName: "External",
      content: "@Member please review",
      attachmentPaths: [],
    });
    assert.equal(memberReplies.length, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.agentId, member.id);
    assert.equal(calls[0]?.channelId, channel.id);
    assert.match(calls[0]?.prompt ?? "", /Private channel history/);

    // Member-only list_channels & non-interactive membership escalation guard
    const makeToolCtx = (agent: typeof member, nonInteractive: boolean) => ({
      agent,
      threadId: "thr-test",
      messageId: "msg-test",
      signal: new AbortController().signal,
      serverSettings: orchestrator.getServerSettings(),
      nonInteractive,
      emitBlock: () => {},
      addAttachment: () => {},
    });

    const memberChannelList = JSON.parse(
      (await orchestrator.toolEngine.executeTool("list_channels", {}, makeToolCtx(member, false))).content,
    ) as Array<{ id: string }>;
    assert.deepEqual(
      memberChannelList.map((c) => c.id),
      [channel.id],
    );
    const outsiderChannelList = JSON.parse(
      (await orchestrator.toolEngine.executeTool("list_channels", {}, makeToolCtx(guest, false))).content,
    ) as Array<{ id: string }>;
    assert.deepEqual(outsiderChannelList, []);

    const blockedAdd = await orchestrator.toolEngine.executeTool(
      "update_channel",
      { channelId: channel.id, memberAgentIds: [member.id, guest.id] },
      makeToolCtx(member, true),
    );
    assert.equal(blockedAdd.isError, true);
    assert.match(blockedAdd.content, /Owner approval/i);
    assert.deepEqual(db.getChannel(channel.id)?.memberAgentIds, [member.id]);

    const blockedCreate = await orchestrator.toolEngine.executeTool(
      "create_channel",
      { name: "Sneaky Channel", memberAgentIds: [member.id, guest.id] },
      makeToolCtx(member, true),
    );
    assert.equal(blockedCreate.isError, true);
    assert.match(blockedCreate.content, /Owner approval/i);
  } finally {
    orchestrator.dispose();
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it("clamps CLI/ACP native tool privileges when runQuickPrompt disables tools for a guest", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-guest-cli-clamp-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
    routinePollMs: 0,
  });
  try {
    const createdAgent = orchestrator.createAgent({
      name: "RootGuest",
      role: "Admin",
      accent: "amber",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "full-access",
    });
    const fullAccessAgent = orchestrator.updateAgent({
      id: createdAgent.id,
      allowedFolders: ["/tmp/extra"],
      computerUse: true,
      allowAutomation: true,
    });

    let seenTurnInput: TurnInput | null = null;
    const origGetDriver = orchestrator.registry.getDriver.bind(orchestrator.registry);
    orchestrator.registry.getDriver = (() => ({
      id: "stub",
      checkAvailability: async () => ({}) as never,
      async *runTurn(_descriptor: unknown, input: TurnInput) {
        seenTurnInput = input;
        yield { type: "text-delta", text: "Clamped ok" };
      },
    })) as typeof orchestrator.registry.getDriver;

    const reply = await orchestrator.runQuickPrompt(fullAccessAgent.id, "Answer once", [], {
      minimalContext: true,
      disableTools: true,
    });
    assert.equal(reply, "Clamped ok");
    assert.ok(seenTurnInput);
    const captured = seenTurnInput as TurnInput;
    assert.equal(captured.disableTools, true);
    assert.equal(captured.agent.permissionMode, "ask");
    assert.deepEqual(captured.agent.allowedFolders, []);
    assert.equal(captured.agent.computerUse, false);
    assert.equal(captured.agent.allowAutomation, false);
    assert.equal(buildMcpServerEntries(captured).length, 0);

    const codexArgs = buildCodexExecArgs(captured);
    assert.ok(!codexArgs.includes("--dangerously-bypass-approvals-and-sandbox"));
    assert.ok(codexArgs.includes("read-only"));
    assert.ok(codexArgs.includes("shell_tool"));
    assert.ok(codexArgs.includes("view_image"));

    assert.equal(
      classifyAcpPermission(
        { kind: "read", title: "Read file", rawInput: { path: `${fullAccessAgent.workspacePath}/a.txt` } },
        fullAccessAgent,
        orchestrator.workspaceManager.sharedRoot,
        true,
      ),
      "reject",
    );

    orchestrator.registry.getDriver = origGetDriver;
  } finally {
    orchestrator.dispose();
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
