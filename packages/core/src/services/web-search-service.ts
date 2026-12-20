import type { ServerSettings, WebSearchProvider } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import { stripUnsafeInvisibleUnicode } from "../tools/external-content-guard.js";
import { safePublicFetch } from "../tools/network-security.js";
import { registerRuntimeSecretValues } from "../tools/secret-redaction.js";
import { isVaultItemAllowedForAgent } from "../tools/tool-security.js";

export type ConcreteWebSearchProvider = Exclude<WebSearchProvider, "auto">;

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
  score?: number;
}

export interface WebSearchResponse {
  query: string;
  providerUsed: ConcreteWebSearchProvider;
  fallbackFrom?: string;
  answer?: string;
  results: WebSearchResultItem[];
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
    Pick<ServerSettings, "webSearchProvider" | "webSearchSearxngUrl" | "webSearchVaultItemId">
  >;
  agentId?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: PublicFetchFn;
  localFetchFn?: typeof fetch;
}

export interface DeepResearchSource {
  index: number;
  title: string;
  url: string;
  snippet: string;
  excerpt: string;
  fetchStatus: "ok" | "skipped" | "failed";
  fetchError?: string;
  matchedQueries: string[];
}

export interface DeepResearchResponse {
  topic: string;
  queriesRun: string[];
  providersUsed: string[];
  synthesizedAnswers: Array<{ query: string; provider: string; answer: string }>;
  sources: DeepResearchSource[];
  failedQueries: Array<{ query: string; error: string }>;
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

export async function readCappedResponseText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    while (received < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - received;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      received += slice.byteLength;
      text += decoder.decode(slice, { stream: received < maxBytes });
      if (received >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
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

async function searchWithTavily(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
  depth: "basic" | "advanced" = "basic",
): Promise<WebSearchResponse> {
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
    throw new Error(`Tavily HTTP ${res.status}`);
  }
  const data = JSON.parse(await readCappedResponseText(res, 512 * 1024)) as {
    answer?: string;
    results?: Array<{
      title?: string;
      url?: string;
      content?: string;
      published_date?: string;
      score?: number;
    }>;
  };
  const results: WebSearchResultItem[] = (data.results ?? []).slice(0, maxResults).map((r) => ({
    title: stripUnsafeInvisibleUnicode(String(r.title ?? "")).sanitized.trim(),
    url: String(r.url ?? "").trim(),
    snippet: stripUnsafeInvisibleUnicode(String(r.content ?? "")).sanitized.trim(),
    ...(r.published_date ? { publishedDate: String(r.published_date) } : {}),
    ...(typeof r.score === "number" ? { score: r.score } : {}),
  }));
  return {
    query,
    providerUsed: "tavily",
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
): Promise<WebSearchResponse> {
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
    throw new Error(`Brave Search HTTP ${res.status}`);
  }
  const data = JSON.parse(await readCappedResponseText(res, 512 * 1024)) as {
    web?: {
      results?: Array<{
        title?: string;
        url?: string;
        description?: string;
        page_age?: string;
      }>;
    };
  };
  const results: WebSearchResultItem[] = (data.web?.results ?? []).slice(0, maxResults).map((r) => ({
    title: stripHtmlToCleanText(String(r.title ?? "")),
    url: String(r.url ?? "").trim(),
    snippet: stripHtmlToCleanText(String(r.description ?? "")),
    ...(r.page_age ? { publishedDate: String(r.page_age) } : {}),
  }));
  return {
    query,
    providerUsed: "brave",
    results: results.filter((r) => Boolean(r.url)),
  };
}

async function searchWithExa(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
): Promise<WebSearchResponse> {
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
    throw new Error(`Exa HTTP ${res.status}`);
  }
  const data = JSON.parse(await readCappedResponseText(res, 512 * 1024)) as {
    results?: Array<{
      title?: string;
      url?: string;
      text?: string;
      publishedDate?: string;
      score?: number;
    }>;
  };
  const results: WebSearchResultItem[] = (data.results ?? []).slice(0, maxResults).map((r) => ({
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
    results: results.filter((r) => Boolean(r.url)),
  };
}

async function searchWithPerplexity(
  query: string,
  maxResults: number,
  apiKey: string,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
): Promise<WebSearchResponse> {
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
    throw new Error(`Perplexity HTTP ${res.status}`);
  }
  const data = JSON.parse(await readCappedResponseText(res, 512 * 1024)) as {
    citations?: string[];
    search_results?: Array<{ title?: string; url?: string; snippet?: string; date?: string }>;
    choices?: Array<{ message?: { content?: string } }>;
  };
  const answer = stripUnsafeInvisibleUnicode(data.choices?.[0]?.message?.content ?? "").sanitized.trim();
  const structured = (data.search_results ?? []).slice(0, maxResults).map((r) => ({
    title: stripUnsafeInvisibleUnicode(String(r.title ?? r.url ?? "")).sanitized.trim(),
    url: String(r.url ?? "").trim(),
    snippet: stripUnsafeInvisibleUnicode(String(r.snippet ?? "")).sanitized.trim(),
    ...(r.date ? { publishedDate: String(r.date) } : {}),
  }));
  const fallbackCitations =
    structured.length > 0
      ? structured
      : (data.citations ?? []).slice(0, maxResults).map((cUrl, idx) => ({
          title: `Source ${idx + 1}`,
          url: String(cUrl).trim(),
          snippet: answer.slice(0, 260),
        }));
  return {
    query,
    providerUsed: "perplexity",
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
): Promise<WebSearchResponse> {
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
    throw new Error(`SearXNG HTTP ${res.status}`);
  }
  const data = JSON.parse(await readCappedResponseText(res, 512 * 1024)) as {
    results?: Array<{
      title?: string;
      url?: string;
      content?: string;
      publishedDate?: string;
      score?: number;
    }>;
  };
  const results: WebSearchResultItem[] = (data.results ?? []).slice(0, maxResults).map((r) => ({
    title: stripHtmlToCleanText(String(r.title ?? "")),
    url: String(r.url ?? "").trim(),
    snippet: stripHtmlToCleanText(String(r.content ?? "")),
    ...(r.publishedDate ? { publishedDate: String(r.publishedDate) } : {}),
    ...(typeof r.score === "number" ? { score: r.score } : {}),
  }));
  return {
    query,
    providerUsed: "searxng",
    results: results.filter((r) => Boolean(r.url)),
  };
}

async function searchWithDuckDuckGo(
  query: string,
  maxResults: number,
  signal: AbortSignal,
  fetchFn: PublicFetchFn,
): Promise<WebSearchResponse> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const { response: res } = await fetchFn(url, {
    allowHttp: false,
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    },
    signal,
  });
  if (!res.ok) {
    throw new Error(`DuckDuckGo HTTP ${res.status}`);
  }
  const html = await readCappedResponseText(res, 512 * 1024);
  const results: WebSearchResultItem[] = [];
  const linkRegex = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
  const links = Array.from(html.matchAll(linkRegex));
  const snippets = Array.from(html.matchAll(snippetRegex));
  for (let i = 0; i < Math.min(maxResults, links.length); i += 1) {
    const href = links[i]?.[1] ?? "";
    let cleanHref = href;
    try {
      const parsed = new URL(href, "https://duckduckgo.com");
      cleanHref = parsed.searchParams.get("uddg") ?? parsed.toString();
    } catch {
      // Keep raw href
    }
    results.push({
      title: stripHtmlToCleanText(links[i]?.[2] ?? ""),
      url: cleanHref,
      snippet: stripHtmlToCleanText(snippets[i]?.[1] ?? ""),
    });
  }
  return {
    query,
    providerUsed: "duckduckgo",
    results: results.filter((r) => Boolean(r.url)),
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
): Promise<WebSearchResponse | null> {
  const fetchFn = deps.fetchFn ?? safePublicFetch;
  const localFetchFn = deps.localFetchFn ?? fetch;

  if (provider === "duckduckgo") {
    return await searchWithDuckDuckGo(query, maxResults, signal, fetchFn);
  }
  if (provider === "searxng") {
    const baseUrl = resolveSearxngUrl(deps);
    if (!baseUrl) {
      if (isExplicit) {
        throw new Error(
          "SearXNG search provider is selected, but no SearXNG URL is configured in Server Settings or SEARXNG_BASE_URL.",
        );
      }
      return null;
    }
    return await searchWithSearxng(query, maxResults, baseUrl, signal, fetchFn, localFetchFn);
  }

  const apiKey = resolveSearchProviderApiKey(provider, deps, isExplicit);
  if (!apiKey) {
    if (isExplicit) {
      throw new Error(
        `Search provider "${provider}" is selected, but no API key was found (save one in Vault / Server Settings or set ${PROVIDER_ENV_KEYS[provider].join(" / ")}).`,
      );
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

/**
 * Executes a web search across configured multi-provider APIs (Tavily, Brave, Exa,
 * Perplexity, SearXNG) with automatic fallback to DuckDuckGo HTML when in `auto`
 * mode or when an upstream provider fails transiently.
 */
export async function executeWebSearch(
  params: {
    query: string;
    maxResults?: number;
    providerOverride?: WebSearchProvider;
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
  const depth = params.searchDepth ?? "basic";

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
        return explicitRes;
      }
    } catch (err) {
      if (selectedProvider === "duckduckgo") {
        throw err;
      }
      // Graceful fallback to DuckDuckGo if the configured search API hits quota/network error
      try {
        const ddg = await searchWithDuckDuckGo(
          query,
          maxResults,
          params.signal,
          deps.fetchFn ?? safePublicFetch,
        );
        return {
          ...ddg,
          fallbackFrom: `${selectedProvider} (${err instanceof Error ? err.message : String(err)})`,
        };
      } catch {
        throw err;
      }
    }
  }

  let lastFailure: string | undefined;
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
        return lastFailure ? { ...res, fallbackFrom: lastFailure } : res;
      }
    } catch (err) {
      lastFailure = `${candidate} (${err instanceof Error ? err.message : String(err)})`;
      if (candidate === "duckduckgo") {
        throw err;
      }
    }
  }

  throw new Error(lastFailure ?? "All web search providers failed.");
}

export function normalizeUrlForDedup(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (/^(utm_|fbclid|gclid|ref|mc_cid|mc_eid)/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
    parsed.pathname = normalizedPath;
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export function buildDeepResearchQueries(topic: string, explicitQueries?: readonly string[]): string[] {
  const cleanedExplicit = (explicitQueries ?? [])
    .map((q) => String(q ?? "").trim())
    .filter(Boolean)
    .slice(0, 5);
  if (cleanedExplicit.length > 0) {
    return Array.from(new Set(cleanedExplicit));
  }
  const cleanTopic = topic.trim();
  const year = new Date().getFullYear();
  return [
    cleanTopic,
    `${cleanTopic} official specs facts details`,
    `${cleanTopic} latest comparison review ${year}`,
  ];
}

/**
 * Parallel multi-query web search + deduplicated concurrent page content extraction.
 * Designed to replace slow serial search/fetch loops during deep product, market,
 * or technical research.
 */
export async function runDeepResearch(
  params: {
    topic: string;
    queries?: string[];
    maxSources?: number;
    maxCharsPerSource?: number;
    providerOverride?: WebSearchProvider;
    signal: AbortSignal;
  },
  deps: WebSearchRuntimeDeps = {},
): Promise<DeepResearchResponse> {
  const topic = params.topic.trim();
  if (!topic) {
    throw new Error("topic cannot be empty.");
  }

  const queriesRun = buildDeepResearchQueries(topic, params.queries);
  const maxSources = Math.min(8, Math.max(1, Math.floor(params.maxSources ?? 5)));
  const maxCharsPerSource = Math.min(8_000, Math.max(800, Math.floor(params.maxCharsPerSource ?? 4_000)));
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
          searchDepth: "advanced",
          signal: qSignal,
        },
        deps,
      );
    }),
  );

  const providersUsedSet = new Set<string>();
  const synthesizedAnswers: Array<{ query: string; provider: string; answer: string }> = [];
  const failedQueries: Array<{ query: string; error: string }> = [];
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
      failedQueries.push({
        query,
        error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
      });
      return;
    }
    const res = outcome.value;
    providersUsedSet.add(res.providerUsed);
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
        if (!res.ok) {
          return {
            index: idx + 1,
            title: candidate.title,
            url: finalUrl.toString(),
            snippet: candidate.snippet,
            excerpt: candidate.snippet,
            fetchStatus: "failed",
            fetchError: `HTTP ${res.status}`,
            matchedQueries: Array.from(candidate.matchedQueries),
          };
        }
        const rawBody = await readCappedResponseText(res, Math.max(128 * 1024, maxCharsPerSource * 4));
        const contentType = res.headers.get("content-type") ?? "";
        const cleanText = contentType.includes("html")
          ? stripHtmlToCleanText(rawBody)
          : stripUnsafeInvisibleUnicode(rawBody).sanitized;
        return {
          index: idx + 1,
          title: candidate.title,
          url: finalUrl.toString(),
          snippet: candidate.snippet,
          excerpt: (cleanText || candidate.snippet).slice(0, maxCharsPerSource),
          fetchStatus: "ok",
          matchedQueries: Array.from(candidate.matchedQueries),
        };
      } catch (err) {
        return {
          index: idx + 1,
          title: candidate.title,
          url: candidate.url,
          snippet: candidate.snippet,
          excerpt: candidate.snippet,
          fetchStatus: "failed",
          fetchError: err instanceof Error ? err.message : String(err),
          matchedQueries: Array.from(candidate.matchedQueries),
        };
      }
    }),
  );

  return {
    topic,
    queriesRun,
    providersUsed: Array.from(providersUsedSet),
    synthesizedAnswers,
    sources: fetchedSources,
    failedQueries,
  };
}
