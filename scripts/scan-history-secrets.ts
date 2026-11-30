#!/usr/bin/env bun
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

interface SecretFinding {
  commit: string;
  file: string;
  line: number;
  ruleId: string;
}

const TEST_FILE_PATTERN = /(?:^|\/)(?:__tests__\/|.*\.test\.[cm]?[jt]sx?$)/;

function isTestFixturePath(filePath: string): boolean {
  return TEST_FILE_PATTERN.test(filePath);
}

function scanWithGitleaks(): SecretFinding[] | null {
  const probe = spawnSync("gitleaks", ["version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    return null;
  }

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-secret-scan-"));
  const reportPath = path.join(tmpDir, "gitleaks-report.json");
  try {
    const res = spawnSync(
      "gitleaks",
      [
        "detect",
        "--log-opts=--all",
        "--no-banner",
        "--redact",
        "--report-format=json",
        `--report-path=${reportPath}`,
        "--exit-code=0",
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    if (res.status !== 0) {
      throw new Error(res.stderr?.trim() || `gitleaks exited with status ${res.status}`);
    }
    const raw = readFileSync(reportPath, "utf8").trim();
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as Array<{
      Commit?: string;
      File?: string;
      StartLine?: number;
      RuleID?: string;
    }>;
    return parsed.map((entry) => ({
      commit: (entry.Commit ?? "unknown").slice(0, 8),
      file: entry.File ?? "unknown",
      line: entry.StartLine ?? 0,
      ruleId: entry.RuleID ?? "unknown",
    }));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function scanWithBuiltinRegex(): Promise<SecretFinding[]> {
  const rules: Array<{ ruleId: string; regex: RegExp }> = [
    { ruleId: "private-key-header", regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
    { ruleId: "aws-access-key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
    {
      ruleId: "github-token",
      regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
    },
    { ruleId: "slack-token", regex: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/ },
    { ruleId: "provider-api-key", regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}\b/ },
    {
      ruleId: "generic-secret-assignment",
      regex: /(?:password|secret|bearer_token|api_key|private_key)\s*[:=]\s*["'][^"'\s]{16,}["']/i,
    },
  ];

  const child = spawn("git", ["log", "--all", "-p", "--no-color"], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  const stderrChunks: Buffer[] = [];
  child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

  const findings: SecretFinding[] = [];
  let currentCommit = "unknown";
  let currentFile = "unknown";
  let currentLine = 0;

  const rl = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of rl) {
    if (line.startsWith("commit ")) {
      currentCommit = line.slice(7, 15).trim();
      continue;
    }
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice(6).trim();
      continue;
    }
    if (line.startsWith("@@ ")) {
      const m = /\+(\d+)/.exec(line);
      currentLine = m ? Number(m[1]) : 0;
      continue;
    }
    if (!line.startsWith("+") || line.startsWith("+++")) {
      continue;
    }
    const content = line.slice(1);
    for (const rule of rules) {
      if (rule.regex.test(content)) {
        findings.push({
          commit: currentCommit,
          file: currentFile,
          line: currentLine,
          ruleId: rule.ruleId,
        });
      }
    }
    currentLine += 1;
  }

  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve(code));
  });
  if (exitCode !== 0) {
    throw new Error(
      Buffer.concat(stderrChunks).toString("utf8").trim() || `git log exited with status ${exitCode}`,
    );
  }

  return findings;
}

const strictTests = process.argv.includes("--strict-tests");
const commitCount = execFileSync("git", ["rev-list", "--all", "--count"], { encoding: "utf8" }).trim();
const gitleaksFindings = scanWithGitleaks();
const engine = gitleaksFindings ? "gitleaks" : "builtin-regex";
const findings = gitleaksFindings ?? (await scanWithBuiltinRegex());

const nonTestFindings = findings.filter((f) => !isTestFixturePath(f.file));
const testFindings = findings.filter((f) => isTestFixturePath(f.file));

console.log(`[SapBot Secret Scan] engine=${engine} commits=${commitCount}`);
console.log(
  `[SapBot Secret Scan] total=${findings.length} non_test=${nonTestFindings.length} test_fixtures=${testFindings.length}`,
);

if (testFindings.length > 0) {
  const byFile = new Map<string, number>();
  for (const item of testFindings) {
    byFile.set(item.file, (byFile.get(item.file) ?? 0) + 1);
  }
  console.log("[SapBot Secret Scan] Synthetic test fixture summary (values redacted):");
  for (const [file, count] of [...byFile.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  - ${file}: ${count} synthetic fixture match(es)`);
  }
}

if (nonTestFindings.length > 0) {
  console.error("[SapBot Secret Scan] Potential real secrets detected outside test files (redacted):");
  for (const item of nonTestFindings) {
    console.error(`  - ${item.commit} ${item.file}:${item.line} [${item.ruleId}] [REDACTED]`);
  }
  process.exit(1);
}

if (strictTests && testFindings.length > 0) {
  console.error("[SapBot Secret Scan] Exiting non-zero due to --strict-tests flag.");
  process.exit(1);
}

console.log("[SapBot Secret Scan] PASS: 0 secret findings outside test fixtures.");
