import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ProviderDescriptor } from "@sapbot/contracts";
import { pruneBoundedMap, terminateChildProcess } from "../runtime/resource-guards.js";
import { assertSafeProviderEndpointUrlSync } from "../tools/network-security.js";
import { buildProviderRuntimeConfig } from "./account-discovery.js";
import {
  buildAugmentedEnv,
  detectProviderSubscriptionStatus,
  probeOllamaEndpoint,
  probeOpenAiModelsEndpoint,
} from "./cli-discovery.js";
import type { StoredProviderCredential } from "./driver.js";
import {
  type CompatibilityStatus,
  getLatestModelManifest,
  resolveProviderFromManifest,
} from "./model-manifest.js";
import { fetchProviderEndpoint } from "./provider-http.js";

const execFileAsync = promisify(execFile);

const REMOTE_SYNC_TTL_MS = 5 * 60 * 1000;
const LOCAL_SERVER_TTL_MS = 15 * 1000;
const CLI_PROBE_TIMEOUT_MS = 6500;
const RPC_PROBE_TIMEOUT_MS = 4500;
const HTTP_PROBE_TIMEOUT_MS = 3500;

export type ModelSyncSource = "live" | "cache" | "catalog";

export interface SyncedProviderModelsResult {
  models: string[];
  labels: Record<string, string>;
  badges: Record<string, "new">;
  source: ModelSyncSource;
  updatedAt: string | null;
  compatibilityStatus?: CompatibilityStatus;
  compatibilityNote?: string | null;
  /** Populated for local runtimes (ollama / lmstudio) routed through syncProviderModels */
  reachable?: boolean;
  detectedModels?: string[];
  detail?: string;
}

export interface SyncProviderModelsOptions {
  credential?: StoredProviderCredential | null;
  binaryPath?: string | null;
  installedVersion?: string | null;
  accountProfileDir?: string | null;
  forceRefresh?: boolean;
  /** Internal testing hooks */
  allowInTest?: boolean;
  fetchImpl?: typeof fetch;
  execCliModels?: (
    providerId: string,
    binaryPath: string,
    extraEnv: Record<string, string | undefined>,
  ) => Promise<string>;
  execCodexAppServerModels?: (
    binaryPath: string,
    extraEnv: Record<string, string | undefined>,
  ) => Promise<{ models: string[]; labels: Record<string, string> }>;
  execAcpProbe?: (
    providerId: string,
    binaryPath: string,
    acpArgs: string[],
    extraEnv: Record<string, string | undefined>,
  ) => Promise<{ models: string[]; labels: Record<string, string> }>;
}

interface CacheEntry {
  refreshedAt: number;
  expiresAt: number;
  result: SyncedProviderModelsResult;
}

const syncCache = new Map<string, CacheEntry>();
const inFlightSyncs = new Map<string, Promise<SyncedProviderModelsResult>>();

export function getCachedSyncedDefaultModel(providerId: string): string | null {
  const prefix = `${providerId}::`;
  for (const [key, entry] of syncCache.entries()) {
    if (key.startsWith(prefix) && entry.result.models.length > 0) {
      return entry.result.models[0] ?? null;
    }
  }
  return null;
}

export function clearModelSyncCache(providerId?: string): void {
  if (!providerId) {
    syncCache.clear();
    return;
  }
  const prefix = `${providerId}::`;
  for (const key of syncCache.keys()) {
    if (key.startsWith(prefix)) {
      syncCache.delete(key);
    }
  }
}

function stripAnsiAndSpinners(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip terminal CSI/OSC control sequences from CLI output
  const withoutAnsi = raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
  return withoutAnsi
    .split("\n")
    .map((line) => {
      const trimmedCR = line.replace(/\r+$/, "");
      const lastCR = trimmedCR.lastIndexOf("\r");
      return lastCR >= 0 ? trimmedCR.slice(lastCR + 1) : trimmedCR;
    })
    .join("\n");
}

export function parseAgyModelsOutput(raw: string): {
  models: string[];
  labels: Record<string, string>;
} {
  const cleaned = stripAnsiAndSpinners(raw);
  const models: string[] = [];
  const labels: Record<string, string> = {};
  const seen = new Set<string>();

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^fetching\b/i.test(line) || /^available\s+models/i.test(line)) {
      continue;
    }
    const twoCol = line.match(/^([a-zA-Z0-9][a-zA-Z0-9._:/-]{1,120})(?:\t+|\s{2,})(.+)$/);
    if (twoCol) {
      const id = twoCol[1]?.trim() ?? "";
      const label = twoCol[2]?.trim() ?? "";
      if (id && !seen.has(id)) {
        seen.add(id);
        models.push(id);
        if (label) labels[id] = label;
      }
      continue;
    }
    if (/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{2,120}$/.test(line) && !seen.has(line)) {
      seen.add(line);
      models.push(line);
    }
  }

  return { models, labels };
}

export function parseOpenCodeModelsOutput(raw: string): string[] {
  const cleaned = stripAnsiAndSpinners(raw);
  const models: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:/-]+$/.test(line) && !seen.has(line)) {
      seen.add(line);
      models.push(line);
    }
  }
  return models;
}

export function parseGrokModelsOutput(raw: string): string[] {
  const cleaned = stripAnsiAndSpinners(raw);
  const models: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const defaultMatch = line.match(/^Default model:\s*([a-zA-Z0-9._:/-]+)$/i);
    if (defaultMatch?.[1]) {
      const id = defaultMatch[1].trim();
      if (!seen.has(id)) {
        seen.add(id);
        models.push(id);
      }
      continue;
    }
    const bulletMatch = line.match(/^[*•-]\s+([a-zA-Z0-9._:/-]+)(?:\s+\(.*\))?$/);
    if (bulletMatch?.[1]) {
      const id = bulletMatch[1].trim();
      if (!seen.has(id)) {
        seen.add(id);
        models.push(id);
      }
    }
  }
  return models;
}

export function filterOpenAiChatModels(ids: string[]): string[] {
  const filtered = ids.filter((id) => {
    const lower = id.toLowerCase();
    if (
      /embedding|tts-|whisper|dall-e|moderation|image|audio|realtime|transcribe|search-api|babbage|davinci/.test(
        lower,
      )
    ) {
      return false;
    }
    return /^(gpt-|o[1-9]($|-)|chatgpt-|codex-)/i.test(lower);
  });
  return filtered.length > 0 ? filtered : ids;
}

export function readCachedCliModels(
  providerId: string,
  accountProfileDir?: string | null,
): { models: string[]; labels: Record<string, string>; hitCache: boolean } {
  const home = os.homedir();
  const candidates: string[] = [];
  if (providerId === "codex") {
    if (accountProfileDir?.trim()) {
      candidates.push(path.join(accountProfileDir.trim(), "models_cache.json"));
    }
    candidates.push(path.join(home, ".codex", "models_cache.json"));
  } else if (providerId === "grok") {
    if (accountProfileDir?.trim()) {
      candidates.push(path.join(accountProfileDir.trim(), "models_cache.json"));
    }
    candidates.push(path.join(home, ".grok", "models_cache.json"));
  }

  const models: string[] = [];
  const labels: Record<string, string> = {};
  const seen = new Set<string>();
  let hitCache = false;

  for (const cacheFile of candidates) {
    if (!existsSync(cacheFile)) continue;
    try {
      const raw = JSON.parse(readFileSync(cacheFile, "utf8")) as Record<string, unknown>;
      const modelsField = raw.models;
      if (Array.isArray(modelsField) && providerId === "codex") {
        hitCache = true;
        const visibleEntries = modelsField
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
          .filter((obj) => obj.visibility !== "hide")
          .map((obj, idx) => ({
            obj,
            idx,
            pri: typeof obj.priority === "number" ? obj.priority : Number.MAX_SAFE_INTEGER,
          }))
          .sort((a, b) => (a.pri !== b.pri ? a.pri - b.pri : a.idx - b.idx));
        for (const { obj } of visibleEntries) {
          const slug = typeof obj.slug === "string" ? obj.slug.trim() : "";
          if (!slug || seen.has(slug)) continue;
          seen.add(slug);
          models.push(slug);
          if (typeof obj.display_name === "string" && obj.display_name.trim()) {
            labels[slug] = obj.display_name.trim();
          }
        }
      } else if (
        modelsField &&
        typeof modelsField === "object" &&
        !Array.isArray(modelsField) &&
        providerId === "grok"
      ) {
        hitCache = true;
        for (const [key, val] of Object.entries(modelsField as Record<string, unknown>)) {
          const id = key.trim();
          if (!id || seen.has(id)) continue;
          const info =
            val && typeof val === "object"
              ? ((val as Record<string, unknown>).info as Record<string, unknown> | undefined)
              : undefined;
          if (info?.hidden === true) continue;
          seen.add(id);
          models.push(id);
          if (typeof info?.name === "string" && info.name.trim()) {
            labels[id] = info.name.trim();
          }
        }
      }
    } catch {
      // Ignore malformed cache file
    }
  }

  return { models, labels, hitCache };
}

function validateHttpUrl(rawUrl: string): URL | null {
  try {
    return assertSafeProviderEndpointUrlSync(rawUrl);
  } catch {
    return null;
  }
}

export async function fetchOpenAiCompatibleModels(
  baseUrl: string,
  apiKey: string | null | undefined,
  providerId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ models: string[]; labels: Record<string, string> } | null> {
  const normalized = baseUrl.trim().replace(/\/+$/, "");
  if (!validateHttpUrl(normalized)) return null;
  const modelsUrl = normalized.endsWith("/v1") ? `${normalized}/models` : `${normalized}/v1/models`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_PROBE_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {};
    if (apiKey?.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    const response = await fetchProviderEndpoint(
      modelsUrl,
      {
        method: "GET",
        headers,
        signal: controller.signal,
      },
      fetchImpl,
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const payload = (await response.json()) as {
      data?: Array<{ id?: string; name?: string }>;
      models?: Array<{ id?: string; name?: string } | string>;
    };

    const labels: Record<string, string> = {};
    let ids: string[] = [];
    if (Array.isArray(payload.data)) {
      for (const entry of payload.data) {
        const id = typeof entry?.id === "string" ? entry.id.trim() : "";
        if (!id) continue;
        ids.push(id);
        if (typeof entry.name === "string" && entry.name.trim() && entry.name.trim() !== id) {
          labels[id] = entry.name.trim();
        }
      }
    } else if (Array.isArray(payload.models)) {
      for (const entry of payload.models) {
        if (typeof entry === "string" && entry.trim()) {
          ids.push(entry.trim());
        } else if (entry && typeof entry === "object") {
          const id = typeof entry.id === "string" ? entry.id.trim() : "";
          if (!id) continue;
          ids.push(id);
          if (typeof entry.name === "string" && entry.name.trim() && entry.name.trim() !== id) {
            labels[id] = entry.name.trim();
          }
        }
      }
    }

    if (ids.length === 0) return null;
    ids = Array.from(new Set(ids));
    if (providerId === "openai") {
      ids = filterOpenAiChatModels(ids);
    } else if (providerId === "openrouter" && ids.length > 300) {
      ids = ids.slice(0, 300);
    }
    return { models: ids, labels };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAnthropicModels(
  baseUrl: string | null | undefined,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ models: string[]; labels: Record<string, string> } | null> {
  const cleaned = (baseUrl?.trim() || "https://api.anthropic.com/v1").replace(/\/+$/, "");
  const root = cleaned.endsWith("/messages") ? cleaned.slice(0, -"/messages".length) : cleaned;
  const modelsUrl = root.endsWith("/v1") ? `${root}/models` : `${root}/v1/models`;
  if (!validateHttpUrl(modelsUrl)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_PROBE_TIMEOUT_MS);
  try {
    const response = await fetchProviderEndpoint(
      modelsUrl,
      {
        method: "GET",
        headers: {
          "x-api-key": apiKey.trim(),
          "anthropic-version": "2023-06-01",
        },
        signal: controller.signal,
      },
      fetchImpl,
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const payload = (await response.json()) as {
      data?: Array<{ id?: string; display_name?: string }>;
    };
    const models: string[] = [];
    const labels: Record<string, string> = {};
    for (const entry of payload.data ?? []) {
      const id = typeof entry?.id === "string" ? entry.id.trim() : "";
      if (!id) continue;
      models.push(id);
      if (typeof entry.display_name === "string" && entry.display_name.trim()) {
        labels[id] = entry.display_name.trim();
      }
    }
    return models.length > 0 ? { models: Array.from(new Set(models)), labels } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchGeminiApiModels(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ models: string[]; labels: Record<string, string> } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_PROBE_TIMEOUT_MS);
  try {
    const response = await fetchProviderEndpoint(
      "https://generativelanguage.googleapis.com/v1beta/models",
      {
        method: "GET",
        headers: {
          "x-goog-api-key": apiKey.trim(),
        },
        signal: controller.signal,
      },
      fetchImpl,
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const payload = (await response.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const models: string[] = [];
    const labels: Record<string, string> = {};
    for (const entry of payload.models ?? []) {
      if (
        Array.isArray(entry.supportedGenerationMethods) &&
        !entry.supportedGenerationMethods.includes("generateContent")
      ) {
        continue;
      }
      const rawName = typeof entry?.name === "string" ? entry.name.trim() : "";
      const id = rawName.replace(/^models\//, "");
      if (!id || /embedding|aqa|imagen|veo/i.test(id)) continue;
      models.push(id);
      if (typeof entry.displayName === "string" && entry.displayName.trim()) {
        labels[id] = entry.displayName.trim();
      }
    }
    return models.length > 0 ? { models: Array.from(new Set(models)), labels } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function defaultExecCliModels(
  providerId: string,
  binaryPath: string,
  extraEnv: Record<string, string | undefined>,
): Promise<string> {
  const args =
    providerId === "antigravity" || providerId === "opencode" || providerId === "grok" ? ["models"] : [];
  if (args.length === 0) return "";
  const { stdout, stderr } = await execFileAsync(binaryPath, args, {
    killSignal: "SIGKILL",
    timeout: CLI_PROBE_TIMEOUT_MS,
    env: buildAugmentedEnv(extraEnv),
    maxBuffer: 512 * 1024,
  });
  return `${stdout}\n${stderr}`;
}

export async function probeCodexAppServerModels(
  binaryPath: string,
  extraEnv: Record<string, string | undefined> = {},
): Promise<{ models: string[]; labels: Record<string, string> }> {
  return new Promise((resolve) => {
    const child = spawn(binaryPath, ["app-server"], {
      env: buildAugmentedEnv(extraEnv),
      stdio: ["pipe", "pipe", "ignore"],
    });
    let stdoutBuffer = "";
    let settled = false;
    const finish = (result: { models: string[]; labels: Record<string, string> }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      terminateChildProcess(child);
      resolve(result);
    };

    const timer = setTimeout(() => finish({ models: [], labels: {} }), RPC_PROBE_TIMEOUT_MS);

    const sendRpc = (id: number, method: string, params: Record<string, unknown>) => {
      try {
        child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      } catch {
        finish({ models: [], labels: {} });
      }
    };

    child.on("error", () => finish({ models: [], labels: {} }));
    child.on("close", () => finish({ models: [], labels: {} }));
    child.stdin?.on("error", () => {});

    let requestedList = false;
    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line) as {
            id?: number;
            result?: {
              data?: Array<{
                id?: string;
                model?: string;
                displayName?: string;
                hidden?: boolean;
                isDefault?: boolean;
              }>;
            };
            error?: unknown;
          };
          if (msg.id === 1 && !requestedList) {
            requestedList = true;
            sendRpc(2, "model/list", { includeHidden: false });
          } else if (msg.id === 2) {
            const entries = Array.isArray(msg.result?.data) ? msg.result.data : [];
            const visible = entries
              .filter((e) => e && !e.hidden)
              .sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0));
            const models: string[] = [];
            const labels: Record<string, string> = {};
            const seen = new Set<string>();
            for (const entry of visible) {
              const id = (entry.model || entry.id || "").trim();
              if (!id || seen.has(id)) continue;
              seen.add(id);
              models.push(id);
              if (typeof entry.displayName === "string" && entry.displayName.trim()) {
                labels[id] = entry.displayName.trim();
              }
            }
            finish({ models, labels });
          }
        } catch {
          // Ignore non-JSON lines
        }
      }
    });

    sendRpc(1, "initialize", {
      clientInfo: { name: "sapbot-model-sync", version: "0.2.0" },
      capabilities: { experimentalApi: true },
    });
  });
}

export function extractAcpSessionModels(sessionResult: unknown): {
  models: string[];
  labels: Record<string, string>;
} {
  const models: string[] = [];
  const labels: Record<string, string> = {};
  const seen = new Set<string>();
  if (!sessionResult || typeof sessionResult !== "object") {
    return { models, labels };
  }
  const obj = sessionResult as Record<string, unknown>;
  const modelsBlock =
    obj.models && typeof obj.models === "object" ? (obj.models as Record<string, unknown>) : null;
  if (modelsBlock && Array.isArray(modelsBlock.availableModels)) {
    for (const item of modelsBlock.availableModels) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      const id = typeof entry.modelId === "string" ? entry.modelId.trim() : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      models.push(id);
      if (typeof entry.name === "string" && entry.name.trim()) {
        labels[id] = entry.name.trim();
      }
    }
  }
  if (models.length === 0 && Array.isArray(obj.configOptions)) {
    const modelConfig = obj.configOptions.find(
      (opt) =>
        opt &&
        typeof opt === "object" &&
        ((opt as Record<string, unknown>).category === "model" ||
          (opt as Record<string, unknown>).id === "model"),
    ) as Record<string, unknown> | undefined;
    if (modelConfig && Array.isArray(modelConfig.options)) {
      for (const opt of modelConfig.options) {
        if (!opt || typeof opt !== "object") continue;
        const entry = opt as Record<string, unknown>;
        const id =
          typeof entry.value === "string"
            ? entry.value.trim()
            : typeof entry.id === "string"
              ? entry.id.trim()
              : "";
        if (!id || seen.has(id)) continue;
        seen.add(id);
        models.push(id);
        if (typeof entry.name === "string" && entry.name.trim()) {
          labels[id] = entry.name.trim();
        }
      }
    }
  }
  return { models, labels };
}

export async function probeAcpSessionModels(
  _providerId: string,
  binaryPath: string,
  acpArgs: string[],
  extraEnv: Record<string, string | undefined> = {},
): Promise<{ models: string[]; labels: Record<string, string> }> {
  return new Promise((resolve) => {
    const child = spawn(binaryPath, acpArgs, {
      cwd: os.tmpdir(),
      env: buildAugmentedEnv(extraEnv),
      stdio: ["pipe", "pipe", "ignore"],
    });
    let stdoutBuffer = "";
    let settled = false;
    const finish = (result: { models: string[]; labels: Record<string, string> }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      terminateChildProcess(child);
      resolve(result);
    };

    const timer = setTimeout(() => finish({ models: [], labels: {} }), RPC_PROBE_TIMEOUT_MS);

    const sendRpc = (id: number, method: string, params: Record<string, unknown>) => {
      try {
        child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      } catch {
        finish({ models: [], labels: {} });
      }
    };

    child.on("error", () => finish({ models: [], labels: {} }));
    child.on("close", () => finish({ models: [], labels: {} }));
    child.stdin?.on("error", () => {});

    let sentSessionNew = false;
    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: unknown };
          if (msg.id === 1 && !sentSessionNew) {
            sentSessionNew = true;
            sendRpc(2, "session/new", { cwd: os.tmpdir(), mcpServers: [] });
          } else if (msg.id === 2) {
            finish(msg.error ? { models: [], labels: {} } : extractAcpSessionModels(msg.result));
          }
        } catch {
          // Ignore non-JSON lines
        }
      }
    });

    sendRpc(1, "initialize", {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: "SapBot-Sync", version: "0.2.0" },
    });
  });
}

function shouldRunLiveSync(options?: SyncProviderModelsOptions): boolean {
  if (process.env.SAPBOT_DISABLE_LIVE_MODEL_SYNC === "1") {
    return false;
  }
  if (process.env.NODE_ENV === "test" && !options?.allowInTest) {
    return false;
  }
  return true;
}

function buildCacheKey(descriptor: ProviderDescriptor, options?: SyncProviderModelsOptions): string {
  const baseUrl = options?.credential?.baseUrl?.trim() || descriptor.defaultBaseUrl || "default";
  const envKey = descriptor.envKeyName ? process.env[descriptor.envKeyName] : undefined;
  const effectiveKey = options?.credential?.apiKey?.trim() || envKey?.trim() || "";
  const keyHash = effectiveKey
    ? createHash("sha256").update(effectiveKey).digest("hex").slice(0, 12)
    : "noauth";
  const profileKey = options?.accountProfileDir?.trim() || "default";
  const binKey = options?.binaryPath?.trim() || "nobin";
  return `${descriptor.id}::${profileKey}::${baseUrl}::${binKey}::${keyHash}`;
}

function mergeOrderedUnique(...lists: string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list) {
      const id = raw.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

async function executeSyncProviderModels(
  descriptor: ProviderDescriptor,
  options?: SyncProviderModelsOptions,
): Promise<SyncedProviderModelsResult> {
  const baseIds = descriptor.models.map((m) => m.id);
  const diskCache = readCachedCliModels(descriptor.id, options?.accountProfileDir);
  const manifestDoc = await getLatestModelManifest({
    forceRefresh: options?.forceRefresh,
    allowInTest: options?.allowInTest,
    fetchImpl: options?.fetchImpl,
  });
  const manifestResolved = resolveProviderFromManifest(manifestDoc, descriptor.id, options?.installedVersion);

  // Local runtimes (`ollama`, `lmstudio`) routed consistently through syncProviderModels (15s TTL)
  if (descriptor.id === "ollama") {
    const rawBase = options?.credential?.baseUrl ?? descriptor.defaultBaseUrl ?? null;
    const rootUrl = rawBase ? rawBase.replace(/\/v1\/?$/, "") : null;
    const probe = await probeOllamaEndpoint(rootUrl);
    const models = mergeOrderedUnique(probe.models, baseIds);
    return {
      models: models.length > 0 ? models : [descriptor.defaultModel],
      labels: {},
      badges: {},
      source: probe.reachable && probe.models.length > 0 ? "live" : "catalog",
      updatedAt: probe.reachable ? new Date().toISOString() : null,
      reachable: probe.reachable,
      detectedModels: probe.models,
      detail: probe.detail,
    };
  }

  if (descriptor.id === "lmstudio") {
    const target =
      options?.credential?.baseUrl?.trim() || descriptor.defaultBaseUrl || "http://127.0.0.1:1234/v1";
    const probe = await probeOpenAiModelsEndpoint(target);
    const models = mergeOrderedUnique(probe.models, baseIds);
    return {
      models: models.length > 0 ? models : [descriptor.defaultModel],
      labels: {},
      badges: {},
      source: probe.reachable && probe.models.length > 0 ? "live" : "catalog",
      updatedAt: probe.reachable ? new Date().toISOString() : null,
      reachable: probe.reachable,
      detectedModels: probe.models,
      detail: probe.detail,
    };
  }

  if (!shouldRunLiveSync(options)) {
    const models = mergeOrderedUnique(
      diskCache.models,
      manifestResolved.currentModels,
      baseIds,
      manifestResolved.legacyModels,
    );
    return {
      models,
      labels: { ...manifestResolved.labels, ...diskCache.labels },
      badges: manifestResolved.badges,
      source: diskCache.hitCache && diskCache.models.length > 0 ? "cache" : "catalog",
      updatedAt: diskCache.hitCache ? new Date().toISOString() : null,
      compatibilityStatus: manifestResolved.compatibilityStatus,
      compatibilityNote: manifestResolved.compatibilityNote,
    };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const execCli = options?.execCliModels ?? defaultExecCliModels;
  const execCodexAppServer = options?.execCodexAppServerModels ?? probeCodexAppServerModels;
  const execAcp = options?.execAcpProbe ?? probeAcpSessionModels;
  const envKey = descriptor.envKeyName ? process.env[descriptor.envKeyName] : undefined;
  const effectiveApiKey = options?.credential?.apiKey?.trim() || envKey?.trim() || "";
  const effectiveBaseUrl = options?.credential?.baseUrl?.trim() || descriptor.defaultBaseUrl || "";

  let liveModels: string[] = [];
  let liveLabels: Record<string, string> = {};
  let source: ModelSyncSource = diskCache.hitCache && diskCache.models.length > 0 ? "cache" : "catalog";
  const procCfg = buildProviderRuntimeConfig(descriptor.id, options?.accountProfileDir);

  // 1a. Antigravity isolated account: `agy acp` accepts `--gemini-dir`, whereas `agy models` does not
  if (descriptor.id === "antigravity" && options?.binaryPath && procCfg.extraAcpArgs.length > 0) {
    try {
      const acpRes = await execAcp(
        descriptor.id,
        options.binaryPath,
        [...descriptor.acpArgs, ...procCfg.extraAcpArgs],
        procCfg.extraEnv,
      );
      if (acpRes.models.length > 0) {
        liveModels = acpRes.models;
        liveLabels = acpRes.labels;
        source = "live";
      }
    } catch {
      // Fall back to `agy models` below
    }
  }

  // 1b. CLI-native live `models` discovery (`agy models`, `opencode models`, `grok models`)
  if (
    liveModels.length === 0 &&
    options?.binaryPath &&
    (descriptor.id === "antigravity" || descriptor.id === "opencode" || descriptor.id === "grok")
  ) {
    try {
      const output = await execCli(descriptor.id, options.binaryPath, procCfg.extraEnv);
      if (descriptor.id === "antigravity") {
        const parsed = parseAgyModelsOutput(output);
        if (parsed.models.length > 0) {
          liveModels = parsed.models;
          liveLabels = parsed.labels;
          source = "live";
        }
      } else if (descriptor.id === "opencode") {
        const parsed = parseOpenCodeModelsOutput(output);
        if (parsed.length > 0) {
          liveModels = parsed;
          source = "live";
        }
      } else if (descriptor.id === "grok") {
        const parsed = parseGrokModelsOutput(output);
        if (parsed.length > 0) {
          liveModels = parsed;
          source = "live";
        }
      }
    } catch {
      // Fall back cleanly to ACP probe / disk cache / catalog
    }
  }

  // 1c. Codex CLI live `codex app-server` `model/list` (works with ChatGPT OAuth without API key)
  if (liveModels.length === 0 && descriptor.id === "codex" && options?.binaryPath) {
    try {
      const appRes = await execCodexAppServer(options.binaryPath, procCfg.extraEnv);
      if (appRes.models.length > 0) {
        liveModels = appRes.models;
        liveLabels = appRes.labels;
        source = "live";
      }
    } catch {
      // Fall back cleanly to ~/.codex/models_cache.json or API key
    }
  }

  // 2. Cloud API live model discovery (`/v1/models` & Gemini `v1beta/models`)
  if (liveModels.length === 0) {
    if ((descriptor.id === "anthropic" || descriptor.id === "claude") && effectiveApiKey) {
      const res = await fetchAnthropicModels(effectiveBaseUrl || null, effectiveApiKey, fetchImpl);
      if (res && res.models.length > 0) {
        liveModels = res.models;
        liveLabels = res.labels;
        source = "live";
      }
    } else if (descriptor.id === "gemini" && effectiveApiKey) {
      const res = await fetchGeminiApiModels(effectiveApiKey, fetchImpl);
      if (res && res.models.length > 0) {
        liveModels = res.models;
        liveLabels = res.labels;
        source = "live";
      }
    } else if (
      descriptor.transport === "openai-api" &&
      effectiveBaseUrl &&
      (effectiveApiKey || !descriptor.requiresApiKey)
    ) {
      const res = await fetchOpenAiCompatibleModels(
        effectiveBaseUrl,
        effectiveApiKey || null,
        descriptor.id,
        fetchImpl,
      );
      if (res && res.models.length > 0) {
        liveModels = res.models;
        liveLabels = res.labels;
        source = "live";
      }
    } else if (descriptor.id === "codex" && effectiveApiKey) {
      const res = await fetchOpenAiCompatibleModels(
        "https://api.openai.com/v1",
        effectiveApiKey,
        "openai",
        fetchImpl,
      );
      if (res && res.models.length > 0) {
        liveModels = res.models;
        liveLabels = res.labels;
        source = "live";
      }
    }
  }

  // 3. ACP `session/new` live discovery for ACP providers (and Antigravity fallback)
  if (liveModels.length === 0 && descriptor.transport === "acp" && options?.binaryPath) {
    const shouldProbeAcp =
      Boolean(options.execAcpProbe) ||
      Boolean(options.forceRefresh) ||
      descriptor.id.startsWith("custom-acp") ||
      Boolean(effectiveApiKey) ||
      detectProviderSubscriptionStatus(descriptor.id).signedIn;
    if (shouldProbeAcp) {
      try {
        const acpRes = await execAcp(
          descriptor.id,
          options.binaryPath,
          [...descriptor.acpArgs, ...procCfg.extraAcpArgs],
          procCfg.extraEnv,
        );
        if (acpRes.models.length > 0) {
          liveModels = acpRes.models;
          liveLabels = acpRes.labels;
          source = "live";
        }
      } catch {
        // Fall back to manifest / catalog
      }
    }
  }

  // A live label applies only to models actually returned by the provider.
  const mergedModels =
    liveModels.length > 0
      ? mergeOrderedUnique(liveModels)
      : mergeOrderedUnique(
          liveModels,
          diskCache.models,
          manifestResolved.currentModels,
          baseIds,
          manifestResolved.legacyModels,
        );
  const mergedLabels = { ...manifestResolved.labels, ...diskCache.labels, ...liveLabels };

  return {
    models: mergedModels,
    labels: mergedLabels,
    badges: manifestResolved.badges,
    source,
    updatedAt: source === "catalog" ? null : new Date().toISOString(),
    compatibilityStatus: manifestResolved.compatibilityStatus,
    compatibilityNote: manifestResolved.compatibilityNote,
  };
}

export async function syncProviderModels(
  descriptor: ProviderDescriptor,
  options?: SyncProviderModelsOptions,
): Promise<SyncedProviderModelsResult> {
  const canUseCache =
    !options?.fetchImpl &&
    !options?.execCliModels &&
    !options?.execCodexAppServerModels &&
    !options?.execAcpProbe;
  const cacheKey = buildCacheKey(descriptor, options);

  if (canUseCache) {
    const cached = syncCache.get(cacheKey);
    if (
      cached &&
      Date.now() < cached.expiresAt &&
      (!options?.forceRefresh || Date.now() - cached.refreshedAt < 4000)
    ) {
      return cached.result;
    }
    const pending = inFlightSyncs.get(cacheKey);
    if (pending) {
      return pending;
    }
  }

  const run = executeSyncProviderModels(descriptor, options).then((result) => {
    if (canUseCache) {
      const ttl =
        descriptor.id === "ollama" || descriptor.id === "lmstudio" ? LOCAL_SERVER_TTL_MS : REMOTE_SYNC_TTL_MS;
      const now = Date.now();
      syncCache.delete(cacheKey);
      pruneBoundedMap(syncCache, 128, (entry) => entry.expiresAt <= now);
      syncCache.set(cacheKey, {
        refreshedAt: options?.forceRefresh ? now : 0,
        expiresAt: now + ttl,
        result,
      });
    }
    return result;
  });

  if (canUseCache) {
    inFlightSyncs.set(cacheKey, run);
    try {
      return await run;
    } finally {
      if (inFlightSyncs.get(cacheKey) === run) inFlightSyncs.delete(cacheKey);
    }
  }
  return run;
}
