import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type Agent,
  type Channel,
  type ChannelMessage,
  isAutonomousPermissionMode,
  type Message,
  type ServerSettings,
  type SkillSummary,
  type Thread,
  type ToolCallRecord,
  type WsServerEvent,
} from "@sapbot/contracts";
import type { TurnHistoryEntry } from "../providers/driver.js";
import { ensureMemoryEmbedding, isMemoryActive } from "../services/hybrid-memory-service.js";
import { installSkillMarkdown } from "../services/instance-transfer.js";
import type { MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import {
  recordSkillUsage,
  resolveSkillMaturity,
  resolveSkillOrigin,
  setSkillOriginAndMaturity,
} from "../services/skill-curator.js";
import type { SapBotDatabase } from "../storage/database.js";
import {
  type PreloadedSkillEntry,
  refineSkillMarkdownFile,
  type WorkspaceManager,
} from "../workspace/workspace-manager.js";

/**
 * Strips query parameters and hash fragments from a URL before persisting it into
 * long-term browsing memory, and skips local/private network hosts.
 */
export function sanitizeBrowsingMemoryUrl(rawUrl: string): string | null {
  try {
    const cleaned = rawUrl.trim().replace(/[),.;]+$/, "");
    const u = new URL(cleaned);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "[::1]" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return null;
    }
    const pathname = u.pathname && u.pathname !== "/" ? u.pathname : "";
    return `${u.origin}${pathname}`;
  } catch {
    return null;
  }
}

/**
 * Redacts common token/secret patterns and query strings inside browsing memory snippets.
 */
export function redactSensitiveBrowsingSnippet(snippet: string): string {
  return snippet
    .replace(/https?:\/\/[^\s"'<>]+/gi, (match) => sanitizeBrowsingMemoryUrl(match) ?? "[redacted-local-url]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[REDACTED]")
    .replace(
      /\b(sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{20,})\b/g,
      "[REDACTED]",
    )
    .replace(
      /([?&](?:token|key|api_key|apikey|secret|code|password|auth|access_token|session)=)[^&\s#]+/gi,
      "$1[REDACTED]",
    );
}

/**
 * Selects a verified lightweight utility model for background summarization/compaction tasks.
 * Returns `null` when the current model is already lightweight, when using local/custom endpoints,
 * or when no verified lighter model exists for the provider.
 */
export function selectLightweightUtilityModel(
  providerId: string,
  currentModel?: string | null,
  customProviderBaseUrl?: string | null,
): string | null {
  const customBase = customProviderBaseUrl?.trim();
  if (customBase) {
    const normalizedBase = customBase.toLowerCase();
    const isOfficialEndpoint =
      normalizedBase.startsWith("https://api.openai.com") ||
      normalizedBase.startsWith("https://api.anthropic.com");
    if (!isOfficialEndpoint) {
      return null;
    }
  }

  const normalizedProvider = providerId.trim().toLowerCase();
  const normalizedModel = (currentModel ?? "").trim().toLowerCase();

  switch (normalizedProvider) {
    case "claude":
      return normalizedModel.includes("haiku") ? null : "claude-haiku-5-5";
    case "anthropic":
      return normalizedModel.includes("haiku") ? null : "claude-haiku-4-5-20251001";
    case "codex":
      return normalizedModel.includes("mini") ||
        normalizedModel.includes("nano") ||
        normalizedModel.includes("fast")
        ? null
        : "gpt-5.4-mini";
    case "openai":
      if (normalizedModel.includes("mini") || normalizedModel.includes("nano")) {
        return null;
      }
      return normalizedModel.startsWith("gpt-5") ? "gpt-5.4-mini" : "gpt-4.1-mini";
    case "gemini":
    case "antigravity":
      return normalizedModel.includes("flash") || normalizedModel.includes("lite")
        ? null
        : "gemini-2.5-flash";
    default:
      return null;
  }
}

const PROFILE_TRANSFORM_PREFIX_RE =
  /^\s*(?:translate|terjemahkan|paraphrase|parafrase|rewrite|tulis\s+ulang|summarize|ringkas|quote|kutip(?:an)?|example|contoh|convert|ubah\s+ke|format|proofread|cek\s+ejaan|baca(?:kan)?)\b[^.\n]{0,60}[:\n]/iu;
const PROFILE_NAME_RE =
  /\b(?:my\s+name\s+is|nama\s+saya(?:\s+adalah)?)\s+([\p{L}\p{N}._-]{2,40}(?:\s+[\p{L}\p{N}._-]{2,40})?)/iu;
const PROFILE_ROLE_RE = /\b(?:i\s+am\s+a|i'm\s+a|saya\s+(?:seorang|bekerja\s+sebagai))\s+([^.\n,;]{3,80})/iu;
const PROFILE_NEGATED_IDENTITY_RE =
  /\b(?:not\s+my\s+name|my\s+name\s+is\s+not|don'?t\s+call\s+me|bukan\s+nama\s+saya|nama\s+saya\s+bukan|jangan\s+panggil\s+saya|i\s+am\s+not\s+a|saya\s+bukan(?:\s+seorang)?)\b/iu;

function stripQuotedTextForProfile(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]+`/g, " ")
    .replace(/"[^"\n]{1,400}"/g, " ")
    .replace(/“[^”\n]{1,400}”/g, " ")
    .replace(/«[^»\n]{1,400}»/g, " ")
    .replace(/(^|[\s(:])'[^'\n]{2,400}'(?=[\s.,!?;:)]|$)/g, "$1 ")
    .replace(/^\s*>.*$/gm, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function classifyProfileSlot(line: string): "name" | "role" | null {
  if (PROFILE_NAME_RE.test(line)) return "name";
  if (PROFILE_ROLE_RE.test(line)) return "role";
  return null;
}

/**
 * Deterministically extracts durable user profile facts (identity, conventions,
 * language/tooling preferences) from a user prompt and merges them into a bounded
 * single-document profile string. Returns `null` when nothing new was learned.
 */
export function extractUserProfileUpdates(prompt: string, existingProfile = ""): string | null {
  const trimmed = prompt.trim();
  if (!trimmed || trimmed.length > 4000) return null;
  if (PROFILE_TRANSFORM_PREFIX_RE.test(trimmed)) return null;

  const unquoted = stripQuotedTextForProfile(trimmed);
  if (!unquoted) return null;

  const candidates: Array<{ text: string; slot: "name" | "role" | null }> = [];

  if (!PROFILE_NEGATED_IDENTITY_RE.test(unquoted)) {
    const nameMatch = unquoted.match(PROFILE_NAME_RE);
    if (nameMatch?.[0]) {
      candidates.push({ text: nameMatch[0].replace(/\s+/g, " ").trim(), slot: "name" });
    }
    const roleMatch = unquoted.match(PROFILE_ROLE_RE);
    if (roleMatch?.[0]) {
      candidates.push({ text: roleMatch[0].replace(/\s+/g, " ").trim(), slot: "role" });
    }
  }

  const preferenceRegex =
    /(?:^|[\s.!?,;])((?:i\s+prefer|always\s+use|never\s+use|always\s+reply\s+in|please\s+always|saya\s+lebih\s+suka|selalu\s+(?:pakai|gunakan|jawab\s+(?:pakai|dengan))|jangan\s+(?:pernah\s+)?(?:pakai|gunakan)|our\s+convention\s+is|konvensi\s+kita(?:\s+adalah)?)\s+[^.\n]{4,180})/giu;
  for (const match of unquoted.matchAll(preferenceRegex)) {
    const captured = match[1]?.replace(/\s+/g, " ").trim();
    if (captured && captured.length >= 10) {
      candidates.push({ text: captured.slice(0, 200), slot: null });
    }
  }

  if (candidates.length === 0) return null;

  const existingLines = existingProfile
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^User Profile:\s*/i, "")
        .replace(/^\s*[-*]\s+/, "")
        .trim(),
    )
    .filter((line) => line.length >= 6);

  const normalizeKey = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();

  let merged = [...existingLines];
  let changed = false;

  for (const candidate of candidates) {
    const key = normalizeKey(candidate.text);
    if (!key) continue;
    const existingKeys = new Set(merged.map(normalizeKey));
    if (existingKeys.has(key)) continue;

    if (candidate.slot) {
      merged = merged.filter((line) => classifyProfileSlot(line) !== candidate.slot);
    }
    merged.push(candidate.text);
    changed = true;
  }

  if (!changed) return null;

  const bounded = merged.slice(-12);
  let output = `User Profile:\n${bounded.map((item) => `- ${item}`).join("\n")}`;
  while (output.length > 1100 && bounded.length > 1) {
    bounded.shift();
    output = `User Profile:\n${bounded.map((item) => `- ${item}`).join("\n")}`;
  }
  return output;
}

/**
 * Returns the deduplicated list of skills that were either auto-preloaded
 * for the turn or explicitly opened via `read_local_skill`.
 */
export function detectUsedSkills(
  preloadedSkills: readonly PreloadedSkillEntry[],
  toolCalls: readonly ToolCallRecord[],
  allSkills: readonly SkillSummary[],
): SkillSummary[] {
  const byPath = new Map<string, SkillSummary>();
  for (const entry of preloadedSkills) {
    byPath.set(entry.skill.path, entry.skill);
  }

  for (const tc of toolCalls) {
    if (tc.name !== "read_local_skill") continue;
    const inputText = (tc.input ?? "").toLowerCase();
    for (const skill of allSkills) {
      if (byPath.has(skill.path)) continue;
      const slugDir = path.basename(path.dirname(skill.path)).toLowerCase();
      if (
        inputText.includes(skill.path.toLowerCase()) ||
        (skill.name.length >= 3 && inputText.includes(skill.name.toLowerCase())) ||
        (slugDir.length >= 3 && inputText.includes(slugDir))
      ) {
        byPath.set(skill.path, skill);
      }
    }
  }

  return Array.from(byPath.values());
}

export interface ReviewCadenceDecision {
  memoryDue: boolean;
  skillDue: boolean;
  nextTurnsSinceMemory: number;
  nextToolItersSinceSkill: number;
}

/**
 * Evaluates Hermes-style dual self-learning cadence from turn counts, tool iterations, and frequency setting.
 */
export function resolveReviewCadence(params: {
  frequency: ServerSettings["memoryReviewFrequency"];
  turnsSinceMemory: number;
  toolItersSinceSkill: number;
  currentTurnToolCount: number;
  minIntervalElapsed: boolean;
}): ReviewCadenceDecision {
  const nextTurns = params.turnsSinceMemory + 1;
  const nextToolIters = params.toolItersSinceSkill + params.currentTurnToolCount;

  let memoryDue = false;
  if (params.frequency === "every-turn") {
    memoryDue = true;
  } else if (params.frequency === "daily") {
    memoryDue = params.minIntervalElapsed || nextTurns >= 4;
  } else if (params.frequency === "weekly") {
    memoryDue = params.minIntervalElapsed || nextTurns >= 12;
  }

  const skillDue = params.currentTurnToolCount >= 4 || nextToolIters >= 6;
  return {
    memoryDue,
    skillDue,
    nextTurnsSinceMemory: memoryDue ? 0 : nextTurns,
    nextToolItersSinceSkill: skillDue ? 0 : nextToolIters,
  };
}

/**
 * Normalizes a text snippet for near-duplicate memory detection across review runs.
 */
function normalizeMemoryFingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function hasNearDuplicateMemory(candidate: string, existingContents: readonly string[]): boolean {
  const needle = normalizeMemoryFingerprint(candidate);
  if (!needle || needle.length < 12) return true;
  for (const existing of existingContents) {
    const hay = normalizeMemoryFingerprint(existing);
    if (!hay) continue;
    if (hay === needle || hay.includes(needle) || needle.includes(hay)) {
      return true;
    }
  }
  return false;
}

/**
 * Deduplicates explicit "remember / ingat" directives strictly within the active
 * scope without rejecting short facts or collapsing substrings across unrelated threads.
 */
export function hasExactScopedDuplicateMemory(
  candidate: string,
  scopedActiveContents: readonly string[],
): boolean {
  const needle = normalizeMemoryFingerprint(candidate);
  if (!needle || needle.length < 2) return true;
  for (const existing of scopedActiveContents) {
    if (normalizeMemoryFingerprint(existing) === needle) {
      return true;
    }
  }
  return false;
}

/**
 * Parses concise `- ...` memory bullets from AI background extraction, ignoring `NONE` or noisy headers.
 */
export function parseExtractedMemoryLines(raw: string, maxItems = 2): string[] {
  const trimmed = raw.trim();
  if (!trimmed || /^none\b/iu.test(trimmed)) return [];
  const out: string[] = [];
  for (const rawLine of trimmed.split(/\r?\n/u)) {
    const cleaned = rawLine
      .trim()
      .replace(/^[-*•\d.)]+\s*/u, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned || cleaned.length < 16 || /^none\b/iu.test(cleaned)) continue;
    out.push(cleaned.slice(0, 420));
    if (out.length >= maxItems) break;
  }
  return out;
}

export interface SynthesizedSkillSpec {
  slug: string;
  name: string;
  description: string;
  instructions: string;
}

/**
 * Parses a structured JSON or fenced JSON skill draft returned by the background AI synthesizer,
 * enforcing <=60 char frontmatter description and standard sections.
 */
export function parseSynthesizedSkillPayload(raw: string): SynthesizedSkillSpec | null {
  const trimmed = raw.trim();
  if (!trimmed || /^none\b/iu.test(trimmed)) return null;
  const jsonText = trimmed
    .replace(/^```(?:json)?\s*/iu, "")
    .replace(/\s*```$/u, "")
    .trim();
  const startIdx = jsonText.indexOf("{");
  const endIdx = jsonText.lastIndexOf("}");
  if (startIdx < 0 || endIdx <= startIdx) return null;

  try {
    const parsed = JSON.parse(jsonText.slice(startIdx, endIdx + 1)) as Partial<SynthesizedSkillSpec>;
    const rawSlug = String(parsed.slug ?? parsed.name ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/gu, "-")
      .replace(/^-+|-+$/gu, "");
    if (rawSlug.length < 4) return null;
    const slug = (rawSlug.startsWith("learned-") ? rawSlug : `learned-${rawSlug}`).slice(0, 48);
    const name = String(parsed.name ?? slug)
      .replace(/[\r\n"`#<>]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 64);
    let description = String(parsed.description ?? "")
      .replace(/[\r\n"`#<>]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (description.length < 12) return null;
    if (description.length > 60) {
      description = `${description.slice(0, 57).trimEnd()}...`;
    }
    const instructions = String(parsed.instructions ?? "").trim();
    if (instructions.length < 40) return null;
    return { slug, name: name || slug, description, instructions };
  } catch {
    return null;
  }
}

export interface CompactionAndReviewDeps {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  emit: (event: WsServerEvent) => void;
  isDisposed: () => boolean;
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history?: TurnHistoryEntry[],
    overrides?: {
      overrideModel?: string | null;
      nonInteractive?: boolean;
      minimalContext?: boolean;
      disableTools?: boolean;
      internalSystemCall?: boolean;
      forkFromSystemPrefix?: string;
      allowedToolNames?: readonly string[];
    },
  ) => Promise<string>;
}

/**
 * Handles thread compaction (deterministic + background LLM upgrade),
 * automatic post-turn memory extraction, and closed-loop skill refinement/synthesis.
 */
export class CompactionAndReviewService {
  private readonly deps: CompactionAndReviewDeps;
  private readonly consecutiveCompactions = new Map<string, number>();
  private readonly recentSkillRefinements = new Map<string, number>();
  private readonly reviewCadenceByAgent = new Map<
    string,
    { turnsSinceMemoryReview: number; toolItersSinceSkillReview: number }
  >();
  private readonly reviewGenerationByAgent = new Map<string, number>();

  constructor(deps: CompactionAndReviewDeps) {
    this.deps = deps;
  }

  /**
   * Preempts any in-flight background learning review for `agentId` so a new owner turn is never overwritten.
   */
  cancelAgentBackgroundReview(agentId: string): void {
    const nextGen = (this.reviewGenerationByAgent.get(agentId) ?? 0) + 1;
    this.reviewGenerationByAgent.set(agentId, nextGen);
  }

  #getReviewGeneration(agentId: string): number {
    return this.reviewGenerationByAgent.get(agentId) ?? 0;
  }

  #isReviewStale(agentId: string, expectedGeneration: number): boolean {
    return this.deps.isDisposed() || this.#getReviewGeneration(agentId) !== expectedGeneration;
  }

  getConsecutiveCompactions(threadId: string): number {
    return this.consecutiveCompactions.get(threadId) ?? 0;
  }

  setConsecutiveCompactions(threadId: string, count: number): void {
    this.consecutiveCompactions.set(threadId, count);
  }

  clearThreadState(threadId: string): void {
    this.consecutiveCompactions.delete(threadId);
  }

  pruneRecentSkillRefinements(cutoffMs: number): void {
    for (const [key, ts] of this.recentSkillRefinements.entries()) {
      if (ts < cutoffMs) {
        this.recentSkillRefinements.delete(key);
      }
    }
  }

  dispose(): void {
    this.consecutiveCompactions.clear();
    this.recentSkillRefinements.clear();
    this.reviewCadenceByAgent.clear();
    this.reviewGenerationByAgent.clear();
  }

  compactThread(threadId: string, keepRecentCount = 6, preserveCounter = false): Thread {
    const preThread = this.deps.db.getThread(threadId);
    const priorSummary = preThread?.compactedSummary ?? "";
    let toCompact: Message[] = [];
    const compacted = this.deps.db.compactThread(threadId, keepRecentCount, {
      onArchived: (rows) => {
        toCompact = rows.filter((row) => !(row.role === "user" && row.status === "interrupted"));
      },
    });
    if (!preserveCounter) {
      this.consecutiveCompactions.set(threadId, 0);
    }
    this.deps.emit({ type: "thread.upserted", historyChanged: true, thread: compacted });
    if (toCompact.length >= 2) {
      void this.#upgradeThreadCompactionWithLlm(
        compacted.id,
        compacted.agentId,
        toCompact,
        priorSummary,
        compacted.compactedSummary,
      ).catch(() => {});
    }
    return compacted;
  }

  async #synthesizeSummaryWithLlm(
    agentId: string,
    transcriptLines: readonly string[],
    priorSummary = "",
  ): Promise<string> {
    if (this.deps.isDisposed() || transcriptLines.length === 0) return "";
    const agent = this.deps.db.getAgent(agentId);
    if (!agent) return "";

    const serverSettings = this.deps.db.getServerSettings();
    const picked = this.deps.db.pickAvailableAccount(agent.providerId, agent.preferredAccountId);
    const cred = this.deps.db.getProviderCredential(agent.providerId);
    const customProvider = serverSettings.customProviders.find((p) => p.id === agent.providerId);
    const hasConfiguredAuth = Boolean(
      picked.accountId || picked.apiKey || cred?.apiKey || customProvider?.baseUrl,
    );
    if (!hasConfiguredAuth) return "";

    const summaryPrompt = [
      "[System Compaction Task — Do not call any tools. Respond only with a concise structured bullet summary.]",
      "Summarize the following earlier conversation turns into 4-8 concise bullet points preserving:",
      "1. Key user goals, constraints, and decisions",
      "2. Modified or referenced file paths and symbols",
      "3. Pending next steps or unresolved issues",
      priorSummary.trim()
        ? `\nPrior compacted history to retain/merge:\n${priorSummary.trim().slice(-2400)}`
        : "",
      "",
      transcriptLines.join("\n"),
    ]
      .filter(Boolean)
      .join("\n");

    const effectiveBaseUrl = picked.baseUrl ?? customProvider?.baseUrl ?? null;
    const lightModel = selectLightweightUtilityModel(
      agent.providerId,
      agent.model,
      customProvider ? effectiveBaseUrl || "custom" : effectiveBaseUrl,
    );

    let llmSummary = await this.deps
      .runQuickPrompt(agent.id, summaryPrompt, [], {
        nonInteractive: true,
        minimalContext: true,
        disableTools: true,
        internalSystemCall: true,
        ...(lightModel ? { overrideModel: lightModel } : {}),
      })
      .catch(() => "");
    if ((!llmSummary || llmSummary.trim().length < 24) && lightModel && !this.deps.isDisposed()) {
      llmSummary = await this.deps
        .runQuickPrompt(agent.id, summaryPrompt, [], {
          nonInteractive: true,
          minimalContext: true,
          disableTools: true,
          internalSystemCall: true,
        })
        .catch(() => "");
    }
    const cleanSummary = llmSummary.trim();
    if (!cleanSummary || cleanSummary.length < 24 || this.deps.isDisposed()) return "";
    return cleanSummary;
  }

  async #upgradeThreadCompactionWithLlm(
    threadId: string,
    agentId: string,
    compactedMessages: readonly Message[],
    priorSummary = "",
    expectedSnapshotSummary = "",
  ): Promise<void> {
    if (this.deps.isDisposed() || compactedMessages.length === 0) return;
    if (!this.deps.db.getThread(threadId)) return;

    const transcriptLines = compactedMessages.map((m) => {
      const toolTag = m.toolCalls.length > 0 ? ` [tools: ${m.toolCalls.map((t) => t.name).join(", ")}]` : "";
      const body = m.content.replace(/\s+/g, " ").trim().slice(0, 360);
      return `[${m.role.toUpperCase()}]${toolTag}: ${body}`;
    });
    let cleanSummary = priorSummary;
    for (let i = 0; i < transcriptLines.length; i += 24) {
      cleanSummary = await this.#synthesizeSummaryWithLlm(
        agentId,
        transcriptLines.slice(i, i + 24),
        cleanSummary,
      );
      if (!cleanSummary) return;
    }
    if (!cleanSummary || this.deps.isDisposed()) return;

    const latestThread = this.deps.db.getThread(threadId);
    if (!latestThread) return;
    if (expectedSnapshotSummary && latestThread.compactedSummary !== expectedSnapshotSummary) {
      // Another newer compaction happened while the background LLM summary was running; avoid clobbering it.
      return;
    }

    const header = `Compacted ${compactedMessages.length} earlier messages (${new Date().toISOString().slice(0, 16)}):`;
    const mergedBody = priorSummary.trim()
      ? `${priorSummary.trim().slice(-2400)}\n\n${header}\n${cleanSummary.slice(0, 3000)}`
      : `${header}\n${cleanSummary.slice(0, 3600)}`;

    const updated = this.deps.db.updateThreadCompactedSummary(threadId, mergedBody.slice(0, 6000));
    if (updated) {
      this.deps.emit({ type: "thread.upserted", thread: updated });
    }
  }

  compactChannel(channelId: string, keepRecentCount = 8): Channel {
    const preChannel = this.deps.db.getChannel(channelId);
    if (!preChannel) throw new Error(`Channel not found: ${channelId}`);
    const priorSummary = preChannel.compactedSummary ?? "";
    let toCompact: ChannelMessage[] = [];
    const compacted = this.deps.db.compactChannel(channelId, keepRecentCount, {
      onArchived: (rows) => {
        toCompact = rows;
      },
    });
    this.deps.emit({ type: "channel.upserted", historyChanged: true, channel: compacted });

    const summaryAgentId =
      preChannel.ownerAgentId ?? preChannel.memberAgentIds[0] ?? this.deps.db.listAgents()[0]?.id;
    if (toCompact.length >= 2 && summaryAgentId) {
      void this.#upgradeChannelCompactionWithLlm(
        compacted.id,
        summaryAgentId,
        toCompact,
        priorSummary,
        compacted.compactedSummary,
      ).catch(() => {});
    }
    return compacted;
  }

  async #upgradeChannelCompactionWithLlm(
    channelId: string,
    agentId: string,
    compactedMessages: readonly ChannelMessage[],
    priorSummary = "",
    expectedSnapshotSummary = "",
  ): Promise<void> {
    if (this.deps.isDisposed() || compactedMessages.length === 0) return;
    const transcriptLines = compactedMessages.map((m) => {
      const body = m.content.replace(/\s+/g, " ").trim().slice(0, 360);
      return `[${m.senderName}]: ${body}`;
    });
    let cleanSummary = priorSummary;
    for (let i = 0; i < transcriptLines.length; i += 24) {
      cleanSummary = await this.#synthesizeSummaryWithLlm(
        agentId,
        transcriptLines.slice(i, i + 24),
        cleanSummary,
      );
      if (!cleanSummary) return;
    }
    if (!cleanSummary || this.deps.isDisposed()) return;

    const latestChannel = this.deps.db.getChannel(channelId);
    if (!latestChannel) return;
    if (expectedSnapshotSummary && latestChannel.compactedSummary !== expectedSnapshotSummary) {
      return;
    }

    const header = `Compacted ${compactedMessages.length} earlier channel messages (${new Date().toISOString().slice(0, 16)}):`;
    const mergedBody = priorSummary.trim()
      ? `${priorSummary.trim().slice(-2400)}\n\n${header}\n${cleanSummary.slice(0, 3600)}`
      : `${header}\n${cleanSummary.slice(0, 4200)}`;

    const updated = this.deps.db.updateChannelCompactedSummary(channelId, mergedBody.slice(0, 7500));
    if (updated) {
      this.deps.emit({ type: "channel.upserted", channel: updated });
    }
  }

  runPostTurnMemoryAndSkillReview(params: {
    agent: Agent;
    threadId?: string;
    channelId?: string;
    prompt: string;
    assistantReply: string;
    toolCalls: readonly ToolCallRecord[];
    serverSettings: ServerSettings;
    preloadedSkills?: readonly PreloadedSkillEntry[];
    availableSkills?: readonly SkillSummary[];
    triggerOrigin?: MacNodeTriggerOrigin;
    nonInteractive?: boolean;
    parentSystemPrompt?: string;
    outcome?: "success" | "failure";
    tokensUsed?: number;
  }): void {
    const {
      agent,
      threadId,
      channelId,
      prompt,
      assistantReply,
      toolCalls,
      serverSettings,
      preloadedSkills = [],
      availableSkills = [],
      triggerOrigin = "owner",
      nonInteractive = false,
      parentSystemPrompt,
      outcome = "success",
      tokensUsed,
    } = params;

    // Track skill usage and outcome telemetry regardless of refinement or failure outcome
    // so both success rates and failures are accurately reflected in Skill Studio.
    const usedSkills = detectUsedSkills(preloadedSkills, toolCalls, availableSkills);
    if (triggerOrigin === "owner" && !nonInteractive) {
      for (const used of usedSkills) {
        try {
          recordSkillUsage(used.path, { outcome, tokensUsed });
        } catch {
          // Ignore read-only skill directories
        }
      }
    }

    // Security guardrail: Never let failed turns, external bridges, webhooks, routines, or
    // inter-agent turns mutate `user-profile`, auto-memories, or `SKILL.md` instructions.
    if (outcome !== "success" || triggerOrigin !== "owner" || nonInteractive) {
      return;
    }
    const trimmedPrompt = prompt.trim();
    const originScope = channelId ? ("channel" as const) : ("private" as const);

    let memoryCreated = false;
    const embCfg = this.deps.db.resolveEmbeddingProviderConfig();
    const hasRemoteEmbed = Boolean(embCfg.openaiApiKey || embCfg.geminiApiKey || embCfg.ollamaBaseUrl);
    const allAgentMemories = this.deps.db.listMemories(agent.id);
    const reviewNowMs = Date.now();
    const activeAgentMemories = allAgentMemories.filter((m) => isMemoryActive(m, reviewNowMs));
    const existingMemoryContents = activeAgentMemories.map((m) => m.content);
    const targetChannelId = channelId ?? null;
    const targetThreadId = channelId ? null : (threadId ?? null);
    const scopedActiveMemoryContents = activeAgentMemories
      .filter((m) => {
        return (
          (m.scope ?? "private") === originScope &&
          (m.channelId ?? null) === targetChannelId &&
          (m.threadId ?? null) === targetThreadId
        );
      })
      .map((m) => m.content);
    const scheduleMemoryEmbed = (mem: ReturnType<SapBotDatabase["createMemory"]>) => {
      if (!hasRemoteEmbed) return;
      void ensureMemoryEmbedding(this.deps.db, mem, embCfg).catch(() => {});
    };

    // 1. Explicit "remember / ingat / save to memory / catat" directive
    const explicitMatch = trimmedPrompt.match(
      /^(?:remember|ingat|save to memory|catat|tolong ingat)[:\s]+(.+)/i,
    );
    if (explicitMatch?.[1]?.trim()) {
      const candidateText = explicitMatch[1].trim().slice(0, 1000);
      if (!hasExactScopedDuplicateMemory(candidateText, scopedActiveMemoryContents)) {
        const createdMem = this.deps.db.createMemory({
          agentId: agent.id,
          content: candidateText,
          tags: ["auto-learned", "explicit-remember"],
          memoryType: "semantic",
          scope: originScope,
          channelId: targetChannelId,
          threadId: targetThreadId,
        });
        existingMemoryContents.push(candidateText);
        scopedActiveMemoryContents.push(candidateText);
        scheduleMemoryEmbed(createdMem);
        memoryCreated = true;
      }
    }

    // 1b. Structured User Modeling: maintain a single deduplicated `user-profile` memory per agent (only in direct private turns, never from channel context)
    let updatedProfile: string | null = null;
    if (!channelId && serverSettings.autoProfileMemoryEnabled !== false) {
      const existingProfile =
        this.deps.db
          .listMemories(agent.id)
          .find(
            (m) => isMemoryActive(m, reviewNowMs) && m.tags.some((t) => t.toLowerCase() === "user-profile"),
          )?.content ?? "";
      updatedProfile = extractUserProfileUpdates(trimmedPrompt, existingProfile);
      if (updatedProfile) {
        const profileMem = this.deps.db.upsertTaggedSingletonMemory(
          agent.id,
          "user-profile",
          updatedProfile,
          ["user-preference", "auto-learned"],
        );
        scheduleMemoryEmbed(profileMem);
        memoryCreated = true;
      }
    }

    // 2. Browsing memory capture when browsingMemoryEnabled is active and web/browser tools ran (sanitized URLs, stripped query/fragment, no private hosts)
    if (serverSettings.browsingMemoryEnabled) {
      for (const tc of toolCalls) {
        if (
          tc.status === "completed" &&
          (tc.name === "browser_action" ||
            tc.name === "browser_open" ||
            tc.name === "fetch_url" ||
            tc.name === "web_fetch" ||
            tc.name === "web_search")
        ) {
          const urlMatch = `${tc.input ?? ""} ${tc.output ?? ""}`.match(/https?:\/\/[^\s"'<>]+/i);
          const visitedUrl = urlMatch?.[0] ? sanitizeBrowsingMemoryUrl(urlMatch[0]) : null;
          if (visitedUrl) {
            const firstLine = redactSensitiveBrowsingSnippet(
              (tc.output ?? "").replace(/\s+/g, " ").trim().slice(0, 220),
            );
            const candidateBrowse = `Visited ${visitedUrl}${firstLine ? ` — ${firstLine}` : ""}`;
            const alreadyVisited = existingMemoryContents.some(
              (c) => c.includes(`Visited ${visitedUrl}`) || hasNearDuplicateMemory(candidateBrowse, [c]),
            );
            if (!alreadyVisited) {
              const browseMem = this.deps.db.createMemory({
                agentId: agent.id,
                content: candidateBrowse,
                tags: ["browsing", "auto-learned"],
                scope: originScope,
                channelId: channelId ?? null,
                threadId: channelId ? null : (threadId ?? null),
              });
              existingMemoryContents.push(candidateBrowse);
              scheduleMemoryEmbed(browseMem);
              memoryCreated = true;
            }
            break;
          }
        }
      }
    }

    // 3. Cadence + time-gated memory review pass ("every-turn" | "daily" | "weekly" | "manual")
    const prevCadence = this.reviewCadenceByAgent.get(agent.id) ?? {
      turnsSinceMemoryReview: 0,
      toolItersSinceSkillReview: 0,
    };
    const freq = serverSettings.memoryReviewFrequency ?? "daily";
    const lastReviewKey = `memory_review_last_at:${agent.id}`;
    const lastReviewIso = this.deps.db.getSetting(lastReviewKey);
    const lastReviewMs = lastReviewIso ? Date.parse(lastReviewIso) : 0;
    const nowMs = Date.now();
    const minIntervalMs = freq === "every-turn" ? 0 : freq === "daily" ? 24 * 3_600_000 : 7 * 24 * 3_600_000;
    const minIntervalElapsed =
      minIntervalMs === 0 || !Number.isFinite(lastReviewMs) || nowMs - lastReviewMs >= minIntervalMs;

    const cadence = resolveReviewCadence({
      frequency: freq,
      turnsSinceMemory: prevCadence.turnsSinceMemoryReview,
      toolItersSinceSkill: prevCadence.toolItersSinceSkillReview,
      currentTurnToolCount: toolCalls.length,
      minIntervalElapsed,
    });
    this.reviewCadenceByAgent.set(agent.id, {
      turnsSinceMemoryReview: cadence.nextTurnsSinceMemory,
      toolItersSinceSkillReview: cadence.nextToolItersSinceSkill,
    });

    const reviewGeneration = this.#getReviewGeneration(agent.id);

    if (freq !== "manual" && cadence.memoryDue) {
      this.deps.db.setSetting(lastReviewKey, new Date(nowMs).toISOString());
      if (!updatedProfile) {
        const preferenceRegex =
          /(?:i prefer|always use|never use|saya lebih suka|selalu gunakan|jangan pernah gunakan|konvensi kita|our convention is)\s+([^.\n]{8,220})/i;
        const prefMatch = trimmedPrompt.match(preferenceRegex);
        if (prefMatch?.[0]) {
          const prefText = prefMatch[0].trim().slice(0, 500);
          if (!hasNearDuplicateMemory(prefText, existingMemoryContents)) {
            const prefMem = this.deps.db.createMemory({
              agentId: agent.id,
              content: prefText,
              tags: ["auto-review", "user-preference"],
              scope: originScope,
              channelId: channelId ?? null,
              threadId: channelId ? null : (threadId ?? null),
            });
            existingMemoryContents.push(prefText);
            scheduleMemoryEmbed(prefMem);
            memoryCreated = true;
          }
        }
      }

      if (trimmedPrompt.length >= 24 && assistantReply.trim().length >= 32) {
        void this.#extractMemoriesFromTurnWithAi({
          agent,
          threadId,
          channelId,
          originScope,
          prompt: trimmedPrompt,
          assistantReply,
          toolCalls,
          parentSystemPrompt,
          expectedGeneration: reviewGeneration,
        }).catch(() => {});
      }
    }

    if (memoryCreated) {
      this.deps.emit({ type: "memory.updated", agentId: agent.id });
    }

    if (!serverSettings.skillLearningFromMemory) {
      return;
    }

    // 4. Closed-loop skill refinement: if existing skill(s) were used and the turn recovered from a tool error
    //    or completed a multi-step workflow, refine that skill's SKILL.md asynchronously.
    const failedTools = toolCalls.filter((tc) => tc.status === "error");
    const completedTools = Array.from(
      new Set(toolCalls.filter((tc) => tc.status === "completed").map((tc) => tc.name)),
    );
    const hasRecoveredError = failedTools.length > 0 && assistantReply.trim().length > 40;
    const hasMultiStepWorkflow = toolCalls.length >= 4 && assistantReply.trim().length > 120;

    if (usedSkills.length > 0 && (hasRecoveredError || hasMultiStepWorkflow)) {
      const targetSkill = usedSkills.find(
        (skill) => skill.scope === "agent" || isAutonomousPermissionMode(agent.permissionMode),
      );
      if (targetSkill) {
        const lastRefinedAt = this.recentSkillRefinements.get(targetSkill.path) ?? 0;
        if (nowMs - lastRefinedAt >= 10 * 60_000) {
          this.recentSkillRefinements.set(targetSkill.path, nowMs);
          void this.#refineUsedSkillFromTurn({
            agent,
            skill: targetSkill,
            prompt: trimmedPrompt,
            assistantReply,
            toolCalls,
            parentSystemPrompt,
            expectedGeneration: reviewGeneration,
          }).catch(() => {
            // Non-blocking background refinement; ignore errors
          });
        }
      }
    }

    // 5. Structured Skill Synthesis when a non-trivial tool workflow succeeds without a matched skill
    if (
      usedSkills.length === 0 &&
      (toolCalls.length >= 4 || cadence.skillDue) &&
      completedTools.length >= 2 &&
      assistantReply.trim().length > 120
    ) {
      void this.#synthesizeNewSkillFromTurn({
        agent,
        prompt: trimmedPrompt,
        assistantReply,
        toolCalls,
        completedTools,
        failedTools,
        parentSystemPrompt,
        expectedGeneration: reviewGeneration,
      }).catch(() => {});
    }
  }

  async #callBackgroundUtilityPrompt(params: {
    agent: Agent;
    prompt: string;
    parentSystemPrompt?: string;
    expectedGeneration: number;
  }): Promise<string> {
    if (this.#isReviewStale(params.agent.id, params.expectedGeneration)) return "";
    const serverSettings = this.deps.db.getServerSettings();
    const picked = this.deps.db.pickAvailableAccount(
      params.agent.providerId,
      params.agent.preferredAccountId,
    );
    const cred = this.deps.db.getProviderCredential(params.agent.providerId);
    const customProvider = serverSettings.customProviders.find((p) => p.id === params.agent.providerId);
    const hasConfiguredAuth = Boolean(
      picked.accountId || picked.apiKey || cred?.apiKey || customProvider?.baseUrl,
    );
    if (!hasConfiguredAuth) return "";

    const effectiveBaseUrl = picked.baseUrl ?? customProvider?.baseUrl ?? null;
    const lightModel = selectLightweightUtilityModel(
      params.agent.providerId,
      params.agent.model,
      customProvider ? effectiveBaseUrl || "custom" : effectiveBaseUrl,
    );
    const canForkCachePrefix = Boolean(params.parentSystemPrompt?.trim());
    const response = await this.deps
      .runQuickPrompt(params.agent.id, params.prompt, [], {
        nonInteractive: true,
        disableTools: true,
        internalSystemCall: true,
        ...(canForkCachePrefix
          ? {
              forkFromSystemPrefix: params.parentSystemPrompt,
              allowedToolNames: [],
            }
          : {
              minimalContext: true,
              ...(lightModel ? { overrideModel: lightModel } : {}),
            }),
      })
      .catch(() => "");

    if (this.#isReviewStale(params.agent.id, params.expectedGeneration)) {
      return "";
    }
    return response;
  }

  async #extractMemoriesFromTurnWithAi(params: {
    agent: Agent;
    threadId?: string;
    channelId?: string;
    originScope: "private" | "channel";
    prompt: string;
    assistantReply: string;
    toolCalls: readonly ToolCallRecord[];
    parentSystemPrompt?: string;
    expectedGeneration: number;
  }): Promise<void> {
    const nowMs = Date.now();
    const existingContents = this.deps.db
      .listMemories(params.agent.id)
      .filter((m) => isMemoryActive(m, nowMs))
      .slice(0, 60)
      .map((m) => m.content);
    const existingSnippet = existingContents
      .slice(0, 10)
      .map((c) => `- ${c.slice(0, 120)}`)
      .join("\n");
    const toolTrace = params.toolCalls
      .slice(-6)
      .map((tc) => `- ${tc.name} [${tc.status}] ${(tc.input ?? "").slice(0, 100)}`)
      .join("\n");

    const extractPrompt = [
      "[System Memory Review Task — Do not call tools.]",
      "Extract 0-2 durable, high-value facts from this turn (project paths, server ports/hosts, architectural choices, tool/workflow preferences) NOT already stored.",
      "Do NOT store ephemeral status messages, greetings, or generic summaries.",
      "If nothing durable should be remembered, reply strictly: NONE",
      "Otherwise reply ONLY with 1-2 concise bullets starting with '- ' (max 240 chars each).",
      existingSnippet ? `\nExisting saved memories (avoid duplicates):\n${existingSnippet}` : "",
      `\nOwner message: ${params.prompt.slice(0, 700)}`,
      toolTrace ? `Tools:\n${toolTrace}` : "",
      `Assistant reply summary: ${params.assistantReply.replace(/\s+/g, " ").trim().slice(0, 600)}`,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await this.#callBackgroundUtilityPrompt({
      agent: params.agent,
      prompt: extractPrompt,
      parentSystemPrompt: params.parentSystemPrompt,
      expectedGeneration: params.expectedGeneration,
    });
    const candidates = parseExtractedMemoryLines(raw, 2);
    if (candidates.length === 0 || this.#isReviewStale(params.agent.id, params.expectedGeneration)) {
      return;
    }

    let created = false;
    const embCfg = this.deps.db.resolveEmbeddingProviderConfig();
    const hasRemoteEmbed = Boolean(embCfg.openaiApiKey || embCfg.geminiApiKey || embCfg.ollamaBaseUrl);
    for (const candidate of candidates) {
      if (hasNearDuplicateMemory(candidate, existingContents)) continue;
      existingContents.push(candidate);
      const mem = this.deps.db.createMemory({
        agentId: params.agent.id,
        content: candidate,
        tags: ["auto-learned", "ai-review"],
        scope: params.originScope,
        channelId: params.channelId ?? null,
        threadId: params.channelId ? null : (params.threadId ?? null),
      });
      if (hasRemoteEmbed) {
        void ensureMemoryEmbedding(this.deps.db, mem, embCfg).catch(() => {});
      }
      created = true;
    }
    if (created) {
      this.deps.emit({ type: "memory.updated", agentId: params.agent.id });
    }
  }

  async #synthesizeNewSkillFromTurn(params: {
    agent: Agent;
    prompt: string;
    assistantReply: string;
    toolCalls: readonly ToolCallRecord[];
    completedTools: readonly string[];
    failedTools: readonly ToolCallRecord[];
    parentSystemPrompt?: string;
    expectedGeneration: number;
  }): Promise<void> {
    const existingSkills = this.deps.workspaceManager.listSkills(params.agent.workspacePath);
    const toolTrace = params.toolCalls
      .slice(-10)
      .map(
        (tc) =>
          `- ${tc.name} [${tc.status}] input=${(tc.input ?? "").slice(0, 120)} output=${(tc.output ?? "").replace(/\s+/g, " ").slice(0, 160)}`,
      )
      .join("\n");

    const synthPrompt = [
      "[System Skill-Synthesis Task (/learn standard) — Do not call tools.]",
      "If this completed multi-step workflow contains a genuinely reusable technique, return a single JSON object with keys:",
      '{"slug":"learned-...","name":"Human Title","description":"One sentence <= 60 chars.","instructions":"# Title\\n\\n## When to Use\\n...\\n\\n## Procedure\\n...\\n\\n## Pitfalls\\n...\\n\\n## Verification\\n..."}',
      "Keep `description` strictly <= 60 characters and concrete (not generic). Reply strictly NONE if this was one-off chatter.",
      "",
      `User request: ${params.prompt.slice(0, 400)}`,
      `Tool trace:\n${toolTrace}`,
      `Outcome: ${params.assistantReply.replace(/\s+/g, " ").trim().slice(0, 600)}`,
    ].join("\n");

    const raw = await this.#callBackgroundUtilityPrompt({
      agent: params.agent,
      prompt: synthPrompt,
      parentSystemPrompt: params.parentSystemPrompt,
      expectedGeneration: params.expectedGeneration,
    });
    if (this.#isReviewStale(params.agent.id, params.expectedGeneration)) return;

    let spec = parseSynthesizedSkillPayload(raw);

    const isExplicitSkillRefusal = (text: string): boolean => {
      const cleaned = text.trim();
      if (!cleaned) return false;
      return (
        /^(?:none|no\s+reusable|not\s+(?:a\s+)?reusable|no\s+skill|skip|tidak\s+ada|bukan\s+skill)\b/iu.test(
          cleaned,
        ) ||
        /\b(?:not\s+(?:a\s+)?reusable|one-off\s+(?:chatter|lookup|task)|no\s+reusable\s+(?:skill|workflow|technique))\b/iu.test(
          cleaned,
        )
      );
    };

    // Deterministic structured fallback ONLY when not explicitly refused by the LLM
    // and capped to prevent draft skill sprawl in the workspace.
    const existingAutoDraftCount = existingSkills.filter((s) => {
      const slug = path.basename(path.dirname(s.path));
      return (
        resolveSkillOrigin(slug, undefined) === "auto-learned" &&
        resolveSkillMaturity(slug, undefined) === "draft"
      );
    }).length;
    if (
      !spec &&
      !isExplicitSkillRefusal(raw) &&
      existingAutoDraftCount < 12 &&
      (params.completedTools.length >= 3 || params.failedTools.length > 0)
    ) {
      const titleWords =
        params.prompt
          .toLowerCase()
          .match(/[\p{L}\p{N}]+/gu)
          ?.filter((w) => w.length >= 3)
          .slice(0, 4) ?? [];
      if (titleWords.length < 2) return;
      const slug = `learned-${titleWords.join("-")}`.slice(0, 42);
      const safePromptShort = params.prompt
        .slice(0, 42)
        .replace(/[`#<>"]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const description =
        `Workflow: ${safePromptShort}`.length > 60
          ? `${`Workflow: ${safePromptShort}`.slice(0, 57).trimEnd()}...`
          : `Workflow: ${safePromptShort}`;
      const pitfallLines =
        params.failedTools.length > 0
          ? params.failedTools
              .slice(0, 2)
              .map(
                (ft) =>
                  `- Guard against \`${ft.name}\` error: ${(ft.output ?? "failed").replace(/\s+/g, " ").trim().slice(0, 120)}`,
              )
          : ["- Verify required workspace paths/inputs before running mutating steps."];
      spec = {
        slug,
        name: slug,
        description,
        instructions: [
          `# ${slug}`,
          "",
          "## When to Use",
          `- Tasks similar to: ${params.prompt
            .slice(0, 120)
            .replace(/[`#<>]/g, " ")
            .trim()}`,
          "",
          "## Procedure",
          `1. Execute core steps with ${params.completedTools.map((t) => `\`${t}\``).join(", ")}.`,
          `2. Expected pattern: ${params.assistantReply.replace(/```+/g, "'").replace(/\s+/g, " ").trim().slice(0, 280)}`,
          "",
          "## Pitfalls",
          ...pitfallLines,
          "",
          "## Verification",
          "- Re-read modified artifacts or run targeted tests/checks to confirm clean state.",
        ].join("\n"),
      };
    }

    if (!spec) return;
    const alreadyExists = existingSkills.some(
      (s) => s.name.toLowerCase() === spec.slug || s.path.toLowerCase().includes(`/${spec.slug}/`),
    );
    if (alreadyExists) return;

    try {
      const installed = installSkillMarkdown(this.deps.workspaceManager, params.agent.workspacePath, {
        slug: spec.slug,
        name: spec.name,
        description: spec.description,
        instructions: spec.instructions,
      });
      setSkillOriginAndMaturity(installed.path, { origin: "auto-learned", maturity: "draft" });
    } catch {
      // Ignore skill write errors in read-only or restricted workspaces
    }
  }

  async #refineUsedSkillFromTurn(params: {
    agent: Agent;
    skill: SkillSummary;
    prompt: string;
    assistantReply: string;
    toolCalls: readonly ToolCallRecord[];
    parentSystemPrompt?: string;
    expectedGeneration: number;
  }): Promise<void> {
    if (this.#isReviewStale(params.agent.id, params.expectedGeneration)) return;
    const { agent, skill, prompt, assistantReply, toolCalls, parentSystemPrompt, expectedGeneration } =
      params;
    if (skill.scope === "shared" && !isAutonomousPermissionMode(agent.permissionMode)) {
      return;
    }

    let currentSkillContent = "";
    try {
      currentSkillContent = await readFile(skill.path, "utf8");
    } catch {
      return;
    }

    const failedTools = toolCalls.filter((tc) => tc.status === "error");
    const toolTrace = toolCalls
      .slice(-10)
      .map(
        (tc) =>
          `- ${tc.name} [${tc.status}] input=${(tc.input ?? "").slice(0, 120)} output=${(tc.output ?? "").replace(/\s+/g, " ").slice(0, 180)}`,
      )
      .join("\n");

    const refinePrompt = [
      "[System Skill-Refinement Task — Do not call tools.]",
      `Existing skill "${skill.name}" was used for this task.`,
      "Extract 1-2 short, reusable edge-case notes, pitfalls, or fixes discovered during this turn that are NOT already documented in the skill.",
      "If nothing genuinely reusable was discovered, reply strictly with: NONE",
      "Otherwise reply ONLY with 1-2 markdown bullets starting with '- ' (max 200 chars per bullet).",
      "",
      `Current SKILL.md snippet:\n${currentSkillContent.slice(0, 2200)}`,
      "",
      `User request: ${prompt.slice(0, 300)}`,
      `Tool trace:\n${toolTrace}`,
      `Final outcome: ${assistantReply.replace(/\s+/g, " ").trim().slice(0, 400)}`,
    ].join("\n");

    const rawSuggestion = await this.#callBackgroundUtilityPrompt({
      agent,
      prompt: refinePrompt,
      parentSystemPrompt,
      expectedGeneration,
    });

    let learnedNotes: string[] = [];
    const trimmedSuggestion = rawSuggestion.trim();
    if (trimmedSuggestion && !/^none\b/i.test(trimmedSuggestion)) {
      learnedNotes = trimmedSuggestion
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^[-*]\s+/.test(line))
        .map((line) => line.replace(/^[-*]\s+/, "").trim())
        .filter((line) => line.length >= 12)
        .slice(0, 2);
    }

    // Deterministic fallback when offline/no-auth or model skipped, ONLY on recovered tool errors
    if (learnedNotes.length === 0 && failedTools.length > 0) {
      const firstErr = failedTools[0];
      if (firstErr) {
        const errPreview = (firstErr.output ?? "command failed")
          .replace(/[`#<>]/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 140);
        learnedNotes = [
          `Guard against ${firstErr.name} error (${errPreview}); verify inputs/environment before retrying.`,
        ];
      }
    }

    if (learnedNotes.length === 0 || this.#isReviewStale(agent.id, expectedGeneration)) return;

    try {
      refineSkillMarkdownFile({
        skillPath: skill.path,
        agentWorkspacePath: agent.workspacePath,
        sharedSkillsRoot: this.deps.workspaceManager.sharedSkillsRoot,
        learnedNotes,
        allowSharedWrite: isAutonomousPermissionMode(agent.permissionMode),
      });
    } catch {
      // Ignore skill refinement errors outside authorized skill paths
    }
  }
}
