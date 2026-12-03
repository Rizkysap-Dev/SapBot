import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ProviderDescriptor } from "@sapbot/contracts";
import { buildProviderRuntimeConfig, defaultCliProfileDir } from "./account-discovery.js";
import { buildAugmentedEnv } from "./cli-discovery.js";
import { safeJsonParse } from "./driver.js";
import { readClaudeKeychainIdentity, readCursorKeychainIdentity } from "./keychain-helper.js";
import { fetchProviderEndpoint } from "./provider-http.js";

const execFileAsync = promisify(execFile);

export interface LiveProviderAuthProbeResult {
  signedIn: boolean;
  email: string | null;
  plan: string | null;
  detail: string | null;
  authRequired: boolean;
}

const ACP_AUTH_ERROR_RE =
  /\b(?:auth(?:enticat(?:e|ed|es|ing|ion)|_?required)?|unauthenticated|unauthorized|credentials?|log(?:[\s-]+)?in|sign(?:[\s-]+)?in)\b/i;

/** Determine whether an ACP JSON-RPC error or stderr text specifically signals missing authentication. */
export function isAcpAuthFailureError(err: unknown, code?: number | null): boolean {
  if (code === -32000) return true;
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (rec.code === -32000) return true;
    const data = rec.data && typeof rec.data === "object" ? (rec.data as Record<string, unknown>) : null;
    if (data && typeof data.details === "string" && ACP_AUTH_ERROR_RE.test(data.details)) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return ACP_AUTH_ERROR_RE.test(msg);
}

/** Validate a Cursor API key directly against Cursor's exchange endpoint. */
export async function probeCursorApiKey(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5000,
): Promise<{ valid: boolean; email: string | null; detail: string | null }> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return { valid: false, email: null, detail: "Missing Cursor API key." };
  }
  try {
    const res = await fetchProviderEndpoint(
      "https://api2.cursor.sh/auth/exchange_user_api_key",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${trimmed}`,
          "Content-Type": "application/json",
        },
        body: "{}",
        signal: AbortSignal.timeout(timeoutMs),
      },
      fetchImpl,
    );
    if (res.status === 401 || res.status === 403) {
      return { valid: false, email: null, detail: `Cursor rejected API key (HTTP ${res.status}).` };
    }
    if (!res.ok) {
      return { valid: false, email: null, detail: `Cursor API check returned HTTP ${res.status}.` };
    }
    const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const email = typeof payload?.email === "string" && payload.email.trim() ? payload.email.trim() : null;
    return { valid: true, email, detail: "Cursor API key verified." };
  } catch (err) {
    return {
      valid: false,
      email: null,
      detail: err instanceof Error ? err.message : "Failed to reach Cursor API.",
    };
  }
}

async function probeClaudeCliAuth(
  executablePath: string,
  profileDir: string,
  extraEnv: Record<string, string | undefined>,
  timeoutMs: number,
): Promise<LiveProviderAuthProbeResult> {
  const keychain = readClaudeKeychainIdentity(profileDir);
  if (keychain.signedIn) {
    return {
      signedIn: true,
      email: keychain.email,
      plan: keychain.plan,
      detail: "Authenticated via OS Keychain",
      authRequired: false,
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(executablePath, ["auth", "status", "--json"], {
      timeout: timeoutMs,
      env: buildAugmentedEnv(extraEnv),
      maxBuffer: 256 * 1024,
    });
    const text = `${stdout}\n${stderr}`.trim();
    const parsed = safeJsonParse(stdout.trim()) ?? safeJsonParse(text);
    if (parsed) {
      const loggedIn = parsed.loggedIn === true;
      const email = typeof parsed.email === "string" && parsed.email.trim() ? parsed.email.trim() : null;
      const plan =
        typeof parsed.subscriptionType === "string" && parsed.subscriptionType.trim()
          ? parsed.subscriptionType.trim()
          : typeof parsed.authMethod === "string" && parsed.authMethod.trim()
            ? parsed.authMethod.trim()
            : null;
      return {
        signedIn: loggedIn || Boolean(email),
        email,
        plan,
        detail: loggedIn ? `Claude CLI signed in${email ? ` (${email})` : ""}` : "Claude CLI not signed in",
        authRequired: !loggedIn && !email,
      };
    }
  } catch {
    // Fall through cleanly
  }

  return {
    signedIn: false,
    email: null,
    plan: null,
    detail: "Claude CLI auth status unavailable",
    authRequired: true,
  };
}

async function probeCodexAppServerAuth(
  executablePath: string,
  extraEnv: Record<string, string | undefined>,
  timeoutMs: number,
): Promise<LiveProviderAuthProbeResult> {
  return new Promise((resolve) => {
    const child = spawn(executablePath, ["app-server", "-c", "thread_unload_delay_secs=0"], {
      env: buildAugmentedEnv({ ...extraEnv, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: "SapBot" }),
      stdio: ["pipe", "pipe", "pipe"],
    });

    let settled = false;
    let buf = "";
    const finish = (res: LiveProviderAuthProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
      } catch {
        // Ignore cleanup failure
      }
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({
        signedIn: false,
        email: null,
        plan: null,
        detail: "Codex app-server auth probe timed out",
        authRequired: false,
      });
    }, timeoutMs);
    timer.unref?.();

    const send = (payload: Record<string, unknown>) => {
      if (child.stdin?.writable && !child.stdin.destroyed) {
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      }
    };

    child.on("error", (err) => {
      finish({
        signedIn: false,
        email: null,
        plan: null,
        detail: err.message,
        authRequired: false,
      });
    });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buf += chunk;
      let idx = buf.indexOf("\n");
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        idx = buf.indexOf("\n");
        if (!line) continue;
        const msg = safeJsonParse(line);
        if (!msg) continue;

        if (msg.id === 1 && !msg.error) {
          send({ jsonrpc: "2.0", method: "initialized", params: {} });
          send({ jsonrpc: "2.0", id: 2, method: "account/read", params: {} });
        } else if (msg.id === 2) {
          const result =
            msg.result && typeof msg.result === "object" ? (msg.result as Record<string, unknown>) : null;
          const account =
            result?.account && typeof result.account === "object"
              ? (result.account as Record<string, unknown>)
              : null;
          if (!account) {
            finish({
              signedIn: false,
              email: null,
              plan: null,
              detail: "Codex account not signed in",
              authRequired: true,
            });
            return;
          }
          const email = typeof account.email === "string" ? account.email : null;
          const plan =
            typeof account.planType === "string"
              ? account.planType
              : typeof account.type === "string"
                ? account.type
                : null;
          finish({
            signedIn: true,
            email,
            plan,
            detail: `Codex account verified${email ? ` (${email})` : ""}`,
            authRequired: false,
          });
        }
      }
    });

    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "SapBot", version: "0.2.0" }, capabilities: { experimentalApi: true } },
    });
  });
}

async function probeGrokCliAuth(
  executablePath: string,
  extraEnv: Record<string, string | undefined>,
  timeoutMs: number,
): Promise<LiveProviderAuthProbeResult> {
  const attempt = async () => {
    const { stdout, stderr } = await execFileAsync(executablePath, ["--no-auto-update", "models"], {
      timeout: timeoutMs,
      env: buildAugmentedEnv(extraEnv),
      maxBuffer: 256 * 1024,
    });
    return `${stdout}\n${stderr}`.trim();
  };

  try {
    let output = await attempt();
    if (/not authenticated|not logged in/i.test(output)) {
      // Retry once because `grok models` may refresh an expired token in-process before returning
      output = await attempt();
    }
    if (
      /you are logged in|default model:/i.test(output) &&
      !/not authenticated|not logged in/i.test(output)
    ) {
      return {
        signedIn: true,
        email: null,
        plan: "grok",
        detail: "Grok CLI session verified",
        authRequired: false,
      };
    }
    if (/not authenticated|not logged in|run `?grok login/i.test(output)) {
      return {
        signedIn: false,
        email: null,
        plan: null,
        detail: "Grok CLI is not signed in",
        authRequired: true,
      };
    }
  } catch {
    // Fall through
  }
  return {
    signedIn: false,
    email: null,
    plan: null,
    detail: "Could not verify Grok CLI status",
    authRequired: false,
  };
}

async function probePiRpcAuth(
  executablePath: string,
  extraEnv: Record<string, string | undefined>,
  timeoutMs: number,
): Promise<LiveProviderAuthProbeResult> {
  return new Promise((resolve) => {
    const child = spawn(executablePath, ["--mode", "rpc", "--no-session", "--no-tools", "--offline"], {
      env: buildAugmentedEnv(extraEnv),
      stdio: ["pipe", "pipe", "pipe"],
    });

    let settled = false;
    let buf = "";
    const finish = (res: LiveProviderAuthProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
      } catch {
        // Ignore kill error
      }
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({
        signedIn: false,
        email: null,
        plan: null,
        detail: "Pi RPC probe timed out",
        authRequired: false,
      });
    }, timeoutMs);
    timer.unref?.();

    child.on("error", (err) => {
      finish({ signedIn: false, email: null, plan: null, detail: err.message, authRequired: false });
    });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buf += chunk;
      let idx = buf.indexOf("\n");
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        idx = buf.indexOf("\n");
        if (!line) continue;
        const msg = safeJsonParse(line);
        if (!msg) continue;
        if (msg.id === "probe-models" || msg.command === "get_available_models") {
          const data =
            msg.data && typeof msg.data === "object" ? (msg.data as Record<string, unknown>) : null;
          const models = Array.isArray(data?.models) ? data.models : [];
          const signedIn = msg.success === true && models.length > 0;
          finish({
            signedIn,
            email: null,
            plan: signedIn ? "pi" : null,
            detail: signedIn ? `Pi configured (${models.length} models)` : "No Pi provider credentials found",
            authRequired: !signedIn,
          });
        }
      }
    });

    if (child.stdin?.writable && !child.stdin.destroyed) {
      child.stdin.write(`${JSON.stringify({ id: "probe-models", type: "get_available_models" })}\n`);
    }
  });
}

async function probeAcpSessionAuth(
  providerId: string,
  executablePath: string,
  acpArgs: string[],
  extraEnv: Record<string, string | undefined>,
  timeoutMs: number,
): Promise<LiveProviderAuthProbeResult> {
  const scratchCwd = mkdtempSync(path.join(os.tmpdir(), "sapbot-acp-probe-"));
  return new Promise<LiveProviderAuthProbeResult>((resolve) => {
    const child = spawn(executablePath, acpArgs, {
      cwd: scratchCwd,
      env: buildAugmentedEnv(extraEnv),
      stdio: ["pipe", "pipe", "pipe"],
    });

    let settled = false;
    let buf = "";
    let stderrTail = "";
    let nextId = 1;
    const finish = (res: LiveProviderAuthProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
      } catch {
        // Ignore kill error
      }
      try {
        rmSync(scratchCwd, { recursive: true, force: true });
      } catch {
        // Ignore scratch cleanup
      }
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({
        signedIn: false,
        email: null,
        plan: null,
        detail: `${providerId} ACP probe timed out`,
        authRequired: false,
      });
    }, timeoutMs);
    timer.unref?.();

    const send = (payload: Record<string, unknown>) => {
      if (child.stdin?.writable && !child.stdin.destroyed) {
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      }
    };

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-4096);
    });

    child.on("error", (err) => {
      finish({ signedIn: false, email: null, plan: null, detail: err.message, authRequired: false });
    });

    child.on("exit", (code) => {
      if (!settled) {
        finish({
          signedIn: false,
          email: null,
          plan: null,
          detail: stderrTail.trim() || `${providerId} exited with code ${String(code ?? "unknown")}`,
          authRequired: isAcpAuthFailureError(stderrTail, null),
        });
      }
    });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buf += chunk;
      let idx = buf.indexOf("\n");
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        idx = buf.indexOf("\n");
        if (!line) continue;
        const msg = safeJsonParse(line);
        if (!msg) continue;

        // Refuse unsolicited server callbacks during non-interactive probe so browser/prompts never launch
        if (typeof msg.method === "string" && msg.id !== undefined) {
          send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
          continue;
        }

        if (msg.id === 1) {
          if (msg.error) {
            const errObj = msg.error as Record<string, unknown>;
            const msgText = String(errObj.message ?? "ACP initialize failed");
            finish({
              signedIn: false,
              email: null,
              plan: null,
              detail: msgText,
              authRequired: isAcpAuthFailureError(errObj, Number(errObj.code ?? 0)),
            });
            return;
          }
          const result =
            msg.result && typeof msg.result === "object" ? (msg.result as Record<string, unknown>) : {};
          const authMethods = Array.isArray(result.authMethods) ? result.authMethods : [];
          if (
            providerId === "hermes" &&
            authMethods.length > 0 &&
            authMethods.every(
              (m) => m && typeof m === "object" && (m as Record<string, unknown>).id === "hermes-setup",
            )
          ) {
            finish({
              signedIn: false,
              email: null,
              plan: null,
              detail: "Hermes CLI requires provider credential setup",
              authRequired: true,
            });
            return;
          }
          const sessionIdReq = nextId++;
          send({
            jsonrpc: "2.0",
            id: sessionIdReq,
            method: "session/new",
            params: { cwd: scratchCwd, mcpServers: [] },
          });
        } else if (msg.id === 2) {
          if (msg.error) {
            const errObj = msg.error as Record<string, unknown>;
            const errMsg = String(errObj.message ?? "ACP session creation failed");
            finish({
              signedIn: false,
              email: null,
              plan: null,
              detail: `${errMsg}${stderrTail ? ` (${stderrTail.trim().slice(0, 180)})` : ""}`,
              authRequired: isAcpAuthFailureError(errObj, Number(errObj.code ?? 0)),
            });
            return;
          }
          const result =
            msg.result && typeof msg.result === "object" ? (msg.result as Record<string, unknown>) : {};
          const sessionId =
            typeof result.sessionId === "string" && result.sessionId.trim() ? result.sessionId : null;
          if (!sessionId) {
            finish({
              signedIn: false,
              email: null,
              plan: null,
              detail: "ACP session/new returned an invalid session ID; sign-in could not be verified.",
              authRequired: false,
            });
            return;
          }
          if (sessionId) {
            send({ jsonrpc: "2.0", id: nextId++, method: "session/delete", params: { sessionId } });
          }
          finish({
            signedIn: true,
            email: null,
            plan: providerId,
            detail: `${providerId} ACP session verified`,
            authRequired: false,
          });
        }
      }
    });

    const initId = nextId++;
    send({
      jsonrpc: "2.0",
      id: initId,
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "SapBot", version: "0.2.0" },
      },
    });
  });
}

/** Execute a non-destructive live CLI/protocol authentication probe for any CLI/ACP provider. */
export async function probeProviderAuthStatus(
  descriptor: ProviderDescriptor,
  executablePath: string,
  options?: {
    profileDir?: string | null;
    timeoutMs?: number;
  },
): Promise<LiveProviderAuthProbeResult> {
  const timeoutMs = options?.timeoutMs ?? 8000;
  const procCfg = buildProviderRuntimeConfig(descriptor.id, options?.profileDir);
  const resolvedProfile =
    options?.profileDir?.trim() ||
    defaultCliProfileDir(descriptor.id) ||
    path.join(os.homedir(), `.${descriptor.id}`);

  if (descriptor.id === "claude") {
    return probeClaudeCliAuth(executablePath, resolvedProfile, procCfg.extraEnv, timeoutMs);
  }
  if (descriptor.id === "codex") {
    return probeCodexAppServerAuth(executablePath, procCfg.extraEnv, timeoutMs);
  }
  if (descriptor.id === "grok") {
    return probeGrokCliAuth(executablePath, procCfg.extraEnv, timeoutMs);
  }
  if (descriptor.id === "pi") {
    return probePiRpcAuth(executablePath, procCfg.extraEnv, timeoutMs);
  }
  if (descriptor.id === "cursor") {
    const keychain = readCursorKeychainIdentity(resolvedProfile);
    if (keychain.signedIn) {
      return {
        signedIn: true,
        email: keychain.email,
        plan: "cursor",
        detail: "Cursor Keychain session verified",
        authRequired: false,
      };
    }
  }

  if (descriptor.transport === "acp") {
    const args = [...descriptor.acpArgs, ...procCfg.extraAcpArgs];
    return probeAcpSessionAuth(descriptor.id, executablePath, args, procCfg.extraEnv, timeoutMs);
  }

  return {
    signedIn: false,
    email: null,
    plan: null,
    detail: `Live probe not required for ${descriptor.displayName}`,
    authRequired: false,
  };
}

/** Invoke ACP `logout` or `_auth/signOut` on providers whose CLIs handle sign-out via ACP. */
export async function invokeAcpLogout(
  executablePath: string,
  acpArgs: string[],
  extraEnv: Record<string, string | undefined>,
  methodName: "logout" | "_auth/signOut" = "logout",
  timeoutMs = 10_000,
): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const child = spawn(executablePath, acpArgs, {
      env: buildAugmentedEnv(extraEnv),
      stdio: ["pipe", "pipe", "pipe"],
    });

    child.stdin?.on("error", () => {});
    child.stderr?.resume();
    child.on("close", () => finish(false, "ACP exited before confirming sign-out."));
    let settled = false;
    let buf = "";
    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
      } catch {
        // Ignore cleanup error
      }
      resolve({ ok, message });
    };

    const timer = setTimeout(() => {
      finish(false, "ACP sign-out timed out.");
    }, timeoutMs);
    timer.unref?.();

    const send = (payload: Record<string, unknown>) => {
      if (child.stdin?.writable && !child.stdin.destroyed) {
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      }
    };

    child.on("error", (err) => finish(false, err.message));
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buf += chunk;
      let idx = buf.indexOf("\n");
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        idx = buf.indexOf("\n");
        if (!line) continue;
        const msg = safeJsonParse(line);
        if (!msg) continue;

        if (msg.id === 1) {
          if (msg.error || !("result" in msg)) {
            finish(false, "ACP initialization failed; sign-out was not confirmed.");
            return;
          }
          send({ jsonrpc: "2.0", id: 2, method: methodName, params: {} });
        } else if (msg.id === 2) {
          if (msg.error) {
            const errMsg = String((msg.error as Record<string, unknown>).message ?? "ACP sign-out failed");
            finish(false, errMsg);
          } else if (
            !("result" in msg) ||
            msg.result === false ||
            (msg.result &&
              typeof msg.result === "object" &&
              (msg.result as Record<string, unknown>).success === false)
          ) {
            finish(false, "ACP rejected sign-out.");
          } else {
            finish(true, "Signed out via ACP.");
          }
        }
      }
    });

    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "SapBot", version: "0.2.0" },
      },
    });
  });
}
