import type {
  Agent,
  AuditLogCategory,
  AuditLogEntry,
  BundleImportResult,
  Channel,
  ComputerUseResult,
  HostBridgeInfo,
  HostedSite,
  LocalServerProbeResult,
  MacAutomationResult,
  MacNodeStatus,
  McpServer,
  MessagingBridge,
  PersonalSettings,
  ProviderAccount,
  ProviderAuthFlowState,
  ProviderAvailability,
  ProviderCredentialSummary,
  RemoteDesktopFrame,
  RemoteDesktopStatus,
  RoutineItem,
  ServerSettings,
  SystemMetrics,
  ThemePalette,
  UpdateAgentInput,
  UpdateCheckResult,
  UsageSummary,
  VaultItem,
  VoiceStatus,
  WebhookRoute,
  Workflow,
} from "@sapbot/contracts";
import { formatModelDisplayName, getProviderDescriptor, getProviderModels } from "@sapbot/contracts";
import {
  ArrowLeft,
  Bell,
  Bot,
  CircleArrowDown,
  Copy,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FolderSync,
  Globe,
  HardDrive,
  Import,
  KeyRound,
  LogOut,
  Mic,
  Monitor,
  MousePointer2,
  Palette,
  Play,
  Plug,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
  Webhook,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppInfo, RemoteConnectionState } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n";
import {
  type BandpassPcmCaptureHandle,
  createBandpassPcmCapture,
  speakWithSafeFallback,
} from "../lib/voice-audio.js";
import { playTaskCompletionSound, playUiInteractionSound } from "../sound-fx.js";
import {
  buildUsageByAccountMap,
  formatCompactTokens,
  formatUsdShort,
  getAccountPrimaryName,
  getAccountUsageBreakdown,
} from "../utils/account-format.js";
import { ACCENT_HEX, BotAvatar, BotShapeAndColorPicker } from "./BotAvatar.js";
import { BrandIcon } from "./BrandIcon.js";
import { BrowserProxiesPanel } from "./BrowserProxiesPanel";
import { ConnectorsPanel } from "./ConnectorsPanel";
import { ProviderAuthFlowCard } from "./ProviderAuthFlowCard.js";
import { RemoteFolderPickerModal } from "./RemoteFolderPickerModal.js";
import { SpectralHorizonCanvas, useLiveMicLevel } from "./SpectralHorizonCanvas.js";
import { VaultSettingsSection } from "./VaultSettingsSection";

function SettingsVoiceMicTestCard({ isId }: { isId: boolean }) {
  const [testing, setTesting] = useState(false);
  const { level, db, error } = useLiveMicLevel(testing);

  return (
    <div className="border-t border-slate-800/70 p-4">
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#030408]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-100">
              {isId ? "Tes Input Mikrofon" : "Live Mic Input Test"}
            </div>
            <div className="text-[11px] text-slate-400">
              {error
                ? error
                : testing
                  ? `${db} dB · ${
                      level > 0.12
                        ? isId
                          ? "Sinyal Suara Terdeteksi"
                          : "Voice Signal Clear"
                        : isId
                          ? "Berbicara untuk menguji level..."
                          : "Speak to test signal level..."
                    }`
                  : isId
                    ? "Aktifkan untuk menguji kejernihan mikrofon secara lokal."
                    : "Enable to visually verify your microphone input locally."}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTesting((prev) => !prev)}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition ${
              testing
                ? "border-[#2CE58B]/45 bg-[#2CE58B]/15 text-[#2CE58B]"
                : "border-white/15 bg-[#0D1018] text-slate-200 hover:border-cyan-400/50"
            }`}
          >
            {testing ? (isId ? "Hentikan Tes" : "Stop Test") : isId ? "Mulai Tes Mic" : "Test Mic"}
          </button>
        </div>

        <SpectralHorizonCanvas
          state={testing ? "listening" : "standby"}
          level={testing ? Math.max(0.18, level) : 0}
          height={58}
          horizon={0.44}
          bgColor="#030408"
          ariaLabel={isId ? "Visualisasi level mikrofon 3D" : "3D microphone input visualizer"}
        />
      </div>
    </div>
  );
}

function SettingsVoiceHealthCard({
  isId,
  isRemote,
  platform,
  wakeEnabled,
  voiceEnabled,
  onStatusChange,
}: {
  isId: boolean;
  isRemote: boolean;
  platform?: string;
  wakeEnabled: boolean;
  voiceEnabled: boolean;
  onStatusChange?: (status: VoiceStatus | null) => void;
}) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [testingStandby, setTestingStandby] = useState(false);
  const [standbyRms, setStandbyRms] = useState(0);
  const [standbyNoiseFloor, setStandbyNoiseFloor] = useState(0.0012);
  const [standbyDetected, setStandbyDetected] = useState(false);
  const [standbyError, setStandbyError] = useState<string | null>(null);
  const hostTagEn = isRemote ? "VPS" : platform === "darwin" ? "Mac" : "Computer";
  const hostTagId = isRemote ? "VPS" : platform === "darwin" ? "Mac" : "Komputer";

  const probe = async () => {
    setLoading(true);
    try {
      const res = await window.sapbot.voiceGetStatus();
      setStatus(res);
      onStatusChange?.(res);
    } catch {
      // Ignore transient diagnostic probe errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void probe();
  }, [wakeEnabled, voiceEnabled]);

  useEffect(() => {
    if (!testingStandby) {
      setStandbyRms(0);
      setStandbyNoiseFloor(0.0012);
      setStandbyDetected(false);
      setStandbyError(null);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let captureHandle: BandpassPcmCaptureHandle | null = null;

    const cleanup = () => {
      cancelled = true;
      if (captureHandle) {
        const handle = captureHandle;
        captureHandle = null;
        void handle.stop().catch(() => {});
      }
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
        stream = null;
      }
    };

    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setStandbyError(isId ? "Mikrofon tidak tersedia di lingkungan ini." : "Microphone unavailable.");
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          cleanup();
          return;
        }

        let noiseFloor = 0.0012;
        let lastUiUpdateAt = 0;
        let peakRmsWindow = 0;

        captureHandle = await createBandpassPcmCapture({
          stream,
          onChunk: (_chunk, rms) => {
            if (cancelled) return;
            const threshold = Math.max(0.0022, noiseFloor * 2.2);
            if (rms <= threshold) {
              noiseFloor = noiseFloor * 0.94 + Math.min(rms, 0.01) * 0.06;
            }
            if (rms > peakRmsWindow) peakRmsWindow = rms;

            const now = Date.now();
            if (now - lastUiUpdateAt >= 65) {
              lastUiUpdateAt = now;
              const level = peakRmsWindow;
              peakRmsWindow = 0;
              setStandbyRms(level);
              setStandbyNoiseFloor(noiseFloor);
              setStandbyDetected(level > threshold);
            }
          },
        });
        if (cancelled) {
          cleanup();
        }
      } catch (err) {
        if (!cancelled) {
          setStandbyError(
            err instanceof Error
              ? err.message
              : isId
                ? "Gagal membuka mikrofon Standby."
                : "Failed to open Standby microphone.",
          );
        }
      }
    })();

    return cleanup;
  }, [isId, testingStandby]);

  const speakerBad = status ? status.speakerMuted || status.speakerVolume === 0 : false;
  const micOk = status?.micPermission === "granted";
  const whisperOk = status ? status.whisperServerReady || status.whisperCliAvailable : false;
  const standbyThreshold = Math.max(0.0022, standbyNoiseFloor * 2.2);
  const standbyMeterPct = Math.min(100, Math.round((standbyRms / 0.03) * 100));
  const thresholdMarkerPct = Math.min(95, Math.max(5, Math.round((standbyThreshold / 0.03) * 100)));

  return (
    <div className="border-t border-slate-800/70 px-4 py-3.5">
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {isId ? "Diagnostik Kesehatan Suara & Standby" : "Voice & Standby Health Diagnostics"}
            </div>
            <div className="text-[11px] text-slate-400">
              {isId
                ? `Memeriksa speaker ${hostTagId}, izin mikrofon, daemon Whisper lokal, dan listener 'Hai Sap'.`
                : `Checks ${hostTagEn} speaker output, microphone permission, local Whisper daemon, and 'Hai Sap' listener.`}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTestingStandby((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                testingStandby
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                  : "border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/50"
              }`}
            >
              <Mic className="h-3 w-3" />
              <span>
                {testingStandby
                  ? isId
                    ? "Hentikan Tes Standby"
                    : "Stop Standby Test"
                  : isId
                    ? "Tes Mikrofon Standby"
                    : "Test Standby Mic"}
              </span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void probe()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              <span>{isId ? "Cek Ulang" : "Re-check"}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{isId ? `Speaker ${hostTagId}` : `${hostTagEn} Speaker`}</span>
            <span
              className={`font-semibold ${
                !status ? "text-slate-400" : speakerBad ? "text-rose-300" : "text-emerald-300"
              }`}
            >
              {!status
                ? "..."
                : status.speakerMuted
                  ? isId
                    ? `Muted (${status.speakerVolume ?? 0}%)`
                    : `Muted (${status.speakerVolume ?? 0}%)`
                  : status.speakerVolume === 0
                    ? "Volume 0%"
                    : isId
                      ? `Aktif (${status.speakerVolume ?? "OK"}%)`
                      : `Active (${status.speakerVolume ?? "OK"}%)`}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{isId ? "Izin Mikrofon" : "Mic Permission"}</span>
            <span
              className={`font-semibold ${
                !status ? "text-slate-400" : micOk ? "text-emerald-300" : "text-amber-300"
              }`}
            >
              {!status ? "..." : micOk ? (isId ? "Diizinkan (Granted)" : "Granted") : status.micPermission}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{isId ? "Mesin Whisper Lokal" : "Local Whisper Engine"}</span>
            <span
              className={`font-semibold truncate max-w-[190px] ${
                !status ? "text-slate-400" : whisperOk ? "text-emerald-300" : "text-amber-300"
              }`}
              title={status?.whisperServerModel ?? undefined}
            >
              {!status
                ? "..."
                : status.whisperServerReady
                  ? `Server Ready (${status.whisperServerModel ?? "local"})`
                  : status.whisperCliAvailable
                    ? "whisper-cli Ready"
                    : isId
                      ? "Belum Terpasang"
                      : "Unavailable"}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{isId ? "Listener Standby" : "Standby Listener"}</span>
            <span
              className={`font-semibold truncate max-w-[190px] ${
                !status
                  ? "text-slate-400"
                  : status.standbyError
                    ? "text-rose-300"
                    : status.standbyActive
                      ? "text-emerald-300"
                      : "text-slate-400"
              }`}
              title={status?.standbyError ?? undefined}
            >
              {!status
                ? "..."
                : status.standbyError
                  ? `Error: ${status.standbyError}`
                  : status.standbyActive
                    ? isId
                      ? 'Aktif ("Hai Sap")'
                      : 'Active ("Hai Sap")'
                    : isId
                      ? "Nonaktif"
                      : "Inactive"}
            </span>
          </div>
        </div>

        {testingStandby ? (
          <div className="rounded-lg border border-slate-800/90 bg-slate-900/70 px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className={standbyDetected ? "font-semibold text-emerald-300" : "text-slate-300"}>
                {standbyError
                  ? standbyError
                  : standbyDetected
                    ? isId
                      ? 'Suara santai terdeteksi — siap memicu "Hai Sap"'
                      : 'Relaxed speech detected — ready to trigger "Hai Sap"'
                    : isId
                      ? 'Coba ucapkan "Hai Sap" dengan suara santai...'
                      : 'Try saying "Hai Sap" in a normal relaxed voice...'}
              </span>
              <span className="font-mono text-[10px] text-slate-400">
                RMS {standbyRms.toFixed(4)} / {standbyThreshold.toFixed(4)}
              </span>
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                style={{ width: `${standbyMeterPct}%` }}
                className={`h-full transition-all duration-75 ${
                  standbyDetected ? "bg-emerald-400" : "bg-cyan-400/75"
                }`}
              />
              <div
                style={{ left: `${thresholdMarkerPct}%` }}
                title={isId ? "Ambang pemicu Standby" : "Standby trigger threshold"}
                className="absolute top-0 bottom-0 w-0.5 bg-amber-400/90"
              />
            </div>
          </div>
        ) : null}

        {speakerBad ? (
          <div className="rounded-lg border border-rose-500/35 bg-rose-950/30 px-3 py-1.5 text-[11px] text-rose-200">
            {isId
              ? `Speaker ${isRemote ? "VPS" : platform === "darwin" ? "macOS" : "komputer"} Anda sedang di-mute atau volume 0%. Unmute / naikkan volume ${hostTagId} agar suara asisten terdengar.`
              : `Your ${isRemote ? "VPS" : platform === "darwin" ? "macOS" : "computer"} speaker is muted or at 0% volume. Unmute / raise ${hostTagEn} volume so assistant voice replies can be heard.`}
          </div>
        ) : null}
      </div>
    </div>
  );
}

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

interface SettingsSearchRow {
  mode: "personal" | "server";
  tab: PersonalTabId | ServerSectionId;
  title: string;
  titleId: string;
  description: string;
  descriptionId: string;
  keywords: string;
}

const PERSONAL_NAV_ITEMS: Array<{
  id: PersonalTabId;
  label: string;
  description: string;
  group?: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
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
    description: "Pair your iPhone over LAN/Tailscale QR code.",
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

const SERVER_NAV_ITEMS: Array<{
  id: ServerSectionId;
  label: string;
  description: string;
  group?: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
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

const SEARCH_INDEX: readonly SettingsSearchRow[] = [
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

interface SettingsPageProps {
  initialMode: "personal" | "server";
  personalSettings: PersonalSettings;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  appInfo: AppInfo | null;
  bridgeInfo: HostBridgeInfo | null;
  onRotateBridgeToken: (adminPin?: string) => Promise<void>;
  onSetBridgePaused: (paused: boolean, adminPin?: string) => Promise<void>;
  onSetBridgeAdminPin: (pin: string, ownerPassword?: string, currentPin?: string) => Promise<void>;
  onClearBridgeAdminPin: (currentPin?: string) => Promise<void>;
  providers: ProviderAvailability[];
  credentials: ProviderCredentialSummary[];
  onSaveCredential: (input: {
    providerId: string;
    apiKey?: string;
    baseUrl?: string;
    defaultModel?: string;
  }) => Promise<void>;
  onInstallCli: (providerId: string) => Promise<{ ok: boolean; output: string }>;
  onRemoveCli?: (providerId: string) => Promise<{ ok: boolean; output: string }>;
  onImportCliHistory: (agentId: string) => Promise<string>;
  agents: Agent[];
  channels: Channel[];
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onDeleteAgent?: (agentId: string) => Promise<void>;
  onDuplicateAgent?: (agentId: string) => Promise<void>;
  themes: ThemePalette[];
  activeThemeId: string;
  onSelectTheme: (themeId: string) => Promise<void>;
  mcpServers: McpServer[];
  vaultItems: VaultItem[];
  routines: RoutineItem[];
  workflows: Workflow[];
  webhooks: WebhookRoute[];
  bridges: MessagingBridge[];
  remoteState?: RemoteConnectionState | null;
  onOpenServerSwitcher?: () => void;
  onOpenRemoteDesktop?: () => void;
  onRefreshAutomationData: () => Promise<void>;
  onRefreshProviders?: (forceRefresh?: boolean) => Promise<void> | void;
  onBackToWorkspace: () => void;
}

export function SettingsPage({
  initialMode,
  personalSettings,
  onUpdatePersonal,
  serverSettings,
  onUpdateServer,
  appInfo,
  bridgeInfo,
  onRotateBridgeToken,
  onSetBridgePaused,
  onSetBridgeAdminPin,
  onClearBridgeAdminPin,
  providers,
  credentials,
  onSaveCredential,
  onInstallCli,
  onRemoveCli,
  onImportCliHistory,
  agents,
  channels,
  onUpdateAgent,
  onDeleteAgent,
  onDuplicateAgent,
  themes,
  activeThemeId,
  onSelectTheme,
  mcpServers,
  vaultItems,
  routines,
  workflows,
  webhooks,
  bridges,
  remoteState,
  onOpenServerSwitcher,
  onOpenRemoteDesktop,
  onRefreshAutomationData,
  onRefreshProviders,
  onBackToWorkspace,
}: SettingsPageProps): React.JSX.Element {
  const isRemote = Boolean(remoteState && remoteState.activeServerId !== "local");
  const isRemoteLinux = isRemote || appInfo?.platform === "linux" || bridgeInfo?.platform === "linux";
  const hostLabelEn = isRemote ? "VPS" : appInfo?.platform === "darwin" ? "Mac" : "computer";
  const hostLabelId = isRemote ? "VPS" : appInfo?.platform === "darwin" ? "Mac" : "komputer";
  const rdTarget = isRemote ? ("host" as const) : undefined;
  const [mode, setMode] = useState<"personal" | "server">(initialMode);
  const [personalTab, setPersonalTab] = useState<PersonalTabId>("general");
  const [serverSection, setServerSection] = useState<ServerSectionId>("general");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [voiceHealthStatus, setVoiceHealthStatus] = useState<VoiceStatus | null>(null);

  // Local state for interactive forms in Server / Personal Settings
  const [localProbes, setLocalProbes] = useState<LocalServerProbeResult[]>([]);
  const [probingLocal, setProbingLocal] = useState(false);
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [cuaStatus, setCuaStatus] = useState<{ enabled: boolean; platform: string }>({
    enabled: false,
    platform: "darwin",
  });
  const [cuaResult, setCuaResult] = useState<ComputerUseResult | null>(null);
  const [editingProviderId, setEditingProviderId] = useState<string>("claude");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [defaultModelDraft, setDefaultModelDraft] = useState("");
  const [installingProviderId, setInstallingProviderId] = useState<string | null>(null);
  const [providerAccounts, setProviderAccounts] = useState<ProviderAccount[]>([]);
  const [providerUsageSummary, setProviderUsageSummary] = useState<UsageSummary | null>(null);
  const [authFlowsByProvider, setAuthFlowsByProvider] = useState<Record<string, ProviderAuthFlowState>>({});
  const [expandedMcpIds, setExpandedMcpIds] = useState<Record<string, boolean>>({});
  const [newAccountAuthType, setNewAccountAuthType] = useState<"api-key" | "subscription">("api-key");
  const [newAccountLabel, setNewAccountLabel] = useState("");
  const [newAccountSecret, setNewAccountSecret] = useState("");
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const [confirmSignOutKey, setConfirmSignOutKey] = useState<string | null>(null);
  const [importTargetAgentId, setImportTargetAgentId] = useState<string>(agents[0]?.id ?? "");
  const accountPollTimerRef = useRef<number | null>(null);

  // MCP form
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");

  // Custom Provider & Custom ACP Agent forms
  const [customProvName, setCustomProvName] = useState("");
  const [customProvUrl, setCustomProvUrl] = useState("");
  const [customProvModel, setCustomProvModel] = useState("gpt-4o");
  const [customProvApiKey, setCustomProvApiKey] = useState("");
  const [acpName, setAcpName] = useState("");
  const [acpCommand, setAcpCommand] = useState("");

  // Browser Profile & Hosted Site forms
  const [profileNameDraft, setProfileNameDraft] = useState("");
  const [profileProxyDraft, setProfileProxyDraft] = useState("");
  const [profileUserAgentDraft, setProfileUserAgentDraft] = useState("");
  const [siteNameDraft, setSiteNameDraft] = useState("");
  const [sitePortDraft, setSitePortDraft] = useState("4880");
  const [siteDirDraft, setSiteDirDraft] = useState(appInfo?.workspaceRoot ?? "~/SapBot");
  const [remoteSiteFolderOpen, setRemoteSiteFolderOpen] = useState(false);
  const [hostedSites, setHostedSites] = useState<HostedSite[]>([]);
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [vpsUpdateCheckResult, setVpsUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [checkingVpsUpdates, setCheckingVpsUpdates] = useState(false);
  const [localMacPersonal, setLocalMacPersonal] = useState<PersonalSettings | null>(null);
  const [macNodeStatus, setMacNodeStatus] = useState<MacNodeStatus | null>(null);
  const [macAutomationResults, setMacAutomationResults] = useState<MacAutomationResult[]>([]);
  const [requestingMacAuto, setRequestingMacAuto] = useState(false);
  const [bundleImportResult, setBundleImportResult] = useState<BundleImportResult | null>(null);
  const [remoteDesktopStatus, setRemoteDesktopStatus] = useState<RemoteDesktopStatus | null>(null);
  const [remoteDesktopPreview, setRemoteDesktopPreview] = useState<RemoteDesktopFrame | null>(null);
  const [remoteDesktopLoading, setRemoteDesktopLoading] = useState(false);

  // Mobile Bridge security controls
  const [currentAdminPinDraft, setCurrentAdminPinDraft] = useState("");
  const [adminPinDraft, setAdminPinDraft] = useState("");
  const [adminPinConfirmDraft, setAdminPinConfirmDraft] = useState("");
  const [adminPinOwnerPasswordDraft, setAdminPinOwnerPasswordDraft] = useState("");
  const [savingAdminPin, setSavingAdminPin] = useState(false);
  const [togglingBridgePause, setTogglingBridgePause] = useState(false);

  // SQLite-backed Audit Logs state
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<AuditLogCategory | "all">("all");
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [clearingAuditLogs, setClearingAuditLogs] = useState(false);
  const [auditAdminPinDraft, setAuditAdminPinDraft] = useState("");

  useEffect(() => {
    if (appInfo?.workspaceRoot) {
      setSiteDirDraft(appInfo.workspaceRoot);
    }
  }, [appInfo?.workspaceRoot]);

  useEffect(() => {
    if (!isRemote || !window.sapbot.remote) {
      setLocalMacPersonal(null);
      setMacNodeStatus(null);
      return;
    }
    let cancelled = false;
    void window.sapbot.remote
      .getLocalPersonalSettings()
      .then((res) => {
        if (!cancelled) setLocalMacPersonal(res);
      })
      .catch(() => {});
    void window.sapbot.remote
      .getMacNodeStatus()
      .then((res) => {
        if (!cancelled) setMacNodeStatus(res.status);
      })
      .catch(() => {});
    const offMacNode = window.sapbot.remote.onMacNodeState((res) => {
      if (!cancelled) setMacNodeStatus(res.status);
    });
    return () => {
      cancelled = true;
      offMacNode();
    };
  }, [isRemote]);

  const macBehaviorSettings = (isRemote ? localMacPersonal : null) ?? personalSettings;
  const updateMacAppBehavior = async (patch: Partial<PersonalSettings>) => {
    if (isRemote && window.sapbot.remote?.updateLocalPersonalSettings) {
      const updated = await window.sapbot.remote.updateLocalPersonalSettings(patch);
      setLocalMacPersonal(updated);
      return;
    }
    await onUpdatePersonal(patch);
  };

  // Debounced drafts for free-text personal/server settings inputs
  const [profileDisplayNameDraft, setProfileDisplayNameDraft] = useState(personalSettings.profileDisplayName);
  const [profileHandleDraft, setProfileHandleDraft] = useState(personalSettings.profileHandle);
  const [profileBioDraft, setProfileBioDraft] = useState(personalSettings.profileBio);
  const [computerNameDraft, setComputerNameDraft] = useState(serverSettings.computerName);
  const [hostPersonalityDraft, setHostPersonalityDraft] = useState(serverSettings.hostPersonality);
  const [gitCoAuthorTrailerDraft, setGitCoAuthorTrailerDraft] = useState(serverSettings.gitCoAuthorTrailer);
  const [serverDefaultModelDraft, setServerDefaultModelDraft] = useState(serverSettings.defaultModel);
  const [backupProviderDraft, setBackupProviderDraft] = useState<string>(
    providers[0]?.id ?? serverSettings.defaultProviderId,
  );
  const [backupModelDraft, setBackupModelDraft] = useState<string>(
    providers[0]?.models[0] ?? providers[0]?.defaultModel ?? "",
  );
  const [customBotAgentId, setCustomBotAgentId] = useState<string>("");
  const [voiceSttKeyDraft, setVoiceSttKeyDraft] = useState("");
  const [voiceTtsKeyDraft, setVoiceTtsKeyDraft] = useState("");
  const [syncVoiceKeyToProvider, setSyncVoiceKeyToProvider] = useState(false);
  const [savingVoiceKey, setSavingVoiceKey] = useState(false);
  const [voiceWakePhraseDraft, setVoiceWakePhraseDraft] = useState("");
  const debounceTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    setProfileDisplayNameDraft(personalSettings.profileDisplayName);
  }, [personalSettings.profileDisplayName]);

  useEffect(() => {
    setProfileHandleDraft(personalSettings.profileHandle);
  }, [personalSettings.profileHandle]);

  useEffect(() => {
    setProfileBioDraft(personalSettings.profileBio);
  }, [personalSettings.profileBio]);

  useEffect(() => {
    setComputerNameDraft(serverSettings.computerName);
  }, [serverSettings.computerName]);

  useEffect(() => {
    setHostPersonalityDraft(serverSettings.hostPersonality);
  }, [serverSettings.hostPersonality]);

  useEffect(() => {
    setGitCoAuthorTrailerDraft(serverSettings.gitCoAuthorTrailer);
  }, [serverSettings.gitCoAuthorTrailer]);

  useEffect(() => {
    setServerDefaultModelDraft(serverSettings.defaultModel);
  }, [serverSettings.defaultModel]);

  useEffect(() => {
    return () => {
      for (const timer of Object.values(debounceTimersRef.current)) {
        window.clearTimeout(timer);
      }
      debounceTimersRef.current = {};
    };
  }, []);

  const scheduleDebouncedUpdate = (key: string, fn: () => void, delayMs = 300) => {
    const existing = debounceTimersRef.current[key];
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    debounceTimersRef.current[key] = window.setTimeout(() => {
      delete debounceTimersRef.current[key];
      fn();
    }, delayMs);
  };

  const flushDebouncedUpdate = (key: string, fn: () => void) => {
    const existing = debounceTimersRef.current[key];
    if (existing !== undefined) {
      window.clearTimeout(existing);
      delete debounceTimersRef.current[key];
    }
    fn();
  };

  const { strings } = useI18n();
  const isId = personalSettings.language === "id";
  const t = (en: string, id: string) => (isId ? id : en);

  const navMetaId: Record<string, { label: string; description: string; group?: string }> = {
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
      label: strings.agents,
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
      label: strings.hostedSites,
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
  const serverGeneralMetaId = {
    label: "Umum",
    description: "Nama komputer ini, jalur penyimpanan workspace, dan identitas host.",
    group: "Konfigurasi Host",
  };

  const localizeItem = <T extends { id: string; label: string; description: string; group?: string }>(
    item: T,
    itemMode: "personal" | "server",
  ): T => {
    if (!isId) return item;
    const mapped = itemMode === "server" && item.id === "general" ? serverGeneralMetaId : navMetaId[item.id];
    if (!mapped) return item;
    return {
      ...item,
      label: mapped.label,
      description: mapped.description,
      group: mapped.group ?? item.group,
    };
  };

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!importTargetAgentId && agents[0]?.id) {
      setImportTargetAgentId(agents[0].id);
    }
  }, [agents, importTargetAgentId]);

  useEffect(() => {
    return () => {
      if (accountPollTimerRef.current !== null) {
        window.clearInterval(accountPollTimerRef.current);
        accountPollTimerRef.current = null;
      }
    };
  }, []);

  const stopAccountPoll = () => {
    if (accountPollTimerRef.current !== null) {
      window.clearInterval(accountPollTimerRef.current);
      accountPollTimerRef.current = null;
    }
  };

  const startAccountPoll = (providerId: string, baselineCount: number) => {
    stopAccountPoll();
    let ticks = 0;
    accountPollTimerRef.current = window.setInterval(() => {
      ticks += 1;
      void window.sapbot
        .syncProviderAccounts()
        .then(async () => {
          const nextAccounts = await window.sapbot.listProviderAccounts(providerId);
          setProviderAccounts(nextAccounts);
          setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
          await onRefreshAutomationData();
          if (nextAccounts.length > baselineCount || ticks >= 15) {
            stopAccountPoll();
          }
        })
        .catch(() => {
          if (ticks >= 15) stopAccountPoll();
        });
    }, 2000);
  };

  const editingProviderIdRef = useRef(editingProviderId);
  editingProviderIdRef.current = editingProviderId;

  useEffect(() => {
    void window.sapbot
      .getComputerUseStatus()
      .then(setCuaStatus)
      .catch(() => {});
    void window.sapbot
      .getSystemMetrics()
      .then(setMetrics)
      .catch(() => {});
    void window.sapbot
      .listHostedSites()
      .then(setHostedSites)
      .catch(() => {});
    void window.sapbot
      .getRemoteDesktopStatus(rdTarget)
      .then(setRemoteDesktopStatus)
      .catch(() => {});
    void window.sapbot
      .listProviderAuthFlows?.()
      .then((flows) => {
        if (Array.isArray(flows)) {
          const next: Record<string, ProviderAuthFlowState> = {};
          for (const f of flows) {
            next[f.providerId] = f;
          }
          setAuthFlowsByProvider(next);
        }
      })
      .catch(() => {});
    const unsub = window.sapbot.onStreamEvent((event) => {
      if (event.type === "hostedSite.updated") {
        void window.sapbot
          .listHostedSites()
          .then(setHostedSites)
          .catch(() => {});
      } else if (event.type === "remoteDesktop.session.updated") {
        void window.sapbot
          .getRemoteDesktopStatus(rdTarget)
          .then(setRemoteDesktopStatus)
          .catch(() => {});
      } else if (event.type === "provider.auth.updated") {
        setAuthFlowsByProvider((prev) => ({
          ...prev,
          [event.flow.providerId]: event.flow,
        }));
        if (event.flow.phase === "succeeded") {
          void window.sapbot
            .listProviderAccounts(editingProviderIdRef.current)
            .then(setProviderAccounts)
            .catch(() => {});
          void window.sapbot
            .getUsageSummary(30)
            .then(setProviderUsageSummary)
            .catch(() => {});
          void onRefreshAutomationData();
        }
      }
    });
    return unsub;
  }, [onRefreshAutomationData, rdTarget]);

  const credentialsRef = useRef(credentials);
  credentialsRef.current = credentials;
  const providersRef = useRef(providers);
  providersRef.current = providers;

  useEffect(() => {
    const cred = credentialsRef.current.find((c) => c.providerId === editingProviderId);
    const descriptor = getProviderDescriptor(editingProviderId);
    const provAvail = providersRef.current.find((p) => p.id === editingProviderId);
    setConfirmSignOutKey(null);
    setApiKeyDraft("");
    setBaseUrlDraft(cred?.baseUrl ?? descriptor?.defaultBaseUrl ?? provAvail?.defaultBaseUrl ?? "");
    setDefaultModelDraft(cred?.defaultModel ?? descriptor?.defaultModel ?? provAvail?.defaultModel ?? "");
    setNewAccountAuthType(descriptor?.loginCommand ? "subscription" : "api-key");
    void Promise.all([
      window.sapbot.listProviderAccounts(editingProviderId),
      window.sapbot.getUsageSummary(30),
    ])
      .then(([accts, usage]) => {
        setProviderAccounts(accts);
        setProviderUsageSummary(usage);
      })
      .catch(() => {});
  }, [editingProviderId]);

  useEffect(() => {
    if (mode !== "server" || serverSection !== "audit") return;
    let cancelled = false;
    setAuditLoading(true);
    setAuditError(null);
    void window.sapbot
      .listAuditLogs({
        limit: 50,
        offset: 0,
        ...(auditCategoryFilter !== "all" ? { category: auditCategoryFilter } : {}),
      })
      .then((res) => {
        if (cancelled) return;
        setAuditLogs(res.logs);
        setAuditTotal(res.total);
      })
      .catch((err) => {
        if (cancelled) return;
        setAuditError(err instanceof Error ? err.message : "Failed to load audit logs.");
      })
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, serverSection, auditCategoryFilter]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter((row) => {
      return (
        row.title.toLowerCase().includes(q) ||
        row.titleId.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        row.descriptionId.toLowerCase().includes(q) ||
        row.keywords.toLowerCase().includes(q)
      );
    });
  }, [searchQuery]);

  const notifyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (notifyTimerRef.current !== null) {
        window.clearTimeout(notifyTimerRef.current);
        notifyTimerRef.current = null;
      }
    };
  }, []);

  const notify = (msg: string) => {
    setStatusBanner(msg);
    if (notifyTimerRef.current !== null) window.clearTimeout(notifyTimerRef.current);
    notifyTimerRef.current = window.setTimeout(() => {
      setStatusBanner((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const activeHeader = useMemo(() => {
    if (mode === "personal") {
      const found = PERSONAL_NAV_ITEMS.find((i) => i.id === personalTab) ?? {
        id: "general",
        label: "General",
        description: "",
      };
      return isId
        ? localizeItem(
            found as { id: string; label: string; description: string; group?: string },
            "personal",
          )
        : found;
    }
    const found = SERVER_NAV_ITEMS.find((i) => i.id === serverSection) ?? {
      id: "general",
      label: "General",
      description: "",
    };
    return isId
      ? localizeItem(found as { id: string; label: string; description: string; group?: string }, "server")
      : found;
  }, [mode, personalTab, serverSection, isId]);

  const handleRunLocalProbe = async () => {
    setProbingLocal(true);
    try {
      const res = await window.sapbot.probeLocalServers();
      setLocalProbes(res);
      notify(t(`Probed ${res.length} local model servers.`, `${res.length} server model lokal diperiksa.`));
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : t("Failed to probe local servers.", "Gagal memeriksa server lokal."),
      );
    } finally {
      setProbingLocal(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-hidden text-slate-100">
      {/* Left Settings Sidebar (Horizon Matte Floating Card) */}
      <aside className="sapbot-matte-panel flex w-[252px] shrink-0 flex-col overflow-hidden rounded-[18px] border select-none">
        {/* Top Back + Mode Switcher + Search */}
        <div className="space-y-2.5 border-b border-slate-800/80 p-3.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={onBackToWorkspace}
              className="no-drag inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t("Back to Chat", "Kembali ke Obrolan")}</span>
            </button>
            <span className="rounded-md bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium text-slate-400">
              {mode === "personal" ? t("Personal", "Pribadi") : serverSettings.computerName}
            </span>
          </div>

          {/* Segmented Mode Switcher: Personal vs This Computer */}
          <div className="sapbot-matte-card no-drag grid grid-cols-2 rounded-xl border p-1 text-xs">
            <button
              type="button"
              onClick={() => setMode("personal")}
              className={`rounded-lg py-1.5 font-medium transition ${
                mode === "personal"
                  ? "sapbot-active-chip font-semibold shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {t("Personal", "Pribadi")}
            </button>
            <button
              type="button"
              onClick={() => setMode("server")}
              className={`rounded-lg py-1.5 font-medium transition ${
                mode === "server"
                  ? "sapbot-active-chip font-semibold shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {isRemote ? t("VPS Host", "Host VPS") : t("This Computer", "Komputer Ini")}
            </button>
          </div>

          {/* Search Settings Input */}
          <div className="no-drag relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-500" />
            <input
              aria-label={t("Search settings...", "Cari pengaturan...")}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("Search settings...", "Cari pengaturan...")}
              className="sapbot-matte-card w-full rounded-xl border py-1.5 pr-3 pl-8 text-xs text-slate-200 placeholder-slate-500 focus:border-zinc-500 focus:outline-none"
            />
          </div>

          {/* Live Search Jump Results */}
          {searchResults.length > 0 ? (
            <div className="sapbot-matte-card no-drag max-h-52 space-y-1 overflow-y-auto rounded-xl border p-1.5 shadow-xl">
              {searchResults.map((row, idx) => {
                const displayTitle = isId ? row.titleId : row.title;
                const displayDescription = isId ? row.descriptionId : row.description;
                return (
                  <button
                    key={`${row.tab}-${idx}`}
                    type="button"
                    onClick={() => {
                      setMode(row.mode);
                      if (row.mode === "personal") {
                        setPersonalTab(row.tab as PersonalTabId);
                      } else {
                        setServerSection(row.tab as ServerSectionId);
                      }
                      setSearchQuery("");
                    }}
                    className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left hover:bg-slate-800/80"
                  >
                    <span className="text-xs font-medium text-[#7D8BFF]">{displayTitle}</span>
                    <span className="line-clamp-1 text-[10px] text-slate-400">{displayDescription}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Navigation Items List */}
        <div className="no-drag flex-1 space-y-0.5 overflow-y-auto p-2.5">
          {mode === "personal"
            ? PERSONAL_NAV_ITEMS.map((rawItem, idx) => {
                const item = localizeItem(rawItem, "personal");
                const prevRaw = idx > 0 ? PERSONAL_NAV_ITEMS[idx - 1] : undefined;
                const prevGroup = prevRaw ? localizeItem(prevRaw, "personal").group : undefined;
                const Icon = item.icon;
                const showGroupHeader = item.group && item.group !== prevGroup;
                const active = personalTab === item.id;
                return (
                  <div key={item.id}>
                    {showGroupHeader ? (
                      <div className="mt-3 mb-1 px-2.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                        {item.group}
                      </div>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setPersonalTab(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                        active
                          ? "sapbot-active-row"
                          : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-100"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0 text-slate-400" />
                      <span>{item.label}</span>
                    </button>
                  </div>
                );
              })
            : SERVER_NAV_ITEMS.map((rawItem, idx) => {
                const item = localizeItem(rawItem, "server");
                const prevRaw = idx > 0 ? SERVER_NAV_ITEMS[idx - 1] : undefined;
                const prevGroup = prevRaw ? localizeItem(prevRaw, "server").group : undefined;
                const Icon = item.icon;
                const showGroupHeader = item.group && item.group !== prevGroup;
                const active = serverSection === item.id;
                return (
                  <div key={item.id}>
                    {showGroupHeader ? (
                      <div className="mt-3 mb-1 px-2.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                        {item.group}
                      </div>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setServerSection(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                        active
                          ? "sapbot-active-row"
                          : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-100"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0 text-slate-400" />
                      <span>{item.label}</span>
                    </button>
                  </div>
                );
              })}
        </div>

        {/* Bottom Host Switcher & HostBridge Card (Paper 13D-0 Footer) */}
        <div className="no-drag space-y-2 border-t border-slate-800/80 p-3">
          {bridgeInfo && (
            <div className="sapbot-matte-card rounded-xl border px-3 py-2">
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#14C16F]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#14C16F]" />
                <span>HostBridge :{bridgeInfo.port}</span>
              </div>
              {bridgeInfo.lanUrls[0] && (
                <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                  {bridgeInfo.lanUrls[0]}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => setMode(mode === "personal" ? "server" : "personal")}
            className="sapbot-matte-card flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition hover:border-zinc-500"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="sapbot-active-chip flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border">
                {mode === "personal" ? <Server className="h-4 w-4" /> : <UserRound className="h-4 w-4" />}
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-slate-200">
                  {mode === "personal" ? serverSettings.computerName : strings.personalSettings}
                </div>
                <div className="truncate text-[10px] text-slate-400">
                  {mode === "personal"
                    ? t("Open Host & Provider Settings", "Buka Pengaturan Host & Penyedia")
                    : t("Switch to Personal Preferences", "Beralih ke Preferensi Pribadi")}
                </div>
              </div>
            </div>
          </button>
        </div>
      </aside>

      {/* Right Main Settings Content Area (Horizon Matte Card) */}
      <main className="sapbot-matte-panel no-drag flex-1 overflow-y-auto rounded-[18px] border px-7 pt-6 pb-14">
        <div className="mx-auto max-w-3xl space-y-6">
          {/* Section Title Header */}
          <header className="flex items-start justify-between border-b border-slate-800/80 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="sapbot-active-chip rounded border px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase">
                  {mode === "personal" ? strings.personalSettings : serverSettings.computerName}
                </span>
              </div>
              <h1 className="mt-1.5 text-xl font-bold text-white">{activeHeader.label}</h1>
              <p className="mt-0.5 text-xs text-slate-400">{activeHeader.description}</p>
            </div>
            {statusBanner ? (
              <div className="sapbot-active-chip rounded-xl border px-3 py-1.5 text-xs font-medium">
                {statusBanner}
              </div>
            ) : null}
          </header>

          {/* ==================== PERSONAL SETTINGS TABS ==================== */}

          {mode === "personal" && personalTab === "general" ? (
            <div className="space-y-6">
              <SettingsCardGroup title={t("Conversations", "Percakapan")}>
                <SettingsSelectRow
                  title={t("Send shortcut", "Pintasan kirim")}
                  description={t(
                    "Choose which key chord sends a message in agent and channel chats.",
                    "Pilih tombol yang mengirimkan pesan di obrolan agen dan channel.",
                  )}
                  value={personalSettings.sendShortcut}
                  options={[
                    {
                      value: "enter",
                      label: t(
                        "Enter (Shift + Enter for new line)",
                        "Enter (Shift + Enter untuk baris baru)",
                      ),
                    },
                    {
                      value: "mod-enter",
                      label: t("⌘ + Enter (Enter for new line)", "⌘ + Enter (Enter untuk baris baru)"),
                    },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({ sendShortcut: val as PersonalSettings["sendShortcut"] })
                  }
                />
                <SettingsSelectRow
                  title={t("When an agent is busy", "Saat agen sedang sibuk")}
                  description={t(
                    "How SapBot handles a message sent while the agent is already running a turn.",
                    "Cara SapBot menangani pesan yang dikirim saat agen masih menjalankan giliran.",
                  )}
                  value={personalSettings.busyMessageMode}
                  options={[
                    {
                      value: "queue",
                      label: t("Queue message for next turn", "Antrekan pesan untuk giliran berikutnya"),
                    },
                    {
                      value: "steer",
                      label: t("Steer running turn immediately", "Arahkan giliran yang berjalan seketika"),
                    },
                    { value: "default", label: t("Follow host default", "Ikuti default host") },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({
                      busyMessageMode: val as PersonalSettings["busyMessageMode"],
                    })
                  }
                />
                <SettingsSelectRow
                  title={t("Sidebar chat order", "Urutan obrolan sidebar")}
                  description={t(
                    "Sort agents in the left sidebar by recent activity, alphabetical A–Z, or manual order.",
                    "Urutkan agen di sidebar kiri berdasarkan aktivitas terbaru, alfabetis A–Z, atau urutan manual.",
                  )}
                  value={personalSettings.sidebarChatOrder}
                  options={[
                    { value: "recent", label: t("Recent activity", "Aktivitas terbaru") },
                    { value: "alphabetical", label: t("Alphabetical (A–Z)", "Alfabetis (A–Z)") },
                    { value: "manual", label: t("Manual order", "Urutan manual") },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({
                      sidebarChatOrder: val as PersonalSettings["sidebarChatOrder"],
                    })
                  }
                />
                <SettingsSwitchRow
                  title={t("Show agent steps", "Tampilkan langkah agen")}
                  description={t(
                    "Expand reasoning thoughts, tool calls, and memory updates automatically.",
                    "Buka proses penalaran, pemanggilan alat, dan pembaruan memori secara otomatis.",
                  )}
                  checked={personalSettings.showAgentSteps}
                  onChange={(checked) => void onUpdatePersonal({ showAgentSteps: checked })}
                />
                <SettingsSwitchRow
                  title={t("Compact message actions", "Aksi pesan ringkas")}
                  description={t(
                    "Show quick React, Branch, and Pin buttons inline beside each message.",
                    "Tampilkan tombol Reaksi, Cabang, dan Sematkan secara ringkas di samping pesan.",
                  )}
                  checked={personalSettings.compactMessageActions}
                  onChange={(checked) => void onUpdatePersonal({ compactMessageActions: checked })}
                />
                <SettingsSelectRow
                  title={t("Open external links in", "Buka tautan eksternal di")}
                  description={t(
                    "Where web links clicked in conversations should open.",
                    "Tempat tautan web yang diklik dalam percakapan akan dibuka.",
                  )}
                  value={personalSettings.externalLinkTarget}
                  options={[
                    { value: "default-browser", label: t("Default macOS browser", "Browser default macOS") },
                    {
                      value: "sapbot-browser",
                      label: t("SapBot embedded browser", "Browser tersemat SapBot"),
                    },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({
                      externalLinkTarget: val as PersonalSettings["externalLinkTarget"],
                    })
                  }
                />
                <div className="flex items-center justify-between gap-4 border-t border-slate-800/70 px-4 py-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      {t("First-run Setup Wizard", "Panduan Penyiapan Awal")}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t(
                        "Re-open onboarding to connect AI subscriptions, free local models, or macOS permissions.",
                        "Buka kembali penyiapan awal untuk menghubungkan langganan AI, model lokal gratis, atau izin macOS.",
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onUpdatePersonal({ onboardingCompleted: false })}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-sky-300 hover:border-sky-500/50 hover:bg-slate-800"
                  >
                    {t("Launch Setup Wizard", "Buka Panduan Penyiapan")}
                  </button>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "personal" && personalTab === "appearance" ? (
            <div className="space-y-6">
              <SettingsCardGroup title={t("Theme & Color Palette", "Tema & Palet Warna")}>
                <SettingsSelectRow
                  title={t("Appearance mode", "Mode tampilan")}
                  description={t(
                    "Follow macOS system appearance or lock to Dark / Light.",
                    "Ikuti tampilan sistem macOS atau kunci ke Gelap / Terang.",
                  )}
                  value={personalSettings.appearanceMode}
                  options={[
                    { value: "dark", label: t("Dark", "Gelap") },
                    { value: "light", label: t("Light", "Terang") },
                    { value: "system", label: t("System", "Sistem") },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({
                      appearanceMode: val as PersonalSettings["appearanceMode"],
                    })
                  }
                />
                <SettingsSwitchRow
                  title={t("Translucent macOS window", "Jendela transparan macOS")}
                  description={t(
                    "Enable frosted vibrancy behind the window stage (best on macOS).",
                    "Aktifkan efek kaca transparan di balik latar jendela (optimal di macOS).",
                  )}
                  checked={personalSettings.transparentWindow}
                  onChange={(checked) => void onUpdatePersonal({ transparentWindow: checked })}
                />
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      {t("SapBot mark color", "Warna logo SapBot")}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t(
                        "Accent fill for the top-bar SapBot emblem.",
                        "Warna aksen untuk ikon logo SapBot di bilah atas.",
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {(
                      [
                        { id: "sky", hex: "#3B9EFF", label: "Sky" },
                        { id: "emerald", hex: "#2CE58B", label: "Emerald" },
                        { id: "violet", hex: "#A67BFF", label: "Violet" },
                        { id: "amber", hex: "#FF9829", label: "Amber" },
                        { id: "rose", hex: "#FF4D8D", label: "Rose" },
                        { id: "cyan", hex: "#29E0D4", label: "Cyan" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.label}
                        aria-label={opt.label}
                        onClick={() => void onUpdatePersonal({ logoColor: opt.id })}
                        className={`h-5 w-5 rounded-full border transition ${
                          personalSettings.logoColor === opt.id
                            ? "scale-110 border-transparent ring-2 ring-[var(--sapbot-accent)] ring-offset-2 ring-offset-[var(--sapbot-surface)]"
                            : "border-transparent opacity-75 hover:opacity-100"
                        }`}
                        style={{ backgroundColor: opt.hex }}
                      />
                    ))}
                  </div>
                </div>
                <div className="border-t border-slate-800/70 p-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-slate-200">
                        {t("Color Palettes", "Palet Warna")}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {t(
                          "Built-in palettes and custom JSON themes from ~/.sapbot/themes",
                          "Palet bawaan dan tema JSON kustom dari ~/.sapbot/themes",
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {themes.map((theme) => {
                      const active = theme.id === activeThemeId;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() => void onSelectTheme(theme.id)}
                          className={`flex flex-col rounded-xl border p-3 text-left transition ${
                            active
                              ? "sapbot-active-chip"
                              : "sapbot-matte-inset text-slate-200 hover:border-zinc-500"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-slate-100">{theme.name}</span>
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] uppercase text-slate-400">
                              {theme.appearance}
                            </span>
                          </div>
                          <div className="mt-2.5 flex items-center gap-1.5">
                            <span
                              className="h-4 w-4 rounded-full border border-white/15"
                              style={{ background: theme.colors.canvas }}
                            />
                            <span
                              className="h-4 w-4 rounded-full border border-white/15"
                              style={{ background: theme.colors.surface }}
                            />
                            <span
                              className="h-4 w-4 rounded-full border border-white/15"
                              style={{ background: theme.colors.accent }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <SettingsSelectRow
                  title={t("Chat bubble style", "Gaya gelembung obrolan")}
                  description={t(
                    "Choose filled accent bubbles or minimal flat message rows.",
                    "Pilih gelembung berwarna aksen atau baris pesan datar minimal.",
                  )}
                  value={personalSettings.bubbleStyle}
                  options={[
                    { value: "filled", label: t("Filled bubble", "Gelembung terisi") },
                    { value: "minimal", label: t("Minimal flat", "Datar minimal") },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({ bubbleStyle: val as PersonalSettings["bubbleStyle"] })
                  }
                />
                <SettingsSelectRow
                  title={t("Chat background pattern", "Pola latar obrolan")}
                  description={t(
                    "Subtle background texture behind conversations.",
                    "Tekstur latar belakang halus di balik percakapan.",
                  )}
                  value={personalSettings.chatBackground}
                  options={[
                    { value: "default", label: t("Default clean", "Polos default") },
                    { value: "dots", label: t("Subtle dots", "Titik-titik halus") },
                    { value: "grid", label: t("Engineering grid", "Kisi teknik") },
                    { value: "aurora", label: t("Aurora glow", "Cahaya aurora") },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({
                      chatBackground: val as PersonalSettings["chatBackground"],
                    })
                  }
                />
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      {t("Your chat color (Dark & Light)", "Warna obrolan Anda (Gelap & Terang)")}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t(
                        "Separate bubble accent colors used in dark mode and light mode.",
                        "Warna aksen terpisah untuk gelembung pesan di mode gelap dan mode terang.",
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-medium text-slate-400">{t("Dark", "Gelap")}</span>
                      {["#1E1F25", "#10b981", "#8b5cf6", "#0ea5e9", "#f59e0b", "#f43f5e", "#06b6d4"].map(
                        (hex) => (
                          <button
                            key={`dark-${hex}`}
                            type="button"
                            aria-label={t(
                              `Dark chat bubble color ${hex}`,
                              `Warna gelembung obrolan gelap ${hex}`,
                            )}
                            onClick={() => void onUpdatePersonal({ chatColor: hex })}
                            className={`h-5 w-5 rounded-full border transition ${
                              personalSettings.chatColor === hex
                                ? "scale-110 border-transparent ring-2 ring-[var(--sapbot-accent)] ring-offset-2 ring-offset-[var(--sapbot-surface)]"
                                : hex === "#1E1F25"
                                  ? "border-zinc-500/45 opacity-90 hover:opacity-100"
                                  : "border-transparent opacity-75 hover:opacity-100"
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        ),
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-medium text-slate-400">{t("Light", "Terang")}</span>
                      {["#111216", "#059669", "#7c3aed", "#0284c7", "#d97706", "#e11d48", "#0891b2"].map(
                        (hex) => (
                          <button
                            key={`light-${hex}`}
                            type="button"
                            aria-label={t(
                              `Light chat bubble color ${hex}`,
                              `Warna gelembung obrolan terang ${hex}`,
                            )}
                            onClick={() => void onUpdatePersonal({ chatColorLight: hex })}
                            className={`h-5 w-5 rounded-full border transition ${
                              (personalSettings.chatColorLight ?? personalSettings.chatColor) === hex
                                ? "scale-110 border-transparent ring-2 ring-[var(--sapbot-accent)] ring-offset-2 ring-offset-[var(--sapbot-surface)]"
                                : hex === "#111216"
                                  ? "border-zinc-500/45 opacity-90 hover:opacity-100"
                                  : "border-transparent opacity-75 hover:opacity-100"
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        ),
                      )}
                    </div>
                  </div>
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup
                title={t(
                  "Bot Shape (Default: Round) & Multi-Color Studio",
                  "Bentuk Bot (Default: Bulat) & Palet Banyak Warna",
                )}
              >
                <div className="space-y-4 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-200">
                        {t("Global Default Shape for New Bots", "Bentuk Default Global untuk Bot Baru")}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {t(
                          "Round stays the system default; switch or customize any agent shape & color below.",
                          "Bulat tetap menjadi default sistem; ubah bentuk atau warna per agen di bawah.",
                        )}
                      </div>
                    </div>
                    {personalSettings.defaultBotShape !== "bulat" && (
                      <button
                        type="button"
                        onClick={() => void onUpdatePersonal({ defaultBotShape: "bulat" })}
                        className="sapbot-active-chip rounded-full border px-3 py-1 text-[11px] font-semibold hover:brightness-110"
                      >
                        {t("Reset Default to Round", "Kembalikan Default ke Bulat")}
                      </button>
                    )}
                  </div>

                  {agents.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 border-y border-slate-800/70 py-2.5">
                      <span className="mr-1 text-[10.5px] font-semibold tracking-wider text-slate-400 uppercase">
                        {t("Configure Agent:", "Atur Agen:")}
                      </span>
                      {agents.map((ag) => {
                        const targetAgent = agents.find((a) => a.id === customBotAgentId) ?? agents[0];
                        const isTarget = targetAgent?.id === ag.id;
                        return (
                          <button
                            key={ag.id}
                            type="button"
                            onClick={() => setCustomBotAgentId(ag.id)}
                            className={`inline-flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                              isTarget
                                ? "sapbot-active-chip"
                                : "sapbot-matte-inset text-slate-300 hover:border-zinc-500"
                            }`}
                          >
                            <BotAvatar
                              accent={ag.accent}
                              shape={ag.avatarShape}
                              color={ag.chatColor}
                              size={20}
                            />
                            <span className="max-w-[110px] truncate">{ag.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {(() => {
                    const targetAgent = agents.find((a) => a.id === customBotAgentId) ?? agents[0] ?? null;
                    const activeShape =
                      targetAgent?.avatarShape ?? personalSettings.defaultBotShape ?? "bulat";
                    const prefersLight =
                      personalSettings.appearanceMode === "light" ||
                      (personalSettings.appearanceMode === "system" &&
                        typeof document !== "undefined" &&
                        document.documentElement.dataset.theme === "light");
                    const activeColor = targetAgent
                      ? (targetAgent.chatColor ?? ACCENT_HEX[targetAgent.accent])
                      : (personalSettings.chatColor ?? (prefersLight ? "#111216" : "#F8FAFC"));
                    return (
                      <BotShapeAndColorPicker
                        language={personalSettings.language}
                        shape={activeShape}
                        color={activeColor}
                        onChangeShape={(nextShape) => {
                          if (targetAgent) {
                            void onUpdateAgent({ id: targetAgent.id, avatarShape: nextShape });
                          } else {
                            void onUpdatePersonal({ defaultBotShape: nextShape });
                          }
                        }}
                        onChangeColor={(hex) => {
                          if (targetAgent) {
                            void onUpdateAgent({ id: targetAgent.id, chatColor: hex });
                          } else {
                            void onUpdatePersonal({ chatColor: hex });
                          }
                        }}
                      />
                    );
                  })()}
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup title={t("Text & Typography", "Teks & Tipografi")}>
                <SettingsSelectRow
                  title={t("Language", "Bahasa")}
                  description={t(
                    "Display language for SapBot menus and interface labels.",
                    "Bahasa tampilan untuk menu dan label antarmuka SapBot.",
                  )}
                  value={personalSettings.language === "id" ? "id" : "en"}
                  options={[
                    { value: "id", label: "🇮🇩 Bahasa Indonesia" },
                    { value: "en", label: "🇺🇸 English" },
                  ]}
                  onChange={(val) => void onUpdatePersonal({ language: val as PersonalSettings["language"] })}
                />
                <SettingsSelectRow
                  title={t("Interface size (Zoom)", "Ukuran antarmuka (Zoom)")}
                  description={t(
                    "Scale the entire SapBot desktop interface.",
                    "Skalakan seluruh antarmuka desktop SapBot.",
                  )}
                  value={personalSettings.interfaceSize}
                  options={[
                    { value: "80", label: t("80% (Compact)", "80% (Ringkas)") },
                    { value: "90", label: "90%" },
                    { value: "100", label: t("100% (Default)", "100% (Bawaan)") },
                    { value: "110", label: "110%" },
                    { value: "120", label: t("120% (Large)", "120% (Besar)") },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({
                      interfaceSize: val as PersonalSettings["interfaceSize"],
                    })
                  }
                />
                <SettingsSelectRow
                  title={t("Interface font", "Font antarmuka")}
                  description={t(
                    "Primary typeface for conversations and navigation.",
                    "Jenis huruf utama untuk percakapan dan navigasi.",
                  )}
                  value={personalSettings.interfaceFont}
                  options={[
                    { value: "Inter", label: "Inter" },
                    { value: "System UI", label: "System UI (-apple-system)" },
                    { value: "SF Pro Display", label: "SF Pro Display" },
                    { value: "Plus Jakarta Sans", label: "Plus Jakarta Sans" },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({
                      interfaceFont: val as PersonalSettings["interfaceFont"],
                    })
                  }
                />
                <SettingsSelectRow
                  title={t("Code font", "Font kode")}
                  description={t(
                    "Monospace typeface for code blocks, terminal output, and tool diffs.",
                    "Jenis huruf monospace untuk blok kode, keluaran terminal, dan diff alat.",
                  )}
                  value={personalSettings.codeFont}
                  options={[
                    { value: "JetBrains Mono", label: "JetBrains Mono" },
                    { value: "SF Mono", label: "SF Mono" },
                    { value: "Fira Code", label: "Fira Code" },
                    { value: "Menlo", label: "Menlo" },
                  ]}
                  onChange={(val) => void onUpdatePersonal({ codeFont: val as PersonalSettings["codeFont"] })}
                />
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "personal" && personalTab === "notifications" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t("What you hear · All devices", "Yang Anda dengar · Semua perangkat")}
              >
                <SettingsSelectRow
                  title={t(
                    `${serverSettings.computerName} default level`,
                    `Level bawaan ${serverSettings.computerName}`,
                  )}
                  description={t(
                    "Default notification policy for all agents on this computer.",
                    "Kebijakan notifikasi bawaan untuk semua agen di komputer ini.",
                  )}
                  value={personalSettings.serverNotificationLevel}
                  options={[
                    {
                      value: "all",
                      label: t("All messages & finished turns", "Semua pesan & giliran selesai"),
                    },
                    {
                      value: "mentions",
                      label: t("Mentions & replies only", "Hanya penyebutan & balasan"),
                    },
                    { value: "muted", label: t("Nothing (Muted)", "Senyap (Dibisukan)") },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({
                      serverNotificationLevel: val as PersonalSettings["serverNotificationLevel"],
                    })
                  }
                />
                <SettingsSwitchRow
                  title={t(`Mute ${serverSettings.computerName}`, `Bisukan ${serverSettings.computerName}`)}
                  description={t(
                    "Temporarily silence all notifications from this computer.",
                    "Matikan suara semua notifikasi dari komputer ini untuk sementara.",
                  )}
                  checked={personalSettings.serverMuted}
                  onChange={(checked) => void onUpdatePersonal({ serverMuted: checked })}
                />
                <div className="border-t border-slate-800/70 p-4">
                  <div className="mb-2 text-xs font-semibold text-slate-200">
                    {t("Per-Agent Overrides", "Pengaturan Khusus Per Agen")}
                  </div>
                  <div className="space-y-2">
                    {agents.map((agent) => (
                      <div
                        key={agent.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/50 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-slate-200">{agent.name}</div>
                          <div className="truncate text-[10px] text-slate-400">
                            {agent.role || agent.providerId}
                          </div>
                        </div>
                        <select
                          aria-label={t(
                            `Notification level for ${agent.name}`,
                            `Level notifikasi untuk ${agent.name}`,
                          )}
                          value={agent.notificationLevel}
                          onChange={(e) =>
                            void onUpdateAgent({
                              id: agent.id,
                              notificationLevel: e.target.value as Agent["notificationLevel"],
                            })
                          }
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                        >
                          <option value="default">
                            {t(
                              `Follow computer (${personalSettings.serverNotificationLevel})`,
                              `Ikuti komputer (${personalSettings.serverNotificationLevel})`,
                            )}
                          </option>
                          <option value="all">{t("All messages", "Semua pesan")}</option>
                          <option value="mentions">{t("Mentions only", "Hanya penyebutan")}</option>
                          <option value="muted">{t("Muted", "Dibisukan")}</option>
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup
                title={t("This Computer · Alerts & Sounds", "Komputer Ini · Peringatan & Suara")}
              >
                <SettingsSwitchRow
                  title={t("Desktop notifications", "Notifikasi desktop")}
                  description={t(
                    "Show native macOS banner alerts when an agent completes a turn or asks a question.",
                    "Tampilkan spanduk peringatan bawaan macOS saat agen menyelesaikan giliran atau bertanya.",
                  )}
                  checked={personalSettings.desktopNotifications}
                  onChange={(checked) => void onUpdatePersonal({ desktopNotifications: checked })}
                />
                <SettingsSwitchRow
                  title={t("Show message preview", "Tampilkan pratinjau pesan")}
                  description={t(
                    "Include the beginning of the agent's reply inside the notification banner.",
                    "Sertakan awal balasan agen di dalam spanduk notifikasi.",
                  )}
                  checked={personalSettings.notificationPreview}
                  onChange={(checked) => void onUpdatePersonal({ notificationPreview: checked })}
                />
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      {t("Test desktop notification", "Uji notifikasi desktop")}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t(
                        "Send a sample notification right now to verify macOS permissions.",
                        "Kirim notifikasi contoh sekarang untuk memverifikasi izin macOS.",
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (personalSettings.serverMuted) {
                        notify(
                          t(
                            "Notifications are muted for this computer.",
                            "Notifikasi dibisukan untuk komputer ini.",
                          ),
                        );
                        return;
                      }
                      if (!personalSettings.desktopNotifications) {
                        notify(
                          t(
                            "Desktop notifications are currently turned off.",
                            "Notifikasi desktop sedang dinonaktifkan.",
                          ),
                        );
                        return;
                      }
                      const title = t("SapBot Notification Test", "Uji Notifikasi SapBot");
                      const body = t(
                        "Agents on This Computer are ready to notify you.",
                        "Agen di Komputer Ini siap memberi tahu Anda.",
                      );
                      void window.sapbot
                        .testDesktopNotification(title, body)
                        .then((res) => {
                          if (res.ok) {
                            playTaskCompletionSound(personalSettings.taskSound);
                            notify(t("Test notification dispatched!", "Notifikasi uji dikirim!"));
                          } else {
                            notify(
                              res.error ||
                                t(
                                  "Desktop notifications are unavailable in this runtime.",
                                  "Notifikasi desktop tidak tersedia di runtime ini.",
                                ),
                            );
                          }
                        })
                        .catch(() => {
                          if (!("Notification" in window)) {
                            notify(
                              t(
                                "Desktop notifications are unavailable in this runtime.",
                                "Notifikasi desktop tidak tersedia di runtime ini.",
                              ),
                            );
                            return;
                          }
                          if (Notification.permission === "granted") {
                            new Notification(title, { body });
                            playTaskCompletionSound(personalSettings.taskSound);
                            notify(t("Test notification dispatched!", "Notifikasi uji dikirim!"));
                          } else if (Notification.permission === "default") {
                            void Notification.requestPermission().then((perm) => {
                              if (perm === "granted") {
                                new Notification(title, { body });
                                playTaskCompletionSound(personalSettings.taskSound);
                                notify(t("Test notification dispatched!", "Notifikasi uji dikirim!"));
                              } else {
                                notify(
                                  t(
                                    "Notification permission was denied. Enable it in macOS System Settings.",
                                    "Izin notifikasi ditolak. Aktifkan di Pengaturan Sistem macOS.",
                                  ),
                                );
                              }
                            });
                          } else {
                            notify(
                              t(
                                "Notifications are blocked. Enable SapBot in macOS System Settings → Notifications.",
                                "Notifikasi diblokir. Aktifkan SapBot di Pengaturan Sistem macOS → Notifikasi.",
                              ),
                            );
                          }
                        });
                    }}
                    className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    {t("Send test notification", "Kirim notifikasi uji")}
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      {t("Task completion sound", "Suara penyelesaian tugas")}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t(
                        "Play a subtle audio cue when an agent finishes a background task.",
                        "Putar isyarat suara halus saat agen menyelesaikan tugas latar belakang.",
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={t("Task completion sound", "Suara penyelesaian tugas")}
                      value={personalSettings.taskSound}
                      onChange={(e) => {
                        const next = e.target.value as PersonalSettings["taskSound"];
                        playTaskCompletionSound(next);
                        void onUpdatePersonal({ taskSound: next });
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="off">{t("Off", "Mati")}</option>
                      <option value="classic">{t("Classic Tone", "Nada Klasik")}</option>
                      <option value="default">{t("Cuelume Default", "Bawaan Cuelume")}</option>
                      <option value="mech">{t("Mechanical Key", "Tombol Mekanis")}</option>
                      <option value="bubble">{t("Soft Bubble", "Gelembung Halus")}</option>
                      <option value="press">{t("Tactile Press", "Tekan Taktil")}</option>
                    </select>
                    <button
                      type="button"
                      aria-label={t("Preview task completion sound", "Pratinjau suara penyelesaian tugas")}
                      onClick={() => playTaskCompletionSound(personalSettings.taskSound)}
                      className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800"
                      title={t("Preview sound", "Pratinjau suara")}
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <SettingsSwitchRow
                  title={t("Interface sound feedback", "Umpan balik suara antarmuka")}
                  description={t(
                    "Play subtle tactile sounds when sending messages or toggling controls.",
                    "Putar suara taktil halus saat mengirim pesan atau menekan tombol kontrol.",
                  )}
                  checked={personalSettings.soundFeedback}
                  onChange={(checked) => {
                    if (checked) {
                      playUiInteractionSound(true, personalSettings.soundTheme);
                    }
                    void onUpdatePersonal({ soundFeedback: checked });
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      {t("Interface sound theme", "Tema suara antarmuka")}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t(
                        "Audio style used for tactile clicks and message send feedback.",
                        "Gaya audio untuk klik taktil dan umpan balik pengiriman pesan.",
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={t("Interface sound theme", "Tema suara antarmuka")}
                      value={personalSettings.soundTheme}
                      onChange={(e) => {
                        const next = e.target.value as PersonalSettings["soundTheme"];
                        playUiInteractionSound(true, next);
                        void onUpdatePersonal({ soundTheme: next });
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="default">{t("Cuelume Default", "Bawaan Cuelume")}</option>
                      <option value="mech">{t("Mechanical Key", "Tombol Mekanis")}</option>
                      <option value="bubble">{t("Soft Bubble", "Gelembung Halus")}</option>
                      <option value="press">{t("Tactile Press", "Tekan Taktil")}</option>
                    </select>
                    <button
                      type="button"
                      aria-label={t("Preview interface sound theme", "Pratinjau tema suara antarmuka")}
                      onClick={() => playUiInteractionSound(true, personalSettings.soundTheme)}
                      className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800"
                      title={t("Preview sound theme", "Pratinjau tema suara")}
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "personal" && personalTab === "voice"
            ? (() => {
                const coordinatorAgent =
                  (personalSettings.voiceCoordinatorAgentId
                    ? agents.find((ag) => ag.id === personalSettings.voiceCoordinatorAgentId)
                    : null) ??
                  agents[0] ??
                  null;
                const coordinatorProviderId =
                  coordinatorAgent?.providerId ?? serverSettings.defaultProviderId;
                const coordinatorProvider = providers.find((p) => p.id === coordinatorProviderId);
                const coordinatorProviderName = coordinatorProvider?.displayName ?? coordinatorProviderId;
                const effectiveVoiceProviderId =
                  personalSettings.voiceOverrideProviderId || coordinatorProviderId;
                const activeVoiceProvider = providers.find((p) => p.id === effectiveVoiceProviderId);
                const effectiveVoiceModels = getProviderModels(
                  effectiveVoiceProviderId,
                  activeVoiceProvider?.models,
                  activeVoiceProvider?.modelLabels,
                );
                const defaultEffectiveModelId =
                  (!personalSettings.voiceOverrideProviderId ? coordinatorAgent?.model : null) ||
                  activeVoiceProvider?.defaultModel ||
                  effectiveVoiceModels[0]?.id ||
                  "";
                const sortedVoiceProviders = [...providers].sort(
                  (a, b) => Number(b.available) - Number(a.available),
                );

                type CloudVoiceVendor = "groq" | "elevenlabs" | "gemini" | "openai";
                const cloudVendorMeta: Record<
                  CloudVoiceVendor,
                  {
                    name: string;
                    vaultLabel: string;
                    domain: string;
                    placeholder: string;
                    portalUrl: string;
                    syncProviderCredential?: boolean;
                  }
                > = {
                  groq: {
                    name: "Groq Cloud",
                    vaultLabel: "Groq Voice API Key",
                    domain: "groq.com",
                    placeholder: "gsk_...",
                    portalUrl: "https://console.groq.com/keys",
                  },
                  elevenlabs: {
                    name: "ElevenLabs",
                    vaultLabel: "ElevenLabs Voice API Key",
                    domain: "elevenlabs.io",
                    placeholder: "sk_...",
                    portalUrl: "https://elevenlabs.io/app/settings/api-keys",
                  },
                  gemini: {
                    name: "Google Gemini",
                    vaultLabel: "Gemini Voice API Key",
                    domain: "aistudio.google.com",
                    placeholder: "AIzaSy...",
                    portalUrl: "https://aistudio.google.com/apikey",
                    syncProviderCredential: true,
                  },
                  openai: {
                    name: "OpenAI",
                    vaultLabel: "OpenAI Voice API Key",
                    domain: "openai.com",
                    placeholder: "sk-...",
                    portalUrl: "https://platform.openai.com/api-keys",
                    syncProviderCredential: true,
                  },
                };

                const isCloudVendorConfigured = (vendor: CloudVoiceVendor): boolean => {
                  const hasVault = vaultItems.some(
                    (item) =>
                      item.itemType === "api-key" &&
                      item.hasSecret &&
                      (item.label.toLowerCase().includes(vendor) ||
                        item.domain.toLowerCase().includes(vendor)),
                  );
                  if (hasVault) return true;
                  if (vendor === "openai" || vendor === "gemini") {
                    const hasCred = credentials.some((c) => c.providerId === vendor && c.hasApiKey);
                    const hasProv = providers.some((p) => p.id === vendor && p.configured);
                    return hasCred || hasProv;
                  }
                  return false;
                };

                const handleSaveCloudVoiceKey = async (
                  vendor: CloudVoiceVendor,
                  rawKey: string,
                  clearDraft: () => void,
                ) => {
                  const trimmed = rawKey.trim();
                  if (!trimmed) {
                    notify(
                      t(
                        "Please enter a valid API key first.",
                        "Masukkan Kunci API yang valid terlebih dahulu.",
                      ),
                    );
                    return;
                  }
                  const meta = cloudVendorMeta[vendor];
                  setSavingVoiceKey(true);
                  try {
                    const existingVault = vaultItems.find(
                      (item) =>
                        item.itemType === "api-key" &&
                        (item.label.toLowerCase().includes(vendor) ||
                          item.domain.toLowerCase().includes(vendor)),
                    );
                    if (existingVault) {
                      await window.sapbot.updateVaultItem({
                        id: existingVault.id,
                        secret: trimmed,
                        itemType: "api-key",
                      });
                    } else {
                      await window.sapbot.createVaultItem({
                        label: meta.vaultLabel,
                        itemType: "api-key",
                        domain: meta.domain,
                        username: "",
                        secret: trimmed,
                        notes: `Configured from Voice & Speech Settings (${meta.name})`,
                      });
                    }
                    if (meta.syncProviderCredential && syncVoiceKeyToProvider) {
                      await onSaveCredential({
                        providerId: vendor,
                        apiKey: trimmed,
                      });
                    }
                    await onRefreshAutomationData();
                    clearDraft();
                    setSyncVoiceKeyToProvider(false);
                    notify(
                      t(
                        `${meta.name} API key saved and ready for voice!`,
                        `Kunci API ${meta.name} berhasil disimpan dan siap digunakan untuk suara!`,
                      ),
                    );
                  } catch (err) {
                    notify(
                      err instanceof Error
                        ? err.message
                        : t("Failed to save API key.", "Gagal menyimpan Kunci API."),
                    );
                  } finally {
                    setSavingVoiceKey(false);
                  }
                };

                const sttCloudVendor: CloudVoiceVendor | null =
                  personalSettings.dictationModel === "groq-whisper-large-v3-turbo"
                    ? "groq"
                    : personalSettings.dictationModel === "elevenlabs-scribe"
                      ? "elevenlabs"
                      : personalSettings.dictationModel === "gemini-audio"
                        ? "gemini"
                        : personalSettings.dictationModel === "openai-whisper"
                          ? "openai"
                          : null;

                return (
                  <div className="space-y-6">
                    <SettingsCardGroup
                      title={t(
                        '"Hai Sap" Voice Assistant & AI Thinker',
                        'Asisten Suara "Hai Sap" & Pemikir AI',
                      )}
                    >
                      <SettingsSwitchRow
                        title={t(
                          'Enable "Hai Sap" Voice Spotlight Assistant',
                          'Aktifkan Asisten Voice Spotlight "Hai Sap"',
                        )}
                        description={t(
                          "Summon a floating macOS Voice HUD with a global shortcut or wake word to coordinate agents, delegate tasks, and call MCP tools.",
                          "Munculkan HUD Suara melayang di macOS dengan pintasan global atau panggilan suara untuk mengoordinasikan agen, mendelegasikan tugas, dan memanggil MCP.",
                        )}
                        checked={personalSettings.voiceAssistantEnabled !== false}
                        onChange={(checked) => void onUpdatePersonal({ voiceAssistantEnabled: checked })}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                        <div>
                          <div className="text-xs font-semibold text-slate-200">
                            {t("Global Voice Spotlight Shortcut", "Pintasan Global Voice Spotlight")}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {t(
                              "Press this shortcut anywhere on macOS to toggle the floating Hai Sap Voice HUD.",
                              "Tekan pintasan ini dari aplikasi mana pun di macOS untuk membuka/menutup HUD Suara Hai Sap.",
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={t("Global Voice Shortcut", "Pintasan Suara Global")}
                            value={personalSettings.voiceShortcut || "Alt+Space"}
                            onChange={(e) => void onUpdatePersonal({ voiceShortcut: e.target.value })}
                            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                          >
                            <option value="Alt+Space">Option + Space (Alt+Space)</option>
                            <option value="CommandOrControl+Shift+Space">⌘ + Shift + Space</option>
                            <option value="CommandOrControl+Alt+Space">⌘ + Option + Space</option>
                            <option value="Control+Space">Control + Space</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              void window.sapbot.voiceHudShow("ui");
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/35 bg-[#030408] px-3.5 py-1.5 text-xs font-semibold text-cyan-200 transition hover:border-cyan-400/70 hover:text-white"
                          >
                            <Mic className="h-3.5 w-3.5" />
                            <span>{t("Open Voice HUD", "Buka HUD Suara")}</span>
                          </button>
                        </div>
                      </div>
                      <SettingsVoiceMicTestCard isId={t("en", "id") === "id"} />
                      <SettingsVoiceHealthCard
                        isId={t("en", "id") === "id"}
                        isRemote={isRemote}
                        platform={appInfo?.platform}
                        wakeEnabled={Boolean(personalSettings.voiceWakeWordEnabled)}
                        voiceEnabled={personalSettings.voiceAssistantEnabled !== false}
                        onStatusChange={setVoiceHealthStatus}
                      />
                      <SettingsSwitchRow
                        title={t(
                          'Hands-Free Wake Word ("Hai Sap" / "Hey Sap")',
                          'Mode Panggilan Hands-Free ("Hai Sap" / "Hey Sap")',
                        )}
                        description={t(
                          'Uses local Web Audio RMS Voice Activity Detection (VAD) so silent room audio is never sent to STT APIs. Say "Hai Sap" or "Hey Sap" to summon the HUD hands-free.',
                          'Menggunakan deteksi aktivitas suara (VAD) lokal sehingga suara hening tidak dikirim ke API STT. Ucapkan "Hai Sap" atau "Hey Sap" untuk memanggil HUD tanpa menekan tombol.',
                        )}
                        checked={Boolean(personalSettings.voiceWakeWordEnabled)}
                        onChange={(checked) => void onUpdatePersonal({ voiceWakeWordEnabled: checked })}
                      />
                      {(() => {
                        const defaultWakePhrases = ["hai sap", "hey sap", "halo sap", "hi sap"];
                        const currentPhrases =
                          personalSettings.voiceWakePhrases && personalSettings.voiceWakePhrases.length > 0
                            ? personalSettings.voiceWakePhrases
                            : defaultWakePhrases;
                        const handleAddPhrase = () => {
                          const normalized = voiceWakePhraseDraft.trim().toLowerCase().slice(0, 60);
                          if (!normalized) return;
                          if (currentPhrases.some((p) => p.toLowerCase() === normalized)) {
                            setVoiceWakePhraseDraft("");
                            return;
                          }
                          void onUpdatePersonal({
                            voiceWakePhrases: [...currentPhrases, normalized],
                          });
                          setVoiceWakePhraseDraft("");
                        };
                        return (
                          <div className="space-y-2.5 border-t border-slate-800/70 p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-semibold text-slate-200">
                                  {t("Custom Wake Phrases", "Frasa Panggilan Kustom (Wake Phrases)")}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {t(
                                    "Customize words that summon the Hai Sap HUD when Standby is active.",
                                    "Sesuaikan kata panggilan yang membangunkan HUD Hai Sap saat mode Standby aktif.",
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdatePersonal({ voiceWakePhrases: defaultWakePhrases })
                                }
                                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-500 hover:text-white"
                              >
                                {t("Reset Defaults", "Reset Bawaan")}
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {currentPhrases.map((phrase) => (
                                <span
                                  key={phrase}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-200"
                                >
                                  <span>{phrase}</span>
                                  {currentPhrases.length > 1 ? (
                                    <button
                                      type="button"
                                      aria-label={t(`Remove ${phrase}`, `Hapus ${phrase}`)}
                                      onClick={() => {
                                        const next = currentPhrases.filter((p) => p !== phrase);
                                        if (next.length > 0) {
                                          void onUpdatePersonal({ voiceWakePhrases: next });
                                        }
                                      }}
                                      className="text-cyan-300/70 hover:text-white"
                                    >
                                      ×
                                    </button>
                                  ) : null}
                                </span>
                              ))}
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={voiceWakePhraseDraft}
                                onChange={(e) => setVoiceWakePhraseDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    handleAddPhrase();
                                  }
                                }}
                                placeholder={t(
                                  'Add wake phrase (e.g. "oi sap")',
                                  'Tambah frasa (mis. "oi sap")',
                                )}
                                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-400/50 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={!voiceWakePhraseDraft.trim()}
                                onClick={handleAddPhrase}
                                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>{t("Add", "Tambah")}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                      <SettingsSelectRow
                        title={t("Coordinator Agent", "Agen Koordinator")}
                        description={t(
                          "Primary agent that receives Hai Sap voice commands and can delegate tasks to specialist agents or read their recent activity.",
                          "Agen utama penerima perintah suara Hai Sap yang dapat mendelegasikan tugas ke agen spesialis lain atau membaca aktivitas terbaru mereka.",
                        )}
                        value={personalSettings.voiceCoordinatorAgentId ?? ""}
                        options={[
                          {
                            value: "",
                            label: t(
                              `Default First Agent (${agents[0]?.name ?? "SapBot Assistant"})`,
                              `Agen Utama Default (${agents[0]?.name ?? "SapBot Assistant"})`,
                            ),
                          },
                          ...agents.map((ag) => ({
                            value: ag.id,
                            label: `${ag.name} (${ag.role})`,
                          })),
                        ]}
                        onChange={(val) =>
                          void onUpdatePersonal({
                            voiceCoordinatorAgentId: val ? val : null,
                          })
                        }
                      />
                      <SettingsSelectRow
                        title={t("AI Thinker Provider Override", "Override Penyedia AI Pemikir")}
                        description={t(
                          "Optionally override the AI provider used specifically when answering Hai Sap voice turns.",
                          "Opsional: gunakan penyedia AI khusus saat memproses dan menjawab perintah suara Hai Sap.",
                        )}
                        value={personalSettings.voiceOverrideProviderId ?? ""}
                        options={[
                          {
                            value: "",
                            label: t(
                              `Use Coordinator Agent's Default Provider (${coordinatorProviderName})`,
                              `Gunakan Penyedia Bawaan Agen Koordinator (${coordinatorProviderName})`,
                            ),
                          },
                          ...sortedVoiceProviders.map((p) => ({
                            value: p.id,
                            label: `${p.available ? "🟢 " : ""}${p.displayName}${
                              p.available
                                ? t(" (Connected)", " (Terhubung)")
                                : t(" (Not configured)", " (Belum dikonfigurasi)")
                            }`,
                          })),
                        ]}
                        onChange={(val) =>
                          void onUpdatePersonal({
                            voiceOverrideProviderId: val
                              ? (val as PersonalSettings["voiceOverrideProviderId"])
                              : null,
                            voiceOverrideModel: null,
                          })
                        }
                      />
                      <SettingsSelectRow
                        title={t("AI Thinker Model Override", "Override Model AI Pemikir")}
                        description={t(
                          `Select an official model from ${activeVoiceProvider?.displayName ?? effectiveVoiceProviderId} for Hai Sap voice turns, or follow the default model.`,
                          `Pilih model resmi dari ${activeVoiceProvider?.displayName ?? effectiveVoiceProviderId} untuk giliran suara Hai Sap, atau ikuti model bawaan.`,
                        )}
                        value={personalSettings.voiceOverrideModel ?? ""}
                        options={[
                          {
                            value: "",
                            label: t(
                              `Use Default Model (${
                                defaultEffectiveModelId
                                  ? formatModelDisplayName(
                                      effectiveVoiceProviderId,
                                      defaultEffectiveModelId,
                                      activeVoiceProvider?.models,
                                      activeVoiceProvider?.modelLabels,
                                    )
                                  : "Auto"
                              })`,
                              `Gunakan Model Bawaan (${
                                defaultEffectiveModelId
                                  ? formatModelDisplayName(
                                      effectiveVoiceProviderId,
                                      defaultEffectiveModelId,
                                      activeVoiceProvider?.models,
                                      activeVoiceProvider?.modelLabels,
                                    )
                                  : "Otomatis"
                              })`,
                            ),
                          },
                          ...effectiveVoiceModels.map((m) => ({
                            value: m.id,
                            label: m.name,
                          })),
                          ...(personalSettings.voiceOverrideModel &&
                          !effectiveVoiceModels.some((m) => m.id === personalSettings.voiceOverrideModel)
                            ? [
                                {
                                  value: personalSettings.voiceOverrideModel,
                                  label: personalSettings.voiceOverrideModel,
                                },
                              ]
                            : []),
                        ]}
                        onChange={(val) =>
                          void onUpdatePersonal({
                            voiceOverrideModel: val ? val : null,
                          })
                        }
                      />
                      <SettingsSelectRow
                        title={t("Voice Reasoning Depth", "Kedalaman Penalaran Suara (Reasoning Effort)")}
                        description={t(
                          "Choose fast response or deeper multi-step thinking when Hai Sap answers complex requests.",
                          "Pilih respons cepat atau pemikiran mendalam bertahap saat Hai Sap menjawab permintaan kompleks.",
                        )}
                        value={personalSettings.voiceOverrideReasoningEffort ?? ""}
                        options={[
                          {
                            value: "",
                            label: t("Follow Coordinator Agent Default", "Ikuti Bawaan Agen Koordinator"),
                          },
                          {
                            value: "low",
                            label: t("Low (Fastest voice latency)", "Rendah (Respons suara tercepat)"),
                          },
                          { value: "medium", label: t("Medium (Balanced)", "Sedang (Seimbang)") },
                          {
                            value: "high",
                            label: t("High (Deep thinking)", "Tinggi (Berpikir mendalam)"),
                          },
                          {
                            value: "xhigh",
                            label: t("Max / X-High (Complex research)", "Maksimal / X-High (Riset kompleks)"),
                          },
                        ]}
                        onChange={(val) =>
                          void onUpdatePersonal({
                            voiceOverrideReasoningEffort: val
                              ? (val as PersonalSettings["voiceOverrideReasoningEffort"])
                              : null,
                          })
                        }
                      />
                      <SettingsSwitchRow
                        title={t(
                          "Auto-speak Voice HUD replies (<spoken> summary)",
                          "Otomatis bacakan jawaban di HUD Suara (ringkasan <spoken>)",
                        )}
                        description={t(
                          "Speak the concise natural summary aloud while displaying the full Markdown answer in the HUD.",
                          "Ucapkan ringkasan lisan yang natural sambil menampilkan jawaban Markdown lengkap di layar HUD.",
                        )}
                        checked={personalSettings.voiceAutoSpeak !== false}
                        onChange={(checked) => void onUpdatePersonal({ voiceAutoSpeak: checked })}
                      />
                    </SettingsCardGroup>

                    <SettingsCardGroup title={t("Dictation (Speech-to-Text)", "Dikte (Ucapan-ke-Teks)")}>
                      <SettingsSelectRow
                        title={t("Dictation model", "Model dikte")}
                        description={t(
                          `Choose high-accuracy local Whisper (100% free & offline on your ${hostLabelEn}) or a cloud speech-to-text API.`,
                          `Pilih Whisper lokal berakurasi tinggi (100% gratis & berjalan langsung di ${hostLabelId} Anda) atau API transkripsi cloud.`,
                        )}
                        value={personalSettings.dictationModel}
                        options={[
                          {
                            value: "whisper-turbo",
                            label: t(
                              "Whisper Large-v3-Turbo Local (Recommended · Free & High Accuracy ID/EN)",
                              "Whisper Large-v3-Turbo Lokal (Disarankan · Gratis & Akurat ID/EN)",
                            ),
                          },
                          {
                            value: "whisper-small-local",
                            label: t(
                              "Whisper Small Local (Lightweight & Fast · Free ID/EN)",
                              "Whisper Small Lokal (Ringan & Cepat · Gratis ID/EN)",
                            ),
                          },
                          {
                            value: "groq-whisper-large-v3-turbo",
                            label: t(
                              "Groq Whisper Large v3 Turbo (Cloud · Ultra-Fast)",
                              "Groq Whisper Large v3 Turbo (Cloud · Super Cepat)",
                            ),
                          },
                          {
                            value: "gemini-audio",
                            label: t(
                              "Google Gemini 2.5 Flash Audio (Cloud · Smart Mixed ID/EN)",
                              "Google Gemini 2.5 Flash Audio (Cloud · Pintar Bahasa Campuran)",
                            ),
                          },
                          {
                            value: "openai-whisper",
                            label: "OpenAI Whisper-1 (Cloud)",
                          },
                          {
                            value: "elevenlabs-scribe",
                            label: "ElevenLabs Scribe v1 (Cloud)",
                          },
                        ]}
                        onChange={(val) =>
                          void onUpdatePersonal({
                            dictationModel: val as PersonalSettings["dictationModel"],
                          })
                        }
                      />
                      {sttCloudVendor === null ? (
                        voiceHealthStatus &&
                        !(voiceHealthStatus.whisperServerReady || voiceHealthStatus.whisperCliAvailable) ? (
                          <div className="border-t border-slate-800/70 bg-amber-950/25 px-4 py-3">
                            <div className="flex items-start gap-2 text-xs font-medium text-amber-200">
                              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                              <span>
                                {t(
                                  `Local Whisper engine is not installed or ready on this ${hostLabelEn} yet. Install whisper-cli / GGML model into ~/.sapbot/models/whisper/ or pick a cloud dictation model above.`,
                                  `Mesin Whisper lokal belum terpasang atau belum siap di ${hostLabelId} ini. Pasang whisper-cli / model GGML ke ~/.sapbot/models/whisper/ atau pilih model dikte cloud di atas.`,
                                )}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="border-t border-slate-800/70 bg-emerald-950/20 px-4 py-3">
                            <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
                              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                              <span>
                                {t(
                                  `100% Local & Free on your ${hostLabelEn} — No cloud API key setup required (~/.sapbot/models/whisper/).`,
                                  `100% Lokal & Gratis di ${hostLabelId} Anda — Tidak memerlukan setup Kunci API Cloud (~/.sapbot/models/whisper/).`,
                                )}
                              </span>
                            </div>
                          </div>
                        )
                      ) : (
                        (() => {
                          const meta = cloudVendorMeta[sttCloudVendor];
                          const configured = isCloudVendorConfigured(sttCloudVendor);
                          return (
                            <div className="space-y-3 border-t border-slate-800/70 bg-slate-950/50 p-4">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <KeyRound className="h-4 w-4 text-sky-400" />
                                  <span className="text-xs font-semibold text-slate-200">
                                    {t(
                                      `${meta.name} Cloud Dictation Setup`,
                                      `Pengaturan Kunci API Dikte Cloud (${meta.name})`,
                                    )}
                                  </span>
                                </div>
                                {configured ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                                    <ShieldCheck className="h-3.5 w-3.5" />
                                    {t("Ready (API Key Configured)", "Siap Digunakan (Kunci API Terpasang)")}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                                    <ShieldAlert className="h-3.5 w-3.5" />
                                    {t(
                                      "No API Key Yet — Auto-Fallback to Local Whisper",
                                      "Belum Ada Kunci API — Otomatis Fallback ke Whisper Lokal",
                                    )}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-400">
                                {configured
                                  ? t(
                                      `Your ${meta.name} API key is saved in Vault. Enter a new key below anytime if you want to update it.`,
                                      `Kunci API ${meta.name} Anda sudah tersimpan aman di Brankas. Masukkan kunci baru di bawah jika ingin memperbaruinya.`,
                                    )
                                  : t(
                                      `Paste your ${meta.name} API key directly here. Until configured, SapBot automatically falls back to local Whisper on your ${hostLabelEn} so dictation never fails.`,
                                      `Tempel Kunci API ${meta.name} Anda langsung di sini. Sebelum diatur, SapBot otomatis memakai Whisper Lokal di ${hostLabelId} Anda agar dikte tetap berjalan lancar.`,
                                    )}
                              </p>
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="password"
                                  aria-label={t(`${meta.name} API Key`, `Kunci API ${meta.name}`)}
                                  value={voiceSttKeyDraft}
                                  onChange={(e) => setVoiceSttKeyDraft(e.target.value)}
                                  placeholder={
                                    configured
                                      ? t(
                                          `Update ${meta.name} API key (${meta.placeholder})`,
                                          `Perbarui Kunci API ${meta.name} (${meta.placeholder})`,
                                        )
                                      : t(
                                          `Enter ${meta.name} API key (${meta.placeholder})`,
                                          `Masukkan Kunci API ${meta.name} (${meta.placeholder})`,
                                        )
                                  }
                                  className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-200"
                                />
                                <button
                                  type="button"
                                  disabled={savingVoiceKey || !voiceSttKeyDraft.trim()}
                                  onClick={() =>
                                    void handleSaveCloudVoiceKey(sttCloudVendor, voiceSttKeyDraft, () =>
                                      setVoiceSttKeyDraft(""),
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                                >
                                  <span>
                                    {savingVoiceKey
                                      ? t("Saving...", "Menyimpan...")
                                      : t("Save API Key", "Simpan Kunci API")}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void window.sapbot.openExternalUrl(meta.portalUrl)}
                                  className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  <span>{t("Get API Key", "Dapatkan Kunci API")}</span>
                                </button>
                              </div>
                              {meta.syncProviderCredential ? (
                                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                                  <input
                                    type="checkbox"
                                    checked={syncVoiceKeyToProvider}
                                    onChange={(e) => setSyncVoiceKeyToProvider(e.target.checked)}
                                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-950 accent-emerald-500"
                                  />
                                  <span>
                                    {t(
                                      `Also update my main ${meta.name} LLM provider credential with this key`,
                                      `Perbarui juga kredensial penyedia LLM ${meta.name} utama saya dengan kunci ini`,
                                    )}
                                  </span>
                                </label>
                              ) : null}
                            </div>
                          );
                        })()
                      )}
                      <SettingsSelectRow
                        title={t("Spoken language", "Bahasa lisan")}
                        description={t(
                          "Supports automatic bilingual Indonesian + English + mixed code-switching detection with agent name vocabulary hints.",
                          "Mendukung deteksi otomatis dua bahasa (Indonesia + Inggris + campuran) beserta petunjuk kosakata nama agen.",
                        )}
                        value={
                          personalSettings.spokenLanguage === "id" || personalSettings.spokenLanguage === "en"
                            ? personalSettings.spokenLanguage
                            : "auto"
                        }
                        options={[
                          {
                            value: "auto",
                            label: t(
                              "🌐 Auto Bilingual (Indonesian + English + Mixed)",
                              "🌐 Otomatis 2 Bahasa (Indonesia + Inggris + Campuran)",
                            ),
                          },
                          { value: "id", label: "🇮🇩 Bahasa Indonesia (Fokus Akurasi Indonesia)" },
                          { value: "en", label: "🇺🇸 English (Fokus Bahasa Inggris)" },
                        ]}
                        onChange={(val) => void onUpdatePersonal({ spokenLanguage: val })}
                      />
                    </SettingsCardGroup>

                    <SettingsCardGroup
                      title={t("Spoken Replies (Text-to-Speech)", "Balasan Lisan (Teks-ke-Ucapan)")}
                    >
                      <SettingsSwitchRow
                        title={t("Read agent replies aloud automatically", "Bacakan balasan agen otomatis")}
                        description={t(
                          "Speak completed replies in the active main chat window (off by default so typed chat & dictation stay silent).",
                          "Bacakan balasan di jendela chat aktif (mati secara default agar chat ketik & dikte mic tetap diam).",
                        )}
                        checked={personalSettings.readRepliesAloud}
                        onChange={(checked) => void onUpdatePersonal({ readRepliesAloud: checked })}
                      />
                      <SettingsSwitchRow
                        title={t("Live Voice Two-Way Loop", "Mode Live Voice Dua Arah")}
                        description={t(
                          "Speak replies and re-arm microphone only for Live Voice turns (typed chat stays text-only).",
                          "Bacakan balasan dan aktifkan ulang mikrofon khusus giliran Live Voice (chat ketik tetap teks saja).",
                        )}
                        checked={personalSettings.liveVoiceMode}
                        onChange={(checked) => void onUpdatePersonal({ liveVoiceMode: checked })}
                      />
                      <SettingsSelectRow
                        title={t("Speech synthesis engine", "Mesin sintesis suara")}
                        description={t(
                          "Local macOS system voice (auto-switches Indonesian & English voice) or ElevenLabs multilingual cloud TTS.",
                          "Suara sistem macOS lokal (otomatis memilih suara Indonesia & Inggris) atau TTS cloud multibahasa ElevenLabs.",
                        )}
                        value={personalSettings.speechModel}
                        options={[
                          {
                            value: "supertonic-local",
                            label: t(
                              "macOS System Voice (Damayanti / Samantha · Local & Offline)",
                              "Suara Sistem macOS (Damayanti / Samantha · Lokal & Offline)",
                            ),
                          },
                          {
                            value: "elevenlabs-flash-v2.5",
                            label: "ElevenLabs Flash v2.5 Multilingual (Cloud)",
                          },
                        ]}
                        onChange={(val) =>
                          void onUpdatePersonal({
                            speechModel: val as PersonalSettings["speechModel"],
                          })
                        }
                      />
                      {personalSettings.speechModel === "elevenlabs-flash-v2.5" ? (
                        (() => {
                          const meta = cloudVendorMeta.elevenlabs;
                          const configured = isCloudVendorConfigured("elevenlabs");
                          return (
                            <div className="space-y-3 border-t border-slate-800/70 bg-slate-950/50 p-4">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <KeyRound className="h-4 w-4 text-sky-400" />
                                  <span className="text-xs font-semibold text-slate-200">
                                    {t(
                                      "ElevenLabs Cloud TTS Setup",
                                      "Pengaturan Kunci API Suara Cloud (ElevenLabs)",
                                    )}
                                  </span>
                                </div>
                                {configured ? (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                                    <ShieldCheck className="h-3.5 w-3.5" />
                                    {t(
                                      "Ready (ElevenLabs Key Configured)",
                                      "Siap Digunakan (Kunci API Terpasang)",
                                    )}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                                    <ShieldAlert className="h-3.5 w-3.5" />
                                    {t(
                                      "No API Key Yet — Auto-Fallback to macOS Voice",
                                      "Belum Ada Kunci API — Otomatis Fallback ke Suara Lokal Mac",
                                    )}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-400">
                                {configured
                                  ? t(
                                      "Your ElevenLabs API key is active. Replies will use ElevenLabs Flash v2.5 Multilingual (and automatically fall back to macOS voice if offline).",
                                      "Kunci API ElevenLabs Anda sudah aktif. Balasan suara akan memakai ElevenLabs Flash v2.5 Multilingual (dan otomatis kembali ke suara lokal Mac jika sedang offline).",
                                    )
                                  : t(
                                      "Paste your ElevenLabs API key directly below. Until saved, SapBot automatically speaks using your macOS system voice (Damayanti / Samantha) so voice replies always work.",
                                      "Tempel Kunci API ElevenLabs Anda langsung di bawah ini. Sebelum disimpan, SapBot otomatis membacakan jawaban memakai suara lokal Mac (Damayanti / Samantha) agar suara balik tidak pernah gagal.",
                                    )}
                              </p>
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="password"
                                  aria-label={t("ElevenLabs API Key", "Kunci API ElevenLabs")}
                                  value={voiceTtsKeyDraft}
                                  onChange={(e) => setVoiceTtsKeyDraft(e.target.value)}
                                  placeholder={
                                    configured
                                      ? t(
                                          "Update ElevenLabs API key (sk_...)",
                                          "Perbarui Kunci API ElevenLabs (sk_...)",
                                        )
                                      : t(
                                          "Enter ElevenLabs API key (sk_...)",
                                          "Masukkan Kunci API ElevenLabs (sk_...)",
                                        )
                                  }
                                  className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-200"
                                />
                                <button
                                  type="button"
                                  disabled={savingVoiceKey || !voiceTtsKeyDraft.trim()}
                                  onClick={() =>
                                    void handleSaveCloudVoiceKey("elevenlabs", voiceTtsKeyDraft, () =>
                                      setVoiceTtsKeyDraft(""),
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                                >
                                  <span>
                                    {savingVoiceKey
                                      ? t("Saving...", "Menyimpan...")
                                      : t("Save API Key", "Simpan Kunci API")}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void window.sapbot.openExternalUrl(meta.portalUrl)}
                                  className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  <span>{t("Get API Key", "Dapatkan Kunci API")}</span>
                                </button>
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        <div className="border-t border-slate-800/70 bg-emerald-950/20 px-4 py-3">
                          <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
                            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                            <span>
                              {t(
                                "100% Local macOS Voice — Automatically switches between Indonesian (Damayanti) and English (Samantha) without any API key.",
                                "100% Suara Lokal macOS — Otomatis berganti antara suara Bahasa Indonesia (Damayanti) dan Inggris (Samantha) tanpa memerlukan Kunci API.",
                              )}
                            </span>
                          </div>
                        </div>
                      )}
                      <SettingsSelectRow
                        title={t("Indonesian Voice (Bahasa Indonesia)", "Suara Bahasa Indonesia")}
                        description={t(
                          "Voice used automatically when the spoken reply is detected as Indonesian.",
                          "Suara yang otomatis digunakan ketika balasan lisan terdeteksi berbahasa Indonesia.",
                        )}
                        value={personalSettings.speechVoiceId || "Damayanti"}
                        options={[
                          {
                            value: "Damayanti",
                            label: t(
                              "Damayanti (Indonesian Female · Default)",
                              "Damayanti (Wanita · Bahasa Indonesia · Bawaan)",
                            ),
                          },
                          { value: "Samantha", label: "Samantha" },
                          { value: "Victoria", label: "Victoria" },
                          { value: "Alex", label: "Alex" },
                          { value: "Daniel", label: "Daniel" },
                        ]}
                        onChange={(val) => void onUpdatePersonal({ speechVoiceId: val })}
                      />
                      <SettingsSelectRow
                        title={t("English Voice", "Suara Bahasa Inggris")}
                        description={t(
                          "Voice used automatically when the spoken reply is detected as English.",
                          "Suara yang otomatis digunakan ketika balasan lisan terdeteksi berbahasa Inggris.",
                        )}
                        value={personalSettings.speechVoiceEn || "Samantha"}
                        options={[
                          {
                            value: "Samantha",
                            label: t(
                              "Samantha (English Female 1 · Default)",
                              "Samantha (Wanita · Inggris 1 · Bawaan)",
                            ),
                          },
                          {
                            value: "Victoria",
                            label: t("Victoria (English Female 2)", "Victoria (Wanita · Inggris 2)"),
                          },
                          { value: "Alex", label: t("Alex (English Male 1)", "Alex (Pria · Inggris 1)") },
                          {
                            value: "Daniel",
                            label: t("Daniel (English Male 2)", "Daniel (Pria · Inggris 2)"),
                          },
                          { value: "Damayanti", label: "Damayanti" },
                        ]}
                        onChange={(val) => void onUpdatePersonal({ speechVoiceEn: val })}
                      />
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                        <div>
                          <div className="text-xs font-semibold text-slate-200">
                            {t("Test Bilingual Voice Output", "Uji Keluaran Suara 2 Bahasa")}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {t(
                              "Preview Indonesian and English automatic voice selection.",
                              "Uji pemilihan suara otomatis Bahasa Indonesia dan Bahasa Inggris.",
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              const sampleId =
                                "Halo, saya Hai Sap. Saya siap membantu mengoordinasikan agen dan pekerjaan Anda hari ini.";
                              try {
                                const res = await speakWithSafeFallback(window.sapbot, sampleId, {
                                  language: "id",
                                  speechSpeed: personalSettings.speechSpeed,
                                });
                                if (res.ok) {
                                  notify(
                                    t(
                                      `Playing Indonesian preview (${res.voice ?? "Damayanti"})...`,
                                      `Memutar pratinjau Indonesia (${res.voice ?? "Damayanti"})...`,
                                    ),
                                  );
                                } else {
                                  notify(res.error ?? t("Voice playback failed.", "Gagal memutar suara."));
                                }
                              } catch (err) {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : t("Voice playback failed.", "Gagal memutar suara."),
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>{t("Test ID Voice", "Uji Suara ID")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const sampleEn =
                                "Hello, I am Hai Sap. I am ready to coordinate your agents and workflows today.";
                              try {
                                const res = await speakWithSafeFallback(window.sapbot, sampleEn, {
                                  language: "en",
                                  speechSpeed: personalSettings.speechSpeed,
                                });
                                if (res.ok) {
                                  notify(
                                    t(
                                      `Playing English preview (${res.voice ?? "Samantha"})...`,
                                      `Memutar pratinjau Inggris (${res.voice ?? "Samantha"})...`,
                                    ),
                                  );
                                } else {
                                  notify(res.error ?? t("Voice playback failed.", "Gagal memutar suara."));
                                }
                              } catch (err) {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : t("Voice playback failed.", "Gagal memutar suara."),
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>{t("Test EN Voice", "Uji Suara EN")}</span>
                          </button>
                          <button
                            type="button"
                            title={t("Stop speaking", "Hentikan suara")}
                            onClick={() => {
                              if (typeof window.speechSynthesis !== "undefined") {
                                window.speechSynthesis.cancel();
                              }
                              void window.sapbot.voiceStopSpeaking().catch(() => {});
                              notify(t("Stopped voice playback.", "Pemutaran suara dihentikan."));
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                          >
                            <VolumeX className="h-3.5 w-3.5" />
                            <span>{t("Stop", "Hentikan")}</span>
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                        <div>
                          <div className="text-xs font-semibold text-slate-200">
                            {t("Speech speed", "Kecepatan bicara")} ({personalSettings.speechSpeed.toFixed(2)}
                            x)
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {t(
                              "Adjust playback rate from 0.5x to 2.0x.",
                              "Atur kecepatan pemutaran dari 0.5x hingga 2.0x.",
                            )}
                          </div>
                        </div>
                        <input
                          aria-label={t("Speech speed", "Kecepatan bicara")}
                          type="range"
                          min="0.5"
                          max="2.0"
                          step="0.05"
                          value={personalSettings.speechSpeed}
                          onChange={(e) => void onUpdatePersonal({ speechSpeed: Number(e.target.value) })}
                          className="w-44 accent-emerald-500"
                        />
                      </div>
                    </SettingsCardGroup>
                  </div>
                );
              })()
            : null}

          {mode === "personal" && personalTab === "profile" ? (
            <div className="space-y-6">
              <SettingsCardGroup title={t("Your Local Profile", "Profil Lokal Anda")}>
                <div className="space-y-3 p-4">
                  <div className="sapbot-matte-inset flex items-center gap-3 rounded-xl border p-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-xs font-bold text-emerald-300">
                      {(profileDisplayNameDraft.trim() || "SB")
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((part) => part[0]?.toUpperCase() ?? "")
                        .join("") || "SB"}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-bold text-slate-100">
                          {profileDisplayNameDraft.trim() || "SapBot User"}
                        </span>
                        <span className="truncate font-mono text-[11px] text-slate-400">
                          {profileHandleDraft.trim() || "@user"}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {profileBioDraft.trim() || t("Owner · This Computer", "Pemilik · Komputer Ini")}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 block text-[11px] font-medium text-slate-400">
                        {t("Display Name", "Nama Tampilan")}
                      </div>
                      <input
                        aria-label={t("Display Name", "Nama Tampilan")}
                        type="text"
                        value={profileDisplayNameDraft}
                        onChange={(e) => {
                          const val = e.target.value;
                          setProfileDisplayNameDraft(val);
                          scheduleDebouncedUpdate("profileDisplayName", () => {
                            void onUpdatePersonal({ profileDisplayName: val });
                          });
                        }}
                        onBlur={() =>
                          flushDebouncedUpdate("profileDisplayName", () => {
                            if (profileDisplayNameDraft !== personalSettings.profileDisplayName) {
                              void onUpdatePersonal({ profileDisplayName: profileDisplayNameDraft });
                            }
                          })
                        }
                        className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <div className="mb-1 block text-[11px] font-medium text-slate-400">
                        {t("Handle", "Username / Handle")}
                      </div>
                      <input
                        aria-label={t("Handle", "Username / Handle")}
                        type="text"
                        value={profileHandleDraft}
                        onChange={(e) => {
                          const val = e.target.value;
                          setProfileHandleDraft(val);
                          scheduleDebouncedUpdate("profileHandle", () => {
                            void onUpdatePersonal({ profileHandle: val });
                          });
                        }}
                        onBlur={() =>
                          flushDebouncedUpdate("profileHandle", () => {
                            if (profileHandleDraft !== personalSettings.profileHandle) {
                              void onUpdatePersonal({ profileHandle: profileHandleDraft });
                            }
                          })
                        }
                        className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                      />
                    </div>
                  </div>
                  <div>
                    <div className="mb-1 block text-[11px] font-medium text-slate-400">
                      {t("Role / Bio", "Peran / Bio")}
                    </div>
                    <input
                      aria-label={t("Role / Bio", "Peran / Bio")}
                      type="text"
                      value={profileBioDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setProfileBioDraft(val);
                        scheduleDebouncedUpdate("profileBio", () => {
                          void onUpdatePersonal({ profileBio: val });
                        });
                      }}
                      onBlur={() =>
                        flushDebouncedUpdate("profileBio", () => {
                          if (profileBioDraft !== personalSettings.profileBio) {
                            void onUpdatePersonal({ profileBio: profileBioDraft });
                          }
                        })
                      }
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                    />
                  </div>
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup title={t("Activity Summary Card", "Kartu Ringkasan Aktivitas")}>
                <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                  <div className="sapbot-matte-inset rounded-xl border p-3">
                    <div className="text-[10px] text-slate-400 uppercase">{t("Agents", "Agen")}</div>
                    <div className="mt-1 text-lg font-bold text-emerald-400">{agents.length}</div>
                  </div>
                  <div className="sapbot-matte-inset rounded-xl border p-3">
                    <div className="text-[10px] text-slate-400 uppercase">{t("Channels", "Channel")}</div>
                    <div className="mt-1 text-lg font-bold text-sky-400">{channels.length}</div>
                  </div>
                  <div className="sapbot-matte-inset rounded-xl border p-3">
                    <div className="text-[10px] text-slate-400 uppercase">{t("Workflows", "Alur Kerja")}</div>
                    <div className="mt-1 text-lg font-bold text-violet-400">{workflows.length}</div>
                  </div>
                  <div className="sapbot-matte-inset rounded-xl border p-3">
                    <div className="text-[10px] text-slate-400 uppercase">{t("Routines", "Rutinitas")}</div>
                    <div className="mt-1 text-lg font-bold text-amber-400">{routines.length}</div>
                  </div>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "personal" && personalTab === "mobile-connect" ? (
            <div className="space-y-6">
              {bridgeInfo
                ? (() => {
                    const isRemoteVps =
                      isRemote || bridgeInfo.mode === "vps" || (!bridgeInfo.token && !bridgeInfo.pairingUrl);
                    const vpsServerUrl = bridgeInfo.publicUrl ?? bridgeInfo.lanUrls[0] ?? "";
                    return (
                      <>
                        {bridgeInfo.paused ? (
                          <div className="rounded-2xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200">
                            {t(
                              "Mobile Bridge is currently PAUSED. All paired phones are disconnected and blocked until you resume access below.",
                              "Bridge Seluler sedang DIJEDA. Semua ponsel tertaut diputus dan diblokir sampai Anda melanjutkan akses di bawah.",
                            )}
                          </div>
                        ) : null}

                        {isRemoteVps ? (
                          <SettingsCardGroup
                            title={t("Connect iPhone to This VPS", "Hubungkan iPhone ke VPS Ini")}
                          >
                            <div className="space-y-3 p-5">
                              <p className="text-xs leading-relaxed text-slate-300">
                                {t(
                                  "This VPS uses Owner Username & Password authentication instead of temporary LAN QR pairing. Open SapBot Mobile on your iPhone, choose Login VPS, and enter this Server URL together with your Owner credentials.",
                                  "VPS ini memakai login Username & Password Owner (bukan token QR sementara). Buka SapBot Mobile di iPhone, pilih Masuk VPS, lalu masukkan URL Server berikut bersama akun Owner Anda.",
                                )}
                              </p>
                              {vpsServerUrl ? (
                                <div className="space-y-2">
                                  <div className="sapbot-matte-inset rounded-xl border p-2.5 font-mono text-xs text-sky-300 break-all">
                                    {vpsServerUrl}
                                  </div>
                                  <div className="flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        void navigator.clipboard
                                          .writeText(vpsServerUrl)
                                          .then(() =>
                                            notify(
                                              t(
                                                "VPS URL copied to clipboard!",
                                                "URL VPS disalin ke papan klip!",
                                              ),
                                            ),
                                          )
                                          .catch(() =>
                                            notify(t("Failed to copy VPS URL.", "Gagal menyalin URL VPS.")),
                                          );
                                      }}
                                      className="sapbot-linear-cta rounded-xl px-3 py-1.5 text-xs font-semibold transition"
                                    >
                                      {t("Copy VPS URL", "Salin URL VPS")}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          await onRotateBridgeToken(currentAdminPinDraft.trim() || undefined);
                                          notify(
                                            t(
                                              "VPS bridge pairing token rotated!",
                                              "Token pairing bridge VPS diperbarui!",
                                            ),
                                          );
                                        } catch (err) {
                                          notify(
                                            err instanceof Error
                                              ? err.message
                                              : t(
                                                  "Failed to rotate bridge token.",
                                                  "Gagal memutar token bridge.",
                                                ),
                                          );
                                        }
                                      }}
                                      className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                                    >
                                      {t("Rotate Token", "Putar Token")}
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await onRotateBridgeToken(currentAdminPinDraft.trim() || undefined);
                                        notify(
                                          t(
                                            "VPS bridge pairing token rotated!",
                                            "Token pairing bridge VPS diperbarui!",
                                          ),
                                        );
                                      } catch (err) {
                                        notify(
                                          err instanceof Error
                                            ? err.message
                                            : t(
                                                "Failed to rotate bridge token.",
                                                "Gagal memutar token bridge.",
                                              ),
                                        );
                                      }
                                    }}
                                    className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                                  >
                                    {t("Rotate Token", "Putar Token")}
                                  </button>
                                </div>
                              )}
                            </div>
                          </SettingsCardGroup>
                        ) : (
                          <SettingsCardGroup
                            title={t(
                              "Add Phone · Instant QR Code Pairing",
                              "Tambah Ponsel · Pasangkan Kode QR Instan",
                            )}
                          >
                            <div className="flex flex-col items-center gap-6 p-5 sm:flex-row">
                              {bridgeInfo.qrDataUrl ? (
                                <img
                                  src={bridgeInfo.qrDataUrl}
                                  alt={t("SapBot Mobile Pairing QR", "QR Pemasangan Seluler SapBot")}
                                  className="h-44 w-44 rounded-2xl border border-slate-700 bg-white p-2 shadow-lg"
                                />
                              ) : null}
                              <div className="flex-1 space-y-2.5">
                                <div className="text-sm font-semibold text-slate-100">
                                  {t(
                                    "Scan from SapBot Mobile on your iPhone",
                                    "Pindai dari SapBot Mobile di iPhone Anda",
                                  )}
                                </div>
                                <p className="text-xs text-slate-400">
                                  {t(
                                    "Open the SapBot Expo/iOS app on the same Wi-Fi or Tailscale network and scan this code, or copy the permanent pairing link below.",
                                    "Buka aplikasi SapBot Expo/iOS pada jaringan Wi-Fi atau Tailscale yang sama dan pindai kode ini, atau salin tautan permanen di bawah.",
                                  )}
                                </p>
                                <div className="sapbot-matte-inset rounded-xl border p-2.5 font-mono text-[11px] text-[#7D8BFF] break-all">
                                  {bridgeInfo.pairingUrl}
                                </div>
                                <div className="flex flex-wrap gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(bridgeInfo.pairingUrl);
                                        notify(
                                          t(
                                            "Pairing link copied to clipboard!",
                                            "Tautan pemasangan disalin ke papan klip!",
                                          ),
                                        );
                                      } catch {
                                        notify(
                                          t(
                                            "Failed to copy pairing link.",
                                            "Gagal menyalin tautan pemasangan.",
                                          ),
                                        );
                                      }
                                    }}
                                    className="sapbot-linear-cta rounded-xl px-3 py-1.5 text-xs font-semibold transition"
                                  >
                                    {t("Copy Permanent Link", "Salin Tautan Permanen")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await onRotateBridgeToken();
                                        notify(t("Bridge token rotated!", "Token bridge diperbarui!"));
                                      } catch (err) {
                                        notify(
                                          err instanceof Error
                                            ? err.message
                                            : t(
                                                "Failed to rotate bridge token.",
                                                "Gagal memutar token bridge.",
                                              ),
                                        );
                                      }
                                    }}
                                    className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                                  >
                                    {t("Rotate Token", "Putar Token")}
                                  </button>
                                </div>
                              </div>
                            </div>
                          </SettingsCardGroup>
                        )}

                        <SettingsCardGroup
                          title={t(
                            "Phone Loss Kill-Switch & Remote Admin PIN",
                            "Matikan Akses Ponsel & PIN Admin Jarak Jauh",
                          )}
                        >
                          <SettingsSwitchRow
                            title={t("Pause Mobile Bridge Access", "Jeda Akses Bridge Seluler")}
                            description={
                              isRemoteVps
                                ? t(
                                    "Immediately disconnect and block mobile clients (for example if your phone is lost or stolen). Requires Remote Admin PIN.",
                                    "Langsung putus dan blokir klien seluler (misalnya jika ponsel hilang/dicuri). Membutuhkan PIN Admin Jarak Jauh.",
                                  )
                                : t(
                                    "Immediately disconnect and block all paired phones (for example if your phone is lost or stolen) without deleting chats or forcing token re-pairing.",
                                    "Langsung putus dan blokir semua ponsel tertaut (misalnya jika ponsel hilang/dicuri) tanpa menghapus riwayat obrolan atau perlu scan QR ulang.",
                                  )
                            }
                            checked={bridgeInfo.paused}
                            onChange={(checked) => {
                              if (togglingBridgePause) return;
                              setTogglingBridgePause(true);
                              void onSetBridgePaused(
                                checked,
                                isRemoteVps ? currentAdminPinDraft.trim() || undefined : undefined,
                              )
                                .then(() => {
                                  notify(
                                    checked
                                      ? t("Mobile bridge paused.", "Bridge seluler dijeda.")
                                      : t("Mobile bridge resumed.", "Bridge seluler dilanjutkan."),
                                  );
                                })
                                .catch((err) => {
                                  notify(
                                    err instanceof Error
                                      ? err.message
                                      : t(
                                          "Failed to update mobile bridge state.",
                                          "Gagal mengubah status bridge seluler.",
                                        ),
                                  );
                                })
                                .finally(() => setTogglingBridgePause(false));
                            }}
                          />

                          <div className="space-y-3 p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="text-xs font-semibold text-slate-100">
                                  {t("Remote Admin PIN", "PIN Admin Jarak Jauh")}
                                </div>
                                <p className="mt-0.5 text-[11px] text-slate-400">
                                  {isRemoteVps
                                    ? t(
                                        "Required when creating full-access agents, elevating privileges, enabling Computer Use, opening Remote Screen, rotating tokens, pausing bridge access, or publishing sites. Stored salted-hashed on this VPS.",
                                        "Diminta saat membuat bot full-access, menaikkan izin, mengaktifkan Computer Use, membuka Layar VPS, memutar token, menjeda akses bridge, atau publish situs. Disimpan ter-hash di VPS ini.",
                                      )
                                    : t(
                                        "Required from mobile when creating full-access agents, elevating privileges, enabling Computer Use, enabling Remote Desktop, or publishing sites. Stored salted-hashed only on this Mac.",
                                        "Diminta di HP saat membuat bot full-access, menaikkan izin, mengaktifkan Computer Use, mengaktifkan Remote Desktop, atau publish situs. Disimpan ter-hash hanya di Mac ini.",
                                      )}
                                </p>
                              </div>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                  bridgeInfo.adminPinConfigured
                                    ? "border border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
                                    : "border border-amber-500/40 bg-amber-950/40 text-amber-300"
                                }`}
                              >
                                {bridgeInfo.adminPinConfigured
                                  ? t("PIN Configured", "PIN Aktif")
                                  : t("Not Configured (Blocked)", "Belum Diatur (Diblokir)")}
                              </span>
                            </div>

                            {isRemoteVps && bridgeInfo.adminPinConfigured ? (
                              <div>
                                <input
                                  aria-label={t("Current Admin PIN", "PIN Admin Saat Ini")}
                                  type="password"
                                  value={currentAdminPinDraft}
                                  onChange={(e) => setCurrentAdminPinDraft(e.target.value)}
                                  placeholder={t(
                                    "Current Admin PIN (required to update or clear VPS PIN if not saved in profile)",
                                    "PIN Admin saat ini (wajib diisi untuk mengubah atau menghapus PIN VPS jika belum tersimpan di profil)",
                                  )}
                                  className="sapbot-matte-inset w-full rounded-xl border px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                                />
                              </div>
                            ) : null}

                            <div className="grid gap-2 sm:grid-cols-2">
                              <input
                                aria-label={t("Remote Admin PIN", "PIN Admin Jarak Jauh")}
                                type="password"
                                value={adminPinDraft}
                                onChange={(e) => setAdminPinDraft(e.target.value)}
                                placeholder={t(
                                  bridgeInfo.adminPinConfigured
                                    ? "New Admin PIN (4-32 chars)"
                                    : "Set Admin PIN (4-32 chars)",
                                  bridgeInfo.adminPinConfigured
                                    ? "PIN Admin baru (4-32 karakter)"
                                    : "Atur PIN Admin (4-32 karakter)",
                                )}
                                className="sapbot-matte-inset rounded-xl border px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                              />
                              <input
                                aria-label={t("Confirm Admin PIN", "Konfirmasi PIN Admin")}
                                type="password"
                                value={adminPinConfirmDraft}
                                onChange={(e) => setAdminPinConfirmDraft(e.target.value)}
                                placeholder={t("Confirm Admin PIN", "Konfirmasi PIN Admin")}
                                className="sapbot-matte-inset rounded-xl border px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                              />
                            </div>

                            {isRemoteVps && !bridgeInfo.adminPinConfigured ? (
                              <div>
                                <input
                                  aria-label={t("VPS Owner Password", "Kata Sandi Owner VPS")}
                                  type="password"
                                  value={adminPinOwnerPasswordDraft}
                                  onChange={(e) => setAdminPinOwnerPasswordDraft(e.target.value)}
                                  placeholder={t(
                                    "Owner password (required to initialize Admin PIN on VPS)",
                                    "Password Owner (wajib untuk mengatur PIN Admin pertama kali di VPS)",
                                  )}
                                  className="sapbot-matte-inset w-full rounded-xl border px-3 py-2 text-xs text-slate-100 outline-none focus:border-sky-500"
                                />
                              </div>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={savingAdminPin}
                                onClick={() => {
                                  const pin = adminPinDraft.trim();
                                  const confirmPin = adminPinConfirmDraft.trim();
                                  if (pin.length < 4 || pin.length > 32) {
                                    notify(
                                      t(
                                        "Admin PIN must be 4 to 32 characters.",
                                        "PIN Admin harus 4 sampai 32 karakter.",
                                      ),
                                    );
                                    return;
                                  }
                                  if (pin !== confirmPin) {
                                    notify(
                                      t(
                                        "Admin PIN confirmation does not match.",
                                        "Konfirmasi PIN tidak cocok.",
                                      ),
                                    );
                                    return;
                                  }
                                  setSavingAdminPin(true);
                                  void onSetBridgeAdminPin(
                                    pin,
                                    adminPinOwnerPasswordDraft.trim() || undefined,
                                    currentAdminPinDraft.trim() || undefined,
                                  )
                                    .then(() => {
                                      setCurrentAdminPinDraft("");
                                      setAdminPinDraft("");
                                      setAdminPinConfirmDraft("");
                                      setAdminPinOwnerPasswordDraft("");
                                      notify(t("Remote Admin PIN saved.", "PIN Admin Jarak Jauh disimpan."));
                                    })
                                    .catch((err) => {
                                      notify(err instanceof Error ? err.message : "Failed to save PIN");
                                    })
                                    .finally(() => setSavingAdminPin(false));
                                }}
                                className="sapbot-linear-cta rounded-xl px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50"
                              >
                                {savingAdminPin
                                  ? t("Saving...", "Menyimpan...")
                                  : bridgeInfo.adminPinConfigured
                                    ? t("Update Admin PIN", "Perbarui PIN Admin")
                                    : t("Set Admin PIN", "Atur PIN Admin")}
                              </button>
                              {bridgeInfo.adminPinConfigured ? (
                                <button
                                  type="button"
                                  disabled={savingAdminPin}
                                  onClick={() => {
                                    setSavingAdminPin(true);
                                    void onClearBridgeAdminPin(currentAdminPinDraft.trim() || undefined)
                                      .then(() => {
                                        setCurrentAdminPinDraft("");
                                        setAdminPinDraft("");
                                        setAdminPinConfirmDraft("");
                                        notify(
                                          t(
                                            "Remote Admin PIN cleared. Privileged mobile edits are now blocked.",
                                            "PIN Admin dihapus. Perubahan sensitif dari HP kini diblokir.",
                                          ),
                                        );
                                      })
                                      .catch((err) => {
                                        notify(
                                          err instanceof Error
                                            ? err.message
                                            : t("Failed to clear Admin PIN.", "Gagal menghapus PIN Admin."),
                                        );
                                      })
                                      .finally(() => setSavingAdminPin(false));
                                  }}
                                  className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/40 disabled:opacity-50"
                                >
                                  {t("Clear Admin PIN", "Hapus PIN Admin")}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </SettingsCardGroup>
                      </>
                    );
                  })()
                : null}
            </div>
          ) : null}

          {mode === "personal" && personalTab === "app-behavior" ? (
            <div className="space-y-6">
              {isRemote ? (
                <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-200">
                  <span className="font-semibold">{t("This Mac App", "Aplikasi Mac Ini")}:</span>{" "}
                  {t(
                    "Startup, ⌘Q guard, menu bar backgrounding, and sleep prevention apply only to This Mac App and are saved locally without overwriting your Remote VPS profile.",
                    "Pengaturan mulai otomatis, pelindung ⌘Q, latar belakang bilah menu, dan cegah tidur hanya berlaku untuk Aplikasi Mac Ini dan disimpan secara lokal tanpa menimpa profil VPS Remote Anda.",
                  )}
                </div>
              ) : null}
              <SettingsCardGroup
                title={
                  isRemote
                    ? t(
                        "Startup & Quit Behavior (This Mac App)",
                        "Perilaku Mulai & Keluar (Aplikasi Mac Ini)",
                      )
                    : t("Startup & Quit Behavior", "Perilaku Mulai & Keluar")
                }
              >
                <SettingsSwitchRow
                  title={t("Launch SapBot at login", "Buka SapBot saat masuk")}
                  description={t(
                    "Start SapBot automatically when you sign in to macOS.",
                    "Mulai SapBot otomatis saat Anda masuk ke macOS.",
                  )}
                  checked={macBehaviorSettings.launchAtLogin}
                  onChange={(checked) => void updateMacAppBehavior({ launchAtLogin: checked })}
                />
                <SettingsSwitchRow
                  title={t("Restore last workspace on launch", "Pulihkan workspace terakhir saat dibuka")}
                  description={t(
                    "Reopen the active agent or channel conversation from your previous session.",
                    "Buka kembali percakapan agen atau channel aktif dari sesi sebelumnya.",
                  )}
                  checked={personalSettings.restoreLastWorkspace}
                  onChange={(checked) => void onUpdatePersonal({ restoreLastWorkspace: checked })}
                />
                <SettingsSelectRow
                  title={t("Confirm before quitting (⌘Q Guard)", "Konfirmasi sebelum keluar (Pelindung ⌘Q)")}
                  description={t(
                    "Warn before closing SapBot when agents are actively executing turns.",
                    "Beri peringatan sebelum menutup SapBot saat agen sedang aktif menjalankan tugas.",
                  )}
                  value={macBehaviorSettings.quitGuard}
                  options={[
                    { value: "working", label: t("When agents are working", "Saat agen sedang bekerja") },
                    {
                      value: "always",
                      label: t("Always ask before quitting", "Selalu tanya sebelum keluar"),
                    },
                    { value: "never", label: t("Quit immediately", "Langsung keluar") },
                  ]}
                  onChange={(val) =>
                    void updateMacAppBehavior({ quitGuard: val as PersonalSettings["quitGuard"] })
                  }
                />
                <SettingsSwitchRow
                  title={t("Require double ⌘Q press to quit", "Wajib tekan ⌘Q dua kali untuk keluar")}
                  description={t(
                    "Prevents accidental Cmd+Q quits on macOS by requiring a second ⌘Q press within 2 seconds.",
                    "Mencegah aplikasi tertutup tak sengaja lewat Cmd+Q di macOS dengan meminta tekan ⌘Q dua kali dalam 2 detik.",
                  )}
                  checked={macBehaviorSettings.confirmQuitWithDoubleCmdQ}
                  onChange={(checked) => void updateMacAppBehavior({ confirmQuitWithDoubleCmdQ: checked })}
                />
              </SettingsCardGroup>

              <SettingsCardGroup
                title={
                  isRemote
                    ? t("Background & Power (This Mac App)", "Latar Belakang & Daya (Aplikasi Mac Ini)")
                    : t("Background & Power", "Latar Belakang & Daya")
                }
              >
                <SettingsSwitchRow
                  title={t(
                    "Keep running in menu bar when window closes",
                    "Tetap berjalan di bilah menu saat jendela ditutup",
                  )}
                  description={t(
                    "Allow cron routines, webhooks, and mobile connections to continue in background.",
                    "Izinkan rutinitas cron, webhook, dan koneksi seluler tetap berjalan di latar belakang.",
                  )}
                  checked={macBehaviorSettings.keepRunningInBackground}
                  onChange={(checked) => void updateMacAppBehavior({ keepRunningInBackground: checked })}
                />
                <SettingsSwitchRow
                  title={t("Keep Mac awake while agents work", "Cegah Mac tidur saat agen bekerja")}
                  description={t(
                    "Prevent macOS from sleeping while an agent turn or workflow is running.",
                    "Cegah macOS masuk mode tidur saat agen atau alur kerja sedang berjalan.",
                  )}
                  checked={macBehaviorSettings.keepAwake}
                  onChange={(checked) => void updateMacAppBehavior({ keepAwake: checked })}
                />
                <SettingsSwitchRow
                  title={t("Keep awake on battery power", "Tetap terjaga dengan daya baterai")}
                  description={t(
                    "Continue preventing sleep even when your MacBook is unplugged.",
                    "Terus cegah mode tidur meskipun MacBook tidak terhubung ke pengisi daya.",
                  )}
                  checked={macBehaviorSettings.keepAwakeOnBattery}
                  onChange={(checked) => void updateMacAppBehavior({ keepAwakeOnBattery: checked })}
                />
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "personal" && personalTab === "computer-use" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={
                  isRemoteLinux
                    ? t("VPS Computer Use & GUI Automation", "Penggunaan Komputer VPS & Otomasi GUI")
                    : t("macOS Computer Use & GUI Automation", "Penggunaan Komputer macOS & Otomasi GUI")
                }
              >
                <SettingsSwitchRow
                  title={
                    isRemoteLinux
                      ? t(
                          "Enable Computer Use (Xvfb Screen Capture & xdotool Control)",
                          "Aktifkan Penggunaan Komputer (Tangkapan Layar Xvfb & Kontrol xdotool)",
                        )
                      : t(
                          "Enable Computer Use (Accessibility & Screen Capture)",
                          "Aktifkan Penggunaan Komputer (Aksesibilitas & Tangkapan Layar)",
                        )
                  }
                  description={
                    isRemoteLinux
                      ? t(
                          "Allow authorized agents to capture screenshots, inspect windows, and click/type on the VPS virtual desktop.",
                          "Izinkan agen terotorisasi mengambil tangkapan layar, memeriksa jendela, dan mengklik/mengetik di desktop virtual VPS.",
                        )
                      : t(
                          "Allow authorized agents to capture screenshots, inspect windows, and click/type on macOS.",
                          "Izinkan agen terotorisasi mengambil tangkapan layar, memeriksa jendela, dan mengklik/mengetik di macOS.",
                        )
                  }
                  checked={cuaStatus.enabled}
                  onChange={async (checked) => {
                    try {
                      const next = await window.sapbot.setComputerUseEnabled(checked);
                      setCuaStatus(next);
                      notify(
                        next.enabled
                          ? t("Computer Use enabled", "Penggunaan Komputer diaktifkan")
                          : t("Computer Use disabled", "Penggunaan Komputer dinonaktifkan"),
                      );
                    } catch (err) {
                      notify(
                        err instanceof Error
                          ? err.message
                          : t(
                              "Failed to update Computer Use state.",
                              "Gagal mengubah status Kontrol Komputer.",
                            ),
                      );
                    }
                  }}
                />
                <div className="space-y-3 border-t border-slate-800/70 p-4">
                  <div className="text-xs font-semibold text-slate-200">
                    {t("Test Computer Use Actions", "Uji Aksi Penggunaan Komputer")}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await window.sapbot.runComputerUseAction({ action: "screenshot" });
                          setCuaResult(res);
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to capture screenshot.", "Gagal mengambil tangkapan layar."),
                          );
                        }
                      }}
                      className="rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
                    >
                      {t("Capture Screenshot", "Ambil Tangkapan Layar")}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await window.sapbot.runComputerUseAction({ action: "active_window" });
                          setCuaResult(res);
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to inspect active window.", "Gagal memeriksa jendela aktif."),
                          );
                        }
                      }}
                      className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      {t("Active Window Info", "Info Jendela Aktif")}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await window.sapbot.runComputerUseAction({ action: "clipboard_get" });
                          setCuaResult(res);
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to read clipboard.", "Gagal membaca papan klip."),
                          );
                        }
                      }}
                      className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      {t("Read Clipboard", "Baca Papan Klip")}
                    </button>
                  </div>
                  {cuaResult ? (
                    <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs">
                      <div className="font-semibold text-emerald-300">{cuaResult.summary}</div>
                      {cuaResult.data ? (
                        <pre className="mt-1 overflow-x-auto font-mono text-[11px] text-slate-300">
                          {cuaResult.data}
                        </pre>
                      ) : null}
                      {cuaResult.screenshotDataUrl ? (
                        <img
                          src={cuaResult.screenshotDataUrl}
                          alt={t("Captured screen", "Tangkapan layar")}
                          className="mt-2 max-h-56 rounded-lg border border-slate-800"
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </SettingsCardGroup>

              {!isRemoteLinux ? (
                <SettingsCardGroup
                  title={t("Apple Apps Automation Permissions", "Izin Otomasi Aplikasi Apple")}
                >
                  <div className="space-y-3 p-4">
                    <p className="text-xs text-slate-400">
                      {t(
                        "Request macOS Automation consent for Apple productivity apps before agents run Calendar, Contacts, Mail, Notes, Reminders, Messages, or Safari workflows.",
                        "Minta persetujuan Otomasi macOS untuk aplikasi produktivitas Apple sebelum agen menjalankan alur Kalender, Kontak, Mail, Catatan, Pengingat, Pesan, atau Safari.",
                      )}
                    </p>
                    <button
                      type="button"
                      disabled={requestingMacAuto}
                      onClick={async () => {
                        setRequestingMacAuto(true);
                        try {
                          const results = await window.sapbot.requestMacAutomation([
                            "calendar",
                            "contacts",
                            "mail",
                            "notes",
                            "reminders",
                            "messages",
                            "safari",
                          ]);
                          setMacAutomationResults(results);
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to request macOS permissions.", "Gagal meminta izin macOS."),
                          );
                        } finally {
                          setRequestingMacAuto(false);
                        }
                      }}
                      className="rounded-xl bg-sky-500/20 px-3.5 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30 disabled:opacity-50"
                    >
                      {requestingMacAuto
                        ? t("Checking macOS Prompts...", "Memeriksa Dialog macOS...")
                        : t("Request Apple App Permissions", "Minta Izin Aplikasi Apple")}
                    </button>
                    {macAutomationResults.length > 0 ? (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {macAutomationResults.map((res) => (
                          <span
                            key={res.target}
                            className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                              res.status === "granted"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : res.status === "denied"
                                  ? "bg-rose-500/15 text-rose-300"
                                  : "bg-slate-800 text-slate-400"
                            }`}
                          >
                            {res.target}:{" "}
                            {res.status === "granted"
                              ? t("granted", "diizinkan")
                              : res.status === "denied"
                                ? t("denied", "ditolak")
                                : res.status}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </SettingsCardGroup>
              ) : null}
            </div>
          ) : null}

          {mode === "personal" && personalTab === "updates" ? (
            <div className="space-y-6">
              <SettingsCardGroup title={t("Desktop App Updates", "Pembaruan Aplikasi Desktop")}>
                <SettingsSelectRow
                  title={t("Release track", "Jalur rilis")}
                  description={t(
                    "Choose Stable production releases or early Preview builds for your Mac Desktop app.",
                    "Pilih rilis produksi Stabil atau versi Pratinjau awal untuk aplikasi Mac Desktop.",
                  )}
                  value={personalSettings.updateTrack}
                  options={[
                    { value: "Stable", label: t("Stable (Recommended)", "Stabil (Disarankan)") },
                    { value: "Preview", label: t("Preview", "Pratinjau") },
                  ]}
                  onChange={(val) =>
                    void onUpdatePersonal({ updateTrack: val as PersonalSettings["updateTrack"] })
                  }
                />
                <div className="space-y-3 border-t border-slate-800/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-200">
                        {t("Installed Desktop App version:", "Versi Aplikasi Desktop terpasang:")} SapBot v
                        {appInfo?.version ?? "0.1.0"}
                      </div>
                      <div className="text-[11px] text-emerald-400">
                        {updateCheckResult
                          ? updateCheckResult.status === "update-available"
                            ? t(
                                `Update available: v${updateCheckResult.latestVersion} (${updateCheckResult.track})`,
                                `Pembaruan tersedia: v${updateCheckResult.latestVersion} (${updateCheckResult.track})`,
                              )
                            : updateCheckResult.status === "unavailable"
                              ? (updateCheckResult.error ??
                                t("Update feed unavailable", "Sumber pembaruan tidak tersedia"))
                              : t(
                                  `Up to date (v${updateCheckResult.latestVersion ?? appInfo?.version ?? "0.1.0"})`,
                                  `Sudah versi terbaru (v${updateCheckResult.latestVersion ?? appInfo?.version ?? "0.1.0"})`,
                                )
                          : t("100% Local-First Clean-Room Build", "100% Lokal-Utama & Build Bersih")}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={checkingUpdates}
                      onClick={async () => {
                        setCheckingUpdates(true);
                        try {
                          const res = await (
                            window.sapbot.remote?.checkDesktopUpdates ?? window.sapbot.checkForUpdates
                          )();
                          setUpdateCheckResult(res);
                          notify(
                            res.status === "update-available"
                              ? t(
                                  `Update v${res.latestVersion} available!`,
                                  `Pembaruan v${res.latestVersion} tersedia!`,
                                )
                              : t(
                                  "SapBot Desktop is running the latest version.",
                                  "Aplikasi SapBot Desktop sudah menggunakan versi terbaru.",
                                ),
                          );
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to check for updates.", "Gagal memeriksa pembaruan."),
                          );
                        } finally {
                          setCheckingUpdates(false);
                        }
                      }}
                      className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                    >
                      {checkingUpdates
                        ? t("Checking...", "Memeriksa...")
                        : t("Check Desktop App Updates", "Periksa Pembaruan Aplikasi Desktop")}
                    </button>
                  </div>
                  {updateCheckResult?.releaseNotes ? (
                    <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-[11px] text-slate-300">
                      <p className="whitespace-pre-wrap">{updateCheckResult.releaseNotes}</p>
                      {updateCheckResult.releaseUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            updateCheckResult.releaseUrl &&
                            void window.sapbot.openExternalUrl(updateCheckResult.releaseUrl).catch(() => {})
                          }
                          className="mt-2 inline-flex items-center gap-1 font-semibold text-emerald-300 hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>{t("Open Release Page", "Buka Halaman Rilis")}</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </SettingsCardGroup>

              {isRemote ? (
                <SettingsCardGroup
                  title={t("VPS Server Updates (Remote Host)", "Pembaruan Server VPS (Host Remote)")}
                >
                  <div className="space-y-3 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold text-slate-200">
                          {t("Active VPS Server:", "Server VPS Aktif:")}{" "}
                          {remoteState?.activeProfile?.name ?? remoteState?.activeServerId} (v
                          {remoteState?.descriptor?.version ?? appInfo?.version ?? "0.1.0"})
                        </div>
                        <div className="text-[11px] text-emerald-400">
                          {vpsUpdateCheckResult
                            ? vpsUpdateCheckResult.status === "update-available"
                              ? t(
                                  `VPS update available: v${vpsUpdateCheckResult.latestVersion} (${vpsUpdateCheckResult.track})`,
                                  `Pembaruan VPS tersedia: v${vpsUpdateCheckResult.latestVersion} (${vpsUpdateCheckResult.track})`,
                                )
                              : vpsUpdateCheckResult.status === "unavailable"
                                ? (vpsUpdateCheckResult.error ??
                                  t("VPS update feed unavailable", "Sumber pembaruan VPS tidak tersedia"))
                                : t(
                                    `VPS up to date (v${vpsUpdateCheckResult.latestVersion ?? remoteState?.descriptor?.version ?? appInfo?.version ?? "0.1.0"})`,
                                    `Server VPS versi terbaru (v${vpsUpdateCheckResult.latestVersion ?? remoteState?.descriptor?.version ?? appInfo?.version ?? "0.1.0"})`,
                                  )
                            : t(
                                "Check the Remote VPS host build against the configured update feed.",
                                "Periksa versi host VPS Remote terhadap sumber pembaruan.",
                              )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={checkingVpsUpdates}
                        onClick={async () => {
                          setCheckingVpsUpdates(true);
                          try {
                            const res = await window.sapbot.checkForUpdates();
                            setVpsUpdateCheckResult(res);
                            notify(
                              res.status === "update-available"
                                ? t(
                                    `VPS update v${res.latestVersion} available!`,
                                    `Pembaruan VPS v${res.latestVersion} tersedia!`,
                                  )
                                : t(
                                    "Remote VPS server is running the latest version.",
                                    "Server VPS Remote sudah menggunakan versi terbaru.",
                                  ),
                            );
                          } catch (err) {
                            notify(
                              err instanceof Error
                                ? err.message
                                : t("Failed to check VPS updates.", "Gagal memeriksa pembaruan VPS."),
                            );
                          } finally {
                            setCheckingVpsUpdates(false);
                          }
                        }}
                        className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                      >
                        {checkingVpsUpdates
                          ? t("Checking...", "Memeriksa...")
                          : t("Check VPS Server Updates", "Periksa Pembaruan Server VPS")}
                      </button>
                    </div>
                    {vpsUpdateCheckResult?.releaseNotes ? (
                      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-[11px] text-slate-300">
                        <p className="whitespace-pre-wrap">{vpsUpdateCheckResult.releaseNotes}</p>
                        {vpsUpdateCheckResult.releaseUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              vpsUpdateCheckResult.releaseUrl &&
                              void window.sapbot
                                .openExternalUrl(vpsUpdateCheckResult.releaseUrl)
                                .catch(() => {})
                            }
                            className="mt-2 inline-flex items-center gap-1 font-semibold text-emerald-300 hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>{t("Open Release Page", "Buka Halaman Rilis")}</span>
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </SettingsCardGroup>
              ) : null}
            </div>
          ) : null}

          {/* ==================== THIS COMPUTER (SERVER) SETTINGS SECTIONS ==================== */}

          {mode === "server" && serverSection === "general" ? (
            <div className="space-y-6">
              <SettingsCardGroup title={t("Host Identity", "Identitas Host")}>
                <div className="space-y-3 p-4">
                  <div>
                    <div className="mb-1 block text-[11px] font-medium text-slate-400">
                      {t("Computer Name", "Nama Komputer")}
                    </div>
                    <input
                      aria-label={t("Computer Name", "Nama Komputer")}
                      type="text"
                      value={computerNameDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setComputerNameDraft(val);
                        scheduleDebouncedUpdate("computerName", () => {
                          void onUpdateServer({ computerName: val });
                        });
                      }}
                      onBlur={() =>
                        flushDebouncedUpdate("computerName", () => {
                          if (computerNameDraft !== serverSettings.computerName) {
                            void onUpdateServer({ computerName: computerNameDraft });
                          }
                        })
                      }
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                    />
                  </div>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "personality" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t("Host-Wide Personality & Instructions", "Kepribadian & Instruksi Seluruh Host")}
              >
                <div className="space-y-2 p-4">
                  <p className="text-xs text-slate-400">
                    {t(
                      `These base instructions are shared with every agent running on ${serverSettings.computerName}.`,
                      `Instruksi dasar ini dibagikan ke setiap agen yang berjalan di ${serverSettings.computerName}.`,
                    )}
                  </p>
                  <textarea
                    aria-label={t(
                      "Host-wide personality and instructions",
                      "Kepribadian dan instruksi seluruh host",
                    )}
                    rows={6}
                    value={hostPersonalityDraft}
                    onChange={(e) => {
                      const val = e.target.value;
                      setHostPersonalityDraft(val);
                      scheduleDebouncedUpdate("hostPersonality", () => {
                        void onUpdateServer({ hostPersonality: val });
                      });
                    }}
                    onBlur={() =>
                      flushDebouncedUpdate("hostPersonality", () => {
                        if (hostPersonalityDraft !== serverSettings.hostPersonality) {
                          void onUpdateServer({ hostPersonality: hostPersonalityDraft });
                        }
                      })
                    }
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-emerald-500/60 focus:outline-none"
                  />
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "agents" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t(
                  `Agents on This Computer (${agents.length})`,
                  `Agen di Komputer Ini (${agents.length})`,
                )}
              >
                <div className="divide-y divide-slate-800/80">
                  {agents.length === 0 ? (
                    <div className="p-4 text-xs text-slate-400">
                      {t(
                        "No agents remaining on this computer. Return to the workspace to create a new agent.",
                        "Tidak ada agen tersisa di komputer ini. Kembali ke ruang kerja untuk membuat agen baru.",
                      )}
                    </div>
                  ) : (
                    agents.map((ag) => {
                      const provDesc = getProviderDescriptor(ag.providerId);
                      const provStatus = providers.find((p) => p.id === ag.providerId);
                      const friendlyModel = formatModelDisplayName(
                        ag.providerId,
                        ag.model,
                        provStatus?.models,
                        provStatus?.modelLabels,
                      );
                      return (
                        <div
                          key={ag.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-white">{ag.name}</span>
                              {ag.role && <span className="text-slate-400">• {ag.role}</span>}
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                {provDesc?.displayName ?? provStatus?.displayName ?? ag.providerId} ·{" "}
                                {friendlyModel}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                              {ag.workspacePath}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {onDuplicateAgent && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await onDuplicateAgent(ag.id);
                                    notify(t(`Duplicated ${ag.name}`, `Menduplikasi ${ag.name}`));
                                  } catch (err) {
                                    notify(
                                      err instanceof Error
                                        ? err.message
                                        : t(
                                            `Failed to duplicate ${ag.name}.`,
                                            `Gagal menduplikasi ${ag.name}.`,
                                          ),
                                    );
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                              >
                                <Copy className="h-3 w-3" />
                                {t("Duplicate", "Duplikat")}
                              </button>
                            )}
                            {onDeleteAgent &&
                              (confirmSignOutKey === `agent:${ag.id}` ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setConfirmSignOutKey(null);
                                      try {
                                        await onDeleteAgent(ag.id);
                                        notify(t(`Deleted ${ag.name}`, `Menghapus ${ag.name}`));
                                      } catch (err) {
                                        notify(
                                          err instanceof Error
                                            ? err.message
                                            : t(
                                                `Failed to delete ${ag.name}.`,
                                                `Gagal menghapus ${ag.name}.`,
                                              ),
                                        );
                                      }
                                    }}
                                    className="rounded-lg border border-rose-500/50 bg-rose-600/30 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-600/50"
                                  >
                                    {t("Confirm Delete", "Konfirmasi Hapus")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmSignOutKey(null)}
                                    className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                                  >
                                    {t("Cancel", "Batal")}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmSignOutKey(`agent:${ag.id}`)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-950/40 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-900/50"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  {t("Delete", "Hapus")}
                                </button>
                              ))}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup
                title={t("Default Agent Behavior on This Computer", "Perilaku Agen Bawaan di Komputer Ini")}
              >
                <SettingsSelectRow
                  title={t("Host timezone", "Zona waktu host")}
                  description={t(
                    "Timezone used for cron routines and timestamps.",
                    "Zona waktu yang digunakan untuk rutinitas cron dan stempel waktu.",
                  )}
                  value={serverSettings.timezone}
                  options={[
                    { value: "Asia/Jakarta", label: "Asia/Jakarta (WIB · UTC+7)" },
                    { value: "Asia/Makassar", label: "Asia/Makassar (WITA · UTC+8)" },
                    { value: "Asia/Singapore", label: "Asia/Singapore (UTC+8)" },
                    { value: "UTC", label: "UTC" },
                    { value: "America/Los_Angeles", label: "America/Los_Angeles (PT)" },
                  ]}
                  onChange={(val) => void onUpdateServer({ timezone: val })}
                />
                <SettingsSelectRow
                  title={t("Max turns per run", "Maksimum langkah per eksekusi")}
                  description={t(
                    "Safety limit on consecutive tool/reasoning steps in a single turn.",
                    "Batas aman langkah alat/penalaran berurutan dalam satu giliran.",
                  )}
                  value={String(serverSettings.maxTurnLimit)}
                  options={[
                    { value: "20", label: t("20 steps", "20 langkah") },
                    { value: "40", label: t("40 steps (Default)", "40 langkah (Bawaan)") },
                    { value: "80", label: t("80 steps", "80 langkah") },
                    { value: "150", label: t("150 steps", "150 langkah") },
                  ]}
                  onChange={(val) => void onUpdateServer({ maxTurnLimit: Number(val) })}
                />
                <SettingsSelectRow
                  title={t("Max parallel tasks", "Maksimum tugas paralel")}
                  description={t(
                    `Maximum concurrent agent turns running simultaneously on this ${hostLabelEn}.`,
                    `Jumlah maksimum giliran agen yang berjalan bersamaan di ${hostLabelId} ini.`,
                  )}
                  value={String(serverSettings.maxParallelTasks)}
                  options={[
                    { value: "2", label: t("2 concurrent tasks", "2 tugas bersamaan") },
                    { value: "4", label: t("4 concurrent tasks", "4 tugas bersamaan") },
                    { value: "8", label: t("8 concurrent tasks", "8 tugas bersamaan") },
                  ]}
                  onChange={(val) => void onUpdateServer({ maxParallelTasks: Number(val) })}
                />
                <SettingsSwitchRow
                  title={t(
                    "Allow local scripts & automation by default",
                    "Izinkan skrip lokal & otomasi secara bawaan",
                  )}
                  description={t(
                    "Permit newly created agents to execute local shell scripts and routines.",
                    "Izinkan agen yang baru dibuat menjalankan skrip shell lokal dan rutinitas.",
                  )}
                  checked={serverSettings.defaultAllowAutomation}
                  onChange={(checked) => void onUpdateServer({ defaultAllowAutomation: checked })}
                />
                <SettingsSwitchRow
                  title={t(
                    "Allow starting new chat threads by default",
                    "Izinkan memulai utas obrolan baru secara bawaan",
                  )}
                  description={t(
                    "Enable the New Chat action on newly created agents.",
                    "Aktifkan tombol Obrolan Baru pada agen yang baru dibuat.",
                  )}
                  checked={serverSettings.defaultAllowNewChat}
                  onChange={(checked) => void onUpdateServer({ defaultAllowNewChat: checked })}
                />
                <SettingsSelectRow
                  title={t("Default busy message handling", "Penanganan pesan saat agen sibuk")}
                  description={t(
                    "What happens when you send another prompt while a newly created agent is already running.",
                    "Perilaku bawaan saat mengirim pesan baru ketika agen masih berjalan.",
                  )}
                  value={serverSettings.defaultBusyMessageMode}
                  options={[
                    { value: "queue", label: t("Queue after current turn", "Antre setelah giliran aktif") },
                    {
                      value: "steer",
                      label: t("Steer active turn immediately", "Arahkan giliran aktif langsung"),
                    },
                    { value: "default", label: t("Follow runtime default", "Ikuti bawaan runtime") },
                  ]}
                  onChange={(val) =>
                    void onUpdateServer({
                      defaultBusyMessageMode: val as ServerSettings["defaultBusyMessageMode"],
                    })
                  }
                />
                <SettingsSwitchRow
                  title={t(
                    "Quick acknowledgement before long tasks",
                    "Konfirmasi cepat sebelum tugas panjang",
                  )}
                  description={t(
                    "Ask agents to outline their plan before starting multi-file edits.",
                    "Minta agen menjelaskan ringkasan rencana sebelum memulai pengeditan banyak berkas.",
                  )}
                  checked={serverSettings.defaultQuickAcknowledgement}
                  onChange={(checked) => void onUpdateServer({ defaultQuickAcknowledgement: checked })}
                />
                <SettingsSwitchRow
                  title={t(
                    "Add SapBot co-author trailer to Git commits",
                    "Tambahkan trailer co-author SapBot pada commit Git",
                  )}
                  description={t(
                    "Append Co-Authored-By trailer when an agent creates a Git commit.",
                    "Sertakan trailer Co-Authored-By saat agen membuat commit Git.",
                  )}
                  checked={serverSettings.gitCoAuthorEnabled}
                  onChange={(checked) => void onUpdateServer({ gitCoAuthorEnabled: checked })}
                />
                {serverSettings.gitCoAuthorEnabled && (
                  <div className="border-t border-slate-800/70 px-4 py-3">
                    <div className="mb-1 text-[11px] font-medium text-slate-400">
                      {t("Custom Git Co-Author Trailer", "Trailer Co-Author Git Kustom")}
                    </div>
                    <input
                      type="text"
                      aria-label={t("Custom Git Co-Author Trailer", "Trailer Co-Author Git Kustom")}
                      value={gitCoAuthorTrailerDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGitCoAuthorTrailerDraft(val);
                        scheduleDebouncedUpdate("gitCoAuthorTrailer", () => {
                          void onUpdateServer({ gitCoAuthorTrailer: val });
                        });
                      }}
                      onBlur={() =>
                        flushDebouncedUpdate("gitCoAuthorTrailer", () => {
                          if (gitCoAuthorTrailerDraft !== serverSettings.gitCoAuthorTrailer) {
                            void onUpdateServer({ gitCoAuthorTrailer: gitCoAuthorTrailerDraft });
                          }
                        })
                      }
                      placeholder="Co-Authored-By: SapBot <agent@sapbot.local>"
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                    />
                  </div>
                )}
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "memory" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t("Agent Memory & Skill Learning", "Memori Agen & Pembelajaran Skill")}
              >
                <SettingsSelectRow
                  title={t("Memory capacity per agent", "Kapasitas memori per agen")}
                  description={t(
                    "Maximum persistent memory items stored for each agent.",
                    "Jumlah maksimum item memori persisten yang disimpan untuk setiap agen.",
                  )}
                  value={String(serverSettings.memoryLimitPerAgent)}
                  options={[
                    { value: "50", label: t("50 memories", "50 memori") },
                    { value: "200", label: t("200 memories (Recommended)", "200 memori (Disarankan)") },
                    { value: "500", label: t("500 memories", "500 memori") },
                    { value: "1000", label: t("1,000 memories", "1.000 memori") },
                  ]}
                  onChange={(val) => void onUpdateServer({ memoryLimitPerAgent: Number(val) })}
                />
                <SettingsSelectRow
                  title={t(
                    "Background memory review frequency",
                    "Frekuensi peninjauan memori latar belakang",
                  )}
                  description={t(
                    "How often SapBot curates durable facts and user preferences from completed turns.",
                    "Seberapa sering SapBot mengkurasi fakta penting dan preferensi pengguna dari giliran yang selesai.",
                  )}
                  value={serverSettings.memoryReviewFrequency}
                  options={[
                    { value: "every-turn", label: t("Every turn (Real-time)", "Setiap giliran (Real-time)") },
                    { value: "daily", label: t("Daily (Recommended)", "Harian (Disarankan)") },
                    { value: "weekly", label: t("Weekly", "Mingguan") },
                    {
                      value: "manual",
                      label: t("Manual only (Explicit remember)", "Manual saja (Perintah ingat eksplisit)"),
                    },
                  ]}
                  onChange={(val) =>
                    void onUpdateServer({
                      memoryReviewFrequency: val as ServerSettings["memoryReviewFrequency"],
                    })
                  }
                />
                <SettingsSwitchRow
                  title={t(
                    "Automatic skill learning from memory review",
                    "Pembelajaran skill otomatis dari peninjauan memori",
                  )}
                  description={t(
                    "Synthesize reusable SKILL.md files when an agent solves a recurring workflow.",
                    "Buat berkas SKILL.md yang dapat digunakan ulang saat agen menyelesaikan alur kerja berulang.",
                  )}
                  checked={serverSettings.skillLearningFromMemory}
                  onChange={(checked) => void onUpdateServer({ skillLearningFromMemory: checked })}
                />
                <SettingsSwitchRow
                  title={t(
                    "Include web & browser context in agent memory",
                    "Sertakan konteks web & peramban dalam memori agen",
                  )}
                  description={t(
                    "Allow agents to retain and recall visited URLs and research findings across sessions.",
                    "Izinkan agen menyimpan dan mengingat URL serta temuan riset web lintas sesi.",
                  )}
                  checked={serverSettings.browsingMemoryEnabled}
                  onChange={(checked) => void onUpdateServer({ browsingMemoryEnabled: checked })}
                />
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "providers" ? (
            <div className="space-y-6">
              {/* Default Provider & Prompt Cache Tuning */}
              <SettingsCardGroup
                title={t("Default Provider & Context Tuning", "Penyedia Bawaan & Penyetelan Konteks")}
              >
                <SettingsSelectRow
                  title={t("Default provider for new agents", "Penyedia bawaan untuk agen baru")}
                  description={t(
                    "Primary coding harness selected when creating a new agent.",
                    "Harness pengodean utama yang dipilih saat membuat agen baru.",
                  )}
                  value={serverSettings.defaultProviderId}
                  options={providers.map((p) => ({
                    value: p.id,
                    label: `${p.displayName} (${p.available ? t("Ready", "Siap") : t("Not configured", "Belum dikonfigurasi")})`,
                  }))}
                  onChange={(val) => {
                    const nextProv = providers.find((p) => p.id === val);
                    const nextModel =
                      nextProv?.defaultModel ?? nextProv?.models[0] ?? serverSettings.defaultModel;
                    setServerDefaultModelDraft(nextModel);
                    void onUpdateServer({ defaultProviderId: val, defaultModel: nextModel });
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-200">
                      {t("Default model for new agents", "Model bawaan untuk agen baru")}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t(
                        "Model pre-selected when hiring a new agent on this host.",
                        "Model yang otomatis dipilih saat membuat agen baru di host ini.",
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {(() => {
                      const activeProv = providers.find((p) => p.id === serverSettings.defaultProviderId);
                      const presets = activeProv?.models ?? [];
                      return (
                        <>
                          {presets.length > 0 && (
                            <select
                              aria-label={t("Preset default model", "Pilih model bawaan")}
                              value={presets.includes(serverDefaultModelDraft) ? serverDefaultModelDraft : ""}
                              onChange={(e) => {
                                if (!e.target.value) return;
                                setServerDefaultModelDraft(e.target.value);
                                void onUpdateServer({ defaultModel: e.target.value });
                              }}
                              className="max-w-[200px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200"
                            >
                              {!presets.includes(serverDefaultModelDraft) && (
                                <option value="">{t("Custom...", "Kustom...")}</option>
                              )}
                              {presets.map((m) => (
                                <option key={m} value={m}>
                                  {m}
                                </option>
                              ))}
                            </select>
                          )}
                          <input
                            type="text"
                            aria-label={t("Default model ID", "ID model bawaan")}
                            value={serverDefaultModelDraft}
                            onChange={(e) => {
                              const val = e.target.value;
                              setServerDefaultModelDraft(val);
                              scheduleDebouncedUpdate("serverDefaultModel", () => {
                                if (val.trim()) void onUpdateServer({ defaultModel: val.trim() });
                              });
                            }}
                            onBlur={() =>
                              flushDebouncedUpdate("serverDefaultModel", () => {
                                const trimmed = serverDefaultModelDraft.trim();
                                if (trimmed && trimmed !== serverSettings.defaultModel) {
                                  void onUpdateServer({ defaultModel: trimmed });
                                }
                              })
                            }
                            placeholder="claude-sonnet-5-5"
                            className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                          />
                        </>
                      );
                    })()}
                  </div>
                </div>
                <div className="space-y-2.5 border-t border-slate-800/70 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold text-slate-200">
                        {t("Host fallback backup models", "Model cadangan fallback host")} (
                        {serverSettings.backupModels.length}/8)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {t(
                          "Global failover chain used if an agent's primary model encounters rate limits or outages.",
                          "Rantai failover global saat model utama agen terkena batas kuota atau gangguan.",
                        )}
                      </div>
                    </div>
                  </div>
                  {serverSettings.backupModels.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {serverSettings.backupModels.map((bm, idx) => (
                        <span
                          key={`${bm.providerId}:${bm.model}:${idx}`}
                          className="sapbot-matte-inset inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] text-slate-200"
                        >
                          <span>
                            {idx + 1}. {bm.providerId}/{bm.model}
                          </span>
                          <button
                            type="button"
                            aria-label={t("Remove backup model", "Hapus model cadangan")}
                            onClick={() =>
                              void onUpdateServer({
                                backupModels: serverSettings.backupModels.filter((_, i) => i !== idx),
                              })
                            }
                            className="text-slate-400 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  {serverSettings.backupModels.length < 8 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={t("Backup provider", "Penyedia cadangan")}
                        value={backupProviderDraft}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setBackupProviderDraft(nextId);
                          const prov = providers.find((p) => p.id === nextId);
                          setBackupModelDraft(prov?.models[0] ?? prov?.defaultModel ?? "");
                        }}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.displayName}
                          </option>
                        ))}
                      </select>
                      <input
                        aria-label={t("Backup model ID", "ID model cadangan")}
                        type="text"
                        value={backupModelDraft}
                        onChange={(e) => setBackupModelDraft(e.target.value)}
                        placeholder={t("Backup model ID", "ID model cadangan")}
                        className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const modelId = backupModelDraft.trim();
                          if (!modelId) return;
                          const exists = serverSettings.backupModels.some(
                            (b) => b.providerId === backupProviderDraft && b.model === modelId,
                          );
                          if (exists) return;
                          void onUpdateServer({
                            backupModels: [
                              ...serverSettings.backupModels,
                              { providerId: backupProviderDraft, model: modelId },
                            ],
                          });
                        }}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
                      >
                        + {t("Add Backup", "Tambah Cadangan")}
                      </button>
                    </div>
                  )}
                </div>
                <SettingsSelectRow
                  title={t("Claude Auto-Compact Window", "Jendela Ringkas Otomatis Claude")}
                  description={t(
                    "Token threshold before automatic conversation compaction triggers.",
                    "Ambang batas token sebelum peringkasan percakapan otomatis berjalan.",
                  )}
                  value={String(serverSettings.claudeCompactWindowTokens)}
                  options={[
                    { value: "64000", label: t("64,000 tokens", "64.000 token") },
                    { value: "128000", label: t("128,000 tokens (Default)", "128.000 token (Bawaan)") },
                    { value: "200000", label: t("200,000 tokens", "200.000 token") },
                  ]}
                  onChange={(val) => void onUpdateServer({ claudeCompactWindowTokens: Number(val) })}
                />
              </SettingsCardGroup>

              {/* All 22 Built-in Providers */}
              <SettingsCardGroup
                title={t(
                  `All Coding Agent Providers & Subscriptions (${providers.length})`,
                  `Semua Penyedia Agen Pengodean & Langganan (${providers.length})`,
                )}
              >
                <div className="grid grid-cols-1 gap-2.5 p-4 md:grid-cols-2">
                  {providers.map((prov) => {
                    const desc = getProviderDescriptor(prov.id);
                    const selected = editingProviderId === prov.id;
                    const catalogModels = getProviderModels(prov.id, prov.models, prov.modelLabels);
                    return (
                      <button
                        type="button"
                        key={prov.id}
                        onClick={() => setEditingProviderId(prov.id)}
                        className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                          selected ? "sapbot-active-chip" : "sapbot-matte-inset hover:border-zinc-500"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full ${
                                prov.available ? "bg-emerald-400" : "bg-slate-600"
                              }`}
                            />
                            <span className="text-xs font-semibold text-white">{prov.displayName}</span>
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-400 uppercase">
                              {desc?.cliName ?? prov.transport}
                            </span>
                            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[9px] text-slate-400">
                              {catalogModels.length} {t("models", "model")}
                            </span>
                            {prov.modelSource === "live" && (
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                                Live
                              </span>
                            )}
                            {prov.modelSource === "cache" && (
                              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                                Cache
                              </span>
                            )}
                            {(prov.accountCount ?? 0) > 1 && (
                              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                                {prov.accountCount ?? 0} {t("accounts", "akun")}
                              </span>
                            )}
                          </div>
                          <span
                            className={`max-w-44 truncate rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              prov.authMethod === "subscription"
                                ? "bg-sky-500/15 text-sky-300"
                                : prov.available
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "text-slate-400"
                            }`}
                          >
                            {prov.activeAccountEmail ??
                              prov.accountLabel ??
                              (prov.available ? t("Connected", "Terhubung") : t("Setup", "Atur"))}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-1 text-[11px] text-slate-400">
                          {prov.note ?? desc?.onboardingDescription ?? ""}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Provider Configuration Editor */}
                {(() => {
                  const activeDesc = getProviderDescriptor(editingProviderId);
                  const activeProv = providers.find((p) => p.id === editingProviderId);
                  return (
                    <div className="sapbot-matte-inset border-t p-4">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-emerald-300">
                              {t("Configure", "Konfigurasi")}{" "}
                              {activeDesc?.displayName ?? activeProv?.displayName ?? editingProviderId}
                            </span>
                            {activeDesc?.subscriptionLabel && (
                              <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                                <ShieldCheck className="h-3 w-3" />
                                {activeDesc.subscriptionLabel}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {activeDesc?.description ?? activeProv?.note ?? ""}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={syncingAccounts}
                            onClick={async () => {
                              setSyncingAccounts(true);
                              try {
                                await window.sapbot.syncProviderAccounts();
                                setProviderAccounts(
                                  await window.sapbot.listProviderAccounts(editingProviderId),
                                );
                                setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
                                if (onRefreshProviders) {
                                  await onRefreshProviders(true);
                                } else {
                                  await onRefreshAutomationData();
                                }
                                notify(
                                  isRemoteLinux
                                    ? t(
                                        "Synced host accounts & live model catalogs.",
                                        "Akun host & katalog model live tersinkron.",
                                      )
                                    : t(
                                        "Synced Mac accounts & live model catalogs.",
                                        "Akun Mac & katalog model live tersinkron.",
                                      ),
                                );
                              } catch (err) {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to sync host accounts.", "Gagal menyinkronkan akun host."),
                                );
                              } finally {
                                setSyncingAccounts(false);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${syncingAccounts ? "animate-spin" : ""}`} />
                            <span>{t("Sync Accounts & Models", "Sinkronkan Akun & Model")}</span>
                          </button>

                          {activeDesc?.loginCommand && (
                            <>
                              <button
                                type="button"
                                disabled={installingProviderId === editingProviderId}
                                onClick={async () => {
                                  setInstallingProviderId(editingProviderId);
                                  try {
                                    const res = await window.sapbot.signInProvider(editingProviderId, {
                                      mode: "browser",
                                      addNewAccount: providerAccounts.length > 0,
                                    });
                                    const flow = res.flow;
                                    if (flow) {
                                      setAuthFlowsByProvider((prev) => ({
                                        ...prev,
                                        [editingProviderId]: flow,
                                      }));
                                    }
                                    notify(res.message.slice(0, 100));
                                    await onRefreshAutomationData();
                                    startAccountPoll(editingProviderId, providerAccounts.length);
                                  } catch (err) {
                                    notify(
                                      err instanceof Error
                                        ? err.message
                                        : t(
                                            "Failed to start browser sign-in.",
                                            "Gagal memulai masuk lewat browser.",
                                          ),
                                    );
                                  } finally {
                                    setInstallingProviderId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30 disabled:opacity-50"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                <span>
                                  {providerAccounts.length > 0
                                    ? t("Add Subscription Account", "Tambah Akun Langganan")
                                    : t("Connect Subscription", "Hubungkan Langganan")}
                                </span>
                              </button>
                              {!isRemoteLinux ? (
                                <button
                                  type="button"
                                  disabled={installingProviderId === editingProviderId}
                                  onClick={async () => {
                                    setInstallingProviderId(editingProviderId);
                                    try {
                                      const res = await window.sapbot.signInProvider(editingProviderId, {
                                        mode: "terminal",
                                        addNewAccount: providerAccounts.length > 0,
                                      });
                                      const flow = res.flow;
                                      if (flow) {
                                        setAuthFlowsByProvider((prev) => ({
                                          ...prev,
                                          [editingProviderId]: flow,
                                        }));
                                      }
                                      notify(res.message.slice(0, 100));
                                      await onRefreshAutomationData();
                                      startAccountPoll(editingProviderId, providerAccounts.length);
                                    } catch (err) {
                                      notify(
                                        err instanceof Error
                                          ? err.message
                                          : t(
                                              "Failed to start terminal sign-in.",
                                              "Gagal memulai masuk lewat terminal.",
                                            ),
                                      );
                                    } finally {
                                      setInstallingProviderId(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                                >
                                  <Terminal className="h-3.5 w-3.5" />
                                  <span>{t("Login via Terminal", "Masuk lewat Terminal")}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const cmd = activeDesc.loginCommand;
                                    if (!cmd) return;
                                    void navigator.clipboard
                                      .writeText(cmd)
                                      .then(() =>
                                        notify(
                                          t(
                                            `Copied CLI command: ${cmd} (run inside VPS Terminal / SSH)`,
                                            `Perintah CLI disalin: ${cmd} (jalankan di Terminal VPS / SSH)`,
                                          ),
                                        ),
                                      )
                                      .catch(() => {});
                                  }}
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                                >
                                  <Terminal className="h-3.5 w-3.5" />
                                  <span>{t("Copy CLI Cmd", "Salin Perintah CLI")}</span>
                                </button>
                              )}
                            </>
                          )}

                          {activeProv?.authMethod === "subscription" &&
                            activeDesc?.logoutCommand &&
                            (confirmSignOutKey === `provider:${editingProviderId}` ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={installingProviderId === editingProviderId}
                                  onClick={async () => {
                                    setInstallingProviderId(editingProviderId);
                                    setConfirmSignOutKey(null);
                                    try {
                                      const res = await window.sapbot.signOutProvider(editingProviderId);
                                      setProviderAccounts(
                                        await window.sapbot.listProviderAccounts(editingProviderId),
                                      );
                                      setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
                                      notify(res.message.slice(0, 100));
                                      await onRefreshAutomationData();
                                    } catch (err) {
                                      notify(
                                        err instanceof Error
                                          ? err.message
                                          : t("Failed to sign out provider.", "Gagal keluar dari penyedia."),
                                      );
                                    } finally {
                                      setInstallingProviderId(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 rounded-xl border border-rose-500/50 bg-rose-600/30 px-2.5 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-600/50 disabled:opacity-50"
                                >
                                  <span>{t("Confirm Sign Out", "Konfirmasi Keluar")}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmSignOutKey(null)}
                                  className="rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
                                >
                                  {t("Cancel", "Batal")}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={installingProviderId === editingProviderId}
                                onClick={() => setConfirmSignOutKey(`provider:${editingProviderId}`)}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-950/40 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-900/50 disabled:opacity-50"
                              >
                                <LogOut className="h-3.5 w-3.5" />
                                <span>{t("Sign Out", "Keluar")}</span>
                              </button>
                            ))}

                          <button
                            type="button"
                            disabled={installingProviderId === editingProviderId}
                            onClick={async () => {
                              setInstallingProviderId(editingProviderId);
                              try {
                                const res = await onInstallCli(editingProviderId);
                                notify(res.output.slice(0, 90));
                              } catch (err) {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to install CLI.", "Gagal memasang CLI."),
                                );
                              } finally {
                                setInstallingProviderId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>
                              {installingProviderId === editingProviderId
                                ? t("Working...", "Memproses...")
                                : t("Install / Update CLI", "Pasang / Perbarui CLI")}
                            </span>
                          </button>

                          {onRemoveCli &&
                            activeProv?.binaryPath &&
                            (confirmSignOutKey === `cli-remove:${editingProviderId}` ? (
                              <span className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={installingProviderId === editingProviderId}
                                  onClick={async () => {
                                    setConfirmSignOutKey(null);
                                    setInstallingProviderId(editingProviderId);
                                    try {
                                      const res = await onRemoveCli(editingProviderId);
                                      notify(res.output.slice(0, 90));
                                    } catch (err) {
                                      notify(
                                        err instanceof Error
                                          ? err.message
                                          : t("Failed to remove CLI.", "Gagal menghapus CLI."),
                                      );
                                    } finally {
                                      setInstallingProviderId(null);
                                    }
                                  }}
                                  className="sapbot-solid-accent rounded-xl bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                                >
                                  {t("Confirm Remove", "Konfirmasi Hapus")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmSignOutKey(null)}
                                  className="rounded-xl border border-slate-700 px-2 py-1.5 text-xs text-slate-400 hover:bg-slate-800"
                                >
                                  {t("Cancel", "Batal")}
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={installingProviderId === editingProviderId}
                                onClick={() => setConfirmSignOutKey(`cli-remove:${editingProviderId}`)}
                                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-900/50 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>{t("Remove CLI", "Hapus CLI")}</span>
                              </button>
                            ))}
                        </div>
                      </div>

                      {authFlowsByProvider[editingProviderId] && (
                        <div className="mb-3">
                          <ProviderAuthFlowCard
                            flow={authFlowsByProvider[editingProviderId] ?? null}
                            onRefresh={() => {
                              void window.sapbot
                                .listProviderAccounts(editingProviderId)
                                .then(setProviderAccounts)
                                .catch(() => {});
                              void onRefreshAutomationData();
                            }}
                            onSubmitted={(updated) => {
                              if (updated) {
                                setAuthFlowsByProvider((prev) => ({
                                  ...prev,
                                  [updated.providerId]: updated,
                                }));
                              }
                            }}
                            onCancelled={() => {
                              setAuthFlowsByProvider((prev) => {
                                const next = { ...prev };
                                delete next[editingProviderId];
                                return next;
                              });
                            }}
                            onDismiss={() => {
                              setAuthFlowsByProvider((prev) => {
                                const next = { ...prev };
                                delete next[editingProviderId];
                                return next;
                              });
                            }}
                            onTerminalFallback={() => {
                              void window.sapbot
                                .signInProvider(editingProviderId, {
                                  mode: "terminal",
                                  addNewAccount: providerAccounts.length > 0,
                                })
                                .then((res) => {
                                  const flow = res.flow;
                                  if (flow) {
                                    setAuthFlowsByProvider((prev) => ({
                                      ...prev,
                                      [editingProviderId]: flow,
                                    }));
                                  }
                                })
                                .catch((err) => {
                                  notify(
                                    err instanceof Error
                                      ? err.message
                                      : t(
                                          "Failed to launch terminal login.",
                                          "Gagal membuka login terminal.",
                                        ),
                                  );
                                });
                            }}
                            onSelectAuthMethod={(authMethodId) => {
                              void window.sapbot
                                .signInProvider(editingProviderId, {
                                  mode: "browser",
                                  addNewAccount: providerAccounts.length > 0,
                                  authMethodId,
                                })
                                .then((res) => {
                                  const flow = res.flow;
                                  if (flow) {
                                    setAuthFlowsByProvider((prev) => ({
                                      ...prev,
                                      [editingProviderId]: flow,
                                    }));
                                  }
                                })
                                .catch((err) => {
                                  notify(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to start authentication.", "Gagal memulai autentikasi."),
                                  );
                                });
                            }}
                          />
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        <div>
                          <div className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                            {t("API Key or vault:<id>", "Kunci API atau vault:<id>")} (
                            {activeDesc?.envKeyName ?? activeProv?.envKeyName ?? t("Optional", "Opsional")})
                          </div>
                          <input
                            aria-label={t("API Key", "Kunci API")}
                            type={apiKeyDraft.startsWith("vault:") ? "text" : "password"}
                            value={apiKeyDraft}
                            onChange={(e) => setApiKeyDraft(e.target.value)}
                            placeholder={t("sk-... or vault:<id>", "sk-... atau vault:<id>")}
                            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                          />
                          {vaultItems.length > 0 && (
                            <select
                              aria-label={t("Use Encrypted Vault Secret", "Pakai Rahasia Encrypted Vault")}
                              value={apiKeyDraft.startsWith("vault:") ? apiKeyDraft : ""}
                              onChange={(e) => {
                                if (e.target.value) setApiKeyDraft(e.target.value);
                              }}
                              className="mt-1.5 w-full rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300"
                            >
                              <option value="">
                                {t(
                                  "— Pick secret from Vault (vault:<id>) —",
                                  "— Pilih rahasia dari Vault (vault:<id>) —",
                                )}
                              </option>
                              {vaultItems.map((item) => (
                                <option key={item.id} value={`vault:${item.id}`}>
                                  vault:{item.id.slice(0, 8)} • {item.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                        <div>
                          <div className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                            {t("Base URL Override", "Timpa URL Dasar")}
                          </div>
                          <input
                            aria-label={t("Base URL Override", "Timpa URL Dasar")}
                            type="text"
                            value={baseUrlDraft}
                            onChange={(e) => setBaseUrlDraft(e.target.value)}
                            placeholder={
                              activeDesc?.defaultBaseUrl ?? activeProv?.defaultBaseUrl ?? "https://api..."
                            }
                            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                          />
                        </div>
                        <div>
                          <div className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                            {t("Default Model", "Model Bawaan")}
                          </div>
                          <input
                            type="text"
                            list="sapbot-default-models-list"
                            aria-label={t("Default Model ID", "ID Model Bawaan")}
                            value={defaultModelDraft}
                            placeholder={activeDesc?.defaultModel ?? activeProv?.defaultModel ?? "model-id"}
                            onChange={(e) => setDefaultModelDraft(e.target.value)}
                            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                          />
                          <datalist id="sapbot-default-models-list">
                            {getProviderModels(
                              editingProviderId,
                              activeProv?.models,
                              activeProv?.modelLabels,
                            ).map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name} ({m.id})
                              </option>
                            ))}
                          </datalist>
                        </div>
                      </div>
                      <div className="mt-3 flex justify-end">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await onSaveCredential({
                                providerId: editingProviderId,
                                apiKey: apiKeyDraft.trim() || undefined,
                                baseUrl: baseUrlDraft.trim() || undefined,
                                defaultModel: defaultModelDraft.trim() || undefined,
                              });
                              setApiKeyDraft("");
                              setProviderAccounts(
                                await window.sapbot.listProviderAccounts(editingProviderId),
                              );
                              notify(
                                t(
                                  `Saved ${editingProviderId} credentials!`,
                                  `Kredensial ${editingProviderId} tersimpan!`,
                                ),
                              );
                            } catch (err) {
                              notify(
                                err instanceof Error
                                  ? err.message
                                  : t(
                                      "Failed to save provider settings.",
                                      "Gagal menyimpan pengaturan penyedia.",
                                    ),
                              );
                            }
                          }}
                          className="sapbot-linear-cta rounded-xl px-4 py-1.5 text-xs font-semibold transition"
                        >
                          {t("Save Provider Settings", "Simpan Pengaturan Penyedia")}
                        </button>
                      </div>

                      {/* Multi-Account Pool & Automatic 429 Failover */}
                      <div className="mt-4 border-t border-slate-800/80 pt-3">
                        <div className="mb-2 flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-300">
                            {t(
                              `Account Pool & Automatic Rate-Limit Rotation (${providerAccounts.length})`,
                              `Kumpulan Akun & Rotasi Otomatis Batas Laju (${providerAccounts.length})`,
                            )}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {t(
                              "Auto-switches on HTTP 429 / quota limit",
                              "Beralih otomatis saat HTTP 429 / batas kuota",
                            )}
                          </span>
                        </div>

                        {providerAccounts.length > 0 && (
                          <div className="mb-2.5 space-y-1.5">
                            {(() => {
                              const usageMap = buildUsageByAccountMap(providerUsageSummary);
                              return providerAccounts.map((acc) => {
                                const stats = getAccountUsageBreakdown(acc, usageMap);
                                const primaryEmail = getAccountPrimaryName(acc);
                                return (
                                  <div
                                    key={acc.id}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs"
                                  >
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span
                                          className={`h-2 w-2 shrink-0 rounded-full ${
                                            acc.isActive
                                              ? "bg-emerald-400"
                                              : acc.cooldownUntil
                                                ? "bg-amber-400"
                                                : "bg-slate-600"
                                          }`}
                                        />
                                        <span className="truncate font-semibold text-slate-100">
                                          {primaryEmail}
                                        </span>
                                        {acc.email && acc.label !== acc.email && (
                                          <span className="text-[10px] text-slate-400">({acc.label})</span>
                                        )}
                                        {acc.plan && (
                                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                                            {acc.plan}
                                          </span>
                                        )}
                                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                                          {acc.authType}
                                        </span>
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2 pl-4 font-mono text-[10px] text-slate-400">
                                        <span>
                                          SapBot: {formatCompactTokens(stats.sapbotTokens)} tok ·{" "}
                                          {formatUsdShort(stats.sapbotCostUsd)} ({stats.sapbotTurns}{" "}
                                          {t("turns", "giliran")})
                                        </span>
                                        {stats.cliTokens > 0 && (
                                          <span className="text-sky-300/90">
                                            CLI: {formatCompactTokens(stats.cliTokens)} tok (
                                            {stats.cliSessions} {t("sessions", "sesi")})
                                          </span>
                                        )}
                                        {stats.quotaUsedPercent !== null && (
                                          <span className="text-amber-300">
                                            {t("Quota:", "Kuota:")} {Math.round(stats.quotaUsedPercent)}%
                                          </span>
                                        )}
                                        {acc.cooldownUntil ? (
                                          <span className="text-rose-300">· {t("cooldown", "jeda")}</span>
                                        ) : null}
                                      </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {!acc.isActive ? (
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            try {
                                              await window.sapbot.activateProviderAccount(acc.id);
                                              setProviderAccounts(
                                                await window.sapbot.listProviderAccounts(editingProviderId),
                                              );
                                              setProviderUsageSummary(
                                                await window.sapbot.getUsageSummary(30),
                                              );
                                              await onRefreshAutomationData();
                                              notify(
                                                t(
                                                  `Activated account ${primaryEmail}`,
                                                  `Akun ${primaryEmail} diaktifkan`,
                                                ),
                                              );
                                            } catch (err) {
                                              notify(
                                                err instanceof Error
                                                  ? err.message
                                                  : t(
                                                      "Failed to activate account.",
                                                      "Gagal mengaktifkan akun.",
                                                    ),
                                              );
                                            }
                                          }}
                                          className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-sky-500/25"
                                        >
                                          {t("Use Now", "Pakai Sekarang")}
                                        </button>
                                      ) : (
                                        <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                          {t("Active", "Aktif")}
                                        </span>
                                      )}
                                      {confirmSignOutKey === `account:${acc.id}` ? (
                                        <div className="inline-flex items-center gap-1">
                                          <button
                                            type="button"
                                            onClick={async () => {
                                              setConfirmSignOutKey(null);
                                              try {
                                                if (acc.authType === "api-key") {
                                                  await window.sapbot.deleteProviderAccount(acc.id);
                                                } else {
                                                  await window.sapbot.signOutProvider(
                                                    editingProviderId,
                                                    acc.id,
                                                  );
                                                }
                                                setProviderAccounts(
                                                  await window.sapbot.listProviderAccounts(editingProviderId),
                                                );
                                                setProviderUsageSummary(
                                                  await window.sapbot.getUsageSummary(30),
                                                );
                                                await onRefreshAutomationData();
                                              } catch (err) {
                                                notify(
                                                  err instanceof Error
                                                    ? err.message
                                                    : t("Failed to remove account.", "Gagal menghapus akun."),
                                                );
                                              }
                                            }}
                                            className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                                          >
                                            {t("Remove?", "Hapus?")}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmSignOutKey(null)}
                                            className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                                          >
                                            {t("Cancel", "Batal")}
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          aria-label={t(
                                            `Remove account ${primaryEmail}`,
                                            `Hapus akun ${primaryEmail}`,
                                          )}
                                          title={t("Remove account", "Hapus akun")}
                                          onClick={() => setConfirmSignOutKey(`account:${acc.id}`)}
                                          className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              });
                            })()}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          {activeDesc?.loginCommand && (
                            <select
                              aria-label={t("Account auth method", "Metode masuk akun")}
                              value={newAccountAuthType}
                              onChange={(e) =>
                                setNewAccountAuthType(e.target.value as "api-key" | "subscription")
                              }
                              className="rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                            >
                              <option value="subscription">
                                {t("Subscription (OAuth)", "Langganan (OAuth)")}
                              </option>
                              <option value="api-key">{t("API Key", "Kunci API")}</option>
                            </select>
                          )}
                          <input
                            aria-label={t("Account label", "Label akun")}
                            type="text"
                            value={newAccountLabel}
                            onChange={(e) => setNewAccountLabel(e.target.value)}
                            placeholder={
                              newAccountAuthType === "subscription"
                                ? t("Account label (optional)", "Label akun (opsional)")
                                : t("Account label (e.g. Work Key #2)", "Label akun (mis. Kunci Kerja #2)")
                            }
                            className="w-44 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                          />
                          {newAccountAuthType === "api-key" || !activeDesc?.loginCommand ? (
                            <>
                              <input
                                aria-label={t("API key or Vault reference", "Kunci API atau referensi Vault")}
                                type={newAccountSecret.startsWith("vault:") ? "text" : "password"}
                                value={newAccountSecret}
                                onChange={(e) => setNewAccountSecret(e.target.value)}
                                placeholder={t(
                                  "API Key / Token or vault:<id>",
                                  "Kunci API / Token atau vault:<id>",
                                )}
                                className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                              />
                              {vaultItems.length > 0 && (
                                <select
                                  aria-label={t(
                                    "Pick Vault secret for account",
                                    "Pilih rahasia Vault untuk akun",
                                  )}
                                  value={newAccountSecret.startsWith("vault:") ? newAccountSecret : ""}
                                  onChange={(e) => {
                                    if (e.target.value) setNewAccountSecret(e.target.value);
                                  }}
                                  className="w-40 rounded-xl border border-slate-800 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-300"
                                >
                                  <option value="">{t("Vault...", "Vault...")}</option>
                                  {vaultItems.map((item) => (
                                    <option key={item.id} value={`vault:${item.id}`}>
                                      {item.label}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <button
                                type="button"
                                disabled={!newAccountLabel.trim() || !newAccountSecret.trim()}
                                onClick={async () => {
                                  try {
                                    await window.sapbot.createProviderAccount({
                                      providerId: editingProviderId,
                                      label: newAccountLabel.trim(),
                                      authType: "api-key",
                                      apiKey: newAccountSecret.trim(),
                                      priority: 0,
                                      activate: true,
                                    });
                                    setNewAccountLabel("");
                                    setNewAccountSecret("");
                                    setProviderAccounts(
                                      await window.sapbot.listProviderAccounts(editingProviderId),
                                    );
                                    setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
                                    await onRefreshAutomationData();
                                    notify(
                                      t(
                                        "Added backup account to pool!",
                                        "Akun cadangan ditambahkan ke kumpulan!",
                                      ),
                                    );
                                  } catch (err) {
                                    notify(
                                      err instanceof Error
                                        ? err.message
                                        : t(
                                            "Failed to add backup account.",
                                            "Gagal menambahkan akun cadangan.",
                                          ),
                                    );
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-40"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {t("Add Account", "Tambah Akun")}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={installingProviderId === editingProviderId}
                              onClick={async () => {
                                setInstallingProviderId(editingProviderId);
                                try {
                                  const res = await window.sapbot.signInProvider(editingProviderId, {
                                    mode: "browser",
                                    addNewAccount: true,
                                    label: newAccountLabel.trim() || undefined,
                                  });
                                  const flow = res.flow;
                                  if (flow) {
                                    setAuthFlowsByProvider((prev) => ({
                                      ...prev,
                                      [editingProviderId]: flow,
                                    }));
                                  }
                                  setNewAccountLabel("");
                                  notify(res.message.slice(0, 100));
                                  startAccountPoll(editingProviderId, providerAccounts.length);
                                } catch (err) {
                                  notify(
                                    err instanceof Error
                                      ? err.message
                                      : t(
                                          "Failed to sign in isolated account.",
                                          "Gagal masuk akun terisolasi.",
                                        ),
                                  );
                                } finally {
                                  setInstallingProviderId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30 disabled:opacity-40"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              {t("Sign In Isolated Account (OAuth)", "Masuk Akun Terisolasi (OAuth)")}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </SettingsCardGroup>

              {/* Local Server Probes (Ollama, LM Studio, vLLM) */}
              <SettingsCardGroup
                title={t(
                  "Local Model Server Probes (Ollama · LM Studio · vLLM)",
                  "Pemeriksaan Server Model Lokal (Ollama · LM Studio · vLLM)",
                )}
              >
                <div className="p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-400">
                      {t(
                        "Automatically detect local inference servers running on localhost.",
                        "Deteksi otomatis server inferensi lokal yang berjalan di localhost.",
                      )}
                    </p>
                    <button
                      type="button"
                      disabled={probingLocal}
                      onClick={() => void handleRunLocalProbe()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${probingLocal ? "animate-spin" : ""}`} />
                      <span>
                        {probingLocal
                          ? t("Probing...", "Memeriksa...")
                          : t("Probe Local Servers", "Periksa Server Lokal")}
                      </span>
                    </button>
                  </div>
                  {localProbes.length > 0 ? (
                    <div className="space-y-2">
                      {localProbes.map((probe) => (
                        <div
                          key={probe.id}
                          className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-slate-200">{probe.name}</div>
                            <div className="font-mono text-[10px] text-slate-500">{probe.url}</div>
                          </div>
                          <div className="text-right">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                probe.online
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-slate-800 text-slate-400"
                              }`}
                            >
                              {probe.online
                                ? `${t("Online", "Daring")} (${probe.latencyMs ?? 0}ms)`
                                : t("Offline", "Luring")}
                            </span>
                            {probe.models.length > 0 ? (
                              <div className="mt-1 text-[10px] text-slate-400">
                                {probe.models.slice(0, 3).join(", ")}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </SettingsCardGroup>

              {/* Custom OpenAI-Compatible Providers & Custom ACP Agents */}
              <SettingsCardGroup
                title={t(
                  "Custom OpenAI Endpoints & ACP Command Agents",
                  "Endpoint OpenAI Kustom & Agen Perintah ACP",
                )}
              >
                <div className="space-y-4 p-4">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      aria-label={t("Custom provider name", "Nama penyedia kustom")}
                      type="text"
                      value={customProvName}
                      onChange={(e) => setCustomProvName(e.target.value)}
                      placeholder={t("Provider Name (e.g. Together AI)", "Nama Penyedia (mis. Together AI)")}
                      className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                    />
                    <input
                      aria-label={t("Custom provider base URL", "URL dasar penyedia kustom")}
                      type="text"
                      value={customProvUrl}
                      onChange={(e) => setCustomProvUrl(e.target.value)}
                      placeholder="https://api.together.xyz/v1"
                      className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                    />
                    <input
                      aria-label={t("Custom provider API key", "Kunci API penyedia kustom")}
                      type="password"
                      value={customProvApiKey}
                      onChange={(e) => setCustomProvApiKey(e.target.value)}
                      placeholder={t("API Key (stored encrypted)", "Kunci API (tersimpan terenkripsi)")}
                      className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                    />
                    <div className="flex min-w-0 gap-2">
                      <input
                        aria-label={t("Custom provider default model", "Model bawaan penyedia kustom")}
                        type="text"
                        value={customProvModel}
                        onChange={(e) => setCustomProvModel(e.target.value)}
                        placeholder={t("Default model", "Model bawaan")}
                        className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (!customProvName.trim() || !customProvUrl.trim()) return;
                          try {
                            const newId = `custom-${crypto.randomUUID().slice(0, 8)}`;
                            const mod = customProvModel.trim() || "gpt-4o";
                            const next = [
                              ...serverSettings.customProviders,
                              {
                                id: newId,
                                name: customProvName.trim(),
                                baseUrl: customProvUrl.trim(),
                                apiKeyHasValue: Boolean(customProvApiKey.trim()),
                                defaultModel: mod,
                                models: [mod],
                              },
                            ];
                            await onUpdateServer({ customProviders: next });
                            if (customProvApiKey.trim()) {
                              await onSaveCredential({
                                providerId: newId,
                                apiKey: customProvApiKey.trim(),
                                baseUrl: customProvUrl.trim(),
                                defaultModel: mod,
                              });
                            }
                            await onRefreshAutomationData();
                            setCustomProvName("");
                            setCustomProvUrl("");
                            setCustomProvApiKey("");
                            notify(
                              t("Added custom provider endpoint!", "Endpoint penyedia kustom ditambahkan!"),
                            );
                          } catch (err) {
                            notify(
                              err instanceof Error
                                ? err.message
                                : t("Failed to add custom provider.", "Gagal menambahkan penyedia kustom."),
                            );
                          }
                        }}
                        className="shrink-0 whitespace-nowrap rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C]"
                      >
                        {t("Add", "Tambah")}
                      </button>
                    </div>
                  </div>

                  {serverSettings.customProviders.map((cp) => (
                    <div
                      key={cp.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-slate-200">{cp.name}</span>
                        <span className="ml-2 break-all font-mono text-[11px] text-slate-400">
                          {cp.baseUrl}
                        </span>
                      </div>
                      {confirmSignOutKey === `custom-prov:${cp.id}` ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmSignOutKey(null);
                              try {
                                await onUpdateServer({
                                  customProviders: serverSettings.customProviders.filter(
                                    (x) => x.id !== cp.id,
                                  ),
                                });
                                await onRefreshAutomationData();
                              } catch (err) {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : t(
                                        "Failed to remove custom provider.",
                                        "Gagal menghapus penyedia kustom.",
                                      ),
                                );
                              }
                            }}
                            className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                          >
                            {t("Delete?", "Hapus?")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmSignOutKey(null)}
                            className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={t(
                            `Delete custom provider ${cp.name}`,
                            `Hapus penyedia kustom ${cp.name}`,
                          )}
                          onClick={() => setConfirmSignOutKey(`custom-prov:${cp.id}`)}
                          className="text-rose-400 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}

                  <div className="border-t border-slate-800 pt-3">
                    <div className="mb-2 text-xs font-semibold text-slate-300">
                      {t("Custom ACP Command Agents", "Agen Perintah ACP Kustom")}
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[12rem_minmax(0,1fr)_auto]">
                      <input
                        aria-label={t("Custom ACP agent name", "Nama agen ACP kustom")}
                        type="text"
                        value={acpName}
                        onChange={(e) => setAcpName(e.target.value)}
                        placeholder={t(
                          "Agent Label (e.g. My Custom ACP)",
                          "Label Agen (mis. ACP Kustom Saya)",
                        )}
                        className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                      />
                      <input
                        aria-label={t("Custom ACP executable command", "Perintah eksekusi ACP kustom")}
                        type="text"
                        value={acpCommand}
                        onChange={(e) => setAcpCommand(e.target.value)}
                        placeholder={t(
                          "Executable command (e.g. /usr/local/bin/my-agent --acp)",
                          "Perintah eksekusi (mis. /usr/local/bin/my-agent --acp)",
                        )}
                        className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (!acpName.trim() || !acpCommand.trim()) return;
                          try {
                            const next = [
                              ...serverSettings.customAcpAgents,
                              {
                                id: `acp-${crypto.randomUUID().slice(0, 8)}`,
                                name: acpName.trim(),
                                command: acpCommand.trim(),
                                args: [],
                                workingDirectory: "",
                              },
                            ];
                            await onUpdateServer({ customAcpAgents: next });
                            await onRefreshAutomationData();
                            setAcpName("");
                            setAcpCommand("");
                            notify(t("Added custom ACP agent!", "Agen ACP kustom ditambahkan!"));
                          } catch (err) {
                            notify(
                              err instanceof Error
                                ? err.message
                                : t("Failed to add custom ACP agent.", "Gagal menambahkan agen ACP kustom."),
                            );
                          }
                        }}
                        className="shrink-0 whitespace-nowrap rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C]"
                      >
                        {t("Add ACP", "Tambah ACP")}
                      </button>
                    </div>
                    {serverSettings.customAcpAgents.map((item) => (
                      <div
                        key={item.id}
                        className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-slate-200">{item.name}</span>
                          <span className="ml-2 break-all font-mono text-[11px] text-emerald-400">
                            {item.command}
                          </span>
                        </div>
                        {confirmSignOutKey === `custom-acp:${item.id}` ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                setConfirmSignOutKey(null);
                                try {
                                  await onUpdateServer({
                                    customAcpAgents: serverSettings.customAcpAgents.filter(
                                      (x) => x.id !== item.id,
                                    ),
                                  });
                                  await onRefreshAutomationData();
                                } catch (err) {
                                  notify(
                                    err instanceof Error
                                      ? err.message
                                      : t(
                                          "Failed to remove custom ACP agent.",
                                          "Gagal menghapus agen ACP kustom.",
                                        ),
                                  );
                                }
                              }}
                              className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                            >
                              {t("Delete?", "Hapus?")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmSignOutKey(null)}
                              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={t(
                              `Delete custom ACP agent ${item.name}`,
                              `Hapus agen ACP kustom ${item.name}`,
                            )}
                            onClick={() => setConfirmSignOutKey(`custom-acp:${item.id}`)}
                            className="text-rose-400 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </SettingsCardGroup>

              {/* Hidden Models Visibility Toggle */}
              <SettingsCardGroup
                title={t(
                  "Visible / Hidden Models in Picker",
                  "Model Terlihat / Tersembunyi di Pemilih Model",
                )}
              >
                <div className="space-y-2 p-4 text-xs">
                  <p className="text-slate-400">
                    {t(
                      "Uncheck models to hide them from the agent model picker dropdown. Currently hidden:",
                      "Hapus centang model untuk menyembunyikannya dari daftar pilih model agen. Saat ini tersembunyi:",
                    )}{" "}
                    <span className="font-semibold text-amber-300">{serverSettings.hiddenModels.length}</span>
                  </p>
                  <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto md:grid-cols-2">
                    {providers.flatMap((prov) =>
                      getProviderModels(prov.id, prov.models, prov.modelLabels).map((m) => {
                        const key = `${prov.id}:${m.id}`;
                        const hidden =
                          serverSettings.hiddenModels.includes(key) ||
                          serverSettings.hiddenModels.includes(m.id);
                        return (
                          <label
                            key={key}
                            className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 hover:border-slate-700"
                          >
                            <span className="min-w-0 truncate pr-2">
                              <span className="font-medium text-slate-200">{m.name}</span>{" "}
                              <span className="font-mono text-[10px] text-slate-500">
                                ({prov.displayName})
                              </span>
                            </span>
                            <input
                              type="checkbox"
                              checked={!hidden}
                              onChange={() => {
                                const next = hidden
                                  ? serverSettings.hiddenModels.filter((x) => x !== key && x !== m.id)
                                  : [...serverSettings.hiddenModels, key];
                                void onUpdateServer({ hiddenModels: next });
                              }}
                              className="h-3.5 w-3.5 accent-emerald-500"
                            />
                          </label>
                        );
                      }),
                    )}
                  </div>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "mcp" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t("Add MCP Server (STDIO or HTTP)", "Tambah Server MCP (STDIO atau HTTP)")}
              >
                <div className="space-y-3 p-4">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      aria-label={t("MCP server name", "Nama server MCP")}
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder={t(
                        "Server Name (e.g. Filesystem / Postgres)",
                        "Nama Server (mis. Filesystem / Postgres)",
                      )}
                      className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                    />
                    <select
                      aria-label={t("MCP transport", "Transpor MCP")}
                      value={mcpTransport}
                      onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
                      className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                    >
                      <option value="stdio">{t("STDIO Process", "Proses STDIO")}</option>
                      <option value="http">{t("HTTP JSON-RPC", "HTTP JSON-RPC")}</option>
                    </select>
                    {mcpTransport === "stdio" ? (
                      <input
                        type="text"
                        aria-label={t("MCP command", "Perintah MCP")}
                        value={mcpCommand}
                        onChange={(e) => setMcpCommand(e.target.value)}
                        placeholder={t("Command (e.g. npx)", "Perintah (mis. npx)")}
                        className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                      />
                    ) : (
                      <input
                        type="text"
                        aria-label={t("MCP URL", "URL MCP")}
                        value={mcpUrl}
                        onChange={(e) => setMcpUrl(e.target.value)}
                        placeholder="http://localhost:8080/mcp"
                        className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                      />
                    )}
                  </div>
                  {mcpTransport === "stdio" ? (
                    <input
                      type="text"
                      aria-label={t("MCP arguments", "Argumen MCP")}
                      value={mcpArgs}
                      onChange={(e) => setMcpArgs(e.target.value)}
                      placeholder={t(
                        "Arguments space-separated (e.g. -y @modelcontextprotocol/server-filesystem ~/Workspace)",
                        "Argumen dipisah spasi (mis. -y @modelcontextprotocol/server-filesystem ~/Workspace)",
                      )}
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                    />
                  ) : null}
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!mcpName.trim()) {
                          notify(t("Server name is required.", "Nama server wajib diisi."));
                          return;
                        }
                        if (mcpTransport === "stdio" && !mcpCommand.trim()) {
                          notify(
                            t("Command is required for stdio MCP.", "Perintah wajib diisi untuk MCP stdio."),
                          );
                          return;
                        }
                        if (mcpTransport === "http" && !mcpUrl.trim()) {
                          notify(t("URL is required for HTTP MCP.", "URL wajib diisi untuk MCP HTTP."));
                          return;
                        }
                        const parsedArgs: string[] = [];
                        if (mcpTransport === "stdio" && mcpArgs.trim()) {
                          const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
                          for (const match of mcpArgs.matchAll(re)) {
                            const token = match[1] ?? match[2] ?? match[3] ?? "";
                            if (token) parsedArgs.push(token);
                          }
                        }
                        try {
                          await window.sapbot.createMcpServer({
                            name: mcpName.trim(),
                            transport: mcpTransport,
                            command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
                            args: parsedArgs,
                            env: {},
                            url: mcpTransport === "http" ? mcpUrl.trim() : null,
                            headers: {},
                            enabled: true,
                          });
                          setMcpName("");
                          setMcpCommand("");
                          setMcpArgs("");
                          setMcpUrl("");
                          await onRefreshAutomationData();
                          notify(t("MCP Server registered & probed!", "Server MCP terdaftar & diuji!"));
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to add MCP server", "Gagal menambahkan server MCP"),
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{t("Add MCP Server", "Tambah Server MCP")}</span>
                    </button>
                  </div>
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup
                title={t(
                  `Connected MCP Servers (${mcpServers.length})`,
                  `Server MCP Terhubung (${mcpServers.length})`,
                )}
              >
                <div className="space-y-2 p-4">
                  {mcpServers.map((srv) => {
                    const isExpanded = Boolean(expandedMcpIds[srv.id]);
                    const isDeferred = srv.tools.length > 8;
                    return (
                      <div
                        key={srv.id}
                        className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <BrandIcon
                              name={srv.name}
                              size="sm"
                              fallbackColor={srv.status === "connected" ? "#2CE58B" : "#71717A"}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-white">{srv.name}</span>
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 uppercase">
                                  {srv.transport}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    srv.status === "connected"
                                      ? "bg-emerald-500/20 text-emerald-300"
                                      : "bg-slate-800 text-slate-400"
                                  }`}
                                >
                                  {srv.status === "connected" ? t("connected", "terhubung") : srv.status} ·{" "}
                                  {srv.tools.length} {t("tools", "alat")}
                                </span>
                                {isDeferred ? (
                                  <span
                                    title={t(
                                      "Overflow tools beyond 8 are deferred and unlocked on demand via tool_search.",
                                      "Alat di atas 8 ditunda dan dibuka sesuai kebutuhan lewat tool_search.",
                                    )}
                                    className="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300"
                                  >
                                    {t("tool_search deferred", "tool_search ditunda")}
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-1 truncate font-mono text-[11px] text-slate-400">
                                {srv.transport === "stdio" ? `${srv.command} ${srv.args.join(" ")}` : srv.url}
                              </div>
                              {srv.lastError ? (
                                <div className="mt-1 text-[11px] text-rose-400">{srv.lastError}</div>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {srv.tools.length > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMcpIds((prev) => ({
                                    ...prev,
                                    [srv.id]: !prev[srv.id],
                                  }))
                                }
                                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                              >
                                {isExpanded
                                  ? t("Hide tools", "Sembunyikan alat")
                                  : t(`Tools (${srv.tools.length})`, `Alat (${srv.tools.length})`)}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await window.sapbot.probeMcpServer(srv.id);
                                  await onRefreshAutomationData();
                                  notify(t(`Probed ${srv.name}`, `Berhasil memeriksa ${srv.name}`));
                                } catch (err) {
                                  notify(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to probe MCP server.", "Gagal memeriksa server MCP."),
                                  );
                                }
                              }}
                              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                            >
                              {t("Probe", "Uji")}
                            </button>
                            {confirmSignOutKey === `mcp:${srv.id}` ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setConfirmSignOutKey(null);
                                    try {
                                      await window.sapbot.deleteMcpServer(srv.id);
                                      await onRefreshAutomationData();
                                    } catch (err) {
                                      notify(
                                        err instanceof Error
                                          ? err.message
                                          : t("Failed to delete MCP server.", "Gagal menghapus server MCP."),
                                      );
                                    }
                                  }}
                                  className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                                >
                                  {t("Delete?", "Hapus?")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmSignOutKey(null)}
                                  className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                                >
                                  {t("Cancel", "Batal")}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={t(`Delete ${srv.name}`, `Hapus ${srv.name}`)}
                                onClick={() => setConfirmSignOutKey(`mcp:${srv.id}`)}
                                className="rounded-lg p-1 text-rose-400 hover:bg-rose-500/15"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        {isExpanded && srv.tools.length > 0 ? (
                          <div className="mt-2.5 max-h-48 space-y-1.5 overflow-y-auto border-t border-slate-800/80 pt-2.5">
                            {srv.tools.map((tool, idx) => (
                              <div
                                key={`${srv.id}-${tool.name}`}
                                className="flex items-start justify-between gap-2 rounded-lg border border-slate-800/60 bg-slate-900/60 px-2.5 py-1.5"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-[11px] font-semibold text-emerald-300">
                                      {tool.name}
                                    </span>
                                    {idx >= 8 ? (
                                      <span className="rounded bg-amber-500/15 px-1 py-0.5 font-mono text-[9px] text-amber-300">
                                        deferred
                                      </span>
                                    ) : null}
                                  </div>
                                  {tool.description ? (
                                    <p className="mt-0.5 text-[10.5px] leading-snug text-slate-400">
                                      {tool.description}
                                    </p>
                                  ) : null}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                  {mcpServers.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {t("No MCP servers configured yet.", "Belum ada server MCP yang dikonfigurasi.")}
                    </p>
                  ) : null}
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "vault" ? (
            <VaultSettingsSection
              agents={agents}
              vaultItems={vaultItems}
              onRefreshData={onRefreshAutomationData}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "desktop" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t(
                  "Remote Desktop & Screen Sharing Policies",
                  "Kebijakan Desktop Jarak Jauh & Berbagi Layar",
                )}
              >
                <SettingsSwitchRow
                  title={t(
                    "Allow remote screen inspection from paired mobile devices",
                    "Izinkan inspeksi layar jarak jauh dari perangkat seluler tertaut",
                  )}
                  description={
                    isRemoteLinux
                      ? t(
                          "Let your paired devices view live VPS desktop frames and send pointer/keyboard input over the encrypted bridge.",
                          "Izinkan perangkat tertaut melihat frame desktop VPS langsung dan mengirim input kursor/papan ketik melalui bridge terenkripsi.",
                        )
                      : t(
                          "Let your paired iPhone/Android view live macOS frames and send pointer/keyboard input over the encrypted LAN or Tailscale bridge.",
                          "Izinkan iPhone/Android tertaut melihat frame macOS langsung dan mengirim input kursor/papan ketik melalui LAN terenkripsi atau bridge Tailscale.",
                        )
                  }
                  checked={serverSettings.remoteDesktopEnabled}
                  onChange={async (checked) => {
                    try {
                      await onUpdateServer({ remoteDesktopEnabled: checked });
                      void window.sapbot
                        .getRemoteDesktopStatus(rdTarget)
                        .then(setRemoteDesktopStatus)
                        .catch(() => {});
                    } catch (err) {
                      notify(
                        err instanceof Error
                          ? err.message
                          : t(
                              "Failed to update Remote Desktop policy (Admin PIN may be required).",
                              "Gagal memperbarui kebijakan Layar Remote (mungkin memerlukan PIN Admin).",
                            ),
                      );
                    }
                  }}
                />
                <SettingsSwitchRow
                  title={t(
                    "Require confirmation before remote GUI control",
                    "Wajibkan konfirmasi sebelum kendali GUI jarak jauh",
                  )}
                  description={
                    isRemoteLinux
                      ? t(
                          "Require explicit approval before allowing an interactive remote desktop session to start on this host.",
                          "Wajibkan persetujuan sebelum mengizinkan sesi kendali desktop jarak jauh dimulai di host ini.",
                        )
                      : t(
                          "Show an approval prompt on this Mac before allowing a remote session to start.",
                          "Tampilkan dialog persetujuan di Mac ini sebelum mengizinkan sesi jarak jauh dimulai.",
                        )
                  }
                  checked={serverSettings.remoteControlRequireApproval}
                  onChange={async (checked) => {
                    try {
                      await onUpdateServer({ remoteControlRequireApproval: checked });
                      void window.sapbot
                        .getRemoteDesktopStatus(rdTarget)
                        .then(setRemoteDesktopStatus)
                        .catch(() => {});
                    } catch (err) {
                      notify(
                        err instanceof Error
                          ? err.message
                          : t(
                              "Failed to update remote approval policy (Admin PIN may be required).",
                              "Gagal memperbarui kebijakan persetujuan remote (mungkin memerlukan PIN Admin).",
                            ),
                      );
                    }
                  }}
                />
              </SettingsCardGroup>

              <SettingsCardGroup
                title={t(
                  "Connected Displays & Live Host Capture",
                  "Layar Terhubung & Tangkapan Host Langsung",
                )}
              >
                <div className="space-y-4 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-400">
                      {remoteDesktopStatus
                        ? t(
                            `${remoteDesktopStatus.displays.length} display(s) detected • ${remoteDesktopStatus.sessions.length} active session(s)`,
                            `${remoteDesktopStatus.displays.length} layar terdeteksi • ${remoteDesktopStatus.sessions.length} sesi aktif`,
                          )
                        : t(
                            "Inspect connected displays and test JPEG screen capture or open the live peek & control view.",
                            "Periksa layar yang terhubung dan uji tangkapan layar JPEG atau buka tampilan intip & kendali langsung.",
                          )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {rdTarget === "host" && onOpenRemoteDesktop ? (
                        <button
                          type="button"
                          onClick={onOpenRemoteDesktop}
                          className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
                        >
                          {t("Peek & Control Screen", "Intip & Kendalikan Layar")}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={remoteDesktopLoading}
                        onClick={async () => {
                          setRemoteDesktopLoading(true);
                          try {
                            const status = await window.sapbot.getRemoteDesktopStatus(rdTarget);
                            setRemoteDesktopStatus(status);
                            notify(
                              t("Remote Desktop status refreshed.", "Status Desktop Jarak Jauh diperbarui."),
                            );
                          } catch (err) {
                            notify(
                              err instanceof Error
                                ? err.message
                                : t(
                                    "Failed to refresh Remote Desktop status.",
                                    "Gagal memperbarui status Desktop Jarak Jauh.",
                                  ),
                            );
                          } finally {
                            setRemoteDesktopLoading(false);
                          }
                        }}
                        className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                      >
                        {t("Refresh Status", "Muat Ulang Status")}
                      </button>
                      <button
                        type="button"
                        disabled={remoteDesktopLoading}
                        onClick={async () => {
                          setRemoteDesktopLoading(true);
                          try {
                            const [status, frame] = await Promise.all([
                              window.sapbot.getRemoteDesktopStatus(rdTarget),
                              window.sapbot.testRemoteDesktopFrame(undefined, rdTarget),
                            ]);
                            setRemoteDesktopStatus(status);
                            setRemoteDesktopPreview(frame);
                            notify(
                              t(
                                `Captured ${frame.width}x${frame.height} JPEG frame.`,
                                `Berhasil menangkap frame JPEG ${frame.width}x${frame.height}.`,
                              ),
                            );
                          } catch (err) {
                            notify(
                              err instanceof Error
                                ? err.message
                                : t("Screen capture failed.", "Tangkapan layar gagal."),
                            );
                          } finally {
                            setRemoteDesktopLoading(false);
                          }
                        }}
                        className="rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-50"
                      >
                        {remoteDesktopLoading
                          ? t("Capturing...", "Menangkap...")
                          : t("Test Live Capture", "Uji Tangkapan Langsung")}
                      </button>
                    </div>
                  </div>

                  {remoteDesktopStatus && remoteDesktopStatus.displays.length > 0 ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {remoteDesktopStatus.displays.map((disp) => (
                        <div
                          key={disp.id}
                          className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2 font-semibold text-slate-100">
                            <span>{disp.name}</span>
                            {disp.isPrimary ? (
                              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                                {t("Primary", "Utama")}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 font-mono text-[11px] text-slate-400">
                            {disp.width}x{disp.height} • {t("scale", "skala")} {disp.scaleFactor}x •{" "}
                            {t("origin", "asal")} ({disp.x}, {disp.y})
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {remoteDesktopStatus && remoteDesktopStatus.sessions.length > 0 ? (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        {t("Active Remote Sessions", "Sesi Jarak Jauh Aktif")}
                      </div>
                      {remoteDesktopStatus.sessions.map((sess) => (
                        <div
                          key={sess.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                        >
                          <div>
                            <div className="font-semibold text-slate-100">{sess.clientName}</div>
                            <div className="font-mono text-[11px] text-slate-400">
                              {t("Display", "Layar")} {sess.displayId} • {sess.fps} FPS • {sess.maxWidth}px
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await window.sapbot.closeRemoteDesktopSession(sess.id);
                                const updated = await window.sapbot.getRemoteDesktopStatus(rdTarget);
                                setRemoteDesktopStatus(updated);
                                notify(
                                  t(
                                    `Disconnected remote session "${sess.clientName}".`,
                                    `Sesi jarak jauh "${sess.clientName}" diputuskan.`,
                                  ),
                                );
                              } catch (err) {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : t(
                                        "Failed to disconnect remote session.",
                                        "Gagal memutuskan sesi jarak jauh.",
                                      ),
                                );
                              }
                            }}
                            className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                          >
                            {t("Disconnect", "Putuskan")}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {remoteDesktopPreview ? (
                    <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950 p-3">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>
                          {t("Preview Display", "Pratinjau Layar")} {remoteDesktopPreview.displayId} (
                          {remoteDesktopPreview.width}x{remoteDesktopPreview.height})
                        </span>
                        <span>{Math.round(remoteDesktopPreview.byteLength / 1024)} KB JPEG</span>
                      </div>
                      <img
                        src={`data:image/jpeg;base64,${remoteDesktopPreview.imageBase64}`}
                        alt={t("Live Mac screen preview", "Pratinjau layar Mac langsung")}
                        className="max-h-72 w-full rounded-lg border border-slate-800 object-contain"
                      />
                    </div>
                  ) : null}
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "browser-profiles" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t("Named Browser Profiles & Proxy Routing", "Profil Peramban Bernama & Rute Proksi")}
              >
                <div className="space-y-3 p-4">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      aria-label={t("Browser profile name", "Nama profil peramban")}
                      value={profileNameDraft}
                      onChange={(e) => setProfileNameDraft(e.target.value)}
                      placeholder={t(
                        "Profile Name (e.g. Trading / Social Media)",
                        "Nama Profil (mis. Trading / Media Sosial)",
                      )}
                      className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                    />
                    <input
                      type="text"
                      aria-label={t("Optional proxy URL", "URL proksi opsional")}
                      value={profileProxyDraft}
                      onChange={(e) => setProfileProxyDraft(e.target.value)}
                      placeholder={t(
                        "Optional Proxy (http://127.0.0.1:7890)",
                        "Proksi Opsional (http://127.0.0.1:7890)",
                      )}
                      className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        aria-label={t("Optional User-Agent override", "User-Agent kustom opsional")}
                        value={profileUserAgentDraft}
                        onChange={(e) => setProfileUserAgentDraft(e.target.value)}
                        placeholder={t("Optional User-Agent override", "User-Agent kustom (opsional)")}
                        className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!profileNameDraft.trim()) return;
                          const next = [
                            ...serverSettings.browserProfiles,
                            {
                              id: crypto.randomUUID(),
                              name: profileNameDraft.trim(),
                              proxyUrl: profileProxyDraft.trim(),
                              userAgent: profileUserAgentDraft.trim(),
                              createdAt: new Date().toISOString(),
                            },
                          ];
                          void onUpdateServer({ browserProfiles: next });
                          setProfileNameDraft("");
                          setProfileProxyDraft("");
                          setProfileUserAgentDraft("");
                          notify(t("Browser profile created!", "Profil peramban berhasil dibuat!"));
                        }}
                        className="shrink-0 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C]"
                      >
                        {t("Add Profile", "Tambah Profil")}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2">
                    {serverSettings.browserProfiles.map((prof) => (
                      <div
                        key={prof.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-200">{prof.name}</div>
                          <div className="truncate font-mono text-[10px] text-slate-400">
                            {prof.proxyUrl
                              ? `${t("Proxy", "Proksi")}: ${prof.proxyUrl}`
                              : t(
                                  "Direct connection · Isolated cookie jar",
                                  "Koneksi langsung · Cookie terisolasi",
                                )}
                          </div>
                          {prof.userAgent ? (
                            <div className="mt-0.5 truncate font-mono text-[10px] text-sky-400">
                              UA: {prof.userAgent}
                            </div>
                          ) : null}
                        </div>
                        {confirmSignOutKey === `profile:${prof.id}` ? (
                          <div className="inline-flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmSignOutKey(null);
                                void onUpdateServer({
                                  browserProfiles: serverSettings.browserProfiles.filter(
                                    (p) => p.id !== prof.id,
                                  ),
                                });
                              }}
                              className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                            >
                              {t("Delete?", "Hapus?")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmSignOutKey(null)}
                              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={t(`Delete profile ${prof.name}`, `Hapus profil ${prof.name}`)}
                            onClick={() => setConfirmSignOutKey(`profile:${prof.id}`)}
                            className="shrink-0 text-rose-400 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup
                title={t(
                  "Browser Proxy Relays (HTTP / HTTPS / SOCKS5)",
                  "Relay Proksi Peramban (HTTP / HTTPS / SOCKS5)",
                )}
              >
                <div className="p-4">
                  <BrowserProxiesPanel onNotify={notify} />
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "connectors" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t(
                  "Enterprise Connectors & External Password Managers",
                  "Konektor Enterprise & Pengelola Kata Sandi Eksternal",
                )}
              >
                <div className="p-4">
                  <ConnectorsPanel
                    isRemote={isRemote}
                    macNodeConnected={Boolean(macNodeStatus?.connected)}
                    macNodeAppleAllowed={Boolean(macNodeStatus?.allowAppleAutomation)}
                    onNotify={notify}
                  />
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "storage" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t(
                  "Machine Resources & Workspace Disk Usage",
                  "Sumber Daya Mesin & Penggunaan Disk Ruang Kerja",
                )}
              >
                <div className="space-y-3 p-4 text-xs">
                  {metrics ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">
                          {t("Processor", "Prosesor")}
                        </div>
                        <div className="mt-1 font-semibold text-slate-100">{metrics.cpuModel}</div>
                        <div className="text-[11px] text-emerald-400">
                          {metrics.cpuCores} {t("cores", "inti")} · {t("Load", "Beban")} {metrics.loadAvg1m}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">
                          {t("Memory (RAM)", "Memori (RAM)")}
                        </div>
                        <div className="mt-1 font-semibold text-slate-100">
                          {metrics.usedMemoryPercent}% {t("used of", "terpakai dari")} {metrics.totalMemoryGb}{" "}
                          GB
                        </div>
                        <div className="text-[11px] text-sky-400">
                          {metrics.freeMemoryGb} GB {t("free", "tersedia")}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                        <div className="text-[10px] text-slate-400 uppercase">
                          {t("Workspace Files", "Berkas Ruang Kerja")}
                        </div>
                        <div className="mt-1 font-semibold text-slate-100">
                          {(metrics.workspaceDiskBytes / 1024).toFixed(1)} KB
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {agents.length} {t("agent directories", "direktori agen")}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-200">
                        {t("SQLite WAL Database", "Basis Data SQLite WAL")}
                      </div>
                      <div className="truncate font-mono text-[11px] text-slate-400">{appInfo?.dbPath}</div>
                    </div>
                    {appInfo?.dbPath ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (isRemote) {
                            void navigator.clipboard
                              .writeText(appInfo.dbPath)
                              .then(() => notify(t("Database path copied!", "Jalur basis data disalin!")))
                              .catch(() => {});
                            return;
                          }
                          void window.sapbot.revealInFinder(appInfo.dbPath).catch((err) => {
                            notify(
                              err instanceof Error
                                ? err.message
                                : t(
                                    "Failed to reveal database in Finder.",
                                    "Gagal membuka lokasi basis data di Finder.",
                                  ),
                            );
                          });
                        }}
                        className="shrink-0 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                      >
                        {isRemote ? t("Copy Path", "Salin Jalur") : t("Reveal in Finder", "Buka di Finder")}
                      </button>
                    ) : null}
                  </div>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "sites" ? (
            <div className="space-y-6">
              <SettingsCardGroup title={strings.hostedSites}>
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      aria-label={t("Site name", "Nama situs")}
                      value={siteNameDraft}
                      onChange={(e) => setSiteNameDraft(e.target.value)}
                      placeholder={t("Site Name (e.g. Docs Preview)", "Nama Situs (mis. Pratinjau Dok)")}
                      className="min-w-[160px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
                    />
                    <input
                      type="number"
                      aria-label={t("Local port", "Port lokal")}
                      value={sitePortDraft}
                      onChange={(e) => setSitePortDraft(e.target.value)}
                      placeholder={t("Port (4880)", "Port (4880)")}
                      className="w-28 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                    />
                    <input
                      type="text"
                      aria-label={t("Directory path", "Jalur direktori")}
                      value={siteDirDraft}
                      onChange={(e) => setSiteDirDraft(e.target.value)}
                      placeholder={t("Directory path", "Jalur direktori")}
                      className="min-w-[180px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (isRemote) {
                          setRemoteSiteFolderOpen(true);
                          return;
                        }
                        try {
                          const picked = await window.sapbot.pickDirectory();
                          if (picked) setSiteDirDraft(picked);
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to open directory picker.", "Gagal membuka pemilih direktori."),
                          );
                        }
                      }}
                      className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                    >
                      {t("Browse", "Telusuri")}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!siteNameDraft.trim() || !siteDirDraft.trim()) return;
                        const port = Number(sitePortDraft);
                        if (!Number.isInteger(port) || port < 1 || port > 65535) {
                          notify(
                            t(
                              "Port must be an integer between 1 and 65535.",
                              "Port harus bilangan bulat 1 hingga 65535.",
                            ),
                          );
                          return;
                        }
                        try {
                          const created = await window.sapbot.createHostedSite({
                            name: siteNameDraft.trim(),
                            localPort: port,
                            directoryPath: siteDirDraft.trim(),
                            autoStart: true,
                          });
                          setHostedSites((prev) => [created, ...prev]);
                          setSiteNameDraft("");
                          setSitePortDraft(String(Math.min(65535, port + 1)));
                          notify(
                            t(
                              `Hosting ${created.name} on http://127.0.0.1:${created.localPort}`,
                              `Menjalankan ${created.name} di http://127.0.0.1:${created.localPort}`,
                            ),
                          );
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to start hosted site", "Gagal menjalankan situs lokal"),
                          );
                        }
                      }}
                      className="rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400"
                    >
                      {t("Host Site", "Jalankan Situs")}
                    </button>
                  </div>

                  {hostedSites.map((site) => (
                    <div
                      key={site.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              site.status === "running" ? "bg-emerald-400" : "bg-slate-500"
                            }`}
                          />
                          <span className="font-semibold text-slate-200">{site.name}</span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                            {site.status === "running" ? t("running", "berjalan") : t("stopped", "berhenti")}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-emerald-400">
                          http://127.0.0.1:{site.localPort} · {site.directoryPath}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {site.status === "running" ? (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const stopped = await window.sapbot.stopHostedSite(site.id);
                                if (stopped) {
                                  setHostedSites((prev) => prev.map((s) => (s.id === site.id ? stopped : s)));
                                }
                              } catch (err) {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to stop hosted site.", "Gagal menghentikan situs lokal."),
                                );
                              }
                            }}
                            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-300"
                          >
                            {t("Stop", "Hentikan")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const started = await window.sapbot.startHostedSite(site.id);
                                if (started) {
                                  setHostedSites((prev) => prev.map((s) => (s.id === site.id ? started : s)));
                                }
                              } catch (err) {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to start hosted site", "Gagal menjalankan situs lokal"),
                                );
                              }
                            }}
                            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-300"
                          >
                            {t("Start", "Mulai")}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void (
                              window.sapbot.openHostedSite
                                ? window.sapbot.openHostedSite(site.id, site.localPort)
                                : window.sapbot.openExternalUrl(`http://127.0.0.1:${site.localPort}`)
                            ).catch((err) =>
                              notify(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to open hosted site.", "Gagal membuka situs lokal."),
                              ),
                            )
                          }
                          className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200"
                        >
                          {t("Open", "Buka")}
                        </button>
                        {confirmSignOutKey === `site:${site.id}` ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                setConfirmSignOutKey(null);
                                try {
                                  await window.sapbot.deleteHostedSite(site.id);
                                  setHostedSites((prev) => prev.filter((s) => s.id !== site.id));
                                } catch (err) {
                                  notify(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to delete hosted site.", "Gagal menghapus situs lokal."),
                                  );
                                }
                              }}
                              className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                            >
                              {t("Delete?", "Hapus?")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmSignOutKey(null)}
                              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={t(`Delete site ${site.name}`, `Hapus situs ${site.name}`)}
                            onClick={() => setConfirmSignOutKey(`site:${site.id}`)}
                            className="text-rose-400 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {hostedSites.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {t(
                        "No local static preview servers configured yet.",
                        "Belum ada server pratinjau statis lokal yang dikonfigurasi.",
                      )}
                    </p>
                  ) : null}
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "import" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t("Import Sessions from Claude Code & Codex", "Impor Sesi dari Claude Code & Codex")}
              >
                <div className="space-y-3 p-4">
                  <p className="text-xs text-slate-400">
                    {t("Scan", "Pindai")} <code className="text-slate-200">~/.claude/projects</code>{" "}
                    {t("and", "dan")} <code className="text-slate-200">~/.codex/sessions</code>{" "}
                    {isRemote
                      ? t(
                          "on the Remote VPS host and import JSONL threads into a SapBot agent.",
                          "di host VPS Remote lalu impor utas JSONL ke agen SapBot.",
                        )
                      : t(
                          "on this Mac and import JSONL threads into a SapBot agent.",
                          "di Mac ini lalu impor utas JSONL ke agen SapBot.",
                        )}
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      aria-label={t("Import target agent", "Agen tujuan impor")}
                      value={importTargetAgentId}
                      onChange={(e) => setImportTargetAgentId(e.target.value)}
                      className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {t("Import into:", "Impor ke:")} {a.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!importTargetAgentId) return;
                        try {
                          const summary = await onImportCliHistory(importTargetAgentId);
                          notify(summary);
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to import history.", "Gagal mengimpor riwayat."),
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400"
                    >
                      <Import className="h-3.5 w-3.5" />
                      <span>{t("Scan & Import History", "Pindai & Impor Riwayat")}</span>
                    </button>
                  </div>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "transfer" ? (
            <div className="space-y-6">
              {onOpenServerSwitcher && (
                <SettingsCardGroup
                  title={t(
                    "Remote VPS Switcher & 1-Click Full Portable Backup Pull (VPS → Mac)",
                    "Peralihan Server VPS & Tarik Backup Portabel Lengkap 1-Klik (VPS → Mac)",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="max-w-xl space-y-1">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                        <Server className="h-3.5 w-3.5 text-sky-400" />
                        <span>
                          {remoteState && remoteState.activeServerId !== "local"
                            ? t(
                                `Connected to Remote VPS: ${remoteState.activeProfile?.name ?? remoteState.activeServerId}`,
                                `Terhubung ke VPS Remote: ${remoteState.activeProfile?.name ?? remoteState.activeServerId}`,
                              )
                            : t(
                                `Active Server: Local Mac (${serverSettings.computerName})`,
                                `Server Aktif: Mac Lokal (${serverSettings.computerName})`,
                              )}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400">
                        {t(
                          "Switch SapBot Desktop between your Local Mac and a 24/7 Remote Linux VPS, or pull a complete portable snapshot (SQLite database, encrypted vault key, and all agent workspace files) from your VPS directly into your Mac.",
                          "Alihkan SapBot Desktop antara Mac Lokal dan VPS Linux 24/7, atau tarik snapshot portabel lengkap (database SQLite, kunci brankas terenkripsi, dan seluruh file workspace agen) dari VPS langsung ke Mac Anda.",
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenServerSwitcher}
                      className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      {t("Open Server Switcher & Backup Pull", "Buka Pemilihan Server & Tarik Backup")}
                    </button>
                  </div>
                </SettingsCardGroup>
              )}

              <SettingsCardGroup
                title={t(
                  "Instance Backup & Restore (.sapbot-bundle.json)",
                  "Cadangan & Pemulihan Instans (.sapbot-bundle.json)",
                )}
              >
                <div className="space-y-3 p-4">
                  <p className="text-xs text-slate-400">
                    {t(
                      "Export or restore portable instance snapshots including agents, skills (`SKILL.md`), prompt templates, cron routines, DAG workflows, MCP configs, and workspace settings.",
                      "Ekspor atau pulihkan snapshot instans portabel termasuk agen, skill (`SKILL.md`), templat prompt, rutinitas cron, alur kerja DAG, konfigurasi MCP, dan pengaturan ruang kerja.",
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await window.sapbot.exportInstanceBundleFile();
                          if (res.ok && res.filePath) {
                            notify(
                              t(`Exported bundle to ${res.filePath}`, `Bundel diekspor ke ${res.filePath}`),
                            );
                          }
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to export bundle.", "Gagal mengekspor bundel."),
                          );
                        }
                      }}
                      className="sapbot-linear-cta rounded-xl px-4 py-2 text-xs font-semibold transition"
                    >
                      {strings.exportBundle}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await window.sapbot.importInstanceBundleFile();
                          if (res) {
                            setBundleImportResult(res);
                            await onRefreshAutomationData();
                            notify(res.summary);
                          }
                        } catch (err) {
                          notify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to import bundle", "Gagal mengimpor bundel"),
                          );
                        }
                      }}
                      className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                    >
                      {strings.importBundle}
                    </button>
                  </div>
                  {bundleImportResult ? (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                      {bundleImportResult.summary}
                    </div>
                  ) : null}
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup
                title={
                  isRemote
                    ? t("Remote VPS Scripts CLI (sapbot-cli.mjs)", "CLI Skrip VPS Remote (sapbot-cli.mjs)")
                    : t("Local Scripts CLI (sapbot-cli.mjs)", "CLI Skrip Lokal (sapbot-cli.mjs)")
                }
              >
                <div className="space-y-2 p-4 text-xs text-slate-400">
                  <p>
                    {isRemote
                      ? t(
                          "Automate agents, channels, workflows, and hosted sites on your Remote VPS from scripts or SSH:",
                          "Otomatiskan agen, kanal, alur kerja, dan situs hosted di VPS Remote dari skrip atau SSH:",
                        )
                      : t(
                          "Automate SapBot agents, channels, workflows, and hosted sites from terminal scripts or Raycast/Alfred:",
                          "Otomatiskan agen, kanal, alur kerja, dan situs hosted SapBot langsung dari terminal, skrip, atau Raycast/Alfred:",
                        )}
                  </p>
                  <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-emerald-300">
                    {isRemote
                      ? `SAPBOT_BRIDGE_URL=${remoteState?.activeUrl ?? "https://vps.example.com"} SAPBOT_BRIDGE_TOKEN=<token> node sapbot-cli.mjs status\n# Or directly on the VPS host:\nSAPBOT_DATA_DIR=${appInfo?.dbPath ? appInfo.dbPath.replace(/\/sapbot\.db$/, "") : "/data/sapbot"} node sapbot-cli.mjs agents send <agentId> "Summarize today's changes"`
                      : `node /Applications/SapBot.app/Contents/Resources/bin/sapbot-cli.mjs status\nnode /Applications/SapBot.app/Contents/Resources/bin/sapbot-cli.mjs agents send <agentId> "Summarize today's changes"`}
                  </pre>
                </div>
              </SettingsCardGroup>

              <SettingsCardGroup
                title={t(
                  "Export Full Diagnostics & Configuration Bundle",
                  "Ekspor Diagnostik Lengkap & Bundel Konfigurasi",
                )}
              >
                <div className="flex items-center justify-between p-4">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      {t(
                        "Copy JSON Diagnostics & Workspace Snapshot",
                        "Salin Diagnostik JSON & Snapshot Ruang Kerja",
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {t(
                        "Includes OS info, agents, channels, MCP servers, routines, and workflows.",
                        "Mencakup info OS, agen, kanal, server MCP, rutinitas, dan alur kerja.",
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const diag = await window.sapbot.exportDiagnostics();
                        await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
                        notify(
                          t(
                            "Full diagnostics JSON copied to clipboard!",
                            "Diagnostik JSON lengkap disalin ke papan klip!",
                          ),
                        );
                      } catch (err) {
                        notify(
                          err instanceof Error
                            ? err.message
                            : t("Failed to export diagnostics.", "Gagal mengekspor diagnostik."),
                        );
                      }
                    }}
                    className="sapbot-linear-cta shrink-0 rounded-xl px-4 py-2 text-xs font-semibold transition"
                  >
                    {t("Export & Copy JSON", "Ekspor & Salin JSON")}
                  </button>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "routines" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t(
                  "Host Automation Summary (Routines · Webhooks · Messaging Bridges)",
                  "Ringkasan Otomasi Host (Rutinitas · Webhook · Bridge Pesan)",
                )}
              >
                <div className="grid grid-cols-1 gap-3 p-4 text-xs sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                    <div className="text-[10px] text-slate-400 uppercase">
                      {t("Cron Routines", "Rutinitas Cron")}
                    </div>
                    <div className="mt-1 text-lg font-bold text-emerald-400">{routines.length}</div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                    <div className="text-[10px] text-slate-400 uppercase">
                      {t("HTTP Webhooks", "Webhook HTTP")}
                    </div>
                    <div className="mt-1 text-lg font-bold text-sky-400">{webhooks.length}</div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                    <div className="text-[10px] text-slate-400 uppercase">
                      {t("Messaging Bridges", "Bridge Pesan")}
                    </div>
                    <div className="mt-1 text-lg font-bold text-violet-400">{bridges.length}</div>
                  </div>
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}

          {mode === "server" && serverSection === "audit" ? (
            <div className="space-y-6">
              <SettingsCardGroup
                title={t(
                  "Host Security & Tool Execution Audit Log",
                  "Log Audit Keamanan Host & Eksekusi Alat",
                )}
              >
                <div className="space-y-2 p-4 text-xs">
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5">
                    <div>
                      <div className="font-semibold text-emerald-300">
                        {t("Host Bridge Token Verified", "Token Bridge Host Terverifikasi")}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {t(
                          `SHA-256 constant-time Bearer token guard active on port ${bridgeInfo?.port ?? 4820}`,
                          `Penjaga token Bearer waktu-konstan SHA-256 aktif di port ${bridgeInfo?.port ?? 4820}`,
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500">{t("Active", "Aktif")}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5">
                    <div>
                      <div className="font-semibold text-sky-300">
                        {t("Electron Preload Sandbox", "Sandbox Preload Electron")}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        contextIsolation: true · sandbox: true · nodeIntegration: false
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500">
                      {t("Enforced", "Diterapkan")}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        ["all", "security", "tool", "permission", "provider", "vault", "bridge"] as const
                      ).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setAuditCategoryFilter(cat)}
                          className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                            auditCategoryFilter === cat
                              ? "sapbot-active-chip"
                              : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                          }`}
                        >
                          {cat === "all" ? t("All", "Semua") : cat}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isRemote && bridgeInfo?.adminPinConfigured ? (
                        <input
                          type="password"
                          inputMode="numeric"
                          value={auditAdminPinDraft}
                          onChange={(e) => setAuditAdminPinDraft(e.target.value)}
                          placeholder={t("Admin PIN (to clear)", "PIN Admin (untuk hapus)")}
                          className="w-36 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500"
                        />
                      ) : null}
                      <button
                        type="button"
                        disabled={auditLoading}
                        onClick={() => {
                          setAuditLoading(true);
                          setAuditError(null);
                          void window.sapbot
                            .listAuditLogs({
                              limit: 50,
                              offset: 0,
                              ...(auditCategoryFilter !== "all" ? { category: auditCategoryFilter } : {}),
                            })
                            .then((res) => {
                              setAuditLogs(res.logs);
                              setAuditTotal(res.total);
                            })
                            .catch((err) => {
                              setAuditError(
                                err instanceof Error ? err.message : t("Failed to refresh.", "Gagal memuat."),
                              );
                            })
                            .finally(() => setAuditLoading(false));
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${auditLoading ? "animate-spin" : ""}`} />
                        {t("Refresh", "Muat Ulang")}
                      </button>
                      <button
                        type="button"
                        disabled={clearingAuditLogs || auditTotal === 0}
                        onClick={() => {
                          setClearingAuditLogs(true);
                          setAuditError(null);
                          void window.sapbot
                            .clearAuditLogs(auditAdminPinDraft.trim() || undefined)
                            .then(() => {
                              setAuditLogs([]);
                              setAuditTotal(0);
                              setAuditAdminPinDraft("");
                              notify(t("Audit logs cleared.", "Log audit dibersihkan."));
                            })
                            .catch((err) => {
                              setAuditError(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to clear audit logs.", "Gagal membersihkan log audit."),
                              );
                            })
                            .finally(() => setClearingAuditLogs(false));
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                        {t("Clear", "Bersihkan")} ({auditTotal})
                      </button>
                    </div>
                  </div>
                  {auditError ? (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                      {auditError}
                    </div>
                  ) : null}
                  {auditLogs.length === 0 && !auditLoading ? (
                    <div className="rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-4 text-center text-[11px] text-slate-500">
                      {t("No audit log entries recorded yet.", "Belum ada catatan log audit.")}
                    </div>
                  ) : null}
                  {auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                            {log.category}
                          </span>
                          <span className="font-semibold text-slate-200">{log.action}</span>
                          <span className="text-[10px] text-slate-500">· {log.actor}</span>
                        </div>
                        <div className="mt-0.5 break-words text-[11px] text-slate-400">{log.detail}</div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-slate-500">{log.timestamp}</span>
                    </div>
                  ))}
                  {auditLogs.length < auditTotal ? (
                    <button
                      type="button"
                      disabled={auditLoading}
                      onClick={() => {
                        setAuditLoading(true);
                        void window.sapbot
                          .listAuditLogs({
                            limit: 50,
                            offset: auditLogs.length,
                            ...(auditCategoryFilter !== "all" ? { category: auditCategoryFilter } : {}),
                          })
                          .then((res) => {
                            setAuditLogs((prev) => [...prev, ...res.logs]);
                            setAuditTotal(res.total);
                          })
                          .catch((err) => {
                            setAuditError(
                              err instanceof Error ? err.message : t("Failed to load more.", "Gagal memuat."),
                            );
                          })
                          .finally(() => setAuditLoading(false));
                      }}
                      className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2 text-[11px] font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                    >
                      {t(
                        `Load more (${auditTotal - auditLogs.length} remaining)`,
                        `Muat lebih banyak (${auditTotal - auditLogs.length} tersisa)`,
                      )}
                    </button>
                  ) : null}
                </div>
              </SettingsCardGroup>
            </div>
          ) : null}
        </div>
      </main>
      <RemoteFolderPickerModal
        open={remoteSiteFolderOpen}
        initialPath={siteDirDraft || appInfo?.workspaceRoot}
        onSelect={(dir) => {
          setSiteDirDraft(dir);
          setRemoteSiteFolderOpen(false);
        }}
        onClose={() => setRemoteSiteFolderOpen(false)}
      />
    </div>
  );
}

function SettingsCardGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-xs font-semibold tracking-wider text-slate-400 uppercase">{title}</h2>
      <div className="sapbot-matte-card overflow-hidden rounded-2xl border shadow-lg">{children}</div>
    </section>
  );
}

function SettingsSwitchRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-slate-800/70 p-4 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-slate-100">{title}</div>
        <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition ${
          checked ? "bg-[#2CE58B]" : "bg-slate-700"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
            checked ? "translate-x-4" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

function SettingsSelectRow({
  title,
  description,
  value,
  options,
  onChange,
}: {
  title: string;
  description: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (next: string) => void;
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/70 p-4 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-slate-100">{title}</div>
        <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{description}</div>
      </div>
      <select
        aria-label={title}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="sapbot-matte-inset max-w-[260px] shrink-0 truncate rounded-xl border px-3 py-1.5 text-xs font-medium text-slate-100 focus:border-zinc-500 focus:outline-none"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
