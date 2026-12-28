import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/pin-lock-admin-unlock.fixture.tsx");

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

describe("GlobalAdminUnlockModal, AppPinLockGate, and BiometricRemotePinButton isolation", () => {
  it("keeps the 403 wrong-PIN error visible in GlobalAdminUnlockModal after verification finishes", () => {
    const res = runScenario("modal-wrong-pin-preserves-error");
    expect(res.errorVisible).toBe(true);
    expect(res.resolveCalls).toBe(0);
    expect(res.saveBiometricCalls).toBe(0);
  });

  it("keeps the biometric cancellation message visible in GlobalAdminUnlockModal after Face ID cancels", () => {
    const res = runScenario("modal-biometric-cancel-preserves-error");
    expect(res.cancelErrorVisible).toBe(true);
    expect(res.resolveCalls).toBe(0);
  });

  it("rejects network and 500 errors from unlockAdminSession without saving PIN to Keychain or resolving", () => {
    const res = runScenario("modal-network-or-500-error-does-not-save-or-resolve");
    expect(res.networkSetSessionCalls).toBe(0);
    expect(res.networkSaveBiometricCalls).toBe(0);
    expect(res.networkResolveCalls).toBe(0);
    expect(res.networkErrorVisible).toBe(true);
    expect(res.server500ResolveCalls).toBe(0);
    expect(res.server500ErrorVisible).toBe(true);
  });

  it("prevents duplicate unlockAdminSession calls on rapid double taps in GlobalAdminUnlockModal", () => {
    const res = runScenario("modal-double-tap-submit");
    expect(res.unlockCalls).toBe(1);
    expect(res.resolveCalls).toBe(1);
  });

  it("aborts in-flight admin unlock when the challenge changes, the app locks, or the host switches", () => {
    const res = runScenario("modal-stale-challenge-lock-and-host-switch");
    expect(res.challengeSwitchResolveCalls).toBe(0);
    expect(res.challengeSwitchSaveBiometricCalls).toBe(0);
    expect(res.appLockResolveCalls).toBe(0);
    expect(res.hostSwitchHasStaleErrorOnB).toBe(false);
    expect(res.hostSwitchResolveCalls).toBe(0);
  });

  it("supports valid 200 PIN unlock with Keychain save and 404 legacy host fallback without Keychain save", () => {
    const res = runScenario("modal-active-happy-path-and-404-fallback");
    expect(res.validResolved).toEqual({ pin: "246810", sessionUnlocked: true });
    expect(res.validSavedBiometric).toBe("246810");
    expect(res.legacy404Resolved).toEqual({ pin: "135790", sessionUnlocked: false });
    expect(res.legacy404SavedBiometricCalls).toBe(0);
  });

  it("preserves an active external auth guard when a nested picker/biometric guard completes", () => {
    const res = runScenario("gate-picker-guard-preserves-external-auth-guard");
    expect(res.lockedAfterReturn).toBe(false);
  });

  it("preserves a longer outer external auth guard when an overlapping shorter guard finishes early", () => {
    const res = runScenario("gate-overlapping-external-auth-guards");
    expect(res.lockedAfterReturn).toBe(false);
  });

  it("prevents duplicate verifyAppPin calls on rapid double taps and during active biometric unlock", () => {
    const res = runScenario("gate-double-tap-unlock-and-biometric-race");
    expect(res.doubleTapVerifyCalls).toBe(1);
    expect(res.verifyCallsDuringBiometric).toBe(0);
  });

  it("ignores stale out-of-order AppState isAppPinEnabled results so they cannot re-lock or unlock", () => {
    const res = runScenario("gate-stale-appstate-cannot-unlock-or-relock");
    expect(res.lockedAfterStaleRelock).toBe(false);
    expect(res.lockedAfterStaleUnlock).toBe(true);
  });

  it("aborts an in-flight PIN unlock after lockNow and deduplicates recovery reset double taps", () => {
    const res = runScenario("gate-lock-now-aborts-inflight-unlock");
    expect(res.lockedAfterStalePinVerify).toBe(true);
    expect(res.disablePinCalls).toBe(1);
  });

  it("supports active PIN gate unlock flow and manual lockNow without auto-prompting biometrics", () => {
    const res = runScenario("gate-active-happy-path");
    expect(res.wrongPinErrorVisible).toBe(true);
    expect(res.unlockedAfterRightPin).toBe(true);
    expect(res.lockedAfterManualLockNow).toBe(true);
    expect(res.biometricPromptsAfterManualLock).toBe(0);
  });

  it("prevents duplicate biometric unlock prompts on rapid double taps in BiometricRemotePinButton", () => {
    const res = runScenario("bio-btn-double-tap");
    expect(res.unlockBiometricCalls).toBe(1);
    expect(res.onUnlockedCalls).toEqual(["246810"]);
  });

  it("clears stale errors and ignores stale biometric results after switching hosts in BiometricRemotePinButton", () => {
    const res = runScenario("bio-btn-host-switch-clears-error-and-ignores-stale");
    expect(res.errorVisibleOnHostA).toBe(true);
    expect(res.errorVisibleImmediatelyOnHostB).toBe(false);
    expect(res.hostBOnUnlockedCalls).toEqual([]);
    expect(res.hostBUnlockSessionCalls).toEqual([]);
    expect(res.errorVisibleAfterStaleResultOnHostB).toBe(false);
  });

  it("ignores a biometric result that resolves after BiometricRemotePinButton unmounts", () => {
    const res = runScenario("bio-btn-unmount-ignores-stale-unlock");
    expect(res.onUnlockedCalls).toEqual([]);
    expect(res.unlockSessionCalls).toEqual([]);
  });
});
