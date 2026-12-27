import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AttachmentRef, InteractionRequest } from "@sapbot/contracts";
import type { MessagingBridgeManager } from "./bridges/messaging-bridge-manager.js";
import { BridgeIngressService } from "./runtime/bridge-ingress-service.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Stage 1: Channel membership sync and Bridge-to-Channel hardening", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function createSandbox() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-ch-stage1-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    const lead = orchestrator.createAgent({
      name: "AlphaLead",
      role: "Lead",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const coder = orchestrator.createAgent({
      name: "BetaCoder",
      role: "Coder",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const reviewer = orchestrator.createAgent({
      name: "GammaReviewer",
      role: "Reviewer",
      accent: "amber",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    return { dir, db, workspaceManager, orchestrator, lead, coder, reviewer };
  }

  it("keeps ownerAgentId synchronized with memberAgentIds on updateChannel", async () => {
    const { orchestrator, lead, coder, reviewer } = await createSandbox();
    const channel = orchestrator.createChannel({
      name: "engineering",
      topic: "Core dev",
      ownerAgentId: lead.id,
      memberAgentIds: [lead.id, coder.id],
    });
    assert.deepEqual(channel.memberAgentIds, [lead.id, coder.id]);

    // Promoting a non-member as owner automatically adds them to memberAgentIds
    const promoted = orchestrator.updateChannel({
      id: channel.id,
      ownerAgentId: reviewer.id,
    });
    assert.equal(promoted.ownerAgentId, reviewer.id);
    assert.ok(promoted.memberAgentIds.includes(reviewer.id));
    assert.ok(promoted.memberAgentIds.includes(lead.id));
    assert.ok(promoted.memberAgentIds.includes(coder.id));

    // Removing the current owner via memberAgentIds automatically reassigns ownerAgentId
    const reassigned = orchestrator.updateChannel({
      id: channel.id,
      memberAgentIds: [coder.id],
    });
    assert.deepEqual(reassigned.memberAgentIds, [coder.id]);
    assert.equal(reassigned.ownerAgentId, coder.id);

    // Clearing all members sets ownerAgentId to null
    const emptied = orchestrator.updateChannel({
      id: channel.id,
      memberAgentIds: [],
    });
    assert.deepEqual(emptied.memberAgentIds, []);
    assert.equal(emptied.ownerAgentId, null);
  });

  it("stages incoming bridge media into .tmp-attachments and filters blocked scripts before channel dispatch", async () => {
    const { dir, db, workspaceManager, orchestrator, lead } = await createSandbox();
    const channel = orchestrator.createChannel({
      name: "receipts",
      topic: "Finance receipts",
      ownerAgentId: lead.id,
      memberAgentIds: [lead.id],
    });
    const bridge = db.createMessagingBridge({
      name: "Telegram Finance",
      platform: "telegram",
      targetType: "channel",
      targetId: channel.id,
      botToken: "12345:fake-token",
      allowedChatId: "chat-100",
      mediaEnabled: true,
      enabled: true,
    });

    // Simulate bridge-downloaded files sitting in os.tmpdir()/sapbot-bridge-media (outside sharedRoot)
    const externalMediaDir = path.join(dir, "sapbot-bridge-media");
    await mkdir(externalMediaDir, { recursive: true });
    const receiptPath = path.join(externalMediaDir, "receipt.txt");
    const blockedScriptPath = path.join(externalMediaDir, "danger.sh");
    await writeFile(receiptPath, "Total: $42.50\n", "utf8");
    await writeFile(blockedScriptPath, "#!/bin/sh\necho nope\n", "utf8");

    const receivedPaths: string[] = [];
    const outboundMediaCalls: Array<{ chatId?: string; paths?: string[] }> = [];
    const generatedPdf = path.join(workspaceManager.sharedRoot, "summary.txt");
    await mkdir(workspaceManager.sharedRoot, { recursive: true });
    await writeFile(generatedPdf, "Summary report", "utf8");

    const stubManager = {
      sendOutbound: async (
        _bridge: unknown,
        _token: unknown,
        _text: string,
        overrideChatId?: string,
        attachmentPaths?: string[],
      ) => {
        outboundMediaCalls.push({ chatId: overrideChatId, paths: attachmentPaths });
        return { ok: true, error: null };
      },
      sendInteractivePrompt: async () => ({ ok: true, error: null }),
    } as unknown as MessagingBridgeManager;

    const ingress = new BridgeIngressService({
      db,
      bridgeManager: stubManager,
      sharedRoot: workspaceManager.sharedRoot,
      emit: () => {},
      isDisposed: () => false,
      runQuickPrompt: async () => "",
      runWorkflow: async () => {
        throw new Error("unused");
      },
      sendChannelMessage: async (input) => orchestrator.sendChannelMessage(input),
      sendChannelMessageAndCollectReplies: async (input) => {
        receivedPaths.push(...(input.attachmentPaths ?? []));
        // Validate through real ChannelDispatchService attachment boundary (non-owner external bridge)
        const posted = await orchestrator.sendChannelMessage(
          { ...input, channelId: channel.id },
          { nonInteractive: true, ownerAuthenticated: false },
        );
        assert.equal(posted.attachments.length, 1);
        const replyAtt: AttachmentRef = {
          id: "att-reply-1",
          name: "summary.txt",
          path: generatedPdf,
          mimeType: "text/plain",
          sizeBytes: 14,
        };
        return [
          {
            id: "msg-reply-1",
            channelId: channel.id,
            senderType: "agent",
            senderId: lead.id,
            senderName: lead.name,
            content: "Receipt logged.",
            replyToId: posted.id,
            mentions: [],
            reactions: {},
            attachments: [replyAtt],
            createdAt: new Date().toISOString(),
          },
        ];
      },
    });

    const reply = await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Rizky",
      chatId: "chat-100",
      text: "Log this receipt",
      attachments: [
        { filePath: receiptPath, fileName: "receipt.txt", mimeType: "text/plain" },
        { filePath: blockedScriptPath, fileName: "danger.sh", mimeType: "application/x-sh" },
      ],
    });

    assert.equal(receivedPaths.length, 1);
    assert.ok(receivedPaths[0]?.includes(".tmp-attachments"));
    assert.ok(reply?.includes("[AlphaLead] Receipt logged."));
    assert.equal(outboundMediaCalls.length, 1);
    assert.equal(outboundMediaCalls[0]?.chatId, "chat-100");
    assert.deepEqual(outboundMediaCalls[0]?.paths, [generatedPdf]);
  });

  it("handles channel bridge slash commands (/status, /stop, /compact, /new, /agent, /model) and channel approval forwarding", async () => {
    const { db, workspaceManager, orchestrator, lead, coder } = await createSandbox();
    const channel = orchestrator.createChannel({
      name: "war-room",
      topic: "Incident response",
      ownerAgentId: lead.id,
      memberAgentIds: [lead.id, coder.id],
    });
    const bridge = db.createMessagingBridge({
      name: "Telegram Ops",
      platform: "telegram",
      targetType: "channel",
      targetId: channel.id,
      botToken: "12345:fake-token",
      allowedChatId: "ops-chat-99",
      enabled: true,
    });

    let stoppedChannelId: string | null = null;
    let compactedChannelId: string | null = null;
    let lastDispatchedTargetAgentId: string | undefined;
    const forwardedPrompts: Array<{ chatId: string; interactionId: string }> = [];
    const resolvedDecisions: Array<{ interactionId: string; approved: boolean }> = [];
    const pendingList: InteractionRequest[] = [];

    const stubManager = {
      sendOutbound: async () => ({ ok: true, error: null }),
      sendInteractivePrompt: async (
        _bridge: unknown,
        _token: unknown,
        chatId: string,
        payload: { interactionId: string },
      ) => {
        forwardedPrompts.push({ chatId, interactionId: payload.interactionId });
        return { ok: true, error: null };
      },
    } as unknown as MessagingBridgeManager;

    const ingress = new BridgeIngressService({
      db,
      bridgeManager: stubManager,
      sharedRoot: workspaceManager.sharedRoot,
      emit: () => {},
      isDisposed: () => false,
      listPendingInteractions: () => pendingList,
      resolveInteraction: (input) => {
        resolvedDecisions.push({ interactionId: input.interactionId, approved: Boolean(input.approved) });
        return true;
      },
      stopChannelDispatch: (chId) => {
        stoppedChannelId = chId;
        return 2;
      },
      compactChannel: (chId) => {
        compactedChannelId = chId;
        return channel;
      },
      runQuickPrompt: async () => "",
      runWorkflow: async () => {
        throw new Error("unused");
      },
      sendChannelMessage: async (input) => orchestrator.sendChannelMessage(input),
      sendChannelMessageAndCollectReplies: async (input) => {
        lastDispatchedTargetAgentId = input.targetAgentId ?? undefined;
        return [];
      },
    });

    // 1. /status displays channel info instead of raw UUID
    const statusText = await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Owner",
      chatId: "ops-chat-99",
      text: "/status",
    });
    assert.ok(statusText?.includes("#war-room"));
    assert.ok(statusText?.includes("AlphaLead"));
    assert.ok(statusText?.includes("BetaCoder"));

    // 2. /stop invokes stopChannelDispatch
    const stopText = await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Owner",
      chatId: "ops-chat-99",
      text: "/stop",
    });
    assert.equal(stoppedChannelId, channel.id);
    assert.ok(stopText?.includes("Stopped 2"));

    // 3. /compact invokes compactChannel
    const compactText = await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Owner",
      chatId: "ops-chat-99",
      text: "/compact",
    });
    assert.equal(compactedChannelId, channel.id);
    assert.ok(compactText?.includes("#war-room"));

    // 4. /new & /model give channel-aware responses
    const newText = await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Owner",
      chatId: "ops-chat-99",
      text: "/new",
    });
    assert.ok(newText?.includes("#war-room"));
    const modelText = await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Owner",
      chatId: "ops-chat-99",
      text: "/model gpt-5",
    });
    assert.ok(modelText?.includes("#war-room"));

    // 5. /agent routes unmentioned messages to chosen member
    const setAgentText = await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Owner",
      chatId: "ops-chat-99",
      text: "/agent BetaCoder",
    });
    assert.ok(setAgentText?.includes("BetaCoder"));

    await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Owner",
      chatId: "ops-chat-99",
      text: "Check logs now",
    });
    assert.equal(lastDispatchedTargetAgentId, coder.id);

    // 6. Channel-originated InteractionRequest forwards to bridge chat and accepts numeric approval "1"
    const channelInteraction: InteractionRequest = {
      id: "ix-chan-1",
      kind: "permission",
      agentId: coder.id,
      threadId: "ephemeral-quick-thread",
      channelId: channel.id,
      messageId: "msg-ix-1",
      status: "pending",
      toolName: "run_shell",
      actionSummary: "Check systemd logs",
      details: "journalctl -u sapbot -n 50",
      allowAlways: false,
      createdAt: new Date().toISOString(),
    };
    pendingList.push(channelInteraction);

    const forwarded = await ingress.forwardInteractionToOriginBridge(channelInteraction);
    assert.equal(forwarded, true);
    assert.equal(forwardedPrompts.length, 1);
    assert.equal(forwardedPrompts[0]?.chatId, "ops-chat-99");
    assert.equal(forwardedPrompts[0]?.interactionId, "ix-chan-1");

    pendingList.push({ ...channelInteraction, id: "ix-chan-2" });
    for (const text of ["1", "2", "/approve ix-chan", "/deny"]) {
      const response = await ingress.handleIncomingBridgeMessage({
        bridge,
        senderName: "Owner",
        chatId: "ops-chat-99",
        text,
      });
      assert.match(response ?? "", /ix-chan-1/);
      assert.match(response ?? "", /ix-chan-2/);
      assert.equal(resolvedDecisions.length, 0);
      pendingList.reverse();
    }
    pendingList.pop();
    const approveReply = await ingress.handleIncomingBridgeMessage({
      bridge,
      senderName: "Owner",
      chatId: "ops-chat-99",
      text: "1",
    });
    assert.ok(approveReply?.includes("Disetujui"));
    assert.deepEqual(resolvedDecisions, [{ interactionId: "ix-chan-1", approved: true }]);
  });
});
