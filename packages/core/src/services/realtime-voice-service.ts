import { randomUUID } from "node:crypto";

export type RealtimeVoiceSessionState = "listening" | "thinking" | "speaking" | "interrupted" | "closed";

export interface RealtimeVoiceSession {
  id: string;
  agentId: string;
  threadId: string | null;
  state: RealtimeVoiceSessionState;
  bargeInEnabled: boolean;
  vadThreshold: number;
  sampleRateHz: number;
  bargeInCount: number;
  turnCount: number;
  lastFirstByteMs: number | null;
  startedAt: string;
  lastActivityAt: string;
}

export interface StartRealtimeVoiceSessionInput {
  agentId: string;
  threadId?: string | null;
  bargeInEnabled?: boolean;
  vadThreshold?: number;
  sampleRateHz?: number;
}

const MAX_REALTIME_VOICE_SESSIONS = 32;
const IDLE_SESSION_TTL_MS = 15 * 60_000;
const MAX_PCM_BUFFER_BYTES = 10 * 1024 * 1024;

/**
 * Computes normalized RMS energy (0.0 – 1.0) from a 16-bit signed little-endian PCM buffer.
 * Used for sub-second client/server Voice Activity Detection (VAD) and barge-in interruption.
 */
export function computePcm16Rms(pcmBytes: Uint8Array): number {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  if (sampleCount <= 0) return 0;
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount * 2);
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = view.getInt16(i * 2, true) / 32768;
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / sampleCount);
}

/**
 * Wraps raw signed 16-bit little-endian mono PCM audio into a standard RIFF/WAVE base64 payload
 * compatible with Whisper/OpenAI/Groq/Gemini STT endpoints.
 */
export function encodePcm16ToWavBase64(pcmBytes: Uint8Array, sampleRateHz = 16_000): string {
  const dataSize = pcmBytes.byteLength;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8, 4, "ascii");
  header.write("fmt ", 12, 4, "ascii");
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRateHz, 24);
  header.writeUInt32LE(sampleRateHz * 2, 28); // Byte rate
  header.writeUInt16LE(2, 32); // Block align
  header.writeUInt16LE(16, 34); // Bits per sample
  header.write("data", 36, 4, "ascii");
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([
    header,
    Buffer.from(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength),
  ]).toString("base64");
}

/**
 * Splits a streaming assistant text buffer into ready-to-speak sentence chunks plus remaining tail,
 * enabling sub-second Time-To-First-Audio (TTFA) while the LLM is still streaming tokens.
 */
export function splitIncrementalSpeechSentences(buffer: string): {
  readySentences: string[];
  remainder: string;
} {
  const readySentences: string[] = [];
  let cursor = buffer;
  const sentenceRe = /^([\s\S]*?[.!?。\n]+)(?:\s+|$)/;
  while (cursor.length > 0) {
    const match = sentenceRe.exec(cursor);
    if (match?.[1]) {
      const sentence = match[1].trim();
      if (sentence.length >= 6) {
        readySentences.push(sentence);
      }
      cursor = cursor.slice(match[0].length);
      continue;
    }
    if (cursor.length >= 110) {
      const cutIdx = cursor.lastIndexOf(" ", 100);
      if (cutIdx >= 40) {
        readySentences.push(cursor.slice(0, cutIdx).trim());
        cursor = cursor.slice(cutIdx + 1);
        continue;
      }
    }
    break;
  }
  return { readySentences, remainder: cursor };
}

export interface RealtimeVoiceServiceDeps {
  stopSpeaking: () => void;
}

/**
 * Manages full-duplex Realtime Voice sessions with VAD-triggered Barge-In interruption,
 * PCM16 audio buffering, idle eviction, and sub-second incremental sentence TTS chunking.
 */
export class RealtimeVoiceService {
  readonly #deps: RealtimeVoiceServiceDeps;
  readonly #sessions = new Map<string, RealtimeVoiceSession>();
  readonly #turnAborts = new Map<string, AbortController>();
  readonly #pcmChunks = new Map<string, { chunks: Buffer[]; totalBytes: number }>();

  constructor(deps: RealtimeVoiceServiceDeps) {
    this.#deps = deps;
  }

  pruneIdleSessions(nowMs = Date.now(), idleTtlMs = IDLE_SESSION_TTL_MS): number {
    let pruned = 0;
    for (const [id, session] of this.#sessions.entries()) {
      const lastMs = Date.parse(session.lastActivityAt);
      if (Number.isFinite(lastMs) && nowMs - lastMs > idleTtlMs) {
        this.closeSession(id);
        pruned += 1;
      }
    }
    return pruned;
  }

  startSession(input: StartRealtimeVoiceSessionInput): RealtimeVoiceSession {
    this.pruneIdleSessions();
    if (this.#sessions.size >= MAX_REALTIME_VOICE_SESSIONS) {
      const oldest = Array.from(this.#sessions.values()).sort((a, b) =>
        a.lastActivityAt.localeCompare(b.lastActivityAt),
      )[0];
      if (oldest) {
        this.closeSession(oldest.id);
      }
    }
    const now = new Date().toISOString();
    const session: RealtimeVoiceSession = {
      id: randomUUID(),
      agentId: input.agentId,
      threadId: input.threadId ?? null,
      state: "listening",
      bargeInEnabled: input.bargeInEnabled ?? true,
      vadThreshold: Math.max(0.005, Math.min(0.5, input.vadThreshold ?? 0.035)),
      sampleRateHz: input.sampleRateHz ?? 16_000,
      bargeInCount: 0,
      turnCount: 0,
      lastFirstByteMs: null,
      startedAt: now,
      lastActivityAt: now,
    };
    this.#sessions.set(session.id, session);
    this.#pcmChunks.set(session.id, { chunks: [], totalBytes: 0 });
    return { ...session };
  }

  getSession(sessionId: string): RealtimeVoiceSession | null {
    const found = this.#sessions.get(sessionId);
    return found ? { ...found } : null;
  }

  listSessions(): RealtimeVoiceSession[] {
    this.pruneIdleSessions();
    return Array.from(this.#sessions.values())
      .filter((s) => s.state !== "closed")
      .map((s) => ({ ...s }));
  }

  setState(sessionId: string, state: RealtimeVoiceSessionState): RealtimeVoiceSession | null {
    const session = this.#sessions.get(sessionId);
    if (!session || session.state === "closed") return null;
    session.state = state;
    session.lastActivityAt = new Date().toISOString();
    return { ...session };
  }

  registerTurnAbortController(sessionId: string, controller: AbortController): void {
    this.#turnAborts.set(sessionId, controller);
  }

  recordTurnMetrics(sessionId: string, firstByteMs: number): void {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.turnCount += 1;
    session.lastFirstByteMs = Math.max(0, Math.round(firstByteMs));
    session.lastActivityAt = new Date().toISOString();
  }

  appendPcmChunk(sessionId: string, pcmBytes: Uint8Array): number {
    const bucket = this.#pcmChunks.get(sessionId);
    if (!bucket || pcmBytes.byteLength === 0) return 0;
    if (bucket.totalBytes + pcmBytes.byteLength > MAX_PCM_BUFFER_BYTES) {
      return bucket.totalBytes;
    }
    const copy = Buffer.from(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
    bucket.chunks.push(copy);
    bucket.totalBytes += copy.byteLength;
    return bucket.totalBytes;
  }

  clearAudioBuffer(sessionId: string): void {
    const bucket = this.#pcmChunks.get(sessionId);
    if (bucket) {
      bucket.chunks = [];
      bucket.totalBytes = 0;
    }
  }

  drainWavBase64(sessionId: string): { wavBase64: string; byteLength: number } | null {
    const session = this.#sessions.get(sessionId);
    const bucket = this.#pcmChunks.get(sessionId);
    if (!session || !bucket || bucket.totalBytes === 0) return null;
    const pcm = Buffer.concat(bucket.chunks, bucket.totalBytes);
    bucket.chunks = [];
    bucket.totalBytes = 0;
    return {
      wavBase64: encodePcm16ToWavBase64(pcm, session.sampleRateHz),
      byteLength: pcm.byteLength,
    };
  }

  /**
   * Evaluates an incoming PCM16 chunk against VAD threshold. If the assistant is currently
   * speaking/thinking and barge-in is enabled, immediately interrupts playback and aborts generation.
   */
  ingestAudioChunk(
    sessionId: string,
    pcmBytes: Uint8Array,
  ): { rms: number; speechDetected: boolean; bargedIn: boolean; session: RealtimeVoiceSession | null } {
    const session = this.#sessions.get(sessionId);
    if (!session || session.state === "closed") {
      return { rms: 0, speechDetected: false, bargedIn: false, session: null };
    }
    const rms = computePcm16Rms(pcmBytes);
    const speechDetected = rms >= session.vadThreshold;
    session.lastActivityAt = new Date().toISOString();

    if (
      speechDetected &&
      session.bargeInEnabled &&
      (session.state === "speaking" || session.state === "thinking")
    ) {
      const updated = this.triggerBargeIn(sessionId);
      this.appendPcmChunk(sessionId, pcmBytes);
      return { rms, speechDetected, bargedIn: true, session: updated };
    }

    if (session.state === "listening" || session.state === "interrupted") {
      this.appendPcmChunk(sessionId, pcmBytes);
    }

    return { rms, speechDetected, bargedIn: false, session: { ...session } };
  }

  /**
   * Immediately halts active TTS playback. When `cancelTurn` is true (default),
   * also aborts any in-flight agent turn; when false, mutes audio only so callers
   * can distinguish audio interruption from explicit task cancellation.
   */
  triggerBargeIn(sessionId: string, options?: { cancelTurn?: boolean }): RealtimeVoiceSession | null {
    const session = this.#sessions.get(sessionId);
    if (!session || session.state === "closed") return null;

    const cancelTurn = options?.cancelTurn !== false;
    this.#deps.stopSpeaking();
    if (cancelTurn) {
      const abortCtrl = this.#turnAborts.get(sessionId);
      if (abortCtrl) {
        try {
          abortCtrl.abort("barge_in");
        } catch {
          // ignore
        }
        this.#turnAborts.delete(sessionId);
      }
    }

    session.bargeInCount += 1;
    session.state = "interrupted";
    session.lastActivityAt = new Date().toISOString();
    return { ...session };
  }

  closeSession(sessionId: string): boolean {
    const session = this.#sessions.get(sessionId);
    if (!session) return false;
    const abortCtrl = this.#turnAborts.get(sessionId);
    if (abortCtrl) {
      try {
        abortCtrl.abort("session_closed");
      } catch {
        // ignore
      }
      this.#turnAborts.delete(sessionId);
    }
    session.state = "closed";
    session.lastActivityAt = new Date().toISOString();
    this.#pcmChunks.delete(sessionId);
    this.#sessions.delete(sessionId);
    return true;
  }

  closeAllSessions(): void {
    for (const id of Array.from(this.#sessions.keys())) {
      this.closeSession(id);
    }
  }
}
