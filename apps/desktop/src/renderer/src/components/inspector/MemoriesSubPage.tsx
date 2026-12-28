import type {
  Agent,
  Channel,
  MemoryAccessPreview,
  MemoryCorrectionApplyMode,
  MemoryCorrectionImpactPreview,
  MemoryItem,
} from "@sapbot/contracts";
import { Eye, Pencil, Plus, Share2, ShieldAlert, Trash2 } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { ExpandablePromptEditor } from "../ExpandablePromptEditor.js";
import { K3Checkbox } from "../K3Primitives.js";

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
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryDraft, setEditingMemoryDraft] = useState("");
  const [savingEditMemory, setSavingEditMemory] = useState(false);
  const [impactPreview, setImpactPreview] = useState<MemoryCorrectionImpactPreview | null>(null);
  const previewRequest = useRef(0);
  const [correctionMode, setCorrectionMode] = useState<MemoryCorrectionApplyMode>("project-only");
  const resetPreview = () => {
    previewRequest.current++;
    setImpactPreview(null);
    setLoadingImpact(false);
  };
  const [loadingImpact, setLoadingImpact] = useState(false);
  const [applyingCorrection, setApplyingCorrection] = useState(false);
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
      setImpactPreview(null);
      await onReloadMemories();
      onFlashSave(t("Memory updated", "Memori diperbarui"));
    } catch (err) {
      onSetError(
        err instanceof Error ? err.message : t("Failed to update memory", "Gagal memperbarui memori"),
      );
    } finally {
      setSavingEditMemory(false);
    }
  };

  const previewCorrectionImpact = async (mem: MemoryItem, nextContentRaw: string) => {
    const nextContent = nextContentRaw.trim();
    if (!nextContent) {
      onSetError(t("Memory content cannot be empty.", "Isi memori tidak boleh kosong."));
      return;
    }
    const request = ++previewRequest.current;
    setImpactPreview(null);
    setLoadingImpact(true);
    onSetError(null);
    try {
      const preview = await window.sapbot.previewMemoryCorrectionImpact({
        agentId: mem.agentId,
        newContent: nextContent,
        mode: correctionMode,
        scope: mem.scope,
        channelId: mem.channelId ?? null,
        threadId: mem.threadId ?? null,
      });
      if (request !== previewRequest.current) return;
      if (!preview.revision)
        throw new Error(
          t("Update the host to preview corrections.", "Perbarui host untuk meninjau koreksi."),
        );
      setImpactPreview(preview);
    } catch (err) {
      if (request !== previewRequest.current) return;
      onSetError(
        err instanceof Error
          ? err.message
          : t("Failed to preview correction impact", "Gagal mempratinjau dampak koreksi"),
      );
    } finally {
      if (request === previewRequest.current) setLoadingImpact(false);
    }
  };

  const applyScopedCorrection = async (
    mem: MemoryItem,
    nextContentRaw: string,
    mode: MemoryCorrectionApplyMode,
  ) => {
    const nextContent = nextContentRaw.trim();
    if (!nextContent || !impactPreview?.revision || applyingCorrection) return;
    const expectedRevision = impactPreview.revision;
    resetPreview();
    const request = previewRequest.current;
    setApplyingCorrection(true);
    onSetError(null);
    try {
      const res = await window.sapbot.applyMemoryCorrectionWithScope({
        agentId: mem.agentId,
        newContent: nextContent,
        mode,
        expectedRevision,
        tags: mem.tags,
        scope: mem.scope,
        channelId: mem.channelId ?? null,
        threadId: mem.threadId ?? null,
      });
      if (request !== previewRequest.current) return;
      if (!res.applied) throw new Error(t("Correction was not applied.", "Koreksi tidak diterapkan."));
      setEditingMemoryId(null);
      setEditingMemoryDraft("");
      await onReloadMemories();
      onFlashSave(
        t(
          `Correction applied. Replaced ${res.supersededMemoryIds.length} conflicting memories.`,
          `Koreksi diterapkan. ${res.supersededMemoryIds.length} memori yang bentrok diganti.`,
        ),
      );
    } catch (err) {
      onSetError(
        err instanceof Error
          ? err.message
          : t("Failed to apply scoped correction", "Gagal menerapkan koreksi"),
      );
    } finally {
      setApplyingCorrection(false);
    }
  };

  const scopeBadgeLabel = (mem: MemoryItem) => {
    if (mem.scope === "shared-global") return t("Shared Global", "Lintas Semua");
    if (mem.scope === "shared-agent") return t("Shared Agent", "Dibagikan");
    if (mem.scope === "channel") return t("Channel", "Kanal");
    return t("Private", "Pribadi");
  };

  const memoryTypeBadgeLabel = (mem: MemoryItem) => {
    if (mem.memoryType === "user_profile") return t("Profile", "Profil");
    if (mem.memoryType === "procedural") return t("Procedural", "Prosedural");
    if (mem.memoryType === "episodic") return t("Episodic", "Episodik");
    return t("Semantic", "Semantik");
  };

  return (
    <div className="flex flex-1 flex-col gap-3">
      <form onSubmit={onAddMemory} className="space-y-2">
        <ExpandablePromptEditor
          rows={3}
          maxLength={4_000}
          value={memoryDraft}
          onChange={onChangeMemoryDraft}
          ariaLabel={t("New persistent fact or preference", "Fakta atau preferensi permanen baru")}
          modalTitle={t("New Agent Memory", "Memori Agen Baru")}
          placeholder={t(
            "Save a persistent fact or preference for this agent...",
            "Simpan fakta atau preferensi permanen untuk agen ini...",
          )}
          submitFormOnModEnter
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
        placeholder={t("Search memories (Hybrid Vector + FTS5)...", "Cari memori (Hibrida Vektor + FTS5)...")}
        className="k3-input w-full rounded-xl px-3 py-1.5 text-xs"
      />

      <div className="flex-1 space-y-2 overflow-y-auto">
        {(memorySearchHits ?? memories).map((mem) => (
          <div
            key={mem.id}
            className={`k3-surface group space-y-2 rounded-xl p-3 text-xs text-[var(--k3-text-primary)] ${
              mem.supersededById ? "opacity-60" : ""
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                <span className="k3-elevated rounded-md px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--k3-text-secondary)]">
                  {scopeBadgeLabel(mem)}
                </span>
                <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-sky-300">
                  {memoryTypeBadgeLabel(mem)}
                </span>
                {typeof mem.confidence === "number" ? (
                  <span className="k3-elevated rounded-md px-1.5 py-0.5 font-mono text-[9px] text-[var(--k3-text-tertiary)]">
                    {Math.round(mem.confidence * 100)}%
                  </span>
                ) : null}
                {mem.supersededById ? (
                  <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-rose-300">
                    {t("Superseded", "Digantikan")}
                  </span>
                ) : null}
                {mem.needsReview && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-200">
                    <ShieldAlert className="h-2.5 w-2.5" />
                    {t("Needs Review", "Perlu Tinjauan")}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    resetPreview();
                    setCorrectionMode("project-only");
                    if (editingMemoryId === mem.id) {
                      setEditingMemoryId(null);
                    } else {
                      setEditingMemoryId(mem.id);
                      setEditingMemoryDraft(mem.content);
                      setImpactPreview(null);
                      setConfirmDeleteMemoryId(null);
                    }
                  }}
                  aria-label={t("Edit memory", "Edit memori")}
                  title={t("Edit memory", "Edit memori")}
                  className="rounded p-1 text-[var(--k3-text-tertiary)] opacity-75 transition hover:bg-[var(--k3-bg-elevated)] hover:text-emerald-300 hover:opacity-100"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void openShareDrawer(mem)}
                  aria-label={t("Access & share", "Akses & bagikan")}
                  title={t("Access & share", "Akses & bagikan")}
                  className="rounded p-1 text-[var(--k3-text-tertiary)] opacity-75 transition hover:bg-[var(--k3-bg-elevated)] hover:text-sky-300 hover:opacity-100"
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
                      className="sapbot-solid-accent rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700"
                    >
                      {t("Confirm Delete", "Hapus")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteMemoryId(null)}
                      className="k3-cta-secondary rounded-md px-2 py-0.5 text-[10px]"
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
                    className="rounded p-1 text-[var(--k3-text-tertiary)] opacity-65 transition hover:bg-rose-500/10 hover:text-rose-400 hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            {editingMemoryId === mem.id ? (
              <div className="space-y-2">
                <ExpandablePromptEditor
                  rows={4}
                  maxLength={4_000}
                  value={editingMemoryDraft}
                  onChange={(val) => {
                    setEditingMemoryDraft(val);
                    resetPreview();
                  }}
                  modalTitle={t("Edit Agent Memory", "Edit Memori Agen")}
                  dirty={editingMemoryDraft.trim() !== mem.content}
                  saving={savingEditMemory || applyingCorrection}
                  onSave={(val) => saveEditedMemory(mem, val)}
                  onRevert={() => {
                    setEditingMemoryId(null);
                    resetPreview();
                  }}
                  saveLabel={t("Save Memory", "Simpan Memori")}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    aria-label={t("Correction scope", "Cakupan koreksi")}
                    value={correctionMode}
                    disabled={applyingCorrection}
                    className="k3-elevated rounded-lg px-2 py-1 text-[11px]"
                    onChange={(event) => {
                      resetPreview();
                      setCorrectionMode(
                        event.target.value === "global-preference" ? "global-preference" : "project-only",
                      );
                    }}
                  >
                    <option value="project-only">{scopeBadgeLabel(mem)}</option>
                    <option value="global-preference">{t("Global preference", "Preferensi global")}</option>
                  </select>
                  <button
                    type="button"
                    disabled={loadingImpact || applyingCorrection || !editingMemoryDraft.trim()}
                    onClick={() => void previewCorrectionImpact(mem, editingMemoryDraft)}
                    className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                  >
                    <Eye className="h-3 w-3" />
                    <span>
                      {loadingImpact
                        ? t("Checking impact...", "Memeriksa dampak...")
                        : t("Preview Correction Impact", "Pratinjau Dampak Koreksi")}
                    </span>
                  </button>
                </div>
                {impactPreview && (
                  <div className="k3-elevated space-y-2 rounded-xl border border-[var(--k3-border-subtle)] p-2.5 text-[11px] text-[var(--k3-text-primary)]">
                    <div className="font-semibold">
                      {impactPreview.hasImpact
                        ? t(
                            `Impact Preview · ${impactPreview.affectedMemories.length} conflicting memory item(s), ${impactPreview.readerAgentIds.length} reader agent(s), ${impactPreview.potentiallyAffectedRoutines.length} routine(s)`,
                            `Pratinjau Dampak · ${impactPreview.affectedMemories.length} memori bentrok, ${impactPreview.readerAgentIds.length} agen pembaca, ${impactPreview.potentiallyAffectedRoutines.length} rutinitas`,
                          )
                        : t(
                            "No conflicting memories or routines detected in this scope.",
                            "Tidak ada memori bentrok atau rutinitas terdampak di cakupan ini.",
                          )}
                    </div>
                    {impactPreview.affectedMemories.length > 0 && (
                      <ul className="list-disc space-y-0.5 pl-4 text-[10.5px] text-[var(--k3-text-secondary)]">
                        {impactPreview.affectedMemories.slice(0, 4).map((am) => (
                          <li key={am.id}>{am.content}</li>
                        ))}
                      </ul>
                    )}
                    {impactPreview.potentiallyAffectedRoutines.length > 0 && (
                      <div className="text-[10.5px] text-[var(--k3-text-secondary)]">
                        {t(
                          "Affected routines (not auto-rescheduled):",
                          "Rutinitas terdampak (tidak dijadwal ulang otomatis):",
                        )}{" "}
                        {impactPreview.potentiallyAffectedRoutines.map((r) => r.name).join(", ")}
                      </div>
                    )}
                    <p>
                      {impactPreview.targetScope === "shared-global"
                        ? t("Visible to all agents.", "Terlihat oleh semua agen.")
                        : t(
                            `Direct shares retained for ${impactPreview.retainedAgentIds.length} agents and ${impactPreview.retainedChannelIds.length} channels. Removed for ${impactPreview.removedAgentIds.length} agents and ${impactPreview.removedChannelIds.length} channels.`,
                            `Akses dipertahankan untuk ${impactPreview.retainedAgentIds.length} agen dan ${impactPreview.retainedChannelIds.length} kanal. Dicabut untuk ${impactPreview.removedAgentIds.length} agen dan ${impactPreview.removedChannelIds.length} kanal.`,
                          )}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={applyingCorrection}
                        onClick={() => void applyScopedCorrection(mem, editingMemoryDraft, correctionMode)}
                        className="sapbot-linear-cta rounded-lg px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-50"
                      >
                        {t("Apply reviewed correction", "Terapkan koreksi yang ditinjau")}
                      </button>
                      <button
                        type="button"
                        onClick={resetPreview}
                        className="k3-cta-secondary rounded-lg px-2.5 py-1"
                      >
                        {t("Close preview", "Tutup pratinjau")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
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

            {sharingMemoryId === mem.id && (
              <div className="k3-elevated space-y-2 rounded-xl p-2.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate font-semibold text-[var(--k3-text-primary)]">
                    {t("Access Preview & Share Controls", "Pratinjau Akses & Bagi Memori")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSharingMemoryId(null)}
                    className="text-[10px] text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                  >
                    {t("Close", "Tutup")}
                  </button>
                </div>

                {loadingAccess ? (
                  <p className="text-[var(--k3-text-tertiary)]">
                    {t("Checking readers...", "Memeriksa akses...")}
                  </p>
                ) : accessPreview ? (
                  <div className="space-y-1 text-[10.5px] text-[var(--k3-text-secondary)]">
                    <div>
                      <span className="text-[var(--k3-text-tertiary)]">{t("Origin:", "Asal:")} </span>
                      <span className="font-mono">{accessPreview.scope}</span>
                    </div>
                    <div>
                      <span className="text-[var(--k3-text-tertiary)]">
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
                      <span className="text-[var(--k3-text-tertiary)]">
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

                <K3Checkbox
                  checked={shareGlobal}
                  onChange={setShareGlobal}
                  label={
                    <span className="text-[11px] text-[var(--k3-text-primary)]">
                      {t(
                        "Allow global cross-agent & cross-channel access",
                        "Izinkan akses global lintas agen & kanal",
                      )}
                    </span>
                  }
                />

                {allAgents.filter((a) => a.id !== mem.agentId).length > 0 && (
                  <div className="space-y-1">
                    <div className="k3-eyebrow">{t("Share with agents", "Bagikan ke agen")}</div>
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
                                  : "k3-surface text-[var(--k3-text-tertiary)]"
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
                    <div className="k3-eyebrow">{t("Share with channels", "Bagikan ke kanal")}</div>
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
                                : "k3-surface text-[var(--k3-text-tertiary)]"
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
          </div>
        ))}
      </div>
    </div>
  );
}
