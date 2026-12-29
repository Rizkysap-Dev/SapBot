import {
  type Agent,
  type CapabilityCatalogItem,
  type CapabilityPermissionLevel,
  type CapabilityVerificationStatus,
  type CreateAgentInput,
  isGitHubConnectorConnected,
  type McpServer,
  type MessagingBridge,
  parseSkillFrontmatter,
  type SkillSourcePreviewItem,
  type SkillSummary,
} from "@sapbot/contracts";
import {
  AlertTriangle,
  ArchiveRestore,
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
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  onOpenConnectorsSettings?: () => void;
  onOpenMcpSettings?: () => void;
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
  onOpenConnectorsSettings,
  onOpenMcpSettings,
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
  const [nativeConnectors, setNativeConnectors] = useState<
    Array<{ id: string; name: string; connected: boolean; detail: string; toolsLabel: string }>
  >([]);
  const [configModalState, setConfigModalState] = useState<{
    appEntry: MarketplaceAppEntry | null;
    existingServer: McpServer | null;
  } | null>(null);
  const [customUrlOpen, setCustomUrlOpen] = useState(false);
  const [skillUrlDraft, setSkillUrlDraft] = useState("");
  const [skillTargetAgentId, setSkillTargetAgentId] = useState<string>("");
  const [inspectingSkillSource, setInspectingSkillSource] = useState(false);
  const [inspectedSkills, setInspectedSkills] = useState<SkillSourcePreviewItem[] | null>(null);
  const [selectedImportSlugs, setSelectedImportSlugs] = useState<Set<string>>(() => new Set());
  const [installingSkillUrl, setInstallingSkillUrl] = useState(false);
  const [importingZip, setImportingZip] = useState(false);
  const [showArchivedSkills, setShowArchivedSkills] = useState(false);
  const [skillCategoryFilter, setSkillCategoryFilter] = useState<string>("all");
  const [confirmDeleteSkillPath, setConfirmDeleteSkillPath] = useState<string | null>(null);
  const skillFileInputRef = useRef<HTMLInputElement | null>(null);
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

  useEffect(() => {
    if (tab !== "apps") return;
    let active = true;
    void Promise.all([
      window.sapbot.getGoogleWorkspaceStatus?.().catch(() => null),
      window.sapbot.getGitHubConnectorStatus?.().catch(() => null),
      window.sapbot.getLinkedInStatus?.().catch(() => null),
      window.sapbot.getComposioStatus?.().catch(() => null),
    ]).then(([google, github, linkedin, composio]) => {
      if (!active) return;
      setNativeConnectors([
        {
          id: "google",
          name: "Google Workspace",
          connected: Boolean(google?.connected),
          detail: google?.accountEmail || "Gmail · Calendar · Drive · Sheets",
          toolsLabel: "10 tools",
        },
        {
          id: "github",
          name: "GitHub",
          connected: isGitHubConnectorConnected(github),
          detail: github?.login ? `@${github.login}` : "Repos · Issues · PRs · Code Search",
          toolsLabel: "8 tools",
        },
        {
          id: "linkedin",
          name: "LinkedIn",
          connected: Boolean(linkedin?.connected),
          detail: linkedin?.displayName || linkedin?.email || "Profile & Posts",
          toolsLabel: "3 tools",
        },
        {
          id: "composio",
          name: "Composio",
          connected: Boolean(composio?.configured),
          detail: composio?.accountLabel || "250+ Cloud Apps",
          toolsLabel: "250+ apps",
        },
      ]);
    });
    return () => {
      active = false;
    };
  }, [tab]);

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

  const looksLikeSkillSource = useMemo(() => {
    const raw = search.trim();
    if (!raw || raw.includes(" ")) return false;
    return /^https:\/\/.+/i.test(raw) || /^[a-z0-9_.-]+\/[a-z0-9_.-]+(?:\/.*)?$/i.test(raw);
  }, [search]);

  const reloadAllSkills = useCallback(async () => {
    if (typeof window.sapbot.listAllSkills === "function") {
      const next = await window.sapbot.listAllSkills({ includeArchived: true });
      onInstalledSkillsChanged(next);
    } else {
      await onRefreshData();
    }
  }, [onInstalledSkillsChanged, onRefreshData]);

  const handleInspectSkillSource = useCallback(
    async (rawSource: string) => {
      const source = rawSource.trim();
      if (!source || inspectingSkillSource) return;
      setInspectingSkillSource(true);
      setInspectedSkills(null);
      try {
        const items = await window.sapbot.inspectSkillSource(source);
        setSkillUrlDraft(source);
        setCustomUrlOpen(true);
        setInspectedSkills(items);
        setSelectedImportSlugs(new Set(items.filter((i) => i.securityPassed).map((i) => i.slug)));
      } catch (err) {
        onFlash(err instanceof Error ? err.message : String(err));
      } finally {
        setInspectingSkillSource(false);
      }
    },
    [inspectingSkillSource, onFlash],
  );

  const handleInstallInspectedSkills = async () => {
    const source = skillUrlDraft.trim();
    if (!source || !inspectedSkills || installingSkillUrl) return;
    const chosen = [...selectedImportSlugs];
    if (chosen.length === 0) {
      onFlash(t("Select at least one skill to install.", "Pilih minimal satu skill untuk dipasang."));
      return;
    }
    setInstallingSkillUrl(true);
    try {
      await window.sapbot.installSkillFromUrl(source, skillTargetAgentId || undefined, chosen);
      await reloadAllSkills();
      setSkillUrlDraft("");
      setInspectedSkills(null);
      setSelectedImportSlugs(new Set());
      setCustomUrlOpen(false);
      onFlash(
        t(
          `Installed ${chosen.length} skill(s) from ${source}!`,
          `${chosen.length} skill dari ${source} berhasil dipasang!`,
        ),
      );
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingSkillUrl(false);
    }
  };

  const handleUploadSkillFile = async (file: File) => {
    if (importingZip) return;
    setImportingZip(true);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".zip")) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        const zipBase64 = btoa(binary);
        const created = await window.sapbot.importSkillZip({
          zipBase64,
          agentId: skillTargetAgentId || undefined,
          sourceLabel: file.name,
        });
        await reloadAllSkills();
        onFlash(
          t(
            `Imported "${created.name}" (${created.fileCount} files)!`,
            `Berhasil mengimpor "${created.name}" (${created.fileCount} berkas)!`,
          ),
        );
      } else if (lower.endsWith(".md")) {
        const text = await file.text();
        const fallbackName = file.name.replace(/\.md$/i, "") || "uploaded-skill";
        const parsed = parseSkillFrontmatter(text, fallbackName);
        const slug =
          (parsed.name || fallbackName)
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, "-")
            .replace(/^-+|-+$/g, "") || "uploaded-skill";
        const created = await window.sapbot.installMarketplaceSkill({
          slug,
          name: parsed.name || fallbackName,
          description: parsed.description || `Imported from ${file.name}`,
          instructions: parsed.body || text,
          agentId: skillTargetAgentId || undefined,
        });
        await reloadAllSkills();
        onFlash(t(`Imported "${created.name}"!`, `Skill "${created.name}" berhasil diimpor!`));
      } else {
        onFlash(
          t(
            "Please upload a .zip skill package or a SKILL.md markdown file.",
            "Silakan unggah paket skill .zip atau berkas SKILL.md.",
          ),
        );
      }
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingZip(false);
    }
  };

  const skillCategories = useMemo(() => {
    const map = new Map<string, string>();
    for (const sk of MARKETPLACE_SKILLS) {
      if (!map.has(sk.category)) {
        map.set(sk.category, language === "id" ? sk.categoryId : sk.category);
      }
    }
    return [...map.entries()];
  }, [language]);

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
              <select
                aria-label={t("Install target scope", "Target cakupan pemasangan")}
                value={skillTargetAgentId}
                onChange={(e) => setSkillTargetAgentId(e.target.value)}
                className="k3-input rounded-xl px-2.5 py-2 text-xs"
              >
                <option value="">{t("Scope: Shared (All Agents)", "Target: Bersama (Semua Agen)")}</option>
                {agents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {t("Agent:", "Agen:")} {ag.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setStudioSkillPath(null);
                  setStudioOpen(true);
                }}
                className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{t("New Skill", "Skill Baru")}</span>
              </button>
              <button
                type="button"
                onClick={() => setCustomUrlOpen((v) => !v)}
                className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition"
              >
                <Link2 className="h-3.5 w-3.5" />
                <span>{t("GitHub / URL", "GitHub / URL")}</span>
              </button>
              <button
                type="button"
                disabled={importingZip}
                onClick={() => skillFileInputRef.current?.click()}
                className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>
                  {importingZip
                    ? t("Importing...", "Mengimpor...")
                    : t("Upload .zip / .md", "Unggah .zip / .md")}
                </span>
              </button>
              <input
                ref={skillFileInputRef}
                type="file"
                accept=".zip,.md"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void handleUploadSkillFile(file);
                }}
              />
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

        {/* Quick banner when user pastes a GitHub repo or URL right into the Skills search bar */}
        {tab === "skills" && looksLikeSkillSource && !customUrlOpen ? (
          <div className="k3-surface flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span className="truncate text-[color:var(--k3-text-primary)]">
                {t("Detected skill repository or URL:", "Terdeteksi repositori atau URL skill:")}{" "}
                <strong className="font-mono">{search.trim()}</strong>
              </span>
            </div>
            <button
              type="button"
              disabled={inspectingSkillSource}
              onClick={() => void handleInspectSkillSource(search.trim())}
              className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <Eye className="h-3.5 w-3.5" />
              {inspectingSkillSource
                ? t("Inspecting...", "Memeriksa...")
                : t("Inspect & Preview", "Periksa & Pratinjau")}
            </button>
          </div>
        ) : null}

        {/* Inline 2-Step GitHub / URL Skill Inspector & Multi-Skill Installer */}
        {tab === "skills" && (customUrlOpen || skillUrlDraft.trim().length > 0) ? (
          <div className="k3-surface space-y-3 rounded-xl p-3.5 text-xs">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleInspectSkillSource(skillUrlDraft);
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <Link2 className="h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-secondary)]" />
              <input
                type="text"
                value={skillUrlDraft}
                onChange={(e) => {
                  setSkillUrlDraft(e.target.value);
                  setInspectedSkills(null);
                }}
                aria-label={t("GitHub repo or SKILL.md URL", "Repo GitHub atau URL SKILL.md")}
                placeholder="owner/repo  |  https://github.com/org/repo  |  https://.../SKILL.md"
                className="k3-input min-w-60 flex-1 rounded-lg px-2.5 py-1.5 font-mono"
              />
              <button
                type="submit"
                disabled={inspectingSkillSource || !skillUrlDraft.trim()}
                className="sapbot-linear-cta inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-semibold transition disabled:opacity-50"
              >
                <Eye className="h-3 w-3" />
                {inspectingSkillSource
                  ? t("Scanning...", "Memindai...")
                  : t("Inspect Repo / URL", "Periksa Repo / URL")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomUrlOpen(false);
                  setInspectedSkills(null);
                  setSkillUrlDraft("");
                }}
                aria-label={t("Close skill importer", "Tutup impor skill")}
                className="k3-row-hover rounded-lg p-1 text-[color:var(--k3-text-secondary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </form>

            {inspectedSkills && inspectedSkills.length > 0 ? (
              <div className="space-y-2.5 border-t border-[color:var(--k3-border-subtle)] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[color:var(--k3-text-primary)]">
                    {t(
                      `Found ${inspectedSkills.length} skill(s) — review security scan before installing:`,
                      `Ditemukan ${inspectedSkills.length} skill — tinjau pemindaian keamanan sebelum memasang:`,
                    )}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedImportSlugs(
                          new Set(inspectedSkills.filter((i) => i.securityPassed).map((i) => i.slug)),
                        )
                      }
                      className="text-[11px] font-medium text-sky-400 hover:underline"
                    >
                      {t("Select safe", "Pilih yang aman")}
                    </button>
                    <button
                      type="button"
                      disabled={installingSkillUrl || selectedImportSlugs.size === 0}
                      onClick={() => void handleInstallInspectedSkills()}
                      className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {installingSkillUrl
                        ? t("Installing...", "Memasang...")
                        : t(
                            `Install Selected (${selectedImportSlugs.size})`,
                            `Pasang Terpilih (${selectedImportSlugs.size})`,
                          )}
                    </button>
                  </div>
                </div>
                <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                  {inspectedSkills.map((item) => {
                    const checked = selectedImportSlugs.has(item.slug);
                    return (
                      <label
                        key={item.slug}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition ${
                          item.securityPassed
                            ? "border-[color:var(--k3-border-subtle)] bg-[color:var(--k3-bg-pane)]"
                            : "border-rose-500/40 bg-rose-500/10"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!item.securityPassed}
                          onChange={(e) => {
                            setSelectedImportSlugs((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(item.slug);
                              else next.delete(item.slug);
                              return next;
                            });
                          }}
                          className="mt-0.5 h-3.5 w-3.5 accent-emerald-500"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-[color:var(--k3-text-primary)]">{item.name}</span>
                            <span className="font-mono text-[10px] text-[color:var(--k3-text-tertiary)]">
                              {item.slug}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                item.securityPassed
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-rose-500/20 text-rose-300"
                              }`}
                            >
                              {item.securityPassed ? (
                                <ShieldCheck className="h-3 w-3" />
                              ) : (
                                <AlertTriangle className="h-3 w-3" />
                              )}
                              {item.securityPassed
                                ? t("Scan Passed", "Aman")
                                : t("Blocked (Unsafe)", "Diblokir (Berbahaya)")}
                            </span>
                          </div>
                          <p className="text-[11px] text-[color:var(--k3-text-secondary)]">
                            {item.description}
                          </p>
                          {item.securityFindings.length > 0 ? (
                            <div className="space-y-0.5 text-[10.5px] text-amber-300">
                              {item.securityFindings.map((f, idx) => (
                                <div key={`${f.id}-${idx}`}>
                                  • [{f.severity}] {f.message}
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* TAB 1: APPS CATALOG BY CATEGORY */}
        {tab === "apps" ? (
          <div className="space-y-6">
            {nativeConnectors.length > 0 && selectedCategory === "all" && !q ? (
              <section className="k3-surface space-y-2.5 rounded-xl p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[color:var(--k3-text-primary)]">
                      {t("Native Built-in Connectors", "Konektor Bawaan Langsung")}
                    </div>
                    <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                      {t(
                        "First-party OAuth & API integrations automatically exposed to your agents.",
                        "Integrasi OAuth & API langsung yang otomatis tersedia bagi agen Anda.",
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {onOpenConnectorsSettings ? (
                      <button
                        type="button"
                        onClick={onOpenConnectorsSettings}
                        className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                      >
                        <Settings2 className="h-3 w-3" />
                        <span>{t("Manage Connectors", "Kelola Konektor")}</span>
                      </button>
                    ) : null}
                    {onOpenMcpSettings ? (
                      <button
                        type="button"
                        onClick={onOpenMcpSettings}
                        className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                      >
                        <span>{t("MCP Settings", "Setelan MCP")}</span>
                      </button>
                    ) : null}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {nativeConnectors.map((conn) => (
                    <button
                      key={conn.id}
                      type="button"
                      onClick={() => onOpenConnectorsSettings?.()}
                      className="k3-elevated flex items-center justify-between gap-2 rounded-lg border border-[color:var(--k3-border-subtle)] px-2.5 py-2 text-left transition hover:border-[color:var(--k3-border-strong)]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <BrandIcon name={conn.name} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate text-[11.5px] font-semibold text-[color:var(--k3-text-primary)]">
                            {conn.name}
                          </div>
                          <div className="truncate text-[10px] text-[color:var(--k3-text-tertiary)]">
                            {conn.detail}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                          conn.connected
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-white/5 text-[color:var(--k3-text-secondary)]"
                        }`}
                      >
                        {conn.connected ? t("Active", "Aktif") : conn.toolsLabel}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-[color:var(--k3-text-primary)]">
                    {t("Your skills", "Skill Anda")}
                  </h3>
                  <span className="font-mono text-xs text-[color:var(--k3-text-tertiary)]">
                    {installedSkills.filter((sk) => showArchivedSkills || !sk.archived).length}
                  </span>
                </div>
                {installedSkills.some((sk) => sk.archived) ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[color:var(--k3-text-secondary)]">
                    <input
                      type="checkbox"
                      checked={showArchivedSkills}
                      onChange={(e) => setShowArchivedSkills(e.target.checked)}
                      className="h-3.5 w-3.5 accent-amber-500"
                    />
                    <span>
                      {t(
                        `Show archived (${installedSkills.filter((sk) => sk.archived).length})`,
                        `Tampilkan arsip (${installedSkills.filter((sk) => sk.archived).length})`,
                      )}
                    </span>
                  </label>
                ) : null}
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(() => {
                  const filteredInstalled = installedSkills.filter((sk) => {
                    if (!showArchivedSkills && sk.archived) return false;
                    const isCurated = MARKETPLACE_SKILLS.some(
                      (ms) =>
                        ms.name.toLowerCase() === sk.name.toLowerCase() ||
                        sk.slug === ms.slug ||
                        sk.path.includes(`/${ms.slug}/`),
                    );
                    if (filterPill === "verified" && !isCurated) return false;
                    if (filterPill === "public" && isCurated) return false;
                    if (!q) return true;
                    return (
                      sk.name.toLowerCase().includes(q) ||
                      sk.description.toLowerCase().includes(q) ||
                      (sk.category ?? "").toLowerCase().includes(q)
                    );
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
                    const normalizedPath = skill.path.replaceAll("\\", "/").toLowerCase();
                    const isSharedSkill =
                      skill.scope === "shared" || normalizedPath.includes("/shared/skills/");
                    const matchingAgents = isSharedSkill
                      ? agents
                      : agents.filter((a) => {
                          const ws = a.workspacePath.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
                          return ws.length > 0 && normalizedPath.startsWith(`${ws}/`);
                        });
                    const activeCount = matchingAgents.length;
                    const userAgent = matchingAgents[0] ?? null;
                    const isConfirmingDelete = confirmDeleteSkillPath === skill.path;
                    return (
                      <div
                        key={skill.path}
                        className={`k3-surface flex flex-col gap-2 rounded-xl p-3.5 transition hover:border-amber-500/40 ${
                          skill.archived ? "opacity-75" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              setStudioSkillPath(skill.path);
                              setStudioOpen(true);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span className="k3-elevated flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[color:var(--k3-text-primary)]">
                              {idx % 2 === 0 ? (
                                <Code className="h-4 w-4" />
                              ) : (
                                <FileText className="h-4 w-4" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-xs font-bold text-[color:var(--k3-text-primary)]">
                                  {skill.name}
                                </span>
                                <span className="rounded bg-[color:var(--k3-bg-elevated)] px-1.5 py-0.5 text-[9.5px] uppercase text-[color:var(--k3-text-tertiary)]">
                                  {isSharedSkill ? t("Shared", "Bersama") : t("Agent", "Agen")}
                                </span>
                                {skill.archived ? (
                                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-300">
                                    {t("Archived", "Diarsipkan")}
                                  </span>
                                ) : null}
                                {(skill.bundledFileCount ?? 0) > 0 ? (
                                  <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9.5px] text-sky-300">
                                    +{skill.bundledFileCount} {t("files", "berkas")}
                                  </span>
                                ) : null}
                              </div>
                              <div className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                                {skill.description ||
                                  t("Installed local SKILL.md", "SKILL.md lokal terpasang")}
                              </div>
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <div className="hidden items-center gap-1 text-[11px] text-[color:var(--k3-text-secondary)] sm:flex">
                              {userAgent ? (
                                <BotAvatar
                                  accent={userAgent.accent}
                                  shape={userAgent.avatarShape}
                                  color={userAgent.chatColor}
                                  size={14}
                                />
                              ) : (
                                <Users className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {isSharedSkill
                                  ? t(`All (${agents.length})`, `Semua (${agents.length})`)
                                  : `${activeCount}/${agents.length}`}
                              </span>
                            </div>
                            {skill.archived ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await window.sapbot.restoreArchivedSkill(skill.path);
                                    await reloadAllSkills();
                                    onFlash(
                                      t(`Restored "${skill.name}"`, `Skill "${skill.name}" dipulihkan`),
                                    );
                                  } catch (err) {
                                    onFlash(err instanceof Error ? err.message : String(err));
                                  }
                                }}
                                aria-label={t(`Restore ${skill.name}`, `Pulihkan ${skill.name}`)}
                                className="rounded-lg border border-[#5E6AD2]/40 bg-[#5E6AD2]/15 p-1.5 text-[#8A94E8] hover:bg-[#5E6AD2]/25"
                              >
                                <ArchiveRestore className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteSkillPath(isConfirmingDelete ? null : skill.path)
                              }
                              aria-label={t(`Delete ${skill.name}`, `Hapus ${skill.name}`)}
                              className="rounded-lg p-1.5 text-[color:var(--k3-text-tertiary)] hover:bg-rose-500/15 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        {isConfirmingDelete ? (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
                            <span>{t("Delete this skill permanently?", "Hapus skill ini permanen?")}</span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSkillPath(null)}
                                className="k3-cta-secondary rounded px-2 py-0.5 text-[10.5px]"
                              >
                                {t("Cancel", "Batal")}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await window.sapbot.deleteSkill(skill.path);
                                    setConfirmDeleteSkillPath(null);
                                    await reloadAllSkills();
                                    onFlash(t(`Deleted "${skill.name}"`, `Skill "${skill.name}" dihapus`));
                                  } catch (err) {
                                    onFlash(err instanceof Error ? err.message : String(err));
                                  }
                                }}
                                className="rounded border border-rose-500/50 bg-rose-600/40 px-2 py-0.5 text-[10.5px] font-semibold text-rose-100 hover:bg-rose-600/60"
                              >
                                {t("Delete", "Hapus")}
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  });
                })()}
              </div>
            </section>

            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-[#FF9829]" />
                  <h3 className="text-sm font-bold text-[color:var(--k3-text-primary)]">
                    {t("Curated SKILL.md Catalog", "Katalog Skill Siap Pasang")}
                  </h3>
                  <span className="font-mono text-xs text-[color:var(--k3-text-tertiary)]">
                    {MARKETPLACE_SKILLS.length}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSkillCategoryFilter("all")}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                      skillCategoryFilter === "all"
                        ? "sapbot-active-chip font-semibold"
                        : "k3-surface text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                    }`}
                  >
                    {t("All", "Semua")}
                  </button>
                  {skillCategories.map(([catKey, catLabel]) => (
                    <button
                      key={catKey}
                      type="button"
                      onClick={() => setSkillCategoryFilter(catKey)}
                      className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        skillCategoryFilter === catKey
                          ? "sapbot-active-chip font-semibold"
                          : "k3-surface text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                      }`}
                    >
                      {catLabel}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(() => {
                  const filteredCatalog = MARKETPLACE_SKILLS.filter((sk) => {
                    if (skillCategoryFilter !== "all" && sk.category !== skillCategoryFilter) return false;
                    if (!q) return true;
                    return (
                      sk.name.toLowerCase().includes(q) ||
                      sk.slug.toLowerCase().includes(q) ||
                      sk.category.toLowerCase().includes(q) ||
                      sk.categoryId.toLowerCase().includes(q) ||
                      sk.tags.some((tag) => tag.toLowerCase().includes(q)) ||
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
                    const catLabel = language === "id" ? skill.categoryId : skill.category;
                    const isInstalled = installedSkills.some(
                      (s) =>
                        !s.archived &&
                        (s.name.toLowerCase() === skill.name.toLowerCase() ||
                          s.slug === skill.slug ||
                          s.path.includes(`/${skill.slug}/`)),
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
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-[color:var(--k3-text-primary)]">
                                {skill.name}
                              </span>
                              <span className="shrink-0 rounded bg-[color:var(--k3-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[color:var(--k3-text-tertiary)]">
                                {catLabel}
                              </span>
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
                                subtitle: `${catLabel} · ${desc}`,
                                body: skill.instructions,
                                onInstall: async () => {
                                  await window.sapbot.installMarketplaceSkill({
                                    slug: skill.slug,
                                    name: skill.name,
                                    description: desc,
                                    instructions: skill.instructions,
                                    agentId: skillTargetAgentId || undefined,
                                  });
                                  await reloadAllSkills();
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
                                  await window.sapbot.installMarketplaceSkill({
                                    slug: skill.slug,
                                    name: skill.name,
                                    description: desc,
                                    instructions: skill.instructions,
                                    agentId: skillTargetAgentId || undefined,
                                  });
                                  await reloadAllSkills();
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
        onSaved={() => {
          void reloadAllSkills();
          void onRefreshData();
        }}
        onDeleted={(deletedPath) => {
          onInstalledSkillsChanged(installedSkills.filter((s) => s.path !== deletedPath));
          void onRefreshData();
        }}
      />
    </div>
  );
}
