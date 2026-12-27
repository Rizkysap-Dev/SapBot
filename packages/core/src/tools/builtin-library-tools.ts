import { execFile } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import path, { basename, join } from "node:path";
import { promisify } from "node:util";
import { isAutonomousPermissionMode } from "@sapbot/contracts";
import { resolveExecutable } from "../providers/cli-discovery.js";
import {
  resolveSkillsDirectoryFromSkillFile,
  scanSkillSecurityRisks,
  snapshotSkillMutation,
} from "../services/skill-curator.js";
import type { BuiltinTool, BuiltinToolDeps } from "./builtin-types.js";
import {
  assertSafePublicUrl,
  assertSafePublicUrlSync,
  resolveAndValidatePublicHost,
  safePublicFetch,
} from "./network-security.js";
import { recordAndEmitPermissionBlocked } from "./permission-blocked.js";
import { isWithinDir, resolveAuthorizedPath } from "./tool-security.js";

const execFileAsync = promisify(execFile);

interface SkillVersionMeta {
  slug: string;
  name: string;
  description: string;
  currentVersion: number;
  updatedAt: string;
  history: Array<{ version: number; updatedAt: string; changelog: string; author: string }>;
}

function slugifySkillName(value: string): string {
  return (
    value
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/gu, "-")
      .replaceAll(/^-+|-+$/gu, "")
      .slice(0, 60) || "skill"
  );
}

function formatSkillMarkdown(name: string, description: string, content: string): string {
  const trimmed = content.trim();
  if (trimmed.startsWith("---\n") || trimmed.startsWith("---\r\n")) {
    return `${trimmed}\n`;
  }
  const safeName = name.replace(/[\r\n"]/g, " ").trim();
  const safeDesc = description.replace(/[\r\n"]/g, " ").trim();
  return `---\nname: "${safeName}"\ndescription: "${safeDesc}"\n---\n\n${trimmed}\n`;
}

function getVersionsDir(versionsRoot: string, slug: string): string {
  return join(versionsRoot, ".versions", slug);
}

function resolveSkillVersionsRoot(
  sharedSkillsRoot: string,
  workspacePath: string,
  scope: "agent" | "shared",
): string {
  return scope === "agent" ? join(workspacePath, ".sapbot", "skills") : sharedSkillsRoot;
}

function readSkillMeta(versionsRoot: string, slug: string): SkillVersionMeta | null {
  const metaPath = join(getVersionsDir(versionsRoot, slug), "meta.json");
  if (!existsSync(metaPath)) return null;
  try {
    return JSON.parse(readFileSync(metaPath, "utf8")) as SkillVersionMeta;
  } catch {
    return null;
  }
}

function writeSkillSnapshot(
  versionsRoot: string,
  slug: string,
  name: string,
  description: string,
  markdown: string,
  changelog: string,
  author: string,
): SkillVersionMeta {
  const vDir = getVersionsDir(versionsRoot, slug);
  mkdirSync(vDir, { recursive: true });
  const existing = readSkillMeta(versionsRoot, slug);
  const nextVersion = existing ? existing.currentVersion + 1 : 1;
  const now = new Date().toISOString();

  writeFileSync(join(vDir, `v${nextVersion}.md`), markdown, "utf8");
  const meta: SkillVersionMeta = {
    slug,
    name,
    description,
    currentVersion: nextVersion,
    updatedAt: now,
    history: [
      ...(existing?.history ?? []),
      { version: nextVersion, updatedAt: now, changelog, author },
    ].slice(-30),
  };
  const metaPath = join(vDir, "meta.json");
  const tmpPath = join(vDir, `meta.json.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(tmpPath, JSON.stringify(meta, null, 2), "utf8");
  renameSync(tmpPath, metaPath);
  return meta;
}

function locateSkillFile(
  deps: BuiltinToolDeps,
  workspacePath: string,
  nameOrSlug: string,
): { slug: string; filePath: string; scope: "agent" | "shared" } | null {
  const normalized = slugifySkillName(nameOrSlug);
  const exact = nameOrSlug.trim();
  const candidates: Array<{ dir: string; scope: "agent" | "shared" }> = [
    { dir: join(workspacePath, ".sapbot", "skills"), scope: "agent" },
    { dir: join(workspacePath, ".agents", "skills"), scope: "agent" },
    { dir: join(workspacePath, ".claude", "skills"), scope: "agent" },
    { dir: deps.workspaceManager.sharedSkillsRoot, scope: "shared" },
  ];

  for (const item of candidates) {
    for (const folder of [exact, normalized]) {
      if (
        !folder ||
        folder.startsWith(".") ||
        folder.includes("/") ||
        folder.includes("\\") ||
        folder.includes("..")
      ) {
        continue;
      }
      const skillFile = join(item.dir, folder, "SKILL.md");
      if (existsSync(skillFile) && isWithinDir(skillFile, item.dir)) {
        return { slug: folder, filePath: skillFile, scope: item.scope };
      }
    }
  }

  for (const skill of deps.workspaceManager.listSkills(workspacePath)) {
    if (
      skill.name.toLowerCase() === exact.toLowerCase() ||
      slugifySkillName(skill.name) === normalized ||
      basename(path.dirname(skill.path)) === normalized
    ) {
      return {
        slug: basename(path.dirname(skill.path)),
        filePath: skill.path,
        scope: skill.scope,
      };
    }
  }

  return null;
}

async function readResponseTextBounded(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    while (received < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - received;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      received += slice.byteLength;
      text += decoder.decode(slice, { stream: received < maxBytes });
      if (received >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .trim();
}

function assertSafeHostedSiteDirectory(resolvedDir: string, sharedRoot: string): void {
  const realTarget = existsSync(resolvedDir) ? realpathSync(resolvedDir) : path.resolve(resolvedDir);
  const realShared = existsSync(sharedRoot) ? realpathSync(sharedRoot) : path.resolve(sharedRoot);
  const realData = existsSync(join(sharedRoot, "Data"))
    ? realpathSync(join(sharedRoot, "Data"))
    : path.resolve(sharedRoot, "Data");
  if (realTarget === realShared || realTarget === realData || isWithinDir(realTarget, realData)) {
    throw new Error("Refusing to publish SapBot's Shared root or internal Data directory as a public site.");
  }
}

export function createLibraryAndSiteTools(deps: BuiltinToolDeps): BuiltinTool[] {
  return [
    {
      name: "create_skill",
      description:
        "Create a reusable SapBot SKILL.md entry in the shared or agent skill library with automatic v1 snapshot.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Skill display name" },
          description: { type: "string", description: "Short summary of what this skill covers" },
          content: { type: "string", description: "Full markdown instructions for SKILL.md" },
          scope: { type: "string", enum: ["shared", "agent"], description: "Library scope (default shared)" },
        },
        required: ["name", "content"],
      },
      execute: async (args, ctx) => {
        const name = String(args.name ?? "").trim();
        if (!name) throw new Error("Skill name is required.");
        const description = String(args.description ?? "").trim();
        const content = String(args.content ?? "").trim();
        if (!content) throw new Error("Skill markdown content is required.");
        const scope = args.scope === "agent" ? "agent" : "shared";
        if (scope === "shared" && !isAutonomousPermissionMode(ctx.agent.permissionMode)) {
          throw new Error(
            `Security guardrail: "${ctx.agent.name}" (${ctx.agent.permissionMode}) cannot create shared skills. Use scope "agent" instead.`,
          );
        }
        const slug = slugifySkillName(name);
        const rootDir =
          scope === "agent"
            ? join(ctx.agent.workspacePath, ".sapbot", "skills", slug)
            : join(deps.workspaceManager.sharedSkillsRoot, slug);
        const skillPath = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          join(rootDir, "SKILL.md"),
          "write",
        );
        const versionsRoot = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          resolveSkillVersionsRoot(deps.workspaceManager.sharedSkillsRoot, ctx.agent.workspacePath, scope),
          "write",
        );
        const markdown = formatSkillMarkdown(name, description, content);
        const securityScan = scanSkillSecurityRisks(markdown);
        if (securityScan.verdict === "dangerous") {
          const reasons = securityScan.findings
            .filter((f) => f.severity === "dangerous")
            .map((f) => f.detail)
            .join("; ");
          throw new Error(`Security guardrail blocked creating skill "${name}": ${reasons}`);
        }
        mkdirSync(path.dirname(skillPath), { recursive: true });
        writeFileSync(skillPath, markdown, "utf8");
        const { skillsDir } = resolveSkillsDirectoryFromSkillFile(skillPath);
        if (skillsDir) {
          snapshotSkillMutation({
            skillsDir,
            slug,
            targetPath: skillPath,
            action: "install",
            beforeContent: null,
            afterContent: markdown,
            note: `Created by ${ctx.agent.name}`,
          });
        }

        const meta = writeSkillSnapshot(
          versionsRoot,
          slug,
          name,
          description,
          markdown,
          "Initial skill creation",
          ctx.agent.name,
        );
        return JSON.stringify({
          ok: true,
          slug,
          scope,
          version: meta.currentVersion,
          path: skillPath,
        });
      },
    },
    {
      name: "revise_skill",
      description:
        "Update an existing SKILL.md in place and archive a numbered version snapshot in the local skill library.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          nameOrSlug: { type: "string", description: "Existing skill name or folder slug" },
          content: { type: "string", description: "Updated SKILL.md markdown instructions" },
          description: { type: "string", description: "Updated description (optional)" },
          changelog: { type: "string", description: "Brief note describing what changed" },
        },
        required: ["nameOrSlug", "content"],
      },
      execute: async (args, ctx) => {
        const nameOrSlug = String(args.nameOrSlug ?? "").trim();
        const content = String(args.content ?? "").trim();
        if (!nameOrSlug || !content) throw new Error("nameOrSlug and content are required.");
        const located = locateSkillFile(deps, ctx.agent.workspacePath, nameOrSlug);
        if (!located) throw new Error(`Skill "${nameOrSlug}" not found.`);
        if (located.scope === "shared" && !isAutonomousPermissionMode(ctx.agent.permissionMode)) {
          throw new Error(
            `Security guardrail: "${ctx.agent.name}" (${ctx.agent.permissionMode}) cannot modify shared skill "${located.slug}".`,
          );
        }

        const authorizedFilePath = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          located.filePath,
          "write",
        );
        const versionsRoot = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          resolveSkillVersionsRoot(
            deps.workspaceManager.sharedSkillsRoot,
            ctx.agent.workspacePath,
            located.scope,
          ),
          "write",
        );
        const existingMeta = readSkillMeta(versionsRoot, located.slug);
        const priorRaw = existsSync(authorizedFilePath) ? readFileSync(authorizedFilePath, "utf8") : "";
        if (!existingMeta && existsSync(authorizedFilePath)) {
          writeSkillSnapshot(
            versionsRoot,
            located.slug,
            nameOrSlug,
            "",
            priorRaw,
            "Captured prior baseline before revision",
            ctx.agent.name,
          );
        }

        const nextName = existingMeta?.name ?? nameOrSlug;
        const nextDesc =
          args.description !== undefined
            ? String(args.description).trim()
            : (existingMeta?.description ?? "");
        const markdown = formatSkillMarkdown(nextName, nextDesc, content);
        const securityScan = scanSkillSecurityRisks(markdown);
        if (securityScan.verdict === "dangerous") {
          const reasons = securityScan.findings
            .filter((f) => f.severity === "dangerous")
            .map((f) => f.detail)
            .join("; ");
          throw new Error(`Security guardrail blocked revising skill "${located.slug}": ${reasons}`);
        }
        writeFileSync(authorizedFilePath, markdown, "utf8");
        const { skillsDir } = resolveSkillsDirectoryFromSkillFile(authorizedFilePath);
        if (skillsDir) {
          snapshotSkillMutation({
            skillsDir,
            slug: located.slug,
            targetPath: authorizedFilePath,
            action: "refine",
            beforeContent: priorRaw || null,
            afterContent: markdown,
            note: String(args.changelog ?? `Revised by ${ctx.agent.name}`).trim(),
          });
        }
        const meta = writeSkillSnapshot(
          versionsRoot,
          located.slug,
          nextName,
          nextDesc,
          markdown,
          String(args.changelog ?? "Revised skill instructions").trim(),
          ctx.agent.name,
        );
        return JSON.stringify({
          ok: true,
          slug: located.slug,
          version: meta.currentVersion,
          path: authorizedFilePath,
          historyCount: meta.history.length,
        });
      },
    },
    {
      name: "list_local_skills",
      description: "List all installed agent and shared SapBot skills along with local version metadata.",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async (_args, ctx) => {
        const skills = deps.workspaceManager
          .listSkills(ctx.agent.workspacePath)
          .filter((skill) => {
            const slug = basename(path.dirname(skill.path));
            return deps.db.isCapabilityAllowedForAgent("skill", slug, ctx.agent.id).allowed;
          })
          .map((skill) => {
            const slug = basename(path.dirname(skill.path));
            const versionsRoot = resolveSkillVersionsRoot(
              deps.workspaceManager.sharedSkillsRoot,
              ctx.agent.workspacePath,
              skill.scope,
            );
            const meta = readSkillMeta(versionsRoot, slug);
            return {
              slug,
              name: skill.name,
              description: skill.description,
              scope: skill.scope,
              path: skill.path,
              version: meta?.currentVersion ?? 1,
              updatedAt: meta?.updatedAt ?? null,
            };
          });
        return JSON.stringify(skills, null, 2);
      },
    },
    {
      name: "read_local_skill",
      description: "Read the SKILL.md content (or a specific archived version snapshot) of a local skill.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          nameOrSlug: { type: "string" },
          version: { type: "number", description: "Optional version number (e.g. 1, 2) to read snapshot" },
        },
        required: ["nameOrSlug"],
      },
      execute: async (args, ctx) => {
        const nameOrSlug = String(args.nameOrSlug ?? "").trim();
        const located = locateSkillFile(deps, ctx.agent.workspacePath, nameOrSlug);
        const slug = located?.slug ?? slugifySkillName(nameOrSlug);
        const govCheck = deps.db.isCapabilityAllowedForAgent("skill", slug, ctx.agent.id);
        if (!govCheck.allowed) {
          throw new Error(govCheck.reason ?? `Skill "${slug}" is restricted by governance catalog.`);
        }
        const versionsRoot = resolveSkillVersionsRoot(
          deps.workspaceManager.sharedSkillsRoot,
          ctx.agent.workspacePath,
          located?.scope ?? "shared",
        );
        const versionNum =
          typeof args.version === "number" && Number.isFinite(args.version) ? Math.floor(args.version) : null;

        if (versionNum !== null && versionNum >= 1) {
          const snapPath = join(getVersionsDir(versionsRoot, slug), `v${versionNum}.md`);
          if (!existsSync(snapPath)) {
            throw new Error(`Version v${versionNum} of skill "${slug}" does not exist.`);
          }
          const meta = readSkillMeta(versionsRoot, slug);
          return JSON.stringify({
            slug,
            version: versionNum,
            path: snapPath,
            content: readFileSync(snapPath, "utf8"),
            history: meta?.history ?? [],
          });
        }

        if (!located) {
          throw new Error(`Skill "${nameOrSlug}" not found.`);
        }
        const meta = readSkillMeta(versionsRoot, located.slug);
        return JSON.stringify({
          slug: located.slug,
          scope: located.scope,
          version: meta?.currentVersion ?? 1,
          path: located.filePath,
          content: readFileSync(located.filePath, "utf8"),
          history: meta?.history ?? [],
        });
      },
    },
    {
      name: "install_local_skill",
      description:
        "Install or copy a skill from the shared library into this agent's workspace (or publish to shared).",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          nameOrSlug: { type: "string" },
          targetScope: {
            type: "string",
            enum: ["agent", "shared"],
            description: "Destination scope (default agent)",
          },
        },
        required: ["nameOrSlug"],
      },
      execute: async (args, ctx) => {
        const nameOrSlug = String(args.nameOrSlug ?? "").trim();
        const located = locateSkillFile(deps, ctx.agent.workspacePath, nameOrSlug);
        if (!located) {
          throw new Error(`Skill "${nameOrSlug}" not found.`);
        }
        const sourceFile = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          located.filePath,
          "read",
        );
        const targetScope = args.targetScope === "shared" ? "shared" : "agent";
        if (targetScope === "shared" && !isAutonomousPermissionMode(ctx.agent.permissionMode)) {
          throw new Error(
            `Security guardrail: "${ctx.agent.name}" (${ctx.agent.permissionMode}) cannot publish skills to shared scope.`,
          );
        }
        const destDir =
          targetScope === "shared"
            ? join(deps.workspaceManager.sharedSkillsRoot, located.slug)
            : join(ctx.agent.workspacePath, ".sapbot", "skills", located.slug);
        const destFile = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          join(destDir, "SKILL.md"),
          "write",
        );
        const sourceDir = path.dirname(sourceFile);
        const realSourceDir = realpathSync(sourceDir);
        const MAX_BUNDLE_FILES = 100;
        const MAX_BUNDLE_BYTES = 10 * 1024 * 1024;
        const TEXT_SCAN_EXTS = new Set([
          ".md",
          ".txt",
          ".js",
          ".mjs",
          ".cjs",
          ".ts",
          ".tsx",
          ".py",
          ".sh",
          ".bash",
          ".zsh",
          ".json",
          ".yaml",
          ".yml",
          ".toml",
        ]);
        const collectedFiles: Array<{ relPath: string; absPath: string; size: number }> = [];
        const skippedSymlinks: string[] = [];
        let totalBundleBytes = 0;

        const collectBundleFiles = (currentDir: string) => {
          const entries = readdirSync(currentDir, { withFileTypes: true });
          for (const entry of entries) {
            const name = String(entry.name);
            if (name === ".git" || name === "node_modules" || name === ".DS_Store") continue;
            const absEntry = path.join(currentDir, name);
            const relPath = path.relative(sourceDir, absEntry).replaceAll("\\", "/");
            const lst = lstatSync(absEntry);
            if (lst.isSymbolicLink()) {
              skippedSymlinks.push(relPath);
              continue;
            }
            if (lst.isDirectory()) {
              collectBundleFiles(absEntry);
              continue;
            }
            if (!lst.isFile()) continue;
            const realEntry = realpathSync(absEntry);
            if (!isWithinDir(realEntry, realSourceDir)) {
              skippedSymlinks.push(relPath);
              continue;
            }
            if (collectedFiles.length >= MAX_BUNDLE_FILES) {
              throw new Error(
                `Skill bundle "${located.slug}" exceeds the ${MAX_BUNDLE_FILES}-file safety limit.`,
              );
            }
            totalBundleBytes += lst.size;
            if (totalBundleBytes > MAX_BUNDLE_BYTES) {
              throw new Error(`Skill bundle "${located.slug}" exceeds the 10 MiB safety size limit.`);
            }
            collectedFiles.push({ relPath, absPath: absEntry, size: lst.size });
          }
        };

        // Always scan SKILL.md first, plus all text/script files inside the skill package directory.
        const skillMdContent = readFileSync(sourceFile, "utf8");
        const primaryScan = scanSkillSecurityRisks(skillMdContent);
        if (primaryScan.verdict === "dangerous") {
          const reasons = primaryScan.findings
            .filter((f) => f.severity === "dangerous")
            .map((f) => f.detail)
            .join("; ");
          throw new Error(`Security guardrail blocked installing skill "${located.slug}": ${reasons}`);
        }

        collectBundleFiles(sourceDir);
        for (const file of collectedFiles) {
          if (file.absPath === sourceFile) continue;
          const ext = path.extname(file.relPath).toLowerCase();
          if (TEXT_SCAN_EXTS.has(ext) && file.size <= 512 * 1024) {
            const body = readFileSync(file.absPath, "utf8");
            const scan = scanSkillSecurityRisks(body);
            if (scan.verdict === "dangerous") {
              const reasons = scan.findings
                .filter((f) => f.severity === "dangerous")
                .map((f) => f.detail)
                .join("; ");
              throw new Error(
                `Security guardrail blocked installing skill "${located.slug}" (unsafe file ${file.relPath}): ${reasons}`,
              );
            }
          }
        }

        const resolvedDestDir = path.dirname(destFile);
        const sameDir = existsSync(resolvedDestDir) && realpathSync(resolvedDestDir) === realSourceDir;
        mkdirSync(resolvedDestDir, { recursive: true });
        const copiedFiles: string[] = [];
        if (sameDir) {
          copiedFiles.push(...collectedFiles.map((f) => f.relPath));
        } else {
          for (const file of collectedFiles) {
            const targetPath = resolveAuthorizedPath(
              ctx.agent,
              deps.workspaceManager.sharedRoot,
              join(resolvedDestDir, file.relPath),
              "write",
            );
            mkdirSync(path.dirname(targetPath), { recursive: true });
            copyFileSync(file.absPath, targetPath);
            copiedFiles.push(file.relPath);
          }
        }
        return JSON.stringify({
          ok: true,
          slug: located.slug,
          sourcePath: sourceFile,
          installedPath: destFile,
          targetScope,
          copiedFiles: copiedFiles.sort(),
          fileCount: copiedFiles.length,
          ...(skippedSymlinks.length > 0 ? { skippedSymlinks } : {}),
        });
      },
    },
    {
      name: "list_sites",
      description: "List local static sites managed by SapBot Hosted Sites.",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async (_args, ctx) => {
        const sites = deps.listHostedSites ? deps.listHostedSites() : deps.db.listHostedSites();
        const visible = isAutonomousPermissionMode(ctx.agent.permissionMode)
          ? sites
          : sites.filter((s) => !s.agentId || s.agentId === ctx.agent.id);
        return JSON.stringify(
          visible.map((s) => ({
            ...s,
            url: `http://127.0.0.1:${s.localPort}`,
          })),
          null,
          2,
        );
      },
    },
    {
      name: "publish_site",
      description: "Publish a static website directory onto a local SapBot HTTP port.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          directoryPath: { type: "string", description: "Workspace-relative or authorized directory path" },
          localPort: { type: "number", description: "Optional port (1024-65535); auto-chosen if omitted" },
          autoStart: { type: "boolean", description: "Start serving immediately (default true)" },
        },
        required: ["name", "directoryPath"],
      },
      execute: async (args, ctx) => {
        const name = String(args.name ?? "").trim();
        if (!name) throw new Error("Site name is required.");
        const resolvedDir = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          String(args.directoryPath ?? "."),
          "read",
        );
        assertSafeHostedSiteDirectory(resolvedDir, deps.workspaceManager.sharedRoot);
        if (!existsSync(resolvedDir) || !statSync(resolvedDir).isDirectory()) {
          throw new Error(`Directory does not exist: ${resolvedDir}`);
        }
        const usedPorts = new Set(
          (deps.listHostedSites ? deps.listHostedSites() : deps.db.listHostedSites()).map((s) => s.localPort),
        );
        let localPort = 18410;
        if (args.localPort !== undefined) {
          const requestedPort =
            typeof args.localPort === "number" && Number.isFinite(args.localPort)
              ? Math.floor(args.localPort)
              : NaN;
          if (!Number.isInteger(requestedPort) || requestedPort < 1024 || requestedPort > 65535) {
            throw new Error("localPort must be an integer between 1024 and 65535.");
          }
          if (usedPorts.has(requestedPort)) {
            throw new Error(`Port ${requestedPort} is already assigned to another hosted site.`);
          }
          localPort = requestedPort;
        } else {
          while (usedPorts.has(localPort) && localPort < 65000) {
            localPort += 1;
          }
          if (usedPorts.has(localPort) || localPort > 65535) {
            throw new Error("No free local port available in valid range.");
          }
        }
        const autoStart = args.autoStart !== false;
        const created = deps.createHostedSite
          ? await deps.createHostedSite({
              name,
              directoryPath: resolvedDir,
              localPort,
              agentId: ctx.agent.id,
              autoStart,
            })
          : deps.db.createHostedSite({
              name,
              directoryPath: resolvedDir,
              localPort,
              agentId: ctx.agent.id,
              autoStart,
            });
        return JSON.stringify(
          {
            ...created,
            url: `http://127.0.0.1:${created.localPort}`,
          },
          null,
          2,
        );
      },
    },
    {
      name: "replace_site",
      description: "Point an existing SapBot hosted site to a new static build directory and restart it.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          siteId: { type: "string" },
          directoryPath: { type: "string" },
        },
        required: ["siteId", "directoryPath"],
      },
      execute: async (args, ctx) => {
        const siteId = String(args.siteId ?? "").trim();
        if (!siteId) throw new Error("siteId is required.");
        const existingSite = (deps.listHostedSites ? deps.listHostedSites() : deps.db.listHostedSites()).find(
          (s) => s.id === siteId,
        );
        if (!existingSite) throw new Error(`Hosted site "${siteId}" not found.`);
        if (existingSite.agentId && existingSite.agentId !== ctx.agent.id) {
          throw new Error(`Access denied: hosted site "${siteId}" belongs to another agent.`);
        }
        const resolvedDir = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          String(args.directoryPath ?? "."),
          "read",
        );
        assertSafeHostedSiteDirectory(resolvedDir, deps.workspaceManager.sharedRoot);
        if (!existsSync(resolvedDir) || !statSync(resolvedDir).isDirectory()) {
          throw new Error(`Directory does not exist: ${resolvedDir}`);
        }
        const updated = deps.replaceHostedSite
          ? await deps.replaceHostedSite(siteId, resolvedDir)
          : deps.db.updateHostedSiteDirectory(siteId, resolvedDir);
        if (!updated) throw new Error(`Hosted site "${siteId}" not found.`);
        return JSON.stringify(
          {
            ...updated,
            url: `http://127.0.0.1:${updated.localPort}`,
          },
          null,
          2,
        );
      },
    },
    {
      name: "delete_site",
      description: "Stop and delete a SapBot hosted static site by ID.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          siteId: { type: "string" },
        },
        required: ["siteId"],
      },
      execute: async (args, ctx) => {
        const siteId = String(args.siteId ?? "").trim();
        if (!siteId) throw new Error("siteId is required.");
        const existingSite = (deps.listHostedSites ? deps.listHostedSites() : deps.db.listHostedSites()).find(
          (s) => s.id === siteId,
        );
        if (!existingSite) {
          return JSON.stringify({ deleted: false, siteId });
        }
        if (existingSite.agentId && existingSite.agentId !== ctx.agent.id) {
          throw new Error(`Access denied: hosted site "${siteId}" belongs to another agent.`);
        }
        const deleted = deps.deleteHostedSite
          ? await deps.deleteHostedSite(siteId)
          : deps.db.deleteHostedSite(siteId);
        return JSON.stringify({ deleted, siteId });
      },
    },
    {
      name: "create_channel",
      description: "Create a new multi-agent collaboration channel in SapBot.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          topic: { type: "string" },
          memberAgentIds: { type: "array", items: { type: "string" } },
        },
        required: ["name"],
      },
      execute: async (args, ctx) => {
        const name = String(args.name ?? "").trim();
        if (!name) throw new Error("Channel name is required.");
        const rawMembers = Array.isArray(args.memberAgentIds)
          ? args.memberAgentIds.map(String).filter(Boolean)
          : [];
        const invitedOutsiders = rawMembers.filter((memberId) => memberId !== ctx.agent.id);
        const bypassChannelMemberPrompt =
          isAutonomousPermissionMode(ctx.agent.permissionMode) &&
          (!ctx.triggerOrigin || ctx.triggerOrigin === "owner");
        if (invitedOutsiders.length > 0 && !bypassChannelMemberPrompt) {
          if (ctx.nonInteractive) {
            recordAndEmitPermissionBlocked({
              deps,
              ctx,
              toolName: "create_channel",
              summary: `Create channel "${name}" with members (${invitedOutsiders.join(", ")})`,
              reason: "Adding other agents to a channel requires interactive Owner approval",
            });
            throw new Error(
              "Permission denied: adding other agents to a channel requires interactive Owner approval.",
            );
          }
          const decision = await deps.interactions.requestPermission({
            agentId: ctx.agent.id,
            threadId: ctx.threadId,
            ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
            messageId: ctx.messageId,
            toolName: "create_channel",
            actionSummary: `Create channel "${name}" with additional members (${invitedOutsiders.join(", ")})`,
            details: JSON.stringify({ name, memberAgentIds: invitedOutsiders }, null, 2),
            allowAlways: false,
            signal: ctx.signal,
          });
          if (!decision.approved) {
            throw new Error("Permission denied by Owner for adding channel members.");
          }
        }
        const memberAgentIds = Array.from(new Set([ctx.agent.id, ...rawMembers]));
        const input = {
          name,
          topic: String(args.topic ?? "").trim(),
          ownerAgentId: ctx.agent.id,
          memberAgentIds,
        };
        const created = deps.createChannel ? deps.createChannel(input) : deps.db.createChannel(input);
        return JSON.stringify(created, null, 2);
      },
    },
    {
      name: "update_channel",
      description: "Update the name, topic, member list, or active/paused status of a SapBot channel.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          channelId: { type: "string" },
          name: { type: "string" },
          topic: { type: "string" },
          memberAgentIds: { type: "array", items: { type: "string" } },
          status: { type: "string", enum: ["active", "paused"] },
        },
        required: ["channelId"],
      },
      execute: async (args, ctx) => {
        const id = String(args.channelId ?? "").trim();
        if (!id) throw new Error("channelId is required.");
        const channel = deps.db.listChannels().find((c) => c.id === id);
        if (!channel) throw new Error(`Channel "${id}" not found.`);
        if (channel.ownerAgentId !== ctx.agent.id && !channel.memberAgentIds.includes(ctx.agent.id)) {
          throw new Error(`Access denied: agent is not owner or member of channel "${id}".`);
        }
        const requestedMembers = Array.isArray(args.memberAgentIds)
          ? Array.from(new Set(args.memberAgentIds.map(String).filter(Boolean)))
          : undefined;
        if (requestedMembers) {
          const addedMembers = requestedMembers.filter(
            (memberId) => memberId !== channel.ownerAgentId && !channel.memberAgentIds.includes(memberId),
          );
          const bypassChannelMemberPrompt =
            isAutonomousPermissionMode(ctx.agent.permissionMode) &&
            (!ctx.triggerOrigin || ctx.triggerOrigin === "owner");
          if (addedMembers.length > 0 && !bypassChannelMemberPrompt) {
            if (ctx.nonInteractive) {
              recordAndEmitPermissionBlocked({
                deps,
                ctx,
                toolName: "update_channel",
                summary: `Add agents (${addedMembers.join(", ")}) to channel "#${channel.name}"`,
                reason: "Adding members to a channel requires interactive Owner approval",
              });
              throw new Error(
                `Permission denied: adding members (${addedMembers.join(", ")}) to channel "${id}" requires interactive Owner approval.`,
              );
            }
            const decision = await deps.interactions.requestPermission({
              agentId: ctx.agent.id,
              threadId: ctx.threadId,
              ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
              messageId: ctx.messageId,
              toolName: "update_channel",
              actionSummary: `Add agents (${addedMembers.join(", ")}) to channel "#${channel.name}"`,
              details: JSON.stringify({ channelId: id, addedMembers }, null, 2),
              allowAlways: false,
              signal: ctx.signal,
            });
            if (!decision.approved) {
              throw new Error("Permission denied by Owner for adding channel members.");
            }
          }
        }
        const input = {
          id,
          name: args.name !== undefined ? String(args.name).trim() : undefined,
          topic: args.topic !== undefined ? String(args.topic).trim() : undefined,
          memberAgentIds: requestedMembers,
          status:
            args.status === "paused"
              ? ("paused" as const)
              : args.status === "active"
                ? ("active" as const)
                : undefined,
        };
        const updated = deps.updateChannel ? deps.updateChannel(input) : deps.db.updateChannel(input);
        return JSON.stringify(updated, null, 2);
      },
    },
    {
      name: "report_bug",
      description:
        "Save a sanitized SapBot diagnostic bug report file in ~/SapBot/Shared/bug-reports without exposing any secrets.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          summary: { type: "string" },
          stepsToReproduce: { type: "string" },
        },
        required: ["title", "summary"],
      },
      execute: async (args, ctx) => {
        const title = String(args.title ?? "Bug Report")
          .trim()
          .slice(0, 140);
        const summary = String(args.summary ?? "")
          .trim()
          .slice(0, 4000);
        const steps = String(args.stepsToReproduce ?? "")
          .trim()
          .slice(0, 4000);
        const reportDir = join(deps.workspaceManager.sharedRoot, "bug-reports");
        mkdirSync(reportDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const uniqueSuffix = randomUUID().slice(0, 6);
        const reportPath = join(reportDir, `bug-${stamp}-${uniqueSuffix}.json`);
        const serverSettings = deps.getServerSettings();

        const payload = {
          title,
          summary,
          stepsToReproduce: steps,
          createdAt: new Date().toISOString(),
          agent: {
            id: ctx.agent.id,
            name: ctx.agent.name,
            providerId: ctx.agent.providerId,
            model: ctx.agent.model,
            permissionMode: ctx.agent.permissionMode,
          },
          environment: {
            platform: process.platform,
            arch: process.arch,
            nodeVersion: process.version,
            computerName: serverSettings.computerName,
            timezone: serverSettings.timezone,
          },
        };
        writeFileSync(reportPath, JSON.stringify(payload, null, 2), "utf8");
        deps.db.appendAuditLog({
          actor: ctx.agent.name,
          category: "tool",
          action: "Bug Report Saved",
          detail: `${title} -> ${reportPath}`,
        });
        return JSON.stringify({
          ok: true,
          reportPath,
          existingReportsCount: readdirSync(reportDir).length,
        });
      },
    },
    {
      name: "inspect_online_video",
      description:
        "Inspect metadata, title, channel, description, and optional yt-dlp details for a public online video URL.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "Public http/https video URL (YouTube, Vimeo, Loom, direct MP4, etc.)",
          },
        },
        required: ["url"],
      },
      execute: async (args, ctx) => {
        const parsed = await assertSafePublicUrl(String(args.url ?? ""), { allowHttp: true });
        const result: Record<string, unknown> = {
          url: parsed.toString(),
          host: parsed.hostname,
          title: null,
          author: null,
          durationSeconds: null,
          description: null,
          thumbnailUrl: null,
          sourceTool: "http-metadata",
        };

        // Try optional yt-dlp if installed on this machine, routed through an authenticated SSRF-checking proxy
        const ytDlp = await resolveExecutable("yt-dlp");
        if (ytDlp) {
          let blockedReason: string | null = null;
          const activeSockets = new Set<net.Socket>();
          const proxySecret = randomBytes(16).toString("hex");
          const expectedProxyAuth = Buffer.from(`sapbot:${proxySecret}`, "utf8").toString("base64");
          const isValidProxyAuth = (headerVal: string | string[] | undefined): boolean => {
            const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
            if (!raw) return false;
            const match = raw.trim().match(/^Basic\s+(.+)$/i);
            if (!match?.[1]) return false;
            const a = Buffer.from(match[1].trim(), "utf8");
            const b = Buffer.from(expectedProxyAuth, "utf8");
            return a.length === b.length && timingSafeEqual(a, b);
          };

          const proxyServer = http.createServer(async (req, res) => {
            if (!isValidProxyAuth(req.headers["proxy-authorization"])) {
              res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="SapBotProxy"' });
              res.end("Proxy Authentication Required");
              return;
            }
            try {
              const target = assertSafePublicUrlSync(req.url ?? "", { allowHttp: true });
              const resolved = await resolveAndValidatePublicHost(target.hostname);
              const first = resolved[0];
              if (!first) throw new Error("No resolved public address");
              const cleanHeaders: Record<string, string | string[] | undefined> = { ...req.headers };
              delete cleanHeaders["proxy-authorization"];
              delete cleanHeaders["proxy-connection"];
              delete cleanHeaders.cookie;
              cleanHeaders.host = target.host;
              const upstream = http.request(
                {
                  host: first.address,
                  family: first.family,
                  port: target.port ? Number(target.port) : 80,
                  path: `${target.pathname}${target.search}`,
                  method: req.method,
                  headers: cleanHeaders,
                  timeout: 15_000,
                },
                (upRes) => {
                  res.writeHead(upRes.statusCode ?? 502, upRes.headers);
                  upRes.pipe(res);
                },
              );
              upstream.on("timeout", () => {
                upstream.destroy(new Error("Upstream request timed out"));
              });
              upstream.on("error", () => {
                if (!res.headersSent) res.writeHead(502);
                res.end();
              });
              req.setTimeout(15_000, () => {
                upstream.destroy(new Error("Proxy request timed out"));
              });
              req.pipe(upstream);
            } catch (err) {
              blockedReason = err instanceof Error ? err.message : String(err);
              if (!res.headersSent) res.writeHead(403);
              res.end("Refusing private/local network address");
            }
          });
          proxyServer.on("connection", (sock) => {
            activeSockets.add(sock);
            sock.setTimeout(15_000);
            sock.on("timeout", () => sock.destroy());
            sock.on("close", () => activeSockets.delete(sock));
          });
          proxyServer.on("connect", async (req, clientSocket, head) => {
            activeSockets.add(clientSocket as net.Socket);
            clientSocket.on("close", () => activeSockets.delete(clientSocket as net.Socket));
            if (!isValidProxyAuth(req.headers["proxy-authorization"])) {
              clientSocket.write(
                'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="SapBotProxy"\r\n\r\n',
              );
              clientSocket.destroy();
              return;
            }
            try {
              const target = assertSafePublicUrlSync(`https://${req.url ?? ""}`);
              const portPart = target.port ? Number(target.port) : 443;
              const resolved = await resolveAndValidatePublicHost(target.hostname);
              const first = resolved[0];
              if (!first) throw new Error("No resolved public address");
              const upstream = net.connect(
                {
                  host: first.address,
                  port: Number.isFinite(portPart) && portPart > 0 ? portPart : 443,
                  family: first.family,
                },
                () => {
                  clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
                  if (head.length > 0) upstream.write(head);
                  upstream.pipe(clientSocket);
                  clientSocket.pipe(upstream);
                },
              );
              upstream.setTimeout(15_000, () => upstream.destroy());
              if (
                "setTimeout" in clientSocket &&
                typeof (clientSocket as net.Socket).setTimeout === "function"
              ) {
                (clientSocket as net.Socket).setTimeout(15_000, () => clientSocket.destroy());
              }
              upstream.on("error", () => clientSocket.destroy());
              clientSocket.on("error", () => upstream.destroy());
            } catch (err) {
              blockedReason = err instanceof Error ? err.message : String(err);
              clientSocket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
              clientSocket.destroy();
            }
          });

          try {
            await new Promise<void>((resolve, reject) => {
              proxyServer.once("error", reject);
              proxyServer.listen(0, "127.0.0.1", () => {
                proxyServer.off("error", reject);
                resolve();
              });
            });
            const proxyPort = (proxyServer.address() as AddressInfo).port;
            const { stdout } = await execFileAsync(
              ytDlp,
              [
                "--dump-single-json",
                "--skip-download",
                "--no-warnings",
                "--no-playlist",
                "--proto",
                "https,http",
                "--proxy",
                `http://sapbot:${proxySecret}@127.0.0.1:${proxyPort}`,
                "--",
                parsed.toString(),
              ],
              { timeout: 12_000, maxBuffer: 512 * 1024, signal: ctx.signal },
            );
            const meta = JSON.parse(stdout) as Record<string, unknown>;
            return JSON.stringify(
              {
                url: parsed.toString(),
                host: parsed.hostname,
                title: typeof meta.title === "string" ? meta.title : null,
                author:
                  typeof meta.uploader === "string"
                    ? meta.uploader
                    : typeof meta.channel === "string"
                      ? meta.channel
                      : null,
                durationSeconds: typeof meta.duration === "number" ? meta.duration : null,
                description: typeof meta.description === "string" ? meta.description.slice(0, 1200) : null,
                thumbnailUrl: typeof meta.thumbnail === "string" ? meta.thumbnail : null,
                viewCount: typeof meta.view_count === "number" ? meta.view_count : null,
                hasSubtitles:
                  Boolean(meta.subtitles && Object.keys(meta.subtitles as object).length > 0) ||
                  Boolean(
                    meta.automatic_captions && Object.keys(meta.automatic_captions as object).length > 0,
                  ),
                sourceTool: "yt-dlp",
              },
              null,
              2,
            );
          } catch {
            if (blockedReason) {
              throw new Error(blockedReason);
            }
            // Fall back cleanly to HTTP / oEmbed metadata extraction
          } finally {
            for (const sock of activeSockets) {
              sock.destroy();
            }
            await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
          }
        }

        // YouTube oEmbed fallback
        if (/(?:^|\.)(?:youtube\.com|youtu\.be)$/i.test(parsed.hostname)) {
          try {
            const { response: oembedRes } = await safePublicFetch(
              `https://www.youtube.com/oembed?url=${encodeURIComponent(parsed.toString())}&format=json`,
              { signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(10_000)]) },
            );
            if (oembedRes.ok) {
              const oem = (await oembedRes.json()) as Record<string, unknown>;
              result.title = typeof oem.title === "string" ? oem.title : null;
              result.author = typeof oem.author_name === "string" ? oem.author_name : null;
              result.thumbnailUrl = typeof oem.thumbnail_url === "string" ? oem.thumbnail_url : null;
              result.sourceTool = "youtube-oembed";
            }
          } catch {
            // Continue to HTML fallback
          }
        }

        try {
          const { response: pageRes } = await safePublicFetch(parsed.toString(), {
            allowHttp: true,
            headers: { "User-Agent": "SapBot/1.0" },
            signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(10_000)]),
          });
          const ct = pageRes.headers.get("content-type") ?? "";
          if (ct.startsWith("video/") || ct.includes("application/octet-stream")) {
            result.contentType = ct;
            result.contentLength = pageRes.headers.get("content-length");
          } else if (ct.includes("html")) {
            const html = await readResponseTextBounded(pageRes, 200_000);
            const titleMatch =
              html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i) ??
              html.match(/<title[^>]*>([^<]+)<\/title>/i);
            const descMatch = html.match(
              /<meta\s+(?:property=["']og:description["']|name=["']description["'])\s+content=["']([^"']+)["']/i,
            );
            const imgMatch = html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i);
            if (!result.title && titleMatch?.[1]) result.title = decodeHtmlEntities(titleMatch[1]);
            if (descMatch?.[1]) result.description = decodeHtmlEntities(descMatch[1]).slice(0, 1000);
            if (!result.thumbnailUrl && imgMatch?.[1]) result.thumbnailUrl = imgMatch[1];
          }
        } catch {
          // Return whatever metadata we already captured
        }

        return JSON.stringify(result, null, 2);
      },
    },
  ];
}
