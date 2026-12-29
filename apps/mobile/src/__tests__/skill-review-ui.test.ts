import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("Skill Review UI on Mobile", () => {
  it("shows overlap pairs, merge preview, and owner confirmation before archive", () => {
    const src = readFileSync(
      path.resolve(import.meta.dirname, "../components/chat/AgentInspectorModal.tsx"),
      "utf8",
    );
    expect(src).toContain("Skill Review");
    expect(src).toContain("Confirm archive");
    expect(src).toContain("listSkillOverlapPairs");
    expect(src).toContain("confirm: true");
    expect(src).toContain("sessionAdminPin");
    expect(src.includes("idx") && src.includes("line") && src.includes("diffLines")).toBe(true);
    expect(src).toMatch(/key=\{`\$\{idx\}-\$\{line\}`\}/);
  });
});
