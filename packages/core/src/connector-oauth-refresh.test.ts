import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { ConnectorsManager } from "./services/connectors-manager.js";
import {
  ExternalOAuthConnectorManager,
  type OAuthConnectorProviderSpec,
} from "./services/external-oauth-connector.js";
import { GOOGLE_WORKSPACE_OAUTH_SPEC } from "./services/google-workspace-connector.js";
import { SapBotDatabase } from "./storage/database.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-oauth-refresh-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Connector OAuth refresh and multi-account auth", () => {
  it("does not persist a gh CLI token as a static PAT and stays disconnected after logout", async () => {
    const root = makeTempDir();
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    try {
      const connectors = new ConnectorsManager(db);
      db.saveConnectorConfig("github", { authMethod: "gh_cli", optedOut: false });
      const stored = db.getConnectorConfig<{ token?: string; authMethod?: string }>("github");
      assert.equal(stored?.token, undefined);
      assert.equal(stored?.authMethod, "gh_cli");

      await connectors.disconnectGitHub();
      const after = db.getConnectorConfig<{ optedOut?: boolean; token?: string }>("github");
      assert.equal(after?.optedOut, true);
      assert.equal(after?.token, undefined);
      const status = await connectors.getGitHubStatus();
      assert.equal(status.authState === "connected", false);
      assert.equal(status.patConfigured, false);
    } finally {
      db.close();
    }
  });

  it("keeps a subscription account intact when saving a separate API key", () => {
    const root = makeTempDir();
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    try {
      db.createProviderAccount({
        providerId: "openai",
        label: "ChatGPT Plus",
        authType: "subscription",
        profileDir: path.join(root, "openai-profile"),
        priority: 0,
        activate: true,
      });
      db.saveProviderCredential({ providerId: "openai", apiKey: "openai-test-separate-api-key-value" });
      const accounts = db.listProviderAccounts("openai");
      const subscription = accounts.find((account) => account.authType === "subscription");
      const apiKeyAccount = accounts.find((account) => account.authType === "api-key");
      assert.ok(subscription);
      assert.equal(subscription?.hasApiKey, false);
      assert.ok(apiKeyAccount);
      assert.equal(apiKeyAccount?.hasApiKey, true);
      db.clearProviderApiKey("openai");
      const afterClear = db.listProviderAccounts("openai");
      assert.equal(
        afterClear.some((account) => account.authType === "api-key"),
        false,
      );
      assert.equal(
        afterClear.some((account) => account.authType === "subscription"),
        true,
      );
    } finally {
      db.close();
    }
  });

  it("clears previous account identity when completing a new OAuth flow", async () => {
    const root = makeTempDir();
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const originalFetch = globalThis.fetch;
    try {
      const oauth = new ExternalOAuthConnectorManager(db);
      const spec: OAuthConnectorProviderSpec = {
        ...GOOGLE_WORKSPACE_OAUTH_SPEC,
        tokenEndpoint: "https://oauth.example.test/token",
      };
      oauth.saveConfig(spec, { clientId: "client-id", clientSecret: "client-secret" });
      db.saveConnectorConfig(spec.storageKey, {
        ...(oauth.getStoredRecord(spec) ?? {}),
        clientId: "client-id",
        clientSecret: "client-secret",
        scopes: ["openid"],
        accessToken: "old-access",
        refreshToken: "old-refresh",
        accountId: "old-account",
        accountEmail: "old@example.com",
        accountName: "Old Account",
        updatedAt: new Date().toISOString(),
      });
      const flow = await oauth.startOAuthFlow(spec, {
        redirectUri: "http://127.0.0.1:43820/oauth/callback",
      });
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            access_token: "new-access-token",
            refresh_token: "new-refresh-token",
            expires_in: "3600",
            token_type: "Bearer",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch;
      await oauth.completeFlow(flow.flowId, `code-1`);
      const stored = oauth.getStoredRecord(spec);
      assert.equal(stored?.accessToken, "new-access-token");
      assert.equal(stored?.accountId, undefined);
      assert.equal(stored?.accountEmail, undefined);
      assert.equal(stored?.accountName, undefined);
    } finally {
      globalThis.fetch = originalFetch;
      db.close();
    }
  });

  it("does not rewrite tokens after disconnect while a refresh is in flight", async () => {
    const root = makeTempDir();
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const originalFetch = globalThis.fetch;
    try {
      const oauth = new ExternalOAuthConnectorManager(db);
      const spec: OAuthConnectorProviderSpec = {
        ...GOOGLE_WORKSPACE_OAUTH_SPEC,
        tokenEndpoint: "https://oauth.example.test/token",
      };
      db.saveConnectorConfig(spec.storageKey, {
        clientId: "client-id",
        clientSecret: "client-secret",
        scopes: ["openid"],
        accessToken: "expired-access",
        refreshToken: "refresh-token",
        expiresAtMs: Date.now() - 1000,
        updatedAt: new Date().toISOString(),
      });
      let release: (() => void) | undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      globalThis.fetch = (async () => {
        await gate;
        return new Response(JSON.stringify({ access_token: "resurrected-token", expires_in: 3600 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;
      const pending = oauth.getValidAccessToken(spec, true);
      oauth.disconnect(spec);
      release?.();
      await assert.rejects(() => pending, /disconnected|refresh failed/i);
      const stored = oauth.getStoredRecord(spec);
      assert.equal(stored?.accessToken, undefined);
    } finally {
      globalThis.fetch = originalFetch;
      db.close();
    }
  });

  it("reports Composio parameter errors separately from provider outages", async () => {
    const root = makeTempDir();
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const originalFetch = globalThis.fetch;
    try {
      const connectors = new ConnectorsManager(db);
      db.saveConnectorConfig("composio", { apiKey: "composio-test-key", accountLabel: "Demo" });
      globalThis.fetch = (async () => new Response("bad request", { status: 422 })) as typeof fetch;
      const result = await connectors.listComposioActions({ query: "missing-action" });
      assert.equal(result.ok, false);
      assert.match(result.error ?? "", /parameters were rejected/);
      assert.equal(connectors.getComposioStatus().authState, "connected");
    } finally {
      globalThis.fetch = originalFetch;
      db.close();
    }
  });
});
