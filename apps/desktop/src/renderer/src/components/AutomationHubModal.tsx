import {
  type Agent,
  type Channel,
  type ComputerUseResult,
  type HostBridgeInfo,
  type McpServer,
  type MessagingBridge,
  type MessagingInboundMode,
  type MessagingPlatform,
  type OutboundDeliverySummary,
  PROVIDER_CATALOG,
  type ProviderAvailability,
  type ThemePalette,
  type VaultItem,
  type WebhookRoute,
  type Workflow,
  type WorkflowRun,
} from "@sapbot/contracts";
import {
  Bot,
  Check,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  GitBranch,
  KeyRound,
  Monitor,
  Network,
  Palette,
  Pencil,
  Plug,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  Trash2,
  Unlink,
  Webhook,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { MARKETPLACE_APPS } from "../data/marketplace-catalog";
import { useI18n } from "../i18n";
import { BrandIcon } from "./BrandIcon.js";
import { BrowserProxiesPanel } from "./BrowserProxiesPanel";
import { ConnectorsPanel } from "./ConnectorsPanel";
import { ExpandablePromptEditor } from "./ExpandablePromptEditor.js";
import { K3Checkbox } from "./K3Primitives.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";
import { McpConfigModal } from "./settings/server/McpConfigModal.js";
import {
  McpKeyValueEditor,
  type McpKeyValuePair,
  mcpPairsToRecord,
} from "./settings/server/McpKeyValueEditor.js";
import { K3StatusDot } from "./ui/HorizonPrimitives";
import { WorkflowGraphCanvas } from "./WorkflowGraphCanvas";

export type HubTab = "mcp" | "workflows" | "bridges" | "vault" | "connectors" | "proxies" | "cua" | "themes";

function parseCommandAndArgs(raw: string): { command: string; args: string[] } {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (const ch of raw.trim()) {
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaping = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && (!quote || quote === ch)) {
      quote = quote === ch ? null : ch;
      continue;
    }
    if (!quote && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return { command: tokens[0] ?? "", args: tokens.slice(1) };
}

interface AutomationHubModalProps {
  open: boolean;
  initialTab?: HubTab;
  agents: Agent[];
  channels: Channel[];
  providers: ProviderAvailability[];
  activeThemeId: string;
  onThemeChange: (themeId: string) => void;
  onRefreshAgents: () => Promise<void>;
  onRefreshAutomationData?: () => Promise<void>;
  onClose: () => void;
}

export function AutomationHubModal({
  open,
  initialTab = "mcp",
  agents,
  channels,
  providers,
  activeThemeId,
  onThemeChange,
  onRefreshAgents,
  onRefreshAutomationData,
  onClose,
}: AutomationHubModalProps) {
  const handleClose = useCallback(() => {
    void onRefreshAutomationData?.();
    onClose();
  }, [onClose, onRefreshAutomationData]);
  const { t } = useI18n();
  const [tab, setTab] = useState<HubTab>(initialTab);
  const [statusNote, setStatusNoteState] = useState<{
    type: "error" | "success" | "info";
    text: string;
  } | null>(null);

  const setStatusNote = (msg: string | null, level?: "error" | "success" | "info") => {
    if (!msg) {
      setStatusNoteState(null);
      return;
    }
    const inferredLevel: "error" | "success" | "info" =
      level ??
      (/failed|error|denied|invalid|mismatch|required|select a |gagal|ditolak|salah|tidak valid|wajib|pilih /i.test(
        msg,
      )
        ? "error"
        : /connected|saved|registered|stored|copied|created|deleted|enabled|started|stopped|terhubung|disimpan|didaftarkan|disalin|dibuat|dihapus/i.test(
              msg,
            )
          ? "success"
          : "info");
    setStatusNoteState({ type: inferredLevel, text: msg });
  };

  // 1. MCP Servers state
  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpEnvPairs, setMcpEnvPairs] = useState<McpKeyValuePair[]>([]);
  const [mcpHeaderPairs, setMcpHeaderPairs] = useState<McpKeyValuePair[]>([]);
  const [editingMcpServer, setEditingMcpServer] = useState<McpServer | null>(null);
  const [mcpTestArgsJson, setMcpTestArgsJson] = useState("{}");
  const [mcpTestOutput, setMcpTestOutput] = useState<string | null>(null);
  const [bridgeInfo, setBridgeInfo] = useState<HostBridgeInfo | null>(null);

  // 2. Workflows & Webhooks state
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRoute[]>([]);
  const [whName, setWhName] = useState("");
  const [whSlug, setWhSlug] = useState("");
  const [whTargetType, setWhTargetType] = useState<"agent" | "channel" | "workflow">("agent");
  const [whTargetId, setWhTargetId] = useState("");
  const [whPromptTemplate, setWhPromptTemplate] = useState("Webhook payload received:\n{{payload}}");

  // 3. Messaging Bridges state
  const [bridges, setBridges] = useState<MessagingBridge[]>([]);
  const [bridgePlatform, setBridgePlatform] = useState<MessagingPlatform>("telegram");
  const [bridgeInboundMode, setBridgeInboundMode] = useState<MessagingInboundMode>("polling");
  const [bridgeName, setBridgeName] = useState("");
  const [bridgeTargetType, setBridgeTargetType] = useState<"agent" | "channel">("agent");
  const [bridgeTargetId, setBridgeTargetId] = useState("");
  const [bridgeBotToken, setBridgeBotToken] = useState("");
  const [bridgeWebhookUrl, setBridgeWebhookUrl] = useState("");
  const [bridgeChatId, setBridgeChatId] = useState("");
  const [bridgeAllowedSenders, setBridgeAllowedSenders] = useState("");
  const [bridgeMediaEnabled, setBridgeMediaEnabled] = useState(true);
  const [outboundDeliveries, setOutboundDeliveries] = useState<OutboundDeliverySummary[]>([]);

  // 4. Vault state
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [vaultLabel, setVaultLabel] = useState("");
  const [vaultUsername, setVaultUsername] = useState("");
  const [vaultSecret, setVaultSecret] = useState("");
  const [vaultDomain, setVaultDomain] = useState("");

  // 5. Computer Use state
  const [cuaEnabled, setCuaEnabled] = useState(false);
  const [cuaResult, setCuaResult] = useState<ComputerUseResult | null>(null);
  const [cuaAppName, setCuaAppName] = useState("Calculator");

  // 6. Themes & CLI Utilities state
  const [themes, setThemes] = useState<ThemePalette[]>([]);
  const [importAgentId, setImportAgentId] = useState("");
  const [cliBusy, setCliBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [revealedWebhookSecretIds, setRevealedWebhookSecretIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  const loadAll = useCallback(async () => {
    if (!open) return;
    try {
      const [
        mcpList,
        wfList,
        runList,
        whList,
        bridgeList,
        vList,
        cua,
        themeList,
        liveBridgeInfo,
        deliveries,
      ] = await Promise.all([
        window.sapbot.listMcpServers(),
        window.sapbot.listWorkflows(),
        window.sapbot.listWorkflowRuns(),
        window.sapbot.listWebhooks(),
        window.sapbot.listBridges(),
        window.sapbot.listVaultItems(),
        window.sapbot.getComputerUseStatus(),
        window.sapbot.listThemes(),
        window.sapbot.getBridgeInfo().catch(() => null),
        window.sapbot.listRecentOutboundDeliveries(25).catch(() => []),
      ]);
      setMcpServers(mcpList);
      setWorkflows(wfList);
      setWorkflowRuns(runList);
      setWebhooks(whList);
      setBridges(bridgeList);
      setVaultItems(vList);
      setCuaEnabled(cua.enabled);
      setThemes(themeList);
      setBridgeInfo(liveBridgeInfo);
      setOutboundDeliveries(deliveries);
    } catch (err) {
      setStatusNote(
        err instanceof Error
          ? err.message
          : t("Failed to load Automation Hub data.", "Gagal memuat data Pusat Otomasi."),
      );
    }
  }, [open, t]);

  const firstAgentId = agents[0]?.id;
  useEffect(() => {
    if (!open || !firstAgentId) return;
    setWhTargetId((prev) => prev || firstAgentId);
    setBridgeTargetId((prev) => prev || firstAgentId);
    setImportAgentId((prev) => prev || firstAgentId);
  }, [open, firstAgentId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!open) return;
    return window.sapbot.onStreamEvent((event) => {
      if (event.type === "bridge.upserted") {
        setBridges((prev) => {
          const exists = prev.some((b) => b.id === event.bridge.id);
          return exists
            ? prev.map((b) => (b.id === event.bridge.id ? event.bridge : b))
            : [...prev, event.bridge];
        });
      }
    });
  }, [open]);

  const handleAddMcp = async (e: FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim()) return;

    let command: string | null = null;
    let args: string[] = [];
    let url: string | null = null;

    if (mcpTransport === "stdio") {
      const parsed = parseCommandAndArgs(mcpCommand);
      if (!parsed.command) {
        setStatusNote(
          t("Enter a valid stdio executable command.", "Masukkan perintah eksekusi stdio yang valid."),
        );
        return;
      }
      command = parsed.command;
      args = parsed.args;
    } else {
      const rawUrl = mcpUrl.trim();
      try {
        const parsedUrl = new URL(rawUrl);
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          throw new Error("Invalid protocol");
        }
        url = parsedUrl.toString();
      } catch {
        setStatusNote(
          t(
            "Enter a valid http:// or https:// MCP endpoint URL.",
            "Masukkan URL endpoint MCP http:// atau https:// yang valid.",
          ),
        );
        return;
      }
    }

    setStatusNote(t("Connecting & probing MCP server...", "Menghubungkan & memeriksa server MCP..."));
    try {
      const created = await window.sapbot.createMcpServer({
        name: mcpName.trim(),
        transport: mcpTransport,
        command,
        args,
        env: mcpTransport === "stdio" ? mcpPairsToRecord(mcpEnvPairs) : {},
        url,
        headers: mcpTransport === "http" ? mcpPairsToRecord(mcpHeaderPairs) : {},
        enabled: true,
      });
      setMcpName("");
      setMcpCommand("");
      setMcpUrl("");
      setMcpEnvPairs([]);
      setMcpHeaderPairs([]);
      setStatusNote(
        created.status === "connected"
          ? t(
              `Connected to ${created.name} (${created.tools.length} tools)`,
              `Terhubung ke ${created.name} (${created.tools.length} alat)`,
            )
          : t(
              `Saved ${created.name} (${created.lastError ?? "disconnected"})`,
              `Tersimpan ${created.name} (${created.lastError ?? "terputus"})`,
            ),
      );
      await loadAll();
    } catch (err) {
      setStatusNote(
        err instanceof Error
          ? err.message
          : t("Failed to register MCP server.", "Gagal mendaftarkan server MCP."),
      );
    }
  };

  const handleCreateWebhook = async (e: FormEvent) => {
    e.preventDefault();
    if (!whName.trim() || !whSlug.trim()) {
      setStatusNote(t("Webhook name and slug are required.", "Nama dan slug webhook wajib diisi."));
      return;
    }
    if (!whTargetId) {
      setStatusNote(
        t(
          "Select a valid target agent, channel, or workflow first.",
          "Pilih agen, kanal, atau alur kerja target yang valid terlebih dahulu.",
        ),
      );
      return;
    }
    try {
      await window.sapbot.createWebhook({
        name: whName.trim(),
        slug: whSlug
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-_]/g, "-"),
        targetType: whTargetType,
        targetId: whTargetId,
        promptTemplate: whPromptTemplate.trim() || "Webhook payload received:\n{{payload}}",
        enabled: true,
      });
      setWhName("");
      setWhSlug("");
      setWhPromptTemplate("Webhook payload received:\n{{payload}}");
      setStatusNote(t("Webhook endpoint registered.", "Endpoint webhook didaftarkan."));
      await loadAll();
    } catch (err) {
      setStatusNote(
        err instanceof Error ? err.message : t("Failed to register webhook.", "Gagal mendaftarkan webhook."),
      );
    }
  };

  const handleCreateBridge = async (e: FormEvent) => {
    e.preventDefault();
    if (!bridgeName.trim()) {
      setStatusNote(t("Bridge label is required.", "Label bridge wajib diisi."));
      return;
    }
    if (!bridgeTargetId) {
      setStatusNote(
        t("Select a target agent or channel first.", "Pilih agen atau kanal target terlebih dahulu."),
      );
      return;
    }
    const allowedSenders = bridgeAllowedSenders
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await window.sapbot.createBridge({
        platform: bridgePlatform,
        name: bridgeName.trim(),
        targetType: bridgeTargetType,
        targetId: bridgeTargetId,
        botToken: bridgeBotToken.trim() || undefined,
        webhookUrl: bridgeWebhookUrl.trim() || undefined,
        allowedChatId: bridgeChatId.trim() || undefined,
        inboundMode: bridgeInboundMode,
        allowedSenders,
        mediaEnabled: bridgeMediaEnabled,
        enabled: true,
      });
      setBridgeName("");
      setBridgeBotToken("");
      setBridgeWebhookUrl("");
      setBridgeChatId("");
      setBridgeAllowedSenders("");
      setStatusNote(
        t(
          `${bridgePlatform.toUpperCase()} (${bridgeInboundMode}) bridge saved.`,
          `Bridge ${bridgePlatform.toUpperCase()} (${bridgeInboundMode}) disimpan.`,
        ),
      );
      await loadAll();
    } catch (err) {
      setStatusNote(
        err instanceof Error ? err.message : t("Failed to save bridge.", "Gagal menyimpan bridge."),
      );
    }
  };

  const handleCreateVault = async (e: FormEvent) => {
    e.preventDefault();
    if (!vaultLabel.trim() || !vaultSecret.trim()) {
      setStatusNote(t("Vault label and secret are required.", "Label dan rahasia brankas wajib diisi."));
      return;
    }
    try {
      await window.sapbot.createVaultItem({
        label: vaultLabel.trim(),
        username: vaultUsername.trim(),
        secret: vaultSecret,
        domain: vaultDomain.trim(),
        notes: "",
      });
      setVaultLabel("");
      setVaultUsername("");
      setVaultSecret("");
      setVaultDomain("");
      setStatusNote(
        t(
          "Encrypted credential stored in AES-256-GCM vault.",
          "Kredensial terenkripsi disimpan di brankas AES-256-GCM.",
        ),
      );
      await loadAll();
    } catch (err) {
      setStatusNote(
        err instanceof Error ? err.message : t("Failed to store credential.", "Gagal menyimpan kredensial."),
      );
    }
  };

  const handleExportDiagnostics = async () => {
    try {
      const diag = await window.sapbot.exportDiagnostics();
      await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
      setStatusNote(
        t(
          "Privacy-safe diagnostics JSON copied to clipboard.",
          "JSON diagnostik aman-privasi disalin ke papan klip.",
        ),
      );
    } catch (err) {
      setStatusNote(
        err instanceof Error
          ? err.message
          : t("Failed to export diagnostics.", "Gagal mengekspor diagnostik."),
      );
    }
  };

  return (
    <MotionDialog
      open={open}
      onClose={handleClose}
      panelClassName="flex h-[84vh] w-full max-w-5xl"
      ariaLabel={t(
        "SapBot Automation, MCP, Bridges & System Hub",
        "Pusat Otomasi, MCP, Bridge & Sistem SapBot",
      )}
    >
      <div className="k3-pane flex h-[84vh] w-full flex-col overflow-hidden shadow-2xl">
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--k3-text-primary)]">
              {t(
                "SapBot Automation, MCP, Bridges & System Hub",
                "Pusat Otomasi, MCP, Bridge & Sistem SapBot",
              )}
            </h2>
            <p className="text-xs text-[var(--k3-text-secondary)]">
              {t(
                "Manage MCP servers, multi-step workflows, webhooks, Telegram/Discord/Slack bots, encrypted vault, Computer Use, and custom themes",
                "Kelola server MCP, alur kerja multilangkah, webhook, bot Telegram/Discord/Slack, brankas terenkripsi, Kontrol Komputer, dan tema kustom",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t("Close modal", "Tutup jendela")}
            className="rounded-[8px] p-1.5 text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation tabs */}
        <div className="flex overflow-x-auto border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-6">
          {(
            [
              { id: "mcp", label: t("MCP Servers", "Server MCP"), icon: Plug },
              {
                id: "workflows",
                label: t("Visual Workflows & Webhooks", "Alur Kerja Visual & Webhook"),
                icon: GitBranch,
              },
              {
                id: "bridges",
                label: "WhatsApp / Telegram / Discord / Slack",
                icon: Bot,
              },
              {
                id: "connectors",
                label: t("Connectors (GitHub / 1P / BW)", "Konektor (GitHub / 1P / BW)"),
                icon: KeyRound,
              },
              { id: "proxies", label: t("Browser Proxies", "Proksi Peramban"), icon: Network },
              { id: "vault", label: t("Password Vault", "Brankas Kata Sandi"), icon: KeyRound },
              {
                id: "cua",
                label: t("Computer Use (Mac / VPS)", "Kontrol Komputer (Mac / VPS)"),
                icon: Monitor,
              },
              { id: "themes", label: t("Themes & CLI Tools", "Tema & Alat CLI"), icon: Palette },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setStatusNote(null);
                setConfirmDeleteKey(null);
              }}
              className={`flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-3 text-xs font-medium transition ${
                tab === id
                  ? "border-[#5E6AD2] text-[var(--k3-text-primary)]"
                  : "border-transparent text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {statusNote && (
          <div
            role={statusNote.type === "error" ? "alert" : "status"}
            className={`flex items-center justify-between gap-3 border-b px-6 py-2 text-xs ${
              statusNote.type === "error"
                ? "border-rose-500/35 bg-rose-500/12 text-rose-200"
                : statusNote.type === "success"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                  : "border-[#5E6AD2]/30 bg-[#5E6AD2]/10 text-[var(--k3-text-primary)]"
            }`}
          >
            <span className="min-w-0 flex-1 break-words">{statusNote.text}</span>
            <button
              type="button"
              onClick={() => setStatusNote(null)}
              className="shrink-0 opacity-80 transition hover:opacity-100"
            >
              {t("Dismiss", "Tutup")}
            </button>
          </div>
        )}

        {/* Content body */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* TAB 1: MCP SERVERS */}
          {tab === "mcp" && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form onSubmit={handleAddMcp} className="k3-surface space-y-3 p-4 lg:col-span-5">
                <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("Register MCP Server", "Daftarkan Server MCP")}
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--k3-text-secondary)]">
                    {t("Server Name", "Nama Server")}
                    <input
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder="Filesystem / GitHub / Postgres MCP"
                      className="k3-input mt-1 w-full px-3 py-1.5 text-xs"
                    />
                  </label>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[var(--k3-text-secondary)]">
                    {t("Transport", "Transpor")}
                    <select
                      value={mcpTransport}
                      onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
                      className="k3-input mt-1 w-full px-3 py-1.5 text-xs"
                    >
                      <option value="stdio">
                        {t("Stdio Command (Local process)", "Perintah Stdio (Proses lokal)")}
                      </option>
                      <option value="http">{t("HTTP / Streamable HTTP", "HTTP / Streamable HTTP")}</option>
                    </select>
                  </label>
                </div>
                {mcpTransport === "stdio" ? (
                  <div className="space-y-3">
                    <label className="mb-1 block text-[11px] text-[var(--k3-text-secondary)]">
                      {t("Command & Arguments", "Perintah & Argumen")}
                      <input
                        value={mcpCommand}
                        onChange={(e) => setMcpCommand(e.target.value)}
                        placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Workspace"
                        className="k3-input mt-1 w-full px-3 py-1.5 font-mono text-xs"
                      />
                    </label>
                    <McpKeyValueEditor
                      title={t(
                        "Environment Variables / Tokens (optional)",
                        "Variabel ENV / Token (opsional)",
                      )}
                      pairs={mcpEnvPairs}
                      onChange={setMcpEnvPairs}
                      keyPlaceholder="NOTION_TOKEN"
                      valuePlaceholder="ntn_..."
                    />
                  </div>
                ) : (
                  <div className="space-y-3">
                    <label className="mb-1 block text-[11px] text-[var(--k3-text-secondary)]">
                      {t("HTTP MCP Endpoint URL", "URL Endpoint HTTP MCP")}
                      <input
                        value={mcpUrl}
                        onChange={(e) => setMcpUrl(e.target.value)}
                        placeholder="https://mcp.example.com/mcp"
                        className="k3-input mt-1 w-full px-3 py-1.5 font-mono text-xs"
                      />
                    </label>
                    <McpKeyValueEditor
                      title={t(
                        "HTTP Headers / Auth Tokens (optional)",
                        "Header HTTP / Token Auth (opsional)",
                      )}
                      pairs={mcpHeaderPairs}
                      onChange={setMcpHeaderPairs}
                      keyPlaceholder="Authorization"
                      valuePlaceholder="Bearer ntn_..."
                      treatAllValuesSecret
                    />
                  </div>
                )}
                <button
                  type="submit"
                  className="k3-cta-primary inline-flex w-full items-center justify-center gap-1.5 px-3 py-2 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t("Connect & Discover Tools", "Hubungkan & Temukan Alat")}
                </button>
              </form>

              <div className="space-y-3 lg:col-span-7">
                <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("Configured MCP Servers", "Server MCP Terkonfigurasi")} ({mcpServers.length})
                </div>
                {mcpServers.length === 0 ? (
                  <div className="k3-surface p-6 text-center text-xs text-[var(--k3-text-tertiary)]">
                    {t(
                      "No MCP servers added yet. Connected MCP tools are automatically injected into all SapBot agents.",
                      "Belum ada server MCP ditambahkan. Alat MCP yang terhubung otomatis disuntikkan ke semua agen SapBot.",
                    )}
                  </div>
                ) : (
                  <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                    {mcpServers.map((srv) => (
                      <div key={srv.id} className="k3-row-hover space-y-2 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <BrandIcon
                              name={srv.name}
                              size="sm"
                              fallbackColor={srv.status === "connected" ? "#2CE58B" : "#71717A"}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                                  {srv.name}
                                </span>
                                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[var(--k3-text-secondary)]">
                                  <K3StatusDot
                                    tone={
                                      srv.status === "connected"
                                        ? "healthy"
                                        : srv.status === "error"
                                          ? "danger"
                                          : "muted"
                                    }
                                  />
                                  {srv.status} · {srv.tools.length} {t("tools", "alat")}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--k3-text-secondary)]">
                                {srv.transport === "stdio" ? srv.command : srv.url}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await window.sapbot.toggleMcpServer(srv.id, !srv.enabled);
                                  await loadAll();
                                } catch (err) {
                                  setStatusNote(
                                    err instanceof Error
                                      ? err.message
                                      : t(
                                          "Failed to toggle MCP server.",
                                          "Gagal mengubah status server MCP.",
                                        ),
                                  );
                                }
                              }}
                              className={`rounded-[7px] border px-2 py-1 text-[10px] font-semibold ${
                                srv.enabled
                                  ? "border-[#2CE58B]/40 bg-[#2CE58B]/15 text-[#2CE58B]"
                                  : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[var(--k3-text-secondary)]"
                              }`}
                            >
                              {srv.enabled ? t("On", "Aktif") : t("Off", "Mati")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMcpServer(srv)}
                              aria-label={t("Edit MCP server", "Ubah server MCP")}
                              className="k3-cta-secondary px-2 py-1 text-[11px]"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await window.sapbot.probeMcpServer(srv.id);
                                  await loadAll();
                                } catch (err) {
                                  setStatusNote(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to probe MCP server.", "Gagal memeriksa server MCP."),
                                  );
                                }
                              }}
                              aria-label={t("Probe MCP server", "Periksa server MCP")}
                              className="k3-cta-secondary px-2 py-1 text-[11px]"
                            >
                              <RefreshCw className="h-3 w-3" />
                            </button>
                            {confirmDeleteKey === `mcp:${srv.id}` ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setConfirmDeleteKey(null);
                                    try {
                                      await window.sapbot.deleteMcpServer(srv.id);
                                      await loadAll();
                                    } catch (err) {
                                      setStatusNote(
                                        err instanceof Error
                                          ? err.message
                                          : t("Failed to delete MCP server.", "Gagal menghapus server MCP."),
                                      );
                                    }
                                  }}
                                  className="k3-cta-danger px-2 py-0.5 text-[10px]"
                                >
                                  {t("Delete?", "Hapus?")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(null)}
                                  className="k3-cta-secondary px-1.5 py-0.5 text-[10px]"
                                >
                                  {t("Cancel", "Batal")}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(`mcp:${srv.id}`)}
                                aria-label={t("Delete MCP server", "Hapus server MCP")}
                                className="rounded-[7px] p-1 text-[var(--k3-text-tertiary)] hover:text-[#E5484D]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        {srv.lastError && <div className="text-[11px] text-[#E5484D]">{srv.lastError}</div>}
                        {srv.tools.length > 0 && (
                          <div className="space-y-1.5 pt-1">
                            <div className="flex flex-wrap gap-1.5">
                              {srv.tools.map((tool) => (
                                <button
                                  key={tool.name}
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const rawArgs = mcpTestArgsJson.trim() || "{}";
                                      JSON.parse(rawArgs);
                                      const res = await window.sapbot.callMcpTool({
                                        serverId: srv.id,
                                        toolName: tool.name,
                                        argumentsJson: rawArgs,
                                      });
                                      setMcpTestOutput(`[${srv.name} → ${tool.name}]:\n${res.content}`);
                                    } catch (err) {
                                      setMcpTestOutput(
                                        `[${srv.name} → ${tool.name} ERROR]: ${err instanceof Error ? err.message : String(err)}`,
                                      );
                                    }
                                  }}
                                  title={tool.description}
                                  className="rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-2 py-0.5 font-mono text-[10px] text-[#8A94E8] hover:border-[#5E6AD2]/60"
                                >
                                  {tool.name}()
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {mcpServers.some((s) => s.tools.length > 0) && (
                  <ExpandablePromptEditor
                    label={t("Test Call Arguments (JSON)", "Argumen Uji Panggil (JSON)")}
                    modalTitle={t("MCP Tool Test Arguments (JSON)", "Argumen Uji Alat MCP (JSON)")}
                    rows={3}
                    monospace
                    enableMarkdownPreview={false}
                    value={mcpTestArgsJson}
                    onChange={setMcpTestArgsJson}
                    placeholder="{}"
                  />
                )}
                {mcpTestOutput && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10.5px] text-[var(--k3-text-tertiary)]">
                      <span>{t("MCP Test Output", "Hasil Uji MCP")}</span>
                      <button
                        type="button"
                        onClick={() => void navigator.clipboard.writeText(mcpTestOutput)}
                        className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px]"
                      >
                        <Copy className="h-3 w-3" />
                        <span>{t("Copy", "Salin")}</span>
                      </button>
                    </div>
                    <pre className="k3-surface max-h-64 overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-[11px] text-[var(--k3-text-secondary)]">
                      {mcpTestOutput}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: VISUAL WORKFLOW DAG & WEBHOOKS */}
          {tab === "workflows" && (
            <div className="space-y-6">
              <WorkflowGraphCanvas
                workflows={workflows}
                workflowRuns={workflowRuns}
                agents={agents}
                providers={providers}
                channels={channels}
                bridges={bridges}
                webhooks={webhooks}
                onRefresh={loadAll}
                onNotify={setStatusNote}
              />

              <div className="space-y-4">
                <form onSubmit={handleCreateWebhook} className="k3-surface space-y-3 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k3-text-primary)]">
                    <Webhook className="h-3.5 w-3.5 text-[#5E6AD2]" />
                    {t("Incoming HTTP Webhook Trigger", "Pemicu Webhook HTTP Masuk")}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      aria-label={t("Webhook name", "Nama webhook")}
                      value={whName}
                      onChange={(e) => setWhName(e.target.value)}
                      placeholder={t("Name (e.g. GitHub Push)", "Nama (mis. GitHub Push)")}
                      className="k3-input px-3 py-1.5 text-xs"
                    />
                    <input
                      aria-label={t("Webhook slug", "Slug webhook")}
                      value={whSlug}
                      onChange={(e) => setWhSlug(e.target.value)}
                      placeholder={t("Slug (e.g. github-push)", "Slug (mis. github-push)")}
                      className="k3-input px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <select
                      aria-label={t("Webhook target type", "Jenis target webhook")}
                      value={whTargetType}
                      onChange={(e) => {
                        const nextType = e.target.value as "agent" | "channel" | "workflow";
                        setWhTargetType(nextType);
                        if (nextType === "agent") setWhTargetId(agents[0]?.id ?? "");
                        if (nextType === "channel") setWhTargetId(channels[0]?.id ?? "");
                        if (nextType === "workflow") setWhTargetId(workflows[0]?.id ?? "");
                      }}
                      className="k3-input px-3 py-1.5 text-xs"
                    >
                      <option value="agent">{t("Target: Agent", "Target: Agen")}</option>
                      <option value="channel">{t("Target: Shared Channel", "Target: Kanal Bersama")}</option>
                      <option value="workflow">{t("Target: Workflow", "Target: Alur Kerja")}</option>
                    </select>
                    <select
                      aria-label={t("Webhook target entity", "Entitas target webhook")}
                      value={whTargetId}
                      onChange={(e) => setWhTargetId(e.target.value)}
                      className="k3-input px-3 py-1.5 text-xs"
                    >
                      {whTargetType === "agent" &&
                        (agents.length > 0 ? (
                          agents.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))
                        ) : (
                          <option value="" disabled>
                            {t("No agents available", "Belum ada agen")}
                          </option>
                        ))}
                      {whTargetType === "channel" &&
                        (channels.length > 0 ? (
                          channels.map((c) => (
                            <option key={c.id} value={c.id}>
                              #{c.name}
                            </option>
                          ))
                        ) : (
                          <option value="" disabled>
                            {t("No channels available", "Belum ada kanal")}
                          </option>
                        ))}
                      {whTargetType === "workflow" &&
                        (workflows.length > 0 ? (
                          workflows.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))
                        ) : (
                          <option value="" disabled>
                            {t("No workflows available", "Belum ada alur kerja")}
                          </option>
                        ))}
                    </select>
                  </div>
                  <ExpandablePromptEditor
                    id="wh-prompt-template"
                    label={t("Prompt template", "Templat prompt")}
                    modalTitle={t("Webhook Prompt Template", "Templat Prompt Webhook")}
                    modalSubtitle={t(
                      "Use {{payload}} to inject the incoming JSON webhook body.",
                      "Gunakan {{payload}} untuk menyisipkan isi JSON webhook yang masuk.",
                    )}
                    rows={3}
                    monospace
                    insertVariables={["{{payload}}"]}
                    value={whPromptTemplate}
                    onChange={setWhPromptTemplate}
                    placeholder="Webhook payload received:\n{{payload}}"
                  />
                  <button type="submit" className="k3-cta-primary w-full px-3 py-1.5 text-xs">
                    {t("Create Webhook Route", "Buat Rute Webhook")}
                  </button>
                </form>

                {webhooks.length > 0 && (
                  <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                    {webhooks.map((wh) => {
                      const baseHttpUrl =
                        bridgeInfo?.publicUrl?.trim().replace(/\/+$/, "") ||
                        `http://127.0.0.1:${bridgeInfo?.port ?? 4820}`;
                      const curlCmd = `curl -X POST ${baseHttpUrl}/webhooks/${wh.slug} -H "X-SapBot-Secret: ${wh.secret}" -H "Content-Type: application/json" -d '{"event":"ping"}'`;
                      const secretRevealed = revealedWebhookSecretIds.has(wh.id);
                      const maskedSecret =
                        wh.secret.length > 8
                          ? `${wh.secret.slice(0, 4)}••••••••${wh.secret.slice(-4)}`
                          : "••••••••";
                      return (
                        <div key={wh.id} className="k3-row-hover space-y-1.5 p-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--k3-text-primary)]">
                              {wh.name} <span className="font-mono text-[#8A94E8]">/webhooks/{wh.slug}</span>
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                                {wh.triggerCount} {t("triggers", "pemicu")}
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(curlCmd);
                                    setCopiedId(wh.id);
                                    if (copyTimerRef.current !== null)
                                      window.clearTimeout(copyTimerRef.current);
                                    copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1500);
                                  } catch {
                                    setStatusNote(
                                      t("Failed to copy curl command.", "Gagal menyalin perintah curl."),
                                    );
                                  }
                                }}
                                className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[10px]"
                              >
                                {copiedId === wh.id ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                {t("Copy curl", "Salin curl")}
                              </button>
                              {confirmDeleteKey === `wh:${wh.id}` ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setConfirmDeleteKey(null);
                                      try {
                                        await window.sapbot.deleteWebhook(wh.id);
                                        await loadAll();
                                      } catch (err) {
                                        setStatusNote(
                                          err instanceof Error
                                            ? err.message
                                            : t("Failed to delete webhook.", "Gagal menghapus webhook."),
                                        );
                                      }
                                    }}
                                    className="k3-cta-danger px-2 py-0.5 text-[10px]"
                                  >
                                    {t("Delete?", "Hapus?")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(null)}
                                    className="k3-cta-secondary px-1.5 py-0.5 text-[10px]"
                                  >
                                    {t("Cancel", "Batal")}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  aria-label={t(`Delete webhook ${wh.name}`, `Hapus webhook ${wh.name}`)}
                                  onClick={() => setConfirmDeleteKey(`wh:${wh.id}`)}
                                  className="text-[var(--k3-text-tertiary)] hover:text-[#E5484D]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 rounded-[7px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-2.5 py-1 text-[10.5px] text-[var(--k3-text-secondary)]">
                            <span className="truncate font-mono">
                              {t("Secret:", "Rahasia:")}{" "}
                              <span className="text-[var(--k3-text-primary)]">
                                {secretRevealed ? wh.secret : maskedSecret}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedWebhookSecretIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(wh.id)) next.delete(wh.id);
                                  else next.add(wh.id);
                                  return next;
                                })
                              }
                              aria-label={
                                secretRevealed
                                  ? t("Hide webhook secret", "Sembunyikan rahasia webhook")
                                  : t("Show webhook secret", "Tampilkan rahasia webhook")
                              }
                              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
                            >
                              {secretRevealed ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                              <span>{secretRevealed ? t("Hide", "Tutup") : t("Reveal", "Lihat")}</span>
                            </button>
                          </div>
                          {wh.promptTemplate ? (
                            <div className="flex items-start justify-between gap-2 rounded-[7px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-2.5 py-1.5 text-[10.5px] text-[var(--k3-text-secondary)]">
                              <pre className="max-h-16 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed">
                                {wh.promptTemplate}
                              </pre>
                              <button
                                type="button"
                                onClick={() => {
                                  setWhPromptTemplate(wh.promptTemplate);
                                  setStatusNote(
                                    t(
                                      `Loaded prompt template from "${wh.name}" into the form above.`,
                                      `Templat prompt dari "${wh.name}" dimuat ke formulir di atas.`,
                                    ),
                                  );
                                }}
                                title={t("Load template into form", "Muat templat ke formulir")}
                                className="k3-cta-secondary shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                              >
                                {t("Reuse", "Pakai")}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-2 pt-2">
                  <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                    {t("Recent Workflow Runs", "Eksekusi Alur Kerja Terbaru")} ({workflowRuns.length})
                  </div>
                  <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                    {workflowRuns.slice(0, 5).map((run) => (
                      <div key={run.id} className="space-y-1.5 p-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[var(--k3-text-primary)]">
                            {t("Run", "Eksekusi")} {run.id.slice(0, 8)}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                              run.status === "completed"
                                ? "bg-[#2CE58B]/15 text-[#2CE58B]"
                                : run.status === "failed"
                                  ? "bg-[#E5484D]/15 text-[#E5484D]"
                                  : "bg-[#5E6AD2]/15 text-[#8A94E8]"
                            }`}
                          >
                            {run.status}
                          </span>
                        </div>
                        {run.stepResults.map((sr) => (
                          <div
                            key={sr.stepId}
                            className="rounded-[7px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] p-2 text-[11px]"
                          >
                            <div className="flex justify-between font-medium text-[var(--k3-text-primary)]">
                              <span>{sr.stepName}</span>
                              <span className="font-mono text-[#8A94E8]">{sr.status}</span>
                            </div>
                            {sr.output && (
                              <div className="mt-1 line-clamp-2 text-[var(--k3-text-secondary)]">
                                {sr.output}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: MESSAGING BRIDGES (WHATSAPP QR / TELEGRAM / DISCORD / SLACK) */}
          {tab === "bridges" && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form onSubmit={handleCreateBridge} className="k3-surface space-y-3 p-4 lg:col-span-5">
                <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t(
                    "Connect WhatsApp / Telegram / Discord / Slack Bridge",
                    "Hubungkan Bridge WhatsApp / Telegram / Discord / Slack",
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    aria-label={t("Bridge platform", "Platform bridge")}
                    value={bridgePlatform}
                    onChange={(e) => {
                      const next = e.target.value as MessagingPlatform;
                      setBridgePlatform(next);
                      setBridgeInboundMode(
                        next === "whatsapp"
                          ? "baileys-qr"
                          : next === "discord" || next === "slack"
                            ? "gateway"
                            : "polling",
                      );
                    }}
                    className="k3-input px-3 py-1.5 text-xs"
                  >
                    <option value="telegram">Telegram Bot</option>
                    <option value="discord">Discord Bot / Webhook</option>
                    <option value="slack">Slack Bot / Webhook</option>
                    <option value="whatsapp">
                      {t("WhatsApp (Baileys QR / Cloud)", "WhatsApp (QR Baileys / Cloud)")}
                    </option>
                  </select>
                  <select
                    value={bridgeInboundMode}
                    onChange={(e) => setBridgeInboundMode(e.target.value as MessagingInboundMode)}
                    aria-label={t("Bridge transport mode", "Mode transpor bridge")}
                    className="k3-input px-3 py-1.5 text-xs"
                  >
                    {bridgePlatform === "whatsapp" ? (
                      <>
                        <option value="baileys-qr">
                          {t("Baileys QR (Personal Account)", "QR Baileys (Akun Pribadi)")}
                        </option>
                        <option value="webhook">WhatsApp Cloud Webhook</option>
                      </>
                    ) : bridgePlatform === "telegram" ? (
                      <>
                        <option value="polling">
                          {t("Long Polling (2-Way Bot)", "Long Polling (Bot 2-Arah)")}
                        </option>
                        <option value="webhook">{t("Webhook Relay", "Relai Webhook")}</option>
                      </>
                    ) : bridgePlatform === "discord" ? (
                      <>
                        <option value="gateway">{t("Gateway WebSocket Bot", "Bot Gateway WebSocket")}</option>
                        <option value="webhook">{t("Webhook Relay", "Relai Webhook")}</option>
                      </>
                    ) : (
                      <>
                        <option value="gateway">{t("Socket Mode App", "Aplikasi Socket Mode")}</option>
                        <option value="webhook">{t("Webhook Relay", "Relai Webhook")}</option>
                      </>
                    )}
                  </select>
                </div>
                <input
                  aria-label={t("Bridge label", "Label bridge")}
                  value={bridgeName}
                  onChange={(e) => setBridgeName(e.target.value)}
                  placeholder={t(
                    "Bridge Label (e.g. Support WhatsApp / Dev Discord)",
                    "Label Bridge (mis. WhatsApp Dukungan / Discord Dev)",
                  )}
                  className="k3-input w-full px-3 py-1.5 text-xs"
                />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <select
                    aria-label={t("Bridge target type", "Jenis target bridge")}
                    value={bridgeTargetType}
                    onChange={(e) => {
                      const next = e.target.value as "agent" | "channel";
                      setBridgeTargetType(next);
                      setBridgeTargetId(next === "agent" ? (agents[0]?.id ?? "") : (channels[0]?.id ?? ""));
                    }}
                    className="k3-input px-3 py-1.5 text-xs"
                  >
                    <option value="agent">{t("Route to Agent", "Arahkan ke Agen")}</option>
                    <option value="channel">{t("Route to Channel", "Arahkan ke Kanal")}</option>
                  </select>
                  <select
                    aria-label={t("Bridge target", "Target bridge")}
                    value={bridgeTargetId}
                    onChange={(e) => setBridgeTargetId(e.target.value)}
                    className="k3-input px-3 py-1.5 text-xs"
                  >
                    {bridgeTargetType === "agent" ? (
                      agents.length > 0 ? (
                        agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))
                      ) : (
                        <option value="" disabled>
                          {t("No agents available", "Belum ada agen")}
                        </option>
                      )
                    ) : channels.length > 0 ? (
                      channels.map((c) => (
                        <option key={c.id} value={c.id}>
                          #{c.name}
                        </option>
                      ))
                    ) : (
                      <option value="" disabled>
                        {t("No channels available", "Belum ada kanal")}
                      </option>
                    )}
                  </select>
                </div>
                {bridgePlatform === "whatsapp" && bridgeInboundMode === "baileys-qr" ? (
                  <p className="rounded-[9px] border border-[#2CE58B]/30 bg-[#2CE58B]/10 px-3 py-2 text-[11px] text-[#2CE58B]">
                    {t(
                      "No Meta API token needed. Save the bridge, then click Connect QR and scan with WhatsApp Linked Devices.",
                      "Tidak perlu token Meta API. Simpan bridge, lalu klik Hubungkan QR dan pindai lewat Perangkat Tertaut WhatsApp.",
                    )}
                  </p>
                ) : (
                  <>
                    <PasswordInput
                      aria-label={t("Bridge bot token", "Token bot bridge")}
                      value={bridgeBotToken}
                      onChange={(e) => setBridgeBotToken(e.target.value)}
                      placeholder={
                        bridgePlatform === "slack"
                          ? t(
                              "Slack Bot Token xoxb-... (or Signing Secret for webhook)",
                              "Token Bot Slack xoxb-... (atau Signing Secret untuk webhook)",
                            )
                          : bridgePlatform === "discord"
                            ? t(
                                "Discord Bot Token (or shared webhook secret)",
                                "Token Bot Discord (atau secret webhook bersama)",
                              )
                            : bridgeInboundMode === "webhook"
                              ? t(
                                  "Access Token | Webhook Verify/Secret Token",
                                  "Token Akses | Token Verifikasi/Secret Webhook",
                                )
                              : t("Bot Token / Access Token", "Token Bot / Token Akses")
                      }
                      className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                    />
                    <input
                      aria-label={t("Bridge webhook URL", "URL webhook bridge")}
                      value={bridgeWebhookUrl}
                      onChange={(e) => setBridgeWebhookUrl(e.target.value)}
                      placeholder={
                        bridgePlatform === "slack"
                          ? bridgeInboundMode === "gateway"
                            ? t(
                                "Slack App Token xapp-... (required for Socket Mode)",
                                "Token Slack App xapp-... (wajib untuk Socket Mode)",
                              )
                            : t(
                                "Slack Incoming Webhook URL https://hooks.slack.com/... (optional)",
                                "URL Incoming Webhook Slack https://hooks.slack.com/... (opsional)",
                              )
                          : bridgePlatform === "discord"
                            ? "https://discord.com/api/webhooks/..."
                            : t(
                                "Optional Webhook URL / Cloud Endpoint",
                                "URL Webhook / Endpoint Cloud (Opsional)",
                              )
                      }
                      className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                    />
                  </>
                )}
                <input
                  aria-label={t("Default chat or channel ID", "ID chat atau kanal bawaan")}
                  value={bridgeChatId}
                  onChange={(e) => setBridgeChatId(e.target.value)}
                  placeholder={t(
                    "Default Channel / Chat ID / JID (optional)",
                    "ID Kanal / Chat / JID Bawaan (opsional)",
                  )}
                  className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                />
                <input
                  aria-label={t("Allowed senders whitelist", "Daftar pengirim diizinkan")}
                  value={bridgeAllowedSenders}
                  onChange={(e) => setBridgeAllowedSenders(e.target.value)}
                  placeholder={t(
                    "Allowed senders whitelist (comma-separated, optional)",
                    "Daftar pengirim diizinkan (pisahkan koma, opsional)",
                  )}
                  className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                />
                <K3Checkbox
                  checked={bridgeMediaEnabled}
                  onChange={setBridgeMediaEnabled}
                  className="text-xs text-[var(--k3-text-secondary)]"
                  label={t(
                    "Enable bi-directional media / image / document attachments",
                    "Aktifkan lampiran media / gambar / dokumen dua arah",
                  )}
                />
                <button type="submit" className="k3-cta-primary w-full px-3 py-2 text-xs transition">
                  {t("Save Messaging Bridge", "Simpan Bridge Pesan")}
                </button>
              </form>

              <div className="space-y-2.5 lg:col-span-7">
                <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("Active Messaging Bridges", "Bridge Pesan Aktif")} ({bridges.length})
                </div>
                <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                  {bridges.map((b) => (
                    <div key={b.id} className="k3-row-hover space-y-2 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <BrandIcon name={b.platform} size="sm" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                                {b.platform}/{b.inboundMode}
                              </span>
                              <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                                {b.name}
                              </span>
                              {b.connectedIdentity ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#2CE58B]">
                                  <K3StatusDot tone="healthy" />
                                  {b.connectedIdentity}
                                </span>
                              ) : null}
                            </div>
                            {b.lastError && (
                              <div className="mt-1 text-[11px] text-[#E5484D]">{b.lastError}</div>
                            )}
                            {b.inboundMode === "webhook" && (
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#8A94E8]">
                                <span>
                                  Inbound:{" "}
                                  {bridgeInfo?.publicUrl?.trim().replace(/\/+$/, "") ||
                                    `http://127.0.0.1:${bridgeInfo?.port ?? 4820}`}
                                  /webhooks/bridge/{b.id}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await window.sapbot.toggleBridge(b.id, !b.enabled);
                                await loadAll();
                              } catch (err) {
                                setStatusNote(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to toggle bridge.", "Gagal mengubah status bridge."),
                                );
                              }
                            }}
                            className={`rounded-[7px] border px-2 py-1 text-[10px] font-semibold ${
                              b.enabled
                                ? "border-[#2CE58B]/40 bg-[#2CE58B]/15 text-[#2CE58B]"
                                : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[var(--k3-text-secondary)]"
                            }`}
                          >
                            {b.enabled ? t("On", "Aktif") : t("Off", "Mati")}
                          </button>
                          {b.platform === "whatsapp" && b.inboundMode === "baileys-qr" ? (
                            b.connectedIdentity ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await window.sapbot.disconnectWhatsAppBridge(b.id);
                                    await loadAll();
                                    setStatusNote(
                                      t(
                                        `Disconnected WhatsApp bridge "${b.name}".`,
                                        `Bridge WhatsApp "${b.name}" diputus.`,
                                      ),
                                    );
                                  } catch (err) {
                                    setStatusNote(
                                      err instanceof Error
                                        ? err.message
                                        : t(
                                            "Failed to disconnect WhatsApp bridge.",
                                            "Gagal memutus bridge WhatsApp.",
                                          ),
                                    );
                                  }
                                }}
                                className="k3-cta-danger inline-flex items-center gap-1 px-2.5 py-1 text-xs"
                              >
                                <Unlink className="h-3 w-3" />
                                {t("Disconnect", "Putuskan")}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  setStatusNote(
                                    t(
                                      "Starting WhatsApp Baileys QR session...",
                                      "Memulai sesi QR WhatsApp Baileys...",
                                    ),
                                  );
                                  try {
                                    const res = await window.sapbot.connectWhatsAppBridge(b.id);
                                    await loadAll();
                                    setStatusNote(
                                      res.qrDataUrl
                                        ? t(
                                            "Scan WhatsApp QR code on this card.",
                                            "Pindai kode QR WhatsApp pada kartu ini.",
                                          )
                                        : t(
                                            `WhatsApp status: ${res.status}`,
                                            `Status WhatsApp: ${res.status}`,
                                          ),
                                    );
                                  } catch (err) {
                                    setStatusNote(
                                      err instanceof Error
                                        ? err.message
                                        : t(
                                            "Failed to start WhatsApp QR session.",
                                            "Gagal memulai sesi QR WhatsApp.",
                                          ),
                                    );
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded-[8px] border border-[#2CE58B]/40 bg-[#2CE58B]/15 px-2.5 py-1 text-xs font-medium text-[#2CE58B] hover:bg-[#2CE58B]/25"
                              >
                                <QrCode className="h-3 w-3" />
                                {t("Connect QR", "Hubungkan QR")}
                              </button>
                            )
                          ) : null}
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await window.sapbot.testBridge(b.id);
                                setStatusNote(
                                  res.ok
                                    ? t("Test message delivered!", "Pesan uji terkirim!")
                                    : t(`Bridge error: ${res.error}`, `Galat bridge: ${res.error}`),
                                );
                              } catch (err) {
                                setStatusNote(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to test bridge.", "Gagal menguji bridge."),
                                );
                              }
                            }}
                            className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs"
                          >
                            <Send className="h-3 w-3" />
                            {t("Test", "Uji")}
                          </button>
                          {confirmDeleteKey === `bridge:${b.id}` ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  setConfirmDeleteKey(null);
                                  try {
                                    await window.sapbot.deleteBridge(b.id);
                                    await loadAll();
                                  } catch (err) {
                                    setStatusNote(
                                      err instanceof Error
                                        ? err.message
                                        : t("Failed to delete bridge.", "Gagal menghapus bridge."),
                                    );
                                  }
                                }}
                                className="k3-cta-danger px-2 py-0.5 text-[10px]"
                              >
                                {t("Delete?", "Hapus?")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(null)}
                                className="k3-cta-secondary px-1.5 py-0.5 text-[10px]"
                              >
                                {t("Cancel", "Batal")}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              aria-label={t(`Delete bridge ${b.name}`, `Hapus bridge ${b.name}`)}
                              onClick={() => setConfirmDeleteKey(`bridge:${b.id}`)}
                              className="p-1 text-[var(--k3-text-tertiary)] hover:text-[#E5484D]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {b.qrDataUrl ? (
                        <div className="flex items-center gap-3 rounded-[9px] border border-[#2CE58B]/30 bg-[var(--k3-bg-pane)] p-3">
                          <img
                            src={b.qrDataUrl}
                            alt={t("WhatsApp QR pairing code", "Kode QR pemasangan WhatsApp")}
                            className="h-36 w-36 rounded-lg bg-white p-1.5"
                          />
                          <div className="space-y-1 text-xs">
                            <div className="font-semibold text-[#2CE58B]">
                              {t("Scan with WhatsApp", "Pindai dengan WhatsApp")}
                            </div>
                            <p className="text-[11px] text-[var(--k3-text-secondary)]">
                              {t(
                                "Open WhatsApp on your phone -> Linked Devices -> Link a Device -> point camera at this QR code.",
                                "Buka WhatsApp di ponsel -> Perangkat Tertaut -> Tautkan Perangkat -> arahkan kamera ke kode QR ini.",
                              )}
                            </p>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>

              {outboundDeliveries.length > 0 && (
                <div className="space-y-2 border-t border-[var(--k3-border-subtle)] pt-4 lg:col-span-12">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--k3-text-primary)]">
                    <span>
                      {t("Outbound Delivery Queue", "Antrean Pengiriman Keluar")} ({outboundDeliveries.length}
                      )
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadAll()}
                      className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      {t("Refresh", "Segarkan")}
                    </button>
                  </div>
                  <div className="k3-surface max-h-56 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
                    {outboundDeliveries.map((item) => {
                      const isUncertain = item.status === "uncertain";
                      return (
                        <div key={item.id} className="k3-row-hover px-3 py-2 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[var(--k3-text-primary)]">
                              {item.targetType}:{item.targetId}
                            </span>
                            <span
                              className={`font-mono text-[10px] ${
                                item.status === "delivered"
                                  ? "text-[#2CE58B]"
                                  : item.status === "failed"
                                    ? "text-[#E5484D]"
                                    : "text-[#FF9829]"
                              }`}
                            >
                              {isUncertain ? t("uncertain", "belum pasti") : item.status} ({item.attempts}/
                              {item.maxAttempts})
                            </span>
                          </div>
                          {isUncertain ? (
                            <div
                              data-testid="outbound-delivery-uncertain-warning"
                              className="mt-1 text-[10.5px] text-[#FF9829]"
                            >
                              {t(
                                "Delivery uncertain (timeout) — check destination before retrying",
                                "Status belum pasti (timeout) — periksa tujuan dulu sebelum kirim ulang",
                              )}
                            </div>
                          ) : item.lastError ? (
                            <div className="mt-1 truncate text-[10.5px] text-[#E5484D]">{item.lastError}</div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: ENTERPRISE CONNECTORS */}
          {tab === "connectors" && <ConnectorsPanel onNotify={setStatusNote} />}

          {/* TAB: BROWSER PROXIES */}
          {tab === "proxies" && <BrowserProxiesPanel onNotify={setStatusNote} />}

          {/* TAB 4: PASSWORD VAULT */}
          {tab === "vault" && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form onSubmit={handleCreateVault} className="k3-surface space-y-3 p-4 lg:col-span-5">
                <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t(
                    "Store Encrypted Credential (AES-256-GCM)",
                    "Simpan Kredensial Terenkripsi (AES-256-GCM)",
                  )}
                </div>
                <input
                  aria-label={t("Vault credential label", "Label kredensial brankas")}
                  value={vaultLabel}
                  onChange={(e) => setVaultLabel(e.target.value)}
                  placeholder={t(
                    "Label (e.g. GitHub Staging / Admin Portal)",
                    "Label (mis. GitHub Staging / Portal Admin)",
                  )}
                  className="k3-input w-full px-3 py-1.5 text-xs"
                />
                <input
                  aria-label={t("Vault credential domain", "Domain kredensial brankas")}
                  value={vaultDomain}
                  onChange={(e) => setVaultDomain(e.target.value)}
                  placeholder={t("Domain (e.g. github.com)", "Domain (mis. github.com)")}
                  className="k3-input w-full px-3 py-1.5 text-xs"
                />
                <input
                  aria-label={t("Vault username or email", "Nama pengguna atau email brankas")}
                  value={vaultUsername}
                  onChange={(e) => setVaultUsername(e.target.value)}
                  placeholder={t("Username / Email", "Nama Pengguna / Email")}
                  className="k3-input w-full px-3 py-1.5 text-xs"
                />
                <PasswordInput
                  aria-label={t("Vault password or secret token", "Kata sandi atau token rahasia brankas")}
                  value={vaultSecret}
                  onChange={(e) => setVaultSecret(e.target.value)}
                  placeholder={t("Password / Secret Token", "Kata Sandi / Token Rahasia")}
                  className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                />
                <button type="submit" className="k3-cta-primary w-full px-3 py-2 text-xs transition">
                  {t("Encrypt & Save to Vault", "Enkripsi & Simpan ke Brankas")}
                </button>
              </form>

              <div className="space-y-2.5 lg:col-span-7">
                <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t(
                    `Vault Items (${vaultItems.length}) — Available for Embedded Browser Autofill`,
                    `Item Brankas (${vaultItems.length}) — Tersedia untuk Isi Otomatis Peramban Tersemat`,
                  )}
                </div>
                <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                  {vaultItems.map((item) => (
                    <div
                      key={item.id}
                      className="k3-row-hover flex flex-wrap items-center justify-between gap-2 p-3.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-[var(--k3-text-primary)]">
                          {item.label}
                        </div>
                        <div className="truncate text-[11px] text-[var(--k3-text-secondary)]">
                          {item.username || t("no-username", "tanpa-username")} ·{" "}
                          {item.domain || t("any-domain", "semua-domain")} · AES-256-GCM
                        </div>
                      </div>
                      {confirmDeleteKey === `vault:${item.id}` ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmDeleteKey(null);
                              try {
                                await window.sapbot.deleteVaultItem(item.id);
                                await loadAll();
                              } catch (err) {
                                setStatusNote(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to delete vault item.", "Gagal menghapus item brankas."),
                                );
                              }
                            }}
                            className="k3-cta-danger px-2 py-0.5 text-[10px]"
                          >
                            {t("Delete?", "Hapus?")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(null)}
                            className="k3-cta-secondary px-1.5 py-0.5 text-[10px]"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={t(
                            `Delete vault item ${item.label}`,
                            `Hapus item brankas ${item.label}`,
                          )}
                          onClick={() => setConfirmDeleteKey(`vault:${item.id}`)}
                          className="p-1 text-[var(--k3-text-tertiary)] hover:text-[#E5484D]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: COMPUTER USE (macOS / Linux Desktop CUA) */}
          {tab === "cua" && (
            <div className="space-y-4">
              <div className="k3-surface flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-[var(--k3-text-primary)]">
                    {t(
                      "Computer Use Driver (Mac & Linux VPS Virtual Desktop)",
                      "Driver Kontrol Komputer (Mac & Desktop Virtual VPS Linux)",
                    )}
                  </div>
                  <div className="text-xs text-[var(--k3-text-secondary)]">
                    {t(
                      "Allows SapBot and your agents to capture the active host screen, inspect the active window, open apps, and automate keyboard/mouse input with your consent.",
                      "Mengizinkan SapBot dan agen Anda menangkap layar host aktif, memeriksa jendela aktif, membuka aplikasi, dan mengotomatiskan input keyboard/mouse dengan persetujuan Anda.",
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const next = await window.sapbot.setComputerUseEnabled(!cuaEnabled);
                      setCuaEnabled(next.enabled);
                      setStatusNote(
                        t(
                          `Computer Use ${next.enabled ? "enabled" : "disabled"}.`,
                          `Kontrol Komputer ${next.enabled ? "diaktifkan" : "dinonaktifkan"}.`,
                        ),
                      );
                    } catch (err) {
                      setStatusNote(
                        err instanceof Error
                          ? err.message
                          : t(
                              "Failed to update Computer Use state.",
                              "Gagal mengubah status Kontrol Komputer.",
                            ),
                      );
                    }
                  }}
                  className={`px-4 py-2 text-xs transition ${
                    cuaEnabled ? "k3-cta-primary" : "k3-cta-secondary"
                  }`}
                >
                  {cuaEnabled
                    ? t("Enabled (Click to Disable)", "Aktif (Klik untuk Nonaktifkan)")
                    : t("Enable Computer Use", "Aktifkan Kontrol Komputer")}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await window.sapbot.runComputerUseAction({ action: "screenshot" });
                      setCuaResult(res);
                    } catch (err) {
                      setStatusNote(
                        err instanceof Error
                          ? err.message
                          : t("Failed to capture screen.", "Gagal menangkap layar."),
                      );
                    }
                  }}
                  className="k3-cta-secondary px-3 py-2 text-xs"
                >
                  {t("Capture Host Screen", "Tangkap Layar Host")}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await window.sapbot.runComputerUseAction({ action: "active_window" });
                      setCuaResult(res);
                    } catch (err) {
                      setStatusNote(
                        err instanceof Error
                          ? err.message
                          : t("Failed to inspect active window.", "Gagal memeriksa jendela aktif."),
                      );
                    }
                  }}
                  className="k3-cta-secondary px-3 py-2 text-xs"
                >
                  {t("Inspect Active Window", "Periksa Jendela Aktif")}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await window.sapbot.runComputerUseAction({ action: "clipboard_get" });
                      setCuaResult(res);
                    } catch (err) {
                      setStatusNote(
                        err instanceof Error
                          ? err.message
                          : t("Failed to read clipboard.", "Gagal membaca papan klip."),
                      );
                    }
                  }}
                  className="k3-cta-secondary px-3 py-2 text-xs"
                >
                  {t("Read Host Clipboard", "Baca Papan Klip Host")}
                </button>
                <div className="flex items-center gap-1.5">
                  <input
                    aria-label={t("App name to launch", "Nama aplikasi untuk dibuka")}
                    value={cuaAppName}
                    onChange={(e) => setCuaAppName(e.target.value)}
                    placeholder={t("App name", "Nama aplikasi")}
                    className="k3-input px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await window.sapbot.runComputerUseAction({
                          action: "open_app",
                          appName: cuaAppName,
                        });
                        setCuaResult(res);
                      } catch (err) {
                        setStatusNote(
                          err instanceof Error
                            ? err.message
                            : t("Failed to launch app.", "Gagal membuka aplikasi."),
                        );
                      }
                    }}
                    className="k3-cta-primary px-3 py-1.5 text-xs transition"
                  >
                    {t("Launch App", "Buka Aplikasi")}
                  </button>
                </div>
              </div>

              {cuaResult && (
                <div className="k3-surface space-y-2 p-4 text-xs">
                  <div className="font-semibold text-[#8A94E8]">{cuaResult.summary}</div>
                  {cuaResult.data && (
                    <pre className="max-h-32 overflow-auto rounded-[8px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] p-2 font-mono text-[11px] text-[var(--k3-text-secondary)]">
                      {cuaResult.data}
                    </pre>
                  )}
                  {cuaResult.screenshotDataUrl && (
                    <img
                      src={cuaResult.screenshotDataUrl}
                      alt={t("macOS Screen Capture", "Tangkapan Layar macOS")}
                      className="max-h-72 rounded-[8px] border border-[var(--k3-border-subtle)] object-contain"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 6: THEMES, CLI IMPORTER & DIAGNOSTICS */}
          {tab === "themes" && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-6">
                <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t(
                    "Appearance & Custom Theme Palettes (~/.sapbot/themes/*.json)",
                    "Tampilan & Palet Tema Kustom (~/.sapbot/themes/*.json)",
                  )}
                </div>
                <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                  {themes.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => onThemeChange(theme.id)}
                      className={`flex w-full items-center justify-between p-3 text-left transition ${
                        activeThemeId === theme.id ? "bg-[#5E6AD2]/15" : "k3-row-hover"
                      }`}
                    >
                      <div>
                        <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                          {theme.name}
                        </div>
                        <div className="text-[11px] text-[var(--k3-text-secondary)]">
                          {theme.appearance} ·{" "}
                          {theme.source === "file"
                            ? t("Custom JSON", "JSON Kustom")
                            : t("Built-in", "Bawaan")}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        {[
                          theme.colors.canvas,
                          theme.colors.surface,
                          theme.colors.accent,
                          theme.colors.success,
                        ].map((hex) => (
                          <span
                            key={hex}
                            style={{ backgroundColor: hex }}
                            className="h-4 w-4 rounded-full border border-white/20"
                          />
                        ))}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-4 lg:col-span-6">
                {/* Import existing CLI sessions */}
                <div className="k3-surface space-y-2.5 p-4">
                  <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                    {t(
                      "Import Existing Claude / Codex CLI Sessions",
                      "Impor Sesi CLI Claude / Codex yang Ada",
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--k3-text-secondary)]">
                    {t(
                      "Scans ~/.claude/projects and ~/.codex/sessions for local transcripts and imports them into the selected SapBot agent.",
                      "Memindai ~/.claude/projects dan ~/.codex/sessions untuk transkrip lokal dan mengimpornya ke agen SapBot terpilih.",
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <select
                      aria-label={t("Target agent for CLI import", "Agen target impor CLI")}
                      value={importAgentId}
                      onChange={(e) => setImportAgentId(e.target.value)}
                      className="k3-input min-w-0 flex-1 px-3 py-1.5 text-xs"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={cliBusy || !importAgentId}
                      onClick={async () => {
                        setCliBusy(true);
                        try {
                          const res = await window.sapbot.importCliHistory(importAgentId);
                          setStatusNote(res.summary);
                          await onRefreshAgents();
                        } catch (err) {
                          setStatusNote(
                            err instanceof Error
                              ? err.message
                              : t("Failed to import CLI history.", "Gagal mengimpor riwayat CLI."),
                          );
                        } finally {
                          setCliBusy(false);
                        }
                      }}
                      className="k3-cta-primary px-3.5 py-1.5 text-xs transition disabled:opacity-50"
                    >
                      {t("Import History", "Impor Riwayat")}
                    </button>
                  </div>
                </div>

                {/* One-click CLI installer */}
                <div className="k3-surface space-y-2.5 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--k3-text-primary)]">
                    <Cpu className="h-3.5 w-3.5 text-[#5E6AD2]" />
                    {t(
                      "One-Click CLI Binary Installer / Updater",
                      "Pemasang / Pembaru Biner CLI Sekali Klik",
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {(["claude", "codex", "opencode", "gemini", "cline"] as const).map((pid) => {
                      const avail = providers.find((p) => p.id === pid);
                      return (
                        <button
                          key={pid}
                          type="button"
                          disabled={cliBusy}
                          onClick={async () => {
                            setCliBusy(true);
                            setStatusNote(
                              t(
                                `Installing/updating ${PROVIDER_CATALOG[pid].displayName}...`,
                                `Memasang/memperbarui ${PROVIDER_CATALOG[pid].displayName}...`,
                              ),
                            );
                            try {
                              const res = await window.sapbot.installCli(pid);
                              setStatusNote(res.output.slice(0, 180));
                              await onRefreshAgents();
                            } catch (err) {
                              setStatusNote(
                                err instanceof Error
                                  ? err.message
                                  : t(
                                      `Failed to install ${PROVIDER_CATALOG[pid].displayName}.`,
                                      `Gagal memasang ${PROVIDER_CATALOG[pid].displayName}.`,
                                    ),
                              );
                            } finally {
                              setCliBusy(false);
                            }
                          }}
                          className="k3-row-hover flex items-center justify-between rounded-[9px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-3 py-2 text-left text-xs hover:border-[#5E6AD2]/50"
                        >
                          <div>
                            <div className="font-medium text-[var(--k3-text-primary)]">
                              {PROVIDER_CATALOG[pid].displayName}
                            </div>
                            <div className="text-[10px] text-[var(--k3-text-secondary)]">
                              {avail?.available
                                ? t("Installed • Update", "Terpasang • Perbarui")
                                : t("Download CLI", "Unduh CLI")}
                            </div>
                          </div>
                          <Download className="h-3.5 w-3.5 text-[#5E6AD2]" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Privacy-safe diagnostics export */}
                <div className="k3-surface flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                      {t("Diagnostics & Metadata Export", "Ekspor Diagnostik & Metadata")}
                    </div>
                    <div className="text-[11px] text-[var(--k3-text-secondary)]">
                      {t(
                        "Copy a privacy-safe JSON snapshot (redacting API keys & secrets) to clipboard.",
                        "Salin cuplikan JSON aman-privasi (kunci API & rahasia disensor) ke papan klip.",
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleExportDiagnostics}
                    className="k3-cta-secondary px-3 py-1.5 text-xs"
                  >
                    {t("Copy Diagnostics JSON", "Salin JSON Diagnostik")}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <McpConfigModal
        open={Boolean(editingMcpServer)}
        existingServer={editingMcpServer}
        appEntry={
          editingMcpServer
            ? (MARKETPLACE_APPS.find((item) => item.name === editingMcpServer.name) ?? null)
            : null
        }
        isRemoteLinux={bridgeInfo?.mode === "vps" || bridgeInfo?.platform === "linux"}
        onClose={() => setEditingMcpServer(null)}
        onSaved={async (updated) => {
          setEditingMcpServer(updated);
          await loadAll();
        }}
        onNotify={(msg) => setStatusNote(msg)}
      />
    </MotionDialog>
  );
}
