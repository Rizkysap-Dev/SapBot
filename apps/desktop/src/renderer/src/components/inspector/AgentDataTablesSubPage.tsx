import type { AgentDataQueryResult, AgentDataTableSummary } from "@sapbot/contracts";
import { Database, Trash2 } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";

export interface AgentDataTablesSubPageProps {
  agentId: string;
  dataTables: AgentDataTableSummary[];
  onLoadDataTables: () => Promise<void>;
  onFlashSave: (text: string) => void;
}

export function AgentDataTablesSubPage({
  agentId,
  dataTables,
  onLoadDataTables,
  onFlashSave,
}: AgentDataTablesSubPageProps) {
  const { t } = useI18n();
  const [selectedTableName, setSelectedTableName] = useState("");
  const [tableSql, setTableSql] = useState("");
  const [tableResult, setTableResult] = useState<AgentDataQueryResult | null>(null);
  const [tableError, setTableError] = useState<string | null>(null);
  const [confirmDropTableName, setConfirmDropTableName] = useState<string | null>(null);

  return (
    <div className="flex flex-1 flex-col gap-3 overflow-y-auto text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-[var(--k3-text-secondary)]">
          {t("Tables in agent-data.db", "Tabel di agent-data.db")} ({dataTables.length})
        </span>
        <button
          type="button"
          onClick={() => void onLoadDataTables()}
          className="k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[10px]"
        >
          {t("Refresh", "Segarkan")}
        </button>
      </div>

      {dataTables.length === 0 ? (
        <div className="k3-surface rounded-xl border-dashed p-4 text-center text-[var(--k3-text-tertiary)]">
          {t(
            "No tables yet. Agents can create tables with",
            "Belum ada tabel. Agen dapat membuat tabel dengan",
          )}{" "}
          <code className="text-[var(--k3-text-primary)]">execute_data</code>.
        </div>
      ) : (
        <div className="space-y-1.5">
          {dataTables.map((tbl) => {
            const isOwner = !tbl.ownerAgentId || tbl.ownerAgentId === agentId;
            const active = selectedTableName === tbl.name;
            return (
              <div
                key={tbl.name}
                className={`rounded-xl border p-2.5 transition ${active ? "sapbot-active-chip" : "k3-surface"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const sql = `SELECT * FROM "${tbl.name.replace(/"/g, '""')}" LIMIT 50`;
                      setSelectedTableName(tbl.name);
                      setTableSql(sql);
                      setTableError(null);
                      try {
                        const res = await window.sapbot.queryAgentData(sql);
                        setTableResult(res);
                      } catch (err) {
                        setTableError(err instanceof Error ? err.message : t("Query failed", "Kueri gagal"));
                      }
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5 font-mono font-semibold text-[var(--k3-text-primary)]">
                      <Database className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <span className="truncate">{tbl.name}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-[var(--k3-text-tertiary)]">
                      {tbl.rowCount} {t("rows", "baris")} ·{" "}
                      {tbl.columns.join(", ") || t("no columns", "tanpa kolom")}
                    </div>
                  </button>
                  {isOwner &&
                    (confirmDropTableName === tbl.name ? (
                      <div className="inline-flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmDropTableName(null);
                            setTableError(null);
                            try {
                              await window.sapbot.deleteAgentDataTable(tbl.name);
                              if (selectedTableName === tbl.name) {
                                setSelectedTableName("");
                                setTableResult(null);
                              }
                              await onLoadDataTables();
                              onFlashSave(t("Table dropped", "Tabel dihapus"));
                            } catch (err) {
                              setTableError(
                                err instanceof Error ? err.message : t("Drop failed", "Gagal menghapus"),
                              );
                            }
                          }}
                          className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                        >
                          {t("Drop", "Hapus")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDropTableName(null)}
                          className="k3-cta-secondary rounded px-1.5 py-0.5 text-[10px]"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        title={t("Drop table", "Hapus tabel")}
                        aria-label={t(`Drop table ${tbl.name}`, `Hapus tabel ${tbl.name}`)}
                        onClick={() => setConfirmDropTableName(tbl.name)}
                        className="shrink-0 rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="k3-surface space-y-2 rounded-xl p-2.5">
        <div className="k3-eyebrow">{t("Read-Only SQL Query", "Kueri SQL Baca-Saja")}</div>
        <textarea
          rows={2}
          value={tableSql}
          onChange={(e) => setTableSql(e.target.value)}
          aria-label={t("Read-only SQL query", "Kueri SQL baca-saja")}
          placeholder='SELECT * FROM "my_table" LIMIT 50'
          className="k3-input w-full rounded-lg p-2 font-mono text-[11px]"
        />
        <button
          type="button"
          disabled={!tableSql.trim()}
          onClick={async () => {
            setTableError(null);
            try {
              const res = await window.sapbot.queryAgentData(tableSql);
              setTableResult(res);
            } catch (err) {
              setTableError(err instanceof Error ? err.message : t("Query error", "Galat kueri"));
            }
          }}
          className="k3-cta-primary w-full rounded-lg px-3 py-1.5 font-semibold disabled:opacity-40"
        >
          {t("Run SELECT Query", "Jalankan Kueri SELECT")}
        </button>
        {tableError && <div className="break-words text-[11px] text-rose-400">{tableError}</div>}
        {tableResult && (
          <div className="k3-elevated max-h-60 overflow-auto rounded-lg p-2">
            <div className="mb-1 text-[10px] text-[var(--k3-text-tertiary)]">
              {tableResult.rowCount} {t(tableResult.rowCount === 1 ? "row" : "rows", "baris")}
            </div>
            <table className="w-full border-collapse font-mono text-[10px]">
              <thead>
                <tr className="border-b border-[var(--k3-border-subtle)] text-left text-[var(--k3-text-primary)]">
                  {tableResult.columns.map((col) => (
                    <th key={col} className="max-w-36 truncate pr-2 pb-1 font-semibold">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tableResult.rows.map((row, idx) => (
                  <tr
                    key={idx}
                    className="border-b border-[var(--k3-border-subtle)] text-[var(--k3-text-secondary)]"
                  >
                    {tableResult.columns.map((col) => (
                      <td key={col} className="max-w-36 truncate py-1 pr-2">
                        {String(row[col] ?? "NULL")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
