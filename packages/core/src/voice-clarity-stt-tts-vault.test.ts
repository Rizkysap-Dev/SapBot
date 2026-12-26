import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_PERSONAL_SETTINGS } from "@sapbot/contracts";
import {
  createRemoteBridgeDesktopApi,
  type RemoteBridgeTransport,
} from "../../../apps/desktop/src/shared/remote-bridge-desktop-api.js";
import {
  ELEVENLABS_STT_MODEL,
  GEMINI_STT_MODEL_CANDIDATES,
  OPENAI_STT_MODEL,
  resolveElevenLabsVoiceId,
  VoiceService,
} from "./services/voice-service.js";
import { SapBotDatabase } from "./storage/database.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const tempDirs: string[] = [];
const originalFetch = globalThis.fetch;

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Voice Clarity — ElevenLabs Voice IDs, STT Model Migration, VPS TTS Routing & Vault Safety (U17–U20)", () => {
  it("U17: maps Damayanti, Samantha, Rachel, Victoria, Alex, Adam, and Daniel to distinct ElevenLabs Voice IDs and passes custom IDs verbatim", () => {
    const damayanti = resolveElevenLabsVoiceId("Damayanti");
    const samantha = resolveElevenLabsVoiceId("Samantha");
    const rachel = resolveElevenLabsVoiceId("Rachel");
    const victoria = resolveElevenLabsVoiceId("Victoria");
    const alex = resolveElevenLabsVoiceId("Alex");
    const adam = resolveElevenLabsVoiceId("Adam");
    const daniel = resolveElevenLabsVoiceId("Daniel");

    assert.notEqual(damayanti, samantha);
    assert.notEqual(damayanti, rachel);
    assert.notEqual(samantha, rachel);
    assert.notEqual(victoria, samantha);
    assert.notEqual(alex, adam);
    assert.notEqual(alex, daniel);

    const customId = "customVoiceId1234567890";
    assert.equal(resolveElevenLabsVoiceId(customId), customId);
  });

  it("U17: routes piper-local and kokoro-local to VPS /api/voice/synthesize and flags fallback metadata if VPS synthesis fails", async () => {
    const calledPaths: string[] = [];
    let localSpeakCalls = 0;

    const makeTransport = (
      speechModel: "piper-local" | "kokoro-local",
      synthResponse: Record<string, unknown>,
    ): RemoteBridgeTransport =>
      ({
        request: async (method: string, url: string) => {
          calledPaths.push(`${method} ${url}`);
          if (url === "/api/settings/personal") {
            return { settings: { ...DEFAULT_PERSONAL_SETTINGS, speechModel } };
          }
          if (url === "/api/voice/synthesize") {
            return synthResponse;
          }
          return {};
        },
        onStreamEvent: () => () => {},
        voiceFallback: {
          voiceSpeak: async () => {
            localSpeakCalls += 1;
            return { ok: true, engine: "macos-say", detectedLanguage: "id", voice: "Damayanti", error: null };
          },
          voiceStopSpeaking: async () => ({ ok: true }),
          voiceTranscribe: async () => ({ ok: false, transcript: "", engine: "unavailable", error: "none" }),
          voiceGetStatus: async () => ({
            speakerMuted: false,
            speakerVolume: 50,
            micPermission: "granted",
            whisperServerReady: false,
            whisperServerModel: null,
            whisperCliAvailable: false,
            activeSpeech: false,
            standbyActive: false,
            standbyError: null,
          }),
          voiceSetClientSpeaking: async () => {},
          voiceHudToggle: async () => ({ visible: false }),
          voiceHudShow: async () => ({ visible: false }),
          voiceHudHide: async () => ({ visible: false }),
          voiceHudSetListening: async () => {},
          voiceHudReportStandby: async () => {},
          onVoiceHudTrigger: () => () => {},
          onVoiceHudSettingsSync: () => () => {},
          onVoiceSpeakingChanged: () => () => {},
        },
      }) as unknown as RemoteBridgeTransport;

    // Case 1: VPS Piper succeeds -> does NOT skip to local Mac voice
    const apiPiperOk = createRemoteBridgeDesktopApi(
      makeTransport("piper-local", {
        ok: true,
        engine: "piper-local",
        requestedEngine: "piper-local",
        audioBase64: Buffer.from("RIFF").toString("base64"),
        mimeType: "audio/wav",
        spokenText: "Halo",
        detectedLanguage: "id",
        voice: "id_ID-news_tts-medium.onnx",
        usedFallback: false,
        fallbackReason: null,
        error: null,
      }),
    );

    const piperRes = await apiPiperOk.voiceSpeak("Halo VPS Piper");
    assert.equal(piperRes.ok, true);
    assert.equal(piperRes.engine, "piper-local");
    assert.equal(piperRes.usedFallback, false);
    assert.equal(localSpeakCalls, 0);
    assert.ok(calledPaths.includes("POST /api/voice/synthesize"));

    // Case 2: VPS Kokoro fails -> falls back to local Mac voice with explicit usedFallback + fallbackReason
    const apiKokoroFallback = createRemoteBridgeDesktopApi(
      makeTransport("kokoro-local", {
        ok: false,
        engine: "kokoro-local",
        audioBase64: null,
        mimeType: null,
        spokenText: "",
        error: "Kokoro endpoint offline",
      }),
    );

    const fallbackRes = await apiKokoroFallback.voiceSpeak("Halo Kokoro Fallback");
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.engine, "macos-say");
    assert.equal(fallbackRes.requestedEngine, "kokoro-local");
    assert.equal(fallbackRes.usedFallback, true);
    assert.match(fallbackRes.fallbackReason ?? "", /Kokoro endpoint offline/i);
    assert.equal(localSpeakCalls, 1);
  });

  it("U18: uses updated STT models (ElevenLabs scribe_v2, OpenAI gpt-4o-mini-transcribe, Gemini Flash-Lite fallback)", async () => {
    assert.equal(ELEVENLABS_STT_MODEL, "scribe_v2");
    assert.equal(OPENAI_STT_MODEL, "gpt-4o-mini-transcribe");
    assert.equal(GEMINI_STT_MODEL_CANDIDATES[0], "gemini-3.5-flash-lite");

    const root = makeTempDir("sapbot-u18-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    db.createVaultItem({
      label: "ElevenLabs Voice API Key",
      itemType: "api-key",
      domain: "elevenlabs.io",
      username: "",
      secret: "sk_eleven_test",
      notes: "",
    });
    db.createVaultItem({
      label: "OpenAI Voice API Key",
      itemType: "api-key",
      domain: "openai.com",
      username: "",
      secret: "sk_openai_test",
      notes: "",
    });
    db.createVaultItem({
      label: "Gemini Voice API Key",
      itemType: "api-key",
      domain: "aistudio.google.com",
      username: "",
      secret: "AIza_gemini_test",
      notes: "",
    });

    const voice = new VoiceService(db, path.join(root, "ws"));
    const sampleAudio = Buffer.from("fake-audio-bytes").toString("base64");

    // 1. ElevenLabs -> scribe_v2
    let capturedElevenModel: string | null = null;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const form = init?.body as FormData;
      capturedElevenModel = String(form.get("model_id") ?? "");
      return new Response(JSON.stringify({ text: "halo elevenlabs" }), { status: 200 });
    }) as typeof fetch;

    const elevenRes = await voice.transcribe(
      { audioBase64: sampleAudio, mimeType: "audio/wav", language: "id", model: "elevenlabs-scribe" },
      { ...DEFAULT_PERSONAL_SETTINGS, dictationModel: "elevenlabs-scribe" },
    );
    assert.equal(elevenRes.ok, true);
    assert.equal(capturedElevenModel, "scribe_v2");
    assert.equal(elevenRes.model, "scribe_v2");

    // 2. OpenAI -> gpt-4o-mini-transcribe
    let capturedOpenAiModel: string | null = null;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const form = init?.body as FormData;
      capturedOpenAiModel = String(form.get("model") ?? "");
      return new Response(JSON.stringify({ text: "halo openai" }), { status: 200 });
    }) as typeof fetch;

    const openAiRes = await voice.transcribe(
      { audioBase64: sampleAudio, mimeType: "audio/wav", language: "id", model: "openai-whisper" },
      { ...DEFAULT_PERSONAL_SETTINGS, dictationModel: "openai-whisper" },
    );
    assert.equal(openAiRes.ok, true);
    assert.equal(capturedOpenAiModel, "gpt-4o-mini-transcribe");
    assert.equal(openAiRes.model, "gpt-4o-mini-transcribe");

    // 3. Gemini -> tries gemini-3.5-flash-lite, falls back to gemini-2.5-flash-lite on 404
    const geminiUrls: string[] = [];
    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      geminiUrls.push(u);
      if (u.includes("gemini-3.5-flash-lite")) {
        return new Response("not found", { status: 404 });
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "halo gemini" }] } }] }),
        { status: 200 },
      );
    }) as typeof fetch;

    const geminiRes = await voice.transcribe(
      { audioBase64: sampleAudio, mimeType: "audio/wav", language: "id", model: "gemini-audio" },
      { ...DEFAULT_PERSONAL_SETTINGS, dictationModel: "gemini-audio" },
    );
    assert.equal(geminiRes.ok, true);
    assert.equal(geminiRes.model, "gemini-2.5-flash-lite");
    assert.equal(geminiUrls.length, 2);
    assert.ok(geminiUrls[0]?.includes("gemini-3.5-flash-lite"));
    assert.ok(geminiUrls[1]?.includes("gemini-2.5-flash-lite"));

    voice.dispose();
    db.close();
  });

  it("U19+U20+U17 UI guards: Vault target picker, honest preview telemetry, key saved vs verified badge, and mic auto-send indicators", () => {
    const voiceTabSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/settings/personal/VoiceTab.tsx"),
      "utf8",
    );
    assert.ok(voiceTabSrc.includes('data-testid="voice-vault-target-stt"'));
    assert.ok(voiceTabSrc.includes('data-testid="voice-vault-target-tts"'));
    assert.ok(voiceTabSrc.includes("resolveDefaultVaultTargetId"));
    assert.ok(voiceTabSrc.includes("ElevenLabs Scribe v2 (Cloud)"));
    assert.ok(voiceTabSrc.includes("OpenAI GPT-4o Mini Transcribe (Cloud)"));
    assert.ok(voiceTabSrc.includes('data-testid="voice-tts-key-status-saved"'));
    assert.ok(voiceTabSrc.includes('data-testid="voice-tts-key-status-verified"'));
    assert.ok(voiceTabSrc.includes('data-testid="voice-preview-result"'));
    assert.ok(voiceTabSrc.includes('data-testid="voice-custom-elevenlabs-id"'));

    const composerSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/ChatComposer.tsx"),
      "utf8",
    );
    assert.ok(composerSrc.includes('data-testid="chat-mic-button"'));
    assert.ok(composerSrc.includes('data-mic-mode={personalSettings.liveVoiceMode ? "auto-send" : "draft"}'));
    assert.ok(composerSrc.includes('data-testid="chat-dictation-mode-pill"'));
    assert.ok(composerSrc.includes('data-testid="chat-mic-autosend-dot"'));
  });
});
