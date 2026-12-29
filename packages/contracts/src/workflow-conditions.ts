/**
 * Safe workflow Condition node expression validation and evaluation.
 *
 * Documented operator semantics:
 * - `notempty` (case-insensitive):
 *   - `v2` semantics: strictly non-empty (`input.trim().length > 0`). Values such as
 *     `"no"`, `"false"`, `"tidak"`, `"gagal"`, `"error"`, and `"OK"` all return `true`;
 *     only empty or whitespace-only strings return `false`.
 *   - `legacy` semantics (preserved for existing un-versioned workflows): retains historical
 *     truthy filtering (`false|no|0|none|fail|failed|rejected`) while still normalizing case
 *     (`notEmpty`/`NOTEMPTY`) and rejecting malformed operator arguments.
 * - `truthy` (case-insensitive, or empty expression `""`):
 *   - `v2` semantics: non-empty and not a falsy/negative sentinel (`false`, `no`, `0`,
 *     `none`, `null`, `fail`, `failed`, `rejected`, `error`, `tidak`, `gagal`, `batal`, `ditolak`).
 *   - `legacy` semantics: non-empty and not in the legacy English falsy set.
 * - `equals:<expected>`: case-insensitive trimmed equality; requires a non-empty argument.
 * - `contains:<substring>`: case-insensitive substring match; requires a non-empty argument.
 * - `minlen:<non-negative integer>`: trimmed length >= integer threshold; rejects non-numeric/negative args.
 * - `regex:<pattern>`: case-insensitive ReDoS-guarded regex; rejects empty, invalid, or unsafe patterns.
 * - Plain text without a recognized `op:` prefix: case-insensitive substring match.
 */

export type WorkflowConditionSemantics = "legacy" | "v2";

export type WorkflowConditionOperator =
  | "notempty"
  | "truthy"
  | "equals"
  | "contains"
  | "regex"
  | "minlen"
  | "substring";

export interface WorkflowConditionPreviewSample {
  input: string;
  matched: boolean;
}

export interface WorkflowConditionValidationResult {
  valid: boolean;
  operator: WorkflowConditionOperator;
  semantics: WorkflowConditionSemantics;
  normalizedExpr: string;
  error?: string;
  warning?: string;
  preview: WorkflowConditionPreviewSample[];
}

const MAX_CONDITION_REGEX_LENGTH = 256;
const MAX_CONDITION_REGEX_INPUT = 8_192;

const LEGACY_FALSY_PATTERN = /^(false|no|0|none|fail|failed|rejected)$/i;
const V2_FALSY_PATTERN = /^(false|no|0|none|null|fail|failed|rejected|error|tidak|gagal|batal|ditolak)$/i;

export const WORKFLOW_CONDITION_PREVIEW_INPUTS: readonly string[] = [
  "",
  "no",
  "false",
  "tidak",
  "error",
  "gagal",
  "OK",
];

function readTrailingQuantifier(
  pattern: string,
  idx: number,
): { hasRepetition: boolean; endIdx: number } | null {
  const ch = pattern[idx];
  if (ch === "+" || ch === "*") {
    const endIdx = pattern[idx + 1] === "?" || pattern[idx + 1] === "+" ? idx + 2 : idx + 1;
    return { hasRepetition: true, endIdx };
  }
  if (ch === "?") {
    const endIdx = pattern[idx + 1] === "?" ? idx + 2 : idx + 1;
    return { hasRepetition: false, endIdx };
  }
  if (ch === "{") {
    const braceClose = pattern.indexOf("}", idx + 1);
    if (braceClose > idx + 1) {
      const inner = pattern.slice(idx + 1, braceClose);
      if (/^\d+(?:,\d*)?$/.test(inner)) {
        const [minStr, maxStr] = inner.split(",");
        const min = Number(minStr);
        const hasRepetition = maxStr === "" || Number(maxStr ?? min) > 1 || min > 1;
        const endIdx = pattern[braceClose + 1] === "?" ? braceClose + 2 : braceClose + 1;
        return { hasRepetition, endIdx };
      }
    }
  }
  return null;
}

export function isUnsafeRegexPattern(pattern: string): boolean {
  if (pattern.length > MAX_CONDITION_REGEX_LENGTH) return true;
  if (/\\[1-9]|\\k</.test(pattern)) return true;

  const stack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [];
  let inCharClass = false;
  let consecutiveWildcards = 0;

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (!ch) continue;
    if (ch === "\\") {
      consecutiveWildcards = 0;
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      consecutiveWildcards = 0;
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      consecutiveWildcards = 0;
      stack.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === "|") {
      consecutiveWildcards = 0;
      const top = stack[stack.length - 1];
      if (top) top.hasAlternation = true;
      continue;
    }
    if (ch === ")") {
      consecutiveWildcards = 0;
      const frame = stack.pop();
      const quant = readTrailingQuantifier(pattern, i + 1);
      if (quant) {
        if (quant.hasRepetition && frame && (frame.hasQuantifier || frame.hasAlternation)) {
          return true;
        }
        const parent = stack[stack.length - 1];
        if (parent && (quant.hasRepetition || frame?.hasQuantifier)) {
          parent.hasQuantifier = true;
        }
        i = quant.endIdx - 1;
      } else if (frame?.hasQuantifier) {
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
      }
      continue;
    }
    if (ch === ".") {
      const quant = readTrailingQuantifier(pattern, i + 1);
      if (quant?.hasRepetition) {
        consecutiveWildcards += 1;
        if (consecutiveWildcards >= 2) return true;
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
        i = quant.endIdx - 1;
        continue;
      }
    }
    const quant = readTrailingQuantifier(pattern, i + 1);
    if (quant) {
      if (quant.hasRepetition) {
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
      }
      i = quant.endIdx - 1;
    } else if (ch !== "^" && ch !== "$") {
      consecutiveWildcards = 0;
    }
  }

  return false;
}

export function evaluateWorkflowCondition(
  expr: string,
  input: string,
  options?: { semantics?: WorkflowConditionSemantics },
): boolean {
  const semantics: WorkflowConditionSemantics = options?.semantics ?? "legacy";
  const trimmed = expr.trim();
  const lower = trimmed.toLowerCase();
  const trimmedInput = input.trim();

  if (!trimmed || lower === "truthy") {
    const falsyRx = semantics === "v2" ? V2_FALSY_PATTERN : LEGACY_FALSY_PATTERN;
    return trimmedInput.length > 0 && !falsyRx.test(trimmedInput);
  }
  if (lower === "notempty") {
    if (semantics === "v2") {
      return trimmedInput.length > 0;
    }
    return trimmedInput.length > 0 && !LEGACY_FALSY_PATTERN.test(trimmedInput);
  }
  if (lower.startsWith("equals:")) {
    const expected = trimmed.slice(7).trim();
    if (!expected) return false;
    return trimmedInput.toLowerCase() === expected.toLowerCase();
  }
  if (lower.startsWith("contains:")) {
    const needle = trimmed.slice(9).trim();
    if (!needle) return false;
    return input.toLowerCase().includes(needle.toLowerCase());
  }
  if (lower.startsWith("regex:")) {
    const pattern = trimmed.slice(6).trim();
    if (!pattern) return false;
    if (isUnsafeRegexPattern(pattern)) {
      return false;
    }
    try {
      const rx = new RegExp(pattern, "i");
      return rx.test(input.slice(0, MAX_CONDITION_REGEX_INPUT));
    } catch {
      return false;
    }
  }
  if (lower.startsWith("minlen:")) {
    const rawThreshold = trimmed.slice(7).trim();
    if (!/^\d+$/.test(rawThreshold)) return false;
    const threshold = Number.parseInt(rawThreshold, 10);
    if (!Number.isSafeInteger(threshold) || threshold < 0) return false;
    return trimmedInput.length >= threshold;
  }
  return input.toLowerCase().includes(lower);
}

export function validateWorkflowConditionExpression(
  expr: string,
  semantics: WorkflowConditionSemantics = "v2",
  sampleInputs: readonly string[] = WORKFLOW_CONDITION_PREVIEW_INPUTS,
): WorkflowConditionValidationResult {
  const trimmed = expr.trim();
  const lower = trimmed.toLowerCase();
  const buildPreview = () =>
    sampleInputs.map((sample) => ({
      input: sample,
      matched: evaluateWorkflowCondition(trimmed, sample, { semantics }),
    }));

  if (!trimmed || lower === "truthy") {
    return {
      valid: true,
      operator: "truthy",
      semantics,
      normalizedExpr: "truthy",
      preview: buildPreview(),
    };
  }
  if (lower === "notempty") {
    return {
      valid: true,
      operator: "notempty",
      semantics,
      normalizedExpr: "notempty",
      ...(semantics === "legacy"
        ? {
            warning:
              "Legacy v1 semantics treat 'notempty' as truthy (rejecting 'false'/'no'). Upgrade this node to v2 for strict non-empty behavior.",
          }
        : {}),
      preview: buildPreview(),
    };
  }
  if (lower.startsWith("equals:")) {
    const expected = trimmed.slice(7).trim();
    if (!expected) {
      return {
        valid: false,
        operator: "equals",
        semantics,
        normalizedExpr: trimmed,
        error: "Operator 'equals:' requires a non-empty comparison value (e.g. equals:OK).",
        preview: buildPreview(),
      };
    }
    return {
      valid: true,
      operator: "equals",
      semantics,
      normalizedExpr: `equals:${expected}`,
      preview: buildPreview(),
    };
  }
  if (lower.startsWith("contains:")) {
    const needle = trimmed.slice(9).trim();
    if (!needle) {
      return {
        valid: false,
        operator: "contains",
        semantics,
        normalizedExpr: trimmed,
        error: "Operator 'contains:' requires a non-empty search text (e.g. contains:ERROR).",
        preview: buildPreview(),
      };
    }
    return {
      valid: true,
      operator: "contains",
      semantics,
      normalizedExpr: `contains:${needle}`,
      preview: buildPreview(),
    };
  }
  if (lower.startsWith("minlen:")) {
    const rawThreshold = trimmed.slice(7).trim();
    if (!/^\d+$/.test(rawThreshold)) {
      return {
        valid: false,
        operator: "minlen",
        semantics,
        normalizedExpr: trimmed,
        error: "Operator 'minlen:' requires a non-negative integer threshold (e.g. minlen:20).",
        preview: buildPreview(),
      };
    }
    return {
      valid: true,
      operator: "minlen",
      semantics,
      normalizedExpr: `minlen:${rawThreshold}`,
      preview: buildPreview(),
    };
  }
  if (lower.startsWith("regex:")) {
    const pattern = trimmed.slice(6).trim();
    if (!pattern) {
      return {
        valid: false,
        operator: "regex",
        semantics,
        normalizedExpr: trimmed,
        error: "Operator 'regex:' requires a non-empty regular expression pattern.",
        preview: buildPreview(),
      };
    }
    if (isUnsafeRegexPattern(pattern)) {
      return {
        valid: false,
        operator: "regex",
        semantics,
        normalizedExpr: trimmed,
        error:
          "Regex pattern rejected by safety guard (nested quantifiers, backreferences, or length > 256).",
        preview: buildPreview(),
      };
    }
    try {
      new RegExp(pattern, "i");
    } catch (err) {
      return {
        valid: false,
        operator: "regex",
        semantics,
        normalizedExpr: trimmed,
        error: `Invalid regex syntax: ${err instanceof Error ? err.message : "malformed pattern"}`,
        preview: buildPreview(),
      };
    }
    return {
      valid: true,
      operator: "regex",
      semantics,
      normalizedExpr: `regex:${pattern}`,
      preview: buildPreview(),
    };
  }
  return {
    valid: true,
    operator: "substring",
    semantics,
    normalizedExpr: trimmed,
    preview: buildPreview(),
  };
}
