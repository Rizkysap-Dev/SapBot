import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/workspace-hub.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile WorkspaceHubTabView isolation", () => {
  it("clears previous host projects, issues, and drafts immediately when switching hosts", () => {
    const result = run("host-switch-state-reset");
    expect(result.onA.texts).toContain("Issue A");
    expect(result.onA.issueInput).toBe("Draft on A");
    expect(result.onBPending.texts).not.toContain("Issue A");
    expect(result.onBPending.texts).not.toContain("Project A");
    expect(result.onBPending.issueInput).toBe("");
  });

  it("ignores stale Kanban load responses after switching hosts", () => {
    const result = run("load-host-switch");
    expect(result.after.texts).toContain("Issue B");
    expect(result.after.texts).not.toContain("Issue A");
  });

  it("isolates Canvas artifacts and closes stale editors when switching threads", () => {
    const result = run("canvas-thread-switch");
    expect(result.after.texts).toContain("Artifact thread-B (v1)");
    expect(result.after.texts).not.toContain("Artifact thread-A (v1)");
    expect(result.after.artifactTitleInput).toBeNull();
  });

  it("ignores stale sub-tab load errors after switching to another sub-tab", () => {
    const result = run("subtab-switch-stale-load");
    expect(result.after.texts).toContain("Issue A");
    expect(result.after.texts).not.toContain("Brief load failed");
  });

  it("keeps the latest Daily Brief mode when toggle responses finish out of order", () => {
    const result = run("brief-mode-out-of-order");
    expect(result.after.fullChipBorder).toBe("#09f");
    expect(result.after.deltaChipBorder).toBe("#333");
  });

  it("prevents duplicate Daily Brief generation on rapid double taps", () => {
    const result = run("brief-generate-double-tap");
    expect(result.counts.generateBrief).toBe(1);
  });

  it("prevents duplicate Kanban project and issue creation on rapid double taps", () => {
    const result = run("kanban-create-double-tap");
    expect(result.counts.createProject).toBe(1);
    expect(result.counts.createIssue).toBe(1);
  });

  it("does not leak a created issue or clear the new host draft when switching hosts mid-create", () => {
    const result = run("kanban-create-host-switch");
    expect(result.after.issueInput).toBe("Issue B draft");
    expect(result.after.texts).not.toContain("Issue From A");
  });

  it("keeps the latest Kanban issue status when status updates finish out of order", () => {
    const result = run("kanban-status-out-of-order");
    expect(result.after.doneChipBorder).toBe("#09f");
    expect(result.after.inProgressChipBorder).toBe("#333");
  });

  it("prevents duplicate Swarm launches on rapid double taps", () => {
    const result = run("swarm-launch-double-tap");
    expect(result.counts.launchSwarm).toBe(1);
  });

  it("keeps the latest selected Swarm detail when detail responses finish out of order", () => {
    const result = run("swarm-detail-out-of-order");
    expect(result.after.texts.some((t: string) => t.includes("Detail:sw-A-2"))).toBe(true);
    expect(result.after.texts.some((t: string) => t.includes("Detail:sw-A-1"))).toBe(false);
  });

  it("clears selected Swarm detail when the newly selected host has no swarms", () => {
    const result = run("swarm-empty-clears-selected");
    expect(result.onA.texts.some((t: string) => t.includes("Detail:sw-A-1"))).toBe(true);
    expect(result.onB.texts.some((t: string) => t.includes("Detail:sw-A-1"))).toBe(false);
  });

  it("discards stale RAG search results after switching hosts", () => {
    const result = run("rag-search-host-switch");
    expect(result.after.texts).not.toContain("docs/A-secret.md");
  });

  it("handles RAG search failures cleanly without unhandled rejections", () => {
    const result = run("rag-search-error-handled");
    expect(result.unhandledError).toBeNull();
    expect(result.after.texts).toContain("RAG backend unavailable");
    expect(result.after.searchDisabled).toBe(false);
  });

  it("prevents duplicate Canvas artifact creation on rapid double taps", () => {
    const result = run("canvas-save-double-tap");
    expect(result.counts.createArtifact).toBe(1);
  });

  it("supports normal Kanban creation and RAG search flows", () => {
    const result = run("happy-path-ok");
    expect(result.counts.createProject).toBe(1);
    expect(result.counts.createIssue).toBe(1);
    expect(result.after.texts).toContain("docs/A-guide.md");
  });
});
