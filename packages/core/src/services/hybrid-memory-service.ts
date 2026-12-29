import type { MemoryItem, MemorySearchHit, MemoryType } from "@sapbot/contracts";
import {
  computeLocalSemanticVector,
  cosineSimilarity,
  type EmbeddingProviderConfig,
  type EmbeddingVectorResult,
  expandBilingualQueryTerms,
  generateEmbeddingVector,
  hasLocalSemanticEvidence,
  LOCAL_EMBEDDING_DIMS,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_PROVIDER,
  reciprocalRankFusion,
  sha256Text,
} from "./embedding-service.js";

export interface StoredMemoryEmbedding {
  memoryId: string;
  provider: string;
  model: string;
  dimensions: number;
  vector: number[];
  contentSha256: string;
  updatedAt: string;
}

export interface HybridMemorySearchOptions {
  limit?: number;
  channelId?: string;
  threadId?: string;
  memoryType?: MemoryType;
  includeExpired?: boolean;
  includeSuperseded?: boolean;
  embeddingConfig?: EmbeddingProviderConfig;
  nowMs?: number;
}

/** Infers the canonical memory lifecycle category from explicit input, tags, and content cues. */
export function inferMemoryType(
  content: string,
  tags: readonly string[] = [],
  explicitType?: MemoryType,
): MemoryType {
  if (explicitType) return explicitType;
  const lowerTags = tags.map((t) => t.toLowerCase());
  if (
    lowerTags.includes("user-profile") ||
    lowerTags.includes("user-preference") ||
    lowerTags.includes("profile")
  ) {
    return "user_profile";
  }
  if (
    lowerTags.includes("procedural") ||
    lowerTags.includes("runbook") ||
    lowerTags.includes("workflow") ||
    lowerTags.includes("howto") ||
    lowerTags.includes("how-to")
  ) {
    return "procedural";
  }
  if (
    lowerTags.includes("episodic") ||
    lowerTags.includes("meeting") ||
    lowerTags.includes("session") ||
    lowerTags.includes("event") ||
    lowerTags.includes("incident")
  ) {
    return "episodic";
  }

  const lower = content.toLowerCase();
  if (
    /^(?:user|owner|pengguna)\s+(?:prefers?|likes?|uses?|speaks?|timezone|language|name|nama|suka|lebih suka)/i.test(
      lower,
    )
  ) {
    return "user_profile";
  }
  if (/^(?:how to|step\s*1|procedure|runbook|always\s+run|never\s+run|cara\s+|langkah\s+)/i.test(lower)) {
    return "procedural";
  }
  return "semantic";
}

/** Returns true when a memory has a `validUntil` timestamp strictly in the past. */
export function isMemoryExpired(memory: Pick<MemoryItem, "validUntil">, nowMs = Date.now()): boolean {
  if (!memory.validUntil) return false;
  const parsed = Date.parse(memory.validUntil);
  return Number.isFinite(parsed) && parsed <= nowMs;
}

/** Returns true when a memory is active (neither superseded nor expired). */
export function isMemoryActive(
  memory: Pick<MemoryItem, "validUntil" | "supersededById">,
  nowMs = Date.now(),
): boolean {
  if (memory.supersededById) return false;
  if (isMemoryExpired(memory, nowMs)) return false;
  return true;
}

export interface ExtractedDeclarativeFact {
  subject: string;
  value: string;
  purpose: string | null;
  relation: "attribute" | "tool_usage";
  additive: boolean;
}

const ATTRIBUTE_SEPARATOR_PATTERNS: readonly RegExp[] = [
  /^([a-z0-9\p{L}\s_-]{3,48}?)\s*(?::|=|->|→)\s*(.+)$/iu,
  /^([a-z0-9\p{L}\s_-]{3,48}?)\s+(?:is|are|was|adalah|yaitu)\s+(.+)$/iu,
];

const TOOL_USAGE_PATTERN = /^([a-z0-9\p{L}\s_-]{2,48}?)\s+(?:uses?|pakai|memakai|menggunakan)\s+(.+)$/iu;

const ADDITIVE_MARKER_REGEX =
  /(?:^|\s)(?:juga|also|too|as\s+well|in\s+addition|selain\s+itu|ditambah|plus)(?:$|\s|[.!?,;])/i;

const PURPOSE_CLAUSE_REGEX = /^(.+?)\s+(?:untuk|for|buat)\s+(.+)$/i;

function normalizeFactToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitValueAndPurpose(rawValue: string): { value: string; purpose: string | null } {
  const cleaned = normalizeFactToken(rawValue);
  const purposeMatch = cleaned.match(PURPOSE_CLAUSE_REGEX);
  if (purposeMatch?.[1] && purposeMatch?.[2]) {
    const val = normalizeFactToken(purposeMatch[1]);
    const purpose = normalizeFactToken(purposeMatch[2]);
    if (val.length >= 1 && purpose.length >= 2) {
      return { value: val, purpose };
    }
  }
  return { value: cleaned, purpose: null };
}

/**
 * Extracts a normalized declarative fact (`subject`, `value`, optional `purpose`,
 * `relation`, and `additive` flag) from declarative fact sentences
 * (e.g. `"Default port is 8080"` → `{ subject: "default port", value: "8080", relation: "attribute" }`)
 * to enable high-precision contradiction detection without falsely superseding
 * coexisting multi-tool or distinct-purpose preferences.
 */
export function extractDeclarativeFact(content: string): ExtractedDeclarativeFact | null {
  const firstLine = content.trim().split(/\r?\n/)[0]?.trim() ?? "";
  if (firstLine.length < 6 || firstLine.length > 260) return null;
  const additive = ADDITIVE_MARKER_REGEX.test(firstLine);

  for (const pattern of ATTRIBUTE_SEPARATOR_PATTERNS) {
    const m = firstLine.match(pattern);
    if (!m?.[1] || !m?.[2]) continue;
    const subject = m[1]
      .toLowerCase()
      .replace(/^(?:the|a|an|our|my|the\s+user'?s?)\s+/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const { value, purpose } = splitValueAndPurpose(m[2]);
    if (subject.length >= 3 && value.length >= 1) {
      return { subject, value, purpose, relation: "attribute", additive };
    }
  }

  const toolMatch = firstLine.match(TOOL_USAGE_PATTERN);
  if (toolMatch?.[1] && toolMatch?.[2]) {
    const subject = toolMatch[1]
      .toLowerCase()
      .replace(/^(?:the|a|an|our|my|the\s+user'?s?)\s+/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const { value, purpose } = splitValueAndPurpose(toolMatch[2]);
    if (subject.length >= 2 && value.length >= 1) {
      return { subject, value, purpose, relation: "tool_usage", additive };
    }
  }

  return null;
}

/**
 * Determines whether a newly recorded declarative fact genuinely contradicts an
 * existing active fact (and should supersede it) rather than coexisting alongside it.
 *
 * Rules:
 * - Additive phrasing ("also", "too", "as well", "juga") never auto-supersedes.
 * - Different subjects or identical normalized values never supersede.
 * - Distinct purpose qualifiers (e.g. "for notes" vs "for planning") coexist.
 * - Ambiguous multi-tool usage statements without a matching explicit purpose
 *   (e.g. "User uses GitHub" vs "User uses Notion") coexist instead
 *   of silently overwriting each other.
 */
export function doDeclarativeFactsConflict(
  existingFact: ExtractedDeclarativeFact,
  newFact: ExtractedDeclarativeFact,
): boolean {
  if (newFact.additive) return false;
  if (existingFact.subject !== newFact.subject) return false;
  if (existingFact.value === newFact.value && existingFact.purpose === newFact.purpose) return false;

  // Purpose qualifiers must match exactly; differing purposes or one-sided qualifiers coexist.
  if ((existingFact.purpose ?? null) !== (newFact.purpose ?? null)) {
    return false;
  }

  // Tool-usage statements ("uses", "pakai", "menggunakan") are inherently multi-valued unless
  // both statements target the exact same explicit single purpose (e.g. both "for notes").
  if (existingFact.relation === "tool_usage" || newFact.relation === "tool_usage") {
    if (!existingFact.purpose || !newFact.purpose) {
      return false;
    }
  }

  return existingFact.value !== newFact.value;
}

/**
 * Detects an existing active memory in the same scope that is contradicted/replaced
 * by a newly saved memory (e.g., updated port, model preference, timezone, budget, or host).
 */
export function findSupersededMemoryCandidate(
  newContent: string,
  candidates: readonly MemoryItem[],
  options: {
    scope: string;
    channelId: string | null;
    threadId: string | null;
    nowMs?: number;
  },
): MemoryItem | null {
  const newFact = extractDeclarativeFact(newContent);
  if (!newFact || newFact.additive) return null;

  for (const existing of candidates) {
    if (!isMemoryActive(existing, options.nowMs)) continue;
    if ((existing.scope ?? "private") !== options.scope) continue;
    if ((existing.channelId ?? null) !== options.channelId) continue;
    if ((existing.threadId ?? null) !== options.threadId) continue;

    const oldFact = extractDeclarativeFact(existing.content);
    if (!oldFact) continue;
    if (doDeclarativeFactsConflict(oldFact, newFact)) {
      return existing;
    }
  }
  return null;
}

export interface MemoryEmbeddingUpsertRecord {
  memoryId: string;
  provider: string;
  model: string;
  dimensions: number;
  vector: number[];
  contentSha256: string;
}

export interface HybridMemoryStoreAdapter {
  searchMemoriesFts(
    agentId: string,
    query: string,
    options?: {
      limit?: number;
      channelId?: string;
      threadId?: string;
      memoryType?: MemoryType;
      includeExpired?: boolean;
      includeSuperseded?: boolean;
    },
  ): Array<MemoryItem & { score: number }>;
  listVisibleMemories(
    agentId: string,
    options?: {
      channelId?: string;
      threadId?: string;
      memoryType?: MemoryType;
      includeExpired?: boolean;
      includeSuperseded?: boolean;
    },
  ): MemoryItem[];
  getMemoryEmbeddings(memoryIds: readonly string[]): Map<string, StoredMemoryEmbedding>;
  upsertMemoryEmbedding(record: MemoryEmbeddingUpsertRecord): void;
  upsertMemoryEmbeddingsBatch?(records: readonly MemoryEmbeddingUpsertRecord[]): void;
  withTransaction?<T>(fn: () => T): T;
}

/**
 * Ensures a memory has an up-to-date embedding in SQLite `memory_embeddings`
 * (using remote provider if configured, otherwise zero-latency local semantic vector).
 */
export async function ensureMemoryEmbedding(
  store: Pick<HybridMemoryStoreAdapter, "getMemoryEmbeddings" | "upsertMemoryEmbedding">,
  memory: Pick<MemoryItem, "id" | "content" | "tags">,
  embeddingConfig?: EmbeddingProviderConfig,
): Promise<EmbeddingVectorResult> {
  const compositeText = `${memory.content}${memory.tags.length > 0 ? ` [${memory.tags.join(", ")}]` : ""}`;
  const hash = sha256Text(compositeText);
  const existing = store.getMemoryEmbeddings([memory.id]).get(memory.id);
  const wantRemote =
    embeddingConfig?.preferredProvider !== "local" &&
    Boolean(embeddingConfig?.openaiApiKey || embeddingConfig?.geminiApiKey || embeddingConfig?.ollamaBaseUrl);

  if (existing && existing.contentSha256 === hash) {
    if (!wantRemote || existing.provider !== LOCAL_EMBEDDING_PROVIDER) {
      return {
        provider: existing.provider,
        model: existing.model,
        dimensions: existing.dimensions,
        vector: existing.vector,
      };
    }
  }

  const generated = await generateEmbeddingVector(compositeText, embeddingConfig);
  store.upsertMemoryEmbedding({
    memoryId: memory.id,
    provider: generated.provider,
    model: generated.model,
    dimensions: generated.dimensions,
    vector: generated.vector,
    contentSha256: hash,
  });
  return generated;
}

/**
 * Hybrid Semantic Memory Search combining:
 * 1. SQLite FTS5 BM25 lexical retrieval
 * 2. Cosine Vector similarity over `memory_embeddings` (OpenAI / Gemini / Ollama / local fallback)
 * 3. Reciprocal Rank Fusion (RRF) + lifecycle filtering (active / non-expired / non-superseded)
 */
export async function searchMemoriesHybrid(
  store: HybridMemoryStoreAdapter,
  agentId: string,
  query: string,
  options: HybridMemorySearchOptions = {},
): Promise<MemorySearchHit[]> {
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 20)));
  const rawQuery = query.trim();
  const nowMs = options.nowMs ?? Date.now();

  const visibleMemories = store.listVisibleMemories(agentId, {
    channelId: options.channelId,
    threadId: options.threadId,
    memoryType: options.memoryType,
    includeExpired: options.includeExpired,
    includeSuperseded: options.includeSuperseded,
  });

  if (!rawQuery) {
    return visibleMemories.slice(0, limit).map((m) => ({
      ...m,
      score: Math.round((m.confidence ?? 0.85) * 1000) / 1000,
      searchMode: "bm25",
    }));
  }

  // 1. Lexical BM25 list
  const bm25Hits = store.searchMemoriesFts(agentId, rawQuery, {
    limit: Math.min(80, limit * 3),
    channelId: options.channelId,
    threadId: options.threadId,
    memoryType: options.memoryType,
    includeExpired: options.includeExpired,
    includeSuperseded: options.includeSuperseded,
  });
  const bm25ScoreById = new Map<string, number>();
  const bm25Ranks = bm25Hits.map((hit, idx) => {
    bm25ScoreById.set(hit.id, hit.score);
    return { id: hit.id, rank: idx + 1 };
  });

  // 1b. Optional bilingual local synonym expansion (lower weight than exact lexical BM25)
  const synonymTerms = expandBilingualQueryTerms(rawQuery, 16);
  const synonymRanks: Array<{ id: string; rank: number }> = [];
  if (synonymTerms.length > 0) {
    const synScores: Array<{ id: string; hits: number; updatedAt: string }> = [];
    for (const mem of visibleMemories) {
      const tokens = new Set(
        (`${mem.content} ${mem.tags.join(" ")}`.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter(
          (t) => t.length >= 2,
        ),
      );
      let hits = 0;
      for (const term of synonymTerms) {
        if (tokens.has(term)) hits += 1;
      }
      if (hits > 0) {
        synScores.push({ id: mem.id, hits, updatedAt: mem.updatedAt });
      }
    }
    synScores.sort((a, b) => b.hits - a.hits || b.updatedAt.localeCompare(a.updatedAt));
    for (let i = 0; i < Math.min(synScores.length, limit * 3); i += 1) {
      const entry = synScores[i];
      if (entry) synonymRanks.push({ id: entry.id, rank: i + 1 });
    }
  }

  // 2. Vector Cosine list (avoid paying remote embedding latency unless candidate memories actually have remote vectors)
  const memoryById = new Map<string, MemoryItem>();
  for (const m of visibleMemories) memoryById.set(m.id, m);
  for (const h of bm25Hits) {
    if (!memoryById.has(h.id)) memoryById.set(h.id, h);
  }

  const allCandidateIds = Array.from(memoryById.keys());
  const storedMap = store.getMemoryEmbeddings(allCandidateIds);
  const hasRemoteStored = Array.from(storedMap.values()).some(
    (s) => s.provider !== LOCAL_EMBEDDING_PROVIDER && s.vector.length > 0,
  );
  const queryVecResult =
    hasRemoteStored && options.embeddingConfig?.preferredProvider !== "local"
      ? await generateEmbeddingVector(rawQuery, options.embeddingConfig)
      : {
          provider: LOCAL_EMBEDDING_PROVIDER,
          model: LOCAL_EMBEDDING_MODEL,
          dimensions: LOCAL_EMBEDDING_DIMS,
          vector: computeLocalSemanticVector(rawQuery, LOCAL_EMBEDDING_DIMS),
        };
  const localQueryVec =
    queryVecResult.provider === LOCAL_EMBEDDING_PROVIDER
      ? queryVecResult.vector
      : computeLocalSemanticVector(rawQuery, LOCAL_EMBEDDING_DIMS);

  const vectorScored: Array<{ id: string; sim: number }> = [];
  const pendingBackfills: MemoryEmbeddingUpsertRecord[] = [];
  for (const mem of memoryById.values()) {
    const compositeText = `${mem.content}${mem.tags.length > 0 ? ` [${mem.tags.join(", ")}]` : ""}`;
    const contentHash = sha256Text(compositeText);
    let stored = storedMap.get(mem.id);

    if (!stored || stored.contentSha256 !== contentHash) {
      const localVec = computeLocalSemanticVector(compositeText, LOCAL_EMBEDDING_DIMS);
      pendingBackfills.push({
        memoryId: mem.id,
        provider: LOCAL_EMBEDDING_PROVIDER,
        model: LOCAL_EMBEDDING_MODEL,
        dimensions: localVec.length,
        vector: localVec,
        contentSha256: contentHash,
      });
      stored = {
        memoryId: mem.id,
        provider: LOCAL_EMBEDDING_PROVIDER,
        model: LOCAL_EMBEDDING_MODEL,
        dimensions: localVec.length,
        vector: localVec,
        contentSha256: contentHash,
        updatedAt: new Date(nowMs).toISOString(),
      };
    }

    let sim = 0;
    if (
      stored.provider === queryVecResult.provider &&
      stored.model === queryVecResult.model &&
      stored.vector.length === queryVecResult.vector.length
    ) {
      sim = cosineSimilarity(queryVecResult.vector, stored.vector);
    } else if (
      stored.provider === LOCAL_EMBEDDING_PROVIDER &&
      stored.vector.length === localQueryVec.length
    ) {
      sim = cosineSimilarity(localQueryVec, stored.vector);
    } else {
      const fallbackLocal = computeLocalSemanticVector(compositeText, LOCAL_EMBEDDING_DIMS);
      sim = cosineSimilarity(localQueryVec, fallbackLocal);
    }

    const usingLocalVector =
      stored.provider === LOCAL_EMBEDDING_PROVIDER || queryVecResult.provider === LOCAL_EMBEDDING_PROVIDER;
    const minSim = usingLocalVector ? 0.14 : 0.14;
    if (sim >= minSim && (!usingLocalVector || hasLocalSemanticEvidence(rawQuery, compositeText))) {
      vectorScored.push({ id: mem.id, sim });
    }
  }

  if (pendingBackfills.length > 0) {
    if (store.upsertMemoryEmbeddingsBatch) {
      store.upsertMemoryEmbeddingsBatch(pendingBackfills);
    } else if (store.withTransaction) {
      store.withTransaction(() => {
        for (const record of pendingBackfills) {
          store.upsertMemoryEmbedding(record);
        }
      });
    } else {
      for (const record of pendingBackfills) {
        store.upsertMemoryEmbedding(record);
      }
    }
  }

  vectorScored.sort((a, b) => b.sim - a.sim);
  const vectorScoreById = new Map<string, number>();
  const vectorRanks = vectorScored.slice(0, Math.min(80, limit * 3)).map((entry, idx) => {
    vectorScoreById.set(entry.id, Math.round(entry.sim * 1000) / 1000);
    return { id: entry.id, rank: idx + 1 };
  });

  // 3. Reciprocal Rank Fusion (BM25 + Vector Cosine + auxiliary bilingual synonym matches)
  const rrfScores = reciprocalRankFusion(
    [
      { weight: 1.0, items: bm25Ranks },
      { weight: 1.05, items: vectorRanks },
      ...(synonymRanks.length > 0 ? [{ weight: 0.65, items: synonymRanks }] : []),
    ],
    60,
  );

  const rankedIds = Array.from(rrfScores.entries()).map(([id, baseRrf]) => {
    const mem = memoryById.get(id);
    const confidenceBoost = mem ? 0.85 + (mem.confidence ?? 0.85) * 0.25 : 1;
    const typeBoost = mem?.memoryType === "user_profile" ? 1.08 : mem?.memoryType === "procedural" ? 1.04 : 1;
    return {
      id,
      score: Math.round(baseRrf * confidenceBoost * typeBoost * 10_000) / 10_000,
    };
  });

  rankedIds.sort((a, b) => b.score - a.score);

  const hits: MemorySearchHit[] = [];
  for (const entry of rankedIds) {
    const mem = memoryById.get(entry.id);
    if (!mem) continue;
    const hasBm25 = bm25ScoreById.has(entry.id);
    const hasVec = vectorScoreById.has(entry.id);
    hits.push({
      ...mem,
      score: entry.score,
      searchMode: hasBm25 && hasVec ? "hybrid" : hasVec ? "vector" : "bm25",
      ...(hasBm25 ? { bm25Score: bm25ScoreById.get(entry.id) } : {}),
      ...(hasVec ? { vectorScore: vectorScoreById.get(entry.id) } : {}),
    });
    if (hits.length >= limit) break;
  }

  return hits;
}
