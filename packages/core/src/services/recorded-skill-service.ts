import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type {
  ApplyRecordedSkillRepairInput,
  BrowserActionInput,
  BrowserRecordedAction,
  RecordedBrowserPlaybook,
  RecordedBrowserPlaybookStep,
  RecordedSkillParameter,
  RecordedSkillRepairPatch,
  RecordedSkillStepLog,
  RunRecordedBrowserSkillInput,
  RunRecordedBrowserSkillResult,
  SaveRecordedBrowserSkillInput,
  SaveRecordedBrowserSkillResult,
  SkillStudioDetail,
} from "@sapbot/contracts";
import { RecordedBrowserPlaybookSchema } from "@sapbot/contracts";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import { getSkillStudioDetail, saveSkillStudioContent } from "./skill-studio.js";

const PLAYBOOK_FENCE_OPEN = "```json sapbot-browser-playbook";
const PLAYBOOK_FENCE_REGEX = /```json\s+sapbot-browser-playbook\r?\n([\s\S]*?)\r?\n```/;
const PLAYWRIGHT_FENCE_REGEX = /```ts\s+sapbot-playwright-script\r?\n([\s\S]*?)\r?\n```/;
const TEMPLATE_VAR_REGEX = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function deriveParameterKey(action: BrowserRecordedAction, index: number, used: Set<string>): string {
  const candidates: string[] = [];
  if (action.label?.trim()) {
    candidates.push(action.label.trim());
  }
  if (action.selector) {
    const attrMatch = action.selector.match(/(?:name|aria-label|placeholder|data-testid)=["']([^"']+)["']/i);
    if (attrMatch?.[1]) candidates.push(attrMatch[1]);
    const idMatch = action.selector.match(/^#([a-zA-Z0-9_-]+)/);
    if (idMatch?.[1]) candidates.push(idMatch[1]);
  }
  const baseRaw = candidates[0] ?? `input_${index + 1}`;
  let base = baseRaw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  if (!base || /^\d/.test(base)) {
    base = `input_${base || index + 1}`;
  }
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

/**
 * Compiles raw recorded browser actions into a deterministic parameterized playbook
 * with fallback selectors and automatic variable extraction for typed fields.
 */
export function buildPlaybookFromRecordedActions(params: {
  actions: readonly BrowserRecordedAction[];
  startUrl?: string;
  profileId?: string;
  explicitParameters?: readonly RecordedSkillParameter[];
}): RecordedBrowserPlaybook {
  const usedKeys = new Set<string>((params.explicitParameters ?? []).map((p) => p.key));
  const parameters: RecordedSkillParameter[] = [...(params.explicitParameters ?? [])];
  const steps: RecordedBrowserPlaybookStep[] = [];

  const firstNav = params.actions.find((a) => a.kind === "navigate" && a.url);
  const resolvedStartUrl = firstNav?.url ?? params.startUrl?.trim() ?? null;

  let typeSeq = 0;
  for (const raw of params.actions) {
    // Deduplicate redundant consecutive navigate steps to the exact same URL
    const prev = steps[steps.length - 1];
    if (raw.kind === "navigate" && raw.url && prev?.kind === "navigate" && prev.url === raw.url) {
      continue;
    }

    let paramKey: string | null = null;
    let stepValue = raw.value ?? null;
    if (raw.kind === "type" && raw.selector) {
      const isMaskedSecret = raw.value === "•••";
      if (isMaskedSecret) {
        const key = deriveParameterKey(raw, typeSeq, usedKeys);
        parameters.push({
          key,
          label: raw.label?.trim() || `Secret (${key})`,
          defaultValue: "",
          sensitive: true,
        });
        paramKey = key;
        stepValue = `{{${key}}}`;
      } else if (raw.value && raw.value.trim().length > 0) {
        // Check if caller already provided a matching parameter by defaultValue
        const existingParam = parameters.find(
          (p) => !p.sensitive && p.defaultValue === raw.value && p.key.length > 0,
        );
        if (existingParam) {
          paramKey = existingParam.key;
          stepValue = `{{${existingParam.key}}}`;
        } else {
          const key = deriveParameterKey(raw, typeSeq, usedKeys);
          parameters.push({
            key,
            label: raw.label?.trim() || key.replace(/_/g, " "),
            defaultValue: raw.value,
            sensitive: false,
          });
          paramKey = key;
          stepValue = `{{${key}}}`;
        }
      }
      typeSeq += 1;
    }

    steps.push({
      stepIndex: steps.length,
      kind: raw.kind,
      selector: raw.selector ?? null,
      fallbackSelectors: (raw.fallbackSelectors ?? []).slice(0, 6),
      label: raw.label ?? null,
      url: raw.url ?? null,
      value: stepValue,
      paramKey,
    });
  }

  return RecordedBrowserPlaybookSchema.parse({
    version: 1,
    startUrl: resolvedStartUrl,
    ...(params.profileId?.trim() ? { profileId: params.profileId.trim() } : {}),
    parameters,
    steps,
  });
}

/**
 * Generates a clean, parameterized Playwright script with fallback selector resolution
 * and per-step checkpoint logging from a RecordedBrowserPlaybook.
 */
export function buildParameterizedPlaywrightScript(
  playbook: RecordedBrowserPlaybook,
  skillName: string,
): string {
  const lines: string[] = [
    'import type { Page } from "playwright-core";',
    "",
    `export interface ${skillName.replace(/[^a-zA-Z0-9]+/g, "") || "RecordedSkill"}Params {`,
  ];

  for (const param of playbook.parameters) {
    lines.push(`  ${JSON.stringify(param.key)}?: string; // ${param.label}`);
  }
  lines.push("}", "");
  lines.push("const DEFAULTS: Record<string, string> = {");
  for (const param of playbook.parameters) {
    const defVal = param.sensitive ? "" : param.defaultValue;
    lines.push(`  ${JSON.stringify(param.key)}: ${JSON.stringify(defVal)},`);
  }
  lines.push("};", "");

  lines.push(
    "async function resolveSelector(page: Page, primary: string, fallbacks: string[]): Promise<string> {",
    "  for (const candidate of [primary, ...fallbacks]) {",
    "    if (!candidate) continue;",
    "    const count = await page.locator(candidate).count().catch(() => 0);",
    "    if (count > 0) return candidate;",
    "  }",
    "  return primary;",
    "}",
    "",
    "export async function runRecordedSkill(",
    "  page: Page,",
    "  input: Record<string, string> = {},",
    "  resumeFromStep = 0,",
    "): Promise<void> {",
    "  const vars = { ...DEFAULTS, ...input };",
    "  const interpolate = (raw: string) =>",
    "    raw.replace(/\\{\\{\\s*([a-zA-Z0-9_-]+)\\s*\\}\\}/g, (_, k) => vars[k] ?? '');",
  );

  for (const step of playbook.steps) {
    lines.push(`  if (resumeFromStep <= ${step.stepIndex}) {`);
    if (step.kind === "navigate" && step.url) {
      lines.push(
        `    await page.goto(interpolate(${JSON.stringify(step.url)}), { waitUntil: "domcontentloaded" });`,
      );
    } else if (step.kind === "click" && step.selector) {
      lines.push(
        `    const sel = await resolveSelector(page, ${JSON.stringify(step.selector)}, ${JSON.stringify(step.fallbackSelectors)});`,
        "    await page.locator(sel).first().click();",
      );
    } else if (step.kind === "type" && step.selector) {
      lines.push(
        `    const sel = await resolveSelector(page, ${JSON.stringify(step.selector)}, ${JSON.stringify(step.fallbackSelectors)});`,
        `    await page.locator(sel).first().fill(interpolate(${JSON.stringify(step.value ?? "")}));`,
      );
    } else if (step.kind === "submit" && step.selector) {
      lines.push(
        `    const sel = await resolveSelector(page, ${JSON.stringify(step.selector)}, ${JSON.stringify(step.fallbackSelectors)});`,
        '    await page.locator(sel).first().press("Enter");',
      );
    } else if (step.kind === "keypress" && step.value) {
      lines.push(`    await page.keyboard.press(${JSON.stringify(step.value)});`);
    } else if (step.kind === "wait") {
      lines.push(`    await page.waitForTimeout(${step.waitMs ?? 500});`);
    }
    lines.push("  }");
  }

  lines.push("}");
  return lines.join("\n");
}

function escapeYamlScalar(value: string): string {
  const clean = value.replace(/\r?\n/g, " ").trim();
  if (/[:#[\]{}&*!|>'"%@`]/.test(clean) || clean.length === 0) {
    return JSON.stringify(clean);
  }
  return clean;
}

/**
 * Renders the full deterministic SKILL.md document wrapping a RecordedBrowserPlaybook
 * and its parameterized Playwright reference script.
 */
export function renderRecordedBrowserSkillMarkdown(params: {
  slug: string;
  name: string;
  description: string;
  playbook: RecordedBrowserPlaybook;
}): string {
  const pwScript = buildParameterizedPlaywrightScript(params.playbook, params.name);
  const paramLines =
    params.playbook.parameters.length > 0
      ? params.playbook.parameters.map(
          (p) =>
            `- \`${p.key}\` — ${p.label}${p.sensitive ? " *(sensitive — pass at runtime or use autofill_vault)*" : p.defaultValue ? ` (default: \`${p.defaultValue.slice(0, 80)}\`)` : ""}`,
        )
      : ["- *(No runtime parameters — runs identically every time)*"];

  const stepChecklist = params.playbook.steps.map((s) => {
    const idx = s.stepIndex + 1;
    if (s.kind === "navigate") return `${idx}. **Navigate** → \`${s.url ?? ""}\``;
    if (s.kind === "click") {
      return `${idx}. **Click** ${s.label ? `"${s.label}" ` : ""}(\`${s.selector ?? ""}\`)`;
    }
    if (s.kind === "type") {
      return `${idx}. **Type** \`${s.value ?? ""}\` into ${s.label ? `"${s.label}" ` : ""}(\`${s.selector ?? ""}\`)`;
    }
    if (s.kind === "submit") return `${idx}. **Submit** (\`${s.selector ?? ""}\`)`;
    if (s.kind === "keypress") return `${idx}. **Keypress** \`${s.value ?? ""}\``;
    return `${idx}. **Wait** ${s.waitMs ?? 500}ms`;
  });

  return [
    "---",
    `name: ${escapeYamlScalar(params.name)}`,
    `description: ${escapeYamlScalar(params.description)}`,
    "kind: recorded-browser",
    "---",
    "",
    `# ${params.name}`,
    "",
    params.description,
    "",
    "## Deterministic Execution (0 LLM Tokens Per Click)",
    "",
    "Run this recorded browser workflow deterministically using the `run_recorded_browser_skill` tool (discoverable via `tool_search`) instead of step-by-step LLM `browser_action` snapshots.",
    "",
    "- **Checkpointing:** If step `N` fails, resume from `resumeFromStep: N` without repeating prior steps.",
    "- **Auto-Repair:** When a website CSS selector changes, `run_recorded_browser_skill` automatically attempts fallback selectors and 1-step DOM Auto-Repair, returning a ready-to-apply patch (`patch_recorded_browser_skill`).",
    "",
    "## Parameters",
    "",
    ...paramLines,
    "",
    "## Recorded Steps",
    "",
    ...stepChecklist,
    "",
    "## Deterministic Playbook Definition",
    "",
    PLAYBOOK_FENCE_OPEN,
    JSON.stringify(params.playbook, null, 2),
    "```",
    "",
    "## Generated Playwright Reference Script",
    "",
    "```ts sapbot-playwright-script",
    pwScript,
    "```",
    "",
  ].join("\n");
}

/**
 * Extracts a validated RecordedBrowserPlaybook from a SKILL.md document, if present.
 */
export function parseRecordedBrowserPlaybook(skillContent: string): RecordedBrowserPlaybook | null {
  const match = skillContent.match(PLAYBOOK_FENCE_REGEX);
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return RecordedBrowserPlaybookSchema.parse(parsed);
  } catch {
    return null;
  }
}

/**
 * Replaces the embedded playbook JSON and Playwright script inside SKILL.md with patched selectors.
 */
export function applyPatchesToRecordedSkillMarkdown(params: {
  skillContent: string;
  skillName: string;
  patches: readonly RecordedSkillRepairPatch[];
}): { patchedContent: string; updatedPlaybook: RecordedBrowserPlaybook } {
  const playbook = parseRecordedBrowserPlaybook(params.skillContent);
  if (!playbook) {
    throw new Error("Target SKILL.md does not contain a sapbot-browser-playbook block.");
  }

  const patchByStep = new Map<number, RecordedSkillRepairPatch>();
  for (const patch of params.patches) {
    patchByStep.set(patch.stepIndex, patch);
  }

  const updatedSteps: RecordedBrowserPlaybookStep[] = playbook.steps.map((step) => {
    const patch = patchByStep.get(step.stepIndex);
    if (!patch) return step;
    const prevFallbacks = step.fallbackSelectors.filter(
      (sel) => sel !== patch.newSelector && sel !== patch.oldSelector,
    );
    const nextFallbacks =
      patch.oldSelector && patch.oldSelector !== patch.newSelector
        ? [patch.oldSelector, ...prevFallbacks].slice(0, 6)
        : prevFallbacks;
    return {
      ...step,
      selector: patch.newSelector,
      fallbackSelectors: nextFallbacks,
      ...(patch.matchedLabel && !step.label ? { label: patch.matchedLabel } : {}),
    };
  });

  const updatedPlaybook: RecordedBrowserPlaybook = {
    ...playbook,
    steps: updatedSteps,
  };

  let patchedContent = params.skillContent.replace(
    PLAYBOOK_FENCE_REGEX,
    `${PLAYBOOK_FENCE_OPEN}\n${JSON.stringify(updatedPlaybook, null, 2)}\n\`\`\``,
  );

  const nextPwScript = buildParameterizedPlaywrightScript(updatedPlaybook, params.skillName);
  if (PLAYWRIGHT_FENCE_REGEX.test(patchedContent)) {
    patchedContent = patchedContent.replace(
      PLAYWRIGHT_FENCE_REGEX,
      `\`\`\`ts sapbot-playwright-script\n${nextPwScript}\n\`\`\``,
    );
  }

  return { patchedContent, updatedPlaybook };
}

/**
 * Saves recorded browser actions into a deterministic SKILL.md + sibling playbook.json + script.pw.ts
 * using Skill Studio's security scanner and rollback revision ledger.
 */
export function saveRecordedBrowserSkill(params: {
  input: SaveRecordedBrowserSkillInput;
  workspaceManager: WorkspaceManager;
  agentWorkspaceById: (agentId: string) => string | null;
  allAgentWorkspaces: readonly string[];
}): SaveRecordedBrowserSkillResult {
  const slug = normalizeSlug(params.input.slug);
  if (!slug) {
    throw new Error("A valid skill slug is required.");
  }
  const name =
    params.input.name?.trim() || slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const playbook = buildPlaybookFromRecordedActions({
    actions: params.input.actions,
    startUrl: params.input.startUrl,
    profileId: params.input.profileId,
    explicitParameters: params.input.parameters,
  });
  const description =
    params.input.description?.trim() ||
    `Deterministic recorded browser workflow (${playbook.steps.length} steps${playbook.startUrl ? ` on ${playbook.startUrl}` : ""}). Runs with 0 LLM tokens per click and auto-repairs drifted selectors.`;

  const content = renderRecordedBrowserSkillMarkdown({
    slug,
    name,
    description,
    playbook,
  });

  const detail = saveSkillStudioContent({
    input: {
      slug,
      ...(params.input.agentId ? { agentId: params.input.agentId } : {}),
      content,
      note: params.input.note ?? `Recorded from browser (${playbook.steps.length} deterministic steps)`,
    },
    workspaceManager: params.workspaceManager,
    agentWorkspaceById: params.agentWorkspaceById,
    allAgentWorkspaces: params.allAgentWorkspaces,
  });

  const skillDir = path.dirname(detail.path);
  mkdirSync(skillDir, { recursive: true });
  const playbookJsonPath = path.join(skillDir, "playbook.json");
  const playwrightScriptPath = path.join(skillDir, "script.pw.ts");
  writeFileSync(playbookJsonPath, `${JSON.stringify(playbook, null, 2)}\n`, "utf8");
  writeFileSync(playwrightScriptPath, `${buildParameterizedPlaywrightScript(playbook, name)}\n`, "utf8");

  return {
    detail,
    playbook,
    playwrightScriptPath,
    playbookJsonPath,
  };
}

function interpolateTemplate(raw: string | null, vars: Record<string, string>): string {
  if (!raw) return "";
  return raw.replace(TEMPLATE_VAR_REGEX, (_match, key: string) => vars[key] ?? "");
}

interface SnapshotElementLike {
  index?: number;
  tag?: string;
  role?: string;
  text?: string;
  selector?: string;
  ariaLabel?: string;
  placeholder?: string;
  name?: string;
  type?: string;
}

function tokenizeWords(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Deterministic DOM Auto-Repair matcher: scores live interactive elements against
 * a failed step's label, kind, and prior selector tokens to recover from UI refactors
 * without burning LLM tokens when a clear semantic match exists.
 */
export function findBestAutoRepairCandidate(
  step: RecordedBrowserPlaybookStep,
  elements: readonly SnapshotElementLike[],
): { selector: string; matchedLabel: string | null; confidence: number } | null {
  const stepTokens = new Set<string>([
    ...tokenizeWords(step.label ?? ""),
    ...tokenizeWords(step.selector ?? ""),
    ...step.fallbackSelectors.flatMap((s) => tokenizeWords(s)),
  ]);
  // Remove noisy CSS tokens
  for (const noise of [
    "nth",
    "type",
    "div",
    "span",
    "data",
    "testid",
    "aria",
    "label",
    "placeholder",
    "name",
  ]) {
    stepTokens.delete(noise);
  }

  const expectsInput = step.kind === "type";
  const expectsClickable = step.kind === "click" || step.kind === "submit";

  let best: { selector: string; matchedLabel: string | null; score: number } | null = null;

  for (const el of elements) {
    const selector = typeof el.selector === "string" ? el.selector.trim() : "";
    if (!selector || selector === step.selector) continue;

    const tag = String(el.tag ?? "").toLowerCase();
    const role = String(el.role ?? "").toLowerCase();
    const isInput =
      tag === "input" || tag === "textarea" || tag === "select" || role === "textbox" || role === "combobox";
    const isClickable =
      tag === "button" ||
      tag === "a" ||
      role === "button" ||
      role === "link" ||
      role === "menuitem" ||
      tag === "input";

    if (expectsInput && !isInput) continue;
    if (expectsClickable && !isClickable && !isInput) continue;

    const candidateText = [el.text, el.ariaLabel, el.placeholder, el.name]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .join(" ")
      .trim();
    const candidateLower = candidateText.toLowerCase();
    const labelLower = (step.label ?? "").trim().toLowerCase();

    let score = 0;

    // Exact or substring label match gets highest weight
    if (labelLower && candidateLower) {
      if (candidateLower === labelLower) {
        score += 0.72;
      } else if (candidateLower.includes(labelLower) || labelLower.includes(candidateLower)) {
        score += 0.56;
      }
    }

    // Token overlap across label + selector attributes
    const candTokens = new Set<string>([...tokenizeWords(candidateText), ...tokenizeWords(selector)]);
    if (stepTokens.size > 0 && candTokens.size > 0) {
      let overlap = 0;
      for (const tok of stepTokens) {
        if (candTokens.has(tok)) overlap += 1;
      }
      const jaccard = overlap / Math.max(stepTokens.size, 1);
      score += jaccard * 0.4;
    }

    // Compatible element type boost
    if (expectsInput && isInput) score += 0.12;
    if (expectsClickable && (tag === "button" || role === "button" || tag === "a")) score += 0.1;

    const clamped = Math.min(0.99, Number(score.toFixed(2)));
    if (clamped >= 0.45 && (!best || clamped > best.score)) {
      best = {
        selector,
        matchedLabel: candidateText ? candidateText.slice(0, 140) : null,
        score: clamped,
      };
    }
  }

  return best
    ? {
        selector: best.selector,
        matchedLabel: best.matchedLabel,
        confidence: best.score,
      }
    : null;
}

function isBrowserResultError(res: Record<string, unknown> | null | undefined): string | null {
  if (!res) return "Empty browser response.";
  if (typeof res.error === "string" && res.error.trim().length > 0) return res.error.trim();
  if (res.ok === false) return String(res.message ?? "Browser action failed.");
  return null;
}

function extractSnapshotElements(res: Record<string, unknown>): SnapshotElementLike[] {
  if (Array.isArray(res.elements)) {
    return res.elements as SnapshotElementLike[];
  }
  const snap = res.snapshot as Record<string, unknown> | undefined;
  if (snap && Array.isArray(snap.elements)) {
    return snap.elements as SnapshotElementLike[];
  }
  return [];
}

export type RecordedSkillBrowserExecutor = (
  input: BrowserActionInput,
  agentId?: string,
) => Promise<Record<string, unknown>>;

export type RecordedSkillLlmRepairResolver = (params: {
  agentId: string;
  step: RecordedBrowserPlaybookStep;
  elements: readonly SnapshotElementLike[];
}) => Promise<{ selector: string; matchedLabel?: string | null } | null>;

/**
 * Executes a saved recorded browser SKILL.md deterministically (0 LLM tokens per step),
 * supporting parameter substitution, per-step checkpoints (`resumeFromStep`),
 * fallback selector failover, and 1-step DOM Auto-Repair with patch generation.
 */
export async function runRecordedBrowserSkill(params: {
  input: RunRecordedBrowserSkillInput;
  workspaceManager: WorkspaceManager;
  agentWorkspaceById: (agentId: string) => string | null;
  allAgentWorkspaces: readonly string[];
  executeBrowserAction: RecordedSkillBrowserExecutor;
  resolveLlmRepair?: RecordedSkillLlmRepairResolver;
}): Promise<RunRecordedBrowserSkillResult> {
  const startedAt = Date.now();
  const detail = getSkillStudioDetail({
    skillPath: params.input.skillPath,
    workspaceManager: params.workspaceManager,
    agentWorkspaces: params.allAgentWorkspaces,
  });

  const playbook = parseRecordedBrowserPlaybook(detail.content);
  if (!playbook) {
    return {
      ok: false,
      skillPath: detail.path,
      slug: detail.slug,
      completedSteps: 0,
      totalSteps: 0,
      failedAtStep: 0,
      resumeFromStep: params.input.resumeFromStep,
      durationMs: Math.max(0, Date.now() - startedAt),
      llmTokensUsed: 0,
      stepLogs: [],
      repairedPatches: [],
      suggestedPatchedSkillContent: null,
      patchApplied: false,
      error: "This skill does not contain a deterministic sapbot-browser-playbook block.",
    };
  }

  const mergedVars: Record<string, string> = {};
  for (const p of playbook.parameters) {
    if (!p.sensitive) {
      mergedVars[p.key] = p.defaultValue;
    }
  }
  for (const [k, v] of Object.entries(params.input.variables ?? {})) {
    mergedVars[k] = v;
  }

  const effectiveProfileId = params.input.profileId?.trim() || playbook.profileId || undefined;
  const tabId = params.input.tabId?.trim() || undefined;
  const resumeFrom = Math.max(0, params.input.resumeFromStep ?? 0);
  const stepLogs: RecordedSkillStepLog[] = [];
  const repairedPatches: RecordedSkillRepairPatch[] = [];
  let completedSteps = 0;
  let failedAtStep: number | null = null;
  let runError: string | null = null;

  const execStepWithSelector = async (
    step: RecordedBrowserPlaybookStep,
    selectorOverride?: string,
  ): Promise<Record<string, unknown>> => {
    const sel = selectorOverride ?? step.selector ?? undefined;
    if (step.kind === "navigate") {
      const targetUrl = interpolateTemplate(step.url, mergedVars);
      return params.executeBrowserAction(
        {
          action: "navigate",
          url: targetUrl,
          ...(tabId ? { tabId } : {}),
          ...(effectiveProfileId ? { profileId: effectiveProfileId } : {}),
        },
        params.input.agentId,
      );
    }
    if (step.kind === "click") {
      return params.executeBrowserAction(
        {
          action: "click",
          selector: sel,
          ...(tabId ? { tabId } : {}),
          ...(effectiveProfileId ? { profileId: effectiveProfileId } : {}),
        },
        params.input.agentId,
      );
    }
    if (step.kind === "type") {
      const text = interpolateTemplate(step.value, mergedVars);
      return params.executeBrowserAction(
        {
          action: "type",
          selector: sel,
          text,
          clearFirst: true,
          submit: false,
          ...(tabId ? { tabId } : {}),
          ...(effectiveProfileId ? { profileId: effectiveProfileId } : {}),
        },
        params.input.agentId,
      );
    }
    if (step.kind === "submit") {
      return params.executeBrowserAction(
        {
          action: "type",
          selector: sel,
          text: "",
          clearFirst: false,
          submit: true,
          ...(tabId ? { tabId } : {}),
          ...(effectiveProfileId ? { profileId: effectiveProfileId } : {}),
        },
        params.input.agentId,
      );
    }
    if (step.kind === "wait") {
      return params.executeBrowserAction(
        {
          action: "wait",
          waitMs: step.waitMs ?? 500,
          ...(tabId ? { tabId } : {}),
          ...(effectiveProfileId ? { profileId: effectiveProfileId } : {}),
        },
        params.input.agentId,
      );
    }
    // Real keyboard key press (Enter, Tab, Escape, ArrowDown, etc.)
    const rawKey = step.value ? interpolateTemplate(step.value, mergedVars).trim() : "Enter";
    const keyName = rawKey || "Enter";
    return params.executeBrowserAction(
      {
        action: "keypress",
        text: keyName,
        ...(sel ? { selector: sel } : {}),
        ...(tabId ? { tabId } : {}),
        ...(effectiveProfileId ? { profileId: effectiveProfileId } : {}),
      },
      params.input.agentId,
    );
  };

  for (const step of playbook.steps) {
    if (step.stepIndex < resumeFrom) {
      stepLogs.push({
        stepIndex: step.stepIndex,
        kind: step.kind,
        status: "skipped",
        selectorUsed: step.selector,
        durationMs: 0,
        error: null,
      });
      completedSteps += 1;
      continue;
    }

    const stepStart = Date.now();
    let stepErr: string | null = null;
    try {
      const primaryRes = await execStepWithSelector(step);
      stepErr = isBrowserResultError(primaryRes);
    } catch (err) {
      stepErr = err instanceof Error ? err.message : String(err);
    }

    if (!stepErr) {
      stepLogs.push({
        stepIndex: step.stepIndex,
        kind: step.kind,
        status: "ok",
        selectorUsed: step.selector,
        durationMs: Math.max(0, Date.now() - stepStart),
        error: null,
      });
      completedSteps += 1;
      continue;
    }

    // Selector-based step failed — attempt Tier 2 fallback selectors + Tier 3 DOM Auto-Repair
    const isSelectorStep =
      (step.kind === "click" || step.kind === "type" || step.kind === "submit") && Boolean(step.selector);

    let repaired = false;
    if (isSelectorStep && step.selector && params.input.autoRepair !== false) {
      // Tier 2: recorded fallback selectors
      for (const fallbackSel of step.fallbackSelectors) {
        if (!fallbackSel || fallbackSel === step.selector) continue;
        try {
          const fbRes = await execStepWithSelector(step, fallbackSel);
          if (!isBrowserResultError(fbRes)) {
            repairedPatches.push({
              stepIndex: step.stepIndex,
              oldSelector: step.selector,
              newSelector: fallbackSel,
              matchedLabel: step.label,
              strategy: "fallback_selector",
              confidence: 0.95,
            });
            stepLogs.push({
              stepIndex: step.stepIndex,
              kind: step.kind,
              status: "repaired",
              selectorUsed: fallbackSel,
              durationMs: Math.max(0, Date.now() - stepStart),
              error: null,
            });
            completedSteps += 1;
            repaired = true;
            break;
          }
        } catch {
          // Try next fallback
        }
      }

      // Tier 3: live 1-step DOM snapshot Auto-Repair
      if (!repaired) {
        try {
          const snapRes = await params.executeBrowserAction(
            {
              action: "snapshot",
              ...(tabId ? { tabId } : {}),
              ...(effectiveProfileId ? { profileId: effectiveProfileId } : {}),
            },
            params.input.agentId,
          );
          const elements = extractSnapshotElements(snapRes);
          let candidate = findBestAutoRepairCandidate(step, elements);
          let strategy: RecordedSkillRepairPatch["strategy"] = "dom_heuristic";

          if (!candidate && params.resolveLlmRepair && params.input.agentId && elements.length > 0) {
            const llmChoice = await params.resolveLlmRepair({
              agentId: params.input.agentId,
              step,
              elements: elements.slice(0, 40),
            });
            if (llmChoice?.selector) {
              candidate = {
                selector: llmChoice.selector,
                matchedLabel: llmChoice.matchedLabel ?? step.label,
                confidence: 0.78,
              };
              strategy = "llm_repair";
            }
          }

          if (candidate) {
            const repairRes = await execStepWithSelector(step, candidate.selector);
            if (!isBrowserResultError(repairRes)) {
              repairedPatches.push({
                stepIndex: step.stepIndex,
                oldSelector: step.selector,
                newSelector: candidate.selector,
                matchedLabel: candidate.matchedLabel,
                strategy,
                confidence: candidate.confidence,
              });
              stepLogs.push({
                stepIndex: step.stepIndex,
                kind: step.kind,
                status: "repaired",
                selectorUsed: candidate.selector,
                durationMs: Math.max(0, Date.now() - stepStart),
                error: null,
              });
              completedSteps += 1;
              repaired = true;
            }
          }
        } catch {
          // Auto-repair failed; fall through to step failure with checkpoint preserved
        }
      }
    }

    if (!repaired) {
      failedAtStep = step.stepIndex;
      runError = `Step ${step.stepIndex + 1} (${step.kind}${step.selector ? ` ${step.selector}` : ""}) failed: ${stepErr}`;
      stepLogs.push({
        stepIndex: step.stepIndex,
        kind: step.kind,
        status: "failed",
        selectorUsed: step.selector,
        durationMs: Math.max(0, Date.now() - stepStart),
        error: stepErr,
      });
      break;
    }
  }

  let suggestedPatchedSkillContent: string | null = null;
  let patchApplied = false;

  if (repairedPatches.length > 0) {
    const patched = applyPatchesToRecordedSkillMarkdown({
      skillContent: detail.content,
      skillName: detail.name,
      patches: repairedPatches,
    });
    suggestedPatchedSkillContent = patched.patchedContent;

    if (params.input.autoApplyRepair && failedAtStep === null) {
      applyRecordedSkillRepairPatch({
        input: {
          skillPath: detail.path,
          patches: repairedPatches,
          note: `Auto-repaired ${repairedPatches.length} drifted selector(s) during replay`,
        },
        workspaceManager: params.workspaceManager,
        agentWorkspaceById: params.agentWorkspaceById,
        allAgentWorkspaces: params.allAgentWorkspaces,
      });
      patchApplied = true;
    }
  }

  return {
    ok: failedAtStep === null,
    skillPath: detail.path,
    slug: detail.slug,
    completedSteps,
    totalSteps: playbook.steps.length,
    failedAtStep,
    resumeFromStep: failedAtStep ?? 0,
    durationMs: Math.max(0, Date.now() - startedAt),
    llmTokensUsed: 0,
    stepLogs,
    repairedPatches,
    suggestedPatchedSkillContent,
    patchApplied,
    error: runError,
  };
}

/**
 * Applies Auto-Repair selector patches to a recorded browser SKILL.md and updates its
 * sibling `playbook.json` and `script.pw.ts` with an atomic Skill Studio rollback snapshot.
 */
export function applyRecordedSkillRepairPatch(params: {
  input: ApplyRecordedSkillRepairInput;
  workspaceManager: WorkspaceManager;
  agentWorkspaceById: (agentId: string) => string | null;
  allAgentWorkspaces: readonly string[];
}): SkillStudioDetail {
  const detail = getSkillStudioDetail({
    skillPath: params.input.skillPath,
    workspaceManager: params.workspaceManager,
    agentWorkspaces: params.allAgentWorkspaces,
  });
  const { patchedContent, updatedPlaybook } = applyPatchesToRecordedSkillMarkdown({
    skillContent: detail.content,
    skillName: detail.name,
    patches: params.input.patches,
  });

  const saved = saveSkillStudioContent({
    input: {
      skillPath: detail.path,
      content: patchedContent,
      note:
        params.input.note ??
        `Auto-repaired ${params.input.patches.length} drifted selector(s) in recorded browser skill`,
    },
    workspaceManager: params.workspaceManager,
    agentWorkspaceById: params.agentWorkspaceById,
    allAgentWorkspaces: params.allAgentWorkspaces,
  });

  const skillDir = path.dirname(saved.path);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    path.join(skillDir, "playbook.json"),
    `${JSON.stringify(updatedPlaybook, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(
    path.join(skillDir, "script.pw.ts"),
    `${buildParameterizedPlaywrightScript(updatedPlaybook, saved.name)}\n`,
    "utf8",
  );

  return saved;
}
