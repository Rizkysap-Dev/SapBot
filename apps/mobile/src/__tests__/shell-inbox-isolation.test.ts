import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/shell-inbox-isolation.fixture.tsx");

function runScenario(name: string): Record<string, unknown> {
  const proc = Bun.spawnSync([process.execPath, fixturePath, name], {
    cwd: path.resolve(import.meta.dir, "../.."),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, NODE_ENV: "test" },
  });
  const stdout = proc.stdout.toString().trim();
  const stderr = proc.stderr.toString().trim();
  if (proc.exitCode !== 0) {
    throw new Error(
      `Scenario "${name}" failed (exit ${proc.exitCode}):\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
    );
  }
  const lastLine = stdout.split("\n").pop() ?? "";
  return JSON.parse(lastLine) as Record<string, unknown>;
}

describe("MobileShell (HorizonShell) and MobileInboxModal isolation", () => {
  it("hides the notification bell, unread badge, Voice HUD trigger, and Inbox modal when hideDock is set (e.g. App PIN lock screen)", () => {
    const res = runScenario("shell-hidedock-hides-bell-voice-and-inbox");
    expect(res.bellRendered).toBe(false);
    expect(res.voiceHudRendered).toBe(false);
    expect(res.inboxModalRendered).toBe(false);
  });

  it("closes the Inbox modal and clears Resume Bridge Admin PIN draft and error immediately on host switch", () => {
    const res = runScenario("shell-host-switch-closes-inbox-and-clears-resume-pin");
    expect(res.inboxVisibleOnHostB).toBe(false);
    expect(res.resumePinOnHostB).toBe("");
    expect(res.hostAErrorVisibleOnHostB).toBe(false);
  });

  it("prevents duplicate setBridgePaused calls on rapid double taps of Resume Bridge", () => {
    const res = runScenario("shell-resume-bridge-double-tap");
    expect(res.setBridgePausedCalls).toBe(1);
  });

  it("ignores stale Resume Bridge completion and rejection after switching hosts", () => {
    const res = runScenario("shell-resume-bridge-stale-host-switch");
    expect(res.hostBPinAfterStaleSuccess).toBe("host-b-pin");
    expect(res.hostBSetSessionPinCalls).toBe(0);
    expect(res.hostBRefreshAgentsCalls).toBe(0);
    expect(res.hostAErrorOnHostB).toBe(false);
  });

  it("prevents duplicate unpair calls on rapid double taps and ignores stale sign-out navigation after host switch", () => {
    const res = runScenario("shell-sign-out-double-tap-and-stale-nav");
    expect(res.doubleTapUnpairCalls).toBe(1);
    expect(res.staleRouterReplaceCalls).toBe(0);
  });

  it("renders Bell badge, Voice HUD trigger, opens Inbox, and resumes paused bridge cleanly on the active unlocked host", () => {
    const res = runScenario("shell-active-happy-path");
    expect(res.bellRendered).toBe(true);
    expect(res.voiceHudRendered).toBe(true);
    expect(res.inboxVisibleAfterBellTap).toBe(true);
    expect(res.resumeCompleted).toBe(true);
  });

  it("keeps the newest inbox summary when listNotifications responses finish out of order", () => {
    const res = runScenario("inbox-out-of-order-load-keeps-newest");
    expect(res.dndIsOn).toBe(true);
    expect(res.hasNewTitle).toBe(true);
    expect(res.hasOldTitle).toBe(false);
  });

  it("preserves in-progress Quiet Hours drafts when a DND toggle triggers an inbox reload", () => {
    const res = runScenario("inbox-load-preserves-quiet-hours-draft");
    expect(res.startHourAfterDndReload).toBe("20");
    expect(res.timezoneAfterDndReload).toBe("Asia/Jakarta");
  });

  it("aborts an in-flight inbox load and skips refreshUnreadNotifications after closing the modal", () => {
    const res = runScenario("inbox-unmount-aborts-load-and-refresh-unread");
    expect(res.refreshUnreadCalls).toBe(0);
  });

  it("catches DND and Quiet Hours preference save errors cleanly without unhandled rejections", () => {
    const res = runScenario("inbox-dnd-and-quiet-hours-error-handling");
    expect(res.unhandledRejections).toEqual([]);
    expect(res.dndErrorVisible).toBe(true);
    expect(res.quietHoursErrorVisible).toBe(true);
    expect(res.quietHoursStillOpenAfterError).toBe(true);
  });

  it("catches Mark All Read and Enable Push errors cleanly without unhandled rejections", () => {
    const res = runScenario("inbox-mark-all-read-and-enable-push-error-handling");
    expect(res.unhandledRejections).toEqual([]);
    expect(res.markAllErrorVisible).toBe(true);
    expect(res.pushErrorVisible).toBe(true);
  });

  it("prevents duplicate DND toggle and Mark All Read calls on rapid double taps", () => {
    const res = runScenario("inbox-double-tap-dnd-and-mark-all-read");
    expect(res.updatePrefsCalls).toBe(1);
    expect(res.markAllReadCalls).toBe(1);
  });

  it("prevents duplicate Retry All outbox flush and Enable Push calls on rapid double taps", () => {
    const res = runScenario("inbox-double-tap-retry-outbox-and-enable-push");
    expect(res.flushOutboxCalls).toBe(1);
    expect(res.registerPushCalls).toBe(1);
  });

  it("prevents duplicate outbox removal and duplicate notification taps on rapid double taps", () => {
    const res = runScenario("inbox-double-tap-remove-outbox-and-notification-row");
    expect(res.removeOutboxCalls).toBe(1);
    expect(res.markReadCalls).toBe(1);
    expect(res.closeCalls).toBe(1);
    expect(res.routerReplaceCalls).toBe(1);
  });

  it("truncates fractional Quiet Hours inputs to integers and preserves post-save reload errors", () => {
    const res = runScenario("inbox-save-quiet-hours-truncates-floats-and-preserves-load-error");
    expect(res.savedPayload).toEqual({
      dndEnabled: true,
      dndStartHour: 22,
      dndEndHour: 6,
      dndTimezone: "Asia/Jakarta",
      escalateApprovalMinutes: 15,
    });
    expect(res.loadErrorPreserved).toBe(true);
    expect(res.savedNoteOverwroteError).toBe(false);
  });

  it("supports loading notifications, toggling DND, saving Quiet Hours, retrying outbox, and opening a notification on the active host", () => {
    const res = runScenario("inbox-active-happy-path");
    expect(res.loadedNotificationVisible).toBe(true);
    expect(res.savedQuietHoursNoteVisible).toBe(true);
    expect(res.retriedOutboxIds).toEqual(["out-1"]);
    expect(res.navigatedRoute).toBe("/chat/agent-1");
    expect(res.closedOnTap).toBe(true);
  });
});
