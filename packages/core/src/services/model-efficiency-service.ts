import { describeModelCostEstimate, type ModelCostEstimateDetail } from "../storage/account-pool-store.js";

export type EfficiencyPrivacyScope = "local-only" | "standard";

export interface ModelOutcomeSample {
  taskCategory: string;
  providerId: string;
  model: string;
  authType?: "api-key" | "subscription" | "custom-endpoint" | "local" | null;
  inputTokens: number;
  outputTokens: number;
  retries: number;
  latencyMs: number;
  verifiedOutcome: boolean;
  privacyScope?: EfficiencyPrivacyScope;
}

export interface ModelEfficiencySummary {
  taskCategory: string;
  providerId: string;
  model: string;
  isLocalProvider: boolean;
  sampleCount: number;
  verifiedCount: number;
  verifiedSuccessRate: number;
  avgRetries: number;
  avgLatencyMs: number;
  avgTokens: number;
  totalEstimatedCostUsd: number;
  costPerVerifiedOutcomeUsd: number | null;
  pricingStatus: ModelCostEstimateDetail["pricingStatus"];
  hasEnoughSamples: boolean;
}

export interface ModelAdvisoryRecommendation {
  suggestedProviderId: string | null;
  suggestedModel: string | null;
  autoSwitchAllowed: false;
  privacyBoundaryPreserved: true;
  reason: string;
  baseline: ModelEfficiencySummary | null;
  candidate: ModelEfficiencySummary | null;
}

function isLocalModel(providerId: string, authType?: string | null): boolean {
  return providerId === "ollama" || providerId === "lmstudio" || authType === "local";
}

/**
 * Aggregates local outcome samples per (taskCategory, providerId, model), distinguishing
 * unknown pricing from $0 local/subscription models and accounting for total retry spend.
 */
export function evaluateModelEfficiency(
  samples: readonly ModelOutcomeSample[],
  options?: { minSamples?: number },
): ModelEfficiencySummary[] {
  const minSamples = Math.max(1, Math.floor(options?.minSamples ?? 5));
  const groups = new Map<string, ModelOutcomeSample[]>();

  for (const s of samples) {
    const key = `${s.taskCategory}::${s.providerId}::${s.model}`;
    const list = groups.get(key) ?? [];
    list.push(s);
    groups.set(key, list);
  }

  const summaries: ModelEfficiencySummary[] = [];
  for (const list of groups.values()) {
    const first = list[0];
    if (!first) continue;
    let verifiedCount = 0;
    let totalRetries = 0;
    let totalLatency = 0;
    let totalTokens = 0;
    let totalCost = 0;
    let pricingStatus: ModelCostEstimateDetail["pricingStatus"] = "known";

    for (const item of list) {
      if (item.verifiedOutcome) verifiedCount += 1;
      totalRetries += Math.max(0, item.retries);
      totalLatency += Math.max(0, item.latencyMs);
      totalTokens += Math.max(0, item.inputTokens) + Math.max(0, item.outputTokens);

      const est = describeModelCostEstimate(
        item.providerId,
        item.model,
        item.inputTokens,
        item.outputTokens,
        item.authType ?? null,
      );
      totalCost += est.costUsd;
      pricingStatus = est.pricingStatus;
    }

    const n = list.length;
    const verifiedSuccessRate = Number((verifiedCount / n).toFixed(4));
    const costPerVerifiedOutcomeUsd =
      pricingStatus === "unknown"
        ? null
        : verifiedCount > 0
          ? Number((totalCost / verifiedCount).toFixed(6))
          : null;

    summaries.push({
      taskCategory: first.taskCategory,
      providerId: first.providerId,
      model: first.model,
      isLocalProvider: isLocalModel(first.providerId, first.authType),
      sampleCount: n,
      verifiedCount,
      verifiedSuccessRate,
      avgRetries: Number((totalRetries / n).toFixed(2)),
      avgLatencyMs: Math.round(totalLatency / n),
      avgTokens: Math.round(totalTokens / n),
      totalEstimatedCostUsd: Number(totalCost.toFixed(6)),
      costPerVerifiedOutcomeUsd,
      pricingStatus,
      hasEnoughSamples: n >= minSamples,
    });
  }

  return summaries;
}

/**
 * Produces a non-binding local model advisory for a task category.
 * Guardrails:
 * - Never auto-switches or overrides explicit user model choices.
 * - Never recommends moving a `local-only` privacy task to a cloud provider.
 * - Never recommends a candidate with lower verified accuracy, unknown pricing,
 *   insufficient samples, or higher total cost per verified outcome (including retries).
 */
export function recommendModelForTaskCategory(
  samples: readonly ModelOutcomeSample[],
  params: {
    taskCategory: string;
    currentProviderId: string;
    currentModel: string;
    privacyScope?: EfficiencyPrivacyScope;
    explicitUserSelection?: boolean;
    minSamples?: number;
  },
): ModelAdvisoryRecommendation {
  const summaries = evaluateModelEfficiency(
    samples.filter((s) => s.taskCategory === params.taskCategory),
    { minSamples: params.minSamples ?? 5 },
  );
  const baseline =
    summaries.find((s) => s.providerId === params.currentProviderId && s.model === params.currentModel) ??
    null;

  if (params.explicitUserSelection) {
    return {
      suggestedProviderId: null,
      suggestedModel: null,
      autoSwitchAllowed: false,
      privacyBoundaryPreserved: true,
      reason: "Explicit user model selection is preserved; advisory does not override it.",
      baseline,
      candidate: null,
    };
  }

  if (!baseline?.hasEnoughSamples) {
    return {
      suggestedProviderId: null,
      suggestedModel: null,
      autoSwitchAllowed: false,
      privacyBoundaryPreserved: true,
      reason: "Insufficient samples on the current model to produce a reliable advisory.",
      baseline,
      candidate: null,
    };
  }

  if (baseline.costPerVerifiedOutcomeUsd === null) {
    return {
      suggestedProviderId: null,
      suggestedModel: null,
      autoSwitchAllowed: false,
      privacyBoundaryPreserved: true,
      reason: "Current model has unknown pricing or zero verified outcomes; cost comparison unavailable.",
      baseline,
      candidate: null,
    };
  }

  const baselineCost = baseline.costPerVerifiedOutcomeUsd;
  const requireLocal = params.privacyScope === "local-only" || baseline.isLocalProvider;
  const eligible = summaries.filter((s) => {
    if (s.providerId === baseline.providerId && s.model === baseline.model) return false;
    if (!s.hasEnoughSamples) return false;
    if (s.pricingStatus === "unknown" || s.costPerVerifiedOutcomeUsd === null) return false;
    if (requireLocal && !s.isLocalProvider) return false;
    if (s.verifiedSuccessRate < baseline.verifiedSuccessRate) return false;
    return s.costPerVerifiedOutcomeUsd < baselineCost;
  });

  eligible.sort((a, b) => {
    const costA = a.costPerVerifiedOutcomeUsd ?? Number.POSITIVE_INFINITY;
    const costB = b.costPerVerifiedOutcomeUsd ?? Number.POSITIVE_INFINITY;
    if (costA !== costB) return costA - costB;
    return b.verifiedSuccessRate - a.verifiedSuccessRate;
  });

  const best = eligible[0] ?? null;
  if (!best) {
    return {
      suggestedProviderId: null,
      suggestedModel: null,
      autoSwitchAllowed: false,
      privacyBoundaryPreserved: true,
      reason:
        "No alternative model improved cost per verified outcome while preserving accuracy and privacy.",
      baseline,
      candidate: null,
    };
  }

  return {
    suggestedProviderId: best.providerId,
    suggestedModel: best.model,
    autoSwitchAllowed: false,
    privacyBoundaryPreserved: true,
    reason: `${best.providerId}/${best.model} achieved ${(best.verifiedSuccessRate * 100).toFixed(0)}% verified outcomes at $${best.costPerVerifiedOutcomeUsd?.toFixed(4)}/outcome vs $${baseline.costPerVerifiedOutcomeUsd.toFixed(4)}/outcome on ${baseline.providerId}/${baseline.model}.`,
    baseline,
    candidate: best,
  };
}
