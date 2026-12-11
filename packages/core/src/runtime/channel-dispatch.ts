import { randomUUID } from "node:crypto";
import {
  type Agent,
  type AgentMailItem,
  type AttachmentRef,
  type Channel,
  type ChannelAgentActivityStage,
  type ChannelMessage,
  type CreateChannelInput,
  isAutonomousPermissionMode,
  type SendAgentMailInput,
  type SendChannelMessageInput,
  type SendMessageInput,
  type SetSharedKvInput,
  type SharedKvItem,
  type UpdateChannelInput,
  type WsServerEvent,
} from "@sapbot/contracts";
import type { TurnHistoryEntry } from "../providers/driver.js";
import { BotLoopGuard } from "../providers/loop-guard.js";
import type { MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import type { SapBotDatabase } from "../storage/database.js";
import {
  assertAuthorizedChannelAttachmentPaths,
  assertSafeSystemAttachmentPaths,
  filterAuthorizedAttachmentsForAgent,
} from "../tools/tool-security.js";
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
    const compactName = cleanName.replace(/\s+/g, "");
    const handles = compactName && compactName !== cleanName ? [cleanName, compactName] : [cleanName];
    const pattern = handles.map(escapeRegexLiteral).join("|");
    const rx = new RegExp(`(?:^|[^\\p{L}\\p{N}_])@(?:${pattern})(?=$|[^\\p{L}\\p{N}_])`, "iu");
    if (rx.test(content)) {
      matched.push(agent.id);
    }
  }
  return matched;
}

export interface ChannelDispatchDeps {
  db: SapBotDatabase;
  sharedRoot: string;
  emit: (event: WsServerEvent) => void;
  isDisposed: () => boolean;
  isEstopEngaged?: () => boolean;
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history?: TurnHistoryEntry[],
    overrides?: {
      channelId?: string;
      nonInteractive?: boolean;
      minimalContext?: boolean;
      disableTools?: boolean;
      attachments?: AttachmentRef[];
      onAttachment?: (attachment: AttachmentRef) => void;
      onStatusChange?: (status: { stage: "thinking" | "tool"; toolName?: string }) => void;
    },
  ) => Promise<string>;
  sendMessage: (
    input: SendMessageInput,
    options?: { nonInteractive?: boolean; triggerOrigin?: MacNodeTriggerOrigin },
  ) => Promise<SendMessageResult>;
}

interface ChannelPostOptions {
  nonInteractive?: boolean;
  /** Set only by an authenticated Owner entry point, never from message fields. */
  ownerAuthenticated?: boolean;
}

interface DispatchTarget {
  agentId: string;
  guest: boolean;
}

/**
 * Manages shared multi-agent channels, 1-hop `@Name` mention dispatch,
 * inter-agent mailbox messages, and shared key-value storage.
 */
export class ChannelDispatchService {
  private readonly deps: ChannelDispatchDeps;
  private readonly botLoopGuard = new BotLoopGuard();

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

  async #createInboundChannelPost(
    input: SendChannelMessageInput,
    options?: ChannelPostOptions,
  ): Promise<{
    channel: Channel;
    created: ChannelMessage;
    mentions: string[];
  }> {
    const channel = this.deps.db.getChannel(input.channelId);
    if (!channel) throw new Error(`Channel "${input.channelId}" not found`);

    const allAgents = this.deps.db.listAgents();
    const mentions = findMentionedAgentIds(input.content, allAgents);

    let validatedAttachmentPaths = input.attachmentPaths ?? [];
    if (validatedAttachmentPaths.length > 0) {
      const senderType = input.senderType ?? "user";
      const ownerAuthenticated = senderType === "user" && Boolean(options?.ownerAuthenticated);
      const channelMemberAgents = allAgents.filter(
        (a) => a.id === channel.ownerAgentId || channel.memberAgentIds.includes(a.id),
      );
      const explicitTarget = input.targetAgentId
        ? allAgents.find((a) => a.id === input.targetAgentId)
        : undefined;
      let allowedAgents: Agent[] = [];
      let excludedCheckAgents: Agent[] = channelMemberAgents;
      if (senderType === "agent") {
        const senderAgent = input.senderId ? allAgents.find((a) => a.id === input.senderId) : undefined;
        allowedAgents = senderAgent ? [senderAgent] : [];
        excludedCheckAgents = senderAgent ? [senderAgent] : channelMemberAgents;
      } else if (ownerAuthenticated) {
        if (explicitTarget) {
          allowedAgents = [explicitTarget];
          excludedCheckAgents = [explicitTarget];
        } else {
          allowedAgents = channelMemberAgents;
          const activeTargets =
            channel.status === "active"
              ? this.#resolveDispatchTargets(channel, mentions, input.targetAgentId, true)
                  .map((t) => allAgents.find((a) => a.id === t.agentId))
                  .filter((a): a is Agent => Boolean(a))
              : [];
          excludedCheckAgents = activeTargets.length > 0 ? activeTargets : channelMemberAgents;
        }
      }
      validatedAttachmentPaths = assertAuthorizedChannelAttachmentPaths({
        attachmentPaths: validatedAttachmentPaths,
        sharedRoot: this.deps.sharedRoot,
        allowedAgents,
        excludedCheckAgents,
        requireAllExcludedCheckAgentsPass: Boolean(explicitTarget),
      });
    }

    const attachments = await resolveAttachments(validatedAttachmentPaths);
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
    ownerAuthenticated = false,
  ): DispatchTarget[] {
    const isMember = (agentId: string) =>
      agentId === channel.ownerAgentId || channel.memberAgentIds.includes(agentId);
    if (targetAgentId) {
      if (!isMember(targetAgentId) && !ownerAuthenticated) {
        throw new Error(`Agent is not a member of channel "${channel.id}"`);
      }
      return [{ agentId: targetAgentId, guest: !isMember(targetAgentId) }];
    }
    if (mentions.length > 0) {
      return mentions
        .filter((agentId) => isMember(agentId) || ownerAuthenticated)
        .map((agentId) => ({ agentId, guest: !isMember(agentId) }));
    }
    const fallback = channel.ownerAgentId ?? channel.memberAgentIds[0];
    return fallback ? [{ agentId: fallback, guest: false }] : [];
  }

  #validateExplicitTarget(input: SendChannelMessageInput, ownerAuthenticated: boolean): void {
    if (!input.targetAgentId || ownerAuthenticated) return;
    const channel = this.deps.db.getChannel(input.channelId);
    if (
      channel &&
      input.targetAgentId !== channel.ownerAgentId &&
      !channel.memberAgentIds.includes(input.targetAgentId)
    ) {
      throw new Error(`Agent is not a member of channel "${channel.id}"`);
    }
  }

  async sendChannelMessage(
    input: SendChannelMessageInput,
    options?: ChannelPostOptions,
  ): Promise<ChannelMessage> {
    this.#validateExplicitTarget(
      input,
      (input.senderType ?? "user") === "user" && Boolean(options?.ownerAuthenticated),
    );
    const { channel, created, mentions } = await this.#createInboundChannelPost(input, options);

    const senderType = input.senderType ?? "user";
    const isWebhookDispatch = senderType === "system" && Boolean(input.senderId?.startsWith("webhook:"));
    const convKey = `channel:${channel.id}`;
    if (senderType === "user") {
      this.botLoopGuard.recordHumanTurn(convKey);
    }
    if (this.deps.isEstopEngaged?.()) {
      return created;
    }
    if (channel.status === "active" && (senderType === "user" || isWebhookDispatch)) {
      if (isWebhookDispatch) {
        const check = this.botLoopGuard.checkAndRecordAutomatedTurn(convKey, created.content);
        if (!check.allowed) {
          return created;
        }
      }
      const targetIds = this.#resolveDispatchTargets(
        channel,
        mentions,
        input.targetAgentId,
        senderType === "user" && options?.ownerAuthenticated,
      );

      void this.#dispatchChannelAgentResponses(
        channel,
        targetIds,
        created.id,
        created.content,
        0,
        undefined,
        {
          nonInteractive: options?.nonInteractive || isWebhookDispatch,
          attachments: created.attachments,
        },
      );
    }

    return created;
  }

  async sendChannelMessageAndCollectReplies(
    input: SendChannelMessageInput,
    options?: ChannelPostOptions,
  ): Promise<ChannelMessage[]> {
    this.#validateExplicitTarget(
      input,
      (input.senderType ?? "user") === "user" && Boolean(options?.ownerAuthenticated),
    );
    const { channel, created, mentions } = await this.#createInboundChannelPost(input, options);

    if (channel.status !== "active" || (input.senderType ?? "user") !== "user") {
      return [];
    }
    this.botLoopGuard.recordHumanTurn(`channel:${channel.id}`);
    if (this.deps.isEstopEngaged?.()) {
      return [];
    }
    const targetIds = this.#resolveDispatchTargets(
      channel,
      mentions,
      input.targetAgentId,
      options?.ownerAuthenticated,
    );

    const collectedReplies: ChannelMessage[] = [];
    await this.#dispatchChannelAgentResponses(
      channel,
      targetIds,
      created.id,
      created.content,
      0,
      collectedReplies,
      {
        ...options,
        attachments: created.attachments,
      },
    );
    return collectedReplies;
  }

  async #dispatchChannelAgentResponses(
    channel: Channel,
    targets: DispatchTarget[],
    replyToId: string,
    requestContent: string,
    hop: number,
    collected?: ChannelMessage[],
    options?: { nonInteractive?: boolean; attachments?: AttachmentRef[] },
  ): Promise<void> {
    if (hop > 1 || targets.length === 0 || this.deps.isDisposed() || this.deps.isEstopEngaged?.()) return;
    const allAgents = this.deps.db.listAgents();
    const queuedTargets = targets.map((target) => ({
      ...target,
      processId: randomUUID(),
      agentName: allAgents.find((a) => a.id === target.agentId)?.name,
    }));
    const finalizedProcesses = new Set<string>();

    const emitStatus = (params: {
      agentId: string;
      agentName?: string;
      processId: string;
      stage: ChannelAgentActivityStage;
      toolName?: string;
      guest?: boolean;
    }) => {
      if (params.stage === "completed" || params.stage === "failed" || params.stage === "aborted") {
        if (finalizedProcesses.has(params.processId)) return;
        finalizedProcesses.add(params.processId);
      }
      this.deps.emit({
        type: "channel.agent.status",
        channelId: channel.id,
        agentId: params.agentId,
        ...(params.agentName ? { agentName: params.agentName } : {}),
        processId: params.processId,
        stage: params.stage,
        ...(params.toolName ? { toolName: params.toolName } : {}),
        ...(params.guest ? { guest: true } : {}),
        updatedAt: new Date().toISOString(),
      });
    };

    for (const entry of queuedTargets) {
      emitStatus({
        agentId: entry.agentId,
        agentName: entry.agentName,
        processId: entry.processId,
        stage: "queued",
        guest: entry.guest,
      });
    }

    try {
      for (const entry of queuedTargets) {
        const { agentId, guest, processId, agentName } = entry;
        if (this.deps.isDisposed() || this.deps.isEstopEngaged?.()) {
          emitStatus({ agentId, agentName, processId, stage: "aborted", guest });
          break;
        }
        const currentChannel = this.deps.db.getChannel(channel.id);
        if (currentChannel?.status !== "active") {
          emitStatus({ agentId, agentName, processId, stage: "aborted", guest });
          break;
        }
        if (
          !guest &&
          agentId !== currentChannel.ownerAgentId &&
          !currentChannel.memberAgentIds.includes(agentId)
        ) {
          emitStatus({ agentId, agentName, processId, stage: "aborted", guest });
          continue;
        }
        const agent = this.deps.db.getAgent(agentId);
        if (!agent) {
          emitStatus({ agentId, agentName, processId, stage: "aborted", guest });
          continue;
        }

        let terminalEmitted = false;
        try {
          emitStatus({
            agentId: agent.id,
            agentName: agent.name,
            processId,
            stage: "thinking",
            guest,
          });

          const ownerAgent = currentChannel.ownerAgentId
            ? allAgents.find((a) => a.id === currentChannel.ownerAgentId)
            : undefined;
          const memberNames = allAgents
            .filter(
              (a) => a.id === currentChannel.ownerAgentId || currentChannel.memberAgentIds.includes(a.id),
            )
            .map((a) => `@${a.name}`)
            .join(", ");
          const ownerContextLine = ownerAgent
            ? agent.id === ownerAgent.id
              ? `You are the Channel Lead (Ketua Kanal) for "#${currentChannel.name}".`
              : `Channel Lead (Ketua Kanal): @${ownerAgent.name}.`
            : "";

          const recent = guest ? [] : this.deps.db.listChannelMessages(channel.id, 30);
          const recentById = new Map(recent.map((item) => [item.id, item]));
          const transcript = recent
            .map((m) => {
              const safeAttachments =
                m.attachments && m.attachments.length > 0
                  ? filterAuthorizedAttachmentsForAgent({
                      agent,
                      sharedRoot: this.deps.sharedRoot,
                      attachments: m.attachments,
                      isGuest: false,
                    })
                  : [];
              const attNote =
                safeAttachments.length > 0
                  ? ` [Attachments: ${safeAttachments.map((a) => a.name).join(", ")}]`
                  : "";
              const quotedParent = m.replyToId ? recentById.get(m.replyToId) : undefined;
              const quoteNote = quotedParent
                ? ` [Replying to ${quotedParent.senderName}: "${quotedParent.content.replace(/\s+/g, " ").trim().slice(0, 120)}"]`
                : "";
              const body = m.content.trim() || (attNote ? "(attachment only)" : "");
              return `[${m.senderName}]${quoteNote}: ${body}${attNote}`;
            })
            .join("\n");
          const inboundAttachments = filterAuthorizedAttachmentsForAgent({
            agent,
            sharedRoot: this.deps.sharedRoot,
            attachments: options?.attachments ?? [],
            isGuest: guest,
          });
          const guestText =
            requestContent.trim() ||
            (inboundAttachments.length > 0
              ? `Inspect the attached file(s): ${inboundAttachments.map((a) => a.name).join(", ")}`
              : "");
          if (guest && !guestText.trim()) {
            terminalEmitted = true;
            emitStatus({ agentId: agent.id, agentName: agent.name, processId, stage: "aborted", guest });
            continue;
          }
          const prompt = guest
            ? `The Owner has invited you for a one-time reply. You have not been given channel history or ongoing channel access. Respond only to this request:\n\n${guestText}`
            : [
                `You are participating in the shared multi-agent channel "#${currentChannel.name}" (${currentChannel.topic || "General collaboration"}).`,
                ownerContextLine,
                currentChannel.instructions.trim()
                  ? `Channel Instructions:\n${currentChannel.instructions.trim()}`
                  : "",
                currentChannel.goals.some((g) => g.status === "active")
                  ? `Channel Goals:\n${currentChannel.goals
                      .filter((g) => g.status === "active")
                      .map(
                        (g) =>
                          `- [${g.priority.toUpperCase()}] ${g.title}${g.description ? ` — ${g.description}` : ""}`,
                      )
                      .join("\n")}`
                  : "",
                currentChannel.compactedSummary.trim()
                  ? `Compacted Earlier Channel Context:\n${currentChannel.compactedSummary.trim()}`
                  : "",
                memberNames ? `Teammates in this channel (mention @Name to delegate): ${memberNames}` : "",
                `Recent channel conversation:\n${transcript}`,
                `Respond concisely as ${agent.name}.`,
              ]
                .filter(Boolean)
                .join("\n\n");

          const agentAttachments: AttachmentRef[] = [];
          const responseText = await this.deps.runQuickPrompt(agent.id, prompt, [], {
            ...(guest ? {} : { channelId: channel.id }),
            nonInteractive: options?.nonInteractive,
            ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
            onAttachment: (att) => agentAttachments.push(att),
            onStatusChange: (status) => {
              if (!terminalEmitted && !this.deps.isDisposed()) {
                emitStatus({
                  agentId: agent.id,
                  agentName: agent.name,
                  processId,
                  stage: status.stage,
                  toolName: status.toolName,
                  guest,
                });
              }
            },
            ...(guest ? { minimalContext: true, disableTools: true } : {}),
          });
          const authorizedAgentAttachments = filterAuthorizedAttachmentsForAgent({
            agent,
            sharedRoot: this.deps.sharedRoot,
            attachments: agentAttachments,
            isGuest: guest,
          });
          if (this.deps.isDisposed()) return;
          if (!responseText && authorizedAgentAttachments.length === 0) {
            terminalEmitted = true;
            emitStatus({ agentId: agent.id, agentName: agent.name, processId, stage: "completed", guest });
            continue;
          }

          const nextMentions = findMentionedAgentIds(responseText, allAgents, agent.id);

          const agentMsg = this.deps.db.createChannelMessage({
            channelId: channel.id,
            senderType: "agent",
            senderId: agent.id,
            senderName: agent.name,
            content: responseText,
            replyToId,
            mentions: nextMentions,
            attachments: authorizedAgentAttachments,
          });
          this.deps.emit({ type: "channel.message", message: agentMsg });
          collected?.push(agentMsg);
          terminalEmitted = true;
          emitStatus({ agentId: agent.id, agentName: agent.name, processId, stage: "completed", guest });

          if (
            !guest &&
            nextMentions.length > 0 &&
            hop === 0 &&
            !this.deps.isDisposed() &&
            !this.deps.isEstopEngaged?.()
          ) {
            const loopCheck = this.botLoopGuard.checkAndRecordAutomatedTurn(
              `channel:${channel.id}`,
              responseText,
            );
            if (loopCheck.allowed) {
              const memberMentions = nextMentions.filter(
                (id) => id === currentChannel.ownerAgentId || currentChannel.memberAgentIds.includes(id),
              );
              await this.#dispatchChannelAgentResponses(
                channel,
                memberMentions.map((id) => ({ agentId: id, guest: false })),
                agentMsg.id,
                agentMsg.content,
                hop + 1,
                collected,
                {
                  ...options,
                  attachments: authorizedAgentAttachments,
                },
              );
            }
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : "Turn failed";
          const isAbort = this.deps.isDisposed() || /abort/i.test(message);
          terminalEmitted = true;
          emitStatus({
            agentId: agent.id,
            agentName: agent.name,
            processId,
            stage: isAbort ? "aborted" : "failed",
            guest,
          });
          if (this.deps.isDisposed()) return;
          const errMsg = this.deps.db.createChannelMessage({
            channelId: channel.id,
            senderType: "system",
            senderId: "system",
            senderName: "System",
            content: `${agent.name} error: ${message}`,
            replyToId,
          });
          this.deps.emit({ type: "channel.message", message: errMsg });
        } finally {
          if (!terminalEmitted) {
            emitStatus({
              agentId: agent.id,
              agentName: agent.name,
              processId,
              stage: "aborted",
              guest,
            });
          }
        }
      }
    } finally {
      for (const entry of queuedTargets) {
        if (!finalizedProcesses.has(entry.processId)) {
          emitStatus({
            agentId: entry.agentId,
            agentName: entry.agentName,
            processId: entry.processId,
            stage: "aborted",
            guest: entry.guest,
          });
        }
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
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before dispatching agent mail.");
    }
    const targetAgent = this.deps.db.getAgent(input.toAgentId);
    if (!targetAgent) {
      throw new Error(`Target agent "${input.toAgentId}" does not exist.`);
    }
    const sanitizedAttachmentPaths =
      input.attachmentPaths && input.attachmentPaths.length > 0
        ? assertSafeSystemAttachmentPaths(input.attachmentPaths, this.deps.sharedRoot)
        : [];
    const fromAgent = input.fromAgentId ? this.deps.db.getAgent(input.fromAgentId) : null;
    if (
      input.autoTriggerTurn &&
      options?.triggerOrigin !== "owner" &&
      fromAgent &&
      !isAutonomousPermissionMode(fromAgent.permissionMode) &&
      isAutonomousPermissionMode(targetAgent.permissionMode)
    ) {
      const msg = `Security guardrail: "${fromAgent.name}" (${fromAgent.permissionMode}) cannot trigger a turn on full-access agent "${targetAgent.name}" via agent mail.`;
      this.deps.db.appendAuditLog({
        actor: `Agent:${fromAgent.name}`,
        category: "security",
        action: "Mailbox Escalation Blocked",
        detail: msg,
      });
      throw new Error(msg);
    }
    const idempotencyKey = input.idempotencyKey?.trim();
    const existing = idempotencyKey
      ? this.deps.db.findAgentMailByIdempotencyKey(input.toAgentId, idempotencyKey)
      : null;
    if (existing) {
      return existing;
    }
    const sanitizedInput: SendAgentMailInput =
      sanitizedAttachmentPaths.length > 0 ? { ...input, attachmentPaths: sanitizedAttachmentPaths } : input;
    const mail = this.deps.db.createAgentMail(sanitizedInput);
    this.deps.emit({ type: "mailbox.updated", mail });
    if (sanitizedInput.autoTriggerTurn) {
      await this.deps.sendMessage(
        {
          agentId: sanitizedInput.toAgentId,
          prompt: `[Agent Mail from ${sanitizedInput.fromName} — Subject: ${sanitizedInput.subject}]\n${sanitizedInput.body}`,
          attachmentPaths: sanitizedInput.attachmentPaths ?? [],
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
