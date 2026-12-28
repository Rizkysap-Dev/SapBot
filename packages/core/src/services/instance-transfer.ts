import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  lstat as lstatAsync,
  mkdtemp as mkdtempAsync,
  open as openFileAsync,
  readdir as readdirAsync,
  readFile as readFileAsync,
  rm as rmAsync,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { deflateRaw, deflateRawSync, inflateRawSync } from "node:zlib";
import {
  type Agent,
  type BundleConflictResolution,
  type BundleImportConflict,
  type BundleImportOptions,
  BundleImportOptionsSchema,
  type BundleImportPreview,
  type BundleImportResult,
  type BundlePreviewItem,
  type BundleRollbackResult,
  type BundleSkillFile,
  type ConfigImportBatchSummary,
  type FullBackupManifest,
  FullBackupManifestSchema,
  type FullBackupSkippedFile,
  formatSkillMarkdown as formatStandardSkillMarkdown,
  type InstallMarketplaceSkillInput,
  type InstanceBundle,
  InstanceBundleSchema,
  type McpServer,
  type PersonalSettings,
  PersonalSettingsSchema,
  type PromptTemplate,
  parseSkillFrontmatter,
  type RoutineItem,
  type ServerSettings,
  ServerSettingsSchema,
  type SkillSourcePreviewItem,
  type SkillSummary,
  type UpdateAgentInput,
  type Workflow,
} from "@sapbot/contracts";
import type {
  ConfigImportBatchAgentUndo,
  ConfigImportBatchEntityUndo,
  ConfigImportBatchRecord,
  ConfigImportBatchSkillUndo,
  SapBotDatabase,
} from "../storage/database.js";
import { safePublicFetch } from "../tools/network-security.js";
import { isWithinDir } from "../tools/tool-security.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import { scanSkillSecurityRisks, snapshotSkillMutation } from "./skill-curator.js";
import { inspectAndExtractSkillZip, upsertSkillsLockEntry } from "./skill-package-guard.js";

export function installSkillMarkdown(
  workspaceManager: WorkspaceManager,
  agentWorkspacePath: string | null,
  input: InstallMarketplaceSkillInput,
): SkillSummary {
  const safeSlug = input.slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!safeSlug) {
    throw new Error("Invalid skill slug.");
  }

  const skillsParentDir = agentWorkspacePath
    ? path.join(agentWorkspacePath, ".sapbot", "skills")
    : workspaceManager.sharedSkillsRoot;
  const baseDir = path.join(skillsParentDir, safeSlug);

  const cleanName = input.name.replace(/\r?\n/g, " ").trim();
  const cleanDesc = input.description.replace(/\r?\n/g, " ").trim();
  const markdown = formatStandardSkillMarkdown({
    name: cleanName,
    description: cleanDesc,
    instructions: input.instructions,
  });

  const securityScan = scanSkillSecurityRisks(markdown);
  if (securityScan.verdict === "dangerous") {
    const reasons = securityScan.findings
      .filter((f) => f.severity === "dangerous")
      .map((f) => f.detail)
      .join("; ");
    throw new Error(`Blocked unsafe skill "${cleanName}": ${reasons}`);
  }

  mkdirSync(baseDir, { recursive: true });
  const skillFile = path.join(baseDir, "SKILL.md");
  const beforeContent = existsSync(skillFile) ? readFileSync(skillFile, "utf8") : null;
  writeFileSync(skillFile, markdown, "utf8");
  snapshotSkillMutation({
    skillsDir: skillsParentDir,
    slug: safeSlug,
    targetPath: skillFile,
    action: "install",
    beforeContent,
    afterContent: markdown,
    note: `Installed skill markdown (${cleanName})`,
  });

  return {
    name: cleanName,
    description: cleanDesc,
    path: skillFile,
    scope: agentWorkspacePath ? "agent" : "shared",
  };
}

/**
 * Installs a multi-file skill archive (.zip) after strict zip-bomb, symlink,
 * executable-bit, path-traversal, security scan, and SKILL.md validation, and pins its SHA-256 hash
 * in `skills-lock.json`.
 */
export function installSkillZipPackage(
  workspaceManager: WorkspaceManager,
  agentWorkspacePath: string | null,
  zipBytes: Uint8Array,
  sourceLabel = "local-zip",
): SkillSummary & { computedHash: string; fileCount: number } {
  const inspected = inspectAndExtractSkillZip(zipBytes);
  const scannableExt = /\.(?:md|txt|sh|bash|zsh|py|js|ts|mjs|cjs|ps1)$/iu;
  for (const file of inspected.files) {
    if (!scannableExt.test(file.relativePath)) continue;
    const text = Buffer.from(file.content).toString("utf8");
    const scan = scanSkillSecurityRisks(text);
    if (scan.verdict === "dangerous") {
      const reasons = scan.findings
        .filter((f) => f.severity === "dangerous")
        .map((f) => f.detail)
        .join("; ");
      throw new Error(`Blocked unsafe skill package "${inspected.name}" (${file.relativePath}): ${reasons}`);
    }
  }

  const skillsParentDir = agentWorkspacePath
    ? path.join(agentWorkspacePath, ".sapbot", "skills")
    : workspaceManager.sharedSkillsRoot;
  const skillRootDir = path.join(skillsParentDir, inspected.slug);
  const skillFilePath = path.join(skillRootDir, "SKILL.md");
  const beforeSkillMd = existsSync(skillFilePath) ? readFileSync(skillFilePath, "utf8") : null;
  mkdirSync(skillRootDir, { recursive: true });

  for (const file of inspected.files) {
    const destPath = path.resolve(skillRootDir, file.relativePath);
    if (!isWithinDir(destPath, skillRootDir)) {
      throw new Error(`Resolved skill file path escapes skill directory: ${file.relativePath}`);
    }
    mkdirSync(path.dirname(destPath), { recursive: true });
    writeFileSync(destPath, file.content);
  }

  const afterSkillMd = existsSync(skillFilePath) ? readFileSync(skillFilePath, "utf8") : null;
  snapshotSkillMutation({
    skillsDir: skillsParentDir,
    slug: inspected.slug,
    targetPath: skillFilePath,
    action: "install",
    beforeContent: beforeSkillMd,
    afterContent: afterSkillMd,
    note: `Installed skill zip package from ${sourceLabel}`,
  });

  const lockPath = path.join(skillsParentDir, "skills-lock.json");
  upsertSkillsLockEntry(lockPath, inspected.slug, {
    source: sourceLabel,
    sourceType: sourceLabel.startsWith("http") ? "url" : "zip",
    skillPath: skillRootDir,
    computedHash: inspected.computedHash,
    updatedAt: new Date().toISOString(),
  });

  return {
    name: inspected.name,
    description: inspected.description,
    path: path.join(skillRootDir, "SKILL.md"),
    scope: agentWorkspacePath ? "agent" : "shared",
    computedHash: inspected.computedHash,
    fileCount: inspected.files.length,
  };
}

export function buildInstanceBundle(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  appVersion: string,
): InstanceBundle {
  const agents = db.listAgents();
  const agentNameById = new Map(agents.map((a) => [a.id, a.name]));

  const skills: BundleSkillFile[] = [];
  const seenSkillPaths = new Set<string>();

  for (const agent of agents) {
    for (const skill of workspaceManager.listSkills(agent.workspacePath)) {
      if (seenSkillPaths.has(skill.path) || !existsSync(skill.path)) continue;
      seenSkillPaths.add(skill.path);
      skills.push({
        slug: path.basename(path.dirname(skill.path)),
        scope: skill.scope,
        agentName: skill.scope === "agent" ? agent.name : null,
        content: readFileSync(skill.path, "utf8"),
      });
    }
  }

  for (const skill of workspaceManager.listSkills(workspaceManager.sharedRoot)) {
    if (seenSkillPaths.has(skill.path) || !existsSync(skill.path)) continue;
    seenSkillPaths.add(skill.path);
    skills.push({
      slug: path.basename(path.dirname(skill.path)),
      scope: "shared",
      agentName: null,
      content: readFileSync(skill.path, "utf8"),
    });
  }

  const allRoutines = agents.flatMap((agent) => db.listRoutines(agent.id));

  return {
    format: "sapbot-bundle-v1",
    version: 1,
    appVersion,
    exportedAt: new Date().toISOString(),
    personalSettings: db.getPersonalSettings(),
    serverSettings: (() => {
      const settings = db.getServerSettings();
      const scrubProxyUrl = (rawUrl: string): string => {
        const trimmed = rawUrl.trim();
        if (!trimmed) return "";
        try {
          const parsed = new URL(trimmed);
          parsed.username = "";
          parsed.password = "";
          return parsed.toString();
        } catch {
          return trimmed.replace(/:\/\/[^/@]+@/g, "://");
        }
      };
      return {
        ...settings,
        customProviders: settings.customProviders.map((cp) => ({
          ...cp,
          apiKeyHasValue: false,
        })),
        browserProfiles: settings.browserProfiles.map((bp) => ({
          ...bp,
          proxyUrl: scrubProxyUrl(bp.proxyUrl),
        })),
        hostedSites: [],
        auditLogs: [],
      };
    })(),
    agents: agents.map((a) => {
      const runtimePolicy = (a as { runtimePolicy?: Record<string, unknown> }).runtimePolicy;
      return {
        id: a.id,
        name: a.name,
        role: a.role,
        ...(a.description ? { description: a.description } : {}),
        accent: a.accent,
        avatarShape: a.avatarShape,
        chatColor: a.chatColor,
        chatColorLight: a.chatColorLight,
        providerId: a.providerId,
        model: a.model || null,
        reasoningEffort: a.reasoningEffort,
        systemPrompt: a.systemPrompt,
        ...(a.mandatePolicy !== undefined ? { mandatePolicy: a.mandatePolicy } : {}),
        ...(a.systemPromptLocked !== undefined ? { systemPromptLocked: a.systemPromptLocked } : {}),
        permissionMode: a.permissionMode,
        executionSandbox: a.executionSandbox,
        computerUse: a.computerUse,
        allowAutomation: a.allowAutomation,
        allowNewChat: a.allowNewChat,
        quickAcknowledgement: a.quickAcknowledgement,
        busyMessageMode: a.busyMessageMode,
        browserProfile: a.browserProfile ?? null,
        allowedFolders: a.allowedFolders,
        excludedFolders: a.excludedFolders,
        maxTurnsPerHour: a.maxTurnsPerHour,
        monthlyBudgetUsd: a.monthlyBudgetUsd,
        budgetWarnPercent: a.budgetWarnPercent,
        budgetHardStopEnabled: a.budgetHardStopEnabled,
        parentAgentName: a.parentAgentId ? (agentNameById.get(a.parentAgentId) ?? null) : null,
        goals: a.goals,
        ...(runtimePolicy ? { runtimePolicy } : {}),
      };
    }),
    mcpServers: db.listMcpServers().map((s) => ({
      name: s.name,
      transport: s.transport,
      command: s.command,
      args: s.args,
      env: {},
      url: s.url,
      headers: {},
      enabled: s.enabled,
    })),
    promptTemplates: db.listPromptTemplates().map((tpl) => ({
      command: tpl.command,
      title: tpl.title,
      body: tpl.content,
      description: tpl.description,
    })),
    routines: allRoutines.map((r) => ({
      agentName: agentNameById.get(r.agentId) ?? "",
      name: r.name,
      intervalMinutes: r.intervalMinutes,
      cronExpression: r.cronExpression,
      prompt: r.prompt,
      enabled: r.enabled,
    })),
    workflows: db.listWorkflows().map((w) => ({
      name: w.name,
      description: w.description,
      steps: w.steps,
      nodes: w.nodes,
      edges: w.edges,
      webhookSlug: w.webhookSlug,
    })),
    skills,
  };
}

const PROTECTED_IMPORT_SERVER_KEYS = new Set([
  "remoteControlRequireApproval",
  "remoteDesktopEnabled",
  "customAcpAgents",
  "customProviders",
  "hostedSites",
  "browserProfiles",
]);

function normalizeKey(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function normalizeSkillSlug(rawSlug: string): string {
  return rawSlug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
}

function buildSkillItemKey(skill: BundleSkillFile, slug: string): string {
  return `${skill.scope}::${normalizeKey(skill.agentName) || "shared"}::${slug}`;
}

function buildRoutineItemKey(agentName: string, name: string): string {
  return `${normalizeKey(agentName)}::${normalizeKey(name)}`;
}

interface PlannedBundleImport {
  bundle: InstanceBundle;
  options: BundleImportOptions;
  includePersonal: boolean;
  includeServer: boolean;
  stagedActivation: boolean;
  personalKeys: string[];
  safeServerPatch: Record<string, unknown>;
  serverKeys: string[];
  ignoredProtectedServerKeys: string[];
  agentsToCreate: InstanceBundle["agents"];
  mcpToCreate: InstanceBundle["mcpServers"];
  promptsToCreate: Array<{ command: string; title: string; description: string; body: string }>;
  routinesToCreate: Array<{
    routine: InstanceBundle["routines"][number];
    targetAgentId?: string;
    targetAgentName: string;
    resolvedEnabled: boolean;
    isPendingNewAgent: boolean;
  }>;
  workflowsToCreate: InstanceBundle["workflows"];
  skillsToWrite: Array<{
    skill: BundleSkillFile;
    slug: string;
    scope: "shared" | "agent";
    targetAgentId?: string;
    targetAgentName: string | null;
    existedBefore: boolean;
  }>;
  items: BundlePreviewItem[];
  conflicts: BundleImportConflict[];
  warnings: string[];
  counts: BundleImportPreview["counts"];
  existingAgents: Array<{ id: string; name: string; role: string }>;
}

function buildResolutionMap(
  resolutions: BundleConflictResolution[] | undefined,
): Map<string, BundleConflictResolution> {
  const map = new Map<string, BundleConflictResolution>();
  for (const res of resolutions ?? []) {
    map.set(res.conflictId, res);
  }
  return map;
}

function resolveMappedTargetAgent(
  resolution: BundleConflictResolution | undefined,
  existingById: Map<string, { id: string; name: string }>,
  existingByName: Map<string, { id: string; name: string }>,
  plannedNewAgentsByName: Map<string, { name: string }>,
): { kind: "existing"; id: string; name: string } | { kind: "new"; name: string } | null {
  if (resolution?.action !== "map_agent") return null;
  if (resolution.targetAgentId) {
    const byId = existingById.get(resolution.targetAgentId);
    if (byId) return { kind: "existing", id: byId.id, name: byId.name };
  }
  if (resolution.targetAgentName) {
    const key = normalizeKey(resolution.targetAgentName);
    const byName = existingByName.get(key);
    if (byName) return { kind: "existing", id: byName.id, name: byName.name };
    const planned = plannedNewAgentsByName.get(key);
    if (planned) return { kind: "new", name: planned.name };
  }
  return null;
}

function planInstanceBundleImport(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  rawBundle: unknown,
  rawOptions?: BundleImportOptions,
): PlannedBundleImport {
  const bundle = InstanceBundleSchema.parse(rawBundle);
  const options = BundleImportOptionsSchema.parse(rawOptions ?? {});
  const include = options.include ?? {};

  const includePersonal = include.personalSettings ?? true;
  const includeServer = include.serverSettings ?? true;
  const includeAgents = include.agents ?? true;
  const includeMcp = include.mcpServers ?? true;
  const includePrompts = include.promptTemplates ?? true;
  const includeRoutines = include.routines ?? true;
  const includeWorkflows = include.workflows ?? true;
  const includeSkills = include.skills ?? true;
  const stagedActivation = options.stagedActivation ?? true;

  const resolutionMap = buildResolutionMap(options.conflictResolutions);

  const selectedAgentSet = options.selectedAgents ? new Set(options.selectedAgents.map(normalizeKey)) : null;
  const selectedMcpSet = options.selectedMcpServers
    ? new Set(options.selectedMcpServers.map(normalizeKey))
    : null;
  const selectedPromptSet = options.selectedPromptCommands
    ? new Set(options.selectedPromptCommands.map((c) => normalizeKey(c).replace(/^\/+/, "")))
    : null;
  const selectedRoutineSet = options.selectedRoutines
    ? new Set(options.selectedRoutines.map(normalizeKey))
    : null;
  const selectedWorkflowSet = options.selectedWorkflows
    ? new Set(options.selectedWorkflows.map(normalizeKey))
    : null;
  const selectedSkillSet = options.selectedSkills ? new Set(options.selectedSkills.map(normalizeKey)) : null;

  const personalKeys = includePersonal ? Object.keys(bundle.personalSettings) : [];
  const rawServerRecord = bundle.serverSettings as Record<string, unknown>;
  const ignoredProtectedServerKeys = includeServer
    ? Object.keys(rawServerRecord).filter((k) => PROTECTED_IMPORT_SERVER_KEYS.has(k))
    : [];
  const safeServerPatch: Record<string, unknown> = {};
  if (includeServer) {
    for (const [k, v] of Object.entries(rawServerRecord)) {
      if (!PROTECTED_IMPORT_SERVER_KEYS.has(k)) {
        safeServerPatch[k] = v;
      }
    }
  }
  const serverKeys = Object.keys(safeServerPatch);

  const existingAgents = db.listAgents();
  const existingById = new Map(existingAgents.map((a) => [a.id, a]));
  const existingByName = new Map(existingAgents.map((a) => [normalizeKey(a.name), a]));

  const items: BundlePreviewItem[] = [];
  const conflicts: BundleImportConflict[] = [];
  const warnings: string[] = [];

  const agentsToCreate: InstanceBundle["agents"] = [];
  const plannedNewAgentsByName = new Map<string, InstanceBundle["agents"][number]>();
  let agentsSkip = 0;

  if (includeAgents) {
    for (const spec of bundle.agents) {
      const key = normalizeKey(spec.name);
      if (selectedAgentSet && !selectedAgentSet.has(key) && !selectedAgentSet.has(normalizeKey(spec.id))) {
        agentsSkip += 1;
        items.push({
          component: "agent",
          key,
          title: spec.name,
          subtitle: spec.role,
          action: "skip",
          stagedInactive: false,
        });
        continue;
      }
      if (existingByName.has(key) || plannedNewAgentsByName.has(key)) {
        const conflictId = `agent::${key}`;
        agentsSkip += 1;
        conflicts.push({
          conflictId,
          type: "existing_agent_name",
          component: "agent",
          itemKey: key,
          title: spec.name,
          sourceAgentName: spec.name,
          reason: `Agent "${spec.name}" already exists in this instance and will not be duplicated.`,
          severity: "info",
          defaultAction: "skip",
          allowedActions: ["skip"],
        });
        items.push({
          component: "agent",
          key,
          title: spec.name,
          subtitle: spec.role,
          action: "skip",
          stagedInactive: false,
          conflictId,
        });
        continue;
      }
      plannedNewAgentsByName.set(key, spec);
      agentsToCreate.push(spec);
      items.push({
        component: "agent",
        key,
        title: spec.name,
        subtitle: spec.role,
        action: "create",
        stagedInactive: false,
      });
    }
  }

  const existingMcpNames = new Set(db.listMcpServers().map((s) => normalizeKey(s.name)));
  const mcpToCreate: InstanceBundle["mcpServers"] = [];
  let mcpSkip = 0;

  if (includeMcp) {
    for (const srv of bundle.mcpServers) {
      const key = normalizeKey(srv.name);
      if (selectedMcpSet && !selectedMcpSet.has(key)) {
        mcpSkip += 1;
        items.push({
          component: "mcpServer",
          key,
          title: srv.name,
          subtitle: srv.transport,
          action: "skip",
          stagedInactive: false,
        });
        continue;
      }
      if (existingMcpNames.has(key)) {
        const conflictId = `mcp::${key}`;
        mcpSkip += 1;
        conflicts.push({
          conflictId,
          type: "existing_mcp_name",
          component: "mcpServer",
          itemKey: key,
          title: srv.name,
          reason: `MCP app "${srv.name}" already exists and will be skipped.`,
          severity: "info",
          defaultAction: "skip",
          allowedActions: ["skip"],
        });
        items.push({
          component: "mcpServer",
          key,
          title: srv.name,
          subtitle: srv.transport,
          action: "skip",
          stagedInactive: false,
          conflictId,
        });
        continue;
      }
      existingMcpNames.add(key);
      mcpToCreate.push(srv);
      const willBeActive = stagedActivation
        ? Boolean(options.activateMcpServers)
        : srv.transport === "stdio"
          ? false
          : srv.enabled;
      items.push({
        component: "mcpServer",
        key,
        title: srv.name,
        subtitle: `${srv.transport}${willBeActive ? " (active)" : " (staged inactive)"}`,
        action: "create",
        stagedInactive: !willBeActive,
      });
    }
  }

  const existingCommands = new Set(db.listPromptTemplates().map((p) => normalizeKey(p.command)));
  const promptsToCreate: Array<{ command: string; title: string; description: string; body: string }> = [];
  let promptsSkip = 0;

  if (includePrompts) {
    for (const tpl of bundle.promptTemplates) {
      const cmd = tpl.command.trim().replace(/^\/+/, "").toLowerCase();
      if (!cmd) continue;
      if (selectedPromptSet && !selectedPromptSet.has(cmd)) {
        promptsSkip += 1;
        items.push({
          component: "promptTemplate",
          key: cmd,
          title: `/${cmd}`,
          subtitle: tpl.title,
          action: "skip",
          stagedInactive: false,
        });
        continue;
      }
      if (existingCommands.has(cmd)) {
        const conflictId = `prompt::${cmd}`;
        promptsSkip += 1;
        conflicts.push({
          conflictId,
          type: "existing_prompt_command",
          component: "promptTemplate",
          itemKey: cmd,
          title: `/${cmd}`,
          reason: `Prompt command "/${cmd}" already exists and will be skipped.`,
          severity: "info",
          defaultAction: "skip",
          allowedActions: ["skip"],
        });
        items.push({
          component: "promptTemplate",
          key: cmd,
          title: `/${cmd}`,
          subtitle: tpl.title,
          action: "skip",
          stagedInactive: false,
          conflictId,
        });
        continue;
      }
      existingCommands.add(cmd);
      promptsToCreate.push({ command: cmd, title: tpl.title, description: tpl.description, body: tpl.body });
      items.push({
        component: "promptTemplate",
        key: cmd,
        title: `/${cmd}`,
        subtitle: tpl.title,
        action: "create",
        stagedInactive: false,
      });
    }
  }

  const existingRoutineKeys = new Set(
    existingAgents.flatMap((a) => db.listRoutines(a.id).map((r) => `${a.id}::${normalizeKey(r.name)}`)),
  );
  const newRoutineDedupKeys = new Set<string>();
  const routinesToCreate: PlannedBundleImport["routinesToCreate"] = [];
  let routinesConflictOrSkip = 0;

  if (includeRoutines) {
    for (const routine of bundle.routines) {
      const itemKey = buildRoutineItemKey(routine.agentName, routine.name);
      if (
        selectedRoutineSet &&
        !selectedRoutineSet.has(itemKey) &&
        !selectedRoutineSet.has(normalizeKey(routine.name))
      ) {
        routinesConflictOrSkip += 1;
        items.push({
          component: "routine",
          key: itemKey,
          title: routine.name,
          subtitle: `Target: ${routine.agentName || "(none)"}`,
          action: "skip",
          stagedInactive: false,
        });
        continue;
      }

      const sourceAgentKey = normalizeKey(routine.agentName);
      const existingTarget = sourceAgentKey ? existingByName.get(sourceAgentKey) : undefined;
      const newTarget = sourceAgentKey ? plannedNewAgentsByName.get(sourceAgentKey) : undefined;
      const conflictId = `routine::${itemKey}`;
      const resolution = resolutionMap.get(conflictId);

      let targetAgentId: string | undefined;
      let targetAgentName: string | undefined;
      let isPendingNewAgent = false;

      if (existingTarget) {
        targetAgentId = existingTarget.id;
        targetAgentName = existingTarget.name;
      } else if (newTarget) {
        targetAgentName = newTarget.name;
        isPendingNewAgent = true;
      } else {
        const mapped = resolveMappedTargetAgent(
          resolution,
          existingById,
          existingByName,
          plannedNewAgentsByName,
        );
        if (mapped) {
          if (mapped.kind === "existing") {
            targetAgentId = mapped.id;
            targetAgentName = mapped.name;
          } else {
            targetAgentName = mapped.name;
            isPendingNewAgent = true;
          }
        } else {
          routinesConflictOrSkip += 1;
          conflicts.push({
            conflictId,
            type: "missing_routine_target",
            component: "routine",
            itemKey,
            title: routine.name,
            sourceAgentName: routine.agentName || null,
            reason: `Target agent "${routine.agentName || "(unspecified)"}" does not exist and is not in the imported agents list.`,
            severity: "blocking",
            defaultAction: "skip",
            allowedActions: ["skip", "map_agent"],
          });
          items.push({
            component: "routine",
            key: itemKey,
            title: routine.name,
            subtitle: `Missing target agent "${routine.agentName || "(unspecified)"}"`,
            action: resolution?.action === "skip" ? "skip" : "conflict",
            stagedInactive: false,
            conflictId,
          });
          warnings.push(
            `Skipped routine "${routine.name}" because target agent "${routine.agentName || "(unspecified)"}" was not found.`,
          );
          continue;
        }
      }

      const dupKey = targetAgentId
        ? `${targetAgentId}::${normalizeKey(routine.name)}`
        : `new::${normalizeKey(targetAgentName)}::${normalizeKey(routine.name)}`;
      if (existingRoutineKeys.has(dupKey) || newRoutineDedupKeys.has(dupKey)) {
        const dupConflictId = `routine-dup::${dupKey}`;
        routinesConflictOrSkip += 1;
        conflicts.push({
          conflictId: dupConflictId,
          type: "existing_routine_name",
          component: "routine",
          itemKey,
          title: routine.name,
          sourceAgentName: targetAgentName,
          reason: `Routine "${routine.name}" already exists on agent "${targetAgentName}".`,
          severity: "info",
          defaultAction: "skip",
          allowedActions: ["skip"],
        });
        items.push({
          component: "routine",
          key: itemKey,
          title: routine.name,
          subtitle: `Already on ${targetAgentName}`,
          action: "skip",
          stagedInactive: false,
          targetAgentName,
          conflictId: dupConflictId,
        });
        continue;
      }

      newRoutineDedupKeys.add(dupKey);
      const resolvedEnabled = stagedActivation ? Boolean(options.activateRoutines) : routine.enabled;
      routinesToCreate.push({
        routine,
        targetAgentId,
        targetAgentName,
        resolvedEnabled,
        isPendingNewAgent,
      });
      items.push({
        component: "routine",
        key: itemKey,
        title: routine.name,
        subtitle: `Agent: ${targetAgentName}${resolvedEnabled ? "" : " (staged inactive)"}`,
        action: "create",
        stagedInactive: !resolvedEnabled,
        targetAgentName,
      });
    }
  }

  const existingWorkflows = new Set(db.listWorkflows().map((w) => normalizeKey(w.name)));
  const workflowsToCreate: InstanceBundle["workflows"] = [];
  let workflowsSkip = 0;

  if (includeWorkflows) {
    for (const wf of bundle.workflows) {
      const key = normalizeKey(wf.name);
      if (selectedWorkflowSet && !selectedWorkflowSet.has(key)) {
        workflowsSkip += 1;
        items.push({
          component: "workflow",
          key,
          title: wf.name,
          subtitle: wf.description,
          action: "skip",
          stagedInactive: false,
        });
        continue;
      }
      if (existingWorkflows.has(key)) {
        const conflictId = `workflow::${key}`;
        workflowsSkip += 1;
        conflicts.push({
          conflictId,
          type: "existing_workflow_name",
          component: "workflow",
          itemKey: key,
          title: wf.name,
          reason: `Workflow "${wf.name}" already exists and will be skipped.`,
          severity: "info",
          defaultAction: "skip",
          allowedActions: ["skip"],
        });
        items.push({
          component: "workflow",
          key,
          title: wf.name,
          subtitle: wf.description,
          action: "skip",
          stagedInactive: false,
          conflictId,
        });
        continue;
      }
      existingWorkflows.add(key);
      workflowsToCreate.push(wf);
      items.push({
        component: "workflow",
        key,
        title: wf.name,
        subtitle: wf.description,
        action: "create",
        stagedInactive: false,
      });
    }
  }

  const skillsToWrite: PlannedBundleImport["skillsToWrite"] = [];
  let skillsOverwrite = 0;
  let skillsConflictOrSkip = 0;

  if (includeSkills) {
    for (const skill of bundle.skills) {
      const slug = normalizeSkillSlug(skill.slug);
      if (!slug) continue;
      const itemKey = buildSkillItemKey(skill, slug);
      if (selectedSkillSet && !selectedSkillSet.has(itemKey) && !selectedSkillSet.has(normalizeKey(slug))) {
        skillsConflictOrSkip += 1;
        items.push({
          component: "skill",
          key: itemKey,
          title: slug,
          subtitle: `Scope: ${skill.scope}`,
          action: "skip",
          stagedInactive: false,
        });
        continue;
      }

      const conflictId = `skill::${itemKey}`;
      const resolution = resolutionMap.get(conflictId);

      let resolvedScope: "shared" | "agent" = skill.scope;
      let targetAgentId: string | undefined;
      let targetAgentName: string | null = null;
      let targetDir: string;

      if (skill.scope === "agent") {
        const agentKey = normalizeKey(skill.agentName);
        const existingTarget = agentKey ? existingByName.get(agentKey) : undefined;
        const newTarget = agentKey ? plannedNewAgentsByName.get(agentKey) : undefined;

        if (existingTarget) {
          targetAgentId = existingTarget.id;
          targetAgentName = existingTarget.name;
          targetDir = path.join(existingTarget.workspacePath, ".sapbot", "skills", slug);
        } else if (newTarget) {
          targetAgentName = newTarget.name;
          // Final path resolved after agent creation
          targetDir = path.join(workspaceManager.sharedSkillsRoot, "..", slug);
        } else {
          const mapped = resolveMappedTargetAgent(
            resolution,
            existingById,
            existingByName,
            plannedNewAgentsByName,
          );
          if (mapped) {
            if (mapped.kind === "existing") {
              const mappedAgent = existingById.get(mapped.id);
              if (!mappedAgent) continue;
              targetAgentId = mapped.id;
              targetAgentName = mapped.name;
              targetDir = path.join(mappedAgent.workspacePath, ".sapbot", "skills", slug);
            } else {
              targetAgentName = mapped.name;
              targetDir = path.join(workspaceManager.sharedSkillsRoot, "..", slug);
            }
          } else if (resolution?.action === "promote_shared") {
            resolvedScope = "shared";
            targetAgentName = null;
            targetDir = path.join(workspaceManager.sharedSkillsRoot, slug);
          } else {
            skillsConflictOrSkip += 1;
            conflicts.push({
              conflictId,
              type: "missing_skill_target",
              component: "skill",
              itemKey,
              title: slug,
              sourceAgentName: skill.agentName ?? null,
              reason: `Agent-scoped skill "${slug}" belongs to "${skill.agentName || "(unspecified)"}", which is missing in this instance.`,
              severity: "blocking",
              defaultAction: "skip",
              allowedActions: ["skip", "map_agent", "promote_shared"],
            });
            items.push({
              component: "skill",
              key: itemKey,
              title: slug,
              subtitle: `Missing target agent "${skill.agentName || "(unspecified)"}"`,
              action: resolution?.action === "skip" ? "skip" : "conflict",
              stagedInactive: false,
              conflictId,
            });
            warnings.push(
              `Skipped agent-scoped skill "${slug}" because target agent "${skill.agentName || "(unspecified)"}" was not found.`,
            );
            continue;
          }
        }
      } else {
        targetDir = path.join(workspaceManager.sharedSkillsRoot, slug);
      }

      const resolvedExistingSkill =
        resolvedScope === "shared" || targetAgentId !== undefined
          ? existsSync(path.join(targetDir, "SKILL.md"))
          : false;

      if (resolvedExistingSkill) {
        const overwriteConflictId = `skill-overwrite::${itemKey}`;
        const overwriteRes = resolutionMap.get(overwriteConflictId) ?? resolution;
        if (overwriteRes?.action === "skip") {
          skillsConflictOrSkip += 1;
          items.push({
            component: "skill",
            key: itemKey,
            title: slug,
            subtitle: `Existing ${resolvedScope} skill skipped`,
            action: "skip",
            stagedInactive: false,
            targetAgentName,
            conflictId: overwriteConflictId,
          });
          continue;
        }
        skillsOverwrite += 1;
        conflicts.push({
          conflictId: overwriteConflictId,
          type: "existing_skill_overwrite",
          component: "skill",
          itemKey,
          title: slug,
          sourceAgentName: targetAgentName,
          reason: `Skill "${slug}" already exists in ${resolvedScope} scope and will be overwritten unless skipped.`,
          severity: "warning",
          defaultAction: "overwrite",
          allowedActions: ["overwrite", "skip"],
        });
        items.push({
          component: "skill",
          key: itemKey,
          title: slug,
          subtitle: `Overwrites existing ${resolvedScope} skill`,
          action: "overwrite",
          stagedInactive: false,
          targetAgentName,
          conflictId: overwriteConflictId,
        });
      } else {
        items.push({
          component: "skill",
          key: itemKey,
          title: slug,
          subtitle:
            resolvedScope === "agent"
              ? `Agent skill → ${targetAgentName}`
              : skill.scope === "agent"
                ? "Promoted to Shared Skill"
                : "Shared Skill",
          action: "create",
          stagedInactive: false,
          targetAgentName,
        });
      }

      skillsToWrite.push({
        skill,
        slug,
        scope: resolvedScope,
        targetAgentId,
        targetAgentName,
        existedBefore: resolvedExistingSkill,
      });
    }
  }

  const blockingConflicts = conflicts.filter((c) => c.severity === "blocking").length;
  const counts: BundleImportPreview["counts"] = {
    agentsCreate: agentsToCreate.length,
    agentsSkip,
    mcpCreate: mcpToCreate.length,
    mcpSkip,
    promptsCreate: promptsToCreate.length,
    promptsSkip,
    routinesCreate: routinesToCreate.length,
    routinesConflictOrSkip,
    workflowsCreate: workflowsToCreate.length,
    workflowsSkip,
    skillsCreate: skillsToWrite.filter((s) => !s.existedBefore).length,
    skillsOverwrite,
    skillsConflictOrSkip,
    blockingConflicts,
  };

  return {
    bundle,
    options,
    includePersonal,
    includeServer,
    stagedActivation,
    personalKeys,
    safeServerPatch,
    serverKeys,
    ignoredProtectedServerKeys,
    agentsToCreate,
    mcpToCreate,
    promptsToCreate,
    routinesToCreate,
    workflowsToCreate,
    skillsToWrite,
    items,
    conflicts,
    warnings,
    counts,
    existingAgents: existingAgents.map((a) => ({ id: a.id, name: a.name, role: a.role })),
  };
}

export function previewInstanceBundle(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  rawBundle: unknown,
  options?: BundleImportOptions,
): BundleImportPreview {
  const plan = planInstanceBundleImport(db, workspaceManager, rawBundle, {
    stagedActivation: true,
    ...options,
  });
  return {
    bundleSummary: {
      format: plan.bundle.format,
      version: plan.bundle.version,
      appVersion: plan.bundle.appVersion,
      exportedAt: plan.bundle.exportedAt,
    },
    stagedActivationDefault: plan.stagedActivation,
    counts: plan.counts,
    settingsDiff: {
      personalKeys: plan.personalKeys,
      serverKeys: plan.serverKeys,
      ignoredProtectedServerKeys: plan.ignoredProtectedServerKeys,
    },
    items: plan.items,
    conflicts: plan.conflicts,
    existingAgents: plan.existingAgents,
  };
}

export function extractBundlePayloadFromBuffer(rawBuf: Buffer): unknown {
  const isZip = rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b;
  if (isZip) {
    const files = extractZipArchive(rawBuf);
    const bundleBuf = files.get("bundle.json");
    if (!bundleBuf) {
      throw new Error("ZIP archive does not contain bundle.json.");
    }
    return JSON.parse(bundleBuf.toString("utf8"));
  }
  return JSON.parse(rawBuf.toString("utf8"));
}

function sha256Hex(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const child = (value as Record<string, unknown>)[key];
      if (child !== undefined) {
        out[key] = sortJsonValue(child);
      }
    }
    return out;
  }
  return value;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortJsonValue(value));
}

function stripAuditLogs(settings: ServerSettings): ServerSettings {
  return { ...settings, auditLogs: [] };
}

function snapshotAgentConfig(agent: Agent): string {
  return sha256Hex(
    stableStringify({
      name: agent.name,
      role: agent.role,
      description: agent.description,
      accent: agent.accent,
      avatarShape: agent.avatarShape,
      providerId: agent.providerId,
      model: agent.model,
      reasoningEffort: agent.reasoningEffort,
      chatColor: agent.chatColor,
      chatColorLight: agent.chatColorLight,
      systemPrompt: agent.systemPrompt,
      mandatePolicy: agent.mandatePolicy ?? null,
      systemPromptLocked: Boolean(agent.systemPromptLocked),
      permissionMode: agent.permissionMode,
      executionSandbox: agent.executionSandbox,
      computerUse: agent.computerUse,
      allowAutomation: agent.allowAutomation,
      allowNewChat: agent.allowNewChat,
      quickAcknowledgement: agent.quickAcknowledgement,
      busyMessageMode: agent.busyMessageMode,
      browserProfile: agent.browserProfile,
      allowedFolders: agent.allowedFolders,
      excludedFolders: agent.excludedFolders,
      maxTurnsPerHour: agent.maxTurnsPerHour,
    }),
  );
}

function snapshotMcpConfig(srv: McpServer): string {
  return sha256Hex(
    stableStringify({
      name: srv.name,
      transport: srv.transport,
      command: srv.command,
      args: srv.args,
      env: srv.env,
      url: srv.url,
      headers: srv.headers,
      enabled: srv.enabled,
    }),
  );
}

function snapshotPromptConfig(p: PromptTemplate): string {
  return sha256Hex(
    stableStringify({
      command: p.command,
      title: p.title,
      description: p.description,
      content: p.content,
    }),
  );
}

function snapshotRoutineConfig(r: RoutineItem): string {
  return sha256Hex(
    stableStringify({
      agentId: r.agentId,
      name: r.name,
      prompt: r.prompt,
      intervalMinutes: r.intervalMinutes,
      cronExpression: r.cronExpression,
      enabled: r.enabled,
    }),
  );
}

function snapshotWorkflowConfig(w: Workflow): string {
  return sha256Hex(
    stableStringify({
      name: w.name,
      description: w.description,
      steps: w.steps,
      nodes: w.nodes,
      edges: w.edges,
      webhookSlug: w.webhookSlug,
    }),
  );
}

function collectRelativeFileHashes(rootDir: string, excludeAbsPaths: Set<string>): Record<string, string> {
  const result: Record<string, string> = {};
  if (!existsSync(rootDir)) return result;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      let st: ReturnType<typeof lstatSync>;
      try {
        st = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(fullPath);
      } else if (st.isFile()) {
        const resolved = path.resolve(fullPath);
        if (excludeAbsPaths.has(resolved)) continue;
        const rel = path.relative(rootDir, resolved).split(path.sep).join("/");
        result[rel] = sha256Hex(readFileSync(resolved));
      }
    }
  };
  walk(rootDir);
  return result;
}

function pruneEmptySubdirs(rootDir: string, removeRootIfEmpty = false): void {
  const normRoot = path.resolve(rootDir);
  const walk = (dir: string, isRoot: boolean): boolean => {
    if (!existsSync(dir)) return true;
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), false);
      }
    }
    const remaining = readdirSync(dir);
    if (remaining.length === 0 && (!isRoot || removeRootIfEmpty)) {
      rmdirSync(dir);
      return true;
    }
    return remaining.length === 0;
  };
  walk(normRoot, true);
}

function cleanupPartialRestore(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  skillChanges: ConfigImportBatchSkillUndo[];
  createdWorkflowIds: string[];
  createdRoutineIds: string[];
  createdPromptIds: string[];
  createdMcpServerIds: string[];
  createdAgentIds: string[];
  createdWorkspacePaths: string[];
  personalApplied: boolean;
  beforePersonal: PersonalSettings | null;
  serverApplied: boolean;
  beforeServer: ServerSettings | null;
}): string[] {
  const cleanupErrors: string[] = [];
  const safeBase = path.resolve(params.workspaceManager.baseRoot);

  for (let i = params.skillChanges.length - 1; i >= 0; i -= 1) {
    const skillUndo = params.skillChanges[i];
    if (!skillUndo) continue;
    try {
      const resolvedDir = path.resolve(skillUndo.skillDir);
      if (!isWithinDir(resolvedDir, safeBase)) continue;
      if (skillUndo.existedBefore && skillUndo.previousContent !== null) {
        mkdirSync(resolvedDir, { recursive: true });
        writeFileSync(skillUndo.skillFilePath, skillUndo.previousContent, "utf8");
      } else {
        if (existsSync(skillUndo.skillFilePath)) {
          rmSync(skillUndo.skillFilePath, { force: true });
        }
        if (!skillUndo.dirExistedBefore && existsSync(resolvedDir)) {
          pruneEmptySubdirs(resolvedDir, true);
        }
      }
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  for (let i = params.createdWorkflowIds.length - 1; i >= 0; i -= 1) {
    const id = params.createdWorkflowIds[i];
    if (!id) continue;
    try {
      params.db.deleteWorkflow(id);
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  for (let i = params.createdRoutineIds.length - 1; i >= 0; i -= 1) {
    const id = params.createdRoutineIds[i];
    if (!id) continue;
    try {
      params.db.deleteRoutine(id);
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  for (let i = params.createdPromptIds.length - 1; i >= 0; i -= 1) {
    const id = params.createdPromptIds[i];
    if (!id) continue;
    try {
      params.db.deletePromptTemplate(id);
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  for (let i = params.createdMcpServerIds.length - 1; i >= 0; i -= 1) {
    const id = params.createdMcpServerIds[i];
    if (!id) continue;
    try {
      params.db.deleteMcpServer(id);
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  for (let i = params.createdAgentIds.length - 1; i >= 0; i -= 1) {
    const id = params.createdAgentIds[i];
    if (!id) continue;
    try {
      params.db.deleteAgent(id);
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  for (let i = params.createdWorkspacePaths.length - 1; i >= 0; i -= 1) {
    const wsPath = params.createdWorkspacePaths[i];
    if (!wsPath) continue;
    try {
      const wsResolved = path.resolve(wsPath);
      if (isWithinDir(wsResolved, safeBase) && existsSync(wsResolved)) {
        pruneEmptySubdirs(wsResolved, true);
      }
    } catch (err) {
      cleanupErrors.push(err instanceof Error ? err.message : String(err));
    }
  }

  try {
    if (params.personalApplied && params.beforePersonal) {
      params.db.restoreSettingsSnapshot({ personalSettings: params.beforePersonal });
    }
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    if (params.serverApplied && params.beforeServer) {
      params.db.restoreSettingsSnapshot({ serverSettings: params.beforeServer });
    }
  } catch (err) {
    cleanupErrors.push(err instanceof Error ? err.message : String(err));
  }

  return cleanupErrors;
}

export function restoreInstanceBundle(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  rawBundle: unknown,
  options?: BundleImportOptions,
): BundleImportResult {
  const plan = planInstanceBundleImport(db, workspaceManager, rawBundle, options);

  const beforePersonal = plan.personalKeys.length > 0 ? db.getPersonalSettings() : null;
  const beforeServer = plan.serverKeys.length > 0 ? stripAuditLogs(db.getServerSettings()) : null;

  let personalApplied = false;
  let serverApplied = false;
  const createdAgents: Array<{ id: string; workspacePath: string; configSignature: string }> = [];
  const createdWorkspacePaths: string[] = [];
  const createdAgentsByName = new Map<string, { id: string; workspacePath: string }>();
  const createdMcpSnapshots: ConfigImportBatchEntityUndo[] = [];
  const createdPromptSnapshots: ConfigImportBatchEntityUndo[] = [];
  const createdRoutineSnapshots: ConfigImportBatchEntityUndo[] = [];
  const createdWorkflowSnapshots: ConfigImportBatchEntityUndo[] = [];
  const skillChanges: ConfigImportBatchSkillUndo[] = [];
  let downgradedPrivilegedAgents = 0;

  let batchId = "";
  try {
    if (plan.personalKeys.length > 0) {
      db.updatePersonalSettings(plan.bundle.personalSettings);
      personalApplied = true;
    }
    if (plan.serverKeys.length > 0) {
      db.updateServerSettings(plan.safeServerPatch);
      serverApplied = true;
    }

    for (const spec of plan.agentsToCreate) {
      const id = randomUUID();
      const workspacePath = workspaceManager.ensureAgentWorkspace(spec.name, id);
      createdWorkspacePaths.push(workspacePath);
      if (spec.permissionMode === "full-access" || spec.computerUse) {
        downgradedPrivilegedAgents += 1;
      }
      const { agent } = db.createAgent({
        id,
        name: spec.name,
        role: spec.role,
        description: spec.description,
        accent: spec.accent,
        avatarShape: spec.avatarShape,
        chatColor: spec.chatColor,
        chatColorLight: spec.chatColorLight,
        providerId: spec.providerId,
        model: spec.model ?? "",
        systemPrompt: spec.systemPrompt,
        mandatePolicy: spec.mandatePolicy,
        systemPromptLocked: spec.systemPromptLocked,
        permissionMode: "workspace-only",
        executionSandbox: spec.executionSandbox ?? "host",
        allowedFolders: spec.allowedFolders,
        excludedFolders: spec.excludedFolders,
        workspacePath,
      });
      const agentUndo = {
        id: agent.id,
        workspacePath: agent.workspacePath,
        configSignature: snapshotAgentConfig(agent),
      };
      createdAgents.push(agentUndo);

      const patch: Record<string, unknown> = {
        id: agent.id,
        computerUse: false,
        ...(spec.browserProfile ? { browserProfile: spec.browserProfile } : {}),
        ...(spec.reasoningEffort ? { reasoningEffort: spec.reasoningEffort } : {}),
        ...(spec.allowAutomation !== undefined ? { allowAutomation: spec.allowAutomation } : {}),
        ...(spec.allowNewChat !== undefined ? { allowNewChat: spec.allowNewChat } : {}),
        ...(spec.quickAcknowledgement !== undefined
          ? { quickAcknowledgement: spec.quickAcknowledgement }
          : {}),
        ...(spec.busyMessageMode ? { busyMessageMode: spec.busyMessageMode } : {}),
        ...(spec.maxTurnsPerHour !== undefined ? { maxTurnsPerHour: spec.maxTurnsPerHour } : {}),
        ...(spec.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: spec.monthlyBudgetUsd } : {}),
        ...(spec.budgetWarnPercent !== undefined ? { budgetWarnPercent: spec.budgetWarnPercent } : {}),
        ...(spec.budgetHardStopEnabled !== undefined
          ? { budgetHardStopEnabled: spec.budgetHardStopEnabled }
          : {}),
        ...(spec.goals !== undefined ? { goals: spec.goals } : {}),
        ...(spec.runtimePolicy ? { runtimePolicy: spec.runtimePolicy } : {}),
      };
      const updated = db.updateAgent(patch as UpdateAgentInput);
      agentUndo.configSignature = snapshotAgentConfig(updated);
      createdAgentsByName.set(normalizeKey(updated.name), {
        id: updated.id,
        workspacePath: updated.workspacePath,
      });
    }

    const existingAgentsByName = new Map(db.listAgents().map((a) => [normalizeKey(a.name), a.id]));
    for (const spec of plan.agentsToCreate) {
      if (!spec.parentAgentName) continue;
      const childEntry = createdAgentsByName.get(normalizeKey(spec.name));
      const parentId =
        createdAgentsByName.get(normalizeKey(spec.parentAgentName))?.id ??
        existingAgentsByName.get(normalizeKey(spec.parentAgentName));
      if (!childEntry || !parentId || childEntry.id === parentId) continue;
      try {
        const linked = db.updateAgent({ id: childEntry.id, parentAgentId: parentId });
        const undoRec = createdAgents.find((u) => u.id === childEntry.id);
        if (undoRec) {
          undoRec.configSignature = snapshotAgentConfig(linked);
        }
      } catch {
        // Skip invalid hierarchy edges rather than failing the whole bundle restore
      }
    }

    for (const srv of plan.mcpToCreate) {
      const enabled = plan.stagedActivation
        ? Boolean(plan.options.activateMcpServers)
        : srv.transport === "stdio"
          ? false
          : srv.enabled;
      const created = db.createMcpServer({
        name: srv.name,
        transport: srv.transport,
        command: srv.command ?? undefined,
        args: srv.args,
        env: srv.env,
        url: srv.url ?? undefined,
        headers: srv.headers,
        enabled,
      });
      createdMcpSnapshots.push({
        id: created.id,
        configSignature: snapshotMcpConfig(created),
      });
    }

    for (const tpl of plan.promptsToCreate) {
      const created = db.createPromptTemplate({
        command: tpl.command,
        title: tpl.title,
        description: tpl.description,
        content: tpl.body,
      });
      createdPromptSnapshots.push({
        id: created.id,
        configSignature: snapshotPromptConfig(created),
      });
    }

    for (const entry of plan.routinesToCreate) {
      const resolvedAgentId =
        entry.targetAgentId ?? createdAgentsByName.get(normalizeKey(entry.targetAgentName))?.id;
      if (!resolvedAgentId) continue;
      const created = db.createRoutine({
        agentId: resolvedAgentId,
        name: entry.routine.name,
        intervalMinutes: entry.routine.intervalMinutes,
        cronExpression: entry.routine.cronExpression,
        prompt: entry.routine.prompt,
        enabled: entry.resolvedEnabled,
      });
      createdRoutineSnapshots.push({
        id: created.id,
        configSignature: snapshotRoutineConfig(created),
      });
    }

    const sourceAgentIdToTargetId = new Map<string, string>();
    for (const bundleAgent of plan.bundle.agents) {
      if (!bundleAgent.id) continue;
      const targetId =
        createdAgentsByName.get(normalizeKey(bundleAgent.name))?.id ??
        existingAgentsByName.get(normalizeKey(bundleAgent.name));
      if (targetId) {
        sourceAgentIdToTargetId.set(bundleAgent.id, targetId);
      }
    }
    const usedWebhookSlugs = new Set(
      db
        .listWorkflows()
        .map((w) => w.webhookSlug?.trim())
        .filter((s): s is string => Boolean(s)),
    );
    const allocateUniqueSlug = (rawSlug: string | null | undefined): string | null | undefined => {
      const trimmed = rawSlug?.trim();
      if (!trimmed) return rawSlug;
      if (!usedWebhookSlugs.has(trimmed)) {
        usedWebhookSlugs.add(trimmed);
        return trimmed;
      }
      let suffix = 2;
      let candidate = `${trimmed}-${suffix}`;
      while (usedWebhookSlugs.has(candidate)) {
        suffix += 1;
        candidate = `${trimmed}-${suffix}`;
      }
      usedWebhookSlugs.add(candidate);
      return candidate;
    };

    for (const wf of plan.workflowsToCreate) {
      const remappedSteps = wf.steps.map((step) => ({
        ...step,
        agentId: sourceAgentIdToTargetId.get(step.agentId) ?? step.agentId,
      }));
      const remappedNodes = wf.nodes.map((node) => ({
        ...node,
        ...(node.agentId ? { agentId: sourceAgentIdToTargetId.get(node.agentId) ?? node.agentId } : {}),
      }));
      const created = db.createWorkflow({
        name: wf.name,
        description: wf.description,
        steps: remappedSteps,
        nodes: remappedNodes,
        edges: wf.edges,
        webhookSlug: allocateUniqueSlug(wf.webhookSlug),
      });
      createdWorkflowSnapshots.push({
        id: created.id,
        configSignature: snapshotWorkflowConfig(created),
      });
    }

    for (const entry of plan.skillsToWrite) {
      let targetDir: string;
      if (entry.scope === "agent") {
        const targetWorkspace =
          (entry.targetAgentId ? db.getAgent(entry.targetAgentId)?.workspacePath : undefined) ??
          createdAgentsByName.get(normalizeKey(entry.targetAgentName))?.workspacePath;
        if (!targetWorkspace) continue;
        targetDir = path.join(targetWorkspace, ".sapbot", "skills", entry.slug);
      } else {
        targetDir = path.join(workspaceManager.sharedSkillsRoot, entry.slug);
      }
      const skillFilePath = path.join(targetDir, "SKILL.md");
      const dirExistedBefore = existsSync(targetDir);
      const existedBefore = existsSync(skillFilePath);
      const previousContent = existedBefore ? readFileSync(skillFilePath, "utf8") : null;
      const skillUndo: ConfigImportBatchSkillUndo = {
        skillDir: targetDir,
        skillFilePath,
        existedBefore,
        previousContent,
        dirExistedBefore,
        writtenContentHash: sha256Hex(entry.skill.content),
      };
      skillChanges.push(skillUndo);
      mkdirSync(targetDir, { recursive: true });
      writeFileSync(skillFilePath, entry.skill.content, "utf8");
    }

    const stagedInactiveMcpServers = plan.mcpToCreate.filter((srv) => {
      const enabled = plan.stagedActivation
        ? Boolean(plan.options.activateMcpServers)
        : srv.transport === "stdio"
          ? false
          : srv.enabled;
      return !enabled;
    }).length;
    const stagedInactiveRoutines = plan.routinesToCreate.filter((entry) => {
      const resolvedAgentId =
        entry.targetAgentId ?? createdAgentsByName.get(normalizeKey(entry.targetAgentName))?.id;
      return Boolean(resolvedAgentId) && !entry.resolvedEnabled;
    }).length;

    const afterPersonalSettings = personalApplied ? db.getPersonalSettings() : null;
    const afterServerSettings = serverApplied ? stripAuditLogs(db.getServerSettings()) : null;
    const skillFilePathSet = new Set(skillChanges.map((item) => path.resolve(item.skillFilePath)));
    const createdAgentSnapshots: ConfigImportBatchAgentUndo[] = createdAgents.map((agent) => ({
      ...agent,
      initialWorkspaceFiles: collectRelativeFileHashes(agent.workspacePath, skillFilePathSet),
    }));

    batchId = randomUUID();
    const batchRecord: ConfigImportBatchRecord = {
      id: batchId,
      sourceLabel:
        plan.options.sourceLabel?.trim() ||
        `Bundle (${plan.bundle.appVersion}, ${plan.bundle.exportedAt.slice(0, 10)})`,
      appliedAt: new Date().toISOString(),
      status: "applied",
      rolledBackAt: null,
      stagedInactiveRoutines,
      stagedInactiveMcpServers,
      settingsUpdated: plan.personalKeys.length > 0 || plan.serverKeys.length > 0,
      personalUpdatedKeys: plan.personalKeys,
      beforePersonalSettings: beforePersonal,
      afterPersonalSettings,
      serverUpdatedKeys: plan.serverKeys,
      beforeServerSettings: beforeServer,
      afterServerSettings,
      createdAgentIds: createdAgents.map((a) => a.id),
      createdMcpServerIds: createdMcpSnapshots.map((m) => m.id),
      createdPromptIds: createdPromptSnapshots.map((p) => p.id),
      createdRoutineIds: createdRoutineSnapshots.map((r) => r.id),
      createdWorkflowIds: createdWorkflowSnapshots.map((w) => w.id),
      createdAgentSnapshots,
      createdMcpSnapshots,
      createdPromptSnapshots,
      createdRoutineSnapshots,
      createdWorkflowSnapshots,
      skillChanges,
    };
    db.saveConfigImportBatch(batchRecord);

    const securityNote =
      downgradedPrivilegedAgents > 0
        ? ` (${downgradedPrivilegedAgents} agent(s) restored as workspace-only with computerUse disabled for safety)`
        : "";
    const skippedNote =
      plan.warnings.length > 0
        ? ` (${plan.warnings.length} item(s) skipped due to unresolved target conflicts)`
        : "";

    return {
      ok: true,
      summary: `Imported ${createdAgents.length} agent(s), ${skillChanges.length} skill(s), ${createdRoutineSnapshots.length} routine(s), ${createdWorkflowSnapshots.length} workflow(s), ${createdPromptSnapshots.length} prompt(s), and ${createdMcpSnapshots.length} MCP app(s).${securityNote}${skippedNote}`,
      importedAgents: createdAgents.length,
      importedMcpServers: createdMcpSnapshots.length,
      importedPromptTemplates: createdPromptSnapshots.length,
      importedRoutines: createdRoutineSnapshots.length,
      importedWorkflows: createdWorkflowSnapshots.length,
      importedSkills: skillChanges.length,
      batchId,
      stagedInactiveRoutines,
      stagedInactiveMcpServers,
      skippedConflicts: plan.warnings.length,
      warnings: plan.warnings,
    };
  } catch (err) {
    const origMessage = err instanceof Error ? err.message : String(err);
    const cleanupErrors = cleanupPartialRestore({
      db,
      workspaceManager,
      skillChanges,
      createdWorkflowIds: createdWorkflowSnapshots.map((w) => w.id),
      createdRoutineIds: createdRoutineSnapshots.map((r) => r.id),
      createdPromptIds: createdPromptSnapshots.map((p) => p.id),
      createdMcpServerIds: createdMcpSnapshots.map((m) => m.id),
      createdAgentIds: createdAgents.map((a) => a.id),
      createdWorkspacePaths,
      personalApplied,
      beforePersonal,
      serverApplied,
      beforeServer,
    });
    if (cleanupErrors.length > 0) {
      throw new Error(
        `Bundle import failed midway (${origMessage}); automatic recovery hit error(s): ${cleanupErrors.join("; ")}`,
      );
    }
    throw new Error(
      `Bundle import failed midway and all partial changes were automatically rolled back: ${origMessage}`,
    );
  }
}

export function listBundleImportBatches(db: SapBotDatabase): ConfigImportBatchSummary[] {
  return db.listConfigImportBatches().map((batch) => ({
    id: batch.id,
    sourceLabel: batch.sourceLabel,
    appliedAt: batch.appliedAt,
    status: batch.status,
    rolledBackAt: batch.rolledBackAt,
    stagedInactiveRoutines: batch.stagedInactiveRoutines,
    stagedInactiveMcpServers: batch.stagedInactiveMcpServers,
    counts: {
      agents: batch.createdAgentIds.length,
      mcpServers: batch.createdMcpServerIds.length,
      promptTemplates: batch.createdPromptIds.length,
      routines: batch.createdRoutineIds.length,
      workflows: batch.createdWorkflowIds.length,
      skills: batch.skillChanges.length,
      settingsUpdated: batch.settingsUpdated,
    },
    canRollback: batch.canRollback,
    externalSideEffects: batch.externalSideEffects,
  }));
}

export function rollbackBundleImportBatch(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  batchId: string,
): BundleRollbackResult {
  const batch = db.getConfigImportBatch(batchId);
  if (!batch) {
    return {
      ok: false,
      batchId,
      summary: `Import batch not found: ${batchId}`,
      revertedAgents: 0,
      revertedMcpServers: 0,
      revertedPromptTemplates: 0,
      revertedRoutines: 0,
      revertedWorkflows: 0,
      revertedSkills: 0,
      revertedSettings: false,
      blockedReason: "Import batch does not exist.",
      externalSideEffects: [],
      preservedPostImportChanges: [],
    };
  }
  if (batch.status === "rolled_back") {
    return {
      ok: false,
      batchId,
      summary: `Import batch ${batchId} has already been rolled back.`,
      revertedAgents: 0,
      revertedMcpServers: 0,
      revertedPromptTemplates: 0,
      revertedRoutines: 0,
      revertedWorkflows: 0,
      revertedSkills: 0,
      revertedSettings: false,
      blockedReason: "Batch was already rolled back.",
      externalSideEffects: [],
      preservedPostImportChanges: [],
    };
  }
  if (batch.externalSideEffects.length > 0) {
    return {
      ok: false,
      batchId,
      summary: `Cannot roll back import batch "${batch.sourceLabel}" because side effects have already occurred.`,
      revertedAgents: 0,
      revertedMcpServers: 0,
      revertedPromptTemplates: 0,
      revertedRoutines: 0,
      revertedWorkflows: 0,
      revertedSkills: 0,
      revertedSettings: false,
      blockedReason: "External side effects or agent execution already happened after this import.",
      externalSideEffects: batch.externalSideEffects,
      preservedPostImportChanges: [],
    };
  }

  const preservedPostImportChanges: string[] = [];

  const routineSnapMap = new Map((batch.createdRoutineSnapshots ?? []).map((s) => [s.id, s]));
  let revertedRoutines = 0;
  for (const id of batch.createdRoutineIds) {
    const snap = routineSnapMap.get(id);
    const current = db.getRoutine(id);
    if (snap && current && snapshotRoutineConfig(current) !== snap.configSignature) {
      preservedPostImportChanges.push(`routine "${current.name}" (modified after import)`);
      continue;
    }
    if (db.deleteRoutine(id)) revertedRoutines += 1;
  }

  const workflowSnapMap = new Map((batch.createdWorkflowSnapshots ?? []).map((s) => [s.id, s]));
  let revertedWorkflows = 0;
  for (const id of batch.createdWorkflowIds) {
    const snap = workflowSnapMap.get(id);
    const current = db.getWorkflow(id);
    if (snap && current && snapshotWorkflowConfig(current) !== snap.configSignature) {
      preservedPostImportChanges.push(`workflow "${current.name}" (modified after import)`);
      continue;
    }
    if (db.deleteWorkflow(id)) revertedWorkflows += 1;
  }

  const promptSnapMap = new Map((batch.createdPromptSnapshots ?? []).map((s) => [s.id, s]));
  const existingPromptById = new Map(db.listPromptTemplates().map((p) => [p.id, p]));
  let revertedPromptTemplates = 0;
  for (const id of batch.createdPromptIds) {
    const snap = promptSnapMap.get(id);
    const current = existingPromptById.get(id);
    if (snap && current && snapshotPromptConfig(current) !== snap.configSignature) {
      preservedPostImportChanges.push(`prompt "/${current.command}" (modified after import)`);
      continue;
    }
    if (db.deletePromptTemplate(id)) revertedPromptTemplates += 1;
  }

  const mcpSnapMap = new Map((batch.createdMcpSnapshots ?? []).map((s) => [s.id, s]));
  let revertedMcpServers = 0;
  for (const id of batch.createdMcpServerIds) {
    const snap = mcpSnapMap.get(id);
    const current = db.getMcpServer(id);
    if (snap && current && snapshotMcpConfig(current) !== snap.configSignature) {
      preservedPostImportChanges.push(`MCP server "${current.name}" (modified after import)`);
      continue;
    }
    if (db.deleteMcpServer(id)) revertedMcpServers += 1;
  }

  let revertedSkills = 0;
  const safeBase = path.resolve(workspaceManager.baseRoot);
  const trackedSkillFilePaths = new Set<string>();
  for (const skillUndo of batch.skillChanges) {
    const resolvedDir = path.resolve(skillUndo.skillDir);
    const resolvedSkillFile = path.resolve(skillUndo.skillFilePath);
    trackedSkillFilePaths.add(resolvedSkillFile);
    if (!isWithinDir(resolvedDir, safeBase)) continue;
    const skillLabel = path.basename(resolvedDir);
    if (!existsSync(resolvedSkillFile)) {
      if (skillUndo.existedBefore) {
        preservedPostImportChanges.push(`skill "${skillLabel}/SKILL.md" (deleted after import)`);
      } else if (!skillUndo.dirExistedBefore && existsSync(resolvedDir)) {
        const remainingFiles = collectRelativeFileHashes(resolvedDir, new Set());
        if (Object.keys(remainingFiles).length > 0) {
          preservedPostImportChanges.push(
            `extra files in skill "${skillLabel}" (${Object.keys(remainingFiles).join(", ")})`,
          );
        } else {
          pruneEmptySubdirs(resolvedDir, true);
        }
      }
      continue;
    }

    const currentHash = sha256Hex(readFileSync(resolvedSkillFile));
    if (skillUndo.writtenContentHash && currentHash !== skillUndo.writtenContentHash) {
      preservedPostImportChanges.push(`skill "${skillLabel}/SKILL.md" (modified after import)`);
      continue;
    }

    if (skillUndo.existedBefore && skillUndo.previousContent !== null) {
      mkdirSync(resolvedDir, { recursive: true });
      writeFileSync(resolvedSkillFile, skillUndo.previousContent, "utf8");
      revertedSkills += 1;
    } else {
      rmSync(resolvedSkillFile, { force: true });
      revertedSkills += 1;
      if (!skillUndo.dirExistedBefore && existsSync(resolvedDir)) {
        const remainingFiles = collectRelativeFileHashes(resolvedDir, new Set());
        if (Object.keys(remainingFiles).length > 0) {
          preservedPostImportChanges.push(
            `extra files in skill "${skillLabel}" (${Object.keys(remainingFiles).join(", ")})`,
          );
        } else {
          pruneEmptySubdirs(resolvedDir, true);
        }
      }
    }
  }

  const agentSnapMap = new Map((batch.createdAgentSnapshots ?? []).map((s) => [s.id, s]));
  let revertedAgents = 0;
  for (const agentId of batch.createdAgentIds) {
    const agent = db.getAgent(agentId);
    const snap = agentSnapMap.get(agentId);
    const wsPath = agent?.workspacePath ?? snap?.workspacePath;
    if (wsPath) {
      const wsResolved = path.resolve(wsPath);
      if (isWithinDir(wsResolved, safeBase) && existsSync(wsResolved)) {
        const currentFiles = collectRelativeFileHashes(wsResolved, trackedSkillFilePaths);
        const initialFiles = snap?.initialWorkspaceFiles ?? {};
        const preservedFiles: string[] = [];
        const trackedSkillSubtreeFiles = new Set(
          batch.skillChanges.map((s) => path.resolve(s.skillDir)).filter((d) => isWithinDir(d, wsResolved)),
        );
        for (const [rel, curHash] of Object.entries(currentFiles)) {
          const absFile = path.resolve(wsResolved, rel);
          const insidePreservedSkillDir = Array.from(trackedSkillSubtreeFiles).some((skillDir) =>
            isWithinDir(absFile, skillDir),
          );
          if (insidePreservedSkillDir) continue;
          if (initialFiles[rel] !== undefined && initialFiles[rel] === curHash) {
            rmSync(absFile, { force: true });
          } else {
            preservedFiles.push(rel);
          }
        }
        if (preservedFiles.length > 0) {
          preservedPostImportChanges.push(
            `workspace files for "${agent?.name ?? agentId}" (${preservedFiles.join(", ")})`,
          );
        }
        pruneEmptySubdirs(wsResolved, true);
      }
    }

    if (snap && agent && snapshotAgentConfig(agent) !== snap.configSignature) {
      preservedPostImportChanges.push(`agent "${agent.name}" (modified after import)`);
      continue;
    }
    if (db.deleteAgent(agentId)) {
      revertedAgents += 1;
    }
  }

  let revertedSettings = false;
  if (batch.settingsUpdated) {
    if (batch.afterPersonalSettings && batch.beforePersonalSettings) {
      const currentPersonal = db.getPersonalSettings();
      const beforeRecord = batch.beforePersonalSettings as Record<string, unknown>;
      const afterRecord = batch.afterPersonalSettings as Record<string, unknown>;
      const currentRecord = currentPersonal as Record<string, unknown>;
      const keysToCheck =
        batch.personalUpdatedKeys && batch.personalUpdatedKeys.length > 0
          ? batch.personalUpdatedKeys
          : Object.keys(beforeRecord);
      const nextPersonal: Record<string, unknown> = { ...currentRecord };
      let personalRevertedCount = 0;
      for (const key of keysToCheck) {
        if (stableStringify(currentRecord[key]) !== stableStringify(afterRecord[key])) {
          preservedPostImportChanges.push(`personalSettings.${key}`);
          continue;
        }
        if (Object.hasOwn(beforeRecord, key)) {
          nextPersonal[key] = beforeRecord[key];
        } else {
          delete nextPersonal[key];
        }
        personalRevertedCount += 1;
      }
      if (personalRevertedCount > 0) {
        db.restoreSettingsSnapshot({
          personalSettings: PersonalSettingsSchema.parse(nextPersonal),
        });
        revertedSettings = true;
      }
    } else if (batch.beforePersonalSettings) {
      db.restoreSettingsSnapshot({ personalSettings: batch.beforePersonalSettings });
      revertedSettings = true;
    }

    if (batch.afterServerSettings && batch.beforeServerSettings) {
      const currentServer = stripAuditLogs(db.getServerSettings());
      const beforeRecord = stripAuditLogs(batch.beforeServerSettings) as Record<string, unknown>;
      const afterRecord = stripAuditLogs(batch.afterServerSettings) as Record<string, unknown>;
      const currentRecord = currentServer as Record<string, unknown>;
      const keysToCheck =
        batch.serverUpdatedKeys && batch.serverUpdatedKeys.length > 0
          ? batch.serverUpdatedKeys
          : Object.keys(beforeRecord).filter((k) => k !== "auditLogs");
      const nextServer: Record<string, unknown> = { ...currentRecord };
      let serverRevertedCount = 0;
      for (const key of keysToCheck) {
        if (key === "auditLogs") continue;
        if (stableStringify(currentRecord[key]) !== stableStringify(afterRecord[key])) {
          preservedPostImportChanges.push(`serverSettings.${key}`);
          continue;
        }
        if (Object.hasOwn(beforeRecord, key)) {
          nextServer[key] = beforeRecord[key];
        } else {
          delete nextServer[key];
        }
        serverRevertedCount += 1;
      }
      if (serverRevertedCount > 0) {
        db.restoreSettingsSnapshot({
          serverSettings: ServerSettingsSchema.parse(nextServer),
        });
        revertedSettings = true;
      }
    } else if (batch.beforeServerSettings) {
      db.restoreSettingsSnapshot({ serverSettings: batch.beforeServerSettings });
      revertedSettings = true;
    }
  }

  db.markConfigImportBatchRolledBack(batch.id, new Date().toISOString());

  const preservedNote =
    preservedPostImportChanges.length > 0
      ? ` Preserved ${preservedPostImportChanges.length} post-import modification(s): ${preservedPostImportChanges.join("; ")}.`
      : "";

  return {
    ok: true,
    batchId: batch.id,
    summary: `Rolled back "${batch.sourceLabel}": reverted ${revertedAgents} agent(s), ${revertedSkills} skill(s), ${revertedRoutines} routine(s), ${revertedWorkflows} workflow(s), ${revertedPromptTemplates} prompt(s), ${revertedMcpServers} MCP app(s).${preservedNote}`,
    revertedAgents,
    revertedMcpServers,
    revertedPromptTemplates,
    revertedRoutines,
    revertedWorkflows,
    revertedSkills,
    revertedSettings,
    blockedReason: null,
    externalSideEffects: [],
    preservedPostImportChanges,
  };
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = (CRC32_TABLE[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const deflateRawAsync = promisify(deflateRaw);
const scryptAsync = promisify(scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

function buildZipRecordHeaders(params: {
  nameBuf: Buffer;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  offset: number;
}): { localHeader: Buffer; centralHeader: Buffer } {
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
  localHeader.writeUInt16LE(params.method, 8);
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0, 12);
  localHeader.writeUInt32LE(params.crc, 14);
  localHeader.writeUInt32LE(params.compressedSize, 18);
  localHeader.writeUInt32LE(params.uncompressedSize, 22);
  localHeader.writeUInt16LE(params.nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0x0800, 8);
  centralHeader.writeUInt16LE(params.method, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0, 14);
  centralHeader.writeUInt32LE(params.crc, 16);
  centralHeader.writeUInt32LE(params.compressedSize, 20);
  centralHeader.writeUInt32LE(params.uncompressedSize, 24);
  centralHeader.writeUInt16LE(params.nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(params.offset, 42);

  return { localHeader, centralHeader };
}

function buildZipEocd(entryCount: number, centralSize: number, centralOffset: number): Buffer {
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);
  return eocd;
}

/** Build a standard PKZIP (.zip) archive buffer using DEFLATE compression. */
export function createZipArchive(entries: Array<{ name: string; data: Buffer | string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, "");
    const nameBuf = Buffer.from(cleanName, "utf8");
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const compressed = deflateRawSync(rawBuf);
    const useDeflate = compressed.length < rawBuf.length;
    const payload = useDeflate ? compressed : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBuf);
    const { localHeader, centralHeader } = buildZipRecordHeaders({
      nameBuf,
      method,
      crc,
      compressedSize: payload.length,
      uncompressedSize: rawBuf.length,
      offset,
    });
    localParts.push(localHeader, nameBuf, payload);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = buildZipEocd(entries.length, centralBuf.length, offset);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

type ZipStreamSource = { name: string; data: Buffer | string } | { name: string; filePath: string };

/**
 * Streams ZIP entry reads and DEFLATE compression one file at a time onto disk so
 * exporting large workspaces avoids blocking the event loop or holding every file buffer in heap.
 */
async function writeZipFromSourcesToFileAsync(
  sources: ZipStreamSource[],
  outZipPath: string,
): Promise<{ filePath: string; byteLength: number }> {
  const centralParts: Buffer[] = [];
  let offset = 0;
  let totalBytes = 0;
  const fh = await openFileAsync(outZipPath, "w", 0o600);
  try {
    for (let i = 0; i < sources.length; i += 1) {
      const src = sources[i];
      if (!src) continue;
      const cleanName = src.name.replace(/^\/+/, "");
      const nameBuf = Buffer.from(cleanName, "utf8");
      const rawBuf =
        "filePath" in src
          ? await readFileAsync(src.filePath)
          : Buffer.isBuffer(src.data)
            ? src.data
            : Buffer.from(src.data, "utf8");
      assertRestoreEntryFits(rawBuf.length);
      totalBytes += rawBuf.length;
      assertRestoreTotalFits(totalBytes);
      const compressed = await deflateRawAsync(rawBuf);
      const useDeflate = compressed.length < rawBuf.length;
      const payload = useDeflate ? compressed : rawBuf;
      const method = useDeflate ? 8 : 0;
      const crc = crc32(rawBuf);
      const { localHeader, centralHeader } = buildZipRecordHeaders({
        nameBuf,
        method,
        crc,
        compressedSize: payload.length,
        uncompressedSize: rawBuf.length,
        offset,
      });

      for (const chunk of [localHeader, nameBuf, payload]) {
        await fh.write(chunk, 0, chunk.length, null);
      }
      centralParts.push(centralHeader, nameBuf);
      offset += localHeader.length + nameBuf.length + payload.length;

      if ((i + 1) % 8 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    const centralBuf = Buffer.concat(centralParts);
    const eocd = buildZipEocd(sources.length, centralBuf.length, offset);
    await fh.write(centralBuf, 0, centralBuf.length, null);
    await fh.write(eocd, 0, eocd.length, null);
    return {
      filePath: outZipPath,
      byteLength: offset + centralBuf.length + eocd.length,
    };
  } finally {
    await fh.close();
  }
}

const DEFAULT_MAX_ZIP_ENTRIES = 5_000;
const DEFAULT_MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_ZIP_TOTAL_BYTES = 128 * 1024 * 1024;

export interface ExtractZipOptions {
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
}

/** Extract files from a standard PKZIP (.zip) buffer (STORE or DEFLATE). */
export function extractZipArchive(zipBuffer: Buffer, options: ExtractZipOptions = {}): Map<string, Buffer> {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES;
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_ZIP_ENTRY_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES;

  const files = new Map<string, Buffer>();
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuffer.length - 65_557);
  for (let i = zipBuffer.length - 22; i >= minOffset; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP archive: missing End of Central Directory signature.");
  }

  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  if (entryCount > maxEntries) {
    throw new Error(`Archive contains too many entries (${entryCount} > ${maxEntries}).`);
  }
  let cursor = zipBuffer.readUInt32LE(eocdOffset + 16);
  let totalUncompressed = 0;

  for (let idx = 0; idx < entryCount; idx += 1) {
    if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Corrupt ZIP central directory entry.");
    }
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const localOffset = zipBuffer.readUInt32LE(cursor + 42);
    if (cursor + 46 + nameLen + extraLen + commentLen > zipBuffer.length) {
      throw new Error("Corrupt ZIP entry bounds.");
    }
    const fileName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    if (
      fileName.includes("\0") ||
      fileName.startsWith("/") ||
      fileName.startsWith("\\") ||
      /^[a-zA-Z]:/.test(fileName) ||
      fileName.split(/[/\\]/).includes("..")
    ) {
      throw new Error(`Unsafe archive entry path: ${fileName}`);
    }
    if (fileName.endsWith("/")) continue;
    if (localOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Corrupt local header for ${fileName}`);
    }
    if (uncompressedSize > maxEntryBytes) {
      throw new Error(`Archive entry too large: ${fileName}`);
    }
    const lNameLen = zipBuffer.readUInt16LE(localOffset + 26);
    const lExtraLen = zipBuffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart < 0 || compressedSize < 0 || dataStart + compressedSize > zipBuffer.length) {
      throw new Error(`Corrupt compressed payload bounds for ${fileName}`);
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported ZIP compression method (${method}) for ${fileName}`);
    }
    const rawSlice = zipBuffer.subarray(dataStart, dataStart + compressedSize);
    const content =
      method === 0 ? Buffer.from(rawSlice) : inflateRawSync(rawSlice, { maxOutputLength: maxEntryBytes });
    if (crc32(content) !== expectedCrc) {
      throw new Error(`Corrupt archive entry (CRC32 mismatch): ${fileName}`);
    }
    totalUncompressed += content.byteLength;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error("Archive exceeds maximum total uncompressed size.");
    }
    files.set(fileName, content);
  }
  return files;
}

export function exportInstanceZipBuffer(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  appVersion = "0.11.0",
): Buffer {
  return archiveInstanceBundle(buildInstanceBundle(db, workspaceManager, appVersion));
}

export function archiveInstanceBundle(bundle: InstanceBundle): Buffer {
  const entries: Array<{ name: string; data: Buffer | string }> = [
    { name: "bundle.json", data: JSON.stringify(bundle, null, 2) },
    {
      name: "README.txt",
      data: `SapBot Instance Backup Archive\nExported: ${bundle.exportedAt}\nFormat: ${bundle.format}\nAgents: ${bundle.agents.length}\nSkills: ${bundle.skills.length}\n`,
    },
  ];
  const usedSkillPaths = new Set<string>();
  for (const skill of bundle.skills) {
    const slug = skill.slug.replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
    if (!slug) continue;
    const scopePrefix =
      skill.scope === "agent" && skill.agentName
        ? `agent-${skill.agentName.replace(/[^a-z0-9-]+/gi, "-").toLowerCase()}`
        : "shared";
    let dirName = slug;
    let entryName = `skills/${dirName}/SKILL.md`;
    if (usedSkillPaths.has(entryName)) {
      dirName = `${scopePrefix}-${slug}`;
      entryName = `skills/${dirName}/SKILL.md`;
    }
    let counter = 2;
    while (usedSkillPaths.has(entryName)) {
      entryName = `skills/${dirName}-${counter++}/SKILL.md`;
    }
    usedSkillPaths.add(entryName);
    entries.push({
      name: entryName,
      data: skill.content,
    });
  }
  return createZipArchive(entries);
}

export function importInstanceZipBuffer(
  db: SapBotDatabase,
  workspaceManager: WorkspaceManager,
  zipBuffer: Buffer,
  options?: BundleImportOptions,
): BundleImportResult {
  const files = extractZipArchive(zipBuffer);
  const bundleBuf = files.get("bundle.json");
  if (!bundleBuf) {
    throw new Error("ZIP archive does not contain bundle.json.");
  }
  const parsed: unknown = JSON.parse(bundleBuf.toString("utf8"));
  return restoreInstanceBundle(db, workspaceManager, parsed, options);
}

async function readSkillResponseBounded(res: Response, maxBytes: number): Promise<string> {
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

function normalizeSkillSourceInput(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?:\/.*)?$/.test(trimmed) && !trimmed.includes("://")) {
    return `https://github.com/${trimmed}`;
  }
  return trimmed;
}

interface DiscoveredRemoteSkillRef {
  slug: string;
  skillMdUrl: string;
}

async function discoverGitHubSkillRefs(
  owner: string,
  repo: string,
  branchHint?: string,
  subpathHint?: string,
): Promise<DiscoveredRemoteSkillRef[]> {
  const refs: DiscoveredRemoteSkillRef[] = [];
  const branches = branchHint ? [branchHint] : ["main", "master"];

  if (subpathHint) {
    const cleanSub = subpathHint.replace(/^\/+|\/+$/g, "");
    const isFile = /skill\.md$/i.test(cleanSub);
    const dirPath = isFile ? cleanSub.replace(/\/?skill\.md$/i, "") : cleanSub;
    const branch = branches[0] ?? "main";
    const slug = (dirPath.split("/").filter(Boolean).pop() || repo)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-");
    refs.push({
      slug: slug || "remote-skill",
      skillMdUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${dirPath ? `${dirPath}/` : ""}SKILL.md`,
    });
    return refs;
  }

  // Query GitHub Trees API to discover both root SKILL.md AND multi-skill repos (skills/*/SKILL.md, .agents/skills/*/SKILL.md, etc.)
  for (const branch of branches) {
    try {
      const treeUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
      const { response: res } = await safePublicFetch(treeUrl, {
        allowHttp: false,
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "SapBot-Skill-Installer/1.0",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        continue;
      }
      const treeJson = (await res.json()) as {
        tree?: Array<{ path?: string; type?: string }>;
      };
      const entries = Array.isArray(treeJson.tree) ? treeJson.tree : [];
      const skillMdEntries = entries.filter(
        (e) =>
          e.type === "blob" &&
          typeof e.path === "string" &&
          /(?:^|\/)SKILL\.md$/i.test(e.path) &&
          !e.path.includes("node_modules/"),
      );
      if (skillMdEntries.length > 0) {
        for (const item of skillMdEntries.slice(0, 40)) {
          const filePath = item.path ?? "";
          const dirPath = filePath.includes("/") ? filePath.slice(0, filePath.lastIndexOf("/")) : "";
          const slug = (dirPath.split("/").filter(Boolean).pop() || repo)
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .replace(/^-+|-+$/g, "");
          refs.push({
            slug: slug || "remote-skill",
            skillMdUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`,
          });
        }
        return refs;
      }
    } catch {
      // Fall back to direct raw URL probes
    }
  }

  for (const branch of branches) {
    refs.push({
      slug: repo.toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "remote-skill",
      skillMdUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/SKILL.md`,
    });
  }
  return refs;
}

/**
 * Inspects a GitHub repo (`owner/repo` or URL) or direct HTTPS `SKILL.md` URL without writing to disk,
 * returning all discovered skills, their metadata, and security scan findings for pre-install review.
 */
export async function inspectSkillSource(rawInput: string): Promise<SkillSourcePreviewItem[]> {
  const normalized = normalizeSkillSourceInput(rawInput);
  const parsed = new URL(normalized);
  if (parsed.protocol !== "https:") {
    throw new Error("Only https:// skill URLs or GitHub owner/repo shorthands are supported.");
  }
  const host = parsed.hostname.toLowerCase();

  let refs: DiscoveredRemoteSkillRef[] = [];
  if (host === "github.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 2) {
      const owner = parts[0] ?? "";
      const repo = (parts[1] ?? "").replace(/\.git$/, "");
      if (parts[2] === "blob" && parts.length >= 5) {
        const branch = parts[3];
        const rest = parts.slice(4).join("/");
        refs = [
          {
            slug:
              (rest.split("/").slice(0, -1).pop() || repo).toLowerCase().replace(/[^a-z0-9-]+/g, "-") ||
              "remote-skill",
            skillMdUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${rest}`,
          },
        ];
      } else if (parts[2] === "tree" && parts.length >= 4) {
        refs = await discoverGitHubSkillRefs(owner, repo, parts[3], parts.slice(4).join("/"));
      } else {
        refs = await discoverGitHubSkillRefs(owner, repo);
      }
    }
  }
  if (refs.length === 0) {
    const fallbackSlug =
      parsed.pathname
        .split("/")
        .filter((s) => s && !/^skill\.md$/i.test(s) && s !== "main" && s !== "master")
        .pop()
        ?.toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-") || "remote-skill";
    refs = [{ slug: fallbackSlug, skillMdUrl: parsed.toString() }];
  }

  const items: SkillSourcePreviewItem[] = [];
  const seenSlugs = new Set<string>();
  for (const ref of refs) {
    try {
      const { response: res } = await safePublicFetch(ref.skillMdUrl, {
        allowHttp: false,
        headers: { "User-Agent": "SapBot-Skill-Installer/1.0" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        continue;
      }
      const markdown = await readSkillResponseBounded(res, 200_000);
      if (!markdown.trim()) continue;
      const fm = parseSkillFrontmatter(markdown, ref.slug);
      const slug =
        (fm.name || ref.slug)
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "") || ref.slug;
      if (seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      const scan = scanSkillSecurityRisks(markdown);
      items.push({
        slug,
        name: fm.name || ref.slug,
        description: fm.description || `Skill from ${parsed.hostname}`,
        sourceUrl: ref.skillMdUrl,
        markdown,
        bundledFiles: [],
        securityPassed: scan.verdict !== "dangerous",
        securityFindings: scan.findings.map((f) => ({
          id: f.rule,
          severity: (f.severity === "dangerous" ? "high" : "medium") as "high" | "medium",
          message: f.detail,
        })),
      });
    } catch {
      // Try next candidate ref
    }
  }

  if (items.length === 0) {
    throw new Error(`Could not find any SKILL.md at ${normalized}`);
  }
  return items;
}

/**
 * Install one or more SKILL.md entries from a GitHub repository (`owner/repo` or URL)
 * or direct raw SKILL.md HTTPS URL, including multi-skill repositories.
 */
export async function installSkillFromUrl(
  workspaceManager: WorkspaceManager,
  agentWorkspacePath: string | null,
  rawUrl: string,
  options?: { selectedSlugs?: string[] },
): Promise<SkillSummary> {
  const discovered = await inspectSkillSource(rawUrl);
  const selectedSet =
    options?.selectedSlugs && options.selectedSlugs.length > 0
      ? new Set(options.selectedSlugs.map((s) => s.trim().toLowerCase()))
      : null;
  const targets = selectedSet
    ? discovered.filter((item) => selectedSet.has(item.slug.toLowerCase()))
    : discovered.slice(0, 1);
  if (targets.length === 0) {
    throw new Error("None of the selected skill slugs were found in the repository.");
  }

  let lastInstalled: SkillSummary | null = null;
  for (const item of targets) {
    const parsed = parseSkillFrontmatter(item.markdown, item.name);
    lastInstalled = installSkillMarkdown(workspaceManager, agentWorkspacePath, {
      slug: item.slug,
      name: item.name,
      description: item.description,
      instructions: parsed.body || item.markdown,
    });
  }
  if (!lastInstalled) {
    throw new Error(`Could not install skill from ${rawUrl}`);
  }
  return lastInstalled;
}

const FULL_BACKUP_SKIP_DIRS = new Set(["node_modules", ".git", ".venv", "__pycache__"]);
const MAX_FULL_BACKUP_FILE_BYTES = 32 * 1024 * 1024;
const MAX_FULL_BACKUP_WORKSPACE_FILES = 4_000;
const MAX_FULL_BACKUP_TOTAL_BYTES = 256 * 1024 * 1024;

function assertNoSymlinkPathComponents(baseDir: string, targetPath: string): void {
  const rel = path.relative(baseDir, targetPath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Unsafe restore path outside target root: ${targetPath}`);
  }
  const parts = rel.split(path.sep).filter(Boolean);
  let cur = baseDir;
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      const st = lstatSync(cur);
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing backup restore through symlink path: ${cur}`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        continue;
      }
      throw err;
    }
  }
}

function checkpointSqliteFileBestEffort(dbFilePath: string): void {
  if (!existsSync(dbFilePath)) return;
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbFilePath);
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  } catch {
    // Best-effort WAL checkpoint
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close error
    }
  }
}

const MAX_REPORTED_SKIPPED_FILES = 200;
const MAX_SKIPPED_WALK_CAP = 50_000;

interface CollectedWorkspaceBackup {
  entries: Array<{ name: string; data: Buffer }>;
  skippedFiles: FullBackupSkippedFile[];
  skippedFilesCount: number;
}

function isBackupWalkItemSkipped(item: string, relPrefix: string): boolean {
  if (FULL_BACKUP_SKIP_DIRS.has(item)) return true;
  if (item.endsWith("-wal") || item.endsWith("-shm")) return true;
  // Preserve .runtime/bridges (WhatsApp Signal keys & bridge states), skip ephemeral .runtime/* subdirs
  if ((relPrefix === ".runtime" || relPrefix.endsWith("/.runtime")) && item !== "bridges") {
    return true;
  }
  return false;
}

interface WorkspaceBackupDescriptor {
  name: string;
  filePath: string;
  sizeBytes: number;
}

async function collectWorkspaceEntryDescriptorsAsync(baseRoot: string): Promise<{
  entries: WorkspaceBackupDescriptor[];
  skippedFiles: FullBackupSkippedFile[];
  skippedFilesCount: number;
}> {
  if (!existsSync(baseRoot)) {
    return { entries: [], skippedFiles: [], skippedFilesCount: 0 };
  }
  const entries: WorkspaceBackupDescriptor[] = [];
  const skippedFiles: FullBackupSkippedFile[] = [];
  let skippedFilesCount = 0;
  let totalBytes = 0;

  const recordSkip = (item: FullBackupSkippedFile) => {
    skippedFilesCount += 1;
    if (skippedFiles.length < MAX_REPORTED_SKIPPED_FILES) {
      skippedFiles.push(item);
    }
  };

  const walk = async (dir: string, relPrefix: string): Promise<void> => {
    if (skippedFilesCount >= MAX_SKIPPED_WALK_CAP) return;
    let items: string[] = [];
    try {
      items = await readdirAsync(dir);
    } catch {
      recordSkip({ path: relPrefix || ".", reason: "read_error" });
      return;
    }
    for (const item of items) {
      if (skippedFilesCount >= MAX_SKIPPED_WALK_CAP) break;
      if (isBackupWalkItemSkipped(item, relPrefix)) continue;
      const relPosix = relPrefix ? `${relPrefix}/${item}` : item;
      const fullPath = path.join(dir, item);
      let statInfo: Awaited<ReturnType<typeof lstatAsync>>;
      try {
        statInfo = await lstatAsync(fullPath);
      } catch {
        recordSkip({ path: relPosix, reason: "read_error" });
        continue;
      }
      if (statInfo.isSymbolicLink()) {
        recordSkip({ path: relPosix, reason: "symlink_skipped" });
        continue;
      }
      if (statInfo.isDirectory()) {
        await walk(fullPath, relPosix);
      } else if (statInfo.isFile()) {
        if (entries.length >= MAX_FULL_BACKUP_WORKSPACE_FILES) {
          recordSkip({ path: relPosix, reason: "exceeds_file_count_limit", sizeBytes: statInfo.size });
          continue;
        }
        if (statInfo.size > MAX_FULL_BACKUP_FILE_BYTES) {
          recordSkip({ path: relPosix, reason: "exceeds_file_limit", sizeBytes: statInfo.size });
          continue;
        }
        if (totalBytes + statInfo.size > MAX_FULL_BACKUP_TOTAL_BYTES) {
          recordSkip({ path: relPosix, reason: "exceeds_total_size_limit", sizeBytes: statInfo.size });
          continue;
        }
        totalBytes += statInfo.size;
        entries.push({
          name: `workspace/${relPosix}`,
          filePath: fullPath,
          sizeBytes: statInfo.size,
        });
      }
    }
  };

  await walk(baseRoot, "");
  return { entries, skippedFiles, skippedFilesCount };
}

function collectWorkspaceEntriesForBackup(baseRoot: string): CollectedWorkspaceBackup {
  if (!existsSync(baseRoot)) {
    return { entries: [], skippedFiles: [], skippedFilesCount: 0 };
  }
  const entries: Array<{ name: string; data: Buffer }> = [];
  const skippedFiles: FullBackupSkippedFile[] = [];
  let skippedFilesCount = 0;
  let totalBytes = 0;

  const recordSkip = (item: FullBackupSkippedFile) => {
    skippedFilesCount += 1;
    if (skippedFiles.length < MAX_REPORTED_SKIPPED_FILES) {
      skippedFiles.push(item);
    }
  };

  const walk = (dir: string, relPrefix: string) => {
    if (skippedFilesCount >= MAX_SKIPPED_WALK_CAP) return;
    let items: string[] = [];
    try {
      items = readdirSync(dir);
    } catch {
      recordSkip({ path: relPrefix || ".", reason: "read_error" });
      return;
    }
    for (const item of items) {
      if (skippedFilesCount >= MAX_SKIPPED_WALK_CAP) break;
      if (isBackupWalkItemSkipped(item, relPrefix)) continue;
      const relPosix = relPrefix ? `${relPrefix}/${item}` : item;
      const fullPath = path.join(dir, item);
      let statInfo: ReturnType<typeof lstatSync>;
      try {
        statInfo = lstatSync(fullPath);
      } catch {
        recordSkip({ path: relPosix, reason: "read_error" });
        continue;
      }
      if (statInfo.isSymbolicLink()) {
        recordSkip({ path: relPosix, reason: "symlink_skipped" });
        continue;
      }
      if (statInfo.isDirectory()) {
        walk(fullPath, relPosix);
      } else if (statInfo.isFile()) {
        if (entries.length >= MAX_FULL_BACKUP_WORKSPACE_FILES) {
          recordSkip({
            path: relPosix,
            reason: "exceeds_file_count_limit",
            sizeBytes: statInfo.size,
          });
          continue;
        }
        if (statInfo.size > MAX_FULL_BACKUP_FILE_BYTES) {
          recordSkip({
            path: relPosix,
            reason: "exceeds_file_limit",
            sizeBytes: statInfo.size,
          });
          continue;
        }
        if (totalBytes + statInfo.size > MAX_FULL_BACKUP_TOTAL_BYTES) {
          recordSkip({
            path: relPosix,
            reason: "exceeds_total_size_limit",
            sizeBytes: statInfo.size,
          });
          continue;
        }
        try {
          const data = readFileSync(fullPath);
          totalBytes += data.byteLength;
          entries.push({
            name: `workspace/${relPosix}`,
            data,
          });
        } catch {
          recordSkip({
            path: relPosix,
            reason: "read_error",
            sizeBytes: statInfo.size,
          });
        }
      }
    }
  };

  walk(baseRoot, "");
  return { entries, skippedFiles, skippedFilesCount };
}

export const PORTABLE_BACKUP_ENVELOPE_FORMAT = "sapbot-encrypted-backup-v1" as const;
export const PORTABLE_BACKUP_PASS_HEADER = "x-sapbot-backup-passphrase" as const;

const BACKUP_SCRYPT_N = 16_384;
const BACKUP_SCRYPT_R = 8;
const BACKUP_SCRYPT_P = 1;
const BACKUP_SCRYPT_KEY_LEN = 32;
const BACKUP_SCRYPT_MAXMEM = 64 * 1024 * 1024;
const MIN_BACKUP_PASSPHRASE_LENGTH = 8;

export interface EncryptedPortableBackupEnvelope {
  format: typeof PORTABLE_BACKUP_ENVELOPE_FORMAT;
  algorithm: "aes-256-gcm";
  kdf: "scrypt";
  kdfParams: {
    N: number;
    r: number;
    p: number;
    keyLen: number;
  };
  saltHex: string;
  ivHex: string;
  authTagHex: string;
  plaintextSha256Hex: string;
  ciphertextBase64: string;
}

function normalizeBackupPassphrase(passphrase: string): string {
  const normalized = passphrase.trim();
  if (normalized.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
    throw new Error(
      `Portable backup passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters.`,
    );
  }
  return normalized;
}

function deriveBackupEncryptionKey(
  passphrase: string,
  salt: Buffer,
  params = { N: BACKUP_SCRYPT_N, r: BACKUP_SCRYPT_R, p: BACKUP_SCRYPT_P, keyLen: BACKUP_SCRYPT_KEY_LEN },
): Buffer {
  return scryptSync(passphrase, salt, params.keyLen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: BACKUP_SCRYPT_MAXMEM,
  });
}

function buildBackupEnvelopeAad(params: {
  format: string;
  algorithm: string;
  kdf: string;
  kdfParams: { N: number; r: number; p: number; keyLen: number };
  saltHex: string;
  ivHex: string;
  plaintextSha256Hex: string;
}): Buffer {
  return Buffer.from(
    `${params.format}|${params.algorithm}|${params.kdf}|${params.kdfParams.N}:${params.kdfParams.r}:${params.kdfParams.p}:${params.kdfParams.keyLen}|${params.saltHex}|${params.ivHex}|${params.plaintextSha256Hex}`,
    "utf8",
  );
}

function encryptPayloadWithDerivedKey(
  plaintext: Buffer,
  key: Buffer,
  salt: Buffer,
  kdfParams: { N: number; r: number; p: number; keyLen: number },
): Buffer {
  const iv = randomBytes(12);
  const saltHex = salt.toString("hex");
  const ivHex = iv.toString("hex");
  const plaintextSha256Hex = createHash("sha256").update(plaintext).digest("hex");
  const aad = buildBackupEnvelopeAad({
    format: PORTABLE_BACKUP_ENVELOPE_FORMAT,
    algorithm: "aes-256-gcm",
    kdf: "scrypt",
    kdfParams,
    saltHex,
    ivHex,
    plaintextSha256Hex,
  });

  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const envelope: EncryptedPortableBackupEnvelope = {
    format: PORTABLE_BACKUP_ENVELOPE_FORMAT,
    algorithm: "aes-256-gcm",
    kdf: "scrypt",
    kdfParams,
    saltHex,
    ivHex,
    authTagHex: authTag.toString("hex"),
    plaintextSha256Hex,
    ciphertextBase64: ciphertext.toString("base64"),
  };
  return Buffer.from(JSON.stringify(envelope, null, 2), "utf8");
}

/**
 * Encrypts a binary payload (inner ZIP or SQLite/vault-key archive) using AES-256-GCM
 * with a scrypt-derived key and authenticated header metadata.
 */
export function encryptPortableBackupPayload(plaintext: Buffer, passphrase: string): Buffer {
  const cleanPassphrase = normalizeBackupPassphrase(passphrase);
  const salt = randomBytes(16);
  const kdfParams = {
    N: BACKUP_SCRYPT_N,
    r: BACKUP_SCRYPT_R,
    p: BACKUP_SCRYPT_P,
    keyLen: BACKUP_SCRYPT_KEY_LEN,
  };
  const key = deriveBackupEncryptionKey(cleanPassphrase, salt, kdfParams);
  return encryptPayloadWithDerivedKey(plaintext, key, salt, kdfParams);
}

/**
 * Non-blocking async variant of `encryptPortableBackupPayload` using libuv scrypt worker pool.
 */
export async function encryptPortableBackupPayloadAsync(
  plaintext: Buffer,
  passphrase: string,
): Promise<Buffer> {
  const cleanPassphrase = normalizeBackupPassphrase(passphrase);
  const salt = randomBytes(16);
  const kdfParams = {
    N: BACKUP_SCRYPT_N,
    r: BACKUP_SCRYPT_R,
    p: BACKUP_SCRYPT_P,
    keyLen: BACKUP_SCRYPT_KEY_LEN,
  };
  const key = await scryptAsync(cleanPassphrase, salt, kdfParams.keyLen, {
    N: kdfParams.N,
    r: kdfParams.r,
    p: kdfParams.p,
    maxmem: BACKUP_SCRYPT_MAXMEM,
  });
  return encryptPayloadWithDerivedKey(plaintext, key, salt, kdfParams);
}

/**
 * Decrypts and verifies an encrypted portable backup envelope.
 * Fails closed with a clear error if passphrase is missing, incorrect, or payload is tampered.
 */
export function decryptPortableBackupPayload(envelopeBuffer: Buffer, passphrase?: string): Buffer {
  if (!passphrase?.trim()) {
    throw new Error(
      "Backup archive is encrypted. Provide a valid backup passphrase or recovery key to decrypt and restore.",
    );
  }
  let parsed: Partial<EncryptedPortableBackupEnvelope>;
  try {
    parsed = JSON.parse(envelopeBuffer.toString("utf8")) as Partial<EncryptedPortableBackupEnvelope>;
  } catch {
    throw new Error("Corrupt encrypted backup envelope: invalid JSON structure.");
  }

  if (
    parsed.format !== PORTABLE_BACKUP_ENVELOPE_FORMAT ||
    parsed.algorithm !== "aes-256-gcm" ||
    parsed.kdf !== "scrypt" ||
    typeof parsed.saltHex !== "string" ||
    !/^[0-9a-fA-F]{32,128}$/.test(parsed.saltHex) ||
    typeof parsed.ivHex !== "string" ||
    !/^[0-9a-fA-F]{24}$/.test(parsed.ivHex) ||
    typeof parsed.authTagHex !== "string" ||
    !/^[0-9a-fA-F]{32}$/.test(parsed.authTagHex) ||
    typeof parsed.plaintextSha256Hex !== "string" ||
    !/^[0-9a-fA-F]{64}$/.test(parsed.plaintextSha256Hex) ||
    typeof parsed.ciphertextBase64 !== "string" ||
    !parsed.kdfParams ||
    typeof parsed.kdfParams.N !== "number" ||
    typeof parsed.kdfParams.r !== "number" ||
    typeof parsed.kdfParams.p !== "number" ||
    typeof parsed.kdfParams.keyLen !== "number"
  ) {
    throw new Error("Invalid encrypted backup envelope metadata.");
  }

  const { N, r, p, keyLen } = parsed.kdfParams;
  if (
    !Number.isInteger(N) ||
    N < 1024 ||
    N > 65_536 ||
    (N & (N - 1)) !== 0 ||
    !Number.isInteger(r) ||
    r < 1 ||
    r > 32 ||
    !Number.isInteger(p) ||
    p < 1 ||
    p > 16 ||
    keyLen !== 32
  ) {
    throw new Error("Unsupported or unsafe KDF parameters in encrypted backup envelope.");
  }

  const cleanPassphrase = passphrase.trim();
  const salt = Buffer.from(parsed.saltHex, "hex");
  const iv = Buffer.from(parsed.ivHex, "hex");
  const authTag = Buffer.from(parsed.authTagHex, "hex");
  const ciphertext = Buffer.from(parsed.ciphertextBase64, "base64");
  const key = deriveBackupEncryptionKey(cleanPassphrase, salt, { N, r, p, keyLen });
  const aad = buildBackupEnvelopeAad({
    format: parsed.format,
    algorithm: parsed.algorithm,
    kdf: parsed.kdf,
    kdfParams: { N, r, p, keyLen },
    saltHex: parsed.saltHex,
    ivHex: parsed.ivHex,
    plaintextSha256Hex: parsed.plaintextSha256Hex,
  });

  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error("Failed to decrypt portable backup archive: invalid passphrase or tampered ciphertext.");
  }

  const actualHash = createHash("sha256").update(plaintext).digest();
  const expectedHash = Buffer.from(parsed.plaintextSha256Hex, "hex");
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) {
    throw new Error("Portable backup integrity check failed: SHA-256 digest mismatch.");
  }
  return plaintext;
}

export function isEncryptedPortableBackupEnvelope(buf: Buffer): boolean {
  if (buf.length < 32 || buf[0] !== 0x7b) return false;
  try {
    const head = buf.subarray(0, 512).toString("utf8");
    return head.includes(`"format"`) && head.includes(PORTABLE_BACKUP_ENVELOPE_FORMAT);
  } catch {
    return false;
  }
}

export interface ExportFullBackupParams {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  environmentId: string;
  name: string;
  mode: "local" | "vps";
  version: string;
  passphrase?: string;
}

function buildFullBackupManifest(
  params: ExportFullBackupParams,
  collected: {
    workspaceFilesCount: number;
    skippedFiles: FullBackupSkippedFile[];
    skippedFilesCount: number;
  },
  cleanPassphrase?: string,
): FullBackupManifest {
  return FullBackupManifestSchema.parse({
    format: "sapbot-full-backup-v1",
    environmentId: params.environmentId,
    name: params.name,
    mode: params.mode,
    platform: process.platform,
    version: params.version,
    exportedAt: new Date().toISOString(),
    agentsCount: params.db.listAgents().length,
    workspaceFilesCount: collected.workspaceFilesCount,
    ...(collected.skippedFilesCount > 0
      ? {
          skippedFilesCount: collected.skippedFilesCount,
          skippedFiles: collected.skippedFiles,
          incompleteBackup: true,
        }
      : {
          skippedFilesCount: 0,
          incompleteBackup: false,
        }),
    encrypted: Boolean(cleanPassphrase),
    ...(cleanPassphrase
      ? {
          encryptionAlgorithm: "aes-256-gcm",
          kdf: "scrypt",
        }
      : {}),
  });
}

export function exportFullPortableBackupZip(params: ExportFullBackupParams): Buffer {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-full-backup-"));
  try {
    const agentDataDbPath = path.join(params.workspaceManager.sharedRoot, "Data", "agent-data.db");
    checkpointSqliteFileBestEffort(agentDataDbPath);
    const exported = params.db.exportPortableBackup(path.join(tmpDir, "sapbot.db"));
    const dbBuffer = readFileSync(exported.dbPath);
    const keyBuffer = readFileSync(exported.keyFilePath);
    const collected = collectWorkspaceEntriesForBackup(params.workspaceManager.baseRoot);
    const cleanPassphrase = params.passphrase?.trim()
      ? normalizeBackupPassphrase(params.passphrase)
      : undefined;

    const manifest = buildFullBackupManifest(
      params,
      {
        workspaceFilesCount: collected.entries.length,
        skippedFiles: collected.skippedFiles,
        skippedFilesCount: collected.skippedFilesCount,
      },
      cleanPassphrase,
    );

    assertRestoreEntryFits(dbBuffer.length);
    const payloadEntries: Array<{ name: string; data: Buffer | string }> = [
      { name: "sapbot.db", data: dbBuffer },
      { name: "sapbot.db.vault-key", data: keyBuffer },
      ...collected.entries,
    ];

    assertRestoreTotalFits(
      payloadEntries.reduce(
        (total, entry) => total + Buffer.byteLength(entry.data),
        cleanPassphrase ? 0 : Buffer.byteLength(JSON.stringify(manifest, null, 2)),
      ),
    );
    if (cleanPassphrase) {
      const innerPayloadZip = createZipArchive(payloadEntries);
      const encryptedEnvelope = encryptPortableBackupPayload(innerPayloadZip, cleanPassphrase);
      assertRestoreEntryFits(encryptedEnvelope.length);
      return createZipArchive([
        { name: "manifest.json", data: JSON.stringify(manifest, null, 2) },
        { name: "backup.enc", data: encryptedEnvelope },
      ]);
    }

    const entries: Array<{ name: string; data: Buffer | string }> = [
      { name: "manifest.json", data: JSON.stringify(manifest, null, 2) },
      ...payloadEntries,
    ];
    return createZipArchive(entries);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

export interface StreamedPortableBackupFile {
  filePath: string;
  byteLength: number;
  cleanup: () => void;
}

/**
 * Exports a portable backup ZIP asynchronously onto disk using non-blocking file reads,
 * async DEFLATE compression, and async scrypt encryption so large workspaces can stream over HTTP.
 */
export async function exportFullPortableBackupZipToFile(
  params: ExportFullBackupParams,
): Promise<StreamedPortableBackupFile> {
  const tmpDir = await mkdtempAsync(path.join(os.tmpdir(), "sapbot-full-backup-"));
  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    rmSync(tmpDir, { recursive: true, force: true });
  };
  try {
    const agentDataDbPath = path.join(params.workspaceManager.sharedRoot, "Data", "agent-data.db");
    checkpointSqliteFileBestEffort(agentDataDbPath);
    const exported = params.db.exportPortableBackup(path.join(tmpDir, "sapbot.db"));
    const collected = await collectWorkspaceEntryDescriptorsAsync(params.workspaceManager.baseRoot);
    const cleanPassphrase = params.passphrase?.trim()
      ? normalizeBackupPassphrase(params.passphrase)
      : undefined;

    const manifest = buildFullBackupManifest(
      params,
      {
        workspaceFilesCount: collected.entries.length,
        skippedFiles: collected.skippedFiles,
        skippedFilesCount: collected.skippedFilesCount,
      },
      cleanPassphrase,
    );

    assertRestoreEntryFits(statSync(exported.dbPath).size);
    const payloadSources: ZipStreamSource[] = [
      { name: "sapbot.db", filePath: exported.dbPath },
      { name: "sapbot.db.vault-key", filePath: exported.keyFilePath },
      ...collected.entries.map((entry) => ({ name: entry.name, filePath: entry.filePath })),
    ];

    const outZipPath = path.join(tmpDir, "sapbot-full-backup.zip");
    if (cleanPassphrase) {
      const innerPath = path.join(tmpDir, "sapbot-full-inner.zip");
      await writeZipFromSourcesToFileAsync(payloadSources, innerPath);
      const innerZipBuf = await readFileAsync(innerPath);
      await rmAsync(innerPath, { force: true });
      const encryptedEnvelope = await encryptPortableBackupPayloadAsync(innerZipBuf, cleanPassphrase);
      assertRestoreEntryFits(encryptedEnvelope.length);
      const result = await writeZipFromSourcesToFileAsync(
        [
          { name: "manifest.json", data: JSON.stringify(manifest, null, 2) },
          { name: "backup.enc", data: encryptedEnvelope },
        ],
        outZipPath,
      );
      return { ...result, cleanup };
    }

    const result = await writeZipFromSourcesToFileAsync(
      [{ name: "manifest.json", data: JSON.stringify(manifest, null, 2) }, ...payloadSources],
      outZipPath,
    );
    return { ...result, cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}

const SAPBOT_TEMP_DIR_PREFIXES = [
  "sapbot-full-backup-",
  "sapbot-probe-",
  "sapbot-bundle-",
  "sapbot-pi-mcp-",
  "sapbot-opencode-cfg-",
  "sapbot-claude-mcp-",
] as const;

/** Removes abandoned SapBot temporary backup/restore/CLI directories older than `maxAgeMs`. */
export function cleanupStaleSapBotTempDirs(maxAgeMs = 60 * 60_000): number {
  const cutoffMs = Date.now() - Math.max(60_000, maxAgeMs);
  let removed = 0;
  try {
    const entries = readdirSync(os.tmpdir(), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!SAPBOT_TEMP_DIR_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
      const fullPath = path.join(os.tmpdir(), entry.name);
      try {
        const st = statSync(fullPath);
        if (st.mtimeMs < cutoffMs) {
          rmSync(fullPath, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // Ignore racing removal
      }
    }
  } catch {
    // Ignore tmpdir inspection error
  }
  return removed;
}

function assertRestoreTotalFits(total: number) {
  if (total > 384 * 1024 * 1024) throw new Error("Unpacked backup exceeds the 384 MiB restore limit.");
}
function assertRestoreEntryFits(bytes: number) {
  if (bytes > 256 * 1024 * 1024)
    throw new Error("Backup exceeds the restore entry limit. Reduce workspace size before exporting.");
}
export interface ApplyFullBackupParams {
  zipBuffer: Buffer;
  targetDbPath: string;
  targetWorkspaceRoot: string;
  beforeApply?: () => void;
  verifyApplied?: () => void;
  passphrase?: string;
  allowLegacyUnencrypted?: boolean;
}

export interface ApplyFullBackupResult {
  manifest: FullBackupManifest;
  previousBackupPath: string | null;
  workspaceFilesCount: number;
  encrypted: boolean;
}

export function applyFullPortableBackupZip(params: ApplyFullBackupParams): ApplyFullBackupResult {
  return commitStagedBackup(params, stagePortableBackup(params));
}

export function stagePortableBackup(params: ApplyFullBackupParams) {
  const outerBuffer = isEncryptedPortableBackupEnvelope(params.zipBuffer)
    ? decryptPortableBackupPayload(params.zipBuffer, params.passphrase)
    : params.zipBuffer;

  const outerFiles = extractZipArchive(outerBuffer, {
    maxEntries: 10_000,
    maxEntryBytes: 256 * 1024 * 1024,
    maxTotalBytes: 384 * 1024 * 1024,
  });

  const manifestBuf = outerFiles.get("manifest.json");
  if (!manifestBuf) {
    throw new Error("Invalid full backup archive: missing manifest.json.");
  }
  const manifest = FullBackupManifestSchema.parse(JSON.parse(manifestBuf.toString("utf8")));

  const encryptedEntry = outerFiles.get("backup.enc");
  let files: Map<string, Buffer>;
  let wasEncrypted = isEncryptedPortableBackupEnvelope(params.zipBuffer);

  if (encryptedEntry || manifest.encrypted) {
    if (!encryptedEntry) {
      throw new Error("Invalid encrypted backup archive: missing backup.enc payload.");
    }
    const decryptedInnerZip = decryptPortableBackupPayload(encryptedEntry, params.passphrase);
    files = extractZipArchive(decryptedInnerZip, {
      maxEntries: 10_000,
      maxEntryBytes: 256 * 1024 * 1024,
      maxTotalBytes: 384 * 1024 * 1024,
    });
    wasEncrypted = true;
  } else {
    if (params.allowLegacyUnencrypted === false) {
      throw new Error("Unencrypted legacy backup archive rejected by policy.");
    }
    if (params.passphrase?.trim()) {
      // Allow supplying passphrase opportunistically when restoring legacy unencrypted archives
    }
    files = outerFiles;
  }

  const dbBuf = files.get("sapbot.db");
  const vaultKeyBuf = files.get("sapbot.db.vault-key");

  if (!dbBuf || !vaultKeyBuf) {
    throw new Error("Invalid full backup archive: missing sapbot.db or sapbot.db.vault-key.");
  }

  if (dbBuf.subarray(0, 16).toString("utf8") !== "SQLite format 3\0") {
    throw new Error("Invalid backup database: sapbot.db is not a valid SQLite 3 database.");
  }
  const keyHex = vaultKeyBuf.toString("utf8").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new Error("Invalid backup vault key: expected 64-character hex master key.");
  }

  // Validate all workspace archive paths and symlink boundaries BEFORE mutating DB or workspace
  const resolvedDbPath = path.resolve(params.targetDbPath);
  const resolvedWorkspaceRoot = path.resolve(params.targetWorkspaceRoot);
  const validatedWorkspaceWrites: Array<{ destPath: string; data: Buffer }> = [];
  for (const [entryName, data] of files.entries()) {
    if (!entryName.startsWith("workspace/")) continue;
    const rel = entryName.slice("workspace/".length).replace(/^\/+/, "");
    if (!rel) continue;
    const destPath = path.resolve(resolvedWorkspaceRoot, rel);
    if (destPath !== resolvedWorkspaceRoot && !destPath.startsWith(`${resolvedWorkspaceRoot}${path.sep}`)) {
      throw new Error(`Unsafe workspace path in backup archive: ${entryName}`);
    }
    if (existsSync(resolvedWorkspaceRoot)) {
      assertNoSymlinkPathComponents(resolvedWorkspaceRoot, destPath);
    }
    validatedWorkspaceWrites.push({ destPath, data });
  }

  const rollbackTmpDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-full-restore-rollback-"));
  const stageTmpDir = path.join(rollbackTmpDir, "stage");
  const origTmpDir = path.join(rollbackTmpDir, "orig");
  mkdirSync(stageTmpDir, { recursive: true });
  mkdirSync(origTmpDir, { recursive: true });

  try {
    // Stage database and all workspace payloads into temp files before mutating live disk
    const stagedDbPath = path.join(stageTmpDir, "sapbot.db");
    writeFileSync(stagedDbPath, dbBuf);
    const staged = new DatabaseSync(stagedDbPath, { readOnly: true });
    try {
      const check = staged.prepare("PRAGMA integrity_check").get();
      if (check?.integrity_check !== "ok") throw new Error("Backup database failed integrity check.");
      staged.prepare("SELECT id FROM agents LIMIT 1").get();
      staged.prepare("SELECT key FROM settings LIMIT 1").get();
    } finally {
      staged.close();
    }
    const stagedFiles: Array<{ destPath: string; stagedPath: string }> = [];
    for (let i = 0; i < validatedWorkspaceWrites.length; i += 1) {
      const item = validatedWorkspaceWrites[i];
      if (!item) continue;
      const stagedPath = path.join(stageTmpDir, `ws-${i}.bin`);
      writeFileSync(stagedPath, item.data);
      stagedFiles.push({ destPath: item.destPath, stagedPath });
    }

    return {
      rollbackTmpDir,
      origTmpDir,
      stagedDbPath,
      stagedFiles,
      resolvedDbPath,
      resolvedWorkspaceRoot,
      keyHex,
      manifest,
      wasEncrypted,
    };
  } catch (err) {
    rmSync(rollbackTmpDir, { recursive: true, force: true });
    throw err;
  }
}

// Keep the live database swap and rollback synchronous. No other request can use a closed handle.
export function commitStagedBackup(
  params: Pick<ApplyFullBackupParams, "beforeApply" | "verifyApplied">,
  staged: ReturnType<typeof stagePortableBackup>,
): ApplyFullBackupResult {
  const {
    rollbackTmpDir,
    origTmpDir,
    stagedDbPath,
    stagedFiles,
    resolvedDbPath,
    resolvedWorkspaceRoot,
    keyHex,
    manifest,
    wasEncrypted,
  } = staged;
  let keepRollback = false;
  try {
    mkdirSync(path.dirname(resolvedDbPath), { recursive: true });
    mkdirSync(resolvedWorkspaceRoot, { recursive: true });

    for (const item of stagedFiles) {
      assertNoSymlinkPathComponents(resolvedWorkspaceRoot, item.destPath);
    }

    params.beforeApply?.();
    const dotVaultKeyPath = path.join(path.dirname(resolvedDbPath), ".vault-key");
    const destKeyPath = `${resolvedDbPath}.vault-key`;
    const dbExistedBefore = existsSync(resolvedDbPath);
    const destKeyExistedBefore = existsSync(destKeyPath);
    const dotKeyExistedBefore = existsSync(dotVaultKeyPath);

    const origDbSnapshot = dbExistedBefore ? path.join(origTmpDir, "sapbot.db") : null;
    if (origDbSnapshot) copyFileSync(resolvedDbPath, origDbSnapshot);
    const origDestKeySnapshot = destKeyExistedBefore ? path.join(origTmpDir, "db.vault-key") : null;
    if (origDestKeySnapshot) copyFileSync(destKeyPath, origDestKeySnapshot);
    const origDotKeySnapshot = dotKeyExistedBefore ? path.join(origTmpDir, "dot.vault-key") : null;
    if (origDotKeySnapshot) copyFileSync(dotVaultKeyPath, origDotKeySnapshot);

    const origWorkspaceSnapshots: Array<{
      destPath: string;
      existedBefore: boolean;
      snapshotPath: string | null;
    }> = [];
    for (let i = 0; i < stagedFiles.length; i += 1) {
      const target = stagedFiles[i];
      if (!target) continue;
      if (existsSync(target.destPath)) {
        const st = lstatSync(target.destPath);
        if (!st.isFile()) {
          throw new Error(`Cannot overwrite non-file workspace path during restore: ${target.destPath}`);
        }
        const snapPath = path.join(origTmpDir, `orig-ws-${i}.bin`);
        copyFileSync(target.destPath, snapPath);
        origWorkspaceSnapshots.push({
          destPath: target.destPath,
          existedBefore: true,
          snapshotPath: snapPath,
        });
      } else {
        origWorkspaceSnapshots.push({
          destPath: target.destPath,
          existedBefore: false,
          snapshotPath: null,
        });
      }
    }

    let previousBackupPath: string | null = null;
    if (dbExistedBefore) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      previousBackupPath = `${resolvedDbPath}.pre-pull-${stamp}.bak`;
      copyFileSync(resolvedDbPath, previousBackupPath);
      const existingKeyPath = destKeyExistedBefore
        ? destKeyPath
        : dotKeyExistedBefore
          ? dotVaultKeyPath
          : null;
      if (existingKeyPath) {
        copyFileSync(existingKeyPath, `${previousBackupPath}.vault-key`);
        try {
          chmodSync(`${previousBackupPath}.vault-key`, 0o600);
        } catch {
          // Ignore on filesystems without POSIX mode bits
        }
      }
    }

    const writtenWorkspaceIndices: number[] = [];
    let dbWritten = false;
    const attemptedKeys = new Set<string>();

    try {
      rmSync(`${resolvedDbPath}-wal`, { force: true });
      rmSync(`${resolvedDbPath}-shm`, { force: true });
      rmSync(`${resolvedDbPath}-journal`, { force: true });

      dbWritten = true;
      copyFileSync(stagedDbPath, resolvedDbPath);

      for (const keyOutPath of [destKeyPath, dotVaultKeyPath]) {
        attemptedKeys.add(keyOutPath);
        writeFileSync(keyOutPath, `${keyHex}\n`, { encoding: "utf8", mode: 0o600 });
        try {
          chmodSync(keyOutPath, 0o600);
        } catch {
          // Ignore on filesystems without POSIX mode bits
        }
      }

      for (let i = 0; i < stagedFiles.length; i += 1) {
        const entry = stagedFiles[i];
        if (!entry) continue;
        mkdirSync(path.dirname(entry.destPath), { recursive: true });
        if (path.basename(entry.destPath) === "agent-data.db") {
          rmSync(`${entry.destPath}-wal`, { force: true });
          rmSync(`${entry.destPath}-shm`, { force: true });
          rmSync(`${entry.destPath}-journal`, { force: true });
        }
        writtenWorkspaceIndices.push(i);
        copyFileSync(entry.stagedPath, entry.destPath);
      }

      params.verifyApplied?.();
      return {
        manifest,
        previousBackupPath,
        workspaceFilesCount: writtenWorkspaceIndices.length,
        encrypted: wasEncrypted,
      };
    } catch (applyErr) {
      const origMsg = applyErr instanceof Error ? applyErr.message : String(applyErr);
      const rollbackErrors: string[] = [];

      for (let idx = writtenWorkspaceIndices.length - 1; idx >= 0; idx -= 1) {
        const fileIndex = writtenWorkspaceIndices[idx];
        if (fileIndex === undefined) continue;
        const snap = origWorkspaceSnapshots[fileIndex];
        if (!snap) continue;
        try {
          if (snap.existedBefore && snap.snapshotPath) {
            copyFileSync(snap.snapshotPath, snap.destPath);
          } else if (existsSync(snap.destPath)) {
            rmSync(snap.destPath, { force: true });
          }
        } catch (rbErr) {
          rollbackErrors.push(rbErr instanceof Error ? rbErr.message : String(rbErr));
        }
      }

      for (const [key, original] of [
        [destKeyPath, origDestKeySnapshot],
        [dotVaultKeyPath, origDotKeySnapshot],
      ] as const) {
        if (!attemptedKeys.has(key)) continue;
        try {
          if (original) copyFileSync(original, key);
          else rmSync(key, { force: true });
        } catch (error) {
          rollbackErrors.push(String(error));
        }
      }
      if (dbWritten) {
        try {
          rmSync(`${resolvedDbPath}-wal`, { force: true });
          rmSync(`${resolvedDbPath}-shm`, { force: true });
          rmSync(`${resolvedDbPath}-journal`, { force: true });
          if (origDbSnapshot) {
            copyFileSync(origDbSnapshot, resolvedDbPath);
          } else if (!dbExistedBefore && existsSync(resolvedDbPath)) {
            rmSync(resolvedDbPath, { force: true });
          }
        } catch (rbErr) {
          rollbackErrors.push(rbErr instanceof Error ? rbErr.message : String(rbErr));
        }
      }

      if (rollbackErrors.length > 0) {
        keepRollback = true;
        throw new Error(
          `Recovery files retained at ${rollbackTmpDir}. Full backup restore failed midway (${origMsg}); automatic rollback encountered error(s): ${rollbackErrors.join("; ")}`,
        );
      }
      throw new Error(
        `Full backup restore failed midway (${origMsg}); database and workspace files were automatically rolled back to their pre-restore state.`,
      );
    }
  } finally {
    if (!keepRollback) rmSync(rollbackTmpDir, { recursive: true, force: true });
  }
}
