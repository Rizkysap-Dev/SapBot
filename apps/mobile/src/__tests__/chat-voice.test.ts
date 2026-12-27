import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/chat-voice.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile chat voice isolation", () => {
  it("stops native recording and cleans up its temp file when switching conversations", () => {
    const result = run("native-record-switch");
    expect(result.during.dictating).toBe(true);
    expect(result.after).toMatchObject({ dictating: false, transcribing: false });
    expect(result.stillRecording).toBe(false);
    expect(result.recorderStops).toBe(1);
    expect(result.deletedFiles).toEqual(["file:///cache/rec-1.m4a"]);
    expect(result.audioModes.at(-1)).toBe(false);
    expect(result.transcriptions).toEqual([]);
  });

  it("discards a late native transcription after switching conversations", () => {
    const result = run("native-transcribe-switch");
    expect(result.switched).toMatchObject({ dictating: false, transcribing: false });
    expect(result.after).toMatchObject({ dictating: false, transcribing: false });
    expect(result.transcripts).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.deletedFiles).toEqual(["file:///cache/rec-1.m4a"]);
  });

  it("discards a late native transcription error after switching conversations", () => {
    const result = run("native-transcribe-error-switch");
    expect(result.errors).toEqual([]);
    expect(result.transcripts).toEqual([]);
  });

  it("does not let a cancelled transcription clobber a newer dictation session", () => {
    const result = run("native-transcribe-overlap");
    expect(result.beforeResolve.dictating).toBe(true);
    expect(result.after.dictating).toBe(true);
    expect(result.transcripts).toEqual([]);
    expect(result.audioModesAfterResolve.at(-1)).toBe(true);
    expect(result.audioModes.at(-1)).toBe(false);
  });

  it("aborts pending native permission prompts if the conversation changes", () => {
    const result = run("native-permission-switch");
    expect(result.recordStarts).toBe(0);
    expect(result.after.dictating).toBe(false);
    expect(result.audioModes).toEqual([]);
  });

  it("aborts pending native recorder preparation and restores audio mode on switch", () => {
    const result = run("native-prepare-switch");
    expect(result.recordStarts).toBe(0);
    expect(result.after.dictating).toBe(false);
    expect(result.audioModes.at(-1)).toBe(false);
  });

  it("prevents duplicate native stop and transcription calls on rapid double tap", () => {
    const result = run("native-double-stop");
    expect(result.recorderStops).toBe(1);
    expect(result.transcriptions).toHaveLength(1);
    expect(result.transcripts).toEqual(["A:hello from A"]);
  });

  it("stops native recording when the active host client changes even for the same scope", () => {
    const result = run("native-host-switch");
    expect(result.stillRecording).toBe(false);
    expect(result.after.dictating).toBe(false);
    expect(result.deletedFiles).toEqual(["file:///cache/rec-1.m4a"]);
    expect(result.transcriptions).toEqual([]);
  });

  it("cleans up native recording automatically on unmount without manual caller cleanup", () => {
    const result = run("native-unmount-cleanup");
    expect(result.stillRecording).toBe(false);
    expect(result.recorderStops).toBe(1);
    expect(result.deletedFiles).toEqual(["file:///cache/rec-1.m4a"]);
    expect(result.audioModes.at(-1)).toBe(false);
    expect(result.voiceActivity.at(-1)).toBe(false);
  });

  it("stops web recording and microphone tracks when switching conversations", () => {
    const result = run("web-record-switch");
    expect(result.during.dictating).toBe(true);
    expect(result.after).toMatchObject({ dictating: false, transcribing: false });
    expect(result.webRecorderStops).toBe(1);
    expect(result.webTrackStops).toBe(1);
    expect(result.transcriptions).toEqual([]);
  });

  it("stops acquired web microphone tracks if the conversation changed during getUserMedia", () => {
    const result = run("web-getusermedia-switch");
    expect(result.webRecorderStarts).toBe(0);
    expect(result.webTrackStops).toBe(1);
    expect(result.after.dictating).toBe(false);
  });

  it("discards a late web transcription after switching conversations", () => {
    const result = run("web-transcribe-switch");
    expect(result.switched).toMatchObject({ dictating: false, transcribing: false });
    expect(result.after).toMatchObject({ dictating: false, transcribing: false });
    expect(result.transcripts).toEqual([]);
  });

  it("cleans up web recording automatically on unmount without manual caller cleanup", () => {
    const result = run("web-unmount-cleanup");
    expect(result.webRecorderStops).toBe(1);
    expect(result.webTrackStops).toBe(1);
    expect(result.voiceActivity.at(-1)).toBe(false);
  });

  it("clears stuck web dictating state if the recorder is no longer active on stop", () => {
    const result = run("web-stuck-stop");
    expect(result.during.dictating).toBe(true);
    expect(result.after.dictating).toBe(false);
    expect(result.webTrackStops).toBe(1);
  });

  it("ignores a late native TTS synthesis response after switching conversations", () => {
    const result = run("tts-native-switch");
    expect(result.switched.speaking).toBeNull();
    expect(result.after.speaking).toBeNull();
    expect(result.writtenFiles).toEqual([]);
    expect(result.playerReplaces).toBe(0);
    expect(result.playerPlays).toBe(0);
  });

  it("pauses active native TTS playback and removes its cache file on conversation switch", () => {
    const result = run("tts-native-playing-switch");
    expect(result.during.speaking).toBe("m1");
    expect(result.after.speaking).toBeNull();
    expect(result.playerPauses).toBeGreaterThanOrEqual(1);
    expect(result.deletedFiles).toHaveLength(1);
  });

  it("ignores a late web TTS synthesis response after switching conversations", () => {
    const result = run("tts-web-switch");
    expect(result.after.speaking).toBeNull();
    expect(result.webAudioPlays).toBe(0);
    expect(result.speechSpeakCount).toBe(0);
    expect(result.speechCancelCount).toBeGreaterThanOrEqual(1);
  });

  it("completes a normal native dictation session and cleans up its temp file", () => {
    const result = run("native-ok");
    expect(result.during.dictating).toBe(true);
    expect(result.after).toMatchObject({ dictating: false, transcribing: false });
    expect(result.transcripts).toEqual(["A:hello from A"]);
    expect(result.deletedFiles).toEqual(["file:///cache/rec-1.m4a"]);
    expect(result.audioModes).toEqual([true, false]);
  });

  it("completes a normal web dictation session and stops microphone tracks", () => {
    const result = run("web-ok");
    expect(result.during.dictating).toBe(true);
    expect(result.after).toMatchObject({ dictating: false, transcribing: false });
    expect(result.transcripts).toEqual(["A:hello from A"]);
    expect(result.webTrackStops).toBe(1);
  });

  it("plays and toggles off native TTS cleanly for the active conversation", () => {
    const result = run("tts-native-ok");
    expect(result.during.speaking).toBe("m1");
    expect(result.after.speaking).toBeNull();
    expect(result.playerPlays).toBe(1);
    expect(result.deletedFiles).toHaveLength(1);
  });
});
