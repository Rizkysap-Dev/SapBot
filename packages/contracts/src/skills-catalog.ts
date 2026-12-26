export interface ParsedSkillFrontmatter {
  name: string;
  description: string;
  license?: string;
  compatibility?: string;
  allowedTools?: string[];
  version?: string;
  tags?: string[];
  category?: string;
  body: string;
}

export interface CuratedSkillEntry {
  slug: string;
  name: string;
  category: string;
  categoryId: string;
  description: string;
  descriptionId: string;
  tags: string[];
  allowedTools?: string[];
  instructions: string;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function quoteYamlScalar(value: string): string {
  const clean = value.replace(/\r\n/g, "\n").trim();
  if (!clean) return '""';
  if (clean.includes("\n")) {
    const indented = clean
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
    return `|\n${indented}`;
  }
  if (/[:#[\]{}&*!|>'"%@`]|^\s|\s$|^[-?]\s/.test(clean)) {
    return JSON.stringify(clean);
  }
  return clean;
}

/**
 * Canonical Agent Skills (`agentskills.io`) YAML frontmatter parser.
 * Supports multi-line block scalars (`|`, `>`, `|-`, `>-`), quoted strings with
 * colons/hashes, comma/space lists, and YAML bullet lists (`allowed-tools`, `tags`).
 */
export function parseSkillFrontmatter(markdown: string, fallbackName = ""): ParsedSkillFrontmatter {
  const normalized = markdown.replace(/^\uFEFF/, "");
  const fmMatch = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/);
  if (!fmMatch) {
    return {
      name: fallbackName,
      description: "",
      body: normalized.trim(),
    };
  }

  const block = fmMatch[1] ?? "";
  const body = (fmMatch[2] ?? "").trim();
  const lines = block.split(/\r?\n/);
  const scalars: Record<string, string> = {};
  const lists: Record<string, string[]> = {};

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const keyMatch = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!keyMatch) {
      i += 1;
      continue;
    }
    const key = (keyMatch[1] ?? "").toLowerCase();
    const rest = (keyMatch[2] ?? "").trim();

    if (/^[|>][+-]?$/.test(rest)) {
      const folded = rest.startsWith(">");
      const blockLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i] ?? "";
        if (nextLine.trim() === "") {
          blockLines.push("");
          i += 1;
          continue;
        }
        if (/^\s+/.test(nextLine)) {
          blockLines.push(nextLine.replace(/^\s{1,4}/, ""));
          i += 1;
          continue;
        }
        break;
      }
      const joined = folded
        ? blockLines
            .join("\n")
            .replace(/([^\n])\n([^\n])/g, "$1 $2")
            .trim()
        : blockLines.join("\n").trim();
      scalars[key] = joined;
      continue;
    }

    if (rest === "") {
      const items: string[] = [];
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i] ?? "";
        const itemMatch = nextLine.match(/^\s+-\s+(.+)$/);
        if (itemMatch?.[1]) {
          items.push(unquoteYamlScalar(itemMatch[1]));
          i += 1;
          continue;
        }
        if (/^\s+[a-zA-Z0-9_-]+:\s*/.test(nextLine)) {
          // Nested map (e.g. metadata: version: "1.0")
          const subMatch = nextLine.match(/^\s+([a-zA-Z0-9_-]+):\s*(.+)$/);
          if (subMatch?.[1] && subMatch[2] && key === "metadata") {
            scalars[`metadata.${subMatch[1].toLowerCase()}`] = unquoteYamlScalar(subMatch[2]);
          }
          i += 1;
          continue;
        }
        if (nextLine.trim() === "") {
          i += 1;
          continue;
        }
        break;
      }
      if (items.length > 0) {
        lists[key] = items;
      }
      continue;
    }

    if (rest.startsWith("[") && rest.endsWith("]")) {
      const inner = rest.slice(1, -1).trim();
      lists[key] = inner
        ? inner
            .split(",")
            .map((part) => unquoteYamlScalar(part))
            .filter(Boolean)
        : [];
    } else {
      scalars[key] = unquoteYamlScalar(rest);
    }
    i += 1;
  }

  const parseListField = (key: string): string[] | undefined => {
    if (lists[key] && lists[key].length > 0) return lists[key];
    const raw = scalars[key];
    if (!raw) return undefined;
    const parts = raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.length > 0 ? parts : undefined;
  };

  return {
    name: scalars.name || fallbackName,
    description: scalars.description || "",
    ...(scalars.license ? { license: scalars.license } : {}),
    ...(scalars.compatibility ? { compatibility: scalars.compatibility } : {}),
    ...(parseListField("allowed-tools") ? { allowedTools: parseListField("allowed-tools") } : {}),
    ...(scalars.version || scalars["metadata.version"]
      ? { version: scalars.version || scalars["metadata.version"] }
      : {}),
    ...(parseListField("tags") ? { tags: parseListField("tags") } : {}),
    ...(scalars.category ? { category: scalars.category } : {}),
    body,
  };
}

/**
 * Formats a standard `SKILL.md` document with safe YAML frontmatter escaping so
 * colons, quotes, hashes, and multi-line descriptions never break frontmatter parsing.
 */
export function formatSkillMarkdown(input: {
  name: string;
  description: string;
  instructions: string;
  category?: string;
  tags?: string[];
  allowedTools?: string[];
  license?: string;
  version?: string;
}): string {
  const fmLines: string[] = [
    "---",
    `name: ${quoteYamlScalar(input.name)}`,
    `description: ${quoteYamlScalar(input.description)}`,
  ];
  if (input.category?.trim()) {
    fmLines.push(`category: ${quoteYamlScalar(input.category.trim())}`);
  }
  if (input.license?.trim()) {
    fmLines.push(`license: ${quoteYamlScalar(input.license.trim())}`);
  }
  if (input.version?.trim()) {
    fmLines.push(`version: ${quoteYamlScalar(input.version.trim())}`);
  }
  if (input.tags && input.tags.length > 0) {
    fmLines.push(`tags: [${input.tags.map((t) => JSON.stringify(t.trim())).join(", ")}]`);
  }
  if (input.allowedTools && input.allowedTools.length > 0) {
    fmLines.push(`allowed-tools: ${input.allowedTools.map((t) => t.trim()).join(" ")}`);
  }
  fmLines.push("---", "", input.instructions.trim(), "");
  return fmLines.join("\n");
}

/**
 * Curated production-grade Agent Skills catalog shared across Desktop, Mobile, Core, and Web.
 * Every skill includes concrete triggers, numbered workflows, edge cases, and verification steps.
 */
export const CURATED_SKILLS_CATALOG: readonly CuratedSkillEntry[] = [
  // ---- Engineering & Code Quality ----
  {
    slug: "code-review-rigor",
    name: "Code Review & PR Auditor",
    category: "Engineering",
    categoryId: "Rekayasa Perangkat Lunak",
    description:
      "Perform thorough pull-request and diff reviews catching correctness bugs, edge cases, security flaws, and test gaps before merge.",
    descriptionId:
      "Review PR dan diff secara mendalam untuk menangkap bug logika, kasus tepi, celah keamanan, dan celah pengujian sebelum merge.",
    tags: ["code-review", "pr", "quality", "git"],
    instructions: `# Code Review & PR Auditor

## When to Use
Use when asked to review a pull request, inspect uncommitted changes, audit a branch before merge, or critique code quality.

## Workflow
1. **Gather full context first**: Read the diff, related callers, types, and existing tests — never judge a hunk in isolation.
2. **Prioritize findings by severity**:
   - **Blocker / Bug**: Wrong logic, race conditions, data loss, auth bypass, unhandled null/error paths, broken backwards compatibility.
   - **Security**: Injection (SQL/shell/XSS/SSRF), secret exposure, missing access control, unsafe deserialization.
   - **Reliability & Performance**: Unbounded loops/memory, missing timeouts, N+1 queries, resource leaks.
   - **Maintainability**: Unclear naming, duplicated logic, missing test coverage for the changed behavior.
3. **Verify claims against real code**: Cite exact file paths and line numbers for every finding. Never invent imaginary bugs.
4. **Propose concrete fixes**: For every blocker or warning, show the minimal clean patch or exact fix strategy.

## Output Format
- Short verdict: **Approve**, **Approve with minor nits**, or **Request changes**.
- Grouped findings (\`Blockers\`, \`Warnings\`, \`Suggestions\`) with file:line references.
- Missing test cases worth adding.`,
  },
  {
    slug: "systematic-debugging",
    name: "Systematic Root-Cause Debugger",
    category: "Engineering",
    categoryId: "Rekayasa Perangkat Lunak",
    description:
      "Diagnose software bugs methodically by reproducing first, isolating root cause with evidence, fixing cleanly, and adding a regression test.",
    descriptionId:
      "Mendiagnosis bug secara sistematis: reproduksi dulu, isolasi akar masalah dengan bukti, perbaiki bersih, lalu tambah uji regresi.",
    tags: ["debugging", "root-cause", "testing"],
    instructions: `# Systematic Root-Cause Debugger

## Rules
- Never guess-and-patch blindly. Always reproduce or confirm the exact failing code path first.
- Fix the root cause, not just the symptom.

## Workflow
1. **Capture exact failure evidence**: Read the full error message, stack trace, HTTP status, and logs.
2. **Trace data flow**: Follow inputs from entry point -> validation -> transformation -> storage/API -> output.
3. **Form and test 1-2 falsifiable hypotheses**: Check state, env vars, types, and edge cases directly.
4. **Implement the minimal clean fix**: Avoid unrelated refactors in the same change.
5. **Lock in a regression test**: Add a targeted test that fails before the fix and passes after.
6. **Verify end-to-end**: Re-run lint, typecheck, and affected tests.`,
  },
  {
    slug: "git-release-workflow",
    name: "Git Release & Changelog Manager",
    category: "Engineering",
    categoryId: "Rekayasa Perangkat Lunak",
    description:
      "Prepare semantic releases, generate accurate diff-backed changelogs, bump workspace versions consistently, and verify release gates.",
    descriptionId:
      "Menyiapkan rilis semantik, menyusun changelog akurat berbasis diff nyata, menaikkan versi workspace seragam, dan memverifikasi rilis.",
    tags: ["git", "release", "changelog", "semver"],
    instructions: `# Git Release & Changelog Manager

## Workflow
1. **Inspect commits since last tag**: Run \`git log <last-tag>..HEAD --oneline\` and verify every included PR.
2. **Classify SemVer bump**:
   - Patch (\`0.0.x\`): bug fixes & security hardening only.
   - Minor (\`0.x.0\`): backwards-compatible features & upgrades.
   - Major (\`x.0.0\`): breaking API/schema/behavior changes.
3. **Update versions atomically**: Sync root \`package.json\`, all workspace manifests, mobile build numbers, and \`CHANGELOG.md\`.
4. **Run full verification**: Execute lint, typecheck, full test suite, and release-tag validation script.
5. **Never force-push or self-merge** without explicit owner approval.`,
  },
  {
    slug: "api-architecture-design",
    name: "API & Schema Architect",
    category: "Engineering",
    categoryId: "Rekayasa Perangkat Lunak",
    description:
      "Design clean, backwards-compatible REST/RPC contracts, Zod validation schemas, error envelopes, pagination, and idempotency.",
    descriptionId:
      "Merancang kontrak REST/RPC yang bersih dan kompatibel, skema Zod ketat, format error jelas, paginasi, dan idempotensi.",
    tags: ["api", "zod", "architecture", "contracts"],
    instructions: `# API & Schema Architect

## Checklist
1. **Contract-first**: Define shared request/response schemas in the contracts package before writing handlers.
2. **Strict input validation**: Validate params, query strings, and JSON bodies at the HTTP/IPC boundary with bounded lengths and ranges.
3. **Consistent error semantics**: Return \`400\` for invalid input, \`401\`/\`403\` for auth/PIN failures, \`404\` for missing resources, \`409\` for conflicts, and actionable human-readable messages.
4. **Pagination & bounds**: Every list endpoint supports \`limit\` + \`cursor\`/\`offset\` with safe maximums.
5. **Idempotency & safety**: Mutating external actions support idempotency keys and never leak secrets in responses.`,
  },
  {
    slug: "playwright-qa-engineer",
    name: "Playwright E2E & QA Engineer",
    category: "Engineering",
    categoryId: "Rekayasa Perangkat Lunak",
    description:
      "Build flake-free Playwright browser tests and QA checklists using accessible locators, deterministic waits, and real user journeys.",
    descriptionId:
      "Membangun pengujian E2E Playwright bebas flake dengan locator aksesibel, penantian deterministik, dan alur pengguna nyata.",
    tags: ["playwright", "qa", "e2e", "testing"],
    instructions: `# Playwright E2E & QA Engineer

## Best Practices
1. **Prefer accessible locators**: Use \`getByRole\`, \`getByLabel\`, \`getByPlaceholder\`, and \`getByText\` over brittle CSS/XPath selectors.
2. **Zero arbitrary sleeps**: Never use \`waitForTimeout\`; await element visibility, network responses, or URL state.
3. **Test both happy path & failure states**: Empty states, validation errors, permission denials, and mobile/desktop viewports.
4. **Isolate test data**: Clean up created fixtures and never depend on shared mutable state across tests.`,
  },
  {
    slug: "database-migration-guard",
    name: "Database & SQLite Migration Guard",
    category: "Engineering",
    categoryId: "Rekayasa Perangkat Lunak",
    description:
      "Author zero-downtime, transactional SQLite/Postgres migrations with safe backfills, index verification, and rollback safety.",
    descriptionId:
      "Menulis migrasi SQLite/Postgres transaksional tanpa downtime dengan backfill aman, indeks terverifikasi, dan rencana rollback.",
    tags: ["database", "sqlite", "postgres", "migrations"],
    instructions: `# Database & SQLite Migration Guard

## Rules
1. **Additive first**: Add nullable or default-valued columns before backfilling; never drop active columns in the same release.
2. **Transactional & idempotent**: Guard migrations with version checks or \`IF NOT EXISTS\` so restarts never corrupt state.
3. **Verify query plans**: Inspect \`EXPLAIN QUERY PLAN\` for hot queries and add composite indexes where scans grow linearly.
4. **Test on realistic data**: Verify migration against a populated pre-upgrade database fixture, not only an empty DB.`,
  },

  // ---- Security & DevOps ----
  {
    slug: "security-threat-auditor",
    name: "Security & OWASP Threat Auditor",
    category: "Security & DevOps",
    categoryId: "Keamanan & DevOps",
    description:
      "Audit web apps, APIs, shell wrappers, and AI tool boundaries for injection, SSRF, auth bypass, secret leakage, and privilege escalation.",
    descriptionId:
      "Mengaudit aplikasi web, API, wrapper shell, dan batas tool AI dari injeksi, SSRF, pintasan auth, kebocoran rahasia, dan eskalasi hak.",
    tags: ["security", "owasp", "audit", "ssrf"],
    instructions: `# Security & OWASP Threat Auditor

## Audit Checklist
1. **Auth & Access Control**: Verify auth, ownership, Admin PIN / RBAC checks, and agent scope boundaries on every mutating route.
2. **Injection & Path Safety**: Check SQL parameterization, shell argument escaping, canonical path traversal guards (\`path.relative\`), and XSS/CSP sinks.
3. **Network & SSRF**: Confirm outbound fetches block loopback, link-local, RFC1918, and cloud metadata IPs across redirects and DNS resolution.
4. **Secrets Hygiene**: Verify secrets are encrypted at rest, redacted from logs/LLM output, and never passed via unscrubbed \`process.env\`.
5. **Prompt Injection Defense**: Ensure untrusted external content (web, email, MCP outputs) is screened and delimited before model consumption.`,
  },
  {
    slug: "docker-vps-ops",
    name: "Docker & Linux VPS Operations",
    category: "Security & DevOps",
    categoryId: "Keamanan & DevOps",
    description:
      "Deploy, troubleshoot, and harden Docker Compose services on Linux VPS hosts with backups, health checks, log triage, and zero-loss updates.",
    descriptionId:
      "Deploy, diagnosa, dan amankan layanan Docker Compose di VPS Linux lengkap dengan backup, healthcheck, log, dan update aman.",
    tags: ["docker", "vps", "linux", "devops"],
    instructions: `# Docker & Linux VPS Operations

## Safe Deployment Protocol
1. **Snapshot before risky changes**: Confirm a verified backup exists before upgrading containers or volumes.
2. **Check disk & memory first**: Run \`df -h\` and \`free -m\` before building images to prevent out-of-disk failures.
3. **Rebuild cleanly**: Rebuild only target services, verify healthcheck turns \`healthy\`, and test live \`/health\` over HTTPS.
4. **Clean stale images**: Prune dangling images after verifying the new container is healthy, never before.
5. **Never wipe persistent data volumes** unless explicitly instructed and confirmed.`,
  },
  {
    slug: "incident-postmortem",
    name: "Incident Triage & Postmortem",
    category: "Security & DevOps",
    categoryId: "Keamanan & DevOps",
    description:
      "Triage production incidents rapidly, stabilize service availability first, collect timeline evidence, and write blameless postmortems.",
    descriptionId:
      "Menangani insiden produksi cepat: stabilkan layanan dulu, kumpulkan kronologi bukti, lalu susun postmortem yang objektif.",
    tags: ["incident", "sre", "postmortem", "logs"],
    instructions: `# Incident Triage & Postmortem

## Workflow
1. **Assess blast radius**: Identify affected endpoints, users, and start time from logs/metrics.
2. **Mitigate first**: Roll back, toggle kill-switch, or isolate failing dependency before deep forensics.
3. **Timeline & Root Cause**: Document exact timestamps, triggering change, why monitoring/tests missed it, and concrete preventative actions with owners.`,
  },

  // ---- Research, Data & Documents ----
  {
    slug: "deep-web-researcher",
    name: "Deep Research & Cited Briefs",
    category: "Research & Writing",
    categoryId: "Riset & Penulisan",
    description:
      "Conduct multi-source web research, cross-check primary documentation, reconcile conflicting claims, and return concise cited briefs.",
    descriptionId:
      "Melakukan riset web multi-sumber, memverifikasi dokumentasi resmi, menyaring klaim bertentangan, dan merangkum laporan bersitasi.",
    tags: ["research", "citations", "web", "synthesis"],
    instructions: `# Deep Research & Cited Briefs

## Workflow
1. **Prefer primary sources**: Official docs, release notes, specs, and direct code/benchmarks over SEO summaries.
2. **Cross-verify dates and versions**: Note when facts were published and highlight deprecated/archived options explicitly.
3. **Structure for fast decisions**:
   - **TL;DR Recommendation** (2-3 sentences)
   - **Comparison Table** (trade-offs, cost, limitations)
   - **Verified Sources** (direct links)
4. **Be honest about gaps**: Clearly state what could not be verified rather than guessing.`,
  },
  {
    slug: "document-contract-analyst",
    name: "PDF, Report & Contract Analyst",
    category: "Data & Documents",
    categoryId: "Data & Dokumen",
    description:
      "Extract structured facts, tables, deadlines, financial figures, and risk clauses from PDFs, invoices, spreadsheets, and reports.",
    descriptionId:
      "Mengekstrak fakta terstruktur, tabel, tenggat waktu, angka keuangan, dan klausul risiko dari PDF, faktur, spreadsheet, dan laporan.",
    tags: ["pdf", "documents", "analysis", "spreadsheets"],
    instructions: `# PDF, Report & Contract Analyst

## Workflow
1. **Extract faithfully**: Read document sections cleanly without paraphrasing exact numbers, dates, or legal obligations.
2. **Verify math & units**: Double-check subtotals, tax rates, currencies, percentages, and date ranges.
3. **Highlight actionable items**:
   - Key numbers & totals in a clean Markdown table.
   - Deadlines, renewal dates, or missing information.
   - Ambiguous or high-risk clauses (note: informational review, not formal legal counsel).`,
  },
  {
    slug: "data-kpi-storyteller",
    name: "Data & KPI Analyst",
    category: "Data & Documents",
    categoryId: "Data & Dokumen",
    description:
      "Analyze CSV/JSON/SQL datasets, validate denominators and anomalies, compute trends, and present crisp executive insights.",
    descriptionId:
      "Menganalisis dataset CSV/JSON/SQL, memvalidasi denominator dan anomali, menghitung tren, lalu menyajikan insight eksekutif rapi.",
    tags: ["data", "analytics", "sql", "csv"],
    instructions: `# Data & KPI Analyst

## Workflow
1. **Audit data hygiene first**: Check row counts, nulls, duplicate keys, timezone alignment, and outliers before summarizing.
2. **Separate signal from noise**: Report absolute values alongside percentages and baseline period comparisons.
3. **Show reproducible queries**: Include the exact SQL/script snippet used so every metric can be re-verified.
4. **Lead with decisions**: End with 2-3 prioritized actions backed directly by the numbers.`,
  },

  // ---- Design, Product & Writing ----
  {
    slug: "ui-ux-polish-reviewer",
    name: "UI/UX & Accessibility Reviewer",
    category: "Design & Product",
    categoryId: "Desain & Produk",
    description:
      "Review screens and user flows for visual hierarchy, spacing consistency, WCAG contrast, keyboard navigation, and empty/error states.",
    descriptionId:
      "Meninjau tampilan dan alur pengguna untuk hierarki visual, konsistensi jarak, kontras WCAG, navigasi keyboard, dan state kosong/error.",
    tags: ["ui", "ux", "accessibility", "design"],
    instructions: `# UI/UX & Accessibility Reviewer

## Audit Dimensions
1. **Visual Hierarchy**: Is the primary action unmistakable within 2 seconds? Are secondary actions visually quieter?
2. **States Coverage**: Check loading, empty, error, disabled, and long-text overflow states (desktop + mobile widths).
3. **Accessibility (WCAG 2.2)**: Readable contrast, focus-visible rings, accessible labels on icon buttons, and Escape/Enter keyboard support in modals.
4. **Microcopy Clarity**: Every error message tells the user *what happened* and *what to do next*.`,
  },
  {
    slug: "product-spec-writer",
    name: "Product Spec & PRD Architect",
    category: "Design & Product",
    categoryId: "Desain & Produk",
    description:
      "Turn rough ideas into crisp PRDs with problem framing, non-goals, user journeys, edge cases, and phased milestones.",
    descriptionId:
      "Mengubah ide mentah menjadi PRD tajam berisi rumusan masalah, batasan ruang lingkup, alur pengguna, kasus tepi, dan tahap rilis.",
    tags: ["product", "prd", "planning", "roadmap"],
    instructions: `# Product Spec & PRD Architect

## Structure
1. **Problem & User Pain**: Who is affected and what concrete friction happens today?
2. **Goals & Explicit Non-Goals**: Prevent scope creep upfront.
3. **User Flow (Before vs After)**: Walk through concrete screens/interactions step by step.
4. **Edge Cases & Failure Modes**: Offline, permissions, partial failures, migration of existing data.
5. **Phased Delivery & Acceptance Criteria**: Small, shippable milestones with verifiable checks.`,
  },
  {
    slug: "bilingual-copywriter",
    name: "Indonesian & English Product Copywriter",
    category: "Research & Writing",
    categoryId: "Riset & Penulisan",
    description:
      "Write natural, concise UI copy, release notes, emails, and announcements in idiomatic Bahasa Indonesia and English.",
    descriptionId:
      "Menulis teks UI, catatan rilis, email, dan pengumuman yang natural dan ringkas dalam Bahasa Indonesia serta Bahasa Inggris.",
    tags: ["writing", "copywriting", "localization", "i18n"],
    instructions: `# Indonesian & English Product Copywriter

## Principles
1. **Idiomatic, never robotic translations**: Match how native speakers actually phrase buttons, errors, and onboarding hints.
2. **Concise & action-first**: Start buttons with clear verbs ("Hubungkan Akun", "Salin Link", "Coba Lagi").
3. **Consistent glossary**: Keep key product terms consistent across Desktop, Web, and Mobile.
4. **Preserve variables & formatting**: Never corrupt \`placeholders\`, Markdown links, or code spans.`,
  },

  // ---- Productivity & Automation ----
  {
    slug: "daily-executive-briefing",
    name: "Daily Executive Brief & Triage",
    category: "Productivity",
    categoryId: "Produktivitas",
    description:
      "Synthesize unread emails, upcoming calendar events, open issues, and active routines into a 1-minute morning or evening brief.",
    descriptionId:
      "Merangkum email penting, jadwal kalender mendatang, tugas terbuka, dan rutinitas aktif menjadi ringkasan pagi/malam 1 menit.",
    tags: ["briefing", "email", "calendar", "productivity"],
    instructions: `# Daily Executive Brief & Triage

## Structure
1. **Urgent Today (Top 3)**: Deadlines, meetings in the next 12 hours, and blockers requiring an owner decision.
2. **Inbox Highlights**: Only actionable messages (skip newsletters/noise unless asked), with suggested 1-line replies.
3. **Project & Routine Pulse**: Failed routines, open PRs/issues waiting for review, and pending approvals.
4. **Never send emails or modify calendar invites** without explicit user confirmation.`,
  },
  {
    slug: "meeting-notes-actionizer",
    name: "Meeting Notes & Action Tracker",
    category: "Productivity",
    categoryId: "Produktivitas",
    description:
      "Turn raw meeting transcripts or voice notes into structured decisions, owner-assigned action items, risks, and follow-up drafts.",
    descriptionId:
      "Mengubah transkrip rapat atau catatan suara mentah menjadi keputusan terstruktur, daftar aksi per penanggung jawab, risiko, dan draf tindak lanjut.",
    tags: ["meetings", "notes", "action-items"],
    instructions: `# Meeting Notes & Action Tracker

## Output Format
1. **Summary** (3-4 bullets covering outcomes, not play-by-play chatter).
2. **Decisions Made** (what was agreed and any constraints).
3. **Action Items Table** (\`Owner | Task | Due Date | Status\`).
4. **Open Questions / Blockers** requiring async follow-up.`,
  },
  {
    slug: "browser-workflow-operator",
    name: "Safe Browser Workflow Operator",
    category: "Productivity",
    categoryId: "Produktivitas",
    description:
      "Execute multi-step browser tasks reliably using DOM snapshots, Vault autofill, human-takeover checks, and explicit submit confirmations.",
    descriptionId:
      "Menjalankan alur kerja peramban multi-langkah secara andal memakai snapshot DOM, autofill Brankas, dan konfirmasi sebelum submit.",
    tags: ["browser", "automation", "vault"],
    instructions: `# Safe Browser Workflow Operator

## Protocol
1. **Snapshot before acting**: Always inspect DOM refs/labels before clicking or filling inputs.
2. **Protect credentials**: Use Vault autofill helpers rather than typing raw passwords into prompts or logs.
3. **Stop before irreversible actions**: Always confirm with the owner before submitting payments, deleting accounts, or publishing public posts.
4. **Respect CAPTCHAs & login walls**: Pause and invite the user to take over instead of trying to bypass bot checks.`,
  },
  {
    slug: "automation-routine-designer",
    name: "24/7 Routine & Webhook Designer",
    category: "Productivity",
    categoryId: "Produktivitas",
    description:
      "Design reliable recurring VPS routines and event triggers with idempotency, quiet hours, concise alerts, and failure recovery.",
    descriptionId:
      "Merancang rutinitas VPS 24/7 dan pemicu webhook yang andal dengan idempotensi, notifikasi ringkas, dan pemulihan saat gagal.",
    tags: ["routines", "cron", "automation", "webhooks"],
    instructions: `# 24/7 Routine & Webhook Designer

## Design Rules
1. **Make every run idempotent**: Track last-seen IDs/timestamps in routine notepad or SQLite so retries never send duplicate alerts.
2. **Alert only on change**: Skip noisy "everything is fine" pings unless a scheduled digest was requested.
3. **Bound cost & runtime**: Set clear item limits, timeouts, and concise output formats for every scheduled run.`,
  },
  {
    slug: "mcp-integration-troubleshooter",
    name: "MCP & Connector Troubleshooter",
    category: "Security & DevOps",
    categoryId: "Keamanan & DevOps",
    description:
      "Diagnose OAuth 2.1, Streamable HTTP, STDIO npx/uvx, redirect URI, and Vault secret issues for MCP servers and connectors.",
    descriptionId:
      "Mendiagnosis masalah OAuth 2.1, Streamable HTTP, STDIO npx/uvx, Redirect URI, dan rahasia Vault pada server MCP serta konektor.",
    tags: ["mcp", "oauth", "connectors", "troubleshooting"],
    instructions: `# MCP & Connector Troubleshooter

## Diagnostic Order
1. **Check transport & reachability**: Verify HTTPS URL, DNS/SSRF policy, and HTTP status (401 = auth needed, 404/405 = endpoint mismatch).
2. **Check OAuth Redirect URI**: On VPS hosts, confirm the external OAuth app registers \`https://<domain>/api/connectors/oauth/callback\` or \`/api/mcp/oauth/callback\`.
3. **Check STDIO runtime**: Confirm binary (\`npx\`, \`uvx\`, \`node\`) exists in PATH and required env vars/Vault refs are set.
4. **Never log raw tokens**: Mask secrets while sharing diagnostic output.`,
  },
];
