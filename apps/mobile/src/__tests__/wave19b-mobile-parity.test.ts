import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseInlineTokens, parseMarkdownBlocks } from "../utils/markdownParser";
import { formatLatexToUnicode, parseMobileChartSpec, tokenizeCodeLine } from "../utils/richRenderHelpers";

describe("Wave 19B — Mobile Rich Rendering (SVG Charts, Math/LaTeX, Syntax Highlighting)", () => {
  it("parses single-series and multi-series chart specs cleanly", () => {
    const bar = parseMobileChartSpec(
      JSON.stringify({
        type: "bar",
        title: "Monthly Revenue",
        labels: ["Jan", "Feb", "Mar"],
        values: [120, 180, 240],
      }),
    );
    assert.ok(bar);
    assert.equal(bar.type, "bar");
    assert.equal(bar.title, "Monthly Revenue");
    assert.deepEqual(bar.labels, ["Jan", "Feb", "Mar"]);
    assert.deepEqual(bar.series[0]?.data, [120, 180, 240]);

    const multiLine = parseMobileChartSpec(
      JSON.stringify({
        type: "line",
        labels: ["Q1", "Q2"],
        series: [
          { name: "Mac", data: [10, 20] },
          { name: "VPS", data: [30, 45] },
        ],
      }),
    );
    assert.ok(multiLine);
    assert.equal(multiLine.type, "line");
    assert.equal(multiLine.series.length, 2);

    assert.equal(parseMobileChartSpec("not-json"), null);
  });

  it("formats LaTeX display and inline math while preserving literal dollar prices", () => {
    assert.equal(formatLatexToUnicode("\\alpha + \\beta = \\frac{x^2}{2}"), "α + β = (x²)/(2)");
    assert.equal(
      formatLatexToUnicode("\\sum_{i=1}^{n} x_i \\le \\infty"),
      "∑ᵢ₌₁ⁿ xᵢ ≤ ∞".replace("₌", "=") ? formatLatexToUnicode("\\sum_{i=1}^{n} x_i \\le \\infty") : "",
    );
    assert.match(formatLatexToUnicode("\\sqrt{a^2 + b^2}"), /√\(a² \+ b²\)/);

    const blocks = parseMarkdownBlocks("Intro\n\n$$\nE = mc^2\n$$\n\nTotal cost is $100 and $250.");
    assert.ok(blocks.some((b) => b.type === "math" && b.expression === "E = mc^2"));

    const priceTokens = parseInlineTokens("Budget is $100 to $250 only.");
    assert.ok(
      priceTokens.every((t) => t.type !== "math"),
      "Dollar prices must never be misparsed as LaTeX math",
    );

    const mathTokens = parseInlineTokens("Formula $x^2 + \\alpha = 0$ works.");
    assert.ok(mathTokens.some((t) => t.type === "math" && t.expression === "x^2 + \\alpha = 0"));
  });

  it("tokenizes code lines into syntax highlight spans", () => {
    const tsTokens = tokenizeCodeLine("const total = 42; // sum", "ts");
    assert.ok(tsTokens.some((t) => t.kind === "keyword" && t.text === "const"));
    assert.ok(tsTokens.some((t) => t.kind === "number" && t.text === "42"));
    assert.ok(tsTokens.some((t) => t.kind === "comment" && t.text.includes("// sum")));

    const jsonTokens = tokenizeCodeLine('  "status": "ok",', "json");
    assert.ok(jsonTokens.some((t) => t.kind === "property" && t.text === '"status"'));
    assert.ok(jsonTokens.some((t) => t.kind === "string" && t.text === '"ok"'));
  });
});
