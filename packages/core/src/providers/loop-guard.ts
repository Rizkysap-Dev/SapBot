import { createHash } from "node:crypto";
import {
  isUntrustedExternalToolName,
  screenUntrustedExternalContent,
} from "../tools/external-content-guard.js";

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function buildCanonicalToolSignature(
  toolName: string,
  rawArgs: Record<string, unknown> | string,
): string {
  let normalizedArgs = "";
  if (typeof rawArgs === "string") {
    const trimmed = rawArgs.trim();
    try {
      normalizedArgs = JSON.stringify(canonicalizeValue(trimmed ? JSON.parse(trimmed) : {}));
    } catch {
      normalizedArgs = trimmed.replace(/\s+/g, " ");
    }
  } else {
    try {
      normalizedArgs = JSON.stringify(canonicalizeValue(rawArgs ?? {}));
    } catch {
      normalizedArgs = String(rawArgs);
    }
  }
  return `${toolName.trim()}::${normalizedArgs}`;
}

export interface ToolLoopCheckResult {
  isLooping: boolean;
  shouldSteer?: boolean;
  count: number;
  reason?: string;
  steerDirective?: string;
}

/**
 * Tracks tool invocations within a turn, injects a pre-emptive mid-turn steer
 * warning before hard circuit-breaking, and blocks consecutive/window/ping-pong loops.
 */
export class ToolCallLoopDetector {
  readonly #history: string[] = [];
  readonly #steeredSignatures = new Set<string>();
  readonly #maxConsecutive: number;
  readonly #maxInWindow: number;
  readonly #windowSize: number;

  constructor(options?: { maxConsecutive?: number; maxInWindow?: number; windowSize?: number }) {
    this.#maxConsecutive = Math.max(2, options?.maxConsecutive ?? 3);
    this.#maxInWindow = Math.max(3, options?.maxInWindow ?? 4);
    this.#windowSize = Math.max(4, options?.windowSize ?? 6);
  }

  recordAndCheck(toolName: string, rawArgs: Record<string, unknown> | string): ToolLoopCheckResult {
    const sig = buildCanonicalToolSignature(toolName, rawArgs);
    this.#history.push(sig);

    // 1. Consecutive identical tool call check
    let consecutive = 0;
    for (let i = this.#history.length - 1; i >= 0; i -= 1) {
      if (this.#history[i] === sig) {
        consecutive += 1;
      } else {
        break;
      }
    }

    if (consecutive >= this.#maxConsecutive) {
      return {
        isLooping: true,
        count: consecutive,
        reason: `[Loop Guard] Detected ${consecutive} consecutive identical calls to "${toolName}" with the same arguments. Do not repeat this call; use the previous output or try a different strategy.`,
      };
    }

    // 2. Sliding window frequency check
    const recentWindow = this.#history.slice(-this.#windowSize);
    const windowMatches = recentWindow.filter((entry) => entry === sig).length;
    if (windowMatches >= this.#maxInWindow) {
      return {
        isLooping: true,
        count: windowMatches,
        reason: `[Loop Guard] Tool "${toolName}" was invoked ${windowMatches} times with identical arguments in the last ${recentWindow.length} tool calls. Halting repeated invocation.`,
      };
    }

    // 3. Alternating 2-step ping-pong check (A, B, A, B, A, B)
    const len = this.#history.length;
    if (len >= 6) {
      const a1 = this.#history[len - 6];
      const b1 = this.#history[len - 5];
      const a2 = this.#history[len - 4];
      const b2 = this.#history[len - 3];
      const a3 = this.#history[len - 2];
      const b3 = this.#history[len - 1];
      if (a1 && b1 && a1 !== b1 && a1 === a2 && a2 === a3 && b1 === b2 && b2 === b3) {
        return {
          isLooping: true,
          count: 3,
          reason: `[Loop Guard] Detected alternating tool-call loop involving "${toolName}". Break the cycle and synthesize your findings.`,
        };
      }
    }

    // 4. Soft mid-turn steer warning BEFORE hard circuit break
    const isNearConsecutiveLimit = consecutive >= this.#maxConsecutive - 1 && consecutive >= 2;
    const isNearWindowLimit = windowMatches >= this.#maxInWindow - 1 && windowMatches >= 2;
    const isNearPingPong =
      len >= 4 &&
      Boolean(this.#history[len - 4]) &&
      Boolean(this.#history[len - 3]) &&
      this.#history[len - 4] !== this.#history[len - 3] &&
      this.#history[len - 4] === this.#history[len - 2] &&
      this.#history[len - 3] === this.#history[len - 1];

    if (
      (isNearConsecutiveLimit || isNearWindowLimit || isNearPingPong) &&
      !this.#steeredSignatures.has(sig)
    ) {
      this.#steeredSignatures.add(sig);
      const steerDirective = isNearPingPong
        ? `Mid-turn self-correction: You appear to be alternating between "${toolName}" and another tool with identical arguments. Change parameters, try an alternative approach, or synthesize your final answer now — another repeat will be blocked.`
        : `Mid-turn self-correction: Tool "${toolName}" was just repeated with identical arguments (${Math.max(consecutive, windowMatches)}x). Do NOT repeat the exact same call on your next step; inspect prior output, adjust arguments, or conclude cleanly.`;
      return {
        isLooping: false,
        shouldSteer: true,
        count: Math.max(consecutive, windowMatches),
        steerDirective,
      };
    }

    return {
      isLooping: false,
      count: consecutive,
    };
  }

  reset(): void {
    this.#history.length = 0;
    this.#steeredSignatures.clear();
  }
}

export interface StreamingRepetitionResult {
  triggered: boolean;
  reason?: string;
}

/**
 * Monitors streaming text/reasoning tokens and detects pathological repetition loops
 * before a runaway model response can hang the turn or bloat SQLite storage.
 */
export class StreamingRepetitionGuard {
  #buffer = "";
  #triggered = false;
  readonly #maxBufferChars = 4096;

  feed(delta: string): StreamingRepetitionResult {
    if (this.#triggered || !delta) {
      return { triggered: this.#triggered };
    }

    this.#buffer += delta;
    if (this.#buffer.length > this.#maxBufferChars) {
      this.#buffer = this.#buffer.slice(-this.#maxBufferChars);
    }

    if (this.#buffer.length < 180) {
      return { triggered: false };
    }

    // 1. Check repeated identical non-trivial lines at the tail
    const lines = this.#buffer.split("\n");
    if (lines.length >= 8) {
      const lastLine = (lines[lines.length - 1]?.trim() || lines[lines.length - 2]?.trim() || "").trim();
      if (lastLine.length >= 12) {
        let sameLineCount = 0;
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          const candidate = (lines[i] ?? "").trim();
          if (!candidate) continue;
          if (candidate === lastLine) {
            sameLineCount += 1;
          } else {
            break;
          }
        }
        if (sameLineCount >= 8) {
          this.#triggered = true;
          return {
            triggered: true,
            reason: `Streaming repetition guard triggered (${sameLineCount} identical consecutive lines).`,
          };
        }
      }
    }

    // 2. Check repeated phrase/block at the tail of the buffer (length 16..96 repeated >= 6 times)
    const tail = this.#buffer;
    const minPhraseLen = 16;
    const maxPhraseLen = Math.min(96, Math.floor(tail.length / 6));
    for (let len = minPhraseLen; len <= maxPhraseLen; len += 1) {
      const pattern = tail.slice(tail.length - len);
      if (!pattern.trim()) continue;
      let repeats = 1;
      let cursor = tail.length - len * 2;
      while (cursor >= 0 && tail.slice(cursor, cursor + len) === pattern) {
        repeats += 1;
        cursor -= len;
        if (repeats >= 6) {
          this.#triggered = true;
          return {
            triggered: true,
            reason: `Streaming repetition guard triggered (phrase of ${len} chars repeated ${repeats} times consecutively).`,
          };
        }
      }
    }

    return { triggered: false };
  }
}

/**
 * Parses tool argument JSON and automatically repairs common LLM serialization glitches
 * such as markdown code fences, trailing commas, or a single missing closing brace.
 */
export function parseAndRepairToolArgsJson(
  rawArgs: Record<string, unknown> | string,
): { ok: true; value: Record<string, unknown>; repaired: boolean } | { ok: false; error: string } {
  if (typeof rawArgs !== "string") {
    return {
      ok: true,
      value: rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {},
      repaired: false,
    };
  }

  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return { ok: true, value: {}, repaired: false };
  }

  const asObject = (parsed: unknown): Record<string, unknown> | null =>
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  try {
    const direct = asObject(JSON.parse(trimmed));
    if (direct) return { ok: true, value: direct, repaired: false };
  } catch {
    // Attempt deterministic repairs below
  }

  let candidate = trimmed;
  // 1. Strip surrounding ```json ... ``` fences
  const fenceMatch = candidate.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch?.[1]) {
    candidate = fenceMatch[1].trim();
  }

  // 2. Remove trailing commas before closing } or ]
  candidate = candidate.replace(/,\s*([}\]])/g, "$1");

  try {
    const repairedObj = asObject(JSON.parse(candidate));
    if (repairedObj) return { ok: true, value: repairedObj, repaired: true };
  } catch {
    // 3. Try closing a single missing '}' at the end
    if (candidate.startsWith("{") && !candidate.endsWith("}")) {
      try {
        const closedObj = asObject(JSON.parse(`${candidate}}`));
        if (closedObj) return { ok: true, value: closedObj, repaired: true };
      } catch {
        // Fall through
      }
    }
  }

  try {
    JSON.parse(trimmed);
    return { ok: false, error: "Tool arguments must be a JSON object." };
  } catch (err) {
    return {
      ok: false,
      error: `Invalid tool arguments JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function resolveSchemaTypes(schemaNode: Record<string, unknown>): Set<string> {
  const types = new Set<string>();
  const directType = schemaNode.type;
  if (typeof directType === "string") {
    types.add(directType);
  } else if (Array.isArray(directType)) {
    for (const item of directType) {
      if (typeof item === "string") types.add(item);
    }
  }
  for (const compositeKey of ["anyOf", "oneOf"] as const) {
    const branches = schemaNode[compositeKey];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        if (branch && typeof branch === "object" && !Array.isArray(branch)) {
          for (const t of resolveSchemaTypes(branch as Record<string, unknown>)) {
            types.add(t);
          }
        }
      }
    }
  }
  return types;
}

function coerceSingleValueToSchema(value: unknown, schemaNode: unknown): unknown {
  if (!schemaNode || typeof schemaNode !== "object" || Array.isArray(schemaNode)) {
    return value;
  }
  const node = schemaNode as Record<string, unknown>;
  const targetTypes = resolveSchemaTypes(node);

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (targetTypes.has("boolean") && !targetTypes.has("string")) {
      if (trimmed.toLowerCase() === "true") return true;
      if (trimmed.toLowerCase() === "false") return false;
    }
    if ((targetTypes.has("number") || targetTypes.has("integer")) && !targetTypes.has("string")) {
      if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
        const parsedNum = Number(trimmed);
        if (Number.isFinite(parsedNum)) {
          return targetTypes.has("integer") && !targetTypes.has("number") ? Math.trunc(parsedNum) : parsedNum;
        }
      }
    }
    if (targetTypes.has("null") && trimmed === "null") {
      return null;
    }
    if (targetTypes.has("array") && trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return node.items ? parsed.map((item) => coerceSingleValueToSchema(item, node.items)) : parsed;
        }
      } catch {
        // Keep raw value if unparseable
      }
    }
    if (targetTypes.has("object") && trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return coerceToolArgsToSchema(parsed as Record<string, unknown>, node);
        }
      } catch {
        // Keep raw value if unparseable
      }
    }
    return value;
  }

  if (Array.isArray(value) && node.items) {
    return value.map((item) => coerceSingleValueToSchema(item, node.items));
  }
  if (value && typeof value === "object" && node.properties) {
    return coerceToolArgsToSchema(value as Record<string, unknown>, node);
  }
  return value;
}

/**
 * Coerces stringified scalar/JSON tool arguments (such as `"42"`, `"true"`, or `"[...]"`)
 * back into the types declared by a tool's JSON Schema before validation/execution.
 */
export function coerceToolArgsToSchema(
  args: Record<string, unknown>,
  schema: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!schema || typeof schema !== "object") return args;
  const props = schema.properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return args;

  const propSchemas = props as Record<string, unknown>;
  const next: Record<string, unknown> = { ...args };
  for (const [key, val] of Object.entries(next)) {
    const fieldSchema = propSchemas[key];
    if (fieldSchema) {
      next[key] = coerceSingleValueToSchema(val, fieldSchema);
    }
  }
  return next;
}

const ANSI_ESCAPE_RE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ANSI escape sequence stripping
  /\u001b(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const DIAGNOSTIC_LINE_RE =
  /\b(error|failed|failure|exception|fatal|traceback|warn(?:ing)?|panic|cannot|enoent|econnrefused|timed?\s*out|status(?:\s*code)?:\s*[45]\d\d)\b/i;

/**
 * Strips noisy ANSI color escapes and condenses oversized tool outputs while preserving
 * head, key diagnostic/error lines from the middle, and tail for LLM tool loops.
 */
export function condenseToolResultForLlm(
  rawOutput: string,
  options?: { maxChars?: number; toolName?: string },
): string {
  const maxChars = Math.max(1_000, options?.maxChars ?? 12_000);
  const cleaned = (rawOutput ?? "")
    .replace(ANSI_ESCAPE_RE, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");

  const finalizeOutput = (resultText: string): string => {
    if (
      options?.toolName &&
      isUntrustedExternalToolName(options.toolName) &&
      resultText &&
      !resultText.startsWith("<external_content ")
    ) {
      return screenUntrustedExternalContent(resultText, { source: options.toolName }).wrappedText;
    }
    return resultText;
  };

  if (cleaned.length <= maxChars) {
    return finalizeOutput(cleaned);
  }

  const headBudget = Math.floor(maxChars * 0.32);
  const tailBudget = Math.floor(maxChars * 0.48);
  const diagBudget = Math.max(400, maxChars - headBudget - tailBudget - 260);

  const head = cleaned.slice(0, headBudget).trimEnd();
  const tailStart = Math.max(headBudget, cleaned.length - tailBudget);
  const tail = cleaned.slice(tailStart).trimStart();
  const middle = cleaned.slice(headBudget, tailStart);

  const diagnosticLines: string[] = [];
  let diagUsed = 0;
  if (middle.length > 0) {
    const seen = new Set<string>();
    for (const line of middle.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.length > 260 || seen.has(trimmed)) continue;
      if (!DIAGNOSTIC_LINE_RE.test(trimmed)) continue;
      if (diagUsed + trimmed.length + 1 > diagBudget || diagnosticLines.length >= 15) break;
      seen.add(trimmed);
      diagnosticLines.push(trimmed);
      diagUsed += trimmed.length + 1;
    }
  }

  const omittedChars = cleaned.length - head.length - tail.length;
  const parts = [
    head,
    `\n... [${omittedChars} middle chars condensed from ${cleaned.length} total chars${
      options?.toolName ? ` (${options.toolName})` : ""
    }] ...`,
  ];
  if (diagnosticLines.length > 0) {
    parts.push(`[Key diagnostics from omitted section]\n${diagnosticLines.join("\n")}`);
  }
  parts.push(tail);
  parts.push(
    "\n[Note: Output was condensed to save context tokens. Use read_file with offset/limit or grep_search if you need an exact omitted line.]",
  );
  return finalizeOutput(parts.join("\n"));
}

/**
 * Progressively prunes verbose code blocks and raw dumps from older history turns
 * while keeping the most recent turns and system messages verbatim.
 */
export function pruneTurnHistoryForContext<T extends { role: string; content: string }>(
  history: readonly T[],
  options?: { keepFullRecentCount?: number; maxOldMessageChars?: number },
): T[] {
  const keepFullRecentCount = Math.max(0, options?.keepFullRecentCount ?? 6);
  const maxOldMessageChars = Math.max(300, options?.maxOldMessageChars ?? 900);
  const cutoff = Math.max(0, history.length - keepFullRecentCount);

  return history.map((entry, idx) => {
    if (idx >= cutoff || entry.role === "system") {
      return entry;
    }
    const raw = entry.content ?? "";
    if (raw.length <= maxOldMessageChars) {
      return entry;
    }

    let compacted = raw.replace(/```[^\n]*\n([\s\S]*?)```/g, (block, inner: string) => {
      if (inner.length <= 240) return block;
      return `\`\`\`\n[code block omitted (${inner.length} chars)]\n\`\`\``;
    });

    if (compacted.length > maxOldMessageChars) {
      const headLen = Math.min(480, Math.floor(maxOldMessageChars * 0.55));
      const tailLen = Math.min(260, Math.max(120, maxOldMessageChars - headLen - 90));
      const omitted = compacted.length - headLen - tailLen;
      if (omitted > 60) {
        compacted = `${compacted.slice(0, headLen).trimEnd()}\n... [earlier turn condensed: ${omitted} chars omitted] ...\n${compacted.slice(-tailLen).trimStart()}`;
      }
    }

    if (compacted === raw) {
      return entry;
    }
    return { ...entry, content: compacted };
  });
}

export interface BotLoopCheckResult {
  allowed: boolean;
  reason?: string;
  hops: number;
}

interface BotConversationWindow {
  timestamps: number[];
  hops: number;
  cooldownUntil: number;
  recentHashes: Map<string, number>;
}

/**
 * Prevents inter-bot, webhook, and bridge reply loops using sliding-window rate limits,
 * maximum automated hop tracking (reset by human input), and SHA-256 duplicate suppression.
 */
export class BotLoopGuard {
  readonly #windows = new Map<string, BotConversationWindow>();
  readonly #maxEventsPerWindow: number;
  readonly #windowMs: number;
  readonly #cooldownMs: number;
  readonly #maxHops: number;

  constructor(options?: {
    maxEventsPerWindow?: number;
    windowMs?: number;
    cooldownMs?: number;
    maxHops?: number;
  }) {
    this.#maxEventsPerWindow = Math.max(3, options?.maxEventsPerWindow ?? 20);
    this.#windowMs = Math.max(10_000, options?.windowMs ?? 300_000);
    this.#cooldownMs = Math.max(5_000, options?.cooldownMs ?? 60_000);
    this.#maxHops = Math.max(1, options?.maxHops ?? 4);
  }

  #getWindow(key: string): BotConversationWindow {
    let entry = this.#windows.get(key);
    if (!entry) {
      entry = { timestamps: [], hops: 0, cooldownUntil: 0, recentHashes: new Map() };
      this.#windows.set(key, entry);
    }
    return entry;
  }

  recordHumanTurn(conversationKey: string, now = Date.now()): void {
    const win = this.#getWindow(conversationKey);
    win.hops = 0;
    win.cooldownUntil = 0;
    win.timestamps = win.timestamps.filter((t) => now - t <= this.#windowMs);
  }

  checkAndRecordAutomatedTurn(
    conversationKey: string,
    payloadText: string,
    options?: {
      incrementHop?: boolean;
      checkDuplicate?: boolean;
      enforceRateLimit?: boolean;
      duplicateWindowMs?: number;
      now?: number;
    },
  ): BotLoopCheckResult {
    const now = options?.now ?? Date.now();
    const win = this.#getWindow(conversationKey);
    const shouldCheckDuplicate = options?.checkDuplicate ?? options?.incrementHop !== false;
    const shouldEnforceRateLimit = options?.enforceRateLimit !== false;
    const duplicateWindowMs = Math.max(1_000, options?.duplicateWindowMs ?? 60_000);

    if (shouldEnforceRateLimit && win.cooldownUntil > now) {
      return {
        allowed: false,
        hops: win.hops,
        reason: `Loop guard cooldown active (${Math.ceil((win.cooldownUntil - now) / 1000)}s remaining).`,
      };
    }

    win.timestamps = win.timestamps.filter((t) => now - t <= this.#windowMs);
    for (const [hash, ts] of win.recentHashes.entries()) {
      if (now - ts > Math.max(this.#windowMs, duplicateWindowMs)) {
        win.recentHashes.delete(hash);
      }
    }

    const nextHops = options?.incrementHop === false ? win.hops : win.hops + 1;
    if (options?.incrementHop !== false && nextHops > this.#maxHops) {
      win.cooldownUntil = now + this.#cooldownMs;
      return {
        allowed: false,
        hops: win.hops,
        reason: `Automated bot-to-bot reply chain exceeded max ${this.#maxHops} hops.`,
      };
    }

    const digest = createHash("sha256").update(payloadText.trim()).digest("hex").slice(0, 24);
    const seenAt = win.recentHashes.get(digest);
    if (seenAt !== undefined && now - seenAt <= duplicateWindowMs && shouldCheckDuplicate) {
      return {
        allowed: false,
        hops: win.hops,
        reason: `Duplicate automated reply suppressed within ${Math.round(duplicateWindowMs / 1000)}s window.`,
      };
    }

    if (shouldEnforceRateLimit && win.timestamps.length >= this.#maxEventsPerWindow) {
      win.cooldownUntil = now + this.#cooldownMs;
      return {
        allowed: false,
        hops: win.hops,
        reason: `Automated turn rate limit (${this.#maxEventsPerWindow} events/${Math.round(this.#windowMs / 1000)}s) exceeded.`,
      };
    }

    if (shouldEnforceRateLimit) {
      win.timestamps.push(now);
    }
    win.recentHashes.set(digest, now);
    win.hops = nextHops;
    return { allowed: true, hops: win.hops };
  }

  clear(): void {
    this.#windows.clear();
  }
}
