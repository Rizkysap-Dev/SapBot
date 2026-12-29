import type {
  AuthDeviceSession,
  EstopStatus,
  PersonalSettings,
  ProviderAvailability,
  ServerSettings,
  SystemMetrics,
  UsageSummary,
} from "@sapbot/contracts";
import type { MobileThemePreference } from "../../themePreference";

export type SettingsCategoryId =
  | "host_devices"
  | "security_pin"
  | "appearance_voice"
  | "providers_vault"
  | "connectors_bridges"
  | "meetings_audit";

export type SettingsCategoryIconName = "monitor" | "shield" | "sliders" | "key" | "plug" | "file-text";

export type SettingsSummaryTone = "ok" | "warn" | "danger" | "neutral";

export interface SettingsSearchItem {
  id: string;
  categoryId: SettingsCategoryId;
  labelEn: string;
  labelId: string;
  keywords: readonly string[];
}

export interface SettingsCategoryDefinition {
  id: SettingsCategoryId;
  icon: SettingsCategoryIconName;
  titleEn: string;
  titleId: string;
  descriptionEn: string;
  descriptionId: string;
  keywords: readonly string[];
}

export interface SettingsCategoryMatch {
  category: SettingsCategoryDefinition;
  matchedItems: readonly SettingsSearchItem[];
}

export interface SettingsLiveSummaryInput {
  language: "en" | "id";
  hostName: string;
  hostCount: number;
  connectionState: "connected" | "connecting" | "disconnected" | "error";
  authDevices: readonly AuthDeviceSession[];
  pinEnabled: boolean;
  adminPinConfigured: boolean | null;
  estopStatus: EstopStatus | null;
  serverSettings: ServerSettings | null;
  themePreference: MobileThemePreference;
  personalSettings: PersonalSettings | null;
  providers: readonly ProviderAvailability[];
  usage: UsageSummary | null;
  metrics: SystemMetrics | null;
}

export interface SettingsCategoryLiveSummary {
  text: string;
  tone: SettingsSummaryTone;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategoryDefinition[] = [
  {
    id: "host_devices",
    icon: "monitor",
    titleEn: "Host & Devices",
    titleId: "Host & Perangkat",
    descriptionEn: "Active host, connection status, QR pairing, device approval",
    descriptionId: "Host aktif, status koneksi, Pairing QR, persetujuan perangkat",
    keywords: [
      "host",
      "server",
      "vps",
      "mac",
      "device",
      "devices",
      "perangkat",
      "qr",
      "pairing",
      "tautan",
      "route",
      "routes",
      "rute",
      "url",
      "fallback",
      "connection",
      "koneksi",
      "approval",
      "persetujuan",
      "unpair",
      "putuskan",
    ],
  },
  {
    id: "security_pin",
    icon: "shield",
    titleEn: "Security & PIN",
    titleId: "Keamanan & PIN",
    descriptionEn: "Security status, PIN, Face ID, Comfort Mode, ESTOP",
    descriptionId: "Status keamanan, PIN, Face ID, Mode Kenyamanan, ESTOP",
    keywords: [
      "security",
      "keamanan",
      "pin",
      "admin",
      "face id",
      "touch id",
      "biometric",
      "biometrik",
      "comfort",
      "kenyamanan",
      "nyaman",
      "seimbang",
      "ketat",
      "balanced",
      "strict",
      "estop",
      "emergency",
      "darurat",
      "turbo",
      "remote desktop",
      "lock",
      "kunci",
      "unlock",
      "ttl",
      "session",
      "sesi",
      "personality",
    ],
  },
  {
    id: "appearance_voice",
    icon: "sliders",
    titleEn: "Appearance & Voice",
    titleId: "Tampilan & Suara",
    descriptionEn: "Theme, language, bot style, Voice HUD & wake word",
    descriptionId: "Tema, bahasa, gaya bot, Voice HUD & wake word",
    keywords: [
      "appearance",
      "tampilan",
      "theme",
      "tema",
      "dark",
      "light",
      "gelap",
      "terang",
      "system",
      "sistem",
      "language",
      "bahasa",
      "english",
      "indonesia",
      "bot",
      "avatar",
      "style",
      "gaya",
      "shape",
      "bentuk",
      "color",
      "warna",
      "model",
      "prompt",
      "voice",
      "suara",
      "hud",
      "wake word",
      "hands-free",
      "tts",
      "speech",
    ],
  },
  {
    id: "providers_vault",
    icon: "key",
    titleEn: "AI Providers & Vault",
    titleId: "Provider AI & Brankas",
    descriptionEn: "Providers, API keys, encrypted vault, usage summary",
    descriptionId: "Provider, API keys, Vault terenkripsi, ringkasan pemakaian",
    keywords: [
      "provider",
      "providers",
      "ai",
      "api key",
      "kunci api",
      "openai",
      "anthropic",
      "gemini",
      "openrouter",
      "deepseek",
      "groq",
      "xai",
      "vault",
      "brankas",
      "secret",
      "rahasia",
      "encrypted",
      "terenkripsi",
      "usage",
      "pemakaian",
      "token",
      "tokens",
      "cost",
      "biaya",
      "quota",
      "kuota",
    ],
  },
  {
    id: "connectors_bridges",
    icon: "plug",
    titleEn: "Connectors, MCP & Bridges",
    titleId: "Konektor, MCP & Bridge",
    descriptionEn: "MCP servers, OAuth connectors, WhatsApp/Telegram bridges & webhooks",
    descriptionId: "MCP Servers, OAuth Connectors, WhatsApp/Telegram Bridges & Webhooks",
    keywords: [
      "connector",
      "connectors",
      "konektor",
      "mcp",
      "oauth",
      "github",
      "google",
      "workspace",
      "gmail",
      "calendar",
      "kalender",
      "drive",
      "linkedin",
      "bitwarden",
      "bridge",
      "bridges",
      "whatsapp",
      "telegram",
      "webhook",
      "webhooks",
      "bot token",
      "integration",
      "integrasi",
    ],
  },
  {
    id: "meetings_audit",
    icon: "file-text",
    titleEn: "Meetings & Audit Log",
    titleId: "Rapat & Log Audit",
    descriptionEn: "Meeting recordings, audit log, diagnostics",
    descriptionId: "Rekaman rapat, Audit Log, diagnostik",
    keywords: [
      "meeting",
      "meetings",
      "rapat",
      "record",
      "recording",
      "rekaman",
      "audio",
      "transcript",
      "transkrip",
      "summary",
      "ringkasan",
      "audit",
      "log",
      "logs",
      "history",
      "riwayat",
      "diagnostic",
      "diagnostics",
      "diagnostik",
      "readiness",
      "kesiapan",
      "capability",
      "capabilities",
      "kemampuan",
      "telemetry",
      "telemetri",
      "cpu",
      "ram",
      "memory",
      "metrics",
      "metrik",
    ],
  },
];

export const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: "saved-hosts",
    categoryId: "host_devices",
    labelEn: "Saved Hosts & QR Pairing",
    labelId: "Host Tersimpan & Pairing QR",
    keywords: ["host", "vps", "mac", "qr", "pairing", "add host", "tambah host"],
  },
  {
    id: "routes",
    categoryId: "host_devices",
    labelEn: "Server Routes & Connection",
    labelId: "Rute Server & Koneksi",
    keywords: ["route", "rute", "url", "fallback", "latency", "koneksi", "connection"],
  },
  {
    id: "device-approval",
    categoryId: "host_devices",
    labelEn: "Device Approval & Sessions",
    labelId: "Persetujuan Perangkat & Sesi",
    keywords: ["device", "perangkat", "approval", "persetujuan", "session", "sesi", "revoke"],
  },
  {
    id: "app-pin",
    categoryId: "security_pin",
    labelEn: "App PIN & Face ID Lock",
    labelId: "Kunci PIN Aplikasi & Face ID",
    keywords: ["app pin", "face id", "touch id", "biometric", "biometrik", "lock", "kunci"],
  },
  {
    id: "remote-admin-pin",
    categoryId: "security_pin",
    labelEn: "Remote Admin PIN",
    labelId: "PIN Admin Server",
    keywords: ["admin pin", "pin admin", "remote pin", "keychain", "biometric", "face id"],
  },
  {
    id: "comfort-mode",
    categoryId: "security_pin",
    labelEn: "Security Comfort Level & Session TTL",
    labelId: "Mode Kenyamanan & Durasi Sesi",
    keywords: ["comfort", "kenyamanan", "nyaman", "seimbang", "ketat", "balanced", "strict", "ttl"],
  },
  {
    id: "estop",
    categoryId: "security_pin",
    labelEn: "Emergency Stop (ESTOP)",
    labelId: "Penghentian Darurat (ESTOP)",
    keywords: ["estop", "emergency", "darurat", "stop", "kill"],
  },
  {
    id: "global-turbo",
    categoryId: "security_pin",
    labelEn: "Global Turbo Mode & Remote Desktop",
    labelId: "Mode Turbo Global & Remote Desktop",
    keywords: ["turbo", "remote desktop", "approval", "host personality"],
  },
  {
    id: "theme-language",
    categoryId: "appearance_voice",
    labelEn: "Theme & Language",
    labelId: "Tema & Bahasa",
    keywords: ["theme", "tema", "dark", "light", "gelap", "terang", "language", "bahasa", "en", "id"],
  },
  {
    id: "bot-style",
    categoryId: "appearance_voice",
    labelEn: "Bot Style, Model & Prompt",
    labelId: "Gaya Bot, Model & Prompt",
    keywords: ["bot", "avatar", "shape", "color", "model", "prompt", "style", "gaya"],
  },
  {
    id: "voice-hud",
    categoryId: "appearance_voice",
    labelEn: "Voice HUD & Wake Word",
    labelId: "Voice HUD & Wake Word",
    keywords: ["voice", "suara", "hud", "wake word", "hands-free", "tts", "speech"],
  },
  {
    id: "providers-keys",
    categoryId: "providers_vault",
    labelEn: "AI Provider API Keys & Models",
    labelId: "Kunci API & Model Provider AI",
    keywords: [
      "provider",
      "api key",
      "kunci api",
      "model",
      "models",
      "openai",
      "anthropic",
      "gemini",
      "deepseek",
      "groq",
    ],
  },
  {
    id: "vault",
    categoryId: "providers_vault",
    labelEn: "Encrypted Vault Secrets",
    labelId: "Brankas Rahasia Terenkripsi",
    keywords: ["vault", "brankas", "secret", "rahasia", "encrypted", "terenkripsi"],
  },
  {
    id: "usage",
    categoryId: "providers_vault",
    labelEn: "Usage & Quota Summary",
    labelId: "Ringkasan Pemakaian & Kuota",
    keywords: ["usage", "pemakaian", "token", "cost", "biaya", "quota", "kuota"],
  },
  {
    id: "mcp-oauth",
    categoryId: "connectors_bridges",
    labelEn: "MCP Servers & OAuth Connectors",
    labelId: "MCP Servers & Konektor OAuth",
    keywords: [
      "mcp",
      "oauth",
      "connector",
      "konektor",
      "github",
      "google",
      "gmail",
      "calendar",
      "kalender",
      "drive",
      "linkedin",
      "bitwarden",
    ],
  },
  {
    id: "bridges-webhooks",
    categoryId: "connectors_bridges",
    labelEn: "WhatsApp / Telegram Bridges & Webhooks",
    labelId: "Bridge WhatsApp / Telegram & Webhook",
    keywords: ["bridge", "whatsapp", "telegram", "webhook", "bot token"],
  },
  {
    id: "meetings",
    categoryId: "meetings_audit",
    labelEn: "Meeting Audio Recorder & Notes",
    labelId: "Rekaman Audio & Notulen Rapat",
    keywords: ["meeting", "rapat", "record", "rekaman", "audio", "transcript", "transkrip"],
  },
  {
    id: "audit-log",
    categoryId: "meetings_audit",
    labelEn: "Security Audit Log",
    labelId: "Log Audit Keamanan",
    keywords: ["audit", "log", "riwayat", "history"],
  },
  {
    id: "capability-readiness",
    categoryId: "meetings_audit",
    labelEn: "Capability Readiness Diagnostics",
    labelId: "Diagnostik Kesiapan Kemampuan",
    keywords: [
      "readiness",
      "kesiapan",
      "capability",
      "capabilities",
      "kemampuan",
      "diagnostics",
      "diagnostik",
    ],
  },
  {
    id: "diagnostics",
    categoryId: "meetings_audit",
    labelEn: "Host Telemetry & Diagnostics",
    labelId: "Telemetri & Diagnostik Host",
    keywords: ["diagnostic", "diagnostik", "telemetry", "telemetri", "cpu", "ram", "metrics", "metrik"],
  },
];

export function getSettingsCategoryById(id: SettingsCategoryId): SettingsCategoryDefinition {
  const found = SETTINGS_CATEGORIES.find((category) => category.id === id);
  if (!found) {
    throw new Error(`Unknown settings category: ${id}`);
  }
  return found;
}

export function filterSettingsCategories(query: string): SettingsCategoryMatch[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return SETTINGS_CATEGORIES.map((category) => ({ category, matchedItems: [] }));
  }

  const tokens = normalized.split(/\s+/).filter(Boolean);
  const matchesAllTokens = (haystack: string) => tokens.every((token) => haystack.includes(token));

  const results: SettingsCategoryMatch[] = [];
  for (const category of SETTINGS_CATEGORIES) {
    const matchedItems = SETTINGS_SEARCH_ITEMS.filter((item) => {
      if (item.categoryId !== category.id) return false;
      const itemHaystack = `${item.labelEn} ${item.labelId} ${item.keywords.join(" ")}`.toLowerCase();
      return matchesAllTokens(itemHaystack);
    });

    const categoryHaystack = [
      category.titleEn,
      category.titleId,
      category.descriptionEn,
      category.descriptionId,
      ...category.keywords,
    ]
      .join(" ")
      .toLowerCase();

    if (matchedItems.length > 0 || matchesAllTokens(categoryHaystack)) {
      results.push({ category, matchedItems });
    }
  }
  return results;
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(tokens);
}

export function buildCategoryLiveSummary(
  categoryId: SettingsCategoryId,
  input: SettingsLiveSummaryInput,
): SettingsCategoryLiveSummary {
  const isEn = input.language === "en";

  switch (categoryId) {
    case "host_devices": {
      const pendingCount = input.authDevices.filter((d) => d.status === "pending").length;
      const connLabel =
        input.connectionState === "connected"
          ? isEn
            ? "Connected"
            : "Terhubung"
          : input.connectionState === "connecting"
            ? isEn
              ? "Connecting..."
              : "Menghubungkan..."
            : isEn
              ? "Disconnected"
              : "Terputus";
      const parts = [input.hostName, connLabel];
      if (pendingCount > 0) {
        parts.push(isEn ? `${pendingCount} pending` : `${pendingCount} menunggu`);
      } else if (input.hostCount > 1) {
        parts.push(isEn ? `${input.hostCount} hosts` : `${input.hostCount} host`);
      }
      const tone: SettingsSummaryTone =
        input.connectionState === "disconnected" || input.connectionState === "error"
          ? "danger"
          : pendingCount > 0 || input.connectionState === "connecting"
            ? "warn"
            : "ok";
      return { text: parts.join(" · "), tone };
    }

    case "security_pin": {
      if (input.estopStatus?.engaged) {
        return {
          text: isEn ? "ESTOP Active · Agents halted" : "ESTOP Aktif · Agen dihentikan",
          tone: "danger",
        };
      }
      if (input.adminPinConfigured === false) {
        return {
          text: isEn ? "Admin PIN not configured" : "PIN Admin belum diatur",
          tone: "warn",
        };
      }
      const level = input.serverSettings?.securityComfortLevel ?? "comfortable";
      const levelLabel =
        level === "strict"
          ? isEn
            ? "Strict"
            : "Ketat"
          : level === "balanced"
            ? isEn
              ? "Balanced"
              : "Seimbang"
            : isEn
              ? "Comfortable"
              : "Nyaman";
      const pinStatus = input.pinEnabled
        ? isEn
          ? "App PIN On"
          : "PIN App Aktif"
        : input.adminPinConfigured === true
          ? isEn
            ? "Admin PIN Ready"
            : "PIN Admin Aktif"
          : isEn
            ? "Checking..."
            : "Memeriksa...";
      return {
        text: `${levelLabel} · ${pinStatus}`,
        tone: input.adminPinConfigured === true ? "ok" : "neutral",
      };
    }

    case "appearance_voice": {
      const themeLabel =
        input.themePreference === "dark"
          ? isEn
            ? "Dark"
            : "Gelap"
          : input.themePreference === "light"
            ? isEn
              ? "Light"
              : "Terang"
            : isEn
              ? "System"
              : "Sistem";
      const langLabel = isEn ? "English" : "Indonesia";
      const parts = [themeLabel, langLabel];
      if (input.personalSettings?.voiceWakeWordEnabled) {
        parts.push("Wake Word");
      }
      return { text: parts.join(" · "), tone: "neutral" };
    }

    case "providers_vault": {
      const configuredCount = input.providers.filter((p) => p.configured).length;
      const parts: string[] = [];
      if (input.providers.length > 0) {
        parts.push(
          isEn
            ? `${configuredCount}/${input.providers.length} active`
            : `${configuredCount}/${input.providers.length} aktif`,
        );
      } else {
        parts.push(isEn ? "API Keys & Vault" : "Kunci API & Brankas");
      }
      if (
        input.usage &&
        typeof input.usage.totalTokens === "number" &&
        typeof input.usage.totalCostUsd === "number"
      ) {
        parts.push(
          `${formatCompactTokens(input.usage.totalTokens)} tok · $${input.usage.totalCostUsd.toFixed(2)}`,
        );
      }
      return {
        text: parts.join(" · "),
        tone: configuredCount > 0 ? "ok" : "neutral",
      };
    }

    case "connectors_bridges": {
      return {
        text: "MCP · OAuth · WhatsApp / Telegram",
        tone: "neutral",
      };
    }

    case "meetings_audit": {
      if (
        input.metrics &&
        typeof input.metrics.loadAvg1m === "number" &&
        typeof input.metrics.usedMemoryPercent === "number"
      ) {
        const ramPct = Math.round(input.metrics.usedMemoryPercent);
        return {
          text: `CPU ${input.metrics.loadAvg1m.toFixed(2)} · RAM ${ramPct}%`,
          tone: ramPct >= 90 ? "warn" : "neutral",
        };
      }
      return {
        text: isEn ? "Meetings · Audit · Diagnostics" : "Rapat · Audit · Diagnostik",
        tone: "neutral",
      };
    }
  }
}
