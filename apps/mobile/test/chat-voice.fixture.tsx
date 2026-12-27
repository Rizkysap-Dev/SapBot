// Isolate Expo audio mocks from the other Mobile tests.
import { mock } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";

const scenario = Bun.argv.at(-1) ?? "";
const noop = () => {};
const ownerDocument = { nodeType: 9, addEventListener: noop };
Object.assign(globalThis, {
  window: { document: ownerDocument, HTMLIFrameElement: class {} },
  IS_REACT_ACT_ENVIRONMENT: true,
});
const root = createRoot({
  nodeType: 1,
  tagName: "DIV",
  ownerDocument,
  addEventListener: noop,
} as unknown as Element);

const isWeb = scenario.startsWith("web-") || scenario.startsWith("tts-web");
const platform = { OS: isWeb ? "web" : "ios" };

const permPending = Promise.withResolvers<{ granted: boolean }>();
const preparePending = Promise.withResolvers<void>();
const stopPending = Promise.withResolvers<void>();
const transcribePendingA = Promise.withResolvers<{ ok: boolean; transcript?: string; error?: string }>();
const synthPending = Promise.withResolvers<{
  ok: boolean;
  audioBase64?: string;
  mimeType?: string;
  detectedLanguage?: string;
}>();
const getUserMediaPending = Promise.withResolvers<void>();

const audioModes: boolean[] = [];
const deletedFiles: string[] = [];
const writtenFiles: string[] = [];
const transcriptions: Array<{ host: string; mime: string }> = [];
const transcripts: string[] = [];
const errors: Array<string | null> = [];
const voiceActivity: boolean[] = [];
let recordStarts = 0;
let recorderStops = 0;
let playerReplaces = 0;
let playerPlays = 0;
let playerPauses = 0;
let webTrackStops = 0;
let webRecorderStarts = 0;
let webRecorderStops = 0;
let webAudioPlays = 0;
let webAudioPauses = 0;
let speechCancelCount = 0;
let speechSpeakCount = 0;

const fakeNativeRecorder = {
  isRecording: false,
  uri: null as string | null,
  prepareToRecordAsync: async () => {
    if (scenario === "native-prepare-switch") {
      await preparePending.promise;
    }
  },
  record: () => {
    recordStarts += 1;
    fakeNativeRecorder.isRecording = true;
    fakeNativeRecorder.uri = `file:///cache/rec-${recordStarts}.m4a`;
  },
  stop: async () => {
    recorderStops += 1;
    if (scenario === "native-double-stop") {
      await stopPending.promise;
    }
    fakeNativeRecorder.isRecording = false;
  },
};

const fakeAudioPlayer = {
  replace: (_uri: string) => {
    playerReplaces += 1;
  },
  play: () => {
    playerPlays += 1;
  },
  pause: () => {
    playerPauses += 1;
  },
};

mock.module("react-native", () => ({
  Platform: platform,
  Alert: {},
  AppState: {
    addEventListener: () => ({ remove: noop }),
  },
}));

mock.module("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  requestRecordingPermissionsAsync: async () => {
    if (scenario === "native-permission-switch") {
      return permPending.promise;
    }
    return { granted: true };
  },
  setAudioModeAsync: async (opts: { allowsRecording: boolean }) => {
    audioModes.push(opts.allowsRecording);
  },
  useAudioPlayer: () => fakeAudioPlayer,
  useAudioPlayerStatus: () => ({ didJustFinish: false }),
  useAudioRecorder: () => fakeNativeRecorder,
}));

mock.module("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    uri: string;
    constructor(a: string, b?: string) {
      this.uri = b ? `${a}/${b}` : a;
    }
    arrayBuffer = async () => new Uint8Array([1, 2, 3, 4]).buffer;
    write = () => {
      writtenFiles.push(this.uri);
    };
    delete = () => {
      deletedFiles.push(this.uri);
    };
  },
}));

mock.module("@sapbot/contracts", () => ({
  extractSpokenForSpeech: (text: string) => text,
}));

if (isWeb) {
  const createStream = () => ({
    getTracks: () => [
      {
        stop: () => {
          webTrackStops += 1;
        },
      },
    ],
  });

  class FakeMediaRecorder {
    static isTypeSupported = () => true;
    state = "inactive";
    mimeType = "audio/webm";
    ondataavailable:
      | ((ev: { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } }) => void)
      | null = null;
    onstop: (() => void) | null = null;
    start() {
      webRecorderStarts += 1;
      this.state = "recording";
      if (scenario === "web-stuck-stop") {
        this.state = "inactive";
      }
    }
    stop() {
      webRecorderStops += 1;
      this.state = "inactive";
      this.ondataavailable?.({
        data: {
          size: 4,
          arrayBuffer: async () => new Uint8Array([9, 8, 7, 6]).buffer,
        },
      });
      this.onstop?.();
    }
  }

  class FakeAudio {
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    async play() {
      webAudioPlays += 1;
    }
    pause() {
      webAudioPauses += 1;
    }
  }

  Object.assign(globalThis, {
    navigator: {
      mediaDevices: {
        getUserMedia: async () => {
          if (scenario === "web-getusermedia-switch") {
            await getUserMediaPending.promise;
          }
          return createStream();
        },
      },
    },
    MediaRecorder: FakeMediaRecorder,
    Audio: FakeAudio,
    speechSynthesis: {
      cancel: () => {
        speechCancelCount += 1;
      },
      speak: () => {
        speechSpeakCount += 1;
      },
    },
    SpeechSynthesisUtterance: class {
      lang = "";
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    },
  });
}

function makeClient(host: string) {
  return {
    transcribeVoice: async (_b64: string, mime: string) => {
      transcriptions.push({ host, mime });
      if (
        scenario === "native-transcribe-switch" ||
        scenario === "native-transcribe-error-switch" ||
        scenario === "native-transcribe-overlap" ||
        scenario === "web-transcribe-switch"
      ) {
        if (host === "A") {
          const res = await transcribePendingA.promise;
          if (scenario === "native-transcribe-error-switch") {
            throw new Error("Transcribe failed on A");
          }
          return res;
        }
      }
      return { ok: true, transcript: host === "A" ? "hello from A" : "hello from B" };
    },
    synthesizeVoice: async (_text: string) => {
      if (scenario === "tts-native-switch" || scenario === "tts-web-switch") {
        return synthPending.promise;
      }
      return { ok: true, audioBase64: "AQID", mimeType: "audio/mp4" };
    },
  };
}

const clientA = makeClient("A");
const clientB = makeClient("B");

const { useChatVoice } = await import("../src/hooks/useChatVoice");
const mountedRef = { current: true };
let current!: ReturnType<typeof useChatVoice>;

function Capture({
  scopeKey,
  client,
}: {
  scopeKey: string | null;
  client: ReturnType<typeof makeClient> | null;
}) {
  current = useChatVoice({
    client: client as never,
    scopeKey,
    mountedRef,
    strings: {
      chatVoiceEmpty: "Empty",
      chatVoiceEmptyRetry: "Empty retry",
      chatTranscribeFailed: "Transcribe failed",
      chatMicPermDictation: "Mic perm",
      chatDictationStartFailed: "Start failed",
      chatWebRecordUnsupported: "Web unsupported",
      chatMicDenied: "Mic denied",
      chatTtsUnavailable: "TTS unavailable",
      chatSpeakFailed: "Speak failed",
    } as never,
    onTranscript: (text: string) => transcripts.push(`${scopeKey}:${text}`),
    onError: (msg: string | null) => {
      if (msg !== null) errors.push(`${scopeKey}:${msg}`);
    },
    onVoiceActivityChange: (busy: boolean) => voiceActivity.push(busy),
  });
  return null;
}

const render = (scopeKey: string | null, client: ReturnType<typeof makeClient> | null = clientA) =>
  act(async () => {
    root.render(<Capture scopeKey={scopeKey} client={client} />);
  });

const snapshot = () => ({
  dictating: current.dictating,
  transcribing: current.transcribingVoice,
  speaking: current.speakingMessageId,
});

const result: Record<string, unknown> = {};
await render("A", clientA);

if (scenario === "native-record-switch") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.during = snapshot();
  await render("B", clientA);
  result.after = snapshot();
} else if (scenario === "native-transcribe-switch" || scenario === "native-transcribe-error-switch") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  let stopPromise!: Promise<void>;
  await act(async () => {
    stopPromise = current.handleVoiceDictation();
  });
  result.during = snapshot();
  await render("B", clientA);
  result.switched = snapshot();
  await act(async () => {
    transcribePendingA.resolve({ ok: true, transcript: "from-A" });
    await stopPromise;
  });
  result.after = snapshot();
} else if (scenario === "native-transcribe-overlap") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  let stopPromise!: Promise<void>;
  await act(async () => {
    stopPromise = current.handleVoiceDictation();
  });
  await render("B", clientA);
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.beforeResolve = snapshot();
  await act(async () => {
    transcribePendingA.resolve({ ok: true, transcript: "from-A" });
    await stopPromise;
  });
  result.audioModesAfterResolve = [...audioModes];
  result.after = snapshot();
} else if (scenario === "native-permission-switch") {
  let startPromise!: Promise<void>;
  await act(async () => {
    startPromise = current.handleVoiceDictation();
  });
  await render("B", clientA);
  await act(async () => {
    permPending.resolve({ granted: true });
    await startPromise;
  });
  result.after = snapshot();
} else if (scenario === "native-prepare-switch") {
  let startPromise!: Promise<void>;
  await act(async () => {
    startPromise = current.handleVoiceDictation();
  });
  await render("B", clientA);
  await act(async () => {
    preparePending.resolve();
    await startPromise;
  });
  result.after = snapshot();
} else if (scenario === "native-double-stop") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  let p1!: Promise<void>;
  let p2!: Promise<void>;
  await act(async () => {
    p1 = current.handleVoiceDictation();
    p2 = current.handleVoiceDictation();
  });
  await act(async () => {
    stopPending.resolve();
    await Promise.all([p1, p2]);
  });
  result.after = snapshot();
} else if (scenario === "native-host-switch") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  await render("A", clientB);
  result.after = snapshot();
} else if (scenario === "native-unmount-cleanup") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  await act(async () => {
    root.unmount();
    mountedRef.current = false;
  });
  result.unmounted = true;
} else if (scenario === "web-record-switch") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.during = snapshot();
  await render("B", clientA);
  result.after = snapshot();
} else if (scenario === "web-getusermedia-switch") {
  let startPromise!: Promise<void>;
  await act(async () => {
    startPromise = current.handleVoiceDictation();
  });
  await render("B", clientA);
  await act(async () => {
    getUserMediaPending.resolve();
    await startPromise;
  });
  result.after = snapshot();
} else if (scenario === "web-transcribe-switch") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.during = snapshot();
  await render("B", clientA);
  result.switched = snapshot();
  await act(async () => {
    transcribePendingA.resolve({ ok: true, transcript: "from-A" });
    await Promise.resolve();
    await Promise.resolve();
  });
  result.after = snapshot();
} else if (scenario === "web-unmount-cleanup") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  await act(async () => {
    root.unmount();
    mountedRef.current = false;
  });
  result.unmounted = true;
} else if (scenario === "web-stuck-stop") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.during = snapshot();
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.after = snapshot();
} else if (scenario === "tts-native-switch") {
  let speakPromise!: Promise<void>;
  await act(async () => {
    speakPromise = current.handleSpeakMessage("m1", "hello");
  });
  result.during = snapshot();
  await render("B", clientA);
  result.switched = snapshot();
  await act(async () => {
    synthPending.resolve({ ok: true, audioBase64: "AQID", mimeType: "audio/mp4" });
    await speakPromise;
  });
  result.after = snapshot();
} else if (scenario === "tts-native-playing-switch") {
  await act(async () => {
    await current.handleSpeakMessage("m1", "hello");
  });
  result.during = snapshot();
  await render("B", clientA);
  result.after = snapshot();
} else if (scenario === "tts-web-switch") {
  let speakPromise!: Promise<void>;
  await act(async () => {
    speakPromise = current.handleSpeakMessage("m1", "hello");
  });
  await render("B", clientA);
  await act(async () => {
    synthPending.resolve({ ok: true, audioBase64: "AQID", mimeType: "audio/mp4" });
    await speakPromise;
  });
  result.after = snapshot();
} else if (scenario === "native-ok") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.during = snapshot();
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.after = snapshot();
} else if (scenario === "web-ok") {
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.during = snapshot();
  await act(async () => {
    await current.handleVoiceDictation();
  });
  result.after = snapshot();
} else if (scenario === "tts-native-ok") {
  await act(async () => {
    await current.handleSpeakMessage("m1", "hello");
  });
  result.during = snapshot();
  await act(async () => {
    await current.handleSpeakMessage("m1", "hello");
  });
  result.after = snapshot();
}

if (!result.unmounted) {
  await act(async () => {
    root.unmount();
    mountedRef.current = false;
  });
}

console.log(
  JSON.stringify({
    ...result,
    audioModes,
    deletedFiles,
    writtenFiles,
    transcriptions,
    transcripts,
    errors,
    voiceActivity,
    recordStarts,
    recorderStops,
    playerReplaces,
    playerPlays,
    playerPauses,
    webTrackStops,
    webRecorderStarts,
    webRecorderStops,
    webAudioPlays,
    webAudioPauses,
    speechCancelCount,
    speechSpeakCount,
    stillRecording: fakeNativeRecorder.isRecording,
  }),
);
