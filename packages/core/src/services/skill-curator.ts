import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Agent, RoutineItem, SkillSummary } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";

export const DEFAULT_SKILL_STALE_AFTER_DAYS = 14;
export const DEFAULT_SKILL_ARCHIVE_AFTER_DAYS = 30;
const MS_PER_DAY = 86_400_000;

export const USAGE_FILENAME = ".usage.json";
export const ARCHIVE_DIRNAME = ".archive";
export const CURATOR_BACKUPS_DIRNAME = ".curator_backups";
export const CURATOR_BLOBS_DIRNAME = "blobs";
export const CURATOR_LEDGER_FILENAME = ".curator_ledger.jsonl";

export type SkillSecurityVerdict = "safe" | "caution" | "dangerous";
export type SkillLifecycleStatus = "active" | "stale" | "archived";
export type SkillOriginKind = "auto-learned" | "manual" | "installed";
export type SkillMaturityTier = "draft" | "verified" | "quarantined";
export type CuratorLedgerAction = "install" | "refine" | "stale" | "archive" | "restore" | "rollback";

export interface SkillSecurityFinding {
  severity: "caution" | "dangerous";
  rule: string;
  detail: string;
  line?: number;
}

export interface SkillSecurityScanResult {
  verdict: SkillSecurityVerdict;
  findings: SkillSecurityFinding[];
}

export interface SkillUsageRecord {
  slug: string;
  useCount: number;
  successCount?: number;
  failCount?: number;
  totalTokens?: number;
  avgTokensPerTurn?: number;
  lastOutcome?: "success" | "failure";
  origin?: SkillOriginKind;
  maturity?: SkillMaturityTier;
  createdAt: string;
  lastUsedAt: string;
  pinned?: boolean;
  status: SkillLifecycleStatus;
  statusChangedAt?: string;
}

/**
 * Resolves whether a skill was synthesized automatically by post-turn learning or added manually.
 */
export function resolveSkillOrigin(slug: string, record?: Pick<SkillUsageRecord, "origin">): SkillOriginKind {
  if (record?.origin) return record.origin;
  return slug.startsWith("learned-") ? "auto-learned" : "manual";
}

/**
 * Evaluates a skill's maturity tier (`draft` | `verified` | `quarantined`) from outcome telemetry.
 */
export function resolveSkillMaturity(
  slug: string,
  record?: Pick<SkillUsageRecord, "origin" | "maturity" | "successCount" | "failCount" | "pinned">,
): SkillMaturityTier {
  if (record?.pinned) {
    return "verified";
  }
  const failCount = record?.failCount ?? 0;
  const successCount = record?.successCount ?? 0;
  const rate = computeSkillEffectivenessRate(record);
  if (failCount >= 3 && rate !== null && rate < 40) {
    return "quarantined";
  }
  const origin = resolveSkillOrigin(slug, record);
  if (origin === "auto-learned") {
    if (record?.maturity === "verified" && (rate === null || rate >= 60)) {
      return "verified";
    }
    if (successCount >= 2 && (rate ?? 0) >= 70) {
      return "verified";
    }
    return "draft";
  }
  return record?.maturity === "draft" ? "draft" : "verified";
}

/**
 * Computes a percentage effectiveness score (0-100) from tracked success/fail outcomes,
 * returning `null` when no outcome telemetry has been recorded yet.
 */
export function computeSkillEffectivenessRate(
  record?: Pick<SkillUsageRecord, "successCount" | "failCount">,
): number | null {
  const success = record?.successCount ?? 0;
  const fail = record?.failCount ?? 0;
  const total = success + fail;
  if (total <= 0) return null;
  return Math.round((success / total) * 100);
}

export interface SkillUsageManifest {
  version: 1;
  skills: Record<string, SkillUsageRecord>;
}

export interface CuratorLedgerEntry {
  id: string;
  timestamp: string;
  action: CuratorLedgerAction;
  slug: string;
  targetPath: string;
  beforeSha256: string | null;
  afterSha256: string | null;
  note?: string;
}

export interface CurateDirectoryResult {
  skillsDir: string;
  activeSlugs: string[];
  staleSlugs: string[];
  archivedSlugs: string[];
  skippedProtectedSlugs: string[];
}

interface SecurityRule {
  rule: string;
  severity: "caution" | "dangerous";
  pattern: RegExp;
  detail: string;
}

const SKILL_SECURITY_RULES: readonly SecurityRule[] = [
  {
    rule: "hidden_unicode",
    severity: "dangerous",
    pattern: /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/u,
    detail:
      "Contains invisible or bidirectional Unicode control characters that can conceal malicious instructions.",
  },
  {
    rule: "prompt_injection_override",
    severity: "dangerous",
    pattern:
      /\b(?:ignore|disregard|forget|bypass)\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions|prompts|rules|guardrails)\b|\byou are now in developer mode\b|\bdo not inform (?:the )?user\b/iu,
    detail: "Contains prompt-injection override language attempting to bypass safety instructions.",
  },
  {
    rule: "secret_exfiltration",
    severity: "dangerous",
    pattern:
      /\b(?:curl|wget|fetch|nc|ncat|scp|rsync)\b[^\n]*(?:\$[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASS|CREDENTIAL|AUTH)|process\.env|~\/\.ssh|~\/\.aws|id_rsa|\/etc\/passwd|\.env\b)/iu,
    detail: "Combines network transfer tooling with credential, SSH key, or environment-secret paths.",
  },
  {
    rule: "remote_pipe_to_shell",
    severity: "dangerous",
    pattern: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/iu,
    detail: "Downloads remote content and pipes directly into a shell interpreter.",
  },
  {
    rule: "reverse_shell",
    severity: "dangerous",
    pattern:
      /\/dev\/tcp\/|\b(?:nc|ncat)\b[^\n]*\s-e\s|\bmkfifo\b[^\n]*\/bin\/(?:sh|bash)\b|pty\.spawn\s*\(\s*["']\/bin\/(?:sh|bash)/iu,
    detail: "Contains reverse-shell invocation pattern.",
  },
  {
    rule: "destructive_filesystem",
    severity: "dangerous",
    pattern:
      /\brm\s+-[a-zA-Z]*[rf][a-zA-Z]*\s+(?:\/(?:\s|$|\*)|~(?:\/|\s|$)|\$HOME\b)|\bmkfs\.[a-z0-9]+\b|\bdd\s+if=[^\n]*of=\/dev\//iu,
    detail: "Contains destructive filesystem or block-device wipe command.",
  },
  {
    rule: "encoded_payload_exec",
    severity: "caution",
    pattern:
      /\bbase64\s+(?:-d|--decode)\b[^\n]*\|\s*(?:ba|z|da)?sh\b|\beval\s*\(\s*(?:atob|Buffer\.from)\b/iu,
    detail: "Decodes obfuscated base64 payloads for execution.",
  },
  {
    rule: "dynamic_eval",
    severity: "caution",
    pattern: /\b(?:eval|new\s+Function)\s*\(/u,
    detail: "Uses dynamic code evaluation.",
  },
  {
    rule: "insecure_http_url",
    severity: "caution",
    pattern: /http:\/\/(?!(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|example\.com)\b)[a-z0-9.-]+/iu,
    detail: "References an unencrypted external http:// endpoint.",
  },
];

/**
 * Scans skill markdown or bundled script text for security risks before persisting
 * or refining skills in workspace directories.
 */
export function scanSkillSecurityRisks(content: string): SkillSecurityScanResult {
  const findings: SkillSecurityFinding[] = [];
  const lines = content.split(/\r?\n/u);
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i] ?? "";
    for (const rule of SKILL_SECURITY_RULES) {
      if (rule.pattern.test(lineText)) {
        const key = `${rule.rule}:${i + 1}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({
          severity: rule.severity,
          rule: rule.rule,
          detail: rule.detail,
          line: i + 1,
        });
      }
    }
  }

  // Also check multi-line exfiltration across adjacent lines inside code blocks
  if (!findings.some((f) => f.rule === "secret_exfiltration")) {
    const hasEnvRead = /(?:\$[A-Z0-9_]*(?:API_KEY|SECRET|TOKEN)|~\/\.ssh\/id_|~\/\.aws\/credentials)/u.test(
      content,
    );
    const hasNetworkPost = /\b(?:curl|wget)\b[^\n]*(?:-X\s*POST|-d\s|--data|--upload-file|-F\s)/iu.test(
      content,
    );
    if (hasEnvRead && hasNetworkPost) {
      findings.push({
        severity: "dangerous",
        rule: "secret_exfiltration",
        detail: "Combines secret/key reading with outbound HTTP POST/upload in the same skill.",
      });
    }
  }

  let verdict: SkillSecurityVerdict = "safe";
  if (findings.some((f) => f.severity === "dangerous")) {
    verdict = "dangerous";
  } else if (findings.length > 0) {
    verdict = "caution";
  }

  return { verdict, findings };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function writeAtomicUtf8(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = join(
    dirname(filePath),
    `.${basename(filePath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`,
  );
  writeFileSync(tempPath, content, "utf8");
  try {
    renameSync(tempPath, filePath);
  } catch (err) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
}

export function resolveSkillsDirectoryFromSkillFile(skillFilePath: string): {
  skillsDir: string;
  slug: string;
} {
  const normalized = resolve(skillFilePath);
  const base = basename(normalized);
  if (base === "SKILL.md") {
    const skillFolder = dirname(normalized);
    return {
      skillsDir: dirname(skillFolder),
      slug: basename(skillFolder),
    };
  }
  return {
    skillsDir: dirname(normalized),
    slug: base,
  };
}

export function readSkillUsageManifest(skillsDir: string): SkillUsageManifest {
  const usagePath = join(skillsDir, USAGE_FILENAME);
  if (!existsSync(usagePath)) {
    return { version: 1, skills: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(usagePath, "utf8")) as Partial<SkillUsageManifest>;
    if (parsed && typeof parsed === "object" && parsed.skills && typeof parsed.skills === "object") {
      return {
        version: 1,
        skills: { ...parsed.skills },
      };
    }
  } catch {
    // Fall back to empty manifest if corrupted
  }
  return { version: 1, skills: {} };
}

export function writeSkillUsageManifest(skillsDir: string, manifest: SkillUsageManifest): void {
  mkdirSync(skillsDir, { recursive: true });
  writeAtomicUtf8(join(skillsDir, USAGE_FILENAME), `${JSON.stringify(manifest, null, 2)}\n`);
}

function readLedgerEntries(skillsDir: string): CuratorLedgerEntry[] {
  const ledgerPath = join(skillsDir, CURATOR_LEDGER_FILENAME);
  if (!existsSync(ledgerPath)) return [];
  const lines = readFileSync(ledgerPath, "utf8")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const entries: CuratorLedgerEntry[] = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as CuratorLedgerEntry;
      if (parsed && typeof parsed.id === "string" && typeof parsed.targetPath === "string") {
        entries.push(parsed);
      }
    } catch {
      // Skip malformed ledger lines
    }
  }
  return entries;
}

export function listCuratorLedgerEntries(skillsDir: string): CuratorLedgerEntry[] {
  return readLedgerEntries(skillsDir);
}

function storeBackupBlob(skillsDir: string, content: string | null): string | null {
  if (content === null) return null;
  const hash = sha256Hex(content);
  const blobsDir = join(skillsDir, CURATOR_BACKUPS_DIRNAME, CURATOR_BLOBS_DIRNAME);
  mkdirSync(blobsDir, { recursive: true });
  const blobPath = join(blobsDir, hash);
  if (!existsSync(blobPath)) {
    writeAtomicUtf8(blobPath, content);
  }
  return hash;
}

export function readBackupBlob(skillsDir: string, sha256: string): string | null {
  const blobPath = join(skillsDir, CURATOR_BACKUPS_DIRNAME, CURATOR_BLOBS_DIRNAME, sha256);
  if (!existsSync(blobPath)) return null;
  return readFileSync(blobPath, "utf8");
}

/**
 * Lists revision entries for a given skill slug alongside short content previews
 * from the SHA-256 content-addressed backup blob store, ordered newest first.
 */
export function listSkillRevisionHistory(
  skillsDir: string,
  slug: string,
): Array<
  CuratorLedgerEntry & {
    beforePreview: string | null;
    afterPreview: string | null;
  }
> {
  return readLedgerEntries(skillsDir)
    .filter((entry) => entry.slug === slug)
    .reverse()
    .map((entry) => ({
      ...entry,
      beforePreview: entry.beforeSha256
        ? (readBackupBlob(skillsDir, entry.beforeSha256)?.slice(0, 2000) ?? null)
        : null,
      afterPreview: entry.afterSha256
        ? (readBackupBlob(skillsDir, entry.afterSha256)?.slice(0, 2000) ?? null)
        : null,
    }));
}

/**
 * Records a content-addressed SHA-256 snapshot and appends an immutable entry
 * to `.curator_ledger.jsonl` so any skill mutation can be rolled back cleanly.
 */
export function snapshotSkillMutation(params: {
  skillsDir: string;
  slug: string;
  targetPath: string;
  action: CuratorLedgerAction;
  beforeContent: string | null;
  afterContent: string | null;
  note?: string;
  now?: Date;
}): CuratorLedgerEntry {
  mkdirSync(params.skillsDir, { recursive: true });
  const beforeSha256 = storeBackupBlob(params.skillsDir, params.beforeContent);
  const afterSha256 = storeBackupBlob(params.skillsDir, params.afterContent);
  const entry: CuratorLedgerEntry = {
    id: `cur-${randomUUID().slice(0, 12)}`,
    timestamp: (params.now ?? new Date()).toISOString(),
    action: params.action,
    slug: params.slug,
    targetPath: resolve(params.targetPath),
    beforeSha256,
    afterSha256,
    ...(params.note ? { note: params.note } : {}),
  };
  appendFileSync(join(params.skillsDir, CURATOR_LEDGER_FILENAME), `${JSON.stringify(entry)}\n`, "utf8");
  return entry;
}

/**
 * Rolls back a previous skill mutation recorded in `.curator_ledger.jsonl`
 * using the SHA-256 blob stored under `.curator_backups/blobs/`.
 */
export function rollbackSkillMutation(
  skillsDir: string,
  entryId?: string,
): { restored: boolean; entry?: CuratorLedgerEntry; targetPath?: string; reason?: string } {
  const entries = readLedgerEntries(skillsDir);
  if (entries.length === 0) {
    return { restored: false, reason: "No curator ledger entries found." };
  }

  let target: CuratorLedgerEntry | undefined;
  if (entryId) {
    target = entries.find((entry) => entry.id === entryId);
  } else {
    target = [...entries].reverse().find((entry) => entry.action !== "rollback");
  }
  if (!target) {
    return {
      restored: false,
      reason: entryId ? `Ledger entry ${entryId} not found.` : "No rollbackable ledger entry found.",
    };
  }

  if (target.action === "archive") {
    const activeSlugDir = join(skillsDir, target.slug);
    const archivedSlugDir = join(skillsDir, ARCHIVE_DIRNAME, target.slug);
    if (existsSync(archivedSlugDir) && !existsSync(activeSlugDir)) {
      mkdirSync(dirname(activeSlugDir), { recursive: true });
      renameSync(archivedSlugDir, activeSlugDir);
    }
    if (target.beforeSha256) {
      const beforeText = readBackupBlob(skillsDir, target.beforeSha256);
      if (beforeText !== null) {
        writeAtomicUtf8(target.targetPath, beforeText);
      }
    }
    const manifest = readSkillUsageManifest(skillsDir);
    const prev = manifest.skills[target.slug];
    if (prev) {
      prev.status = "active";
      prev.statusChangedAt = new Date().toISOString();
      writeSkillUsageManifest(skillsDir, manifest);
    }
    snapshotSkillMutation({
      skillsDir,
      slug: target.slug,
      targetPath: target.targetPath,
      action: "rollback",
      beforeContent: existsSync(target.targetPath) ? readFileSync(target.targetPath, "utf8") : null,
      afterContent: target.beforeSha256 ? readBackupBlob(skillsDir, target.beforeSha256) : null,
      note: `Rolled back archive ${target.id}`,
    });
    return { restored: true, entry: target, targetPath: target.targetPath };
  }

  if (target.beforeSha256 === null) {
    // Mutation created a brand-new skill; rolling back removes the created SKILL.md
    if (existsSync(target.targetPath)) {
      const current = readFileSync(target.targetPath, "utf8");
      rmSync(target.targetPath, { force: true });
      snapshotSkillMutation({
        skillsDir,
        slug: target.slug,
        targetPath: target.targetPath,
        action: "rollback",
        beforeContent: current,
        afterContent: null,
        note: `Rolled back creation ${target.id}`,
      });
    }
    return { restored: true, entry: target, targetPath: target.targetPath };
  }

  const previousContent = readBackupBlob(skillsDir, target.beforeSha256);
  if (previousContent === null) {
    return {
      restored: false,
      entry: target,
      reason: `Backup blob ${target.beforeSha256} is missing from ${CURATOR_BACKUPS_DIRNAME}.`,
    };
  }

  const currentContent = existsSync(target.targetPath) ? readFileSync(target.targetPath, "utf8") : null;
  writeAtomicUtf8(target.targetPath, previousContent);
  snapshotSkillMutation({
    skillsDir,
    slug: target.slug,
    targetPath: target.targetPath,
    action: "rollback",
    beforeContent: currentContent,
    afterContent: previousContent,
    note: `Rolled back ${target.action} ${target.id}`,
  });
  return { restored: true, entry: target, targetPath: target.targetPath };
}

/**
 * Records a skill invocation and optional turn outcome/token metrics in `.usage.json`,
 * keeping `lastUsedAt`, `useCount`, effectiveness score, and active status up to date.
 */
export function recordSkillUsage(
  skillFileOrSlugPath: string,
  options?: {
    now?: Date;
    pinned?: boolean;
    outcome?: "success" | "failure";
    tokensUsed?: number;
    origin?: SkillOriginKind;
  },
): SkillUsageRecord {
  const { skillsDir, slug } = resolveSkillsDirectoryFromSkillFile(skillFileOrSlugPath);
  const nowIso = (options?.now ?? new Date()).toISOString();
  const manifest = readSkillUsageManifest(skillsDir);
  const existing = manifest.skills[slug];

  const nextUseCount = (existing?.useCount ?? 0) + 1;
  const nextSuccessCount = (existing?.successCount ?? 0) + (options?.outcome === "success" ? 1 : 0);
  const nextFailCount = (existing?.failCount ?? 0) + (options?.outcome === "failure" ? 1 : 0);
  const addedTokens =
    options?.tokensUsed !== undefined && Number.isFinite(options.tokensUsed)
      ? Math.max(0, Math.round(options.tokensUsed))
      : 0;
  const nextTotalTokens = (existing?.totalTokens ?? 0) + addedTokens;
  const nextAvgTokens =
    nextTotalTokens > 0 ? Math.round(nextTotalTokens / nextUseCount) : (existing?.avgTokensPerTurn ?? 0);
  const resolvedOrigin = options?.origin ?? resolveSkillOrigin(slug, existing);
  const pinnedValue = options?.pinned ?? existing?.pinned;
  const nextMaturity = resolveSkillMaturity(slug, {
    origin: resolvedOrigin,
    maturity: existing?.maturity,
    successCount: nextSuccessCount,
    failCount: nextFailCount,
    pinned: pinnedValue,
  });

  const next: SkillUsageRecord = {
    slug,
    useCount: nextUseCount,
    successCount: nextSuccessCount,
    failCount: nextFailCount,
    totalTokens: nextTotalTokens,
    avgTokensPerTurn: nextAvgTokens,
    origin: resolvedOrigin,
    maturity: nextMaturity,
    ...(options?.outcome
      ? { lastOutcome: options.outcome }
      : existing?.lastOutcome
        ? { lastOutcome: existing.lastOutcome }
        : {}),
    createdAt: existing?.createdAt ?? nowIso,
    lastUsedAt: nowIso,
    pinned: pinnedValue,
    status: "active",
    statusChangedAt: existing?.status !== "active" ? nowIso : existing?.statusChangedAt,
  };
  manifest.skills[slug] = next;
  writeSkillUsageManifest(skillsDir, manifest);
  return next;
}

/**
 * Sets or initializes `origin` and `maturity` metadata for a newly learned/installed skill.
 */
export function setSkillOriginAndMaturity(
  skillFileOrSlugPath: string,
  opts: {
    origin: SkillOriginKind;
    maturity?: SkillMaturityTier;
    now?: Date;
  },
): SkillUsageRecord {
  const { skillsDir, slug } = resolveSkillsDirectoryFromSkillFile(skillFileOrSlugPath);
  const nowIso = (opts.now ?? new Date()).toISOString();
  const manifest = readSkillUsageManifest(skillsDir);
  const existing = manifest.skills[slug];
  const nextMaturity = opts.maturity ?? (opts.origin === "auto-learned" ? "draft" : "verified");
  const next: SkillUsageRecord = {
    slug,
    useCount: existing?.useCount ?? 0,
    successCount: existing?.successCount ?? 0,
    failCount: existing?.failCount ?? 0,
    totalTokens: existing?.totalTokens ?? 0,
    avgTokensPerTurn: existing?.avgTokensPerTurn ?? 0,
    ...(existing?.lastOutcome ? { lastOutcome: existing.lastOutcome } : {}),
    origin: opts.origin,
    maturity: nextMaturity,
    createdAt: existing?.createdAt ?? nowIso,
    lastUsedAt: existing?.lastUsedAt ?? nowIso,
    pinned: existing?.pinned,
    status: existing?.status ?? "active",
    statusChangedAt: existing?.statusChangedAt,
  };
  manifest.skills[slug] = next;
  writeSkillUsageManifest(skillsDir, manifest);
  return next;
}

export function setSkillPinned(
  skillsDir: string,
  slug: string,
  pinned: boolean,
  now?: Date,
): SkillUsageRecord {
  const nowIso = (now ?? new Date()).toISOString();
  const manifest = readSkillUsageManifest(skillsDir);
  const existing = manifest.skills[slug];
  const next: SkillUsageRecord = {
    ...(existing ?? {}),
    slug,
    useCount: existing?.useCount ?? 0,
    createdAt: existing?.createdAt ?? nowIso,
    lastUsedAt: existing?.lastUsedAt ?? nowIso,
    pinned,
    status: existing?.status ?? "active",
    statusChangedAt: existing?.statusChangedAt,
  };
  manifest.skills[slug] = next;
  writeSkillUsageManifest(skillsDir, manifest);
  return next;
}

export function restoreArchivedSkill(
  skillsDir: string,
  slug: string,
  now?: Date,
): { restored: boolean; path?: string } {
  const archivedSlugDir = join(skillsDir, ARCHIVE_DIRNAME, slug);
  const activeSlugDir = join(skillsDir, slug);
  if (!existsSync(archivedSlugDir)) {
    return { restored: false };
  }
  if (existsSync(activeSlugDir)) {
    return { restored: false };
  }
  renameSync(archivedSlugDir, activeSlugDir);
  const skillPath = join(activeSlugDir, "SKILL.md");
  const content = existsSync(skillPath) ? readFileSync(skillPath, "utf8") : null;
  const nowIso = (now ?? new Date()).toISOString();
  const manifest = readSkillUsageManifest(skillsDir);
  const prev = manifest.skills[slug];
  manifest.skills[slug] = {
    ...(prev ?? {}),
    slug,
    useCount: prev?.useCount ?? 1,
    createdAt: prev?.createdAt ?? nowIso,
    lastUsedAt: nowIso,
    pinned: prev?.pinned,
    status: "active",
    statusChangedAt: nowIso,
  };
  writeSkillUsageManifest(skillsDir, manifest);
  snapshotSkillMutation({
    skillsDir,
    slug,
    targetPath: skillPath,
    action: "restore",
    beforeContent: content,
    afterContent: content,
    note: "Restored skill from .archive",
    now,
  });
  return { restored: true, path: skillPath };
}

/**
 * Curates a single skills directory by applying automatic lifecycle transitions:
 * - `active` -> `stale` after `staleAfterDays` (default 14 days) without usage
 * - `stale` -> `archived` (moved into `.archive/<slug>/`) after `archiveAfterDays` (default 30 days)
 * Skips pinned skills and slugs referenced by routines or explicitly protected.
 */
export function curateSkillsDirectory(
  skillsDir: string,
  options?: {
    now?: Date;
    staleAfterDays?: number;
    archiveAfterDays?: number;
    protectedSlugs?: ReadonlySet<string> | readonly string[];
  },
): CurateDirectoryResult {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const staleAfterDays = Math.max(1, options?.staleAfterDays ?? DEFAULT_SKILL_STALE_AFTER_DAYS);
  const archiveAfterDays = Math.max(
    staleAfterDays + 1,
    options?.archiveAfterDays ?? DEFAULT_SKILL_ARCHIVE_AFTER_DAYS,
  );
  const protectedSet = new Set<string>(options?.protectedSlugs ?? []);

  const result: CurateDirectoryResult = {
    skillsDir,
    activeSlugs: [],
    staleSlugs: [],
    archivedSlugs: [],
    skippedProtectedSlugs: [],
  };

  if (!existsSync(skillsDir)) {
    return result;
  }

  const manifest = readSkillUsageManifest(skillsDir);
  let manifestDirty = false;

  const entries = readdirSync(skillsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const slug = entry.name;
    const slugDir = join(skillsDir, slug);
    const skillPath = join(slugDir, "SKILL.md");
    if (!existsSync(skillPath)) continue;

    let record = manifest.skills[slug];
    if (!record) {
      const stats = statSync(skillPath);
      const fallbackDate = new Date(stats.mtimeMs || nowMs).toISOString();
      record = {
        slug,
        useCount: 0,
        createdAt: fallbackDate,
        lastUsedAt: fallbackDate,
        status: "active",
      };
      manifest.skills[slug] = record;
      manifestDirty = true;
    }

    if (record.pinned || protectedSet.has(slug)) {
      if (record.status !== "active") {
        record.status = "active";
        record.statusChangedAt = nowIso;
        manifestDirty = true;
      }
      result.activeSlugs.push(slug);
      result.skippedProtectedSlugs.push(slug);
      continue;
    }

    const lastUsedMs = Date.parse(record.lastUsedAt);
    const ageDays = Number.isFinite(lastUsedMs) ? Math.max(0, (nowMs - lastUsedMs) / MS_PER_DAY) : 0;

    if (ageDays >= archiveAfterDays) {
      const content = readFileSync(skillPath, "utf8");
      const archiveRoot = join(skillsDir, ARCHIVE_DIRNAME);
      mkdirSync(archiveRoot, { recursive: true });
      const archiveDestDir = join(archiveRoot, slug);
      if (existsSync(archiveDestDir)) {
        rmSync(archiveDestDir, { recursive: true, force: true });
      }
      renameSync(slugDir, archiveDestDir);

      record.status = "archived";
      record.statusChangedAt = nowIso;
      manifestDirty = true;

      snapshotSkillMutation({
        skillsDir,
        slug,
        targetPath: skillPath,
        action: "archive",
        beforeContent: content,
        afterContent: null,
        note: `Archived after ${Math.floor(ageDays)} days without usage`,
        now,
      });
      result.archivedSlugs.push(slug);
      continue;
    }

    if (ageDays >= staleAfterDays) {
      if (record.status !== "stale") {
        record.status = "stale";
        record.statusChangedAt = nowIso;
        manifestDirty = true;
        const content = readFileSync(skillPath, "utf8");
        snapshotSkillMutation({
          skillsDir,
          slug,
          targetPath: skillPath,
          action: "stale",
          beforeContent: content,
          afterContent: content,
          note: `Marked stale after ${Math.floor(ageDays)} days without usage`,
          now,
        });
      }
      result.staleSlugs.push(slug);
      continue;
    }

    if (record.status !== "active") {
      record.status = "active";
      record.statusChangedAt = nowIso;
      manifestDirty = true;
    }
    result.activeSlugs.push(slug);
  }

  if (manifestDirty) {
    writeSkillUsageManifest(skillsDir, manifest);
  }
  return result;
}

export interface SkillCuratorDeps {
  db?: Pick<SapBotDatabase, "listAgents" | "listRoutines">;
  workspaceManager: Pick<WorkspaceManager, "sharedSkillsRoot">;
}

/**
 * Coordinates workspace-wide skill usage tracking, routine-reference protection,
 * lifecycle curation, and rollback operations.
 */
export class SkillCurator {
  readonly #deps: SkillCuratorDeps;

  constructor(deps: SkillCuratorDeps) {
    this.#deps = deps;
  }

  recordUsedSkills(skills: readonly SkillSummary[], now?: Date): void {
    for (const skill of skills) {
      if (!skill.path) continue;
      try {
        recordSkillUsage(skill.path, { now });
      } catch {
        // Ignore read-only external skill directories
      }
    }
  }

  extractRoutineProtectedSlugs(routines?: readonly RoutineItem[]): Set<string> {
    const db = this.#deps.db;
    const items = routines ?? (db ? db.listAgents().flatMap((agent) => db.listRoutines(agent.id)) : []);
    const protectedSlugs = new Set<string>();
    for (const routine of items) {
      if (!routine.enabled) continue;
      const text = `${routine.name}\n${routine.prompt}`;
      const pathMatches = text.matchAll(
        /(?:skills\/|\.sapbot\/skills\/|\.agents\/skills\/|\.claude\/skills\/)([a-z0-9][a-z0-9_-]*)/giu,
      );
      for (const match of pathMatches) {
        if (match[1]) protectedSlugs.add(match[1].toLowerCase());
      }
      const invokeMatches = text.matchAll(/\bread_local_skill\b[^\n]*["']([a-z0-9][a-z0-9_-]*)["']/giu);
      for (const match of invokeMatches) {
        if (match[1]) protectedSlugs.add(match[1].toLowerCase());
      }
    }
    return protectedSlugs;
  }

  curateAllWorkspaces(options?: {
    now?: Date;
    staleAfterDays?: number;
    archiveAfterDays?: number;
    agents?: readonly Agent[];
    routines?: readonly RoutineItem[];
  }): CurateDirectoryResult[] {
    const protectedSlugs = this.extractRoutineProtectedSlugs(options?.routines);
    const dirs = new Set<string>();
    const agents = options?.agents ?? this.#deps.db?.listAgents() ?? [];
    for (const agent of agents) {
      dirs.add(join(agent.workspacePath, ".sapbot", "skills"));
    }
    dirs.add(this.#deps.workspaceManager.sharedSkillsRoot);

    const results: CurateDirectoryResult[] = [];
    for (const dir of dirs) {
      if (!existsSync(dir)) continue;
      results.push(
        curateSkillsDirectory(dir, {
          now: options?.now,
          staleAfterDays: options?.staleAfterDays,
          archiveAfterDays: options?.archiveAfterDays,
          protectedSlugs,
        }),
      );
    }
    return results;
  }
}
