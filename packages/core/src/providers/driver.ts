import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import type {
  Agent,
  AttachmentRef,
  CustomAcpAgent,
  CustomProviderEndpoint,
  McpServer,
  ProviderAvailability,
  ProviderDescriptor,
} from "@sapbot/contracts";
import type { OpenAiToolSpec } from "../tools/builtin-tools";
import type { RegisteredMcpRun } from "../tools/mcp-bridge-server";
import { buildAugmentedEnv } from "./cli-discovery.js";
import { bindWatchdogActivity, ProviderIdleWatchdog } from "./provider-idle-watchdog.js";

export interface StoredProviderCredential {
  providerId: string;
  apiKey: string | null;
  baseUrl: string | null;
  defaultModel: string | null;
}

export interface TurnHistoryEntry {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface TurnInput {
  agent: Agent;
  getLiveAgent?: () => Agent;
  threadId: string;
  prompt: string;
  attachments: AttachmentRef[];
  systemPrompt: string;
  /** Optional volatile per-turn context sent after the cached system prefix. */
  turnContext?: string;
  history: TurnHistoryEntry[];
  sharedRoot?: string;
  sessionId?: string | null;
  apiKey?: string | null;
  baseUrl?: string | null;
  accountProfileDir?: string | null;
  mcpBridge?: RegisteredMcpRun | null;
  additionalMcpServers?: McpServer[];
  disableTools?: boolean;
  openAiTools?: OpenAiToolSpec[];
  getOpenAiTools?: () => OpenAiToolSpec[];
  executeTool?: (
    name: string,
    rawArgs: string | Record<string, unknown>,
  ) => Promise<{ content: string; isError: boolean }>;
  requestPermission?: (params: {
    toolName: string;
    actionSummary: string;
    details?: string;
  }) => Promise<{ approved: boolean; alwaysAllow: boolean }>;
  maxTurnLimit?: number;
  contextWindowTokens?: number;
  promptCacheTtl?: "5m" | "1h" | "off";
  customProvider?: CustomProviderEndpoint | null;
  customAcp?: CustomAcpAgent | null;
  consumeSteerMessages?: () => string[];
  signal: AbortSignal;
}

export type TurnEvent =
  | { type: "session"; sessionId: string }
  | { type: "reasoning-delta"; text: string }
  | { type: "text-delta"; text: string }
  | {
      type: "tool-call";
      id: string;
      name: string;
      input?: string;
      status: "running" | "completed" | "error";
      output?: string;
    }
  | {
      type: "usage";
      inputTokens?: number;
      outputTokens?: number;
      cacheReadTokens?: number;
      cacheCreationTokens?: number;
      model?: string;
    }
  | { type: "error"; message: string };

export interface CheckAvailabilityOptions {
  forceRefresh?: boolean;
  accountProfileDir?: string | null;
}

export interface ProviderDriver {
  readonly id: string;
  checkAvailability(
    descriptor: ProviderDescriptor,
    credential?: StoredProviderCredential | null,
    options?: CheckAvailabilityOptions,
  ): Promise<ProviderAvailability>;
  runTurn(descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent>;
}

/** Stringify tool inputs or outputs cleanly for compact UI persistence. */
export function stringifyToolPayload(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** Append attached local file metadata to the user prompt for text-first providers. */
export function formatPromptWithAttachments(prompt: string, attachments: AttachmentRef[]): string {
  if (attachments.length === 0) {
    return prompt;
  }

  const lines = attachments.map((item) => {
    const details = [item.mimeType, item.sizeBytes ? `${item.sizeBytes} bytes` : null]
      .filter(Boolean)
      .join(", ");
    return `- ${item.name} (${item.path})${details ? ` [${details}]` : ""}`;
  });

  return `${prompt}\n\n[Attached local files in workspace/system — inspect if relevant]\n${lines.join("\n")}`;
}

export interface VisionImageAttachment {
  name: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  base64Data: string;
}

const SUPPORTED_VISION_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_VISION_BYTES = 10 * 1024 * 1024;

/** Load up to 4 supported raster image attachments as base64 for vision-capable API drivers. */
export function loadVisionImageAttachments(attachments: AttachmentRef[]): VisionImageAttachment[] {
  const images: VisionImageAttachment[] = [];
  for (const item of attachments) {
    if (images.length >= 4) break;
    const rawMime =
      item.mimeType?.toLowerCase().trim() === "image/jpg"
        ? "image/jpeg"
        : item.mimeType?.toLowerCase().trim();
    const ext = item.path.split(".").pop()?.toLowerCase();
    const inferredMime =
      rawMime && SUPPORTED_VISION_MIME.has(rawMime)
        ? rawMime
        : ext === "png"
          ? "image/png"
          : ext === "jpg" || ext === "jpeg"
            ? "image/jpeg"
            : ext === "webp"
              ? "image/webp"
              : ext === "gif"
                ? "image/gif"
                : null;
    if (!inferredMime || !existsSync(item.path)) continue;
    try {
      const st = statSync(item.path);
      if (!st.isFile() || st.size === 0 || st.size > MAX_VISION_BYTES) continue;
      images.push({
        name: item.name,
        mimeType: inferredMime as VisionImageAttachment["mimeType"],
        base64Data: readFileSync(item.path).toString("base64"),
      });
    } catch {
      // Ignore unreadable attachments
    }
  }
  return images;
}

export interface SpawnLinesOptions {
  idleTimeoutMs?: number;
  mcpBridge?: RegisteredMcpRun | null;
  command: string;
  args: string[];
  cwd: string;
  stdinText?: string;
  extraEnv?: Record<string, string | undefined>;
  stripHostSecrets?: boolean;
  signal: AbortSignal;
}

/**
 * Spawn a CLI subprocess, optionally pipe stdin, and yield trimmed stdout lines as they arrive.
 * Handles abort cleanly (SIGTERM then SIGKILL fallback) and surfaces stderr if exit code != 0.
 */
export async function* spawnStreamingLines(options: SpawnLinesOptions): AsyncGenerator<string> {
  if (options.signal.aborted) {
    return;
  }

  const child = spawn(options.command, options.args, {
    cwd: options.cwd,
    env: buildAugmentedEnv(options.extraEnv, { stripHostSecrets: options.stripHostSecrets }),
    stdio: [options.stdinText !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
  });

  if (options.stdinText !== undefined && child.stdin) {
    child.stdin.on("error", () => {
      // Ignore EPIPE when subprocess exits before reading stdin
    });
    child.stdin.write(options.stdinText);
    child.stdin.end();
  }

  const queue: string[] = [];
  let notify: (() => void) | null = null;
  let ended = false;
  let spawnError: Error | null = null;
  let exitCode: number | null = null;
  let stderrTail = "";
  let stdoutBuffer = "";

  const wake = () => {
    if (notify) {
      const fn = notify;
      notify = null;
      fn();
    }
  };

  let killTimer: ReturnType<typeof setTimeout> | null = null;
  const terminateChild = () => {
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore if already exited
      }
    }
    if (child.exitCode === null && !killTimer) {
      killTimer = setTimeout(() => {
        killTimer = null;
        if (child.exitCode === null) {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore if already exited
          }
        }
      }, 1500);
      killTimer.unref?.();
    }
  };

  const idle = new ProviderIdleWatchdog(() => {
    spawnError = new Error("Provider CLI timed out waiting for output.");
    terminateChild();
    ended = true;
    wake();
  }, options.idleTimeoutMs);
  const unbindMcpActivity = bindWatchdogActivity(idle, options.mcpBridge?.subscribeActivity);

  const onAbort = () => {
    terminateChild();
    ended = true;
    wake();
  };

  options.signal.addEventListener("abort", onAbort, { once: true });

  const MAX_STDOUT_BUFFER_BYTES = 4 * 1024 * 1024;
  const MAX_QUEUED_LINES = 4096;

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    idle.touch();
    stdoutBuffer += chunk;
    if (stdoutBuffer.length > MAX_STDOUT_BUFFER_BYTES) {
      spawnError = new Error(`Subprocess stdout line exceeded ${MAX_STDOUT_BUFFER_BYTES} bytes limit.`);
      stdoutBuffer = "";
      terminateChild();
      ended = true;
      wake();
      return;
    }
    let newlineIdx = stdoutBuffer.indexOf("\n");
    while (newlineIdx !== -1) {
      const line = stdoutBuffer.slice(0, newlineIdx).trim();
      stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
      if (line.length > 0) {
        if (queue.length >= MAX_QUEUED_LINES) {
          queue.shift();
        }
        queue.push(line);
      }
      newlineIdx = stdoutBuffer.indexOf("\n");
    }
    wake();
  });

  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    idle.touch();
    stderrTail = (stderrTail + chunk).slice(-32_768);
  });

  child.on("error", (err) => {
    spawnError = err;
    ended = true;
    wake();
  });

  child.on("close", (code) => {
    exitCode = code;
    if (killTimer) {
      clearTimeout(killTimer);
      killTimer = null;
    }
    const trailing = stdoutBuffer.trim();
    if (trailing.length > 0) {
      queue.push(trailing);
      stdoutBuffer = "";
    }
    ended = true;
    wake();
  });

  try {
    while ((!ended || queue.length > 0) && !options.signal.aborted) {
      if (queue.length > 0) {
        const nextLine = queue.shift();
        if (nextLine !== undefined) {
          yield nextLine;
        }
        continue;
      }
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }

    if (options.signal.aborted) {
      return;
    }

    if (spawnError) {
      throw spawnError;
    }

    if (exitCode !== null && exitCode !== 0) {
      const diagnostic = stderrTail.trim();
      throw new Error(
        diagnostic
          ? `${options.command} exited with code ${exitCode}: ${diagnostic}`
          : `${options.command} exited with code ${exitCode}`,
      );
    }
  } finally {
    unbindMcpActivity();
    idle.stop();
    options.signal.removeEventListener("abort", onAbort);
    if (child.exitCode === null) {
      terminateChild();
    } else if (killTimer) {
      clearTimeout(killTimer);
      killTimer = null;
    }
  }
}

export function safeJsonParse(line: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(line);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}
