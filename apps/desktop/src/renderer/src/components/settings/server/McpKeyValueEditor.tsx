import { isSensitiveMcpEnvKey, MCP_SECRET_MASK } from "@sapbot/contracts";
import { AlertTriangle, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useI18n } from "../../../i18n";

export interface McpKeyValuePair {
  id: string;
  key: string;
  value: string;
}

let pairSeq = 1;
export function nextMcpPairId(): string {
  pairSeq += 1;
  return `kv-${pairSeq}`;
}

export function recordToMcpPairs(record: Record<string, string> | undefined): McpKeyValuePair[] {
  if (!record) return [];
  return Object.entries(record).map(([key, value]) => ({
    id: nextMcpPairId(),
    key,
    value,
  }));
}

export function mcpPairsToRecord(pairs: McpKeyValuePair[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of pairs) {
    const k = row.key.trim();
    if (!k) continue;
    out[k] = row.value;
  }
  return out;
}

/** Quote-aware CLI argument splitter supporting single and double quotes. */
export function parseArgsString(raw: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of raw.matchAll(re)) {
    const token = match[1] ?? match[2] ?? match[3] ?? "";
    if (token) tokens.push(token);
  }
  return tokens;
}

/** Formats CLI args back into a single editable line, quoting args with whitespace. */
export function formatArgsString(args: string[] | undefined): string {
  if (!args || args.length === 0) return "";
  return args
    .map((arg) => {
      if (!arg) return '""';
      if (/\s|"|'/.test(arg)) {
        return `"${arg.replace(/"/g, '\\"')}"`;
      }
      return arg;
    })
    .join(" ");
}

export function needsBearerPrefixHint(key: string, value: string): boolean {
  if (key.trim().toLowerCase() !== "authorization") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed === MCP_SECRET_MASK) return false;
  return !/^(?:Bearer|Basic|Token|ApiKey)\s+\S+/i.test(trimmed);
}

interface McpKeyValueEditorProps {
  title: string;
  pairs: McpKeyValuePair[];
  onChange: (next: McpKeyValuePair[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  addLabel?: string;
  treatAllValuesSecret?: boolean;
  darkSurface?: boolean;
}

export function McpKeyValueEditor({
  title,
  pairs,
  onChange,
  keyPlaceholder = "KEY_NAME",
  valuePlaceholder = "value",
  addLabel,
  treatAllValuesSecret = false,
  darkSurface = true,
}: McpKeyValueEditorProps): React.JSX.Element {
  const { t } = useI18n();
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  const inputClass = darkSurface
    ? "rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 outline-none focus:border-sky-500"
    : "sapbot-matte-card rounded-lg border px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 outline-none focus:border-zinc-500";

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-300">{title}</span>
        <button
          type="button"
          onClick={() => onChange([...pairs, { id: nextMcpPairId(), key: "", value: "" }])}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10.5px] font-medium text-slate-200 hover:border-sky-500/50 hover:text-white"
        >
          <Plus className="h-3 w-3" />
          <span>{addLabel ?? t("Add Entry", "Tambah Baris")}</span>
        </button>
      </div>

      {pairs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-800/80 px-3 py-2 text-[11px] text-slate-500">
          {t("No entries configured.", "Belum ada entri dikonfigurasi.")}
        </div>
      ) : (
        <div className="space-y-2">
          {pairs.map((row) => {
            const isMaskedPlaceholder = row.value === MCP_SECRET_MASK;
            const isSecret = treatAllValuesSecret || isSensitiveMcpEnvKey(row.key) || isMaskedPlaceholder;
            const isRevealed = Boolean(revealedIds[row.id]) && !isMaskedPlaceholder;
            const showBearerHint = needsBearerPrefixHint(row.key, row.value);

            return (
              <div key={row.id} className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={row.key}
                    onChange={(e) =>
                      onChange(
                        pairs.map((item) => (item.id === row.id ? { ...item, key: e.target.value } : item)),
                      )
                    }
                    placeholder={keyPlaceholder}
                    className={`w-[38%] min-w-28 ${inputClass}`}
                  />
                  <div className="relative flex min-w-0 flex-1 items-center">
                    <input
                      type={isSecret && !isRevealed ? "password" : "text"}
                      value={row.value}
                      onFocus={() => {
                        if (row.value === MCP_SECRET_MASK) {
                          onChange(pairs.map((item) => (item.id === row.id ? { ...item, value: "" } : item)));
                        }
                      }}
                      onChange={(e) =>
                        onChange(
                          pairs.map((item) =>
                            item.id === row.id ? { ...item, value: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder={
                        isMaskedPlaceholder
                          ? t("Saved secret (click to replace)", "Rahasia tersimpan (klik untuk ganti)")
                          : valuePlaceholder
                      }
                      className={`w-full pr-8 ${inputClass}`}
                    />
                    {isSecret && !isMaskedPlaceholder ? (
                      <button
                        type="button"
                        aria-label={
                          isRevealed ? t("Hide value", "Sembunyikan") : t("Show value", "Tampilkan")
                        }
                        onClick={() => setRevealedIds((prev) => ({ ...prev, [row.id]: !prev[row.id] }))}
                        className="absolute right-2 text-slate-400 hover:text-slate-200"
                      >
                        {isRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    aria-label={t("Remove entry", "Hapus baris")}
                    onClick={() => onChange(pairs.filter((item) => item.id !== row.id))}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {showBearerHint ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[10.5px] text-amber-200">
                    <span className="inline-flex items-center gap-1">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      {t(
                        "Authorization headers usually require the 'Bearer ' prefix.",
                        "Header Authorization umumnya wajib diawali kata 'Bearer ' + spasi.",
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onChange(
                          pairs.map((item) =>
                            item.id === row.id ? { ...item, value: `Bearer ${item.value.trim()}` } : item,
                          ),
                        )
                      }
                      className="rounded border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-100 hover:bg-amber-500/30"
                    >
                      + Bearer
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
