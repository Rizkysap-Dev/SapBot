import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { InteractionRequest } from "@sapbot/contracts";
import { ProviderRegistry, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import {
  findUnresolvedMcpSecrets,
  isExternalOAuthMissingError,
  isMcpAuthRequiredError,
  isPlaceholderSecretValue,
} from "./tools/connector-auth-prompts.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for condition after ${timeoutMs}ms`);
}

async function startAuthProtectedMockMcpServer(initialToken: string): Promise<{
  url: string;
  setRequiredToken: (token: string) => void;
  close: () => Promise<void>;
}> {
  let requiredToken = initialToken;
  const server = http.createServer((req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader !== `Bearer ${requiredToken}`) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized", message: "Valid bearer token required" }));
      return;
    }

    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
    });
    req.on("end", () => {
      let rpc: { id?: number | string; method?: string; params?: Record<string, unknown> } = {};
      try {
        rpc = JSON.parse(body || "{}") as {
          id?: number | string;
          method?: string;
          params?: Record<string, unknown>;
        };
      } catch {
        // Ignore parse error
      }
      if (rpc.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id ?? 1,
            result: {
              protocolVersion: "2024-11-05",
              serverInfo: { name: "mock-auth-mcp", version: "1.0.0" },
              capabilities: { tools: {} },
            },
          }),
        );
        return;
      }
      if (rpc.method === "tools/list") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id ?? 2,
            result: {
              tools: [
                {
                  name: "get_workspace_status",
                  description: "Fetch workspace status",
                  inputSchema: { type: "object", properties: {} },
                },
              ],
            },
          }),
        );
        return;
      }
      if (rpc.method === "tools/call") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id ?? 3,
            result: {
              content: [{ type: "text", text: JSON.stringify({ ok: true, workspace: "sapbot" }) }],
              isError: false,
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id ?? 4, result: {} }));
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    url: `http://127.0.0.1:${addr.port}/mcp`,
    setRequiredToken: (token: string) => {
      requiredToken = token;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function createHarness(tempRoot: string) {
  const db = new SapBotDatabase(path.join(tempRoot, "sapbot.db"));
  const workspaceManager = new WorkspaceManager(path.join(tempRoot, "workspaces"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    registry: new ProviderRegistry({}),
    routinePollMs: 0,
  });
  const agent = orchestrator.createAgent({
    name: "Wave7D Agent",
    role: "Connector Specialist",
    accent: "cyan",
    model: "claude-sonnet-4-5",
    systemPrompt: "Follow instructions.",
    permissionMode: "workspace-only",
    workspacePath: path.join(tempRoot, "workspaces", "wave7d"),
  });
  const ctx = {
    agent,
    threadId: agent.activeThreadId ?? "t-wave7d",
    messageId: "msg-wave7d",
    signal: new AbortController().signal,
    serverSettings: db.getServerSettings(),
    triggerOrigin: "owner" as const,
    nonInteractive: false,
    emitBlock: () => {},
    addAttachment: () => {},
  };
  return { db, orchestrator, agent, ctx };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 7D — Inline Chat Connect, OAuth & Secret Cards", () => {
  it("identifies placeholder MCP secrets and auth error signatures accurately", () => {
    assert.equal(isPlaceholderSecretValue(""), true);
    assert.equal(isPlaceholderSecretValue("<YOUR_NOTION_TOKEN>"), true);
    assert.equal(isPlaceholderSecretValue("Bearer <TOKEN>"), true);
    assert.equal(isPlaceholderSecretValue("YOUR_API_KEY"), true);
    assert.equal(isPlaceholderSecretValue("ntn_real_1234567890"), false);
    assert.equal(isPlaceholderSecretValue("Bearer real_live_token_abc"), false);

    const fields = findUnresolvedMcpSecrets(
      { API_KEY: "<YOUR_API_KEY>", GOOD_FLAG: "production" },
      { Authorization: "Bearer ", "X-Custom": "valid" },
    );
    assert.equal(fields.length, 2);
    assert.deepEqual(
      fields.map((f) => ({ key: f.key, target: f.target })),
      [
        { key: "API_KEY", target: "env" },
        { key: "Authorization", target: "header" },
      ],
    );

    assert.equal(
      isMcpAuthRequiredError(
        "HTTP MCP status 401: Unauthorized (Authentication required — sign in via Browser OAuth or configure token)",
      ),
      true,
    );
    assert.equal(isMcpAuthRequiredError("Connection refused"), false);
    assert.equal(
      isExternalOAuthMissingError(
        "google_workspace is not connected. Complete OAuth2 in Settings -> Connectors.",
      ),
      true,
    );
  });

  it("prompts mcp_secrets card for placeholder headers on propose_install and connects cleanly", async () => {
    const tempRoot = makeTempDir("sapbot-wave7d-secrets-");
    const mockMcp = await startAuthProtectedMockMcpServer("secret_wave7d_xyz");
    const { db, orchestrator, agent, ctx } = createHarness(tempRoot);

    try {
      const pending = orchestrator.toolEngine.executeTool(
        "mcp_manage_connections",
        {
          action: "propose_install",
          name: "protected-http",
          transport: "http",
          url: mockMcp.url,
          headers: { Authorization: "Bearer <YOUR_TOKEN>" },
        },
        ctx,
      );

      // Step 1: Capability consent card
      await waitForCondition(() => orchestrator.interactions.listPending(agent.id).length === 1);
      const consent = orchestrator.interactions.listPending(agent.id)[0] as Extract<
        InteractionRequest,
        { kind: "permission" }
      >;
      assert.equal(consent.kind, "permission");
      orchestrator.resolveInteraction({
        interactionId: consent.id,
        approved: true,
        alwaysAllow: false,
      });

      // Step 2: Inline connect_service (mcp_secrets) card because Authorization was a placeholder
      await waitForCondition(
        () => orchestrator.interactions.listPending(agent.id)[0]?.kind === "connect_service",
      );
      const connectReq = orchestrator.interactions.listPending(agent.id)[0] as Extract<
        InteractionRequest,
        { kind: "connect_service" }
      >;
      assert.equal(connectReq.kind, "connect_service");
      assert.equal(connectReq.serviceKind, "mcp_secrets");
      assert.equal(connectReq.requiredKeys[0]?.key, "Authorization");
      orchestrator.resolveInteraction({
        interactionId: connectReq.id,
        approved: true,
        answers: { Authorization: "secret_wave7d_xyz" },
      });

      const res = await pending;
      assert.equal(res.isError, false, `Expected success, got: ${res.content}`);
      const parsed = JSON.parse(res.content) as { status: string; toolCount: number };
      assert.equal(parsed.status, "connected");
      assert.equal(parsed.toolCount, 1);

      const saved = db.listMcpServers()[0];
      assert.equal(saved?.headers.Authorization, "Bearer secret_wave7d_xyz");
    } finally {
      orchestrator.dispose();
      await mockMcp.close();
    }
  });

  it("pops mcp_oauth card on 401 during propose_install & auto-retries call_mcp_tool on 401", async () => {
    const tempRoot = makeTempDir("sapbot-wave7d-oauth-");
    const mockMcp = await startAuthProtectedMockMcpServer("token_v1_secret");
    const { db, orchestrator, agent, ctx } = createHarness(tempRoot);

    try {
      // 1. propose_install without headers hits HTTP 401 -> triggers inline mcp_oauth card
      const installPending = orchestrator.toolEngine.executeTool(
        "mcp_manage_connections",
        {
          action: "propose_install",
          name: "notion-http",
          transport: "http",
          url: mockMcp.url,
        },
        ctx,
      );

      await waitForCondition(() => orchestrator.interactions.listPending(agent.id).length === 1);
      const consent = orchestrator.interactions.listPending(agent.id)[0];
      assert.ok(consent);
      assert.equal(consent.kind, "permission");
      orchestrator.resolveInteraction({
        interactionId: consent.id,
        approved: true,
        alwaysAllow: false,
      });

      await waitForCondition(
        () => orchestrator.interactions.listPending(agent.id)[0]?.kind === "connect_service",
      );
      const authReq = orchestrator.interactions.listPending(agent.id)[0] as Extract<
        InteractionRequest,
        { kind: "connect_service" }
      >;
      assert.equal(authReq.kind, "connect_service");
      assert.equal(authReq.serviceKind, "mcp_oauth");
      assert.equal(authReq.allowManualToken, true);
      assert.ok(authReq.serverId);

      // Simulate Owner providing bearer token right inside chat card
      orchestrator.resolveInteraction({
        interactionId: authReq.id,
        approved: true,
        secretValue: "token_v1_secret",
      });

      const installRes = await installPending;
      assert.equal(installRes.isError, false, `Install failed: ${installRes.content}`);
      const installed = JSON.parse(installRes.content) as { status: string; toolCount: number };
      assert.equal(installed.status, "connected");
      assert.equal(installed.toolCount, 1);

      // 2. Rotate server token to simulate expired session -> calling tool hits 401 -> inline re-auth & auto-retry!
      mockMcp.setRequiredToken("token_v2_secret");
      const callPending = orchestrator.toolEngine.executeTool(
        "call_mcp_tool",
        {
          toolName: "get_workspace_status",
          serverName: "notion-http",
          arguments: {},
        },
        ctx,
      );

      await waitForCondition(
        () => orchestrator.interactions.listPending(agent.id)[0]?.kind === "connect_service",
      );
      const reauthReq = orchestrator.interactions.listPending(agent.id)[0] as Extract<
        InteractionRequest,
        { kind: "connect_service" }
      >;
      assert.equal(reauthReq.kind, "connect_service");
      assert.equal(reauthReq.serviceKind, "mcp_oauth");

      // Fail-closed sanity check: nonInteractive must fail immediately without prompting
      mockMcp.setRequiredToken("token_v3_secret");
      const nonInteractiveCall = await orchestrator.toolEngine.executeTool(
        "call_mcp_tool",
        {
          toolName: "get_workspace_status",
          serverName: "notion-http",
          arguments: {},
        },
        { ...ctx, nonInteractive: true },
      );
      assert.equal(nonInteractiveCall.isError, true);
      assert.match(nonInteractiveCall.content, /401|unauthorized|authentication required/i);

      // Restore token_v2_secret for interactive reauth completion
      mockMcp.setRequiredToken("token_v2_secret");
      orchestrator.resolveInteraction({
        interactionId: reauthReq.id,
        approved: true,
        secretValue: "token_v2_secret",
      });

      const callRes = await callPending;
      assert.equal(callRes.isError, false, `Expected auto-retried tool call to succeed: ${callRes.content}`);
      assert.match(callRes.content, /"ok":true/);
      assert.equal(db.listMcpServers()[0]?.headers.Authorization, "Bearer token_v2_secret");
    } finally {
      orchestrator.dispose();
      await mockMcp.close();
    }
  });

  it("surfaces inline OAuth card for Google Workspace & LinkedIn tools and fails closed offline", async () => {
    const tempRoot = makeTempDir("sapbot-wave7d-connectors-");
    const { db, orchestrator, agent, ctx } = createHarness(tempRoot);

    try {
      // 1. Fail-closed when non-interactive (no interaction card spawned)
      const bgResult = await orchestrator.toolEngine.executeTool(
        "gmail_search",
        { query: "is:unread" },
        { ...ctx, nonInteractive: true },
      );
      assert.equal(bgResult.isError, true);
      assert.match(bgResult.content, /not connected/i);
      assert.equal(orchestrator.interactions.listPending(agent.id).length, 0);

      // 2. Interactive Owner session pops connect_service card for Google Workspace
      const gmailPending = orchestrator.toolEngine.executeTool("gmail_search", { query: "is:unread" }, ctx);

      await waitForCondition(
        () => orchestrator.interactions.listPending(agent.id)[0]?.kind === "connect_service",
      );
      const googleReq = orchestrator.interactions.listPending(agent.id)[0] as Extract<
        InteractionRequest,
        { kind: "connect_service" }
      >;
      assert.equal(googleReq.kind, "connect_service");
      assert.equal(googleReq.serviceKind, "google_workspace");
      assert.equal(googleReq.configured, false);

      // Mock Gmail list + message API responses once Owner finishes OAuth
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/gmail/v1/users/me/messages?")) {
          return new Response(JSON.stringify({ messages: [{ id: "m-1" }] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/gmail/v1/users/me/messages/m-1")) {
          return new Response(
            JSON.stringify({
              id: "m-1",
              snippet: "Invoice #99",
              payload: { headers: [{ name: "Subject", value: "Invoice #99" }] },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return originalFetch(input);
      }) as typeof fetch;

      try {
        // Persist simulated completed OAuth credentials in connector storage, then resolve card
        db.saveConnectorConfig("google_workspace", {
          clientId: "client-id-123",
          scopes: ["openid", "email"],
          accessToken: "mock_google_access_token",
          expiresAtMs: Date.now() + 3600_000,
          updatedAt: new Date().toISOString(),
        });
        orchestrator.resolveInteraction({
          interactionId: googleReq.id,
          approved: true,
        });

        const gmailRes = await gmailPending;
        assert.equal(gmailRes.isError, false, `Expected gmail_search retry success: ${gmailRes.content}`);
        assert.match(gmailRes.content, /Invoice #99/);
      } finally {
        globalThis.fetch = originalFetch;
      }

      // 3. Cancelling LinkedIn inline OAuth card aborts cleanly without throwing unhandled rejection
      const liPending = orchestrator.toolEngine.executeTool("linkedin_get_profile", {}, ctx);
      await waitForCondition(
        () => orchestrator.interactions.listPending(agent.id)[0]?.kind === "connect_service",
      );
      const liReq = orchestrator.interactions.listPending(agent.id)[0] as Extract<
        InteractionRequest,
        { kind: "connect_service" }
      >;
      assert.equal(liReq.serviceKind, "linkedin");
      orchestrator.resolveInteraction({
        interactionId: liReq.id,
        approved: false,
      });
      const liRes = await liPending;
      assert.equal(liRes.isError, true);
      assert.match(liRes.content, /cancelled/i);
    } finally {
      orchestrator.dispose();
    }
  });
});
