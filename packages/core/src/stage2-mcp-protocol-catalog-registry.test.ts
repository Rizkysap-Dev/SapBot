import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  CreateAgentInputSchema,
  MCP_CATALOG_PRESETS,
  parseMcpServersJsonSnippet,
  REMOTE_OAUTH_MCP_PRESETS,
} from "@sapbot/contracts";
import { McpManager } from "./mcp/mcp-manager.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const cleanups: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(dir);
  return dir;
}

afterEach(() => {
  while (cleanups.length > 0) {
    const dir = cleanups.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Stage 2 — Modern MCP Protocol, Shared Catalog, JSON Paste & Per-Tool Toggles", () => {
  it("ships a clean shared MCP catalog with 20+ official remote OAuth presets and zero archived reference packages", () => {
    assert.ok(
      REMOTE_OAUTH_MCP_PRESETS.length >= 20,
      `Expected >=20 remote presets, got ${REMOTE_OAUTH_MCP_PRESETS.length}`,
    );
    const archivedPkgs = [
      "@modelcontextprotocol/server-postgres",
      "@modelcontextprotocol/server-slack",
      "@modelcontextprotocol/server-gdrive",
      "@modelcontextprotocol/server-gitlab",
      "@modelcontextprotocol/server-puppeteer",
      "@modelcontextprotocol/server-brave-search",
      "@modelcontextprotocol/server-everything",
      "mcp-server-sqlite",
    ];
    for (const preset of MCP_CATALOG_PRESETS) {
      const joined = `${preset.command ?? ""} ${preset.args.join(" ")}`;
      for (const bad of archivedPkgs) {
        assert.equal(
          joined.includes(bad),
          false,
          `Archived package "${bad}" must not appear in preset "${preset.name}"`,
        );
      }
    }
    const vercel = MCP_CATALOG_PRESETS.find((p) => p.id === "vercel");
    assert.equal(vercel?.transport, "http");
    assert.equal(vercel?.url, "https://mcp.vercel.com");
    const supabase = MCP_CATALOG_PRESETS.find((p) => p.id === "supabase");
    assert.equal(supabase?.transport, "http");
    assert.equal(supabase?.url, "https://mcp.supabase.com/mcp");
    const stripe = MCP_CATALOG_PRESETS.find((p) => p.id === "stripe");
    assert.equal(stripe?.transport, "http");
    assert.equal(stripe?.url, "https://mcp.stripe.com");
  });

  it("parses standard mcpServers JSON snippets for remote HTTP and local STDIO servers safely", () => {
    const parsed = parseMcpServersJsonSnippet(
      JSON.stringify({
        mcpServers: {
          notion: { url: "https://mcp.notion.com/mcp", headers: { "X-Custom": "1" } },
          fs: {
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
            env: { LOG_LEVEL: "info" },
          },
        },
      }),
    );
    assert.equal(parsed.servers.length, 2);
    assert.equal(parsed.servers[0]?.transport, "http");
    assert.equal(parsed.servers[0]?.url, "https://mcp.notion.com/mcp");
    assert.equal(parsed.servers[0]?.headers["X-Custom"], "1");
    assert.equal(parsed.servers[1]?.transport, "stdio");
    assert.equal(parsed.servers[1]?.command, "npx");
    assert.deepEqual(parsed.servers[1]?.args, ["-y", "@modelcontextprotocol/server-filesystem", "."]);
    assert.equal(parsed.servers[1]?.env.LOG_LEVEL, "info");

    assert.throws(() => parseMcpServersJsonSnippet("{bad json"), /Invalid JSON/);
  });

  it("negotiates MCP 2025-06-18, sends MCP-Protocol-Version, paginates nextCursor, follows 307 redirects, and preserves annotations", async () => {
    const seenProtocolHeaders: string[] = [];
    let deleteCalled = false;

    const server = http.createServer((req, res) => {
      if (req.url === "/old-mcp") {
        res.writeHead(307, { Location: "/mcp" });
        res.end();
        return;
      }
      if (req.method === "DELETE" && req.url === "/mcp") {
        deleteCalled = true;
        res.writeHead(204);
        res.end();
        return;
      }
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const protoHdr = req.headers["mcp-protocol-version"];
        if (typeof protoHdr === "string") seenProtocolHeaders.push(protoHdr);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          id?: number;
          method?: string;
          params?: { cursor?: string };
        };
        if (body.method === "initialize") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Mcp-Session-Id": "sess-stage2",
          });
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
          if (!body.params?.cursor) {
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                result: {
                  tools: [
                    {
                      name: "list_docs",
                      description: "List documents",
                      inputSchema: { type: "object", properties: {} },
                      annotations: { readOnlyHint: true },
                    },
                  ],
                  nextCursor: "page-2",
                },
              }),
            );
          } else {
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: body.id,
                result: {
                  tools: [
                    {
                      name: "delete_doc",
                      description: "Delete document",
                      inputSchema: { type: "object", properties: {} },
                      annotations: { destructiveHint: true },
                    },
                  ],
                },
              }),
            );
          }
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");

    const mgr = new McpManager();
    try {
      const probe = await mgr.probeServer({
        id: "srv-stage2",
        name: "Mock Modern MCP",
        transport: "http",
        command: null,
        args: [],
        env: {},
        url: `http://127.0.0.1:${addr.port}/old-mcp`,
        headers: {},
        enabled: true,
        status: "disconnected",
        lastError: null,
        tools: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      assert.equal(probe.status, "connected");
      assert.equal(probe.tools.length, 2);
      assert.equal(probe.tools[0]?.name, "list_docs");
      assert.equal(probe.tools[0]?.annotations?.readOnlyHint, true);
      assert.equal(probe.tools[1]?.name, "delete_doc");
      assert.equal(probe.tools[1]?.annotations?.destructiveHint, true);
      assert.ok(seenProtocolHeaders.includes("2025-06-18"));

      mgr.evictServer("srv-stage2");
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(deleteCalled, true);
    } finally {
      mgr.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("persists per-tool enabled=false toggles across re-probes and excludes disabled tools from agent tool specs", async () => {
    const dir = makeTempDir("sapbot-stage2-tool-toggle-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.sqlite"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry(),
      routinePollMs: 60_000,
    });
    try {
      const srv = db.createMcpServer({
        name: "Linear",
        transport: "http",
        command: null,
        args: [],
        env: {},
        url: "https://mcp.linear.app/mcp",
        headers: {},
        enabled: true,
      });
      db.updateMcpServerProbe(
        srv.id,
        "connected",
        [
          { name: "list_issues", description: "List", inputSchemaJson: "{}" },
          { name: "delete_issue", description: "Delete", inputSchemaJson: "{}" },
        ],
        null,
      );

      const toggled = orchestrator.toggleMcpServerTool(srv.id, "delete_issue", false);
      assert.equal(toggled?.tools.find((t) => t.name === "delete_issue")?.enabled, false);

      // Re-probing preserves the disabled flag on delete_issue
      const reprobed = db.updateMcpServerProbe(
        srv.id,
        "connected",
        [
          { name: "list_issues", description: "List", inputSchemaJson: "{}" },
          { name: "delete_issue", description: "Delete", inputSchemaJson: "{}" },
        ],
        null,
      );
      assert.equal(reprobed?.tools.find((t) => t.name === "delete_issue")?.enabled, false);

      const agent = orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "MCP Test Bot",
          role: "Tester",
          accent: "emerald",
          providerId: "claude",
          model: "claude-sonnet-4-6",
          permissionMode: "workspace-only",
        }),
      );
      const specs = orchestrator.toolEngine.listMcpToolSpecs(agent);
      assert.ok(specs.some((s) => s.name === "mcp__linear__list_issues"));
      assert.equal(
        specs.some((s) => s.name === "mcp__linear__delete_issue"),
        false,
      );
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });
});
