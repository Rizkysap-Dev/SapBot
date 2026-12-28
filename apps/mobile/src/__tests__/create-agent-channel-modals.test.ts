import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/create-agent-channel-modals.fixture.tsx");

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

describe("CreateAgentModal and CreateChannelModal isolation", () => {
  it("resets CreateAgentModal drafts, errors, and ignores stale listProviders and getAdminPinStatus on host switch", () => {
    const res = runScenario("agent-host-switch-resets-drafts-and-stale-probes");
    expect(res.nameOnHostB).toBe("");
    expect(res.promptOnHostB).toBe("");
    expect(res.errorVisibleOnHostB).toBe(false);
    expect(res.hostBProvidersUpdatedCalls).toBe(0);
    expect(res.createDisabledAfterStalePinStatus).toBe(false);
  });

  it("prevents duplicate createAgent calls on rapid double taps", () => {
    const res = runScenario("agent-double-tap-create");
    expect(res.createAgentCalls).toBe(1);
  });

  it("prevents duplicate provider refreshes on rapid double taps and ignores stale refreshes after host switch", () => {
    const res = runScenario("agent-double-tap-refresh-and-stale-refresh");
    expect(res.manualRefreshCalls).toBe(1);
    expect(res.hostBProvidersUpdatedFromStale).toBe(0);
    expect(res.hostBHasErrorFromStaleRefresh).toBe(false);
  });

  it("ignores stale createAgent completions after switching hosts or closing the modal", () => {
    const res = runScenario("agent-stale-create-across-host-switch-and-close");
    expect(res.hostSwitchOnCreatedCalls).toBe(0);
    expect(res.hostSwitchOnCloseCalls).toBe(0);
    expect(res.hostSwitchSetPinCalls).toBe(0);
    expect(res.closeOnCreatedCalls).toBe(0);
    expect(res.closeOnCloseCalls).toBe(0);
  });

  it("does not wipe the new host session Admin PIN or show PIN prompt from a stale 403 createAgent rejection", () => {
    const res = runScenario("agent-stale-403-does-not-wipe-new-host-pin");
    expect(res.hostBSessionPinAfterStale403).toBe("2222");
    expect(res.hostBHasPinPrompt).toBe(false);
    expect(res.hostBHasError).toBe(false);
  });

  it("aborts stale Turbo confirmation after host switch and prevents duplicate Turbo dialogs on double tap", () => {
    const res = runScenario("agent-stale-turbo-confirm-aborted");
    expect(res.turboConfirmCallsOnDoubleTap).toBe(1);
    expect(res.hostBSubmittedPermissionMode).toBe("workspace-only");
  });

  it("ignores stale createAgent completion after CreateAgentModal unmounts", () => {
    const res = runScenario("agent-unmount-aborts-inflight-create");
    expect(res.onCreatedCalls).toBe(0);
    expect(res.onCloseCalls).toBe(0);
  });

  it("supports active agent creation with model search, Turbo confirmation, and Admin PIN", () => {
    const res = runScenario("agent-active-happy-path");
    expect(res.createdPayload).toMatchObject({
      name: "Builder Bot",
      role: "Engineer",
      permissionMode: "turbo",
      providerId: "openai",
      model: "gpt-5.4",
    });
    expect(res.onCreatedCalls).toBe(1);
    expect(res.onCloseCalls).toBe(1);
  });

  it("resets CreateChannelModal drafts, members, lead, switches, and errors immediately on host switch", () => {
    const res = runScenario("channel-host-switch-resets-drafts-and-members");
    expect(res.nameOnHostB).toBe("");
    expect(res.topicOnHostB).toBe("");
    expect(res.instructionsOnHostB).toBe("");
    expect(res.mirrorSwitchOnHostB).toBe(false);
    expect(res.pinPromptVisibleOnHostB).toBe(false);
    expect(res.submittedMemberIdsOnHostB).toEqual(["agent-b1", "agent-b2"]);
    expect(res.submittedOwnerIdOnHostB).toBe("agent-b1");
  });

  it("prevents duplicate createChannel calls on rapid double taps", () => {
    const res = runScenario("channel-double-tap-create");
    expect(res.createChannelCalls).toBe(1);
  });

  it("ignores stale createChannel completion after switching hosts", () => {
    const res = runScenario("channel-stale-create-across-host-switch");
    expect(res.onCreatedCalls).toBe(0);
    expect(res.onCloseCalls).toBe(0);
    expect(res.setPinCalls).toBe(0);
  });

  it("does not wipe the new host session Admin PIN or poison adminPinConfigured from a stale 403 createChannel rejection", () => {
    const res = runScenario("channel-stale-403-does-not-wipe-new-host-pin-or-poison-status");
    expect(res.hostBSessionPinAfterStale403).toBe("2222");
    expect(res.hostBHasPinPrompt).toBe(false);
    expect(res.hostBHasError).toBe(false);
    expect(res.hostBSubmitDisabled).toBe(false);
  });

  it("ignores stale createChannel completion after closing CreateChannelModal", () => {
    const res = runScenario("channel-close-aborts-inflight-create");
    expect(res.onCreatedCalls).toBe(0);
    expect(res.onCloseCalls).toBe(0);
  });

  it("ignores stale createChannel completion after unmounting CreateChannelModal", () => {
    const res = runScenario("channel-unmount-aborts-inflight-create");
    expect(res.onCreatedCalls).toBe(0);
    expect(res.onCloseCalls).toBe(0);
  });

  it("deduplicates channel member IDs on rapid double long-press and updates lead cleanly", () => {
    const res = runScenario("channel-long-press-deduplicates-member-and-sets-lead");
    expect(res.memberAgentIds).toEqual(["agent-a1", "agent-a2", "agent-a3"]);
    expect(res.ownerAgentId).toBe("agent-a3");
  });

  it("supports creating a channel on the active host with routing mode, browser policy, lead, and bridge mirroring", () => {
    const res = runScenario("channel-active-happy-path");
    expect(res.createdPayload).toMatchObject({
      name: "Release Room",
      topic: "Ship v2",
      instructions: "Be concise",
      routingMode: "round-table",
      browserPolicy: "restricted",
      keepMemoriesInChannel: false,
      mirrorToBridge: true,
    });
    expect(res.onCreatedCalls).toBe(1);
    expect(res.onCloseCalls).toBe(1);
  });
});

describe("Mobile creation confirmations", () => {
  for (const [kind, name] of [
    ["agent", "Builder"],
    ["channel", "Release"],
  ]) {
    const run = (mode: string) => runScenario(`creation:${kind}:${mode}`);
    it(`creates a permitted ${kind} without extra prompts`, () => {
      expect(run("plain")).toMatchObject({ labels: [], created: 1, closed: 1, before: 1 });
    });
    it(`names the ${kind} and keeps the retry on an equivalent refresh`, () => {
      expect(run("refresh")).toMatchObject({
        labels: [`Create ${kind} “${name}”`],
        aborted: [false],
        created: 1,
        closed: 1,
      });
    });
    it(`keeps the ${kind} draft after cancellation without an inline PIN field`, () => {
      expect(run("cancel")).toMatchObject({ hidden: true, inline: false, name, created: 0, closed: 0 });
    });
    it(`keeps ${kind} policy denials separate from PIN errors`, () => {
      expect(run("denied")).toMatchObject({ denied: true, labels: [], inline: false, pinWrites: 0 });
    });
    it(`retains the host-specific PIN setup message for ${kind}`, () => {
      expect(run("unset")).toMatchObject({ unset: true, labels: [], inline: false, created: 0 });
    });
    it(`does not restore an old session PIN after retrying ${kind}`, () => {
      expect(run("replace")).toMatchObject({
        attempts: [{ pin: "old" }, { pin: "valid" }],
        created: 1,
        pinWrites: 0,
      });
    });
    it(`does not restore a cleared PIN after ${kind} creation`, () => {
      expect(run("cleared")).toMatchObject({ pinWrites: 0, created: 1 });
    });
    it(`does not read an expired PIN from an older ${kind} button`, () => {
      expect(run("expire")).toMatchObject({ attempts: [{ pin: "" }, { pin: "valid" }] });
    });
    it(`consumes rapid taps on create ${kind} once`, () => {
      expect(run("double")).toMatchObject({ before: 1, created: 1, closed: 1 });
    });
    for (const event of ["host", "lock", "reopen", "unmount", "edit", "option", "gone", "close"]) {
      it(`cancels ${kind} confirmation on ${event}`, () => {
        const result = run(event);
        expect(result).toMatchObject({ aborted: [true], created: 0, closed: event === "close" ? 1 : 0 });
        expect(result.attempts).toHaveLength(1);
      });
    }
    it(`ignores a stale create ${kind} button after reopening`, () => {
      expect(run("stale")).toMatchObject({ attempts: [], created: 0, name: "New draft" });
    });
    it(`ignores a delayed ${kind} challenge from a previous host`, () => {
      expect(run("late")).toMatchObject({ attempts: [{ name }], labels: [], created: 0 });
    });
    it(`does not dismiss a revised ${kind} draft on a late response`, () => {
      expect(run("flight")).toMatchObject({ closed: 0, name: "Revised" });
    });
    it(`keeps the ${kind} form busy across edits until the submitted request settles`, () => {
      const result = run("resubmit");
      expect(result.attempts).toHaveLength(1);
      expect(result.closed).toBe(0);
    });
    it(`requires a created ${kind} before notifying the Hub`, () => {
      expect(run("invalid")).toMatchObject({ created: 0, closed: 0 });
    });
  }
  it("does not silently include a removed channel member", () => {
    expect(runScenario("creation:channel:removedBefore").attempts).toEqual([]);
  });
  it("applies two member toggles in one render and preserves empty channels", () => {
    expect(runScenario("creation:channel:members")).toMatchObject({
      attempts: [
        { memberAgentIds: [], ownerAgentId: null },
        { memberAgentIds: [], ownerAgentId: null },
      ],
    });
  });
  it("allows explicit removal of a missing member before creating a channel", () => {
    const body = { memberAgentIds: ["agent-a2"], ownerAgentId: "agent-a2" };
    expect(runScenario("creation:channel:recover")).toMatchObject({ attempts: [body, body], created: 1 });
  });
  it("requests a PIN before creating with a privileged provider", () => {
    expect(runScenario("creation:agent:custom")).toMatchObject({
      before: 0,
      created: 1,
      attempts: [{ providerId: "custom:local", pin: "valid" }],
    });
  });
  it("does not send Turbo settings if the host changes during confirmation", () => {
    expect(runScenario("creation:agent:turboSwitch")).toMatchObject({
      attempts: [],
      aborted: [true],
      created: 0,
    });
  });
  it("confirms Turbo before transmitting privileged settings", () => {
    expect(runScenario("creation:agent:turbo")).toMatchObject({
      before: 0,
      attempts: [{ permissionMode: "turbo", pin: "valid" }],
      labels: ["Create agent “Builder” · Turbo"],
      created: 1,
    });
  });
  it("does not transmit after cancelling the privileged prompt", () => {
    expect(runScenario("creation:agent:turboCancel")).toMatchObject({
      attempts: [],
      inline: false,
      created: 0,
      labels: ["Create agent “Builder” · Turbo"],
    });
  });
  it("does not repeat a direct confirmation after a rejected privileged PIN", () => {
    expect(runScenario("creation:agent:reject")).toMatchObject({
      attempts: [{ pin: "valid" }],
      labels: ["Create agent “Builder” · Turbo"],
      created: 0,
    });
  });
  it("retains the privileged creation guard when no PIN is configured", () => {
    expect(runScenario("creation:agent:unconfigured")).toMatchObject({
      attempts: [],
      labels: [],
      unset: true,
    });
  });
});
