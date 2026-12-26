import type { Agent, Channel } from "@sapbot/contracts";

export interface AtMentionTokenMatch {
  query: string;
  tokenStart: number;
  tokenEnd: number;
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
    return rank(a) - rank(b);
  });
}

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

export function tokenizeMentionSegments(
  text: string,
  agents: ReadonlyArray<Pick<Agent, "id" | "name">>,
): MentionSegment[] {
  if (!text?.includes("@")) {
    return text ? [{ text, isMention: false }] : [];
  }

  const variants: Array<{ handle: string; agent?: Pick<Agent, "id" | "name">; broadcast?: boolean }> = [
    { handle: "all", broadcast: true },
    { handle: "everyone", broadcast: true },
    { handle: "semua", broadcast: true },
  ];
  for (const agent of agents) {
    const clean = agent.name.trim();
    if (!clean) continue;
    variants.push({ handle: clean, agent });
    const compact = clean.replace(/\s+/g, "");
    if (compact && compact !== clean) {
      variants.push({ handle: compact, agent });
    }
  }
  if (variants.length === 0) {
    return [{ text, isMention: false }];
  }

  variants.sort((a, b) => b.handle.length - a.handle.length);
  const byLowerHandle = new Map<string, { agent?: Pick<Agent, "id" | "name">; broadcast?: boolean }>();
  for (const v of variants) {
    const key = v.handle.toLowerCase();
    if (!byLowerHandle.has(key)) byLowerHandle.set(key, { agent: v.agent, broadcast: v.broadcast });
  }

  const alternation = variants.map((v) => escapeRegexLiteral(v.handle)).join("|");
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
