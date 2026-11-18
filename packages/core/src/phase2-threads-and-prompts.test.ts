import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { PersonalSettingsPatchSchema, ServerSettingsPatchSchema } from "@sapbot/contracts";
import { SapBotDatabase } from "./storage/database.js";

describe("Phase 2 Thread Visibility, Pinning, Sidebar Layout & Prompt Templates", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function openTempDb(): Promise<SapBotDatabase> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-phase2-"));
    tempDirs.push(dir);
    return new SapBotDatabase(path.join(dir, "sapbot.db"));
  }

  it("supports thread hide/unhide and pin/unpin across SQLite persistence", async () => {
    const db = await openTempDb();
    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Phase2 Agent",
        role: "Tester",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Be concise.",
        workspacePath: "/tmp/sapbot-p2",
        permissionMode: "workspace-only",
      });
      assert.equal(defaultThread.isHidden, false);
      assert.equal(defaultThread.isPinned, false);

      const pinned = db.setThreadPinned(defaultThread.id, true);
      assert.equal(pinned.isPinned, true);

      const hidden = db.setThreadHidden(defaultThread.id, true);
      assert.equal(hidden.isHidden, true);

      const listed = db.listThreads(agent.id);
      assert.equal(listed.length, 1);
      assert.equal(listed[0]?.isPinned, true);
      assert.equal(listed[0]?.isHidden, true);

      const restored = db.setThreadHidden(defaultThread.id, false);
      assert.equal(restored.isHidden, false);
    } finally {
      db.close();
    }
  });

  it("seeds built-in slash prompt templates and supports custom template CRUD", async () => {
    const db = await openTempDb();
    try {
      const seeded = db.listPromptTemplates();
      const commands = new Set(seeded.map((tpl) => tpl.command));
      for (const expected of ["summarize", "review", "explain", "fix", "test", "commit"]) {
        assert.equal(commands.has(expected), true, `Expected seeded template /${expected}`);
      }

      const custom = db.createPromptTemplate({
        command: "/Audit-Perf",
        title: "Performance Audit",
        description: "Find hotspots",
        content: "Inspect hot loops and allocations carefully.",
      });
      assert.equal(custom.command, "audit-perf");
      assert.equal(custom.category, "custom");

      const updated = db.updatePromptTemplate({
        id: custom.id,
        title: "Deep Perf Audit",
        content: "Profile CPU and SQLite queries.",
      });
      assert.equal(updated?.title, "Deep Perf Audit");
      assert.equal(updated?.content, "Profile CPU and SQLite queries.");

      assert.equal(db.deletePromptTemplate(custom.id), true);
      assert.equal(
        db.listPromptTemplates().some((tpl) => tpl.id === custom.id),
        false,
      );
    } finally {
      db.close();
    }
  });

  it("persists onboardingCompleted and custom sidebar sections layout", async () => {
    const db = await openTempDb();
    try {
      const initial = db.getPersonalSettings();
      assert.equal(initial.onboardingCompleted, false);

      const { agent } = db.createAgent({
        name: "Section Bot",
        role: "Engineer",
        accent: "emerald",
        providerId: "claude",
        model: "claude-sonnet-4-5",
        systemPrompt: "Help.",
        workspacePath: "/tmp/sapbot-sec",
        permissionMode: "workspace-only",
      });

      const updated = db.updatePersonalSettings({
        onboardingCompleted: true,
        sidebarChatOrder: "alphabetical",
        sidebarLayout: {
          order: ["needs-you", "sec-eng"],
          sections: [{ id: "sec-eng", name: "Engineering" }],
          agentAssignments: { [agent.id]: "sec-eng" },
          collapsedSectionIds: ["needs-you"],
        },
      });
      assert.equal(updated.onboardingCompleted, true);
      assert.equal(updated.sidebarChatOrder, "alphabetical");
      assert.deepEqual(updated.sidebarLayout.order, ["needs-you", "sec-eng"]);
      assert.deepEqual(updated.sidebarLayout.collapsedSectionIds, ["needs-you"]);
      assert.equal(updated.sidebarLayout.sections.length, 1);
      assert.equal(updated.sidebarLayout.agentAssignments[agent.id], "sec-eng");

      const lightPatch = PersonalSettingsPatchSchema.parse({ appearanceMode: "light" });
      assert.deepEqual(lightPatch, { appearanceMode: "light" });
      const afterThemeSwitch = db.updatePersonalSettings(lightPatch);
      assert.equal(afterThemeSwitch.appearanceMode, "light");
      assert.equal(afterThemeSwitch.onboardingCompleted, true);
      assert.equal(afterThemeSwitch.sidebarChatOrder, "alphabetical");

      db.updateServerSettings({ computerName: "Studio Mac", remoteDesktopEnabled: false });
      const serverPatch = ServerSettingsPatchSchema.parse({ timezone: "Asia/Tokyo" });
      assert.deepEqual(serverPatch, { timezone: "Asia/Tokyo" });
      const afterServerPatch = db.updateServerSettings(serverPatch);
      assert.equal(afterServerPatch.timezone, "Asia/Tokyo");
      assert.equal(afterServerPatch.computerName, "Studio Mac");
      assert.equal(afterServerPatch.remoteDesktopEnabled, false);
    } finally {
      db.close();
    }
  });
});
