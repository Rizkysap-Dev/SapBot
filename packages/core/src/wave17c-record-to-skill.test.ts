import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { BrowserActionInput, BrowserRecordedAction } from "@sapbot/contracts";
import {
  applyRecordedSkillRepairPatch,
  HostBridgeServer,
  parseRecordedBrowserPlaybook,
  runRecordedBrowserSkill,
  SapBotDatabase,
  SapBotOrchestrator,
  saveRecordedBrowserSkill,
} from "./index.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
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

describe("Wave 17C — Record-to-Skill (Deterministic Browser Skills + Checkpoints + Auto-Repair)", () => {
  it("compiles recorded actions into parameterized SKILL.md + playbook.json + script.pw.ts and replays with 0 LLM tokens", async () => {
    const dataDir = createTempDir("sapbot-wave17c-");
    const workspaceManager = new WorkspaceManager(dataDir);

    const actions: BrowserRecordedAction[] = [
      {
        id: "rec-1",
        timestamp: "2026-12-20T10:00:00.000Z",
        kind: "navigate",
        selector: null,
        url: "https://labs.google/fx/tools/flow",
        value: null,
      },
      {
        id: "rec-2",
        timestamp: "2026-12-20T10:00:01.000Z",
        kind: "type",
        selector: 'textarea[aria-label="Prompt"]',
        fallbackSelectors: ["#prompt-box"],
        label: "Prompt",
        url: "https://labs.google/fx/tools/flow",
        value: "Cinematic 9:16 kitchen rack shot",
      },
      {
        id: "rec-3",
        timestamp: "2026-12-20T10:00:02.000Z",
        kind: "type",
        selector: 'input[type="password"]',
        label: "API Passcode",
        url: "https://labs.google/fx/tools/flow",
        value: "•••",
      },
      {
        id: "rec-4",
        timestamp: "2026-12-20T10:00:03.000Z",
        kind: "click",
        selector: 'button[data-testid="generate-btn"]',
        fallbackSelectors: ['button[aria-label="Generate"]'],
        label: "Generate",
        url: "https://labs.google/fx/tools/flow",
        value: null,
      },
    ];

    const saved = saveRecordedBrowserSkill({
      input: {
        slug: "google-flow-generate",
        name: "Google Flow Generate",
        actions,
      },
      workspaceManager,
      agentWorkspaceById: () => null,
      allAgentWorkspaces: [],
    });

    assert.equal(saved.detail.slug, "google-flow-generate");
    assert.equal(existsSync(saved.detail.path), true);
    assert.equal(existsSync(saved.playbookJsonPath), true);
    assert.equal(existsSync(saved.playwrightScriptPath), true);
    assert.equal(saved.playbook.parameters.length, 2);
    assert.equal(saved.playbook.parameters[0]?.key, "prompt");
    assert.equal(saved.playbook.parameters[0]?.defaultValue, "Cinematic 9:16 kitchen rack shot");
    assert.equal(saved.playbook.parameters[1]?.sensitive, true);
    assert.equal(saved.playbook.parameters[1]?.defaultValue, "");

    const parsed = parseRecordedBrowserPlaybook(readFileSync(saved.detail.path, "utf8"));
    assert.equal(parsed?.steps.length, 4);

    // Replay with custom runtime variable override
    const calls: BrowserActionInput[] = [];
    const replay = await runRecordedBrowserSkill({
      input: {
        skillPath: saved.detail.path,
        variables: { prompt: "ECOCO 360 rotating rack studio closeup", api_passcode: "runtime-secret" },
        resumeFromStep: 0,
        autoRepair: true,
        autoApplyRepair: false,
      },
      workspaceManager,
      agentWorkspaceById: () => null,
      allAgentWorkspaces: [],
      executeBrowserAction: async (input) => {
        calls.push(input);
        return { ok: true };
      },
    });

    assert.equal(replay.ok, true);
    assert.equal(replay.llmTokensUsed, 0);
    assert.equal(replay.completedSteps, 4);
    assert.equal(replay.repairedPatches.length, 0);
    assert.equal(calls[0]?.action, "navigate");
    assert.equal(calls[1]?.action, "type");
    assert.equal(calls[1]?.text, "ECOCO 360 rotating rack studio closeup");
    assert.equal(calls[2]?.text, "runtime-secret");
    assert.equal(calls[3]?.action, "click");
  });

  it("supports per-step checkpoint resume and 3-tier DOM Auto-Repair with patch application to SKILL.md", async () => {
    const dataDir = createTempDir("sapbot-wave17c-repair-");
    const workspaceManager = new WorkspaceManager(dataDir);

    const saved = saveRecordedBrowserSkill({
      input: {
        slug: "gemini-image-render",
        actions: [
          {
            id: "s1",
            timestamp: "2026-12-20T10:00:00.000Z",
            kind: "navigate",
            selector: null,
            url: "https://gemini.google.com/app",
            value: null,
          },
          {
            id: "s2",
            timestamp: "2026-12-20T10:00:01.000Z",
            kind: "click",
            selector: "#old-create-btn",
            fallbackSelectors: [],
            label: "Create Image",
            url: "https://gemini.google.com/app",
            value: null,
          },
          {
            id: "s3",
            timestamp: "2026-12-20T10:00:02.000Z",
            kind: "click",
            selector: "#old-download-btn",
            fallbackSelectors: ['button[aria-label="Download PNG"]'],
            label: "Download PNG",
            url: "https://gemini.google.com/app",
            value: null,
          },
        ],
      },
      workspaceManager,
      agentWorkspaceById: () => null,
      allAgentWorkspaces: [],
    });

    // 1. Simulate failure with autoRepair=false at step 1 -> checkpoint resume from step 1
    const failedRun = await runRecordedBrowserSkill({
      input: {
        skillPath: saved.detail.path,
        variables: {},
        resumeFromStep: 0,
        autoRepair: false,
        autoApplyRepair: false,
      },
      workspaceManager,
      agentWorkspaceById: () => null,
      allAgentWorkspaces: [],
      executeBrowserAction: async (input) => {
        if (input.action === "click" && input.selector === "#old-create-btn") {
          return { ok: false, error: "Element not found: #old-create-btn" };
        }
        return { ok: true };
      },
    });

    assert.equal(failedRun.ok, false);
    assert.equal(failedRun.failedAtStep, 1);
    assert.equal(failedRun.resumeFromStep, 1);

    // 2. Resume from step 1 with autoRepair=true:
    //    - step 1 (#old-create-btn) recovers via Tier 3 DOM snapshot Auto-Repair -> button[data-testid="create-image-v2"]
    //    - step 2 (#old-download-btn) recovers via Tier 2 fallback selector -> button[aria-label="Download PNG"]
    const executedActions: BrowserActionInput[] = [];
    const repairedRun = await runRecordedBrowserSkill({
      input: {
        skillPath: saved.detail.path,
        variables: {},
        resumeFromStep: failedRun.resumeFromStep,
        autoRepair: true,
        autoApplyRepair: false,
      },
      workspaceManager,
      agentWorkspaceById: () => null,
      allAgentWorkspaces: [],
      executeBrowserAction: async (input) => {
        executedActions.push(input);
        if (input.action === "snapshot") {
          return {
            ok: true,
            elements: [
              { index: 1, tag: "button", text: "Settings", selector: "#settings-btn" },
              {
                index: 2,
                tag: "button",
                text: "Create Image",
                selector: 'button[data-testid="create-image-v2"]',
              },
            ],
          };
        }
        if (input.action === "click" && input.selector === "#old-create-btn") {
          return { ok: false, error: "Selector not found" };
        }
        if (input.action === "click" && input.selector === "#old-download-btn") {
          return { ok: false, error: "Selector not found" };
        }
        return { ok: true };
      },
    });

    assert.equal(repairedRun.ok, true);
    assert.equal(repairedRun.stepLogs[0]?.status, "skipped");
    assert.equal(
      executedActions.some((a) => a.action === "navigate"),
      false,
    );
    assert.equal(repairedRun.repairedPatches.length, 2);
    assert.equal(repairedRun.repairedPatches[0]?.strategy, "dom_heuristic");
    assert.equal(repairedRun.repairedPatches[0]?.newSelector, 'button[data-testid="create-image-v2"]');
    assert.equal(repairedRun.repairedPatches[1]?.strategy, "fallback_selector");
    assert.equal(repairedRun.repairedPatches[1]?.newSelector, 'button[aria-label="Download PNG"]');
    const suggestedPlaybook = parseRecordedBrowserPlaybook(repairedRun.suggestedPatchedSkillContent ?? "");
    assert.equal(suggestedPlaybook?.steps[1]?.selector, 'button[data-testid="create-image-v2"]');
    assert.equal(suggestedPlaybook?.steps[2]?.selector, 'button[aria-label="Download PNG"]');

    // 3. Apply the auto-repair patches directly to SKILL.md and verify subsequent run passes with 0 repairs
    const patchedDetail = applyRecordedSkillRepairPatch({
      input: {
        skillPath: saved.detail.path,
        patches: repairedRun.repairedPatches,
      },
      workspaceManager,
      agentWorkspaceById: () => null,
      allAgentWorkspaces: [],
    });
    assert.ok(patchedDetail.revisions.length >= 2);

    const cleanRun = await runRecordedBrowserSkill({
      input: {
        skillPath: saved.detail.path,
        variables: {},
        resumeFromStep: 0,
        autoRepair: true,
        autoApplyRepair: false,
      },
      workspaceManager,
      agentWorkspaceById: () => null,
      allAgentWorkspaces: [],
      executeBrowserAction: async (input) => {
        if (input.selector === "#old-create-btn" || input.selector === "#old-download-btn") {
          return { ok: false, error: "Old selectors should no longer be primary!" };
        }
        return { ok: true };
      },
    });
    assert.equal(cleanRun.ok, true);
    assert.equal(cleanRun.repairedPatches.length, 0);
    assert.equal(
      cleanRun.stepLogs.every((l) => l.status === "ok"),
      true,
    );
  });

  it("exposes /api/skills/studio/record-to-skill, run-recorded, and apply-repair with Admin PIN enforcement", async () => {
    const dataDir = createTempDir("sapbot-wave17c-http-");
    const db = new SapBotDatabase(path.join(dataDir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dataDir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    orchestrator.setBrowserActionHandler(async (input) => {
      if (input.action === "click" && input.selector === "#broken") {
        return { ok: false, error: "Missing #broken" };
      }
      if (input.action === "snapshot") {
        return {
          ok: true,
          elements: [{ index: 1, tag: "button", text: "Publish", selector: "#publish-v2" }],
        };
      }
      return { ok: true };
    });

    const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    server.setAdminPin("123456");
    const started = await server.start();
    const baseUrl = `http://127.0.0.1:${started.port}`;
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${started.token}`,
    };
    const adminHeaders = {
      ...authHeaders,
      "X-SapBot-Admin-Pin": "123456",
    };

    try {
      // Missing Admin PIN must be rejected
      const denied = await fetch(`${baseUrl}/api/skills/studio/record-to-skill`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          slug: "http-recorded-flow",
          actions: [
            {
              id: "1",
              timestamp: "2026-12-20T10:00:00.000Z",
              kind: "click",
              selector: "#broken",
              label: "Publish",
              url: "https://example.com",
              value: null,
            },
          ],
        }),
      });
      assert.equal(denied.status, 403);

      // Save recorded skill with Admin PIN
      const saveRes = await fetch(`${baseUrl}/api/skills/studio/record-to-skill`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          slug: "http-recorded-flow",
          actions: [
            {
              id: "1",
              timestamp: "2026-12-20T10:00:00.000Z",
              kind: "click",
              selector: "#broken",
              label: "Publish",
              url: "https://example.com",
              value: null,
            },
          ],
        }),
      });
      assert.equal(saveRes.status, 201);
      const savedBody = (await saveRes.json()) as { result: { detail: { path: string } } };
      const skillPath = savedBody.result.detail.path;

      // Run recorded skill -> triggers Auto-Repair #broken -> #publish-v2
      const runRes = await fetch(`${baseUrl}/api/skills/studio/run-recorded`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ skillPath, variables: {}, autoRepair: true }),
      });
      assert.equal(runRes.status, 200);
      const runBody = (await runRes.json()) as {
        result: {
          ok: boolean;
          repairedPatches: Array<{
            stepIndex: number;
            oldSelector: string;
            newSelector: string;
            matchedLabel: string | null;
            strategy: string;
            confidence: number;
          }>;
        };
      };
      assert.equal(runBody.result.ok, true);
      assert.equal(runBody.result.repairedPatches.length, 1);
      assert.equal(runBody.result.repairedPatches[0]?.newSelector, "#publish-v2");

      // Apply repair patch via HTTP
      const patchRes = await fetch(`${baseUrl}/api/skills/studio/apply-repair`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          skillPath,
          patches: runBody.result.repairedPatches,
        }),
      });
      assert.equal(patchRes.status, 200);
      const patchBody = (await patchRes.json()) as { detail: { content: string } };
      assert.ok(patchBody.detail.content.includes("#publish-v2"));
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
    }
  });
});
