import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatChartValue, parseChartSpec } from "../shared/chart-spec.js";
import {
  computeThreadVirtualWindow,
  STEPS_LOG_DISPLAY_LIMITS,
  THREAD_VIRTUALIZATION_THRESHOLD,
  truncateTextForDisplay,
} from "../shared/streaming-markdown.js";

describe("Wave 1C & 1D: thread virtualization, log display budgets, and inline chart specs", () => {
  it("keeps threads <= threshold unvirtualized and windows threads > 100 items", () => {
    const small = computeThreadVirtualWindow({
      itemCount: THREAD_VIRTUALIZATION_THRESHOLD,
      heights: new Array(THREAD_VIRTUALIZATION_THRESHOLD).fill(200),
      scrollTop: 5000,
      viewportHeight: 800,
    });
    assert.equal(small.virtualized, false);
    assert.equal(small.startIndex, 0);
    assert.equal(small.endIndex, THREAD_VIRTUALIZATION_THRESHOLD);
    assert.equal(small.topSpacerPx, 0);
    assert.equal(small.bottomSpacerPx, 0);

    const total = 240;
    const heights = new Array(total).fill(200);
    const middle = computeThreadVirtualWindow({
      itemCount: total,
      heights,
      scrollTop: 20_000, // item 100
      viewportHeight: 800,
      overscan: 6,
    });
    assert.equal(middle.virtualized, true);
    assert.ok(middle.startIndex > 0);
    assert.ok(middle.endIndex < total);
    assert.ok(middle.topSpacerPx > 0);
    assert.ok(middle.bottomSpacerPx > 0);
    assert.equal(middle.totalHeightPx, total * 200);

    const nearBottom = computeThreadVirtualWindow({
      itemCount: total,
      heights,
      scrollTop: total * 200 - 900,
      viewportHeight: 800,
      overscan: 6,
      alwaysIncludeTailCount: 6,
    });
    assert.equal(nearBottom.endIndex, total);
    assert.equal(nearBottom.bottomSpacerPx, 0);
  });

  it("applies display byte/char budgets cleanly in head and tail modes", () => {
    const short = truncateTextForDisplay("short log", STEPS_LOG_DISPLAY_LIMITS.maxToolInputChars);
    assert.equal(short.truncated, false);
    assert.equal(short.text, "short log");

    const hugeOutput = "x".repeat(STEPS_LOG_DISPLAY_LIMITS.maxToolOutputChars + 500);
    const cappedOutput = truncateTextForDisplay(hugeOutput, STEPS_LOG_DISPLAY_LIMITS.maxToolOutputChars);
    assert.equal(cappedOutput.truncated, true);
    assert.equal(cappedOutput.hiddenChars, 500);
    assert.match(cappedOutput.text, /500 more chars/);

    const hugeReasoning = `${"old-".repeat(4000)}FINAL_CONCLUSION`;
    const cappedReasoning = truncateTextForDisplay(
      hugeReasoning,
      STEPS_LOG_DISPLAY_LIMITS.maxReasoningChars,
      true,
    );
    assert.equal(cappedReasoning.truncated, true);
    assert.match(cappedReasoning.text, /earlier chars hidden/);
    assert.ok(cappedReasoning.text.endsWith("FINAL_CONCLUSION"));
  });

  it("parses bar, multi-series line/area, and pie/donut chart JSON specs cleanly", () => {
    const bar = parseChartSpec(
      JSON.stringify({
        type: "bar",
        title: "Latency Comparison",
        unit: "ms",
        data: [
          { label: "Before", value: 180 },
          { label: "After", value: 42 },
        ],
      }),
    );
    assert.equal(bar.ok, true);
    if (bar.ok) {
      assert.equal(bar.spec.type, "bar");
      assert.deepEqual(bar.spec.labels, ["Before", "After"]);
      assert.deepEqual(bar.spec.series[0]?.values, [180, 42]);
      assert.equal(bar.spec.unit, "ms");
    }

    const line = parseChartSpec(
      JSON.stringify({
        type: "line",
        title: "Throughput",
        labels: ["W1", "W2", "W3"],
        series: [
          { name: "Main", values: [120, 160, 210] },
          { name: "Worker", values: [90, 110] },
        ],
      }),
    );
    assert.equal(line.ok, true);
    if (line.ok) {
      assert.equal(line.spec.type, "line");
      assert.equal(line.spec.series.length, 2);
      assert.deepEqual(line.spec.series[1]?.values, [90, 110, 0]);
    }

    const donut = parseChartSpec(
      JSON.stringify({
        type: "donut",
        labels: ["API", "UI", "DB"],
        values: [50, 30, 20],
      }),
    );
    assert.equal(donut.ok, true);
    if (donut.ok) {
      assert.equal(donut.spec.type, "donut");
      assert.deepEqual(donut.spec.series[0]?.values, [50, 30, 20]);
    }

    assert.equal(parseChartSpec("{").ok, false);
    assert.equal(
      parseChartSpec(JSON.stringify({ type: "radar", data: [{ label: "a", value: 1 }] })).ok,
      false,
    );
    assert.equal(parseChartSpec(JSON.stringify({ type: "bar", data: [] })).ok, false);
    assert.equal(formatChartValue(1_250_000, "tok"), "1.3M tok");
    assert.equal(formatChartValue(42.5, "ms"), "42.5 ms");
  });
});
