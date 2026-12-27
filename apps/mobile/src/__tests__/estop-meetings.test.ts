import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/estop-meetings.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile EstopAndMeetingsSection isolation", () => {
  it("stops and summarizes recording when the 15-minute safety limit fires", () => {
    const result = run("max-duration-stops-and-summarizes");
    expect(result.recordStarts).toBe(1);
    expect(result.recorderStops).toBe(1);
    expect(result.summarizeCalls).toEqual([{ host: "A", kind: "audio", title: undefined }]);
    expect(result.deletedFiles).toEqual(["file:///cache/meeting-1.m4a"]);
    expect(result.after.texts).toContain("Generated A");
  });

  it("aborts recording startup if unmounted while waiting for microphone permission", () => {
    const result = run("unmount-during-permission");
    expect(result.recordStarts).toBe(0);
    expect(result.remainingLongTimers).toBe(0);
    expect(result.audioModes).toEqual([]);
  });

  it("aborts recording startup and restores audio mode if unmounted while preparing", () => {
    const result = run("unmount-during-prepare");
    expect(result.recordStarts).toBe(0);
    expect(result.remainingLongTimers).toBe(0);
    expect(result.audioModes.at(-1)).toBe(false);
  });

  it("prevents duplicate recording starts on rapid double taps", () => {
    const result = run("start-double-tap");
    expect(result.recordStarts).toBe(1);
    expect(result.totalLongTimersScheduled).toBe(1);
  });

  it("prevents duplicate stop and audio summarization calls on rapid double taps", () => {
    const result = run("stop-double-tap");
    expect(result.recorderStops).toBe(1);
    expect(result.summarizeCalls).toHaveLength(1);
  });

  it("stops recording, cleans up temp files and timers, and resets drafts when switching hosts", () => {
    const result = run("host-switch-recording-cleanup");
    expect(result.stillRecording).toBe(false);
    expect(result.recorderStops).toBe(1);
    expect(result.deletedFiles).toEqual(["file:///cache/meeting-1.m4a"]);
    expect(result.activeTimersAfterSwitch).toBe(0);
    expect(result.audioModes.at(-1)).toBe(false);
    expect(result.onBPending.titleInput).toBe("");
    expect(result.onBPending.texts).not.toContain("Note A");
  });

  it("ignores stale meeting notes lists after switching hosts", () => {
    const result = run("load-notes-host-switch");
    expect(result.after.texts).toContain("Note B");
    expect(result.after.texts).not.toContain("Note A");
  });

  it("discards a late audio summary result and preserves the new host title draft after switching hosts", () => {
    const result = run("summarize-audio-host-switch");
    expect(result.after.titleInput).toBe("Title B");
    expect(result.after.texts).not.toContain("Generated A");
  });

  it("prevents duplicate transcript summarization on rapid double taps", () => {
    const result = run("transcript-double-tap");
    expect(result.summarizeCalls).toHaveLength(1);
  });

  it("discards a late transcript summary and preserves the new host title draft after switching hosts", () => {
    const result = run("transcript-host-switch");
    expect(result.after.titleInput).toBe("Title B");
    expect(result.after.texts).not.toContain("Title A");
  });

  it("handles meeting note deletion failures cleanly without unhandled rejections", () => {
    const result = run("delete-note-error-handled");
    expect(result.unhandledError).toBeNull();
    expect(result.after.texts).toContain("Delete note failed");
  });

  it("does not delete a matching note ID from the new host when an old host delete finishes", () => {
    const result = run("delete-note-host-switch");
    expect(result.after.texts).toContain("Note B");
  });

  it("prevents duplicate ESTOP engagement calls on rapid double taps", () => {
    const result = run("estop-double-tap-and-ok");
    expect(result.engageCalls).toHaveLength(1);
  });

  it("records, stops, summarizes, and displays a new meeting note normally", () => {
    const result = run("record-and-summarize-ok");
    expect(result.recordStarts).toBe(1);
    expect(result.recorderStops).toBe(1);
    expect(result.deletedFiles).toEqual(["file:///cache/meeting-1.m4a"]);
    expect(result.summarizeCalls).toEqual([{ host: "A", kind: "audio", title: "Weekly Sync" }]);
    expect(result.after.texts).toContain("Weekly Sync");
    expect(result.after.titleInput).toBe("");
  });
});
