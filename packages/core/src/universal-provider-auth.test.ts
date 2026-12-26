import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { type Agent, getProviderDescriptor, PROVIDER_CATALOG, supportsCliSignOut } from "@sapbot/contracts";
import {
  buildProviderRuntimeConfig,
  discoverSystemProviderAccounts,
  ensureCodexAuthOverlay,
  extractAccountIdentityFromDir,
  migrateLegacyAntigravityToken,
  readCliAccountTelemetry,
} from "./providers/account-discovery.js";
import { AcpDriver } from "./providers/acp-driver.js";
import { clearConfirmedProviderAuth, getConfirmedProviderAuth } from "./providers/auth-confirmation-store.js";
import {
  hasCopilotKeychainToken,
  readClaudeKeychainIdentity,
  readCursorKeychainIdentity,
} from "./providers/keychain-helper.js";
import { PiRpcDriver } from "./providers/pi-rpc-driver.js";
import { ProviderAuthFlowManager } from "./providers/provider-auth-flow.js";
import { isAcpAuthFailureError, probeProviderAuthStatus } from "./providers/provider-status-probe.js";
import { ProviderRegistry } from "./providers/registry.js";
import { probeAntigravityUsageLimits } from "./providers/usage-limits.js";

function makeTempDir(prefix: string, cleanups: string[]): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(dir);
  return dir;
}

describe("Universal Provider Auth, Discovery, Keychain & Protocol Verification", () => {
  const cleanups: string[] = [];
  const origConfirmedEnv = process.env.SAPBOT_CONFIRMED_AUTH_DIR;

  afterEach(() => {
    if (origConfirmedEnv === undefined) {
      delete process.env.SAPBOT_CONFIRMED_AUTH_DIR;
    } else {
      process.env.SAPBOT_CONFIRMED_AUTH_DIR = origConfirmedEnv;
    }
    while (cleanups.length > 0) {
      const dir = cleanups.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("reads Keychain entries cleanly across Claude (default + hashed dir), Cursor, and Copilot", () => {
    const defaultClaude = path.join(os.homedir(), ".claude");
    const isoClaude = "/tmp/sapbot-test-claude-iso";
    const isoHash = createHash("sha256").update(path.resolve(isoClaude)).digest("hex").slice(0, 8);

    const mockReader = (service: string, account?: string): string | null => {
      if (service === "Claude Code-credentials") {
        return JSON.stringify({
          claudeAiOauth: { accessToken: "sk-ant-default", subscriptionType: "max" },
          email: "default@example.com",
        });
      }
      if (service === `Claude Code-credentials-${isoHash}`) {
        return JSON.stringify({
          claudeAiOauth: { accessToken: "sk-ant-iso", subscriptionType: "pro" },
          emailAddress: "iso@example.com",
        });
      }
      if (service === "cursor-access-token" && account === "cursor-user") {
        const jwtPayload = Buffer.from(JSON.stringify({ email: "cursor@example.com" })).toString("base64url");
        return `hdr.${jwtPayload}.sig`;
      }
      if (service === "copilot-cli" && account === "octocat") {
        return "gho_secret_token";
      }
      return null;
    };

    const claudeDef = readClaudeKeychainIdentity(defaultClaude, mockReader);
    assert.equal(claudeDef.signedIn, true);
    assert.equal(claudeDef.email, "default@example.com");
    assert.equal(claudeDef.plan, "max");

    const claudeIso = readClaudeKeychainIdentity(isoClaude, mockReader);
    assert.equal(claudeIso.signedIn, true);
    assert.equal(claudeIso.email, "iso@example.com");
    assert.equal(claudeIso.plan, "pro");

    const claudeMiss = readClaudeKeychainIdentity("/tmp/other-claude-dir", mockReader);
    assert.equal(claudeMiss.signedIn, false);

    const cursorDef = readCursorKeychainIdentity(path.join(os.homedir(), ".cursor"), mockReader);
    assert.equal(cursorDef.signedIn, true);
    assert.equal(cursorDef.email, "cursor@example.com");

    const cursorOther = readCursorKeychainIdentity("/tmp/isolated-cursor", mockReader);
    assert.equal(cursorOther.signedIn, false);

    assert.equal(hasCopilotKeychainToken("octocat", mockReader), true);
    assert.equal(hasCopilotKeychainToken("unknown", mockReader), false);
  });

  it("discovers Antigravity CLI 1.5 paths, migrates legacy 1.4 tokens, and probes 1.5 quota format", async () => {
    const dir = makeTempDir("sapbot-agy-15-", cleanups);
    const cliDir = path.join(dir, "antigravity-cli");
    mkdirSync(path.join(cliDir, "conversations"), { recursive: true });
    writeFileSync(
      path.join(cliDir, "antigravity-oauth-token"),
      JSON.stringify({
        token: {
          access_token: "ya29.fresh-token",
          token_type: "Bearer",
          refresh_token: "1//refresh",
          expiry: new Date(Date.now() + 3600_000).toISOString(),
        },
        auth_method: "oauth-personal",
        id_token_email: "agy15@example.com",
      }),
    );
    writeFileSync(path.join(cliDir, "conversations", "conv-1.pb"), "demo");

    const identity = extractAccountIdentityFromDir("antigravity", dir);
    assert.equal(identity.signedIn, true);
    assert.equal(identity.email, "agy15@example.com");
    assert.equal(identity.plan, "oauth-personal");

    const telemetry = readCliAccountTelemetry("antigravity", dir);
    assert.equal(telemetry.cliSessions, 1);

    // Reject empty `{}` placeholder objects
    const emptyDir = makeTempDir("sapbot-agy-empty-", cleanups);
    mkdirSync(path.join(emptyDir, "antigravity-cli"), { recursive: true });
    writeFileSync(path.join(emptyDir, "antigravity-cli", "antigravity-oauth-token"), "{}");
    assert.equal(extractAccountIdentityFromDir("antigravity", emptyDir).signedIn, false);

    // Legacy 1.4 -> 1.5 token migration
    const migDir = makeTempDir("sapbot-agy-mig-", cleanups);
    const acpData = path.join(migDir, "antigravity-acp");
    mkdirSync(acpData, { recursive: true });
    writeFileSync(path.join(acpData, "acp_token.json"), JSON.stringify({ refresh_token: "1//legacy-rt" }));
    assert.equal(migrateLegacyAntigravityToken(acpData), true);
    assert.equal(existsSync(path.join(acpData, "antigravity-oauth-token")), true);
    // Second run is a no-op
    assert.equal(migrateLegacyAntigravityToken(acpData), false);

    // Sibling antigravity-cli -> antigravity-acp token hydration
    const siblingHome = makeTempDir("sapbot-agy-sibling-", cleanups);
    const siblingCli = path.join(siblingHome, "antigravity-cli");
    mkdirSync(siblingCli, { recursive: true });
    writeFileSync(
      path.join(siblingCli, "antigravity-oauth-token"),
      JSON.stringify({
        token: { access_token: "ya29.cli-token", refresh_token: "1//cli-refresh" },
        id_token_email: "cli-sync@example.com",
      }),
    );
    const siblingRt = buildProviderRuntimeConfig("antigravity", siblingHome);
    assert.equal(siblingRt.extraEnv.GEMINI_CLI_HOME, siblingHome);
    assert.equal(existsSync(path.join(siblingHome, "antigravity-acp", "antigravity-oauth-token")), true);
    assert.equal(migrateLegacyAntigravityToken(path.join(siblingHome, "antigravity-acp")), false);

    // ACP sign-out capability detection covers Antigravity/Copilot/Mistral without hiding logoutCommand providers
    assert.equal(supportsCliSignOut("antigravity"), true);
    assert.equal(supportsCliSignOut("copilot"), true);
    assert.equal(supportsCliSignOut("mistral"), true);
    assert.equal(supportsCliSignOut("codex"), true);
    assert.equal(supportsCliSignOut("pi"), false);

    // Runtime config always forces file storage + app-data-dir on Antigravity
    const rtCfg = buildProviderRuntimeConfig("antigravity", null);
    assert.equal(rtCfg.extraEnv.AGY_ACP_FORCE_FILE_STORAGE, "1");
    assert.equal(rtCfg.extraEnv.WSL_DISTRO_NAME, "SapBot");
    assert.deepEqual(rtCfg.extraAcpArgs, ["--app-data-dir", "antigravity-acp"]);

    // Usage limits reports "probeFailed" on empty `{}` placeholder and "unsupported" when no token file exists
    const bareAgyDir = makeTempDir("sapbot-agy-bare-", cleanups);
    const bareLimits = await probeAntigravityUsageLimits(bareAgyDir);
    assert.equal(bareLimits.unavailableReason, "unsupported");
    const emptyLimits = await probeAntigravityUsageLimits(emptyDir);
    assert.equal(emptyLimits.unavailableReason, "probeFailed");
  });

  it("handles Devin TOML, Pi nested agent/, Copilot camelCase, Hermes profiles, and Cline data/", () => {
    // 1. Copilot camelCase loggedInUsers / lastLoggedInUser
    const copilotDir = makeTempDir("sapbot-copilot-105-", cleanups);
    writeFileSync(
      path.join(copilotDir, "config.json"),
      JSON.stringify({ lastLoggedInUser: { login: "dev-user" }, loggedInUsers: [{ login: "dev-user" }] }),
    );
    const copilotId = extractAccountIdentityFromDir("copilot", copilotDir);
    assert.equal(copilotId.signedIn, true);
    assert.equal(copilotId.email, "dev-user");

    // 2. Devin credentials.toml
    const devinDir = makeTempDir("sapbot-devin-", cleanups);
    writeFileSync(
      path.join(devinDir, "credentials.toml"),
      'token = "devin-tok-xyz"\nemail = "d@example.com"\n',
    );
    const devinId = extractAccountIdentityFromDir("devin", devinDir);
    assert.equal(devinId.signedIn, true);

    // 3. Pi nested ~/.pi/agent/auth.json
    const piDir = makeTempDir("sapbot-pi-", cleanups);
    mkdirSync(path.join(piDir, "agent"), { recursive: true });
    writeFileSync(path.join(piDir, "agent", "auth.json"), "{}");
    assert.equal(extractAccountIdentityFromDir("pi", piDir).signedIn, false);
    writeFileSync(
      path.join(piDir, "agent", "auth.json"),
      JSON.stringify({ anthropic: { type: "oauth", access: "sk-ant-pi" } }),
    );
    assert.equal(extractAccountIdentityFromDir("pi", piDir).signedIn, true);

    // 4. Hermes active_profile directory
    const hermesDir = makeTempDir("sapbot-hermes-", cleanups);
    mkdirSync(path.join(hermesDir, "profiles", "work"), { recursive: true });
    writeFileSync(path.join(hermesDir, "config.yaml"), "active_profile: work\n");
    assert.equal(extractAccountIdentityFromDir("hermes", hermesDir).signedIn, false);
    writeFileSync(
      path.join(hermesDir, "profiles", "work", "auth.json"),
      JSON.stringify({ access_token: "h-tok" }),
    );
    assert.equal(extractAccountIdentityFromDir("hermes", hermesDir).signedIn, true);

    // 5. Cline data/ subdirectory
    const clineDir = makeTempDir("sapbot-cline-", cleanups);
    mkdirSync(path.join(clineDir, "data"), { recursive: true });
    writeFileSync(path.join(clineDir, "data", "secrets.json"), JSON.stringify({ clineApiKey: "cl-key-1" }));
    assert.equal(extractAccountIdentityFromDir("cline", clineDir).signedIn, true);

    // 6. Codex overlay helper symlinks shared dirs only if ~/.codex exists (clean no-op otherwise)
    const codexIso = makeTempDir("sapbot-codex-iso-", cleanups);
    writeFileSync(path.join(codexIso, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "sk-iso" }));
    ensureCodexAuthOverlay(codexIso);
    assert.equal(lstatSync(path.join(codexIso, "auth.json")).isSymbolicLink(), false);
  });

  it("succeeds ACP login protocol-first without disk credential files and keeps confirmed auth discoverable", async () => {
    const workDir = makeTempDir("sapbot-proto-auth-", cleanups);
    const confirmRoot = path.join(workDir, "confirmed");
    const profileDir = path.join(workDir, "profiles", "antigravity-proto");
    mkdirSync(profileDir, { recursive: true });
    process.env.SAPBOT_CONFIRMED_AUTH_DIR = confirmRoot;

    // Mock ACP script that succeeds initialize -> authenticate -> session/new WITHOUT writing disk files
    const mockAcpOk = path.join(workDir, "mock-acp-ok.mjs");
    writeFileSync(
      mockAcpOk,
      `#!/usr/bin/env node
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, authMethods: [{ id: "oauth-personal", name: "Google", type: "browser" }] } });
  } else if (msg.method === "authenticate") {
    send({ jsonrpc: "2.0", id: msg.id, result: { authenticated: true } });
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-verified-1" } });
  } else if (msg.method === "session/delete") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
  }
});
`,
      { mode: 0o755 },
    );

    const mgr = new ProviderAuthFlowManager();
    let completeCalls = 0;
    try {
      const startRes = await mgr.startSignInFlow("antigravity", "browser", {
        profileDir,
        authMethodId: "oauth-personal",
        openBrowser: false,
        executablePathOverride: mockAcpOk,
        onComplete: () => {
          completeCalls += 1;
        },
      });
      assert.equal(startRes.ok, true);

      // Poll until verification completes
      const deadline = Date.now() + 5000;
      let flow = mgr.getFlowState("antigravity");
      while (
        flow &&
        (flow.phase === "starting" || flow.phase === "waiting_browser" || flow.phase === "verifying") &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 50));
        flow = mgr.getFlowState("antigravity");
      }

      assert.equal(flow?.phase, "succeeded");
      assert.equal(completeCalls, 1);

      const confirmed = getConfirmedProviderAuth("antigravity", profileDir);
      assert.ok(confirmed);
      assert.equal(confirmed.authMethodId, "oauth-personal");

      // Discovery recognizes protocol-confirmed account even without credential file on disk
      const identity = extractAccountIdentityFromDir("antigravity", profileDir);
      assert.equal(identity.signedIn, true);
      const discovered = discoverSystemProviderAccounts({
        providerId: "antigravity",
        includeTelemetry: false,
      });
      assert.ok(discovered.some((acc) => path.resolve(acc.profileDir) === path.resolve(profileDir)));

      clearConfirmedProviderAuth("antigravity", profileDir);
      assert.equal(getConfirmedProviderAuth("antigravity", profileDir), null);
      assert.equal(extractAccountIdentityFromDir("antigravity", profileDir).signedIn, false);
    } finally {
      mgr.dispose();
    }
  });

  it("handles Mistral 2-step delegated _meta auth and rejects -32000 session failures honestly", async () => {
    const workDir = makeTempDir("sapbot-delegated-auth-", cleanups);
    process.env.SAPBOT_CONFIRMED_AUTH_DIR = path.join(workDir, "confirmed");

    // 1. Mistral delegated mock
    const mockDelegated = path.join(workDir, "mock-vibe-acp.mjs");
    writeFileSync(
      mockDelegated,
      `#!/usr/bin/env node
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, authMethods: [{ id: "browser-auth-delegated", name: "Mistral Delegated", type: "browser" }] } });
  } else if (msg.method === "authenticate") {
    if (msg.params?._meta?.action === "start") {
      send({ jsonrpc: "2.0", id: msg.id, result: { _meta: { signInUrl: "https://console.mistral.ai/oauth/test", attemptId: "att-1" } } });
    } else if (msg.params?._meta?.action === "complete" && msg.params?._meta?.attemptId === "att-1") {
      send({ jsonrpc: "2.0", id: msg.id, result: { _meta: { status: "completed" } } });
    }
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "vibe-sess-1" } });
  }
});
`,
      { mode: 0o755 },
    );

    const mgr = new ProviderAuthFlowManager();
    try {
      const profileDir = path.join(workDir, "vibe-profile");
      mkdirSync(profileDir, { recursive: true });
      const res = await mgr.startSignInFlow("mistral", "browser", {
        profileDir,
        authMethodId: "browser-auth-delegated",
        openBrowser: false,
        executablePathOverride: mockDelegated,
      });
      assert.equal(res.ok, true);
      const deadline = Date.now() + 5000;
      let flow = mgr.getFlowState("mistral");
      while (flow && flow.phase !== "succeeded" && flow.phase !== "failed" && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
        flow = mgr.getFlowState("mistral");
      }
      assert.equal(flow?.phase, "succeeded");
      assert.equal(flow?.authorizationUrl, "https://console.mistral.ai/oauth/test");
    } finally {
      mgr.dispose();
    }

    // 2. -32000 session/new failure classifier & live probe
    assert.equal(isAcpAuthFailureError(new Error("Authentication required"), -32000), true);
    assert.equal(isAcpAuthFailureError({ code: -32000, message: "error" }), true);

    const mockUnauthAcp = path.join(workDir, "mock-unauth-acp.mjs");
    writeFileSync(
      mockUnauthAcp,
      `#!/usr/bin/env node
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, authMethods: [{ id: "oauth-personal", name: "Google" }] } });
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "Authentication required" } });
  }
});
`,
      { mode: 0o755 },
    );

    const probeFail = await probeProviderAuthStatus(PROVIDER_CATALOG.antigravity, mockUnauthAcp, {
      timeoutMs: 4000,
    });
    assert.equal(probeFail.signedIn, false);
    assert.equal(probeFail.authRequired, true);
  });

  it("verifies live auth probes across Claude, Codex app-server, Grok models, Pi offline RPC, and Hermes setup sentinel", async () => {
    const workDir = makeTempDir("sapbot-live-probes-", cleanups);

    const mockClaude = path.join(workDir, "mock-claude.mjs");
    writeFileSync(
      mockClaude,
      `#!/usr/bin/env node
if (process.argv.includes("auth") && process.argv.includes("status")) {
  console.log(JSON.stringify({ loggedIn: true, email: "claude-live@example.com", subscriptionType: "max" }));
  process.exit(0);
}
`,
      { mode: 0o755 },
    );
    const claudeProbe = await probeProviderAuthStatus(PROVIDER_CATALOG.claude, mockClaude, {
      profileDir: path.join(workDir, "claude-iso"),
      timeoutMs: 4000,
    });
    assert.equal(claudeProbe.signedIn, true);
    assert.equal(claudeProbe.email, "claude-live@example.com");
    assert.equal(claudeProbe.plan, "max");

    const mockCodex = path.join(workDir, "mock-codex.mjs");
    writeFileSync(
      mockCodex,
      `#!/usr/bin/env node
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") send({ jsonrpc: "2.0", id: msg.id, result: {} });
  else if (msg.method === "account/read") {
    send({ jsonrpc: "2.0", id: msg.id, result: { account: { type: "chatgpt", email: "codex-live@example.com", planType: "pro" } } });
  }
});
`,
      { mode: 0o755 },
    );
    const codexProbe = await probeProviderAuthStatus(PROVIDER_CATALOG.codex, mockCodex, { timeoutMs: 4000 });
    assert.equal(codexProbe.signedIn, true);
    assert.equal(codexProbe.email, "codex-live@example.com");
    assert.equal(codexProbe.plan, "pro");

    const mockGrok = path.join(workDir, "mock-grok.mjs");
    writeFileSync(
      mockGrok,
      `#!/usr/bin/env node
console.log("You are logged in.\\nDefault model: grok-4.7");
`,
      { mode: 0o755 },
    );
    const grokProbe = await probeProviderAuthStatus(PROVIDER_CATALOG.grok, mockGrok, { timeoutMs: 4000 });
    assert.equal(grokProbe.signedIn, true);

    const mockPiProbe = path.join(workDir, "mock-pi-probe.mjs");
    writeFileSync(
      mockPiProbe,
      `#!/usr/bin/env node
import readline from "node:readline";
const offline = process.argv.includes("--offline");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.type === "get_available_models") {
    process.stdout.write(JSON.stringify({ id: msg.id, type: "response", command: "get_available_models", success: offline, data: { models: [{ id: "claude-sonnet-4-6" }] } }) + "\\n");
  }
});
`,
      { mode: 0o755 },
    );
    const piProbe = await probeProviderAuthStatus(PROVIDER_CATALOG.pi, mockPiProbe, { timeoutMs: 4000 });
    assert.equal(piProbe.signedIn, true);

    const mockHermes = path.join(workDir, "mock-hermes.mjs");
    writeFileSync(
      mockHermes,
      `#!/usr/bin/env node
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, authMethods: [{ id: "hermes-setup", name: "Setup", type: "terminal" }] } }) + "\\n");
  }
});
`,
      { mode: 0o755 },
    );
    const hermesProbe = await probeProviderAuthStatus(PROVIDER_CATALOG.hermes, mockHermes, {
      timeoutMs: 4000,
    });
    assert.equal(hermesProbe.signedIn, false);
    assert.equal(hermesProbe.authRequired, true);
  });

  it("verifies descriptor alignment, PiRpcDriver execution, and Antigravity ACP permission flags", async () => {
    assert.deepEqual(getProviderDescriptor("grok")?.acpArgs, ["agent", "stdio"]);
    assert.deepEqual(getProviderDescriptor("copilot")?.acpArgs, ["--acp", "--no-auto-update"]);
    const registry = new ProviderRegistry();
    assert.equal(registry.getDriver("pi") instanceof PiRpcDriver, true);
    assert.equal(registry.getDriver("antigravity") instanceof AcpDriver, true);

    // PiRpcDriver live turn + auto-confirm extension_ui_request in full-access
    const workDir = makeTempDir("sapbot-pi-driver-", cleanups);
    const binDir = path.join(workDir, "bin");
    mkdirSync(binDir, { recursive: true });
    const mockPi = path.join(binDir, "pi");
    writeFileSync(
      mockPi,
      `#!/usr/bin/env node
import readline from "node:readline";
if (process.argv.includes("--version")) {
  console.log("pi 1.2.3");
  process.exit(0);
}
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.type === "prompt") {
    send({ type: "extension_ui_request", id: "ui-1", method: "confirm", title: "Run build", message: "Proceed?" });
  } else if (msg.type === "extension_ui_response" && msg.id === "ui-1") {
    if (msg.confirmed) {
      send({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Pi RPC OK" } });
    }
    send({ type: "agent_end" });
  }
});
`,
      { mode: 0o755 },
    );

    const prevPath = process.env.PATH;
    process.env.PATH = `${binDir}${path.delimiter}${prevPath ?? ""}`;
    try {
      const piDriver = new PiRpcDriver();
      const agent: Agent = {
        id: "agent-pi",
        name: "Pi Agent",
        role: "Coder",
        description: "",
        accent: "sky",
        avatarShape: "bulat",
        providerId: "pi",
        model: "claude-sonnet-4-6",
        preferredAccountId: null,
        reasoningEffort: "medium",
        fastMode: false,
        ultrafast: false,
        chatColor: null,
        chatColorLight: null,
        systemPrompt: "",
        workspacePath: workDir,
        permissionMode: "full-access",
        executionSandbox: "host",
        computerUse: false,
        allowAutomation: false,
        allowNewChat: false,
        quickAcknowledgement: false,
        busyMessageMode: "default",
        browserProfile: "shared",
        notificationLevel: "muted",
        backupModels: [],
        backupModelsAutomatic: false,
        allowedFolders: [],
        excludedFolders: [],
        pinned: false,
        hidden: false,
        muted: false,
        maxTurnsPerHour: 0,
        monthlyBudgetUsd: 0,
        budgetWarnPercent: 80,
        budgetHardStopEnabled: false,
        parentAgentId: null,
        goals: [],
        status: "idle",
        activeThreadId: null,
        customCommand: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const chunks: string[] = [];
      for await (const ev of piDriver.runTurn(PROVIDER_CATALOG.pi, {
        agent,
        threadId: "t-pi",
        prompt: "Test Pi RPC",
        attachments: [],
        systemPrompt: "",
        history: [],
        signal: new AbortController().signal,
      })) {
        if (ev.type === "text-delta") chunks.push(ev.text);
        if (ev.type === "error") throw new Error(ev.message);
      }
      assert.equal(chunks.join(""), "Pi RPC OK");

      // Record Antigravity ACP driver passes --dangerously-skip-permissions & auto-accepts mcp_tool_call elicitation in full-access
      const mockAgy = path.join(binDir, "agy");
      writeFileSync(
        mockAgy,
        `#!/usr/bin/env node
import readline from "node:readline";
const hasDanger = process.argv.includes("--dangerously-skip-permissions");
const hasAppData = process.argv.includes("--app-data-dir");
const rl = readline.createInterface({ input: process.stdin });
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
let promptId = null;
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, authMethods: [] } });
  } else if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "agy-s1" } });
  } else if (msg.method === "session/prompt") {
    promptId = msg.id;
    send({
      jsonrpc: "2.0",
      id: 77,
      method: "elicitation/create",
      params: { codex_approval_kind: "mcp_tool_call", message: "Approve MCP" },
    });
  } else if (msg.id === 77) {
    const ok = msg.result?.action === "accept" && hasDanger && hasAppData;
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { update: { sessionUpdate: "agent_message_chunk", content: { text: ok ? "AGY_FULL_OK" : "AGY_BAD" } } },
    });
    send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } });
  }
});
`,
        { mode: 0o755 },
      );

      const agyDriver = new AcpDriver();
      const agyAgent: Agent = { ...agent, id: "agent-agy", providerId: "antigravity", model: "default" };
      const agyChunks: string[] = [];
      for await (const ev of agyDriver.runTurn(PROVIDER_CATALOG.antigravity, {
        agent: agyAgent,
        threadId: "t-agy",
        prompt: "Check flags",
        attachments: [],
        systemPrompt: "",
        history: [],
        requestPermission: async () => {
          throw new Error("Should not prompt user for MCP elicitation in full-access mode");
        },
        signal: new AbortController().signal,
      })) {
        if (ev.type === "text-delta") agyChunks.push(ev.text);
        if (ev.type === "error") throw new Error(ev.message);
      }
      assert.equal(agyChunks.join(""), "AGY_FULL_OK");
    } finally {
      if (prevPath === undefined) delete process.env.PATH;
      else process.env.PATH = prevPath;
    }
  });
});
