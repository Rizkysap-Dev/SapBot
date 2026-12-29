import { existsSync, lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import {
  type Agent,
  type AttachmentRef,
  isAutonomousPermissionMode,
  type MandateApprovalCategory,
  type RuntimeActionCategory,
  type RuntimeHostTarget,
  type ToolRiskTier,
} from "@sapbot/contracts";
import { isDestructiveMcpToolName, isReadOnlyMcpToolName } from "./mcp-permission-helpers.js";
import { registerRuntimeSecretValues } from "./secret-redaction.js";
import { isReadOnlySafeShellCommand } from "./shell-parser.js";

export type ToolRisk = "read" | "write" | "exec" | "interactive" | "external";

const MAX_SYMLINK_DEPTH = 24;

export const MAX_STAGED_ATTACHMENT_CHARS = 12_000_000;
export const MAX_STAGED_ATTACHMENT_BYTES = 12_000_000;

export const BLOCKED_STAGED_ATTACHMENT_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".mhtml",
  ".svg",
  ".svgz",
  ".swf",
  ".hta",
  ".exe",
  ".dll",
  ".com",
  ".msi",
  ".msp",
  ".scr",
  ".pif",
  ".cpl",
  ".app",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
  ".appimage",
  ".run",
  ".bin",
  ".jar",
  ".lnk",
  ".reg",
  ".bat",
  ".cmd",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".mjs",
  ".cjs",
  ".wsf",
  ".wsh",
  ".ps1",
  ".psm1",
  ".psd1",
  ".sh",
  ".bash",
  ".zsh",
  ".csh",
  ".ksh",
  ".fish",
  ".command",
  ".tool",
  ".scpt",
  ".applescript",
  ".py",
  ".pyc",
  ".rb",
  ".pl",
  ".php",
  ".asp",
  ".aspx",
  ".jsp",
]);

/**
 * Validates staged attachment filename, active/executable extension blocklist,
 * and decoded payload size before writing to `.tmp-attachments`.
 */
export function validateStagedAttachmentInput(
  fileName: string,
  content: string,
  isText = false,
): { safeFileName: string; buffer: Buffer } {
  const rawBase = basename(fileName.trim()) || "attachment.txt";
  const normalizedForExt = rawBase.replace(/[. ]+$/, "");
  const ext = extname(normalizedForExt).toLowerCase();
  if (ext && BLOCKED_STAGED_ATTACHMENT_EXTENSIONS.has(ext)) {
    throw new Error(`Attachment type "${ext}" is blocked for security reasons.`);
  }
  const safeFileName = rawBase.replace(/[^a-zA-Z0-9._-]+/g, "-") || "attachment.txt";
  const safeExt = extname(safeFileName.replace(/[. ]+$/, "")).toLowerCase();
  if (safeExt && BLOCKED_STAGED_ATTACHMENT_EXTENSIONS.has(safeExt)) {
    throw new Error(`Attachment type "${safeExt}" is blocked for security reasons.`);
  }
  if (!content || content.length === 0) {
    throw new Error("Attachment content cannot be empty.");
  }
  if (content.length > MAX_STAGED_ATTACHMENT_CHARS) {
    throw new Error(
      `Attachment exceeds the ${MAX_STAGED_ATTACHMENT_CHARS.toLocaleString()} character limit.`,
    );
  }
  const buffer = isText ? Buffer.from(content, "utf8") : Buffer.from(content, "base64");
  if (buffer.byteLength === 0) {
    throw new Error("Attachment content cannot be empty.");
  }
  if (buffer.byteLength > MAX_STAGED_ATTACHMENT_BYTES) {
    throw new Error(`Attachment exceeds the ${MAX_STAGED_ATTACHMENT_BYTES.toLocaleString()} byte limit.`);
  }
  return { safeFileName, buffer };
}

export function expandHome(rawPath: string): string {
  if (rawPath === "~") return homedir();
  if (rawPath.startsWith("~/")) return join(homedir(), rawPath.slice(2));
  return rawPath;
}

function pathEntryExists(targetPath: string): boolean {
  try {
    lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

export function realOrResolved(targetPath: string, depth = 0): string {
  if (depth > MAX_SYMLINK_DEPTH) {
    throw new Error("Too many levels of symbolic links.");
  }
  const abs = resolve(targetPath);
  if (existsSync(abs)) {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  }
  // Walk up to deepest existing entry (including dangling symlinks via lstatSync)
  let current = abs;
  const suffixParts: string[] = [];
  while (!pathEntryExists(current)) {
    const parent = resolve(current, "..");
    if (parent === current) break;
    suffixParts.unshift(current.slice(parent.length).replace(/^[/\\]+/, ""));
    current = parent;
  }
  if (pathEntryExists(current)) {
    try {
      return join(realpathSync(current), ...suffixParts);
    } catch {
      try {
        const st = lstatSync(current);
        if (st.isSymbolicLink()) {
          const linkTarget = readlinkSync(current);
          const resolvedTarget = isAbsolute(linkTarget) ? linkTarget : resolve(dirname(current), linkTarget);
          const joined = suffixParts.length > 0 ? join(resolvedTarget, ...suffixParts) : resolvedTarget;
          return realOrResolved(joined, depth + 1);
        }
      } catch {
        return abs;
      }
      return abs;
    }
  }
  return abs;
}

export function isWithinDir(candidate: string, dir: string): boolean {
  const normCandidate = realOrResolved(candidate);
  const normDir = realOrResolved(dir);
  return normCandidate === normDir || normCandidate.startsWith(`${normDir}${sep}`);
}

export function isProtectedInternalPath(candidatePath: string, sharedRoot: string): boolean {
  const dataDir = join(sharedRoot, "Data");
  return isWithinDir(candidatePath, dataDir);
}

export function isProtectedSapBotSystemFile(candidatePath: string, sharedRoot: string): boolean {
  const canonical = realOrResolved(candidatePath);
  const dataDir = join(sharedRoot, "Data");
  const baseWorkspaceRoot = dirname(sharedRoot);
  const base = basename(canonical).toLowerCase();
  const isProtectedDbOrVaultKey =
    base === ".vault-key" ||
    base.startsWith(".vault-key.") ||
    base.endsWith(".vault-key") ||
    base.includes(".vault-key.") ||
    base === "sapbot.db" ||
    base.startsWith("sapbot.db-") ||
    base === "agent-data.db" ||
    base.startsWith("agent-data.db-");

  if (isProtectedDbOrVaultKey) {
    return true;
  }

  const envDataDir = process.env.SAPBOT_DATA_DIR?.trim();
  const envDbPath = process.env.SAPBOT_DB_PATH?.trim();
  const envVaultKeyPath = process.env.SAPBOT_VAULT_KEY_PATH?.trim();

  if (envVaultKeyPath && canonical === realOrResolved(envVaultKeyPath)) {
    return true;
  }
  if (envDbPath) {
    const resolvedEnvDb = realOrResolved(envDbPath);
    if (
      canonical === resolvedEnvDb ||
      canonical.startsWith(`${resolvedEnvDb}-`) ||
      canonical.startsWith(`${resolvedEnvDb}.vault-key`) ||
      (isProtectedDbOrVaultKey && isWithinDir(canonical, dirname(resolvedEnvDb)))
    ) {
      return true;
    }
  }
  if (envDataDir && isProtectedDbOrVaultKey && isWithinDir(canonical, envDataDir)) {
    return true;
  }

  if (
    isProtectedDbOrVaultKey &&
    (isWithinDir(canonical, dataDir) || isWithinDir(canonical, baseWorkspaceRoot))
  ) {
    return true;
  }

  const dotSapbot = join(homedir(), ".sapbot");
  const dotSapbotServer = join(homedir(), ".sapbot-server");
  const macAppSupportDir = join(homedir(), "Library", "Application Support");
  for (const appDir of [
    dotSapbot,
    dotSapbotServer,
    join(macAppSupportDir, "SapBot"),
    join(macAppSupportDir, "SapBot-Dev"),
    join(macAppSupportDir, "SapBot Dev"),
    join(homedir(), ".config", "SapBot"),
  ]) {
    if (isWithinDir(canonical, appDir)) {
      if (
        isProtectedDbOrVaultKey ||
        base === ".vault-key" ||
        base.startsWith(".vault-key.") ||
        base.endsWith(".db") ||
        base.includes(".db-")
      ) {
        return true;
      }
    }
  }

  const macProviderAccountsDir = join(macAppSupportDir, "SapBot", "provider-accounts");
  const macHyphenDevProviderAccountsDir = join(macAppSupportDir, "SapBot-Dev", "provider-accounts");
  const macDevProviderAccountsDir = join(macAppSupportDir, "SapBot Dev", "provider-accounts");
  const configProviderAccountsDir = join(homedir(), ".config", "SapBot", "provider-accounts");
  const dotSapbotProviderAccountsDir = join(dotSapbot, "provider-accounts");
  const resolvedEnvDataDir = envDataDir ? realOrResolved(envDataDir) : null;
  if (
    isWithinDir(canonical, macProviderAccountsDir) ||
    isWithinDir(canonical, macHyphenDevProviderAccountsDir) ||
    isWithinDir(canonical, macDevProviderAccountsDir) ||
    isWithinDir(canonical, configProviderAccountsDir) ||
    isWithinDir(canonical, dotSapbotProviderAccountsDir) ||
    (resolvedEnvDataDir !== null &&
      (isWithinDir(canonical, join(resolvedEnvDataDir, "provider-accounts")) ||
        isWithinDir(canonical, join(resolvedEnvDataDir, ".cli-home"))))
  ) {
    return true;
  }

  return false;
}

export function resolveAuthorizedPath(
  agent: Agent,
  sharedRoot: string,
  targetPath: string,
  mode: "read" | "write",
): string {
  const expanded = expandHome(targetPath.trim() || ".");
  const resolved = isAbsolute(expanded) ? resolve(expanded) : resolve(agent.workspacePath, expanded);
  const canonical = realOrResolved(resolved);

  if (isProtectedSapBotSystemFile(canonical, sharedRoot)) {
    throw new Error(`Access denied: "${targetPath}" points to SapBot's internal database or vault key.`);
  }

  for (const excluded of agent.excludedFolders) {
    if (!excluded.trim()) continue;
    if (isWithinDir(canonical, expandHome(excluded))) {
      throw new Error(`Access denied: path falls inside excluded folder "${excluded}".`);
    }
  }

  const runtimePolicy = agent.runtimePolicy;

  if (mode === "write" && runtimePolicy?.writableFolders && runtimePolicy.writableFolders.length > 0) {
    if (isProtectedInternalPath(canonical, sharedRoot)) {
      throw new Error(
        `Access denied: "${targetPath}" points to protected internal SapBot data. Use agent-data SQL tools instead.`,
      );
    }
    const writeRoots = [
      agent.workspacePath,
      ...runtimePolicy.writableFolders.filter((f) => f.trim()).map(expandHome),
    ];
    const isWritable = writeRoots.some((root) => isWithinDir(canonical, root));
    if (!isWritable) {
      throw new Error(
        `Access denied: write path "${targetPath}" is outside agent writableFolders runtime policy.`,
      );
    }
    return canonical;
  }

  if (isAutonomousPermissionMode(agent.permissionMode) && !runtimePolicy?.enforcePathScopeOnFullAccess) {
    return canonical;
  }

  if (isProtectedInternalPath(canonical, sharedRoot)) {
    throw new Error(
      `Access denied: "${targetPath}" points to protected internal SapBot data. Use agent-data SQL tools instead.`,
    );
  }

  const allowedRoots = [
    agent.workspacePath,
    sharedRoot,
    ...agent.allowedFolders.filter((f) => f.trim()).map(expandHome),
  ];

  const isAllowed = allowedRoots.some((root) => isWithinDir(canonical, root));
  if (!isAllowed) {
    throw new Error(`Access denied: "${targetPath}" is outside the agent workspace and allowed folders.`);
  }
  return canonical;
}

export type CanonicalAttachmentValidationResult =
  | { ok: true; expanded: string; canonical: string; sizeBytes: number }
  | { ok: false; reason: string };

/**
 * Canonicalizes an attachment path (resolving symlinks), verifies that it points
 * to an existing regular file, and blocks protected SapBot system/internal paths.
 */
export function validateCanonicalRegularAttachmentFile(
  rawPath: string,
  sharedRoot: string,
): CanonicalAttachmentValidationResult {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0")) {
    return { ok: false, reason: "Attachment path is empty or contains invalid characters." };
  }
  const expanded = expandHome(trimmed);
  if (!isAbsolute(expanded)) {
    return { ok: false, reason: "Attachment path must be an absolute path." };
  }
  const resolvedInput = resolve(expanded);
  if (
    isProtectedSapBotSystemFile(resolvedInput, sharedRoot) ||
    isProtectedInternalPath(resolvedInput, sharedRoot)
  ) {
    return { ok: false, reason: "Attachment path points to a protected SapBot internal or system file." };
  }
  if (!existsSync(resolvedInput)) {
    return { ok: false, reason: "Attachment file does not exist or is a broken symbolic link." };
  }
  let canonical: string;
  try {
    canonical = realOrResolved(resolvedInput);
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "Attachment symbolic link could not be resolved.",
    };
  }
  if (isProtectedSapBotSystemFile(canonical, sharedRoot) || isProtectedInternalPath(canonical, sharedRoot)) {
    return { ok: false, reason: "Attachment path points to a protected SapBot internal or system file." };
  }
  if (!existsSync(canonical)) {
    return { ok: false, reason: "Attachment file does not exist." };
  }
  try {
    const st = statSync(canonical);
    if (!st.isFile()) {
      return { ok: false, reason: "Attachment path must refer to a regular file." };
    }
    return { ok: true, expanded: resolvedInput, canonical, sizeBytes: Number(st.size) };
  } catch {
    return { ok: false, reason: "Attachment file could not be accessed." };
  }
}
/** Checks both the unresolved input path and resolved canonical path against an agent's excludedFolders. */
export function isExcludedPathForAgent(candidatePath: string, agent: Agent, canonicalPath?: string): boolean {
  if (agent.excludedFolders.length === 0) return false;
  const resolvedInput = resolve(expandHome(candidatePath.trim()));
  let canonical = canonicalPath;
  if (!canonical) {
    try {
      canonical = realOrResolved(resolvedInput);
    } catch {
      return true;
    }
  }
  for (const excluded of agent.excludedFolders) {
    if (!excluded.trim()) continue;
    const expandedExcluded = expandHome(excluded);
    if (isWithinDir(resolvedInput, expandedExcluded) || isWithinDir(canonical, expandedExcluded)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates channel attachment paths before storage or preview:
 * requires canonical existing regular files outside protected internal/system paths,
 * honors exclusions, and restricts paths to `.tmp-attachments`, `sharedRoot`, or authorized agent roots.
 */
export function assertAuthorizedChannelAttachmentPaths(params: {
  attachmentPaths: readonly string[];
  sharedRoot: string;
  allowedAgents?: readonly Agent[];
  excludedCheckAgents?: readonly Agent[];
  requireAllExcludedCheckAgentsPass?: boolean;
}): string[] {
  const {
    attachmentPaths,
    sharedRoot,
    allowedAgents = [],
    excludedCheckAgents = [],
    requireAllExcludedCheckAgentsPass = false,
  } = params;
  if (attachmentPaths.length === 0) return [];

  const tmpAttachmentsDir = join(sharedRoot, ".tmp-attachments");
  const allowedRoots = [
    tmpAttachmentsDir,
    sharedRoot,
    ...allowedAgents.flatMap((agent) => [
      agent.workspacePath,
      ...agent.allowedFolders.filter((folder) => folder.trim()).map(expandHome),
    ]),
  ];

  const canonicalPaths: string[] = [];
  for (const rawPath of attachmentPaths) {
    const check = validateCanonicalRegularAttachmentFile(rawPath, sharedRoot);
    if (!check.ok) {
      throw new Error(check.reason);
    }
    if (excludedCheckAgents.length > 0) {
      const excludedCount = excludedCheckAgents.filter((agent) =>
        isExcludedPathForAgent(check.expanded, agent, check.canonical),
      ).length;
      if (
        (requireAllExcludedCheckAgentsPass && excludedCount > 0) ||
        (!requireAllExcludedCheckAgentsPass && excludedCount === excludedCheckAgents.length)
      ) {
        throw new Error("Attachment path falls inside an agent excluded folder.");
      }
    }
    const inAllowedRoot = allowedRoots.some((root) => isWithinDir(check.canonical, root));
    if (!inAllowedRoot) {
      throw new Error("Attachment path is outside authorized directories.");
    }
    canonicalPaths.push(check.canonical);
  }
  return canonicalPaths;
}

/**
 * Filters and canonicalizes attachment refs for a specific recipient/sender agent before
 * storage, UI emission, or forwarding to a model/CLI driver.
 * For one-time `@Guest` invitations, only ephemeral `.tmp-attachments` and the guest's
 * own workspace/allowedFolders (minus exclusions and protected paths) are permitted.
 */
export function filterAuthorizedAttachmentsForAgent(params: {
  agent: Agent;
  sharedRoot: string;
  attachments: readonly AttachmentRef[];
  isGuest?: boolean;
}): AttachmentRef[] {
  const { agent, sharedRoot, attachments, isGuest = false } = params;
  if (attachments.length === 0 || isGuest) return [];

  const authorized: AttachmentRef[] = [];
  for (const att of attachments) {
    const check = validateCanonicalRegularAttachmentFile(att.path, sharedRoot);
    if (!check.ok) continue;
    if (isExcludedPathForAgent(check.expanded, agent, check.canonical)) continue;
    try {
      resolveAuthorizedPath(agent, sharedRoot, check.canonical, "read");
    } catch {
      continue;
    }
    authorized.push({
      ...att,
      path: check.canonical,
    });
  }
  return authorized;
}

/**
 * Validates that none of the provided attachment paths (raw or symlink-resolved canonical)
 * point to SapBot protected system files (`sapbot.db`, `.vault-key`, provider accounts)
 * or internal `Shared/Data` storage.
 */
export function assertSafeSystemAttachmentPaths(
  attachmentPaths: readonly string[],
  sharedRoot: string,
): string[] {
  if (attachmentPaths.length === 0) return [];
  const normalized: string[] = [];
  for (const rawPath of attachmentPaths) {
    const trimmed = rawPath.trim();
    if (!trimmed || trimmed.includes("\0")) {
      throw new Error("Attachment path is empty or contains invalid characters.");
    }
    const expanded = expandHome(trimmed);
    const resolvedInput = resolve(expanded);
    const canonical = realOrResolved(resolvedInput);
    if (
      isProtectedSapBotSystemFile(resolvedInput, sharedRoot) ||
      isProtectedSapBotSystemFile(canonical, sharedRoot) ||
      isProtectedInternalPath(resolvedInput, sharedRoot) ||
      isProtectedInternalPath(canonical, sharedRoot)
    ) {
      throw new Error("Access denied: attachment path points to a protected SapBot internal or system file.");
    }
    normalized.push(canonical);
  }
  return normalized;
}

export interface RuntimePolicyEvaluation {
  allowed: boolean;
  denialReason: string | null;
  approvalRequired: boolean;
  approvalReason: string | null;
  matchedCategories: RuntimeActionCategory[];
  triggeredApprovalCategories: MandateApprovalCategory[];
  targetHost: RuntimeHostTarget;
}

export function matchesToolPattern(toolName: string, pattern: string, mcpServerName?: string): boolean {
  const normalizedPattern = pattern.trim().toLowerCase();
  if (!normalizedPattern) return false;
  const normalizedTool = toolName.toLowerCase();
  const normalizedServer = mcpServerName?.trim().toLowerCase();

  if (normalizedPattern.includes("*")) {
    const escaped = normalizedPattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    const globRe = new RegExp(`^${escaped}$`);
    return globRe.test(normalizedTool) || (normalizedServer ? globRe.test(normalizedServer) : false);
  }
  return normalizedTool === normalizedPattern || normalizedServer === normalizedPattern;
}

const SPEND_RE =
  /\b(stripe|invoice|billing|payment|checkout|charge|refund|transfer|wire|payout|terraform\s+apply|aws\s+ec2\s+run-instances|gcloud\s+compute\s+instances\s+create)\b/i;
const PRODUCTION_RE =
  /\b(--prod\b|production|kubectl\s+(apply|delete|rollout)|systemctl\s+(restart|stop|disable)|pm2\s+(restart|delete|stop)|docker\s+push|git\s+push\b.*\b(main|master|prod)\b|deploy)\b/i;
const SECRET_RE =
  /(?:\.env\b|\.vault-key\b|sapbot\.vault\b|\b(?:secret|api[_-]?key|access[_-]?token|private[_-]?key|password|credential)\b)/i;
const DESTRUCTIVE_RE =
  /\b(rm\s+-[a-z]*[rf][a-z]*|rmdir|mkfs|dd\s+if=|drop\s+table|truncate\s+table|delete\s+from|git\s+reset\s+--hard)\b/i;

export function classifyToolActionCategories(params: {
  toolName: string;
  toolRisk: ToolRisk;
  args?: Record<string, unknown>;
  mcpServerName?: string;
}): RuntimeActionCategory[] {
  const { toolName, toolRisk, args, mcpServerName } = params;
  const categories = new Set<RuntimeActionCategory>();
  const lowerTool = toolName.toLowerCase();
  const isReadOnlyMcp = lowerTool.startsWith("mcp__") && isReadOnlyMcpToolName(toolName);
  const macNodeOp = typeof args?.operation === "string" ? args.operation.toLowerCase() : "";
  const browserActionName = typeof args?.action === "string" ? args.action.toLowerCase() : "";
  const isReadOnlyBrowserAction =
    (lowerTool === "browser_action" || lowerTool === "mac_node_browser_action") &&
    (browserActionName === "snapshot" ||
      browserActionName === "extract_text" ||
      browserActionName === "screenshot" ||
      browserActionName === "wait" ||
      browserActionName === "tabs" ||
      browserActionName === "list_tabs" ||
      browserActionName === "status");
  const isReadOnlyConnectorTool =
    lowerTool === "gmail_search" ||
    lowerTool === "gmail_read" ||
    lowerTool === "gcal_list_events" ||
    lowerTool === "gdrive_search" ||
    lowerTool === "gdrive_read" ||
    lowerTool === "linkedin_get_profile" ||
    lowerTool === "github_list_repos" ||
    lowerTool === "github_list_issues" ||
    lowerTool === "github_get_issue" ||
    lowerTool === "github_list_prs" ||
    lowerTool === "github_get_pr" ||
    lowerTool === "github_search_code" ||
    lowerTool === "apple_app" ||
    lowerTool === "composio_list_actions";
  const isExternalWriteConnectorTool =
    lowerTool === "gmail_create_draft" ||
    lowerTool === "gmail_send" ||
    lowerTool === "gcal_create_event" ||
    lowerTool === "gdrive_create_doc" ||
    lowerTool === "gsheets_append_rows" ||
    lowerTool === "linkedin_create_post" ||
    lowerTool === "linkedin_delete_post" ||
    lowerTool === "github_create_issue" ||
    lowerTool === "github_create_comment" ||
    lowerTool === "composio_execute_action";
  const isReadOnlyMacNode =
    lowerTool === "mac_node_status" ||
    lowerTool === "mac_node_apple_app" ||
    (lowerTool === "mac_node_fs" &&
      (macNodeOp === "read_file" || macNodeOp === "list_files" || macNodeOp === "grep_search")) ||
    (lowerTool === "mac_node_shell" && isReadOnlySafeShellCommand(String(args?.command ?? ""))) ||
    isReadOnlyBrowserAction;
  const argText = args ? JSON.stringify(args) : "";

  if (
    toolRisk === "read" ||
    toolRisk === "interactive" ||
    isReadOnlyMcp ||
    isReadOnlyMacNode ||
    isReadOnlyBrowserAction ||
    isReadOnlyConnectorTool
  ) {
    categories.add("read");
  }
  if (toolRisk === "write" || isExternalWriteConnectorTool) {
    categories.add("write");
  }
  if (toolRisk === "exec") {
    categories.add("exec");
  }
  if (
    toolRisk === "external" &&
    !isReadOnlyMcp &&
    !isReadOnlyMacNode &&
    !isReadOnlyBrowserAction &&
    !isReadOnlyConnectorTool
  ) {
    categories.add("external");
  }

  if (
    lowerTool.startsWith("browser_") ||
    lowerTool === "computer_use" ||
    lowerTool === "mac_node_computer_use"
  ) {
    categories.add("browser");
    if (!isReadOnlyBrowserAction) {
      categories.add("external");
    }
  }
  if (
    lowerTool === "create_routine" ||
    lowerTool === "update_routine" ||
    lowerTool === "pause_routine" ||
    lowerTool === "delete_routine" ||
    lowerTool === "run_workflow" ||
    lowerTool === "create_webhook"
  ) {
    categories.add("automation");
    if (
      lowerTool === "create_webhook" ||
      lowerTool === "update_routine" ||
      lowerTool === "pause_routine" ||
      lowerTool === "delete_routine"
    ) {
      categories.add("authority");
    }
  }
  if (
    lowerTool === "delegate_to_agent" ||
    lowerTool === "send_agent_mail" ||
    lowerTool === "send_to_channel" ||
    lowerTool === "send_channel_message" ||
    lowerTool === "claim_task_lease" ||
    lowerTool === "renew_task_lease" ||
    lowerTool === "complete_task_lease"
  ) {
    categories.add("delegation");
    if (lowerTool === "send_to_channel" || lowerTool === "send_channel_message") {
      categories.add("external");
    }
  }
  if (
    lowerTool === "web_search" ||
    lowerTool === "fetch_url" ||
    isReadOnlyConnectorTool ||
    isExternalWriteConnectorTool ||
    (lowerTool.startsWith("mcp__") && !isReadOnlyMcp) ||
    (lowerTool.startsWith("mac_node_") && !isReadOnlyMacNode)
  ) {
    categories.add("external");
  }
  if (
    lowerTool === "save_api_key" ||
    lowerTool === "request_api_key" ||
    lowerTool === "vault_lookup" ||
    lowerTool === "get_vault_totp" ||
    lowerTool === "vault_store" ||
    lowerTool === "external_vault_list" ||
    lowerTool === "external_vault_get" ||
    lowerTool.includes("secret")
  ) {
    categories.add("secret");
    categories.add("authority");
  }
  if (
    lowerTool === "create_agent" ||
    lowerTool === "update_profile" ||
    lowerTool === "propose_agent_governance" ||
    lowerTool === "create_hosted_site" ||
    lowerTool === "publish_site" ||
    lowerTool === "delete_site" ||
    lowerTool === "delete_hosted_site"
  ) {
    categories.add("authority");
  }
  if (
    lowerTool === "delete_site" ||
    lowerTool === "delete_hosted_site" ||
    lowerTool === "delete_routine" ||
    lowerTool === "linkedin_delete_post" ||
    (lowerTool.startsWith("mcp__") && isDestructiveMcpToolName(toolName))
  ) {
    categories.add("destructive");
  }

  const isDocOrSkillAuthoringTool =
    lowerTool === "write_file" ||
    lowerTool === "edit_file" ||
    lowerTool === "create_skill" ||
    lowerTool === "revise_skill";
  const shouldScanOperationalPatterns =
    toolRisk === "exec" ||
    (!isDocOrSkillAuthoringTool &&
      !isReadOnlyMcp &&
      !isReadOnlyMacNode &&
      (toolRisk === "external" ||
        lowerTool.startsWith("mcp__") ||
        lowerTool.startsWith("browser_") ||
        lowerTool === "computer_use" ||
        lowerTool === "mac_node_computer_use"));
  const combinedText = `${lowerTool} ${mcpServerName ?? ""} ${argText}`;
  if (shouldScanOperationalPatterns && SPEND_RE.test(combinedText)) {
    categories.add("spend");
    categories.add("external");
  }
  if (shouldScanOperationalPatterns && PRODUCTION_RE.test(combinedText)) {
    categories.add("production");
  }
  if (
    SECRET_RE.test(combinedText) &&
    (toolRisk === "write" || toolRisk === "exec" || lowerTool.includes("key"))
  ) {
    categories.add("secret");
  }
  if (
    !isDocOrSkillAuthoringTool &&
    toolRisk !== "read" &&
    !isReadOnlyMcp &&
    !isReadOnlyMacNode &&
    DESTRUCTIVE_RE.test(combinedText)
  ) {
    categories.add("destructive");
  }
  if (toolRisk === "exec" && /\bsudo\b|\bchmod\b|\bchown\b/i.test(combinedText)) {
    categories.add("authority");
  }

  return Array.from(categories);
}

export interface ToolRiskTierClassification {
  tier: ToolRiskTier;
  categories: RuntimeActionCategory[];
  requiresExplicitExternalWriteConfirmation: boolean;
  externalWriteTarget?: string;
}

/**
 * Computes a unified 3-tier classification (`read` / `write` / `destructive`)
 * and flags irreversible external write actions that always require explicit
 * user confirmation before execution.
 */
export function classifyToolRiskTier(params: {
  toolName: string;
  toolRisk: ToolRisk;
  args?: Record<string, unknown>;
  mcpServerName?: string;
  dangerousShellReason?: string | null;
}): ToolRiskTierClassification {
  const categories = classifyToolActionCategories(params);
  const lowerTool = params.toolName.toLowerCase();

  let tier: ToolRiskTier;
  if (
    categories.includes("destructive") ||
    params.dangerousShellReason ||
    (lowerTool.startsWith("mcp__") && isDestructiveMcpToolName(params.toolName))
  ) {
    tier = "destructive";
  } else if (categories.includes("write") || categories.includes("exec") || categories.includes("external")) {
    if (
      categories.includes("read") &&
      !categories.includes("write") &&
      !categories.includes("exec") &&
      (lowerTool === "web_search" ||
        lowerTool === "fetch_url" ||
        lowerTool === "inspect_online_video" ||
        lowerTool === "gmail_search" ||
        lowerTool === "gmail_read" ||
        lowerTool === "gcal_list_events" ||
        lowerTool === "gdrive_search" ||
        lowerTool === "gdrive_read" ||
        lowerTool === "linkedin_get_profile")
    ) {
      tier = "read";
    } else {
      tier = "write";
    }
  } else {
    tier = "read";
  }

  let requiresExplicitExternalWriteConfirmation = false;
  let externalWriteTarget: string | undefined;

  if (lowerTool === "gmail_send") {
    requiresExplicitExternalWriteConfirmation = true;
    externalWriteTarget = "Gmail Send";
  } else if (lowerTool === "linkedin_create_post") {
    requiresExplicitExternalWriteConfirmation = true;
    externalWriteTarget = "LinkedIn Publish";
  } else if (lowerTool === "linkedin_delete_post") {
    requiresExplicitExternalWriteConfirmation = true;
    externalWriteTarget = "LinkedIn Delete";
  } else if (lowerTool === "github_create_issue") {
    requiresExplicitExternalWriteConfirmation = true;
    externalWriteTarget = "GitHub Issue";
  } else if (lowerTool === "github_create_comment") {
    requiresExplicitExternalWriteConfirmation = true;
    externalWriteTarget = "GitHub Comment";
  } else if (lowerTool === "composio_execute_action") {
    requiresExplicitExternalWriteConfirmation = true;
    externalWriteTarget =
      typeof params.args?.actionName === "string" && params.args.actionName.trim()
        ? `Composio (${params.args.actionName.trim()})`
        : "Composio Action";
  } else if (
    lowerTool === "gcal_create_event" &&
    Array.isArray(params.args?.attendees) &&
    params.args.attendees.length > 0
  ) {
    requiresExplicitExternalWriteConfirmation = true;
    externalWriteTarget = "Google Calendar Invite";
  } else if (lowerTool.startsWith("mcp__") && isDestructiveMcpToolName(params.toolName)) {
    requiresExplicitExternalWriteConfirmation = true;
    externalWriteTarget = params.mcpServerName ? `MCP (${params.mcpServerName})` : "External MCP";
  } else if (lowerTool === "call_mcp_tool") {
    const inner = typeof params.args?.toolName === "string" ? params.args.toolName : "";
    if (inner && isDestructiveMcpToolName(inner)) {
      requiresExplicitExternalWriteConfirmation = true;
      externalWriteTarget =
        typeof params.args?.serverName === "string" ? `MCP (${params.args.serverName})` : "External MCP";
    }
  }

  return {
    tier,
    categories,
    requiresExplicitExternalWriteConfirmation,
    externalWriteTarget,
  };
}

const MANDATE_APPROVAL_SET = new Set<MandateApprovalCategory>([
  "secret",
  "spend",
  "production",
  "authority",
  "destructive",
  "external",
]);

export function evaluateAgentRuntimePolicy(params: {
  agent: Agent;
  toolName: string;
  toolRisk: ToolRisk;
  args?: Record<string, unknown>;
  hostMode?: "local" | "vps";
  mcpServerName?: string;
  skipCategoryCheckForSchema?: boolean;
}): RuntimePolicyEvaluation {
  const { agent, toolName, toolRisk, args, hostMode, mcpServerName, skipCategoryCheckForSchema } = params;
  const targetHost: RuntimeHostTarget = toolName.startsWith("mac_node_") ? "mac-node" : (hostMode ?? "local");
  const matchedCategories = classifyToolActionCategories({ toolName, toolRisk, args, mcpServerName });
  const policy = agent.runtimePolicy;

  if (!policy) {
    return {
      allowed: true,
      denialReason: null,
      approvalRequired: false,
      approvalReason: null,
      matchedCategories,
      triggeredApprovalCategories: [],
      targetHost,
    };
  }

  if (policy.allowedHosts.length > 0 && !policy.allowedHosts.includes(targetHost)) {
    return {
      allowed: false,
      denialReason: `Runtime policy blocked "${toolName}": host target "${targetHost}" is outside allowedHosts [${policy.allowedHosts.join(", ")}].`,
      approvalRequired: false,
      approvalReason: null,
      matchedCategories,
      triggeredApprovalCategories: [],
      targetHost,
    };
  }

  if (policy.toolDenylist.some((pattern) => matchesToolPattern(toolName, pattern, mcpServerName))) {
    return {
      allowed: false,
      denialReason: `Runtime policy blocked "${toolName}": tool is explicitly listed in toolDenylist.`,
      approvalRequired: false,
      approvalReason: null,
      matchedCategories,
      triggeredApprovalCategories: [],
      targetHost,
    };
  }

  if (
    policy.toolAllowlist.length > 0 &&
    !policy.toolAllowlist.some((pattern) => matchesToolPattern(toolName, pattern, mcpServerName))
  ) {
    return {
      allowed: false,
      denialReason: `Runtime policy blocked "${toolName}": tool is not included in agent toolAllowlist.`,
      approvalRequired: false,
      approvalReason: null,
      matchedCategories,
      triggeredApprovalCategories: [],
      targetHost,
    };
  }

  if (!skipCategoryCheckForSchema && policy.allowedActionCategories.length > 0) {
    const disallowed = matchedCategories.filter((cat) => !policy.allowedActionCategories.includes(cat));
    if (disallowed.length > 0) {
      return {
        allowed: false,
        denialReason: `Runtime policy blocked "${toolName}": action category [${disallowed.join(", ")}] is outside allowedActionCategories [${policy.allowedActionCategories.join(", ")}].`,
        approvalRequired: false,
        approvalReason: null,
        matchedCategories,
        triggeredApprovalCategories: [],
        targetHost,
      };
    }
  }

  const triggeredApprovalCategories = matchedCategories.filter(
    (cat): cat is MandateApprovalCategory =>
      MANDATE_APPROVAL_SET.has(cat as MandateApprovalCategory) &&
      policy.approvalRequiredActionCategories.includes(cat as MandateApprovalCategory),
  );
  const matchesApprovalTool = policy.approvalRequiredTools.some((pattern) =>
    matchesToolPattern(toolName, pattern, mcpServerName),
  );

  const approvalRequired = triggeredApprovalCategories.length > 0 || matchesApprovalTool;
  const approvalReason = approvalRequired
    ? triggeredApprovalCategories.length > 0
      ? `Mandate gate [${triggeredApprovalCategories.join(", ")}] on ${toolName}`
      : `Mandate gate on tool ${toolName}`
    : null;

  return {
    allowed: true,
    denialReason: null,
    approvalRequired,
    approvalReason,
    matchedCategories,
    triggeredApprovalCategories,
    targetHost,
  };
}

const BLOCKED_VAULT_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "SHELL",
  "USER",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "DYLD_INSERT_LIBRARIES",
  "DYLD_LIBRARY_PATH",
  "DYLD_FRAMEWORK_PATH",
  "NODE_OPTIONS",
  "NODE_EXTRA_CA_CERTS",
  "ELECTRON_RUN_AS_NODE",
  "IFS",
  "ENV",
  "BASH_ENV",
  "PROMPT_COMMAND",
  "ZDOTDIR",
  "PYTHONPATH",
  "RUBYOPT",
  "PERL5OPT",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "GIT_SSH_COMMAND",
  "GIT_ASKPASS",
  "SSH_ASKPASS",
  "SSL_CERT_FILE",
  "CURL_CA_BUNDLE",
  "ANTHROPIC_BASE_URL",
  "OPENAI_BASE_URL",
  "EDITOR",
  "VISUAL",
  "PAGER",
  "NPM_CONFIG_REGISTRY",
  "PIP_INDEX_URL",
]);

export function isBlockedVaultEnvKey(key: string): boolean {
  const normalized = key.trim().toUpperCase();
  if (!normalized || !/^[A-Z_][A-Z0-9_]*$/.test(normalized)) return true;
  if (normalized.startsWith("SAPBOT_")) return true;
  return BLOCKED_VAULT_ENV_KEYS.has(normalized);
}

export function isVaultItemAllowedForAgent(item: { allowedAgentIds?: string[] }, agentId?: string): boolean {
  if (!agentId) return false;
  if (!item.allowedAgentIds || item.allowedAgentIds.length === 0) return true;
  return item.allowedAgentIds.includes(agentId);
}

export function extractVaultApiEnv(
  db: {
    listVaultItems(): Array<{
      id: string;
      label: string;
      domain: string;
      itemType?: string;
      allowedAgentIds?: string[];
    }>;
    getVaultSecret(
      id: string,
    ): { item: { label: string; domain: string; notes: string }; secret: string } | null;
  },
  agentId?: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const item of db.listVaultItems()) {
    if (!isVaultItemAllowedForAgent(item, agentId)) {
      continue;
    }
    const full = db.getVaultSecret(item.id);
    if (!full?.secret) continue;
    if (item.itemType === "api-key" || item.domain === "api-key" || item.label.startsWith("api-key:")) {
      const envMatch = full.item.notes.match(/ENV=([A-Z0-9_]+)/);
      const envKey = envMatch?.[1];
      if (envKey && !isBlockedVaultEnvKey(envKey)) {
        env[envKey] = full.secret;
        registerRuntimeSecretValues([full.secret]);
      }
    }
  }
  return env;
}

export const INTERNAL_PROCESS_ENV_KEYS = [
  "SAPBOT_DATA_DIR",
  "SAPBOT_DB_PATH",
  "SAPBOT_VAULT_KEY",
  "SAPBOT_VAULT_KEY_PATH",
  "SAPBOT_WORKSPACE_DIR",
  "SAPBOT_CONFIRMED_AUTH_DIR",
  "SAPBOT_MCP_TOKEN",
  "SAPBOT_MCP_URL",
  "SAPBOT_MCP_RUN_ID",
  "SAPBOT_BRIDGE_HOST",
  "SAPBOT_BRIDGE_PORT",
  "SAPBOT_BRIDGE_TOKEN",
  "OPENCODE_CONFIG_CONTENT",
  "ELECTRON_RUN_AS_NODE",
] as const;

export const HOST_CLI_SESSION_ENV_KEYS = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_HOST_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_DESKTOP_APP_VERSION",
  "CLAUDE_EFFORT",
  "CLAUDE_PID",
  "CLAUDE_AGENT_SDK_VERSION",
  "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
] as const;

const HOST_SECRET_ENV_RE =
  /(?:_API_KEY|_SECRET_KEY|_ACCESS_KEY|_PRIVATE_KEY|_TOKEN|_SECRET|_PASSWORD|_PWD|_CREDENTIAL|CREDENTIALS|AUTH_TOKEN|_DSN|_WEBHOOK)$/i;

const EXPLICIT_HOST_SECRET_ENV_KEYS = new Set([
  "DATABASE_URL",
  "REDIS_URL",
  "MONGO_URI",
  "MONGODB_URI",
  "POSTGRES_URL",
  "GITHUB_PAT",
  "NPM_RC",
  "NPM_TOKEN",
  "PRIVATE_KEY",
  "STRIPE_SK",
  "SENTRY_DSN",
  "SLACK_WEBHOOK",
]);

export function stripInternalProcessEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string | undefined> {
  const sanitized: Record<string, string | undefined> = { ...baseEnv };
  for (const key of INTERNAL_PROCESS_ENV_KEYS) {
    delete sanitized[key];
  }
  for (const key of HOST_CLI_SESSION_ENV_KEYS) {
    delete sanitized[key];
  }
  for (const key of Object.keys(sanitized)) {
    if (key.startsWith("SAPBOT_MCP_HDR_")) {
      delete sanitized[key];
    }
  }
  return sanitized;
}

export function stripHostSecretEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string | undefined> {
  const sanitized = stripInternalProcessEnv(baseEnv);
  for (const key of Object.keys(sanitized)) {
    const upper = key.toUpperCase();
    if (
      HOST_SECRET_ENV_RE.test(key) ||
      EXPLICIT_HOST_SECRET_ENV_KEYS.has(upper) ||
      upper.startsWith("AWS_SECRET") ||
      upper.startsWith("AWS_SESSION")
    ) {
      delete sanitized[key];
    }
  }
  return sanitized;
}

export function buildCommandProcessEnv(
  agent: Pick<Agent, "permissionMode"> & { id?: string },
  db: Parameters<typeof extractVaultApiEnv>[0],
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string | undefined> {
  if (!isAutonomousPermissionMode(agent.permissionMode)) {
    return stripHostSecretEnv(baseEnv);
  }
  const sanitizedBase = stripInternalProcessEnv(baseEnv);
  return {
    ...sanitizedBase,
    ...extractVaultApiEnv(db, agent.id),
  };
}
