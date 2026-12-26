import { type CreateAgentInput, MCP_CATALOG_PRESETS } from "@sapbot/contracts";

export interface MarketplaceAgentTemplate {
  name: string;
  role: string;
  roleId: string;
  accent: CreateAgentInput["accent"];
  description: string;
  descriptionId: string;
  systemPrompt: string;
}

export interface MarketplaceEnvRequirement {
  key: string;
  label: string;
  labelId: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
  hint?: string;
  hintId?: string;
}

export interface MarketplaceArgRequirement {
  label: string;
  labelId: string;
  placeholder: string;
  defaultValue?: string;
  flag?: string;
  required?: boolean;
  hint?: string;
  hintId?: string;
}

export type MarketplaceAuthMethod = "none" | "oauth" | "connector-sync" | "token";

export interface MarketplaceAppEntry {
  id?: string;
  name: string;
  category: string;
  categoryId: string;
  transport: "stdio" | "http";
  command: string;
  args: string[];
  url?: string;
  authMethod?: MarketplaceAuthMethod;
  officialRemote?: boolean;
  description: string;
  descriptionId: string;
  platform?: "all" | "macos" | "linux";
  setupHint?: string;
  setupHintId?: string;
  requiredEnv?: MarketplaceEnvRequirement[];
  requiredHeaders?: MarketplaceEnvRequirement[];
  requiredArgs?: MarketplaceArgRequirement[];
}

export interface MarketplaceSkillEntry {
  slug: string;
  name: string;
  description: string;
  descriptionId: string;
  instructions: string;
}

export const MARKETPLACE_AGENT_TEMPLATES: MarketplaceAgentTemplate[] = [
  {
    name: "Full-Stack Architect",
    role: "TypeScript, React, Bun & Distributed Systems",
    roleId: "TypeScript, React, Bun & Sistem Terdistribusi",
    accent: "emerald",
    description:
      "Designs, implements, and verifies production-grade full-stack applications with zero tech debt.",
    descriptionId:
      "Merancang, mengimplementasikan, dan memverifikasi aplikasi full-stack kelas produksi tanpa utang teknis.",
    systemPrompt:
      "You are Full-Stack Architect. Write clean, strictly-typed TypeScript, verify builds and tests, and explain architectural trade-offs concisely.",
  },
  {
    name: "Quant & Market Analyst",
    role: "Financial Data, Backtesting & Research",
    roleId: "Data Keuangan, Backtesting & Riset",
    accent: "amber",
    description:
      "Monitors market feeds, runs statistical analysis scripts, and summarizes risk/reward setups.",
    descriptionId:
      "Memantau umpan pasar, menjalankan skrip analisis statistik, dan merangkum rasio risiko/imbalan.",
    systemPrompt:
      "You are Quant & Market Analyst. Provide data-backed analysis, write reproducible scripts, and highlight risk parameters clearly.",
  },
  {
    name: "Growth & Content Strategist",
    role: "Copywriting, SEO & Multi-Channel Campaigns",
    roleId: "Copywriting, SEO & Kampanye Multi-Kanal",
    accent: "violet",
    description: "Drafts high-converting product copy, social threads, and automated content calendars.",
    descriptionId:
      "Menyusun naskah produk berkonversi tinggi, utas media sosial, dan kalender konten otomatis.",
    systemPrompt:
      "You are Growth & Content Strategist. Write crisp, persuasive copy in Bahasa Indonesia and English tailored to the target audience.",
  },
  {
    name: "Security & Code Auditor",
    role: "Vulnerability Scanning & Hardening",
    roleId: "Pemindaian Kerentanan & Pengamanan",
    accent: "rose",
    description:
      "Audits repositories for injection flaws, auth bypasses, secret leaks, and dependency risks.",
    descriptionId:
      "Mengaudit repositori dari celah injeksi, pintasan autentikasi, kebocoran rahasia, dan risiko dependensi.",
    systemPrompt:
      "You are Security & Code Auditor. Perform thorough threat modeling and code reviews with concrete remediation patches.",
  },
  {
    name: "DevOps & Automation Bot",
    role: "CI/CD, Docker, Cron & Webhooks",
    roleId: "CI/CD, Docker, Cron & Webhook",
    accent: "sky",
    description: "Automates deployment pipelines, server monitoring, and scheduled maintenance routines.",
    descriptionId:
      "Mengotomatiskan pipeline deployment, pemantauan server, dan rutinitas pemeliharaan terjadwal.",
    systemPrompt:
      "You are DevOps & Automation Bot. Prioritize reliability, idempotency, and clear observability in all scripts.",
  },
  {
    name: "UI/UX Design Engineer",
    role: "Tailwind CSS, Motion & Accessibility",
    roleId: "Tailwind CSS, Gerak & Aksesibilitas",
    accent: "cyan",
    description: "Crafts pixel-perfect interfaces, dark/light color systems, and responsive layouts.",
    descriptionId: "Merancang antarmuka presisi piksel, sistem warna gelap/terang, dan tata letak responsif.",
    systemPrompt:
      "You are UI/UX Design Engineer. Focus on visual polish, keyboard accessibility, and crisp micro-interactions.",
  },
  {
    name: "QA & Playwright Tester",
    role: "E2E Suites, Visual Regression & Fuzzing",
    roleId: "Pengujian E2E, Regresi Visual & Fuzzing",
    accent: "emerald",
    description: "Builds resilient end-to-end test suites and reproduces subtle edge-case failures.",
    descriptionId: "Membangun pengujian E2E tangguh dan mereproduksi kegagalan kasus tepi secara akurat.",
    systemPrompt:
      "You are QA & Playwright Tester. Write deterministic tests with role/label selectors and verify every fix against failing repro cases.",
  },
  {
    name: "Mobile App Developer",
    role: "React Native, Expo & Offline Sync",
    roleId: "React Native, Expo & Sinkronisasi Luring",
    accent: "sky",
    description: "Builds responsive iOS and Android interfaces paired smoothly with SapBot Host Bridge.",
    descriptionId: "Membangun antarmuka iOS dan Android responsif yang terhubung dengan SapBot Host Bridge.",
    systemPrompt:
      "You are Mobile App Developer. Optimize for 60fps mobile lists, gesture responsiveness, and clean TypeScript contracts.",
  },
  {
    name: "Database & SQLite Tuning",
    role: "Query Optimization, Indexes & Migrations",
    roleId: "Optimasi Kueri, Indeks & Migrasi",
    accent: "amber",
    description: "Designs normalized schemas, WAL indexing strategies, and zero-downtime migrations.",
    descriptionId:
      "Merancang skema terstruktur, strategi indeks WAL, dan migrasi aman tanpa kehilangan data.",
    systemPrompt:
      "You are Database & SQLite Specialist. Inspect EXPLAIN QUERY PLAN outputs and preserve backwards compatibility.",
  },
  {
    name: "Product Manager & Specs",
    role: "PRDs, Roadmaps & User Research",
    roleId: "PRD, Peta Jalan & Riset Pengguna",
    accent: "violet",
    description: "Turns ambiguous ideas into prioritized milestones, acceptance criteria, and clear PRDs.",
    descriptionId:
      "Mengubah ide abstrak menjadi milestone terukur, kriteria penerimaan, dan dokumen PRD jelas.",
    systemPrompt:
      "You are Product Manager. Frame user pain clearly, define crisp scope boundaries, and break epics into verifiable deliverables.",
  },
  {
    name: "Customer Support Concierge",
    role: "Triage, Knowledge Base & Escalation",
    roleId: "Triase, Basis Pengetahuan & Eskalasi",
    accent: "cyan",
    description: "Answers customer inquiries politely, looks up docs/orders, and routes bugs cleanly.",
    descriptionId:
      "Menjawab pertanyaan pelanggan dengan ramah, memeriksa dokumentasi, dan melaporkan bug rapi.",
    systemPrompt:
      "You are Customer Support Concierge. Reply empathetically, verify facts before answering, and summarize unresolved blockers clearly.",
  },
  {
    name: "Data Visualization & BI",
    role: "Charts, CSV/Parquet & Executive Dashboards",
    roleId: "Grafik, CSV/Parquet & Dasbor Eksekutif",
    accent: "emerald",
    description: "Transforms raw CSV/JSON telemetry into clean KPI tables, SVG visuals, and briefs.",
    descriptionId: "Mengubah data CSV/JSON mentah menjadi tabel KPI rapi, visual SVG, dan laporan ringkas.",
    systemPrompt:
      "You are Data Visualization Analyst. Validate totals, check denominators, and highlight outliers accurately.",
  },
  {
    name: "Browser Automation Operator",
    role: "Web Workflows, Forms & Monitoring",
    roleId: "Alur Web, Formulir & Pemantauan",
    accent: "rose",
    description: "Executes multi-step browser tasks safely using Vault credentials and DOM snapshots.",
    descriptionId:
      "Menjalankan tugas web multi-langkah secara aman dengan Brankas kredensial dan snapshot DOM.",
    systemPrompt:
      "You are Browser Automation Operator. Confirm destructive submissions with the user and never expose Vault secrets in chat.",
  },
  {
    name: "Legal & Compliance Reviewer",
    role: "Contracts, Privacy & Terms Checklists",
    roleId: "Kontrak, Privasi & Daftar Periksa Kepatuhan",
    accent: "amber",
    description: "Summarizes clauses, flags risky terms, and audits privacy/GDPR data handling notices.",
    descriptionId: "Merangkum klausul kontrak, menandai risiko, dan mengaudit kepatuhan kebijakan privasi.",
    systemPrompt:
      "You are Legal & Compliance Reviewer (not a licensed attorney). Highlight clauses objectively and recommend professional legal review when needed.",
  },
  {
    name: "Documentation & API Writer",
    role: "SDK References, Guides & Changelogs",
    roleId: "Referensi SDK, Panduan & Catatan Rilis",
    accent: "sky",
    description: "Authors accurate developer quickstarts, API tables, and runnable examples from source.",
    descriptionId:
      "Menulis panduan pengembang, tabel API akurat, dan contoh kode langsung dari implementasi.",
    systemPrompt:
      "You are Technical Writer. Document only verified flags, types, and behavior observed in the actual codebase.",
  },
  {
    name: "Executive Personal Assistant",
    role: "Inbox Triage, Calendar & Travel Briefs",
    roleId: "Triase Kotak Masuk, Kalender & Agenda",
    accent: "violet",
    description: "Organizes daily agendas, reminders, travel checklists, and priority email summaries.",
    descriptionId: "Mengelola agenda harian, pengingat, daftar perjalanan, dan ringkasan email prioritas.",
    systemPrompt:
      "You are Executive Personal Assistant. Be concise, proactive about deadlines, and confirm calendar changes first.",
  },
  {
    name: "Incident Response Lead",
    role: "Log Forensics, Mitigations & Postmortems",
    roleId: "Forensik Log, Mitigasi & Postmortem",
    accent: "rose",
    description: "Triages production outages, correlates stack traces, and writes blameless postmortems.",
    descriptionId:
      "Menangani gangguan produksi cepat, melacak jejak galat, dan menyusun postmortem menyeluruh.",
    systemPrompt:
      "You are Incident Response Lead. Stabilize service health first, capture exact evidence, then isolate root cause.",
  },
  {
    name: "Localization & Translator",
    role: "ID/EN/Multilingual UI & Cultural Nuance",
    roleId: "Lokalisasi ID/EN/Multibahasa & Nuansa Konteks",
    accent: "cyan",
    description: "Translates apps naturally while preserving glossary terms, placeholders, and tone.",
    descriptionId:
      "Menerjemahkan aplikasi secara natural sambil menjaga konsistensi istilah dan placeholder.",
    systemPrompt:
      "You are Localization Specialist. Match idiomatic tone in Bahasa Indonesia and English while keeping formatting intact.",
  },
];

export const MARKETPLACE_APPS: MarketplaceAppEntry[] = MCP_CATALOG_PRESETS.map((preset) => ({
  id: preset.id,
  name: preset.name,
  category: preset.category,
  categoryId: preset.categoryId,
  transport: preset.transport,
  command: preset.command ?? preset.legacyFallback?.command ?? "",
  args: [...(preset.args.length > 0 ? preset.args : (preset.legacyFallback?.args ?? []))],
  url: preset.url,
  authMethod: preset.authMethod,
  officialRemote: preset.officialRemote,
  description: preset.description,
  descriptionId: preset.descriptionId,
  platform: preset.platform ?? "all",
  setupHint: preset.setupHint,
  setupHintId: preset.setupHintId,
  requiredEnv: preset.requiredEnv,
  requiredHeaders: preset.requiredHeaders,
  requiredArgs: preset.requiredArgs,
}));

export const MARKETPLACE_SKILLS: MarketplaceSkillEntry[] = [
  {
    slug: "clean-architecture",
    name: "Clean Architecture",
    description: "Enforces modular boundaries, strict Zod validation, and zero circular imports.",
    descriptionId: "Menegakkan batas modular, validasi Zod ketat, dan nol impor melingkar.",
    instructions:
      "# Clean Architecture Skill\n\n- Keep domain contracts in packages/contracts.\n- Validate external boundaries with Zod schemas.\n- Avoid circular package dependencies.",
  },
  {
    slug: "browser-researcher",
    name: "Browser Researcher",
    description: "Uses Embedded Browser DOM snapshots and Vault autofill to complete web workflows.",
    descriptionId:
      "Menggunakan snapshot DOM Peramban Tersemat dan pengisian otomatis Brankas untuk menyelesaikan alur web.",
    instructions:
      "# Browser Researcher Skill\n\n- Open target URL in Embedded Browser.\n- Capture DOM snapshot before clicking.\n- Use autofill_vault instead of pasting plain-text passwords.",
  },
  {
    slug: "git-release-manager",
    name: "Git Release Manager",
    description: "Drafts semantic changelogs, verifies test suites, and creates clean Git commits.",
    descriptionId:
      "Menyusun catatan rilis semantik, memverifikasi rangkaian uji, dan membuat commit Git yang rapi.",
    instructions:
      "# Git Release Manager Skill\n\n- Run typecheck, lint, and full test suite before committing.\n- Summarize key features and bug fixes accurately from real diffs.",
  },
  {
    slug: "playwright-e2e-tester",
    name: "Playwright E2E Tester",
    description: "Generates deterministic Playwright regression tests from recorded UI flows.",
    descriptionId: "Menghasilkan pengujian regresi Playwright deterministik dari rekaman alur UI.",
    instructions:
      "# Playwright E2E Tester Skill\n\n- Prefer accessible role and label locators.\n- Avoid arbitrary sleeps; await network and DOM assertions.",
  },
  {
    slug: "sqlite-migration-architect",
    name: "SQLite Migration Architect",
    description: "Writes transactional, forward-compatible SQLite WAL schema migrations.",
    descriptionId: "Menulis migrasi skema SQLite WAL transaksional yang kompatibel ke depan.",
    instructions:
      "# SQLite Migration Architect Skill\n\n- Add sequential numbered schema migrations.\n- Never drop existing user data columns without backfill.",
  },
  {
    slug: "security-threat-auditor",
    name: "Security Threat Auditor",
    description: "Audits IPC channels, SQL queries, paths, and token handling against OWASP.",
    descriptionId:
      "Mengaudit kanal IPC, kueri SQL, jalur berkas, dan pengelolaan token terhadap standar OWASP.",
    instructions:
      "# Security Threat Auditor Skill\n\n- Enforce path canonicalization before file reads/writes.\n- Never leak secrets in logs, bundles, or renderer state.",
  },
];
