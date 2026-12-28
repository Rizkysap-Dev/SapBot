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
