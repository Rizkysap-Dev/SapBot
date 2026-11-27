import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  buildInstanceBundle,
  exportInstanceZipBuffer,
  extractBundlePayloadFromBuffer,
  HostBridgeServer,
  listBundleImportBatches,
  previewInstanceBundle,
  restoreInstanceBundle,
  rollbackBundleImportBatch,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function makeEnv(): {
  db: SapBotDatabase;
  ws: WorkspaceManager;
  dir: string;
} {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-setup-bundle-"));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  return { db, ws, dir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SETUP-01 & SETUP-03: Configurable Bundle Preview, Mandate Preservation, Strict Conflicts & Rollback", () => {
  it("exports full mandate/governance metadata while omitting MCP secrets", () => {
    const { db, ws } = makeEnv();
    const workspacePath = ws.ensureAgentWorkspace("Ops Lead", "agent-ops");
    db.createAgent({
      id: "agent-ops",
      name: "Ops Lead",
      role: "Operations Supervisor",
      description: "Manages daily infra audits cleanly",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Always check staging first.",
      mandatePolicy: "Never mutate production without Owner approval.",
      systemPromptLocked: true,
      permissionMode: "workspace-only",
      workspacePath,
      allowedFolders: ["/srv/staging"],
      excludedFolders: ["/srv/prod-secrets"],
    });
    db.updateAgent({
      id: "agent-ops",
      allowAutomation: false,
      allowNewChat: false,
      quickAcknowledgement: false,
      busyMessageMode: "steer",
      reasoningEffort: "high",
      maxTurnsPerHour: 12,
    });
    db.createMcpServer({
      name: "infra-tools",
      transport: "http",
      args: [],
      url: "https://mcp.internal/tools",
      headers: { Authorization: "Bearer super-secret-token" },
      env: { API_SECRET: "should-never-leak" },
      enabled: true,
    });

    const bundle = buildInstanceBundle(db, ws, "2.5.0");
    assert.equal(bundle.agents.length, 1);
    assert.equal(bundle.agents[0]?.mandatePolicy, "Never mutate production without Owner approval.");
    assert.equal(bundle.agents[0]?.systemPromptLocked, true);
    assert.equal(bundle.agents[0]?.description, "Manages daily infra audits cleanly");
    assert.equal(bundle.agents[0]?.reasoningEffort, "high");
    assert.equal(bundle.agents[0]?.allowAutomation, false);
    assert.equal(bundle.agents[0]?.allowNewChat, false);
    assert.equal(bundle.agents[0]?.quickAcknowledgement, false);
    assert.equal(bundle.agents[0]?.busyMessageMode, "steer");
    assert.equal(bundle.agents[0]?.maxTurnsPerHour, 12);
    assert.deepEqual(bundle.agents[0]?.allowedFolders, ["/srv/staging"]);
    assert.deepEqual(bundle.agents[0]?.excludedFolders, ["/srv/prod-secrets"]);

    assert.deepEqual(bundle.mcpServers[0]?.env, {});
    assert.deepEqual(bundle.mcpServers[0]?.headers, {});
    db.close();
  });

  it("previewInstanceBundle performs dry-run without mutating target instance and detects missing targets", () => {
    const src = makeEnv();
    const target = makeEnv();

    target.db.createAgent({
      id: "existing-helper",
      name: "Default Helper",
      role: "Generalist",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Helpful.",
      permissionMode: "workspace-only",
      workspacePath: target.ws.ensureAgentWorkspace("Default Helper", "existing-helper"),
    });

    const sourceBundle = buildInstanceBundle(src.db, src.ws, "2.5.0");
    sourceBundle.routines.push({
      agentName: "Ghost Agent",
      name: "Daily Orphan Routine",
      intervalMinutes: 30,
      cronExpression: "*/30 * * * *",
      prompt: "Check alerts",
      enabled: true,
    });
    sourceBundle.skills.push({
      slug: "orphan-playbook",
      scope: "agent",
      agentName: "Ghost Agent",
      content: "---\nname: Orphan\ndescription: Agent only\n---\nInstructions",
    });

    const preview = previewInstanceBundle(target.db, target.ws, sourceBundle);
    assert.equal(preview.counts.blockingConflicts, 2);
    assert.deepEqual(
      preview.conflicts.filter((c) => c.severity === "blocking").map((c) => c.type),
      ["missing_routine_target", "missing_skill_target"],
    );
    assert.equal(target.db.listAgents().length, 1);
    assert.equal(target.db.listRoutines("existing-helper").length, 0);
    assert.equal(existsSync(path.join(target.ws.sharedSkillsRoot, "orphan-playbook", "SKILL.md")), false);

    src.db.close();
    target.db.close();
  });

  it("strict conflict safety never silently reassigns routines to existingAgents[0] or agent skills to shared", () => {
    const src = makeEnv();
    const target = makeEnv();

    target.db.createAgent({
      id: "fallback-victim",
      name: "Unrelated Receptionist",
      role: "Front Desk",
      accent: "violet",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Greet.",
      permissionMode: "workspace-only",
      workspacePath: target.ws.ensureAgentWorkspace("Unrelated Receptionist", "fallback-victim"),
    });

    const bundle = buildInstanceBundle(src.db, src.ws, "2.5.0");
    bundle.routines.push({
      agentName: "Missing Specialist",
      name: "Dangerous Routine",
      intervalMinutes: 15,
      cronExpression: null,
      prompt: "Run job",
      enabled: true,
    });
    bundle.skills.push({
      slug: "specialist-secret-skill",
      scope: "agent",
      agentName: "Missing Specialist",
      content: "---\nname: Secret\ndescription: Scoped\n---\nPrivate SOP",
    });

    const result = restoreInstanceBundle(target.db, target.ws, bundle, { stagedActivation: true });
    assert.equal(result.importedRoutines, 0);
    assert.equal(result.importedSkills, 0);
    assert.equal(result.skippedConflicts, 2);
    assert.equal(target.db.listRoutines("fallback-victim").length, 0);
    assert.equal(existsSync(path.join(target.ws.sharedSkillsRoot, "specialist-secret-skill")), false);

    const preview = previewInstanceBundle(target.db, target.ws, bundle);
    const routineConflict = preview.conflicts.find((c) => c.type === "missing_routine_target");
    const skillConflict = preview.conflicts.find((c) => c.type === "missing_skill_target");
    assert.ok(routineConflict);
    assert.ok(skillConflict);

    const mappedResult = restoreInstanceBundle(target.db, target.ws, bundle, {
      stagedActivation: true,
      conflictResolutions: [
        {
          conflictId: routineConflict.conflictId,
          action: "map_agent",
          targetAgentName: "Unrelated Receptionist",
        },
        { conflictId: skillConflict.conflictId, action: "promote_shared" },
      ],
    });
    assert.equal(mappedResult.importedRoutines, 1);
    assert.equal(mappedResult.importedSkills, 1);
    assert.equal(mappedResult.stagedInactiveRoutines, 1);
    assert.equal(target.db.listRoutines("fallback-victim")[0]?.enabled, false);
    assert.equal(
      existsSync(path.join(target.ws.sharedSkillsRoot, "specialist-secret-skill", "SKILL.md")),
      true,
    );

    src.db.close();
    target.db.close();
  });

  it("staged ZIP import, selective component filter, and rollback with external side-effect guard", () => {
    const src = makeEnv();
    const target = makeEnv();

    const wsA = src.ws.ensureAgentWorkspace("Finance Auditor", "a1");
    src.db.createAgent({
      id: "a1",
      name: "Finance Auditor",
      role: "Finance",
      accent: "amber",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Audit ledger.",
      mandatePolicy: "Read-only unless approved.",
      systemPromptLocked: true,
      permissionMode: "full-access",
      workspacePath: wsA,
    });
    src.db.createRoutine({
      agentId: "a1",
      name: "Hourly Ledger Sync",
      intervalMinutes: 60,
      cronExpression: null,
      prompt: "Sync",
      enabled: true,
    });
    src.db.createMcpServer({
      name: "ledger-api",
      transport: "http",
      args: [],
      env: {},
      headers: {},
      url: "https://ledger.internal",
      enabled: true,
    });
    src.db.createPromptTemplate({
      command: "audit",
      title: "Run Audit",
      description: "Checklist",
      content: "Verify invoices",
    });

    const zipBuf = exportInstanceZipBuffer(src.db, src.ws, "2.5.0");
    const parsedBundle = extractBundlePayloadFromBuffer(zipBuf);

    const beforeLanguage = target.db.getPersonalSettings().language;
    const importRes = restoreInstanceBundle(target.db, target.ws, parsedBundle, {
      stagedActivation: true,
      include: { promptTemplates: false },
      sourceLabel: "qa-staged.zip",
    });

    assert.equal(importRes.importedAgents, 1);
    assert.equal(importRes.importedRoutines, 1);
    assert.equal(importRes.importedMcpServers, 1);
    assert.equal(importRes.importedPromptTemplates, 0);
    assert.equal(importRes.stagedInactiveRoutines, 1);
    assert.equal(importRes.stagedInactiveMcpServers, 1);
    assert.ok(importRes.batchId);

    const restoredAgent = target.db.listAgents().find((a) => a.name === "Finance Auditor");
    assert.ok(restoredAgent);
    assert.equal(restoredAgent.mandatePolicy, "Read-only unless approved.");
    assert.equal(restoredAgent.systemPromptLocked, true);
    assert.equal(restoredAgent.permissionMode, "workspace-only");
    assert.equal(target.db.listRoutines(restoredAgent.id)[0]?.enabled, false);
    assert.equal(target.db.listMcpServers()[0]?.enabled, false);

    const batches = listBundleImportBatches(target.db);
    assert.equal(batches[0]?.canRollback, true);
    const rb = rollbackBundleImportBatch(target.db, target.ws, importRes.batchId);
    assert.equal(rb.ok, true);
    assert.equal(rb.revertedAgents, 1);
    assert.equal(rb.revertedRoutines, 1);
    assert.equal(rb.revertedMcpServers, 1);
    assert.equal(target.db.listAgents().length, 0);
    assert.equal(target.db.getPersonalSettings().language, beforeLanguage);

    const import2 = restoreInstanceBundle(target.db, target.ws, parsedBundle, {
      stagedActivation: true,
      sourceLabel: "side-effect-check.zip",
    });
    assert.ok(import2.batchId);
    const agent2 = target.db.listAgents()[0];
    assert.ok(agent2);
    const routine2 = target.db.listRoutines(agent2.id)[0];
    assert.ok(routine2);
    target.db.markRoutineExecuted(routine2.id, 60, "dispatched", "Ran ledger check");

    const blockedBatches = listBundleImportBatches(target.db);
    assert.equal(blockedBatches[0]?.canRollback, false);
    assert.ok((blockedBatches[0]?.externalSideEffects.length ?? 0) > 0);

    const blockedRb = rollbackBundleImportBatch(target.db, target.ws, import2.batchId);
    assert.equal(blockedRb.ok, false);
    assert.ok(blockedRb.blockedReason);
    assert.equal(target.db.listAgents().length, 1);

    src.db.close();
    target.db.close();
  });

  it("enforces Admin PIN across HTTP /api/bundle/preview, /import, /batches, and /rollback", async () => {
    const src = makeEnv();
    const target = makeEnv();

    src.db.createAgent({
      id: "http-src-agent",
      name: "Http Audited Agent",
      role: "Analyst",
      accent: "cyan",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Inspect safely.",
      mandatePolicy: "Do not push unreviewed changes.",
      systemPromptLocked: true,
      permissionMode: "workspace-only",
      workspacePath: src.ws.ensureAgentWorkspace("Http Audited Agent", "http-src-agent"),
    });
    const bundle = buildInstanceBundle(src.db, src.ws, "2.5.0");

    const orchestrator = new SapBotOrchestrator({
      db: target.db,
      workspaceManager: target.ws,
      routinePollMs: 0,
    });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    const adminPin = "991122";
    bridge.setAdminPin(adminPin);
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      // Without Admin PIN -> 403
      const deniedPreview = await fetch(`${baseUrl}/api/bundle/preview`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ bundle }),
      });
      assert.equal(deniedPreview.status, 403);

      // With Admin PIN -> preview succeeds without importing
      const previewRes = await fetch(`${baseUrl}/api/bundle/preview`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ bundle }),
      });
      assert.equal(previewRes.status, 200);
      const previewJson = (await previewRes.json()) as {
        preview: { counts: { agentsCreate: number } };
      };
      assert.equal(previewJson.preview.counts.agentsCreate, 1);
      assert.equal(target.db.listAgents().length, 0);

      // Staged import -> creates batch
      const importRes = await fetch(`${baseUrl}/api/bundle/import`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          bundle,
          options: { stagedActivation: true, sourceLabel: "http-roundtrip.json" },
        }),
      });
      assert.equal(importRes.status, 200);
      const importJson = (await importRes.json()) as { result: { batchId?: string; importedAgents: number } };
      assert.equal(importJson.result.importedAgents, 1);
      assert.ok(importJson.result.batchId);

      // List batches
      const batchesRes = await fetch(`${baseUrl}/api/bundle/batches`, {
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
        },
      });
      assert.equal(batchesRes.status, 200);
      const batchesJson = (await batchesRes.json()) as {
        batches: Array<{ id: string; canRollback: boolean }>;
      };
      assert.equal(batchesJson.batches[0]?.id, importJson.result.batchId);
      assert.equal(batchesJson.batches[0]?.canRollback, true);

      // Rollback via HTTP
      const rollbackRes = await fetch(`${baseUrl}/api/bundle/rollback`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ batchId: importJson.result.batchId }),
      });
      assert.equal(rollbackRes.status, 200);
      const rollbackJson = (await rollbackRes.json()) as {
        rollback: { ok: boolean; revertedAgents: number };
      };
      assert.equal(rollbackJson.rollback.ok, true);
      assert.equal(rollbackJson.rollback.revertedAgents, 1);
      assert.equal(target.db.listAgents().length, 0);
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      target.db.close();
      src.db.close();
    }
  });
});
