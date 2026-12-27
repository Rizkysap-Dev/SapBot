import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateModelEfficiency,
  type ModelOutcomeSample,
  recommendModelForTaskCategory,
} from "./services/model-efficiency-service.js";

function makeSamples(
  count: number,
  template: Omit<ModelOutcomeSample, "verifiedOutcome">,
  passCount: number,
): ModelOutcomeSample[] {
  return Array.from({ length: count }, (_, idx) => ({
    ...template,
    verifiedOutcome: idx < passCount,
  }));
}

describe("Local Cost-Per-Verified-Outcome Advisory", () => {
  it("recommends lower cost per verified outcome only with enough samples, equal/better accuracy, and intact privacy boundaries", () => {
    const samples: ModelOutcomeSample[] = [
      // Expensive baseline: 80% verified (4/5) on claude-sonnet-4-6
      ...makeSamples(
        5,
        {
          taskCategory: "summary",
          providerId: "anthropic",
          model: "claude-sonnet-4-6",
          authType: "api-key",
          inputTokens: 40_000,
          outputTokens: 2_000,
          retries: 0,
          latencyMs: 1200,
        },
        4,
      ),
      // Better cost/outcome candidate: 100% verified (5/5) on gpt-4.1-mini
      ...makeSamples(
        5,
        {
          taskCategory: "summary",
          providerId: "openai",
          model: "gpt-4.1-mini",
          authType: "api-key",
          inputTokens: 40_000,
          outputTokens: 2_000,
          retries: 0,
          latencyMs: 700,
        },
        5,
      ),
      // Accuracy-regressing cheap model: only 40% verified (2/5) -> must be rejected
      ...makeSamples(
        5,
        {
          taskCategory: "summary",
          providerId: "openai",
          model: "gpt-4.1-nano",
          authType: "api-key",
          inputTokens: 40_000,
          outputTokens: 2_000,
          retries: 2,
          latencyMs: 900,
        },
        2,
      ),
      // Unknown pricing model: pricingStatus === "unknown", never treated as $0
      ...makeSamples(
        5,
        {
          taskCategory: "summary",
          providerId: "openrouter",
          model: "custom-unpriced-v1",
          authType: "api-key",
          inputTokens: 40_000,
          outputTokens: 2_000,
          retries: 0,
          latencyMs: 800,
        },
        5,
      ),
      // Local Ollama model: $0 API cost, free-local pricingStatus
      ...makeSamples(
        5,
        {
          taskCategory: "private-notes",
          providerId: "ollama",
          model: "llama3.2",
          authType: "local",
          inputTokens: 10_000,
          outputTokens: 1_000,
          retries: 0,
          latencyMs: 1500,
          privacyScope: "local-only",
        },
        4,
      ),
      // Cloud model on same private-notes category: must NEVER be suggested for local-only privacyScope
      ...makeSamples(
        5,
        {
          taskCategory: "private-notes",
          providerId: "openai",
          model: "gpt-4.1-mini",
          authType: "api-key",
          inputTokens: 10_000,
          outputTokens: 1_000,
          retries: 0,
          latencyMs: 500,
        },
        5,
      ),
    ];

    const report = evaluateModelEfficiency(samples, { minSamples: 5 });
    const unpriced = report.find((r) => r.model === "custom-unpriced-v1");
    assert.equal(unpriced?.pricingStatus, "unknown");
    assert.equal(unpriced?.costPerVerifiedOutcomeUsd, null);

    const localSummary = report.find((r) => r.providerId === "ollama");
    assert.equal(localSummary?.pricingStatus, "free-local");
    assert.equal(localSummary?.costPerVerifiedOutcomeUsd, 0);

    // 1. Recommends gpt-4.1-mini over claude-sonnet-4-6 (better accuracy + lower cost/verified outcome)
    const advisory = recommendModelForTaskCategory(samples, {
      taskCategory: "summary",
      currentProviderId: "anthropic",
      currentModel: "claude-sonnet-4-6",
      minSamples: 5,
    });
    assert.equal(advisory.suggestedProviderId, "openai");
    assert.equal(advisory.suggestedModel, "gpt-4.1-mini");
    assert.equal(advisory.autoSwitchAllowed, false);

    // 2. Explicit user selection is never overridden
    const explicit = recommendModelForTaskCategory(samples, {
      taskCategory: "summary",
      currentProviderId: "anthropic",
      currentModel: "claude-sonnet-4-6",
      explicitUserSelection: true,
      minSamples: 5,
    });
    assert.equal(explicit.suggestedModel, null);

    // 3. Privacy-locked local-only task NEVER recommends a cloud model
    const localAdvisory = recommendModelForTaskCategory(samples, {
      taskCategory: "private-notes",
      currentProviderId: "ollama",
      currentModel: "llama3.2",
      privacyScope: "local-only",
      minSamples: 5,
    });
    assert.equal(localAdvisory.suggestedProviderId, null);
    assert.equal(localAdvisory.privacyBoundaryPreserved, true);

    // 4. Insufficient samples yields no recommendation
    const sparse = recommendModelForTaskCategory(samples.slice(0, 2), {
      taskCategory: "summary",
      currentProviderId: "anthropic",
      currentModel: "claude-sonnet-4-6",
      minSamples: 5,
    });
    assert.equal(sparse.suggestedModel, null);
  });
});
