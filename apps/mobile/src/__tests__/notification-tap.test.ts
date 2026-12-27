import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function runScenario(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/notification-tap.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  const outcome = JSON.parse(result.stdout.toString());
  expect(outcome.whileLocked).toEqual({ reads: 0, routes: 0, prompt: false });
  expect(outcome.cleared).toBe(1);
  return outcome;
}

describe("mobile notification routing", () => {
  it("opens the inbox record's thread once after a locked cold start and duplicate listener event", () => {
    const result = runScenario("cold");
    expect(result.reads).toEqual(["A"]);
    expect(result.routes).toEqual([
      {
        pathname: "/chat/[agentId]",
        params: { agentId: "agent-A", threadId: "thread-A", notificationHost: expect.any(String) },
      },
    ]);
  });
  it("asks before switching and resolves the destination on the confirmed host", () => {
    const result = runScenario("switch");
    expect(result.beforeChoice).toEqual({ reads: 0, routes: 0, prompt: "Host B" });
    expect(result.switches).toEqual(["B"]);
    expect(result.reads).toEqual(["B"]);
    expect(result.routes[0].params.threadId).toBe("thread-B");
  });
  for (const name of ["cancel", "failed", "unknown", "ambiguous", "legacy-missing"]) {
    it(`never marks or opens a notification when the selection is ${name}`, () => {
      const result = runScenario(name);
      expect(result.reads).toEqual([]);
      expect(result.routes).toEqual([]);
    });
  }
  for (const name of ["legacy", "old-pairing"]) {
    it(`matches the ${name} case against the active inbox only`, () => {
      const result = runScenario(name);
      expect(result.reads).toEqual(["A"]);
      expect(result.switches).toEqual([]);
      expect(result.routes[0].params.threadId).toBe("thread-A");
    });
  }
  it("routes live channel taps to the channel even when the record also identifies an agent", () => {
    const result = runScenario("channel");
    expect(result.routes).toMatchObject([
      { pathname: "/agents", params: { tab: "channels", channelId: "channel-A" } },
    ]);
  });
  for (const name of ["missing", "mismatch", "late"]) {
    it(`ignores a ${name} response without falling back to the push payload`, () => {
      const result = runScenario(name);
      expect(result.reads).toEqual(["A"]);
      expect(result.routes).toEqual([]);
      expect(result.switches).toEqual([]);
    });
  }
});
