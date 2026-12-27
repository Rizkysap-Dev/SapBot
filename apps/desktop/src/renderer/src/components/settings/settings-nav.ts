import {
  Bell,
  Blocks,
  Bot,
  CircleArrowDown,
  Cpu,
  Database,
  FolderSync,
  Globe,
  HardDrive,
  KeyRound,
  Mic,
  Monitor,
  MousePointer2,
  Palette,
  Plug,
  Power,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserRound,
  Webhook,
} from "lucide-react";
import type React from "react";

export type PersonalTabId =
  | "general"
  | "appearance"
  | "notifications"
  | "voice"
  | "profile"
  | "mobile-connect"
  | "app-behavior"
  | "computer-use"
  | "updates";

export type ServerSectionId =
  | "general"
  | "personality"
  | "agents"
  | "memory"
  | "security"
  | "vault"
  | "desktop"
  | "mcp"
  | "storage"
  | "sites"
  | "providers"
  | "import"
  | "transfer"
  | "routines"
  | "browser-profiles"
  | "connectors"
  | "audit";

export interface SettingsSearchRow {
  mode: "personal" | "server";
  tab: PersonalTabId | ServerSectionId;
  title: string;
  titleId: string;
  description: string;
  descriptionId: string;
  keywords: string;
}

export interface SettingsNavItem<T extends string> {
  id: T;
  label: string;
  description: string;
  group?: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const PERSONAL_NAV_ITEMS: Array<SettingsNavItem<PersonalTabId>> = [
  {
    id: "general",
    label: "General",
    description: "Conversation shortcuts, busy behavior, steps visibility, and external links.",
    group: "Preferences",
    icon: Settings,
  },
  {
    id: "appearance",
    label: "Appearance",
    description: "Theme palettes, interface language, chat colors, interface size, and fonts.",
    group: "Preferences",
    icon: Palette,
  },
  {
    id: "notifications",
    label: "Notifications",
    description: "Per-agent notification matrix, desktop alerts, preview, and completion sounds.",
    group: "Preferences",
    icon: Bell,
  },
  {
    id: "voice",
    label: "Voice",
    description: "Local & cloud dictation models, spoken languages, and TTS voices.",
    group: "Preferences",
    icon: Mic,
  },
  {
    id: "profile",
    label: "Profile",
    description: "Your local identity, chat color, and workspace activity card.",
    group: "Account & Mobile",
    icon: UserRound,
  },
  {
    id: "mobile-connect",
    label: "Mobile Connect",
    description: "Pair your iPhone or Android device over LAN, Tailscale, or custom domain QR code.",
    group: "Account & Mobile",
    icon: Smartphone,
  },
  {
    id: "app-behavior",
    label: "App Behavior",
    description: "Startup login item, quit guard, menu bar background mode, and sleep prevention.",
    group: "This App",
    icon: Power,
  },
  {
    id: "computer-use",
    label: "Computer Use",
    description: "GUI automation permissions (macOS Accessibility & Screen Recording or VPS display).",
    group: "This App",
    icon: MousePointer2,
  },
  {
    id: "updates",
    label: "Updates",
    description: "Release track, version checks, and release diagnostics.",
    group: "This App",
    icon: CircleArrowDown,
  },
];

export const SERVER_NAV_ITEMS: Array<SettingsNavItem<ServerSectionId>> = [
  {
    id: "general",
    label: "General & Instructions",
    description: "Host computer identity, workspace path, and host-wide system instructions.",
    group: "Host Configuration",
    icon: Server,
  },
  {
    id: "agents",
    label: "Agent Defaults",
    description: "Default timezone, turn limits, parallel tasks, budgets, and Git co-author trailer.",
    group: "Host Configuration",
    icon: Bot,
  },
  {
    id: "memory",
    label: "Memory",
    description: "Max memories per agent, RAG indexing, and automatic skill learning.",
    group: "Host Configuration",
    icon: Database,
  },
  {
    id: "providers",
    label: "Providers",
    description: "Configure 23 coding CLIs & APIs, Local Server Probes, Custom Providers, and ACP.",
    group: "Runtime & Models",
    icon: Cpu,
  },
  {
    id: "mcp",
    label: "MCP, Plugins & A2A",
    description:
      "Model Context Protocol servers, ~/.sapbot/plugins discovery, A2A Agent Card, and Hosted Web Console.",
    group: "Runtime & Models",
    icon: Plug,
  },
  {
    id: "browser-profiles",
    label: "Search, Media & Browser",
    description:
      "Multi-provider web search (Tavily, Brave, Exa, Perplexity, SearXNG), native image & voiceover generation (Gemini Nano Banana, OpenAI, Flux, ElevenLabs), Chromium sessions, and proxies.",
    group: "Runtime & Models",
    icon: Globe,
  },
  {
    id: "connectors",
    label: "Integrations & Connectors",
    description:
      "GitHub, Google Workspace, LinkedIn, Composio, Apple Apps, 1Password, Bitwarden, and Proton Pass.",
    group: "Runtime & Models",
    icon: Blocks,
  },
  {
    id: "security",
    label: "Security & Access",
    description: "VPS Owner account, Remote Admin PIN, Touch ID unlock, active devices, and kill-switch.",
    group: "Security & System",
    icon: ShieldCheck,
  },
  {
    id: "vault",
    label: "Password Vault",
    description: "AES-256-GCM encrypted credentials for agent browser autofill & API secrets.",
    group: "Security & System",
    icon: KeyRound,
  },
  {
    id: "desktop",
    label: "Remote Desktop",
    description: "Screen sharing & remote control policies for this host.",
    group: "Security & System",
    icon: Monitor,
  },
  {
    id: "audit",
    label: "Audit Log",
    description: "Chronological security, vault, provider, and tool execution log.",
    group: "Security & System",
    icon: ShieldAlert,
  },
  {
    id: "storage",
    label: "Storage",
    description: "Workspace database path, disk footprint, and system diagnostics.",
    group: "Data & Operations",
    icon: HardDrive,
  },
  {
    id: "sites",
    label: "Hosted Sites",
    description: "Local dev servers and preview ports managed on this host.",
    group: "Data & Operations",
    icon: Globe,
  },
  {
    id: "transfer",
    label: "Backup & Migration",
    description: "Export/restore full workspace backups and import Claude Code or Codex CLI sessions.",
    group: "Data & Operations",
    icon: FolderSync,
  },
  {
    id: "routines",
    label: "Routines & Bridges",
    description: "Host-wide cron routines, webhooks, and Telegram/Discord/Slack bridges summary.",
    group: "Data & Operations",
    icon: Webhook,
  },
];

export const SEARCH_INDEX: readonly SettingsSearchRow[] = [
  {
    mode: "personal",
    tab: "general",
    title: "Send shortcut (Enter vs Cmd+Enter)",
    titleId: "Pintasan kirim (Enter vs Cmd+Enter)",
    description: "Choose whether Enter or Command+Enter sends a message",
    descriptionId: "Pilih apakah Enter atau Command+Enter mengirim pesan",
    keywords: "enter send shortcut keyboard pintasan kirim pesan umum",
  },
  {
    mode: "personal",
    tab: "general",
    title: "Show agent steps",
    titleId: "Tampilkan langkah agen",
    description: "Expand thinking and tool execution steps by default",
    descriptionId: "Bentangkan langkah penalaran dan eksekusi alat secara bawaan",
    keywords: "steps thinking reasoning tools expand langkah agen penalaran",
  },
  {
    mode: "personal",
    tab: "general",
    title: "Compact message actions",
    titleId: "Aksi pesan ringkas",
    description: "Show React, Reply, Branch and Pin beside messages",
    descriptionId: "Tampilkan Reaksi, Balas, Cabangkan, dan Sematkan di samping pesan",
    keywords: "compact message actions react pin aksi pesan ringkas",
  },
  {
    mode: "personal",
    tab: "general",
    title: "When agent is busy (Queue vs Steer)",
    titleId: "Saat agen sibuk (Antre vs Arahkan)",
    description: "Queue messages or steer running turn immediately",
    descriptionId: "Masukkan pesan ke antrean atau arahkan giliran berjalan segera",
    keywords: "busy queue steer turn antre sibuk",
  },
  {
    mode: "personal",
    tab: "appearance",
    title: "Theme & Color Palette",
    titleId: "Tema & Palet Warna",
    description: "Switch between Dark, Light, Tokyo Night, Catppuccin, Emerald, and custom themes",
    descriptionId: "Beralih antara tema Gelap, Terang, Tokyo Night, Catppuccin, Emerald, dan tema kustom",
    keywords: "theme dark light color palette tema warna tampilan",
  },
  {
    mode: "personal",
    tab: "appearance",
    title: "Interface Language (English / Bahasa Indonesia)",
    titleId: "Bahasa Antarmuka (English / Bahasa Indonesia)",
    description: "Switch the SapBot interface language between English and Indonesian",
    descriptionId: "Ubah bahasa antarmuka SapBot antara Bahasa Indonesia dan English",
    keywords: "language bahasa english indonesia locale translation ganti bahasa",
  },
  {
    mode: "personal",
    tab: "appearance",
    title: "Interface size & Fonts",
    titleId: "Ukuran antarmuka & Font",
    description: "Scale UI 80% to 120% and choose interface & code fonts",
    descriptionId: "Skalakan antarmuka 80% hingga 120% serta pilih font antarmuka dan kode",
    keywords: "zoom font size text monospace ukuran antarmuka huruf",
  },
  {
    mode: "personal",
    tab: "notifications",
    title: "Desktop notifications & Completion sound",
    titleId: "Notifikasi desktop & Suara selesai",
    description: "Configure macOS notifications, message previews, and sound themes",
    descriptionId: "Atur notifikasi macOS, pratinjau pesan, dan tema suara",
    keywords:
      "notifications sound alert mute dnd quiet hours escalation push notifikasi pemberitahuan suara jam tenang",
  },
  {
    mode: "personal",
    tab: "voice",
    title: "Dictation model & Spoken replies (TTS)",
    titleId: "Model dikte & Balasan suara (TTS)",
    description: "Whisper, ElevenLabs, and System speech dictation and voice synthesis",
    descriptionId: "Dikte ucapan dan sintesis suara melalui Whisper, ElevenLabs, dan suara sistem",
    keywords: "voice dictation speech tts microphone suara dikte mikrofon",
  },
  {
    mode: "personal",
    tab: "mobile-connect",
    title: "Connect Phone & QR Pairing",
    titleId: "Hubungkan Ponsel & Kode QR",
    description: "Pair SapBot Mobile companion app over LAN or Tailscale",
    descriptionId: "Pasangkan aplikasi pendamping SapBot Mobile melalui LAN atau Tailscale",
    keywords: "mobile connect phone iphone android qr pair tailscale seluler tautkan hubungkan ponsel",
  },
  {
    mode: "personal",
    tab: "app-behavior",
    title: "Launch at login & Keep Mac awake",
    titleId: "Buka saat masuk & Cegah Mac tidur",
    description: "Startup behavior, quit confirmation guard, and sleep prevention",
    descriptionId: "Perilaku startup, konfirmasi keluar, dan pencegahan Mac tidur",
    keywords: "startup login awake battery quit menu bar perilaku aplikasi",
  },
  {
    mode: "personal",
    tab: "computer-use",
    title: "Computer Use (Accessibility & Screen Recording)",
    titleId: "Kontrol Komputer (Aksesibilitas & Perekaman Layar)",
    description: "Allow agents to capture screenshots and automate macOS apps",
    descriptionId: "Izinkan agen mengambil tangkapan layar dan mengotomatiskan aplikasi macOS",
    keywords: "computer use accessibility screen recording screenshot penggunaan komputer aksesibilitas",
  },
  {
    mode: "server",
    tab: "providers",
    title: "Coding Agent Providers (Claude, Codex, Gemini, Grok, Cursor, Ollama)",
    titleId: "Penyedia Agen Pemrograman (Claude, Codex, Gemini, Grok, Cursor, Ollama)",
    description: "Connect CLI tools, API keys, local servers, and custom endpoints",
    descriptionId: "Hubungkan alat CLI, kunci API, server lokal, dan endpoint kustom",
    keywords:
      "providers claude codex gemini grok cursor cline kimi ollama api key penyedia akun email langganan",
  },
  {
    mode: "server",
    tab: "mcp",
    title: "MCP Servers (STDIO & HTTP)",
    titleId: "Server MCP (STDIO & HTTP)",
    description: "Manage Model Context Protocol servers and inspect tools",
    descriptionId: "Kelola server Model Context Protocol dan periksa daftar alat",
    keywords: "mcp tools stdio http server alat",
  },
  {
    mode: "server",
    tab: "vault",
    title: "Encrypted Password & Secret Vault",
    titleId: "Brankas Kata Sandi & Rahasia Terenkripsi",
    description: "Store credentials in AES-256-GCM vault for browser autofill",
    descriptionId: "Simpan kredensial di brankas AES-256-GCM untuk isi otomatis browser",
    keywords: "vault password secret key autofill brankas kata sandi rahasia",
  },
  {
    mode: "personal",
    tab: "profile",
    title: "Local profile, Handle & Role Bio",
    titleId: "Profil Lokal, Handle & Bio Peran",
    description: "Customize your display name, avatar chat color, and activity summary",
    descriptionId: "Atur nama tampilan, warna avatar obrolan, dan ringkasan aktivitas",
    keywords: "profile avatar name bio color profil nama warna",
  },
  {
    mode: "personal",
    tab: "updates",
    title: "App Updates & Release Channel",
    titleId: "Pembaruan Aplikasi & Jalur Rilis",
    description: "Check for SapBot updates, switch channels, and inspect build version",
    descriptionId: "Periksa pembaruan SapBot, ganti kanal rilis, dan lihat versi aplikasi",
    keywords: "update version release channel beta pembaruan versi",
  },
  {
    mode: "server",
    tab: "general",
    title: "Host Identity, Workspace & Global Instructions",
    titleId: "Identitas Host, Workspace & Instruksi Global",
    description: "Computer name, workspace path, and shared system instructions across agents",
    descriptionId: "Nama komputer, direktori workspace, dan instruksi sistem dasar semua agen",
    keywords:
      "computer host workspace folder path personality system prompt instructions direktori komputer kepribadian instruksi",
  },
  {
    mode: "server",
    tab: "agents",
    title: "Agent Defaults, Turbo Mode & Limits",
    titleId: "Default Agen, Mode Turbo & Batas",
    description: "Timezone, max turns, parallel limits, global Turbo permission, and Git co-author",
    descriptionId: "Zona waktu, batas giliran, paralelisme, izin Turbo global, dan co-author Git",
    keywords: "agent defaults turbo timezone max turns budget git co-author agen default",
  },
  {
    mode: "server",
    tab: "memory",
    title: "Host Memory & Auto Skill Learning",
    titleId: "Memori Host & Pembelajaran Skill Otomatis",
    description: "Per-agent memory cap and automatic workflow/skill distillation",
    descriptionId: "Batas memori per agen dan ekstraksi skill otomatis",
    keywords: "memory cap skill learning auto rag embeddings knowledge base obsidian vector memori",
  },
  {
    mode: "server",
    tab: "security",
    title: "Owner Account, Remote Admin PIN, Touch ID & Active Devices",
    titleId: "Akun Owner, PIN Admin Server, Touch ID & Perangkat Aktif",
    description:
      "Configure VPS Owner login, Remote Admin PIN, Touch ID unlock, device approvals, and kill-switch",
    descriptionId:
      "Atur akun Owner VPS, PIN Admin, buka kunci Touch ID, persetujuan perangkat, dan kill-switch",
    keywords:
      "security access owner account password admin pin touch id face id keychain sessions devices approval kill-switch bridge token keamanan akun owner pin admin perangkat",
  },
  {
    mode: "server",
    tab: "desktop",
    title: "Remote Desktop & Screen Control",
    titleId: "Desktop Jarak Jauh & Kontrol Layar",
    description: "Screen sharing controls and remote display policies for this host",
    descriptionId: "Kontrol berbagi layar dan kebijakan tampilan jarak jauh untuk host ini",
    keywords: "remote desktop screen display vnc xvfb layar jarak jauh",
  },
  {
    mode: "server",
    tab: "browser-profiles",
    title: "Web Search, Image/Voiceover Media & Browser Profiles",
    titleId: "Pencarian Web, Media Gambar/Suara & Profil Browser",
    description:
      "Tavily, Brave, Exa, Perplexity, SearXNG, Nano Banana, Flux, ElevenLabs, Chromium profiles & proxies",
    descriptionId: "Pencarian web, pembuatan gambar & voiceover, sesi Chromium terisolasi, dan proksi",
    keywords:
      "web search tavily brave exa perplexity searxng image generation nano banana flux voiceover elevenlabs browser chrome profile proxy user-agent cookie session profil browser pencarian media",
  },
  {
    mode: "server",
    tab: "connectors",
    title:
      "Integrations & Connectors (GitHub, Google Workspace, LinkedIn, 1Password, Bitwarden, Proton Pass)",
    titleId: "Integrasi & Konektor (GitHub, Google Workspace, LinkedIn, 1Password, Bitwarden, Proton Pass)",
    description: "Connect GitHub, Gmail/Calendar/Drive, LinkedIn, Composio, Apple Apps, and external vaults",
    descriptionId:
      "Hubungkan GitHub, Gmail/Kalender/Drive, LinkedIn, Composio, Apple Apps, dan brankas eksternal",
    keywords:
      "github google workspace gmail calendar drive linkedin composio apple 1password bitwarden proton pass oauth connector integrations konektor integrasi",
  },
  {
    mode: "server",
    tab: "storage",
    title: "Storage, Workspace Usage & SQLite",
    titleId: "Penyimpanan, Penggunaan Disk & SQLite",
    description: "Inspect database footprint and workspace storage paths",
    descriptionId: "Periksa ukuran database SQLite dan jalur penyimpanan workspace",
    keywords: "storage disk sqlite database penyimpanan disk",
  },
  {
    mode: "server",
    tab: "sites",
    title: "Hosted Sites & Local Dev Servers",
    titleId: "Situs Terpasang & Server Dev Lokal",
    description: "Manage preview ports, local dev servers, and live web tools",
    descriptionId: "Kelola port pratinjau, server dev lokal, dan layanan web",
    keywords: "sites port preview localhost dev server situs",
  },
  {
    mode: "server",
    tab: "transfer",
    title: "Backup, Restore & Import CLI Sessions (Claude Code, Codex)",
    titleId: "Cadangan, Pemulihan & Impor Sesi CLI (Claude Code, Codex)",
    description: "Export or restore full workspace configuration bundles and import local CLI histories",
    descriptionId:
      "Ekspor/pulihkan cadangan workspace lengkap dan impor riwayat obrolan Claude Code atau Codex",
    keywords:
      "export import backup restore diagnostics bundle history claude codex migration ekspor cadangan impor riwayat",
  },
  {
    mode: "server",
    tab: "routines",
    title: "Host Routines, Webhooks & Chat Bridges",
    titleId: "Rutinitas Host, Webhook & Bridge Obrolan",
    description: "Configure cron schedules, inbound webhooks, and Telegram/Discord/Slack",
    descriptionId: "Atur jadwal cron, webhook masuk, dan bridge Telegram/Discord/Slack",
    keywords: "routines cron webhook telegram discord slack bridge rutinitas",
  },
  {
    mode: "server",
    tab: "audit",
    title: "Security & Execution Audit Log",
    titleId: "Log Audit Keamanan & Eksekusi",
    description: "Inspect security events, PIN verification, and tool audit records",
    descriptionId: "Periksa catatan keamanan, verifikasi PIN, dan jejak audit alat",
    keywords: "audit log security events history clear kanban swarm eval multi-host estop log audit keamanan",
  },
  {
    mode: "server",
    tab: "agents",
    title: "Swarm Mission Control, Eval Suite, Daily Brief & Projects Kanban",
    titleId: "Swarm Mission Control, Eval Suite, Daily Brief & Kanban Proyek",
    description: "Configure default limits, parallel execution, proactive briefs, and agent orchestration",
    descriptionId: "Atur batas default, eksekusi paralel, ringkasan proaktif, dan orkestrasi agen",
    keywords:
      "swarm kanban projects issues eval benchmark multi-host cockpit parallel daily brief chief of staff generative ui a2ui time-travel temporal memory",
  },
  {
    mode: "server",
    tab: "mcp",
    title: "User Plugins (~/.sapbot/plugins), A2A Protocol & Web Console",
    titleId: "Plugin Pengguna (~/.sapbot/plugins), Protokol A2A & Konsol Web",
    description:
      "Inspect loaded plugins, reload plugin skills, preview A2A Agent Card, and open Hosted Web Console",
    descriptionId:
      "Periksa plugin terpasang, muat ulang skill plugin, pratinjau A2A Agent Card, dan buka Konsol Web",
    keywords: "plugins a2a agent card json-rpc web console dashboard mcp apps ui realtime voice barge-in",
  },
];

export function buildNavMetaId(
  _agentsLabel: string,
  hostedSitesLabel: string,
): Record<string, { label: string; description: string; group?: string }> {
  return {
    general: {
      label: "Umum",
      description: "Pintasan kirim, urutan obrolan, tampilan langkah agen, dan penyiapan awal.",
      group: "Preferensi",
    },
    appearance: {
      label: "Tampilan",
      description: "Tema warna, bahasa antarmuka, ukuran teks, gaya gelembung, dan font.",
      group: "Preferensi",
    },
    notifications: {
      label: "Notifikasi",
      description: "Peringatan desktop, tingkat notifikasi per agen, dan efek suara tugas.",
      group: "Preferensi",
    },
    voice: {
      label: "Suara & Bicara",
      description: "Model dikte ucapan-ke-teks, suara TTS, dan kecepatan bicara.",
      group: "Preferensi",
    },
    profile: {
      label: "Profil",
      description: "Nama tampilan lokal, handle, bio peran, dan ringkasan aktivitas Anda.",
      group: "Akun & Seluler",
    },
    "mobile-connect": {
      label: "Hubungkan Ponsel",
      description: "Pasangkan aplikasi pendamping SapBot Mobile melalui kode QR LAN, Tailscale, atau domain.",
      group: "Akun & Seluler",
    },
    "app-behavior": {
      label: "Perilaku Aplikasi",
      description: "Perilaku startup, konfirmasi keluar, berjalan di latar belakang, dan cegah tidur.",
      group: "Aplikasi Ini",
    },
    "computer-use": {
      label: "Kontrol Komputer",
      description: "Izin otomatisasi GUI (Aksesibilitas & Perekaman Layar macOS atau tampilan VPS).",
      group: "Aplikasi Ini",
    },
    updates: {
      label: "Pembaruan",
      description: "Saluran rilis aplikasi SapBot Desktop, pemeriksaan pembaruan, dan diagnostik versi.",
      group: "Aplikasi Ini",
    },
    security: {
      label: "Keamanan & Akses",
      description: "Akun Owner VPS, PIN Admin Server, Touch ID, perangkat aktif, dan kill-switch.",
      group: "Keamanan & Sistem",
    },
    personality: {
      label: "Kepribadian",
      description: "Kepribadian bawaan, instruksi sistem tingkat host, dan perilaku asisten.",
      group: "Konfigurasi Host",
    },
    agents: {
      label: "Default Agen",
      description: "Kelola zona waktu bawaan, batas giliran, tugas paralel, anggaran, dan ko-penulis Git.",
      group: "Konfigurasi Host",
    },
    memory: {
      label: "Memori",
      description: "Batas memori per agen, indeks RAG, dan pembelajaran skill otomatis.",
      group: "Konfigurasi Host",
    },
    providers: {
      label: "Penyedia & Model",
      description: "Atur 23 CLI & API pemrograman, pemeriksaan server lokal, penyedia kustom, dan ACP.",
      group: "Runtime & Model",
    },
    mcp: {
      label: "MCP, Plugin & A2A",
      description: "Server MCP, plugin ~/.sapbot/plugins, kartu A2A, dan Konsol Web terpasang.",
      group: "Runtime & Model",
    },
    vault: {
      label: "Brankas Kata Sandi",
      description: "Kredensial terenkripsi AES-256-GCM untuk isi otomatis browser & rahasia API.",
      group: "Keamanan & Sistem",
    },
    desktop: {
      label: "Desktop Jarak Jauh",
      description: "Kebijakan berbagi layar & kontrol jarak jauh untuk host ini.",
      group: "Keamanan & Sistem",
    },
    "browser-profiles": {
      label: "Pencarian, Media & Browser",
      description:
        "Pencarian web multi-penyedia, pembuatan gambar & voiceover, sesi Chromium terisolasi, dan proksi.",
      group: "Runtime & Model",
    },
    connectors: {
      label: "Integrasi & Konektor",
      description:
        "GitHub, Google Workspace, LinkedIn, Composio, Apple Apps, 1Password, Bitwarden, dan Proton Pass.",
      group: "Runtime & Model",
    },
    storage: {
      label: "Penyimpanan",
      description: "Ukuran database SQLite, jalur penyimpanan workspace, dan diagnostik.",
      group: "Data & Operasi",
    },
    sites: {
      label: hostedSitesLabel,
      description: "Server pengembangan lokal dan port pratinjau yang dikelola di host ini.",
      group: "Data & Operasi",
    },
    import: {
      label: "Impor Riwayat",
      description: "Impor riwayat percakapan dari Claude Code dan Codex.",
      group: "Data & Operasi",
    },
    transfer: {
      label: "Cadangan & Migrasi",
      description: "Ekspor/pulihkan cadangan workspace lengkap dan impor riwayat CLI Claude Code/Codex.",
      group: "Data & Operasi",
    },
    routines: {
      label: "Rutinitas & Bridge",
      description: "Ringkasan rutinitas cron, webhook, dan bridge Telegram/Discord/Slack.",
      group: "Data & Operasi",
    },
    audit: {
      label: "Log Audit",
      description: "Log kronologis keamanan, brankas, penyedia, dan eksekusi alat.",
      group: "Keamanan & Sistem",
    },
  };
}

export const SERVER_GENERAL_META_ID = {
  label: "Umum & Instruksi",
  description: "Nama host, direktori workspace, dan instruksi sistem global untuk semua agen.",
  group: "Konfigurasi Host",
};

export function localizeSettingsNavItem<
  T extends { id: string; label: string; description: string; group?: string },
>(
  item: T,
  itemMode: "personal" | "server",
  isId: boolean,
  navMetaId: Record<string, { label: string; description: string; group?: string }>,
): T {
  if (!isId) return item;
  const mapped = itemMode === "server" && item.id === "general" ? SERVER_GENERAL_META_ID : navMetaId[item.id];
  if (!mapped) return item;
  return {
    ...item,
    label: mapped.label,
    description: mapped.description,
    group: mapped.group ?? item.group,
  };
}
