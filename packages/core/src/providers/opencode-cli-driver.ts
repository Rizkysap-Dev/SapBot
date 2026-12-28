import {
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
  buildOpenCodeMcpConfigEnv,
  resolveEffectiveReasoningEffort,
  resolveExternalCliToolPolicy,
  writeOpenCodeMcpConfigFile,
} from "./mcp-config-helper.js";

/**
 * Resolves OpenCode `--variant` and `permission` config enforcing `fastMode`, `permissionMode`, and `runtimePolicy`.
 */
export function buildOpenCodePermissionConfig(
  input: Pick<TurnInput, "agent" | "disableTools">,
): Record<string, string> | undefined {
  const effectiveMode = input.disableTools ? "ask" : input.agent.permissionMode;
  if (input.disableTools) {
    return {
      "*": "deny",
      external_directory: "deny",
    };
  }
  const policy = resolveExternalCliToolPolicy(input.agent, false);
  if (effectiveMode === "ask") {
    return {
      "*": "deny",
      read: policy.allowRead ? "allow" : "deny",
      grep: policy.allowRead ? "allow" : "deny",
      glob: policy.allowRead ? "allow" : "deny",
      list: policy.allowRead ? "allow" : "deny",
      lsp: policy.allowRead ? "allow" : "deny",
      "sapbot*": "allow",
      edit: "deny",
      write: "deny",
      bash: "deny",
      webfetch: "deny",
      external_directory: "deny",
    };
  }
  if (effectiveMode === "workspace-only") {
    return {
      read: policy.allowRead ? "allow" : "deny",
      grep: policy.allowRead ? "allow" : "deny",
      glob: policy.allowRead ? "allow" : "deny",
      list: policy.allowRead ? "allow" : "deny",
      edit: policy.allowWrite ? "allow" : "deny",
      write: policy.allowWrite ? "allow" : "deny",
      bash: "deny",
      webfetch: "deny",
      external_directory: "deny",
    };
  }
  if (!policy.hasExplicitToolList) {
    return undefined;
  }
  return {
    read: policy.allowRead ? "allow" : "deny",
    grep: policy.allowRead ? "allow" : "deny",
    glob: policy.allowRead ? "allow" : "deny",
    list: policy.allowRead ? "allow" : "deny",
    edit: policy.allowWrite ? "allow" : "deny",
    write: policy.allowWrite ? "allow" : "deny",
    bash: policy.allowShell ? "allow" : "deny",
    webfetch: policy.allowWeb ? "allow" : "deny",
  };
}

import { syncProviderModels } from "./model-sync.js";

function buildOpenCodePrompt(input: TurnInput): string {
  const prompt = formatPromptWithAttachments(input.prompt, input.attachments);

  const sections: string[] = [];
  if (input.systemPrompt.trim().length > 0) {
    sections.push(`<system_instructions>\n${input.systemPrompt.trim()}\n</system_instructions>`);
  }
  if (!input.sessionId && input.history.length > 0) {
    const historyBlock = input.history
      .slice(-12)
      .map((entry) => `${entry.role.toUpperCase()}: ${entry.content}`)
      .join("\n\n");
    sections.push(`<conversation_history>\n${historyBlock}\n</conversation_history>`);
  }
  sections.push(prompt);
  return sections.join("\n\n");
}

function diffByKey(map: Map<string, string>, key: string, full: string): string {
  const prev = map.get(key) ?? "";
  map.set(key, full);
  return full.startsWith(prev) ? full.slice(prev.length) : full;
}

export class OpenCodeCliDriver implements ProviderDriver {
  readonly id = "opencode-cli";

  constructor(private readonly options: { idleTimeoutMs?: number } = {}) {}

  async checkAvailability(
    descriptor: ProviderDescriptor,
    credential?: StoredProviderCredential | null,
    options?: CheckAvailabilityOptions,
  ): Promise<ProviderAvailability> {
    const binary = descriptor.cliBinary ?? "opencode";
    const resolved = await resolveExecutable(binary);
    const sub = detectProviderSubscriptionStatus(descriptor.id);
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
        configured: false,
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
        authMethod: "none",
        accountLabel: null,
      };
    }

    const baseNote = sub.label
      ? `${sub.label} • ${version ?? "OpenCode CLI"}`
      : (version ?? "OpenCode CLI installed");
    return {
      id: descriptor.id,
      displayName: descriptor.displayName,
      transport: descriptor.transport,
      available: true,
      configured: true,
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
      authMethod: "subscription",
      accountLabel: sub.label ?? "Free Built-In Models",
    };
  }

  async *runTurn(descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
    const binary = descriptor.cliBinary ?? "opencode";
    const resolved = await resolveExecutable(binary);
    if (!resolved) {
      yield {
        type: "error",
        message: `OpenCode CLI ("${binary}") was not found on PATH.`,
      };
      return;
    }

    const args: string[] = ["run", "--format", "json", "--thinking"];
    if (input.sessionId) {
      args.push("--session", input.sessionId);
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
      const variant = effectiveEffort === "ultra" ? "max" : effectiveEffort;
      args.push("--variant", variant);
    }

    const isFullAccess = !input.disableTools && isAutonomousPermissionMode(input.agent.permissionMode);
    const procCfg = buildProviderAccountProcessConfig("opencode", input.accountProfileDir);
    const extraEnv: Record<string, string | undefined> = { ...procCfg.extraEnv };
    const mcpConfigJson = buildOpenCodeMcpConfigEnv(
      buildMcpServerEntries(input),
      isFullAccess ? process.env.OPENCODE_CONFIG_CONTENT : undefined,
    );
    let mergedConfig: Record<string, unknown> = {};
    if (mcpConfigJson) {
      try {
        const parsed = JSON.parse(mcpConfigJson) as Record<string, unknown>;
        if (parsed && typeof parsed === "object") mergedConfig = parsed;
      } catch {
        mergedConfig = {};
      }
    }
    const openCodePerm = buildOpenCodePermissionConfig(input);
    if (openCodePerm) {
      mergedConfig.permission = openCodePerm;
    }
    const openCodeConfigFile = writeOpenCodeMcpConfigFile(mergedConfig);
    if (openCodeConfigFile.configPath) {
      extraEnv.OPENCODE_CONFIG = openCodeConfigFile.configPath;
    }
    const effectiveApiKey = input.apiKey || (isFullAccess ? process.env.OPENAI_API_KEY : undefined);
    if (effectiveApiKey) {
      extraEnv.OPENAI_API_KEY = effectiveApiKey;
    }

    let emittedSession = false;
    const seenText = new Map<string, string>();
    const seenReasoning = new Map<string, string>();
    let sawCompletion = false;
    let sawError = false;

    try {
      for await (const line of spawnStreamingLines({
        command: resolved,
        args,
        cwd: input.agent.workspacePath,
        stdinText: buildOpenCodePrompt(input),
        extraEnv,
        stripHostSecrets: !isFullAccess,
        signal: input.signal,
        idleTimeoutMs: this.options.idleTimeoutMs,
        mcpBridge: input.mcpBridge,
      })) {
        const event = safeJsonParse(line);
        if (!event) continue;

        if (typeof event.sessionID === "string" && !emittedSession) {
          emittedSession = true;
          yield { type: "session", sessionId: event.sessionID };
        }

        const part =
          event.part && typeof event.part === "object" ? (event.part as Record<string, unknown>) : null;
        const partId = part && typeof part.id === "string" ? part.id : "part";
        if (event.type === "step_start") sawCompletion = false;

        if (event.type === "text" && part && typeof part.text === "string") {
          const delta = diffByKey(seenText, partId, part.text);
          if (delta.length > 0) {
            yield { type: "text-delta", text: delta };
          }
          continue;
        }

        if (event.type === "reasoning" && part && typeof part.text === "string") {
          const delta = diffByKey(seenReasoning, partId, part.text);
          if (delta.length > 0) {
            yield { type: "reasoning-delta", text: delta };
          }
          continue;
        }

        if (event.type === "tool_use" && part) {
          const state =
            part.state && typeof part.state === "object" ? (part.state as Record<string, unknown>) : {};
          const rawStatus = typeof state.status === "string" ? state.status : "running";
          const status =
            rawStatus === "completed" ? "completed" : rawStatus === "error" ? "error" : "running";
          yield {
            type: "tool-call",
            id: typeof part.callID === "string" ? part.callID : partId,
            name: typeof part.tool === "string" ? part.tool : "tool",
            input: stringifyToolPayload(state.input),
            status,
            output: stringifyToolPayload(state.output),
          };
          continue;
        }

        if (event.type === "step_finish" && part) {
          // A tool-calls step still needs a following model response.
          sawCompletion =
            part.reason === "stop" || part.reason === "length" || part.reason === "content-filter";
          if (!part.tokens || typeof part.tokens !== "object") continue;
          const tokens = part.tokens as Record<string, unknown>;
          yield {
            type: "usage",
            inputTokens: typeof tokens.input === "number" ? tokens.input : undefined,
            outputTokens: typeof tokens.output === "number" ? tokens.output : undefined,
          };
          continue;
        }

        if (event.type === "error") {
          sawError = true;
          const message =
            typeof event.error === "object" &&
            event.error &&
            typeof (event.error as Record<string, unknown>).message === "string"
              ? String((event.error as Record<string, unknown>).message)
              : typeof event.message === "string"
                ? event.message
                : "OpenCode error";
          yield { type: "error", message };
        }
      }
      if (!input.signal.aborted && !sawCompletion && !sawError) {
        yield {
          type: "error",
          message: "OpenCode exited before a final step_finish. The response may be incomplete.",
        };
      }
    } finally {
      openCodeConfigFile.cleanup();
    }
  }
}
