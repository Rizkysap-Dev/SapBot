import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  AccountSelectionReason,
  CreateProviderAccountInput,
  ProviderAccount,
  ProviderCredentialInput,
  ProviderCredentialSummary,
  ProviderPoolStrategy,
  UsageExportFormat,
  UsageExportResult,
  UsageRecord,
  UsageSummary,
} from "@sapbot/contracts";
import {
  type DiscoveredCliAccount,
  extractAccountIdentityFromDir,
  readCliAccountTelemetry,
} from "../providers/account-discovery.js";
import { getCachedAccountUsageLimits, pickPrimaryQuotaSummary } from "../providers/usage-limits.js";
import { type CredentialRow, nowIso, type ProviderAccountRow, type WithTransaction } from "./row-mappers.js";
import type { VaultStore } from "./vault-store.js";

// Standard API token rates ($ per 1M tokens); cache reads billed at 0.1x and cache writes at 1.25x when reported.
// Source: https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-24).
const STANDARD_TOKEN_RATES: Record<string, { input: number; output: number }> = {
  "anthropic:claude-opus-5-5": { input: 15, output: 75 },
  "anthropic:claude-sonnet-5-5": { input: 3, output: 15 },
  "anthropic:claude-fable-5-2": { input: 3, output: 15 },
  "anthropic:claude-haiku-5-5": { input: 0.8, output: 4 },
  "anthropic:claude-opus-5": { input: 15, output: 75 },
  "anthropic:claude-sonnet-5": { input: 3, output: 15 },
  "anthropic:claude-fable-5": { input: 3, output: 15 },
  "anthropic:claude-sonnet-4-6": { input: 3, output: 15 },
  "anthropic:claude-sonnet-4-5": { input: 3, output: 15 },
  "anthropic:claude-sonnet-4": { input: 3, output: 15 },
  "anthropic:claude-3-7-sonnet": { input: 3, output: 15 },
  "anthropic:claude-3-5-sonnet": { input: 3, output: 15 },
  "anthropic:claude-opus-4-6": { input: 15, output: 75 },
  "anthropic:claude-opus-4-5": { input: 15, output: 75 },
  "anthropic:claude-opus-4-1": { input: 15, output: 75 },
  "anthropic:claude-opus-4": { input: 15, output: 75 },
  "anthropic:claude-haiku-4-5": { input: 0.8, output: 4 },
  "anthropic:claude-3-5-haiku": { input: 0.8, output: 4 },
  "claude:claude-opus-5-5": { input: 15, output: 75 },
  "claude:claude-sonnet-5-5": { input: 3, output: 15 },
  "claude:claude-fable-5-2": { input: 3, output: 15 },
  "claude:claude-haiku-5-5": { input: 0.8, output: 4 },
  "claude:claude-opus-5": { input: 15, output: 75 },
  "claude:claude-sonnet-5": { input: 3, output: 15 },
  "claude:claude-fable-5": { input: 3, output: 15 },
  "claude:claude-sonnet-4-6": { input: 3, output: 15 },
  "claude:claude-sonnet-4-5": { input: 3, output: 15 },
  "claude:claude-sonnet-4": { input: 3, output: 15 },
  "claude:claude-opus-4-6": { input: 15, output: 75 },
  "claude:claude-opus-4-5": { input: 15, output: 75 },
  "claude:claude-haiku-4-5": { input: 0.8, output: 4 },
  "openai:gpt-6-luna": { input: 2.5, output: 10 },
  "openai:gpt-6.1-sol": { input: 2.5, output: 10 },
  "openai:gpt-6-astra": { input: 5, output: 20 },
  "openai:gpt-5.6-terra": { input: 2.5, output: 10 },
  "openai:gpt-5.6-luna": { input: 2.5, output: 10 },
  "openai:gpt-5.6-sol": { input: 2.5, output: 10 },
  "openai:gpt-5.6": { input: 2.5, output: 10 },
  "openai:gpt-5.6-mini": { input: 0.4, output: 1.6 },
  "openai:gpt-5.6-nano": { input: 0.1, output: 0.4 },
  "openai:gpt-5.5": { input: 2.5, output: 10 },
  "openai:gpt-5.5-codex": { input: 2.5, output: 10 },
  "openai:gpt-5.4": { input: 2.5, output: 10 },
  "openai:gpt-5.4-mini": { input: 0.4, output: 1.6 },
  "openai:gpt-5.4-nano": { input: 0.1, output: 0.4 },
  "openai:gpt-5.3-codex": { input: 2.5, output: 10 },
  "openai:gpt-5.2-codex": { input: 2.5, output: 10 },
  "openai:gpt-5.2": { input: 2.5, output: 10 },
  "openai:gpt-5.1-codex": { input: 2.5, output: 10 },
  "openai:gpt-5.1": { input: 2.5, output: 10 },
  "openai:gpt-5": { input: 2.5, output: 10 },
  "openai:gpt-5-mini": { input: 0.25, output: 2 },
  "openai:gpt-5-nano": { input: 0.05, output: 0.4 },
  "openai:gpt-4.1": { input: 2, output: 8 },
  "openai:gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "openai:gpt-4.1-nano": { input: 0.1, output: 0.4 },
  "openai:gpt-4o": { input: 2.5, output: 10 },
  "openai:gpt-4o-mini": { input: 0.15, output: 0.6 },
  "openai:o3": { input: 2, output: 8 },
  "openai:o3-mini": { input: 1.1, output: 4.4 },
  "openai:o4-mini": { input: 1.1, output: 4.4 },
  "gemini:gemini-4-neon": { input: 1.25, output: 10 },
  "gemini:gemini-4-hydrogen": { input: 1.25, output: 10 },
  "gemini:gemini-4-argon": { input: 0.3, output: 1.2 },
  "gemini:gemini-3.8-flash": { input: 0.15, output: 0.6 },
  "gemini:gemini-3.1-pro": { input: 1.25, output: 10 },
  "gemini:gemini-3-pro": { input: 1.25, output: 10 },
  "gemini:gemini-3-flash": { input: 0.15, output: 0.6 },
  "gemini:gemini-2.5-pro": { input: 1.25, output: 10 },
  "gemini:gemini-2.5-flash": { input: 0.15, output: 0.6 },
  "gemini:gemini-2.5-flash-lite": { input: 0.075, output: 0.3 },
  "gemini:gemini-2.0-flash": { input: 0.1, output: 0.4 },
  "deepseek:deepseek-chat": { input: 0.27, output: 1.1 },
  "deepseek:deepseek-reasoner": { input: 0.55, output: 2.19 },
  "xai:grok-4.7": { input: 3, output: 15 },
  "xai:grok-4.6": { input: 3, output: 15 },
  "xai:grok-4.5": { input: 3, output: 15 },
  "xai:grok-code-fast-1": { input: 0.3, output: 1.5 },
  "xai:grok-4": { input: 3, output: 15 },
  "xai:grok-3": { input: 3, output: 15 },
  "xai:grok-3-mini": { input: 0.3, output: 0.5 },
};

function normalizeModelIdForPricing(rawModel: string): string {
  let clean = rawModel.trim().toLowerCase();
  if (!clean) return "";
  // Strip provider prefixes like "anthropic/", "openai/", "google/", "models/"
  const slashIdx = clean.lastIndexOf("/");
  if (slashIdx >= 0) {
    clean = clean.slice(slashIdx + 1);
  }
  // Strip trailing date / release tags like "-20250514", "-2025-04-14", "-preview-05-06", "-preview", "-latest", "-exp"
  clean = clean
    .replace(/-preview(?:-\d{2}-\d{2})?$/i, "")
    .replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/i, "")
    .replace(/-(?:latest|exp|xhigh|high|medium|low|minimal|thinking)$/i, "");
  // Normalize claude dot versions (e.g. claude-sonnet-4.6 -> claude-sonnet-4-6)
  if (clean.startsWith("claude-")) {
    clean = clean.replace(/\./g, "-");
  }
  return clean;
}

function resolveStandardTokenRates(
  providerId: string,
  model: string,
): { input: number; output: number } | undefined {
  const provider = providerId.trim().toLowerCase();
  const rawModel = model.trim().toLowerCase();
  if (!rawModel) return undefined;

  const exact = STANDARD_TOKEN_RATES[`${provider}:${rawModel}`];
  if (exact) return exact;

  const normalized = normalizeModelIdForPricing(rawModel);
  if (!normalized) return undefined;

  const normalizedDirect = STANDARD_TOKEN_RATES[`${provider}:${normalized}`];
  if (normalizedDirect) return normalizedDirect;

  // Map alias providers (claude <-> anthropic, codex -> openai, grok -> xai, antigravity/openrouter -> model family)
  const providerFallbacks: string[] = [];
  if (provider === "claude") providerFallbacks.push("anthropic");
  else if (provider === "anthropic") providerFallbacks.push("claude");
  else if (provider === "codex") providerFallbacks.push("openai");
  else if (provider === "grok") providerFallbacks.push("xai");
  else if (provider === "antigravity") {
    if (normalized.startsWith("claude-")) providerFallbacks.push("anthropic");
    else if (normalized.startsWith("gemini-")) providerFallbacks.push("gemini");
    else if (normalized.startsWith("gpt-") || normalized.startsWith("o3") || normalized.startsWith("o4")) {
      providerFallbacks.push("openai");
    } else if (normalized.startsWith("deepseek-")) providerFallbacks.push("deepseek");
    else if (normalized.startsWith("grok-")) providerFallbacks.push("xai");
  }

  for (const fallbackProvider of providerFallbacks) {
    const rate = STANDARD_TOKEN_RATES[`${fallbackProvider}:${normalized}`];
    if (rate) return rate;
  }
  return undefined;
}

export function hasKnownModelPricing(providerId: string, model: string): boolean {
  return (
    providerId === "ollama" ||
    providerId === "lmstudio" ||
    Boolean(resolveStandardTokenRates(providerId, model))
  );
}

export interface TokenCacheBreakdown {
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
}

export interface ModelCostEstimateDetail {
  costUsd: number;
  pricingStatus: "known" | "free-local" | "included-subscription" | "unknown";
}

export function describeModelCostEstimate(
  providerId: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  authType?: "api-key" | "subscription" | "custom-endpoint" | "local" | null,
  cacheBreakdown?: TokenCacheBreakdown | null,
): ModelCostEstimateDetail {
  if (providerId === "ollama" || providerId === "lmstudio" || authType === "local") {
    return { costUsd: 0, pricingStatus: "free-local" };
  }
  if (authType === "subscription") {
    return { costUsd: 0, pricingStatus: "included-subscription" };
  }
  const rates = resolveStandardTokenRates(providerId, model);
  if (!rates) {
    return { costUsd: 0, pricingStatus: "unknown" };
  }
  const costUsd = estimateModelCostUsd(
    providerId,
    model,
    inputTokens,
    outputTokens,
    authType,
    cacheBreakdown,
  );
  return { costUsd, pricingStatus: "known" };
}

export function estimateModelCostUsd(
  providerId: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  authType?: "api-key" | "subscription" | "custom-endpoint" | "local" | null,
  cacheBreakdown?: TokenCacheBreakdown | null,
): number {
  if (
    providerId === "ollama" ||
    providerId === "lmstudio" ||
    authType === "local" ||
    authType === "subscription"
  )
    return 0;
  const rates = resolveStandardTokenRates(providerId, model);
  if (!rates) return 0;
  const totalIn = Math.max(0, inputTokens);
  const totalOut = Math.max(0, outputTokens);
  const cacheRead = Math.min(totalIn, Math.max(0, cacheBreakdown?.cacheReadTokens ?? 0));
  const cacheCreate = Math.min(
    Math.max(0, totalIn - cacheRead),
    Math.max(0, cacheBreakdown?.cacheCreationTokens ?? 0),
  );
  const regularIn = Math.max(0, totalIn - cacheRead - cacheCreate);
  const effectiveInputTokens = regularIn + cacheCreate * 1.25 + cacheRead * 0.1;
  return (effectiveInputTokens * rates.input + totalOut * rates.output) / 1_000_000;
}

/**
 * Modular SQLite store for provider sessions, credentials, multi-account pool
 * rotation/cooldowns/quota snapshots, and usage tracking events.
 */
export class AccountPoolStore {
  readonly #db: DatabaseSync;
  readonly #withTransaction: WithTransaction;
  readonly #vault: VaultStore;

  constructor(db: DatabaseSync, withTransaction: WithTransaction, vault: VaultStore) {
    this.#db = db;
    this.#withTransaction = withTransaction;
    this.#vault = vault;
  }

  // ---- Provider Sessions & Credentials ----

  getProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    accountId?: string | null,
  ): string | null {
    if (accountId) {
      const scoped = this.#db
        .prepare(
          "SELECT external_session_id FROM provider_account_sessions WHERE agent_id = ? AND thread_id = ? AND provider_id = ? AND account_id = ?",
        )
        .get(agentId, threadId, providerId, accountId) as { external_session_id: string } | undefined;
      return scoped ? scoped.external_session_id : null;
    }

    const row = this.#db
      .prepare(
        "SELECT external_session_id FROM provider_sessions WHERE agent_id = ? AND thread_id = ? AND provider_id = ?",
      )
      .get(agentId, threadId, providerId) as { external_session_id: string } | undefined;
    return row ? row.external_session_id : null;
  }

  saveProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    externalSessionId: string,
    accountId?: string | null,
  ): void {
    const now = nowIso();
    if (accountId) {
      this.#db
        .prepare(
          `INSERT INTO provider_account_sessions (agent_id, thread_id, provider_id, account_id, external_session_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(agent_id, thread_id, provider_id, account_id)
           DO UPDATE SET external_session_id = excluded.external_session_id, updated_at = excluded.updated_at`,
        )
        .run(agentId, threadId, providerId, accountId, externalSessionId, now);
      return;
    }

    this.#db
      .prepare(
        `INSERT INTO provider_sessions (agent_id, thread_id, provider_id, external_session_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(agent_id, thread_id, provider_id)
         DO UPDATE SET external_session_id = excluded.external_session_id, updated_at = excluded.updated_at`,
      )
      .run(agentId, threadId, providerId, externalSessionId, now);
  }

  clearProviderSession(
    agentId: string,
    threadId: string,
    providerId: string,
    accountId?: string | null,
  ): void {
    if (accountId) {
      this.#db
        .prepare(
          "DELETE FROM provider_account_sessions WHERE agent_id = ? AND thread_id = ? AND provider_id = ? AND account_id = ?",
        )
        .run(agentId, threadId, providerId, accountId);
    }
    this.#db
      .prepare("DELETE FROM provider_sessions WHERE agent_id = ? AND thread_id = ? AND provider_id = ?")
      .run(agentId, threadId, providerId);
  }

  saveProviderCredential(input: ProviderCredentialInput): ProviderCredentialSummary {
    return this.#withTransaction(() => {
      const existing = this.getProviderCredential(input.providerId);
      const apiKey = input.apiKey !== undefined ? input.apiKey.trim() || null : (existing?.apiKey ?? null);
      const baseUrl =
        input.baseUrl !== undefined ? input.baseUrl.trim() || null : (existing?.baseUrl ?? null);
      const defaultModel =
        input.defaultModel !== undefined
          ? input.defaultModel.trim() || null
          : (existing?.defaultModel ?? null);

      this.#db
        .prepare(
          `INSERT INTO provider_credentials (provider_id, api_key, base_url, default_model, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(provider_id) DO UPDATE SET
             api_key = excluded.api_key,
             base_url = excluded.base_url,
             default_model = excluded.default_model,
             updated_at = excluded.updated_at`,
        )
        .run(input.providerId, this.#vault.encryptColumnSecret(apiKey), baseUrl, defaultModel, nowIso());

      const existingAccounts = this.listProviderAccounts(input.providerId);
      if (existingAccounts.length === 0 && (apiKey || baseUrl || defaultModel)) {
        this.createProviderAccount({
          providerId: input.providerId,
          label: "Primary Account",
          authType: apiKey ? "api-key" : baseUrl ? "custom-endpoint" : "local",
          apiKey: apiKey ?? undefined,
          baseUrl: baseUrl ?? undefined,
          defaultModel: defaultModel ?? undefined,
          priority: 0,
          activate: true,
        });
      } else if (existingAccounts.length > 0) {
        const apiKeyAccount = existingAccounts.find((a) => a.authType === "api-key");
        const primary = existingAccounts.find((a) => a.isActive) ?? existingAccounts[0];
        if (apiKey) {
          if (apiKeyAccount) {
            this.#db
              .prepare(
                "UPDATE provider_accounts SET encrypted_api_key = ?, base_url = ?, default_model = ? WHERE id = ?",
              )
              .run(this.#vault.encryptSecret(apiKey), baseUrl, defaultModel, apiKeyAccount.id);
          } else {
            this.createProviderAccount({
              providerId: input.providerId,
              label: "API Key",
              authType: "api-key",
              apiKey,
              baseUrl: baseUrl ?? undefined,
              defaultModel: defaultModel ?? undefined,
              priority: 0,
              activate: primary?.authType !== "subscription",
            });
          }
        } else if (primary && primary.authType !== "subscription") {
          const nextAuthType = baseUrl ? "custom-endpoint" : "local";
          this.#db
            .prepare(
              "UPDATE provider_accounts SET auth_type = ?, base_url = ?, default_model = ? WHERE id = ?",
            )
            .run(nextAuthType, baseUrl, defaultModel, primary.id);
        }
      }

      return {
        providerId: input.providerId,
        hasApiKey: Boolean(apiKey),
        baseUrl,
        defaultModel,
      };
    });
  }

  getProviderCredential(
    providerId: string,
    agentId?: string,
  ): {
    providerId: string;
    apiKey: string | null;
    baseUrl: string | null;
    defaultModel: string | null;
  } | null {
    const row = this.#db
      .prepare(
        "SELECT provider_id, api_key, base_url, default_model FROM provider_credentials WHERE provider_id = ?",
      )
      .get(providerId) as CredentialRow | undefined;
    if (!row) return null;
    return {
      providerId: row.provider_id,
      apiKey: this.#vault.resolveVaultReferenceOrSecret(
        this.#vault.decryptColumnSecret(row.api_key),
        agentId,
      ),
      baseUrl: row.base_url,
      defaultModel: row.default_model,
    };
  }

  listProviderCredentialSummaries(): ProviderCredentialSummary[] {
    const rows = this.#db
      .prepare("SELECT provider_id, api_key, base_url, default_model FROM provider_credentials")
      .all() as unknown as CredentialRow[];
    return rows.map((row) => ({
      providerId: row.provider_id,
      hasApiKey: Boolean(this.#vault.decryptColumnSecret(row.api_key)),
      baseUrl: row.base_url,
      defaultModel: row.default_model,
    }));
  }

  // ---- Multi-Account Pool ----

  listProviderAccounts(providerId?: string): ProviderAccount[] {
    const rows = (providerId
      ? this.#db
          .prepare(
            "SELECT * FROM provider_accounts WHERE provider_id = ? ORDER BY is_active DESC, priority ASC, created_at ASC",
          )
          .all(providerId)
      : this.#db
          .prepare(
            "SELECT * FROM provider_accounts ORDER BY provider_id ASC, is_active DESC, priority ASC, created_at ASC",
          )
          .all()) as unknown as ProviderAccountRow[];

    return rows.map((row) => {
      const source: "sapbot" | "cli-default" = row.source === "cli-default" ? "cli-default" : "sapbot";
      const telemetry = row.profile_dir ? readCliAccountTelemetry(row.provider_id, row.profile_dir) : null;
      const cachedLimits = getCachedAccountUsageLimits(row.provider_id, row.profile_dir);
      const usageLimits =
        cachedLimits && (cachedLimits.windows.length > 0 || !telemetry?.usageLimits?.windows.length)
          ? cachedLimits
          : (telemetry?.usageLimits ?? cachedLimits ?? null);
      const liveSummary =
        usageLimits && usageLimits.windows.length > 0 ? pickPrimaryQuotaSummary(usageLimits) : null;
      return {
        id: row.id,
        providerId: row.provider_id,
        label: row.label,
        email: row.email ?? null,
        plan: row.plan ?? null,
        authType: row.auth_type,
        hasApiKey: Boolean(row.encrypted_api_key),
        profileDir: row.profile_dir ?? null,
        source,
        baseUrl: row.base_url,
        defaultModel: row.default_model,
        isActive: row.is_active === 1,
        priority: row.priority,
        cooldownUntil: row.cooldown_until,
        lastError: row.last_error,
        lastUsedAt: row.last_used_at ?? telemetry?.lastActivityAt ?? null,
        quotaUsedPercent: liveSummary ? liveSummary.quotaUsedPercent : (telemetry?.quotaUsedPercent ?? null),
        quotaWindowMinutes: liveSummary
          ? liveSummary.quotaWindowMinutes
          : (telemetry?.quotaWindowMinutes ?? null),
        quotaResetsAt: liveSummary ? liveSummary.quotaResetsAt : (telemetry?.quotaResetsAt ?? null),
        usageLimits,
        cliInputTokens: telemetry?.cliInputTokens ?? 0,
        cliOutputTokens: telemetry?.cliOutputTokens ?? 0,
        cliSessions: telemetry?.cliSessions ?? 0,
        createdAt: row.created_at,
      };
    });
  }

  getProviderAccountStats(providerId: string): {
    count: number;
    activeId: string | null;
    activeEmail: string | null;
    activeLabel: string | null;
  } {
    const accounts = this.listProviderAccounts(providerId);
    const active = accounts.find((a) => a.isActive) ?? accounts[0] ?? null;
    return {
      count: accounts.length,
      activeId: active?.id ?? null,
      activeEmail: active?.email ?? null,
      activeLabel: active?.label ?? null,
    };
  }

  createProviderAccount(input: CreateProviderAccountInput): ProviderAccount {
    const id = randomUUID();
    const now = nowIso();
    const existing = this.listProviderAccounts(input.providerId);
    const shouldActivate = input.activate || existing.length === 0;
    const encryptedKey = input.apiKey?.trim() ? this.#vault.encryptSecret(input.apiKey.trim()) : null;
    const baseUrl = input.baseUrl?.trim() || null;
    const defaultModel = input.defaultModel?.trim() || null;
    const email = input.email?.trim() || null;
    const plan = input.plan?.trim() || null;
    const profileDir = input.profileDir?.trim() || null;
    const source = input.source ?? "sapbot";

    this.#withTransaction(() => {
      if (shouldActivate) {
        this.#db
          .prepare("UPDATE provider_accounts SET is_active = 0 WHERE provider_id = ?")
          .run(input.providerId);
      }
      this.#db
        .prepare(
          `INSERT INTO provider_accounts (
            id, provider_id, label, email, plan, auth_type, encrypted_api_key, profile_dir, source,
            base_url, default_model, is_active, priority, cooldown_until, last_error, last_used_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
        )
        .run(
          id,
          input.providerId,
          input.label,
          email,
          plan,
          input.authType,
          encryptedKey,
          profileDir,
          source,
          baseUrl,
          defaultModel,
          shouldActivate ? 1 : 0,
          input.priority ?? 0,
          now,
        );
      if (shouldActivate) {
        const existingCred = this.getProviderCredential(input.providerId);
        const credBaseUrl =
          input.authType === "subscription" && baseUrl === null ? (existingCred?.baseUrl ?? null) : baseUrl;
        const credDefaultModel =
          input.authType === "subscription" && defaultModel === null
            ? (existingCred?.defaultModel ?? null)
            : defaultModel;
        this.#db
          .prepare(
            `INSERT INTO provider_credentials (provider_id, api_key, base_url, default_model, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(provider_id) DO UPDATE SET
               api_key = excluded.api_key,
               base_url = excluded.base_url,
               default_model = excluded.default_model,
               updated_at = excluded.updated_at`,
          )
          .run(
            input.providerId,
            this.#vault.encryptColumnSecret(input.apiKey?.trim() || null),
            credBaseUrl,
            credDefaultModel,
            now,
          );
      }
    });

    const created = this.listProviderAccounts(input.providerId).find((a) => a.id === id);
    if (!created) throw new Error("Failed to create provider account.");
    return created;
  }

  upsertDiscoveredProviderAccount(discovered: DiscoveredCliAccount): ProviderAccount {
    const existing = this.listProviderAccounts(discovered.providerId);
    const resolvedDir = resolve(discovered.profileDir);
    const normEmail = discovered.email?.trim().toLowerCase() ?? null;

    const matched =
      existing.find((acc) => acc.profileDir && resolve(acc.profileDir) === resolvedDir) ??
      (normEmail ? existing.find((acc) => acc.email?.trim().toLowerCase() === normEmail) : undefined) ??
      existing.find(
        (acc) => acc.authType === "subscription" && !acc.profileDir && !acc.email && !acc.hasApiKey,
      );

    if (matched) {
      const nextEmail = discovered.email ?? matched.email;
      const nextPlan = discovered.plan ?? matched.plan;
      const nextProfileDir = matched.profileDir ? resolve(matched.profileDir) : resolvedDir;
      const isGenericLabel =
        matched.label === "Primary Account" ||
        matched.label.endsWith(" Account") ||
        (matched.email && matched.label === matched.email);
      const nextLabel =
        isGenericLabel && (discovered.email || discovered.label)
          ? (discovered.email ?? discovered.label)
          : matched.label;
      const nextSource = matched.source === "sapbot" ? discovered.source : matched.source;

      this.#db
        .prepare(
          `UPDATE provider_accounts
           SET label = ?, email = ?, plan = ?, profile_dir = ?, source = ?
           WHERE id = ?`,
        )
        .run(nextLabel, nextEmail, nextPlan, nextProfileDir, nextSource, matched.id);

      return this.listProviderAccounts(discovered.providerId).find((a) => a.id === matched.id) ?? matched;
    }

    return this.createProviderAccount({
      providerId: discovered.providerId,
      label: discovered.label,
      email: discovered.email ?? undefined,
      plan: discovered.plan ?? undefined,
      authType: "subscription",
      profileDir: resolvedDir,
      source: discovered.source,
      priority: existing.length,
      activate: existing.length === 0,
    });
  }

  #activateProviderAccountInTxn(accountId: string): string | null {
    const row = this.#db.prepare("SELECT * FROM provider_accounts WHERE id = ?").get(accountId) as
      | {
          id: string;
          provider_id: string;
          auth_type: string;
          encrypted_api_key: string | null;
          base_url: string | null;
          default_model: string | null;
        }
      | undefined;
    if (!row) return null;

    const now = nowIso();
    const decryptedKey = row.encrypted_api_key ? this.#vault.tryDecryptSecret(row.encrypted_api_key) : null;
    const existingCred = this.getProviderCredential(row.provider_id);
    const effectiveBaseUrl =
      row.auth_type === "subscription" && row.base_url === null
        ? (existingCred?.baseUrl ?? null)
        : row.base_url;
    const effectiveDefaultModel =
      row.auth_type === "subscription" && row.default_model === null
        ? (existingCred?.defaultModel ?? null)
        : row.default_model;

    this.#db.prepare("UPDATE provider_accounts SET is_active = 0 WHERE provider_id = ?").run(row.provider_id);
    this.#db
      .prepare(
        "UPDATE provider_accounts SET is_active = 1, cooldown_until = NULL, last_error = NULL WHERE id = ?",
      )
      .run(accountId);
    this.#db
      .prepare(
        `INSERT INTO provider_credentials (provider_id, api_key, base_url, default_model, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(provider_id) DO UPDATE SET
           api_key = excluded.api_key,
           base_url = excluded.base_url,
           default_model = excluded.default_model,
           updated_at = excluded.updated_at`,
      )
      .run(
        row.provider_id,
        this.#vault.encryptColumnSecret(decryptedKey),
        effectiveBaseUrl,
        effectiveDefaultModel,
        now,
      );
    return row.provider_id;
  }

  activateProviderAccount(accountId: string): ProviderAccount | null {
    const providerId = this.#withTransaction(() => this.#activateProviderAccountInTxn(accountId));
    if (!providerId) return null;
    return this.listProviderAccounts(providerId).find((a) => a.id === accountId) ?? null;
  }

  clearProviderApiKey(providerId: string): void {
    this.#withTransaction(() => {
      this.#db
        .prepare("UPDATE provider_credentials SET api_key = NULL, updated_at = ? WHERE provider_id = ?")
        .run(nowIso(), providerId);
      this.#db
        .prepare(
          "UPDATE provider_accounts SET encrypted_api_key = NULL WHERE provider_id = ? AND encrypted_api_key IS NOT NULL",
        )
        .run(providerId);
      this.#db
        .prepare(
          "DELETE FROM provider_account_sessions WHERE account_id IN (SELECT id FROM provider_accounts WHERE provider_id = ? AND auth_type = 'api-key')",
        )
        .run(providerId);
      this.#db
        .prepare("DELETE FROM provider_accounts WHERE provider_id = ? AND auth_type = 'api-key'")
        .run(providerId);
    });
  }

  deleteProviderAccount(accountId: string): boolean {
    return this.#withTransaction(() => {
      const row = this.#db
        .prepare("SELECT id, provider_id, is_active FROM provider_accounts WHERE id = ?")
        .get(accountId) as { id: string; provider_id: string; is_active: number } | undefined;
      if (!row) {
        return false;
      }
      this.#db.prepare("DELETE FROM provider_account_sessions WHERE account_id = ?").run(accountId);
      const res = this.#db.prepare("DELETE FROM provider_accounts WHERE id = ?").run(accountId);
      if (res.changes > 0 && row.is_active === 1) {
        const next = this.listProviderAccounts(row.provider_id)[0];
        if (next) {
          this.#activateProviderAccountInTxn(next.id);
        } else {
          this.#db
            .prepare("UPDATE provider_credentials SET api_key = NULL, updated_at = ? WHERE provider_id = ?")
            .run(nowIso(), row.provider_id);
        }
      }
      return res.changes > 0;
    });
  }

  pickAvailableAccount(
    providerId: string,
    preferredAccountId?: string | null,
    agentId?: string,
    poolStrategy: ProviderPoolStrategy = "failover",
  ): {
    accountId: string | null;
    label: string | null;
    email: string | null;
    authType: "api-key" | "subscription" | "custom-endpoint" | "local" | null;
    profileDir: string | null;
    apiKey: string | null;
    baseUrl: string | null;
    defaultModel: string | null;
    allAccountsLimited: boolean;
    nextResetAt: string | null;
    selectionReason: AccountSelectionReason;
    skippedAccountCount: number;
  } {
    const now = nowIso();
    const pref = preferredAccountId?.trim() || null;
    const rows = this.#db
      .prepare(
        `SELECT * FROM provider_accounts
         WHERE provider_id = ?
         ORDER BY
           is_active DESC,
           priority ASC,
           created_at ASC`,
      )
      .all(providerId) as unknown as Array<{
      id: string;
      label: string;
      email: string | null;
      auth_type: "api-key" | "subscription" | "custom-endpoint" | "local";
      profile_dir: string | null;
      encrypted_api_key: string | null;
      base_url: string | null;
      default_model: string | null;
      cooldown_until: string | null;
      last_used_at: string | null;
      is_active: number;
      priority: number;
      created_at: string;
    }>;

    const accountsById = new Map(
      this.listProviderAccounts(providerId).map((account) => [account.id, account]),
    );
    const scored = rows.map((row, idx) => {
      const snapshot = accountsById.get(row.id);
      const quotaResetPassed = Boolean(snapshot?.quotaResetsAt && snapshot.quotaResetsAt <= now);
      const inCooldown = Boolean(row.cooldown_until && row.cooldown_until > now);
      const nearQuotaLimit = Boolean(
        snapshot?.quotaUsedPercent != null && snapshot.quotaUsedPercent >= 95 && !quotaResetPassed,
      );
      const profileDirInvalid = Boolean(
        row.auth_type === "subscription" &&
          !row.encrypted_api_key &&
          row.profile_dir &&
          (!existsSync(row.profile_dir) ||
            !extractAccountIdentityFromDir(providerId, row.profile_dir).signedIn),
      );
      const resetCandidates = [
        inCooldown ? row.cooldown_until : null,
        nearQuotaLimit ? (snapshot?.quotaResetsAt ?? null) : null,
      ].filter((ts): ts is string => typeof ts === "string" && ts > now);
      const resetAt = resetCandidates.sort()[0] ?? null;
      const tier = profileDirInvalid
        ? inCooldown || nearQuotaLimit
          ? 4
          : 3
        : inCooldown || nearQuotaLimit
          ? 2
          : 0;
      return {
        row,
        idx,
        tier,
        healthy: tier === 0,
        rateLimited: inCooldown || nearQuotaLimit,
        inCooldown,
        nearQuotaLimit,
        isPreferred: Boolean(pref && row.id === pref),
        lastUsedMs: row.last_used_at ? Date.parse(row.last_used_at) || 0 : 0,
        resetAt,
      };
    });

    const usable = scored.filter((entry) => entry.tier < 3);
    const allAccountsLimited = usable.length > 0 && usable.every((entry) => entry.rateLimited);
    const earliestResetAt =
      usable
        .map((s) => s.resetAt)
        .filter((ts): ts is string => typeof ts === "string")
        .sort()[0] ?? null;
    const skippedAccountCount = scored.filter((entry) => !entry.healthy).length;
    const nextResetAt = allAccountsLimited || skippedAccountCount > 0 ? earliestResetAt : null;

    scored.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
      if (poolStrategy === "round-robin" && a.lastUsedMs !== b.lastUsedMs) {
        return a.lastUsedMs - b.lastUsedMs;
      }
      return a.idx - b.idx;
    });

    const chosenEntry = scored[0];
    const chosen = chosenEntry?.row;
    if (chosen && chosenEntry) {
      let selectionReason: AccountSelectionReason;
      if (allAccountsLimited || !chosenEntry.healthy) {
        selectionReason = "fallback-limited";
      } else if (chosenEntry.isPreferred) {
        selectionReason = "preferred-healthy";
      } else {
        const prefEntry = pref ? scored.find((e) => e.isPreferred) : undefined;
        if (prefEntry && !prefEntry.healthy) {
          selectionReason = prefEntry.nearQuotaLimit ? "quota-failover" : "cooldown-failover";
        } else if (poolStrategy === "round-robin") {
          selectionReason = "round-robin";
        } else {
          const skippedAhead = scored.filter((e) => e.idx < chosenEntry.idx && !e.healthy);
          if (skippedAhead.length > 0) {
            selectionReason = skippedAhead.some((e) => e.nearQuotaLimit)
              ? "quota-failover"
              : "cooldown-failover";
          } else {
            selectionReason = "active-healthy";
          }
        }
      }
      return {
        accountId: chosen.id,
        label: chosen.label,
        email: chosen.email ?? null,
        authType: chosen.auth_type,
        profileDir: chosen.profile_dir ?? null,
        apiKey: chosen.encrypted_api_key
          ? this.#vault.resolveVaultReferenceOrSecret(
              this.#vault.tryDecryptSecret(chosen.encrypted_api_key),
              agentId,
            )
          : null,
        baseUrl: chosen.base_url,
        defaultModel: chosen.default_model,
        allAccountsLimited,
        nextResetAt,
        selectionReason,
        skippedAccountCount,
      };
    }

    const legacy = this.getProviderCredential(providerId, agentId);
    return {
      accountId: null,
      label: legacy ? "Default" : null,
      email: null,
      authType: null,
      profileDir: null,
      apiKey: legacy?.apiKey ?? null,
      baseUrl: legacy?.baseUrl ?? null,
      defaultModel: legacy?.defaultModel ?? null,
      allAccountsLimited: false,
      nextResetAt: null,
      selectionReason: legacy ? "legacy-credential" : "none",
      skippedAccountCount: 0,
    };
  }

  touchProviderAccountLastUsed(accountId: string): void {
    this.#db.prepare("UPDATE provider_accounts SET last_used_at = ? WHERE id = ?").run(nowIso(), accountId);
  }

  markProviderAccountUsed(accountId: string): void {
    this.#db
      .prepare(
        "UPDATE provider_accounts SET last_used_at = ?, cooldown_until = NULL, last_error = NULL WHERE id = ?",
      )
      .run(nowIso(), accountId);
  }

  markProviderAccountRateLimited(accountId: string, cooldownSeconds: number, errorMessage: string): void {
    const until = new Date(Date.now() + cooldownSeconds * 1000).toISOString();
    this.#db
      .prepare("UPDATE provider_accounts SET cooldown_until = ?, last_error = ? WHERE id = ?")
      .run(until, errorMessage.slice(0, 400), accountId);
  }

  // ---- Usage Tracking & Cost Estimates ----

  recordUsageEvent(params: {
    agentId: string;
    agentName: string;
    threadId: string;
    providerId: string;
    accountId?: string | null;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    durationMs: number;
    queueMs?: number;
    llmMs?: number;
    toolMs?: number;
    projectId?: string | null;
    workflowId?: string | null;
  }): UsageRecord {
    const id = randomUUID();
    const createdAt = nowIso();
    const accountRow = params.accountId
      ? (this.#db.prepare("SELECT auth_type FROM provider_accounts WHERE id = ?").get(params.accountId) as
          | { auth_type?: "api-key" | "subscription" | "custom-endpoint" | "local" }
          | undefined)
      : undefined;
    const estimatedCostUsd = estimateModelCostUsd(
      params.providerId,
      params.model,
      params.inputTokens,
      params.outputTokens,
      accountRow?.auth_type ?? null,
      params.cacheReadTokens || params.cacheCreationTokens
        ? {
            cacheReadTokens: params.cacheReadTokens,
            cacheCreationTokens: params.cacheCreationTokens,
          }
        : null,
    );
    const normPhaseMs = (val: number | undefined): number | null =>
      typeof val === "number" && Number.isFinite(val) ? Math.max(0, Math.round(val)) : null;
    const queueMs = normPhaseMs(params.queueMs);
    const llmMs = normPhaseMs(params.llmMs);
    const toolMs = normPhaseMs(params.toolMs);
    const projectId = params.projectId?.trim() || null;
    const workflowId = params.workflowId?.trim() || null;
    this.#db
      .prepare(
        `INSERT INTO usage_events (
          id, agent_id, agent_name, thread_id, provider_id, account_id, model,
          input_tokens, output_tokens, estimated_cost_usd, duration_ms, queue_ms, llm_ms, tool_ms,
          project_id, workflow_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.agentId,
        params.agentName,
        params.threadId,
        params.providerId,
        params.accountId ?? null,
        params.model,
        Math.max(0, Math.round(params.inputTokens)),
        Math.max(0, Math.round(params.outputTokens)),
        estimatedCostUsd,
        Math.max(0, Math.round(params.durationMs)),
        queueMs,
        llmMs,
        toolMs,
        projectId,
        workflowId,
        createdAt,
      );
    return {
      id,
      agentId: params.agentId,
      agentName: params.agentName,
      threadId: params.threadId,
      providerId: params.providerId,
      accountId: params.accountId ?? null,
      model: params.model,
      inputTokens: Math.max(0, Math.round(params.inputTokens)),
      outputTokens: Math.max(0, Math.round(params.outputTokens)),
      estimatedCostUsd,
      durationMs: Math.max(0, Math.round(params.durationMs)),
      ...(queueMs !== null ? { queueMs } : {}),
      ...(llmMs !== null ? { llmMs } : {}),
      ...(toolMs !== null ? { toolMs } : {}),
      ...(projectId ? { projectId } : {}),
      ...(workflowId ? { workflowId } : {}),
      createdAt,
    };
  }

  getDailySpendSnapshot(nowMs = Date.now()): {
    periodDay: string;
    dayStartIso: string;
    serverSpentUsd: number;
    byAgentUsd: Record<string, number>;
  } {
    const dt = new Date(nowMs);
    const periodDay = dt.toISOString().slice(0, 10);
    const dayStartIso = `${periodDay}T00:00:00.000Z`;
    const rows = this.#db
      .prepare(
        `SELECT agent_id, COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd
         FROM usage_events
         WHERE created_at >= ?
         GROUP BY agent_id`,
      )
      .all(dayStartIso) as Array<{ agent_id: string; cost_usd: number }>;
    const byAgentUsd: Record<string, number> = {};
    let serverSpentUsd = 0;
    for (const row of rows) {
      const val = Number(row.cost_usd.toFixed(6));
      byAgentUsd[row.agent_id] = val;
      serverSpentUsd += val;
    }
    return {
      periodDay,
      dayStartIso,
      serverSpentUsd: Number(serverSpentUsd.toFixed(6)),
      byAgentUsd,
    };
  }

  getProjectSpendMap(): Record<string, number> {
    const rows = this.#db
      .prepare(
        `SELECT project_id, COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd
         FROM usage_events
         WHERE project_id IS NOT NULL AND project_id != ''
         GROUP BY project_id`,
      )
      .all() as Array<{ project_id: string; cost_usd: number }>;
    const map: Record<string, number> = {};
    for (const row of rows) {
      map[row.project_id] = Number(row.cost_usd.toFixed(6));
    }
    return map;
  }

  getWorkflowSpendMap(): Record<string, number> {
    const rows = this.#db
      .prepare(
        `SELECT workflow_id, COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd
         FROM usage_events
         WHERE workflow_id IS NOT NULL AND workflow_id != ''
         GROUP BY workflow_id`,
      )
      .all() as Array<{ workflow_id: string; cost_usd: number }>;
    const map: Record<string, number> = {};
    for (const row of rows) {
      map[row.workflow_id] = Number(row.cost_usd.toFixed(6));
    }
    return map;
  }

  getMonthlySpendSnapshot(nowMs = Date.now()): {
    periodMonth: string;
    monthStartIso: string;
    serverSpentUsd: number;
    byAgentUsd: Record<string, number>;
  } {
    const dt = new Date(nowMs);
    const periodMonth = dt.toISOString().slice(0, 7);
    const monthStartIso = `${periodMonth}-01T00:00:00.000Z`;
    const rows = this.#db
      .prepare(
        `SELECT agent_id, COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd
         FROM usage_events
         WHERE created_at >= ?
         GROUP BY agent_id`,
      )
      .all(monthStartIso) as Array<{ agent_id: string; cost_usd: number }>;
    const byAgentUsd: Record<string, number> = {};
    let serverSpentUsd = 0;
    for (const row of rows) {
      const val = Number(row.cost_usd.toFixed(6));
      byAgentUsd[row.agent_id] = val;
      serverSpentUsd += val;
    }
    return {
      periodMonth,
      monthStartIso,
      serverSpentUsd: Number(serverSpentUsd.toFixed(6)),
      byAgentUsd,
    };
  }

  getUsageSummary(days = 30): UsageSummary {
    const safeDays = Number.isFinite(days) && days > 0 ? Math.min(3650, days) : 30;
    const cutoff = new Date(Date.now() - safeDays * 86_400_000).toISOString();
    const totals = this.#db
      .prepare(
        `SELECT
          COALESCE(SUM(input_tokens), 0) AS input_tokens,
          COALESCE(SUM(output_tokens), 0) AS output_tokens,
          COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
          COUNT(*) AS turns
         FROM usage_events WHERE created_at >= ?`,
      )
      .get(cutoff) as {
      input_tokens: number;
      output_tokens: number;
      cost_usd: number;
      turns: number;
    };

    const byProvider = (
      this.#db
        .prepare(
          `SELECT provider_id,
             COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events WHERE created_at >= ?
           GROUP BY provider_id ORDER BY cost_usd DESC, input_tokens DESC`,
        )
        .all(cutoff) as Array<{
        provider_id: string;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      providerId: r.provider_id,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
    }));

    const byAgent = (
      this.#db
        .prepare(
          `SELECT agent_id, MAX(agent_name) AS agent_name,
             COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events WHERE created_at >= ?
           GROUP BY agent_id ORDER BY cost_usd DESC, input_tokens DESC`,
        )
        .all(cutoff) as Array<{
        agent_id: string;
        agent_name: string;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      agentId: r.agent_id,
      agentName: r.agent_name,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
    }));

    const recentDaily = (
      this.#db
        .prepare(
          `SELECT substr(created_at, 1, 10) AS date,
             COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events WHERE created_at >= ?
           GROUP BY substr(created_at, 1, 10) ORDER BY date ASC`,
        )
        .all(cutoff) as Array<{
        date: string;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      date: r.date,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
    }));

    const recentRecords = (
      this.#db
        .prepare("SELECT * FROM usage_events WHERE created_at >= ? ORDER BY created_at DESC LIMIT 40")
        .all(cutoff) as unknown as Array<{
        id: string;
        agent_id: string;
        agent_name: string;
        thread_id: string;
        provider_id: string;
        account_id: string | null;
        model: string;
        input_tokens: number;
        output_tokens: number;
        estimated_cost_usd: number;
        duration_ms: number;
        queue_ms: number | null;
        llm_ms: number | null;
        tool_ms: number | null;
        project_id?: string | null;
        workflow_id?: string | null;
        created_at: string;
      }>
    ).map((r) => ({
      id: r.id,
      agentId: r.agent_id,
      agentName: r.agent_name,
      threadId: r.thread_id,
      providerId: r.provider_id,
      accountId: r.account_id,
      model: r.model,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      estimatedCostUsd: Number(r.estimated_cost_usd.toFixed(6)),
      durationMs: r.duration_ms,
      ...(typeof r.queue_ms === "number" ? { queueMs: r.queue_ms } : {}),
      ...(typeof r.llm_ms === "number" ? { llmMs: r.llm_ms } : {}),
      ...(typeof r.tool_ms === "number" ? { toolMs: r.tool_ms } : {}),
      ...(r.project_id ? { projectId: r.project_id } : {}),
      ...(r.workflow_id ? { workflowId: r.workflow_id } : {}),
      createdAt: r.created_at,
    }));

    const byModel = (
      this.#db
        .prepare(
          `SELECT provider_id, model,
             COALESCE(SUM(input_tokens), 0) AS input_tokens,
             COALESCE(SUM(output_tokens), 0) AS output_tokens,
             COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events WHERE created_at >= ?
           GROUP BY provider_id, model ORDER BY cost_usd DESC, input_tokens DESC`,
        )
        .all(cutoff) as Array<{
        provider_id: string;
        model: string;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      providerId: r.provider_id,
      model: r.model,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
    }));

    const byProject = (
      this.#db
        .prepare(
          `SELECT u.project_id,
             COALESCE(p.name, u.project_id) AS project_name,
             COALESCE(p.budget_usd, 0) AS budget_usd,
             COALESCE(SUM(u.input_tokens), 0) AS input_tokens,
             COALESCE(SUM(u.output_tokens), 0) AS output_tokens,
             COALESCE(SUM(u.estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events u
           LEFT JOIN projects p ON p.id = u.project_id
           WHERE u.created_at >= ? AND u.project_id IS NOT NULL AND u.project_id != ''
           GROUP BY u.project_id ORDER BY cost_usd DESC, input_tokens DESC`,
        )
        .all(cutoff) as Array<{
        project_id: string;
        project_name: string;
        budget_usd: number;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      projectId: r.project_id,
      projectName: r.project_name,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
      budgetUsd: Number(r.budget_usd ?? 0),
    }));

    const byWorkflow = (
      this.#db
        .prepare(
          `SELECT u.workflow_id,
             COALESCE(w.name, u.workflow_id) AS workflow_name,
             COALESCE(w.budget_usd, 0) AS budget_usd,
             COALESCE(SUM(u.input_tokens), 0) AS input_tokens,
             COALESCE(SUM(u.output_tokens), 0) AS output_tokens,
             COALESCE(SUM(u.estimated_cost_usd), 0) AS cost_usd,
             COUNT(*) AS turns
           FROM usage_events u
           LEFT JOIN workflows w ON w.id = u.workflow_id
           WHERE u.created_at >= ? AND u.workflow_id IS NOT NULL AND u.workflow_id != ''
           GROUP BY u.workflow_id ORDER BY cost_usd DESC, input_tokens DESC`,
        )
        .all(cutoff) as Array<{
        workflow_id: string;
        workflow_name: string;
        budget_usd: number;
        input_tokens: number;
        output_tokens: number;
        cost_usd: number;
        turns: number;
      }>
    ).map((r) => ({
      workflowId: r.workflow_id,
      workflowName: r.workflow_name,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      costUsd: Number(r.cost_usd.toFixed(6)),
      turns: r.turns,
      budgetUsd: Number(r.budget_usd ?? 0),
    }));

    const accountUsageRows = this.#db
      .prepare(
        `SELECT COALESCE(account_id, '') AS account_id, provider_id,
           COALESCE(SUM(input_tokens), 0) AS input_tokens,
           COALESCE(SUM(output_tokens), 0) AS output_tokens,
           COALESCE(SUM(estimated_cost_usd), 0) AS cost_usd,
           COUNT(*) AS turns,
           MAX(created_at) AS last_used_at
         FROM usage_events
         WHERE created_at >= ?
         GROUP BY COALESCE(account_id, ''), provider_id`,
      )
      .all(cutoff) as Array<{
      account_id: string;
      provider_id: string;
      input_tokens: number;
      output_tokens: number;
      cost_usd: number;
      turns: number;
      last_used_at: string | null;
    }>;

    const allAccounts = this.listProviderAccounts();
    const accountsById = new Map(allAccounts.map((acc) => [acc.id, acc]));
    const usageByAccountId = new Map<
      string,
      {
        inputTokens: number;
        outputTokens: number;
        costUsd: number;
        turns: number;
        lastUsedAt: string | null;
      }
    >();
    const unlinkedProviderRows: typeof accountUsageRows = [];

    for (const row of accountUsageRows) {
      if (row.account_id && accountsById.has(row.account_id)) {
        usageByAccountId.set(row.account_id, {
          inputTokens: row.input_tokens,
          outputTokens: row.output_tokens,
          costUsd: row.cost_usd,
          turns: row.turns,
          lastUsedAt: row.last_used_at,
        });
      } else if (row.turns > 0) {
        unlinkedProviderRows.push(row);
      }
    }

    const byAccount: UsageSummary["byAccount"] = allAccounts.map((acc) => {
      const ev = usageByAccountId.get(acc.id);
      return {
        accountId: acc.id,
        providerId: acc.providerId,
        label: acc.label,
        email: acc.email,
        plan: acc.plan,
        authType: acc.authType,
        inputTokens: ev?.inputTokens ?? 0,
        outputTokens: ev?.outputTokens ?? 0,
        costUsd: Number((ev?.costUsd ?? 0).toFixed(6)),
        turns: ev?.turns ?? 0,
        cliInputTokens: acc.cliInputTokens,
        cliOutputTokens: acc.cliOutputTokens,
        cliSessions: acc.cliSessions,
        quotaUsedPercent: acc.quotaUsedPercent,
        quotaWindowMinutes: acc.quotaWindowMinutes,
        quotaResetsAt: acc.quotaResetsAt,
        usageLimits: acc.usageLimits ?? null,
        isActive: acc.isActive,
        lastUsedAt: ev?.lastUsedAt ?? acc.lastUsedAt,
      };
    });

    for (const row of unlinkedProviderRows) {
      byAccount.push({
        accountId: row.account_id || `default:${row.provider_id}`,
        providerId: row.provider_id,
        label: row.account_id ? row.account_id : `${row.provider_id} (Default)`,
        email: null,
        plan: null,
        authType: "api-key",
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        costUsd: Number(row.cost_usd.toFixed(6)),
        turns: row.turns,
        cliInputTokens: 0,
        cliOutputTokens: 0,
        cliSessions: 0,
        quotaUsedPercent: null,
        quotaWindowMinutes: null,
        quotaResetsAt: null,
        usageLimits: null,
        isActive: false,
        lastUsedAt: row.last_used_at,
      });
    }

    byAccount.sort(
      (a, b) =>
        b.costUsd - a.costUsd ||
        b.inputTokens + b.cliInputTokens - (a.inputTokens + a.cliInputTokens) ||
        b.outputTokens + b.cliOutputTokens - (a.outputTokens + a.cliOutputTokens),
    );

    return {
      totalInputTokens: totals.input_tokens,
      totalOutputTokens: totals.output_tokens,
      totalTokens: totals.input_tokens + totals.output_tokens,
      totalCostUsd: Number(totals.cost_usd.toFixed(6)),
      totalTurns: totals.turns,
      byProvider,
      byAgent,
      byAccount,
      byModel,
      byProject,
      byWorkflow,
      recentDaily,
      recentRecords,
    };
  }

  exportUsageEvents(days = 30, format: UsageExportFormat = "csv"): UsageExportResult {
    const safeDays = Number.isFinite(days) && days > 0 ? Math.min(3650, days) : 30;
    const cutoff = new Date(Date.now() - safeDays * 86_400_000).toISOString();
    const rows = this.#db
      .prepare("SELECT * FROM usage_events WHERE created_at >= ? ORDER BY created_at DESC LIMIT 10000")
      .all(cutoff) as unknown as Array<{
      id: string;
      agent_id: string;
      agent_name: string;
      thread_id: string;
      provider_id: string;
      account_id: string | null;
      model: string;
      input_tokens: number;
      output_tokens: number;
      estimated_cost_usd: number;
      duration_ms: number;
      queue_ms: number | null;
      llm_ms: number | null;
      tool_ms: number | null;
      project_id?: string | null;
      workflow_id?: string | null;
      created_at: string;
    }>;

    const stamp = new Date().toISOString().slice(0, 10);
    if (format === "json") {
      const records = rows.map((r) => ({
        id: r.id,
        createdAt: r.created_at,
        agentId: r.agent_id,
        agentName: r.agent_name,
        threadId: r.thread_id,
        providerId: r.provider_id,
        accountId: r.account_id,
        model: r.model,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        totalTokens: r.input_tokens + r.output_tokens,
        estimatedCostUsd: Number(r.estimated_cost_usd.toFixed(6)),
        durationMs: r.duration_ms,
        queueMs: r.queue_ms,
        llmMs: r.llm_ms,
        toolMs: r.tool_ms,
        projectId: r.project_id ?? null,
        workflowId: r.workflow_id ?? null,
      }));
      return {
        filename: `sapbot-usage-${safeDays}d-${stamp}.json`,
        contentType: "application/json; charset=utf-8",
        content: JSON.stringify(
          { exportedAt: new Date().toISOString(), days: safeDays, count: records.length, records },
          null,
          2,
        ),
        recordCount: records.length,
      };
    }

    const csvCell = (raw: string | number | null | undefined): string => {
      if (raw === null || raw === undefined) return "";
      let s = String(raw);
      if (/^[=+\-@\t\r]/.test(s)) {
        s = `'${s}`;
      }
      if (/[",\r\n]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const headers = [
      "created_at",
      "agent_name",
      "agent_id",
      "provider_id",
      "model",
      "input_tokens",
      "output_tokens",
      "total_tokens",
      "estimated_cost_usd",
      "duration_ms",
      "project_id",
      "workflow_id",
      "thread_id",
    ];
    const lines = [headers.join(",")];
    for (const r of rows) {
      lines.push(
        [
          csvCell(r.created_at),
          csvCell(r.agent_name),
          csvCell(r.agent_id),
          csvCell(r.provider_id),
          csvCell(r.model),
          csvCell(r.input_tokens),
          csvCell(r.output_tokens),
          csvCell(r.input_tokens + r.output_tokens),
          csvCell(Number(r.estimated_cost_usd.toFixed(6))),
          csvCell(r.duration_ms),
          csvCell(r.project_id ?? ""),
          csvCell(r.workflow_id ?? ""),
          csvCell(r.thread_id),
        ].join(","),
      );
    }

    return {
      filename: `sapbot-usage-${safeDays}d-${stamp}.csv`,
      contentType: "text/csv; charset=utf-8",
      content: lines.join("\n"),
      recordCount: rows.length,
    };
  }

  clearUsageEvents(): void {
    this.#db.prepare("DELETE FROM usage_events").run();
  }
}
