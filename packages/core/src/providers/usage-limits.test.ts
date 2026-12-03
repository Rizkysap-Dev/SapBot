import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clearUsageLimitsCache,
  getCachedAccountUsageLimits,
  parseAntigravityModelsWindows,
  parseAntigravitySummaryWindows,
  parseClaudeOAuthUsageResponse,
  parseCodexRateLimitsResult,
  pickPrimaryQuotaSummary,
  setCachedAccountUsageLimits,
} from "./usage-limits.js";

describe("usage-limits parsers & helpers", () => {
  it("parses Antigravity retrieveUserQuotaSummary into multi-group 5h and weekly windows", () => {
    const requestedAtMs = Date.parse("2026-11-20T04:39:39.000Z");
    const windows = parseAntigravitySummaryWindows(
      {
        groups: [
          {
            displayName: "Gemini Models",
            buckets: [
              {
                bucketId: "gemini-weekly",
                displayName: "Weekly Limit Remaining",
                window: "weekly",
                resetTime: "2026-11-27T04:39:39Z",
                remainingFraction: 1,
              },
              {
                bucketId: "gemini-5h",
                displayName: "Five Hour Limit Remaining",
                window: "5h",
                resetTime: "2026-11-20T08:15:00Z",
                remainingFraction: 0.62,
              },
            ],
          },
          {
            displayName: "Claude and GPT models",
            buckets: [
              {
                bucketId: "3p-weekly",
                window: "weekly",
                resetTime: "2026-11-25T10:00:00Z",
                remainingFraction: 0.85,
              },
              {
                bucketId: "3p-disabled",
                window: "5h",
                disabled: true,
                remainingFraction: 0,
              },
            ],
          },
          {
            displayName: "Gemini 4 Argon",
            buckets: [
              {
                bucketId: "gemini-argon-wtu-weekly",
                window: "weekly",
                resetTime: "2026-11-27T04:39:39Z",
                remainingFraction: 0.5,
              },
            ],
          },
        ],
      },
      requestedAtMs,
    );

    assert.equal(windows.length, 4);
    assert.deepEqual(windows[0], {
      id: "gemini-weekly",
      kind: "weekly",
      label: "Gemini · Weekly",
      usedPercent: 0,
      resetsAt: null,
      windowDurationMins: 10_080,
    });
    assert.deepEqual(windows[1], {
      id: "gemini-5h",
      kind: "session",
      label: "Gemini · 5-hour",
      usedPercent: 38,
      resetsAt: "2026-11-20T08:15:00.000Z",
      windowDurationMins: 300,
    });
    assert.deepEqual(windows[2], {
      id: "3p-weekly",
      kind: "weekly",
      label: "Claude & GPT (shared) · Weekly",
      usedPercent: 15,
      resetsAt: "2026-11-25T10:00:00.000Z",
      windowDurationMins: 10_080,
    });
    assert.deepEqual(windows[3], {
      id: "gemini-argon-wtu-weekly",
      kind: "weekly",
      label: "Gemini 4 Argon · Weekly",
      usedPercent: 50,
      resetsAt: "2026-11-27T04:39:39.000Z",
      windowDurationMins: 10_080,
    });
  });

  it("falls back to Antigravity fetchAvailableModels per-family worst quota", () => {
    const windows = parseAntigravityModelsWindows({
      models: {
        "gemini-4-hydrogen": {
          modelProvider: "MODEL_PROVIDER_GOOGLE",
          quotaInfo: { remainingFraction: 0.9, resetTime: "2026-11-20T09:00:00Z" },
        },
        "gemini-4-neon": {
          modelProvider: "MODEL_PROVIDER_GOOGLE",
          quotaInfo: { remainingFraction: 0.7 },
          weeklyQuotaInfo: { remainingFraction: 0.8 },
        },
        "claude-opus-5-5": {
          modelProvider: "MODEL_PROVIDER_ANTHROPIC",
          quotaInfo: { remainingFraction: 0.4 },
        },
      },
    });

    const gemQuota = windows.find((w) => w.id === "gemini-quota");
    const claudeQuota = windows.find((w) => w.id === "claude-quota");
    assert.equal(gemQuota?.usedPercent, 30);
    assert.equal(claudeQuota?.usedPercent, 60);
  });

  it("parses Codex rateLimits with primary, secondary, and individualLimit", () => {
    const windows = parseCodexRateLimitsResult({
      rateLimitsByLimitId: {
        codex: {
          primary: { usedPercent: 24.4, windowDurationMins: 300, resetsAt: 1796200000 },
          secondary: { usedPercent: 61, windowDurationMins: 10080, resetsAt: 1796500000 },
          individualLimit: { remainingPercent: 80, resetsAt: 1797000000 },
        },
      },
    });

    assert.equal(windows.length, 3);
    assert.equal(windows[0]?.id, "primary");
    assert.equal(windows[0]?.kind, "session");
    assert.equal(windows[0]?.label, "5-hour");
    assert.equal(windows[0]?.usedPercent, 24.4);
    assert.equal(windows[0]?.windowDurationMins, 300);

    assert.equal(windows[1]?.id, "secondary");
    assert.equal(windows[1]?.kind, "weekly");
    assert.equal(windows[1]?.label, "Weekly");
    assert.equal(windows[1]?.usedPercent, 61);
    assert.equal(windows[1]?.windowDurationMins, 10080);

    assert.equal(windows[2]?.id, "individual");
    assert.equal(windows[2]?.kind, "monthly");
    assert.equal(windows[2]?.label, "Monthly credit limit");
    assert.equal(windows[2]?.usedPercent, 20);
  });

  it("parses Claude OAuth /api/oauth/usage windows including model-scoped and extra_usage", () => {
    const windows = parseClaudeOAuthUsageResponse({
      five_hour: { utilization: 18.5, resets_at: "2026-11-20T09:00:00Z" },
      seven_day: { utilization: 42, resets_at: "2026-11-26T00:00:00Z" },
      seven_day_sonnet: { utilization: 12, resets_at: "2026-11-26T00:00:00Z" },
      extra_usage: { is_enabled: true, used_credits: 15, monthly_limit: 50 },
    });

    assert.deepEqual(
      windows.map((w) => w.id),
      ["five_hour", "seven_day", "seven_day_sonnet", "monthly_spend"],
    );
    assert.equal(windows[0]?.usedPercent, 18.5);
    assert.equal(windows[3]?.usedPercent, 30);
  });

  it("selects the tightest window in pickPrimaryQuotaSummary and caches by provider+profile", () => {
    clearUsageLimitsCache();
    const shortReset = new Date(Date.now() + 5 * 3600_000).toISOString();
    const weeklyReset = new Date(Date.now() + 7 * 86400_000).toISOString();
    const limits = {
      checkedAt: "2026-11-20T04:00:00.000Z",
      windows: [
        {
          id: "five_hour",
          kind: "session" as const,
          label: "5-hour",
          usedPercent: 20,
          resetsAt: shortReset,
          windowDurationMins: 300,
        },
        {
          id: "seven_day",
          kind: "weekly" as const,
          label: "Weekly",
          usedPercent: 96,
          resetsAt: weeklyReset,
          windowDurationMins: 10_080,
        },
      ],
      unavailableReason: null,
      unavailableMessage: null,
    };

    setCachedAccountUsageLimits("claude", "/tmp/test-profile", limits);
    assert.deepEqual(getCachedAccountUsageLimits("claude", "/tmp/test-profile"), limits);

    const summary = pickPrimaryQuotaSummary(limits);
    assert.deepEqual(summary, {
      quotaUsedPercent: 96,
      quotaWindowMinutes: 10_080,
      quotaResetsAt: weeklyReset,
    });
    clearUsageLimitsCache();
  });
});
