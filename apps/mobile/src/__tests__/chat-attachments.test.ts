import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/chat-attachments.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile chat attachments", () => {
  it("keeps unsaved note names and bodies in the originating conversation", () => {
    const result = run("draft");
    expect(result.before).toMatchObject({ name: "note.txt", text: "", open: false });
    expect(result.original).toMatchObject({ name: "first", text: "first" });
  });
  for (const name of ["stage", "failure"]) {
    it(`isolates a late upload result from another editor (${name})`, () => {
      const result = run(name);
      expect(result.before.busy).toBe(false);
      expect(result.after).toMatchObject({ text: "second", open: true, error: null, files: [] });
      expect(result.original).toMatchObject(
        name === "stage" ? { files: ["first"], text: "" } : { files: [], text: "first" },
      );
    });
  }
  it("preserves edits made while staging a note", () => {
    expect(run("edit").after).toMatchObject({ text: "newer", name: "newer", files: ["first"], open: true });
  });
  it("stages a note once on repeated taps", () => {
    expect(run("duplicate").uploads).toEqual(["first"]);
  });
  for (const name of ["document", "photo", "web"]) {
    it(`discards stale ${name} picker results before uploading`, () => {
      expect(run(name).uploads).toEqual([]);
    });
  }
  for (const [picker, file] of [
    ["document", "file"],
    ["photo", "photo"],
    ["web", "web"],
  ]) {
    it(`stages a current ${picker} selection`, () => {
      expect(run(`${picker}-ok`)).toMatchObject({ uploads: [file], after: { files: [file], busy: false } });
    });
  }
  it("rejects oversized web files before reading the contents", () => {
    const result = run("web-large");
    expect(result.read).toBeUndefined();
    expect(result.uploads).toEqual([]);
    expect(result.after.error).toBe("Too large");
  });
  it("drops an open picker on a host remount even if the thread ID is the same", () => {
    expect(run("host").uploads).toEqual([]);
  });
  it("never reopens a closed preview or requests its fallback", () => {
    const result = run("close");
    expect(result.after.preview).toBeNull();
    expect(result.fallback).toEqual([]);
  });
  it("hides the old preview on a conversation change", () => {
    expect(run("switch").after.preview).toBeNull();
  });
  it("retains the latest preview when requests finish out of order", () => {
    expect(run("replace").after.preview).toBe("new");
  });
  it("uses the workspace fallback for a current preview", () => {
    expect(run("fallback").after.preview).toBe("old");
  });
  it("does not open a stale native share sheet", () => {
    expect(run("share-switch").shares).toEqual([]);
  });
  it("shares the selected file and deletes the temporary copy", () => {
    expect(run("share")).toMatchObject({ shares: ["temp"], removed: 1 });
  });
});
