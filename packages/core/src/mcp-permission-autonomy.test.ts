import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { CreateAgentInputSchema } from "@sapbot/contracts";
import { SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { classifyAcpPermission } from "./providers/acp-driver.js";
import { McpBridgeServer } from "./tools/mcp-bridge-server.js";
import {
  extractMcpServerPermissionScope,
  isReadOnlyMcpToolName,
  isSapBotMcpBridgeToolCall,
} from "./tools/mcp-permission-helpers.js";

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

async function createTestOrchestrator() {
  const root = makeTempDir("sapbot-perm-autonomy-");
  const dbPath = path.join(root, "sapbot.db");
  const vaultKeyPath = `${dbPath}.vault-key`;
  const workspaceRoot = path.join(root, "SapBot");
  const db = new SapBotDatabase(dbPath, { vaultKeyFilePath: vaultKeyPath });
  const workspaceManager = new WorkspaceManager(workspaceRoot);
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    mode: "local",
    version: "0.2.5-test",
  });
  return { root, db, orchestrator };
}

describe("MCP Autonomy, Live Full-Access & Per-Server Approvals", () => {
  it("normalizes MCP server permission scopes and read-only intents accurately", () => {
    assert.equal(
      extractMcpServerPermissionScope("Run mcp_sapbot_mcp__notion_workspace__notion_list_recent_pages"),
      "mcp_server:notion_workspace",
    );
    assert.equal(
      extractMcpServerPermissionScope("mcp__notion_workspace__notion_create_pages"),
      "mcp_server:notion_workspace",
    );
    assert.equal(extractMcpServerPermissionScope("run_command"), null);

    assert.equal(isReadOnlyMcpToolName("mcp__notion_workspace__notion_list_recent_pages"), true);
    assert.equal(isReadOnlyMcpToolName("mcp__linear__search_issues"), true);
    assert.equal(isReadOnlyMcpToolName("mcp__notion_workspace__notion_create_pages"), false);
    assert.equal(isReadOnlyMcpToolName("mcp__notion_workspace__notion_update_page"), false);

    assert.equal(
      isSapBotMcpBridgeToolCall({
        title: "Run mcp_sapbot_mcp__notion_workspace__notion_list_recent_pages",
      }),
      true,
    );
    assert.equal(isSapBotMcpBridgeToolCall({ title: "bash" }), false);
  });

  it("auto-approves pending permission prompts immediately when agent is updated to full-access", async () => {
    const { orchestrator } = await createTestOrchestrator();
    try {
      const agent = await orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "Test Manager",
          role: "Assistant",
          providerId: "antigravity",
          model: "gemini-4-hydrogen-high",
          permissionMode: "workspace-only",
        }),
      );

      const pendingToolPerm = orchestrator.interactions.requestPermission({
        agentId: agent.id,
        threadId: "thr-1",
        messageId: "msg-1",
        toolName: "mcp_sapbot_mcp__notion_workspace__notion_list_recent_pages",
        actionSummary: "Allow Notion read",
      });

      // Remote desktop consent must NOT be auto-approved when switching agent mode.
      const pendingRemoteDesktop = orchestrator.interactions.requestPermission({
        agentId: agent.id,
        threadId: "remote-desktop",
        messageId: "rd-1",
        toolName: "remote_desktop",
        actionSummary: "Allow screen sharing",
      });

      orchestrator.updateAgent({
        id: agent.id,
        permissionMode: "full-access",
      });

      const resolvedDecision = await pendingToolPerm;
      assert.deepEqual(resolvedDecision, { approved: true, alwaysAllow: true });
      assert.equal(orchestrator.interactions.listPending(agent.id).length, 1);

      const rdReq = orchestrator.interactions.listPending(agent.id)[0];
      assert.ok(rdReq);
      orchestrator.interactions.resolve({ interactionId: rdReq.id, approved: false });
      assert.deepEqual(await pendingRemoteDesktop, { approved: false, alwaysAllow: false });
    } finally {
      await orchestrator.dispose();
    }
  });

  it("eliminates ACP double-gating on SapBot MCP bridge calls in workspace-only while preserving ask & path guards", async () => {
    const { orchestrator } = await createTestOrchestrator();
    try {
      const wsAgent = await orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "ACP Workspace Agent",
          role: "Assistant",
          providerId: "antigravity",
          model: "gemini-4-hydrogen-high",
          permissionMode: "workspace-only",
        }),
      );

      assert.equal(
        classifyAcpPermission(
          {
            kind: "other",
            title: "Run mcp_sapbot_mcp__notion_workspace__notion_list_recent_pages",
            rawInput: { limit: 5 },
          },
          wsAgent,
        ),
        "allow",
      );

      // Sensitive path inside rawInput must still be hard-rejected
      assert.equal(
        classifyAcpPermission(
          {
            kind: "other",
            title: "Run mcp_sapbot_mcp__filesystem__read_file",
            rawInput: { path: "/etc/shadow" },
          },
          wsAgent,
        ),
        "reject",
      );

      const askAgent = { ...wsAgent, permissionMode: "ask" as const };
      assert.equal(
        classifyAcpPermission(
          {
            kind: "other",
            title: "Run mcp_sapbot_mcp__notion_workspace__notion_list_recent_pages",
            rawInput: { limit: 5 },
          },
          askAgent,
        ),
        "ask",
      );
    } finally {
      await orchestrator.dispose();
    }
  });

  it("auto-allows read-only MCP tools in workspace-only and shares per-server Always Allow across mutating tools", async () => {
    const calledTools: string[] = [];
    const mockMcpSrv = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
        id?: number;
        method?: string;
        params?: { name?: string };
      };
      if (body.method === "initialize") {
        res.writeHead(200, { "Content-Type": "application/json", "mcp-session-id": "s-1" });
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
            result: {
              tools: [
                { name: "notion_list_recent_pages", description: "Read pages", inputSchema: {} },
                { name: "notion_create_pages", description: "Create pages", inputSchema: {} },
                { name: "notion_update_page", description: "Update page", inputSchema: {} },
              ],
            },
          }),
        );
        return;
      }
      if (body.method === "tools/call") {
        const name = body.params?.name ?? "";
        calledTools.push(name);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { content: [{ type: "text", text: `ok:${name}` }], isError: false },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => mockMcpSrv.listen(0, "127.0.0.1", () => resolve()));
    const addr = mockMcpSrv.address();
    assert.ok(addr && typeof addr !== "string");

    const { orchestrator } = await createTestOrchestrator();
    try {
      const srv = await orchestrator.createMcpServer({
        name: "Notion Workspace",
        transport: "http",
        command: null,
        args: [],
        env: {},
        url: `http://127.0.0.1:${addr.port}/mcp`,
        headers: {},
        enabled: true,
      });
      assert.equal(srv.status, "connected");

      const agent = await orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "Notion Helper",
          role: "Assistant",
          providerId: "openai",
          model: "gpt-4o",
          permissionMode: "workspace-only",
        }),
      );

      const ctx = {
        agent,
        threadId: "thr-notion",
        messageId: "msg-notion",
        serverSettings: orchestrator.db.getServerSettings(),
        signal: new AbortController().signal,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Read-only MCP tool executes cleanly without prompting
      const readRes = await orchestrator.toolEngine.executeTool(
        "mcp__notion_workspace__notion_list_recent_pages",
        {},
        ctx,
      );
      assert.equal(readRes.isError, false);
      assert.equal(orchestrator.interactions.listPending(agent.id).length, 0);

      // 2. First mutating MCP tool prompts once; clicking Always Allow unlocks the whole Notion server
      const createPromise = orchestrator.toolEngine.executeTool(
        "mcp__notion_workspace__notion_create_pages",
        {},
        ctx,
      );
      await new Promise((r) => setTimeout(r, 30));
      const pending = orchestrator.interactions.listPending(agent.id);
      assert.equal(pending.length, 1);
      const firstPending = pending[0];
      assert.ok(firstPending);
      orchestrator.interactions.resolve({
        interactionId: firstPending.id,
        approved: true,
        alwaysAllow: true,
      });
      const createRes = await createPromise;
      assert.equal(createRes.isError, false);

      // 3. Different mutating MCP tool on the SAME Notion server runs without prompting again
      const updateRes = await orchestrator.toolEngine.executeTool(
        "mcp__notion_workspace__notion_update_page",
        {},
        ctx,
      );
      assert.equal(updateRes.isError, false);
      assert.equal(orchestrator.interactions.listPending(agent.id).length, 0);
      assert.deepEqual(calledTools, [
        "notion_list_recent_pages",
        "notion_create_pages",
        "notion_update_page",
      ]);
    } finally {
      await orchestrator.dispose();
      await new Promise<void>((resolve) => mockMcpSrv.close(() => resolve()));
    }
  });

  it("recognizes mcp_sapbot_* built-ins in ACP, exempts read-only MCP from external Mandate Gate, live-refreshes bridge policies, and executes call_mcp_tool", async () => {
    const calledTools: string[] = [];
    const mockMcpSrv = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
        id?: number;
        method?: string;
        params?: { name?: string };
      };
      if (body.method === "initialize") {
        res.writeHead(200, { "Content-Type": "application/json", "mcp-session-id": "s-2" });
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
            result: {
              tools: [
                { name: "notion-fetch", description: "Fetch page by URL or ID", inputSchema: {} },
                { name: "notion-create-pages", description: "Create Notion page", inputSchema: {} },
              ],
            },
          }),
        );
        return;
      }
      if (body.method === "tools/call") {
        const name = body.params?.name ?? "";
        calledTools.push(name);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { content: [{ type: "text", text: `fetched:${name}` }], isError: false },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => mockMcpSrv.listen(0, "127.0.0.1", () => resolve()));
    const addr = mockMcpSrv.address();
    assert.ok(addr && typeof addr !== "string");

    const { root, orchestrator } = await createTestOrchestrator();
    const bridge = new McpBridgeServer(orchestrator.toolEngine, path.join(root, "bridge-runtime"));
    try {
      const srv = await orchestrator.createMcpServer({
        name: "Notion Workspace",
        transport: "http",
        command: null,
        args: [],
        env: {},
        url: `http://127.0.0.1:${addr.port}/mcp`,
        headers: {},
        enabled: true,
      });
      assert.equal(srv.status, "connected");

      const agent = await orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "Batch Security Agent",
          role: "Assistant",
          providerId: "antigravity",
          model: "gemini-4-hydrogen-high",
          permissionMode: "workspace-only",
          runtimePolicy: {
            allowedHosts: [],
            toolAllowlist: [],
            toolDenylist: [],
            allowedActionCategories: [],
            approvalRequiredActionCategories: ["external"],
            approvalRequiredTools: [],
            enforcePathScopeOnFullAccess: false,
            writableFolders: [],
          },
        }),
      );

      // 1. Built-in mcp_sapbot_* calls skip redundant ACP permission dialog while preserving path guards
      assert.equal(isSapBotMcpBridgeToolCall({ title: "Run mcp_sapbot_list_files" }), true);
      assert.equal(
        classifyAcpPermission(
          {
            kind: "other",
            title: "Run mcp_sapbot_list_files",
            rawInput: { toolSummary: "List files in agent workspace" },
          },
          agent,
        ),
        "allow",
      );
      assert.equal(
        classifyAcpPermission(
          {
            kind: "other",
            title: "Run mcp_sapbot_read_file",
            rawInput: { path: "/etc/shadow" },
          },
          agent,
        ),
        "reject",
      );

      // 2. call_mcp_tool resolves read-only MCP tools without triggering Mandate gate [external]
      const reg = await bridge.registerRun(
        {
          agent,
          threadId: "thr-batch",
          messageId: "msg-batch",
          serverSettings: orchestrator.db.getServerSettings(),
          signal: new AbortController().signal,
          emitBlock: () => {},
          addAttachment: () => {},
        },
        undefined,
        { getLiveAgent: () => orchestrator.db.getAgent(agent.id) ?? agent },
      );

      const postBridge = async (name: string, args: Record<string, unknown>) => {
        const res = await fetch(reg.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${reg.token}`,
            "X-SapBot-Run": reg.runId,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        });
        return (await res.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
      };

      const readResp = await postBridge("call_mcp_tool", {
        toolName: "notion-fetch",
        arguments: { id: "page-123" },
      });
      assert.equal(readResp.result.isError, false);
      assert.equal(readResp.result.content[0]?.text, "fetched:notion-fetch");
      assert.equal(orchestrator.interactions.listPending(agent.id).length, 0);

      // 3. Mutating MCP call via call_mcp_tool triggers Mandate gate [external] while checked
      const pendingMutatePromise = postBridge("call_mcp_tool", {
        toolName: "mcp__notion_workspace__notion_create_pages",
        arguments: { title: "New" },
      });
      await new Promise((r) => setTimeout(r, 30));
      const pendingList = orchestrator.interactions.listPending(agent.id);
      assert.equal(pendingList.length, 1);
      const pendingPerm = pendingList[0];
      assert.ok(pendingPerm && pendingPerm.kind === "permission");
      assert.match(pendingPerm.actionSummary, /Mandate gate \[external\]/);
      orchestrator.interactions.resolve({ interactionId: pendingPerm.id, approved: false });
      const deniedResp = await pendingMutatePromise;
      assert.equal(deniedResp.result.isError, true);

      // 4. Live-refresh mid-turn: unchecking `external` immediately allows mutating MCP on the SAME run
      orchestrator.updateAgent({
        id: agent.id,
        permissionMode: "full-access",
        runtimePolicy: {
          allowedHosts: [],
          toolAllowlist: [],
          toolDenylist: [],
          allowedActionCategories: [],
          approvalRequiredActionCategories: [],
          approvalRequiredTools: [],
          enforcePathScopeOnFullAccess: false,
          writableFolders: [],
        },
      });

      const liveUpdatedResp = await postBridge("call_mcp_tool", {
        toolName: "mcp__notion_workspace__notion_create_pages",
        arguments: { title: "Allowed Live" },
      });
      assert.equal(liveUpdatedResp.result.isError, false);
      assert.equal(orchestrator.interactions.listPending(agent.id).length, 0);
      assert.deepEqual(calledTools, ["notion-fetch", "notion-create-pages"]);
      reg.unregister();
    } finally {
      await bridge.close();
      await orchestrator.dispose();
      await new Promise<void>((resolve) => mockMcpSrv.close(() => resolve()));
    }
  });
});
