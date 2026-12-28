import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(scenario: string) {
  const fixture = resolve(import.meta.dir, "../../test/chat-agent-editor.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, scenario], { timeout: 10000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile 1:1 chat agent editor and privileged patches", () => {
  it("sends only changed profile fields when renaming from chat quick-edit", () => {
    const res = run("edit-minimal");
    expect(res.patchCalls).toHaveLength(1);
    expect(res.patchCalls[0].body).toEqual({ name: "Baru" });
    expect(res.editVisible).toBe(false);
    expect(res.activeAgent.name).toBe("Baru");
    expect(res.activeAgent.role).toBe("Ops");
    expect(res.activeAgent.systemPrompt).toBe("initial prompt");
    expect(res.notices).toEqual(["Agent instructions updated."]);
  });

  it("blocks saving and preserves newer host role/prompt when the agent changes while open", () => {
    const res = run("edit-host-conflict");
    expect(res.patchCalls).toEqual([]);
    expect(res.editor.conflict).toBe(true);
    expect(res.canSaveEdit).toBe(false);
    expect(res.editor.error).toContain("changed on the host");
    expect(res.activeAgent.role).toBe("Lead");
    expect(res.activeAgent.systemPrompt).toBe("latest from host");
  });

  it("deduplicates rapid double taps on chat quick-edit Save", () => {
    const res = run("edit-double-tap");
    expect(res.patchCalls).toHaveLength(1);
    expect(res.activeAgent.name).toBe("Baru");
    expect(res.editVisible).toBe(false);
  });

  it("prevents a duplicate chat quick-edit PATCH across lock/unlock while in flight", () => {
    const res = run("edit-lock-inflight");
    expect(res.patchCalls).toHaveLength(1);
    expect(res.activeAgent.name).toBe("Baru");
    expect(res.editVisible).toBe(false);
  });

  it("closes cleanly and keeps the confirmed rename even when refreshAgents fails", () => {
    const res = run("edit-refresh-fails");
    expect(res.patchCalls).toHaveLength(1);
    expect(res.editVisible).toBe(false);
    expect(res.editor).toBeNull();
    expect(res.activeAgent.name).toBe("Baru");
    expect(res.notices).toEqual(["Agent instructions updated."]);
  });

  it("hides the edit sheet behind the global Admin PIN prompt and keeps draft quietly on cancel", () => {
    const res = run("edit-pin-cancel");
    expect(res.visibleDuringPin).toBe(false);
    expect(res.pinLabels).toEqual(["Edit agent “Alpha”"]);
    expect(res.patchCalls).toHaveLength(1);
    expect(res.pinChallengeActive).toBe(false);
    expect(res.editVisible).toBe(true);
    expect(res.editor.draft.name).toBe("Baru");
    expect(res.editor.error).toBeUndefined();
  });

  it("retries once and applies the rename after global Admin PIN confirmation", () => {
    const res = run("edit-pin-retry");
    expect(res.visibleDuringPin).toBe(false);
    expect(res.pinLabels).toEqual(["Edit agent “Alpha”"]);
    expect(res.patchCalls).toHaveLength(2);
    expect(res.patchCalls[1].pin).toBe("valid-pin");
    expect(res.editVisible).toBe(false);
    expect(res.activeAgent.name).toBe("Baru");
  });

  it("dismisses edit sheet and withdraws pending PIN confirmation on host switch", () => {
    const res = run("edit-host-switch");
    expect(res.pinLabels).toEqual(["Edit agent “Alpha”"]);
    expect(res.patchCalls).toHaveLength(1);
    expect(res.pinChallengeActive).toBe(false);
    expect(res.editVisible).toBe(false);
  });

  it("dismisses edit sheet and ignores late PIN confirmation after switching agents", () => {
    const res = run("edit-agent-switch");
    expect(res.pinLabels).toEqual(["Edit agent “Alpha”"]);
    expect(res.patchCalls).toHaveLength(1);
    expect(res.editVisible).toBe(false);
    expect(res.activeAgent.id).toBe("a2");
  });

  it("keeps model update cancellation quiet without opening a secondary PIN gate", () => {
    const res = run("model-pin-cancel");
    expect(res.pinLabels).toEqual(["Update model “Alpha”"]);
    expect(res.patchCalls).toHaveLength(1);
    expect(res.pinChallengeActive).toBe(false);
    expect(res.modelError).toBeNull();
  });

  it("deduplicates rapid double taps on model updates", () => {
    const res = run("model-double-tap");
    expect(res.patchCalls).toHaveLength(1);
    expect(res.activeAgent.model).toBe("gpt-5");
  });

  it("respects Turbo confirmation cancel and authorize flows through the single global PIN prompt", () => {
    const cancelled = run("permission-turbo-cancel");
    expect(cancelled.turboPromptCount).toBe(1);
    expect(cancelled.patchCalls).toEqual([]);
    expect(cancelled.activeAgent.permissionMode).toBe("ask");

    const confirmed = run("permission-turbo-confirm");
    expect(confirmed.turboPromptCount).toBe(1);
    expect(confirmed.pinLabels).toEqual(["Mode Turbo “Alpha”"]);
    expect(confirmed.patchCalls).toHaveLength(2);
    expect(confirmed.activeAgent.permissionMode).toBe("turbo");
  });

  it("toggles Computer Use through the single global Admin PIN prompt even when refreshAgents fails", () => {
    const res = run("computer-use-toggle");
    expect(res.pinLabels).toEqual(["Enable Computer Use “Alpha”"]);
    expect(res.patchCalls).toHaveLength(2);
    expect(res.activeAgent.computerUse).toBe(true);
    expect(res.modelError).toBeNull();
  });

  it("surfaces host policy errors without opening an Admin PIN challenge", () => {
    const res = run("model-policy-error");
    expect(res.patchCalls).toHaveLength(1);
    expect(res.pinChallengeActive).toBe(false);
    expect(res.modelError).toContain("not configured");
  });
});
