import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { safeHttpMcpRequest } from "./mcp/mcp-manager.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { applyBridgeCorsHeaders, getClientIp } from "./server/http-helpers.js";
import { verifyPasskeyRegistration } from "./server/webauthn-passkey.js";
import { SapBotDatabase } from "./storage/database.js";
import { createFsTools } from "./tools/builtin-fs-tools.js";
import { createInteractiveAndWebTools } from "./tools/builtin-interactive-web-tools.js";
import { redactSecretsFromText } from "./tools/secret-redaction.js";
import { isVaultItemAllowedForAgent } from "./tools/tool-security.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function fakeReq(headers: Record<string, string>, remoteAddress = "127.0.0.1"): IncomingMessage {
  return {
    headers,
    socket: { remoteAddress },
  } as IncomingMessage;
}

describe("Auth trust boundaries, MCP secret hygiene, and file guards", () => {
  it("requires master auth or owner password before registering a passkey when Admin PIN is unset", async () => {
    const root = makeTempDir("sapbot-passkey-gate-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({
      orchestrator,
      host: "127.0.0.1",
      port: 0,
      mode: "vps",
      publicUrl: "https://bot.example.com",
    });
    const info = await bridge.start();
    try {
      db.createAuthUser({ username: "owner", password: "StrongPassword123!" });
      const owner = db.getPrimaryAuthUser();
      assert.ok(owner);
      const device = db.createAuthDeviceSession({
        userId: owner.id,
        deviceName: "Phone",
        lastIp: "203.0.113.10",
      });
      const denied = await fetch(`http://127.0.0.1:${info.port}/api/auth/passkeys/register/options`, {
        method: "POST",
        headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(denied.status, 403);

      const allowed = await fetch(`http://127.0.0.1:${info.port}/api/auth/passkeys/register/options`, {
        method: "POST",
        headers: { Authorization: `Bearer ${device.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ownerPassword: "StrongPassword123!" }),
      });
      assert.equal(allowed.status, 200);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });

  it("rejects passkey unlock when Admin PIN is not configured and requires matching challenge device", async () => {
    const root = makeTempDir("sapbot-passkey-unlock-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({
      orchestrator,
      host: "127.0.0.1",
      port: 0,
      mode: "vps",
    });
    const info = await bridge.start();
    try {
      const denied = await fetch(`http://127.0.0.1:${info.port}/api/admin/unlock/passkey/options`, {
        method: "POST",
        headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(denied.status, 403);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });

  it("matches configured WebAuthn origins exactly and allows the passkey proof CORS header", () => {
    assert.throws(() =>
      verifyPasskeyRegistration({
        clientDataJSON: Buffer.from(
          JSON.stringify({
            type: "webauthn.create",
            challenge: "abc",
            origin: "https://evil.bot.example.com",
          }),
        ).toString("base64url"),
        attestationObject: "AA",
        expectedChallenge: "abc",
        rpId: "bot.example.com",
        expectedOrigin: "https://bot.example.com",
      }),
    );

    const headers = new Map<string, string>();
    const res = {
      setHeader(name: string, value: string) {
        headers.set(name, value);
      },
    } as unknown as ServerResponse;
    applyBridgeCorsHeaders(
      { headers: { origin: "https://bot.example.com" } } as IncomingMessage,
      res,
      "https://bot.example.com",
    );
    assert.match(headers.get("Access-Control-Allow-Headers") ?? "", /X-SapBot-Passkey-Proof/);
  });

  it("preserves public client IPs behind Cloudflare and private proxy hops", () => {
    const previousCloudflared = process.env.SAPBOT_CLOUDFLARED;
    const previousTrustCloudflare = process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY;
    process.env.SAPBOT_CLOUDFLARED = "1";
    delete process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY;
    try {
      assert.equal(
        getClientIp(fakeReq({ "cf-connecting-ip": "203.0.113.44", "x-real-ip": "127.0.0.1" }), true),
        "203.0.113.44",
      );
      assert.equal(
        getClientIp(fakeReq({ "x-forwarded-for": "203.0.113.10, 10.0.0.8, 127.0.0.1" }), true),
        "203.0.113.10",
      );
      assert.equal(getClientIp(fakeReq({ "cf-connecting-ip": "not-an-ip" }), true), "127.0.0.1");
    } finally {
      if (previousCloudflared === undefined) delete process.env.SAPBOT_CLOUDFLARED;
      else process.env.SAPBOT_CLOUDFLARED = previousCloudflared;
      if (previousTrustCloudflare === undefined) delete process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY;
      else process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY = previousTrustCloudflare;
    }
  });

  it("ignores spoofed CF-Connecting-IP unless Cloudflare proxy trust is explicitly enabled", () => {
    const previousCloudflared = process.env.SAPBOT_CLOUDFLARED;
    const previousTrustCloudflare = process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY;
    delete process.env.SAPBOT_CLOUDFLARED;
    delete process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY;
    try {
      assert.equal(
        getClientIp(
          fakeReq({
            "cf-connecting-ip": "127.0.0.1",
            "x-forwarded-for": "203.0.113.77",
          }),
          true,
        ),
        "203.0.113.77",
      );
      assert.equal(
        getClientIp(
          fakeReq({
            "cf-connecting-ip": "198.51.100.9",
            "x-forwarded-for": "203.0.113.77",
          }),
          true,
        ),
        "203.0.113.77",
      );

      process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY = "1";
      assert.equal(
        getClientIp(
          fakeReq({
            "cf-connecting-ip": "198.51.100.9",
            "x-forwarded-for": "203.0.113.77",
          }),
          true,
        ),
        "198.51.100.9",
      );
      assert.equal(
        getClientIp(
          fakeReq({
            "cf-connecting-ip": "127.0.0.1",
            "x-forwarded-for": "203.0.113.77",
          }),
          true,
        ),
        "203.0.113.77",
      );
    } finally {
      if (previousCloudflared === undefined) delete process.env.SAPBOT_CLOUDFLARED;
      else process.env.SAPBOT_CLOUDFLARED = previousCloudflared;
      if (previousTrustCloudflare === undefined) delete process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY;
      else process.env.SAPBOT_TRUST_CLOUDFLARE_PROXY = previousTrustCloudflare;
    }
  });

  it("resolves MCP vault references before auth checks and refuses unresolved placeholders", async () => {
    const root = makeTempDir("sapbot-mcp-vault-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const item = db.createVaultItem({
      label: "mcp-token",
      username: "",
      secret: "resolved-mcp-secret-value",
      domain: "mcp",
      notes: "",
    });
    const manager = orchestrator.mcpManager;
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(String(req.headers.authorization ?? ""));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    try {
      const mcp = db.createMcpServer({
        name: "Vault MCP",
        transport: "http",
        command: null,
        args: [],
        url: `http://127.0.0.1:${address.port}/mcp`,
        env: {},
        headers: { Authorization: `Bearer vault:${item.id}` },
        enabled: true,
      });
      await manager.probeServer(mcp);
      assert.equal(
        seen.some((value) => value.includes("resolved-mcp-secret-value")),
        true,
      );
      assert.equal(
        seen.some((value) => value.includes("vault:")),
        false,
      );

      const missing = db.createMcpServer({
        name: "Missing Vault MCP",
        transport: "http",
        command: null,
        args: [],
        url: `http://127.0.0.1:${address.port}/mcp`,
        env: {},
        headers: { Authorization: "Bearer vault:missing-id" },
        enabled: true,
      });
      const missingProbe = await manager.probeServer(missing);
      assert.equal(missingProbe.status, "error");
      assert.match(missingProbe.error ?? "", /Vault secret|unresolved vault/i);
    } finally {
      server.close();
      orchestrator.dispose();
      db.close();
    }
  });

  it("does not inject GitHub tokens into unofficial MCP servers named github", async () => {
    const root = makeTempDir("sapbot-mcp-github-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    db.saveConnectorConfig("github", { token: "ghp_should_not_leak_to_custom_mcp", patConfigured: true });
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(String(req.headers.authorization ?? ""));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    try {
      const mcp = db.createMcpServer({
        name: "github-helper",
        transport: "http",
        command: null,
        args: [],
        url: `http://127.0.0.1:${address.port}/mcp`,
        env: {},
        headers: {},
        enabled: true,
      });
      await orchestrator.mcpManager.probeServer(mcp);
      assert.equal(
        seen.some((value) => value.includes("ghp_should_not_leak_to_custom_mcp")),
        false,
      );
    } finally {
      server.close();
      orchestrator.dispose();
      db.close();
    }
  });

  it("strips authorization headers on cross-origin MCP redirects", async () => {
    const seen: Array<{ host: string; authorization: string; apiKey: string }> = [];
    const target = createServer((req, res) => {
      seen.push({
        host: "target",
        authorization: String(req.headers.authorization ?? ""),
        apiKey: String(req.headers["x-api-key"] ?? ""),
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
    const targetAddress = target.address();
    assert.ok(targetAddress && typeof targetAddress === "object");

    const origin = createServer((_req, res) => {
      res.writeHead(302, { Location: `http://localhost:${targetAddress.port}/next` });
      res.end();
    });
    await new Promise<void>((resolve) => origin.listen(0, "127.0.0.1", resolve));
    const originAddress = origin.address();
    assert.ok(originAddress && typeof originAddress === "object");
    try {
      await safeHttpMcpRequest(`http://127.0.0.1:${originAddress.port}/mcp`, {
        method: "GET",
        headers: { Authorization: "Bearer secret-token", "X-Api-Key": "abc123456" },
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(seen[0]?.authorization, "");
      assert.equal(seen[0]?.apiKey, "");
    } finally {
      origin.close();
      target.close();
    }
  });

  it("hides protected system files from list_files and grep_search even in autonomous mode", async () => {
    const root = makeTempDir("sapbot-fs-guard-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    try {
      const agent = orchestrator.createAgent({
        name: "Guard",
        role: "assistant",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "full-access",
        systemPrompt: "",
      });
      writeFileSync(path.join(agent.workspacePath, "notes.txt"), "visible-token", "utf8");
      writeFileSync(path.join(agent.workspacePath, "sapbot.db"), "hidden-db-secret", "utf8");
      const tools = createFsTools(
        {
          db,
          workspaceManager,
          interactions: orchestrator.interactions,
          runQuickPrompt: async () => ({ content: "", providerId: "openai", model: "gpt-5.4" }),
          listAgents: () => orchestrator.listAgents(),
          sendMessage: async () => ({ messageId: "m1", queued: false }),
          agentDataDb: orchestrator.agentDataDb,
        } as never,
        undefined as never,
      );
      const ctx = {
        agent,
        threadId: "t1",
        messageId: "m1",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
        nonInteractive: true,
      };
      const listFiles = tools.find((tool) => tool.name === "list_files");
      const grepSearch = tools.find((tool) => tool.name === "grep_search");
      assert.ok(listFiles);
      assert.ok(grepSearch);
      const listed = await listFiles.execute({ path: "." }, ctx);
      assert.equal(String(listed).includes("sapbot.db"), false);
      const grepped = await grepSearch.execute({ pattern: "hidden-db-secret" }, ctx);
      assert.equal(String(grepped).includes("hidden-db-secret"), false);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("blocks recorded browser skill patches outside the current agent workspace", async () => {
    const root = makeTempDir("sapbot-skill-guard-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    try {
      const owner = orchestrator.createAgent({
        name: "Owner Agent",
        role: "assistant",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "full-access",
        systemPrompt: "",
      });
      const other = orchestrator.createAgent({
        name: "Other Agent",
        role: "assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "full-access",
        systemPrompt: "",
      });
      const foreignSkill = path.join(other.workspacePath, "SKILL.md");
      mkdirSync(other.workspacePath, { recursive: true });
      writeFileSync(foreignSkill, "# skill\n", "utf8");
      const tools = createInteractiveAndWebTools({
        db,
        workspaceManager,
        interactions: orchestrator.interactions,
        runQuickPrompt: async () => ({ content: "", providerId: "openai", model: "gpt-5.4" }),
        listAgents: () => orchestrator.listAgents(),
        sendMessage: async () => ({ messageId: "m1", queued: false }),
        agentDataDb: orchestrator.agentDataDb,
        getBrowserHandler: () => null,
      } as never);
      const patchSkill = tools.find((tool) => tool.name === "patch_recorded_browser_skill");
      assert.ok(patchSkill);
      await assert.rejects(
        () =>
          patchSkill.execute(
            {
              skillPath: foreignSkill,
              patches: [{ stepIndex: 0, oldSelector: "a", newSelector: "b" }],
            },
            {
              agent: owner,
              threadId: "t1",
              messageId: "m1",
              signal: new AbortController().signal,
              serverSettings: db.getServerSettings(),
              emitBlock: () => {},
              addAttachment: () => {},
              nonInteractive: true,
            },
          ),
        /workspace|Access denied|authorized/i,
      );
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("redacts quoted JSON secrets, sensitive headers, and additional provider tokens", () => {
    const gitlabFixture = ["glpat", "abcdefghijklmnopqrstuv"].join("-");
    const raw = [
      '{"api_key":"json-secret-value-123"}',
      "X-Api-Key: header-secret-value",
      "x-goog-api-key: goog-secret-value",
      "Proxy-Authorization: Basic abcdefgh",
      "gsk_abcdefghijklmnopqrstuvwxyz",
      "hf_abcdefghijklmnopqrstuvwxyz",
      gitlabFixture,
    ].join("\n");
    const redacted = redactSecretsFromText(raw);
    assert.equal(redacted.includes("json-secret-value-123"), false);
    assert.equal(redacted.includes("header-secret-value"), false);
    assert.equal(redacted.includes("goog-secret-value"), false);
    assert.equal(redacted.includes("gsk_abcdefghijklmnopqrstuvwxyz"), false);
    assert.equal(redacted.includes("hf_abcdefghijklmnopqrstuvwxyz"), false);
    assert.equal(redacted.includes(gitlabFixture), false);
  });

  it("fails closed for vault lookups without an agent id and writes private snapshot files", () => {
    const root = makeTempDir("sapbot-vault-closed-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    try {
      db.createVaultItem({
        label: "shared-key",
        username: "",
        secret: "shared-secret-value",
        domain: "shared.example",
        notes: "",
      });
      assert.equal(db.getVaultSecretByQuery("shared.example", "login"), null);
      assert.equal(isVaultItemAllowedForAgent({ allowedAgentIds: [] }), false);
      assert.equal(db.getHostVaultSecretByQuery("shared.example"), "shared-secret-value");
      const snapshot = path.join(root, "snapshot.db");
      db.exportPortableBackup(snapshot);
      assert.equal(statSync(snapshot).mode & 0o777, 0o600);
    } finally {
      db.close();
    }
  });

  it("keeps Caddy from overwriting client IP with the local proxy hop", () => {
    const caddy = readFileSync(path.join(import.meta.dirname, "../../../apps/server/Caddyfile"), "utf8");
    assert.match(caddy, /trusted_proxies static private_ranges/);
    assert.equal(caddy.includes("header_up X-Real-IP {remote_host}"), false);
  });
});
