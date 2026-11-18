import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  PersonalSettings,
  VoiceSpeakResult,
  VoiceTranscribeInput,
  VoiceTranscribeResult,
} from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import { assertSafePublicUrl } from "../tools/network-security.js";

const execFileAsync = promisify(execFile);

function readdirSyncRecursiveBins(dir: string, depth: number): string[] {
  if (depth < 0 || !existsSync(dir)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...readdirSyncRecursiveBins(full, depth - 1));
    } else if (entry.isFile() && entry.name.endsWith(".bin") && entry.name.includes("ggml")) {
      found.push(full);
    }
  }
  return found;
}

function findFirstWhisperModel(
  baseRoot: string,
  preferredTier: "turbo" | "small" | "any" = "any",
): string | null {
  const candidates = [
    path.join(baseRoot, "models", "whisper"),
    path.join(os.homedir(), ".sapbot", "models", "whisper"),
    path.join(os.homedir(), ".cache", "whisper"),
    "/opt/homebrew/Cellar/whisper.cpp",
  ];

  for (const dir of candidates) {
    if (!existsSync(dir)) continue;
    try {
      const entries = readdirSyncRecursiveBins(dir, 3);
      const preferred =
        preferredTier === "small"
          ? (entries.find((p) => path.basename(p).includes("small")) ??
            entries.find((p) => path.basename(p).includes("large-v3-turbo")) ??
            entries.find((p) => path.basename(p).includes("base")) ??
            entries.find((p) => path.basename(p).includes("tiny")) ??
            entries[0])
          : (entries.find((p) => path.basename(p).includes("large-v3-turbo")) ??
            entries.find((p) => path.basename(p).includes("small")) ??
            entries.find((p) => path.basename(p).includes("base")) ??
            entries.find((p) => path.basename(p).includes("tiny")) ??
            entries[0]);
      if (preferred) return preferred;
    } catch {
      // Ignore unreadable directories
    }
  }
  return null;
}

function resolveFfmpeg(): string | null {
  for (const bin of ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"]) {
    if (existsSync(bin)) return bin;
  }
  return null;
}

function resolveWhisperCli(): string | null {
  for (const bin of [
    "/opt/homebrew/bin/whisper-cli",
    "/usr/local/bin/whisper-cli",
    "/opt/homebrew/bin/main",
  ]) {
    if (existsSync(bin)) return bin;
  }
  return null;
}

const INDONESIAN_STOPWORDS = new Set([
  "yang",
  "dan",
  "di",
  "ini",
  "itu",
  "untuk",
  "dengan",
  "saya",
  "aku",
  "kamu",
  "anda",
  "bisa",
  "ada",
  "dari",
  "ke",
  "tidak",
  "sudah",
  "belum",
  "akan",
  "atau",
  "juga",
  "pada",
  "oleh",
  "karena",
  "tentang",
  "tolong",
  "coba",
  "bagaimana",
  "apa",
  "siapa",
  "kapan",
  "dimana",
  "kenapa",
  "mengapa",
  "hari",
  "berita",
  "ringkasan",
  "berikut",
  "adalah",
  "telah",
  "sedang",
  "lebih",
  "sangat",
  "semua",
  "dalam",
  "sebagai",
  "tersebut",
  "namun",
  "tetapi",
  "jika",
  "kalau",
  "silakan",
  "terima",
  "kasih",
  "halo",
  "hai",
  "tanyakan",
  "carikan",
  "buatkan",
  "kirimkan",
  "simpan",
  "catatan",
  "tugas",
  "agen",
]);

const ENGLISH_STOPWORDS = new Set([
  "the",
  "and",
  "is",
  "are",
  "was",
  "were",
  "for",
  "with",
  "that",
  "this",
  "from",
  "have",
  "has",
  "had",
  "not",
  "but",
  "what",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "why",
  "how",
  "can",
  "could",
  "would",
  "should",
  "will",
  "please",
  "about",
  "into",
  "your",
  "you",
  "our",
  "their",
  "there",
  "here",
  "summary",
  "today",
  "search",
  "find",
  "ask",
  "delegate",
  "send",
  "create",
]);

/**
 * Lightweight lexical language detector for Indonesian ("id") vs English ("en")
 * supporting code-switching / mixed sentences.
 */
export function detectTextLanguage(text: string, fallback: "id" | "en" = "id"): "id" | "en" {
  const tokens = text
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, " ")
    .split(/[^a-zA-Z]+/)
    .filter((tok) => tok.length >= 2);
  if (tokens.length === 0) return fallback;

  let idScore = 0;
  let enScore = 0;
  for (const token of tokens) {
    if (INDONESIAN_STOPWORDS.has(token)) {
      idScore += 1;
    } else if (/^(me|ber|ter|pe|se|ke)[a-z]{3,}(kan|i|an)$/.test(token)) {
      idScore += 0.75;
    }
    if (ENGLISH_STOPWORDS.has(token)) {
      enScore += 1;
    }
  }
  if (idScore === 0 && enScore === 0) {
    return fallback;
  }
  return idScore >= enScore ? "id" : "en";
}

/**
 * Extracts a concise, natural spoken summary from an assistant response while preserving
 * the clean visual Markdown content for display in the Voice HUD or chat.
 *
 * If the response contains `<spoken>...</spoken>`, that block is extracted for TTS and
 * stripped from the visual markdown. Otherwise, the first 1-3 natural sentences are cleaned.
 */
export function extractSpokenSummary(rawContent: string): {
  spokenText: string;
  displayMarkdown: string;
} {
  const raw = rawContent ?? "";
  const tagRegex = /<spoken>([\s\S]*?)<\/spoken>/i;
  const match = tagRegex.exec(raw);
  if (match) {
    const rawSpoken = (match[1] ?? "").trim();
    const displayMarkdown = raw.replace(tagRegex, "").trim();
    const cleanSpoken = stripMarkdownForSpeech(rawSpoken || displayMarkdown);
    return {
      spokenText: cleanSpoken,
      displayMarkdown: displayMarkdown || rawSpoken,
    };
  }

  const displayMarkdown = raw.trim();
  const cleanAll = stripMarkdownForSpeech(displayMarkdown);
  if (cleanAll.length <= 320) {
    return { spokenText: cleanAll, displayMarkdown };
  }

  const sentences = cleanAll
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  let summary = "";
  for (const sentence of sentences.slice(0, 3)) {
    if (`${summary} ${sentence}`.trim().length > 360 && summary.length > 0) {
      break;
    }
    summary = (summary ? `${summary} ${sentence}` : sentence).trim();
  }
  return {
    spokenText: summary || cleanAll.slice(0, 320),
    displayMarkdown,
  };
}

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/<spoken>([\s\S]*?)<\/spoken>/gi, "$1")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[#*_~>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
}

const DEFAULT_WAKE_PHRASES = [
  "hai sap",
  "hey sap",
  "halo sap",
  "hi sap",
  "hai sapbot",
  "hey sapbot",
  "halo sapbot",
  "hai sub",
  "hey sub",
  "hai sab",
  "hey sab",
  "hai shap",
  "hey shap",
];

/**
 * Checks whether a transcribed utterance starts with or contains a wake word ("Hai Sap", "Hey Sap", etc.)
 * and extracts the trailing command text (if any).
 */
export function matchWakeWordCommand(
  transcript: string,
  customPhrases?: readonly string[],
): {
  matched: boolean;
  wakePhrase: string | null;
  commandText: string;
} {
  const cleaned = transcript.trim();
  if (!cleaned) {
    return { matched: false, wakePhrase: null, commandText: "" };
  }
  const phrases = Array.from(
    new Set([
      ...(customPhrases ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean),
      ...DEFAULT_WAKE_PHRASES,
    ]),
  ).sort((a, b) => b.length - a.length);

  const normalized = cleaned
    .toLowerCase()
    .replace(/^[^a-z0-9]+/i, "")
    .replace(/\s+/g, " ");

  for (const phrase of phrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s,.-]+");
    const rx = new RegExp(`^${escaped}(?:[\\s,.:;!?-]+(.*))?$`, "i");
    const m = rx.exec(cleaned.replace(/^[^a-zA-Z0-9]+/, ""));
    if (m) {
      return {
        matched: true,
        wakePhrase: phrase,
        commandText: (m[1] ?? "").trim(),
      };
    }
    if (normalized === phrase) {
      return {
        matched: true,
        wakePhrase: phrase,
        commandText: "",
      };
    }
  }

  return { matched: false, wakePhrase: null, commandText: "" };
}

export class VoiceService {
  readonly #db: SapBotDatabase;
  readonly #workspaceRoot: string;
  private activeSpeechPid: number | null = null;
  private speechGeneration = 0;

  constructor(db: SapBotDatabase, workspaceRoot: string) {
    this.#db = db;
    this.#workspaceRoot = workspaceRoot;
  }

  /**
  /**
   * Builds a bilingual (Indonesian + English) vocabulary prompt hint containing
   * "Hai Sap", "SapBot", active agent names, and common multi-agent / MCP terms
   * without English instruction sentences that could confuse local Whisper language detection.
   */
  buildVocabularyPrompt(customPrompt?: string): string {
    const agents = this.#db
      .listAgents()
      .map((a) => a.name.trim())
      .filter(Boolean);
    const mcpNames = this.#db
      .listMcpServers()
      .map((s) => s.name.trim())
      .filter(Boolean);
    const terms = Array.from(
      new Set([
        "Hai Sap",
        "Hey Sap",
        "Halo Sap",
        "Sap",
        "SapBot",
        ...agents,
        ...mcpNames,
        "Notion",
        "Researcher",
        "MCP",
        "workflow",
        "routine",
        "riset",
        "delegasi",
        "ringkasan",
      ]),
    );
    const baseHint = `${terms.join(", ")}.`;
    if (customPrompt?.trim()) {
      return `${customPrompt.trim()}, ${baseHint}`.slice(0, 600);
    }
    return baseHint.slice(0, 600);
  }

  /**
   * Cleans Whisper hallucination artifacts and normalizes common phonetic variants
   * for "Hai Sap", "Notion", "riset", and active agent names.
   */
  postProcessTranscript(rawText: string): string {
    let cleaned = rawText
      .replace(/\[BLANK_AUDIO\]/gi, "")
      .replace(/\(blank audio\)/gi, "")
      .replace(/\[(musik|music|suara|applause|tepuk tangan|silence|hening)\]/gi, "")
      .replace(/\((musik|music|suara|applause|tepuk tangan|silence|hening)\)/gi, "")
      .replace(/\b(?:Haisap|Heisap|Hai,\s*Sap)\b/gi, "Hai Sap")
      .replace(/\b(?:Heysap|Hei\s+Sap)\b/gi, "Hey Sap")
      .replace(/\bKenosion\b/gi, "ke Notion")
      .replace(/\bke\s+nosion\b/gi, "ke Notion")
      .replace(/\b(temuan|hasil|laporan)\s+(?:resep|reset)\b/gi, "$1 riset")
      .replace(/\s+/g, " ")
      .trim();

    for (const agent of this.#db.listAgents()) {
      const name = agent.name.trim();
      if (name.length >= 4) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        cleaned = cleaned.replace(new RegExp(`\\b${escaped}\\b`, "gi"), name);
      }
    }
    return cleaned;
  }

  stopSpeaking(): { ok: boolean } {
    this.speechGeneration += 1;
    if (this.activeSpeechPid !== null) {
      try {
        process.kill(this.activeSpeechPid, "SIGTERM");
      } catch {
        // Process already exited
      }
      this.activeSpeechPid = null;
    }
    return { ok: true };
  }

  async speak(text: string, settings: PersonalSettings): Promise<VoiceSpeakResult> {
    const { spokenText } = extractSpokenSummary(text);
    const clean = stripMarkdownForSpeech(spokenText || text);
    if (!clean) {
      return { ok: false, engine: "none", error: "Nothing to speak." };
    }

    const fallbackLang: "id" | "en" =
      settings.spokenLanguage === "en" ? "en" : settings.spokenLanguage === "id" ? "id" : settings.language;
    const detectedLanguage = detectTextLanguage(clean, fallbackLang);

    this.stopSpeaking();
    const generation = this.speechGeneration;

    if (process.platform !== "darwin") {
      return {
        ok: false,
        engine: "unsupported",
        detectedLanguage,
        error: "Host speaker playback requires macOS.",
      };
    }

    const rawSpeed =
      typeof settings.speechSpeed === "number" && Number.isFinite(settings.speechSpeed)
        ? settings.speechSpeed
        : 1.0;
    const rateWpm = Math.max(90, Math.min(360, Math.round(175 * rawSpeed)));

    const configuredIdVoice = (settings.speechVoiceId || "Damayanti").trim() || "Damayanti";
    const configuredEnVoice = (settings.speechVoiceEn || "Samantha").trim() || "Samantha";
    const primaryVoice = detectedLanguage === "id" ? configuredIdVoice : configuredEnVoice;

    if (settings.speechModel === "elevenlabs-flash-v2.5") {
      const apiKey =
        process.env.ELEVENLABS_API_KEY?.trim() ||
        this.#db.getProviderCredential("elevenlabs")?.apiKey ||
        this.#db.getVaultSecretByQuery("elevenlabs", "api-key");
      if (apiKey) {
        const elevenRes = await this.#speakElevenLabs(
          clean,
          apiKey,
          generation,
          primaryVoice,
          rawSpeed,
          detectedLanguage,
        );
        if (elevenRes.ok || elevenRes.error === "Speech cancelled.") {
          return elevenRes;
        }
      }
      // Graceful fallback to local macOS voice when ElevenLabs key is not configured or fails
    }

    if (process.platform === "darwin") {
      const runSay = (voiceArg: string | null) =>
        new Promise<boolean>((resolve) => {
          const args = voiceArg
            ? ["-v", voiceArg, "-r", String(rateWpm), clean]
            : ["-r", String(rateWpm), clean];
          const child = execFile("/usr/bin/say", args, { timeout: 90_000 }, (err) => {
            if (child.pid === this.activeSpeechPid) {
              this.activeSpeechPid = null;
            }
            resolve(!err);
          });
          this.activeSpeechPid = child.pid ?? null;
        });

      let usedVoice = primaryVoice;
      let ok = await runSay(primaryVoice);
      if (
        !ok &&
        this.speechGeneration === generation &&
        detectedLanguage === "id" &&
        primaryVoice !== "Damayanti"
      ) {
        usedVoice = "Damayanti";
        ok = await runSay("Damayanti");
      }
      if (!ok && this.speechGeneration === generation && primaryVoice !== configuredEnVoice) {
        usedVoice = configuredEnVoice;
        ok = await runSay(configuredEnVoice);
      }
      if (!ok && this.speechGeneration === generation && usedVoice !== "Samantha") {
        usedVoice = "Samantha";
        ok = await runSay("Samantha");
      }
      if (!ok && this.speechGeneration === generation) {
        usedVoice = "system-default";
        ok = await runSay(null);
      }
      if (this.speechGeneration !== generation) {
        return {
          ok: false,
          engine: "macos-say",
          detectedLanguage,
          voice: usedVoice,
          error: "Speech cancelled.",
        };
      }
      return ok
        ? { ok: true, engine: "macos-say", detectedLanguage, voice: usedVoice, error: null }
        : {
            ok: false,
            engine: "macos-say",
            detectedLanguage,
            voice: usedVoice,
            error: "macOS say command failed.",
          };
    }

    return { ok: false, engine: "unsupported", detectedLanguage, error: "Local TTS requires macOS." };
  }

  #resolveElevenLabsVoiceId(speechVoice: string): string {
    const trimmed = speechVoice.trim();
    if (/^[a-zA-Z0-9]{15,}$/.test(trimmed)) {
      return trimmed;
    }
    const presetMap: Record<string, string> = {
      damayanti: "21m00Tcm4TlvDq8ikWAM",
      samantha: "21m00Tcm4TlvDq8ikWAM",
      rachel: "21m00Tcm4TlvDq8ikWAM",
      daniel: "onwK4e9ZLuTAKqWW03F9",
      alex: "pNInz6obpgDQGcFmaJgB",
      adam: "pNInz6obpgDQGcFmaJgB",
      victoria: "EXAVITQu4vr4xnSDxMaL",
      bella: "EXAVITQu4vr4xnSDxMaL",
    };
    return presetMap[trimmed.toLowerCase()] ?? "21m00Tcm4TlvDq8ikWAM";
  }

  async #speakElevenLabs(
    text: string,
    apiKey: string,
    generation: number,
    speechVoice: string,
    speechSpeed: number,
    detectedLanguage: "id" | "en",
  ): Promise<VoiceSpeakResult> {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-tts-"));
    const outMp3 = path.join(tmpDir, "speech.mp3");
    try {
      const voiceId = this.#resolveElevenLabsVoiceId(speechVoice);
      const clampedSpeed = Math.max(0.7, Math.min(1.2, speechSpeed));
      const response = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: "POST",
          headers: {
            "xi-api-key": apiKey,
            "Content-Type": "application/json",
            Accept: "audio/mpeg",
          },
          body: JSON.stringify({
            text,
            model_id: "eleven_flash_v2_5",
            voice_settings: {
              stability: 0.5,
              similarity_boost: 0.75,
              speed: clampedSpeed,
            },
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (this.speechGeneration !== generation) {
        await response.body?.cancel().catch(() => {});
        await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        return {
          ok: false,
          engine: "elevenlabs-flash-v2.5",
          detectedLanguage,
          voice: voiceId,
          error: "Speech cancelled.",
        };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        return {
          ok: false,
          engine: "elevenlabs-flash-v2.5",
          detectedLanguage,
          voice: voiceId,
          error: `HTTP ${response.status}`,
        };
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (this.speechGeneration !== generation) {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        return {
          ok: false,
          engine: "elevenlabs-flash-v2.5",
          detectedLanguage,
          voice: voiceId,
          error: "Speech cancelled.",
        };
      }
      await writeFile(outMp3, buffer);
      await new Promise<void>((resolve) => {
        const child = execFile("/usr/bin/afplay", [outMp3], { timeout: 90_000 }, () => {
          if (child.pid === this.activeSpeechPid) {
            this.activeSpeechPid = null;
          }
          void rm(tmpDir, { recursive: true, force: true }).catch(() => {});
          resolve();
        });
        this.activeSpeechPid = child.pid ?? null;
      });
      return {
        ok: true,
        engine: "elevenlabs-flash-v2.5",
        detectedLanguage,
        voice: voiceId,
        error: null,
      };
    } catch (err) {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      return {
        ok: false,
        engine: "elevenlabs-flash-v2.5",
        detectedLanguage,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async transcribe(input: VoiceTranscribeInput, settings: PersonalSettings): Promise<VoiceTranscribeResult> {
    const audioBuffer = Buffer.from(input.audioBase64, "base64");
    if (audioBuffer.byteLength === 0) {
      return { ok: false, transcript: "", engine: "none", error: "Empty audio recording." };
    }
    if (audioBuffer.byteLength > 25 * 1024 * 1024) {
      return {
        ok: false,
        transcript: "",
        engine: "none",
        error: "Audio recording exceeds 25MB limit.",
      };
    }

    const selectedModel = input.model ?? settings.dictationModel;
    const language = input.language !== "auto" ? input.language : settings.spokenLanguage;
    const vocabularyPrompt = this.buildVocabularyPrompt(input.prompt);
    const decorateResult = (res: VoiceTranscribeResult): VoiceTranscribeResult => {
      if (!res.ok) return res;
      const cleanedTranscript = this.postProcessTranscript(res.transcript);
      if (!cleanedTranscript) {
        return { ...res, transcript: "" };
      }
      const fallbackLang: "id" | "en" =
        language === "en" ? "en" : language === "id" ? "id" : settings.language;
      return {
        ...res,
        transcript: cleanedTranscript,
        detectedLanguage: detectTextLanguage(cleanedTranscript, fallbackLang),
      };
    };

    const groqKey =
      process.env.GROQ_API_KEY?.trim() ||
      this.#db.getProviderCredential("groq")?.apiKey ||
      this.#db.getVaultSecretByQuery("groq", "api-key") ||
      null;
    const elevenKey =
      process.env.ELEVENLABS_API_KEY?.trim() ||
      this.#db.getProviderCredential("elevenlabs")?.apiKey ||
      this.#db.getVaultSecretByQuery("elevenlabs", "api-key") ||
      null;
    const openaiCred = this.#db.getProviderCredential("openai");
    const openaiKey =
      openaiCred?.apiKey ||
      process.env.OPENAI_API_KEY?.trim() ||
      this.#db.getVaultSecretByQuery("openai", "api-key") ||
      null;
    const geminiKey =
      this.#db.getProviderCredential("google")?.apiKey ||
      this.#db.getProviderCredential("gemini")?.apiKey ||
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.GOOGLE_API_KEY?.trim() ||
      this.#db.getVaultSecretByQuery("gemini", "api-key") ||
      this.#db.getVaultSecretByQuery("google", "api-key") ||
      null;

    const resolveOpenAiAudioEndpoint = async (rawBaseUrl?: string | null): Promise<string> => {
      const candidate = (rawBaseUrl || "https://api.openai.com/v1").trim();
      const parsed = await assertSafePublicUrl(candidate, { allowHttp: true });
      if (parsed.username || parsed.password) {
        throw new Error("Voice endpoint baseUrl must not contain embedded credentials");
      }
      return `${candidate.replace(/\/+$/, "")}/audio/transcriptions`;
    };

    const tryLocalWhisper = async (
      preferredTier: "turbo" | "small" | "any" = "any",
    ): Promise<VoiceTranscribeResult | null> => {
      const ffmpegBin = resolveFfmpeg();
      const whisperBin = resolveWhisperCli();
      if (!ffmpegBin || !whisperBin) return null;
      let modelPath = findFirstWhisperModel(this.#workspaceRoot, preferredTier);
      if (
        !modelPath &&
        !this.#workspaceRoot.startsWith(os.tmpdir()) &&
        !this.#workspaceRoot.startsWith("/tmp") &&
        !this.#workspaceRoot.startsWith("/private/var/folders")
      ) {
        modelPath = await this.#autoBootstrapWhisperModel("small");
      }
      if (!modelPath) return null;
      const effectiveLocalLang =
        language === "auto" && path.basename(modelPath).includes("base")
          ? settings.language || "id"
          : language;
      return decorateResult(
        await this.#transcribeLocalWhisper(
          ffmpegBin,
          whisperBin,
          modelPath,
          audioBuffer,
          input.mimeType,
          effectiveLocalLang,
          vocabularyPrompt,
        ),
      );
    };

    if (selectedModel === "groq-whisper-large-v3-turbo") {
      if (groqKey) {
        const res = await this.#transcribeOpenAiCompat(
          "https://api.groq.com/openai/v1/audio/transcriptions",
          groqKey,
          "whisper-large-v3-turbo",
          audioBuffer,
          input.mimeType,
          language,
          "groq-whisper",
          vocabularyPrompt,
        );
        if (res.ok) return decorateResult(res);
      }
      const localFallback = await tryLocalWhisper("turbo");
      if (localFallback?.ok) return localFallback;
      return {
        ok: false,
        transcript: "",
        engine: "groq-whisper",
        error:
          "Groq API key is not configured. Enter your Groq API key in Settings → Voice & Speech, or select the Local Whisper model.",
      };
    }

    if (selectedModel === "elevenlabs-scribe") {
      if (elevenKey) {
        const res = await this.#transcribeElevenLabsScribe(elevenKey, audioBuffer, input.mimeType, language);
        if (res.ok) return decorateResult(res);
      }
      const localFallback = await tryLocalWhisper("turbo");
      if (localFallback?.ok) return localFallback;
      return {
        ok: false,
        transcript: "",
        engine: "elevenlabs-scribe",
        error:
          "ElevenLabs API key is not configured. Enter your ElevenLabs API key in Settings → Voice & Speech, or select the Local Whisper model.",
      };
    }

    if (selectedModel === "gemini-audio") {
      if (geminiKey) {
        const res = await this.#transcribeGeminiAudio(
          geminiKey,
          audioBuffer,
          input.mimeType,
          language,
          vocabularyPrompt,
        );
        if (res.ok) return decorateResult(res);
      }
      const localFallback = await tryLocalWhisper("turbo");
      if (localFallback?.ok) return localFallback;
      return {
        ok: false,
        transcript: "",
        engine: "gemini-audio",
        error:
          "Gemini API key is not configured. Enter your Gemini API key in Settings → Voice & Speech, or select the Local Whisper model.",
      };
    }

    if (selectedModel === "openai-whisper") {
      if (openaiKey) {
        try {
          const res = await this.#transcribeOpenAiCompat(
            await resolveOpenAiAudioEndpoint(openaiCred?.baseUrl),
            openaiKey,
            "whisper-1",
            audioBuffer,
            input.mimeType,
            language,
            "openai-whisper",
            vocabularyPrompt,
          );
          if (res.ok) return decorateResult(res);
        } catch (err) {
          const localFallback = await tryLocalWhisper("turbo");
          if (localFallback?.ok) return localFallback;
          return {
            ok: false,
            transcript: "",
            engine: "openai-whisper",
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
      const localFallback = await tryLocalWhisper("turbo");
      if (localFallback?.ok) return localFallback;
      return {
        ok: false,
        transcript: "",
        engine: "openai-whisper",
        error:
          "OpenAI API key is not configured. Enter your OpenAI API key in Settings → Voice & Speech, or select the Local Whisper model.",
      };
    }

    if (selectedModel === "whisper-small-local") {
      const localRes = await tryLocalWhisper("small");
      if (localRes) return localRes;
    }

    // Default "whisper-turbo": prioritize local Whisper Large-v3-Turbo / Small on Mac (100% free & accurate),
    // then fall back to any configured cloud STT provider.
    const localTurboRes = await tryLocalWhisper("turbo");
    if (localTurboRes?.ok) {
      return localTurboRes;
    }

    if (groqKey) {
      const res = await this.#transcribeOpenAiCompat(
        "https://api.groq.com/openai/v1/audio/transcriptions",
        groqKey,
        "whisper-large-v3-turbo",
        audioBuffer,
        input.mimeType,
        language,
        "groq-whisper",
        vocabularyPrompt,
      );
      if (res.ok) return decorateResult(res);
    }

    if (openaiKey) {
      try {
        const res = await this.#transcribeOpenAiCompat(
          await resolveOpenAiAudioEndpoint(openaiCred?.baseUrl),
          openaiKey,
          "whisper-1",
          audioBuffer,
          input.mimeType,
          language,
          "openai-whisper",
          vocabularyPrompt,
        );
        if (res.ok) return decorateResult(res);
      } catch {
        // Continue to next fallback
      }
    }

    if (geminiKey) {
      const res = await this.#transcribeGeminiAudio(
        geminiKey,
        audioBuffer,
        input.mimeType,
        language,
        vocabularyPrompt,
      );
      if (res.ok) return decorateResult(res);
    }

    if (elevenKey) {
      const res = await this.#transcribeElevenLabsScribe(elevenKey, audioBuffer, input.mimeType, language);
      if (res.ok) return decorateResult(res);
    }

    return {
      ok: false,
      transcript: "",
      engine: "unavailable",
      error:
        "No active transcription model configured. Add an OpenAI, Groq, Gemini, or ElevenLabs key in Providers/Vault or place a GGML .bin model in ~/.sapbot/models/whisper/.",
    };
  }

  async #autoBootstrapWhisperModel(tier: "small" | "base" = "small"): Promise<string | null> {
    try {
      const targetDir = path.join(os.homedir(), ".sapbot", "models", "whisper");
      const fileName = tier === "small" ? "ggml-small-q5_1.bin" : "ggml-base.bin";
      const targetFile = path.join(targetDir, fileName);
      if (existsSync(targetFile)) return targetFile;
      const { mkdir } = await import("node:fs/promises");
      await mkdir(targetDir, { recursive: true });
      const res = await fetch(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${fileName}`, {
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 10 * 1024 * 1024) return null;
      await writeFile(targetFile, buf);
      return targetFile;
    } catch {
      return null;
    }
  }

  async #transcribeGeminiAudio(
    apiKey: string,
    audioBuffer: Buffer,
    mimeType: string,
    language: string,
    vocabularyPrompt?: string,
  ): Promise<VoiceTranscribeResult> {
    try {
      const cleanMime = (mimeType || "audio/webm").split(";")[0]?.trim() || "audio/webm";
      const langHint =
        language && language !== "auto"
          ? ` Transcribe accurately in language code "${language}".`
          : " Transcribe accurately in Indonesian, English, or mixed Indonesian-English as spoken.";
      const vocabHint = vocabularyPrompt ? ` Known vocabulary & names: ${vocabularyPrompt}` : "";
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `Transcribe the following spoken audio verbatim. Return ONLY the spoken words without commentary or quotes.${langHint}${vocabHint}`,
                  },
                  {
                    inlineData: {
                      mimeType: cleanMime,
                      data: audioBuffer.toString("base64"),
                    },
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return {
          ok: false,
          transcript: "",
          engine: "gemini-audio",
          error: `Gemini STT HTTP ${response.status}`,
        };
      }
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? "")
          .join(" ")
          .trim() ?? "";
      return {
        ok: true,
        transcript: text,
        engine: "gemini-audio",
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        transcript: "",
        engine: "gemini-audio",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async #transcribeElevenLabsScribe(
    apiKey: string,
    audioBuffer: Buffer,
    mimeType: string,
    language: string,
  ): Promise<VoiceTranscribeResult> {
    try {
      const ext = mimeType.includes("wav") ? "wav" : mimeType.includes("mp4") ? "m4a" : "webm";
      const form = new FormData();
      const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType || "audio/webm" });
      form.append("file", blob, `dictation.${ext}`);
      form.append("model_id", "scribe_v1");
      if (language && language !== "auto") {
        form.append("language_code", language);
      }
      const response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
        method: "POST",
        headers: { "xi-api-key": apiKey },
        body: form,
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        const msg = await response.text().catch(() => "");
        return {
          ok: false,
          transcript: "",
          engine: "elevenlabs-scribe",
          error: `ElevenLabs STT HTTP ${response.status}: ${msg.slice(0, 200)}`,
        };
      }
      const data = (await response.json()) as { text?: string };
      return {
        ok: true,
        transcript: (data.text ?? "").trim(),
        engine: "elevenlabs-scribe",
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        transcript: "",
        engine: "elevenlabs-scribe",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async #transcribeOpenAiCompat(
    endpoint: string,
    apiKey: string,
    model: string,
    audioBuffer: Buffer,
    mimeType: string,
    language: string,
    engineName: string,
    vocabularyPrompt?: string,
  ): Promise<VoiceTranscribeResult> {
    try {
      const ext = mimeType.includes("wav") ? "wav" : mimeType.includes("mp4") ? "m4a" : "webm";
      const form = new FormData();
      const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType || "audio/webm" });
      form.append("file", blob, `dictation.${ext}`);
      form.append("model", model);
      if (language && language !== "auto") {
        form.append("language", language);
      }
      if (vocabularyPrompt?.trim()) {
        form.append("prompt", vocabularyPrompt.trim());
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: form,
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return {
          ok: false,
          transcript: "",
          engine: engineName,
          error: `Transcription HTTP ${response.status}`,
        };
      }
      const data = (await response.json()) as { text?: string };
      return {
        ok: true,
        transcript: (data.text ?? "").trim(),
        engine: engineName,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        transcript: "",
        engine: engineName,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async #transcribeLocalWhisper(
    ffmpegBin: string,
    whisperBin: string,
    modelPath: string,
    audioBuffer: Buffer,
    mimeType: string,
    language: string,
    vocabularyPrompt?: string,
  ): Promise<VoiceTranscribeResult> {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-stt-"));
    const ext = mimeType.includes("wav")
      ? "wav"
      : mimeType.includes("mp4") || mimeType.includes("m4a")
        ? "m4a"
        : "webm";
    const rawFile = path.join(tmpDir, `input.${ext}`);
    const wavFile = path.join(tmpDir, "audio.wav");
    const outPrefix = path.join(tmpDir, "transcript");
    try {
      await writeFile(rawFile, audioBuffer);
      await execFileAsync(
        ffmpegBin,
        ["-y", "-i", rawFile, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wavFile],
        { timeout: 30_000 },
      );

      const effectiveLang = language && language !== "auto" ? language : "auto";
      const whisperArgs = [
        "-m",
        modelPath,
        "-f",
        wavFile,
        "-l",
        effectiveLang,
        ...(vocabularyPrompt?.trim() ? ["--prompt", vocabularyPrompt.trim()] : []),
        "-otxt",
        "-of",
        outPrefix,
        "-np",
      ];
      await execFileAsync(whisperBin, whisperArgs, { timeout: 60_000 });
      const rawText = await readFile(`${outPrefix}.txt`, "utf8").catch(() => "");
      const cleanedText = rawText
        .replace(/\[BLANK_AUDIO\]/gi, "")
        .replace(/\(blank audio\)/gi, "")
        .trim();
      return {
        ok: true,
        transcript: cleanedText,
        engine: `whisper-cli:${path.basename(modelPath)}`,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        transcript: "",
        engine: "whisper-cli",
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
