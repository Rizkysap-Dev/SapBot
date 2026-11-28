import type { McpServer } from "@sapbot/contracts";
import { Plus, Trash2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useI18n } from "../../../i18n";
import { BrandIcon } from "../../BrandIcon.js";
import { SettingsCardGroup } from "../SettingsPrimitives.js";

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
  const [confirmMcpId, setConfirmMcpId] = useState<string | null>(null);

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
                  onNotify(t("MCP Server registered & probed!", "Server MCP terdaftar & diuji!"));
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
            return (
              <div key={srv.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs">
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
                          onNotify(t(`Probed ${srv.name}`, `Berhasil memeriksa ${srv.name}`));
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
    </div>
  );
}
