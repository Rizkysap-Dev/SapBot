import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  formatProviderDisplayTitle,
  getProviderCapabilities,
  getProviderDescriptor,
  PROVIDER_IDS,
  supportsTerminalSubscriptionLogin,
} from "@sapbot/contracts";
import { buildProviderAccountProcessConfig } from "./providers/account-discovery.js";
import {
  diagnoseAuthFailure,
  extractAcpElicitationUrl,
  forwardLoopbackOAuthCallback,
  isSafeLoopbackCallbackUrl,
  ProviderAuthFlowManager,
  parseAcpAuthMethods,
  parseAuthOutputSignals,
  stripAnsiControlSequences,
} from "./providers/provider-auth-flow.js";
import {
  installManagedProviderRuntime,
  removeManagedProviderRuntime,
} from "./services/managed-runtime-installer.js";
import { estimateModelCostUsd, hasKnownModelPricing } from "./storage/account-pool-store.js";
import { SapBotDatabase } from "./storage/database.js";
import {
  HOST_CLI_SESSION_ENV_KEYS,
  isProtectedSapBotSystemFile,
  stripInternalProcessEnv,
} from "./tools/tool-security.js";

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
      SAPBOT_DATA_DIR: "/data/sapbot",
      SAPBOT_DB_PATH: "/data/sapbot/sapbot.db",
      SAPBOT_VAULT_KEY_PATH: "/data/sapbot/.vault-key",
      SAPBOT_CONFIRMED_AUTH_DIR: "/data/sapbot/provider-auth-confirmed",
      SAPBOT_BRIDGE_PORT: "4820",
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
    assert.equal(cleaned.SAPBOT_DATA_DIR, undefined);
    assert.equal(cleaned.SAPBOT_DB_PATH, undefined);
    assert.equal(cleaned.SAPBOT_VAULT_KEY_PATH, undefined);
    assert.equal(cleaned.SAPBOT_CONFIRMED_AUTH_DIR, undefined);
    assert.equal(cleaned.SAPBOT_BRIDGE_PORT, undefined);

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

  it("exposes honest capability profiles across all provider categories", () => {
    for (const id of ["codex", "claude", "antigravity", "gemini", "grok"]) {
      const caps = getProviderCapabilities(id);
      assert.equal(caps.supportsMultiAccountOAuth, true, `${id} should support isolated multi-account OAuth`);
      assert.equal(caps.supportsManagedInstall, true, `${id} should be installable`);
    }
    for (const id of ["cursor", "mistral", "cline", "devin", "copilot", "kimi", "hermes"]) {
      const caps = getProviderCapabilities(id);
      assert.equal(caps.supportsMultiAccountOAuth, false, `${id} OAuth must be treated as single-account`);
    }
    const agyCaps = getProviderCapabilities("antigravity");
    assert.equal(agyCaps.authStrategy, "acp");
    assert.equal(agyCaps.acpPrimaryAuthMethod, "oauth-personal");

    const openCodeCaps = getProviderCapabilities("opencode");
    assert.equal(openCodeCaps.noAuthRequired, true);
    assert.equal(openCodeCaps.headlessAuthSupported, false);
    assert.equal(openCodeCaps.authStrategy, "free-or-key");

    const openAiCaps = getProviderCapabilities("openai");
    assert.equal(openAiCaps.authStrategy, "api-key");
    assert.equal(openAiCaps.supportsManagedInstall, false);

    const agyProc = buildProviderAccountProcessConfig("antigravity", "/tmp/sapbot-agy-iso");
    assert.equal(agyProc.extraEnv.WSL_DISTRO_NAME, "SapBot");
    assert.equal(agyProc.extraEnv.GEMINI_CLI_HOME, "/tmp/sapbot-agy-iso");
    assert.equal(agyProc.extraEnv.XDG_CONFIG_HOME, path.join("/tmp/sapbot-agy-iso", "config"));
    assert.equal(agyProc.extraEnv.XDG_DATA_HOME, path.join("/tmp/sapbot-agy-iso", "data"));

    const geminiCaps = getProviderCapabilities("gemini");
    assert.equal(geminiCaps.authStrategy, "acp");
    assert.equal(geminiCaps.acpPrimaryAuthMethod, "oauth-personal");

    // Ensure every CLI/subscription provider keeps Terminal/subscription capability & readable labels
    assert.equal(formatProviderDisplayTitle("codex"), "ChatGPT (Codex)");
    assert.equal(formatProviderDisplayTitle("antigravity"), "Antigravity");
    assert.equal(formatProviderDisplayTitle("gemini"), "Gemini CLI");
    assert.equal(formatProviderDisplayTitle("mistral"), "Mistral (Mistral Vibe)");
    assert.equal(formatProviderDisplayTitle("openai"), "OpenAI / Custom API");
    assert.equal(getProviderCapabilities("openai").policyEnforcementScope, "full");
    assert.equal(getProviderCapabilities("codex").policyEnforcementScope, "native-with-cli");
    assert.equal(getProviderCapabilities("antigravity").policyEnforcementScope, "delegated-cli");
    assert.equal(supportsTerminalSubscriptionLogin("pi"), true);
    assert.equal(supportsTerminalSubscriptionLogin("codex"), true);
    assert.equal(supportsTerminalSubscriptionLogin("openai"), false);
    for (const id of PROVIDER_IDS) {
      const caps = getProviderCapabilities(id);
      if (caps.authStrategy === "acp" || caps.authStrategy === "browser" || caps.authStrategy === "device") {
        assert.equal(caps.headlessAuthSupported, true, `${id} should always expose subscription auth`);
      }
    }
  });

  it("reports allAccountsLimited when all pool accounts are cooling down and keeps cost estimates honest", () => {
    const db = createTempDb();
    const a1 = db.createProviderAccount({
      providerId: "codex",
      label: "Acct A",
      authType: "subscription",
      priority: 0,
      activate: true,
    });
    const a2 = db.createProviderAccount({
      providerId: "codex",
      label: "Acct B",
      authType: "subscription",
      priority: 1,
      activate: false,
    });

    assert.equal(db.pickAvailableAccount("codex").allAccountsLimited, false);
    db.markProviderAccountRateLimited(a1.id, 300, "429 rate limit");
    const withOneLeft = db.pickAvailableAccount("codex");
    assert.equal(withOneLeft.allAccountsLimited, false);
    assert.equal(withOneLeft.accountId, a2.id);

    db.markProviderAccountRateLimited(a2.id, 120, "429 rate limit");
    const noneLeft = db.pickAvailableAccount("codex");
    assert.equal(noneLeft.allAccountsLimited, true);
    assert.ok(noneLeft.nextResetAt);

    // Honest cost estimation: subscription plans & local models = $0, unknown pricing = $0
    assert.equal(estimateModelCostUsd("codex", "gpt-5.4", 10_000, 2_000, "subscription"), 0);
    assert.equal(estimateModelCostUsd("ollama", "llama3", 10_000, 2_000, "local"), 0);
    assert.equal(estimateModelCostUsd("openrouter", "mystery-custom-v9", 10_000, 2_000, "api-key"), 0);
    assert.equal(hasKnownModelPricing("openrouter", "mystery-custom-v9"), false);
    assert.ok(estimateModelCostUsd("anthropic", "claude-sonnet-4-6", 1_000_000, 0, "api-key") > 0);
  });

  it("extracts loopbackPort for OAuth relay and avoids headless TUI hangs for OpenCode", async () => {
    const signals = parseAuthOutputSignals(
      "Visit https://auth.openai.com/oauth/authorize?client_id=test&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&state=abc",
    );
    assert.equal(signals.acceptsCallbackUrl, true);
    assert.equal(signals.loopbackPort, 1455);

    const mgr = new ProviderAuthFlowManager();
    try {
      const ocRes = await mgr.startSignInFlow("opencode", "browser");
      assert.equal(ocRes.ok, true);
      assert.equal(ocRes.flow?.phase, "succeeded");

      const oaiRes = await mgr.startSignInFlow("openai", "browser");
      assert.equal(oaiRes.ok, false);
      assert.equal(oaiRes.flow?.phase, "failed");
    } finally {
      mgr.dispose();
    }
  });

  it("downloads, SHA-256 verifies, installs, and removes managed Antigravity and Grok runtimes", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "sapbot-managed-rt-"));
    tempDirs.push(workDir);
    const runtimesRoot = path.join(workDir, "runtimes");

    // Build real tar.gz archive containing executable `antigravity`
    const pkgSrcDir = path.join(workDir, "pkg-src");
    fs.mkdirSync(pkgSrcDir, { recursive: true });
    const binSrc = path.join(pkgSrcDir, "antigravity");
    fs.writeFileSync(binSrc, "#!/bin/sh\necho antigravity 1.5.4\n", { mode: 0o755 });
    const tarballPath = path.join(workDir, "agy_cli_linux_x64.tar.gz");
    execFileSync("tar", ["-czf", tarballPath, "-C", pkgSrcDir, "antigravity"]);
    const tarballBytes = fs.readFileSync(tarballPath);
    const validSha256 = createHash("sha256").update(tarballBytes).digest("hex");

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://api.github.com/repos/google-antigravity/antigravity-cli/releases/latest") {
        return new Response(
          JSON.stringify({
            tag_name: "1.5.4",
            assets: [
              {
                name: "agy_cli_linux_x64.tar.gz",
                browser_download_url:
                  "https://github.com/google-antigravity/antigravity-cli/releases/download/1.5.4/agy_cli_linux_x64.tar.gz",
                digest: `sha256:${validSha256}`,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("agy_cli_linux_x64.tar.gz")) {
        return new Response(tarballBytes, { status: 200 });
      }
      if (url === "https://x.ai/cli/stable") {
        return new Response("1.0.22\n", { status: 200 });
      }
      if (url === "https://x.ai/cli/grok-1.0.22-linux-x86_64") {
        return new Response(Buffer.from("#!/bin/sh\necho grok 1.0.22\n"), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const agyRes = await installManagedProviderRuntime("antigravity", {
      fetchImpl: mockFetch,
      runtimesRoot,
      platform: "linux",
      arch: "x64",
    });
    assert.ok(agyRes?.ok);
    assert.equal(agyRes.version, "1.5.4");
    assert.ok(agyRes.binaryPath && fs.existsSync(agyRes.binaryPath));

    const grokRes = await installManagedProviderRuntime("grok", {
      fetchImpl: mockFetch,
      runtimesRoot,
      platform: "linux",
      arch: "x64",
    });
    assert.ok(grokRes?.ok);
    assert.equal(grokRes.version, "1.0.22");
    assert.ok(grokRes.binaryPath && fs.existsSync(grokRes.binaryPath));

    // Reject SHA-256 mismatch
    const tamperedFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://api.github.com/repos/google-antigravity/antigravity-cli/releases/latest") {
        return new Response(
          JSON.stringify({
            tag_name: "1.5.4",
            assets: [
              {
                name: "agy_cli_linux_x64.tar.gz",
                browser_download_url:
                  "https://github.com/google-antigravity/antigravity-cli/releases/download/1.5.4/agy_cli_linux_x64.tar.gz",
                digest: `sha256:${"0".repeat(64)}`,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return mockFetch(input);
    };
    await assert.rejects(
      () =>
        installManagedProviderRuntime("antigravity", {
          fetchImpl: tamperedFetch,
          runtimesRoot,
          platform: "linux",
          arch: "x64",
        }),
      /SHA-256 verification failed/,
    );

    const dataDirSentinel = path.join(workDir, "live-data-dir", "provider-runtimes", "antigravity");
    fs.mkdirSync(dataDirSentinel, { recursive: true });
    fs.writeFileSync(path.join(dataDirSentinel, "sentinel"), "keep-me");
    const prevEnvDataDir = process.env.SAPBOT_DATA_DIR;
    process.env.SAPBOT_DATA_DIR = path.join(workDir, "live-data-dir");
    try {
      assert.equal(await removeManagedProviderRuntime("antigravity", runtimesRoot), true);
      assert.equal(fs.existsSync(path.join(runtimesRoot, "antigravity")), false);
      assert.equal(fs.existsSync(path.join(dataDirSentinel, "sentinel")), true);
    } finally {
      if (prevEnvDataDir === undefined) delete process.env.SAPBOT_DATA_DIR;
      else process.env.SAPBOT_DATA_DIR = prevEnvDataDir;
    }
  });

  it("captures xdg-open / BROWSER OAuth URLs via per-flow shim for ACP and piped CLIs without cancelling", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "sapbot-shim-auth-"));
    tempDirs.push(workDir);

    // 1) Mock Antigravity ACP binary: responds to initialize + authenticate by calling xdg-open
    //    and waiting on xdg-open exit instead of sending an ACP URL elicitation message.
    const mockAcpScript = path.join(workDir, "mock-agy-acp.js");
    fs.writeFileSync(
      mockAcpScript,
      `#!/usr/bin/env node
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        authMethods: [{ id: "oauth-personal", name: "Log in with Google", type: "browser" }],
      },
    }) + "\\n");
  } else if (msg.method === "authenticate") {
    const child = spawn("xdg-open", [
      "https://accounts.google.com/o/oauth2/auth?client_id=test&redirect_uri=http%3A%2F%2Flocalhost%3A45678%2Fauth%2Fcallback&state=st1",
    ], { stdio: "ignore" });
    child.on("exit", (code) => {
      if (code === 0) {
        setTimeout(() => {}, 10000);
      } else {
        process.stdout.write(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32800, message: "Sign-in was cancelled." },
        }) + "\\n");
        process.exit(0);
      }
    });
  }
});
`,
      { mode: 0o755 },
    );

    // 2) Mock Piped CLI binary: invokes $BROWSER silently without printing the OAuth URL to stdout.
    const mockPipedScript = path.join(workDir, "mock-claude-login.js");
    fs.writeFileSync(
      mockPipedScript,
      `#!/usr/bin/env node
const { spawn } = require("node:child_process");
const browser = process.env.BROWSER || "xdg-open";
spawn(browser, [
  "https://claude.com/cai/oauth/authorize?client_id=test&redirect_uri=http%3A%2F%2F127.0.0.1%3A54545%2Fcallback&state=st2",
], { stdio: "ignore" });
setTimeout(() => {}, 10000);
`,
      { mode: 0o755 },
    );

    const mgr = new ProviderAuthFlowManager();
    try {
      const acpRes = await mgr.startSignInFlow("antigravity", "browser", {
        authMethodId: "oauth-personal",
        openBrowser: false,
        useBrowserCaptureShim: true,
        executablePathOverride: mockAcpScript,
      });
      assert.equal(acpRes.ok, true);
      assert.equal(acpRes.flow?.phase, "waiting_browser");
      assert.ok(acpRes.flow?.authorizationUrl?.startsWith("https://accounts.google.com/o/oauth2/auth"));
      assert.equal(acpRes.flow?.loopbackPort, 45678);
      assert.equal(acpRes.flow?.acceptsCallbackUrl, true);
      assert.equal(acpRes.flow?.browserOpenedOnHost, false);
      if (acpRes.flow) {
        mgr.cancelFlow(acpRes.flow.flowId);
      }

      const pipedRes = await mgr.startSignInFlow("claude", "browser", {
        openBrowser: false,
        useBrowserCaptureShim: true,
        executablePathOverride: mockPipedScript,
      });
      assert.equal(pipedRes.ok, true);
      assert.equal(pipedRes.flow?.phase, "waiting_browser");
      assert.ok(pipedRes.flow?.authorizationUrl?.startsWith("https://claude.com/cai/oauth/authorize"));
      assert.equal(pipedRes.flow?.loopbackPort, 54545);
      assert.equal(pipedRes.flow?.acceptsCallbackUrl, true);
      if (pipedRes.flow) {
        mgr.cancelFlow(pipedRes.flow.flowId);
      }
    } finally {
      mgr.dispose();
    }

    assert.ok(diagnoseAuthFailure("Sign-in was cancelled. (code -32800)", 0)?.includes("cancelled"));

    const prevDataDir = process.env.SAPBOT_DATA_DIR;
    process.env.SAPBOT_DATA_DIR = workDir;
    try {
      assert.equal(
        isProtectedSapBotSystemFile(
          path.join(
            workDir,
            "provider-accounts",
            "antigravity-1",
            "config",
            "antigravity",
            "plugin-secrets.json",
          ),
          workDir,
        ),
        true,
      );
      assert.equal(
        isProtectedSapBotSystemFile(path.join(workDir, ".cli-home", ".gemini", "oauth_creds.json"), workDir),
        true,
      );
    } finally {
      if (prevDataDir === undefined) delete process.env.SAPBOT_DATA_DIR;
      else process.env.SAPBOT_DATA_DIR = prevDataDir;
    }
  });

  it("routes default Antigravity browser login via `acp --login`, accepts callback/code on stdin, and shims wslview + gio", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "sapbot-agy-login-"));
    tempDirs.push(workDir);
    const profileDir = path.join(workDir, "agy-profile");
    fs.mkdirSync(profileDir, { recursive: true });

    assert.equal(getProviderDescriptor("antigravity")?.loginCommand, "antigravity acp --login");

    // 1) Mock `antigravity acp --login`: asserts expected flags, prints Google OAuth URL with public
    //    https://antigravity.google/oauth-callback redirect, reads callback URL/code from stdin, writes token.
    const mockAgyLogin = path.join(workDir, "mock-agy-login.js");
    fs.writeFileSync(
      mockAgyLogin,
      `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const args = process.argv.slice(2);
if (args[0] !== "acp" || args[1] !== "--login") {
  console.error("Unexpected args:", args.join(" "));
  process.exit(2);
}
const geminiIdx = args.indexOf("--gemini-dir");
const appDataIdx = args.indexOf("--app-data-dir");
const geminiDir = geminiIdx >= 0 ? args[geminiIdx + 1] : process.env.GEMINI_CLI_HOME;
const appDataDir = appDataIdx >= 0 ? args[appDataIdx + 1] : "antigravity-acp";
process.stdout.write(
  "Open this link in a browser to log in with Google:\\n" +
  "  https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=1071006060591&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=st_agy\\n" +
  "Then paste the authorization code, or the full URL of the page you land on, and press Enter:\\n"
);
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.once("line", (line) => {
  if (!line.includes("code=agy_ok_123")) {
    console.error("Invalid auth code");
    process.exit(3);
  }
  const tokenDir = path.join(geminiDir, appDataDir);
  fs.mkdirSync(tokenDir, { recursive: true });
  fs.writeFileSync(
    path.join(tokenDir, "antigravity-oauth-token"),
    JSON.stringify({
      token: {
        access_token: "ya29.test-agy",
        token_type: "Bearer",
        refresh_token: "1//test-refresh",
        expiry: new Date(Date.now() + 3600_000).toISOString(),
      },
      auth_method: "oauth-personal",
      id_token_email: "agy-browser@example.com",
    })
  );
  process.stdout.write("Login successful!\\n");
  rl.close();
  process.exit(0);
});
`,
      { mode: 0o755 },
    );

    // 2) Mock Linux CLI that invokes `wslview <url>` or `gio open <url>` (common when WSL_DISTRO_NAME/GLib is detected).
    const mockWslviewCli = path.join(workDir, "mock-wslview-cli.js");
    fs.writeFileSync(
      mockWslviewCli,
      `#!/usr/bin/env node
const { spawn } = require("node:child_process");
spawn("wslview", ["https://accounts.google.com/o/oauth2/auth?client_id=wsl_test&state=1"], { stdio: "ignore" });
setTimeout(() => {}, 10000);
`,
      { mode: 0o755 },
    );
    const mockGioCli = path.join(workDir, "mock-gio-cli.js");
    fs.writeFileSync(
      mockGioCli,
      `#!/usr/bin/env node
const { spawn } = require("node:child_process");
spawn("gio", ["open", "https://auth.example.com/authorize?client_id=gio_test&state=2"], { stdio: "ignore" });
setTimeout(() => {}, 10000);
`,
      { mode: 0o755 },
    );

    const mgr = new ProviderAuthFlowManager();
    try {
      const startRes = await mgr.startSignInFlow("antigravity", "browser", {
        profileDir,
        openBrowser: false,
        useBrowserCaptureShim: true,
        executablePathOverride: mockAgyLogin,
      });
      assert.equal(startRes.ok, true);
      assert.equal(startRes.flow?.phase, "waiting_browser");
      assert.ok(
        startRes.flow?.authorizationUrl?.startsWith("https://accounts.google.com/o/oauth2/auth"),
        `Expected Google OAuth URL, got: ${startRes.flow?.authorizationUrl}`,
      );
      assert.equal(startRes.flow?.acceptsInput, true);
      assert.equal(startRes.flow?.acceptsCallbackUrl, false);
      assert.ok(startRes.flow?.message.includes("paste the authorization code or callback URL"));

      const submitRes = await mgr.submitCallbackOrCode(
        startRes.flow.flowId,
        "https://antigravity.google/oauth-callback?code=agy_ok_123&state=st_agy",
      );
      assert.equal(submitRes.ok, true);

      const deadline = Date.now() + 5000;
      let flow = mgr.getFlowState("antigravity");
      while (flow && flow.phase !== "succeeded" && flow.phase !== "failed" && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
        flow = mgr.getFlowState("antigravity");
      }
      assert.equal(flow?.phase, "succeeded");
      assert.equal(flow?.verifiedAccountEmail, "agy-browser@example.com");

      // Verify `wslview` and `gio open` shims capture URLs cleanly
      const wslRes = await mgr.startSignInFlow("claude", "browser", {
        openBrowser: false,
        useBrowserCaptureShim: true,
        executablePathOverride: mockWslviewCli,
      });
      assert.equal(wslRes.ok, true);
      assert.equal(
        wslRes.flow?.authorizationUrl,
        "https://accounts.google.com/o/oauth2/auth?client_id=wsl_test&state=1",
      );
      if (wslRes.flow) mgr.cancelFlow(wslRes.flow.flowId);

      const gioRes = await mgr.startSignInFlow("claude", "browser", {
        openBrowser: false,
        useBrowserCaptureShim: true,
        executablePathOverride: mockGioCli,
      });
      assert.equal(gioRes.ok, true);
      assert.equal(
        gioRes.flow?.authorizationUrl,
        "https://auth.example.com/authorize?client_id=gio_test&state=2",
      );
      if (gioRes.flow) mgr.cancelFlow(gioRes.flow.flowId);
    } finally {
      mgr.dispose();
    }
  });
});
