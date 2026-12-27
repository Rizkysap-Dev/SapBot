import type { Agent, IssuePriority, Message, ProjectIssue } from "@sapbot/contracts";

export type SpotlightQuickActionId = "explain" | "fix" | "summarize" | "translate" | "review";

export interface SpotlightQuickActionDef {
  id: SpotlightQuickActionId;
  labelEn: string;
  labelId: string;
}

export const SPOTLIGHT_QUICK_ACTIONS: readonly SpotlightQuickActionDef[] = [
  { id: "explain", labelEn: "Explain", labelId: "Jelaskan" },
  { id: "fix", labelEn: "Fix Error", labelId: "Perbaiki" },
  { id: "summarize", labelEn: "Summarize", labelId: "Ringkas" },
  { id: "translate", labelEn: "Translate", labelId: "Terjemahkan" },
  { id: "review", labelEn: "Review Code", labelId: "Review Kode" },
];

export function spotlightSource(prompt: string, capture: { ocrText: string } | null) {
  if (capture)
    return {
      kind: prompt.trim() ? "screen-and-text" : "screen",
      text: prompt.trim() || capture.ocrText.trim(),
    } as const;
  if (prompt.trim()) return { kind: "text", text: prompt.trim() } as const;
  return { kind: "clipboard", text: "" } as const;
}

export function providerCheckTarget(providerId: string, model: string, credentialProvider: string | null) {
  if (credentialProvider && credentialProvider !== providerId)
    return { providerId: credentialProvider, model: "" };
  return { providerId, model: model.trim() };
}

export function buildSpotlightQuickActionPrompt(
  actionId: SpotlightQuickActionId,
  sourceText: string,
  preferIndonesian = false,
): string {
  const cleaned = sourceText.trim().slice(0, 8_000);
  const instructionMap: Record<SpotlightQuickActionId, { en: string; id: string }> = {
    explain: {
      en: "Explain the following clearly and concisely, highlighting key takeaways:",
      id: "Jelaskan isi berikut secara jelas dan ringkas beserta poin utamanya:",
    },
    fix: {
      en: "Diagnose the root cause and provide the exact fix for the following issue or error:",
      id: "Diagnosa akar masalah dan berikan perbaikan yang tepat untuk error/masalah berikut:",
    },
    summarize: {
      en: "Summarize the following into concise bullet points with action items:",
      id: "Ringkas isi berikut menjadi poin-poin singkat beserta tindak lanjutnya:",
    },
    translate: {
      en: "Translate the following naturally into English (or Indonesian if already English):",
      id: "Terjemahkan teks berikut secara alami ke Bahasa Indonesia (atau ke Bahasa Inggris jika sudah Bahasa Indonesia):",
    },
    review: {
      en: "Review the following code for bugs, security risks, edge cases, and improvements:",
      id: "Tinjau kode berikut untuk bug, risiko keamanan, edge case, dan perbaikannya:",
    },
  };
  const instruction = preferIndonesian ? instructionMap[actionId].id : instructionMap[actionId].en;
  if (!cleaned) return instruction;
  return `${instruction}\n\n\`\`\`text\n${cleaned}\n\`\`\``;
}

export interface IssueAutoTriageSuggestion {
  priority: IssuePriority;
  assigneeAgentId: string | null;
  assigneeName: string | null;
  reason: string;
}

const URGENT_RE =
  /\b(p0|urgent|critical|outage|down|crash|security|vulnerability|exploit|data loss|hotfix)\b/i;
const HIGH_RE = /\b(p1|bug|error|broken|fail|failing|regression|blocker|blocked|timeout|high)\b/i;
const LOW_RE = /\b(typo|cleanup|chore|docs|readme|nit|polish|low|minor|refactor)\b/i;

function tokenizeForMatch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 3);
}

/**
 * Recommends optimal priority and best-fit specialist agent for a Kanban issue
 * based on title/description severity cues and agent role/description overlap.
 */
export function suggestIssueAutoTriage(
  issue: Pick<ProjectIssue, "title" | "description" | "acceptanceCriteria" | "priority" | "assigneeAgentId">,
  agents: readonly Agent[],
): IssueAutoTriageSuggestion {
  const combined = `${issue.title} ${issue.description ?? ""} ${issue.acceptanceCriteria ?? ""}`.trim();
  let priority: IssuePriority = "medium";
  let priorityReason = "standard feature/task scope";

  if (URGENT_RE.test(combined)) {
    priority = "urgent";
    priorityReason = "critical/security/crash keywords detected";
  } else if (HIGH_RE.test(combined)) {
    priority = "high";
    priorityReason = "bug/failure/blocker keywords detected";
  } else if (LOW_RE.test(combined)) {
    priority = "low";
    priorityReason = "docs/polish/cleanup scope detected";
  }

  const issueTokens = new Set(tokenizeForMatch(combined));
  let bestAgent: Agent | null = null;
  let bestScore = 0;

  for (const agent of agents) {
    const profileTokens = tokenizeForMatch(`${agent.name} ${agent.role} ${agent.description}`);
    let score = 0;
    for (const tok of profileTokens) {
      if (issueTokens.has(tok)) score += 2;
    }
    // Domain keyword boosts
    const roleLower = `${agent.name} ${agent.role} ${agent.description}`.toLowerCase();
    if (/(research|analy|intel|market)/i.test(combined) && /(research|analy|intel)/i.test(roleLower)) {
      score += 3;
    }
    if (
      /(video|image|design|ui|ux|content|copy|social|post)/i.test(combined) &&
      /(content|design|creative|social|media)/i.test(roleLower)
    ) {
      score += 3;
    }
    if (
      /(code|api|bug|test|deploy|docker|vps|server|sql|db|auth)/i.test(combined) &&
      /(engineer|dev|code|ops|architect|backend|frontend)/i.test(roleLower)
    ) {
      score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      bestAgent = agent;
    }
  }

  const chosen = bestAgent ?? agents[0] ?? null;
  const reasonParts = [`Priority → ${priority} (${priorityReason})`];
  if (chosen) {
    reasonParts.push(
      bestScore > 0
        ? `Assignee → ${chosen.name} (matched role/expertise)`
        : `Assignee → ${chosen.name} (default lead)`,
    );
  }

  return {
    priority,
    assigneeAgentId: chosen?.id ?? null,
    assigneeName: chosen?.name ?? null,
    reason: reasonParts.join(" · "),
  };
}

export interface MessageDeliverableItem {
  kind: "file" | "artifact" | "url";
  label: string;
  target: string;
  version?: number;
}

const FILE_TOOL_RE =
  /(write_file|edit_file|create_file|save_file|replace_in_file|generate_image|generate_voiceover|write_workspace_file)/i;
const ARTIFACT_TOOL_RE = /(create_artifact|update_artifact|canvas_)/i;

function extractPathFromToolArgs(rawArgs: string): string | null {
  try {
    const parsed = JSON.parse(rawArgs) as Record<string, unknown>;
    for (const key of ["path", "filePath", "relativePath", "file", "outputPath", "targetPath"]) {
      const val = parsed[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
  } catch {
    const match = /"(?:path|filePath|relativePath|outputPath)"\s*:\s*"([^"]+)"/.exec(rawArgs);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function artifactResult(output: string): MessageDeliverableItem | null {
  try {
    const result = JSON.parse(output);
    if (
      typeof result?.id !== "string" ||
      !result.id.trim() ||
      typeof result.title !== "string" ||
      !result.title.trim() ||
      !Number.isSafeInteger(result.version) ||
      result.version < 1
    )
      return null;
    return { kind: "artifact", target: result.id, label: result.title, version: result.version };
  } catch {
    return null;
  }
}

/**
 * Extracts key created/edited files, Canvas artifacts, and preview links from multi-step
 * assistant turns so users get a scannable Deliverable-First summary bar above long tool traces.
 */
export function extractMessageDeliverables(
  message: Pick<Message, "role" | "status" | "content" | "toolCalls">,
): MessageDeliverableItem[] {
  if (message.role !== "assistant" || message.status !== "completed") return [];
  const items: MessageDeliverableItem[] = [];
  const seen = new Set<string>();
  let hasArtifactOrFile = false;

  const pushUnique = (item: MessageDeliverableItem) => {
    const key = JSON.stringify([item.kind, item.target, item.version]);
    if (seen.has(key) || items.length >= 8) return;
    seen.add(key);
    items.push(item);
  };

  for (const tc of message.toolCalls ?? []) {
    if (tc.status !== "completed" || !tc.output?.trim()) continue;
    const rawArgs = typeof tc.input === "string" ? tc.input : "";
    if (ARTIFACT_TOOL_RE.test(tc.name)) {
      const artifact = artifactResult(tc.output);
      if (!artifact) continue;
      hasArtifactOrFile = true;
      pushUnique(artifact);
      continue;
    }
    if (FILE_TOOL_RE.test(tc.name)) {
      const confirmed = /^(?:Wrote \d+ bytes to |Updated )(.+)$/.exec(tc.output.trim())?.[1];
      const p =
        confirmed ||
        extractPathFromToolArgs(tc.output) ||
        (tc.output.trim() === "ok" ? extractPathFromToolArgs(rawArgs) : null);
      if (p) {
        hasArtifactOrFile = true;
        const base = p.split("/").pop() || p;
        pushUnique({ kind: "file", label: base, target: p });
      }
    }
  }

  // Only surface URLs if this was a multi-step turn (>= 2 tool calls) or produced files/artifacts
  if (hasArtifactOrFile || (message.toolCalls?.length ?? 0) >= 2) {
    const urlRe = /https?:\/\/[^\s)>"'`]+/g;
    let match: RegExpExecArray | null = urlRe.exec(message.content || "");
    while (match !== null) {
      const cleanUrl = match[0].replace(/[.,;:!?]+$/, "");
      try {
        const parsed = new URL(cleanUrl);
        pushUnique({
          kind: "url",
          label: parsed.host + (parsed.pathname !== "/" ? parsed.pathname.slice(0, 28) : ""),
          target: cleanUrl,
        });
      } catch {
        // ignore invalid URL
      }
      match = urlRe.exec(message.content || "");
    }
  }

  if (!hasArtifactOrFile && (message.toolCalls?.length ?? 0) < 2) {
    return [];
  }
  return items;
}
