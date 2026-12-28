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

describe("Mobile channel settings", () => {
  for (const [kind, method, label] of [
    ["save", "PATCH", "Save changes to “Alpha”"],
    ["delete", "DELETE", "Delete channel “Alpha”"],
  ]) {
    it(`confirms ${kind} once across an unread count refresh`, () => {
      expect(run(`${kind}-refresh`)).toMatchObject({
        labels: [label],
        methods: [method, method],
        aborted: [false],
        editorVisible: false,
        refreshes: 1,
        leftRoom: kind === "delete" ? 1 : 0,
      });
    });
    it(`allows ${kind} from the list without changing selection`, () => {
      expect(run(`${kind}-list`)).toMatchObject({
        labels: [label],
        editorVisible: false,
        refreshes: 1,
        leftRoom: 0,
      });
    });
    it(`does not prompt when the host permits ${kind}`, () => {
      expect(run(`${kind}-plain`)).toMatchObject({
        methods: [method],
        labels: [],
        refreshes: 1,
        editorVisible: false,
      });
    });
    it(`consumes double taps on ${kind} before rendering`, () => {
      expect(run(`${kind}-double`).methods).toEqual([method, method]);
    });
    it(`discards the old session PIN before ${kind}`, () => {
      expect(run(`${kind}-cached`).methods).toEqual([method, method]);
    });
    it(`returns to settings after cancelling ${kind} without a second PIN prompt`, () => {
      expect(run(`${kind}-cancel`)).toMatchObject({
        hiddenDuringPin: true,
        inlinePin: false,
        editorVisible: true,
        confirmVisible: false,
        methods: [method],
        refreshes: 0,
        editingName: kind === "save" ? "  Edited  " : "Alpha",
      });
    });
    it(`rejects stale ${kind} buttons after reopening`, () => {
      expect(run(`${kind}-stale`).methods).toEqual([]);
    });
    it(`blocks ${kind} when settings changed before the tap`, () => {
      expect(run(`${kind}-before`)).toMatchObject({ methods: [], conflict: true });
    });
    for (const event of ["switch", "host", "lock", "unmount", "members", "removed", "close", "revise"]) {
      it(`withdraws ${kind} on ${event}`, () => {
        const result = run(`${kind}-${event}`);
        expect(result).toMatchObject({ methods: [method], aborted: [true], refreshes: 0, leftRoom: 0 });
        if (event === "revise") expect(result.editingName).toBe("Revised");
        if (event === "close") expect(result.editingName).toBe("Reopened");
        if (event === "members") expect(result.conflict).toBe(true);
      });
    }
    it(`does not challenge a different host for a delayed ${kind} error`, () => {
      expect(run(`${kind}-late`)).toMatchObject({ labels: [], methods: [method] });
    });
    it(`ignores an in-flight ${kind} response after reopening`, () => {
      expect(run(`${kind}-flight`)).toMatchObject({
        editorVisible: true,
        editingName: "Reopened",
        refreshes: 0,
        leftRoom: 0,
      });
    });
    it(`keeps policy errors visible after ${kind}`, () => {
      expect(run(`${kind}-denied`)).toMatchObject({ denied: true, editorVisible: true, inlinePin: false });
    });
  }
  it("uses the original channel name in the delete warning and prevents a competing save", () => {
    expect(run("delete-race")).toMatchObject({ methods: ["DELETE", "DELETE"], named: true });
  });
  it("warns about linked integrations and routines before deletion", () => {
    expect(run("delete-plain").impact).toBe(true);
  });
  it("merges input events received before the next render", () => {
    expect(run("save-rapid").bodies[0]).toMatchObject({ name: "Second", status: "paused" });
  });
  it("ignores old input callbacks in a reopened editor", () => {
    expect(run("save-oldInput")).toMatchObject({ editingName: "Alpha", methods: [] });
  });
  it("does not reuse a save button from before app lock", () => {
    expect(run("save-prelock")).toMatchObject({ editingName: "  Edited  ", methods: [] });
  });
  it("withdraws a save on a remote browser policy change", () => {
    expect(run("save-policy")).toMatchObject({ methods: ["PATCH"], aborted: [true], conflict: true });
  });
  it("cancels the delete warning without closing or losing edits", () => {
    expect(run("delete-back")).toMatchObject({
      editingName: "Keep this draft",
      methods: [],
      editorVisible: true,
      confirmVisible: false,
    });
  });
  it("can explicitly remove an unavailable agent before resubmitting the draft", () => {
    const result = run("save-recover");
    expect(result).toMatchObject({ aborted: [true, false], refreshes: 1, editorVisible: false });
    expect(result.bodies.map((body: { memberAgentIds: string[] }) => body.memberAgentIds)).toEqual([
      ["lead", "guest"],
      ["lead"],
      ["lead"],
    ]);
  });
  it("disarms deletion on a draft edit", () => {
    expect(run("delete-disarm")).toMatchObject({ methods: [], confirmVisible: false });
  });
  it("does not navigate away if the channel was not deleted", () => {
    expect(run("delete-false")).toMatchObject({
      editorVisible: true,
      leftRoom: 0,
      refreshes: 0,
      confirmVisible: false,
    });
  });
  it("does not close on a save acknowledgement for another channel", () => {
    expect(run("save-wrongRoom")).toMatchObject({ editorVisible: true, refreshes: 0 });
  });
  it("shows the replacement lead and retries the same trimmed settings", () => {
    const body = { name: "Edited", memberAgentIds: ["guest"], ownerAgentId: "guest" };
    expect(run("save-lead")).toMatchObject({ displayedLead: "Writer · Lead", bodies: [body, body] });
  });
  it("requires at least one member", () => {
    expect(run("save-empty")).toMatchObject({ methods: [], editorVisible: true });
  });
  it("withdraws save if a newly selected member disappears", () => {
    expect(run("save-gone")).toMatchObject({ methods: ["PATCH"], aborted: [true] });
  });
  it("does not replay settings already received from the host", () => {
    expect(run("save-echo")).toMatchObject({ methods: ["PATCH"], aborted: [true], editorVisible: false });
  });
});
