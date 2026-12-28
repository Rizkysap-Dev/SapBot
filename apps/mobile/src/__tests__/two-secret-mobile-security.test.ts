import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/two-secret-mobile-security.fixture.tsx");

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

describe("Mobile Unified 2-Secret Security UI & Compact Advanced Accordion", () => {
  it("renders 1 compact Security Status card with 1 single Face ID switch and keeps Advanced Security collapsed until expanded", () => {
    const res = runScenario("compact-status-and-single-biometric-switch");
    expect(res.hasStatusCard).toBe(true);
    expect(res.hasAdvancedAccordion).toBe(true);
    expect(res.hasHiddenOwnerFormWhileCollapsed).toBe(false);
    expect(res.collapsedInputs).toBe(0);
    expect(res.collapsedSwitches).toEqual(["Face ID"]);
    expect(res.expandedHasPinSection).toBe(true);
    expect(res.expandedHasOwnerPwSection).toBe(true);
    expect(res.expandedHasAppLockSection).toBe(true);
    // Only 1 unified Face ID switch exists — no duplicate App Lock vs Admin PIN biometric switches.
    expect(res.faceIdSwitchCount).toBe(1);
    expect(res.collapsedAfterHostSwitch).toBe(true);
  });

  it("enforces 6-digit numeric PINs with number-pad, supports Owner Password PIN reset, syncs App Lock, and updates Owner Password", () => {
    const res = runScenario("six-digit-pin-reset-and-app-lock-sync");
    expect(res.newPinKeyboardType).toBe("number-pad");
    expect(res.newPinMaxLength).toBe(6);
    expect(res.rejectedShortCount).toBe(0);
    expect(String(res.shortErrorNotice ?? "")).toMatch(/6 numeric digits/i);
    expect(res.setAdminPinPayloads).toEqual([
      { pin: "739201", currentPin: undefined, ownerPassword: "OwnerSecret!2026" },
    ]);
    expect(res.syncedAppLockPins).toEqual(["739201"]);
    expect(res.biometricSavedPins).toEqual(["739201"]);
    expect(res.changeOwnerPasswordPayloads).toEqual([
      { currentPassword: "OwnerSecret!2026", newPassword: "NewOwnerPass!2026" },
    ]);
  });
});
