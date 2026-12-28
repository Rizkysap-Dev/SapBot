import { execFile, spawn } from "node:child_process";
import {
  getProviderCapabilities,
  isAutonomousPermissionMode,
  type ProviderAvailability,
  type ProviderDescriptor,
} from "@sapbot/contracts";
import {
  isReadOnlySapBotBridgeToolCall,
  isSapBotMcpBridgeToolCall,
} from "../tools/mcp-permission-helpers.js";
import { redactSecretsFromText } from "../tools/secret-redaction.js";
import { resolveAuthorizedPath } from "../tools/tool-security.js";
import { buildProviderRuntimeConfig } from "./account-discovery.js";
import {
  buildAugmentedEnv,
  detectProviderSubscriptionStatus,
  readCommandVersion,
  resolveExecutable,
} from "./cli-discovery.js";
import {
  type CheckAvailabilityOptions,
  formatPromptWithAttachments,
  type ProviderDriver,
  type StoredProviderCredential,
  safeJsonParse,
  stringifyToolPayload,
  type TurnEvent,
  type TurnInput,
} from "./driver.js";
import {
  buildAcpMcpServers,
  buildMcpServerEntries,
  isExternalCliToolNameAllowed,
  resolveEffectiveReasoningEffort,
  resolveExternalCliToolPolicy,
} from "./mcp-config-helper.js";
import { syncProviderModels } from "./model-sync.js";
import { extractAcpElicitationUrl, parseAcpAuthMethods } from "./provider-auth-flow.js";
import { bindWatchdogActivity, ProviderIdleWatchdog } from "./provider-idle-watchdog.js";

/**
 * Turns verbose ACP `update.title` payloads (such as multi-line Python/shell scripts) into a
 * concise, single-line tool label so UI status pills stay compact while full args remain in `input`.
 */
export function sanitizeAcpToolDisplayName(rawTitle: unknown, fallback = "tool"): string {
  if (typeof rawTitle !== "string") return fallback;
  const trimmed = rawTitle.trim();
  if (!trimmed) return fallback;
  const collapsed = trimmed.replace(/\s+/g, " ").trim();
  const isMultilineOrLong = trimmed.includes("\n") || collapsed.length > 56;
  const startsWithPath = /^\/(?:usr|bin|data|opt|Users|home|var|tmp|etc)\//i.test(collapsed);
  if (!isMultilineOrLong && !startsWithPath) {
    return collapsed;
  }
  if (/\bffmpeg\b/i.test(collapsed)) return "Run ffmpeg";
  if (/\bedge-tts\b/i.test(collapsed)) return "Run edge-tts";
  if (/\bpython(?:3)?\b|\bfrom PIL\b|\bimport Path\b/i.test(collapsed)) return "Run Python script";
  if (startsWithPath) {
    const firstToken = collapsed.split(/\s+/)[0] ?? "";
    const binName = firstToken.split("/").filter(Boolean).pop() ?? "";
    if (binName && binName.length <= 32) {
      return `Run ${binName}`;
    }
  }
  if (/^(?:bash|sh|zsh)\b|<<\s*['"]?[A-Za-z0-9_]+/i.test(collapsed)) {
    return "Run shell script";
  }
  return collapsed.length > 56 ? `${collapsed.slice(0, 55)}…` : collapsed;
}

function parseCommandSpec(
  descriptor: ProviderDescriptor,
  customCommand?: string | null,
): { binary: string; args: string[] } | null {
  const override = customCommand?.trim();
  if (override) {
    const tokens = override.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((t) => t.replace(/^"|"$/g, "")) ?? [];
    const [binary, ...args] = tokens;
    if (binary) {
      return { binary, args };
    }
  }

  if (!descriptor.cliBinary) return null;
  return {
    binary: descriptor.cliBinary,
    args: [...descriptor.acpArgs],
  };
}

function buildAcpPromptText(input: TurnInput, resumedExistingSession: boolean): string {
  const prompt = formatPromptWithAttachments(input.prompt, input.attachments);
  const blocks: string[] = [];
  if (input.systemPrompt.trim().length > 0) {
    blocks.push(`<system_instructions>\n${input.systemPrompt.trim()}\n</system_instructions>`);
  }
  if (!resumedExistingSession && input.history.length > 0) {
    const historyBlock = input.history
      .slice(-12)
      .map((entry) => {
        const cleanContent = entry.content.replace(/<spoken>[\s\S]*?<\/spoken>/gi, "").trim();
        return `${entry.role.toUpperCase()}: ${cleanContent || entry.content}`;
      })
      .join("\n\n");
    if (historyBlock.trim()) {
      blocks.push(`<conversation_history>\n${historyBlock}\n</conversation_history>`);
    }
  }
  blocks.push(prompt);
  return blocks.join("\n\n");
}

const ACP_PATH_FIELD_KEYS = new Set([
  "path",
  "file",
  "file_path",
  "filepath",
  "target",
  "targetpath",
  "target_file",
  "dest",
  "destination",
  "source",
  "sourcepath",
  "old_path",
  "oldpath",
  "new_path",
  "newpath",
  "from",
  "to",
  "uri",
  "cwd",
  "workingdirectory",
  "dir",
  "directory",
  "root",
]);

const ACP_PATH_ARRAY_KEYS = new Set(["paths", "files", "file_paths", "targets"]);
const ACP_NON_PATH_KEYS = new Set([
  "url",
  "href",
  "endpoint",
  "route",
  "pattern",
  "regex",
  "regexp",
  "glob",
  "query",
  "search",
  "filter",
  "method",
  "mime",
  "mimetype",
  "content_type",
  "contenttype",
  "text",
  "title",
  "description",
  "message",
  "note",
  "summary",
  "content",
  "body",
  "command",
]);

function isAcpPathKey(normKey: string): boolean {
  if (ACP_PATH_FIELD_KEYS.has(normKey)) return true;
  if (ACP_NON_PATH_KEYS.has(normKey)) return false;
  return /(?:path|file|dir|folder|cwd|root|dest|source|target)$/.test(normKey);
}

function isLikelyRegexOrUrlRoute(trimmed: string): boolean {
  // Regex literal such as /foo/g or /[a-z]+/gi
  if (/^\/[^/\n]+\/[gimsuyd]{1,7}$/.test(trimmed)) return true;
  // HTTP(S) URLs are checked via URL/SSRF controls, not filesystem workspace boundaries
  if (/^https?:\/\//i.test(trimmed)) return true;
  return false;
}

export function extractAcpToolCallPaths(toolCall: Record<string, unknown>): string[] {
  const collected: string[] = [];

  if (Array.isArray(toolCall.locations)) {
    for (const loc of toolCall.locations) {
      if (loc && typeof loc === "object" && typeof (loc as Record<string, unknown>).path === "string") {
        const p = ((loc as Record<string, unknown>).path as string).trim();
        if (p) collected.push(p);
      }
    }
  }

  const visitRawInput = (value: unknown, depth: number) => {
    if (!value || typeof value !== "object" || depth > 6) return;
    if (Array.isArray(value)) {
      for (const item of value) visitRawInput(item, depth + 1);
      return;
    }
    const obj = value as Record<string, unknown>;
    for (const [key, entry] of Object.entries(obj)) {
      const normKey = key.toLowerCase();
      if (typeof entry === "string") {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        if (isAcpPathKey(normKey)) {
          if (normKey === "uri" && /^https?:\/\//i.test(trimmed)) continue;
          collected.push(trimmed);
        } else if (trimmed.includes("../") || trimmed.includes("..\\") || trimmed.startsWith("~/")) {
          collected.push(trimmed);
        } else if (
          !ACP_NON_PATH_KEYS.has(normKey) &&
          trimmed.startsWith("/") &&
          !isLikelyRegexOrUrlRoute(trimmed)
        ) {
          collected.push(trimmed);
        }
      } else if (Array.isArray(entry) && ACP_PATH_ARRAY_KEYS.has(normKey)) {
        for (const item of entry) {
          if (typeof item === "string" && item.trim()) collected.push(item.trim());
          else visitRawInput(item, depth + 1);
        }
      } else if (entry && typeof entry === "object") {
        visitRawInput(entry, depth + 1);
      }
    }
  };

  visitRawInput(toolCall.rawInput, 0);
  return [...new Set(collected)];
}

export function classifyAcpPermission(
  toolCall: Record<string, unknown>,
  agent: TurnInput["agent"],
  sharedRoot: string = agent.workspacePath,
  disableTools = false,
): "allow" | "ask" | "reject" {
  if (disableTools) {
    return "reject";
  }
  const kind = String(toolCall.kind ?? "")
    .trim()
    .toLowerCase();
  const accessMode: "read" | "write" =
    kind === "read" || kind === "search" || kind === "list" || isReadOnlySapBotBridgeToolCall(toolCall)
      ? "read"
      : "write";

  const paths = extractAcpToolCallPaths(toolCall);
  for (const candidate of paths) {
    try {
      resolveAuthorizedPath(agent, sharedRoot, candidate, accessMode);
    } catch {
      return "reject";
    }
  }

  const explicitToolNames = [toolCall.toolName, toolCall.name].filter(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  if (!isExternalCliToolNameAllowed(explicitToolNames, agent.runtimePolicy)) {
    return "reject";
  }

  const cliPolicy = resolveExternalCliToolPolicy(agent, disableTools);
  const rawInput =
    toolCall.rawInput && typeof toolCall.rawInput === "object" && !Array.isArray(toolCall.rawInput)
      ? (toolCall.rawInput as Record<string, unknown>)
      : {};
  const hasCommandInput =
    typeof rawInput.command === "string" ||
    typeof rawInput.cmd === "string" ||
    typeof rawInput.script === "string" ||
    typeof rawInput.exec === "string" ||
    typeof rawInput.shell === "string" ||
    typeof rawInput.program === "string" ||
    typeof rawInput.code === "string" ||
    typeof rawInput.expression === "string" ||
    rawInput.argv !== undefined ||
    rawInput.args !== undefined;
  const hasExternalUrl = typeof rawInput.url === "string";

  if (cliPolicy.hasExplicitToolList && !isSapBotMcpBridgeToolCall(toolCall)) {
    if ((kind === "execute" || hasCommandInput) && !cliPolicy.allowShell) return "reject";
    if ((kind === "fetch" || hasExternalUrl) && !cliPolicy.allowWeb) return "reject";
    if (
      (kind === "edit" || kind === "write" || kind === "delete" || kind === "move") &&
      !cliPolicy.allowWrite
    ) {
      return "reject";
    }
    if ((kind === "read" || kind === "search" || kind === "list") && !cliPolicy.allowRead) {
      return "reject";
    }
  }

  if (isAutonomousPermissionMode(agent.permissionMode)) {
    return "allow";
  }

  if (agent.permissionMode === "ask") {
    return "ask";
  }

  // SapBot's own McpBridgeServer enforces SapBotToolEngine policies & governance at execution time;
  // skip redundant ACP confirmation dialogs for workspace-only mode unless paths violate boundaries.
  if (isSapBotMcpBridgeToolCall(toolCall)) {
    return "allow";
  }

  // workspace-only: auto-allow verified workspace-scoped file reads/edits/thinking;
  // prompt (or fail closed if non-interactive) for shell execution, network fetch, or unverified ops.
  if (hasCommandInput || hasExternalUrl) {
    return "ask";
  }

  if (kind === "think" || kind === "search" || kind === "list") {
    return "allow";
  }
  if (
    (kind === "read" || kind === "edit" || kind === "write" || kind === "delete" || kind === "move") &&
    paths.length > 0
  ) {
    return "allow";
  }

  return "ask";
}

export function pickPermissionOptionId(
  options: unknown,
  permissionMode: TurnInput["agent"]["permissionMode"],
  decision: "allow" | "reject" = isAutonomousPermissionMode(permissionMode) ? "allow" : "reject",
): string | null {
  if (!Array.isArray(options)) return null;
  const typed = options.filter((entry): entry is Record<string, unknown> =>
    Boolean(
      entry && typeof entry === "object" && typeof (entry as Record<string, unknown>).optionId === "string",
    ),
  );
  if (typed.length === 0) return null;

  if (decision === "allow") {
    if (isAutonomousPermissionMode(permissionMode)) {
      const allow =
        typed.find((opt) => opt.kind === "allow_always") ??
        typed.find((opt) => String(opt.kind ?? "").startsWith("allow"));
      return allow ? String(allow.optionId) : null;
    }
    const allowOnce =
      typed.find((opt) => opt.kind === "allow_once") ??
      typed.find((opt) => String(opt.kind ?? "").startsWith("allow"));
    return allowOnce ? String(allowOnce.optionId) : null;
  }

  const reject =
    typed.find((opt) => opt.kind === "reject_once") ??
    typed.find((opt) => String(opt.kind ?? "").startsWith("reject"));
  return reject ? String(reject.optionId) : null;
}

function mapReasoningEffortToAcpThoughtLevel(effort?: string | null): string | null {
  switch (effort) {
    case "minimal":
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    case "xhigh":
    case "max":
    case "ultra":
      return "xhigh";
    default:
      return null;
  }
}

function splitModelTierSuffix(
  modelId: string,
): { base: string; tier: "low" | "medium" | "high" | "xhigh" } | null {
  const match = modelId.match(/^(.*)-(low|medium|high|xhigh)$/i);
  if (!match?.[1] || !match[2]) return null;
  return {
    base: match[1],
    tier: match[2].toLowerCase() as "low" | "medium" | "high" | "xhigh",
  };
}

interface AcpSessionControlInfo {
  currentModelId?: string;
  availableModelIds: Set<string>;
  availableModeIds: Set<string>;
  modelConfig: { id: string; values: Set<string> } | null;
  thoughtConfig: { id: string; values: Set<string> } | null;
}

function extractAcpSessionControlInfo(sessionResult: unknown): AcpSessionControlInfo {
  const availableModelIds = new Set<string>();
  const availableModeIds = new Set<string>();
  let modelConfig: { id: string; values: Set<string> } | null = null;
  let thoughtConfig: { id: string; values: Set<string> } | null = null;

  if (!sessionResult || typeof sessionResult !== "object") {
    return { availableModelIds, availableModeIds, modelConfig, thoughtConfig };
  }

  const obj = sessionResult as Record<string, unknown>;
  const modelsBlock =
    obj.models && typeof obj.models === "object" ? (obj.models as Record<string, unknown>) : null;
  if (modelsBlock && Array.isArray(modelsBlock.availableModels)) {
    for (const item of modelsBlock.availableModels) {
      if (!item || typeof item !== "object") continue;
      const modelId = (item as Record<string, unknown>).modelId;
      if (typeof modelId === "string" && modelId.trim()) {
        availableModelIds.add(modelId.trim());
      }
    }
  }

  const modesBlock =
    obj.modes && typeof obj.modes === "object" ? (obj.modes as Record<string, unknown>) : null;
  if (modesBlock && Array.isArray(modesBlock.availableModes)) {
    for (const item of modesBlock.availableModes) {
      if (!item || typeof item !== "object") continue;
      const modeId = (item as Record<string, unknown>).id;
      if (typeof modeId === "string" && modeId.trim()) {
        availableModeIds.add(modeId.trim());
      }
    }
  }

  if (Array.isArray(obj.configOptions)) {
    for (const rawOpt of obj.configOptions) {
      if (!rawOpt || typeof rawOpt !== "object") continue;
      const opt = rawOpt as Record<string, unknown>;
      const id = typeof opt.id === "string" ? opt.id.trim() : "";
      const category = typeof opt.category === "string" ? opt.category.trim() : "";
      if (!id) continue;
      const values = new Set<string>();
      if (Array.isArray(opt.options)) {
        for (const item of opt.options) {
          if (!item || typeof item !== "object") continue;
          const entry = item as Record<string, unknown>;
          const val =
            typeof entry.value === "string"
              ? entry.value.trim()
              : typeof entry.id === "string"
                ? entry.id.trim()
                : "";
          if (val) values.add(val);
        }
      }
      if (!modelConfig && (category === "model" || id === "model")) {
        modelConfig = { id, values };
      } else if (
        !thoughtConfig &&
        (category === "thought_level" || id === "thought_level" || id === "reasoning_effort")
      ) {
        thoughtConfig = { id, values };
      }
    }
  }

  return {
    availableModelIds,
    availableModeIds,
    modelConfig,
    thoughtConfig,
    currentModelId: typeof modelsBlock?.currentModelId === "string" ? modelsBlock.currentModelId : undefined,
  };
}

function isAcpUnsupportedMethodError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /method not found|not supported|unsupported|unknown method|-32601/i.test(msg);
}

export class AcpDriver implements ProviderDriver {
  readonly id = "acp";

  constructor(private readonly options: { idleTimeoutMs?: number; rpcTimeoutMs?: number } = {}) {}

  async checkAvailability(
    descriptor: ProviderDescriptor,
    credential?: StoredProviderCredential | null,
    options?: CheckAvailabilityOptions,
  ): Promise<ProviderAvailability> {
    const spec = parseCommandSpec(descriptor, credential?.baseUrl);
    const envKey = descriptor.envKeyName ? process.env[descriptor.envKeyName] : undefined;
    const hasKey = Boolean(credential?.apiKey || envKey);
    const sub = detectProviderSubscriptionStatus(descriptor.id, options?.accountProfileDir);
    const caps = getProviderCapabilities(descriptor.id);

    if (!spec) {
      const synced = await syncProviderModels(descriptor, {
        credential,
        accountProfileDir: options?.accountProfileDir,
        forceRefresh: options?.forceRefresh,
      });
      const baseNote =
        descriptor.id === "acp"
          ? "Enter an ACP binary command (e.g. `opencode acp`) in Providers settings"
          : "No CLI binary configured";
      return {
        id: descriptor.id,
        displayName: descriptor.displayName,
        transport: descriptor.transport,
        available: false,
        configured: false,
        binaryPath: null,
        version: null,
        models: synced.models,
        modelLabels: synced.labels,
        modelBadges: synced.badges,
        compatibilityStatus: synced.compatibilityStatus,
        compatibilityNote: synced.compatibilityNote ?? null,
        modelSource: synced.source,
        modelsUpdatedAt: synced.updatedAt,
        note: synced.compatibilityNote ? `${baseNote} • ${synced.compatibilityNote}` : baseNote,
        authMethod: "none",
        accountLabel: null,
      };
    }

    const resolved = await resolveExecutable(spec.binary);
    const version = resolved
      ? await readCommandVersion(resolved, ["--version"], 3500, { forceRefresh: options?.forceRefresh })
      : null;
    const synced = await syncProviderModels(descriptor, {
      credential,
      binaryPath: resolved,
      installedVersion: version,
      accountProfileDir: options?.accountProfileDir,
      forceRefresh: options?.forceRefresh,
    });
    if (!resolved) {
      return {
        id: descriptor.id,
        displayName: descriptor.displayName,
        transport: descriptor.transport,
        available: false,
        configured: hasKey,
        binaryPath: null,
        version: null,
        models: synced.models,
        modelLabels: synced.labels,
        modelBadges: synced.badges,
        compatibilityStatus: synced.compatibilityStatus,
        compatibilityNote: synced.compatibilityNote ?? null,
        modelSource: synced.source,
        modelsUpdatedAt: synced.updatedAt,
        note: `CLI "${spec.binary}" not found in PATH — click Install CLI`,
        authMethod: hasKey ? "api-key" : "none",
        accountLabel: hasKey ? `${descriptor.displayName} API Key` : null,
      };
    }

    const configured = Boolean(
      sub.signedIn || hasKey || caps.noAuthRequired || descriptor.id.startsWith("custom-acp"),
    );
    const baseNote = sub.label
      ? `${sub.label} • ${version ?? `${spec.binary} ready`}`
      : hasKey
        ? `API Key + ${version ?? spec.binary}`
        : configured
          ? (version ?? `${spec.binary} ACP CLI installed`)
          : `${version ?? `${spec.binary} installed`} — sign in or add ${descriptor.envKeyName ?? "credentials"}`;
    return {
      id: descriptor.id,
      displayName: descriptor.displayName,
      transport: descriptor.transport,
      available: true,
      configured,
      binaryPath: resolved,
      version,
      models: synced.models,
      modelLabels: synced.labels,
      modelBadges: synced.badges,
      compatibilityStatus: synced.compatibilityStatus,
      compatibilityNote: synced.compatibilityNote ?? null,
      modelSource: synced.source,
      modelsUpdatedAt: synced.updatedAt,
      note: synced.compatibilityNote ? `${baseNote} • ${synced.compatibilityNote}` : baseNote,
      authMethod: sub.signedIn ? "subscription" : hasKey ? "api-key" : configured ? "cli" : "none",
      accountLabel: sub.label ?? (hasKey ? `${descriptor.displayName} API Key` : null),
    };
  }

  async *runTurn(descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
    if (input.signal.aborted) {
      return;
    }

    const spec = input.customAcp
      ? { binary: input.customAcp.command, args: [...input.customAcp.args] }
      : parseCommandSpec(descriptor, input.agent.customCommand ?? input.baseUrl);
    if (!spec) {
      yield {
        type: "error",
        message: `${descriptor.displayName} has no executable command configured.`,
      };
      return;
    }

    const resolved = await resolveExecutable(spec.binary);
    if (!resolved) {
      yield {
        type: "error",
        message: `${descriptor.displayName} CLI ("${spec.binary}") was not found on PATH.`,
      };
      return;
    }

    if (input.signal.aborted) {
      return;
    }

    const procCfg = buildProviderRuntimeConfig(descriptor.id, input.accountProfileDir);
    const extraEnv: Record<string, string | undefined> = { ...procCfg.extraEnv };
    const effectiveApiKey =
      input.apiKey ||
      (!input.disableTools && isAutonomousPermissionMode(input.agent.permissionMode) && descriptor.envKeyName
        ? process.env[descriptor.envKeyName]
        : undefined);
    if (effectiveApiKey && descriptor.envKeyName) {
      extraEnv[descriptor.envKeyName] = effectiveApiKey;
    }

    const args = [...spec.args];
    for (const flag of procCfg.extraAcpArgs) {
      args.push(flag);
    }
    if (!input.customAcp) {
      if (descriptor.id === "antigravity") {
        if (!input.disableTools && isAutonomousPermissionMode(input.agent.permissionMode)) {
          args.push("--dangerously-skip-permissions");
        }
        for (const folder of input.agent.allowedFolders) {
          if (folder.trim()) {
            args.push("--add-dir", folder.trim());
          }
        }
      } else if (descriptor.id === "grok") {
        if (!input.disableTools && isAutonomousPermissionMode(input.agent.permissionMode)) {
          args.unshift("--always-approve");
        } else {
          args.unshift("--permission-mode", "default");
        }
      }
    }

    const child = spawn(resolved, args, {
      cwd: input.customAcp?.workingDirectory?.trim() || input.agent.workspacePath,
      env: buildAugmentedEnv(extraEnv, {
        stripHostSecrets:
          Boolean(input.disableTools) || !isAutonomousPermissionMode(input.agent.permissionMode),
      }),
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin?.on("error", () => {
      // Ignore EPIPE if ACP adapter exits early
    });

    const events: TurnEvent[] = [];
    let wake: (() => void) | null = null;
    let finished = false;
    let stderrTail = "";
    let stdoutBuffer = "";
    let nextId = 1;
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    const toolInfoById = new Map<string, { name: string; input?: string }>();

    const pendingRequests = new Map<
      number,
      {
        resolve: (result: unknown) => void;
        reject: (err: Error) => void;
        deadline: ProviderIdleWatchdog | null;
      }
    >();

    const signalWake = () => {
      if (wake) {
        const fn = wake;
        wake = null;
        fn();
      }
    };

    const pushEvent = (event: TurnEvent) => {
      events.push(event);
      signalWake();
    };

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

    const writeRpc = (payload: Record<string, unknown>) => {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
        try {
          child.stdin.write(`${JSON.stringify(payload)}\n`);
        } catch {
          // Ignore synchronous write error on closed pipe
        }
      }
    };

    const callRpc = (method: string, params: Record<string, unknown>): Promise<unknown> => {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const deadline =
          method === "session/prompt"
            ? null
            : new ProviderIdleWatchdog(() => {
                pendingRequests.delete(id);
                reject(new Error(`ACP ${method} timed out waiting for a response.`));
                terminateChild();
              }, this.options.rpcTimeoutMs ?? 30_000);
        pendingRequests.set(id, {
          deadline,
          resolve: (value) => {
            deadline?.stop();
            resolve(value);
          },
          reject: (error) => {
            deadline?.stop();
            reject(error);
          },
        });
        writeRpc({ jsonrpc: "2.0", id, method, params });
      });
    };

    const rejectAllPending = (err: Error) => {
      for (const [, waiter] of pendingRequests) {
        waiter.reject(err);
      }
      pendingRequests.clear();
    };

    const idle = new ProviderIdleWatchdog(() => {
      rejectAllPending(new Error("ACP timed out waiting for provider activity."));
      terminateChild();
    }, this.options.idleTimeoutMs);
    const unbindMcpActivity = bindWatchdogActivity(idle, input.mcpBridge?.subscribeActivity);

    const onAbort = () => {
      terminateChild();
      rejectAllPending(new Error("Aborted"));
      finished = true;
      signalWake();
    };

    if (input.signal.aborted) {
      onAbort();
      return;
    }
    input.signal.addEventListener("abort", onAbort, { once: true });

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      idle.touch();
      stderrTail = (stderrTail + chunk).slice(-16_384);
    });

    child.on("error", (err) => {
      rejectAllPending(err);
      pushEvent({ type: "error", message: err.message });
      finished = true;
      signalWake();
    });

    const rejectPendingOnTerminate = (code: number | null, signalName: NodeJS.Signals | null) => {
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      if (pendingRequests.size > 0) {
        if (input.signal.aborted) {
          rejectAllPending(new Error("Aborted"));
        } else {
          const detail = redactSecretsFromText(stderrTail.trim());
          const reason =
            code !== null
              ? `${spec.binary} exited with code ${code}`
              : signalName
                ? `${spec.binary} terminated by signal ${signalName}`
                : `${spec.binary} exited unexpectedly`;
          rejectAllPending(new Error(detail ? `${reason}: ${detail}` : reason));
        }
      }
    };

    child.on("exit", (code, signalName) => rejectPendingOnTerminate(code, signalName));
    child.on("close", (code, signalName) => {
      rejectPendingOnTerminate(code, signalName);
      finished = true;
      signalWake();
    });

    let acceptingPromptUpdates = false;

    const MAX_ACP_STDOUT_BUFFER_BYTES = 8 * 1024 * 1024;
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      idle.touch();
      if (stdoutBuffer.length + chunk.length > MAX_ACP_STDOUT_BUFFER_BYTES) {
        stdoutBuffer = "";
        terminateChild();
        rejectAllPending(new Error("ACP stdout exceeded 8 MB line buffer limit."));
        pushEvent({ type: "error", message: "ACP stdout exceeded 8 MB line buffer limit." });
        finished = true;
        signalWake();
        return;
      }
      stdoutBuffer += chunk;
      let newlineIdx = stdoutBuffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const rawLine = stdoutBuffer.slice(0, newlineIdx).trim();
        stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
        newlineIdx = stdoutBuffer.indexOf("\n");

        if (!rawLine) continue;
        const msg = safeJsonParse(rawLine);
        if (!msg) continue;

        if (typeof msg.id === "number" && !("method" in msg)) {
          const waiter = pendingRequests.get(msg.id);
          if (waiter) {
            pendingRequests.delete(msg.id);
            if (msg.error && typeof msg.error === "object") {
              const rpcError = msg.error as Record<string, unknown>;
              const errMsg = `${typeof rpcError.code === "number" ? `ACP RPC ${rpcError.code}: ` : ""}${String(rpcError.message ?? "ACP RPC error")}`;
              waiter.reject(new Error(errMsg));
            } else {
              waiter.resolve(msg.result);
            }
          }
          continue;
        }

        if (msg.method === "session/request_permission" && msg.id !== undefined) {
          const reqId = msg.id;
          const params = (msg.params as Record<string, unknown> | undefined) ?? {};
          const requestPermission = input.requestPermission;
          const rawOptions = Array.isArray(params.options)
            ? (params.options as Array<Record<string, unknown>>)
            : [];
          const toolCallInfo =
            params.toolCall && typeof params.toolCall === "object"
              ? (params.toolCall as Record<string, unknown>)
              : {};
          const liveAgent = !input.disableTools && input.getLiveAgent ? input.getLiveAgent() : input.agent;
          const policy = classifyAcpPermission(
            toolCallInfo,
            liveAgent,
            input.sharedRoot ?? liveAgent.workspacePath,
            Boolean(input.disableTools),
          );

          if (policy === "ask" && requestPermission) {
            const toolName = String(toolCallInfo.title ?? toolCallInfo.kind ?? "ACP Action");
            const actionSummary = `Allow ${descriptor.displayName} to run: ${toolName}`;
            const details = stringifyToolPayload(toolCallInfo.rawInput ?? params) ?? "";

            idle.pause();
            for (const waiter of pendingRequests.values()) waiter.deadline?.pause();
            void (async () => {
              try {
                const decision = await requestPermission({
                  toolName,
                  actionSummary,
                  details: details.slice(0, 800),
                });
                const selectedOpt = decision.approved
                  ? decision.alwaysAllow
                    ? (rawOptions.find((o) => o.kind === "allow_always") ??
                      rawOptions.find((o) => o.kind === "allow_once") ??
                      rawOptions.find((o) => String(o.kind ?? "").startsWith("allow")))
                    : (rawOptions.find((o) => o.kind === "allow_once") ??
                      rawOptions.find(
                        (o) => String(o.kind ?? "").startsWith("allow") && o.kind !== "allow_always",
                      ) ??
                      rawOptions.find((o) => String(o.kind ?? "").startsWith("allow")))
                  : (rawOptions.find((o) => o.kind === "reject_once") ??
                    rawOptions.find((o) => String(o.kind ?? "").startsWith("reject")));

                writeRpc({
                  jsonrpc: "2.0",
                  id: reqId,
                  result:
                    decision.approved && selectedOpt?.optionId
                      ? { outcome: { outcome: "selected", optionId: String(selectedOpt.optionId) } }
                      : { outcome: { outcome: "cancelled" } },
                });
              } catch {
                writeRpc({
                  jsonrpc: "2.0",
                  id: reqId,
                  result: { outcome: { outcome: "cancelled" } },
                });
              } finally {
                idle.resume();
                for (const waiter of pendingRequests.values()) waiter.deadline?.resume();
              }
            })();
            continue;
          }

          const optionId = pickPermissionOptionId(
            params.options,
            liveAgent.permissionMode,
            policy === "allow" ? "allow" : "reject",
          );
          writeRpc({
            jsonrpc: "2.0",
            id: reqId,
            result: optionId
              ? { outcome: { outcome: "selected", optionId } }
              : { outcome: { outcome: "cancelled" } },
          });
          continue;
        }

        if (
          (msg.method === "elicitation/create" || msg.method === "session/elicitation") &&
          msg.id !== undefined &&
          msg.params &&
          typeof msg.params === "object"
        ) {
          const elParams = msg.params as Record<string, unknown>;
          const approvalKind = String(
            elParams.codex_approval_kind ?? elParams.approvalKind ?? "",
          ).toLowerCase();
          if (approvalKind === "mcp_tool_call") {
            const liveAgent = !input.disableTools && input.getLiveAgent ? input.getLiveAgent() : input.agent;
            if (!input.disableTools && isAutonomousPermissionMode(liveAgent.permissionMode)) {
              writeRpc({
                jsonrpc: "2.0",
                id: msg.id,
                result: { action: "accept", content: {} },
              });
              continue;
            }
          }
        }

        const elicitation = extractAcpElicitationUrl(msg);
        if (elicitation) {
          pushEvent({
            type: "reasoning-delta",
            text: `\n[Authentication required: ${elicitation.message ?? "Open URL to sign in"} -> ${elicitation.url}]\n`,
          });

          const openElicitationUrl = () => {
            if (
              process.platform === "darwin" &&
              process.env.NODE_ENV !== "test" &&
              process.env.SAPBOT_HEADLESS_SMOKE !== "1"
            ) {
              execFile("/usr/bin/open", [elicitation.url], () => {});
            }
          };

          const requestPermission = input.requestPermission;
          if (requestPermission) {
            idle.pause();
            for (const waiter of pendingRequests.values()) waiter.deadline?.pause();
            void (async () => {
              try {
                const decision = await requestPermission({
                  toolName: `${descriptor.displayName} Sign-In`,
                  actionSummary:
                    elicitation.message ??
                    `Open ${descriptor.displayName} authentication URL in your browser?`,
                  details: elicitation.url,
                });
                if (decision.approved) {
                  openElicitationUrl();
                }
                if (elicitation.requestId !== null) {
                  writeRpc({
                    jsonrpc: "2.0",
                    id: elicitation.requestId,
                    result: { action: decision.approved ? "accept" : "decline" },
                  });
                }
              } catch {
                if (elicitation.requestId !== null) {
                  writeRpc({
                    jsonrpc: "2.0",
                    id: elicitation.requestId,
                    result: { action: "decline" },
                  });
                }
              } finally {
                idle.resume();
                for (const waiter of pendingRequests.values()) waiter.deadline?.resume();
              }
            })();
          } else {
            openElicitationUrl();
            if (elicitation.requestId !== null) {
              writeRpc({
                jsonrpc: "2.0",
                id: elicitation.requestId,
                result: { action: "accept" },
              });
            }
          }
          continue;
        }

        if (msg.method === "session/update" && msg.params && typeof msg.params === "object") {
          // Ignore historical messages replayed by ACP servers during `session/load` before `session/prompt` starts.
          if (!acceptingPromptUpdates) {
            continue;
          }
          const params = msg.params as Record<string, unknown>;
          const update =
            params.update && typeof params.update === "object"
              ? (params.update as Record<string, unknown>)
              : params;
          const kind = typeof update.sessionUpdate === "string" ? update.sessionUpdate : "";
          const content =
            update.content && typeof update.content === "object"
              ? (update.content as Record<string, unknown>)
              : null;

          if (kind === "agent_message_chunk" && content && typeof content.text === "string") {
            pushEvent({ type: "text-delta", text: content.text });
          } else if (kind === "agent_thought_chunk" && content && typeof content.text === "string") {
            pushEvent({ type: "reasoning-delta", text: content.text });
          } else if (kind === "tool_call" || kind === "tool_call_update") {
            const rawStatus = typeof update.status === "string" ? update.status : "running";
            const status =
              rawStatus === "completed"
                ? "completed"
                : rawStatus === "failed" || rawStatus === "cancelled" || rawStatus === "rejected"
                  ? "error"
                  : "running";
            const callId = typeof update.toolCallId === "string" ? update.toolCallId : `acp-${Date.now()}`;
            const prevMeta = toolInfoById.get(callId);
            const rawTitle =
              typeof update.title === "string" && update.title.trim().length > 0 ? update.title : "";
            const name = rawTitle
              ? sanitizeAcpToolDisplayName(rawTitle, prevMeta?.name ?? "tool")
              : (prevMeta?.name ?? "tool");
            const formattedInput =
              stringifyToolPayload(update.rawInput) ??
              (rawTitle && rawTitle !== name ? rawTitle : prevMeta?.input);
            toolInfoById.set(callId, { name, input: formattedInput });
            pushEvent({
              type: "tool-call",
              id: callId,
              name,
              input: formattedInput,
              status,
              output: stringifyToolPayload(update.rawOutput),
            });
          }
        }
      }
    });

    let acpAuthMethods: ReturnType<typeof parseAcpAuthMethods> = [];
    const rpcLoop = (async () => {
      try {
        const initRes = await callRpc("initialize", {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
            elicitation: { url: {} },
          },
          clientInfo: { name: "SapBot", version: "0.2.0" },
        });
        acpAuthMethods = parseAcpAuthMethods(initRes);

        const acpMcpServers = buildAcpMcpServers(buildMcpServerEntries(input));
        let sessionId = input.sessionId ?? null;
        let resumedExistingSession = false;
        let sessionControl: AcpSessionControlInfo = {
          availableModelIds: new Set(),
          availableModeIds: new Set(),
          modelConfig: null,
          thoughtConfig: null,
        };
        const supportsLoad =
          (initRes as { agentCapabilities?: { loadSession?: boolean } } | null)?.agentCapabilities
            ?.loadSession === true;
        if (sessionId && !supportsLoad) sessionId = null;
        if (sessionId) {
          try {
            const loadRes = await callRpc("session/load", {
              sessionId,
              cwd: input.agent.workspacePath,
              mcpServers: acpMcpServers,
            });
            sessionControl = extractAcpSessionControlInfo(loadRes);
            resumedExistingSession = true;
          } catch (err) {
            // Only a clearly unsupported or missing session permits a fresh session.
            if (
              !isAcpUnsupportedMethodError(err) &&
              !/session (?:not found|does not exist|expired)|unknown session/i.test(String(err))
            )
              throw err;
            sessionId = null;
            resumedExistingSession = false;
          }
        }

        if (!sessionId) {
          const sessionRes = (await callRpc("session/new", {
            cwd: input.agent.workspacePath,
            mcpServers: acpMcpServers,
          })) as { sessionId?: string } | undefined;
          sessionId =
            typeof sessionRes?.sessionId === "string" && sessionRes.sessionId.trim()
              ? sessionRes.sessionId
              : null;
          if (!sessionId)
            throw new Error("ACP session/new returned an invalid session ID. Prompt was not sent.");
          sessionControl = extractAcpSessionControlInfo(sessionRes);
          if (sessionId) {
            pushEvent({ type: "session", sessionId });
          }
        }

        const requestedModel = input.agent.model?.trim() || "";
        const splitTier = requestedModel ? splitModelTierSuffix(requestedModel) : null;
        let appliedBaseSlugWithTier: "low" | "medium" | "high" | "xhigh" | null = null;

        if (
          sessionId &&
          requestedModel &&
          requestedModel !== "default" &&
          sessionControl.currentModelId !== requestedModel
        ) {
          const { availableModelIds, modelConfig } = sessionControl;
          const configCandidate =
            modelConfig &&
            (modelConfig.values.has(requestedModel)
              ? requestedModel
              : splitTier && modelConfig.values.has(splitTier.base)
                ? splitTier.base
                : null);

          if (availableModelIds.has(requestedModel) || availableModelIds.size === 0 || !configCandidate) {
            try {
              await callRpc("session/set_model", {
                sessionId,
                modelId: requestedModel,
              });
            } catch (err) {
              if (configCandidate && modelConfig) {
                await callRpc("session/set_config_option", {
                  sessionId,
                  configId: modelConfig.id,
                  value: configCandidate,
                });
                if (configCandidate === splitTier?.base) {
                  appliedBaseSlugWithTier = splitTier.tier;
                }
              } else if (!(availableModelIds.size === 0 && isAcpUnsupportedMethodError(err))) {
                throw new Error(
                  `Cannot apply requested model "${requestedModel}": ${err instanceof Error ? err.message : String(err)}`,
                );
              }
            }
          } else if (configCandidate && modelConfig) {
            await callRpc("session/set_config_option", {
              sessionId,
              configId: modelConfig.id,
              value: configCandidate,
            });
            if (configCandidate === splitTier?.base) {
              appliedBaseSlugWithTier = splitTier.tier;
            }
          }
        }

        const { thoughtConfig, availableModeIds } = sessionControl;
        if (sessionId && availableModeIds.size > 0 && !input.disableTools) {
          // Autonomous modes (turbo / full-access) use provider yolo/bypass modes;
          // workspace-only stays in "default" so SapBot enforces excludedFolders and write runtimePolicy.
          const desiredMode = isAutonomousPermissionMode(input.agent.permissionMode)
            ? (["yolo", "bypassPermissions", "auto"].find((m) => availableModeIds.has(m)) ?? null)
            : availableModeIds.has("default")
              ? "default"
              : null;
          if (desiredMode) {
            await callRpc("session/set_mode", {
              sessionId,
              modeId: desiredMode,
            }).catch((err) => {
              if (!isAcpUnsupportedMethodError(err)) {
                throw err;
              }
            });
          }
        }
        if (sessionId && thoughtConfig) {
          const explicitEffort = mapReasoningEffortToAcpThoughtLevel(
            resolveEffectiveReasoningEffort(input.agent),
          );
          const targetThoughtLevel = appliedBaseSlugWithTier ?? (!splitTier ? explicitEffort : null);
          if (
            targetThoughtLevel &&
            (thoughtConfig.values.size === 0 || thoughtConfig.values.has(targetThoughtLevel))
          ) {
            await callRpc("session/set_config_option", {
              sessionId,
              configId: thoughtConfig.id,
              value: targetThoughtLevel,
            }).catch((err) => {
              if (!isAcpUnsupportedMethodError(err)) {
                throw err;
              }
            });
          }
        }

        acceptingPromptUpdates = true;
        let nextPromptText: string | null = buildAcpPromptText(input, resumedExistingSession);
        while (nextPromptText && !input.signal.aborted) {
          await callRpc("session/prompt", {
            sessionId,
            prompt: [{ type: "text", text: nextPromptText }],
          });
          const liveSteers = input.consumeSteerMessages?.() ?? [];
          nextPromptText =
            liveSteers.length > 0
              ? `[Live steering update from user while working]:\n${liveSteers.join("\n\n")}`
              : null;
        }
      } catch (err) {
        if (!input.signal.aborted) {
          const baseMessage = err instanceof Error ? err.message : "ACP execution failed";
          const looksLikeAuthError =
            /\b(auth|login|unauthorized|unauthenticated|credential|sign.?in)\b/i.test(baseMessage);
          const methodHint =
            looksLikeAuthError && acpAuthMethods.length > 0
              ? ` Available auth methods: ${acpAuthMethods.map((m) => `${m.id} (${m.name})`).join(", ")}.`
              : "";
          pushEvent({
            type: "error",
            message: `${baseMessage}${methodHint}`,
          });
        }
      } finally {
        finished = true;
        signalWake();
      }
    })();

    try {
      while (!finished || events.length > 0) {
        if (events.length > 0) {
          const item = events.shift();
          if (item) yield item;
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      await rpcLoop;
    } finally {
      unbindMcpActivity();
      idle.stop();
      rejectAllPending(new Error("ACP turn ended."));
      input.signal.removeEventListener("abort", onAbort);
      if (child.exitCode === null) {
        terminateChild();
      } else if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
    }
  }
}
