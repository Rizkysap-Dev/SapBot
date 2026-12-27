import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  buildCapabilityCatalogSummary,
  buildReadinessDiagnostics,
  HostBridgeServer,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function setupEnv() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-setup-readiness-"));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  return { dir, ws, db };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("SETUP-04 & SETUP-05: Per-Agent Readiness Diagnostics & Governed Capability Catalog", () => {
  it("reports honest ready, needs_config, and unverified readiness statuses without assuming subscriptions", () => {
    const { db, ws } = setupEnv();

    // Agent 1: OpenAI API key + connected MCP -> ready
    db.saveProviderCredential({
      providerId: "openai",
      apiKey: "sk-test-valid-key",
    });
    const mcpOk = db.createMcpServer({
      name: "docs-mcp",
      transport: "http",
      args: [],
      env: {},
      headers: {},
      url: "https://docs.example.com/mcp",
      enabled: true,
    });
    db.updateMcpServerProbe(
      mcpOk.id,
      "connected",
      [{ name: "search_docs", description: "Search", inputSchemaJson: "{}" }],
      null,
    );

    const aReady = db.createAgent({
      id: "a-ready",
      name: "Ready Agent",
      role: "Docs",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Ready.",
      permissionMode: "workspace-only",
      workspacePath: ws.ensureAgentWorkspace("Ready Agent", "a-ready"),
    }).agent;

    // Agent 2: Anthropic subscription account with no usageLimits observed -> unverified (never invented!)
    db.createProviderAccount({
      providerId: "anthropic",
      label: "Personal OAuth",
      authType: "subscription",
      priority: 0,
      activate: true,
    });
    const aUnverified = db.createAgent({
      id: "a-unverified",
      name: "Unverified Quota Agent",
      role: "Reviewer",
      accent: "amber",
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      systemPrompt: "Review.",
      permissionMode: "workspace-only",
      workspacePath: ws.ensureAgentWorkspace("Unverified Quota Agent", "a-unverified"),
    }).agent;

    // Agent 3: Missing credentials provider -> needs_config
    const aNeedsConfig = db.createAgent({
      id: "a-needs",
      name: "Unconfigured Agent",
      role: "Helper",
      accent: "rose",
      providerId: "gemini",
      model: "gemini-2.5-pro",
      systemPrompt: "Help.",
      permissionMode: "workspace-only",
      workspacePath: ws.ensureAgentWorkspace("Unconfigured Agent", "a-needs"),
    }).agent;

    const summary = buildReadinessDiagnostics({
      db,
      workspaceManager: ws,
      hostMode: "local",
      macNodeConnected: false,
      macNodeMode: null,
      providers: [
        {
          id: "openai",
          displayName: "OpenAI",
          transport: "openai-api",
          authMethod: "api-key",
          available: true,
          configured: true,
          binaryPath: null,
          version: null,
          note: null,
          models: ["gpt-4o"],
          defaultModel: "gpt-4o",
          supportsCustomBaseUrl: true,
        },
        {
          id: "anthropic",
          displayName: "Anthropic",
          transport: "anthropic-api",
          authMethod: "subscription",
          available: true,
          configured: true,
          binaryPath: null,
          version: null,
          note: null,
          models: ["claude-sonnet-4-6"],
          defaultModel: "claude-sonnet-4-6",
          supportsCustomBaseUrl: true,
        },
        {
          id: "gemini",
          displayName: "Gemini",
          transport: "cli",
          authMethod: "none",
          available: false,
          configured: false,
          binaryPath: null,
          version: null,
          note: "API key missing",
          models: [],
          defaultModel: "gemini-2.5-pro",
          supportsCustomBaseUrl: false,
        },
      ],
    });

    assert.equal(summary.counts.total, 3);
    assert.equal(summary.counts.ready, 1);
    assert.equal(summary.counts.unverified, 1);
    assert.equal(summary.counts.needsConfig, 1);

    const rReady = summary.agents.find((r) => r.agentId === aReady.id);
    const rUnverified = summary.agents.find((r) => r.agentId === aUnverified.id);
    const rNeeds = summary.agents.find((r) => r.agentId === aNeedsConfig.id);

    assert.equal(rReady?.status, "ready");
    assert.equal(rUnverified?.status, "unverified");
    assert.equal(rUnverified?.accountSummary?.quotaObserved, false);
    assert.equal(rUnverified?.accountSummary?.remainingPct, null);
    assert.equal(rNeeds?.status, "needs_config");
    assert.ok((rNeeds?.blockers.length ?? 0) >= 1);

    db.close();
  });

  it("governs shared skills & MCP tools across agents without duplication and enforces Admin PIN over HTTP", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-setup-gov-"));
    tempDirs.push(dir);
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    const adminPin = "889900";
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    bridge.setAdminPin(adminPin);
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      const a1 = orchestrator.createAgent({
        name: "Finance Lead",
        role: "Finance",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Finance only.",
        permissionMode: "workspace-only",
      });
      const a2 = orchestrator.createAgent({
        name: "Marketing Lead",
        role: "Marketing",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Marketing only.",
        permissionMode: "workspace-only",
      });

      // Single shared SKILL.md reused cleanly via allowedAgentIds without duplicating per-agent copies
      const sharedSkillDir = path.join(ws.sharedSkillsRoot, "ledger-audit");
      mkdirSync(sharedSkillDir, { recursive: true });
      writeFileSync(
        path.join(sharedSkillDir, "SKILL.md"),
        "---\nname: Ledger Audit\ndescription: Financial audit rules\n---\nAudit strictly.",
        "utf8",
      );

      const srv = db.createMcpServer({
        name: "erp-connector",
        transport: "http",
        args: [],
        env: {},
        headers: {},
        url: "https://erp.internal/mcp",
        enabled: true,
      });
      db.updateMcpServerProbe(
        srv.id,
        "connected",
        [{ name: "query_ledger", description: "Query ledger rows", inputSchemaJson: "{}" }],
        null,
      );

      // Update governance over HTTP requires Admin PIN
      const deniedGov = await fetch(`${baseUrl}/api/capabilities/catalog`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          kind: "skill",
          key: "ledger-audit",
          allowedAgentIds: [a1.id],
          verificationStatus: "verified",
        }),
      });
      assert.equal(deniedGov.status, 403);

      const allowSkillRes = await fetch(`${baseUrl}/api/capabilities/catalog`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          kind: "skill",
          key: "ledger-audit",
          ownerAgentId: a1.id,
          allowedAgentIds: [a1.id],
          verificationStatus: "verified",
          dependencies: [`mcp:${srv.id}`],
          source: "internal-catalog",
          version: "2.1.0",
        }),
      });
      assert.equal(allowSkillRes.status, 200);

      // Restrict MCP erp-connector only to Finance Lead (a1)
      const restrictMcpRes = await fetch(`${baseUrl}/api/capabilities/catalog`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          kind: "mcp",
          key: srv.id,
          allowedAgentIds: [a1.id],
          verificationStatus: "verified",
          enabled: true,
        }),
      });
      assert.equal(restrictMcpRes.status, 200);

      // Agent a1 sees skill + MCP tools; Agent a2 cannot access either
      assert.equal(
        orchestrator.listSkills(a1.id).some((s) => s.name === "Ledger Audit"),
        true,
      );
      assert.equal(
        orchestrator.listSkills(a2.id).some((s) => s.name === "Ledger Audit"),
        false,
      );

      const readByA2 = await orchestrator.toolEngine.executeTool(
        "read_local_skill",
        { nameOrSlug: "ledger-audit" },
        {
          agent: a2,
          threadId: a2.activeThreadId ?? "t2",
          messageId: "m1",
          signal: new AbortController().signal,
          serverSettings: db.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(readByA2.isError, true);
      assert.match(readByA2.content, /restricted/i);

      const mcpToolsA1 = orchestrator.toolEngine.listOpenAiToolSpecs(a1).map((t) => t.function.name);
      const mcpToolsA2 = orchestrator.toolEngine.listOpenAiToolSpecs(a2).map((t) => t.function.name);
      assert.ok(mcpToolsA1.some((n) => n.startsWith("mcp__erp_connector__")));
      assert.equal(
        mcpToolsA2.some((n) => n.startsWith("mcp__erp_connector__")),
        false,
      );

      const blockedMcpCall = await orchestrator.toolEngine.executeTool(
        "mcp__erp_connector__query_ledger",
        {},
        {
          agent: a2,
          threadId: a2.activeThreadId ?? "t2",
          messageId: "m2",
          signal: new AbortController().signal,
          serverSettings: db.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(blockedMcpCall.isError, true);
      assert.match(blockedMcpCall.content, /restricted/i);

      // Non-destructive disable keeps item in catalog but blocks usage
      await fetch(`${baseUrl}/api/capabilities/catalog`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          kind: "skill",
          key: "ledger-audit",
          enabled: false,
        }),
      });
      assert.equal(
        orchestrator.listSkills(a1.id).some((s) => s.name === "Ledger Audit"),
        false,
      );

      const catalogRes = await fetch(`${baseUrl}/api/capabilities/catalog`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(catalogRes.status, 200);
      const catalogJson = (await catalogRes.json()) as {
        items: Array<{ key: string; enabled: boolean; version: string }>;
      };
      const entry = catalogJson.items.find((i) => i.key === "ledger-audit");
      assert.ok(entry);
      assert.equal(entry.enabled, false);
      assert.equal(entry.version, "2.1.0");

      const readinessRes = await fetch(`${baseUrl}/api/readiness`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(readinessRes.status, 200);
      const directCatalog = buildCapabilityCatalogSummary({ db, workspaceManager: ws });
      assert.ok(directCatalog.length >= 2);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });
});
