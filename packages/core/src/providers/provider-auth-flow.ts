import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import {
  getProviderCapabilities,
  getProviderDescriptor,
  type ProviderAuthFlowState,
  type ProviderAuthMethodInfo,
  type ProviderDescriptor,
  type ProviderId,
  type SignInProviderResult,
} from "@sapbot/contracts";
import {
  buildProviderRuntimeConfig,
  type DiscoveredCliAccount,
  defaultCliProfileDir,
  discoverSystemProviderAccounts,
  ensureCodexAuthOverlay,
  extractAccountIdentityFromDir,
} from "./account-discovery.js";
import { recordConfirmedProviderAuth } from "./auth-confirmation-store.js";
import { buildAugmentedEnv, openMacTerminalCommand, resolveExecutable } from "./cli-discovery.js";
import { safeJsonParse } from "./driver.js";
import { isAcpAuthFailureError, probeProviderAuthStatus } from "./provider-status-probe.js";

const ANSI_ESCAPE_RE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ANSI strip regex
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g;

export function stripAnsiControlSequences(input: string): string {
  return input.replace(ANSI_ESCAPE_RE, "").replace(/\r/g, "");
}

const IGNORED_STATIC_URL_PATTERNS = [
  /^https?:\/\/(?:docs|help|support|status)\./i,
  /^https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/(?:issues|discussions|blob|tree|releases)/i,
  /^https?:\/\/localhost(?::\d+)?\/?$/i,
  /^https?:\/\/127\.0\.0\.1(?::\d+)?\/?$/i,
];

function cleanExtractedUrl(raw: string): string {
  return raw.replace(/[).,;'"`>\]]+$/g, "");
}

function isLikelyOAuthOrVerificationUrl(candidate: string): boolean {
  for (const ignored of IGNORED_STATIC_URL_PATTERNS) {
    if (ignored.test(candidate)) {
      return false;
    }
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
      // Loopback URLs are only authorization URLs if they have a non-callback login path.
      // Allow /onboarding and /oauth on local macOS where loopback is reachable by the host browser,
      // while keeping container-local onboarding URLs blocked on headless Linux hosts.
      return (
        parsed.pathname.includes("login") ||
        parsed.pathname.includes("authorize") ||
        parsed.pathname.includes("device") ||
        (process.platform === "darwin" &&
          (parsed.pathname.includes("onboarding") || parsed.pathname.includes("oauth")))
      );
    }
    return true;
  } catch {
    return false;
  }
}

export function extractLoopbackRedirectInfo(
  authorizationUrl: string | null,
  rawText: string,
): {
  acceptsCallbackUrl: boolean;
  loopbackPort: number | null;
} {
  if (authorizationUrl) {
    try {
      const parsed = new URL(authorizationUrl);
      const redirectUri =
        parsed.searchParams.get("redirect_uri") ??
        parsed.searchParams.get("redirectUrl") ??
        parsed.searchParams.get("callback_url") ??
        parsed.searchParams.get("callback");
      if (redirectUri) {
        const redirectParsed = new URL(redirectUri);
        const host = redirectParsed.hostname.toLowerCase();
        if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
          const port = Number(redirectParsed.port) || 80;
          return { acceptsCallbackUrl: true, loopbackPort: port };
        }
      }
    } catch {
      // Fall through to text inspection
    }
  }

  const loopbackMatch = rawText.match(
    /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})(?:\/[^\s"'<>)]*)?/i,
  );
  if (loopbackMatch) {
    return {
      acceptsCallbackUrl: true,
      loopbackPort: Number(loopbackMatch[1]) || null,
    };
  }

  if (
    /paste\s+(?:the\s+)?(?:callback|redirect)\s+url/i.test(rawText) ||
    /listening\s+(?:for\s+callback\s+)?on\s+(?:http:\/\/)?(?:localhost|127\.0\.0\.1)/i.test(rawText)
  ) {
    return { acceptsCallbackUrl: true, loopbackPort: null };
  }

  return { acceptsCallbackUrl: false, loopbackPort: null };
}

export interface ParsedAuthOutputSignals {
  authorizationUrl: string | null;
  verificationUri: string | null;
  userCode: string | null;
  loopbackPort: number | null;
  acceptsCallbackUrl: boolean;
  acceptsInput: boolean;
  inputPrompt: string | null;
}

const DEVICE_CODE_PATTERNS: RegExp[] = [
  /(?:enter|use|copy|input|one-time|device|verification)\s+code\s*[:=-]?\s*([A-Z0-9]{4,6}-[A-Z0-9]{4,6})/i,
  /(?:enter|use|copy|input|one-time|device|verification)\s+code\s*[:=-]\s*([A-Z0-9]{6,10})\b/i,
  /\bcode\s+is\s*[:=-]?\s*([A-Z0-9]{4,6}-[A-Z0-9]{4,6})\b/i,
  /^\s*([A-Z0-9]{4,6}-[A-Z0-9]{4,6})\s*$/m,
];

export function parseAuthOutputSignals(rawOutput: string): ParsedAuthOutputSignals {
  const cleaned = stripAnsiControlSequences(rawOutput);
  const urlMatches = cleaned.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
  const candidateUrls: string[] = [];
  for (const rawUrl of urlMatches) {
    const trimmed = cleanExtractedUrl(rawUrl);
    if (isLikelyOAuthOrVerificationUrl(trimmed) && !candidateUrls.includes(trimmed)) {
      candidateUrls.push(trimmed);
    }
  }

  let userCode: string | null = null;
  for (const pattern of DEVICE_CODE_PATTERNS) {
    const match = cleaned.match(pattern);
    if (match?.[1]) {
      const candidate = match[1].trim().toUpperCase();
      // Reject common English words or pure years
      if (!/^(?:HTTP|HTTPS|HTML|JSON|CODE|TRUE|FALSE|NULL|NONE|202\d)$/.test(candidate)) {
        userCode = candidate;
        break;
      }
    }
  }

  const primaryUrl = candidateUrls[0] ?? null;
  const verificationUri = userCode ? primaryUrl : null;
  const authorizationUrl = primaryUrl;

  const { acceptsCallbackUrl, loopbackPort } = extractLoopbackRedirectInfo(authorizationUrl, cleaned);

  let acceptsInput = false;
  let inputPrompt: string | null = null;
  if (
    /paste\s+(?:the\s+)?(?:authorization\s+|auth\s+|login\s+|callback\s+)?(?:code|url|token)/i.test(
      cleaned,
    ) ||
    /enter\s+(?:the\s+)?(?:authorization\s+|auth\s+)(?:code|token)/i.test(cleaned)
  ) {
    acceptsInput = true;
    inputPrompt = "Paste the authorization code or callback URL from your browser";
  } else if (acceptsCallbackUrl) {
    acceptsInput = true;
    inputPrompt =
      "If the browser redirect did not connect automatically, paste the localhost callback URL here";
  }

  return {
    authorizationUrl,
    verificationUri,
    userCode,
    loopbackPort,
    acceptsCallbackUrl,
    acceptsInput,
    inputPrompt,
  };
}

export function diagnoseAuthFailure(
  rawOutput: string,
  exitCode: number | null,
  timedOut = false,
): string | null {
  const cleaned = stripAnsiControlSequences(rawOutput);
  const lower = cleaned.toLowerCase();

  if (
    lower.includes("subscription_required") ||
    lower.includes("subscription required") ||
    lower.includes("no active subscription") ||
    lower.includes("requires an active subscription")
  ) {
    return "Account authenticated, but an active paid subscription or plan is required for this provider.";
  }

  if (
    lower.includes("access_denied") ||
    lower.includes("user_cancelled") ||
    lower.includes("cancelled by user") ||
    lower.includes("sign-in was cancelled") ||
    lower.includes("sign in was cancelled")
  ) {
    return "Sign-in was denied or cancelled in the browser.";
  }

  if (
    timedOut ||
    lower.includes("etimedout") ||
    lower.includes("enetunreach") ||
    lower.includes("ehostunreach") ||
    lower.includes("timed out waiting for")
  ) {
    return "OAuth network handshake timed out. If broken IPv6 routing is stalling connections on macOS, try pasting the browser redirect URL directly or disabling IPv6.";
  }

  if (lower.includes("invalid_grant") || lower.includes("expired_token")) {
    return "The authorization code or device code expired. Please start sign-in again.";
  }

  if (
    lower.includes("couldn't save your login") ||
    lower.includes("couldn’t save your login") ||
    lower.includes("keychain")
  ) {
    return "macOS Keychain refused to store credentials. Unlock your login keychain or retry in Terminal / use an API key.";
  }

  if (
    lower.includes("raw mode is not supported") ||
    lower.includes("not a tty") ||
    lower.includes("requires an interactive terminal")
  ) {
    return "This CLI requires an interactive TTY terminal. Click 'Login via Terminal' to complete sign-in.";
  }

  if (exitCode !== null && exitCode !== 0) {
    const lastLine = cleaned
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .pop();
    return lastLine
      ? `CLI exited with code ${exitCode}: ${lastLine.slice(0, 200)}`
      : `CLI exited with code ${exitCode}.`;
  }

  return null;
}

export function isSafeLoopbackCallbackUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
    if (!isLoopback) {
      return null;
    }
    const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function forwardLoopbackOAuthCallback(
  rawUrl: string,
  timeoutMs = 6000,
): Promise<{ ok: boolean; status: number; message: string }> {
  const safeUrl = isSafeLoopbackCallbackUrl(rawUrl);
  if (!safeUrl) {
    return {
      ok: false,
      status: 400,
      message:
        "Callback URL must be a valid http://localhost:<port>/... or http://127.0.0.1:<port>/... redirect URL.",
    };
  }

  const client = safeUrl.protocol === "https:" ? https : http;
  return new Promise((resolve) => {
    const req = client.request(
      safeUrl,
      {
        method: "GET",
        timeout: timeoutMs,
        headers: {
          Accept: "text/html,application/xhtml+xml,application/json,*/*",
          "User-Agent": "SapBot-OAuth-Callback-Forwarder/1.0",
        },
      },
      (res) => {
        res.resume();
        const statusCode = res.statusCode ?? 200;
        const ok = statusCode >= 200 && statusCode < 400;
        resolve({
          ok,
          status: statusCode,
          message: ok
            ? `Forwarded OAuth callback to local listener on port ${safeUrl.port || 80} (HTTP ${statusCode}).`
            : `Local callback listener responded with HTTP ${statusCode}.`,
        });
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("Loopback callback request timed out"));
    });

    req.on("error", (err) => {
      resolve({
        ok: false,
        status: 502,
        message: `Could not reach local callback listener (${err.message}).`,
      });
    });

    req.end();
  });
}

export function parseAcpAuthMethods(initializeResult: unknown): ProviderAuthMethodInfo[] {
  if (!initializeResult || typeof initializeResult !== "object") {
    return [];
  }
  const rawMethods = (initializeResult as Record<string, unknown>).authMethods;
  if (!Array.isArray(rawMethods)) {
    return [];
  }

  const methods: ProviderAuthMethodInfo[] = [];
  for (const item of rawMethods) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id) continue;
    const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : id;
    const description =
      typeof obj.description === "string" && obj.description.trim() ? obj.description.trim() : null;
    const rawType = typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "";
    const type: ProviderAuthMethodInfo["type"] =
      rawType === "agent" || rawType === "terminal" || rawType === "env_var" ? rawType : "browser";
    methods.push({ id, name, description, type });
  }
  return methods;
}

export function extractAcpElicitationUrl(msg: Record<string, unknown>): {
  url: string;
  message: string | null;
  requestId: number | string | null;
} | null {
  const method = typeof msg.method === "string" ? msg.method : "";
  const isElicitationMethod =
    method === "elicitation/create" ||
    method === "session/elicitation" ||
    method === "auth/elicitation" ||
    method.endsWith("/elicitation");

  const params =
    msg.params && typeof msg.params === "object" ? (msg.params as Record<string, unknown>) : null;
  if (!params) return null;

  const candidateUrl =
    typeof params.url === "string"
      ? params.url.trim()
      : typeof params.authorizationUrl === "string"
        ? params.authorizationUrl.trim()
        : typeof params.verificationUri === "string"
          ? params.verificationUri.trim()
          : "";

  if (!isElicitationMethod && params.mode !== "url" && !candidateUrl) {
    return null;
  }

  if (!candidateUrl || !isLikelyOAuthOrVerificationUrl(candidateUrl)) {
    return null;
  }

  const message =
    typeof params.message === "string" && params.message.trim()
      ? params.message.trim()
      : typeof params.title === "string" && params.title.trim()
        ? params.title.trim()
        : null;
  const requestId = typeof msg.id === "number" || typeof msg.id === "string" ? msg.id : null;

  return {
    url: candidateUrl,
    message,
    requestId,
  };
}

interface BrowserCaptureShim {
  extraEnv: Record<string, string | undefined>;
  cleanup: () => void;
}

/**
 * Create a per-flow xdg-open / $BROWSER capture shim for Linux / headless environments.
 * Prevents CLI OAuth flows (Antigravity, Gemini, Cursor, Cline, Claude, Codex, etc.)
 * from spawning container Chromium under Xvfb, captures the OAuth URL for SapBot Desktop's
 * Mac loopback relay, and keeps the spawned browser hook alive until sign-in settles.
 */
function createBrowserCaptureShim(
  baseEnv: NodeJS.ProcessEnv,
  onCapturedUrl: (url: string) => void,
): BrowserCaptureShim | null {
  try {
    const shimDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-oauth-shim-"));
    const capturedFile = path.join(shimDir, "captured-url.txt");
    const releaseFile = path.join(shimDir, "release");
    const xdgOpenPath = path.join(shimDir, "xdg-open");
    const scriptBody = [
      "#!/bin/sh",
      'for arg in "$@"; do',
      '  case "$arg" in',
      "    http://*|https://*)",
      '      if [ -n "$SAPBOT_CAPTURED_URL_FILE" ]; then',
      '        printf \'%s\\n\' "$arg" > "$SAPBOT_CAPTURED_URL_FILE.tmp" && mv -f "$SAPBOT_CAPTURED_URL_FILE.tmp" "$SAPBOT_CAPTURED_URL_FILE"',
      "      fi",
      "      printf 'SapBot OAuth URL: %s\\n' \"$arg\" >&2",
      "      break",
      "      ;;",
      "  esac",
      "done",
      "i=0",
      'while [ -z "$SAPBOT_RELEASE_FILE" ] || [ ! -f "$SAPBOT_RELEASE_FILE" ]; do',
      '  [ "$i" -ge 720 ] && break',
      "  sleep 0.25",
      "  i=$((i + 1))",
      "done",
      "exit 0",
      "",
    ].join("\n");

    writeFileSync(xdgOpenPath, scriptBody, { encoding: "utf8", mode: 0o755 });
    chmodSync(xdgOpenPath, 0o755);
    for (const alias of ["sensible-browser", "x-www-browser", "wslview", "gio"]) {
      try {
        symlinkSync(xdgOpenPath, path.join(shimDir, alias));
      } catch {
        writeFileSync(path.join(shimDir, alias), scriptBody, { encoding: "utf8", mode: 0o755 });
      }
    }

    let lastSeenUrl = "";
    const pollTimer = setInterval(() => {
      try {
        if (!existsSync(capturedFile)) return;
        const captured = readFileSync(capturedFile, "utf8").trim();
        if (captured && captured !== lastSeenUrl) {
          lastSeenUrl = captured;
          onCapturedUrl(captured);
        }
      } catch {
        // Ignore transient read race before rename completes
      }
    }, 50);
    pollTimer.unref?.();

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(pollTimer);
      try {
        writeFileSync(releaseFile, "done\n", "utf8");
      } catch {
        // Ignore release signal write errors
      }
      try {
        rmSync(shimDir, { recursive: true, force: true });
      } catch {
        // Ignore temp shim cleanup errors
      }
    };

    const existingPath = baseEnv.PATH ?? "/usr/local/bin:/usr/bin:/bin";
    const extraEnv: Record<string, string | undefined> = {
      PATH: `${shimDir}${path.delimiter}${existingPath}`,
      BROWSER: xdgOpenPath,
      DISPLAY: baseEnv.DISPLAY?.trim() || ":0",
      SAPBOT_CAPTURED_URL_FILE: capturedFile,
      SAPBOT_RELEASE_FILE: releaseFile,
    };

    return { extraEnv, cleanup };
  } catch {
    return null;
  }
}

interface ActiveAuthFlowRecord {
  state: ProviderAuthFlowState;
  profileDir: string | null;
  executablePath: string | null;
  selectedAuthMethodId: string | null;
  baselineAccountKeys: Set<string>;
  child: ChildProcess | null;
  timeoutTimer: ReturnType<typeof setTimeout> | null;
  pollTimer: ReturnType<typeof setInterval> | null;
  verificationInFlight: boolean;
  browserOpenedUrl: string | null;
  cleanupShim?: () => void;
  onComplete?: () => void;
}

function accountKey(acc: DiscoveredCliAccount): string {
  return `${acc.providerId}::${path.resolve(acc.profileDir)}::${acc.email ?? ""}::${acc.label}`;
}

export class ProviderAuthFlowManager {
  readonly #flowsById = new Map<string, ActiveAuthFlowRecord>();
  readonly #latestFlowIdByProvider = new Map<string, string>();
  readonly #listeners = new Set<(flow: ProviderAuthFlowState) => void>();

  onStateChange(listener: (flow: ProviderAuthFlowState) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  getFlowState(providerIdOrFlowId: string): ProviderAuthFlowState | null {
    const direct = this.#flowsById.get(providerIdOrFlowId);
    if (direct) return direct.state;
    const mappedId = this.#latestFlowIdByProvider.get(providerIdOrFlowId);
    if (mappedId) {
      return this.#flowsById.get(mappedId)?.state ?? null;
    }
    return null;
  }

  listFlowStates(): ProviderAuthFlowState[] {
    const result: ProviderAuthFlowState[] = [];
    for (const [, flowId] of this.#latestFlowIdByProvider) {
      const rec = this.#flowsById.get(flowId);
      if (rec) {
        result.push(rec.state);
      }
    }
    return result;
  }

  dispose(): void {
    for (const rec of this.#flowsById.values()) {
      this.#cleanupProcessAndTimers(rec);
      if (
        rec.state.phase !== "succeeded" &&
        rec.state.phase !== "failed" &&
        rec.state.phase !== "cancelled"
      ) {
        this.#updateState(rec, {
          phase: "cancelled",
          message: "Sign-in flow cancelled during shutdown.",
        });
      }
    }
    this.#listeners.clear();
  }

  cancelFlow(providerIdOrFlowId: string): ProviderAuthFlowState | null {
    const rec = this.#resolveRecord(providerIdOrFlowId);
    if (!rec) return null;
    this.#cleanupProcessAndTimers(rec);
    if (rec.state.phase !== "succeeded" && rec.state.phase !== "failed" && rec.state.phase !== "cancelled") {
      this.#updateState(rec, {
        phase: "cancelled",
        message: "Sign-in flow cancelled.",
      });
    }
    return rec.state;
  }

  async startSignInFlow(
    providerId: string,
    mode: "browser" | "terminal" = "browser",
    options?: {
      profileDir?: string | null;
      authMethodId?: string;
      preferDeviceCode?: boolean;
      openBrowser?: boolean;
      useBrowserCaptureShim?: boolean;
      executablePathOverride?: string;
      onComplete?: () => void;
    },
  ): Promise<SignInProviderResult> {
    const descriptor = getProviderDescriptor(providerId);
    if (!descriptor) {
      return { ok: false, message: `Unknown provider: ${providerId}` };
    }

    // Cancel any existing running flow for this provider
    const prevFlowId = this.#latestFlowIdByProvider.get(providerId);
    if (prevFlowId) {
      const prevRec = this.#flowsById.get(prevFlowId);
      if (
        prevRec &&
        prevRec.state.phase !== "succeeded" &&
        prevRec.state.phase !== "failed" &&
        prevRec.state.phase !== "cancelled"
      ) {
        this.#cleanupProcessAndTimers(prevRec);
        this.#updateState(prevRec, {
          phase: "cancelled",
          message: "Replaced by a newer sign-in request.",
        });
      }
    }

    const now = new Date().toISOString();
    const flowId = `auth-${providerId}-${randomUUID().slice(0, 8)}`;
    const baselineAccounts = discoverSystemProviderAccounts({
      providerId: providerId as ProviderId,
      includeTelemetry: false,
    });
    const baselineAccountKeys = new Set(baselineAccounts.map(accountKey));

    const initialState: ProviderAuthFlowState = {
      flowId,
      providerId,
      mode,
      phase: "starting",
      message: `Starting ${descriptor.displayName} sign-in...`,
      authorizationUrl: null,
      verificationUri: null,
      userCode: null,
      loopbackPort: null,
      acceptsCallbackUrl: false,
      acceptsInput: false,
      inputPrompt: null,
      outputTail: "",
      authMethods: [],
      verifiedAccountEmail: null,
      verifiedAccountLabel: null,
      verifiedAccountPlan: null,
      browserOpenedOnHost: false,
      errorHint: null,
      startedAt: now,
      updatedAt: now,
    };

    const record: ActiveAuthFlowRecord = {
      state: initialState,
      profileDir: options?.profileDir ?? null,
      executablePath: null,
      selectedAuthMethodId: options?.authMethodId ?? null,
      baselineAccountKeys,
      child: null,
      timeoutTimer: null,
      pollTimer: null,
      verificationInFlight: false,
      browserOpenedUrl: null,
      onComplete: options?.onComplete,
    };

    this.#flowsById.set(flowId, record);
    this.#latestFlowIdByProvider.set(providerId, flowId);
    this.#pruneOldFlows();
    this.#emit(record.state);

    const caps = getProviderCapabilities(providerId);
    const binary = descriptor.cliBinary;
    const resolved =
      options?.executablePathOverride?.trim() || (binary ? await resolveExecutable(binary) : null);
    record.executablePath = resolved;
    const loginCmd = descriptor.loginCommand ?? (binary ? `${binary} login` : null);

    // Free-tier or API-key-only providers (e.g., opencode, pi, openai, anthropic) should never spawn an interactive TUI headless
    if (caps.authStrategy === "api-key" || caps.authStrategy === "local") {
      this.#updateState(record, {
        phase: "failed",
        message: `${descriptor.displayName} uses API keys or local server configuration rather than CLI OAuth.`,
      });
      return {
        ok: false,
        message: record.state.message,
        flow: record.state,
      };
    }

    if (caps.authStrategy === "free-or-key" && mode !== "terminal") {
      const msg =
        providerId === "opencode"
          ? "OpenCode free built-in models work without signing in. Optionally add an OPENCODE_API_KEY in the API Key tab."
          : `${descriptor.displayName} uses API keys or interactive setup (/login in Terminal). Configure an API key or run it in Terminal.`;
      this.#updateState(record, {
        phase: providerId === "opencode" ? "succeeded" : "failed",
        message: msg,
      });
      return {
        ok: providerId === "opencode",
        message: msg,
        flow: record.state,
      };
    }

    if (!loginCmd && descriptor.transport !== "acp") {
      this.#updateState(record, {
        phase: "failed",
        message: `${descriptor.displayName} uses API keys or local server configuration rather than CLI OAuth.`,
      });
      return {
        ok: false,
        message: record.state.message,
        flow: record.state,
      };
    }

    if (providerId === "codex" && options?.profileDir) {
      ensureCodexAuthOverlay(options.profileDir);
    }
    const procCfg = buildProviderRuntimeConfig(providerId, options?.profileDir);
    const quoteShellArg = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
    const envPrefix = Object.entries(procCfg.extraEnv)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0)
      .map(([key, val]) => `${key}=${quoteShellArg(val)}`)
      .join(" ");
    const acpArgSuffix =
      procCfg.extraAcpArgs.length > 0 ? ` ${procCfg.extraAcpArgs.map(quoteShellArg).join(" ")}` : "";

    if (!resolved && binary) {
      if (process.platform === "darwin" && descriptor.installCommand && loginCmd) {
        const cmd = envPrefix ? `${envPrefix} ${loginCmd}${acpArgSuffix}` : `${loginCmd}${acpArgSuffix}`;
        const termRes = await openMacTerminalCommand(
          `${descriptor.installCommand} && ${cmd}`,
          `Install & Sign In to ${descriptor.displayName}`,
        );
        this.#updateState(record, {
          phase: termRes.ok ? "waiting_input" : "failed",
          message: termRes.message,
        });
        if (termRes.ok) {
          this.#startAccountVerificationPolling(record, descriptor);
        }
        return { ...termRes, flow: record.state };
      }

      this.#updateState(record, {
        phase: "failed",
        message: `CLI "${binary}" is not installed yet. Click "Install CLI" first.`,
      });
      return {
        ok: false,
        message: record.state.message,
        flow: record.state,
      };
    }

    const baseCommandLine =
      resolved && binary && loginCmd?.startsWith(binary)
        ? `${quoteShellArg(resolved)}${loginCmd.slice(binary.length)}`
        : (loginCmd ?? "");
    const resolvedCommandLine = `${envPrefix ? `${envPrefix} ` : ""}${baseCommandLine}${acpArgSuffix}`;

    if (mode === "terminal") {
      const termRes = await openMacTerminalCommand(
        resolvedCommandLine,
        `Sign In to ${descriptor.displayName} (${descriptor.subscriptionLabel ?? descriptor.cliName})`,
      );
      this.#updateState(record, {
        phase: termRes.ok ? "waiting_input" : "failed",
        message: termRes.ok
          ? `Opened macOS Terminal for ${descriptor.displayName}. Complete login in Terminal; SapBot will automatically verify and sync your account.`
          : termRes.message,
      });
      if (termRes.ok) {
        this.#startAccountVerificationPolling(record, descriptor);
      }
      return {
        ok: termRes.ok,
        message: record.state.message,
        flow: record.state,
      };
    }

    // For ACP providers when native ACP auth is primary (gemini, mistral, cursor, cline, devin) or explicitly requested.
    // Antigravity's default browser OAuth routes through `antigravity acp --login` instead of ACP `authenticate`,
    // because ACP `authenticate` opens a host-local `127.0.0.1:<port>/onboarding` page that is unreachable from remote
    // browsers, whereas `acp --login` emits Google's public OAuth URL with `https://antigravity.google/oauth-callback`.
    const preferCliFallbackForDevice =
      Boolean(options?.preferDeviceCode) && (providerId === "cursor" || providerId === "cline");
    const preferAntigravityCliLogin = providerId === "antigravity" && !options?.authMethodId;
    if (
      descriptor.transport === "acp" &&
      resolved &&
      !preferCliFallbackForDevice &&
      !preferAntigravityCliLogin &&
      (options?.authMethodId || caps.authStrategy === "acp" || !descriptor.loginCommand)
    ) {
      return this.#runAcpProtocolAuthFlow(record, descriptor, resolved, procCfg, {
        ...options,
        preferredAuthMethodId:
          options?.authMethodId ??
          (process.platform !== "darwin" && caps.acpHeadlessAuthMethod
            ? caps.acpHeadlessAuthMethod
            : caps.acpPrimaryAuthMethod) ??
          undefined,
      });
    }

    // Determine CLI arguments for in-app piped sign-in flow.
    // Codex defaults to standard browser OAuth (`codex login`) across platforms so Desktop loopback relay works seamlessly;
    // `--device-auth` / `--login` are opt-in backups via `options.preferDeviceCode`.
    const headlessPlatform = process.platform !== "darwin";
    const directArgsByProvider: Partial<Record<ProviderId, string[]>> = {
      claude: ["auth", "login", "--claudeai"],
      codex: options?.preferDeviceCode ? ["login", "--device-auth"] : ["login"],
      grok: ["--no-auto-update", "login"],
      cursor: ["login"],
      copilot: options?.preferDeviceCode || headlessPlatform ? ["login", "--device-code"] : ["login"],
      kimi: ["login"],
      devin: ["auth", "login"],
      antigravity: ["acp", "--login"],
      gemini: ["--experimental-acp"],
      hermes:
        options?.preferDeviceCode || headlessPlatform
          ? ["auth", "add", "nous", "--type", "oauth", "--no-browser"]
          : ["auth", "add", "nous", "--type", "oauth"],
    };

    const parsedTokens = loginCmd?.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((t) => t.replace(/^"|"$/g, "")) ?? [];
    const fallbackArgs =
      parsedTokens.length > 1 && binary && parsedTokens[0] === binary ? parsedTokens.slice(1) : ["login"];
    const cliArgs = [
      ...(directArgsByProvider[providerId as ProviderId] ?? fallbackArgs),
      ...procCfg.extraAcpArgs,
    ];

    if (!resolved) {
      this.#updateState(record, {
        phase: "failed",
        message: `Executable for ${descriptor.displayName} could not be resolved.`,
      });
      return { ok: false, message: record.state.message, flow: record.state };
    }

    return this.#runPipedCliAuthFlow(record, descriptor, resolved, cliArgs, procCfg, options);
  }

  async submitCallbackOrCode(
    providerIdOrFlowId: string,
    callbackUrlOrCode: string,
  ): Promise<SignInProviderResult> {
    const rec = this.#resolveRecord(providerIdOrFlowId);
    const trimmed = callbackUrlOrCode.trim();
    if (!trimmed) {
      return {
        ok: false,
        message: "Callback URL or authorization code cannot be empty.",
        flow: rec?.state,
      };
    }

    const loopbackUrl = isSafeLoopbackCallbackUrl(trimmed);
    if (loopbackUrl) {
      const forwarded = await forwardLoopbackOAuthCallback(trimmed);
      if (rec) {
        if (rec.child?.stdin && !rec.child.stdin.destroyed && rec.child.stdin.writable) {
          try {
            rec.child.stdin.write(`${trimmed}\n`);
          } catch {
            // Ignore stdin write error if process only uses HTTP listener
          }
        }
        this.#updateState(rec, {
          phase: forwarded.ok ? "verifying" : rec.state.phase,
          message: forwarded.message,
          errorHint: forwarded.ok ? null : forwarded.message,
        });
        if (forwarded.ok) {
          const descriptor = getProviderDescriptor(rec.state.providerId);
          if (descriptor) {
            await this.#verifyAndCompleteAccount(rec, descriptor, 1200);
          }
        }
      }
      return {
        ok: forwarded.ok,
        message: rec ? rec.state.message : forwarded.message,
        flow: rec?.state,
      };
    }

    // Otherwise treat as authorization code / token input written to child stdin
    if (!rec) {
      return {
        ok: false,
        message: "No active sign-in flow found for this provider. Start Sign In first.",
      };
    }

    if (rec.child?.stdin && !rec.child.stdin.destroyed && rec.child.stdin.writable) {
      try {
        rec.child.stdin.write(`${trimmed}\n`);
        this.#updateState(rec, {
          phase: "verifying",
          message: "Submitted authorization code to CLI. Verifying account...",
          errorHint: null,
        });
        const descriptor = getProviderDescriptor(rec.state.providerId);
        if (descriptor) {
          await this.#verifyAndCompleteAccount(rec, descriptor, 1500);
        }
        return {
          ok: true,
          message: rec.state.message,
          flow: rec.state,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to write code to CLI process";
        return {
          ok: false,
          message: msg,
          flow: rec.state,
        };
      }
    }

    return {
      ok: false,
      message:
        "If pasting a redirect URL, make sure it starts with http://localhost:<port>/... or http://127.0.0.1:<port>/...",
      flow: rec.state,
    };
  }

  #buildAuthChildEnv(
    record: ActiveAuthFlowRecord,
    descriptor: ProviderDescriptor,
    extraEnv: Record<string, string | undefined>,
    options?: { openBrowser?: boolean; useBrowserCaptureShim?: boolean; isAcp?: boolean },
  ): NodeJS.ProcessEnv {
    const baseEnv = buildAugmentedEnv({
      ...extraEnv,
      ...(descriptor.id === "grok" ? { GROK_OAUTH2_REFERRER: "sapbot" } : {}),
      ...(descriptor.id === "cursor" && !options?.isAcp ? { NO_OPEN_BROWSER: "1" } : {}),
      ...(descriptor.id === "antigravity" && process.platform !== "darwin"
        ? { WSL_DISTRO_NAME: "SapBot" }
        : {}),
      ...(descriptor.id === "cline"
        ? { CLINE_SESSION_BACKEND_MODE: "local", CLINE_NO_AUTO_UPDATE: "1" }
        : {}),
    });

    const shouldShimBrowser =
      typeof options?.useBrowserCaptureShim === "boolean"
        ? options.useBrowserCaptureShim
        : process.platform !== "darwin" || options?.openBrowser === false;

    if (!shouldShimBrowser) {
      return baseEnv;
    }

    const shim = createBrowserCaptureShim(baseEnv, (capturedUrl) => {
      this.#applyParsedAuthSignals(record, descriptor, capturedUrl, {
        openBrowser: options?.openBrowser,
        preserveOutputTail: true,
      });
    });
    if (!shim) {
      return baseEnv;
    }

    record.cleanupShim = shim.cleanup;
    return {
      ...baseEnv,
      ...shim.extraEnv,
    };
  }

  #applyParsedAuthSignals(
    record: ActiveAuthFlowRecord,
    descriptor: ProviderDescriptor,
    rawOutput: string,
    options?: { openBrowser?: boolean; preserveOutputTail?: boolean },
  ): void {
    const signals = parseAuthOutputSignals(rawOutput);
    const cleanTail = stripAnsiControlSequences(rawOutput).trim().slice(-1200);
    const hasSignal = Boolean(signals.authorizationUrl || signals.userCode || signals.acceptsInput);
    if (!hasSignal && options?.preserveOutputTail) {
      return;
    }

    const nextPhase =
      record.state.phase === "succeeded" ||
      record.state.phase === "failed" ||
      record.state.phase === "cancelled"
        ? record.state.phase
        : signals.userCode
          ? "waiting_device_code"
          : signals.authorizationUrl
            ? "waiting_browser"
            : signals.acceptsInput
              ? "waiting_input"
              : "waiting_browser";

    const nextMessage = signals.userCode
      ? `Enter code ${signals.userCode} in your browser${signals.verificationUri ? ` (${signals.verificationUri})` : ""} to connect ${descriptor.displayName}.`
      : signals.authorizationUrl
        ? signals.acceptsInput && !signals.acceptsCallbackUrl
          ? `Complete ${descriptor.displayName} sign-in in your browser, then paste the authorization code or callback URL below.`
          : `Complete ${descriptor.displayName} sign-in in your browser. If redirected to localhost on another browser, paste the callback URL below.`
        : record.state.message || `Waiting for ${descriptor.displayName} browser sign-in...`;

    let openedOnHost = record.state.browserOpenedOnHost ?? false;
    const urlToOpen = signals.verificationUri ?? signals.authorizationUrl;
    if (
      urlToOpen &&
      record.browserOpenedUrl !== urlToOpen &&
      options?.openBrowser !== false &&
      process.platform === "darwin" &&
      process.env.NODE_ENV !== "test" &&
      process.env.SAPBOT_HEADLESS_SMOKE !== "1"
    ) {
      record.browserOpenedUrl = urlToOpen;
      openedOnHost = true;
      execFile("/usr/bin/open", [urlToOpen], () => {
        // Best-effort browser launch
      });
    }

    this.#updateState(record, {
      phase: nextPhase,
      message: nextMessage,
      authorizationUrl: signals.authorizationUrl ?? record.state.authorizationUrl,
      verificationUri: signals.verificationUri ?? record.state.verificationUri,
      userCode: signals.userCode ?? record.state.userCode,
      loopbackPort: signals.loopbackPort ?? record.state.loopbackPort,
      acceptsCallbackUrl: signals.acceptsCallbackUrl || record.state.acceptsCallbackUrl,
      acceptsInput: signals.acceptsInput || record.state.acceptsInput,
      inputPrompt: signals.inputPrompt ?? record.state.inputPrompt,
      browserOpenedOnHost: openedOnHost,
      outputTail: options?.preserveOutputTail ? record.state.outputTail || cleanTail : cleanTail,
    });
  }

  async #waitForInitialFlowSignal(record: ActiveAuthFlowRecord, timeoutMs = 1500): Promise<void> {
    if (
      record.state.authorizationUrl ||
      record.state.userCode ||
      record.state.phase === "succeeded" ||
      record.state.phase === "failed"
    ) {
      return;
    }

    await new Promise<void>((resolveEarly) => {
      let settled = false;
      let unsub: () => void = () => {};
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        unsub();
        resolveEarly();
      }, timeoutMs);
      timer.unref?.();
      unsub = this.onStateChange((updated) => {
        if (
          !settled &&
          updated.flowId === record.state.flowId &&
          (updated.authorizationUrl ||
            updated.userCode ||
            updated.phase === "succeeded" ||
            updated.phase === "failed")
        ) {
          settled = true;
          clearTimeout(timer);
          unsub();
          resolveEarly();
        }
      });
    });
  }

  async #runPipedCliAuthFlow(
    record: ActiveAuthFlowRecord,
    descriptor: ProviderDescriptor,
    executablePath: string,
    cliArgs: string[],
    procCfg: ReturnType<typeof buildProviderRuntimeConfig>,
    options?: { openBrowser?: boolean; useBrowserCaptureShim?: boolean },
  ): Promise<SignInProviderResult> {
    try {
      const child = spawn(executablePath, cliArgs, {
        env: this.#buildAuthChildEnv(record, descriptor, procCfg.extraEnv, {
          openBrowser: options?.openBrowser,
          useBrowserCaptureShim: options?.useBrowserCaptureShim,
        }),
        stdio: ["pipe", "pipe", "pipe"],
      });
      record.child = child;
      child.stdin?.on("error", () => {
        // Ignore EPIPE on early exit
      });
      child.on("error", (err) => {
        if (record.state.phase === "succeeded" || record.state.phase === "cancelled") {
          this.#cleanupProcessAndTimers(record);
          return;
        }
        this.#cleanupProcessAndTimers(record);
        this.#updateState(record, {
          phase: "failed",
          message: err.message,
        });
      });

      let rawCombinedOutput = "";
      const handleChunk = (chunk: Buffer) => {
        rawCombinedOutput = (rawCombinedOutput + chunk.toString("utf8")).slice(-16_384);
        this.#applyParsedAuthSignals(record, descriptor, rawCombinedOutput, {
          openBrowser: options?.openBrowser,
        });
      };

      child.stdout?.on("data", handleChunk);
      child.stderr?.on("data", handleChunk);

      this.#startAccountVerificationPolling(record, descriptor);

      record.timeoutTimer = setTimeout(() => {
        if (
          record.state.phase !== "succeeded" &&
          record.state.phase !== "failed" &&
          record.state.phase !== "cancelled"
        ) {
          const hint = diagnoseAuthFailure(rawCombinedOutput, null, true);
          this.#cleanupProcessAndTimers(record);
          this.#updateState(record, {
            phase: "failed",
            message: `Sign-in timed out for ${descriptor.displayName}.`,
            errorHint: hint,
          });
        }
      }, 180_000);
      record.timeoutTimer.unref?.();

      child.once("exit", (code) => {
        void (async () => {
          if (record.state.phase === "succeeded" || record.state.phase === "cancelled") {
            this.#cleanupProcessAndTimers(record);
            return;
          }
          if (code === 0) {
            this.#updateState(record, {
              phase: "verifying",
              message: `Verifying ${descriptor.displayName} account credentials...`,
            });
            await this.#verifyWithBoundedRetries(record, descriptor, { cliExitedZero: true });
            this.#cleanupProcessAndTimers(record);
            return;
          }

          // Check if account actually succeeded despite non-zero exit (some CLIs save creds right before exiting non-zero)
          const verified = await this.#verifyAndCompleteAccount(record, descriptor, 100, false, {
            allowLiveProbe: true,
          });
          if (verified) {
            this.#cleanupProcessAndTimers(record);
            return;
          }

          const hint = diagnoseAuthFailure(rawCombinedOutput, code, false);
          this.#cleanupProcessAndTimers(record);
          this.#updateState(record, {
            phase: "failed",
            message: hint ?? `${descriptor.displayName} sign-in exited with code ${code ?? "unknown"}.`,
            errorHint: hint,
          });
        })();
      });

      await this.#waitForInitialFlowSignal(record, 4000);

      if (record.state.phase === "starting") {
        this.#updateState(record, {
          phase: "waiting_browser",
          acceptsCallbackUrl: true,
          acceptsInput: true,
          inputPrompt: "Complete login in your browser, or paste the localhost callback URL / auth code here",
          message: `Complete ${descriptor.displayName} sign-in in your browser.`,
        });
      }

      return {
        ok: record.state.phase !== "failed",
        message: record.state.message,
        flow: record.state,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to start ${descriptor.displayName} login`;
      this.#cleanupProcessAndTimers(record);
      this.#updateState(record, {
        phase: "failed",
        message: msg,
      });
      return {
        ok: false,
        message: msg,
        flow: record.state,
      };
    }
  }

  async #runAcpProtocolAuthFlow(
    record: ActiveAuthFlowRecord,
    descriptor: ProviderDescriptor,
    executablePath: string,
    procCfg: ReturnType<typeof buildProviderRuntimeConfig>,
    options?: {
      authMethodId?: string;
      preferredAuthMethodId?: string;
      openBrowser?: boolean;
      useBrowserCaptureShim?: boolean;
    },
  ): Promise<SignInProviderResult> {
    const args = [...descriptor.acpArgs, ...procCfg.extraAcpArgs];
    const child = spawn(executablePath, args, {
      env: this.#buildAuthChildEnv(record, descriptor, procCfg.extraEnv, {
        openBrowser: options?.openBrowser,
        useBrowserCaptureShim: options?.useBrowserCaptureShim,
        isAcp: true,
      }),
      stdio: ["pipe", "pipe", "pipe"],
    });
    record.child = child;
    child.stdin?.on("error", () => {
      // Ignore EPIPE
    });

    let stdoutBuffer = "";
    let stderrTail = "";
    let nextId = 1;
    const pending = new Map<number, { resolve: (res: unknown) => void; reject: (err: Error) => void }>();

    const rejectAllPending = (err: Error) => {
      for (const [, waiter] of pending) {
        waiter.reject(err);
      }
      pending.clear();
    };

    child.on("error", (err) => {
      rejectAllPending(err);
      if (record.state.phase !== "succeeded" && record.state.phase !== "cancelled") {
        this.#cleanupProcessAndTimers(record);
        this.#updateState(record, {
          phase: "failed",
          message: err.message,
        });
      }
    });

    child.on("exit", (code) => {
      rejectAllPending(
        new Error(stderrTail.trim() || `ACP auth process exited with code ${String(code ?? "unknown")}`),
      );
    });

    const writeRpc = (payload: Record<string, unknown>) => {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
        try {
          child.stdin.write(`${JSON.stringify(payload)}\n`);
        } catch {
          // Ignore write errors
        }
      }
    };

    const callRpc = (
      method: string,
      params: Record<string, unknown>,
      timeoutMs?: number,
    ): Promise<unknown> => {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        if (timeoutMs) {
          timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`ACP ${method} timed out after ${timeoutMs}ms`));
          }, timeoutMs);
          timer.unref?.();
        }
        pending.set(id, {
          resolve: (res) => {
            if (timer) clearTimeout(timer);
            resolve(res);
          },
          reject: (err) => {
            if (timer) clearTimeout(timer);
            reject(err);
          },
        });
        writeRpc({ jsonrpc: "2.0", id, method, params });
      });
    };

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-16_384);
      this.#applyParsedAuthSignals(record, descriptor, stderrTail, {
        openBrowser: options?.openBrowser,
      });
    });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      let idx = stdoutBuffer.indexOf("\n");
      while (idx !== -1) {
        const line = stdoutBuffer.slice(0, idx).trim();
        stdoutBuffer = stdoutBuffer.slice(idx + 1);
        idx = stdoutBuffer.indexOf("\n");
        if (!line) continue;
        const msg = safeJsonParse(line);
        if (!msg) continue;

        if (typeof msg.id === "number" && !("method" in msg)) {
          const waiter = pending.get(msg.id);
          if (waiter) {
            pending.delete(msg.id);
            if (msg.error && typeof msg.error === "object") {
              waiter.reject(new Error(String((msg.error as Record<string, unknown>).message ?? "ACP error")));
            } else {
              waiter.resolve(msg.result);
            }
          }
          continue;
        }

        const elicitation = extractAcpElicitationUrl(msg);
        if (elicitation) {
          const redirectInfo = extractLoopbackRedirectInfo(elicitation.url, elicitation.url);
          let openedOnHost = record.state.browserOpenedOnHost ?? false;
          if (
            record.browserOpenedUrl !== elicitation.url &&
            options?.openBrowser !== false &&
            process.platform === "darwin" &&
            process.env.NODE_ENV !== "test" &&
            process.env.SAPBOT_HEADLESS_SMOKE !== "1"
          ) {
            record.browserOpenedUrl = elicitation.url;
            openedOnHost = true;
            execFile("/usr/bin/open", [elicitation.url], () => {});
          }
          this.#updateState(record, {
            phase: "waiting_browser",
            authorizationUrl: elicitation.url,
            loopbackPort: redirectInfo.loopbackPort ?? record.state.loopbackPort,
            acceptsCallbackUrl: redirectInfo.acceptsCallbackUrl,
            acceptsInput: true,
            browserOpenedOnHost: openedOnHost,
            message:
              elicitation.message ?? `Complete ${descriptor.displayName} authentication in your browser.`,
          });
          if (elicitation.requestId !== null) {
            writeRpc({
              jsonrpc: "2.0",
              id: elicitation.requestId,
              result: { action: "accept" },
            });
          }
        }
      }
    });

    try {
      const initResult = await callRpc(
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
            elicitation: { url: {} },
          },
          clientInfo: { name: "SapBot", version: "0.2.0" },
        },
        15_000,
      );

      const authMethods = parseAcpAuthMethods(initResult);
      const preferredMethod = options?.preferredAuthMethodId
        ? authMethods.find((m) => m.id === options.preferredAuthMethodId)?.id
        : undefined;
      const chosenMethodId =
        options?.authMethodId ??
        preferredMethod ??
        authMethods.find((m) => m.type === "agent" || m.type === "browser")?.id ??
        authMethods[0]?.id;

      this.#updateState(record, {
        authMethods,
        phase: "waiting_browser",
        acceptsCallbackUrl: true,
        message: `Authenticating ${descriptor.displayName} via ACP${chosenMethodId ? ` (${chosenMethodId})` : ""}...`,
      });

      if (chosenMethodId) {
        record.selectedAuthMethodId = chosenMethodId;
        record.timeoutTimer = setTimeout(() => {
          if (
            record.state.phase !== "succeeded" &&
            record.state.phase !== "failed" &&
            record.state.phase !== "cancelled"
          ) {
            this.#cleanupProcessAndTimers(record);
            this.#updateState(record, {
              phase: "failed",
              message: `ACP sign-in timed out for ${descriptor.displayName}.`,
              errorHint: diagnoseAuthFailure(stderrTail, null, true),
            });
          }
        }, 180_000);
        record.timeoutTimer.unref?.();

        const runAuthenticateSequence = async () => {
          if (chosenMethodId === "browser-auth-delegated") {
            const startRes = (await callRpc("authenticate", {
              methodId: chosenMethodId,
              _meta: { action: "start" },
            })) as Record<string, unknown> | undefined;
            const meta =
              startRes?._meta && typeof startRes._meta === "object"
                ? (startRes._meta as Record<string, unknown>)
                : startRes;
            const signInUrl =
              typeof meta?.signInUrl === "string"
                ? meta.signInUrl.trim()
                : typeof meta?.url === "string"
                  ? meta.url.trim()
                  : "";
            const attemptId = typeof meta?.attemptId === "string" ? meta.attemptId : "";
            if (!signInUrl || !attemptId) {
              throw new Error(`${descriptor.displayName} delegated sign-in did not return an auth link.`);
            }
            this.#applyParsedAuthSignals(record, descriptor, signInUrl, {
              openBrowser: options?.openBrowser,
              preserveOutputTail: true,
            });
            await callRpc("authenticate", {
              methodId: chosenMethodId,
              _meta: { action: "complete", attemptId },
            });
            return;
          }

          await callRpc("authenticate", { methodId: chosenMethodId });
        };

        void runAuthenticateSequence()
          .then(async () => {
            if (record.state.phase === "succeeded" || record.state.phase === "cancelled") {
              this.#cleanupProcessAndTimers(record);
              return;
            }
            this.#updateState(record, {
              phase: "verifying",
              message: `Verifying ${descriptor.displayName} ACP session...`,
            });
            let sessionVerified = false;
            let sessionAuthFailure: string | null = null;
            try {
              const sessionRes = (await callRpc(
                "session/new",
                { cwd: os.homedir(), mcpServers: [] },
                12_000,
              )) as Record<string, unknown> | undefined;
              sessionVerified = true;
              if (typeof sessionRes?.sessionId === "string" && sessionRes.sessionId) {
                void callRpc("session/delete", { sessionId: sessionRes.sessionId }).catch(() => {});
              }
            } catch (sessErr) {
              if (isAcpAuthFailureError(sessErr)) {
                sessionAuthFailure =
                  sessErr instanceof Error ? sessErr.message : "ACP session rejected authentication.";
              } else {
                // Some ACP runtimes authenticate cleanly even when temp cwd session/new returns non-auth error
                sessionVerified = true;
              }
            }

            if (sessionAuthFailure) {
              this.#cleanupProcessAndTimers(record);
              this.#updateState(record, {
                phase: "failed",
                message: sessionAuthFailure,
                errorHint: diagnoseAuthFailure(`${stderrTail}\n${sessionAuthFailure}`, null, false),
              });
              return;
            }

            await this.#verifyWithBoundedRetries(record, descriptor, {
              protocolVerified: sessionVerified,
              authMethodId: chosenMethodId,
            });
            this.#cleanupProcessAndTimers(record);
          })
          .catch((err) => {
            if (record.state.phase === "succeeded" || record.state.phase === "cancelled") {
              this.#cleanupProcessAndTimers(record);
              return;
            }
            const hint = diagnoseAuthFailure(
              `${stderrTail}\n${err instanceof Error ? err.message : ""}`,
              null,
              false,
            );
            this.#cleanupProcessAndTimers(record);
            this.#updateState(record, {
              phase: "failed",
              message: hint ?? (err instanceof Error ? err.message : "ACP authentication failed"),
              errorHint: hint,
            });
          });

        // Give ACP authenticate a brief window to emit elicitation or trigger our browser capture shim
        await this.#waitForInitialFlowSignal(record, 4000);
      } else {
        this.#startAccountVerificationPolling(record, descriptor);
        this.#updateState(record, {
          phase: "waiting_input",
          acceptsInput: true,
          message:
            authMethods.length === 0
              ? `${descriptor.displayName} did not advertise ACP auth methods. Complete login via Terminal or configure credentials.`
              : `Select an authentication method for ${descriptor.displayName} to continue.`,
        });
      }

      return {
        ok: record.state.phase !== "failed",
        message: record.state.message,
        flow: record.state,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "ACP initialization failed";
      this.#cleanupProcessAndTimers(record);
      this.#updateState(record, {
        phase: "failed",
        message: msg,
      });
      return {
        ok: false,
        message: msg,
        flow: record.state,
      };
    }
  }

  async #verifyWithBoundedRetries(
    record: ActiveAuthFlowRecord,
    descriptor: ProviderDescriptor,
    verifyOptions?: { protocolVerified?: boolean; cliExitedZero?: boolean; authMethodId?: string },
  ): Promise<boolean> {
    const delays = [300, 600, 1000, 1500];
    for (let i = 0; i < delays.length; i += 1) {
      if (
        record.state.phase === "succeeded" ||
        record.state.phase === "cancelled" ||
        record.state.phase === "failed"
      ) {
        return record.state.phase === "succeeded";
      }
      const isLast = i === delays.length - 1;
      const ok = await this.#verifyAndCompleteAccount(record, descriptor, delays[i], isLast, {
        protocolVerified: verifyOptions?.protocolVerified,
        allowLiveProbe: isLast && Boolean(verifyOptions?.cliExitedZero || verifyOptions?.protocolVerified),
        authMethodId: verifyOptions?.authMethodId,
      });
      if (ok) return true;
    }
    return false;
  }

  #startAccountVerificationPolling(record: ActiveAuthFlowRecord, descriptor: ProviderDescriptor): void {
    if (record.pollTimer) {
      clearInterval(record.pollTimer);
    }
    record.pollTimer = setInterval(() => {
      if (record.verificationInFlight) return;
      record.verificationInFlight = true;
      void this.#verifyAndCompleteAccount(record, descriptor, 0, false)
        .catch(() => false)
        .finally(() => {
          record.verificationInFlight = false;
        });
    }, 2000);
    record.pollTimer.unref?.();
  }

  async #verifyAndCompleteAccount(
    record: ActiveAuthFlowRecord,
    descriptor: ProviderDescriptor,
    delayMs = 0,
    markFailedIfMissing = false,
    options?: { protocolVerified?: boolean; allowLiveProbe?: boolean; authMethodId?: string },
  ): Promise<boolean> {
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }

    const resolvedProfile =
      record.profileDir?.trim() ||
      defaultCliProfileDir(descriptor.id) ||
      path.join(os.homedir(), `.${descriptor.id}`);

    const discovered = discoverSystemProviderAccounts({
      providerId: descriptor.id,
      includeTelemetry: false,
    });

    const targetProfileNorm = path.resolve(resolvedProfile);
    let newlyDiscovered =
      discovered.find((acc) => !record.baselineAccountKeys.has(accountKey(acc))) ??
      (record.profileDir
        ? discovered.find((acc) => path.resolve(acc.profileDir) === targetProfileNorm)
        : discovered[0]);

    if (!newlyDiscovered) {
      const directIdentity = extractAccountIdentityFromDir(descriptor.id, targetProfileNorm);
      if (directIdentity.signedIn) {
        newlyDiscovered = {
          providerId: descriptor.id,
          label: directIdentity.defaultLabel,
          email: directIdentity.email,
          plan: directIdentity.plan,
          profileDir: targetProfileNorm,
          source: record.profileDir ? "sapbot" : "cli-default",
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
    }

    let confirmedEmail: string | null = newlyDiscovered?.email ?? null;
    let confirmedPlan: string | null = newlyDiscovered?.plan ?? null;
    let confirmedLabel: string | null = newlyDiscovered?.label ?? null;
    let confirmedViaProtocol = false;

    if (!newlyDiscovered && options?.allowLiveProbe && record.executablePath) {
      try {
        const probeRes = await probeProviderAuthStatus(descriptor, record.executablePath, {
          profileDir: record.profileDir,
          timeoutMs: 6500,
        });
        if (probeRes.signedIn) {
          confirmedViaProtocol = true;
          confirmedEmail = probeRes.email;
          confirmedPlan = probeRes.plan ?? descriptor.subscriptionLabel ?? descriptor.id;
          confirmedLabel = probeRes.email ?? descriptor.displayName;
        }
      } catch {
        // Non-fatal probe error
      }
    }

    if (!newlyDiscovered && !confirmedViaProtocol && options?.protocolVerified) {
      confirmedViaProtocol = true;
      confirmedPlan = options.authMethodId ?? descriptor.subscriptionLabel ?? descriptor.id;
      confirmedLabel = descriptor.displayName;
    }

    if (
      (newlyDiscovered &&
        (!record.baselineAccountKeys.has(accountKey(newlyDiscovered)) ||
          record.state.phase === "verifying")) ||
      confirmedViaProtocol
    ) {
      recordConfirmedProviderAuth({
        providerId: descriptor.id,
        profileDir: targetProfileNorm,
        authMethodId: options?.authMethodId ?? record.selectedAuthMethodId ?? null,
        email: confirmedEmail,
        plan: confirmedPlan,
        label: confirmedLabel,
      });
      try {
        record.onComplete?.();
      } catch {
        // Ignore onComplete callback errors
      }
      this.#cleanupProcessAndTimers(record);
      const displayIdentity = confirmedEmail ?? confirmedLabel ?? descriptor.displayName;
      this.#updateState(record, {
        phase: "succeeded",
        verifiedAccountEmail: confirmedEmail,
        verifiedAccountLabel: confirmedLabel,
        verifiedAccountPlan: confirmedPlan,
        errorHint: null,
        message: `Connected ${descriptor.displayName} account: ${displayIdentity}${confirmedPlan ? ` (${confirmedPlan})` : ""}.`,
      });
      return true;
    }

    if (markFailedIfMissing && record.state.phase === "verifying") {
      this.#cleanupProcessAndTimers(record);
      this.#updateState(record, {
        phase: "failed",
        message: `${descriptor.displayName} sign-in completed without saving recognizable credentials.`,
        errorHint: "Retry sign-in or paste your API key / callback URL manually.",
      });
      return false;
    }

    return false;
  }

  #resolveRecord(providerIdOrFlowId: string): ActiveAuthFlowRecord | null {
    const direct = this.#flowsById.get(providerIdOrFlowId);
    if (direct) return direct;
    const flowId = this.#latestFlowIdByProvider.get(providerIdOrFlowId);
    return flowId ? (this.#flowsById.get(flowId) ?? null) : null;
  }

  #pruneOldFlows(): void {
    if (this.#flowsById.size <= 50) return;
    const latestIds = new Set(this.#latestFlowIdByProvider.values());
    for (const [id, rec] of this.#flowsById.entries()) {
      if (this.#flowsById.size <= 50) break;
      if (latestIds.has(id)) continue;
      if (
        rec.state.phase === "succeeded" ||
        rec.state.phase === "failed" ||
        rec.state.phase === "cancelled"
      ) {
        this.#flowsById.delete(id);
      }
    }
  }

  #cleanupProcessAndTimers(record: ActiveAuthFlowRecord): void {
    if (record.timeoutTimer) {
      clearTimeout(record.timeoutTimer);
      record.timeoutTimer = null;
    }
    if (record.pollTimer) {
      clearInterval(record.pollTimer);
      record.pollTimer = null;
    }
    if (record.child && record.child.exitCode === null && !record.child.killed) {
      try {
        record.child.kill("SIGTERM");
      } catch {
        // Ignore kill error
      }
    }
    record.child = null;
    if (record.cleanupShim) {
      try {
        record.cleanupShim();
      } catch {
        // Ignore shim cleanup error
      }
      record.cleanupShim = undefined;
    }
  }

  #updateState(
    record: ActiveAuthFlowRecord,
    patch: Partial<Omit<ProviderAuthFlowState, "flowId" | "providerId" | "startedAt">>,
  ): void {
    record.state = {
      ...record.state,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.#emit(record.state);
  }

  #emit(state: ProviderAuthFlowState): void {
    for (const listener of this.#listeners) {
      try {
        listener(state);
      } catch {
        // Ignore listener errors
      }
    }
  }
}

export const defaultProviderAuthFlowManager = new ProviderAuthFlowManager();
