import type {
  Agent,
  CapabilityCatalogItem,
  CapabilityPermissionLevel,
  CapabilityVerificationStatus,
  CreateAgentInput,
  McpServer,
  MessagingBridge,
  SkillSummary,
} from "@sapbot/contracts";
import {
  AlertTriangle,
  BookOpen,
  Bot,
  Check,
  Code,
  Download,
  Eye,
  FileText,
  Folder,
  LayoutGrid,
  Link2,
  Plus,
  Search,
  Settings2,
  Shield,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  MARKETPLACE_AGENT_TEMPLATES,
  MARKETPLACE_APPS,
  MARKETPLACE_SKILLS,
  type MarketplaceAppEntry,
} from "../data/marketplace-catalog";
import { useI18n } from "../i18n";
import { BotAvatar } from "./BotAvatar.js";
import { BrandIcon } from "./BrandIcon.js";
import { K3Skeleton } from "./K3Primitives.js";
import { MarkdownBody } from "./MarkdownBody.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { SkillStudioModal } from "./SkillStudioModal.js";
import { McpConfigModal } from "./settings/server/McpConfigModal.js";
import {
  McpKeyValueEditor,
  type McpKeyValuePair,
  mcpPairsToRecord,
  parseArgsString,
} from "./settings/server/McpKeyValueEditor.js";

interface MarketplaceCatalogViewProps {
  agents: Agent[];
  mcpServers: McpServer[];
  bridges: MessagingBridge[];
  installedSkills: SkillSummary[];
  defaultProviderId: string;
  onCreateAgent: (input: CreateAgentInput) => Promise<void>;
  onOpenAgentChat: (agentId: string) => void;
  onRefreshData: () => Promise<void>;
  onInstalledSkillsChanged: (next: SkillSummary[]) => void;
  onFlash: (msg: string) => void;
}

type MarketTab = "apps" | "agents" | "skills" | "governance";
type FilterPill = "all" | "verified" | "public";

const APP_CATEGORY_ACCENTS: Record<string, string> = {
  Productivity: "#FF4D8D",
  "Project Management": "#A67BFF",
  Documents: "#FF9829",
  "Design & Media": "#29E0D4",
  "Developer Tools": "#2CE58B",
  "Cloud & Infra": "#2CE58B",
  Security: "#F05252",
  "Business & CRM": "#A67BFF",
  "Web & Research": "#FF9829",
  Utilities: "#9499AC",
};

export function MarketplaceCatalogView({
  agents,
  mcpServers,
  bridges,
  installedSkills,
  defaultProviderId,
  onCreateAgent,
  onOpenAgentChat,
  onRefreshData,
  onInstalledSkillsChanged,
  onFlash,
}: MarketplaceCatalogViewProps): React.JSX.Element {
  const { language, t } = useI18n();
  const [tab, setTab] = useState<MarketTab>("apps");
  const [search, setSearch] = useState("");
  const [filterPill, setFilterPill] = useState<FilterPill>("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [customAppOpen, setCustomAppOpen] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customCommand, setCustomCommand] = useState("");
  const [customEnvPairs, setCustomEnvPairs] = useState<McpKeyValuePair[]>([]);
  const [customHeaderPairs, setCustomHeaderPairs] = useState<McpKeyValuePair[]>([]);
  const [isRemoteLinux, setIsRemoteLinux] = useState(false);
  const [configModalState, setConfigModalState] = useState<{
    appEntry: MarketplaceAppEntry | null;
    existingServer: McpServer | null;
  } | null>(null);
  const [customUrlOpen, setCustomUrlOpen] = useState(false);
  const [skillUrlDraft, setSkillUrlDraft] = useState("");
  const [installingSkillUrl, setInstallingSkillUrl] = useState(false);
  const [governanceItems, setGovernanceItems] = useState<CapabilityCatalogItem[]>([]);
  const [loadingGovernance, setLoadingGovernance] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioSkillPath, setStudioSkillPath] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<{
    kind: "agent" | "skill";
    title: string;
    subtitle: string;
    body: string;
    onInstall: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void window.sapbot
      .getBridgeInfo()
      .then((info) => {
        if (!active) return;
        setIsRemoteLinux(info?.mode === "vps" || info?.platform === "linux");
      })
      .catch(() => {
        // Fallback when bridge info is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const loadGovernanceCatalog = useCallback(async () => {
    setLoadingGovernance(true);
    try {
      const items = await window.sapbot.listCapabilityCatalog();
      setGovernanceItems(items);
    } catch {
      // Host might require unlock or be offline
    } finally {
      setLoadingGovernance(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "governance") {
      void loadGovernanceCatalog();
    }
  }, [tab, loadGovernanceCatalog]);

  const q = search.trim().toLowerCase();

  const installedAppBadges = useMemo(() => {
    const items: Array<{ id: string; name: string; label: string; color: string }> = [
      ...bridges.map((b) => {
        const name = b.name || b.platform;
        return { id: `br-${b.id}`, name, label: name, color: "#A1A1AA" };
      }),
      ...mcpServers.map((m) => ({
        id: `mcp-${m.id}`,
        name: m.name,
        label: `${m.name} (${m.tools.length})`,
        color: !m.enabled
          ? "#71717A"
          : m.status === "connected"
            ? "#2CE58B"
            : m.status === "error"
              ? "#F43F5E"
              : "#71717A",
      })),
    ];
    return items.slice(0, 14);
  }, [bridges, mcpServers]);

  const appsByCategory = useMemo(() => {
    const filtered = MARKETPLACE_APPS.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.categoryId.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.descriptionId.toLowerCase().includes(q)
      );
    });
    const map = new Map<string, { label: string; items: typeof filtered }>();
    for (const app of filtered) {
      const catLabel = language === "id" ? app.categoryId : app.category;
      const entry = map.get(app.category) ?? { label: catLabel, items: [] };
      entry.items.push(app);
      map.set(app.category, entry);
    }
    return [...map.entries()];
  }, [language, q, selectedCategory]);

  const VERIFIED_TEMPLATE_ACCENTS = new Set(["emerald", "sky", "rose"]);

  const filteredTemplates = useMemo(() => {
    return MARKETPLACE_AGENT_TEMPLATES.filter((tpl) => {
      const isVerified = VERIFIED_TEMPLATE_ACCENTS.has(tpl.accent);
      if (filterPill === "verified" && !isVerified) return false;
      if (filterPill === "public" && isVerified) return false;
      if (!q) return true;
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.role.toLowerCase().includes(q) ||
        tpl.roleId.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.descriptionId.toLowerCase().includes(q)
      );
    });
  }, [filterPill, q]);

  const featuredAgent = filteredTemplates[0] ?? MARKETPLACE_AGENT_TEMPLATES[0];

  const handleInstallApp = async (appItem: MarketplaceAppEntry) => {
    const existingServer = mcpServers.find((s) => s.name === appItem.name) ?? null;
    const needsSetupModal = Boolean(
      existingServer ||
        appItem.authMethod === "oauth" ||
        (appItem.requiredEnv && appItem.requiredEnv.length > 0) ||
        (appItem.requiredHeaders && appItem.requiredHeaders.length > 0) ||
        (appItem.requiredArgs && appItem.requiredArgs.length > 0) ||
        (appItem.setupHint && appItem.authMethod !== "connector-sync") ||
        (appItem.platform === "macos" && isRemoteLinux),
    );
    if (needsSetupModal) {
      setConfigModalState({ appEntry: appItem, existingServer });
      return;
    }

    try {
      const created = await window.sapbot.createMcpServer({
        name: appItem.name,
        transport: appItem.transport,
        command: appItem.transport === "stdio" ? appItem.command : null,
        args: appItem.transport === "stdio" ? appItem.args : [],
        env: {},
        url: appItem.transport === "http" ? (appItem.url ?? null) : null,
        headers: {},
        enabled: true,
      });
      await onRefreshData();
      if (created.status === "connected") {
        onFlash(
          t(
            `Connected ${appItem.name} (${created.tools.length} tools)!`,
            `${appItem.name} terhubung (${created.tools.length} alat)!`,
          ),
        );
      } else {
        onFlash(
          t(
            `${appItem.name} saved (${created.status}): ${created.lastError ?? "check configuration"}`,
            `${appItem.name} tersimpan (${created.status}): ${created.lastError ?? "periksa konfigurasi"}`,
          ),
        );
        if (created.status === "error") {
          setConfigModalState({ appEntry: appItem, existingServer: created });
        }
      }
    } catch (err) {
      onFlash(
        err instanceof Error
          ? err.message
          : t(`Failed to connect ${appItem.name}.`, `Gagal menghubungkan ${appItem.name}.`),
      );
    }
  };

  return (
    <div className="flex flex-col gap-5 lg:flex-row">
      {/* Left Sidebar Navigation: Marketplace + Your Apps */}
      <aside className="k3-pane w-full shrink-0 space-y-4 rounded-2xl p-3.5 lg:w-56">
        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-bold tracking-wider text-[color:var(--k3-text-secondary)] uppercase">
            Marketplace
          </div>
          {(
            [
              { id: "apps", label: t("Apps", "Aplikasi"), icon: LayoutGrid },
              { id: "agents", label: t("Agents", "Agen"), icon: Bot },
              { id: "skills", label: t("Skills", "Skill"), icon: BookOpen },
              { id: "governance", label: t("Governance", "Tata Kelola"), icon: Shield },
            ] as const
          ).map((nav) => {
            const Icon = nav.icon;
            const active = tab === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                data-testid={`marketplace-nav-${nav.id}`}
                onClick={() => {
                  setTab(nav.id);
                  setSelectedCategory("all");
                }}
                className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-medium transition ${
                  active
                    ? "sapbot-active-chip font-semibold"
                    : "k3-row-hover border-transparent text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{nav.label}</span>
              </button>
            );
          })}
        </div>

        <div className="border-t border-[color:var(--k3-border-subtle)] pt-3">
          <div className="px-2 pb-1.5 text-[11px] font-semibold text-[color:var(--k3-text-secondary)]">
            {t("Your apps", "Aplikasi Anda")} ({installedAppBadges.length})
          </div>
          <div className="space-y-1">
            {installedAppBadges.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab("apps");
                  setSearch(item.name);
                }}
                className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
              >
                <BrandIcon name={item.name} size="xs" fallbackColor={item.color} />
                <span className="truncate">{item.label}</span>
              </button>
            ))}
            {installedAppBadges.length === 0 ? (
              <div className="px-2 py-1 text-[11px] text-[color:var(--k3-text-tertiary)]">
                {t("No MCP apps connected yet.", "Belum ada aplikasi MCP terhubung.")}
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      {/* Main Catalog Area */}
      <div className="k3-pane min-w-0 flex-1 space-y-5 rounded-2xl p-6">
        {/* Section Title + Optional Filter Pills */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-[color:var(--k3-text-primary)]">
              {tab === "apps" && t("Apps & Connectors", "Aplikasi & Konektor")}
              {tab === "agents" && t("Agents", "Agen")}
              {tab === "skills" && t("Skills", "Skill")}
              {tab === "governance" && t("Governed Capability Catalog", "Katalog Kapabilitas Terkelola")}
            </h2>
            <p className="mt-0.5 text-xs text-[color:var(--k3-text-secondary)]">
              {tab === "apps" &&
                t(
                  "Connect tools, MCP servers, and external services that your agents work with.",
                  "Hubungkan alat, server MCP, dan layanan eksternal yang digunakan agen.",
                )}
              {tab === "agents" &&
                t(
                  "Ready-made agents complete with system instructions and specialized workflows.",
                  "Templat agen siap pakai lengkap dengan instruksi sistem dan keahlian khusus.",
                )}
              {tab === "skills" &&
                t(
                  "Structured SKILL.md instructions that teach an agent a repeatable capability.",
                  "Instruksi terstruktur SKILL.md untuk mengajarkan tugas atau alat ke agen.",
                )}
              {tab === "governance" &&
                t(
                  "Manage shared Skills and MCP tools with source, version, owner, per-agent allowlist, dependencies, verification state, and enable/disable toggles.",
                  "Kelola Skill bersama dan server MCP beserta sumber, versi, pemilik, daftar agen diizinkan, dependensi, status verifikasi, dan tombol aktif/nonaktif.",
                )}
            </p>
          </div>

          {tab !== "apps" ? (
            <div className="k3-surface flex items-center rounded-xl p-0.5 text-xs">
              {(
                [
                  { id: "all", label: t("All", "Semua") },
                  { id: "verified", label: t("✓ Verified", "✓ Terverifikasi") },
                  { id: "public", label: t("Public", "Publik") },
                ] as const
              ).map((fp) => (
                <button
                  key={fp.id}
                  type="button"
                  onClick={() => setFilterPill(fp.id)}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    filterPill === fp.id
                      ? "sapbot-active-chip font-semibold"
                      : "text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                  }`}
                >
                  {fp.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Search + Right Primary Button */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-52 flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[color:var(--k3-text-tertiary)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={t("Search marketplace catalog", "Cari katalog marketplace")}
              placeholder={
                tab === "skills"
                  ? t("Search skills, or paste a GitHub link...", "Cari skill, atau tempel tautan GitHub...")
                  : t("Search apps, agents, skills...", "Cari aplikasi, agen, skill...")
              }
              className="k3-input w-full rounded-xl py-2 pr-3 pl-8 text-xs placeholder:text-[color:var(--k3-text-tertiary)] focus:outline-none"
            />
          </div>
          {tab === "apps" ? (
            <button
              type="button"
              onClick={() => setCustomAppOpen((v) => !v)}
              className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("Add custom", "Tambah kustom")}</span>
            </button>
          ) : tab === "skills" ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setStudioSkillPath(null);
                  setStudioOpen(true);
                }}
                className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{t("New Skill Studio", "Buat Skill Baru")}</span>
              </button>
              <button
                type="button"
                onClick={() => setCustomUrlOpen((v) => !v)}
                className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{t("Import URL", "Impor URL")}</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* Inline Custom App MCP Form */}
        {tab === "apps" && customAppOpen ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!customName.trim() || !customCommand.trim()) return;
              const trimmedCommand = customCommand.trim();
              const isHttp = /^https?:\/\//i.test(trimmedCommand);
              const tokens = isHttp ? [] : parseArgsString(trimmedCommand);
              const cmd = tokens[0] ?? "npx";
              const args = tokens.slice(1);
              try {
                const created = await window.sapbot.createMcpServer({
                  name: customName.trim(),
                  transport: isHttp ? "http" : "stdio",
                  command: isHttp ? null : cmd,
                  args: isHttp ? [] : args,
                  env: isHttp ? {} : mcpPairsToRecord(customEnvPairs),
                  url: isHttp ? trimmedCommand : null,
                  headers: isHttp ? mcpPairsToRecord(customHeaderPairs) : {},
                  enabled: true,
                });
                setCustomName("");
                setCustomCommand("");
                setCustomEnvPairs([]);
                setCustomHeaderPairs([]);
                setCustomAppOpen(false);
                await onRefreshData();
                onFlash(
                  created.status === "connected"
                    ? t(
                        `Connected ${created.name} (${created.tools.length} tools)!`,
                        `${created.name} terhubung (${created.tools.length} alat)!`,
                      )
                    : t(
                        `Saved ${created.name} (${created.status}): ${created.lastError ?? "check configuration"}`,
                        `Tersimpan ${created.name} (${created.status}): ${created.lastError ?? "periksa konfigurasi"}`,
                      ),
                );
              } catch (err) {
                onFlash(
                  err instanceof Error
                    ? err.message
                    : t("Failed to register MCP connector.", "Gagal mendaftarkan konektor MCP."),
                );
              }
            }}
            className="k3-surface space-y-3 rounded-xl p-3.5 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                aria-label={t("Custom MCP connector name", "Nama konektor MCP kustom")}
                placeholder={t("Connector name (e.g. hyperliquid-quant)", "Nama konektor")}
                className="k3-input w-48 rounded-lg px-2.5 py-1.5"
              />
              <input
                value={customCommand}
                onChange={(e) => setCustomCommand(e.target.value)}
                aria-label={t("Custom MCP command or URL", "Perintah atau URL MCP kustom")}
                placeholder="npx -y @my/mcp-server  |  https://mcp.example.com/mcp"
                className="k3-input min-w-56 flex-1 rounded-lg px-2.5 py-1.5 font-mono"
              />
              <button
                type="submit"
                className="sapbot-linear-cta rounded-lg px-3 py-1.5 font-semibold transition"
              >
                {t("Connect", "Hubungkan")}
              </button>
              <button
                type="button"
                onClick={() => setCustomAppOpen(false)}
                aria-label={t("Close custom connector form", "Tutup formulir konektor kustom")}
                className="k3-row-hover rounded-lg p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {/^https?:\/\//i.test(customCommand.trim()) ? (
              <McpKeyValueEditor
                title={t("HTTP Headers / Auth Tokens (optional)", "Header HTTP / Token Auth (opsional)")}
                pairs={customHeaderPairs}
                onChange={setCustomHeaderPairs}
                keyPlaceholder="Authorization"
                valuePlaceholder="Bearer ntn_..."
                treatAllValuesSecret
                darkSurface={false}
              />
            ) : (
              <McpKeyValueEditor
                title={t("Environment Variables / Tokens (optional)", "Variabel ENV / Token (opsional)")}
                pairs={customEnvPairs}
                onChange={setCustomEnvPairs}
                keyPlaceholder="API_KEY"
                valuePlaceholder="secret_..."
                darkSurface={false}
              />
            )}
          </form>
        ) : null}

        {/* Inline Import GitHub Skill Form */}
        {tab === "skills" && (customUrlOpen || skillUrlDraft.trim().length > 0) ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const url = skillUrlDraft.trim();
              if (!url || installingSkillUrl) return;
              setInstallingSkillUrl(true);
              try {
                const created = await window.sapbot.installSkillFromUrl(url);
                onInstalledSkillsChanged([
                  ...installedSkills.filter((s) => s.path !== created.path),
                  created,
                ]);
                setSkillUrlDraft("");
                setCustomUrlOpen(false);
                onFlash(t(`Installed "${created.name}"!`, `Skill "${created.name}" dipasang!`));
              } catch (err) {
                onFlash(err instanceof Error ? err.message : String(err));
              } finally {
                setInstallingSkillUrl(false);
              }
            }}
            className="k3-surface flex flex-wrap items-center gap-2 rounded-xl p-3 text-xs"
          >
            <Link2 className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
            <input
              type="url"
              value={skillUrlDraft}
              onChange={(e) => setSkillUrlDraft(e.target.value)}
              aria-label={t("GitHub SKILL.md URL", "URL SKILL.md GitHub")}
              placeholder="https://github.com/org/repo/blob/main/skills/my-skill/SKILL.md"
              className="k3-input min-w-60 flex-1 rounded-lg px-2.5 py-1.5 font-mono"
            />
            <button
              type="submit"
              disabled={installingSkillUrl || !skillUrlDraft.trim()}
              className="sapbot-linear-cta inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-semibold transition disabled:opacity-50"
            >
              <Download className="h-3 w-3" />
              {installingSkillUrl ? t("Installing...", "Memasang...") : t("Install URL", "Pasang URL")}
            </button>
          </form>
        ) : null}

        {/* TAB 1: APPS CATALOG BY CATEGORY */}
        {tab === "apps" ? (
          <div className="space-y-6">
            {selectedCategory !== "all" ? (
              <button
                type="button"
                onClick={() => setSelectedCategory("all")}
                className="text-xs font-medium text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)] hover:underline"
              >
                ← {t("Back to all categories", "Kembali ke semua kategori")}
              </button>
            ) : null}

            {appsByCategory.map(([rawCat, group]) => {
              const catAccent = APP_CATEGORY_ACCENTS[rawCat] ?? "#71717A";
              const items = selectedCategory === "all" && !q ? group.items.slice(0, 6) : group.items;
              return (
                <section key={rawCat} className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-[color:var(--k3-text-primary)]">{group.label}</h3>
                      <span className="font-mono text-xs text-[color:var(--k3-text-tertiary)]">
                        {group.items.length}
                      </span>
                    </div>
                    {selectedCategory === "all" && group.items.length > 6 ? (
                      <button
                        type="button"
                        onClick={() => setSelectedCategory(rawCat)}
                        className="text-xs font-medium text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)] hover:underline"
                      >
                        {t("See all ›", "Lihat semua ›")}
                      </button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {items.map((appItem) => {
                      const existingServer = mcpServers.find((s) => s.name === appItem.name) ?? null;
                      const desc = language === "id" ? appItem.descriptionId : appItem.description;
                      const isMacOnlyBlocked = appItem.platform === "macos" && isRemoteLinux;
                      return (
                        <div
                          key={appItem.name}
                          className="k3-surface flex items-center justify-between gap-3 rounded-xl p-3.5 transition hover:border-[color:var(--k3-border-strong)]"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <BrandIcon name={appItem.name} size="md" fallbackColor={catAccent} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-bold text-[color:var(--k3-text-primary)]">
                                  {appItem.name}
                                </span>
                                {appItem.authMethod === "oauth" ? (
                                  <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-300">
                                    OAuth
                                  </span>
                                ) : appItem.authMethod === "connector-sync" ? (
                                  <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-sky-300">
                                    GitHub Sync
                                  </span>
                                ) : null}
                                {appItem.platform === "macos" ? (
                                  <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-300">
                                    macOS
                                  </span>
                                ) : null}
                              </div>
                              <div className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                                {desc}
                              </div>
                            </div>
                          </div>
                          {existingServer ? (
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="k3-surface rounded px-1.5 py-0.5 font-mono text-[10px] text-[color:var(--k3-text-secondary)]">
                                {existingServer.tools.length} {t("tools", "alat")}
                              </span>
                              {!existingServer.enabled ? (
                                <span className="rounded px-2 py-0.5 text-[10.5px] font-semibold text-[color:var(--k3-text-secondary)]">
                                  {t("Paused", "Dijeda")}
                                </span>
                              ) : existingServer.status === "connected" ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                                  <Check className="h-3.5 w-3.5" />
                                  {t("Connected", "Terhubung")}
                                </span>
                              ) : existingServer.status === "error" ? (
                                <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-rose-300">
                                  <AlertTriangle className="h-3 w-3" />
                                  {t("Needs setup", "Perlu diatur")}
                                </span>
                              ) : (
                                <span className="rounded px-2 py-0.5 text-[10.5px] font-semibold text-amber-300">
                                  {t("Disconnected", "Terputus")}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => setConfigModalState({ appEntry: appItem, existingServer })}
                                aria-label={t(`Configure ${appItem.name}`, `Atur ${appItem.name}`)}
                                className="k3-cta-secondary rounded-lg p-1.5 transition"
                              >
                                <Settings2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleInstallApp(appItem)}
                              className={`k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                                isMacOnlyBlocked ? "!text-amber-400" : ""
                              }`}
                            >
                              + {t("Connect", "Hubungkan")}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ) : null}

        {/* TAB 2: AGENTS (Your Agents + Featured + Productivity Catalog) */}
        {tab === "agents" ? (
          <div className="space-y-6">
            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-[color:var(--k3-text-primary)]">
                  {t("Your agents", "Agen Anda")}
                </h3>
                <span className="font-mono text-xs text-[color:var(--k3-text-tertiary)]">
                  {agents.length}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {agents
                  .filter(
                    (a) =>
                      !q ||
                      a.name.toLowerCase().includes(q) ||
                      a.role.toLowerCase().includes(q) ||
                      (a.description || "").toLowerCase().includes(q),
                  )
                  .map((agent) => (
                    <div
                      key={agent.id}
                      className="k3-surface flex items-center justify-between gap-3 rounded-xl p-3.5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <BotAvatar
                          accent={agent.accent}
                          shape={agent.avatarShape}
                          color={agent.chatColor}
                          size={32}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-bold text-[color:var(--k3-text-primary)]">
                              {agent.name}
                            </span>
                            <span className="text-[10px] text-[color:var(--k3-text-tertiary)]">
                              {t("by SapBot", "oleh SapBot")}
                            </span>
                          </div>
                          <div className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                            {agent.description || agent.role || agent.model}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenAgentChat(agent.id)}
                        className="k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                      >
                        {t("Open chat", "Buka obrolan")}
                      </button>
                    </div>
                  ))}
              </div>
            </section>

            {featuredAgent ? (
              <section className="space-y-2.5">
                <h3 className="text-sm font-bold text-[color:var(--k3-text-primary)]">
                  {t("Featured", "Unggulan")}
                </h3>
                <div className="k3-elevated max-w-sm space-y-2.5 rounded-2xl p-4">
                  <div className="flex items-center justify-between">
                    <BotAvatar accent={featuredAgent.accent} shape="awan" size={38} />
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await onCreateAgent({
                            name: featuredAgent.name,
                            role: language === "id" ? featuredAgent.roleId : featuredAgent.role,
                            description:
                              language === "id" ? featuredAgent.descriptionId : featuredAgent.description,
                            accent: featuredAgent.accent,
                            providerId: defaultProviderId || "claude",
                            systemPrompt: featuredAgent.systemPrompt,
                            permissionMode: "workspace-only",
                          });
                          onFlash(t(`Added ${featuredAgent.name}!`, `${featuredAgent.name} ditambahkan!`));
                        } catch (err) {
                          onFlash(
                            err instanceof Error
                              ? err.message
                              : t("Failed to add agent.", "Gagal menambahkan agen."),
                          );
                        }
                      }}
                      className="sapbot-linear-cta rounded-lg px-3 py-1 text-xs font-semibold transition"
                    >
                      + {t("Add", "Tambah")}
                    </button>
                  </div>
                  <div>
                    <div className="text-sm font-bold text-[color:var(--k3-text-primary)]">
                      {featuredAgent.name}
                    </div>
                    <div className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                      {t("by SapBot", "oleh SapBot")}
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-[color:var(--k3-text-secondary)]">
                    {language === "id" ? featuredAgent.descriptionId : featuredAgent.description}
                  </p>
                </div>
              </section>
            ) : null}

            <section className="space-y-2.5">
              <h3 className="text-sm font-bold text-[color:var(--k3-text-primary)]">
                {t("Templates Catalog", "Katalog Templat")}
              </h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {filteredTemplates.map((tpl) => {
                  const localizedRole = language === "id" ? tpl.roleId : tpl.role;
                  const localizedDesc = language === "id" ? tpl.descriptionId : tpl.description;
                  return (
                    <div
                      key={tpl.name}
                      className="k3-surface flex items-center justify-between gap-3 rounded-xl p-3.5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <BotAvatar accent={tpl.accent} shape="bulat" size={30} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-bold text-[color:var(--k3-text-primary)]">
                              {tpl.name}
                            </span>
                            <span className="text-[10px] text-[color:var(--k3-text-tertiary)]">
                              {t("by SapBot", "oleh SapBot")}
                            </span>
                          </div>
                          <div className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                            {localizedDesc}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewItem({
                              kind: "agent",
                              title: tpl.name,
                              subtitle: localizedRole,
                              body: tpl.systemPrompt,
                              onInstall: async () => {
                                await onCreateAgent({
                                  name: tpl.name,
                                  role: localizedRole,
                                  description: localizedDesc,
                                  accent: tpl.accent,
                                  providerId: defaultProviderId || "claude",
                                  systemPrompt: tpl.systemPrompt,
                                  permissionMode: "workspace-only",
                                });
                                onFlash(t(`Hired ${tpl.name}!`, `${tpl.name} berhasil ditambahkan!`));
                              },
                            })
                          }
                          aria-label={t(`Preview ${tpl.name}`, `Pratinjau ${tpl.name}`)}
                          title={t(
                            "Preview instructions before adding",
                            "Pratinjau instruksi sebelum menambahkan",
                          )}
                          className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px]"
                        >
                          <Eye className="h-3 w-3" />
                          <span>{t("Preview", "Pratinjau")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await onCreateAgent({
                                name: tpl.name,
                                role: localizedRole,
                                description: localizedDesc,
                                accent: tpl.accent,
                                providerId: defaultProviderId || "claude",
                                systemPrompt: tpl.systemPrompt,
                                permissionMode: "workspace-only",
                              });
                              onFlash(t(`Hired ${tpl.name}!`, `${tpl.name} berhasil ditambahkan!`));
                            } catch (err) {
                              onFlash(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to add agent template.", "Gagal menambahkan templat agen."),
                              );
                            }
                          }}
                          className="k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                        >
                          + {t("Add", "Tambah")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        ) : null}

        {/* TAB 3: SKILLS (Your Skills + Agent Usage Badges + Catalog) */}
        {tab === "skills" ? (
          <div className="space-y-6">
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-[color:var(--k3-text-primary)]">
                    {t("Your skills", "Skill Anda")}
                  </h3>
                  <span className="font-mono text-xs text-[color:var(--k3-text-tertiary)]">
                    {installedSkills.length}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(() => {
                  const filteredInstalled = installedSkills.filter((sk) => {
                    const isCurated = MARKETPLACE_SKILLS.some(
                      (ms) =>
                        ms.name.toLowerCase() === sk.name.toLowerCase() || sk.path.includes(`/${ms.slug}/`),
                    );
                    if (filterPill === "verified" && !isCurated) return false;
                    if (filterPill === "public" && isCurated) return false;
                    if (!q) return true;
                    return sk.name.toLowerCase().includes(q) || sk.description.toLowerCase().includes(q);
                  });
                  if (filteredInstalled.length === 0) {
                    return (
                      <div className="rounded-xl border border-dashed border-[color:var(--k3-border-subtle)] px-3 py-4 text-xs text-[color:var(--k3-text-tertiary)]">
                        {installedSkills.length === 0
                          ? t("No local SKILL.md files installed yet.", "Belum ada SKILL.md terpasang.")
                          : t(
                              "No installed skills match the active filter.",
                              "Tidak ada skill terpasang yang cocok dengan filter.",
                            )}
                      </div>
                    );
                  }
                  return filteredInstalled.map((skill, idx) => {
                    const normalizedPath = skill.path.replaceAll("\\", "/");
                    const isSharedSkill = normalizedPath.includes("/.sapbot/skills/");
                    const matchingAgents = isSharedSkill
                      ? agents
                      : agents.filter((a) => {
                          const ws = a.workspacePath.replaceAll("\\", "/").replace(/\/+$/, "");
                          return ws.length > 0 && normalizedPath.startsWith(`${ws}/`);
                        });
                    const activeCount = matchingAgents.length;
                    const userAgent = matchingAgents[0] ?? null;
                    return (
                      <button
                        key={skill.path}
                        type="button"
                        onClick={() => {
                          setStudioSkillPath(skill.path);
                          setStudioOpen(true);
                        }}
                        className="k3-surface flex w-full items-center justify-between gap-3 rounded-xl p-3.5 text-left transition hover:border-amber-500/40"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="k3-elevated flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[color:var(--k3-text-primary)]">
                            {idx % 2 === 0 ? <Code className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-[color:var(--k3-text-primary)]">
                              {skill.name}
                            </div>
                            <div className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                              {skill.description || t("Installed local SKILL.md", "SKILL.md lokal terpasang")}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-[color:var(--k3-text-secondary)]">
                          {userAgent ? (
                            <BotAvatar
                              accent={userAgent.accent}
                              shape={userAgent.avatarShape}
                              color={userAgent.chatColor}
                              size={15}
                            />
                          ) : (
                            <Users className="h-3.5 w-3.5" />
                          )}
                          <span>
                            {t(
                              `On ${activeCount} of ${agents.length}`,
                              `Aktif ${activeCount} / ${agents.length}`,
                            )}
                          </span>
                        </div>
                      </button>
                    );
                  });
                })()}
              </div>
            </section>

            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#FF9829]" />
                <h3 className="text-sm font-bold text-[color:var(--k3-text-primary)]">
                  {t("Curated SKILL.md Catalog", "Katalog Skill Siap Pasang")}
                </h3>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(() => {
                  const filteredCatalog = MARKETPLACE_SKILLS.filter((sk) => {
                    if (filterPill === "public") return false;
                    if (!q) return true;
                    return (
                      sk.name.toLowerCase().includes(q) ||
                      sk.description.toLowerCase().includes(q) ||
                      sk.descriptionId.toLowerCase().includes(q)
                    );
                  });
                  if (filteredCatalog.length === 0) {
                    return (
                      <div className="rounded-xl border border-dashed border-[color:var(--k3-border-subtle)] px-3 py-4 text-xs text-[color:var(--k3-text-tertiary)]">
                        {t(
                          "No curated skills match the current filter.",
                          "Tidak ada skill katalog yang cocok dengan filter saat ini.",
                        )}
                      </div>
                    );
                  }
                  return filteredCatalog.map((skill) => {
                    const desc = language === "id" ? skill.descriptionId : skill.description;
                    const isInstalled = installedSkills.some(
                      (s) =>
                        s.name.toLowerCase() === skill.name.toLowerCase() ||
                        s.path.includes(`/${skill.slug}/`),
                    );
                    return (
                      <div
                        key={skill.slug}
                        className="k3-surface flex items-center justify-between gap-3 rounded-xl p-3.5"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#A67BFF]/15 text-[#A67BFF]">
                            {skill.slug.includes("clean") ? (
                              <Folder className="h-4 w-4" />
                            ) : (
                              <Sparkles className="h-4 w-4" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-[color:var(--k3-text-primary)]">
                              {skill.name}
                            </div>
                            <div className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                              {desc}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewItem({
                                kind: "skill",
                                title: skill.name,
                                subtitle: desc,
                                body: skill.instructions,
                                onInstall: async () => {
                                  const created = await window.sapbot.installMarketplaceSkill({
                                    slug: skill.slug,
                                    name: skill.name,
                                    description: desc,
                                    instructions: skill.instructions,
                                  });
                                  onInstalledSkillsChanged([
                                    ...installedSkills.filter((s) => s.path !== created.path),
                                    created,
                                  ]);
                                  onFlash(t(`Installed skill ${skill.name}`, `Skill ${skill.name} dipasang`));
                                },
                              })
                            }
                            aria-label={t(`Preview ${skill.name}`, `Pratinjau ${skill.name}`)}
                            title={t(
                              "Preview SKILL.md before installing",
                              "Pratinjau SKILL.md sebelum memasang",
                            )}
                            className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px]"
                          >
                            <Eye className="h-3 w-3" />
                            <span>{t("Preview", "Pratinjau")}</span>
                          </button>
                          {isInstalled ? (
                            <span className="k3-badge-safe inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold">
                              <Check className="h-3 w-3" />
                              {t("Installed", "Terpasang")}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const created = await window.sapbot.installMarketplaceSkill({
                                    slug: skill.slug,
                                    name: skill.name,
                                    description: desc,
                                    instructions: skill.instructions,
                                  });
                                  onInstalledSkillsChanged([
                                    ...installedSkills.filter((s) => s.path !== created.path),
                                    created,
                                  ]);
                                  onFlash(t(`Installed skill ${skill.name}`, `Skill ${skill.name} dipasang`));
                                } catch (err) {
                                  onFlash(
                                    err instanceof Error
                                      ? err.message
                                      : t(
                                          `Failed to install ${skill.name}.`,
                                          `Gagal memasang ${skill.name}.`,
                                        ),
                                  );
                                }
                              }}
                              className="k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition"
                            >
                              + {t("Add", "Tambah")}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </section>
          </div>
        ) : null}

        {tab === "governance" ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-[color:var(--k3-text-secondary)]">
              <span>
                {loadingGovernance
                  ? t("Loading catalog metadata...", "Memuat metadata katalog...")
                  : t(
                      `${governanceItems.length} governed capabilities (Skills & MCP servers)`,
                      `${governanceItems.length} kapabilitas terkelola (Skill & MCP server)`,
                    )}
              </span>
              <button
                type="button"
                onClick={() => void loadGovernanceCatalog()}
                className="k3-cta-secondary rounded-lg px-3 py-1 text-[11px] font-medium"
              >
                {t("Refresh Catalog", "Muat Ulang")}
              </button>
            </div>
            <div className="space-y-3" aria-busy={loadingGovernance}>
              {loadingGovernance && governanceItems.length === 0 ? (
                <>
                  <K3Skeleton className="h-16 w-full rounded-xl" />
                  <K3Skeleton className="h-16 w-full rounded-xl" />
                  <K3Skeleton className="h-16 w-full rounded-xl" />
                </>
              ) : null}
              {governanceItems
                .filter((item) => {
                  if (!q) return true;
                  return (
                    item.name.toLowerCase().includes(q) ||
                    item.key.toLowerCase().includes(q) ||
                    item.source.toLowerCase().includes(q)
                  );
                })
                .map((item) => {
                  const saveGovernance = async (
                    patch: Partial<{
                      source: string;
                      version: string;
                      ownerAgentId: string | null;
                      allowedAgentIds: string[];
                      permissionLevel: CapabilityPermissionLevel;
                      dependencies: string[];
                      verificationStatus: CapabilityVerificationStatus;
                      verificationNotes: string;
                      enabled: boolean;
                    }>,
                  ) => {
                    try {
                      await window.sapbot.upsertCapabilityGovernance({
                        kind: item.kind,
                        key: item.key,
                        name: item.name,
                        scope: item.scope,
                        ...patch,
                      });
                      await loadGovernanceCatalog();
                      await onRefreshData();
                      onFlash(
                        t(`Updated governance for ${item.name}`, `Tata kelola ${item.name} diperbarui`),
                      );
                    } catch (err) {
                      onFlash(
                        err instanceof Error
                          ? err.message
                          : t("Failed to save governance", "Gagal menyimpan tata kelola"),
                      );
                    }
                  };

                  return (
                    <div key={item.id} className="k3-surface space-y-3 rounded-xl p-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="k3-elevated rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[color:var(--k3-text-secondary)]">
                              {item.kind}
                            </span>
                            <span className="font-bold text-[color:var(--k3-text-primary)]">{item.name}</span>
                            <span className="font-mono text-[10px] text-[color:var(--k3-text-secondary)]">
                              v{item.version}
                            </span>
                            <span
                              className={
                                item.verificationStatus === "verified"
                                  ? "rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300"
                                  : item.verificationStatus === "blocked"
                                    ? "rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300"
                                    : "rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
                              }
                            >
                              {item.verificationStatus}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-[color:var(--k3-text-secondary)]">
                            {item.description} • Source:{" "}
                            <span className="text-[color:var(--k3-text-primary)]">{item.source}</span>
                          </div>
                          {item.unmetDependencies.length > 0 && (
                            <div className="mt-1 text-[11px] text-rose-300">
                              {t("Missing deps:", "Dependensi belum lengkap:")}{" "}
                              {item.unmetDependencies.join(", ")}
                            </div>
                          )}
                        </div>
                        <label className="flex cursor-pointer items-center gap-2 text-[11px] font-semibold">
                          <input
                            type="checkbox"
                            checked={item.enabled}
                            onChange={(e) => void saveGovernance({ enabled: e.target.checked })}
                            className="h-4 w-4 accent-emerald-500"
                          />
                          <span>{item.enabled ? t("Enabled", "Aktif") : t("Disabled", "Nonaktif")}</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-2 border-t border-[color:var(--k3-border-subtle)] pt-2.5 sm:grid-cols-4">
                        <label className="space-y-1 text-[11px]">
                          <span className="text-[color:var(--k3-text-secondary)]">
                            {t("Verification", "Verifikasi")}
                          </span>
                          <select
                            value={item.verificationStatus}
                            onChange={(e) =>
                              void saveGovernance({
                                verificationStatus: e.target.value as CapabilityVerificationStatus,
                              })
                            }
                            className="k3-input w-full rounded-lg px-2 py-1 text-[11px]"
                          >
                            <option value="unverified">unverified</option>
                            <option value="verified">verified</option>
                            <option value="deprecated">deprecated</option>
                            <option value="blocked">blocked</option>
                          </select>
                        </label>
                        <label className="space-y-1 text-[11px]">
                          <span className="text-[color:var(--k3-text-secondary)]">
                            {t("Permission Level", "Level Izin")}
                          </span>
                          <select
                            value={item.permissionLevel}
                            onChange={(e) =>
                              void saveGovernance({
                                permissionLevel: e.target.value as CapabilityPermissionLevel,
                              })
                            }
                            className="k3-input w-full rounded-lg px-2 py-1 text-[11px]"
                          >
                            <option value="read">read</option>
                            <option value="write">write</option>
                            <option value="exec">exec</option>
                            <option value="external">external</option>
                          </select>
                        </label>
                        <label className="space-y-1 text-[11px]">
                          <span className="text-[color:var(--k3-text-secondary)]">
                            {t("Owner Agent", "Agen Pemilik")}
                          </span>
                          <select
                            value={item.ownerAgentId ?? ""}
                            onChange={(e) =>
                              void saveGovernance({
                                ownerAgentId: e.target.value || null,
                              })
                            }
                            className="k3-input w-full rounded-lg px-2 py-1 text-[11px]"
                          >
                            <option value="">{t("Shared / Organization", "Bersama / Organisasi")}</option>
                            {agents.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1 text-[11px]">
                          <span className="text-[color:var(--k3-text-secondary)]">
                            {t("Version / Source", "Versi")}
                          </span>
                          <input
                            type="text"
                            defaultValue={item.version}
                            onBlur={(e) => void saveGovernance({ version: e.target.value.trim() || "1.0.0" })}
                            className="k3-input w-full rounded-lg px-2 py-1 font-mono text-[11px]"
                          />
                        </label>
                      </div>

                      <div className="space-y-1.5 border-t border-[color:var(--k3-border-subtle)] pt-2">
                        <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                          {t(
                            "Allowed Agents (empty = shared to all agents without duplication):",
                            "Agen Diizinkan (kosong = dibagikan ke semua agen tanpa duplikasi):",
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {agents.map((ag) => {
                            const allowed = item.allowedAgentIds.includes(ag.id);
                            return (
                              <label
                                key={ag.id}
                                className="k3-surface flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 text-[11px]"
                              >
                                <input
                                  type="checkbox"
                                  checked={allowed}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...item.allowedAgentIds, ag.id]
                                      : item.allowedAgentIds.filter((id) => id !== ag.id);
                                    void saveGovernance({ allowedAgentIds: next });
                                  }}
                                  className="accent-emerald-500"
                                />
                                <span>{ag.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        ) : null}
      </div>

      <McpConfigModal
        open={Boolean(configModalState)}
        appEntry={configModalState?.appEntry ?? null}
        existingServer={configModalState?.existingServer ?? null}
        isRemoteLinux={isRemoteLinux}
        onClose={() => setConfigModalState(null)}
        onSaved={async (saved) => {
          setConfigModalState((prev) => (prev ? { appEntry: prev.appEntry, existingServer: saved } : null));
          await onRefreshData();
        }}
        onNotify={onFlash}
      />

      <MotionDialog
        open={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        ariaLabel={previewItem?.title ?? t("Marketplace preview", "Pratinjau marketplace")}
        panelClassName="k3-pane flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[color:var(--k3-text-primary)]">
              {previewItem?.title}
            </h3>
            <p className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
              {previewItem?.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPreviewItem(null)}
            aria-label={t("Close preview", "Tutup pratinjau")}
            className="k3-row-hover rounded-lg p-1.5 text-[color:var(--k3-text-secondary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5 text-xs leading-relaxed text-[color:var(--k3-text-primary)]">
          <MarkdownBody content={previewItem?.body ?? ""} />
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-[color:var(--k3-border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => setPreviewItem(null)}
            className="k3-cta-secondary rounded-lg px-3 py-1.5 text-xs"
          >
            {t("Close", "Tutup")}
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!previewItem) return;
              try {
                await previewItem.onInstall();
                setPreviewItem(null);
              } catch (err) {
                onFlash(err instanceof Error ? err.message : t("Installation failed.", "Pemasangan gagal."));
              }
            }}
            className="sapbot-linear-cta rounded-lg px-4 py-1.5 text-xs font-semibold"
          >
            {previewItem?.kind === "agent"
              ? t("Add Agent", "Tambahkan Agen")
              : t("Install Skill", "Pasang Skill")}
          </button>
        </div>
      </MotionDialog>

      <SkillStudioModal
        open={studioOpen}
        skillPath={studioSkillPath}
        agents={agents}
        onClose={() => setStudioOpen(false)}
        onSaved={(saved) => {
          onInstalledSkillsChanged([
            ...installedSkills.filter((s) => s.path !== saved.path),
            {
              name: saved.name,
              description: saved.description,
              path: saved.path,
              scope: saved.scope,
            },
          ]);
          void onRefreshData();
        }}
      />
    </div>
  );
}
