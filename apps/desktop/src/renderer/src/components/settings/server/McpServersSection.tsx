import type { McpServer } from "@sapbot/contracts";
import { ExternalLink, Pencil, Plus, Power, Trash2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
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

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("Add MCP Server (STDIO or HTTP)", "Tambah Server MCP (STDIO atau HTTP)")}>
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
              <option value="http">{t("HTTP / Streamable HTTP", "HTTP / Streamable HTTP")}</option>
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
                placeholder="https://mcp.example.com/mcp"
                className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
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
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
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
                  onNotify(t("Command is required for stdio MCP.", "Perintah wajib diisi untuk MCP stdio."));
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
              <div key={srv.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs">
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
                        <span className="font-semibold text-white">{srv.name}</span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 uppercase">
                          {srv.transport}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            !srv.enabled
                              ? "bg-slate-800 text-slate-400"
                              : srv.status === "connected"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : srv.status === "error"
                                  ? "bg-rose-500/20 text-rose-300"
                                  : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {!srv.enabled
                            ? t("paused", "dijeda")
                            : srv.status === "connected"
                              ? t("connected", "terhubung")
                              : srv.status}{" "}
                          · {srv.tools.length} {t("tools", "alat")}
                        </span>
                        {envCount > 0 ? (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                            {envCount} env
                          </span>
                        ) : null}
                        {headerCount > 0 ? (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                            {headerCount} {headerCount === 1 ? "header" : "headers"}
                          </span>
                        ) : null}
                        {srv.oauthConnected ? (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            OAuth {srv.oauthAccountLabel ? `· ${srv.oauthAccountLabel}` : ""}
                          </span>
                        ) : srv.authMode === "connector" ? (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                            {t("Connector Sync", "Sinkron Konektor")}
                          </span>
                        ) : null}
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
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                        srv.enabled
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                          : "border-slate-700 bg-slate-900 text-slate-400 hover:text-white"
                      }`}
                    >
                      <Power className="h-3 w-3" />
                      <span>{srv.enabled ? t("On", "Aktif") : t("Off", "Mati")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingServer(srv)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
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
                        }
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                    >
                      {t("Probe", "Uji")}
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
                          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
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
