import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDeepResearchQueries,
  executeWebSearch,
  normalizeUrlForDedup,
  type PublicFetchFn,
  parseDuckDuckGoHtmlResults,
  runDeepResearch,
  WebSearchError,
} from "./index.js";

function fixtureFetch(body: string, status = 200, contentType = "text/html"): PublicFetchFn {
  return async (url) => ({
    finalUrl: new URL(url),
    response: new Response(body, { status, headers: { "content-type": contentType } }),
  });
}

describe("SB-026 to SB-028 (and SB-001/007/008/009/013/017): Web Search parser precision & research status honesty", () => {
  const linkA = '<a href="https://example.org/a" class="result__a">A</a>';
  const linkB = '<a class="result__a" href="https://example.org/b">B</a>';
  const snippetB = '<a class="result__snippet">for B</a>';

  it("SB-027: extracts snippets inside nested wrapper divs without shifting snippets onto earlier results (SB-017)", () => {
    const nested = parseDuckDuckGoHtmlResults(`${linkB}<div class="body">${snippetB}</div>`, 6);
    assert.equal(nested.length, 1);
    assert.equal(nested[0]?.title, "B");
    assert.equal(nested[0]?.snippet, "for B");

    const pair = parseDuckDuckGoHtmlResults(
      `${linkA}${linkB}<div class="body"><div class="inner">${snippetB}</div></div>`,
      6,
    );
    assert.equal(pair.length, 2);
    assert.equal(pair[0]?.title, "A");
    assert.equal(pair[0]?.snippet, "");
    assert.equal(pair[1]?.title, "B");
    assert.equal(pair[1]?.snippet, "for B");
  });

  it("SB-028: excludes links inside nested div.result--ad containers while retaining subsequent organic results", () => {
    const html = `<div class="result--ad"><div class="body"><div class="wrap">${linkA}</div></div></div>${linkB}${snippetB}`;
    const results = parseDuckDuckGoHtmlResults(html, 6);
    assert.equal(results.length, 1);
    assert.equal(results[0]?.title, "B");
    assert.equal(results[0]?.url, "https://example.org/b");
    assert.equal(results[0]?.snippet, "for B");
  });

  it("SB-026: distinguishes genuine anti-bot challenges, valid results mentioning h-captcha, confirmed empty pages, and foreign markup with title/input query echo", async () => {
    const baseReq = {
      query: "audit",
      providerOverride: "duckduckgo" as const,
      signal: new AbortController().signal,
    };

    // Valid search result mentioning "h-captcha" must succeed (NOT false challenge)
    const captchaMention = await executeWebSearch(baseReq, {
      fetchFn: fixtureFetch(`${linkA}<a class="result__snippet">How to install h-captcha</a>`, 200),
    });
    assert.equal(captchaMention.status, "ok");
    assert.equal(captchaMention.results.length, 1);
    assert.ok(captchaMention.results[0]?.snippet.includes("h-captcha"));

    // Genuine HTTP 202 challenge is reported honestly as challenge (never bypassed)
    await assert.rejects(
      () => executeWebSearch(baseReq, { fetchFn: fixtureFetch('<div id="challenge-form">', 202) }),
      (err: unknown) => err instanceof WebSearchError && err.kind === "challenge",
    );

    // HTTP 200 challenge page without organic results is reported as challenge
    await assert.rejects(
      () =>
        executeWebSearch(baseReq, {
          fetchFn: fixtureFetch(
            '<div id="challenge-form">Please complete the following challenge</div>',
            200,
          ),
        }),
      (err: unknown) => err instanceof WebSearchError && err.kind === "challenge",
    );

    // Foreign markup echoing "no results" ONLY inside <title> or <input value> must classify as markup_changed
    await assert.rejects(
      () =>
        executeWebSearch(baseReq, {
          fetchFn: fixtureFetch("<title>no results</title><main>unknown format</main>", 200),
        }),
      (err: unknown) => err instanceof WebSearchError && err.kind === "markup_changed",
    );
    await assert.rejects(
      () =>
        executeWebSearch(baseReq, {
          fetchFn: fixtureFetch('<input name="q" value="no results" /><main>foreign layout</main>', 200),
        }),
      (err: unknown) => err instanceof WebSearchError && err.kind === "markup_changed",
    );

    // Legitimate empty result body still returns confirmed empty
    const empty = await executeWebSearch(baseReq, {
      fetchFn: fixtureFetch('<div class="no-results">No results</div>', 200),
    });
    assert.equal(empty.status, "empty");
    assert.equal(empty.results.length, 0);
  });

  it("preserves SB-007 strict config, SB-008 partial deep research reporting, SB-009 URL dedup, and SB-013 query dedup", async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        executeWebSearch(
          { query: "audit", providerOverride: "searxng", signal: new AbortController().signal },
          {
            env: {},
            fetchFn: async (url) => {
              calls += 1;
              return fixtureFetch(linkA)(url);
            },
          },
        ),
      (err: unknown) => err instanceof WebSearchError && err.kind === "misconfigured",
    );
    assert.equal(calls, 0);

    // Deep Research reports valid sources alongside partial query/fetch failures
    const research = await runDeepResearch(
      {
        topic: "audit",
        queries: ["q-ok", "q-challenge"],
        providerOverride: "duckduckgo",
        signal: new AbortController().signal,
      },
      {
        fetchFn: async (url) => {
          if (url.includes("q-challenge")) {
            return fixtureFetch('<div id="challenge-form">', 202)(url);
          }
          if (url.includes("duckduckgo.com")) {
            return fixtureFetch(`${linkB}<div class="body">${snippetB}</div>`)(url);
          }
          return fixtureFetch("<p>Hello World</p>", 200, "text/html")(url);
        },
      },
    );
    assert.equal(research.status, "partial");
    assert.equal(research.sources.length, 1);
    assert.equal(research.sources[0]?.fetchStatus, "ok");
    assert.equal(research.failedQueries.length, 1);
    assert.equal(research.failedQueries[0]?.kind, "challenge");

    // SB-009 & SB-013 regression controls
    assert.equal(
      normalizeUrlForDedup("https://example.com/?refId=a") ===
        normalizeUrlForDedup("https://example.com/?refId=b"),
      false,
    );
    assert.equal(
      normalizeUrlForDedup("https://example.com/?utm_source=a") ===
        normalizeUrlForDedup("https://example.com/?utm_source=b"),
      true,
    );
    assert.deepEqual(buildDeepResearchQueries("audit", ["a", "a", "b", "c", "d", "e"]), [
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
  });
});
