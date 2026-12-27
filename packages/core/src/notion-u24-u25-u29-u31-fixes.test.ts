import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { NotificationPreferencesSchema } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { reindexKnowledgeBase } from "./services/knowledge-rag-service.js";
import {
  getHourInTimeZone,
  isWithinDndWindow,
  resolveEffectiveDndTimeZone,
} from "./services/notification-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { createLibraryAndSiteTools } from "./tools/builtin-library-tools.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Notion Audit Core Fixes — U29 (DND Timezone), U30 (reasoningEffort), U31 (workspacePath), U25 (Skill Bundle), U24 (Office RAG)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("U29: evaluates DND quiet hours in any user's IANA timezone (Asia/Jakarta, America/New_York, Europe/London) independent of UTC server clock", () => {
    const prefs = NotificationPreferencesSchema.parse({
      dndEnabled: true,
      dndStartHour: 23,
      dndEndHour: 7,
    });

    // 2026-12-27T15:59:00Z = 22:59 WIB (outside 23:00-07:00)
    assert.equal(getHourInTimeZone(new Date("2026-12-27T15:59:00Z"), "Asia/Jakarta"), 22);
    assert.equal(isWithinDndWindow(prefs, new Date("2026-12-27T15:59:00Z"), "Asia/Jakarta"), false);

    // 2026-12-27T16:00:00Z = 23:00 WIB (inside 23:00-07:00)
    assert.equal(isWithinDndWindow(prefs, new Date("2026-12-27T16:00:00Z"), "Asia/Jakarta"), true);

    // 2026-12-27T23:59:00Z = 06:59 WIB (inside)
    assert.equal(isWithinDndWindow(prefs, new Date("2026-12-27T23:59:00Z"), "Asia/Jakarta"), true);

    // 2026-12-28T00:00:00Z = 07:00 WIB (outside) & 01:00Z = 08:00 WIB Daily Brief (outside!)
    assert.equal(isWithinDndWindow(prefs, new Date("2026-12-28T00:00:00Z"), "Asia/Jakarta"), false);
    assert.equal(isWithinDndWindow(prefs, new Date("2026-12-28T01:00:00Z"), "Asia/Jakarta"), false);

    // Works equally for users in America/New_York (EST = UTC-5 in Dec)
    // 2026-12-28T04:00:00Z = 23:00 New York (inside DND!)
    assert.equal(isWithinDndWindow(prefs, new Date("2026-12-28T04:00:00Z"), "America/New_York"), true);
    // 2026-12-28T13:00:00Z = 08:00 New York (outside DND!)
    assert.equal(isWithinDndWindow(prefs, new Date("2026-12-28T13:00:00Z"), "America/New_York"), false);

    // Explicit prefs.dndTimezone overrides fallback ServerSettings.timezone
    const overridePrefs = NotificationPreferencesSchema.parse({
      dndEnabled: true,
      dndStartHour: 23,
      dndEndHour: 7,
      dndTimezone: "Asia/Tokyo",
    });
    assert.equal(resolveEffectiveDndTimeZone(overridePrefs, "America/New_York"), "Asia/Tokyo");
    // 2026-12-27T14:30:00Z = 23:30 JST (inside)
    assert.equal(
      isWithinDndWindow(overridePrefs, new Date("2026-12-27T14:30:00Z"), "America/New_York"),
      true,
    );
  });

  it("U30 & U31: preserves reasoningEffort on createAgent, expands ~/ workspace paths, and rejects ambiguous relative paths", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-u30-u31-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    // U30: reasoningEffort "high" persists through createAgent and reload
    const highAgent = orchestrator.createAgent({
      name: "DeepReasoner",
      role: "Architect",
      accent: "violet",
      providerId: "openai",
      model: "gpt-4o",
      reasoningEffort: "high",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    assert.equal(highAgent.reasoningEffort, "high");
    assert.equal(db.getAgent(highAgent.id)?.reasoningEffort, "high");

    // Without reasoningEffort still uses default "medium"
    const defaultAgent = orchestrator.createAgent({
      name: "DefaultReasoner",
      role: "Helper",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    assert.equal(defaultAgent.reasoningEffort, "medium");

    // U31: relative manual workspacePath is rejected cleanly instead of silently redirected
    assert.throws(
      () => workspaceManager.ensureAgentWorkspace("RelAgent", "agent-rel-1", "relative/folder"),
      /absolute path or start with ~\//i,
    );

    // U31: tilde path ~/... expands to homedir() instead of silently creating ~/SapBot/Agents/...
    const tildeTestFolder = `.sapbot-u31-test-${Date.now()}`;
    const expectedAbs = path.join(os.homedir(), tildeTestFolder);
    cleanups.push(() => rm(expectedAbs, { recursive: true, force: true }));
    const resolvedTilde = workspaceManager.ensureAgentWorkspace(
      "TildeAgent",
      "agent-tilde-1",
      `~/${tildeTestFolder}`,
    );
    assert.equal(resolvedTilde, expectedAbs);
    assert.equal(existsSync(expectedAbs), true);

    // U31: bare "~" (homedir root itself) is still blocked by unsafe root guard
    assert.throws(
      () => workspaceManager.ensureAgentWorkspace("RootAgent", "agent-root-1", "~"),
      /unsafe system\/home root/i,
    );
  });

  it("U25: install_local_skill copies full skill package (SKILL.md + scripts/ + references/) and skips symlinks", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-u25-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    const agent = orchestrator.createAgent({
      name: "SkillBundleAgent",
      role: "Engineer",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    // Create a multi-file shared skill package with scripts/, references/, and an out-of-tree symlink
    const srcSkillDir = path.join(workspaceManager.sharedSkillsRoot, "demo-kit");
    mkdirSync(path.join(srcSkillDir, "scripts"), { recursive: true });
    mkdirSync(path.join(srcSkillDir, "references"), { recursive: true });
    writeFileSync(
      path.join(srcSkillDir, "SKILL.md"),
      "---\nname: demo-kit\ndescription: Demo multi-file skill\n---\nUse scripts/check.js and references/guide.md.\n",
      "utf8",
    );
    writeFileSync(path.join(srcSkillDir, "scripts", "check.js"), "console.log('ok');\n", "utf8");
    writeFileSync(path.join(srcSkillDir, "references", "guide.md"), "# Guide\nSafe docs.\n", "utf8");
    const outsideSecret = path.join(dir, "outside.txt");
    writeFileSync(outsideSecret, "secret", "utf8");
    symlinkSync(outsideSecret, path.join(srcSkillDir, "escape.txt"));

    const tools = createLibraryAndSiteTools({
      db,
      workspaceManager,
      onEmit: () => {},
      requestInteraction: async () => ({ approved: true }),
      getServerSettings: () => db.getServerSettings(),
    } as unknown as Parameters<typeof createLibraryAndSiteTools>[0]);
    const installTool = tools.find((t) => t.name === "install_local_skill");
    assert.ok(installTool);

    const rawResult = await installTool.execute(
      { nameOrSlug: "demo-kit", targetScope: "agent" },
      {
        agent,
        threadId: "t-1",
        messageId: "m-1",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      },
    );
    const parsed = JSON.parse(rawResult) as {
      ok: boolean;
      copiedFiles: string[];
      skippedSymlinks?: string[];
    };
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.copiedFiles, ["SKILL.md", "references/guide.md", "scripts/check.js"]);
    assert.deepEqual(parsed.skippedSymlinks, ["escape.txt"]);

    const destSkillDir = path.join(agent.workspacePath, ".sapbot", "skills", "demo-kit");
    assert.equal(
      readFileSync(path.join(destSkillDir, "scripts", "check.js"), "utf8"),
      "console.log('ok');\n",
    );
    assert.equal(existsSync(path.join(destSkillDir, "escape.txt")), false);
  });

  it("U24: reindexKnowledgeBase reports skipped Office documents (.docx/.xlsx/.pptx) by extension", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-u24-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    cleanups.push(() => db.close());

    writeFileSync(path.join(workspaceManager.sharedRoot, "roadmap.md"), "# Roadmap\nLaunch Q1.\n", "utf8");
    writeFileSync(path.join(workspaceManager.sharedRoot, "budget.xlsx"), "binary-xlsx-stub", "utf8");
    writeFileSync(path.join(workspaceManager.sharedRoot, "spec.docx"), "binary-docx-stub", "utf8");
    writeFileSync(path.join(workspaceManager.sharedRoot, "deck.pptx"), "binary-pptx-stub", "utf8");

    const res = await reindexKnowledgeBase({ db, workspaceManager, force: true });
    assert.equal(res.indexedFiles, 1);
    assert.equal(res.skippedUnsupportedCount, 3);
    assert.deepEqual(res.skippedUnsupportedByExt, { ".xlsx": 1, ".docx": 1, ".pptx": 1 });
    assert.ok(res.warnings.some((w) => /Skipped 3 Office\/rich-document file/i.test(w)));
  });
});
