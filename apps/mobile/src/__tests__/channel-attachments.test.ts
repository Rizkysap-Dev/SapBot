import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/channel-attachments.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile channel attachments and file preview isolation", () => {
  it("discards a native picker result after switching channels before reading or uploading", () => {
    const result = run("pick-native-switch");
    expect(result.reads).toBe(0);
    expect(result.uploads).toEqual([]);
    expect(result.after.attachments).toEqual({});
  });

  it("discards a native picker result after switching hosts even for the same channel ID", () => {
    const result = run("pick-native-host-switch");
    expect(result.reads).toBe(0);
    expect(result.uploads).toEqual([]);
    expect(result.after.attachments).toEqual({});
  });

  it("wraps the native channel document picker in runWithPickerGuard", () => {
    const result = run("pick-native-picker-guard");
    expect(result.pickerGuardCalls).toBe(1);
    expect(result.uploads).toEqual([{ host: "A", name: "spec.pdf" }]);
  });

  it("rejects blocked native file extensions before reading the file contents", () => {
    const result = run("pick-native-blocked-ext");
    expect(result.reads).toBe(0);
    expect(result.uploads).toEqual([]);
    expect(result.notices).toHaveLength(1);
  });

  it("prevents duplicate native picker launches on rapid double taps", () => {
    const result = run("pick-native-duplicate");
    expect(result.pickerCalls).toBe(1);
    expect(result.uploads).toEqual([{ host: "A", name: "spec.pdf" }]);
  });

  it("discards a web picker result after switching channels before reading or uploading", () => {
    const result = run("pick-web-switch");
    expect(result.reads).toBe(0);
    expect(result.uploads).toEqual([]);
    expect(result.after.attachments).toEqual({});
  });

  it("rejects oversized web files before reading their contents into memory", () => {
    const result = run("pick-web-large");
    expect(result.reads).toBe(0);
    expect(result.uploads).toEqual([]);
    expect(result.notices).toEqual(["ch-A:Too large"]);
  });

  it("rejects blocked web file extensions before reading their contents", () => {
    const result = run("pick-web-blocked-ext");
    expect(result.reads).toBe(0);
    expect(result.uploads).toEqual([]);
    expect(result.notices).toHaveLength(1);
  });

  it("does not surface a stale upload error after switching hosts", () => {
    const result = run("pick-native-error-host-switch");
    expect(result.notices).toEqual([]);
    expect(result.after.staging).toBeNull();
  });

  it("stages a valid native channel attachment", () => {
    const result = run("pick-native-ok");
    expect(result.uploads).toEqual([{ host: "A", name: "spec.pdf" }]);
    expect(result.after).toMatchObject({ attachments: { "ch-A": ["spec.pdf"] }, staging: null });
  });

  it("stages a valid web channel attachment", () => {
    const result = run("pick-web-ok");
    expect(result.uploads).toEqual([{ host: "A", name: "notes.md" }]);
    expect(result.after).toMatchObject({ attachments: { "ch-A": ["notes.md"] }, staging: null });
  });

  it("never reopens a dismissed channel file preview or calls workspace fallbacks", () => {
    const result = run("preview-close");
    expect(result.after.previewOpen).toBe(false);
    expect(result.after.preview).toBeNull();
    expect(result.fallbacks).toEqual([]);
  });

  it("closes and discards a pending file preview when switching channels", () => {
    const result = run("preview-switch");
    expect(result.after.previewOpen).toBe(false);
    expect(result.after.preview).toBeNull();
  });

  it("closes and discards a pending file preview when switching hosts", () => {
    const result = run("preview-host-switch");
    expect(result.after.previewOpen).toBe(false);
    expect(result.after.preview).toBeNull();
  });

  it("keeps the newer preview when responses arrive out of order", () => {
    const result = run("preview-replace");
    expect(result.after.previewOpen).toBe(true);
    expect(result.after.preview).toBe("A:new");
  });

  it("aborts a pending media download and skips sharing when the preview closes", () => {
    const result = run("share-close");
    expect(result.fetchAborted).toBe(true);
    expect(result.shares).toEqual([]);
  });

  it("aborts a pending media download and skips sharing when switching channels", () => {
    const result = run("share-switch");
    expect(result.fetchAborted).toBe(true);
    expect(result.shares).toEqual([]);
  });

  it("falls back to workspace file preview for an active channel preview", () => {
    const result = run("preview-fallback-ok");
    expect(result.fallbacks).toEqual(["old"]);
    expect(result.after.preview).toBe("fallback:old");
  });

  it("shares the downloaded channel file and deletes its temporary copy", () => {
    const result = run("share-ok");
    expect(result.pickerGuardCalls).toBe(1);
    expect(result.shares).toHaveLength(1);
    expect(result.removed).toBe(1);
  });
});
