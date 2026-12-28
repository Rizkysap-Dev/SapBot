import {
  getProviderCapabilities,
  isAutonomousPermissionMode,
  type ProviderAvailability,
  type ProviderDescriptor,
} from "@sapbot/contracts";
import { buildProviderAccountProcessConfig, ensureCodexAuthOverlay } from "./account-discovery.js";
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
  buildCodexMcpConfig,
  buildMcpServerEntries,
  resolveEffectiveReasoningEffort,
  resolveExternalCliToolPolicy,
} from "./mcp-config-helper.js";
import { syncProviderModels } from "./model-sync.js";

function buildCodexPrompt(input: TurnInput): string {
  const basePrompt = formatPromptWithAttachments(input.prompt, input.attachments);

  const parts: string[] = [];
  if (input.systemPrompt.trim().length > 0) {
    parts.push(`<system_instructions>\n${input.systemPrompt.trim()}\n</system_instructions>`);
  }
  if (!input.sessionId && input.history.length > 0) {
    const recent = input.history
      .slice(-12)
      .map((item) => `${item.role.toUpperCase()}: ${item.content}`)
      .join("\n\n");
    parts.push(`<conversation_history>\n${recent}\n</conversation_history>`);
  }
  parts.push(basePrompt);
  return parts.join("\n\n");
}

function diffText(seenById: Map<string, string>, id: string, nextText: string): string {
  const prev = seenById.get(id) ?? "";
  seenById.set(id, nextText);
  if (nextText.startsWith(prev)) {
    return nextText.slice(prev.length);
  }
  return nextText;
}

export function buildCodexExecArgs(input: TurnInput): string[] {
  const args: string[] = ["exec"];
  const imagePaths = input.attachments
    .filter((att) => att.mimeType.startsWith("image/"))
    .map((att) => att.path);
  const effectivePermissionMode = input.disableTools ? "ask" : input.agent.permissionMode;
  const cliPolicy = resolveExternalCliToolPolicy(input.agent, Boolean(input.disableTools));
  const useBypass =
    isAutonomousPermissionMode(effectivePermissionMode) &&
    cliPolicy.allowShell &&
    cliPolicy.allowWeb &&
    cliPolicy.allowWrite;

  if (input.sessionId) {
    args.push("resume", "--json", "--skip-git-repo-check");
    if (useBypass) {
      args.push("--dangerously-bypass-approvals-and-sandbox");
    } else {
      const readOnly = effectivePermissionMode === "ask" || !cliPolicy.allowWrite;
      args.push("-c", readOnly ? 'sandbox_mode="read-only"' : 'sandbox_mode="workspace-write"');
      if (!readOnly && !cliPolicy.allowWeb) {
        args.push("-c", "sandbox_workspace_write.network_access=false");
      }
      if (!cliPolicy.allowShell) {
        args.push("--disable", "shell_tool", "--disable", "unified_exec");
      }
      if (input.disableTools) {
        args.push("--disable", "view_image");
      }
      if (!cliPolicy.allowWeb) {
        args.push("-c", 'web_search="disabled"');
      }
    }
  } else {
    args.push("--json", "--skip-git-repo-check", "-C", input.agent.workspacePath);
    if (useBypass) {
      args.push("--dangerously-bypass-approvals-and-sandbox");
    } else {
      const readOnly = effectivePermissionMode === "ask" || !cliPolicy.allowWrite;
      args.push("-s", readOnly ? "read-only" : "workspace-write");
      if (!readOnly && !cliPolicy.allowWeb) {
        args.push("-c", "sandbox_workspace_write.network_access=false");
      }
      if (!cliPolicy.allowShell) {
        args.push("--disable", "shell_tool", "--disable", "unified_exec");
      }
      if (input.disableTools) {
        args.push("--disable", "view_image");
      }
      if (!cliPolicy.allowWeb) {
        args.push("-c", 'web_search="disabled"');
      }
      if (!readOnly) {
        for (const folder of input.agent.allowedFolders) {
          if (folder.trim()) {
            args.push("--add-dir", folder.trim());
          }
        }
      }
    }
  }

  if (input.agent.model) {
    args.push("-m", input.agent.model);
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
    const codexEffort =
      effectiveEffort === "minimal"
        ? "low"
        : effectiveEffort === "max" || effectiveEffort === "ultra"
          ? "xhigh"
          : effectiveEffort;
    args.push("-c", `model_reasoning_effort=${JSON.stringify(codexEffort)}`);
  }

  const codexMcp = buildCodexMcpConfig(buildMcpServerEntries(input));
  args.push(...codexMcp.args);

  for (const imgPath of imagePaths) {
    args.push("-i", imgPath);
  }

  if (input.sessionId) {
    args.push(input.sessionId);
  }
  args.push("-");
  return args;
}

export class CodexCliDriver implements ProviderDriver {
  readonly id = "codex-cli";

  constructor(private readonly options: { idleTimeoutMs?: number } = {}) {}

  async checkAvailability(
    descriptor: ProviderDescriptor,
    credential?: StoredProviderCredential | null,
    options?: CheckAvailabilityOptions,
  ): Promise<ProviderAvailability> {
    const binary = descriptor.cliBinary ?? "codex";
    const resolved = await resolveExecutable(binary);
    const hasKey = Boolean(credential?.apiKey || process.env.OPENAI_API_KEY);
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
        accountLabel: hasKey ? "OpenAI API Key" : null,
      };
    }

    const baseNote = sub.label
      ? `${sub.label} • ${version ?? "Codex CLI"}`
      : hasKey
        ? `API Key + ${version ?? "Codex CLI"}`
        : `${version ?? "Codex CLI installed"} — sign in or add ${descriptor.envKeyName ?? "API key"}`;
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
      accountLabel: sub.label ?? (hasKey ? "OpenAI API Key" : null),
    };
  }

  async *runTurn(descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
    const binary = descriptor.cliBinary ?? "codex";
    const resolved = await resolveExecutable(binary);
    if (!resolved) {
      yield {
        type: "error",
        message: `Codex CLI ("${binary}") was not found on PATH.`,
      };
      return;
    }

    const codexMcp = buildCodexMcpConfig(buildMcpServerEntries(input));
    const args = buildCodexExecArgs(input);

    if (input.accountProfileDir) {
      ensureCodexAuthOverlay(input.accountProfileDir);
    }
    const procCfg = buildProviderAccountProcessConfig("codex", input.accountProfileDir);
    const extraEnv: Record<string, string | undefined> = {
      ...procCfg.extraEnv,
      ...codexMcp.extraEnv,
    };
    const restrictProcess =
      Boolean(input.disableTools) || !isAutonomousPermissionMode(input.agent.permissionMode);
    const effectiveApiKey = input.apiKey || (!restrictProcess ? process.env.OPENAI_API_KEY : undefined);
    if (effectiveApiKey) {
      extraEnv.OPENAI_API_KEY = effectiveApiKey;
    }
    if (input.baseUrl) {
      extraEnv.OPENAI_BASE_URL = input.baseUrl;
    }

    const seenTextByItem = new Map<string, string>();
    const seenReasoningByItem = new Map<string, string>();
    let sawCompletion = false;
    let sawError = false;

    for await (const line of spawnStreamingLines({
      command: resolved,
      args,
      cwd: input.agent.workspacePath,
      stdinText: buildCodexPrompt(input),
      extraEnv,
      stripHostSecrets: restrictProcess,
      signal: input.signal,
      idleTimeoutMs: this.options.idleTimeoutMs,
      mcpBridge: input.mcpBridge,
    })) {
      const event = safeJsonParse(line);
      if (!event) continue;

      if (event.type === "thread.started" && typeof event.thread_id === "string") {
        yield { type: "session", sessionId: event.thread_id };
        continue;
      }

      if (
        (event.type === "item.started" || event.type === "item.updated" || event.type === "item.completed") &&
        event.item &&
        typeof event.item === "object"
      ) {
        const item = event.item as Record<string, unknown>;
        const itemId = typeof item.id === "string" ? item.id : "item";
        const itemType = typeof item.type === "string" ? item.type : "";
        const completed = event.type === "item.completed";

        if (itemType === "agent_message" && typeof item.text === "string") {
          const delta = diffText(seenTextByItem, itemId, item.text);
          if (delta.length > 0) {
            yield { type: "text-delta", text: delta };
          }
        } else if (itemType === "reasoning" && typeof item.text === "string") {
          const delta = diffText(seenReasoningByItem, itemId, item.text);
          if (delta.length > 0) {
            yield { type: "reasoning-delta", text: delta };
          }
        } else if (
          itemType === "command_execution" ||
          itemType === "mcp_tool_call" ||
          itemType === "file_change"
        ) {
          const status = completed ? (item.status === "failed" ? "error" : "completed") : "running";
          const name =
            itemType === "command_execution"
              ? "shell"
              : itemType === "file_change"
                ? "file_change"
                : typeof item.tool === "string"
                  ? item.tool
                  : "mcp_tool";
          yield {
            type: "tool-call",
            id: itemId,
            name,
            input: stringifyToolPayload(item.command ?? item.arguments ?? item.changes),
            status,
            output: stringifyToolPayload(item.aggregated_output ?? item.result),
          };
        }
        continue;
      }

      if (event.type === "turn.completed") {
        sawCompletion = true;
        if (!event.usage || typeof event.usage !== "object") continue;
        const usage = event.usage as Record<string, unknown>;
        yield {
          type: "usage",
          inputTokens: typeof usage.input_tokens === "number" ? usage.input_tokens : undefined,
          outputTokens: typeof usage.output_tokens === "number" ? usage.output_tokens : undefined,
        };
        continue;
      }

      if (event.type === "error" || event.type === "turn.failed") {
        sawError = true;
        const message =
          typeof event.message === "string"
            ? event.message
            : typeof event.error === "object" &&
                event.error &&
                typeof (event.error as Record<string, unknown>).message === "string"
              ? String((event.error as Record<string, unknown>).message)
              : "Codex turn failed";
        yield { type: "error", message };
      }
    }
    if (!input.signal.aborted && !sawCompletion && !sawError) {
      yield { type: "error", message: "Codex exited before turn.completed. The response may be incomplete." };
    }
  }
}
