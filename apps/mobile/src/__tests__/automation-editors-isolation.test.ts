import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/automation-editors-isolation.fixture.tsx");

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

describe("RoutineEditorModal and WorkflowEditorModal isolation", () => {
  it("resets RoutineEditorModal drafts, handoffs, errors, and ignores stale getAdminPinStatus on host switch", () => {
    const res = runScenario("routine-host-switch-resets-drafts-and-stale-pin-status");
    expect(res.nameOnHostB).toBe("");
    expect(res.promptOnHostB).toBe("");
    expect(res.pendingHandoffVisibleOnHostB).toBe(false);
    expect(res.pinPromptVisibleOnHostB).toBe(false);
    expect(res.saveDisabledAfterStalePinStatus).toBe(false);
  });

  it("prevents duplicate routine saves and impact previews on rapid double taps", () => {
    const res = runScenario("routine-double-tap-save-and-preview");
    expect(res.createRoutineCalls).toBe(1);
    expect(res.previewCalls).toBe(1);
  });

  it("ignores stale routine save completion and 403 rejection after switching hosts or closing", () => {
    const res = runScenario("routine-stale-save-across-host-switch-and-close");
    expect(res.staleOnSavedCalls).toBe(0);
    expect(res.staleOnLinksChangedCalls).toBe(0);
    expect(res.staleOnCloseCalls).toBe(0);
    expect(res.staleSetSessionPinCalls).toBe(0);
    expect(res.hostBHasPinPromptFromStale403).toBe(false);
    expect(res.hostBHasErrorFromStale403).toBe(false);
  });

  it("aborts stale impact preview alerts and stale impact confirmations after switching hosts", () => {
    const res = runScenario("routine-stale-impact-preview-and-confirm-aborted");
    expect(res.confirmShownAfterHostSwitch).toBe(false);
    expect(res.createCallsFromStaleConfirm).toBe(0);
  });

  it("still requires activation impact preview even when needsPinPrompt was already triggered by a handoff error", () => {
    const res = runScenario("routine-handoff-403-cannot-bypass-impact-preview");
    expect(res.previewCalls).toBe(1);
    expect(res.updateCallsBeforeConfirm).toBe(0);
  });

  it("prevents duplicate routine handoff link creation and deletion on rapid double taps", () => {
    const res = runScenario("routine-double-tap-handoff-add-and-delete");
    expect(res.createLinkCalls).toBe(1);
    expect(res.deleteLinkCalls).toBe(1);
  });

  it("ignores stale routine handoff completion and errors after switching hosts", () => {
    const res = runScenario("routine-stale-handoff-across-host-switch");
    expect(res.hostBOnLinksChangedCalls).toBe(0);
    expect(res.hostBHandoffDraftAfterStaleSuccess).toBe("Host B instruction");
    expect(res.hostBHasPinPromptAfterStale403).toBe(false);
    expect(res.hostBHasErrorAfterStale403).toBe(false);
  });

  it("rejects non-integer routine interval inputs such as 60abc or 15.5", () => {
    const res = runScenario("routine-invalid-interval-rejected");
    expect(res.createCalls).toBe(0);
    expect(res.alphaErrorVisible).toBe(true);
    expect(res.floatErrorVisible).toBe(true);
  });

  it("supports active routine creation with pending handoff and impact confirmation", () => {
    const res = runScenario("routine-active-happy-path");
    expect(res.previewCalls).toBe(1);
    expect(res.createdName).toBe("Morning Brief");
    expect(res.onSavedCalls).toBe(1);
    expect(res.onLinksChangedCalls).toBe(1);
    expect(res.onCloseCalls).toBe(1);
  });

  it("resets WorkflowEditorModal drafts, errors, and ignores stale getAdminPinStatus on host switch", () => {
    const res = runScenario("workflow-host-switch-resets-drafts-and-stale-pin-status");
    expect(res.nameOnHostB).toBe("");
    expect(res.slugOnHostB).toBe("");
    expect(res.pinPromptVisibleOnHostB).toBe(false);
    expect(res.saveDisabledAfterStalePinStatus).toBe(false);
  });

  it("prevents duplicate workflow creation on rapid double taps", () => {
    const res = runScenario("workflow-double-tap-save");
    expect(res.createWorkflowCalls).toBe(1);
  });

  it("ignores stale workflow save completion after switching hosts", () => {
    const res = runScenario("workflow-stale-save-across-host-switch");
    expect(res.onSavedCalls).toBe(0);
    expect(res.onCloseCalls).toBe(0);
    expect(res.setSessionPinCalls).toBe(0);
  });

  it("ignores stale workflow 403 error and PIN-unconfigured state after switching hosts", () => {
    const res = runScenario("workflow-stale-403-error-across-host-switch");
    expect(res.hostBHasPinPrompt).toBe(false);
    expect(res.hostBHasError).toBe(false);
    expect(res.hostBSaveDisabled).toBe(false);
  });

  it("ignores stale workflow save completion after closing the modal", () => {
    const res = runScenario("workflow-close-aborts-inflight-save");
    expect(res.onSavedCalls).toBe(0);
    expect(res.onCloseCalls).toBe(0);
  });

  it("ignores stale workflow save completion after unmounting the modal", () => {
    const res = runScenario("workflow-unmount-aborts-inflight-save");
    expect(res.onSavedCalls).toBe(0);
    expect(res.onCloseCalls).toBe(0);
  });

  it("supports creating a linear workflow and editing metadata on a complex graph workflow", () => {
    const res = runScenario("workflow-active-happy-path");
    expect(res.createdStepCount).toBe(2);
    expect(res.createOnSavedCalls).toBe(1);
    expect(res.createOnCloseCalls).toBe(1);
    expect(res.complexPatchHasSteps).toBe(false);
    expect(res.complexPatchName).toBe("Renamed Complex Flow");
  });
});
