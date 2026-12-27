import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  buildInstanceBundle,
  exportInstanceZipBuffer,
  extractBundlePayloadFromBuffer,
  HostBridgeServer,
  importInstanceZipBuffer,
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
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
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

  it("automatically rolls back partial changes if bundle import fails mid-way", () => {
    const src = makeEnv();
    const target = makeEnv();
    try {
      const preSkillDir = path.join(target.ws.sharedSkillsRoot, "shared-runbook");
      mkdirSync(preSkillDir, { recursive: true });
      writeFileSync(path.join(preSkillDir, "SKILL.md"), "ORIGINAL PRE-IMPORT RUNBOOK", "utf8");
      const beforeLang = target.db.getPersonalSettings().language;
      const beforeComputerName = target.db.getServerSettings().computerName;
      const beforePromptCount = target.db.listPromptTemplates().length;

      const wsA = src.ws.ensureAgentWorkspace("MidFailBot", "mid-fail-agent");
      src.db.createAgent({
        id: "mid-fail-agent",
        name: "MidFailBot",
        role: "Operator",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Run carefully",
        permissionMode: "workspace-only",
        workspacePath: wsA,
      });
      src.db.createMcpServer({
        name: "mid-fail-mcp",
        transport: "http",
        args: [],
        env: {},
        headers: {},
        url: "https://example.invalid/mcp",
        enabled: true,
      });
      src.db.createPromptTemplate({
        command: "midcheck",
        title: "Mid Check",
        description: "desc",
        content: "body",
      });
      src.db.createRoutine({
        agentId: "mid-fail-agent",
        name: "Mid Routine",
        intervalMinutes: 30,
        cronExpression: null,
        prompt: "Check health",
        enabled: true,
      });
      src.db.createWorkflow({
        name: "Mid Workflow",
        description: "desc",
        steps: [],
        nodes: [],
        edges: [],
      });
      src.db.updatePersonalSettings({ language: beforeLang === "en" ? "id" : "en" });
      src.db.updateServerSettings({ computerName: "MidFailImportedHost" });

      const bundle = buildInstanceBundle(src.db, src.ws, "2.5.0");
      bundle.skills.push({
        slug: "shared-runbook",
        scope: "shared",
        agentName: null,
        content: "OVERWRITTEN BY IMPORT",
      });
      bundle.skills.push({
        slug: "new-imported-skill",
        scope: "shared",
        agentName: null,
        content: "NEW SKILL CONTENT",
      });

      const origCreateRoutine = target.db.createRoutine.bind(target.db);
      const trackedRoutineIds: string[] = [];
      target.db.createRoutine = (input) => {
        const created = origCreateRoutine(input);
        trackedRoutineIds.push(created.id);
        return created;
      };

      // Inject failure at batch persistence (the final step after settings, DB rows, and skills wrote)
      target.db.saveConfigImportBatch = () => {
        throw new Error("Simulated disk full while persisting import batch");
      };

      assert.throws(() => restoreInstanceBundle(target.db, target.ws, bundle), /automatically rolled back/i);

      assert.equal(target.db.listAgents().length, 0);
      assert.equal(target.db.listMcpServers().length, 0);
      assert.equal(target.db.listPromptTemplates().length, beforePromptCount);
      assert.equal(
        target.db.listPromptTemplates().some((p) => p.command === "midcheck"),
        false,
      );
      assert.ok(trackedRoutineIds.length >= 1);
      assert.equal(target.db.getRoutine(trackedRoutineIds[0] ?? ""), null);
      assert.equal(target.db.listWorkflows().length, 0);
      assert.equal(target.db.getPersonalSettings().language, beforeLang);
      assert.equal(target.db.getServerSettings().computerName, beforeComputerName);
      assert.equal(readFileSync(path.join(preSkillDir, "SKILL.md"), "utf8"), "ORIGINAL PRE-IMPORT RUNBOOK");
      assert.equal(existsSync(path.join(target.ws.sharedSkillsRoot, "new-imported-skill")), false);
      assert.equal(listBundleImportBatches(target.db).length, 0);

      // Inject failure even earlier (mid-workflow creation after agent/mcp/prompt/routine/settings wrote)
      target.db.createWorkflow = () => {
        throw new Error("Simulated SQL constraint failure during workflow creation");
      };
      assert.throws(() => restoreInstanceBundle(target.db, target.ws, bundle), /automatically rolled back/i);
      assert.equal(target.db.listAgents().length, 0);
      assert.equal(target.db.getRoutine(trackedRoutineIds[1] ?? ""), null);
      assert.equal(target.db.listMcpServers().length, 0);
      assert.equal(target.db.getServerSettings().computerName, beforeComputerName);
    } finally {
      src.db.close();
      target.db.close();
    }
  });

  it("preserves post-import modified settings, skills, extra files, workspace notes, and edited configs on rollback", () => {
    const src = makeEnv();
    const target = makeEnv();
    try {
      const existingSkillDir = path.join(target.ws.sharedSkillsRoot, "ops-checklist");
      mkdirSync(existingSkillDir, { recursive: true });
      writeFileSync(path.join(existingSkillDir, "SKILL.md"), "BEFORE CHECKLIST", "utf8");

      target.db.updatePersonalSettings({ busyMessageMode: "queue", macBookNotch: true });
      target.db.updateServerSettings({ computerName: "PreImportHost", maxTurnLimit: 15 });

      const wsA = src.ws.ensureAgentWorkspace("PreserveBot", "preserve-agent");
      src.db.createAgent({
        id: "preserve-agent",
        name: "PreserveBot",
        role: "Helper",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Assist team",
        permissionMode: "workspace-only",
        workspacePath: wsA,
      });
      src.db.createMcpServer({
        name: "preserve-mcp",
        transport: "http",
        args: [],
        env: {},
        headers: {},
        url: "https://mcp.example.invalid",
        enabled: true,
      });
      src.db.createRoutine({
        agentId: "preserve-agent",
        name: "Preserve Routine",
        intervalMinutes: 60,
        cronExpression: null,
        prompt: "Ping",
        enabled: true,
      });
      src.db.updatePersonalSettings({ busyMessageMode: "steer", macBookNotch: false });
      src.db.updateServerSettings({ computerName: "BundleHost", maxTurnLimit: 30 });

      const bundle = buildInstanceBundle(src.db, src.ws, "2.5.0");
      bundle.skills.push(
        { slug: "ops-checklist", scope: "shared", agentName: null, content: "IMPORTED CHECKLIST" },
        { slug: "fresh-skill", scope: "shared", agentName: null, content: "FRESH SKILL CONTENT" },
      );

      const imported = restoreInstanceBundle(target.db, target.ws, bundle, {
        sourceLabel: "preserve-post-import.json",
      });
      assert.ok(imported.batchId);

      // Post-import edits: change one personal key & one server key, leave the others untouched
      target.db.updatePersonalSettings({ busyMessageMode: "default" });
      target.db.updateServerSettings({ computerName: "OwnerCustomizedHost" });

      // Post-import skill edits & extra files
      writeFileSync(path.join(existingSkillDir, "SKILL.md"), "POST-IMPORT OWNER EDIT", "utf8");
      const freshSkillDir = path.join(target.ws.sharedSkillsRoot, "fresh-skill");
      mkdirSync(path.join(freshSkillDir, "scripts"), { recursive: true });
      writeFileSync(path.join(freshSkillDir, "scripts", "helper.sh"), "#!/bin/sh\necho keep\n", "utf8");

      // Post-import file inside imported agent workspace + post-import MCP toggle
      const importedAgent = target.db.listAgents().find((a) => a.name === "PreserveBot");
      assert.ok(importedAgent);
      const importedRoutineId = target.db.listRoutines(importedAgent.id)[0]?.id ?? "";
      assert.ok(importedRoutineId);
      writeFileSync(path.join(importedAgent.workspacePath, "owner-notes.md"), "Keep my notes", "utf8");
      const importedMcp = target.db.listMcpServers()[0];
      assert.ok(importedMcp);
      target.db.toggleMcpServer(importedMcp.id, true);

      const rb = rollbackBundleImportBatch(target.db, target.ws, imported.batchId);
      assert.equal(rb.ok, true);
      assert.ok((rb.preservedPostImportChanges?.length ?? 0) >= 5);

      // Modified settings preserved; untouched imported keys reverted
      assert.equal(target.db.getPersonalSettings().busyMessageMode, "default");
      assert.equal(target.db.getPersonalSettings().macBookNotch, true);
      assert.equal(target.db.getServerSettings().computerName, "OwnerCustomizedHost");
      assert.equal(target.db.getServerSettings().maxTurnLimit, 15);

      // Modified skill preserved; untouched fresh SKILL.md removed while extra file helper.sh preserved
      assert.equal(readFileSync(path.join(existingSkillDir, "SKILL.md"), "utf8"), "POST-IMPORT OWNER EDIT");
      assert.equal(existsSync(path.join(freshSkillDir, "SKILL.md")), false);
      assert.equal(existsSync(path.join(freshSkillDir, "scripts", "helper.sh")), true);

      // Imported agent DB row (unmodified) & untouched routine removed, while workspace file preserved and modified MCP preserved
      assert.equal(target.db.listAgents().length, 0);
      assert.equal(target.db.getRoutine(importedRoutineId), null);
      assert.equal(existsSync(path.join(importedAgent.workspacePath, "owner-notes.md")), true);
      assert.equal(target.db.listMcpServers().length, 1);
      assert.equal(target.db.listMcpServers()[0]?.enabled, true);
    } finally {
      src.db.close();
      target.db.close();
    }
  });

  it("defaults API /api/bundle/import (JSON & ZIP) and direct imports to staged inactive routines and MCP apps", async () => {
    const src = makeEnv();
    const targetJson = makeEnv();
    const targetZip = makeEnv();
    const wsA = src.ws.ensureAgentWorkspace("StagedApiBot", "staged-api-agent");
    src.db.createAgent({
      id: "staged-api-agent",
      name: "StagedApiBot",
      role: "Automation",
      accent: "cyan",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "Automate safely",
      permissionMode: "workspace-only",
      workspacePath: wsA,
    });
    src.db.createRoutine({
      agentId: "staged-api-agent",
      name: "Active In Source",
      intervalMinutes: 60,
      cronExpression: null,
      prompt: "Run job",
      enabled: true,
    });
    src.db.createMcpServer({
      name: "api-http-mcp",
      transport: "http",
      args: [],
      env: {},
      headers: {},
      url: "https://mcp.example.invalid",
      enabled: true,
    });

    const bundle = buildInstanceBundle(src.db, src.ws, "2.5.0");
    const zipBuf = exportInstanceZipBuffer(src.db, src.ws, "2.5.0");

    // 1. Direct helper call without options stages routines & MCP servers inactive by default
    const directRes = importInstanceZipBuffer(targetZip.db, targetZip.ws, zipBuf);
    assert.equal(directRes.stagedInactiveRoutines, 1);
    assert.equal(directRes.stagedInactiveMcpServers, 1);
    const zipAgent = targetZip.db.listAgents()[0];
    assert.ok(zipAgent);
    assert.equal(targetZip.db.listRoutines(zipAgent.id)[0]?.enabled, false);
    assert.equal(targetZip.db.listMcpServers()[0]?.enabled, false);

    // 2. HTTP POST /api/bundle/import (both JSON without options & raw binary ZIP) also stage inactive by default
    const orchestrator = new SapBotOrchestrator({
      db: targetJson.db,
      workspaceManager: targetJson.ws,
      routinePollMs: 0,
    });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    const adminPin = "778899";
    bridge.setAdminPin(adminPin);
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      const jsonApiRes = await fetch(`${baseUrl}/api/bundle/import`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ bundle }),
      });
      assert.equal(jsonApiRes.status, 200);
      const jsonBody = (await jsonApiRes.json()) as {
        result: { stagedInactiveRoutines?: number; stagedInactiveMcpServers?: number };
      };
      assert.equal(jsonBody.result.stagedInactiveRoutines, 1);
      assert.equal(jsonBody.result.stagedInactiveMcpServers, 1);
      const jsonAgent = targetJson.db.listAgents()[0];
      assert.ok(jsonAgent);
      assert.equal(targetJson.db.listRoutines(jsonAgent.id)[0]?.enabled, false);
      assert.equal(targetJson.db.listMcpServers()[0]?.enabled, false);

      // Raw binary ZIP import on a fresh target also defaults to staged inactive
      const targetBin = makeEnv();
      const orchBin = new SapBotOrchestrator({
        db: targetBin.db,
        workspaceManager: targetBin.ws,
        routinePollMs: 0,
      });
      const bridgeBin = new HostBridgeServer({ orchestrator: orchBin, host: "127.0.0.1", port: 0 });
      const infoBin = await bridgeBin.start();
      bridgeBin.setAdminPin(adminPin);
      try {
        const binRes = await fetch(`http://127.0.0.1:${infoBin.port}/api/bundle/import`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${infoBin.token}`,
            "X-SapBot-Admin-Pin": adminPin,
            "Content-Type": "application/zip",
          },
          body: new Uint8Array(zipBuf),
        });
        assert.equal(binRes.status, 200);
        const binBody = (await binRes.json()) as {
          result: { stagedInactiveRoutines?: number; stagedInactiveMcpServers?: number };
        };
        assert.equal(binBody.result.stagedInactiveRoutines, 1);
        assert.equal(binBody.result.stagedInactiveMcpServers, 1);
        const binAgent = targetBin.db.listAgents()[0];
        assert.ok(binAgent);
        assert.equal(targetBin.db.listRoutines(binAgent.id)[0]?.enabled, false);
        assert.equal(targetBin.db.listMcpServers()[0]?.enabled, false);
      } finally {
        await bridgeBin.stop();
        orchBin.dispose();
        targetBin.db.close();
      }
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      targetJson.db.close();
      targetZip.db.close();
      src.db.close();
    }
  });
});
