import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("WorkspaceManager", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  async function setupWorkspace() {
    const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-ws-test-"));
    tempDirs.push(root);
    const manager = new WorkspaceManager(root);
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    return { root, manager, db };
  }

  it("creates isolated agent folder and prevents path traversal", async () => {
    const { manager, db } = await setupWorkspace();
    try {
      const agentDir = manager.ensureAgentWorkspace("Growth Strategist", "12345678-aaaa");
      const files = manager.listFiles(agentDir);
      assert.equal(
        files.some((f) => f.name === ".sapbot" && f.isDirectory),
        true,
      );

      const safe = manager.resolveSafePath(agentDir, "notes.txt");
      assert.equal(safe, path.join(path.dirname(safe), "notes.txt"));

      assert.throws(() => manager.resolveSafePath(agentDir, "../../etc/passwd"), /escapes/i);

      await writeFile(path.join(agentDir, "notes.txt"), "hello world", "utf8");
      const preview = manager.readFilePreview(agentDir, "notes.txt");
      assert.equal(preview.content, "hello world");
      assert.equal(preview.truncated, false);
    } finally {
      db.close();
    }
  });

  it("loads local skills with SKILL.md and folds them into the effective system prompt", async () => {
    const { manager, db } = await setupWorkspace();
    try {
      const agentDir = manager.ensureAgentWorkspace("Builder", "87654321-bbbb");
      const skillDir = path.join(agentDir, ".agents", "skills", "clean-commit");
      await mkdir(skillDir, { recursive: true });
      await writeFile(
        path.join(skillDir, "SKILL.md"),
        `---\nname: clean-commit\ndescription: Format concise conventional commits\n---\nAlways check git diff before committing.`,
        "utf8",
      );

      const { agent } = db.createAgent({
        name: "Builder",
        role: "Senior TS Engineer",
        accent: "sky",
        providerId: "codex",
        model: "gpt-5.4",
        workspacePath: agentDir,
        systemPrompt: "Prefer zero unnecessary dependencies.",
        permissionMode: "workspace-only",
      });
      const mem = db.createMemory({
        agentId: agent.id,
        content: "Workspace uses Bun + Biome.",
        tags: [],
      });

      const skills = manager.listSkills(agentDir);
      assert.equal(skills.length, 1);
      assert.equal(skills[0]?.name, "clean-commit");

      const prompt = manager.buildEffectiveSystemPrompt(agent, [mem], skills);
      assert.match(prompt, /Senior TS Engineer/);
      assert.match(prompt, /Prefer zero unnecessary dependencies/);
      assert.match(prompt, /Workspace uses Bun \+ Biome/);
      assert.match(prompt, /clean-commit/);
      assert.match(prompt, /brief 1-2 sentence plan/i);

      const concisePrompt = manager.buildEffectiveSystemPrompt(
        { ...agent, quickAcknowledgement: false },
        [mem],
        skills,
      );
      assert.doesNotMatch(concisePrompt, /brief 1-2 sentence plan/i);
    } finally {
      db.close();
    }
  });
});
