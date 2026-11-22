import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotDatabase } from "./storage/database.js";
import { selectRelevantSkillsAndPreload, WorkspaceManager } from "./workspace/workspace-manager.js";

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

  it("auto-preloads high-confidence matching skills without wasting tokens on casual prompts and caps large catalogs", async () => {
    const { manager, db } = await setupWorkspace();
    try {
      const agentDir = manager.ensureAgentWorkspace("Skill Router", "99887766-cccc");
      const commitSkillDir = path.join(agentDir, ".sapbot", "skills", "clean-commit");
      const deploySkillDir = path.join(agentDir, ".sapbot", "skills", "docker-deploy");
      await mkdir(commitSkillDir, { recursive: true });
      await mkdir(deploySkillDir, { recursive: true });

      await writeFile(
        path.join(commitSkillDir, "SKILL.md"),
        `---\nname: clean-commit\ndescription: Format concise conventional git commits and review staged diffs\n---\nAlways inspect staged git diff before writing a conventional commit message.`,
        "utf8",
      );
      await writeFile(
        path.join(deploySkillDir, "SKILL.md"),
        `---\nname: docker-deploy\ndescription: Deploy Docker containers and Caddy reverse proxy to Linux VPS\n---\n${"Verify healthcheck before restarting containers. ".repeat(30)}`,
        "utf8",
      );

      const { agent } = db.createAgent({
        name: "Router",
        role: "Engineer",
        accent: "emerald",
        providerId: "claude",
        model: "claude-sonnet-5-5",
        workspacePath: agentDir,
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const skills = manager.listSkills(agentDir);

      // 1. Casual Indonesian greeting -> 0 skills preloaded (no extra tokens), catalog kept intact
      const casualPrompt = manager.buildEffectiveSystemPrompt(agent, [], skills, {
        activePrompt: "Halo apa kabar, tolong cek sebentar ya",
      });
      assert.doesNotMatch(casualPrompt, /Auto-Activated Skills/);
      assert.doesNotMatch(casualPrompt, /Always inspect staged git diff/);
      assert.match(casualPrompt, /Available Skills/);

      // 2. Natural request without naming "clean-commit" -> auto-preloads clean-commit instructions cleanly
      const commitPrompt = manager.buildEffectiveSystemPrompt(agent, [], skills, {
        activePrompt: "Tolong rapikan git commit perubahan ini dengan format conventional",
      });
      assert.match(commitPrompt, /Auto-Activated Skills/);
      assert.match(commitPrompt, /### clean-commit/);
      assert.match(commitPrompt, /Always inspect staged git diff/);
      assert.doesNotMatch(commitPrompt, /Verify healthcheck before restarting containers/);

      // 3. Large catalog (20 skills) -> caps catalog and obeys preloadBudgetChars truncation
      const manySkills = Array.from({ length: 20 }, (_, i) => ({
        name: i === 18 ? "vps-docker-ops" : `helper-skill-${i}`,
        description: i === 18 ? "Deploy Docker containers on VPS" : `Unrelated helper number ${i}`,
        path: i === 18 ? path.join(deploySkillDir, "SKILL.md") : `/tmp/missing-${i}/SKILL.md`,
        scope: "shared" as const,
      }));
      const routed = selectRelevantSkillsAndPreload(manySkills, "Tolong bantu deploy docker ke vps", {
        maxCatalogSkills: 10,
        preloadBudgetChars: 420,
      });
      assert.equal(routed.preloadedSkills.length, 1);
      assert.equal(routed.preloadedSkills[0]?.skill.name, "vps-docker-ops");
      assert.ok((routed.preloadedSkills[0]?.content.length ?? 0) <= 440);
      assert.match(routed.preloadedSkills[0]?.content ?? "", /truncated/);
      assert.equal(routed.catalogSkills.length, 10);
      assert.equal(routed.hiddenCatalogCount, 9);
    } finally {
      db.close();
    }
  });
});
