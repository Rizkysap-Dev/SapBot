import { extractSpokenForSpeech, type VoiceSpeakResult } from "@sapbot/contracts";
import type { SapBotDesktopApi } from "../../../shared/desktop-api.js";

export function encodeMonoWav16k(chunks: Float32Array[], sourceSampleRate: number): Blob {
  let totalLen = 0;
  for (const c of chunks) {
    totalLen += c.length;
  }
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const targetRate = 16_000;
  let pcmFloat: Float32Array;
  if (sourceSampleRate === targetRate || totalLen === 0) {
    pcmFloat = merged;
  } else {
    const ratio = sourceSampleRate / targetRate;
    const outLen = Math.max(1, Math.floor(totalLen / ratio));
    pcmFloat = new Float32Array(outLen);
    for (let i = 0; i < outLen; i += 1) {
      const srcIdx = i * ratio;
      const idx0 = Math.floor(srcIdx);
      const idx1 = Math.min(totalLen - 1, idx0 + 1);
      const frac = srcIdx - idx0;
      const s0 = merged[idx0] ?? 0;
      const s1 = merged[idx1] ?? 0;
      pcmFloat[i] = s0 + (s1 - s0) * frac;
    }
  }

  const dataByteLen = pcmFloat.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(buffer);

  const writeStr = (pos: number, str: string): void => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataByteLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // Subchunk1Size (PCM)
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, 1, true); // NumChannels = 1
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // ByteRate = SampleRate * 1 * 16/8
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeStr(36, "data");
  view.setUint32(40, dataByteLen, true);

  let writeOffset = 44;
  for (let i = 0; i < pcmFloat.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, pcmFloat[i] ?? 0));
    view.setInt16(writeOffset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    writeOffset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read audio blob."));
    reader.readAsDataURL(blob);
  });
}

export interface BandpassPcmCaptureHandle {
  sampleRate: number;
  analyser: AnalyserNode;
  stop: () => Promise<void>;
}

export async function createBandpassPcmCapture(options: {
  stream: MediaStream;
  onChunk: (chunk: Float32Array, rms: number, sampleRate: number) => void;
}): Promise<BandpassPcmCaptureHandle> {
  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor) {
    throw new Error("Web Audio API is unavailable in this runtime.");
  }

  const audioCtx = new AudioCtxCtor();
  if (audioCtx.state === "suspended") {
    await audioCtx.resume().catch(() => {});
  }

  const source = audioCtx.createMediaStreamSource(options.stream);

  const highpass = audioCtx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 85;
  highpass.Q.value = Math.SQRT1_2;

  const lowpass = audioCtx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 7000;
  lowpass.Q.value = Math.SQRT1_2;

  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;

  const silentSink = audioCtx.createGain();
  silentSink.gain.value = 0;

  source.connect(highpass);
  highpass.connect(lowpass);
  lowpass.connect(analyser);

  const handleSamples = (input: Float32Array): void => {
    let sumSq = 0;
    for (let i = 0; i < input.length; i += 1) {
      const s = input[i] ?? 0;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, input.length));
    options.onChunk(input, rms, audioCtx.sampleRate);
  };

  let workletNode: AudioWorkletNode | null = null;
  let scriptProcessor: ScriptProcessorNode | null = null;
  let stopped = false;

  if (typeof AudioWorkletNode !== "undefined" && audioCtx.audioWorklet) {
    try {
      await audioCtx.audioWorklet.addModule("./pcm-capture-worklet.js");
      if (stopped) {
        await audioCtx.close().catch(() => {});
        throw new Error("Capture stopped before worklet initialization finished.");
      }
      workletNode = new AudioWorkletNode(audioCtx, "sapbot-pcm-capture");
      workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (stopped || !(ev.data instanceof Float32Array)) return;
        handleSamples(ev.data);
      };
      lowpass.connect(workletNode);
      workletNode.connect(silentSink);
      silentSink.connect(audioCtx.destination);
    } catch {
      workletNode = null;
    }
  }

  if (!workletNode) {
    scriptProcessor = audioCtx.createScriptProcessor(4096, 1, 1);
    scriptProcessor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (stopped) return;
      const input = event.inputBuffer.getChannelData(0);
      if (input.length === 0) return;
      handleSamples(new Float32Array(input));
    };
    lowpass.connect(scriptProcessor);
    scriptProcessor.connect(silentSink);
    silentSink.connect(audioCtx.destination);
  }

  const stop = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    try {
      if (workletNode) {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
      }
      if (scriptProcessor) {
        scriptProcessor.onaudioprocess = null;
        scriptProcessor.disconnect();
      }
      analyser.disconnect();
      lowpass.disconnect();
      highpass.disconnect();
      source.disconnect();
      silentSink.disconnect();
    } catch {
      // Ignore disconnect errors during teardown
    }
    await audioCtx.close().catch(() => {});
  };

  return {
    sampleRate: audioCtx.sampleRate,
    analyser,
    stop,
  };
}

export async function speakWithSafeFallback(
  sapbot: SapBotDesktopApi,
  text: string,
  options?: { language?: "id" | "en"; speechSpeed?: number },
): Promise<VoiceSpeakResult> {
  const res = await sapbot.voiceSpeak(text);
  if (res.ok) {
    return res;
  }
  const msg = res.error ?? "";
  // Never bypass Mac speaker mute / 0% volume or cancelled speech via browser speechSynthesis
  if (
    res.engine === "macos-say" ||
    res.engine === "elevenlabs-flash-v2.5" ||
    /mute|0%|cancelled/i.test(msg)
  ) {
    return res;
  }

  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    const cleanSpoken = extractSpokenForSpeech(text);
    if (!cleanSpoken) {
      return {
        ok: false,
        engine: "browser-speech-synthesis",
        detectedLanguage: options?.language ?? "id",
        error: "Nothing to speak.",
      };
    }
    try {
      await sapbot.voiceSetClientSpeaking?.(true).catch(() => {});
      window.speechSynthesis.cancel();
      await new Promise<void>((resolve) => {
        const utter = new SpeechSynthesisUtterance(cleanSpoken);
        utter.lang = options?.language === "en" ? "en-US" : "id-ID";
        utter.rate = Math.max(0.75, Math.min(1.5, options?.speechSpeed ?? 1.0));
        utter.onend = () => resolve();
        utter.onerror = () => resolve();
        window.speechSynthesis.speak(utter);
      });
      return {
        ok: true,
        engine: "browser-speech-synthesis",
        requestedEngine: res.requestedEngine ?? res.engine,
        detectedLanguage: options?.language ?? "id",
        voice: "browser-speech-synthesis",
        usedFallback: true,
        fallbackReason: res.error ?? "Host TTS unavailable; fell back to browser speech synthesis.",
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        engine: "browser-speech-synthesis",
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      await sapbot.voiceSetClientSpeaking?.(false).catch(() => {});
    }
  }

  return res;
}
