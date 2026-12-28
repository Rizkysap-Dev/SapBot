import type { Artifact, ArtifactComment, ArtifactKind, ArtifactVersion } from "@sapbot/contracts";
import {
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Eye,
  FileText,
  History,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Plus,
  RotateCcw,
  Save,
  Send,
  Trash2,
  X,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n.js";
import { MermaidDiagramBlock, useActiveIsLight } from "./MarkdownCodeBlock.js";
import { RichTextFilePreview } from "./RichTextFilePreview.js";

export interface ArtifactCanvasPanelProps {
  open: boolean;
  agentId: string | null;
  threadId: string | null;
  channelId?: string | null;
  artifacts: Artifact[];
  selectedArtifactId: string | null;
  onSelectArtifact: (id: string | null) => void;
  onArtifactsChanged: () => Promise<void>;
  onSendPromptToChat?: (prompt: string) => void;
  onClose: () => void;
}

type CanvasMode = "preview" | "edit" | "history" | "comments";

const KIND_OPTIONS: Array<{ value: ArtifactKind; label: string }> = [
  { value: "markdown", label: "Markdown" },
  { value: "plan", label: "Plan" },
  { value: "code", label: "Code" },
  { value: "html", label: "HTML Preview" },
  { value: "mermaid", label: "Mermaid" },
  { value: "json", label: "JSON" },
  { value: "diff", label: "Diff" },
];

function buildSandboxedHtmlDoc(rawHtml: string, isLight: boolean): string {
  const iframeCspMeta =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;\" />";
  if (/<html[\s>]/i.test(rawHtml)) {
    return /<head[\s>]/i.test(rawHtml)
      ? rawHtml.replace(/<head(\s[^>]*)?>/i, (m) => `${m}${iframeCspMeta}`)
      : rawHtml.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${iframeCspMeta}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${iframeCspMeta}<style>html,body{margin:0;padding:16px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:${isLight ? "#ffffff" : "#0e0f12"};color:${isLight ? "#111827" : "#f4f4f5"};line-height:1.55;}</style></head><body>${rawHtml}</body></html>`;
}

export function ArtifactCanvasPanel({
  open,
  agentId,
  threadId,
  channelId = null,
  artifacts,
  selectedArtifactId,
  onSelectArtifact,
  onArtifactsChanged,
  onSendPromptToChat,
  onClose,
}: ArtifactCanvasPanelProps): React.JSX.Element | null {
  const { t } = useI18n();
  const isLight = useActiveIsLight();

  const [mode, setMode] = useState<CanvasMode>("preview");
  const [maximized, setMaximized] = useState(false);
  const [canvasWidth, setCanvasWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem("sapbot.canvas.width") || "500");
      return Number.isFinite(saved) ? Math.max(360, Math.min(920, saved)) : 500;
    } catch {
      return 500;
    }
  });
  const [resizingCanvas, setResizingCanvas] = useState(false);
  const [confirmDeleteArtifact, setConfirmDeleteArtifact] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [creatingNew, setCreatingNew] = useState(false);

  // Edit / New draft state
  const [draftTitle, setDraftTitle] = useState("");
  const [draftKind, setDraftKind] = useState<ArtifactKind>("markdown");
  const [draftLanguage, setDraftLanguage] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftSummary, setDraftSummary] = useState("");

  // Versions & Comments state
  const [versions, setVersions] = useState<ArtifactVersion[]>([]);
  const [comments, setComments] = useState<ArtifactComment[]>([]);
  const [showResolvedComments, setShowResolvedComments] = useState(false);
  const [commentQuote, setCommentQuote] = useState("");
  const [commentLineStart, setCommentLineStart] = useState<number | null>(null);
  const [commentBody, setCommentBody] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const activeArtifact = useMemo(
    () => artifacts.find((a) => a.id === selectedArtifactId) ?? artifacts[0] ?? null,
    [artifacts, selectedArtifactId],
  );

  useEffect(() => {
    if (!activeArtifact) {
      setVersions([]);
      setComments([]);
      return;
    }
    if (!creatingNew) {
      setDraftTitle(activeArtifact.title);
      setDraftKind(activeArtifact.kind);
      setDraftLanguage(activeArtifact.language ?? "");
      setDraftContent(activeArtifact.content);
      setDraftSummary("");
    }
  }, [activeArtifact, creatingNew]);

  const loadVersionsAndComments = useCallback(async (artifactId: string) => {
    try {
      const [vers, comms] = await Promise.all([
        window.sapbot.listArtifactVersions(artifactId),
        window.sapbot.listArtifactComments(artifactId),
      ]);
      setVersions(vers);
      setComments(comms);
    } catch {
      // keep previous state
    }
  }, []);

  useEffect(() => {
    if (!open || !activeArtifact) return;
    void loadVersionsAndComments(activeArtifact.id);
  }, [
    open,
    activeArtifact?.id,
    activeArtifact?.version,
    activeArtifact?.unresolvedCommentsCount,
    loadVersionsAndComments,
  ]);

  useEffect(() => {
    setConfirmDeleteArtifact(false);
  }, [activeArtifact?.id, mode]);

  useEffect(() => {
    if (!resizingCanvas) return;
    const onPointerMove = (e: PointerEvent) => {
      const next = Math.max(360, Math.min(920, Math.round(window.innerWidth - e.clientX)));
      setCanvasWidth(next);
      try {
        window.localStorage.setItem("sapbot.canvas.width", String(next));
      } catch {
        // Ignore storage errors
      }
    };
    const onPointerUp = () => setResizingCanvas(false);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [resizingCanvas]);

  if (!open) return null;

  const openComments = comments.filter((c) => c.status === "open");
  const visibleComments = showResolvedComments ? comments : openComments;

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2400);
  };

  const handleStartNew = () => {
    setCreatingNew(true);
    setDraftTitle("");
    setDraftKind("markdown");
    setDraftLanguage("");
    setDraftContent("");
    setDraftSummary("Initial version");
    setMode("edit");
  };

  const handleSave = async () => {
    if (!draftTitle.trim()) return;
    setBusy(true);
    try {
      if (creatingNew || !activeArtifact) {
        const created = await window.sapbot.createArtifact({
          title: draftTitle.trim(),
          kind: draftKind,
          language: draftLanguage.trim() || null,
          content: draftContent,
          agentId,
          threadId,
          channelId,
          summary: draftSummary.trim() || "Initial version",
          createdBy: "Owner",
        });
        setCreatingNew(false);
        await onArtifactsChanged();
        onSelectArtifact(created.id);
        setMode("preview");
        showNotice(t(`Created "${created.title}" (v1)`, `Membuat "${created.title}" (v1)`));
      } else {
        const updated = await window.sapbot.updateArtifact({
          id: activeArtifact.id,
          title: draftTitle.trim(),
          kind: draftKind,
          language: draftLanguage.trim() || null,
          content: draftContent,
          summary: draftSummary.trim() || undefined,
          editedBy: "Owner",
        });
        await onArtifactsChanged();
        if (updated) {
          await loadVersionsAndComments(updated.id);
          showNotice(t(`Saved v${updated.version}`, `Disimpan sebagai v${updated.version}`));
        }
        setDraftSummary("");
        setMode("preview");
      }
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : t("Failed to save artifact.", "Gagal menyimpan artifak."),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreVersion = async (version: number) => {
    if (!activeArtifact) return;
    setBusy(true);
    try {
      const restored = await window.sapbot.restoreArtifactVersion({
        artifactId: activeArtifact.id,
        version,
        restoredBy: "Owner",
      });
      await onArtifactsChanged();
      if (restored) {
        await loadVersionsAndComments(restored.id);
        showNotice(
          t(
            `Restored v${version} as v${restored.version}`,
            `Memulihkan v${version} sebagai v${restored.version}`,
          ),
        );
      }
      setMode("preview");
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : t("Failed to restore version.", "Gagal memulihkan versi."),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteArtifact = async () => {
    if (!activeArtifact) return;
    setBusy(true);
    try {
      await window.sapbot.deleteArtifact(activeArtifact.id);
      await onArtifactsChanged();
      onSelectArtifact(null);
      showNotice(t("Deleted artifact", "Artifak dihapus"));
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : t("Failed to delete artifact.", "Gagal menghapus artifak."),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async () => {
    if (!activeArtifact || !commentBody.trim()) return;
    setBusy(true);
    try {
      await window.sapbot.addArtifactComment({
        artifactId: activeArtifact.id,
        version: activeArtifact.version,
        quote: commentQuote.trim(),
        lineStart: commentLineStart,
        lineEnd: commentLineStart,
        author: "Owner",
        body: commentBody.trim(),
      });
      setCommentBody("");
      setCommentQuote("");
      setCommentLineStart(null);
      await Promise.all([loadVersionsAndComments(activeArtifact.id), onArtifactsChanged()]);
      showNotice(t("Added inline comment", "Komentar inline ditambahkan"));
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : t("Failed to add comment.", "Gagal menambahkan komentar."),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleToggleResolveComment = async (comment: ArtifactComment) => {
    if (!activeArtifact) return;
    setBusy(true);
    try {
      await window.sapbot.resolveArtifactComment({
        commentId: comment.id,
        status: comment.status === "open" ? "resolved" : "open",
        resolvedBy: "Owner",
      });
      await Promise.all([loadVersionsAndComments(activeArtifact.id), onArtifactsChanged()]);
    } finally {
      setBusy(false);
    }
  };

  const handleCaptureSelectionForComment = () => {
    const sel = window.getSelection()?.toString().trim() ?? "";
    if (sel) {
      setCommentQuote(sel.slice(0, 400));
    }
    setMode("comments");
  };

  const handleSendCommentsToAgent = () => {
    if (!activeArtifact || openComments.length === 0 || !onSendPromptToChat) return;
    const formatted = openComments
      .map((c, idx) => {
        const loc = c.lineStart ? ` (line ${c.lineStart})` : "";
        const quoteLine = c.quote ? `\n   Quote: "${c.quote}"` : "";
        return `${idx + 1}. [commentId=${c.id}]${loc}${quoteLine}\n   Feedback: ${c.body}`;
      })
      .join("\n");
    const prompt = `Please revise the Canvas Artifact "${activeArtifact.title}" (artifactId: ${activeArtifact.id}, current v${activeArtifact.version}) using \`update_artifact\` to address these inline comments, and pass the addressed \`resolveCommentIds\`:\n\n${formatted}`;
    onSendPromptToChat(prompt);
    showNotice(t("Sent review comments to agent", "Komentar dikirim ke agen untuk revisi"));
  };

  const handleCopyContent = async () => {
    if (!activeArtifact) return;
    try {
      await navigator.clipboard.writeText(activeArtifact.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore clipboard focus errors
    }
  };

  const containerClasses = maximized
    ? "fixed inset-4 z-50 flex flex-col overflow-hidden rounded-2xl border border-[var(--k3-border-strong)] bg-[var(--k3-bg-surface)] shadow-2xl"
    : "relative flex h-full shrink-0 flex-col border-l border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)]";

  const contentLines = (activeArtifact?.content ?? "").split("\n");

  return (
    <aside
      aria-label={t("Artifact Canvas Panel", "Panel Kanvas Artifak")}
      style={maximized ? undefined : { width: `${canvasWidth}px` }}
      className={containerClasses}
    >
      {!maximized ? (
        <hr
          aria-orientation="vertical"
          aria-label={t("Resize Canvas panel", "Ubah lebar panel Kanvas")}
          onPointerDown={(e) => {
            e.preventDefault();
            setResizingCanvas(true);
          }}
          className={`absolute inset-y-0 -left-1 z-20 m-0 h-full w-2 cursor-col-resize border-0 transition ${
            resizingCanvas
              ? "bg-[var(--sapbot-accent)]/50"
              : "bg-transparent hover:bg-[var(--sapbot-accent)]/30"
          }`}
        />
      ) : null}
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <FileText className="h-4 w-4 shrink-0 text-[var(--sapbot-accent)]" />
          {artifacts.length > 0 && !creatingNew ? (
            <select
              aria-label={t("Select Artifact", "Pilih Artifak")}
              value={activeArtifact?.id ?? ""}
              onChange={(e) => onSelectArtifact(e.target.value || null)}
              className="k3-input min-w-0 flex-1 truncate rounded-lg px-2 py-1 text-xs font-medium"
            >
              {artifacts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title} (v{a.version}
                  {a.unresolvedCommentsCount > 0 ? ` · ${a.unresolvedCommentsCount}💬` : ""})
                </option>
              ))}
            </select>
          ) : (
            <span className="truncate text-xs font-semibold text-[var(--k3-text-primary)]">
              {creatingNew
                ? t("New Canvas Artifact", "Artifak Kanvas Baru")
                : t("Canvas Artifacts", "Kanvas Artifak")}
            </span>
          )}
          <button
            type="button"
            onClick={handleStartNew}
            title={t("New Artifact", "Artifak Baru")}
            className="k3-cta-secondary inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {activeArtifact && !creatingNew ? (
            <button
              type="button"
              onClick={() => void handleCopyContent()}
              title={t("Copy content", "Salin konten")}
              className="k3-cta-secondary rounded-lg p-1.5 text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setMaximized((v) => !v)}
            title={
              maximized
                ? t("Dock side-by-side", "Kembalikan berdampingan")
                : t("Maximize reader", "Perluas layar")
            }
            className="k3-cta-secondary rounded-lg p-1.5 text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
          >
            {maximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t("Close Canvas", "Tutup Kanvas")}
            className="k3-cta-secondary rounded-lg p-1.5 text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      {activeArtifact || creatingNew ? (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-3 py-1.5 text-[11px]">
          <div className="flex items-center gap-1">
            {(
              [
                { id: "preview", icon: Eye, label: t("Preview", "Pratinjau") },
                { id: "edit", icon: Code2, label: t("Edit", "Edit") },
                {
                  id: "history",
                  icon: History,
                  label: t(
                    `History (v${activeArtifact?.version ?? 1})`,
                    `Riwayat (v${activeArtifact?.version ?? 1})`,
                  ),
                },
                {
                  id: "comments",
                  icon: MessageSquarePlus,
                  label: t(`Comments (${openComments.length})`, `Komentar (${openComments.length})`),
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  disabled={creatingNew && tab.id !== "edit"}
                  onClick={() => setMode(tab.id)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition disabled:opacity-40 ${
                    mode === tab.id
                      ? "bg-[var(--sapbot-accent)] text-[color:var(--sapbot-on-accent)]"
                      : "text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
          {mode === "preview" && activeArtifact ? (
            <button
              type="button"
              onClick={handleCaptureSelectionForComment}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px]"
            >
              <MessageSquarePlus className="h-3 w-3" />
              {t("Comment", "Komentari")}
            </button>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <div className="border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-medium text-emerald-300">
          {notice}
        </div>
      ) : null}

      {/* Main Canvas Body */}
      <div className="min-h-0 flex-1 overflow-auto p-3.5">
        {!activeArtifact && !creatingNew ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <FileText className="h-8 w-8 text-[var(--k3-text-tertiary)]" />
            <div className="max-w-xs space-y-1">
              <div className="text-sm font-semibold text-[var(--k3-text-primary)]">
                {t("No Canvas Artifacts Yet", "Belum Ada Artifak Kanvas")}
              </div>
              <p className="text-xs text-[var(--k3-text-secondary)]">
                {t(
                  "Create a persistent document, plan, code file, or HTML preview — or ask your agent to create a document or preview.",
                  "Buat dokumen, rencana, kode, atau pratinjau HTML persisten — atau minta agen membuat dokumen atau pratinjau.",
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={handleStartNew}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--sapbot-accent)] px-3.5 py-2 text-xs font-semibold text-[color:var(--sapbot-on-accent)] hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("New Artifact", "Buat Artifak")}
            </button>
          </div>
        ) : mode === "edit" ? (
          <div className="flex h-full flex-col gap-2.5">
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder={t("Artifact title...", "Judul artifak...")}
                className="k3-input col-span-2 rounded-lg px-2.5 py-1.5 text-xs font-medium"
              />
              <select
                value={draftKind}
                onChange={(e) => setDraftKind(e.target.value as ArtifactKind)}
                className="k3-input rounded-lg px-2 py-1.5 text-xs"
              >
                {KIND_OPTIONS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              placeholder={t(
                "Write markdown, code, plan, or HTML...",
                "Tulis markdown, kode, rencana, atau HTML...",
              )}
              className="k3-input min-h-[260px] flex-1 resize-none rounded-xl p-3 font-mono text-xs leading-relaxed"
            />
            <div className="flex items-center justify-between gap-2">
              <input
                type="text"
                value={draftSummary}
                onChange={(e) => setDraftSummary(e.target.value)}
                placeholder={t("Revision note (optional)...", "Catatan revisi (opsional)...")}
                className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-xs"
              />
              <div className="flex items-center gap-1.5">
                {creatingNew ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingNew(false);
                      setMode("preview");
                    }}
                    className="k3-cta-secondary rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                ) : activeArtifact ? (
                  confirmDeleteArtifact ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteArtifact(false);
                          void handleDeleteArtifact();
                        }}
                        className="k3-cta-danger rounded-lg px-2 py-1 text-[11px] font-semibold"
                      >
                        {t("Confirm Delete", "Konfirmasi Hapus")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteArtifact(false)}
                        className="k3-cta-secondary rounded-lg px-2 py-1 text-[11px]"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteArtifact(true)}
                      title={t("Delete Artifact", "Hapus Artifak")}
                      className="k3-cta-secondary rounded-lg p-1.5 text-rose-400 hover:border-rose-500/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )
                ) : null}
                <button
                  type="button"
                  disabled={busy || !draftTitle.trim()}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--sapbot-accent)] px-3 py-1.5 text-xs font-semibold text-[color:var(--sapbot-on-accent)] hover:opacity-90 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {creatingNew
                    ? t("Create v1", "Buat v1")
                    : t(
                        `Save v${(activeArtifact?.version ?? 1) + 1}`,
                        `Simpan v${(activeArtifact?.version ?? 1) + 1}`,
                      )}
                </button>
              </div>
            </div>
          </div>
        ) : mode === "history" && activeArtifact ? (
          <div className="space-y-2.5">
            {versions.length === 0 ? (
              <div className="text-xs text-[var(--k3-text-tertiary)]">
                {t("No version snapshots yet.", "Belum ada riwayat versi.")}
              </div>
            ) : (
              versions.map((ver) => (
                <div key={ver.id} className="k3-surface rounded-xl p-3 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-[var(--sapbot-accent)]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--sapbot-accent)]">
                        v{ver.version}
                      </span>
                      <span className="font-semibold text-[var(--k3-text-primary)]">{ver.editedBy}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-[var(--k3-text-tertiary)]">
                        {new Date(ver.createdAt).toLocaleString()}
                      </span>
                      {ver.version !== activeArtifact.version ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRestoreVersion(ver.version)}
                          className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {t("Restore", "Pulihkan")}
                        </button>
                      ) : (
                        <span className="text-[10px] font-semibold text-emerald-400">
                          {t("Current", "Aktif")}
                        </span>
                      )}
                    </div>
                  </div>
                  {ver.summary ? (
                    <div className="text-[11px] text-[var(--k3-text-secondary)]">{ver.summary}</div>
                  ) : null}
                  <pre className="max-h-28 overflow-auto rounded-lg bg-[var(--k3-bg-elevated)] p-2 font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                    {ver.content.slice(0, 400)}
                    {ver.content.length > 400 ? "…" : ""}
                  </pre>
                </div>
              ))
            )}
          </div>
        ) : mode === "comments" && activeArtifact ? (
          <div className="space-y-3">
            {/* Add Inline Comment Form */}
            <div className="k3-surface rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("New Inline Comment", "Komentar Inline Baru")}
                </span>
                {commentLineStart ? (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                    {t(`Line ${commentLineStart}`, `Baris ${commentLineStart}`)}
                  </span>
                ) : null}
              </div>
              {commentQuote ? (
                <div className="flex items-start justify-between gap-2 rounded-lg border-l-2 border-[var(--sapbot-accent)] bg-[var(--k3-bg-elevated)] px-2.5 py-1.5 text-[11px] italic text-[var(--k3-text-secondary)]">
                  <span className="line-clamp-3">"{commentQuote}"</span>
                  <button
                    type="button"
                    onClick={() => {
                      setCommentQuote("");
                      setCommentLineStart(null);
                    }}
                    className="text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ) : null}
              <textarea
                rows={3}
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder={t(
                  "Add feedback, correction, or revision instruction...",
                  "Tambahkan masukan, koreksi, atau instruksi revisi...",
                )}
                className="k3-input w-full rounded-lg p-2 text-xs"
              />
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-[11px] text-[var(--k3-text-secondary)]">
                  <input
                    type="checkbox"
                    checked={showResolvedComments}
                    onChange={(e) => setShowResolvedComments(e.target.checked)}
                    className="h-3 w-3"
                  />
                  {t("Show resolved", "Tampilkan selesai")}
                </label>
                <div className="flex items-center gap-1.5">
                  {openComments.length > 0 && onSendPromptToChat ? (
                    <button
                      type="button"
                      onClick={handleSendCommentsToAgent}
                      className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] text-sky-300 hover:border-sky-500/40"
                    >
                      <Send className="h-3 w-3" />
                      {t(`Ask Agent (${openComments.length})`, `Minta Agen Revisi (${openComments.length})`)}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busy || !commentBody.trim()}
                    onClick={() => void handleAddComment()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--sapbot-accent)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--sapbot-on-accent)] disabled:opacity-50"
                  >
                    <MessageSquarePlus className="h-3 w-3" />
                    {t("Add", "Tambah")}
                  </button>
                </div>
              </div>
            </div>

            {/* Comments List */}
            {visibleComments.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--k3-text-tertiary)]">
                {t(
                  "No open inline comments. Highlight text in Preview or click a code line to comment.",
                  "Tidak ada komentar terbuka. Blok teks di Pratinjau atau klik baris kode untuk mengomentari.",
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {visibleComments.map((c) => (
                  <div
                    key={c.id}
                    className={`k3-surface rounded-xl p-3 text-xs space-y-1.5 ${
                      c.status === "resolved" ? "opacity-65" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-[var(--k3-text-primary)]">{c.author}</span>
                        <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                          v{c.version}
                          {c.lineStart ? ` · L${c.lineStart}` : ""}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleResolveComment(c)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-medium ${
                          c.status === "resolved"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "k3-cta-secondary text-[var(--k3-text-secondary)] hover:text-emerald-300"
                        }`}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        {c.status === "resolved" ? t("Resolved", "Selesai") : t("Resolve", "Selesaikan")}
                      </button>
                    </div>
                    {c.quote ? (
                      <div className="rounded border-l-2 border-[var(--sapbot-accent)]/60 bg-[var(--k3-bg-elevated)] px-2 py-1 text-[11px] italic text-[var(--k3-text-secondary)]">
                        "{c.quote}"
                      </div>
                    ) : null}
                    <div className="whitespace-pre-wrap text-[var(--k3-text-primary)]">{c.body}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : activeArtifact ? (
          // Preview Mode
          activeArtifact.kind === "html" ? (
            <iframe
              title={activeArtifact.title}
              sandbox="allow-scripts"
              srcDoc={buildSandboxedHtmlDoc(activeArtifact.content, isLight)}
              className="h-full min-h-[420px] w-full rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)]"
            />
          ) : activeArtifact.kind === "mermaid" ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-[11px] text-[var(--k3-text-tertiary)]">
                <span>
                  {activeArtifact.createdBy} · v{activeArtifact.version}
                </span>
                <span className="font-mono uppercase">mermaid</span>
              </div>
              <MermaidDiagramBlock code={activeArtifact.content} />
            </div>
          ) : activeArtifact.kind === "markdown" || activeArtifact.kind === "plan" ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[var(--k3-text-tertiary)]">
                <span>
                  {activeArtifact.createdBy} · v{activeArtifact.version}
                </span>
                <span>{activeArtifact.kind}</span>
              </div>
              <RichTextFilePreview content={activeArtifact.content} filePath={`${activeArtifact.title}.md`} />
            </div>
          ) : (
            <div className="overflow-auto rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] font-mono text-[11px] leading-relaxed">
              {contentLines.map((line, idx) => {
                const lineNum = idx + 1;
                const hasOpenComment = openComments.some((c) => c.lineStart === lineNum);
                const isDiff = activeArtifact.kind === "diff";
                const diffClass = isDiff
                  ? line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ")
                    ? "bg-white/5 font-semibold text-[var(--k3-text-secondary)]"
                    : line.startsWith("@@")
                      ? "bg-sky-500/15 text-sky-300"
                      : line.startsWith("+")
                        ? "bg-emerald-500/15 text-emerald-300"
                        : line.startsWith("-")
                          ? "bg-rose-500/15 text-rose-300"
                          : ""
                  : "";
                return (
                  <div
                    key={`${activeArtifact.id}-L${lineNum}`}
                    className={`group flex items-start gap-2 px-2.5 py-0.5 hover:bg-[var(--k3-bg-surface)] ${
                      hasOpenComment ? "bg-amber-500/10" : diffClass
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setCommentLineStart(lineNum);
                        setCommentQuote(line.trim().slice(0, 300));
                        setMode("comments");
                      }}
                      title={t(`Comment on line ${lineNum}`, `Komentari baris ${lineNum}`)}
                      className="w-8 shrink-0 select-none text-right text-[10px] text-[var(--k3-text-tertiary)] hover:text-[var(--sapbot-accent)]"
                    >
                      {lineNum}
                    </button>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-[var(--k3-text-primary)]">
                      {line || " "}
                    </span>
                  </div>
                );
              })}
            </div>
          )
        ) : null}
      </div>
    </aside>
  );
}
