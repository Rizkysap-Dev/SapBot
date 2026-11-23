import type { Agent, BundleImportResult, HostedSite, ServerSettings, SystemMetrics } from "@sapbot/contracts";
import { Globe, Import, Server, Trash2 } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import type { AppInfo, RemoteConnectionState } from "../../../../../shared/desktop-api.js";
import { useI18n } from "../../../i18n";
import { RemoteFolderPickerModal, SettingsCardGroup } from "../SettingsPrimitives.js";

export interface StorageSectionProps {
  metrics: SystemMetrics | null;
  agents: Agent[];
  appInfo: AppInfo | null;
  isRemote: boolean;
  onNotify: (msg: string) => void;
}

export function StorageSection({
  metrics,
  agents,
  appInfo,
  isRemote,
  onNotify,
}: StorageSectionProps): React.JSX.Element {
  const { t } = useI18n();

  return (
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
                <div className="text-[10px] text-slate-400 uppercase">{t("Processor", "Prosesor")}</div>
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
                  {metrics.usedMemoryPercent}% {t("used of", "terpakai dari")} {metrics.totalMemoryGb} GB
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
                      .then(() => onNotify(t("Database path copied!", "Jalur basis data disalin!")))
                      .catch(() => {});
                    return;
                  }
                  void window.sapbot.revealInFinder(appInfo.dbPath).catch((err) => {
                    onNotify(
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
  );
}

export interface HostedSitesSectionProps {
  appInfo: AppInfo | null;
  isRemote: boolean;
  onNotify: (msg: string) => void;
}

export function HostedSitesSection({
  appInfo,
  isRemote,
  onNotify,
}: HostedSitesSectionProps): React.JSX.Element {
  const { strings, t } = useI18n();
  const [siteNameDraft, setSiteNameDraft] = useState("");
  const [sitePortDraft, setSitePortDraft] = useState("4880");
  const [siteDirDraft, setSiteDirDraft] = useState(appInfo?.workspaceRoot ?? "~/SapBot");
  const [remoteSiteFolderOpen, setRemoteSiteFolderOpen] = useState(false);
  const [hostedSites, setHostedSites] = useState<HostedSite[]>([]);
  const [confirmSiteId, setConfirmSiteId] = useState<string | null>(null);

  useEffect(() => {
    if (appInfo?.workspaceRoot) {
      setSiteDirDraft(appInfo.workspaceRoot);
    }
  }, [appInfo?.workspaceRoot]);

  useEffect(() => {
    void window.sapbot
      .listHostedSites()
      .then(setHostedSites)
      .catch(() => {});
    const unsub = window.sapbot.onStreamEvent((event) => {
      if (event.type === "hostedSite.updated") {
        void window.sapbot
          .listHostedSites()
          .then(setHostedSites)
          .catch(() => {});
      }
    });
    return unsub;
  }, []);

  return (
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
                  onNotify(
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
                  onNotify(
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
                  onNotify(
                    t(
                      `Hosting ${created.name} on http://127.0.0.1:${created.localPort}`,
                      `Menjalankan ${created.name} di http://127.0.0.1:${created.localPort}`,
                    ),
                  );
                } catch (err) {
                  onNotify(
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
                        onNotify(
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
                        onNotify(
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
                      onNotify(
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
                {confirmSiteId === site.id ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmSiteId(null);
                        try {
                          await window.sapbot.deleteHostedSite(site.id);
                          setHostedSites((prev) => prev.filter((s) => s.id !== site.id));
                        } catch (err) {
                          onNotify(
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
                      onClick={() => setConfirmSiteId(null)}
                      className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={t(`Delete site ${site.name}`, `Hapus situs ${site.name}`)}
                    onClick={() => setConfirmSiteId(site.id)}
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

export interface ImportHistorySectionProps {
  agents: Agent[];
  isRemote: boolean;
  onImportCliHistory: (agentId: string) => Promise<string>;
  onNotify: (msg: string) => void;
}

export function ImportHistorySection({
  agents,
  isRemote,
  onImportCliHistory,
  onNotify,
}: ImportHistorySectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [importTargetAgentId, setImportTargetAgentId] = useState<string>(agents[0]?.id ?? "");

  useEffect(() => {
    if (!importTargetAgentId && agents[0]?.id) {
      setImportTargetAgentId(agents[0].id);
    }
  }, [agents, importTargetAgentId]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Import Sessions from Claude Code & Codex", "Impor Sesi dari Claude Code & Codex")}
      >
        <div className="space-y-3 p-4">
          <p className="text-xs text-slate-400">
            {t("Scan", "Pindai")} <code className="text-slate-200">~/.claude/projects</code> {t("and", "dan")}{" "}
            <code className="text-slate-200">~/.codex/sessions</code>{" "}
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
                  onNotify(summary);
                } catch (err) {
                  onNotify(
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
  );
}

export interface TransferBackupSectionProps {
  serverSettings: ServerSettings;
  appInfo: AppInfo | null;
  isRemote: boolean;
  remoteState?: RemoteConnectionState | null;
  onOpenServerSwitcher?: () => void;
  onRefreshAutomationData: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function TransferBackupSection({
  serverSettings,
  appInfo,
  isRemote,
  remoteState,
  onOpenServerSwitcher,
  onRefreshAutomationData,
  onNotify,
}: TransferBackupSectionProps): React.JSX.Element {
  const { strings, t } = useI18n();
  const [bundleImportResult, setBundleImportResult] = useState<BundleImportResult | null>(null);

  return (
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
                    onNotify(t(`Exported bundle to ${res.filePath}`, `Bundel diekspor ke ${res.filePath}`));
                  }
                } catch (err) {
                  onNotify(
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
                    onNotify(res.summary);
                  }
                } catch (err) {
                  onNotify(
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
                onNotify(
                  t(
                    "Full diagnostics JSON copied to clipboard!",
                    "Diagnostik JSON lengkap disalin ke papan klip!",
                  ),
                );
              } catch (err) {
                onNotify(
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
  );
}
