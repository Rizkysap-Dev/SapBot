import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/remote-desktop-session.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile Remote Desktop session isolation", () => {
  it("clears previous host state, H.264 GOP buffer, running apps, and PIN prompt when switching hosts", () => {
    const result = run("host-switch-state-reset");
    expect(result.onA.macDevice).toBe("Mac-A");
    expect(result.onA.gopLength).toBe(1);
    expect(result.onA.runningApps).toEqual(["MacAppA"]);
    expect(result.onA.adminPinPromptOpen).toBe(true);
    expect(result.onBPending).toMatchObject({
      macDevice: null,
      h264Meta: null,
      gopLength: 0,
      runningApps: [],
      activeWindowTitle: null,
      ackNote: null,
      errorText: null,
      adminPinPromptOpen: false,
      adminPinDraft: "",
    });
  });

  it("closes the previous host session using the originating host PIN rather than the new host PIN", () => {
    const result = run("host-switch-close-with-origin-pin");
    expect(result.closedSessions).toContainEqual({ host: "A", id: "sess-A-1", pin: "pin-A" });
  });

  it("does not save a stale host Admin PIN into the new host when session creation resolves late", () => {
    const result = run("host-switch-stale-create-pin");
    expect(result.pinSaves).toEqual([]);
    expect(result.closedSessions).toContainEqual({ host: "A", id: "sess-A-1", pin: "pin-A" });
  });

  it("does not clobber a new host session when an old disabled host finishes closing", () => {
    const result = run("host-switch-disabled-stale-close");
    expect(result.after.sessionId).toBe("sess-B-1");
    expect(result.after.loading).toBe(false);
  });

  it("keeps the latest display when display switch requests finish out of order", () => {
    const result = run("display-switch-out-of-order");
    expect(result.after.selectedDisplayId).toBe("disp-3");
    expect(result.socketUpdates).toEqual([{ host: "A", params: { displayId: "disp-3" } }]);
  });

  it("ignores a stale display switch error after a newer display switch succeeded", () => {
    const result = run("display-switch-stale-error");
    expect(result.after.selectedDisplayId).toBe("disp-3");
    expect(result.after.errorText).toBeNull();
    expect(result.after.adminPinPromptOpen).toBe(false);
  });

  it("does not update the new host socket when an old host display switch resolves late", () => {
    const result = run("display-switch-host-change");
    expect(result.socketUpdates.filter((u: { host: string }) => u.host === "B")).toEqual([]);
  });

  it("discards stale running apps and active window responses after switching hosts", () => {
    const result = run("apps-refresh-host-switch");
    expect(result.after.runningApps).toEqual([]);
    expect(result.after.activeWindowTitle).toBeNull();
  });

  it("discards stale running apps responses after switching remote targets", () => {
    const result = run("apps-refresh-target-switch");
    expect(result.after.runningApps).toEqual([]);
    expect(result.after.activeWindowTitle).toBeNull();
  });

  it("does not open an Admin PIN prompt or set an error on the new host from a stale input failure", () => {
    const result = run("input-stale-host-error");
    expect(result.after.adminPinPromptOpen).toBe(false);
    expect(result.after.errorText).toBeNull();
  });

  it("does not close the new host socket or overwrite its Mac Node status from a stale kill switch", () => {
    const result = run("killswitch-host-switch");
    expect(result.closesAfterResolve).toBe(result.closesBeforeResolve);
    expect(result.after.macDevice).toBe("Mac-B");
    expect(result.after.ackNote).toBeNull();
  });

  it("does not roll back the new host target when an old host target switch fails late", () => {
    const result = run("target-switch-rollback-host-change");
    expect(result.after.selectedTarget).toBe("host");
  });

  it("drops queued JPEG frames from a previous target before they flush over a new H.264 stream", () => {
    const result = run("stale-jpeg-frame-after-target-switch");
    expect(result.after.activeCodec).toBe("h264");
    expect(result.after.frameData).toBeNull();
  });

  it("does not tear down or reconnect the active session when UI strings change", () => {
    const result = run("language-change-no-reconnect");
    expect(result.countAfter).toBe(result.countBefore);
    expect(result.after.selectedDisplayId).toBe("disp-2");
  });

  it("connects, renders frames, switches display, and loads running apps normally", () => {
    const result = run("connect-ok");
    expect(result.after).toMatchObject({
      sessionId: "sess-A-1",
      selectedDisplayId: "disp-2",
      frameData: "FRAME_OK",
      runningApps: ["MacAppA"],
      activeWindowTitle: "Window A",
      streamState: "connected",
    });
  });

  it("closes the socket and remote session cleanly on unmount", () => {
    const result = run("unmount-cleanup-ok");
    expect(result.socketCloses).toEqual(["A"]);
    expect(result.closedSessions).toEqual([{ host: "A", id: "sess-A-1", pin: "pin-A" }]);
  });
});
