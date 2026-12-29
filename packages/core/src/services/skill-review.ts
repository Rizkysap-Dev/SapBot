import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import {
  type ConfirmSkillMergeInput,
  parseSkillFrontmatter,
  type SkillMergePreview,
  type SkillOverlapPair,
  type SkillSummary,
} from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import {
  ARCHIVE_DIRNAME,
  readSkillUsageManifest,
  resolveSkillsDirectoryFromSkillFile,
  SkillCurator,
  snapshotSkillMutation,
} from "./skill-curator.js";

const OVERLAP_THRESHOLD = 55;

interface LoadedSkill {
  summary: SkillSummary;
  slug: string;
  skillsDir: string;
  name: string;
  description: string;
  tags: string[];
  body: string;
  pinned: boolean;
  useCount: number;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/i)
      .map((token) => token.trim())
      .filter((token) => token.length >= 3),
  );
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 && right.size === 0) return 1;
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) intersection += 1;
  }
  return intersection / (left.size + right.size - intersection);
}

function overlapPercent(left: LoadedSkill, right: LoadedSkill): number {
  const nameScore = jaccard(tokenize(left.name), tokenize(right.name));
  const descriptionScore = jaccard(tokenize(left.description), tokenize(right.description));
  const tagScore = jaccard(
    new Set(left.tags.map((tag) => tag.toLowerCase())),
    new Set(right.tags.map((tag) => tag.toLowerCase())),
  );
  const bodyScore = jaccard(tokenize(left.body), tokenize(right.body));
  return Math.round((nameScore * 0.2 + descriptionScore * 0.2 + tagScore * 0.15 + bodyScore * 0.45) * 100);
}

function loadSkill(summary: SkillSummary): LoadedSkill | null {
  if (!summary.path || !existsSync(summary.path)) return null;
  const markdown = readFileSync(summary.path, "utf8");
  const parsed = parseSkillFrontmatter(markdown, summary.name);
  const { skillsDir, slug } = resolveSkillsDirectoryFromSkillFile(summary.path);
  const usage = readSkillUsageManifest(skillsDir).skills[slug];
  return {
    summary,
    slug,
    skillsDir,
    name: parsed.name || summary.name,
    description: parsed.description || summary.description,
    tags: parsed.tags ?? summary.tags ?? [],
    body: parsed.body,
    pinned: Boolean(usage?.pinned),
    useCount: usage?.useCount ?? 0,
  };
}

function uniqueLines(source: string, other: string): string[] {
  const otherLines = new Set(
    other
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  );
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !otherLines.has(line))
    .slice(0, 6);
}

export function listSkillOverlapPairs(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
}): SkillOverlapPair[] {
  const skills = params.workspaceManager
    .listAllSkills(params.db.listAgents().map((agent) => agent.workspacePath))
    .map(loadSkill)
    .filter((skill): skill is LoadedSkill => Boolean(skill));

  const pairs: SkillOverlapPair[] = [];
  for (let i = 0; i < skills.length; i += 1) {
    for (let j = i + 1; j < skills.length; j += 1) {
      const left = skills[i];
      const right = skills[j];
      if (!left || !right) continue;
      const percent = overlapPercent(left, right);
      if (percent < OVERLAP_THRESHOLD) continue;
      pairs.push({
        leftPath: left.summary.path,
        rightPath: right.summary.path,
        leftName: left.name,
        rightName: right.name,
        leftSlug: left.slug,
        rightSlug: right.slug,
        overlapPercent: percent,
        reason: `${percent}% overlap across name, description, tags, and SKILL.md instructions.`,
      });
    }
  }
  return pairs.sort((a, b) => b.overlapPercent - a.overlapPercent);
}

function chooseKeep(left: LoadedSkill, right: LoadedSkill): { keep: LoadedSkill; archive: LoadedSkill } {
  if (left.pinned !== right.pinned) {
    return left.pinned ? { keep: left, archive: right } : { keep: right, archive: left };
  }
  if (left.useCount !== right.useCount) {
    return left.useCount > right.useCount ? { keep: left, archive: right } : { keep: right, archive: left };
  }
  return left.name.localeCompare(right.name) <= 0
    ? { keep: left, archive: right }
    : { keep: right, archive: left };
}

export function previewSkillMerge(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  leftPath: string;
  rightPath: string;
}): SkillMergePreview {
  const skills = params.workspaceManager.listAllSkills(
    params.db.listAgents().map((agent) => agent.workspacePath),
  );
  const leftSummary = skills.find((skill) => skill.path === params.leftPath);
  const rightSummary = skills.find((skill) => skill.path === params.rightPath);
  if (!leftSummary || !rightSummary) {
    throw new Error("Both skills must be installed and readable before previewing a merge.");
  }
  const left = loadSkill(leftSummary);
  const right = loadSkill(rightSummary);
  if (!left || !right) {
    throw new Error("Both skills must be installed and readable before previewing a merge.");
  }

  const { keep, archive } = chooseKeep(left, right);
  const protectedSlugs = new SkillCurator({
    db: params.db,
    workspaceManager: params.workspaceManager,
  }).extractRoutineProtectedSlugs();
  const archiveUsedByRoutine = protectedSlugs.has(archive.slug.toLowerCase());
  const canArchive = !archive.pinned && !archiveUsedByRoutine;
  const blockReason = archive.pinned
    ? "Pinned skills cannot be archived by Skill Review."
    : archiveUsedByRoutine
      ? "Skills referenced by an enabled routine cannot be archived by Skill Review."
      : null;

  return {
    keepPath: keep.summary.path,
    archivePath: archive.summary.path,
    keepName: keep.name,
    archiveName: archive.name,
    overlapPercent: overlapPercent(left, right),
    keepPinned: keep.pinned,
    archivePinned: archive.pinned,
    archiveUsedByRoutine,
    canArchive,
    blockReason,
    diffLines: [
      ...uniqueLines(keep.body, archive.body).map((line) => `keep: ${line}`),
      ...uniqueLines(archive.body, keep.body).map((line) => `archive: ${line}`),
    ],
  };
}

export function confirmSkillMerge(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  input: ConfirmSkillMergeInput;
}): SkillMergePreview {
  if (params.input.confirm !== true) {
    throw new Error("Skill Review requires explicit owner confirmation before archiving a skill.");
  }
  const preview = previewSkillMerge({
    db: params.db,
    workspaceManager: params.workspaceManager,
    leftPath: params.input.keepPath,
    rightPath: params.input.archivePath,
  });
  if (preview.keepPath !== params.input.keepPath || preview.archivePath !== params.input.archivePath) {
    throw new Error("Skill Review preview no longer matches the requested keep/archive pair.");
  }
  if (!preview.canArchive) {
    throw new Error(preview.blockReason ?? "This skill cannot be archived.");
  }

  const { skillsDir, slug } = resolveSkillsDirectoryFromSkillFile(preview.archivePath);
  const activeDir = path.dirname(preview.archivePath);
  const archiveRoot = path.join(skillsDir, ARCHIVE_DIRNAME);
  const archiveDestDir = path.join(archiveRoot, slug);
  mkdirSync(archiveRoot, { recursive: true });
  if (existsSync(archiveDestDir)) {
    rmSync(archiveDestDir, { recursive: true, force: true });
  }
  const beforeContent = existsSync(preview.archivePath) ? readFileSync(preview.archivePath, "utf8") : null;
  renameSync(activeDir, archiveDestDir);
  snapshotSkillMutation({
    skillsDir,
    slug,
    targetPath: preview.archivePath,
    action: "archive",
    beforeContent,
    afterContent: null,
    note: `Archived by Skill Review; kept ${preview.keepName}`,
  });
  return preview;
}
