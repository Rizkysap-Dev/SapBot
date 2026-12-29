import type { WorkflowRun, WorkflowStepResult } from "./models.js";

export function workflowRunHasPendingDelivery(run: Pick<WorkflowRun, "stepResults">): boolean {
  return run.stepResults.some((step) => step.sideEffectStatus === "pending");
}

export function workflowRunCanResume(run: Pick<WorkflowRun, "status" | "stepResults">): boolean {
  if (workflowRunHasPendingDelivery(run)) return false;
  return run.status === "interrupted" || run.status === "failed";
}

export function workflowStepHasUncertainSideEffects(
  step: Pick<WorkflowStepResult, "status" | "sideEffectStatus">,
): boolean {
  if (step.status !== "interrupted" && step.status !== "failed") return false;
  if (step.sideEffectStatus === "none" || step.sideEffectStatus === "confirmed") return false;
  if (step.sideEffectStatus === "pending") return false;
  return true;
}

export function listFailedWorkflowSteps(run: Pick<WorkflowRun, "stepResults">): WorkflowStepResult[] {
  return run.stepResults.filter((step) => step.status === "failed");
}

export function workflowRunHasUncertainSideEffects(run: Pick<WorkflowRun, "stepResults">): boolean {
  return run.stepResults.some((step) => workflowStepHasUncertainSideEffects(step));
}

export function shouldRetryFailedWorkflowStep(
  stepId: string,
  retryFailedStepIds: readonly string[] | undefined,
): boolean {
  if (!retryFailedStepIds || retryFailedStepIds.length === 0) return true;
  return retryFailedStepIds.includes(stepId);
}
