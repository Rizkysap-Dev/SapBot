import type { Agent, Channel, ChannelAgentActivityStage } from "@sapbot/contracts";

export interface AtMentionTokenMatch {
  query: string;
  tokenStart: number;
  tokenEnd: number;
}

export interface ChannelLiveActivityEntry {
  channelId: string;
  agentId: string;
  agentName: string;
  processId: string;
  stage: "queued" | "thinking" | "tool";
  toolName?: string;
  guest?: boolean;
  updatedAt: string;
}

export interface ChannelActivityStatusEventLike {
  channelId: string;
  agentId: string;
  agentName?: string;
  processId: string;
  stage: ChannelAgentActivityStage;
  toolName?: string;
  guest?: boolean;
  updatedAt: string;
}

export interface MentionSegment {
  text: string;
  isMention: boolean;
  agentId?: string;
  agentName?: string;
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Formats verbose MCP or shell/ACP tool identifiers into a compact single-line UI label.
 */
export function formatCompactToolLabel(rawToolName?: string | null, maxChars = 40): string {
  if (!rawToolName) return "";
  const collapsed = rawToolName.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  const strippedMcp = collapsed.replace(/^mcp_sapbot_mcp__/i, "").replace(/^mcp__[a-z0-9_-]+?__/i, "");
  let clean = strippedMcp || collapsed;
  if (rawToolName.includes("\n") || collapsed.length > maxChars) {
    if (/\bffmpeg\b/i.test(clean)) clean = "Run ffmpeg";
    else if (/\bedge-tts\b/i.test(clean)) clean = "Run edge-tts";
    else if (/\bpython(?:3)?\b|\bfrom PIL\b|\bimport Path\b/i.test(clean)) clean = "Run Python script";
    else if (/^\/(?:usr|bin|data|opt|Users|home|var|tmp)\//.test(clean)) {
      const bin = clean.split(/\s+/)[0]?.split("/").filter(Boolean).pop();
      clean = bin ? `Run ${bin}` : clean;
    }
  }
  return clean.length > maxChars ? `${clean.slice(0, Math.max(8, maxChars - 1))}…` : clean;
}

/**
 * Detects an active `@query` mention token immediately preceding the caret.
 * Triggers after start-of-string, whitespace, newlines, or opening punctuation.
 */
export function findAtMentionToken(text: string, cursorIndex: number): AtMentionTokenMatch | null {
  const safeCursor = Math.max(0, Math.min(cursorIndex, text.length));
  const before = text.slice(0, safeCursor);
  const match = before.match(/(?:^|[\s([{"',:;/-])@([^\s@]*)$/);
  if (!match) return null;
  const query = match[1] ?? "";
  const tokenStart = before.length - (1 + query.length);
  return {
    query: query.toLowerCase(),
    tokenStart,
    tokenEnd: safeCursor,
  };
}

/**
 * Splits text into plain and highlighted `@AgentName` / `@AgentSlug` segments.
 */
export function tokenizeMentionSegments(
  text: string,
  agents: ReadonlyArray<Pick<Agent, "id" | "name">>,
): MentionSegment[] {
  if (!text?.includes("@")) {
    return text ? [{ text, isMention: false }] : [];
  }

  const handleVariants: Array<{ handle: string; agent?: Pick<Agent, "id" | "name">; broadcast?: boolean }> = [
    { handle: "all", broadcast: true },
    { handle: "everyone", broadcast: true },
    { handle: "semua", broadcast: true },
  ];
  for (const agent of agents) {
    const clean = agent.name.trim();
    if (!clean) continue;
    handleVariants.push({ handle: clean, agent });
    const compact = clean.replace(/\s+/g, "");
    if (compact && compact !== clean) {
      handleVariants.push({ handle: compact, agent });
    }
  }
  if (handleVariants.length === 0) {
    return [{ text, isMention: false }];
  }

  handleVariants.sort((a, b) => b.handle.length - a.handle.length);
  const byLowerHandle = new Map<string, { agent?: Pick<Agent, "id" | "name">; broadcast?: boolean }>();
  for (const variant of handleVariants) {
    const key = variant.handle.toLowerCase();
    if (!byLowerHandle.has(key)) {
      byLowerHandle.set(key, { agent: variant.agent, broadcast: variant.broadcast });
    }
  }

  const alternation = handleVariants.map((v) => escapeRegexLiteral(v.handle)).join("|");
  const rx = new RegExp(`(^|[^\\p{L}\\p{N}_])(@(?:${alternation}))(?=$|[^\\p{L}\\p{N}_])`, "giu");
  const segments: MentionSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(rx)) {
    const fullIndex = match.index ?? 0;
    const prefix = match[1] ?? "";
    const mentionText = match[2] ?? "";
    const mentionStart = fullIndex + prefix.length;
    if (mentionStart > cursor) {
      segments.push({ text: text.slice(cursor, mentionStart), isMention: false });
    }
    const matched = byLowerHandle.get(mentionText.slice(1).toLowerCase());
    segments.push({
      text: mentionText,
      isMention: true,
      agentId: matched?.agent?.id ?? (matched?.broadcast ? "__all__" : undefined),
      agentName: matched?.agent?.name ?? (matched?.broadcast ? "all" : undefined),
    });
    cursor = mentionStart + mentionText.length;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), isMention: false });
  }
  return segments;
}

/**
 * Filters and ranks agents for channel `@mention` autocomplete:
 * Channel Lead (`ownerAgentId`) first, then channel members, then guest agents.
 */
export function filterChannelMentionAgents<T extends Pick<Agent, "id" | "name" | "role" | "description">>(
  agents: readonly T[],
  channel: Pick<Channel, "ownerAgentId" | "memberAgentIds">,
  rawQuery: string,
): T[] {
  const query = rawQuery.trim().toLowerCase();
  const memberSet = new Set(channel.memberAgentIds);

  const filtered = query
    ? agents.filter((agent) => {
        const name = agent.name.toLowerCase();
        const slug = name.replace(/\s+/g, "");
        const role = (agent.role ?? "").toLowerCase();
        const desc = (agent.description ?? "").toLowerCase();
        return name.includes(query) || slug.includes(query) || role.includes(query) || desc.includes(query);
      })
    : [...agents];

  return [...filtered].sort((a, b) => {
    const rank = (agent: T): number => {
      if (channel.ownerAgentId && agent.id === channel.ownerAgentId) return 0;
      if (memberSet.has(agent.id)) return 1;
      return 2;
    };
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return 0;
  });
}

/**
 * Inserts `@AgentSlug ` at the active caret or replaces the active `@query` token.
 */
export function insertAtMentionText(
  text: string,
  cursorIndex: number,
  agentName: string,
  activeToken?: Pick<AtMentionTokenMatch, "tokenStart" | "tokenEnd"> | null,
): { nextText: string; nextCursorIndex: number } {
  const slug = agentName.replace(/\s+/g, "");
  const safeCursor = Math.max(0, Math.min(cursorIndex, text.length));
  const start = activeToken ? Math.max(0, Math.min(activeToken.tokenStart, text.length)) : safeCursor;
  const end = activeToken ? Math.max(start, Math.min(activeToken.tokenEnd, text.length)) : safeCursor;

  const before = text.slice(0, start);
  const after = text.slice(end);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsTrailingSpace = after.length === 0 || !/^\s/.test(after);
  const insertion = `${needsLeadingSpace ? " " : ""}@${slug}${needsTrailingSpace ? " " : ""}`;
  const consumeExistingSpace = !needsTrailingSpace && after.startsWith(" ") ? 1 : 0;
  return {
    nextText: `${before}${insertion}${after}`,
    nextCursorIndex: before.length + insertion.length + consumeExistingSpace,
  };
}

/**
 * Reduces live `channel.agent.status` events for a specific channel, removing entries
 * immediately on terminal states (`completed`, `failed`, `aborted`).
 */
export function reduceChannelActivityMap(
  current: Record<string, ChannelLiveActivityEntry>,
  targetChannelId: string,
  event: ChannelActivityStatusEventLike,
  fallbackAgentName?: string,
): Record<string, ChannelLiveActivityEntry> {
  if (event.channelId !== targetChannelId) {
    return current;
  }
  const key = `${event.agentId}:${event.processId}`;
  if (event.stage === "completed" || event.stage === "failed" || event.stage === "aborted") {
    if (!(key in current)) return current;
    const next = { ...current };
    delete next[key];
    return next;
  }
  return {
    ...current,
    [key]: {
      channelId: event.channelId,
      agentId: event.agentId,
      agentName: event.agentName || fallbackAgentName || event.agentId,
      processId: event.processId,
      stage: event.stage,
      ...(event.toolName ? { toolName: event.toolName } : {}),
      ...(event.guest ? { guest: true } : {}),
      updatedAt: event.updatedAt,
    },
  };
}
