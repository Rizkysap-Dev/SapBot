import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  diagnoseAuthFailure,
  extractAcpElicitationUrl,
  forwardLoopbackOAuthCallback,
  isSafeLoopbackCallbackUrl,
  parseAcpAuthMethods,
  parseAuthOutputSignals,
  stripAnsiControlSequences,
} from "./providers/provider-auth-flow.js";
import { SapBotDatabase } from "./storage/database.js";
import { HOST_CLI_SESSION_ENV_KEYS, stripInternalProcessEnv } from "./tools/tool-security.js";

const tempDirs: string[] = [];

function createTempDb(): SapBotDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sapbot-auth-flow-"));
  tempDirs.push(dir);
  return new SapBotDatabase(path.join(dir, "sapbot.sqlite"));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Unified In-App Provider Auth, Callback Forwarder, ACP Elicitation & Host Session Hygiene", () => {
  it("strips host CLI session and Electron internal env keys from child process environments", () => {
    const pollutedEnv: NodeJS.ProcessEnv = {
      PATH: "/usr/local/bin:/usr/bin",
      HOME: "/Users/test",
      OPENAI_API_KEY: "sk-live-test",
      ELECTRON_RUN_AS_NODE: "1",
      SAPBOT_VAULT_KEY: "super-secret-master-key",
      CLAUDECODE: "1",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CLAUDE_CODE_SESSION_ID: "host-session-123",
      CLAUDE_CODE_HOST_SESSION_ID: "host-parent-456",
      CLAUDE_CODE_CHILD_SESSION: "1",
      CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/claude.sock",
      CLAUDE_CODE_MESSAGING_TOKEN: "tok-xyz",
      CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "desktop-parent",
    };

    const cleaned = stripInternalProcessEnv(pollutedEnv);
    assert.equal(cleaned.PATH, "/usr/local/bin:/usr/bin");
    assert.equal(cleaned.HOME, "/Users/test");
    assert.equal(cleaned.OPENAI_API_KEY, "sk-live-test");
    assert.equal(cleaned.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(cleaned.SAPBOT_VAULT_KEY, undefined);

    for (const key of HOST_CLI_SESSION_ENV_KEYS) {
      assert.equal(cleaned[key], undefined, `Expected ${key} to be stripped`);
    }
  });

  it("parses OAuth URLs, loopback callback redirects, and Device Code OTPs from CLI output with ANSI escapes", () => {
    const rawOAuthOutput = [
      "\u001B[32mStarting authentication...\u001B[0m",
      "Open this URL in your browser to sign in:",
      "https://auth.openai.com/authorize?client_id=app_123&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&response_type=code&state=st_999",
      "Waiting for authentication callback on localhost:1455...",
    ].join("\n");

    const cleanText = stripAnsiControlSequences(rawOAuthOutput);
    assert.ok(!cleanText.includes("\u001B[32m"));

    const oauthSignals = parseAuthOutputSignals(rawOAuthOutput);
    assert.ok(oauthSignals.authorizationUrl?.startsWith("https://auth.openai.com/authorize"));
    assert.equal(oauthSignals.acceptsCallbackUrl, true);

    const rawDeviceCodeOutput = [
      "To continue signing in with your device:",
      "Visit https://github.com/login/device and enter code: WXYZ-9876",
      "Paste the authorization code here if prompted:",
    ].join("\n");

    const deviceSignals = parseAuthOutputSignals(rawDeviceCodeOutput);
    assert.equal(deviceSignals.verificationUri, "https://github.com/login/device");
    assert.equal(deviceSignals.userCode, "WXYZ-9876");
    assert.equal(deviceSignals.acceptsInput, true);
  });

  it("diagnoses common OAuth and subscription failure patterns with actionable messages", () => {
    const timeoutDiag = diagnoseAuthFailure(
      "Open https://claude.ai/oauth/authorize?redirect_uri=http://localhost:54545/callback\nWaiting for authentication... ETIMEDOUT",
      1,
    );
    assert.ok(timeoutDiag?.includes("OAuth network handshake timed out"));

    const subDiag = diagnoseAuthFailure("Error: SUBSCRIPTION_REQUIRED: Active plan required", 1);
    assert.ok(subDiag?.includes("active paid subscription"));

    const deniedDiag = diagnoseAuthFailure("OAuth error: access_denied by user", 1);
    assert.ok(deniedDiag?.includes("denied or cancelled"));
  });

  it("validates and forwards loopback OAuth callback URLs to the local CLI listener", async () => {
    assert.equal(isSafeLoopbackCallbackUrl("https://evil.example.com/callback?code=abc&state=123"), null);
    assert.ok(
      isSafeLoopbackCallbackUrl("http://localhost:1455/auth/callback?code=abc123&state=xyz") instanceof URL,
    );
    assert.ok(
      isSafeLoopbackCallbackUrl("http://127.0.0.1:54545/callback?error=access_denied") instanceof URL,
    );

    let receivedPath = "";
    const server = http.createServer((req, res) => {
      receivedPath = req.url ?? "";
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>Login complete</body></html>");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const callbackUrl = `http://127.0.0.1:${address.port}/auth/callback?code=oauth_code_777&state=state_888`;

    try {
      const forwarded = await forwardLoopbackOAuthCallback(callbackUrl);
      assert.equal(forwarded.ok, true);
      assert.equal(forwarded.status, 200);
      assert.equal(receivedPath, "/auth/callback?code=oauth_code_777&state=state_888");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("parses ACP authMethods and extracts URL elicitation requests", () => {
    const methods = parseAcpAuthMethods({
      protocolVersion: 1,
      authMethods: [
        {
          id: "oauth-browser",
          name: "Browser OAuth",
          description: "Sign in via browser",
          type: "agent",
        },
        {
          id: "cli-login",
          name: "Terminal Login",
          type: "terminal",
        },
      ],
    });

    assert.equal(methods.length, 2);
    assert.equal(methods[0]?.id, "oauth-browser");
    assert.equal(methods[0]?.type, "agent");
    assert.equal(methods[1]?.id, "cli-login");
    assert.equal(methods[1]?.type, "terminal");

    const elicitation = extractAcpElicitationUrl({
      id: 42,
      jsonrpc: "2.0",
      method: "elicitation/create",
      params: {
        mode: "url",
        message: "Complete Google sign-in in your browser",
        url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=test",
      },
    });
    assert.ok(elicitation);
    assert.equal(elicitation.url, "https://accounts.google.com/o/oauth2/v2/auth?client_id=test");
    assert.equal(elicitation.message, "Complete Google sign-in in your browser");
    assert.equal(elicitation.requestId, 42);
  });

  it("resolves vault:<itemId> secret references transparently for provider credentials", () => {
    const db = createTempDb();
    const vaultItem = db.createVaultItem({
      label: "Anthropic Production Key",
      itemType: "api-key",
      username: "anthropic",
      secret: "sk-ant-vault-resolved-secret-999",
      domain: "api.anthropic.com",
      notes: "ENV=ANTHROPIC_API_KEY",
    });

    db.saveProviderCredential({
      providerId: "claude",
      apiKey: `vault:${vaultItem.id}`,
      defaultModel: "claude-sonnet-4-6",
    });

    const summary = db.listProviderCredentialSummaries().find((c) => c.providerId === "claude");
    assert.ok(summary);
    assert.equal(summary.hasApiKey, true);

    const resolved = db.getProviderCredential("claude");
    assert.ok(resolved);
    assert.equal(resolved.apiKey, "sk-ant-vault-resolved-secret-999");
  });
});
