import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { InteractionRequest, WsServerEvent } from "@sapbot/contracts";
import {
  ProviderRegistry,
  SapBotDatabase,
  SapBotOrchestrator,
  type summarizeMcpServerLifecycle,
  validateProposedMcpConfig,
  WorkspaceManager,
} from "./index.js";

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

async function startMockLoopbackMcpServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk.toString();
    });
    req.on("end", () => {
      let rpc: { id?: number | string; method?: string } = {};
      try {
        rpc = JSON.parse(body || "{}") as { id?: number | string; method?: string };
      } catch {
        // Ignore malformed
      }
      if (rpc.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id ?? 1,
            result: {
              protocolVersion: "2024-11-05",
              serverInfo: { name: "mock-wave5d-mcp", version: "1.0.0" },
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
                  name: "ping_health",
                  description: "Check service health",
                  inputSchema: { type: "object", properties: {} },
                },
                {
                  name: "read_metrics",
                  description: "Read metrics snapshot",
                  inputSchema: { type: "object", properties: {} },
                },
              ],
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id ?? 3, result: {} }));
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    url: `http://127.0.0.1:${addr.port}/mcp`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 5D — Self-Service MCP Lifecycle & Capability Consent", () => {
  it("blocks SSRF URLs, disallowed schemes, unsafe STDIO AST commands, and reserved vault env keys", () => {
    assert.throws(
      () =>
        validateProposedMcpConfig({
          name: "metadata-ssrf",
          transport: "http",
          url: "http://169.254.169.254/latest/meta-data",
        }),
      /Disallowed HTTP MCP host/i,
    );

    assert.throws(
      () =>
        validateProposedMcpConfig({
          name: "private-lan-ssrf",
          transport: "sse",
          url: "http://10.0.0.12:3000/sse",
        }),
      /Disallowed HTTP MCP host/i,
    );

    assert.throws(
      () =>
        validateProposedMcpConfig({
          name: "file-scheme",
          transport: "http",
          url: "file:///etc/passwd",
        }),
      /Unsupported HTTP MCP URL protocol/i,
    );

    assert.throws(
      () =>
        validateProposedMcpConfig({
          name: "dangerous-cmd",
          transport: "stdio",
          command: "bash",
          args: ["-c", "rm -rf /"],
        }),
      /Blocked MCP stdio command/i,
    );

    assert.throws(
      () =>
        validateProposedMcpConfig({
          name: "bad-env",
          transport: "stdio",
          command: "npx",
          args: ["-y", "@example/mcp"],
          env: { SAPBOT_MASTER_KEY: "blocked" },
        }),
      /Disallowed environment variable key/i,
    );

    const safeStdio = validateProposedMcpConfig({
      name: "safe-fs",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp/work"],
      env: { API_TOKEN_NAME: "readonly" },
    });
    assert.equal(safeStdio.target, "npx -y @modelcontextprotocol/server-filesystem /tmp/work");
    assert.deepEqual(safeStdio.envKeysRequested, ["API_TOKEN_NAME"]);
  });

  it("enforces fail-closed Capability Consent on mutating actions, computes accurate toolCount, and handles full MCP lifecycle", async () => {
    const root = makeTempDir("sapbot-w5d-lifecycle-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const registry = new ProviderRegistry({});
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry,
      routinePollMs: 0,
    });

    const mockMcp = await startMockLoopbackMcpServer();
    const events: WsServerEvent[] = [];
    const unsubscribe = orchestrator.subscribe((ev) => events.push(ev));

    const agent = orchestrator.createAgent({
      name: "MCP Steward",
      role: "Integrations",
      accent: "cyan",
      model: "claude-sonnet-4-6",
      systemPrompt: "Manage integrations safely.",
      permissionMode: "workspace-only",
      workspacePath: path.join(root, "workspaces", "steward"),
    });

    const ctx = {
      agent,
      threadId: agent.activeThreadId ?? "t-1",
      messageId: "m-1",
      signal: new AbortController().signal,
      serverSettings: db.getServerSettings(),
      triggerOrigin: "owner" as const,
      nonInteractive: false,
      emitBlock: () => {},
      addAttachment: () => {},
    };

    try {
      // 1. Non-interactive turn must fail closed without prompting or mutating DB
      const nonInteractiveRes = await orchestrator.toolEngine.executeTool(
        "mcp_manage_connections",
        {
          action: "propose_install",
          name: "mock-loopback",
          transport: "http",
          url: mockMcp.url,
        },
        { ...ctx, nonInteractive: true },
      );
      assert.equal(nonInteractiveRes.isError, true);
      assert.match(nonInteractiveRes.content, /Capability consent required/i);
      assert.equal(db.listMcpServers().length, 0);

      // 2. Denied Owner consent card must abort installation cleanly
      const pendingConsentDenied = orchestrator.toolEngine.executeTool(
        "mcp_manage_connections",
        {
          action: "propose_install",
          name: "mock-loopback",
          transport: "http",
          url: mockMcp.url,
        },
        ctx,
      );
      await waitForCondition(() => orchestrator.interactions.listPending(agent.id).length === 1);
      const reqDenied = orchestrator.interactions.listPending(agent.id)[0] as
        | Extract<InteractionRequest, { kind: "permission" }>
        | undefined;
      assert.ok(reqDenied);
      assert.equal(reqDenied.toolName, "mcp_manage_connections");
      assert.equal(reqDenied.capabilityConsent?.action, "propose_install");
      assert.equal(reqDenied.capabilityConsent?.subjectName, "mock-loopback");
      assert.equal(reqDenied.capabilityConsent?.target, mockMcp.url);

      orchestrator.resolveInteraction({
        interactionId: reqDenied.id,
        approved: false,
        alwaysAllow: false,
      });
      const deniedResult = await pendingConsentDenied;
      assert.equal(deniedResult.isError, true);
      assert.match(deniedResult.content, /Capability consent denied/i);
      assert.equal(db.listMcpServers().length, 0);

      // 3. Approved consent installs & probes real loopback MCP server with accurate toolCount = 2
      const pendingConsentApproved = orchestrator.toolEngine.executeTool(
        "mcp_manage_connections",
        {
          action: "propose_install",
          name: "mock-loopback",
          transport: "http",
          url: mockMcp.url,
        },
        ctx,
      );
      await waitForCondition(() => orchestrator.interactions.listPending(agent.id).length === 1);
      const reqApproved = orchestrator.interactions.listPending(agent.id)[0];
      assert.ok(reqApproved);
      orchestrator.resolveInteraction({
        interactionId: reqApproved.id,
        approved: true,
        alwaysAllow: false,
      });

      const installResult = await pendingConsentApproved;
      assert.equal(installResult.isError, false);
      const installedSummary = JSON.parse(installResult.content) as ReturnType<
        typeof summarizeMcpServerLifecycle
      >;
      assert.equal(installedSummary.name, "mock-loopback");
      assert.equal(installedSummary.status, "connected");
      assert.equal(installedSummary.toolCount, 2);

      // 4. Read-only `status` & `inspect` run without approval prompts and report toolCount
      const statusRes = await orchestrator.toolEngine.executeTool(
        "mcp_manage_connections",
        { action: "status" },
        ctx,
      );
      assert.equal(statusRes.isError, false);
      const statusJson = JSON.parse(statusRes.content) as {
        count: number;
        connectedCount: number;
        totalToolCount: number;
        servers: Array<{ id: string; toolCount: number }>;
      };
      assert.equal(statusJson.count, 1);
      assert.equal(statusJson.connectedCount, 1);
      assert.equal(statusJson.totalToolCount, 2);
      assert.equal(statusJson.servers[0]?.toolCount, 2);

      // 5. Consented `disable` and `remove`
      const pendingDisable = orchestrator.toolEngine.executeTool(
        "mcp_manage_connections",
        { action: "disable", serverId: installedSummary.id },
        ctx,
      );
      await waitForCondition(() => orchestrator.interactions.listPending(agent.id).length === 1);
      const reqDisable = orchestrator.interactions.listPending(agent.id)[0] as
        | Extract<InteractionRequest, { kind: "permission" }>
        | undefined;
      assert.equal(reqDisable?.capabilityConsent?.action, "disable");
      assert.equal(reqDisable?.capabilityConsent?.toolCount, 2);
      orchestrator.resolveInteraction({
        interactionId: reqDisable?.id ?? "",
        approved: true,
        alwaysAllow: false,
      });
      const disabledOut = await pendingDisable;
      assert.equal(disabledOut.isError, false);
      assert.equal(JSON.parse(disabledOut.content).enabled, false);

      const pendingRemove = orchestrator.toolEngine.executeTool(
        "mcp_manage_connections",
        { action: "remove", serverId: installedSummary.id },
        ctx,
      );
      await waitForCondition(() => orchestrator.interactions.listPending(agent.id).length === 1);
      const reqRemove = orchestrator.interactions.listPending(agent.id)[0] as
        | Extract<InteractionRequest, { kind: "permission" }>
        | undefined;
      assert.equal(reqRemove?.riskTier, "destructive");
      assert.equal(reqRemove?.capabilityConsent?.action, "remove");
      orchestrator.resolveInteraction({
        interactionId: reqRemove?.id ?? "",
        approved: true,
        alwaysAllow: false,
      });
      const removeOut = await pendingRemove;
      assert.equal(removeOut.isError, false);
      assert.equal(JSON.parse(removeOut.content).removed, true);
      assert.equal(db.listMcpServers().length, 0);
    } finally {
      unsubscribe();
      await mockMcp.close();
      orchestrator.dispose();
      db.close();
    }
  });
});
