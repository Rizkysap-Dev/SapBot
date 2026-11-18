import type { CreateAgentInput } from "@sapbot/contracts";

export interface MarketplaceAgentTemplate {
  name: string;
  role: string;
  roleId: string;
  accent: CreateAgentInput["accent"];
  description: string;
  descriptionId: string;
  systemPrompt: string;
}

export interface MarketplaceAppEntry {
  name: string;
  category: string;
  categoryId: string;
  transport: "stdio" | "http";
  command: string;
  args: string[];
  description: string;
  descriptionId: string;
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

const APP_CATALOG_DEFS: Array<[string, string, string, string, string[], string, string]> = [
  // Core & Workspace (1-10)
  [
    "Filesystem MCP",
    "Core Workspace",
    "Ruang Kerja Inti",
    "npx",
    ["-y", "@modelcontextprotocol/server-filesystem", "."],
    "Read, search, and manage local workspace directories over MCP.",
    "Baca, cari, dan kelola direktori ruang kerja lokal lewat MCP.",
  ],
  [
    "Memory Knowledge Graph",
    "Knowledge",
    "Pengetahuan",
    "npx",
    ["-y", "@modelcontextprotocol/server-memory"],
    "Persistent entity-relationship knowledge graph across sessions.",
    "Graf pengetahuan entitas-relasi persisten antar sesi.",
  ],
  [
    "Sequential Thinking",
    "Reasoning",
    "Penalaran",
    "npx",
    ["-y", "@modelcontextprotocol/server-sequential-thinking"],
    "Structured multi-step reasoning scratchpad for complex tasks.",
    "Ruang penalaran bertahap untuk pemecahan masalah kompleks.",
  ],
  [
    "Fetch Web Content",
    "Web & Research",
    "Web & Riset",
    "npx",
    ["-y", "mcp-fetch-server"],
    "Fetch web pages and cleanly convert HTML into Markdown.",
    "Ambil halaman web dan konversi HTML ke Markdown bersih.",
  ],
  [
    "Everything Search",
    "Core Workspace",
    "Ruang Kerja Inti",
    "npx",
    ["-y", "@modelcontextprotocol/server-everything"],
    "Reference MCP server testing prompts, tools, and resources.",
    "Server MCP referensi untuk menguji prompt, alat, dan sumber daya.",
  ],
  [
    "Time & Timezone",
    "Utilities",
    "Utilitas",
    "uvx",
    ["mcp-server-time"],
    "Accurate timezone conversions and scheduling calculations.",
    "Konversi zona waktu akurat dan kalkulasi penjadwalan.",
  ],
  [
    "SQLite MCP",
    "Databases",
    "Basis Data",
    "uvx",
    ["mcp-server-sqlite", "--db-path", "./sapbot.db"],
    "Inspect tables and execute safe SQL queries on SQLite.",
    "Periksa tabel dan jalankan kueri SQL aman pada SQLite.",
  ],
  [
    "Git Repository MCP",
    "Developer Tools",
    "Alat Pengembang",
    "uvx",
    ["mcp-server-git"],
    "Read commit history, branches, diffs, and git status via MCP.",
    "Baca riwayat commit, cabang, diff, dan status git via MCP.",
  ],
  [
    "Playwright Browser MCP",
    "Browser & QA",
    "Peramban & QA",
    "npx",
    ["-y", "@playwright/mcp@latest"],
    "Headless and headed browser automation powered by Playwright.",
    "Otomasi peramban headless & visual berbasis Playwright.",
  ],
  [
    "Puppeteer Browser",
    "Browser & QA",
    "Peramban & QA",
    "npx",
    ["-y", "@modelcontextprotocol/server-puppeteer"],
    "Control Chromium pages, screenshots, and DOM selectors.",
    "Kendalikan halaman Chromium, tangkapan layar, dan selektor DOM.",
  ],

  // Developer Tools & Code Hosting (11-24)
  [
    "GitHub MCP Connector",
    "Developer Tools",
    "Alat Pengembang",
    "npx",
    ["-y", "@modelcontextprotocol/server-github"],
    "Inspect pull requests, issues, workflows, and code reviews.",
    "Periksa pull request, isu, workflow, dan ulasan kode GitHub.",
  ],
  [
    "GitLab MCP",
    "Developer Tools",
    "Alat Pengembang",
    "npx",
    ["-y", "@modelcontextprotocol/server-gitlab"],
    "Manage GitLab merge requests, pipelines, and issue boards.",
    "Kelola merge request, pipeline, dan papan isu GitLab.",
  ],
  [
    "Linear Issues",
    "Project Management",
    "Manajemen Proyek",
    "npx",
    ["-y", "mcp-linear"],
    "Create, triage, and update Linear issues, cycles, and roadmaps.",
    "Buat, triase, dan perbarui isu, siklus, serta roadmap Linear.",
  ],
  [
    "Jira & Atlassian",
    "Project Management",
    "Manajemen Proyek",
    "uvx",
    ["mcp-atlassian"],
    "Search Jira tickets and Confluence knowledge base pages.",
    "Cari tiket Jira dan halaman dokumentasi Confluence.",
  ],
  [
    "Sentry Diagnostics",
    "Observability",
    "Observabilitas",
    "npx",
    ["-y", "@sentry/mcp-server"],
    "Analyze production stack traces, alerts, and releases in Sentry.",
    "Analisis stack trace produksi, peringatan, dan rilis di Sentry.",
  ],
  [
    "Datadog Metrics",
    "Observability",
    "Observabilitas",
    "npx",
    ["-y", "@datadog/mcp-server"],
    "Query logs, APM spans, monitors, and latency dashboards.",
    "Kueri log, trace APM, monitor, dan dasbor latensi Datadog.",
  ],
  [
    "Grafana Dashboards",
    "Observability",
    "Observabilitas",
    "uvx",
    ["mcp-grafana"],
    "Inspect Prometheus/Loki queries and alert statuses in Grafana.",
    "Periksa kueri Prometheus/Loki dan status alarm di Grafana.",
  ],
  [
    "Docker Engine",
    "Infrastructure",
    "Infrastruktur",
    "uvx",
    ["mcp-server-docker"],
    "Manage containers, images, logs, and compose stacks.",
    "Kelola kontainer, image, log, dan stack Docker Compose.",
  ],
  [
    "Kubernetes (k8s)",
    "Infrastructure",
    "Infrastruktur",
    "npx",
    ["-y", "mcp-server-kubernetes"],
    "Inspect pods, deployments, services, and cluster events safely.",
    "Periksa pod, deployment, layanan, dan event klaster Kubernetes.",
  ],
  [
    "Terraform Registry",
    "Infrastructure",
    "Infrastruktur",
    "npx",
    ["-y", "terraform-mcp-server"],
    "Inspect Terraform modules, providers, and state plans.",
    "Periksa modul Terraform, penyedia, dan rencana perubahan state.",
  ],
  [
    "Postman API Runner",
    "Developer Tools",
    "Alat Pengembang",
    "npx",
    ["-y", "@postman/postman-mcp-server"],
    "Run API collections, inspect OpenAPI specs, and test endpoints.",
    "Jalankan koleksi API, periksa skema OpenAPI, dan uji endpoint.",
  ],
  [
    "Context7 Docs",
    "Web & Research",
    "Web & Riset",
    "npx",
    ["-y", "@upstash/context7-mcp"],
    "Fetch version-accurate library docs and TypeScript examples.",
    "Ambil dokumentasi pustaka dan contoh kode sesuai versi terbaru.",
  ],
  [
    "E2B Sandbox",
    "Code Execution",
    "Eksekusi Kode",
    "npx",
    ["-y", "@e2b/mcp-server"],
    "Run isolated cloud microVM Python & JS sandboxes for code tasks.",
    "Jalankan sandbox cloud terisolasi Python & JS untuk tugas kode.",
  ],
  [
    "Browserbase Cloud",
    "Browser & QA",
    "Peramban & QA",
    "npx",
    ["-y", "@browserbasehq/mcp-server-browserbase"],
    "Cloud stealth browser sessions with replayable inspection.",
    "Sesi peramban cloud tangguh dengan rekaman inspeksi.",
  ],

  // Databases & Backend Platforms (25-36)
  [
    "PostgreSQL Inspector",
    "Databases",
    "Basis Data",
    "npx",
    ["-y", "@modelcontextprotocol/server-postgres"],
    "Inspect table schemas and run read-only SQL diagnostics.",
    "Periksa skema tabel dan jalankan diagnostik SQL baca-aman.",
  ],
  [
    "MySQL MCP",
    "Databases",
    "Basis Data",
    "npx",
    ["-y", "@benborla29/mcp-server-mysql"],
    "Browse databases, inspect indexes, and query MySQL schemas.",
    "Jelajahi basis data, indeks, dan kueri skema MySQL.",
  ],
  [
    "MongoDB Compass MCP",
    "Databases",
    "Basis Data",
    "npx",
    ["-y", "mongodb-mcp-server"],
    "Aggregate collections and inspect document indexes in MongoDB.",
    "Agregasi koleksi dan periksa indeks dokumen di MongoDB.",
  ],
  [
    "Redis / Upstash",
    "Databases",
    "Basis Data",
    "npx",
    ["-y", "@upstash/mcp-server"],
    "Inspect cache keys, streams, rate limits, and Redis databases.",
    "Periksa kunci cache, stream, batas laju, dan database Redis.",
  ],
  [
    "Supabase Platform",
    "Cloud & Backend",
    "Cloud & Backend",
    "npx",
    ["-y", "@supabase/mcp-server-supabase"],
    "Manage Supabase SQL migrations, Edge Functions, and Auth tables.",
    "Kelola migrasi SQL Supabase, Edge Functions, dan tabel Auth.",
  ],
  [
    "Firebase Studio MCP",
    "Cloud & Backend",
    "Cloud & Backend",
    "npx",
    ["-y", "firebase-tools@latest", "experimental:mcp"],
    "Inspect Firestore documents, Auth users, and hosting deploys.",
    "Periksa dokumen Firestore, pengguna Auth, dan deployment.",
  ],
  [
    "Neon Serverless Postgres",
    "Cloud & Backend",
    "Cloud & Backend",
    "npx",
    ["-y", "@neondatabase/mcp-server-neon"],
    "Branch Postgres databases, inspect queries, and run migrations.",
    "Buat cabang Postgres, periksa kueri, dan jalankan migrasi.",
  ],
  [
    "Prisma Schema & ORM",
    "Databases",
    "Basis Data",
    "npx",
    ["-y", "prisma", "mcp"],
    "Manage Prisma schema checks, migrations, and Studio previews.",
    "Kelola pemeriksaan skema Prisma, migrasi, dan pratinjau data.",
  ],
  [
    "Qdrant Vector Store",
    "Knowledge",
    "Pengetahuan",
    "uvx",
    ["mcp-server-qdrant"],
    "Semantic embedding search and collection retrieval via Qdrant.",
    "Pencarian vektor semantik dan pengambilan koleksi Qdrant.",
  ],
  [
    "Turso libSQL",
    "Databases",
    "Basis Data",
    "npx",
    ["-y", "mcp-turso"],
    "Query distributed libSQL databases and edge replicas.",
    "Kueri basis data libSQL terdistribusi dan replika edge.",
  ],
  [
    "Snowflake Analytics",
    "Databases",
    "Basis Data",
    "uvx",
    ["mcp-snowflake-server"],
    "Run warehouse SQL analytics queries on Snowflake schemas.",
    "Jalankan kueri analitik gudang data di Snowflake.",
  ],
  [
    "BigQuery MCP",
    "Cloud & Backend",
    "Cloud & Backend",
    "npx",
    ["-y", "@toolbox-sdk/bigquery-mcp"],
    "Explore datasets, dry-run costs, and execute BigQuery SQL.",
    "Jelajahi dataset, estimasi biaya, dan jalankan SQL BigQuery.",
  ],

  // Cloud Hosting & SaaS Productivity (37-50)
  [
    "Cloudflare Workers",
    "Cloud & Backend",
    "Cloud & Backend",
    "npx",
    ["-y", "@cloudflare/mcp-server-cloudflare"],
    "Manage Workers, KV namespaces, R2 buckets, and DNS records.",
    "Kelola Workers, KV namespace, bucket R2, dan catatan DNS.",
  ],
  [
    "Vercel Deployments",
    "Cloud & Backend",
    "Cloud & Backend",
    "npx",
    ["-y", "vercel-mcp-server"],
    "Monitor build logs, preview deployments, and env vars on Vercel.",
    "Pantau log build, pratinjau deploy, dan variabel env di Vercel.",
  ],
  [
    "Netlify Edge & Sites",
    "Cloud & Backend",
    "Cloud & Backend",
    "npx",
    ["-y", "@netlify/mcp"],
    "Deploy Netlify builds, inspect functions, and check site DNS.",
    "Deploy situs Netlify, periksa fungsi serverless, dan DNS.",
  ],
  [
    "AWS Cloud Docs & CLI",
    "Infrastructure",
    "Infrastruktur",
    "uvx",
    ["awslabs.aws-documentation-mcp-server"],
    "Query up-to-date AWS service documentation and API examples.",
    "Cari dokumentasi resmi layanan AWS dan contoh konfigurasi.",
  ],
  [
    "Notion Workspace",
    "Productivity",
    "Produktivitas",
    "npx",
    ["-y", "@notionhq/notion-mcp-server"],
    "Read, create, and update Notion databases, pages, and comments.",
    "Baca, buat, dan perbarui halaman, database, serta komentar Notion.",
  ],
  [
    "Slack Team Channels",
    "Communication",
    "Komunikasi",
    "npx",
    ["-y", "@modelcontextprotocol/server-slack"],
    "Read channel threads, post updates, and summarize discussions.",
    "Baca utas kanal Slack, kirim pembaruan, dan ringkas diskusi.",
  ],
  [
    "Discord Guild Bridge",
    "Communication",
    "Komunikasi",
    "npx",
    ["-y", "discord-mcp"],
    "Send rich embeds, read server threads, and moderate channels.",
    "Kirim embed, baca utas server, dan kelola kanal Discord.",
  ],
  [
    "Google Drive & Docs",
    "Productivity",
    "Produktivitas",
    "npx",
    ["-y", "@modelcontextprotocol/server-gdrive"],
    "Search Google Drive files and read Sheets/Docs content.",
    "Cari berkas Google Drive dan baca isi Docs serta Spreadsheet.",
  ],
  [
    "Google Calendar",
    "Productivity",
    "Produktivitas",
    "npx",
    ["-y", "@cocal/google-calendar-mcp"],
    "List upcoming events, check availability, and book meetings.",
    "Lihat jadwal acara, cek ketersediaan waktu, dan buat agenda.",
  ],
  [
    "Gmail Inbox Triage",
    "Communication",
    "Komunikasi",
    "npx",
    ["-y", "@gongrzhe/server-gmail-autoauth-mcp"],
    "Search emails, summarize threads, and prepare reply drafts.",
    "Cari email, ringkas utas percakapan, dan siapkan draf balasan.",
  ],
  [
    "Obsidian Vault",
    "Knowledge",
    "Pengetahuan",
    "npx",
    ["-y", "mcp-obsidian"],
    "Search Markdown notes, wikilinks, and daily journals locally.",
    "Cari catatan Markdown, tautan wiki, dan jurnal harian lokal.",
  ],
  [
    "Todoist Planner",
    "Productivity",
    "Produktivitas",
    "npx",
    ["-y", "todoist-mcp"],
    "Create tasks, due dates, labels, and daily focus views.",
    "Buat daftar tugas, tenggat waktu, label, dan fokus harian.",
  ],
  [
    "Figma Design Tokens",
    "Design & Media",
    "Desain & Media",
    "npx",
    ["-y", "figma-developer-mcp"],
    "Inspect frames, layout constraints, CSS tokens, and SVG assets.",
    "Periksa frame Figma, token CSS, hierarki layout, dan aset SVG.",
  ],
  [
    "Canva Brand Kit",
    "Design & Media",
    "Desain & Media",
    "npx",
    ["-y", "@canva/mcp-server"],
    "Access Canva design templates, resize layouts, and brand assets.",
    "Akses templat desain Canva, ubah ukuran, dan aset merek.",
  ],

  // Search, Payments, CRM, Security & Commerce (51-64)
  [
    "Brave Web Search",
    "Web & Research",
    "Web & Riset",
    "npx",
    ["-y", "@modelcontextprotocol/server-brave-search"],
    "Live web and local search with structured citations.",
    "Pencarian web langsung dengan kutipan sumber terstruktur.",
  ],
  [
    "Exa Neural Search",
    "Web & Research",
    "Web & Riset",
    "npx",
    ["-y", "exa-mcp-server"],
    "Deep research search across papers, code, and company profiles.",
    "Pencarian riset mendalam untuk makalah, kode, dan profil perusahaan.",
  ],
  [
    "Firecrawl Web Scraper",
    "Web & Research",
    "Web & Riset",
    "npx",
    ["-y", "firecrawl-mcp"],
    "Crawl entire documentation trees into clean LLM-ready Markdown.",
    "Rayapi situs dokumentasi utuh menjadi Markdown siap olah.",
  ],
  [
    "Perplexity Sonar MCP",
    "Web & Research",
    "Web & Riset",
    "npx",
    ["-y", "server-perplexity-ask"],
    "Grounded multi-source web synthesis with citation links.",
    "Sintesis jawaban web multi-sumber lengkap dengan tautan rujukan.",
  ],
  [
    "Tavily Research Search",
    "Web & Research",
    "Web & Riset",
    "npx",
    ["-y", "tavily-mcp"],
    "Fast curated web extraction tailored for research workflows.",
    "Ekstraksi informasi web cepat khusus untuk alur riset agen.",
  ],
  [
    "Stripe Payments",
    "Business & CRM",
    "Bisnis & CRM",
    "npx",
    ["-y", "@stripe/mcp"],
    "Inspect customers, invoices, refunds, and subscription metrics.",
    "Periksa pelanggan, faktur, pengembalian dana, dan metrik langganan.",
  ],
  [
    "HubSpot CRM",
    "Business & CRM",
    "Bisnis & CRM",
    "npx",
    ["-y", "@hubspot/mcp-server"],
    "Manage deals, contacts, pipeline stages, and sales notes.",
    "Kelola prospek, kontak, tahapan pipeline, dan catatan penjualan.",
  ],
  [
    "Shopify Storefront",
    "Business & CRM",
    "Bisnis & CRM",
    "npx",
    ["-y", "@shopify/dev-mcp"],
    "Query Shopify APIs, storefront schemas, orders, and inventory.",
    "Kueri API Shopify, skema etalase, pesanan, dan inventaris.",
  ],
  [
    "Airtable Bases",
    "Productivity",
    "Produktivitas",
    "npx",
    ["-y", "airtable-mcp-server"],
    "Query Airtable tables, filter records, and batch-update rows.",
    "Kueri tabel Airtable, saring rekaman, dan perbarui baris massal.",
  ],
  [
    "Raycast Local Runner",
    "Utilities",
    "Utilitas",
    "npx",
    ["-y", "raycast-mcp"],
    "Trigger Mac quicklinks, snippets, and local workflows.",
    "Jalankan pintasan cepat Mac, cuplikan, dan alur kerja lokal.",
  ],
  [
    "Spotify Media Control",
    "Utilities",
    "Utilitas",
    "uvx",
    ["spotify-mcp"],
    "Search tracks, queue focus playlists, and toggle playback.",
    "Cari lagu, atur daftar putar fokus, dan kontrol pemutaran.",
  ],
  [
    "Semgrep Code SAST",
    "Security",
    "Keamanan",
    "uvx",
    ["semgrep-mcp"],
    "Run static security rules across TypeScript, Python, and Go.",
    "Jalankan pemindaian keamanan statis untuk TypeScript, Python, dan Go.",
  ],
  [
    "Snyk Vulnerability Scan",
    "Security",
    "Keamanan",
    "npx",
    ["-y", "snyk-mcp"],
    "Check dependencies and container images for known CVEs.",
    "Periksa pustaka dependensi dan kontainer terhadap kerentanan CVE.",
  ],
  [
    "Apify Actors Scraper",
    "Web & Research",
    "Web & Riset",
    "npx",
    ["-y", "@apify/actors-mcp-server"],
    "Run structured web extraction actors and export JSON datasets.",
    "Jalankan aktor ekstraksi web terstruktur dan ekspor dataset JSON.",
  ],
];

export const MARKETPLACE_APPS: MarketplaceAppEntry[] = APP_CATALOG_DEFS.map(
  ([name, category, categoryId, transport, args, description, descriptionId]) => ({
    name,
    category,
    categoryId,
    transport,
    command: transport,
    args,
    description,
    descriptionId,
  }),
).map((item, idx) => ({
  ...item,
  command: APP_CATALOG_DEFS[idx]?.[3] ?? "npx",
  transport: "stdio",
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
