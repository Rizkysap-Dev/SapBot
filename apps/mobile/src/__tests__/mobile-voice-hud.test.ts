import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/mobile-voice-hud.fixture.tsx");

function runScenario(name: string, platform: "ios" | "web" = "ios"): Record<string, unknown> {
  const proc = Bun.spawnSync([process.execPath, fixturePath, name, platform], {
    cwd: path.resolve(import.meta.dir, "../.."),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, NODE_ENV: "test" },
  });
  const stdout = proc.stdout.toString().trim();
  const stderr = proc.stderr.toString().trim();
  if (proc.exitCode !== 0) {
    throw new Error(
      `Scenario "${name}" (${platform}) failed (exit ${proc.exitCode}):\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
    );
  }
  const lastLine = stdout.split("\n").pop() ?? "";
  return JSON.parse(lastLine) as Record<string, unknown>;
}

describe("MobileVoiceHudModal recording, TTS, and cross-host isolation", () => {
  it("starts native command recording cleanly instead of self-aborting after stopSpeakingReply", () => {
    const res = runScenario("native-command-recording-actually-starts", "ios");
    expect(res.prepareCalls).toBe(1);
    expect(res.recordCalls).toBe(1);
    expect(res.statusWhileRecording).toBe("Listening...");
    expect(res.transcribeCalls).toBe(1);
    expect(res.sentCommands).toEqual(["check server status"]);
  });

  it("starts web command recording cleanly without immediately killing the microphone stream", () => {
    const res = runScenario("web-command-recording-actually-starts", "web");
    expect(res.webRecorderStartCalls).toBe(1);
    expect(res.tracksStoppedBeforeUserStop).toBe(0);
    expect(res.transcribeCalls).toBe(1);
    expect(res.sentCommands).toEqual(["deploy staging"]);
  });

  it("prevents duplicate native recordings on rapid double taps while permission is pending", () => {
    const res = runScenario("native-recording-double-tap-guard", "ios");
    expect(res.permissionCalls).toBe(1);
    expect(res.prepareCalls).toBe(1);
    expect(res.recordCalls).toBe(1);
  });

  it("aborts command recording if the HUD closes while stopVoice is still in flight", () => {
    const res = runScenario("native-close-during-stop-voice-aborts-record", "ios");
    expect(res.permissionCalls).toBe(0);
    expect(res.recordCalls).toBe(0);
  });

  it("cancels the open auto-record timer when the HUD closes before 220ms", () => {
    const res = runScenario("open-auto-record-timer-cancelled-on-close", "ios");
    expect(res.permissionCalls).toBe(0);
    expect(res.recordCalls).toBe(0);
  });

  it("aborts voice command dispatch if the HUD closes while stopVoice is still in flight", () => {
    const res = runScenario("dispatch-abort-on-close-during-stop-voice", "ios");
    expect(res.sentCommands).toEqual([]);
  });

  it("prevents duplicate command dispatches on rapid double taps", () => {
    const res = runScenario("dispatch-double-tap-guard", "ios");
    expect(res.sentCommands).toEqual(["Run diagnostics"]);
  });

  it("closes the HUD, aborts recording, and clears drafts/transcripts immediately on host switch", () => {
    const res = runScenario("host-switch-resets-hud-and-stops-recording", "ios");
    expect(res.modalVisibleOnHostB).toBe(false);
    expect(res.recorderStoppedOnSwitch).toBe(true);
    expect(res.audioModeResetOnSwitch).toBe(true);
    expect(res.reopenedHasHostATranscript).toBe(false);
    expect(res.reopenedHasHostAAnswer).toBe(false);
    expect(res.reopenedQuickDraft).toBe("");
  });

  it("ignores stale standby toggle responses from a previous host", () => {
    const res = runScenario("standby-toggle-stale-host-switch", "ios");
    expect(res.standbyOnHostB).toBe(false);
  });

  it("ignores a stale synthesizeVoice reply and does not clear speaking state for a newer reply", () => {
    const res = runScenario("stale-tts-does-not-clear-newer-speaking-or-play", "ios");
    expect(res.playerPlayCalls).toBe(1);
    expect(res.stillSpeakingAfterStaleResolves).toBe(true);
  });

  it("ignores stale Web Audio onended callbacks after a newer reply begins speaking", () => {
    const res = runScenario("stale-web-audio-onended-ignored", "web");
    expect(res.stillSpeakingAfterOldEnded).toBe(true);
    expect(res.speakingAfterNewEnded).toBe(false);
  });

  it("ignores unrelated coordinator message.delta events when the HUD is closed or idle", () => {
    const res = runScenario("ws-delta-ignored-when-hud-closed-or-idle", "ios");
    expect(res.answerVisibleAfterUnrelatedDelta).toBe(false);
    expect(res.toolBadgeVisibleAfterUnrelatedDelta).toBe(false);
  });

  it("stops active recording, clears timers, and resets audio mode on unmount", () => {
    const res = runScenario("unmount-cleans-recording-and-timers", "ios");
    expect(res.recorderStoppedOnUnmount).toBe(true);
    expect(res.audioModeResetOnUnmount).toBe(true);
    expect(res.playerPausedOnUnmount).toBe(true);
    expect(res.pendingTimersAfterUnmount).toBe(0);
  });

  it("completes end-to-end voice streaming, spoken tag stripping, native TTS playback, and temp file cleanup", () => {
    const res = runScenario("active-host-streaming-and-tts-happy-path", "ios");
    expect(res.sentCommands).toEqual(["check logs"]);
    expect(res.displayedMarkdown).toBe("Detailed **markdown** report.");
    expect(res.hasToolBadge).toBe(true);
    expect(res.playerPlayCalls).toBe(1);
    expect(res.speakingWhilePlaying).toBe(true);
    expect(res.speakingAfterFinish).toBe(false);
    expect(res.tempReplyDeleted).toBe(true);
  });
});

describe("Voice HUD approvals", () => {
  it("shows only pending requests belonging to the current coordinator", () => {
    expect(runScenario("approval-refresh").visibleCards).toEqual(["first"]);
  });
  it("does not expose other agents' requests while the coordinator is missing", () => {
    expect(runScenario("approval-no-agent").visibleCards).toEqual([]);
  });
  it("retains the prompt and action label across an equivalent refresh", () => {
    const result = runScenario("approval-refresh");
    expect(result.label).toBe("Review task");
    expect(result.aborted).toEqual([false]);
  });
  it("ignores repeated taps while an approval is pending", () => {
    expect(runScenario("approval-double").aborted).toEqual([false]);
  });
  for (const event of ["lock", "unmount", "resolved", "switch"]) {
    it(`withdraws the prompt on ${event}`, () => {
      expect(runScenario(`approval-${event}`).aborted).toEqual([true]);
    });
  }
  for (const event of ["host", "close"]) {
    it(`ignores old callbacks but accepts a fresh approval after ${event}`, () => {
      expect(runScenario(`approval-${event}`).aborted).toEqual([true, false]);
    });
  }
  it("keeps current errors visible to the card", () => {
    expect(runScenario("approval-error").errors).toEqual(["Host only"]);
  });
  it("places the unlock dialog inside the full-screen HUD when open", () => {
    expect(runScenario("pin-timer")).toMatchObject({ outside: true, inside: true });
  });
  it("blocks auto-record and stale mic presses until unlock ends", () => {
    expect(runScenario("pin-timer")).toMatchObject({ during: 0, after: 0, resumed: 1 });
  });
  it("discards a late microphone grant even if unlock has finished", () => {
    expect(runScenario("pin-permission").after).toBe(0);
  });
  it("reports a failed send that was already in flight when the PIN opened", () => {
    expect(runScenario("pin-send-failure")).toMatchObject({
      sentCommands: ["Run diagnostics"],
      sendError: true,
      thinking: false,
    });
  });
  it("pauses standby capture during PIN entry and resumes it afterward", () => {
    expect(runScenario("pin-standby")).toMatchObject({ during: 0, resumed: 1 });
  });
  it("stops a standby slice already recording before PIN entry", () => {
    expect(runScenario("pin-standby-active")).toMatchObject({
      started: 1,
      stopped: 1,
      transcribeCalls: 0,
      discarded: true,
      resumed: 2,
    });
  });
  for (const platform of ["ios", "web"] as const) {
    it(`stops ${platform} recording without transcription during PIN entry`, () => {
      const result = runScenario("pin-recording", platform);
      if (platform === "ios") expect(result.discarded).toBe(true);
      expect(result).toMatchObject({
        started: 1,
        stopped: 1,
        transcribeCalls: 0,
      });
    });
    it(`discards a late ${platform} transcript after PIN entry`, () => {
      expect(runScenario("pin-transcribing", platform)).toMatchObject({
        transcribeCalls: 1,
        sentCommands: [],
      });
    });
  }
});
