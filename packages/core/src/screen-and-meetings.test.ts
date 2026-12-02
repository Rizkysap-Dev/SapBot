import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  buildDeterministicMeetingSummary,
  formatMeetingNoteMarkdown,
  formatScreenContextPromptBlock,
  listMacWindowsViaCoreGraphics,
  MeetingNotesService,
  parseAppleVisionOcrJson,
  parseStructuredMeetingLlmResponse,
  SapBotDatabase,
  VoiceService,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Native Screen Context, Vision OCR Helpers & Meeting Notes Service", () => {
  it("parses Apple Vision OCR JSON blocks and formats structured screen context prompts", () => {
    const sampleJson = JSON.stringify({
      text: "Build Failed\nType error in App.tsx",
      blocks: [
        {
          text: "Build Failed",
          confidence: 0.98,
          box: { x: 0.1, y: 0.2, width: 0.4, height: 0.05 },
        },
        {
          text: "Type error in App.tsx",
          confidence: 0.91,
          box: { x: 0.1, y: 0.28, width: 0.6, height: 0.05 },
        },
      ],
    });
    const parsed = parseAppleVisionOcrJson(sampleJson);
    assert.equal(parsed.blocks.length, 2);
    assert.equal(parsed.blocks[0]?.confidence, 0.98);
    assert.match(parsed.text, /Type error in App\.tsx/);

    assert.deepEqual(parseAppleVisionOcrJson("invalid-json"), { text: "", blocks: [] });

    const formatted = formatScreenContextPromptBlock({
      ok: true,
      sourceKind: "element",
      appName: "Xcode",
      windowTitle: "SapBot.xcodeproj",
      ocrText: parsed.text,
      ocrBlocks: parsed.blocks,
      elementInfo: {
        appName: "Xcode",
        role: "AXTextField",
        title: "Build Log",
        value: "1 error found",
      },
      engine: "apple-vision",
    });
    assert.match(formatted, /App: Xcode \| Window: SapBot\.xcodeproj/);
    assert.match(formatted, /role=AXTextField/);
    assert.match(formatted, /Extracted OCR Text/);
  });

  it("summarizes meetings with LLM JSON & offline fallback, saves Markdown + memory + thread post", async () => {
    const transcript = [
      "Welcome everyone to the sprint planning sync.",
      "We agreed to ship the release candidate by Friday.",
      "Action item: Budi will update the CI workflow before Thursday.",
      "Todo: Sari needs to verify mobile pairing on iOS.",
    ].join(" ");

    const deterministic = buildDeterministicMeetingSummary(transcript, "Sprint Planning");
    assert.equal(deterministic.title, "Sprint Planning");
    assert.ok(deterministic.actionItems.length >= 2);
    assert.ok(deterministic.summary.length > 10);

    const parsedLlm = parseStructuredMeetingLlmResponse(
      '```json\n{"title":"Q4 Sync","summary":"Aligned on release Friday.","actionItems":["Update CI"]}\n```',
      transcript,
    );
    assert.equal(parsedLlm.title, "Q4 Sync");
    assert.equal(parsedLlm.summary, "Aligned on release Friday.");
    assert.deepEqual(parsedLlm.actionItems, ["Update CI"]);

    const mdPreview = formatMeetingNoteMarkdown({
      title: "Q4 Sync",
      durationSeconds: 125,
      summary: "Aligned on release Friday.",
      actionItems: ["Update CI"],
      transcript,
      audioSources: ["microphone", "system"],
      createdAt: "2026-12-02T10:00:00.000Z",
    });
    assert.match(mdPreview, /Duration:\*\* 2m 5s/);
    assert.match(mdPreview, /microphone \+ system/);
    assert.match(mdPreview, /- \[ \] Update CI/);

    const root = makeTempDir("sapbot-meetings-");
    const ws = new WorkspaceManager(root);
    const db = new SapBotDatabase(":memory:");
    const { agent, defaultThread } = db.createAgent({
      name: "ChiefOfStaff",
      role: "coordinator",
      accent: "sky",
      systemPrompt: "Helpful coordinator",
      workspacePath: ws.ensureAgentWorkspace("ChiefOfStaff", "agent-cos-1"),
      providerId: "anthropic",
      model: "claude-sonnet-4-6",
      permissionMode: "workspace-only",
    });

    const emittedEvents: string[] = [];
    const voiceService = new VoiceService(db, ws.baseRoot);
    const meetingService = new MeetingNotesService({
      db,
      workspaceManager: ws,
      voiceService,
      runQuickPrompt: async () =>
        JSON.stringify({
          title: "Architecture Alignment",
          summary: "Confirmed native macOS Spotlight & Vision OCR design.",
          actionItems: ["Ship PR to main", "Verify macOS desktop build"],
        }),
      emit: (ev) => {
        emittedEvents.push(ev.type);
      },
    });

    const note = await meetingService.summarizeRecording({
      agentId: agent.id,
      threadId: defaultThread.id,
      transcript,
      durationSeconds: 95,
      audioSources: ["microphone", "system"],
      postToThread: true,
      saveToMemory: true,
    });

    assert.equal(note.title, "Architecture Alignment");
    assert.deepEqual(note.actionItems, ["Ship PR to main", "Verify macOS desktop build"]);
    assert.deepEqual(note.audioSources, ["microphone", "system"]);
    assert.ok(note.markdownPath && existsSync(note.markdownPath));
    assert.match(readFileSync(note.markdownPath, "utf8"), /Architecture Alignment/);
    assert.ok(note.memoryId);

    const memories = db.listMemories(agent.id);
    assert.ok(memories.some((m) => m.id === note.memoryId && m.tags.includes("meeting-note")));

    const threadMsgs = db.listMessages(defaultThread.id);
    assert.ok(threadMsgs.some((m) => m.role === "assistant" && m.content.includes("Architecture Alignment")));

    assert.ok(emittedEvents.includes("memory.updated"));
    assert.ok(emittedEvents.includes("message.completed"));

    const listed = meetingService.listNotes(agent.id);
    assert.equal(listed.length, 1);
    assert.equal(listed[0]?.id, note.id);

    // Also test offline fallback when runQuickPrompt fails
    const offlineService = new MeetingNotesService({
      db,
      workspaceManager: ws,
      voiceService,
      runQuickPrompt: async () => {
        throw new Error("Offline no auth");
      },
      emit: () => {},
    });
    const offlineNote = await offlineService.summarizeRecording({
      agentId: agent.id,
      title: "Offline Standup",
      transcript: "Action item: review PR tomorrow before lunch.",
      durationSeconds: 42,
      postToThread: false,
      saveToMemory: false,
    });
    assert.equal(offlineNote.title, "Offline Standup");
    assert.equal(offlineNote.memoryId, null);

    assert.equal(meetingService.deleteNote(note.id), true);
    assert.equal(meetingService.listNotes(agent.id).length, 1);

    db.close();
  });

  it("lists desktop windows safely on current platform without crashing", async () => {
    const windows = await listMacWindowsViaCoreGraphics({ cacheDir: makeTempDir("sapbot-cg-") });
    assert.ok(Array.isArray(windows));
  });
});
