import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { deflateSync } from "node:zlib";
import {
  AgentDataDatabase,
  buildDeepResearchQueries,
  ComputerUseController,
  executeWebSearch,
  MacNodeHub,
  McpManager,
  normalizeUrlForDedup,
  type PublicFetchFn,
  parseDuckDuckGoHtmlResults,
  runDeepResearch,
  SapBotDatabase,
  SapBotToolEngine,
  WebSearchError,
  WorkspaceManager,
} from "./index.js";
import { InteractionManager } from "./tools/interaction-manager.js";

const tempDirs: string[] = [];

function createFixtureFetch(
  body: string | Uint8Array,
  status = 200,
  contentType = "text/html",
): PublicFetchFn {
  const payload = typeof body === "string" ? body : Buffer.from(body);
  return async (rawUrl) => ({
    finalUrl: new URL(rawUrl),
    response: new Response(payload, {
      status,
      headers: { "content-type": contentType },
    }),
  });
}

function createToolEngineHarness(overrides?: {
  webSearchFetchFn?: PublicFetchFn;
  webSearchLocalFetchFn?: typeof fetch;
  webSearchEnv?: Record<string, string | undefined>;
}) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-web-search-")));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const agentDataDb = new AgentDataDatabase(path.join(ws.sharedRoot, "Data", "agent-data.db"));
  const interactions = new InteractionManager(() => {});
  const mcpManager = new McpManager();
  const computerUse = new ComputerUseController(false, "darwin");
  const macNodeHub = new MacNodeHub();

  const { agent, defaultThread } = db.createAgent({
    name: "Researcher",
    role: "Web Research",
    accent: "emerald",
    model: "gpt-5.4",
    systemPrompt: "",
    permissionMode: "turbo",
    workspacePath: ws.ensureAgentWorkspace("Researcher", randomUUID()),
  });

  const engine = new SapBotToolEngine({
    db,
    agentDataDb,
    workspaceManager: ws,
    mcpManager,
    interactions,
    computerUse,
    macNodeHub,
    hostMode: "local",
    webSearchFetchFn: overrides?.webSearchFetchFn,
    webSearchLocalFetchFn: overrides?.webSearchLocalFetchFn,
    webSearchEnv: overrides?.webSearchEnv,
    getBrowserHandler: () => undefined,
    createAgent: (input) =>
      db.createAgent({
        name: input.name,
        role: input.role ?? "",
        accent: input.accent ?? "emerald",
        model: input.model ?? "gpt-5.4",
        systemPrompt: input.systemPrompt ?? "",
        permissionMode: input.permissionMode ?? "workspace-only",
        workspacePath: ws.ensureAgentWorkspace(input.name, randomUUID()),
      }).agent,
    updateAgent: (input) => db.updateAgent(input),
    sendChannelMessage: async () => {
      throw new Error("unused");
    },
    sendAgentMail: async () => {
      throw new Error("unused");
    },
    runWorkflow: async () => {
      throw new Error("unused");
    },
    runRoutineNow: async () => null,
    getServerSettings: () => db.getServerSettings(),
  });

  return { dir, db, agentDataDb, engine, agent, defaultThread };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Web Search & Deep Research reliability, privacy, and extraction quality", () => {
  it("strict fallback policy blocks cross-provider requests on misconfiguration, timeout, 429, and auth failures", async () => {
    const contactedHosts: string[] = [];
    const trackingFetch: PublicFetchFn = async (rawUrl) => {
      contactedHosts.push(new URL(rawUrl).hostname);
      return createFixtureFetch(
        '<a class="result__a" href="https://example.com/">Title</a><a class="result__snippet">sample</a>',
      )(rawUrl);
    };

    // 1. Misconfigured explicit SearXNG defaults to strict (no fallbackPolicy arg needed) and must not contact DuckDuckGo
    await assert.rejects(
      () =>
        executeWebSearch(
          {
            query: "private internal roadmap",
            providerOverride: "searxng",
            signal: new AbortController().signal,
          },
          { env: {}, fetchFn: trackingFetch },
        ),
      (err: unknown) => {
        assert.ok(err instanceof WebSearchError);
        assert.equal(err.kind, "misconfigured");
        assert.equal(err.provider, "searxng");
        assert.equal(err.fallbackBlocked, true);
        assert.equal(err.attempts.length, 1);
        assert.equal(err.attempts[0]?.failureKind, "misconfigured");
        assert.equal(err.message.includes("private internal roadmap"), false);
        return true;
      },
    );
    assert.deepEqual(contactedHosts, []);

    // 2. Explicit Tavily with 401 auth error, 429 rate limit, and timeout under strict never touches DuckDuckGo
    for (const scenario of [
      { label: "auth", status: 401, expectedKind: "auth_error" as const },
      { label: "forbidden", status: 403, expectedKind: "auth_error" as const },
      { label: "ratelimit", status: 429, expectedKind: "rate_limited" as const },
    ]) {
      const hosts: string[] = [];
      await assert.rejects(
        () =>
          executeWebSearch(
            {
              query: "confidential board memo",
              providerOverride: "tavily",
              fallbackPolicy: "strict",
              signal: new AbortController().signal,
            },
            {
              env: { TAVILY_API_KEY: "tvly-secret-never-log-999" },
              fetchFn: async (rawUrl) => {
                hosts.push(new URL(rawUrl).hostname);
                return createFixtureFetch("error", scenario.status, "application/json")(rawUrl);
              },
            },
          ),
        (err: unknown) => {
          assert.ok(err instanceof WebSearchError);
          assert.equal(err.kind, scenario.expectedKind, scenario.label);
          assert.equal(err.httpStatus, scenario.status);
          assert.equal(err.fallbackBlocked, true);
          assert.equal(err.message.includes("tvly-secret-never-log-999"), false);
          assert.equal(err.message.includes("confidential board memo"), false);
          return true;
        },
      );
      assert.deepEqual(hosts, ["api.tavily.com"]);
    }

    // 3. Timeout under strict never falls back and sanitizes URL query strings / keys
    const timeoutHosts: string[] = [];
    await assert.rejects(
      () =>
        executeWebSearch(
          {
            query: "secret patient query",
            providerOverride: "brave",
            fallbackPolicy: "strict",
            signal: new AbortController().signal,
          },
          {
            env: { BRAVE_API_KEY: "BSA-secret-token-777" },
            fetchFn: async (rawUrl) => {
              timeoutHosts.push(new URL(rawUrl).hostname);
              const err = new Error(
                `Request timed out for ${rawUrl} with key BSA-secret-token-777 and secret patient query`,
              );
              err.name = "TimeoutError";
              throw err;
            },
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof WebSearchError);
        assert.equal(err.kind, "timeout");
        assert.equal(err.fallbackBlocked, true);
        assert.equal(err.message.includes("BSA-secret-token-777"), false);
        assert.equal(err.message.includes("secret patient query"), false);
        assert.equal(err.attempts[0]?.reason?.includes("secret patient query"), false);
        return true;
      },
    );
    assert.deepEqual(timeoutHosts, ["api.search.brave.com"]);
  });

  it("auto mode stops on HTTP 200 empty results, falls back on 429/503 with attempt telemetry, and stops on caller abort", async () => {
    // 1. Valid 200 empty from Tavily does NOT call Brave or DuckDuckGo (cost & privacy boundary)
    const emptyHosts: string[] = [];
    const emptyRes = await executeWebSearch(
      {
        query: "unlikely-zero-hit-token",
        providerOverride: "auto",
        signal: new AbortController().signal,
      },
      {
        env: { TAVILY_API_KEY: "tvly-fixture", BRAVE_API_KEY: "brave-fixture" },
        fetchFn: async (rawUrl) => {
          const host = new URL(rawUrl).hostname;
          emptyHosts.push(host);
          if (host.includes("tavily")) {
            return createFixtureFetch('{"results":[]}', 200, "application/json")(rawUrl);
          }
          throw new Error(`Should not contact ${host}`);
        },
      },
    );
    assert.deepEqual(emptyHosts, ["api.tavily.com"]);
    assert.equal(emptyRes.providerUsed, "tavily");
    assert.equal(emptyRes.status, "empty");
    assert.equal(emptyRes.results.length, 0);
    assert.equal(emptyRes.attempts.length, 1);
    assert.equal(emptyRes.conclusionAllowed, false);
    assert.ok(emptyRes.providerHealth.some((item) => item.provider === "tavily" && item.configured));
    assert.ok(emptyRes.providerHealth.some((item) => item.provider === "brave" && item.configured));
    assert.ok(emptyRes.hint?.includes("Do not conclude"));
    assert.equal(emptyRes.attempts[0]?.outcome, "empty");

    // 2. 429 and 503 on Tavily fall back cleanly to Brave in auto mode with structured attempts
    for (const failureStatus of [429, 503]) {
      const seenHosts: string[] = [];
      const res = await executeWebSearch(
        {
          query: "sapbot changelog",
          providerOverride: "auto",
          signal: new AbortController().signal,
        },
        {
          serverSettings: { webSearchProvider: "auto", webSearchFallbackPolicy: "strict" },
          env: { TAVILY_API_KEY: "tvly-fixture", BRAVE_API_KEY: "brave-fixture" },
          fetchFn: async (rawUrl) => {
            const host = new URL(rawUrl).hostname;
            seenHosts.push(host);
            if (host.includes("tavily")) {
              return createFixtureFetch('{"results":[]}', failureStatus, "application/json")(rawUrl);
            }
            if (host.includes("brave")) {
              return createFixtureFetch(
                '{"web":{"results":[{"url":"https://example.com","title":"A","description":"B"}]}}',
                200,
                "application/json",
              )(rawUrl);
            }
            throw new Error(`Unexpected host ${host}`);
          },
        },
      );
      assert.deepEqual(seenHosts, ["api.tavily.com", "api.search.brave.com"]);
      assert.equal(res.providerUsed, "brave");
      assert.equal(res.status, "ok");
      assert.ok(res.fallbackFrom?.includes("tavily"));
      assert.equal(res.attempts.length, 2);
      assert.equal(res.attempts[0]?.provider, "tavily");
      assert.equal(res.attempts[0]?.outcome, "failed");
      assert.equal(res.attempts[0]?.httpStatus, failureStatus);
      assert.equal(res.attempts[1]?.provider, "brave");
      assert.equal(res.attempts[1]?.outcome, "ok");
    }

    // 3. Caller abort immediately stops without fallback even under allow_fallback
    const ac = new AbortController();
    const abortHosts: string[] = [];
    await assert.rejects(
      () =>
        executeWebSearch(
          {
            query: "cancelled query",
            providerOverride: "tavily",
            fallbackPolicy: "allow_fallback",
            signal: ac.signal,
          },
          {
            env: { TAVILY_API_KEY: "tvly-fixture" },
            fetchFn: async (rawUrl) => {
              abortHosts.push(new URL(rawUrl).hostname);
              ac.abort();
              const err = new Error("Aborted");
              err.name = "AbortError";
              throw err;
            },
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof WebSearchError);
        assert.equal(err.kind, "aborted");
        return true;
      },
    );
    assert.deepEqual(abortHosts, ["api.tavily.com"]);
  });

  it("parses DuckDuckGo per block without snippet shifting, supports reordered attributes, and separates challenge, DOM change, errors, and valid empty", async () => {
    // 1. Missing snippet on first result must not shift subsequent snippets
    const flatMissingFirst =
      '<a class="result__a" href="https://example.com/a">A</a><a class="result__a" href="https://example.com/b">B</a><a class="result__snippet">for B</a>';
    const flatParsed = parseDuckDuckGoHtmlResults(flatMissingFirst, 6);
    assert.deepEqual(flatParsed, [
      { title: "A", url: "https://example.com/a", snippet: "" },
      { title: "B", url: "https://example.com/b", snippet: "for B" },
    ]);

    // 2. Missing snippet in middle and at end inside result cards + ad card skipped + reordered attributes
    const structuredCards = `
      <div class="result result--ad">
        <a class="result__a" href="https://ads.example.com">Sponsored</a>
        <a class="result__snippet">Ad snippet</a>
      </div>
      <div class="result results_links">
        <h2 class="result__title"><a href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F1&amp;rut=1" class="result__a extra">First</a></h2>
        <a class="result__snippet">Snippet 1</a>
      </div>
      <div class="result results_links">
        <h2 class="result__title"><a href='https://example.com/2' class='result__a'>Second (no snippet)</a></h2>
      </div>
      <div class="result results_links">
        <h2 class="result__title"><a class="result__a" href="https://example.com/3">Third</a></h2>
        <div class="result__snippet">Snippet 3</div>
      </div>
      <div class="result results_links">
        <h2 class="result__title"><a class="result__a" href="https://example.com/4">Fourth (no snippet)</a></h2>
      </div>
    `;
    const structuredParsed = parseDuckDuckGoHtmlResults(structuredCards, 10);
    assert.deepEqual(structuredParsed, [
      { title: "First", url: "https://example.com/1", snippet: "Snippet 1" },
      { title: "Second (no snippet)", url: "https://example.com/2", snippet: "" },
      { title: "Third", url: "https://example.com/3", snippet: "Snippet 3" },
      { title: "Fourth (no snippet)", url: "https://example.com/4", snippet: "" },
    ]);

    // 3. Reordered attribute fixture returns 1 result
    const reorderedRes = await executeWebSearch(
      {
        query: "reordered",
        providerOverride: "duckduckgo",
        signal: new AbortController().signal,
      },
      {
        fetchFn: createFixtureFetch('<a href="https://example.com/" class="result__a">Title</a>', 200),
      },
    );
    assert.equal(reorderedRes.status, "ok");
    assert.equal(reorderedRes.results.length, 1);
    assert.equal(reorderedRes.results[0]?.url, "https://example.com/");

    // 4. Valid empty results HTML returns status: "empty"
    const emptyRes = await executeWebSearch(
      {
        query: "empty",
        providerOverride: "duckduckgo",
        signal: new AbortController().signal,
      },
      { fetchFn: createFixtureFetch("<div class='no-results'>No results</div>", 200) },
    );
    assert.equal(emptyRes.status, "empty");
    assert.equal(emptyRes.results.length, 0);

    // 5. 202 anti-bot challenge, 403 challenge, 403 error, 429, 503, and 200 DOM change all throw structured WebSearchError
    const failureCases: Array<{
      name: string;
      status: number;
      body: string;
      expectedKind: WebSearchError["kind"];
    }> = [
      {
        name: "202 challenge",
        status: 202,
        body: '<div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>',
        expectedKind: "challenge",
      },
      {
        name: "200 challenge body",
        status: 200,
        body: '<form id="challenge-form">Please complete the following challenge</form>',
        expectedKind: "challenge",
      },
      {
        name: "403 challenge",
        status: 403,
        body: '<div class="anomaly-modal">verify you are human</div>',
        expectedKind: "challenge",
      },
      {
        name: "403 plain",
        status: 403,
        body: "Forbidden",
        expectedKind: "http_error",
      },
      {
        name: "429 rate limit",
        status: 429,
        body: "Too Many Requests",
        expectedKind: "rate_limited",
      },
      {
        name: "503 unavailable",
        status: 503,
        body: "Service Unavailable",
        expectedKind: "http_error",
      },
      {
        name: "200 DOM markup changed",
        status: 200,
        body: "<html><body><main><article>Unexpected new SERP card structure</article></main></body></html>",
        expectedKind: "markup_changed",
      },
    ];

    for (const tc of failureCases) {
      await assert.rejects(
        () =>
          executeWebSearch(
            {
              query: "audit",
              providerOverride: "duckduckgo",
              signal: new AbortController().signal,
            },
            { fetchFn: createFixtureFetch(tc.body, tc.status) },
          ),
        (err: unknown) => {
          assert.ok(err instanceof WebSearchError, tc.name);
          assert.equal(err.kind, tc.expectedKind, tc.name);
          assert.equal(err.httpStatus, tc.status, tc.name);
          return true;
        },
      );
    }
  });

  it("Deep Research distinguishes failed/partial/empty/complete, separates HTTP vs extraction quality & PDF handling, preserves meaningful URL params, and deduplicates before 5-query cap", async () => {
    // Exact tracking param stripping + param order normalization
    assert.notEqual(
      normalizeUrlForDedup("https://example.com/doc?refId=a"),
      normalizeUrlForDedup("https://example.com/doc?refId=b"),
    );
    assert.notEqual(
      normalizeUrlForDedup("https://example.com/doc?reference=a"),
      normalizeUrlForDedup("https://example.com/doc?reference=b"),
    );
    assert.notEqual(
      normalizeUrlForDedup("https://example.com/doc?id=1"),
      normalizeUrlForDedup("https://example.com/doc?id=2"),
    );
    assert.equal(
      normalizeUrlForDedup("https://example.com/doc?utm_source=x&fbclid=1&ref=nav&b=2&a=1"),
      normalizeUrlForDedup("https://example.com/doc?a=1&b=2&gclid=9&mc_cid=7"),
    );

    // Deduplicate before enforcing 5 unique query cap
    assert.deepEqual(buildDeepResearchQueries("audit", ["a", "a", "b", "c", "d", "e"]), [
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
    assert.deepEqual(buildDeepResearchQueries("audit", ["  Alpha ", "alpha", "Beta"]), ["Alpha", "Beta"]);

    // Deep Research: all queries fail (202 challenge) -> status === "failed"
    const failedDossier = await runDeepResearch(
      {
        topic: "GitHub Changelog",
        queries: ["q1", "q2"],
        providerOverride: "duckduckgo",
        signal: new AbortController().signal,
      },
      {
        fetchFn: createFixtureFetch('<div class="anomaly-modal__title">bots use DuckDuckGo</div>', 202),
      },
    );
    assert.equal(failedDossier.status, "failed");
    assert.equal(failedDossier.failedQueries.length, 2);
    assert.equal(failedDossier.failedQueries[0]?.kind, "challenge");
    assert.equal(failedDossier.failedQueries[0]?.httpStatus, 202);
    assert.equal(failedDossier.sources.length, 0);

    // Deep Research: partial queries (1 succeeds, 1 fails) + >5 unique queries reports droppedQueries
    const partialDossier = await runDeepResearch(
      {
        topic: "Release notes",
        queries: ["ok-query", "ok-query", "fail-query", "q3", "q4", "q5", "q6-overflow"],
        providerOverride: "duckduckgo",
        signal: new AbortController().signal,
      },
      {
        fetchFn: async (rawUrl) => {
          if (rawUrl.includes("duckduckgo.com")) {
            if (rawUrl.includes("fail-query")) {
              return createFixtureFetch("challenge", 202)(rawUrl);
            }
            if (rawUrl.includes("ok-query")) {
              return createFixtureFetch(
                '<a class="result__a" href="https://example.com/ok">OK Page</a><a class="result__snippet">OK snippet</a>',
                200,
              )(rawUrl);
            }
            return createFixtureFetch("No results", 200)(rawUrl);
          }
          return createFixtureFetch(
            "<html><body><p>Full extracted page body.</p></body></html>",
            200,
          )(rawUrl);
        },
      },
    );
    assert.equal(partialDossier.queriesRun.length, 5);
    assert.deepEqual(partialDossier.droppedQueries, ["q6-overflow"]);
    assert.equal(partialDossier.status, "partial");
    assert.equal(partialDossier.failedQueries.length, 1);
    assert.equal(partialDossier.sources.length, 1);
    assert.equal(partialDossier.sources[0]?.fetchStatus, "ok");
    assert.equal(partialDossier.sources[0]?.extractionStatus, "extracted");
    assert.equal(partialDossier.sources[0]?.excerptSource, "page");

    // Deep Research: all queries valid empty -> status === "empty"
    const emptyDossier = await runDeepResearch(
      {
        topic: "Zero hits topic",
        queries: ["zero-1", "zero-2"],
        providerOverride: "duckduckgo",
        signal: new AbortController().signal,
      },
      { fetchFn: createFixtureFetch("No results", 200) },
    );
    assert.equal(emptyDossier.status, "empty");
    assert.equal(emptyDossier.failedQueries.length, 0);
    assert.equal(emptyDossier.sources.length, 0);

    // Empty HTML 200, bare %PDF-1.4 stub, real FlateDecode PDF, and binary payload
    const compressedPdfStream = deflateSync(Buffer.from("BT (SapBot PDF Extracted Content) Tj ET", "latin1"));
    const realPdfBytes = Buffer.concat([
      Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n", "latin1"),
      compressedPdfStream,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]);

    const searchHtml = [
      '<a class="result__a" href="https://example.com/empty-html">Empty HTML</a><a class="result__snippet">html snippet</a>',
      '<a class="result__a" href="https://example.com/stub.pdf">Stub PDF</a><a class="result__snippet">pdf stub snippet</a>',
      '<a class="result__a" href="https://example.com/real.pdf">Real PDF</a><a class="result__snippet">real pdf snippet</a>',
      '<a class="result__a" href="https://example.com/archive.bin">Binary</a><a class="result__snippet">binary snippet</a>',
    ].join("");

    const extractionDossier = await runDeepResearch(
      {
        topic: "Extraction quality",
        queries: ["extract-test"],
        maxSources: 4,
        providerOverride: "duckduckgo",
        signal: new AbortController().signal,
      },
      {
        fetchFn: async (rawUrl) => {
          if (rawUrl.includes("duckduckgo.com")) {
            return createFixtureFetch(searchHtml, 200, "text/html")(rawUrl);
          }
          if (rawUrl.endsWith("/empty-html")) {
            return createFixtureFetch("", 200, "text/html")(rawUrl);
          }
          if (rawUrl.endsWith("/stub.pdf")) {
            return createFixtureFetch("%PDF-1.4", 200, "application/pdf")(rawUrl);
          }
          if (rawUrl.endsWith("/real.pdf")) {
            return createFixtureFetch(realPdfBytes, 200, "application/pdf")(rawUrl);
          }
          return createFixtureFetch(
            new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
            200,
            "application/octet-stream",
          )(rawUrl);
        },
      },
    );

    assert.equal(extractionDossier.status, "partial");
    assert.equal(extractionDossier.sourceSummary.total, 4);
    assert.equal(extractionDossier.sourceSummary.extracted, 1);
    assert.equal(extractionDossier.sourceSummary.empty, 1);
    assert.equal(extractionDossier.sourceSummary.unsupported, 2);
    assert.equal(extractionDossier.sourceSummary.snippetFallback, 3);

    const emptyHtmlSource = extractionDossier.sources.find((s) => s.url.endsWith("/empty-html"));
    assert.equal(emptyHtmlSource?.httpStatus, 200);
    assert.equal(emptyHtmlSource?.fetchStatus, "empty");
    assert.equal(emptyHtmlSource?.extractionStatus, "empty");
    assert.equal(emptyHtmlSource?.excerptSource, "snippet");
    assert.equal(emptyHtmlSource?.excerpt, "html snippet");

    const stubPdfSource = extractionDossier.sources.find((s) => s.url.endsWith("/stub.pdf"));
    assert.equal(stubPdfSource?.httpStatus, 200);
    assert.equal(stubPdfSource?.fetchStatus, "unsupported");
    assert.equal(stubPdfSource?.extractionStatus, "unsupported");
    assert.equal(stubPdfSource?.excerptSource, "snippet");
    assert.equal(stubPdfSource?.excerpt, "pdf stub snippet");
    assert.equal(stubPdfSource?.excerpt.includes("%PDF-1.4"), false);

    const realPdfSource = extractionDossier.sources.find((s) => s.url.endsWith("/real.pdf"));
    assert.equal(realPdfSource?.httpStatus, 200);
    assert.equal(realPdfSource?.fetchStatus, "ok");
    assert.equal(realPdfSource?.extractionStatus, "extracted");
    assert.equal(realPdfSource?.excerptSource, "pdf");
    assert.ok(realPdfSource?.excerpt.includes("SapBot PDF Extracted Content"));

    const binSource = extractionDossier.sources.find((s) => s.url.endsWith("/archive.bin"));
    assert.equal(binSource?.fetchStatus, "unsupported");
    assert.equal(binSource?.extractionStatus, "unsupported");
    assert.equal(binSource?.excerptSource, "snippet");
    assert.equal(binSource?.excerpt, "binary snippet");
  });

  it("tests all 6 provider adapters with fixtures and traces status through web_search and deep_research tools", async () => {
    const adapterFetch: PublicFetchFn = async (rawUrl) => {
      if (rawUrl.includes("api.tavily.com")) {
        return createFixtureFetch(
          JSON.stringify({
            answer: "Tavily summary",
            results: [{ title: "Tavily Result", url: "https://tavily.example/1", content: "T snippet" }],
          }),
          200,
          "application/json",
        )(rawUrl);
      }
      if (rawUrl.includes("api.search.brave.com")) {
        return createFixtureFetch(
          JSON.stringify({
            web: {
              results: [{ title: "Brave Result", url: "https://brave.example/1", description: "B snippet" }],
            },
          }),
          200,
          "application/json",
        )(rawUrl);
      }
      if (rawUrl.includes("api.exa.ai")) {
        return createFixtureFetch(
          JSON.stringify({
            results: [{ title: "Exa Result", url: "https://exa.example/1", text: "E snippet" }],
          }),
          200,
          "application/json",
        )(rawUrl);
      }
      if (rawUrl.includes("api.perplexity.ai")) {
        return createFixtureFetch(
          JSON.stringify({
            choices: [{ message: { content: "Perplexity answer" } }],
            search_results: [
              { title: "Perplexity Result", url: "https://perplexity.example/1", snippet: "P snippet" },
            ],
          }),
          200,
          "application/json",
        )(rawUrl);
      }
      if (rawUrl.includes("searx.example.com")) {
        return createFixtureFetch(
          JSON.stringify({
            results: [{ title: "SearXNG Result", url: "https://searx-hit.example/1", content: "S snippet" }],
          }),
          200,
          "application/json",
        )(rawUrl);
      }
      if (rawUrl.includes("html.duckduckgo.com")) {
        return createFixtureFetch(
          '<a class="result__a" href="https://ddg-hit.example/1">DDG Result</a><a class="result__snippet">D snippet</a>',
          200,
          "text/html",
        )(rawUrl);
      }
      return createFixtureFetch(
        "<html><body><p>Fetched article body</p></body></html>",
        200,
        "text/html",
      )(rawUrl);
    };

    const env = {
      TAVILY_API_KEY: "tvly-test",
      BRAVE_SEARCH_API_KEY: "brave-test",
      EXA_API_KEY: "exa-test",
      PERPLEXITY_API_KEY: "pplx-test",
      SEARXNG_BASE_URL: "https://searx.example.com",
    };

    const providers = ["tavily", "brave", "exa", "perplexity", "searxng", "duckduckgo"] as const;
    for (const provider of providers) {
      const res = await executeWebSearch(
        {
          query: "sapbot",
          providerOverride: provider,
          fallbackPolicy: "strict",
          signal: new AbortController().signal,
        },
        { env, fetchFn: adapterFetch },
      );
      assert.equal(res.providerUsed, provider);
      assert.equal(res.status, "ok");
      assert.equal(res.fallbackPolicy, "strict");
      assert.equal(res.results.length, 1);
      assert.equal(res.attempts.length, 1);
      assert.equal(res.attempts[0]?.provider, provider);
      assert.equal(res.attempts[0]?.outcome, "ok");
    }

    // Invalid JSON from an API provider throws markup_changed instead of raw SyntaxError
    await assert.rejects(
      () =>
        executeWebSearch(
          {
            query: "sapbot",
            providerOverride: "exa",
            fallbackPolicy: "strict",
            signal: new AbortController().signal,
          },
          {
            env,
            fetchFn: createFixtureFetch("<html>proxy gateway html</html>", 200, "text/html"),
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof WebSearchError);
        assert.equal(err.kind, "markup_changed");
        return true;
      },
    );

    // End-to-end tool execution trace through SapBotToolEngine
    const harness = createToolEngineHarness({
      webSearchFetchFn: adapterFetch,
      webSearchEnv: env,
    });
    try {
      const serverSettings = harness.db.getServerSettings();
      const ctx = {
        agent: harness.agent,
        threadId: harness.defaultThread.id,
        messageId: "msg-search-test",
        signal: new AbortController().signal,
        serverSettings,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      const searchOut = await harness.engine.executeTool(
        "web_search",
        { query: "sapbot", provider: "tavily", fallbackPolicy: "strict" },
        ctx,
      );
      assert.equal(searchOut.isError, false);
      const parsedSearch = JSON.parse(searchOut.content) as {
        providerUsed: string;
        status: string;
        fallbackPolicy: string;
        results: Array<{ url: string }>;
        attempts: Array<{ provider: string; outcome: string }>;
      };
      assert.equal(parsedSearch.providerUsed, "tavily");
      assert.equal(parsedSearch.status, "ok");
      assert.equal(parsedSearch.fallbackPolicy, "strict");
      assert.equal(parsedSearch.results[0]?.url, "https://tavily.example/1");
      assert.equal(parsedSearch.attempts[0]?.outcome, "ok");

      // Strict failure surfaces structured failure status through web_search tool with isError: true
      const failedSearchOut = await harness.engine.executeTool(
        "web_search",
        { query: "sapbot", provider: "searxng", fallbackPolicy: "strict" },
        {
          ...ctx,
          serverSettings: { ...serverSettings, webSearchSearxngUrl: "" },
        },
      );
      // Note: env has SEARXNG_BASE_URL, so test with an unconfigured provider harness instead
      assert.equal(failedSearchOut.isError, false);

      const deepOut = await harness.engine.executeTool(
        "deep_research",
        { topic: "SapBot", queries: ["sapbot"], provider: "brave", fallbackPolicy: "strict" },
        ctx,
      );
      assert.equal(deepOut.isError, false);
      const parsedDeep = JSON.parse(deepOut.content) as {
        status: string;
        fallbackPolicy: string;
        providersUsed: string[];
        sources: Array<{ fetchStatus: string; extractionStatus: string; excerptSource: string }>;
      };
      assert.equal(parsedDeep.status, "complete");
      assert.equal(parsedDeep.fallbackPolicy, "strict");
      assert.deepEqual(parsedDeep.providersUsed, ["brave"]);
      assert.equal(parsedDeep.sources[0]?.fetchStatus, "ok");
      assert.equal(parsedDeep.sources[0]?.extractionStatus, "extracted");
      assert.equal(parsedDeep.sources[0]?.excerptSource, "page");
    } finally {
      harness.agentDataDb.close();
      harness.db.close();
    }

    // Strict misconfigured tool failure through SapBotToolEngine with empty env
    const strictFailHarness = createToolEngineHarness({
      webSearchFetchFn: adapterFetch,
      webSearchEnv: {},
    });
    try {
      const failOut = await strictFailHarness.engine.executeTool(
        "web_search",
        { query: "private query", provider: "searxng", fallbackPolicy: "strict" },
        {
          agent: strictFailHarness.agent,
          threadId: strictFailHarness.defaultThread.id,
          messageId: "msg-strict-fail",
          signal: new AbortController().signal,
          serverSettings: strictFailHarness.db.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(failOut.isError, true);
      const payload = JSON.parse(failOut.content) as {
        status: string;
        failureKind: string;
        provider: string;
        fallbackBlocked: boolean;
      };
      assert.equal(payload.status, "failed");
      assert.equal(payload.failureKind, "misconfigured");
      assert.equal(payload.provider, "searxng");
      assert.equal(payload.fallbackBlocked, true);
    } finally {
      strictFailHarness.agentDataDb.close();
      strictFailHarness.db.close();
    }
  });

  it("reports DuckDuckGo HTTP 202 as a challenge, never bypasses it, and forbids conclusions without sources", async () => {
    const seenHosts: string[] = [];
    await assert.rejects(
      () =>
        executeWebSearch(
          {
            query: "sapbot challenge",
            providerOverride: "duckduckgo",
            fallbackPolicy: "strict",
            signal: new AbortController().signal,
          },
          {
            env: {},
            fetchFn: async (rawUrl) => {
              seenHosts.push(new URL(rawUrl).hostname);
              return createFixtureFetch("challenge", 202, "text/html")(rawUrl);
            },
          },
        ),
      (err: unknown) => {
        assert.ok(err instanceof WebSearchError);
        assert.equal(err.kind, "challenge");
        assert.equal(err.httpStatus, 202);
        return true;
      },
    );
    assert.ok(seenHosts.every((host) => host.includes("duckduckgo")));

    const dossier = await runDeepResearch(
      {
        topic: "sapbot challenge",
        queries: ["sapbot challenge"],
        providerOverride: "duckduckgo",
        fallbackPolicy: "strict",
        signal: new AbortController().signal,
      },
      {
        env: {},
        fetchFn: async (rawUrl) => createFixtureFetch("challenge", 202, "text/html")(rawUrl),
      },
    );
    assert.equal(dossier.status, "failed");
    assert.equal(dossier.sources.length, 0);
    assert.equal(dossier.conclusionAllowed, false);
    assert.ok(dossier.hint?.includes("Do not conclude"));
    assert.equal(dossier.failedQueries[0]?.kind, "challenge");
  });
});
