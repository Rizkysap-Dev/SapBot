import os from "node:os";
import type {
  ChannelMessage,
  CreateMessagingBridgeInput,
  MessagingBridge,
  SendChannelMessageInput,
  WorkflowRun,
  WsServerEvent,
} from "@sapbot/contracts";
import type { MessagingBridgeManager } from "../bridges/messaging-bridge-manager.js";
import type { TurnHistoryEntry } from "../providers/driver.js";
import { BotLoopGuard } from "../providers/loop-guard.js";
import type { SapBotDatabase } from "../storage/database.js";
import { safePublicFetch } from "../tools/network-security.js";

export interface BridgeIngressServiceDeps {
  db: SapBotDatabase;
  bridgeManager: MessagingBridgeManager;
  emit: (event: WsServerEvent) => void;
  isDisposed: () => boolean;
  isEstopEngaged?: () => boolean;
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history?: TurnHistoryEntry[],
    overrides?: {
      nonInteractive?: boolean;
      threadId?: string;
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
 * Manages messaging bridge ingress, per-chat flood protection, bridge CRUD,
 * and the reliable `outbound_deliveries` retry pump.
 */
export class BridgeIngressService {
  private readonly deps: BridgeIngressServiceDeps;
  private readonly bridgeChatTurnTimestamps = new Map<string, number[]>();
  private readonly botLoopGuard = new BotLoopGuard();

  constructor(deps: BridgeIngressServiceDeps) {
    this.deps = deps;
  }

  dispose(): void {
    this.bridgeChatTurnTimestamps.clear();
    this.botLoopGuard.clear();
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
  }): Promise<string | null> {
    if (this.deps.isEstopEngaged?.()) {
      return "Emergency Stop (ESTOP) is active on this host. Background automations and bridge turns are paused.";
    }
    // 1. Rapid duplicate echo guard (5s) + per-chat flood guard (max 12 messages per 60s).
    // Keep enforceRateLimit: false on BotLoopGuard so normal human bridge chats can exceed 20 msgs/5min.
    const chatKey = `${incoming.bridge.id}:${incoming.chatId}`;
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

    if (incoming.bridge.targetType === "channel") {
      const replies = await this.deps.sendChannelMessageAndCollectReplies(
        {
          channelId: incoming.bridge.targetId,
          senderType: "user",
          senderId: `${incoming.bridge.platform}:${incoming.chatId}`,
          senderName: `${incoming.senderName} (${incoming.bridge.platform})`,
          content: incoming.text,
          attachmentPaths: [],
        },
        { nonInteractive: true },
      );
      if (replies.length > 0) {
        return replies.map((m) => `[${m.senderName}] ${m.content}`).join("\n\n");
      }
      return null;
    }

    // 3. Persistent per-(bridgeId, chatId) thread mapping for direct Agent targets
    const agent = this.deps.db.getAgent(incoming.bridge.targetId);
    if (!agent) {
      throw new Error(
        `Target agent "${incoming.bridge.targetId}" not found for bridge "${incoming.bridge.name}"`,
      );
    }

    const thread = this.deps.db.getOrCreateBridgeChatThread({
      bridgeId: incoming.bridge.id,
      chatId: incoming.chatId,
      agentId: agent.id,
      title: `${incoming.bridge.platform.toUpperCase()}: ${incoming.senderName} (${incoming.chatId})`,
    });

    const formattedUserPrompt = `[From ${incoming.senderName} via ${incoming.bridge.platform}]: ${incoming.text}`;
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
    });
    this.deps.emit({ type: "message.created", message: userMsg });

    const reply = await this.deps.runQuickPrompt(agent.id, formattedUserPrompt, history, {
      nonInteractive: true,
      threadId: thread.id,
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
}
