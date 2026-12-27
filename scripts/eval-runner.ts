import { runOfflineEvalSuite } from "../packages/core/src/services/eval-suite.js";

interface LiveCheckResult {
  provider: string;
  model: string;
  passed: boolean;
  latencyMs: number;
  detail: string;
}

async function runOptionalLiveProbe(): Promise<LiveCheckResult | null> {
  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();

  if (anthropicKey) {
    const started = Date.now();
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": anthropicKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 16,
        messages: [{ role: "user", content: "Reply only with OK." }],
      }),
    });
    return {
      provider: "anthropic",
      model: "claude-haiku-4-5-20251001",
      passed: res.ok,
      latencyMs: Date.now() - started,
      detail: `HTTP ${res.status}`,
    };
  }

  if (openaiKey) {
    const started = Date.now();
    const res = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4.1-mini",
        max_output_tokens: 16,
        input: "Reply only with OK.",
      }),
    });
    return {
      provider: "openai",
      model: "gpt-4.1-mini",
      passed: res.ok,
      latencyMs: Date.now() - started,
      detail: `HTTP ${res.status}`,
    };
  }

  return null;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const jsonOutput = args.has("--json");
  const requireLive = args.has("--require-live");
  const liveMode = args.has("--live") || requireLive;

  const report = runOfflineEvalSuite();
  const liveProbe = liveMode ? await runOptionalLiveProbe() : null;
  const liveSkipReason =
    liveMode && !liveProbe ? "Missing ANTHROPIC_API_KEY or OPENAI_API_KEY credentials." : null;
  const liveStatus: "passed" | "failed" | "skipped" | "not-requested" = !liveMode
    ? "not-requested"
    : liveProbe
      ? liveProbe.passed
        ? "passed"
        : "failed"
      : requireLive
        ? "failed"
        : "skipped";
  const allPassed = report.passed && liveStatus !== "failed";

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ...report,
          ...(liveMode
            ? {
                mode: "live",
                requireLive,
                liveStatus,
                ...(liveSkipReason ? { liveSkipReason } : {}),
                liveProbe,
              }
            : {}),
          passed: allPassed,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `\n[SapBot Eval] mode=${liveMode ? "live" : "offline"} duration=${report.durationMs}ms passed=${report.summary.passedSuites}/${report.summary.totalSuites}${liveMode ? ` live=${liveStatus}` : ""}`,
    );
    for (const suite of report.suites) {
      const icon = suite.passed ? "PASS" : "FAIL";
      console.log(`  [${icon}] ${suite.id} (${suite.durationMs}ms) — ${suite.details.join(" ")}`);
    }
    if (liveMode) {
      if (liveProbe) {
        console.log(
          `  [${liveProbe.passed ? "PASS" : "FAIL"}] live_provider_probe (${liveProbe.provider}/${liveProbe.model}, ${liveProbe.latencyMs}ms) — ${liveProbe.detail}`,
        );
      } else if (requireLive) {
        console.log(
          `  [FAIL] live_provider_probe — ${liveSkipReason} (--require-live requires real provider credentials)`,
        );
      } else {
        console.log(
          `  [SKIP] live_provider_probe — ${liveSkipReason} Pass --require-live to fail when credentials are absent.`,
        );
      }
    }
  }

  if (!allPassed) {
    process.exitCode = 1;
  }
}

void main();
