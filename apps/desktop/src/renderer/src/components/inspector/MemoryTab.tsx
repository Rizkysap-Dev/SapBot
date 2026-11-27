import type { MemoryItem } from "@sapbot/contracts";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useI18n } from "../../i18n";

export interface MemoryTabProps {
  memories: MemoryItem[];
  memoryDraft: string;
  onChangeMemoryDraft: (val: string) => void;
  memorySearchQuery: string;
  onChangeMemorySearchQuery: (val: string) => void;
  memorySearchHits: MemoryItem[] | null;
  resolvedColor: string;
  onAddMemory: (e: FormEvent) => Promise<void>;
  onReloadMemories: () => Promise<void>;
  onOpenMemoriesSubPage: () => void;
  onSetError: (err: string | null) => void;
}

export function MemoryTab({
  memories,
  memoryDraft,
  onChangeMemoryDraft,
  memorySearchQuery,
  onChangeMemorySearchQuery,
  memorySearchHits,
  resolvedColor,
  onAddMemory,
  onReloadMemories,
  onOpenMemoriesSubPage,
  onSetError,
}: MemoryTabProps) {
  const { t } = useI18n();
  const [confirmDeleteMemoryId, setConfirmDeleteMemoryId] = useState<string | null>(null);
  const displayedMemories = memorySearchHits ?? memories;

  return (
    <div className="space-y-3">
      <form onSubmit={onAddMemory} className="flex items-center gap-1.5">
        <input
          type="text"
          aria-label={t("Add permanent agent memory", "Tambah memori permanen agen")}
          value={memoryDraft}
          onChange={(e) => onChangeMemoryDraft(e.target.value)}
          placeholder={t("Add permanent agent memory...", "Tambah memori permanen agen...")}
          className="sapbot-matte-card min-w-0 flex-1 rounded-xl border px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
        />
        <button
          type="submit"
          aria-label={t("Save memory", "Simpan memori")}
          style={{ backgroundColor: resolvedColor }}
          className="sapbot-solid-accent rounded-xl px-3 py-2 text-xs font-semibold text-white transition hover:brightness-110"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </form>

      <input
        type="search"
        aria-label={t("Search memories", "Cari memori")}
        value={memorySearchQuery}
        onChange={(e) => onChangeMemorySearchQuery(e.target.value)}
        placeholder={t("Search memories (FTS5)...", "Cari memori (FTS5)...")}
        className="sapbot-matte-inset w-full rounded-xl border px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
      />

      {displayedMemories.length === 0 ? (
        <div className="sapbot-matte-card rounded-xl border p-4 text-center text-xs text-slate-400">
          {memorySearchHits
            ? t("No matching memories found.", "Tidak ada memori yang cocok.")
            : t("No saved memories yet.", "Belum ada memori tersimpan.")}
        </div>
      ) : (
        <div className="space-y-1.5">
          {displayedMemories.slice(0, 12).map((mem) => (
            <div
              key={mem.id}
              className="sapbot-matte-card group flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs text-slate-200"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="rounded-md border border-slate-700/80 bg-slate-900/70 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-300">
                    {mem.scope === "shared-global"
                      ? t("Shared Global", "Lintas Semua")
                      : mem.scope === "shared-agent"
                        ? t("Shared", "Dibagikan")
                        : mem.scope === "channel"
                          ? t("Channel", "Kanal")
                          : t("Private", "Pribadi")}
                  </span>
                  {mem.needsReview && (
                    <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-200">
                      {t("Needs Review", "Perlu Tinjauan")}
                    </span>
                  )}
                </div>
                <p className="break-words leading-relaxed">{mem.content}</p>
                {mem.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {mem.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md border border-slate-700/80 bg-slate-900/70 px-1.5 py-0.5 font-mono text-[9.5px] text-slate-400"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {confirmDeleteMemoryId === mem.id ? (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmDeleteMemoryId(null);
                      try {
                        onSetError(null);
                        await window.sapbot.deleteMemory(mem.id);
                        await onReloadMemories();
                      } catch (err) {
                        onSetError(
                          err instanceof Error
                            ? err.message
                            : t("Failed to delete memory", "Gagal menghapus memori"),
                        );
                      }
                    }}
                    className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/30"
                  >
                    {t("Delete?", "Hapus?")}
                  </button>
                  <button
                    type="button"
                    aria-label={t("Cancel delete", "Batal hapus")}
                    onClick={() => setConfirmDeleteMemoryId(null)}
                    className="rounded px-1 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    ✕
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label={t("Delete memory", "Hapus memori")}
                  onClick={() => setConfirmDeleteMemoryId(mem.id)}
                  title={t("Delete memory", "Hapus memori")}
                  className="shrink-0 rounded p-0.5 text-slate-500 opacity-0 transition hover:text-rose-400 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={onOpenMemoriesSubPage}
        className="sapbot-matte-card flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs text-slate-300 hover:border-zinc-500"
      >
        <span>{t("Open full Memory & Notes manager", "Buka manajer Memori & Catatan lengkap")}</span>
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
