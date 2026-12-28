import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/agent-hub.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile agent and channel refresh", () => {
  it("keeps a confirmed agent when another list request would fail", () => {
    const result = run("created-offline");
    expect(result.failed).toBe(false);
    expect(result.agents.map((a) => a.id)).toEqual(["item", "other", "new"]);
    expect(result.agentReads).toBe(1);
  });
  it("keeps a new channel selected after an older list arrives", () => {
    const result = run("create-channel");
    expect(result.selected).toBe("new");
    expect(result.channels.map((c) => c.id)).toEqual(["item", "other", "new"]);
  });
  it("does not overwrite an earlier socket echo with the creation response", () => {
    const result = run("echo");
    expect(result.before).toMatchObject([{ name: "edited", unreadCount: 3 }]);
    expect(result.channels.filter((c) => c.id === "new")).toMatchObject([{ name: "edited", unreadCount: 3 }]);
  });
  for (const list of ["agents", "channels"]) {
    it(`keeps live changes and loads unrelated ${list}`, () => {
      expect(run("upsert")[list].map((row) => row.name)).toEqual(["live", "other"]);
    });
    it(`does not resurrect deleted ${list} during the initial load`, () => {
      expect(run("delete")[list].map((row) => row.id)).toEqual(["other"]);
    });
  }
  for (const [scenario, count] of [
    ["unread", 7],
    ["read", 2],
  ] as const) {
    it(`applies the latest ${scenario} count to channels that were still loading`, () => {
      expect(run(scenario).channels[0]).toMatchObject({ name: "old", unreadCount: count });
    });
  }
  it("discards in-flight history when a selected channel is deleted", () => {
    const result = run("delete-history");
    expect(result.selected).toBeNull();
    expect(result.history).toBeUndefined();
  });
  it("still reports an authorization error for the latest request", () => {
    expect(run("current-auth").auth).toBe("Revoked");
  });
  it("ignores an older successful agent refresh", () => {
    expect(run("refresh").agents[0].name).toBe("latest");
  });
  it("ignores an older authorization error after a successful refresh", () => {
    expect(run("late-auth").auth).toBeNull();
  });
  it("still loads channels when the workflow request fails", () => {
    expect(run("workflow-error").channels).toHaveLength(2);
  });
  it("keeps the refresh indicator active until the latest reload completes", () => {
    const result = run("overlap");
    expect(result.stillRefreshing).toBe(true);
    expect(result.refreshing).toBe(false);
    expect(result.channels[0].name).toBe("latest");
  });
  it("reports a manual agent refresh failure while keeping successful channel results", () => {
    const result = run("manual-error");
    expect(result.sawError).toBe(true);
    expect(result.refreshing).toBe(false);
    expect(result.channels).toHaveLength(2);
  });
  it("ignores results from a previously selected host", () => {
    const result = run("switch");
    expect(result.agents[0].name).toBe("latest");
    expect(result.channels[0].name).toBe("latest");
  });
});
