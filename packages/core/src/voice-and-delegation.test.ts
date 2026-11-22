import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  DEFAULT_SERVER_SETTINGS,
  extractSpokenForSpeech,
  formatVoiceShortcutLabel,
  PROVIDER_CATALOG,
  stripMarkdownForSpeechText,
} from "@sapbot/contracts";
import {
  detectTextLanguage,
  extractSpokenSummary,
  hasModulatedSpeechEnergy,
  matchWakeWordCommand,
  parsePcm16kMonoWavDataOffset,
  SapBotDatabase,
  SapBotOrchestrator,
  stripMarkdownForSpeech,
  VoiceService,
  WorkspaceManager,
} from "./index.js";

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('"Hai Sap" Voice Assistant, Bilingual Speech & Multi-Agent Delegation', () => {
  it("detectTextLanguage accurately distinguishes Indonesian, English, and mixed sentences", () => {
    assert.equal(
      detectTextLanguage("Halo, saya sudah memeriksa laporan riset dari agen Researcher hari ini."),
      "id",
    );
    assert.equal(
      detectTextLanguage(
        "Hello, I have already reviewed the research report from the Researcher agent today.",
      ),
      "en",
    );
    assert.equal(detectTextLanguage("Tolong update halaman Notion untuk sprint minggu ini ya."), "id");
    assert.equal(detectTextLanguage("12345", "id"), "id");
    assert.equal(detectTextLanguage("12345", "en"), "en");
  });

  it("extractSpokenSummary separates <spoken> summary from full Markdown display content", () => {
    const raw = `<spoken>Saya sudah menanyakan Researcher dan merangkum tiga temuan utamanya di layar.</spoken>

### Rincian Temuan Researcher
1. **Latensi API** turun 32%.
2. \`sqlite-vec\` berjalan stabil.
\`\`\`ts
const ok = true;
\`\`\``;

    const extracted = extractSpokenSummary(raw);
    assert.equal(
      extracted.spokenText,
      "Saya sudah menanyakan Researcher dan merangkum tiga temuan utamanya di layar.",
    );
    assert.ok(!extracted.displayMarkdown.includes("<spoken>"));
    assert.ok(extracted.displayMarkdown.includes("### Rincian Temuan Researcher"));

    const fallback = extractSpokenSummary("Halo! Ini adalah jawaban singkat. Dan ini kalimat kedua.");
    assert.ok(fallback.spokenText.includes("Halo! Ini adalah jawaban singkat."));
    assert.equal(
      stripMarkdownForSpeech("**Tebal** dan `kode` di [tautan](https://example.com)"),
      "Tebal dan kode di tautan",
    );

    const multiSpoken = extractSpokenSummary(
      `I'm here and ready.\n<spoken>I'm here and ready.</spoken>\nHalo! Cuaca Jakarta malam ini hujan ringan 28 derajat.\n<spoken>Cuaca Jakarta malam ini hujan ringan sekitar 28 derajat Celsius.</spoken>`,
    );
    assert.equal(multiSpoken.spokenText, "Cuaca Jakarta malam ini hujan ringan sekitar 28 derajat Celsius.");
    assert.ok(!multiSpoken.displayMarkdown.includes("<spoken>"));
  });

  it("matchWakeWordCommand matches 'Hai Sap' and 'Hey Sap' wake phrases and extracts trailing commands", () => {
    const res1 = matchWakeWordCommand("Hai Sap, tolong tanyakan ke Researcher progres hari ini");
    assert.equal(res1.matched, true);
    assert.equal(res1.wakePhrase, "hai sap");
    assert.equal(res1.commandText, "tolong tanyakan ke Researcher progres hari ini");

    const res2 = matchWakeWordCommand("Hey Sap! Ask Coder to run the unit tests.");
    assert.equal(res2.matched, true);
    assert.equal(res2.wakePhrase, "hey sap");
    assert.equal(res2.commandText, "Ask Coder to run the unit tests.");

    const res3 = matchWakeWordCommand("Hai Sap");
    assert.equal(res3.matched, true);
    assert.equal(res3.commandText, "");

    const res4 = matchWakeWordCommand("Selamat pagi teman-teman");
    assert.equal(res4.matched, false);

    const res5 = matchWakeWordCommand("Oi Sap, cuaca hari ini di Aceh gimana?");
    assert.equal(res5.matched, true);
    assert.equal(res5.commandText, "cuaca hari ini di Aceh gimana?");

    const res6 = matchWakeWordCommand("Halo, hai sap, oi sap!");
    assert.equal(res6.matched, true);
    assert.equal(res6.commandText, "");

    const res7 = matchWakeWordCommand("Woi Sap");
    assert.equal(res7.matched, true);
    assert.equal(res7.commandText, "");

    const res8 = matchWakeWordCommand("Hai Shab, bisa bicara dengan saya bahasa Indonesia");
    assert.equal(res8.matched, true);
    assert.equal(res8.commandText, "bisa bicara dengan saya bahasa Indonesia");

    const res9 = matchWakeWordCommand("Hai sabi cari semua berita yang terjadi di dunia");
    assert.equal(res9.matched, true);
    assert.equal(res9.commandText, "cari semua berita yang terjadi di dunia");

    const res10 = matchWakeWordCommand("Hai saap.");
    assert.equal(res10.matched, true);
    assert.equal(res10.commandText, "");

    const res11 = matchWakeWordCommand("Hai isap Apa kamu mendengar ya Terima kasih.");
    assert.equal(res11.matched, true);
    assert.equal(res11.commandText, "Apa kamu mendengar ya Terima kasih.");
  });

  it("VoiceService.postProcessTranscript collapses Whisper repetition loops and normalizes shab/sabi/saap/isap variants", () => {
    const dir = makeTempDir("sapbot-voice-pp-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const svc = new VoiceService(db, dir);
    assert.equal(
      svc.postProcessTranscript(
        "Hai Shab, bisa bicara dengan saya bahasa Indonesia. Hai Shab, bisa bicara dengan saya bahasa Indonesia. Hai Shab, bisa bicara dengan saya ba",
      ),
      "Hai Sap, bisa bicara dengan saya bahasa Indonesia.",
    );
    assert.equal(svc.postProcessTranscript("Selamat menikmati."), "");
    assert.equal(svc.postProcessTranscript("Sampai jumpa di video selanjutnya."), "");
    assert.equal(svc.postProcessTranscript("Terima kasih telah menonton."), "");
    assert.equal(svc.postProcessTranscript("Intro."), "");
    assert.equal(svc.postProcessTranscript("Hai Hai Hai Hai Hai Hai Hai Hai Hai"), "");
    assert.equal(svc.postProcessTranscript("Hai sabi cari berita"), "Hai Sap cari berita");
    assert.equal(svc.postProcessTranscript("Hai sahab Kamu kenal saya?"), "Hai Sap Kamu kenal saya?");
    assert.equal(svc.postProcessTranscript("Hai saap."), "Hai Sap.");
    assert.equal(
      svc.postProcessTranscript("Hai isap Apa kamu mendengar ya Terima kasih."),
      "Hai Sap Apa kamu mendengar ya Terima kasih.",
    );
    db.close();
  });

  it("VoiceService.buildVocabularyPrompt includes Hai Sap, active agent names, and MCP server names", () => {
    const root = makeTempDir("sapbot-voice-vocab-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "workspace"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });

    orch.createAgent({
      name: "Deep Researcher",
      role: "AI Research Specialist",
      accent: "sky",
      providerId: "claude",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    orch.createMcpServer({
      name: "Notion Workspace",
      transport: "stdio",
      command: "npx",
      args: [],
      env: {},
      headers: {},
      enabled: true,
    });

    const prompt = orch.voiceService.buildVocabularyPrompt("CustomHint");
    assert.ok(prompt.includes("Hai Sap"));
    assert.ok(prompt.includes("Deep Researcher"));
    assert.ok(prompt.includes("Notion Workspace"));
    assert.ok(prompt.includes("CustomHint"));
    assert.ok(!prompt.includes("Agents & tools:"));

    const cleaned = orch.voiceService.postProcessTranscript(
      "[BLANK_AUDIO] Haisap, tolong tanyakan ke deep researcher apa saja temuan resep hari ini dan simpan Kenosion [Musik]",
    );
    assert.equal(
      cleaned,
      "Hai Sap, tolong tanyakan ke Deep Researcher apa saja temuan riset hari ini dan simpan ke Notion",
    );
    assert.equal(orch.voiceService.postProcessTranscript("Thank you."), "");
    assert.equal(orch.voiceService.postProcessTranscript("."), "");
    assert.equal(
      orch.voiceService.postProcessTranscript("bahasa Indonesia bisa nggak Hai"),
      "bahasa Indonesia bisa nggak",
    );

    orch.dispose();
    db.close();
  });

  it("read_agent_recent_activity and delegate_to_agent enforce loop guards and read cross-agent context", async () => {
    const root = makeTempDir("sapbot-voice-delegation-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "workspace"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });

    const coordinator = orch.createAgent({
      name: "Sap Coordinator",
      role: "Voice Coordinator",
      accent: "sky",
      providerId: "claude",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const researcher = orch.createAgent({
      name: "Researcher",
      role: "Market & Paper Analyst",
      accent: "emerald",
      providerId: "claude",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    // Populate Researcher with a message and memory
    const resThreadId = researcher.activeThreadId ?? "";
    db.createMessage({
      threadId: resThreadId,
      agentId: researcher.id,
      role: "assistant",
      content: "Temuan riset kuartal 4: adopsi multi-agent naik 68% di tim engineering.",
      status: "completed",
    });
    orch.createMemory({
      agentId: researcher.id,
      content: "Multi-agent adoption rose 68% in Q4.",
      tags: ["q4", "benchmark"],
    });

    const ctx = {
      agent: coordinator,
      threadId: coordinator.activeThreadId ?? "",
      messageId: "msg-voice-test-1",
      signal: new AbortController().signal,
      serverSettings: orch.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    };

    // 1. Test read_agent_recent_activity by agent name
    const activityRes = await orch.toolEngine.executeTool(
      "read_agent_recent_activity",
      {
        targetAgent: "Researcher",
        query: "kuartal",
        limit: 5,
      },
      ctx,
    );
    assert.equal(activityRes.isError, false);
    const parsedActivity = JSON.parse(activityRes.content) as {
      agent: { name: string };
      matchingMessageHits: Array<{ snippet: string }>;
      recentMessages: Array<{ content: string }>;
    };
    assert.equal(parsedActivity.agent.name, "Researcher");
    assert.ok(parsedActivity.matchingMessageHits.length >= 1);
    assert.ok(parsedActivity.recentMessages[0]?.content.includes("adopsi multi-agent naik 68%"));

    // 2. Test self-delegation guard
    await assert.rejects(
      () =>
        orch.delegateToAgent({
          fromAgentId: coordinator.id,
          fromAgentName: coordinator.name,
          targetAgent: coordinator.name,
          taskPrompt: "Ask myself",
          waitForCompletion: true,
        }),
      /cannot delegate a task to itself/,
    );

    // 3. Test circular delegation guard (A -> B -> A)
    await assert.rejects(
      () =>
        orch.delegateToAgent({
          fromAgentId: researcher.id,
          fromAgentName: researcher.name,
          targetAgent: coordinator.id,
          taskPrompt: "Loop back to coordinator",
          waitForCompletion: true,
          delegationChain: [coordinator.id, researcher.id],
        }),
      /circular delegation detected/,
    );

    // 4. Test max depth guard (depth > 2 hops)
    await assert.rejects(
      () =>
        orch.delegateToAgent({
          fromAgentId: researcher.id,
          fromAgentName: researcher.name,
          targetAgent: coordinator.id,
          taskPrompt: "Exceed depth",
          waitForCompletion: true,
          delegationChain: ["agent-1", "agent-2", researcher.id],
        }),
      /maximum delegation depth/,
    );

    // 5. Test async background delegation via mailbox
    const asyncDelegation = await orch.toolEngine.executeTool(
      "delegate_to_agent",
      {
        targetAgent: "Researcher",
        taskPrompt: "Siapkan ringkasan kompetitor minggu depan.",
        waitForCompletion: false,
      },
      ctx,
    );
    assert.equal(asyncDelegation.isError, false);
    const parsedAsync = JSON.parse(asyncDelegation.content) as {
      ok: boolean;
      mode: string;
      targetAgentName: string;
    };
    assert.equal(parsedAsync.ok, true);
    assert.equal(parsedAsync.mode, "async");
    assert.equal(parsedAsync.targetAgentName, "Researcher");

    orch.dispose();
    db.close();
  });

  it("parsePcm16kMonoWavDataOffset and hasModulatedSpeechEnergy validate 16kHz mono PCM WAV and modulated speech", () => {
    const sampleCount = 8000; // 0.5s @ 16kHz
    const dataBytes = sampleCount * 2;
    // Build a WAV with an extra JUNK subchunk before data
    const headerSize = 44 + 12; // RIFF(12) + fmt(24) + JUNK(12) + data(8)
    const buf = Buffer.alloc(headerSize + dataBytes);
    buf.write("RIFF", 0, "ascii");
    buf.writeUInt32LE(headerSize - 8 + dataBytes, 4);
    buf.write("WAVE", 8, "ascii");
    buf.write("fmt ", 12, "ascii");
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20); // PCM
    buf.writeUInt16LE(1, 22); // mono
    buf.writeUInt32LE(16_000, 24);
    buf.writeUInt32LE(32_000, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write("JUNK", 36, "ascii");
    buf.writeUInt32LE(4, 40);
    buf.write("data", 48, "ascii");
    buf.writeUInt32LE(dataBytes, 52);

    const parsed = parsePcm16kMonoWavDataOffset(buf);
    assert.equal(parsed, 56);

    // 1. All silence -> false
    assert.equal(hasModulatedSpeechEnergy(buf, 56), false);

    // 2. Uniform DC offset or constant tone without amplitude envelope variation -> false
    const flatBuf = Buffer.from(buf);
    for (let i = 0; i < sampleCount; i += 1) {
      flatBuf.writeInt16LE(2500, 56 + i * 2);
    }
    assert.equal(hasModulatedSpeechEnergy(flatBuf, 56), false);

    // 3. Modulated speech burst (silence followed by 440Hz voiced envelope) -> true
    const speechBuf = Buffer.from(buf);
    for (let i = 1600; i < 6400; i += 1) {
      const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16_000) * 6000);
      speechBuf.writeInt16LE(sample, 56 + i * 2);
    }
    assert.equal(hasModulatedSpeechEnergy(speechBuf, 56), true);

    // 4. Soft/quiet speech burst at desktop distance (~0.015 peak, ~0.006 RMS) -> true
    const softBuf = Buffer.from(buf);
    for (let i = 1600; i < 6400; i += 1) {
      const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16_000) * 450);
      softBuf.writeInt16LE(sample, 56 + i * 2);
    }
    assert.equal(hasModulatedSpeechEnergy(softBuf, 56), true);

    // 5. Reject non-16kHz / stereo WAV
    const badRate = Buffer.from(buf);
    badRate.writeUInt32LE(44_100, 24);
    assert.equal(parsePcm16kMonoWavDataOffset(badRate), null);
  });

  it("SapBotOrchestrator.sendMessage returns userMessage with id and propagates voiceTurn + replyToMessageId on message events", async () => {
    const root = makeTempDir("sapbot-voice-turn-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "workspace"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });
    const agent = orch.createAgent({
      name: "VoiceAgent",
      role: "Assistant",
      accent: "cyan",
      providerId: "claude",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const events: Array<{ type: string; voiceTurn?: boolean; replyToMessageId?: string; role?: string }> = [];
    const unsub = orch.subscribe((ev) => {
      if (ev.type === "message.created" || ev.type === "message.completed") {
        events.push({
          type: ev.type,
          voiceTurn: ev.voiceTurn,
          replyToMessageId: ev.replyToMessageId,
          role: ev.message.role,
        });
      }
    });

    const dispatched = await orch.sendMessage({
      agentId: agent.id,
      prompt: "Hai Sap, cek status proyek.",
      attachmentPaths: [],
      voiceTurn: true,
    });
    assert.ok(dispatched.userMessage?.id);
    assert.equal(dispatched.userMessage?.role, "user");

    // Wait briefly for the queued turn to settle (fails gracefully when no provider credentials exist, emitting message.completed)
    await new Promise((r) => setTimeout(r, 80));

    const completedAssistant = events.find((e) => e.type === "message.completed" && e.role === "assistant");
    if (completedAssistant) {
      assert.equal(completedAssistant.voiceTurn, true);
      assert.equal(completedAssistant.replyToMessageId, dispatched.userMessage?.id);
    }

    unsub();
    orch.dispose();
    db.close();
  });

  it("extractSpokenForSpeech, stripMarkdownForSpeechText, formatVoiceShortcutLabel, and DEFAULT_SERVER_SETTINGS stay consistent", () => {
    assert.equal(DEFAULT_SERVER_SETTINGS.defaultModel, PROVIDER_CATALOG.claude.defaultModel);
    assert.equal(DEFAULT_SERVER_SETTINGS.defaultModel, "claude-sonnet-5-5");

    const withSpokenTags = [
      "Berikut **ringkasan**:",
      "```ts\nconst x = 1;\n```",
      "<spoken>Ringkasan awal</spoken>",
      "Cek [docs](https://example.com/docs) sekarang.",
      "<spoken>**Ringkasan** akhir sudah siap.</spoken>",
    ].join("\n");
    assert.equal(extractSpokenForSpeech(withSpokenTags), "Ringkasan akhir sudah siap.");

    const withoutSpoken =
      "# Judul\nLihat `file.ts` dan https://example.com/test ya!\n\nKalimat kedua. Kalimat ketiga.";
    const cleaned = stripMarkdownForSpeechText(withoutSpoken);
    assert.equal(cleaned.includes("https://"), false);
    assert.equal(cleaned.includes("`"), false);
    assert.equal(
      extractSpokenForSpeech(withoutSpoken),
      "Judul Lihat file.ts dan ya! Kalimat kedua. Kalimat ketiga.",
    );

    assert.equal(formatVoiceShortcutLabel("Alt+Space", "id", "darwin"), "⌥Spasi");
    assert.equal(formatVoiceShortcutLabel("Alt+Space", "en", "darwin"), "⌥Space");
    assert.equal(formatVoiceShortcutLabel("CommandOrControl+Shift+Space", "en", "linux"), "Ctrl+Shift+Space");
    assert.equal(formatVoiceShortcutLabel(undefined, "id", "win32"), "Alt+Spasi");
  });
});
