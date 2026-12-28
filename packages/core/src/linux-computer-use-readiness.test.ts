import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { ComputerUseController, type ComputerUseStatusData } from "./index.js";

function makeErrno(message: string, code: string): NodeJS.ErrnoException {
  const err = new Error(message) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

function makeDisplayError(display: string): Error & { stderr: string } {
  const err = new Error(`Command failed: xdotool (DISPLAY=${display})`) as Error & { stderr: string };
  err.stderr = `Error: Can't open display: ${display}\nFailed creating new xdo instance`;
  return err;
}

describe("SB-014 & SB-018: Linux ComputerUseController readiness separation and display isolation", () => {
  it("separates disabled config from driver_missing and display_unavailable readiness states", async () => {
    const disabled = new ComputerUseController(false, "linux", async () => {
      throw new Error("Should not execute driver when disabled");
    });
    const disabledStatus = await disabled.execute({ action: "status" });
    assert.equal(disabledStatus.ok, true);
    assert.equal(disabledStatus.reason, "disabled");
    const disabledData = JSON.parse(disabledStatus.data ?? "{}") as ComputerUseStatusData;
    assert.equal(disabledData.enabled, false);
    assert.equal(disabledData.ready, false);
    assert.equal(disabledData.reason, "disabled");

    // Driver missing (ENOENT)
    const missingDriver = new ComputerUseController(
      true,
      "linux",
      async (file) => {
        throw makeErrno(`spawn ${file} ENOENT`, "ENOENT");
      },
      undefined,
      undefined,
      { linuxDisplay: ":9928" },
    );
    const mdStatus = await missingDriver.execute({ action: "status" });
    const mdData = JSON.parse(mdStatus.data ?? "{}") as ComputerUseStatusData;
    assert.equal(mdStatus.ok, true);
    assert.equal(mdData.enabled, true);
    assert.equal(mdData.ready, false);
    assert.equal(mdData.reason, "driver_missing");
    assert.equal(mdData.driverAvailable, false);
    assert.equal(mdData.displayAvailable, false);
    assert.ok(mdData.actionableMessage?.includes("xdotool"));

    const mdApps = await missingDriver.execute({ action: "list_apps" });
    assert.equal(mdApps.ok, false);
    assert.equal(mdApps.reason, "driver_missing");

    const mdClick = await missingDriver.execute({ action: "click", x: 10, y: 20 });
    assert.equal(mdClick.ok, false);
    assert.equal(mdClick.reason, "driver_missing");

    const mdShot = await missingDriver.execute({ action: "screenshot" });
    assert.equal(mdShot.ok, false);
    assert.equal(mdShot.reason, "driver_missing");

    // Driver installed, DISPLAY unavailable
    const noDisplay = new ComputerUseController(
      true,
      "linux",
      async () => {
        throw makeDisplayError(":9928");
      },
      undefined,
      undefined,
      { linuxDisplay: ":9928" },
    );
    const ndStatus = await noDisplay.execute({ action: "status" });
    const ndData = JSON.parse(ndStatus.data ?? "{}") as ComputerUseStatusData;
    assert.equal(ndStatus.ok, true);
    assert.equal(ndData.enabled, true);
    assert.equal(ndData.ready, false);
    assert.equal(ndData.reason, "display_unavailable");
    assert.equal(ndData.driverAvailable, true);
    assert.equal(ndData.displayAvailable, false);
    assert.equal(ndData.display, ":9928");
    assert.ok(ndData.actionableMessage?.includes("Xvfb"));

    const ndApps = await noDisplay.execute({ action: "list_apps" });
    assert.equal(ndApps.ok, false);
    assert.equal(ndApps.reason, "display_unavailable");

    const ndClick = await noDisplay.execute({ action: "click", x: 10, y: 20 });
    assert.equal(ndClick.ok, false);
    assert.equal(ndClick.reason, "display_unavailable");

    const ndShot = await noDisplay.execute({ action: "screenshot" });
    assert.equal(ndShot.ok, false);
    assert.equal(ndShot.reason, "display_unavailable");
  });

  it("reports ready=true on active Linux X11 with visible windows and handles zero-window displays accurately", async () => {
    // 1. Active X11 with windows
    const calls: string[] = [];
    const activeWithWindows = new ComputerUseController(
      true,
      "linux",
      async (file, args, opts) => {
        calls.push(`${file} ${args.join(" ")} [DISPLAY=${opts?.env?.DISPLAY ?? ""}]`);
        if (file === "xdotool" && args[0] === "getdisplaygeometry") {
          return { stdout: "1280 800\n", stderr: "" };
        }
        if (file === "xdotool" && args[0] === "getactivewindow") {
          return { stdout: "1001\n", stderr: "" };
        }
        if (file === "xdotool" && args[0] === "search") {
          return { stdout: "1001\n1002\n", stderr: "" };
        }
        if (file === "xdotool" && args[0] === "getwindowname") {
          return { stdout: args[1] === "1001" ? "Chromium\n" : "Terminal\n", stderr: "" };
        }
        return { stdout: "", stderr: "" };
      },
      undefined,
      undefined,
      { linuxDisplay: ":77" },
    );

    const status = await activeWithWindows.execute({ action: "status" });
    const statusData = JSON.parse(status.data ?? "{}") as ComputerUseStatusData;
    assert.equal(status.ok, true);
    assert.equal(statusData.enabled, true);
    assert.equal(statusData.ready, true);
    assert.equal(statusData.reason, "ready");
    assert.equal(statusData.display, ":77");

    const appsRes = await activeWithWindows.execute({ action: "list_apps" });
    assert.equal(appsRes.ok, true);
    assert.equal(appsRes.reason, "ready");
    const parsedApps = JSON.parse(appsRes.data ?? "[]") as Array<{ name: string; active: boolean }>;
    assert.deepEqual(
      parsedApps.map((a) => ({ name: a.name, active: a.active })),
      [
        { name: "Chromium", active: true },
        { name: "Terminal", active: false },
      ],
    );

    const clickRes = await activeWithWindows.execute({ action: "click", x: 100, y: 200 });
    assert.equal(clickRes.ok, true);
    assert.ok(calls.some((c) => c.includes("xdotool mousemove 100 200 click 1 [DISPLAY=:77]")));

    // 2. Active X11 display with 0 visible windows (real xdotool search exits code 1 with empty stderr)
    const zeroWindows = new ComputerUseController(
      true,
      "linux",
      async (file, args) => {
        if (file === "xdotool" && args[0] === "getdisplaygeometry") {
          return { stdout: "1280 800\n", stderr: "" };
        }
        if (file === "xdotool" && (args[0] === "getactivewindow" || args[0] === "search")) {
          const err = new Error("Command failed: xdotool") as Error & { code: number; stderr: string };
          err.code = 1;
          err.stderr = "";
          throw err;
        }
        return { stdout: "", stderr: "" };
      },
      undefined,
      undefined,
      { linuxDisplay: ":78" },
    );

    const zwStatus = await zeroWindows.execute({ action: "status" });
    assert.equal((JSON.parse(zwStatus.data ?? "{}") as ComputerUseStatusData).ready, true);

    const zwApps = await zeroWindows.execute({ action: "list_apps" });
    assert.equal(zwApps.ok, true);
    assert.equal(zwApps.reason, "ready");
    assert.equal(zwApps.data, "[]");
  });

  it("verifies isolated ephemeral Xvfb display on Linux when Xvfb and xdotool are installed without touching host DISPLAY", async () => {
    if (process.platform !== "linux") {
      return;
    }
    const hasXvfb = spawnSync("which", ["Xvfb"]).status === 0;
    const hasXdotool = spawnSync("which", ["xdotool"]).status === 0;
    if (!hasXvfb || !hasXdotool) {
      return;
    }

    // Pick a free private display number far away from :0 and :99 so no user desktop is touched
    let displayNum = 0;
    for (let candidate = 180; candidate < 240; candidate += 1) {
      if (!existsSync(`/tmp/.X11-unix/X${candidate}`) && !existsSync(`/tmp/.X${candidate}-lock`)) {
        displayNum = candidate;
        break;
      }
    }
    if (!displayNum) return;

    const display = `:${displayNum}`;
    const xvfb = spawn("Xvfb", [display, "-screen", "0", "800x600x24", "-nolisten", "tcp"], {
      stdio: "ignore",
    });

    try {
      const deadline = Date.now() + 5_000;
      while (!existsSync(`/tmp/.X11-unix/X${displayNum}`) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      if (!existsSync(`/tmp/.X11-unix/X${displayNum}`)) {
        return;
      }

      const cua = new ComputerUseController(true, "linux", undefined, undefined, undefined, {
        linuxDisplay: display,
      });
      try {
        const status = await cua.execute({ action: "status" });
        const data = JSON.parse(status.data ?? "{}") as ComputerUseStatusData;
        assert.equal(status.ok, true);
        assert.equal(data.enabled, true);
        assert.equal(data.ready, true);
        assert.equal(data.reason, "ready");
        assert.equal(data.display, display);

        const apps = await cua.execute({ action: "list_apps" });
        assert.equal(apps.ok, true);
        assert.equal(apps.reason, "ready");
        assert.equal(apps.data, "[]");
      } finally {
        cua.dispose();
      }
    } finally {
      xvfb.kill("SIGTERM");
    }
  });
});
