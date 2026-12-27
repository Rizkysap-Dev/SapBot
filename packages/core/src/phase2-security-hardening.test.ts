import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import { WebSocket } from "ws";
import { sanitizeSvgMarkup } from "../../../apps/desktop/src/renderer/src/utils/sanitize-svg.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase, type VaultKeyProtector } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function createMockProtector(): VaultKeyProtector {
  return {
    isAvailable: () => true,
    protect: (buf) => `sealed:${buf.toString("hex")}`,
    unprotect: (sealed) => {
      if (!sealed.startsWith("sealed:")) {
        throw new Error("Unexpected sealed payload");
      }
      return Buffer.from(sealed.slice("sealed:".length), "hex");
    },
  };
}

describe("Phase 2 Security Hardening (A, B, F, H)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn?.();
    }
  });

  it("preserves the existing key file when a mandatory keyring is unavailable", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "vault-backend-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, "vault.db");
    const original = new SapBotDatabase(file);
    original.saveProviderCredential({ providerId: "openai", apiKey: "local" });
    original.close();
    const locked = new SapBotDatabase(file, {
      vaultKeyProtector: {
        ...createMockProtector(),
        isAvailable: () => false,
        requireProtectedStorage: true,
      },
    });
    try {
      assert.throws(
        () => locked.saveProviderCredential({ providerId: "openai", apiKey: "other" }),
        /keyring/,
      );
    } finally {
      locked.close();
    }
    const reopened = new SapBotDatabase(file);
    try {
      assert.equal(reopened.getProviderCredential("openai")?.apiKey, "local");
    } finally {
      reopened.close();
    }
  });

  it("seals vault master key via VaultKeyProtector, uses 0o600 keyfile fallback, and encrypts secret columns", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-sec-a-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    // 1. Disk DB without protector creates 0o600 .vault-key file (not in SQLite settings)
    const fallbackDbPath = path.join(dir, "fallback.db");
    const db1 = new SapBotDatabase(fallbackDbPath);
    const { agent } = db1.createAgent({
      name: "Sec Agent",
      role: "Security",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: dir,
      permissionMode: "workspace-only",
    });
    db1.saveProviderCredential({ providerId: "openai", apiKey: "sk-secret-value-1" });
    db1.createMessagingBridge({
      platform: "telegram",
      name: "Sec Bot",
      targetType: "agent",
      targetId: agent.id,
      botToken: "123456:telegram-secret-token",
      webhookUrl: "",
      allowedChatId: "",
      enabled: false,
    });
    const hook = db1.createWebhook({
      name: "Deploy Hook",
      slug: "deploy-hook",
      secret: "wh-super-secret",
      targetType: "agent",
      targetId: agent.id,
      promptTemplate: "{{payload}}",
      enabled: true,
    });
    assert.equal(hook.secret, "wh-super-secret");
    db1.close();

    const keyFile = `${fallbackDbPath}.vault-key`;
    assert.equal(existsSync(keyFile), true);
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);

    // Inspect raw SQLite rows directly to confirm zero plaintext secrets or hex master key
    const rawInspector = new DatabaseSync(fallbackDbPath);
    const hexRow = rawInspector
      .prepare("SELECT value FROM settings WHERE key = 'vault_master_key_hex'")
      .get() as { value: string } | undefined;
    assert.equal(hexRow, undefined);

    const credRow = rawInspector
      .prepare("SELECT api_key FROM provider_credentials WHERE provider_id = 'openai'")
      .get() as { api_key: string };
    assert.ok(credRow.api_key.startsWith("enc:v1:"));
    assert.equal(credRow.api_key.includes("sk-secret-value-1"), false);

    const bridgeRow = rawInspector.prepare("SELECT bot_token FROM messaging_bridges LIMIT 1").get() as {
      bot_token: string;
    };
    assert.ok(bridgeRow.bot_token.startsWith("enc:v1:"));
    assert.equal(bridgeRow.bot_token.includes("telegram-secret-token"), false);

    const webhookRow = rawInspector.prepare("SELECT secret FROM webhooks LIMIT 1").get() as {
      secret: string;
    };
    assert.ok(webhookRow.secret.startsWith("enc:v1:"));
    assert.equal(webhookRow.secret.includes("wh-super-secret"), false);
    rawInspector.close();

    // 2. Reopening with VaultKeyProtector upgrades .vault-key into sealed setting and deletes .vault-key
    const protector = createMockProtector();
    const db2 = new SapBotDatabase(fallbackDbPath, { vaultKeyProtector: protector });
    assert.equal(existsSync(keyFile), false);
    assert.equal(db2.getSetting("vault_master_key_hex"), null);
    assert.ok(db2.getSetting("vault_master_key_sealed")?.startsWith("sealed:"));
    assert.equal(db2.getProviderCredential("openai")?.apiKey, "sk-secret-value-1");
    assert.equal(db2.listMessagingBridgesWithTokens()[0]?.botToken, "123456:telegram-secret-token");
    assert.equal(db2.getWebhookBySlug("deploy-hook")?.secret, "wh-super-secret");
    db2.close();
  });

  it("migrates legacy plaintext vault_master_key_hex and plaintext secret rows on database open", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-sec-migrate-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, "legacy.db");

    // Seed schema first, then inject legacy plaintext rows
    const initDb = new SapBotDatabase(dbPath);
    const { agent } = initDb.createAgent({
      name: "Legacy Agent",
      role: "Tester",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      workspacePath: dir,
      permissionMode: "workspace-only",
    });
    initDb.close();

    const raw = new DatabaseSync(dbPath);
    const legacyKeyHex = "a".repeat(64);
    const now = new Date().toISOString();
    raw
      .prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
      .run("vault_master_key_hex", legacyKeyHex, now);
    raw
      .prepare("INSERT INTO provider_credentials (provider_id, api_key, updated_at) VALUES (?, ?, ?)")
      .run("openai", "sk-legacy-plain", now);
    raw
      .prepare(
        `INSERT INTO messaging_bridges (id, platform, name, target_type, target_id, bot_token, enabled, status, created_at)
         VALUES (?, 'discord', 'Legacy Discord', 'agent', ?, ?, 0, 'idle', ?)`,
      )
      .run("br-legacy", agent.id, "discord-plain-token", now);
    raw
      .prepare(
        `INSERT INTO webhooks (id, name, slug, secret, target_type, target_id, prompt_template, enabled, created_at)
         VALUES (?, 'Legacy Hook', 'legacy-hook', ?, 'agent', ?, '{{payload}}', 1, ?)`,
      )
      .run("wh-legacy", "legacy-wh-secret", agent.id, now);
    raw.close();

    const migratedDb = new SapBotDatabase(dbPath, { vaultKeyProtector: createMockProtector() });
    assert.equal(migratedDb.getSetting("vault_master_key_hex"), null);
    assert.equal(migratedDb.getSetting("vault_master_key_sealed"), `sealed:${legacyKeyHex}`);
    assert.equal(migratedDb.getProviderCredential("openai")?.apiKey, "sk-legacy-plain");
    assert.equal(migratedDb.listMessagingBridgesWithTokens()[0]?.botToken, "discord-plain-token");
    assert.equal(migratedDb.getWebhookBySlug("legacy-hook")?.secret, "legacy-wh-secret");
    migratedDb.close();

    const verifyRaw = new DatabaseSync(dbPath);
    const rawCred = verifyRaw
      .prepare("SELECT api_key FROM provider_credentials WHERE provider_id = 'openai'")
      .get() as { api_key: string };
    assert.ok(rawCred.api_key.startsWith("enc:v1:"));
    verifyRaw.close();
  });

  it("blocks webhook secret bypass, rejects HTTP ?token=, removes wildcard CORS, and validates routes with Zod", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-sec-bf-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    bridge.setAdminPin("1234");

    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const agent = orchestrator.createAgent({
      name: "Bridge Test Agent",
      role: "Tester",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4.1-mini",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const thread = orchestrator.createThread(agent.id, "Initial");
    orchestrator.createWebhook({
      name: "Strict Hook",
      slug: "strict-hook",
      secret: "correct-secret-123",
      targetType: "agent",
      targetId: agent.id,
      promptTemplate: "Ping: {{payload}}",
      enabled: true,
    });

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const authHeaders = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
      "X-SapBot-Admin-Pin": "1234",
    };

    // Point B: missing / empty / wrong webhook secret rejected with 401
    const missingSecretRes = await fetch(`${baseUrl}/webhooks/strict-hook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "push" }),
    });
    assert.equal(missingSecretRes.status, 401);

    const emptySecretRes = await fetch(`${baseUrl}/webhooks/strict-hook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SapBot-Secret": "" },
      body: JSON.stringify({ event: "push" }),
    });
    assert.equal(emptySecretRes.status, 401);

    const wrongSecretRes = await fetch(`${baseUrl}/webhooks/strict-hook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SapBot-Secret": "wrong-secret" },
      body: JSON.stringify({ event: "push" }),
    });
    assert.equal(wrongSecretRes.status, 401);

    const malformedJsonRes = await fetch(`${baseUrl}/webhooks/strict-hook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SapBot-Secret": "correct-secret-123" },
      body: "{bad-json",
    });
    assert.equal(malformedJsonRes.status, 400);

    // Direct orchestrator call with null secret also rejected
    const directMissing = await orchestrator.triggerWebhookBySlug("strict-hook", null, "{}");
    assert.equal(directMissing.ok, false);
    assert.equal(orchestrator.listWebhooks()[0]?.triggerCount, 0);

    // Valid secret triggers cleanly
    const validWebhookRes = await fetch(`${baseUrl}/webhooks/strict-hook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-SapBot-Secret": "correct-secret-123" },
      body: JSON.stringify({ event: "ok" }),
    });
    assert.equal(validWebhookRes.status, 202);
    assert.equal(orchestrator.listWebhooks()[0]?.triggerCount, 1);

    // ?token= query param rejected on both HTTP endpoints and WebSocket upgrade
    const queryTokenHttp = await fetch(`${baseUrl}/api/agents?token=${encodeURIComponent(info.token)}`);
    assert.equal(queryTokenHttp.status, 401);

    const wsQueryRejected = await new Promise<boolean>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`);
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("WS query token rejection timeout"));
      }, 3000);
      ws.on("open", () => {
        clearTimeout(timeout);
        ws.close();
        resolve(false);
      });
      ws.on("error", () => {
        clearTimeout(timeout);
        resolve(true);
      });
    });
    assert.equal(wsQueryRejected, true);

    const wsConnected = await new Promise<boolean>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("WS connect timeout"));
      }, 3000);
      ws.on("open", () => {
        clearTimeout(timeout);
        ws.close();
        resolve(true);
      });
      ws.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
    assert.equal(wsConnected, true);

    // Point F2: Wildcard CORS headers removed; only explicit trusted local/LAN origins allowed
    const preflightRes = await fetch(`${baseUrl}/api/agents`, { method: "OPTIONS" });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get("access-control-allow-origin"), null);

    const agentsRes = await fetch(`${baseUrl}/api/agents`, { headers: authHeaders });
    assert.equal(agentsRes.status, 200);
    assert.equal(agentsRes.headers.get("access-control-allow-origin"), null);

    const evilCorsRes = await fetch(`${baseUrl}/api/agents`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(evilCorsRes.status, 204);
    assert.equal(evilCorsRes.headers.get("access-control-allow-origin"), null);

    const webCorsRes = await fetch(`${baseUrl}/api/agents`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:8081" },
    });
    assert.equal(webCorsRes.status, 204);
    assert.equal(webCorsRes.headers.get("access-control-allow-origin"), "http://localhost:8081");

    // Point F3: Zod validation rejects invalid payloads with 400
    const invalidBodies: Array<{ path: string; method: string; body: unknown }> = [
      { path: `/api/threads/${thread.id}`, method: "PATCH", body: { title: "   " } },
      { path: `/api/threads/${thread.id}/hidden`, method: "POST", body: { hidden: "yes" } },
      { path: `/api/threads/${thread.id}/pin`, method: "POST", body: { pinned: 1 } },
      { path: "/api/voice/speak", method: "POST", body: { text: "" } },
      { path: "/api/providers/sign-in", method: "POST", body: { providerId: 123 } },
      { path: "/api/agent-data/query", method: "POST", body: { sql: "" } },
      { path: "/api/remote-desktop/sessions", method: "POST", body: { fps: 999 } },
      { path: `/api/agents/${agent.id}/messages`, method: "POST", body: ["not-an-object"] },
    ];
    for (const tc of invalidBodies) {
      const res = await fetch(`${baseUrl}${tc.path}`, {
        method: tc.method,
        headers: authHeaders,
        body: JSON.stringify(tc.body),
      });
      assert.equal(res.status, 400, `Expected 400 for ${tc.method} ${tc.path}`);
    }
  });

  it("strips active script, iframe, event handlers, foreignObject, and javascript: URIs from SVG markup", () => {
    const dirty =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><iframe src="https://evil.test"></iframe><foreignObject><div>html</div></foreignObject><a href="javascript:alert(3)"><rect onclick="alert(4)" width="10" height="10"/></a></svg>';
    const clean = sanitizeSvgMarkup(dirty);
    assert.equal(clean.includes("<script"), false);
    assert.equal(clean.includes("<iframe"), false);
    assert.equal(clean.toLowerCase().includes("<foreignobject"), false);
    assert.equal(clean.includes("onload="), false);
    assert.equal(clean.includes("onclick="), false);
    assert.equal(clean.includes("javascript:"), false);
    assert.equal(clean.includes("<rect"), true);

    const mermaidAllowed = sanitizeSvgMarkup(dirty, { allowForeignObject: true });
    assert.equal(mermaidAllowed.toLowerCase().includes("<foreignobject"), true);
    assert.equal(mermaidAllowed.includes("<script"), false);
  });
});
