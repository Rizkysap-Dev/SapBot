import type { MemoryItem } from "@sapbot/contracts";
import { Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useI18n } from "../../i18n";

export interface MemoriesSubPageProps {
  memories: MemoryItem[];
  memoryDraft: string;
  onChangeMemoryDraft: (val: string) => void;
  memorySearchQuery: string;
  onChangeMemorySearchQuery: (val: string) => void;
  memorySearchHits: MemoryItem[] | null;
  onAddMemory: (e: FormEvent) => Promise<void>;
  onReloadMemories: () => Promise<void>;
  onFlashSave: (text: string) => void;
  onSetError: (err: string | null) => void;
}

export function MemoriesSubPage({
  memories,
  memoryDraft,
  onChangeMemoryDraft,
  memorySearchQuery,
  onChangeMemorySearchQuery,
  memorySearchHits,
  onAddMemory,
  onReloadMemories,
  onFlashSave,
  onSetError,
}: MemoriesSubPageProps) {
  const { t } = useI18n();
  const [confirmDeleteMemoryId, setConfirmDeleteMemoryId] = useState<string | null>(null);

  return (
    <div className="flex flex-1 flex-col gap-3">
      <form onSubmit={onAddMemory} className="space-y-2">
        <textarea
          rows={3}
          value={memoryDraft}
          onChange={(e) => onChangeMemoryDraft(e.target.value)}
          aria-label={t("New persistent fact or preference", "Fakta atau preferensi permanen baru")}
          placeholder={t(
            "Save a persistent fact or preference for this agent...",
            "Simpan fakta atau preferensi permanen untuk agen ini...",
          )}
          className="sapbot-matte-card w-full rounded-xl border p-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
        />
        <button
          type="submit"
          className="sapbot-linear-cta inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition"
        >
          <Plus className="h-3.5 w-3.5" />
          {t("Save Memory", "Simpan Memori")}
        </button>
      </form>

      <input
        type="search"
        value={memorySearchQuery}
        onChange={(e) => onChangeMemorySearchQuery(e.target.value)}
        aria-label={t("Search memories", "Cari memori")}
        placeholder={t("Search memories (FTS5)...", "Cari memori (FTS5)...")}
        className="sapbot-matte-inset w-full rounded-xl border px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
      />

      <div className="flex-1 space-y-2 overflow-y-auto">
        {(memorySearchHits ?? memories).map((mem) => (
          <div
            key={mem.id}
            className="sapbot-matte-card group relative rounded-xl border p-3 text-xs text-slate-200"
          >
            <p className="break-words whitespace-pre-wrap pr-6 leading-relaxed">{mem.content}</p>
            {mem.tags.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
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
            {confirmDeleteMemoryId === mem.id ? (
              <div className="mt-2 flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    setConfirmDeleteMemoryId(null);
                    onSetError(null);
                    try {
                      await window.sapbot.deleteMemory(mem.id);
                      await onReloadMemories();
                      onFlashSave(t("Memory deleted", "Memori dihapus"));
                    } catch (err) {
                      onSetError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to delete memory", "Gagal menghapus memori"),
                      );
                    }
                  }}
                  className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                >
                  {t("Confirm Delete", "Hapus")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteMemoryId(null)}
                  className="rounded-md border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                >
                  {t("Cancel", "Batal")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteMemoryId(mem.id)}
                aria-label={t("Delete memory", "Hapus memori")}
                title={t("Delete memory", "Hapus memori")}
                className="absolute top-2.5 right-2.5 rounded p-1 text-slate-500 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 hover:bg-rose-500/10 hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
