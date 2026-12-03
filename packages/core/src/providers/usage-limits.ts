import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AccountUsageLimits, UsageLimitWindow, UsageLimitWindowKind } from "@sapbot/contracts";
import { stripInternalProcessEnv } from "../tools/tool-security.js";
import { buildAugmentedEnv, resolveExecutable } from "./cli-discovery.js";
import { fetchProviderEndpoint } from "./provider-http.js";

const execFileAsync = promisify(execFile);

const USAGE_CACHE_TTL_MS = 60_000;
const PROBE_TIMEOUT_MS = 8_000;

interface CachedLimitsEntry {
  cachedAtMs: number;
  limits: AccountUsageLimits;
}

interface GoogleAccessTokenEntry {
  fingerprint: string;
  accessToken: string;
  expiresAtMs: number;
}

const limitsCache = new Map<string, CachedLimitsEntry>();
const googleTokenCache = new Map<string, GoogleAccessTokenEntry>();
const inflightProbes = new Map<string, Promise<AccountUsageLimits>>();

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function cacheKeyFor(providerId: string, profileDir?: string | null): string {
  const normalizedDir = profileDir?.trim() ? path.resolve(profileDir.trim()) : "default";
  return `${providerId}::${normalizedDir}`;
}

function safeReadJson(filePath: string): Record<string, unknown> | null {
  try {
    if (!existsSync(filePath)) return null;
    const raw = readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isoFromUnknown(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    const dt = new Date(ms);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value.trim());
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

function kindForWindowMinutes(minutes: number | null | undefined): UsageLimitWindowKind {
  if (!minutes || !Number.isFinite(minutes)) return "other";
  if (minutes <= 360) return "session";
  if (minutes <= 10_080) return "weekly";
  if (minutes <= 45_000) return "monthly";
  return "other";
}

function labelForCodexWindow(kind: UsageLimitWindowKind, mins: number | null | undefined): string {
  if (kind === "session") {
    const hrs = mins ? Math.max(1, Math.round(mins / 60)) : 5;
    return `${hrs}-hour`;
  }
  if (kind === "weekly") return "Weekly";
  if (kind === "monthly") return "Monthly";
  return mins ? `${Math.round(mins / 60)}h window` : "Quota";
}

export function getCachedAccountUsageLimits(
  providerId: string,
  profileDir?: string | null,
): AccountUsageLimits | null {
  return limitsCache.get(cacheKeyFor(providerId, profileDir))?.limits ?? null;
}

const MAX_LIMITS_CACHE_ENTRIES = 128;
const MAX_GOOGLE_TOKEN_CACHE_ENTRIES = 64;

function pruneBoundedMap<K, V>(map: Map<K, V>, maxEntries: number, isExpired?: (value: V) => boolean): void {
  if (isExpired) {
    for (const [k, v] of map) {
      if (isExpired(v)) map.delete(k);
    }
  }
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export function setCachedAccountUsageLimits(
  providerId: string,
  profileDir: string | null | undefined,
  limits: AccountUsageLimits,
): void {
  const key = cacheKeyFor(providerId, profileDir);
  limitsCache.delete(key);
  pruneBoundedMap(limitsCache, MAX_LIMITS_CACHE_ENTRIES);
  limitsCache.set(key, {
    cachedAtMs: Date.now(),
    limits,
  });
}

export function clearUsageLimitsCache(): void {
  limitsCache.clear();
  googleTokenCache.clear();
}

export function pickPrimaryQuotaSummary(limits: AccountUsageLimits | null | undefined): {
  quotaUsedPercent: number | null;
  quotaWindowMinutes: number | null;
  quotaResetsAt: string | null;
} {
  if (!limits || limits.windows.length === 0) {
    return {
      quotaUsedPercent: null,
      quotaWindowMinutes: null,
      quotaResetsAt: null,
    };
  }
  // Prefer the window closest to exhaustion (highest usedPercent), breaking ties by shorter window.
  const sorted = limits.windows
    .filter(
      (window) =>
        !window.resetsAt ||
        !Number.isFinite(Date.parse(window.resetsAt)) ||
        Date.parse(window.resetsAt) > Date.now(),
    )
    .sort(
      (a, b) =>
        b.usedPercent - a.usedPercent ||
        (a.windowDurationMins ?? Number.MAX_SAFE_INTEGER) - (b.windowDurationMins ?? Number.MAX_SAFE_INTEGER),
    );
  const top = sorted[0];
  if (!top) {
    return {
      quotaUsedPercent: null,
      quotaWindowMinutes: null,
      quotaResetsAt: null,
    };
  }
  return {
    quotaUsedPercent: top.usedPercent,
    quotaWindowMinutes: top.windowDurationMins ?? null,
    quotaResetsAt: top.resetsAt ?? null,
  };
}

// ---- Antigravity (Google CloudCode internal quota API) ----

const ANTIGRAVITY_DAILY_ENDPOINT = "https://daily-cloudcode-pa.googleapis.com";
const ANTIGRAVITY_PROD_ENDPOINT = "https://cloudcode-pa.googleapis.com";
const ANTIGRAVITY_SUMMARY_WINDOW_MINS: Record<string, number> = {
  "5h": 300,
  weekly: 10_080,
};

function antigravityUserAgent(): string {
  return `antigravity/hub/2.24.0 (aidev_client; os_type=${process.platform}; arch=${process.arch}; cl=963137146)`;
}

function cleanAntigravityResetTime(
  remainingFraction: number,
  description: string | undefined,
  resetTime: string | undefined,
  windowDurationMins: number | undefined,
  requestedAtMs: number,
): string | null {
  if (!resetTime) return null;
  if (
    remainingFraction === 1 &&
    !description &&
    windowDurationMins !== undefined &&
    Math.abs(Date.parse(resetTime) - requestedAtMs - windowDurationMins * 60_000) <= 60_000
  ) {
    return null;
  }
  return isoFromUnknown(resetTime);
}

export function parseAntigravitySummaryWindows(payload: unknown, requestedAtMs: number): UsageLimitWindow[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  const rawGroups = Array.isArray(data.groups) ? data.groups : [];
  const rawBuckets = Array.isArray(data.buckets) ? data.buckets : [];
  const groups = rawGroups.some(
    (g) =>
      g &&
      typeof g === "object" &&
      Array.isArray((g as Record<string, unknown>).buckets) &&
      ((g as Record<string, unknown>).buckets as unknown[]).length > 0,
  )
    ? rawGroups
    : rawBuckets.length > 0
      ? [{ buckets: rawBuckets }]
      : [];

  const windows = new Map<string, UsageLimitWindow>();
  for (const rawGroup of groups) {
    if (!rawGroup || typeof rawGroup !== "object") continue;
    const group = rawGroup as Record<string, unknown>;
    const groupName = typeof group.displayName === "string" ? group.displayName.trim() : "";
    const buckets = Array.isArray(group.buckets) ? group.buckets : [];
    for (const rawBucket of buckets) {
      if (!rawBucket || typeof rawBucket !== "object") continue;
      const bucket = rawBucket as Record<string, unknown>;
      if (bucket.disabled === true) continue;
      const bucketId = typeof bucket.bucketId === "string" ? bucket.bucketId.trim() : "";
      if (!bucketId) continue;
      const remaining = typeof bucket.remainingFraction === "number" ? bucket.remainingFraction : undefined;
      if (remaining === undefined || !Number.isFinite(remaining)) continue;

      const winKey = typeof bucket.window === "string" ? bucket.window.trim() : "";
      const bucketDisplay = typeof bucket.displayName === "string" ? bucket.displayName.trim() : "";
      const description = typeof bucket.description === "string" ? bucket.description : undefined;
      const resetTime = typeof bucket.resetTime === "string" ? bucket.resetTime : undefined;

      const family = bucketId.startsWith("gemini-argon-")
        ? groupName || "Gemini Argon"
        : bucketId.startsWith("gemini-carbon-")
          ? groupName || "Gemini Carbon"
          : bucketId.startsWith("gemini-")
            ? "Gemini"
            : bucketId.startsWith("3p-")
              ? "Claude & GPT (shared)"
              : groupName || bucketId;

      const isWeekly = winKey === "weekly";
      const isSession = winKey === "5h";
      const kind: UsageLimitWindowKind = isWeekly ? "weekly" : isSession ? "session" : "other";
      const windowDurationMins = ANTIGRAVITY_SUMMARY_WINDOW_MINS[winKey] ?? null;
      const suffix = isWeekly ? "Weekly" : isSession ? "5-hour" : bucketDisplay || "Quota";

      windows.set(bucketId, {
        id: bucketId,
        kind,
        label: `${family} · ${suffix}`,
        usedPercent: clampPercent((1 - Math.max(0, Math.min(1, remaining))) * 100),
        resetsAt: cleanAntigravityResetTime(
          remaining,
          description,
          resetTime,
          windowDurationMins ?? undefined,
          requestedAtMs,
        ),
        windowDurationMins,
      });
    }
  }
  return [...windows.values()];
}

export function parseAntigravityModelsWindows(payload: unknown): UsageLimitWindow[] {
  if (!payload || typeof payload !== "object") return [];
  const models = (payload as Record<string, unknown>).models;
  if (!models || typeof models !== "object") return [];

  const windows = new Map<string, UsageLimitWindow>();
  for (const [modelId, rawModel] of Object.entries(models as Record<string, unknown>)) {
    if (!rawModel || typeof rawModel !== "object") continue;
    const model = rawModel as Record<string, unknown>;
    const mp = typeof model.modelProvider === "string" ? model.modelProvider : "";
    const family =
      mp === "MODEL_PROVIDER_GOOGLE" || modelId.startsWith("gemini-")
        ? "Gemini"
        : mp === "MODEL_PROVIDER_ANTHROPIC" || modelId.startsWith("claude-")
          ? "Claude"
          : mp === "MODEL_PROVIDER_OPENAI" || modelId.startsWith("gpt-")
            ? "GPT"
            : null;
    if (!family) continue;

    for (const [suffix, rawQuota] of [
      ["quota", model.quotaInfo],
      ["weekly", model.weeklyQuotaInfo],
    ] as const) {
      if (!rawQuota || typeof rawQuota !== "object") continue;
      const quota = rawQuota as Record<string, unknown>;
      const remaining = typeof quota.remainingFraction === "number" ? quota.remainingFraction : undefined;
      if (remaining === undefined || !Number.isFinite(remaining)) continue;
      const id = `${family.toLowerCase()}-${suffix}`;
      const usedPercent = clampPercent((1 - Math.max(0, Math.min(1, remaining))) * 100);
      const existing = windows.get(id);
      if (!existing || usedPercent > existing.usedPercent) {
        windows.set(id, {
          id,
          kind: suffix === "weekly" ? "weekly" : "other",
          label: `${family} · ${suffix === "weekly" ? "Weekly" : "Quota"}`,
          usedPercent,
          resetsAt: isoFromUnknown(quota.resetTime),
          windowDurationMins: suffix === "weekly" ? 10_080 : null,
        });
      }
    }
  }
  return [...windows.values()];
}

function resolveAntigravityTokenFile(baseDir: string, fileName: string): string | null {
  const candidates = [
    path.join(baseDir, "antigravity-acp", fileName),
    path.join(baseDir, "antigravity-cli", fileName),
    path.join(baseDir, ".gemini", "antigravity-acp", fileName),
    path.join(baseDir, ".gemini", "antigravity-cli", fileName),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export async function probeAntigravityUsageLimits(profileDir?: string | null): Promise<AccountUsageLimits> {
  const checkedAt = new Date().toISOString();
  const baseDir = profileDir?.trim() || path.join(os.homedir(), ".gemini");
  const tokenPath = resolveAntigravityTokenFile(baseDir, "acp_token.json");
  const oauthPath = resolveAntigravityTokenFile(baseDir, "antigravity-oauth-token");

  const token = tokenPath ? safeReadJson(tokenPath) : null;
  const oauthMeta = oauthPath ? safeReadJson(oauthPath) : null;
  if (!token && !oauthMeta) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "unsupported",
      unavailableMessage: "Sign in with Google to view Antigravity quota limits.",
    };
  }

  const nestedOAuth =
    oauthMeta?.token && typeof oauthMeta.token === "object"
      ? (oauthMeta.token as Record<string, unknown>)
      : null;
  const directAccessToken =
    typeof nestedOAuth?.access_token === "string" && nestedOAuth.access_token
      ? nestedOAuth.access_token
      : typeof oauthMeta?.access_token === "string" && oauthMeta.access_token
        ? oauthMeta.access_token
        : null;
  const directExpiryRaw =
    typeof nestedOAuth?.expiry === "string"
      ? nestedOAuth.expiry
      : typeof oauthMeta?.expiry === "string"
        ? oauthMeta.expiry
        : null;
  const directExpiryMs = directExpiryRaw ? Date.parse(directExpiryRaw) : Number.NaN;
  const hasValidDirectToken = Boolean(
    directAccessToken && (!Number.isFinite(directExpiryMs) || directExpiryMs > Date.now() + 60_000),
  );

  const clientId = typeof token?.client_id === "string" ? token.client_id : "";
  const clientSecret = typeof token?.client_secret === "string" ? token.client_secret : "";
  const refreshToken =
    (typeof token?.refresh_token === "string" && token.refresh_token ? token.refresh_token : "") ||
    (typeof nestedOAuth?.refresh_token === "string" ? nestedOAuth.refresh_token : "");
  let projectId = typeof token?.project_id === "string" ? token.project_id : "";
  if (!hasValidDirectToken && (!clientId || !clientSecret || !refreshToken)) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "probeFailed",
      unavailableMessage: "Antigravity token file is missing OAuth refresh credentials.",
    };
  }

  const authMethod = typeof oauthMeta?.auth_method === "string" ? oauthMeta.auth_method : "oauth-personal";
  const endpoints =
    authMethod === "oauth-business"
      ? [ANTIGRAVITY_PROD_ENDPOINT, ANTIGRAVITY_DAILY_ENDPOINT]
      : [ANTIGRAVITY_DAILY_ENDPOINT, ANTIGRAVITY_PROD_ENDPOINT];

  const fingerprint = createHash("sha256")
    .update(`${clientId}\0${refreshToken}\0${projectId}\0${directAccessToken ?? ""}`)
    .digest("hex");

  let accessToken: string | null = hasValidDirectToken ? directAccessToken : null;
  if (!accessToken) {
    const cachedToken = googleTokenCache.get(fingerprint);
    if (cachedToken && cachedToken.expiresAtMs > Date.now() + 60_000) {
      accessToken = cachedToken.accessToken;
    } else if (clientId && clientSecret && refreshToken) {
      try {
        const res = await fetchProviderEndpoint("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: "refresh_token",
          }),
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        });
        if (res.ok) {
          const json = (await res.json()) as Record<string, unknown>;
          if (typeof json.access_token === "string" && json.access_token) {
            accessToken = json.access_token;
            const expiresIn = typeof json.expires_in === "number" ? json.expires_in : 3600;
            const now = Date.now();
            googleTokenCache.delete(fingerprint);
            pruneBoundedMap(
              googleTokenCache,
              MAX_GOOGLE_TOKEN_CACHE_ENTRIES,
              (entry) => entry.expiresAtMs <= now,
            );
            googleTokenCache.set(fingerprint, {
              fingerprint,
              accessToken,
              expiresAtMs: now + expiresIn * 1000,
            });
          }
        }
      } catch {
        // handled below
      }
    }
  }

  if (!accessToken) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "probeFailed",
      unavailableMessage: "Could not refresh Google OAuth token for Antigravity.",
    };
  }

  if (!projectId) {
    try {
      const loadRes = await fetchProviderEndpoint(`${ANTIGRAVITY_PROD_ENDPOINT}/v1internal:loadCodeAssist`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "User-Agent": antigravityUserAgent(),
        },
        body: "{}",
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (loadRes.ok) {
        const loadJson = (await loadRes.json()) as Record<string, unknown>;
        if (typeof loadJson.cloudaicompanionProject === "string" && loadJson.cloudaicompanionProject.trim()) {
          projectId = loadJson.cloudaicompanionProject.trim();
        }
      }
    } catch {
      // Fall back to project-less summary request
    }
  }

  const fetchFromEndpoints = async (
    operation: string,
    parser: (data: unknown, requestedAtMs: number) => UsageLimitWindow[],
  ): Promise<UsageLimitWindow[]> => {
    const results = await Promise.all(
      endpoints.map(async (endpoint) => {
        const requestedAtMs = Date.now();
        try {
          const res = await fetchProviderEndpoint(`${endpoint}/v1internal:${operation}`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
              "User-Agent": antigravityUserAgent(),
            },
            body: JSON.stringify(projectId ? { project: projectId } : {}),
            signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
          });
          if (!res.ok) return [] as UsageLimitWindow[];
          const json: unknown = await res.json();
          return parser(json, requestedAtMs);
        } catch {
          return [] as UsageLimitWindow[];
        }
      }),
    );
    const merged = new Map<string, UsageLimitWindow>();
    for (const w of results.flat()) {
      if (!merged.has(w.id)) merged.set(w.id, w);
    }
    return [...merged.values()];
  };

  let windows = await fetchFromEndpoints("retrieveUserQuotaSummary", parseAntigravitySummaryWindows);
  if (windows.length === 0) {
    windows = await fetchFromEndpoints("fetchAvailableModels", (json) => parseAntigravityModelsWindows(json));
  }

  if (windows.length === 0) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "probeFailed",
      unavailableMessage: "Antigravity did not return usable quota information.",
    };
  }

  return {
    checkedAt,
    windows,
    unavailableReason: null,
    unavailableMessage: null,
  };
}

// ---- Codex (app-server account/rateLimits/read + session fallback) ----

export function parseCodexRateLimitsResult(result: unknown): UsageLimitWindow[] {
  if (!result || typeof result !== "object") return [];
  const root = result as Record<string, unknown>;
  const byId =
    root.rateLimitsByLimitId && typeof root.rateLimitsByLimitId === "object"
      ? (root.rateLimitsByLimitId as Record<string, unknown>)
      : null;
  const snapshot =
    (byId?.codex && typeof byId.codex === "object" ? (byId.codex as Record<string, unknown>) : null) ??
    (root.rateLimits && typeof root.rateLimits === "object"
      ? (root.rateLimits as Record<string, unknown>)
      : root);

  const windows: UsageLimitWindow[] = [];
  for (const [id, fallbackMins] of [
    ["primary", 300],
    ["secondary", 10_080],
  ] as const) {
    const rawWin = snapshot[id];
    if (!rawWin || typeof rawWin !== "object") continue;
    const win = rawWin as Record<string, unknown>;
    const used =
      typeof win.usedPercent === "number"
        ? win.usedPercent
        : typeof win.used_percent === "number"
          ? win.used_percent
          : null;
    if (used === null || !Number.isFinite(used)) continue;
    const durationMins =
      typeof win.windowDurationMins === "number"
        ? win.windowDurationMins
        : typeof win.window_minutes === "number"
          ? win.window_minutes
          : fallbackMins;
    const kind = kindForWindowMinutes(durationMins);
    const resetsAt = isoFromUnknown(win.resetsAt ?? win.resets_at);
    windows.push({
      id,
      kind,
      label: labelForCodexWindow(kind, durationMins),
      usedPercent: clampPercent(used),
      resetsAt,
      windowDurationMins: durationMins > 0 ? Math.round(durationMins) : null,
    });
  }

  const indiv =
    snapshot.individualLimit && typeof snapshot.individualLimit === "object"
      ? (snapshot.individualLimit as Record<string, unknown>)
      : null;
  if (indiv && typeof indiv.remainingPercent === "number" && Number.isFinite(indiv.remainingPercent)) {
    windows.push({
      id: "individual",
      kind: "monthly",
      label: "Monthly credit limit",
      usedPercent: clampPercent(100 - indiv.remainingPercent),
      resetsAt: isoFromUnknown(indiv.resetsAt ?? indiv.resets_at),
      windowDurationMins: 43_200,
    });
  }

  return windows;
}

async function queryCodexAppServerRateLimits(
  profileDir?: string | null,
): Promise<{ ok: boolean; windows: UsageLimitWindow[]; planType?: string; message?: string }> {
  const defaultDir = path.join(os.homedir(), ".codex");
  const trimmed = profileDir?.trim();
  const isCustomDir = Boolean(trimmed && path.resolve(trimmed) !== path.resolve(defaultDir));
  const env: NodeJS.ProcessEnv = {
    ...stripInternalProcessEnv(process.env),
    ...(isCustomDir && trimmed ? { CODEX_HOME: trimmed } : {}),
  };

  return await new Promise((resolve) => {
    let settled = false;
    let buffer = "";
    let child: ReturnType<typeof spawn> | null = null;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (res: {
      ok: boolean;
      windows: UsageLimitWindow[];
      planType?: string;
      message?: string;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      try {
        if (child && child.exitCode === null) {
          child.kill("SIGTERM");
          const target = child;
          killTimer = setTimeout(() => {
            if (target.exitCode === null) {
              try {
                target.kill("SIGKILL");
              } catch {
                // ignore
              }
            }
          }, 1500);
          killTimer.unref?.();
        }
      } catch {
        // ignore
      }
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, windows: [], message: "Codex app-server timed out reading usage limits." });
    }, 5_500);

    void resolveExecutable("codex").then((codexBin) => {
      if (settled) return;
      if (!codexBin) {
        finish({
          ok: false,
          windows: [],
          message: "Codex CLI was not found on PATH.",
        });
        return;
      }
      try {
        child = spawn(codexBin, ["app-server"], {
          env: buildAugmentedEnv(env),
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (err) {
        finish({
          ok: false,
          windows: [],
          message: err instanceof Error ? err.message : "Could not start Codex app-server.",
        });
        return;
      }

      child.on("error", (err) => {
        finish({
          ok: false,
          windows: [],
          message: err.message || "Could not run codex app-server.",
        });
      });

      child.on("exit", () => {
        finish({
          ok: false,
          windows: [],
          message: "Codex app-server exited before reporting usage limits.",
        });
      });

      const send = (payload: Record<string, unknown>) => {
        try {
          child?.stdin?.write(`${JSON.stringify(payload)}\n`);
        } catch {
          // ignore
        }
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmedLine = line.trim();
          if (!trimmedLine) continue;
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(trimmedLine) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (msg.id === 1) {
            send({ jsonrpc: "2.0", id: 2, method: "account/rateLimits/read", params: {} });
          } else if (msg.id === 2) {
            if (msg.error && typeof msg.error === "object") {
              const errObj = msg.error as Record<string, unknown>;
              finish({
                ok: false,
                windows: [],
                message:
                  typeof errObj.message === "string" ? errObj.message : "Codex rateLimits read failed.",
              });
              return;
            }
            const result = msg.result;
            const windows = parseCodexRateLimitsResult(result);
            const rl =
              result && typeof result === "object"
                ? ((result as Record<string, unknown>).rateLimits as Record<string, unknown> | undefined)
                : undefined;
            const planType = typeof rl?.planType === "string" ? rl.planType : undefined;
            finish({ ok: true, windows, planType });
            return;
          }
        }
      });

      send({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          clientInfo: { name: "sapbot", version: "1.0.0" },
          capabilities: {},
        },
      });
    });
  });
}

async function probeCodexUsageLimits(profileDir?: string | null): Promise<AccountUsageLimits> {
  const checkedAt = new Date().toISOString();
  const baseDir = profileDir?.trim() || path.join(os.homedir(), ".codex");
  const auth = safeReadJson(path.join(baseDir, "auth.json"));
  const authMode = typeof auth?.auth_mode === "string" ? auth.auth_mode : "";
  const tokens =
    auth?.tokens && typeof auth.tokens === "object" ? (auth.tokens as Record<string, unknown>) : null;
  if (authMode === "apikey" && !tokens?.access_token && !tokens?.id_token) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "unsupported",
      unavailableMessage: "Codex API-key accounts do not have subscription rate-limit windows.",
    };
  }

  const live = await queryCodexAppServerRateLimits(baseDir);
  if (live.ok) {
    return {
      checkedAt,
      windows: live.windows,
      unavailableReason: null,
      unavailableMessage: null,
    };
  }

  return {
    checkedAt,
    windows: [],
    unavailableReason: "probeFailed",
    unavailableMessage: live.message ?? "Could not read Codex rate limits.",
  };
}

// ---- Claude (OAuth /api/oauth/usage) ----

export function parseClaudeOAuthUsageResponse(payload: unknown): UsageLimitWindow[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  const windows: UsageLimitWindow[] = [];

  const knownWindows: Array<{
    key: string;
    id: string;
    kind: UsageLimitWindowKind;
    label: string;
    mins: number | null;
  }> = [
    { key: "five_hour", id: "five_hour", kind: "session", label: "5-hour", mins: 300 },
    { key: "seven_day", id: "seven_day", kind: "weekly", label: "Weekly · All models", mins: 10_080 },
    {
      key: "seven_day_sonnet",
      id: "seven_day_sonnet",
      kind: "weekly",
      label: "Weekly · Sonnet",
      mins: 10_080,
    },
    { key: "seven_day_opus", id: "seven_day_opus", kind: "weekly", label: "Weekly · Opus", mins: 10_080 },
    {
      key: "seven_day_cowork",
      id: "seven_day_cowork",
      kind: "weekly",
      label: "Weekly · Cowork",
      mins: 10_080,
    },
  ];

  for (const spec of knownWindows) {
    const raw = data[spec.key];
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.utilization !== "number" || !Number.isFinite(entry.utilization)) continue;
    windows.push({
      id: spec.id,
      kind: spec.kind,
      label: spec.label,
      usedPercent: clampPercent(entry.utilization),
      resetsAt: isoFromUnknown(entry.resets_at),
      windowDurationMins: spec.mins,
    });
  }

  const extra =
    data.extra_usage && typeof data.extra_usage === "object"
      ? (data.extra_usage as Record<string, unknown>)
      : null;
  if (extra?.is_enabled === true) {
    let pct: number | null = null;
    if (
      typeof extra.used_credits === "number" &&
      typeof extra.monthly_limit === "number" &&
      extra.monthly_limit > 0
    ) {
      pct = (extra.used_credits / extra.monthly_limit) * 100;
    } else if (typeof extra.utilization === "number") {
      pct = extra.utilization;
    }
    if (pct !== null && Number.isFinite(pct)) {
      windows.push({
        id: "monthly_spend",
        kind: "monthly",
        label: "Monthly spend",
        usedPercent: clampPercent(pct),
        resetsAt: null,
        windowDurationMins: 43_200,
      });
    }
  }

  return windows;
}

async function readClaudeOAuthAccessToken(profileDir?: string | null): Promise<string | null> {
  const defaultDir = path.join(os.homedir(), ".claude");
  const baseDir = profileDir?.trim() || defaultDir;
  const creds = safeReadJson(path.join(baseDir, ".credentials.json"));
  const claudeAiOauth =
    creds?.claudeAiOauth && typeof creds.claudeAiOauth === "object"
      ? (creds.claudeAiOauth as Record<string, unknown>)
      : null;
  if (typeof claudeAiOauth?.accessToken === "string" && claudeAiOauth.accessToken.trim()) {
    return claudeAiOauth.accessToken.trim();
  }

  if (process.platform === "darwin") {
    const isDefault = path.resolve(baseDir) === path.resolve(defaultDir);
    const serviceNames = isDefault
      ? ["Claude Code-credentials"]
      : [
          `Claude Code-credentials-${createHash("sha256").update(path.resolve(baseDir)).digest("hex").slice(0, 8)}`,
        ];
    for (const svc of serviceNames) {
      try {
        const { stdout } = await execFileAsync("security", ["find-generic-password", "-s", svc, "-w"], {
          timeout: 2500,
        });
        const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
        const oauth =
          parsed?.claudeAiOauth && typeof parsed.claudeAiOauth === "object"
            ? (parsed.claudeAiOauth as Record<string, unknown>)
            : null;
        if (typeof oauth?.accessToken === "string" && oauth.accessToken.trim()) {
          return oauth.accessToken.trim();
        }
      } catch {
        // Keychain entry missing or different shape
      }
    }
  }
  return null;
}

async function probeClaudeUsageLimits(profileDir?: string | null): Promise<AccountUsageLimits> {
  const checkedAt = new Date().toISOString();
  const accessToken = await readClaudeOAuthAccessToken(profileDir);
  if (!accessToken) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "unsupported",
      unavailableMessage: "Claude subscription OAuth credentials not found on this profile.",
    };
  }

  try {
    const res = await fetchProviderEndpoint("https://api.anthropic.com/api/oauth/usage", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "anthropic-beta": "oauth-2025-04-20",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        checkedAt,
        windows: [],
        unavailableReason: "probeFailed",
        unavailableMessage: `Claude usage endpoint returned HTTP ${res.status}.`,
      };
    }
    const json: unknown = await res.json();
    const windows = parseClaudeOAuthUsageResponse(json);
    return {
      checkedAt,
      windows,
      unavailableReason: null,
      unavailableMessage: null,
    };
  } catch (err) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "probeFailed",
      unavailableMessage: err instanceof Error ? err.message : "Failed to fetch Claude usage limits.",
    };
  }
}

// ---- Grok (cli-chat-proxy.grok.com/v1/billing) ----

async function probeGrokUsageLimits(profileDir?: string | null): Promise<AccountUsageLimits> {
  const checkedAt = new Date().toISOString();
  const baseDir = profileDir?.trim() || path.join(os.homedir(), ".grok");
  const auth = safeReadJson(path.join(baseDir, "auth.json"));
  if (!auth) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "unsupported",
      unavailableMessage: "Sign in to Grok CLI to view credit limits.",
    };
  }

  let bearer: string | null = null;
  for (const val of Object.values(auth)) {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const entry = val as Record<string, unknown>;
      if (typeof entry.key === "string" && entry.key.trim()) {
        bearer = entry.key.trim();
        break;
      }
    }
  }
  if (!bearer) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "unsupported",
      unavailableMessage: "No Grok subscription bearer token found.",
    };
  }

  try {
    const res = await fetchProviderEndpoint("https://cli-chat-proxy.grok.com/v1/billing?format=credits", {
      headers: { Authorization: `Bearer ${bearer}` },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        checkedAt,
        windows: [],
        unavailableReason: "probeFailed",
        unavailableMessage: `Grok billing endpoint returned HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as Record<string, unknown>;
    const cfg =
      json.config && typeof json.config === "object" ? (json.config as Record<string, unknown>) : null;
    const period =
      cfg?.currentPeriod && typeof cfg.currentPeriod === "object"
        ? (cfg.currentPeriod as Record<string, unknown>)
        : null;
    const pType = typeof period?.type === "string" ? period.type.replace(/^USAGE_PERIOD_TYPE_/, "") : "";
    const kind: UsageLimitWindowKind =
      pType === "WEEKLY" ? "weekly" : pType === "MONTHLY" ? "monthly" : "other";
    const used = typeof cfg?.creditUsagePercent === "number" ? cfg.creditUsagePercent : null;
    const windows: UsageLimitWindow[] =
      used !== null && Number.isFinite(used)
        ? [
            {
              id: "subscription",
              kind,
              label: kind === "weekly" ? "Weekly" : kind === "monthly" ? "Monthly" : "Subscription",
              usedPercent: clampPercent(used),
              resetsAt: isoFromUnknown(period?.end),
              windowDurationMins: kind === "weekly" ? 10_080 : kind === "monthly" ? 43_200 : null,
            },
          ]
        : [];
    return {
      checkedAt,
      windows,
      unavailableReason: null,
      unavailableMessage: null,
    };
  } catch (err) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "probeFailed",
      unavailableMessage: err instanceof Error ? err.message : "Failed to fetch Grok usage.",
    };
  }
}

// ---- GitHub Copilot (api.github.com/copilot_internal/user) ----

function readGitHubCopilotToken(profileDir?: string | null): string | null {
  const baseDir = profileDir?.trim() || path.join(os.homedir(), ".copilot");
  for (const candidate of [
    path.join(baseDir, "hosts.json"),
    path.join(baseDir, "apps.json"),
    path.join(baseDir, "auth.json"),
    path.join(os.homedir(), ".config", "github-copilot", "hosts.json"),
    path.join(os.homedir(), ".config", "github-copilot", "apps.json"),
  ]) {
    const json = safeReadJson(candidate);
    if (!json) continue;
    for (const val of Object.values(json)) {
      if (val && typeof val === "object") {
        const entry = val as Record<string, unknown>;
        if (typeof entry.oauth_token === "string" && entry.oauth_token.trim()) {
          return entry.oauth_token.trim();
        }
      }
    }
  }
  return null;
}

async function probeCopilotUsageLimits(profileDir?: string | null): Promise<AccountUsageLimits> {
  const checkedAt = new Date().toISOString();
  const token = readGitHubCopilotToken(profileDir);
  if (!token) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "unsupported",
      unavailableMessage: "GitHub Copilot OAuth token not found.",
    };
  }

  try {
    const res = await fetchProviderEndpoint("https://api.github.com/copilot_internal/user", {
      headers: {
        Authorization: `token ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "SapBot",
      },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return {
        checkedAt,
        windows: [],
        unavailableReason: "probeFailed",
        unavailableMessage: `Copilot quota endpoint returned HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as Record<string, unknown>;
    const resetsAt = isoFromUnknown(json.quota_reset_date);
    const snapshots =
      json.quota_snapshots && typeof json.quota_snapshots === "object"
        ? (json.quota_snapshots as Record<string, unknown>)
        : null;
    const windows: UsageLimitWindow[] = [];
    if (snapshots) {
      for (const [id, label] of [
        ["premium_interactions", "Premium requests"],
        ["chat", "Chat"],
        ["completions", "Completions"],
      ] as const) {
        const snap = snapshots[id];
        if (!snap || typeof snap !== "object") continue;
        const entry = snap as Record<string, unknown>;
        if (entry.unlimited === true) continue;
        const remaining = typeof entry.percent_remaining === "number" ? entry.percent_remaining : null;
        if (remaining === null || !Number.isFinite(remaining)) continue;
        windows.push({
          id,
          kind: "monthly",
          label,
          usedPercent: clampPercent(100 - remaining),
          resetsAt,
          windowDurationMins: 43_200,
        });
      }
    }
    return {
      checkedAt,
      windows,
      unavailableReason: null,
      unavailableMessage: null,
    };
  } catch (err) {
    return {
      checkedAt,
      windows: [],
      unavailableReason: "probeFailed",
      unavailableMessage: err instanceof Error ? err.message : "Failed to fetch Copilot quota.",
    };
  }
}

// ---- Dispatcher & Parallel Batch Refresh ----

export async function probeAccountUsageLimits(params: {
  providerId: string;
  profileDir?: string | null;
  authType?: string | null;
  force?: boolean;
}): Promise<AccountUsageLimits> {
  const { providerId, profileDir, authType, force = false } = params;
  const key = cacheKeyFor(providerId, profileDir);

  if (!force) {
    const existing = limitsCache.get(key);
    if (existing && Date.now() - existing.cachedAtMs < USAGE_CACHE_TTL_MS) {
      return existing.limits;
    }
  }

  const inflight = inflightProbes.get(key);
  if (inflight) return inflight;

  const run = (async (): Promise<AccountUsageLimits> => {
    const checkedAt = new Date().toISOString();
    let result: AccountUsageLimits;

    if (authType === "api-key" || authType === "custom-endpoint" || authType === "local") {
      result = {
        checkedAt,
        windows: [],
        unavailableReason: "unsupported",
        unavailableMessage:
          authType === "local"
            ? "Local models do not have cloud subscription limits."
            : "API-key / custom endpoints are metered pay-as-you-go without subscription windows.",
      };
    } else if (providerId === "antigravity") {
      result = await probeAntigravityUsageLimits(profileDir);
    } else if (providerId === "codex") {
      result = await probeCodexUsageLimits(profileDir);
    } else if (providerId === "claude") {
      result = await probeClaudeUsageLimits(profileDir);
    } else if (providerId === "grok") {
      result = await probeGrokUsageLimits(profileDir);
    } else if (providerId === "copilot") {
      result = await probeCopilotUsageLimits(profileDir);
    } else {
      result = {
        checkedAt,
        windows: [],
        unavailableReason: "unsupported",
        unavailableMessage: `${providerId} does not expose subscription quota windows.`,
      };
    }

    // Preserve previous valid windows if a transient live probe fails
    const prev = limitsCache.get(key)?.limits;
    if (
      result.unavailableReason === "probeFailed" &&
      prev &&
      prev.windows.length > 0 &&
      !prev.unavailableReason
    ) {
      result = {
        ...prev,
        checkedAt: result.checkedAt,
      };
    }

    setCachedAccountUsageLimits(providerId, profileDir, result);
    return result;
  })();

  inflightProbes.set(key, run);
  try {
    return await run;
  } finally {
    inflightProbes.delete(key);
  }
}

export async function refreshAccountsUsageLimits(
  accounts: Array<{ providerId: string; profileDir?: string | null; authType?: string | null }>,
  options?: { force?: boolean },
): Promise<void> {
  const seen = new Set<string>();
  const unique = accounts.filter((acc) => {
    const k = cacheKeyFor(acc.providerId, acc.profileDir);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  await Promise.allSettled(
    unique.map((acc) =>
      probeAccountUsageLimits({
        providerId: acc.providerId,
        profileDir: acc.profileDir,
        authType: acc.authType,
        force: options?.force ?? false,
      }),
    ),
  );
}
