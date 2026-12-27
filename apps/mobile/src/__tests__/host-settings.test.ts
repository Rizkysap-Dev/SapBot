import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function runScenario(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/host-settings.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("mobile settings across host changes", () => {
  for (const delayed of ["metrics", "devices"]) {
    it(`ignores a late ${delayed} response from the previous host`, () => {
      expect(runScenario(delayed)).toMatchObject({
        host: "B",
        metrics: "B",
        devices: "B",
        usage: "B",
        estop: null,
      });
    });
  }
  it("does not display the previous device approval policy when the new host is offline", () => {
    expect(runScenario("offline")).toMatchObject({ host: "B", policy: null });
  });
  it("ignores callbacks from a previous session even after returning to the same host", () => {
    expect(runScenario("return")).toMatchObject({ host: "A", saved: [], hasSession: false });
  });
  it("keeps the newest reload on the same host", () => {
    expect(runScenario("reload")).toMatchObject({ host: "A", metrics: "2" });
  });
  it("counts only active socket connections and drops stale status events", () => {
    expect(runScenario("socket")).toMatchObject({ host: "B", epoch: 1, estop: null });
  });
  it("only saves routes tested for the current selection", () => {
    expect(runScenario("route")).toMatchObject({ host: "B", saved: ["B"] });
  });
  it("cancels an unpair when the user switches hosts during push cleanup", () => {
    expect(runScenario("unpair")).toMatchObject({ host: "B", removed: [], didRemove: false });
  });
  it("still removes the confirmed host when the selection stays active", () => {
    expect(runScenario("confirmed")).toMatchObject({ removed: ["A"], didRemove: true });
  });
});
