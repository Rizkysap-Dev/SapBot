import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  parseSkillFrontmatter,
  type RollbackSkillRevisionInput,
  type SaveSkillStudioInput,
  type SkillBundledFile,
  type SkillStudioDetail,
  type TestSkillStudioInput,
  type TestSkillStudioResult,
} from "@sapbot/contracts";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import {
  ARCHIVE_DIRNAME,
  computeSkillEffectivenessRate,
  listSkillRevisionHistory,
  readSkillUsageManifest,
  resolveSkillMaturity,
  resolveSkillOrigin,
  resolveSkillsDirectoryFromSkillFile,
  restoreArchivedSkill,
  rollbackSkillMutation,
  scanSkillSecurityRisks,
  setSkillPinned,
  snapshotSkillMutation,
} from "./skill-curator.js";

function listBundledSkillFiles(skillDir: string): SkillBundledFile[] {
  if (!existsSync(skillDir)) return [];
  const results: SkillBundledFile[] = [];
  const walk = (dir: string, prefix: string, depth: number) => {
    if (depth > 3 || results.length >= 60) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel, depth + 1);
      } else if (entry.isFile() && rel !== "SKILL.md") {
        try {
          const st = statSync(full);
          results.push({ relativePath: rel, sizeBytes: st.size });
        } catch {
          // Ignore unreadable sibling file
        }
      }
    }
  };
  try {
    walk(skillDir, "", 0);
  } catch {
    return [];
  }
  return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

function assertAuthorizedSkillFilePath(
  rawPath: string,
  workspaceManager: WorkspaceManager,
  agentWorkspaces: readonly string[],
  options?: { allowPluginReadOnly?: boolean; pluginPaths?: readonly string[] },
): {
  resolvedPath: string;
  skillsDir: string;
  slug: string;
  scope: "shared" | "agent";
  readOnly: boolean;
} {
  const resolvedPath = path.resolve(rawPath);
  if (path.basename(resolvedPath) !== "SKILL.md") {
    throw new Error("Skill Studio only operates on SKILL.md files.");
  }
  const allowedRoots: Array<{ dir: string; scope: "shared" | "agent" }> = [
    { dir: path.resolve(workspaceManager.sharedSkillsRoot), scope: "shared" },
    ...agentWorkspaces.flatMap((ws) => [
      { dir: path.resolve(ws, ".sapbot", "skills"), scope: "agent" as const },
      { dir: path.resolve(ws, ".agents", "skills"), scope: "agent" as const },
      { dir: path.resolve(ws, ".claude", "skills"), scope: "agent" as const },
    ]),
  ];

  const matched = allowedRoots.find((root) => {
    const rel = path.relative(root.dir, resolvedPath);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  });
  if (!matched) {
    if (options?.allowPluginReadOnly && options.pluginPaths?.length) {
      const matchedPlugin = options.pluginPaths.some((p) => {
        const candidate = path.resolve(p);
        const target = candidate.endsWith("SKILL.md") ? candidate : path.join(candidate, "SKILL.md");
        return target === resolvedPath;
      });
      if (matchedPlugin) {
        const parsedLoc = resolveSkillsDirectoryFromSkillFile(resolvedPath);
        return {
          resolvedPath,
          skillsDir: parsedLoc.skillsDir,
          slug: parsedLoc.slug,
          scope: "shared",
          readOnly: true,
        };
      }
    }
    throw new Error("Skill path is outside managed SapBot skill directories.");
  }
  const parsedLoc = resolveSkillsDirectoryFromSkillFile(resolvedPath);
  const skillsDir =
    path.basename(parsedLoc.skillsDir) === ARCHIVE_DIRNAME
      ? path.dirname(parsedLoc.skillsDir)
      : parsedLoc.skillsDir;
  const activePath = path.join(skillsDir, parsedLoc.slug, "SKILL.md");
  return {
    resolvedPath: activePath,
    skillsDir,
    slug: parsedLoc.slug,
    scope: matched.scope,
    readOnly: false,
  };
}

function mapSecurityFindings(scan: ReturnType<typeof scanSkillSecurityRisks>) {
  return scan.findings.map((f) => ({
    id: f.rule,
    severity: (f.severity === "dangerous" ? "high" : "medium") as "high" | "medium",
    message: f.detail,
  }));
}

/** Reads complete Skill Studio metadata, security findings, and revision ledger for a skill file. */
export function getSkillStudioDetail(params: {
  skillPath: string;
  workspaceManager: WorkspaceManager;
  agentWorkspaces: readonly string[];
  pluginSkillPaths?: readonly string[];
}): SkillStudioDetail {
  const { resolvedPath, skillsDir, slug, scope, readOnly } = assertAuthorizedSkillFilePath(
    params.skillPath,
    params.workspaceManager,
    params.agentWorkspaces,
    { allowPluginReadOnly: true, pluginPaths: params.pluginSkillPaths },
  );
  const archivedPath = path.join(skillsDir, ARCHIVE_DIRNAME, slug, "SKILL.md");
  const isArchived = !readOnly && !existsSync(resolvedPath) && existsSync(archivedPath);
  const activeFile = existsSync(resolvedPath) ? resolvedPath : isArchived ? archivedPath : null;
  if (!activeFile) {
    throw new Error(`Skill file not found: ${resolvedPath}`);
  }
  const content = readFileSync(activeFile, "utf8");
  const parsed = parseSkillFrontmatter(content, slug);
  const scan = scanSkillSecurityRisks(content);
  const manifest = readSkillUsageManifest(skillsDir);
  const usage = manifest.skills[slug];
  const revisions = readOnly ? [] : listSkillRevisionHistory(skillsDir, slug);
  const bundledFiles = listBundledSkillFiles(path.dirname(activeFile));

  return {
    slug,
    name: parsed.name || slug,
    description: parsed.description || "",
    path: resolvedPath,
    scope,
    content,
    pinned: Boolean(usage?.pinned),
    origin: resolveSkillOrigin(slug, usage),
    maturity: resolveSkillMaturity(slug, usage),
    useCount: usage?.useCount ?? 0,
    successCount: usage?.successCount ?? 0,
    failCount: usage?.failCount ?? 0,
    avgTokensPerTurn: usage?.avgTokensPerTurn ?? 0,
    effectivenessRate: computeSkillEffectivenessRate(usage),
    lastUsedAt: usage?.lastUsedAt ?? null,
    archived: isArchived,
    readOnly,
    bundledFiles,
    securityPassed: scan.verdict !== "dangerous",
    securityFindings: mapSecurityFindings(scan),
    revisions: revisions.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      action: r.action,
      slug: r.slug,
      targetPath: r.targetPath,
      beforeSha256: r.beforeSha256,
      afterSha256: r.afterSha256,
      ...(r.note ? { note: r.note } : {}),
      beforePreview: r.beforePreview,
      afterPreview: r.afterPreview,
    })),
  };
}

/** Saves edits to an existing or new SKILL.md while recording an atomic rollback snapshot. */
export function saveSkillStudioContent(params: {
  input: SaveSkillStudioInput;
  workspaceManager: WorkspaceManager;
  agentWorkspaceById: (agentId: string) => string | null;
  allAgentWorkspaces: readonly string[];
}): SkillStudioDetail {
  let targetPath = params.input.skillPath?.trim() ?? "";
  if (!targetPath) {
    const rawSlug = (params.input.slug ?? "custom-skill")
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    if (!rawSlug) throw new Error("A valid skill slug is required.");
    const agentWs = params.input.agentId ? params.agentWorkspaceById(params.input.agentId) : null;
    const baseSkillsDir = agentWs
      ? path.join(agentWs, ".sapbot", "skills")
      : params.workspaceManager.sharedSkillsRoot;
    targetPath = path.join(baseSkillsDir, rawSlug, "SKILL.md");
  }

  const { resolvedPath, skillsDir, slug } = assertAuthorizedSkillFilePath(
    targetPath,
    params.workspaceManager,
    params.allAgentWorkspaces,
  );
  const scan = scanSkillSecurityRisks(params.input.content);
  if (scan.verdict === "dangerous") {
    const reasons = scan.findings
      .filter((f) => f.severity === "dangerous")
      .map((f) => f.detail)
      .join("; ");
    throw new Error(`Security guardrail blocked saving skill "${slug}": ${reasons}`);
  }

  const existed = existsSync(resolvedPath);
  const beforeContent = existed ? readFileSync(resolvedPath, "utf8") : null;
  mkdirSync(path.dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, params.input.content, "utf8");
  snapshotSkillMutation({
    skillsDir,
    slug,
    targetPath: resolvedPath,
    action: existed ? "refine" : "install",
    beforeContent,
    afterContent: params.input.content,
    note: params.input.note ?? (existed ? "Edited in Skill Studio" : "Created in Skill Studio"),
  });

  return getSkillStudioDetail({
    skillPath: resolvedPath,
    workspaceManager: params.workspaceManager,
    agentWorkspaces: params.allAgentWorkspaces,
  });
}

/** Rolls back a skill mutation to the selected ledger revision via `rollbackSkillMutation`. */
export function rollbackSkillStudioRevision(params: {
  input: RollbackSkillRevisionInput;
  workspaceManager: WorkspaceManager;
  allAgentWorkspaces: readonly string[];
}): SkillStudioDetail {
  const { resolvedPath, skillsDir } = assertAuthorizedSkillFilePath(
    params.input.skillPath,
    params.workspaceManager,
    params.allAgentWorkspaces,
  );
  const res = rollbackSkillMutation(skillsDir, params.input.entryId);
  if (!res.restored) {
    throw new Error(res.reason ?? "Rollback failed: target revision could not be restored.");
  }
  return getSkillStudioDetail({
    skillPath: res.targetPath ?? resolvedPath,
    workspaceManager: params.workspaceManager,
    agentWorkspaces: params.allAgentWorkspaces,
  });
}

export function setSkillStudioPinned(params: {
  skillPath: string;
  pinned: boolean;
  workspaceManager: WorkspaceManager;
  allAgentWorkspaces: readonly string[];
}): SkillStudioDetail {
  const { resolvedPath, skillsDir, slug } = assertAuthorizedSkillFilePath(
    params.skillPath,
    params.workspaceManager,
    params.allAgentWorkspaces,
  );
  setSkillPinned(skillsDir, slug, params.pinned);
  return getSkillStudioDetail({
    skillPath: resolvedPath,
    workspaceManager: params.workspaceManager,
    agentWorkspaces: params.allAgentWorkspaces,
  });
}

export function restoreArchivedSkillStudio(params: {
  skillPath: string;
  workspaceManager: WorkspaceManager;
  allAgentWorkspaces: readonly string[];
}): SkillStudioDetail {
  const { resolvedPath, skillsDir, slug } = assertAuthorizedSkillFilePath(
    params.skillPath,
    params.workspaceManager,
    params.allAgentWorkspaces,
  );
  const res = restoreArchivedSkill(skillsDir, slug);
  if (!res.restored) {
    throw new Error("Could not restore archived skill (archive missing or active skill already exists).");
  }
  return getSkillStudioDetail({
    skillPath: res.path ?? resolvedPath,
    workspaceManager: params.workspaceManager,
    agentWorkspaces: params.allAgentWorkspaces,
  });
}

export function deleteSkillStudioFile(params: {
  skillPath: string;
  workspaceManager: WorkspaceManager;
  allAgentWorkspaces: readonly string[];
}): { deleted: boolean; slug: string; scope: "shared" | "agent" } {
  const { resolvedPath, skillsDir, slug, scope } = assertAuthorizedSkillFilePath(
    params.skillPath,
    params.workspaceManager,
    params.allAgentWorkspaces,
  );
  const activeDir = path.dirname(resolvedPath);
  const archivedDir = path.join(skillsDir, ARCHIVE_DIRNAME, slug);
  const beforeContent = existsSync(resolvedPath)
    ? readFileSync(resolvedPath, "utf8")
    : existsSync(path.join(archivedDir, "SKILL.md"))
      ? readFileSync(path.join(archivedDir, "SKILL.md"), "utf8")
      : null;

  let removed = false;
  if (existsSync(activeDir)) {
    rmSync(activeDir, { recursive: true, force: true });
    removed = true;
  }
  if (existsSync(archivedDir)) {
    rmSync(archivedDir, { recursive: true, force: true });
    removed = true;
  }
  if (removed && beforeContent !== null) {
    snapshotSkillMutation({
      skillsDir,
      slug,
      targetPath: resolvedPath,
      action: "archive",
      beforeContent,
      afterContent: null,
      note: "Deleted via Skill Studio",
    });
  }
  return { deleted: removed, slug, scope };
}

/** Executes an isolated prompt smoke-test using a skill's current SKILL.md instructions. */
export async function runSkillStudioSmokeTest(params: {
  input: TestSkillStudioInput;
  workspaceManager: WorkspaceManager;
  allAgentWorkspaces: readonly string[];
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history: [],
    overrides: { minimalContext: boolean; disableTools: boolean },
  ) => Promise<string>;
}): Promise<TestSkillStudioResult> {
  const startedAt = Date.now();
  const detail = getSkillStudioDetail({
    skillPath: params.input.skillPath,
    workspaceManager: params.workspaceManager,
    agentWorkspaces: params.allAgentWorkspaces,
  });
  const studioPrompt = [
    `<skill_studio_test name="${detail.name}" slug="${detail.slug}">`,
    detail.content,
    "</skill_studio_test>",
    "",
    "Follow the Skill Studio instructions above cleanly to answer the test input below (dry-run without executing tools):",
    params.input.testPrompt,
  ].join("\n");

  try {
    const output = await params.runQuickPrompt(params.input.agentId, studioPrompt, [], {
      minimalContext: true,
      disableTools: true,
    });
    return {
      ok: true,
      output,
      durationMs: Math.max(0, Date.now() - startedAt),
      error: null,
      securityFindings: detail.securityFindings,
    };
  } catch (err) {
    return {
      ok: false,
      output: "",
      durationMs: Math.max(0, Date.now() - startedAt),
      error: err instanceof Error ? err.message : String(err),
      securityFindings: detail.securityFindings,
    };
  }
}
