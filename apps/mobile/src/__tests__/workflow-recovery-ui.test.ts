import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const MOBILE_SRC = path.resolve(import.meta.dir, "..");

describe("Workflow recovery timeline on Mobile", () => {
  it("renders a step timeline with side-effect tags and selective failed-step retry", () => {
    const view = readFileSync(path.join(MOBILE_SRC, "components/agents/WorkflowsTabView.tsx"), "utf8");
    const actions = readFileSync(path.join(MOBILE_SRC, "hooks/useAutomationActions.ts"), "utf8");

    expect(view).toContain("Retry This Step");
    expect(view).toContain("Confirm & Retry This Step");
    expect(view).toContain("Retry Failed Steps");
    expect(view).toContain("Confirm & Retry Failed Steps");
    expect(view).toContain("Uncertain side effect");
    expect(view).toContain("Side effect confirmed");
    expect(view).toContain("workflowRunCanResume");
    expect(actions).toContain("retryFailedStepIds");
    expect(actions).toContain('run.status === "interrupted" || run.status === "failed"');
  });
});
