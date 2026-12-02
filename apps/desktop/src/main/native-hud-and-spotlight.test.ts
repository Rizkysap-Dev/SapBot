import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeElectronAccelerator,
  resolveSpotlightPlacement,
  resolveStatusPillPlacement,
} from "./hud-placement.js";

describe("Desktop Quick Spotlight & Non-Focus Status Pill placement", () => {
  it("normalizes Spotlight & Voice accelerators cleanly across macOS and Windows labels", () => {
    assert.equal(
      normalizeElectronAccelerator("CommandOrControl+Shift+Space"),
      "CommandOrControl+Shift+Space",
    );
    assert.equal(normalizeElectronAccelerator("Option+Space"), "Alt+Space");
    assert.equal(normalizeElectronAccelerator("Cmd+Shift+K"), "Command+Shift+K");
    assert.equal(normalizeElectronAccelerator(""), "Alt+Space");
  });

  it("centers Quick Spotlight on active display workArea without clipping bottom", () => {
    const placement = resolveSpotlightPlacement(
      { x: 1600, y: 300 },
      () => ({
        workArea: { x: 1440, y: 25, width: 1440, height: 875 },
      }),
      () => ({
        workArea: { x: 0, y: 25, width: 1440, height: 875 },
      }),
      680,
      472,
    );
    assert.equal(placement.width, 680);
    assert.equal(placement.height, 472);
    assert.equal(placement.x, 1440 + Math.round((1440 - 680) / 2));
    assert.ok(placement.y >= 25 + 48);
    assert.ok(placement.y + placement.height <= 25 + 875);
  });

  it("anchors Non-Focus Status Pill top-center on primary workArea", () => {
    const pill = resolveStatusPillPlacement(
      () => ({
        workArea: { x: 0, y: 38, width: 1512, height: 944 },
      }),
      360,
      54,
    );
    assert.equal(pill.width, 360);
    assert.equal(pill.height, 54);
    assert.equal(pill.x, Math.round((1512 - 360) / 2));
    assert.equal(pill.y, 46);
  });
});
