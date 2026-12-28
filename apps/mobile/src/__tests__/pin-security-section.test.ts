import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/pin-security-section.fixture.tsx");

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

describe("Mobile PinSecuritySection isolation and Global Turbo safety", () => {
  it("does not leak an old host Admin PIN or overwrite server settings when enabling Remote Desktop across host switches", () => {
    const res = runScenario("app-sec-rd-enable-pin-leak-host-switch");
    expect(res.serverSettingsWritesOnB).toEqual([]);
    expect(res.pinWritesOnB).toEqual([]);
    expect(res.policyNoticesOnB).toEqual([]);
  });

  it("does not roll back the new host server settings when disabling Remote Desktop on an old host fails", () => {
    const res = runScenario("app-sec-rd-disable-rollback-host-switch");
    expect(res.serverSettingsWritesOnB).toEqual([]);
    expect(res.policyNoticesOnB).toEqual([]);
  });

  it("resets the Remote Desktop PIN prompt and theme error banner immediately on host switch", () => {
    const res = runScenario("app-sec-rd-prompt-reset-host-switch");
    expect(res.hasRdPromptOnA).toBe(true);
    expect(res.hasRdPromptOnB).toBe(false);
    expect(res.hasThemeErrorOnB).toBe(false);
  });

  it("prevents duplicate App PIN saves on rapid double taps", () => {
    const res = runScenario("app-sec-pin-save-double-tap");
    expect(res.setAppPinCalls).toBe(1);
  });

  it("clears Remote Admin PIN secret drafts, prompts, and notices immediately on host switch", () => {
    const res = runScenario("host-sec-reset-secrets-on-switch");
    expect(res.remotePinOpenOnB).toBe(false);
    expect(res.rdApprovalPromptOpenOnB).toBe(false);
    expect(res.personalityPromptOpenOnB).toBe(false);
    expect(res.turboPromptOpenOnB).toBe(false);
    expect(res.currentPinAfterReopen).toBe("");
    expect(res.newPinAfterReopen).toBe("");
    expect(res.ownerPasswordAfterReopen).toBe("");
  });

  it("does not leak an old host Admin PIN or overwrite the new host biometric keychain when setAdminPin resolves after host switch", () => {
    const res = runScenario("host-sec-set-pin-biometric-leak-host-switch");
    expect(res.configuredWritesOnB).toEqual([]);
    expect(res.pinWritesOnB).toEqual([]);
    expect(res.biometricSaveCallsOnB).toEqual([]);
    expect(res.remotePinNoticesOnB).toEqual([]);
  });

  it("does not wipe the new host biometric keychain or session PIN when clearAdminPin resolves after host switch", () => {
    const res = runScenario("host-sec-clear-pin-biometric-wipe-host-switch");
    expect(res.biometricClearCallsOnB).toBe(0);
    expect(res.configuredWritesOnB).toEqual([]);
    expect(res.pinWritesOnB).toEqual([]);
    expect(res.remotePinNoticesOnB).toEqual([]);
  });

  it("prevents duplicate Remote Admin PIN saves on rapid double taps", () => {
    const res = runScenario("host-sec-set-pin-double-tap");
    expect(res.setAdminPinCallsOnA).toBe(1);
  });

  it("disables Global Turbo Mode instead of re-enabling it when confirming the inline Admin PIN prompt", () => {
    const res = runScenario("host-sec-turbo-disable-pin-prompt-bug");
    expect(res.turboPayloadsAfterPin).toEqual([{ globalTurboModeEnabled: false }]);
    expect(res.finalTurboEnabled).toBe(false);
  });

  it("ignores a stale Global Turbo confirmation dialog after switching hosts", () => {
    const res = runScenario("host-sec-turbo-confirm-stale-host-switch");
    expect(res.updateCallsOnA).toBe(0);
    expect(res.updateCallsOnB).toBe(0);
    expect(res.serverSettingsWritesOnB).toEqual([]);
  });

  it("prevents duplicate Global Turbo confirmation dialogs and updates on rapid double taps", () => {
    const res = runScenario("host-sec-turbo-double-tap");
    expect(res.confirmTurboCalls).toBe(1);
    expect(res.updateCallsOnA).toBe(1);
  });

  it("does not leak an old host Admin PIN or overwrite server settings when toggling Host Action Approval across host switches", () => {
    const res = runScenario("host-sec-rd-approval-pin-leak-host-switch");
    expect(res.serverSettingsWritesOnB).toEqual([]);
    expect(res.pinWritesOnB).toEqual([]);
    expect(res.policyNoticesOnB).toEqual([]);
  });

  it("does not leak an old host Admin PIN or overwrite server settings when saving Host Personality across host switches", () => {
    const res = runScenario("host-sec-personality-pin-leak-host-switch");
    expect(res.serverSettingsWritesOnB).toEqual([]);
    expect(res.pinWritesOnB).toEqual([]);
    expect(res.hasPersonalityNoticeOnB).toBe(false);
  });

  it("ignores stale Security Comfort policy updates across host switches and blocks rapid double taps", () => {
    const res = runScenario("host-sec-comfort-policy-host-switch-and-double-tap");
    expect(res.comfortCallsOnA).toBe(1);
    expect(res.serverSettingsWritesOnB).toEqual([]);
    expect(res.refreshUnlockCallsOnB).toBe(0);
    expect(res.hasComfortNoticeOnB).toBe(false);
  });

  it("supports Remote Desktop toggle, Remote Admin PIN set/clear, Host Action Approval, Comfort policy, Host Personality, and Global Turbo on the active host", () => {
    const res = runScenario("active-host-happy-path");
    expect(res.rdEnabled).toBe(true);
    expect(res.pinConfiguredAfterSet).toBe(true);
    expect(res.pinConfiguredAfterClear).toBe(false);
    expect(res.approvalDisabled).toBe(true);
    expect(res.comfortUpdated).toBe(true);
    expect(res.personalityUpdated).toBe(true);
    expect(res.turboEnabled).toBe(true);
    expect(res.turboDisabled).toBe(true);
  });
});
