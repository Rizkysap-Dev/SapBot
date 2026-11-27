import type { Agent, Channel, MemoryAccessPreview, MemoryItem } from "@sapbot/contracts";
import { Plus, Share2, ShieldAlert, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useI18n } from "../../i18n";

export interface MemoriesSubPageProps {
  memories: MemoryItem[];
  allAgents: Agent[];
  channels: Channel[];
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
  allAgents,
  channels,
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
  const [sharingMemoryId, setSharingMemoryId] = useState<string | null>(null);
  const [accessPreview, setAccessPreview] = useState<MemoryAccessPreview | null>(null);
  const [loadingAccess, setLoadingAccess] = useState(false);
  const [savingShare, setSavingShare] = useState(false);
  const [selectedAgentIds, setSelectedAgentIds] = useState<string[]>([]);
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);
  const [shareGlobal, setShareGlobal] = useState(false);

  const openShareDrawer = async (mem: MemoryItem) => {
    if (sharingMemoryId === mem.id) {
      setSharingMemoryId(null);
      setAccessPreview(null);
      return;
    }
    setSharingMemoryId(mem.id);
    setSelectedAgentIds(mem.sharedWithAgents ?? []);
    setSelectedChannelIds(mem.sharedWithChannels ?? []);
    setShareGlobal(mem.scope === "shared-global");
    setLoadingAccess(true);
    onSetError(null);
    try {
      const preview = await window.sapbot.previewMemoryAccess(mem.id);
      setAccessPreview(preview);
    } catch (err) {
      onSetError(
        err instanceof Error ? err.message : t("Failed to load memory access", "Gagal memuat akses memori"),
      );
    } finally {
      setLoadingAccess(false);
    }
  };

  const applyShare = async (mem: MemoryItem) => {
    setSavingShare(true);
    onSetError(null);
    try {
      const res = await window.sapbot.shareMemory({
        memoryId: mem.id,
        scope: shareGlobal ? "shared-global" : selectedAgentIds.length > 0 ? "shared-agent" : undefined,
        sharedWithAgents: selectedAgentIds,
        sharedWithChannels: selectedChannelIds,
        markReviewed: true,
      });
      setAccessPreview(res.access);
      await onReloadMemories();
      onFlashSave(t("Memory access updated", "Akses memori diperbarui"));
    } catch (err) {
      onSetError(
        err instanceof Error ? err.message : t("Failed to update memory access", "Gagal memperbarui akses"),
      );
    } finally {
      setSavingShare(false);
    }
  };

  const revokeAllShare = async (mem: MemoryItem) => {
    setSavingShare(true);
    onSetError(null);
    try {
      const res = await window.sapbot.revokeMemoryShare({
        memoryId: mem.id,
        resetToOrigin: true,
      });
      setSelectedAgentIds([]);
      setSelectedChannelIds([]);
      setShareGlobal(false);
      setAccessPreview(res.access);
      await onReloadMemories();
      onFlashSave(t("Shared memory access revoked", "Akses memori bersama dicabut"));
    } catch (err) {
      onSetError(err instanceof Error ? err.message : t("Failed to revoke access", "Gagal mencabut akses"));
    } finally {
      setSavingShare(false);
    }
  };

  const scopeBadgeLabel = (mem: MemoryItem) => {
    if (mem.scope === "shared-global") return t("Shared Global", "Lintas Semua");
    if (mem.scope === "shared-agent") return t("Shared Agent", "Dibagikan");
    if (mem.scope === "channel") return t("Channel", "Kanal");
    return t("Private", "Pribadi");
  };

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
            className="sapbot-matte-card group relative space-y-2 rounded-xl border p-3 text-xs text-slate-200"
          >
            <div className="flex flex-wrap items-center gap-1 pr-14">
              <span className="rounded-md border border-slate-700/80 bg-slate-900/70 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-300">
                {scopeBadgeLabel(mem)}
              </span>
              {mem.needsReview && (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-200">
                  <ShieldAlert className="h-2.5 w-2.5" />
                  {t("Needs Review", "Perlu Tinjauan")}
                </span>
              )}
            </div>
            <p className="break-words whitespace-pre-wrap leading-relaxed">{mem.content}</p>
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

            {sharingMemoryId === mem.id && (
              <div className="sapbot-matte-inset space-y-2 rounded-xl border p-2.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200">
                    {t("Access Preview & Share Controls", "Pratinjau Akses & Bagi Memori")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSharingMemoryId(null)}
                    className="text-[10px] text-slate-400 hover:text-slate-200"
                  >
                    {t("Close", "Tutup")}
                  </button>
                </div>

                {loadingAccess ? (
                  <p className="text-slate-400">{t("Checking readers...", "Memeriksa akses...")}</p>
                ) : accessPreview ? (
                  <div className="space-y-1 text-[10.5px] text-slate-300">
                    <div>
                      <span className="text-slate-400">{t("Origin:", "Asal:")} </span>
                      <span className="font-mono">{accessPreview.scope}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">
                        {t("Current agent readers:", "Agen yang bisa membaca:")}{" "}
                      </span>
                      <span>
                        {accessPreview.accessibleAgentIds.length > 0
                          ? accessPreview.accessibleAgentIds
                              .map((id) => allAgents.find((a) => a.id === id)?.name ?? id)
                              .join(", ")
                          : t("None", "Tidak ada")}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">
                        {t("Current channel readers:", "Kanal yang bisa membaca:")}{" "}
                      </span>
                      <span>
                        {accessPreview.accessibleChannelIds.length > 0
                          ? accessPreview.accessibleChannelIds
                              .map((id) => {
                                const found = channels.find((c) => c.id === id);
                                return found ? `#${found.name}` : id;
                              })
                              .join(", ")
                          : t("Origin only", "Hanya asal")}
                      </span>
                    </div>
                  </div>
                ) : null}

                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-200">
                  <input
                    type="checkbox"
                    checked={shareGlobal}
                    onChange={(e) => setShareGlobal(e.target.checked)}
                    className="rounded border-slate-600"
                  />
                  <span>
                    {t(
                      "Allow global cross-agent & cross-channel access",
                      "Izinkan akses global lintas agen & kanal",
                    )}
                  </span>
                </label>

                {allAgents.filter((a) => a.id !== mem.agentId).length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] text-slate-400 uppercase">
                      {t("Share with agents", "Bagikan ke agen")}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {allAgents
                        .filter((a) => a.id !== mem.agentId)
                        .map((target) => {
                          const checked = selectedAgentIds.includes(target.id);
                          return (
                            <button
                              key={target.id}
                              type="button"
                              onClick={() =>
                                setSelectedAgentIds((prev) =>
                                  checked ? prev.filter((id) => id !== target.id) : [...prev, target.id],
                                )
                              }
                              className={`rounded-md border px-2 py-0.5 text-[10px] transition ${
                                checked
                                  ? "border-sky-500/50 bg-sky-500/20 text-sky-200"
                                  : "border-slate-700 bg-slate-900/60 text-slate-400"
                              }`}
                            >
                              {target.name}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

                {channels.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] text-slate-400 uppercase">
                      {t("Share with channels", "Bagikan ke kanal")}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {channels.map((ch) => {
                        const checked = selectedChannelIds.includes(ch.id);
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() =>
                              setSelectedChannelIds((prev) =>
                                checked ? prev.filter((id) => id !== ch.id) : [...prev, ch.id],
                              )
                            }
                            className={`rounded-md border px-2 py-0.5 text-[10px] transition ${
                              checked
                                ? "border-sky-500/50 bg-sky-500/20 text-sky-200"
                                : "border-slate-700 bg-slate-900/60 text-slate-400"
                            }`}
                          >
                            #{ch.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={savingShare}
                    onClick={() => void applyShare(mem)}
                    className="sapbot-linear-cta rounded-lg px-2.5 py-1 text-[10.5px] font-semibold"
                  >
                    {savingShare
                      ? t("Saving...", "Menyimpan...")
                      : mem.needsReview
                        ? t("Confirm & Save Access", "Konfirmasi & Simpan")
                        : t("Apply Share", "Simpan Akses")}
                  </button>
                  <button
                    type="button"
                    disabled={savingShare}
                    onClick={() => void revokeAllShare(mem)}
                    className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[10.5px] font-semibold text-rose-200 hover:bg-rose-500/25"
                  >
                    {t("Revoke Sharing", "Cabut Akses Bersama")}
                  </button>
                </div>
              </div>
            )}

            <div className="absolute top-2.5 right-2.5 flex items-center gap-1">
              <button
                type="button"
                onClick={() => void openShareDrawer(mem)}
                aria-label={t("Access & share", "Akses & bagikan")}
                title={t("Access & share", "Akses & bagikan")}
                className="rounded p-1 text-slate-400 opacity-75 transition hover:bg-slate-800 hover:text-sky-300 hover:opacity-100"
              >
                <Share2 className="h-3.5 w-3.5" />
              </button>
              {confirmDeleteMemoryId === mem.id ? (
                <div className="flex items-center gap-1">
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
                  className="rounded p-1 text-slate-500 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 hover:bg-rose-500/10 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
