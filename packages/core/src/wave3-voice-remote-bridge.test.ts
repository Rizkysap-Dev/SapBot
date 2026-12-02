import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createRemoteBridgeDesktopApi,
  type RemoteBridgeTransport,
} from "../../../apps/desktop/src/shared/remote-bridge-desktop-api.js";

function createVoiceTestTransport(options: {
  speechModel: "supertonic-local" | "elevenlabs-flash-v2.5";
  vpsSynthOk: boolean;
  localSpeakCalls: string[];
  remoteRequests: Array<{ method: string; path: string; body?: unknown }>;
}): RemoteBridgeTransport {
  const voiceFallback = {
    voiceSpeak: async (text: string) => {
      options.localSpeakCalls.push(text);
      return {
        ok: true,
        engine: "macos-say",
        detectedLanguage: "id" as const,
        voice: "Damayanti",
        error: null,
      };
    },
    voiceStopSpeaking: async () => ({ ok: true }),
    voiceTranscribe: async () => ({ ok: true, transcript: "" }),
    voiceGetStatus: async () => ({
      active: false,
      state: "idle" as const,
      listening: false,
      speaking: false,
      speakerMuted: false,
      speakerVolume: 60,
      wakeWordEnabled: false,
      assistantEnabled: true,
      liveVoiceMode: false,
      lastError: null,
    }),
    voiceSetClientSpeaking: async () => true,
    voiceHudToggle: async () => {},
    voiceHudShow: async () => {},
    voiceHudHide: async () => {},
    voiceHudSetListening: async () => {},
    voiceHudReportStandby: async () => {},
  };

  return {
    getAppInfo: async () => ({
      name: "SapBot",
      version: "0.2.5",
      platform: "darwin",
      arch: "arm64",
      isPackaged: false,
      userDataPath: "/tmp",
      workspaceRoot: "/tmp",
      dbPath: "/tmp/sapbot.db",
    }),
    getConnectionState: async () => ({
      activeProfile: null,
      activeUrl: "https://vps.example.com",
      descriptor: null,
    }),
    request: async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      options.remoteRequests.push({ method, path, body });
      if (method === "GET" && path === "/api/settings/personal") {
        return { settings: { speechModel: options.speechModel } } as T;
      }
      if (method === "POST" && path === "/api/voice/synthesize") {
        if (options.vpsSynthOk) {
          return {
            ok: true,
            engine: "elevenlabs-flash-v2.5",
            detectedLanguage: "id",
            voice: "elevenlabs",
            audioBase64: "AAAA",
            mimeType: "audio/mpeg",
          } as T;
        }
        return {
          ok: false,
          engine: "elevenlabs-flash-v2.5",
          detectedLanguage: "id",
          voice: "elevenlabs",
          error: "Missing ElevenLabs key",
        } as T;
      }
      return {} as T;
    },
    uploadLocalAttachments: async () => [],
    exportBundleFile: async () => ({ ok: false, filePath: null }),
    importBundleFile: async () => null,
    onStreamEvent: () => () => {},
    voiceFallback: voiceFallback as unknown as RemoteBridgeTransport["voiceFallback"],
  };
}

describe("Wave 3 Desktop-VPS voiceSplitBrain routing", () => {
  it("synthesizes on VPS first when speechModel is elevenlabs-flash-v2.5 without early macos-say bypass", async () => {
    const localSpeakCalls: string[] = [];
    const remoteRequests: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = createRemoteBridgeDesktopApi(
      createVoiceTestTransport({
        speechModel: "elevenlabs-flash-v2.5",
        vpsSynthOk: true,
        localSpeakCalls,
        remoteRequests,
      }),
    );

    const res = await api.voiceSpeak("Halo VPS");
    assert.equal(res.ok, true);
    assert.equal(res.engine, "elevenlabs-flash-v2.5");
    assert.deepEqual(localSpeakCalls, []);
    assert.equal(
      remoteRequests.some((r) => r.method === "POST" && r.path === "/api/voice/synthesize"),
      true,
    );
  });

  it("falls back to local macos-say when VPS ElevenLabs synthesis fails", async () => {
    const localSpeakCalls: string[] = [];
    const remoteRequests: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = createRemoteBridgeDesktopApi(
      createVoiceTestTransport({
        speechModel: "elevenlabs-flash-v2.5",
        vpsSynthOk: false,
        localSpeakCalls,
        remoteRequests,
      }),
    );

    const res = await api.voiceSpeak("Fallback Mac");
    assert.equal(res.ok, true);
    assert.equal(res.engine, "macos-say");
    assert.deepEqual(localSpeakCalls, ["Fallback Mac"]);
  });

  it("uses local macos-say first when speechModel is supertonic-local", async () => {
    const localSpeakCalls: string[] = [];
    const remoteRequests: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = createRemoteBridgeDesktopApi(
      createVoiceTestTransport({
        speechModel: "supertonic-local",
        vpsSynthOk: true,
        localSpeakCalls,
        remoteRequests,
      }),
    );

    const res = await api.voiceSpeak("Suara Lokal");
    assert.equal(res.ok, true);
    assert.equal(res.engine, "macos-say");
    assert.deepEqual(localSpeakCalls, ["Suara Lokal"]);
    assert.equal(
      remoteRequests.some((r) => r.path === "/api/voice/synthesize"),
      false,
    );
  });
});
