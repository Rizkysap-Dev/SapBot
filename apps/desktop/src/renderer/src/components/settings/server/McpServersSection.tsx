import { type McpRegistryServerItem, type McpServer, parseMcpServersJsonSnippet } from "@sapbot/contracts";
import {
  Code2,
  ExternalLink,
  Globe,
  Loader2,
  Pencil,
  Plug,
  Plus,
  Power,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { MARKETPLACE_APPS } from "../../../data/marketplace-catalog";
import { useI18n } from "../../../i18n";
import { runMcpBrowserOAuthFlow } from "../../../utils/mcp-oauth-browser";
import { BrandIcon } from "../../BrandIcon.js";
import { SettingsCardGroup } from "../SettingsPrimitives.js";
import { McpConfigModal } from "./McpConfigModal.js";
import {
  McpKeyValueEditor,
  type McpKeyValuePair,
  mcpPairsToRecord,
  parseArgsString,
} from "./McpKeyValueEditor.js";

export interface McpServersSectionProps {
  mcpServers: McpServer[];
  onRefreshAutomationData: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function McpServersSection({
  mcpServers,
  onRefreshAutomationData,
  onNotify,
}: McpServersSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [expandedMcpIds, setExpandedMcpIds] = useState<Record<string, boolean>>({});
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [envPairs, setEnvPairs] = useState<McpKeyValuePair[]>([]);
  const [headerPairs, setHeaderPairs] = useState<McpKeyValuePair[]>([]);
  const [confirmMcpId, setConfirmMcpId] = useState<string | null>(null);
  const [editingServer, setEditingServer] = useState<McpServer | null>(null);
  const [oauthBusyServerId, setOauthBusyServerId] = useState<string | null>(null);
  const [probingServerId, setProbingServerId] = useState<string | null>(null);
  const [expandedToolSchemaKey, setExpandedToolSchemaKey] = useState<string | null>(null);
  const [addTab, setAddTab] = useState<"form" | "json" | "registry">("form");
  const [jsonSnippet, setJsonSnippet] = useState("");
  const [importingJson, setImportingJson] = useState(false);
  const [registryQuery, setRegistryQuery] = useState("");
  const [registryItems, setRegistryItems] = useState<McpRegistryServerItem[]>([]);
  const [registryLoading, setRegistryLoading] = useState(false);
  const [registryError, setRegistryError] = useState<string | null>(null);
  const [installingRegistryId, setInstallingRegistryId] = useState<string | null>(null);
  const [pluginsSnapshot, setPluginsSnapshot] = useState<Awaited<
    ReturnType<typeof window.sapbot.listUserPlugins>
  > | null>(null);
  const [a2aCard, setA2aCard] = useState<Awaited<ReturnType<typeof window.sapbot.getA2AAgentCard>> | null>(
    null,
  );
  const [webConsoleUrl, setWebConsoleUrl] = useState<string | null>(null);
  const [reloadingPlugins, setReloadingPlugins] = useState(false);

  const loadEcosystemInfo = useCallback(async () => {
    const [plugRes, cardRes, bridgeRes] = await Promise.all([
      window.sapbot.listUserPlugins?.().catch(() => null) ?? Promise.resolve(null),
      window.sapbot.getA2AAgentCard?.().catch(() => null) ?? Promise.resolve(null),
      window.sapbot.getBridgeInfo?.().catch(() => null) ?? Promise.resolve(null),
    ]);
    setPluginsSnapshot(plugRes);
    setA2aCard(cardRes);
    const consoleUrl =
      bridgeRes?.publicUrl ||
      bridgeRes?.lanUrls?.[0] ||
      (bridgeRes?.port ? `http://127.0.0.1:${bridgeRes.port}` : null);
    setWebConsoleUrl(consoleUrl ? consoleUrl.replace(/\/+$/, "") : null);
  }, []);

  useEffect(() => {
    void loadEcosystemInfo();
  }, [loadEcosystemInfo]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t(
          "Add MCP Server (Form, Paste JSON, or Official Registry)",
          "Tambah Server MCP (Form, Tempel JSON, atau Registry Resmi)",
        )}
      >
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--k3-border-subtle)] pb-2.5">
            <button
              type="button"
              onClick={() => setAddTab("form")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                addTab === "form" ? "bg-emerald-500/20 text-emerald-300" : "k3-cta-secondary"
              }`}
            >
              <Plus className="h-3 w-3" />
              {t("Manual Form", "Form Manual")}
            </button>
            <button
              type="button"
              onClick={() => setAddTab("json")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                addTab === "json" ? "bg-emerald-500/20 text-emerald-300" : "k3-cta-secondary"
              }`}
            >
              <Code2 className="h-3 w-3" />
              {t("Paste mcpServers JSON", "Tempel JSON mcpServers")}
            </button>
            <button
              type="button"
              onClick={() => setAddTab("registry")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                addTab === "registry" ? "bg-emerald-500/20 text-emerald-300" : "k3-cta-secondary"
              }`}
            >
              <Search className="h-3 w-3" />
              {t("Official MCP Registry", "Registry MCP Resmi")}
            </button>
          </div>

          {addTab === "json" ? (
            <div className="space-y-2.5">
              <textarea
                rows={6}
                value={jsonSnippet}
                onChange={(e) => setJsonSnippet(e.target.value)}
                placeholder={`{\n  "mcpServers": {\n    "notion": { "url": "https://mcp.notion.com/mcp" }\n  }\n}`}
                className="k3-input w-full px-3 py-2 font-mono text-[11px]"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--k3-text-tertiary)]">
                  {t(
                    "Supports standard mcpServers JSON for remote HTTP/OAuth and local STDIO servers.",
                    "Mendukung JSON mcpServers standar untuk server remote HTTP/OAuth maupun STDIO lokal.",
                  )}
                </span>
                <button
                  type="button"
                  disabled={importingJson || !jsonSnippet.trim()}
                  onClick={async () => {
                    setImportingJson(true);
                    try {
                      const parsed = parseMcpServersJsonSnippet(jsonSnippet);
                      let count = 0;
                      for (const srv of parsed.servers) {
                        await window.sapbot.createMcpServer(srv);
                        count += 1;
                      }
                      setJsonSnippet("");
                      await onRefreshAutomationData();
                      onNotify(
                        t(
                          `Imported ${count} MCP server${count > 1 ? "s" : ""} from JSON!`,
                          `Berhasil mengimpor ${count} server MCP dari JSON!`,
                        ),
                      );
                    } catch (err) {
                      onNotify(
                        err instanceof Error
                          ? err.message
                          : t("Failed to import MCP JSON.", "Gagal mengimpor JSON MCP."),
                      );
                    } finally {
                      setImportingJson(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-50"
                >
                  {importingJson ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>{t("Import JSON", "Impor JSON")}</span>
                </button>
              </div>
            </div>
          ) : addTab === "registry" ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={registryQuery}
                  onChange={(e) => setRegistryQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void (async () => {
                        if (!window.sapbot.searchMcpRegistry) return;
                        setRegistryLoading(true);
                        setRegistryError(null);
                        try {
                          const res = await window.sapbot.searchMcpRegistry({
                            query: registryQuery.trim(),
                            limit: 15,
                          });
                          setRegistryItems(res.items);
                        } catch (err) {
                          setRegistryError(err instanceof Error ? err.message : String(err));
                        } finally {
                          setRegistryLoading(false);
                        }
                      })();
                    }
                  }}
                  placeholder={t(
                    "Search registry.modelcontextprotocol.io (min 3 chars, e.g. github, stripe, postgres)...",
                    "Cari di registry.modelcontextprotocol.io (min 3 huruf, mis. github, stripe, postgres)...",
                  )}
                  className="k3-input min-w-0 flex-1 px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={registryLoading || !window.sapbot.searchMcpRegistry}
                  onClick={async () => {
                    if (!window.sapbot.searchMcpRegistry) return;
                    setRegistryLoading(true);
                    setRegistryError(null);
                    try {
                      const res = await window.sapbot.searchMcpRegistry({
                        query: registryQuery.trim(),
                        limit: 15,
                      });
                      setRegistryItems(res.items);
                    } catch (err) {
                      setRegistryError(err instanceof Error ? err.message : String(err));
                    } finally {
                      setRegistryLoading(false);
                    }
                  }}
                  className="k3-cta-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  {registryLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search className="h-3.5 w-3.5" />
                  )}
                  <span>{t("Search", "Cari")}</span>
                </button>
              </div>
              {registryError ? <p className="text-[11px] text-rose-400">{registryError}</p> : null}
              {registryItems.length > 0 ? (
                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {registryItems.map((item) => (
                    <div
                      key={item.id}
                      className="k3-elevated flex items-start justify-between gap-2 rounded-xl p-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                            {item.title}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                            {item.name}
                          </span>
                          {item.suggestedConfig ? (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9.5px] text-sky-300">
                              {item.suggestedConfig.transport}
                            </span>
                          ) : null}
                        </div>
                        {item.description ? (
                          <p className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                            {item.description}
                          </p>
                        ) : null}
                      </div>
                      {item.suggestedConfig ? (
                        <button
                          type="button"
                          disabled={installingRegistryId === item.id}
                          onClick={async () => {
                            const cfg = item.suggestedConfig;
                            if (!cfg) return;
                            setInstallingRegistryId(item.id);
                            try {
                              await window.sapbot.createMcpServer({
                                name: cfg.name,
                                transport: cfg.transport,
                                url: cfg.url ?? null,
                                command: cfg.command ?? null,
                                args: cfg.args ?? [],
                                env: {},
                                headers: {},
                                enabled: cfg.transport !== "http",
                              });
                              await onRefreshAutomationData();
                              onNotify(
                                t(
                                  `Added ${cfg.name} from Official MCP Registry.`,
                                  `${cfg.name} ditambahkan dari Registry MCP Resmi.`,
                                ),
                              );
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : String(err));
                            } finally {
                              setInstallingRegistryId(null);
                            }
                          }}
                          className="k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                        >
                          {installingRegistryId === item.id ? "..." : t("Install", "Pasang")}
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : !registryLoading ? (
                <p className="text-[11px] text-[var(--k3-text-tertiary)]">
                  {t(
                    "Search the Official MCP Registry to discover verified remote HTTP and npm/uvx MCP servers.",
                    "Cari di Registry MCP Resmi untuk menemukan server MCP remote HTTP maupun npm/uvx terverifikasi.",
                  )}
                </p>
              ) : null}
            </div>
          ) : (
            <>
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
                  className="k3-input px-3 py-1.5 text-xs"
                />
                <select
                  aria-label={t("MCP transport", "Transpor MCP")}
                  value={mcpTransport}
                  onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
                  className="k3-input px-3 py-1.5 text-xs"
                >
                  <option value="stdio">{t("STDIO Process", "Proses STDIO")}</option>
                  <option value="http">{t("HTTP / Streamable HTTP", "HTTP / Streamable HTTP")}</option>
                </select>
                {mcpTransport === "stdio" ? (
                  <input
                    type="text"
                    aria-label={t("MCP command", "Perintah MCP")}
                    value={mcpCommand}
                    onChange={(e) => setMcpCommand(e.target.value)}
                    placeholder={t("Command (e.g. npx)", "Perintah (mis. npx)")}
                    className="k3-input px-3 py-1.5 font-mono text-xs"
                  />
                ) : (
                  <input
                    type="text"
                    aria-label={t("MCP URL", "URL MCP")}
                    value={mcpUrl}
                    onChange={(e) => setMcpUrl(e.target.value)}
                    placeholder="https://mcp.example.com/mcp"
                    className="k3-input px-3 py-1.5 font-mono text-xs"
                  />
                )}
              </div>
              {mcpTransport === "stdio" ? (
                <>
                  <input
                    type="text"
                    aria-label={t("MCP arguments", "Argumen MCP")}
                    value={mcpArgs}
                    onChange={(e) => setMcpArgs(e.target.value)}
                    placeholder={t(
                      "Arguments space-separated (e.g. -y @modelcontextprotocol/server-filesystem ~/Workspace)",
                      "Argumen dipisah spasi (mis. -y @modelcontextprotocol/server-filesystem ~/Workspace)",
                    )}
                    className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                  />
                  <McpKeyValueEditor
                    title={t("Environment Variables / Tokens (optional)", "Variabel ENV / Token (opsional)")}
                    pairs={envPairs}
                    onChange={setEnvPairs}
                    keyPlaceholder="NOTION_TOKEN"
                    valuePlaceholder="ntn_..."
                  />
                </>
              ) : (
                <McpKeyValueEditor
                  title={t("HTTP Headers / Auth Tokens (optional)", "Header HTTP / Token Auth (opsional)")}
                  pairs={headerPairs}
                  onChange={setHeaderPairs}
                  keyPlaceholder="Authorization"
                  valuePlaceholder="Bearer ntn_..."
                  treatAllValuesSecret
                />
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={async () => {
                    if (!mcpName.trim()) {
                      onNotify(t("Server name is required.", "Nama server wajib diisi."));
                      return;
                    }
                    if (mcpTransport === "stdio" && !mcpCommand.trim()) {
                      onNotify(
                        t("Command is required for stdio MCP.", "Perintah wajib diisi untuk MCP stdio."),
                      );
                      return;
                    }
                    if (mcpTransport === "http" && !mcpUrl.trim()) {
                      onNotify(t("URL is required for HTTP MCP.", "URL wajib diisi untuk MCP HTTP."));
                      return;
                    }
                    const parsedArgs = mcpTransport === "stdio" ? parseArgsString(mcpArgs) : [];
                    try {
                      const created = await window.sapbot.createMcpServer({
                        name: mcpName.trim(),
                        transport: mcpTransport,
                        command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
                        args: parsedArgs,
                        env: mcpTransport === "stdio" ? mcpPairsToRecord(envPairs) : {},
                        url: mcpTransport === "http" ? mcpUrl.trim() : null,
                        headers: mcpTransport === "http" ? mcpPairsToRecord(headerPairs) : {},
                        enabled: true,
                      });
                      setMcpName("");
                      setMcpCommand("");
                      setMcpArgs("");
                      setMcpUrl("");
                      setEnvPairs([]);
                      setHeaderPairs([]);
                      await onRefreshAutomationData();
                      onNotify(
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
                      onNotify(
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
            </>
          )}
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
            const envCount = Object.keys(srv.env ?? {}).length;
            const headerCount = Object.keys(srv.headers ?? {}).length;
            return (
              <div key={srv.id} className="k3-surface rounded-xl p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <BrandIcon
                      name={srv.name}
                      size="sm"
                      fallbackColor={
                        !srv.enabled
                          ? "#71717A"
                          : srv.status === "connected"
                            ? "#2CE58B"
                            : srv.status === "error"
                              ? "#F43F5E"
                              : "#71717A"
                      }
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[var(--k3-text-primary)]">{srv.name}</span>
                        <span
                          className={`font-mono text-[10.5px] font-medium ${
                            !srv.enabled
                              ? "text-[var(--k3-text-tertiary)]"
                              : srv.status === "connected"
                                ? "text-[#2CE58B]"
                                : srv.status === "error"
                                  ? "text-[#F05252]"
                                  : "text-[var(--k3-text-secondary)]"
                          }`}
                        >
                          {srv.tools.length} {t("tools", "alat")} ·{" "}
                          {!srv.enabled
                            ? t("paused", "dijeda")
                            : srv.status === "connected"
                              ? t("connected", "terhubung")
                              : srv.status}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                          · {srv.transport.toUpperCase()}
                          {envCount > 0 ? ` · ${envCount} env` : ""}
                          {headerCount > 0 ? ` · ${headerCount} hdr` : ""}
                          {srv.oauthConnected
                            ? ` · OAuth${srv.oauthAccountLabel ? ` (${srv.oauthAccountLabel})` : ""}`
                            : srv.authMode === "connector"
                              ? ` · ${t("Connector", "Konektor")}`
                              : ""}
                          {isDeferred ? ` · deferred` : ""}
                        </span>
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] text-[var(--k3-text-tertiary)]">
                        {srv.transport === "stdio" ? `${srv.command} ${srv.args.join(" ")}` : srv.url}
                      </div>
                      {srv.lastError ? (
                        <div className="mt-1 text-[11px] text-[#F05252]">{srv.lastError}</div>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await window.sapbot.toggleMcpServer(srv.id, !srv.enabled);
                          await onRefreshAutomationData();
                          onNotify(
                            !srv.enabled
                              ? t(`Enabled ${srv.name}.`, `${srv.name} diaktifkan.`)
                              : t(`Paused ${srv.name}.`, `${srv.name} dijeda.`),
                          );
                        } catch (err) {
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to toggle MCP server.", "Gagal mengubah status server MCP."),
                          );
                        }
                      }}
                      title={
                        srv.enabled
                          ? t("Pause MCP server", "Jeda server MCP")
                          : t("Enable MCP server", "Aktifkan server MCP")
                      }
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        srv.enabled
                          ? "border-[#2CE58B]/35 bg-[#2CE58B]/10 text-[#2CE58B] hover:bg-[#2CE58B]/20"
                          : "k3-cta-secondary text-[var(--k3-text-secondary)]"
                      }`}
                    >
                      <Power className="h-3 w-3" />
                      <span>{srv.enabled ? t("On", "Aktif") : t("Off", "Mati")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingServer(srv)}
                      className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>{t("Edit", "Ubah")}</span>
                    </button>
                    {(() => {
                      const matchedPreset = MARKETPLACE_APPS.find((app) => app.name === srv.name);
                      const canUpgradeStdio = Boolean(
                        srv.transport === "stdio" &&
                          matchedPreset?.transport === "http" &&
                          matchedPreset.authMethod === "oauth" &&
                          matchedPreset.url,
                      );
                      const canBrowserOAuth =
                        canUpgradeStdio ||
                        (srv.transport === "http" &&
                          Boolean(srv.url) &&
                          srv.authMode !== "connector" &&
                          !srv.oauthConnected);
                      if (!canBrowserOAuth) return null;
                      const busy = oauthBusyServerId === srv.id;
                      return (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setOauthBusyServerId(srv.id);
                            try {
                              if (canUpgradeStdio && matchedPreset?.url) {
                                await window.sapbot.updateMcpServer({
                                  id: srv.id,
                                  transport: "http",
                                  command: null,
                                  args: [],
                                  env: {},
                                  url: matchedPreset.url,
                                  headers: {},
                                  enabled: false,
                                });
                              }
                              const res = await runMcpBrowserOAuthFlow(srv.id);
                              await onRefreshAutomationData();
                              onNotify(
                                res.server?.status === "connected"
                                  ? t(
                                      `Connected ${srv.name} via Browser OAuth!`,
                                      `${srv.name} terhubung lewat Browser OAuth!`,
                                    )
                                  : t(
                                      `Authorized ${srv.name}. Check probe status.`,
                                      `Otorisasi ${srv.name} selesai.`,
                                    ),
                              );
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : String(err));
                            } finally {
                              setOauthBusyServerId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-60"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>
                            {busy
                              ? t("Waiting...", "Menunggu...")
                              : canUpgradeStdio
                                ? t("Upgrade OAuth", "Upgrade OAuth")
                                : t("Login OAuth", "Login OAuth")}
                          </span>
                        </button>
                      );
                    })()}
                    {srv.tools.length > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMcpIds((prev) => ({
                            ...prev,
                            [srv.id]: !prev[srv.id],
                          }))
                        }
                        className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px]"
                      >
                        {isExpanded
                          ? t("Hide tools", "Sembunyikan alat")
                          : t(`Tools (${srv.tools.length})`, `Alat (${srv.tools.length})`)}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={probingServerId === srv.id}
                      onClick={async () => {
                        setProbingServerId(srv.id);
                        try {
                          const probed = await window.sapbot.probeMcpServer(srv.id);
                          await onRefreshAutomationData();
                          onNotify(
                            probed?.status === "connected"
                              ? t(
                                  `Probed ${srv.name}: connected (${probed.tools.length} tools).`,
                                  `Hasil uji ${srv.name}: terhubung (${probed.tools.length} alat).`,
                                )
                              : t(
                                  `Probe ${srv.name}: ${probed?.lastError ?? probed?.status ?? "failed"}`,
                                  `Hasil uji ${srv.name}: ${probed?.lastError ?? probed?.status ?? "gagal"}`,
                                ),
                          );
                        } catch (err) {
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to probe MCP server.", "Gagal memeriksa server MCP."),
                          );
                        } finally {
                          setProbingServerId(null);
                        }
                      }}
                      className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] disabled:opacity-50"
                    >
                      {probingServerId === srv.id ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      <span>
                        {probingServerId === srv.id ? t("Probing...", "Menguji...") : t("Probe", "Uji")}
                      </span>
                    </button>
                    {confirmMcpId === srv.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmMcpId(null);
                            try {
                              await window.sapbot.deleteMcpServer(srv.id);
                              await onRefreshAutomationData();
                            } catch (err) {
                              onNotify(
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
                          onClick={() => setConfirmMcpId(null)}
                          className="k3-cta-secondary rounded px-1.5 py-0.5 text-[10px]"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={t(`Delete ${srv.name}`, `Hapus ${srv.name}`)}
                        onClick={() => setConfirmMcpId(srv.id)}
                        className="rounded-lg p-1 text-rose-400 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {isExpanded && srv.tools.length > 0 ? (
                  <div className="mt-2.5 max-h-64 space-y-1.5 overflow-y-auto border-t border-[color:var(--k3-border-subtle)] pt-2.5">
                    {srv.tools.map((tool) => {
                      const isEnabled = tool.enabled !== false;
                      const schemaKey = `${srv.id}:${tool.name}`;
                      const showSchema = expandedToolSchemaKey === schemaKey;
                      return (
                        <div
                          key={`${srv.id}-${tool.name}`}
                          className={`k3-elevated rounded-lg px-2.5 py-1.5 ${!isEnabled ? "opacity-55" : ""}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[11px] font-semibold text-emerald-300">
                                  {tool.name}
                                </span>
                                {tool.annotations?.readOnlyHint ? (
                                  <span className="rounded bg-sky-500/15 px-1 py-0.5 font-mono text-[9px] text-sky-300">
                                    read-only
                                  </span>
                                ) : null}
                                {tool.annotations?.destructiveHint ? (
                                  <span className="rounded bg-rose-500/15 px-1 py-0.5 font-mono text-[9px] text-rose-300">
                                    destructive
                                  </span>
                                ) : null}
                              </div>
                              {tool.description ? (
                                <p className="mt-0.5 text-[10.5px] leading-snug text-[color:var(--k3-text-secondary)]">
                                  {tool.description}
                                </p>
                              ) : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setExpandedToolSchemaKey(showSchema ? null : schemaKey)}
                                className="k3-cta-secondary rounded px-1.5 py-0.5 font-mono text-[9.5px]"
                              >
                                {showSchema ? t("Hide schema", "Tutup") : "JSON"}
                              </button>
                              {window.sapbot.toggleMcpServerTool ? (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await window.sapbot.toggleMcpServerTool?.(
                                        srv.id,
                                        tool.name,
                                        !isEnabled,
                                      );
                                      await onRefreshAutomationData();
                                    } catch (err) {
                                      onNotify(err instanceof Error ? err.message : String(err));
                                    }
                                  }}
                                  className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    isEnabled
                                      ? "bg-emerald-500/20 text-emerald-300"
                                      : "bg-zinc-700/40 text-zinc-400"
                                  }`}
                                >
                                  {isEnabled ? t("On", "Aktif") : t("Off", "Mati")}
                                </button>
                              ) : null}
                            </div>
                          </div>
                          {showSchema ? (
                            <pre className="mt-1.5 max-h-36 overflow-auto rounded bg-black/30 p-2 font-mono text-[10px] text-[color:var(--k3-text-secondary)]">
                              {tool.inputSchemaJson || "{}"}
                            </pre>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
          {mcpServers.length === 0 ? (
            <p className="text-xs text-[color:var(--k3-text-tertiary)]">
              {t("No MCP servers configured yet.", "Belum ada server MCP yang dikonfigurasi.")}
            </p>
          ) : null}
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          "User Plugins (~/.sapbot/plugins), A2A Protocol & Web Console",
          "Plugin Pengguna (~/.sapbot/plugins), Protokol A2A & Konsol Web",
        )}
      >
        <div className="space-y-4 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 font-semibold text-[color:var(--k3-text-primary)]">
                <Globe className="h-3.5 w-3.5 text-sky-400" />
                <span>{t("Hosted Web Console", "Konsol Web Terpasang")}</span>
              </div>
              <p className="truncate font-mono text-[11px] text-[color:var(--k3-text-tertiary)]">
                {webConsoleUrl ??
                  t(
                    "Start host bridge or connect to a VPS to open Web Console",
                    "Aktifkan host bridge atau sambungkan VPS untuk membuka Konsol Web",
                  )}
              </p>
            </div>
            <button
              type="button"
              disabled={!webConsoleUrl}
              onClick={() => {
                if (!webConsoleUrl) return;
                void window.sapbot.openExternalUrl(webConsoleUrl).catch((err) => {
                  onNotify(err instanceof Error ? err.message : String(err));
                });
              }}
              className="k3-cta-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>{t("Open Web Console", "Buka Konsol Web")}</span>
            </button>
          </div>

          <div className="space-y-2 rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[color:var(--k3-text-primary)]">
                <Plug className="h-3.5 w-3.5 text-violet-400" />
                <span>
                  {t("User Plugins", "Plugin Pengguna")} ({pluginsSnapshot?.plugins.length ?? 0})
                </span>
              </div>
              <button
                type="button"
                disabled={reloadingPlugins}
                onClick={async () => {
                  setReloadingPlugins(true);
                  try {
                    const snap = await window.sapbot.reloadUserPlugins();
                    setPluginsSnapshot(snap);
                    onNotify(
                      t(
                        `Reloaded ${snap.plugins.length} plugin(s).`,
                        `Memuat ulang ${snap.plugins.length} plugin.`,
                      ),
                    );
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : String(err));
                  } finally {
                    setReloadingPlugins(false);
                  }
                }}
                className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px]"
              >
                <RefreshCw className={`h-3 w-3 ${reloadingPlugins ? "animate-spin" : ""}`} />
                <span>{t("Reload Plugins", "Muat Ulang Plugin")}</span>
              </button>
            </div>
            {pluginsSnapshot?.pluginsDir ? (
              <div className="truncate font-mono text-[10.5px] text-[color:var(--k3-text-tertiary)]">
                {pluginsSnapshot.pluginsDir}
              </div>
            ) : null}
            {pluginsSnapshot && pluginsSnapshot.plugins.length > 0 ? (
              <div className="space-y-1.5 pt-1">
                {pluginsSnapshot.plugins.map((plug) => (
                  <div
                    key={plug.manifest.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[color:var(--k3-text-primary)]">
                        {plug.manifest.name}{" "}
                        <span className="font-mono text-[10px] text-[color:var(--k3-text-tertiary)]">
                          v{plug.manifest.version}
                        </span>
                      </div>
                      <div className="truncate text-[10.5px] text-[color:var(--k3-text-secondary)]">
                        {plug.manifest.description || plug.manifest.id} · {plug.resolvedSkillPaths.length}{" "}
                        {t("skills", "skill")}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        plug.manifest.enabled
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-zinc-500/15 text-zinc-400"
                      }`}
                    >
                      {plug.manifest.enabled ? t("Enabled", "Aktif") : t("Disabled", "Nonaktif")}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                {t(
                  "Drop plugin folders containing sapbot-plugin.json into ~/.sapbot/plugins and click Reload.",
                  "Letakkan folder plugin berisi sapbot-plugin.json di ~/.sapbot/plugins lalu klik Muat Ulang.",
                )}
              </p>
            )}
            {pluginsSnapshot && pluginsSnapshot.errors.length > 0 ? (
              <div className="space-y-1 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-300">
                {pluginsSnapshot.errors.map((err) => (
                  <div key={err.directory} className="truncate">
                    {err.directory}: {err.error}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="space-y-1 rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[color:var(--k3-text-primary)]">
                {t("A2A Protocol Endpoint", "Endpoint Protokol A2A")}
              </span>
              <span className="rounded-full bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                {a2aCard
                  ? `v${a2aCard.protocolVersion} · ${a2aCard.skills.length} skills`
                  : t("Unavailable", "Tidak tersedia")}
              </span>
            </div>
            {a2aCard ? (
              <div className="truncate font-mono text-[11px] text-[color:var(--k3-text-tertiary)]">
                {a2aCard.url}
              </div>
            ) : null}
          </div>
        </div>
      </SettingsCardGroup>

      <McpConfigModal
        open={Boolean(editingServer)}
        existingServer={editingServer}
        appEntry={
          editingServer ? (MARKETPLACE_APPS.find((item) => item.name === editingServer.name) ?? null) : null
        }
        onClose={() => setEditingServer(null)}
        onSaved={async (updated) => {
          setEditingServer(updated);
          await onRefreshAutomationData();
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
