import type { Agent, CreateAgentInput, McpServer, MessagingBridge, SkillSummary } from "@sapbot/contracts";
import {
  BookOpen,
  Bot,
  Check,
  Code,
  Download,
  FileText,
  Folder,
  LayoutGrid,
  Link2,
  Plus,
  Search,
  Shield,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import {
  MARKETPLACE_AGENT_TEMPLATES,
  MARKETPLACE_APPS,
  MARKETPLACE_SKILLS,
} from "../data/marketplace-catalog";
import { useI18n } from "../i18n";
import { BotAvatar } from "./BotAvatar.js";
import { BrandIcon } from "./BrandIcon.js";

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

type MarketTab = "apps" | "agents" | "skills";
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
  const [customUrlOpen, setCustomUrlOpen] = useState(false);
  const [skillUrlDraft, setSkillUrlDraft] = useState("");
  const [installingSkillUrl, setInstallingSkillUrl] = useState(false);

  const q = search.trim().toLowerCase();

  const installedAppBadges = useMemo(() => {
    const items: Array<{ id: string; label: string; color: string }> = [
      ...bridges.map((b) => ({ id: `br-${b.id}`, label: b.name || b.platform, color: "#A1A1AA" })),
      ...mcpServers.map((m) => ({
        id: `mcp-${m.id}`,
        label: m.name,
        color: m.status === "connected" ? "#2CE58B" : "#71717A",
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

  const handleInstallApp = async (appItem: (typeof MARKETPLACE_APPS)[number]) => {
    try {
      await window.sapbot.createMcpServer({
        name: appItem.name,
        transport: appItem.transport,
        command: appItem.command,
        args: appItem.args,
        env: {},
        url: null,
        headers: {},
        enabled: true,
      });
      await onRefreshData();
      onFlash(t(`Connected ${appItem.name}!`, `${appItem.name} terhubung!`));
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
      <aside className="sapbot-matte-card w-full shrink-0 space-y-4 rounded-2xl border p-3.5 lg:w-56">
        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
            Marketplace
          </div>
          {(
            [
              { id: "apps", label: t("Apps", "Aplikasi"), icon: LayoutGrid },
              { id: "agents", label: t("Agents", "Agen"), icon: Bot },
              { id: "skills", label: t("Skills", "Skill"), icon: BookOpen },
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
                    : "border-transparent text-slate-300 hover:bg-slate-800/50"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{nav.label}</span>
              </button>
            );
          })}
        </div>

        <div className="border-t border-slate-800/70 pt-3">
          <div className="px-2 pb-1.5 text-[11px] font-semibold text-slate-400">
            {t("Your apps", "Aplikasi Anda")} ({installedAppBadges.length})
          </div>
          <div className="space-y-1">
            {installedAppBadges.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab("apps");
                  setSearch(item.label);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-slate-300 transition hover:bg-slate-800/40 hover:text-white"
              >
                <BrandIcon name={item.label} size="xs" fallbackColor={item.color} />
                <span className="truncate">{item.label}</span>
              </button>
            ))}
            {installedAppBadges.length === 0 ? (
              <div className="px-2 py-1 text-[11px] text-slate-500">
                {t("No MCP apps connected yet.", "Belum ada aplikasi MCP terhubung.")}
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      {/* Main Catalog Area */}
      <div className="sapbot-matte-card min-w-0 flex-1 space-y-5 rounded-2xl border p-6">
        {/* Section Title + Optional Filter Pills */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-100">
              {tab === "apps" && t("Apps & Connectors", "Aplikasi & Konektor")}
              {tab === "agents" && t("Agents", "Agen")}
              {tab === "skills" && t("Skills", "Skill")}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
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
            </p>
          </div>

          {tab !== "apps" ? (
            <div className="sapbot-matte-inset flex items-center rounded-xl border p-0.5 text-xs">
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
                      : "text-slate-400 hover:text-slate-200"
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
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-500" />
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
              className="sapbot-matte-inset w-full rounded-xl border py-2 pr-3 pl-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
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
            <button
              type="button"
              onClick={() => setCustomUrlOpen((v) => !v)}
              className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("Create / Import URL", "Buat / Impor URL")}</span>
            </button>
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
              const tokens: string[] = [];
              if (!isHttp) {
                const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
                for (const match of trimmedCommand.matchAll(re)) {
                  const token = match[1] ?? match[2] ?? match[3] ?? "";
                  if (token) tokens.push(token);
                }
              }
              const cmd = tokens[0] ?? "npx";
              const args = tokens.slice(1);
              try {
                await window.sapbot.createMcpServer({
                  name: customName.trim(),
                  transport: isHttp ? "http" : "stdio",
                  command: isHttp ? null : cmd,
                  args: isHttp ? [] : args,
                  env: {},
                  url: isHttp ? trimmedCommand : null,
                  headers: {},
                  enabled: true,
                });
                setCustomName("");
                setCustomCommand("");
                setCustomAppOpen(false);
                await onRefreshData();
                onFlash(t("Custom MCP connector registered!", "Konektor MCP kustom terdaftar!"));
              } catch (err) {
                onFlash(
                  err instanceof Error
                    ? err.message
                    : t("Failed to register MCP connector.", "Gagal mendaftarkan konektor MCP."),
                );
              }
            }}
            className="sapbot-matte-inset flex flex-wrap items-center gap-2 rounded-xl border p-3 text-xs"
          >
            <input
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              aria-label={t("Custom MCP connector name", "Nama konektor MCP kustom")}
              placeholder={t("Connector name (e.g. hyperliquid-quant)", "Nama konektor")}
              className="sapbot-matte-card w-48 rounded-lg border px-2.5 py-1.5 text-slate-100"
            />
            <input
              value={customCommand}
              onChange={(e) => setCustomCommand(e.target.value)}
              aria-label={t("Custom MCP command or URL", "Perintah atau URL MCP kustom")}
              placeholder="npx -y @my/mcp-server  |  https://mcp.example.com"
              className="sapbot-matte-card min-w-56 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-slate-100"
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
              className="rounded-lg p-1 text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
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
            className="sapbot-matte-inset flex flex-wrap items-center gap-2 rounded-xl border p-3 text-xs"
          >
            <Link2 className="h-3.5 w-3.5 text-slate-300" />
            <input
              type="url"
              value={skillUrlDraft}
              onChange={(e) => setSkillUrlDraft(e.target.value)}
              aria-label={t("GitHub SKILL.md URL", "URL SKILL.md GitHub")}
              placeholder="https://github.com/org/repo/blob/main/skills/my-skill/SKILL.md"
              className="sapbot-matte-card min-w-60 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-slate-100"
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
                className="text-xs font-medium text-slate-300 hover:underline"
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
                      <h3 className="text-sm font-bold text-slate-100">{group.label}</h3>
                      <span className="font-mono text-xs text-slate-500">{group.items.length}</span>
                    </div>
                    {selectedCategory === "all" && group.items.length > 6 ? (
                      <button
                        type="button"
                        onClick={() => setSelectedCategory(rawCat)}
                        className="text-xs font-medium text-slate-300 hover:underline"
                      >
                        {t("See all ›", "Lihat semua ›")}
                      </button>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {items.map((appItem) => {
                      const connected = mcpServers.some((s) => s.name === appItem.name);
                      const desc = language === "id" ? appItem.descriptionId : appItem.description;
                      return (
                        <div
                          key={appItem.name}
                          className="sapbot-matte-inset flex items-center justify-between gap-3 rounded-xl border p-3.5 transition hover:border-zinc-500"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <BrandIcon name={appItem.name} size="md" fallbackColor={catAccent} />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-bold text-slate-100">{appItem.name}</div>
                              <div className="truncate text-[11px] text-slate-400">{desc}</div>
                            </div>
                          </div>
                          {connected ? (
                            <span className="inline-flex shrink-0 items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-400">
                              <Check className="h-3.5 w-3.5" />
                              {t("Connected", "Terhubung")}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleInstallApp(appItem)}
                              className="sapbot-matte-pill shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-zinc-500 hover:text-white"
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
                <h3 className="text-sm font-bold text-slate-100">{t("Your agents", "Agen Anda")}</h3>
                <span className="font-mono text-xs text-slate-500">{agents.length}</span>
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
                      className="sapbot-matte-inset flex items-center justify-between gap-3 rounded-xl border p-3.5"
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
                            <span className="truncate text-xs font-bold text-slate-100">{agent.name}</span>
                            <span className="text-[10px] text-slate-500">
                              {t("by SapBot", "oleh SapBot")}
                            </span>
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            {agent.description || agent.role || agent.model}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenAgentChat(agent.id)}
                        className="sapbot-matte-pill shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-zinc-500"
                      >
                        {t("Open chat", "Buka obrolan")}
                      </button>
                    </div>
                  ))}
              </div>
            </section>

            {featuredAgent ? (
              <section className="space-y-2.5">
                <h3 className="text-sm font-bold text-slate-100">{t("Featured", "Unggulan")}</h3>
                <div className="sapbot-matte-inset max-w-sm space-y-2.5 rounded-2xl border border-zinc-600 p-4">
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
                    <div className="text-sm font-bold text-slate-100">{featuredAgent.name}</div>
                    <div className="text-[11px] text-slate-500">{t("by SapBot", "oleh SapBot")}</div>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-300">
                    {language === "id" ? featuredAgent.descriptionId : featuredAgent.description}
                  </p>
                </div>
              </section>
            ) : null}

            <section className="space-y-2.5">
              <h3 className="text-sm font-bold text-slate-100">
                {t("Templates Catalog", "Katalog Templat")}
              </h3>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {filteredTemplates.map((tpl) => {
                  const localizedRole = language === "id" ? tpl.roleId : tpl.role;
                  const localizedDesc = language === "id" ? tpl.descriptionId : tpl.description;
                  return (
                    <div
                      key={tpl.name}
                      className="sapbot-matte-inset flex items-center justify-between gap-3 rounded-xl border p-3.5"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <BotAvatar accent={tpl.accent} shape="bulat" size={30} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-bold text-slate-100">{tpl.name}</span>
                            <span className="text-[10px] text-slate-500">
                              {t("by SapBot", "oleh SapBot")}
                            </span>
                          </div>
                          <div className="truncate text-[11px] text-slate-400">{localizedDesc}</div>
                        </div>
                      </div>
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
                        className="sapbot-matte-pill shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-zinc-500"
                      >
                        + {t("Add", "Tambah")}
                      </button>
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
                  <h3 className="text-sm font-bold text-slate-100">{t("Your skills", "Skill Anda")}</h3>
                  <span className="font-mono text-xs text-slate-500">{installedSkills.length}</span>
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
                      <div className="rounded-xl border border-dashed border-slate-800 px-3 py-4 text-xs text-slate-500">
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
                      <div
                        key={skill.path}
                        className="sapbot-matte-inset flex items-center justify-between gap-3 rounded-xl border p-3.5"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="sapbot-matte-card flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-slate-200">
                            {idx % 2 === 0 ? <Code className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-slate-100">{skill.name}</div>
                            <div className="truncate text-[11px] text-slate-400">
                              {skill.description || t("Installed local SKILL.md", "SKILL.md lokal terpasang")}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-slate-400">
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
                      </div>
                    );
                  });
                })()}
              </div>
            </section>

            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#FF9829]" />
                <h3 className="text-sm font-bold text-slate-100">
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
                      <div className="rounded-xl border border-dashed border-slate-800 px-3 py-4 text-xs text-slate-500">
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
                        className="sapbot-matte-inset flex items-center justify-between gap-3 rounded-xl border p-3.5"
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
                            <div className="truncate text-xs font-bold text-slate-100">{skill.name}</div>
                            <div className="truncate text-[11px] text-slate-400">{desc}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isInstalled}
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
                                  : t(`Failed to install ${skill.name}.`, `Gagal memasang ${skill.name}.`),
                              );
                            }
                          }}
                          className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                            isInstalled
                              ? "text-emerald-400"
                              : "sapbot-matte-pill border text-slate-200 hover:border-zinc-500"
                          }`}
                        >
                          {isInstalled ? t("Added ✓", "Terpasang ✓") : `+ ${t("Add", "Tambah")}`}
                        </button>
                      </div>
                    );
                  });
                })()}
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}
