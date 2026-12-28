import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/device-approval-voice-model.fixture.tsx");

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

describe("Mobile DeviceApprovalSection and VoiceModelSection isolation", () => {
  it("clears pending Admin PIN device actions immediately on host switch", () => {
    const res = runScenario("dev-host-switch-reset");
    expect(res.hasPinPromptOnA).toBe(true);
    expect(res.hasPinPromptOnB).toBe(false);
  });

  it("ignores stale listAuthDevices responses from a previous host", () => {
    const res = runScenario("dev-refresh-stale-host-switch");
    expect(res.deviceWritesOnB).toEqual([]);
    expect(res.policyWritesOnB).toEqual([]);
  });

  it("keeps the latest device list when refreshDevicesOnly calls resolve out of order", () => {
    const res = runScenario("dev-refresh-out-of-order");
    expect(res.finalDeviceNames).toEqual(["Fresh Device"]);
    expect(res.finalRequireApproval).toBe(false);
  });

  it("does not leak an old host Admin PIN or overwrite approval policy after host switch", () => {
    const res = runScenario("dev-policy-pin-leak-host-switch");
    expect(res.pinWritesOnB).toEqual([]);
    expect(res.policyWritesOnB).toEqual([]);
    expect(res.noticeWritesOnB).toEqual([]);
  });

  it("does not leak an old host Admin PIN or approve a matching device ID on the new host", () => {
    const res = runScenario("dev-approve-pin-leak-host-switch");
    expect(res.pinWritesOnB).toEqual([]);
    expect(res.hostBDeviceStatus).toBe("pending");
    expect(res.noticeWritesOnB).toEqual([]);
  });

  it("does not pop up an Admin PIN prompt on the new host from a stale device revoke 403 error", () => {
    const res = runScenario("dev-revoke-stale-403-host-switch");
    expect(res.hasPinPromptOnB).toBe(false);
    expect(res.noticeWritesOnB).toEqual([]);
  });

  it("prevents duplicate policy toggle, device approve, and device revoke calls on rapid double taps", () => {
    const res = runScenario("dev-double-tap-guards");
    expect(res.policyCallsOnA).toBe(1);
    expect(res.approveCallsOnA).toBe(1);
    expect(res.revokeCallsOnA).toBe(1);
  });

  it("supports refreshing, policy toggle with PIN retry, approving, and revoking devices on the active host", () => {
    const res = runScenario("dev-active-host-happy-path");
    expect(res.refreshed).toBe(true);
    expect(res.policyEnabledAfterPin).toBe(true);
    expect(res.deviceApproved).toBe(true);
    expect(res.deviceRevoked).toBe(true);
  });

  it("clears model search query and Admin PIN prompt immediately when switching hosts in BotStyleConfigSection", () => {
    const res = runScenario("bot-host-switch-reset");
    expect(res.hasPinPromptOnA).toBe(true);
    expect(res.hasPinPromptOnB).toBe(false);
    expect(res.modelQueryOnB).toBe("");
    expect(res.promptDraftOnB).toBe("Prompt B");
  });

  it("blocks duplicate live provider refreshes and ignores stale provider lists after host switch", () => {
    const res = runScenario("bot-refresh-providers-host-switch-and-double-tap");
    expect(res.listProvidersCallsOnA).toBe(1);
    expect(res.providerWritesOnB).toEqual([]);
    expect(res.noticeWritesOnB).toEqual([]);
  });

  it("does not leak an old host Admin PIN or trigger agent refresh on the new host when saving agent config", () => {
    const res = runScenario("bot-save-config-pin-leak-host-switch");
    expect(res.pinWritesOnB).toEqual([]);
    expect(res.refreshAgentCallsOnB).toBe(0);
    expect(res.noticeWritesOnB).toEqual([]);
  });

  it("blocks duplicate agent config saves and ignores stale 403 PIN prompts after switching agents", () => {
    const res = runScenario("bot-save-config-403-agent-switch-and-double-tap");
    expect(res.updateAgentCallsOnA).toBe(1);
    expect(res.hasPinPromptOnSecondAgent).toBe(false);
  });

  it("aborts bot shape agent update if the host changes while personal settings are still saving", () => {
    const res = runScenario("bot-shape-color-host-switch");
    expect(res.updateAgentCallsOnA).toBe(0);
    expect(res.refreshAgentCallsOnB).toBe(0);
    expect(res.noticeWritesOnB).toEqual([]);
  });

  it("ignores out-of-order and stale-host errors in VoiceHandsFreeSection", () => {
    const res = runScenario("voice-out-of-order-error-and-host-switch");
    expect(res.hasErrorAfterOutOfOrderSuccess).toBe(false);
    expect(res.hasErrorAfterHostSwitch).toBe(false);
  });

  it("supports live provider refresh, shape/color/config updates, and voice settings on the active host", () => {
    const res = runScenario("bot-and-voice-active-host-happy-path");
    expect(res.providersRefreshed).toBe(true);
    expect(res.shapeUpdated).toBe(true);
    expect(res.colorUpdated).toBe(true);
    expect(res.configSaved).toBe(true);
    expect(res.voicePatched).toBe(true);
    expect(res.wavePreviewActivated).toBe(true);
  });
});
