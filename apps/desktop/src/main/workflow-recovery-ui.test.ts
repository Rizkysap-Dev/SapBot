import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const RENDERER_DIR = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return readFileSync(path.join(RENDERER_DIR, relPath), "utf8");
}

describe("Workflow recovery timeline on Desktop", () => {
  it("renders a step timeline with side-effect tags and selective failed-step retry", () => {
    const canvas = readRenderer("components/WorkflowGraphCanvas.tsx");
    const timeline = readRenderer("components/WorkflowRunTimeline.tsx");

    assert.ok(canvas.includes("WorkflowRunTimeline"));
    assert.ok(canvas.includes("retryFailedStepIds"));
    assert.ok(timeline.includes("Latest Run Timeline"));
    assert.ok(timeline.includes("Uncertain side effect"));
    assert.ok(timeline.includes("Side effect confirmed"));
    assert.ok(timeline.includes("Retry This Step"));
    assert.ok(timeline.includes("Confirm & Retry This Step"));
    assert.ok(timeline.includes("Retry Failed Steps"));
    assert.ok(timeline.includes("Confirm & Retry Failed Steps"));
    assert.ok(timeline.includes("Resume from Safe Point"));
    assert.ok(timeline.includes("workflowStepHasUncertainSideEffects"));
  });
});
