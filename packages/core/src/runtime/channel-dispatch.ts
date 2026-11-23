import type {
  Agent,
  AgentMailItem,
  Channel,
  ChannelMessage,
  CreateChannelInput,
  SendAgentMailInput,
  SendChannelMessageInput,
  SendMessageInput,
  SetSharedKvInput,
  SharedKvItem,
  UpdateChannelInput,
  WsServerEvent,
} from "@sapbot/contracts";
import type { TurnHistoryEntry } from "../providers/driver.js";
import type { MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import type { SapBotDatabase } from "../storage/database.js";
import { resolveAttachments, type SendMessageResult } from "./turn-runner.js";

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findMentionedAgentIds(content: string, agents: readonly Agent[], excludeAgentId?: string): string[] {
  if (!content.includes("@")) return [];
  const matched: string[] = [];
  for (const agent of agents) {
    if (excludeAgentId && agent.id === excludeAgentId) continue;
    const cleanName = agent.name.trim();
    if (!cleanName) continue;
    const rx = new RegExp(
      `(?:^|[^\\p{L}\\p{N}_])@${escapeRegexLiteral(cleanName)}(?=$|[^\\p{L}\\p{N}_])`,
      "iu",
    );
    if (rx.test(content)) {
      matched.push(agent.id);
    }
  }
  return matched;
}

export interface ChannelDispatchDeps {
  db: SapBotDatabase;
  emit: (event: WsServerEvent) => void;
  isDisposed: () => boolean;
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history?: TurnHistoryEntry[],
    overrides?: {
      channelId?: string;
      nonInteractive?: boolean;
    },
  ) => Promise<string>;
  sendMessage: (
    input: SendMessageInput,
    options?: { nonInteractive?: boolean; triggerOrigin?: MacNodeTriggerOrigin },
  ) => Promise<SendMessageResult>;
}

/**
 * Manages shared multi-agent channels, 1-hop `@Name` mention dispatch,
 * inter-agent mailbox messages, and shared key-value storage.
 */
export class ChannelDispatchService {
  private readonly deps: ChannelDispatchDeps;

  constructor(deps: ChannelDispatchDeps) {
    this.deps = deps;
  }

  listChannels(): Channel[] {
    return this.deps.db.listChannels();
  }

  createChannel(input: CreateChannelInput): Channel {
    const channel = this.deps.db.createChannel(input);
    this.deps.emit({ type: "channel.upserted", channel });
    return channel;
  }

  updateChannel(input: UpdateChannelInput): Channel {
    const channel = this.deps.db.updateChannel(input);
    this.deps.emit({ type: "channel.upserted", channel });
    return channel;
  }

  deleteChannel(channelId: string): boolean {
    const ok = this.deps.db.deleteChannel(channelId);
    if (ok) {
      this.deps.emit({ type: "channel.deleted", channelId });
    }
    return ok;
  }

  clearChannelMessages(channelId: string): boolean {
    const ok = this.deps.db.clearChannelMessages(channelId);
    const ch = this.deps.db.getChannel(channelId);
    if (ch) this.deps.emit({ type: "channel.upserted", channel: ch });
    return ok;
  }

  compactChannel(channelId: string): Channel {
    const channel = this.deps.db.compactChannel(channelId);
    this.deps.emit({ type: "channel.upserted", channel });
    return channel;
  }

  listChannelMessages(channelId: string, limit = 200): ChannelMessage[] {
    return this.deps.db.listChannelMessages(channelId, limit);
  }

  toggleChannelMessageReaction(messageId: string, emoji: string, actor = "user"): ChannelMessage | null {
    const updated = this.deps.db.toggleChannelMessageReaction(messageId, emoji, actor);
    if (updated) {
      this.deps.emit({ type: "channel.message", message: updated });
    }
    return updated;
  }

  async #createInboundChannelPost(input: SendChannelMessageInput): Promise<{
    channel: Channel;
    created: ChannelMessage;
    mentions: string[];
  }> {
    const channel = this.deps.db.getChannel(input.channelId);
    if (!channel) throw new Error(`Channel "${input.channelId}" not found`);

    const allAgents = this.deps.db.listAgents();
    const mentions = findMentionedAgentIds(input.content, allAgents);

    const attachments = await resolveAttachments(input.attachmentPaths ?? []);
    const created = this.deps.db.createChannelMessage({
      channelId: channel.id,
      senderType: input.senderType ?? "user",
      senderId: input.senderId ?? "user",
      senderName: input.senderName ?? "You",
      content: input.content,
      replyToId: input.replyToId ?? null,
      mentions,
      attachments,
    });
    this.deps.emit({ type: "channel.message", message: created });
    return { channel, created, mentions };
  }

  #resolveDispatchTargets(
    channel: Channel,
    mentions: readonly string[],
    targetAgentId?: string | null,
  ): string[] {
    if (targetAgentId) return [targetAgentId];
    if (mentions.length > 0) return [...mentions];
    if (channel.ownerAgentId) return [channel.ownerAgentId];
    return channel.memberAgentIds.slice(0, 1);
  }

  async sendChannelMessage(
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean },
  ): Promise<ChannelMessage> {
    const { channel, created, mentions } = await this.#createInboundChannelPost(input);

    const senderType = input.senderType ?? "user";
    const isWebhookDispatch = senderType === "system" && Boolean(input.senderId?.startsWith("webhook:"));
    if (channel.status === "active" && (senderType === "user" || isWebhookDispatch)) {
      const targetIds = this.#resolveDispatchTargets(channel, mentions, input.targetAgentId);

      void this.#dispatchChannelAgentResponses(channel, targetIds, created.id, 0, undefined, {
        nonInteractive: options?.nonInteractive || isWebhookDispatch,
      });
    }

    return created;
  }

  async sendChannelMessageAndCollectReplies(
    input: SendChannelMessageInput,
    options?: { nonInteractive?: boolean },
  ): Promise<ChannelMessage[]> {
    const { channel, created, mentions } = await this.#createInboundChannelPost(input);

    if (channel.status !== "active" || (input.senderType ?? "user") !== "user") {
      return [];
    }
    const targetIds = this.#resolveDispatchTargets(channel, mentions, input.targetAgentId);

    const collectedReplies: ChannelMessage[] = [];
    await this.#dispatchChannelAgentResponses(channel, targetIds, created.id, 0, collectedReplies, options);
    return collectedReplies;
  }

  async #dispatchChannelAgentResponses(
    channel: Channel,
    agentIds: string[],
    replyToId: string,
    hop: number,
    collected?: ChannelMessage[],
    options?: { nonInteractive?: boolean },
  ): Promise<void> {
    if (hop > 1 || this.deps.isDisposed()) return;
    const recent = this.deps.db.listChannelMessages(channel.id, 30);
    const transcript = recent.map((m) => `[${m.senderName}]: ${m.content}`).join("\n");
    const allAgents = this.deps.db.listAgents();
    const memberNames = allAgents
      .filter((a) => channel.memberAgentIds.includes(a.id))
      .map((a) => `@${a.name}`)
      .join(", ");

    for (const agentId of agentIds) {
      if (this.deps.isDisposed()) return;
      const agent = this.deps.db.getAgent(agentId);
      if (!agent) continue;
      try {
        const prompt = [
          `You are participating in the shared multi-agent channel "#${channel.name}" (${channel.topic || "General collaboration"}).`,
          channel.instructions.trim() ? `Channel Instructions:\n${channel.instructions.trim()}` : "",
          channel.compactedSummary.trim()
            ? `Compacted Earlier Channel Context:\n${channel.compactedSummary.trim()}`
            : "",
          memberNames ? `Teammates in this channel (mention @Name to delegate): ${memberNames}` : "",
          `Recent channel conversation:\n${transcript}`,
          `Respond concisely as ${agent.name}.`,
        ]
          .filter(Boolean)
          .join("\n\n");

        const responseText = await this.deps.runQuickPrompt(agent.id, prompt, [], {
          channelId: channel.id,
          nonInteractive: options?.nonInteractive,
        });
        if (this.deps.isDisposed() || !responseText) continue;

        const nextMentions = findMentionedAgentIds(responseText, allAgents, agent.id);

        const agentMsg = this.deps.db.createChannelMessage({
          channelId: channel.id,
          senderType: "agent",
          senderId: agent.id,
          senderName: agent.name,
          content: responseText,
          replyToId,
          mentions: nextMentions,
        });
        this.deps.emit({ type: "channel.message", message: agentMsg });
        collected?.push(agentMsg);

        if (nextMentions.length > 0 && hop === 0 && !this.deps.isDisposed()) {
          await this.#dispatchChannelAgentResponses(
            channel,
            nextMentions,
            agentMsg.id,
            hop + 1,
            collected,
            options,
          );
        }
      } catch (err) {
        if (this.deps.isDisposed()) return;
        const errMsg = this.deps.db.createChannelMessage({
          channelId: channel.id,
          senderType: "system",
          senderId: "system",
          senderName: "System",
          content: `${agent.name} error: ${err instanceof Error ? err.message : "Turn failed"}`,
          replyToId,
        });
        this.deps.emit({ type: "channel.message", message: errMsg });
      }
    }
  }

  listAgentMail(toAgentId?: string): AgentMailItem[] {
    return this.deps.db.listAgentMail(toAgentId);
  }

  async sendAgentMail(
    input: SendAgentMailInput,
    options?: { triggerOrigin?: MacNodeTriggerOrigin },
  ): Promise<AgentMailItem> {
    const mail = this.deps.db.createAgentMail(input);
    this.deps.emit({ type: "mailbox.updated", mail });
    if (input.autoTriggerTurn) {
      await this.deps.sendMessage(
        {
          agentId: input.toAgentId,
          prompt: `[Agent Mail from ${input.fromName} — Subject: ${input.subject}]\n${input.body}`,
          attachmentPaths: input.attachmentPaths ?? [],
        },
        { nonInteractive: true, triggerOrigin: options?.triggerOrigin ?? "bridge" },
      );
    }
    return mail;
  }

  listSharedKv(namespace?: string): SharedKvItem[] {
    return this.deps.db.listSharedKv(namespace);
  }

  setSharedKv(input: SetSharedKvInput): SharedKvItem {
    return this.deps.db.setSharedKv(input);
  }

  deleteSharedKv(namespace: string, key: string): boolean {
    return this.deps.db.deleteSharedKv(namespace, key);
  }
}
