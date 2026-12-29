import type { ProviderAvailability, ProviderDescriptor } from "@sapbot/contracts";
import { assertSafeProviderEndpointUrl } from "../tools/network-security.js";
import {
  type CheckAvailabilityOptions,
  formatPromptWithAttachments,
  loadVisionImageAttachments,
  type ProviderDriver,
  type StoredProviderCredential,
  type TurnEvent,
  type TurnInput,
} from "./driver.js";
import { selectHistoryMessagesForContext } from "./history-window.js";
import {
  condenseToolResultForLlm,
  parseAndRepairToolArgsJson,
  StreamingRepetitionGuard,
  ToolCallLoopDetector,
} from "./loop-guard.js";
import { syncProviderModels } from "./model-sync.js";
import { fetchProviderEndpoint } from "./provider-http.js";
import { DEFAULT_PROVIDER_IDLE_TIMEOUT_MS } from "./provider-idle-watchdog.js";
import { partitionToolCallWaves } from "./tool-parallelism.js";

type AnthropicCacheControl = { type: "ephemeral"; ttl?: "1h" };

type AnthropicContentBlock =
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string }
  | { type: "text"; text: string; cache_control?: AnthropicCacheControl }
  | {
      type: "image";
      source: {
        type: "base64";
        media_type: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
        data: string;
      };
      cache_control?: AnthropicCacheControl;
    }
  | {
      type: "tool_use";
      id: string;
      name: string;
      input: Record<string, unknown>;
      cache_control?: AnthropicCacheControl;
    }
  | {
      type: "tool_result";
      tool_use_id: string;
      content: string;
      is_error?: boolean;
      cache_control?: AnthropicCacheControl;
    };

interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | AnthropicContentBlock[];
}

interface PendingToolBlock {
  index: number;
  id: string;
  name: string;
  inputJson: string;
}

function resolveMessagesEndpoint(baseUrl: string | null | undefined, defaultBaseUrl: string | null): string {
  const raw = (baseUrl?.trim() || defaultBaseUrl || "https://api.anthropic.com/v1").replace(/\/+$/, "");
  if (raw.endsWith("/messages")) return raw;
  if (raw.endsWith("/v1")) return `${raw}/messages`;
  return `${raw}/v1/messages`;
}

function pushMergedMessage(messages: AnthropicMessage[], next: AnthropicMessage): void {
  const last = messages[messages.length - 1];
  if (!last || last.role !== next.role) {
    messages.push(next);
    return;
  }

  const toBlocks = (c: string | AnthropicContentBlock[]): AnthropicContentBlock[] =>
    typeof c === "string" ? (c ? [{ type: "text", text: c }] : []) : c;

  last.content = [...toBlocks(last.content), ...toBlocks(next.content)];
}

function buildCachedAnthropicMessages(
  messages: readonly AnthropicMessage[],
  cacheControl: AnthropicCacheControl,
): AnthropicMessage[] {
  if (messages.length < 2) {
    return [...messages];
  }
  const targetIdx = messages.length - 2;
  const target = messages[targetIdx];
  if (!target) {
    return [...messages];
  }

  let patchedTarget: AnthropicMessage | null = null;
  if (typeof target.content === "string") {
    if (target.content.length > 0) {
      patchedTarget = {
        role: target.role,
        content: [{ type: "text", text: target.content, cache_control: cacheControl }],
      };
    }
  } else if (target.content.length > 0) {
    const blocks = target.content.map((b) => ({ ...b }));
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const blk = blocks[i];
      if (blk && blk.type !== "thinking" && blk.type !== "redacted_thinking") {
        blocks[i] = { ...blk, cache_control: cacheControl };
        patchedTarget = { role: target.role, content: blocks };
        break;
      }
    }
  }

  if (!patchedTarget) {
    return [...messages];
  }
  return messages.map((msg, idx) => (idx === targetIdx ? patchedTarget : msg));
}

function buildInitialMessages(input: TurnInput): AnthropicMessage[] {
  const messages: AnthropicMessage[] = [];
  for (const item of selectHistoryMessagesForContext(input.history, {
    maxContextTokens: input.contextWindowTokens,
  })) {
    if (item.role === "assistant") {
      pushMergedMessage(messages, { role: "assistant", content: item.content });
    } else if (item.role === "system") {
      pushMergedMessage(messages, { role: "user", content: `[System context]: ${item.content}` });
    } else {
      pushMergedMessage(messages, { role: "user", content: item.content });
    }
  }

  // Ensure initial history ends cleanly or doesn't start with an assistant message
  while (messages.length > 0 && messages[0]?.role !== "user") {
    messages.shift();
  }

  const promptText = formatPromptWithAttachments(input.prompt, input.attachments);
  const visionImages = loadVisionImageAttachments(input.attachments);
  if (visionImages.length > 0) {
    const blocks: AnthropicContentBlock[] = visionImages.map((img) => ({
      type: "image",
      source: {
        type: "base64",
        media_type: img.mimeType,
        data: img.base64Data,
      },
    }));
    blocks.push({ type: "text", text: promptText });
    pushMergedMessage(messages, { role: "user", content: blocks });
  } else {
    pushMergedMessage(messages, {
      role: "user",
      content: promptText,
    });
  }
  return messages;
}

export class AnthropicApiDriver implements ProviderDriver {
  readonly id = "anthropic-api";

  constructor(private readonly options: { idleTimeoutMs?: number } = {}) {}

  async checkAvailability(
    descriptor: ProviderDescriptor,
    credential?: StoredProviderCredential | null,
    options?: CheckAvailabilityOptions,
  ): Promise<ProviderAvailability> {
    const apiKey =
      credential?.apiKey ?? (descriptor.envKeyName ? process.env[descriptor.envKeyName] : undefined);
    const hasKey = Boolean(apiKey && apiKey.trim().length > 0);
    const synced = await syncProviderModels(descriptor, {
      credential,
      accountProfileDir: options?.accountProfileDir,
      forceRefresh: options?.forceRefresh,
    });
    return {
      id: descriptor.id,
      displayName: descriptor.displayName,
      transport: descriptor.transport,
      available: true,
      configured: hasKey,
      binaryPath: null,
      version: null,
      models: synced.models,
      modelLabels: synced.labels,
      modelBadges: synced.badges,
      modelSource: synced.source,
      modelsUpdatedAt: synced.updatedAt,
      note: hasKey
        ? `Anthropic API Key configured (${descriptor.defaultModel})`
        : `Add ${descriptor.envKeyName ?? "ANTHROPIC_API_KEY"} in Settings`,
      authMethod: hasKey ? "api-key" : "none",
      accountLabel: hasKey ? "Anthropic API Key" : null,
    };
  }

  async *runTurn(descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
    const apiKey =
      input.apiKey ?? (descriptor.envKeyName ? process.env[descriptor.envKeyName] : undefined) ?? null;
    if (descriptor.requiresApiKey && !apiKey) {
      yield {
        type: "error",
        message: `${descriptor.displayName} requires an API key. Configure it in Settings -> Providers.`,
      };
      return;
    }

    const endpoint = resolveMessagesEndpoint(
      input.baseUrl ?? input.customProvider?.baseUrl,
      descriptor.defaultBaseUrl,
    );
    try {
      await assertSafeProviderEndpointUrl(endpoint, { resolveDns: false });
    } catch (err) {
      yield {
        type: "error",
        message: err instanceof Error ? err.message : `Invalid provider endpoint: ${endpoint}`,
      };
      return;
    }
    const model = input.agent.model || input.customProvider?.defaultModel || descriptor.defaultModel;
    if (!model) {
      yield {
        type: "error",
        message: `${descriptor.displayName} requires a model ID.`,
      };
      return;
    }

    const maxTurns = Math.min(200, Math.max(1, input.maxTurnLimit ?? 16));
    const messages = buildInitialMessages(input);
    let endpointHostname = "";
    try {
      endpointHostname = new URL(endpoint).hostname.toLowerCase();
    } catch {
      endpointHostname = "";
    }
    const isOfficialAnthropic = endpointHostname === "api.anthropic.com";
    const cacheTtl = input.promptCacheTtl ?? "5m";
    const usePromptCache = isOfficialAnthropic && cacheTtl !== "off";
    const toolLoopDetector = new ToolCallLoopDetector();

    const MID_TURN_TOOL_KEEP_RECENT = 6;

    function pruneOlderAnthropicToolResults(
      messages: AnthropicMessage[],
      contextWindowTokens?: number,
    ): number {
      const maxChars = Math.min(
        360_000,
        Math.max(80_000, Math.floor((contextWindowTokens ?? 128_000) * 2.2)),
      );
      let totalChars = 0;
      const toolResultIndices: number[] = [];
      for (let i = 0; i < messages.length; i += 1) {
        const msg = messages[i];
        if (!msg) continue;
        if (typeof msg.content === "string") {
          totalChars += msg.content.length;
        } else if (Array.isArray(msg.content)) {
          let hasToolResult = false;
          for (const blk of msg.content) {
            if (blk.type === "tool_result") {
              hasToolResult = true;
              totalChars += blk.content.length;
            } else if (blk.type === "text") {
              totalChars += blk.text.length;
            } else if (blk.type === "thinking") {
              totalChars += blk.thinking.length;
            } else if (blk.type === "tool_use") {
              totalChars += JSON.stringify(blk.input ?? {}).length;
            }
          }
          if (hasToolResult) toolResultIndices.push(i);
        }
      }
      if (totalChars <= maxChars || toolResultIndices.length <= MID_TURN_TOOL_KEEP_RECENT) {
        return 0;
      }
      let prunedBlocks = 0;
      const pruneUntil = toolResultIndices.length - MID_TURN_TOOL_KEEP_RECENT;
      for (let k = 0; k < pruneUntil && totalChars > maxChars * 0.78; k += 1) {
        const msgIdx = toolResultIndices[k];
        const msg = msgIdx !== undefined ? messages[msgIdx] : undefined;
        if (!msg || !Array.isArray(msg.content)) continue;
        for (const blk of msg.content) {
          if (blk.type === "tool_result" && blk.content.length > 360) {
            const before = blk.content.length;
            blk.content = `${blk.content.slice(0, 240)}\n...[pruned ${before - 240} chars mid-turn to preserve context window]`;
            totalChars -= before - blk.content.length;
            prunedBlocks += 1;
          }
        }
      }
      return prunedBlocks;
    }

    for (let turn = 0; turn < maxTurns; turn += 1) {
      if (input.signal.aborted) {
        return;
      }
      if (turn >= MID_TURN_TOOL_KEEP_RECENT) {
        pruneOlderAnthropicToolResults(messages, input.contextWindowTokens);
      }

      const cacheControl: AnthropicCacheControl | undefined = usePromptCache
        ? cacheTtl === "1h"
          ? { type: "ephemeral", ttl: "1h" }
          : { type: "ephemeral" }
        : undefined;

      const activeOpenAiTools = input.getOpenAiTools ? input.getOpenAiTools() : input.openAiTools;
      const canCallTools = Boolean(input.executeTool && activeOpenAiTools && activeOpenAiTools.length > 0);
      const anthropicTools = canCallTools
        ? activeOpenAiTools?.map((tool, index, arr) => ({
            name: tool.function.name,
            description: tool.function.description,
            input_schema: tool.function.parameters ?? { type: "object", properties: {} },
            ...(cacheControl && index === arr.length - 1 ? { cache_control: cacheControl } : {}),
          }))
        : undefined;

      const effort = input.agent.reasoningEffort;
      const enableThinking =
        isOfficialAnthropic &&
        !input.agent.fastMode &&
        !input.agent.ultrafast &&
        (effort === "high" || effort === "xhigh" || effort === "max" || effort === "ultra") &&
        /claude-(?:3-7|sonnet-4|opus-4|sonnet-5|opus-5)/i.test(model);

      const budgetTokens = effort === "high" ? 2048 : 4096;
      const bodyPayload: Record<string, unknown> = {
        model,
        max_tokens: enableThinking ? 12288 : 8192,
        stream: true,
        messages: cacheControl ? buildCachedAnthropicMessages(messages, cacheControl) : messages,
      };
      if (input.systemPrompt.trim() || input.turnContext?.trim()) {
        if (cacheControl) {
          const systemBlocks: Array<{ type: "text"; text: string; cache_control?: AnthropicCacheControl }> =
            [];
          if (input.systemPrompt.trim()) {
            systemBlocks.push({
              type: "text",
              text: input.systemPrompt.trim(),
              cache_control: cacheControl,
            });
          }
          if (input.turnContext?.trim()) {
            systemBlocks.push({
              type: "text",
              text: input.turnContext.trim(),
            });
          }
          bodyPayload.system = systemBlocks;
        } else {
          bodyPayload.system = [input.systemPrompt.trim(), input.turnContext?.trim() ?? ""]
            .filter(Boolean)
            .join("\n\n");
        }
      }
      if (anthropicTools && anthropicTools.length > 0) {
        bodyPayload.tools = anthropicTools;
        bodyPayload.tool_choice = { type: "auto" };
      }
      if (enableThinking) {
        bodyPayload.thinking = { type: "enabled", budget_tokens: budgetTokens };
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
      };
      if (apiKey) {
        headers["x-api-key"] = apiKey;
      }
      if (usePromptCache && cacheTtl === "1h") {
        headers["anthropic-beta"] = "extended-cache-ttl-2025-04-11";
      }

      const effectiveIdleTimeoutMs = this.options.idleTimeoutMs ?? DEFAULT_PROVIDER_IDLE_TIMEOUT_MS;
      const timeoutLabelSec = Math.max(1, Math.round(effectiveIdleTimeoutMs / 1000));
      const idleController = new AbortController();
      let idleTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        idleController.abort(
          new Error(`Anthropic stream timed out after ${timeoutLabelSec}s of inactivity.`),
        );
      }, effectiveIdleTimeoutMs);
      idleTimer.unref();
      const resetIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          idleController.abort(
            new Error(`Anthropic stream timed out after ${timeoutLabelSec}s of inactivity.`),
          );
        }, effectiveIdleTimeoutMs);
        idleTimer.unref();
      };
      const clearIdleTimer = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
      };

      let response: Response;
      try {
        const requestSignal = AbortSignal.any([input.signal, idleController.signal]);
        response = await fetchProviderEndpoint(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(bodyPayload),
          signal: requestSignal,
        });
      } catch (err) {
        clearIdleTimer();
        if (input.signal.aborted) return;
        yield {
          type: "error",
          message: err instanceof Error ? err.message : `Failed to connect to ${endpoint}`,
        };
        return;
      }

      if (!response.ok || !response.body) {
        const errText = await response.text().catch(() => "");
        clearIdleTimer();
        yield {
          type: "error",
          message: `${descriptor.displayName} HTTP ${response.status}: ${errText.slice(0, 400)}`,
        };
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let turnText = "";
      let inputTokens = 0;
      let cacheCreationTokens = 0;
      let cacheReadTokens = 0;
      let reportedInputTokens = false;
      let outputTokens = 0;
      let sawStreamError = false;
      let sawCompletion = false;
      let stopReason: string | null = null;
      let repetitionHalted = false;
      const toolBlocksByIndex = new Map<number, PendingToolBlock>();
      const thinkingBlocksByIndex = new Map<number, { index: number; thinking: string; signature: string }>();
      const redactedBlocksByIndex = new Map<number, { index: number; data: string }>();
      const streamGuard = new StreamingRepetitionGuard();
      const reasoningStreamGuard = new StreamingRepetitionGuard();

      const processLine = function* (rawLine: string): Generator<TurnEvent> {
        if (repetitionHalted || sawStreamError || sawCompletion) return;
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith("data:")) return;
        const payloadText = trimmed.slice(5).trim();
        if (!payloadText || payloadText === "[DONE]") return;

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(payloadText) as Record<string, unknown>;
        } catch {
          return;
        }

        const eventType = typeof parsed.type === "string" ? parsed.type : "";
        if (eventType === "message_stop") {
          sawCompletion = true;
          return;
        }
        if (eventType === "error") {
          sawStreamError = true;
          const errObj =
            parsed.error && typeof parsed.error === "object"
              ? (parsed.error as Record<string, unknown>)
              : null;
          yield {
            type: "error",
            message:
              typeof errObj?.message === "string"
                ? errObj.message
                : typeof parsed.message === "string"
                  ? parsed.message
                  : "Anthropic API stream error",
          };
          return;
        }

        if (eventType === "message_start" && parsed.message && typeof parsed.message === "object") {
          const msg = parsed.message as Record<string, unknown>;
          const usage =
            msg.usage && typeof msg.usage === "object" ? (msg.usage as Record<string, unknown>) : null;
          if (usage) {
            const baseIn = typeof usage.input_tokens === "number" ? usage.input_tokens : 0;
            const cacheCreate =
              typeof usage.cache_creation_input_tokens === "number" ? usage.cache_creation_input_tokens : 0;
            const cacheRead =
              typeof usage.cache_read_input_tokens === "number" ? usage.cache_read_input_tokens : 0;
            cacheCreationTokens = cacheCreate;
            cacheReadTokens = cacheRead;
            inputTokens = baseIn + cacheCreate + cacheRead;
          }
          return;
        }

        if (eventType === "content_block_start" && typeof parsed.index === "number") {
          const block =
            parsed.content_block && typeof parsed.content_block === "object"
              ? (parsed.content_block as Record<string, unknown>)
              : null;
          if (block?.type === "tool_use") {
            const id = typeof block.id === "string" ? block.id : `tool-${parsed.index}-${Date.now()}`;
            const name = typeof block.name === "string" ? block.name : "tool";
            toolBlocksByIndex.set(parsed.index, {
              index: parsed.index,
              id,
              name,
              inputJson: "",
            });
          } else if (block?.type === "thinking") {
            thinkingBlocksByIndex.set(parsed.index, {
              index: parsed.index,
              thinking: typeof block.thinking === "string" ? block.thinking : "",
              signature: typeof block.signature === "string" ? block.signature : "",
            });
          } else if (block?.type === "redacted_thinking" && typeof block.data === "string") {
            redactedBlocksByIndex.set(parsed.index, {
              index: parsed.index,
              data: block.data,
            });
          }
          return;
        }

        if (eventType === "content_block_delta" && typeof parsed.index === "number") {
          const delta =
            parsed.delta && typeof parsed.delta === "object"
              ? (parsed.delta as Record<string, unknown>)
              : null;
          if (!delta) return;
          if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text.length > 0) {
            turnText += delta.text;
            yield { type: "text-delta", text: delta.text };
            const repCheck = streamGuard.feed(delta.text);
            if (repCheck.triggered) {
              repetitionHalted = true;
              const notice = "\n\n[Stream halted: repetitive output loop detected.]";
              turnText += notice;
              yield { type: "text-delta", text: notice };
              return;
            }
          } else if (
            delta.type === "thinking_delta" &&
            typeof delta.thinking === "string" &&
            delta.thinking.length > 0
          ) {
            const existing = thinkingBlocksByIndex.get(parsed.index) ?? {
              index: parsed.index,
              thinking: "",
              signature: "",
            };
            existing.thinking += delta.thinking;
            thinkingBlocksByIndex.set(parsed.index, existing);
            yield { type: "reasoning-delta", text: delta.thinking };
            const reasonRepCheck = reasoningStreamGuard.feed(delta.thinking);
            if (reasonRepCheck.triggered) {
              repetitionHalted = true;
              const notice = "\n\n[Stream halted: repetitive reasoning loop detected.]";
              turnText += notice;
              yield { type: "text-delta", text: notice };
              return;
            }
          } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
            const existing = thinkingBlocksByIndex.get(parsed.index) ?? {
              index: parsed.index,
              thinking: "",
              signature: "",
            };
            existing.signature += delta.signature;
            thinkingBlocksByIndex.set(parsed.index, existing);
          } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
            const pending = toolBlocksByIndex.get(parsed.index);
            if (pending) {
              pending.inputJson += delta.partial_json;
            }
          }
          return;
        }

        if (eventType === "message_delta") {
          const delta = parsed.delta as Record<string, unknown> | undefined;
          if (typeof delta?.stop_reason === "string") stopReason = delta.stop_reason;
          if (!parsed.usage || typeof parsed.usage !== "object") return;
          const usage = parsed.usage as Record<string, unknown>;
          const nextOutputTokens =
            typeof usage.output_tokens === "number" &&
            Number.isFinite(usage.output_tokens) &&
            usage.output_tokens >= 0
              ? Math.max(outputTokens, usage.output_tokens)
              : outputTokens;
          const outputDelta = nextOutputTokens - outputTokens;
          outputTokens = nextOutputTokens;
          const inTok = !reportedInputTokens && inputTokens > 0 ? inputTokens : undefined;
          const cacheCreateTok =
            !reportedInputTokens && cacheCreationTokens > 0 ? cacheCreationTokens : undefined;
          const cacheReadTok = !reportedInputTokens && cacheReadTokens > 0 ? cacheReadTokens : undefined;
          reportedInputTokens = true;
          yield {
            type: "usage",
            inputTokens: inTok,
            outputTokens: outputDelta > 0 ? outputDelta : undefined,
            cacheCreationTokens: cacheCreateTok,
            cacheReadTokens: cacheReadTok,
            model,
          };
        }
      };

      let streamReadError: string | null = null;
      try {
        while (!input.signal.aborted && !repetitionHalted && !sawCompletion && !sawStreamError) {
          const { value, done } = await reader.read();
          if (done) break;
          resetIdleTimer();
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            yield* processLine(line);
            if (repetitionHalted || sawCompletion || sawStreamError) break;
          }
        }
        if (!input.signal.aborted && !repetitionHalted && buffer.trim()) {
          yield* processLine(buffer);
        }
      } catch (err) {
        if (!input.signal.aborted) {
          const idleReason = idleController.signal.aborted ? idleController.signal.reason : null;
          streamReadError =
            idleReason instanceof Error
              ? idleReason.message
              : err instanceof Error
                ? err.message
                : String(err);
        }
      } finally {
        clearIdleTimer();
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancel errors
        }
        reader.releaseLock();
      }

      if (input.signal.aborted || sawStreamError || repetitionHalted) {
        return;
      }
      if (streamReadError) {
        yield {
          type: "error",
          message: `${descriptor.displayName} stream read error: ${streamReadError}`,
        };
        return;
      }
      if (!sawCompletion) {
        yield {
          type: "error",
          message: `${descriptor.displayName} stream ended before message_stop. The response may be incomplete; no pending tools were executed.`,
        };
        return;
      }

      const calls = Array.from(toolBlocksByIndex.values()).sort((a, b) => a.index - b.index);
      if (
        calls.length > 0 &&
        (stopReason === "max_tokens" ||
          stopReason === "model_context_window_exceeded" ||
          stopReason === "refusal")
      ) {
        yield {
          type: "error",
          message: `${descriptor.displayName} stopped with ${stopReason} before completing tool instructions. No pending tools were executed.`,
        };
        return;
      }
      if (calls.length === 0 || !input.executeTool) {
        const liveSteers = input.consumeSteerMessages?.() ?? [];
        if (liveSteers.length === 0) {
          return;
        }
        if (turnText.trim().length > 0) {
          pushMergedMessage(messages, { role: "assistant", content: turnText });
        }
        pushMergedMessage(messages, {
          role: "user",
          content: `[Live steering update from user while working]:\n${liveSteers.join("\n\n")}`,
        });
        continue;
      }

      const assistantBlocks: AnthropicContentBlock[] = [];
      const thinkingIndices = [
        ...Array.from(thinkingBlocksByIndex.values()).map((b) => ({
          kind: "thinking" as const,
          index: b.index,
        })),
        ...Array.from(redactedBlocksByIndex.values()).map((b) => ({
          kind: "redacted" as const,
          index: b.index,
        })),
      ].sort((a, b) => a.index - b.index);
      for (const item of thinkingIndices) {
        if (item.kind === "thinking") {
          const t = thinkingBlocksByIndex.get(item.index);
          if (t && t.signature.length > 0) {
            assistantBlocks.push({ type: "thinking", thinking: t.thinking, signature: t.signature });
          }
        } else {
          const r = redactedBlocksByIndex.get(item.index);
          if (r) {
            assistantBlocks.push({ type: "redacted_thinking", data: r.data });
          }
        }
      }
      if (turnText.length > 0) {
        assistantBlocks.push({ type: "text", text: turnText });
      }
      const parsedInputs = new Map<string, Record<string, unknown>>();
      const parseErrors = new Map<string, string>();
      for (const tc of calls) {
        let parsedObj: Record<string, unknown> = {};
        if (tc.inputJson.trim()) {
          const repaired = parseAndRepairToolArgsJson(tc.inputJson);
          if (repaired.ok) {
            parsedObj = repaired.value;
          } else {
            parseErrors.set(tc.id, `Invalid JSON arguments for ${tc.name}: ${repaired.error}`);
          }
        }
        parsedInputs.set(tc.id, parsedObj);
        assistantBlocks.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: parsedObj,
        });
      }
      pushMergedMessage(messages, { role: "assistant", content: assistantBlocks });

      const toolResults: AnthropicContentBlock[] = [];
      const loopSteers: string[] = [];
      const midBatchUserSteers: string[] = [];
      const toolWaves = partitionToolCallWaves(calls);
      for (const wave of toolWaves) {
        if (input.signal.aborted) {
          return;
        }
        const preparedWave = wave.calls.map((tc) => {
          const rawInput = tc.inputJson.trim() || "{}";
          const parsedInput = parsedInputs.get(tc.id) ?? rawInput;
          const loopCheck = toolLoopDetector.recordAndCheck(tc.name, parsedInput);
          const parseErr = parseErrors.get(tc.id);
          return { tc, rawInput, parsedInput, loopCheck, parseErr };
        });

        for (const item of preparedWave) {
          if (item.loopCheck.shouldSteer && !item.loopCheck.isLooping && item.loopCheck.steerDirective) {
            loopSteers.push(item.loopCheck.steerDirective);
            yield {
              type: "reasoning-delta",
              text: `\n[Loop Guard Steer] Injected anti-loop guidance on repeated "${item.tc.name}" call before circuit-break.\n`,
            };
          }
          yield {
            type: "tool-call",
            id: item.tc.id,
            name: item.tc.name,
            input: item.rawInput.slice(0, 500),
            status: "running",
          };
        }

        const executeToolFn = input.executeTool;
        const runOne = async (item: (typeof preparedWave)[number]) => {
          try {
            if (item.parseErr) {
              return { content: item.parseErr, isError: true };
            }
            if (item.loopCheck.isLooping) {
              return {
                content:
                  item.loopCheck.reason ??
                  `[Loop Guard] Halted repeated identical call to "${item.tc.name}".`,
                isError: true,
              };
            }
            if (!executeToolFn) {
              return { content: `Tool executor unavailable for "${item.tc.name}".`, isError: true };
            }
            return await executeToolFn(item.tc.name, item.parsedInput);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return { content: `Tool "${item.tc.name}" failed: ${msg}`, isError: true };
          }
        };

        const results = wave.parallel
          ? (await Promise.allSettled(preparedWave.map((item) => runOne(item)))).map((settled, idx) =>
              settled.status === "fulfilled"
                ? settled.value
                : {
                    content: `Tool "${preparedWave[idx]?.tc.name ?? "unknown"}" failed: ${settled.reason instanceof Error ? settled.reason.message : String(settled.reason)}`,
                    isError: true,
                  },
            )
          : preparedWave[0]
            ? [await runOne(preparedWave[0])]
            : [];

        for (let idx = 0; idx < preparedWave.length; idx += 1) {
          const item = preparedWave[idx];
          const res = results[idx];
          if (!item || !res) continue;
          yield {
            type: "tool-call",
            id: item.tc.id,
            name: item.tc.name,
            input: item.rawInput.slice(0, 500),
            output: res.content.slice(0, 2000),
            status: res.isError ? "error" : "completed",
          };
          if (input.signal.aborted) {
            return;
          }
          toolResults.push({
            type: "tool_result",
            tool_use_id: item.tc.id,
            content: condenseToolResultForLlm(res.content, { toolName: item.tc.name }),
            is_error: res.isError || undefined,
          });
        }
        const liveInBatch = input.consumeSteerMessages?.() ?? [];
        if (liveInBatch.length > 0) {
          midBatchUserSteers.push(...liveInBatch);
        }
      }

      if (turn === maxTurns - 1) {
        yield {
          type: "text-delta",
          text: `\n\n[Reached maximum tool-turn limit (${maxTurns}). Send a follow-up message to continue.]`,
        };
        return;
      }

      const midSteers = [...midBatchUserSteers, ...(input.consumeSteerMessages?.() ?? [])];
      if (loopSteers.length > 0) {
        toolResults.push({
          type: "text",
          text: `[Mid-Turn Loop-Guard Steer]:\n${loopSteers.join("\n")}`,
        });
      }
      if (midSteers.length > 0) {
        toolResults.push({
          type: "text",
          text: `[Live steering update from user while working]:\n${midSteers.join("\n\n")}`,
        });
      }
      pushMergedMessage(messages, { role: "user", content: toolResults });
    }
  }
}
