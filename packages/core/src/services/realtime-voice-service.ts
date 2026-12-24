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
 * Manages full-duplex Realtime Voice sessions with VAD-triggered Barge-In interruption
 * and sub-second incremental sentence TTS chunking.
 */
export class RealtimeVoiceService {
  readonly #deps: RealtimeVoiceServiceDeps;
  readonly #sessions = new Map<string, RealtimeVoiceSession>();
  readonly #turnAborts = new Map<string, AbortController>();

  constructor(deps: RealtimeVoiceServiceDeps) {
    this.#deps = deps;
  }

  startSession(input: StartRealtimeVoiceSessionInput): RealtimeVoiceSession {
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
    return { ...session };
  }

  getSession(sessionId: string): RealtimeVoiceSession | null {
    const found = this.#sessions.get(sessionId);
    return found ? { ...found } : null;
  }

  listSessions(): RealtimeVoiceSession[] {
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
      return { rms, speechDetected, bargedIn: true, session: updated };
    }

    return { rms, speechDetected, bargedIn: false, session: { ...session } };
  }

  /**
   * Immediately halts active TTS playback and aborts any in-flight voice turn for the session.
   */
  triggerBargeIn(sessionId: string): RealtimeVoiceSession | null {
    const session = this.#sessions.get(sessionId);
    if (!session || session.state === "closed") return null;

    this.#deps.stopSpeaking();
    const abortCtrl = this.#turnAborts.get(sessionId);
    if (abortCtrl) {
      try {
        abortCtrl.abort("barge_in");
      } catch {
        // ignore
      }
      this.#turnAborts.delete(sessionId);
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
    this.#sessions.delete(sessionId);
    return true;
  }
}
