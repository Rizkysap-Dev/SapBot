import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  AttachmentRef,
  Channel,
  ChannelMessage,
  CreateMessagingBridgeInput,
  InteractionRequest,
  MessagingBridge,
  ResolveInteractionInput,
  SendChannelMessageInput,
  WorkflowRun,
  WsServerEvent,
} from "@sapbot/contracts";
import type {
  IncomingBridgeAttachment,
  MessagingBridgeManager,
} from "../bridges/messaging-bridge-manager.js";
import type { TurnHistoryEntry } from "../providers/driver.js";
import { BotLoopGuard } from "../providers/loop-guard.js";
import type { MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import type { SapBotDatabase } from "../storage/database.js";
import { safePublicFetch } from "../tools/network-security.js";
import { validateStagedAttachmentInput } from "../tools/tool-security.js";

export interface BridgeIngressServiceDeps {
  db: SapBotDatabase;
  bridgeManager: MessagingBridgeManager;
  sharedRoot?: string;
  emit: (event: WsServerEvent) => void;
  isDisposed: () => boolean;
  isEstopEngaged?: () => boolean;
  listPendingInteractions?: () => InteractionRequest[];
  resolveInteraction?: (input: ResolveInteractionInput) => boolean;
  cancelAgentRuns?: (agentId: string) => void;
  stopChannelDispatch?: (channelId: string) => number;
  compactChannel?: (channelId: string) => Channel;
  transcribeVoiceAudio?: (audioBase64: string, mimeType: string) => Promise<string>;
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history?: TurnHistoryEntry[],
    overrides?: {
      nonInteractive?: boolean;
      triggerOrigin?: MacNodeTriggerOrigin;
      threadId?: string;
      overrideModel?: string | null;
      attachments?: AttachmentRef[];
    },
  ) => Promise<string>;
  runWorkflow: (
    workflowId: string,
    initialInput: string,
    triggeredBy?: "manual" | "schedule" | "webhook",
  ) => Promise<WorkflowRun>;
  sendChannelMessage: (
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean },
  ) => Promise<ChannelMessage>;
  sendChannelMessageAndCollectReplies: (
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean },
  ) => Promise<ChannelMessage[]>;
}

/**
 * Manages messaging bridge ingress, per-chat flood protection, slash commands,
 * inbound media/voice transcription, interactive approvals, bridge CRUD,
 * and the reliable `outbound_deliveries` retry pump.
 */
export class BridgeIngressService {
  private readonly deps: BridgeIngressServiceDeps;
  private readonly bridgeChatTurnTimestamps = new Map<string, number[]>();
  private readonly botLoopGuard = new BotLoopGuard();
  private readonly chatAgentOverrides = new Map<string, string>();
  private readonly chatModelOverrides = new Map<string, string>();
  private readonly chatThreadOverrides = new Map<string, string>();
  private readonly activeBridgeChatsByThread = new Map<string, { bridgeId: string; chatId: string }>();
  private readonly activeBridgeChatsByChannel = new Map<string, { bridgeId: string; chatId: string }>();
  private readonly forwardedInteractionsByChat = new Map<string, Set<string>>();

  constructor(deps: BridgeIngressServiceDeps) {
    this.deps = deps;
  }

  dispose(): void {
    this.bridgeChatTurnTimestamps.clear();
    this.botLoopGuard.clear();
    this.chatAgentOverrides.clear();
    this.chatModelOverrides.clear();
    this.chatThreadOverrides.clear();
    this.activeBridgeChatsByThread.clear();
    this.activeBridgeChatsByChannel.clear();
    this.forwardedInteractionsByChat.clear();
  }

  /**
   * Forwards an incoming pending interaction request to the originating messaging bridge chat
   * (with native inline Approve/Deny buttons on Telegram/Discord/Slack or numbered reply on WhatsApp).
   */
  async forwardInteractionToOriginBridge(request: InteractionRequest): Promise<boolean> {
    const binding =
      this.activeBridgeChatsByThread.get(request.threadId) ??
      (request.channelId ? this.activeBridgeChatsByChannel.get(request.channelId) : undefined);
    if (!binding) return false;
    const found = this.deps.db
      .listMessagingBridgesWithTokens()
      .find((b) => b.bridge.id === binding.bridgeId && b.bridge.enabled);
    if (!found) return false;
    const title =
      request.kind === "permission"
        ? `Izin Aksi Agen (${request.toolName})`
        : request.kind === "request_api_key"
          ? `Kunci Diperlukan: ${request.keyName}`
          : request.title || "Konfirmasi Agen";
    const summary =
      request.kind === "permission"
        ? `Tool: ${request.toolName}\n${request.actionSummary}`
        : request.kind === "acknowledge_request"
          ? request.summary
          : request.kind === "ask_user"
            ? request.questions.map((q, idx) => `${idx + 1}. ${q.question}`).join("\n")
            : request.kind === "request_api_key"
              ? request.description
              : request.title || "Agent requires your input.";
    const res = await this.deps.bridgeManager.sendInteractivePrompt(
      found.bridge,
      found.botToken,
      binding.chatId,
      {
        interactionId: request.id,
        title,
        summary,
      },
    );
    if (res.ok) {
      const chatKey = `${binding.bridgeId}:${binding.chatId}`;
      const forwarded = this.forwardedInteractionsByChat.get(chatKey) ?? new Set<string>();
      forwarded.add(request.id);
      if (forwarded.size > 64) {
        const oldest = forwarded.values().next().value;
        if (oldest) forwarded.delete(oldest);
      }
      this.forwardedInteractionsByChat.set(chatKey, forwarded);
    }
    return res.ok;
  }

  #outcomeUnknown(error: unknown) {
    return (
      error instanceof Error &&
      (error.name === "AbortError" ||
        error.name === "TimeoutError" ||
        /timed? ?out|socket hang up|ECONNRESET/i.test(error.message))
    );
  }
  async drainOutboundDeliveries(now: Date = new Date()): Promise<number> {
    if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) return 0;

    let deliveredCount = 0;
    for (let i = 0; i < 25; i++) {
      if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) break;
      const [item] = this.deps.db.claimDueOutboundDeliveries(now.toISOString(), 1);
      if (!item) break;
      if (!this.deps.db.beginOutboundAttempt(item.id)) continue;
      try {
        await this.#executeSingleOutboundDelivery(item.targetType, item.targetId, item.payload);
      } catch (err) {
        if (this.#outcomeUnknown(err)) {
          this.deps.db.markDeliveryUncertain(item.id);
          continue;
        }
        this.deps.db.markOutboundDeliveryFailed(item.id, err instanceof Error ? err.message : String(err));
        continue;
      }
      this.deps.db.markOutboundDeliverySucceeded(item.id);
      deliveredCount++;
    }
    return deliveredCount;
  }

  async deliverOrEnqueueOutbound(input: {
    targetType: "channel" | "bridge" | "webhook";
    targetId: string;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    signal?: AbortSignal;
  }): Promise<{ deliveredImmediately: boolean; deliveryId?: string }> {
    const deliveryKey =
      typeof input.payload.deliveryKey === "string" && input.payload.deliveryKey.trim()
        ? input.payload.deliveryKey.trim()
        : null;
    input.signal?.throwIfAborted();
    const existing = deliveryKey ? this.deps.db.findOutboundByKey(deliveryKey) : undefined;
    if (existing && existing.status !== "failed")
      return { deliveredImmediately: existing.status === "delivered", deliveryId: existing.id };
    // Persist one leased outbox record before any external operation. A storage failure
    // after acknowledgement must never enqueue a second copy.
    const record = this.deps.db.enqueueOutboundDelivery({ ...input, initialLease: true });
    if (!this.deps.db.beginOutboundAttempt(record.id)) throw new Error("Delivery is already in progress.");
    try {
      await this.#executeSingleOutboundDelivery(
        input.targetType,
        input.targetId,
        input.payload,
        input.signal,
      );
    } catch (err) {
      if (input.signal?.aborted || this.#outcomeUnknown(err)) {
        this.deps.db.markDeliveryUncertain(record.id);
        throw err;
      }
      const result = this.deps.db.markOutboundDeliveryFailed(
        record.id,
        err instanceof Error ? err.message : String(err),
      );
      if (result.status === "failed") throw err;
      return { deliveredImmediately: false, deliveryId: record.id };
    }
    this.deps.db.markOutboundDeliverySucceeded(record.id);
    return { deliveredImmediately: true, deliveryId: record.id };
  }

  enqueueFailedBridgeOutbound(input: {
    bridgeId: string;
    chatId: string;
    content: string;
    error: string;
    attachmentPaths?: string[];
  }): string {
    const queued = this.deps.db.enqueueOutboundDelivery({
      targetType: "bridge",
      targetId: input.bridgeId,
      payload: {
        content: input.content,
        overrideChatId: input.chatId,
        ...(input.attachmentPaths && input.attachmentPaths.length > 0
          ? { attachmentPaths: input.attachmentPaths }
          : {}),
      },
    });
    this.deps.db.markOutboundDeliveryFailed(queued.id, input.error);
    return queued.id;
  }

  async #executeSingleOutboundDelivery(
    targetType: "channel" | "bridge" | "webhook",
    targetId: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<void> {
    signal?.throwIfAborted();
    if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) throw new Error("Delivery paused by ESTOP");
    const content = String(payload.content ?? "");
    if (targetType === "channel" && targetId) {
      await this.deps.sendChannelMessage(
        {
          channelId: targetId,
          senderType: "system",
          senderId: String(payload.senderId ?? "system:delivery"),
          senderName: String(payload.senderName ?? "SapBot Delivery"),
          content,
          attachmentPaths: [],
        },
        { nonInteractive: true },
      );
      return;
    }
    if (targetType === "bridge" && targetId) {
      const found = this.deps.db.listMessagingBridgesWithTokens().find((b) => b.bridge.id === targetId);
      if (!found) {
        throw new Error(`Messaging bridge "${targetId}" not found`);
      }
      const overrideChatId =
        typeof payload.overrideChatId === "string" && payload.overrideChatId.trim()
          ? payload.overrideChatId.trim()
          : undefined;
      const attachmentPaths = Array.isArray(payload.attachmentPaths)
        ? payload.attachmentPaths.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
        : undefined;
      const res = await this.deps.bridgeManager.sendOutbound(
        found.bridge,
        found.botToken,
        content,
        overrideChatId,
        attachmentPaths,
      );
      if (!res.ok) {
        throw new Error(res.error ?? "Bridge outbound delivery failed");
      }
      return;
    }
    if (targetType === "webhook" && targetId) {
      const webhookRes = await safePublicFetch(targetId, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(typeof payload.deliveryKey === "string" ? { "Idempotency-Key": payload.deliveryKey } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]),
      });
      await webhookRes.response.body?.cancel().catch(() => {});
      if (!webhookRes.response.ok) {
        throw new Error(`Webhook delivery failed with HTTP ${webhookRes.response.status}`);
      }
    }
  }

  async handleIncomingBridgeMessage(incoming: {
    bridge: MessagingBridge;
    senderName: string;
    chatId: string;
    text: string;
    attachments?: IncomingBridgeAttachment[];
    callbackData?: string;
  }): Promise<string | null> {
    const rawTrimmed = (incoming.callbackData || incoming.text).trim();
    const chatKey = `${incoming.bridge.id}:${incoming.chatId}`;

    // 0. Interactive Approval Resolution (Telegram/Discord/Slack inline button callbacks, /approve, /deny, or WhatsApp 1/2)
    const approvalResult = this.#tryResolvePendingBridgeApproval(
      incoming.bridge,
      incoming.chatId,
      rawTrimmed,
    );
    if (approvalResult !== null) {
      return approvalResult;
    }

    if (this.deps.isEstopEngaged?.()) {
      return "Emergency Stop (ESTOP) is active on this host. Background automations and bridge turns are paused.";
    }

    // 0b. Builtin Interactive Bridge Slash Commands (/new, /stop, /status, /agent, /model)
    const slashResult = this.#tryHandleBridgeSlashCommand(
      chatKey,
      incoming.bridge,
      incoming.senderName,
      incoming.chatId,
      rawTrimmed,
    );
    if (slashResult !== null) {
      return slashResult;
    }

    // 1. Rapid duplicate echo guard (5s) + per-chat flood guard (max 12 messages per 60s).
    // Keep enforceRateLimit: false on BotLoopGuard so normal human bridge chats can exceed 20 msgs/5min.
    const dupCheck = this.botLoopGuard.checkAndRecordAutomatedTurn(chatKey, incoming.text, {
      incrementHop: false,
      checkDuplicate: true,
      enforceRateLimit: false,
      duplicateWindowMs: 5_000,
    });
    if (!dupCheck.allowed) {
      return dupCheck.reason ?? "Bridge loop guard triggered.";
    }
    const nowMs = Date.now();
    if (this.bridgeChatTurnTimestamps.size > 512) {
      for (const [key, timestamps] of this.bridgeChatTurnTimestamps.entries()) {
        const fresh = timestamps.filter((ts) => nowMs - ts < 60_000);
        if (fresh.length === 0) {
          this.bridgeChatTurnTimestamps.delete(key);
        } else {
          this.bridgeChatTurnTimestamps.set(key, fresh);
        }
      }
    }
    const recentTs = (this.bridgeChatTurnTimestamps.get(chatKey) ?? []).filter((ts) => nowMs - ts < 60_000);
    if (recentTs.length >= 12) {
      return "Rate limit guard triggered: too many rapid messages in this bridge conversation (max 12/minute).";
    }
    recentTs.push(nowMs);
    this.bridgeChatTurnTimestamps.set(chatKey, recentTs);

    // 2. Optional workflow mention/slash trigger from bridge chats: "/workflow <name> ..." or "@workflow <name>"
    const wfTrigger = incoming.text.match(
      /^(?:\/workflow|@workflow)\s+["']?([^\s"']+)["']?(?:\s+([\s\S]*))?$/i,
    );
    if (wfTrigger?.[1]) {
      if (!incoming.bridge.allowWorkflowTriggers) {
        return "Workflow triggers are disabled on this messaging bridge. Enable allowWorkflowTriggers on the bridge to permit /workflow commands.";
      }
      const allowedIds = new Set(incoming.bridge.allowedWorkflowIds ?? []);
      const targetKey = wfTrigger[1].toLowerCase();
      const matchedWf = this.deps.db
        .listWorkflows()
        .filter((wf) => allowedIds.size === 0 || allowedIds.has(wf.id))
        .find(
          (wf) =>
            wf.id === wfTrigger[1] ||
            wf.name.toLowerCase() === targetKey ||
            wf.name.toLowerCase().replace(/\s+/g, "-") === targetKey,
        );
      if (!matchedWf) {
        return "Workflow not found or not permitted on this messaging bridge.";
      }
      const run = await this.deps.runWorkflow(matchedWf.id, wfTrigger[2]?.trim() || incoming.text, "webhook");
      return `Triggered workflow "${matchedWf.name}" (run ${run.id.slice(0, 8)}).`;
    }

    // 2b. Process inbound media attachments + auto-transcribe voice notes via Whisper/STT
    const stagedAttachmentPaths: string[] = [];
    const stagedAttachmentRefs: AttachmentRef[] = [];
    const voiceTranscripts: string[] = [];
    for (const att of incoming.attachments ?? []) {
      stagedAttachmentPaths.push(att.filePath);
      stagedAttachmentRefs.push({
        id: `bridge-att-${randomUUID().slice(0, 8)}`,
        name: att.fileName,
        path: att.filePath,
        mimeType: att.mimeType,
        sizeBytes: 0,
      });
      if (
        (att.isVoiceNote || att.mimeType.toLowerCase().startsWith("audio/")) &&
        this.deps.transcribeVoiceAudio
      ) {
        try {
          const audioBuf = await readFile(att.filePath);
          const transcript = await this.deps.transcribeVoiceAudio(audioBuf.toString("base64"), att.mimeType);
          if (transcript.trim()) {
            voiceTranscripts.push(transcript.trim());
          }
        } catch {
          // Keep audio attachment even if STT is unconfigured or fails
        }
      }
    }

    const enrichedText =
      voiceTranscripts.length > 0
        ? `${incoming.text}\n\n[Voice Note Transcript]: ${voiceTranscripts.join("\n")}`
        : incoming.text;

    if (incoming.bridge.targetType === "channel") {
      const channelId = incoming.bridge.targetId;
      this.activeBridgeChatsByChannel.set(channelId, {
        bridgeId: incoming.bridge.id,
        chatId: incoming.chatId,
      });

      const channelAttachmentPaths: string[] = [];
      const skippedAttachments: string[] = [];
      if (stagedAttachmentPaths.length > 0 && this.deps.sharedRoot) {
        const tmpAttachmentsDir = path.join(this.deps.sharedRoot, ".tmp-attachments");
        await mkdir(tmpAttachmentsDir, { recursive: true });
        for (const att of incoming.attachments ?? []) {
          try {
            const rawBuf = await readFile(att.filePath);
            const validated = validateStagedAttachmentInput(att.fileName, rawBuf.toString("base64"), false);
            const stagedDest = path.join(
              tmpAttachmentsDir,
              `bridge-${Date.now()}-${randomUUID().slice(0, 8)}-${validated.safeFileName}`,
            );
            await writeFile(stagedDest, validated.buffer);
            channelAttachmentPaths.push(stagedDest);
          } catch {
            skippedAttachments.push(att.fileName);
          }
        }
      } else {
        channelAttachmentPaths.push(...stagedAttachmentPaths);
      }

      const channelContent =
        skippedAttachments.length > 0
          ? `${enrichedText}\n\n[Skipped unsupported/oversized bridge attachment(s): ${skippedAttachments.join(", ")}]`
          : enrichedText;

      const channel = this.deps.db.getChannel(channelId);
      const overrideAgentId = this.chatAgentOverrides.get(chatKey);
      const validOverrideTarget =
        overrideAgentId &&
        channel &&
        !channelContent.includes("@") &&
        (overrideAgentId === channel.ownerAgentId || channel.memberAgentIds.includes(overrideAgentId))
          ? overrideAgentId
          : undefined;

      const replies = await this.deps.sendChannelMessageAndCollectReplies(
        {
          channelId,
          senderType: "user",
          senderId: `${incoming.bridge.platform}:${incoming.chatId}`,
          senderName: `${incoming.senderName} (${incoming.bridge.platform})`,
          content: channelContent,
          ...(validOverrideTarget ? { targetAgentId: validOverrideTarget } : {}),
          attachmentPaths: channelAttachmentPaths,
        },
        { nonInteractive: false },
      );

      if (replies.length > 0) {
        const replyAttachmentPaths = Array.from(
          new Set(
            replies
              .flatMap((m) => m.attachments ?? [])
              .map((att) => att.path)
              .filter((p): p is string => typeof p === "string" && p.trim().length > 0),
          ),
        );
        if (replyAttachmentPaths.length > 0 && incoming.bridge.mediaEnabled !== false) {
          const found = this.deps.db
            .listMessagingBridgesWithTokens()
            .find((b) => b.bridge.id === incoming.bridge.id);
          if (found) {
            await this.deps.bridgeManager
              .sendOutbound(found.bridge, found.botToken, "", incoming.chatId, replyAttachmentPaths)
              .catch(() => {});
          }
        }
        return replies.map((m) => `[${m.senderName}] ${m.content}`).join("\n\n");
      }
      return null;
    }

    // 3. Persistent per-(bridgeId, chatId) thread mapping for direct Agent targets (honoring /agent & /new overrides)
    const effectiveAgentId = this.chatAgentOverrides.get(chatKey) ?? incoming.bridge.targetId;
    const agent = this.deps.db.getAgent(effectiveAgentId);
    if (!agent) {
      throw new Error(`Target agent "${effectiveAgentId}" not found for bridge "${incoming.bridge.name}"`);
    }

    const overriddenThreadId = this.chatThreadOverrides.get(chatKey);
    const existingOverridden = overriddenThreadId ? this.deps.db.getThread(overriddenThreadId) : null;
    const thread =
      existingOverridden && existingOverridden.agentId === agent.id
        ? existingOverridden
        : this.deps.db.getOrCreateBridgeChatThread({
            bridgeId: incoming.bridge.id,
            chatId: incoming.chatId,
            agentId: agent.id,
            title: `${incoming.bridge.platform.toUpperCase()}: ${incoming.senderName} (${incoming.chatId})`,
          });

    this.activeBridgeChatsByThread.set(thread.id, {
      bridgeId: incoming.bridge.id,
      chatId: incoming.chatId,
    });

    const formattedUserPrompt = `[From ${incoming.senderName} via ${incoming.bridge.platform}]: ${enrichedText}`;
    const priorMessages = this.deps.db.listMessages(thread.id);
    const history: TurnHistoryEntry[] = priorMessages
      .filter((m) => (m.role === "user" || m.role === "assistant" || m.role === "system") && m.content.trim())
      .slice(-24)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    const userMsg = this.deps.db.createMessage({
      threadId: thread.id,
      agentId: agent.id,
      role: "user",
      content: formattedUserPrompt,
      status: "completed",
      ...(stagedAttachmentRefs.length > 0 ? { attachments: stagedAttachmentRefs } : {}),
    });
    this.deps.emit({ type: "message.created", message: userMsg });

    const overrideModel = this.chatModelOverrides.get(chatKey) ?? null;
    const reply = await this.deps.runQuickPrompt(agent.id, formattedUserPrompt, history, {
      nonInteractive: false,
      triggerOrigin: "bridge",
      threadId: thread.id,
      ...(overrideModel ? { overrideModel } : {}),
      ...(stagedAttachmentRefs.length > 0 ? { attachments: stagedAttachmentRefs } : {}),
    });

    if (reply.trim()) {
      const assistantMsg = this.deps.db.createMessage({
        threadId: thread.id,
        agentId: agent.id,
        role: "assistant",
        content: reply,
        status: "completed",
      });
      this.deps.emit({ type: "message.created", message: assistantMsg });
      this.deps.emit({ type: "message.completed", message: assistantMsg });
    }

    const updatedThread = this.deps.db.getThread(thread.id);
    if (updatedThread) {
      this.deps.emit({ type: "thread.upserted", thread: updatedThread });
    }

    return reply;
  }

  getHydratedMessagingBridge(id: string): MessagingBridge | null {
    const bridge = this.deps.db.getMessagingBridge(id);
    if (!bridge) return null;
    return {
      ...bridge,
      qrDataUrl: this.deps.bridgeManager.getQrDataUrl(bridge.id),
    };
  }

  listMessagingBridges(): MessagingBridge[] {
    return this.deps.db.listMessagingBridges().map((b) => ({
      ...b,
      qrDataUrl: this.deps.bridgeManager.getQrDataUrl(b.id),
    }));
  }

  createMessagingBridge(input: CreateMessagingBridgeInput): MessagingBridge {
    const created = this.deps.db.createMessagingBridge(input);
    this.deps.db.appendAuditLog({
      actor: "Owner",
      category: "bridge",
      action: "Create Messaging Bridge",
      detail: `Created ${created.platform} bridge "${created.name}" → ${created.targetType}:${created.targetId}`,
    });
    void this.deps.bridgeManager.syncLiveConnections();
    this.deps.emit({ type: "bridge.upserted", bridge: created });
    return created;
  }

  toggleMessagingBridge(id: string, enabled: boolean): MessagingBridge | null {
    const updated = this.deps.db.toggleMessagingBridge(id, enabled);
    void this.deps.bridgeManager.syncLiveConnections();
    const hydrated = this.getHydratedMessagingBridge(id) ?? updated;
    if (hydrated) this.deps.emit({ type: "bridge.upserted", bridge: hydrated });
    return hydrated;
  }

  deleteMessagingBridge(id: string): boolean {
    const prefix = `${id}:`;
    for (const key of this.bridgeChatTurnTimestamps.keys()) {
      if (key.startsWith(prefix)) {
        this.bridgeChatTurnTimestamps.delete(key);
      }
    }
    const deleted = this.deps.db.deleteMessagingBridge(id);
    void this.deps.bridgeManager.purgeBridgeRuntime(id).catch(() => {});
    return deleted;
  }

  async connectWhatsAppBridge(id: string): Promise<{ qrDataUrl: string | null; status: string }> {
    return this.deps.bridgeManager.connectWhatsAppBridge(id);
  }

  async disconnectWhatsAppBridge(id: string): Promise<void> {
    await this.deps.bridgeManager.disconnectWhatsAppBridge(id);
  }

  async testMessagingBridge(id: string, text?: string): Promise<{ ok: boolean; error: string | null }> {
    const found = this.deps.db.listMessagingBridgesWithTokens().find((b) => b.bridge.id === id);
    if (!found) return { ok: false, error: "Bridge not found" };
    return this.deps.bridgeManager.sendOutbound(
      found.bridge,
      found.botToken,
      text?.trim() || `SapBot message from ${os.hostname()} (${new Date().toLocaleTimeString()})`,
    );
  }

  #isInteractionAuthorizedForBridgeChat(
    bridge: MessagingBridge,
    chatId: string,
    interaction: InteractionRequest,
    allowPinnedOwnerFallback: boolean,
  ): boolean {
    const binding = this.activeBridgeChatsByThread.get(interaction.threadId);
    if (binding && binding.bridgeId === bridge.id && binding.chatId === chatId) {
      return true;
    }
    if (interaction.channelId) {
      const channelBinding = this.activeBridgeChatsByChannel.get(interaction.channelId);
      if (channelBinding && channelBinding.bridgeId === bridge.id && channelBinding.chatId === chatId) {
        return true;
      }
    }
    const chatKey = `${bridge.id}:${chatId}`;
    if (this.forwardedInteractionsByChat.get(chatKey)?.has(interaction.id)) {
      return true;
    }
    if (allowPinnedOwnerFallback && bridge.allowedChatId && bridge.allowedChatId.trim() === chatId.trim()) {
      return true;
    }
    return false;
  }

  #tryResolvePendingBridgeApproval(bridge: MessagingBridge, chatId: string, rawInput: string): string | null {
    if (!this.deps.listPendingInteractions || !this.deps.resolveInteraction) return null;
    const chatKey = `${bridge.id}:${chatId}`;

    // 1. Explicit button callback payload: sapbot:approve:<id> or sapbot:deny:<id>
    const cbMatch = rawInput.match(/^sapbot:(approve|deny):([a-zA-Z0-9-]+)$/i);
    if (cbMatch?.[1] && cbMatch[2]) {
      const approved = cbMatch[1].toLowerCase() === "approve";
      const interactionId = cbMatch[2];
      const pending = this.deps.listPendingInteractions();
      const target = pending.find((p) => p.id === interactionId);
      if (!target) {
        return "Permintaan persetujuan sudah kedaluwarsa atau telah diproses.";
      }
      if (!this.#isInteractionAuthorizedForBridgeChat(bridge, chatId, target, true)) {
        return "Permintaan persetujuan ini tidak berasal dari percakapan ini dan tidak dapat diproses dari sini.";
      }
      const ok = this.deps.resolveInteraction({
        interactionId: target.id,
        approved,
      });
      if (ok) {
        this.forwardedInteractionsByChat.get(chatKey)?.delete(target.id);
      }
      return ok
        ? approved
          ? "✅ Permintaan disetujui."
          : "❌ Permintaan ditolak."
        : "Permintaan persetujuan sudah kedaluwarsa atau telah diproses.";
    }

    const choose = (items: InteractionRequest[]) =>
      [
        "Multiple requests are pending. Use /approve or /deny followed by the full request ID.",
        ...items.map((p) => `${p.id} — ${p.kind === "permission" ? p.actionSummary.slice(0, 120) : p.kind}`),
      ].join("\n");

    // 2. Slash /approve [idPrefix] or /deny [idPrefix]
    const slashDecision = rawInput.match(/^\/(approve|deny|setuju|tolak)(?:\s+([a-zA-Z0-9-]+))?$/i);
    if (slashDecision?.[1]) {
      const verb = slashDecision[1].toLowerCase();
      const approved = verb === "approve" || verb === "setuju";
      const prefix = slashDecision[2]?.trim();
      const scopedPending = this.deps
        .listPendingInteractions()
        .filter((p) => this.#isInteractionAuthorizedForBridgeChat(bridge, chatId, p, true));
      const exact = scopedPending.find((p) => p.id === prefix);
      const matches = exact ? [exact] : scopedPending.filter((p) => !prefix || p.id.startsWith(prefix));
      if (matches.length > 1) return choose(matches);
      const target = matches[0];
      if (!target) {
        return "Tidak ada permintaan persetujuan yang sedang menunggu untuk percakapan ini.";
      }
      const ok = this.deps.resolveInteraction({ interactionId: target.id, approved });
      if (ok) {
        this.forwardedInteractionsByChat.get(chatKey)?.delete(target.id);
      }
      return ok
        ? approved
          ? `✅ Disetujui (${target.id.slice(0, 8)}).`
          : `❌ Ditolak (${target.id.slice(0, 8)}).`
        : "Permintaan sudah diproses sebelumnya.";
    }

    // 3. WhatsApp / chat quick numeric reply ("1" = approve, "2" = deny) ONLY for interactions bound/forwarded to THIS chat
    if (rawInput === "1" || rawInput === "2") {
      const strictPending = this.deps
        .listPendingInteractions()
        .filter((p) => this.#isInteractionAuthorizedForBridgeChat(bridge, chatId, p, false));
      if (strictPending.length > 1) return choose(strictPending);
      const target = strictPending[0];
      if (!target) return null;
      const approved = rawInput === "1";
      const ok = this.deps.resolveInteraction({ interactionId: target.id, approved });
      if (ok) {
        this.forwardedInteractionsByChat.get(chatKey)?.delete(target.id);
      }
      return ok
        ? approved
          ? `✅ Disetujui (${target.id.slice(0, 8)}).`
          : `❌ Ditolak (${target.id.slice(0, 8)}).`
        : null;
    }

    return null;
  }

  #tryHandleBridgeSlashCommand(
    chatKey: string,
    bridge: MessagingBridge,
    senderName: string,
    chatId: string,
    rawInput: string,
  ): string | null {
    if (!rawInput.startsWith("/")) return null;
    const [cmdRaw, ...rest] = rawInput.split(/\s+/);
    const cmd = (cmdRaw ?? "").toLowerCase();
    const arg = rest.join(" ").trim();

    if (bridge.targetType === "channel") {
      const channel = this.deps.db.getChannel(bridge.targetId);
      const channelLabel = channel ? `#${channel.name}` : bridge.targetId;
      const allAgents = this.deps.db.listAgents();
      const memberIds = channel
        ? Array.from(
            new Set([...(channel.ownerAgentId ? [channel.ownerAgentId] : []), ...channel.memberAgentIds]),
          )
        : [];
      const memberAgents = allAgents.filter((a) => memberIds.includes(a.id));
      const leadAgent = channel?.ownerAgentId
        ? allAgents.find((a) => a.id === channel.ownerAgentId)
        : memberAgents[0];

      if (cmd === "/stop") {
        const stopped = this.deps.stopChannelDispatch?.(bridge.targetId) ?? 0;
        return stopped > 0
          ? `🛑 Stopped ${stopped} active agent run(s) in **${channelLabel}**.`
          : `No active agent runs in **${channelLabel}**.`;
      }

      if (cmd === "/compact") {
        if (!channel || !this.deps.compactChannel) {
          return `Channel **${channelLabel}** is unavailable for compaction.`;
        }
        this.deps.compactChannel(channel.id);
        return `🗜️ Compacted earlier context for **${channelLabel}**.`;
      }

      if (cmd === "/new") {
        return `Channel **${channelLabel}** uses shared team history. Use \`/compact\` to summarize earlier messages, or clear history from SapBot.`;
      }

      if (cmd === "/status") {
        const pendingCount = this.deps.listPendingInteractions?.().length ?? 0;
        const unreadCount = this.deps.db.notifications.countUnread();
        const overrideId = this.chatAgentOverrides.get(chatKey);
        const overrideAgent = overrideId ? memberAgents.find((a) => a.id === overrideId) : undefined;
        const membersSummary =
          memberAgents.length > 0
            ? memberAgents.map((a) => `@${a.name}${a.id === leadAgent?.id ? " (Lead)" : ""}`).join(", ")
            : "(no members)";
        return [
          `📊 **SapBot Channel Status (${os.hostname()})**`,
          `• Channel: ${channelLabel} (${channel?.status ?? "missing"})`,
          `• Channel Lead: ${leadAgent ? leadAgent.name : "none"}`,
          `• Members: ${membersSummary}`,
          ...(overrideAgent ? [`• Default reply target override: @${overrideAgent.name}`] : []),
          `• Pending approval: ${pendingCount} · Unread notifications: ${unreadCount}`,
          `• Commands: /stop, /compact, /status, /agent <member|reset>, /approve, /deny`,
        ].join("\n");
      }

      if (cmd === "/agent") {
        const isTrustedScopedChat =
          (Boolean(bridge.allowedChatId) && bridge.allowedChatId?.trim() === chatId.trim()) ||
          (bridge.allowedSenders?.length ?? 0) > 0;
        if (!isTrustedScopedChat) {
          return "The `/agent` command is disabled on open bridges. Configure Allowed Chat ID or Allowed Senders first.";
        }
        const currentOverrideId = this.chatAgentOverrides.get(chatKey);
        if (!arg) {
          const list = memberAgents
            .map(
              (a) =>
                `• ${a.name}${a.id === currentOverrideId ? " *(default target)*" : a.id === leadAgent?.id ? " *(Lead)*" : ""} — ${a.role || a.model}`,
            )
            .join("\n");
          return `Channel **${channelLabel}** members:\n${list || "(none)"}\n\nUse \`/agent <name>\` to route unmentioned messages to a member, \`/agent reset\` to restore auto-routing, or mention \`@Name\` directly.`;
        }
        if (arg.toLowerCase() === "reset") {
          this.chatAgentOverrides.delete(chatKey);
          return `🔄 Channel routing reset to default (Channel Lead & \`@mentions\`) in **${channelLabel}**.`;
        }
        const lower = arg.toLowerCase();
        const matched = memberAgents.find(
          (a) => a.id === arg || a.name.toLowerCase() === lower || a.name.toLowerCase().includes(lower),
        );
        if (!matched) {
          return `Agent "${arg}" is not a member of **${channelLabel}**. Run \`/agent\` to list channel members.`;
        }
        this.chatAgentOverrides.set(chatKey, matched.id);
        return `🤖 Default reply target in **${channelLabel}** set to **${matched.name}** (explicit \`@mentions\` still take precedence).`;
      }

      if (cmd === "/model") {
        return `Channel **${channelLabel}** coordinates multiple agents, each using its own configured model. Update individual agent models in SapBot Settings.`;
      }

      return null;
    }

    const activeAgentId = this.chatAgentOverrides.get(chatKey) ?? bridge.targetId;
    const activeAgent = this.deps.db.getAgent(activeAgentId);

    if (cmd === "/new") {
      if (!activeAgent) return "Tidak ada agen target aktif untuk membuat sesi baru.";
      const freshThread = this.deps.db.createThread(
        activeAgent.id,
        `${bridge.platform.toUpperCase()}: ${senderName} (${chatId}) · ${new Date().toLocaleTimeString()}`,
      );
      this.chatThreadOverrides.set(chatKey, freshThread.id);
      this.deps.emit({ type: "thread.upserted", thread: freshThread });
      return `✨ Percakapan baru dimulai bersama **${activeAgent.name}** (thread ${freshThread.id.slice(0, 8)}).`;
    }

    if (cmd === "/stop") {
      if (activeAgent && this.deps.cancelAgentRuns) {
        this.deps.cancelAgentRuns(activeAgent.id);
        return `🛑 Menghentikan proses aktif pada **${activeAgent.name}**.`;
      }
      return "Tidak ada agen aktif yang berjalan.";
    }

    if (cmd === "/status") {
      const pendingCount = this.deps.listPendingInteractions?.().length ?? 0;
      const unreadCount = this.deps.db.notifications.countUnread();
      const activeModel = this.chatModelOverrides.get(chatKey) || activeAgent?.model || "(default)";
      return [
        `📊 **Status SapBot (${os.hostname()})**`,
        `• Agen aktif: ${activeAgent ? `${activeAgent.name} (${activeAgent.status})` : bridge.targetId}`,
        `• Model: ${activeModel}`,
        `• Mode izin: ${activeAgent?.permissionMode ?? "n/a"}`,
        `• Pending approval: ${pendingCount} · Notifikasi belum dibaca: ${unreadCount}`,
        `• Perintah: /new, /stop, /status, /agent <nama>, /model <id>, /approve, /deny`,
      ].join("\n");
    }

    if (cmd === "/agent") {
      const isTrustedScopedChat =
        (Boolean(bridge.allowedChatId) && bridge.allowedChatId?.trim() === chatId.trim()) ||
        (bridge.allowedSenders?.length ?? 0) > 0;
      if (!isTrustedScopedChat) {
        return "Perintah `/agent` dinonaktifkan pada bridge terbuka. Atur Allowed Chat ID atau Allowed Senders pada bridge terlebih dahulu.";
      }
      const agents = this.deps.db.listAgents();
      if (!arg) {
        const list = agents
          .map((a) => `• ${a.name}${a.id === activeAgent?.id ? " *(aktif)*" : ""} — ${a.role || a.model}`)
          .join("\n");
        return `Daftar agen tersedia:\n${list}\n\nGunakan \`/agent <nama>\` untuk beralih.`;
      }
      const lower = arg.toLowerCase();
      const matched = agents.find(
        (a) => a.id === arg || a.name.toLowerCase() === lower || a.name.toLowerCase().includes(lower),
      );
      if (!matched) {
        return `Agen "${arg}" tidak ditemukan. Ketik \`/agent\` untuk melihat daftar agen.`;
      }
      this.chatAgentOverrides.set(chatKey, matched.id);
      this.chatThreadOverrides.delete(chatKey);
      return `🤖 Beralih ke agen **${matched.name}** (${matched.model || matched.providerId}).`;
    }

    if (cmd === "/model") {
      if (!arg) {
        const cur = this.chatModelOverrides.get(chatKey) || activeAgent?.model || "(default)";
        return `Model aktif saat ini: \`${cur}\`. Gunakan \`/model <model-id>\` untuk mengganti atau \`/model reset\` untuk kembali ke bawaan agen.`;
      }
      if (arg.toLowerCase() === "reset") {
        this.chatModelOverrides.delete(chatKey);
        return `🔄 Override model direset ke bawaan agen (**${activeAgent?.model ?? "default"}**).`;
      }
      this.chatModelOverrides.set(chatKey, arg);
      return `⚡ Model untuk percakapan ini diatur ke \`${arg}\`.`;
    }

    return null;
  }
}
