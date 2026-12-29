import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  PersonalSettings,
  VoiceSpeakResult,
  VoiceStatus,
  VoiceSynthesizeResult,
  VoiceTranscribeInput,
  VoiceTranscribeResult,
} from "@sapbot/contracts";
import { validateHttpMcpUrl } from "../mcp/mcp-manager.js";
import { ProbeCache, TaskPool } from "../runtime/resource-guards.js";
import type { SapBotDatabase } from "../storage/database.js";
import { assertSafePublicUrl } from "../tools/network-security.js";

const execFileAsync = promisify(execFile);

export const ELEVENLABS_STT_MODEL = "scribe_v2";
export const OPENAI_STT_MODEL = "gpt-4o-mini-transcribe";
export const GEMINI_STT_MODEL_CANDIDATES = [
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
] as const;

export const ELEVENLABS_VOICE_PRESET_MAP: Record<string, string> = {
  damayanti: "XB0fDUnXU5powFXDhCwa",
  charlotte: "XB0fDUnXU5powFXDhCwa",
  samantha: "EXAVITQu4vr4xnSDxMaL",
  sarah: "EXAVITQu4vr4xnSDxMaL",
  rachel: "21m00Tcm4TlvDq8ikWAM",
  victoria: "MF3mGyEYCl7XYWbV9V6O",
  elli: "MF3mGyEYCl7XYWbV9V6O",
  bella: "ThT5KcBeYPX3keUQqHPh",
  dorothy: "ThT5KcBeYPX3keUQqHPh",
  daniel: "onwK4e9ZLuTAKqWW03F9",
  alex: "TxGEqnHWrfWFTfGW9XjX",
  josh: "TxGEqnHWrfWFTfGW9XjX",
  adam: "pNInz6obpgDQGcFmaJgB",
};

/**
 * Resolves an ElevenLabs Voice ID from either an explicit 15+ char Voice ID
 * or a distinct preset voice name (never aliasing Damayanti/Samantha/Rachel to the same ID).
 */
export function resolveElevenLabsVoiceId(speechVoice: string): string {
  const trimmed = speechVoice.trim();
  if (/^[a-zA-Z0-9]{15,}$/.test(trimmed)) {
    return trimmed;
  }
  return ELEVENLABS_VOICE_PRESET_MAP[trimmed.toLowerCase()] ?? "21m00Tcm4TlvDq8ikWAM";
}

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
    ...(process.env.SAPBOT_DATA_DIR?.trim()
      ? [path.join(process.env.SAPBOT_DATA_DIR.trim(), "models", "whisper")]
      : []),
    path.join(baseRoot, "models", "whisper"),
    path.join(os.homedir(), ".sapbot", "models", "whisper"),
    path.join(os.homedir(), ".cache", "whisper"),
    "/opt/homebrew/Cellar/whisper.cpp",
    "/usr/local/share/whisper",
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
    "/usr/bin/whisper-cli",
    "/usr/local/bin/whisper-cpp",
    "/usr/bin/whisper-cpp",
    "/opt/homebrew/bin/main",
    "/usr/local/bin/main",
  ]) {
    if (existsSync(bin)) return bin;
  }
  return null;
}

function resolveWhisperServer(): string | null {
  for (const bin of [
    "/opt/homebrew/bin/whisper-server",
    "/usr/local/bin/whisper-server",
    "/usr/bin/whisper-server",
  ]) {
    if (existsSync(bin)) return bin;
  }
  return null;
}

function resolvePiperCli(): string | null {
  for (const bin of [
    process.env.SAPBOT_PIPER_BIN?.trim() || "",
    "/opt/homebrew/bin/piper",
    "/usr/local/bin/piper",
    "/usr/bin/piper",
    path.join(os.homedir(), ".local", "bin", "piper"),
  ].filter(Boolean)) {
    if (existsSync(bin)) return bin;
  }
  return null;
}

function findFreeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error("Could not allocate ephemeral port"));
      });
    });
  });
}

export function parsePcm16kMonoWavDataOffset(buf: Buffer): number | null {
  if (buf.byteLength < 44) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  let offset = 12;
  let validFmt = false;
  while (offset + 8 <= buf.byteLength) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === "fmt " && chunkSize >= 16 && bodyStart + 16 <= buf.byteLength) {
      const audioFormat = buf.readUInt16LE(bodyStart);
      const numChannels = buf.readUInt16LE(bodyStart + 2);
      const sampleRate = buf.readUInt32LE(bodyStart + 4);
      const bitsPerSample = buf.readUInt16LE(bodyStart + 14);
      if (audioFormat !== 1 || numChannels !== 1 || sampleRate !== 16000 || bitsPerSample !== 16) {
        return null;
      }
      validFmt = true;
    } else if (chunkId === "data") {
      return validFmt && bodyStart <= buf.byteLength ? bodyStart : null;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }
  return null;
}

export function hasModulatedSpeechEnergy(wavBytes: Buffer, dataOffset = 44): boolean {
  if (wavBytes.byteLength <= dataOffset) return false;
  const pcmByteLen = wavBytes.byteLength - dataOffset;
  const sampleCount = Math.floor(pcmByteLen / 2);
  let peak = 0;
  let activeFrames = 0;
  let maxFrameRms = 0;
  const frameRmsList: number[] = [];
  const frameSamples = 320; // 20ms at 16kHz
  for (let offset = 0; offset + frameSamples <= sampleCount; offset += frameSamples) {
    let frameSumSq = 0;
    for (let j = 0; j < frameSamples; j += 1) {
      const sample = wavBytes.readInt16LE(dataOffset + (offset + j) * 2) / 32768;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
      frameSumSq += sample * sample;
    }
    const frameRms = Math.sqrt(frameSumSq / frameSamples);
    frameRmsList.push(frameRms);
    if (frameRms > maxFrameRms) maxFrameRms = frameRms;
    if (frameRms > 0.0022) {
      activeFrames += 1;
    }
  }
  frameRmsList.sort((a, b) => a - b);
  const noiseFloorRms =
    frameRmsList.length > 0 ? (frameRmsList[Math.floor(frameRmsList.length * 0.25)] ?? 0) : 0;
  const hasModulatedBurst = maxFrameRms >= Math.max(0.005, noiseFloorRms * 2.2);
  return !(peak < 0.0045 || activeFrames < 2 || !hasModulatedBurst);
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
  const matches = Array.from(raw.matchAll(/<spoken>([\s\S]*?)<\/spoken>/gi));
  if (matches.length > 0) {
    let rawSpoken = "";
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const candidate = (matches[i]?.[1] ?? "").trim();
      if (candidate) {
        rawSpoken = candidate;
        break;
      }
    }
    const displayMarkdown = raw
      .replace(/<spoken>[\s\S]*?<\/spoken>/gi, "")
      .replace(/<spoken>[\s\S]*$/i, "")
      .trim();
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
  "hei sap",
  "oi sap",
  "woi sap",
  "oy sap",
  "oke sap",
  "ok sap",
  "ayo sap",
  "panggil sap",
  "sapbot",
  "hai sapbot",
  "hey sapbot",
  "halo sapbot",
  "oi sapbot",
  "woi sapbot",
  "hai sub",
  "hey sub",
  "oi sub",
  "hai sab",
  "hey sab",
  "oi sab",
  "hai saf",
  "hey saf",
  "oi saf",
  "hai sat",
  "hey sat",
  "hai shap",
  "hey shap",
  "hai shab",
  "hey shab",
  "oi shab",
  "hai sahab",
  "oi sahab",
  "hai sabi",
  "hey sabi",
  "oi sabi",
  "hai shabi",
  "hai sharp",
  "hey sharp",
  "hai shop",
  "hey shop",
  "hai saap",
  "hey saap",
  "halo saap",
  "oi saap",
  "woi saap",
  "hai saab",
  "hey saab",
  "oi saab",
  "hai isap",
  "hey isap",
  "halo isap",
  "oi isap",
  "woi isap",
  "hai hisap",
  "hey hisap",
  "oi hisap",
];

/**
 * Checks whether a transcribed utterance starts with or contains a wake word ("Hai Sap", "Oi Sap", "Hey Sap", etc.)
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

  const strippedLead = cleaned.replace(/^[^\p{L}\p{N}]+/u, "");
  const normalized = strippedLead.toLowerCase().replace(/\s+/g, " ");

  const stripTrailingWakeRepeats = (rawCmd: string): string => {
    let current = rawCmd
      .replace(/^[^\p{L}\p{N}]+/u, "")
      .replace(/[.,!?;:-]+$/, "")
      .trim();
    for (let pass = 0; pass < 3 && current; pass += 1) {
      let stripped = false;
      for (const p of phrases) {
        const esc = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s,.-]+");
        const leadRx = new RegExp(`^${esc}(?:$|(?![\\p{L}\\p{N}])[\\s,.:;!?-]*(.*))`, "iu");
        const lm = leadRx.exec(current);
        if (lm) {
          current = (lm[1] ?? "")
            .replace(/^[^\p{L}\p{N}]+/u, "")
            .replace(/[.,!?;:-]+$/, "")
            .trim();
          stripped = true;
          break;
        }
      }
      if (!stripped) break;
    }
    return rawCmd && current
      ? rawCmd.slice(rawCmd.toLowerCase().lastIndexOf(current.toLowerCase()))
      : current;
  };

  for (const phrase of phrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s,.-]+");
    const rx = new RegExp(`^${escaped}(?:$|(?![\\p{L}\\p{N}])[\\s,.:;!?-]*(.*))`, "iu");
    const m = rx.exec(strippedLead);
    if (m) {
      return {
        matched: true,
        wakePhrase: phrase,
        commandText: stripTrailingWakeRepeats((m[1] ?? "").trim()),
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

  // Allow a short greeting prefix before a wake phrase (e.g. "Halo, hai sap, oi sap!")
  // while ignoring quoted mentions or mid-sentence occurrences.
  const greetingPrefixRx = /^(?:(?:halo|hello|hi|hey|eh|permisi|excuse\s+me)[\s,!.:-]+){1,2}?(.+)$/iu;
  const greetingRest = greetingPrefixRx.exec(strippedLead)?.[1]?.trim();
  if (greetingRest && !/^["'“«]/u.test(greetingRest)) {
    for (const phrase of phrases) {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s,.-]+");
      const rx = new RegExp(`^${escaped}(?:$|(?![\\p{L}\\p{N}])[\\s,.:;!?-]*(.*))`, "iu");
      const m = rx.exec(greetingRest);
      if (m) {
        return {
          matched: true,
          wakePhrase: phrase,
          commandText: stripTrailingWakeRepeats((m[1] ?? "").trim()),
        };
      }
    }
  }

  // Standalone "Sap" / "Saap" / "Saab" at the start of an utterance (never matching unrelated words like "sub judul")
  const standaloneSapRx = /^(?:sap|saap|saab)(?:$|(?![\p{L}\p{N}])[\s,.:;!?-]*(.*))$/iu;
  const standaloneMatch = standaloneSapRx.exec(strippedLead);
  if (standaloneMatch) {
    return {
      matched: true,
      wakePhrase: "sap",
      commandText: stripTrailingWakeRepeats((standaloneMatch[1] ?? "").trim()),
    };
  }

  return { matched: false, wakePhrase: null, commandText: "" };
}

export class VoiceService {
  private readonly audioPool = new TaskPool(2);
  private readonly whisperDownloads = new ProbeCache<string | null>(0);
  readonly #db: SapBotDatabase;
  readonly #workspaceRoot: string;
  private activeSpeechPid: number | null = null;
  private speechGeneration = 0;
  private isSpeakingActive = false;
  private readonly speakingListeners = new Set<(speaking: boolean) => void>();
  private whisperServerProc: ChildProcess | null = null;
  private whisperServerPort: number | null = null;
  private whisperServerModelPath: string | null = null;
  private whisperServerStartPromise: Promise<number | null> | null = null;
  private whisperRequestChain: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(db: SapBotDatabase, workspaceRoot: string) {
    this.#db = db;
    this.#workspaceRoot = workspaceRoot;
  }

  onSpeakingChange(listener: (speaking: boolean) => void): () => void {
    this.speakingListeners.add(listener);
    return () => {
      this.speakingListeners.delete(listener);
    };
  }

  #setSpeakingState(speaking: boolean): void {
    if (this.isSpeakingActive === speaking) return;
    this.isSpeakingActive = speaking;
    for (const listener of this.speakingListeners) {
      try {
        listener(speaking);
      } catch {
        // Ignore listener errors
      }
    }
  }

  #stopWhisperServer(): void {
    this.whisperServerStartPromise = null;
    this.whisperServerPort = null;
    this.whisperServerModelPath = null;
    if (this.whisperServerProc) {
      const proc = this.whisperServerProc;
      this.whisperServerProc = null;
      try {
        proc.kill("SIGKILL");
      } catch {
        // Already exited
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopSpeaking();
    this.#stopWhisperServer();
    this.speakingListeners.clear();
  }

  async getStatus(): Promise<Omit<VoiceStatus, "micPermission" | "standbyActive" | "standbyError">> {
    let speakerMuted = false;
    let speakerVolume: number | null = null;
    if (process.platform === "darwin") {
      try {
        const { stdout } = await execFileAsync("/usr/bin/osascript", ["-e", "get volume settings"], {
          timeout: 1000,
        });
        const volText = stdout.trim();
        speakerMuted = /output muted:\s*true/i.test(volText);
        const volMatch = /output volume:\s*(\d+)/i.exec(volText);
        speakerVolume = volMatch ? Number.parseInt(volMatch[1] ?? "50", 10) : null;
        if (speakerVolume === 0) {
          speakerMuted = true;
        }
      } catch {
        // Ignore osascript errors
      }
    }
    return {
      speakerMuted,
      speakerVolume,
      whisperServerReady:
        this.whisperServerProc !== null && !this.whisperServerProc.killed && this.whisperServerPort !== null,
      whisperServerModel: this.whisperServerModelPath ? path.basename(this.whisperServerModelPath) : null,
      whisperCliAvailable: resolveWhisperCli() !== null || resolveWhisperServer() !== null,
      activeSpeech: this.isSpeakingActive || this.activeSpeechPid !== null,
    };
  }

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
        "Oi Sap",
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
   * for "Hai Sap", "Oi Sap", "Notion", "riset", and active agent names.
   */
  postProcessTranscript(rawText: string): string {
    let cleaned = rawText
      .replace(/\[BLANK_AUDIO\]/gi, "")
      .replace(/\(blank audio\)/gi, "")
      .replace(/\[(musik|music|suara|applause|tepuk tangan|silence|hening|laughter|tertawa)\]/gi, "")
      .replace(/\((musik|music|suara|applause|tepuk tangan|silence|hening|laughter|tertawa)\)/gi, "")
      .replace(
        /\b(?:Haisap|Heisap|Hai,\s*Sap|Hai\s+(?:Saap|Saab|Isap|Hisap|Sub|Sab|Saf|Sat|Shap|Shab|Sahab|Sabi|Shabi|Sharp|Shop))\b/gi,
        "Hai Sap",
      )
      .replace(
        /\b(?:Heysap|Hei\s+Sap|Hey\s+(?:Saap|Saab|Isap|Hisap|Sub|Sab|Saf|Sat|Shap|Shab|Sahab|Sabi|Shabi|Sharp|Shop))\b/gi,
        "Hey Sap",
      )
      .replace(
        /\b(?:Oisap|Oysap|Woisap|(?:Oi|Oy|Woi)[,\s]+(?:Sap|Saap|Saab|Isap|Hisap|Sub|Sab|Saf|Sat|Shap|Shab|Sahab|Sabi|Shabi))\b/gi,
        "Oi Sap",
      )
      .replace(
        /\b(?:Halosap|Halo[,\s]+(?:Sap|Saap|Saab|Isap|Hisap|Sub|Sab|Saf|Sat|Shap|Shab|Sahab|Sabi|Shabi))\b/gi,
        "Halo Sap",
      )
      .replace(/\bKenosion\b/gi, "ke Notion")
      .replace(/\bke\s+nosion\b/gi, "ke Notion")
      .replace(/\b(temuan|hasil|laporan)\s+(?:resep|reset)\b/gi, "$1 riset")
      .replace(/\s+/g, " ")
      .trim();

    // Collapse Whisper repetition loops (e.g., "Hai Sap, bisa X. Hai Sap, bisa X. Hai Sap, bisa...")
    const sentenceChunks = cleaned
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentenceChunks.length >= 2) {
      const firstNorm = (sentenceChunks[0] ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, "")
        .trim();
      const deduped: string[] = [sentenceChunks[0] ?? ""];
      for (let i = 1; i < sentenceChunks.length; i += 1) {
        const cur = sentenceChunks[i] ?? "";
        const curNorm = cur
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, "")
          .trim();
        const isDuplicateOrTruncated =
          curNorm === firstNorm ||
          (curNorm.length >= 10 && firstNorm.startsWith(curNorm)) ||
          (firstNorm.length >= 10 && curNorm.startsWith(firstNorm));
        if (!isDuplicateOrTruncated) {
          deduped.push(cur);
        }
      }
      cleaned = deduped.filter(Boolean).join(" ").trim();
    }

    // Reject word-level Whisper hallucination loops (e.g., "Hai Hai Hai Hai Hai Hai Hai Hai Hai")
    const bareWords = cleaned
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (bareWords.length >= 3) {
      const uniqueWords = new Set(bareWords);
      if (
        !uniqueWords.has("sap") &&
        (uniqueWords.size === 1 || (uniqueWords.size === 2 && bareWords.length >= 6))
      ) {
        return "";
      }
    }

    // Strip Whisper silence/blank-clip hallucinations and pure punctuation
    if (
      /^[,.;:!?…\-–—'"()\s]+$/.test(cleaned) ||
      /^(?:intro|outro|musik|music|subscribe|like and subscribe|jangan lupa (?:like|komen|comment|subscribe).*|thank you(?: very much| for watching)?|thanks for watching|subtitles by .*|amara\.org|terima kasih(?: telah| sudah)? menonton|selamat menikmati|sampai jumpa(?: lagi| di video (?:berikutnya|selanjutnya))?)[.!?\s]*$/i.test(
        cleaned,
      )
    ) {
      return "";
    }

    // Remove trailing standalone "Hai" injected by Whisper prompt echoing at the end of a sentence
    cleaned = cleaned.replace(/\s+\bHai[.!?]*$/i, "").trim();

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
      const pid = this.activeSpeechPid;
      this.activeSpeechPid = null;
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Process already exited
      }
    }
    this.#setSpeakingState(false);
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

    try {
      const { stdout } = await execFileAsync("/usr/bin/osascript", ["-e", "get volume settings"], {
        timeout: 1000,
      });
      if (this.speechGeneration !== generation) {
        return {
          ok: false,
          engine: "macos-say",
          detectedLanguage,
          error: "Speech cancelled.",
        };
      }
      const volText = stdout.trim();
      const isMuted = /output muted:\s*true/i.test(volText);
      const volMatch = /output volume:\s*(\d+)/i.exec(volText);
      const volVal = volMatch ? Number.parseInt(volMatch[1] ?? "50", 10) : null;
      if (isMuted || volVal === 0) {
        return {
          ok: false,
          engine: "macos-say",
          detectedLanguage,
          error:
            settings.language === "en"
              ? "Mac speaker output is muted or at 0% volume. Unmute Mac audio to hear replies."
              : "Speaker Mac sedang dalam kondisi mute atau volume 0%. Aktifkan suara Mac untuk mendengar balasan.",
        };
      }
    } catch {
      // Fail open if osascript check times out or is unavailable
    }

    const rawSpeed =
      typeof settings.speechSpeed === "number" && Number.isFinite(settings.speechSpeed)
        ? settings.speechSpeed
        : 1.0;
    const rateWpm = Math.max(90, Math.min(360, Math.round(175 * rawSpeed)));

    const configuredIdVoice = (settings.speechVoiceId || "Damayanti").trim() || "Damayanti";
    const configuredEnVoice = (settings.speechVoiceEn || "Samantha").trim() || "Samantha";
    const primaryVoice = detectedLanguage === "id" ? configuredIdVoice : configuredEnVoice;

    let fallbackReason: string | null = null;
    this.#setSpeakingState(true);
    try {
      if (settings.speechModel === "elevenlabs-flash-v2.5") {
        const apiKey =
          process.env.ELEVENLABS_API_KEY?.trim() ||
          this.#db.getProviderCredential("elevenlabs")?.apiKey ||
          this.#db.getHostVaultSecretByQuery("elevenlabs", "api-key");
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
            return {
              ...elevenRes,
              requestedEngine: settings.speechModel,
              usedFallback: false,
              fallbackReason: null,
            };
          }
          fallbackReason = elevenRes.error ?? "ElevenLabs TTS failed; fell back to macOS voice.";
        } else {
          fallbackReason = "ElevenLabs API key not configured; fell back to macOS voice.";
        }
      } else if (settings.speechModel === "kokoro-local" || settings.speechModel === "piper-local") {
        const synth = await this.synthesizeAudio(text, settings);
        if (synth.ok && synth.audioBase64 && synth.engine === settings.speechModel) {
          const tmpDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-local-tts-"));
          const ext = synth.mimeType?.includes("wav") ? "wav" : "mp3";
          const outFile = path.join(tmpDir, `speech.${ext}`);
          try {
            await writeFile(outFile, Buffer.from(synth.audioBase64, "base64"));
            await new Promise<void>((resolve) => {
              const child = execFile("/usr/bin/afplay", [outFile], { timeout: 90_000 }, () => {
                if (child.pid === this.activeSpeechPid) {
                  this.activeSpeechPid = null;
                }
                resolve();
              });
              this.activeSpeechPid = child.pid ?? null;
            });
            return {
              ok: true,
              engine: synth.engine,
              requestedEngine: settings.speechModel,
              detectedLanguage,
              voice: synth.voice ?? primaryVoice,
              usedFallback: false,
              fallbackReason: null,
              error: null,
            };
          } finally {
            await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
          }
        }
        fallbackReason =
          synth.error ?? `${settings.speechModel} is not ready on this host; fell back to macOS voice.`;
      }

      const runSay = (voiceArg: string | null) =>
        new Promise<boolean>((resolve) => {
          if (this.speechGeneration !== generation) {
            resolve(false);
            return;
          }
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
      const usedFallback = Boolean(fallbackReason);
      return ok
        ? {
            ok: true,
            engine: "macos-say",
            requestedEngine: settings.speechModel,
            detectedLanguage,
            voice: usedVoice,
            usedFallback,
            fallbackReason,
            error: null,
          }
        : {
            ok: false,
            engine: "macos-say",
            requestedEngine: settings.speechModel,
            detectedLanguage,
            voice: usedVoice,
            usedFallback,
            fallbackReason,
            error: "macOS say command failed.",
          };
    } finally {
      if (this.speechGeneration === generation) {
        this.#setSpeakingState(false);
      }
    }
  }

  #resolveElevenLabsVoiceId(speechVoice: string): string {
    return resolveElevenLabsVoiceId(speechVoice);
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
      const playbackCmd: { bin: string; args: string[] } | null =
        process.platform === "darwin"
          ? { bin: "/usr/bin/afplay", args: [outMp3] }
          : process.platform === "linux"
            ? (() => {
                const candidates: Array<{ bins: string[]; args: string[] }> = [
                  {
                    bins: ["/usr/bin/ffplay", "/usr/local/bin/ffplay"],
                    args: ["-nodisp", "-autoexit", "-loglevel", "quiet", outMp3],
                  },
                  { bins: ["/usr/bin/mpg123", "/usr/local/bin/mpg123"], args: ["-q", outMp3] },
                  { bins: ["/usr/bin/paplay", "/usr/local/bin/paplay"], args: [outMp3] },
                  { bins: ["/usr/bin/aplay", "/usr/local/bin/aplay"], args: [outMp3] },
                ];
                for (const c of candidates) {
                  const found = c.bins.find((b) => existsSync(b));
                  if (found) return { bin: found, args: c.args };
                }
                return null;
              })()
            : null;
      if (!playbackCmd) {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        return {
          ok: false,
          engine: "elevenlabs-flash-v2.5",
          detectedLanguage,
          voice: voiceId,
          error: `No local audio playback player available on ${process.platform} (install ffplay or mpg123).`,
        };
      }
      await new Promise<void>((resolve) => {
        const child = execFile(playbackCmd.bin, playbackCmd.args, { timeout: 90_000 }, () => {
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

  async synthesizeAudio(text: string, settings: PersonalSettings): Promise<VoiceSynthesizeResult> {
    const { spokenText } = extractSpokenSummary(text);
    const clean = stripMarkdownForSpeech(spokenText || text);
    if (!clean) {
      return {
        ok: false,
        engine: "none",
        audioBase64: null,
        mimeType: null,
        spokenText: "",
        error: "Nothing to speak.",
      };
    }

    const fallbackLang: "id" | "en" =
      settings.spokenLanguage === "en" ? "en" : settings.spokenLanguage === "id" ? "id" : settings.language;
    const detectedLanguage = detectTextLanguage(clean, fallbackLang);

    const rawSpeed =
      typeof settings.speechSpeed === "number" && Number.isFinite(settings.speechSpeed)
        ? settings.speechSpeed
        : 1.0;
    const rateWpm = Math.max(90, Math.min(360, Math.round(175 * rawSpeed)));

    const configuredIdVoice = (settings.speechVoiceId || "Damayanti").trim() || "Damayanti";
    const configuredEnVoice = (settings.speechVoiceEn || "Samantha").trim() || "Samantha";
    const primaryVoice = detectedLanguage === "id" ? configuredIdVoice : configuredEnVoice;

    // 1. Try ElevenLabs if configured
    if (settings.speechModel === "elevenlabs-flash-v2.5") {
      const apiKey =
        process.env.ELEVENLABS_API_KEY?.trim() ||
        this.#db.getProviderCredential("elevenlabs")?.apiKey ||
        this.#db.getHostVaultSecretByQuery("elevenlabs", "api-key");
      if (apiKey) {
        try {
          const voiceId = this.#resolveElevenLabsVoiceId(primaryVoice);
          const clampedSpeed = Math.max(0.7, Math.min(1.2, rawSpeed));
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
                text: clean,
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
          if (response.ok) {
            const buffer = Buffer.from(await response.arrayBuffer());
            if (buffer.byteLength > 0) {
              return {
                ok: true,
                engine: "elevenlabs-flash-v2.5",
                audioBase64: buffer.toString("base64"),
                mimeType: "audio/mpeg",
                spokenText: clean,
                detectedLanguage,
                voice: voiceId,
                error: null,
              };
            }
          } else {
            await response.body?.cancel().catch(() => {});
          }
        } catch {
          // Fall through to macOS say or OpenAI TTS
        }
      }
    }

    // 1B. Try Kokoro Local OpenAI-compatible TTS endpoint (Linux VPS / Mac local GPU/CPU)
    if (settings.speechModel === "kokoro-local") {
      const endpointRaw = settings.localTtsEndpoint?.trim() || "http://127.0.0.1:8880/v1/audio/speech";
      try {
        const safeEndpoint = validateHttpMcpUrl(endpointRaw);
        const clampedSpeed = Math.max(0.5, Math.min(2.0, rawSpeed));
        const response = await fetch(safeEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "kokoro",
            input: clean.slice(0, 4000),
            voice: primaryVoice,
            speed: clampedSpeed,
            response_format: "mp3",
          }),
          signal: AbortSignal.timeout(30_000),
        });
        if (response.ok) {
          const buffer = Buffer.from(await response.arrayBuffer());
          if (buffer.byteLength > 0) {
            return {
              ok: true,
              engine: "kokoro-local",
              audioBase64: buffer.toString("base64"),
              mimeType: response.headers.get("content-type")?.split(";")[0]?.trim() || "audio/mpeg",
              spokenText: clean,
              detectedLanguage,
              voice: primaryVoice,
              error: null,
            };
          }
        } else {
          await response.body?.cancel().catch(() => {});
        }
      } catch {
        // Fall through to Piper / macOS say / OpenAI TTS
      }
    }

    // 1C. Try Piper Local CLI TTS (Linux VPS / offline neural TTS)
    const piperBin = resolvePiperCli();
    const piperModelPath =
      settings.piperVoiceModelPath?.trim() || process.env.SAPBOT_PIPER_MODEL?.trim() || "";
    if (
      piperBin &&
      piperModelPath &&
      existsSync(piperModelPath) &&
      (settings.speechModel === "piper-local" || process.platform === "linux")
    ) {
      const tmpDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-piper-"));
      const outWav = path.join(tmpDir, "speech.wav");
      try {
        const ok = await this.audioPool.run(
          () =>
            new Promise<boolean>((resolve) => {
              const child = spawn(piperBin, ["--model", piperModelPath, "--output_file", outWav], {
                stdio: ["pipe", "ignore", "ignore"],
              });
              const timeout = setTimeout(() => {
                try {
                  child.kill("SIGKILL");
                } catch {
                  // ignore
                }
                resolve(false);
              }, 45_000);
              child.on("error", () => {
                clearTimeout(timeout);
                resolve(false);
              });
              child.on("close", (code) => {
                clearTimeout(timeout);
                resolve(code === 0);
              });
              child.stdin.on("error", () => {});
              child.stdin.end(clean.slice(0, 4000));
            }),
        );
        if (ok && existsSync(outWav)) {
          const buf = await readFile(outWav);
          if (buf.byteLength > 0) {
            return {
              ok: true,
              engine: "piper-local",
              audioBase64: buf.toString("base64"),
              mimeType: "audio/wav",
              spokenText: clean,
              detectedLanguage,
              voice: path.basename(piperModelPath),
              error: null,
            };
          }
        }
      } catch {
        // Fall through
      } finally {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    // 2. Try macOS `/usr/bin/say` rendered to M4A/AAC file
    if (process.platform === "darwin") {
      const tmpDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-synth-"));
      const outM4a = path.join(tmpDir, "speech.m4a");
      const runSayToFile = (voiceArg: string | null) =>
        new Promise<boolean>((resolve) => {
          const args = voiceArg
            ? ["-v", voiceArg, "-r", String(rateWpm), "-o", outM4a, "--data-format=aac", clean]
            : ["-r", String(rateWpm), "-o", outM4a, "--data-format=aac", clean];
          execFile("/usr/bin/say", args, { timeout: 60_000 }, (err) => {
            resolve(!err);
          });
        });

      try {
        let usedVoice = primaryVoice;
        let ok = await runSayToFile(primaryVoice);
        if (!ok && detectedLanguage === "id" && primaryVoice !== "Damayanti") {
          usedVoice = "Damayanti";
          ok = await runSayToFile("Damayanti");
        }
        if (!ok && primaryVoice !== configuredEnVoice) {
          usedVoice = configuredEnVoice;
          ok = await runSayToFile(configuredEnVoice);
        }
        if (!ok && usedVoice !== "Samantha") {
          usedVoice = "Samantha";
          ok = await runSayToFile("Samantha");
        }
        if (!ok) {
          usedVoice = "system-default";
          ok = await runSayToFile(null);
        }
        if (ok && existsSync(outM4a)) {
          const buf = await readFile(outM4a);
          if (buf.byteLength > 0) {
            return {
              ok: true,
              engine: "macos-say",
              audioBase64: buf.toString("base64"),
              mimeType: "audio/mp4",
              spokenText: clean,
              detectedLanguage,
              voice: usedVoice,
              error: null,
            };
          }
        }
      } catch {
        // Fall through to OpenAI TTS fallback
      } finally {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    // 3. Try OpenAI TTS (`/v1/audio/speech`) if an OpenAI key is available (great for Linux VPS hosts)
    const openAiCred = this.#db.getProviderCredential("openai");
    const openAiPicked = this.#db.pickAvailableAccount("openai");
    const openAiKey =
      openAiPicked.apiKey ||
      openAiCred?.apiKey ||
      process.env.OPENAI_API_KEY?.trim() ||
      this.#db.getHostVaultSecretByQuery("openai", "api-key");
    if (openAiKey) {
      try {
        const rawBaseUrl = (
          openAiPicked.baseUrl ||
          openAiCred?.baseUrl ||
          "https://api.openai.com/v1"
        ).replace(/\/+$/, "");
        const safeBaseUrl = (await assertSafePublicUrl(rawBaseUrl)).toString().replace(/\/+$/, "");
        const clampedSpeed = Math.max(0.5, Math.min(2.0, rawSpeed));
        const response = await fetch(`${safeBaseUrl}/audio/speech`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${openAiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "tts-1",
            input: clean.slice(0, 4000),
            voice: detectedLanguage === "id" ? "nova" : "alloy",
            response_format: "mp3",
            speed: clampedSpeed,
          }),
          signal: AbortSignal.timeout(30_000),
        });
        if (response.ok) {
          const buffer = Buffer.from(await response.arrayBuffer());
          if (buffer.byteLength > 0) {
            return {
              ok: true,
              engine: "openai-tts-1",
              audioBase64: buffer.toString("base64"),
              mimeType: "audio/mpeg",
              spokenText: clean,
              detectedLanguage,
              voice: detectedLanguage === "id" ? "nova" : "alloy",
              error: null,
            };
          }
        } else {
          await response.body?.cancel().catch(() => {});
        }
      } catch {
        // Fall through
      }
    }

    return {
      ok: false,
      engine: "unavailable",
      audioBase64: null,
      mimeType: null,
      spokenText: clean,
      detectedLanguage,
      error: "TTS audio synthesis unavailable on this host.",
    };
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
      this.#db.getHostVaultSecretByQuery("groq", "api-key") ||
      null;
    const elevenKey =
      process.env.ELEVENLABS_API_KEY?.trim() ||
      this.#db.getProviderCredential("elevenlabs")?.apiKey ||
      this.#db.getHostVaultSecretByQuery("elevenlabs", "api-key") ||
      null;
    const openaiAcct = this.#db.pickAvailableAccount("openai");
    const openaiCred = this.#db.getProviderCredential("openai");
    const openaiKey =
      openaiAcct.apiKey ||
      openaiCred?.apiKey ||
      process.env.OPENAI_API_KEY?.trim() ||
      this.#db.getHostVaultSecretByQuery("openai", "api-key") ||
      null;
    const geminiAcct = this.#db.pickAvailableAccount("gemini");
    const geminiKey =
      geminiAcct.apiKey ||
      this.#db.getProviderCredential("gemini")?.apiKey ||
      this.#db.getProviderCredential("google")?.apiKey ||
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.GOOGLE_API_KEY?.trim() ||
      this.#db.getHostVaultSecretByQuery("gemini", "api-key") ||
      this.#db.getHostVaultSecretByQuery("google", "api-key") ||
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
      const whisperCliBin = resolveWhisperCli();
      const whisperServerBin = resolveWhisperServer();
      if (!whisperCliBin && !whisperServerBin) return null;
      const pcmDataOffset = parsePcm16kMonoWavDataOffset(audioBuffer);
      if (!ffmpegBin && pcmDataOffset === null) return null;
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
      const isWakeProbe = input.purpose === "wake";
      const effectiveLocalLang =
        language && language !== "auto" ? language : isWakeProbe ? settings.language || "en" : "auto";
      const localPrompt = input.prompt?.trim()
        ? input.prompt.trim()
        : isWakeProbe
          ? "Hai Sap, Hey Sap, Halo Sap, Oi Sap."
          : undefined;
      return decorateResult(
        await this.#transcribeLocalWhisper(
          ffmpegBin,
          whisperCliBin,
          modelPath,
          audioBuffer,
          input.mimeType,
          pcmDataOffset,
          effectiveLocalLang,
          localPrompt,
        ),
      );
    };

    if (selectedModel === "groq-whisper-large-v3-turbo") {
      let lastCloudError: string | null = null;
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
        lastCloudError = res.error ?? "Groq transcription failed";
      }
      const localFallback = await tryLocalWhisper("turbo");
      if (localFallback?.ok) {
        return {
          ...localFallback,
          usedFallback: true,
          fallbackReason: lastCloudError ?? "Groq API key not configured; fell back to local Whisper.",
        };
      }
      return {
        ok: false,
        transcript: "",
        engine: "groq-whisper",
        model: "whisper-large-v3-turbo",
        error:
          lastCloudError ??
          "Groq API key is not configured. Enter your Groq API key in Settings → Voice & Speech, or select the Local Whisper model.",
      };
    }

    if (selectedModel === "elevenlabs-scribe") {
      let lastCloudError: string | null = null;
      if (elevenKey) {
        const res = await this.#transcribeElevenLabsScribe(elevenKey, audioBuffer, input.mimeType, language);
        if (res.ok) return decorateResult(res);
        lastCloudError = res.error ?? "ElevenLabs Scribe transcription failed";
      }
      const localFallback = await tryLocalWhisper("turbo");
      if (localFallback?.ok) {
        return {
          ...localFallback,
          usedFallback: true,
          fallbackReason: lastCloudError ?? "ElevenLabs API key not configured; fell back to local Whisper.",
        };
      }
      return {
        ok: false,
        transcript: "",
        engine: "elevenlabs-scribe",
        model: ELEVENLABS_STT_MODEL,
        error:
          lastCloudError ??
          "ElevenLabs API key is not configured. Enter your ElevenLabs API key in Settings → Voice & Speech, or select the Local Whisper model.",
      };
    }

    if (selectedModel === "gemini-audio") {
      let lastCloudError: string | null = null;
      if (geminiKey) {
        const res = await this.#transcribeGeminiAudio(
          geminiKey,
          audioBuffer,
          input.mimeType,
          language,
          vocabularyPrompt,
        );
        if (res.ok) return decorateResult(res);
        lastCloudError = res.error ?? "Gemini audio transcription failed";
      }
      const localFallback = await tryLocalWhisper("turbo");
      if (localFallback?.ok) {
        return {
          ...localFallback,
          usedFallback: true,
          fallbackReason: lastCloudError ?? "Gemini API key not configured; fell back to local Whisper.",
        };
      }
      return {
        ok: false,
        transcript: "",
        engine: "gemini-audio",
        model: GEMINI_STT_MODEL_CANDIDATES[0],
        error:
          lastCloudError ??
          "Gemini API key is not configured. Enter your Gemini API key in Settings → Voice & Speech, or select the Local Whisper model.",
      };
    }

    if (selectedModel === "openai-whisper") {
      let lastCloudError: string | null = null;
      if (openaiKey) {
        try {
          const endpoint = await resolveOpenAiAudioEndpoint(openaiCred?.baseUrl);
          const isCustomEndpoint = Boolean(openaiCred?.baseUrl?.trim());
          let res = await this.#transcribeOpenAiCompat(
            endpoint,
            openaiKey,
            OPENAI_STT_MODEL,
            audioBuffer,
            input.mimeType,
            language,
            "openai-whisper",
            vocabularyPrompt,
          );
          if (!res.ok && isCustomEndpoint && /HTTP 40[04]/.test(res.error ?? "")) {
            res = await this.#transcribeOpenAiCompat(
              endpoint,
              openaiKey,
              "whisper-1",
              audioBuffer,
              input.mimeType,
              language,
              "openai-whisper",
              vocabularyPrompt,
            );
          }
          if (res.ok) return decorateResult(res);
          lastCloudError = res.error ?? "OpenAI transcription failed";
        } catch (err) {
          lastCloudError = err instanceof Error ? err.message : String(err);
        }
      }
      const localFallback = await tryLocalWhisper("turbo");
      if (localFallback?.ok) {
        return {
          ...localFallback,
          usedFallback: true,
          fallbackReason: lastCloudError ?? "OpenAI API key not configured; fell back to local Whisper.",
        };
      }
      return {
        ok: false,
        transcript: "",
        engine: "openai-whisper",
        model: OPENAI_STT_MODEL,
        error:
          lastCloudError ??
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

    const cloudErrors: string[] = [];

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
      cloudErrors.push(`Groq: ${res.error ?? "failed"}`);
    }

    if (openaiKey) {
      try {
        const endpoint = await resolveOpenAiAudioEndpoint(openaiCred?.baseUrl);
        const isCustomEndpoint = Boolean(openaiCred?.baseUrl?.trim());
        let res = await this.#transcribeOpenAiCompat(
          endpoint,
          openaiKey,
          OPENAI_STT_MODEL,
          audioBuffer,
          input.mimeType,
          language,
          "openai-whisper",
          vocabularyPrompt,
        );
        if (!res.ok && isCustomEndpoint && /HTTP 40[04]/.test(res.error ?? "")) {
          res = await this.#transcribeOpenAiCompat(
            endpoint,
            openaiKey,
            "whisper-1",
            audioBuffer,
            input.mimeType,
            language,
            "openai-whisper",
            vocabularyPrompt,
          );
        }
        if (res.ok) return decorateResult(res);
        cloudErrors.push(`OpenAI: ${res.error ?? "failed"}`);
      } catch (err) {
        cloudErrors.push(`OpenAI: ${err instanceof Error ? err.message : String(err)}`);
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
      cloudErrors.push(`Gemini: ${res.error ?? "failed"}`);
    }

    if (elevenKey) {
      const res = await this.#transcribeElevenLabsScribe(elevenKey, audioBuffer, input.mimeType, language);
      if (res.ok) return decorateResult(res);
      cloudErrors.push(`ElevenLabs: ${res.error ?? "failed"}`);
    }

    return {
      ok: false,
      transcript: "",
      engine: "unavailable",
      error:
        cloudErrors.length > 0
          ? `Local Whisper unavailable and cloud STT failed (${cloudErrors.join(" | ")})`
          : "No active transcription model configured. Add an OpenAI, Groq, Gemini, or ElevenLabs key in Providers/Vault or place a GGML .bin model in ~/.sapbot/models/whisper/.",
    };
  }

  #autoBootstrapWhisperModel(tier: "small" | "base" = "small"): Promise<string | null> {
    return this.whisperDownloads.get(tier, () => this.#downloadWhisperModel(tier));
  }
  async #downloadWhisperModel(tier: "small" | "base"): Promise<string | null> {
    try {
      const persistentBase =
        process.env.SAPBOT_DATA_DIR?.trim() ||
        (this.#db.path && this.#db.path !== ":memory:" ? path.dirname(this.#db.path) : "") ||
        path.join(os.homedir(), ".sapbot");
      const targetDir = path.join(persistentBase, "models", "whisper");
      const fileName = tier === "small" ? "ggml-small-q5_1.bin" : "ggml-base.bin";
      const targetFile = path.join(targetDir, fileName);
      if (existsSync(targetFile)) return targetFile;
      const { mkdir } = await import("node:fs/promises");
      await mkdir(targetDir, { recursive: true });
      const res = await fetch(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${fileName}`, {
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok || !res.body) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      const { createWriteStream } = await import("node:fs");
      const { rename, stat } = await import("node:fs/promises");
      const { Readable } = await import("node:stream");
      const { pipeline } = await import("node:stream/promises");
      const partFile = `${targetFile}.part-${Date.now()}`;
      try {
        await pipeline(
          Readable.fromWeb(res.body as unknown as import("node:stream/web").ReadableStream),
          createWriteStream(partFile, { mode: 0o600 }),
        );
        const st = await stat(partFile);
        if (st.size < 10 * 1024 * 1024) {
          await rm(partFile, { force: true }).catch(() => {});
          return null;
        }
        await rename(partFile, targetFile);
        return targetFile;
      } catch {
        await rm(partFile, { force: true }).catch(() => {});
        return null;
      }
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
    const envOverride = process.env.SAPBOT_GEMINI_STT_MODEL?.trim();
    const candidates = envOverride
      ? [envOverride, ...GEMINI_STT_MODEL_CANDIDATES.filter((m) => m !== envOverride)]
      : [...GEMINI_STT_MODEL_CANDIDATES];
    const cleanMime = (mimeType || "audio/webm").split(";")[0]?.trim() || "audio/webm";
    const langHint =
      language && language !== "auto"
        ? ` Transcribe accurately in language code "${language}".`
        : " Automatically detect the spoken language(s) and transcribe accurately verbatim as spoken.";
    const vocabHint = vocabularyPrompt ? ` Known vocabulary & names: ${vocabularyPrompt}` : "";
    const errors: string[] = [];

    for (const modelId of candidates) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            },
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
          errors.push(`${modelId}: HTTP ${response.status}`);
          if (response.status === 404 || response.status === 400) {
            continue;
          }
          return {
            ok: false,
            transcript: "",
            engine: "gemini-audio",
            model: modelId,
            error: `Gemini STT (${modelId}) HTTP ${response.status}`,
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
          model: modelId,
          error: null,
        };
      } catch (err) {
        return {
          ok: false,
          transcript: "",
          engine: "gemini-audio",
          model: modelId,
          error: `Gemini STT (${modelId}): ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    return {
      ok: false,
      transcript: "",
      engine: "gemini-audio",
      model: candidates[0],
      error: `Gemini STT failed across models (${errors.join(", ")})`,
    };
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
      form.append("model_id", ELEVENLABS_STT_MODEL);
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
          model: ELEVENLABS_STT_MODEL,
          error: `ElevenLabs STT (${ELEVENLABS_STT_MODEL}) HTTP ${response.status}: ${msg.slice(0, 200)}`,
        };
      }
      const data = (await response.json()) as { text?: string };
      return {
        ok: true,
        transcript: (data.text ?? "").trim(),
        engine: "elevenlabs-scribe",
        model: ELEVENLABS_STT_MODEL,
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
          model,
          error: `Transcription (${model}) HTTP ${response.status}`,
        };
      }
      const data = (await response.json()) as { text?: string };
      return {
        ok: true,
        transcript: (data.text ?? "").trim(),
        engine: engineName,
        model,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        transcript: "",
        engine: engineName,
        model,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async #ensureWhisperServer(modelPath: string): Promise<number | null> {
    if (this.disposed) return null;
    const whisperServerBin = resolveWhisperServer();
    if (!whisperServerBin) return null;

    if (
      this.whisperServerProc &&
      !this.whisperServerProc.killed &&
      this.whisperServerPort !== null &&
      this.whisperServerModelPath === modelPath
    ) {
      return this.whisperServerPort;
    }

    if (this.whisperServerStartPromise && this.whisperServerModelPath === modelPath) {
      return this.whisperServerStartPromise;
    }

    this.#stopWhisperServer();
    this.whisperServerModelPath = modelPath;

    let startPromise: Promise<number | null> | null = null;
    startPromise = (async (): Promise<number | null> => {
      try {
        const port = await findFreeLocalPort();
        if (this.disposed) return null;
        const proc = spawn(
          whisperServerBin,
          [
            "-m",
            modelPath,
            "--host",
            "127.0.0.1",
            "--port",
            String(port),
            "-mc",
            "0",
            "-sns",
            "-nt",
            "-nf",
            "-nth",
            "0.65",
            "-lpt",
            "-0.80",
            "-l",
            "auto",
          ],
          {
            stdio: ["ignore", "ignore", "ignore"],
          },
        );
        if (this.disposed) {
          try {
            proc.kill("SIGKILL");
          } catch {
            // Already exited
          }
          return null;
        }
        proc.unref();
        let exited = false;
        proc.once("exit", () => {
          exited = true;
          if (this.whisperServerProc === proc) {
            this.whisperServerProc = null;
            this.whisperServerPort = null;
            this.whisperServerStartPromise = null;
          }
        });
        this.whisperServerProc = proc;

        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline) {
          if (exited || this.disposed || this.whisperServerProc !== proc) {
            return null;
          }
          try {
            const probe = await fetch(`http://127.0.0.1:${port}/`, {
              method: "GET",
              signal: AbortSignal.timeout(500),
            });
            await probe.body?.cancel().catch(() => {});
            if (probe.status < 500) {
              this.whisperServerPort = port;
              return port;
            }
          } catch {
            // Still booting Metal context & loading model weights
          }
          await new Promise((r) => setTimeout(r, 120));
        }

        if (this.whisperServerProc === proc) {
          this.#stopWhisperServer();
        }
        return null;
      } catch {
        this.#stopWhisperServer();
        return null;
      } finally {
        if (startPromise && this.whisperServerStartPromise === startPromise) {
          this.whisperServerStartPromise = null;
        }
      }
    })();

    this.whisperServerStartPromise = startPromise;
    return startPromise;
  }

  async #transcribeViaWhisperServer(
    port: number,
    modelPath: string,
    wavBuffer: Buffer,
    language: string,
    vocabularyPrompt?: string,
  ): Promise<VoiceTranscribeResult> {
    let releaseQueue: () => void = () => {};
    const prevChain = this.whisperRequestChain;
    this.whisperRequestChain = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    await prevChain.catch(() => {});

    try {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(wavBuffer)], { type: "audio/wav" }), "audio.wav");
      form.append("language", language || "auto");
      form.append("response_format", "json");
      form.append("temperature", "0.0");
      if (vocabularyPrompt?.trim()) {
        form.append("prompt", vocabularyPrompt.trim());
      }
      const response = await fetch(`http://127.0.0.1:${port}/inference`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(45_000),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return {
          ok: false,
          transcript: "",
          engine: `whisper-server:${path.basename(modelPath)}`,
          error: `whisper-server HTTP ${response.status}`,
        };
      }
      const data = (await response.json()) as { text?: string };
      const cleanedText = (data.text ?? "")
        .replace(/\[BLANK_AUDIO\]/gi, "")
        .replace(/\(blank audio\)/gi, "")
        .trim();
      return {
        ok: true,
        transcript: cleanedText,
        engine: `whisper-server:${path.basename(modelPath)}`,
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        transcript: "",
        engine: `whisper-server:${path.basename(modelPath)}`,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      releaseQueue();
    }
  }

  async #transcribeLocalWhisper(
    ffmpegBin: string | null,
    whisperCliBin: string | null,
    modelPath: string,
    audioBuffer: Buffer,
    mimeType: string,
    pcmDataOffset: number | null,
    language: string,
    vocabularyPrompt?: string,
  ): Promise<VoiceTranscribeResult> {
    const effectiveLang = language || "auto";

    // Zero-disk, zero-ffmpeg fast path when renderer already sends 16kHz mono 16-bit PCM WAV
    if (pcmDataOffset !== null) {
      if (!hasModulatedSpeechEnergy(audioBuffer, pcmDataOffset)) {
        return {
          ok: true,
          transcript: "",
          engine: `whisper-server:${path.basename(modelPath)}`,
          error: null,
        };
      }
      const serverPort = await this.#ensureWhisperServer(modelPath);
      if (serverPort !== null) {
        const serverRes = await this.#transcribeViaWhisperServer(
          serverPort,
          modelPath,
          audioBuffer,
          effectiveLang,
          vocabularyPrompt,
        );
        if (serverRes.ok) {
          return serverRes;
        }
      }
      if (!whisperCliBin) {
        return {
          ok: false,
          transcript: "",
          engine: "whisper-server",
          error: "whisper-server inference failed and whisper-cli is unavailable.",
        };
      }
    }

    if (pcmDataOffset === null && !ffmpegBin) {
      return {
        ok: false,
        transcript: "",
        engine: "whisper-cli",
        error: "ffmpeg is required to transcode non-PCM audio.",
      };
    }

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
      let wavBytes: Buffer;
      if (pcmDataOffset !== null) {
        await writeFile(wavFile, audioBuffer);
        wavBytes = audioBuffer;
      } else {
        await writeFile(rawFile, audioBuffer);
        await this.audioPool.run(() =>
          execFileAsync(
            ffmpegBin as string,
            [
              "-y",
              "-i",
              rawFile,
              "-af",
              "highpass=f=85",
              "-ar",
              "16000",
              "-ac",
              "1",
              "-c:a",
              "pcm_s16le",
              wavFile,
            ],
            { timeout: 30_000, killSignal: "SIGKILL" },
          ),
        );
        wavBytes = await readFile(wavFile).catch(() => Buffer.alloc(0));
        if (wavBytes.byteLength > 44 && !hasModulatedSpeechEnergy(wavBytes, 44)) {
          return {
            ok: true,
            transcript: "",
            engine: `whisper-cli:${path.basename(modelPath)}`,
            error: null,
          };
        }
        const serverPort = await this.#ensureWhisperServer(modelPath);
        if (serverPort !== null && wavBytes.byteLength > 44) {
          const serverRes = await this.#transcribeViaWhisperServer(
            serverPort,
            modelPath,
            wavBytes,
            effectiveLang,
            vocabularyPrompt,
          );
          if (serverRes.ok) {
            return serverRes;
          }
        }
      }

      if (!whisperCliBin) {
        return {
          ok: false,
          transcript: "",
          engine: "whisper-cli",
          error: "whisper-cli binary not found.",
        };
      }

      const whisperArgs = [
        "-m",
        modelPath,
        "-f",
        wavFile,
        "-l",
        effectiveLang,
        "-mc",
        "0",
        "-sns",
        "-nt",
        "-nf",
        "-nth",
        "0.65",
        "-lpt",
        "-0.80",
        ...(vocabularyPrompt?.trim() ? ["--prompt", vocabularyPrompt.trim()] : []),
        "-otxt",
        "-ojf",
        "-of",
        outPrefix,
        "-np",
      ];
      await this.audioPool.run(() =>
        execFileAsync(whisperCliBin, whisperArgs, { timeout: 60_000, killSignal: "SIGKILL" }),
      );
      let rawText = "";
      const jsonRaw = await readFile(`${outPrefix}.json`, "utf8").catch(() => "");
      if (jsonRaw) {
        try {
          const parsed = JSON.parse(jsonRaw) as {
            transcription?: Array<{ text?: string }>;
          };
          if (Array.isArray(parsed.transcription)) {
            rawText = parsed.transcription
              .map((seg) => (seg.text ?? "").trim())
              .filter(Boolean)
              .join(" ");
          }
        } catch {
          // Fall back to .txt below
        }
      }
      if (!rawText) {
        rawText = await readFile(`${outPrefix}.txt`, "utf8").catch(() => "");
      }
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
