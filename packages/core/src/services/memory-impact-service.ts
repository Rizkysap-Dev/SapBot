import { createHash } from "node:crypto";
import type {
  MemoryCorrectionApplyMode,
  MemoryCorrectionApplyResult,
  MemoryCorrectionImpactPreview,
  MemoryCorrectionRoutineImpact,
  MemoryItem,
  MemoryScope,
} from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import {
  doDeclarativeFactsConflict,
  extractDeclarativeFact,
  findSupersededMemoryCandidate,
  isMemoryActive,
} from "./hybrid-memory-service.js";

export type {
  MemoryCorrectionApplyMode,
  MemoryCorrectionApplyResult,
  MemoryCorrectionImpactPreview,
  MemoryCorrectionRoutineImpact,
};

/**
 * Deterministically previews the scope, reader agents, conflicting facts, and
 * upcoming routines potentially impacted by a proposed memory correction before
 * any mutation is committed. Never auto-reschedules routines.
 */
export function previewMemoryCorrectionImpact(
  db: SapBotDatabase,
  params: {
    agentId: string;
    newContent: string;
    scope?: MemoryScope;
    channelId?: string | null;
    threadId?: string | null;
    mode?: MemoryCorrectionApplyMode;
    nowMs?: number;
  },
): MemoryCorrectionImpactPreview {
  const global = params.mode === "global-preference";
  const channelId = global ? null : params.channelId?.trim() || null;
  const threadId = global || channelId ? null : params.threadId?.trim() || null;
  const scope: MemoryScope = global ? "shared-global" : channelId ? "channel" : (params.scope ?? "private");
  const nowMs = params.nowMs ?? Date.now();

  const fact = extractDeclarativeFact(params.newContent);
  const allMemories = db.listMemories(params.agentId);
  const activeScoped = allMemories.filter(
    (m) =>
      isMemoryActive(m, nowMs) &&
      (m.scope ?? "private") === scope &&
      (m.channelId ?? null) === channelId &&
      (m.threadId ?? null) === threadId,
  );

  const affectedMemories: MemoryItem[] = [];
  const contradicted = findSupersededMemoryCandidate(params.newContent, activeScoped, {
    scope,
    channelId,
    threadId,
    nowMs,
  });
  if (contradicted) {
    affectedMemories.push(contradicted);
  }
  if (fact) {
    for (const mem of activeScoped) {
      if (affectedMemories.some((a) => a.id === mem.id)) continue;
      const existingFact = extractDeclarativeFact(mem.content);
      if (!existingFact) continue;
      const isRephrasedDuplicate =
        existingFact.subject === fact.subject &&
        existingFact.relation === fact.relation &&
        existingFact.purpose === fact.purpose &&
        existingFact.value === fact.value &&
        !fact.additive;
      if (
        (doDeclarativeFactsConflict(existingFact, fact) || isRephrasedDuplicate) &&
        mem.content.trim().toLowerCase() !== params.newContent.trim().toLowerCase()
      ) {
        affectedMemories.push(mem);
      }
    }
  }

  // Keep only explicit grants shared by every replaced fact. An identical
  // existing destination retains its own grants when createMemory deduplicates.
  const destination = activeScoped.find(
    (m) => m.content.trim().toLowerCase() === params.newContent.trim().toLowerCase(),
  );
  const grants = (field: "sharedWithAgents" | "sharedWithChannels") => {
    const prior = new Set(affectedMemories.flatMap((m) => m[field] ?? []));
    const retained = new Set(destination?.[field] ?? []);
    for (const id of prior) {
      if (affectedMemories.every((m) => !m.needsReview && m[field]?.includes(id))) retained.add(id);
    }
    return {
      retained: [...retained].sort(),
      removed: [...prior].filter((id) => !retained.has(id)).sort(),
    };
  };
  const agents = grants("sharedWithAgents");
  const channels = grants("sharedWithChannels");
  const readerAgentSet = new Set<string>();
  if (affectedMemories.length) readerAgentSet.add(params.agentId);
  for (const mem of affectedMemories) {
    for (const id of mem.sharedWithAgents ?? []) readerAgentSet.add(id);
  }
  if (scope === "shared-global") {
    for (const agent of db.listAgents()) readerAgentSet.add(agent.id);
  }

  const subjectTokens = new Set(
    (fact?.subject.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((t) => t.length >= 3),
  );
  const potentiallyAffectedRoutines: MemoryCorrectionRoutineImpact[] = [];
  if (affectedMemories.length > 0 && subjectTokens.size > 0) {
    for (const agentId of readerAgentSet) {
      const routines = db.listRoutines(agentId).filter((r) => r.enabled);
      for (const routine of routines) {
        const hay = `${routine.name} ${routine.prompt}`.toLowerCase();
        const matched = Array.from(subjectTokens).filter((tok) => hay.includes(tok));
        if (matched.length > 0) {
          potentiallyAffectedRoutines.push({
            routineId: routine.id,
            name: routine.name,
            agentId: routine.agentId,
            matchedTerms: matched,
            autoRescheduled: false,
          });
        }
      }
    }
  }

  const hasImpact = affectedMemories.length > 0 || potentiallyAffectedRoutines.length > 0;
  const impact = {
    retainedAgentIds: agents.retained,
    retainedChannelIds: channels.retained,
    removedAgentIds: agents.removed,
    removedChannelIds: channels.removed,
    hasImpact,
    subject: fact?.subject ?? null,
    proposedValue: fact?.value ?? null,
    targetScope: scope,
    targetChannelId: channelId,
    targetThreadId: threadId,
    affectedMemories: affectedMemories.map((m) => ({
      id: m.id,
      content: m.content,
      scope: m.scope ?? "private",
      channelId: m.channelId ?? null,
      threadId: m.threadId ?? null,
      agentId: m.agentId,
    })),
    readerAgentIds: Array.from(readerAgentSet),
    potentiallyAffectedRoutines,
    recommendedModes: ["project-only", "global-preference"],
  } satisfies Omit<MemoryCorrectionImpactPreview, "revision">;
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        params.agentId,
        params.newContent.trim(),
        params.mode ?? "project-only",
        impact,
        destination?.id,
        destination?.updatedAt,
        affectedMemories.map((m) => m.updatedAt),
      ]),
    )
    .digest("hex");
  return { ...impact, revision };
}

/**
 * Applies a memory correction strictly according to the user's selected scope mode:
 * - `one-time`: does not mutate persistent memory at all
 * - `project-only`: persists and supersedes only inside the target thread/channel scope
 * - `global-preference`: persists as shared-global preference without mutating unrelated thread scopes
 */
export function applyMemoryCorrectionWithScope(
  db: SapBotDatabase,
  params: {
    agentId: string;
    newContent: string;
    mode: MemoryCorrectionApplyMode;
    tags?: string[];
    expectedRevision?: string;
    scope?: MemoryScope;
    channelId?: string | null;
    threadId?: string | null;
  },
): MemoryCorrectionApplyResult {
  if (params.mode === "one-time") {
    return {
      mode: "one-time",
      applied: false,
      createdMemory: null,
      supersededMemoryIds: [],
    };
  }

  const preview = previewMemoryCorrectionImpact(db, params);
  if (params.expectedRevision !== undefined && params.expectedRevision !== preview.revision) {
    throw new Error("Memory impact changed. Preview the correction again before applying it.");
  }

  const affectedIds = preview.affectedMemories.map((m) => m.id);
  const created = db.createMemory({
    agentId: params.agentId,
    content: params.newContent,
    // Legacy origin tags must not override the scope the user previewed.
    tags: (params.tags ?? ["corrected"]).filter(
      (tag) =>
        !/^(channel:|thread:|(?:channel-private|thread-private|shared-global|shared-agent|global)$)/.test(
          tag.trim(),
        ),
    ),
    scope: preview.targetScope,
    channelId: preview.targetChannelId,
    threadId: preview.targetThreadId,
    sharedWithAgents: preview.retainedAgentIds,
    sharedWithChannels: preview.retainedChannelIds,
    supersedesId: affectedIds[0],
    supersedesIds: affectedIds,
  });

  const affectedSet = new Set(affectedIds);
  const supersededMemoryIds = db
    .listMemories(params.agentId)
    .filter((m) => affectedSet.has(m.id) && m.supersededById === created.id)
    .map((m) => m.id);

  return {
    mode: params.mode,
    applied: true,
    createdMemory: created,
    supersededMemoryIds,
  };
}
