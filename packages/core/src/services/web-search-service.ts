import type { ServerSettings, WebSearchFallbackPolicy, WebSearchProvider } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import { stripUnsafeInvisibleUnicode } from "../tools/external-content-guard.js";
import { safePublicFetch } from "../tools/network-security.js";
import { redactSecretsFromText, registerRuntimeSecretValues } from "../tools/secret-redaction.js";
import { isVaultItemAllowedForAgent } from "../tools/tool-security.js";
import { extractTextFromPdfBuffer } from "./pdf-text-extractor.js";

export type ConcreteWebSearchProvider = Exclude<WebSearchProvider, "auto">;

export const MAX_DEEP_RESEARCH_QUERIES = 5;

export type WebSearchFailureKind =
  | "misconfigured"
  | "auth_error"
  | "rate_limited"
  | "challenge"
  | "markup_changed"
  | "timeout"
  | "aborted"
  | "http_error"
  | "network_error";

export interface WebSearchAttemptRecord {
  provider: ConcreteWebSearchProvider;
  outcome: "ok" | "empty" | "failed";
  httpStatus?: number;
  failureKind?: WebSearchFailureKind;
  reason?: string;
}

export class WebSearchError extends Error {
  readonly kind: WebSearchFailureKind;
  readonly provider: ConcreteWebSearchProvider;
  readonly httpStatus?: number;
  readonly attempts: WebSearchAttemptRecord[];
  readonly fallbackBlocked: boolean;

  constructor(options: {
    message: string;
    kind: WebSearchFailureKind;
    provider: ConcreteWebSearchProvider;
    httpStatus?: number;
    attempts?: WebSearchAttemptRecord[];
    fallbackBlocked?: boolean;
  }) {
    super(options.message);
    this.name = "WebSearchError";
    this.kind = options.kind;
    this.provider = options.provider;
    this.httpStatus = options.httpStatus;
    this.attempts = options.attempts ?? [];
    this.fallbackBlocked = Boolean(options.fallbackBlocked);
  }
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
  score?: number;
}

export interface WebSearchProviderHealth {
  provider: ConcreteWebSearchProvider;
  configured: boolean;
}

export interface WebSearchResponse {
  query: string;
  providerUsed: ConcreteWebSearchProvider;
  status: "ok" | "empty";
  fallbackPolicy: WebSearchFallbackPolicy;
  attempts: WebSearchAttemptRecord[];
  fallbackFrom?: string;
  answer?: string;
  results: WebSearchResultItem[];
  providerHealth: WebSearchProviderHealth[];
  conclusionAllowed: boolean;
  hint?: string;
}

export interface WebSearchFetchResult {
  response: Response;
  finalUrl: string | URL;
}

export type PublicFetchFn = (
  rawUrl: string,
  options?: {
    allowHttp?: boolean;
    resolveDns?: boolean;
    maxRedirects?: number;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<WebSearchFetchResult>;

export interface WebSearchRuntimeDeps {
  db?: Pick<SapBotDatabase, "listVaultItems" | "getVaultSecret" | "getProviderCredential">;
  serverSettings?: Partial<
    Pick<
      ServerSettings,
      "webSearchProvider" | "webSearchFallbackPolicy" | "webSearchSearxngUrl" | "webSearchVaultItemId"
    >
  >;
  agentId?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: PublicFetchFn;
  localFetchFn?: typeof fetch;
}

export type DeepResearchFetchStatus = "ok" | "skipped" | "failed" | "empty" | "unsupported";
export type DeepResearchExtractionStatus = "extracted" | "empty" | "unsupported" | "failed";
export type DeepResearchExcerptSource = "page" | "pdf" | "snippet" | "none";

export interface DeepResearchSource {
  index: number;
  title: string;
  url: string;
  snippet: string;
  excerpt: string;
  fetchStatus: DeepResearchFetchStatus;
  httpStatus?: number;
  contentType?: string;
  extractionStatus: DeepResearchExtractionStatus;
  excerptSource: DeepResearchExcerptSource;
  fetchError?: string;
  matchedQueries: string[];
}

export interface DeepResearchFailedQuery {
  query: string;
  error: string;
  kind?: WebSearchFailureKind;
  provider?: ConcreteWebSearchProvider;
  httpStatus?: number;
}

export interface DeepResearchQueryAttemptSummary {
  query: string;
  status: "ok" | "empty" | "failed";
  providerUsed?: ConcreteWebSearchProvider;
  fallbackFrom?: string;
  attempts: WebSearchAttemptRecord[];
}

export interface DeepResearchResponse {
  topic: string;
  status: "complete" | "partial" | "empty" | "failed";
  fallbackPolicy: WebSearchFallbackPolicy;
  queriesRun: string[];
  droppedQueries?: string[];
  providersUsed: string[];
  synthesizedAnswers: Array<{ query: string; provider: string; answer: string }>;
  sources: DeepResearchSource[];
  sourceSummary: {
    total: number;
    extracted: number;
    empty: number;
    unsupported: number;
    failed: number;
    snippetFallback: number;
  };
  failedQueries: DeepResearchFailedQuery[];
  queryAttempts: DeepResearchQueryAttemptSummary[];
  conclusionAllowed: boolean;
  hint?: string;
}

const AUTO_PROVIDER_PRIORITY: readonly ConcreteWebSearchProvider[] = [
  "tavily",
  "brave",
  "exa",
  "perplexity",
  "searxng",
  "duckduckgo",
];

const PROVIDER_ENV_KEYS: Record<Exclude<ConcreteWebSearchProvider, "searxng" | "duckduckgo">, string[]> = {
  tavily: ["TAVILY_API_KEY"],
  brave: ["BRAVE_SEARCH_API_KEY", "BRAVE_API_KEY"],
  exa: ["EXA_API_KEY"],
  perplexity: ["PERPLEXITY_API_KEY"],
};

const KNOWN_TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "ref_url",
  "igshid",
  "twclid",
]);

const DDG_CHALLENGE_PATTERNS =
  /anomaly-modal|bots\s+use\s+duckduckgo|challenge-form|please\s+complete\s+the\s+following\s+challenge|verify\s+you\s+are\s+human|g-recaptcha|h-captcha|cf-turnstile/i;

const DDG_EMPTY_RESULT_STRUCTURAL_PATTERNS = /\bresult--no-result\b|class\s*=\s*["'][^"']*\bno-results\b/i;

const DDG_EMPTY_RESULT_VISIBLE_TEXT_PATTERNS = /\bno\s+(?:more\s+)?results\b/i;

function isDuckDuckGoEmptyResultHtml(html: string): boolean {
  const withoutMetadata = html
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<title[\s\S]*?<\/title>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");
  if (DDG_EMPTY_RESULT_STRUCTURAL_PATTERNS.test(withoutMetadata)) {
    return true;
  }
  const visibleText = stripHtmlToCleanText(withoutMetadata);
  return DDG_EMPTY_RESULT_VISIBLE_TEXT_PATTERNS.test(visibleText);
}

export function stripHtmlToCleanText(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  return stripUnsafeInvisibleUnicode(cleaned).sanitized;
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function extractHtmlAttr(attrs: string, attrName: string): string | null {
  const pattern = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i");
  const match = attrs.match(pattern);
  if (!match) return null;
  return decodeBasicHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

function hasHtmlClass(classAttr: string | null, expectedClass: string): boolean {
  if (!classAttr) return false;
  const target = expectedClass.toLowerCase();
  return classAttr
    .trim()
    .split(/\s+/)
    .some((token) => token.toLowerCase() === target);
}

function sanitizeTelemetryReason(raw: string, query?: string): string {
  let cleaned = redactSecretsFromText(raw);
  // Never leak query strings or credentials embedded in URLs inside error telemetry
  cleaned = cleaned.replace(/(https?:\/\/[^\s?#]+)\?[^\s)"']*/gi, "$1?[redacted]");
  const trimmedQuery = query?.trim();
  if (trimmedQuery && trimmedQuery.length >= 3) {
    cleaned = cleaned.split(trimmedQuery).join("[redacted-query]");
    const encodedQuery = encodeURIComponent(trimmedQuery);
    if (encodedQuery !== trimmedQuery) {
      cleaned = cleaned.split(encodedQuery).join("[redacted-query]");
    }
  }
  return cleaned.replace(/\s+/g, " ").trim().slice(0, 260);
}

function classifyHttpStatusFailure(
  provider: ConcreteWebSearchProvider,
  status: number,
  label: string,
): WebSearchError {
  if (status === 401 || status === 403) {
    return new WebSearchError({
      kind: provider === "duckduckgo" ? "http_error" : "auth_error",
      provider,
      httpStatus: status,
      message: `${label} HTTP ${status}${provider === "duckduckgo" ? "" : " (authentication/authorization failed)"}`,
    });
  }
  if (status === 429) {
    return new WebSearchError({
      kind: "rate_limited",
      provider,
      httpStatus: status,
      message: `${label} HTTP 429 (rate limited)`,
    });
  }
  return new WebSearchError({
    kind: "http_error",
    provider,
    httpStatus: status,
    message: `${label} HTTP ${status}`,
  });
}

function normalizeProviderError(
  err: unknown,
  provider: ConcreteWebSearchProvider,
  callerSignal: AbortSignal,
  query?: string,
): WebSearchError {
  if (err instanceof WebSearchError) {
    const safeMessage = sanitizeTelemetryReason(err.message, query);
    if (safeMessage === err.message) return err;
    return new WebSearchError({
      message: safeMessage,
      kind: err.kind,
      provider: err.provider,
      httpStatus: err.httpStatus,
      attempts: err.attempts,
      fallbackBlocked: err.fallbackBlocked,
    });
  }

  const rawMsg = err instanceof Error ? err.message : String(err);
  const safeMsg = sanitizeTelemetryReason(rawMsg, query);
  const errName = err instanceof Error ? err.name : "";

  if (callerSignal.aborted) {
    return new WebSearchError({
      kind: "aborted",
      provider,
      message: `${provider} search aborted by caller`,
    });
  }

  if (
    errName === "TimeoutError" ||
    errName === "AbortError" ||
    /\b(?:timed?\s*out|timeout|aborted)\b/i.test(rawMsg)
  ) {
    return new WebSearchError({
      kind: "timeout",
      provider,
      message: safeMsg || `${provider} search timed out`,
    });
  }

  return new WebSearchError({
    kind: "network_error",
    provider,
    message: safeMsg || `${provider} search failed`,
  });
}

function parseJsonObjectPayload<T extends Record<string, unknown>>(
  rawText: string,
  provider: ConcreteWebSearchProvider,
  label: string,
  httpStatus: number,
): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new WebSearchError({
      kind: "markup_changed",
      provider,
      httpStatus,
      message: `${label} returned invalid JSON payload`,
    });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new WebSearchError({
      kind: "markup_changed",
      provider,
      httpStatus,
      message: `${label} returned unexpected JSON shape`,
    });
  }
  return parsed as T;
}

export async function readCappedResponseBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength > maxBytes ? buf.subarray(0, maxBytes) : buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (received < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - received;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      received += slice.byteLength;
      if (received >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readCappedResponseText(res: Response, maxBytes: number): Promise<string> {
  const bytes = await readCappedResponseBytes(res, maxBytes);
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function isTrustedLocalLoopbackUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function resolveSearchProviderApiKey(
  provider: Exclude<ConcreteWebSearchProvider, "searxng" | "duckduckgo">,
  deps: WebSearchRuntimeDeps,
  isExplicitProvider: boolean,
): string | null {
  const env = deps.env ?? process.env;
  const configuredVaultId = deps.serverSettings?.webSearchVaultItemId?.trim() || "";

  // 1. Explicit Vault item selected in Server Settings (applies when explicitly chosen or matches provider)
  if (configuredVaultId && deps.db) {
    const resolved = deps.db.getVaultSecret(configuredVaultId);
    if (resolved?.secret && (!deps.agentId || isVaultItemAllowedForAgent(resolved.item, deps.agentId))) {
      const labelAndDomain = `${resolved.item.label} ${resolved.item.domain}`.toLowerCase();
      if (isExplicitProvider || labelAndDomain.includes(provider)) {
        registerRuntimeSecretValues([resolved.secret]);
        return resolved.secret.trim();
      }
    }
  }

  // 2. Named Vault api_key matching the provider
  if (deps.db) {
    const items = deps.db.listVaultItems();
    const matched = items.find((item) => {
      if (deps.agentId && !isVaultItemAllowedForAgent(item, deps.agentId)) return false;
      const haystack = `${item.label} ${item.domain} ${item.notes}`.toLowerCase();
      return item.itemType === "api-key" && haystack.includes(provider);
    });
    if (matched) {
      const resolved = deps.db.getVaultSecret(matched.id);
      if (resolved?.secret?.trim()) {
        registerRuntimeSecretValues([resolved.secret]);
        return resolved.secret.trim();
      }
    }
  }

  // 3. Reuse Perplexity credential already configured in SapBot's LLM Providers
  if (provider === "perplexity" && deps.db) {
    const cred = deps.db.getProviderCredential("perplexity");
    if (cred?.apiKey?.trim()) {
      registerRuntimeSecretValues([cred.apiKey]);
      return cred.apiKey.trim();
    }
  }

  // 4. Environment variables
  for (const envName of PROVIDER_ENV_KEYS[provider]) {
    const val = env[envName]?.trim();
    if (val) {
      registerRuntimeSecretValues([val]);
      return val;
    }
  }

  return null;
}

function resolveSearxngUrl(deps: WebSearchRuntimeDeps): string | null {
  const env = deps.env ?? process.env;
  const raw = deps.serverSettings?.webSearchSearxngUrl?.trim() || env.SEARXNG_BASE_URL?.trim() || "";
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

interface RawProviderSearchResult {
  query: string;
  providerUsed: ConcreteWebSearchProvider;
  httpStatus: number;
  answer?: string;
  results: WebSearchResultItem[];
}

async function searchWithTavily(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
  depth: "basic" | "advanced" = "basic",
): Promise<RawProviderSearchResult> {
  const { response: res } = await fetchFn("https://api.tavily.com/search", {
    method: "POST",
    allowHttp: false,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      max_results: maxResults,
      search_depth: depth,
      include_answer: true,
    }),
    signal,
  });
  if (!res.ok) {
    throw classifyHttpStatusFailure("tavily", res.status, "Tavily");
  }
  const data = parseJsonObjectPayload<{
    answer?: string;
    results?: Array<{
      title?: string;
      url?: string;
      content?: string;
      published_date?: string;
      score?: number;
    }>;
  }>(await readCappedResponseText(res, 512 * 1024), "tavily", "Tavily", res.status);
  const results: WebSearchResultItem[] = (Array.isArray(data.results) ? data.results : [])
    .slice(0, maxResults)
    .map((r) => ({
      title: stripUnsafeInvisibleUnicode(String(r.title ?? "")).sanitized.trim(),
      url: String(r.url ?? "").trim(),
      snippet: stripUnsafeInvisibleUnicode(String(r.content ?? "")).sanitized.trim(),
      ...(r.published_date ? { publishedDate: String(r.published_date) } : {}),
      ...(typeof r.score === "number" ? { score: r.score } : {}),
    }));
  return {
    query,
    providerUsed: "tavily",
    httpStatus: res.status,
    ...(data.answer ? { answer: stripUnsafeInvisibleUnicode(data.answer).sanitized.trim() } : {}),
    results: results.filter((r) => Boolean(r.url)),
  };
}

async function searchWithBrave(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
): Promise<RawProviderSearchResult> {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
  const { response: res } = await fetchFn(url, {
    allowHttp: false,
    headers: {
      Accept: "application/json",
      "X-Subscription-Token": apiKey,
    },
    signal,
  });
  if (!res.ok) {
    throw classifyHttpStatusFailure("brave", res.status, "Brave Search");
  }
  const data = parseJsonObjectPayload<{
    web?: {
      results?: Array<{
        title?: string;
        url?: string;
        description?: string;
        page_age?: string;
      }>;
    };
  }>(await readCappedResponseText(res, 512 * 1024), "brave", "Brave Search", res.status);
  const results: WebSearchResultItem[] = (Array.isArray(data.web?.results) ? data.web.results : [])
    .slice(0, maxResults)
    .map((r) => ({
      title: stripHtmlToCleanText(String(r.title ?? "")),
      url: String(r.url ?? "").trim(),
      snippet: stripHtmlToCleanText(String(r.description ?? "")),
      ...(r.page_age ? { publishedDate: String(r.page_age) } : {}),
    }));
  return {
    query,
    providerUsed: "brave",
    httpStatus: res.status,
    results: results.filter((r) => Boolean(r.url)),
  };
}

async function searchWithExa(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
): Promise<RawProviderSearchResult> {
  const { response: res } = await fetchFn("https://api.exa.ai/search", {
    method: "POST",
    allowHttp: false,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "x-api-key": apiKey,
    },
    body: JSON.stringify({
      query,
      numResults: maxResults,
      contents: { text: { maxCharacters: 1200 } },
    }),
    signal,
  });
  if (!res.ok) {
    throw classifyHttpStatusFailure("exa", res.status, "Exa");
  }
  const data = parseJsonObjectPayload<{
    results?: Array<{
      title?: string;
      url?: string;
      text?: string;
      publishedDate?: string;
      score?: number;
    }>;
  }>(await readCappedResponseText(res, 512 * 1024), "exa", "Exa", res.status);
  const results: WebSearchResultItem[] = (Array.isArray(data.results) ? data.results : [])
    .slice(0, maxResults)
    .map((r) => ({
      title: stripUnsafeInvisibleUnicode(String(r.title ?? "")).sanitized.trim(),
      url: String(r.url ?? "").trim(),
      snippet: stripUnsafeInvisibleUnicode(String(r.text ?? ""))
        .sanitized.trim()
        .slice(0, 600),
      ...(r.publishedDate ? { publishedDate: String(r.publishedDate) } : {}),
      ...(typeof r.score === "number" ? { score: r.score } : {}),
    }));
  return {
    query,
    providerUsed: "exa",
    httpStatus: res.status,
    results: results.filter((r) => Boolean(r.url)),
  };
}

async function searchWithPerplexity(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
): Promise<RawProviderSearchResult> {
  const { response: res } = await fetchFn("https://api.perplexity.ai/chat/completions", {
    method: "POST",
    allowHttp: false,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "sonar",
      messages: [
        {
          role: "system",
          content: "Return a concise, factual summary with accurate citations.",
        },
        {
          role: "user",
          content: query,
        },
      ],
      max_tokens: 800,
    }),
    signal,
  });
  if (!res.ok) {
    throw classifyHttpStatusFailure("perplexity", res.status, "Perplexity");
  }
  const data = parseJsonObjectPayload<{
    citations?: string[];
    search_results?: Array<{ title?: string; url?: string; snippet?: string; date?: string }>;
    choices?: Array<{ message?: { content?: string } }>;
  }>(await readCappedResponseText(res, 512 * 1024), "perplexity", "Perplexity", res.status);
  const answer = stripUnsafeInvisibleUnicode(data.choices?.[0]?.message?.content ?? "").sanitized.trim();
  const structured = (Array.isArray(data.search_results) ? data.search_results : [])
    .slice(0, maxResults)
    .map((r) => ({
      title: stripUnsafeInvisibleUnicode(String(r.title ?? r.url ?? "")).sanitized.trim(),
      url: String(r.url ?? "").trim(),
      snippet: stripUnsafeInvisibleUnicode(String(r.snippet ?? "")).sanitized.trim(),
      ...(r.date ? { publishedDate: String(r.date) } : {}),
    }));
  const fallbackCitations =
    structured.length > 0
      ? structured
      : (Array.isArray(data.citations) ? data.citations : []).slice(0, maxResults).map((cUrl, idx) => ({
          title: `Source ${idx + 1}`,
          url: String(cUrl).trim(),
          snippet: answer.slice(0, 260),
        }));
  return {
    query,
    providerUsed: "perplexity",
    httpStatus: res.status,
    ...(answer ? { answer } : {}),
    results: fallbackCitations.filter((r) => Boolean(r.url)),
  };
}

async function searchWithSearxng(
  query: string,
  maxResults: number,
  baseUrl: string,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
  localFetchFn: typeof fetch,
): Promise<RawProviderSearchResult> {
  const endpoint = `${baseUrl}/search?q=${encodeURIComponent(query)}&format=json`;
  const parsed = new URL(endpoint);
  let res: Response;
  if (isTrustedLocalLoopbackUrl(parsed)) {
    res = await localFetchFn(endpoint, {
      headers: { Accept: "application/json", "User-Agent": "SapBot/1.0" },
      signal,
    });
  } else {
    const fetched = await fetchFn(endpoint, {
      allowHttp: parsed.protocol === "http:",
      headers: { Accept: "application/json", "User-Agent": "SapBot/1.0" },
      signal,
    });
    res = fetched.response;
  }
  if (!res.ok) {
    throw classifyHttpStatusFailure("searxng", res.status, "SearXNG");
  }
  const data = parseJsonObjectPayload<{
    results?: Array<{
      title?: string;
      url?: string;
      content?: string;
      publishedDate?: string;
      score?: number;
    }>;
  }>(await readCappedResponseText(res, 512 * 1024), "searxng", "SearXNG", res.status);
  const results: WebSearchResultItem[] = (Array.isArray(data.results) ? data.results : [])
    .slice(0, maxResults)
    .map((r) => ({
      title: stripHtmlToCleanText(String(r.title ?? "")),
      url: String(r.url ?? "").trim(),
      snippet: stripHtmlToCleanText(String(r.content ?? "")),
      ...(r.publishedDate ? { publishedDate: String(r.publishedDate) } : {}),
      ...(typeof r.score === "number" ? { score: r.score } : {}),
    }));
  return {
    query,
    providerUsed: "searxng",
    httpStatus: res.status,
    results: results.filter((r) => Boolean(r.url)),
  };
}

/**
 * Parses DuckDuckGo HTML results per result block so attribute reordering never drops
 * valid links, missing snippets never shift onto neighboring sources,
 * nested snippet wrappers are extracted cleanly, and nested ad containers
 * (`div.result--ad` with child divs) are accurately excluded.
 */
export function parseDuckDuckGoHtmlResults(html: string, maxResults: number): WebSearchResultItem[] {
  interface MatchedLink {
    start: number;
    end: number;
    href: string;
    innerHtml: string;
  }

  // Track open <div> ancestor stack in linear pass so links inside nested <div class="result--ad">
  // blocks (with arbitrary child wrappers) are reliably excluded.
  const links: MatchedLink[] = [];
  const divAdStack: boolean[] = [];
  const tokenRegex = /<div\b([^>]*)>|<\/div\s*>|<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

  for (const match of html.matchAll(tokenRegex)) {
    const full = match[0];
    if (/^<div\b/i.test(full)) {
      const divAttrs = match[1] ?? "";
      if (!/\/\s*>$/.test(full)) {
        const divClass = extractHtmlAttr(divAttrs, "class");
        const isAdDiv =
          hasHtmlClass(divClass, "result--ad") ||
          hasHtmlClass(divClass, "badge--ad") ||
          hasHtmlClass(divClass, "result--ad--small");
        divAdStack.push(isAdDiv);
      }
      continue;
    }
    if (/^<\/div/i.test(full)) {
      if (divAdStack.length > 0) divAdStack.pop();
      continue;
    }

    const attrs = match[2] ?? "";
    const classAttr = extractHtmlAttr(attrs, "class");
    if (!hasHtmlClass(classAttr, "result__a")) continue;
    if (divAdStack.some(Boolean)) continue;

    const href = extractHtmlAttr(attrs, "href")?.trim() ?? "";
    if (!href) continue;
    const start = match.index ?? 0;
    links.push({
      start,
      end: start + full.length,
      href,
      innerHtml: match[3] ?? "",
    });
  }

  const nextResultContainerRegex =
    /<div\b[^>]*class\s*=\s*(?:"[^"]*\b(?:web-result|results_links|result--no-result|result--ad)\b[^"]*"|'[^']*\b(?:web-result|results_links|result--no-result|result--ad)\b[^']*'|"result(?:\s+[^"]*)?"|'result(?:\s+[^']*)?')/i;
  // Match only tags whose opening tag attributes explicitly carry `result__snippet`, so
  // outer wrapper divs like `<div class="body"><a class="result__snippet">...</a></div>`
  // never swallow inner snippet elements.
  const snippetElementRegex =
    /<(a|div|span|p)\b([^>]*\bclass\s*=\s*(?:"[^"]*\bresult__snippet\b[^"]*"|'[^']*\bresult__snippet\b[^']*')[^>]*)>([\s\S]*?)<\/\1>/gi;

  const results: WebSearchResultItem[] = [];
  for (let i = 0; i < links.length && results.length < maxResults; i += 1) {
    const link = links[i];
    if (!link) continue;
    const nextLinkStart = links[i + 1]?.start ?? html.length;
    const tail = html.slice(link.end, nextLinkStart);
    const containerMatch = tail.match(nextResultContainerRegex);
    const segment = containerMatch?.index !== undefined ? tail.slice(0, containerMatch.index) : tail;

    let snippet = "";
    for (const snipMatch of segment.matchAll(snippetElementRegex)) {
      const snipAttrs = snipMatch[2] ?? "";
      const snipClass = extractHtmlAttr(snipAttrs, "class");
      if (hasHtmlClass(snipClass, "result__snippet")) {
        snippet = stripHtmlToCleanText(snipMatch[3] ?? "");
        break;
      }
    }

    let cleanHref = link.href;
    try {
      const parsed = new URL(link.href, "https://duckduckgo.com");
      cleanHref = parsed.searchParams.get("uddg") ?? parsed.toString();
    } catch {
      // Keep raw href
    }

    if (!cleanHref) continue;
    results.push({
      title: stripHtmlToCleanText(link.innerHtml),
      url: cleanHref,
      snippet,
    });
  }

  return results;
}

async function searchWithDuckDuckGo(
  query: string,
  maxResults: number,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
): Promise<RawProviderSearchResult> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const { response: res } = await fetchFn(url, {
    allowHttp: false,
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    },
    signal,
  });

  if (res.status === 202) {
    throw new WebSearchError({
      kind: "challenge",
      provider: "duckduckgo",
      httpStatus: 202,
      message: "DuckDuckGo returned HTTP 202 verification challenge (anti-bot gate).",
    });
  }

  if (res.status === 403) {
    const body = await readCappedResponseText(res, 64 * 1024).catch(() => "");
    if (DDG_CHALLENGE_PATTERNS.test(body)) {
      throw new WebSearchError({
        kind: "challenge",
        provider: "duckduckgo",
        httpStatus: 403,
        message: "DuckDuckGo returned HTTP 403 verification challenge.",
      });
    }
    throw classifyHttpStatusFailure("duckduckgo", 403, "DuckDuckGo");
  }

  if (!res.ok) {
    throw classifyHttpStatusFailure("duckduckgo", res.status, "DuckDuckGo");
  }

  const html = await readCappedResponseText(res, 512 * 1024);
  // Parse organic results first so valid pages whose snippets mention captcha tools
  // (e.g. "How to install h-captcha") are not falsely rejected as anti-bot gates.
  const results = parseDuckDuckGoHtmlResults(html, maxResults);
  if (results.length === 0) {
    if (DDG_CHALLENGE_PATTERNS.test(html)) {
      throw new WebSearchError({
        kind: "challenge",
        provider: "duckduckgo",
        httpStatus: res.status,
        message: "DuckDuckGo returned an anti-bot verification challenge page.",
      });
    }
    if (!isDuckDuckGoEmptyResultHtml(html)) {
      throw new WebSearchError({
        kind: "markup_changed",
        provider: "duckduckgo",
        httpStatus: res.status,
        message:
          "DuckDuckGo returned HTTP 200 HTML without parseable results or a known empty-results marker (possible markup/DOM change).",
      });
    }
  }

  return {
    query,
    providerUsed: "duckduckgo",
    httpStatus: res.status,
    results,
  };
}

async function runSingleProviderSearch(
  provider: ConcreteWebSearchProvider,
  query: string,
  maxResults: number,
  deps: WebSearchRuntimeDeps,
  signal: AbortSignal,
  isExplicit: boolean,
  depth: "basic" | "advanced" = "basic",
): Promise<RawProviderSearchResult | null> {
  const fetchFn = deps.fetchFn ?? safePublicFetch;
  const localFetchFn = deps.localFetchFn ?? fetch;

  if (provider === "duckduckgo") {
    return await searchWithDuckDuckGo(query, maxResults, signal, fetchFn);
  }
  if (provider === "searxng") {
    const baseUrl = resolveSearxngUrl(deps);
    if (!baseUrl) {
      if (isExplicit) {
        throw new WebSearchError({
          kind: "misconfigured",
          provider: "searxng",
          message:
            "SearXNG search provider is selected, but no SearXNG URL is configured in Server Settings or SEARXNG_BASE_URL.",
        });
      }
      return null;
    }
    return await searchWithSearxng(query, maxResults, baseUrl, signal, fetchFn, localFetchFn);
  }

  const apiKey = resolveSearchProviderApiKey(provider, deps, isExplicit);
  if (!apiKey) {
    if (isExplicit) {
      throw new WebSearchError({
        kind: "misconfigured",
        provider,
        message: `Search provider "${provider}" is selected, but no API key was found (save one in Vault / Server Settings or set ${PROVIDER_ENV_KEYS[provider].join(" / ")}).`,
      });
    }
    return null;
  }

  if (provider === "tavily") {
    return await searchWithTavily(query, maxResults, apiKey, signal, fetchFn, depth);
  }
  if (provider === "brave") {
    return await searchWithBrave(query, maxResults, apiKey, signal, fetchFn);
  }
  if (provider === "exa") {
    return await searchWithExa(query, maxResults, apiKey, signal, fetchFn);
  }
  return await searchWithPerplexity(query, maxResults, apiKey, signal, fetchFn);
}

function listWebSearchProviderHealth(deps: WebSearchRuntimeDeps): WebSearchProviderHealth[] {
  return AUTO_PROVIDER_PRIORITY.map((provider) => {
    if (provider === "duckduckgo") return { provider, configured: true };
    if (provider === "searxng") return { provider, configured: Boolean(resolveSearxngUrl(deps)) };
    return { provider, configured: Boolean(resolveSearchProviderApiKey(provider, deps, false)) };
  });
}

function toWebSearchResponse(
  raw: RawProviderSearchResult,
  fallbackPolicy: WebSearchFallbackPolicy,
  attempts: WebSearchAttemptRecord[],
  fallbackFrom: string | undefined,
  deps: WebSearchRuntimeDeps,
): WebSearchResponse {
  const hasContent = raw.results.length > 0 || Boolean(raw.answer);
  return {
    query: raw.query,
    providerUsed: raw.providerUsed,
    status: hasContent ? "ok" : "empty",
    fallbackPolicy,
    attempts,
    ...(fallbackFrom ? { fallbackFrom } : {}),
    ...(raw.answer ? { answer: raw.answer } : {}),
    results: raw.results,
    providerHealth: listWebSearchProviderHealth(deps),
    conclusionAllowed: hasContent,
    ...(!hasContent
      ? {
          hint: "Search returned no usable sources. Do not conclude from this search result.",
        }
      : {}),
  };
}

export function resolveEffectiveWebSearchFallbackPolicy(
  selectedProvider: WebSearchProvider,
  explicitOverride?: WebSearchFallbackPolicy,
  settingsPolicy?: WebSearchFallbackPolicy,
): WebSearchFallbackPolicy {
  if (selectedProvider === "auto") {
    return explicitOverride ?? "allow_fallback";
  }
  return explicitOverride ?? settingsPolicy ?? "strict";
}

/**
 * Executes a web search across configured multi-provider APIs (Tavily, Brave, Exa,
 * Perplexity, SearXNG) with explicit cross-provider fallback policy control (`strict`
 * by default for explicit providers, priority fallback for `auto`).
 */
export async function executeWebSearch(
  params: {
    query: string;
    maxResults?: number;
    providerOverride?: WebSearchProvider;
    fallbackPolicy?: WebSearchFallbackPolicy;
    searchDepth?: "basic" | "advanced";
    signal: AbortSignal;
  },
  deps: WebSearchRuntimeDeps = {},
): Promise<WebSearchResponse> {
  const query = params.query.trim();
  if (!query) {
    throw new Error("query cannot be empty.");
  }
  const rawMax = Number(params.maxResults);
  const maxResults = Math.min(10, Math.max(1, Number.isFinite(rawMax) ? Math.floor(rawMax) : 6));
  const selectedProvider: WebSearchProvider =
    params.providerOverride ?? deps.serverSettings?.webSearchProvider ?? "auto";
  const fallbackPolicy = resolveEffectiveWebSearchFallbackPolicy(
    selectedProvider,
    params.fallbackPolicy,
    deps.serverSettings?.webSearchFallbackPolicy,
  );
  const depth = params.searchDepth ?? "basic";
  const attempts: WebSearchAttemptRecord[] = [];

  if (selectedProvider !== "auto") {
    try {
      const explicitRes = await runSingleProviderSearch(
        selectedProvider,
        query,
        maxResults,
        deps,
        params.signal,
        true,
        depth,
      );
      if (explicitRes) {
        attempts.push({
          provider: explicitRes.providerUsed,
          outcome: explicitRes.results.length > 0 || explicitRes.answer ? "ok" : "empty",
          httpStatus: explicitRes.httpStatus,
        });
        return toWebSearchResponse(explicitRes, fallbackPolicy, attempts, undefined, deps);
      }
    } catch (err) {
      const primaryErr = normalizeProviderError(err, selectedProvider, params.signal, query);
      attempts.push({
        provider: selectedProvider,
        outcome: "failed",
        ...(primaryErr.httpStatus !== undefined ? { httpStatus: primaryErr.httpStatus } : {}),
        failureKind: primaryErr.kind,
        reason: primaryErr.message,
      });

      if (
        selectedProvider === "duckduckgo" ||
        params.signal.aborted ||
        primaryErr.kind === "aborted" ||
        fallbackPolicy === "strict"
      ) {
        const blocked = fallbackPolicy === "strict" && selectedProvider !== "duckduckgo";
        throw new WebSearchError({
          message: blocked
            ? `${primaryErr.message} (strict fallback policy prevented sending query to another provider)`
            : primaryErr.message,
          kind: primaryErr.kind,
          provider: primaryErr.provider,
          httpStatus: primaryErr.httpStatus,
          attempts,
          fallbackBlocked: blocked,
        });
      }

      // Backward-compatible fallback to DuckDuckGo when fallbackPolicy === "allow_fallback"
      try {
        const ddg = await searchWithDuckDuckGo(
          query,
          maxResults,
          params.signal,
          deps.fetchFn ?? safePublicFetch,
        );
        attempts.push({
          provider: "duckduckgo",
          outcome: ddg.results.length > 0 ? "ok" : "empty",
          httpStatus: ddg.httpStatus,
        });
        return toWebSearchResponse(
          ddg,
          fallbackPolicy,
          attempts,
          `${selectedProvider} (${primaryErr.message})`,
          deps,
        );
      } catch (ddgErr) {
        const normalizedDdg = normalizeProviderError(ddgErr, "duckduckgo", params.signal, query);
        attempts.push({
          provider: "duckduckgo",
          outcome: "failed",
          ...(normalizedDdg.httpStatus !== undefined ? { httpStatus: normalizedDdg.httpStatus } : {}),
          failureKind: normalizedDdg.kind,
          reason: normalizedDdg.message,
        });
        throw new WebSearchError({
          message: primaryErr.message,
          kind: primaryErr.kind,
          provider: primaryErr.provider,
          httpStatus: primaryErr.httpStatus,
          attempts,
          fallbackBlocked: false,
        });
      }
    }
  }

  let lastFailure: string | undefined;
  let lastError: WebSearchError | undefined;
  for (const candidate of AUTO_PROVIDER_PRIORITY) {
    try {
      const res = await runSingleProviderSearch(
        candidate,
        query,
        maxResults,
        deps,
        params.signal,
        false,
        depth,
      );
      if (res) {
        attempts.push({
          provider: res.providerUsed,
          outcome: res.results.length > 0 || res.answer ? "ok" : "empty",
          httpStatus: res.httpStatus,
        });
        return toWebSearchResponse(res, fallbackPolicy, attempts, lastFailure, deps);
      }
    } catch (err) {
      const normalized = normalizeProviderError(err, candidate, params.signal, query);
      attempts.push({
        provider: candidate,
        outcome: "failed",
        ...(normalized.httpStatus !== undefined ? { httpStatus: normalized.httpStatus } : {}),
        failureKind: normalized.kind,
        reason: normalized.message,
      });
      lastFailure = `${candidate} (${normalized.message})`;
      lastError = normalized;

      if (
        candidate === "duckduckgo" ||
        params.signal.aborted ||
        normalized.kind === "aborted" ||
        fallbackPolicy === "strict"
      ) {
        const blocked = fallbackPolicy === "strict" && candidate !== "duckduckgo";
        throw new WebSearchError({
          message: blocked
            ? `${normalized.message} (strict fallback policy prevented sending query to another provider)`
            : normalized.message,
          kind: normalized.kind,
          provider: normalized.provider,
          httpStatus: normalized.httpStatus,
          attempts,
          fallbackBlocked: blocked,
        });
      }
    }
  }

  throw new WebSearchError({
    message: lastError?.message ?? lastFailure ?? "All web search providers failed.",
    kind: lastError?.kind ?? "network_error",
    provider: lastError?.provider ?? "duckduckgo",
    httpStatus: lastError?.httpStatus,
    attempts,
  });
}

export function normalizeUrlForDedup(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lowerKey = key.toLowerCase();
      if (lowerKey.startsWith("utm_") || KNOWN_TRACKING_QUERY_PARAMS.has(lowerKey)) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
    parsed.pathname = normalizedPath;
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function deduplicateExplicitQueries(explicitQueries: readonly string[]): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of explicitQueries) {
    const cleaned = String(raw ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) continue;
    const dedupKey = cleaned.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    unique.push(cleaned);
  }
  return unique;
}

export function buildDeepResearchQueries(topic: string, explicitQueries?: readonly string[]): string[] {
  const uniqueExplicit = deduplicateExplicitQueries(explicitQueries ?? []);
  if (uniqueExplicit.length > 0) {
    return uniqueExplicit.slice(0, MAX_DEEP_RESEARCH_QUERIES);
  }
  const cleanTopic = topic.trim();
  const year = new Date().getFullYear();
  return [
    cleanTopic,
    `${cleanTopic} official specs facts details`,
    `${cleanTopic} latest comparison review ${year}`,
  ];
}

function normalizeMimeType(rawHeader: string | null): string {
  return (rawHeader ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function isPdfMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

function looksLikeBinaryBuffer(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.byteLength, 2048);
  let controlBytes = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i] ?? 0;
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) controlBytes += 1;
  }
  return sampleLen > 0 && controlBytes / sampleLen > 0.15;
}

function isSupportedTextMime(mime: string): boolean {
  if (!mime) return false;
  if (mime.startsWith("text/")) return true;
  return (
    mime === "application/json" ||
    mime === "application/ld+json" ||
    mime === "application/xml" ||
    mime === "application/xhtml+xml" ||
    mime === "application/rss+xml" ||
    mime === "application/atom+xml" ||
    mime === "application/javascript" ||
    mime === "application/ecmascript"
  );
}

function isHtmlLikeMime(mime: string): boolean {
  return mime === "text/html" || mime === "application/xhtml+xml";
}

function isXmlLikeMime(mime: string): boolean {
  return (
    mime === "application/xml" ||
    mime === "application/rss+xml" ||
    mime === "application/atom+xml" ||
    mime === "text/xml"
  );
}

function buildSnippetFallback(
  snippet: string,
  maxChars: number,
): { excerpt: string; excerptSource: DeepResearchExcerptSource } {
  const cleanSnippet = snippet.trim().slice(0, maxChars);
  return {
    excerpt: cleanSnippet,
    excerptSource: cleanSnippet ? "snippet" : "none",
  };
}

/**
 * Parallel multi-query web search + deduplicated concurrent page content extraction.
 * Separates HTTP outcome, text extraction quality, and excerpt provenance, and distinguishes
 * complete, partial, valid empty, and failed research outcomes.
 */
export async function runDeepResearch(
  params: {
    topic: string;
    queries?: string[];
    maxSources?: number;
    maxCharsPerSource?: number;
    providerOverride?: WebSearchProvider;
    fallbackPolicy?: WebSearchFallbackPolicy;
    signal: AbortSignal;
  },
  deps: WebSearchRuntimeDeps = {},
): Promise<DeepResearchResponse> {
  const topic = params.topic.trim();
  if (!topic) {
    throw new Error("topic cannot be empty.");
  }

  const uniqueExplicit = deduplicateExplicitQueries(params.queries ?? []);
  const droppedQueries =
    uniqueExplicit.length > MAX_DEEP_RESEARCH_QUERIES ? uniqueExplicit.slice(MAX_DEEP_RESEARCH_QUERIES) : [];
  const queriesRun = buildDeepResearchQueries(topic, params.queries);
  const maxSources = Math.min(8, Math.max(1, Math.floor(params.maxSources ?? 5)));
  const maxCharsPerSource = Math.min(8_000, Math.max(800, Math.floor(params.maxCharsPerSource ?? 4_000)));
  const selectedProvider: WebSearchProvider =
    params.providerOverride ?? deps.serverSettings?.webSearchProvider ?? "auto";
  const fallbackPolicy = resolveEffectiveWebSearchFallbackPolicy(
    selectedProvider,
    params.fallbackPolicy,
    deps.serverSettings?.webSearchFallbackPolicy,
  );
  const fetchFn = deps.fetchFn ?? safePublicFetch;

  // 1. Run all search sub-queries in parallel
  const searchSettled = await Promise.allSettled(
    queriesRun.map(async (q) => {
      const qSignal = AbortSignal.any([params.signal, AbortSignal.timeout(20_000)]);
      return await executeWebSearch(
        {
          query: q,
          maxResults: 6,
          providerOverride: params.providerOverride,
          fallbackPolicy: params.fallbackPolicy,
          searchDepth: "advanced",
          signal: qSignal,
        },
        deps,
      );
    }),
  );

  const providersUsedSet = new Set<string>();
  const synthesizedAnswers: Array<{ query: string; provider: string; answer: string }> = [];
  const failedQueries: DeepResearchFailedQuery[] = [];
  const queryAttempts: DeepResearchQueryAttemptSummary[] = [];
  const rankedUrls = new Map<
    string,
    {
      title: string;
      url: string;
      snippet: string;
      rankScore: number;
      matchedQueries: Set<string>;
    }
  >();

  searchSettled.forEach((outcome, qIdx) => {
    const query = queriesRun[qIdx] ?? topic;
    if (outcome.status === "rejected") {
      const err = outcome.reason;
      if (err instanceof WebSearchError) {
        failedQueries.push({
          query,
          error: sanitizeTelemetryReason(err.message, query),
          kind: err.kind,
          provider: err.provider,
          ...(err.httpStatus !== undefined ? { httpStatus: err.httpStatus } : {}),
        });
        queryAttempts.push({
          query,
          status: "failed",
          attempts: err.attempts,
        });
      } else {
        const msg = sanitizeTelemetryReason(err instanceof Error ? err.message : String(err), query);
        failedQueries.push({ query, error: msg });
        queryAttempts.push({ query, status: "failed", attempts: [] });
      }
      return;
    }
    const res = outcome.value;
    providersUsedSet.add(res.providerUsed);
    queryAttempts.push({
      query,
      status: res.status,
      providerUsed: res.providerUsed,
      ...(res.fallbackFrom ? { fallbackFrom: res.fallbackFrom } : {}),
      attempts: res.attempts,
    });
    if (res.answer) {
      synthesizedAnswers.push({ query, provider: res.providerUsed, answer: res.answer });
    }
    res.results.forEach((item, rIdx) => {
      if (!item.url) return;
      const key = normalizeUrlForDedup(item.url);
      const positionWeight = Math.max(1, 8 - rIdx);
      const existing = rankedUrls.get(key);
      if (existing) {
        existing.rankScore += positionWeight + 3; // bonus for appearing across multiple queries
        existing.matchedQueries.add(query);
        if (item.snippet.length > existing.snippet.length) {
          existing.snippet = item.snippet;
        }
        if (!existing.title && item.title) {
          existing.title = item.title;
        }
      } else {
        rankedUrls.set(key, {
          title: item.title || item.url,
          url: item.url,
          snippet: item.snippet,
          rankScore: positionWeight,
          matchedQueries: new Set([query]),
        });
      }
    });
  });

  const topCandidates = Array.from(rankedUrls.values())
    .sort((a, b) => b.rankScore - a.rankScore)
    .slice(0, maxSources);

  // 2. Fetch and extract content from top deduplicated URLs in parallel
  const fetchedSources = await Promise.all(
    topCandidates.map(async (candidate, idx): Promise<DeepResearchSource> => {
      try {
        const fetchSignal = AbortSignal.any([params.signal, AbortSignal.timeout(15_000)]);
        const { response: res, finalUrl } = await fetchFn(candidate.url, {
          allowHttp: true,
          headers: { "User-Agent": "SapBot/1.0" },
          signal: fetchSignal,
        });
        const contentType = normalizeMimeType(res.headers.get("content-type"));
        if (!res.ok) {
          const fallback = buildSnippetFallback(candidate.snippet, maxCharsPerSource);
          return {
            index: idx + 1,
            title: candidate.title,
            url: finalUrl.toString(),
            snippet: candidate.snippet,
            excerpt: fallback.excerpt,
            fetchStatus: "failed",
            httpStatus: res.status,
            ...(contentType ? { contentType } : {}),
            extractionStatus: "failed",
            excerptSource: fallback.excerptSource,
            fetchError: `HTTP ${res.status}`,
            matchedQueries: Array.from(candidate.matchedQueries),
          };
        }

        const isDeclaredPdf = contentType === "application/pdf";
        const maxBytes = isDeclaredPdf
          ? Math.min(2 * 1024 * 1024, Math.max(512 * 1024, maxCharsPerSource * 16))
          : Math.min(512 * 1024, Math.max(128 * 1024, maxCharsPerSource * 4));
        const rawBytes = await readCappedResponseBytes(res, maxBytes);
        const isPdf = isDeclaredPdf || isPdfMagicBytes(rawBytes);

        if (isPdf) {
          const extractedRaw = await extractTextFromPdfBuffer(Buffer.from(rawBytes));
          const extracted = stripUnsafeInvisibleUnicode(extractedRaw).sanitized.trim();
          if (extracted && !extracted.startsWith("%PDF-")) {
            return {
              index: idx + 1,
              title: candidate.title,
              url: finalUrl.toString(),
              snippet: candidate.snippet,
              excerpt: extracted.slice(0, maxCharsPerSource),
              fetchStatus: "ok",
              httpStatus: res.status,
              contentType: contentType || "application/pdf",
              extractionStatus: "extracted",
              excerptSource: "pdf",
              matchedQueries: Array.from(candidate.matchedQueries),
            };
          }
          const fallback = buildSnippetFallback(candidate.snippet, maxCharsPerSource);
          return {
            index: idx + 1,
            title: candidate.title,
            url: finalUrl.toString(),
            snippet: candidate.snippet,
            excerpt: fallback.excerpt,
            fetchStatus: "unsupported",
            httpStatus: res.status,
            contentType: contentType || "application/pdf",
            extractionStatus: "unsupported",
            excerptSource: fallback.excerptSource,
            fetchError: "PDF document contained no extractable text (unsupported or image-only PDF).",
            matchedQueries: Array.from(candidate.matchedQueries),
          };
        }

        const supportedText =
          isSupportedTextMime(contentType) || (!contentType && !looksLikeBinaryBuffer(rawBytes));
        if (!supportedText) {
          const fallback = buildSnippetFallback(candidate.snippet, maxCharsPerSource);
          return {
            index: idx + 1,
            title: candidate.title,
            url: finalUrl.toString(),
            snippet: candidate.snippet,
            excerpt: fallback.excerpt,
            fetchStatus: "unsupported",
            httpStatus: res.status,
            ...(contentType ? { contentType } : {}),
            extractionStatus: "unsupported",
            excerptSource: fallback.excerptSource,
            fetchError: `Unsupported content type (${contentType || "binary"}).`,
            matchedQueries: Array.from(candidate.matchedQueries),
          };
        }

        const rawText = new TextDecoder("utf-8", { fatal: false }).decode(rawBytes);
        const cleanText =
          isHtmlLikeMime(contentType) || isXmlLikeMime(contentType)
            ? stripHtmlToCleanText(rawText)
            : stripUnsafeInvisibleUnicode(rawText).sanitized.trim();

        if (!cleanText) {
          const fallback = buildSnippetFallback(candidate.snippet, maxCharsPerSource);
          return {
            index: idx + 1,
            title: candidate.title,
            url: finalUrl.toString(),
            snippet: candidate.snippet,
            excerpt: fallback.excerpt,
            fetchStatus: "empty",
            httpStatus: res.status,
            ...(contentType ? { contentType } : {}),
            extractionStatus: "empty",
            excerptSource: fallback.excerptSource,
            fetchError: "HTTP 200 response contained no extractable text.",
            matchedQueries: Array.from(candidate.matchedQueries),
          };
        }

        return {
          index: idx + 1,
          title: candidate.title,
          url: finalUrl.toString(),
          snippet: candidate.snippet,
          excerpt: cleanText.slice(0, maxCharsPerSource),
          fetchStatus: "ok",
          httpStatus: res.status,
          ...(contentType ? { contentType } : {}),
          extractionStatus: "extracted",
          excerptSource: "page",
          matchedQueries: Array.from(candidate.matchedQueries),
        };
      } catch (err) {
        const fallback = buildSnippetFallback(candidate.snippet, maxCharsPerSource);
        return {
          index: idx + 1,
          title: candidate.title,
          url: candidate.url,
          snippet: candidate.snippet,
          excerpt: fallback.excerpt,
          fetchStatus: "failed",
          extractionStatus: "failed",
          excerptSource: fallback.excerptSource,
          fetchError: sanitizeTelemetryReason(err instanceof Error ? err.message : String(err)),
          matchedQueries: Array.from(candidate.matchedQueries),
        };
      }
    }),
  );

  const sourceSummary = {
    total: fetchedSources.length,
    extracted: fetchedSources.filter((s) => s.extractionStatus === "extracted").length,
    empty: fetchedSources.filter((s) => s.extractionStatus === "empty").length,
    unsupported: fetchedSources.filter((s) => s.extractionStatus === "unsupported").length,
    failed: fetchedSources.filter((s) => s.extractionStatus === "failed").length,
    snippetFallback: fetchedSources.filter((s) => s.excerptSource === "snippet").length,
  };

  let status: DeepResearchResponse["status"];
  if (failedQueries.length === queriesRun.length) {
    status = "failed";
  } else if (failedQueries.length > 0) {
    status = "partial";
  } else if (fetchedSources.length === 0 && synthesizedAnswers.length === 0) {
    status = "empty";
  } else if (fetchedSources.some((s) => s.extractionStatus !== "extracted")) {
    status = "partial";
  } else {
    status = "complete";
  }

  const conclusionAllowed =
    fetchedSources.some((source) => source.extractionStatus === "extracted") || synthesizedAnswers.length > 0;
  const challengeFailed = failedQueries.some((item) => item.kind === "challenge");
  let hint: string | undefined;
  if (!conclusionAllowed) {
    hint = challengeFailed
      ? "Deep Research retrieved no valid sources because a provider returned an anti-bot challenge. SapBot did not bypass the challenge. Do not conclude from this research run."
      : "Deep Research retrieved no valid sources. Do not conclude from this research run.";
  }

  return {
    topic,
    status,
    fallbackPolicy,
    queriesRun,
    ...(droppedQueries.length > 0 ? { droppedQueries } : {}),
    providersUsed: Array.from(providersUsedSet),
    synthesizedAnswers,
    sources: fetchedSources,
    sourceSummary,
    failedQueries,
    queryAttempts,
    conclusionAllowed,
    ...(hint ? { hint } : {}),
  };
}
