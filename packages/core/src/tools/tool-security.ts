import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { Agent } from "@sapbot/contracts";

export type ToolRisk = "read" | "write" | "exec" | "interactive" | "external";

const MAX_SYMLINK_DEPTH = 24;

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
  const macDevProviderAccountsDir = join(macAppSupportDir, "SapBot Dev", "provider-accounts");
  const configProviderAccountsDir = join(homedir(), ".config", "SapBot", "provider-accounts");
  const dotSapbotProviderAccountsDir = join(dotSapbot, "provider-accounts");
  if (
    isWithinDir(canonical, macProviderAccountsDir) ||
    isWithinDir(canonical, macDevProviderAccountsDir) ||
    isWithinDir(canonical, configProviderAccountsDir) ||
    isWithinDir(canonical, dotSapbotProviderAccountsDir)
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

  if (agent.permissionMode === "full-access") {
    return canonical;
  }

  void mode; // workspace-only and ask enforce workspace/allowedFolders containment for both read and write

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
  if (!agentId) return true;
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
      }
    }
  }
  return env;
}

export const INTERNAL_PROCESS_ENV_KEYS = [
  "SAPBOT_VAULT_KEY",
  "SAPBOT_MCP_TOKEN",
  "SAPBOT_MCP_URL",
  "SAPBOT_MCP_RUN_ID",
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
  if (agent.permissionMode !== "full-access") {
    return stripHostSecretEnv(baseEnv);
  }
  const sanitizedBase = stripInternalProcessEnv(baseEnv);
  return {
    ...sanitizedBase,
    ...extractVaultApiEnv(db, agent.id),
  };
}
