import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { setSkillPinned } from "./services/skill-curator.js";
import { confirmSkillMerge, listSkillOverlapPairs, previewSkillMerge } from "./services/skill-review.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function writeSkill(root: string, slug: string, name: string, body: string): string {
  const dir = path.join(root, slug);
  mkdirSync(dir, { recursive: true });
  const skillPath = path.join(dir, "SKILL.md");
  writeFileSync(
    skillPath,
    `---\nname: ${name}\ndescription: ${name} helper\ntags: [ops, release]\n---\n${body}\n`,
  );
  return skillPath;
}

describe("Skill Review overlap detection and owner-confirmed archive", () => {
  it("detects overlapping skills, previews keep/archive, and archives only after confirmation", () => {
    const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-skill-review-")));
    tempDirs.push(dir);
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    try {
      const leftPath = writeSkill(
        ws.sharedSkillsRoot,
        "release-notes",
        "Release Notes",
        "Write release notes from merged pull requests and changelog entries.",
      );
      const rightPath = writeSkill(
        ws.sharedSkillsRoot,
        "release-notes-copy",
        "Release Notes Copy",
        "Write release notes from merged pull requests and changelog entries.",
      );
      writeSkill(ws.sharedSkillsRoot, "calendar-brief", "Calendar Brief", "Summarize today's meetings.");

      const pairs = listSkillOverlapPairs({ db, workspaceManager: ws });
      assert.equal(pairs.length, 1);
      assert.ok(pairs[0] && pairs[0].overlapPercent >= 55);

      const preview = previewSkillMerge({
        db,
        workspaceManager: ws,
        leftPath,
        rightPath,
      });
      assert.equal(preview.canArchive, true);
      const archived = confirmSkillMerge({
        db,
        workspaceManager: ws,
        input: {
          keepPath: preview.keepPath,
          archivePath: preview.archivePath,
          confirm: true,
        },
      });
      assert.equal(archived.archivePath, preview.archivePath);
      assert.equal(existsSync(preview.archivePath), false);
      assert.equal(existsSync(preview.keepPath), true);
    } finally {
      db.close();
    }
  });

  it("refuses to archive a pinned overlapping skill", () => {
    const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-skill-review-pin-")));
    tempDirs.push(dir);
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    try {
      const leftPath = writeSkill(
        ws.sharedSkillsRoot,
        "ops-playbook",
        "Ops Playbook",
        "Follow the incident response checklist and write a short summary.",
      );
      const rightPath = writeSkill(
        ws.sharedSkillsRoot,
        "ops-playbook-copy",
        "Ops Playbook Copy",
        "Follow the incident response checklist and write a short summary.",
      );
      setSkillPinned(ws.sharedSkillsRoot, "ops-playbook", true);
      setSkillPinned(ws.sharedSkillsRoot, "ops-playbook-copy", true);

      const preview = previewSkillMerge({
        db,
        workspaceManager: ws,
        leftPath,
        rightPath,
      });
      assert.equal(preview.canArchive, false);
      assert.match(preview.blockReason ?? "", /Pinned/);
      assert.throws(
        () =>
          confirmSkillMerge({
            db,
            workspaceManager: ws,
            input: { keepPath: preview.keepPath, archivePath: preview.archivePath, confirm: true },
          }),
        /Pinned/,
      );
    } finally {
      db.close();
    }
  });
});
