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
    description: "Configure 22 coding CLIs & APIs, Local Server Probes, Custom Providers, and ACP.",
    group: "Runtime & Models",
    icon: Cpu,
  },
  {
    id: "mcp",
    label: "MCP Servers",
    description: "Model Context Protocol servers over STDIO & HTTP with tool discovery.",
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
    description: "Screen sharing & remote control security policies for this Mac.",
    group: "Security & System",
    icon: Monitor,
  },
  {
    id: "browser-profiles",
    label: "Browser Profiles",
    description: "Named isolated Chromium sessions, user agents, and proxy routing.",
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
    keywords: "notifications sound alert mute notifikasi pemberitahuan suara",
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
];

export function buildNavMetaId(
  agentsLabel: string,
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
      label: agentsLabel,
      description: "Kelola semua agen, mode izin default, penalaran, dan perilaku antrean.",
      group: "Konfigurasi Host",
    },
    memory: {
      label: "Memori",
      description: "Batas memori per agen dan pembelajaran skill otomatis.",
      group: "Konfigurasi Host",
    },
    providers: {
      label: "Penyedia & Model",
      description: "Atur 22 CLI & API pemrograman, pemeriksaan server lokal, penyedia kustom, dan ACP.",
      group: "Runtime & Model",
    },
    mcp: {
      label: "Server MCP",
      description: "Server Model Context Protocol melalui STDIO & HTTP beserta penemuan alat.",
      group: "Runtime & Model",
    },
    vault: {
      label: "Brankas Kata Sandi",
      description: "Kredensial terenkripsi AES-256-GCM untuk isi otomatis browser & rahasia API.",
      group: "Keamanan & Sistem",
    },
    desktop: {
      label: "Desktop Jarak Jauh",
      description: "Kebijakan berbagi layar & kontrol jarak jauh untuk Mac ini.",
      group: "Keamanan & Sistem",
    },
    "browser-profiles": {
      label: "Profil Browser",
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
