import {
  Bell,
  Bot,
  CircleArrowDown,
  Cpu,
  Database,
  FolderSync,
  Globe,
  HardDrive,
  Import,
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
  Smartphone,
  Sparkles,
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
    icon: Settings,
  },
  {
    id: "appearance",
    label: "Appearance",
    description: "Theme palettes, chat colors, interface size, and fonts.",
    icon: Palette,
  },
  {
    id: "notifications",
    label: "Notifications",
    description: "Per-agent notification matrix, desktop alerts, preview, and completion sounds.",
    icon: Bell,
  },
  {
    id: "voice",
    label: "Voice",
    description: "Local & cloud dictation models, spoken languages, and TTS voices.",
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
    description: "Pair your iPhone or Android device over LAN/Tailscale QR code.",
    group: "Account & Mobile",
    icon: Smartphone,
  },
  {
    id: "app-behavior",
    label: "App Behavior",
    description: "Startup login item, quit guard, menu bar background mode, and sleep prevention.",
    group: "This Computer",
    icon: Power,
  },
  {
    id: "computer-use",
    label: "Computer Use",
    description: "macOS Accessibility & Screen Recording permissions for GUI automation.",
    group: "This Computer",
    icon: MousePointer2,
  },
  {
    id: "updates",
    label: "Updates",
    description: "Release track, version checks, and release diagnostics.",
    group: "This Computer",
    icon: CircleArrowDown,
  },
];

export const SERVER_NAV_ITEMS: Array<SettingsNavItem<ServerSectionId>> = [
  {
    id: "general",
    label: "General",
    description: "Host computer identity and local workspace path.",
    group: "Host Configuration",
    icon: Server,
  },
  {
    id: "personality",
    label: "Personality",
    description: "Host-wide system instructions shared across all agents on this computer.",
    group: "Host Configuration",
    icon: Sparkles,
  },
  {
    id: "agents",
    label: "Agent Defaults",
    description: "Default timezone, turn limits, parallel tasks, and Git co-author trailer.",
    group: "Host Configuration",
    icon: Bot,
  },
  {
    id: "memory",
    label: "Memory",
    description: "Max memories per agent and automatic skill learning.",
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
    id: "vault",
    label: "Password Vault",
    description: "AES-256-GCM encrypted credentials for agent browser autofill & API secrets.",
    group: "Security & System",
    icon: KeyRound,
  },
  {
    id: "desktop",
    label: "Remote Desktop",
    description: "Screen sharing & remote control security policies for this host.",
    group: "Security & System",
    icon: Monitor,
  },
  {
    id: "browser-profiles",
    label: "Search, Media & Browser",
    description:
      "Multi-provider web search (Tavily, Brave, Exa, Perplexity, SearXNG), native image & voiceover generation (Gemini Nano Banana, OpenAI, Flux, ElevenLabs), Chromium sessions, and proxies.",
    group: "Security & System",
    icon: Globe,
  },
  {
    id: "connectors",
    label: "Connectors & Vaults",
    description: "GitHub repositories/PRs alongside 1Password and Bitwarden password autofill.",
    group: "Security & System",
    icon: KeyRound,
  },
  {
    id: "storage",
    label: "Storage",
    description: "Disk usage per agent workspace, SQLite database inspection, and cache.",
    group: "Data & Operations",
    icon: HardDrive,
  },
  {
    id: "sites",
    label: "Hosted Sites",
    description: "Local dev servers and preview ports managed on this computer.",
    group: "Data & Operations",
    icon: Globe,
  },
  {
    id: "import",
    label: "Import CLI Sessions",
    description: "Import conversation histories from Claude Code, Codex, and Cursor.",
    group: "Data & Operations",
    icon: Import,
  },
  {
    id: "transfer",
    label: "Transfer & Backup",
    description: "Export full workspace diagnostics and configuration bundle.",
    group: "Data & Operations",
    icon: FolderSync,
  },
  {
    id: "routines",
    label: "Routines & Bridges",
    description: "Host-wide cron routines, webhooks, and Telegram/Discord/Slack bridges.",
    group: "Data & Operations",
    icon: Webhook,
  },
  {
    id: "audit",
    label: "Audit Log",
    description: "Chronological security, vault, provider, and tool execution log.",
    group: "Data & Operations",
    icon: ShieldAlert,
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
    keywords: "enter send shortcut keyboard pintasan kirim pesan umum bahasa",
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
    title: "Mobile Connect QR & Pairing",
    titleId: "Hubungkan Ponsel & Kode QR",
    description: "Pair SapBot Mobile companion app over LAN or Tailscale",
    descriptionId: "Pasangkan aplikasi pendamping SapBot Mobile melalui LAN atau Tailscale",
    keywords: "mobile iphone qr pair tailscale seluler tautan",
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
    title: "Host Identity & Workspace Directory",
    titleId: "Identitas Host & Direktori Workspace",
    description: "Computer name, workspace root folder, and host-level identity",
    descriptionId: "Nama komputer, folder induk workspace, dan identitas host",
    keywords: "computer host workspace folder path direktori komputer",
  },
  {
    mode: "server",
    tab: "personality",
    title: "Host Personality & Global Instructions",
    titleId: "Kepribadian Host & Instruksi Global",
    description: "Shared tone and base system instructions applied across agents",
    descriptionId: "Gaya bahasa dan instruksi sistem dasar yang berlaku untuk semua agen",
    keywords: "personality system prompt instructions kepribadian instruksi",
  },
  {
    mode: "server",
    tab: "agents",
    title: "Agent Defaults, Turbo Mode & Limits",
    titleId: "Default Agen, Mode Turbo & Batas",
    description: "Timezone, max turns, parallel limits, global Turbo permission, and Git co-author",
    descriptionId: "Zona waktu, batas giliran, paralelisme, izin Turbo global, dan co-author Git",
    keywords: "agent defaults turbo timezone max turns git co-author agen default",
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
    tab: "desktop",
    title: "Remote Desktop & Admin PIN Security",
    titleId: "Desktop Jarak Jauh & Keamanan PIN Admin",
    description: "Screen sharing controls, Touch ID / PIN unlock, and Bridge tokens",
    descriptionId: "Kontrol berbagi layar, buka kunci sidik jari/PIN, dan token Bridge",
    keywords: "remote desktop screen pin admin touch id face id security bridge",
  },
  {
    mode: "server",
    tab: "browser-profiles",
    title: "Browser Profiles & Proxy Routing",
    titleId: "Profil Browser & Perutean Proksi",
    description: "Isolated Chromium sessions, user-agent presets, and proxy configuration",
    descriptionId: "Sesi Chromium terisolasi, user agent, dan pengaturan proksi",
    keywords: "browser chrome profile proxy user-agent cookie session profil browser",
  },
  {
    mode: "server",
    tab: "connectors",
    title: "Connectors (GitHub, 1Password, Bitwarden)",
    titleId: "Konektor (GitHub, 1Password, Bitwarden)",
    description: "Connect repositories, PR access, and external secret managers",
    descriptionId: "Hubungkan repositori, akses PR, dan pengelola sandi eksternal",
    keywords: "github 1password bitwarden oauth connector konektor brankas",
  },
  {
    mode: "server",
    tab: "storage",
    title: "Storage, Workspace Usage & SQLite",
    titleId: "Penyimpanan, Penggunaan Disk & SQLite",
    description: "Inspect agent disk usage, databases, and cleanup caches",
    descriptionId: "Periksa pemakaian disk agen, database SQLite, dan pembersihan cache",
    keywords: "storage disk sqlite database cache cleanup penyimpanan disk",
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
    tab: "import",
    title: "Import CLI Sessions (Claude Code, Codex, Cursor)",
    titleId: "Impor Sesi CLI (Claude Code, Codex, Cursor)",
    description: "Bring existing conversation history from local coding CLIs",
    descriptionId: "Bawa riwayat obrolan dari CLI pemrograman lokal",
    keywords: "import history claude codex cursor migration impor riwayat",
  },
  {
    mode: "server",
    tab: "transfer",
    title: "Export Backup & Diagnostics Bundle",
    titleId: "Ekspor Cadangan & Paket Diagnostik",
    description: "Export or restore full workspace configuration bundles",
    descriptionId: "Ekspor atau pulihkan bundel konfigurasi workspace lengkap",
    keywords: "export import backup restore diagnostics bundle ekspor cadangan",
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
      group: "Preferensi Pribadi",
    },
    appearance: {
      label: "Tampilan",
      description: "Tema warna, bahasa antarmuka, ukuran teks, gaya gelembung, dan font.",
      group: "Preferensi Pribadi",
    },
    notifications: {
      label: "Notifikasi",
      description: "Peringatan desktop, tingkat notifikasi per agen, dan efek suara tugas.",
      group: "Preferensi Pribadi",
    },
    voice: {
      label: "Suara & Bicara",
      description: "Model dikte ucapan-ke-teks, suara TTS, dan kecepatan bicara.",
      group: "Preferensi Pribadi",
    },
    profile: {
      label: "Profil",
      description: "Nama tampilan lokal, handle, bio peran, dan ringkasan aktivitas Anda.",
      group: "Preferensi Pribadi",
    },
    "mobile-connect": {
      label: "Hubungkan Ponsel",
      description: "Pasangkan aplikasi pendamping SapBot Mobile melalui kode QR LAN atau Tailscale.",
      group: "Konektivitas & Aplikasi",
    },
    "app-behavior": {
      label: "Perilaku Aplikasi",
      description: "Perilaku startup, konfirmasi keluar, berjalan di latar belakang, dan cegah Mac tidur.",
      group: "Konektivitas & Aplikasi",
    },
    "computer-use": {
      label: "Kontrol Komputer",
      description: "Izin Aksesibilitas & Perekaman Layar macOS untuk kontrol GUI oleh agen.",
      group: "Konektivitas & Aplikasi",
    },
    updates: {
      label: "Pembaruan",
      description: "Saluran rilis aplikasi SapBot Desktop, pemeriksaan pembaruan, dan diagnostik versi.",
      group: "Konektivitas & Aplikasi",
    },
    personality: {
      label: "Kepribadian",
      description: "Kepribadian bawaan, instruksi sistem tingkat host, dan perilaku asisten.",
      group: "Konfigurasi Host",
    },
    agents: {
      label: "Default Agen",
      description: "Kelola zona waktu bawaan, batas giliran, tugas paralel, dan ko-penulis Git.",
      group: "Konfigurasi Host",
    },
    memory: {
      label: "Memori",
      description: "Batas memori per agen dan pembelajaran skill otomatis.",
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
      label: "Browser Profiles",
      description: "Sesi Chromium terisolasi bernama, user agent, dan perutean proksi.",
      group: "Keamanan & Sistem",
    },
    connectors: {
      label: "Konektor & Brankas",
      description: "Repositori/PR GitHub bersama isi otomatis kata sandi 1Password dan Bitwarden.",
      group: "Keamanan & Sistem",
    },
    storage: {
      label: "Penyimpanan",
      description: "Penggunaan disk per workspace agen, inspeksi database SQLite, dan cache.",
      group: "Data & Operasi",
    },
    sites: {
      label: hostedSitesLabel,
      description: "Server pengembangan lokal dan port pratinjau yang dikelola di komputer ini.",
      group: "Data & Operasi",
    },
    import: {
      label: "Impor Riwayat",
      description: "Impor riwayat percakapan dari Claude Code dan Codex.",
      group: "Data & Operasi",
    },
    transfer: {
      label: "Ekspor & Impor",
      description: "Ekspor/impor cadangan lengkap dan paket diagnostik konfigurasi.",
      group: "Data & Operasi",
    },
    routines: {
      label: "Rutinitas & Bridge",
      description: "Rutinitas cron tingkat host, webhook, dan bridge Telegram/Discord/Slack.",
      group: "Data & Operasi",
    },
    audit: {
      label: "Log Audit",
      description: "Log kronologis keamanan, brankas, penyedia, dan eksekusi alat.",
      group: "Data & Operasi",
    },
  };
}

export const SERVER_GENERAL_META_ID = {
  label: "Umum",
  description: "Nama komputer ini, jalur penyimpanan workspace, dan identitas host.",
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
