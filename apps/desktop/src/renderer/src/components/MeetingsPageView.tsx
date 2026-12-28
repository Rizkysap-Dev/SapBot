import type { Agent, MeetingNoteRecord } from "@sapbot/contracts";
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Loader2,
  Mic,
  NotebookText,
  Plus,
  RefreshCw,
  Search,
  Send,
  Square,
  Trash2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n.js";
import { type ActiveMeetingRecorderHandle, startMeetingAudioRecording } from "../lib/meeting-recorder.js";

export interface MeetingsPageViewProps {
  agents: Agent[];
  onOpenAgentChat: (agentId: string) => void;
  onFlash: (msg: string) => void;
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins === 0) return `${rem}s`;
  return `${mins}m ${rem}s`;
}

export function MeetingsPageView({
  agents,
  onOpenAgentChat,
  onFlash,
}: MeetingsPageViewProps): React.JSX.Element {
  const onFlashRef = useRef(onFlash);
  onFlashRef.current = onFlash;
  const { t } = useI18n();
  const [notes, setNotes] = useState<MeetingNoteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [dispatchAgentId, setDispatchAgentId] = useState<string>(() => agents[0]?.id ?? "");
  const [dispatchBusy, setDispatchBusy] = useState(false);

  // Quick manual transcript summarization & direct live audio recording
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftTranscript, setDraftTranscript] = useState("");
  const [summarizing, setSummarizing] = useState(false);
  const [recordingLive, setRecordingLive] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recorderRef = useRef<ActiveMeetingRecorderHandle | null>(null);

  useEffect(() => {
    if (!recordingLive) return;
    const timer = window.setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recordingLive]);

  const handleToggleDirectRecording = async (): Promise<void> => {
    if (recordingLive) {
      const handle = recorderRef.current;
      recorderRef.current = null;
      setRecordingLive(false);
      if (!handle) return;
      setSummarizing(true);
      try {
        const audio = await handle.stop();
        const created = await window.sapbot.summarizeMeetingAudio({
          agentId: dispatchAgentId || agents[0]?.id,
          title: draftTitle.trim() || undefined,
          durationSeconds: audio.durationSeconds,
          audioBase64: audio.audioBase64,
          mimeType: audio.mimeType,
          audioSources: audio.audioSources,
          postToThread: false,
          saveToMemory: true,
        });
        setNotes((prev) => [created, ...prev]);
        setSelectedId(created.id);
        setDraftTitle("");
        setRecordingSeconds(0);
        onFlash(t("Live meeting recorded & summarized!", "Rapat langsung direkam & diringkas!"));
      } catch (err) {
        onFlash(
          err instanceof Error
            ? err.message
            : t("Failed to summarize recording.", "Gagal meringkas rekaman."),
        );
      } finally {
        setSummarizing(false);
      }
      return;
    }

    try {
      setRecordingSeconds(0);
      const handle = await startMeetingAudioRecording({ includeSystemAudio: true });
      recorderRef.current = handle;
      setRecordingLive(true);
      onFlash(t("Recording meeting audio...", "Merekam audio rapat..."));
    } catch (err) {
      onFlash(
        err instanceof Error
          ? err.message
          : t("Failed to start microphone recording.", "Gagal mulai merekam."),
      );
    }
  };

  useEffect(() => {
    if (!dispatchAgentId && agents[0]?.id) {
      setDispatchAgentId(agents[0].id);
    }
  }, [agents, dispatchAgentId]);

  const loadNotes = useCallback(async () => {
    setLoading(true);
    try {
      const list = await window.sapbot.listMeetingNotes(undefined, 100);
      setNotes(list);
      setSelectedId((prev) => (prev && list.some((n) => n.id === prev) ? prev : (list[0]?.id ?? null)));
    } catch (err) {
      onFlashRef.current(
        err instanceof Error
          ? err.message
          : t("Failed to load meeting notes.", "Gagal memuat catatan rapat."),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((note) => {
      const haystack = [note.title, note.summary, note.transcript, ...note.actionItems]
        .join("\n")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [notes, query]);

  const selectedNote = useMemo(
    () => filteredNotes.find((n) => n.id === selectedId) ?? filteredNotes[0] ?? null,
    [filteredNotes, selectedId],
  );

  const handleCopySummary = async (note: MeetingNoteRecord): Promise<void> => {
    const lines = [
      `# ${note.title}`,
      "",
      note.summary || t("(No summary)", "(Belum ada ringkasan)"),
      ...(note.actionItems.length > 0
        ? ["", "## Action Items", ...note.actionItems.map((item) => `- [ ] ${item}`)]
        : []),
    ];
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopiedId(note.id);
    setTimeout(() => setCopiedId((curr) => (curr === note.id ? null : curr)), 1800);
    onFlash(t("Meeting summary copied.", "Ringkasan rapat disalin."));
  };

  const handleDispatchActionItems = async (note: MeetingNoteRecord): Promise<void> => {
    const targetId = dispatchAgentId || agents[0]?.id;
    if (!targetId) {
      onFlash(
        t("Create an agent first to dispatch action items.", "Buat agen dulu untuk mengirim action item."),
      );
      return;
    }
    setDispatchBusy(true);
    try {
      const itemsText =
        note.actionItems.length > 0
          ? note.actionItems.map((item, i) => `${i + 1}. ${item}`).join("\n")
          : note.summary || note.transcript.slice(0, 1500);
      const prompt = [
        t(
          `Please follow up on the meeting notes **"${note.title}"** (${new Date(note.createdAt).toLocaleString()}):`,
          `Tolong tindak lanjuti hasil rapat **"${note.title}"** (${new Date(note.createdAt).toLocaleString()}):`,
        ),
        "",
        `### ${t("Summary", "Ringkasan")}`,
        note.summary || t("(See transcript)", "(Lihat transkrip)"),
        "",
        "### Action Items",
        itemsText,
        note.markdownPath
          ? `\n${t("Meeting note file:", "Berkas catatan rapat:")} \`${note.markdownPath}\``
          : "",
      ]
        .filter(Boolean)
        .join("\n");
      await window.sapbot.sendMessage({ agentId: targetId, prompt, attachmentPaths: [] });
      onFlash(t("Action items sent to agent!", "Action item dikirim ke agen!"));
      onOpenAgentChat(targetId);
    } catch (err) {
      onFlash(
        err instanceof Error ? err.message : t("Failed to send action items.", "Gagal mengirim action item."),
      );
    } finally {
      setDispatchBusy(false);
    }
  };

  const handleDeleteNote = async (id: string): Promise<void> => {
    try {
      await window.sapbot.deleteMeetingNote(id);
      setConfirmDeleteId(null);
      setNotes((prev) => prev.filter((n) => n.id !== id));
      onFlash(t("Meeting note deleted.", "Catatan rapat dihapus."));
    } catch (err) {
      onFlash(
        err instanceof Error
          ? err.message
          : t("Failed to delete meeting note.", "Gagal menghapus catatan rapat."),
      );
    }
  };

  const handleSummarizeTranscript = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!draftTranscript.trim()) return;
    setSummarizing(true);
    try {
      const created = await window.sapbot.summarizeMeetingAudio({
        agentId: dispatchAgentId || agents[0]?.id,
        title: draftTitle.trim() || undefined,
        transcript: draftTranscript.trim(),
        postToThread: false,
        saveToMemory: true,
      });
      setNotes((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setDraftTitle("");
      setDraftTranscript("");
      setComposerOpen(false);
      onFlash(t("Meeting transcript summarized & saved!", "Transkrip rapat diringkas & disimpan!"));
    } catch (err) {
      onFlash(
        err instanceof Error
          ? err.message
          : t("Failed to summarize transcript.", "Gagal meringkas transkrip."),
      );
    } finally {
      setSummarizing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-[220px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--k3-text-tertiary)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(
              "Search meeting titles, summaries, action items, or transcripts...",
              "Cari judul rapat, ringkasan, action item, atau transkrip...",
            )}
            className="k3-input w-full py-1.5 pl-8 pr-3 text-xs"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={summarizing}
            onClick={() => void handleToggleDirectRecording()}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
              recordingLive ? "k3-cta-danger animate-pulse" : "k3-cta-primary"
            }`}
          >
            {summarizing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : recordingLive ? (
              <Square className="h-3.5 w-3.5" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
            <span>
              {recordingLive
                ? t(
                    `Stop & Summarize (${formatDuration(recordingSeconds)})`,
                    `Stop & Ringkas (${formatDuration(recordingSeconds)})`,
                  )
                : t("Record Meeting", "Rekam Rapat")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setComposerOpen((prev) => !prev)}
            className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("Summarize Transcript", "Ringkas Transkrip")}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadNotes()}
            disabled={loading}
            className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{t("Refresh", "Segarkan")}</span>
          </button>
        </div>
      </div>

      {composerOpen && (
        <form
          onSubmit={(e) => void handleSummarizeTranscript(e)}
          className="k3-pane space-y-3 rounded-2xl p-4"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Summarize & Archive Meeting Transcript", "Ringkas & Arsipkan Transkrip Rapat")}
            </span>
            <span className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Tip: You can also record live audio from Quick Spotlight.",
                "Tip: Anda juga bisa merekam audio langsung dari Quick Spotlight.",
              )}
            </span>
          </div>
          <input
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder={t("Meeting title (optional)", "Judul rapat (opsional)")}
            className="k3-input w-full px-3 py-1.5 text-xs"
          />
          <textarea
            rows={5}
            value={draftTranscript}
            onChange={(e) => setDraftTranscript(e.target.value)}
            placeholder={t(
              "Paste raw meeting notes or transcript here...",
              "Tempel catatan rapat atau transkrip mentah di sini...",
            )}
            className="k3-input w-full px-3 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="k3-cta-secondary px-3 py-1.5 text-xs"
            >
              {t("Cancel", "Batal")}
            </button>
            <button
              type="submit"
              disabled={summarizing || !draftTranscript.trim()}
              className="k3-cta-primary px-3.5 py-1.5 text-xs disabled:opacity-50"
            >
              {summarizing ? t("Summarizing...", "Meringkas...") : t("Generate Summary", "Buat Ringkasan")}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left List */}
        <div className="k3-pane rounded-2xl p-3 lg:col-span-4">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
              {t(`Saved Meetings (${filteredNotes.length})`, `Arsip Rapat (${filteredNotes.length})`)}
            </span>
          </div>
          {loading && notes.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--k3-text-tertiary)]">
              {t("Loading meeting notes...", "Memuat catatan rapat...")}
            </div>
          ) : filteredNotes.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--k3-text-tertiary)]">
              <NotebookText className="mx-auto mb-2 h-6 w-6 opacity-40" />
              <p>
                {t(
                  "No meeting notes yet. Record in Spotlight or click Summarize Transcript above.",
                  "Belum ada catatan rapat. Rekam lewat Spotlight atau klik Ringkas Transkrip di atas.",
                )}
              </p>
            </div>
          ) : (
            <div className="max-h-[62vh] space-y-1.5 overflow-y-auto pr-1">
              {filteredNotes.map((note) => {
                const active = selectedNote?.id === note.id;
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(note.id);
                      setShowTranscript(false);
                      setConfirmDeleteId(null);
                    }}
                    className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      active
                        ? "border-emerald-500/40 bg-emerald-500/10 text-[var(--k3-text-primary)]"
                        : "border-transparent bg-[var(--k3-surface-1)] text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-subtle)] hover:text-[var(--k3-text-primary)]"
                    }`}
                  >
                    <div className="truncate text-xs font-semibold">{note.title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[var(--k3-text-tertiary)]">
                      <span>{new Date(note.createdAt).toLocaleString()}</span>
                      {note.durationSeconds > 0 && <span>• {formatDuration(note.durationSeconds)}</span>}
                      {note.actionItems.length > 0 && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-300">
                          {note.actionItems.length} {t("actions", "aksi")}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Detail Pane */}
        <div className="k3-pane rounded-2xl p-5 lg:col-span-8">
          {!selectedNote ? (
            <div className="flex min-h-[300px] flex-col items-center justify-center text-center text-xs text-[var(--k3-text-tertiary)]">
              <FileText className="mb-2 h-8 w-8 opacity-35" />
              <p>
                {t(
                  "Select a meeting note to inspect its summary and action items.",
                  "Pilih catatan rapat untuk melihat ringkasan dan action item.",
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--k3-border-subtle)] pb-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-base font-bold text-[var(--k3-text-primary)]">{selectedNote.title}</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--k3-text-tertiary)]">
                    <span>{new Date(selectedNote.createdAt).toLocaleString()}</span>
                    {selectedNote.durationSeconds > 0 && (
                      <span>• {formatDuration(selectedNote.durationSeconds)}</span>
                    )}
                    {selectedNote.markdownPath && (
                      <span className="truncate font-mono text-[10px]">{selectedNote.markdownPath}</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopySummary(selectedNote)}
                    className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs"
                  >
                    {copiedId === selectedNote.id ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{t("Copy", "Salin")}</span>
                  </button>
                  {confirmDeleteId === selectedNote.id ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleDeleteNote(selectedNote.id)}
                        className="k3-cta-danger px-2.5 py-1 text-xs"
                      >
                        {t("Confirm Delete", "Yakin Hapus?")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="k3-cta-secondary px-2 py-1 text-xs"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selectedNote.id)}
                      aria-label={t("Delete meeting note", "Hapus catatan rapat")}
                      className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-xs text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Dispatch Action Items Bar */}
              {agents.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-surface-1)] p-3">
                  <div className="flex items-center gap-2 text-xs text-[var(--k3-text-secondary)]">
                    <CheckSquare className="h-4 w-4 text-emerald-400" />
                    <span>
                      {t("Send action items directly to an agent:", "Kirim action item langsung ke agen:")}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={t("Target agent for action items", "Agen tujuan action item")}
                      value={dispatchAgentId}
                      onChange={(e) => setDispatchAgentId(e.target.value)}
                      className="k3-input px-2.5 py-1 text-xs"
                    >
                      {agents.map((ag) => (
                        <option key={ag.id} value={ag.id}>
                          {ag.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={dispatchBusy}
                      onClick={() => void handleDispatchActionItems(selectedNote)}
                      className="k3-cta-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>
                        {dispatchBusy ? t("Sending...", "Mengirim...") : t("Send to Agent", "Kirim ke Agen")}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Summary */}
              <div className="space-y-1.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                  {t("Summary", "Ringkasan")}
                </h3>
                <div className="whitespace-pre-wrap rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-surface-1)] p-3.5 text-xs leading-relaxed text-[var(--k3-text-primary)]">
                  {selectedNote.summary || t("No summary recorded.", "Belum ada ringkasan.")}
                </div>
              </div>

              {/* Action Items */}
              {selectedNote.actionItems.length > 0 && (
                <div className="space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                    {t(
                      `Action Items (${selectedNote.actionItems.length})`,
                      `Action Items (${selectedNote.actionItems.length})`,
                    )}
                  </h3>
                  <ul className="space-y-1.5 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-surface-1)] p-3.5 text-xs text-[var(--k3-text-primary)]">
                    {selectedNote.actionItems.map((item, idx) => (
                      <li key={`${selectedNote.id}-act-${idx}`} className="flex items-start gap-2">
                        <span className="mt-0.5 font-mono text-[10px] text-emerald-400">{idx + 1}.</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Collapsible Transcript */}
              {selectedNote.transcript && (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setShowTranscript((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                  >
                    {showTranscript ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>{t("Full Transcript", "Transkrip Lengkap")}</span>
                  </button>
                  {showTranscript && (
                    <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-surface-1)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--k3-text-secondary)]">
                      {selectedNote.transcript}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
