import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  HostBridgeServer,
  SapBotDatabase,
  SapBotOrchestrator,
  validateHttpMcpUrl,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

async function createOrchestrator(mode: "local" | "vps" = "local") {
  const root = makeTempDir(`sapbot-mcp-oauth-${mode}-`);
  const dbPath = path.join(root, "sapbot.db");
  const vaultKeyPath = `${dbPath}.vault-key`;
  const workspaceRoot = path.join(root, "SapBot");
  const db = new SapBotDatabase(dbPath, { vaultKeyFilePath: vaultKeyPath });
  const workspaceManager = new WorkspaceManager(workspaceRoot);
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    mode,
    version: "0.2.5-test",
  });
  return { root, db, orchestrator };
}

interface MockOAuthServerHandle {
  baseUrl: string;
  lastDcrPayload: Record<string, unknown> | null;
  lastAuthCodeRequest: { codeChallenge: string; state: string; redirectUri: string; clientId: string } | null;
  tokenExchangeCount: number;
  refreshCount: number;
  revokeCurrentAccessToken: () => void;
  close: () => Promise<void>;
}

async function startMockOAuthMcpServer(): Promise<MockOAuthServerHandle> {
  let validAccessToken = "access-token-v1";
  const validRefreshToken = "refresh-token-v1";
  let issuedCode = "auth-code-123";
  let lastChallenge = "";
  let lastDcrPayload: Record<string, unknown> | null = null;
  let lastAuthCodeRequest: MockOAuthServerHandle["lastAuthCodeRequest"] = null;
  let tokenExchangeCount = 0;
  let refreshCount = 0;

  let baseUrl = "";
  const srv = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? "/", baseUrl || "http://127.0.0.1");
    const method = req.method ?? "GET";

    const readBody = async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks).toString("utf8");
    };

    if (method === "GET" && reqUrl.pathname === "/.well-known/oauth-protected-resource/mcp") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          resource: `${baseUrl}/mcp`,
          authorization_servers: [`${baseUrl}/oauth`],
          scopes_supported: ["read", "write"],
        }),
      );
      return;
    }

    if (method === "GET" && reqUrl.pathname === "/.well-known/oauth-authorization-server/oauth") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: `${baseUrl}/oauth`,
          authorization_endpoint: `${baseUrl}/oauth/authorize`,
          token_endpoint: `${baseUrl}/oauth/token`,
          registration_endpoint: `${baseUrl}/oauth/register`,
          code_challenge_methods_supported: ["S256"],
        }),
      );
      return;
    }

    if (method === "POST" && reqUrl.pathname === "/oauth/register") {
      const raw = await readBody();
      lastDcrPayload = JSON.parse(raw) as Record<string, unknown>;
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          client_id: "dyn-client-abc",
          client_secret: "dyn-secret-xyz",
          redirect_uris: lastDcrPayload.redirect_uris,
        }),
      );
      return;
    }

    if (method === "POST" && reqUrl.pathname === "/oauth/token") {
      const raw = await readBody();
      const params = new URLSearchParams(raw);
      const grantType = params.get("grant_type");
      if (grantType === "authorization_code") {
        tokenExchangeCount += 1;
        const verifier = params.get("code_verifier") ?? "";
        const computed = createHash("sha256")
          .update(verifier)
          .digest("base64")
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=+$/g, "");
        if (params.get("code") !== issuedCode || computed !== lastChallenge) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_grant", error_description: "PKCE mismatch" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: validAccessToken,
            refresh_token: validRefreshToken,
            token_type: "Bearer",
            expires_in: 3600,
            scope: "read write",
          }),
        );
        return;
      }

      if (grantType === "refresh_token") {
        refreshCount += 1;
        if (params.get("refresh_token") !== validRefreshToken) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_grant" }));
          return;
        }
        validAccessToken = `access-token-refreshed-${refreshCount}`;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: validAccessToken,
            refresh_token: validRefreshToken,
            token_type: "Bearer",
            expires_in: 3600,
            scope: "read write",
          }),
        );
        return;
      }
    }

    if (reqUrl.pathname === "/mcp" && method === "POST") {
      const authHeader = req.headers.authorization ?? "";
      if (authHeader !== `Bearer ${validAccessToken}`) {
        res.writeHead(401, {
          "Content-Type": "application/json",
          "WWW-Authenticate": `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp"`,
        });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }

      const raw = await readBody();
      const body = JSON.parse(raw) as { id?: number; method?: string; params?: { name?: string } };
      if (body.method === "initialize") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "mcp-session-id": "sess-1",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { protocolVersion: "2024-11-05", capabilities: {} },
          }),
        );
        return;
      }
      if (body.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }
      if (body.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: [
                {
                  name: "notion_search",
                  description: "Search Notion pages",
                  inputSchema: { type: "object", properties: { query: { type: "string" } } },
                },
              ],
            },
          }),
        );
        return;
      }
      if (body.method === "tools/call") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              content: [{ type: "text", text: `ok:${body.params?.name ?? ""}:${authHeader}` }],
              isError: false,
            },
          }),
        );
        return;
      }
    }

    res.writeHead(404);
    res.end("not found");
  });

  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
  const addr = srv.address();
  assert.ok(addr && typeof addr !== "string");
  baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    get lastDcrPayload() {
      return lastDcrPayload;
    },
    get lastAuthCodeRequest() {
      return lastAuthCodeRequest;
    },
    get tokenExchangeCount() {
      return tokenExchangeCount;
    },
    get refreshCount() {
      return refreshCount;
    },
    revokeCurrentAccessToken: () => {
      validAccessToken = "revoked-forcing-refresh";
    },
    close: () =>
      new Promise<void>((resolve) => {
        srv.close(() => resolve());
      }),
    ...({
      __captureAuthorizeUrl: (rawAuthUrl: string) => {
        const u = new URL(rawAuthUrl);
        lastChallenge = u.searchParams.get("code_challenge") ?? "";
        lastAuthCodeRequest = {
          codeChallenge: lastChallenge,
          state: u.searchParams.get("state") ?? "",
          redirectUri: u.searchParams.get("redirect_uri") ?? "",
          clientId: u.searchParams.get("client_id") ?? "",
        };
        issuedCode = `code-${lastAuthCodeRequest.state.slice(0, 8)}`;
        return `${lastAuthCodeRequest.redirectUri}?code=${encodeURIComponent(issuedCode)}&state=${encodeURIComponent(lastAuthCodeRequest.state)}`;
      },
    } as Record<string, unknown>),
  } as MockOAuthServerHandle & { __captureAuthorizeUrl: (url: string) => string };
}

describe("Unified MCP OAuth 2.1 & Connector Auth", () => {
  it("completes RFC 9728/8414 discovery, DCR, PKCE exchange, token redaction, and auto-refresh retry", async () => {
    const mockSrv = (await startMockOAuthMcpServer()) as MockOAuthServerHandle & {
      __captureAuthorizeUrl: (url: string) => string;
    };
    const { orchestrator } = await createOrchestrator("local");
    try {
      const server = await orchestrator.createMcpServer({
        name: "Notion Workspace",
        transport: "http",
        command: null,
        args: [],
        env: {},
        url: `${mockSrv.baseUrl}/mcp`,
        headers: {},
        enabled: false,
      });

      const flow = await orchestrator.startMcpOAuth({ serverId: server.id });
      assert.ok(flow.loopbackPort && flow.loopbackPort > 0);
      assert.ok(flow.authUrl.includes("code_challenge_method=S256"));
      assert.equal(mockSrv.lastDcrPayload?.client_name, "SapBot MCP Client");

      const callbackUrl = mockSrv.__captureAuthorizeUrl(flow.authUrl);
      const completed = await orchestrator.completeMcpOAuth({
        flowId: flow.flowId,
        callbackUrl,
      });

      assert.equal(completed.flow.status, "completed");
      assert.equal(completed.server?.status, "connected");
      assert.equal(completed.server?.tools.length, 1);
      assert.equal(completed.server?.tools[0]?.name, "notion_search");
      assert.equal(completed.server?.oauthConnected, true);
      assert.equal(completed.server?.authMode, "oauth");
      // Secret tokens must never leak via listMcpServers()
      const listed = orchestrator.listMcpServers();
      assert.equal(listed[0]?.headers.Authorization, undefined);

      // Revoke active access token to force 401 -> automatic refresh_token rotation & retry
      mockSrv.revokeCurrentAccessToken();
      const toolResult = await orchestrator.callMcpTool({
        serverId: server.id,
        toolName: "notion_search",
        argumentsJson: '{"query":"roadmap"}',
      });
      assert.equal(toolResult.isError, false);
      assert.ok(toolResult.content.includes("access-token-refreshed-1"));
      assert.equal(mockSrv.refreshCount, 1);

      // Disconnect clears stored OAuth session
      const disconnected = await orchestrator.disconnectMcpOAuth(server.id);
      assert.equal(disconnected?.oauthConnected, false);
    } finally {
      await orchestrator.dispose();
      await mockSrv.close();
    }
  });

  it("handles public VPS GET /api/mcp/oauth/callback without Bearer header for Mobile/Remote clients", async () => {
    const mockSrv = (await startMockOAuthMcpServer()) as MockOAuthServerHandle & {
      __captureAuthorizeUrl: (url: string) => string;
    };
    const { orchestrator } = await createOrchestrator("vps");
    const bridge = new HostBridgeServer({
      orchestrator,
      port: 0,
      host: "127.0.0.1",
      mode: "vps",
    });

    try {
      const info = await bridge.start();
      const baseBridgeUrl = `http://127.0.0.1:${info.port}`;
      const server = await orchestrator.createMcpServer({
        name: "Linear Issues",
        transport: "http",
        command: null,
        args: [],
        env: {},
        url: `${mockSrv.baseUrl}/mcp`,
        headers: {},
        enabled: false,
      });

      const flow = await orchestrator.startMcpOAuth({
        serverId: server.id,
        redirectUri: `${baseBridgeUrl}/api/mcp/oauth/callback`,
      });
      assert.equal(flow.loopbackPort, null);

      const callbackUrl = mockSrv.__captureAuthorizeUrl(flow.authUrl);
      const browserRes = await fetch(callbackUrl);
      assert.equal(browserRes.status, 200);
      const html = await browserRes.text();
      assert.ok(html.includes("Linear Issues Authorized"));

      const flowStatus = orchestrator.getMcpOAuthFlow(flow.flowId);
      assert.equal(flowStatus?.status, "completed");

      const servers = orchestrator.listMcpServers();
      assert.equal(servers[0]?.oauthConnected, true);
      assert.equal(servers[0]?.status, "connected");
    } finally {
      await bridge.stop();
      await orchestrator.dispose();
      await mockSrv.close();
    }
  });

  it("cross-shares GitHub Connector credentials automatically into GitHub MCP requests", async () => {
    let observedAuth = "";
    const ghMcpSrv = http.createServer(async (req, res) => {
      observedAuth = req.headers.authorization ?? "";
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
        id?: number;
        method?: string;
      };
      if (body.method === "initialize") {
        res.writeHead(200, { "Content-Type": "application/json", "mcp-session-id": "gh-1" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { protocolVersion: "2025-06-18", capabilities: {} },
          }),
        );
        return;
      }
      if (body.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }
      if (body.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { tools: [{ name: "get_me", description: "Current GitHub user", inputSchema: {} }] },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => ghMcpSrv.listen(0, "127.0.0.1", () => resolve()));
    const addr = ghMcpSrv.address();
    assert.ok(addr && typeof addr !== "string");

    const { db, orchestrator } = await createOrchestrator("local");
    try {
      db.saveConnectorConfig("github", {
        token: "ghp_unified_connector_token",
        login: "sapbot-user",
      });
      const srv = await orchestrator.createMcpServer({
        name: "GitHub MCP Connector",
        transport: "http",
        command: null,
        args: ["github-mcp-server"],
        env: {},
        url: `http://127.0.0.1:${addr.port}/mcp`,
        headers: {},
        enabled: true,
      });

      assert.equal(srv.status, "connected");
      assert.equal(srv.authMode, "connector");
      assert.equal(observedAuth, "Bearer ghp_unified_connector_token");
    } finally {
      await orchestrator.dispose();
      await new Promise<void>((resolve) => ghMcpSrv.close(() => resolve()));
    }
  });

  it("blocks cloud metadata SSRF URLs in HTTP MCP validator", () => {
    assert.throws(() => validateHttpMcpUrl("http://169.254.169.254/latest/meta-data"), /Disallowed/);
    assert.throws(() => validateHttpMcpUrl("ftp://example.com/mcp"), /Unsupported/);
  });
});
