import { randomUUID } from "node:crypto";
import type { ProviderDescriptor } from "@sapbot/contracts";
import {
  formatPromptWithAttachments,
  loadVisionImageAttachments,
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
import { resolveEffectiveReasoningEffort } from "./mcp-config-helper.js";
import { fetchProviderEndpoint } from "./provider-http.js";
import { DEFAULT_PROVIDER_IDLE_TIMEOUT_MS } from "./provider-idle-watchdog.js";
import { partitionToolCallWaves } from "./tool-parallelism.js";

interface PendingToolCall {
  index: number;
  id: string;
  name: string;
  argumentsText: string;
}

type OpenAiContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

type OpenAiChatMessage =
  | { role: "system" | "assistant" | "user"; content: string }
  | { role: "user"; content: string | OpenAiContentPart[] }
  | {
      role: "assistant";
      content: string | null;
      tool_calls: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    }
  | { role: "tool"; tool_call_id: string; content: string };

function buildInitialMessages(input: TurnInput): OpenAiChatMessage[] {
  const messages: OpenAiChatMessage[] = [];
  // Merge systemPrompt + volatile turnContext into a single leading `role: "system"` message so
  // DeepSeek-R1, Mistral, and local Ollama/LM Studio templates never reject a non-leading system message.
  const combinedSystem = [input.systemPrompt.trim(), input.turnContext?.trim() ?? ""]
    .filter(Boolean)
    .join("\n\n");
  if (combinedSystem) {
    messages.push({ role: "system", content: combinedSystem });
  }
  for (const item of selectHistoryMessagesForContext(input.history, {
    maxContextTokens: input.contextWindowTokens,
  })) {
    messages.push({ role: item.role, content: item.content });
  }
  const promptText = formatPromptWithAttachments(input.prompt, input.attachments);
  const visionImages = loadVisionImageAttachments(input.attachments);
  if (visionImages.length > 0) {
    messages.push({
      role: "user",
      content: [
        { type: "text", text: promptText },
        ...visionImages.map((img) => ({
          type: "image_url" as const,
          image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` },
        })),
      ],
    });
  } else {
    messages.push({
      role: "user",
      content: promptText,
    });
  }
  return messages;
}

const OPENAI_MID_TURN_TOOL_KEEP_RECENT = 6;

export function pruneOlderOpenAiToolResults(
  messages: OpenAiChatMessage[],
  contextWindowTokens?: number,
): number {
  const maxChars = Math.min(360_000, Math.max(80_000, Math.floor((contextWindowTokens ?? 128_000) * 2.2)));
  let totalChars = 0;
  const toolMsgIndices: number[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg) continue;
    if (msg.role === "tool") {
      toolMsgIndices.push(i);
      totalChars += msg.content.length;
    } else if (typeof msg.content === "string") {
      totalChars += msg.content.length;
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === "text") totalChars += part.text.length;
      }
    }
  }
  if (totalChars <= maxChars || toolMsgIndices.length <= OPENAI_MID_TURN_TOOL_KEEP_RECENT) {
    return 0;
  }
  let pruned = 0;
  const pruneUntil = toolMsgIndices.length - OPENAI_MID_TURN_TOOL_KEEP_RECENT;
  for (let k = 0; k < pruneUntil && totalChars > maxChars * 0.78; k += 1) {
    const idx = toolMsgIndices[k];
    const msg = idx !== undefined ? messages[idx] : undefined;
    if (msg?.role !== "tool" || msg.content.length <= 360) continue;
    const before = msg.content.length;
    msg.content = `${msg.content.slice(0, 240)}\n...[pruned ${before - 240} chars mid-turn to preserve context window]`;
    totalChars -= before - msg.content.length;
    pruned += 1;
  }
  return pruned;
}

export async function* streamOpenAiChatWithTools(params: {
  idleTimeoutMs?: number;
  descriptor: ProviderDescriptor;
  input: TurnInput;
  endpoint: string;
  model: string;
  apiKey: string | null;
}): AsyncIterable<TurnEvent> {
  const { descriptor, input, endpoint, model, apiKey } = params;
  const maxTurns = Math.min(200, Math.max(1, input.maxTurnLimit ?? 16));
  const messages = buildInitialMessages(input);
  const toolLoopDetector = new ToolCallLoopDetector();

  for (let turn = 0; turn < maxTurns; turn += 1) {
    if (input.signal.aborted) {
      return;
    }
    if (turn >= OPENAI_MID_TURN_TOOL_KEEP_RECENT) {
      pruneOlderOpenAiToolResults(messages, input.contextWindowTokens);
    }

    const activeTools = input.getOpenAiTools ? input.getOpenAiTools() : input.openAiTools;
    const canCallTools = Boolean(input.executeTool && activeTools && activeTools.length > 0);

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    if (descriptor.id === "openrouter") {
      headers["HTTP-Referer"] = "https://sapbot.local";
      headers["X-Title"] = "SapBot";
    }

    const bodyPayload: Record<string, unknown> = {
      model,
      stream: true,
      messages,
    };
    if (
      descriptor.id === "openai" ||
      descriptor.id === "openrouter" ||
      descriptor.id === "deepseek" ||
      descriptor.id === "grok"
    ) {
      bodyPayload.stream_options = { include_usage: true };
    }
    if (canCallTools && activeTools) {
      bodyPayload.tools = activeTools;
      bodyPayload.tool_choice = "auto";
    }
    const effectiveEffort = resolveEffectiveReasoningEffort(input.agent);
    if (
      (descriptor.id === "openai" ||
        descriptor.id === "openrouter" ||
        descriptor.id === "deepseek" ||
        descriptor.id === "grok") &&
      (effectiveEffort === "minimal" ||
        effectiveEffort === "low" ||
        effectiveEffort === "medium" ||
        effectiveEffort === "high" ||
        effectiveEffort === "xhigh" ||
        effectiveEffort === "max" ||
        effectiveEffort === "ultra") &&
      /(?:^|\/)(o\d+|gpt-5|gpt-oss|deepseek-r|grok|qwen3|qwq)/i.test(model)
    ) {
      bodyPayload.reasoning_effort =
        effectiveEffort === "minimal"
          ? "low"
          : effectiveEffort === "xhigh" || effectiveEffort === "max" || effectiveEffort === "ultra"
            ? "high"
            : effectiveEffort;
    }

    const effectiveIdleTimeoutMs = params.idleTimeoutMs ?? DEFAULT_PROVIDER_IDLE_TIMEOUT_MS;
    const timeoutLabelSec = Math.max(1, Math.round(effectiveIdleTimeoutMs / 1000));
    const idleController = new AbortController();
    let idleTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      idleController.abort(new Error(`Stream timed out after ${timeoutLabelSec}s of inactivity.`));
    }, effectiveIdleTimeoutMs);
    idleTimer.unref();
    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        idleController.abort(new Error(`Stream timed out after ${timeoutLabelSec}s of inactivity.`));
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
        message: err instanceof Error ? err.message : `Failed to reach ${endpoint}`,
      };
      return;
    }

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => "");
      clearIdleTimer();
      yield {
        type: "error",
        message: `${descriptor.displayName} HTTP ${response.status}: ${text.slice(0, 400) || response.statusText}`,
      };
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let turnText = "";
    let sawStreamError = false;
    let sawCompletion = false;
    let sawDone = false;
    let finishReason: string | null = null;
    let repetitionHalted = false;
    let nextFallbackIndex = 0;
    const toolCallsByIndex = new Map<number, PendingToolCall>();
    const streamGuard = new StreamingRepetitionGuard();
    const reasoningStreamGuard = new StreamingRepetitionGuard();

    const processLine = function* (rawLine: string): Generator<TurnEvent> {
      if (repetitionHalted || sawStreamError || sawDone) return;
      const line = rawLine.trim();
      if (!line.startsWith("data:")) return;
      const payload = line.slice(5).trim();
      if (!payload) return;
      if (payload === "[DONE]") {
        sawCompletion = true;
        sawDone = true;
        return;
      }

      try {
        const chunk = JSON.parse(payload) as {
          error?: { message?: unknown };
          model?: unknown;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
          choices?: Array<{
            finish_reason?: string | null;
            delta?: {
              content?: string | null;
              reasoning_content?: string | null;
              reasoning?: string | null;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
        };

        if (chunk.error && typeof chunk.error === "object") {
          sawStreamError = true;
          yield {
            type: "error",
            message: typeof chunk.error.message === "string" ? chunk.error.message : "Streaming API error",
          };
          return;
        }

        if (chunk.usage) {
          yield {
            type: "usage",
            inputTokens: chunk.usage.prompt_tokens,
            outputTokens: chunk.usage.completion_tokens,
            model: typeof chunk.model === "string" ? chunk.model : model,
          };
        }

        const choice = chunk.choices?.[0];
        if (typeof choice?.finish_reason === "string" && choice.finish_reason.length > 0) {
          sawCompletion = true;
          finishReason = choice.finish_reason;
        }
        const delta = choice?.delta;
        if (!delta) return;

        const reasoning = delta.reasoning_content ?? delta.reasoning;
        if (typeof reasoning === "string" && reasoning.length > 0) {
          yield { type: "reasoning-delta", text: reasoning };
          const reasonRepCheck = reasoningStreamGuard.feed(reasoning);
          if (reasonRepCheck.triggered) {
            repetitionHalted = true;
            const notice = "\n\n[Stream halted: repetitive reasoning loop detected.]";
            turnText += notice;
            yield { type: "text-delta", text: notice };
            return;
          }
        }
        if (typeof delta.content === "string" && delta.content.length > 0) {
          turnText += delta.content;
          yield { type: "text-delta", text: delta.content };
          const repCheck = streamGuard.feed(delta.content);
          if (repCheck.triggered) {
            repetitionHalted = true;
            const notice = "\n\n[Stream halted: repetitive output loop detected.]";
            turnText += notice;
            yield { type: "text-delta", text: notice };
            return;
          }
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            let idx: number;
            if (typeof tc.index === "number") {
              idx = tc.index;
            } else if (tc.id) {
              const byId = Array.from(toolCallsByIndex.values()).find((entry) => entry.id === tc.id);
              if (byId) {
                idx = byId.index;
              } else {
                while (toolCallsByIndex.has(nextFallbackIndex)) nextFallbackIndex += 1;
                idx = nextFallbackIndex++;
              }
            } else {
              while (toolCallsByIndex.has(nextFallbackIndex)) nextFallbackIndex += 1;
              idx = nextFallbackIndex++;
            }
            const existing = toolCallsByIndex.get(idx) ?? {
              index: idx,
              id: tc.id ?? `call_${randomUUID().slice(0, 10)}`,
              name: "",
              argumentsText: "",
            };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.name += tc.function.name;
            if (tc.function?.arguments) existing.argumentsText += tc.function.arguments;
            toolCallsByIndex.set(idx, existing);
          }
        }
      } catch {
        // Ignore malformed SSE fragment
      }
    };

    let streamReadError: string | null = null;
    try {
      while (true) {
        if (input.signal.aborted || repetitionHalted || sawDone || sawStreamError) break;
        const { value, done } = await reader.read();
        if (done) break;
        resetIdleTimer();
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          yield* processLine(line);
          if (repetitionHalted || sawDone || sawStreamError) break;
        }
      }
      if (!input.signal.aborted && !repetitionHalted && buffer.trim()) {
        yield* processLine(buffer);
      }
    } catch (err) {
      if (!input.signal.aborted) {
        const idleReason = idleController.signal.aborted ? idleController.signal.reason : null;
        streamReadError =
          idleReason instanceof Error ? idleReason.message : err instanceof Error ? err.message : String(err);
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
        message: `${descriptor.displayName} stream ended before a completion signal. The response may be incomplete; no pending tools were executed.`,
      };
      return;
    }

    const calls = Array.from(toolCallsByIndex.values()).sort((a, b) => a.index - b.index);
    if (calls.length > 0 && (finishReason === "length" || finishReason === "content_filter")) {
      yield {
        type: "error",
        message: `${descriptor.displayName} stopped with ${finishReason} before completing tool instructions. No pending tools were executed.`,
      };
      return;
    }
    if (calls.length === 0 || !input.executeTool) {
      const liveSteers = input.consumeSteerMessages?.() ?? [];
      if (liveSteers.length === 0) {
        return;
      }
      if (turnText.trim().length > 0) {
        messages.push({ role: "assistant", content: turnText });
      }
      messages.push({
        role: "user",
        content: `[Live steering update from user while working]:\n${liveSteers.join("\n\n")}`,
      });
      continue;
    }

    const repairedArgsByCallId = new Map<
      string,
      { json: string; obj: Record<string, unknown> | string; parseError?: string }
    >();
    for (const tc of calls) {
      const raw = tc.argumentsText.trim() || "{}";
      const repaired = parseAndRepairToolArgsJson(raw);
      if (repaired.ok) {
        repairedArgsByCallId.set(tc.id, {
          json: JSON.stringify(repaired.value),
          obj: repaired.value,
        });
      } else {
        repairedArgsByCallId.set(tc.id, {
          json: "{}",
          obj: raw,
          parseError: `Invalid JSON arguments for ${tc.name}: ${repaired.error}`,
        });
      }
    }

    messages.push({
      role: "assistant",
      content: turnText || null,
      tool_calls: calls.map((tc) => ({
        id: tc.id,
        type: "function",
        function: {
          name: tc.name,
          arguments: repairedArgsByCallId.get(tc.id)?.json ?? "{}",
        },
      })),
    });

    const loopSteers: string[] = [];
    const midBatchUserSteers: string[] = [];
    const toolWaves = partitionToolCallWaves(calls);
    for (const wave of toolWaves) {
      if (input.signal.aborted) {
        return;
      }

      const preparedWave = wave.calls.map((tc) => {
        const rawArgsText = tc.argumentsText || "{}";
        const entry = repairedArgsByCallId.get(tc.id);
        const normalizedArgs = entry?.obj ?? rawArgsText;
        const loopCheck = toolLoopDetector.recordAndCheck(tc.name, normalizedArgs);
        return { tc, rawArgsText, entry, loopCheck };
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
          input: item.tc.argumentsText.slice(0, 500),
          status: "running",
        };
      }

      const executeToolFn = input.executeTool;
      const runOne = async (item: (typeof preparedWave)[number]) => {
        try {
          if (item.entry?.parseError) {
            return { content: item.entry.parseError, isError: true };
          }
          if (item.loopCheck.isLooping) {
            return {
              content:
                item.loopCheck.reason ?? `[Loop Guard] Halted repeated identical call to "${item.tc.name}".`,
              isError: true,
            };
          }
          if (!executeToolFn) {
            return { content: `Tool executor unavailable for "${item.tc.name}".`, isError: true };
          }
          return await executeToolFn(item.tc.name, item.entry?.json ?? item.rawArgsText);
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
          input: item.tc.argumentsText.slice(0, 500),
          output: res.content.slice(0, 2000),
          status: res.isError ? "error" : "completed",
        };
        if (input.signal.aborted) {
          return;
        }
        messages.push({
          role: "tool",
          tool_call_id: item.tc.id,
          content: condenseToolResultForLlm(res.content, { toolName: item.tc.name }),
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

    if (loopSteers.length > 0) {
      messages.push({
        role: "user",
        content: `[Mid-Turn Loop-Guard Steer]:\n${loopSteers.join("\n")}`,
      });
    }
    const midSteers = [...midBatchUserSteers, ...(input.consumeSteerMessages?.() ?? [])];
    if (midSteers.length > 0) {
      messages.push({
        role: "user",
        content: `[Live steering update from user while working]:\n${midSteers.join("\n\n")}`,
      });
    }
  }
}
