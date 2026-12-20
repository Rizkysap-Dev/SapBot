export interface MobileChartSeries {
  name: string;
  data: number[];
}

export interface MobileChartSpec {
  type: "bar" | "line" | "pie";
  title?: string;
  labels: string[];
  series: MobileChartSeries[];
}

/**
 * Parses a fenced `chart` JSON block into a validated SVG chart specification.
 * Supports both simple `{ type, title, labels, values }` and multi-series
 * `{ type, title, labels, series: [{ name, data }] }` formats.
 */
export function parseMobileChartSpec(rawJson: string): MobileChartSpec | null {
  const trimmed = rawJson.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const rawType = String(parsed.type ?? "bar").toLowerCase();
    const type: MobileChartSpec["type"] =
      rawType === "line" ? "line" : rawType === "pie" || rawType === "donut" ? "pie" : "bar";
    const title = typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : undefined;

    let labels: string[] = [];
    if (Array.isArray(parsed.labels)) {
      labels = parsed.labels.map((l) => String(l ?? ""));
    } else if (Array.isArray(parsed.data)) {
      labels = parsed.data.map((row, idx) => {
        if (row && typeof row === "object") {
          const rec = row as Record<string, unknown>;
          return String(rec.label ?? rec.name ?? rec.x ?? `#${idx + 1}`);
        }
        return `#${idx + 1}`;
      });
    }

    const series: MobileChartSeries[] = [];
    if (Array.isArray(parsed.series)) {
      for (const s of parsed.series) {
        if (!s || typeof s !== "object") continue;
        const rec = s as Record<string, unknown>;
        const arr = Array.isArray(rec.data) ? rec.data : Array.isArray(rec.values) ? rec.values : null;
        if (!arr) continue;
        const nums = arr.map((v) => {
          const n = Number(v);
          return Number.isFinite(n) ? n : 0;
        });
        if (nums.length > 0) {
          series.push({
            name:
              typeof rec.name === "string" && rec.name.trim()
                ? rec.name.trim()
                : `Series ${series.length + 1}`,
            data: nums,
          });
        }
      }
    } else if (Array.isArray(parsed.values)) {
      const nums = parsed.values.map((v) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
      });
      if (nums.length > 0) {
        series.push({ name: title ?? "Value", data: nums });
      }
    } else if (Array.isArray(parsed.data)) {
      const nums = parsed.data.map((row) => {
        if (row && typeof row === "object") {
          const rec = row as Record<string, unknown>;
          const n = Number(rec.value ?? rec.y ?? rec.count ?? 0);
          return Number.isFinite(n) ? n : 0;
        }
        const n = Number(row);
        return Number.isFinite(n) ? n : 0;
      });
      if (nums.length > 0) {
        series.push({ name: title ?? "Value", data: nums });
      }
    }

    if (series.length === 0) return null;
    const maxLen = Math.max(labels.length, ...series.map((s) => s.data.length));
    if (maxLen === 0) return null;
    while (labels.length < maxLen) {
      labels.push(`#${labels.length + 1}`);
    }
    return { type, title, labels: labels.slice(0, maxLen), series };
  } catch {
    return null;
  }
}

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  [/\\alpha\b/g, "α"],
  [/\\beta\b/g, "β"],
  [/\\gamma\b/g, "γ"],
  [/\\delta\b/g, "δ"],
  [/\\Delta\b/g, "Δ"],
  [/\\epsilon\b|\\varepsilon\b/g, "ε"],
  [/\\theta\b/g, "θ"],
  [/\\lambda\b/g, "λ"],
  [/\\mu\b/g, "μ"],
  [/\\pi\b/g, "π"],
  [/\\sigma\b/g, "σ"],
  [/\\Sigma\b|\\sum\b/g, "∑"],
  [/\\prod\b/g, "∏"],
  [/\\int\b/g, "∫"],
  [/\\omega\b/g, "ω"],
  [/\\Omega\b/g, "Ω"],
  [/\\infty\b/g, "∞"],
  [/\\pm\b/g, "±"],
  [/\\times\b/g, "×"],
  [/\\cdot\b/g, "·"],
  [/\\div\b/g, "÷"],
  [/\\neq\b|\\ne\b/g, "≠"],
  [/\\leq\b|\\le\b/g, "≤"],
  [/\\geq\b|\\ge\b/g, "≥"],
  [/\\approx\b/g, "≈"],
  [/\\equiv\b/g, "≡"],
  [/\\to\b|\\rightarrow\b/g, "→"],
  [/\\leftarrow\b/g, "←"],
  [/\\Rightarrow\b/g, "⇒"],
  [/\\Leftrightarrow\b/g, "⇔"],
  [/\\in\b/g, "∈"],
  [/\\notin\b/g, "∉"],
  [/\\subset\b/g, "⊂"],
  [/\\cup\b/g, "∪"],
  [/\\cap\b/g, "∩"],
  [/\\forall\b/g, "∀"],
  [/\\exists\b/g, "∃"],
  [/\\partial\b/g, "∂"],
  [/\\nabla\b/g, "∇"],
];

const SUPERSCRIPT_MAP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  n: "ⁿ",
  i: "ⁱ",
};

const SUBSCRIPT_MAP: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  i: "ᵢ",
  n: "ₙ",
  x: "ₓ",
};

function mapChars(text: string, table: Record<string, string>): string | null {
  let out = "";
  for (const ch of text) {
    const mapped = table[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

/**
 * Formats LaTeX math expressions into crisp Unicode mathematical typography
 * for fast native mobile rendering without WebView layout jumps.
 */
export function formatLatexToUnicode(rawExpr: string): string {
  let out = rawExpr.trim();
  // \frac{a}{b} -> (a)/(b)
  out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)");
  // \sqrt{x} -> √(x)
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
  // \text{...} or \mathrm{...}
  out = out.replace(/\\(?:text|mathrm|mathbf|mathit)\{([^{}]+)\}/g, "$1");
  out = out.replace(/\\left|\\right/g, "");

  for (const [pattern, replacement] of LATEX_SYMBOLS) {
    out = out.replace(pattern, replacement);
  }

  // Superscripts ^{...} or ^x
  out = out.replace(/\^\{([^{}]+)\}|\^([0-9n+-i])/g, (full, braced?: string, single?: string) => {
    const raw = braced ?? single ?? "";
    const mapped = mapChars(raw, SUPERSCRIPT_MAP);
    return mapped ?? full;
  });

  // Subscripts _{...} or _x
  out = out.replace(/_\{([^{}]+)\}|_([0-9inx+-])/g, (full, braced?: string, single?: string) => {
    const raw = braced ?? single ?? "";
    const mapped = mapChars(raw, SUBSCRIPT_MAP);
    return mapped ?? full;
  });

  return out.replace(/\s+/g, " ").trim();
}

export type CodeTokenKind = "plain" | "keyword" | "string" | "comment" | "number" | "property";

export interface CodeSyntaxToken {
  kind: CodeTokenKind;
  text: string;
}

const KEYWORD_SET = new Set([
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "def",
  "default",
  "delete",
  "elif",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "fn",
  "for",
  "from",
  "func",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "interface",
  "let",
  "match",
  "new",
  "none",
  "null",
  "of",
  "package",
  "private",
  "pub",
  "public",
  "raise",
  "readonly",
  "return",
  "select",
  "static",
  "struct",
  "switch",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "where",
  "while",
  "with",
  "yield",
]);

const CODE_TOKEN_REGEX =
  /(\/\/.*$|#.*$|--.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/gm;

/**
 * Lightweight syntax highlighter tokenizer for Mobile code blocks.
 * Produces deterministic colored spans for comments, strings, numbers, and keywords.
 */
export function tokenizeCodeLine(line: string, language = ""): CodeSyntaxToken[] {
  if (!line) return [{ kind: "plain", text: "" }];
  const lowerLang = language.trim().toLowerCase();
  const allowHashComment =
    lowerLang === "py" ||
    lowerLang === "python" ||
    lowerLang === "sh" ||
    lowerLang === "bash" ||
    lowerLang === "zsh" ||
    lowerLang === "yaml" ||
    lowerLang === "yml" ||
    lowerLang === "toml";
  const allowDashComment = lowerLang === "sql";

  const tokens: CodeSyntaxToken[] = [];
  let lastIndex = 0;
  CODE_TOKEN_REGEX.lastIndex = 0;

  for (;;) {
    const match = CODE_TOKEN_REGEX.exec(line);
    if (!match) break;
    const text = match[0];
    const start = match.index;
    if (start > lastIndex) {
      tokens.push({ kind: "plain", text: line.slice(lastIndex, start) });
    }

    let kind: CodeTokenKind = "plain";
    if (text.startsWith("//")) {
      kind = "comment";
    } else if (text.startsWith("#")) {
      kind = allowHashComment ? "comment" : "plain";
    } else if (text.startsWith("--")) {
      kind = allowDashComment ? "comment" : "plain";
    } else if (text.startsWith('"') || text.startsWith("'") || text.startsWith("`")) {
      kind =
        lowerLang === "json" &&
        line
          .slice(start + text.length)
          .trimStart()
          .startsWith(":")
          ? "property"
          : "string";
    } else if (/^\d/.test(text)) {
      kind = "number";
    } else if (KEYWORD_SET.has(text.toLowerCase())) {
      kind = "keyword";
    }

    tokens.push({ kind, text });
    lastIndex = start + text.length;
  }

  if (lastIndex < line.length) {
    tokens.push({ kind: "plain", text: line.slice(lastIndex) });
  }
  return tokens.length > 0 ? tokens : [{ kind: "plain", text: line }];
}
