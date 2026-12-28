import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/chat-approvals.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  const state = JSON.parse(result.stdout.toString());
  expect(state.open).toBe(false);
  return state;
}

describe("Mobile chat approvals", () => {
  it("submits once per decision and retries once after confirmation", () => {
    const result = run("approve");
    expect(result.labels).toEqual(["first", "first", null]);
    expect(result.attempts).toEqual(["first", "first"]);
    expect(result.retries).toEqual(["first"]);
  });
  it("keeps a separate prompt for each pending decision", () => {
    const result = run("queue");
    expect(result.labels).toEqual(["first", "second", "second", null]);
    expect(result.retries).toEqual(["first", "second"]);
  });
  it("ignores an old PIN callback after the prompt advances", () => {
    const result = run("stale");
    expect(result.labels[1]).toBe("second");
    expect(result.retries).toEqual(["second"]);
  });
  it("removes a queued request without disturbing the active prompt", () => {
    const result = run("cancel-next");
    expect(result.labels[1]).toBeNull();
    expect(result.retries).toEqual(["first"]);
  });
  it("keeps ordinary session unlocks together and separate from chat decisions", () => {
    const result = run("ordinary");
    expect(result.beforeUnlock).toBe(0);
    expect(result.ordinary).toBe(2);
  });
  for (const [scenario, reason] of [
    ["remote", "another device resolves the request"],
    ["thread", "the conversation changes and returns"],
    ["host", "the host changes and returns"],
    ["cancel", "the owner dismisses the global prompt"],
  ]) {
    it(`drops the prompt without retrying when ${reason}`, () => {
      const result = run(scenario);
      expect(result.labels).toEqual(["first", null, null]);
      expect(result.attempts).toEqual(["first"]);
    });
  }
  it("ignores a late PIN challenge for an already resolved request", () => {
    const result = run("late");
    expect(result.labels).toEqual([null, null, null]);
    expect(result.attempts).toEqual(["first"]);
    expect(result.errors).toEqual([]);
  });
  it("checks cancellation again after unlock and before retrying", () => {
    const result = run("abort-retry");
    expect(result.attempts).toEqual(["first", "second"]);
    expect(result.retries).toEqual([]);
  });
  it("shows a host-only denial without asking for a PIN", () => {
    const result = run("denied");
    expect(result.labels).toEqual([null, null, null]);
    expect(result.errors).toEqual(["Host only"]);
  });
});

describe("Mobile checkpoint approvals", () => {
  it("preserves the reviewed tree and safety checkpoint on a single retry", () => {
    const result = run("restore");
    const path = "/api/checkpoints/redo/restore?expectedTree=reviewed";
    expect(result.previews).toBe(1);
    expect(result.confirmations).toBe(1);
    expect(result.attempts).toEqual([path, path]);
    expect(result.restored).toBe(1);
    expect(result.notices).toEqual(["chatCheckpointUndoSuccess"]);
  });
  it("does not reuse a PIN cleared while the native confirmation was open", () => {
    const result = run("restore-lock");
    expect(result.labels[0]).toBe("chatCheckpointRestorePinLabel");
    expect(result.attempts).toHaveLength(2);
  });
  it("does not open a confirmation for an obsolete preview", () => {
    expect(run("preview").confirmations).toBe(0);
  });
  it("ignores an old native confirmation after returning to the same thread", () => {
    const result = run("restore-stale");
    expect(result.confirmations).toBe(1);
    expect(result.attempts).toEqual([]);
  });
  it("withdraws a pending checkpoint PIN request on thread change", () => {
    const result = run("restore-switch");
    expect(result.labels[0]).toBe("chatCheckpointRestorePinLabel");
    expect(result.retries).toEqual([]);
    expect(result.errors).toEqual([]);
  });
  it("keeps a late restore response out of the current conversation", () => {
    const result = run("restore-late");
    expect(result.retries).toHaveLength(1);
    expect(result.restored).toBe(0);
    expect(result.notices).toEqual([]);
  });
});
