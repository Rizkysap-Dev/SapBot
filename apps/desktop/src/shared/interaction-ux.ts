import type { InteractionRequest, Thread } from "@sapbot/contracts";

/** Returns true when a URL points at a local loopback address rather than a remote host. */
export function isLoopbackHttpUrl(rawUrl?: string | null): boolean {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return false;
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed);
}

/**
 * Resolves the OAuth redirect URI for Remote/VPS connections.
 * When connected to a non-loopback host, empty or backend-default loopback URLs
 * (`127.0.0.1` / `localhost`) are rewritten to `<activeUrl><callbackPath>` so the
 * browser can complete OAuth directly against the VPS endpoint.
 */
export function resolveRemoteOAuthRedirectUri(params: {
  providedRedirectUri?: string | null;
  remoteServerUrl?: string | null;
  callbackPath: string;
}): string | undefined {
  const cleanRemote = params.remoteServerUrl?.trim().replace(/\/+$/, "") || "";
  const isRemoteNonLoopback = Boolean(cleanRemote) && !isLoopbackHttpUrl(cleanRemote);
  const provided = params.providedRedirectUri?.trim() || "";
  const cleanPath = params.callbackPath.startsWith("/") ? params.callbackPath : `/${params.callbackPath}`;

  if (!isRemoteNonLoopback) {
    return provided || undefined;
  }
  if (!provided || isLoopbackHttpUrl(provided)) {
    return `${cleanRemote}${cleanPath}`;
  }
  return provided;
}

/**
 * Merges a single agent's freshly fetched pending interactions into the global list
 * without wiping pending interactions belonging to other agents or channels.
 */
export function mergeAgentPendingInteractions(
  previousGlobal: readonly InteractionRequest[],
  agentId: string,
  freshForAgent: readonly InteractionRequest[],
): InteractionRequest[] {
  const others = previousGlobal.filter((item) => item.status === "pending" && item.agentId !== agentId);
  const nextForAgent = freshForAgent.filter((item) => item.status === "pending");
  const seen = new Set<string>();
  const merged: InteractionRequest[] = [];
  for (const item of [...others, ...nextForAgent]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

export interface PartitionedAgentInteractions {
  /** Pending interactions matching the active thread directly (and not bound to a channel). */
  directInteractions: InteractionRequest[];
  /** Pending non-channel interactions for this agent on ephemeral or other threads. */
  fallbackAgentInteractions: InteractionRequest[];
  /** Pending interactions for this agent that originated inside a Team Channel. */
  channelRedirectInteractions: InteractionRequest[];
}

/**
 * Partitions an agent's pending interactions so neither ephemeral/delegated turns nor
 * cross-thread/channel prompts ever become invisible in Chat.
 */
export function partitionAgentChatInteractions(params: {
  interactions: readonly InteractionRequest[];
  agentId: string;
  selectedThreadId: string | null;
  threads: readonly Thread[];
}): PartitionedAgentInteractions {
  const { interactions, agentId, selectedThreadId, threads } = params;
  const visibleThreadIds = new Set(threads.filter((t) => !t.isHidden).map((t) => t.id));
  const directInteractions: InteractionRequest[] = [];
  const fallbackAgentInteractions: InteractionRequest[] = [];
  const channelRedirectInteractions: InteractionRequest[] = [];

  for (const item of interactions) {
    if (item.status !== "pending" || item.agentId !== agentId) continue;
    if (item.channelId) {
      channelRedirectInteractions.push(item);
      continue;
    }
    if (!selectedThreadId || item.threadId === selectedThreadId) {
      directInteractions.push(item);
      continue;
    }
    if (!visibleThreadIds.has(item.threadId) || item.threadId !== selectedThreadId) {
      fallbackAgentInteractions.push(item);
    }
  }

  return {
    directInteractions,
    fallbackAgentInteractions,
    channelRedirectInteractions,
  };
}
