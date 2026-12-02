import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AccountUsageLimits } from "@sapbot/contracts";
import { parseCodexRateLimitsResult } from "./usage-limits.js";

export type DiscoveredAccountSource = "sapbot" | "cli-default";

export interface CliAccountTelemetry {
  cliInputTokens: number;
  cliOutputTokens: number;
  cliSessions: number;
  quotaUsedPercent: number | null;
  quotaWindowMinutes: number | null;
  quotaResetsAt: string | null;
  usageLimits?: AccountUsageLimits | null;
  lastActivityAt: string | null;
}

export interface DiscoveredCliAccount extends CliAccountTelemetry {
  providerId: string;
  label: string;
  email: string | null;
  plan: string | null;
  profileDir: string;
  source: DiscoveredAccountSource;
}

export interface AccountProcessConfig {
  extraEnv: Record<string, string | undefined>;
  extraAcpArgs: string[];
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function safeReadJson(filePath: string): Record<string, unknown> | null {
  try {
    if (!existsSync(filePath)) return null;
    const raw = readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function safeReadText(filePath: string): string | null {
  try {
    if (!existsSync(filePath)) return null;
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function hasAuthFieldsInObject(obj: Record<string, unknown> | null): boolean {
  if (!obj) return false;
  for (const [key, val] of Object.entries(obj)) {
    if (/(?:token|secret|key|auth|session|oauth|credential|email|account)/i.test(key)) {
      if (typeof val === "string" && val.trim().length > 0) return true;
      if (val && typeof val === "object") {
        if (Array.isArray(val) ? val.length > 0 : Object.keys(val).length > 0) return true;
      }
    }
  }
  return false;
}

/** Decode unverified JWT payload claims strictly for reading local display metadata (email/plan). */
export function decodeJwtPayload(token: string | null | undefined): Record<string, unknown> | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const jsonText = Buffer.from(`${b64}${pad}`, "base64").toString("utf8");
    const parsed: unknown = JSON.parse(jsonText);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Return the root folder where SapBot stores isolated multi-account CLI profiles. */
export function getSapBotProviderAccountsRoot(): string {
  const dataDir = process.env.SAPBOT_DATA_DIR?.trim();
  if (dataDir && process.platform !== "darwin") {
    return path.join(path.resolve(dataDir), "provider-accounts");
  }
  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "SapBot", "provider-accounts");
  }
  return path.join(home, ".sapbot", "provider-accounts");
}

/** Allocate an isolated profile directory for a new subscription/OAuth account. */
export function allocateProviderProfileDir(providerId: string, accountId: string): string {
  const root = getSapBotProviderAccountsRoot();
  const slugProvider = providerId.replace(/[^a-z0-9_-]/gi, "-");
  const shortId = accountId.replace(/[^a-z0-9_-]/gi, "").slice(0, 12) || String(Date.now());
  const dir = path.join(root, `${slugProvider}-${shortId}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * Build isolated CLI env vars and flags for a specific provider account profile directory.
 * Avoids overriding env when using the default system profile or when `profileDir` is null.
 */
export function buildProviderAccountProcessConfig(
  providerId: string,
  profileDir?: string | null,
): AccountProcessConfig {
  const trimmed = profileDir?.trim();
  if (!trimmed) {
    return { extraEnv: {}, extraAcpArgs: [] };
  }

  const defaultDir = defaultCliProfileDir(providerId);
  if (defaultDir && path.resolve(trimmed) === path.resolve(defaultDir)) {
    return { extraEnv: {}, extraAcpArgs: [] };
  }

  if (providerId === "codex") {
    return { extraEnv: { CODEX_HOME: trimmed }, extraAcpArgs: [] };
  }
  if (providerId === "claude") {
    return { extraEnv: { CLAUDE_CONFIG_DIR: trimmed }, extraAcpArgs: [] };
  }
  if (providerId === "grok") {
    return { extraEnv: { GROK_HOME: trimmed }, extraAcpArgs: [] };
  }
  if (providerId === "gemini") {
    return {
      extraEnv: {
        GEMINI_CLI_HOME: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "antigravity") {
    return {
      extraEnv: {
        GEMINI_CLI_HOME: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
        XDG_DATA_HOME: path.join(trimmed, "data"),
        WSL_DISTRO_NAME: "SapBot",
      },
      extraAcpArgs: ["--gemini-dir", trimmed],
    };
  }
  if (providerId === "opencode") {
    return {
      extraEnv: {
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
        XDG_DATA_HOME: path.join(trimmed, "data"),
        XDG_STATE_HOME: path.join(trimmed, "state"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "copilot") {
    return {
      extraEnv: {
        COPILOT_HOME: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "kimi") {
    return {
      extraEnv: {
        KIMI_SHARE_DIR: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "cursor") {
    return {
      extraEnv: {
        CURSOR_CONFIG_DIR: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "hermes") {
    return {
      extraEnv: {
        HERMES_HOME: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "mistral") {
    return {
      extraEnv: {
        MISTRAL_HOME: trimmed,
        VIBE_HOME: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "devin") {
    return {
      extraEnv: {
        DEVIN_HOME: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "pi") {
    return {
      extraEnv: {
        PI_CODING_AGENT_DIR: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "muse") {
    return {
      extraEnv: {
        MUSE_HOME: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }
  if (providerId === "cline") {
    return {
      extraEnv: {
        CLINE_DIR: trimmed,
        XDG_CONFIG_HOME: path.join(trimmed, "config"),
      },
      extraAcpArgs: [],
    };
  }

  return { extraEnv: {}, extraAcpArgs: [] };
}

function defaultCliProfileDir(providerId: string): string | null {
  const home = os.homedir();
  switch (providerId) {
    case "codex":
      return path.join(home, ".codex");
    case "claude":
      return path.join(home, ".claude");
    case "gemini":
    case "antigravity":
      return path.join(home, ".gemini");
    case "grok":
      return path.join(home, ".grok");
    case "cursor":
      return path.join(home, ".cursor");
    case "kimi":
      return path.join(home, ".kimi");
    case "copilot":
      return path.join(home, ".copilot");
    case "hermes":
      return path.join(home, ".hermes");
    case "mistral":
      return path.join(home, ".vibe");
    case "devin":
      return path.join(home, ".devin");
    case "pi":
      return path.join(home, ".pi");
    case "muse":
      return path.join(home, ".muse");
    case "cline":
      return path.join(home, ".cline");
    default:
      return null;
  }
}

export interface ExtractedAccountIdentity {
  signedIn: boolean;
  email: string | null;
  plan: string | null;
  defaultLabel: string;
}

/** Extract safe non-secret account identity metadata (email + plan) from a CLI profile directory. */
export function extractAccountIdentityFromDir(
  providerId: string,
  profileDir: string,
): ExtractedAccountIdentity {
  const home = os.homedir();

  if (providerId === "codex") {
    const auth = safeReadJson(path.join(profileDir, "auth.json"));
    if (!auth) {
      return { signedIn: false, email: null, plan: null, defaultLabel: "Codex Account" };
    }
    const tokens =
      auth.tokens && typeof auth.tokens === "object" ? (auth.tokens as Record<string, unknown>) : null;
    const idToken = typeof tokens?.id_token === "string" ? tokens.id_token : null;
    const claims = decodeJwtPayload(idToken);
    const email = typeof claims?.email === "string" ? claims.email : null;
    const authClaim =
      claims?.["https://api.openai.com/auth"] && typeof claims["https://api.openai.com/auth"] === "object"
        ? (claims["https://api.openai.com/auth"] as Record<string, unknown>)
        : null;
    const plan =
      typeof authClaim?.chatgpt_plan_type === "string"
        ? authClaim.chatgpt_plan_type
        : typeof auth.auth_mode === "string"
          ? auth.auth_mode
          : null;
    const hasKey = typeof auth.OPENAI_API_KEY === "string" && auth.OPENAI_API_KEY.length > 0;
    const signedIn = Boolean(idToken || tokens?.access_token || hasKey);
    return {
      signedIn,
      email,
      plan,
      defaultLabel: email ?? "Codex Account",
    };
  }

  if (providerId === "antigravity") {
    const tokenObj =
      safeReadJson(path.join(profileDir, "antigravity-acp", "antigravity-oauth-token")) ??
      safeReadJson(path.join(profileDir, ".gemini", "antigravity-acp", "antigravity-oauth-token"));
    const acpToken =
      safeReadJson(path.join(profileDir, "antigravity-acp", "acp_token.json")) ??
      safeReadJson(path.join(profileDir, "antigravity-cli", "acp_token.json")) ??
      safeReadJson(path.join(profileDir, ".gemini", "antigravity-cli", "acp_token.json"));
    const pluginSecrets =
      safeReadJson(path.join(profileDir, "config", "antigravity", "plugin-secrets.json")) ??
      (profileDir === path.join(home, ".gemini")
        ? safeReadJson(path.join(home, ".config", "antigravity", "plugin-secrets.json"))
        : null);
    const hasPluginSecrets = Boolean(
      pluginSecrets &&
        Object.values(pluginSecrets).some((v) => (typeof v === "string" ? v.trim().length > 0 : Boolean(v))),
    );
    const googleAccounts =
      safeReadJson(path.join(profileDir, "google_accounts.json")) ??
      safeReadJson(path.join(profileDir, ".gemini", "google_accounts.json"));
    const oauthCreds =
      safeReadJson(path.join(profileDir, "oauth_creds.json")) ??
      safeReadJson(path.join(profileDir, ".gemini", "oauth_creds.json"));
    const claims = decodeJwtPayload(typeof oauthCreds?.id_token === "string" ? oauthCreds.id_token : null);
    const email =
      (typeof tokenObj?.id_token_email === "string" ? tokenObj.id_token_email : null) ??
      (typeof googleAccounts?.active === "string" ? googleAccounts.active : null) ??
      (typeof claims?.email === "string" ? claims.email : null);
    const plan =
      typeof tokenObj?.auth_method === "string"
        ? tokenObj.auth_method
        : hasPluginSecrets
          ? "oauth-personal"
          : null;
    const signedIn = Boolean(tokenObj || acpToken || oauthCreds || hasPluginSecrets);
    return {
      signedIn,
      email,
      plan,
      defaultLabel: email ?? "Antigravity Account",
    };
  }

  if (providerId === "gemini") {
    const directAccounts = safeReadJson(path.join(profileDir, "google_accounts.json"));
    const nestedAccounts = safeReadJson(path.join(profileDir, ".gemini", "google_accounts.json"));
    const oauthCreds =
      safeReadJson(path.join(profileDir, "oauth_creds.json")) ??
      safeReadJson(path.join(profileDir, ".gemini", "oauth_creds.json"));
    const claims = decodeJwtPayload(typeof oauthCreds?.id_token === "string" ? oauthCreds.id_token : null);
    const email =
      (typeof directAccounts?.active === "string" ? directAccounts.active : null) ??
      (typeof nestedAccounts?.active === "string" ? nestedAccounts.active : null) ??
      (typeof claims?.email === "string" ? claims.email : null);
    const signedIn = Boolean(oauthCreds || email);
    return {
      signedIn,
      email,
      plan: signedIn ? "google-oauth" : null,
      defaultLabel: email ?? "Gemini CLI Account",
    };
  }

  if (providerId === "grok") {
    const auth = safeReadJson(path.join(profileDir, "auth.json"));
    if (!auth) {
      return { signedIn: false, email: null, plan: null, defaultLabel: "Grok Account" };
    }
    let email: string | null = typeof auth.email === "string" ? auth.email : null;
    let plan: string | null = null;
    let hasSession = false;
    for (const value of Object.values(auth)) {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const entry = value as Record<string, unknown>;
        if (typeof entry.email === "string" && !email) {
          email = entry.email;
        }
        if (typeof entry.coding_data_team === "string" && !plan) {
          plan = entry.coding_data_team;
        }
        if (typeof entry.key === "string" || typeof entry.refresh_token === "string") {
          hasSession = true;
        }
      }
    }
    return {
      signedIn: hasSession || Boolean(email),
      email,
      plan,
      defaultLabel: email ?? "Grok Account",
    };
  }

  if (providerId === "claude") {
    const creds = safeReadJson(path.join(profileDir, ".credentials.json"));
    const localClaudeJson = safeReadJson(path.join(profileDir, ".claude.json"));
    const rootClaudeJson =
      profileDir === path.join(home, ".claude") ? safeReadJson(path.join(home, ".claude.json")) : null;
    const claudeMeta = localClaudeJson ?? rootClaudeJson;
    const oauthAccount =
      claudeMeta?.oauthAccount && typeof claudeMeta.oauthAccount === "object"
        ? (claudeMeta.oauthAccount as Record<string, unknown>)
        : null;
    const claudeAiOauth =
      creds?.claudeAiOauth && typeof creds.claudeAiOauth === "object"
        ? (creds.claudeAiOauth as Record<string, unknown>)
        : null;
    const email =
      typeof oauthAccount?.emailAddress === "string" && oauthAccount.emailAddress.trim()
        ? oauthAccount.emailAddress.trim()
        : null;
    const plan =
      typeof claudeAiOauth?.subscriptionType === "string"
        ? claudeAiOauth.subscriptionType
        : typeof oauthAccount?.billingType === "string"
          ? oauthAccount.billingType
          : null;
    const signedIn = Boolean(creds || email);
    return {
      signedIn,
      email,
      plan,
      defaultLabel: email ?? "Claude Account",
    };
  }

  if (providerId === "cursor") {
    const cliConfig = safeReadJson(path.join(profileDir, "cli-config.json"));
    const authJson = safeReadJson(path.join(profileDir, "auth.json"));
    const email =
      (typeof authJson?.email === "string" && authJson.email.trim() ? authJson.email.trim() : null) ??
      (typeof cliConfig?.email === "string" && cliConfig.email.trim() ? cliConfig.email.trim() : null);
    const signedIn = Boolean(hasAuthFieldsInObject(authJson) || hasAuthFieldsInObject(cliConfig));
    return {
      signedIn,
      email,
      plan: signedIn ? "cursor" : null,
      defaultLabel: email ?? "Cursor Account",
    };
  }

  if (providerId === "kimi") {
    const tomlText = safeReadText(path.join(profileDir, "config.toml"));
    const authJson =
      safeReadJson(path.join(profileDir, "auth.json")) ??
      safeReadJson(path.join(profileDir, "credentials.json"));
    const credDirEntries = safeReaddir(path.join(profileDir, "credentials")).filter(
      (entry) => !entry.startsWith("."),
    );
    const hasTomlCred = Boolean(
      tomlText &&
        /(?:api_key|access_token|refresh_token|oauth_token|token)\s*=\s*["'][^"'\s]+["']/i.test(tomlText),
    );
    const signedIn = Boolean(hasTomlCred || hasAuthFieldsInObject(authJson) || credDirEntries.length > 0);
    return {
      signedIn,
      email: null,
      plan: signedIn ? "kimi" : null,
      defaultLabel: "Kimi Account",
    };
  }

  if (providerId === "copilot") {
    const cfg = safeReadJson(path.join(profileDir, "config.json"));
    const hosts = safeReadJson(path.join(profileDir, "hosts.json"));
    const apps = safeReadJson(path.join(profileDir, "apps.json"));
    const ghHostsPath = path.join(home, ".config", "github-copilot", "hosts.json");
    const ghAppsPath = path.join(home, ".config", "github-copilot", "apps.json");
    const defaultDir = path.join(home, ".copilot");
    const extraHosts = profileDir === defaultDir ? safeReadJson(ghHostsPath) : null;
    const extraApps = profileDir === defaultDir ? safeReadJson(ghAppsPath) : null;

    const email =
      (typeof cfg?.logged_in_users === "string" && cfg.logged_in_users.trim()
        ? cfg.logged_in_users.trim()
        : null) ??
      (Array.isArray(cfg?.logged_in_users) && cfg.logged_in_users.length > 0
        ? String(
            (cfg.logged_in_users[0] as Record<string, unknown> | undefined)?.login ??
              cfg.logged_in_users[0] ??
              "",
          ).trim() || null
        : null);
    const hasOauthMap = (obj: Record<string, unknown> | null): boolean =>
      Boolean(
        obj &&
          Object.values(obj).some(
            (v) =>
              v && typeof v === "object" && typeof (v as Record<string, unknown>).oauth_token === "string",
          ),
      );
    const signedIn = Boolean(
      email ||
        hasAuthFieldsInObject(cfg) ||
        hasOauthMap(hosts) ||
        hasOauthMap(apps) ||
        hasOauthMap(extraHosts) ||
        hasOauthMap(extraApps),
    );
    return {
      signedIn,
      email,
      plan: signedIn ? "github-copilot" : null,
      defaultLabel: email ?? "GitHub Copilot",
    };
  }

  if (
    providerId === "hermes" ||
    providerId === "mistral" ||
    providerId === "devin" ||
    providerId === "pi" ||
    providerId === "muse" ||
    providerId === "cline"
  ) {
    const authJson =
      safeReadJson(path.join(profileDir, "auth.json")) ??
      safeReadJson(path.join(profileDir, "credentials.json")) ??
      safeReadJson(path.join(profileDir, "oauth_creds.json"));
    const cfgJson =
      safeReadJson(path.join(profileDir, "config.json")) ??
      safeReadJson(path.join(profileDir, "settings.json"));
    const tomlText = safeReadText(path.join(profileDir, "config.toml"));
    const envText = safeReadText(path.join(profileDir, ".env"));
    const hasTomlCred = Boolean(
      tomlText &&
        /(?:api_key|access_token|refresh_token|oauth_token|token)\s*=\s*["'][^"'\s]+["']/i.test(tomlText),
    );
    const hasEnvCred = Boolean(
      envText && /^(?:[A-Z0-9_]*(?:KEY|TOKEN|SECRET)[A-Z0-9_]*)=[^\s#]+/im.test(envText),
    );
    const email =
      (typeof authJson?.email === "string" && authJson.email.trim() ? authJson.email.trim() : null) ??
      (typeof authJson?.account_email === "string" && authJson.account_email.trim()
        ? authJson.account_email.trim()
        : null) ??
      (typeof cfgJson?.email === "string" && cfgJson.email.trim() ? cfgJson.email.trim() : null);
    const signedIn = Boolean(
      hasAuthFieldsInObject(authJson) || hasAuthFieldsInObject(cfgJson) || hasTomlCred || hasEnvCred || email,
    );
    const labelMap: Record<string, string> = {
      hermes: "Hermes CLI",
      mistral: "Mistral Vibe",
      devin: "Devin CLI",
      pi: "Pi CLI",
      muse: "Muse CLI",
      cline: "Cline CLI",
    };
    return {
      signedIn,
      email,
      plan: signedIn ? providerId : null,
      defaultLabel: email ?? labelMap[providerId] ?? providerId,
    };
  }

  return { signedIn: false, email: null, plan: null, defaultLabel: providerId };
}

function collectRecentJsonlFiles(dir: string, maxFiles = 35): Array<{ filePath: string; mtimeMs: number }> {
  if (!existsSync(dir)) return [];
  const collected: Array<{ filePath: string; mtimeMs: number }> = [];
  const stack: Array<{ current: string; depth: number }> = [{ current: dir, depth: 0 }];

  while (stack.length > 0) {
    const next = stack.pop();
    if (!next) continue;
    for (const entry of safeReaddir(next.current)) {
      const fullPath = path.join(next.current, entry);
      try {
        const st = statSync(fullPath);
        if (st.isDirectory() && next.depth < 4) {
          stack.push({ current: fullPath, depth: next.depth + 1 });
        } else if (st.isFile() && entry.endsWith(".jsonl")) {
          collected.push({ filePath: fullPath, mtimeMs: st.mtimeMs });
        }
      } catch {
        // Ignore unreadable paths
      }
    }
  }

  return collected.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, maxFiles);
}

function readTailText(filePath: string, maxBytes = 64 * 1024): string {
  const st = statSync(filePath);
  if (st.size <= maxBytes) {
    return readFileSync(filePath, "utf8");
  }
  const fd = openSync(filePath, "r");
  try {
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    const buf = Buffer.allocUnsafe(len);
    const bytesRead = readSync(fd, buf, 0, len, start);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function emptyTelemetry(): CliAccountTelemetry {
  return {
    cliInputTokens: 0,
    cliOutputTokens: 0,
    cliSessions: 0,
    quotaUsedPercent: null,
    quotaWindowMinutes: null,
    quotaResetsAt: null,
    usageLimits: null,
    lastActivityAt: null,
  };
}

/**
 * Read bounded local CLI token usage and rate-limit quota telemetry from a profile directory.
 * Scans only recent session files so UI/API queries remain fast (<40ms).
 */
export function readCliAccountTelemetry(providerId: string, profileDir?: string | null): CliAccountTelemetry {
  if (!profileDir || !existsSync(profileDir)) {
    return emptyTelemetry();
  }

  if (providerId === "codex") {
    const files = collectRecentJsonlFiles(path.join(profileDir, "sessions"), 35);
    let cliInputTokens = 0;
    let cliOutputTokens = 0;
    let quotaUsedPercent: number | null = null;
    let quotaWindowMinutes: number | null = null;
    let quotaResetsAt: string | null = null;
    let usageLimits: AccountUsageLimits | null = null;
    let lastActivityAt: string | null = files[0] ? new Date(files[0].mtimeMs).toISOString() : null;

    for (const file of files) {
      try {
        const lines = readTailText(file.filePath, 96 * 1024).split(/\r?\n/);
        let sessionInput = 0;
        let sessionOutput = 0;

        for (let i = lines.length - 1; i >= 0; i -= 1) {
          const line = lines[i]?.trim();
          if (!line?.includes("token_count")) continue;
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          const payload =
            parsed.payload && typeof parsed.payload === "object"
              ? (parsed.payload as Record<string, unknown>)
              : null;
          if (payload?.type !== "token_count") continue;

          if (!lastActivityAt && typeof parsed.timestamp === "string") {
            lastActivityAt = parsed.timestamp;
          }

          const info =
            payload.info && typeof payload.info === "object"
              ? (payload.info as Record<string, unknown>)
              : null;
          const totalUsage =
            info?.total_token_usage && typeof info.total_token_usage === "object"
              ? (info.total_token_usage as Record<string, unknown>)
              : null;
          if (totalUsage && sessionInput === 0 && sessionOutput === 0) {
            sessionInput = Number(totalUsage.input_tokens ?? 0) || 0;
            sessionOutput = Number(totalUsage.output_tokens ?? 0) || 0;
          }

          if (quotaUsedPercent === null && payload.rate_limits && typeof payload.rate_limits === "object") {
            const rl = payload.rate_limits as Record<string, unknown>;
            const primary =
              rl.primary && typeof rl.primary === "object" ? (rl.primary as Record<string, unknown>) : null;
            if (primary && typeof primary.used_percent === "number") {
              quotaUsedPercent = primary.used_percent;
              quotaWindowMinutes = typeof primary.window_minutes === "number" ? primary.window_minutes : null;
              if (typeof primary.resets_at === "number" && Number.isFinite(primary.resets_at)) {
                quotaResetsAt = new Date(primary.resets_at * 1000).toISOString();
              }
            }
            const parsedWindows = parseCodexRateLimitsResult({ rateLimits: rl });
            if (parsedWindows.length > 0) {
              usageLimits = {
                checkedAt:
                  typeof parsed.timestamp === "string"
                    ? parsed.timestamp
                    : files[0]
                      ? new Date(files[0].mtimeMs).toISOString()
                      : new Date().toISOString(),
                windows: parsedWindows,
                unavailableReason: null,
                unavailableMessage: null,
              };
            }
          }

          if (sessionInput > 0 && quotaUsedPercent !== null) {
            break;
          }
        }

        cliInputTokens += Math.max(0, Math.round(sessionInput));
        cliOutputTokens += Math.max(0, Math.round(sessionOutput));
      } catch {
        // Ignore individual corrupt session files
      }
    }

    return {
      cliInputTokens,
      cliOutputTokens,
      cliSessions: files.length,
      quotaUsedPercent,
      quotaWindowMinutes,
      quotaResetsAt,
      usageLimits,
      lastActivityAt,
    };
  }

  if (providerId === "claude") {
    const files = collectRecentJsonlFiles(path.join(profileDir, "projects"), 30);
    let cliInputTokens = 0;
    let cliOutputTokens = 0;

    for (const file of files) {
      try {
        const lines = readTailText(file.filePath, 96 * 1024).split(/\r?\n/);
        for (const rawLine of lines) {
          if (!rawLine.includes('"usage"')) continue;
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(rawLine) as Record<string, unknown>;
          } catch {
            continue;
          }
          const msg =
            parsed.message && typeof parsed.message === "object"
              ? (parsed.message as Record<string, unknown>)
              : null;
          if (!msg || msg.model === "<synthetic>") continue;
          const usage =
            msg.usage && typeof msg.usage === "object" ? (msg.usage as Record<string, unknown>) : null;
          if (!usage) continue;
          cliInputTokens += Number(usage.input_tokens ?? 0) || 0;
          cliOutputTokens += Number(usage.output_tokens ?? 0) || 0;
        }
      } catch {
        // Ignore unreadable file
      }
    }

    return {
      cliInputTokens: Math.max(0, Math.round(cliInputTokens)),
      cliOutputTokens: Math.max(0, Math.round(cliOutputTokens)),
      cliSessions: files.length,
      quotaUsedPercent: null,
      quotaWindowMinutes: null,
      quotaResetsAt: null,
      lastActivityAt: files[0] ? new Date(files[0].mtimeMs).toISOString() : null,
    };
  }

  if (providerId === "grok") {
    const files = collectRecentJsonlFiles(path.join(profileDir, "sessions"), 25);
    return {
      cliInputTokens: 0,
      cliOutputTokens: 0,
      cliSessions: files.length,
      quotaUsedPercent: null,
      quotaWindowMinutes: null,
      quotaResetsAt: null,
      lastActivityAt: files[0] ? new Date(files[0].mtimeMs).toISOString() : null,
    };
  }

  if (providerId === "antigravity") {
    const convFiles = safeReaddir(path.join(profileDir, "antigravity-acp", "conversations")).filter(
      (f) => f.endsWith(".pb") || f.endsWith(".json"),
    );
    return {
      cliInputTokens: 0,
      cliOutputTokens: 0,
      cliSessions: convFiles.length,
      quotaUsedPercent: null,
      quotaWindowMinutes: null,
      quotaResetsAt: null,
      lastActivityAt: null,
    };
  }

  if (
    providerId === "hermes" ||
    providerId === "mistral" ||
    providerId === "devin" ||
    providerId === "pi" ||
    providerId === "muse" ||
    providerId === "cline"
  ) {
    const files = collectRecentJsonlFiles(profileDir, 20);
    return {
      cliInputTokens: 0,
      cliOutputTokens: 0,
      cliSessions: files.length,
      quotaUsedPercent: null,
      quotaWindowMinutes: null,
      quotaResetsAt: null,
      lastActivityAt: files[0] ? new Date(files[0].mtimeMs).toISOString() : null,
    };
  }

  return emptyTelemetry();
}

const SCAN_PROVIDER_IDS = [
  "codex",
  "claude",
  "antigravity",
  "gemini",
  "grok",
  "cursor",
  "kimi",
  "copilot",
  "hermes",
  "mistral",
  "devin",
  "pi",
  "muse",
  "cline",
] as const;

/**
 * Scan standard home dot-directories and SapBot isolated account profiles
 * on this Mac so multi-account subscriptions are visible and selectable.
 */
export function discoverSystemProviderAccounts(options?: {
  includeTelemetry?: boolean;
  providerId?: string;
}): DiscoveredCliAccount[] {
  const includeTelemetry = options?.includeTelemetry ?? true;
  const targetProviderId = options?.providerId ?? null;
  const discovered: DiscoveredCliAccount[] = [];
  const seenKeys = new Set<string>();

  const registerCandidate = (
    providerId: string,
    profileDir: string,
    source: DiscoveredAccountSource,
    explicitLabel?: string | null,
  ) => {
    if (targetProviderId && providerId !== targetProviderId) return;
    const resolvedDir = path.resolve(profileDir);
    const identity = extractAccountIdentityFromDir(providerId, resolvedDir);
    if (!identity.signedIn) return;

    const dedupeKey = identity.email
      ? `${providerId}::email::${identity.email.toLowerCase()}`
      : `${providerId}::dir::${resolvedDir}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);

    const telemetry = includeTelemetry ? readCliAccountTelemetry(providerId, resolvedDir) : emptyTelemetry();
    discovered.push({
      providerId,
      label: explicitLabel?.trim() || identity.defaultLabel,
      email: identity.email,
      plan: identity.plan,
      profileDir: resolvedDir,
      source,
      ...telemetry,
    });
  };

  // 1. Standard CLI directories under $HOME
  for (const providerId of SCAN_PROVIDER_IDS) {
    const dir = defaultCliProfileDir(providerId);
    if (dir && existsSync(dir)) {
      registerCandidate(providerId, dir, "cli-default");
    }
  }

  // 2. SapBot isolated provider-accounts directories (SAPBOT_DATA_DIR primary + legacy ~/.sapbot fallback)
  const accountRoots = Array.from(
    new Set([
      getSapBotProviderAccountsRoot(),
      ...(process.platform !== "darwin" ? [path.join(os.homedir(), ".sapbot", "provider-accounts")] : []),
    ]),
  );
  for (const sapbotAccountsRoot of accountRoots) {
    if (!existsSync(sapbotAccountsRoot)) continue;
    for (const dirName of safeReaddir(sapbotAccountsRoot)) {
      if (dirName.startsWith(".")) continue;
      const fullDir = path.join(sapbotAccountsRoot, dirName);
      const matchedProvider = SCAN_PROVIDER_IDS.find((p) => dirName.startsWith(`${p}-`));
      if (matchedProvider) {
        registerCandidate(matchedProvider, fullDir, "sapbot");
      }
    }
  }

  return discovered;
}
