import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(scenario: string) {
  const fixture = resolve(import.meta.dir, "../../test/channel-actions.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, scenario], { timeout: 10000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile channel room actions", () => {
  it("asks before deleting any history on Web", () => {
    const result = run("clear-webNo");
    expect(result.attempts).toEqual([]);
    expect(result.confirmations[0]).toContain("Alpha");
  });
  it("does not proceed if Web confirmation is unavailable", () => {
    expect(run("clear-webMissing")).toMatchObject({ attempts: [], confirmations: [] });
  });
  it("continues after explicit Web confirmation", () => {
    expect(run("clear-webYes")).toMatchObject({ success: true, refreshes: 1 });
  });
  it("ignores an old native alert after switching away and back", () => {
    expect(run("clear-alertSwitch").attempts).toEqual([]);
  });
  it("consumes cancellation even if the old confirm callback fires later", () => {
    expect(run("clear-decline").attempts).toEqual([]);
  });
  it("uses the current session after a native confirmation", () => {
    expect(run("clear-expire").attempts).toHaveLength(2);
  });
  it("displays one named confirmation for repeated taps", () => {
    const result = run("clear-double");
    expect(result.confirmations).toHaveLength(1);
    expect(result.confirmations[0]).toContain("Alpha");
    expect(result.attempts).toHaveLength(2);
  });
  it("does not report clearing when the host returned false", () => {
    expect(run("clear-false")).toMatchObject({ success: false, refreshes: 0 });
  });
  for (const [kind, label] of [
    ["compact", "Compact history for “Alpha”"],
    ["clear", "Clear history for “Alpha”"],
    ["invite", "Add Writer to “Alpha”"],
    ["stop", "Stop dispatch in “Alpha”"],
  ]) {
    it(`labels the ${kind} retry and keeps it across an equivalent refresh`, () => {
      expect(run(`${kind}-refresh`)).toMatchObject({ labels: [label], aborted: [false], success: true });
    });
    it(`withdraws ${kind} on room switch`, () => {
      const result = run(`${kind}-switch`);
      expect(result.aborted).toEqual([true]);
      expect(result.attempts).toHaveLength(1);
      expect(result.refreshes).toBe(0);
    });
    it(`keeps cancellation final for ${kind}`, () => {
      const result = run(`${kind}-cancel`);
      expect(result.attempts).toHaveLength(1);
      expect(result).toMatchObject({ localSheet: false, refreshes: 0, success: false });
    });
  }
  for (const event of ["host", "lock", "unmount", "stale", "late"]) {
    it(`ignores a stale compaction request on ${event}`, () => {
      const result = run(`compact-${event}`);
      expect(result.attempts).toHaveLength(1);
      expect(result.refreshes).toBe(0);
      if (event === "late") expect(result.labels).toEqual([]);
    });
  }
  it("prevents a late result from showing in a reopened room", () => {
    expect(run("compact-flight")).toMatchObject({ success: false, refreshes: 0 });
  });
  it("reads the current PIN on an older compact button", () => {
    expect(run("compact-cached").attempts).toHaveLength(2);
  });
  it("deduplicates compaction requests before a render", () => {
    expect(run("compact-double").attempts).toHaveLength(2);
  });
  it("keeps a policy denial visible", () => {
    expect(run("compact-denied")).toMatchObject({ denied: true, localSheet: false });
  });
  it("posts the intended membership exactly once on PIN retry", () => {
    const membership = { memberAgentIds: ["lead", "guest"] };
    expect(run("invite-double")).toMatchObject({ bodies: [membership, membership], refreshes: 1 });
  });
  for (const reason of ["members", "gone", "owner", "guestRename"]) {
    it(`skips an invitation after the target changes (${reason})`, () => {
      expect(run(`invite-${reason}`).attempts).toHaveLength(1);
    });
  }
  it("withdraws a confirmation when the channel name changes", () => {
    expect(run("clear-rename").aborted).toEqual([true]);
  });
  it("lets a reopened room start a new action while the previous prompt settles", () => {
    expect(run("compact-next")).toMatchObject({ aborted: [true, false], refreshes: 1, success: true });
  });
  it("does not report adding an agent absent from the returned membership", () => {
    expect(run("invite-unchanged")).toMatchObject({ success: false, refreshes: 0 });
  });
  it("rejects a compaction acknowledgement for a different room", () => {
    expect(run("compact-wrongRoom")).toMatchObject({ success: false, refreshes: 0 });
  });
  it("keeps stop available while the same dispatch progresses", () => {
    expect(run("stop-progress")).toMatchObject({ aborted: [false], success: true });
  });
  it("withdraws stop when the dispatch finishes", () => {
    expect(run("stop-finished").aborted).toEqual([true]);
  });
  it("stops normally without a PIN challenge", () => {
    expect(run("stop-plain")).toMatchObject({
      attempts: ["/api/channels/one/stop"],
      labels: [],
      success: true,
    });
  });
  it("does not retry stop against a replacement dispatch", () => {
    expect(run("stop-replaced").attempts).toHaveLength(1);
  });
  it("does not claim that a dispatch stopped when none did", () => {
    expect(run("stop-zero").success).toBe(false);
  });
});
