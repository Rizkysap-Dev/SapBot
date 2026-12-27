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
import { formatUserErrorWithReference } from "../services/user-errors.js";
import type { SapBotDatabase } from "../storage/database.js";
import type { DelegationTrace } from "../tools/builtin-types.js";
import {
  assertAuthorizedChannelAttachmentPaths,
  assertSafeSystemAttachmentPaths,
  filterAuthorizedAttachmentsForAgent,
} from "../tools/tool-security.js";
import { resolveAttachments, type SendMessageResult } from "./turn-runner.js";

const MAX_CHANNEL_HOPS = 3;
const AUTO_COMPACT_ACTIVE_MESSAGE_THRESHOLD = 40;
const AUTO_COMPACT_KEEP_RECENT = 12;

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasBroadcastAllMention(content: string): boolean {
  if (!content.includes("@")) return false;
  return /(?:^|[^\p{L}\p{N}_])@(?:all|everyone|semua)(?=$|[^\p{L}\p{N}_])/iu.test(content);
}

function findMentionedAgentIds(
  content: string,
  agents: readonly Agent[],
  excludeAgentId?: string,
  priorityAgentIds?: ReadonlySet<string>,
): string[] {
  if (!content.includes("@")) return [];
  // Sort longest agent name first so "@Dev Ops" claims its full span before shorter prefixes like "@Dev".
  // Priority channel members break ties for equal-length names.
  const orderedAgents = [...agents].sort((a, b) => {
    const lenDiff = b.name.trim().length - a.name.trim().length;
    if (lenDiff !== 0) return lenDiff;
    const aPri = priorityAgentIds?.has(a.id) ? 0 : 1;
    const bPri = priorityAgentIds?.has(b.id) ? 0 : 1;
    return aPri - bPri;
  });
  let maskedContent = content;
  const matches: Array<{ agentId: string; index: number }> = [];
  const seenIds = new Set<string>();
  for (const agent of orderedAgents) {
    if (excludeAgentId && agent.id === excludeAgentId) continue;
    if (seenIds.has(agent.id)) continue;
    const cleanName = agent.name.trim();
    if (!cleanName) continue;
    const compactName = cleanName.replace(/\s+/g, "");
    const handles = compactName && compactName !== cleanName ? [cleanName, compactName] : [cleanName];
    const pattern = handles.map(escapeRegexLiteral).join("|");
    const rx = new RegExp(`(?:^|[^\\p{L}\\p{N}_])(@(?:${pattern}))(?=$|[^\\p{L}\\p{N}_])`, "giu");
    let firstMatchIndex = -1;
    const spansToMask: Array<[number, number]> = [];
    for (const m of maskedContent.matchAll(rx)) {
      const fullMatch = m[0];
      const mentionToken = m[1];
      if (!mentionToken || m.index === undefined) continue;
      const tokenOffsetInMatch = fullMatch.lastIndexOf(mentionToken);
      const start = m.index + Math.max(0, tokenOffsetInMatch);
      const end = start + mentionToken.length;
      if (firstMatchIndex < 0) firstMatchIndex = start;
      spansToMask.push([start, end]);
    }
    if (firstMatchIndex >= 0) {
      seenIds.add(agent.id);
      matches.push({ agentId: agent.id, index: firstMatchIndex });
      for (const [start, end] of spansToMask) {
        maskedContent = maskedContent.slice(0, start) + " ".repeat(end - start) + maskedContent.slice(end);
      }
    }
  }
  return matches.sort((a, b) => a.index - b.index).map((m) => m.agentId);
}

export interface ChannelDispatchDeps {
  db: SapBotDatabase;
  sharedRoot: string;
  emit: (event: WsServerEvent) => void;
  isDisposed: () => boolean;
  isEstopEngaged?: () => boolean;
  autoCompactChannel?: (channelId: string, keepRecentCount: number) => void;
  mirrorChannelMessageToBridges?: (channel: Channel, message: ChannelMessage) => void;
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history?: TurnHistoryEntry[],
    overrides?: {
      channelId?: string;
      signal?: AbortSignal;
      nonInteractive?: boolean;
      minimalContext?: boolean;
      disableTools?: boolean;
      internalSystemCall?: boolean;
      attachments?: AttachmentRef[];
      queuedAtMs?: number;
      onActivity?: () => void;
      onAttachment?: (attachment: AttachmentRef) => void;
      onTextDelta?: (textDelta: string) => void;
      onStatusChange?: (status: { stage: "thinking" | "tool"; toolName?: string }) => void;
    },
  ) => Promise<string>;
  sendMessage: (
    input: SendMessageInput,
    options?: { nonInteractive?: boolean; triggerOrigin?: MacNodeTriggerOrigin; trace?: DelegationTrace },
  ) => Promise<SendMessageResult>;
}

interface ChannelPostOptions {
  nonInteractive?: boolean;
  /** Set only by an authenticated Owner entry point, never from message fields. */
  ownerAuthenticated?: boolean;
  /** Suppress outbound Channel -> Bridge mirroring (used when bridge ingress replies synchronously). */
  skipBridgeMirror?: boolean;
}

interface DispatchTarget {
  agentId: string;
  guest: boolean;
}

/**
 * Manages shared multi-agent channels, multi-hop `@Name` mention dispatch with cycle prevention,
 * live streaming/cancellation, inter-agent mailbox messages, and shared key-value storage.
 */
export class ChannelDispatchService {
  private readonly deps: ChannelDispatchDeps;
  private readonly botLoopGuard = new BotLoopGuard({ maxHops: 12, maxEventsPerWindow: 24 });
  private readonly activeControllers = new Map<string, Map<string, AbortController>>();
  private readonly activeChannelAgentRuns = new Map<string, string>();
  private readonly autoCompactingChannels = new Set<string>();
  private readonly pendingChannelAgentReruns = new Map<
    string,
    {
      channelId: string;
      agentId: string;
      guest: boolean;
      replyToId: string;
      requestContent: string;
      hop: number;
      processId: string;
      collectors: ChannelMessage[][];
      waiters: Array<() => void>;
      options?: {
        replaceReply?: ChannelMessage;
        nonInteractive?: boolean;
        attachments?: AttachmentRef[];
        visitedEdges?: Set<string>;
        callerAgentId?: string;
        skipBridgeMirror?: boolean;
      };
    }
  >();

  constructor(deps: ChannelDispatchDeps) {
    this.deps = deps;
  }

  get busy(): boolean {
    return (
      this.activeControllers.size > 0 ||
      this.activeChannelAgentRuns.size > 0 ||
      this.pendingChannelAgentReruns.size > 0
    );
  }

  #clearPendingRerunsForChannel(channelId: string): void {
    for (const [key, entry] of this.pendingChannelAgentReruns.entries()) {
      if (entry.channelId === channelId) {
        this.pendingChannelAgentReruns.delete(key);
        this.deps.db.finishChannelDispatch(entry.processId);
        for (const resolve of entry.waiters) resolve();
      }
    }
  }

  /** Abort active agent turn(s) in a channel (all active turns, or a specific `processId`). */
  stopChannelDispatch(channelId: string, processId?: string): number {
    if (!processId) {
      this.#clearPendingRerunsForChannel(channelId);
    } else {
      for (const [key, activePid] of this.activeChannelAgentRuns.entries()) {
        if (activePid === processId) {
          const entry = this.pendingChannelAgentReruns.get(key);
          this.pendingChannelAgentReruns.delete(key);
          if (entry) {
            this.deps.db.finishChannelDispatch(entry.processId);
            for (const resolve of entry.waiters) resolve();
          }
        }
      }
    }
    const channelMap = this.activeControllers.get(channelId);
    if (!channelMap || channelMap.size === 0) return 0;
    let aborted = 0;
    for (const [pid, controller] of channelMap.entries()) {
      if (processId && pid !== processId) continue;
      if (!controller.signal.aborted) {
        controller.abort("Stopped by user");
        aborted += 1;
      }
    }
    return aborted;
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
    if (channel.status !== "active") {
      this.#clearPendingRerunsForChannel(channel.id);
    }
    this.deps.emit({ type: "channel.upserted", channel });
    return channel;
  }

  deleteChannel(channelId: string): boolean {
    this.#clearPendingRerunsForChannel(channelId);
    const ok = this.deps.db.deleteChannel(channelId);
    if (ok) {
      this.deps.emit({ type: "channel.deleted", channelId });
    }
    return ok;
  }

  clearChannelMessages(channelId: string): boolean {
    const ok = this.deps.db.clearChannelMessages(channelId);
    const ch = this.deps.db.getChannel(channelId);
    if (ch) this.deps.emit({ type: "channel.upserted", historyChanged: true, channel: ch });
    return ok;
  }

  compactChannel(channelId: string): Channel {
    const channel = this.deps.db.compactChannel(channelId);
    this.deps.emit({ type: "channel.upserted", historyChanged: true, channel });
    return channel;
  }

  #publishMessage(message: ChannelMessage, change: "created" | "updated") {
    const unreadCount = this.deps.db.getChannel(message.channelId)?.unreadCount;
    this.deps.emit({ type: "channel.message", message, change, unreadCount });
  }

  listChannelMessages(channelId: string, limit = 200): ChannelMessage[] {
    return this.deps.db.listChannelMessages(channelId, limit);
  }

  toggleChannelMessageReaction(messageId: string, emoji: string, actor = "user"): ChannelMessage | null {
    const updated = this.deps.db.toggleChannelMessageReaction(messageId, emoji, actor);
    if (updated) {
      this.#publishMessage(updated, "updated");
    }
    return updated;
  }

  editChannelMessage(messageId: string, content: string): ChannelMessage | null {
    const updated = this.deps.db.updateChannelMessage(messageId, content);
    if (updated) {
      this.#publishMessage(updated, "updated");
    }
    return updated;
  }

  deleteChannelMessage(messageId: string): boolean {
    const deleted = this.deps.db.deleteChannelMessage(messageId);
    if (!deleted) return false;
    this.deps.emit({
      type: "channel.message.deleted",
      channelId: deleted.channelId,
      messageId: deleted.id,
      unreadCount: this.deps.db.getChannel(deleted.channelId)?.unreadCount,
    });
    return true;
  }

  toggleChannelMessagePin(messageId: string): ChannelMessage | null {
    const updated = this.deps.db.toggleChannelMessagePin(messageId);
    if (updated) {
      this.#publishMessage(updated, "updated");
    }
    return updated;
  }

  listPinnedChannelMessages(channelId: string, limit = 50): ChannelMessage[] {
    return this.deps.db.listPinnedChannelMessages(channelId, limit);
  }

  searchChannelMessages(channelId: string, query: string, limit = 40) {
    return this.deps.db.searchChannelMessagesFts(channelId, query, limit);
  }

  readChannelMessageWindow(
    channelId: string,
    aroundMessageId: string,
    before = 15,
    after = 15,
  ): ChannelMessage[] {
    return this.deps.db.readChannelMessageWindow(channelId, aroundMessageId, before, after);
  }

  markChannelRead(channelId: string, timestamp?: string, through?: string): Channel | null {
    const updated = this.deps.db.markChannelRead(channelId, timestamp, through);
    if (updated) {
      this.deps.emit({ type: "channel.upserted", channel: updated });
    }
    return updated;
  }

  exportChannelMarkdown(channelId: string): { fileName: string; markdown: string } {
    const channel = this.deps.db.getChannel(channelId);
    if (!channel) throw new Error(`Channel "${channelId}" not found`);
    const allAgents = this.deps.db.listAgents();
    const agentById = new Map(allAgents.map((a) => [a.id, a]));
    const members = Array.from(
      new Set([...(channel.ownerAgentId ? [channel.ownerAgentId] : []), ...channel.memberAgentIds]),
    ).map((id) => agentById.get(id)?.name ?? id);
    const pinned = this.deps.db.listPinnedChannelMessages(channel.id, 100);
    const messages = this.deps.db.iterateChannelHistory(channel.id);

    const lines: string[] = [
      `# #${channel.name}`,
      "",
      `- **Topic:** ${channel.topic || "(none)"}`,
      `- **Status:** ${channel.status}`,
      `- **Routing Mode:** ${channel.routingMode}`,
      `- **Channel Lead:** ${channel.ownerAgentId ? (agentById.get(channel.ownerAgentId)?.name ?? channel.ownerAgentId) : "(none)"}`,
      `- **Members:** ${members.length > 0 ? members.join(", ") : "(none)"}`,
      `- **Exported At:** ${new Date().toISOString()}`,
      "",
    ];
    if (channel.instructions.trim()) {
      lines.push("## Instructions", "", channel.instructions.trim(), "");
    }
    if (channel.goals.length > 0) {
      lines.push("## Goals", "");
      for (const goal of channel.goals) {
        lines.push(
          `- [${goal.status}] (${goal.priority}) **${goal.title}**${goal.description ? ` — ${goal.description}` : ""}`,
        );
      }
      lines.push("");
    }
    if (pinned.length > 0) {
      lines.push("## Pinned Messages", "");
      for (const p of [...pinned].reverse()) {
        lines.push(`- **${p.senderName}** (${p.createdAt}): ${p.content.replace(/\s+/g, " ").trim()}`);
      }
      lines.push("");
    }
    if (channel.compactedSummary.trim()) {
      lines.push("## Compacted Context Summary", "", channel.compactedSummary.trim(), "");
    }
    lines.push("## Transcript", "");
    for (const msg of messages) {
      const pinTag = msg.pinned ? " 📌" : "";
      const editTag = msg.editedAt ? " *(edited)*" : "";
      lines.push(`### ${msg.senderName}${pinTag}${editTag} — ${msg.createdAt}`, "");
      if (msg.content.trim()) {
        lines.push(msg.content.trim(), "");
      }
      if (msg.attachments.length > 0) {
        lines.push(`*Attachments:* ${msg.attachments.map((a) => a.name).join(", ")}`, "");
      }
    }

    const safeSlug =
      channel.name
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "channel";
    return {
      fileName: `sapbot-channel-${safeSlug}-${new Date().toISOString().slice(0, 10)}.md`,
      markdown: lines.join("\n"),
    };
  }

  async regenerateChannelMessage(
    messageId: string,
    options?: ChannelPostOptions,
  ): Promise<{ regenerated: boolean; channelId: string; agentId: string } | null> {
    if (this.deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before regenerating.");
    }
    const existing = this.deps.db.getChannelMessage(messageId);
    if (!existing) return null;
    if (existing.senderType !== "agent") {
      throw new Error("Only agent messages can be regenerated.");
    }
    const channel = this.deps.db.getChannel(existing.channelId);
    if (!channel) throw new Error(`Channel "${existing.channelId}" not found`);
    if (channel.status !== "active") {
      throw new Error(`Channel "#${channel.name}" is ${channel.status}. Resume it before regenerating.`);
    }

    const parent = existing.replyToId ? this.deps.db.getChannelMessage(existing.replyToId) : null;
    const isMember =
      existing.senderId === channel.ownerAgentId || channel.memberAgentIds.includes(existing.senderId);
    if (!isMember && !options?.ownerAuthenticated) {
      throw new Error(`Agent is not a member of channel "${channel.id}"`);
    }

    if (existing.replyToId && (!parent || parent.channelId !== channel.id)) {
      throw new Error("The original request is no longer available.");
    }
    const fallbackPrompt = parent?.content ?? `Regenerate this previous response:\n${existing.content}`;

    void this.#dispatchChannelAgentResponses(
      channel,
      [{ agentId: existing.senderId, guest: !isMember }],
      parent?.id ?? existing.replyToId ?? existing.id,
      fallbackPrompt,
      0,
      undefined,
      {
        replaceReply: existing,
        nonInteractive: options?.nonInteractive,
        attachments: parent?.attachments ?? [],
        visitedEdges: new Set<string>(),
        skipBridgeMirror: options?.skipBridgeMirror,
      },
    );

    return { regenerated: true, channelId: channel.id, agentId: existing.senderId };
  }

  #orderedMemberIds(channel: Channel): string[] {
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const id of channel.memberAgentIds) {
      if (!seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
    if (channel.ownerAgentId && !seen.has(channel.ownerAgentId)) {
      ordered.unshift(channel.ownerAgentId);
    }
    return ordered;
  }

  #maybeAutoCompactChannel(channelId: string): void {
    if (!this.deps.autoCompactChannel || this.deps.isDisposed()) return;
    if (this.autoCompactingChannels.has(channelId)) return;
    const activeCount = this.deps.db.countActiveChannelMessages(channelId);
    if (activeCount <= AUTO_COMPACT_ACTIVE_MESSAGE_THRESHOLD) return;
    this.autoCompactingChannels.add(channelId);
    try {
      this.deps.autoCompactChannel(channelId, AUTO_COMPACT_KEEP_RECENT);
    } catch {
      // Non-fatal background compaction
    } finally {
      this.autoCompactingChannels.delete(channelId);
    }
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
    const priorityAgentIds = new Set<string>([
      ...(channel.ownerAgentId ? [channel.ownerAgentId] : []),
      ...channel.memberAgentIds,
    ]);
    const excludeSelfId = input.senderType === "agent" ? input.senderId : undefined;
    const mentions = findMentionedAgentIds(input.content, allAgents, excludeSelfId, priorityAgentIds);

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
              ? this.#resolveDispatchTargets(
                  channel,
                  mentions,
                  input.targetAgentId,
                  true,
                  input.content,
                  true,
                )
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
    this.#publishMessage(created, "created");
    if (channel.mirrorToBridge && !options?.skipBridgeMirror) {
      this.deps.mirrorChannelMessageToBridges?.(channel, created);
    }
    return { channel, created, mentions };
  }

  #resolveDispatchTargets(
    channel: Channel,
    mentions: readonly string[],
    targetAgentId?: string | null,
    ownerAuthenticated = false,
    content = "",
    allowBroadcastAll = false,
  ): DispatchTarget[] {
    const isMember = (agentId: string) =>
      agentId === channel.ownerAgentId || channel.memberAgentIds.includes(agentId);
    if (targetAgentId) {
      if (!isMember(targetAgentId) && !ownerAuthenticated) {
        throw new Error(`Agent is not a member of channel "${channel.id}"`);
      }
      return [{ agentId: targetAgentId, guest: !isMember(targetAgentId) }];
    }
    if (allowBroadcastAll && hasBroadcastAllMention(content)) {
      const members = this.#orderedMemberIds(channel);
      return members.map((agentId) => ({ agentId, guest: false }));
    }
    if (mentions.length > 0) {
      const seen = new Set<string>();
      const resolved: DispatchTarget[] = [];
      for (const agentId of mentions) {
        if (seen.has(agentId)) continue;
        if (!isMember(agentId) && !ownerAuthenticated) continue;
        seen.add(agentId);
        resolved.push({ agentId, guest: !isMember(agentId) });
      }
      return resolved;
    }
    if (channel.routingMode === "broadcast" || channel.routingMode === "round-table") {
      const members = this.#orderedMemberIds(channel);
      if (members.length > 0) {
        return members.map((agentId) => ({ agentId, guest: false }));
      }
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
    const isAgentMentionDispatch = senderType === "agent" && mentions.length > 0;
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
        created.content,
        true,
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
          visitedEdges: new Set<string>(),
          skipBridgeMirror: options?.skipBridgeMirror,
        },
      );
    } else if (channel.status === "active" && isAgentMentionDispatch) {
      const memberTargets = mentions
        .filter((id) => id === channel.ownerAgentId || channel.memberAgentIds.includes(id))
        .map((id) => ({ agentId: id, guest: false }));
      if (memberTargets.length > 0) {
        const check = this.botLoopGuard.checkAndRecordAutomatedTurn(convKey, created.content);
        if (check.allowed) {
          const visitedEdges = new Set<string>(
            input.senderId ? memberTargets.map((t) => `${input.senderId}->${t.agentId}`) : [],
          );
          void this.#dispatchChannelAgentResponses(
            channel,
            memberTargets,
            created.id,
            created.content,
            1,
            undefined,
            {
              nonInteractive: true,
              attachments: created.attachments,
              visitedEdges,
              callerAgentId: input.senderId,
            },
          );
        }
      }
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
      created.content,
      true,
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
        visitedEdges: new Set<string>(),
        skipBridgeMirror: options?.skipBridgeMirror ?? true,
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
    options?: {
      replaceReply?: ChannelMessage;
      nonInteractive?: boolean;
      attachments?: AttachmentRef[];
      visitedEdges?: Set<string>;
      callerAgentId?: string;
      skipBridgeMirror?: boolean;
    },
    pendingProcessId?: string,
  ): Promise<void> {
    if (
      hop > MAX_CHANNEL_HOPS ||
      targets.length === 0 ||
      this.deps.isDisposed() ||
      this.deps.isEstopEngaged?.()
    ) {
      return;
    }
    const visitedEdges = options?.visitedEdges ?? new Set<string>();
    const dispatchedAtMs = Date.now();
    const allAgents = this.deps.db.listAgents();
    const dedupedTargets: DispatchTarget[] = [];
    const seenBatchIds = new Set<string>();
    for (const t of targets) {
      if (seenBatchIds.has(t.agentId)) continue;
      seenBatchIds.add(t.agentId);
      dedupedTargets.push(t);
    }

    const immediateTargets: DispatchTarget[] = [];
    const pendingRerunWaiters: Array<Promise<void>> = [];
    for (const target of dedupedTargets) {
      const runKey = `${channel.id}:${target.agentId}`;
      if (this.activeChannelAgentRuns.has(runKey)) {
        const existingPending = this.pendingChannelAgentReruns.get(runKey);
        const collectors = existingPending ? [...existingPending.collectors] : [];
        if (collected && !collectors.includes(collected)) {
          collectors.push(collected);
        }
        const waiters = existingPending ? [...existingPending.waiters] : [];
        pendingRerunWaiters.push(
          new Promise<void>((resolve) => {
            waiters.push(resolve);
          }),
        );
        const processId = existingPending?.processId ?? randomUUID();
        this.deps.db.queueChannelDispatches(replyToId, [{ processId, agentId: target.agentId }]);
        this.pendingChannelAgentReruns.set(runKey, {
          processId,
          channelId: channel.id,
          agentId: target.agentId,
          guest: target.guest,
          replyToId,
          requestContent,
          hop,
          collectors,
          waiters,
          options,
        });
      } else {
        immediateTargets.push(target);
      }
    }
    if (immediateTargets.length === 0) {
      if (pendingRerunWaiters.length > 0) {
        await Promise.all(pendingRerunWaiters);
      }
      return;
    }

    const queuedTargets = immediateTargets.map((target) => {
      const processId = pendingProcessId ?? randomUUID();
      return {
        ...target,
        processId,
        agentName: allAgents.find((a) => a.id === target.agentId)?.name,
        controller: new AbortController(),
      };
    });
    this.deps.db.queueChannelDispatches(replyToId, queuedTargets);
    const finalizedProcesses = new Set<string>();
    let channelControllers = this.activeControllers.get(channel.id);
    if (!channelControllers) {
      channelControllers = new Map<string, AbortController>();
      this.activeControllers.set(channel.id, channelControllers);
    }
    for (const entry of queuedTargets) {
      this.activeChannelAgentRuns.set(`${channel.id}:${entry.agentId}`, entry.processId);
      channelControllers.set(entry.processId, entry.controller);
    }

    const emitStatus = (params: {
      agentId: string;
      agentName?: string;
      processId: string;
      stage: ChannelAgentActivityStage;
      toolName?: string;
      lastStage?: ChannelAgentActivityStage;
      error?: string;
      guest?: boolean;
    }) => {
      if (params.stage === "completed" || params.stage === "failed" || params.stage === "aborted") {
        if (finalizedProcesses.has(params.processId)) return;
        finalizedProcesses.add(params.processId);
        if (params.stage === "aborted") this.deps.db.finishChannelDispatch(params.processId);
      } else if (params.stage === "thinking" || params.stage === "tool") {
        this.deps.db.advanceChannelDispatch(params.processId, params.stage);
      }
      this.deps.emit({
        type: "channel.agent.status",
        channelId: channel.id,
        agentId: params.agentId,
        ...(params.agentName ? { agentName: params.agentName } : {}),
        processId: params.processId,
        stage: params.stage,
        ...(params.toolName ? { toolName: params.toolName } : {}),
        ...(params.lastStage ? { lastStage: params.lastStage } : {}),
        ...(params.error ? { error: params.error } : {}),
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

    const runTargetEntry = async (entry: (typeof queuedTargets)[number]) => {
      const { agentId, guest, processId, agentName, controller } = entry;
      if (this.deps.isDisposed() || this.deps.isEstopEngaged?.() || controller.signal.aborted) {
        emitStatus({ agentId, agentName, processId, stage: "aborted", guest });
        return;
      }
      const currentChannel = this.deps.db.getChannel(channel.id);
      if (currentChannel?.status !== "active") {
        emitStatus({ agentId, agentName, processId, stage: "aborted", guest });
        return;
      }
      if (
        !guest &&
        agentId !== currentChannel.ownerAgentId &&
        !currentChannel.memberAgentIds.includes(agentId)
      ) {
        emitStatus({ agentId, agentName, processId, stage: "aborted", guest });
        return;
      }
      const agent = this.deps.db.getAgent(agentId);
      if (!agent) {
        emitStatus({ agentId, agentName, processId, stage: "aborted", guest });
        return;
      }

      let terminalEmitted = false;
      let lastActiveStage: "queued" | "thinking" | "tool" = "queued";
      let lastToolName: string | undefined;
      let lastActivityAtIso = new Date().toISOString();
      let postedAgentMsg: ChannelMessage | null = null;
      let authorizedAgentAttachments: AttachmentRef[] = [];
      let nextMentions: string[] = [];
      const runKey = `${channel.id}:${agent.id}`;
      const markAgentStatus = (nextStatus: "idle" | "error") => {
        if (guest || this.deps.isDisposed()) return;
        const current = this.deps.db.getAgent(agent.id);
        if (!current || current.status === nextStatus) return;
        const updated = this.deps.db.setAgentStatus(agent.id, nextStatus);
        if (updated) {
          this.deps.emit({ type: "agent.upserted", agent: updated });
        }
      };

      try {
        lastActiveStage = "thinking";
        lastActivityAtIso = new Date().toISOString();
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
          .filter((a) => a.id === currentChannel.ownerAgentId || currentChannel.memberAgentIds.includes(a.id))
          .map((a) => `@${a.name}`)
          .join(", ");
        const ownerContextLine = ownerAgent
          ? agent.id === ownerAgent.id
            ? `You are the Channel Lead (Ketua Kanal) for "#${currentChannel.name}". When delegating work with @Name, you can ask teammates to @mention you back upon completion so you can deliver a unified final answer (up to ${MAX_CHANNEL_HOPS} handoff hops).`
            : `Channel Lead (Ketua Kanal): @${ownerAgent.name}. When finishing a task assigned by @${ownerAgent.name}, @mention @${ownerAgent.name} if a final review or summary is needed.`
          : "";
        const routingModeLine =
          currentChannel.routingMode === "round-table"
            ? "Round-table collaboration mode: members take turns sequentially. Build on or critique teammates' earlier replies above without repeating them verbatim."
            : currentChannel.routingMode === "broadcast"
              ? "Broadcast collaboration mode: all channel members respond independently from their own role and perspective."
              : "";
        const sharedCollaborationLine = this.deps.sharedRoot
          ? `Shared multi-agent folder (place collaborative files here so all channel members can access/edit them): ${this.deps.sharedRoot}`
          : "";

        const pinnedMessages = guest ? [] : this.deps.db.listPinnedChannelMessages(channel.id, 15).reverse();
        const pinnedBlock =
          pinnedMessages.length > 0
            ? `Pinned Channel Decisions & Notes (always respect these):\n${pinnedMessages
                .map((p) => `- [${p.senderName}]: ${p.content.replace(/\s+/g, " ").trim().slice(0, 320)}`)
                .join("\n")}`
            : "";

        const replacement = hop === 0 ? options?.replaceReply : undefined;
        const recent = guest
          ? []
          : replacement
            ? this.deps.db
                .readChannelMessageWindow(channel.id, replyToId, 29, 0)
                .filter((m) => m.id !== replacement.id)
            : this.deps.db.listChannelMessages(channel.id, 30);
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
          return;
        }
        const prompt = guest
          ? `The Owner has invited you for a one-time reply. You have not been given channel history or ongoing channel access. Respond only to this request:\n\n${guestText}`
          : [
              `You are participating in the shared multi-agent channel "#${currentChannel.name}" (${currentChannel.topic || "General collaboration"}).`,
              ownerContextLine,
              routingModeLine,
              sharedCollaborationLine,
              currentChannel.instructions.trim()
                ? `Channel Instructions:\n${currentChannel.instructions.trim()}`
                : "",
              pinnedBlock,
              currentChannel.goals.some((g) => g.status === "active")
                ? `Channel Goals:\n${currentChannel.goals
                    .filter((g) => g.status === "active")
                    .map(
                      (g) =>
                        `- [${g.priority.toUpperCase()}] ${g.title}${g.description ? ` — ${g.description}` : ""}`,
                    )
                    .join("\n")}`
                : "",
              !replacement && currentChannel.compactedSummary.trim()
                ? `Compacted Earlier Channel Context:\n${currentChannel.compactedSummary.trim()}`
                : "",
              memberNames ? `Teammates in this channel (mention @Name to delegate): ${memberNames}` : "",
              `Recent channel conversation:\n${transcript}`,
              replacement ? `Regenerate a reply to this original request:\n${requestContent}` : "",
              `Respond concisely as ${agent.name}.`,
            ]
              .filter(Boolean)
              .join("\n\n");

        const agentAttachments: AttachmentRef[] = [];
        const responseText = await this.deps.runQuickPrompt(agent.id, prompt, [], {
          ...(guest ? {} : { channelId: channel.id }),
          signal: controller.signal,
          nonInteractive: options?.nonInteractive,
          queuedAtMs: dispatchedAtMs,
          ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
          onAttachment: (att) => {
            lastActivityAtIso = new Date().toISOString();
            agentAttachments.push(att);
          },
          onActivity: () => {
            lastActivityAtIso = new Date().toISOString();
          },
          onTextDelta: (textDelta) => {
            lastActivityAtIso = new Date().toISOString();
            if (!terminalEmitted && !this.deps.isDisposed() && !controller.signal.aborted) {
              this.deps.emit({
                type: "channel.agent.delta",
                channelId: channel.id,
                agentId: agent.id,
                agentName: agent.name,
                processId,
                textDelta,
                ...(guest ? { guest: true } : {}),
                updatedAt: new Date().toISOString(),
              });
            }
          },
          onStatusChange: (status) => {
            lastActiveStage = status.stage;
            if (status.toolName) {
              lastToolName = status.toolName;
            }
            lastActivityAtIso = new Date().toISOString();
            if (!terminalEmitted && !this.deps.isDisposed() && !controller.signal.aborted) {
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
          ...(guest ? { minimalContext: true, disableTools: true, internalSystemCall: false } : {}),
        });
        if (controller.signal.aborted || this.deps.isDisposed()) {
          terminalEmitted = true;
          emitStatus({ agentId: agent.id, agentName: agent.name, processId, stage: "aborted", guest });
        } else {
          authorizedAgentAttachments = filterAuthorizedAttachmentsForAgent({
            agent,
            sharedRoot: this.deps.sharedRoot,
            attachments: agentAttachments,
            isGuest: guest,
          });
          if (!responseText.trim() && authorizedAgentAttachments.length === 0) {
            const stageSummary = lastToolName ? `${lastActiveStage}:${lastToolName}` : lastActiveStage;
            const emptyFailureMsg = `${agent.name} berhenti tanpa menghasilkan respons (tahap terakhir: ${stageSummary}, aktivitas terakhir: ${lastActivityAtIso}). Periksa kuota/koneksi provider atau ulangi tugas ini.`;
            terminalEmitted = true;
            emitStatus({
              agentId: agent.id,
              agentName: agent.name,
              processId,
              stage: "failed",
              lastStage: lastActiveStage,
              ...(lastToolName ? { toolName: lastToolName } : {}),
              error: emptyFailureMsg,
              guest,
            });
            markAgentStatus("error");
            const errMsg = this.deps.db.createChannelMessage(
              {
                channelId: channel.id,
                senderType: "system",
                senderId: "system",
                senderName: "System",
                content: emptyFailureMsg,
                replyToId,
              },
              undefined,
              processId,
            );
            this.#publishMessage(errMsg, "created");
          } else {
            if (agent.status === "error") {
              markAgentStatus("idle");
            }

            const priorityIds = new Set<string>([
              ...(currentChannel.ownerAgentId ? [currentChannel.ownerAgentId] : []),
              ...currentChannel.memberAgentIds,
            ]);
            nextMentions = findMentionedAgentIds(responseText, allAgents, agent.id, priorityIds);

            const agentMsg = this.deps.db.createChannelMessage(
              {
                channelId: channel.id,
                senderType: "agent",
                senderId: agent.id,
                senderName: agent.name,
                content: responseText,
                replyToId: replacement ? replacement.replyToId : replyToId,
                mentions: nextMentions,
                attachments: authorizedAgentAttachments,
              },
              replacement,
              processId,
            );
            if (replacement) {
              this.deps.emit({
                type: "channel.message.deleted",
                channelId: channel.id,
                messageId: replacement.id,
                unreadCount: this.deps.db.getChannel(replacement.channelId)?.unreadCount,
              });
            }
            postedAgentMsg = agentMsg;
            this.#publishMessage(agentMsg, "created");
            if (currentChannel.mirrorToBridge && !options?.skipBridgeMirror) {
              this.deps.mirrorChannelMessageToBridges?.(currentChannel, agentMsg);
            }
            collected?.push(agentMsg);
            terminalEmitted = true;
            emitStatus({
              agentId: agent.id,
              agentName: agent.name,
              processId,
              stage: "completed",
              guest,
            });
            this.#maybeAutoCompactChannel(channel.id);
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Turn failed";
        const isIntentionalAbort =
          controller.signal.aborted ||
          this.deps.isDisposed() ||
          /stopped by user|orchestrator run aborted/i.test(message);
        const stageSummary = lastToolName ? `${lastActiveStage}:${lastToolName}` : lastActiveStage;
        const formattedFailure = isIntentionalAbort
          ? message
          : `${formatUserErrorWithReference(message)} (tahap terakhir: ${stageSummary}, aktivitas terakhir: ${lastActivityAtIso})`;
        terminalEmitted = true;
        emitStatus({
          agentId: agent.id,
          agentName: agent.name,
          processId,
          stage: isIntentionalAbort ? "aborted" : "failed",
          ...(!isIntentionalAbort
            ? {
                lastStage: lastActiveStage,
                error: formattedFailure,
              }
            : {}),
          ...(lastToolName ? { toolName: lastToolName } : {}),
          guest,
        });
        if (!this.deps.isDisposed() && !isIntentionalAbort) {
          markAgentStatus("error");
          const errMsg = this.deps.db.createChannelMessage(
            {
              channelId: channel.id,
              senderType: "system",
              senderId: "system",
              senderName: "System",
              content: `${agent.name} error: ${formattedFailure}`,
              replyToId,
            },
            undefined,
            processId,
          );
          this.#publishMessage(errMsg, "created");
        }
      } finally {
        channelControllers?.delete(processId);
        if (this.activeChannelAgentRuns.get(runKey) === processId) {
          this.activeChannelAgentRuns.delete(runKey);
        }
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

      if (
        postedAgentMsg &&
        !guest &&
        nextMentions.length > 0 &&
        hop < MAX_CHANNEL_HOPS &&
        !this.deps.isDisposed() &&
        !this.deps.isEstopEngaged?.() &&
        !controller.signal.aborted
      ) {
        const memberMentions = nextMentions.filter((id) => {
          // A later seat already receives this message in its transcript. Awaiting its
          // rerun here would prevent the sequential dispatcher from reaching it.
          if (channel.routingMode === "round-table" && this.activeChannelAgentRuns.has(`${channel.id}:${id}`))
            return false;
          if (id !== currentChannel.ownerAgentId && !currentChannel.memberAgentIds.includes(id)) {
            return false;
          }
          const edgeKey = `${agent.id}->${id}`;
          if (visitedEdges.has(edgeKey)) {
            return false;
          }
          visitedEdges.add(edgeKey);
          return true;
        });
        if (memberMentions.length > 0) {
          const loopCheck = this.botLoopGuard.checkAndRecordAutomatedTurn(
            `channel:${channel.id}`,
            postedAgentMsg.content,
          );
          if (loopCheck.allowed) {
            await this.#dispatchChannelAgentResponses(
              channel,
              memberMentions.map((id) => ({ agentId: id, guest: false })),
              postedAgentMsg.id,
              postedAgentMsg.content,
              hop + 1,
              collected,
              {
                ...options,
                attachments: authorizedAgentAttachments,
                visitedEdges,
                callerAgentId: agent.id,
              },
            );
          }
        }
      }

      const trailing = this.pendingChannelAgentReruns.get(runKey);
      if (trailing && !this.activeChannelAgentRuns.has(runKey)) {
        this.pendingChannelAgentReruns.delete(runKey);
        try {
          if (!controller.signal.aborted && !this.deps.isDisposed() && !this.deps.isEstopEngaged?.()) {
            const refreshedChannel = this.deps.db.getChannel(channel.id);
            if (refreshedChannel?.status === "active") {
              const trailingCollected: ChannelMessage[] = [];
              await this.#dispatchChannelAgentResponses(
                refreshedChannel,
                [{ agentId: trailing.agentId, guest: trailing.guest }],
                trailing.replyToId,
                trailing.requestContent,
                trailing.hop,
                trailingCollected,
                trailing.options,
                trailing.processId,
              );
              for (const msg of trailingCollected) {
                if (collected && !collected.some((c) => c.id === msg.id)) {
                  collected.push(msg);
                }
                for (const collector of trailing.collectors) {
                  if (!collector.some((c) => c.id === msg.id)) {
                    collector.push(msg);
                  }
                }
              }
            }
          }
        } finally {
          this.deps.db.finishChannelDispatch(trailing.processId);
          for (const resolve of trailing.waiters) resolve();
        }
      }
    };

    try {
      const runSequentially = channel.routingMode === "round-table" && hop === 0 && queuedTargets.length > 1;
      if (runSequentially) {
        for (const entry of queuedTargets) {
          await runTargetEntry(entry).catch(() => {});
        }
      } else {
        await Promise.allSettled(queuedTargets.map((entry) => runTargetEntry(entry)));
      }
      if (pendingRerunWaiters.length > 0) {
        await Promise.all(pendingRerunWaiters);
      }
    } finally {
      for (const entry of queuedTargets) {
        channelControllers.delete(entry.processId);
        const runKey = `${channel.id}:${entry.agentId}`;
        if (this.activeChannelAgentRuns.get(runKey) === entry.processId)
          this.activeChannelAgentRuns.delete(runKey);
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
      if (channelControllers.size === 0) {
        this.activeControllers.delete(channel.id);
      }
    }
  }

  listAgentMail(toAgentId?: string): AgentMailItem[] {
    return this.deps.db.listAgentMail(toAgentId);
  }

  async sendAgentMail(
    input: SendAgentMailInput,
    options?: { triggerOrigin?: MacNodeTriggerOrigin; trace?: DelegationTrace },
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
    const trace = options?.trace;
    if (
      input.autoTriggerTurn &&
      trace &&
      (trace.chain.at(-1) !== input.fromAgentId ||
        trace.chain.length >= 3 ||
        trace.chain.includes(targetAgent.id))
    ) {
      throw new Error("Loop guard: circular or over-depth mailbox delegation.");
    }
    const mail = this.deps.db.createAgentMail(sanitizedInput);
    this.deps.emit({ type: "mailbox.updated", mail });
    if (sanitizedInput.autoTriggerTurn) {
      await this.deps.sendMessage(
        {
          agentId: sanitizedInput.toAgentId,
          separateTurn: true,
          prompt: `[Agent Mail from ${sanitizedInput.fromName} — Subject: ${sanitizedInput.subject}]\n${sanitizedInput.body}`,
          attachmentPaths: sanitizedInput.attachmentPaths ?? [],
        },
        {
          nonInteractive: true,
          triggerOrigin: options?.triggerOrigin ?? "bridge",
          trace: trace ? { rootId: trace.rootId, chain: [...trace.chain, targetAgent.id] } : undefined,
        },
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
