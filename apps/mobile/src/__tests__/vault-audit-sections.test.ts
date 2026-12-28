import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/vault-audit-sections.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile ProvidersVaultSection and AuditLogSection isolation", () => {
  it("clears previous host vault items, credentials, and secret drafts immediately on host switch", () => {
    const result = run("vault-host-switch-reset");
    expect(result.onA.texts).toContain("Secret A");
    expect(result.onA.apiKeyInput).toBe("sk-secret-A");
    expect(result.onBPending.texts).not.toContain("Secret A");
    expect(result.onBPending.apiKeyInput).toBe("");
    expect(result.onBPending.vaultLabelInput).toBe("");
    expect(result.onBPending.vaultSecretInput).toBe("");
  });

  it("ignores stale provider and vault list loads after switching hosts", () => {
    const result = run("vault-load-host-switch");
    expect(result.after.texts).toContain("Secret B");
    expect(result.after.texts).not.toContain("Secret A");
  });

  it("does not leak an old host Admin PIN or clear the new host draft when saving a key across host switches", () => {
    const result = run("vault-save-key-host-switch");
    expect(result.pinUpdates).toEqual([]);
    expect(result.after.apiKeyInput).toBe("key-B");
    expect(result.after.texts).toContain("Secret B");
    expect(result.after.texts).not.toContain("Secret A");
  });

  it("prevents duplicate provider API key saves on rapid double taps", () => {
    const result = run("vault-save-key-double-tap");
    expect(result.counts.saveKey).toBe(1);
  });

  it("prevents duplicate vault secret creations on rapid double taps", () => {
    const result = run("vault-add-secret-double-tap");
    expect(result.counts.addVault).toBe(1);
  });

  it("does not pop up an Admin PIN prompt on the new host from a stale vault error", () => {
    const result = run("vault-add-secret-host-switch");
    expect(result.after.texts.some((t: string) => t.includes("Remote Admin PIN required"))).toBe(false);
    expect(result.after.texts.some((t: string) => t.includes("403"))).toBe(false);
  });

  it("prevents duplicate vault secret deletions on rapid double taps", () => {
    const result = run("vault-delete-double-tap");
    expect(result.counts.deleteVault).toBe(1);
  });

  it("saves API keys and adds vault secrets cleanly on the active host", () => {
    const result = run("vault-ok");
    expect(result.counts.saveKey).toBe(1);
    expect(result.counts.addVault).toBe(1);
    expect(result.after.texts).toContain("NewSec");
    expect(result.after.apiKeyInput).toBe("");
    expect(result.after.vaultLabelInput).toBe("");
    expect(result.after.vaultSecretInput).toBe("");
  });

  it("keeps the selected audit category when filter requests resolve out of order", () => {
    const result = run("audit-filter-out-of-order");
    expect(result.after.texts).toContain("ACTION:A:security");
    expect(result.after.texts).not.toContain("ACTION:A:all");
  });

  it("clears previous host audit logs immediately on host switch", () => {
    const result = run("audit-host-switch-reset");
    expect(result.onA.texts).toContain("ACTION:A:all");
    expect(result.onBPending.texts).not.toContain("ACTION:A:all");
  });

  it("ignores stale audit log loads after switching hosts", () => {
    const result = run("audit-load-host-switch");
    expect(result.after.texts).toContain("ACTION:B:all");
    expect(result.after.texts).not.toContain("ACTION:A:all");
  });

  it("does not leak an old host Admin PIN or overwrite audit logs when clearing across host switches", () => {
    const result = run("audit-clear-host-switch-pin-leak");
    expect(result.pinUpdates).toEqual([]);
    expect(result.after.texts).toContain("ACTION:B:all");
  });

  it("does not wipe the new host session Admin PIN when an old host clear fails with 403", () => {
    const result = run("audit-clear-error-host-switch-pin-wipe");
    expect(result.pinUpdates).toEqual([]);
    expect(result.after.texts).not.toContain("Audit PIN required");
  });

  it("prevents duplicate audit log clear calls on rapid double taps and refreshes cleanly", () => {
    const result = run("audit-clear-double-tap-and-ok");
    expect(result.counts.clearAudit).toBe(1);
    expect(result.after.texts).toContain("No audit logs");
  });
});
