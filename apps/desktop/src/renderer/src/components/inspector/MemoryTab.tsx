import type { MemoryItem } from "@sapbot/contracts";
import { ChevronRight, Pencil, Plus, Trash2, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useI18n } from "../../i18n";
import { ExpandablePromptEditor } from "../ExpandablePromptEditor.js";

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
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryDraft, setEditingMemoryDraft] = useState("");
  const [savingEditMemory, setSavingEditMemory] = useState(false);
  const displayedMemories = memorySearchHits ?? memories;

  const saveEditedMemory = async (mem: MemoryItem, nextContentRaw: string) => {
    const nextContent = nextContentRaw.trim();
    if (!nextContent) {
      onSetError(t("Memory content cannot be empty.", "Isi memori tidak boleh kosong."));
      return;
    }
    if (nextContent === mem.content) {
      setEditingMemoryId(null);
      return;
    }
    setSavingEditMemory(true);
    onSetError(null);
    try {
      await window.sapbot.createMemory({
        agentId: mem.agentId,
        content: nextContent,
        tags: mem.tags,
        scope: mem.scope,
        channelId: mem.channelId ?? null,
        threadId: mem.threadId ?? null,
        sharedWithAgents: mem.sharedWithAgents,
        sharedWithChannels: mem.sharedWithChannels,
        needsReview: mem.needsReview,
      });
      await window.sapbot.deleteMemory(mem.id);
      setEditingMemoryId(null);
      setEditingMemoryDraft("");
      await onReloadMemories();
    } catch (err) {
      onSetError(
        err instanceof Error ? err.message : t("Failed to update memory", "Gagal memperbarui memori"),
      );
    } finally {
      setSavingEditMemory(false);
    }
  };

  return (
    <div className="space-y-3">
      <form onSubmit={onAddMemory} className="flex items-center gap-1.5">
        <input
          type="text"
          aria-label={t("Add permanent agent memory", "Tambah memori permanen agen")}
          value={memoryDraft}
          onChange={(e) => onChangeMemoryDraft(e.target.value)}
          placeholder={t("Add permanent agent memory...", "Tambah memori permanen agen...")}
          className="k3-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs placeholder:text-[color:var(--k3-text-tertiary)] focus:outline-none"
        />
        <button
          type="submit"
          aria-label={t("Save memory", "Simpan memori")}
          style={{ backgroundColor: resolvedColor }}
          className="sapbot-solid-accent shrink-0 rounded-xl px-3 py-2 text-xs font-semibold text-white transition hover:brightness-110"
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
        className="k3-input w-full rounded-xl px-3 py-1.5 text-xs"
      />

      {displayedMemories.length === 0 ? (
        <div className="k3-surface rounded-xl p-4 text-center text-xs text-[var(--k3-text-tertiary)]">
          {memorySearchHits
            ? t("No matching memories found.", "Tidak ada memori yang cocok.")
            : t("No saved memories yet.", "Belum ada memori tersimpan.")}
        </div>
      ) : (
        <div className="space-y-1.5">
          {displayedMemories.slice(0, 12).map((mem) => (
            <div
              key={mem.id}
              className="k3-surface group flex items-start justify-between gap-2 rounded-xl px-3 py-2 text-xs text-[var(--k3-text-primary)]"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="k3-elevated rounded-md px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--k3-text-secondary)]">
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
                {editingMemoryId === mem.id ? (
                  <ExpandablePromptEditor
                    rows={3}
                    maxLength={4_000}
                    value={editingMemoryDraft}
                    onChange={setEditingMemoryDraft}
                    modalTitle={t("Edit Agent Memory", "Edit Memori Agen")}
                    dirty={editingMemoryDraft.trim() !== mem.content}
                    saving={savingEditMemory}
                    onSave={(val) => saveEditedMemory(mem, val)}
                    onRevert={() => setEditingMemoryId(null)}
                    saveLabel={t("Save", "Simpan")}
                  />
                ) : (
                  <p className="break-words whitespace-pre-wrap leading-relaxed">{mem.content}</p>
                )}
                {mem.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {mem.tags.map((tag) => (
                      <span
                        key={tag}
                        className="k3-elevated rounded-md px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--k3-text-tertiary)]"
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
                    className="inline-flex items-center justify-center rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={t("Edit memory", "Edit memori")}
                    onClick={() => {
                      if (editingMemoryId === mem.id) {
                        setEditingMemoryId(null);
                      } else {
                        setEditingMemoryId(mem.id);
                        setEditingMemoryDraft(mem.content);
                        setConfirmDeleteMemoryId(null);
                      }
                    }}
                    title={t("Edit memory", "Edit memori")}
                    className="rounded p-0.5 text-[var(--k3-text-tertiary)] opacity-65 transition hover:text-emerald-300 hover:opacity-100"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("Delete memory", "Hapus memori")}
                    onClick={() => setConfirmDeleteMemoryId(mem.id)}
                    title={t("Delete memory", "Hapus memori")}
                    className="rounded p-0.5 text-[var(--k3-text-tertiary)] opacity-65 transition hover:text-rose-400 hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={onOpenMemoriesSubPage}
        className="k3-surface k3-row-hover flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs text-[var(--k3-text-secondary)]"
      >
        <span className="min-w-0 flex-1 truncate text-left">
          {t("Open full Memory & Notes manager", "Buka manajer Memori & Catatan lengkap")}
        </span>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
      </button>
    </div>
  );
}
