import type { CreateMcpServerInput, McpTransport } from "./models";

export type McpCatalogAuthMethod = "none" | "oauth" | "token" | "connector-sync";

export interface McpCatalogEnvField {
  key: string;
  label: string;
  labelId: string;
  placeholder: string;
  secret?: boolean;
  required?: boolean;
  hint?: string;
  hintId?: string;
}

export interface McpCatalogArgField {
  label: string;
  labelId: string;
  placeholder: string;
  flag?: string;
  required?: boolean;
  hint?: string;
  hintId?: string;
}

export interface McpCatalogPreset {
  id: string;
  name: string;
  category: string;
  categoryId: string;
  transport: McpTransport;
  url?: string;
  command?: string;
  args: string[];
  description: string;
  descriptionId: string;
  authMethod: McpCatalogAuthMethod;
  officialRemote?: boolean;
  platform?: "all" | "macos";
  setupHint?: string;
  setupHintId?: string;
  docsUrl?: string;
  requiredEnv?: McpCatalogEnvField[];
  requiredHeaders?: McpCatalogEnvField[];
  requiredArgs?: McpCatalogArgField[];
  legacyFallback?: {
    command: string;
    args: string[];
    requiredEnv?: McpCatalogEnvField[];
  };
}

/**
 * Single source of truth for curated, verified MCP server presets shared across
 * Desktop, Mobile, Core runtime, and Agent tools.
 * Prioritizes official vendor-hosted Streamable HTTP OAuth endpoints and excludes
 * archived/deprecated packages and presets that duplicate native SapBot connectors.
 */
export const MCP_CATALOG_PRESETS: readonly McpCatalogPreset[] = [
  // ---- Official Remote Streamable HTTP OAuth Presets ----
  {
    id: "github",
    name: "GitHub",
    category: "Developer Tools",
    categoryId: "Alat Pengembang",
    transport: "http",
    url: "https://api.githubcopilot.com/mcp/",
    args: [],
    description:
      "Official remote GitHub MCP for repositories, pull requests, issues, code search, and Actions.",
    descriptionId: "MCP resmi GitHub untuk repositori, pull request, issue, pencarian kode, dan Actions.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://github.com/github/github-mcp-server",
    setupHint: "Sign in via Browser OAuth or automatically reuse your connected GitHub Connector token.",
    setupHintId: "Masuk lewat Browser OAuth atau otomatis memakai token Konektor GitHub yang sudah aktif.",
  },
  {
    id: "notion",
    name: "Notion Workspace",
    category: "Productivity",
    categoryId: "Produktivitas",
    transport: "http",
    url: "https://mcp.notion.com/mcp",
    args: [],
    description:
      "Official remote Notion MCP for searching, reading, and updating pages, wikis, and databases.",
    descriptionId: "MCP resmi Notion untuk mencari, membaca, dan memperbarui halaman, wiki, dan database.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://developers.notion.com/docs/mcp",
  },
  {
    id: "linear",
    name: "Linear Issues",
    category: "Developer Tools",
    categoryId: "Alat Pengembang",
    transport: "http",
    url: "https://mcp.linear.app/mcp",
    args: [],
    description: "Official remote Linear MCP for issues, cycles, roadmaps, and team projects.",
    descriptionId: "MCP resmi Linear untuk issue, siklus sprint, roadmap, dan proyek tim.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://linear.app/docs/mcp",
  },
  {
    id: "figma",
    name: "Figma Design",
    category: "Design & Creative",
    categoryId: "Desain & Kreatif",
    transport: "http",
    url: "https://mcp.figma.com/mcp",
    args: [],
    description: "Official remote Figma MCP for reading frames, styles, components, and design tokens.",
    descriptionId: "MCP resmi Figma untuk membaca frame, gaya, komponen, dan token desain.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://help.figma.com/hc/en-us/articles/32132100833559",
  },
  {
    id: "vercel",
    name: "Vercel Deployments",
    category: "Cloud & Infra",
    categoryId: "Cloud & Infra",
    transport: "http",
    url: "https://mcp.vercel.com",
    args: [],
    description:
      "Official remote Vercel MCP for projects, deployments, logs, domains, and environment variables.",
    descriptionId: "MCP resmi Vercel untuk proyek, deployment, log, domain, dan variabel lingkungan.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://vercel.com/docs/mcp",
  },
  {
    id: "cloudflare",
    name: "Cloudflare Workers",
    category: "Cloud & Infra",
    categoryId: "Cloud & Infra",
    transport: "http",
    url: "https://mcp.cloudflare.com/mcp",
    args: [],
    description: "Official remote Cloudflare MCP for Workers, KV, R2, D1, DNS records, and observability.",
    descriptionId: "MCP resmi Cloudflare untuk Workers, KV, R2, D1, DNS, dan observabilitas.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://developers.cloudflare.com/agents/model-context-protocol/",
  },
  {
    id: "supabase",
    name: "Supabase Platform",
    category: "Databases",
    categoryId: "Basis Data",
    transport: "http",
    url: "https://mcp.supabase.com/mcp",
    args: [],
    description:
      "Official remote Supabase MCP for Postgres queries, migrations, Edge Functions, and project management.",
    descriptionId: "MCP resmi Supabase untuk kueri Postgres, migrasi, Edge Functions, dan manajemen proyek.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://supabase.com/docs/guides/getting-started/mcp",
  },
  {
    id: "stripe",
    name: "Stripe Payments",
    category: "Business & CRM",
    categoryId: "Bisnis & CRM",
    transport: "http",
    url: "https://mcp.stripe.com",
    args: [],
    description: "Official remote Stripe MCP for customers, subscriptions, invoices, and payment intents.",
    descriptionId: "MCP resmi Stripe untuk pelanggan, langganan, faktur, dan transaksi pembayaran.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://docs.stripe.com/mcp",
  },
  {
    id: "slack",
    name: "Slack Workspace",
    category: "Communication",
    categoryId: "Komunikasi",
    transport: "http",
    url: "https://mcp.slack.com/mcp",
    args: [],
    description:
      "Official remote Slack MCP for searching workspace history, reading channels, and posting updates.",
    descriptionId: "MCP resmi Slack untuk mencari riwayat workspace, membaca channel, dan mengirim pesan.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://docs.slack.dev/ai/mcp-server",
  },
  {
    id: "sentry",
    name: "Sentry Diagnostics",
    category: "Developer Tools",
    categoryId: "Alat Pengembang",
    transport: "http",
    url: "https://mcp.sentry.dev/mcp",
    args: [],
    description: "Official remote Sentry MCP for inspecting production errors, stack traces, and releases.",
    descriptionId: "MCP resmi Sentry untuk memeriksa error produksi, stack trace, dan rilis.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://docs.sentry.io/product/sentry-mcp/",
  },
  {
    id: "atlassian",
    name: "Jira & Atlassian",
    category: "Developer Tools",
    categoryId: "Alat Pengembang",
    transport: "http",
    url: "https://mcp.atlassian.com/v2/mcp",
    args: [],
    description: "Official remote Atlassian MCP for Jira issues, sprints, and Confluence pages.",
    descriptionId: "MCP resmi Atlassian untuk issue Jira, sprint, dan halaman Confluence.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://www.atlassian.com/platform/remote-mcp-server",
  },
  {
    id: "neon",
    name: "Neon Serverless Postgres",
    category: "Databases",
    categoryId: "Basis Data",
    transport: "http",
    url: "https://mcp.neon.tech/mcp",
    args: [],
    description: "Official remote Neon MCP for serverless Postgres branches, schemas, and SQL execution.",
    descriptionId: "MCP resmi Neon untuk branch Postgres serverless, skema, dan eksekusi SQL.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://neon.tech/docs/ai/neon-mcp-server",
  },
  {
    id: "canva",
    name: "Canva Designs",
    category: "Design & Creative",
    categoryId: "Desain & Kreatif",
    transport: "http",
    url: "https://mcp.canva.com/mcp",
    args: [],
    description: "Official remote Canva MCP for browsing designs, brand kits, comments, and exports.",
    descriptionId: "MCP resmi Canva untuk menelusuri desain, brand kit, komentar, dan ekspor.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://www.canva.dev/docs/connect/",
  },
  {
    id: "context7",
    name: "Context7 Docs",
    category: "Developer Tools",
    categoryId: "Alat Pengembang",
    transport: "http",
    url: "https://mcp.context7.com/mcp",
    args: [],
    description: "Official remote Context7 MCP for up-to-date library and framework documentation.",
    descriptionId: "MCP resmi Context7 untuk dokumentasi library dan framework terbaru.",
    authMethod: "none",
    officialRemote: true,
    docsUrl: "https://context7.com",
    legacyFallback: {
      command: "npx",
      args: ["-y", "@upstash/context7-mcp"],
    },
  },
  {
    id: "hubspot",
    name: "HubSpot CRM",
    category: "Business & CRM",
    categoryId: "Bisnis & CRM",
    transport: "http",
    url: "https://mcp.hubspot.com",
    args: [],
    description: "Official remote HubSpot MCP for CRM contacts, companies, deals, and pipelines.",
    descriptionId: "MCP resmi HubSpot untuk kontak CRM, perusahaan, deal, dan pipeline.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://developers.hubspot.com/mcp",
  },
  {
    id: "datadog",
    name: "Datadog Observability",
    category: "Cloud & Infra",
    categoryId: "Cloud & Infra",
    transport: "http",
    url: "https://mcp.datadoghq.com/v1/mcp",
    args: [],
    description: "Official remote Datadog MCP for logs, metrics, monitors, and incident traces.",
    descriptionId: "MCP resmi Datadog untuk log, metrik, monitor, dan trace insiden.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://docs.datadoghq.com/bits_ai/mcp_server/",
  },
  {
    id: "posthog",
    name: "PostHog Analytics",
    category: "Cloud & Infra",
    categoryId: "Cloud & Infra",
    transport: "http",
    url: "https://mcp.posthog.com/mcp",
    args: [],
    description:
      "Official remote PostHog MCP for product analytics, insights, feature flags, and experiments.",
    descriptionId: "MCP resmi PostHog untuk analitik produk, insight, feature flag, dan eksperimen.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://posthog.com/docs/model-context-protocol",
  },
  {
    id: "asana",
    name: "Asana Projects",
    category: "Productivity",
    categoryId: "Produktivitas",
    transport: "http",
    url: "https://mcp.asana.com/sse",
    args: [],
    description: "Official remote Asana MCP for tasks, assignees, portfolios, and project timelines.",
    descriptionId: "MCP resmi Asana untuk tugas, penugasan, portofolio, dan jadwal proyek.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://developers.asana.com/docs/using-asanas-model-context-protocol-mcp-server",
  },
  {
    id: "intercom",
    name: "Intercom Support",
    category: "Business & CRM",
    categoryId: "Bisnis & CRM",
    transport: "http",
    url: "https://mcp.intercom.com/mcp",
    args: [],
    description: "Official remote Intercom MCP for customer conversations, tickets, and help articles.",
    descriptionId: "MCP resmi Intercom untuk percakapan pelanggan, tiket, dan artikel bantuan.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://developers.intercom.com/docs/guides/mcp",
  },
  {
    id: "paypal",
    name: "PayPal Commerce",
    category: "Business & CRM",
    categoryId: "Bisnis & CRM",
    transport: "http",
    url: "https://mcp.paypal.com/mcp",
    args: [],
    description: "Official remote PayPal MCP for invoices, orders, disputes, and payment reporting.",
    descriptionId: "MCP resmi PayPal untuk faktur, pesanan, sengketa, dan laporan pembayaran.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://mcp.paypal.com",
  },
  {
    id: "apify",
    name: "Apify Actors",
    category: "Web & Research",
    categoryId: "Web & Riset",
    transport: "http",
    url: "https://mcp.apify.com",
    args: [],
    description: "Official remote Apify MCP for web scraping actors, datasets, and structured extraction.",
    descriptionId: "MCP resmi Apify untuk aktor web scraping, dataset, dan ekstraksi terstruktur.",
    authMethod: "oauth",
    officialRemote: true,
    docsUrl: "https://mcp.apify.com",
    legacyFallback: {
      command: "npx",
      args: ["-y", "@apify/actors-mcp-server"],
      requiredEnv: [
        {
          key: "APIFY_TOKEN",
          label: "Apify API Token",
          labelId: "Token API Apify",
          placeholder: "apify_api_...",
          secret: true,
          required: true,
        },
      ],
    },
  },

  // ---- Verified Local / Token MCP Presets ----
  {
    id: "filesystem",
    name: "Filesystem MCP",
    category: "Core Workspace",
    categoryId: "Ruang Kerja Inti",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    description: "Scoped read/write access to an explicit workspace directory.",
    descriptionId: "Akses baca/tulis terisolasi ke direktori ruang kerja tertentu.",
    authMethod: "none",
    requiredArgs: [
      {
        label: "Allowed Directory Path",
        labelId: "Path Direktori yang Diizinkan",
        placeholder: "/path/to/workspace",
        required: true,
      },
    ],
  },
  {
    id: "memory",
    name: "Memory Knowledge Graph",
    category: "Core Workspace",
    categoryId: "Ruang Kerja Inti",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
    description: "Persistent entity-relation knowledge graph across sessions.",
    descriptionId: "Graf pengetahuan entitas-relasi persisten antar sesi.",
    authMethod: "none",
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    category: "Reasoning",
    categoryId: "Penalaran",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
    description: "Structured multi-step reasoning scratchpad for complex problem solving.",
    descriptionId: "Ruang penalaran bertahap untuk pemecahan masalah kompleks.",
    authMethod: "none",
  },
  {
    id: "time",
    name: "Time & Timezone",
    category: "Utilities",
    categoryId: "Utilitas",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-time"],
    description: "Accurate timezone conversions and scheduling calculations.",
    descriptionId: "Konversi zona waktu akurat dan kalkulasi penjadwalan.",
    authMethod: "none",
  },
  {
    id: "git",
    name: "Local Git",
    category: "Developer Tools",
    categoryId: "Alat Pengembang",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-git"],
    description: "Inspect local Git repository history, diffs, branches, and commits.",
    descriptionId: "Periksa riwayat repositori Git lokal, diff, branch, dan commit.",
    authMethod: "none",
  },
  {
    id: "playwright",
    name: "Playwright Browser MCP",
    category: "Browser & QA",
    categoryId: "Peramban & QA",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@playwright/mcp@latest", "--headless"],
    description: "Official Playwright MCP for structured browser automation and QA checks.",
    descriptionId: "MCP resmi Playwright untuk otomasi peramban dan pengujian QA terstruktur.",
    authMethod: "none",
  },
  {
    id: "mongodb",
    name: "MongoDB MCP",
    category: "Databases",
    categoryId: "Basis Data",
    transport: "stdio",
    command: "npx",
    args: ["-y", "mongodb-mcp-server"],
    description: "Official MongoDB MCP for inspecting collections, schemas, and running queries.",
    descriptionId: "MCP resmi MongoDB untuk memeriksa koleksi, skema, dan menjalankan kueri.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "MDB_MCP_CONNECTION_STRING",
        label: "MongoDB Connection String",
        labelId: "String Koneksi MongoDB",
        placeholder: "mongodb+srv://user:pass@cluster.mongodb.net/db",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "prisma",
    name: "Prisma Schema & ORM",
    category: "Databases",
    categoryId: "Basis Data",
    transport: "stdio",
    command: "npx",
    args: ["-y", "prisma", "mcp"],
    description: "Official Prisma CLI MCP for schema inspection, migrations, and Prisma Postgres.",
    descriptionId: "MCP resmi Prisma CLI untuk inspeksi skema, migrasi, dan Prisma Postgres.",
    authMethod: "none",
  },
  {
    id: "qdrant",
    name: "Qdrant Vector Store",
    category: "Databases",
    categoryId: "Basis Data",
    transport: "stdio",
    command: "uvx",
    args: ["mcp-server-qdrant"],
    description: "Official Qdrant MCP for semantic memory storage and vector retrieval.",
    descriptionId: "MCP resmi Qdrant untuk penyimpanan memori semantik dan pencarian vektor.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "QDRANT_URL",
        label: "Qdrant URL",
        labelId: "URL Qdrant",
        placeholder: "https://your-cluster.qdrant.io",
        required: true,
      },
      {
        key: "QDRANT_API_KEY",
        label: "Qdrant API Key",
        labelId: "Kunci API Qdrant",
        placeholder: "qdrant_...",
        secret: true,
        required: false,
      },
    ],
  },
  {
    id: "netlify",
    name: "Netlify Sites",
    category: "Cloud & Infra",
    categoryId: "Cloud & Infra",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@netlify/mcp"],
    description: "Official Netlify MCP for deploying sites, managing env vars, and inspecting logs.",
    descriptionId: "MCP resmi Netlify untuk deploy situs, kelola env var, dan periksa log.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "NETLIFY_PERSONAL_ACCESS_TOKEN",
        label: "Netlify Personal Access Token",
        labelId: "Token Akses Pribadi Netlify",
        placeholder: "nfp_...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "aws-docs",
    name: "AWS Cloud Docs",
    category: "Cloud & Infra",
    categoryId: "Cloud & Infra",
    transport: "stdio",
    command: "uvx",
    args: ["awslabs.aws-documentation-mcp-server"],
    description: "Official AWS Labs MCP for searching and reading AWS service documentation.",
    descriptionId: "MCP resmi AWS Labs untuk mencari dan membaca dokumentasi layanan AWS.",
    authMethod: "none",
  },
  {
    id: "postman",
    name: "Postman API Runner",
    category: "Developer Tools",
    categoryId: "Alat Pengembang",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@postman/postman-mcp-server"],
    description: "Official Postman MCP for managing collections, environments, and API specs.",
    descriptionId: "MCP resmi Postman untuk mengelola koleksi, lingkungan, dan spesifikasi API.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "POSTMAN_API_KEY",
        label: "Postman API Key",
        labelId: "Kunci API Postman",
        placeholder: "PMAK-...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "e2b",
    name: "E2B Sandbox",
    category: "Developer Tools",
    categoryId: "Alat Pengembang",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@e2b/mcp-server"],
    description: "Official E2B MCP for running isolated cloud code sandboxes.",
    descriptionId: "MCP resmi E2B untuk menjalankan sandbox kode cloud terisolasi.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "E2B_API_KEY",
        label: "E2B API Key",
        labelId: "Kunci API E2B",
        placeholder: "e2b_...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "browserbase",
    name: "Browserbase Cloud",
    category: "Browser & QA",
    categoryId: "Peramban & QA",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@browserbasehq/mcp-server-browserbase"],
    description: "Official Browserbase MCP for stealth cloud headless browsers.",
    descriptionId: "MCP resmi Browserbase untuk peramban headless cloud stealth.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "BROWSERBASE_API_KEY",
        label: "Browserbase API Key",
        labelId: "Kunci API Browserbase",
        placeholder: "bb_live_...",
        secret: true,
        required: true,
      },
      {
        key: "BROWSERBASE_PROJECT_ID",
        label: "Browserbase Project ID",
        labelId: "ID Proyek Browserbase",
        placeholder: "proj_...",
        required: true,
      },
    ],
  },
  {
    id: "firecrawl",
    name: "Firecrawl Web Scraper",
    category: "Web & Research",
    categoryId: "Web & Riset",
    transport: "stdio",
    command: "npx",
    args: ["-y", "firecrawl-mcp"],
    description: "Official Firecrawl MCP for crawling sites and extracting structured Markdown.",
    descriptionId: "MCP resmi Firecrawl untuk merayapi situs dan mengekstrak Markdown terstruktur.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "FIRECRAWL_API_KEY",
        label: "Firecrawl API Key",
        labelId: "Kunci API Firecrawl",
        placeholder: "fc-...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "brave-search",
    name: "Brave Web Search",
    category: "Web & Research",
    categoryId: "Web & Riset",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@brave/brave-search-mcp-server"],
    description: "Official Brave Search MCP (replacement for the archived reference package).",
    descriptionId: "MCP resmi Brave Search (pengganti paket arsip lama).",
    authMethod: "token",
    requiredEnv: [
      {
        key: "BRAVE_API_KEY",
        label: "Brave Search API Key",
        labelId: "Kunci API Brave Search",
        placeholder: "BSA...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "perplexity",
    name: "Perplexity Sonar MCP",
    category: "Web & Research",
    categoryId: "Web & Riset",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@perplexity-ai/mcp-server"],
    description: "Official Perplexity MCP for real-time cited web answers and deep research.",
    descriptionId: "MCP resmi Perplexity untuk jawaban web tersitasi real-time dan riset mendalam.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "PERPLEXITY_API_KEY",
        label: "Perplexity API Key",
        labelId: "Kunci API Perplexity",
        placeholder: "pplx-...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "semgrep",
    name: "Semgrep Code SAST",
    category: "Security",
    categoryId: "Keamanan",
    transport: "stdio",
    command: "uvx",
    args: ["semgrep-mcp"],
    description: "Official Semgrep MCP for static security analysis across repositories.",
    descriptionId: "MCP resmi Semgrep untuk analisis keamanan statis di seluruh repositori.",
    authMethod: "none",
  },
  {
    id: "obsidian",
    name: "Obsidian Vault",
    category: "Productivity",
    categoryId: "Produktivitas",
    transport: "stdio",
    command: "npx",
    args: ["-y", "mcp-obsidian"],
    description: "Read and search local Obsidian Markdown vaults via Local REST API.",
    descriptionId: "Baca dan cari catatan Obsidian lokal melalui Local REST API.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "OBSIDIAN_API_KEY",
        label: "Obsidian Local REST API Key",
        labelId: "Kunci Local REST API Obsidian",
        placeholder: "obs_...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "airtable",
    name: "Airtable Bases",
    category: "Business & CRM",
    categoryId: "Bisnis & CRM",
    transport: "stdio",
    command: "npx",
    args: ["-y", "airtable-mcp-server"],
    description: "Query and update Airtable bases, tables, and records.",
    descriptionId: "Kueri dan perbarui base, tabel, dan record Airtable.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "AIRTABLE_API_KEY",
        label: "Airtable Personal Access Token",
        labelId: "Token Akses Pribadi Airtable",
        placeholder: "pat...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "todoist",
    name: "Todoist Planner",
    category: "Productivity",
    categoryId: "Produktivitas",
    transport: "stdio",
    command: "npx",
    args: ["-y", "todoist-mcp"],
    description: "Manage Todoist tasks, projects, labels, and due dates.",
    descriptionId: "Kelola tugas, proyek, label, dan tenggat waktu Todoist.",
    authMethod: "token",
    requiredEnv: [
      {
        key: "TODOIST_API_TOKEN",
        label: "Todoist API Token",
        labelId: "Token API Todoist",
        placeholder: "todoist_...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "discord",
    name: "Discord Guild MCP",
    category: "Communication",
    categoryId: "Komunikasi",
    transport: "stdio",
    command: "npx",
    args: ["-y", "discord-mcp"],
    description:
      "Outbound agent tool for reading and posting to Discord channels (distinct from inbound Bridges).",
    descriptionId:
      "Alat keluar untuk membaca dan mengirim ke channel Discord (berbeda dari Bridge chat masuk).",
    authMethod: "token",
    requiredEnv: [
      {
        key: "DISCORD_TOKEN",
        label: "Discord Bot Token",
        labelId: "Token Bot Discord",
        placeholder: "MT...",
        secret: true,
        required: true,
      },
    ],
  },
  {
    id: "raycast",
    name: "Raycast Local Runner",
    category: "Utilities",
    categoryId: "Utilitas",
    transport: "stdio",
    command: "npx",
    args: ["-y", "raycast-mcp"],
    description: "Trigger local macOS Raycast extensions and quicklinks.",
    descriptionId: "Jalankan ekstensi dan quicklink Raycast lokal di macOS.",
    authMethod: "none",
    platform: "macos",
  },
];

export const REMOTE_OAUTH_MCP_PRESETS: readonly McpCatalogPreset[] = MCP_CATALOG_PRESETS.filter(
  (preset) => preset.transport === "http" && Boolean(preset.url),
);

export function findMcpCatalogPresetByIdOrName(query: string): McpCatalogPreset | undefined {
  const norm = query.trim().toLowerCase();
  if (!norm) return undefined;
  return (
    MCP_CATALOG_PRESETS.find((p) => p.id.toLowerCase() === norm || p.name.toLowerCase() === norm) ??
    MCP_CATALOG_PRESETS.find((p) => p.name.toLowerCase().includes(norm) || norm.includes(p.id.toLowerCase()))
  );
}

export interface ParsedMcpJsonImport {
  servers: CreateMcpServerInput[];
  warnings: string[];
}

function sanitizeStringRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (typeof v === "string") {
      out[key] = v;
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[key] = String(v);
    }
  }
  return out;
}

function parseSingleServerObject(
  fallbackName: string,
  rawObj: Record<string, unknown>,
  warnings: string[],
): CreateMcpServerInput | null {
  const name =
    typeof rawObj.name === "string" && rawObj.name.trim().length > 0
      ? rawObj.name.trim().slice(0, 120)
      : fallbackName.trim().slice(0, 120);
  if (!name) {
    warnings.push("Skipped an MCP entry without a valid server name.");
    return null;
  }

  const rawUrl =
    typeof rawObj.url === "string"
      ? rawObj.url.trim()
      : typeof rawObj.serverUrl === "string"
        ? rawObj.serverUrl.trim()
        : typeof rawObj.httpUrl === "string"
          ? rawObj.httpUrl.trim()
          : "";
  const rawCommand = typeof rawObj.command === "string" ? rawObj.command.trim() : "";
  const rawType = typeof rawObj.type === "string" ? rawObj.type.trim().toLowerCase() : "";
  const isHttp =
    rawType === "http" ||
    rawType === "sse" ||
    rawType === "streamable-http" ||
    rawType === "streamablehttp" ||
    (Boolean(rawUrl) && !rawCommand);

  if (isHttp) {
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      warnings.push(`Skipped "${name}": HTTP MCP server requires an http(s):// url.`);
      return null;
    }
    return {
      name,
      transport: "http",
      command: null,
      args: [],
      env: {},
      url: rawUrl,
      headers: sanitizeStringRecord(rawObj.headers),
      enabled: rawObj.disabled === true ? false : rawObj.enabled !== false,
    };
  }

  if (!rawCommand) {
    warnings.push(`Skipped "${name}": STDIO MCP server requires a command or HTTP url.`);
    return null;
  }
  const args = Array.isArray(rawObj.args)
    ? rawObj.args.filter((item): item is string => typeof item === "string")
    : [];

  return {
    name,
    transport: "stdio",
    command: rawCommand,
    args,
    env: sanitizeStringRecord(rawObj.env),
    url: null,
    headers: {},
    enabled: rawObj.disabled === true ? false : rawObj.enabled !== false,
  };
}

/**
 * Parses standard `mcpServers` JSON snippets (or a single server JSON object)
 * into validated `CreateMcpServerInput[]` entries ready to import into SapBot.
 */
export function parseMcpServersJsonSnippet(rawJson: string): ParsedMcpJsonImport {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new Error("Paste a JSON snippet containing mcpServers or a server configuration.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error('MCP JSON must be an object (e.g. { "mcpServers": { ... } }).');
  }

  const root = parsed as Record<string, unknown>;
  const warnings: string[] = [];
  const servers: CreateMcpServerInput[] = [];

  const mapSource =
    root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)
      ? (root.mcpServers as Record<string, unknown>)
      : root.servers && typeof root.servers === "object" && !Array.isArray(root.servers)
        ? (root.servers as Record<string, unknown>)
        : null;

  if (mapSource) {
    for (const [key, val] of Object.entries(mapSource)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      if (!val || typeof val !== "object" || Array.isArray(val)) {
        warnings.push(`Skipped "${key}": entry must be an object.`);
        continue;
      }
      const item = parseSingleServerObject(key, val as Record<string, unknown>, warnings);
      if (item) servers.push(item);
    }
  } else if (
    typeof root.command === "string" ||
    typeof root.url === "string" ||
    typeof root.serverUrl === "string" ||
    typeof root.httpUrl === "string"
  ) {
    const item = parseSingleServerObject(
      typeof root.name === "string" ? root.name : "Imported MCP",
      root,
      warnings,
    );
    if (item) servers.push(item);
  } else {
    // Support bare `{ "serverName": { command/url ... } }` map
    for (const [key, val] of Object.entries(root)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const item = parseSingleServerObject(key, val as Record<string, unknown>, warnings);
      if (item) servers.push(item);
    }
  }

  if (servers.length === 0) {
    throw new Error(
      warnings[0] ??
        'No valid MCP servers found. Expected { "mcpServers": { "name": { "url" | "command" } } }.',
    );
  }
  return { servers, warnings };
}
