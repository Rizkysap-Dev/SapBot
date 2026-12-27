import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/agent-inspector.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile AgentInspectorModal isolation", () => {
  it("ignores stale memory and skill lists when switching agents", () => {
    const result = run("load-agent-switch");
    expect(result.after.texts).toContain("Memory A-B");
    expect(result.after.texts).not.toContain("Memory A-A");
  });

  it("ignores stale memory and skill lists when switching hosts for the same agent ID", () => {
    const result = run("load-host-switch");
    expect(result.after.texts).toContain("Memory B-A");
    expect(result.after.texts).not.toContain("Memory A-A");
  });

  it("clears prior memories, skills, expanded skill detail, and skill URL draft when switching agents", () => {
    const result = run("state-reset-on-switch");
    expect(result.onA.texts).toContain("DETAIL:/skills/one.md");
    expect(result.onA.skillInput).toBe("draft-skill-A");
    expect(result.onBPending.texts).not.toContain("DETAIL:/skills/one.md");
    expect(result.onBPending.texts).not.toContain("SkillOne");
    expect(result.onBPending.skillInput).not.toBe("draft-skill-A");
  });

  it("keeps the latest skill detail when detail requests finish out of order", () => {
    const result = run("skill-detail-out-of-order");
    expect(result.after.texts).toContain("DETAIL:/skills/two.md");
    expect(result.after.texts).not.toContain("DETAIL:/skills/one.md");
  });

  it("does not populate skill detail after the skill card was collapsed", () => {
    const result = run("skill-detail-collapse");
    expect(result.after.texts).not.toContain("DETAIL:/skills/one.md");
  });

  it("does not clear a new agent's memory draft or overwrite its list when an older save finishes", () => {
    const result = run("add-memory-agent-switch");
    expect(result.after.memoryInput).toBe("draft-B");
    expect(result.after.texts).toContain("Memory A-B");
    expect(result.after.texts).not.toContain("Memory A-A");
  });

  it("prevents duplicate memory creation on rapid double taps", () => {
    const result = run("add-memory-double-tap");
    expect(result.createdMemories).toHaveLength(1);
  });

  it("does not display a stale correction failure error on the newly selected agent", () => {
    const result = run("apply-correction-error-switch");
    expect(result.after.texts).not.toContain("Apply failed on A");
  });

  it("does not clear applying state on the active agent when a previous agent's correction finishes", () => {
    const result = run("apply-correction-overlap");
    expect(result.beforeResolveA.memoryInputEditable).toBe(false);
    expect(result.afterResolveA.memoryInputEditable).toBe(false);
    expect(result.afterResolveB.memoryInputEditable).toBe(true);
  });

  it("does not clear a new agent's skill URL draft or overwrite its skills when an older install finishes", () => {
    const result = run("install-skill-agent-switch");
    expect(result.after.skillInput).toBe("org/repo-b");
    expect(result.after.texts).toContain("SkillB");
    expect(result.after.texts).not.toContain("SkillOne");
  });

  it("prevents duplicate skill installations on rapid double taps", () => {
    const result = run("install-skill-double-tap");
    expect(result.installedSkills).toHaveLength(1);
  });

  it("does not remove a matching skill path from the new host when an old host delete finishes", () => {
    const result = run("delete-skill-host-switch");
    expect(result.after.texts).toContain("SharedSkill");
  });

  it("does not surface a stale memory delete error after switching agents", () => {
    const result = run("delete-memory-error-switch");
    expect(result.after.texts).not.toContain("Delete memory failed on A");
  });

  it("supports normal memory saving, reviewed correction, skill inspection, and installation", () => {
    const result = run("happy-path-ok");
    expect(result.createdMemories).toEqual([{ host: "A", agentId: "A", content: "fresh-mem" }]);
    expect(result.installedSkills).toEqual([{ host: "A", agentId: "A", url: "org/new-skill" }]);
    expect(result.after.texts).toContain("Installed:org/new-skill");
  });
});
