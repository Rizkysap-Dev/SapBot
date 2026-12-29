import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

describe("Skill Review UI on Desktop", () => {
  it("shows overlap pairs, merge preview, and owner confirmation before archive", () => {
    const src = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/components/inspector/SkillsSubPage.tsx"),
      "utf8",
    );
    assert.ok(src.includes("Skill Review"));
    assert.ok(src.includes("Preview merge"));
    assert.ok(src.includes("Confirm archive"));
    assert.ok(src.includes("listSkillOverlapPairs"));
    assert.ok(src.includes("confirm: true"));
  });
});
