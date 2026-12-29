import { createHash } from "node:crypto";
import { assertSafeProviderEndpointUrl } from "../tools/network-security.js";

export const LOCAL_EMBEDDING_PROVIDER = "local";
export const LOCAL_EMBEDDING_MODEL = "sapbot-hash-semantic-v1";
export const LOCAL_EMBEDDING_DIMS = 192;

export interface EmbeddingVectorResult {
  provider: string;
  model: string;
  dimensions: number;
  vector: number[];
}

export interface EmbeddingProviderConfig {
  openaiApiKey?: string | null;
  openaiBaseUrl?: string | null;
  geminiApiKey?: string | null;
  ollamaBaseUrl?: string | null;
  ollamaModel?: string | null;
  preferredProvider?: "auto" | "openai" | "gemini" | "ollama" | "local";
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Bilingual English + Indonesian concept clusters so offline local vectors capture
 * cross-lingual & synonym semantic overlap even without remote embedding API keys.
 */
const SEMANTIC_CONCEPT_CLUSTERS: ReadonlyArray<readonly string[]> = [
  ["budget", "cost", "price", "spend", "billing", "biaya", "anggaran", "harga", "saldo", "rupiah", "usd"],
  ["server", "vps", "host", "docker", "container", "deploy", "deployment", "peladen", "rilis", "publish"],
  ["error", "bug", "crash", "fail", "failed", "failure", "timeout", "galat", "gagal", "masalah", "macet"],
  ["browser", "playwright", "chromium", "selector", "dom", "webpage", "peramban", "situs", "klik"],
  ["video", "audio", "voice", "image", "render", "ffmpeg", "thumbnail", "klip", "gambar", "suara", "foto"],
  ["schedule", "cron", "routine", "heartbeat", "timer", "alarm", "jadwal", "rutinitas", "berkala"],
  [
    "password",
    "secret",
    "token",
    "key",
    "credential",
    "vault",
    "auth",
    "sandi",
    "kunci",
    "kredensial",
    "login",
  ],
  ["database", "sqlite", "sql", "migration", "table", "query", "schema", "basisdata", "tabel", "migrasi"],
  ["git", "branch", "commit", "merge", "diff", "worktree", "pull", "repo", "cabang", "pr"],
  [
    "memory",
    "remember",
    "preference",
    "profile",
    "fact",
    "knowledge",
    "memori",
    "ingat",
    "preferensi",
    "profil",
    "fakta",
  ],
  ["timezone", "language", "locale", "wib", "wita", "wit", "bahasa", "zona", "waktu"],
  ["model", "provider", "quota", "limit", "fallback", "antigravity", "openai", "claude", "gemini", "kuota"],
  ["channel", "message", "chat", "telegram", "whatsapp", "discord", "slack", "kanal", "pesan", "obrolan"],
  ["task", "issue", "ticket", "kanban", "project", "workflow", "tugas", "tiket", "proyek", "alur"],
  [
    "affiliate",
    "tiktok",
    "product",
    "campaign",
    "script",
    "caption",
    "produk",
    "konten",
    "kampanye",
    "skrip",
  ],
  ["security", "permission", "turbo", "approval", "pin", "sandbox", "keamanan", "izin", "persetujuan"],
  ["meeting", "call", "standup", "minutes", "notes", "agenda", "rapat", "pertemuan", "notulen", "catatan"],
  [
    "invoice",
    "bill",
    "receipt",
    "payment",
    "pay",
    "transfer",
    "faktur",
    "tagihan",
    "kwitansi",
    "pembayaran",
    "bayar",
  ],
  ["client", "customer", "buyer", "account", "partner", "klien", "pelanggan", "pembeli", "mitra"],
  ["deadline", "due", "overdue", "target", "milestone", "tenggat", "batas", "jatuh", "tempo"],
  ["report", "summary", "brief", "digest", "audit", "laporan", "ringkasan", "ikhtisar", "rekap"],
  ["policy", "rule", "guideline", "standard", "sop", "kebijakan", "aturan", "panduan", "prosedur"],
  ["backup", "restore", "snapshot", "archive", "recovery", "cadangan", "pulihkan", "pemulihan", "arsip"],
  ["vendor", "supplier", "provider", "merchant", "pemasok", "penyedia", "rekanan"],
  ["office", "address", "location", "headquarters", "branch", "kantor", "alamat", "lokasi", "cabang"],
  ["email", "mail", "inbox", "newsletter", "surel", "kotak", "surat"],
  ["phone", "mobile", "number", "contact", "call", "telepon", "ponsel", "nomor", "kontak"],
  ["document", "file", "folder", "draft", "contract", "dokumen", "berkas", "draf", "kontrak"],
  ["shipping", "delivery", "courier", "package", "tracking", "pengiriman", "kurir", "paket", "ekspedisi"],
  ["refund", "return", "cancel", "cancellation", "pengembalian", "retur", "batal", "pembatalan"],
  ["team", "member", "manager", "lead", "owner", "tim", "anggota", "manajer", "pemilik"],
  ["port", "endpoint", "url", "domain", "proxy", "gateway", "jaringan", "jalur"],
  ["test", "verify", "check", "benchmark", "eval", "uji", "pengujian", "verifikasi", "periksa"],
  [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
    "senin",
    "selasa",
    "rabu",
    "kamis",
    "jumat",
    "sabtu",
    "minggu",
  ].map((t) => t.toLowerCase()),
];

const TOKEN_TO_CONCEPT_IDS = new Map<string, number[]>();
for (let i = 0; i < SEMANTIC_CONCEPT_CLUSTERS.length; i += 1) {
  const cluster = SEMANTIC_CONCEPT_CLUSTERS[i];
  if (!cluster) continue;
  for (const term of cluster) {
    const existing = TOKEN_TO_CONCEPT_IDS.get(term);
    if (existing) {
      existing.push(i);
    } else {
      TOKEN_TO_CONCEPT_IDS.set(term, [i]);
    }
  }
}

/**
 * Expands query tokens with bilingual EN/ID synonyms from local concept clusters.
 * Returns only newly added synonym terms (never duplicating original query tokens).
 */
export function expandBilingualQueryTerms(query: string, maxTerms = 18): string[] {
  const tokens = (query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];
  const original = new Set(tokens);
  const expanded: string[] = [];
  const seen = new Set<string>(original);

  for (const tok of tokens) {
    const cids = TOKEN_TO_CONCEPT_IDS.get(tok);
    if (!cids) continue;
    for (const cid of cids) {
      const cluster = SEMANTIC_CONCEPT_CLUSTERS[cid];
      if (!cluster) continue;
      for (const term of cluster) {
        if (seen.has(term)) continue;
        seen.add(term);
        expanded.push(term);
        if (expanded.length >= maxTerms) return expanded;
      }
    }
  }
  return expanded;
}

/**
 * Verifies that a local hash-vector match has actual lexical, stem (4-char prefix),
 * or bilingual concept-cluster overlap so random hash collisions do not produce false hits.
 */
export function hasLocalSemanticEvidence(query: string, target: string): boolean {
  const qTokens = (query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((t) => t.length >= 2);
  const tTokens = (target.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((t) => t.length >= 2);
  if (qTokens.length === 0 || tTokens.length === 0) return false;

  const tSet = new Set(tTokens);
  const tConcepts = new Set<number>();
  const tStems = new Set<string>();
  for (const tok of tTokens) {
    if (tok.length >= 4) tStems.add(tok.slice(0, 4));
    const cids = TOKEN_TO_CONCEPT_IDS.get(tok);
    if (cids) {
      for (const cid of cids) tConcepts.add(cid);
    }
  }

  for (const tok of qTokens) {
    if (tSet.has(tok)) return true;
    if (tok.length >= 4 && tStems.has(tok.slice(0, 4))) return true;
    const cids = TOKEN_TO_CONCEPT_IDS.get(tok);
    if (cids) {
      for (const cid of cids) {
        if (tConcepts.has(cid)) return true;
      }
    }
  }
  return false;
}

function fnv1aHash(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function normalizeVector(vec: number[]): number[] {
  let normSq = 0;
  for (const v of vec) normSq += v * v;
  if (normSq <= 1e-12) return vec;
  const inv = 1 / Math.sqrt(normSq);
  return vec.map((v) => Math.round(v * inv * 100_000) / 100_000);
}

/**
 * Deterministic, zero-latency local semantic embedding combining:
 * 1. Exact token hashing (signed feature hashing)
 * 2. Character 3-gram subword hashing (captures Indonesian/English morphological variants & typos)
 * 3. Bilingual concept cluster projections (captures cross-language & synonym matches)
 */
export function computeLocalSemanticVector(text: string, dimensions = LOCAL_EMBEDDING_DIMS): number[] {
  const dims = Math.max(32, Math.min(512, dimensions));
  const vec = new Array<number>(dims).fill(0);
  const clean = text.toLowerCase().trim();
  if (!clean) return vec;

  const tokens = (clean.match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((t) => t.length >= 2);
  if (tokens.length === 0) return vec;

  const addFeature = (key: string, weight: number) => {
    const h = fnv1aHash(key);
    const idx = h % dims;
    const sign = (h & 0x80000000) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * weight;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!tok) continue;

    // 1. Word token feature
    addFeature(`w:${tok}`, 2.2);

    // 2. Bilingual semantic concept cluster projection
    const concepts = TOKEN_TO_CONCEPT_IDS.get(tok);
    if (concepts) {
      for (const cid of concepts) {
        addFeature(`c:${cid}:a`, 3.4);
        addFeature(`c:${cid}:b`, 2.4);
      }
    }

    // 3. Subword character 3-grams for stems/morphological overlap
    if (tok.length >= 4) {
      const padded = `^${tok}$`;
      const maxGrams = Math.min(padded.length - 2, 12);
      for (let g = 0; g < maxGrams; g += 1) {
        addFeature(`g:${padded.slice(g, g + 3)}`, 0.45);
      }
    }

    // 4. Bigram context
    const next = tokens[i + 1];
    if (next) {
      addFeature(`b:${tok}_${next}`, 1.1);
    }
  }

  return normalizeVector(vec);
}

/** Computes cosine similarity between two equal-dimension numeric vectors in [-1, 1]. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-12) return 0;
  return dot / denom;
}

export interface RankedCandidate {
  id: string;
  rank: number; // 1-based rank
}

/**
 * Reciprocal Rank Fusion (Cormack et al., 2009): combines multiple ranked retrieval lists
 * (e.g. SQLite FTS5 BM25 + Vector Cosine similarity) without requiring score calibration.
 */
export function reciprocalRankFusion(
  lists: ReadonlyArray<{ weight: number; items: readonly RankedCandidate[] }>,
  k = 60,
): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of lists) {
    if (list.weight <= 0) continue;
    for (const item of list.items) {
      const prev = scores.get(item.id) ?? 0;
      scores.set(item.id, prev + list.weight / (k + Math.max(1, item.rank)));
    }
  }
  return scores;
}

/**
 * Generates embeddings via configured OpenAI / Gemini / Ollama providers with automatic,
 * non-throwing fallback to SapBot's deterministic local semantic vector when offline or unconfigured.
 */
export async function generateEmbeddingVector(
  text: string,
  config: EmbeddingProviderConfig = {},
): Promise<EmbeddingVectorResult> {
  const trimmed = text.trim();
  const preferred = config.preferredProvider ?? "auto";
  const timeoutMs = Math.max(1000, Math.min(15_000, config.timeoutMs ?? 6000));
  const doFetch = config.fetchImpl ?? fetch;

  const resolveDns = !config.fetchImpl;
  const tryOpenAi = async (): Promise<EmbeddingVectorResult | null> => {
    const apiKey = config.openaiApiKey?.trim();
    if (!apiKey) return null;
    const base = (config.openaiBaseUrl?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
    const safeUrl = await assertSafeProviderEndpointUrl(`${base}/embeddings`, { resolveDns });
    const model = "text-embedding-3-small";
    const res = await doFetch(safeUrl.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, input: trimmed.slice(0, 8000) }),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
    const vector = body.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length === 0) return null;
    return { provider: "openai", model, dimensions: vector.length, vector };
  };

  const tryGemini = async (): Promise<EmbeddingVectorResult | null> => {
    const apiKey = config.geminiApiKey?.trim();
    if (!apiKey) return null;
    const model = "text-embedding-004";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent`;
    const res = await doFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model: `models/${model}`,
        content: { parts: [{ text: trimmed.slice(0, 8000) }] },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { embedding?: { values?: number[] } };
    const vector = body.embedding?.values;
    if (!Array.isArray(vector) || vector.length === 0) return null;
    return { provider: "gemini", model, dimensions: vector.length, vector };
  };

  const tryOllama = async (): Promise<EmbeddingVectorResult | null> => {
    const base = config.ollamaBaseUrl?.trim();
    if (!base) return null;
    const model = config.ollamaModel?.trim() || "nomic-embed-text";
    const cleanBase = base.replace(/\/+$/, "");
    const safeUrl = await assertSafeProviderEndpointUrl(`${cleanBase}/api/embeddings`, { resolveDns });
    const res = await doFetch(safeUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt: trimmed.slice(0, 8000) }),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { embedding?: number[] };
    const vector = body.embedding;
    if (!Array.isArray(vector) || vector.length === 0) return null;
    return { provider: "ollama", model, dimensions: vector.length, vector };
  };

  if (preferred !== "local" && trimmed.length > 0) {
    const order =
      preferred === "openai"
        ? [tryOpenAi]
        : preferred === "gemini"
          ? [tryGemini]
          : preferred === "ollama"
            ? [tryOllama]
            : [tryOpenAi, tryGemini, tryOllama];
    for (const attempt of order) {
      try {
        const result = await attempt();
        if (result) return result;
      } catch {
        // Fall through cleanly to next provider / local vector
      }
    }
  }

  const localVec = computeLocalSemanticVector(trimmed, LOCAL_EMBEDDING_DIMS);
  return {
    provider: LOCAL_EMBEDDING_PROVIDER,
    model: LOCAL_EMBEDDING_MODEL,
    dimensions: localVec.length,
    vector: localVec,
  };
}
