import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { isGitHubConnectorConnected } from "@sapbot/contracts";
import { ConnectorsManager, SapBotDatabase } from "./index.js";
import { classifyConnectorHttpStatus, formatConnectorAuthError } from "./services/connector-auth-status.js";

const tempDirs: string[] = [];

function createManager() {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-connector-auth-")));
  tempDirs.push(dir);
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  db.saveConnectorConfig("github", {
    token: "ghp_fixture_token_1234567890",
    login: "fixture",
    name: "Fixture",
  });
  return { db, manager: new ConnectorsManager(db) };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Connector auth status classification", () => {
  it("maps HTTP 401/403/429/5xx to distinct auth states", () => {
    assert.equal(classifyConnectorHttpStatus(401), "expired");
    assert.equal(classifyConnectorHttpStatus(403), "insufficient_permissions");
    assert.equal(
      classifyConnectorHttpStatus(403, {
        get: (name) => (name.toLowerCase() === "x-ratelimit-remaining" ? "0" : null),
      }),
      "rate_limited",
    );
    assert.equal(classifyConnectorHttpStatus(429), "rate_limited");
    assert.equal(classifyConnectorHttpStatus(503), "provider_unavailable");
    assert.match(
      formatConnectorAuthError("GitHub", "code search", 401, "expired", true),
      /not an empty result/i,
    );
    assert.equal(
      isGitHubConnectorConnected({
        ghAuthenticated: false,
        authState: "expired",
        patConfigured: true,
      } as never),
      false,
    );
  });

  it("reports an expired stored GitHub token without treating the connector as connected", async () => {
    const { db, manager } = createManager();
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.github.com/user") && !url.includes("/repos")) {
        return new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;
    try {
      const status = await manager.getGitHubStatus();
      assert.equal(status.patConfigured, true);
      assert.equal(status.ghAuthenticated, false);
      assert.equal(status.authState, "expired");
      assert.equal(status.reconnectRequired, true);
      assert.match(status.error ?? "", /expired or was revoked/);
      assert.match(status.error ?? "", /did not fall back/);
      assert.equal(isGitHubConnectorConnected(status), false);
    } finally {
      globalThis.fetch = origFetch;
      db.close();
    }
  });

  it("keeps empty GitHub search results distinct from 401/403/429 failures and never returns an empty issue list for auth errors", async () => {
    const { db, manager } = createManager();
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch;
      const empty = await manager.searchGitHubCodeWithDiagnostics("no-such-symbol");
      assert.equal(empty.status, "empty");
      assert.equal(empty.items.length, 0);

      globalThis.fetch = (async () => new Response("{}", { status: 401 })) as typeof fetch;
      await assert.rejects(
        () => manager.searchGitHubCodeWithDiagnostics("auth-check"),
        /expired or was revoked/,
      );
      await assert.rejects(() => manager.listGitHubIssues("owner/repo"), /expired or was revoked/);
      await assert.rejects(() => manager.listGitHubPullRequests("owner/repo"), /expired or was revoked/);

      globalThis.fetch = (async () => new Response("{}", { status: 403 })) as typeof fetch;
      await assert.rejects(() => manager.searchGitHubCode("auth-check"), /missing required permissions/);

      globalThis.fetch = (async () => new Response("{}", { status: 429 })) as typeof fetch;
      await assert.rejects(() => manager.listGitHubPullRequests("owner/repo"), /rate limit reached/);
    } finally {
      globalThis.fetch = origFetch;
      db.close();
    }
  });
});
