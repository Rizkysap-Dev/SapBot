import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getProviderDescriptor, type ProviderId, supportsCliSignOut } from "@sapbot/contracts";
import { assertSafeProviderEndpointUrlSync } from "../tools/network-security.js";
import { stripHostSecretEnv, stripInternalProcessEnv } from "../tools/tool-security.js";
import {
  buildProviderAccountProcessConfig,
  buildProviderRuntimeConfig,
  clearAntigravityAuthFiles,
  discoverSystemProviderAccounts,
  extractAccountIdentityFromDir,
} from "./account-discovery.js";
import { clearConfirmedProviderAuth } from "./auth-confirmation-store.js";
import { invokeAcpLogout } from "./provider-status-probe.js";

const execFileAsync = promisify(execFile);

function collectDynamicBinDirs(): string[] {
  const home = os.homedir();
  const dataDir = process.env.SAPBOT_DATA_DIR?.trim();
  const dirs: string[] = [
    ...(dataDir
      ? [
          path.join(dataDir, ".bun", "bin"),
          path.join(dataDir, ".npm-global", "bin"),
          path.join(dataDir, ".local", "bin"),
        ]
      : []),
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    path.join(home, ".bun", "bin"),
    path.join(home, ".local", "bin"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".volta", "bin"),
    path.join(home, ".cargo", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".opencode", "bin"),
    path.join(home, ".grok", "bin"),
    path.join(home, "Library", "pnpm"),
    path.join(home, ".local", "share", "pnpm"),
  ];

  // Discover NVM Node versions (~/.nvm/versions/node/*/bin)
  const nvmVersionsDir = path.join(home, ".nvm", "versions", "node");
  if (existsSync(nvmVersionsDir)) {
    try {
      const entries = readdirSync(nvmVersionsDir).sort().reverse();
      for (const ver of entries) {
        const binDir = path.join(nvmVersionsDir, ver, "bin");
        if (existsSync(binDir)) {
          dirs.push(binDir);
        }
      }
    } catch {
      // Ignore unreadable NVM directory
    }
  }

  // Discover managed provider-runtimes across VPS SAPBOT_DATA_DIR, macOS Application Support, and Linux ~/.sapbot
  const appSupportRoots = Array.from(
    new Set([
      ...(dataDir ? [path.join(dataDir, "provider-runtimes")] : []),
      path.join(home, "Library", "Application Support", "SapBot", "provider-runtimes"),
      path.join(home, ".sapbot", "provider-runtimes"),
    ]),
  );

  for (const runtimeRoot of appSupportRoots) {
    if (!existsSync(runtimeRoot)) continue;
    try {
      for (const providerDir of readdirSync(runtimeRoot)) {
        if (providerDir.startsWith(".")) continue;
        const providerPath = path.join(runtimeRoot, providerDir);
        for (const archDir of safeReaddir(providerPath)) {
          if (archDir.startsWith(".")) continue;
          const archPath = path.join(providerPath, archDir);
          for (const verDir of safeReaddir(archPath).sort().reverse()) {
            if (verDir.startsWith(".")) continue;
            const binDir = path.join(archPath, verDir, "bin");
            if (existsSync(binDir)) {
              dirs.push(binDir);
            }
          }
        }
      }
    } catch {
      // Ignore runtime scan errors
    }
  }

  return dirs;
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

let cachedDynamicBinDirs: { expiresAt: number; dirs: string[] } | null = null;

export function invalidateDynamicBinDirsCache(): void {
  cachedDynamicBinDirs = null;
}

function getCachedDynamicBinDirs(): string[] {
  const now = Date.now();
  if (cachedDynamicBinDirs && now < cachedDynamicBinDirs.expiresAt) {
    return cachedDynamicBinDirs.dirs;
  }
  const dirs = collectDynamicBinDirs();
  cachedDynamicBinDirs = { expiresAt: now + 5_000, dirs };
  return dirs;
}

/** Build an augmented environment so GUI-launched Electron sees Homebrew/Bun/NVM/managed CLIs. */
export function buildAugmentedEnv(
  extraEnv?: Record<string, string | undefined>,
  options?: { stripHostSecrets?: boolean },
): NodeJS.ProcessEnv {
  const existingPath = process.env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin";
  const pathParts = [...existingPath.split(path.delimiter), ...getCachedDynamicBinDirs()].filter(
    (entry) => entry.length > 0,
  );
  const uniquePaths = Array.from(new Set(pathParts));

  const baseEnv = options?.stripHostSecrets
    ? stripHostSecretEnv(process.env)
    : stripInternalProcessEnv(process.env);

  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    PATH: uniquePaths.join(path.delimiter),
  };

  if (extraEnv) {
    for (const [key, value] of Object.entries(extraEnv)) {
      if (value !== undefined) {
        env[key] = value;
      }
    }
  }
  return env;
}

/** Locate an executable on the augmented PATH without spawning a login shell. */
export async function resolveExecutable(binaryName: string): Promise<string | null> {
  if (!binaryName || binaryName.includes("..")) {
    return null;
  }

  if (path.isAbsolute(binaryName)) {
    try {
      await access(binaryName, constants.X_OK);
      return binaryName;
    } catch {
      return null;
    }
  }

  // For Antigravity, check both "agy" and "antigravity"
  const aliases =
    binaryName === "agy"
      ? ["agy", "antigravity"]
      : binaryName === "vibe-acp"
        ? ["vibe-acp", "vibe"]
        : [binaryName];

  const envPath = buildAugmentedEnv().PATH ?? "";
  for (const candidateName of aliases) {
    for (const dir of envPath.split(path.delimiter)) {
      if (!dir) continue;
      const candidate = path.join(dir, candidateName);
      try {
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Keep scanning PATH entries.
      }
    }
  }
  return null;
}

const COMMAND_VERSION_TTL_MS = 60_000;
const COMMAND_VERSION_NEGATIVE_TTL_MS = 10_000;
const commandVersionCache = new Map<string, { value: string | null; expiresAt: number }>();
const commandVersionInFlight = new Map<string, Promise<string | null>>();

/** Clear cached CLI version probe results (used after CLI install/remove and in tests). */
export function clearCommandVersionCache(): void {
  commandVersionCache.clear();
  commandVersionInFlight.clear();
}

/** Read a single-line CLI version string with a tight timeout, TTL cache, and in-flight coalescing. */
export async function readCommandVersion(
  executablePath: string,
  args: string[] = ["--version"],
  timeoutMs = 3500,
  options?: { forceRefresh?: boolean },
): Promise<string | null> {
  const cacheKey = `${executablePath}\0${args.join("\0")}`;
  const now = Date.now();
  if (!options?.forceRefresh) {
    const cached = commandVersionCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }
  }
  const existing = commandVersionInFlight.get(cacheKey);
  if (existing) {
    return existing;
  }

  const probe = (async (): Promise<string | null> => {
    try {
      const { stdout, stderr } = await execFileAsync(executablePath, args, {
        killSignal: "SIGKILL",
        timeout: timeoutMs,
        env: buildAugmentedEnv(),
        maxBuffer: 64 * 1024,
      });
      const combined = `${stdout}\n${stderr}`.trim();
      if (!combined) {
        commandVersionCache.set(cacheKey, {
          value: null,
          expiresAt: Date.now() + COMMAND_VERSION_NEGATIVE_TTL_MS,
        });
        return null;
      }
      const firstLine = combined
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0);
      const value = firstLine ? firstLine.slice(0, 80) : null;
      commandVersionCache.set(cacheKey, {
        value,
        expiresAt: Date.now() + (value ? COMMAND_VERSION_TTL_MS : COMMAND_VERSION_NEGATIVE_TTL_MS),
      });
      return value;
    } catch {
      commandVersionCache.set(cacheKey, {
        value: null,
        expiresAt: Date.now() + COMMAND_VERSION_NEGATIVE_TTL_MS,
      });
      return null;
    } finally {
      commandVersionInFlight.delete(cacheKey);
    }
  })();

  commandVersionInFlight.set(cacheKey, probe);
  return probe;
}

/** Read live model IDs cached on disk by Codex or Grok. */
export function discoverCachedProviderModels(providerId: string): string[] {
  const descriptor = getProviderDescriptor(providerId);
  const baseIds = descriptor ? descriptor.models.map((m) => m.id) : [];
  const discovered: string[] = [...baseIds];
  const home = os.homedir();

  const cacheCandidates: string[] = [];
  if (providerId === "codex") {
    cacheCandidates.push(path.join(home, ".codex", "models_cache.json"));
  } else if (providerId === "grok") {
    cacheCandidates.push(path.join(home, ".grok", "models_cache.json"));
  }

  for (const cacheFile of cacheCandidates) {
    if (!existsSync(cacheFile)) continue;
    try {
      const raw = JSON.parse(readFileSync(cacheFile, "utf8")) as Record<string, unknown>;
      const modelsField = raw.models;
      if (Array.isArray(modelsField) && providerId === "codex") {
        for (const entry of modelsField) {
          if (!entry || typeof entry !== "object") continue;
          const obj = entry as Record<string, unknown>;
          if (obj.visibility === "hide") continue;
          const slug = typeof obj.slug === "string" ? obj.slug : null;
          if (slug && !discovered.includes(slug)) {
            discovered.push(slug);
          }
        }
      } else if (
        modelsField &&
        typeof modelsField === "object" &&
        !Array.isArray(modelsField) &&
        providerId === "grok"
      ) {
        for (const [key, val] of Object.entries(modelsField as Record<string, unknown>)) {
          if (key && !discovered.includes(key)) {
            const info =
              val && typeof val === "object"
                ? ((val as Record<string, unknown>).info as Record<string, unknown> | undefined)
                : undefined;
            if (info?.hidden !== true) {
              discovered.push(key);
            }
          }
        }
      }
    } catch {
      // Ignore malformed cache
    }
  }

  return Array.from(new Set(discovered));
}

/** Detect whether a CLI provider has an active subscription login on this host (or within an isolated profileDir). */
export function detectProviderSubscriptionStatus(
  providerId: ProviderId,
  accountProfileDir?: string | null,
): {
  signedIn: boolean;
  label: string | null;
} {
  if (providerId === "opencode") {
    return {
      signedIn: true,
      label: "Free Models Active (No login required)",
    };
  }

  const normalizedProfileDir = accountProfileDir?.trim();
  if (normalizedProfileDir) {
    const resolvedDir = path.resolve(normalizedProfileDir);
    if (!existsSync(resolvedDir)) {
      return { signedIn: false, label: null };
    }
    const identity = extractAccountIdentityFromDir(providerId, resolvedDir);
    if (!identity.signedIn) {
      return { signedIn: false, label: null };
    }
    return {
      signedIn: true,
      label: identity.email ?? identity.defaultLabel,
    };
  }

  const accounts = discoverSystemProviderAccounts({
    providerId,
    includeTelemetry: false,
  });
  if (accounts.length > 0) {
    const first = accounts[0];
    const primaryName = first?.email ?? first?.label ?? providerId;
    return {
      signedIn: true,
      label: accounts.length > 1 ? `${primaryName} (+${accounts.length - 1} accounts)` : primaryName,
    };
  }

  return { signedIn: false, label: null };
}

function quoteShellArg(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Open macOS Terminal.app and execute a shell command interactively via AppleScript.
 */
export async function openMacTerminalCommand(
  commandLine: string,
  bannerTitle = "SapBot Provider Login",
): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== "darwin") {
    return {
      ok: false,
      message: `Interactive terminal launch is only supported on macOS. Run manually: ${commandLine}`,
    };
  }

  const augmentedPath = buildAugmentedEnv().PATH ?? "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
  const fullScript = `export PATH=${quoteShellArg(augmentedPath)}; clear; printf '\\033[1;36m=== %s ===\\033[0m\\n\\n' ${quoteShellArg(bannerTitle)}; ${commandLine}`;

  try {
    await execFileAsync("/usr/bin/osascript", [
      "-e",
      "on run argv",
      "-e",
      'tell application "Terminal"',
      "-e",
      "activate",
      "-e",
      "do script (item 1 of argv)",
      "-e",
      "end tell",
      "-e",
      "end run",
      fullScript,
    ]);
    return {
      ok: true,
      message: `Opened macOS Terminal to run: ${commandLine}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Failed to open Terminal for: ${commandLine}`,
    };
  }
}

/**
 * Trigger subscription login for a provider.
 * - `mode === "browser"`: Attempts to spawn the CLI's browser OAuth command directly (which opens the
 *   default browser), falling back to Terminal.app if interactive input is needed.
 * - `mode === "terminal"`: Opens macOS Terminal.app running the exact login command so the user can
 *   complete browser OAuth, device code, or paste-code sign-in interactively.
 */

function watchLoginCompletionSentinel(sentinelPath: string, onComplete: () => void): void {
  let ticks = 0;
  const maxTicks = 120; // Poll up to ~3 minutes
  const timer = setInterval(() => {
    ticks += 1;
    if (existsSync(sentinelPath)) {
      clearInterval(timer);
      try {
        unlinkSync(sentinelPath);
      } catch {
        // Ignore cleanup failure
      }
      try {
        onComplete();
      } catch {
        // Ignore post-login sync errors
      }
      return;
    }
    if (ticks >= maxTicks) {
      clearInterval(timer);
    }
  }, 1500);
  timer.unref();
}

export async function signInProviderCli(
  providerId: string,
  mode: "browser" | "terminal" = "browser",
  options?: {
    profileDir?: string | null;
    onComplete?: () => void;
  },
): Promise<{ ok: boolean; message: string }> {
  const descriptor = getProviderDescriptor(providerId);
  if (!descriptor) {
    return { ok: false, message: `Unknown provider: ${providerId}` };
  }

  const binary = descriptor.cliBinary;
  const resolved = binary ? await resolveExecutable(binary) : null;
  const loginCmd = descriptor.loginCommand ?? (binary ? `${binary} login` : null);

  if (!loginCmd) {
    return {
      ok: false,
      message: `${descriptor.displayName} uses API keys or local server configuration rather than CLI OAuth.`,
    };
  }

  const procCfg = buildProviderAccountProcessConfig(providerId, options?.profileDir);
  const envPrefix = Object.entries(procCfg.extraEnv)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0)
    .map(([key, val]) => `${key}=${quoteShellArg(val)}`)
    .join(" ");
  const acpArgSuffix =
    procCfg.extraAcpArgs.length > 0 ? ` ${procCfg.extraAcpArgs.map(quoteShellArg).join(" ")}` : "";

  const launchTerminalWithSync = async (cmdLine: string, bannerTitle: string) => {
    if (!options?.onComplete) {
      return openMacTerminalCommand(cmdLine, bannerTitle);
    }
    const sentinel = path.join(os.tmpdir(), `sapbot-login-${randomUUID()}.done`);
    watchLoginCompletionSentinel(sentinel, options.onComplete);
    const wrapped = `${cmdLine}; touch ${quoteShellArg(sentinel)}`;
    return openMacTerminalCommand(wrapped, bannerTitle);
  };

  if (!resolved && binary) {
    if (descriptor.installCommand) {
      const cmd = envPrefix ? `${envPrefix} ${loginCmd}${acpArgSuffix}` : `${loginCmd}${acpArgSuffix}`;
      return launchTerminalWithSync(
        `${descriptor.installCommand} && ${cmd}`,
        `Install & Sign In to ${descriptor.displayName}`,
      );
    }
    return {
      ok: false,
      message: `CLI "${binary}" is not installed yet. Click "Install CLI" first.`,
    };
  }

  // Replace binary name at start of loginCmd with resolved absolute path
  const baseCommandLine =
    resolved && binary && loginCmd.startsWith(binary)
      ? `${quoteShellArg(resolved)}${loginCmd.slice(binary.length)}`
      : loginCmd;
  const resolvedCommandLine = `${envPrefix ? `${envPrefix} ` : ""}${baseCommandLine}${acpArgSuffix}`;

  if (mode === "terminal") {
    return launchTerminalWithSync(
      resolvedCommandLine,
      `Sign In to ${descriptor.displayName} (${descriptor.subscriptionLabel ?? descriptor.cliName})`,
    );
  }

  // For browser mode on providers whose CLI opens a browser directly (codex, claude, grok, cursor, copilot, kimi),
  // capture initial stdout/stderr to detect early TTY/auth errors or OAuth URLs, and fall back to Terminal on failure.
  const directBrowserProviders: Partial<Record<ProviderId, string[]>> = {
    claude: ["auth", "login", "--claudeai"],
    codex: ["login"],
    grok: ["--no-auto-update", "login"],
    cursor: ["login"],
    copilot: ["login"],
    kimi: ["login"],
    devin: ["auth", "login"],
  };

  const directArgs = directBrowserProviders[providerId as ProviderId];
  if (resolved && directArgs) {
    try {
      const child = spawn(resolved, directArgs, {
        env: buildAugmentedEnv({
          ...procCfg.extraEnv,
          ...(providerId === "grok" ? { GROK_OAUTH2_REFERRER: "sapbot" } : {}),
        }),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let outputTail = "";
      const collect = (chunk: Buffer) => {
        if (outputTail.length < 4096) {
          outputTail += chunk.toString("utf8");
        }
      };
      child.stdout?.on("data", collect);
      child.stderr?.on("data", collect);

      const earlyOutcome = await new Promise<"running" | "exited-ok" | "exited-fail">((resolveEarly) => {
        const timer = setTimeout(() => resolveEarly("running"), 1800);
        timer.unref();
        child.once("exit", (code) => {
          clearTimeout(timer);
          resolveEarly(code === 0 ? "exited-ok" : "exited-fail");
        });
        child.once("error", () => {
          clearTimeout(timer);
          resolveEarly("exited-fail");
        });
      });

      if (earlyOutcome === "exited-fail") {
        return launchTerminalWithSync(resolvedCommandLine, `Sign In to ${descriptor.displayName}`);
      }

      if (earlyOutcome === "exited-ok") {
        try {
          options?.onComplete?.();
        } catch {
          // Ignore post-login sync errors
        }
        return {
          ok: true,
          message: `Completed ${descriptor.displayName} browser sign-in.`,
        };
      }

      if (options?.onComplete) {
        child.once("exit", () => {
          try {
            options.onComplete?.();
          } catch {
            // Ignore post-login sync errors
          }
        });
      }
      child.stdout?.resume();
      child.stderr?.resume();
      child.unref();

      const authUrl = outputTail.match(/https?:\/\/[^\s"'<>]+/i)?.[0];
      return {
        ok: true,
        message: authUrl
          ? `Launched ${descriptor.displayName} browser sign-in (${authUrl}). Complete login in your browser.`
          : `Launched ${descriptor.displayName} browser sign-in (${binary} ${directArgs.join(" ")}). Complete login in your browser, or click "Login via Terminal" if prompted for a code.`,
      };
    } catch {
      return launchTerminalWithSync(resolvedCommandLine, `Sign In to ${descriptor.displayName}`);
    }
  }

  return launchTerminalWithSync(
    resolvedCommandLine,
    `Sign In to ${descriptor.displayName} (${descriptor.subscriptionLabel ?? descriptor.cliName})`,
  );
}

/** Sign out of a CLI provider's subscription account. */
export async function signOutProviderCli(
  providerId: string,
  options?: { profileDir?: string | null },
): Promise<{ ok: boolean; message: string }> {
  const descriptor = getProviderDescriptor(providerId);
  if (!descriptor) {
    return { ok: false, message: `Unknown provider: ${providerId}` };
  }

  clearConfirmedProviderAuth(providerId, options?.profileDir);

  const binary = descriptor.cliBinary;
  const resolved = binary ? await resolveExecutable(binary) : null;
  if (!resolved) {
    return {
      ok: !descriptor.cliBinary,
      message: descriptor.cliBinary
        ? `${descriptor.displayName} CLI is unavailable; provider sign-out was not confirmed. Use native logout or remove the account locally.`
        : `Cleared SapBot authentication confirmation for ${descriptor.displayName}.`,
    };
  }

  const procCfg = buildProviderRuntimeConfig(providerId, options?.profileDir);
  if (!descriptor.logoutCommand) {
    if (descriptor.transport === "acp" && supportsCliSignOut(providerId)) {
      const method = providerId === "mistral" ? "_auth/signOut" : "logout";
      const acpArgs = [...descriptor.acpArgs, ...procCfg.extraAcpArgs];
      const acpRes = await invokeAcpLogout(resolved, acpArgs, procCfg.extraEnv, method);
      if (acpRes.ok) {
        if (providerId === "antigravity") {
          clearAntigravityAuthFiles(options?.profileDir);
        }
        return { ok: true, message: `Signed out of ${descriptor.displayName}.` };
      }
      return { ok: false, message: `Failed to sign out of ${descriptor.displayName}: ${acpRes.message}` };
    }
    return {
      ok: false,
      message: `${descriptor.displayName} has no supported logout command. Use native logout or remove the account locally; provider credentials have not been cleared.`,
    };
  }

  const args = descriptor.logoutCommand.split(/\s+/).slice(1);
  try {
    const { stdout, stderr } = await execFileAsync(resolved, args, {
      killSignal: "SIGKILL",
      timeout: 15_000,
      env: buildAugmentedEnv(procCfg.extraEnv),
    });
    const out = `${stdout}\n${stderr}`.trim();
    return {
      ok: true,
      message: out || `Signed out of ${descriptor.displayName}.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Failed to sign out of ${descriptor.displayName}`,
    };
  }
}

export interface LocalModelProbeResult {
  reachable: boolean;
  models: string[];
  detail: string;
}

function validateHttpProbeBaseUrl(rawUrl: string): URL | null {
  try {
    return assertSafeProviderEndpointUrlSync(rawUrl);
  } catch {
    return null;
  }
}

/** Query a local Ollama endpoint for reachability and installed models. */
export async function probeOllamaEndpoint(baseUrl?: string | null): Promise<LocalModelProbeResult> {
  const origin = (baseUrl?.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "");
  const parsed = validateHttpProbeBaseUrl(origin);
  if (!parsed) {
    return {
      reachable: false,
      models: [],
      detail: `Invalid Ollama URL: ${origin}`,
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);

  try {
    const response = await fetch(`${origin}/api/tags`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return {
        reachable: false,
        models: [],
        detail: `Ollama returned HTTP ${response.status}`,
      };
    }

    const payload = (await response.json()) as { models?: Array<{ name?: string }> };
    const models = (payload.models ?? [])
      .map((entry) => entry.name)
      .filter((name): name is string => typeof name === "string" && name.length > 0);

    return {
      reachable: true,
      models,
      detail:
        models.length > 0
          ? `Ollama running (${models.length} model${models.length === 1 ? "" : "s"})`
          : "Ollama running (no local models pulled yet)",
    };
  } catch {
    return {
      reachable: false,
      models: [],
      detail: `Ollama not reachable at ${origin}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Query a local LM Studio / OpenAI-compatible server via GET /v1/models. */
export async function probeOpenAiModelsEndpoint(baseUrl: string): Promise<LocalModelProbeResult> {
  const normalized = baseUrl.trim().replace(/\/+$/, "");
  const parsed = validateHttpProbeBaseUrl(normalized);
  if (!parsed) {
    return {
      reachable: false,
      models: [],
      detail: `Invalid OpenAI-compatible server URL: ${normalized}`,
    };
  }
  const modelsUrl = normalized.endsWith("/v1") ? `${normalized}/models` : `${normalized}/v1/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);

  try {
    const response = await fetch(modelsUrl, {
      method: "GET",
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return {
        reachable: false,
        models: [],
        detail: `Server returned HTTP ${response.status}`,
      };
    }
    const payload = (await response.json()) as { data?: Array<{ id?: string }> };
    const models = (payload.data ?? [])
      .map((entry) => entry.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);

    return {
      reachable: true,
      models,
      detail: `Local server ready (${models.length} model${models.length === 1 ? "" : "s"})`,
    };
  } catch {
    return {
      reachable: false,
      models: [],
      detail: `Server not reachable at ${normalized}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
