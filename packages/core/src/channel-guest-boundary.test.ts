import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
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
      name: "Guest",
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
      return agentId === member.id ? "@Guest please join" : "Guest reply";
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
        content: "@Guest please answer this only",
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
      content: "@Guest please answer",
      attachmentPaths: [],
    });
    assert.equal(untrustedReplies.length, 0);
    assert.equal(calls.length, 0);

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
  } finally {
    orchestrator.dispose();
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
