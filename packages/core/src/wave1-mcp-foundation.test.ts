import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  MCP_SECRET_MASK,
  type McpServer,
  redactMcpServerSecrets,
  type WsServerEvent,
} from "@sapbot/contracts";
import { McpManager } from "./mcp/mcp-manager.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Wave 1 MCP Foundation: Update, Secret Masking, HTTP Streamable/SSE & Stdio CWD", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupOrchestrator() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-wave1-mcp-"));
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

  it("redacts MCP secrets in client views and preserves untouched masked secrets on update", async () => {
    const { orchestrator, db, bridge } = await setupOrchestrator();
    const events: WsServerEvent[] = [];
    const unsubscribe = orchestrator.subscribe((ev) => events.push(ev));
    cleanups.push(() => unsubscribe());

    const created = await orchestrator.createMcpServer({
      name: "Notion Workspace",
      transport: "stdio",
      command: "echo",
      args: ["ok"],
      env: {
        NOTION_TOKEN: "ntn_secret_initial_123",
        DATABASE_URL: "postgres://admin:superpass@db.internal:5432/app",
        TZ: "Asia/Jakarta",
      },
      headers: {},
      enabled: false,
    });

    assert.equal(created.env.NOTION_TOKEN, MCP_SECRET_MASK);
    assert.equal(created.env.DATABASE_URL, MCP_SECRET_MASK);
    assert.equal(created.env.TZ, "Asia/Jakarta");

    // Client list & WS broadcast must stay redacted while DB keeps raw tokens
    const listed = orchestrator.listMcpServers();
    assert.equal(listed[0]?.env.NOTION_TOKEN, MCP_SECRET_MASK);
    assert.equal(listed[0]?.env.TZ, "Asia/Jakarta");
    const rawRow = db.getMcpServer(created.id);
    assert.equal(rawRow?.env.NOTION_TOKEN, "ntn_secret_initial_123");
    const wsEvent = events.find((ev) => ev.type === "mcp.updated");
    assert.ok(wsEvent && wsEvent.type === "mcp.updated");
    assert.equal(wsEvent.server.env.NOTION_TOKEN, MCP_SECRET_MASK);

    // Updating non-secret fields while sending back MCP_SECRET_MASK preserves raw secret
    const info = await bridge.start();
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    bridge.setAdminPin("554433");
    const baseUrl = `http://127.0.0.1:${info.port}`;
    const authHeaders = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    const getRes = await fetch(`${baseUrl}/api/mcp/servers`, { headers: authHeaders });
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as { servers: McpServer[] };
    assert.equal(getJson.servers[0]?.env.NOTION_TOKEN, MCP_SECRET_MASK);

    const noPinPatch = await fetch(`${baseUrl}/api/mcp/servers/${encodeURIComponent(created.id)}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ name: "Notion Renamed" }),
    });
    assert.equal(noPinPatch.status, 403);

    const patchRes = await fetch(`${baseUrl}/api/mcp/servers/${encodeURIComponent(created.id)}`, {
      method: "PATCH",
      headers: {
        ...authHeaders,
        "X-SapBot-Admin-Pin": "554433",
      },
      body: JSON.stringify({
        name: "Notion Renamed",
        env: {
          NOTION_TOKEN: MCP_SECRET_MASK,
          TZ: "UTC",
        },
        enabled: false,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patchJson = (await patchRes.json()) as { server: McpServer };
    assert.equal(patchJson.server.name, "Notion Renamed");
    assert.equal(patchJson.server.env.NOTION_TOKEN, MCP_SECRET_MASK);
    assert.equal(patchJson.server.env.TZ, "UTC");
    assert.equal(patchJson.server.env.DATABASE_URL, undefined);

    const rawAfter = db.getMcpServer(created.id);
    assert.equal(rawAfter?.env.NOTION_TOKEN, "ntn_secret_initial_123");
    assert.equal(rawAfter?.env.TZ, "UTC");
    assert.equal(rawAfter?.env.DATABASE_URL, undefined);

    // Explicitly replacing a secret overwrites the stored secret
    const rotated = await orchestrator.updateMcpServer({
      id: created.id,
      env: { NOTION_TOKEN: "ntn_secret_rotated_999" },
    });
    assert.equal(rotated?.env.NOTION_TOKEN, MCP_SECRET_MASK);
    assert.equal(db.getMcpServer(created.id)?.env.NOTION_TOKEN, "ntn_secret_rotated_999");

    // Pure redact helper masks headers and sensitive URL values
    const redactedHttp = redactMcpServerSecrets({
      ...created,
      transport: "http",
      headers: { Authorization: "Bearer xyz", "X-Api-Key": "secret123" },
      env: { CUSTOM_ENDPOINT: "https://user:pass@host/db" },
    });
    assert.equal(redactedHttp.headers.Authorization, MCP_SECRET_MASK);
    assert.equal(redactedHttp.headers["X-Api-Key"], MCP_SECRET_MASK);
    assert.equal(redactedHttp.env.CUSTOM_ENDPOINT, MCP_SECRET_MASK);
  });

  it("supports Streamable HTTP initialize, SSE responses, session expiration retry, and 401 details", async () => {
    let activeSessionId = "sess-1";
    let sessionSeq = 1;
    let initCount = 0;
    let sawInitializedNotification = false;
    let expiredOnce = false;

    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const bodyText = Buffer.concat(chunks).toString("utf8");
      const msg = JSON.parse(bodyText) as { id?: number; method: string; params?: Record<string, unknown> };

      if (req.headers.authorization !== "Bearer valid-token") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: 'Authorization header must use the format "Bearer <token>".' }));
        return;
      }

      if (msg.method === "initialize") {
        initCount += 1;
        activeSessionId = `sess-${sessionSeq++}`;
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Mcp-Session-Id": activeSessionId,
        });
        res.write(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: "2024-11-05",
              serverInfo: { name: "streamable-test", version: "1.0.0" },
            },
          })}\n\n`,
        );
        res.end();
        return;
      }

      if (msg.method === "notifications/initialized") {
        sawInitializedNotification = req.headers["mcp-session-id"] === activeSessionId;
        res.writeHead(202);
        res.end();
        return;
      }

      if (req.headers["mcp-session-id"] !== activeSessionId) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Session not found" }));
        return;
      }

      if (msg.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(`: heartbeat comment\n\n`);
        res.write(
          `data: ${JSON.stringify({
            jsonrpc: "2.0",
            method: "notifications/progress",
            params: { progress: 1 },
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              tools: [
                {
                  name: "notion_search",
                  description: "Search Notion pages",
                  inputSchema: { type: "object", properties: { q: { type: "string" } } },
                },
              ],
            },
          })}\n\n`,
        );
        res.end();
        return;
      }

      if (msg.method === "tools/call") {
        if (!expiredOnce) {
          expiredOnce = true;
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ message: "Session expired" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [
                {
                  type: "text",
                  text: `found:${String((msg.params?.arguments as Record<string, unknown>)?.q)}`,
                },
              ],
              isError: false,
            },
          }),
        );
        return;
      }

      res.writeHead(400);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const mcpUrl = `http://127.0.0.1:${addr.port}/mcp`;

    const mcpManager = new McpManager();
    cleanups.push(() => mcpManager.dispose());

    // 1. Invalid auth surfaces detailed 401 message instead of bare status code
    const badServer: McpServer = {
      id: "http-srv-1",
      name: "Remote Notion",
      transport: "http",
      command: null,
      args: [],
      env: {},
      url: mcpUrl,
      headers: { Authorization: "Bearer bad-token" },
      enabled: true,
      status: "disconnected",
      lastError: null,
      tools: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const badProbe = await mcpManager.probeServer(badServer);
    assert.equal(badProbe.status, "error");
    assert.match(badProbe.error ?? "", /401.*Bearer <token>/);

    // 2. Valid auth performs initialize -> notifications/initialized -> tools/list over SSE
    const goodServer: McpServer = {
      ...badServer,
      headers: { Authorization: "Bearer valid-token" },
    };
    const okProbe = await mcpManager.probeServer(goodServer);
    assert.equal(okProbe.status, "connected");
    assert.equal(okProbe.tools.length, 1);
    assert.equal(okProbe.tools[0]?.name, "notion_search");
    assert.equal(sawInitializedNotification, true);

    // 3. Call tool handles expired 404 session by re-initializing automatically
    const callRes = await mcpManager.callTool(
      goodServer,
      "notion_search",
      JSON.stringify({ q: "blueprint" }),
    );
    assert.equal(callRes.isError, false);
    assert.equal(callRes.content, "found:blueprint");
    assert.equal(initCount, 2);
  });

  it("falls back to legacy stateless HTTP JSON-RPC servers and runs stdio MCPs in defaultCwd", async () => {
    // 1. Legacy HTTP server returning -32601 on initialize
    const legacyServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const msg = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id: number; method: string };
      res.writeHead(200, { "Content-Type": "application/json" });
      if (msg.method === "initialize") {
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32601, message: "Method not found" },
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { tools: [{ name: "legacy_ping", description: "Ping", inputSchema: {} }] },
        }),
      );
    });
    await new Promise<void>((resolve) => legacyServer.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => legacyServer.close(() => resolve())));
    const legacyAddr = legacyServer.address();
    assert.ok(legacyAddr && typeof legacyAddr === "object");

    // 2. Stdio server echoing its process.cwd()
    const cwdDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-mcp-cwd-"));
    cleanups.push(() => rm(cwdDir, { recursive: true, force: true }));
    const scriptPath = path.join(cwdDir, "echo-cwd-mcp.mjs");
    await writeFile(
      scriptPath,
      [
        'import readline from "node:readline";',
        "const rl = readline.createInterface({ input: process.stdin });",
        'rl.on("line", (line) => {',
        "  if (!line.trim()) return;",
        "  const msg = JSON.parse(line);",
        '  if (msg.method === "initialize") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "cwd", version: "1" } } }) + "\\n");',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "pwd", description: "Return cwd", inputSchema: {} }] } }) + "\\n");',
        '  } else if (msg.method === "tools/call") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: process.cwd() }], isError: false } }) + "\\n");',
        "  }",
        "});",
      ].join("\n"),
      "utf8",
    );

    const workspaceSubdir = path.join(cwdDir, "shared-workspace");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(workspaceSubdir, { recursive: true });

    const mcpManager = new McpManager({ defaultCwd: workspaceSubdir });
    cleanups.push(() => mcpManager.dispose());

    const legacyProbe = await mcpManager.probeServer({
      id: "legacy-1",
      name: "Legacy HTTP",
      transport: "http",
      command: null,
      args: [],
      env: {},
      url: `http://127.0.0.1:${legacyAddr.port}/mcp`,
      headers: {},
      enabled: true,
      status: "disconnected",
      lastError: null,
      tools: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    assert.equal(legacyProbe.status, "connected");
    assert.equal(legacyProbe.tools[0]?.name, "legacy_ping");

    const stdioServer: McpServer = {
      id: "stdio-cwd-1",
      name: "Stdio CWD",
      transport: "stdio",
      command: process.execPath,
      args: [scriptPath],
      env: {},
      url: null,
      headers: {},
      enabled: true,
      status: "disconnected",
      lastError: null,
      tools: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const stdioProbe = await mcpManager.probeServer(stdioServer);
    assert.equal(stdioProbe.status, "connected");
    const pwdRes = await mcpManager.callTool(stdioServer, "pwd", "{}");
    assert.equal(pwdRes.isError, false);
    assert.equal(realpathSync(pwdRes.content.trim()), realpathSync(workspaceSubdir));
  });
});
