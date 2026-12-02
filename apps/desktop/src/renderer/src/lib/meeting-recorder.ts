import { blobToBase64, encodeMonoWav16k } from "./voice-audio.js";

export interface MeetingAudioRecordingResult {
  audioBase64: string;
  mimeType: "audio/wav";
  durationSeconds: number;
  audioSources: ("microphone" | "system")[];
}

export interface ActiveMeetingRecorderHandle {
  audioSources: ("microphone" | "system")[];
  stop: () => Promise<MeetingAudioRecordingResult>;
  cancel: () => Promise<void>;
}

/**
 * Starts capturing microphone audio mixed with optional system loopback audio
 * (`navigator.mediaDevices.getDisplayMedia` backed by Electron's `setDisplayMediaRequestHandler`)
 * and encodes a single 16kHz mono WAV payload on stop.
 */
export async function startMeetingAudioRecording(options?: {
  includeSystemAudio?: boolean;
}): Promise<ActiveMeetingRecorderHandle> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("Audio recording is unavailable in this environment.");
  }

  const micStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const audioSources: ("microphone" | "system")[] = ["microphone"];
  let displayStream: MediaStream | null = null;

  if (options?.includeSystemAudio !== false && navigator.mediaDevices.getDisplayMedia) {
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        audio: true,
        video: true,
      });
      // Immediately release video track so only system audio loopback remains active
      for (const vTrack of displayStream.getVideoTracks()) {
        vTrack.stop();
        displayStream.removeTrack(vTrack);
      }
      if (displayStream.getAudioTracks().length > 0) {
        audioSources.push("system");
      } else {
        displayStream = null;
      }
    } catch {
      displayStream = null;
    }
  }

  const audioCtx = new AudioContext();
  const mixDestination = audioCtx.createMediaStreamDestination();
  const micSource = audioCtx.createMediaStreamSource(micStream);
  micSource.connect(mixDestination);

  let sysSource: MediaStreamAudioSourceNode | null = null;
  if (displayStream && displayStream.getAudioTracks().length > 0) {
    sysSource = audioCtx.createMediaStreamSource(displayStream);
    sysSource.connect(mixDestination);
  }

  const recorderNode = audioCtx.createScriptProcessor(4096, 1, 1);
  const mixListenSource = audioCtx.createMediaStreamSource(mixDestination.stream);
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;

  const chunks: Float32Array[] = [];
  const startedAtMs = Date.now();
  let stopped = false;

  recorderNode.onaudioprocess = (event) => {
    if (stopped) return;
    const channel = event.inputBuffer.getChannelData(0);
    if (channel && channel.length > 0) {
      chunks.push(new Float32Array(channel));
    }
  };

  mixListenSource.connect(recorderNode);
  recorderNode.connect(silentGain);
  silentGain.connect(audioCtx.destination);

  const cleanupStreams = async (): Promise<void> => {
    stopped = true;
    try {
      recorderNode.disconnect();
      mixListenSource.disconnect();
      micSource.disconnect();
      sysSource?.disconnect();
      silentGain.disconnect();
    } catch {
      // Ignore disconnect races
    }
    for (const track of micStream.getTracks()) {
      track.stop();
    }
    if (displayStream) {
      for (const track of displayStream.getTracks()) {
        track.stop();
      }
    }
    try {
      await audioCtx.close();
    } catch {
      // Ignore close race
    }
  };

  return {
    audioSources,
    stop: async () => {
      const sampleRate = audioCtx.sampleRate || 48_000;
      const durationSeconds = Math.max(1, Math.round((Date.now() - startedAtMs) / 1000));
      await cleanupStreams();
      const wavBlob = encodeMonoWav16k(chunks, sampleRate);
      const audioBase64 = await blobToBase64(wavBlob);
      return {
        audioBase64,
        mimeType: "audio/wav",
        durationSeconds,
        audioSources,
      };
    },
    cancel: cleanupStreams,
  };
}
