import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_MANIFEST_URL = "";
const MANIFEST_TTL_MS = 60 * 60 * 1000;
const MANIFEST_ON_DEMAND_TTL_MS = 5 * 60 * 1000;
const MANIFEST_RETRY_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4500;
const MODEL_NEW_BADGE_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export type CompatibilityStatus = "supported" | "graceful" | "unsupported" | "broken" | "unknown";

export interface ManifestModelEntry {
  slug: string;
  name: string;
  status: "current" | "legacy";
  releasedAt?: string;
  adapter?: {
    codex?: { minVersion?: string };
    claudeCode?: { minVersion?: string };
  };
}

export interface ManifestCompatibilityPolicy {
  driver: string;
  recommendedRange?: string;
  ranges: Array<{ range: string; status: CompatibilityStatus }>;
}

export interface ModelManifestDocument {
  version: number;
  updatedAt?: string;
  compatibility?: ManifestCompatibilityPolicy[];
  currentModels?: Record<string, string[]>;
  providers?: Record<
    string,
    {
      defaults?: { chat?: string };
      models?: ManifestModelEntry[];
    }
  >;
}

export interface ResolvedProviderManifest {
  currentModels: string[];
  legacyModels: string[];
  labels: Record<string, string>;
  badges: Record<string, "new">;
  defaultModel: string | null;
  compatibilityStatus?: CompatibilityStatus;
  compatibilityNote: string | null;
}

const BUNDLED_MODEL_MANIFEST: ModelManifestDocument = {
  version: 1,
  updatedAt: "2026-11-10T17:25:47Z",
  compatibility: [
    {
      driver: "codex",
      recommendedRange: ">=0.159.0",
      ranges: [
        { range: ">=0.156.0", status: "supported" },
        { range: ">=0.149.0 <0.156.0", status: "unsupported" },
        { range: "<0.149.0", status: "broken" },
      ],
    },
    {
      driver: "claudeAgent",
      recommendedRange: ">=2.1.301",
      ranges: [
        { range: ">=2.1.280", status: "supported" },
        { range: ">=2.1.111 <2.1.280", status: "graceful" },
        { range: "<2.1.111", status: "unsupported" },
      ],
    },
    {
      driver: "grok",
      recommendedRange: ">=1.0.13",
      ranges: [
        { range: ">=1.0.13", status: "supported" },
        { range: "<1.0.13", status: "broken" },
      ],
    },
    {
      driver: "opencode",
      recommendedRange: ">=2.0.18",
      ranges: [
        { range: ">=2.0.18", status: "supported" },
        { range: ">=2.0.0 <2.0.18", status: "unsupported" },
        { range: ">=1.14.19 <2.0.0", status: "graceful" },
        { range: "<1.14.19", status: "broken" },
      ],
    },
    {
      driver: "cursor",
      recommendedRange: ">=2026.05.09",
      ranges: [
        { range: ">=2026.05.09", status: "supported" },
        { range: "<2026.05.09", status: "unknown" },
      ],
    },
    {
      driver: "kiro",
      recommendedRange: ">=2.27.0",
      ranges: [{ range: ">=2.27.0", status: "supported" }],
    },
    {
      driver: "pi",
      recommendedRange: ">=1.0.0",
      ranges: [
        { range: ">=0.80.5", status: "supported" },
        { range: "<0.80.5", status: "unsupported" },
      ],
    },
    {
      driver: "muse",
      recommendedRange: ">=1.4.2",
      ranges: [
        { range: ">=1.4.2", status: "supported" },
        { range: "<1.4.2", status: "unknown" },
      ],
    },
  ],
  currentModels: {
    codex: ["gpt-6-luna", "gpt-6.1-sol", "gpt-6-astra"],
    claudeAgent: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-haiku-5-5"],
    antigravity: [
      "gemini-4-neon-high",
      "gemini-4-hydrogen-high",
      "gemini-4-argon-medium",
      "gemini-3.8-flash-high",
    ],
  },
  providers: {
    codex: {
      defaults: { chat: "gpt-6-luna" },
      models: [
        { slug: "gpt-6-luna", name: "GPT-6 Luna", status: "current" },
        {
          slug: "gpt-6.1-sol",
          name: "GPT-6.1 Sol",
          status: "current",
          adapter: { codex: { minVersion: "0.153.0" } },
        },
        {
          slug: "gpt-6-astra",
          name: "GPT-6 Astra",
          status: "current",
          adapter: { codex: { minVersion: "0.153.0" } },
        },
        { slug: "gpt-5.6-terra", name: "GPT-5.6 Terra", status: "current" },
        { slug: "gpt-5.4", name: "GPT-5.4", status: "legacy" },
      ],
    },
    claudeAgent: {
      defaults: { chat: "claude-sonnet-5-5" },
      models: [
        { slug: "claude-opus-5-5", name: "Claude Opus 5.5", status: "current" },
        { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", status: "current" },
        { slug: "claude-fable-5-2", name: "Claude Fable 5.2", status: "current" },
        { slug: "claude-haiku-5-5", name: "Claude Haiku 5.5", status: "current" },
        { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", status: "legacy" },
        { slug: "claude-opus-4-6", name: "Claude Opus 4.6", status: "legacy" },
        { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5", status: "legacy" },
      ],
    },
  },
};

function getManifestCacheFilePath(): string {
  const customDir = process.env.SAPBOT_DATA_DIR?.trim();
  if (customDir) {
    return path.join(customDir, "model-manifest.json");
  }
  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "SapBot", "model-manifest.json");
  }
  return path.join(home, ".sapbot", "model-manifest.json");
}

function manifestUpdatedAtMs(doc: ModelManifestDocument): number {
  if (!doc.updatedAt) return 0;
  const parsed = Date.parse(doc.updatedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

let cachedManifest: ModelManifestDocument = BUNDLED_MODEL_MANIFEST;
let manifestFetchedAtMs: number | null = null;
let manifestLastAttemptMs: number | null = null;
let diskCacheLoaded = false;
let inFlightManifestFetch: Promise<ModelManifestDocument> | null = null;

export function clearManifestCacheForTest(): void {
  cachedManifest = BUNDLED_MODEL_MANIFEST;
  manifestFetchedAtMs = null;
  manifestLastAttemptMs = null;
  diskCacheLoaded = false;
  inFlightManifestFetch = null;
}

function loadManifestFromDiskOnce(): void {
  if (diskCacheLoaded) return;
  diskCacheLoaded = true;
  if (process.env.NODE_ENV === "test") return;
  try {
    const cachePath = getManifestCacheFilePath();
    if (!existsSync(cachePath)) return;
    const raw = JSON.parse(readFileSync(cachePath, "utf8")) as {
      fetchedAtMs?: number;
      manifest?: ModelManifestDocument;
    };
    if (!raw?.manifest || typeof raw.manifest !== "object") return;
    if (manifestUpdatedAtMs(BUNDLED_MODEL_MANIFEST) > manifestUpdatedAtMs(raw.manifest)) {
      return;
    }
    cachedManifest = raw.manifest;
    manifestFetchedAtMs = typeof raw.fetchedAtMs === "number" ? raw.fetchedAtMs : null;
  } catch {
    // Ignore malformed disk cache
  }
}

export async function getLatestModelManifest(options?: {
  forceRefresh?: boolean;
  allowInTest?: boolean;
  fetchImpl?: typeof fetch;
  manifestUrl?: string;
}): Promise<ModelManifestDocument> {
  loadManifestFromDiskOnce();

  const isTest = process.env.NODE_ENV === "test";
  if (
    (isTest && !options?.allowInTest && !options?.fetchImpl) ||
    process.env.SAPBOT_DISABLE_LIVE_MODEL_SYNC === "1"
  ) {
    return cachedManifest;
  }

  const now = Date.now();
  const ttl = options?.forceRefresh ? MANIFEST_ON_DEMAND_TTL_MS : MANIFEST_TTL_MS;
  if (manifestFetchedAtMs !== null && now >= manifestFetchedAtMs && now - manifestFetchedAtMs < ttl) {
    return cachedManifest;
  }
  if (
    !options?.forceRefresh &&
    manifestLastAttemptMs !== null &&
    now - manifestLastAttemptMs < MANIFEST_RETRY_MS
  ) {
    return cachedManifest;
  }

  if (inFlightManifestFetch) {
    return inFlightManifestFetch;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const targetUrl =
    options?.manifestUrl?.trim() || process.env.SAPBOT_MODEL_MANIFEST_URL?.trim() || DEFAULT_MANIFEST_URL;
  if (!targetUrl) {
    return cachedManifest;
  }

  manifestLastAttemptMs = now;
  inFlightManifestFetch = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetchImpl(targetUrl, {
        method: "GET",
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return cachedManifest;
      }
      const parsed = (await res.json()) as ModelManifestDocument;
      if (!parsed || typeof parsed !== "object" || typeof parsed.version !== "number") {
        return cachedManifest;
      }
      if (manifestUpdatedAtMs(parsed) >= manifestUpdatedAtMs(cachedManifest)) {
        cachedManifest = parsed;
      }
      manifestFetchedAtMs = Date.now();
      if (!isTest && !options?.fetchImpl) {
        try {
          const cachePath = getManifestCacheFilePath();
          mkdirSync(path.dirname(cachePath), { recursive: true });
          writeFileSync(
            cachePath,
            JSON.stringify({ fetchedAtMs: manifestFetchedAtMs, manifest: cachedManifest }),
            "utf8",
          );
        } catch {
          // Non-fatal if cache write fails
        }
      }
      return cachedManifest;
    } catch {
      return cachedManifest;
    } finally {
      clearTimeout(timer);
      inFlightManifestFetch = null;
    }
  })();

  return inFlightManifestFetch;
}

function parseSemverTuple(raw: string): [number, number, number] | null {
  const match = raw.trim().match(/v?(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match?.[1] || !match[2]) return null;
  return [Number.parseInt(match[1], 10), Number.parseInt(match[2], 10), Number.parseInt(match[3] ?? "0", 10)];
}

export function compareSemver(aRaw: string, bRaw: string): number | null {
  const a = parseSemverTuple(aRaw);
  const b = parseSemverTuple(bRaw);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function satisfiesRangeGroup(version: string, group: string): boolean {
  const tokens = group.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  for (const token of tokens) {
    const m = token.match(/^(>=|<=|>|<|=)?v?(\d+\.\d+(?:\.\d+)?)$/);
    if (!m?.[2]) return false;
    const op = m[1] || "=";
    const cmp = compareSemver(version, m[2]);
    if (cmp === null) return false;
    if (op === ">=" && cmp < 0) return false;
    if (op === ">" && cmp <= 0) return false;
    if (op === "<=" && cmp > 0) return false;
    if (op === "<" && cmp >= 0) return false;
    if (op === "=" && cmp !== 0) return false;
  }
  return true;
}

export function satisfiesSemverRange(version: string, range: string): boolean {
  return range.split("||").some((group) => satisfiesRangeGroup(version, group));
}

function mapSapBotProviderToManifestDriver(providerId: string): string {
  if (providerId === "claude") return "claudeAgent";
  return providerId;
}

export function resolveProviderFromManifest(
  manifest: ModelManifestDocument,
  providerId: string,
  installedVersion?: string | null,
  nowMs = Date.now(),
): ResolvedProviderManifest {
  const driverKey = mapSapBotProviderToManifestDriver(providerId);
  const catalog = manifest.providers?.[driverKey];
  const currentListFromTop = manifest.currentModels?.[driverKey] ?? [];

  const currentModels: string[] = [];
  const legacyModels: string[] = [];
  const labels: Record<string, string> = {};
  const badges: Record<string, "new"> = {};
  const seen = new Set<string>();

  for (const slug of currentListFromTop) {
    const clean = slug.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      currentModels.push(clean);
    }
  }

  for (const entry of catalog?.models ?? []) {
    const slug = entry.slug?.trim();
    if (!slug) continue;
    if (entry.name?.trim()) {
      labels[slug] = entry.name.trim();
    }
    const releasedAtMs = entry.releasedAt ? Date.parse(entry.releasedAt) : Number.NaN;
    if (
      entry.status === "current" &&
      !Number.isNaN(releasedAtMs) &&
      nowMs >= releasedAtMs &&
      nowMs - releasedAtMs < MODEL_NEW_BADGE_DURATION_MS
    ) {
      badges[slug] = "new";
    }
    if (!seen.has(slug)) {
      seen.add(slug);
      if (entry.status === "legacy") {
        legacyModels.push(slug);
      } else {
        currentModels.push(slug);
      }
    }
  }

  let compatibilityStatus: CompatibilityStatus | undefined;
  let compatibilityNote: string | null = null;
  if (installedVersion) {
    const policy = manifest.compatibility?.find((item) => item.driver === driverKey);
    if (policy) {
      const matched = policy.ranges.find((r) => satisfiesSemverRange(installedVersion, r.range));
      compatibilityStatus = matched?.status ?? "unknown";
      if (compatibilityStatus === "broken" || compatibilityStatus === "unsupported") {
        compatibilityNote = policy.recommendedRange
          ? `CLI version (${installedVersion}) is ${compatibilityStatus}; recommended ${policy.recommendedRange}`
          : `CLI version (${installedVersion}) is ${compatibilityStatus}`;
      }
    }
  }

  return {
    currentModels,
    legacyModels,
    labels,
    badges,
    defaultModel: catalog?.defaults?.chat?.trim() || currentModels[0] || null,
    compatibilityStatus,
    compatibilityNote,
  };
}
