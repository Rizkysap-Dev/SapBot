import {
  getProviderCapabilities,
  isAutonomousPermissionMode,
  type ProviderAvailability,
  type ProviderDescriptor,
} from "@sapbot/contracts";
import { buildProviderAccountProcessConfig } from "./account-discovery.js";
import { detectProviderSubscriptionStatus, readCommandVersion, resolveExecutable } from "./cli-discovery.js";
import {
  type CheckAvailabilityOptions,
  formatPromptWithAttachments,
  type ProviderDriver,
  type StoredProviderCredential,
  safeJsonParse,
  spawnStreamingLines,
  stringifyToolPayload,
  type TurnEvent,
  type TurnInput,
} from "./driver.js";
import {
  buildMcpServerEntries,
  resolveEffectiveReasoningEffort,
  resolveExternalCliToolPolicy,
  writeClaudeMcpConfigFile,
} from "./mcp-config-helper.js";
import { syncProviderModels } from "./model-sync.js";

function extractHistoryTranscript(input: TurnInput): string {
  if (input.sessionId || input.history.length === 0) {
    return "";
  }
  const recent = input.history.slice(-12);
  const lines = recent.map((item) => `${item.role.toUpperCase()}: ${item.content}`);
  return `\n\n[Prior conversation context]\n${lines.join("\n\n")}`;
}

export function buildClaudeCliArgs(
  input: TurnInput,
  mcpConfigPath?: string | null,
): { args: string[]; promptText: string } {
  const args: string[] = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];

  if (input.sessionId) {
    args.push("--resume", input.sessionId);
  }

  if (input.agent.model) {
    args.push("--model", input.agent.model);
  }

  const effectiveEffort = resolveEffectiveReasoningEffort(input.agent);
  if (
    effectiveEffort === "minimal" ||
    effectiveEffort === "low" ||
    effectiveEffort === "medium" ||
    effectiveEffort === "high" ||
    effectiveEffort === "xhigh" ||
    effectiveEffort === "max" ||
    effectiveEffort === "ultra"
  ) {
    const claudeEffort =
      effectiveEffort === "minimal" ? "low" : effectiveEffort === "ultra" ? "max" : effectiveEffort;
    args.push("--effort", claudeEffort);
  }

  const systemAddition =
    `${input.systemPrompt}${input.sessionId ? "" : extractHistoryTranscript(input)}`.trim();
  let promptText = formatPromptWithAttachments(input.prompt, input.attachments);
  if (systemAddition.length > 0) {
    if (systemAddition.length > 65_536) {
      promptText = `<system_instructions>\n${systemAddition}\n</system_instructions>\n\n${promptText}`;
    } else {
      args.push("--append-system-prompt", systemAddition);
    }
  }

  const toolsDisabled = Boolean(input.disableTools);
  const cliPolicy = resolveExternalCliToolPolicy(input.agent, toolsDisabled);
  const disallowedTools: string[] = [];

  if (toolsDisabled) {
    args.push("--permission-mode", "default", "--tools", "", "--strict-mcp-config");
  } else {
    if (isAutonomousPermissionMode(input.agent.permissionMode)) {
      args.push("--dangerously-skip-permissions");
    } else if (input.agent.permissionMode === "ask") {
      args.push("--permission-mode", "default");
      for (const folder of input.agent.allowedFolders) {
        if (folder.trim()) args.push("--add-dir", folder.trim());
      }
    } else {
      args.push("--permission-mode", "acceptEdits");
      for (const folder of input.agent.allowedFolders) {
        if (folder.trim()) args.push("--add-dir", folder.trim());
      }
    }

    if (!cliPolicy.allowShell) disallowedTools.push("Bash");
    if (!cliPolicy.allowWeb) disallowedTools.push("WebFetch", "WebSearch");
    if (cliPolicy.hasExplicitToolList && !cliPolicy.allowWrite) {
      disallowedTools.push("Edit", "Write", "MultiEdit", "NotebookEdit");
    }
    if (cliPolicy.hasExplicitToolList && !cliPolicy.allowRead) {
      disallowedTools.push("Read", "Grep", "Glob", "LS");
    }
    if (disallowedTools.length > 0) {
      args.push("--disallowedTools", disallowedTools.join(","));
    }
  }

  if (mcpConfigPath) {
    args.push("--mcp-config", mcpConfigPath);
  }

  return { args, promptText };
}

export class ClaudeCliDriver implements ProviderDriver {
  readonly id = "claude-cli";

  constructor(private readonly options: { idleTimeoutMs?: number } = {}) {}

  async checkAvailability(
    descriptor: ProviderDescriptor,
    credential?: StoredProviderCredential | null,
    options?: CheckAvailabilityOptions,
  ): Promise<ProviderAvailability> {
    const binary = descriptor.cliBinary ?? "claude";
    const resolved = await resolveExecutable(binary);
    const hasKey = Boolean(credential?.apiKey || process.env.ANTHROPIC_API_KEY);
    const sub = detectProviderSubscriptionStatus(descriptor.id, options?.accountProfileDir);
    const caps = getProviderCapabilities(descriptor.id);
    const configured = Boolean(sub.signedIn || hasKey || caps.noAuthRequired);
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
        modelSource: synced.source,
        modelsUpdatedAt: synced.updatedAt,
        compatibilityStatus: synced.compatibilityStatus,
        compatibilityNote: synced.compatibilityNote,
        note: `CLI "${binary}" not found in PATH — click Install CLI`,
        authMethod: hasKey ? "api-key" : "none",
        accountLabel: hasKey ? "Anthropic API Key" : null,
      };
    }

    const baseNote = sub.label
      ? `${sub.label} • ${version ?? "CLI ready"}`
      : hasKey
        ? `API Key + ${version ?? "Claude Code CLI"}`
        : `${version ?? "Claude Code CLI installed"} — sign in or add ${descriptor.envKeyName ?? "API key"}`;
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
      modelSource: synced.source,
      modelsUpdatedAt: synced.updatedAt,
      compatibilityStatus: synced.compatibilityStatus,
      compatibilityNote: synced.compatibilityNote,
      note: synced.compatibilityNote ? `${baseNote} • ${synced.compatibilityNote}` : baseNote,
      authMethod: sub.signedIn ? "subscription" : hasKey ? "api-key" : "none",
      accountLabel: sub.label ?? (hasKey ? "Anthropic API Key" : null),
    };
  }

  async *runTurn(descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
    const binary = descriptor.cliBinary ?? "claude";
    const resolved = await resolveExecutable(binary);
    if (!resolved) {
      yield {
        type: "error",
        message: `Claude Code CLI ("${binary}") was not found on PATH.`,
      };
      return;
    }

    const toolsDisabled = Boolean(input.disableTools);
    const procCfg = buildProviderAccountProcessConfig("claude", input.accountProfileDir);
    const extraEnv: Record<string, string | undefined> = { ...procCfg.extraEnv };
    const effectiveApiKey =
      input.apiKey ||
      (!toolsDisabled && isAutonomousPermissionMode(input.agent.permissionMode)
        ? process.env.ANTHROPIC_API_KEY
        : undefined);
    if (effectiveApiKey) {
      extraEnv.ANTHROPIC_API_KEY = effectiveApiKey;
    }
    if (input.baseUrl) {
      extraEnv.ANTHROPIC_BASE_URL = input.baseUrl;
    }

    const mcpConfig = writeClaudeMcpConfigFile(buildMcpServerEntries(input));
    const { args, promptText } = buildClaudeCliArgs(input, mcpConfig.configPath);

    let emittedSession = false;
    let streamedTextLen = 0;
    let sawCompletion = false;
    let sawError = false;
    let activeBlocks = new Map<number, string>();
    const textByMessage = new Map<string, Map<number, string>>();
    const toolCallsById = new Map<string, { name: string; input?: string }>();

    try {
      for await (const line of spawnStreamingLines({
        command: resolved,
        args,
        cwd: input.agent.workspacePath,
        stdinText: promptText,
        extraEnv,
        stripHostSecrets: toolsDisabled || !isAutonomousPermissionMode(input.agent.permissionMode),
        signal: input.signal,
        idleTimeoutMs: this.options.idleTimeoutMs,
        mcpBridge: input.mcpBridge,
      })) {
        const event = safeJsonParse(line);
        if (!event) continue;

        const sessionId = typeof event.session_id === "string" ? event.session_id : null;
        if (sessionId && !emittedSession) {
          emittedSession = true;
          yield { type: "session", sessionId };
        }

        if (event.type === "stream_event" && event.event && typeof event.event === "object") {
          const inner = event.event as Record<string, unknown>;
          if (inner.type === "message_start") {
            const message = inner.message as { id?: string } | undefined;
            activeBlocks = message?.id ? (textByMessage.get(message.id) ?? new Map()) : new Map();
            if (message?.id) textByMessage.set(message.id, activeBlocks);
          }
          if (inner.type === "content_block_delta" && inner.delta && typeof inner.delta === "object") {
            const delta = inner.delta as Record<string, unknown>;
            if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text.length > 0) {
              const index = typeof inner.index === "number" ? inner.index : 0;
              activeBlocks.set(index, (activeBlocks.get(index) ?? "") + delta.text);
              streamedTextLen += delta.text.length;
              yield { type: "text-delta", text: delta.text };
            } else if (
              delta.type === "thinking_delta" &&
              typeof delta.thinking === "string" &&
              delta.thinking.length > 0
            ) {
              yield { type: "reasoning-delta", text: delta.thinking };
            }
          }
          continue;
        }

        if (event.type === "assistant" && event.message && typeof event.message === "object") {
          const msg = event.message as { id?: string; content?: unknown[] };
          const messageBlocks = msg.id ? (textByMessage.get(msg.id) ?? activeBlocks) : activeBlocks;
          const blocks = Array.isArray(msg.content) ? msg.content : [];
          for (const [index, rawBlock] of blocks.entries()) {
            if (!rawBlock || typeof rawBlock !== "object") continue;
            const block = rawBlock as Record<string, unknown>;
            if (block.type === "tool_use") {
              const callId = typeof block.id === "string" ? block.id : `tool-${Date.now()}`;
              const name = typeof block.name === "string" ? block.name : "tool";
              const formattedInput = stringifyToolPayload(block.input);
              toolCallsById.set(callId, { name, input: formattedInput });
              yield {
                type: "tool-call",
                id: callId,
                name,
                input: formattedInput,
                status: "running",
              };
            } else if (block.type === "text" && typeof block.text === "string") {
              const previous = messageBlocks.get(index) ?? "";
              const remaining = block.text.startsWith(previous) ? block.text.slice(previous.length) : "";
              messageBlocks.set(index, block.text);
              if (remaining) {
                streamedTextLen += remaining.length;
                yield { type: "text-delta", text: remaining };
              }
            }
          }
          if (msg.id) textByMessage.set(msg.id, messageBlocks);
          activeBlocks = new Map();
          continue;
        }

        if (event.type === "user" && event.message && typeof event.message === "object") {
          const msg = event.message as { content?: unknown[] };
          const blocks = Array.isArray(msg.content) ? msg.content : [];
          for (const rawBlock of blocks) {
            if (!rawBlock || typeof rawBlock !== "object") continue;
            const block = rawBlock as Record<string, unknown>;
            if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
              const meta = toolCallsById.get(block.tool_use_id);
              yield {
                type: "tool-call",
                id: block.tool_use_id,
                name: meta?.name ?? "tool",
                input: meta?.input,
                status: block.is_error === true ? "error" : "completed",
                output: stringifyToolPayload(block.content),
              };
            }
          }
          continue;
        }

        if (event.type === "error") {
          sawError = true;
          const errObj =
            event.error && typeof event.error === "object" ? (event.error as Record<string, unknown>) : null;
          const message =
            (typeof errObj?.message === "string" && errObj.message.trim() ? errObj.message : null) ??
            (typeof event.message === "string" && event.message.trim() ? event.message : null) ??
            (Array.isArray(event.errors) && event.errors.length > 0
              ? event.errors.map((item) => String(item)).join("; ")
              : null) ??
            "Claude Code error";
          yield { type: "error", message };
          continue;
        }

        if (event.type === "result") {
          sawCompletion = true;
          const errorsArray = Array.isArray(event.errors)
            ? event.errors.map((item) => String(item)).filter(Boolean)
            : [];
          const errObj =
            event.error && typeof event.error === "object" ? (event.error as Record<string, unknown>) : null;
          if (event.is_error === true) {
            const message =
              (typeof event.result === "string" && event.result.trim() ? event.result : null) ??
              (errorsArray.length > 0 ? errorsArray.join("; ") : null) ??
              (typeof errObj?.message === "string" && errObj.message.trim() ? errObj.message : null) ??
              "Claude Code returned an error";
            yield { type: "error", message };
          } else if (typeof event.result === "string" && streamedTextLen === 0 && event.result.length > 0) {
            yield { type: "text-delta", text: event.result };
          }
          if (event.usage && typeof event.usage === "object") {
            const usage = event.usage as Record<string, unknown>;
            yield {
              type: "usage",
              inputTokens: typeof usage.input_tokens === "number" ? usage.input_tokens : undefined,
              outputTokens: typeof usage.output_tokens === "number" ? usage.output_tokens : undefined,
            };
          }
        }
      }
      if (!input.signal.aborted && !sawCompletion && !sawError) {
        yield {
          type: "error",
          message: "Claude Code exited before its result event. The response may be incomplete.",
        };
      }
    } finally {
      mcpConfig.cleanup();
    }
  }
}
