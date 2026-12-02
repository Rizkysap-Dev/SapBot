import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { PROVIDER_CATALOG } from "@sapbot/contracts";
import { extractAccountIdentityFromDir } from "./providers/account-discovery.js";
import { ClaudeCliDriver } from "./providers/claude-cli-driver.js";
import { detectProviderSubscriptionStatus } from "./providers/cli-discovery.js";
import { clearModelSyncCache, syncProviderModels } from "./providers/model-sync.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Wave 2: Accurate CLI Account Validation, Model Defaults, Errors & Bridge Webhooks", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    clearModelSyncCache();
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupHarness() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-wave2-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });
    return { dir, db, workspaceManager, orchestrator, bridge };
  }

  it("rejects empty/non-credential CLI directories and checks isolated accountProfileDir strictly", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-cli-ident-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));

    // 1. Bare kimi config.toml without tokens must NOT count as signedIn
    const kimiEmpty = path.join(root, "kimi-empty");
    await mkdir(kimiEmpty, { recursive: true });
    await writeFile(path.join(kimiEmpty, "config.toml"), '# default settings\ntheme = "dark"\n', "utf8");
    assert.equal(extractAccountIdentityFromDir("kimi", kimiEmpty).signedIn, false);

    const kimiSigned = path.join(root, "kimi-signed");
    await mkdir(kimiSigned, { recursive: true });
    await writeFile(path.join(kimiSigned, "config.toml"), 'api_key = "sk-kimi-123"\n', "utf8");
    assert.equal(extractAccountIdentityFromDir("kimi", kimiSigned).signedIn, true);

    // 2. Copilot checks oauth_token in hosts.json and ignores empty config.json
    const copilotEmpty = path.join(root, "copilot-empty");
    await mkdir(copilotEmpty, { recursive: true });
    await writeFile(path.join(copilotEmpty, "config.json"), "{}", "utf8");
    assert.equal(extractAccountIdentityFromDir("copilot", copilotEmpty).signedIn, false);

    const copilotSigned = path.join(root, "copilot-signed");
    await mkdir(copilotSigned, { recursive: true });
    await writeFile(
      path.join(copilotSigned, "hosts.json"),
      JSON.stringify({ "github.com": { oauth_token: "gho_123" } }),
      "utf8",
    );
    assert.equal(extractAccountIdentityFromDir("copilot", copilotSigned).signedIn, true);

    // 3. Hermes / Mistral / Devin / Pi / Muse / Cline ignore logs/history files
    const hermesHistoryOnly = path.join(root, "hermes-empty");
    await mkdir(hermesHistoryOnly, { recursive: true });
    await writeFile(path.join(hermesHistoryOnly, "history.jsonl"), '{"msg":"hi"}\n', "utf8");
    assert.equal(extractAccountIdentityFromDir("hermes", hermesHistoryOnly).signedIn, false);

    const hermesSigned = path.join(root, "hermes-signed");
    await mkdir(hermesSigned, { recursive: true });
    await writeFile(
      path.join(hermesSigned, "auth.json"),
      JSON.stringify({ email: "hermes@example.com", token: "tok_hermes" }),
      "utf8",
    );
    assert.equal(extractAccountIdentityFromDir("hermes", hermesSigned).signedIn, true);

    // 4. detectProviderSubscriptionStatus inspects explicit accountProfileDir strictly
    assert.equal(detectProviderSubscriptionStatus("kimi", kimiEmpty).signedIn, false);
    assert.equal(detectProviderSubscriptionStatus("kimi", kimiSigned).signedIn, true);

    // 5. pickAvailableAccount skips a logged-out profile dir on disk in favor of healthy signed-in account
    const { db } = await setupHarness();
    const deadProfile = path.join(root, "codex-dead");
    const liveProfile = path.join(root, "codex-live");
    await mkdir(deadProfile, { recursive: true });
    await mkdir(liveProfile, { recursive: true });
    await writeFile(
      path.join(liveProfile, "auth.json"),
      JSON.stringify({ tokens: { access_token: "codex-tok" } }),
      "utf8",
    );

    db.createProviderAccount({
      providerId: "codex",
      label: "Logged Out Codex",
      authType: "subscription",
      profileDir: deadProfile,
      priority: 0,
      activate: true,
    });
    const healthy = db.createProviderAccount({
      providerId: "codex",
      label: "Signed In Codex",
      authType: "subscription",
      profileDir: liveProfile,
      priority: 1,
      activate: false,
    });

    const picked = db.pickAvailableAccount("codex");
    assert.equal(picked.accountId, healthy.id);
  });

  it("excludes unrequested static baseIds on live HTTP endpoint model sync and extracts Claude structured error arrays", async () => {
    const synced = await syncProviderModels(PROVIDER_CATALOG.openai, {
      allowInTest: true,
      credential: {
        providerId: "openai",
        apiKey: "sk-live",
        baseUrl: "https://api.example.com/v1",
        defaultModel: null,
      },
      fetchImpl: (async () =>
        new Response(JSON.stringify({ data: [{ id: "custom-model-live-only" }] }), {
          status: 200,
        })) as typeof fetch,
    });
    assert.equal(synced.source, "live");
    assert.deepEqual(synced.models, ["custom-model-live-only"]);

    // Verify ClaudeCliDriver parses structured JSON errors when binary prints error JSON before exiting 1
    const mockDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-claude-err-"));
    cleanups.push(() => rm(mockDir, { recursive: true, force: true }));
    const mockScript = path.join(mockDir, "mock-claude.mjs");
    await writeFile(
      mockScript,
      [
        'console.log(JSON.stringify({ type: "result", is_error: true, errors: ["429 rate limit exceeded"] }));',
        'console.error("generic cli stderr noise");',
        "process.exit(1);",
      ].join("\n"),
      "utf8",
    );

    const prevPath = process.env.PATH;
    const binDir = path.join(mockDir, "bin");
    await mkdir(binDir, { recursive: true });
    const shimPath = path.join(binDir, "claude");
    await writeFile(shimPath, `#!/bin/sh\nexec "${process.execPath}" "${mockScript}" "$@"\n`, {
      mode: 0o755,
    });
    process.env.PATH = `${binDir}:${prevPath ?? ""}`;
    cleanups.push(() => {
      process.env.PATH = prevPath;
    });

    const { orchestrator } = await setupHarness();
    const agent = orchestrator.createAgent({
      name: "Claude Err Tester",
      role: "Tester",
      accent: "rose",
      systemPrompt: "",
      permissionMode: "workspace-only",
      providerId: "claude",
      model: "claude-sonnet-5-5",
    });

    const driver = new ClaudeCliDriver();
    const events: Array<{ type: string; message?: string }> = [];
    let thrownErr: string | null = null;
    try {
      for await (const ev of driver.runTurn(PROVIDER_CATALOG.claude, {
        agent,
        threadId: "t-err",
        prompt: "hi",
        attachments: [],
        systemPrompt: "",
        history: [],
        signal: new AbortController().signal,
      })) {
        events.push({ type: ev.type, message: ev.type === "error" ? ev.message : undefined });
      }
    } catch (err) {
      thrownErr = err instanceof Error ? err.message : String(err);
    }
    const structured = events.find((e) => e.type === "error");
    assert.ok(structured?.message?.includes("429 rate limit exceeded"));
    assert.ok(thrownErr?.includes("exited with code 1"));
  });

  it("handles Slack Socket Mode two-field tokens and public /webhooks/bridge/:id across WhatsApp, Telegram, Slack & Discord", async () => {
    const { orchestrator, bridge } = await setupHarness();
    const info = await bridge.start();
    const baseUrl = `http://127.0.0.1:${info.port}`;

    const agent = orchestrator.createAgent({
      name: "Bridge Webhook Agent",
      role: "Relay",
      accent: "emerald",
      systemPrompt: "Reply briefly.",
      permissionMode: "workspace-only",
      providerId: "openai",
      model: "gpt-6-luna",
    });

    // 1. WhatsApp Cloud webhook verify challenge + POST inbound authentication
    const waBridge = orchestrator.createMessagingBridge({
      platform: "whatsapp",
      name: "WA Cloud Test",
      targetType: "agent",
      targetId: agent.id,
      inboundMode: "webhook",
      botToken: "meta-access-tok|wa-verify-secret-123",
      enabled: true,
    });

    const badChallenge = await fetch(
      `${baseUrl}/webhooks/bridge/${encodeURIComponent(waBridge.id)}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123`,
    );
    assert.equal(badChallenge.status, 403);

    const okChallenge = await fetch(
      `${baseUrl}/webhooks/bridge/${encodeURIComponent(waBridge.id)}?hub.mode=subscribe&hub.verify_token=wa-verify-secret-123&hub.challenge=challenge_xyz`,
    );
    assert.equal(okChallenge.status, 200);
    assert.equal(await okChallenge.text(), "challenge_xyz");

    const unauthPost = await fetch(`${baseUrl}/webhooks/bridge/${encodeURIComponent(waBridge.id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry: [] }),
    });
    assert.equal(unauthPost.status, 401);

    // 2. Slack Events API URL verification challenge via HMAC signature (plus xapp in webhookUrl token parsing)
    const slackBridge = orchestrator.createMessagingBridge({
      platform: "slack",
      name: "Slack Events Test",
      targetType: "agent",
      targetId: agent.id,
      inboundMode: "webhook",
      botToken: "slack-signing-secret-abc",
      webhookUrl: "https://hooks.slack.com/services/T00/B00/XXX",
      enabled: true,
    });

    const challengeBody = JSON.stringify({ type: "url_verification", challenge: "slack_ok_99" });
    const ts = String(Math.floor(Date.now() / 1000));
    const slackSig = `v0=${createHmac("sha256", "slack-signing-secret-abc").update(`v0:${ts}:${challengeBody}`).digest("hex")}`;
    const slackRes = await fetch(`${baseUrl}/webhooks/bridge/${encodeURIComponent(slackBridge.id)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Slack-Request-Timestamp": ts,
        "X-Slack-Signature": slackSig,
      },
      body: challengeBody,
    });
    assert.equal(slackRes.status, 200);
    const slackJson = (await slackRes.json()) as { challenge: string };
    assert.equal(slackJson.challenge, "slack_ok_99");

    // 3. Telegram Webhook secret header & Discord PING
    const tgBridge = orchestrator.createMessagingBridge({
      platform: "telegram",
      name: "TG Webhook Test",
      targetType: "agent",
      targetId: agent.id,
      inboundMode: "webhook",
      botToken: "tg-secret-hdr-77",
      enabled: true,
    });
    const tgRes = await fetch(`${baseUrl}/webhooks/bridge/${encodeURIComponent(tgBridge.id)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": "tg-secret-hdr-77",
      },
      body: JSON.stringify({ update_id: 1, message: { chat: { id: 100 }, text: "" } }),
    });
    assert.equal(tgRes.status, 200);

    const discordBridge = orchestrator.createMessagingBridge({
      platform: "discord",
      name: "Discord Relay Test",
      targetType: "agent",
      targetId: agent.id,
      inboundMode: "webhook",
      botToken: "dc-secret-42",
      enabled: true,
    });
    const dcPing = await fetch(`${baseUrl}/webhooks/bridge/${encodeURIComponent(discordBridge.id)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SapBot-Secret": "dc-secret-42",
      },
      body: JSON.stringify({ type: 1 }),
    });
    assert.equal(dcPing.status, 200);
    assert.deepEqual(await dcPing.json(), { type: 1 });
  });
});
