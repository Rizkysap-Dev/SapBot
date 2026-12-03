import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Agent, MeetingNoteRecord, SummarizeMeetingInput, WsServerEvent } from "@sapbot/contracts";
import type { TurnHistoryEntry } from "../providers/driver.js";
import type { SapBotDatabase } from "../storage/database.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import type { VoiceService } from "./voice-service.js";

export interface MeetingNotesServiceDeps {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  voiceService: VoiceService;
  runQuickPrompt: (agentId: string, prompt: string, history?: TurnHistoryEntry[]) => Promise<string>;
  emit: (event: WsServerEvent) => void;
}

function slugifyTitle(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "meeting-note"
  );
}

/**
 * Generates clean deterministic summary & action items locally when offline
 * or when no active LLM provider is available.
 */
export function buildDeterministicMeetingSummary(
  transcript: string,
  titleHint?: string,
  now: Date = new Date(),
): { title: string; summary: string; actionItems: string[] } {
  const clean = transcript.replace(/\s+/g, " ").trim();
  const sentences = clean
    .split(/(?<=[.!?\n])\s+/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);

  const dateStamp = now.toISOString().slice(0, 16).replace("T", " ");
  const title = titleHint?.trim() || `Meeting Notes (${dateStamp})`;

  const actionPattern =
    /\b(?:todo|to-do|action item|follow[\s-]?up|next step|deadline|assign(?:ed)?|we will|i will|let's|need to|should|must|besok|akan|perlu|tolong|mohon|pastikan|deadline)\b/i;

  const actionItems: string[] = [];
  const summaryParts: string[] = [];

  for (const sentence of sentences) {
    if (actionPattern.test(sentence) && actionItems.length < 10) {
      actionItems.push(sentence.replace(/^[-*•\d.)\s]+/, "").slice(0, 240));
    } else if (summaryParts.length < 4) {
      summaryParts.push(sentence.slice(0, 280));
    }
  }

  const summary =
    summaryParts.length > 0
      ? summaryParts.join(" ")
      : clean.slice(0, 500) || "Meeting recorded without identifiable summary points.";

  return {
    title,
    summary,
    actionItems,
  };
}

/**
 * Parses LLM JSON output (with tolerant markdown code-fence stripping) into
 * structured meeting title, summary, and action items.
 */
export function parseStructuredMeetingLlmResponse(
  rawReply: string,
  fallbackTranscript: string,
  titleHint?: string,
): { title: string; summary: string; actionItems: string[] } {
  const fallback = buildDeterministicMeetingSummary(fallbackTranscript, titleHint);
  const trimmed = rawReply.trim();
  if (!trimmed) return fallback;

  const jsonBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidateJson = jsonBlockMatch?.[1]?.trim() ?? trimmed;
  const braceStart = candidateJson.indexOf("{");
  const braceEnd = candidateJson.lastIndexOf("}");
  if (braceStart >= 0 && braceEnd > braceStart) {
    try {
      const parsed = JSON.parse(candidateJson.slice(braceStart, braceEnd + 1)) as {
        title?: unknown;
        summary?: unknown;
        actionItems?: unknown;
      };
      const title =
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim().slice(0, 160)
          : fallback.title;
      const summary =
        typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : fallback.summary;
      const actionItems = Array.isArray(parsed.actionItems)
        ? parsed.actionItems
            .map((item) => String(item ?? "").trim())
            .filter(Boolean)
            .slice(0, 15)
        : fallback.actionItems;
      return { title, summary, actionItems };
    } catch {
      // Fall back below
    }
  }

  return {
    title: titleHint?.trim() || fallback.title,
    summary: trimmed.slice(0, 2_000),
    actionItems: fallback.actionItems,
  };
}

export function formatMeetingNoteMarkdown(note: {
  title: string;
  durationSeconds: number;
  summary: string;
  actionItems: string[];
  transcript: string;
  audioSources: ("microphone" | "system")[];
  createdAt: string;
}): string {
  const mins = Math.floor(note.durationSeconds / 60);
  const secs = Math.round(note.durationSeconds % 60);
  const durationLabel = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  const lines: string[] = [
    `# ${note.title}`,
    "",
    `- **Recorded:** ${note.createdAt}`,
    `- **Duration:** ${durationLabel}`,
    `- **Audio Sources:** ${note.audioSources.join(" + ")}`,
    "",
    "## Summary",
    note.summary.trim(),
    "",
    "## Action Items",
    ...(note.actionItems.length > 0
      ? note.actionItems.map((item) => `- [ ] ${item}`)
      : ["- No explicit action items detected."]),
    "",
    "## Transcript",
    note.transcript.trim(),
    "",
  ];
  return lines.join("\n");
}

/**
 * Manages audio-to-notes meeting transcription, structured AI summarization,
 * portable Markdown persistence inside the agent workspace, and memory indexing.
 */
export class MeetingNotesService {
  readonly #deps: MeetingNotesServiceDeps;

  constructor(deps: MeetingNotesServiceDeps) {
    this.#deps = deps;
  }

  listNotes(agentId?: string, limit = 50): MeetingNoteRecord[] {
    return this.#deps.db.listMeetingNotes(agentId, limit);
  }

  deleteNote(id: string): boolean {
    return this.#deps.db.deleteMeetingNote(id);
  }

  #resolveTargetAgent(agentId?: string, threadId?: string): Agent {
    const thread = threadId ? this.#deps.db.getThread(threadId) : null;
    if (threadId && !thread) throw new Error("Meeting thread not found.");
    if (agentId) {
      const explicit = this.#deps.db.getAgent(agentId);
      if (!explicit) throw new Error("Meeting agent not found.");
      if (thread && thread.agentId !== explicit.id) {
        throw new Error("Meeting thread does not belong to the selected agent.");
      }
      return explicit;
    }
    if (thread) {
      const owner = this.#deps.db.getAgent(thread.agentId);
      if (!owner) throw new Error("Meeting thread agent not found.");
      return owner;
    }
    const agents = this.#deps.db.listAgents();
    const first = agents[0];
    if (!first) {
      throw new Error("No agent available to process meeting notes.");
    }
    return first;
  }

  async summarizeRecording(input: SummarizeMeetingInput): Promise<MeetingNoteRecord> {
    const agent = this.#resolveTargetAgent(input.agentId, input.threadId);
    const personal = this.#deps.db.getPersonalSettings();

    let transcript = (input.transcript ?? "").trim();
    if (!transcript && input.audioBase64?.trim()) {
      const sttResult = await this.#deps.voiceService.transcribe(
        {
          audioBase64: input.audioBase64.trim(),
          mimeType: input.mimeType?.trim() || "audio/wav",
          language: personal.spokenLanguage || "auto",
        },
        personal,
      );
      transcript = sttResult.transcript.trim();
    }

    if (!transcript) {
      throw new Error("Meeting recording contains no transcribable speech or transcript text.");
    }

    let structured = buildDeterministicMeetingSummary(transcript, input.title);
    try {
      const prompt = [
        "Summarize the following meeting transcript concisely in the same language as the transcript.",
        'Return ONLY valid JSON: {"title":"...","summary":"...","actionItems":["..."]}.',
        input.title?.trim() ? `Title hint: ${input.title.trim()}` : "",
        "",
        "Transcript:",
        transcript.slice(0, 24_000),
      ]
        .filter(Boolean)
        .join("\n");
      const llmReply = await this.#deps.runQuickPrompt(agent.id, prompt, []);
      structured = parseStructuredMeetingLlmResponse(llmReply, transcript, input.title);
    } catch {
      // Keep deterministic summary fallback when model/network is offline or unavailable
    }

    // Recheck after transcription/model awaits, before persisting any meeting data.
    this.#resolveTargetAgent(agent.id, input.threadId);
    const now = new Date();
    const datePrefix = now.toISOString().slice(0, 10);
    const meetingsDir = path.join(agent.workspacePath, "Meetings");
    mkdirSync(meetingsDir, { recursive: true });
    let markdownPath = path.join(meetingsDir, `${datePrefix}-${slugifyTitle(structured.title)}.md`);
    if (existsSync(markdownPath)) {
      markdownPath = path.join(
        meetingsDir,
        `${datePrefix}-${slugifyTitle(structured.title)}-${now.getTime().toString().slice(-4)}.md`,
      );
    }

    const audioSources: ("microphone" | "system")[] =
      input.audioSources && input.audioSources.length > 0 ? input.audioSources : ["microphone"];

    const markdownText = formatMeetingNoteMarkdown({
      title: structured.title,
      durationSeconds: input.durationSeconds ?? 0,
      summary: structured.summary,
      actionItems: structured.actionItems,
      transcript,
      audioSources,
      createdAt: now.toISOString(),
    });
    writeFileSync(markdownPath, markdownText, "utf8");

    let memoryId: string | null = null;
    if (input.saveToMemory !== false) {
      const actionPreview =
        structured.actionItems.length > 0
          ? `\nAction items: ${structured.actionItems.map((a) => `- ${a}`).join("; ")}`
          : "";
      const mem = this.#deps.db.createMemory({
        agentId: agent.id,
        content: `[Meeting: ${structured.title}] ${structured.summary}${actionPreview}`.slice(0, 1_800),
        tags: ["meeting-note", "action-items"],
        scope: "private",
        threadId: input.threadId ?? null,
      });
      memoryId = mem.id;
      this.#deps.emit({ type: "memory.updated", agentId: agent.id });
    }

    const saved = this.#deps.db.createMeetingNote({
      agentId: agent.id,
      threadId: input.threadId ?? null,
      title: structured.title,
      durationSeconds: input.durationSeconds ?? 0,
      transcript,
      summary: structured.summary,
      actionItems: structured.actionItems,
      markdownPath,
      memoryId,
      audioSources,
    });

    if (input.postToThread !== false && input.threadId) {
      const thread = this.#deps.db.getThread(input.threadId);
      if (thread) {
        const msgContent = [
          `### 📝 ${saved.title}`,
          "",
          saved.summary,
          "",
          ...(saved.actionItems.length > 0
            ? ["**Action Items:**", ...saved.actionItems.map((a) => `- [ ] ${a}`), ""]
            : []),
          `_Saved to \`Meetings/${path.basename(markdownPath)}\`${memoryId ? " & agent memory" : ""}._`,
        ].join("\n");
        const msg = this.#deps.db.createMessage({
          threadId: thread.id,
          agentId: agent.id,
          role: "assistant",
          content: msgContent,
          status: "completed",
        });
        this.#deps.emit({ type: "message.created", message: msg });
        this.#deps.emit({ type: "message.completed", message: msg });
      }
    }

    return saved;
  }
}
