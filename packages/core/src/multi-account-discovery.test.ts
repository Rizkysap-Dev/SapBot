import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  buildProviderAccountProcessConfig,
  extractAccountIdentityFromDir,
  readCliAccountTelemetry,
} from "./providers/account-discovery.js";
import { SapBotDatabase } from "./storage/database.js";

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

describe("Multi-Account CLI Discovery, Isolation & Per-Email Usage", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("builds isolated process env and args per provider and falls back cleanly for default $HOME dotdirs", () => {
    const home = os.homedir();

    const codexIsolated = buildProviderAccountProcessConfig("codex", "/tmp/sapbot-codex-2");
    assert.equal(codexIsolated.extraEnv.CODEX_HOME, "/tmp/sapbot-codex-2");
    assert.deepEqual(codexIsolated.extraAcpArgs, []);

    const codexDefault = buildProviderAccountProcessConfig("codex", path.join(home, ".codex"));
    assert.equal(codexDefault.extraEnv.CODEX_HOME, undefined);

    const claudeIsolated = buildProviderAccountProcessConfig("claude", "/tmp/sapbot-claude-2");
    assert.equal(claudeIsolated.extraEnv.CLAUDE_CONFIG_DIR, "/tmp/sapbot-claude-2");

    const claudeDefault = buildProviderAccountProcessConfig("claude", path.join(home, ".claude"));
    assert.equal(claudeDefault.extraEnv.CLAUDE_CONFIG_DIR, undefined);

    const grokIsolated = buildProviderAccountProcessConfig("grok", "/tmp/sapbot-grok-2");
    assert.equal(grokIsolated.extraEnv.GROK_HOME, "/tmp/sapbot-grok-2");

    const grokDefault = buildProviderAccountProcessConfig("grok", path.join(home, ".grok"));
    assert.equal(grokDefault.extraEnv.GROK_HOME, undefined);

    const geminiIsolated = buildProviderAccountProcessConfig("gemini", "/tmp/sapbot-gemini-2");
    assert.equal(geminiIsolated.extraEnv.GEMINI_CLI_HOME, "/tmp/sapbot-gemini-2");

    const geminiDefault = buildProviderAccountProcessConfig("gemini", path.join(home, ".gemini"));
    assert.equal(geminiDefault.extraEnv.GEMINI_CLI_HOME, undefined);

    const agyIsolated = buildProviderAccountProcessConfig("antigravity", "/tmp/sapbot-agy-2");
    assert.deepEqual(agyIsolated.extraAcpArgs, ["--gemini-dir", "/tmp/sapbot-agy-2"]);

    const agyDefault = buildProviderAccountProcessConfig("antigravity", path.join(home, ".gemini"));
    assert.deepEqual(agyDefault.extraAcpArgs, []);
  });

  it("extracts Codex email/plan from JWT and parses session token_count + rate_limits.primary", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-codex-profile-"));
    cleanups.push(() => rm(tempDir, { recursive: true, force: true }));

    const idToken = makeJwt({
      email: "codex-work@example.com",
      "https://api.openai.com/auth": { chatgpt_plan_type: "pro" },
    });
    await writeFile(
      path.join(tempDir, "auth.json"),
      JSON.stringify({
        OPENAI_API_KEY: null,
        tokens: { id_token: idToken, access_token: "acc-test" },
      }),
    );

    const sessionDir = path.join(tempDir, "sessions", "2026", "11", "15");
    await mkdir(sessionDir, { recursive: true });
    await writeFile(
      path.join(sessionDir, "rollout-1.jsonl"),
      `${[
        JSON.stringify({
          type: "event_msg",
          payload: {
            type: "token_count",
            info: { total_token_usage: { input_tokens: 1500, output_tokens: 450 } },
            rate_limits: {
              primary: { used_percent: 37, window_minutes: 300, resets_at: 1794800000 },
            },
          },
        }),
      ].join("\n")}\n`,
    );

    const identity = extractAccountIdentityFromDir("codex", tempDir);
    assert.equal(identity.signedIn, true);
    assert.equal(identity.email, "codex-work@example.com");
    assert.equal(identity.plan, "pro");

    const telemetry = readCliAccountTelemetry("codex", tempDir);
    assert.equal(telemetry.cliInputTokens, 1500);
    assert.equal(telemetry.cliOutputTokens, 450);
    assert.equal(telemetry.cliSessions, 1);
    assert.equal(telemetry.quotaUsedPercent, 37);
    assert.equal(telemetry.quotaWindowMinutes, 300);
    assert.ok(telemetry.quotaResetsAt);
  });

  it("requires real Claude credentials and ignores bare .claude.json + projects/*.jsonl", async () => {
    const bareDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-claude-bare-"));
    cleanups.push(() => rm(bareDir, { recursive: true, force: true }));

    await writeFile(path.join(bareDir, ".claude.json"), JSON.stringify({ numStartups: 4 }));
    const projectsDir = path.join(bareDir, "projects", "demo");
    await mkdir(projectsDir, { recursive: true });
    await writeFile(
      path.join(projectsDir, "session-1.jsonl"),
      `${JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 100, output_tokens: 20 } } })}\n`,
    );

    const negative = extractAccountIdentityFromDir("claude", bareDir);
    assert.equal(negative.signedIn, false);

    const signedDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-claude-signed-"));
    cleanups.push(() => rm(signedDir, { recursive: true, force: true }));

    await writeFile(
      path.join(signedDir, ".credentials.json"),
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "sk-ant-oat01-demo",
          subscriptionType: "max",
        },
      }),
    );
    await writeFile(
      path.join(signedDir, ".claude.json"),
      JSON.stringify({
        oauthAccount: {
          emailAddress: "claude-team@example.com",
          organizationName: "Example Org",
        },
      }),
    );

    const positive = extractAccountIdentityFromDir("claude", signedDir);
    assert.equal(positive.signedIn, true);
    assert.equal(positive.email, "claude-team@example.com");
    assert.equal(positive.plan, "max");
  });

  it("extracts Antigravity and Grok identities from profile directories", async () => {
    const agyDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-agy-profile-"));
    cleanups.push(() => rm(agyDir, { recursive: true, force: true }));

    await mkdir(path.join(agyDir, "antigravity-acp", "conversations"), { recursive: true });
    await writeFile(
      path.join(agyDir, "antigravity-acp", "antigravity-oauth-token"),
      JSON.stringify({ access_token: "ya29.agy-test", id_token_email: "agy-user@example.com" }),
    );
    await writeFile(
      path.join(agyDir, "google_accounts.json"),
      JSON.stringify({ active: "agy-user@example.com" }),
    );
    await writeFile(path.join(agyDir, "antigravity-acp", "conversations", "c1.pb"), "demo");

    const agyIdentity = extractAccountIdentityFromDir("antigravity", agyDir);
    assert.equal(agyIdentity.signedIn, true);
    assert.equal(agyIdentity.email, "agy-user@example.com");

    const agyTelemetry = readCliAccountTelemetry("antigravity", agyDir);
    assert.equal(agyTelemetry.cliSessions, 1);

    const grokDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-grok-profile-"));
    cleanups.push(() => rm(grokDir, { recursive: true, force: true }));

    await writeFile(
      path.join(grokDir, "auth.json"),
      JSON.stringify({
        email: "grok-user@example.com",
        accessToken: "grok-tok-123",
        plan: "supergrok",
      }),
    );

    const grokIdentity = extractAccountIdentityFromDir("grok", grokDir);
    assert.equal(grokIdentity.signedIn, true);
    assert.equal(grokIdentity.email, "grok-user@example.com");
  });

  it("supports preferredAccountId routing, cooldown fallback, account-scoped sessions, byAccount usage, and API key clear preservation", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-db-multi-"));
    cleanups.push(() => rm(tempDir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(tempDir, "sapbot.db"));
    cleanups.push(() => db.close());

    for (const name of ["codex-1", "codex-2"]) {
      await mkdir(path.join(tempDir, name), { recursive: true });
      await writeFile(
        path.join(tempDir, name, "auth.json"),
        JSON.stringify({ tokens: { access_token: "test-pool-credential" } }),
      );
    }

    const acc1 = db.createProviderAccount({
      providerId: "codex",
      label: "Primary Codex",
      email: "one@example.com",
      plan: "plus",
      authType: "subscription",
      profileDir: path.join(tempDir, "codex-1"),
      source: "sapbot",
      priority: 1,
      activate: true,
    });
    const acc2 = db.createProviderAccount({
      providerId: "codex",
      label: "Secondary Codex",
      email: "two@example.com",
      plan: "pro",
      authType: "subscription",
      profileDir: path.join(tempDir, "codex-2"),
      source: "sapbot",
      priority: 2,
      activate: false,
    });

    const { agent, defaultThread } = db.createAgent({
      name: "MultiTester",
      role: "Engineer",
      accent: "sky",
      providerId: "codex",
      model: "gpt-5.4",
      systemPrompt: "",
      workspacePath: tempDir,
      permissionMode: "full-access",
      preferredAccountId: acc2.id,
    });
    assert.equal(agent.preferredAccountId, acc2.id);

    // Preferred account wins while healthy
    const pickedPreferred = db.pickAvailableAccount("codex", agent.preferredAccountId);
    assert.equal(pickedPreferred?.accountId, acc2.id);

    // Cooldown falls back cleanly to acc1
    db.markProviderAccountRateLimited(acc2.id, 120, "429 rate limited");
    const pickedFallback = db.pickAvailableAccount("codex", agent.preferredAccountId);
    assert.equal(pickedFallback?.accountId, acc1.id);

    // Account-scoped provider sessions do not collide across accounts
    db.saveProviderSession(agent.id, defaultThread.id, "codex", "ext-sess-1", acc1.id);
    db.saveProviderSession(agent.id, defaultThread.id, "codex", "ext-sess-2", acc2.id);
    assert.equal(db.getProviderSession(agent.id, defaultThread.id, "codex", acc1.id), "ext-sess-1");
    assert.equal(db.getProviderSession(agent.id, defaultThread.id, "codex", acc2.id), "ext-sess-2");

    // Per-email usage aggregation in getUsageSummary().byAccount
    db.recordUsageEvent({
      agentId: agent.id,
      agentName: agent.name,
      threadId: defaultThread.id,
      providerId: "codex",
      accountId: acc1.id,
      model: "gpt-5.4",
      inputTokens: 1000,
      outputTokens: 200,
      durationMs: 400,
    });
    db.recordUsageEvent({
      agentId: agent.id,
      agentName: agent.name,
      threadId: defaultThread.id,
      providerId: "codex",
      accountId: acc2.id,
      model: "gpt-5.4",
      inputTokens: 3000,
      outputTokens: 500,
      durationMs: 600,
    });

    const summary = db.getUsageSummary(30);
    const usageAcc1 = summary.byAccount.find((row) => row.accountId === acc1.id);
    const usageAcc2 = summary.byAccount.find((row) => row.accountId === acc2.id);
    assert.equal(usageAcc1?.inputTokens, 1000);
    assert.equal(usageAcc1?.outputTokens, 200);
    assert.equal(usageAcc1?.email, "one@example.com");
    assert.equal(usageAcc2?.inputTokens, 3000);
    assert.equal(usageAcc2?.outputTokens, 500);
    assert.equal(usageAcc2?.email, "two@example.com");

    // clearProviderApiKey clears secret while keeping baseUrl & defaultModel
    db.saveProviderCredential({
      providerId: "openai",
      apiKey: "sk-secret-123",
      baseUrl: "https://api.example.test/v1",
      defaultModel: "gpt-5",
    });
    db.clearProviderApiKey("openai");
    const credAfter = db.getProviderCredential("openai");
    assert.equal(credAfter?.apiKey, null);
    assert.equal(credAfter?.baseUrl, "https://api.example.test/v1");
    assert.equal(credAfter?.defaultModel, "gpt-5");
  });

  it("rotates healthy accounts in round-robin strategy while honoring explicit agent pins", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-db-rr-"));
    cleanups.push(() => rm(tempDir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(tempDir, "sapbot.db"));
    cleanups.push(() => db.close());

    for (const name of ["ag-1", "ag-2"]) {
      await mkdir(path.join(tempDir, name), { recursive: true });
      await writeFile(
        path.join(tempDir, name, "auth.json"),
        JSON.stringify({ tokens: { access_token: "test-rr-token" } }),
      );
    }

    const acc1 = db.createProviderAccount({
      providerId: "codex",
      label: "First",
      email: "first@example.com",
      authType: "subscription",
      profileDir: path.join(tempDir, "ag-1"),
      source: "sapbot",
      priority: 1,
      activate: true,
    });
    const acc2 = db.createProviderAccount({
      providerId: "codex",
      label: "Second",
      email: "second@example.com",
      authType: "subscription",
      profileDir: path.join(tempDir, "ag-2"),
      source: "sapbot",
      priority: 2,
      activate: false,
    });

    // Failover always prefers active acc1
    assert.equal(db.pickAvailableAccount("codex", null, undefined, "failover").accountId, acc1.id);

    // Round-robin picks never-used acc1 first; once marked used, rotates to never-used acc2
    const rr1 = db.pickAvailableAccount("codex", null, undefined, "round-robin");
    assert.equal(rr1.accountId, acc1.id);
    db.markProviderAccountUsed(acc1.id);

    const rr2 = db.pickAvailableAccount("codex", null, undefined, "round-robin");
    assert.equal(rr2.accountId, acc2.id);

    // Explicit agent pin overrides round-robin while healthy
    const pinned = db.pickAvailableAccount("codex", acc1.id, undefined, "round-robin");
    assert.equal(pinned.accountId, acc1.id);
  });
});
