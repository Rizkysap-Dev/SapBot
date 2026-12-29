import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AppleAppQueryResult,
  BitwardenConnectorStatus,
  ComposioConnectorStatus,
  ConnectorOAuthFlowStatus,
  ConnectorVaultEntry,
  GitHubConnectorStatus,
  GitHubDeviceFlowState,
  GitHubIssueOrPr,
  GitHubRepoSummary,
  GoogleWorkspaceConfigInput,
  GoogleWorkspaceConnectorStatus,
  LinkedInConfigInput,
  LinkedInConnectorStatus,
  OnePasswordConnectorStatus,
  ProtonPassConnectorStatus,
  StartConnectorOAuthInput,
  UnlockBitwardenInput,
  VaultItemType,
} from "@sapbot/contracts";
import { buildAugmentedEnv, readCommandVersion, resolveExecutable } from "../providers/cli-discovery.js";
import { ProbeCache, terminateChildProcess } from "../runtime/resource-guards.js";
import type { SapBotDatabase } from "../storage/database.js";
import { registerRuntimeSecretValues } from "../tools/secret-redaction.js";
import {
  classifyConnectorHttpStatus,
  formatConnectorAuthError,
  readGitHubHttpFailure,
} from "./connector-auth-status.js";
import { ExternalOAuthConnectorManager } from "./external-oauth-connector.js";
import {
  GOOGLE_WORKSPACE_OAUTH_SPEC,
  GoogleWorkspaceConnectorService,
} from "./google-workspace-connector.js";
import { LINKEDIN_OAUTH_SPEC, LinkedInConnectorService } from "./linkedin-connector.js";

const execFileAsync = promisify(execFile);

interface GitHubStoredConfig extends Record<string, unknown> {
  token?: string;
  refreshToken?: string;
  expiresAtMs?: number;
  login?: string;
  name?: string;
  authMethod?: "pat" | "oauth_device" | "gh_cli";
  optedOut?: boolean;
}

function isAutomatedTestRun(): boolean {
  if (process.env.NODE_ENV === "test" || process.env.SAPBOT_DISABLE_HOST_GH_LOGOUT === "1") return true;
  return process.argv.some(
    (arg) =>
      arg === "test" || arg.endsWith(".test.ts") || arg.endsWith(".test.js") || arg.endsWith(".test.tsx"),
  );
}

function isManagedGhConfigDir(): boolean {
  const ghConfigDir = process.env.GH_CONFIG_DIR?.trim();
  const dataDir = process.env.SAPBOT_DATA_DIR?.trim();
  if (!ghConfigDir || !dataDir) return false;
  const resolvedGh = path.resolve(ghConfigDir);
  const resolvedData = path.resolve(dataDir);
  return resolvedGh === resolvedData || resolvedGh.startsWith(`${resolvedData}${path.sep}`);
}

function parseExpiresInSeconds(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

interface OnePasswordStoredConfig extends Record<string, unknown> {
  serviceAccountToken?: string;
}

interface BitwardenStoredConfig extends Record<string, unknown> {
  serverUrl?: string;
  email?: string;
  sessionKey?: string;
}

async function runCliCommand(
  cmd: string,
  args: string[],
  extraEnv?: Record<string, string>,
  timeoutMs = 6_000,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const binary = await resolveExecutable(cmd);
    if (!binary) return { ok: false, stdout: "", stderr: `${cmd} is not installed.` };
    if (args.length === 1 && args[0] === "--version") {
      const version = await readCommandVersion(binary);
      return { ok: Boolean(version), stdout: version ?? "", stderr: "" };
    }
    const { stdout, stderr } = await execFileAsync(binary, args, {
      killSignal: "SIGKILL",
      timeout: timeoutMs,
      env: buildAugmentedEnv(extraEnv),
      maxBuffer: 4 * 1024 * 1024,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (e.stdout ?? "").toString().trim(),
      stderr: (e.stderr ?? e.message ?? "Command failed").toString().trim(),
    };
  }
}

interface ActiveGitHubDeviceFlow {
  state: GitHubDeviceFlowState;
  cancelled: boolean;
  child?: ChildProcess;
  timer?: ReturnType<typeof setTimeout>;
  createdAtMs: number;
}

export interface ConnectorsManagerOptions {
  githubOAuthClientId?: string;
}

const BITWARDEN_2FA_METHOD_CODE: Record<"authenticator" | "email" | "yubikey", string> = {
  authenticator: "0",
  email: "1",
  yubikey: "3",
};

/**
 * Builds the non-interactive Bitwarden CLI arguments for initial `bw login` (with optional 2FA)
 * or subsequent `bw unlock` when an authenticated vault is locked.
 */
export function buildBitwardenCliArgs(params: {
  currentStatus: string;
  email?: string;
  twoFactorMethod?: "authenticator" | "email" | "yubikey";
  twoFactorCode?: string;
}): string[] {
  if (params.currentStatus === "unauthenticated") {
    const email = params.email?.trim();
    if (!email) {
      throw new Error("Bitwarden email is required for initial vault sign-in.");
    }
    const args = ["login", email, "--passwordenv", "BW_PASSWORD"];
    const code = params.twoFactorCode?.trim();
    if (code) {
      const methodCode = BITWARDEN_2FA_METHOD_CODE[params.twoFactorMethod ?? "authenticator"] ?? "0";
      args.push("--method", methodCode, "--code", code);
    }
    args.push("--raw");
    return args;
  }
  return ["unlock", "--passwordenv", "BW_PASSWORD", "--raw"];
}

/**
 * Manages built-in enterprise connectors for GitHub, 1Password (`op`), and Bitwarden (`bw`).
 * Sensitive tokens and session keys remain encrypted inside SapBot's SQLite credential store
 * and never cross IPC boundaries when listing items.
 */
export class ConnectorsManager {
  private readonly gitHubProbe = new ProbeCache<GitHubConnectorStatus>(45_000);
  private readonly onePasswordProbe = new ProbeCache<OnePasswordConnectorStatus>(45_000);
  private readonly bitwardenProbe = new ProbeCache<BitwardenConnectorStatus>(45_000);
  private readonly protonPassProbe = new ProbeCache<ProtonPassConnectorStatus>(45_000);
  private readonly externalLogins = new ProbeCache<ConnectorVaultEntry[]>(45_000);

  invalidateProbes(): void {
    this.gitHubProbe.clear();
    this.onePasswordProbe.clear();
    this.bitwardenProbe.clear();
    this.protonPassProbe.clear();
    this.externalLogins.clear();
  }
  private readonly githubDeviceFlows = new Map<string, ActiveGitHubDeviceFlow>();
  private readonly githubOAuthClientId?: string;
  readonly externalOAuth: ExternalOAuthConnectorManager;
  readonly googleWorkspace: GoogleWorkspaceConnectorService;
  readonly linkedIn: LinkedInConnectorService;

  constructor(
    private readonly db: SapBotDatabase,
    options?: ConnectorsManagerOptions,
  ) {
    this.githubOAuthClientId =
      options?.githubOAuthClientId?.trim() || process.env.SAPBOT_GITHUB_OAUTH_CLIENT_ID?.trim() || undefined;
    this.externalOAuth = new ExternalOAuthConnectorManager(db);
    this.googleWorkspace = new GoogleWorkspaceConnectorService(db, this.externalOAuth);
    this.linkedIn = new LinkedInConnectorService(db, this.externalOAuth);
  }

  // ---- GitHub Connector ----

  async getGitHubStatus(): Promise<GitHubConnectorStatus> {
    return this.gitHubProbe.get("status", () => this.probeGitHub());
  }

  private async probeGitHub(): Promise<GitHubConnectorStatus> {
    const ver = await runCliCommand("gh", ["--version"]);
    const cliAvailable = ver.ok;
    const cliVersion = cliAvailable ? (ver.stdout.split("\n")[0]?.trim() ?? null) : null;

    const stored = this.db.getConnectorConfig<GitHubStoredConfig>("github");
    if (stored?.optedOut) {
      return {
        cliAvailable,
        cliVersion,
        ghAuthenticated: false,
        patConfigured: false,
        login: null,
        name: null,
        reposCount: 0,
        error: null,
        authState: cliAvailable ? "ready" : "disconnected",
        reconnectRequired: false,
      };
    }
    await this.refreshGitHubOAuthTokenIfNeeded();
    const current = this.db.getConnectorConfig<GitHubStoredConfig>("github");
    const pat = current?.token?.trim() || null;

    if (pat) {
      try {
        const res = await fetch("https://api.github.com/user", {
          headers: {
            Authorization: `Bearer ${pat}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "SapBot-Desktop",
          },
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) {
          const user = (await res.json()) as { login?: string; name?: string; public_repos?: number };
          const repos = await this.listGitHubRepos().catch(() => []);
          return {
            cliAvailable,
            cliVersion,
            ghAuthenticated: true,
            patConfigured: current?.authMethod !== "oauth_device",
            login: user.login ?? current?.login ?? null,
            name: user.name ?? current?.name ?? null,
            reposCount: repos.length,
            error: null,
            authState: "connected",
            reconnectRequired: false,
          };
        }
        const authState = classifyConnectorHttpStatus(res.status, res.headers);
        await res.body?.cancel().catch(() => {});
        return {
          cliAvailable,
          cliVersion,
          ghAuthenticated: false,
          patConfigured: current?.authMethod !== "oauth_device",
          login: current?.login ?? null,
          name: current?.name ?? null,
          reposCount: 0,
          error: formatConnectorAuthError("GitHub", "status check", res.status, authState, true),
          authState,
          reconnectRequired: authState === "expired" || authState === "insufficient_permissions",
        };
      } catch (err) {
        return {
          cliAvailable,
          cliVersion,
          ghAuthenticated: false,
          patConfigured: current?.authMethod !== "oauth_device",
          login: current?.login ?? null,
          name: null,
          reposCount: 0,
          error: err instanceof Error ? err.message : "Failed to reach GitHub API",
          authState: "provider_unavailable",
          reconnectRequired: false,
        };
      }
    }

    if (cliAvailable) {
      const auth = await runCliCommand("gh", ["api", "user", "--jq", '[.login, .name // ""] | @tsv']);
      if (auth.ok && auth.stdout) {
        const [login, name] = auth.stdout.split("\t");
        const repos = await this.listGitHubRepos().catch(() => []);
        return {
          cliAvailable: true,
          cliVersion,
          ghAuthenticated: true,
          patConfigured: false,
          login: login || null,
          name: name || null,
          reposCount: repos.length,
          error: null,
          authState: "connected",
          reconnectRequired: false,
        };
      }
    }

    return {
      cliAvailable,
      cliVersion,
      ghAuthenticated: false,
      patConfigured: false,
      login: null,
      name: null,
      reposCount: 0,
      error: null,
      authState: cliAvailable ? "ready" : "disconnected",
      reconnectRequired: false,
    };
  }

  private async assertGitHubOk(action: string, res: Response): Promise<void> {
    if (res.ok) return;
    throw await readGitHubHttpFailure(action, res, Boolean(this.getActiveGitHubToken()));
  }

  async connectGitHub(token: string): Promise<GitHubConnectorStatus> {
    const clean = token.trim();
    if (!clean) {
      throw new Error("A GitHub Personal Access Token or fine-grained token is required.");
    }
    const res = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${clean}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "SapBot-Desktop",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw await readGitHubHttpFailure("authentication", res, false);
    }
    const user = (await res.json()) as { login?: string; name?: string };
    this.db.saveConnectorConfig("github", {
      token: clean,
      login: user.login ?? "",
      name: user.name ?? "",
      authMethod: "pat",
      optedOut: false,
    });
    this.invalidateProbes();
    return this.getGitHubStatus();
  }

  async disconnectGitHub(): Promise<GitHubConnectorStatus> {
    this.db.deleteConnectorConfig("github");
    this.db.saveConnectorConfig("github", { optedOut: true });
    if (!isAutomatedTestRun() && isManagedGhConfigDir()) {
      await runCliCommand("gh", ["auth", "logout", "--hostname", "github.com"]);
    }
    this.invalidateProbes();
    return this.getGitHubStatus();
  }

  getActiveGitHubToken(): string | null {
    const stored = this.db.getConnectorConfig<GitHubStoredConfig>("github");
    if (stored?.optedOut) return null;
    return stored?.token?.trim() || null;
  }

  private async refreshGitHubOAuthTokenIfNeeded(): Promise<void> {
    const stored = this.db.getConnectorConfig<GitHubStoredConfig>("github");
    if (!stored || stored.optedOut || stored.authMethod !== "oauth_device") return;
    if (!stored.refreshToken?.trim() || !this.githubOAuthClientId) return;
    if (typeof stored.expiresAtMs === "number" && stored.expiresAtMs - Date.now() > 60_000) return;
    try {
      const res = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: this.githubOAuthClientId,
          grant_type: "refresh_token",
          refresh_token: stored.refreshToken,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: unknown;
      };
      if (!res.ok || !payload.access_token?.trim()) return;
      const expiresIn = parseExpiresInSeconds(payload.expires_in);
      this.db.saveConnectorConfig("github", {
        ...stored,
        token: payload.access_token.trim(),
        refreshToken: payload.refresh_token?.trim() || stored.refreshToken,
        expiresAtMs: expiresIn ? Date.now() + expiresIn * 1000 : stored.expiresAtMs,
        optedOut: false,
      });
      registerRuntimeSecretValues([payload.access_token, payload.refresh_token, stored.refreshToken]);
    } catch {
      // Keep the stored token; probeGitHub will classify the next API failure.
    }
  }

  async getEffectiveGitHubToken(): Promise<string | null> {
    const stored = this.db.getConnectorConfig<GitHubStoredConfig>("github");
    if (stored?.optedOut) return null;
    await this.refreshGitHubOAuthTokenIfNeeded();
    const storedToken = this.getActiveGitHubToken();
    if (storedToken) {
      registerRuntimeSecretValues([storedToken]);
      return storedToken;
    }
    if (stored?.authMethod === "pat") return null;
    const cliToken = await runCliCommand("gh", ["auth", "token"]);
    if (cliToken.ok && cliToken.stdout.trim()) {
      const token = cliToken.stdout.trim();
      registerRuntimeSecretValues([token]);
      return token;
    }
    return null;
  }

  #pruneExpiredGitHubDeviceFlows(): void {
    const now = Date.now();
    for (const [id, entry] of this.githubDeviceFlows.entries()) {
      const ttlMs = Math.max(60, entry.state.expiresInSeconds || 900) * 1000;
      const expiresAtMs = entry.createdAtMs + ttlMs;
      const isTerminal =
        entry.state.status === "completed" ||
        entry.state.status === "failed" ||
        entry.state.status === "cancelled";
      if (expiresAtMs + 60_000 < now || (isTerminal && this.githubDeviceFlows.size > 20)) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.cancelled = true;
        if (entry.child) terminateChildProcess(entry.child);
        this.githubDeviceFlows.delete(id);
      }
    }
  }

  getGitHubDeviceFlowState(flowId: string): GitHubDeviceFlowState | null {
    this.#pruneExpiredGitHubDeviceFlows();
    return this.githubDeviceFlows.get(flowId)?.state ?? null;
  }

  cancelGitHubDeviceFlow(flowId: string): GitHubDeviceFlowState | null {
    const entry = this.githubDeviceFlows.get(flowId);
    if (!entry) return null;
    entry.cancelled = true;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    if (entry.child) terminateChildProcess(entry.child);
    if (entry.state.status === "pending") {
      entry.state = {
        ...entry.state,
        status: "cancelled",
        error: "GitHub browser sign-in cancelled.",
      };
    }
    return entry.state;
  }

  async startGitHubDeviceFlow(): Promise<GitHubDeviceFlowState> {
    this.#pruneExpiredGitHubDeviceFlows();
    const flowId = randomUUID();
    const clientId = this.githubOAuthClientId;

    if (clientId) {
      const codeRes = await fetch("https://github.com/login/device/code", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: clientId,
          scope: "repo read:user read:org",
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      if (!codeRes.ok) {
        const detail = await codeRes.text().catch(() => "");
        throw new Error(
          `GitHub OAuth Device Flow failed (HTTP ${codeRes.status})${detail ? `: ${detail}` : ""}`,
        );
      }
      const payload = (await codeRes.json()) as {
        device_code?: string;
        user_code?: string;
        verification_uri?: string;
        expires_in?: number;
        interval?: number;
        error_description?: string;
      };
      if (!payload.device_code || !payload.user_code || !payload.verification_uri) {
        throw new Error(payload.error_description || "Invalid GitHub device code response.");
      }

      const initialState: GitHubDeviceFlowState = {
        flowId,
        status: "pending",
        method: "oauth_device",
        verificationUri: payload.verification_uri,
        userCode: payload.user_code,
        expiresInSeconds: payload.expires_in ?? 900,
        error: null,
      };
      const flowEntry: ActiveGitHubDeviceFlow = {
        state: initialState,
        cancelled: false,
        createdAtMs: Date.now(),
      };
      this.githubDeviceFlows.set(flowId, flowEntry);

      let pollIntervalMs = Math.max(5, payload.interval ?? 5) * 1000;
      const deadlineMs = Date.now() + (payload.expires_in ?? 900) * 1000;
      const deviceCode = payload.device_code;

      const pollOnce = async () => {
        if (flowEntry.cancelled || flowEntry.state.status !== "pending") return;
        if (Date.now() >= deadlineMs) {
          flowEntry.state = {
            ...flowEntry.state,
            status: "failed",
            error: "GitHub device code expired. Please try again.",
          };
          return;
        }
        try {
          const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              client_id: clientId,
              device_code: deviceCode,
              grant_type: "urn:ietf:params:oauth:grant-type:device_code",
            }).toString(),
            signal: AbortSignal.timeout(10_000),
          });
          const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
            access_token?: string;
            refresh_token?: string;
            expires_in?: unknown;
            error?: string;
            error_description?: string;
          };
          if (flowEntry.cancelled) return;
          if (tokenJson.access_token) {
            await this.connectGitHub(tokenJson.access_token);
            const expiresIn = parseExpiresInSeconds(tokenJson.expires_in);
            const current = this.db.getConnectorConfig<GitHubStoredConfig>("github") ?? {};
            this.db.saveConnectorConfig("github", {
              ...current,
              token: tokenJson.access_token,
              refreshToken: tokenJson.refresh_token?.trim() || current.refreshToken,
              expiresAtMs: expiresIn ? Date.now() + expiresIn * 1000 : current.expiresAtMs,
              authMethod: "oauth_device",
              optedOut: false,
            });
            registerRuntimeSecretValues([tokenJson.access_token, tokenJson.refresh_token]);
            flowEntry.state = {
              ...flowEntry.state,
              status: "completed",
              error: null,
            };
            return;
          }
          if (tokenJson.error === "authorization_pending" || tokenJson.error === "slow_down") {
            if (tokenJson.error === "slow_down") pollIntervalMs += 5000;
            flowEntry.timer = setTimeout(() => {
              void pollOnce();
            }, pollIntervalMs);
            flowEntry.timer.unref?.();
            return;
          }
          flowEntry.state = {
            ...flowEntry.state,
            status: "failed",
            error: tokenJson.error_description || tokenJson.error || "GitHub sign-in failed.",
          };
        } catch (err) {
          if (flowEntry.cancelled) return;
          flowEntry.state = {
            ...flowEntry.state,
            status: "failed",
            error: err instanceof Error ? err.message : "Failed to poll GitHub authorization.",
          };
        }
      };

      flowEntry.timer = setTimeout(() => {
        void pollOnce();
      }, pollIntervalMs);
      flowEntry.timer.unref?.();

      return initialState;
    }

    // Fallback: spawn `gh auth login --web` so Desktop/VPS hosts with `gh` CLI need zero Client ID.
    const ver = await runCliCommand("gh", ["--version"]);
    if (!ver.ok) {
      throw new Error(
        "GitHub CLI (`gh`) is not installed and SAPBOT_GITHUB_OAUTH_CLIENT_ID is not set. Install `gh` or configure a GitHub Personal Access Token below.",
      );
    }

    const ghBinary = (await resolveExecutable("gh")) ?? "gh";
    return await new Promise<GitHubDeviceFlowState>((resolve, reject) => {
      const child = spawn(
        ghBinary,
        ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--skip-ssh-key"],
        {
          env: buildAugmentedEnv({
            GH_PROMPT_DISABLED: "0",
            BROWSER: "true",
          }),
          stdio: ["pipe", "pipe", "pipe"],
        },
      );

      let output = "";
      let settled = false;
      const flowEntry: ActiveGitHubDeviceFlow = {
        state: {
          flowId,
          status: "pending",
          method: "gh_cli",
          verificationUri: "https://github.com/login/device",
          userCode: null,
          expiresInSeconds: 600,
          error: null,
        },
        cancelled: false,
        child,
        createdAtMs: Date.now(),
      };
      this.githubDeviceFlows.set(flowId, flowEntry);

      flowEntry.timer = setTimeout(() => {
        flowEntry.cancelled = true;
        flowEntry.state = { ...flowEntry.state, status: "failed", error: "GitHub device code expired." };
        terminateChildProcess(child);
      }, 600_000);
      flowEntry.timer.unref?.();
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("Timed out waiting for GitHub CLI one-time device code."));
        }
        if (child.exitCode === null) {
          terminateChildProcess(child);
        }
      }, 15_000);
      timeout.unref?.();

      const processChunk = (chunk: Buffer) => {
        output = (output + chunk.toString("utf8")).slice(-16384);
        const codeMatch =
          output.match(/one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i) ??
          output.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/);
        const urlMatch = output.match(/https:\/\/github\.com\/login\/device[^\s]*/i);
        if (urlMatch?.[0]) {
          flowEntry.state = {
            ...flowEntry.state,
            verificationUri: urlMatch[0],
          };
        }
        if (codeMatch?.[1] && !flowEntry.state.userCode) {
          flowEntry.state = {
            ...flowEntry.state,
            userCode: codeMatch[1].toUpperCase(),
          };
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            try {
              child.stdin.write("\n");
            } catch {
              // Ignore closed stdin
            }
            resolve(flowEntry.state);
          }
        }
        if (output.includes("Press Enter") || output.includes("open github.com")) {
          try {
            child.stdin.write("\n");
          } catch {
            // Ignore closed stdin
          }
        }
      };

      child.stdout.on("data", processChunk);
      child.stderr.on("data", processChunk);

      child.on("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
        flowEntry.state = {
          ...flowEntry.state,
          status: "failed",
          error: err.message,
        };
      });

      child.on("close", (code) => {
        clearTimeout(flowEntry.timer);
        if (flowEntry.cancelled) return;
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(output.trim() || `gh auth login exited with code ${code ?? 1}`));
          return;
        }
        if (code === 0) {
          this.db.saveConnectorConfig("github", {
            authMethod: "gh_cli",
            optedOut: false,
          });
          this.invalidateProbes();
          flowEntry.state = {
            ...flowEntry.state,
            status: "completed",
            error: null,
          };
        } else {
          flowEntry.state = {
            ...flowEntry.state,
            status: "failed",
            error: output.trim() || `GitHub login exited with code ${code ?? 1}`,
          };
        }
      });
    });
  }

  async listGitHubRepos(): Promise<GitHubRepoSummary[]> {
    const pat = this.getActiveGitHubToken();
    if (pat) {
      const res = await fetch("https://api.github.com/user/repos?sort=updated&per_page=40", {
        headers: {
          Authorization: `Bearer ${pat}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "SapBot-Desktop",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        await this.assertGitHubOk("repository list", res);
      }
      const list = (await res.json()) as Array<{
        full_name?: string;
        private?: boolean;
        description?: string | null;
        default_branch?: string;
        updated_at?: string;
        html_url?: string;
      }>;
      return list.map((r) => ({
        fullName: r.full_name ?? "",
        private: Boolean(r.private),
        description: r.description ?? "",
        defaultBranch: r.default_branch ?? "main",
        updatedAt: r.updated_at ?? "",
        url: r.html_url ?? "",
      }));
    }

    const cliRes = await runCliCommand("gh", [
      "repo",
      "list",
      "--limit",
      "30",
      "--json",
      "nameWithOwner,isPrivate,description,defaultBranchRef,updatedAt,url",
    ]);
    if (!cliRes.ok || !cliRes.stdout) {
      throw new Error(cliRes.stderr || "GitHub CLI repository list failed. This is not an empty result.");
    }
    const parsed = JSON.parse(cliRes.stdout) as Array<{
      nameWithOwner?: string;
      isPrivate?: boolean;
      description?: string;
      defaultBranchRef?: { name?: string };
      updatedAt?: string;
      url?: string;
    }>;
    return parsed.map((r) => ({
      fullName: r.nameWithOwner ?? "",
      private: Boolean(r.isPrivate),
      description: r.description ?? "",
      defaultBranch: r.defaultBranchRef?.name ?? "main",
      updatedAt: r.updatedAt ?? "",
      url: r.url ?? "",
    }));
  }

  async listGitHubIssues(repoFullName: string): Promise<GitHubIssueOrPr[]> {
    const cleanRepo = repoFullName.trim();
    const parts = cleanRepo.split("/");
    if (
      parts.length !== 2 ||
      !/^[A-Za-z0-9._-]+$/u.test(parts[0] ?? "") ||
      !/^[A-Za-z0-9._-]+$/u.test(parts[1] ?? "") ||
      parts[0] === "." ||
      parts[0] === ".." ||
      parts[1] === "." ||
      parts[1] === ".."
    ) {
      return [];
    }
    const pat = this.getActiveGitHubToken();
    if (pat) {
      const res = await fetch(`https://api.github.com/repos/${cleanRepo}/issues?state=open&per_page=25`, {
        headers: {
          Authorization: `Bearer ${pat}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "SapBot-Desktop",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        await this.assertGitHubOk("issue list", res);
      }
      const list = (await res.json()) as Array<{
        number?: number;
        title?: string;
        state?: string;
        user?: { login?: string };
        pull_request?: unknown;
        html_url?: string;
        updated_at?: string;
      }>;
      return list.map((item) => ({
        number: item.number ?? 0,
        title: item.title ?? "",
        state: item.state ?? "open",
        author: item.user?.login ?? "",
        isPr: Boolean(item.pull_request),
        url: item.html_url ?? "",
        updatedAt: item.updated_at ?? "",
      }));
    }

    const cliRes = await runCliCommand("gh", [
      "issue",
      "list",
      "--repo",
      cleanRepo,
      "--limit",
      "20",
      "--json",
      "number,title,state,author,url,updatedAt",
    ]);
    if (!cliRes.ok || !cliRes.stdout) {
      throw new Error(cliRes.stderr || "GitHub CLI issue list failed. This is not an empty result.");
    }
    const list = JSON.parse(cliRes.stdout) as Array<{
      number?: number;
      title?: string;
      state?: string;
      author?: { login?: string };
      url?: string;
      updatedAt?: string;
    }>;
    return list.map((item) => ({
      number: item.number ?? 0,
      title: item.title ?? "",
      state: item.state ?? "OPEN",
      author: item.author?.login ?? "",
      isPr: false,
      url: item.url ?? "",
      updatedAt: item.updatedAt ?? "",
    }));
  }

  #assertValidGitHubRepo(repoFullName: string): string {
    const cleanRepo = repoFullName.trim();
    const parts = cleanRepo.split("/");
    if (
      parts.length !== 2 ||
      !/^[A-Za-z0-9._-]+$/u.test(parts[0] ?? "") ||
      !/^[A-Za-z0-9._-]+$/u.test(parts[1] ?? "") ||
      parts[0] === "." ||
      parts[0] === ".." ||
      parts[1] === "." ||
      parts[1] === ".."
    ) {
      throw new Error(`Invalid GitHub repository name "${repoFullName}". Expected "owner/repo".`);
    }
    return cleanRepo;
  }

  async getGitHubIssue(
    repoFullName: string,
    issueNumber: number,
  ): Promise<{
    number: number;
    title: string;
    state: string;
    author: string;
    body: string;
    labels: string[];
    url: string;
    updatedAt: string;
  }> {
    const cleanRepo = this.#assertValidGitHubRepo(repoFullName);
    const num = Math.floor(Number(issueNumber));
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error("issueNumber must be a positive integer.");
    }
    const pat = this.getActiveGitHubToken();
    if (pat) {
      const res = await fetch(`https://api.github.com/repos/${cleanRepo}/issues/${num}`, {
        headers: {
          Authorization: `Bearer ${pat}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "SapBot-Desktop",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        await this.assertGitHubOk("issue fetch", res);
      }
      const item = (await res.json()) as {
        number?: number;
        title?: string;
        state?: string;
        body?: string | null;
        user?: { login?: string };
        labels?: Array<{ name?: string } | string>;
        html_url?: string;
        updated_at?: string;
      };
      return {
        number: item.number ?? num,
        title: item.title ?? "",
        state: item.state ?? "open",
        author: item.user?.login ?? "",
        body: item.body ?? "",
        labels: (item.labels ?? []).map((l) => (typeof l === "string" ? l : (l.name ?? ""))).filter(Boolean),
        url: item.html_url ?? "",
        updatedAt: item.updated_at ?? "",
      };
    }

    const cliRes = await runCliCommand("gh", [
      "issue",
      "view",
      String(num),
      "--repo",
      cleanRepo,
      "--json",
      "number,title,state,author,body,labels,url,updatedAt",
    ]);
    if (!cliRes.ok || !cliRes.stdout) {
      throw new Error(cliRes.stderr || "GitHub CLI failed to read issue.");
    }
    const item = JSON.parse(cliRes.stdout) as {
      number?: number;
      title?: string;
      state?: string;
      body?: string;
      author?: { login?: string };
      labels?: Array<{ name?: string }>;
      url?: string;
      updatedAt?: string;
    };
    return {
      number: item.number ?? num,
      title: item.title ?? "",
      state: item.state ?? "OPEN",
      author: item.author?.login ?? "",
      body: item.body ?? "",
      labels: (item.labels ?? []).map((l) => l.name ?? "").filter(Boolean),
      url: item.url ?? "",
      updatedAt: item.updatedAt ?? "",
    };
  }

  async createGitHubIssue(
    repoFullName: string,
    input: { title: string; body?: string; labels?: string[] },
  ): Promise<{ number: number; title: string; url: string; state: string }> {
    const cleanRepo = this.#assertValidGitHubRepo(repoFullName);
    const title = input.title.trim();
    if (!title) throw new Error("Issue title cannot be empty.");
    const body = input.body?.trim() ?? "";
    const labels = (input.labels ?? []).map((l) => l.trim()).filter(Boolean);

    const pat = this.getActiveGitHubToken();
    if (pat) {
      const res = await fetch(`https://api.github.com/repos/${cleanRepo}/issues`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${pat}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "SapBot-Desktop",
        },
        body: JSON.stringify({
          title,
          ...(body ? { body } : {}),
          ...(labels.length > 0 ? { labels } : {}),
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await this.assertGitHubOk("issue create", res);
      }
      const created = (await res.json()) as {
        number?: number;
        title?: string;
        html_url?: string;
        state?: string;
      };
      return {
        number: created.number ?? 0,
        title: created.title ?? title,
        url: created.html_url ?? "",
        state: created.state ?? "open",
      };
    }

    const cliArgs = ["issue", "create", "--repo", cleanRepo, "--title", title, "--body", body || ""];
    for (const label of labels) {
      cliArgs.push("--label", label);
    }
    const cliRes = await runCliCommand("gh", cliArgs, undefined, 15_000);
    if (!cliRes.ok) {
      throw new Error(cliRes.stderr || "GitHub CLI failed to create issue.");
    }
    const url = cliRes.stdout.trim();
    const numMatch = /\/issues\/(\d+)/.exec(url);
    return {
      number: numMatch ? Number(numMatch[1]) : 0,
      title,
      url,
      state: "open",
    };
  }

  async listGitHubPullRequests(
    repoFullName: string,
    options?: { state?: "open" | "closed" | "all"; limit?: number },
  ): Promise<
    Array<{
      number: number;
      title: string;
      state: string;
      draft: boolean;
      author: string;
      headRef: string;
      baseRef: string;
      url: string;
      updatedAt: string;
    }>
  > {
    const cleanRepo = this.#assertValidGitHubRepo(repoFullName);
    const state = options?.state === "closed" || options?.state === "all" ? options.state : "open";
    const limit = Math.min(50, Math.max(1, Math.trunc(options?.limit ?? 20)));
    const pat = this.getActiveGitHubToken();
    if (pat) {
      const res = await fetch(
        `https://api.github.com/repos/${cleanRepo}/pulls?state=${state}&per_page=${limit}&sort=updated&direction=desc`,
        {
          headers: {
            Authorization: `Bearer ${pat}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "SapBot-Desktop",
          },
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (!res.ok) {
        await this.assertGitHubOk("pull request list", res);
      }
      const items = (await res.json()) as Array<{
        number?: number;
        title?: string;
        state?: string;
        draft?: boolean;
        user?: { login?: string };
        head?: { ref?: string };
        base?: { ref?: string };
        html_url?: string;
        updated_at?: string;
      }>;
      return items.map((pr) => ({
        number: pr.number ?? 0,
        title: pr.title ?? "",
        state: pr.state ?? state,
        draft: Boolean(pr.draft),
        author: pr.user?.login ?? "",
        headRef: pr.head?.ref ?? "",
        baseRef: pr.base?.ref ?? "",
        url: pr.html_url ?? "",
        updatedAt: pr.updated_at ?? "",
      }));
    }

    const cliRes = await runCliCommand("gh", [
      "pr",
      "list",
      "--repo",
      cleanRepo,
      "--state",
      state,
      "--limit",
      String(limit),
      "--json",
      "number,title,state,isDraft,author,headRefName,baseRefName,url,updatedAt",
    ]);
    if (!cliRes.ok || !cliRes.stdout) {
      throw new Error(cliRes.stderr || "GitHub CLI failed to list pull requests.");
    }
    const items = JSON.parse(cliRes.stdout) as Array<{
      number?: number;
      title?: string;
      state?: string;
      isDraft?: boolean;
      author?: { login?: string };
      headRefName?: string;
      baseRefName?: string;
      url?: string;
      updatedAt?: string;
    }>;
    return items.map((pr) => ({
      number: pr.number ?? 0,
      title: pr.title ?? "",
      state: (pr.state ?? state).toLowerCase(),
      draft: Boolean(pr.isDraft),
      author: pr.author?.login ?? "",
      headRef: pr.headRefName ?? "",
      baseRef: pr.baseRefName ?? "",
      url: pr.url ?? "",
      updatedAt: pr.updatedAt ?? "",
    }));
  }

  async getGitHubPullRequest(
    repoFullName: string,
    prNumber: number,
  ): Promise<{
    number: number;
    title: string;
    state: string;
    merged: boolean;
    draft: boolean;
    author: string;
    body: string;
    headRef: string;
    baseRef: string;
    additions: number;
    deletions: number;
    changedFiles: number;
    files: Array<{ filename: string; status: string; additions: number; deletions: number }>;
    url: string;
    updatedAt: string;
  }> {
    const cleanRepo = this.#assertValidGitHubRepo(repoFullName);
    const num = Math.trunc(prNumber);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error("Pull request number must be a positive integer.");
    }
    const pat = this.getActiveGitHubToken();
    if (pat) {
      const headers = {
        Authorization: `Bearer ${pat}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "SapBot-Desktop",
      };
      const [prRes, filesRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${cleanRepo}/pulls/${num}`, {
          headers,
          signal: AbortSignal.timeout(12_000),
        }),
        fetch(`https://api.github.com/repos/${cleanRepo}/pulls/${num}/files?per_page=50`, {
          headers,
          signal: AbortSignal.timeout(12_000),
        }),
      ]);
      if (!prRes.ok) {
        await this.assertGitHubOk("pull request fetch", prRes);
      }
      const pr = (await prRes.json()) as {
        number?: number;
        title?: string;
        state?: string;
        merged?: boolean;
        draft?: boolean;
        user?: { login?: string };
        body?: string | null;
        head?: { ref?: string };
        base?: { ref?: string };
        additions?: number;
        deletions?: number;
        changed_files?: number;
        html_url?: string;
        updated_at?: string;
      };
      const rawFiles = filesRes.ok
        ? ((await filesRes.json()) as Array<{
            filename?: string;
            status?: string;
            additions?: number;
            deletions?: number;
          }>)
        : [];
      return {
        number: pr.number ?? num,
        title: pr.title ?? "",
        state: pr.state ?? "open",
        merged: Boolean(pr.merged),
        draft: Boolean(pr.draft),
        author: pr.user?.login ?? "",
        body: pr.body ?? "",
        headRef: pr.head?.ref ?? "",
        baseRef: pr.base?.ref ?? "",
        additions: pr.additions ?? 0,
        deletions: pr.deletions ?? 0,
        changedFiles: pr.changed_files ?? rawFiles.length,
        files: rawFiles.map((f) => ({
          filename: f.filename ?? "",
          status: f.status ?? "modified",
          additions: f.additions ?? 0,
          deletions: f.deletions ?? 0,
        })),
        url: pr.html_url ?? "",
        updatedAt: pr.updated_at ?? "",
      };
    }

    const cliRes = await runCliCommand("gh", [
      "pr",
      "view",
      String(num),
      "--repo",
      cleanRepo,
      "--json",
      "number,title,state,isDraft,author,body,headRefName,baseRefName,additions,deletions,changedFiles,files,url,updatedAt",
    ]);
    if (!cliRes.ok || !cliRes.stdout) {
      throw new Error(cliRes.stderr || "GitHub CLI failed to read pull request.");
    }
    const pr = JSON.parse(cliRes.stdout) as {
      number?: number;
      title?: string;
      state?: string;
      isDraft?: boolean;
      author?: { login?: string };
      body?: string;
      headRefName?: string;
      baseRefName?: string;
      additions?: number;
      deletions?: number;
      changedFiles?: number;
      files?: Array<{ path?: string; additions?: number; deletions?: number }>;
      url?: string;
      updatedAt?: string;
    };
    const normalizedState = (pr.state ?? "open").toLowerCase();
    return {
      number: pr.number ?? num,
      title: pr.title ?? "",
      state: normalizedState,
      merged: normalizedState === "merged",
      draft: Boolean(pr.isDraft),
      author: pr.author?.login ?? "",
      body: pr.body ?? "",
      headRef: pr.headRefName ?? "",
      baseRef: pr.baseRefName ?? "",
      additions: pr.additions ?? 0,
      deletions: pr.deletions ?? 0,
      changedFiles: pr.changedFiles ?? pr.files?.length ?? 0,
      files: (pr.files ?? []).slice(0, 50).map((f) => ({
        filename: f.path ?? "",
        status: "modified",
        additions: f.additions ?? 0,
        deletions: f.deletions ?? 0,
      })),
      url: pr.url ?? "",
      updatedAt: pr.updatedAt ?? "",
    };
  }

  async createGitHubComment(
    repoFullName: string,
    issueOrPrNumber: number,
    body: string,
  ): Promise<{ id: number; url: string; body: string }> {
    const cleanRepo = this.#assertValidGitHubRepo(repoFullName);
    const num = Math.trunc(issueOrPrNumber);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error("Issue or PR number must be a positive integer.");
    }
    const trimmedBody = body.trim();
    if (!trimmedBody) {
      throw new Error("Comment body cannot be empty.");
    }
    const pat = this.getActiveGitHubToken();
    if (pat) {
      const res = await fetch(`https://api.github.com/repos/${cleanRepo}/issues/${num}/comments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${pat}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "SapBot-Desktop",
        },
        body: JSON.stringify({ body: trimmedBody }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        await this.assertGitHubOk("comment create", res);
      }
      const created = (await res.json()) as { id?: number; html_url?: string; body?: string };
      return {
        id: created.id ?? 0,
        url: created.html_url ?? "",
        body: created.body ?? trimmedBody,
      };
    }

    const cliRes = await runCliCommand(
      "gh",
      ["issue", "comment", String(num), "--repo", cleanRepo, "--body", trimmedBody],
      undefined,
      15_000,
    );
    if (!cliRes.ok) {
      throw new Error(cliRes.stderr || "GitHub CLI failed to create comment.");
    }
    return {
      id: 0,
      url: cliRes.stdout.trim(),
      body: trimmedBody,
    };
  }

  async searchGitHubCodeWithDiagnostics(
    query: string,
    options?: { repo?: string; limit?: number },
  ): Promise<{
    query: string;
    repo: string | null;
    transport: "rest_api" | "gh_cli";
    status: "ok" | "incomplete" | "empty";
    totalCount: number | null;
    incompleteResults: boolean | null;
    returnedCount: number;
    items: Array<{
      repository: string;
      path: string;
      url: string;
      snippets: string[];
    }>;
    hint?: string;
  }> {
    const trimmed = query.trim();
    if (!trimmed) {
      throw new Error("GitHub code search query is required.");
    }
    const limit = Math.min(30, Math.max(1, Math.trunc(options?.limit ?? 15)));
    const repoFilter = options?.repo?.trim() ? this.#assertValidGitHubRepo(options.repo) : null;
    const fullQuery = repoFilter ? `${trimmed} repo:${repoFilter}` : trimmed;

    const buildDiagnostics = (
      transport: "rest_api" | "gh_cli",
      items: Array<{ repository: string; path: string; url: string; snippets: string[] }>,
      totalCount: number | null,
      incompleteResults: boolean | null,
    ) => {
      const status: "ok" | "incomplete" | "empty" =
        incompleteResults === true ? "incomplete" : items.length === 0 ? "empty" : "ok";
      let hint: string | undefined;
      if (items.length === 0 && incompleteResults === true) {
        hint =
          "GitHub returned 0 items with incomplete_results=true (indexing lag or server-side search timeout). Narrow the query or verify directly in a local checkout with grep_search / read_file.";
      } else if (items.length === 0) {
        hint =
          "GitHub code search returned 0 indexed results. GitHub search indexing may lag or omit forks, non-default branches, or repositories outside the active token scope; if a local checkout is available, verify with grep_search / read_file.";
      } else if (incompleteResults === true) {
        hint =
          "GitHub reported incomplete_results=true (partial search response). Narrow the query or inspect a local checkout for exhaustive coverage.";
      }
      return {
        query: trimmed,
        repo: repoFilter,
        transport,
        status,
        totalCount,
        incompleteResults,
        returnedCount: items.length,
        items,
        ...(hint ? { hint } : {}),
      };
    };

    const pat = this.getActiveGitHubToken();
    if (pat) {
      const res = await fetch(
        `https://api.github.com/search/code?q=${encodeURIComponent(fullQuery)}&per_page=${limit}`,
        {
          headers: {
            Authorization: `Bearer ${pat}`,
            Accept: "application/vnd.github.text-match+json",
            "User-Agent": "SapBot-Desktop",
          },
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (!res.ok) {
        await this.assertGitHubOk("code search", res);
      }
      const payload = (await res.json()) as {
        total_count?: number;
        incomplete_results?: boolean;
        items?: Array<{
          path?: string;
          html_url?: string;
          repository?: { full_name?: string };
          text_matches?: Array<{ fragment?: string }>;
        }>;
      };
      const items = (payload.items ?? []).map((item) => ({
        repository: item.repository?.full_name ?? repoFilter ?? "",
        path: item.path ?? "",
        url: item.html_url ?? "",
        snippets: (item.text_matches ?? [])
          .map((m) => m.fragment?.trim() ?? "")
          .filter(Boolean)
          .slice(0, 3),
      }));
      const totalCount = typeof payload.total_count === "number" ? payload.total_count : items.length;
      const incompleteResults =
        typeof payload.incomplete_results === "boolean" ? payload.incomplete_results : false;
      return buildDiagnostics("rest_api", items, totalCount, incompleteResults);
    }

    const cliArgs = [
      "search",
      "code",
      trimmed,
      "--limit",
      String(limit),
      "--json",
      "path,repository,url,textMatches",
    ];
    if (repoFilter) {
      cliArgs.push("--repo", repoFilter);
    }
    const cliRes = await runCliCommand("gh", cliArgs, undefined, 15_000);
    if (!cliRes.ok || !cliRes.stdout) {
      throw new Error(cliRes.stderr || "GitHub CLI code search failed.");
    }
    const rawItems = JSON.parse(cliRes.stdout) as Array<{
      path?: string;
      url?: string;
      repository?: { nameWithOwner?: string };
      textMatches?: Array<{ fragment?: string }>;
    }>;
    const items = rawItems.map((item) => ({
      repository: item.repository?.nameWithOwner ?? repoFilter ?? "",
      path: item.path ?? "",
      url: item.url ?? "",
      snippets: (item.textMatches ?? [])
        .map((m) => m.fragment?.trim() ?? "")
        .filter(Boolean)
        .slice(0, 3),
    }));
    return buildDiagnostics("gh_cli", items, null, null);
  }

  async searchGitHubCode(
    query: string,
    options?: { repo?: string; limit?: number },
  ): Promise<
    Array<{
      repository: string;
      path: string;
      url: string;
      snippets: string[];
    }>
  > {
    const result = await this.searchGitHubCodeWithDiagnostics(query, options);
    return result.items;
  }

  // ---- 1Password Connector ----

  async getOnePasswordStatus(): Promise<OnePasswordConnectorStatus> {
    return this.onePasswordProbe.get("status", () => this.probeOnePassword());
  }

  private async probeOnePassword(): Promise<OnePasswordConnectorStatus> {
    const ver = await runCliCommand("op", ["--version"]);
    const cliAvailable = ver.ok;
    const cliVersion = cliAvailable ? ver.stdout.split("\n")[0]?.trim() || null : null;
    const stored = this.db.getConnectorConfig<OnePasswordStoredConfig>("1password");
    const serviceAccountConfigured = Boolean(stored?.serviceAccountToken?.trim());
    const extraEnv = stored?.serviceAccountToken
      ? { OP_SERVICE_ACCOUNT_TOKEN: stored.serviceAccountToken }
      : undefined;

    if (!cliAvailable) {
      return {
        cliAvailable: false,
        cliVersion: null,
        serviceAccountConfigured,
        accounts: [],
        vaultNames: [],
        itemCount: 0,
        error: null,
      };
    }

    let accounts: Array<{ url: string; email: string }> = [];
    if (!serviceAccountConfigured) {
      const acctRes = await runCliCommand("op", ["account", "list", "--format=json"]);
      if (acctRes.ok && acctRes.stdout) {
        try {
          const parsed = JSON.parse(acctRes.stdout) as Array<{ url?: string; email?: string }>;
          accounts = parsed.map((a) => ({ url: a.url ?? "", email: a.email ?? "" }));
        } catch {
          accounts = [];
        }
      }
    }

    if (!serviceAccountConfigured) {
      return {
        cliAvailable: true,
        cliVersion,
        serviceAccountConfigured,
        accounts,
        vaultNames: [],
        itemCount: 0,
        error:
          accounts.length > 0
            ? "1Password is installed. Unlock or configure a service account token to list vaults."
            : null,
      };
    }

    const vaultsRes = await runCliCommand("op", ["vault", "list", "--format=json"], extraEnv);
    if (!vaultsRes.ok) {
      return {
        cliAvailable: true,
        cliVersion,
        serviceAccountConfigured,
        accounts,
        vaultNames: [],
        itemCount: 0,
        error: vaultsRes.stderr || "Unable to unlock 1Password service account",
      };
    }

    let vaultNames: string[] = [];
    try {
      const parsedVaults = JSON.parse(vaultsRes.stdout) as Array<{ name?: string }>;
      vaultNames = parsedVaults.map((v) => v.name ?? "").filter(Boolean);
    } catch {
      vaultNames = [];
    }

    const logins = await this.listOnePasswordLogins();
    return {
      cliAvailable: true,
      cliVersion,
      serviceAccountConfigured,
      accounts,
      vaultNames,
      itemCount: logins.length,
      error: null,
    };
  }

  async connectOnePassword(serviceAccountToken: string): Promise<OnePasswordConnectorStatus> {
    const clean = serviceAccountToken.trim();
    if (!clean) {
      throw new Error("A 1Password Service Account token (ops_...) is required.");
    }
    const ver = await runCliCommand("op", ["--version"]);
    if (!ver.ok) {
      throw new Error(
        "1Password CLI (`op`) is not installed or unavailable on this host. Install `op` first.",
      );
    }
    const check = await runCliCommand("op", ["vault", "list", "--format=json"], {
      OP_SERVICE_ACCOUNT_TOKEN: clean,
    });
    if (!check.ok) {
      throw new Error(check.stderr || "1Password rejected the service account token.");
    }
    this.db.saveConnectorConfig("1password", { serviceAccountToken: clean });
    this.invalidateProbes();
    return this.getOnePasswordStatus();
  }

  async disconnectOnePassword(): Promise<OnePasswordConnectorStatus> {
    this.db.deleteConnectorConfig("1password");
    this.invalidateProbes();
    return this.getOnePasswordStatus();
  }

  async listOnePasswordLogins(): Promise<ConnectorVaultEntry[]> {
    const stored = this.db.getConnectorConfig<OnePasswordStoredConfig>("1password");
    const extraEnv = stored?.serviceAccountToken
      ? { OP_SERVICE_ACCOUNT_TOKEN: stored.serviceAccountToken }
      : undefined;
    const res = await runCliCommand(
      "op",
      ["item", "list", "--categories", "Login", "--format=json"],
      extraEnv,
    );
    if (!res.ok || !res.stdout) {
      throw new Error(
        res.stderr || "1Password CLI is locked, expired, or unavailable. This is not an empty result.",
      );
    }
    try {
      const items = JSON.parse(res.stdout) as Array<{
        id?: string;
        title?: string;
        urls?: Array<{ href?: string }>;
        additional_information?: string;
      }>;
      return items.map((item) => ({
        id: `op:${item.id ?? ""}`,
        source: "1password",
        title: item.title ?? "1Password Login",
        username: item.additional_information ?? "",
        domain: item.urls?.[0]?.href ?? "",
        hasSecret: true,
      }));
    } catch {
      return [];
    }
  }

  async resolveOnePasswordCredential(
    entryId: string,
  ): Promise<{ username: string; password: string; domain?: string } | null> {
    const rawId = entryId.replace(/^op:/, "").trim();
    if (!rawId || rawId.startsWith("-")) return null;
    const stored = this.db.getConnectorConfig<OnePasswordStoredConfig>("1password");
    const extraEnv = stored?.serviceAccountToken
      ? { OP_SERVICE_ACCOUNT_TOKEN: stored.serviceAccountToken }
      : undefined;
    const res = await runCliCommand("op", ["item", "get", rawId, "--format=json"], extraEnv);
    if (!res.ok || !res.stdout) return null;
    try {
      const parsed = JSON.parse(res.stdout) as {
        urls?: Array<{ href?: string }>;
        fields?: Array<{ id?: string; purpose?: string; value?: string }>;
      };
      const username =
        parsed.fields?.find((f) => f.purpose === "USERNAME" || f.id === "username")?.value ?? "";
      const password =
        parsed.fields?.find((f) => f.purpose === "PASSWORD" || f.id === "password")?.value ?? "";
      return { username, password, domain: parsed.urls?.[0]?.href ?? "" };
    } catch {
      return null;
    }
  }

  // ---- Bitwarden Connector ----

  async getBitwardenStatus(): Promise<BitwardenConnectorStatus> {
    return this.bitwardenProbe.get("status", () => this.probeBitwarden());
  }

  private async probeBitwarden(): Promise<BitwardenConnectorStatus> {
    const ver = await runCliCommand("bw", ["--version"]);
    const cliAvailable = ver.ok;
    const cliVersion = cliAvailable ? ver.stdout.split("\n")[0]?.trim() || null : null;
    const stored = this.db.getConnectorConfig<BitwardenStoredConfig>("bitwarden");

    if (!cliAvailable) {
      return {
        cliAvailable: false,
        cliVersion: null,
        connected: false,
        serverUrl: stored?.serverUrl ?? null,
        email: stored?.email ?? null,
        unlocked: false,
        itemCount: 0,
        error: stored?.sessionKey ? "Bitwarden CLI (`bw`) is not installed on this host." : null,
      };
    }

    const extraEnv = stored?.sessionKey ? { BW_SESSION: stored.sessionKey } : undefined;
    const statusRes = await runCliCommand("bw", ["status"], extraEnv);
    let serverUrl: string | null = stored?.serverUrl ?? null;
    let email: string | null = stored?.email ?? null;
    let unlocked = false;
    let bwState = "unauthenticated";

    if (statusRes.ok && statusRes.stdout) {
      try {
        const parsed = JSON.parse(statusRes.stdout) as {
          serverUrl?: string;
          userEmail?: string;
          status?: string;
        };
        serverUrl = parsed.serverUrl ?? serverUrl;
        email = parsed.userEmail ?? email;
        bwState = typeof parsed.status === "string" ? parsed.status.trim().toLowerCase() : "unauthenticated";
        unlocked = bwState === "unlocked";
      } catch {
        unlocked = false;
      }
    }

    const items = unlocked ? await this.listBitwardenLogins() : [];
    return {
      cliAvailable: true,
      cliVersion,
      connected: unlocked,
      serverUrl,
      email,
      unlocked,
      itemCount: items.length,
      error:
        !unlocked && stored?.sessionKey
          ? bwState === "locked"
            ? "Bitwarden vault is locked. Unlock it or provide a fresh BW_SESSION key."
            : "Bitwarden session is not unlocked."
          : null,
    };
  }

  async connectBitwarden(input: {
    serverUrl?: string;
    email?: string;
    sessionKey: string;
  }): Promise<BitwardenConnectorStatus> {
    const sessionKey = input.sessionKey.trim();
    if (!sessionKey) {
      throw new Error("A Bitwarden session key (`bw unlock --raw`) is required.");
    }
    const ver = await runCliCommand("bw", ["--version"]);
    if (!ver.ok) {
      throw new Error(
        "Bitwarden CLI (`bw`) is not installed or unavailable on this host. Install `bw` first.",
      );
    }
    const check = await runCliCommand("bw", ["status"], { BW_SESSION: sessionKey });
    let bwStatus: string | undefined;
    try {
      const parsed = JSON.parse(check.stdout) as { status?: unknown };
      if (typeof parsed.status === "string") {
        bwStatus = parsed.status.trim().toLowerCase();
      }
    } catch {
      const match = /"status"\s*:\s*"([^"]+)"/i.exec(check.stdout);
      bwStatus = match?.[1]?.trim().toLowerCase();
    }
    if (bwStatus === "locked" || bwStatus === "unauthenticated") {
      throw new Error("Provided BW_SESSION key could not unlock the Bitwarden vault.");
    }
    if (!check.ok && bwStatus !== "unlocked") {
      throw new Error("Provided BW_SESSION key could not unlock the Bitwarden vault.");
    }
    this.db.saveConnectorConfig("bitwarden", {
      serverUrl: input.serverUrl?.trim() || "https://vault.bitwarden.com",
      email: input.email?.trim() || "",
      sessionKey,
    });
    this.invalidateProbes();
    return this.getBitwardenStatus();
  }

  async unlockBitwarden(input: UnlockBitwardenInput): Promise<BitwardenConnectorStatus> {
    const ver = await runCliCommand("bw", ["--version"]);
    if (!ver.ok) {
      throw new Error(
        "Bitwarden CLI (`bw`) is not installed on this host. Install Bitwarden CLI or paste an active BW_SESSION key in Advanced Settings.",
      );
    }

    const serverUrl = input.serverUrl?.trim();
    const email = input.email?.trim();
    if (serverUrl) {
      const cfgRes = await runCliCommand("bw", ["config", "server", serverUrl]);
      if (!cfgRes.ok && cfgRes.stderr) {
        throw new Error(cfgRes.stderr);
      }
    }

    const statusRes = await runCliCommand("bw", ["status"]);
    let currentStatus = "unauthenticated";
    let currentEmail = email ?? "";
    if (statusRes.ok && statusRes.stdout) {
      try {
        const parsed = JSON.parse(statusRes.stdout) as { status?: string; userEmail?: string };
        currentStatus = (parsed.status ?? "unauthenticated").trim().toLowerCase();
        if (!currentEmail && parsed.userEmail) {
          currentEmail = parsed.userEmail;
        }
      } catch {
        // Fallback to unauthenticated flow
      }
    }

    const extraEnv = { BW_PASSWORD: input.password };
    const twoFactorCode = input.twoFactorCode?.trim();
    const args = buildBitwardenCliArgs({
      currentStatus,
      email: currentEmail,
      twoFactorMethod: input.twoFactorMethod,
      twoFactorCode,
    });
    const sessionRes = await runCliCommand("bw", args, extraEnv, 15_000);

    if (!sessionRes.ok || !sessionRes.stdout.trim()) {
      const rawErr = (sessionRes.stderr || sessionRes.stdout || "").trim();
      if (
        !twoFactorCode &&
        /(two[- ]?step|two[- ]?factor|verification code|authenticator|--method|--code)/i.test(rawErr)
      ) {
        throw new Error(
          "Bitwarden requires a 2FA verification code. Select your 2FA method (Authenticator, Email, or YubiKey), enter the code, and retry.",
        );
      }
      throw new Error(
        rawErr || "Bitwarden sign-in / unlock failed. Check email, server URL, master password, or 2FA code.",
      );
    }

    const sessionKey = sessionRes.stdout
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean)
      .pop();
    if (!sessionKey) {
      throw new Error("Bitwarden CLI did not return a valid session key.");
    }

    return this.connectBitwarden({
      serverUrl: serverUrl || "https://vault.bitwarden.com",
      email: currentEmail,
      sessionKey,
    });
  }

  async disconnectBitwarden(): Promise<BitwardenConnectorStatus> {
    this.db.deleteConnectorConfig("bitwarden");
    this.invalidateProbes();
    return this.getBitwardenStatus();
  }

  async listBitwardenLogins(): Promise<ConnectorVaultEntry[]> {
    const stored = this.db.getConnectorConfig<BitwardenStoredConfig>("bitwarden");
    const extraEnv = stored?.sessionKey ? { BW_SESSION: stored.sessionKey } : undefined;
    const res = await runCliCommand("bw", ["list", "items"], extraEnv);
    if (!res.ok || !res.stdout) {
      throw new Error(
        res.stderr || "Bitwarden CLI is locked, expired, or unavailable. This is not an empty result.",
      );
    }
    try {
      const items = JSON.parse(res.stdout) as Array<{
        id?: string;
        name?: string;
        type?: number;
        login?: { username?: string; uris?: Array<{ uri?: string }> };
      }>;
      return items
        .filter((i) => i.type === 1 && i.login)
        .map((item) => ({
          id: `bw:${item.id ?? ""}`,
          source: "bitwarden",
          title: item.name ?? "Bitwarden Login",
          username: item.login?.username ?? "",
          domain: item.login?.uris?.[0]?.uri ?? "",
          hasSecret: true,
        }));
    } catch (err) {
      throw new Error(
        err instanceof Error ? err.message : "Bitwarden CLI returned an unreadable login list.",
      );
    }
  }

  async resolveBitwardenCredential(
    entryId: string,
  ): Promise<{ username: string; password: string; domain?: string } | null> {
    const rawId = entryId.replace(/^bw:/, "").trim();
    if (!rawId || rawId.startsWith("-")) {
      return null;
    }
    const stored = this.db.getConnectorConfig<BitwardenStoredConfig>("bitwarden");
    const extraEnv = stored?.sessionKey ? { BW_SESSION: stored.sessionKey } : undefined;
    const res = await runCliCommand("bw", ["get", "item", rawId], extraEnv);
    if (!res.ok || !res.stdout) return null;
    try {
      const parsed = JSON.parse(res.stdout) as {
        login?: { username?: string; password?: string; uris?: Array<{ uri?: string }> };
      };
      return {
        username: parsed.login?.username ?? "",
        password: parsed.login?.password ?? "",
        domain: parsed.login?.uris?.[0]?.uri ?? "",
      };
    } catch {
      return null;
    }
  }

  /**
   * Lists combined login entries from SapBot Vault + connected 1Password + Bitwarden + Proton Pass.
   */
  async listCombinedVaultLogins(agentId?: string): Promise<ConnectorVaultEntry[]> {
    const local = this.db
      .listVaultItems()
      .filter((v) => !agentId || v.allowedAgentIds.length === 0 || v.allowedAgentIds.includes(agentId))
      .map(
        (v): ConnectorVaultEntry => ({
          id: v.id,
          source: "local-vault",
          title: v.label,
          username: v.username,
          domain: v.domain,
          hasSecret: v.hasSecret,
        }),
      );
    // Re-evaluate local vault permissions on every call, including cache hits.
    const external = await this.externalLogins.get("external", async () => {
      const [opItems, bwItems, ppItems] = await Promise.all([
        this.listOnePasswordLogins().catch(() => []),
        this.listBitwardenLogins().catch(() => []),
        this.listProtonPassLogins().catch(() => []),
      ]);
      return [...opItems, ...bwItems, ...ppItems];
    });
    return [...local, ...external];
  }

  async resolveAnyVaultCredentialWithMeta(
    id: string,
    agentId?: string,
  ): Promise<{
    itemType?: VaultItemType;
    username: string;
    password: string;
    domain?: string;
    notes?: string;
  } | null> {
    if (id.startsWith("op:")) {
      const resolved = await this.resolveOnePasswordCredential(id);
      if (resolved?.password) registerRuntimeSecretValues([resolved.password]);
      return resolved;
    }
    if (id.startsWith("bw:")) {
      const resolved = await this.resolveBitwardenCredential(id);
      if (resolved?.password) registerRuntimeSecretValues([resolved.password]);
      return resolved;
    }
    if (id.startsWith("pp:")) {
      const resolved = await this.resolveProtonPassCredential(id);
      if (resolved?.password) registerRuntimeSecretValues([resolved.password]);
      return resolved;
    }
    const local = this.db.getVaultSecret(id);
    if (!local) return null;
    if (agentId && local.item.allowedAgentIds.length > 0 && !local.item.allowedAgentIds.includes(agentId)) {
      return null;
    }
    if (local.secret) {
      registerRuntimeSecretValues([local.secret]);
    }
    return {
      itemType: local.item.itemType,
      username: local.item.username,
      password: local.secret,
      domain: local.item.domain,
      notes: local.item.notes,
    };
  }

  async resolveAnyVaultCredential(id: string): Promise<{ username: string; password: string } | null> {
    const entry = await this.resolveAnyVaultCredentialWithMeta(id);
    return entry ? { username: entry.username, password: entry.password } : null;
  }

  // ---- Proton Pass (`pass-cli`) ----

  async getProtonPassStatus(): Promise<ProtonPassConnectorStatus> {
    return this.protonPassProbe.get("status", () => this.probeProtonPass());
  }

  private async probeProtonPass(): Promise<ProtonPassConnectorStatus> {
    const ver = await runCliCommand("pass-cli", ["--version"]);
    if (!ver.ok) {
      return {
        cliAvailable: false,
        cliVersion: null,
        signedIn: false,
        vaultCount: 0,
        error: "Proton Pass CLI (`pass-cli`) not found in PATH.",
      };
    }
    const vaults = await runCliCommand("pass-cli", ["vault", "list", "--output", "json"]);
    if (!vaults.ok || !vaults.stdout) {
      return {
        cliAvailable: true,
        cliVersion: ver.stdout.split("\n")[0] || null,
        signedIn: false,
        vaultCount: 0,
        error: vaults.stderr || "Sign in to Proton Pass CLI with `pass-cli login`.",
      };
    }
    try {
      const parsed = JSON.parse(vaults.stdout) as unknown[];
      return {
        cliAvailable: true,
        cliVersion: ver.stdout.split("\n")[0] || null,
        signedIn: true,
        vaultCount: Array.isArray(parsed) ? parsed.length : 0,
        error: null,
      };
    } catch {
      return {
        cliAvailable: true,
        cliVersion: ver.stdout.split("\n")[0] || null,
        signedIn: true,
        vaultCount: 0,
        error: null,
      };
    }
  }

  async listProtonPassLogins(): Promise<ConnectorVaultEntry[]> {
    const res = await runCliCommand("pass-cli", ["item", "list", "--output", "json"]);
    if (!res.ok || !res.stdout) {
      throw new Error(
        res.stderr || "Proton Pass CLI is locked, expired, or unavailable. This is not an empty result.",
      );
    }
    try {
      const items = JSON.parse(res.stdout) as Array<{
        shareId?: string;
        itemId?: string;
        id?: string;
        content?: { title?: string; itemEmail?: string; itemUsername?: string; urls?: string[] };
        title?: string;
      }>;
      if (!Array.isArray(items)) {
        throw new Error("Proton Pass CLI returned an unreadable login list.");
      }
      return items.map((item) => {
        const sharePart = item.shareId ? `${item.shareId}:` : "";
        const itemId = item.itemId ?? item.id ?? "";
        return {
          id: `pp:${sharePart}${itemId}`,
          source: "proton-pass" as const,
          title: item.content?.title ?? item.title ?? "Proton Pass Item",
          username: item.content?.itemUsername ?? item.content?.itemEmail ?? "",
          domain: item.content?.urls?.[0] ?? "",
          hasSecret: true,
        };
      });
    } catch (err) {
      throw new Error(
        err instanceof Error ? err.message : "Proton Pass CLI returned an unreadable login list.",
      );
    }
  }

  async resolveProtonPassCredential(
    entryId: string,
  ): Promise<{ username: string; password: string; domain?: string } | null> {
    const raw = entryId.replace(/^pp:/, "").trim();
    if (!raw) {
      return null;
    }
    const parts = raw.split(":").map((part) => part.trim());
    if (parts.length > 2) {
      return null;
    }
    const [first, second] = parts;
    if (!first || first.startsWith("-") || (second !== undefined && (!second || second.startsWith("-")))) {
      return null;
    }
    const args = second
      ? ["item", "view", "--share-id", first, "--item-id", second, "--output", "json"]
      : ["item", "view", "--item-id", first, "--output", "json"];
    const res = await runCliCommand("pass-cli", args);
    if (!res.ok || !res.stdout) return null;
    try {
      const parsed = JSON.parse(res.stdout) as {
        content?: { itemUsername?: string; itemEmail?: string; password?: string; urls?: string[] };
      };
      return {
        username: parsed.content?.itemUsername ?? parsed.content?.itemEmail ?? "",
        password: parsed.content?.password ?? "",
        domain: parsed.content?.urls?.[0] ?? "",
      };
    } catch {
      return null;
    }
  }

  // ---- macOS Apple Apps JXA Connector (Mail, Calendar, Contacts, Reminders, Notes, Safari) ----

  async queryAppleApp(input: {
    app: "Mail" | "Calendar" | "Contacts" | "Reminders" | "Notes" | "Safari";
    action?: "list" | "search" | "summary";
    query?: string;
    limit?: number;
  }): Promise<AppleAppQueryResult> {
    if (process.platform !== "darwin") {
      return {
        ok: false,
        app: input.app,
        output: "",
        error: "Apple Apps integration is only available on macOS.",
      };
    }

    const limit = Math.min(25, Math.max(1, Math.floor(input.limit ?? 10)));
    const q = (input.query ?? "").trim();
    const action = input.action ?? (q ? "search" : "list");
    const encodeJxaStr = (val: string) =>
      JSON.stringify(val)
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029")
        .replace(/</g, "\\u003c");
    const qLiteral = encodeJxaStr(q);
    const actionLiteral = encodeJxaStr(action);

    let script = "";
    switch (input.app) {
      case "Mail":
        script = `
          const app = Application("Mail");
          const inbox = app.inbox();
          const query = ${qLiteral}.toLowerCase();
          const action = ${actionLiteral};
          const raw = inbox.messages().slice(0, query ? 80 : ${limit});
          const mapped = raw.map(m => ({
            subject: String(m.subject()),
            sender: String(m.sender()),
            date: String(m.dateReceived()),
            read: Boolean(m.readStatus()),
          }));
          const filtered = query
            ? mapped.filter(m => m.subject.toLowerCase().includes(query) || m.sender.toLowerCase().includes(query))
            : mapped;
          const sliced = filtered.slice(0, ${limit});
          JSON.stringify(action === "summary" ? { totalMatched: filtered.length, unreadCount: filtered.filter(m => !m.read).length, items: sliced } : sliced);
        `;
        break;
      case "Calendar":
        script = `
          const app = Application("Calendar");
          const now = new Date();
          const until = new Date(now.getTime() + 7 * 86400000);
          const query = ${qLiteral}.toLowerCase();
          const action = ${actionLiteral};
          const out = [];
          for (const cal of app.calendars().slice(0, 6)) {
            const evs = cal.events.whose({ _and: [{ startDate: { _greaterThan: now } }, { startDate: { _lessThan: until } }] })();
            for (const ev of evs.slice(0, query ? 80 : ${limit})) {
              const summary = String(ev.summary());
              const calName = String(cal.name());
              if (!query || summary.toLowerCase().includes(query) || calName.toLowerCase().includes(query)) {
                out.push({ calendar: calName, summary, start: String(ev.startDate()) });
              }
              if (out.length >= ${limit}) break;
            }
            if (out.length >= ${limit}) break;
          }
          JSON.stringify(action === "summary" ? { windowDays: 7, count: out.length, items: out } : out);
        `;
        break;
      case "Contacts":
        script = `
          const app = Application("Contacts");
          const query = ${qLiteral}.toLowerCase();
          const action = ${actionLiteral};
          const people = app.people().slice(0, 80);
          const filtered = query ? people.filter(p => String(p.name()).toLowerCase().includes(query)) : people;
          const items = filtered.slice(0, ${limit}).map(p => ({ name: String(p.name()), emails: p.emails().map(e => String(e.value())).slice(0, 2) }));
          JSON.stringify(action === "summary" ? { matchedCount: filtered.length, items } : items);
        `;
        break;
      case "Reminders":
        script = `
          const app = Application("Reminders");
          const query = ${qLiteral}.toLowerCase();
          const action = ${actionLiteral};
          const out = [];
          for (const list of app.lists().slice(0, 5)) {
            const items = list.reminders.whose({ completed: false })();
            for (const r of items.slice(0, query ? 80 : ${limit})) {
              const name = String(r.name());
              const listName = String(list.name());
              if (!query || name.toLowerCase().includes(query) || listName.toLowerCase().includes(query)) {
                out.push({ list: listName, name, due: r.dueDate() ? String(r.dueDate()) : null });
              }
              if (out.length >= ${limit}) break;
            }
            if (out.length >= ${limit}) break;
          }
          JSON.stringify(action === "summary" ? { openCount: out.length, items: out } : out);
        `;
        break;
      case "Notes":
        script = `
          const app = Application("Notes");
          const query = ${qLiteral}.toLowerCase();
          const action = ${actionLiteral};
          const notes = app.notes().slice(0, 60);
          const matched = query
            ? notes.filter(n => {
                const name = String(n.name()).toLowerCase();
                const body = String(n.plaintext()).toLowerCase();
                return name.includes(query) || body.includes(query);
              })
            : notes;
          const items = matched.slice(0, ${limit}).map(n => ({ name: String(n.name()), snippet: String(n.plaintext()).slice(0, 180) }));
          JSON.stringify(action === "summary" ? { matchedCount: matched.length, items } : items);
        `;
        break;
      case "Safari":
        script = `
          const app = Application("Safari");
          const query = ${qLiteral}.toLowerCase();
          const action = ${actionLiteral};
          const tabs = [];
          for (const win of app.windows().slice(0, 3)) {
            for (const tab of win.tabs()) {
              const title = String(tab.name());
              const url = String(tab.url());
              if (!query || title.toLowerCase().includes(query) || url.toLowerCase().includes(query)) {
                tabs.push({ title, url });
              }
              if (tabs.length >= ${limit}) break;
            }
            if (tabs.length >= ${limit}) break;
          }
          JSON.stringify(action === "summary" ? { openTabCount: tabs.length, items: tabs } : tabs);
        `;
        break;
    }

    const res = await runCliCommand(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", script],
      undefined,
      10_000,
    );
    return {
      ok: res.ok,
      app: input.app,
      output: res.stdout,
      error: res.ok ? null : res.stderr || `Failed querying ${input.app}`,
    };
  }

  // ---- Composio Toolsets ----

  getComposioStatus(): ComposioConnectorStatus {
    const stored = this.db.getConnectorConfig<{
      apiKey?: string;
      accountLabel?: string;
      lastAuthError?: string;
    }>("composio");
    const envKey = process.env.COMPOSIO_API_KEY?.trim();
    const apiKey = stored?.apiKey?.trim() || envKey || "";
    const lastAuthError = stored?.lastAuthError?.trim() || null;
    return {
      configured: Boolean(apiKey),
      accountLabel: apiKey ? (stored?.accountLabel ?? "Composio API Key") : null,
      error: lastAuthError,
      authState: lastAuthError ? "expired" : apiKey ? "connected" : "disconnected",
      reconnectRequired: Boolean(lastAuthError),
    };
  }

  async connectComposio(apiKey: string): Promise<ComposioConnectorStatus> {
    const clean = apiKey.trim();
    if (!clean) {
      throw new Error("Composio API key is required.");
    }
    let res: Response;
    try {
      // Try Composio v3 auth/project probe first, falling back to legacy v1 client_info.
      res = await fetch("https://backend.composio.dev/api/v3/tools?limit=1", {
        headers: { Accept: "application/json", "x-api-key": clean },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404 || res.status === 405) {
        await res.body?.cancel().catch(() => {});
        res = await fetch("https://backend.composio.dev/api/v1/client/auth/client_info", {
          headers: { "x-api-key": clean },
          signal: AbortSignal.timeout(10_000),
        });
      }
    } catch (err) {
      throw new Error(
        `Unable to reach Composio API to verify key: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!res.ok) {
      const errBody = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
      const detail = errBody?.message || errBody?.error || `HTTP ${res.status}`;
      throw new Error(`Composio rejected API key: ${detail}`);
    }
    const info = (await res.json().catch(() => ({}))) as { email?: string; org_name?: string };
    const label = info.email ?? info.org_name ?? "Composio Connected";
    this.db.saveConnectorConfig("composio", { apiKey: clean, accountLabel: label, lastAuthError: undefined });
    return this.getComposioStatus();
  }

  disconnectComposio(): ComposioConnectorStatus {
    this.db.deleteConnectorConfig("composio");
    return this.getComposioStatus();
  }

  async listComposioActions(params?: { query?: string; appName?: string; limit?: number }): Promise<{
    ok: boolean;
    actions: Array<{ name: string; displayName: string; appName: string; description: string }>;
    error: string | null;
  }> {
    const stored = this.db.getConnectorConfig<{ apiKey?: string }>("composio");
    const apiKey = stored?.apiKey?.trim() || process.env.COMPOSIO_API_KEY?.trim();
    if (!apiKey) {
      return { ok: false, actions: [], error: "Composio API key is not configured." };
    }
    const limit = Math.min(30, Math.max(1, Math.floor(params?.limit ?? 15)));
    const v3Search = new URLSearchParams();
    if (params?.appName?.trim()) v3Search.set("toolkit_slug", params.appName.trim().toLowerCase());
    if (params?.query?.trim()) v3Search.set("search", params.query.trim());
    v3Search.set("limit", String(limit));

    try {
      let res = await fetch(`https://backend.composio.dev/api/v3/tools?${v3Search.toString()}`, {
        headers: { Accept: "application/json", "x-api-key": apiKey },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 404 || res.status === 405) {
        await res.body?.cancel().catch(() => {});
        const v2Search = new URLSearchParams();
        if (params?.appName?.trim()) v2Search.set("apps", params.appName.trim());
        if (params?.query?.trim()) v2Search.set("useCase", params.query.trim());
        v2Search.set("limit", String(limit));
        res = await fetch(`https://backend.composio.dev/api/v2/actions?${v2Search.toString()}`, {
          headers: { Accept: "application/json", "x-api-key": apiKey },
          signal: AbortSignal.timeout(15_000),
        });
      }
      if (!res.ok) {
        if (res.status === 400 || res.status === 404 || res.status === 422) {
          return {
            ok: false,
            actions: [],
            error: `Composio action list failed: request parameters were rejected (HTTP ${res.status}). This is not an empty result.`,
          };
        }
        const authState = classifyConnectorHttpStatus(res.status, res.headers);
        const storedComposio = this.db.getConnectorConfig<{ apiKey?: string; lastAuthError?: string }>(
          "composio",
        );
        if (authState === "expired" || res.status === 401) {
          this.db.saveConnectorConfig("composio", {
            ...(storedComposio ?? {}),
            lastAuthError: `HTTP ${res.status}`,
          });
        }
        return {
          ok: false,
          actions: [],
          error: formatConnectorAuthError("Composio", "action list", res.status, authState, true),
        };
      }
      const data = (await res.json().catch(() => ({}))) as {
        items?: Array<{
          slug?: string;
          name?: string;
          display_name?: string;
          toolkit?: { slug?: string; name?: string };
          appName?: string;
          app_name?: string;
          description?: string;
        }>;
      };
      const actions = (data.items ?? []).slice(0, limit).map((a) => ({
        name: String(a.slug ?? a.name ?? ""),
        displayName: String(a.display_name ?? a.name ?? a.slug ?? ""),
        appName: String(a.toolkit?.slug ?? a.toolkit?.name ?? a.appName ?? a.app_name ?? ""),
        description: String(a.description ?? "").slice(0, 240),
      }));
      return { ok: true, actions: actions.filter((a) => Boolean(a.name)), error: null };
    } catch (err) {
      return {
        ok: false,
        actions: [],
        error: `Composio request failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async executeComposioAction(
    actionName: string,
    input: Record<string, unknown>,
    options?: { connectedAccountId?: string; entityId?: string },
  ): Promise<{ ok: boolean; data: unknown; error: string | null }> {
    const stored = this.db.getConnectorConfig<{ apiKey?: string }>("composio");
    const apiKey = stored?.apiKey?.trim() || process.env.COMPOSIO_API_KEY?.trim();
    if (!apiKey) {
      return { ok: false, data: null, error: "Composio API key is not configured." };
    }
    const safeAction = encodeURIComponent(actionName.trim());
    const v3Body: Record<string, unknown> = {
      arguments: input,
      ...(options?.connectedAccountId?.trim()
        ? { connected_account_id: options.connectedAccountId.trim() }
        : {}),
      ...(options?.entityId?.trim() ? { user_id: options.entityId.trim() } : {}),
    };
    let res: Response;
    try {
      res = await fetch(`https://backend.composio.dev/api/v3/tools/execute/${safeAction}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
        },
        body: JSON.stringify(v3Body),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 404 || res.status === 405) {
        await res.body?.cancel().catch(() => {});
        const v2Body: Record<string, unknown> = {
          input,
          ...(options?.connectedAccountId?.trim()
            ? { connectedAccountId: options.connectedAccountId.trim() }
            : {}),
          ...(options?.entityId?.trim() ? { entityId: options.entityId.trim() } : {}),
        };
        res = await fetch(`https://backend.composio.dev/api/v2/actions/${safeAction}/execute`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
          },
          body: JSON.stringify(v2Body),
          signal: AbortSignal.timeout(20_000),
        });
      }
    } catch (err) {
      return {
        ok: false,
        data: null,
        error: `Composio request failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    const payload = (await res.json().catch(() => ({}))) as unknown;
    const payloadObj =
      payload && typeof payload === "object" ? (payload as { message?: string; error?: string }) : null;
    const detail = payloadObj?.message || payloadObj?.error;
    if (!res.ok && (res.status === 400 || res.status === 404 || res.status === 422)) {
      return {
        ok: false,
        data: payload,
        error:
          `Composio action failed: request parameters were rejected (HTTP ${res.status}). This is not an empty result.` +
          (detail ? ` ${detail}` : ""),
      };
    }
    if (
      !res.ok &&
      (res.status === 401 || classifyConnectorHttpStatus(res.status, res.headers) === "expired")
    ) {
      const storedComposio = this.db.getConnectorConfig<{ apiKey?: string; lastAuthError?: string }>(
        "composio",
      );
      this.db.saveConnectorConfig("composio", {
        ...(storedComposio ?? {}),
        lastAuthError: `HTTP ${res.status}`,
      });
    }
    return {
      ok: res.ok,
      data: payload,
      error: res.ok
        ? null
        : formatConnectorAuthError(
            "Composio",
            "action",
            res.status,
            classifyConnectorHttpStatus(res.status, res.headers),
            true,
          ) + (detail ? ` ${detail}` : ""),
    };
  }

  // ---- Google Workspace Connector (Gmail, Calendar, Drive, Docs, Sheets) ----

  getGoogleWorkspaceStatus(): Promise<GoogleWorkspaceConnectorStatus> {
    return this.googleWorkspace.getStatus();
  }

  async configureGoogleWorkspace(input: GoogleWorkspaceConfigInput): Promise<GoogleWorkspaceConnectorStatus> {
    this.externalOAuth.saveConfig(GOOGLE_WORKSPACE_OAUTH_SPEC, input);
    return this.googleWorkspace.getStatus();
  }

  startGoogleWorkspaceOAuth(
    input?: StartConnectorOAuthInput & { fallbackRedirectUri?: string },
  ): Promise<ConnectorOAuthFlowStatus> {
    return this.externalOAuth.startOAuthFlow(GOOGLE_WORKSPACE_OAUTH_SPEC, input);
  }

  async disconnectGoogleWorkspace(clearClientConfig = false): Promise<GoogleWorkspaceConnectorStatus> {
    this.externalOAuth.disconnect(GOOGLE_WORKSPACE_OAUTH_SPEC, clearClientConfig);
    return this.googleWorkspace.getStatus();
  }

  // ---- LinkedIn Connector ----

  getLinkedInStatus(): Promise<LinkedInConnectorStatus> {
    return this.linkedIn.getStatus();
  }

  async configureLinkedIn(input: LinkedInConfigInput): Promise<LinkedInConnectorStatus> {
    this.externalOAuth.saveConfig(LINKEDIN_OAUTH_SPEC, input);
    return this.linkedIn.getStatus();
  }

  startLinkedInOAuth(
    input?: StartConnectorOAuthInput & { fallbackRedirectUri?: string },
  ): Promise<ConnectorOAuthFlowStatus> {
    return this.externalOAuth.startOAuthFlow(LINKEDIN_OAUTH_SPEC, input);
  }

  async disconnectLinkedIn(clearClientConfig = false): Promise<LinkedInConnectorStatus> {
    this.externalOAuth.disconnect(LINKEDIN_OAUTH_SPEC, clearClientConfig);
    return this.linkedIn.getStatus();
  }

  // ---- Shared Connector OAuth Flows ----

  getConnectorOAuthFlow(flowId: string): ConnectorOAuthFlowStatus | null {
    return this.externalOAuth.getFlowStatus(flowId);
  }

  completeConnectorOAuth(flowId: string, callbackUrlOrCode: string): Promise<ConnectorOAuthFlowStatus> {
    return this.externalOAuth.completeFlow(flowId, callbackUrlOrCode);
  }

  completeConnectorOAuthByState(callbackUrl: string): Promise<ConnectorOAuthFlowStatus> {
    return this.externalOAuth.completeFlowByState(callbackUrl);
  }

  cancelConnectorOAuth(flowId: string): boolean {
    return this.externalOAuth.cancelFlow(flowId);
  }
}
